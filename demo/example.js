import {anchor} from '../index.js'
import {extractPdf} from '../pdf.js'
import {syntheticPdf} from '../fixtures/synthetic-pdf.js'
import {overlayRects, renderPdfPage} from '../viewer.js'

export const identity = {scope: 'example', id: 'estuary-survey', version: '2'}
const quotes = ['Salinity held at 32 ppt.', 'The inlet was calm.', 'Kelp covered the rocks.']
const original = {...identity, version: '1', pages: [quotes.join('\n')]}
export const anchors = quotes.map(quote => {
  const start = original.pages[0].indexOf(quote) // The synthetic report uses only ASCII.
  return anchor(original, {page: 1, start, end: start + quote.length})
})

const width = 476, height = 342
const mediaBox = [0, 0, width, height]
const line = (y, size, text) => ({x: 36, y, size, text})
const report = [
  line(302, 11, 'COASTAL OBSERVATORY / FIELD NOTES / 01'),
  line(253, 28, 'Estuary survey'),
  line(227, 13, 'North inlet / Station A / 08:00'),
  line(181, 11, '01 WATER SAMPLE'),
  line(156, 18, quotes[0]),
  line(135, 13, 'Both instruments returned the same reading.'),
  line(92, 11, '02 SURFACE CONDITIONS'),
  line(67, 18, quotes[1]),
  line(46, 13, 'No wind was recorded during this pass.'),
]
const scan = [
  line(302, 11, 'COASTAL OBSERVATORY / LOGBOOK / 02'),
  line(253, 28, 'Afternoon log'),
  line(227, 13, 'South pier / Station B / 15:00'),
  line(181, 11, '03 REPEAT SAMPLE'),
  line(156, 18, quotes[0]),
  line(135, 13, 'This reading was copied into the station log.'),
  line(67, 12, 'Transcribed from the afternoon notes.'),
]

// The offline fixture uses a monospaced SVG text layer. Each ASCII glyph
// advances by exactly the same number of points in the SVG and extraction.
const advance = row => row.size * 0.6
const extent = row => advance(row) * row.text.length
function fixtureDocument() {
  return {
    numPages: 2,
    async getPage(page) {
      return {
        view: mediaBox,
        async getTextContent() {
          return {items: (page === 1 ? report : []).map(row => ({
            str: row.text, width: extent(row), height: row.size,
            advances: Array(row.text.length).fill(advance(row)),
            transform: [row.size, 0, 0, row.size, row.x, row.y], hasEOL: true,
          }))}
        },
      }
    },
  }
}

export function simulatedOcr() {
  const confidence = 1 // Exact synthetic transcript; no uncertain page remains.
  let text = ''
  const spans = scan.map(row => {
    const {x, y, size} = row
    const start = text.length, right = x + extent(row), top = y + size * 0.8, bottom = y - size * 0.2
    text += row.text + '\n'
    return {start, end: text.length - 1, confidence, quad: [x, bottom, right, bottom, right, top, x, top]}
  })
  return {page: 2, text, confidence, spans, ambiguities: []}
}

export async function loadExample() {
  if (!new URLSearchParams(location.search).has('svg')) {
    let task
    try {
      const {available} = await (await fetch('/demo/peer.json')).json()
      if (available) {
        const pdf = await import('/pdf.mjs')
        pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs'
        // Page two has only a tiny image marker. OCR below is an invented transcript,
        // not text recognized from that image. No uploaded or remote document is used.
        const data = syntheticPdf({mediaBox, pages: [{lines: report}, {image: [432, 29, 12, 12]}]})
        task = pdf.getDocument({data, disableWorkerRendering: true, useSystemFonts: true})
        const doc = await task.promise
        const extraction = await extractPdf(doc)
        if (!extraction.pages[0].text) throw new Error('No PDF text')
        const canvases = []
        for (const page of [1, 2]) {
          const canvas = document.createElement('canvas')
          await renderPdfPage(await doc.getPage(page), canvas, 3)
          canvases.push(canvas)
        }
        return {extraction, canvases}
      }
    } catch {
      // The optional renderer or its browser features may be unavailable.
    } finally {
      await task?.destroy().catch(() => {})
    }
  }
  return {extraction: await extractPdf(fixtureDocument()), canvases: []}
}

function svg(tag, attrs, text = '') {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  node.textContent = text
  return node
}

export function showPage(paper, extraction, canvases, page, candidates) {
  const layer = svg('svg', {viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true'})
  const {text} = extraction.pages[page - 1]
  const canvas = canvases[page - 1]
  paper.replaceChildren(...(canvas ? [canvas] : []), layer)
  const placeholder = 'No text layer. Request simulated OCR to read this page.'
  paper.setAttribute('aria-label', `Page ${page}: ${text || placeholder}`)
  if (!text) {
    layer.append(svg('text', {x: 36, y: 158, 'font-size': 24}, 'Image-only page'),
      svg('text', {x: 36, y: 190, 'font-size': 14}, placeholder))
    return 'No text layer'
  }
  if (!canvas || page === 2) {
    for (const row of page === 1 ? report : scan) {
      layer.append(svg('text', {x: row.x, y: height - row.y, 'font-size': row.size,
        'font-family': 'monospace', textLength: extent(row), lengthAdjust: 'spacingAndGlyphs'}, row.text))
    }
  }
  const rects = candidates.filter(c => c.page === page).flatMap(c => overlayRects(extraction, c))
  for (const rect of rects) {
    layer.append(svg('rect', {x: rect.x, y: rect.y, width: rect.width, height: rect.height, rx: 2}))
  }
  if (!rects.length) return 'No match on this page'
  return rects.some(rect => rect.approximated) ? 'Approximate highlight' : 'Glyph highlight'
}
