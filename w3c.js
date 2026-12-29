// SA-05 optional W3C Web Annotation selector adapter (entry point "open-source-anchor/w3c"). No dependencies.
//
// Mapping (W3C Web Annotation Data Model, Recommendation 23 February 2017):
//   one physical page          -> one SpecificResource whose `source` is that page's IRI (caller-provided list)
//   anchor.quote               -> TextQuoteSelector.exact
//   text before / after        -> TextQuoteSelector.prefix / suffix, only when includeContext is true
//   anchor.start / anchor.end  -> TextPositionSelector.start / end
// The W3C model counts Unicode code points, as the core does, so the default unit 'code-point' copies the numbers.
// unit 'utf-16' converts to and from UTF-16 code units (JavaScript string indexes) for DOM-based tools.
// No Unicode normalization is applied: 'e\u0301' stays two code points and never matches a precomposed 'é'.
import {readSpan, resolveSpan} from './internal/span.js'
import {deserializePdfAnchor, readDecisionAnchor, serializePdfAnchor} from './internal/coverage.js'
import {
  codePointLength, codePointToUtf16, contextAround, denseCopy, fail, findOccurrences, intWithin, isPlainObject, isSafeInteger, isText,
  isWellFormedString, keysWithin, ownFields, readAnchor, readOptions, readSource, sliceCodePoints, utf16ToCodePoint,
} from './internal/text.js'

/** JSON-LD context of the W3C Web Annotation Data Model, for hosts that wrap the target in an Annotation. */
export const W3C_CONTEXT = 'http://www.w3.org/ns/anno.jsonld'

const UNITS = Object.freeze(['code-point', 'utf-16'])
const IRI = /^[^\s\u0000-\u001f\u007f]+$/u
const PDF_KEY = 'https://github.com/phil8-li/open-source-anchor#pdfAnchor'
const RESOURCE_KEYS = new Set([PDF_KEY, '@context', 'id', 'type', 'source', 'selector', 'purpose', 'styleClass'])
// Descriptive properties of an External Web Resource (W3C model, section 3.3). They never change the selection.
const SOURCE_KEYS = new Set(['id', 'type', 'format', 'language', 'processingLanguage', 'textDirection', 'accessibility',
  'rights', 'canonical', 'via'])
const QUOTE_KEYS = new Set(['type', 'exact', 'prefix', 'suffix', 'id'])
const POSITION_KEYS = new Set(['type', 'start', 'end', 'id'])
const any = () => true
const isIri = value => isText(value) && IRI.test(value)
/** A value that passes `test`, or a non-empty array of such values (the W3C "0 or more" shape, when present). */
const oneOrMore = test => value => {
  if (test(value)) return true
  const list = denseCopy(value)
  return list?.length > 0 && list.every(test)
}
/** One or more non-blank, well-formed strings: purpose, styleClass and descriptive source properties. */
const isLabels = oneOrMore(isText)
const isIris = oneOrMore(isIri)
const optionalId = fields => !Object.hasOwn(fields, 'id') || isIri(fields.id)

/** Read options once; an unknown unit throws 'invalid unit' before any other option error, as it always has. */
function readW3cOptions(options, schema, defaults) {
  const given = options === undefined ? undefined : ownFields(options) ?? fail('invalid options')
  if (given && given.unit !== undefined && !UNITS.includes(given.unit)) fail('invalid unit')
  return readOptions(given, schema, defaults)
}

/** Snapshot of the caller's page IRIs: distinct, one per physical page. Throws 'invalid resources'. */
function readResources(resources, source) {
  const list = denseCopy(resources) ?? []
  if (list.length !== source.pages.length || !list.every(isIri) || new Set(list).size !== list.length)
    fail('invalid resources')
  return list
}

/**
 * Page IRIs `${base}#page=N` for N = 1..pageCount, following the PDF fragment convention of RFC 8118.
 * Any other list of distinct IRIs, one per physical page of one revision, works as well.
 */
export function pageResources(base, pageCount) {
  if (!isText(base) || !IRI.test(base) || base.includes('#') || !Number.isSafeInteger(pageCount) || pageCount < 1 ||
    pageCount > 100000) fail('invalid resources')
  return Array.from({length: pageCount}, (_, i) => `${base}#page=${i + 1}`)
}

/** UTF-16 code unit offset of a code point offset in text. Throws 'invalid coordinates'. */
export function toUtf16Offset(text, codePointOffset) {
  const u16 = isWellFormedString(text) && isSafeInteger(codePointOffset) && codePointOffset >= 0
    ? codePointToUtf16(text, codePointOffset) : -1
  if (u16 < 0) fail('invalid coordinates')
  return u16
}

/** Code point offset of a UTF-16 code unit offset in text. Throws 'invalid coordinates' inside a surrogate pair. */
export function toCodePointOffset(text, utf16Offset) {
  const cp = isWellFormedString(text) && isSafeInteger(utf16Offset) && utf16Offset >= 0
    ? utf16ToCodePoint(text, utf16Offset) : -1
  if (cp < 0) fail('invalid coordinates')
  return cp
}

/**
 * Describe a verified anchor as a W3C SpecificResource on its page resource.
 * The anchor must be verified against this exact revision: a different version label throws 'version mismatch',
 * changed text at the stored range throws 'stale anchor'.
 */
export function toSpecificResource(ref, doc, options) {
  const source = readSource(doc)
  if (ref && typeof ref === 'object' && 'segments' in ref) {
    const span = readSpan(ref, source)
    if (resolveSpan(span, source).status !== 'verified') fail('stale anchor')
    const settings = ownFields(options) ?? fail('invalid options')
    settings.resources = readResources(settings.resources, source)
    return {type: 'List', total: span.segments.length, items: span.segments.map(s => toSpecificResource(s, source, settings)), lossy: false, warnings: []}
  }
  const pdf = ref && typeof ref === 'object' && ('coverage' in ref || 'decisionId' in ref) ? readDecisionAnchor(ref) : null
  const at = readAnchor(pdf ?? ref, source)
  const {resources, unit, includeContext, maxContextChars, graphemeSafe} = readW3cOptions(options,
    {resources: any, unit: any, graphemeSafe: v => typeof v === 'boolean', includeContext: v => typeof v === 'boolean', maxContextChars: intWithin(0, 1000)},
    {unit: 'code-point', includeContext: false, maxContextChars: 32})
  const pages = readResources(resources, source)
  if (at.version !== source.version) fail('version mismatch')
  const text = source.pages[at.page - 1]
  if (text === undefined || sliceCodePoints(text, at.start, at.end) !== at.quote) fail('stale anchor')
  if (graphemeSafe) {
    const segments = new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text)
    for (const offset of [at.start, at.end]) {
      const index = codePointToUtf16(text, offset)
      if (index !== text.length && segments.containing(index)?.index !== index) fail('split grapheme')
    }
  }
  const quote = {type: 'TextQuoteSelector', exact: at.quote}
  if (includeContext) {
    const {prefix, suffix} = contextAround(Array.from(text), at.start, at.end, maxContextChars)
    Object.assign(quote, {prefix, suffix})
  }
  const [start, end] = unit === 'code-point' ? [at.start, at.end]
    : [codePointToUtf16(text, at.start), codePointToUtf16(text, at.end)]
  return {type: 'SpecificResource', source: pages[at.page - 1], ...(pdf ? {[PDF_KEY]: serializePdfAnchor(pdf)} : {}),
    selector: [quote, {type: 'TextPositionSelector', start, end}]}
}

/** The page IRI a `source` names: a string, or an External Web Resource object with only descriptive properties. */
function sourceId(value) {
  if (typeof value === 'string') return isText(value) ? value : fail('invalid selector')
  if (Array.isArray(value)) { // the W3C model allows exactly one source
    const ids = denseCopy(value, undefined, item => Array.isArray(item) ? fail('invalid selector') : sourceId(item))
    if (!ids) fail('invalid selector')
    fail(new Set(ids).size > 1 ? 'selector spans resources' : 'invalid selector')
  }
  const fields = ownFields(value)
  if (!fields || !isText(fields.id)) fail('invalid selector')
  if (!keysWithin(fields, SOURCE_KEYS)) fail('unsupported selector') // state, selector, scope: a nested SpecificResource
  if (Object.keys(fields).some(key => key !== 'id' && !isLabels(fields[key]))) fail('invalid selector')
  return fields.id
}

/** The one SpecificResource of a target (or a one-element target array), as a validated snapshot. */
function readResource(target) {
  let value = target
  if (Array.isArray(target)) {
    const list = denseCopy(target, undefined, ownFields) ?? []
    if (!list.length) fail('invalid selector')
    if (list.length > 1) {
      const ids = list.map(item => sourceId(item?.source ?? fail('invalid selector')))
      fail(new Set(ids).size > 1 ? 'selector spans resources' : 'invalid selector')
    }
    value = list[0]
  }
  const resource = ownFields(value)
  if (!resource || resource.type !== 'SpecificResource') fail('invalid selector')
  if (!keysWithin(resource, RESOURCE_KEYS)) fail('unsupported selector') // state, refinedBy, scope, renderedVia
  if (!optionalId(resource) || ['purpose', 'styleClass'].some(key => Object.hasOwn(resource, key) && !isLabels(resource[key])))
    fail('invalid selector')
  const context = resource['@context']
  if (Object.hasOwn(resource, '@context') && !isIris(context))
    fail(isPlainObject(context) ? 'unsupported selector' : 'invalid selector') // inline JSON-LD contexts are not read
  return resource
}

/** Snapshots of at most one quote and one position selector. A missing prefix or suffix reads as ''. */
function readSelectors(selector) {
  const list = Array.isArray(selector) ? denseCopy(selector, undefined, ownFields) ?? [] : selector === undefined ? [] : [ownFields(selector)]
  if (list.length < 1 || list.length > 2) fail('invalid selector')
  let quote
  let position
  for (const s of list) {
    if (!s || typeof s.type !== 'string') fail('invalid selector')
    if (s.type === 'TextQuoteSelector') {
      if (quote) fail('invalid selector')
      if (!keysWithin(s, QUOTE_KEYS)) fail('unsupported selector')
      if (!isText(s.exact) || (Object.hasOwn(s, 'prefix') && !isWellFormedString(s.prefix)) ||
        (Object.hasOwn(s, 'suffix') && !isWellFormedString(s.suffix)) || !optionalId(s)) fail('invalid selector')
      quote = {exact: s.exact, prefix: s.prefix ?? '', suffix: s.suffix ?? ''}
    } else if (s.type === 'TextPositionSelector') {
      if (position) fail('invalid selector')
      if (!keysWithin(s, POSITION_KEYS)) fail('unsupported selector')
      if (!isSafeInteger(s.start) || !isSafeInteger(s.end) || s.start < 0 || s.end <= s.start || !optionalId(s))
        fail('invalid selector')
      position = {start: s.start, end: s.end}
    } else {
      fail('unsupported selector') // RangeSelector, XPathSelector, FragmentSelector, ...
    }
  }
  return {quote, position}
}

function contextMatches(chars, start, end, {prefix, suffix}) {
  const before = codePointLength(prefix)
  return before <= start && chars.slice(start - before, start).join('') === prefix &&
    chars.slice(end, end + codePointLength(suffix)).join('') === suffix
}

/**
 * Read a W3C SpecificResource (or a one-element target array) back into a core anchor on this revision.
 * Returns {status:'anchored', anchor} or a data outcome: 'conflict' when position and quote disagree with the page
 * (including a position that does not fit the page in the declared unit), 'missing' or 'ambiguous' for a quote-only
 * selector. Malformed or unsupported input throws a fixed message.
 */
export function fromSpecificResource(target, doc, options) {
  const source = readSource(doc)
  const {resources, unit, page: expectedPage} = readW3cOptions(options,
    {resources: any, unit: any, page: intWithin(1, source.pages.length)}, {unit: 'code-point'})
  const pages = readResources(resources, source)
  const fields = ownFields(target)
  if (fields?.type === 'List') return importList(fields, source, pages, unit, expectedPage)
  const resource = readResource(fields ?? target)
  const index = pages.indexOf(sourceId(resource.source))
  if (index < 0) fail('unknown resource')
  const page = index + 1
  if (expectedPage !== undefined && expectedPage !== page) fail('page mismatch')
  const {quote, position} = readSelectors(resource.selector)
  const text = source.pages[index]
  const anchored = (start, end, exact) => {
    const anchor = {scope: source.scope, id: source.id, version: source.version, page, start, end, quote: exact}
    if (!Object.hasOwn(resource, PDF_KEY)) return {status: 'anchored', anchor}
    const saved = deserializePdfAnchor(resource[PDF_KEY])
    if (Object.keys(anchor).some(key => anchor[key] !== saved[key])) return {status: 'conflict'}
    return {status: 'anchored', anchor: saved}
  }
  if (position) {
    const chars = Array.from(text)
    const [start, end] = unit === 'utf-16'
      ? [utf16ToCodePoint(text, position.start), utf16ToCodePoint(text, position.end)] : [position.start, position.end]
    const fits = start >= 0 && end >= 0 && end <= chars.length // -1: past the end or inside a surrogate pair
    if (quote) { // two pieces of evidence: any disagreement, including a position off this page, is a conflict
      return fits && chars.slice(start, end).join('') === quote.exact && contextMatches(chars, start, end, quote)
        ? anchored(start, end, quote.exact) : {status: 'conflict'}
    }
    if (!fits) fail('invalid coordinates')
    const exact = chars.slice(start, end).join('')
    if (!isText(exact)) fail('invalid range')
    return anchored(start, end, exact)
  }
  // Quote only: search prefix + exact + suffix as one string, which is linear and stops at the second match.
  const {starts, more} = findOccurrences(text, quote.prefix + quote.exact + quote.suffix, 1)
  if (more || !starts.length) return {status: more ? 'ambiguous' : 'missing'}
  const start = starts[0] + codePointLength(quote.prefix)
  return anchored(start, start + codePointLength(quote.exact), quote.exact)
}

const unsupported = warning => ({status: 'unsupported', lossy: true, warnings: [warning]})
function importList(fields, source, resources, unit, page) {
  if (page !== undefined || !keysWithin(fields, new Set(['type', 'items', 'total', 'lossy', 'warnings'])) ||
    !Array.isArray(fields.items) ||
    (fields.lossy !== undefined && fields.lossy !== false) ||
    (fields.warnings !== undefined && (!Array.isArray(fields.warnings) || fields.warnings.length)))
    return unsupported('unsupported list')
  const segments = []
  try {
    const items = denseCopy(fields.items, undefined, ownFields)
    if (!items) return unsupported('unsupported resource')
    if (!items.length || items.length > source.pages.length || (fields.total !== undefined && fields.total !== items.length))
      return unsupported('unsupported list')
    for (const entry of items) {
      if (entry?.type !== 'SpecificResource' || PDF_KEY in entry) return unsupported('unsupported resource')
      const result = fromSpecificResource(entry, source, {resources, unit})
      if (result.status !== 'anchored') return {status: 'conflict', lossy: false, warnings: []}
      segments.push(result.anchor)
    }
    const {scope, id, version} = source
    const span = {scope, id, version, segments}
    if (resolveSpan(span, source).status !== 'verified') return unsupported('discontinuous selection')
    return {status: 'anchored', span, lossy: false, warnings: []}
  } catch { return unsupported('invalid or discontinuous selection') }
}

// A RangeSelector has one source. Preserve the quote as a second selector outside the range on normal exports.
// This explicit position-only profile reports the loss of quote evidence, rather than guessing text on import.
export function toRangeSelector(ref, doc, options) {
  const target = toSpecificResource(ref, doc, options)
  if (target.type === 'List' || PDF_KEY in target) return unsupported('use ordered resources or retain PDF evidence')
  const {start, end} = target.selector[1]
  const point = n => ({type: 'TextPositionSelector', start: n, end: n})
  return {type: 'SpecificResource', source: target.source, lossy: true, warnings: ['position only; quote omitted'],
    selector: {type: 'RangeSelector', startSelector: point(start), endSelector: point(end)}}
}

export function fromRangeSelector(target, doc, options) {
  try {
    const fields = ownFields(target)
    if (fields?.type !== 'SpecificResource' || !keysWithin(fields, new Set(['type', 'source', 'selector', 'lossy', 'warnings'])))
      return unsupported('unsupported resource')
    const range = ownFields(fields.selector)
    if (range?.type !== 'RangeSelector' || !keysWithin(range, new Set(['type', 'startSelector', 'endSelector'])))
      return unsupported('unsupported range')
    const point = value => {
      const p = ownFields(value)
      if (p?.type !== 'TextPositionSelector' || !keysWithin(p, new Set(['type', 'start', 'end'])) || p.start !== p.end)
        fail('unsupported selector')
      return p.start
    }
    const selector = {type: 'TextPositionSelector', start: point(range.startSelector), end: point(range.endSelector)}
    const result = fromSpecificResource({type: 'SpecificResource', source: fields.source, selector}, doc, options)
    return {...result, lossy: true, warnings: ['position only; quote omitted']}
  } catch { return unsupported('invalid range') }
}
