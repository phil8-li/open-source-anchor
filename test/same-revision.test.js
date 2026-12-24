// SA-16: review inside one revision, and decisions that a consumer kept for a long time.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {anchor, confirmRelocation, relocate} from '../index.js'
import * as pdf from '../pdf.js'
import {applyOcrResults} from '../ocr.js'
import {fromSpecificResource, toSpecificResource} from '../w3c.js'
import {twoPagePdf} from '../fixtures/synthetic-pdf.js'
import {deepFreeze, rng, throwsClean} from './helpers.js'

const id = {scope: 'demo', id: 'field-report', version: '1'}
const human = {humanSelected: true}
const here = {includeSameRevision: true}
const quote = 'Synthetic field report'
const scan = await pdf.extractPdfBytes(twoPagePdf({ocr: true}))
const readPage2 = (text, more) => applyOcrResults(scan, [{page: 2, text, confidence: 1, ambiguities: [], spans: [], ...more}])
/** What a person selected in version 1. No other version exists. */
const ref = anchor(pdf.pdfSource(scan, id), {page: 1, start: 0, end: 22})
const pagesOf = (...texts) => pdf.extractPdf({numPages: texts.length, getPage: async page => ({view: [0, 0, 100, 100],
  getTextContent: async () => ({items: texts[page - 1] ? [{str: texts[page - 1], transform: [10, 0, 0, 10, 10, 10], width: 70, height: 10}] : []})})})
const placeOf = ({page, start, end}) => ({page, start, end})

test('SA-16: a passage can be confirmed in the version it was selected from', () => {
  const review = pdf.relocatePdf(ref, scan, id, here)
  assert.equal(review.status, 'candidate')
  assert.deepEqual([review.version, review.coverage, review.missingPages, review.uniquenessProven], ['1', 'partial', [2], false])
  assert.equal(review.candidates.length, 1)
  assert.deepEqual(placeOf(review.candidates[0]), placeOf(review.candidates[0].from))
  assert.equal(review.candidates[0].from.version, '1', 'the origin is the real version')
  const confirm = selection => pdf.confirmPdfRelocation(ref, scan, id, JSON.parse(JSON.stringify(review.candidates[0])), selection)
  assert.deepEqual(confirm(undefined), {status: 'reopenReview', reasons: ['humanSelectionRequired']})
  const decision = confirm(human)
  assert.equal(decision.status, 'confirmed')
  assert.deepEqual({...placeOf(decision.anchor), quote: decision.anchor.quote, version: decision.anchor.version}, {page: 1, start: 0, end: 22, quote, version: '1'})
  const stored = JSON.parse(JSON.stringify(decision))
  assert.equal(pdf.revalidatePdfConfirmation(stored, scan, id).status, 'valid')
  assert.equal(pdf.verifyPdfAnchor(pdf.deserializePdfAnchor(pdf.serializePdfAnchor(decision.anchor)), scan, id).status, 'valid')
  const options = {resources: ['urn:page:1', 'urn:page:2']}
  const target = JSON.parse(JSON.stringify(toSpecificResource(decision.anchor, pdf.pdfSource(scan, id), options)))
  assert.deepEqual(fromSpecificResource(target, pdf.pdfSource(scan, id), options).anchor, decision.anchor)
  const log = new pdf.DecisionLog()
  log.record(stored)
  assert.equal(log.evaluate(scan, id).status, 'valid')
})

test('SA-16: when the reading of the same version changes, both places are listed and a person decides again', () => {
  const [choice] = pdf.relocatePdf(ref, scan, id, here).candidates
  const first = pdf.confirmPdfRelocation(ref, scan, id, choice, human)
  const read = readPage2(`Copy: ${quote}`)
  const ended = pdf.revalidatePdfConfirmation(first, read, id)
  assert.equal(ended.status, 'reopenReview')
  assert.ok(ended.reasons.includes('duplicateQuoteRevealed'))
  for (const [name, from] of [['the plain anchor', ref], ['the saved anchor', first.anchor], ['the saved anchor from JSON', JSON.parse(JSON.stringify(first.anchor))]]) {
    const review = pdf.relocatePdf(from, read, id, {...here, includeContext: true, maxContextChars: 6})
    assert.equal(review.status, 'ambiguous', name)
    assert.deepEqual(review.candidates.map(placeOf), [{page: 1, start: 0, end: 22}, {page: 2, start: 6, end: 28}])
    assert.deepEqual(review.candidates.map(c => c.prefix), ['', 'Copy: '])
    assert.deepEqual(review.from, {version: '1', page: 1, start: 0, end: 22})
    assert.deepEqual([review.coverage, review.multipleMatches, review.uniquenessProven], ['complete', true, false])
    const stale = pdf.confirmPdfRelocation(from, read, id, choice, human)
    assert.equal(stale.status, 'reopenReview', 'a candidate listed before the reading changed is refused')
    assert.ok(stale.reasons.includes('extractionChanged'))
    const second = pdf.confirmPdfRelocation(from, read, id, review.candidates[1], human)
    assert.equal(second.status, 'confirmed')
    assert.equal(second.anchor.page, 2)
    assert.equal(pdf.revalidatePdfConfirmation(JSON.parse(JSON.stringify(second)), read, id).status, 'valid')
    assert.equal(pdf.revalidatePdfConfirmation(second, scan, id).status, 'reopenReview')
  }
})

test('SA-16: the status is candidate, ambiguous, missing or needsExtraction, never verified, conflict or reopenReview', async () => {
  const stable = {...ref, start: 0, end: 6, quote: 'stable'}
  const uncertain = readPage2('stable', {confidence: 0.6})
  const cases = [
    [stable, await pagesOf('stable'), 'candidate', true],
    [stable, await pagesOf('stable', 'stable'), 'ambiguous', false],
    [stable, await pagesOf('stable stable'), 'ambiguous', false],
    [stable, await pagesOf('moved: stable'), 'candidate', true], // the label was reused for other text
    [stable, await pagesOf('gone'), 'missing', false],
    [stable, await pagesOf('gone', ''), 'needsExtraction', false],
    [{...stable, page: 9}, await pagesOf('stable'), 'candidate', true],
    [stable, uncertain, 'candidate', false],
    [stable, await pdf.extractPdfBytes(twoPagePdf(), {maxPages: 1}), 'needsExtraction', false],
  ]
  for (const [from, map, status, proven] of cases) {
    const review = pdf.relocatePdf(from, map, id, here)
    assert.deepEqual([review.status, review.uniquenessProven], [status, proven])
    // It is the same list that another version with the same text gets, apart from the version labels.
    const other = pdf.relocatePdf(from, map, {...id, version: '2'})
    assert.equal(other.status, status)
    assert.deepEqual(review.candidates.map(placeOf), other.candidates.map(placeOf))
  }
  const bounded = pdf.relocatePdf(stable, await pagesOf('stable stable stable'), id, {...here, maxCandidates: 2})
  assert.deepEqual([bounded.status, bounded.candidates.length, bounded.truncated], ['ambiguous', 2, true])
})

test('SA-16: text from OCR with doubt can be chosen, and the result says that coverage is partial', () => {
  const read = readPage2(`Copy: ${quote}`, {confidence: 0.6, ambiguities: ['O or 0']})
  const review = pdf.relocatePdf(ref, read, id, here)
  const decision = pdf.confirmPdfRelocation(ref, read, id, review.candidates[1], human)
  assert.deepEqual([decision.status, decision.anchor.page, decision.coverage, decision.uncertainPages, decision.uniquenessProven],
    ['confirmed', 2, 'partial', [2], false])
  assert.equal(pdf.revalidatePdfConfirmation(JSON.parse(JSON.stringify(decision)), read, id).status, 'valid')
})

test('SA-16: a candidate from the same version passes the same checks as any other', async () => {
  const map = await pagesOf('stable stable', 'stable')
  const from = anchor(pdf.pdfSource(map, id), {page: 1, start: 0, end: 6})
  const {candidates} = pdf.relocatePdf(from, map, id, {...here, includeContext: true})
  assert.equal(candidates.length, 3)
  const status = (choice, extraction = map, identity = id, reference = from) => pdf.confirmPdfRelocation(reference, extraction, identity, choice, human).status
  for (const choice of candidates) assert.equal(status(choice), 'confirmed')
  const [a, b] = candidates
  const changes = [{start: b.start, end: b.end}, {page: 2}, {quote: 'Stable'}, {version: '2'}, {scope: 'other'}, {id: 'other'}, {prefix: 'x'}, {coverage: 'partial'},
    {uniquenessProven: true}, {multipleMatches: false}, {extractionId: 'x'}, {candidateId: b.candidateId}, {from: b.from && {...b.from, version: '0'}}, {from: {...a.from, start: 7, end: 13}}, {score: 1}]
  for (const change of changes) assert.equal(status({...a, ...change}), 'reopenReview', JSON.stringify(change))
  assert.equal(status(a, map, {...id, version: '2'}), 'reopenReview')
  assert.equal(status(a, map, id, {...from, start: 7, end: 13}), 'reopenReview', 'the list was made for another place')
  assert.equal(status(a, map, id, {...from, quote: 'Stable'}), 'reopenReview')
  const long = await pdf.extractPdf({numPages: 2, getPage: async page => ({view: [0, 0, 100, 100], getTextContent: async () => ({items: [
    {str: page === 1 ? 'stable' : 'x'.repeat(50), transform: [10, 0, 0, 10, 10, 10], width: 70, height: 10}]})})}, {maxCharsPerPage: 20})
  assert.equal(status(pdf.relocatePdf(from, long, id, here).candidates[0], long), 'reopenReview')
})

test('SA-16: without the option nothing changed, and a wrong value is refused', () => {
  const [choice] = pdf.relocatePdf(ref, scan, id, here).candidates
  const {anchor: saved} = pdf.confirmPdfRelocation(ref, scan, id, choice, human)
  const read = readPage2(quote)
  for (const options of [undefined, {}, {includeSameRevision: false}, {includeSameRevision: undefined}]) {
    assert.deepEqual([pdf.relocatePdf(ref, scan, id, options).status, pdf.relocatePdf(ref, scan, id, options).candidates], ['verified', []])
    assert.deepEqual([pdf.relocatePdf(ref, read, id, options).status, pdf.relocatePdf(ref, read, id, options).multipleMatches], ['verified', true])
    assert.equal(pdf.relocatePdf(saved, read, id, options).status, 'reopenReview')
    assert.deepEqual(pdf.relocatePdf({...ref, start: 1, end: 23}, scan, id, options).status, 'conflict')
  }
  for (const includeSameRevision of [1, 'true', null, {}]) throwsClean(() => pdf.relocatePdf(ref, scan, id, {includeSameRevision}), 'invalid options')
  throwsClean(() => pdf.relocatePdf(ref, scan, id, Object.create({includeSameRevision: true})), 'invalid options')
  throwsClean(() => pdf.relocatePdf(ref, scan, id, {...here, score: 1}), 'invalid options')
  throwsClean(() => pdf.relocatePdf(ref, {...scan, extractionId: 'x'}, id, here), 'invalid extraction')
  throwsClean(() => pdf.relocatePdf({...ref, scope: 'other'}, scan, id, here), 'wrong document')
  throwsClean(() => pdf.relocatePdf({...saved, uniquenessProven: true}, scan, id, here), 'invalid confirmation')
  // The core still knows no candidates inside one revision.
  const source = pdf.pdfSource(scan, id)
  assert.deepEqual([relocate(ref, source).status, relocate(ref, source).candidates], ['verified', []])
  throwsClean(() => relocate(ref, source, here), 'invalid options')
  const {scope, version, page, start, end, from} = choice
  throwsClean(() => confirmRelocation(ref, source, {scope, id: choice.id, version, page, start, end, from}), 'invalid confirmation')
})

test('SA-16 property: the same version lists what another version with this text lists, and each choice survives JSON (seeded, 200 cases)', async () => {
  const random = rng(0x5a16)
  let ambiguous = 0
  for (let i = 0; i < 200; i++) {
    const map = await pagesOf(...Array.from({length: random.int(1, 3)}, () => Array.from({length: random.int(0, 9)}, () => random.pick(['ab', 'a', '🧪', ' '])).join('')))
    const from = {...id, page: random.int(1, 3), start: 0, end: 2, quote: random.pick(['ab', 'a🧪', 'aa'])}
    deepFreeze(map)
    const review = pdf.relocatePdf(from, map, id, {...here, includeContext: true})
    const other = pdf.relocatePdf({...from, version: '0'}, map, id, {includeContext: true})
    const strip = ({from: _, candidateId: __, candidates, ...rest}) => ({...rest, ...(candidates ? {candidates: candidates.map(strip)} : {})})
    assert.deepEqual(strip(review), strip(other))
    ambiguous += review.status === 'ambiguous'
    for (const choice of review.candidates) {
      const decision = pdf.confirmPdfRelocation(from, map, id, JSON.parse(JSON.stringify(choice)), human)
      assert.equal(decision.status, 'confirmed')
      assert.equal(pdf.revalidatePdfConfirmation(JSON.parse(JSON.stringify(decision)), JSON.parse(JSON.stringify(map)), id).status, 'valid')
    }
  }
  assert.ok(ambiguous > 20, `${ambiguous} lists with more than one match`)
})

/** The same JSON value with every object's keys in the opposite order, as a store that sorts keys can return it. */
const reversed = value => (Array.isArray(value) ? value.map(reversed) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value)

test('decisions that 0.3.0 and 0.4.0 stored are still valid, in any key order, and after a new extraction', async () => {
  for (const release of ['0.3.0', '0.4.0']) {
    const stored = JSON.parse(readFileSync(new URL(`stored-${release}.json`, import.meta.url), 'utf8'))
    assert.equal(stored.release, release)
    for (const {name, reference, identity, extraction, decision, anchor: saved} of stored.records) {
      const check = (...args) => pdf.revalidatePdfConfirmation(...args)
      assert.equal(check(decision, extraction, identity).status, 'valid', `${release} ${name}`)
      assert.equal(check(reversed(decision), reversed(extraction), reversed(identity)).status, 'valid', 'other key order')
      assert.equal(pdf.verifyPdfAnchor(pdf.deserializePdfAnchor(saved), extraction, identity).status, 'valid')
      assert.equal(pdf.serializePdfAnchor(reversed(JSON.parse(saved))).length, saved.length)
      assert.deepEqual(JSON.parse(pdf.serializePdfAnchor(decision.anchor)), JSON.parse(saved))
      // Page turned, cropped, scaled and relabelled, highlight boxes moved: the text is the same, so the decision stays.
      const turned = structuredClone(extraction)
      for (const page of turned.pages) Object.assign(page, {rotation: 90, view: [1, 2, 300, 400], userUnit: 2, label: 'x', spans: []})
      assert.equal(check(decision, turned, identity).status, 'valid', 'geometry only')
      // A host's own keys may be added to the extraction, not to the decision.
      assert.equal(check(decision, {...extraction, fetched: 'today', pages: extraction.pages.map(page => ({...page, note: 1}))}, identity).status, 'valid')
      assert.deepEqual(check({...decision, decidedBy: 'someone'}, extraction, identity), {status: 'reopenReview', reasons: ['staleCandidate']})
      // The old decision can be decided again inside its own version.
      const review = pdf.relocatePdf(decision.anchor, extraction, identity, here)
      assert.ok(review.candidates.some(c => c.page === decision.anchor.page && c.start === decision.anchor.start))
      assert.deepEqual(pdf.confirmPdfRelocation(reference, extraction, identity, reversed(pdf.relocatePdf(reference, extraction, identity,
        {includeContext: true}).candidates.find(c => c.page === decision.anchor.page)), human), decision, 'the same choice gives the same record')
    }
    // The same files, extracted by this version.
    const byName = Object.fromEntries(stored.records.map(record => [record.name, record]))
    for (const [name, file] of [['complete', twoPagePdf()], ['page 2 is a scan', twoPagePdf({ocr: true})]]) {
      const {decision, identity} = byName[name]
      assert.equal(pdf.revalidatePdfConfirmation(decision, await pdf.extractPdfBytes(file), identity).status, 'valid', name)
    }
  }
})
