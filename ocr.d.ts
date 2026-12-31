import type {PdfExtraction, PdfQuad} from './pdf.js'
export interface OcrSpan {
  start: number
  end: number
  confidence: number
  /** Omit when geometry is unavailable. All eight coordinates must be present. */
  quad?: PdfQuad
  dir?: 'ltr' | 'rtl' | 'ttb'
}
export interface OcrResult {
  page: number
  text: string
  confidence: number
  ambiguities: readonly string[]
  spans: readonly OcrSpan[]
}
/**
 * A page with a new text loses `inferredSpaces`, `evidence` and `incompleteText`: they describe the old one. `annotations` stay.
 * Throws 'invalid OCR result' if any page, span or supplied quad is invalid.
 */
export function applyOcrResults(extraction: PdfExtraction, results: readonly OcrResult[]): PdfExtraction
/** The returned adapter rejects with 'OCR failed' on recognition or validation failure. */
export function createOcrAdapter(recognize: (page: number) => OcrResult | Promise<OcrResult>):
  (extraction: PdfExtraction) => Promise<PdfExtraction>
