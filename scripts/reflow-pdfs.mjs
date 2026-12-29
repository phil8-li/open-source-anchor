// A small independent PDF supplement. Synthetic profiles, not exporter telemetry.
// The text and all labels are authored before either PDF is opened. A mismatch
// with the extraction is a hard failure, never a reason to move the labels.
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {styles, check} from './reflow-corpus.mjs'

function writePdf(streams, face) {
  const objects = [null, null, `<< /Type /Font /Subtype /Type1 /BaseFont /${face} >>`]
  const add = body => objects.push(body)
  const kids = streams.map(commands => {
    const content = commands.join('\n')
    assert.match(content, /^[\x20-\x7e\n]*$/)
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    const page = add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${stream} 0 R >>`)
    return `${page} 0 R`
  })
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets = []
  for (const [n, body] of objects.entries()) {
    offsets.push(String(out.length).padStart(10, '0'))
    out += `${n + 1} 0 obj\n${body}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${offset} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

function build(style, revision) {
  const pages = [], streams = [], labels = new Map()
  const title = ['Orchard weather', 'Star atlas', 'Walking notes', 'Valley gardens'][style]
  const place = ['orchard', 'summit', 'valley', 'garden'][style]
  const flavor = ['pale blue', 'golden', 'violet', 'rosy'][style]
  const face = ['Helvetica', 'Times-Roman', 'Helvetica', 'Courier'][style]
  const wide = revision === 1
  function rule(x1, y1, x2, y2) {
    streams.at(-1).push(`0.6 G 0.5 w ${x1} ${y1} m ${x2} ${y2} l S`)
  }
  function line(x, y, text, size = 11, key = '', separator = '\n') {
    assert.match(text, /^[^()\\]+$/)
    const p = pages.length - 1
    if (pages[p]) pages[p] += separator
    const offset = pages[p].length
    pages[p] += text
    streams[p].push(`BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`)
    if (!key) return
    if (!labels.has(key)) labels.set(key, {ranges: [], texts: []})
    const {ranges, texts} = labels.get(key)
    if (ranges.at(-1)?.page === p + 1) {
      assert.equal(ranges.at(-1).end + separator.length, offset)
      ranges.at(-1).end = pages[p].length
      texts[texts.length - 1] += separator + text
    } else {
      ranges.push({page: p + 1, start: offset, end: pages[p].length}); texts.push(text)
    }
  }
  function page() {
    pages.push(''); streams.push([])
    line(48, 755, [`${title} - Field notes`, `${pages.length}. ${title}`, `04/23/2048 | ${title}`, title][style], 10)
    rule(48, 743, 564, 743)
  }
  function footer() {
    rule(48, 57, 564, 57)
    const total = wide ? 2 : 3
    line(260, 36, style === 2 ? `Page ${pages.length} of ${total}` : `Page ${pages.length}`, 10)
  }
  if (!wide) {
    page()
    line(48, 530, title, 32)
    rule(48, 505, 564, 505)
    line(48, 463, 'Field guide to the high trail', 18)
    line(48, 404, 'Revised edition: Rainfall, light and seasonal walks', 12)
    footer()
  }
  page()
  line(48, 697, 'Morning light on the ridge', 21)
  const first = `At dawn the ${place} takes on a ${flavor} glow`
  const last = 'as the mist clears along the ridge.'
  if (wide) line(48, 655, `${first} ${last}`, 10, 'line-wrap')
  else {
    line(48, 655, first, 12, 'line-wrap'); line(48, 636, last, 12, 'line-wrap')
  }
  line(48, 583, 'Western approach', 15)
  const column = wide ? ['A quiet trail curves past the', `${place} toward the narrow`, 'bridge above the falls.'] :
    ['A quiet trail curves', `past the ${place} toward`, 'the narrow bridge', 'above the falls.']
  column.forEach((s, i) => line(48, 547 - 17 * i, s, 11, 'two-column'))
  rule(290, 459, 290, 597)
  line(322, 583, 'Eastern approach', 15)
  line(322, 547, 'Keep the rocky outcrop in view.')
  const right = `The observatory looks out on the ${place}.`
  if (wide) line(322, 530, right, 10, 'hard-hyphen')
  else {
    line(322, 530, 'The obser-', 11, 'hard-hyphen'); line(322, 513, `vatory looks out on the ${place}.`, 11, 'hard-hyphen')
  }
  line(48, 406, 'Rainfall by location', 15)
  rule(48, 386, 564, 386)
  const cells = [place, 'Sunrise', `${style + 3} mm`, 'Light rain']
  if (wide) {
    line(52, 358, `${cells[0]} ${cells[1]}`, 11, 'table')
    line(52, 339, `${cells[2]} ${cells[3]}`, 11, 'table')
    line(320, 358, 'Ridge | Sunset', 11); line(320, 339, '2 mm | Mist', 11)
    rule(290, 373, 290, 326)
  } else {
    for (const [i, name] of ['Site', 'Time', 'Amount', 'Sky'].entries()) line(52 + 128 * i, 363, name, 10, '', i ? ' ' : '\n')
    for (const [i, cell] of cells.entries()) line(52 + 128 * i, 339, cell, 11, 'table', i ? ' ' : '\n')
    for (let i = 1; i < 4; i++) rule(48 + i * 128, 374, 48 + i * 128, 326)
  }
  rule(48, 319, 564, 319)
  line(48, 267, 'Seasonal changes', 15)
  line(48, 232, 'After the spring rain, thin streams form along the winding trail.')
  const left = `In late autumn the light above the ${place}`
  const rightHalf = `changes from ${flavor} to silver before dusk.`
  line(48, 192, left, 11, 'footnote')
  if (wide) line(48, 175, rightHalf, 11, 'footnote')
  rule(48, 122, 190, 122)
  line(48, 99, '[1] Sunset times are measured from the highest point on the ridge.', 9)
  footer(); page()
  if (!wide) line(48, 714, rightHalf, 11, 'footnote')
  line(48, 647, 'Evening routes', 21)
  line(48, 601, 'Allow time for the return walk before the last glow fades.')
  line(48, 578, 'Follow the markers back to the start of the trail.')
  footer()
  return {pages, labels, bytes: writePdf(streams, face)}
}

export function fixtures() {
  const documents = [], cases = [], files = []
  for (const [i, exporter] of styles.entries()) {
    const old = build(i, 1), next = build(i, 2), id = `guide-${exporter}`
    documents.push({id, v1: old.pages, v2: next.pages, gaps: []})
    files.push([old.bytes, next.bytes])
    for (const [category, {ranges, texts}] of old.labels.entries()) {
      const target = next.labels.get(category)
      cases.push({id: `${id}-${category}`, document: i, exporter, category, kind: 'positive', from: ranges,
        originalText: texts, expected: target.ranges, expectedText: target.texts})
    }
  }
  const suite = {name: 'reflow-pdf-20', unit: 'code-point', documents, cases}
  assert.equal(cases.length, 20)
  check(suite)
  return {suite, files}
}
export async function pdfSuite() {
  const {suite, files} = fixtures()
  const {extractPdfBytes} = await import(pathToFileURL('pdf.js'))
  for (const [i, doc] of suite.documents.entries()) {
    for (const [j, key] of ['originExtraction', 'extraction'].entries()) {
      const extraction = await extractPdfBytes(files[i][j])
      assert.deepEqual(extraction.needsExtraction, [])
      assert(extraction.pages.every(p => !p.incompleteText))
      const pages = extraction.pages.map(p => p.text)
      const field = `v${j + 1}`
      assert.deepEqual(pages, doc[field])
      doc[field] = pages
      doc[key] = extraction
    }
  }
  check(suite)
  return suite
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const {suite, files} = fixtures()
  if (process.argv.includes('--write')) {
    for (const [i, doc] of suite.documents.entries()) {
      files[i].forEach((bytes, j) => writeFileSync(`${doc.id}-v${j + 1}.pdf`, bytes))
    }
  }
  if (process.argv.includes('--extract')) console.log('Extracted and verified:', check(await pdfSuite()))
  else console.log('PDF fixtures:', check(suite))
}
