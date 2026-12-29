// PDF.js 6 OPS. Geometry is optional; loss-of-text evidence is not.
import {denseCopy, fail, isText} from './text.js'

const SET_FONT = 37
const SHOW_TEXT = 44
const BEGIN_TEXT = 31, CHAR_SPACING = 33, WORD_SPACING = 34, H_SCALE = 35, LEADING = 36
const TRANSFORM = 12, RISE = 39, MOVE = 40, LEADING_MOVE = 41, TEXT_MATRIX = 42, NEXT_LINE = 43
const SET_GRAPHICS_STATE = 9 // the ExtGState operator, which can also set the font
// The font belongs to the graphics state. A form XObject starts with a copy of the state and an empty q/Q stack of its own,
// so an extra Q inside it cannot restore what the page saved. Its end gives back both the state and the stack.
const SAVE = 10
const RESTORE = 11
const BEGIN_FORM = 74
const END_FORM = 75
// PDF.js paints annotations (filled form fields, notes, stamps) after the page, but leaves their text out of the page text.
// Each one starts with a new state. What it draws says nothing about the text items of the page.
const BEGIN_ANNOTATION = 80
const END_ANNOTATION = 81

const identity = [1, 0, 0, 1, 0, 0]
const initial = () => ({broken: false, tc: 0, tw: 0, tz: 100, leading: 0, rise: 0, ctm: identity})

function matrix(value) {
  const m = value instanceof Float32Array ? Array.from(value) : denseCopy(value, 6)
  return m?.length === 6 && m.every(inRange) ? m : null
}

function compose(parent, local) {
  if (!parent || !local) return null
  const [a, b, c, d, e, f] = parent, [x, y, u, v, tx, ty] = local
  return [a*x + c*y, b*x + d*y, a*u + c*v, b*u + d*v, a*tx + c*ty + e, b*tx + d*ty + f]
}

// Track the line matrix separately: Td is relative to it, not to the end of the last string.
function textState(state, fn, args) {
  if (fn === TRANSFORM) state.ctm = compose(state.ctm, matrix(args))
  if (fn === BEGIN_TEXT) state.origin = state.line = identity
  if (fn === TEXT_MATRIX) state.origin = state.line = matrix(firstArgument(args))
  if (fn === CHAR_SPACING) state.tc = firstArgument(args)
  if (fn === WORD_SPACING) state.tw = firstArgument(args)
  if (fn === H_SCALE) state.tz = firstArgument(args)
  if (fn === LEADING) state.leading = firstArgument(args)
  if (fn === RISE) state.rise = firstArgument(args)
  if (fn === MOVE || fn === LEADING_MOVE || fn === NEXT_LINE) {
    const offset = fn === NEXT_LINE ? [0, -state.leading] : denseCopy(args, 2)
    if (fn === LEADING_MOVE) state.leading = -offset?.[1]
    state.origin = state.line = offset?.every(inRange) ? compose(state.line, [1, 0, 0, 1, ...offset]) : null
  }
}

/** A glyph that is not known to be white space. Numbers between glyphs are TJ spacing. */
const visible = glyph => typeof glyph === 'object' && !/^\s+$/.test(glyph.unicode)

function readGlyph(glyph) {
  if (!glyph || typeof glyph !== 'object') return glyph
  const {unicode, vmetric, width, isSpace, isRotated} = glyph
  return {unicode, isSpace, isRotated, vmetric: Array.isArray(vmetric) ? denseCopy(vmetric) ?? fail('invalid extraction') : vmetric, width}
}

function firstArgument(args) {
  const list = denseCopy(args)
  if (!list?.length) fail('invalid extraction')
  return list[0]
}

function fontArgs(args) {
  const [id, size] = denseCopy(args) ?? []
  return isText(id) ? {id, size} : fail('invalid extraction')
}

/** The font an operator selects, or undefined when it selects none. */
function selectedFont(fn, args) {
  if (fn === SET_FONT) return fontArgs(args)
  if (fn !== SET_GRAPHICS_STATE) return undefined
  const fonts = denseCopy(firstArgument(args), undefined, entry => {
    const pair = denseCopy(entry) ?? fail('invalid extraction')
    if (!pair.length) fail('invalid extraction')
    return pair[0] === 'Font' ? fontArgs(pair[1]) : undefined
  }) ?? fail('invalid extraction')
  return fonts.find(id => id !== undefined)
}

/**
 * Read one page's operator list.
 * runs: one entry per nonblank page text operator, or null without usable evidence.
 * lostText: the page draws text that PDF.js left out of the page text without an error: text in a font it could not load, or
 * text in an annotation. Also true when the page has an operator list that cannot be read, because then nothing was checked.
 */
export async function readOperators(page) {
  let runs = []
  let state = initial()
  let saved = [] // the q/Q stack of the page, or of the form that is running
  const callers = [] // [state, saved] of what called each running form
  const annotations = [] // [state, saved] of what was running before each annotation that is running
  let commonObjs
  let anyBrokenFont = false
  let lostText = false
  try {
    const {getOperatorList} = page
    if (getOperatorList == null) return {runs: null, lostText} // a host's own page object without this evidence
    const operators = await Reflect.apply(getOperatorList, page, [])
    const fnArray = denseCopy(operators.fnArray)
    const {argsArray} = operators
    if (!fnArray || !Array.isArray(argsArray) || fnArray.length !== argsArray.length) return {runs: null, lostText: true}
    for (let i = 0; i < fnArray.length; i++) {
      if (!Object.hasOwn(argsArray, i)) return {runs: null, lostText: true}
      const args = argsArray[i]
      if (fnArray[i] === SAVE) saved.push({...state})
      if (fnArray[i] === RESTORE) state = saved.pop() ?? state // PDF.js ignores a restore without a save
      if (fnArray[i] === BEGIN_FORM) {
        callers.push([state, saved])
        state = {...state}
        const formArgs = denseCopy(args)
        if (formArgs?.[0]) state.ctm = compose(state.ctm, matrix(formArgs[0]))
        saved = []
      }
      if (fnArray[i] === END_FORM && callers.length) [state, saved] = callers.pop()
      if (fnArray[i] === BEGIN_ANNOTATION) {
        annotations.push([state, saved])
        state = initial()
        saved = []
      }
      if (fnArray[i] === END_ANNOTATION && annotations.length) [state, saved] = annotations.pop()
      const inAnnotation = annotations.length > 0
      const font = selectedFont(fnArray[i], args)
      if (font !== undefined) {
        commonObjs ??= page.commonObjs
        // A failed font resolves to an error string. Never keep or forward it.
        const loaded = commonObjs.has(font.id) && commonObjs.get(font.id)
        state.broken = typeof loaded === 'string'
        state.missing = loaded?.missingFile === true
        state.size = font.size
        anyBrokenFont ||= state.broken
      }
      textState(state, fnArray[i], args)
      if (fnArray[i] !== SHOW_TEXT) continue
      const glyphs = denseCopy(firstArgument(args), undefined, readGlyph)
      if (!glyphs) return {runs: null, lostText: true}
      lostText ||= state.broken || (inAnnotation && glyphs.some(visible))
      // A second show without a new text position can be merged into the same PDF.js item.
      const origin = compose(state.ctm, state.origin)
      state.origin = null
      if (!runs || inAnnotation || !glyphs.some(g => typeof g === 'object')) continue
      if (!glyphs.every(g => typeof g === 'number' || typeof g?.unicode === 'string' && g.unicode.length)) {
        runs = null
        continue
      }
      const text = glyphs.map(g => typeof g === 'number' ? '' : g.unicode).join('')
      if (text.trim()) runs.push({...state, origin, glyphs, text})
    }
    // PDF.js does not end a form that it gave up on, such as one that calls itself. Which font was current is then unknown.
    if (callers.length) lostText ||= anyBrokenFont
    return {runs, lostText}
  } catch { return {runs: null, lostText: true} } // the text that was read stays usable, but nothing proves it is all of it
}

const unmatched = {precisionReason: 'unmatched-text'}
const unsupported = {precisionReason: 'unsupported-font'}
const rtlScript = /[\p{Script=Hebrew}\p{Script=Arabic}]/u
const mixedKey = text => Array.from(text.replace(/[<>\p{Cf}]/gu, '')).sort().join('')

// PDF.js reverses pure RTL into logical order. Do not try to reproduce its bidi algorithm for mixed text.
function pair(item, run) {
  const {str, dir} = item
  const {text, glyphs} = run
  const rtl = dir === 'rtl'
  const mixed = /\p{Cf}/u.test(text) || (rtl || rtlScript.test(text)) &&
    (!rtl || /[<>\p{N}]/u.test(text) || Array.from(text).some(c => /\p{L}/u.test(c) && !rtlScript.test(c)))
  if (mixed) return mixedKey(str) === mixedKey(text) ? {precisionReason: 'mixed-direction'} : null
  const visual = rtl ? Array.from(str).reverse().join('') : str
  // PDF.js can insert spaces into a single run. The geometry pass must prove that each has a gap.
  if (text !== visual && text.replaceAll(' ', '') !== visual.replaceAll(' ', '')) {
    return rtl && mixedKey(str) === mixedKey(text) ? {precisionReason: 'mixed-direction'} : null
  }
  const vertical = dir === 'ttb'
  if (glyphs.some(g => typeof g === 'object' && g.isRotated)) return {precisionReason: 'rotated-glyph'}
  if (run.broken || (vertical && run.missing) || (!vertical && !rtl && dir !== 'ltr')) return unsupported
  if (!glyphs.every(g => typeof g === 'number' ? inRange(g) : inRange(g.width) && g.width >= 0 &&
    (vertical ? Array.isArray(g.vmetric) && g.vmetric.length === 3 && g.vmetric.every(inRange) && g.vmetric[0] < 0 : !g.vmetric)))
    return unsupported
  const custom = vertical && glyphs.some(g => typeof g === 'object' && (g.vmetric[0] !== -1000 || g.vmetric[1] !== 500 ||
    g.vmetric[2] !== 880 || g.width !== 1000))
  const simple = !rtl && !custom && text === str && run.tc === 0 && run.tw === 0 &&
    glyphs.every(g => typeof g !== 'number' && Array.from(g.unicode).length === 1)
  // Keep legacy weights (including host-provided runs without Tf/Tm) when a single scale suffices.
  const advances = simple && glyphs.map(g => vertical ? -g.vmetric[0] : g.width)
  if (simple && run.tz === 100) return {advances}
  const measured = measure(item, run, visual, vertical, rtl, custom)
  return simple && measured.positions ? {advances} : measured
}

// Measure in em units. The item transform already includes CTM, Tm, font size and horizontal scale.
// Compare all six coefficients before relying on a match: equal strings can have different origins.
function measure(item, run, visual, vertical, rtl, custom) {
  const {origin, size, tc, tw, tz, rise, glyphs} = run
  if (!origin || ![size, tc, tw, tz, rise].every(inRange) || size <= 0 || tz <= 0) return unmatched
  const expected = compose(origin, [size * tz / 100, 0, 0, size, 0, rise])
  if (!expected.every((v, i) => Math.abs(item.transform[i] - v) <= Math.max(0.001, Math.abs(v) * 1e-5))) return unmatched
  const [a, b, c, d] = item.transform
  const em = vertical ? Math.hypot(c, d) : Math.hypot(a, b)
  const length = vertical ? item.height : item.width
  if (!inRange(length) || length <= 0 || !em) return unmatched
  const ascent = item.ascent ?? 0.8, descent = item.descent ?? -0.2
  if (custom && (!inRange(ascent) || !inRange(descent) || ascent <= 0 || descent > 0)) return unsupported
  if (custom && (!inRange(item.width) || Math.abs(item.width - em) > Math.max(0.01, em * 1e-4))) return unmatched
  const positions = [], shifts = []
  let cursor = 0, end = 0, offset = 0
  for (const g of glyphs) {
    if (typeof g === 'number') {
      cursor += (vertical ? g : -g) / 1000
      continue
    }
    if (visual[offset] === ' ' && !g.unicode.startsWith(' ') && offset > 0 && cursor > end) {
      positions.push(end, cursor)
      if (custom) shifts.push(0, 1)
      offset++
    }
    if (!visual.startsWith(g.unicode, offset)) return unmatched
    offset += g.unicode.length
    end = cursor + (vertical ? -g.vmetric[0] : g.width) / 1000
    // W2 gives the vector FROM the horizontal origin TO the vertical origin. Subtract it to
    // recover the baseline, then use the font's own ascent/descent, not the next pen position.
    for (const _ of g.unicode) {
      if (custom) {
        const [, vx, vy] = g.vmetric
        positions.push(cursor + vy / 1000 - ascent, cursor + vy / 1000 - descent)
        shifts.push((500 - vx) / 1000, (500 + g.width - vx) / 1000)
      } else positions.push(cursor, end)
    }
    cursor = end + (vertical ? -1 : 1) * (tc + (g.isSpace ? tw : 0)) / size
  }
  // The last glyph's trailing spacing and any final TJ adjustment are not part of item.width.
  if (offset !== visual.length || !(end > 0) || Math.abs(length - end * em) > Math.max(0.01, length * 1e-4)) return unmatched
  if (rtl) {
    positions.reverse()
    for (let i = 0; i < positions.length; i += 2) [positions[i], positions[i + 1]] = [positions[i + 1], positions[i]]
  }
  const logical = Array.from(item.str)
  for (let i = 1; i < logical.length; i++) {
    if (!/^\p{Mn}$/u.test(logical[i]) || positions[2 * i] !== positions[2 * i + 1]) continue
    positions[2 * i] = positions[2 * i - 2]
    positions[2 * i + 1] = positions[2 * i - 1]
    if (custom) {
      shifts[2 * i] = shifts[2 * i - 2]
      shifts[2 * i + 1] = shifts[2 * i - 1]
    }
  }
  const shifted = custom && shifts.some((v, i) => v !== (i & 1))
  return {positions: positions.map(v => v / end), ...(shifted ? {shifts} : {})}
}

/** Only PDF.js gap items may be skipped. A real text mismatch invalidates every operator pairing. */
export function alignRuns(items, runs) {
  if (!runs) return items.map(() => ({precisionReason: 'no-glyph-data'}))
  let next = 0
  const paired = items.map(item => {
    if (!item.str.trim()) return Array.from(item.str).length === 1 ? {advances: [1]} : {precisionReason: 'no-glyph-data'}
    const run = runs[next++]
    return run && pair(item, run)
  })
  return next === runs.length && paired.every(Boolean) ? paired : items.map(() => unmatched)
}

// Largest PDF real number (ISO 32000-1, Annex C). Keep highlight arithmetic finite.
export const inRange = value => Number.isFinite(value) && Math.abs(value) <= 3.403e38

/** Read the eight coordinates by index. Neither a prototype nor an iterator may fill a hole. */
export function readQuad(value) {
  const quad = denseCopy(value, 8)
  return quad?.every(inRange) ? quad : null
}

function advancesFor(values, count) {
  const widths = denseCopy(values, count)
  if (!widths || !widths.every(w => Number.isFinite(w) && w >= 0)) return null
  const sum = widths.reduce((a, b) => a + b, 0)
  return sum > 0 && Number.isFinite(sum) ? widths : null
}

function cumulative(advances, n, start, end) {
  if (!advances) return [start / n, end / n]
  let total = 0, left = 0, right = 0
  for (let i = 0; i < n; i++) {
    total += advances[i]
    if (i < start) left = total
    if (i < end) right = total
  }
  return [left / total, right / total]
}

const reasons = ['no-glyph-data', 'unmatched-text', 'split-ligature', 'mixed-direction', 'rotated-glyph', 'unsupported-font']

/** Metrics from stored extractions are optional. Ignore malformed arrays, never the page text. */
export function readGeometry(metrics, count, dir, quad) {
  const {positions: raw, shifts: sideways, advances: weights, precisionReason} = metrics
  const fallback = {precisionReason: reasons.includes(precisionReason) ? precisionReason : 'no-glyph-data'}
  if (precisionReason !== undefined) return fallback
  if (raw === undefined && sideways === undefined) {
    const advances = advancesFor(weights, count)
    return advances ? {advances} : fallback
  }
  if (weights !== undefined) return fallback
  const positions = denseCopy(raw, 2 * count)
  if (!positions?.every(inRange)) return fallback
  let minF = Infinity, maxF = -Infinity, nonEmpty = false
  for (let i = 0; i < positions.length; i += 2) {
    if (positions[i] > positions[i + 1]) return fallback
    if (positions[i] < positions[i + 1]) nonEmpty = true
    minF = Math.min(minF, positions[i])
    maxF = Math.max(maxF, positions[i + 1])
  }
  if (!nonEmpty) return fallback
  let shifts, minS = 0, maxS = 1
  if (sideways !== undefined) {
    shifts = denseCopy(sideways, 2 * count)
    if (dir !== 'ttb' || !shifts?.every(inRange)) return fallback
    minS = Infinity; maxS = -Infinity
    let wide = false
    for (let i = 0; i < shifts.length; i += 2) {
      if (shifts[i] > shifts[i + 1]) return fallback
      if (shifts[i] < shifts[i + 1]) wide = true
      minS = Math.min(minS, shifts[i])
      maxS = Math.max(maxS, shifts[i + 1])
    }
    if (!wide) return fallback
  }
  if (quad) {
    const [blx, bly, brx, bry, trx, try_, tlx, tly] = quad
    const lerp = (p, q, t) => p + (q - p) * t
    for (const t of [minF, maxF]) for (const s of [minS, maxS]) {
      if (!inRange(lerp(lerp(blx, brx, t), lerp(tlx, trx, t), s)) ||
        !inRange(lerp(lerp(bly, bry, t), lerp(tly, try_, t), s))) return fallback
    }
  }
  return shifts ? {positions, shifts} : {positions}
}

function markAt(text, offset) {
  if (typeof text !== 'string') return false
  let i = 0
  for (const ch of text) {
    if (i++ === offset) return /^\p{Mn}$/u.test(ch)
  }
  return false
}

/** Bounds over every selected cell, including overlaps. Positions are already in logical order. */
export function fractions(span, n, start, end, text) {
  const {positions, shifts, advances, dir} = span
  if (!positions) {
    let [f0, f1] = cumulative(advances, n, start, end)
    if (dir === 'rtl') [f0, f1] = [1 - f1, 1 - f0]
    return {f0, f1, low: 0, high: 1, precisionReason: span.precisionReason}
  }
  let f0 = Infinity, f1 = -Infinity, low = Infinity, high = -Infinity
  for (let i = start; i < end; i++) {
    f0 = Math.min(f0, positions[2 * i])
    f1 = Math.max(f1, positions[2 * i + 1])
    low = Math.min(low, shifts ? shifts[2 * i] : 0)
    high = Math.max(high, shifts ? shifts[2 * i + 1] : 1)
  }
  // PDF.js exposes no caret positions inside one glyph. Keep its entire cell when a boundary splits it.
  // A combining mark shares its base cell without making the base a ligature.
  const splits = i => i > 0 && i < n &&
    positions[2 * i] === positions[2 * i - 2] && positions[2 * i + 1] === positions[2 * i - 1] &&
    (!shifts || shifts[2 * i] === shifts[2 * i - 2] && shifts[2 * i + 1] === shifts[2 * i - 1]) &&
    !markAt(text, span.start + i)
  return {f0, f1, low, high, precisionReason: splits(start) || splits(end) ? 'split-ligature' : undefined}
}
