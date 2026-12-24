// Synthetic PDF 1.4 generator for tests and the example. MIT, like the rest of this package.
// It writes plain ASCII bytes: the built-in Helvetica font (one of the 14 standard fonts, not embedded),
// text drawn with Tj operators, and an optional 2x2 grey image for a page without any text operators.
// No external assets, fonts, network access or randomness: the same input always gives the same bytes.

const LETTER = Object.freeze([0, 0, 612, 792])

/** Text of the default two-page fixture. All content is invented. */
export const COVER_LINES = Object.freeze([
  Object.freeze({x: 72, y: 700, size: 24, text: 'Synthetic field report'}),
  Object.freeze({x: 72, y: 660, size: 12, text: 'Cover sheet added in revision 2.'}),
])
export const REPORT_LINES = Object.freeze([
  Object.freeze({x: 72, y: 700, size: 14, text: 'Trial 1: the control sample stayed stable.'}),
  Object.freeze({x: 72, y: 600, size: 14, text: 'Trial 2: the control sample stayed stable.'}),
  Object.freeze({x: 72, y: 500, size: 12, text: 'Notes (a) and (b) are synthetic.'}),
])

const box = (value, name) => {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) {
    throw new TypeError(`${name} must be four finite numbers`)
  }
  return value
}
const num = n => {
  if (!Number.isFinite(n)) throw new TypeError('coordinates must be finite numbers')
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000)
}
const pdfString = text => {
  if (typeof text !== 'string' || !/^[\x20-\x7e]*$/.test(text)) {
    throw new TypeError('fixture text must be printable ASCII')
  }
  return `(${text.replace(/[\\()]/g, c => `\\${c}`)})`
}

// What each kind of annotation needs besides its box and its picture.
const ANNOTATIONS = Object.freeze({
  Widget: n => `/FT /Tx /T (field${n}) /DA (/F1 12 Tf 0 g)`, FreeText: () => '/DA (/F1 12 Tf 0 g)', Stamp: () => '', Square: () => '',
})

function contentStream(page) {
  const ops = []
  for (const line of page.lines ?? []) {
    ops.push(`BT /F1 ${num(line.size ?? 12)} Tf ${num(line.x)} ${num(line.y)} Td ${pdfString(line.text)} Tj ET`)
  }
  if (page.image) {
    const [x, y, w, h] = page.image === true ? [72, 90, 468, 612] : box(page.image, 'image')
    ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm /Im1 Do Q`)
  }
  return ops.join('\n')
}

/**
 * Build a PDF 1.4 file.
 * @param {object} spec
 * @param {Array<{lines?: Array<{x:number,y:number,size?:number,text:string}>, image?: boolean|number[],
 *   rotate?: number, mediaBox?: number[], cropBox?: number[],
 *   annotations?: Array<{subtype:'Widget'|'FreeText'|'Stamp'|'Square', box:number[], size?:number, text?:string}>}>} spec.pages
 *   an annotation is a filled form field, a note, a stamp or a frame. Its text is on the page but not in the page's own text.
 * @param {number} [spec.rotate] default /Rotate for every page (any multiple of 90 is written as given)
 * @param {number[]} [spec.mediaBox] default MediaBox
 * @param {number[]} [spec.cropBox] default CropBox (omitted when undefined)
 * @param {Record<string,number>} [spec.widths] ASCII glyph widths in thousandths of an em
 * @param {{width:number, height:number, hex:string}} [spec.raster] grayscale image, two hex digits per sample
 * @param {boolean} [spec.labels] add /PageLabels: roman numerals for page 1, decimals from page 2
 * @returns {Uint8Array}
 */
export function syntheticPdf({pages, rotate = 0, mediaBox = LETTER, cropBox, widths, raster, labels = false}) {
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > 100) throw new TypeError('pages must hold 1 to 100 pages')
  const objects = [] // objects[n-1] is the body of object n
  const add = body => (objects.push(body), objects.length)
  const reserve = () => add(null)
  const catalog = reserve()
  const pageTree = reserve()
  const metrics = widths ? '/FirstChar 32 /LastChar 126 /Widths [' +
    Array.from({length: 95}, (_, i) => num(widths[String.fromCharCode(i + 32)] ?? 500)).join(' ') + ']' : ''
  const font = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding ${metrics} >>`)
  const {width, height, hex: samples} = raster ?? {width: 2, height: 2, hex: '00FFFF00'}
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || !/^[\da-f]+$/i.test(samples) ||
    samples.length !== 2 * width * height) throw new Error('invalid raster')
  const hex = samples + '>'
  const image = add(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray ` +
    `/BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${hex.length} >>\nstream\n${hex}\nendstream`)
  const kids = []
  const fields = []
  for (const page of pages) {
    const content = contentStream(page)
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    const media = box(page.mediaBox ?? mediaBox, 'mediaBox')
    const crop = page.cropBox ?? cropBox
    const turn = page.rotate ?? rotate
    if (!Number.isInteger(turn) || turn % 90 !== 0) throw new TypeError('rotate must be a multiple of 90')
    const annotations = (page.annotations ?? []).map(({subtype, box: area, size = 12, text = ''}) => {
      const [x1, y1, x2, y2] = box(area, 'annotation box')
      const [w, h] = [num(x2 - x1), num(y2 - y1)]
      const shown = subtype === 'Square' ? `0 0 ${w} ${h} re S` : `/Tx BMC q BT /F1 ${num(size)} Tf 2 ${num((y2 - y1 - size) / 2 + size * 0.2)} Td ${pdfString(text)} Tj ET Q EMC`
      const picture = add(`<< /Type /XObject /Subtype /Form /BBox [0 0 ${w} ${h}] /Resources << /Font << /F1 ${font} 0 R >> >> ` +
        `/Length ${shown.length} >>\nstream\n${shown}\nendstream`)
      const id = add(`<< /Type /Annot /Subtype /${subtype} ${ANNOTATIONS[subtype](objects.length)} /F 4 ` +
        `/Rect [${area.map(num).join(' ')}] /AP << /N ${picture} 0 R >> >>`)
      if (subtype === 'Widget') fields.push(id)
      return id
    })
    const resources = `/Font << /F1 ${font} 0 R >>` + (page.image ? ` /XObject << /Im1 ${image} 0 R >>` : '')
    kids.push(add(`<< /Type /Page /Parent ${pageTree} 0 R /MediaBox [${media.map(num).join(' ')}]` +
      (crop ? ` /CropBox [${box(crop, 'cropBox').map(num).join(' ')}]` : '') +
      (page.userUnit ? ` /UserUnit ${num(page.userUnit)}` : '') +
      (turn ? ` /Rotate ${turn}` : '') +
      (annotations.length ? ` /Annots [${annotations.map(n => `${n} 0 R`).join(' ')}]` : '') +
      ` /Resources << ${resources} >> /Contents ${stream} 0 R >>`))
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pageTree} 0 R` +
    (labels ? ' /PageLabels << /Nums [0 << /S /r >> 1 << /S /D >>] >>' : '') +
    (fields.length ? ` /AcroForm << /Fields [${fields.map(n => `${n} 0 R`).join(' ')}] /DR << /Font << /F1 ${font} 0 R >> >> >>` : '') + ' >>'
  objects[pageTree - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`

  let out = pages.some(page => page.userUnit) ? '%PDF-1.6\n' : '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

/**
 * The redistributable two-page acceptance fixture: a cover sheet, then a report page that repeats one sentence.
 * Pass ocr: true to replace the report page by an image-only page (no text operators), as a scan would be.
 */
export function twoPagePdf({rotate = 0, mediaBox = LETTER, cropBox, ocr = false, labels = true} = {}) {
  return syntheticPdf({
    rotate, mediaBox, cropBox, labels,
    pages: [{lines: COVER_LINES}, ocr ? {image: true} : {lines: REPORT_LINES}],
  })
}
