// SA-15: defects found by measuring real layouts through PDF.js. Fixtures embed an open font subset; see fixtures/OFL.txt.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {anchor} from '../index.js'
import {confirmPdfRelocation, extractPdf, extractPdfBytes, highlight, pdfSource, relocatePdf, resolvePdf,
  revalidatePdfConfirmation} from '../pdf.js'
import {applyOcrResults} from '../ocr.js'
import {overlayRects, renderPdfPage} from '../viewer.js'
import {cjkFont} from '../fixtures/cjk-font.js'
import {layoutPdf} from '../fixtures/layout-pdf.js'

const id = {scope: 'lab', id: 'bilingual', version: '2'}
const human = {humanSelected: true}
const peer = path => fileURLToPath(new URL(path, import.meta.resolve('pdfjs-dist/package.json')))
const assets = {cMapUrl: peer('cmaps/'), cMapPacked: true, standardFontDataUrl: peer('standard_fonts/')}
const near = (a, b, tolerance = 0.01) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b} pt`)

async function opened(data, options, use) {
  const task = getDocument({data: data.slice(), verbosity: 0, ...options}) // PDF.js detaches what it gets
  try { return await use(await task.promise) } finally { await task.destroy() }
}

// Page 1 repeats the quotation in a font that is named but not embedded. Without the PDF.js character maps that second
// copy cannot be read, although it is plainly visible on the page.
const quote = '样本保持稳定'
const unreadable = layoutPdf({pages: [{runs: [{x: 40, y: 220, size: 16, text: quote}, {font: 'chinese', x: 40, y: 120, size: 16, text: quote}]}]})
const ref = anchor({...id, version: '1', pages: [quote]}, {page: 1, start: 0, end: 6})

test('SA-15: text in a font PDF.js cannot load is never counted as read, so uniqueness is not proven', async () => {
  const extraction = await extractPdfBytes(unreadable)
  assert.equal(extraction.pages[0].text.trim(), quote, 'the readable copy is still available')
  assert.equal(extraction.pages[0].incompleteText, true)
  const review = relocatePdf(ref, extraction, id)
  assert.equal(review.coverage, 'partial')
  assert.deepEqual(review.uncertainPages, [1])
  assert.equal(review.uniquenessProven, false)
  assert.deepEqual(resolvePdf(ref, extraction, id), {status: 'needsExtraction', pages: [1]})
  const decision = confirmPdfRelocation(ref, extraction, id, review.candidates[0], human)
  assert.equal(decision.status, 'confirmed')
  assert.equal(decision.uniquenessProven, false)
  assert.equal(revalidatePdfConfirmation(JSON.parse(JSON.stringify(decision)), extraction, id).status, 'valid')

  // The host supplies the character maps: both copies are read, and the local choice has to be made again.
  const complete = await opened(unreadable, assets, doc => extractPdf(doc))
  assert.equal(complete.pages[0].incompleteText, undefined)
  const result = revalidatePdfConfirmation(decision, complete, id)
  assert.equal(result.status, 'reopenReview')
  assert.ok(result.reasons.includes('duplicateQuoteRevealed'))
  assert.equal(relocatePdf(ref, complete, id).candidates.length, 2)
})

test('SA-15: incomplete text is part of the fingerprint, cannot be edited away, and OCR may replace it', async () => {
  const extraction = await extractPdfBytes(unreadable, {glyphMetrics: false})
  assert.equal(extraction.pages[0].incompleteText, true, 'coverage does not depend on the geometry option')
  const forged = structuredClone(extraction)
  delete forged.pages[0].incompleteText
  assert.throws(() => relocatePdf(ref, forged, id), /^Error: invalid extraction$/)
  for (const incompleteText of [false, 1, 'yes', null]) {
    const bad = structuredClone(extraction)
    bad.pages[0].incompleteText = incompleteText
    assert.throws(() => pdfSource(bad, id), /^Error: invalid extraction$/)
  }
  const read = applyOcrResults(extraction, [{page: 1, text: `${quote}\n${quote}`, confidence: 1, ambiguities: [], spans: []}])
  assert.equal(read.pages[0].incompleteText, undefined)
  const review = relocatePdf(ref, read, id)
  assert.equal(review.coverage, 'complete')
  assert.equal(review.multipleMatches, true)
  // A completely read text layer is still not replaceable by OCR.
  const good = await extractPdfBytes(layoutPdf({pages: [{runs: [{x: 40, y: 220, text: quote}]}]}))
  assert.throws(() => applyOcrResults(good, [{page: 1, text: 'x', confidence: 1, ambiguities: [], spans: []}]), /^Error: invalid OCR result$/)
})

test('SA-15: extraction IDs of completely read files are the same as in 0.3.0, so saved decisions stay valid', async () => {
  const {twoPagePdf} = await import('../fixtures/synthetic-pdf.js')
  assert.equal((await extractPdfBytes(twoPagePdf())).extractionId, 'text-v1:e28db7fdb15a5f14f27b82a032713323')
  assert.equal((await extractPdfBytes(twoPagePdf({ocr: true}))).extractionId, 'text-v1:1f61b611af0de4532f4b594e45f283ae')
})

test('SA-15: an unused broken font and an empty string in a good font do not make a page incomplete', async () => {
  const page = (ops, fonts) => ({view: [0, 0, 100, 100], commonObjs: {has: () => true, get: name => fonts[name]},
    getTextContent: async () => ({items: [{str: 'ok', width: 10, height: 10, transform: [10, 0, 0, 10, 10, 10]}]}),
    getOperatorList: async () => ({fnArray: ops.map(o => o[0]), argsArray: ops.map(o => o[1])})})
  const run = async (ops, fonts) => (await extractPdf({numPages: 1, getPage: async () => page(ops, fonts)})).pages[0].incompleteText
  const glyphs = [{unicode: 'o', width: 5}, {unicode: 'k', width: 5}]
  const fonts = {good: {}, broken: 'renderer message that must stay private'}
  assert.equal(await run([[37, ['broken', 10]], [37, ['good', 10]], [44, [glyphs]]], fonts), undefined)
  assert.equal(await run([[37, ['good', 10]], [44, [glyphs]], [44, [[]]]], fonts), undefined)
  assert.equal(await run([[37, ['good', 10]], [44, [glyphs]], [37, ['broken', 10]], [44, [[]]]], fonts), true)
  assert.equal(await run([[37, ['good', 10]], [44, [glyphs]], [37, ['broken', 10]], [44, [[-120]]]], fonts), true)
})

test('SA-15: a vertical run is centered on its origin and uses the vertical advances', async () => {
  const text = '样本保持稳定'
  const extraction = await extractPdfBytes(layoutPdf({pages: [{runs: [{font: 'vertical', x: 200, y: 250, size: 20, text}]}]}))
  for (let i = 0; i < 6; i++) {
    const [box] = highlight(extraction, {page: 1, start: i, end: i + 1}).boxes
    // ISO 32000-1, 9.7.4.3: the default vertical origin is the horizontal middle of the glyph; each advance is one em.
    near(box.pdf[0], 190); near(box.pdf[2], 210)
    near(box.pdf[3], 250 - i * 20); near(box.pdf[1], 230 - i * 20)
    assert.equal(box.approximated, false)
  }
})

test('SA-15: every cell of a mixed Chinese and English table follows the declared glyph widths at all rotations', async () => {
  const rows = [['项目 Item', '金额 Amount'], ['试剂 Reagent', '¥1,240.00'], ['离心管 Tubes', '¥86.50']]
  const runs = rows.flatMap((cells, r) => cells.map((text, c) => ({x: 40 + c * 160, y: 240 - r * 26, size: 12, text})))
  runs.push({font: 'vertical', x: 390, y: 240, size: 12, text: '检验记录'})
  for (const rotate of [0, 90, 180, 270]) {
    const extraction = await extractPdfBytes(layoutPdf({rotate, pages: [{runs}]}))
    const {text} = extraction.pages[0]
    for (const run of runs.slice(0, -1)) {
      const start = Array.from(text.slice(0, text.indexOf(run.text))).length
      let pen = run.x
      for (const [i, c] of Array.from(run.text).entries()) {
        const [box] = highlight(extraction, {page: 1, start: start + i, end: start + i + 1}).boxes
        near(box.pdf[0], pen)
        pen += cjkFont.glyphs[c][1] * 12 / 1000
        near(box.pdf[2], pen)
        assert.equal(box.geometryPrecision, 'glyph')
      }
    }
  }
})

test('SA-15: letter spacing and merged runs still decline precision instead of inventing widths', async () => {
  for (const runs of [[{x: 40, y: 200, size: 16, charSpacing: 1.5, text: 'ilWM'}],
    [{x: 40, y: 200, size: 10, text: 'il'}, {x: 40 + 10 * (0.275 + 0.284), y: 200, size: 10, text: 'WM'}]]) {
    const extraction = await extractPdfBytes(layoutPdf({pages: [{runs}]}))
    assert.equal(extraction.pages[0].text, 'ilWM')
    const [box] = highlight(extraction, {page: 1, start: 0, end: 2}).boxes
    assert.equal(box.geometryPrecision, 'uniform-fallback')
    assert.equal(box.approximated, true)
  }
})

test('SA-15: painted ink of single characters stays inside its highlight at every rotation and in vertical text', async () => {
  // The second PDF has the same layout, but only one character is painted. Its dark pixels are an oracle that shares no
  // code with the adapter. 4 px per point; half-dark pixels count, so an edge is known to about 0.25 pt.
  const SCALE = 4
  const runs = [{x: 30, y: 90, size: 12, text: '试剂 Reagent'}, {x: 150, y: 90, size: 12, text: '¥1,240'},
    {font: 'vertical', x: 270, y: 140, size: 14, text: '检验记录'}]
  const picks = [[0, 0], [0, 3], [0, 6], [0, 9], [1, 0], [1, 5], [2, 0], [2, 3]]
  let worst = 0
  for (const rotate of [0, 90, 180, 270]) {
    const spec = {rotate, mediaBox: [0, 0, 300, 160], pages: [{runs}]}
    const extraction = await extractPdfBytes(layoutPdf(spec))
    const {text} = extraction.pages[0]
    for (const [run, at] of picks) {
      const start = Array.from(text.slice(0, text.indexOf(runs[run].text))).length + at
      const [rect] = overlayRects(extraction, {page: 1, start, end: start + 1}, SCALE)
      await opened(layoutPdf({...spec, only: {page: 1, run, start: at, end: at + 1}}), {}, async doc => {
        const {canvas, context} = doc.canvasFactory.create(1, 1)
        await renderPdfPage(await doc.getPage(1), canvas, SCALE)
        const {data} = context.getImageData(0, 0, canvas.width, canvas.height)
        let dark = 0
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] >= 128) continue
          dark++
          const x = i / 4 % canvas.width, y = Math.floor(i / 4 / canvas.width)
          worst = Math.max(worst, rect.x - x, rect.y - y, x + 1 - rect.x - rect.width, y + 1 - rect.y - rect.height)
        }
        assert.ok(dark > 20, 'the character was painted')
      })
    }
  }
  assert.ok(worst / SCALE <= 0.3, `ink sticks out by ${worst / SCALE} pt`)
})
