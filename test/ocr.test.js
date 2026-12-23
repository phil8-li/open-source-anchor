import assert from 'node:assert/strict'
import {test} from 'node:test'
import {anchor} from '../index.js'
import {extractPdfBytes, confirmPdfRelocation, relocatePdf, revalidatePdfConfirmation, DecisionLog} from '../pdf.js'
import {applyOcrResults, createOcrAdapter} from '../ocr.js'
import {twoPagePdf} from '../fixtures/synthetic-pdf.js'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {bilingualPdf, bilingualScan} from '../fixtures/scan.js'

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
