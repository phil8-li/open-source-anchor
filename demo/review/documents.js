// Invented files for the reference integration. Every byte is made here or in fixtures/; nothing is fetched or uploaded.
import {anchor} from 'open-source-anchor'
import {cjkFont} from '../../fixtures/cjk-font.js'
import {encryptedPdf} from '../../fixtures/encrypted-pdf.js'
import {layoutPdf} from '../../fixtures/layout-pdf.js'
import {syntheticPdf} from '../../fixtures/synthetic-pdf.js'

const WIDTH = 420, HEIGHT = 300
const line = (y, size, text, font = 'embedded') => ({x: 36, y, size, text, font})
const widthOf = ({text, size}) => Array.from(text, c => cjkFont.glyphs[c][1]).reduce((a, b) => a + b, 0) * size / 1000

const quote = '样本在 4 °C 下保持稳定。'
const record = date => [
  line(256, 20, '检验记录 Test record'), line(228, 11, `日期 Date: ${date}`), line(184, 15, quote),
  line(160, 11, 'The sample stayed stable at 4 °C.'), line(116, 11, '第一读数 First reading: 4.1 °C'),
]
const scan = [line(256, 20, '重复检验 Repeat test'), line(228, 11, '日期 Date: 2026-03-19'), line(184, 15, quote),
  line(160, 11, 'Copied by hand from the paper record.')]
const table = {
  runs: [['项目 Item', '金额 Amount'], ['试剂 Reagent', '¥1,240.00'], ['离心管 Tubes', '¥86.50'], ['合计 Total', '¥1,326.50']]
    .flatMap((cells, row) => cells.map((text, column) => ({x: 48 + column * 190, y: 218 - row * 36, size: 13, text}))),
  rules: [0, 1, 2, 3, 4].map(row => [36, 242 - row * 36, 384, 242 - row * 36])
    .concat([[36, 242, 36, 98], [226, 242, 226, 98], [384, 242, 384, 98]]),
}
const file = (id, label, document, text, pages, more = {}) => ({id, label, quote: text, bytes: raster => layoutPdf({pages: pages(raster), ...more}),
  document: {scope: 'example', id: document, version: 'r2'}})

/** The second page of the test record: an image, so there is no text layer to read. */
const imagePage = raster => (raster ? {raster: {box: [0, 0, WIDTH, HEIGHT], ...raster}} : {image: [36, 120, 300, 150]})

export const files = [
  file('scan', 'Test record: page 2 is a scan', 'test-record', quote, raster => [{runs: record('2026-03-18')}, imagePage(raster)]),
  file('changed', 'Test record: same label, changed text', 'test-record', quote, raster => [{runs: record('2026-03-20')}, imagePage(raster)]),
  file('removed', 'Test record: same label, page 2 removed', 'test-record', quote, () => [{runs: record('2026-03-18')}]),
  ...[0, 90, 180, 270].map(rotate => file(`table-${rotate}`, `Price table: rotated ${rotate}°`, 'price-table', '试剂 Reagent', () => [table], {rotate})),
  file('vertical', 'Vertical Chinese text', 'vertical-note', '样本保持稳定', () => [{runs: [
    {font: 'vertical', x: 340, y: 262, size: 18, text: '竖排检验记录'}, {font: 'vertical', x: 290, y: 262, size: 18, text: '样本保持稳定'},
    line(40, 11, 'Read from top to bottom.')]}]),
  file('fallback', 'Fonts that are not embedded', 'fallback-note', '样本稳定', () => [{runs: [
    line(230, 18, '样本稳定', 'chinese'), line(190, 14, 'The sample stayed stable.', 'latin')]}]),
  file('incomplete', 'A Chinese font that cannot be read', 'incomplete-note', '样本稳定', () => [{runs: [
    line(230, 18, '样本稳定'), line(170, 18, '样本稳定', 'chinese')]}]),
  {id: 'field', label: 'A filled form field', quote: 'Total due: 1,240.00', document: {scope: 'example', id: 'order-form', version: 'r2'},
    bytes: () => syntheticPdf({mediaBox: [0, 0, WIDTH, HEIGHT], pages: [{
      lines: [{x: 36, y: 256, size: 20, text: 'Order form'}, {x: 36, y: 210, size: 14, text: 'Total due: 1,240.00'}, {x: 36, y: 150, size: 11, text: 'Copied by the customer:'}],
      annotations: [{subtype: 'Widget', box: [36, 110, 236, 138], size: 14, text: 'Total due: 1,240.00'}]}]})},
  {id: 'encrypted', label: 'Password-protected file', quote: 'The tide gauge read 2.4 m.', bytes: encryptedPdf,
    document: {scope: 'example', id: 'harbor-survey', version: 'r2'}},
  {id: 'unsupported', label: 'Unsupported encryption', quote, bytes: () => withUnknownEncryption(layoutPdf({pages: [{runs: [line(200, 12, 'a', 'latin')]}]})),
    document: {scope: 'example', id: 'unsupported-note', version: 'r2'}},
  {id: 'damaged', label: 'Damaged file', quote, bytes: () => layoutPdf({pages: [{runs: record('2026-03-18')}]}).slice(0, 4000),
    document: {scope: 'example', id: 'damaged-note', version: 'r2'}},
]
/** This file is opened without character maps, to show what a host sees when it does not supply them. */
export const withoutCharacterMaps = new Set(['incomplete'])

/** The quotation as it was saved against revision r1. */
export const referenceFor = ({document, quote: text}) =>
  anchor({...document, version: 'r1', pages: [text]}, {page: 1, start: 0, end: Array.from(text).length})

function withUnknownEncryption(bytes) {
  const text = Array.from(bytes, b => String.fromCharCode(b)).join('') // only ASCII follows the header
  return Uint8Array.from(text.replace('trailer\n<<', 'trailer\n<< /ID [<00> <00>] /Encrypt << /Filter /Example.Custom /V 1 >>'), c => c.charCodeAt(0))
}

/** Draw page 2 as pixels. Each line is stretched to its declared width, so the invented OCR boxes fit in any browser. */
export function drawScan(canvas, scale = 2) {
  canvas.width = WIDTH * scale
  canvas.height = HEIGHT * scale
  const context = canvas.getContext('2d', {willReadFrequently: true})
  context.fillStyle = '#fafafa'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#222'
  for (const row of scan) {
    context.font = `${row.size}px sans-serif`
    context.setTransform(scale * widthOf(row) / context.measureText(row.text).width, 0, 0, scale, row.x * scale, (HEIGHT - row.y) * scale)
    context.fillText(row.text, 0, 0)
  }
  context.setTransform(1, 0, 0, 1, 0, 0)
  const {data} = context.getImageData(0, 0, canvas.width, canvas.height)
  return {width: canvas.width, height: canvas.height, gray: Uint8Array.from({length: data.length / 4}, (_, i) => data[i * 4])}
}

/** A fixed transcript, not text recognition. A real host calls its own OCR and reports its own confidence. */
export function simulatedOcr(page) {
  if (page !== 2) throw new Error('no transcript')
  let text = ''
  let start = 0
  const spans = scan.map(row => {
    const right = row.x + widthOf(row), low = row.y - row.size * 0.2, high = row.y + row.size * 0.9
    const span = {start, end: start + Array.from(row.text).length, confidence: 1, quad: [row.x, low, right, low, right, high, row.x, high]}
    text += `${row.text}\n`
    start = span.end + 1
    return span
  })
  return {page, text, confidence: 1, ambiguities: [], spans}
}
