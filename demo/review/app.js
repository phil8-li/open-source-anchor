// Browser part of the reference integration: it renders what host.js decides. No rule about coverage lives here.
import {renderPdfPage} from 'open-source-anchor/viewer'
import {drawScan, files, referenceFor, simulatedOcr, withoutCharacterMaps} from './documents.js'
import {createReview, describeHighlight, describeReview, openPdf} from './host.js'
import {browserStorage, memoryStorage} from './storage.js'

const byId = id => document.getElementById(id)
const PEER = new URL('/pdfjs/', location.href).href
const assets = {cMapUrl: `${PEER}cmaps/`, cMapPacked: true, standardFontDataUrl: `${PEER}standard_fonts/`}

const PROBLEMS = {
  passwordRequired: ['This file needs a password', 'Enter the password to read it here. The sample file uses “tide-table”.'],
  passwordIncorrect: ['That password does not open this file', 'Check it and try again. The sample file uses “tide-table”.'],
  damagedFile: ['This file is damaged or is not a PDF', 'No page could be read, so no match was checked. Get a new copy, or choose another file.'],
  unsupportedFile: ['This file uses a feature that cannot be read here', 'No page could be read, so no match was checked. Ask for a copy without this protection, or choose another file.'],
  emptyFile: ['This file is empty', 'Choose another file.'],
  readerMissing: ['PDF.js is not installed', 'Run “npm install pdfjs-dist@6.5.438” in your project, restart the server and load this page again.'],
  storedReviewUnreadable: ['The saved review cannot be read', 'It was not changed. You can delete it and review this file from the start.'],
  reviewDeleted: ['The saved review was deleted', 'Another tab deleted it, so your last action was not saved. Open the file again to start a new review.'],
  storageUnavailable: ['The review could not be saved', 'Your last action was not saved. Try again.'],
  sameVersion: ['The quotation already belongs to this version', 'There is nothing to review. Choose another version.'],
  limitReached: ['This file is too long to read here', 'Only a part of it was read, so nothing can be confirmed. Nothing was saved. Choose another file.'],
  wrongReview: ['The saved review is about another quotation', 'It was not changed. Choose another file.'],
  invalidInput: ['This file and the quotation do not fit together', 'Nothing was saved. Choose another file.'],
  ocrRejected: ['The recognized text was not accepted', 'Nothing was saved. Try again.'],
}
const RECOVER = {chooseAnotherFile: 'Choose another file', discardStoredReview: 'Delete saved review', openAgain: 'Open file again', retry: 'Try again'}
const REASONS = {
  duplicateQuoteRevealed: 'another copy of the quotation was found', truncatedPages: 'the file has fewer pages than before',
  sourceRevisionChanged: 'the file has a new version', extractionChanged: 'the text of the file changed',
}

let pdfjs, storage, review
let current // {file} when the file did not open, else {file, record, view, canvases, substitutedFontPages, maps, page}
let selection = null
let stale = false
let busy = false

function say(text, state = 'done') {
  const status = byId('status')
  status.dataset.state = state
  status.textContent = text
}
/** One action at a time. While one runs, another does nothing. */
async function once(work) {
  if (busy) return
  busy = true
  try { await work() } finally { busy = false }
}
/** A typed password that was not used must not stay in the page. */
const clearPassword = () => { byId('password').value = '' }
function element(tag, className, text = '') {
  const node = document.createElement(tag)
  if (className) node.className = className
  node.textContent = text
  return node
}
/** Tell assistive technology which language to read. The samples are Chinese, English or both. */
const languageOf = text => (/\p{Script=Han}/u.test(text) ? 'zh-Hans' : 'en')
const pageList = pages => `${pages.length === 1 ? 'Page' : 'Pages'} ${new Intl.ListFormat('en').format(pages.map(String))}`

function describeOccurrence({occurrence}) {
  if (occurrence.status === 'confirmed') return [`Confirmed on page ${occurrence.anchor.page}. This is your choice of place only.`, 'done']
  if (occurrence.status === 'rejected') return ['You rejected every match.', 'attention']
  if (occurrence.status === 'noMatch') return ['No exact match in the text that was read.', 'attention']
  if (occurrence.status === 'reopened') {
    const reason = Object.keys(REASONS).find(key => occurrence.reasons.includes(key))
    return [`Your earlier choice no longer holds: ${REASONS[reason] ?? 'the review changed'}.`, 'attention']
  }
  return ['Not decided yet.', 'attention']
}
function describeDocument({document: d}) {
  const parts = [`${d.readPages} of ${d.pageCount} ${d.pageCount === 1 ? 'page' : 'pages'} fully read.`]
  if (d.missingPages.length) parts.push(`${pageList(d.missingPages)} ${d.missingPages.length === 1 ? 'has' : 'have'} no text to search.`)
  if (d.incompletePages.length) parts.push(`${pageList(d.incompletePages)}: some visible text was not read.`)
  parts.push(d.multipleMatches ? 'The quotation occurs more than once.' : d.uniquenessProven ? 'The text has one exact match.'
    : 'Not proven to be the only match.')
  return [parts.join(' '), d.uniquenessProven ? 'done' : 'attention']
}
function nextStep({nextAction: {kind, page}, document: d, candidates, occurrence}) {
  if (stale) return ['This review changed in another tab. Load the latest state before you decide.', 'Load latest state', loadLatest]
  if (kind === 'chooseMatch') return [candidates.length === 1 ? 'Check the match, then confirm or reject it.' : `Compare ${candidates.length} matches, then confirm one.`,
    'Go to matches', () => byId('candidates').querySelector('input').focus()]
  if (kind === 'readPage' && d.incompletePages.includes(page) && current.maps) return [`Page ${page} shows text that cannot be read here, for example in a form field or a note. Check that page yourself.`, null, null]
  if (kind === 'readPage' && d.incompletePages.includes(page)) return [`Read page ${page} again with the character maps for its font.`, `Read page ${page} again`, readWithMaps]
  if (kind === 'readPage') return [`Page ${page} is an image. Read it to check the whole document.`, `Read page ${page} with simulated OCR`, () => readPage(page)]
  if (kind === 'reopen') return ['You can review the matches again.', 'Review again', () => decide(seen => review.reopen(seen), 'Review reopened.')]
  if (kind === 'chooseAnotherFile') return ['Try another file or version.', 'Choose another file', () => byId('file').focus()]
  return [occurrence.anchor && d.multipleMatches ? 'No open step. The other copies stay listed below.' : 'No open step for this file.', null, null]
}

function showPage(page) {
  current.page = page
  const {record: {extraction}, view, canvases, substitutedFontPages} = current
  const map = extraction.pages[page - 1]
  for (const button of byId('pages').children) button.setAttribute('aria-pressed', String(Number(button.value) === page))
  const {width, height} = map.size ?? {width: 1, height: 1} // a page that could not be opened has no size
  const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  layer.setAttribute('viewBox', `0 0 ${width} ${height}`)
  layer.setAttribute('aria-hidden', 'true')
  const marks = view.candidates.filter(candidate => candidate.page === page)
    .map(candidate => describeHighlight(extraction, candidate, substitutedFontPages))
  for (const {rects, position} of marks) for (const rect of rects) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    for (const key of ['x', 'y', 'width', 'height']) node.setAttribute(key, rect[key])
    if (position === 'approximate') node.setAttribute('class', 'approximate')
    layer.append(node)
  }
  const paper = byId('paper')
  paper.style.aspectRatio = `${width} / ${height}`
  paper.style.width = `${Math.min(100, 100 * width / height)}%`
  paper.replaceChildren(...(canvases[page - 1] ? [canvases[page - 1]] : []), layer)
  const count = marks.length === 1 ? '1 match marked' : `${marks.length} matches marked`
  paper.setAttribute('aria-label', `Page ${page} of ${extraction.pageCount}, ${count}`)
  byId('position').textContent = !map.size ? 'This page could not be opened, so it is not shown.' : !canvases[page - 1] ? 'This tab has not drawn this version of the page. Open the file again to see it.' : !marks.length ? 'No match on this page.'
    : marks.some(mark => mark.position !== 'advanceWidths') ? 'Approximate highlight. The exact glyph position is not known.'
      : 'Highlight placed from the font’s character widths, not from the ink.'
  byId('page-text').textContent = map.text || 'This page has no text.'
  byId('page-text').lang = languageOf(map.text)
}

function candidateChoice(candidate, index) {
  const label = element('label', 'candidate')
  const title = element('span', 'line', `Page ${candidate.page}`)
  const input = element('input')
  Object.assign(input, {type: 'radio', name: 'candidate', id: `candidate-${index}`})
  input.checked = candidate.candidateId === selection?.candidateId
  input.addEventListener('change', () => {
    selection = candidate
    byId('confirm').setAttribute('aria-disabled', 'false')
    showPage(candidate.page)
  })
  title.prepend(input)
  const context = element('span', 'context', candidate.prefix.trimEnd().split('\n').at(-1) + '\n')
  context.append(element('mark', '', candidate.quote), `\n${candidate.suffix.trimStart().split('\n')[0]}`)
  context.lang = languageOf(context.textContent)
  const source = current.record.extraction.pages[candidate.page - 1].ocr ? 'Simulated OCR' : 'Text in the file'
  label.append(title, element('span', 'meta', source), context)
  return label
}

function render() {
  const {file, record} = current
  const view = current.view = describeReview(record)
  const {occurrence, candidates, document: whole} = view
  const deciding = occurrence.status === 'needsChoice' || occurrence.status === 'reopened'
  selection = occurrence.status === 'confirmed' ? candidates.find(c => c.page === occurrence.anchor.page && c.start === occurrence.anchor.start) : null
  byId('file-title').textContent = file.label
  byId('quote').textContent = file.quote
  byId('quote').lang = languageOf(file.quote)
  for (const [id, [text, state]] of [['occurrence', describeOccurrence(view)], ['document', describeDocument(view)]]) {
    byId(id).dataset.state = state
    byId(id).querySelector('dd').textContent = text
  }
  const [text, label] = nextStep(view)
  byId('next-text').textContent = text
  byId('next').hidden = !label
  byId('next').textContent = label ?? ''
  byId('pages').replaceChildren(...record.extraction.pages.map(({page}) => {
    const button = element('button', '', `Page ${page}`)
    Object.assign(button, {type: 'button', value: page})
    button.addEventListener('click', () => showPage(page))
    return button
  }))
  byId('comparison').hidden = !candidates.length
  byId('comparison').disabled = !deciding
  byId('count').textContent = view.moreCandidates ? `First ${candidates.length} exact matches. More exist.` : candidates.length === 1 ? '1 exact match' : `${candidates.length} exact matches`
  byId('candidates').replaceChildren(...candidates.map(candidateChoice))
  byId('confirm').hidden = byId('reject').hidden = !deciding || !candidates.length
  byId('confirm').setAttribute('aria-disabled', 'true')
  byId('reopen').hidden = occurrence.status !== 'confirmed'
  byId('record').textContent = JSON.stringify({reviewId: record.reviewId, revision: record.revision, document: record.document, history: record.history,
    pages: record.extraction.pages.map(({page, status, ocr, incompleteText}) => ({page, status, ocr: Boolean(ocr), incompleteText})),
    coverage: whole, coveragePolicyMet: view.coveragePolicyMet}, null, 2)
  showPage(Math.min(selection?.page ?? candidates[0]?.page ?? 1, record.extraction.pageCount))
  clearPassword()
  byId('recovery').hidden = true
  byId('recovery-text').textContent = '' // it can name the sample password
  byId('workspace').hidden = false
}

/** Keep the keyboard position: the control that was used may have been removed. */
function keepFocus() {
  if (document.activeElement && document.activeElement !== document.body && document.activeElement.checkVisibility()) return
  const target = [byId('next'), byId('reopen'), byId('file')].find(node => node.checkVisibility())
  target.focus()
}

function recover({problem, nextAction}, retry) {
  const [title, text] = PROBLEMS[problem]
  byId('workspace').hidden = true
  byId('recovery').hidden = false
  byId('recovery-title').textContent = title
  byId('recovery-text').textContent = text
  clearPassword()
  byId('password-form').hidden = nextAction !== 'enterPassword'
  byId('password-label').textContent = `Password for “${current.file.label}”` // the picker can already show another file
  const button = byId('recover')
  button.hidden = !RECOVER[nextAction]
  button.textContent = RECOVER[nextAction] ?? ''
  button.onclick = nextAction === 'chooseAnotherFile' ? () => byId('file').focus()
    : nextAction === 'discardStoredReview' ? discard : retry
  say(`${title}.`, 'attention')
  if (nextAction === 'enterPassword') byId('password').focus()
  else byId('recovery-title').focus()
}

async function renderPages(document) {
  const canvases = []
  for (let page = 1; page <= document.numPages; page++) {
    const canvas = element('canvas')
    try { await renderPdfPage(await document.getPage(page), canvas, 2) } catch { /* the text can still be reviewed */ }
    canvases.push(canvas)
  }
  return canvases
}

const open = (file, options) => once(() => openNow(file, options))
async function openNow(file, {password, maps = !withoutCharacterMaps.has(file.id)} = {}) {
  clearPassword()
  byId('open-file').setAttribute('aria-disabled', 'true')
  say('Opening the file…')
  let result
  try {
    const scanned = file.document.id === 'test-record' ? drawScan(element('canvas')) : undefined
    const opened = await openPdf({pdfjs, bytes: file.bytes(scanned), password, assets: maps ? assets : {}, visit: renderPages})
    password = undefined
    if (opened.status !== 'ready') {
      current = {file}
      return recover(opened, () => open(file))
    }
    review = createReview(storage, `${file.document.scope}/${file.document.id}`)
    result = await review.open({document: file.document, reference: referenceFor(file), extraction: opened.extraction})
    if (result.status === 'recovery') {
      current = {file}
      return recover(result, () => open(file))
    }
    stale = false
    current = {file, record: result.record, canvases: opened.visited, substitutedFontPages: opened.substitutedFontPages, maps}
    render()
    report('File opened.')
    keepFocus()
  } finally {
    byId('open-file').setAttribute('aria-disabled', 'false')
  }
}

/** One announcement: what happened, both facts, and the next step. */
function report(done) {
  const {view} = current
  const [occurrence, state] = describeOccurrence(view)
  say(`${done} ${occurrence} ${describeDocument(view)[0]}`, state)
}

/** The stored review is not the one on screen. Nothing was written. */
function showConflict({record}, done) {
  if (!record) {
    current = {file: current.file}
    return recover({problem: 'reviewDeleted', nextAction: 'openAgain'}, () => open(current.file))
  }
  stale = true
  render()
  say(`${done} Another tab changed this review first. Load the latest state, then decide again.`, 'attention')
  byId('next').focus()
}

const decide = (action, done) => once(async () => {
  const result = await action(current.record)
  if (result.status === 'recovery') {
    return recover(result, () => {
      render()
      if (stale) say(nextStep(current.view)[0], 'attention') // the change came while the recovery screen was up
      keepFocus()
    })
  }
  if (result.status === 'conflict') return showConflict(result, 'Not saved.')
  current.record = result.record
  render()
  report(result.status === 'reviewAgain' ? 'Not saved.' : done)
  keepFocus()
})

const loadLatest = () => once(async () => {
  const result = await review.current()
  if (result.status === 'recovery') return recover(result, loadLatest)
  if (!result.record) return openNow(current.file)
  // The other tab may have opened another copy of the file. Its pages are not the ones drawn here, and this tab does not
  // know which of its fonts are substitutes, so every highlight is approximate until the file is opened here.
  const drawn = ({openedExtractionId, extraction}) => JSON.stringify([openedExtractionId, extraction.pages.map(p => [p.rotation, p.view])])
  if (drawn(result.record) !== drawn(current.record)) {
    current.canvases = []
    current.substitutedFontPages = result.record.extraction.pages.map(({page}) => page)
  }
  stale = false
  current.record = result.record
  render()
  report('Latest state loaded.')
  keepFocus()
})
const readPage = page => decide(seen => review.addOcr(seen, [simulatedOcr(page)]), `Page ${page} was read.`)
const readWithMaps = () => open(current.file, {maps: true})
const discard = () => once(async () => {
  const result = await review.discard(current.record)
  if (result.status === 'recovery') return recover(result, discard)
  // Without a record on screen the stored one could not be read. If it can be read now, another tab started again: show it.
  if (result.status === 'conflict' && current.record) return showConflict(result, 'Not deleted.')
  await openNow(current.file)
})

byId('next').addEventListener('click', () => nextStep(current.view)[2]?.())
byId('confirm').addEventListener('click', () => {
  if (!selection) {
    say('Choose a match first.', 'attention')
    return byId('candidates').querySelector('input').focus()
  }
  const chosen = selection
  decide(seen => review.confirm(seen, chosen), 'Saved.')
})
byId('reject').addEventListener('click', () => decide(seen => review.reject(seen), 'Saved.'))
byId('reopen').addEventListener('click', () => decide(seen => review.reopen(seen), 'Review reopened.'))
byId('discard').addEventListener('click', discard)
byId('open').addEventListener('submit', event => {
  event.preventDefault()
  open(files[byId('file').selectedIndex])
})
byId('password-form').addEventListener('submit', event => {
  event.preventDefault()
  // The file that asked for the password, not the one the picker shows now. Opening it clears the field first.
  open(current.file, {password: byId('password').value})
  clearPassword()
})
byId('file').addEventListener('change', clearPassword)
addEventListener('pagehide', clearPassword) // a browser can keep the whole page for the Back button

byId('file').append(...files.map(file => element('option', '', file.label)))
try { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs') } catch { pdfjs = null }
if (pdfjs) pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/legacy/build/pdf.worker.mjs'
let kept = true
try { storage = await browserStorage('open-source-anchor-review') } catch {
  storage = memoryStorage()
  kept = false
}
storage.onOtherTab(key => {
  if (!current?.record || key !== `${current.file.document.scope}/${current.file.document.id}`) return
  stale = true
  if (byId('workspace').hidden) return // a recovery screen explains something else; the review shows this when it is back
  const [text, label] = nextStep(current.view)
  byId('next-text').textContent = text
  byId('next').textContent = label
  byId('next').hidden = false
  say(text, 'attention')
})
say(kept ? 'Choose a file and open it.' : 'This browser does not allow storage. Decisions last until you close this page.', kept ? 'done' : 'attention')
document.documentElement.dataset.ready = 'true'
