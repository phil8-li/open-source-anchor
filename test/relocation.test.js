// SA-07 reviewable relocation: bounded candidates, explicit confirmation, never verified on a score.
import test from 'node:test'
import assert from 'node:assert/strict'
import {anchor, resolve, relocate, confirmRelocation} from '../index.js'
import {deepFreeze, rng, randomText, throwsClean, unchanged} from './helpers.js'

const SECRET = 'SECRET-41c9'
const v1 = deepFreeze({scope: 'lab', id: 'notes', version: '1', pages: ['Result: the 🧪 sample e\u0301tait stable.']})
const ref = deepFreeze(anchor(v1, {page: 1, start: 12, end: 20})) // '🧪 sample'
const v2 = deepFreeze({...v1, version: '2', pages: ['Cover 😀', 'Result: the 🧪 sample e\u0301tait stable.']})
const v2twice = deepFreeze({...v1, version: '2', pages: ['🧪 sample one', `${SECRET} then 🧪 sample two`]})
const v3 = deepFreeze({...v2, version: '3'})

test('ambiguous case written first: two exact copies are listed for review, never chosen', () => {
  const review = relocate(ref, v2twice)
  assert.equal(review.status, 'ambiguous')
  assert.equal(resolve(ref, v2twice).status, 'ambiguous')
  assert.deepEqual(review.candidates.map(({page, start, end}) => [page, start, end]), [[1, 0, 8], [2, 17, 25]])
  assert.equal(review.truncated, false)
  assert.ok(review.candidates.every(c => c.status === undefined && !('verified' in c)))
})

test('a single exact match stays a candidate with deterministic code point offsets', () => {
  const review = relocate(ref, v2)
  assert.deepEqual(review, {
    status: 'candidate', scope: 'lab', id: 'notes', version: '2',
    from: {version: '1', page: 1, start: 12, end: 20},
    candidates: [{scope: 'lab', id: 'notes', version: '2', page: 2, start: 12, end: 20,
      from: {version: '1', page: 1, start: 12, end: 20}}],
    truncated: false,
  })
  // Agrees with the core resolver's candidate.
  const core = resolve(ref, v2)
  assert.deepEqual({page: core.candidate.page, start: core.candidate.start, end: core.candidate.end},
    {page: 2, start: 12, end: 20})
  assert.deepEqual(relocate(ref, v2), review, 'repeated calls are identical')
})

test('surrounding text appears only when requested and stays within maxContextChars code points', () => {
  const plain = relocate(ref, v2twice)
  assert.ok(!JSON.stringify(plain).includes(SECRET))
  assert.ok(plain.candidates.every(c => !('prefix' in c) && !('suffix' in c)))
  const silent = relocate(ref, v2twice, {maxContextChars: 4})
  assert.ok(silent.candidates.every(c => !('prefix' in c)), 'a bound alone does not request context')
  const withContext = relocate(ref, v2twice, {includeContext: true, maxContextChars: 4})
  assert.deepEqual(withContext.candidates.map(({prefix, suffix, prefixTruncated, suffixTruncated}) =>
    ({prefix, suffix, prefixTruncated, suffixTruncated})), [
    {prefix: '', suffix: ' one', prefixTruncated: false, suffixTruncated: false},
    {prefix: 'hen ', suffix: ' two', prefixTruncated: true, suffixTruncated: false},
  ])
  assert.ok(!JSON.stringify(withContext).includes(SECRET))
  // Context counts code points: two astral characters are two units of context, four UTF-16 code units.
  const astral = relocate(ref, {...v2, pages: ['😀😀😀🧪 sample🧪🧪']}, {includeContext: true, maxContextChars: 2})
  assert.deepEqual([astral.candidates[0].prefix, astral.candidates[0].suffix], ['😀😀', '🧪🧪'])
  assert.equal(astral.candidates[0].start, 3)
})

test('candidate lists are bounded and truncation is explicit', () => {
  const many = {...v1, version: '2', pages: ['aaaaaa']}
  const short = anchor({...v1, pages: ['aa']}, {page: 1, start: 0, end: 2})
  const review = relocate(short, many, {maxCandidates: 2})
  assert.equal(review.status, 'ambiguous')
  assert.equal(review.candidates.length, 2)
  assert.equal(review.truncated, true)
  assert.equal(relocate(short, many).candidates.length, 5)
  assert.equal(relocate(short, many).truncated, false)
  assert.deepEqual(relocate(short, {...many, pages: ['a', 'a']}), {
    status: 'missing', scope: 'lab', id: 'notes', version: '2',
    from: {version: '1', page: 1, start: 0, end: 2}, candidates: [], truncated: false,
  })
})

test('same revision never relocates: verified or conflict, no candidates', () => {
  assert.equal(relocate(ref, v1).status, 'verified')
  const changed = relocate(ref, {...v1, pages: ['Result: the 🧪 simple étais stable.']})
  assert.equal(changed.status, 'conflict')
  assert.deepEqual(changed.candidates, [])
})

test('confirmation is a separate explicit step that re-verifies the exact text', () => {
  const [candidate] = relocate(ref, v2).candidates
  const confirmed = confirmRelocation(ref, v2, candidate)
  assert.deepEqual(confirmed, {status: 'confirmed',
    anchor: {scope: 'lab', id: 'notes', version: '2', page: 2, start: 12, end: 20, quote: '🧪 sample'}})
  assert.deepEqual(resolve(confirmed.anchor, v2), {status: 'verified'})
  // A reviewer may pick one of several ambiguous candidates explicitly.
  const second = relocate(ref, v2twice, {includeContext: true}).candidates[1]
  assert.equal(confirmRelocation(ref, v2twice, second).anchor.page, 2)
})

test('a score or a forged verified flag never upgrades a candidate', () => {
  const [candidate] = relocate(ref, v2).candidates
  for (const extra of [{score: 1}, {confidence: 0.99}, {status: 'verified'}, {similarity: 1}]) {
    throwsClean(() => confirmRelocation(ref, v2, {...candidate, ...extra}), 'invalid confirmation')
  }
  // relocate never returns 'verified' across revisions, even for an exact, unique, identical page.
  assert.equal(relocate(ref, {...v1, version: '2'}).status, 'candidate')
})

test('confirmation is rejected after a second revision', () => {
  const [candidate] = relocate(ref, v2).candidates
  // v3 has identical text at the same coordinates; the review was for v2, so it is stale.
  throwsClean(() => confirmRelocation(ref, v3, candidate), 'revision mismatch')
  throwsClean(() => confirmRelocation(ref, v1, {...candidate, version: '1'}), 'invalid confirmation')
})

test('mismatched coordinates, quote, scope, context or source anchor are rejected without leaking data', () => {
  const [candidate] = relocate(ref, v2, {includeContext: true, maxContextChars: 3}).candidates
  const markers = [SECRET, 'lab', 'notes', 'sample']
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, start: 13, end: 21}), 'candidate mismatch', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, end: 21}), 'candidate mismatch', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, page: 3}), 'candidate mismatch', markers)
  throwsClean(() => confirmRelocation({...ref, quote: '🧪 simple'}, v2, candidate), 'candidate mismatch', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, prefix: 'XYZ'}), 'context mismatch', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, suffixTruncated: false}), 'context mismatch', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, scope: SECRET}), 'wrong document', markers)
  throwsClean(() => confirmRelocation(ref, {...v2, id: SECRET}, candidate), 'wrong document', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, from: {...candidate.from, start: 11}}), 'candidate mismatch', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, page: 1.5}), 'invalid confirmation', markers)
  throwsClean(() => confirmRelocation(ref, v2, null), 'invalid confirmation', markers)
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, from: undefined}), 'invalid confirmation', markers)
})

test('malformed options and anchors are rejected before any output', () => {
  for (const options of [null, [], {includeContext: 'yes'}, {maxContextChars: -1}, {maxContextChars: 1001},
    {maxCandidates: 0}, {maxCandidates: 1001}, {includeContexts: true}]) {
    throwsClean(() => relocate(ref, v2, options), 'invalid options')
  }
  throwsClean(() => relocate({...ref, scope: SECRET}, v2), 'wrong document', [SECRET])
  throwsClean(() => relocate({...ref, end: 25}, v2), 'invalid anchor')
  throwsClean(() => relocate(ref, {...v2, pages: []}), 'invalid document')
})

test('inputs stay frozen and unchanged; results do not alias them', () => {
  const options = deepFreeze({includeContext: true, maxContextChars: 5, maxCandidates: 3})
  const checks = [unchanged(ref), unchanged(v2twice), unchanged(options)]
  const review = relocate(ref, v2twice, options)
  const candidate = deepFreeze(review.candidates[0])
  confirmRelocation(ref, v2twice, candidate)
  for (const check of checks) check()
  review.candidates[1].from.page = 99
  assert.equal(relocate(ref, v2twice, options).candidates[1].from.page, 1)
})

test('property: relocation agrees with resolve and a brute-force code point oracle (seeded, 300 cases)', () => {
  const next = rng(0x5a07)
  for (let n = 0; n < 300; n++) {
    const text = randomText(next, 10)
    const chars = Array.from(text)
    const start = next.int(0, chars.length - 1)
    const end = next.int(start + 1, Math.min(chars.length, start + 3))
    if (!chars.slice(start, end).join('').trim()) continue
    const a = anchor({scope: 's', id: 'i', version: '1', pages: [text]}, {page: 1, start, end})
    const target = {scope: 's', id: 'i', version: '2', pages: [randomText(next, 10), text.slice(0, next.int(0, text.length))]}
    target.pages = target.pages.map(p => p.isWellFormed() ? p : p.slice(0, -1))
    const review = relocate(a, target, {includeContext: true, maxContextChars: 2, maxCandidates: 1000})
    assert.equal(review.status, resolve(a, target).status)
    const q = Array.from(a.quote)
    const expected = []
    target.pages.forEach((p, i) => {
      const cs = Array.from(p)
      for (let k = 0; k + q.length <= cs.length; k++) {
        if (q.every((c, j) => cs[k + j] === c)) {
          expected.push({page: i + 1, start: k, end: k + q.length,
            prefix: cs.slice(Math.max(0, k - 2), k).join(''), suffix: cs.slice(k + q.length, k + q.length + 2).join('')})
        }
      }
    })
    assert.deepEqual(review.candidates.map(({page, start, end, prefix, suffix}) => ({page, start, end, prefix, suffix})), expected)
    for (const candidate of review.candidates) {
      const {anchor: moved} = confirmRelocation(a, target, candidate)
      assert.equal(resolve(moved, target).status, 'verified')
    }
  }
})

// Minimized regressions from the cross-family adversarial review. Each one failed before its fix.

test('review regression: returned context is all four fields or none', () => {
  const [candidate] = relocate(ref, v2, {includeContext: true, maxContextChars: 3}).candidates
  const {prefix, suffix, prefixTruncated, suffixTruncated, ...bare} = candidate
  const context = {prefix, suffix, prefixTruncated, suffixTruncated}
  assert.equal(confirmRelocation(ref, v2, candidate).status, 'confirmed')
  assert.equal(confirmRelocation(ref, v2, bare).status, 'confirmed', 'no context at all is a plain candidate')
  // Before the fix every proper subset was accepted, for example prefixTruncated without the prefix it describes.
  const keys = Object.keys(context)
  for (let mask = 1; mask < 15; mask++) {
    const partial = {...bare}
    keys.forEach((key, bit) => { if (mask & (1 << bit)) partial[key] = context[key] })
    throwsClean(() => confirmRelocation(ref, v2, partial), 'invalid confirmation', [SECRET, 'sample'])
  }
})

test('review regression: inherited fields never pass confirmation, and each field is read once', () => {
  const [candidate] = relocate(ref, v2, {includeContext: true, maxContextChars: 3}).candidates
  // Before the fix this was confirmed: Object.keys() saw no 'score' or 'status' and Object.hasOwn() skipped the prefix.
  const forged = Object.create({...candidate, score: 1, status: 'verified', prefix: 'TAMPERED'})
  throwsClean(() => confirmRelocation(ref, v2, forged), 'invalid confirmation', [SECRET, 'TAMPERED'])
  throwsClean(() => confirmRelocation(ref, v2, {...candidate, from: Object.create(candidate.from)}), 'invalid confirmation')
  class Choice { constructor() { Object.assign(this, candidate) } }
  throwsClean(() => confirmRelocation(ref, v2, new Choice()), 'invalid confirmation')
  // Null-prototype copies of a real candidate are plain data and are accepted.
  const bare = Object.assign(Object.create(null), candidate, {from: Object.assign(Object.create(null), candidate.from)})
  assert.equal(confirmRelocation(ref, v2, bare).status, 'confirmed')
  // An accessor is read once. Before the fix the confirmed anchor carried page '2' (a string).
  let reads = 0
  const flip = {...candidate}
  delete flip.page
  Object.defineProperty(flip, 'page', {enumerable: true, get: () => (reads++ ? '2' : 2)})
  assert.deepEqual(confirmRelocation(ref, v2, flip).anchor,
    {scope: 'lab', id: 'notes', version: '2', page: 2, start: 12, end: 20, quote: '🧪 sample'})
  assert.equal(reads, 1)
  // Options bags follow the same rule.
  throwsClean(() => relocate(ref, v2, Object.create({includeContext: true})), 'invalid options')
  assert.equal(relocate(ref, v2, Object.assign(Object.create(null), {includeContext: true})).candidates[0].prefix,
    'Result: the ')
})
