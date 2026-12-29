// Coordinates are zero-based, half-open Unicode code point offsets within a page.
import {fail, isObject, isSafeInteger, isText, readAnchor, readSource} from './internal/text.js'

export {relocate, confirmRelocation} from './relocation.js'
export {toUtf16Offset, toCodePointOffset} from './internal/text.js'

export function anchor(doc, range) {
  const source = readSource(doc)
  if (!isObject(range)) fail('invalid coordinates')
  const {page, start, end} = range
  if (![page, start, end].every(isSafeInteger) || page < 1 || page > source.pages.length || start < 0 || end <= start)
    fail('invalid coordinates')
  const chars = Array.from(source.pages[page - 1])
  const quote = chars.slice(start, end).join('')
  if (end > chars.length || !isText(quote)) fail('invalid range')
  return {scope: source.scope, id: source.id, version: source.version, page, start, end, quote}
}

export function resolve(ref, doc) {
  const source = readSource(doc)
  const at = readAnchor(ref, source)
  if (at.version === source.version) {
    const page = source.pages[at.page - 1]
    return {status: page !== undefined && Array.from(page).slice(at.start, at.end).join('') === at.quote
      ? 'verified' : 'conflict'}
  }
  // Exact matches in a different revision are suggestions, never verification.
  let candidate
  for (const [i, text] of source.pages.entries()) {
    const found = text.indexOf(at.quote)
    if (found < 0) continue
    if (candidate || text.indexOf(at.quote, found + 1) >= 0) return {status: 'ambiguous'}
    const start = Array.from(text.slice(0, found)).length
    candidate = {page: i + 1, start, end: start + at.end - at.start}
  }
  return candidate ? {status: 'candidate', candidate} : {status: 'missing'}
}

export {anchorSpan, resolveSpan} from './internal/span.js'
export {relocateReflow, confirmReflow} from './internal/reflow.js'
export {resolveBatch, relocateBatch} from './internal/batch.js'
