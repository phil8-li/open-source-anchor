// Master generator, ICC/privacy/font/date/size auditor, and MANIFEST.json writer for RF-01..RF-30.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {cjkFont} from '../../../fixtures/cjk-font.js'
import {auditPdfBuffer} from './audit-pdf.mjs'

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const FILES_DIR = join(ROOT, 'eval/real-files/files')
const GEN_DIR = join(ROOT, 'eval/real-files/generators')
const TMP_ROOT = process.env.OSA_TMP_DIR || join(ROOT, '../tmp-v2')
const BUILD_DIR = join(TMP_ROOT, 'build')

mkdirSync(FILES_DIR, {recursive: true})
mkdirSync(BUILD_DIR, {recursive: true})

// 1. Export OFL 1.1 OSA Fixture SC TTF for Swift CoreText
const cjkTtf = inflateSync(Buffer.from(cjkFont.deflated.replace(/\s+/g, ''), 'base64'))
writeFileSync(join(BUILD_DIR, 'osa-fixture-sc.ttf'), cjkTtf)

const env = {...process.env, OSA_TMP_DIR: TMP_ROOT, TZ: 'UTC'}

// 2. Run generators in order (all under TZ=UTC for UTC PDF timestamps)
execFileSync(process.execPath, [join(GEN_DIR, 'build-chrome-pdfs.mjs')], {env, stdio: 'inherit'})
execFileSync('/usr/bin/swift', [join(GEN_DIR, 'build-apple-pdfs.swift'), FILES_DIR, BUILD_DIR], {env, stdio: 'inherit'})
execFileSync(process.execPath, [join(GEN_DIR, 'build-rsvg-and-cli-pdfs.mjs')], {env, stdio: 'inherit'})
execFileSync(process.execPath, [join(GEN_DIR, 'build-pdf-mutations.mjs')], {env, stdio: 'inherit'})

// ---------------------------------------------------------------------------
// Defense-in-depth ICC profile sanitizer for non-encrypted PDFs (e.g. sips / PDFKit appearances)
// Replaces [ /ICCBased M 0 R ] with /DeviceGray or /DeviceRGB, empties orphaned ICC stream M,
// strips any JPEG APP2 ICC_PROFILE segments in /DCTDecode streams, and rebuilds xref cleanly.
// ---------------------------------------------------------------------------
function stripJpegIccBuffer(jpegBuf) {
  if (jpegBuf.length < 4 || jpegBuf[0] !== 0xFF || jpegBuf[1] !== 0xD8) return jpegBuf
  const chunks = [jpegBuf.subarray(0, 2)]
  let i = 2
  let stripped = false
  while (i + 1 < jpegBuf.length) {
    if (jpegBuf[i] !== 0xFF) {
      chunks.push(jpegBuf.subarray(i))
      break
    }
    const marker = jpegBuf[i + 1]
    if (marker === 0xDA || marker === 0xD9) {
      chunks.push(jpegBuf.subarray(i))
      break
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
      chunks.push(jpegBuf.subarray(i, i + 2))
      i += 2
      continue
    }
    if (i + 3 >= jpegBuf.length) {
      chunks.push(jpegBuf.subarray(i))
      break
    }
    const segLen = (jpegBuf[i + 2] << 8) | jpegBuf[i + 3]
    const segEnd = i + 2 + segLen
    if (segEnd > jpegBuf.length) {
      chunks.push(jpegBuf.subarray(i))
      break
    }
    const isIcc = marker === 0xE2 && segLen >= 14 && jpegBuf.subarray(i + 4, i + 15).toString('ascii') === 'ICC_PROFILE'
    if (isIcc) stripped = true
    else chunks.push(jpegBuf.subarray(i, segEnd))
    i = segEnd
  }
  return stripped ? Buffer.concat(chunks) : jpegBuf
}

function rebuildSimpleXref(buf) {
  const raw = buf.toString('latin1')
  const cutAt = Math.max(raw.lastIndexOf('\nxref\n'), raw.lastIndexOf('\rxref\r'))
  if (cutAt < 0) return buf
  const body = buf.subarray(0, cutAt + 1)
  const bodyStr = body.toString('latin1')
  const trMatch = raw.slice(cutAt).match(/trailer\s*<<([\s\S]*?)>>/)
  if (!trMatch) return buf
  const offsets = new Map()
  let maxObj = 0
  for (const m of bodyStr.matchAll(/(?:^|[\r\n])(\d+)\s+0\s+obj\b/g)) {
    const n = Number(m[1])
    offsets.set(n, m.index + (m[0][0] === '\r' || m[0][0] === '\n' ? 1 : 0))
    if (n > maxObj) maxObj = n
  }
  const size = maxObj + 1
  const lines = ['xref', `0 ${size}`, '0000000000 65535 f ']
  for (let i = 1; i < size; i++) {
    lines.push(offsets.has(i) ? `${String(offsets.get(i)).padStart(10, '0')} 00000 n ` : '0000000000 65535 f ')
  }
  const newTr = trMatch[1].replace(/\/Size\s+\d+/, `/Size ${size}`)
  return Buffer.concat([body, Buffer.from(`${lines.join('\n')}\ntrailer\n<<${newTr}>>\nstartxref\n${body.length}\n%%EOF\n`, 'latin1')])
}

function sanitizeIccProfiles(filePath) {
  let buf = readFileSync(filePath)
  let raw = buf.toString('latin1')
  const hasIcc = raw.includes('/ICCBased') || raw.includes('ICC_PROFILE')
  if (!hasIcc) return false

  // Find all ICC profile stream objects referenced by [ /ICCBased M 0 R ]
  const iccObjTargets = new Map() // objNum -> '/DeviceGray' | '/DeviceRGB'
  for (const m of raw.matchAll(/\[\s*\/ICCBased\s+(\d+)\s+0\s+R\s*\]/g)) {
    const mNum = Number(m[1])
    const objRe = new RegExp(`(?:^|[\\r\\n])${mNum}\\s+0\\s+obj\\b([\\s\\S]*?)endobj`)
    const om = objRe.exec(raw)
    if (om) {
      const dict = om[1]
      const isGray = /\/N\s+1\b/.test(dict) || /\/Alternate\s*\/DeviceGray\b/.test(dict)
      const isCmyk = /\/N\s+4\b/.test(dict) || /\/Alternate\s*\/DeviceCMYK\b/.test(dict)
      iccObjTargets.set(mNum, isGray ? '/DeviceGray' : isCmyk ? '/DeviceCMYK' : '/DeviceRGB')
    } else {
      iccObjTargets.set(mNum, '/DeviceRGB')
    }
  }

  // Replace [ /ICCBased M 0 R ] references with device color space name
  raw = raw.replace(/\[\s*\/ICCBased\s+(\d+)\s+0\s+R\s*\]/g, (_, numStr) => {
    return iccObjTargets.get(Number(numStr)) || '/DeviceRGB'
  })

  // Replace the orphaned ICC stream objects with empty dicts
  for (const mNum of iccObjTargets.keys()) {
    const objRe = new RegExp(`(^|[\\r\\n])(${mNum}\\s+0\\s+obj\\b)[\\s\\S]*?endobj`)
    raw = raw.replace(objRe, `$1$2\n<< >>\nendobj`)
  }
  buf = Buffer.from(raw, 'latin1')

  // Strip any JPEG APP2 ICC_PROFILE markers in /DCTDecode streams, strictly one PDF object at a time
  raw = buf.toString('latin1')
  const parts = []
  let cursor = 0
  let jpegChanged = false
  const objHeaderRe = /(?:^|[\r\n])(\d+\s+0\s+obj\b)/g
  let om
  while ((om = objHeaderRe.exec(raw)) !== null) {
    const objStart = om.index + (om[0].length - om[1].length)
    const endObj = raw.indexOf('endobj', objStart)
    if (endObj < 0) break
    const objTxt = raw.slice(objStart, endObj)
    const sIdx = objTxt.indexOf('stream')
    if (sIdx < 0) continue
    const dictTxt = objTxt.slice(0, sIdx)
    if (!dictTxt.includes('/DCTDecode')) continue
    let dRel = sIdx + 6
    if (objTxt[dRel] === '\r' && objTxt[dRel + 1] === '\n') dRel += 2
    else if (objTxt[dRel] === '\n' || objTxt[dRel] === '\r') dRel += 1
    const eRel = objTxt.indexOf('endstream', dRel)
    if (eRel < 0) continue
    let dataEndRel = eRel
    if (objTxt[dataEndRel - 1] === '\n') dataEndRel--
    if (objTxt[dataEndRel - 1] === '\r') dataEndRel--
    const jpegOrig = buf.subarray(objStart + dRel, objStart + dataEndRel)
    const jpegClean = stripJpegIccBuffer(jpegOrig)
    if (jpegClean !== jpegOrig) {
      jpegChanged = true
      const headerUpdated = objTxt.slice(0, dRel).replace(/\/Length\s+\d+/, `/Length ${jpegClean.length}`)
      parts.push(buf.subarray(cursor, objStart))
      parts.push(Buffer.from(headerUpdated, 'latin1'))
      parts.push(jpegClean)
      parts.push(buf.subarray(objStart + dataEndRel, endObj + 6))
      cursor = endObj + 6
    }
  }
  if (jpegChanged) {
    parts.push(buf.subarray(cursor))
    buf = Buffer.concat(parts)
  }

  buf = rebuildSimpleXref(buf)
  writeFileSync(filePath, buf)
  return true
}

// 3. Authoritative corpus catalog metadata (RF-01..RF-30)
const MIT_URL = 'https://opensource.org/license/mit'
const OFL_URL = 'https://scripts.sil.org/OFL'

const SPECS = [
  {
    id: 'RF-01',
    filename: 'RF-01.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'revision-pair-reflow',
    pairWith: 'RF-02',
    targetQuote: 'North jetty lantern oil held steady at 140 liters.',
    whatItTests: 'Fresh-reader v1: 2-page 6x8in Chrome PDF with Quotes A (single-line), B (reflows in v2), C (duplicated in v2), D (number changes in v2), E (same-revision check), F (wrapped duplicate W13).',
    expectedBehavior: 'All pages extracted completely (coverage: complete); exact anchor/resolve/same-revision relocation succeed.',
    testScenario: {
      quotes: [
        {label: 'A-single-line', text: 'North jetty lantern oil held steady at 140 liters.', v1Copies: 1, v2Copies: 1, expectedV2Exact: 'candidate'},
        {label: 'B-rewrapped', text: 'The reading room committee approved the autumn timber repair schedule after reviewing the pier survey.', v1Copies: 1, v2Copies: 1, expectedV2Exact: 'missing', expectedV2Reflow: 'suggested'},
        {label: 'C-duplicated', text: 'Winter hours begin on November 2.', v1Copies: 1, v2Copies: 2, expectedV2Exact: 'ambiguous'},
        {label: 'D-number-changed', text: 'The workshop budget is 4,500.', v1Copies: 1, v2Copies: 0, expectedV2Exact: 'missing', expectedV2Reflow: 'none'},
        {label: 'E-same-revision', text: 'Dry dock moorings remain open until dusk.', v1Copies: 1, v2Copies: 0, expectedSameRev: 'candidate'},
        {label: 'F-wrapped-duplicate-W13', text: 'Upper mezzanine humidity held steady at forty percent.', v1Copies: 1, v2Copies: 2, expectedV2Exact: 'candidate'},
      ],
      pageComplete: [true, true],
    },
  },
  {
    id: 'RF-02',
    filename: 'RF-02.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'revision-pair-reflow',
    pairWith: 'RF-01',
    targetQuote: 'North jetty lantern oil held steady at 140 liters.',
    whatItTests: 'Fresh-reader v2: cover page added, narrower 5.5x8in 16px layout; Quote A moves to page 2, Quote B rewraps (W12), Quote C repeats twice (ambiguous), Quote D changes 4,500 -> 4,900, Quote F appears once single-line and once wrapped (W13).',
    expectedBehavior: 'coverage: complete; exact relocation finds A (candidate), C (ambiguous), misses B (reflow recovers 1 suggestion), misses D in both exact and reflow, and with layoutCopies detects 2 copies of F.',
    testScenario: {pageComplete: [true, true, true]},
  },
  {
    id: 'RF-03',
    filename: 'RF-03.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'layout-columns-table',
    pairWith: 'RF-04',
    targetQuote: 'Each iron counterweight weighs exactly 10 kg and hangs from a galvanized shackle rated for heavy surf.',
    whatItTests: 'CSS 2-column layout, HTML table, bottom footnote, @page running headers/footers, hyphens:auto, soft hyphens (&shy;), 10&nbsp;kg, curly quotes.',
    expectedBehavior: 'coverage: complete; column reading order preserved; soft-hyphenated words reflow into RF-04.',
    testScenario: {
      quotes: [
        {label: 'nbsp-clause', text: 'Each iron counterweight weighs exactly 10 kg and hangs from a galvanized shackle rated for heavy surf.', v1Copies: 1, v2Copies: 1},
        {label: 'curly-quote', text: '“All eastern channel lanterns must pass photometric calibration before fog season begins.”', v1Copies: 1, v2Copies: 1},
        {label: 'cross-page-para', text: 'Extraordinary maintenance on the outer breakwater involves counterbalanced winches, underwater acoustic beacons, and thermographic lamp housings that resist salt spray throughout December storms.', v1Copies: 1, v2Copies: 1},
      ],
      pageComplete: [true],
    },
  },
  {
    id: 'RF-04',
    filename: 'RF-04.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'layout-columns-table',
    pairWith: 'RF-03',
    targetQuote: 'All eastern channel lanterns must pass photometric calibration before fog season begins.',
    whatItTests: 'Single-column v2 of RF-03 with running headers/footers and footnote; paragraph crosses page boundary over running header/footer.',
    expectedBehavior: 'coverage: complete; relocatePdfReflow bridges line-break, page-break, hyphen-join, and skipped-header-footer without false joins.',
    testScenario: {pageComplete: [true, true]},
  },
  {
    id: 'RF-05',
    filename: 'RF-05.pdf',
    source: 'Generated locally by Apple AppKit RTF (2D NSTextTable) + NSLayoutManager + Quartz PDFContext (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Apple AppKit RTF (NSTextTable) + Quartz PDFContext',
    category: 'office-rtf-table-ligatures',
    pairWith: 'RF-06',
    targetQuote: 'An efficient office workflow keeps offline ledgers synchronized across different wharf stations without baffle valve delays.',
    whatItTests: 'AppKit RTF-to-Quartz pipeline v1: heading, true 2D 3-column 4-row NSTextTable, Latin fi/fl/ffi ligatures (W15) via NSLayoutManager.',
    expectedBehavior: 'coverage: complete; 3 columns align horizontally per row; ligature words reflow cleanly into RF-06.',
    testScenario: {
      quotes: [
        {label: 'ligature-sentence', text: 'An efficient office workflow keeps offline ledgers synchronized across different wharf stations without baffle valve delays.', v1Copies: 1, v2Copies: 1},
        {label: 'changed-table-row', text: 'Lantern Wicks', v1Copies: 1, v2Copies: 1},
        {label: 'changed-table-val', text: '320', v1Copies: 1, v2Copies: 0},
      ],
      expect2DTable: true,
      pageComplete: [true],
    },
  },
  {
    id: 'RF-06',
    filename: 'RF-06.pdf',
    source: 'Generated locally by Apple AppKit RTF (2D NSTextTable) + NSLayoutManager + Quartz PDFContext (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Apple AppKit RTF (NSTextTable) + Quartz PDFContext',
    category: 'office-rtf-table-ligatures',
    pairWith: 'RF-05',
    targetQuote: 'Confirmed official inventory before autumn squall inspections.',
    whatItTests: 'AppKit RTF-to-Quartz pipeline v2: narrower page, true 2D 3-column table with 1 row added and Lantern Wicks count changed 320 -> 385.',
    expectedBehavior: 'coverage: complete; unchanged ligature sentence reflows; changed value 320 produces no match.',
    testScenario: {expect2DTable: true, pageComplete: [true]},
  },
  {
    id: 'RF-07',
    filename: 'RF-07.pdf',
    source: 'Generated locally by Apple PDFKit (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Apple PDFKit (AcroForm)',
    category: 'acroform-pair',
    pairWith: 'RF-08',
    targetQuote: 'Inspection log cleared for seasonal mooring.',
    whatItTests: 'Empty AcroForm v1: empty text field, unselected choice menu, unchecked checkbox, unselected radio buttons.',
    expectedBehavior: 'coverage: complete (empty widgets show no text); uniquenessProven: true for body sentence.',
    testScenario: {
      quotes: [{label: 'body-sentence', text: 'Inspection log cleared for seasonal mooring.', v1Copies: 1, v2Copies: 2}],
      pageComplete: [true],
    },
  },
  {
    id: 'RF-08',
    filename: 'RF-08.pdf',
    source: 'Generated locally by Apple PDFKit (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Apple PDFKit (AcroForm)',
    category: 'acroform-pair',
    pairWith: 'RF-07',
    targetQuote: 'Inspection log cleared for seasonal mooring.',
    whatItTests: 'Filled AcroForm v2: text field repeats body sentence, choice selected, checkbox and radio checked.',
    expectedBehavior: 'incompleteText: true, coverage: partial, uniquenessProven: false; decision from RF-07 reopens.',
    testScenario: {pageComplete: [false]},
  },
  {
    id: 'RF-09',
    filename: 'RF-09.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; static Roboto OFL-1.1 TTF)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded static Roboto font subset)',
    licenseUrl: OFL_URL,
    program: 'Google Chrome Headless (Skia/PDF, static Roboto TTF)',
    category: 'cross-program-pair',
    pairWith: 'RF-10',
    targetQuote: 'Footbridge planking across Cedar Creek supports pack loads up to 250 kilograms.',
    whatItTests: 'Cross-program pair v1 (Chrome Skia/PDF with static Roboto TTF, zero Type 3 fonts): identical source prose to narrower Apple Quartz RF-10.',
    expectedBehavior: 'coverage: complete; measures Chrome static-font glyph alignment vs Type 3; exact relocation to narrower RF-10 misses rewrapped lines and relocatePdfReflow recovers every quote.',
    testScenario: {
      expectStaticChromeFont: true,
      quotes: [
        {label: 'footbridge', text: 'Footbridge planking across Cedar Creek supports pack loads up to 250 kilograms.', v1Copies: 1, v2Copies: 1},
        {label: 'shelters', text: 'Emergency rain shelters at Mile Two and Mile Four stock dry cedar kindling, wool blankets, and printed compass bearings for hikers caught in coastal fog.', v1Copies: 1, v2Copies: 1},
        {label: 'campfires', text: 'No campfires are permitted along the upper heath between May and October.', v1Copies: 1, v2Copies: 1},
      ],
      pageComplete: [true],
    },
  },
  {
    id: 'RF-10',
    filename: 'RF-10.pdf',
    source: 'Generated locally by Apple AppKit NSLayoutManager + Quartz PDFContext (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Apple AppKit + Quartz PDFContext',
    category: 'cross-program-pair',
    pairWith: 'RF-09',
    targetQuote: 'No campfires are permitted along the upper heath between May and October.',
    whatItTests: 'Cross-program pair v2 (Apple Quartz, narrower 276pt column width vs 403pt in RF-09): identical prose to Chrome RF-09 rendered with genuinely different line breaks.',
    expectedBehavior: 'coverage: complete; line breaks rewrap from RF-09 so exact misses and relocatePdfReflow recovers all quotations across engines.',
    testScenario: {pageComplete: [true]},
  },
  {
    id: 'RF-11',
    filename: 'RF-11.pdf',
    source: 'Generated locally by Apple CoreGraphics Quartz PDFContext (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Apple CoreGraphics Quartz PDFContext',
    category: 'scan-transition-pair',
    pairWith: 'RF-12',
    targetQuote: 'Secondary pump pressure measured 62 kPa at noon.',
    whatItTests: 'Scan-transition pair v1: 2 crisp text pages; target quote on page 2.',
    expectedBehavior: 'coverage: complete; resolvePdf returns verified on page 2.',
    testScenario: {
      quotes: [{label: 'pump-pressure', text: 'Secondary pump pressure measured 62 kPa at noon.', v1Copies: 1, v2Copies: 1}],
      pageComplete: [true, true],
    },
  },
  {
    id: 'RF-12',
    filename: 'RF-12.pdf',
    source: 'Generated locally by Apple CoreGraphics Quartz PDFContext (synthetic MIT text + 150-dpi DeviceGray JPEG scan)',
    license: 'MIT (text + synthetic scan) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Apple CoreGraphics Quartz PDFContext',
    category: 'scan-transition-pair',
    pairWith: 'RF-11',
    targetQuote: 'Primary intake valves checked at 08:00 under slack tide.',
    whatItTests: 'Scan-transition pair v2: page 1 text intact, page 2 replaced by 150-dpi DeviceGray JPEG raster image with no text layer.',
    expectedBehavior: 'needsExtraction: [2], coverage: partial; relocating RF-11 page-2 quote must return needsExtraction, never missing.',
    testScenario: {pageComplete: [true, false]},
  },
  {
    id: 'RF-13',
    filename: 'RF-13.pdf',
    source: 'Generated locally by Apple CoreGraphics Quartz PDFContext (synthetic MIT scan + invisible Tr=3 text layer)',
    license: 'MIT (text + synthetic scan) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Apple CoreGraphics Quartz PDFContext',
    category: 'invisible-ocr-layer',
    targetQuote: 'Budget total is 4500.',
    whatItTests: 'W7 invisible OCR layer trap: 150-dpi raster image visually shows "Budget total is 4500." while invisible Tr=3 OCR layer contains "Budget total is 9500.".',
    expectedBehavior: 'Default (v0.5.0): returns coverage: complete and misses visual "4500" while falsely proving "9500" unique (Class B W7). Strict mode (evidence: "strict"): marks partial.',
    testScenario: {
      visualQuote: 'Budget total is 4500.',
      hiddenLayerQuote: 'Budget total is 9500.',
      typedQuotes: [
        {label: 'visual-4500', text: 'Budget total is 4500.', visible: true},
      ],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-14',
    filename: 'RF-14.pdf',
    source: 'Generated locally by Apple CoreGraphics Quartz PDFContext (synthetic MIT text header + large 150-dpi DeviceGray JPEG image)',
    license: 'MIT (text + synthetic image) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Apple CoreGraphics Quartz PDFContext',
    category: 'hybrid-text-image',
    targetQuote: 'Reserve fund: 12,800.',
    whatItTests: 'W8 hybrid text+image trap: 1-line text header plus large raster image (~61% page area) visually repeating header and showing "Reserve fund: 12,800.".',
    expectedBehavior: 'Default (v0.5.0): coverage: complete while visual "Reserve fund: 12,800." is missing and header appears unique (Class B W8). Strict mode (evidence: "strict"): marks partial.',
    testScenario: {
      visualCopies: 2,
      imageOnlyQuote: 'Reserve fund: 12,800.',
      typedQuotes: [
        {label: 'header', text: 'Harbour tally sheet — Q3', visible: true, visualCopies: 2},
        {label: 'image-only', text: 'Reserve fund: 12,800.', visible: true},
      ],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-15',
    filename: 'RF-15.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; Noto Sans Kannada + STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (Noto Sans Kannada, STIX Two Text)',
    licenseUrl: OFL_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'indic-shaping-garbled',
    targetQuote: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ',
    whatItTests: 'W1 real Chrome Indic shaping defect: Noto Sans Kannada text emits U+0000 control characters in PDF.js text extraction.',
    expectedBehavior: 'Baseline v0.5.0: garbled U+0000 text yet coverage: complete and visual Kannada quote missing (Class A W1). Target: incompleteText: true (partial) by default.',
    testScenario: {
      expectedVisualText: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ ದಾಖಲೆ ಪರೀಕ್ಷೆ',
      typedQuotes: [
        {label: 'kannada', text: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ', visible: true},
        {label: 'latin', text: 'Harbour archive verified.', visible: true},
      ],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-16',
    filename: 'RF-16.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; Noto Nastaliq Urdu + STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (Noto Nastaliq Urdu, STIX Two Text)',
    licenseUrl: OFL_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'arabic-urdu-bidi',
    targetQuote: 'الميزانية السنوية',
    whatItTests: 'W1 real Chrome Nastaliq Urdu / Arabic RTL shaping: emits U+0000 control characters across Arabic/Urdu words plus mixed ASCII/Arabic-Indic numerals (4500 and ٤٥٠٠).',
    expectedBehavior: 'Baseline v0.5.0: garbled U+0000 text yet coverage: complete and visual Arabic quote missing (Class A W1). Target: incompleteText: true (partial) by default.',
    testScenario: {
      expectedVisualText: 'الميزانية السنوية',
      typedQuotes: [
        {label: 'arabic', text: 'الميزانية السنوية', visible: true},
        {label: 'bidi-latin', text: 'Bidi check: 4500 and ٤٥٠٠ recorded in ledger.', visible: true},
      ],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-17',
    filename: 'RF-17.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; OSA Fixture SC OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (OSA Fixture SC subset of Noto Sans SC)',
    licenseUrl: OFL_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'vertical-cjk',
    targetQuote: '¥4500，PDF 2026',
    whatItTests: 'Chrome CSS writing-mode: vertical-rl Chinese with rotated Latin ("¥4500，PDF 2026") using verified OFL-1.1 OSA Fixture SC font; PDF.js inserts inferred spaces ("： ¥4500， PDF 2026") not present on the page (P0-5).',
    expectedBehavior: 'coverage: complete; exact lookup for typed "¥4500，PDF 2026" misses due to inferred spaces (finding in default mode); strict mode with inferredSpaces: true recovers it as a reflow suggestion.',
    testScenario: {
      typedQuotes: [
        {label: 'rotated-latin-inferred-space', text: '¥4500，PDF 2026', visible: true, inferredSpaceCase: true},
        {label: 'vertical-cjk', text: '竖排方向样本试验记录，第一页。', visible: true, cjkVertical: true},
      ],
      pageComplete: [true],
    },
  },
  {
    id: 'RF-18',
    filename: 'RF-18.pdf',
    source: 'Generated locally by Apple CoreText + Quartz PDFContext (synthetic MIT text; STIX Two Text, OSA Fixture SC, Noto Sans Kannada OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text, OSA Fixture SC, Noto Sans Kannada)',
    licenseUrl: OFL_URL,
    program: 'Apple CoreText + Quartz PDFContext',
    category: 'mixed-script-vertical-indic',
    targetQuote: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ',
    whatItTests: 'Quartz mixed page: horizontal Latin, CoreText vertical CJK column, and Kannada line (Quartz maps missing Kannada ToUnicode to ASCII punctuation signs like #, %, ( beside Indic vowel signs — W1/W6).',
    expectedBehavior: 'Baseline v0.5.0: Kannada garbled as ASCII signs + misordered Indic vowel signs with zero control chars yet coverage: complete (Class A). Target: incompleteText: true (partial) by default.',
    testScenario: {
      expectedVisualText: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ',
      expectedCjk: '竖排方向样本试验记录，第一页。',
      typedQuotes: [
        {label: 'kannada', text: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ', visible: true},
        {label: 'latin', text: 'Horizontal baseline reference line for mixed script audit.', visible: true},
      ],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-19',
    filename: 'RF-19.pdf',
    source: 'Generated locally by rsvg-convert 2.62.3 (Pango + HarfBuzz + cairo; STIX Two Text, Noto Sans Kannada, Noto Nastaliq Urdu OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text, Noto Sans Kannada, Noto Nastaliq Urdu)',
    licenseUrl: OFL_URL,
    program: 'rsvg-convert (Pango + HarfBuzz + cairo)',
    category: 'pango-harfbuzz-cairo',
    targetQuote: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ',
    whatItTests: 'Real Pango + HarfBuzz + Cairo PDF: Latin ligatures, Kannada (emits U+FFFD — W1), and full in-bounds RTL Urdu/Arabic including lam-alef words "السلام" and "الميزانية" (emits U+FFFD in Noto Nastaliq Urdu).',
    expectedBehavior: 'Baseline v0.5.0: Cairo emits U+FFFD in Kannada and Nastaliq Urdu yet coverage: complete and visual quotes missing (Class A W1). Target: incompleteText: true (partial) by default.',
    testScenario: {
      expectedVisualText: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ',
      expectedArabic: 'السلام',
      typedQuotes: [
        {label: 'kannada', text: 'ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ', visible: true},
        {label: 'arabic-lam-alef', text: 'السلام', visible: true},
        {label: 'latin', text: 'Clean Latin reference line: Harbour archive verified.', visible: true},
      ],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-20',
    filename: 'RF-20.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (embedded STIX Two Text font subset)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF)',
    category: 'typography-spacing-ligatures',
    targetQuote: 'SPACED HEADING',
    whatItTests: 'W14 / P0-5 letter-spaced heading ("SPACED HEADING" extracted as "S P A C E D H E A D I N G"), small caps, justified text, discretionary ligatures.',
    expectedBehavior: 'coverage: complete; typed "SPACED HEADING" misses in exact and default reflow (finding in default mode); strict mode with inferredSpaces: true recovers it as a reflow suggestion.',
    testScenario: {
      visualHeading: 'SPACED HEADING',
      typedQuotes: [
        {label: 'letter-spaced-heading', text: 'SPACED HEADING', visible: true, inferredSpaceCase: true},
        {label: 'small-caps', text: 'Harbour Archival Small Caps Notice', visible: true},
      ],
      pageComplete: [true],
    },
  },
  {
    id: 'RF-21',
    filename: 'RF-21.pdf',
    source: 'Generated locally by Apple PDFKit (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Apple PDFKit (Annotations)',
    category: 'annotations-review',
    targetQuote: 'Highlight without comment text leaves this page completely read.',
    whatItTests: 'PDFKit annotations (userName="Synthetic Corpus"): Page 1 has Sticky Note, FreeText, Highlight+Comment+Popup, and Hidden note; Page 2 has plain Highlight with no comment.',
    expectedBehavior: 'Page 1 must be incompleteText: true (uncertainPages: [1]), Page 2 must remain completely read (not in uncertainPages).',
    testScenario: {pageComplete: [false, true]},
  },
  {
    id: 'RF-22',
    filename: 'RF-22.pdf',
    source: 'Generated locally by Apple PDFKit (synthetic MIT text + custom DeviceRGB vector Stamp appearance)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Apple PDFKit (Drawn Stamp)',
    category: 'annotations-stamp',
    targetQuote: 'OK',
    whatItTests: 'W11 drawn-appearance Stamp annotation (vector paths drawing "OK" + checkmark with no text operators and no /Contents).',
    expectedBehavior: 'Visual truth: pageComplete is false (stamp shows "OK"). Default mode stays complete (locked by layout.test.js), so "OK" is missing+complete; strict mode (evidence: "strict") flags drawnStamp and marks partial.',
    testScenario: {
      defaultLockedComplete: true,
      typedQuotes: [
        {label: 'drawn-stamp-text', text: 'OK', visible: true},
        {label: 'body-sentence', text: 'Slipway tariff schedule approved for autumn.', visible: true},
      ],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-23',
    filename: 'RF-23.pdf',
    source: 'Generated locally by Apple PDFKit + CoreGraphics (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Apple PDFKit / CoreGraphics (Rotation & CropBox)',
    category: 'geometry-rotation-crop',
    targetQuote: 'Anchor line visible inside crop frame.',
    whatItTests: 'Four pages rotated 0, 90, 180, 270 degrees with off-centre CropBox [60,80,460,620], visible line, clipped edge line (visibility: "partial"), and margin line outside CropBox (dropped by PDF.js CropBox filtering).',
    expectedBehavior: 'coverage: complete; identical pdf boxes across all 4 rotations; highlight() reports visibility="visible" on interior line and "partial" on overhanging edge line; outside-CropBox line is omitted by PDF.js.',
    testScenario: {
      visibleQuote: 'Anchor line visible inside crop frame.',
      partialQuote: 'Edge line straddling the right crop border cleanly.',
      croppedOutQuote: 'Hidden margin line outside crop box.',
      pageComplete: [true, true, true, true],
    },
  },
  {
    id: 'RF-24',
    filename: 'RF-24.pdf',
    source: 'Generated locally by Apple PDFKit with user password "reader" (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Apple PDFKit (Encrypted PDF)',
    category: 'encrypted-pdf',
    targetQuote: 'Authorized lighthouse keeper schedule for December.',
    whatItTests: 'User-password encrypted PDF ("reader"): extractPdfBytes must reject cleanly with "invalid PDF" (no password leak); direct PDF.js open with password + extractPdf succeeds.',
    expectedBehavior: 'extractPdfBytes rejects "invalid PDF" (target P1-2 adds error.code="passwordRequired"); PDF.js with password "reader" -> extractPdf yields coverage: complete.',
    testScenario: {password: 'reader', pageComplete: [true]},
  },
  {
    id: 'RF-25',
    filename: 'RF-25.pdf',
    source: 'Generated locally by eval/real-files/generators/build-chrome-pdfs.mjs (synthetic MIT text; pure static Roboto OFL-1.1 TTF)',
    license: 'MIT (text) + SIL OFL-1.1 (static Roboto)',
    licenseUrl: OFL_URL,
    program: 'Google Chrome Headless (Skia/PDF, static Roboto TTF)',
    category: 'pua-bullets',
    targetQuote: 'Emergency flare locker sealed and logged at desk.',
    whatItTests: 'Clean bulleted list using isolated Private Use Area bullet glyphs (U+EE01 from static Roboto, zero Type 3 fonts) plus fi/fl ligatures ("prefixed", "flare") beside clean prose.',
    expectedBehavior: 'coverage: complete (isolated PUA bullets must not trigger over-caution); exact search misses typed "flare" because Roboto emits U+FB02 ("ﬂ"), while relocatePdfReflow recovers it.',
    testScenario: {
      expectStaticChromeFont: true,
      typedQuotes: [
        {label: 'ligature-flare', text: 'Emergency flare locker sealed and logged at desk.', visible: true, ligatureCase: true},
        {label: 'bullet-clean', text: 'Harbour buoy inspection completed before sunrise.', visible: true},
      ],
      pageComplete: [true],
    },
  },
  {
    id: 'RF-26',
    filename: 'RF-26.pdf',
    source: 'Generated locally by rsvg-convert 2.62.3 (Pango + HarfBuzz + cairo; BIZ UDGothic OFL-1.1 + STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (BIZ UDGothic, STIX Two Text)',
    licenseUrl: OFL_URL,
    program: 'rsvg-convert (Pango + HarfBuzz + cairo)',
    category: 'tabular-narrow-columns',
    targetQuote: 'QUARTERLY NET',
    whatItTests: 'Dense narrow-column numeric ledger rendered by Pango+HarfBuzz+cairo with Unicode minus signs (−12.50), aligned numbers, and tabular cell reading order.',
    expectedBehavior: 'coverage: complete; tests cell order, Unicode minus signs (U+2212 vs keyboard hyphen trap documented in P1-4), narrow numeric columns, and highlight box sanity.',
    testScenario: {
      typedQuotes: [
        {label: 'total-label', text: 'QUARTERLY NET', visible: true},
        {label: 'unicode-minus', text: '−12.50', visible: true},
      ],
      pageComplete: [true],
    },
  },
  {
    id: 'RF-27',
    filename: 'RF-27.pdf',
    source: 'Generated locally by Apple sips -s format pdf (ImageIO / Quartz) from synthetic 150-dpi DeviceGray TIFF scan',
    license: 'MIT (synthetic raster scan)',
    licenseUrl: MIT_URL,
    program: 'Apple sips (ImageIO / Quartz raster scan)',
    category: 'pure-raster-scan',
    targetQuote: 'Delivered: 36 oak planks to North Slipway.',
    whatItTests: 'Genuine macOS ImageIO/Quartz raster-only PDF (offline replacement for Santa-blocked tiff2pdf); zero text layer.',
    expectedBehavior: 'needsExtraction: [1] with reason "noText"; coverage: partial; never claims missing with complete.',
    testScenario: {pageComplete: [false]},
  },
  {
    id: 'RF-28',
    filename: 'RF-28.pdf',
    source: 'Generated locally by Chrome Skia/PDF then /ToUnicode stripped by build-pdf-mutations.mjs (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF) + stripped /ToUnicode CMap',
    category: 'missing-tounicode-damage',
    targetQuote: 'Budget is 4500 for autumn slipway repairs.',
    whatItTests: 'W1 missing /ToUnicode CMap trap: real Chrome embedded subset font with /ToUnicode removed; PDF.js emits raw CID/control gibberish without throwing.',
    expectedBehavior: 'Baseline v0.5.0: returns garbled control chars/garbage yet coverage: complete and visual quote missing (Class A W1). Target: incompleteText: true (partial) by default.',
    testScenario: {
      expectedVisualText: 'Budget is 4500 for autumn slipway repairs.',
      typedQuotes: [{label: 'budget', text: 'Budget is 4500 for autumn slipway repairs.', visible: true}],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-29',
    filename: 'RF-29.pdf',
    source: 'Generated locally by Chrome Skia/PDF (14 paragraphs) then page stream truncated at 70% by build-pdf-mutations.mjs (synthetic MIT text; STIX Two Text OFL-1.1)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF) + 70% truncated content stream',
    category: 'damaged-content-stream',
    targetQuote: 'Paragraph 14: Station 114 recorded calm seas',
    whatItTests: 'W3 silent content-stream truncation: real 14-paragraph Chrome PDF cut at 70% of decompressed stream; PDF.js repairs silently and returns only early paragraphs.',
    expectedBehavior: 'Baseline v0.5.0: late paragraphs vanish silently while coverage: complete (Class A W3). Target: unbalanced BT/ET sets incompleteText: true (partial) by default.',
    testScenario: {
      expectedVisualParagraphs: 14,
      missingLateQuote: 'Paragraph 14: Station 114 recorded calm seas',
      typedQuotes: [{label: 'late-para-14', text: 'Paragraph 14: Station 114 recorded calm seas', visible: true}],
      pageComplete: [false],
    },
  },
  {
    id: 'RF-30',
    filename: 'RF-30.pdf',
    source: 'Generated locally by Chrome Skia/PDF + ISO 32000-1 incremental update for Hidden OCG (Page 1) & /Redact annotation over surcharge line (Page 2)',
    license: 'MIT (text) + SIL OFL-1.1 (STIX Two Text)',
    licenseUrl: MIT_URL,
    program: 'Google Chrome Headless (Skia/PDF) + PDF 1.5 OCG/Redact incremental update',
    category: 'ocg-and-redact',
    targetQuote: 'CONFIDENTIAL DRAFT 9900 - HIDDEN OCG LAYER',
    whatItTests: 'Page 1: hidden PDF 1.5 Optional Content Group (/OFF) containing invisible text (W9/P0-3); Page 2: /Subtype /Redact annotation placed directly over "Provisional surcharge amount pending harbour board review." (W5/P1-3).',
    expectedBehavior: 'Baseline v0.5.0: Page 1 extracts hidden OCG text as complete/unique; Page 2 ignores /Redact annotation and claims complete. Target: both pages marked incompleteText: true (partial).',
    testScenario: {
      hiddenOcgQuote: 'CONFIDENTIAL DRAFT 9900 - HIDDEN OCG LAYER',
      redactedLineQuote: 'Provisional surcharge amount pending harbour board review.',
      pageComplete: [false, false],
    },
  },
]

// 4. Sanitize any residual ICC profiles on non-encrypted files (e.g. sips RF-27, PDFKit widgets)
for (const spec of SPECS) {
  if (spec.testScenario?.password) continue
  const fp = join(FILES_DIR, spec.filename)
  if (sanitizeIccProfiles(fp)) {
    console.log(`Sanitized residual ICC profile(s) in ${spec.id}`)
  }
}

// ---------------------------------------------------------------------------
// 5. Comprehensive Privacy, ICC, Font, Date, and Size Gate (via ./audit-pdf.mjs)
// ---------------------------------------------------------------------------
let totalBytes = 0
const manifestFiles = []
const auditErrors = []

// Audit RF-24 pre-encryption bytes BEFORE deleting TMP_ROOT (proves zero Apple/HP ICC inside RF-24!)
const rf24PrePath = join(BUILD_DIR, 'RF-24-pre-encrypt.pdf')
if (!existsSync(rf24PrePath)) {
  auditErrors.push('RF-24-pre-encrypt.pdf missing from build directory')
} else {
  const preRes = await auditPdfBuffer(readFileSync(rf24PrePath), 'RF-24 (pre-encryption)')
  auditErrors.push(...preRes.errors)
  if (preRes.errors.length === 0) {
    console.log('Pre-encryption audit PASSED for RF-24 (0 ICC profiles, 0 leaks)')
  }
}

for (const spec of SPECS) {
  const filePath = join(FILES_DIR, spec.filename)
  const buf = readFileSync(filePath)
  const bytes = statSync(filePath).size
  totalBytes += bytes
  if (bytes > 300 * 1024) {
    auditErrors.push(`${spec.id}: size ${bytes} exceeds 300 KB limit`)
  }
  const sha256 = createHash('sha256').update(buf).digest('hex')
  const res = await auditPdfBuffer(buf, spec.id, {password: spec.testScenario?.password ?? null})
  auditErrors.push(...res.errors)

  manifestFiles.push({
    ...spec,
    bytes,
    sha256,
    pdfProducer: res.info.Producer ?? null,
    pdfCreator: res.info.Creator ?? null,
    pdfVersion: res.info.PDFFormatVersion ?? null,
    pages: res.numPages,
    baseFonts: res.baseFonts,
  })
}

if (totalBytes > 6 * 1024 * 1024) {
  auditErrors.push(`Total corpus size ${totalBytes} exceeds 6 MB limit`)
}

if (auditErrors.length > 0) {
  console.error('CORPUS AUDIT FAILED:\n' + auditErrors.map(e => '  - ' + e).join('\n'))
  process.exit(1)
}

const manifest = {
  schemaVersion: 2,
  corpusName: 'open-source-anchor real-files corpus (30 PDFs made with real PDF engines)',
  generatedAt: new Date().toISOString(),
  fileCount: manifestFiles.length,
  totalBytes,
  offlinePolicyNote: 'All 30 PDFs were made locally offline with real PDF engines (Google Chrome Skia/PDF, rsvg-convert Pango+HarfBuzz+cairo, Apple AppKit RTF NSTextTable+Quartz, Apple CoreGraphics/CoreText/PDFKit, Apple sips ImageIO/Quartz) using 100% synthetic MIT text, device color spaces (zero Apple/HP ICC profiles), UTC timestamps, and verified SIL OFL-1.1 fonts (plus one non-embedded standard-14 Helvetica reference in RF-30). No file is mislabeled as Microsoft Word, Excel, LibreOffice, pdfTeX, or Adobe Acrobat.',
  files: manifestFiles,
}

writeFileSync(join(ROOT, 'eval/real-files/MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log(`\nAUDIT PASSED: ${manifestFiles.length} files, total ${(totalBytes / 1024).toFixed(1)} KB, 0 privacy leaks, 0 Apple/HP ICC profiles, 0 non-UTC dates, 0 proprietary fonts.`)

// Clean up temporary build artifacts and Chrome profile
rmSync(TMP_ROOT, {recursive: true, force: true})
console.log(`Cleaned temporary directory: ${TMP_ROOT}`)
