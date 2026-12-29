import test from 'node:test'
import assert from 'node:assert/strict'
import {anchor, resolve, relocate, resolveBatch, relocateBatch} from '../index.js'
import {confirmPdfRelocation, resolvePdf, relocatePdf, revalidatePdfConfirmation,
  resolvePdfBatch, relocatePdfBatch, revalidatePdfBatch} from '../pdf.js'
import {fingerprint} from '../internal/coverage.js'
import {deepFreeze, randomText, rng, throwsClean} from './helpers.js'

const identity = {scope: 'demo', id: 'book', version: '2'}
const source = pages => ({...identity, pages})
const old = quote => ({...identity, version: '1', page: 1, start: 0, end: Array.from(quote).length, quote})
const doc = source(['🧪 aaaaaa e\u0301', 'hello', 'aaaa', ''])
const same = anchor(doc, {page: 1, start: 2, end: 6})
const refs = deepFreeze([old('a'), old('aa'), old('aaa'), old('aaaa'), old('🧪 '), old('e\u0301'), old('hello'),
  old('h'), old('aahe'), old('é'), same, {...same, page: 10}, {...same, page: 2}, old('aaaa')])

function extraction(texts, {incomplete, uncertain, truncated = false} = {}) {
  const pages = texts.map((text, i) => {
    const page = i + 1
    const base = {page, text, spans: [], rotation: 0, view: [0, 0, 60, 100]}
    if (!text) return {...base, status: 'needsExtraction', reason: truncated ? 'limit' : 'noText'}
    const entry = {...base, status: 'extracted'}
    if (page === incomplete) entry.incompleteText = true
    if (page === uncertain) entry.ocr = {text, confidence: 1, ambiguities: [], spans: [{start: 0, end: 1, confidence: 0.7}]}
    return entry
  })
  const needsExtraction = pages.filter(p => !p.text).map(p => p.page)
  const map = {pageCount: pages.length, truncated, pages, needsExtraction}
  return deepFreeze({...map, extractionId: fingerprint(map)})
}
const map = extraction(doc.pages, {incomplete: 1, uncertain: 3})
function confirm(ref, reading) {
  const [choice] = relocatePdf(ref, reading, identity, {includeSameRevision: true}).candidates
  const decision = confirmPdfRelocation(ref, reading, identity, choice, {humanSelected: true})
  assert.equal(decision.status, 'confirmed')
  return decision
}
const decision = confirm(old('hello'), map)
const saved = decision.anchor

function frozen(result) {
  if (result && typeof result === 'object') {
    assert.ok(Object.isFrozen(result))
    Object.values(result).forEach(frozen)
  }
}

function parity(batch, single, items, ...args) {
  const actual = batch(items, ...args)
  assert.deepEqual(actual, items.map(item => single(item, ...args)))
  if (batch !== resolveBatch && batch !== relocateBatch) actual.forEach(frozen)
  return actual
}

test('overlaps, mixed revisions and code point contexts match single calls in input order', () => {
  parity(resolveBatch, resolve, refs, doc)
  for (const options of [undefined, {maxCandidates: 1}, {includeContext: true, maxContextChars: 0},
    {includeContext: true, maxContextChars: 3, maxCandidates: 2}]) {
    parity(relocateBatch, relocate, refs, doc, options)
  }
  const text = source(['aaaa', 'aahe'])
  parity(resolveBatch, resolve, [old('aaaaaa'), old('aahe'), old('aaaaaahe')], text)
})

test('duplicate references never share mutable core results or candidates', () => {
  const ref = old('hello')
  const [a, b] = resolveBatch([ref, ref], doc)
  a.candidate.page = 10
  assert.deepEqual(b, resolve(ref, doc))
  const [c, d] = relocateBatch([ref, ref], doc)
  c.candidates[0].from.start = c.from.page = c.candidates[0].start = 10
  c.candidates.pop()
  assert.deepEqual(d, relocate(ref, doc))
})

test('partial coverage, saved anchors, repeated quotes and maxCandidates: 1', () => {
  for (const reading of [map, extraction(doc.pages, {truncated: true}), extraction(['hello', 'hello'])]) {
    const inputs = [...refs, saved, saved]
    parity(resolvePdfBatch, resolvePdf, inputs, reading, identity)
    for (const includeSameRevision of [false, true]) {
      const options = {includeSameRevision, maxCandidates: 1, includeContext: true, maxContextChars: 1}
      parity(relocatePdfBatch, relocatePdf, inputs, reading, identity, options)
    }
  }
  const [review] = relocatePdfBatch([same], map, identity, {maxCandidates: 1})
  assert.equal(review.multipleMatches, true)
  assert.deepEqual(review.uncertainPages, [1, 3])
  assert.deepEqual(review.missingPages, [4])
})

test('stored decisions preserve every reopen reason, even on unreadable inputs', () => {
  const invalid = {...decision, pageCount: 10}
  for (const [reading, id] of [[map, identity], [map, {...identity, id: 'other'}], [map, {...identity, version: '3'}],
    [extraction(['hello hello', '']), identity], [extraction(['hello', ''], {truncated: true}), identity],
    [{...map, extractionId: 'stale'}, identity], [null, identity], [map, null], [{get pages() { throw Error() }}, identity]]) {
    parity(revalidatePdfBatch, revalidatePdfConfirmation, [decision, invalid, null, decision], reading, id)
    parity(resolvePdfBatch, resolvePdf, [saved, {...saved, quote: 'bad'}], reading, id)
  }
  parity(relocatePdfBatch, relocatePdf, [saved], {...map, extractionId: 'stale'}, identity)
  throwsClean(() => resolvePdfBatch([saved, old('x')], null, identity), 'invalid extraction')
  throwsClean(() => relocatePdfBatch([old('x'), null], {...map, extractionId: 'bad'}, identity), 'invalid extraction')
})

test('dense arrays only, empty batches still validate source, identity and options', () => {
  for (const run of [items => resolveBatch(items, doc), items => relocateBatch(items, doc),
    items => resolvePdfBatch(items, map, identity), items => relocatePdfBatch(items, map, identity),
    items => revalidatePdfBatch(items, map, identity)]) {
    for (const bad of [null, {}, 'x', new Set(), Array(1), Object.setPrototypeOf(Array(1), [same])]) {
      throwsClean(() => run(bad), 'invalid batch')
    }
    assert.deepEqual(run([]), [])
  }
  for (const batch of [resolveBatch, relocateBatch]) {
    throwsClean(() => batch([], {}), 'invalid document')
    throwsClean(() => batch([null], {}), 'invalid document')
    throwsClean(() => batch([same, {...same, scope: 'other'}], doc), 'wrong document')
  }
  for (const batch of [resolvePdfBatch, relocatePdfBatch, revalidatePdfBatch]) {
    throwsClean(() => batch([], null, identity), 'invalid extraction')
    throwsClean(() => batch([], map, {...identity, bad: true}), 'invalid document')
  }
  for (const check of [items => relocateBatch(items, doc, {maxCandidates: 0}),
    items => relocatePdfBatch(items, map, identity, {maxCandidates: 0})]) {
    throwsClean(() => check([]), 'invalid options')
    throwsClean(() => check([null]), 'invalid anchor')
    throwsClean(() => check([same, null]), 'invalid options')
  }
  throwsClean(() => relocateBatch([], doc, {includeSameRevision: true}), 'invalid options')
})

function once(target) {
  const fields = new Set()
  return new Proxy(target, {get(obj, key) {
    assert.ok(!fields.has(key), `repeated read: ${String(key)}`)
    fields.add(key)
    return obj[key]
  }})
}

test('snapshot each field and element once, before reading the next element', () => {
  const reused = {...same}
  const items = [reused, null]
  Object.defineProperty(items, 1, {get() { return Object.assign(reused, old('hello')) }})
  const options = {includeContext: true, maxCandidates: 1}
  assert.deepEqual(relocateBatch(once(items), once({...doc, pages: once(doc.pages)}), once(options)),
    [same, old('hello')].map(ref => relocate(ref, doc, options)))
  const guarded = () => once({...map, pages: once(map.pages.map(once))})
  assert.deepEqual(relocatePdfBatch(once(refs.map(once)), guarded(), once(identity), once(options)),
    refs.map(ref => relocatePdf(ref, map, identity, options)))
  assert.deepEqual(resolvePdfBatch(once([once(same), once(saved)]), guarded(), once(identity)),
    [same, saved].map(ref => resolvePdf(ref, map, identity)))
  assert.deepEqual(revalidatePdfBatch(once([once(decision), once(decision)]), guarded(), once(identity)),
    [decision, decision].map(d => revalidatePdfConfirmation(d, map, identity)))
})

test('a later item cannot change the extraction identity used to check an earlier decision', () => {
  const reading = {...map}
  const items = [decision, decision]
  Object.defineProperty(items, 1, {get() {
    reading.extractionId = 'replaced'
    return decision
  }})
  assert.deepEqual(revalidatePdfBatch(items, reading, identity),
    [decision, decision].map(item => revalidatePdfConfirmation(item, map, identity)))
  const faulty = {...map, get extractionId() { throw Error() }}
  parity(resolvePdfBatch, resolvePdf, [saved, same, saved], faulty, identity)
  // Later item cannot mutate options after the first item snapshots them.
  const opts = {includeContext: true, maxCandidates: 1}
  const mutated = [old('hello'), null]
  Object.defineProperty(mutated, 1, {get() { opts.maxCandidates = 5; opts.includeContext = false; return old('a') }})
  assert.deepEqual(relocateBatch(mutated, doc, opts), [old('hello'), old('a')].map(r => relocate(r, doc, {includeContext: true, maxCandidates: 1})))
})

test('sparse arrays, stale fingerprints, inherited keys and short-quote indexes preserve exact parity', () => {
  // Sparse arrays fail with invalid batch before element or option errors, even when deleted mid-read.
  const holeBad = [null]
  holeBad.length = 2
  throwsClean(() => resolveBatch(holeBad, doc), 'invalid batch')
  const holeOpts = [same]
  holeOpts.length = 2
  throwsClean(() => relocateBatch(holeOpts, doc, {maxCandidates: 0}), 'invalid batch')
  const deleting = [null, same]
  Object.defineProperty(deleting, 0, {get() { delete deleting[1]; return same }})
  throwsClean(() => resolveBatch(deleting, doc), 'invalid batch')

  // Stale extractionId error priority in relocatePdfBatch matches single-call order.
  const stale = {...map, extractionId: 'stale'}
  const v1 = {...identity, version: '1'}
  const [v1Choice] = relocatePdf(old('hello'), map, v1, {includeSameRevision: true}).candidates
  const savedV1 = confirmPdfRelocation(old('hello'), map, v1, v1Choice, {humanSelected: true}).anchor
  throwsClean(() => relocatePdfBatch([], stale, identity), 'invalid extraction')
  throwsClean(() => relocatePdfBatch([], stale, identity, {maxCandidates: 0}), 'invalid options')
  throwsClean(() => relocatePdfBatch([saved, null], stale, identity), 'invalid anchor')
  throwsClean(() => relocatePdfBatch([savedV1, null], stale, identity), 'invalid extraction')
  throwsClean(() => relocatePdf(savedV1, stale, identity), 'invalid extraction')
  throwsClean(() => relocatePdfBatch([saved, null], stale, identity, {includeSameRevision: true}), 'invalid extraction')
  throwsClean(() => relocatePdfBatch([old('x'), null], stale, identity), 'invalid extraction')

  // Inherited decisionId triggers saved-anchor path in both PDF batch APIs.
  const inherited = Object.create({decisionId: 'x'})
  parity(resolvePdfBatch, resolvePdf, [inherited, same], map, identity)
  throwsClean(() => relocatePdfBatch([inherited], map, identity), 'invalid confirmation')

  // Exercise indexed 1-unit and 2..3-unit short-quote scanners (> 16 distinct quotes each) and BMP-only fast path.
  const ones = Array.from({length: 26}, (_, i) => old(String.fromCharCode(65 + i)))
  const twos = Array.from({length: 24}, (_, i) => old(`Q${i}`))
  const threes = Array.from({length: 20}, (_, i) => old(`C${String(i).padStart(2, '0')}`))
  const emojis = Array.from({length: 18}, (_, i) => old(String.fromCodePoint(0x1f600 + i)))
  const bmpDoc = source(['ABCDEFGHIJKLMNOPQRSTUVWXYZ Q0 Q1 Q23 C00 C19 Q0', 'C00 C00 AA BB'])
  const mixedDoc = source(['😀😁😂😃😄😅😆😇😈😉😊😋😌😍😎😏😐😑 Q0 Q23 C00 A Z', 'A 😀😀 Q0'])
  const shortBatch = [...ones, ...twos, ...threes, ...emojis, anchor(bmpDoc, {page: 1, start: 0, end: 5}),
    {...anchor(bmpDoc, {page: 1, start: 0, end: 5}), start: 40, end: 45}]
  parity(resolveBatch, resolve, shortBatch, bmpDoc)
  parity(relocateBatch, relocate, shortBatch, bmpDoc, {includeContext: true, maxContextChars: 4, maxCandidates: 2})
  parity(resolveBatch, resolve, shortBatch, mixedDoc)
  parity(relocateBatch, relocate, shortBatch, mixedDoc, {includeContext: true, maxContextChars: 0, maxCandidates: 2})
})

test('shared prefixes, repeated text and mixed anchor positions do not reorder matches', () => {
  const quotes = Array.from({length: 500}, (_, i) => old('a'.repeat(32) + i + '🧪'))
  const pages = ['a'.repeat(20000), quotes.map(ref => ref.quote).reverse().join(''), 'a'.repeat(33) + '0🧪']
  quotes.push(old('aaaa'), old('aaa'), old('a'), old('🧪aaaa'), old('0🧪'), old('aaaaa'))
  parity(relocateBatch, relocate, quotes, source(pages), {maxCandidates: 3})
})

test('seeded Unicode batches agree with the single APIs, including review identifiers', () => {
  const next = rng(0x4233)
  for (let n = 0; n < 60; n++) {
    const pages = Array.from({length: next.int(1, 6)}, () => 'a' + randomText(next, 40))
    if (n % 2) pages.push('')
    const reading = extraction(pages, {incomplete: n % 3 ? 1 : undefined, uncertain: n % 4 ? 2 : undefined})
    const items = Array.from({length: 20}, () => {
      const page = next.int(1, pages.length)
      const chars = Array.from(pages[page - 1])
      const start = next.int(0, chars.length)
      const quote = chars.slice(start, start + next.int(1, 10)).join('')
      if (!quote.trim()) return old('x' + randomText(next, 5))
      return {...old(quote), version: next.pick(['1', '2']), page, start, end: start + Array.from(quote).length}
    })
    const options = {includeContext: next.pick([true, false]), maxCandidates: next.int(1, 5), maxContextChars: next.int(0, 7)}
    parity(resolveBatch, resolve, items, source(pages))
    parity(relocateBatch, relocate, items, source(pages), options)
    parity(resolvePdfBatch, resolvePdf, items, reading, identity)
    parity(relocatePdfBatch, relocatePdf, items, reading, identity, {...options, includeSameRevision: n % 2 === 0})
    const decisions = [confirm(old('a'), reading), decision]
    parity(revalidatePdfBatch, revalidatePdfConfirmation, decisions, reading, identity)
  }
})
