// SA-06 PDF geometry adapter, tested with the real optional pdfjs-dist devDependency and a synthetic PDF.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import {anchor, resolve} from '../index.js'
import {extractPdf, extractPdfBytes, highlight, loadPdfJs, pdfSource, resolvePdf} from '../pdf.js'
import {COVER_LINES, REPORT_LINES, syntheticPdf, twoPagePdf} from '../fixtures/synthetic-pdf.js'
import {deepFreeze, rejectsClean, rng, throwsClean, unchanged} from './helpers.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ROTATIONS = [0, 90, 180, 270]
const REPORT_TEXT = REPORT_LINES.map(l => l.text).join('\n')
const COVER_TEXT = COVER_LINES.map(l => l.text).join('\n')
const QUOTE = 'control sample'
const SECOND = REPORT_TEXT.indexOf(QUOTE, REPORT_TEXT.indexOf(QUOTE) + 1) // ASCII: code points equal UTF-16 here
const id = version => ({scope: 'lab', id: 'field-report', version})
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`)

/** Rotate a normalized box of the unrotated page clockwise, as a viewer applies /Rotate (independent oracle). */
function rotateNormalized({x, y, width, height}, rotation) {
  if (rotation === 0) return {x, y, width, height}
  if (rotation === 90) return {x: 1 - y - height, y: x, width: height, height: width}
  if (rotation === 180) return {x: 1 - x - width, y: 1 - y - height, width, height}
  return {x: y, y: 1 - x - width, width: height, height: width}
}

/** Normalized box from PDF.js's own viewport transform: the second independent oracle. */
async function pdfjsNormalized(data, pageNumber, [x1, y1, x2, y2]) {
  const task = pdfjs.getDocument({data: data.slice(), verbosity: 0, isEvalSupported: false})
  try {
    const page = await (await task.promise).getPage(pageNumber)
    const viewport = page.getViewport({scale: 1})
    const points = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(([x, y]) => viewport.convertToViewportPoint(x, y))
    const xs = points.map(p => p[0])
    const ys = points.map(p => p[1])
    return {x: Math.min(...xs) / viewport.width, y: Math.min(...ys) / viewport.height,
      width: (Math.max(...xs) - Math.min(...xs)) / viewport.width, height: (Math.max(...ys) - Math.min(...ys)) / viewport.height}
  } finally {
    await task.destroy()
  }
}

// Normalized values are rounded to 6 places, so two of them may differ by 1e-6 plus float noise.
const closeBox = (a, b, eps = 2e-6) => ['x', 'y', 'width', 'height'].forEach(k => close(a[k], b[k], eps))

test('ambiguous case written first: an OCR-only page in a new revision needs extraction, never "missing"', async () => {
  const before = await extractPdfBytes(twoPagePdf())
  const ref = anchor(pdfSource(before, id('r1')), {page: 2, start: SECOND, end: SECOND + QUOTE.length})
  const scanned = await extractPdfBytes(twoPagePdf({ocr: true}))
  assert.equal(scanned.pages[1].status, 'needsExtraction')
  assert.equal(scanned.pages[1].reason, 'noText')
  assert.equal(scanned.pages[1].text, '')
  assert.deepEqual(scanned.needsExtraction, [2])
  // The core alone would say "missing" because the page text is empty; the adapter refuses to conclude that.
  assert.equal(resolve(ref, pdfSource(scanned, id('r2'))).status, 'missing')
  assert.deepEqual(resolvePdf(ref, scanned, id('r2')), {status: 'needsExtraction', pages: [2]})
  assert.deepEqual(resolvePdf(ref, scanned, id('r1')), {status: 'needsExtraction', pages: [2]})
  assert.deepEqual(highlight(scanned, {page: 2, start: 0, end: 1}), {status: 'needsExtraction', pages: [2]})
  // Extracted pages still verify in the same revision.
  const cover = anchor(pdfSource(before, id('r1')), {page: 1, start: 0, end: 9})
  assert.deepEqual(resolvePdf(cover, scanned, id('r1')), {status: 'verified'})
})

test('extraction map: physical pages, labels, code point spans and deterministic output', async () => {
  const data = twoPagePdf()
  const ext = await extractPdfBytes(data)
  assert.equal(ext.pageCount, 2)
  assert.equal(ext.truncated, false)
  assert.deepEqual(ext.needsExtraction, [])
  assert.deepEqual(ext.pages.map(p => [p.page, p.label, p.rotation, p.status]), [[1, 'i', 0, 'extracted'], [2, '1', 0, 'extracted']])
  assert.deepEqual(ext.pages.map(p => p.text), [COVER_TEXT, REPORT_TEXT])
  assert.deepEqual(ext.pages[1].view, [0, 0, 612, 792])
  assert.deepEqual(ext.pages[1].size, {width: 612, height: 792})
  assert.deepEqual(ext.pages[1].spans.map(s => [s.start, s.end]), [[0, 42], [43, 85], [86, 118]])
  assert.deepEqual(ext.pages[1].spans[1].quad, [72, 597.102, 323.328, 597.102, 323.328, 610.052, 72, 610.052])
  assert.deepEqual(await extractPdfBytes(data), ext, 'same bytes, same map')
  assert.deepEqual(JSON.parse(JSON.stringify(ext)), ext, 'plain JSON')
  assert.deepEqual(syntheticPdf({pages: [{lines: REPORT_LINES}]}), syntheticPdf({pages: [{lines: REPORT_LINES}]}))
  assert.ok(data.every(byte => byte >= 0x0a && byte < 0x7f), 'the fixture is plain ASCII')
})

test('legacy uniform mode: the same occurrence highlights identically at 0, 90, 180 and 270 degrees', async () => {
  const range = {page: 2, start: SECOND, end: SECOND + QUOTE.length}
  // Uniform split of the item advance by code point (documented approximation), from the fixture's own numbers.
  const advance = 251.328 / 42
  const expectedPdf = [72 + 13 * advance, 600 - 0.207 * 14, 72 + 27 * advance, 600 + 0.718 * 14]
  let base
  let baseMap
  for (const rotation of ROTATIONS) {
    const data = twoPagePdf({rotate: rotation})
    const ext = await extractPdfBytes(data, {glyphMetrics: false})
    assert.equal(ext.pages[1].rotation, rotation)
    baseMap ??= ext.pages[1]
    assert.equal(ext.pages[1].text, baseMap.text, 'the extraction map text does not depend on /Rotate')
    assert.deepEqual(ext.pages[1].spans, baseMap.spans, 'nor do its code point spans and PDF quads')
    assert.deepEqual(ext.pages[1].size, rotation % 180 ? {width: 792, height: 612} : {width: 612, height: 792})
    const source = pdfSource(ext, id(`rot-${rotation}`))
    const ref = anchor(source, range)
    assert.equal(ref.quote, QUOTE)
    assert.deepEqual(resolvePdf(ref, ext, id(`rot-${rotation}`)), {status: 'verified'})
    const hl = highlight(ext, range)
    assert.equal(hl.status, 'highlighted')
    assert.equal(hl.boxes.length, 1)
    const [box] = hl.boxes
    assert.deepEqual([box.start, box.end, box.visibility], [SECOND, SECOND + QUOTE.length, 'visible'])
    box.pdf.forEach((v, i) => close(v, expectedPdf[i], 1e-4))
    closeBox(box.normalized, await pdfjsNormalized(data, 2, box.pdf))
    if (rotation === 0) base = hl
    else {
      assert.deepEqual(hl.boxes[0].pdf, base.boxes[0].pdf, 'physical PDF coordinates do not depend on /Rotate')
      closeBox(hl.boxes[0].normalized, rotateNormalized(base.boxes[0].normalized, rotation))
    }
  }
})

test('cropped and offset pages use the CropBox clipped to the MediaBox', async () => {
  const layouts = [
    {cropBox: [36, 72, 576, 720], view: [36, 72, 576, 720]},
    {mediaBox: [10, 20, 622, 812], view: [10, 20, 622, 812]},
    {mediaBox: [0, 0, 612, 792], cropBox: [-50, 300, 400, 900], view: [0, 300, 400, 792]},
  ]
  const range = {page: 2, start: SECOND, end: SECOND + QUOTE.length}
  for (const layout of layouts) {
    let base
    for (const rotation of ROTATIONS) {
      const data = twoPagePdf({rotate: rotation, mediaBox: layout.mediaBox, cropBox: layout.cropBox})
      const ext = await extractPdfBytes(data)
      assert.deepEqual(ext.pages[1].view, layout.view)
      const hl = highlight(ext, range)
      closeBox(hl.boxes[0].normalized, await pdfjsNormalized(data, 2, hl.boxes[0].pdf))
      if (!base) base = hl
      else {
        assert.deepEqual(hl.boxes[0].pdf, base.boxes[0].pdf)
        closeBox(hl.boxes[0].normalized, rotateNormalized(base.boxes[0].normalized, rotation))
      }
    }
  }
  // PDF.js 6 drops glyphs whose origin lies outside the crop, so a crop change changes the page text. The moved
  // quote is then a candidate in the new revision, never a silent verification.
  const uncropped = await extractPdfBytes(twoPagePdf())
  const ref = anchor(pdfSource(uncropped, id('1')), {page: 2, start: SECOND, end: SECOND + QUOTE.length})
  const croppedOut = await extractPdfBytes(twoPagePdf({cropBox: [36, 72, 576, 650]}))
  assert.deepEqual(croppedOut.needsExtraction, [1], 'a cover cropped to nothing has no text layer: an explicit gap')
  assert.deepEqual(resolvePdf(ref, croppedOut, id('2')), {status: 'needsExtraction', pages: [1]})
  const cropped = await extractPdfBytes(syntheticPdf({labels: true,
    pages: [{lines: COVER_LINES}, {lines: REPORT_LINES, cropBox: [36, 72, 576, 650]}]}))
  assert.equal(cropped.pages[1].text, REPORT_LINES.slice(1).map(l => l.text).join('\n'))
  const moved = resolvePdf(ref, cropped, id('2'))
  assert.deepEqual(moved, {status: 'candidate', candidate: {page: 2, start: 13, end: 27}})
  assert.equal(highlight(cropped, moved.candidate).boxes[0].visibility, 'visible')
  assert.deepEqual(resolvePdf(ref, cropped, id('1')), {status: 'conflict'}, 'a reused version label is a conflict')
  // A glyph kept by PDF.js can still overhang the crop: its box says so.
  const partial = await extractPdfBytes(twoPagePdf({cropBox: [36, 72, 576, 605]}))
  assert.equal(highlight(partial, {page: 2, start: 13, end: 14}).boxes[0].visibility, 'partial')
})

test('boxes outside the visible page are reported as hidden, not dropped', async () => {
  const doc = {numPages: 1, async getPage() {
    return {view: [0, 0, 100, 100], rotate: 0, async getTextContent() {
      return {items: [{str: 'in', width: 10, height: 10, transform: [10, 0, 0, 10, 10, 50], hasEOL: true},
        {str: 'out', width: 15, height: 10, transform: [10, 0, 0, 10, 10, 150]}]}
    }}
  }}
  const ext = await extractPdf(doc)
  assert.equal(ext.pages[0].text, 'in\nout')
  assert.deepEqual(highlight(ext, {page: 1, start: 0, end: 6}).boxes.map(b => b.visibility), ['visible', 'hidden'])
})

test('a new revision with a rotated cover page yields a candidate whose highlight lands on page 2', async () => {
  const v1 = await extractPdfBytes(syntheticPdf({pages: [{lines: REPORT_LINES}]}))
  const quote = 'Trial 2: the control sample'
  const start = REPORT_TEXT.indexOf(quote)
  const ref = anchor(pdfSource(v1, id('1')), {page: 1, start, end: start + quote.length})
  const v2 = await extractPdfBytes(twoPagePdf({rotate: 90}))
  const result = resolvePdf(ref, v2, id('2'))
  assert.deepEqual(result, {status: 'candidate', candidate: {page: 2, start, end: start + quote.length}})
  const hl = highlight(v2, result.candidate)
  assert.equal(hl.rotation, 90)
  assert.equal(hl.boxes[0].visibility, 'visible')
  // Repeated quotes stay ambiguous through the adapter.
  const twice = anchor(pdfSource(v1, id('1')), {page: 1, start: SECOND, end: SECOND + QUOTE.length})
  assert.deepEqual(resolvePdf(twice, v2, id('2')), {status: 'ambiguous'})
  assert.deepEqual(resolvePdf(twice, await extractPdfBytes(twoPagePdf({ocr: true})), id('2')), {status: 'needsExtraction', pages: [2]})
})

test('page rotation is normalized and limits make truncation explicit', async () => {
  const minus = await extractPdfBytes(twoPagePdf({rotate: -90}))
  assert.equal(minus.pages[0].rotation, 270)
  const limited = await extractPdfBytes(twoPagePdf(), {maxPages: 1})
  assert.equal(limited.truncated, true)
  assert.deepEqual(limited.needsExtraction, [2])
  assert.deepEqual(limited.pages[1], {page: 2, label: '1', rotation: null, view: null,
    size: null, status: 'needsExtraction', reason: 'limit', text: '', spans: []})
  const short = await extractPdfBytes(twoPagePdf(), {maxCharsPerPage: 60})
  assert.deepEqual([short.pages[0].status, short.pages[1].status, short.pages[1].reason], ['extracted', 'needsExtraction', 'limit'])
  for (const options of [null, {maxPages: 0}, {maxCharsPerPage: 0}, {maxPages: 1.5}, {pages: 2}]) {
    await rejectsClean(() => extractPdfBytes(twoPagePdf(), options), 'invalid options')
  }
})

test('caller bytes are copied, never detached or changed', async () => {
  const data = twoPagePdf()
  const copy = data.slice()
  await extractPdfBytes(data)
  assert.equal(data.byteLength, copy.byteLength)
  assert.deepEqual(data, copy)
})

test('malformed PDFs, documents, extractions and ranges are rejected with fixed messages', async () => {
  const SECRET = 'SECRET-9d1e'
  await rejectsClean(() => extractPdfBytes('not bytes'), 'invalid PDF data')
  await rejectsClean(() => extractPdfBytes(new Uint8Array()), 'invalid PDF data')
  await rejectsClean(() => extractPdfBytes(new TextEncoder().encode(`${SECRET} not a pdf`)), 'invalid PDF', [SECRET])
  await rejectsClean(() => extractPdf(null), 'invalid PDF document')
  await rejectsClean(() => extractPdf({numPages: 0, getPage() {}}), 'invalid PDF document')
  await rejectsClean(() => extractPdf({numPages: 200001, getPage() {}}), 'page limit exceeded')
  const ext = deepFreeze(await extractPdfBytes(twoPagePdf()))
  throwsClean(() => pdfSource(ext, {scope: 'lab', id: 'x'}), 'invalid document')
  throwsClean(() => pdfSource(ext, {...id('1'), extra: SECRET}), 'invalid document', [SECRET])
  throwsClean(() => pdfSource({...ext, pageCount: 3}, id('1')), 'invalid extraction')
  throwsClean(() => pdfSource({...ext, pages: [ext.pages[1], ext.pages[0]]}, id('1')), 'invalid extraction')
  throwsClean(() => pdfSource({...ext, needsExtraction: [1]}, id('1')), 'invalid extraction')
  throwsClean(() => highlight({...ext, pages: [ext.pages[0], {...ext.pages[1], spans: [{start: 5, end: 2}]}]},
    {page: 2, start: 0, end: 3}), 'invalid extraction')
  throwsClean(() => highlight(ext, {page: 3, start: 0, end: 1}), 'invalid coordinates')
  throwsClean(() => highlight(ext, {page: 2, start: 3, end: 3}), 'invalid coordinates')
  throwsClean(() => highlight(ext, null), 'invalid coordinates')
  throwsClean(() => highlight(ext, {page: 2, start: 0, end: 500}), 'invalid range')
  const ref = anchor(pdfSource(ext, id('1')), {page: 2, start: 0, end: 5})
  throwsClean(() => resolvePdf({...ref, scope: SECRET}, ext, id('1')), 'wrong document', [SECRET])
})

test('duck-typed documents: astral text maps to code point offsets, failures become explicit gaps', async () => {
  const fake = {
    numPages: 3,
    async getPage(n) {
      if (n === 3) throw new Error('broken page')
      return {
        view: [0, 0, 100, 200], rotate: n === 2 ? 450 : 0,
        async getTextContent() {
          return n === 1
            ? {items: [{str: 'A😀B', dir: 'ltr', width: 30, height: 10, transform: [10, 0, 0, 10, 10, 100], hasEOL: true},
              {str: 'e\u0301', dir: 'ltr', width: 10, height: 10, transform: [10, 0, 0, 10, 10, 80], hasEOL: false}], styles: {}}
            : {items: [{str: '   ', dir: 'ltr', width: 9, height: 10, transform: [10, 0, 0, 10, 0, 0]}], styles: {}}
        },
      }
    },
  }
  const ext = await extractPdf(fake)
  assert.deepEqual(ext.pages.map(p => [p.status, p.reason, p.rotation]), [['extracted', undefined, 0], ['needsExtraction', 'noText', 90],
    ['needsExtraction', 'error', null]])
  assert.equal(ext.pages[0].text, 'A😀B\ne\u0301')
  assert.deepEqual(ext.pages[0].spans.map(s => [s.start, s.end]), [[0, 3], [4, 6]])
  const hl = highlight(ext, {page: 1, start: 1, end: 2}) // the emoji, one code point wide
  assert.deepEqual(hl.boxes[0].pdf, [20, 98, 30, 108])
  assert.deepEqual(hl.boxes[0].normalized, {x: 0.2, y: 0.46, width: 0.1, height: 0.05})
  const across = highlight(ext, {page: 1, start: 2, end: 6})
  assert.deepEqual(across.boxes.map(b => [b.start, b.end]), [[2, 3], [4, 6]], 'the synthetic line break has no box')
  assert.deepEqual(ext.needsExtraction, [2, 3])
})

test('optional dependency: pdfjs-dist is a dev and optional peer dependency only', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.optionalDependencies, undefined)
  assert.ok(pkg.devDependencies['pdfjs-dist'])
  assert.ok(pkg.peerDependencies['pdfjs-dist'])
  assert.deepEqual(pkg.peerDependenciesMeta, {'pdfjs-dist': {optional: true}, react: {optional: true}})
  for (const file of ['index.js', 'relocation.js', 'w3c.js', 'internal/text.js', 'fixtures/synthetic-pdf.js']) {
    assert.ok(!readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').includes('pdfjs'), `${file} must not touch pdfjs`)
  }
  const adapter = readFileSync(new URL('../pdf.js', import.meta.url), 'utf8')
  assert.ok(!/^\s*import\s[^(]*pdfjs/m.test(adapter), 'the adapter loads pdfjs-dist only through a dynamic import')
})

test('the core, the W3C adapter and the PDF adapter module load and run without pdfjs-dist', () => {
  const hook = `export async function resolve(specifier, context, next) {
    if (specifier === 'pdfjs-dist' || specifier.startsWith('pdfjs-dist/')) {
      throw Object.assign(new Error('blocked for test'), {code: 'ERR_MODULE_NOT_FOUND'})
    }
    return next(specifier, context)
  }`
  const register = `import {register} from 'node:module'; register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)})`
  const script = `
    const root = ${JSON.stringify(new URL('..', import.meta.url).href)}
    const core = await import(root + 'index.js')
    const w3c = await import(root + 'w3c.js')
    const pdf = await import(root + 'pdf.js')
    const doc = {scope: 's', id: 'i', version: '1', pages: ['A 🌍 result']}
    const ref = core.anchor(doc, {page: 1, start: 2, end: 3})
    const target = w3c.toSpecificResource(ref, doc, {resources: ['urn:x:1']})
    const ext = await pdf.extractPdf({numPages: 1, async getPage() { return {view: [0, 0, 10, 10], rotate: 0,
      async getTextContent() { return {items: [{str: 'A 🌍 result', width: 9, height: 1, transform: [1, 0, 0, 1, 0, 0]}]} }} }})
    let loadError = ''
    try { await pdf.loadPdfJs() } catch (error) { loadError = error.message }
    console.log(JSON.stringify({
      resolved: core.resolve(ref, {...doc, version: '2', pages: ['cover', ...doc.pages]}),
      roundTrip: w3c.fromSpecificResource(target, doc, {resources: ['urn:x:1']}).status,
      pdf: pdf.resolvePdf(ref, ext, {scope: 's', id: 'i', version: '1'}),
      loadError,
    }))`
  const run = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(register)}`,
    '--input-type=module', '-e', script], {cwd: ROOT, encoding: 'utf8'})
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), {
    resolved: {status: 'candidate', candidate: {page: 2, start: 2, end: 3}},
    roundTrip: 'anchored',
    pdf: {status: 'verified'},
    loadError: 'pdfjs-dist is not installed',
  })
})

test('the real loader returns PDF.js when it is installed', async () => {
  const lib = await loadPdfJs()
  assert.equal(typeof lib.getDocument, 'function')
})

test('inputs stay unchanged across adapter calls', async () => {
  const ext = deepFreeze(await extractPdfBytes(twoPagePdf({rotate: 180})))
  const range = deepFreeze({page: 2, start: SECOND, end: SECOND + QUOTE.length})
  const identity = deepFreeze(id('1'))
  const checks = [unchanged(ext), unchanged(range), unchanged(identity)]
  const ref = deepFreeze(anchor(pdfSource(ext, identity), range))
  resolvePdf(ref, ext, identity)
  const hl = highlight(ext, range)
  hl.boxes[0].pdf[0] = -1
  for (const check of checks) check()
  assert.notEqual(highlight(ext, range).boxes[0].pdf[0], -1)
})

test('property: random ranges, rotations and crops agree with the PDF.js viewport oracle (seeded, 48 cases)', async () => {
  const next = rng(0x5a06)
  const crops = [undefined, [36, 72, 576, 720], [100, 400, 500, 700]]
  for (let n = 0; n < 48; n++) {
    const rotation = next.pick(ROTATIONS)
    const cropBox = next.pick(crops)
    const data = twoPagePdf({rotate: rotation, cropBox})
    const ext = await extractPdfBytes(data)
    const page = next.int(1, 2)
    const length = Array.from(ext.pages[page - 1].text).length
    const start = next.int(0, length - 2)
    const end = next.int(start + 1, Math.min(length, start + 30))
    const hl = highlight(ext, {page, start, end})
    for (const box of hl.boxes) {
      assert.ok(box.start >= start && box.end <= end && box.start < box.end)
      closeBox(box.normalized, await pdfjsNormalized(data, page, box.pdf))
    }
  }
})

// Minimized regressions from the cross-family adversarial review. Each one failed before its fix.

test('review regression: a Node.js Buffer (what fs.readFile returns) is copied into a plain Uint8Array', async () => {
  const raw = twoPagePdf()
  const expected = await extractPdfBytes(raw)
  // Before the fix PDF.js threw its own "Please provide binary data as `Uint8Array`, rather than `Buffer`" error.
  const buffer = Buffer.from(raw)
  const before = Buffer.from(buffer)
  assert.deepEqual(await extractPdfBytes(buffer), expected)
  assert.equal(buffer.buffer.detached, false)
  assert.ok(buffer.equals(before), 'the caller Buffer is unchanged')
  // A view with an offset into a larger buffer (as pooled Buffers are) copies only its own bytes.
  const pool = new Uint8Array(raw.length + 16).fill(0x25)
  pool.set(raw, 8)
  const view = Buffer.from(pool.buffer, 8, raw.length)
  assert.deepEqual(await extractPdfBytes(view), expected)
  assert.equal(pool.buffer.detached, false)
  assert.deepEqual([pool[7], pool[8 + raw.length]], [0x25, 0x25])
})

test('review regression: synchronous PDF.js errors and cleanup failures never leak PDF.js messages', () => {
  // Replace pdfjs-dist with a stub that throws inside getDocument() (before the fix this ran outside the try block)
  // and whose destroy() rejects. Every message carries a marker that must never reach the caller.
  const stub = `export function getDocument(params) {
    globalThis.osaSeen.push(params.data.constructor.name + ':' + params.data.byteOffset + ':' + params.data.byteLength)
    if (globalThis.osaMode === 'throw') throw new Error('SECRET-sync from PDF.js')
    const page = {view: [0, 0, 10, 10], rotate: 0,
      async getTextContent() { return {items: [{str: 'ok', width: 2, height: 1, transform: [1, 0, 0, 1, 0, 0]}]} }}
    const promise = globalThis.osaMode === 'reject' ? Promise.reject(new Error('SECRET-async from PDF.js'))
      : Promise.resolve({numPages: globalThis.osaMode === 'empty' ? 0 : 1, getPage: async () => page})
    return {promise, destroy: () => Promise.reject(new Error('SECRET-destroy from PDF.js'))}
  }`
  const hook = `export async function resolve(specifier, context, next) {
    if (specifier === 'pdfjs-dist/legacy/build/pdf.mjs')
      return {url: ${JSON.stringify(`data:text/javascript,${encodeURIComponent(stub)}`)}, shortCircuit: true}
    return next(specifier, context)
  }`
  const register = `import {register} from 'node:module'; register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)})`
  const script = `
    const pdf = await import(${JSON.stringify(new URL('../pdf.js', import.meta.url).href)})
    globalThis.osaSeen = []
    const outcomes = {}
    for (const mode of ['throw', 'reject', 'destroy', 'empty']) {
      globalThis.osaMode = mode
      try {
        const extraction = await pdf.extractPdfBytes(Buffer.from('%PDF-stub'))
        outcomes[mode] = extraction.pages[0].text
      } catch (error) {
        outcomes[mode] = error.message
      }
    }
    console.log(JSON.stringify({outcomes, seen: globalThis.osaSeen}))`
  const run = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(register)}`,
    '--input-type=module', '-e', script], {cwd: ROOT, encoding: 'utf8'})
  assert.equal(run.status, 0, run.stderr)
  assert.ok(!run.stdout.includes('SECRET'), 'no PDF.js message reaches the caller')
  assert.deepEqual(JSON.parse(run.stdout), {
    outcomes: {throw: 'invalid PDF', reject: 'invalid PDF', destroy: 'ok', empty: 'invalid PDF'},
    seen: ['Uint8Array:0:9', 'Uint8Array:0:9', 'Uint8Array:0:9', 'Uint8Array:0:9'],
  })
})

test('review regression: sparse page labels become null, never undefined', async () => {
  const page = {view: [0, 0, 100, 100], rotate: 0,
    async getTextContent() { return {items: [{str: 'Hello', width: 20, height: 10, transform: [10, 0, 0, 10, 10, 50]}]} }}
  const sparse = {numPages: 2, getPageLabels: async () => [, '2'], getPage: async () => page} // eslint-disable-line no-sparse-arrays
  const ext = await extractPdf(sparse)
  // Before the fix pages[0].label was undefined, outside the declared string | null.
  assert.deepEqual(ext.pages.map(p => p.label), [null, null])
  assert.deepEqual(JSON.parse(JSON.stringify(ext)), ext)
  const labels = ['i', '1']
  const ok = await extractPdf({...sparse, getPageLabels: async () => labels})
  labels[0] = 'changed'
  assert.deepEqual(ok.pages.map(p => p.label), ['i', '1'], 'labels are copied from the PDF.js array')
})

test('review regression: coordinates past the PDF real-number limit never become Infinity or NaN', async () => {
  const items = [{str: 'ABCD', width: 40, height: 10, transform: [10, 0, 0, 10, 10, 50]}]
  const docWith = ({view = [0, 0, 200, 200], list = items, styles = {}} = {}) => ({numPages: 1,
    getPage: async () => ({view, rotate: 0, getTextContent: async () => ({items: list, styles})})})
  const ext = await extractPdf(docWith())
  const withQuad = quad => ({...ext, pages: [{...ext.pages[0], spans: [{...ext.pages[0].spans[0], quad}]}]})
  const points = ext.pages[0].spans[0].quad
  const range = {page: 1, start: 0, end: 4}
  const spans = Object.setPrototypeOf(Array(1), ext.pages[0].spans)
  throwsClean(() => highlight({...ext, pages: [{...ext.pages[0], spans}]}, range), 'invalid extraction')
  const inherited = Object.setPrototypeOf(Array(8), points)
  throwsClean(() => highlight(withQuad(inherited), range), 'invalid extraction')
  const sparse = Array(8)
  sparse[Symbol.iterator] = () => points.values()
  throwsClean(() => highlight(withQuad(sparse), range), 'invalid extraction')
  // Before the fix: pdf [Infinity, 0, Infinity, 10] and normalized.x Infinity (null in JSON).
  throwsClean(() => highlight(withQuad([1e306, 0, 1e306 + 10, 0, 1e306 + 10, 10, 1e306, 10]), {page: 1, start: 0, end: 4}),
    'invalid extraction')
  throwsClean(() => highlight({...ext, pages: [{...ext.pages[0], view: [0, 0, 1e306, 200]}]}, {page: 1, start: 0, end: 4}),
    'invalid extraction')
  // At the limit (ISO 32000-1 Annex C: 3.403e38) every output stays finite.
  const big = 3.4e38
  const edge = highlight(withQuad([-big, 0, big, 0, big, 10, -big, 10]), {page: 1, start: 0, end: 4})
  const numbers = [...edge.boxes[0].pdf, ...Object.values(edge.boxes[0].normalized)]
  assert.ok(numbers.every(Number.isFinite), JSON.stringify(edge.boxes[0]))
  assert.deepEqual(edge.boxes[0].pdf, [-big, 0, big, 10])
  assert.equal(edge.boxes[0].visibility, 'partial')
  // Extraction turns an item or page that would overflow into an explicit 'error' gap instead of non-finite numbers.
  for (const doc of [
    docWith({list: [items[0], , items[0]]}),
    docWith({view: Object.setPrototypeOf(Array(4), [0, 0, 200, 200])}),
    docWith({list: [{...items[0], transform: [1e300, 0, 0, 1e300, 1e300, 0]}]}),
    docWith({list: [{...items[0], width: 1e308, transform: [10, 0, 0, 10, 1e308, 50]}]}),
    docWith({list: [{...items[0], fontName: 'f'}], styles: {f: {ascent: 1e308, descent: -1e308}}}),
    docWith({view: [-1e306, 0, 1e306, 200]}),
  ]) {
    const gap = await extractPdf(doc)
    assert.deepEqual([gap.pages[0].status, gap.pages[0].reason], ['needsExtraction', 'error'])
    assert.deepEqual(JSON.parse(JSON.stringify(gap)), gap)
  }
})

test('hardening: PDF.js-shaped data is read once, and a throwing getter becomes an error gap, not a leaked message', async () => {
  // Found while fixing the review findings: a str getter that changed type after its check threw a TypeError
  // ("item.str.isWellFormed is not a function") straight out of extractPdf().
  let reads = 0
  const flipping = {width: 20, height: 10, transform: [10, 0, 0, 10, 10, 50], get str() { return reads++ ? 42 : 'Hello' }}
  const docWith = content => ({numPages: 1,
    getPage: async () => ({view: [0, 0, 100, 100], rotate: 0, getTextContent: async () => content})})
  const ext = await extractPdf(docWith({items: [flipping]}))
  assert.deepEqual([ext.pages[0].status, ext.pages[0].text, reads], ['extracted', 'Hello', 1])
  const SECRET = 'SECRET-4b1d'
  const throwing = [
    {get items() { throw new Error(SECRET) }},
    {items: [{get str() { throw new Error(SECRET) }}]},
    {items: [{str: 'x', get transform() { throw new Error(SECRET) }}]},
    {items: [{str: 'x', transform: [1, 0, 0, 1, 0, 0], fontName: 'f'}], styles: {get f() { throw new Error(SECRET) }}},
  ]
  for (const content of throwing) {
    const gap = await extractPdf(docWith(content))
    assert.deepEqual([gap.pages[0].status, gap.pages[0].reason], ['needsExtraction', 'error'])
    assert.ok(!JSON.stringify(gap).includes(SECRET))
  }
})

test('PDF methods are read once and each text item, page and span is copied before the next getter', async () => {
  const reused = values => {
    const row = {}
    return Object.defineProperties([], values.map(value => ({get: () => Object.assign(row, value)})))
  }
  const items = reused(['A', 'B'].map(str => ({str, transform: [10, 0, 0, 10, 5, 5]})))
  let pages = 0, labels = 0
  const doc = {numPages: 2,
    get getPage() {
      pages++
      return async () => ({view: [0, 0, 100, 100], getTextContent: async () => ({items})})
    },
    get getPageLabels() { labels++; return async () => ['a', 'b'] }}
  const map = await extractPdf(doc)
  assert.equal(map.pages[0].text, 'AB')
  assert.deepEqual([pages, labels], [1, 1])
  assert.deepEqual(pdfSource({...map, pages: reused(map.pages)}, id('1')).pages, ['AB', 'AB'])
  const range = {page: 1, start: 0, end: 2}
  const expected = highlight(map, range)
  map.pages[0].spans = reused(map.pages[0].spans)
  assert.deepEqual(highlight(map, range), expected)
})
