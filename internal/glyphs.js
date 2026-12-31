// PDF.js 6 OPS. Geometry is optional; loss-of-text evidence is not.
import {denseCopy, fail, isSwappedLigature, isText, isUnreadable} from './text.js'

const SET_FONT = 37
const SHOW_TEXT = 44
const BEGIN_TEXT = 31, END_TEXT = 32, CHAR_SPACING = 33, WORD_SPACING = 34, H_SCALE = 35, LEADING = 36
const TRANSFORM = 12, RENDER_MODE = 38, RISE = 39, MOVE = 40, LEADING_MOVE = 41, TEXT_MATRIX = 42, NEXT_LINE = 43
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
// Marked content. Only the tag OC (optional content, a layer) can hide something. The stack runs through forms, as in PDF.js.
const BEGIN_MARKED = 69, BEGIN_MARKED_PROPS = 70, END_MARKED = 71
// Pictures. A solid 1 x 1 mask (90) is left out: programs use it for lines and boxes, and it cannot hold text.
const MASK = 83, MASK_GROUP = 84, IMAGE = 85, INLINE_IMAGE = 86, INLINE_GROUP = 87, IMAGE_REPEAT = 88, MASK_REPEAT = 89

const identity = [1, 0, 0, 1, 0, 0]
const initial = () => ({broken: false, tc: 0, tw: 0, tz: 100, leading: 0, rise: 0, mode: 0, ctm: identity})

function matrix(value) {
  const m = value instanceof Float32Array ? Array.from(value) : denseCopy(value, 6)
  return m?.length === 6 && m.every(inRange) ? m : null
}

function compose(parent, local) {
  if (!parent || !local) return null
  const [a, b, c, d, e, f] = parent, [x, y, u, v, tx, ty] = local
  return [a*x + c*y, b*x + d*y, a*u + c*v, b*u + d*v, a*tx + c*ty + e, b*tx + d*ty + f]
}

// Track the line matrix separately: Td is relative to it, not to the end of the last string. `pen` is where the next glyph goes.
function textState(state, fn, args) {
  if (fn === TRANSFORM) state.ctm = compose(state.ctm, matrix(args))
  if (fn === BEGIN_TEXT) state.pen = state.origin = state.line = identity
  if (fn === TEXT_MATRIX) state.pen = state.origin = state.line = matrix(firstArgument(args))
  if (fn === CHAR_SPACING) state.tc = firstArgument(args)
  if (fn === WORD_SPACING) state.tw = firstArgument(args)
  if (fn === H_SCALE) state.tz = firstArgument(args)
  if (fn === LEADING) state.leading = firstArgument(args)
  if (fn === RISE) state.rise = firstArgument(args)
  if (fn === RENDER_MODE) state.mode = firstArgument(args)
  if (fn === MOVE || fn === LEADING_MOVE || fn === NEXT_LINE) {
    const offset = fn === NEXT_LINE ? [0, -state.leading] : denseCopy(args, 2)
    if (fn === LEADING_MOVE) state.leading = -offset?.[1]
    state.pen = state.origin = state.line = offset?.every(inRange) ? compose(state.line, [1, 0, 0, 1, ...offset]) : null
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

/** How many text space units one unit of a glyph width is. Type 3 fonts have a scale of their own. */
function widthScale(font) {
  const scale = font?.fontMatrix?.[0]
  return Number.isFinite(scale) && scale !== 0 ? scale : 0.001
}

/** How PDF.js treats a glyph: 's' white space, 'f' an invisible mark that it leaves out, 'm' a combining mark, 'p' plain. */
function kindOf(unicode) {
  const code = unicode.length === 1 ? unicode.charCodeAt(0) : 0
  if (code > 32 && code < 127) return 'p' // nearly every glyph
  return /^\s+$/u.test(unicode) ? 's' : /^\p{Cf}+$/u.test(unicode) ? 'f' : /^\p{Mn}+$/u.test(unicode) ? 'm' : 'p'
}

/** How far one entry of a text operator moves the pen, in text space: [across, down]. A number is TJ spacing. */
function advanceOf({size, tc, tw, tz, scale}, glyph, vertical) {
  if (typeof glyph === 'number') return vertical ? [0, -glyph / 1000 * size] : [-glyph / 1000 * size * tz / 100, 0]
  const spacing = tc + (glyph?.isSpace ? tw : 0)
  if (glyph?.vmetric) return [0, glyph.vmetric[0] * scale * size + spacing]
  return [(glyph?.width * scale * size + spacing) * tz / 100, 0]
}

function movePen(state, glyphs, vertical) {
  let tx = 0, ty = 0
  for (const glyph of glyphs) {
    const [across, down] = advanceOf(state, glyph, vertical)
    tx += across
    ty += down
  }
  state.pen = Number.isFinite(tx) && Number.isFinite(ty) ? compose(state.pen, [1, 0, 0, 1, tx, ty]) : null
}

/**
 * Every glyph the page itself paints, in painting order, with its place in PDF user space: what PDF.js builds the text items
 * from. `text` has the visible characters, `owner` the token of each UTF-16 unit. A token is {x, y, a, b, c, d, width, ...};
 * x is NaN when the place is not known. `space` is the white space that is painted before it.
 */
function streamOf(shows) {
  const text = [], owner = [], tokens = []
  let space = null
  for (const run of shows) {
    const {size, tc, tw, tz, rise, ctm, pen, glyphs, vertical} = run
    const known = [size, tc, tw, tz, rise].every(inRange) && size !== 0 && tz !== 0
    const base = known && compose(ctm, pen)
    // All glyphs of one operator have the same linear part. Only the translation moves.
    const [a, b, c, d, e, f] = base ? compose(base, [size * tz / 100, 0, 0, size, 0, rise]) : Array(6).fill(NaN)
    let tx = 0, ty = 0
    for (const glyph of glyphs) {
      const kind = typeof glyph === 'number' ? 'f' : kindOf(glyph.unicode)
      if (kind !== 'f' && (kind !== 's' || !space)) {
        const {unicode, width, vmetric, isRotated} = glyph
        const cell = {x: base ? e + base[0] * tx + base[2] * ty : NaN, y: base ? f + base[1] * tx + base[3] * ty : NaN, a, b, c, d,
          width: vmetric ? undefined : width * run.scale, isRotated, run, mark: kind === 'm', inner: false, space: null}
        if (kind === 's') space = cell
        else {
          const visible = unicode.length === 1 ? unicode : unicode.replace(/\s/g, '')
          // A glyph with white space among its characters: that white space is painted, whatever side it is on.
          cell.inner = visible.length < unicode.length
          cell.space = space
          for (let i = 0; i < visible.length; i++) owner.push(tokens.length)
          tokens.push(cell)
          text.push(visible)
          space = null
        }
      }
      const [across, down] = advanceOf(run, glyph, vertical)
      tx += across
      ty += down
    }
  }
  return {text: text.join(''), owner, tokens}
}

/** The unit squares that an operator paints a picture into, as matrices. Null for one whose place is not known. */
function pictures(fn, args, ctm) {
  if (fn === MASK || fn === IMAGE || fn === INLINE_IMAGE) return [ctm]
  const at = local => compose(ctm, matrix(local))
  if (fn === MASK_GROUP || fn === INLINE_GROUP) {
    return denseCopy(denseCopy(args)?.[fn === MASK_GROUP ? 0 : 1], undefined, entry => at(entry?.transform)) ?? [null]
  }
  if (fn !== IMAGE_REPEAT && fn !== MASK_REPEAT) return []
  const list = denseCopy(args) ?? []
  const [a, b, c, d] = fn === IMAGE_REPEAT ? [list[1], 0, 0, list[2]] : list.slice(1, 5)
  const last = list.at(-1)
  const places = ArrayBuffer.isView(last) && !(last instanceof DataView) ? Array.from(last) : denseCopy(last)
  if (!places || places.length % 2) return [null]
  return Array.from({length: places.length >> 1}, (_, i) => at([a, b, c, d, places[2 * i], places[2 * i + 1]]))
}

/** Clip a convex polygon to the page. */
function clip(points, [x1, y1, x2, y2]) {
  for (const [axis, limit, sign] of [[0, x1, 1], [0, x2, -1], [1, y1, 1], [1, y2, -1]]) {
    const inside = p => sign * (p[axis] - limit) >= 0
    points = points.flatMap((p, i) => {
      const q = points[(i + 1) % points.length]
      if (inside(p) === inside(q)) return inside(p) ? [p] : []
      const t = (limit - p[axis]) / (q[axis] - p[axis])
      const cut = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
      return inside(p) ? [p, cut] : [cut]
    })
  }
  return points
}

/** Area that boxes cover together: for each strip between two edges, the union of the intervals. */
function unionArea(boxes) {
  const edges = [...new Set(boxes.flatMap(box => [box[1], box[3]]))].sort((a, b) => a - b)
  boxes.sort((a, b) => a[0] - b[0])
  let area = 0
  for (let i = 1; i < edges.length; i++) {
    let covered = 0, right = -Infinity
    for (const [x1, y1, x2, y2] of boxes) {
      if (y1 > edges[i - 1] || y2 < edges[i] || x2 <= right) continue
      covered += x2 - Math.max(x1, right)
      right = x2
    }
    area += covered * (edges[i] - edges[i - 1])
  }
  return area
}

// Past this many pictures the areas are added up, so many small ones cannot make one page slow. An overlap then counts twice.
const MAX_UNION = 500

/** Part of the page that pictures cover, 0 to 1. A picture whose place is not known counts as the whole page. */
function coveredArea(squares, view) {
  const page = (view[2] - view[0]) * (view[3] - view[1])
  const boxes = []
  let slanted = 0
  for (const m of squares) {
    if (!m || !m.every(inRange)) return 1
    const [a, b, c, d, e, f] = m
    const shape = clip([[e, f], [e + a, f + b], [e + a + c, f + b + d], [e + c, f + d]], view)
    if (shape.length < 3) continue
    if ((b === 0 && c === 0) || (a === 0 && d === 0)) {
      const xs = shape.map(p => p[0]), ys = shape.map(p => p[1])
      boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])
    } else slanted += Math.abs(shape.reduce((sum, p, i) => {
      const q = shape[(i + 1) % shape.length]
      return sum + p[0] * q[1] - q[0] * p[1]
    }, 0)) / 2
  }
  const straight = boxes.length <= MAX_UNION ? unionArea(boxes) : boxes.reduce((sum, box) => sum + (box[2] - box[0]) * (box[3] - box[1]), 0)
  return Math.min(1, Math.round((straight + slanted) / page * 1e6) / 1e6)
}

/**
 * Read one page's operator list.
 * runs: one entry per nonblank page text operator, or null without usable evidence.
 * stream: gives every painted glyph with its place (see streamOf). It is built when it is asked for, because most pages do not
 *   need it.
 * lostText: the text that PDF.js returns is known not to be the text of the page, and PDF.js does not say so:
 *   text in a font it could not load, or in an annotation, is left out; a glyph has a character that nobody can read, or two
 *   right-to-left letters that change places; the operators stop inside a text block; or the text is in a hidden layer.
 *   Also true when the page has an operator list that cannot be read, because then nothing was checked.
 * invisibleText, imageArea: evidence for the option `evidence`, measured only with `view`.
 * `isVisible` answers for a layer of the document, as in PDF.js. Without it every layer counts as visible.
 */
export async function readOperators(page, {isVisible, view} = {}) {
  let runs = []
  const shows = [] // every text operator of the page, also white space
  let stream
  let state = initial()
  let saved = [] // the q/Q stack of the page, or of the form that is running
  const callers = [] // [state, saved] of what called each running form
  const annotations = [] // [state, saved] of what was running before each annotation that is running
  const marked = [] // for each open marked content: is it a layer that is not visible?
  const squares = []
  let commonObjs
  let anyBrokenFont = false
  let lostText = false
  let invisibleText = false
  let depth = 0 // text blocks that are open
  const result = (runs, lostText) => ({runs, lostText, stream: () => stream ??= streamOf(shows), invisibleText,
    imageArea: view && squares.length ? coveredArea(squares, view) : 0})
  const unread = () => result(null, true)
  try {
    const {getOperatorList} = page
    if (getOperatorList == null) return result(null, false) // a host's own page object without this evidence
    const operators = await Reflect.apply(getOperatorList, page, [])
    const fnArray = denseCopy(operators.fnArray)
    const {argsArray} = operators
    if (!fnArray || !Array.isArray(argsArray) || fnArray.length !== argsArray.length) return unread()
    for (let i = 0; i < fnArray.length; i++) {
      if (!Object.hasOwn(argsArray, i)) return unread()
      const args = argsArray[i]
      const fn = fnArray[i]
      if (fn === SAVE) saved.push({...state})
      if (fn === RESTORE) state = saved.pop() ?? state // PDF.js ignores a restore without a save
      if (fn === BEGIN_FORM) {
        callers.push([state, saved])
        state = {...state}
        const formArgs = denseCopy(args)
        if (formArgs?.[0]) state.ctm = compose(state.ctm, matrix(formArgs[0]))
        saved = []
      }
      if (fn === END_FORM && callers.length) [state, saved] = callers.pop()
      if (fn === BEGIN_ANNOTATION) {
        annotations.push([state, saved])
        state = initial()
        saved = []
      }
      if (fn === END_ANNOTATION && annotations.length) [state, saved] = annotations.pop()
      if (fn === BEGIN_MARKED) marked.push(false)
      if (fn === BEGIN_MARKED_PROPS) {
        const [tag, group] = denseCopy(args) ?? fail('invalid extraction')
        marked.push(tag === 'OC' && isVisible !== undefined && isVisible(group) === false)
      }
      if (fn === END_MARKED) marked.pop()
      const inAnnotation = annotations.length > 0
      // A page that PDF.js repaired can stop inside a text block. A valid page closes each one before the next.
      if (!inAnnotation && fn === BEGIN_TEXT) depth++
      if (!inAnnotation && fn === END_TEXT && --depth < 0) lostText = true
      if (view && !inAnnotation && fn >= MASK && !marked.includes(true)) {
        for (const square of pictures(fn, args, state.ctm)) squares.push(square) // too many for the arguments of one call
      }
      const font = selectedFont(fn, args)
      if (font !== undefined) {
        commonObjs ??= page.commonObjs
        // A failed font resolves to an error string. Never keep or forward it.
        const loaded = commonObjs.has(font.id) && commonObjs.get(font.id)
        state.broken = typeof loaded === 'string'
        state.missing = loaded?.missingFile === true
        state.size = font.size
        state.scale = widthScale(loaded)
        anyBrokenFont ||= state.broken
      }
      textState(state, fn, args)
      if (fn !== SHOW_TEXT) continue
      const glyphs = denseCopy(firstArgument(args), undefined, readGlyph)
      if (!glyphs) return unread()
      lostText ||= state.broken || (inAnnotation && glyphs.some(visible))
      // A second show without a new text position can be merged into the same PDF.js item.
      const origin = compose(state.ctm, state.origin)
      state.origin = null
      if (inAnnotation) continue
      const hidden = marked.includes(true)
      const unseen = state.mode === 3 || state.mode === 7
      for (const glyph of glyphs) {
        if (typeof glyph?.unicode !== 'string') continue
        // PDF.js takes U+000B and U+000C for white space and drops them, so only the glyph shows them.
        lostText ||= isUnreadable(glyph.unicode)
        if (!visible(glyph)) continue
        lostText ||= hidden || !glyph.vmetric && isSwappedLigature(glyph.unicode) // vertical text is not turned around
        invisibleText ||= unseen
      }
      if (!runs) continue
      if (!glyphs.some(g => typeof g === 'object')) {
        movePen(state, glyphs, false)
        continue
      }
      if (!glyphs.every(g => typeof g === 'number' || typeof g?.unicode === 'string' && g.unicode.length)) {
        runs = null
        continue
      }
      const text = glyphs.map(g => typeof g === 'number' ? '' : g.unicode).join('')
      const run = {...state, origin, glyphs, text, vertical: glyphs.some(g => typeof g === 'object' && g.vmetric)}
      movePen(state, glyphs, run.vertical)
      shows.push(run)
      if (text.trim()) runs.push(run)
    }
    // PDF.js does not end a form that it gave up on, such as one that calls itself. Which font was current is then unknown.
    if (callers.length) lostText ||= anyBrokenFont
    return result(runs, lostText || depth !== 0)
  } catch { return unread() } // the text that was read stays usable, but nothing proves it is all of it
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
  if (isMixed(text, rtl)) return mixedKey(str) === mixedKey(text) ? {precisionReason: 'mixed-direction'} : null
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

/** Turn a list of [start, end] pairs around, and keep each pair in order. */
function mirror(positions) {
  positions.reverse()
  for (let i = 0; i < positions.length; i += 2) [positions[i], positions[i + 1]] = [positions[i + 1], positions[i]]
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
  if (rtl) mirror(positions)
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

// ---- The painted glyphs of each text item ----

/** Largest distance, in PDF units, between where a glyph is painted and where the text item says it is. */
const TOLERANCE = 0.5
// Bounds the search for the place where an item continues after text that is not on the page.
const MAX_SKIPPED = 20_000_000
const MAX_TRIES = 64

const isMixed = (text, rtl) => /\p{Cf}/u.test(text) || (rtl || rtlScript.test(text)) &&
  (!rtl || /[<>\p{N}]/u.test(text) || Array.from(text).some(c => /\p{L}/u.test(c) && !rtlScript.test(c)))

/** Where a point lies seen from the start of an item: along its line, and across it. */
function seenFrom({transform: [a, b, , , e, f]}, {x, y}) {
  const em = Math.hypot(a, b)
  return {along: ((x - e) * a + (y - f) * b) / em, across: Math.abs((y - f) * a - (x - e) * b) / em}
}
const startsAt = (item, token) => Math.hypot(token.x - item.transform[4], token.y - item.transform[5]) <= TOLERANCE

/**
 * Find each item in the stream: {from, to, mixed} as UTF-16 offsets of the visible characters, or null. PDF.js reads the same
 * operators in the same order, but it leaves out what is off the page, and it splits and joins operators. An item that is
 * not where the last one ended must begin where its first glyph is painted or, without places, be the only one left.
 */
function locate(items, {text, owner, tokens}) {
  let next = 0, lost = false, budget = MAX_SKIPPED
  return items.map(item => {
    const str = item.str.replace(/\s/g, '')
    if (!str) return null
    const rtl = item.dir === 'rtl'
    if (isMixed(str, rtl)) {
      const from = next, to = next + str.length
      lost ||= mixedKey(text.slice(from, to)) !== mixedKey(str)
      if (lost) return {mixed: true}
      next = to
      return {from, to, mixed: true}
    }
    const visual = rtl ? Array.from(str).reverse().join('') : str
    const find = start => {
      const at = text.indexOf(visual, start)
      budget -= (at < 0 ? text.length : at) - start
      return at
    }
    let from = text.startsWith(visual, next) ? next : find(next)
    for (let tries = 0; from >= 0 && budget > 0 && tries < MAX_TRIES; tries++, from = find(from + 1)) {
      const token = tokens[owner[from]]
      const placed = Number.isFinite(token.x) && item.transform.length === 6
      if (placed ? startsAt(item, token) : (from === next && !lost) || find(from + 1) < 0) {
        lost = false
        next = from + visual.length
        return {from, to: next}
      }
      if (!placed) break
    }
    lost = true
    return null
  })
}

/**
 * Code point offsets of the spaces that the page does not paint: PDF.js writes one for a wide gap between two glyphs. Only a
 * space between two glyphs that follow each other in the stream is known to be made. Anything else counts as painted.
 */
export function inferredSpaces(items, runs, stream) {
  // The usual page: one operator for each item, with the same text. PDF.js added nothing.
  if (!runs || items.length === runs.length && items.every(({str}, i) => str === runs[i].text)) return []
  const {owner, tokens} = stream()
  const found = []
  let previous = -1, waiting = []
  for (const [i, place] of locate(items, stream()).entries()) {
    const {str, dir, offset} = items[i]
    const rtl = dir === 'rtl'
    let at = offset, seen = 0
    for (const c of str) {
      if (/\s/.test(c)) {
        if (c === ' ') waiting.push(at)
      } else {
        // The first UTF-16 unit of this character in reading order, and below the last one. A surrogate pair has two.
        const here = !place || place.mixed ? -1 : rtl ? place.to - 1 - seen : place.from + seen
        if (waiting.length && here >= 0 && previous >= 0 && Math.abs(here - previous) === 1) {
          const [before, after] = here > previous ? [previous, here] : [here, previous]
          const [a, b] = [tokens[owner[before]], tokens[owner[after]]]
          if (a !== b && !b.space && !a.inner && !b.inner) found.push(...waiting)
        }
        waiting = []
        previous = here < 0 ? -1 : rtl ? here - c.length + 1 : here + c.length - 1
        seen += c.length
      }
      at++
    }
  }
  return found
}

/** A cell {start, end} on the line of the item, or null when the glyph is not on it or is another size. */
function cellOn(item, token) {
  const [a, b, c, d] = item.transform
  const near = (v, w) => Math.abs(v - w) <= Math.max(0.001, Math.abs(w) * 1e-4)
  if (!near(token.a, a) || !near(token.b, b) || token.c * c + token.d * d <= 0 || Math.abs(token.c * d - token.d * c) > 1e-3 * Math.hypot(token.c, token.d) * Math.hypot(c, d)) return null
  const {along, across} = seenFrom(item, token)
  if (!inRange(token.width) || token.width < 0 || !(across <= TOLERANCE)) return null
  return {start: along, end: along + token.width * Math.hypot(a, b)}
}

/**
 * Measure one horizontal item from the glyphs that were painted for it. Every glyph must have the size of the item and lie on its
 * line, and the last one must end where the item ends. locate() has already checked where the first one starts. If anything
 * disagrees, the item has no measured cells.
 */
function proveItem(item, {from, to}, {owner, tokens}) {
  const {str, dir, transform, width} = item
  if (transform.length !== 6 || !transform.every(inRange) || !inRange(width) || width <= 0 || !Math.hypot(transform[0], transform[1])) return unmatched
  const first = owner[from], last = owner[to - 1]
  if (owner[from - 1] === first || owner[to] === last) return unmatched // half a glyph
  const cells = []
  for (let i = first; i <= last; i++) {
    const token = tokens[i]
    if (token.isRotated) return {precisionReason: 'rotated-glyph'}
    const cell = cellOn(item, token)
    if (!cell) return unmatched
    cells.push(token.mark ? {start: cell.start, end: cell.start} : cell)
  }
  const end = cells.at(-1).end
  const chars = Array.from(dir === 'rtl' ? Array.from(str).reverse().join('') : str)
  const trailing = /\s$/.test(chars.join(''))
  const following = trailing && tokens[last + 1] ? cellOn(item, tokens[last + 1])?.start : undefined
  // The width of an item ends with its last glyph, or where the next one starts when a gap follows.
  if (Math.abs(width - end) > TOLERANCE && !(typeof following === 'number' && Math.abs(width - following) <= TOLERANCE)) return unmatched
  const positions = []
  let unit = from
  for (const [i, c] of chars.entries()) {
    if (/\s/.test(c)) {
      if (i && /\s/.test(chars[i - 1])) return unmatched // white space that was collapsed
      const token = unit < to ? owner[unit] : last + 1 // the glyph after the space
      const {space} = tokens[token] ?? {}
      const painted = space && cellOn(item, space)
      const cell = painted ?? {start: token > first ? cells[token - first - 1].end : NaN, end: token > last ? following : cells[token - first].start}
      if (!(cell.end > cell.start) || (unit > from && owner[unit - 1] === token)) return unmatched
      positions.push(cell.start, cell.end)
      continue
    }
    const {start, end} = cells[owner[unit] - first]
    positions.push(start, end)
    unit += c.length
  }
  return {positions: logicalCells(str, positions.map(v => v / width), dir === 'rtl')}
}

/** Cells in reading order. A combining mark has the cell of its base. */
function logicalCells(str, positions, rtl) {
  if (rtl) mirror(positions)
  for (const [i, c] of Array.from(str).entries()) {
    if (!i || !/^\p{Mn}$/u.test(c) || positions[2 * i] !== positions[2 * i + 1]) continue
    positions[2 * i] = positions[2 * i - 2]
    positions[2 * i + 1] = positions[2 * i - 1]
  }
  return positions
}

/** A white-space item of PDF.js covers the gap between two glyphs. Its size is not always the size of the gap. */
function proveGap(item, before, after) {
  if (Array.from(item.str).length !== 1 || !before || !after || !inRange(item.width) || item.width <= 0) return unmatched
  const start = cellOn(item, before)?.end, end = cellOn(item, after)?.start
  return Math.abs(start) <= TOLERANCE && Math.abs(end - item.width) <= TOLERANCE && end > start ? {positions: [start / item.width, end / item.width]} : unmatched
}

/**
 * The option `mergedRuns`: decide for each item by itself. An item can hold many operators, a part of one, or other white space
 * than its operators. Only an item whose glyphs are all painted where it says they are gets measured cells.
 */
export function alignMerged(items, runs, stream) {
  if (!runs) return items.map(() => ({precisionReason: 'no-glyph-data'}))
  const painted = stream()
  const places = locate(items, painted)
  const {owner, tokens} = painted
  const whole = alignRuns(items, runs) // the default, kept where the places prove it
  let previous
  return items.map((item, i) => {
    const place = places[i]
    if (!item.str.trim()) {
      return item.dir === 'ttb' || previous === undefined ? unmatched : proveGap(item, tokens[previous], tokens[previous + 1])
    }
    if (!place || place.from === undefined) {
      previous = undefined
      return place?.mixed ? {precisionReason: 'mixed-direction'} : unmatched
    }
    previous = owner[place.to - 1]
    if (place.mixed) return {precisionReason: 'mixed-direction'}
    const {run} = tokens[previous]
    if (item.dir !== 'ttb' && !run.vertical) {
      const proof = proveItem(item, place, painted)
      return proof.positions && !whole[i].precisionReason ? whole[i] : proof
    }
    // A vertical line is measured only as one whole operator.
    const alone = tokens[owner[place.from]].run === run && tokens[owner[place.from] - 1]?.run !== run && tokens[previous + 1]?.run !== run
    const measured = alone && pair(item, run)
    if (!measured) return unmatched
    if (!measured.advances) return measured
    return measure(item, run, item.str, true, false, false).positions ? measured : unmatched
  })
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
  let minF = Infinity, maxF = -Infinity
  for (let i = 0; i < positions.length; i += 2) {
    if (positions[i] >= positions[i + 1]) return fallback
    minF = Math.min(minF, positions[i])
    maxF = Math.max(maxF, positions[i + 1])
  }
  let shifts, minS = 0, maxS = 1
  if (sideways !== undefined) {
    shifts = denseCopy(sideways, 2 * count)
    if (dir !== 'ttb' || !shifts?.every(inRange)) return fallback
    minS = Infinity; maxS = -Infinity
    for (let i = 0; i < shifts.length; i += 2) {
      if (shifts[i] >= shifts[i + 1]) return fallback
      minS = Math.min(minS, shifts[i])
      maxS = Math.max(maxS, shifts[i + 1])
    }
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
    if (f0 === f1) return fractions({dir, precisionReason: 'no-glyph-data'}, n, start, end)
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
