import {relocatePdf, confirmPdfRelocation, revalidatePdfConfirmation} from '../pdf.js'
import {applyOcrResults} from '../ocr.js'
import {anchors, identity, loadExample, showPage, simulatedOcr} from './example.js'

const byId = id => document.getElementById(id)
const confirm = byId('confirm'), reject = byId('reject'), reopen = byId('reopen')
const ocr = byId('ocr'), failure = byId('failure'), outcome = byId('outcome')
const decisions = new Map(), invalidated = new Map()
let example, extraction, current, review, selection, request

function message(text, state = 'info') {
  outcome.dataset.state = state
  outcome.textContent = text
}

function preview(page) {
  for (const n of [1, 2]) byId(`page${n}`).setAttribute('aria-pressed', String(page === n))
  const mode = example.canvases.length ? 'PDF.js canvas' : 'Offline SVG'
  byId('mode').textContent = extraction.pages[page - 1].ocr ? `${mode} + simulated OCR` : mode
  byId('geometry').textContent = showPage(byId('paper'), extraction, example.canvases, page, review.candidates)
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

function choice(candidate, index) {
  const {page, quote, prefix, suffix, start, end} = candidate
  const label = element('label', 'candidate', '')
  const title = element('span', 'line', `Page ${page}`)
  const input = document.createElement('input')
  input.type = 'radio'
  input.name = 'candidate'
  input.id = `candidate-${index}`
  input.checked = candidate.candidateId === selection?.candidateId
  input.addEventListener('change', () => {
    selection = candidate
    confirm.disabled = false
    preview(page)
  })
  title.prepend(input)
  const {ocr} = extraction.pages[page - 1]
  const source = ocr ? `OCR ${Math.round(ocr.confidence * 100)}%` : 'Text layer'
  // Show adjacent complete lines. The unabridged candidate is in the API inspector.
  const before = prefix.trimEnd().split('\n').slice(-2).join('\n')
  const after = suffix.trimStart().split('\n')[0]
  const context = element('span', 'context', `${before}\n`)
  context.append(element('mark', '', quote), `\n${after}`)
  label.append(title, element('span', 'meta', `${source} · [${start}, ${end})`), context)
  return label
}

function explain(decision) {
  if (decision?.status === 'confirmed') {
    const limit = decision.coverage === 'partial' ? ' Coverage is partial; uniqueness is unknown.'
      : decision.multipleMatches ? ' Another exact match remains.' : ' This is the only exact match.'
    return message(`Confirmed on page ${decision.anchor.page}.${limit}`, 'done')
  }
  if (decision?.status === 'rejected') return message('Rejected. The original anchor is unchanged.', 'done')
  if (decision?.status === 'reopenReview') {
    const cause = decision.reasons.includes('duplicateQuoteRevealed')
      ? 'OCR revealed a duplicate on page 2.' : 'The extraction changed.'
    return message(`Review reopened. ${cause} The previous choice is stale. Select again.`, 'error')
  }
  if (review.status === 'needsExtraction') return message('No matches yet. Page 2 is still unread.')
  if (review.status === 'missing') return message('No exact matches on either page. Try another anchor.')
  if (review.multipleMatches) return message('OCR revealed a duplicate. Compare both contexts before choosing.')
  if (review.uniquenessProven) return message('One exact match across both pages. Confirmation is still required.', 'done')
  message('')
}

function inspect(index, page) {
  current = anchors[index]
  review = relocatePdf(current, extraction, identity, {includeContext: true, maxContextChars: 84})
  const decision = decisions.get(current)
  const decided = decision?.status === 'confirmed' || decision?.status === 'rejected'
  const previous = decision?.anchor
  selection = previous && review.candidates.find(c => c.page === previous.page && c.start === previous.start)
  for (const [i, button] of Array.from(byId('anchors').children).entries()) {
    button.setAttribute('aria-pressed', String(index === i))
  }
  preview(page ?? selection?.page ?? review.candidates[0]?.page ?? 1)
  byId('coverage').textContent = review.coverage === 'partial' ? 'Partial · 1/2 pages' : 'Complete · 2/2 pages'
  byId('gap').hidden = review.coverage === 'complete'
  byId('result').textContent = JSON.stringify({
    review, decision, invalidated: invalidated.get(current), ocr: extraction.pages[1].ocr,
  }, null, 2)
  const count = review.candidates.length
  const matchCount = `${count} exact ${count === 1 ? 'match' : 'matches'}`
  byId('count').textContent = decided ? matchCount : `${matchCount} · Select one to confirm`
  byId('comparison').hidden = !count
  byId('comparison').disabled = decided
  byId('candidates').replaceChildren(...review.candidates.map(choice))
  confirm.disabled = !selection || decided
  reject.hidden = confirm.hidden = decided || !count
  reopen.hidden = !decided
  explain(decision)
}

function complete(decision) {
  decisions.set(current, decision)
  inspect(anchors.indexOf(current))
  if (!reopen.hidden) reopen.focus()
  else byId('candidate-0')?.focus()
}

confirm.addEventListener('click', () => {
  if (!selection) return
  complete(confirmPdfRelocation(current, extraction, identity, selection, {humanSelected: true}))
})
// Rejection is local UI state: it never mutates, moves or confirms the source anchor.
reject.addEventListener('click', () => complete({status: 'rejected'}))
reopen.addEventListener('click', () => {
  decisions.delete(current)
  inspect(anchors.indexOf(current))
  byId('candidate-0').focus()
})

function ocrControl(text, busy = false) {
  ocr.querySelector('span').textContent = text
  ocr.setAttribute('aria-disabled', String(busy))
  failure.disabled = busy
}

ocr.addEventListener('click', async () => {
  if (request) return
  const attempt = new AbortController()
  request = attempt
  const simulateFailure = failure.checked
  ocrControl('Reading page 2…', true)
  byId('gap-text').textContent = 'Running simulated OCR locally…'
  // Keep the in-flight demo state observable. Reset cancels any outstanding result.
  await new Promise(resolve => setTimeout(resolve, 650))
  if (attempt.signal.aborted) return
  request = null
  failure.checked = false
  try {
    if (simulateFailure) throw new Error('Simulated failure')
    const updated = applyOcrResults(extraction, [simulatedOcr()])
    for (const [ref, decision] of decisions) {
      if (decision.status === 'rejected') {
        decisions.delete(ref) // The newly visible candidates have not been rejected.
      } else if (decision.status === 'confirmed') {
        const validation = revalidatePdfConfirmation(decision, updated, identity)
        if (validation.status === 'reopenReview') {
          invalidated.set(ref, {decision, validation})
          decisions.set(ref, validation)
        }
      }
    }
    extraction = updated
  } catch {
    byId('gap-text').textContent = 'OCR failed. Coverage is still partial. Retry to recover.'
    ocrControl('Retry OCR on page 2')
    return
  }
  const restoreFocus = document.activeElement === ocr || byId('candidates').contains(document.activeElement) ||
    document.activeElement === reopen
  inspect(anchors.indexOf(current), 2)
  if (restoreFocus) {
    const next = document.querySelector('#candidates input:enabled') ?? (reopen.hidden ? byId('page2') : reopen)
    next.focus()
  }
})

for (const [i, ref] of anchors.entries()) {
  const button = document.createElement('button')
  button.type = 'button'
  button.id = `anchor-${i}`
  button.append(element('span', 'num', `0${i + 1}`), ref.quote, confirm.querySelector('svg').cloneNode(true))
  button.addEventListener('click', () => inspect(i))
  byId('anchors').append(button)
}
for (const page of [1, 2]) byId(`page${page}`).addEventListener('click', () => preview(page))

const reset = byId('reset')
async function start() {
  reset.disabled = !example
  request?.abort()
  request = null
  const notice = byId('notice')
  notice.textContent = 'Loading the synthetic field notes…'
  try {
    example ??= await loadExample()
    extraction = example.extraction
    decisions.clear()
    invalidated.clear()
    failure.checked = false
    ocrControl('Request OCR on page 2')
    byId('gap-text').textContent = 'Page 2 has no text layer. A match on page 1 may not be unique.'
    inspect(0)
    byId('workspace').hidden = false
    notice.textContent = ''
  } catch {
    byId('workspace').hidden = true
    notice.dataset.state = 'error'
    notice.textContent = 'Could not load the example. Use Reset demo to retry.'
  } finally {
    reset.disabled = false
  }
}
reset.addEventListener('click', start)
start()
