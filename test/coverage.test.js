import {test} from 'node:test'
import assert from 'node:assert/strict'
import {anchor, resolve, relocate, confirmRelocation} from '../index.js'
import * as pdf from '../pdf.js'
import {twoPagePdf} from '../fixtures/synthetic-pdf.js'

const id = {scope: 'demo', id: 'field-report', version: '2'}
const ref = anchor({...id, version: '1', pages: ['Synthetic field report']}, {page: 1, start: 0, end: 9})
const scan = await pdf.extractPdfBytes(twoPagePdf({ocr: true}))

test('SA-08: a confirmed local match cannot establish coverage of page 2', () => {
  assert.deepEqual(pdf.resolvePdf(ref, scan, id), {status: 'needsExtraction', pages: [2]})
  const flat = pdf.pdfSource(scan, id)
  assert.equal(flat.pages[1], '')
  const legacy = confirmRelocation(ref, flat, relocate(ref, flat).candidates[0])
  assert.equal(legacy.status, 'confirmed')
  assert.deepEqual(pdf.resolvePdf(legacy.anchor, scan, id), {status: 'verified'})
  assert.equal(legacy.anchor.coverage, undefined) // plain text never knew about the gap

  const review = pdf.relocatePdf(ref, scan, id)
  assert.equal(review.status, 'candidate')
  const decision = pdf.confirmPdfRelocation(ref, scan, id, review.candidates[0], {humanSelected: true})
  assert.equal(decision.status, 'confirmed')
  assert.equal(decision.coverage, 'partial')
  assert.equal(decision.uniquenessProven, false)
  assert.deepEqual(decision.missingPages, [2])
  assert.deepEqual(pdf.deserializePdfAnchor(pdf.serializePdfAnchor(decision.anchor)), decision.anchor)
  assert.equal(pdf.revalidatePdfConfirmation(decision, scan, id).status, 'valid')
})

const action = {humanSelected: true}
const choice = pdf.relocatePdf(ref, scan, id, {includeContext: true}).candidates[0]
const local = pdf.confirmPdfRelocation(ref, scan, id, choice, action)
const textMap = (...pages) => pdf.extractPdf({numPages: pages.length, getPage: async page => ({
  view: [0, 0, 100, 100], getTextContent: async () => ({items: [
    {str: pages[page - 1], transform: [10, 0, 0, 10, 10, 10], width: 70, height: 10},
  ]}),
})})

test('a selection must be explicit, unmodified, current, and bound to the original quote', () => {
  const confirm = (candidate, selection) => pdf.confirmPdfRelocation(ref, scan, id, candidate, selection)
  assert.deepEqual(confirm(choice), {status: 'reopenReview', reasons: ['humanSelectionRequired']})
  for (const patch of [{quote: 'synthetic'}, {page: 2}, {prefix: 'x'}, {coverage: 'complete'}, {missingPages: []},
    {from: {...choice.from, version: 'other'}}, {scope: 'other'}, {extractionId: 'changed'}]) {
    assert.equal(confirm({...choice, ...patch}, action).status, 'reopenReview')
  }
  const missingPages = Object.setPrototypeOf(Array(1), [2])
  assert.equal(confirm({...choice, missingPages}, action).status, 'reopenReview')
  assert.throws(() => pdf.serializePdfAnchor({...local.anchor, missingPages}), /^Error: invalid confirmation$/)
  assert.equal(pdf.revalidatePdfConfirmation({...local, missingPages}, scan, id).status, 'reopenReview')
  assert.deepEqual(confirm(JSON.parse(JSON.stringify(choice)), action), local)
  assert.throws(() => local.anchor.missingPages.pop())
  assert.throws(() => pdf.deserializePdfAnchor(JSON.stringify({...local.anchor, missingPages: []})), /^Error: invalid confirmation$/)
})

test('coverage improvement or another exact match reopens rather than upgrading the human decision', async () => {
  const complete = await textMap(scan.pages[0].text, 'No duplicate')
  const duplicated = await textMap(scan.pages[0].text, 'Synthetic')
  for (const map of [complete, duplicated]) {
    const result = pdf.revalidatePdfConfirmation(local, map, id)
    assert.equal(result.status, 'reopenReview')
    assert.ok(result.reasons.includes('coverageChanged'))
    assert.ok(result.reasons.includes('extractionChanged'))
    assert.equal(result.reasons.includes('duplicateQuoteRevealed'), map === duplicated)
    assert.equal(pdf.confirmPdfRelocation(ref, map, id, choice, action).status, 'reopenReview')
    const review = pdf.relocatePdf(ref, map, id, {maxCandidates: 1})
    const decision = pdf.confirmPdfRelocation(ref, map, id, review.candidates[0], action)
    assert.equal(decision.coverage, 'complete')
    assert.equal(decision.uniquenessProven, map === complete)
    assert.equal(review.truncated, map === duplicated)
  }
})

test('changed extraction, version, shortened inventory and truncation invalidate even an unchanged first page', async () => {
  for (const [map, identity, reason] of [[{...scan, extractionId: 'different'}, id, 'extractionChanged'],
    [scan, {...id, version: '3'}, 'sourceRevisionChanged'], [await textMap(scan.pages[0].text), id, 'truncatedPages'],
    [await pdf.extractPdfBytes(twoPagePdf(), {maxPages: 1}), id, 'truncatedPages']]) {
    const result = pdf.revalidatePdfConfirmation(JSON.parse(JSON.stringify(local)), map, identity)
    assert.equal(result.status, 'reopenReview')
    assert.ok(result.reasons.includes(reason))
  }
  const altered = structuredClone(scan)
  altered.pages[0].text += ' changed'
  assert.equal(pdf.revalidatePdfConfirmation(local, altered, id).status, 'reopenReview')
  assert.equal(pdf.revalidatePdfConfirmation({...local, uniquenessProven: true}, scan, id).status, 'reopenReview')
})

test('a serialized PDF anchor cannot become an unqualified verified result via resolvePdf', async () => {
  const saved = pdf.deserializePdfAnchor(pdf.serializePdfAnchor(local.anchor))
  assert.equal(pdf.resolvePdf(saved, scan, id).coverage, 'partial')
  const duplicate = await textMap(scan.pages[0].text, 'Synthetic')
  assert.equal(resolve(saved, pdf.pdfSource(duplicate, id)).status, 'verified') // local range only
  assert.equal(pdf.resolvePdf(saved, duplicate, id).status, 'reopenReview')
  assert.equal(pdf.revalidatePdfConfirmation(local, duplicate, id).status, 'reopenReview')
})

test('PDF evidence survives W3C JSON round-trip and never becomes valid on a new source version', async () => {
  const {toSpecificResource, fromSpecificResource} = await import('../w3c.js')
  const source = pdf.pdfSource(scan, id)
  const options = {resources: ['urn:page:1', 'urn:page:2']}
  const target = JSON.parse(JSON.stringify(toSpecificResource(local.anchor, source, options)))
  assert.deepEqual(fromSpecificResource(target, source, options).anchor, local.anchor)
  assert.equal(fromSpecificResource(target, {...source, version: '3'}, options).status, 'conflict')
})

test('an extraction that is edited in place after a check is read again, page by page', async () => {
  const map = await textMap('Synthetic field report', 'No duplicate')
  const review = pdf.relocatePdf(ref, map, id)
  const decision = pdf.confirmPdfRelocation(ref, map, id, review.candidates[0], action)
  const status = () => pdf.revalidatePdfConfirmation(decision, map, id).status
  assert.equal(status(), 'valid')
  const [, second] = map.pages
  const {text} = second
  second.text = 'Synthetic'
  assert.equal(status(), 'reopenReview')
  second.text = 'No duplicates' // only the digest can see this one
  assert.deepEqual(pdf.revalidatePdfConfirmation(decision, map, id).reasons, ['extractionChanged'])
  second.text = text
  assert.equal(status(), 'valid')
  // Another object with other text at the same place, a page object used twice, and a page that never gives the same text.
  map.pages[1] = {...second, text: 'Synthetic'}
  assert.equal(status(), 'reopenReview')
  const twice = await textMap('Synthetic', 'Synthetic')
  twice.pages[1] = Object.assign(Object.create(twice.pages[0]), {page: 2})
  assert.equal(pdf.relocatePdf(ref, twice, id).multipleMatches, true)
  let reads = 0
  Object.defineProperty(second, 'text', {enumerable: true, get: () => (++reads % 2 ? text : 'Synthetic')})
  map.pages[1] = second
  for (let i = 0; i < 4; i++) assert.equal(status(), i % 2 ? 'reopenReview' : 'valid')
})

test('a host may add its own keys to a page, whatever their names', async () => {
  const {applyOcrResults} = await import('../ocr.js')
  const named = JSON.parse(JSON.stringify(scan))
  for (const page of named.pages) Object.assign(page, {owner: 'records office', digest: 1, length: 2})
  assert.equal(pdf.revalidatePdfConfirmation(local, named, id).status, 'valid')
  assert.equal(applyOcrResults(named, [{page: 2, text: 'read', confidence: 1, spans: [], ambiguities: []}]).pages[1].text, 'read')
})

/** Two inputs that only one rule stops: a list with two real matches, and a page over the character limit. */
const refusals = async () => ({
  twice: await textMap('Synthetic Synthetic'),
  long: await pdf.extractPdf({numPages: 2, getPage: async page => ({view: [0, 0, 100, 100], getTextContent: async () => ({items: [
    {str: page === 1 ? 'Synthetic' : 'x'.repeat(50), transform: [10, 0, 0, 10, 10, 10], width: 70, height: 10}]})})}, {maxCharsPerPage: 20}),
})

test('a candidate that was moved to another real match is refused, and so is any page over the character limit', async () => {
  const {twice, long} = await refusals()
  const [a, b] = pdf.relocatePdf(ref, twice, id).candidates
  const moved = {...a, start: b.start, end: b.end}
  assert.deepEqual(pdf.confirmPdfRelocation(ref, twice, id, moved, action), {status: 'reopenReview', reasons: ['staleCandidate']})
  assert.equal(pdf.confirmPdfRelocation(ref, twice, id, b, action).anchor.start, 10)
  assert.equal(long.truncated, false, 'the page list is complete; one page is not')
  const [choice] = pdf.relocatePdf(ref, long, id).candidates
  assert.deepEqual(pdf.confirmPdfRelocation(ref, long, id, choice, action), {status: 'reopenReview', reasons: ['truncatedPages', 'staleCandidate']})
})
