import assert from 'node:assert/strict'
import {test} from 'node:test'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {extractPdf, extractPdfBytes, highlight} from '../pdf.js'
import {overlayRects, renderPdfPage} from '../viewer.js'
import {syntheticPdf} from '../fixtures/synthetic-pdf.js'

// Physical advances, independent of the geometry implementation: 20 pt * width / 1000.
const widths = {i: 222, l: 222, W: 944, M: 833}
const edges = [50, 54.44, 58.88, 77.76, 94.42]
const close = (a, b) => assert.ok(Math.abs(a - b) <= 0.5, `${a} vs ${b} pt`)

test('SA-09: every inner edge follows explicit font widths across crop, rotation and UserUnit', async () => {
  for (const rotate of [0, 90, 180, 270]) {
    const data = syntheticPdf({pages: [{lines: [{text: 'ilWM', x: 50, y: 130, size: 20}], userUnit: 2}],
      rotate, widths, cropBox: [10, 30, 300, 200]})
    const ext = await extractPdfBytes(data)
    const task = getDocument({data, verbosity: 0, disableFontFace: false, useSystemFonts: true})
    try {
      const doc = await task.promise
      const page = await doc.getPage(1)
      const {canvas, context} = doc.canvasFactory.create(1, 1)
      const painted = []
      const draw = context.fillText
      context.fillText = function(text, x, y, ...rest) {
        const {a, b, c, d, e, f} = this.getTransform()
        painted.push({text, x: a * x + c * y + e, y: b * x + d * y + f})
        return draw.call(this, text, x, y, ...rest)
      }
      await renderPdfPage(page, canvas)
      assert.deepEqual(painted.map(p => p.text), ['i', 'l', 'W', 'M'])
      const viewport = page.getViewport({scale: 1})
      for (let i = 0; i < 4; i++) {
        const range = {page: 1, start: i, end: i + 1}
        const hl = highlight(ext, range)
        const [box] = hl.boxes
        close(box.pdf[0], edges[i]); close(box.pdf[2], edges[i + 1])
        assert.equal(box.geometryPrecision, 'glyph')
        assert.equal(box.approximated, false)
        assert.equal(page.userUnit, 2)
        close(hl.size.width, viewport.width); close(hl.size.height, viewport.height)
        const [rect] = overlayRects(ext, range)
        // Compare to actual Canvas draw origins as well as the independent /Widths oracle.
        if (rotate === 0) close(rect.x, painted[i].x)
        if (rotate === 90) close(rect.y, painted[i].y)
        if (rotate === 180) close(rect.x + rect.width, painted[i].x)
        if (rotate === 270) close(rect.y + rect.height, painted[i].y)
        const [x1, y1] = viewport.convertToViewportPoint(edges[i], 125.86)
        const [x2, y2] = viewport.convertToViewportPoint(edges[i + 1], 144.36)
        close(rect.x, Math.min(x1, x2)); close(rect.y, Math.min(y1, y2))
        close(rect.width, Math.abs(x2 - x1)); close(rect.height, Math.abs(y2 - y1))
      }
    } finally { await task.destroy() }
  }
})

test('RTL mirrors advances, TTB runs down the page, unusable widths never claim precision', async () => {
  const box = async (dir, advances) => {
    const item = {dir, advances, str: 'AB', width: dir === 'ttb' ? 10 : 40, height: dir === 'ttb' ? 40 : 10,
      transform: [10, 0, 0, 10, 20, 70]}
    const map = await extractPdf({numPages: 1, getPage: async () => ({view: [0, 0, 100, 100],
      getTextContent: async () => ({items: [item]})})})
    return highlight(map, {page: 1, start: 0, end: 1}).boxes[0]
  }
  assert.deepEqual((await box('rtl', [1, 3])).pdf, [50, 68, 60, 78])
  assert.deepEqual((await box('ttb', [1, 3])).pdf, [15, 60, 25, 70]) // SA-15: a vertical origin is the middle of the column
  for (const advances of [undefined, [1], [-2, 1], [0, 0], Array(2), Object.setPrototypeOf(Array(2), [1, 3]), [NaN, 1]]) {
    const fallback = await box('ltr', advances)
    assert.equal(fallback.geometryPrecision, 'uniform-fallback')
    assert.equal(fallback.approximated, true)
    assert.deepEqual(fallback.pdf, [20, 68, 40, 78])
  }
})

test('viewer renders a PDF.js page at overlay scale and suppresses underlying renderer errors', async () => {
  const canvas = {getContext: () => ({})}
  const page = {getViewport: ({scale}) => ({width: scale * 80, height: scale * 60}),
    render: ({canvas, viewport}) => ({promise: Promise.resolve(assert.equal(canvas.width, viewport.width))})}
  assert.deepEqual(await renderPdfPage(page, canvas, 2), {width: 160, height: 120})
  assert.equal(canvas.height, 120)
  const broken = {...page, render: () => { throw Error('private renderer details') }}
  await assert.rejects(renderPdfPage(broken, canvas), /^Error: page rendering failed$/)
})

test('one line that does not match its operator declines glyph widths for the whole page', async () => {
  const glyphs = text => [Array.from(text, unicode => ({unicode, width: widths[unicode]}))]
  const precision = async (...shown) => {
    const extraction = await extractPdf({numPages: 1, getPage: async () => ({view: [0, 0, 100, 100],
      getTextContent: async () => ({items: ['iW', 'lM'].map((str, i) => ({str, dir: 'ltr', width: 10, height: 10, transform: [10, 0, 0, 10, 10 + 30 * i, 10]}))}),
      getOperatorList: async () => ({fnArray: shown.map(() => 44), argsArray: shown.map(glyphs)})})})
    return [0, 2].map(start => highlight(extraction, {page: 1, start, end: start + 1}).boxes[0].geometryPrecision)
  }
  assert.deepEqual(await precision('iW', 'lM'), ['glyph', 'glyph'])
  // The first line fits in each of these. Its widths could still belong to other characters, so none is used.
  for (const shown of [['iW', 'Ml'], ['iW'], ['iW', 'lM', 'il'], ['iW', 'l', 'M'], ['Ml', 'iW']]) {
    assert.deepEqual(await precision(...shown), ['uniform-fallback', 'uniform-fallback'], shown.join(' '))
  }
})

test('glyph alignment uses the first Unicode and metric values read from each operator', async () => {
  let unicode = 0, metrics = 0, methods = 0
  const glyph = {get unicode() { return unicode++ ? 'W' : 'i' }, get vmetric() { metrics++; return null }, width: 2}
  const page = {view: [0, 0, 100, 100],
    getTextContent: async () => ({items: [{str: 'i', dir: 'ltr', transform: [10, 0, 0, 10, 5, 5]}]}),
    get getOperatorList() {
      methods++
      return async () => ({fnArray: [44], argsArray: [[[glyph]]]})
    }}
  const map = await extractPdf({numPages: 1, getPage: async () => page})
  assert.deepEqual(map.pages[0].spans[0].advances, [2])
  assert.deepEqual([unicode, metrics, methods], [1, 1, 1])
})
