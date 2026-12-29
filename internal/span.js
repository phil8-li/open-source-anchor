import {codePointLength, denseCopy, fail, isText, readAnchor, readSource, sliceCodePoints} from './text.js'

/** A continuous range, never a concatenated string with invented page separators. */
export function anchorSpan(doc, range) {
  const {scope, id, version, pages} = readSource(doc)
  const {start, end} = range ?? {}
  const {page: first, offset: left} = start ?? {}
  const {page: last, offset: right} = end ?? {}
  if (![first, last, left, right].every(Number.isSafeInteger) || first < 1 || last < first || last > pages.length ||
    left < 0 || right < 1) fail('invalid coordinates')
  const segments = []
  for (let page = first; page <= last; page++) {
    const chars = Array.from(pages[page - 1])
    const start = page === first ? left : 0
    const end = page === last ? right : chars.length
    const quote = chars.slice(start, end).join('')
    if (!isText(quote) || end > chars.length) fail('invalid range')
    segments.push(Object.freeze({scope, id, version, page, start, end, quote}))
  }
  return Object.freeze({scope, id, version, segments: Object.freeze(segments)})
}

export function readSpan(span, source) {
  const {scope, id, version, segments: values} = span ?? {}
  if (scope !== source.scope || id !== source.id) fail('wrong document')
  if (!isText(version) || !Array.isArray(values)) fail('invalid span')
  const segments = denseCopy(values, undefined, value => {
    if (value && typeof value === 'object' && 'coverage' in value) fail('unsupported selector')
    return readAnchor(value, source)
  }) ?? fail('invalid anchor')
  if (!segments.length) fail('invalid span')
  for (const [i, at] of segments.entries()) {
    if (at.version !== version || (i && (at.start !== 0 || at.page !== segments[i - 1].page + 1))) fail('invalid span')
  }
  return {scope, id, version, segments}
}

export function resolveSpan(span, doc) {
  const source = readSource(doc)
  const {version, segments} = readSpan(span, source)
  if (version !== source.version) return {status: 'reviewRequired'}
  for (const [i, segment] of segments.entries()) {
    const {page, start, end, quote} = segment
    const text = source.pages[page - 1]
    if (text === undefined || sliceCodePoints(text, start, end) !== quote ||
      (i < segments.length - 1 && end !== codePointLength(text))) return {status: 'conflict'}
  }
  return {status: 'verified'}
}
