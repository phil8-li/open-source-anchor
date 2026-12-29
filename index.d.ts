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
