// PDF.js 6 OPS. Only simple 1:1 showText runs are eligible. Decline adjusted spacing,
// TJ numbers, ligatures, reordered text and changed operator layouts rather than inventing widths.
const SHOW_TEXT = 44
const SPACING = [33, 34, 35] // setCharSpacing, setWordSpacing, setHScale
export async function glyphRuns(page) {
  try {
    if (typeof page.getOperatorList !== 'function') return []
    const {fnArray, argsArray} = await page.getOperatorList()
    const runs = []
    for (let i = 0; i < fnArray.length; i++) {
      if (SPACING.includes(fnArray[i])) return []
      if (fnArray[i] !== SHOW_TEXT) continue
      const glyphs = argsArray[i][0]
      if (!Array.isArray(glyphs) || !glyphs.every(g => typeof g?.unicode === 'string' &&
        Array.from(g.unicode).length === 1 && !g.vmetric)) return []
      runs.push({text: glyphs.map(g => g.unicode).join(''), widths: glyphs.map(g => g.width)})
    }
    return runs
  } catch { return [] } // an unavailable optional metric is not a text extraction failure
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
