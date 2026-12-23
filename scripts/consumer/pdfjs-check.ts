// Type check against the real pdfjs-dist declarations: a PDF.js PDFDocumentProxy fits PdfDocumentLike.
// Compiled only when the consumer check runs with --pdfjs (pdfjs-dist installed in the consumer).
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import {extractPdf, highlight} from 'open-source-anchor/pdf'
import type {PdfDocumentLike, PdfExtraction} from 'open-source-anchor/pdf'

export async function check(data: Uint8Array): Promise<PdfExtraction> {
  const task = pdfjs.getDocument({data: data.slice()})
  try {
    const proxy = await task.promise
    const like: PdfDocumentLike = proxy
    const extraction = await extractPdf(like)
    highlight(extraction, {page: 1, start: 0, end: 1})
    return extraction
  } finally {
    await task.destroy()
  }
}

import {renderPdfPage} from 'open-source-anchor/viewer'
export function render(page: pdfjs.PDFPageProxy, canvas: HTMLCanvasElement) {
  return renderPdfPage(page, canvas)
}
