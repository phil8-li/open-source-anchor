// PDF.js 6 OPS. Only simple 1:1 showText runs are eligible. Decline adjusted spacing,
// TJ numbers, ligatures, reordered text and changed operator layouts rather than inventing widths.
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

/** PDF.js resolves a font it could not load to an error string. The string is only tested, never kept or forwarded. */
function failedFont(page, id) {
  try {
    return page.commonObjs.has(id) && typeof page.commonObjs.get(id) === 'string'
  } catch { return false }
}

/** The font an operator selects, or undefined when it selects none. */
function selectedFont(fn, args) {
  if (fn === SET_FONT) return args[0]
  return fn === SET_GRAPHICS_STATE ? args?.[0]?.find?.(entry => entry?.[0] === 'Font')?.[1]?.[0] : undefined
}

/**
 * Read one page's operator list.
 * runs: one entry per text operator that paints something, or null when the operators are not simple enough to measure.
 * lostText: text was shown in a font PDF.js could not load. PDF.js drops those characters without an error.
 */
export async function readOperators(page) {
  let runs = []
  let brokenFont = false // is the current font one that PDF.js could not load
  let saved = [] // the q/Q stack of the page, or of the form that is running
  const callers = [] // [brokenFont, saved] of what called each running form
  let anyBrokenFont = false
  let lostText = false
  try {
    if (typeof page.getOperatorList !== 'function') return {runs: null, lostText}
    const {fnArray, argsArray} = await page.getOperatorList()
    for (let i = 0; i < fnArray.length; i++) {
      if (fnArray[i] === SAVE) saved.push(brokenFont)
      if (fnArray[i] === RESTORE) brokenFont = saved.pop() ?? brokenFont // PDF.js ignores a restore without a save
      if (fnArray[i] === BEGIN_FORM) {
        callers.push([brokenFont, saved])
        saved = []
      }
      if (fnArray[i] === END_FORM && callers.length) [brokenFont, saved] = callers.pop()
      const font = selectedFont(fnArray[i], argsArray[i])
      if (font !== undefined) {
        brokenFont = failedFont(page, font)
        anyBrokenFont ||= brokenFont
      }
      if (SPACING.includes(fnArray[i])) runs = null
      if (fnArray[i] !== SHOW_TEXT) continue
      const glyphs = argsArray[i][0]
      lostText ||= brokenFont
      // A string in a font that failed to load has no glyphs, and so has an empty string (numbers are TJ spacing).
      if (Array.isArray(glyphs) && !glyphs.some(g => typeof g === 'object')) continue
      if (!runs) continue
      if (!Array.isArray(glyphs) || !glyphs.every(g => typeof g?.unicode === 'string' && Array.from(g.unicode).length === 1)) {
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
  } catch { return {runs: null, lostText} } // an unavailable optional metric is not a text extraction failure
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

export function advancesFor(values, count) {
  if (!Array.isArray(values) || values.length !== count) return null
  const widths = Array.from(values)
  if (!widths.every(w => Number.isFinite(w) && w >= 0)) return null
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
