import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, readFileSync, statSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {auditPdfBuffer} from '../eval/real-files/generators/audit-pdf.mjs'
import {anchor} from '../index.js'
import {extractPdfBytes, highlight, pdfSource, relocatePdf, relocatePdfReflow} from '../pdf.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const CORPUS_DIR = join(ROOT, 'eval/real-files')
const FILES_DIR = join(CORPUS_DIR, 'files')
const MANIFEST_PATH = join(CORPUS_DIR, 'MANIFEST.json')
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))

test('corpus manifest lists 30 files within size limits and matching SHA-256 checksums', () => {
  assert.equal(manifest.files.length, 30)
  assert.equal(manifest.fileCount, 30)

  let totalBytes = 0
  for (const entry of manifest.files) {
    const fp = join(FILES_DIR, entry.filename)
    assert.equal(existsSync(fp), true, `missing corpus file: ${entry.filename}`)
    const buf = readFileSync(fp)
    const size = statSync(fp).size
    assert.equal(size, entry.bytes, `${entry.id}: manifest byte count mismatch`)
    assert.ok(size <= 300 * 1024, `${entry.id}: size ${size} exceeds 300 KB limit`)
    totalBytes += size

    const sha = createHash('sha256').update(buf).digest('hex')
    assert.equal(sha, entry.sha256, `${entry.id}: SHA-256 mismatch`)

    assert.equal(typeof entry.license, 'string', `${entry.id}: missing license`)
    assert.ok(entry.license.trim().length > 0, `${entry.id}: empty license`)
    assert.equal(typeof entry.program, 'string', `${entry.id}: missing program`)
    assert.ok(entry.program.trim().length > 0, `${entry.id}: empty program`)
    assert.equal(typeof entry.source, 'string', `${entry.id}: missing source`)
    assert.ok(entry.source.trim().length > 0, `${entry.id}: empty source`)
    assert.equal(Object.hasOwn(entry, 'pdfProducer'), true, `${entry.id}: missing pdfProducer key`)
    assert.ok(
      (typeof entry.pdfProducer === 'string' && entry.pdfProducer.length > 0) ||
      (typeof entry.pdfCreator === 'string' && entry.pdfCreator.length > 0),
      `${entry.id}: must record pdfProducer or pdfCreator`,
    )
  }

  assert.equal(totalBytes, manifest.totalBytes, 'manifest totalBytes mismatch')
  assert.ok(totalBytes <= 6 * 1024 * 1024, `total corpus size ${totalBytes} exceeds 6 MB limit`)
})

test('all 30 corpus PDFs pass privacy, ICC profile, font allowlist, and UTC timestamp gate', async () => {
  const allErrors = []
  for (const entry of manifest.files) {
    const buf = readFileSync(join(FILES_DIR, entry.filename))
    const password = entry.testScenario?.password ?? null
    const {errors} = await auditPdfBuffer(buf, entry.id, {password, checkHost: true})
    allErrors.push(...errors)
  }
  assert.deepEqual(allErrors, [], `corpus audit errors:\n${allErrors.join('\n')}`)
})

test('leak gate catches unexpected annotation authors, private emails, Apple/HP ICC profiles, and local timezone offsets', async () => {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] /Resources << /ColorSpace << /Cs1 [ /ICCBased 5 0 R ] >> >> >>\nendobj\n',
    "4 0 obj\n<< /Type /Annot /Subtype /Text /Rect [10 10 30 30] /T (Example Author) /Contents (contact reader@private-mail.invalid) /M (D:20261231210000+08'00') >>\nendobj\n",
    '5 0 obj\n<< /N 3 /Length 22 >>\nstream\nCopyright Apple Inc.\n\nendstream\nendobj\n',
  ]
  let out = '%PDF-1.4\n'
  const offs = [0]
  for (const o of objects) { offs.push(out.length); out += o }
  const xrefOff = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) out += `${String(offs[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOff}\n%%EOF\n`
  const {errors} = await auditPdfBuffer(Buffer.from(out, 'latin1'), 'synthetic-leak-probe', {
    checkHost: false,
    extraForbidden: ['Example Author'],
  })
  assert.ok(errors.some(e => e.includes('unexpected annotation author')), 'gate must catch unexpected annotation author')
  assert.ok(errors.some(e => e.includes('private email')), 'gate must catch private email')
  assert.ok(errors.some(e => e.includes('Apple Inc')), 'gate must catch Apple Inc')
  assert.ok(errors.some(e => e.includes('non-UTC')), 'gate must catch +08\'00\' timezone')
  assert.ok(errors.some(e => e.includes('/ICCBased')), 'gate must catch /ICCBased')
})

test('leak gate skips generic container usernames (root, node) and PDF /Name keys while catching literal leaks', async () => {
  const cleanIds = ['RF-01', 'RF-03', 'RF-04', 'RF-05', 'RF-09', 'RF-21', 'RF-23', 'RF-25']
  for (const username of ['root', 'node', 'mediabox']) {
    for (const id of cleanIds) {
      const buf = readFileSync(join(FILES_DIR, `${id}.pdf`))
      const {errors} = await auditPdfBuffer(buf, `${id}-${username}`, {
        hostOverride: {username, host: username, fullName: ''},
      })
      assert.deepEqual(errors, [], `${id} with simulated username "${username}" must pass without false alarm on /Root or /Name keys`)
    }
  }

  // Non-generic username that matches a PDF /Name key (/MediaBox) is still caught inside a literal string / metadata
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n',
    '4 0 obj\n<< /Author (mediabox) >>\nendobj\n',
  ]
  let out = '%PDF-1.4\n'
  const offs = [0]
  for (const o of objects) { offs.push(out.length); out += o }
  const xrefOff = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) out += `${String(offs[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefOff}\n%%EOF\n`
  const {errors} = await auditPdfBuffer(Buffer.from(out, 'latin1'), 'synthetic-login-leak', {
    hostOverride: {username: 'mediabox', host: 'build', fullName: ''},
  })
  assert.ok(errors.some(e => e.includes('host login name "mediabox"')), 'non-generic login in literal string/metadata must still be caught')
})

test('npm pack --dry-run --json includes zero eval/ paths', () => {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const raw = execFileSync(npmCmd, ['pack', '--dry-run', '--json'], {cwd: ROOT, encoding: 'utf8'})
  const parsed = JSON.parse(raw)
  const files = parsed[0]?.files ?? []
  assert.ok(files.length > 0, 'npm pack should list package files')
  const evalFiles = files.filter(f => f.path.startsWith('eval/') || f.path.includes('/eval/'))
  assert.deepEqual(evalFiles, [], `npm pack unexpectedly includes eval/ files: ${JSON.stringify(evalFiles)}`)
})

test('every corpus PDF runs cleanly through extractPdfBytes without unhandled exceptions', async () => {
  for (const entry of manifest.files) {
    const buf = readFileSync(join(FILES_DIR, entry.filename))
    if (entry.id === 'RF-24') {
      await assert.rejects(() => extractPdfBytes(buf), err => err?.message === 'invalid PDF' && err?.code === 'passwordRequired')
    } else {
      const ext = await extractPdfBytes(buf)
      assert.equal(ext.pageCount, entry.pages, `${entry.id}: pageCount mismatch`)
      assert.equal(ext.pages.length, entry.pages, `${entry.id}: pages length mismatch`)
    }
  }
})

test('clean corpus PDFs remain complete under default options with unchanged extractionId', async () => {
  const cleanIds = ['RF-01', 'RF-02', 'RF-03', 'RF-04', 'RF-05', 'RF-06', 'RF-07', 'RF-09', 'RF-10', 'RF-11', 'RF-23', 'RF-25', 'RF-26']
  for (const id of cleanIds) {
    const buf = readFileSync(join(FILES_DIR, `${id}.pdf`))
    const ext = await extractPdfBytes(buf)
    assert.deepEqual(ext.needsExtraction, [], `${id}: unexpected needsExtraction`)
    for (const page of ext.pages) {
      assert.equal(page.status, 'extracted', `${id} p${page.page}: expected extracted`)
      assert.equal(page.incompleteText, undefined, `${id} p${page.page}: unexpected incompleteText`)
      assert.equal(page.evidence, undefined, `${id} p${page.page}: default mode must omit evidence`)
      assert.equal(page.annotations, undefined, `${id} p${page.page}: default mode must omit annotations`)
    }
    const docId = {scope: 'corpus', id, version: 'v2'}
    const ref = anchor({scope: 'corpus', id, version: 'v1', pages: [ext.pages[0].text.slice(0, 12)]}, {page: 1, start: 0, end: [...ext.pages[0].text.slice(0, 12)].length})
    const review = relocatePdf(ref, ext, docId)
    assert.equal(review.coverage, 'complete', `${id}: expected complete coverage`)
  }
})

test('default Class-A corpus PDFs report partial coverage with incompleteText and uniquenessProven false', async () => {
  const classA = [
    {id: 'RF-15', uncertainPages: [1]},
    {id: 'RF-16', uncertainPages: [1]},
    {id: 'RF-18', uncertainPages: [1]},
    {id: 'RF-19', uncertainPages: [1]},
    {id: 'RF-28', uncertainPages: [1]},
    {id: 'RF-29', uncertainPages: [1]},
    {id: 'RF-30', uncertainPages: [1, 2]},
  ]
  for (const {id, uncertainPages} of classA) {
    const buf = readFileSync(join(FILES_DIR, `${id}.pdf`))
    const ext = await extractPdfBytes(buf)
    for (const p of uncertainPages) {
      assert.equal(ext.pages[p - 1].incompleteText, true, `${id} p${p}: expected incompleteText: true`)
    }
    const docId = {scope: 'corpus', id, version: 'v2'}
    const sample = ext.pages[0].text.trim().slice(0, 8) || 'Budget'
    const ref = anchor({scope: 'corpus', id, version: 'v1', pages: [sample]}, {page: 1, start: 0, end: [...sample].length})
    const review = relocatePdf(ref, ext, docId)
    assert.equal(review.coverage, 'partial', `${id}: expected partial coverage`)
    assert.equal(review.uniquenessProven, false, `${id}: expected uniquenessProven: false`)
    assert.deepEqual(review.uncertainPages, uncertainPages, `${id}: expected uncertainPages ${JSON.stringify(uncertainPages)}`)
  }
})

test('opt-in Class-B and Class-C corpus options work deterministically', async () => {
  // RF-02 Quote F via layoutCopies: true
  const rf01 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-01.pdf')))
  const rf02 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-02.pdf')))
  const quoteF = 'Upper mezzanine humidity held steady at forty percent.'
  const id1 = {scope: 'corpus', id: 'RF-01-02', version: 'v1'}
  const id2 = {scope: 'corpus', id: 'RF-01-02', version: 'v2'}
  const src1 = pdfSource(rf01, id1)
  const p2Text = src1.pages[1]
  const u16 = p2Text.indexOf(quoteF)
  assert.ok(u16 >= 0, 'RF-01 must contain Quote F')
  const startF = [...p2Text.slice(0, u16)].length
  const refF = anchor(src1, {page: 2, start: startF, end: startF + [...quoteF].length})
  const revF = relocatePdf(refF, rf02, id2, {layoutCopies: true})
  assert.equal(revF.status, 'candidate')
  assert.deepEqual(revF.layoutCopies, {count: 2, truncated: false})

  // RF-13, RF-14, RF-22 via evidence: 'strict'
  for (const id of ['RF-13', 'RF-14', 'RF-22']) {
    const ext = await extractPdfBytes(readFileSync(join(FILES_DIR, `${id}.pdf`)), {evidence: 'strict'})
    assert.equal(ext.pages[0].incompleteText, true, `${id}: strict evidence must set incompleteText`)
    assert.ok(ext.pages[0].evidence, `${id}: strict evidence must populate page.evidence`)
    const ref = anchor({scope: 'corpus', id, version: 'v1', pages: ['test']}, {page: 1, start: 0, end: 4})
    const rev = relocatePdf(ref, ext, {scope: 'corpus', id, version: 'v2'})
    assert.equal(rev.coverage, 'partial', `${id}: strict evidence must report partial coverage`)
    assert.equal(rev.uniquenessProven, false, `${id}: strict evidence must not prove uniqueness`)
  }

  // RF-17 and RF-20 via inferredSpaces: true
  for (const [id, quote] of [['RF-17', '¥4500，PDF 2026'], ['RF-20', 'SPACED HEADING']]) {
    const ext = await extractPdfBytes(readFileSync(join(FILES_DIR, `${id}.pdf`)))
    assert.ok(Array.isArray(ext.pages[0].inferredSpaces) && ext.pages[0].inferredSpaces.length > 0, `${id}: expected inferredSpaces`)
    const ref = anchor({scope: 'corpus', id, version: 'v1', pages: [quote]}, {page: 1, start: 0, end: [...quote].length})
    const off = relocatePdfReflow(ref, ext, {scope: 'corpus', id, version: 'v2'})
    assert.equal(off.status, 'none', `${id}: default reflow should not drop inferred spaces`)
    const on = relocatePdfReflow(ref, ext, {scope: 'corpus', id, version: 'v2'}, {inferredSpaces: true})
    assert.equal(on.status, 'suggested', `${id}: inferredSpaces: true should recover quote`)
    assert.ok(on.suggestions[0].transforms.includes('inferred-space'), `${id}: expected inferred-space transform`)
  }

  // RF-08 and RF-21 via annotationText: true
  for (const [id, expectedText] of [['RF-08', 'Inspection log cleared for seasonal mooring.'], ['RF-21', 'Verify timber bolt count before winter.']]) {
    const ext = await extractPdfBytes(readFileSync(join(FILES_DIR, `${id}.pdf`)), {annotationText: true})
    assert.equal(ext.pages[0].incompleteText, true, `${id}: annotationText must preserve incompleteText`)
    assert.ok(Array.isArray(ext.pages[0].annotations) && ext.pages[0].annotations.length > 0, `${id}: expected annotations`)
    assert.ok(ext.pages[0].annotations.some(a => a.text.includes(expectedText)), `${id}: missing expected annotation text`)
    assert.ok(!JSON.stringify(ext.pages[0].annotations).includes('Synthetic Corpus'), `${id}: annotationText must not copy author`)
  }

  // RF-24 via error.code === 'passwordRequired'
  await assert.rejects(
    () => extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-24.pdf'))),
    err => err instanceof Error && err.message === 'invalid PDF' && err.code === 'passwordRequired',
  )
})

function findOriginRange(source, typed) {
  const esc = s => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  const words = typed.trim().split(/\s+/)
  for (const re of [
    new RegExp(words.map(esc).join('\\s+'), 'u'),
    new RegExp(words.map(w => [...w].map(esc).join('(?:[\\u00AD\\u2010-]\\s*)?')).join('\\s+'), 'u'),
  ]) {
    for (let i = 0; i < source.pages.length; i++) {
      const hit = re.exec(source.pages[i])
      if (hit) {
        const start = [...source.pages[i].slice(0, hit.index)].length
        return {page: i + 1, start, end: start + [...hit[0]].length}
      }
    }
  }
  return null
}

function glyphCharSharePct(ext) {
  let glyph = 0
  let total = 0
  for (const page of ext.pages) {
    for (const sp of page.spans ?? []) {
      const len = sp.end - sp.start
      total += len
      const hl = highlight(ext, {page: page.page, start: sp.start, end: sp.end})
      if (hl.boxes.length > 0 && hl.boxes.every(b => b.geometryPrecision === 'glyph')) glyph += len
    }
  }
  return total ? (100 * glyph) / total : 0
}

test('corpus reflow pairs (RF-03->RF-04, RF-05->RF-06, RF-09->RF-10) and RF-25 ligatures recover visible text', async () => {
  // RF-03 -> RF-04: 2-col + soft hyphen + footnote -> 1-col cross-page reflow
  const rf03 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-03.pdf')))
  const rf04 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-04.pdf')))
  const rf03Entry = manifest.files.find(f => f.id === 'RF-03')
  const id03 = {scope: 'corpus', id: 'RF-03-04', version: 'v1'}
  const id04 = {scope: 'corpus', id: 'RF-03-04', version: 'v2'}
  const src03 = pdfSource(rf03, id03)
  for (const q of rf03Entry.testScenario.quotes) {
    const range = findOriginRange(src03, q.text)
    assert.ok(range, `RF-03 must contain quote ${q.label}`)
    const ref = anchor(src03, range)
    const exact = relocatePdf(ref, rf04, id04)
    assert.equal(exact.status, 'missing', `RF-03->RF-04 ${q.label}: exact search should be missing`)
    assert.equal(exact.coverage, 'complete')
    const reflow = relocatePdfReflow(ref, rf04, id04, {originExtraction: rf03})
    assert.equal(reflow.status, 'suggested', `RF-03->RF-04 ${q.label}: reflow must recover`)
    assert.equal(reflow.suggestions.length, 1)
    if (q.label === 'cross-page-para') {
      assert.ok(reflow.suggestions[0].transforms.includes('page-break'), 'RF-03->RF-04 cross-page-para must report page-break')
      assert.ok(reflow.suggestions[0].transforms.includes('hyphen-join'), 'RF-03->RF-04 cross-page-para must report hyphen-join')
    }
  }

  // RF-05 -> RF-06: rewrapped ligature sentence recovers via reflow; edited table value stays missing/none
  const rf05 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-05.pdf')))
  const rf06 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-06.pdf')))
  const rf05Entry = manifest.files.find(f => f.id === 'RF-05')
  const id05 = {scope: 'corpus', id: 'RF-05-06', version: 'v1'}
  const id06 = {scope: 'corpus', id: 'RF-05-06', version: 'v2'}
  const src05 = pdfSource(rf05, id05)
  const ligQuote = rf05Entry.testScenario.quotes.find(q => q.label === 'ligature-sentence')
  const ligRef = anchor(src05, findOriginRange(src05, ligQuote.text))
  assert.equal(relocatePdf(ligRef, rf06, id06).status, 'missing')
  const ligReflow = relocatePdfReflow(ligRef, rf06, id06, {originExtraction: rf05})
  assert.equal(ligReflow.status, 'suggested')
  assert.ok(ligReflow.suggestions[0].transforms.includes('line-break'))
  const editedVal = rf05Entry.testScenario.quotes.find(q => q.label === 'changed-table-val')
  const editedRef = anchor(src05, findOriginRange(src05, editedVal.text))
  assert.equal(relocatePdf(editedRef, rf06, id06).status, 'missing')
  assert.equal(relocatePdfReflow(editedRef, rf06, id06, {originExtraction: rf05}).status, 'none')

  // RF-09 -> RF-10: cross-engine rewrap (Chrome static Roboto -> narrower Apple Quartz)
  const rf09 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-09.pdf')))
  const rf10 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-10.pdf')))
  const rf09Entry = manifest.files.find(f => f.id === 'RF-09')
  const id09 = {scope: 'corpus', id: 'RF-09-10', version: 'v1'}
  const id10 = {scope: 'corpus', id: 'RF-09-10', version: 'v2'}
  const src09 = pdfSource(rf09, id09)
  assert.equal(rf09Entry.testScenario.quotes.length, 3)
  for (const q of rf09Entry.testScenario.quotes) {
    const range = findOriginRange(src09, q.text)
    assert.ok(range, `RF-09 must contain quote ${q.label}`)
    const ref = anchor(src09, range)
    assert.equal(relocatePdf(ref, rf10, id10).status, 'missing')
    const reflow = relocatePdfReflow(ref, rf10, id10, {originExtraction: rf09})
    assert.equal(reflow.status, 'suggested', `RF-09->RF-10 ${q.label}: reflow must recover`)
    assert.ok(reflow.suggestions[0].transforms.includes('line-break'))
  }

  // RF-25: ligature reflow recovery (['ligature'])
  const rf25 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-25.pdf')))
  const ligText = 'Emergency flare locker sealed and logged at desk.'
  const rf25Ref = anchor({scope: 'corpus', id: 'RF-25', version: 'v1', pages: [ligText]}, {page: 1, start: 0, end: [...ligText].length})
  const rf25Exact = relocatePdf(rf25Ref, rf25, {scope: 'corpus', id: 'RF-25', version: 'v2'})
  assert.equal(rf25Exact.status, 'missing')
  assert.equal(rf25Exact.coverage, 'complete')
  const rf25Reflow = relocatePdfReflow(rf25Ref, rf25, {scope: 'corpus', id: 'RF-25', version: 'v2'})
  assert.equal(rf25Reflow.status, 'suggested')
  assert.deepEqual(rf25Reflow.suggestions[0].transforms, ['ligature'])
})

test('corpus geometry: RF-05 2D table baseline, RF-23 4-rotation pdf boxes, and mergedRuns glyph share lift', async () => {
  // RF-05: 3 distinct columns on the exact same y-baseline
  const rf05 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-05.pdf')))
  const p1 = rf05.pages[0].text
  const cells = ['Lantern Wicks', 'North Pier', '320'].map(label => {
    const u16 = p1.indexOf(label)
    assert.ok(u16 >= 0, `RF-05 must contain cell "${label}"`)
    const start = [...p1.slice(0, u16)].length
    const hl = highlight(rf05, {page: 1, start, end: start + [...label].length})
    assert.equal(hl.boxes.length, 1)
    return hl.boxes[0].pdf
  })
  assert.equal(new Set(cells.map(b => Math.round(b[0]))).size, 3, 'RF-05 row must span 3 distinct x-columns')
  assert.ok(cells[0][0] < cells[1][0] && cells[1][0] < cells[2][0], 'RF-05 columns must order left-to-right')
  assert.equal(new Set(cells.map(b => Math.round(b[1]))).size, 1, 'RF-05 row cells must share the same y-baseline')

  // RF-23: identical pdf user-space boxes across 0/90/180/270° rotations + visibility & CropBox
  const rf23 = await extractPdfBytes(readFileSync(join(FILES_DIR, 'RF-23.pdf')))
  const rf23Entry = manifest.files.find(f => f.id === 'RF-23')
  assert.deepEqual(rf23.pages.map(p => p.rotation), [0, 90, 180, 270])
  const visBoxes = []
  for (let p = 1; p <= 4; p++) {
    const pageText = rf23.pages[p - 1].text
    const visU16 = pageText.indexOf(rf23Entry.testScenario.visibleQuote)
    assert.ok(visU16 >= 0, `RF-23 p${p}: missing visibleQuote`)
    const visStart = [...pageText.slice(0, visU16)].length
    const visHl = highlight(rf23, {page: p, start: visStart, end: visStart + [...rf23Entry.testScenario.visibleQuote].length})
    assert.equal(visHl.boxes[0].visibility, 'visible')
    visBoxes.push(visHl.boxes[0].pdf)

    const partStr = 'Edge line straddling the ri'
    const partU16 = pageText.indexOf(partStr)
    assert.ok(partU16 >= 0, `RF-23 p${p}: missing partialQuote prefix`)
    const partStart = [...pageText.slice(0, partU16)].length
    const partHl = highlight(rf23, {page: p, start: partStart, end: partStart + [...partStr].length})
    assert.equal(partHl.boxes[0].visibility, 'partial')

    assert.equal(pageText.includes(rf23Entry.testScenario.croppedOutQuote), false, `RF-23 p${p}: cropped-out text must be absent`)
  }
  for (let i = 1; i < visBoxes.length; i++) {
    assert.deepEqual(visBoxes[i], visBoxes[0], `RF-23 page ${i + 1} pdf box must match page 1`)
  }

  // mergedRuns: true lifts glyph character share from 0% to >=98% on RF-01, RF-09, RF-23, RF-25
  for (const id of ['RF-01', 'RF-09', 'RF-23', 'RF-25']) {
    const buf = readFileSync(join(FILES_DIR, `${id}.pdf`))
    const defExt = await extractPdfBytes(buf)
    const mergedExt = await extractPdfBytes(buf, {mergedRuns: true})
    const beforePct = glyphCharSharePct(defExt)
    const afterPct = glyphCharSharePct(mergedExt)
    assert.equal(beforePct, 0, `${id}: default mode glyph share expected 0%`)
    assert.ok(afterPct >= 98, `${id}: mergedRuns: true must lift glyph share to >=98% (got ${afterPct.toFixed(1)}%)`)
  }
})

test('every packed file listed by npm pack --dry-run --json passes privacy and local-path leak scan', () => {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const raw = execFileSync(npmCmd, ['pack', '--dry-run', '--json'], {cwd: ROOT, encoding: 'utf8'})
  const [{files}] = JSON.parse(raw)
  assert.ok(files.length > 0)
  const forbiddenPathOrCorp = /\/Users\/|\/home\/|[A-Z]:\\\\|file:\/\/|\b[a-z0-9-]+\.(?:corp|internal)\b/i
  const emailRe = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi
  const allowedEmailDomains = new Set(['example.org', 'example.com', 'users.noreply.github.com'])
  const hits = []
  for (const {path} of files) {
    const content = readFileSync(join(ROOT, path), 'utf8')
    const match = content.match(forbiddenPathOrCorp)
    if (match) hits.push(`${path}: matched ${JSON.stringify(match[0])}`)
    for (const m of content.matchAll(emailRe)) {
      const domain = m[0].split('@')[1]?.toLowerCase() ?? ''
      if (!allowedEmailDomains.has(domain)) hits.push(`${path}: unexpected email ${m[0]}`)
    }
  }
  assert.deepEqual(hits, [], `packed leak scan failed:\n${hits.join('\n')}`)
})

test('corpus scans (RF-12 page 2, RF-27) report needsExtraction and never a certain missing', async () => {
  for (const [id, unread] of [['RF-12', [2]], ['RF-27', [1]]]) {
    const ext = await extractPdfBytes(readFileSync(join(FILES_DIR, `${id}.pdf`)))
    assert.deepEqual(ext.needsExtraction, unread, `${id}: unread pages`)
    const ref = anchor({scope: 'corpus', id, version: 'v1', pages: ['Not on any page.']}, {page: 1, start: 0, end: 16})
    const review = relocatePdf(ref, ext, {scope: 'corpus', id, version: 'v2'})
    assert.deepEqual([review.status, review.coverage, review.uniquenessProven], ['needsExtraction', 'partial', false], id)
  }
})

test('corpus option results have the exact values that REPORT.md gives', async () => {
  const pagesOf = async (id, options) => (await extractPdfBytes(readFileSync(join(FILES_DIR, `${id}.pdf`)), options)).pages
  assert.equal((await pagesOf('RF-13', {evidence: 'strict'}))[0].evidence.invisibleText, true)
  assert.equal((await pagesOf('RF-14', {evidence: 'strict'}))[0].evidence.imageArea.toFixed(3), '0.611')
  assert.equal((await pagesOf('RF-22', {evidence: 'strict'}))[0].evidence.drawnStamp, true)
  assert.equal((await pagesOf('RF-20'))[0].inferredSpaces.length, 11)
  assert.equal((await pagesOf('RF-08', {annotationText: true}))[0].annotations.length, 4)
  const [first, second] = await pagesOf('RF-21', {annotationText: true})
  assert.deepEqual([first.annotations.length, second.annotations, second.incompleteText], [3, [], undefined])
})
