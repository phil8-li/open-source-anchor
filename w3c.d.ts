import type {Anchor, AnchorSpan, Source} from './index.js'

/**
 * Unit of TextPositionSelector numbers. 'code-point' is the W3C Web Annotation rule and equals core offsets.
 * 'utf-16' uses UTF-16 code units (JavaScript string indexes), as many DOM-based tools do.
 */
export type CoordinateUnit = 'code-point' | 'utf-16'

/** JSON-LD context of the W3C Web Annotation Data Model. */
export const W3C_CONTEXT: 'http://www.w3.org/ns/anno.jsonld'

export interface TextQuoteSelector {
  type: 'TextQuoteSelector'
  exact: string
  prefix?: string
  suffix?: string
  /** An IRI: non-blank, no white space or control characters. */
  id?: string
}
export interface TextPositionSelector {
  type: 'TextPositionSelector'
  start: number
  end: number
  /** An IRI: non-blank, no white space or control characters. */
  id?: string
}
export type TextSelector = TextQuoteSelector | TextPositionSelector

/** One or more non-blank strings (the W3C model allows 0 or more values; an empty array is rejected). */
export type OneOrMore = string | readonly [string, ...string[]]
/**
 * A described page resource (W3C External Web Resource). Only `id` is read; the descriptive properties are validated
 * and ignored. Any other key, such as `state` or `selector`, throws 'unsupported selector'.
 */
export interface WebResource {
  id: string
  type?: OneOrMore
  format?: OneOrMore
  language?: OneOrMore
  processingLanguage?: OneOrMore
  textDirection?: OneOrMore
  accessibility?: OneOrMore
  rights?: OneOrMore
  canonical?: OneOrMore
  via?: OneOrMore
}
/**
 * The subset of a W3C SpecificResource this adapter reads. One page resource, one or two text selectors.
 * Array entries must be own elements, including the page resources and descriptive properties.
 * On import every object must be plain (object literal, JSON or null prototype): only own keys count, and any key not
 * listed here throws 'unsupported selector'. `id`, `purpose`, `styleClass` and `@context` are validated, then ignored.
 */
export interface SpecificResource {
  type: 'SpecificResource'
  source: string | WebResource
  selector: TextSelector | readonly [TextSelector] | readonly [TextSelector, TextSelector]
  /** An IRI: non-blank, no white space or control characters. */
  id?: string
  purpose?: OneOrMore
  styleClass?: OneOrMore
  /** IRIs only; an inline JSON-LD context object throws 'unsupported selector'. */
  '@context'?: OneOrMore
}
/** What toSpecificResource() writes: the page IRI, then a quote selector and a position selector. */
export interface ExportedSpecificResource {
  type: 'SpecificResource'
  source: string
  selector: [TextQuoteSelector, TextPositionSelector]
}

/** Options are plain objects; inherited and unknown keys throw 'invalid options'. */
export type ToSpecificResourceOptions = {
  graphemeSafe?: boolean
  /** Distinct IRIs, one per physical page of this revision, in page order. */
  resources: readonly string[]
  unit?: CoordinateUnit
  /** Write TextQuoteSelector prefix/suffix. Default false: no surrounding text. */
  includeContext?: boolean
  /** Code points of prefix and suffix when includeContext is true. 0..1000, default 32. */
  maxContextChars?: number
}
export type FromSpecificResourceOptions = {
  resources: readonly string[]
  unit?: CoordinateUnit
  /** Expected physical page; a different page resource throws 'page mismatch'. */
  page?: number
}
export type SelectorResult =
  | {status: 'anchored'; anchor: Anchor}
  | {status: 'conflict' | 'missing' | 'ambiguous'}

/** `${base}#page=N` for N = 1..pageCount (RFC 8118 PDF fragment). Throws 'invalid resources'. */
export function pageResources(base: string, pageCount: number): string[]
/** Throws 'invalid coordinates' past the end of the text. */
export function toUtf16Offset(text: string, codePointOffset: number): number
/** Throws 'invalid coordinates' past the end or inside a surrogate pair. */
export function toCodePointOffset(text: string, utf16Offset: number): number
/**
 * Describe a verified anchor as a SpecificResource. Throws 'invalid document', 'wrong document', 'invalid anchor',
 * 'invalid unit', 'invalid options', 'invalid resources', 'version mismatch' or 'stale anchor'.
 */
export function toSpecificResource(ref: AnchorSpan, doc: Source, options: ToSpecificResourceOptions): ResourceList
export function toSpecificResource(ref: Anchor, doc: Source, options: ToSpecificResourceOptions): ExportedSpecificResource
/**
 * Read a single target into an anchor or an ordered List into a span. For JSON of unknown shape,
 * check status === 'anchored' and then 'span' in result before accessing the selection.
 * With a quote, any disagreement with the page is 'conflict', including a position past the page end or inside a
 * surrogate pair in the declared unit. A position alone that does not fit throws 'invalid coordinates'.
 * Throws 'invalid document', 'invalid unit', 'invalid options', 'invalid resources', 'invalid selector',
 * 'unsupported selector', 'selector spans resources', 'unknown resource', 'page mismatch', 'invalid coordinates' or
 * 'invalid range'.
 */
export function fromSpecificResource<const Target>(target: Target, doc: Source, options: FromSpecificResourceOptions):
  Target extends ResourceList ? SpanResult :
  Target extends SpecificResource | readonly [SpecificResource] ? SelectorResult : SelectorResult | SpanResult
export type ResourceList = {type: 'List'; total: number; items: ExportedSpecificResource[]; lossy: false; warnings: []}
export type Unsupported = {status: 'unsupported'; lossy: true; warnings: string[]}
export type SpanResult = Unsupported | ({lossy: false; warnings: []} & ({status: 'anchored'; span: AnchorSpan} | {status: 'conflict'}))
export interface RangeTarget {
  type: 'SpecificResource'
  source: string
  selector: {type: 'RangeSelector'; startSelector: TextPositionSelector; endSelector: TextPositionSelector}
  lossy: true
  warnings: string[]
}
export function toRangeSelector(ref: Anchor | AnchorSpan, doc: Source, options: ToSpecificResourceOptions): RangeTarget | Unsupported
export function fromRangeSelector(target: unknown, doc: Source, options: FromSpecificResourceOptions):
  Unsupported | (SelectorResult & {lossy: true; warnings: string[]})
