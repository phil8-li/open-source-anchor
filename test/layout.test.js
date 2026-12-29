// SA-15: defects found by measuring real layouts through PDF.js. Fixtures embed an open font subset; see fixtures/OFL.txt.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {getDocument, OPS} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {anchor} from '../index.js'
import {confirmPdfRelocation, extractPdf, extractPdfBytes, highlight, pdfSource, relocatePdf, resolvePdf,
  revalidatePdfConfirmation} from '../pdf.js'
import {applyOcrResults} from '../ocr.js'
import {overlayRects, renderPdfPage} from '../viewer.js'
import {cjkFont} from '../fixtures/cjk-font.js'
import {layoutPdf} from '../fixtures/layout-pdf.js'
import {syntheticPdf} from '../fixtures/synthetic-pdf.js'
import {rng} from './helpers.js'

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

/** A real file with raw operators. F1 is a readable font, F4 one that PDF.js cannot load; G1 and G4 set them with `gs`; X1 and X2 are the two forms.
 * Each annotation is [its own entries, the stream of its normal appearance]; without a stream it has no appearance. */
function rawPdf(stream, x1 = '', x2 = '', annotations = []) {
  const withStream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`
  const resources = '/Resources << /Font << /F1 4 0 R /F4 5 0 R >> /ExtGState << /G1 << /Font [4 0 R 16] >> /G4 << /Font [5 0 R 16] >> >> /XObject << /X1 9 0 R /X2 10 0 R >> >>'
  const annots = `[${annotations.map((_, i) => `${11 + 2 * i} 0 R`).join(' ')}]`
  const objects = [`<< /Type /Catalog /Pages 2 0 R ${annotations.length ? `/AcroForm << /Fields ${annots} /DR << /Font << /F1 4 0 R >> >> >> ` : ''}>>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] ${resources} ${annotations.length ? `/Annots ${annots} ` : ''}/Contents 8 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 /FontDescriptor 7 0 R >>',
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>',
    withStream('', stream), ...[x1, x2].map(form => withStream(`/Type /XObject /Subtype /Form /BBox [0 0 300 300] ${resources}`, form)),
    ...annotations.flatMap(([entries, picture], i) => [
      `<< /Type /Annot /Rect [40 100 240 130] ${/\/F \d/.test(entries) ? '' : '/F 4 '}${entries}${picture === undefined ? '' : ` /AP << /N ${12 + 2 * i} 0 R >>`} >>`,
      withStream(`/Type /XObject /Subtype /Form /BBox [0 0 200 30] ${resources}`, picture ?? '')])]
  let text = '%PDF-1.5\n'
  const offsets = objects.map((body, i) => {
    const at = text.length
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const table = offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  const size = objects.length + 1
  return new TextEncoder().encode(`${text}xref\n0 ${size}\n0000000000 65535 f \n${table}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`)
}

test('SA-15: only text shown in the font that is current counts as lost, through q/Q, form XObjects and gs', async () => {
  const good = 'BT /F1 16 Tf 40 220 Td (Hello) Tj ET', lost = 'BT 40 160 Td <6837672c> Tj ET', empty = 'BT () Tj [-120] TJ ET'
  const cases = [
    // Nothing is lost: the broken font was never current when a string was shown.
    [`/F4 16 Tf ${good} ${empty}`, '', undefined],
    [`${good} q /F4 16 Tf Q ${empty}`, '', undefined],
    [`${good} /X1 Do ${empty}`, '/F4 16 Tf', undefined],
    [`${good} /F4 16 Tf /G1 gs ${empty}`, '', undefined],
    // The second line is on the page and PDF.js dropped it.
    [`/F4 16 Tf q ${good} Q ${lost}`, '', true],
    [`${good} /F4 16 Tf Q ${lost}`, '', true], // Q without q changes nothing
    [`${good} /F4 16 Tf /X1 Do ${lost}`, '/F1 16 Tf', true],
    [`${good} /F4 16 Tf /X1 Do`, lost, true],
    [`${good} /G4 gs ${lost}`, '', true],
  ]
  cases.push(
    // A form has its own q/Q stack: Q inside it does not give back a font that the page saved.
    [`q ${good} q /F4 16 Tf /X1 Do ${lost} Q Q`, 'Q', true],
    [`q ${good} q /F4 16 Tf /X1 Do ${lost} Q Q`, '/F1 16 Tf Q Q Q', true],
    [`q /F4 16 Tf q ${good} /X1 Do ${empty} Q Q`, 'Q', undefined],
    [`q ${good} /F4 16 Tf /X1 Do Q ${empty}`, 'q q', undefined], // PDF.js closes what the form left open
    [`q ${good} q /F4 16 Tf /X1 Do ${lost} Q Q`, 'q /F1 16 Tf /X2 Do Q Q', true, 'Q'],
    // PDF.js starts a form that calls itself and never ends it. The current font is then unknown, so nothing is proven.
    [`${good} /F4 16 Tf /X1 Do ${lost}`, '/F1 16 Tf /X1 Do', true],
    [`${good} /X1 Do ${empty}`, '/X1 Do', undefined], // no broken font at all
  )
  for (const [stream, form, expected, inner] of cases) {
    const extraction = await extractPdfBytes(rawPdf(stream, form, inner))
    assert.equal(extraction.pages[0].text.trim(), 'Hello', stream)
    assert.equal(extraction.pages[0].incompleteText, expected, stream)
    const hello = anchor({...id, version: '1', pages: ['Hello']}, {page: 1, start: 0, end: 5})
    assert.equal(relocatePdf(hello, extraction, id).uniquenessProven, !expected, stream)
  }
})

test('SA-15: a second copy after a form with an extra Q is not missed; the character maps show it is there', async () => {
  // The copy on line 2 is in the font PDF.js cannot load. Helvetica cannot show Chinese, so the quotation is Latin.
  const file = rawPdf('q BT /F1 16 Tf 40 220 Td (Hello) Tj ET q /F4 16 Tf /X1 Do BT 40 120 Td <00480065006c006c006f> Tj ET Q Q', 'Q')
  const hello = anchor({...id, version: '1', pages: ['Hello']}, {page: 1, start: 0, end: 5})
  const blind = relocatePdf(hello, await extractPdfBytes(file), id)
  assert.deepEqual([blind.status, blind.coverage, blind.uniquenessProven], ['candidate', 'partial', false])
  const read = relocatePdf(hello, await opened(file, assets, extractPdf), id)
  assert.deepEqual([read.status, read.multipleMatches], ['ambiguous', true])
})

test('SA-15: text lost after a form that PDF.js refuses to draw is reported', async () => {
  // The /OC entry is not valid, so PDF.js skips the form and leaves its own font state one step behind the text layer.
  const stream = 'BT /F1 16 Tf 40 220 Td (Hello) Tj ET /F4 16 Tf q /F1 16 Tf /X1 Do Q BT 40 160 Td <6837672c> Tj ET'
  const text = new TextDecoder().decode(rawPdf(stream))
  const box = '/Subtype /Form /BBox [0 0 300 300]'
  const file = new TextEncoder().encode(text.replace(box, '/Subtype /Form /OC (x)'.padEnd(box.length)))
  const [blind, read] = [await extractPdfBytes(file), await opened(file, assets, extractPdf)]
  assert.deepEqual([blind.pages[0].text, read.pages[0].text], ['Hello', 'Hello\n样本'])
  assert.deepEqual([blind.pages[0].incompleteText, read.pages[0].incompleteText], [true, undefined])
})

test('SA-15 property: lost text is reported exactly when the character maps bring text back (seeded, 200 files)', async () => {
  const random = rng(0x5a15)
  const next = n => Math.floor(random() * n)
  const program = (forms, size) => Array.from({length: 1 + next(size)}, () => {
    const at = next(12)
    return at < 2 ? 'q' : at < 5 ? 'Q' : at < 9 ? ['/F1 16 Tf', '/F4 16 Tf', '/G1 gs', '/G4 gs'][at - 5]
      : at === 9 && forms.length ? `${forms[next(forms.length)]} Do` : 'BT 40 160 Td SHOW Tj ET'
  }).join(' ')
  let lost = 0
  for (let i = 0; i < 200; i++) {
    const parts = [`/F1 16 Tf BT 40 220 Td (Hello) Tj ET ${program(['/X1', '/X2'], 14)}`, program(['/X2'], 7), program([], 7)]
    // An empty string and lost text look the same in the operator list. Only the current font tells them apart.
    const write = shown => rawPdf(...parts.map(part => part.replaceAll('SHOW', shown)))
    const textOf = async options => (await opened(write('<6837672c>'), options, extractPdf)).pages[0].text
    const expected = await textOf({}) !== await textOf(assets)
    for (const shown of ['<6837672c>', '()']) {
      assert.equal((await extractPdfBytes(write(shown))).pages[0].incompleteText === true, expected, `file ${i} ${shown}: ${parts.join(' | ')}`)
    }
    lost += expected
  }
  assert.ok(lost > 40 && lost < 160, `${lost} of 200 files lose text`)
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

test('SA-15: letter spacing moves origins without changing glyph widths; merged runs still decline precision', async () => {
  const run = {x: 40, y: 200, size: 16, charSpacing: 1.5, text: 'ilWM'}
  const spaced = await extractPdfBytes(layoutPdf({pages: [{runs: [run]}]}))
  assert.equal(spaced.pages[0].text, run.text)
  let pen = run.x
  for (const [i, c] of Array.from(run.text).entries()) {
    const [box] = highlight(spaced, {page: 1, start: i, end: i + 1}).boxes
    assert.equal(box.geometryPrecision, 'glyph')
    near(box.pdf[0], pen)
    pen += cjkFont.glyphs[c][1] * run.size / 1000
    near(box.pdf[2], pen)
    pen += run.charSpacing
  }
  const runs = [{x: 40, y: 200, size: 10, text: 'il'}, {x: 40 + 10 * (0.275 + 0.284), y: 200, size: 10, text: 'WM'}]
  const merged = await extractPdfBytes(layoutPdf({pages: [{runs}]}))
  assert.equal(merged.pages[0].text, 'ilWM')
  const [box] = highlight(merged, {page: 1, start: 0, end: 2}).boxes
  assert.equal(box.geometryPrecision, 'uniform-fallback')
  assert.equal(box.approximated, true)
  assert.equal(box.precisionReason, 'unmatched-text')
})

test('TJ, expanded ligatures and RTL use the painted cells in logical order after storage', async () => {
  const pages = [
    {text: '1234', tj: [60, -45, 35]},
    {text: 'office', paint: 'oMce'},
    {text: 'רוח', paint: 'ilW', rtl: true},
  ].map(run => ({runs: [{x: 40, y: 200, size: 20, ...run}]}))
  const pdf = layoutPdf({pages, unicode: {M: 'ffi', i: 'ח', l: 'ו', W: 'ר'}})
  const map = JSON.parse(JSON.stringify(await extractPdfBytes(pdf)))
  const box = (page, start, end) => highlight(map, {page, start, end}).boxes[0]
  assert.equal(map.pages[1].text, 'office')
  const whole = box(2, 1, 4)
  assert.equal(whole.geometryPrecision, 'glyph')
  near(whole.pdf[2] - whole.pdf[0], 16.24)
  for (const [from, to] of [[1, 2], [2, 4], [2, 3]]) {
    const part = box(2, from, to)
    assert.equal(part.precisionReason, 'split-ligature')
    assert.equal(part.geometryPrecision, 'uniform-fallback')
    assert.equal(part.approximated, true)
    assert.deepEqual(part.pdf, whole.pdf)
  }
  assert.equal(map.pages[2].text, 'רוח')
  assert.equal(box(3, 0, 1).geometryPrecision, 'glyph')
  near(box(3, 0, 1).pdf[0], 51.18)
  near(box(3, 2, 3).pdf[0], 40)
  const kerned = await extractPdfBytes(layoutPdf({pages: [pages[0]]}))
  for (const [i, origin] of [40, 49.9, 61.9, 72.3].entries()) {
    const [cell] = highlight(kerned, {page: 1, start: i, end: i + 1}).boxes
    assert.equal(cell.geometryPrecision, 'glyph')
    near(cell.pdf[0], origin)
    near(cell.pdf[2], origin + cjkFont.glyphs['1234'[i]][1] * 0.02)
  }
})

test('W2 origins move both edges of each vertical cell; a range includes both sideways extremes', async () => {
  const runs = [{x: 80, y: 200, size: 20, font: 'vertical', text: '样本'}]
  const map = await extractPdfBytes(layoutPdf({pages: [{runs}], w2: {样: [-1100, 300, 930], 本: [-950, 600, 760]}}))
  const box = (start, end) => highlight(map, {page: 1, start, end}).boxes[0]
  assert.equal(box(0, 1).geometryPrecision, 'glyph')
  assert.deepEqual(box(0, 1).pdf, [74, 175.64, 94, 204.6])
  assert.deepEqual(box(1, 2).pdf, [68, 157.04, 88, 186])
  assert.deepEqual(box(0, 2).pdf, [68, 157.04, 94, 204.6])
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

const amount = 'Amount due 1240'
const amountRef = anchor({...id, version: '1', pages: [amount]}, {page: 1, start: 0, end: 15})
/** One page with a readable line and one annotation below it. */
const annotated = (subtype, text, line = amount) => syntheticPdf({mediaBox: [0, 0, 300, 300], pages: [{lines: [{x: 40, y: 220, size: 16, text: line}],
  ...(subtype ? {annotations: [{subtype, box: [40, 100, 240, 130], size: 16, text}]} : {})}]})

test('SA-15: text shown by a form field, a note or a stamp is not in the page text, so uniqueness is not proven', async () => {
  for (const subtype of ['Widget', 'FreeText', 'Stamp']) {
    const file = annotated(subtype, amount)
    // PDF.js itself is the oracle: it paints the quotation twice and returns it once as text.
    await opened(file, {}, async doc => {
      const page = await doc.getPage(1)
      const {fnArray, argsArray} = await page.getOperatorList()
      const painted = fnArray.flatMap((fn, i) => fn === OPS.showText ? [argsArray[i][0].map(glyph => glyph.unicode).join('')] : [])
      assert.deepEqual(painted, [amount, amount], subtype)
    })
    const extraction = await extractPdfBytes(file)
    assert.equal(extraction.pages[0].text, amount)
    assert.equal(extraction.pages[0].incompleteText, true, subtype)
    const review = relocatePdf(amountRef, extraction, id)
    assert.deepEqual([review.status, review.coverage, review.uniquenessProven, review.uncertainPages], ['candidate', 'partial', false, [1]])
    const decision = confirmPdfRelocation(amountRef, extraction, id, review.candidates[0], human)
    assert.deepEqual([decision.status, decision.uniquenessProven], ['confirmed', false])
    // The quotation is only in the annotation: not found is not the same as missing.
    const only = await extractPdfBytes(annotated(subtype, amount, 'Invoice'))
    assert.equal(relocatePdf(amountRef, only, id).status, 'needsExtraction', subtype)
    assert.deepEqual(resolvePdf(amountRef, only, id), {status: 'needsExtraction', pages: [1]})
    // The host can supply the whole text of the page.
    const read = applyOcrResults(extraction, [{page: 1, text: `${amount}\n${amount}`, confidence: 1, ambiguities: [], spans: []}])
    assert.deepEqual([relocatePdf(amountRef, read, id).coverage, relocatePdf(amountRef, read, id).multipleMatches], ['complete', true])
  }
})

test('SA-15: an annotation that shows no text leaves the page complete, with the same extraction ID as without it', async () => {
  const plain = await extractPdfBytes(annotated())
  for (const [subtype, text] of [['Square', ''], ['Widget', ''], ['Widget', '   '], ['FreeText', '']]) {
    const extraction = await extractPdfBytes(annotated(subtype, text))
    assert.equal(extraction.pages[0].incompleteText, undefined, `${subtype} "${text}"`)
    assert.equal(extraction.extractionId, plain.extractionId)
    assert.equal(relocatePdf(amountRef, extraction, id).uniquenessProven, true)
  }
})

test('SA-15: when the check for lost text cannot run, the page is not counted as completely read', async () => {
  const glyphs = [{unicode: 'o', width: 5}, {unicode: 'k', width: 5}]
  const list = (fnArray, argsArray) => async () => ({fnArray, argsArray})
  const registry = {has: () => true, get: () => ({})}
  const read = async more => (await extractPdf({numPages: 1, getPage: async () => ({view: [0, 0, 100, 100], commonObjs: registry,
    getTextContent: async () => ({items: [{str: 'ok', width: 10, height: 10, transform: [10, 0, 0, 10, 10, 10]}]}), ...more})}))
  const complete = {none: {}, 'a readable list': {getOperatorList: list([37, 44], [['f', 10], [glyphs]])},
    'no text operator': {getOperatorList: list([], [])},
    'text after an annotation has ended': {getOperatorList: list([80, 81, 37, 44], [['id'], [], ['f', 10], [glyphs]])}}
  for (const [name, more] of Object.entries(complete)) assert.equal((await read(more)).pages[0].incompleteText, undefined, name)
  const failing = {
    rejected: {getOperatorList: async () => { throw Error('renderer message that must stay private') }},
    thrown: {getOperatorList() { throw Error('renderer message that must stay private') }},
    'no list': {getOperatorList: async () => null},
    'operators that are not a list': {getOperatorList: list({length: 0}, [])},
    'arguments that are not a list': {getOperatorList: list([], undefined)},
    'lists of different length': {getOperatorList: list([37, 44], [['f', 10]])},
    'missing operator': {getOperatorList: list(Array(1), [[]])},
    'missing arguments': {getOperatorList: list([10], Array(1))},
    'missing font ID': {getOperatorList: list([37, 44], [[, 12], [[]]])},
    'inherited font ID': {getOperatorList: list([37, 44], [Object.setPrototypeOf([, 12], ['f']), [[]]])},
    'undefined font ID': {getOperatorList: list([37, 44], [[undefined, 12], [[]]])},
    'missing graphics state font': {getOperatorList: list([9, 44], [[[['Font', [, 12]]]], [[]]])},
    'missing graphics state value': {getOperatorList: list([9, 44], [[[['Font']]], [[]]])},
    'missing glyph': {getOperatorList: list([44], [[Array(1)]])},
    'missing graphics state entry': {getOperatorList: list([9], [[Array(1)]])},
    'text without arguments': {getOperatorList: list([37, 44], [['f', 10], null])},
    'text without glyphs': {getOperatorList: list([37, 44], [['f', 10], ['ok']])},
    'a font registry that throws': {getOperatorList: list([37, 44], [['f', 10], [glyphs]]), commonObjs: {has() { throw Error('private') }}},
    'no font registry': {getOperatorList: list([37, 44], [['f', 10], [glyphs]]), commonObjs: undefined},
  }
  const okRef = anchor({...id, version: '1', pages: ['ok']}, {page: 1, start: 0, end: 2})
  for (const [name, more] of Object.entries(failing)) {
    const extraction = await read(more)
    assert.equal(extraction.pages[0].text, 'ok', `${name}: the text that was read stays usable`)
    assert.equal(extraction.pages[0].incompleteText, true, name)
    assert.equal(relocatePdf(okRef, extraction, id).uniquenessProven, false, name)
    assert.ok(!JSON.stringify(extraction).includes('private'), name)
  }
})

const field = '/Subtype /Widget /T (f1) /DA (/F1 12 Tf 0 g)'
const written = `(${amount})`
const readLine = text => `BT /F1 16 Tf 40 220 Td (${text}) Tj ET`

test('SA-15: text that an annotation holds without drawing it is not in the page text either', async () => {
  // PDF.js gives no operator for any of these, or not for all of the text. Readers show the text from the entries.
  const cases = {
    'a field without an appearance': [`${field} /FT /Tx /V ${written}`],
    'a field with an old, blank appearance': [`${field} /FT /Tx /V ${written}`, '/Tx BMC EMC'],
    'a field that shows its default value': [`${field} /FT /Tx /DV ${written}`],
    'a chosen entry of a menu': [`${field} /FT /Ch /Ff 131072 /V ${written} /Opt [${written} (Other)]`],
    'a chosen entry with another label than its value': [`${field} /FT /Ch /Ff 131072 /V ( ) /Opt [[( ) ${written}] [(b) (Other)]]`],
    'a list that shows all its entries': [`${field} /FT /Ch /Opt [(Other) ${written}]`],
    'a free text note without an appearance': [`/Subtype /FreeText /DA (/F1 12 Tf 0 g) /Contents ${written}`],
    'a free text note with rich text only': [`/Subtype /FreeText /DA (/F1 12 Tf 0 g) /RC (<body xmlns="http://www.w3.org/1999/xhtml"><p>${amount}</p></body>)`],
    'a sticky note': [`/Subtype /Text /Contents ${written}`],
    'a comment on a highlight': [`/Subtype /Highlight /QuadPoints [40 240 200 240 40 215 200 215] /Contents ${written}`],
    'a comment on a highlight that PDF.js does not draw': [`/Subtype /Highlight /QuadPoints [1] /Contents ${written}`],
    'a comment on a frame': [`/Subtype /Square /Contents ${written}`, '0 0 200 30 re S'],
    'a stamp with a comment': [`/Subtype /Stamp /Contents ${written}`, '0 0 200 30 re S'],
    'a stamp that only has a name': ['/Subtype /Stamp /Name /Approved'],
    'a button whose caption PDF.js does not give': [`${field} /FT /Btn /Ff 65536 /MK << /CA ${written} >> /A << /S /Named /N /NextPage >>`],
  }
  for (const [name, note] of Object.entries(cases)) {
    const extraction = await extractPdfBytes(rawPdf(readLine(amount), '', '', [note]))
    assert.equal(extraction.pages[0].text, amount, name)
    assert.equal(extraction.pages[0].incompleteText, true, name)
    const review = relocatePdf(amountRef, extraction, id)
    assert.deepEqual([review.status, review.coverage, review.uniquenessProven, review.uncertainPages], ['candidate', 'partial', false, [1]], name)
    const only = await extractPdfBytes(rawPdf(readLine('Invoice'), '', '', [note]))
    assert.equal(relocatePdf(amountRef, only, id).status, 'needsExtraction', name)
    assert.deepEqual(resolvePdf(amountRef, only, id), {status: 'needsExtraction', pages: [1]}, name)
  }
})

test('SA-15: a selected check box or radio button counts however its mark is drawn, one that is not selected does not', async () => {
  const line = '2 2 m 10 10 l S'
  const box = (more, picture) => [`${field} /FT /Btn ${more}`, picture]
  // The appearance has one picture for each state, so it is an entry here and not a stream of its own.
  const states = '/AP << /N << /Yes 9 0 R /Off 10 0 R >> >>'
  const read = async note => (await extractPdfBytes(rawPdf(readLine(amount), line, '', [note]))).pages[0].incompleteText
  assert.equal(await read(box(`${states} /V /Yes /AS /Yes`)), true)
  assert.equal(await read(box(`${states} /V /Off /AS /Off`)), undefined)
  assert.equal(await read(box(states)), undefined)
  assert.equal(await read(box('/V /Yes /AS /Yes')), true)
  assert.equal(await read(box('')), undefined)
  // Radio buttons take the value from their group. The value can name another button.
  const radio = (value, own) => box(`/Ff 32768 /Parent << /FT /Btn /Ff 32768 /T (g) /V /${value} >> ${own}`)
  assert.equal(await read(radio('Yes', states)), true)
  assert.equal(await read(radio('Other', states)), undefined)
  assert.equal(await read(radio('Off', states)), undefined)
  assert.equal(await read(radio('Yes', '')), true, 'nothing says which button has this value')
  assert.equal(await read(radio('Off', '')), undefined)
})

test('SA-15: an annotation that shows a reader no text of its own leaves the page complete', async () => {
  const plain = await extractPdfBytes(rawPdf(readLine(amount)))
  const cases = {
    'an empty field': [`${field} /FT /Tx`],
    'a field with white space': [`${field} /FT /Tx /V (  \\n)`],
    'a menu with nothing chosen': [`${field} /FT /Ch /Ff 131072 /Opt [(One) (Two)]`],
    'the description of a field for assistive technology': [`${field} /FT /Tx /TU ${written} /Contents ${written}`],
    'a signature field': [`${field} /FT /Sig`],
    // PDF/UA asks for this description on every link. No reader paints it.
    'the description of a link': [`/Subtype /Link /Contents ${written} /A << /S /URI /URI (https://example.com/) >>`],
    'a highlight with an author and no comment': ['/Subtype /Highlight /T (R. Example) /QuadPoints [40 240 200 240 40 215 200 215]'],
    'a note that is hidden': [`/Subtype /Text /F 2 /Contents ${written}`],
    'a note that is not for the screen': [`/Subtype /Text /F 36 /Contents ${written}`],
    'a field that is hidden': [`${field} /FT /Tx /F 2 /V ${written}`],
    'a frame': ['/Subtype /Square', '0 0 200 30 re S'],
    'a stamp that is a drawing': ['/Subtype /Stamp /Name /Approved', '0 0 200 30 re S'],
    'a button that is a drawing': [`${field} /FT /Btn /Ff 65536 /A << /S /Named /N /NextPage >>`, '0 0 200 30 re S'],
  }
  for (const [name, note] of Object.entries(cases)) {
    const extraction = await extractPdfBytes(rawPdf(readLine(amount), '', '', [note]))
    assert.equal(extraction.pages[0].incompleteText, undefined, name)
    assert.equal(extraction.extractionId, plain.extractionId, name)
    assert.equal(relocatePdf(amountRef, extraction, id).uniquenessProven, true, name)
  }
})

test('SA-15: when the annotations of a page cannot be read, the page is not counted as completely read', async () => {
  const okRef = anchor({...id, version: '1', pages: ['ok']}, {page: 1, start: 0, end: 2})
  const read = async more => extractPdf({numPages: 1, getPage: async () => ({view: [0, 0, 100, 100],
    getTextContent: async () => ({items: [{str: 'ok', width: 10, height: 10, transform: [10, 0, 0, 10, 10, 10]}]}), ...more})})
  for (const getAnnotations of [undefined, null, async () => [], async () => [{subtype: 'Square'}], async () => [{fieldValue: null, contentsObj: {str: ' '}, richText: null}]]) {
    assert.equal((await read({getAnnotations})).pages[0].incompleteText, undefined)
  }
  const secret = 'renderer message that must stay private'
  const failing = {
    rejected: async () => { throw Error(secret) }, thrown() { throw Error(secret) }, 'not a function': 'annotations',
    'no list': async () => null, 'not a list': async () => ({length: 0}), 'an entry that is not an object': async () => [null],
    'missing annotation': async () => Array(1),
    'missing field value': async () => [{fieldValue: Array(1)}],
    'missing option': async () => [{options: Array(1)}],
    'an entry that throws': async () => [{get fieldValue() { throw Error(secret) }}],
  }
  for (const [name, getAnnotations] of Object.entries(failing)) {
    const extraction = await read({getAnnotations})
    assert.equal(extraction.pages[0].text, 'ok', name)
    assert.equal(extraction.pages[0].incompleteText, true, name)
    assert.equal(relocatePdf(okRef, extraction, id).uniquenessProven, false, name)
    assert.ok(!JSON.stringify(extraction).includes('private'), name)
  }
})

test('SA-09: what an annotation draws does not change how exact the highlights on the page text are', async () => {
  const boxes = async notes => {
    const extraction = await extractPdfBytes(rawPdf('BT /F1 20 Tf 50 200 Td (ilWM) Tj ET', '', '', notes))
    return [0, 1, 2, 3].map(start => highlight(extraction, {page: 1, start, end: start + 1}).boxes[0])
  }
  const plain = await boxes([])
  assert.deepEqual(plain.map(box => box.geometryPrecision), Array(4).fill('glyph'))
  near(plain[1].pdf[2], 58.88) // Helvetica: i and l are 222 units wide each
  const show = (more, text) => `q BT /F1 12 Tf ${more} 2 2 Td ${text} Tj ET Q`
  for (const [name, picture] of [['text', show('', '(Filled)')], ['spaced white space', show('0.5 Tc', '(   )')], ['spaced text', show('2 Tw 90 Tz', '(a b)')],
    ['numbers between characters', 'BT /F1 12 Tf 2 2 Td [(a) -300 (b)] TJ ET']]) {
    assert.deepEqual(await boxes([[`${field} /FT /Tx`, picture]]), plain, name)
    assert.deepEqual(await boxes([[`${field} /FT /Tx`, picture], ['/Subtype /Stamp', picture]]), plain, `two with ${name}`)
  }
})

test('SA-15: annotations can be nested, and each one has a font state of its own', async () => {
  const glyphs = [{unicode: 'o', width: 5}, {unicode: 'k', width: 5}]
  const fonts = {good: {}, broken: 'renderer message'}
  const read = async ops => (await extractPdf({numPages: 1, getPage: async () => ({view: [0, 0, 100, 100], commonObjs: {has: () => true, get: name => fonts[name]},
    getTextContent: async () => ({items: [{str: 'ok', width: 10, height: 10, transform: [10, 0, 0, 10, 10, 10]}]}),
    getOperatorList: async () => ({fnArray: ops.map(o => o[0]), argsArray: ops.map(o => o[1] ?? [])})})})).pages[0].incompleteText
  const [begin, end, form, formEnd, save, restore] = [[80], [81], [74], [75], [10], [11]]
  const [good, broken, shown, empty] = [[37, ['good', 10]], [37, ['broken', 10]], [44, [glyphs]], [44, [[]]]]
  const body = [good, shown]
  assert.equal(await read([...body, begin, begin, end, good, shown, end]), true, 'text of the outer annotation after the inner one')
  assert.equal(await read([...body, begin, begin, good, shown, end, end]), true, 'text of the inner annotation')
  assert.equal(await read([begin, begin, end, end, ...body]), undefined)
  assert.equal(await read([end, ...body, begin, end]), undefined, 'an end without a begin')
  // PDF.js starts every annotation with a new state and then goes back to the state of the page.
  assert.equal(await read([...body, begin, broken, end, empty]), undefined)
  assert.equal(await read([...body, broken, begin, empty, end]), undefined)
  assert.equal(await read([...body, broken, begin, good, end, empty]), true)
  assert.equal(await read([...body, broken, save, good, begin, restore, empty, end]), undefined)
  // A form that never ends inside an annotation does not take the state of the page with it.
  assert.equal(await read([...body, broken, begin, form, good, end, empty]), true)
  assert.equal(await read([...body, begin, form, broken, end]), true, 'after a form without an end the font is unknown')
  assert.equal(await read([...body, begin, form, good, formEnd, end, empty]), undefined)
})

test('annotation checks keep the first field value even when a later entry reuses the object', async () => {
  const reused = key => {
    const row = {}
    return Object.defineProperties([], {
      0: {get: () => Object.assign(row, {[key]: quote})},
      1: {get: () => Object.assign(row, {[key]: ''})},
    })
  }
  let reads = 0
  const box = {checkBox: true, exportValue: quote, get fieldValue() { return reads++ ? 'Off' : quote }}
  for (const entries of [reused('fieldValue'), [{options: reused('displayValue')}], [box]]) {
    let methods = 0
    const extraction = await extractPdf({numPages: 1, getPage: async () => ({
      view: [0, 0, 100, 100],
      getTextContent: async () => ({items: [{str: quote, transform: [10, 0, 0, 10, 5, 5]}]}),
      get getAnnotations() { methods++; return async () => entries },
    })})
    const review = relocatePdf(ref, extraction, id)
    assert.equal(review.coverage, 'partial')
    assert.equal(review.uniquenessProven, false)
    assert.equal(methods, 1)
  }
  assert.equal(reads, 1)
})
