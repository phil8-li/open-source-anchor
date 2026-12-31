/**
 * One immutable source revision. Each page is a separate string; physical pages start at 1.
 * Every field is read once per call. Source fields may be inherited. Each page must be an own array element.
 */
export type Source = {scope: string; id: string; version: string; pages: readonly string[]}
/** Zero-based, end-exclusive Unicode code point offsets within one physical page. */
export type Range = {page: number; start: number; end: number}
export type Anchor = Range & Omit<Source, 'pages'> & {quote: string}
export type ResolveResult =
  | {status: 'verified' | 'conflict' | 'missing' | 'ambiguous'}
  | {status: 'candidate'; candidate: Range}

/** Validate a range and capture its exact quote. Throws 'invalid document', 'invalid coordinates' or 'invalid range'. */
export function anchor(doc: Source, range: Range): Anchor
/** Check an anchor against a revision. Throws 'invalid document', 'wrong document' or 'invalid anchor'. */
export function resolve(ref: Anchor, doc: Source): ResolveResult
/** UTF-16 code unit offset of a code point offset in text. Throws 'invalid coordinates' past the end or for invalid input. */
export function toUtf16Offset(text: string, codePointOffset: number): number
/** Code point offset of a UTF-16 code unit offset in text. Throws 'invalid coordinates' past the end, inside a surrogate pair, or for invalid input. */
export function toCodePointOffset(text: string, utf16Offset: number): number

// SA-07 reviewable relocation

/** A plain object (object literal, JSON or null prototype); inherited and unknown keys throw 'invalid options'. */
export type RelocateOptions = {
  /** Add prefix/suffix (and their truncation flags) to every candidate. Default false: no surrounding text. */
  includeContext?: boolean
  /** Code points of context on each side when includeContext is true. 0..1000, default 32. */
  maxContextChars?: number
  /** Most candidates returned. 1..1000, default 10. `truncated` says when more exist. */
  maxCandidates?: number
}
/** The stored anchor position a review started from. */
export type RelocationOrigin = {version: string; page: number; start: number; end: number}
/** Text around a candidate on its page, in code points. relocate() adds all four fields or none. */
export type RelocationContext = {prefix: string; suffix: string; prefixTruncated: boolean; suffixTruncated: boolean}
/** A candidate without context: none of the four context fields is present. */
export type NoRelocationContext = {prefix?: never; suffix?: never; prefixTruncated?: never; suffixTruncated?: never}
/**
 * One exact occurrence in the reviewed revision. The context fields exist only when includeContext was true, and then
 * all four exist: confirmRelocation() throws 'invalid confirmation' for a partial set.
 */
export type RelocationCandidate = Range & {
  scope: string
  id: string
  version: string
  from: RelocationOrigin
} & (RelocationContext | NoRelocationContext)
export type RelocationStatus = 'verified' | 'conflict' | 'candidate' | 'ambiguous' | 'missing'
export type RelocationReview = {
  /** Same vocabulary as resolve(). Never 'verified' for another revision, whatever the match. */
  status: RelocationStatus
  scope: string
  id: string
  /** The reviewed revision. */
  version: string
  from: RelocationOrigin
  candidates: RelocationCandidate[]
  truncated: boolean
}
export type RelocationConfirmation = {status: 'confirmed'; anchor: Anchor}

/** List exact candidates for review. Throws 'invalid document', 'wrong document', 'invalid anchor' or 'invalid options'. */
export function relocate(ref: Anchor, doc: Source, options?: RelocateOptions): RelocationReview
/**
 * Accept one reviewed candidate after a person chose it. The choice must be a plain object (object literal, JSON or
 * null prototype) with only candidate fields, each read once. Throws 'invalid document', 'wrong document',
 * 'invalid anchor', 'invalid confirmation', 'revision mismatch', 'candidate mismatch' or 'context mismatch' instead of
 * returning a partial result.
 */
export function confirmRelocation(ref: Anchor, doc: Source, choice: RelocationCandidate): RelocationConfirmation

export type SpanBoundary = {page: number; offset: number}
/** A continuous selection with one own segment per page. Resolution checks a single snapshot of the segments. */
export type AnchorSpan = Readonly<Omit<Source, 'pages'> & {segments: readonly Anchor[]}>
export function anchorSpan(doc: Source, range: {start: SpanBoundary; end: SpanBoundary}): AnchorSpan
export function resolveSpan(span: AnchorSpan, doc: Source): {status: 'verified' | 'conflict' | 'reviewRequired'}

/**
 * 'ligature': one character stands for several letters, or for one joined letter, and the other text has the plain letters.
 * Read are the Latin ligatures U+FB00 to U+FB06, the Hebrew U+FB4F and the Arabic presentation forms, such as U+FEFB for lam-alef.
 */
export type ReflowTransform = 'line-break' | 'whitespace' | 'hyphen-join' | 'ligature' | 'page-break' | 'skipped-header-footer' | 'skipped-footnote' |
  /** Only from relocatePdfReflow() with `inferredSpaces: true`: a space that PDF.js made from a gap was read as nothing. */
  'inferred-space'
/** Exact text at one place. */
export type ReflowSegment = Range & {quote: string}
export type ReflowOrigin = {version: string; segments: readonly ReflowSegment[]}
/** Text left out between two segments. `origin` ranges are in the old revision, `revision` ranges in the reviewed one. */
export type ReflowSkip = Range & {side: 'origin' | 'revision'; kind: 'header-footer' | 'footnote'}
export type ContextAgreement = 'both' | 'prefix' | 'suffix' | 'none' | 'not-checked'
export type ReflowSuggestion = Readonly<{
  scope: string; id: string; version: string
  from: ReflowOrigin
  segments: readonly ReflowSegment[]
  /** Distinct, in the order of the ReflowTransform union. Empty when the text is unchanged. */
  transforms: readonly ReflowTransform[]
  skipped: readonly ReflowSkip[]
  contextAgreement: ContextAgreement
} & (RelocationContext | NoRelocationContext)>
export type RelocateReflowOptions = RelocateOptions & {
  unreadPages?: readonly number[]
  /** The old revision, to break ties by its surrounding text. Not together with contextHint. */
  origin?: Source
  contextHint?: {prefix?: string; suffix?: string}
}
export type ReflowReview = Readonly<{
  status: 'suggested' | 'none' | 'sameRevision'
  scope: string; id: string; version: string
  from: ReflowOrigin
  suggestions: readonly ReflowSuggestion[]
  truncated: boolean
}>
export type ReflowConfirmation = Readonly<{
  status: 'confirmed'; method: 'reflow'
  scope: string; id: string; version: string
  from: ReflowOrigin
  transforms: readonly ReflowTransform[]
  skipped: readonly ReflowSkip[]
  /** Each one is an exact anchor in the new revision. */
  segments: readonly Anchor[]
  /** Present for exactly one segment. */
  anchor?: Anchor
  /** Present for two or more segments when nothing lies between them. */
  span?: AnchorSpan
}>
export function relocateReflow(ref: Anchor | AnchorSpan, doc: Source, options?: RelocateReflowOptions): ReflowReview
export function confirmReflow(ref: Anchor | AnchorSpan, doc: Source, choice: ReflowSuggestion,
  options?: {unreadPages?: readonly number[]}): ReflowConfirmation

/** Like resolve for each anchor, in order, on one source snapshot. A sparse or non-array list throws 'invalid batch'. */
export function resolveBatch(refs: readonly Anchor[], doc: Source): ResolveResult[]
/** Like relocate for each anchor, with independent results and a per-anchor candidate limit. */
export function relocateBatch(refs: readonly Anchor[], doc: Source, options?: RelocateOptions): RelocationReview[]
