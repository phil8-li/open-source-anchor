import type {Anchor, AnchorSpan, ReflowConfirmation, ReflowReview, ReflowSuggestion, RelocateOptions, RelocationReview,
  RelocationCandidate, Range, ResolveResult, Source} from './index.js'

export type Rotation = 0 | 90 | 180 | 270
/** Axis-aligned box in PDF user space (unscaled units, origin bottom-left, before /Rotate). */
export type PdfBox = [x1: number, y1: number, x2: number, y2: number]
/** Eight own, finite coordinates in PDF user space (±3.403e38). Baseline-side corners first, then the ascent side. */
export type PdfQuad = [blX: number, blY: number, brX: number, brY: number, trX: number, trY: number, tlX: number, tlY: number]
/** Fractions of the displayed page (after crop and /Rotate), origin top-left. */
export type NormalizedBox = {x: number; y: number; width: number; height: number}
export type PdfPageSize = {width: number; height: number}

/** The parts of a PDF.js text item the adapter reads. */
export interface PdfTextItemLike {
  str: string
  transform: readonly number[]
  width?: number
  height?: number
  advances?: readonly number[]
  dir?: string
  fontName?: string
  hasEOL?: boolean
}
export interface PdfTextContentLike {
  /** A missing item leaves an 'error' gap for the page. */
  items: readonly unknown[]
  styles?: Readonly<Record<string, {ascent?: number; descent?: number}>>
}
/** The parts of a PDF.js PDFPageProxy the adapter reads. */
export interface PdfPageLike {
  view: readonly number[]
  userUnit?: number
  rotate?: number
  /**
   * PDF.js font registry. A font that failed to load is stored as a string. A page object with an operator list needs it
   * too: without it nobody can tell which text was lost, and the page gets `incompleteText`.
   */
  commonObjs?: {has(id: string): boolean; get(id: string): unknown}
  /**
   * Used to measure glyphs and to find text that `getTextContent` leaves out. Leave it out only when you know that the text
   * content is the whole page. A failed or sparse operator list or a missing font ID gives the page `incompleteText`.
   */
  getOperatorList?(): Promise<{fnArray: readonly number[]; argsArray: readonly unknown[]}>
  /**
   * Used to find text of form fields, notes and stamps that PDF.js does not draw. Leave it out only when you know that the
   * page has none. Each entry is checked before reading the next. A failed or sparse list gives the page `incompleteText`.
   */
  getAnnotations?(params?: {intent?: string}): Promise<readonly unknown[]>
  getTextContent(params?: {includeMarkedContent?: boolean; disableNormalization?: boolean}): Promise<PdfTextContentLike>
}
/** The parts of a PDF.js PDFDocumentProxy the adapter reads. A real PDFDocumentProxy fits. */
export interface PdfDocumentLike {
  numPages: number
  getPage(pageNumber: number): Promise<PdfPageLike>
  getPageLabels?(): Promise<string[] | null>
  /**
   * Used to find text in a layer that is not visible. `isVisible` gets the layer object of the operator list, as in PDF.js.
   * Leave it out only when you know that the file has no hidden layer. A failed answer gives every page `incompleteText`.
   */
  getOptionalContentConfig?(): Promise<{isVisible(group: any): boolean} | null>
  /**
   * Used to find a form that only an XFA reader can show: its pages hold a "please wait" text. A failed answer gives every
   * page `incompleteText`.
   */
  getMetadata?(): Promise<{info: unknown} | null>
}
/** The parts of the pdfjs-dist module that extractPdfBytes() uses. */
export interface PdfJsLike {
  getDocument(params: {data: Uint8Array; [option: string]: unknown}): {promise: Promise<PdfDocumentLike>; destroy(): Promise<void>}
}

export type PrecisionReason = 'no-glyph-data' | 'unmatched-text' | 'split-ligature' | 'mixed-direction' | 'rotated-glyph' | 'unsupported-font'
export type PdfSpan = {
  start: number; end: number; dir: 'ltr' | 'rtl' | 'ttb'; quad: PdfQuad
  advances?: number[]
  /** Instead of advances: [start, end] per logical code point as fractions along the quad's first edge. */
  positions?: number[]
  /** Vertical writing: [low, high] per logical code point from bottom-left toward top-left; unshifted is [0, 1]. */
  shifts?: number[]
  precisionReason?: PrecisionReason
}
/**
 * Signs that a person may see something else than `text` says. They prove nothing by themselves. Annotations, tiling patterns
 * and soft masks are not measured. A host page without an operator list or annotations gives `false` and 0.
 */
export type PdfPageEvidence = {
  /** Text is drawn in an invisible mode (render mode 3 or 7), like the OCR layer of a scan. */
  invisibleText: boolean
  /** Part of the visible page that pictures cover, 0 to 1. */
  imageArea: number
  /** A visible stamp has a picture. It can show letters that are drawn as shapes. */
  drawnStamp: boolean
}
/** Text that a form field or a note shows. The author, the field name and the value of a password field are never copied. */
export type PdfAnnotationText = {
  /** The PDF annotation subtype, such as `Widget` (a form field), `Text` (a sticky note), `FreeText` or `Highlight`. */
  kind: string
  /** The value of a field, the chosen labels of a menu or list, the value of a selected box, or the comment of a note. */
  text: string
  /** In PDF user space. Left out when the file gives no usable box. */
  rect?: PdfBox
}
export type ExtractedPage = {
  ocr?: Omit<import('./ocr.js').OcrResult, 'page'>
  page: number
  userUnit?: number
  label: string | null
  rotation: Rotation
  /** CropBox clipped to MediaBox, as PDF.js reports it. */
  view: PdfBox
  /** Displayed size in points after /Rotate. */
  size: PdfPageSize
  status: 'extracted'
  /**
   * Present only when `text` is not known to be the whole page: it shows text in a font PDF.js could not load (often a
   * Chinese font that needs `cMapUrl`), an annotation on it shows text (a filled form field, a note, a stamp; not the
   * description of a link), or its operator list or annotations could not be read. PDF.js reports none of these. The page is
   * uncertain and coverage is partial.
   * Also present when `text` is known to be wrong or not on the page: a glyph has a control character, U+FFFD, a noncharacter or
   * a private-use character inside a word; an Indic vowel sign follows no letter; one glyph holds two right-to-left letters,
   * which PDF.js swaps; the drawing instructions stop inside a text block; text is in a hidden layer; a redaction mark is
   * visible; or the file is a form that only an XFA reader can show. `evidence: 'strict'` adds its own signs.
   */
  incompleteText?: true
  text: string
  spans: PdfSpan[]
  /**
   * Code point offsets of the spaces in `text` that the page does not paint: PDF.js wrote them for a gap, as in a heading with
   * wide letter spacing. Present only when there are any. Not part of `extractionId`. A space that is not listed can still be
   * one, when the operators do not show it. applyOcrResults() removes the list with the text.
   */
  inferredSpaces?: number[]
  /** Present only with `evidence: 'report'` or `'strict'`. Not part of `extractionId`. applyOcrResults() removes it. */
  evidence?: PdfPageEvidence
  /**
   * Present only with `annotationText: true`; [] when nothing is shown, left out when the annotations could not be read. In the
   * order of PDF.js. Never part of `text`, `extractionId` or a search.
   */
  annotations?: PdfAnnotationText[]
}
/**
 * noText: no text layer (a scan) or white space only. limit: past maxPages or maxCharsPerPage. malformedText: a lone
 * surrogate in PDF.js text. error: PDF.js failed, or a page box or text quad is not finite or past 3.403e38.
 */
export type ExtractionGapReason = 'noText' | 'limit' | 'malformedText' | 'error'
/** A page without usable text. Its text is '' and spans is empty; geometry is null when the page was not loaded. */
export type UnextractedPage = {
  page: number
  userUnit?: number
  label: string | null
  rotation: Rotation | null
  view: PdfBox | null
  size: PdfPageSize | null
  status: 'needsExtraction'
  reason: ExtractionGapReason
  text: string
  spans: PdfSpan[]
  /** Only with `annotationText: true` and the reason `noText`: a page can hold nothing but a filled form. */
  annotations?: PdfAnnotationText[]
}
export type PdfPageMap = ExtractedPage | UnextractedPage
export type PdfExtraction = {
  extractionId: string
  pageCount: number
  /** True when maxPages stopped extraction early. */
  truncated: boolean
  /** Physical pages without usable text, ascending. */
  needsExtraction: number[]
  pages: PdfPageMap[]
}
/** A plain object; inherited and unknown keys throw 'invalid options'. */
export type ExtractOptions = {
  /** Set false to reproduce legacy uniform interpolation. */
  glyphMetrics?: boolean
  /** 1..100000, default 1000. Later pages become gaps with reason 'limit'. */
  maxPages?: number
  /** 1..10000000, default 1000000. A longer page becomes a gap with reason 'limit'. */
  maxCharsPerPage?: number
  /**
   * Default false: one line that does not match its operator makes the whole page approximate. With true each text item is
   * decided by itself, also when it holds many operators or a part of one. Only an item whose glyphs are all painted within
   * 0.5 pt of where it says they are gets `glyph` boxes.
   */
  mergedRuns?: boolean
  /**
   * Default 'off'. 'report' adds `page.evidence`. 'strict' also gives a page `incompleteText` when it has invisible text, a
   * drawn stamp, or pictures on a quarter of it or more. Only that changes `extractionId`.
   */
  evidence?: 'off' | 'report' | 'strict'
  /** Default false. Add `page.annotations`: the text that fields and notes show. The page stays `incompleteText`. */
  annotationText?: boolean
}
/** What extractPdfBytes() throws for a file it cannot read. The message is always 'invalid PDF'. */
export type InvalidPdfError = Error & {code: 'passwordRequired' | 'invalidPdf'}
export type PdfIdentity = Omit<Source, 'pages'>
export type NeedsExtraction = {status: 'needsExtraction'; pages: number[]}
export type HighlightBox = {
  geometryPrecision: 'glyph' | 'uniform-fallback'
  /** Only on fallback boxes. A split ligature still covers the entire glyph. */
  precisionReason?: PrecisionReason
  approximated: boolean
  start: number
  end: number
  pdf: PdfBox
  normalized: NormalizedBox
  visibility: 'visible' | 'partial' | 'hidden'
}
export type Highlight = {status: 'highlighted'; page: number; rotation: Rotation; size: PdfPageSize; boxes: HighlightBox[]}

/** Import pdfjs-dist on demand. Rejects with 'pdfjs-dist is not installed' or 'pdfjs-dist failed to load'. */
export function loadPdfJs(): Promise<PdfJsLike>
/**
 * Open PDF bytes with PDF.js, extract, then destroy. Any Uint8Array works, including a Node.js Buffer; the bytes are
 * copied into a private plain Uint8Array. Rejects with 'invalid PDF data', 'invalid options',
 * 'pdfjs-dist is not installed', 'pdfjs-dist failed to load', 'invalid PDF' (malformed, encrypted, no pages, or any
 * PDF.js error) or 'page limit exceeded'. An 'invalid PDF' error is an InvalidPdfError: its `code` is 'passwordRequired' when
 * PDF.js asked for a password, else 'invalidPdf'. To ask for a password, open the file with PDF.js yourself and pass the document
 * to extractPdf(): see docs/INTEGRATION.md.
 */
export function extractPdfBytes(data: Uint8Array, options?: ExtractOptions): Promise<PdfExtraction>
/** Extract from a loaded PDF.js document. Rejects with 'invalid options', 'invalid PDF document' or 'page limit exceeded'. */
export function extractPdf(pdfDocument: PdfDocumentLike, options?: ExtractOptions): Promise<PdfExtraction>
/**
 * Core Source for an extraction ('' for gaps). `identity` is a plain object with only scope, id and version.
 * Throws 'invalid extraction' or 'invalid document'.
 */
export function pdfSource(extraction: PdfExtraction, identity: PdfIdentity): Source
/**
 * resolve() that returns needsExtraction instead of concluding from pages without text. Throws 'invalid extraction',
 * 'invalid document', 'wrong document' or 'invalid anchor'.
 */
export function resolvePdf(ref: PdfAnchor, extraction: PdfExtraction, identity: PdfIdentity): PdfValidation
export function resolvePdf(ref: Anchor, extraction: PdfExtraction, identity: PdfIdentity): ResolveResult | NeedsExtraction
/**
 * Boxes for a code point range. Every output number is finite: a view or quad coordinate past the largest PDF real
 * (3.403e38, ISO 32000-1 Annex C) throws 'invalid extraction'. Throws 'invalid extraction', 'invalid coordinates' or
 * 'invalid range'.
 */
export function highlight(extraction: PdfExtraction, range: Range): Highlight | NeedsExtraction

export type PdfCoverage = {
  readonly extractionId: string
  readonly pageCount: number
  readonly coverage: 'partial' | 'complete'
  readonly missingPages: readonly number[]
  readonly uncertainPages: readonly number[]
  /**
   * True when every page was read and the text holds the quote as one exact character sequence. A copy that breaks to a new
   * line, or differs in any character, is another sequence and is not counted. Neither is text inside a picture.
   */
  readonly uniquenessProven: boolean
  /** True when the text that was read holds the exact quote more than once. */
  readonly multipleMatches: boolean
}
export type PdfCandidate = Readonly<RelocationCandidate & PdfCoverage & {quote: string; candidateId: string}>
/**
 * Places that hold the text in any layout, by the rules of relocatePdfReflow(): the exact copies, and copies whose lines, hyphens,
 * ligatures or pages differ. More than `candidates` when a copy breaks to a new line. `truncated`: there can be more.
 */
export type PdfLayoutCopies = {readonly count: number; readonly truncated: boolean}
export type PdfReview = Readonly<Omit<RelocationReview, 'status' | 'candidates'> & PdfCoverage & {
  status: RelocationReview['status'] | 'needsExtraction'; candidates: readonly PdfCandidate[]
  /** Only with the option `layoutCopies`. */
  layoutCopies?: PdfLayoutCopies
}>
export type PdfAnchor = Readonly<Anchor & PdfCoverage & {decisionId: string}>
export type PdfConfirmation = PdfCoverage & {readonly status: 'confirmed'; readonly anchor: PdfAnchor}
export type ReviewReason = 'humanSelectionRequired' | 'sourceRevisionChanged' | 'wrongDocument' | 'truncatedPages' |
  'extractionChanged' | 'coverageChanged' | 'duplicateQuoteRevealed' | 'staleCandidate'
export type ReopenReview = {readonly status: 'reopenReview'; readonly reasons: readonly ReviewReason[]}
export type PdfValidation = ReopenReview | (PdfCoverage & {readonly status: 'valid'; readonly anchor: PdfAnchor})
export type PdfRelocateOptions = RelocateOptions & {
  /**
   * Also list the exact occurrences when the anchor comes from this same revision: for a first confirmation, and for a
   * new decision after the reading changed. The place it came from is one of them; compare `from`. Default false.
   */
  includeSameRevision?: boolean
  /**
   * Add `layoutCopies` to the review. `uniquenessProven` keeps its meaning, one exact character sequence. A candidate does not
   * carry the count, so a decision does not bind it. It searches the whole text once more for each anchor. Default false.
   */
  layoutCopies?: boolean
}
/**
 * List exact candidates in one extraction, with its coverage. With `includeSameRevision` the result is always a PdfReview:
 * `candidate`, `ambiguous`, `missing` or `needsExtraction`. To learn why a saved decision ended, use
 * revalidatePdfConfirmation(). Throws 'invalid extraction', 'invalid document', 'wrong document', 'invalid anchor',
 * 'invalid confirmation' or 'invalid options'.
 */
export function relocatePdf(ref: Anchor, extraction: PdfExtraction, identity: PdfIdentity,
  options: PdfRelocateOptions & {includeSameRevision: true}): PdfReview
export function relocatePdf(ref: PdfAnchor, extraction: PdfExtraction, identity: PdfIdentity, options?: PdfRelocateOptions): PdfReview | ReopenReview
export function relocatePdf(ref: Anchor, extraction: PdfExtraction, identity: PdfIdentity, options?: PdfRelocateOptions): PdfReview
/**
 * Accept one listed candidate after a person chose it, also one from the anchor's own revision. A candidate that was
 * changed, or that was listed for another reading, gives `reopenReview`. A key other than `humanSelected` in `action` throws
 * 'invalid options'; confirmPdfReflow() answers `reopenReview` there.
 */
export function confirmPdfRelocation(ref: Anchor, extraction: PdfExtraction, identity: PdfIdentity, choice: PdfCandidate,
  action: {humanSelected: true}): PdfConfirmation | ReopenReview
export function revalidatePdfConfirmation(decision: PdfConfirmation, extraction: PdfExtraction, identity: PdfIdentity): PdfValidation
export function serializePdfAnchor(anchor: PdfAnchor): string
export function deserializePdfAnchor(json: string): PdfAnchor
export function verifyPdfAnchor(anchor: PdfAnchor, extraction: PdfExtraction, identity: PdfIdentity): PdfValidation
export const evaluateConfirmationStatus: typeof revalidatePdfConfirmation
export type ConfirmationRecord = Readonly<{sequence: number} & (
  {type: 'confirmed'; decision: PdfConfirmation} | {type: 'invalidated'; decisionId: string; result: ReopenReview})>
export class DecisionLog {
  get entries(): readonly ConfirmationRecord[]
  record(value: PdfConfirmation): void
  evaluate(extraction: PdfExtraction, identity: PdfIdentity): PdfValidation
}

type ReflowCoverage = Omit<PdfCoverage, 'uniquenessProven'> & {readonly uniquenessProven: false}
export type PdfReflowSuggestion = ReflowSuggestion & ReflowCoverage & {readonly suggestionId: string}
export type PdfReflowReview = Omit<ReflowReview, 'status' | 'suggestions'> & ReflowCoverage & {
  readonly status: ReflowReview['status'] | 'needsExtraction'; readonly suggestions: readonly PdfReflowSuggestion[]
}
export type PdfReflowOptions = RelocateOptions & {
  originExtraction?: PdfExtraction
  contextHint?: {prefix?: string; suffix?: string}
  includeSameRevision?: boolean
  /**
   * Let a space of `page.inferredSpaces` also mean nothing, so `SPACED` finds `S P A C E D`; the suggestion then has the
   * transform `inferred-space`. A painted space always stays, and two numbers are never joined. Throws 'invalid extraction'
   * for a list that does not point at spaces. confirmPdfReflow() and revalidatePdfReflow() need no option. Default false.
   */
  inferredSpaces?: boolean
}
export type PdfReflowConfirmation = ReflowConfirmation & ReflowCoverage & {readonly decisionId: string}
export type PdfReflowValidation = ReopenReview | (ReflowCoverage & {readonly status: 'valid'; readonly decision: PdfReflowConfirmation})
export function relocatePdfReflow(ref: Anchor | AnchorSpan, extraction: PdfExtraction, identity: PdfIdentity, options?: PdfReflowOptions): PdfReflowReview
export function confirmPdfReflow(ref: Anchor | AnchorSpan, extraction: PdfExtraction, identity: PdfIdentity, choice: PdfReflowSuggestion,
  action: {humanSelected: true}): PdfReflowConfirmation | ReopenReview
export function revalidatePdfReflow(decision: PdfReflowConfirmation, extraction: PdfExtraction, identity: PdfIdentity): PdfReflowValidation

/** Like resolvePdf for each anchor on one extraction snapshot. A sparse or non-array list throws 'invalid batch'. */
export function resolvePdfBatch(refs: readonly PdfAnchor[], extraction: PdfExtraction, identity: PdfIdentity): PdfValidation[]
export function resolvePdfBatch(refs: readonly Anchor[], extraction: PdfExtraction, identity: PdfIdentity): (ResolveResult | NeedsExtraction | PdfValidation)[]
/** Like relocatePdf for each anchor, with a separate candidate limit for each. */
export function relocatePdfBatch(refs: readonly Anchor[], extraction: PdfExtraction, identity: PdfIdentity,
  options: PdfRelocateOptions & {includeSameRevision: true}): PdfReview[]
export function relocatePdfBatch(refs: readonly Anchor[], extraction: PdfExtraction, identity: PdfIdentity,
  options?: PdfRelocateOptions): (PdfReview | ReopenReview)[]
/** Like revalidatePdfConfirmation for each decision. Invalid decisions reopen independently. */
export function revalidatePdfBatch(decisions: readonly PdfConfirmation[], extraction: PdfExtraction, identity: PdfIdentity): PdfValidation[]
