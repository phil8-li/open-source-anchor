// Generates CLI-program PDFs (all run with TZ=UTC so CreationDate is UTC):
// - RF-19: rsvg-convert (Pango + HarfBuzz + cairo) with Latin ligatures, Kannada, and full in-bounds RTL Urdu/Arabic
// - RF-26: rsvg-convert (Pango + HarfBuzz + cairo) dense narrow-column numeric ledger using BIZ UDGothic (SIL OFL-1.1) & STIX Two Text (SIL OFL-1.1)
// - RF-27: Apple sips -s format pdf (ImageIO / Quartz) real raster TIFF-to-PDF scan
import {execFileSync} from 'node:child_process'
import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const OUT_DIR = join(ROOT, 'eval/real-files/files')
const TMP_ROOT = process.env.OSA_TMP_DIR || join(ROOT, '../tmp-v2')
const BUILD_DIR = join(TMP_ROOT, 'build')
const UTC_ENV = {...process.env, TZ: 'UTC'}

mkdirSync(OUT_DIR, {recursive: true})
mkdirSync(BUILD_DIR, {recursive: true})

// RF-19: rsvg-convert (Pango + HarfBuzz + cairo)
// Note: in SVG with direction="rtl", text-anchor="start" places the logical start (right edge) at x=504,
// so the entire Arabic/Urdu string ("السلام علیکم — الميزانية السنوية 4500 و ٤٥٠٠") sits cleanly inside [36, 504].
const rf19Svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="540" height="360" viewBox="0 0 540 360">
  <rect width="540" height="360" fill="#ffffff"/>
  <text x="36" y="54" font-family="STIX Two Text" font-size="18" font-weight="bold" fill="#111111">Pango HarfBuzz Cairo Shaping Sample</text>
  <text x="36" y="96" font-family="STIX Two Text" font-size="14" fill="#111111">An efficient office workflow checks offline baffle plates and different flags.</text>
  <text x="36" y="152" font-family="Noto Sans Kannada" font-size="18" fill="#111111">ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ ದಾಖಲೆ ಪರೀಕ್ಷೆ 4500.</text>
  <text x="504" y="220" text-anchor="start" direction="rtl" font-family="Noto Nastaliq Urdu" font-size="16" fill="#111111">السلام علیکم — الميزانية السنوية 4500 و ٤٥٠٠</text>
  <text x="36" y="286" font-family="STIX Two Text" font-size="13" fill="#111111">Clean Latin reference line: Harbour archive verified.</text>
</svg>
`
const rf19SvgPath = join(BUILD_DIR, 'rf19.svg')
writeFileSync(rf19SvgPath, rf19Svg, 'utf8')
execFileSync('/opt/homebrew/bin/rsvg-convert', ['-f', 'pdf', rf19SvgPath, '-o', join(OUT_DIR, 'RF-19.pdf')], {env: UTC_ENV})
console.log('rsvg-convert generated RF-19')

// RF-26: rsvg-convert (Pango + HarfBuzz + cairo) dense narrow-column numeric ledger
// Uses BIZ UDGothic (SIL OFL-1.1 monospace, supports U+2212) + STIX Two Text (SIL OFL-1.1).
const rf26Rows = [
  ['CODE', 'STATION', 'ITEM', 'QTY', 'UNIT', 'AMOUNT'],
  ['H-101', 'North Pier', 'Lantern Oil (L)', '140', '8.00', '1,120.00'],
  ['H-102', 'East Wharf', 'Bronze Bolts', '420', '2.00', '840.00'],
  ['H-103', 'Dry Dock', 'Oak Planks', '36', '45.00', '1,620.00'],
  ['H-104', 'Outer Bell', 'Galvanized Chain', '18', '51.11', '920.00'],
  ['H-105', 'Slipway B', 'Variance Credit', '−1', '12.50', '−12.50'],
  ['TOTAL', 'ALL STATIONS', 'QUARTERLY NET', '613', '', '4,487.50'],
]
const rf26SvgLines = rf26Rows.map((row, idx) => {
  const y = 104 + idx * 28
  const fw = idx === 0 || idx === rf26Rows.length - 1 ? 'bold' : 'normal'
  const xs = [36, 108, 214, 356, 412, 474]
  return row.map((cell, ci) =>
    `<text x="${xs[ci]}" y="${y}" font-family="BIZ UDGothic" font-size="10.5" font-weight="${fw}" fill="#111111">${cell}</text>`
  ).join('\n  ')
}).join('\n  ')
const rf26Svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="560" height="360" viewBox="0 0 560 360">
  <rect width="560" height="360" fill="#ffffff"/>
  <text x="36" y="54" font-family="STIX Two Text" font-size="16" font-weight="bold" fill="#111111">Harbour Quarterly Numeric Ledger (Narrow Columns)</text>
  <line x1="36" y1="80" x2="532" y2="80" stroke="#333333" stroke-width="1"/>
  ${rf26SvgLines}
  <line x1="36" y1="286" x2="532" y2="286" stroke="#333333" stroke-width="1"/>
  <text x="36" y="316" font-family="STIX Two Text" font-size="10.5" fill="#333333">Note: All quantities verified against Wharf Two physical tally sheets.</text>
</svg>
`
const rf26SvgPath = join(BUILD_DIR, 'rf26.svg')
writeFileSync(rf26SvgPath, rf26Svg, 'utf8')
execFileSync('/opt/homebrew/bin/rsvg-convert', ['-f', 'pdf', rf26SvgPath, '-o', join(OUT_DIR, 'RF-26.pdf')], {env: UTC_ENV})
console.log('rsvg-convert generated RF-26')

// RF-27: Apple sips -s format pdf (real ImageIO / Quartz raster scan PDF from 150-dpi DeviceGray TIFF)
const rf27TiffPath = join(BUILD_DIR, 'rf27-scan.tiff')
execFileSync('/usr/bin/sips', ['-s', 'format', 'pdf', rf27TiffPath, '--out', join(OUT_DIR, 'RF-27.pdf')], {
  env: UTC_ENV,
  stdio: ['ignore', 'ignore', 'pipe'],
})
console.log('sips generated RF-27')
