// Goal 5 characterization tests: document current resolve() and resolvePdf() behavior when another page is unread.
// These tests pin the existing contract without changing it; any future API change should update them intentionally.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {anchor, resolve} from '../index.js'
import {
  confirmPdfRelocation, extractPdfBytes, pdfSource, relocatePdf, resolvePdf, revalidatePdfConfirmation,
} from '../pdf.js'
import {applyOcrResults} from '../ocr.js'
import {layoutPdf} from '../fixtures/layout-pdf.js'
import {twoPagePdf} from '../fixtures/synthetic-pdf.js'

const quote = 'Synthetic field report'
const v1 = {scope: 'demo', id: 'field-report', version: '1'}
const v2 = {scope: 'demo', id: 'field-report', version: '2'}
const human = {humanSelected: true}

// Page 1 has readable text; page 2 is a blank/scanned page with no text layer (reason: 'noText').
const scanWithNoTextPage2 = await extractPdfBytes(twoPagePdf({ocr: true}))
assert.equal(scanWithNoTextPage2.pages[1].status, 'needsExtraction')
assert.equal(scanWithNoTextPage2.pages[1].reason, 'noText')

const refNoText = anchor(pdfSource(scanWithNoTextPage2, v1), {page: 1, start: 0, end: quote.length})
assert.equal(refNoText.quote, quote)

// Page 1 has readable text; page 2 has an embedded Latin line plus an unembedded Chinese line (incompleteText: true).
const cjkQuote = '样本保持稳定'
const incompleteId1 = {scope: 'demo', id: 'bilingual-report', version: '1'}
const incompleteId2 = {scope: 'demo', id: 'bilingual-report', version: '2'}
const incompletePage2 = await extractPdfBytes(layoutPdf({
  pages: [
    {runs: [{x: 40, y: 220, size: 16, text: cjkQuote}]},
    {runs: [{x: 40, y: 220, size: 16, text: 'Header'}, {font: 'chinese', x: 40, y: 120, size: 16, text: cjkQuote}]},
  ],
}))
assert.equal(incompletePage2.pages[0].incompleteText, undefined)
assert.equal(incompletePage2.pages[1].status, 'extracted')
assert.equal(incompletePage2.pages[1].incompleteText, true)

const refIncomplete = anchor(pdfSource(incompletePage2, incompleteId1), {page: 1, start: 0, end: cjkQuote.length})
assert.equal(refIncomplete.quote, cjkQuote)

test('characterization: resolve() on pdfSource returns verified when page 2 is noText, even after OCR reveals a duplicate', () => {
  const flat = pdfSource(scanWithNoTextPage2, v1)
  assert.equal(flat.pages[1], '')
  assert.deepEqual(resolve(refNoText, flat), {status: 'verified'})

  const afterOcr = applyOcrResults(scanWithNoTextPage2, [
    {page: 2, text: `Duplicate: ${quote}`, confidence: 1, spans: [], ambiguities: []},
  ])
  assert.deepEqual(resolve(refNoText, pdfSource(afterOcr, v1)), {status: 'verified'})
})

test('characterization: resolve() on pdfSource returns verified when page 2 has incompleteText, even after OCR reveals a duplicate', () => {
  const flat = pdfSource(incompletePage2, incompleteId1)
  assert.deepEqual(resolve(refIncomplete, flat), {status: 'verified'})

  const afterOcr = applyOcrResults(incompletePage2, [
    {page: 2, text: `Header\n${cjkQuote}`, confidence: 1, spans: [], ambiguities: []},
  ])
  assert.equal(afterOcr.pages[1].incompleteText, undefined)
  assert.deepEqual(resolve(refIncomplete, pdfSource(afterOcr, incompleteId1)), {status: 'verified'})
})

test('characterization: same-revision resolvePdf() returns verified for a plain anchor when page 2 is noText or incompleteText', () => {
  // Plain anchors checked on the same revision only inspect whether the anchor's own page is readable.
  assert.deepEqual(resolvePdf(refNoText, scanWithNoTextPage2, v1), {status: 'verified'})
  assert.deepEqual(resolvePdf(refIncomplete, incompletePage2, incompleteId1), {status: 'verified'})

  // When the anchor's own page is noText or incompleteText, same-revision resolvePdf() returns needsExtraction for that page.
  assert.deepEqual(resolvePdf({...refNoText, page: 2}, scanWithNoTextPage2, v1), {status: 'needsExtraction', pages: [2]})
  const onIncompletePage = anchor(pdfSource(incompletePage2, incompleteId1), {page: 2, start: 0, end: 6})
  assert.equal(onIncompletePage.quote, 'Header')
  assert.deepEqual(resolvePdf(onIncompletePage, incompletePage2, incompleteId1), {status: 'needsExtraction', pages: [2]})
})

test('characterization: cross-revision resolvePdf returns needsExtraction and same-revision relocatePdf preserves partial coverage', () => {
  // Cross-revision resolvePdf refuses to conclude when another page is unread (noText or incompleteText).
  assert.deepEqual(resolvePdf(refNoText, scanWithNoTextPage2, v2), {status: 'needsExtraction', pages: [2]})
  assert.deepEqual(resolvePdf(refIncomplete, incompletePage2, incompleteId2), {status: 'needsExtraction', pages: [2]})

  // Same-revision relocatePdf + confirmPdfRelocation preserves partial coverage and reopens on an OCR duplicate.
  const reviewNoText = relocatePdf(refNoText, scanWithNoTextPage2, v1, {includeSameRevision: true})
  assert.equal(reviewNoText.status, 'candidate')
  const decisionNoText = confirmPdfRelocation(refNoText, scanWithNoTextPage2, v1, reviewNoText.candidates[0], human)
  assert.equal(decisionNoText.status, 'confirmed')
  assert.equal(decisionNoText.coverage, 'partial')
  assert.deepEqual(decisionNoText.missingPages, [2])
  assert.deepEqual(decisionNoText.uncertainPages, [])
  assert.equal(decisionNoText.uniquenessProven, false)

  const confirmedCheck = resolvePdf(decisionNoText.anchor, scanWithNoTextPage2, v1)
  assert.equal(confirmedCheck.status, 'valid')
  assert.equal(confirmedCheck.coverage, 'partial')
  assert.deepEqual(confirmedCheck.missingPages, [2])

  const ocrDuplicateNoText = applyOcrResults(scanWithNoTextPage2, [
    {page: 2, text: `Duplicate: ${quote}`, confidence: 1, spans: [], ambiguities: []},
  ])
  const reopenedNoText = revalidatePdfConfirmation(decisionNoText, ocrDuplicateNoText, v1)
  assert.equal(reopenedNoText.status, 'reopenReview')
  assert.ok(reopenedNoText.reasons.includes('duplicateQuoteRevealed'))
  assert.equal(resolvePdf(decisionNoText.anchor, ocrDuplicateNoText, v1).status, 'reopenReview')

  // Same pattern when page 2 is incompleteText: tracked under uncertainPages instead of missingPages.
  const reviewIncomplete = relocatePdf(refIncomplete, incompletePage2, incompleteId1, {includeSameRevision: true})
  assert.equal(reviewIncomplete.status, 'candidate')
  const decisionIncomplete = confirmPdfRelocation(refIncomplete, incompletePage2, incompleteId1, reviewIncomplete.candidates[0], human)
  assert.equal(decisionIncomplete.status, 'confirmed')
  assert.equal(decisionIncomplete.coverage, 'partial')
  assert.deepEqual(decisionIncomplete.missingPages, [])
  assert.deepEqual(decisionIncomplete.uncertainPages, [2])
  assert.equal(decisionIncomplete.uniquenessProven, false)

  const ocrDuplicateIncomplete = applyOcrResults(incompletePage2, [
    {page: 2, text: `Header\n${cjkQuote}`, confidence: 1, spans: [], ambiguities: []},
  ])
  const reopenedIncomplete = revalidatePdfConfirmation(decisionIncomplete, ocrDuplicateIncomplete, incompleteId1)
  assert.equal(reopenedIncomplete.status, 'reopenReview')
  assert.ok(reopenedIncomplete.reasons.includes('duplicateQuoteRevealed'))
})
