// Mount the full PDF quotation review desk in ~20 lines using the public entry points.
import {applyOcrResults} from 'open-source-anchor/ocr'
import {extractPdf} from 'open-source-anchor/pdf'
import {createReviewViewer} from 'open-source-anchor/viewer'
import {document as identity, loadSample, quotes, simulatedOcr} from './sample.js'

const source = await loadSample()
const pdfDoc = source.pdf ? await source.pdfjs.getDocument({data: source.pdf, isEvalSupported: false, verbosity: 0}).promise : undefined
let extraction = source.extraction ?? await extractPdf(pdfDoc)

const viewer = createReviewViewer(document.getElementById('viewer'), {
  extraction,
  ...(pdfDoc ? {pdfDocument: pdfDoc} : {}),
  document: identity,
  quotes,
  async onRequestOcr(pages) {
    if (!pages.includes(2)) return
    await new Promise(resolve => setTimeout(resolve, 250))
    extraction = applyOcrResults(extraction, [simulatedOcr()])
    return extraction
  },
})
await viewer.ready
document.documentElement.dataset.ready = 'true'
