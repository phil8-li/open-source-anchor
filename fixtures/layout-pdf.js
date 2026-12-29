// Synthetic PDF 1.5 writer for layout cases that fixtures/synthetic-pdf.js cannot express: embedded Chinese and Latin
// text, vertical writing, table rules and fonts that are named but not embedded. Same input, same bytes. MIT; the
// embedded font subset is under the SIL Open Font License (fixtures/OFL.txt).
import {cjkFont} from './cjk-font.js'

const encoder = new TextEncoder()
const hex4 = n => n.toString(16).padStart(4, '0').toUpperCase()
const num = n => {
  if (!Number.isFinite(n)) throw new TypeError('coordinates must be finite numbers')
  return String(Math.round(n * 1000) / 1000)
}
// Advances of the invented, not embedded "OSAMissingSans": proportional, declared in /Widths.
const missingWidth = c => ('ilI.,:;\'|!'.includes(c) ? 260 : 'mwMW@%'.includes(c) ? 880 : /[A-Z]/.test(c) ? 660 : c === ' ' ? 270 : 540)

/**
 * Fonts a run can name.
 *   embedded  Chinese and Latin, embedded, horizontal
 *   vertical  the same font in vertical writing mode (Identity-V)
 *   latin     a proportional Latin font that is named with /Widths but not embedded
 *   chinese   a predefined-CMap Chinese font that is named but not embedded
 */
const FONTS = {
  embedded: text => Array.from(text, c => {
    const glyph = cjkFont.glyphs[c]
    if (!glyph) throw new TypeError('character is not in the fixture font')
    return hex4(glyph[0])
  }),
  latin: text => Array.from(text, c => {
    if (!/^[\x20-\x7e]$/.test(c)) throw new TypeError('the latin fixture font holds printable ASCII only')
    return c.charCodeAt(0).toString(16).padStart(2, '0')
  }),
  chinese: text => Array.from(text, c => hex4(c.charCodeAt(0))),
}
FONTS.vertical = FONTS.embedded
const NAMES = {embedded: 'F1', vertical: 'F2', latin: 'F3', chinese: 'F4'}

/** Drawing operators for one run. With `only`, every other character is laid out but drawn invisibly (3 Tr). */
function runOperators({font = 'embedded', x, y, size = 12, text, paint = text, rtl, tj, charSpacing = 0}, only, unicode) {
  const codes = FONTS[font](paint)
  // A single painted glyph may represent several logical code points via ToUnicode. An isolated
  // selection inside it still paints the whole glyph. For RTL, the PDF stream is in visual order.
  if (only && paint !== text) {
    const lengths = Array.from(paint, c => Array.from(unicode[c] ?? c).length)
    let pos = rtl ? Array.from(text).length : 0
    const visible = lengths.map(length => {
      const start = rtl ? pos - length : pos
      pos += rtl ? -length : length
      return start < only.end && start + length > only.start
    })
    only = {start: visible.indexOf(true), end: visible.lastIndexOf(true) + 1}
  }
  const show = (from, to) => {
    if (to <= from) return ''
    const part = codes.slice(from, to)
    if (!tj) return `<${part.join('')}> Tj`
    return `[${part.map((code, i) => `<${code}> ${num(tj[from + i] ?? 0)}`).join(' ')}] TJ`
  }
  const spacing = charSpacing ? `${num(charSpacing)} Tc ` : ''
  const body = only === undefined ? show(0, codes.length)
    : ['3 Tr', show(0, only.start), '0 Tr', show(only.start, only.end), '3 Tr', show(only.end, codes.length), '0 Tr'].join(' ')
  return `BT /${NAMES[font]} ${num(size)} Tf ${spacing}${num(x)} ${num(y)} Td ${body} ET`
}

/**
 * @param {object} spec
 * @param {Array<{runs?: object[], rules?: number[][], image?: number[], rotate?: number, mediaBox?: number[],
 *   cropBox?: number[], raster?: object}>} spec.pages runs: {font, x, y, size, text}; rules: [x1, y1, x2, y2] lines;
 *   image: [x, y, width, height] of a grey block without text operators; raster: {box, width, height, gray} pixels
 * @param {object} [spec.unicode] ToUnicode replacements for embedded glyphs. Use run.paint to specify visual glyphs.
 * @param {object} [spec.w2] Vertical metrics keyed by embedded character: [w1y, vx, vy].
 * @param {number} [spec.rotate] default /Rotate
 * @param {number[]} [spec.mediaBox] default page box
 * @param {{page: number, run: number, start: number, end: number}} [spec.only] draw only these characters of one run.
 *   Layout does not change, so the ink on the page is exactly the ink of those characters.
 * @returns {Uint8Array}
 */
export function layoutPdf({pages, rotate = 0, mediaBox = [0, 0, 420, 300], only, unicode: replacements = {}, w2}) {
  const objects = []
  const add = (...parts) => (objects.push(parts), objects.length)
  const stream = (dict, data) => add(`<< ${dict} /Length ${data.length} >>\nstream\n`, data, '\nendstream')
  const catalog = add(''), tree = add('')
  const used = new Set(pages.flatMap(page => (page.runs ?? []).map(run => run.font ?? 'embedded')))
  const fonts = []
  if (used.has('embedded') || used.has('vertical')) {
    const {glyphs, unitsPerEm, ascent, descent, deflated, byteLength} = cjkFont
    const file = stream(`/Filter /FlateDecode /Length1 ${byteLength}`,
      Uint8Array.from(atob(deflated.replace(/\s/g, '')), c => c.charCodeAt(0)))
    const flags = `/Flags 4 /FontBBox [0 ${descent} ${unitsPerEm} ${ascent}] /ItalicAngle 0 /StemV 80`
    const descriptor = add(`<< /Type /FontDescriptor /FontName /OSAFIX+OSAFixtureSC ${flags} /Ascent ${ascent} ` +
      `/Descent ${descent} /CapHeight 733 /FontFile2 ${file} 0 R >>`)
    const entries = Object.entries(glyphs)
    const vertical = w2 ? `/W2 [${Object.entries(w2).map(([c, triple]) => `${glyphs[c][0]} [${triple.map(num).join(' ')}]`).join(' ')}] ` : ''
    const cid = add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /OSAFIX+OSAFixtureSC /CIDToGIDMap /Identity ` +
      `/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R ` +
      `/DW 1000 ${vertical}/W [${entries.map(([, [gid, width]]) => `${gid} [${width}]`).join(' ')}] >>`)
    const lines = entries.map(([c, [gid]]) => `<${hex4(gid)}> <${(replacements[c] ?? c).split('').map(u => hex4(u.charCodeAt(0))).join('')}>`)
    const blocks = []
    for (let i = 0; i < lines.length; i += 100) {
      const part = lines.slice(i, i + 100)
      blocks.push(`${part.length} beginbfchar\n${part.join('\n')}\nendbfchar`)
    }
    const unicode = stream('', encoder.encode('/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
      '/CMapName /OSA-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
      `${blocks.join('\n')}\nendcmap\nend\nend`))
    for (const [name, mode] of [['embedded', 'H'], ['vertical', 'V']]) {
      if (!used.has(name)) continue
      const font = add(`<< /Type /Font /Subtype /Type0 /BaseFont /OSAFIX+OSAFixtureSC /Encoding /Identity-${mode} ` +
        `/DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`)
      fonts.push(`/${NAMES[name]} ${font} 0 R`)
    }
  }
  if (used.has('latin')) {
    const descriptor = add('<< /Type /FontDescriptor /FontName /OSAMissingSans /Flags 32 /FontBBox [0 -220 1000 900] ' +
      '/ItalicAngle 0 /Ascent 900 /Descent -220 /CapHeight 700 /StemV 80 >>')
    const widths = Array.from({length: 95}, (_, i) => missingWidth(String.fromCharCode(i + 32)))
    fonts.push(`/F3 ${add('<< /Type /Font /Subtype /TrueType /BaseFont /OSAMissingSans /Encoding /WinAnsiEncoding ' +
      `/FirstChar 32 /LastChar 126 /Widths [${widths.join(' ')}] /FontDescriptor ${descriptor} 0 R >>`)} 0 R`)
  }
  if (used.has('chinese')) {
    const descriptor = add('<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-25 -254 1000 880] ' +
      '/ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>')
    const cid = add('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo ' +
      `<< /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 /FontDescriptor ${descriptor} 0 R >>`)
    fonts.push(`/F4 ${add('<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H ' +
      `/DescendantFonts [${cid} 0 R] >>`)} 0 R`)
  }
  const kids = pages.map((page, p) => {
    let picture = ''
    const chosen = only?.page === p + 1 ? only : undefined
    const operators = (page.runs ?? []).filter((_, r) => !only || r === chosen?.run).map(run => runOperators(run, chosen, replacements))
    if (!only) {
      for (const [x1, y1, x2, y2] of page.rules ?? []) {
        operators.push(`0.75 w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S`)
      }
      if (page.image) {
        const [x, y, w, h] = page.image
        operators.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm BI /W 2 /H 2 /CS /G /BPC 8 /F /AHx ID 00FFFF00> EI Q`)
      }
    }
    if (page.raster && !only) {
      const {box: [x, y, w, h], width, height, gray} = page.raster
      if (gray.length !== width * height) throw new TypeError('invalid raster')
      picture = ` /XObject << /Im1 ${stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        '/ColorSpace /DeviceGray /BitsPerComponent 8', gray)} 0 R >>`
      operators.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm /Im1 Do Q`)
    }
    const content = stream('', encoder.encode(operators.join('\n')))
    const turn = page.rotate ?? rotate
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [${(page.mediaBox ?? mediaBox).map(num).join(' ')}]` +
      (page.cropBox ? ` /CropBox [${page.cropBox.map(num).join(' ')}]` : '') + (turn ? ` /Rotate ${turn}` : '') +
      ` /Resources << /Font << ${fonts.join(' ')} >>${picture} >> /Contents ${content} 0 R >>`)
  })
  objects[catalog - 1] = [`<< /Type /Catalog /Pages ${tree} 0 R >>`]
  objects[tree - 1] = [`<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`]

  const parts = []
  let length = 0
  const write = part => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part
    parts.push(bytes)
    length += bytes.length
  }
  const offsets = []
  write('%PDF-1.5\n%\u00e9\u00e9\n')
  objects.forEach((body, i) => {
    offsets.push(length)
    write(`${i + 1} 0 obj\n`)
    body.forEach(write)
    write('\nendobj\n')
  })
  const xref = length
  write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}` +
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(length)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
