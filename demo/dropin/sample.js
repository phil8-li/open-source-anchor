// Synthetic two-page field-notes PDF and simulated OCR for the drop-in viewer demo.
import {anchor} from 'open-source-anchor'
import {extractPdf} from 'open-source-anchor/pdf'
import {syntheticPdf} from '../../fixtures/synthetic-pdf.js'

const WIDTH = 476
const HEIGHT = 342
const MEDIA_BOX = [0, 0, WIDTH, HEIGHT]
const line = (y, size, text) => ({x: 36, y, size, text})

export const document = {scope: 'example', id: 'estuary-survey', version: '2'}
const texts = ['Salinity held at 32 ppt.', 'The inlet was calm.', 'Kelp covered the rocks.']
const revision1 = {...document, version: '1', pages: [texts.join('\n')]}
export const quotes = texts.map((text, i) => {
  const start = revision1.pages[0].indexOf(text)
  return {id: `q-${i + 1}`, ref: anchor(revision1, {page: 1, start, end: start + text.length})}
})

const page1Lines = [
  line(302, 11, 'COASTAL OBSERVATORY / FIELD NOTES / 01'),
  line(253, 28, 'Estuary survey'),
  line(227, 13, 'North inlet / Station A / 08:00'),
  line(181, 11, '01 WATER SAMPLE'),
  line(156, 18, texts[0]),
  line(135, 13, 'Both instruments returned the same reading.'),
  line(92, 11, '02 SURFACE CONDITIONS'),
  line(67, 18, texts[1]),
  line(46, 13, 'No wind was recorded during this pass.'),
]

const page2Lines = [
  line(302, 11, 'COASTAL OBSERVATORY / LOGBOOK / 02'),
  line(253, 28, 'Afternoon log'),
  line(227, 13, 'South pier / Station B / 15:00'),
  line(181, 11, '03 REPEAT SAMPLE'),
  line(156, 18, texts[0]),
  line(135, 13, 'This reading was copied into the station log.'),
  line(76, 12, 'Scanned page without an embedded text layer.'),
]

const advance = row => row.size * 0.56
const extent = row => advance(row) * row.text.length

function renderScanRaster() {
  const canvas = globalThis.document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d', {willReadFrequently: true})
  ctx.fillStyle = '#fafaf7'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  ctx.strokeStyle = '#d4d8d4'
  ctx.lineWidth = 1
  ctx.strokeRect(20, 20, WIDTH - 40, HEIGHT - 40)
  ctx.fillStyle = '#202628'
  for (const row of page2Lines) {
    ctx.font = `${row.size}px sans-serif`
    const measured = ctx.measureText(row.text).width || 1
    ctx.setTransform(extent(row) / measured, 0, 0, 1, row.x, HEIGHT - row.y)
    ctx.fillText(row.text, 0, 0)
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const {data} = ctx.getImageData(0, 0, WIDTH, HEIGHT)
  let hex = ''
  for (let i = 0; i < data.length; i += 4) hex += data[i].toString(16).padStart(2, '0')
  return {width: WIDTH, height: HEIGHT, hex}
}

export function simulatedOcr() {
  let text = ''
  const spans = page2Lines.map(row => {
    const start = text.length
    const right = row.x + extent(row)
    const bottom = row.y - row.size * 0.2
    const top = row.y + row.size * 0.85
    text += `${row.text}\n`
    return {start, end: text.length - 1, confidence: 1, quad: [row.x, bottom, right, bottom, right, top, row.x, top]}
  })
  return {page: 2, text, confidence: 1, spans, ambiguities: []}
}

export async function loadSample() {
  if (!new URLSearchParams(location.search).has('svg')) {
    try {
      const {available} = await (await fetch('/demo/peer.json')).json()
      if (available) {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/legacy/build/pdf.worker.mjs'
        const pdf = syntheticPdf({
          mediaBox: MEDIA_BOX,
          pages: [{lines: page1Lines}, {image: [0, 0, WIDTH, HEIGHT]}],
          raster: renderScanRaster(),
        })
        return {pdf, pdfjs}
      }
    } catch {
      // Fall back to the offline extraction when PDF.js is unavailable.
    }
  }
  const extraction = await extractPdf({
    numPages: 2,
    async getPage(page) {
      return {
        view: MEDIA_BOX,
        async getTextContent() {
          return {
            items: (page === 1 ? page1Lines : []).map(row => ({
              str: row.text, width: extent(row), height: row.size,
              advances: Array(row.text.length).fill(advance(row)),
              transform: [row.size, 0, 0, row.size, row.x, row.y], hasEOL: true,
            })),
          }
        },
      }
    },
  })
  return {extraction}
}
