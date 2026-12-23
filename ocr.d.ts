import type {PdfExtraction, PdfQuad} from './pdf.js'
export interface OcrSpan {
  start: number
  end: number
  confidence: number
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
export function applyOcrResults(extraction: PdfExtraction, results: readonly OcrResult[]): PdfExtraction
export function createOcrAdapter(recognize: (page: number) => OcrResult | Promise<OcrResult>):
  (extraction: PdfExtraction) => Promise<PdfExtraction>
