// Strict NodeNext type check of the packed declarations, compiled in a clean consumer project.
// It needs neither @types/node nor pdfjs-dist. `@ts-expect-error` lines prove the types reject misuse.
import {anchor, confirmRelocation, relocate, resolve, toCodePointOffset, toUtf16Offset} from 'open-source-anchor'
import type {Anchor, RelocationCandidate, ResolveResult, Source} from 'open-source-anchor'
import {
  fromSpecificResource, pageResources, toCodePointOffset as toW3cCodePointOffset, toSpecificResource,
  toUtf16Offset as toW3cUtf16Offset, W3C_CONTEXT,
} from 'open-source-anchor/w3c'
import type {CoordinateUnit, ExportedSpecificResource, SelectorResult, SpecificResource} from 'open-source-anchor/w3c'
import {extractPdf, extractPdfBytes, highlight, loadPdfJs, pdfSource, resolvePdf} from 'open-source-anchor/pdf'
import type {Highlight, NeedsExtraction, PdfDocumentLike, PdfExtraction, PdfSpan, PrecisionReason} from 'open-source-anchor/pdf'

const doc: Source = {scope: 'demo', id: 'report', version: '1', pages: ['A 🌍 result']}
const ref: Anchor = anchor(doc, {page: 1, start: 2, end: 3})
const result: ResolveResult = resolve(ref, {...doc, version: '2', pages: ['cover', ...doc.pages]})
if (result.status === 'candidate') {
  const page: number = result.candidate.page
  void page
}

const review = relocate(ref, {...doc, version: '2'}, {includeContext: true, maxContextChars: 8, maxCandidates: 5})
const first: RelocationCandidate | undefined = review.candidates[0]
if (first) {
  const confirmed = confirmRelocation(ref, {...doc, version: '2'}, first)
  const verifiedAnchor: Anchor = confirmed.anchor
  void verifiedAnchor
}
// @ts-expect-error a review status is never a score
const score: number = review.status
void score
if (first) {
  const {scope, id, version, page, start, end, from} = first
  const bare = {scope, id, version, page, start, end, from}
  confirmRelocation(ref, {...doc, version: '2'}, bare)
  // @ts-expect-error context is all four fields or none
  confirmRelocation(ref, {...doc, version: '2'}, {...bare, prefix: 'x'})
  const prefix: string | undefined = first.prefix
  void prefix
}

const resources: string[] = pageResources('https://example.org/report.pdf', 1)
const unit: CoordinateUnit = 'utf-16'
const target: ExportedSpecificResource = toSpecificResource(ref, doc, {resources, unit, includeContext: false})
const back: SelectorResult = fromSpecificResource(target, doc, {resources, unit})
if (back.status === 'anchored') {
  const quote: string = back.anchor.quote
  void quote
}
// @ts-expect-error unknown coordinate units are not part of the type
toSpecificResource(ref, doc, {resources, unit: 'utf-8'})
const described: SpecificResource = {type: 'SpecificResource', purpose: ['tagging', 'describing'], styleClass: 'mark',
  source: {id: target.source, format: 'application/pdf', language: ['en']}, selector: target.selector}
// @ts-expect-error the W3C model allows 0 or more purposes, but an empty list carries none
const empty: SpecificResource = {...described, purpose: []}
void empty
const rootOffsets: [number, number] = [toUtf16Offset('A 🌍 result', 4), toCodePointOffset('A 🌍 result', 5)]
// @ts-expect-error offset must be a number
toCodePointOffset('A 🌍 result', '5')
// @ts-expect-error text must be a string
toUtf16Offset(123, 0)
const offsets: [number, number] = [toW3cUtf16Offset('a😀', 2), toW3cCodePointOffset('a😀', 3)]
const context: 'http://www.w3.org/ns/anno.jsonld' = W3C_CONTEXT
void rootOffsets
void offsets
void context

async function pdf(bytes: Uint8Array, loaded: PdfDocumentLike): Promise<void> {
  const extraction: PdfExtraction = await extractPdfBytes(bytes, {maxPages: 10})
  const again: PdfExtraction = await extractPdf(loaded)
  const source: Source = pdfSource(extraction, {scope: 's', id: 'i', version: '1'})
  const outcome: ResolveResult | NeedsExtraction = resolvePdf(ref, again, {scope: 's', id: 'i', version: '1'})
  const shown: Highlight | NeedsExtraction = highlight(extraction, {page: 1, start: 0, end: 1})
  if (shown.status === 'highlighted') {
    const [x1, y1, x2, y2] = shown.boxes[0]?.pdf ?? [0, 0, 0, 0]
    const fraction: number = shown.boxes[0]?.normalized.width ?? 0
    const reason: PrecisionReason | undefined = shown.boxes[0]?.precisionReason
    const precision: 'glyph' | 'uniform-fallback' | undefined = shown.boxes[0]?.geometryPrecision
    const span: PdfSpan | undefined = extraction.pages[0]?.spans[0]
    void [x1, y1, x2, y2, fraction, reason, precision, span?.positions, span?.shifts, span?.precisionReason]
  }
  const lib = await loadPdfJs()
  const task = lib.getDocument({data: bytes})
  await task.destroy()
  void source
  void outcome
}
void pdf

import {confirmPdfRelocation, deserializePdfAnchor, relocatePdf, revalidatePdfConfirmation, serializePdfAnchor,
  verifyPdfAnchor} from 'open-source-anchor/pdf'
function reviewPdf(extraction: PdfExtraction): void {
  const identity = {scope: 'demo', id: 'report', version: '2'}
  const choice = relocatePdf(ref, extraction, identity).candidates[0]
  if (!choice) return
  // @ts-expect-error a candidate by itself cannot confirm
  confirmPdfRelocation(ref, extraction, identity, choice)
  const result = confirmPdfRelocation(ref, extraction, identity, choice, {humanSelected: true})
  if (result.status === 'confirmed') {
    revalidatePdfConfirmation(result, extraction, identity)
    verifyPdfAnchor(deserializePdfAnchor(serializePdfAnchor(result.anchor)), extraction, identity)
  }
}
void reviewPdf

import type {PdfAnchor, PdfRelocateOptions, PdfReview, ReopenReview} from 'open-source-anchor/pdf'
function decideAgain(extraction: PdfExtraction, saved: PdfAnchor, options: PdfRelocateOptions): void {
  const identity = {scope: 'demo', id: 'report', version: '1'}
  const listed: PdfReview = relocatePdf(saved, extraction, identity, {includeSameRevision: true, maxCandidates: 50})
  const first: PdfReview = relocatePdf(ref, extraction, identity, {includeSameRevision: true})
  const either: PdfReview | ReopenReview = relocatePdf(saved, extraction, identity, options)
  // @ts-expect-error without the option a saved decision can be told to reopen
  const plain: PdfReview = relocatePdf(saved, extraction, identity)
  // @ts-expect-error the core lists nothing inside one revision
  relocate(ref, doc, {includeSameRevision: true})
  void [listed, first, either, plain]
}
void decideAgain

import {anchorSpan, resolveSpan} from 'open-source-anchor'
import {fromRangeSelector, toRangeSelector} from 'open-source-anchor/w3c'
import {DecisionLog} from 'open-source-anchor/pdf'
import {applyOcrResults, createOcrAdapter} from 'open-source-anchor/ocr'
import type {OcrResult} from 'open-source-anchor/ocr'
import {overlayRects} from 'open-source-anchor/viewer'
const selection = anchorSpan(doc, {start: {page: 1, offset: 0}, end: {page: 1, offset: 1}})
const exported = toSpecificResource(selection, doc, {resources, graphemeSafe: true})
const imported = fromSpecificResource(exported, doc, {resources})
if (imported.status === 'anchored') resolveSpan(imported.span, doc)
const wire: unknown = JSON.parse(JSON.stringify(exported))
const selectionResult = fromSpecificResource(wire, doc, {resources})
if (selectionResult.status === 'anchored') {
  // @ts-expect-error JSON can describe an ordered List, so 'anchored' alone does not imply a single anchor.
  void selectionResult.anchor.page
  if ('span' in selectionResult) resolveSpan(selectionResult.span, doc)
  else resolve(selectionResult.anchor, doc)
}
const directParse = fromSpecificResource(JSON.parse(JSON.stringify(target)), doc, {resources})
// @ts-expect-error JSON.parse returns any, not a guarantee of an ordered List.
if (directParse.status === 'anchored') void directParse.span.segments
fromRangeSelector(toRangeSelector(ref, doc, {resources}), doc, {resources})
const rec: OcrResult = {page: 1, text: 'Example', confidence: 0.5, ambiguities: ['unclear'],
  spans: [{start: 0, end: 7, confidence: 0.5, quad: [10, 10, 50, 10, 50, 20, 10, 20]}]}
const adapter = createOcrAdapter(() => rec)
void adapter
function checkOcr(map: PdfExtraction): void {
  // @ts-expect-error a quad needs all eight coordinates
  applyOcrResults(map, [{...rec, spans: [{start: 0, end: 7, confidence: 1, quad: [10, 10, 50, 10, 50, 20, 10]}]}])
  const corrected = applyOcrResults(map, [rec])
  overlayRects(corrected, ref)
  new DecisionLog().evaluate(corrected, {scope: 'demo', id: 'report', version: '1'})
}
void checkOcr
function unread(map: PdfExtraction): number[] {
  return map.pages.filter(page => page.status === 'extracted' && page.incompleteText === true).map(page => page.page)
}
void unread

import {confirmReflow, relocateReflow} from 'open-source-anchor'
import type {ContextAgreement, ReflowConfirmation, ReflowReview, ReflowSuggestion, ReflowTransform} from 'open-source-anchor'
import {confirmPdfReflow, relocatePdfReflow, revalidatePdfReflow} from 'open-source-anchor/pdf'
import type {PdfReflowConfirmation, PdfReflowReview, PdfReflowSuggestion, PdfReflowValidation} from 'open-source-anchor/pdf'

function checkReflow(v2: Source, v3: Source, ex: PdfExtraction, oldEx: PdfExtraction): void {
  const review: ReflowReview = relocateReflow(ref, v2, {unreadPages: [2], origin: doc, includeContext: true})
  const hit: ReflowSuggestion | undefined = review.suggestions[0]
  if (hit) {
    const kinds: readonly ReflowTransform[] = hit.transforms
    const agree: ContextAgreement = hit.contextAgreement
    // @ts-expect-error reflow suggestions never expose a numeric score
    const score: number = hit.score
    // @ts-expect-error exact confirmation refuses a reflow suggestion
    confirmRelocation(ref, v2, hit)
    const confirmed: ReflowConfirmation = confirmReflow(ref, v2, hit, {unreadPages: [2]})
    // A reflow confirmation can be followed into the next revision.
    relocateReflow(confirmed, v3, {contextHint: {prefix: 'A '}})
    if (confirmed.span) resolveSpan(confirmed.span, v2)
    if (confirmed.anchor) resolve(confirmed.anchor, v2)
    void [kinds, agree, score]
  }
  const identity = {scope: 'demo', id: 'report', version: '2'}
  const pdfReview: PdfReflowReview = relocatePdfReflow(ref, ex, identity, {originExtraction: oldEx, includeSameRevision: true})
  const choice: PdfReflowSuggestion | undefined = pdfReview.suggestions[0]
  if (choice) {
    // @ts-expect-error a reflow suggestion never proves uniqueness
    const proven: true = choice.uniquenessProven
    // @ts-expect-error a person has to choose
    confirmPdfReflow(ref, ex, identity, choice)
    const decision = confirmPdfReflow(ref, ex, identity, choice, {humanSelected: true})
    if (decision.status === 'confirmed') {
      const checked: PdfReflowValidation = revalidatePdfReflow(decision, ex, identity)
      const saved: PdfReflowConfirmation = decision
      // @ts-expect-error a reflow decision never proves uniqueness
      const unique: true = saved.uniquenessProven
      relocatePdfReflow(saved, ex, {scope: 'demo', id: 'report', version: '3'})
      void [checked, unique]
    }
    void proven
  }
}
void checkReflow

import {resolveBatch, relocateBatch} from 'open-source-anchor'
import {resolvePdfBatch, relocatePdfBatch, revalidatePdfBatch} from 'open-source-anchor/pdf'
import type {PdfConfirmation, PdfValidation} from 'open-source-anchor/pdf'
function batches(extraction: PdfExtraction, decisions: readonly PdfConfirmation[]): void {
  const identity = {scope: 'demo', id: 'report', version: '2'}
  const refs = [ref, ref] as const
  const checked: ResolveResult[] = resolveBatch(refs, doc)
  const listed = relocateBatch(refs, doc, {includeContext: true})
  const saved: PdfValidation[] = resolvePdfBatch(decisions.map(d => d.anchor), extraction, identity)
  const results: (ResolveResult | NeedsExtraction | PdfValidation)[] = resolvePdfBatch(refs, extraction, identity)
  const reviews: PdfReview[] = relocatePdfBatch(refs, extraction, identity, {includeSameRevision: true})
  const validated: PdfValidation[] = revalidatePdfBatch(decisions, extraction, identity)
  // @ts-expect-error only complete confirmation records can be revalidated
  revalidatePdfBatch(refs, extraction, identity)
  // @ts-expect-error an ordinary PDF batch may reopen a saved review
  const alwaysListed: PdfReview[] = relocatePdfBatch(refs, extraction, identity)
  void [checked, listed, saved, results, reviews, validated, alwaysListed]
}
void batches

import {computeReviewState, createReviewViewer, VIEWER_CSS} from 'open-source-anchor/viewer'
import type {ReviewContainer, ReviewDecision, ReviewState, ReviewViewerHandle} from 'open-source-anchor/viewer'
function checkViewer(container: ReviewContainer, map: PdfExtraction): void {
  const identity = {scope: 'demo', id: 'report', version: '2'}
  const state: ReviewState = computeReviewState({extraction: map, document: identity, quotes: [{id: 'q1', ref}, {id: 'q2', ref: selection}]})
  const handle: ReviewViewerHandle = createReviewViewer(container, {
    extraction: map,
    document: identity,
    quotes: [{id: 'q1', ref}],
    theme: 'auto',
    onConfirm(decision: Extract<ReviewDecision, {type: 'confirmed'}>) { void decision.quoteId; void decision.ref?.version },
    onReject(decision: Extract<ReviewDecision, {type: 'rejected'}>) { void decision.extractionId; void decision.ref?.version },
    onReopen(quoteId: string) { void quoteId },
    async onRequestOcr(pages: readonly number[]) { void pages; return map },
  })
  handle.focusQuote('q1')
  handle.update({theme: 'dark', decisions: []})
  handle.update({document: {...identity, id: 'next'}, extraction: map, quotes: []})
  handle.update({extraction: map, renderPage: async (_page, canvas) => {
    return {width: canvas.width, height: canvas.height}
  }})
  // @ts-expect-error viewer handle has no programmatic confirm method
  handle.confirm()
  // @ts-expect-error theme is strictly auto | light | dark
  handle.update({theme: 'sepia'})
  const css: string = VIEWER_CSS
  void [state, css]
  handle.destroy()
}
void checkViewer

import type {ExtractedPage, ExtractOptions, InvalidPdfError, PdfAnnotationText, PdfLayoutCopies, PdfPageEvidence} from 'open-source-anchor/pdf'
async function checkNewOptions(bytes: Uint8Array, loaded: PdfDocumentLike): Promise<void> {
  const identity = {scope: 'demo', id: 'report', version: '2'}
  const options: ExtractOptions = {evidence: 'strict', mergedRuns: true, annotationText: true}
  const extraction: PdfExtraction = await extractPdfBytes(bytes, options)
  await extractPdf(loaded, {evidence: 'report'})
  // @ts-expect-error evidence is off, report or strict
  await extractPdf(loaded, {evidence: 'on'})
  // @ts-expect-error an option is left out, not undefined
  await extractPdf(loaded, {mergedRuns: undefined})
  // @ts-expect-error unknown options are refused
  await extractPdf(loaded, {annotationTexts: true})
  const page = extraction.pages[0]
  if (page?.status === 'extracted') {
    const read: ExtractedPage = page
    const evidence: PdfPageEvidence | undefined = read.evidence
    const notes: PdfAnnotationText[] | undefined = read.annotations
    const offsets: number[] | undefined = read.inferredSpaces
    // @ts-expect-error the author of a note is never returned
    void notes?.[0]?.author
    void [evidence?.imageArea.toFixed(2), evidence?.invisibleText, evidence?.drawnStamp, notes?.[0]?.rect?.[0], offsets?.[0]]
  }
  const review: PdfReview = relocatePdf(ref, extraction, identity, {layoutCopies: true})
  const copies: PdfLayoutCopies | undefined = review.layoutCopies
  // @ts-expect-error the count is on the review, never on a candidate
  void review.candidates[0]?.layoutCopies
  relocatePdfBatch([ref], extraction, identity, {layoutCopies: true})
  const suggestion = relocatePdfReflow(ref, extraction, identity, {inferredSpaces: true}).suggestions[0]
  const spaced: boolean | undefined = suggestion?.transforms.includes('inferred-space')
  // @ts-expect-error the core knows nothing about painted spaces
  relocateReflow(ref, doc, {inferredSpaces: true})
  if (review.candidates[0]) {
    // @ts-expect-error a confirmation has one key
    confirmPdfRelocation(ref, extraction, identity, review.candidates[0], {humanSelected: true, includeSameRevision: true})
  }
  const state: ReviewState = computeReviewState({extraction, document: identity, quotes: [{id: 'q', ref}], layoutCopies: true, inferredSpaces: true})
  const listed: PdfLayoutCopies | undefined = state.items[0]?.layoutCopies
  void [copies?.count, copies?.truncated, spaced, listed]
}
void checkNewOptions
function whyRefused(error: InvalidPdfError): 'ask for a password' | 'damaged' {
  return error.code === 'passwordRequired' ? 'ask for a password' : 'damaged'
}
void whyRefused
