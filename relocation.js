// SA-07 reviewable relocation. Exported from the package root (see index.js).
// relocate() lists bounded, exact candidates for a human to review; confirmRelocation() is the only way a candidate
// becomes an anchor in the new revision, and it re-verifies the exact text. No score, similarity or fuzzy match exists.
import {
  codePointLength, contextAround, fail, findOccurrences, intWithin, isSafeInteger, isText, isWellFormedString, keysWithin,
  ownFields, readAnchor, readOptions, readSource, sliceCodePoints,
} from './internal/text.js'

export const OPTIONS = Object.freeze({
  includeContext: value => typeof value === 'boolean',
  maxContextChars: intWithin(0, 1000),
  maxCandidates: intWithin(1, 1000),
})
export const DEFAULTS = Object.freeze({includeContext: false, maxContextChars: 32, maxCandidates: 10})
const CONTEXT_KEYS = Object.freeze(['prefix', 'suffix', 'prefixTruncated', 'suffixTruncated'])
const CHOICE_KEYS = new Set(['scope', 'id', 'version', 'page', 'start', 'end', 'from', ...CONTEXT_KEYS])
const FROM_KEYS = new Set(['version', 'page', 'start', 'end'])

const fromOf = ref => ({version: ref.version, page: ref.page, start: ref.start, end: ref.end})

/**
 * Review where an anchor's exact quote occurs in a source revision.
 * Same revision: 'verified' or 'conflict', never candidates. Other revision: every exact occurrence (overlapping
 * ones included) in page then offset order, up to maxCandidates, with 'candidate' for one and 'ambiguous' for more.
 */
export function relocate(ref, doc, options) {
  const source = readSource(doc)
  const at = readAnchor(ref, source)
  const limits = readOptions(options, OPTIONS, DEFAULTS)
  if (at.version !== source.version) return listOccurrences(at, source, limits)
  const page = source.pages[at.page - 1]
  const verified = page !== undefined && sliceCodePoints(page, at.start, at.end) === at.quote
  return {...emptyReview(at, source), status: verified ? 'verified' : 'conflict'}
}

const emptyReview = (at, source) => ({status: 'missing', scope: source.scope, id: source.id, version: source.version, from: fromOf(at),
  candidates: [], truncated: false})

/** relocate() for any two revisions, also the same one. Not exported from the package. Takes validated snapshots only. */
export function listOccurrences(at, source, {includeContext, maxContextChars, maxCandidates}) {
  const review = emptyReview(at, source)
  const length = at.end - at.start
  for (const [i, text] of source.pages.entries()) {
    const {starts, more} = findOccurrences(text, at.quote, maxCandidates - review.candidates.length)
    const chars = includeContext && starts.length ? Array.from(text) : null
    for (const start of starts) {
      const candidate = {scope: source.scope, id: source.id, version: source.version, page: i + 1, start,
        end: start + length, from: fromOf(at)}
      review.candidates.push(chars ? {...candidate, ...contextAround(chars, start, start + length, maxContextChars)}
        : candidate)
    }
    if (more) {
      review.truncated = true // at least maxCandidates + 1 occurrences exist; stop scanning
      break
    }
  }
  const found = review.candidates.length + (review.truncated ? 1 : 0)
  review.status = found === 0 ? 'missing' : found === 1 ? 'candidate' : 'ambiguous'
  return review
}

/**
 * Snapshot and validate a confirmation choice. It must be a plain object (no inherited keys) with only candidate keys,
 * and carry either all four context fields, as relocate() returns them with includeContext, or none.
 */
function readChoice(value) {
  const choice = ownFields(value)
  const from = ownFields(choice?.from)
  const context = choice ? CONTEXT_KEYS.filter(key => Object.hasOwn(choice, key)).length : 0
  if (!choice || !keysWithin(choice, CHOICE_KEYS) || ![choice.scope, choice.id, choice.version].every(isText) ||
    ![choice.page, choice.start, choice.end].every(isSafeInteger) ||
    !from || !keysWithin(from, FROM_KEYS) || !isText(from.version) || ![from.page, from.start, from.end].every(isSafeInteger) ||
    (context !== 0 && context !== CONTEXT_KEYS.length) ||
    (context && (!isWellFormedString(choice.prefix) || !isWellFormedString(choice.suffix) ||
      typeof choice.prefixTruncated !== 'boolean' || typeof choice.suffixTruncated !== 'boolean')))
    fail('invalid confirmation')
  return {...choice, from, hasContext: context > 0}
}

/**
 * Explicitly accept one reviewed candidate. The host calls this only after a person chose the candidate.
 * Re-checks document, revision, source anchor, exact quote and any returned context, then returns a new anchor
 * in the reviewed revision. Throws instead of returning a partial or scored result.
 */
export function confirmRelocation(ref, doc, value) {
  const source = readSource(doc)
  return confirmOccurrence(readAnchor(ref, source), source, value, false)
}

/** confirmRelocation() on validated snapshots. Not exported from the package. */
export function confirmOccurrence(at, source, value, sameRevision) {
  const choice = readChoice(value)
  if (choice.scope !== source.scope || choice.id !== source.id) fail('wrong document')
  if (choice.version !== source.version) fail('revision mismatch')
  if (at.version === source.version && !sameRevision) fail('invalid confirmation') // nothing to relocate inside one revision
  const {from, page, start, end} = choice
  if (from.version !== at.version || from.page !== at.page || from.start !== at.start || from.end !== at.end ||
    page < 1 || page > source.pages.length || start < 0 || end - start !== at.end - at.start) fail('candidate mismatch')
  const chars = Array.from(source.pages[page - 1])
  if (end > chars.length || chars.slice(start, end).join('') !== at.quote) fail('candidate mismatch')
  if (choice.hasContext) {
    const prefixLength = codePointLength(choice.prefix)
    const suffixLength = codePointLength(choice.suffix)
    if (prefixLength > start || chars.slice(start - prefixLength, start).join('') !== choice.prefix ||
      chars.slice(end, end + suffixLength).join('') !== choice.suffix ||
      choice.prefixTruncated !== start - prefixLength > 0 || choice.suffixTruncated !== end + suffixLength < chars.length)
      fail('context mismatch')
  }
  return {status: 'confirmed',
    anchor: {scope: source.scope, id: source.id, version: source.version, page, start, end, quote: at.quote}}
}
