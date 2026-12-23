// SA-15: the reference host in demo/review, driven through real PDF.js files and JSON storage, without a browser.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import {files, referenceFor, simulatedOcr, withoutCharacterMaps} from '../demo/review/documents.js'
import {createReview, describeHighlight, describeReview, openPdf} from '../demo/review/host.js'
import {memoryStorage} from '../demo/review/storage.js'
import {encryptedPdf, encryptedPdfPassword} from '../fixtures/encrypted-pdf.js'
import {rng} from './helpers.js'

const peer = path => fileURLToPath(new URL(path, import.meta.resolve('pdfjs-dist/package.json')))
const assets = {cMapUrl: peer('cmaps/'), cMapPacked: true, standardFontDataUrl: peer('standard_fonts/')}
const fileOf = id => files.find(file => file.id === id)
const openings = new Map()
async function extractionOf(id) {
  if (!openings.has(id)) {
    const file = fileOf(id)
    const result = await openPdf({pdfjs, bytes: file.bytes(), assets: withoutCharacterMaps.has(id) ? {} : assets,
      ...(id === 'encrypted' ? {password: encryptedPdfPassword} : {})})
    assert.equal(result.status, 'ready', id)
    openings.set(id, result)
  }
  return openings.get(id).extraction
}
const inputFor = async id => ({document: fileOf(id).document, reference: referenceFor(fileOf(id)), extraction: await extractionOf(id)})
const types = record => record.history.map(entry => entry.type)

async function started(id = 'scan') {
  const stored = new Map()
  const review = createReview(memoryStorage(stored), 'review')
  const {record} = await review.open(await inputFor(id))
  return {stored, review, record}
}
async function confirmedOnPartial() {
  const context = await started()
  const result = await context.review.confirm(context.record.revision, describeReview(context.record).candidates[0])
  assert.equal(result.status, 'saved')
  return {...context, record: result.record}
}

test('SA-15 host uses only the public entry points and no DOM', () => {
  for (const name of ['host.js', 'documents.js', 'app.js']) {
    const source = readFileSync(new URL(`../demo/review/${name}`, import.meta.url), 'utf8')
    const imports = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1])
    const allowed = /^(open-source-anchor(\/(pdf|ocr|viewer))?|\.\/\w+\.js|\.\.\/\.\.\/fixtures\/[\w-]+\.js)$/
    for (const path of imports) assert.match(path, allowed)
  }
  assert.doesNotMatch(readFileSync(new URL('../demo/review/host.js', import.meta.url), 'utf8'), /\bwindow\b|querySelector|localStorage|fetch\(/)
})

test('SA-15 a decision survives JSON storage and a restart; occurrence and document coverage stay separate facts', async () => {
  const {stored, record} = await confirmedOnPartial()
  assert.equal(typeof stored.get('review'), 'string')
  const restarted = createReview(memoryStorage(new Map(stored)), 'review')
  const reopened = await restarted.open(await inputFor('scan'))
  assert.equal(reopened.status, 'unchanged')
  assert.deepEqual(reopened.record, record)
  const view = describeReview(reopened.record)
  assert.equal(view.occurrence.status, 'confirmed')
  assert.equal(view.occurrence.anchor.page, 1)
  assert.deepEqual(view.document, {coverage: 'partial', pageCount: 2, readPages: 1, missingPages: [2], uncertainPages: [],
    incompletePages: [], uniquenessProven: false, multipleMatches: false})
  assert.equal(view.coveragePolicyMet, false)
  assert.deepEqual(view.nextAction, {kind: 'readPage', page: 2})
})

test('SA-15 OCR that adds a second copy reopens the choice, keeps the history and needs a new selection', async () => {
  const {review, record} = await confirmedOnPartial()
  const read = await review.addOcr(record.revision, [simulatedOcr(2)])
  assert.equal(read.status, 'saved')
  assert.deepEqual(types(read.record), ['confirmed', 'invalidated'])
  const view = describeReview(read.record)
  assert.equal(view.occurrence.status, 'reopened')
  assert.ok(view.occurrence.reasons.includes('duplicateQuoteRevealed'))
  assert.equal(view.candidates.length, 2)
  assert.equal(view.document.coverage, 'complete')
  assert.equal(view.document.uniquenessProven, false)
  assert.equal(view.coveragePolicyMet, false)
  assert.deepEqual(view.nextAction, {kind: 'chooseMatch'})
  const again = await review.confirm(read.record.revision, view.candidates[1])
  assert.deepEqual(types(again.record), ['confirmed', 'invalidated', 'confirmed'])
  const done = describeReview(again.record)
  assert.equal(done.occurrence.anchor.page, 2)
  assert.equal(done.document.multipleMatches, true, 'the other copy stays visible')
  assert.equal(done.coveragePolicyMet, true)
  assert.deepEqual(done.nextAction, {kind: 'none'})
  // Reload the file: the saved OCR text is still there, so nothing reopens.
  const reload = await review.open(await inputFor('scan'))
  assert.equal(reload.status, 'unchanged')
})

test('SA-15 changed text or a removed page under the same label reopens the choice, and old bytes do not revive it', async () => {
  for (const [id, reason] of [['changed', 'extractionChanged'], ['removed', 'truncatedPages']]) {
    const {review} = await confirmedOnPartial()
    const next = await review.open(await inputFor(id))
    assert.deepEqual(next.record.document, fileOf('scan').document, 'the label did not change')
    assert.deepEqual(types(next.record), ['confirmed', 'invalidated'])
    const view = describeReview(next.record)
    assert.equal(view.occurrence.status, 'reopened')
    assert.ok(view.occurrence.reasons.includes(reason))
    const back = await review.open(await inputFor('scan'))
    assert.equal(describeReview(back.record).occurrence.status, 'reopened')
    assert.deepEqual(types(back.record), ['confirmed', 'invalidated'])
  }
})

test('SA-15 a new version label reopens the choice even when the text is the same', async () => {
  const {review} = await confirmedOnPartial()
  const input = await inputFor('scan')
  const next = await review.open({...input, document: {...input.document, version: 'r3'}})
  assert.ok(describeReview(next.record).occurrence.reasons.includes('sourceRevisionChanged'))
})

test('SA-15 a stale tab cannot confirm, and a stale candidate fails even with the current revision number', async () => {
  const {stored, review, record} = await started()
  const old = describeReview(record).candidates[0]
  const other = createReview(memoryStorage(stored), 'review')
  const read = await other.addOcr(record.revision, [simulatedOcr(2)])
  const before = stored.get('review')
  const late = await review.confirm(record.revision, old)
  assert.equal(late.status, 'conflict')
  assert.deepEqual(late.record, read.record, 'the caller gets the current record to review')
  const forced = await review.confirm(read.record.revision, old)
  assert.equal(forced.status, 'reviewAgain')
  assert.ok(forced.reasons.includes('extractionChanged'))
  assert.equal(stored.get('review'), before, 'nothing was written')
})

/** Storage with a delay before each atomic step, as a remote store has. */
const slowStorage = (stored, wait) => {
  const inner = memoryStorage(stored)
  return {update: async (key, change) => { await wait(); return inner.update(key, change) }}
}

test('SA-15 two reviewers confirm at once: one decision is saved and the other must review again', async () => {
  const {stored, record} = await started()
  const read = await createReview(memoryStorage(stored), 'review').addOcr(record.revision, [simulatedOcr(2)])
  const [first, second] = describeReview(read.record).candidates
  const tick = () => new Promise(done => setTimeout(done, 1))
  const tabs = [0, 1].map(() => createReview(slowStorage(stored, tick), 'review'))
  const results = await Promise.all([tabs[0].confirm(read.record.revision, first), tabs[1].confirm(read.record.revision, second)])
  assert.deepEqual(results.map(result => result.status).sort(), ['conflict', 'saved'])
  const saved = results.find(result => result.status === 'saved').record
  assert.deepEqual(types(saved), ['confirmed'])
  assert.deepEqual(results.find(result => result.status === 'conflict').record, saved)
  assert.deepEqual(JSON.parse(stored.get('review')), saved)
})

test('SA-15 property: any interleaving of three tabs keeps one ordered history and never a stale approval (seeded, 150 runs)', async () => {
  const [scan, changed, removed] = await Promise.all(['scan', 'changed', 'removed'].map(inputFor))
  let conflicts = 0
  for (let seed = 1; seed <= 150; seed++) {
    const next = rng(seed)
    const stored = new Map()
    const wait = async () => { for (let i = next.int(0, 4); i > 0; i--) await null }
    const tabs = [0, 1, 2].map(() => ({review: createReview(slowStorage(stored, wait), 'review'), seen: null}))
    await tabs[0].review.open(scan)
    let saves = 0
    const act = async tab => {
      for (let step = 0; step < 5; step++) {
        if (!tab.seen || next.int(0, 3) === 0) tab.seen = (await tab.review.current()).record
        const view = describeReview(tab.seen)
        const {revision} = tab.seen
        const run = next.pick([() => tab.review.confirm(revision, next.pick(view.candidates)), () => tab.review.confirm(revision, next.pick(view.candidates)),
          () => tab.review.addOcr(revision, [simulatedOcr(2)]), () => tab.review.reject(revision), () => tab.review.reopen(revision),
          () => tab.review.open(next.pick([scan, changed, removed]))])
        const result = await run()
        if (result.status === 'saved') saves++
        if (result.status === 'conflict') conflicts++
        assert.ok(['saved', 'unchanged', 'conflict', 'reviewAgain', 'recovery'].includes(result.status))
        if (result.record && next.int(0, 1)) tab.seen = result.record
      }
    }
    await Promise.all(tabs.map(act))
    const record = JSON.parse(stored.get('review'))
    assert.equal(record.revision, saves + 1, `seed ${seed}: each saved write adds one revision`)
    assert.deepEqual(record.history.map(entry => entry.sequence), record.history.map((_, i) => i + 1))
    record.history.forEach((entry, i) => {
      if (entry.type === 'invalidated') assert.equal(record.history[i - 1].decision.anchor.decisionId, entry.decisionId)
    })
    // The stored state is never an approval that its own extraction contradicts.
    if (record.history.at(-1)?.type === 'confirmed') assert.equal(describeReview(record).occurrence.status, 'confirmed', `seed ${seed}`)
  }
  assert.ok(conflicts > 100, `the runs did collide (${conflicts})`)
})

test('SA-15 rotation changes the overlay, not the decision, and saved OCR text is kept', async () => {
  const {review, record} = await started('table-0')
  const saved = await review.confirm(record.revision, describeReview(record).candidates[0])
  const boxes = []
  for (const rotate of [0, 90, 180, 270]) {
    const {record: turned} = await review.open(await inputFor(`table-${rotate}`))
    assert.deepEqual(turned.history, saved.record.history)
    const view = describeReview(turned)
    assert.equal(view.occurrence.status, 'confirmed')
    assert.equal(turned.extraction.pages[0].rotation, rotate)
    const {rects: [rect], position, inkMeasured} = describeHighlight(turned.extraction, view.candidates[0] ?? view.occurrence.anchor)
    assert.equal(position, 'advanceWidths')
    assert.equal(inkMeasured, false)
    boxes.push(rect)
  }
  // Independent rotation of the first box around a 420 × 300 page.
  const [{x, y, width: w, height: h}] = boxes
  const expected = [[x, y, w, h], [300 - y - h, x, h, w], [420 - x - w, 300 - y - h, w, h], [y, 420 - x - w, h, w]]
  boxes.forEach((box, i) => [box.x, box.y, box.width, box.height].forEach((value, k) =>
    assert.ok(Math.abs(value - expected[i][k]) < 0.01, `rotation ${i * 90}`)))

  const scanned = await started('scan')
  const read = await scanned.review.addOcr(scanned.record.revision, [simulatedOcr(2)])
  const input = await inputFor('scan')
  const turned = structuredClone(input.extraction)
  for (const page of turned.pages) Object.assign(page, {rotation: 90, size: {width: 300, height: 420}})
  const kept = await scanned.review.open({...input, extraction: turned})
  assert.equal(kept.status, 'saved')
  assert.equal(kept.record.extraction.pages[1].text, read.record.extraction.pages[1].text)
  assert.equal(kept.record.extraction.pages[1].rotation, 90)
  assert.equal(describeReview(kept.record).document.coverage, 'complete')
})

test('SA-15 vertical, fallback, unreadable-font and OCR text say how exact the highlight is', async () => {
  const position = async id => {
    const {record} = await started(id)
    const [candidate] = describeReview(record).candidates
    return describeHighlight(record.extraction, candidate, openings.get(id).substitutedFontPages)
  }
  const vertical = await position('vertical')
  assert.equal(vertical.position, 'advanceWidths')
  assert.ok(vertical.rects[0].height > 5 * vertical.rects[0].width)
  assert.equal((await position('fallback')).position, 'approximate')
  assert.equal((await position('encrypted')).position, 'approximate')
  const {record} = await started('incomplete')
  const view = describeReview(record)
  assert.deepEqual(view.document.incompletePages, [1])
  assert.equal(view.document.uniquenessProven, false)
  const decided = await started('incomplete')
  const saved = await decided.review.confirm(decided.record.revision, view.candidates[0])
  assert.deepEqual(describeReview(saved.record).nextAction, {kind: 'readPage', page: 1})
  const scanned = await started('scan')
  const read = await scanned.review.addOcr(scanned.record.revision, [simulatedOcr(2)])
  const candidates = describeReview(read.record).candidates
  assert.equal(describeHighlight(read.record.extraction, candidates[1]).position, 'approximate', 'OCR gives line boxes only')
})

test('SA-15 a long list of matches says that more exist', async () => {
  const file = fileOf('fallback')
  const {extractPdf} = await import('../pdf.js')
  const extraction = await extractPdf({numPages: 1, getPage: async () => ({view: [0, 0, 100, 100],
    getTextContent: async () => ({items: [{str: file.quote.repeat(12), width: 90, height: 5, transform: [5, 0, 0, 5, 5, 5]}]})})})
  const {record} = await createReview(memoryStorage(), 'k').open({document: file.document, reference: referenceFor(file), extraction})
  const view = describeReview(record)
  assert.equal(view.candidates.length, 10)
  assert.equal(view.moreCandidates, true)
  assert.equal(view.document.multipleMatches, true)
})

test('SA-15 rejection and withdrawal are recorded and never move the reference', async () => {
  const {review, record} = await started()
  const rejected = await review.reject(record.revision)
  assert.deepEqual(describeReview(rejected.record).nextAction, {kind: 'reopen'})
  const reopened = await review.reopen(rejected.record.revision)
  assert.equal(describeReview(reopened.record).occurrence.status, 'needsChoice')
  assert.deepEqual(types(reopened.record), ['rejected', 'reopened'])
  assert.deepEqual(reopened.record.reference, record.reference)
  const input = await inputFor('scan')
  assert.deepEqual(await review.open({...input, document: {...input.document, version: 'r1'}}),
    {status: 'recovery', problem: 'sameVersion', nextAction: 'chooseAnotherFile'}, 'not reported as a missing match')
  const wrong = await review.open({...await inputFor('table-0')})
  assert.deepEqual(wrong, {status: 'recovery', problem: 'wrongReview', nextAction: 'chooseAnotherFile'})
})

test('SA-15 files that cannot be opened give a local recovery state with a next action', async () => {
  const cases = [
    [{bytes: new Uint8Array()}, 'emptyFile', 'chooseAnotherFile'],
    [{bytes: fileOf('damaged').bytes()}, 'damagedFile', 'chooseAnotherFile'],
    [{bytes: new TextEncoder().encode('not a PDF')}, 'damagedFile', 'chooseAnotherFile'],
    [{bytes: fileOf('unsupported').bytes()}, 'unsupportedFile', 'chooseAnotherFile'],
    [{bytes: encryptedPdf()}, 'passwordRequired', 'enterPassword'],
    [{bytes: encryptedPdf(), password: ''}, 'passwordRequired', 'enterPassword'],
    [{bytes: encryptedPdf(), password: 'not this one'}, 'passwordIncorrect', 'enterPassword'],
    [{bytes: encryptedPdf(), pdfjs: null}, 'readerMissing', 'installReader'],
  ]
  for (const [input, problem, nextAction] of cases) {
    assert.deepEqual(await openPdf({pdfjs, ...input}), {status: 'recovery', problem, nextAction})
  }
})

test('SA-15 a password lives for one call: not in results, storage, console output or PDF.js objects left behind', async () => {
  const wrong = 'sentinel-wrong-7f3a'
  const calls = []
  const spy = {getDocument(options) {
    const task = pdfjs.getDocument(options)
    calls.push({password: options.password, task})
    return task
  }}
  const printed = []
  const originals = ['log', 'info', 'warn', 'error', 'debug'].map(name => [name, console[name]])
  for (const [name] of originals) console[name] = (...args) => printed.push(args)
  const stored = new Map()
  let failed, opened
  try {
    failed = await openPdf({pdfjs: spy, bytes: encryptedPdf(), password: wrong})
    opened = await openPdf({pdfjs: spy, bytes: encryptedPdf(), password: encryptedPdfPassword})
    const file = fileOf('encrypted')
    const review = createReview(memoryStorage(stored), 'review')
    const {record} = await review.open({document: file.document, reference: referenceFor(file), extraction: opened.extraction})
    await review.confirm(record.revision, describeReview(record).candidates[0])
  } finally { for (const [name, original] of originals) console[name] = original }
  assert.equal(failed.problem, 'passwordIncorrect')
  assert.equal(opened.status, 'ready')
  assert.deepEqual(calls.map(call => call.password), [wrong, encryptedPdfPassword], 'PDF.js gets it once per call')
  assert.ok(calls.every(call => call.task.destroyed), 'PDF.js is released')
  const kept = JSON.stringify([failed, opened, [...stored], printed])
  for (const secret of [wrong, encryptedPdfPassword]) assert.ok(!kept.includes(secret), 'the password was kept')
})

test('SA-15 a stored record that cannot be read is reported, never replaced; storage failure loses nothing silently', async () => {
  const input = await inputFor('scan')
  const {stored} = await confirmedOnPartial()
  const good = stored.get('review')
  const tampered = JSON.parse(good)
  tampered.extraction.pages[0].text += ' edited'
  for (const bad of ['{', '{"format":9}', JSON.stringify(tampered)]) {
    const store = new Map([['review', bad]])
    const review = createReview(memoryStorage(store), 'review')
    assert.deepEqual(await review.open(input), {status: 'recovery', problem: 'storedReviewUnreadable', nextAction: 'discardStoredReview'})
    assert.equal(store.get('review'), bad)
    assert.deepEqual(await review.discard(), {status: 'discarded'})
    assert.equal((await review.open(input)).record.revision, 1)
  }
  const edited = JSON.parse(good)
  edited.history[0].decision.uniquenessProven = true
  const review = createReview(memoryStorage(new Map([['review', JSON.stringify(edited)]])), 'review')
  const {record} = await review.current()
  assert.equal(describeReview(record).occurrence.status, 'reopened', 'an edited decision is not an approval')
  const broken = createReview({update: async () => { throw Error('private path') }}, 'review')
  assert.deepEqual(await broken.open(input), {status: 'recovery', problem: 'storageUnavailable', nextAction: 'retry'})
  assert.deepEqual(await broken.discard(), {status: 'recovery', problem: 'storageUnavailable', nextAction: 'retry'})
})
