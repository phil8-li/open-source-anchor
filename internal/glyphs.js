// PDF.js 6 OPS. Only simple 1:1 showText runs are eligible. Decline adjusted spacing,
// TJ numbers, ligatures, reordered text and changed operator layouts rather than inventing widths.
import {denseCopy, fail, isText} from './text.js'

const SET_FONT = 37
const SHOW_TEXT = 44
const SPACING = [33, 34, 35] // setCharSpacing, setWordSpacing, setHScale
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

/**
 * PDF.js resolves a font it could not load to an error string. The string is only tested, never kept or forwarded.
 * A font that PDF.js has not registered yet is still being installed for drawing, so it did load.
 */
const failedFont = (commonObjs, id) => commonObjs.has(id) && typeof commonObjs.get(id) === 'string'

/** A glyph that is not known to be white space. Numbers between glyphs are TJ spacing. */
const visible = glyph => typeof glyph === 'object' && !/^\s+$/.test(glyph.unicode)

function readGlyph(glyph) {
  if (!glyph || typeof glyph !== 'object') return glyph
  const {unicode, vmetric, width} = glyph
  return {unicode, vmetric: Array.isArray(vmetric) ? denseCopy(vmetric) ?? fail('invalid extraction') : vmetric, width}
}

function firstArgument(args) {
  const list = denseCopy(args)
  if (!list?.length) fail('invalid extraction')
  return list[0]
}

function fontId(args) {
  const id = firstArgument(args)
  return isText(id) ? id : fail('invalid extraction')
}

/** The font an operator selects, or undefined when it selects none. */
function selectedFont(fn, args) {
  if (fn === SET_FONT) return fontId(args)
  if (fn !== SET_GRAPHICS_STATE) return undefined
  const fonts = denseCopy(firstArgument(args), undefined, entry => {
    const pair = denseCopy(entry) ?? fail('invalid extraction')
    if (!pair.length) fail('invalid extraction')
    return pair[0] === 'Font' ? fontId(pair[1]) : undefined
  }) ?? fail('invalid extraction')
  return fonts.find(id => id !== undefined)
}

/**
 * Read one page's operator list.
 * runs: one entry per text operator of the page itself that paints something, or null when the operators are not simple enough
 * to measure.
 * lostText: the page draws text that PDF.js left out of the page text without an error: text in a font it could not load, or
 * text in an annotation. Also true when the page has an operator list that cannot be read, because then nothing was checked.
 */
export async function readOperators(page) {
  let runs = []
  let brokenFont = false // is the current font one that PDF.js could not load
  let saved = [] // the q/Q stack of the page, or of the form that is running
  const callers = [] // [brokenFont, saved] of what called each running form
  const annotations = [] // [brokenFont, saved] of what was running before each annotation that is running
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
      if (fnArray[i] === SAVE) saved.push(brokenFont)
      if (fnArray[i] === RESTORE) brokenFont = saved.pop() ?? brokenFont // PDF.js ignores a restore without a save
      if (fnArray[i] === BEGIN_FORM) {
        callers.push([brokenFont, saved])
        saved = []
      }
      if (fnArray[i] === END_FORM && callers.length) [brokenFont, saved] = callers.pop()
      if (fnArray[i] === BEGIN_ANNOTATION) {
        annotations.push([brokenFont, saved])
        brokenFont = false
        saved = []
      }
      if (fnArray[i] === END_ANNOTATION && annotations.length) [brokenFont, saved] = annotations.pop()
      const inAnnotation = annotations.length > 0
      const font = selectedFont(fnArray[i], args)
      if (font !== undefined) {
        commonObjs ??= page.commonObjs
        brokenFont = failedFont(commonObjs, font)
        anyBrokenFont ||= brokenFont
      }
      if (SPACING.includes(fnArray[i]) && !inAnnotation) runs = null
      if (fnArray[i] !== SHOW_TEXT) continue
      const glyphs = denseCopy(firstArgument(args), undefined, readGlyph)
      if (!glyphs) return {runs: null, lostText: true}
      lostText ||= brokenFont || (inAnnotation && glyphs.some(visible))
      // A string in a font that failed to load has no glyphs, and so has an empty string (numbers are TJ spacing).
      if (!glyphs.some(g => typeof g === 'object')) continue
      if (!runs || inAnnotation) continue
      if (!glyphs.every(g => typeof g?.unicode === 'string' && Array.from(g.unicode).length === 1)) {
        runs = null
        continue
      }
      const vertical = glyphs.every(g => Array.isArray(g.vmetric))
      if (!vertical && glyphs.some(g => g.vmetric)) runs = null
      else runs.push({text: glyphs.map(g => g.unicode).join(''), vertical,
        widths: glyphs.map(g => (vertical ? Math.abs(g.vmetric[0]) : g.width))})
    }
    // PDF.js does not end a form that it gave up on, such as one that calls itself. Which font was current is then unknown.
    if (callers.length) lostText ||= anyBrokenFont
    return {runs, lostText}
  } catch { return {runs: null, lostText: true} } // the text that was read stays usable, but nothing proves it is all of it
}

/**
 * Pair text items with operator runs, in order. PDF.js adds white-space items for the gap between two runs (table
 * cells, columns); those have no operator. Any other difference declines the whole page.
 */
export function alignRuns(items, runs) {
  const none = items.map(() => null)
  if (!runs) return none
  const drawn = runs.filter(run => run.text.trim())
  let next = 0
  const paired = items.map(({str, dir}) => {
    if (!str.trim()) return Array.from(str).length === 1 ? [1] : null // one character fills its whole gap
    const run = drawn[next++]
    if (run?.text !== str) next = Infinity
    return run && dir === (run.vertical ? 'ttb' : 'ltr') ? run.widths : null
  })
  return next === drawn.length ? paired : none
}

// Largest PDF real number (ISO 32000-1, Annex C). Keep highlight arithmetic finite.
export const inRange = value => Number.isFinite(value) && Math.abs(value) <= 3.403e38

/** Read the eight coordinates by index. Neither a prototype nor an iterator may fill a hole. */
export function readQuad(value) {
  const quad = denseCopy(value, 8)
  return quad?.every(inRange) ? quad : null
}

export function advancesFor(values, count) {
  const widths = denseCopy(values, count)
  if (!widths || !widths.every(w => Number.isFinite(w) && w >= 0)) return null
  const sum = widths.reduce((a, b) => a + b, 0)
  return sum > 0 && Number.isFinite(sum) ? widths : null
}

export function fractions(advances, n, start, end) {
  if (!advances) return [start / n, end / n]
  let total = 0, left = 0, right = 0
  for (let i = 0; i < n; i++) {
    total += advances[i]
    if (i < start) left = total
    if (i < end) right = total
  }
  return [left / total, right / total]
}
