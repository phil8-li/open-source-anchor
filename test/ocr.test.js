import assert from 'node:assert/strict'
import {test} from 'node:test'
import {anchor} from '../index.js'
import {extractPdf, extractPdfBytes, confirmPdfRelocation, highlight, pdfSource, relocatePdf, resolvePdf, revalidatePdfConfirmation, DecisionLog} from '../pdf.js'
import {applyOcrResults, createOcrAdapter} from '../ocr.js'
import {twoPagePdf} from '../fixtures/synthetic-pdf.js'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {bilingualPdf, bilingualScan} from '../fixtures/scan.js'
import {throwsClean} from './helpers.js'

const identity = {scope: 'lab', id: 'field-report', version: '2'}
const original = anchor({...identity, version: '1', pages: ['Synthetic']}, {page: 1, start: 0, end: 9})
const mixed = await extractPdfBytes(twoPagePdf({ocr: true}))
const choice = relocatePdf(original, mixed, identity).candidates[0]
const local = confirmPdfRelocation(original, mixed, identity, choice, {humanSelected: true})

test('bilingual OCR preserves uncertain text, dates, table columns, amounts and obscured stamp verbatim', async () => {
  const task = getDocument({data: twoPagePdf(), verbosity: 0})
  let receipt
  try {
    const {context} = (await task.promise).canvasFactory.create(560, 360)
    receipt = await extractPdfBytes(bilingualPdf(context))
  } finally { await task.destroy() }
  assert.deepEqual(receipt.needsExtraction, [2])
  assert.equal(receipt.pages[1].reason, 'noText')
  const output = await createOcrAdapter(async page => ({...bilingualScan, page}))(receipt)
  const page = output.pages[1]
  assert.equal(page.text, bilingualScan.text)
  assert.equal(page.ocr.confidence, 0.79)
  assert.equal(page.ocr.spans[0].confidence, 0.52)
  assert.deepEqual(page.ocr.ambiguities, bilingualScan.ambiguities)
  assert.deepEqual(output.pages[0], receipt.pages[0])
  assert.equal(mixed.pages[1].text, '')
  assert.equal(relocatePdf(original, output, identity).uniquenessProven, false)
  assert.deepEqual(relocatePdf(original, output, identity).uncertainPages, [2])
  assert.equal(revalidatePdfConfirmation(local, output, identity).status, 'reopenReview')
  assert.throws(() => { page.ocr.spans[0].confidence = 1 })
  assert.throws(() => applyOcrResults(mixed, [{...bilingualScan, confidence: 2}]), /^Error: invalid OCR result$/)
  await assert.rejects(createOcrAdapter(async () => { throw Error('private text') })(mixed), /^Error: OCR failed$/)
})

test('OCR rejects incomplete quads before accepting a page and reads each coordinate once', async () => {
  const result = quad => ({page: 2, text: 'X', confidence: 1, ambiguities: [],
    spans: [{start: 0, end: 1, confidence: 1, quad}]})
  const points = [10, 20, 30, 20, 30, 10, 10, 10]
  const partial = [...points]
  delete partial[3]
  const inherited = Object.setPrototypeOf(Array(8), points)
  for (const quad of [Array(8), partial, inherited, points.slice(1), [...points, 0],
    ...[undefined, '1', NaN, Infinity, -3.404e38].map(n => [...points.slice(0, 7), n])]) {
    throwsClean(() => applyOcrResults(mixed, [result(quad)]), 'invalid OCR result')
    await assert.rejects(createOcrAdapter(() => result(quad))(mixed), /^Error: OCR failed$/)
  }
  for (const results of [Array(1), [{...result(points), spans: Array(1)}], [{...result(points), ambiguities: Array(1)}]]) {
    throwsClean(() => applyOcrResults(mixed, results), 'invalid OCR result')
  }
  const reads = points.map(() => 0)
  const quad = [...points]
  points.forEach((n, i) => Object.defineProperty(quad, i, {get: () => ++reads[i] === 1 ? n : NaN}))
  const map = applyOcrResults(mixed, [result(quad)])
  assert.deepEqual(reads, Array(8).fill(1))
  assert.deepEqual(map.pages[1].spans[0].quad, points)
  assert.equal(highlight(map, {page: 2, start: 0, end: 1}).boxes.length, 1)
})

test('OCR can reveal a duplicate; invalidations are append-only and do not reactivate prior decisions', () => {
  const complete = applyOcrResults(mixed, [{...bilingualScan, text: 'Synthetic', spans: [], ambiguities: []}])
  const log = new DecisionLog()
  log.record(local)
  const first = log.entries
  const check = log.evaluate(complete, identity)
  assert.equal(check.status, 'reopenReview')
  assert.ok(check.reasons.includes('duplicateQuoteRevealed'))
  assert.equal(log.evaluate(mixed, identity).status, 'reopenReview')
  assert.equal(first.length, 1)
  assert.equal(log.entries[0].decision.coverage, 'partial')
  assert.throws(() => log.entries.pop())
  assert.throws(() => log.record(local), /^Error: decision already recorded$/)
  assert.deepEqual(log.entries.map(e => e.type), ['confirmed', 'invalidated'])
  const choice = relocatePdf(original, complete, identity).candidates[1]
  const selected = confirmPdfRelocation(original, complete, identity, choice, {humanSelected: true})
  log.record(selected)
  assert.equal(log.evaluate(complete, identity).status, 'valid')
  assert.equal(selected.uniquenessProven, false)
  assert.equal(log.evaluate(complete, {...identity, version: '3'}).status, 'reopenReview')
  assert.equal(log.entries.length, 4)
})

test('a low page or span confidence cannot establish uniqueness even with no listed ambiguities', () => {
  for (const [confidence, spans, unique] of [[0.25, [], false], [1, bilingualScan.spans, false], [1, [], true]]) {
    const map = applyOcrResults(mixed, [{...bilingualScan, confidence, spans, ambiguities: []}])
    const review = relocatePdf(original, map, identity)
    assert.equal(review.uniquenessProven, unique)
    assert.equal(review.coverage, unique ? 'complete' : 'partial')
  }
})

test('an OCR confidence change alone invalidates a complete decision even with identical text', () => {
  const result = {...bilingualScan, confidence: 1, spans: [], ambiguities: []}
  const before = applyOcrResults(mixed, [result])
  const after = applyOcrResults(before, [{...result, confidence: 0.25}])
  const candidate = relocatePdf(original, before, identity).candidates[0]
  const decision = confirmPdfRelocation(original, before, identity, candidate, {humanSelected: true})
  assert.equal(decision.uniquenessProven, true)
  assert.equal(before.pages[1].text, after.pages[1].text)
  assert.notEqual(before.extractionId, after.extractionId)
  assert.ok(revalidatePdfConfirmation(decision, after, identity).reasons.includes('coverageChanged'))
  assert.equal(relocatePdf(decision.anchor, after, identity).status, 'reopenReview')
})

test('stored OCR evidence is checked as strictly as new OCR evidence, with the documented error', () => {
  const good = applyOcrResults(mixed, [{page: 2, text: 'Synthetic copy', confidence: 1, ambiguities: ['smudge'],
    spans: [{start: 0, end: 9, confidence: 1}, {start: 10, end: 14, confidence: 0.5}]}])
  const rows = structuredClone(good)
  const row = {}
  rows.pages[1].ocr.spans = Object.defineProperties([], good.pages[1].ocr.spans.map(value => ({
    get: () => Object.assign(row, value),
  })))
  assert.equal(relocatePdf(original, rows, identity).extractionId, good.extractionId)
  const span = {start: 0, end: 9, confidence: 1}
  const holes = [span]
  holes.length = 2
  const cases = {
    text: ['Another text', 7], confidence: ['1', NaN, -0.1, 1.1, null, undefined, 1n],
    ambiguities: [null, 'x', [null], [''], [3], [{}], Array(1), {length: 0}],
    spans: [Object.setPrototypeOf(Array(1), [span]), null, 'x', [null], [42], [[]], holes, Array(1), {length: 0},
      [{...span, start: -1}], [{...span, start: 0.5}], [{...span, end: 0}],
      [{...span, end: 15}], [{...span, confidence: '1'}], [{...span, confidence: 2}], [{start: 0, end: 9}], [{...span, start: 5}, span]],
  }
  const calls = [map => pdfSource(map, identity), map => relocatePdf(original, map, identity), map => resolvePdf(original, map, identity),
    map => highlight(map, {page: 1, start: 0, end: 3})]
  for (const [key, values] of Object.entries(cases)) for (const value of values) {
    const map = structuredClone(good)
    map.pages[1].ocr[key] = value
    for (const call of calls) throwsClean(() => call(map), 'invalid extraction')
    assert.deepEqual(revalidatePdfConfirmation(local, map, identity), {status: 'reopenReview', reasons: ['staleCandidate']})
    throwsClean(() => applyOcrResults(map, []), 'invalid OCR result')
  }
  for (const ocr of [null, 'x', [], {}]) {
    const map = structuredClone(good)
    map.pages[1].ocr = ocr
    throwsClean(() => pdfSource(map, identity), 'invalid extraction')
  }
  // What the library wrote is still accepted, also with a host's own keys and in another key order.
  const map = JSON.parse(JSON.stringify(good))
  map.pages[1].ocr = Object.fromEntries(Object.entries({...map.pages[1].ocr, engine: 'local'}).reverse())
  assert.equal(relocatePdf(original, map, identity).extractionId, good.extractionId)
})

test('OCR copies each page result before another getter updates it', async () => {
  const blank = await extractPdf({numPages: 2, getPage: async () => ({
    view: [0, 0, 100, 100], getTextContent: async () => ({items: []}),
  })})
  const row = {confidence: 1, ambiguities: [], spans: []}
  const results = Object.defineProperties([], ['A', 'B'].map((text, i) => ({
    enumerable: true, get: () => Object.assign(row, {page: i + 1, text}),
  })))
  assert.deepEqual(applyOcrResults(blank, results).pages.map(p => p.text), ['A', 'B'])
})
