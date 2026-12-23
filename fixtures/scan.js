import {COVER_LINES, syntheticPdf} from './synthetic-pdf.js'

// Synthetic uncorrected transcription. The letter O, uncertain digits and stamp are intentional.
export const bilingualScan = Object.freeze({
  page: 2,
  text: '日期 Date: 2O26-03-1?\n项目 Item\t金额 Amount\n试剂 Reagent\t¥1,2?0.00\n印章 Stamp [遮挡]',
  confidence: 0.79,
  spans: Object.freeze([Object.freeze({start: 9, end: 19, confidence: 0.52})]),
  ambiguities: Object.freeze(['日期 Date: O or 0; final digit unclear', '金额 Amount: obscured digit', '印章 Stamp: obscured']),
})

/** Draw an image-only bilingual receipt on a supplied 560 × 360 Canvas 2D surface. No embedded font or text layer. */
export function bilingualPdf(context) {
  const width = 560, height = 360
  context.fillStyle = 'white'
  context.fillRect(0, 0, width, height)
  context.fillStyle = 'black'
  context.font = '24px sans-serif'
  context.fillText('日期 Date: 2026-03-18', 28, 48)
  context.strokeRect(24, 80, 512, 132)
  context.fillRect(24, 144, 512, 2)
  context.fillRect(280, 80, 2, 132)
  context.fillText('项目 Item', 38, 121)
  context.fillText('金额 Amount', 300, 121)
  context.fillText('试剂 Reagent', 38, 188)
  context.fillText('¥1,240.00', 300, 188)
  context.strokeRect(308, 250, 200, 68)
  context.fillText('印章 Stamp', 330, 293)
  // Synthetic occlusions: date, amount, stamp.
  context.fillRect(242, 24, 19, 28)
  context.fillRect(350, 163, 17, 28)
  context.fillRect(360, 240, 90, 80)
  const pixels = context.getImageData(0, 0, width, height).data
  let hex = ''
  for (let i = 0; i < pixels.length; i += 4) hex += pixels[i].toString(16).padStart(2, '0')
  return syntheticPdf({pages: [{lines: COVER_LINES}, {image: [26, 350, width, height]}], raster: {width, height, hex}})
}
