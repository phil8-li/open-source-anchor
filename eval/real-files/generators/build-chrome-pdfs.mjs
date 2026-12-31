// Generates Google Chrome Headless (Skia/PDF) corpus files:
//   RF-01..RF-04, RF-09 (pure static Roboto), RF-15..RF-17, RF-20, RF-25 (pure static Roboto),
//   plus base PDFs for RF-28 (stripped ToUnicode), RF-29 (truncated content stream), RF-30 (OCG + Redact).
// All prose is synthetic (MIT) and all embedded fonts are verified SIL OFL 1.1.
import {execFileSync} from 'node:child_process'
import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {cjkFont} from '../../../fixtures/cjk-font.js'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const OUT_DIR = join(ROOT, 'eval/real-files/files')
const TMP_ROOT = process.env.OSA_TMP_DIR || join(ROOT, '../tmp-v2')
const HTML_DIR = join(TMP_ROOT, 'chrome-html')
const PROF_DIR = join(TMP_ROOT, 'chrome-prof')
const CRASH_DIR = join(TMP_ROOT, 'chrome-crashpad')
const BUILD_DIR = join(TMP_ROOT, 'build')

mkdirSync(OUT_DIR, {recursive: true})
mkdirSync(HTML_DIR, {recursive: true})
mkdirSync(PROF_DIR, {recursive: true})
mkdirSync(CRASH_DIR, {recursive: true})
mkdirSync(BUILD_DIR, {recursive: true})

const cjkTtfBase64 = inflateSync(Buffer.from(cjkFont.deflated.replace(/\s+/g, ''), 'base64')).toString('base64')

function renderHtmlToPdf(name, html, outPath) {
  const htmlPath = join(HTML_DIR, `${name}.html`)
  writeFileSync(htmlPath, html, 'utf8')
  const url = 'file://' + encodeURI(htmlPath)
  execFileSync(CHROME, [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--no-pdf-header-footer',
    `--user-data-dir=${PROF_DIR}`,
    `--print-to-pdf=${outPath}`,
    url,
  ], {
    env: {...process.env, TZ: 'UTC', BREAKPAD_DUMP_LOCATION: CRASH_DIR},
    stdio: ['ignore', 'ignore', 'pipe'],
  })
}

const baseStyle = `
  body { font-family: 'STIX Two Text', serif; color: #111; line-height: 1.45; margin: 0; }
  h1, h2 { font-weight: 700; margin: 0 0 8px 0; }
  p { margin: 0 0 10px 0; }
  table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 0.92em; }
  th, td { border: 1px solid #444; padding: 4px 6px; text-align: left; }
`

// RF-01: Fresh-reader v1 (Harbour Library Annual Note, 2 pages, 6x8 in, 14px)
// Contains quotes A, B, C, D, E per Advisor Blueprint §5.2, plus F for W13 wrapped-duplicate check.
const rf01Html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Harbour Library Annual Note v1</title><style>
  @page { size: 6in 8in; margin: 0.65in; }
  ${baseStyle}
  body { font-size: 14px; }
  .break { page-break-before: always; }
</style></head><body>
  <h1>Harbour Library Annual Note</h1>
  <p>Revision 1 — Autumn Maintenance Bulletin</p>
  <p>North jetty lantern oil held steady at 140 liters.</p>
  <p>The reading room committee approved the autumn timber repair schedule after reviewing the pier survey. Carpenters will inspect every plank along the western slipway before the first frost arrives and replace weathered bolts with marine bronze fasteners.</p>
  <p>Winter hours begin on November 2.</p>
  <p>The workshop budget is 4,500. This allocation covers replacement panes for the skylight, linseed varnish for the oak tables, and spare wick trimmers for the entry alcove.</p>
  <p>Dry dock moorings remain open until dusk. All dinghies stored near the boathouse shed must display current tally tags issued at the desk.</p>
  <div class="break"></div>
  <h2>Archival Shelving and Storm Shutters</h2>
  <p>Upper mezzanine humidity held steady at forty percent.</p>
  <p>Storm shutters on the eastern gable were greased and tested under gale conditions. Every latch engaged cleanly on the first pull without binding.</p>
  <p>Volunteers cataloged three hundred twenty tide pamphlets and reboxed loose harbour maps in acid-free folders for spring consultation.</p>
</body></html>`

// RF-02: Fresh-reader v2 (Cover page added, narrower 5.5x8 in, 16px)
// Quote A: single line on page 2.
// Quote B: breaks across different lines on page 2 (verbatim text, tests W12 reflow).
// Quote C: appears TWICE on single lines (page 2 & page 3 -> exact ambiguous).
// Quote D: 4,500 changed to 4,900.
// Quote F: appears once on one line (page 3) and once wrapped across lines (page 3 -> W13 false uniquenessProven).
const rf02Html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Harbour Library Annual Note v2</title><style>
  @page { size: 5.5in 8in; margin: 0.72in; }
  ${baseStyle}
  body { font-size: 16px; }
  .break { page-break-before: always; }
  .cover { padding-top: 2.2in; text-align: center; }
</style></head><body>
  <div class="cover">
    <h1>Harbour Library Annual Note</h1>
    <p>Revision 2 — Adopted Autumn Schedule</p>
    <p>Issued for public reading room posting</p>
  </div>
  <div class="break"></div>
  <h2>Operations and Timber Repairs</h2>
  <p>North jetty lantern oil held steady at 140 liters.</p>
  <p>Following the October inspection. The reading room committee approved the autumn timber repair schedule after reviewing the pier survey. Carpenters will inspect every plank along the western slipway before the first frost arrives and replace weathered bolts with marine bronze fasteners.</p>
  <p>Winter hours begin on November 2.</p>
  <p>The workshop budget is 4,900. This allocation covers replacement panes for the skylight, linseed varnish for the oak tables, and spare wick trimmers for the entry alcove.</p>
  <div class="break"></div>
  <h2>Archival Shelving and Posted Notices</h2>
  <p>Upper mezzanine humidity held steady at forty percent.</p>
  <p>Winter hours begin on November 2.</p>
  <p>Archival log addendum for visiting crews: Upper mezzanine humidity held steady at forty percent. Late returns may be placed in the brass slot beside the east door.</p>
  <p>Storm shutters on the eastern gable were greased and tested under gale conditions. Every latch engaged cleanly on the first pull without binding.</p>
</body></html>`

// RF-03: Two CSS columns, table, footnote, running head/foot, hyphens:auto, soft hyphens, nbsp, curly quotes
const rf03Html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Coastal Buoy Ledger v1</title><style>
  @page {
    size: 8.5in 11in;
    margin: 0.9in 0.75in 0.9in 0.75in;
    @top-center { content: "COASTAL BUOY LEDGER"; font-family: 'STIX Two Text', serif; font-size: 9pt; color: #444; }
    @bottom-center { content: "Page " counter(page); font-family: 'STIX Two Text', serif; font-size: 9pt; color: #444; }
  }
  ${baseStyle}
  body { font-size: 11pt; }
  .cols { column-count: 2; column-gap: 0.35in; hyphens: auto; text-align: justify; }
  .footnote { border-top: 1px solid #333; margin-top: 14px; padding-top: 6px; font-size: 9pt; }
</style></head><body>
  <h1>Coastal Buoy and Mooring Inspection</h1>
  <div class="cols">
    <p>Channel markers require semi&shy;annual ballast checks whenever winter swells exceed three meters. Each iron counterweight weighs exactly 10&nbsp;kg and hangs from a galvanized shackle rated for heavy surf.</p>
    <p>The harbor master noted, &ldquo;All eastern channel lanterns must pass photometric calibration before fog season begins.&rdquo; Crews recorded drift measurements across four consecutive tides and confirmed chain tension remained within acceptable limits.</p>
    <p>Extra&shy;ordinary maintenance on the outer breakwater involves counter&shy;balanced winches, underwater acoustic beacons, and thermo&shy;graphic lamp housings that resist salt spray throughout December storms.</p>
    <p>Spare anchor blocks sit stacked on Wharf Four for rapid deployment should an unexpected squall dislodge the inner fairway bell buoy during spring ebb tides.</p>
  </div>
  <table>
    <thead><tr><th>Buoy ID</th><th>Station</th><th>Ballast</th><th>Status</th></tr></thead>
    <tbody>
      <tr><td>B-101</td><td>North Shoal</td><td>10&nbsp;kg</td><td>Calibrated</td></tr>
      <tr><td>B-104</td><td>East Channel</td><td>12&nbsp;kg</td><td>Verified</td></tr>
      <tr><td>B-108</td><td>Outer Bell</td><td>15&nbsp;kg</td><td>Scheduled</td></tr>
    </tbody>
  </table>
  <div class="footnote">1. Ballast weights verified on calibrated wharf scales at low water.</div>
</body></html>`

// RF-04: Single column v2 paired with RF-03, paragraph crossing page break over footnote + running header/footer
const rf04Html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Coastal Buoy Ledger v2</title><style>
  @page {
    size: 6.5in 6.2in;
    margin: 0.85in 0.75in 0.95in 0.75in;
    @top-center { content: "COASTAL BUOY LEDGER"; font-family: 'STIX Two Text', serif; font-size: 9pt; color: #444; }
    @bottom-center { content: "Page " counter(page); font-family: 'STIX Two Text', serif; font-size: 9pt; color: #444; }
  }
  ${baseStyle}
  body { font-size: 12pt; }
  .footnote { border-top: 1px solid #333; margin-top: 10px; padding-top: 5px; font-size: 9pt; }
</style></head><body>
  <h1>Coastal Buoy and Mooring Inspection</h1>
  <p>Channel markers require semiannual ballast checks whenever winter swells exceed three meters. Each iron counterweight weighs exactly 10&nbsp;kg and hangs from a galvanized shackle rated for heavy surf.</p>
  <p>Preliminary wharf notes: seasonal crews painted the timber dolphins along the inner basin and replaced worn hemp fenders along the north slipway before beginning buoy inspections.</p>
  <p>The harbor master noted, &ldquo;All eastern channel lanterns must pass photometric calibration before fog season begins.&rdquo; Crews recorded drift measurements across four consecutive tides and confirmed chain tension remained within acceptable limits.</p>
  <p>Extraordinary maintenance on the outer breakwater involves counterbalanced winches, underwater acoustic beacons, and thermographic lamp housings that resist salt spray throughout December storms. Spare anchor blocks sit stacked on Wharf Four for rapid deployment should an unexpected squall dislodge the inner fairway bell buoy during spring ebb tides. Auxiliary tender boats carry spare lenses, stainless cotter pins, waterproof logbooks, and calibrated plumb lines for every offshore station visit.</p>
  <div class="footnote">1. Ballast weights verified on calibrated wharf scales at low water.</div>
  <table>
    <thead><tr><th>Buoy ID</th><th>Station</th><th>Ballast</th><th>Status</th></tr></thead>
    <tbody>
      <tr><td>B-101</td><td>North Shoal</td><td>10&nbsp;kg</td><td>Calibrated</td></tr>
      <tr><td>B-104</td><td>East Channel</td><td>12&nbsp;kg</td><td>Verified</td></tr>
      <tr><td>B-108</td><td>Outer Bell</td><td>15&nbsp;kg</td><td>Scheduled</td></tr>
    </tbody>
  </table>
</body></html>`

// RF-09: Cross-program pair v1 (Chrome side, using STATIC Roboto OFL-1.1 TTF so Chrome emits TrueType CID fonts,
// NOT Type 3 variable fonts; RF-10 renders the identical prose on a narrower Quartz page so every quote rewraps).
const rf09Html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Headland Trail Guide</title><style>
  @page { size: 7.0in 9in; margin: 0.70in; }
  body { font-family: 'Roboto', sans-serif; font-variant-ligatures: none; color: #111; font-size: 11.5pt; line-height: 1.48; margin: 0; }
  h1 { font-family: 'Roboto', sans-serif; font-weight: 700; font-size: 17pt; margin: 0 0 10px 0; }
  p { margin: 0 0 10px 0; }
</style></head><body>
  <h1>Headland Trail Maintenance Guide</h1>
  <p>Ridge markers from Cove Gate to Pine Overlook follow a four-kilometer granite footpath above the tidal flats. Drainage culverts must remain clear of fallen needles after autumn squalls.</p>
  <p>Footbridge planking across Cedar Creek supports pack loads up to 250 kilograms. Trail stewards inspect handrail posts every April and tighten galvanized carriage bolts where timber shrinks.</p>
  <p>Emergency rain shelters at Mile Two and Mile Four stock dry cedar kindling, wool blankets, and printed compass bearings for hikers caught in coastal fog.</p>
  <p>No campfires are permitted along the upper heath between May and October.</p>
</body></html>`

// RF-15: Chrome + Noto Sans Kannada (OFL 1.1) + STIX Two Text -> W1 garbled U+0000 in Chrome
const rf15Html = `<!doctype html><html lang="kn"><head><meta charset="utf-8"><title>Kannada Archive Sample</title><style>
  @page { size: 6in 5in; margin: 0.6in; }
  body { margin: 0; color: #111; line-height: 1.6; }
  .kn { font-family: 'Noto Sans Kannada', sans-serif; font-size: 18pt; margin-bottom: 16px; }
  .la { font-family: 'STIX Two Text', serif; font-size: 13pt; }
</style></head><body>
  <p class="kn">ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ ದಾಖಲೆ ಪರೀಕ್ಷೆ ಮತ್ತು ಬಂದರು ಲೆಕ್ಕಪತ್ರ.</p>
  <p class="kn">ಪುಸ್ತಕಾಲಯದ ವಾರ್ಷಿಕ ವರದಿ 4500 ರೂಪಾಯಿ ಬಜೆಟ್.</p>
  <p class="la">Harbour archive verified.</p>
</body></html>`

// RF-16: Chrome + Noto Nastaliq Urdu (OFL 1.1) + STIX Two Text -> W1 RTL shaping U+0000 + mixed bidi digits
const rf16Html = `<!doctype html><html lang="ur"><head><meta charset="utf-8"><title>Urdu Arabic Bidi Sample</title><style>
  @page { size: 6in 5in; margin: 0.6in; }
  body { margin: 0; color: #111; line-height: 2.1; }
  .ur { font-family: 'Noto Nastaliq Urdu', serif; font-size: 16pt; direction: rtl; unicode-bidi: embed; margin-bottom: 14px; }
  .la { font-family: 'STIX Two Text', serif; font-size: 13pt; direction: ltr; }
</style></head><body>
  <p class="ur">السلام علیکم — الميزانية السنوية للمكتبة البحرية 4500 و ٤٥٠٠.</p>
  <p class="ur">تقرير الإصدار الثاني حول جدول الصيانة والسلامة العامة.</p>
  <p class="la">Bidi check: 4500 and ٤٥٠٠ recorded in ledger.</p>
</body></html>`

// RF-17: Chrome + OSA Fixture SC (OFL 1.1) vertical Chinese writing-mode: vertical-rl with rotated Latin
const rf17Html = `<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8"><title>Vertical CJK Sample</title><style>
  @font-face {
    font-family: 'OSA Fixture SC';
    src: url("data:font/ttf;base64,${cjkTtfBase64}") format("truetype");
    font-weight: normal;
    font-style: normal;
  }
  @page { size: 6in 6in; margin: 0.6in; }
  body { font-family: 'OSA Fixture SC', sans-serif; font-size: 16pt; line-height: 1.8; color: #111; margin: 0; }
  .vert { writing-mode: vertical-rl; height: 4.5in; width: 4.5in; }
</style></head><body>
  <div class="vert">
    <p>竖排方向样本试验记录，第一页。</p>
    <p>定心离心试验：缓冲液保持稳定，复检合计。</p>
    <p>项目金额计录：¥4500，PDF 2026 日期：2026-10-15。</p>
  </div>
</body></html>`

// RF-20: Chrome typography traps (W14 letter-spaced heading, small caps, justified text, discretionary ligatures)
const rf20Html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Typography Stress Sample</title><style>
  @page { size: 6.5in 8in; margin: 0.7in; }
  ${baseStyle}
  body { font-size: 12pt; }
  .spaced { letter-spacing: 0.25em; font-size: 15pt; font-weight: 700; margin-bottom: 14px; }
  .sc { font-variant: small-caps; font-size: 13pt; margin-bottom: 12px; }
  .just { text-align: justify; font-variant-ligatures: common-ligatures discretionary-ligatures; font-feature-settings: "liga" 1, "dlig" 1; }
</style></head><body>
  <div class="spaced">SPACED HEADING</div>
  <div class="sc">Harbour Archival Small Caps Notice</div>
  <p class="just">An efficient office workflow relies on crisp baffle plates, offline ledgers, and verified tide tables. Different watch officers affix brass tags whenever winter storms shift mooring chains across the inner basin.</p>
  <p class="just">Every timber beam along the northern pier is inspected after gale warnings. Soundings recorded at slack water confirm sufficient clearance for coastal freighters entering before sunset.</p>
</body></html>`

// RF-25: Chrome + pure STATIC Roboto (OFL 1.1) PUA bullet characters (U+EE01) + fi/fl ligatures beside clean prose
const rf25Html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bullet List PUA Sample</title><style>
  @page { size: 6.5in 7in; margin: 0.7in; }
  body { font-family: 'Roboto', sans-serif; font-size: 11.5pt; line-height: 1.5; color: #111; margin: 0; }
  h1 { font-family: 'Roboto', sans-serif; font-weight: 700; font-size: 16pt; margin: 0 0 12px 0; }
  .item { margin: 0 0 8px 12px; }
  .bullet { font-family: 'Roboto', sans-serif; margin-right: 6px; }
</style></head><body>
  <h1>Wharf Inspection Checklist</h1>
  <p>Standard checklist items prefixed by Private Use Area bullet glyphs from Roboto (OFL 1.1):</p>
  <p class="item"><span class="bullet">&#xEE01;</span>Harbour buoy inspection completed before sunrise.</p>
  <p class="item"><span class="bullet">&#xEE01;</span>Slipway winch brake pads measured at 14 millimeters.</p>
  <p class="item"><span class="bullet">&#xEE01;</span>Emergency flare locker sealed and logged at desk.</p>
  <p>Clean prose paragraph without bullets: The workshop budget is 4,500 for autumn maintenance.</p>
</body></html>`

// Base for RF-28: Clean Chrome PDF whose /ToUnicode CMap will be stripped by build-pdf-mutations.mjs
const rf28BaseHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Missing ToUnicode Base</title><style>
  @page { size: 6in 5in; margin: 0.65in; }
  ${baseStyle}
  body { font-size: 13pt; }
</style></head><body>
  <h1>Harbour Fiscal Summary</h1>
  <p>Budget is 4500 for autumn slipway repairs.</p>
  <p>Second copy on same page: Budget is 4500 for autumn slipway repairs.</p>
  <p>Harbour archive verified on October 15.</p>
</body></html>`

// Base for RF-29: 14-paragraph Chrome PDF whose page content stream will be truncated at 70% (W3)
const paragraphs = Array.from({length: 14}, (_, i) =>
  `<p>Paragraph ${i + 1}: Station ${101 + i} recorded calm seas, barometric pressure ${1008 + i} hPa, and clear visibility across the outer channel marker.</p>`
).join('\n  ')
const rf29BaseHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Station Log Stream Damage Base</title><style>
  @page { size: 8.5in 11in; margin: 0.6in; }
  ${baseStyle}
  body { font-size: 10.5pt; line-height: 1.35; }
  p { margin: 0 0 6px 0; }
</style></head><body>
  <h1>Daily Station Weather Log</h1>
  ${paragraphs}
</body></html>`

// Base for RF-30: 2-page Chrome PDF augmented with Hidden OCG layer (Page 1, W9) and /Redact annotation (Page 2, W5)
const rf30BaseHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OCG and Redact Base</title><style>
  @page { size: 7.5in 6in; margin: 0.65in; }
  ${baseStyle}
  body { font-size: 12.5pt; }
  .break { page-break-before: always; }
  .fn { border-top: 1px solid #444; margin-top: 24px; padding-top: 6px; font-size: 10pt; color: #333; }
</style></head><body>
  <h1>Page 1 — Optional Content Group (Hidden Layer) Case</h1>
  <p>Visible harbour mooring schedule approved for autumn service.</p>
  <p>Mathematical offset measured at &minus;42.5 mm along outer piling.</p>
  <p>An efficient offline baffle check confirmed zero seepage.</p>
  <div class="break"></div>
  <h1>Page 2 — Redact Annotation Overlay Case</h1>
  <p>Public summary of berth lease terms for winter storage.</p>
  <p style="margin-top: 64px;">Provisional surcharge amount pending harbour board review.</p>
  <div class="fn">1. Footnote: Lease renewals take effect on the first Monday of November.</div>
</body></html>`

const jobs = [
  ['RF-01', rf01Html, join(OUT_DIR, 'RF-01.pdf')],
  ['RF-02', rf02Html, join(OUT_DIR, 'RF-02.pdf')],
  ['RF-03', rf03Html, join(OUT_DIR, 'RF-03.pdf')],
  ['RF-04', rf04Html, join(OUT_DIR, 'RF-04.pdf')],
  ['RF-09', rf09Html, join(OUT_DIR, 'RF-09.pdf')],
  ['RF-15', rf15Html, join(OUT_DIR, 'RF-15.pdf')],
  ['RF-16', rf16Html, join(OUT_DIR, 'RF-16.pdf')],
  ['RF-17', rf17Html, join(OUT_DIR, 'RF-17.pdf')],
  ['RF-20', rf20Html, join(OUT_DIR, 'RF-20.pdf')],
  ['RF-25', rf25Html, join(OUT_DIR, 'RF-25.pdf')],
  ['RF-28-base', rf28BaseHtml, join(BUILD_DIR, 'RF-28-base.pdf')],
  ['RF-29-base', rf29BaseHtml, join(BUILD_DIR, 'RF-29-base.pdf')],
  ['RF-30-base', rf30BaseHtml, join(BUILD_DIR, 'RF-30-base.pdf')],
]

for (const [name, html, outPath] of jobs) {
  renderHtmlToPdf(name, html, outPath)
  console.log(`Chrome generated ${name} -> ${outPath}`)
}
