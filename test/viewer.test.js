// Tests for Goal 2: computeReviewState, createReviewViewer, VIEWER_CSS and SSR safety.
// Runs in plain Node without a DOM library or optional peers (pdfjs-dist / react).
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {anchor, anchorSpan} from '../index.js'
import {confirmPdfRelocation, extractPdf, relocatePdf} from '../pdf.js'
import {applyOcrResults} from '../ocr.js'
import {computeReviewState, createReviewViewer, VIEWER_CSS} from '../viewer.js'
import {computeReviewStateWith, createReviewViewerWith} from '../internal/viewer-ui.js'
import {deepFreeze, throwsClean} from './helpers.js'

const identity = Object.freeze({scope: 'demo', id: 'survey', version: '2'})
const Q1 = 'Salinity held at 32 ppt.'
const Q2 = 'The inlet was calm.'
const Q3 = 'Kelp covered the rocks.'
const Q_REFLOW = 'Salinity held\nat 32 ppt.'
const v1 = {...identity, version: '1', pages: [`${Q1}\n${Q2}\n${Q3}\n${Q_REFLOW}`]}
const a1 = anchor(v1, {page: 1, start: 0, end: Q1.length})
const a2 = anchor(v1, {page: 1, start: Q1.length + 1, end: Q1.length + 1 + Q2.length})
const a3 = anchor(v1, {page: 1, start: Q1.length + Q2.length + 2, end: Q1.length + Q2.length + 2 + Q3.length})

const spanDoc = {...identity, version: '1', pages: ['Header\nAlpha beta ', 'gamma delta\nFooter']}
const spanRef = anchorSpan(spanDoc, {start: {page: 1, offset: 7}, end: {page: 2, offset: 11}})

function makeDoc(pages) {
  return {
    numPages: pages.length,
    async getPage(n) {
      const spec = pages[n - 1]
      if (spec.throw) throw new Error('boom')
      const base = {
        view: spec.view ?? [0, 0, 400, 300],
        async getTextContent() {
          if (spec.malformed) return {items: [{str: 'bad\uD800', width: 20, height: 12, transform: [12, 0, 0, 12, 10, 200]}]}
          if (!spec.text) return {items: []}
          return {items: [{str: spec.text, width: 200, height: 12,
            advances: Array.from(spec.text).map(() => 200 / Array.from(spec.text).length),
            transform: [12, 0, 0, 12, 20, 200]}]}
        },
      }
      if (spec.incomplete) {
        base.commonObjs = {has: () => true, get: () => 'missing'}
        base.getOperatorList = async () => ({fnArray: [37, 44], argsArray: [['F1', 12], [[{unicode: 'x', width: 500}]]]})
      }
      return base
    },
  }
}

async function sampleExtraction() {
  return extractPdf(makeDoc([
    {text: `Report\n${Q1}\n${Q2}\nEnd`},
    {text: ''}, // scanned page (noText, has view -> canOcr: true)
  ]))
}

function ocrPage2(text = `Log\n${Q1}\nDone`, confidence = 1, ambiguities = []) {
  return {
    page: 2, text, confidence, ambiguities,
    spans: [{start: 0, end: Array.from(text).length, confidence, quad: [20, 180, 220, 180, 220, 196, 20, 196]}],
  }
}

/** Minimal DOM implementation strictly for Node headless tests (no global document/window). */
function createFakeDom() {
  const listenersOf = new WeakMap()
  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type
      this.bubbles = Boolean(init.bubbles)
      this.key = init.key ?? ''
      this.metaKey = Boolean(init.metaKey)
      this.ctrlKey = Boolean(init.ctrlKey)
      this.altKey = Boolean(init.altKey)
      this.defaultPrevented = false
      this.target = null
      this.currentTarget = null
    }
    preventDefault() { this.defaultPrevented = true }
  }
  class FakeClassList {
    constructor(el) { this._el = el; this._set = new Set() }
    _sync() { this._el._attrs.set('class', [...this._set].join(' ')) }
    add(...names) { for (const n of names) if (n) this._set.add(n); this._sync() }
    remove(...names) { for (const n of names) this._set.delete(n); this._sync() }
    toggle(name, force) {
      const on = force === undefined ? !this._set.has(name) : Boolean(force)
      if (on) this._set.add(name); else this._set.delete(name)
      this._sync()
      return on
    }
    contains(name) { return this._set.has(name) }
    setFrom(str) { this._set = new Set(String(str || '').split(/\s+/).filter(Boolean)) }
  }
  class FakeElement {
    constructor(tag, ownerDocument, ns = null) {
      this.tagName = tag.toUpperCase()
      this.nodeName = this.tagName
      this.nodeType = 1
      this.namespaceURI = ns
      this.ownerDocument = ownerDocument
      this.parentNode = null
      this.children = []
      this._attrs = new Map()
      this._text = ''
      this.style = {}
      this.dataset = new Proxy({}, {
        get: (_, k) => this._attrs.get(`data-${String(k).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`),
        set: (_, k, v) => {
          this._attrs.set(`data-${String(k).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`, String(v))
          return true
        },
        deleteProperty: (_, k) => {
          this._attrs.delete(`data-${String(k).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`)
          return true
        },
      })
      this.classList = new FakeClassList(this)
      this.hidden = false
      this.disabled = false
      this.checked = false
      this.value = ''
      this.type = ''
      this.name = ''
      this.id = ''
      this.tabIndex = -1
      this.width = 0
      this.height = 0
      listenersOf.set(this, new Map())
    }
    get innerHTML() { return '' }
    set innerHTML(_) { throw new Error('innerHTML must never be used') }
    get outerHTML() { return '' }
    set outerHTML(_) { throw new Error('outerHTML must never be used') }
    insertAdjacentHTML() { throw new Error('insertAdjacentHTML must never be used') }
    get className() { return this._attrs.get('class') ?? '' }
    set className(v) { this.classList.setFrom(v); this._attrs.set('class', String(v)) }
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join('') + this._text : this._text }
    set textContent(v) { this.children = []; this._text = String(v ?? '') }
    setAttribute(k, v) {
      const s = String(v)
      this._attrs.set(k, s)
      if (k === 'class') this.classList.setFrom(s)
      if (k === 'id') this.id = s
      if (k === 'type') this.type = s
      if (k === 'name') this.name = s
      if (k === 'hidden') this.hidden = true
      if (k === 'disabled') this.disabled = true
    }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null }
    hasAttribute(k) { return this._attrs.has(k) }
    removeAttribute(k) {
      this._attrs.delete(k)
      if (k === 'hidden') this.hidden = false
      if (k === 'disabled') this.disabled = false
    }
    appendChild(child) {
      if (typeof child === 'string') { this._text += child; return child }
      if (child.parentNode) child.remove()
      child.parentNode = this
      this.children.push(child)
      return child
    }
    append(...nodes) { for (const n of nodes) this.appendChild(typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n) }
    prepend(...nodes) {
      const wrapped = nodes.map(n => typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n)
      for (const w of wrapped) { if (w.parentNode) w.remove(); w.parentNode = this }
      this.children.unshift(...wrapped)
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null
      this.children = []
      this._text = ''
      this.append(...nodes)
    }
    remove() {
      if (!this.parentNode) return
      const i = this.parentNode.children.indexOf(this)
      if (i >= 0) this.parentNode.children.splice(i, 1)
      this.parentNode = null
    }
    contains(node) {
      let cur = node
      while (cur) { if (cur === this) return true; cur = cur.parentNode }
      return false
    }
    closest(sel) {
      let cur = this
      while (cur) { if (matches(cur, sel)) return cur; cur = cur.parentNode }
      return null
    }
    getRootNode() { return this.ownerDocument }
    addEventListener(type, fn) {
      const map = listenersOf.get(this)
      if (!map.has(type)) map.set(type, new Set())
      map.get(type).add(fn)
    }
    removeEventListener(type, fn) { listenersOf.get(this)?.get(type)?.delete(fn) }
    dispatchEvent(event) {
      if (!event.target) event.target = this
      let cur = this
      while (cur) {
        event.currentTarget = cur
        for (const fn of [...(listenersOf.get(cur)?.get(event.type) ?? [])]) fn(event)
        if (!event.bubbles) break
        cur = cur.parentNode
      }
      return !event.defaultPrevented
    }
    click() { this.dispatchEvent(new FakeEvent('click', {bubbles: true})) }
    focus() { this.ownerDocument.activeElement = this }
    checkVisibility() {
      let cur = this
      while (cur) { if (cur.hidden) return false; cur = cur.parentNode }
      return true
    }
    getContext(type) { return type === '2d' ? {} : null }
    querySelectorAll(sel) {
      const out = []
      const walk = node => {
        for (const c of node.children) {
          if (c.nodeType === 1) {
            if (matches(c, sel)) out.push(c)
            walk(c)
          }
        }
      }
      walk(this)
      return out
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null }
  }
  function matches(el, sel) {
    if (!el || el.nodeType !== 1) return false
    return sel.split(',').some(part => {
      const s = part.trim()
      if (s.startsWith('.')) return el.classList.contains(s.slice(1))
      if (s.startsWith('[') && s.endsWith(']')) {
        const inner = s.slice(1, -1)
        const eq = inner.indexOf('=')
        if (eq < 0) return el.hasAttribute(inner)
        const k = inner.slice(0, eq)
        const v = inner.slice(eq + 1).replace(/^"|"$/g, '')
        return el.getAttribute(k) === v
      }
      if (s.includes('[')) {
        const [tag, rest] = s.split('[', 2)
        return (!tag || el.tagName === tag.toUpperCase()) && matches(el, `[${rest}`)
      }
      if (s.includes('.')) {
        const [tag, cls] = s.split('.', 2)
        return (!tag || el.tagName === tag.toUpperCase()) && el.classList.contains(cls)
      }
      return el.tagName === s.toUpperCase()
    })
  }
  class FakeText {
    constructor(text, ownerDocument) { this.nodeType = 3; this.textContent = String(text); this.ownerDocument = ownerDocument; this.parentNode = null }
    remove() {
      if (!this.parentNode) return
      const i = this.parentNode.children.indexOf(this)
      if (i >= 0) this.parentNode.children.splice(i, 1)
      this.parentNode = null
    }
  }
  const mqlListeners = new Set()
  const win = {
    matchMedia: () => ({matches: false, addEventListener: (_, fn) => mqlListeners.add(fn), removeEventListener: (_, fn) => mqlListeners.delete(fn)}),
  }
  const doc = {
    defaultView: win,
    activeElement: null,
    createElement: tag => new FakeElement(tag, doc),
    createElementNS: (ns, tag) => new FakeElement(tag, doc, ns),
    createTextNode: text => new FakeText(text, doc),
  }
  doc.documentElement = new FakeElement('html', doc)
  doc.head = new FakeElement('head', doc)
  doc.body = new FakeElement('body', doc)
  doc.documentElement.append(doc.head, doc.body)
  doc.activeElement = doc.body
  return {doc, win, FakeEvent}
}

test('viewer: VIEWER_CSS exports theme tokens, reduced motion, forced colors and no external URLs', () => {
  assert.equal(typeof VIEWER_CSS, 'string')
  assert.ok(VIEWER_CSS.length > 500)
  for (const token of ['--osa-', 'data-osa-theme="dark"', 'prefers-color-scheme: dark', '.dark',
    'data-theme="dark"', 'prefers-reduced-motion', 'forced-colors']) {
    assert.ok(VIEWER_CSS.includes(token), `VIEWER_CSS includes ${token}`)
  }
  assert.ok(!/https?:\/\//i.test(VIEWER_CSS), 'no remote URLs in VIEWER_CSS')
})

test('viewer: internal/viewer-ui.js avoids unsafe HTML sinks and absolute paths', () => {
  const src = readFileSync(new URL('../internal/viewer-ui.js', import.meta.url), 'utf8')
  for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
    assert.ok(!src.includes(bad), `internal/viewer-ui.js avoids ${bad}`)
  }
  assert.ok(!/\/Users\/|\/home\/|[A-Z]:\\\\|file:\/\//.test(src))
})

test('computeReviewState: exact matches, partial coverage, unread page reasons and immutability', async () => {
  const extraction = await extractPdf(makeDoc([
    {text: `${Q1}\n${Q2}`},
    {text: ''}, // noText, view present -> canOcr: true
    {throw: true}, // error, no view -> canOcr: false
    {malformed: true}, // malformedText, view present -> canOcr: true
    {text: 'Has lost font', incomplete: true}, // incompleteText -> canOcr: true
    {text: 'Skipped by maxPages'},
  ]), {maxPages: 5})
  const input = deepFreeze({
    extraction,
    document: identity,
    quotes: [
      {id: 'q1', ref: a1, label: 'Salinity reading'},
      {id: 'q2', ref: a2},
      {id: 'q3', ref: a3},
    ],
  })
  const state = computeReviewState(input)
  assert.ok(Object.isFrozen(state))
  assert.deepEqual(state.document, identity)
  assert.equal(state.extractionId, extraction.extractionId)
  assert.equal(state.pageCount, 6)
  assert.equal(state.coverage, 'partial')
  assert.deepEqual(state.unreadPages, [
    {page: 2, reason: 'noText', canOcr: true},
    {page: 3, reason: 'error', canOcr: false},
    {page: 4, reason: 'malformedText', canOcr: true},
    {page: 5, reason: 'incompleteText', canOcr: true},
    {page: 6, reason: 'limit', canOcr: false},
  ])
  assert.equal(state.items.length, 3)
  assert.equal(state.items[0].label, 'Salinity reading')
  assert.equal(state.items[0].status, 'needsChoice')
  assert.equal(state.items[0].matches.length, 1)
  assert.equal(state.items[0].matches[0].kind, 'exact')
  assert.equal(state.items[0].matches[0].candidate.quote, Q1)
  assert.equal(state.items[1].label, Q2)
  assert.equal(state.items[1].status, 'needsChoice')
  assert.equal(state.items[2].status, 'needsExtraction')
  assert.deepEqual(state.items[2].matches, [])
})

test('computeReviewState: same-revision listing and page over maxCharsPerPage has canOcr false', async () => {
  const extraction = await extractPdf(makeDoc([{text: Q1}, {text: 'a'.repeat(50)}]), {maxCharsPerPage: 30})
  const sameRev = {...identity, version: '1'}
  const state = computeReviewState({extraction, document: sameRev, quotes: [{id: 'q1', ref: a1}]})
  assert.deepEqual(state.unreadPages, [{page: 2, reason: 'limit', canOcr: false}])
  assert.equal(state.items[0].status, 'needsChoice')
  assert.equal(state.items[0].matches.length, 1)
})

test('computeReviewState: uncertainOcr vs complete OCR and missing vs needsExtraction', async () => {
  const partial = await sampleExtraction()
  const uncertain = applyOcrResults(partial, [ocrPage2(`Other text`, 0.85, ['blurry'])])
  const s1 = computeReviewState({extraction: uncertain, document: identity, quotes: [{id: 'q3', ref: a3}]})
  assert.equal(s1.coverage, 'partial')
  assert.deepEqual(s1.unreadPages, [{page: 2, reason: 'uncertainOcr', canOcr: true}])
  assert.equal(s1.items[0].status, 'needsExtraction')

  const complete = applyOcrResults(partial, [ocrPage2(`Other text`, 1, [])])
  const s2 = computeReviewState({extraction: complete, document: identity, quotes: [{id: 'q3', ref: a3}]})
  assert.equal(s2.coverage, 'complete')
  assert.deepEqual(s2.unreadPages, [])
  assert.equal(s2.items[0].status, 'missing')
})

test('computeReviewState: confirmation stays valid then reopens on OCR duplicate; rejection reopens on version or extraction change', async () => {
  const partial = await sampleExtraction()
  const review = relocatePdf(a1, partial, identity, {includeSameRevision: true, includeContext: true})
  const confirmed = confirmPdfRelocation(a1, partial, identity, review.candidates[0], {humanSelected: true})
  assert.equal(confirmed.status, 'confirmed')
  const decisions = [
    {quoteId: 'q1', type: 'confirmed', decision: confirmed},
    {quoteId: 'q2', type: 'rejected', version: identity.version, extractionId: partial.extractionId},
  ]
  const s1 = computeReviewState({extraction: partial, document: identity, quotes: [{id: 'q1', ref: a1}, {id: 'q2', ref: a2}], decisions})
  assert.equal(s1.items[0].status, 'confirmed')
  assert.equal(s1.items[1].status, 'rejected')

  const afterOcr = applyOcrResults(partial, [ocrPage2(`Log\n${Q1}`, 1, [])])
  const s2 = computeReviewState({extraction: afterOcr, document: identity, quotes: [{id: 'q1', ref: a1}, {id: 'q2', ref: a2}], decisions})
  assert.equal(s2.items[0].status, 'reopened')
  assert.ok(s2.items[0].reasons.includes('duplicateQuoteRevealed'))
  assert.equal(s2.items[0].matches.length, 2)
  assert.equal(s2.items[1].status, 'reopened')
  assert.deepEqual(s2.items[1].reasons, ['extractionChanged'])

  const s3 = computeReviewState({extraction: partial, document: {...identity, version: '3'}, quotes: [{id: 'q2', ref: a2}], decisions})
  assert.equal(s3.items[0].status, 'reopened')
  assert.deepEqual(s3.items[0].reasons, ['sourceRevisionChanged'])
})

test('computeReviewStateWith: exact first, reflow deduplication, multi-segment span, and fail-closed revalidation', async () => {
  const extraction = await extractPdf(makeDoc([{text: `A ${Q1} B`}, {text: `Salinity held\nat 32 ppt.`}]))
  const exact = relocatePdf(a1, extraction, identity, {includeSameRevision: true, includeContext: true}).candidates[0]
  const seenOrigins = []
  const fakeReflow = {
    relocatePdfReflow(ref, ext, id, opts) {
      seenOrigins.push(opts?.originExtraction)
      if ('segments' in ref) {
        return {
          status: 'suggested', scope: id.scope, id: id.id, version: id.version,
          from: {version: ref.version, segments: ref.segments},
          suggestions: [{
            suggestionId: 'span-1', scope: id.scope, id: id.id, version: id.version,
            from: {version: ref.version, segments: ref.segments},
            segments: [{page: 1, start: 0, end: 5, quote: 'Alpha'}, {page: 2, start: 0, end: 5, quote: 'gamma'}],
            transforms: ['page-break'], skipped: [], contextAgreement: 'not-checked',
            extractionId: ext.extractionId, pageCount: 2, coverage: 'complete',
            missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
          }],
          truncated: false, extractionId: ext.extractionId, pageCount: 2, coverage: 'complete',
          missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
        }
      }
      return {
        status: 'suggested', scope: id.scope, id: id.id, version: id.version,
        from: {version: ref.version, segments: [{page: ref.page, start: ref.start, end: ref.end, quote: ref.quote}]},
        suggestions: [
          // Duplicate of exact match -> must be deduplicated!
          {
            suggestionId: 'dup-exact', scope: id.scope, id: id.id, version: id.version,
            from: {version: ref.version, segments: [{page: ref.page, start: ref.start, end: ref.end, quote: ref.quote}]},
            segments: [{page: exact.page, start: exact.start, end: exact.end, quote: Q1}],
            transforms: [], skipped: [], contextAgreement: 'both',
            extractionId: ext.extractionId, pageCount: 2, coverage: 'complete',
            missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
          },
          // Genuine reflow suggestion on page 2 -> kept!
          {
            suggestionId: 'reflow-2', scope: id.scope, id: id.id, version: id.version,
            from: {version: ref.version, segments: [{page: ref.page, start: ref.start, end: ref.end, quote: ref.quote}]},
            segments: [{page: 2, start: 0, end: Q_REFLOW.length, quote: Q_REFLOW}],
            transforms: ['line-break'], skipped: [], contextAgreement: 'prefix',
            prefix: '', suffix: '', prefixTruncated: false, suffixTruncated: false,
            extractionId: ext.extractionId, pageCount: 2, coverage: 'complete',
            missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
          },
        ],
        truncated: false, extractionId: ext.extractionId, pageCount: 2, coverage: 'complete',
        missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
      }
    },
    revalidatePdfReflow(decision) {
      return decision.decisionId === 'good'
        ? {status: 'valid', decision, extractionId: extraction.extractionId, pageCount: 2, coverage: 'complete',
          missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false}
        : {status: 'reopenReview', reasons: ['extractionChanged']}
    },
  }
  const reflowDec = {
    status: 'confirmed', method: 'reflow', decisionId: 'good',
    scope: identity.scope, id: identity.id, version: identity.version,
    from: {version: '1', segments: [{page: 1, start: 0, end: Q1.length, quote: Q1}]},
    transforms: ['line-break'], skipped: [], segments: [],
    extractionId: extraction.extractionId, pageCount: 2, coverage: 'complete',
    missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
  }
  const state = computeReviewStateWith({
    extraction, document: identity,
    quotes: [
      {id: 'q1', ref: a1, originExtraction: extraction},
      {id: 'qs', ref: spanRef, label: 'Cross-page'},
    ],
    decisions: [{quoteId: 'q1', type: 'confirmed', decision: reflowDec}],
  }, fakeReflow)
  assert.equal(seenOrigins[0], extraction)
  assert.deepEqual(state.items[0].matches.map(m => m.kind), ['exact', 'reflow'])
  assert.equal(state.items[0].matches[1].key, 'reflow:reflow-2')
  assert.equal(state.items[0].status, 'confirmed')
  assert.equal(state.items[1].matches.length, 1)
  assert.equal(state.items[1].matches[0].ranges.length, 2)

  // Without revalidatePdfReflow, a reflow confirmation fails closed as reopened.
  const closed = computeReviewState({
    extraction, document: identity, quotes: [{id: 'q1', ref: a1}],
    decisions: [{quoteId: 'q1', type: 'confirmed', decision: reflowDec}],
  })
  assert.equal(closed.items[0].status, 'reopened')
  assert.deepEqual(closed.items[0].reasons, ['staleCandidate'])
})

test('computeReviewState: rejects malformed inputs with fixed non-leaking messages', async () => {
  const extraction = await sampleExtraction()
  throwsClean(() => computeReviewState(null), 'invalid options')
  throwsClean(() => computeReviewState({extraction, document: identity, quotes: [], bogus: 1}), 'invalid options')
  throwsClean(() => computeReviewState({extraction: {...extraction, extractionId: 'text-v1:tampered'}, document: identity, quotes: []}), 'invalid extraction')
  throwsClean(() => computeReviewState({extraction, document: identity, quotes: [{id: 'dup', ref: a1}, {id: 'dup', ref: a2}]}), 'invalid quotes', ['dup', Q1])
  // eslint-disable-next-line no-sparse-arrays
  throwsClean(() => computeReviewState({extraction, document: identity, quotes: [,]}), 'invalid quotes')
  throwsClean(() => computeReviewState({extraction, document: identity, quotes: [], maxCandidates: 0}), 'invalid options')
  throwsClean(() => computeReviewState({extraction, document: identity, quotes: [], maxCandidates: 1001}), 'invalid options')
  throwsClean(() => computeReviewState({extraction, document: identity, quotes: [], decisions: [{quoteId: 'x', type: 'rejected', version: '2', extractionId: extraction.extractionId}, {quoteId: 'x', type: 'rejected', version: '2', extractionId: extraction.extractionId}]}), 'invalid decisions')
})

test('createReviewViewer: handle shape, styles refcounting, no preselection, uncontrolled and controlled flows, OCR and shortcuts', async () => {
  const extraction = await sampleExtraction()
  const {doc, FakeEvent} = createFakeDom()
  const container = doc.createElement('div')
  doc.body.append(container)

  throwsClean(() => createReviewViewer(null, {extraction, document: identity, quotes: []}), 'invalid container')

  const confirmedEvents = []
  const rejectedEvents = []
  const reopenedEvents = []
  let ocrCalls = 0
  let failNextOcr = true

  const handle = createReviewViewer(container, {
    extraction, document: identity,
    quotes: [{id: 'q1', ref: a1}, {id: 'q2', ref: a2}, {id: 'q3', ref: a3}],
    onConfirm: d => confirmedEvents.push(d),
    onReject: d => rejectedEvents.push(d),
    onReopen: id => reopenedEvents.push(id),
    async onRequestOcr(pages) {
      ocrCalls++
      assert.deepEqual(pages, [2])
      if (failNextOcr) { failNextOcr = false; throw new Error('offline') }
      return applyOcrResults(extraction, [ocrPage2(`Log\n${Q1}`, 1, [])])
    },
  })
  await handle.ready

  assert.deepEqual(Object.keys(handle).sort(), ['destroy', 'focusQuote', 'getState', 'ready', 'update'])
  assert.equal('confirm' in handle, false)
  assert.equal(doc.head.querySelectorAll('style').length, 1)

  // Nothing preselected; clicking Confirm does nothing.
  const confirmBtn = container.querySelector('.osa-btn-confirm')
  const firstRadio = container.querySelector('.osa-match-radio')
  assert.equal(firstRadio.checked, false)
  assert.equal(confirmBtn.getAttribute('aria-disabled'), 'true')
  confirmBtn.click()
  assert.equal(confirmedEvents.length, 0)
  assert.equal(handle.getState().items[0].status, 'needsChoice')

  // Select candidate radio and confirm.
  firstRadio.checked = true
  firstRadio.dispatchEvent(new FakeEvent('change', {bubbles: true}))
  assert.equal(confirmBtn.getAttribute('aria-disabled'), 'false')
  confirmBtn.click()
  assert.equal(confirmedEvents.length, 1)
  assert.equal(confirmedEvents[0].decision.status, 'confirmed')
  assert.equal(handle.getState().items[0].status, 'confirmed')

  // Trigger OCR: first fails (shows retry), second succeeds and reopens q1!
  const ocrBtn = container.querySelector('.osa-ocr-btn')
  ocrBtn.click()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(ocrCalls, 1)
  assert.equal(container.querySelector('.osa-banner-error').hidden, false)
  assert.equal(handle.getState().items[0].status, 'confirmed')

  ocrBtn.click()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(ocrCalls, 2)
  assert.equal(handle.getState().coverage, 'complete')
  assert.equal(handle.getState().items[0].status, 'reopened')
  assert.equal(handle.getState().items[0].matches.length, 2)

  // Reject and reopen.
  container.querySelector('.osa-btn-reject').click()
  assert.equal(rejectedEvents.length, 1)
  assert.equal(handle.getState().items[0].status, 'rejected')
  container.querySelector('.osa-btn-reopen').click()
  assert.deepEqual(reopenedEvents, ['q1'])
  assert.equal(handle.getState().items[0].status, 'needsChoice')

  // Theme toggle flips light/dark and update({theme}) resets it.
  const root = container.querySelector('.osa-viewer')
  assert.equal(root.getAttribute('data-osa-theme'), 'auto')
  container.querySelector('.osa-theme-toggle').click()
  assert.equal(root.getAttribute('data-osa-theme'), 'dark')
  container.querySelector('.osa-theme-toggle').click()
  assert.equal(root.getAttribute('data-osa-theme'), 'light')
  handle.update({theme: 'dark'})
  assert.equal(root.getAttribute('data-osa-theme'), 'dark')

  // Scoped keyboard shortcuts work inside viewer, ignored inside text inputs.
  root.dispatchEvent(new FakeEvent('keydown', {key: 'j', bubbles: true}))
  assert.equal(container.querySelectorAll('.osa-quote-btn')[1].getAttribute('aria-pressed'), 'true')
  root.dispatchEvent(new FakeEvent('keydown', {key: 'k', bubbles: true}))
  assert.equal(container.querySelectorAll('.osa-quote-btn')[0].getAttribute('aria-pressed'), 'true')
  const textInput = doc.createElement('input')
  textInput.type = 'text'
  root.append(textInput)
  textInput.dispatchEvent(new FakeEvent('keydown', {key: 'j', bubbles: true}))
  assert.equal(container.querySelectorAll('.osa-quote-btn')[0].getAttribute('aria-pressed'), 'true')
  textInput.remove()

  // `c` only focuses Confirm, never calls confirm!
  const beforeConfirms = confirmedEvents.length
  root.dispatchEvent(new FakeEvent('keydown', {key: 'c', bubbles: true}))
  assert.equal(doc.activeElement, confirmBtn)
  assert.equal(confirmedEvents.length, beforeConfirms)

  // focusQuote switches quote and ignores unknown IDs.
  handle.focusQuote('q3')
  assert.equal(container.querySelectorAll('.osa-quote-btn')[2].getAttribute('aria-pressed'), 'true')
  handle.focusQuote('does-not-exist')
  assert.equal(container.querySelectorAll('.osa-quote-btn')[2].getAttribute('aria-pressed'), 'true')

  // Controlled mode: decisions prop prevents local mutation.
  const c2 = doc.createElement('div')
  doc.body.append(c2)
  const controlledConfirms = []
  const h2 = createReviewViewer(c2, {
    extraction, document: identity, quotes: [{id: 'q1', ref: a1}],
    decisions: [], styles: false,
    onConfirm: d => controlledConfirms.push(d),
  })
  await h2.ready
  assert.equal(doc.head.querySelectorAll('style').length, 1, 'styles:false did not add another style')
  const r2 = c2.querySelector('.osa-match-radio')
  r2.checked = true
  r2.dispatchEvent(new FakeEvent('change', {bubbles: true}))
  c2.querySelector('.osa-btn-confirm').click()
  assert.equal(controlledConfirms.length, 1)
  assert.equal(h2.getState().items[0].status, 'needsChoice', 'controlled viewer does not mutate internal state')
  h2.update({decisions: controlledConfirms})
  assert.equal(h2.getState().items[0].status, 'confirmed')

  handle.destroy()
  h2.destroy()
  assert.equal(doc.head.querySelectorAll('style').length, 0, 'style cleaned up on last destroy')
  assert.equal(container.children.length, 0)
})

test('createReviewViewer: async pdf + pdfjs destroys owned task, never destroys caller pdfDocument', async () => {
  const {doc} = createFakeDom()
  const c1 = doc.createElement('div')
  let destroyed = 0
  const fakePdfDoc = makeDoc([{text: Q1}])
  const pdfjs = {
    getDocument({data}) {
      assert.ok(data instanceof Uint8Array)
      return {promise: Promise.resolve(fakePdfDoc), async destroy() { destroyed++ }}
    },
  }
  const h1 = createReviewViewer(c1, {pdf: new Uint8Array([37, 80, 68, 70]), pdfjs, document: identity, quotes: [{id: 'q1', ref: a1}]})
  await h1.ready
  assert.equal(h1.getState().items[0].matches.length, 1)
  h1.destroy()
  await new Promise(r => setTimeout(r, 10))
  assert.equal(destroyed, 1)

  const c2 = doc.createElement('div')
  const h2 = createReviewViewer(c2, {pdfDocument: fakePdfDoc, document: identity, quotes: [{id: 'q1', ref: a1}]})
  await h2.ready
  h2.destroy()
  assert.equal(destroyed, 1)
})

test('createReviewViewerWith: reflow confirm button calls confirmPdfReflow with humanSelected: true', async () => {
  const extraction = await extractPdf(makeDoc([{text: Q_REFLOW}]))
  const {doc, FakeEvent} = createFakeDom()
  const container = doc.createElement('div')
  let gotAction = null
  const confirmed = []
  const suggestion = {
    suggestionId: 'rf-1', scope: identity.scope, id: identity.id, version: identity.version,
    from: {version: '1', segments: [{page: 1, start: 0, end: Q1.length, quote: Q1}]},
    segments: [{page: 1, start: 0, end: Q_REFLOW.length, quote: Q_REFLOW}],
    transforms: ['line-break'], skipped: [], contextAgreement: 'both',
    prefix: '', suffix: '', prefixTruncated: false, suffixTruncated: false,
    extractionId: extraction.extractionId, pageCount: 1, coverage: 'complete',
    missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
  }
  const decision = {
    status: 'confirmed', method: 'reflow', decisionId: 'dec-1',
    scope: identity.scope, id: identity.id, version: identity.version,
    from: suggestion.from, transforms: ['line-break'], skipped: [], segments: [],
    extractionId: extraction.extractionId, pageCount: 1, coverage: 'complete',
    missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
  }
  const hooks = {
    relocatePdfReflow: () => ({
      status: 'suggested', scope: identity.scope, id: identity.id, version: identity.version,
      from: suggestion.from, suggestions: [suggestion], truncated: false,
      extractionId: extraction.extractionId, pageCount: 1, coverage: 'complete',
      missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
    }),
    confirmPdfReflow: (_ref, _ext, _id, _choice, action) => { gotAction = action; return decision },
    revalidatePdfReflow: () => ({
      status: 'valid', decision, extractionId: extraction.extractionId, pageCount: 1, coverage: 'complete',
      missingPages: [], uncertainPages: [], uniquenessProven: false, multipleMatches: false,
    }),
  }
  const h = createReviewViewerWith(container, {
    extraction, document: identity, quotes: [{id: 'q1', ref: a1}],
    onConfirm: d => confirmed.push(d),
  }, hooks)
  await h.ready
  assert.match(container.querySelector('.osa-match-card').textContent, /Reflow suggestion/)
  const radio = container.querySelector('.osa-match-radio')
  radio.checked = true
  radio.dispatchEvent(new FakeEvent('change', {bubbles: true}))
  container.querySelector('.osa-btn-confirm').click()
  assert.deepEqual(gotAction, {humanSelected: true})
  assert.equal(confirmed.length, 1)
  assert.equal(h.getState().items[0].status, 'confirmed')
  h.destroy()
})

test('demo/dropin: concise app.js, no inline styles, no local paths', () => {
  const html = readFileSync(new URL('../demo/dropin/index.html', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../demo/dropin/app.js', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../demo/dropin/dropin.css', import.meta.url), 'utf8')
  assert.ok(!/<style[\s>]/i.test(html), 'no inline <style> in demo/dropin/index.html')
  assert.ok(app.trim().split('\n').length <= 40, 'demo/dropin/app.js stays concise')
  for (const text of [html, app, css]) {
    assert.ok(!/\/Users\/|\/home\/|[A-Z]:\\\\|file:\/\//.test(text))
  }
})

test('viewer + real PDF reflow: live relocatePdfReflow, human confirmation and revalidatePdfReflow work end to end', async () => {
  const extraction = await extractPdf(makeDoc([
    {text: 'Coastal notes.\nMeasured baro-\n'},
    {text: 'metric pressure on Tuesday.\n'},
  ]))
  const quote = 'Measured barometric pressure on Tuesday.'
  const v1 = {scope: identity.scope, id: identity.id, version: '1', pages: [`Coastal notes. ${quote}`]}
  const ref = anchor(v1, {page: 1, start: 15, end: 15 + quote.length})
  const state = computeReviewState({extraction, document: identity, quotes: [{id: 'q-reflow', ref}]})
  assert.equal(state.items[0].status, 'needsChoice')
  assert.equal(state.items[0].matches.length, 1)
  assert.equal(state.items[0].matches[0].kind, 'reflow')
  assert.equal(state.items[0].matches[0].ranges.length, 2)
  assert.equal(state.items[0].matches[0].suggestion.uniquenessProven, false)

  const {doc, FakeEvent} = createFakeDom()
  const container = doc.createElement('div')
  const confirmed = []
  const h = createReviewViewer(container, {
    extraction,
    document: identity,
    quotes: [{id: 'q-reflow', ref}],
    onConfirm: decision => confirmed.push(decision),
  })
  await h.ready
  assert.match(container.querySelector('.osa-match-card').textContent, /Reflow suggestion/)
  const radio = container.querySelector('.osa-match-radio')
  radio.checked = true
  radio.dispatchEvent(new FakeEvent('change', {bubbles: true}))
  container.querySelector('.osa-btn-confirm').click()
  assert.equal(confirmed.length, 1)
  assert.equal(confirmed[0].decision.method, 'reflow')
  assert.equal(confirmed[0].decision.uniquenessProven, false)
  assert.equal(h.getState().items[0].status, 'confirmed')

  // Revalidating via update() keeps the decision valid on unchanged extraction and reopens on changed text.
  const changed = await extractPdf(makeDoc([
    {text: 'Coastal notes.\nMeasured hydro-\n'},
    {text: 'metric pressure on Tuesday.\n'},
  ]))
  h.update({extraction: changed, decisions: confirmed})
  await h.ready
  assert.equal(h.getState().items[0].status, 'reopened')
  h.destroy()
})
