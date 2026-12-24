// Reference host for reviewing a quotation in a PDF. It uses the public entry points of open-source-anchor only and has
// no DOM code. Copy it and change it: identity, storage, permissions and OCR quality belong to your product.
import {confirmPdfRelocation, extractPdf, relocatePdf, revalidatePdfConfirmation} from 'open-source-anchor/pdf'
import {applyOcrResults} from 'open-source-anchor/ocr'
import {overlayRects} from 'open-source-anchor/viewer'

const FORMAT = 1
const recovery = (problem, nextAction) => ({status: 'recovery', problem, nextAction})

/**
 * Open PDF bytes with a PDF.js module the host already loaded, extract, then release PDF.js.
 * Returns {status: 'ready', extraction, substitutedFontPages, visited} or
 * {status: 'recovery', problem, nextAction}. A PDF.js message is never returned, because it can quote the file.
 *
 * The password is an argument of this one call. It goes to PDF.js and nowhere else: it is not in the result, in an
 * error or in any variable that outlives the call. PDF.js drops its copy when the task is destroyed.
 *
 * @param {object} input
 * @param {object} input.pdfjs PDF.js module
 * @param {Uint8Array} input.bytes copied, because PDF.js detaches the buffer it receives
 * @param {string} [input.password]
 * @param {object} [input.assets] cMapUrl, cMapPacked and standardFontDataUrl. Without the character maps many Chinese,
 *   Japanese and Korean fonts cannot be read; those pages then carry `incompleteText` and coverage stays partial.
 * @param {(document: object) => Promise<unknown>} [input.visit] runs while the document is open, for example to render
 */
export async function openPdf(input) {
  const {pdfjs, bytes, password, assets = {}, visit} = input ?? {}
  if (!pdfjs) return recovery('readerMissing', 'installReader')
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) return recovery('emptyFile', 'chooseAnotherFile')
  let task
  try {
    task = pdfjs.getDocument({...assets, data: Uint8Array.from(bytes), isEvalSupported: false, verbosity: 0,
      ...(password ? {password} : {})})
    const document = await task.promise
    const extraction = await extractPdf(document)
    const substitutedFontPages = []
    for (let page = 1; page <= document.numPages; page++) {
      if (await hasSubstitutedFont(await document.getPage(page))) substitutedFontPages.push(page)
    }
    return {status: 'ready', extraction, substitutedFontPages, visited: await visit?.(document)}
  } catch (error) {
    if (error?.name === 'PasswordException') {
      return error.code === 2 ? recovery('passwordIncorrect', 'enterPassword') : recovery('passwordRequired', 'enterPassword')
    }
    if (error?.name === 'InvalidPDFException') return recovery('damagedFile', 'chooseAnotherFile')
    return recovery('unsupportedFile', 'chooseAnotherFile') // for example an unknown encryption method
  } finally {
    await task?.destroy().catch(() => {})
  }
}

/** True when PDF.js draws the page with a font the file names but does not embed. Glyph shapes are then a substitute. */
async function hasSubstitutedFont(page) {
  try {
    const {fnArray, argsArray} = await page.getOperatorList()
    // PDF.js OPS: 37 is setFont; 9 is setGState, which can set a font too.
    const fonts = fnArray.flatMap((fn, i) => fn === 37 ? [argsArray[i][0]]
      : fn === 9 ? argsArray[i][0].filter(([key]) => key === 'Font').map(([, [id]]) => id) : [])
    return fonts.some(id => page.commonObjs.get(id)?.missingFile === true)
  } catch { return true } // unknown counts as approximate
}

/** Stored text to record. Null when nothing is stored; throws for a record this code cannot read. */
function parse(stored) {
  if (stored === undefined || stored === null) return null
  const record = JSON.parse(stored)
  if (record?.format !== FORMAT || !record.reviewId || typeof record.reviewId !== 'string' || !Number.isSafeInteger(record.revision) || !Array.isArray(record.history)) throw Error('unreadable')
  relocatePdf(record.reference, record.extraction, record.document) // checks the stored extraction and its fingerprint
  return record
}

/** True when `seen` is this review in this state. A deleted review that was started again has another reviewId. */
const isCurrent = (seen, record) => record !== null && seen?.reviewId === record.reviewId && seen.revision === record.revision
const newReviewId = () => crypto.getRandomValues(new Uint32Array(4)).join('-') // randomUUID needs a secure context

/** Append to the history. Nothing is edited or removed, so an old approval cannot come back. */
const append = (record, entry) => ({...record, revision: record.revision + 1,
  history: [...record.history, {sequence: record.history.length + 1, ...entry}]})

/** A plain copy as JSON keeps it, so what is checked is exactly what is stored. */
const asStored = value => JSON.parse(JSON.stringify(value))
/** The same quotation, whatever the order of the keys. A saved decision about it carries more keys; they do not matter here. */
const ANCHOR = ['scope', 'id', 'version', 'page', 'start', 'end', 'quote']
const pick = (value, keys) => Object.fromEntries(keys.map(key => [key, value[key]]))
const sameQuotation = (a, b) => ANCHOR.every(key => a[key] === b[key])
/** JSON with sorted keys: a store may return an object's keys in another order. */
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? pick(item, Object.keys(item).sort()) : item)

/**
 * Same text, but page geometry is not part of the fingerprint: take it from the file and keep the saved OCR text. A page that
 * failed before its geometry was read has none to give.
 */
const keepOcr = (stored, opened) => ({...opened, extractionId: stored.extractionId, needsExtraction: stored.needsExtraction,
  pages: opened.pages.map((page, i) => {
    const old = stored.pages[i]
    if (!old.ocr) return page
    return page.view ? {...old, ...pick(page, ['label', 'rotation', 'view', 'userUnit', 'size'])} : old
  })})

/** Why a rejection made on `before` says nothing about `after`. Empty when the version and the text are the same. */
function rejectionChanges(before, after) {
  const multiple = ({reference, extraction, document}) => relocatePdf(reference, extraction, document).multipleMatches
  const reasons = []
  if (before.document.version !== after.document.version) reasons.push('sourceRevisionChanged')
  if (before.extraction.extractionId === after.extraction.extractionId) return reasons
  if (after.extraction.pageCount < before.extraction.pageCount) reasons.push('truncatedPages')
  reasons.push('extractionChanged')
  if (multiple(after) && !multiple(before)) reasons.push('duplicateQuoteRevealed')
  return reasons
}

/** Give a record another extraction. A decision that no longer holds is invalidated in the same write. */
function withExtraction(record, changes) {
  const next = {...record, ...changes}
  const last = record.history.at(-1)
  if (last?.type === 'confirmed') {
    const check = revalidatePdfConfirmation(last.decision, next.extraction, next.document)
    if (check.status === 'reopenReview') {
      return append(next, {type: 'invalidated', decisionId: last.decision.anchor.decisionId, reasons: check.reasons})
    }
  }
  if (last?.type === 'rejected') { // the person rejected the matches that were listed, not text that nobody has seen
    const reasons = rejectionChanges(record, next)
    if (reasons.length) return append(next, {type: 'invalidated', reasons})
  }
  return {...next, revision: record.revision + 1}
}

/**
 * One review of one quotation, on storage the host supplies. `storage.update(key, change)` must be atomic across every
 * tab and user: it calls the synchronous `change(text)` with the stored string (or null) and writes the returned string,
 * or writes nothing for undefined.
 *
 * Every decision takes `seen`: the record the person looked at, or its {reviewId, revision}. If the stored review is not
 * in that state, or `seen` is missing, the result is {status: 'conflict', record}, nothing is written, and the person
 * reviews the current record. `record` is null when the review was deleted.
 */
export function createReview(storage, key) {
  async function change(edit) {
    let result
    try {
      await storage.update(key, stored => {
        let record
        try { record = parse(stored) } catch {
          result = recovery('storedReviewUnreadable', 'discardStoredReview')
          return undefined
        }
        result = edit(record)
        return result.status === 'saved' ? JSON.stringify(result.record) : undefined
      })
    } catch { return recovery('storageUnavailable', 'retry') }
    return result
  }
  const decide = (seen, edit) => change(record => isCurrent(seen, record) ? edit(record) : {status: 'conflict', record})
  const saved = record => ({status: 'saved', record})

  return {
    /** Start or resume. Reopening the same bytes keeps saved OCR; other text or another version replaces it. */
    async open(input) {
      let document, reference, extraction
      try {
        const saved = 'decisionId' in input.reference || 'coverage' in input.reference // a decision has its own fields, which the library checks
        ;({document, reference, extraction} = asStored({...input, reference: saved ? input.reference : pick(input.reference, ANCHOR)}))
        relocatePdf(reference, extraction, document)
      } catch { return recovery('invalidInput', 'chooseAnotherFile') }
      // This record follows a quotation into other versions. Opening the version it came from would replace the newer document
      // and end its decision. To confirm inside one version, use relocatePdf with includeSameRevision: docs/INTEGRATION.md.
      if (reference.version === document.version) return recovery('sameVersion', 'chooseAnotherFile')
      // The library never confirms a file that was read only up to a limit, so there would be nothing to decide.
      if (extraction.truncated || extraction.pages.some(page => page.reason === 'limit')) return recovery('limitReached', 'chooseAnotherFile')
      return change(record => {
        if (!record) {
          return saved({format: FORMAT, reviewId: newReviewId(), revision: 1, document, reference, openedExtractionId: extraction.extractionId, extraction, history: []})
        }
        if (record.document.scope !== document.scope || record.document.id !== document.id ||
          !sameQuotation(record.reference, reference)) return recovery('wrongReview', 'chooseAnotherFile')
        if (record.document.version === document.version && record.openedExtractionId === extraction.extractionId) {
          const current = keepOcr(record.extraction, extraction)
          return canonical(current) === canonical(record.extraction) ? {status: 'unchanged', record}
            : saved(withExtraction(record, {extraction: current}))
        }
        return saved(withExtraction(record, {document, extraction, openedExtractionId: extraction.extractionId}))
      })
    },
    /** Read the record again without changing it. */
    current: () => change(record => ({status: 'unchanged', record})),
    /** Add recognized text for pages without a complete text layer. The host is responsible for its quality. */
    addOcr: (seen, results) => decide(seen, record => {
      try {
        return saved(withExtraction(record, {extraction: applyOcrResults(record.extraction, results)}))
      } catch { return recovery('ocrRejected', 'retry') }
    }),
    /** Call only when a person chose this candidate. The check runs against the stored extraction, not the caller's. */
    confirm: (seen, candidate) => decide(seen, record => {
      const decision = confirmPdfRelocation(record.reference, record.extraction, record.document, candidate, {humanSelected: true})
      if (decision.status !== 'confirmed') return {status: 'reviewAgain', reasons: decision.reasons, record}
      return saved(append(record, {type: 'confirmed', decision}))
    }),
    reject: seen => decide(seen, record => saved(append(record, {type: 'rejected'}))),
    /** Withdraw the last decision so a person can choose again. */
    reopen: seen => decide(seen, record => saved(append(record, {type: 'reopened'}))),
    /** Delete the review because the person asked for it. Only a record that cannot be read needs no `seen`. */
    async discard(seen) {
      let result = {status: 'discarded'}
      try {
        await storage.update(key, stored => {
          let record = null
          try { record = parse(stored) } catch { /* nobody can review this record, so there is nothing to protect */ }
          if (!record || isCurrent(seen, record)) return null
          result = {status: 'conflict', record}
          return undefined
        })
      } catch { return recovery('storageUnavailable', 'retry') }
      return result
    },
  }
}

/**
 * What to show. The selected occurrence and the whole document are separate facts:
 * `occurrence` is about one place a person chose; `document` says which pages were read and whether that proves the
 * quotation occurs only once. `coveragePolicyMet` is an input for the host's own permission check, not a permission.
 */
export function describeReview(record) {
  const {reference, extraction, document, history} = record
  const review = relocatePdf(reference, extraction, document, {includeContext: true, maxContextChars: 60})
  const last = history.at(-1)
  const candidates = review.candidates ?? []
  let occurrence = {status: candidates.length ? 'needsChoice' : 'noMatch'}
  if (last?.type === 'confirmed') {
    const check = revalidatePdfConfirmation(last.decision, extraction, document)
    occurrence = check.status === 'valid' ? {status: 'confirmed', anchor: check.anchor} : {status: 'reopened', reasons: check.reasons}
  } else if (last?.type === 'invalidated') occurrence = {status: 'reopened', reasons: last.reasons}
  else if (last?.type === 'rejected') occurrence = {status: 'rejected'}

  const incompletePages = extraction.pages.filter(page => page.incompleteText).map(page => page.page)
  const unread = [...new Set([...review.missingPages, ...review.uncertainPages])].sort((a, b) => a - b)
  const whole = {coverage: review.coverage, pageCount: review.pageCount, readPages: review.pageCount - unread.length,
    missingPages: review.missingPages, uncertainPages: review.uncertainPages, incompletePages,
    uniquenessProven: review.uniquenessProven, multipleMatches: review.multipleMatches}

  // A page without a box could not be opened at all, so no text can be added to it.
  const readable = [...review.missingPages.filter(page => extraction.pages[page - 1].view), ...review.uncertainPages]
  const undecided = occurrence.status === 'needsChoice' || occurrence.status === 'reopened'
  let nextAction = {kind: 'none'}
  if (undecided && candidates.length) nextAction = {kind: 'chooseMatch'}
  else if (occurrence.status !== 'rejected' && readable.length) nextAction = {kind: 'readPage', page: readable[0]}
  else if (occurrence.status === 'rejected') nextAction = {kind: 'reopen'}
  else if (occurrence.status !== 'confirmed' || unread.length) nextAction = {kind: 'chooseAnotherFile'}
  return {reviewId: record.reviewId, revision: record.revision, occurrence, document: whole, candidates, moreCandidates: Boolean(review.truncated), nextAction,
    coveragePolicyMet: occurrence.status === 'confirmed' && review.coverage === 'complete'}
}

/**
 * Rectangles for one occurrence, in points of the displayed page. The position comes from the font's advance widths,
 * never from painted pixels, so `inkMeasured` is always false. It is `approximate` when a width is unknown, when the
 * text came from OCR line boxes, or when the page is drawn with a substitute font.
 */
export function describeHighlight(extraction, candidate, substitutedFontPages = []) {
  const rects = overlayRects(extraction, candidate)
  const approximate = !rects.length || rects.some(rect => rect.approximated) || substitutedFontPages.includes(candidate.page)
  return {rects, position: !rects.length ? 'none' : approximate ? 'approximate' : 'advanceWidths', inkMeasured: false}
}
