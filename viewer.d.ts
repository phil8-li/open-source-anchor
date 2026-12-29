import type {Anchor, AnchorSpan, NoRelocationContext, Range, RelocationContext} from './index.js'
import type {
  ExtractionGapReason, PdfCandidate, PdfConfirmation, PdfCoverage, PdfDocumentLike,
  PdfExtraction, PdfIdentity, PdfJsLike, PdfPageSize,
} from './pdf.js'

export type OverlayRect = PdfPageSize & {x: number; y: number; approximated: boolean}
export function overlayRects(extraction: PdfExtraction, range: Range, scale?: number): OverlayRect[]
/** Use the same scale in overlayRects; crop and rotation come from the page. */
export function renderPdfPage<Canvas extends {width: number; height: number; getContext(type: '2d'): unknown},
  Viewport extends PdfPageSize>(page: {
    getViewport(options: {scale: number}): Viewport
    render(options: {canvas: NoInfer<Canvas>; viewport: Viewport}): {promise: Promise<unknown>}
  }, canvas: Canvas, scale?: number): Promise<PdfPageSize>

// Structural match for PdfReflowSuggestion and PdfReflowConfirmation from ./pdf.js (Goal 1).
type ReflowTransform =
  | 'line-break' | 'whitespace' | 'hyphen-join' | 'ligature' | 'page-break'
  | 'skipped-header-footer' | 'skipped-footnote'
type ReflowSegment = Range & {quote: string}
type ReflowOrigin = {version: string; segments: readonly ReflowSegment[]}
type ReflowSkip = Range & {side: 'origin' | 'revision'; kind: 'header-footer' | 'footnote'}
type ContextAgreement = 'both' | 'prefix' | 'suffix' | 'none' | 'not-checked'
type ReflowCoverage = Omit<PdfCoverage, 'uniquenessProven'> & {readonly uniquenessProven: false}
type ViewerReflowSuggestion = Readonly<{
  scope: string; id: string; version: string
  from: ReflowOrigin
  segments: readonly ReflowSegment[]
  transforms: readonly ReflowTransform[]
  skipped: readonly ReflowSkip[]
  contextAgreement: ContextAgreement
} & (RelocationContext | NoRelocationContext)> & ReflowCoverage & {readonly suggestionId: string}
type ViewerReflowConfirmation = Readonly<{
  status: 'confirmed'; method: 'reflow'
  scope: string; id: string; version: string
  from: ReflowOrigin
  transforms: readonly ReflowTransform[]
  skipped: readonly ReflowSkip[]
  segments: readonly Anchor[]
  anchor?: Anchor
  span?: AnchorSpan
}> & ReflowCoverage & {readonly decisionId: string}

export type ReviewQuote = {id: string; ref: Anchor | AnchorSpan; label?: string; originExtraction?: PdfExtraction}
export type ReviewDecision =
  | {quoteId: string; type: 'confirmed'; decision: PdfConfirmation | ViewerReflowConfirmation}
  | {quoteId: string; type: 'rejected'; version: string; extractionId: string}
export type ReviewMatch = {key: string; ranges: readonly Range[]} & (
  {kind: 'exact'; candidate: PdfCandidate} | {kind: 'reflow'; suggestion: ViewerReflowSuggestion})
export type ReviewItem = {
  id: string; label: string
  status: 'needsChoice' | 'needsExtraction' | 'missing' | 'confirmed' | 'rejected' | 'reopened'
  /** Exact matches first, then reflow suggestions. */
  matches: readonly ReviewMatch[]
  truncated: boolean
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
  update(changes: Partial<ReviewViewerOptions>): void
  focusQuote(id: string): void
  destroy(): void
}
export function createReviewViewer(container: ReviewContainer, options: ReviewViewerOptions): ReviewViewerHandle
export const VIEWER_CSS: string
