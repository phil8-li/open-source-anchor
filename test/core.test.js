// SA-01..SA-04 regression: replays the original contract and adds the hardening found while building SA-05..SA-07.
import test from 'node:test'
import assert from 'node:assert/strict'
import {anchor, resolve, toCodePointOffset, toUtf16Offset} from '../index.js'
import * as w3c from '../w3c.js'
import {deepFreeze, rng, randomText, throwsClean, unchanged} from './helpers.js'

const SECRET = 'SECRET-7f3a'
const doc = deepFreeze({scope: 'demo', id: 'report', version: '1', pages: ['A 🌍 result']})

test('SA-01 the README example still returns the same candidate', () => {
  const ref = anchor(doc, {page: 1, start: 2, end: 3})
  assert.deepEqual(ref, {scope: 'demo', id: 'report', version: '1', page: 1, start: 2, end: 3, quote: '🌍'})
  assert.deepEqual(resolve(ref, {...doc, version: '2', pages: ['cover', ...doc.pages]}),
    {status: 'candidate', candidate: {page: 2, start: 2, end: 3}})
})

test('SA-01 invalid boundaries, blank quotes, malformed Unicode and out-of-bounds ranges throw fixed messages', () => {
  const bad = [
    [{page: 0, start: 0, end: 1}, 'invalid coordinates'],
    [{page: 2, start: 0, end: 1}, 'invalid coordinates'],
    [{page: 1, start: -1, end: 1}, 'invalid coordinates'],
    [{page: 1, start: 2, end: 2}, 'invalid coordinates'],
    [{page: 1, start: 0.5, end: 2}, 'invalid coordinates'],
    [{page: 1, start: 0, end: 12}, 'invalid range'],
    [{page: 1, start: 1, end: 2}, 'invalid range'], // a blank quote (one space)
  ]
  for (const [range, message] of bad) throwsClean(() => anchor(doc, range), message)
  throwsClean(() => anchor({...doc, pages: ['\ud800 lone surrogate']}, {page: 1, start: 0, end: 1}), 'invalid document')
  throwsClean(() => anchor({...doc, scope: ' '}, {page: 1, start: 0, end: 1}), 'invalid document')
  throwsClean(() => anchor({...doc, pages: []}, {page: 1, start: 0, end: 1}), 'invalid document')
})

test('SA-01 hardening: null and non-object inputs throw the documented messages, not TypeErrors', () => {
  // Minimized regression: the baseline threw "Cannot read properties of null" TypeErrors here.
  throwsClean(() => anchor(null, {page: 1, start: 0, end: 1}), 'invalid document')
  throwsClean(() => anchor(doc, null), 'invalid coordinates')
  throwsClean(() => anchor(doc, undefined), 'invalid coordinates')
  throwsClean(() => resolve(null, doc), 'invalid anchor')
  throwsClean(() => resolve(anchor(doc, {page: 1, start: 0, end: 1}), null), 'invalid document')
  const pages = Object.setPrototypeOf(Array(1), doc.pages)
  throwsClean(() => anchor({...doc, pages}, {page: 1, start: 0, end: 1}), 'invalid document')
  // Sparse page arrays are rejected like the baseline did.
  throwsClean(() => anchor({...doc, pages: [, 'x']}, {page: 2, start: 0, end: 1}), 'invalid document') // eslint-disable-line no-sparse-arrays
})

test('SA-02 scope or document substitution throws; same revision compares the exact range', () => {
  const ref = anchor(doc, {page: 1, start: 4, end: 10})
  for (const patch of [{id: SECRET}, {scope: SECRET}]) throwsClean(() => resolve(ref, {...doc, ...patch}), 'wrong document', [SECRET])
  assert.deepEqual(resolve(ref, doc), {status: 'verified'})
  assert.deepEqual(resolve(ref, {...doc, pages: ['A 🌍 RESULT']}), {status: 'conflict'})
  assert.deepEqual(resolve({...ref, page: 9}, doc), {status: 'conflict'})
  throwsClean(() => resolve({...ref, quote: 'resul'}, doc), 'invalid anchor')
  throwsClean(() => resolve({...ref, version: ''}, doc), 'invalid anchor')
})

test('SA-03 one match is a candidate, overlaps and cross-page copies are ambiguous, none is missing', () => {
  const ref = anchor({...doc, pages: ['xx aa yy']}, {page: 1, start: 3, end: 5})
  const at = pages => resolve(ref, {...doc, version: '2', pages})
  assert.deepEqual(at(['', '🌍 aa']), {status: 'candidate', candidate: {page: 2, start: 2, end: 4}})
  assert.deepEqual(at(['aaa']), {status: 'ambiguous'})
  assert.deepEqual(at(['aa', 'aa']), {status: 'ambiguous'})
  assert.deepEqual(at(['a a']), {status: 'missing'})
})

test('SA-04 inputs stay unchanged and results never copy the document', () => {
  const source = deepFreeze({scope: 's', id: 'i', version: '1', pages: [`${SECRET} keep 试验 out`]})
  const ref = deepFreeze(anchor(source, {page: 1, start: 17, end: 19}))
  const check = unchanged(source)
  for (const version of ['1', '2']) {
    const out = resolve(ref, {...source, version})
    assert.ok(!JSON.stringify(out).includes(SECRET))
  }
  check()
})

test('SA-01/SA-03 property: candidates agree with a code point oracle (seeded, 400 cases)', () => {
  const next = rng(0x5a01)
  for (let n = 0; n < 400; n++) {
    const text = randomText(next, 12)
    const chars = Array.from(text)
    const start = next.int(0, chars.length - 1)
    const end = next.int(start + 1, chars.length)
    const quote = chars.slice(start, end).join('')
    if (!quote.trim()) continue
    const source = {scope: 's', id: 'i', version: '1', pages: [text]}
    const ref = anchor(source, {page: 1, start, end})
    assert.equal(ref.quote, quote)
    assert.equal(resolve(ref, source).status, 'verified')
    // Oracle: count occurrences on code point arrays (a different algorithm from indexOf on UTF-16).
    const pages = [randomText(next, 6), text]
    const q = Array.from(quote)
    const hits = []
    pages.forEach((p, i) => {
      const cs = Array.from(p)
      for (let k = 0; k + q.length <= cs.length; k++) if (q.every((c, j) => cs[k + j] === c)) hits.push({page: i + 1, start: k})
    })
    const out = resolve(ref, {...source, version: '2', pages})
    if (hits.length === 1) assert.deepEqual(out, {status: 'candidate', candidate: {...hits[0], end: hits[0].start + q.length}})
    else assert.equal(out.status, hits.length ? 'ambiguous' : 'missing')
  }
})

test('hardening: each Source and Anchor field is read once, so an accessor cannot change it after validation', () => {
  // Found while fixing the review's prototype findings: before, anchor() returned scope 42 (a number) here.
  let reads = 0
  const flipping = {id: 'report', version: '1', pages: ['A 🌍 result'], get scope() { return reads++ ? 42 : 'demo' }}
  assert.deepEqual(anchor(flipping, {page: 1, start: 2, end: 3}),
    {scope: 'demo', id: 'report', version: '1', page: 1, start: 2, end: 3, quote: '🌍'})
  assert.equal(reads, 1)
  let pageReads = 0
  const ref = {...anchor(doc, {page: 1, start: 2, end: 3})}
  delete ref.page
  Object.defineProperty(ref, 'page', {enumerable: true, get: () => (pageReads++ ? 9 : 1)})
  assert.deepEqual(resolve(ref, doc), {status: 'verified'})
  assert.equal(pageReads, 1)
})

test('compatibility: Sources and Anchors may still be class instances or inherit fields, as in 0.1.0', () => {
  // Only objects checked against a key allowlist (options, confirmation choices, W3C selectors) must be plain.
  class Revision {
    constructor(version, pages) { Object.assign(this, {scope: 'demo', id: 'report', version, pages}) }
  }
  const ref = anchor(new Revision('1', ['A 🌍 result']), {page: 1, start: 2, end: 3})
  assert.deepEqual(resolve(Object.create(ref), new Revision('2', ['cover', 'A 🌍 result'])),
    {status: 'candidate', candidate: {page: 2, start: 2, end: 3}})
})

test('UTF-16 and code-point offset helpers bridge JS string indexes and share the w3c implementation', () => {
  assert.equal(toUtf16Offset, w3c.toUtf16Offset)
  assert.equal(toCodePointOffset, w3c.toCodePointOffset)

  const page = 'A 🌍 result'
  assert.equal(page.length, 11)
  assert.deepEqual([0, 1, 2, 4, 5, 11].map(i => toCodePointOffset(page, i)), [0, 1, 2, 3, 4, 10])
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(i => toUtf16Offset(page, i)), [0, 1, 2, 4, 5, 11])

  const u16Start = page.indexOf('result')
  const ref = anchor(doc, {
    page: 1,
    start: toCodePointOffset(page, u16Start),
    end: toCodePointOffset(page, u16Start + 'result'.length),
  })
  assert.deepEqual({start: ref.start, end: ref.end, quote: ref.quote}, {start: 4, end: 10, quote: 'result'})
  assert.equal(page.slice(toUtf16Offset(page, ref.start), toUtf16Offset(page, ref.end)), 'result')

  assert.equal(toCodePointOffset('', 0), 0)
  assert.equal(toUtf16Offset('', 0), 0)
  assert.equal(toCodePointOffset('cafe\u0301', 5), 5)
  assert.equal(toUtf16Offset('cafe\u0301', 5), 5)
  assert.deepEqual([0, 1, 3, 5, 6].map(i => toCodePointOffset('a🇺🇳b', i)), [0, 1, 2, 3, 4])
  assert.deepEqual([0, 1, 2, 3, 4].map(i => toUtf16Offset('a🇺🇳b', i)), [0, 1, 3, 5, 6])
})

test('UTF-16 and code-point offset helpers throw invalid coordinates on surrogate splits, bounds, and bad inputs', () => {
  const page = 'A 🌍 result'
  throwsClean(() => toCodePointOffset(page, 3), 'invalid coordinates', [page])
  throwsClean(() => toCodePointOffset('a🇺🇳b', 2), 'invalid coordinates')
  throwsClean(() => toCodePointOffset('a🇺🇳b', 4), 'invalid coordinates')
  for (const bad of [-1, 12, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '0', null]) {
    throwsClean(() => toCodePointOffset(page, bad), 'invalid coordinates', [page])
  }
  for (const bad of [-1, 11, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '0', null]) {
    throwsClean(() => toUtf16Offset(page, bad), 'invalid coordinates', [page])
  }
  throwsClean(() => toCodePointOffset('', 1), 'invalid coordinates')
  throwsClean(() => toUtf16Offset('', 1), 'invalid coordinates')
  for (const badText of [`${SECRET}\ud800`, `\udfff${SECRET}`, null, undefined, 123, {}]) {
    throwsClean(() => toCodePointOffset(badText, 0), 'invalid coordinates', [SECRET])
    throwsClean(() => toUtf16Offset(badText, 0), 'invalid coordinates', [SECRET])
  }
})
