// SA-06 optional PDF.js geometry adapter (entry point "open-source-anchor/pdf").
// pdfjs-dist (Apache-2.0) is an optional peer dependency. This module never imports it statically: extractPdf()
// works with any object shaped like a PDF.js PDFDocumentProxy, and loadPdfJs()/extractPdfBytes() import it on demand.
//
// Coordinate spaces:
//   pdf         PDF user space in unscaled units, origin bottom-left, before /Rotate (the physical page). Same for every rotation.
//   normalized  fractions of the displayed page after the crop and /Rotate, origin top-left, x right, y down.
// The visible page is PDF.js `view`: the CropBox clipped to the MediaBox (ISO 32000-1, 14.11.2).
import {readAnnotations} from './internal/annotations.js'
import {alignMerged, alignRuns, fractions, inRange, inferredSpaces, readGeometry, readOperators, readQuad} from './internal/glyphs.js'
import {relocate, resolve} from './index.js'
import {DEFAULTS as LISTING, OPTIONS as LISTING_RULES, confirmOccurrence, listOccurrences} from './relocation.js'
import {OWNER, candidateId, decisionId, fingerprint, pageLength, readCandidate, readDecision, readDecisionAnchor, seal} from './internal/coverage.js'
import {
  REFLOW_DEFAULTS, REFLOW_RULES, acceptReflow, choiceMatches, countCopies, listReflow, readHint, readReflowChoice, readReflowRef, reflowId, snapshot, stable,
} from './internal/reflow.js'
export {serializePdfAnchor, deserializePdfAnchor} from './internal/coverage.js'
import {
  codePointLength, denseCopy, fail, findOccurrences, hasStraySign, intWithin, isObject, isRecord, isSafeInteger, isScore, isText, isUnreadable,
  isWellFormedString, keysWithin, ownFields, readAnchor, readOptions, readSource,
} from './internal/text.js'

const isBoolean = value => typeof value === 'boolean'
const EVIDENCE = Object.freeze(['off', 'report', 'strict'])
const LIMITS = Object.freeze({glyphMetrics: isBoolean, mergedRuns: isBoolean, annotationText: isBoolean, evidence: v => EVIDENCE.includes(v),
  maxPages: intWithin(1, 100000), maxCharsPerPage: intWithin(1, 10_000_000)})
const DEFAULT_LIMITS = Object.freeze({glyphMetrics: true, mergedRuns: false, annotationText: false, evidence: 'off', maxPages: 1000, maxCharsPerPage: 1_000_000})
const REVIEW_RULES = Object.freeze({...LISTING_RULES, includeSameRevision: isBoolean, layoutCopies: isBoolean})
const REVIEW_DEFAULTS = Object.freeze({...LISTING, includeSameRevision: false, layoutCopies: false})
const MAX_DOCUMENT_PAGES = 100000
const ROTATIONS = Object.freeze([0, 90, 180, 270])
const STATUSES = Object.freeze(['extracted', 'needsExtraction'])
const REASONS = Object.freeze(['noText', 'limit', 'malformedText', 'error'])
const DIRECTIONS = Object.freeze(['ltr', 'rtl', 'ttb'])
const DEFAULT_ASCENT = 0.8
const DEFAULT_DESCENT = -0.2
/** With `evidence: 'strict'`, a page with pictures on this part of it or more does not count as completely read. */
const STRICT_IMAGE_AREA = 0.25
const IDENTITY_KEYS = new Set(['scope', 'id', 'version'])

const finite = Number.isFinite
/** Round to `places` decimals. Past 2^53 a double has no fraction left, so the value is returned as is (no overflow). */
const round = (value, places) => {
  const scale = 10 ** places
  const r = Math.abs(value * scale) < 2 ** 53 ? Math.round(value * scale) / scale : value
  return Object.is(r, -0) ? 0 : r
}

/** Import the PDF.js legacy (Node-compatible) build. Throws 'pdfjs-dist is not installed' when it is absent. */
export async function loadPdfJs() {
  try {
    return await import('pdfjs-dist/legacy/build/pdf.mjs')
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND' || error?.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED')
      fail('pdfjs-dist is not installed')
    fail('pdfjs-dist failed to load')
  }
}

/** One message for every file that cannot be read. The code says only whether PDF.js asked for a password. */
function refuse(error) {
  let locked = false
  try { locked = isObject(error) && error.name === 'PasswordException' } catch {} // an error that cannot be read is not forwarded either
  throw Object.assign(new Error('invalid PDF'), {code: locked ? 'passwordRequired' : 'invalidPdf'})
}

/**
 * Open PDF bytes with PDF.js, extract every page, then release PDF.js resources. The caller's bytes are copied.
 * Accepts any Uint8Array, including a Node.js Buffer (what fs.readFile returns).
 */
export async function extractPdfBytes(data, options) {
  if (!(data instanceof Uint8Array) || data.byteLength === 0) fail('invalid PDF data')
  const limits = readOptions(options, LIMITS, DEFAULT_LIMITS) // reject bad options before loading anything
  // PDF.js may transfer (detach) the buffer it receives and refuses Buffer subclasses, so it always gets a private
  // plain Uint8Array holding exactly the caller's view (Buffer#slice would share memory and stay a Buffer).
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  const pdfjs = await loadPdfJs()
  let task
  let document
  try {
    task = pdfjs.getDocument({data: copy, isEvalSupported: false, disableFontFace: true, useSystemFonts: false,
      verbosity: 0})
    document = await task.promise
  } catch (error) {
    await release(task)
    refuse(error) // malformed, encrypted or unsupported, thrown or rejected; PDF.js details are not forwarded
  }
  try {
    // A document PDF.js opens with no pages is a malformed PDF here, not a malformed PDFDocumentProxy.
    if (!isObject(document) || !isSafeInteger(document.numPages) || document.numPages < 1) refuse()
    return await extractPdf(document, limits)
  } finally {
    await release(task)
  }
}

/** Destroy a PDF.js loading task. A cleanup failure is not the caller's problem and its message is not forwarded. */
async function release(task) {
  try {
    await task?.destroy()
  } catch {
    // ignored on purpose: the extraction result (or the fixed error) is already decided
  }
}

function normalizeRotation(rotate) {
  if (rotate === undefined || rotate === null) return 0
  if (!isSafeInteger(rotate) || rotate % 90 !== 0) return null
  return ((rotate % 360) + 360) % 360
}

function readView(view) {
  const list = denseCopy(view, 4)
  if (!list?.every(inRange)) return null
  const [x1, y1, x2, y2] = list
  const box = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)].map(v => round(v, 4))
  return box[2] > box[0] && box[3] > box[1] ? box : null
}

/**
 * Snapshot of the fields the adapter reads from one PDF.js text item, its font metrics resolved from `styles`.
 * Marked-content markers (no `str`) give null.
 */
function readItem(item, styles) {
  if (!isObject(item)) return null
  const {str, dir, hasEOL, transform, width, height, fontName, advances} = item
  if (typeof str !== 'string') return null
  const style = isRecord(styles) && typeof fontName === 'string' && Object.hasOwn(styles, fontName) ? styles[fontName] : undefined
  const {ascent, descent} = isObject(style) ? style : {}
  return {str, dir, hasEOL, advances: Array.isArray(advances) ? denseCopy(advances) ?? [] : null,
    transform: denseCopy(transform) ?? [], width, height, ascent, descent}
}

/**
 * Text-direction quad [blX, blY, brX, brY, trX, trY, tlX, tlY] of one read text item, in PDF user space, or null
 * when the item's numbers are not finite or the quad would leave the PDF number range.
 */
function quadOf({transform: t, width: w, height: h, ascent: rise, descent: fall, dir: direction}) {
  if (t.length !== 6 || !t.every(finite)) return null
  const [a, b, c, d, e, f] = t
  const advance = Math.hypot(a, b)
  const upLength = Math.hypot(c, d)
  let dir = advance > 0 ? [a / advance, b / advance] : [1, 0]
  let up = upLength > 0 ? [c / upLength, d / upLength] : [0, 1]
  if (direction === 'ttb') {
    ;[dir, up] = [[-up[0], -up[1]], dir]
    ;[w, h] = [h, w]
  }
  const width = finite(w) && w > 0 ? w : 0
  const height = finite(h) && h > 0 ? h : upLength
  const ascent = finite(rise) && rise > 0 ? rise : DEFAULT_ASCENT
  const descent = finite(fall) && fall <= 0 ? fall : DEFAULT_DESCENT
  // Across the line: font descent and ascent from the baseline. A vertical run has no baseline: its origin is the middle
  // of the column (ISO 32000-1, 9.7.4.3), so the box is one em wide around it.
  const [low, high] = direction === 'ttb' ? [-0.5, 0.5] : [descent, ascent]
  const bottom = [e + up[0] * low * height, f + up[1] * low * height]
  const top = [e + up[0] * high * height, f + up[1] * high * height]
  const run = [dir[0] * width, dir[1] * width]
  const quad = [bottom[0], bottom[1], bottom[0] + run[0], bottom[1] + run[1], top[0] + run[0], top[1] + run[1], top[0],
    top[1]].map(v => round(v, 4))
  return quad.every(inRange) ? quad : null
}

const gap = (page, label, reason, geometry = {rotation: null, view: null, size: null}) =>
  ({page, label, ...geometry, status: 'needsExtraction', reason, text: '', spans: []})

async function extractPage(getPage, page, label, {maxCharsPerPage: maxChars, glyphMetrics, mergedRuns, annotationText, evidence}, layers) {
  let pdfPage
  let geometry
  let list, count
  let styles
  try { // PDF.js-shaped data is read only inside try blocks, so anything it throws becomes an 'error' gap
    pdfPage = await getPage(page)
    const rotation = normalizeRotation(pdfPage?.rotate)
    const view = readView(pdfPage?.view)
    if (rotation === null || view === null) return gap(page, label, 'error')
    const userUnit = pdfPage.userUnit ?? 1
    if (!finite(userUnit) || userUnit <= 0 || userUnit > 75000) return gap(page, label, 'error')
    const [w, h] = [round((view[2] - view[0]) * userUnit, 4), round((view[3] - view[1]) * userUnit, 4)]
    geometry = {rotation, view, userUnit, size: rotation % 180 ? {width: h, height: w} : {width: w, height: h}}
    const content = await pdfPage.getTextContent({includeMarkedContent: false, disableNormalization: true})
    const {items, styles: fonts} = isObject(content) ? content : {}
    list = items
    count = Array.isArray(list) ? list.length : undefined
    if (!isSafeInteger(count) || count < 0) return gap(page, label, 'error', geometry)
    styles = fonts
  } catch {
    return gap(page, label, 'error', geometry)
  }
  let text = ''
  let length = 0
  const spans = []
  const items = []
  // Read each item before the next getter can reuse it. Stop at the character limit.
  for (let i = 0; i < count; i++) {
    let item
    try {
      if (!Object.hasOwn(list, i)) return gap(page, label, 'error', geometry)
      item = readItem(list[i], styles)
    } catch {
      return gap(page, label, 'error', geometry)
    }
    if (!item) continue // marked-content markers carry no text
    if (!item.str.isWellFormed()) return gap(page, label, 'malformedText', geometry)
    const n = codePointLength(item.str)
    if (n > 0) {
      const quad = quadOf(item)
      if (!quad) return gap(page, label, 'error', geometry)
      items.push({...item, offset: length})
      spans.push({start: length, end: length + n, dir: DIRECTIONS.includes(item.dir) ? item.dir : 'ltr', quad})
    }
    text += item.str
    length += n
    if (item.hasEOL === true) {
      text += '\n'
      length++
    }
    if (length > maxChars) return gap(page, label, 'limit', geometry)
  }
  const report = evidence !== 'off'
  if (!text.trim()) { // scanned or blank: needs OCR, never "missing"
    const {notes} = annotationText ? await readAnnotations(pdfPage, true) : {}
    return {...gap(page, label, 'noText', geometry), ...(notes ? {annotations: notes} : {})}
  }
  // Always read: coverage must not depend on a geometry option.
  const {runs, stream, lostText, invisibleText, imageArea} = await readOperators(pdfPage, {isVisible: layers.isVisible, view: report ? geometry.view : undefined})
  let incomplete = layers.uncertain || lostText || items.some(({str}) => isUnreadable(str)) || hasStraySign(text)
  let seen, notes
  if (!incomplete || report || annotationText) {
    const {showsText, drawnStamp, notes: list} = await readAnnotations(pdfPage, annotationText)
    incomplete ||= showsText
    notes = list
    if (report) seen = {invisibleText, imageArea, drawnStamp}
  }
  if (evidence === 'strict') incomplete ||= invisibleText || imageArea >= STRICT_IMAGE_AREA || seen.drawnStamp
  const made = inferredSpaces(items, runs, stream)
  if (glyphMetrics) {
    const paired = mergedRuns ? alignMerged(items, runs, stream) : alignRuns(items, runs)
    for (const [i, span] of spans.entries()) {
      const metrics = items[i].advances ? {advances: items[i].advances} : paired[i]
      Object.assign(span, readGeometry(metrics, span.end - span.start, span.dir, span.quad))
    }
  }
  return {page, label, ...geometry, status: 'extracted', ...(incomplete ? {incompleteText: true} : {}), text, spans,
    ...(made.length ? {inferredSpaces: made} : {}), ...(seen ? {evidence: seen} : {}), ...(annotationText && notes ? {annotations: notes} : {})}
}

/**
 * What the document says about all its pages. `isVisible` answers for a layer. `uncertain`: no page counts as completely read,
 * because the file is a form that only an XFA reader can show (its pages say "please wait"), or because a check failed. A host
 * object without these methods is not checked.
 */
async function readLayers(document) {
  try {
    const {getOptionalContentConfig, getMetadata} = document
    const config = getOptionalContentConfig == null ? null : await Reflect.apply(getOptionalContentConfig, document, [])
    const isVisible = config == null ? undefined : config.isVisible
    if (config != null && typeof isVisible !== 'function') return {uncertain: true}
    const metadata = getMetadata == null ? null : await Reflect.apply(getMetadata, document, [])
    const {IsXFAPresent, IsAcroFormPresent} = metadata?.info ?? {}
    return {uncertain: IsXFAPresent === true && !IsAcroFormPresent,
      ...(isVisible ? {isVisible: group => Reflect.apply(isVisible, config, [group])} : {})}
  } catch { return {uncertain: true} } // the message is not forwarded
}

/**
 * Build a deterministic extraction map from a PDF.js PDFDocumentProxy (or any object with the same shape).
 * Pages without a usable text layer, over a limit or failing in PDF.js are listed in `needsExtraction`.
 */
export async function extractPdf(pdfDocument, options) {
  const settings = readOptions(options, LIMITS, DEFAULT_LIMITS)
  const {maxPages} = settings
  const {numPages: pageCount, getPage} = isObject(pdfDocument) ? pdfDocument : {}
  if (!isSafeInteger(pageCount) || pageCount < 1 || typeof getPage !== 'function') fail('invalid PDF document')
  if (pageCount > MAX_DOCUMENT_PAGES) fail('page limit exceeded')
  let labels = null
  try {
    const {getPageLabels} = pdfDocument
    if (typeof getPageLabels === 'function') {
      const list = denseCopy(await Reflect.apply(getPageLabels, pdfDocument, []), pageCount)
      if (list?.every(isWellFormedString)) labels = list
    }
  } catch {
    labels = null // labels are display hints only; addressing uses physical page numbers
  }
  const loadPage = page => Reflect.apply(getPage, pdfDocument, [page])
  const layers = await readLayers(pdfDocument)
  const pages = []
  for (let page = 1; page <= pageCount; page++) {
    const label = labels ? labels[page - 1] : null
    pages.push(page > maxPages ? gap(page, label, 'limit') : await extractPage(loadPage, page, label, settings, layers))
  }
  const extraction = {pageCount, truncated: pageCount > maxPages, needsExtraction: pages.filter(p => p.status !== 'extracted')
    .map(p => p.page), pages}
  return {...extraction, extractionId: fingerprint(extraction)}
}

/** Snapshot of the OCR evidence of one page, under the rules applyOcrResults() has for new evidence. */
function readOcr(ocr, text, page) {
  const {text: read, confidence, ambiguities, spans} = isRecord(ocr) ? ocr : {}
  if (read !== text || !isScore(confidence)) fail('invalid extraction')
  const flags = denseCopy(ambiguities) ?? fail('invalid extraction')
  if (!flags.every(isText)) fail('invalid extraction')
  let length
  let previous = 0
  const readings = denseCopy(spans, undefined, item => {
    length ??= pageLength(page, text)
    const {start, end, confidence: score} = isRecord(item) ? item : {}
    if (!isSafeInteger(start) || !isSafeInteger(end) || start < previous || end <= start || end > length || !isScore(score))
      fail('invalid extraction')
    previous = end
    return {start, end, confidence: score}
  }) ?? fail('invalid extraction')
  return {confidence, ambiguities: flags, spans: readings}
}

/**
 * Validate an extraction and return a snapshot of its page-level fields, each read once. Spans stay unread here: only
 * highlight() needs them, for one page. Throws 'invalid extraction'.
 */
function readExtraction(extraction) {
  if (!isRecord(extraction)) fail('invalid extraction')
  const {pageCount, truncated, pages: rawPages, needsExtraction: rawGaps} = extraction
  const listed = denseCopy(rawGaps)
  if (!isSafeInteger(pageCount) || pageCount < 1 || typeof truncated !== 'boolean' || !listed)
    fail('invalid extraction')
  const pages = denseCopy(rawPages, pageCount, (p, i) => {
    const {page, status, reason, rotation, userUnit = 1, ocr: rawOcr, view: rawView, incompleteText, inferredSpaces, text, spans} = isRecord(p) ? p : {}
    const view = status === 'extracted' ? readView(rawView) : null
    const ok = finite(userUnit) && userUnit > 0 && userUnit <= 75000 && page === i + 1 &&
      STATUSES.includes(status) && isWellFormedString(text) && Array.isArray(spans) &&
      (status === 'extracted'
        ? ROTATIONS.includes(rotation) && view !== null && text.trim().length > 0
        : REASONS.includes(reason) && text === '' && spans.length === 0)
    if (!ok || (incompleteText !== undefined && (incompleteText !== true || status !== 'extracted' || rawOcr !== undefined)))
      fail('invalid extraction')
    if (rawOcr !== undefined && status !== 'extracted') fail('invalid extraction')
    const ocr = rawOcr === undefined ? null : readOcr(rawOcr, text, p)
    return {[OWNER]: p, page, status, reason, rotation, userUnit, view, incompleteText, inferredSpaces, text, spans, ocr}
  }) ?? fail('invalid extraction')
  const gaps = pages.filter(p => p.status !== 'extracted').map(p => p.page)
  if (gaps.length !== listed.length || gaps.some((p, i) => listed[i] !== p)) fail('invalid extraction')
  return {pageCount, pages, truncated, needsExtraction: gaps}
}

/** Core Source from a read extraction and a plain {scope, id, version} identity. Throws 'invalid document'. */
function sourceOf(pages, identity) {
  const fields = ownFields(identity)
  if (!fields || !keysWithin(fields, IDENTITY_KEYS)) fail('invalid document')
  return readSource({scope: fields.scope, id: fields.id, version: fields.version, pages: pages.map(p => p.text)})
}

/** Core Source for an extraction. Pages that need extraction become '' so offsets keep their physical pages. */
export function pdfSource(extraction, identity) {
  return sourceOf(readExtraction(extraction).pages, identity)
}

/**
 * Core resolve() over an extraction that refuses to conclude from missing text: when the outcome depends on a page
 * without a text layer, the result is {status:'needsExtraction', pages}. 'ambiguous' stays ambiguous.
 */
export function resolvePdf(ref, extraction, identity) {
  if (isRecord(ref) && ('decisionId' in ref || 'coverage' in ref)) return verifyPdfAnchor(ref, extraction, identity)
  const {pages} = readExtraction(extraction)
  const gaps = pages.filter(p => p.status !== 'extracted' || uncertain(p)).map(p => p.page)
  const source = sourceOf(pages, identity)
  const at = readAnchor(ref, source)
  return resolveWithGaps(at, source, resolve(at, source), gaps)
}

function resolveWithGaps(at, source, result, gaps) {
  if (!gaps.length) return result
  if (at.version === source.version) return gaps.includes(at.page) ? {status: 'needsExtraction', pages: [at.page]} : result
  return result.status === 'ambiguous' ? result : {status: 'needsExtraction', pages: gaps}
}

function toViewport(x, y, [x1, y1, x2, y2], rotation) {
  if (rotation === 90) return [y - y1, x - x1]
  if (rotation === 180) return [x2 - x, y - y1]
  if (rotation === 270) return [y2 - y, x2 - x]
  return [x - x1, y2 - y]
}

/** Snapshot of one page's spans: ordered, inside the text, quads within the PDF number range. 'invalid extraction'. */
function readSpans(spans, length) {
  let previous = 0
  return denseCopy(spans, undefined, item => {
    const {start, end, dir, quad: rawQuad} = isRecord(item) ? item : {}
    const quad = readQuad(rawQuad)
    if (!isSafeInteger(start) || !isSafeInteger(end) || start < previous || end <= start || end > length ||
      !DIRECTIONS.includes(dir) || !quad) fail('invalid extraction')
    previous = end
    return {start, end, dir, quad, ...readGeometry(item, end - start, dir, quad)}
  }) ?? fail('invalid extraction')
}

/**
 * Highlight boxes for a code point range on one physical page. Each text item the range touches gives one box.
 * Width interpolation falls back to uniform per code point only where metrics are unavailable.
 * Every input coordinate is within the PDF number range, so every output number is finite.
 */
export function highlight(extraction, range) {
  const {pageCount, pages} = readExtraction(extraction)
  if (!isObject(range)) fail('invalid coordinates')
  const {page, start, end} = range
  if (![page, start, end].every(isSafeInteger) || page < 1 || page > pageCount || start < 0 || end <= start)
    fail('invalid coordinates')
  const map = pages[page - 1]
  if (map.status !== 'extracted') return {status: 'needsExtraction', pages: [page]}
  const length = codePointLength(map.text)
  if (end > length) fail('invalid range')
  const spans = readSpans(map.spans, length)
  const {rotation, view} = map
  const [width, height] = rotation % 180 ? [view[3] - view[1], view[2] - view[0]] : [view[2] - view[0], view[3] - view[1]]
  const boxes = []
  for (const span of spans) {
    const s = Math.max(start, span.start)
    const e = Math.min(end, span.end)
    if (s >= e) continue
    const n = span.end - span.start
    const {f0, f1, low, high, precisionReason: reason} = fractions(span, n, s - span.start, e - span.start, map.text)
    const [blx, bly, brx, bry, trx, try_, tlx, tly] = span.quad
    const lerp = (p, q, t) => p + (q - p) * t
    const point = (t, shift) => [lerp(lerp(blx, brx, t), lerp(tlx, trx, t), shift),
      lerp(lerp(bly, bry, t), lerp(tly, try_, t), shift)]
    const corners = [point(f0, low), point(f1, low), point(f1, high), point(f0, high)]
    const xs = corners.map(c => c[0])
    const ys = corners.map(c => c[1])
    const pdf = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(v => round(v, 4))
    const shown = corners.map(([x, y]) => toViewport(x, y, view, rotation))
    const vx = shown.map(c => c[0])
    const vy = shown.map(c => c[1])
    const normalized = {
      x: round(Math.min(...vx) / width, 6), y: round(Math.min(...vy) / height, 6),
      width: round((Math.max(...vx) - Math.min(...vx)) / width, 6), height: round((Math.max(...vy) - Math.min(...vy)) / height, 6),
    }
    const empty = pdf[0] === pdf[2] || pdf[1] === pdf[3] || !normalized.width || !normalized.height
    const precisionReason = reason ?? (empty ? 'no-glyph-data' : undefined)
    const inside = pdf[0] >= view[0] && pdf[1] >= view[1] && pdf[2] <= view[2] && pdf[3] <= view[3]
    const apart = pdf[2] <= view[0] || pdf[0] >= view[2] || pdf[3] <= view[1] || pdf[1] >= view[3]
    boxes.push({start: s, end: e, pdf, normalized, geometryPrecision: precisionReason ? 'uniform-fallback' : 'glyph',
      ...(precisionReason ? {precisionReason} : {}), approximated: !!precisionReason, visibility: inside ? 'visible' : apart ? 'hidden' : 'partial'})
  }
  return {status: 'highlighted', page, rotation, size: {width: round(width * map.userUnit, 4),
    height: round(height * map.userUnit, 4)}, boxes}
}

// PDF review uses the entire page inventory, never just a flattened Source or a persisted boolean.
function reviewInput(extraction, identity) {
  const map = readExtraction(extraction)
  const source = sourceOf(map.pages, identity)
  const extractionId = fingerprint(map)
  const inconsistent = extractionId !== extraction.extractionId
  return {map, source, extractionId, inconsistent}
}

/** A page whose text was read but cannot support a claim about the whole page. */
function uncertain({ocr, incompleteText}) {
  return incompleteText || ocr && (ocr.confidence !== 1 || ocr.ambiguities.length || ocr.spans.some(span => span.confidence !== 1))
}

function coverage(input, multipleMatches, found = true) {
  const {map, extractionId} = input
  // The validated map is private to the call; frozen results can share these page inventories.
  const missingPages = map.needsExtraction
  const uncertainPages = input.uncertainPages ??= map.pages.filter(uncertain).map(p => p.page)
  const complete = !map.truncated && !missingPages.length && !uncertainPages.length
  return {extractionId, pageCount: map.pageCount, coverage: complete ? 'complete' : 'partial', missingPages, uncertainPages,
    uniquenessProven: complete && found && !multipleMatches, multipleMatches}
}

function multiple(source, quote) {
  let seen = false
  for (const page of source.pages) {
    const {starts, more} = findOccurrences(page, quote, seen ? 0 : 1)
    if (more) return true
    if (starts.length) seen = true
  }
  return false
}

/**
 * List where the quote occurs, for a person to choose. Inside one revision there is nothing to list, unless the caller asks
 * for it with `includeSameRevision`: then the review has the same shape and the same rules as for another revision.
 */
export function relocatePdf(ref, extraction, identity, options) {
  const input = reviewInput(extraction, identity)
  const saved = isRecord(ref) && ('decisionId' in ref || 'coverage' in ref) ? readDecisionAnchor(ref) : null
  const at = readAnchor(saved ?? ref, input.source)
  const {includeSameRevision, layoutCopies, ...listing} = readOptions(options, REVIEW_RULES, REVIEW_DEFAULTS)
  const review = includeSameRevision ? listOccurrences(at, input.source, listing) : relocate(at, input.source, listing)
  const verified = review.status === 'verified'
  const matches = review.status === 'ambiguous' || (verified && multiple(input.source, at.quote))
  return finishReview(input, at, saved, includeSameRevision, review, matches, layoutCopies)
}

function finishReview(input, at, saved, includeSameRevision, review, matches, layoutCopies = false) {
  const verified = review.status === 'verified'
  const binding = coverage(input, matches, verified || review.candidates.length > 0)
  if (saved && !includeSameRevision && at.version === input.source.version) {
    const reasons = changes(saved, input, binding)
    if (!verified) reasons.push('staleCandidate')
    if (reasons.length) return reopen(...reasons)
  }
  if (input.inconsistent) fail('invalid extraction')
  // An unread page cannot establish that the quote is missing or that it changed.
  if ((review.status === 'missing' && binding.coverage === 'partial') ||
    (review.status === 'conflict' && (binding.missingPages.includes(at.page) || binding.uncertainPages.includes(at.page)))) review.status = 'needsExtraction'
  const candidates = review.candidates.map(c => {
    const choice = {...c, ...binding, quote: at.quote}
    return {...choice, candidateId: candidateId(choice)}
  })
  // On the review only. A candidate, and so a decision, stays exactly what was listed and says nothing about other layouts.
  return seal({...review, ...binding, candidates, ...(layoutCopies ? {layoutCopies: countCopies(at, input.source, closedPages(input), input)} : {})})
}

const samePages = (a, b) => a.length === b.length && a.every((n, i) => n === b[i])
const reopen = (...reasons) => seal({status: 'reopenReview', reasons: [...new Set(reasons)]})
function changes(previous, input, binding) {
  const {source, map} = input
  const reasons = []
  if (previous.scope !== source.scope || previous.id !== source.id) return ['wrongDocument']
  if (previous.version !== source.version) reasons.push('sourceRevisionChanged')
  if (map.truncated || map.pageCount < previous.pageCount || (input.limited ??= map.pages.some(p => p.reason === 'limit')))
    reasons.push('truncatedPages')
  if (input.inconsistent || previous.extractionId !== binding.extractionId) reasons.push('extractionChanged')
  if (previous.pageCount !== binding.pageCount || previous.coverage !== binding.coverage ||
    !samePages(previous.uncertainPages, binding.uncertainPages) ||
    !samePages(previous.missingPages, binding.missingPages)) reasons.push('coverageChanged')
  if (!previous.multipleMatches && binding.multipleMatches) reasons.push('duplicateQuoteRevealed')
  if (previous.uniquenessProven !== binding.uniquenessProven || previous.multipleMatches !== binding.multipleMatches)
    reasons.push('staleCandidate')
  return reasons
}

/**
 * Call only in response to an explicit human choice. A partial decision is local to the selected occurrence.
 * An unknown key in `action` throws 'invalid options': it is a mistake in the code, and no new choice can repair it.
 */
export function confirmPdfRelocation(ref, extraction, identity, choice, action) {
  let selection
  try { selection = ownFields(action) } catch { return reopen('staleCandidate') }
  if (selection && !keysWithin(selection, new Set(['humanSelected']))) fail('invalid options')
  if (selection?.humanSelected !== true) return reopen('humanSelectionRequired')
  try {
    const input = reviewInput(extraction, identity)
    const at = readAnchor(ref, input.source)
    const c = readCandidate(choice)
    const binding = coverage(input, multiple(input.source, at.quote))
    const reasons = changes(c, input, binding)
    if (c.quote !== at.quote || c.candidateId !== candidateId(c)) reasons.push('staleCandidate')
    if (reasons.length) return reopen(...reasons, 'staleCandidate')
    const {quote, candidateId: selected, ...core} = c
    for (const key of Object.keys(binding)) delete core[key]
    const local = confirmOccurrence(at, input.source, core, true)
    const anchor = {...local.anchor, ...binding}
    return seal({status: 'confirmed', ...binding, anchor: {...anchor, decisionId: decisionId(anchor)}})
  } catch { return reopen('staleCandidate') }
}

export function revalidatePdfConfirmation(decision, extraction, identity) {
  try {
    return verifyPdfAnchor(readDecision(decision).anchor, extraction, identity)
  } catch { return reopen('staleCandidate') }
}

export function verifyPdfAnchor(value, extraction, identity) {
  try {
    const anchor = readDecisionAnchor(value)
    const input = reviewInput(extraction, identity)
    const matches = multiple(input.source, anchor.quote)
    const verified = anchor.scope === input.source.scope && anchor.id === input.source.id &&
      resolve(anchor, input.source).status === 'verified'
    return finishVerification(anchor, input, matches, verified)
  } catch { return reopen('staleCandidate') }
}

function finishVerification(anchor, input, matches, verified) {
  const binding = coverage(input, matches)
  const reasons = changes(anchor, input, binding)
  if (!verified && !reasons.includes('wrongDocument')) reasons.push('staleCandidate')
  return reasons.length ? reopen(...reasons) : seal({status: 'valid', ...binding, anchor})
}

export const evaluateConfirmationStatus = revalidatePdfConfirmation

/** One review stream. An invalidation is sticky, even when old bytes or a version label reappear. */
export class DecisionLog {
  #entries = []
  get entries() { return Object.freeze(this.#entries.slice()) }

  record(value) {
    const decision = readDecision(value)
    if (this.#entries.some(entry => entry.decision?.anchor.decisionId === decision.anchor.decisionId))
      fail('decision already recorded')
    this.#entries.push(seal({sequence: this.#entries.length + 1, type: 'confirmed', decision}))
  }

  evaluate(extraction, identity) {
    const last = this.#entries.at(-1)
    if (!last) return reopen('humanSelectionRequired')
    if (last.type === 'invalidated') return last.result
    const result = evaluateConfirmationStatus(last.decision, extraction, identity)
    if (result.status === 'reopenReview') this.#entries.push(seal({sequence: last.sequence + 1, type: 'invalidated',
      decisionId: last.decision.anchor.decisionId, result}))
    return result
  }
}

// Reflow: the same review for text whose lines, hyphens, ligatures or pages moved. Never a proof that the text is unique.
const PDF_REFLOW_RULES = Object.freeze({...REFLOW_RULES, originExtraction: () => true, includeSameRevision: isBoolean, inferredSpaces: isBoolean})
const PDF_REFLOW_DEFAULTS = Object.freeze({...REFLOW_DEFAULTS, includeSameRevision: false, inferredSpaces: false})
const reflowCoverage = (input, multipleMatches) => ({...coverage(input, multipleMatches), uniquenessProven: false})
/** Pages that text must not be joined with: not read, read in part, or read with doubt. */
const closedPages = ({map}) => new Set(map.pages.filter(p => p.status !== 'extracted' || uncertain(p)).map(p => p.page))

/**
 * For each page, the offsets of the spaces that PDF.js made from a gap. They come from the caller, so they are checked, and only
 * a space can be one. OCR replaces the text of a page, and its old offsets with it.
 */
function madeSpaces(input) {
  return input.madeSpaces ??= input.map.pages.map(({inferredSpaces: list, ocr, text}) => {
    if (list === undefined || ocr) return new Set()
    const chars = Array.from(text)
    const offsets = denseCopy(list) ?? fail('invalid extraction')
    if (!offsets.every((at, i) => isSafeInteger(at) && at > (offsets[i - 1] ?? -1) && chars[at] === ' ')) fail('invalid extraction')
    return new Set(offsets)
  })
}

/** List where the quotation continues after a change of layout, for a person to choose. */
export function relocatePdfReflow(ref, extraction, identity, options) {
  const input = reviewInput(extraction, identity)
  const {source} = input
  const at = readReflowRef(ref, source)
  const {originExtraction, contextHint, includeSameRevision, inferredSpaces, ...limits} = readOptions(options, PDF_REFLOW_RULES, PDF_REFLOW_DEFAULTS)
  if (originExtraction !== undefined && contextHint !== undefined) fail('invalid options')
  const hint = readHint(contextHint)
  const old = originExtraction === undefined ? undefined
    : reviewInput(originExtraction, {scope: source.scope, id: source.id, version: at.version})
  if (input.inconsistent || old?.inconsistent) fail('invalid extraction')
  const {review, multiple} = listReflow(at, source, closedPages(input), limits,
    {origin: old && {source: old.source, unread: closedPages(old)}, hint, sameRevision: includeSameRevision, needMultiple: true,
      made: inferredSpaces ? madeSpaces(input) : undefined})
  const binding = reflowCoverage(input, multiple)
  // A page that was not completely read cannot establish that nothing is there.
  if (review.status === 'none' && binding.coverage === 'partial') review.status = 'needsExtraction'
  return seal({...review, ...binding, suggestions: review.suggestions.map(suggestion => {
    const fields = {...suggestion, ...binding}
    return {...fields, suggestionId: reflowId(fields)}
  })})
}

/**
 * A decision does not say whether the search used `inferredSpaces`. When it dropped a made space, its transforms say so. When
 * the option only made the list longer, the default reading gives another count, so the second reading is tried as well.
 */
function eitherReading(input, transforms, judge) {
  if (transforms.includes('inferred-space')) return judge(madeSpaces(input))
  const result = judge()
  if (result.status !== 'reopenReview' || !input.map.pages.some(page => page.inferredSpaces !== undefined)) return result
  try {
    const other = judge(madeSpaces(input))
    return other.status === 'reopenReview' ? result : other
  } catch { return result }
}

const REFLOW_BINDING_KEYS = Object.freeze(['extractionId', 'pageCount', 'coverage', 'missingPages', 'uncertainPages', 'uniquenessProven', 'multipleMatches'])

/** Call only in response to an explicit human choice. The rules are applied again to the current reading. */
export function confirmPdfReflow(ref, extraction, identity, choice, action) {
  try {
    const selection = ownFields(action)
    if (!selection || selection.humanSelected !== true || !keysWithin(selection, new Set(['humanSelected'])))
      return reopen('humanSelectionRequired')
    const input = reviewInput(extraction, identity)
    const at = readReflowRef(ref, input.source)
    const snap = snapshot(choice)
    if (!isRecord(snap) || typeof snap.suggestionId !== 'string') return reopen('staleCandidate')
    const {suggestionId, ...fields} = snap
    if (reflowId(fields) !== suggestionId || fields.uniquenessProven !== false ||
      !REFLOW_BINDING_KEYS.every(key => Object.hasOwn(fields, key))) return reopen('staleCandidate')
    const core = {...fields}
    for (const key of REFLOW_BINDING_KEYS) delete core[key]
    const parsed = readReflowChoice(core)
    if (parsed.scope !== input.source.scope || parsed.id !== input.source.id) return reopen('wrongDocument', 'staleCandidate')
    const target = {...input.source, version: parsed.version}
    return eitherReading(input, parsed.transforms, made => {
      const {multiple, confirmation} = acceptReflow(at, target, closedPages(input), parsed.segments, undefined, made)
      const binding = reflowCoverage(input, multiple)
      const reasons = changes(fields, input, binding)
      if (choiceMatches(parsed, confirmation, target)) reasons.push('staleCandidate')
      if (reasons.length) return reopen(...reasons, 'staleCandidate')
      const decision = {...confirmation, ...binding}
      return seal({...decision, decisionId: reflowId(decision)})
    })
  } catch { return reopen('staleCandidate') }
}

/** Check a stored reflow decision on every use. It never throws. */
export function revalidatePdfReflow(decision, extraction, identity) {
  try {
    const saved = snapshot(decision)
    if (!isRecord(saved) || typeof saved.decisionId !== 'string') return reopen('staleCandidate')
    const {decisionId, ...fields} = saved
    if (reflowId(fields) !== decisionId || fields.uniquenessProven !== false ||
      !REFLOW_BINDING_KEYS.every(key => Object.hasOwn(fields, key))) return reopen('staleCandidate')
    const input = reviewInput(extraction, identity)
    if (fields.scope !== input.source.scope || fields.id !== input.source.id) return reopen('wrongDocument')
    if (!isText(fields.version) || !isRecord(fields.from) || !isText(fields.from.version) ||
      !Array.isArray(fields.from.segments) || !Array.isArray(fields.segments) || !fields.segments.length ||
      !fields.segments.every(isRecord)) return reopen('staleCandidate')
    // Judge the text apart from the label, so a new version and a changed text are two reasons.
    const source = {...input.source, version: fields.version}
    const {scope, id} = source
    const {version, segments} = fields.from
    const at = readReflowRef({scope, id, version, segments: segments.map(s => {
      if (!isRecord(s)) fail('invalid anchor')
      return {...s, scope, id, version}
    })}, source)
    const core = {...fields}
    for (const key of REFLOW_BINDING_KEYS) delete core[key]
    return eitherReading(input, Array.isArray(fields.transforms) ? fields.transforms : [], made => {
      const {multiple, confirmation} = acceptReflow(at, source, closedPages(input), fields.segments, undefined, made)
      const binding = reflowCoverage(input, multiple)
      const reasons = changes(fields, input, binding)
      if (!confirmation || stable(confirmation) !== stable(core)) reasons.push('staleCandidate')
      return reasons.length ? reopen(...reasons) : seal({status: 'valid', ...binding, decision: {...confirmation, ...binding, decisionId}})
    })
  } catch { return reopen('staleCandidate') }
}

// Keep extraction, coverage and decision rules shared with the single-anchor entry points.
import {pdfChecks, reviews} from './internal/batch.js'
const batch = {rules: REVIEW_RULES, defaults: REVIEW_DEFAULTS, readExtraction, sourceOf, uncertain, reopen,
  finishReview, finishVerification, resolveWithGaps}

export function resolvePdfBatch(refs, extraction, identity) {
  return pdfChecks(refs, extraction, identity, batch, false)
}

export function relocatePdfBatch(refs, extraction, identity, options) {
  // The batch reads the options itself, once, after the first anchor. Its check of this one also keeps the value.
  let layoutCopies = false
  const rules = {...REVIEW_RULES, layoutCopies: value => isBoolean(value) && (layoutCopies = value, true)}
  return reviews(refs, reviewInput(extraction, identity), options, {...batch, rules, finishReview: (...args) => finishReview(...args, layoutCopies)})
}

export function revalidatePdfBatch(decisions, extraction, identity) {
  return pdfChecks(decisions, extraction, identity, batch, true)
}
