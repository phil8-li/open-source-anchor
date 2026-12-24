// Synchronous, browser-portable change detector over canonical fields. Not an authentication token.
import {codePointLength, fail, isText, keysWithin, ownFields, readAnchor} from './text.js'

function digest(text) {
  let a = 0x811c9dc5, b = 0x9e3779b9, c = 0x243f6a88, d = 0xb7e15162
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i)
    a = Math.imul(a ^ n, 0x01000193)
    b = Math.imul(b ^ (a >>> 16) ^ n, 0x85ebca6b)
    c = Math.imul(c ^ (b >>> 13) ^ n, 0xc2b2ae35)
    d = Math.imul(d ^ (c >>> 16) ^ n, 0x27d4eb2d)
  }
  return [a, b, c, d].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('')
}

// Reading every character of a long page is the slow part, and one document is checked once per decision. The digest and the
// length are remembered per page object together with the text they came from, and used only while the page still has exactly
// that text. So an edited page is always read again, nothing depends on who made the object, and the memory ends with the
// caller's page object.
const readings = new WeakMap()
function reading(page, text) {
  let known = readings.get(page)
  if (known?.text !== text) readings.set(page, known = {text})
  return known
}
const pageDigest = (page, text) => reading(page, text).digest ??= digest(text)
export const pageLength = (page, text) => reading(page, text).length ??= codePointLength(text)

/** On a snapshot of a page: the caller's page object. A symbol, because a host may add keys of any name to its pages. */
export const OWNER = Symbol('page')

/** `pages` are the caller's page objects, or snapshots that carry them as OWNER. */
export function fingerprint({pageCount, truncated, needsExtraction, pages}) {
  return 'text-v1:' + digest(JSON.stringify([pageCount, truncated, needsExtraction,
    pages.map(p => [p.page, p.status, p.reason ?? null, pageDigest(p[OWNER] ?? p, p.text), p.ocr ? [p.ocr.confidence, p.ocr.ambiguities,
      p.ocr.spans.map(s => [s.start, s.end, s.confidence])] : null, ...(p.incompleteText ? ['incompleteText'] : [])])]))
}

export function seal(record) {
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') seal(value)
  }
  return Object.freeze(record)
}

const POSITION = ['page', 'start', 'end']
const ORIGIN = ['version', ...POSITION]
const BINDING = ['extractionId', 'pageCount', 'coverage', 'missingPages', 'uncertainPages', 'uniquenessProven', 'multipleMatches']
const ANCHOR = ['scope', 'id', ...ORIGIN, 'quote', ...BINDING]
const CONTEXT = ['prefix', 'suffix', 'prefixTruncated', 'suffixTruncated']
const values = (fields, keys) => keys.map(k => fields[k])
export const candidateId = candidate => digest(JSON.stringify([
  ...values(candidate, ANCHOR), ...values(candidate.from, ORIGIN), ...values(candidate, CONTEXT),
]))
export const decisionId = anchor => digest(JSON.stringify(values(anchor, ANCHOR)))

export function readCandidate(input) {
  const c = ownFields(input)
  const from = ownFields(c?.from)
  if (!c || !from || !keysWithin(from, new Set(ORIGIN)) ||
    !keysWithin(c, new Set([...ANCHOR, 'from', 'candidateId', ...CONTEXT])) ||
    !Array.isArray(c.uncertainPages) || !Array.isArray(c.missingPages)) fail('invalid confirmation')
  c.uncertainPages = Array.from(c.uncertainPages)
  c.from = from
  c.missingPages = Array.from(c.missingPages)
  return c
}

export function readDecisionAnchor(input) {
  const a = ownFields(input)
  if (!a || !keysWithin(a, new Set([...ANCHOR, 'decisionId'])) || !isText(a.scope) || !isText(a.id) ||
    !isText(a.extractionId) || !Number.isSafeInteger(a.pageCount) || a.pageCount > 100000 ||
    !Array.isArray(a.uncertainPages) || !Array.isArray(a.missingPages)) fail('invalid confirmation')
  readAnchor(a, a)
  a.missingPages = Array.from(a.missingPages)
  a.uncertainPages = Array.from(a.uncertainPages)
  if (a.page > a.pageCount || a.missingPages.some((n, i, all) => !Number.isSafeInteger(n) ||
    n <= (all[i - 1] ?? 0) || n > a.pageCount || n === a.page) ||
    a.uncertainPages.some((n, i, all) => !Number.isSafeInteger(n) || n <= (all[i - 1] ?? 0) || n > a.pageCount) ||
    a.coverage !== (a.missingPages.length || a.uncertainPages.length ? 'partial' : 'complete') || typeof a.multipleMatches !== 'boolean' ||
    a.uniquenessProven !== (!a.multipleMatches && a.coverage === 'complete') || decisionId(a) !== a.decisionId)
    fail('invalid confirmation')
  return seal({...a})
}

export function readDecision(input) {
  try {
    const d = ownFields(input)
    const anchor = readDecisionAnchor(d?.anchor)
    if (d.status !== 'confirmed' || !keysWithin(d, new Set(['status', 'anchor', ...BINDING])) ||
      !Array.isArray(d.uncertainPages) || !Array.isArray(d.missingPages)) fail('invalid confirmation')
    for (const key of BINDING) {
      if (Array.isArray(anchor[key])) {
        d[key] = Array.from(d[key])
        if (d[key].length !== anchor[key].length || d[key].some((n, i) => n !== anchor[key][i])) fail('invalid confirmation')
      } else if (d[key] !== anchor[key]) fail('invalid confirmation')
    }
    return seal({...d, anchor})
  } catch { fail('invalid confirmation') }
}

export function serializePdfAnchor(value) {
  try { return JSON.stringify(readDecisionAnchor(value)) } catch { fail('invalid confirmation') }
}
export function deserializePdfAnchor(json) {
  if (typeof json !== 'string') fail('invalid confirmation')
  try { return readDecisionAnchor(JSON.parse(json)) } catch { fail('invalid confirmation') }
}
