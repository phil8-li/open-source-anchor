// Run from the checkout: node scripts/glyph-accuracy-oracle.mjs [--self-test | --details]
// The answers come only from authored drawing instructions, never extraction or a renderer.
// One physical page per run, 1 PDF unit = 1 pt. No external font, service or file output.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

// Original, deliberately simple outlines. Width is the horizontal advance in a 1000-unit em.
// Every black pixel lies inside the design cell [0,-200,width,800]. No system font needed.
const designs = {
  ' ': [250, '00'], a: [480, '000e011d131d00'], c: [510, '000f1010100f00'],
  d: [610, '01010d1311130d'], e: [530, '000e111f100e00'], f: [380, '0608081e080808'],
  i: [240, '04000c0404040e'], l: [280, '08080808080806'], n: [560, '00001619111111'],
  o: [540, '00000e1111110e'], r: [390, '00001619101010'], w: [850, '0000111115150a'],
  '1': [370, '040c040404040e'], '2': [500, '0e11010204081f'],
  ח: [630, '001f1111111111'], ו: [290, '000c0404040404'], ר: [510, '001e0101010101'],
  י: [320, '000e0202000000'], ם: [680, '001f111111111f'],
  و: [540, '00000e0a0e021c'], ر: [440, '00000202020418'], د: [620, '0000080402120c'],
  日: [1000, '1f11111f11111f'], 月: [1000, '0f090f090f0913'],
  一: [1000, '0000001f000000'], 二: [1000, '000e0000001f00'], 三: [1000, '0e00000e00001f'],
  'ﬁ': [590, 'fi'], 'ﬂ': [640, 'fl'], 'ﬃ': [940, 'ffi'],
}
const chars = Object.keys(designs)
const gid = c => chars.indexOf(c) + 1
const width = c => designs[c][0]
const hex = (n, digits = 4) => n.toString(16).padStart(digits, '0')
const utf16 = text => Buffer.from(text, 'utf16le').swap16()

// A tiny simple-contour TrueType font: one rectangle per black stroke in each scanline.
function fontProgram() {
  const join = Buffer.concat
  const zero = n => Buffer.alloc(n)
  function words(...values) {
    const bytes = zero(2 * values.length)
    values.forEach((v, i) => bytes.writeUInt16BE(v & 65535, i * 2))
    return bytes
  }
  const long = n => words(n >>> 16, n)
  const pad = bytes => join([bytes, zero((-bytes.length) & 3)])
  function sum(bytes) {
    let total = 0
    for (let i = 0; i < bytes.length; i += 4) total += bytes.readUInt32BE(i)
    return total >>> 0
  }
  const offsets = [0, 0], shapes = [], metrics = [words(500, 0)]
  for (const c of chars) {
    const components = [...('ﬁﬂﬃ'.includes(c) ? designs[c][1] : c)]
    const points = []
    components.forEach((part, col) => {
      const rows = Buffer.from(designs[part][1], 'hex')
      rows.forEach((bits, row) => {
        const x = k => Math.round(32 + (width(c) - 64) * (col * 6 + k) / (components.length * 6 - 1))
        const y = 600 - row * 100
        for (let k = 0; k < 5; k++) {
          if (!(bits & (16 >> k))) continue
          const left = x(k)
          while (k < 4 && (bits & (8 >> k))) k++
          const right = x(k + 1)
          points.push([left, y], [left, y + 100], [right, y + 100], [right, y])
        }
      })
    })
    const axis = i => points.map(p => p[i])
    const delta = i => words(...axis(i).map((n, j) => n - (points[j - 1]?.[i] ?? 0)))
    const count = points.length / 4
    const bounds = [0, 1].map(i => Math.min(...axis(i))).concat([0, 1].map(i => Math.max(...axis(i))))
    const data = !count ? zero(0) : pad(join([
      words(count, ...bounds, ...Array.from({length: count}, (_, i) => 4 * i + 3), 0),
      Buffer.alloc(points.length, 1), delta(0), delta(1),
    ]))
    metrics.push(words(width(c), count ? bounds[0] : 0))
    offsets.push(offsets.at(-1) + data.length)
    shapes.push(data)
  }
  const codes = chars.map(c => c.charCodeAt(0)).sort((a, b) => a - b).concat(65535)
  const search = (n, unit, level = Math.floor(Math.log2(n))) => [unit * 2 ** level, level, unit * (n - 2 ** level)]
  const count = codes.length
  const name = utf16('WeatherGrid')
  const tables = {
    'OS/2': join([words(0, 500, 400, 5, 0), zero(48), Buffer.from('    '),
      words(64, 32, codes.at(-2), 800, -200, 0, 800, 200)]),
    cmap: words(0, 1, 3, 1, 0, 12, 4, 16 + 8 * count, 0, 2 * count, ...search(count, 2),
      ...codes, 0, ...codes, ...codes.map(c => gid(String.fromCharCode(c)) - c), ...codes.map(() => 0)),
    glyf: join(shapes),
    head: join([words(1, 0, 1, 0, 0, 0, 0x5f0f, 0x3cf5, 3, 1000), zero(16),
      words(0, 0, 1000, 700, 0, 8, 2, 1, 0)]),
    hhea: words(1, 0, 800, -200, 0, 1000, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, metrics.length),
    hmtx: join(metrics), loca: join(offsets.map(long)),
    maxp: words(1, 0, metrics.length, 512, 128, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
    name: join([words(0, 3, 42, ...[1, 4, 6].flatMap(id => [3, 1, 1033, id, name.length, 0])), name]),
    post: join([words(3, 0), zero(28)]),
  }
  const tags = Object.keys(tables).sort()
  let at = 12 + 16 * tags.length, head
  const header = [words(1, 0, tags.length, ...search(tags.length, 16))], chunks = []
  for (const tag of tags) {
    const bytes = pad(tables[tag])
    header.push(Buffer.from(tag), long(sum(bytes)), long(at), long(tables[tag].length))
    if (tag === 'head') head = at
    chunks.push(bytes)
    at += bytes.length
  }
  const font = join([...header, ...chunks])
  font.writeUInt32BE((0xb1b0afba - sum(font)) >>> 0, head + 8)
  return font
}

// Visual order in the content stream; expected page strings are logical order. TJ numbers
// are keyed by the preceding glyph's zero-based index. W2 triples are [w1y,vx,vy].
const vertical = {日: [-1090, 370, 930], 月: [-1180, 650, 780], 一: [-1040, 430, 840],
  二: [-1120, 610, 900], 三: [-980, 450, 740]}
const runs = [
  {id: 'Tc-positive', visual: 'wind', tc: 1},
  {id: 'Tc-negative', visual: 'rain', tc: -1.25},
  {id: 'Tw', visual: 'fine air', tw: 3},
  {id: 'Tz-narrow', visual: 'dawn', tz: 73},
  {id: 'Tz-wide', visual: 'wind', tz: 135},
  {id: 'TJ', visual: 'rain', tj: {0: 60, 1: -45, 2: 35}},
  {id: 'combined', visual: 'fine rain', tc: 0.4, tw: 1.5, tz: 84, tj: {1: -20, 5: 70}},
  {id: 'fi', visual: 'ﬁne', expand: true},
  {id: 'fl', visual: 'ﬂow', expand: true},
  {id: 'ffi', visual: 'oﬃce', expand: true},
  {id: 'U+FB01', visual: 'ﬁne'},
  {id: 'hebrew', visual: 'חור', rtl: true},
  {id: 'arabic', visual: 'درو', rtl: true},
  {id: 'W2-month', visual: '一月二日', vertical: true},
  {id: 'W2-day', visual: '二月三日', vertical: true},
  {id: 'mixed-bidi', visual: 'םוי12חור', logical: 'רוח12יום', trap: true},
  {id: 'rotated-missing', visual: 'air', vertical: true, missing: true, trap: true},
]
const size = 20, x0 = 40, y0 = 140
const unicode = (run, c) => run.expand && 'ﬁﬂﬃ'.includes(c) ? designs[c][1] : c

// ISO 32000-1 sections 9.4.4 and 9.7.4.3. Measure the glyph's own design cell,
// not the distance to the next origin. Extra spacing is not ink and negative tracking
// must not shave off part of the cell. W2 specifies the vector FROM horizontal origin
// TO vertical origin; subtract it to recover the same design cell in page coordinates.
function expectations(run, index) {
  const em = size / 1000, scale = (run.tz ?? 100) / 100
  let x = x0, y = y0
  const cells = Array.from(run.visual, (c, i) => {
    const [advance, vx, vy] = run.vertical && !run.missing ? vertical[c] : [0, 0, 0]
    const left = x - em * vx, base = y - em * vy
    const pdf = [left, base - 200 * em, left + em * width(c) * scale, base + 800 * em]
    if (run.vertical) y += em * advance
    else x += scale * (em * (width(c) - (run.tj?.[i] ?? 0)) + (run.tc ?? 0) + (c === ' ' ? run.tw ?? 0 : 0))
    return {text: unicode(run, c), pdf}
  })
  if (run.rtl) cells.reverse()
  const text = run.logical ?? cells.map(cell => cell.text).join('')
  const rows = []
  function add(start, end, selected) {
    const quote = [...text].slice(start, end).join('')
    const id = `${run.id}:${start}-${end}`
    rows.push({id, run: run.id, page: index + 1, text, start, end, quote,
      expected: selected ? 'glyph' : 'approximate', cells: selected?.map(cell => cell.pdf) ?? []})
  }
  if (run.trap) {
    add(0, [...text].length)
    add(1, 2)
    if (run.logical) add(3, 5)
  } else {
    let start = 0
    for (const cell of cells) {
      const end = start + [...cell.text].length
      if (cell.text !== ' ') add(start, end, [cell])
      for (let cut = start + 1; cut < end; cut++) {
        add(start, cut)
        add(cut, end)
      }
      start = end
    }
    add(0, start, cells.filter(cell => cell.text !== ' '))
  }
  return rows
}
function freeze(object) {
  for (const child of Object.values(object)) if (child && typeof child === 'object') freeze(child)
  return Object.freeze(object)
}
export const glyphCases = freeze(runs.flatMap(expectations))

// Build the PDF separately from the coordinate oracle. Tw applies only to single-byte
// space, so spacing pages use a simple font. The remaining runs use CID glyph indices.
export function glyphPdf() {
  const objects = [null, null]
  const add = value => objects.push(Buffer.from(value))
  const stream = (data, extra = '') => add(Buffer.concat([Buffer.from(`<< /Length ${data.length} ${extra} >>\nstream\n`),
    Buffer.from(data), Buffer.from('\nendstream')]))
  const program = fontProgram()
  const file = stream(program, `/Length1 ${program.length}`)
  function descriptor(missing) {
    return add(`<< /Type /FontDescriptor /FontName /${missing ? 'AbsentGrid' : 'WeatherGrid'} /Flags 32 ` +
      `/FontBBox [0 -200 1000 800] /Ascent 800 /Descent -200 /CapHeight 700 /ItalicAngle 0 /StemV 80 ` +
      `${missing ? '' : `/FontFile2 ${file} 0 R`} >>`)
  }
  const embedded = descriptor(false), absent = descriptor(true)
  const kids = runs.map(run => {
    const simple = !run.vertical && /^[ -~]+$/.test(run.visual)
    const code = c => hex(simple ? c.charCodeAt(0) : gid(c), simple ? 2 : 4)
    const alphabet = [...new Set(run.visual)]
    const mapping = alphabet.map(c => `<${code(c)}> <${utf16(unicode(run, c)).toString('hex')}>`)
    const cmap = stream('/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
      '/CMapName /WeatherText def\n/CMapType 2 def\n1 begincodespacerange\n' +
      `${simple ? '<00> <ff>' : '<0000> <ffff>'}\nendcodespacerange\n${mapping.length} beginbfchar\n` +
      `${mapping.join('\n')}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`)
    const name = run.missing ? 'AbsentGrid' : 'WeatherGrid'
    const common = `/BaseFont /${name} /FontDescriptor ${run.missing ? absent : embedded} 0 R`
    let font
    if (simple) {
      const widths = Array.from({length: 95}, (_, i) => designs[String.fromCharCode(i + 32)]?.[0] ?? 500)
      font = add(`<< /Type /Font /Subtype /TrueType ${common} /Encoding /WinAnsiEncoding ` +
        `/FirstChar 32 /LastChar 126 /Widths [${widths.join(' ')}] /ToUnicode ${cmap} 0 R >>`)
    } else {
      const widths = chars.map(width).join(' ')
      const w2 = run.vertical && !run.missing ? `/W2 [${Object.entries(vertical).map(([c, v]) =>
        `${gid(c)} [${v.join(' ')}]`).join(' ')}]` : ''
      const child = add(`<< /Type /Font /Subtype /CIDFontType2 ${common} /CIDToGIDMap /Identity ` +
        `/CIDSystemInfo << /Registry (Local) /Ordering (Identity) /Supplement 0 >> /W [1 [${widths}]] ${w2} >>`)
      font = add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-${run.vertical ? 'V' : 'H'} ` +
        `/DescendantFonts [${child} 0 R] /ToUnicode ${cmap} 0 R >>`)
    }
    const body = run.tj ? `[${[...run.visual].map((c, i) => `<${code(c)}> ${run.tj[i] ?? ''}`).join(' ')}] TJ`
      : `<${[...run.visual].map(code).join('')}> Tj`
    const matrix = run.missing ? '0 -1 1 0 160 140' : `1 0 0 1 ${x0} ${y0}`
    const content = stream(`BT /F ${size} Tf ${run.tc ?? 0} Tc ${run.tw ?? 0} Tw ${run.tz ?? 100} Tz ${matrix} Tm ${body} ET`)
    return add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 220 180] ' +
      `/Resources << /Font << /F ${font} 0 R >> >> /Contents ${content} 0 R >>`)
  })
  objects[0] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>')
  objects[1] = Buffer.from(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] >>`)
  const parts = [Buffer.from('%PDF-1.5\n%\xe1\xe2\xe3\xe4\n', 'latin1')]
  let cursor = parts[0].length
  const xref = ['0000000000 65535 f ']
  objects.forEach((data, i) => {
    xref.push(`${String(cursor).padStart(10, '0')} 00000 n `)
    const block = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), data, Buffer.from('\nendobj\n')])
    parts.push(block)
    cursor += block.length
  })
  parts.push(Buffer.from(`xref\n0 ${xref.length}\n${xref.join('\n')}\ntrailer\n` +
    `<< /Size ${xref.length} /Root 1 0 R >>\nstartxref\n${cursor}\n%%EOF\n`))
  return new Uint8Array(Buffer.concat(parts))
}

// Test the UNION, not the bounding box: two narrow rectangles with a hole between
// them can have perfect outside edges. A millionth of a point is only for rounding.
const epsilon = 1e-6
function covers([left, bottom, right, top], boxes) {
  const cuts = [left, right, ...boxes.flatMap(([x1, , x2]) => [x1, x2]).filter(x => left < x && x < right)]
  cuts.sort((a, b) => a - b)
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] <= epsilon) continue
    const x = (cuts[i - 1] + cuts[i]) / 2
    let y = bottom
    for (const [x1, y1, x2, y2] of boxes.filter(b => b[0] <= x && x <= b[2]).sort((a, b) => a[1] - b[1])) {
      if (y1 > y + epsilon) break
      y = Math.max(y, y2)
    }
    if (y < top - epsilon) return false
  }
  return true
}
const envelope = boxes => [0, 1, 2, 3].map(i => (i < 2 ? Math.min : Math.max)(...boxes.map(b => b[i])))
const valid = pdf => Array.isArray(pdf) && pdf.length === 4 && Array.from(pdf).every(Number.isFinite) &&
  pdf[0] < pdf[2] && pdf[1] < pdf[3]
function inspect(test, result) {
  if (result?.status === 'unsupported') return {decision: 'declined'}
  if (result?.status !== 'highlighted' || result.page !== test.page || !Array.isArray(result.boxes) || !result.boxes.length) {
    return {decision: 'invalid'}
  }
  const boxes = Array.from(result.boxes)
  if (boxes.some(b => !valid(b?.pdf))) return {decision: 'invalid'}
  const approximate = b => b.approximated === true || ['uniform-fallback', 'unsupported'].includes(b.geometryPrecision)
  if (boxes.every(approximate)) return {decision: 'declined'}
  if (test.expected !== 'glyph') return {decision: 'falsePrecision'}
  if (!boxes.every(b => b.geometryPrecision === 'glyph' && b.approximated === false)) return {decision: 'invalid'}
  const pdf = boxes.map(b => b.pdf)
  const actual = envelope(pdf), target = envelope(test.cells)
  const errors = target.map((n, i) => Math.abs(n - actual[i]))
  return {decision: 'measured', errors, covered: test.cells.every(cell => covers(cell, pdf))}
}
function percentile(numbers, p) {
  return numbers.length ? [...numbers].sort((a, b) => a - b)[Math.ceil(numbers.length * p) - 1] : null
}
function summarize(rows) {
  const exact = rows.filter(r => r.expected === 'glyph')
  const traps = rows.filter(r => r.expected === 'approximate')
  const measured = rows.filter(r => r.decision === 'measured')
  const errors = measured.flatMap(r => r.errors)
  const edgeP95 = percentile(errors, 0.95)
  const worstEdgeP95 = percentile(measured.map(r => Math.max(...r.errors)), 0.95)
  const misses = exact.length - measured.length
  const falsePrecision = traps.filter(r => r.decision === 'falsePrecision').length
  const trapPasses = traps.filter(r => r.decision === 'declined').length
  const undershoots = measured.filter(r => !r.covered).length
  const pass = !misses && !undershoots && trapPasses === traps.length &&
    (!exact.length || (edgeP95 < 0.5 && worstEdgeP95 < 0.5))
  return {pass, exact: exact.length, measured: measured.length, misses, traps: traps.length, trapPasses, falsePrecision,
    invalid: rows.filter(r => r.decision === 'invalid').length, undershoots, edges: errors.length,
    edgeP95, worstEdgeP95, maxError: percentile(errors, 1)}
}

/** Results keyed by glyphCases[i].id. Missing or malformed responses are failures, not refusals. */
export function scoreGlyphs(results) {
  const rows = glyphCases.map(test => ({id: test.id, run: test.run, expected: test.expected,
    ...inspect(test, results.get(test.id))}))
  const byRun = Object.fromEntries(runs.map(({id}) => [id, summarize(rows.filter(r => r.run === id))]))
  const total = summarize(rows)
  return {...total, pass: total.pass && Object.values(byRun).every(r => r.pass), byRun, rows}
}

/** Exercise the public extraction and highlight boundary, including exact logical order. */
export async function evaluateGlyphs({extractPdfBytes, highlight}) {
  const extraction = await extractPdfBytes(glyphPdf())
  const results = new Map(), textMismatches = new Set(), errors = []
  for (const {id, page, text, start, end} of glyphCases) {
    const item = extraction.pages[page - 1]
    if (item?.status !== 'extracted' || item.text !== text) {
      textMismatches.add(page)
      continue
    }
    try {
      results.set(id, await highlight(extraction, {page, start, end}))
    } catch {
      errors.push(id)
    }
  }
  return {...scoreGlyphs(results), textMismatches: [...textMismatches], errors}
}

export function selfTest() {
  const pdf = glyphPdf()
  assert.deepEqual(pdf, glyphPdf())
  const source = Buffer.from(pdf).toString('latin1')
  const offset = Number(/startxref\n(\d+)/.exec(source)[1])
  assert.equal(source.slice(offset, offset + 4), 'xref')
  const entries = [...source.slice(offset).matchAll(/^(\d{10}) 00000 n /gm)]
  entries.forEach(([_, pos], i) => assert(source.startsWith(`${i + 1} 0 obj\n`, Number(pos))))
  assert.equal(entries.length, Number(/\/Size (\d+)/.exec(source)[1]) - 1)
  assert.equal([...source.matchAll(/\/Type \/Page /g)].length, runs.length)
  const answers = new Map()
  for (const test of glyphCases) {
    assert(!answers.has(test.id))
    assert(test.start >= 0 && test.start < test.end && test.end <= [...test.text].length)
    assert(test.quote.trim() && test.quote === [...test.text].slice(test.start, test.end).join(''))
    assert.equal(test.expected === 'glyph', test.cells.length > 0)
    assert(test.cells.every(valid))
    answers.set(test.id, test.cells.length ? {status: 'highlighted', page: test.page,
      boxes: test.cells.map(pdf => ({pdf, geometryPrecision: 'glyph', approximated: false}))} : {status: 'unsupported'})
  }
  // Independent hand calculations guard units, signs, bidi mapping, and vertical origins.
  for (const [id, expected] of Object.entries({
    'Tc-positive:1-2': [58, 136, 62.8, 156], 'Tc-negative:1-2': [46.55, 136, 56.15, 156],
    'Tw:5-6': [82.2, 136, 91.8, 156], 'Tz-narrow:0-1': [40, 136, 48.906, 156],
    'TJ:2-3': [57.1, 136, 61.9, 156], 'combined:6-7': [81.916, 136, 89.98, 156],
    'ffi:1-4': [50.8, 136, 69.6, 156], 'hebrew:0-1': [58.4, 136, 68.6, 156],
    'arabic:0-1': [61.2, 136, 72, 156], 'W2-month:1-2': [27, 99.6, 47, 119.6],
  })) {
    const actual = answers.get(id).boxes[0].pdf
    assert(expected.every((n, i) => Math.abs(actual[i] - n) < epsilon), id)
  }
  const {pass, exact, traps, edges} = scoreGlyphs(answers)
  assert(pass)
  assert.deepEqual([exact, traps, edges], [77, 13, 308])
  const refuse = scoreGlyphs(new Map(glyphCases.map(t => [t.id, {status: 'unsupported'}])))
  assert(!refuse.pass && refuse.misses === exact && refuse.edgeP95 === null)
  const first = answers.get('Tc-positive:0-1')
  function replace(id, boxes) {
    return scoreGlyphs(new Map(answers).set(id, {...first, page: glyphCases.find(t => t.id === id).page,
      boxes: boxes.map(pdf => ({...first.boxes[0], pdf}))}))
  }
  const hole = replace('Tc-positive:0-1', [[40, 136, 44, 156], [45, 136, 57, 156]])
  assert(!hole.pass && hole.edgeP95 === 0 && hole.undershoots === 1)
  assert.equal(replace('Tc-positive:0-1', [[40, 136, 56.999, 156]]).undershoots, 1)
  assert.equal(replace('Tc-positive:0-1', [[39.5, 136, 57, 156]]).pass, false)
  assert.equal(replace('fi:0-1', [[40, 136, 45.9, 156]]).falsePrecision, 1)
  assert.equal(replace('fi:0-1', []).pass, false)
  return {pages: runs.length, probes: glyphCases.length, exact, traps, edges}
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const checks = selfTest()
  if (process.argv.includes('--self-test')) console.log(JSON.stringify(checks))
  else {
    const api = await import(pathToFileURL(resolve(process.cwd(), 'pdf.js')).href)
    const {rows, ...report} = await evaluateGlyphs(api)
    if (process.argv.includes('--details')) report.rows = rows
    console.log(JSON.stringify(report, null, 2))
    if (!report.pass) process.exitCode = 1
  }
}
