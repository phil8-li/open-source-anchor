// Synchronous, browser-portable change detector over canonical fields. Not an authentication token.
import {fail, isText, keysWithin, ownFields, readAnchor} from './text.js'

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

export function fingerprint({pageCount, truncated, needsExtraction, pages}) {
  return 'text-v1:' + digest(JSON.stringify([pageCount, truncated, needsExtraction,
    pages.map(p => [p.page, p.status, p.reason ?? null, digest(p.text)])]))
}

export function seal(record) {
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') seal(value)
  }
  return Object.freeze(record)
}

const POSITION = ['page', 'start', 'end']
const ORIGIN = ['version', ...POSITION]
const BINDING = ['extractionId', 'pageCount', 'coverage', 'missingPages', 'uniquenessProven', 'multipleMatches']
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
    !Array.isArray(c.missingPages)) fail('invalid confirmation')
  c.from = from
  c.missingPages = Array.from(c.missingPages)
  return c
}

export function readDecisionAnchor(input) {
  const a = ownFields(input)
  if (!a || !keysWithin(a, new Set([...ANCHOR, 'decisionId'])) || !isText(a.scope) || !isText(a.id) ||
    !isText(a.extractionId) || !Number.isSafeInteger(a.pageCount) || a.pageCount > 100000 ||
    !Array.isArray(a.missingPages)) fail('invalid confirmation')
  readAnchor(a, a)
  a.missingPages = Array.from(a.missingPages)
  if (a.page > a.pageCount || a.missingPages.some((n, i, all) => !Number.isSafeInteger(n) ||
    n <= (all[i - 1] ?? 0) || n > a.pageCount || n === a.page) ||
    a.coverage !== (a.missingPages.length ? 'partial' : 'complete') || typeof a.multipleMatches !== 'boolean' ||
    a.uniquenessProven !== (!a.multipleMatches && a.coverage === 'complete') || decisionId(a) !== a.decisionId)
    fail('invalid confirmation')
  return seal({...a})
}

export function readDecision(input) {
  try {
    const d = ownFields(input)
    const anchor = readDecisionAnchor(d?.anchor)
    if (d.status !== 'confirmed' || !keysWithin(d, new Set(['status', 'anchor', ...BINDING])) ||
      !Array.isArray(d.missingPages)) fail('invalid confirmation')
    d.missingPages = Array.from(d.missingPages)
    if (BINDING.some(k => k !== 'missingPages' && d[k] !== anchor[k]) ||
      d.missingPages.length !== anchor.missingPages.length || d.missingPages.some((n, i) => n !== anchor.missingPages[i]))
      fail('invalid confirmation')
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
