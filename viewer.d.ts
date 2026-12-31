import type {Anchor, AnchorSpan, Range} from './index.js'
import type {
  ExtractionGapReason, PdfCandidate, PdfConfirmation, PdfDocumentLike, PdfLayoutCopies,
  PdfExtraction, PdfIdentity, PdfJsLike, PdfPageSize, PdfReflowConfirmation, PdfReflowSuggestion,
} from './pdf.js'

export type OverlayRect = PdfPageSize & {x: number; y: number; approximated: boolean}
export function overlayRects(extraction: PdfExtraction, range: Range, scale?: number): OverlayRect[]
/** Use the same scale in overlayRects; crop and rotation come from the page. */
export function renderPdfPage<Canvas extends {width: number; height: number; getContext(type: '2d'): unknown},
  Viewport extends PdfPageSize>(page: {
    getViewport(options: {scale: number}): Viewport
    render(options: {canvas: NoInfer<Canvas>; viewport: Viewport}): {promise: Promise<unknown>}
  }, canvas: Canvas, scale?: number): Promise<PdfPageSize>

export type ReviewQuote = {id: string; ref: Anchor | AnchorSpan; label?: string; originExtraction?: PdfExtraction}
/* Preserve ref on new decisions. Rejections without it reopen. Legacy confirmations retain only the target. */
export type ReviewDecision =
  | {quoteId: string; ref?: Anchor | AnchorSpan; type: 'confirmed'; decision: PdfConfirmation | PdfReflowConfirmation}
  | {quoteId: string; ref?: Anchor | AnchorSpan; type: 'rejected'; version: string; extractionId: string}
export type ReviewMatch = {key: string; ranges: readonly Range[]} & (
  {kind: 'exact'; candidate: PdfCandidate} | {kind: 'reflow'; suggestion: PdfReflowSuggestion})
export type ReviewItem = {
  id: string; label: string
  status: 'needsChoice' | 'needsExtraction' | 'missing' | 'confirmed' | 'rejected' | 'reopened'
  /** Exact matches first, then reflow suggestions. */
  matches: readonly ReviewMatch[]
  truncated: boolean
  /** Only with the option `layoutCopies`, and not for a quotation over more than one page. */
  layoutCopies?: PdfLayoutCopies
  decision?: ReviewDecision
  reasons: readonly string[]
}
export type UnreadPage = {page: number; reason: ExtractionGapReason | 'incompleteText' | 'uncertainOcr'; canOcr: boolean}
export type ReviewState = {
  document: PdfIdentity; extractionId: string; pageCount: number; coverage: 'partial' | 'complete'
  unreadPages: readonly UnreadPage[]; items: readonly ReviewItem[]
}
export type ReviewInput = {
  extraction: PdfExtraction; document: PdfIdentity; quotes: readonly ReviewQuote[]
  decisions?: readonly ReviewDecision[]; maxCandidates?: number
  /** Passed to relocatePdf(). Default false. */
  layoutCopies?: boolean
  /** Passed to relocatePdfReflow(). Default false. */
  inferredSpaces?: boolean
}
export function computeReviewState(input: ReviewInput): ReviewState

/** Structural, so the declarations need no DOM library. An HTMLElement fits. */
export type ReviewContainer = {readonly ownerDocument: unknown; appendChild(node: never): unknown}
export type ReviewCanvas = {width: number; height: number; getContext(type: '2d'): unknown}
export type ReviewViewerOptions = Omit<ReviewInput, 'extraction'> & {
  extraction?: PdfExtraction
  pdf?: Uint8Array
  pdfjs?: PdfJsLike
  pdfDocument?: PdfDocumentLike
  /** Applies to this source only. Supply again when replacing the source. */
  renderPage?: (page: number, canvas: ReviewCanvas, scale: number) => Promise<{width: number; height: number}>
  theme?: 'auto' | 'light' | 'dark'
  scale?: number
  styles?: boolean
  onConfirm?: (decision: Extract<ReviewDecision, {type: 'confirmed'}>) => void
  onReject?: (decision: Extract<ReviewDecision, {type: 'rejected'}>) => void
  onReopen?: (quoteId: string) => void
  onRequestOcr?: (pages: readonly number[]) => void | Promise<PdfExtraction | void>
}
export type ReviewViewerHandle = {
  readonly ready: Promise<void>
  getState(): ReviewState | null
  /** Unchanged extraction objects retain OCR and navigation. Resupply the source and callbacks on identity changes. */
  update(changes: Partial<ReviewViewerOptions>): void
  focusQuote(id: string): void
  destroy(): void
}
export function createReviewViewer(container: ReviewContainer, options: ReviewViewerOptions): ReviewViewerHandle
export const VIEWER_CSS: string
