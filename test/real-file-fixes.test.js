// Defects found on files from real PDF programs. Every input here is synthetic and written by this file or by `fixtures/`, so
// the tests need no corpus. Each case that must be reported stands next to a similar one that must stay complete.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {getDocument, InvalidPDFException} from 'pdfjs-dist/legacy/build/pdf.mjs'
import {anchor} from '../index.js'
import * as pdf from '../pdf.js'
import {applyOcrResults} from '../ocr.js'
import {computeReviewState} from '../viewer.js'
import {cjkFont} from '../fixtures/cjk-font.js'
import {encryptedPdf} from '../fixtures/encrypted-pdf.js'
import {layoutPdf} from '../fixtures/layout-pdf.js'
import {syntheticPdf, twoPagePdf} from '../fixtures/synthetic-pdf.js'
import {deepFreeze, rejectsClean, rng, throwsClean, unchanged} from './helpers.js'

const {extractPdf, extractPdfBytes, highlight, pdfSource, relocatePdf, relocatePdfReflow} = pdf
const id = {scope: 'lab', id: 'real-files', version: '2'}
const human = {humanSelected: true}
const SECRET = 'renderer message that must stay private'
const near = (a, b, tolerance = 0.01) => assert.ok(Math.abs(a - b) <= tolerance, `${a} vs ${b} pt`)
/** What a person typed or selected in version 1. */
const typed = quote => anchor({...id, version: '1', pages: [quote]}, {page: 1, start: 0, end: Array.from(quote).length})
const boxAt = (map, start, end = start + 1, page = 1) => highlight(map, {page, start, end}).boxes[0]

/**
 * One raw page in a real file. Helvetica is F1 (each character 500 units wide unless `widths` says otherwise) and F2.
 * `objects` are extra PDF objects from number 7 on; a pair [dictionary, data] is a stream.
 */
function rawPdf(content, {page = '', catalog = '', resources = '', objects = [], widths = {}, box = '0 0 300 300'} = {}) {
  const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`
  const table = Array.from({length: 95}, (_, i) => widths[String.fromCharCode(i + 32)] ?? 500).join(' ')
  const font = name => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${table}] >>`
  const bodies = [`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [${box}] /Resources << /Font << /F1 4 0 R /F2 6 0 R >> ${resources} >> ${page} /Contents 5 0 R >>`,
    font('Helvetica'), stream('', content), font('Helvetica-Bold'), ...objects.map(body => Array.isArray(body) ? stream(...body) : body)]
  let text = '%PDF-1.7\n'
  const offsets = bodies.map((body, i) => {
    const at = text.length
    text += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const rows = offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  const size = bodies.length + 1
  return new TextEncoder().encode(`${text}xref\n0 ${size}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`)
}
const line = (text, x = 40, y = 220, size = 16) => `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`

// A host's own page objects.
const item = (str, more) => ({str, dir: 'ltr', width: 100, height: 10, transform: [10, 0, 0, 10, 10, 50], ...more})
const host = (page, more) => ({numPages: 1, ...more, getPage: async () => ({view: [0, 0, 200, 100], getTextContent: async () => ({items: [item('ok')]}), ...page})})
const listOf = ops => async () => ({fnArray: ops.map(op => op[0]), argsArray: ops.map(op => op[1] ?? null)})
const shown = (text, width = 500) => [44, [Array.from(text, unicode => ({unicode, width, isSpace: unicode === ' '}))]]
const hostText = async (...strs) => (await extractPdf(host({getTextContent: async () => ({items: strs.map(str => item(str))})}))).pages[0]
const flag = async (file, options) => (await extractPdfBytes(file, options)).pages[0].incompleteText

// ---- A. Text that is known to be wrong or lost ----

test('P0-1: a character that no reader can see makes the page uncertain, in a real file and in a host page', async () => {
  // M is painted as usual. Only its character table is wrong, as in Indic and Arabic exports of common programs.
  const read = mapped => extractPdfBytes(layoutPdf({pages: [{runs: [{x: 40, y: 200, text: 'Budget M 4500'}]}], unicode: {M: mapped}}))
  for (const mapped of ['\0', '\x01', '\x08', '\x0b', '\x0c', '\x0e', '\x1f', '\x7f', '\x85', '\x9f', '\ufffd', '\ufffe', '\uffff', '\ufdd0', 'a\0', '\ue001\ue002', '\ue001x']) {
    const map = await read(mapped)
    assert.equal(map.pages[0].incompleteText, true, JSON.stringify(mapped))
    const review = relocatePdf(typed('4500'), map, id)
    assert.deepEqual([review.status, review.coverage, review.uniquenessProven], ['candidate', 'partial', false])
    assert.equal(relocatePdf(typed('Budget is 4500'), map, id).status, 'needsExtraction', 'not found is not the same as missing')
  }
  for (const mapped of ['M', 'ffi', '\uf0b7', '\ue001', 'é', '样', '\u00ad']) assert.equal((await read(mapped)).pages[0].incompleteText, undefined, JSON.stringify(mapped))
  // Without an operator list the text items are the only evidence.
  for (const str of ['a\0b', '\x07', 'x\ufffdy', '\u{1ffff}', 'a\ue000', '\uf8ff7', '\ue000\ue000', 'é\ue010']) assert.equal((await hostText(str)).incompleteText, true, JSON.stringify(str))
  for (const str of ['a\tb', 'a\nb', 'a\rb', '\uf0b7 Bolt', '• Bolt', '\uf0b7', '(\uf0a7)', '😀 e\u0301 样', '\u{f0000}a', 'سلام', '👩‍🔬']) assert.equal((await hostText(str)).incompleteText, undefined, JSON.stringify(str))
  assert.equal((await hostText('\ue001', 'x')).incompleteText, undefined, 'two items are not one word')
  // The wrong text can be replaced now. A page that counts as read refuses that.
  const repaired = applyOcrResults(await read('\0'), [{page: 1, text: 'Budget is 4500', confidence: 1, ambiguities: [], spans: []}])
  assert.equal(relocatePdf(typed('Budget is 4500'), repaired, id).uniquenessProven, true)
})

test('P0-1: an Indic vowel sign or virama that follows no letter shows that the text is not in reading order', async () => {
  // The first is what Quartz gives for Kannada, with no control character in it. The second is Hindi in drawn order.
  for (const str of ['ಕನ#ಡ %ಶ\'%(ಾ*ಲಯ', 'क्षित्रय िहन्दी', 'िक', '(्क', '4 ি', '।ી', '.ொ', 'x -ా', 'ക ാ', '-ാ', 'ක ැ', '"ੀ', '- ୀ']) assert.equal((await hostText(str)).incompleteText, true, str)
  assert.equal((await hostText('क', 'ि ख')).incompleteText, undefined, 'a cluster can be split over two items')
  const clean = ['क्षत्रिय हिन्दी', 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ', 'বাংলা ভাষা', 'ਪੰਜਾਬੀ', 'ગુજરાતી', 'ଓଡ଼ିଆ', 'தமிழ் மொழி', 'తెలుగు', 'മലയാളം', 'සිංහල ශ්‍රී', '◌ि ◌्', '\u00a0ा', 'र्\u200dा क\u200cा',
    // Malayalam writes ordinals and case endings onto a number, with or without a hyphen.
    '15-ാം നൂറ്റാണ്ട്', '1ാം', '2019-ിൽ', 'Harbour — 4500, "x"', '样本：稳定', 'السلام עברית', '😀👩‍🔬 e\u0301', '४५०० रुपये', 'नि॰']
  for (const str of clean) assert.equal((await hostText(str)).incompleteText, undefined, str)
  const file = layoutPdf({pages: [{runs: [{x: 40, y: 200, text: 'ilW'}]}], unicode: {i: 'ಕ', l: '#', W: 'ಾ'}})
  assert.equal(await flag(file), true)
  assert.equal(await flag(layoutPdf({pages: [{runs: [{x: 40, y: 200, text: 'iWl'}]}], unicode: {i: 'ಕ', l: '#', W: 'ಾ'}})), undefined)
})

test('P0-1: one glyph with two Arabic or Hebrew letters comes back with its letters swapped, so the page is uncertain', async () => {
  const run = {x: 40, y: 200, size: 20, rtl: true}
  const read = (paint, unicode) => extractPdfBytes(layoutPdf({pages: [{runs: [{...run, text: paint, paint}]}], unicode}))
  // Painted from the left: meem, lam-alef, seen, alef. The word is "salam".
  const word = await read('iMlW', {i: 'م', M: 'لا', l: 'س', W: 'ا'})
  assert.equal(word.pages[0].text, 'اسالم', 'PDF.js turns the two letters around')
  assert.equal(word.pages[0].incompleteText, true)
  assert.equal(relocatePdf(typed('اسلام'), word, id).status, 'needsExtraction')
  assert.equal((await read('iMl', {i: 'ו', M: 'של', l: 'א'})).pages[0].incompleteText, true)
  for (const [name, paint, unicode] of [['one letter for each glyph', 'ilW', {i: 'ح', l: 'و', W: 'ر'}], ['a letter with its mark', 'ilW', {i: 'م', l: 'لّ', W: 'ك'}],
    ['a ligature with one character of its own', 'iMl', {i: 'م', M: '\ufefb', l: 'س'}], ['Arabic digits', 'iMl', {i: 'م', M: '٤٥', l: 'س'}],
    ['a Latin ligature', 'iMl', {M: 'ffi'}]]) assert.equal((await read(paint, unicode)).pages[0].incompleteText, undefined, name)
})

test('P0-2: a page whose drawing instructions stop inside a text block is not counted as completely read', async () => {
  const whole = [line('Paragraph one', 40, 220), line('Paragraph two', 40, 180), line('Paragraph three', 40, 140)].join('\n')
  const plain = await extractPdfBytes(rawPdf(whole))
  assert.equal(plain.pages[0].incompleteText, undefined)
  const cut = await extractPdfBytes(rawPdf(whole.slice(0, whole.indexOf('(Paragraph three'))))
  assert.equal(cut.pages[0].text.trim(), 'Paragraph one\nParagraph two')
  assert.equal(cut.pages[0].incompleteText, true)
  assert.equal(relocatePdf(typed('Paragraph three'), cut, id).status, 'needsExtraction')
  assert.equal(relocatePdf(typed('Paragraph one'), cut, id).uniquenessProven, false)
  const state = async ops => (await extractPdf(host({getOperatorList: listOf([shown('ok'), ...ops])}))).pages[0].incompleteText
  assert.equal(await state([[31], [32]]), undefined)
  assert.equal(await state([[32]]), true, 'an end without a begin')
  assert.equal(await state([[32], [31]]), true, 'the count agrees, the order does not')
  assert.equal(await state([[31], [80], [32], [81]]), true, 'an annotation cannot close a text block of the page')
  assert.equal(await state([[80], [31], [81]]), undefined, 'what an annotation draws is not the page')
  // Known limit: a cut between two text blocks leaves no trace.
  assert.equal(await flag(rawPdf(whole.slice(0, whole.indexOf('BT /F1 16 Tf 40 140')))), undefined)
})

const layered = (content, {off = '7 0 R', more = '', objects = []} = {}) => rawPdf(content, {
  catalog: `/OCProperties << /OCGs [7 0 R 8 0 R] /D << /Order [7 0 R 8 0 R] /OFF [${off}] ${more} >> >>`,
  resources: `/Properties << /Hidden 7 0 R /Shown 8 0 R /Both 9 0 R /Any 10 0 R >>`,
  objects: ['<< /Type /OCG /Name (Draft) >>', '<< /Type /OCG /Name (Final) >>', '<< /Type /OCMD /OCGs [7 0 R 8 0 R] /P /AllOn >>',
    '<< /Type /OCMD /OCGs [7 0 R 8 0 R] /P /AnyOn >>', ...objects]})

test('P0-3: text in a layer that is switched off is in the file but not on the page', async () => {
  const body = line('Visible schedule'), draft = line('Draft 9900', 40, 160)
  const within = (name, text = draft) => `${body} /OC /${name} BDC ${text} EMC`
  const plain = await extractPdfBytes(rawPdf(`${body} ${draft}`))
  const cases = [
    ['a hidden layer', within('Hidden'), true], ['a visible layer', within('Shown'), undefined],
    ['a hidden layer without text', within('Hidden', '0 0 10 10 re f'), undefined], ['white space in a hidden layer', within('Hidden', line('  ')), undefined],
    ['a rule that needs both layers', within('Both'), true], ['a rule that needs one layer', within('Any'), undefined],
    ['a visible layer inside a hidden one', `${body} /OC /Hidden BDC /OC /Shown BDC ${draft} EMC EMC`, true],
    ['other marked content inside a hidden layer', `${body} /OC /Hidden BDC /Span BMC ${draft} EMC EMC`, true],
    ['text after a hidden layer', `${body} /OC /Hidden BDC /P BMC EMC EMC ${draft}`, undefined],
    ['text after an inner layer, still hidden', `${body} /OC /Hidden BDC /OC /Shown BDC EMC ${draft} EMC`, true],
    ['an unknown layer', within('Nowhere'), undefined], ['an end without a begin', `EMC ${within('Hidden')}`, true],
  ]
  for (const [name, content, expected] of cases) {
    const map = await extractPdfBytes(layered(content))
    assert.equal(map.pages[0].incompleteText, expected, name)
    if (map.pages[0].text === plain.pages[0].text && !expected) assert.equal(map.extractionId, plain.extractionId, name)
  }
  const on = await extractPdfBytes(layered(within('Hidden'), {off: ''}))
  assert.deepEqual([on.pages[0].incompleteText, on.extractionId], [undefined, plain.extractionId], 'the same file with the layer on')
  const review = relocatePdf(typed('Draft 9900'), await extractPdfBytes(layered(within('Hidden'))), id)
  assert.deepEqual([review.status, review.uniquenessProven], ['candidate', false])
})

test('P0-3: the layers of a host document are asked once, and a failed answer leaves the pages uncertain', async () => {
  const group = {type: 'OCG', id: '7R'}
  const ops = {getOperatorList: listOf([[70, ['OC', group]], shown('ok'), [71]])}
  const run = async getOptionalContentConfig => (await extractPdf(host(ops, getOptionalContentConfig === undefined ? {} : {getOptionalContentConfig}))).pages[0].incompleteText
  const seen = []
  const config = answer => async () => ({isVisible(value) { seen.push(value); return answer }})
  assert.equal(await run(undefined), undefined, 'a host without layers')
  assert.equal(await run(async () => null), undefined)
  assert.equal(await run(config(true)), undefined)
  assert.equal(await run(config(false)), true)
  assert.deepEqual(seen, [group, group], 'isVisible gets the group, as in PDF.js')
  for (const failing of [async () => { throw Error(SECRET) }, () => { throw Error(SECRET) }, 'text', async () => ({}), async () => ({isVisible() { throw Error(SECRET) }})]) {
    const map = await extractPdf(host(ops, {getOptionalContentConfig: failing}))
    assert.equal(map.pages[0].incompleteText, true)
    assert.ok(!JSON.stringify(map).includes('private'))
  }
  let reads = 0
  const counted = {numPages: 2, getPage: host(ops).getPage, get getOptionalContentConfig() { reads++; return config(true) }}
  await extractPdf(counted)
  assert.equal(reads, 1)
})

test('W4: a form that only an XFA reader can show returns its "please wait" page, so no page counts as read', async () => {
  const body = line('Please wait. If this message is not replaced')
  const xfa = '<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"></xdp:xdp>'
  const field = '<< /Type /Annot /Subtype /Widget /FT /Tx /T (f) /Rect [10 10 90 30] /F 4 >>'
  const map = await extractPdfBytes(rawPdf(body, {catalog: '/AcroForm << /XFA 7 0 R /Fields [] >>', objects: [['', xfa]]}))
  assert.equal(map.pages[0].incompleteText, true)
  assert.equal(relocatePdf(typed('Total due'), map, id).status, 'needsExtraction')
  assert.equal(await flag(rawPdf(body, {catalog: '/AcroForm << /XFA 7 0 R /Fields [8 0 R] >>', page: '/Annots [8 0 R]', objects: [['', xfa], field]})), undefined, 'the form also has ordinary fields')
  const run = async more => (await extractPdf(host({}, more))).pages[0].incompleteText
  const info = value => ({getMetadata: async () => ({info: value})})
  for (const more of [{}, {getMetadata: undefined}, {getMetadata: async () => null}, {getMetadata: async () => ({})}, info({}), info({IsXFAPresent: false}), info({IsXFAPresent: true, IsAcroFormPresent: true}), info({IsXFAPresent: 'true'})]) assert.equal(await run(more), undefined)
  assert.equal(await run(info({IsXFAPresent: true})), true)
  assert.equal(await run(info({IsXFAPresent: true, IsAcroFormPresent: false})), true)
  // A check that could not run proves nothing, as for the other checks.
  const failed = await extractPdf(host({}, {getMetadata: async () => { throw Error(SECRET) }}))
  assert.equal(failed.pages[0].incompleteText, true)
  assert.ok(!JSON.stringify(failed).includes('private'))
})

test('P1-3: a visible redaction mark is a warning that the text under it may not be shown', async () => {
  const mark = entries => rawPdf(line('Surcharge 12 percent'), {page: '/Annots [7 0 R]', objects: [`<< /Type /Annot /Rect [40 210 200 240] ${entries} >>`]})
  assert.equal(await flag(mark('/Subtype /Redact /F 4 /OverlayText (Removed)')), true)
  for (const hidden of ['/F 2', '/F 32']) assert.equal(await flag(mark(`/Subtype /Redact ${hidden}`)), undefined, hidden)
  // PDF.js numbers a strikeout 12 and a redaction 26. A plain strikeout hides nothing.
  assert.equal(await flag(mark('/Subtype /StrikeOut /F 4 /QuadPoints [40 240 200 240 40 215 200 215]')), undefined)
  const run = async annotation => (await extractPdf(host({getAnnotations: async () => [annotation]}))).pages[0].incompleteText
  assert.equal(await run({annotationType: 26}), true)
  assert.equal(await run({annotationType: 12, subtype: 'StrikeOut'}), undefined)
})

test('P1-2: the refusal of a file says whether it asked for a password, without a new message', async () => {
  const locked = await rejectsClean(() => extractPdfBytes(encryptedPdf()), 'invalid PDF', ['assword'])
  assert.equal(locked.code, 'passwordRequired')
  const damaged = await rejectsClean(() => extractPdfBytes(new TextEncoder().encode('%PDF-1.7\nnot a file')), 'invalid PDF')
  assert.equal(damaged.code, 'invalidPdf')
  assert.equal((await rejectsClean(() => extractPdfBytes(new Uint8Array()), 'invalid PDF data')).code, undefined)
})

test('the fixes leave clean files alone: the same text, the same extraction ID, no new field', async () => {
  const known = {'text-v1:e28db7fdb15a5f14f27b82a032713323': twoPagePdf(), 'text-v1:1f61b611af0de4532f4b594e45f283ae': twoPagePdf({ocr: true})}
  for (const [extractionId, file] of Object.entries(known)) {
    for (const options of [undefined, {evidence: 'off'}, {evidence: 'report'}, {mergedRuns: true}, {annotationText: true}, {mergedRuns: false, annotationText: false}]) {
      const map = await extractPdfBytes(file, options)
      assert.equal(map.extractionId, extractionId)
      const extra = Object.keys(map.pages[0]).filter(key => ['inferredSpaces', 'evidence', 'annotations'].includes(key))
      assert.deepEqual(extra, options?.evidence === 'report' ? ['evidence'] : options?.annotationText ? ['annotations'] : [])
    }
  }
})

// ---- B. New options, all off by default ----

const textMap = (...pages) => extractPdf({numPages: pages.length, getPage: async n => ({view: [0, 0, 600, 800], getTextContent: async () => ({items: pages[n - 1].split('\n').map((str, i, all) =>
  ({str, transform: [10, 0, 0, 10, 40, 700 - 20 * i], width: 200, height: 10, hasEOL: i < all.length - 1}))})})})

test('P0-4: layoutCopies counts a copy that breaks to a new line, on the review only', async () => {
  const quote = 'Upper mezzanine humidity held steady.'
  const map = await textMap('Cover', `Notices\n${quote}\nAgain: Upper mezzanine\nhumidity held steady.`)
  const ref = typed(quote)
  const before = relocatePdf(ref, map, id)
  assert.deepEqual([before.status, before.uniquenessProven, Object.hasOwn(before, 'layoutCopies')], ['candidate', true, false])
  assert.deepEqual(relocatePdf(ref, map, id, {layoutCopies: false}), before)
  const review = relocatePdf(ref, map, id, {layoutCopies: true})
  const {layoutCopies, ...rest} = review
  assert.deepEqual(layoutCopies, {count: 2, truncated: false})
  assert.deepEqual(rest, before, 'nothing else changes, also not what "unique" means')
  assert.ok(Object.isFrozen(layoutCopies))
  assert.equal(pdf.confirmPdfRelocation(ref, map, id, review.candidates[0], human).status, 'confirmed')
  const counts = async (text, wanted) => relocatePdf(typed(wanted), await textMap(...[text].flat()), id, {layoutCopies: true}).layoutCopies.count
  assert.equal(await counts('nothing here', 'a wide road'), 0)
  assert.equal(await counts('a wide road', 'a wide road'), 1)
  assert.equal(await counts('a wide\nroad', 'a wide road'), 1, 'missing, but the text is there')
  assert.equal(await counts(['a wide', 'road and a wide road'], 'a wide road'), 2, 'over a page border')
  assert.equal(await counts('aaa', 'aa'), 2, 'copies that overlap, as in the list')
  assert.equal(await counts('a - b - c', ' - '), 2, 'a quotation without any letter')
  assert.equal(await counts('4 500', '4500'), 0)
  for (const layoutCopies of [1, 'true', null]) throwsClean(() => relocatePdf(ref, map, id, {layoutCopies}), 'invalid options')
  // Inside one revision, for a saved anchor, and in a batch.
  const own = {...ref, version: id.version, page: 2, start: 8, end: 8 + quote.length}
  assert.deepEqual([relocatePdf(own, map, id, {layoutCopies: true}).status, relocatePdf(own, map, id, {layoutCopies: true}).layoutCopies.count], ['verified', 2])
  const refs = [ref, typed('Cover'), own]
  assert.deepEqual(pdf.relocatePdfBatch(refs, map, id, {layoutCopies: true}), refs.map(r => relocatePdf(r, map, id, {layoutCopies: true})))
  assert.deepEqual(pdf.relocatePdfBatch(refs, map, id), refs.map(r => relocatePdf(r, map, id)))
  throwsClean(() => pdf.relocatePdfBatch(refs, map, id, {layoutCopies: 1}), 'invalid options')
})

test('P0-4: copies on a page that was read in part are counted too, but nothing is joined to it', async () => {
  const map = await textMap('x\0 a wide road, a wide\nroad, a wide', 'road')
  assert.deepEqual(map.pages.map(page => page.incompleteText), [true, undefined])
  const review = relocatePdf(typed('a wide road'), map, id, {layoutCopies: true})
  assert.deepEqual([review.status, review.coverage, review.layoutCopies], ['candidate', 'partial', {count: 2, truncated: false}])
})

/** `[(A) -300 (B)] TJ` leaves a gap that PDF.js returns as a space. `(A B) Tj` paints one. */
const spaced = body => rawPdf(`BT /F1 20 Tf 40 200 Td ${body} ET`)

test('P0-5: a space that PDF.js made from a gap is listed, and one that the page paints is not', async () => {
  const cases = [
    ['[(S) -300 (P) -300 (A)] TJ', 'S P A', [1, 3]], ['(S P A) Tj', 'S P A', undefined],
    ['[(SP) -300 (AC) -300 ( ) -300 (E)] TJ', undefined, undefined],
    ['(AB) Tj 27 0 Td (CD) Tj', 'AB CD', [2]], ['(AB ) Tj 32 0 Td (CD) Tj', 'AB CD', undefined], ['(AB) Tj 27 0 Td ( CD) Tj', 'AB CD', undefined],
    ['4 Tc (WIDE) Tj', 'W I D E', [1, 3, 5]], ['/F2 20 Tf (AB) Tj 26 0 Td /F1 20 Tf (CD) Tj', 'AB CD', [2]],
    ['(AB) Tj 200 0 Td (CD) Tj', 'AB CD', [2]], ['(AB) Tj 0 -30 Td (CD) Tj', 'AB\nCD', undefined],
  ]
  for (const [body, text, expected] of cases) {
    const [page] = (await extractPdfBytes(spaced(body))).pages
    if (text !== undefined) assert.equal(page.text, text, body)
    if (text !== undefined) assert.deepEqual(page.inferredSpaces, expected, body)
    for (const at of page.inferredSpaces ?? []) assert.equal(Array.from(page.text)[at], ' ')
  }
  const mixed = (await extractPdfBytes(spaced('[(SP) -300 (AC) -300 ( ) -300 (E)] TJ'))).pages[0]
  assert.deepEqual([mixed.text.replace(/ +/g, ' '), mixed.inferredSpaces], ['SP AC E', [2]], 'the painted space is real, however wide the gap around it is')
  // Offsets are code points, also after a character outside the basic plane, and the field is not part of the identity.
  const wide = await extractPdfBytes(layoutPdf({pages: [{runs: [{x: 40, y: 200, size: 20, text: 'iMl', tj: [0, -300, 0]}]}], unicode: {i: '😀'}}))
  assert.deepEqual([wide.pages[0].text, wide.pages[0].inferredSpaces], ['😀M l', [2]])
  const without = structuredClone(wide)
  delete without.pages[0].inferredSpaces
  assert.equal(relocatePdf(typed('M l'), without, id).status, 'candidate')
  // Off the page and hidden text do not move the pairing.
  const clipped = await extractPdfBytes(rawPdf(`${line('A B', 400)} BT /F1 20 Tf 40 200 Td [(A) -300 (B)] TJ ET`))
  assert.deepEqual([clipped.pages[0].text, clipped.pages[0].inferredSpaces], ['A B', [1]])
  const other = await extractPdfBytes(rawPdf(`BT /F1 20 Tf 400 200 Td [(A) -300 (B)] TJ ET ${line('A B')}`))
  assert.deepEqual([other.pages[0].text, other.pages[0].inferredSpaces], ['A B', undefined])
  // A host without operators gives no evidence, so nothing is claimed.
  assert.equal((await hostText('S P A')).inferredSpaces, undefined)
})

test('P0-5: with inferredSpaces a made space can mean nothing in a reflow search; a painted one never does', async () => {
  const on = {inferredSpaces: true}
  const heading = await extractPdfBytes(spaced('[(SP) -300 (AC) -300 (ED)] TJ ( ) Tj [(HE) -300 (AD)] TJ'))
  assert.equal(heading.pages[0].text, 'SP AC ED HE AD')
  const ref = typed('SPACED HEAD')
  assert.equal(relocatePdf(ref, heading, id).status, 'missing')
  const off = relocatePdfReflow(ref, heading, id)
  assert.equal(off.status, 'none')
  assert.deepEqual(relocatePdfReflow(ref, heading, id, {inferredSpaces: false}), off)
  const review = relocatePdfReflow(ref, heading, id, on)
  assert.deepEqual([review.status, review.uniquenessProven, review.multipleMatches, review.suggestions.length], ['suggested', false, false, 1])
  const [choice] = review.suggestions
  assert.deepEqual([choice.transforms, choice.segments[0].quote], [['inferred-space'], 'SP AC ED HE AD'])
  assert.equal(relocatePdfReflow(typed('SPACEDHEAD'), heading, id, on).status, 'none', 'the painted space stays')
  assert.deepEqual(relocatePdfReflow(typed('SP AC ED'), heading, id, on).suggestions[0].transforms, [], 'a made space can still be a space')

  // The choice is checked again without any other option, and the decision survives JSON.
  const decision = pdf.confirmPdfReflow(ref, heading, id, JSON.parse(JSON.stringify(choice)), human)
  assert.deepEqual([decision.status, decision.transforms], ['confirmed', ['inferred-space']])
  const stored = JSON.parse(JSON.stringify(decision))
  assert.equal(pdf.revalidatePdfReflow(stored, heading, id).status, 'valid')
  const edited = structuredClone(heading)
  delete edited.pages[0].inferredSpaces
  assert.equal(pdf.revalidatePdfReflow(stored, edited, id).status, 'reopenReview')
  assert.equal(pdf.confirmPdfReflow(ref, edited, id, choice, human).status, 'reopenReview')
  // A choice without the transform, from a list that is longer because of it.
  const twice = await extractPdfBytes(spaced('(ABCD) Tj 0 -40 Td [(AB) -300 (CD)] TJ'))
  const both = relocatePdfReflow(typed('ABCD'), twice, id, on)
  assert.deepEqual([both.suggestions.map(s => s.transforms), both.multipleMatches], [[[], ['inferred-space']], true])
  for (const one of both.suggestions) {
    const kept = pdf.confirmPdfReflow(typed('ABCD'), twice, id, one, human)
    assert.deepEqual([kept.status, kept.multipleMatches], ['confirmed', true])
    assert.equal(pdf.revalidatePdfReflow(JSON.parse(JSON.stringify(kept)), twice, id).status, 'valid')
  }
  for (const inferredSpaces of [1, 'yes', null]) throwsClean(() => relocatePdfReflow(ref, heading, id, {inferredSpaces}), 'invalid options')
})

test('P0-5: two numbers are never run together, whether the space was painted or not', async () => {
  for (const body of ['(4 500) Tj', '[(4) -300 (500)] TJ', '[(4,) -300 (500)] TJ']) {
    const map = await extractPdfBytes(spaced(body))
    for (const quote of ['4500', '4,500']) if (map.pages[0].text !== quote) assert.equal(relocatePdfReflow(typed(quote), map, id, {inferredSpaces: true}).status, 'none', body)
  }
  const real = await extractPdfBytes(spaced('(A B) Tj'))
  assert.equal(relocatePdfReflow(typed('AB'), real, id, {inferredSpaces: true}).status, 'none')
})

test('P0-5: a stored list is used only by the option, and a wrong one is refused there', async () => {
  const map = await extractPdfBytes(spaced('[(A) -300 (B)] TJ'))
  for (const inferredSpaces of [[0], [1, 1], [9], [-1], [1.5], ['1'], Array(1), 'x', {length: 1}, null]) {
    const bad = structuredClone(map)
    bad.pages[0].inferredSpaces = inferredSpaces
    const same = unchanged(bad)
    assert.equal(relocatePdf(typed('A B'), bad, id).uniquenessProven, true, 'a host may have a key of this name')
    assert.equal(relocatePdfReflow(typed('A B'), bad, id).status, 'suggested')
    throwsClean(() => relocatePdfReflow(typed('AB'), bad, id, {inferredSpaces: true}), 'invalid extraction')
    same()
  }
  deepFreeze(map)
  assert.equal(relocatePdfReflow(typed('AB'), map, id, {inferredSpaces: true}).status, 'suggested')
  // OCR replaces the text, so the old offsets mean nothing.
  const partial = await extractPdfBytes(spaced('[(A) -300 (B)] TJ BT'))
  assert.deepEqual([partial.pages[0].incompleteText, partial.pages[0].inferredSpaces], [true, [1]])
  const read = applyOcrResults(partial, [{page: 1, text: 'A B', confidence: 1, ambiguities: [], spans: []}])
  assert.equal(relocatePdfReflow(typed('AB'), read, id, {inferredSpaces: true}).status, 'none')
})

const picture = '/XObject << /Im1 7 0 R >>'
const pixels = ['/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode', '00FFFF00>']
const withPicture = (content, more) => rawPdf(content, {resources: picture, objects: [pixels], ...more})
const evidenceOf = async (file, evidence = 'report') => (await extractPdfBytes(file, {evidence})).pages[0].evidence

test('P0-6: evidence reports invisible text through q/Q, and strict stops counting the page as read', async () => {
  const cases = [['3 Tr', true], ['7 Tr', true], ['0 Tr', false], ['2 Tr', false], ['3 Tr 0 Tr', false], ['q 3 Tr Q', false], ['q 0 Tr Q 3 Tr', true], ['3 Tr q 0 Tr Q', true]]
  for (const [ops, expected] of cases) assert.equal((await evidenceOf(rawPdf(`${line('Total')} ${ops} ${line('9500', 40, 160)}`))).invisibleText, expected, ops)
  assert.equal((await evidenceOf(rawPdf(`${line('Total')} 3 Tr ${line('  ', 40, 160)}`))).invisibleText, false, 'only white space')
  const layer = rawPdf(`3 Tr ${line('Budget total is 9500.')}`)
  const [off, report, strict] = [await extractPdfBytes(layer), await extractPdfBytes(layer, {evidence: 'report'}), await extractPdfBytes(layer, {evidence: 'strict'})]
  assert.equal(off.pages[0].evidence, undefined)
  assert.deepEqual(report.pages[0].evidence, {invisibleText: true, imageArea: 0, drawnStamp: false})
  assert.deepEqual([off.extractionId, off.pages[0].incompleteText, report.pages[0].incompleteText], [report.extractionId, undefined, undefined])
  assert.deepEqual([strict.pages[0].incompleteText, strict.pages[0].evidence], [true, report.pages[0].evidence])
  assert.notEqual(strict.extractionId, off.extractionId)
  assert.equal(relocatePdf(typed('4500'), off, id).status, 'missing')
  assert.equal(relocatePdf(typed('4500'), strict, id).status, 'needsExtraction')
  const clean = rawPdf(line('Budget total is 9500.'))
  assert.equal((await extractPdfBytes(clean, {evidence: 'strict'})).extractionId, (await extractPdfBytes(clean)).extractionId, 'strict changes nothing on a page without evidence')
  for (const evidence of ['on', true, null, 1, '']) await rejectsClean(() => extractPdfBytes(clean, {evidence}), 'invalid options')
})

test('P0-6: imageArea is the part of the page that pictures cover, inside the crop, without counting a place twice', async () => {
  const body = line('Header')
  const at = (w, h, x, y) => `q ${w} 0 0 ${h} ${x} ${y} cm /Im1 Do Q`
  const area = async (content, more) => (await evidenceOf(withPicture(`${body} ${content}`, more))).imageArea
  assert.equal(await area(''), 0)
  assert.equal(await area(at(150, 150, 0, 0)), 0.25)
  assert.equal(await area(at(300, 300, 0, 0)), 1)
  assert.equal(await area(at(300, 300, 150, 0)), 0.5, 'only the part on the page')
  assert.equal(await area(at(100, 100, 400, 400)), 0)
  assert.equal(await area(`${at(150, 150, 0, 0)} ${at(150, 150, 0, 0)}`), 0.25, 'the same place twice')
  assert.equal(await area(`${at(150, 150, 0, 0)} ${at(150, 150, 75, 0)}`), 0.375, 'an overlap')
  assert.equal(await area(`${at(150, 150, 0, 0)} ${at(150, 150, 150, 150)}`), 0.5)
  assert.equal(await area('q 0 150 -150 0 150 0 cm /Im1 Do Q'), 0.25, 'turned by a right angle')
  near(await area('q 100 100 -100 100 150 50 cm /Im1 Do Q'), 20000 / 90000, 1e-6)
  assert.equal(await area('q 2 0 0 2 0 0 cm q 75 0 0 75 0 0 cm /Im1 Do Q Q'), 0.25)
  assert.equal(await area(at(150, 150, 0, 0), {page: '/CropBox [0 0 150 300]'}), 0.5)
  assert.equal(await area(at(150, 150, 0, 0), {page: '/Rotate 90 /UserUnit 2'}), 0.25)
  assert.equal(await area('q 150 0 0 150 0 0 cm BI /W 2 /H 2 /CS /G /BPC 8 /F /AHx ID 00FFFF00> EI Q'), 0.25)
  // PDF.js folds many equal pictures into one operator.
  assert.equal(await area(Array.from({length: 12}, (_, i) => at(30, 30, 30 * (i % 6), 30 * Math.floor(i / 6))).join(' ')), 0.12)
  const inForm = {resources: '/XObject << /Fm 8 0 R >>', objects: [pixels, [`/Type /XObject /Subtype /Form /BBox [0 0 300 300] /Matrix [0.5 0 0 0.5 0 0] /Resources << ${picture} >>`, at(300, 300, 0, 0)]]}
  assert.equal(await area('/Fm Do', inForm), 0.25)
  const strict = async size => flag(withPicture(`${body} ${at(size, 150, 0, 0)}`), {evidence: 'strict'})
  assert.deepEqual([await strict(149), await strict(150)], [undefined, true])
})

test('P0-6: a visible stamp with a picture is evidence, although the default leaves the page complete', async () => {
  const stamp = (flags, picture = true) => rawPdf(line('Tariff approved'), {page: '/Annots [7 0 R]', objects: [`<< /Type /Annot /Subtype /Stamp ${flags} /Rect [40 100 240 130] ${picture ? '/AP << /N 8 0 R >>' : ''} >>`,
    ['/Type /XObject /Subtype /Form /BBox [0 0 200 30]', '0 0 200 30 re S']]})
  assert.equal((await evidenceOf(stamp('/F 4'))).drawnStamp, true)
  assert.equal((await evidenceOf(stamp('/F 2'))).drawnStamp, false)
  assert.deepEqual([await flag(stamp('/F 4')), await flag(stamp('/F 4'), {evidence: 'report'}), await flag(stamp('/F 4'), {evidence: 'strict'}), await flag(stamp('/F 2'), {evidence: 'strict'})], [undefined, undefined, true, undefined])
  assert.deepEqual((await extractPdfBytes(twoPagePdf({ocr: true}), {evidence: 'strict'})).pages.map(page => page.evidence !== undefined), [true, false], 'only on extracted pages')
})

const EM = c => cjkFont.glyphs[c][1] / 1000
/** Every character of `text` (from offset `at`) has a measured box where the declared widths put it. */
function exact(map, at, text, x, size, message = text) {
  let pen = x
  for (const [i, c] of Array.from(text).entries()) {
    const box = boxAt(map, at + i)
    assert.equal(box.geometryPrecision, 'glyph', message)
    near(box.pdf[0], pen)
    pen += EM(c) * size
    near(box.pdf[2], pen)
  }
}

test('mergedRuns: many operators in one text item are measured, and without the option nothing changes', async () => {
  const text = 'Timber'
  let x = 40
  const runs = Array.from(text, c => {
    const run = {x, y: 200, size: 10, text: c}
    x += EM(c) * 10
    return run
  })
  const file = layoutPdf({pages: [{runs}]})
  const off = await extractPdfBytes(file)
  assert.equal(off.pages[0].spans.length, 1)
  assert.deepEqual([boxAt(off, 0).geometryPrecision, boxAt(off, 0).precisionReason], ['uniform-fallback', 'unmatched-text'])
  assert.deepEqual(await extractPdfBytes(file, {mergedRuns: false}), off)
  const on = await extractPdfBytes(file, {mergedRuns: true})
  exact(on, 0, text, 40, 10)
  assert.equal(on.extractionId, off.extractionId)
  exact(JSON.parse(JSON.stringify(on)), 0, text, 40, 10)
  assert.equal(boxAt(await extractPdfBytes(file, {mergedRuns: true, glyphMetrics: false}), 0).precisionReason, 'no-glyph-data')
  for (const mergedRuns of [1, 'true', null]) await rejectsClean(() => extractPdfBytes(file, {mergedRuns}), 'invalid options')
})

test('mergedRuns: one operator in many items, white space at a font change, and a line cut by the crop', async () => {
  const widths = {C: 700, O: 750, D: 720, E: 650, S: 640, T: 600, A: 680, i: 220, l: 240, ' ': 250}
  const w = (text, size) => Array.from(text).reduce((sum, c) => sum + (widths[c] ?? 500) * size / 1000, 0)
  const check = (map, at, text, x, size) => {
    let pen = x
    for (const [i, c] of Array.from(text).entries()) {
      const box = boxAt(map, at + i)
      assert.equal(box.geometryPrecision, 'glyph', `${text} ${i}`)
      near(box.pdf[0], pen, 0.05)
      pen += (widths[c] ?? 500) * size / 1000
      near(box.pdf[2], pen, 0.05)
    }
  }
  const split = await extractPdfBytes(rawPdf('BT /F1 10 Tf 40 200 Td [(CODE) -4457 (STATION)] TJ ET', {widths}), {mergedRuns: true})
  assert.equal(split.pages[0].text, 'CODE STATION')
  check(split, 0, 'CODE', 40, 10)
  check(split, 5, 'STATION', 40 + w('CODE', 10) + 44.57, 10)
  assert.deepEqual([boxAt(split, 4).geometryPrecision, boxAt(split, 4).pdf[0]], ['glyph', 40 + w('CODE', 10)])
  // The same line with the size in the text matrix. PDF.js then gives the space a width that is not the width of the gap.
  const scaled = await extractPdfBytes(rawPdf('BT /F1 1 Tf 10 0 0 10 40 200 Tm [(CODE) -4457 (STATION)] TJ ET', {widths}), {mergedRuns: true})
  check(scaled, 0, 'CODE', 40, 10)
  check(scaled, 5, 'STATION', 40 + w('CODE', 10) + 44.57, 10)
  assert.equal(boxAt(scaled, 4).geometryPrecision, 'uniform-fallback')

  const fonts = await extractPdfBytes(rawPdf('BT /F1 10 Tf 40 200 Td (tidal ) Tj /F2 10 Tf (flow ) Tj /F1 10 Tf (table) Tj ET', {widths}), {mergedRuns: true})
  assert.equal(fonts.pages[0].text, 'tidal flow table')
  check(fonts, 0, 'tidal', 40, 10)
  check(fonts, 6, 'flow', 40 + w('tidal ', 10), 10)
  check(fonts, 11, 'table', 40 + w('tidal flow ', 10), 10)

  const crop = await extractPdfBytes(rawPdf(`${line('COAT', 40, 220, 10)} ${line('DOTS on the border of the page', 200, 180, 10)} ${line('LAST line', 40, 140, 10)}`, {widths, page: '/CropBox [0 0 250 300]'}), {mergedRuns: true})
  const [first, cut, last] = crop.pages[0].text.split('\n')
  assert.ok(first === 'COAT' && 'DOTS on the border of the page'.startsWith(cut) && cut.length < 20 && last === 'LAST line')
  check(crop, 0, 'COAT', 40, 10)
  check(crop, 5, cut, 200, 10)
  check(crop, 6 + cut.length, 'LAST line', 40, 10)
})

test('mergedRuns: a line that cannot be proven is approximate by itself, and never the lines around it', async () => {
  const at = (str, x, y, width, more) => ({str, dir: 'ltr', width, height: 10, transform: [10, 0, 0, 10, x, y], ...more})
  const place = (x, y) => [42, [new Float32Array([1, 0, 0, 1, x, y])]]
  const read = (items, ...ops) => extractPdf(host({commonObjs: {has: () => false}, getTextContent: async () => ({items}), getOperatorList: listOf([[31], [37, ['f', 10]], ...ops, [32]])}), {mergedRuns: true})
  const precision = map => map.pages[0].spans.map(span => highlight(map, {page: 1, start: span.start, end: span.start + 1}).boxes[0].precisionReason ?? 'glyph')
  const good = [place(10, 80), shown('ab')], tail = [place(10, 20), shown('ef')]
  const [first, last] = [at('ab', 10, 80, 10), at('ef', 10, 20, 10)]
  assert.deepEqual(precision(await read([first, at('cd', 10, 50, 10), last], ...good, place(10, 50), shown('cd'), ...tail)), ['glyph', 'glyph', 'glyph'])
  const wrong = [
    ['another start', at('cd', 11, 50, 10), [place(10, 50), shown('cd')], 'unmatched-text'], ['another line', at('cd', 10, 51, 10), [place(10, 50), shown('cd')], 'unmatched-text'],
    ['another width', at('cd', 10, 50, 11), [place(10, 50), shown('cd')], 'unmatched-text'], ['another size', at('cd', 10, 50, 10, {transform: [12, 0, 0, 12, 10, 50]}), [place(10, 50), shown('cd')], 'unmatched-text'],
    ['another size with a width that fits it', at('c', 10, 50, 6, {transform: [12, 0, 0, 12, 10, 50]}), [place(10, 50), shown('c')], 'unmatched-text'],
    ['another text', at('cx', 10, 50, 10), [place(10, 50), shown('cd')], 'unmatched-text'], ['no operator', at('cd', 10, 50, 10), [], 'unmatched-text'],
    ['a gap inside', at('cd', 10, 50, 10), [place(10, 50), shown('c'), place(16, 50), shown('d')], 'unmatched-text'],
    ['a raised letter', at('cd', 10, 50, 10), [place(10, 50), shown('c'), place(15, 51), shown('d')], 'unmatched-text'],
    ['mixed directions', at('א1c', 10, 50, 15, {dir: 'rtl'}), [place(10, 50), shown('c1א')], 'mixed-direction'],
    ['a turned glyph', at('cd', 10, 50, 10), [place(10, 50), [44, [[{unicode: 'c', width: 500}, {unicode: 'd', width: 500, isRotated: true}]]]], 'rotated-glyph'],
    ['no width', at('cd', 10, 50, 10), [place(10, 50), [44, [[{unicode: 'c', width: 500}, {unicode: 'd'}]]]], 'unmatched-text'],
  ]
  for (const [name, middle, ops, reason] of wrong) assert.deepEqual(precision(await read([first, middle, last], ...good, ...ops, ...tail)), ['glyph', reason, 'glyph'], name)
  // The same word twice, and only one of them is a text item: the place decides which operator it is.
  const twin = await read([at('ab', 10, 50, 10)], place(10, 80), shown('ab', 100), place(10, 50), shown('ab'))
  assert.deepEqual([precision(twin), boxAt(twin, 0).pdf[2]], [['glyph'], 15])
  // Without a font size or a place nothing is proven, although the default accepts the relative widths.
  const bare = {getTextContent: async () => ({items: [at('ab', 10, 50, 10)]}), getOperatorList: listOf([shown('ab')])}
  assert.equal(boxAt(await extractPdf(host(bare)), 0).geometryPrecision, 'glyph')
  assert.equal(boxAt(await extractPdf(host(bare), {mergedRuns: true}), 0).precisionReason, 'unmatched-text')
})

test('mergedRuns: right-to-left lines, ligatures, marks and vertical columns', async () => {
  const unicode = {i: 'ח', l: 'ו', W: 'ר', M: 'ffi'}
  const rtl = await extractPdfBytes(layoutPdf({pages: [{runs: [{x: 40, y: 200, size: 20, text: 'רו', paint: 'il', rtl: true}, {x: 40 + (EM('i') + EM('l')) * 20, y: 200, size: 20, text: 'ר', paint: 'W', rtl: true}]}], unicode}), {mergedRuns: true})
  assert.equal(rtl.pages[0].text, 'רוח')
  near(boxAt(rtl, 0).pdf[0], 40 + (EM('i') + EM('l')) * 20)
  near(boxAt(rtl, 2).pdf[0], 40)
  assert.deepEqual([0, 1, 2].map(i => boxAt(rtl, i).geometryPrecision), ['glyph', 'glyph', 'glyph'])
  const x = 40 + EM('o') * 20
  const ligature = await extractPdfBytes(layoutPdf({pages: [{runs: [{x: 40, y: 200, size: 20, text: 'o'}, {x, y: 200, size: 20, text: 'ffice', paint: 'Mce'}]}], unicode}), {mergedRuns: true})
  assert.equal(ligature.pages[0].text, 'office')
  assert.equal(boxAt(ligature, 1, 4).geometryPrecision, 'glyph')
  near(boxAt(ligature, 1, 4).pdf[2], x + EM('M') * 20)
  assert.equal(boxAt(ligature, 1, 2).precisionReason, 'split-ligature')
  const column = {font: 'vertical', x: 300, y: 250, size: 20, text: '检验记录'}
  const vertical = await extractPdfBytes(layoutPdf({pages: [{runs: [{x: 40, y: 200, size: 10, text: 'T'}, {x: 40 + EM('T') * 10, y: 200, size: 10, text: 'i'}, column]}]}), {mergedRuns: true})
  const start = Array.from(vertical.pages[0].text).indexOf('检')
  exact(vertical, 0, 'Ti', 40, 10)
  for (let i = 0; i < 4; i++) {
    assert.equal(boxAt(vertical, start + i).geometryPrecision, 'glyph')
    near(boxAt(vertical, start + i).pdf[3], 250 - 20 * i)
  }
})

test('mergedRuns property: no measured box is more than 0.5 pt from the declared place (seeded, 150 files)', async () => {
  const random = rng(0x5a17)
  const letters = Array.from('ilWMabcdefgT1240.,')
  let measured = 0, total = 0
  for (let n = 0; n < 150; n++) {
    const widths = Object.fromEntries([...letters, ' '].map(c => [c, random.int(150, 950)]))
    const truth = [] // {c, x1, x2, y} of every painted visible character
    const ops = []
    for (let row = 0; row < random.int(1, 4); row++) {
      const size = random.int(6, 24), y = 270 - 40 * row, stretch = random.pick([100, 100, 85])
      let pen = random.int(5, 120)
      const spacing = random.pick([0, 0, 1.5])
      ops.push(`BT ${stretch} Tz ${spacing} Tc 1 0 0 1 ${pen} ${y} Tm`)
      let origin = pen
      for (let run = 0; run < random.int(1, 6); run++) {
        const text = Array.from({length: random.int(1, 5)}, () => random.int(0, 5) ? random.pick(letters) : ' ')
        const gap = random.pick([0, 0, 0, 1, 4, 30])
        if (gap || random.int(0, 1)) {
          pen += gap
          ops.push(`${Number((pen - origin).toFixed(5))} 0 Td`)
          origin = pen
        }
        const kern = random.pick([0, 0, 40, -60, -500])
        ops.push(`/${random.pick(['F1', 'F1', 'F2'])} ${size} Tf [${text.map(c => `(${c}) ${kern}`).join(' ')}] TJ`)
        for (const c of text) {
          const advance = widths[c] * size / 1000 * stretch / 100
          if (c !== ' ') truth.push({c, x1: pen, x2: pen + advance, y})
          pen += advance + (spacing - kern * size / 1000) * stretch / 100
        }
      }
      ops.push('ET')
    }
    const map = await extractPdfBytes(rawPdf(ops.join(' '), {widths}), {mergedRuns: true})
    const page = map.pages[0]
    if (page.status !== 'extracted') continue
    const inside = truth.filter(t => t.x2 >= 0 && t.x1 <= 300)
    const chars = Array.from(page.text)
    const seen = chars.flatMap((c, i) => /\s/.test(c) ? [] : [{c, i}])
    assert.deepEqual(seen.map(s => s.c).join(''), inside.map(t => t.c).join(''), `file ${n}`)
    for (const [k, {i}] of seen.entries()) {
      const box = boxAt(map, i)
      total++
      if (box.geometryPrecision !== 'glyph') continue
      measured++
      assert.ok(Math.abs(box.pdf[0] - inside[k].x1) <= 0.5 && Math.abs(box.pdf[2] - inside[k].x2) <= 0.5, `file ${n} character ${i}: ${box.pdf} vs ${inside[k].x1} ${inside[k].x2}`)
    }
  }
  assert.ok(total > 1500 && measured / total > 0.95, `${measured} of ${total} characters measured`)
})

const field = '/Type /Annot /Subtype /Widget /T (field name) /DA (/F1 12 Tf 0 g) /F 4 /Rect [40 100 240 130]'
const notes = (...bodies) => rawPdf(line('Invoice'), {page: `/Annots [${bodies.map((_, i) => `${7 + i} 0 R`).join(' ')}]`,
  catalog: `/AcroForm << /Fields [${bodies.flatMap((body, i) => body.includes('/Widget') ? [`${7 + i} 0 R`] : []).join(' ')}] /DR << /Font << /F1 4 0 R >> >> >>`, objects: bodies.map(body => `<< ${body} >>`)})

test('annotationText returns what fields and notes show, apart from the page text and without any author', async () => {
  const author = '/T (R. Example)'
  const note = more => `/Type /Annot /F 4 /Rect [240 130 40 100] ${author} ${more}`
  const file = notes(`${field} /FT /Tx /V (Pier 4)`, `${field} /FT /Ch /Ff 131072 /V (b) /Opt [[(a) (First)] [(b) (Second)]]`, `${field} /FT /Ch /V (One) /Opt [(One) (Two)]`,
    note('/Subtype /Text /Contents (Check the bolts)'), note('/Subtype /FreeText /DA (/F1 12 Tf 0 g) /Contents (Margin remark)'),
    note('/Subtype /Highlight /QuadPoints [40 240 200 240 40 215 200 215] /Contents (Why?)'), note('/Subtype /Popup /Parent 10 0 R'),
    note('/Subtype /Text /Contents (Hidden remark)').replace('/F 4', '/F 2'), note('/Subtype /Text /Contents (Off the screen)').replace('/F 4', '/F 32'),
    note('/Subtype /Link /Contents (A description)'), `${field} /FT /Tx /TU (A tool tip) /V ()`, `${field} /FT /Tx /Ff 8192 /V (hunter2)`, note('/Subtype /Square'))
  const [off, on] = [await extractPdfBytes(file), await extractPdfBytes(file, {annotationText: true})]
  const {annotations, ...page} = on.pages[0]
  assert.deepEqual(page, off.pages[0], 'text, offsets and coverage are the same')
  assert.deepEqual([on.extractionId, page.text, page.incompleteText], [off.extractionId, 'Invoice', true])
  const rect = [40, 100, 240, 130]
  assert.deepEqual(annotations.map(({kind, text}) => [kind, text]), [['Text', 'Check the bolts'], ['FreeText', 'Margin remark'], ['Highlight', 'Why?'], // PDF.js lists fields last
    ['Widget', 'Pier 4'], ['Widget', 'Second'], ['Widget', 'One']])
  assert.deepEqual([annotations[1].rect, annotations[3].rect], [rect, rect])
  for (const secret of ['Example', 'field name', 'tool tip', 'description', 'hunter2', 'Hidden', 'Off the']) assert.ok(!JSON.stringify(on).includes(secret), secret)
  const none = await extractPdfBytes(rawPdf(line('Invoice')), {annotationText: true})
  assert.deepEqual(none.pages[0].annotations, [])
  for (const annotationText of [1, 'true', null]) await rejectsClean(() => extractPdfBytes(file, {annotationText}), 'invalid options')
  // The page is only a form: there is no page text, but there is something to show.
  const blank = await extractPdfBytes(rawPdf('', {page: '/Annots [7 0 R]', objects: [`<< ${field} /FT /Tx /V (Pier 4) >>`]}), {annotationText: true})
  assert.deepEqual([blank.pages[0].reason, blank.pages[0].text, blank.pages[0].annotations.map(a => a.text)], ['noText', '', ['Pier 4']])
  assert.deepEqual(relocatePdf(typed('Pier 4'), blank, id).missingPages, [1])
})

test('annotationText reads host entries once, keeps selected boxes only, and never weakens the coverage check', async () => {
  const run = async (list, options = {annotationText: true}) => (await extractPdf(host({getAnnotations: async () => list}), options)).pages[0]
  const box = more => ({subtype: 'Widget', checkBox: true, exportValue: 'Yes', fieldValue: 'Yes', ...more})
  assert.deepEqual((await run([box(), box({fieldValue: 'Off'}), box({exportValue: 'Other'}), {subtype: 'Widget', radioButton: true, buttonValue: 'North', fieldValue: 'North'}])).annotations.map(a => a.text), ['Yes', 'North'])
  assert.deepEqual((await run([{subtype: 'Widget', combo: false, fieldValue: ['a', 'c'], options: [{exportValue: 'a', displayValue: 'A'}, {exportValue: 'b', displayValue: 'B'}, {exportValue: 'c', displayValue: 'C'}]}])).annotations, [{kind: 'Widget', text: 'A\nC'}])
  assert.deepEqual((await run([{subtype: 'Widget', defaultFieldValue: 'Preset'}, {subtype: 'Widget', fieldValue: '', defaultFieldValue: 'Preset'}])).annotations, [{kind: 'Widget', text: 'Preset'}])
  assert.deepEqual((await run([{subtype: 'Text', contents: 'Plain'}, {subtype: 'Text', contentsObj: {str: 'Rich'}, richText: {str: 'Rich'}}, {subtype: 'Text', richText: {str: 'Only rich'}}])).annotations.map(a => a.text), ['Plain', 'Rich', 'Only rich'])
  assert.deepEqual((await run([{subtype: 'Text', contentsObj: {str: 'x'}, rect: [0, 0, NaN, 1]}, {contentsObj: {str: 'y'}, rect: [3, 4, 1, 2]}])).annotations, [{kind: 'Text', text: 'x'}, {kind: 'Unknown', text: 'y', rect: [1, 2, 3, 4]}])
  let reads = 0
  const once = await run([{subtype: 'Text', get contentsObj() { reads++; return {str: 'Once'} }, get titleObj() { throw Error(SECRET) }}])
  assert.deepEqual([once.annotations[0].text, reads, once.incompleteText], ['Once', 1, true])
  // The list is left out when it could not be read. An empty list would say that there is nothing.
  for (const list of [null, [null], [{get fieldValue() { throw Error(SECRET) }}]]) {
    const page = await run(list)
    assert.deepEqual([page.annotations, page.incompleteText], [undefined, true])
  }
  assert.equal((await run([{subtype: 'Square', get rect() { throw Error(SECRET) }}])).incompleteText, undefined, 'the option does not change coverage')
})

test('confirmPdfRelocation refuses an option it does not know instead of asking for the choice again', async () => {
  const map = await textMap('Synthetic report')
  const own = {...typed('Synthetic'), version: id.version}
  const [choice] = relocatePdf(own, map, id, {includeSameRevision: true}).candidates
  const confirm = action => pdf.confirmPdfRelocation(own, map, id, choice, action)
  assert.equal(confirm(human).status, 'confirmed')
  for (const action of [{...human, includeSameRevision: true}, {x: 1}, {humanSelected: false, x: 1}]) throwsClean(() => confirm(action), 'invalid options')
  for (const action of [undefined, null, {}, true, {humanSelected: 1}, {humanSelected: false}, Object.create({humanSelected: true}), []]) assert.deepEqual(confirm(action), {status: 'reopenReview', reasons: ['humanSelectionRequired']})
})

test('the review state can ask for both options; without them it is the same as before', async () => {
  const map = await extractPdfBytes(spaced('(ABCD) Tj 0 -40 Td [(AB) -300 (CD)] TJ'))
  const input = {extraction: map, document: id, quotes: [{id: 'q', ref: typed('ABCD')}]}
  const plain = computeReviewState(input)
  assert.deepEqual([plain.items[0].matches.length, Object.hasOwn(plain.items[0], 'layoutCopies')], [1, false])
  assert.deepEqual(computeReviewState({...input, layoutCopies: false, inferredSpaces: false}), plain)
  const state = computeReviewState({...input, layoutCopies: true, inferredSpaces: true})
  assert.deepEqual(state.items[0].layoutCopies, {count: 1, truncated: false})
  assert.deepEqual(state.items[0].matches.map(match => match.kind), ['exact', 'reflow'])
  const decision = pdf.confirmPdfReflow(typed('ABCD'), map, id, state.items[0].matches[1].suggestion, human)
  assert.equal(decision.status, 'confirmed')
  assert.equal(computeReviewState({...input, inferredSpaces: true, decisions: [{quoteId: 'q', type: 'confirmed', decision}]}).items[0].status, 'confirmed')
  for (const bad of [{layoutCopies: 1}, {inferredSpaces: 'yes'}]) throwsClean(() => computeReviewState({...input, ...bad}), 'invalid options')
})

test('a file opened by the host and the same bytes give the same result with every option', async () => {
  const data = syntheticPdf({mediaBox: [0, 0, 300, 300], pages: [{lines: [{x: 40, y: 220, size: 16, text: 'Amount due 1240'}], annotations: [{subtype: 'Widget', box: [40, 100, 240, 130], text: 'x'}]}]})
  const options = {evidence: 'strict', mergedRuns: true, annotationText: true}
  const task = getDocument({data: data.slice(), verbosity: 0})
  try { assert.deepEqual(await extractPdf(await task.promise, options), await extractPdfBytes(data, options)) } finally { await task.destroy() }
})

// ---- C. Defects found by two reviews of the fixes above ----

/** A host page with these text items, and the operators `ops` in a 10 pt font inside one text block. */
const painted = (items, ops, options = {mergedRuns: true}) => extractPdf(host({commonObjs: {has: () => false}, getTextContent: async () => ({items}),
  getOperatorList: listOf([[31], [37, ['f', 10]], ...ops, [32]])}), options)
const moveTo = (x, y) => [42, [new Float32Array([1, 0, 0, 1, x, y])]]
const textAt = (str, x, y, width, more) => item(str, {width, transform: [10, 0, 0, 10, x, y], ...more})

test('mergedRuns: an item that says it is narrower than half a point is not taken as measured', async () => {
  const precision = async (items, ...ops) => {
    const map = await painted(items, ops)
    return map.pages[0].spans.map(span => boxAt(map, span.start).precisionReason ?? 'glyph')
  }
  const wide = text => shown(text, 1000)
  assert.deepEqual(await precision([textAt('i', 10, 50, 0.4)], moveTo(10, 50), wide('i')), ['unmatched-text'], 'one operator, 9.6 pt off')
  assert.deepEqual(await precision([textAt('ab', 10, 50, 0.4)], moveTo(10, 50), shown('a'), shown('b')), ['unmatched-text'], 'two operators, 9.6 pt off')
  assert.deepEqual(await precision([textAt('ab', 10, 50, 0.4)], moveTo(10, 50), wide('a'), wide('b')), ['unmatched-text'])
  assert.deepEqual(await precision([textAt('i', 10, 50, 0.5)], moveTo(10, 50), wide('i')), ['unmatched-text'], 'the edge of the tolerance')
  // White space at the end, with nothing after it to measure to.
  assert.deepEqual(await precision([textAt('i ', 10, 50, 0.4)], moveTo(10, 50), wide('i')), ['unmatched-text'])
  // The same narrow item, where the glyph really is that narrow.
  assert.deepEqual(await precision([textAt('i', 10, 50, 0.4)], moveTo(10, 50), shown('i', 40)), ['glyph'])
  assert.deepEqual(await precision([textAt('ab', 10, 50, 0.4)], moveTo(10, 50), shown('a', 20), shown('b', 20)), ['glyph'])
  // A gap at the end still counts up to the next glyph.
  assert.deepEqual(await precision([textAt('ab ', 10, 50, 14), textAt('c', 24, 50, 5)], moveTo(10, 50), shown('ab'), moveTo(24, 50), shown('c')), ['glyph', 'glyph'])
})

test('mergedRuns: a white-space item without a width has no measured cell, and says why', async () => {
  const [a, b] = [textAt('a', 10, 50, 5), textAt('b', 15.2, 50, 5)]
  const ops = [moveTo(10, 50), shown('a'), moveTo(15.2, 50), shown('b')]
  const gap = async width => {
    const map = await painted([a, textAt(' ', 15, 50, width), b], ops)
    assert.deepEqual([boxAt(map, 0).geometryPrecision, boxAt(map, 2).geometryPrecision], ['glyph', 'glyph'])
    return map.pages[0].spans[1]
  }
  for (const width of [0, -0.1, NaN, Infinity, undefined]) assert.equal((await gap(width)).precisionReason, 'unmatched-text', String(width))
  const measured = await gap(0.2)
  assert.deepEqual([measured.precisionReason, measured.positions.length], [undefined, 2])
})

test('P0-5: a made space right after a character outside the basic plane is listed too', async () => {
  const read = async (text, tj, unicode) => (await extractPdfBytes(layoutPdf({pages: [{runs: [{x: 40, y: 200, size: 20, text, tj}]}], unicode}))).pages[0]
  const gapAt = async (...args) => { const {text, inferredSpaces} = await read(...args); return [text, inferredSpaces] }
  assert.deepEqual(await gapAt('il', [-300, 0], {i: '😀'}), ['😀 l', [1]])
  assert.deepEqual(await gapAt('il', [-300, 0], {l: '😀'}), ['i 😀', [1]])
  assert.deepEqual(await gapAt('iMl', [-300, -300, 0], {i: '😀', M: '𠀀', l: '🧪'}), ['😀 𠀀 🧪', [1, 3]])
  assert.deepEqual(await gapAt('i l', [0, 0, 0], {i: '😀'}), ['😀 l', undefined], 'a painted space')
  // Right to left: the page paints the last letter first.
  const rtl = async (str, ...glyphs) => (await painted([textAt(str, 10, 50, 13, {dir: 'rtl'})], [moveTo(10, 50), [44, [glyphs.map(g => typeof g === 'string' ? {unicode: g, width: 500, isSpace: g === ' '} : g)]]], {})).pages[0].inferredSpaces
  assert.deepEqual(await rtl('😀 ו', 'ו', -300, '😀'), [1])
  assert.deepEqual(await rtl('ו 😀', '😀', -300, 'ו'), [1])
  assert.deepEqual(await rtl('ח ו', 'ו', -300, 'ח'), [1])
  assert.equal(await rtl('😀 ו', 'ו', ' ', '😀'), undefined)
})

const throwing = (key, more) => Object.defineProperty({...more}, key, {enumerable: true, get() { throw Error(SECRET) }})
const annotated = async (list, options) => (await extractPdf(host({getAnnotations: async () => list}), options)).pages[0]

test('annotationText: a menu entry without a value is not chosen because the field has no value either', async () => {
  const menu = (fieldValue, ...options) => ({subtype: 'Widget', combo: true, fieldValue, options})
  const ghost = {displayValue: 'Ghost option'}
  for (const list of [[menu(undefined, ghost)], [menu(null, {...ghost, exportValue: null})], [menu([undefined], ghost)], [menu([null], {...ghost, exportValue: null})]]) {
    const page = await annotated(list, {annotationText: true})
    assert.deepEqual([page.annotations, page.incompleteText], [[], undefined])
    assert.equal((await annotated(list)).incompleteText, undefined)
  }
  const chosen = await annotated([menu('b', {exportValue: 'a', displayValue: 'First'}, {exportValue: 'b', displayValue: 'Second'})], {annotationText: true})
  assert.deepEqual([chosen.annotations.map(a => a.text), chosen.incompleteText], [['Second'], true])
  // A form can use an empty value for an entry that shows text.
  assert.equal((await annotated([menu('', {exportValue: '', displayValue: 'Select a pier'})])).incompleteText, true)
})

test('annotationText: an annotation that cannot be read does not hide the stamp before it', async () => {
  const stamp = {subtype: 'Stamp', hasAppearance: true}
  const bad = {
    'a filled field': throwing('options', {subtype: 'Widget', fieldValue: 'filled'}), 'an empty field': throwing('options', {subtype: 'Widget'}),
    'a button': throwing('options', {subtype: 'Widget', pushButton: true}), 'a stamp without a picture': throwing('options', {subtype: 'Stamp'}),
    'a comment beside a value': {subtype: 'FreeText', fieldValue: 'x', contentsObj: throwing('str')}, 'a stamp with a value': throwing('options', {...stamp, fieldValue: 'x'}),
    'the value itself': throwing('fieldValue', {subtype: 'Widget'}), 'no object': null,
  }
  for (const [name, annotation] of Object.entries(bad)) for (const list of [[stamp, annotation], [annotation, stamp]]) for (const evidence of ['report', 'strict']) {
    const [off, on] = [await annotated(list, {evidence}), await annotated(list, {evidence, annotationText: true})]
    assert.deepEqual([off.evidence.drawnStamp, on.evidence.drawnStamp, off.incompleteText, on.incompleteText], [true, true, true, true], name)
    if (name !== 'a button') assert.equal(on.annotations, undefined, `${name}: not the same as none`)
    assert.ok(!JSON.stringify([off, on]).includes('private'))
  }
  const alone = annotation => Promise.all([undefined, true].map(async annotationText => (await annotated([annotation], {evidence: 'report', annotationText})).evidence.drawnStamp))
  for (const [name, annotation] of Object.entries(bad)) { const [off, on] = await alone(annotation); assert.equal(on, off, name) }
})

test('the review state reads a made-space list once, also when it refuses it', async () => {
  const map = structuredClone(await extractPdfBytes(spaced('[(A) -300 (B)] TJ')))
  const state = (inferredSpaces, on = true) => () => computeReviewState({extraction: {...map, pages: [{...map.pages[0], inferredSpaces}]}, document: id, quotes: [{id: 'q', ref: typed('AB')}], inferredSpaces: on})
  let reads = 0
  const list = length => Object.defineProperty(Object.assign([], {length}), 0, {enumerable: true, get() { reads++; return 1 }})
  throwsClean(state(list(2)), 'invalid extraction')
  assert.equal(reads, 1, 'a list with a hole')
  reads = 0
  assert.deepEqual(state(list(1))().items[0].matches.map(match => match.kind), ['reflow'])
  assert.equal(reads, 1, 'a good list')
  for (const bad of ['x', null, {length: 1}, [9]]) throwsClean(state(bad), 'invalid extraction')
  assert.equal(state(Array(1), false)().items[0].status, 'missing', 'without the option nothing uses the list')
})

test('OCR leaves nothing on the page that was measured on the text it replaced', async () => {
  const before = await extractPdfBytes(spaced('[(A) -300 (B)] TJ BT'), {evidence: 'report', annotationText: true})
  assert.deepEqual([before.pages[0].inferredSpaces, before.pages[0].evidence !== undefined], [[1], true])
  const same = unchanged(before)
  const result = {page: 1, text: 'X', confidence: 1, ambiguities: [], spans: []}
  const [page] = applyOcrResults(before, [result]).pages
  assert.deepEqual([Object.hasOwn(page, 'inferredSpaces'), Object.hasOwn(page, 'evidence'), page.text], [false, false, 'X'])
  assert.deepEqual([page.annotations, page.view, page.label], [before.pages[0].annotations, before.pages[0].view, before.pages[0].label], 'what the file says about the page stays')
  same()
  // A map that an earlier version stored is cleaned by the next reading.
  const old = structuredClone(applyOcrResults(before, [result]))
  old.pages[0].inferredSpaces = [1]
  assert.equal(Object.hasOwn(applyOcrResults(old, [result]).pages[0], 'inferredSpaces'), false)
})

test('P1-2: an error of PDF.js that cannot be read is refused with the fixed message', async t => {
  Object.defineProperty(InvalidPDFException.prototype, 'name', {configurable: true, get() { throw Error(SECRET) }, set() {}})
  t.after(() => { delete InvalidPDFException.prototype.name })
  const error = await rejectsClean(() => extractPdfBytes(new TextEncoder().encode('%PDF-1.7\nnot a file')), 'invalid PDF', ['private'])
  assert.equal(error.code, 'invalidPdf')
})

test('P0-6: one operator can repeat a picture any number of times, and a list of places that is not one counts as the whole page', async () => {
  const read = (places, evidence = 'report', op = [88, ['im', 20, 10, places]]) => extractPdf(host({getOperatorList: listOf([shown('ok'), op])}), {evidence})
  const seen = async (...args) => { const [page] = (await read(...args)).pages; return [page.incompleteText, page.evidence.imageArea] }
  assert.deepEqual(await seen(new Float32Array([0, 0, 100, 50])), [undefined, 0.02])
  assert.deepEqual(await seen([0, 0, 100, 50]), [undefined, 0.02])
  assert.deepEqual(await seen(new Float32Array()), [undefined, 0])
  const many = new Float32Array(600_000)
  assert.deepEqual(await seen(many), [undefined, 1])
  assert.deepEqual(await seen(many, 'report', [89, ['im', 20, 0, 0, 10, many]]), [undefined, 1])
  assert.equal((await read(many)).extractionId, (await read(many, 'off')).extractionId, 'a report never changes what the page is worth')
  for (const places of [new DataView(new ArrayBuffer(16)), new Float32Array([0, 0, 100]), [0, 0, 100], new Float32Array([5]), [0, , 1, 1], null, 'x', new BigInt64Array(2)]) {
    assert.deepEqual(await seen(places), [undefined, 1], String(places))
  }
})

test('reflow: an Arabic or Hebrew character that stands for several letters is found by its letters', async () => {
  const forms = {'\ufefb': 'لا', '\ufefc': 'لا', '\ufef7': 'لأ', '\ufef8': 'لأ', '\ufef5': 'لآ', '\ufef6': 'لآ', '\ufef9': 'لإ', '\ufefa': 'لإ', '\ufb4f': 'אל', '\ufdf2': 'الله'}
  const run = {x: 40, y: 200, size: 20, rtl: true}
  for (const [form, letters] of Object.entries(forms)) {
    const [before, after] = form === '\ufb4f' ? ['ג', 'ם'] : ['س', 'م']
    const map = await extractPdfBytes(layoutPdf({pages: [{runs: [{...run, text: 'iMl', paint: 'iMl'}]}], unicode: {i: after, M: form, l: before}}))
    const shownAs = before + form + after, word = before + letters + after
    assert.deepEqual([map.pages[0].text, map.pages[0].incompleteText], [shownAs, undefined])
    assert.equal(relocatePdf(typed(word), map, id).status, 'missing', 'an exact search compares the characters')
    const review = relocatePdfReflow(typed(word), map, id)
    assert.deepEqual([review.status, review.suggestions.length, review.uniquenessProven], ['suggested', 1, false], word)
    const [choice] = review.suggestions
    assert.deepEqual([choice.transforms, choice.segments], [['ligature'], [{page: 1, start: 0, end: 3, quote: shownAs}]])
    const decision = pdf.confirmPdfReflow(typed(word), map, id, choice, human)
    assert.equal(decision.status, 'confirmed')
    assert.equal(pdf.revalidatePdfReflow(JSON.parse(JSON.stringify(decision)), map, id).status, 'valid')
    // Never half of the character, and never other letters.
    for (const part of [before + letters[0], letters.slice(1) + after, before + after, before + [...letters].reverse().join('') + after]) assert.equal(relocatePdfReflow(typed(part), map, id).status, 'none', part)
    // The other way: the old revision has the one character.
    assert.deepEqual(relocatePdfReflow(typed(shownAs), await textMap(`x ${word} y`), id).suggestions[0].transforms, ['ligature'])
    assert.deepEqual(relocatePdfReflow(typed(shownAs), map, id).suggestions[0].transforms, [])
  }
  // A program that writes lam-alef as one character often writes the letters around it in their joined forms as well.
  const joined = await textMap('\ufeb3\ufefc\ufee1 \ufecb\ufee0\ufef4\ufedc\ufee2')
  assert.deepEqual(relocatePdfReflow(typed('سلام عليكم'), joined, id).suggestions[0].transforms, ['ligature'])
  // One character for a whole phrase has spaces inside. It has no place for each word, so it stays one character.
  assert.equal(relocatePdfReflow(typed('جلجلاله'), await textMap('\ufdfb'), id).status, 'none')
  assert.equal(relocatePdfReflow(typed('\ufdfb'), await textMap('\ufdfb'), id).status, 'suggested')
})
