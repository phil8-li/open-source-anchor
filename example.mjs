// Runnable consumer of every entry point. Synthetic data only. `node example.mjs`
import {anchor, confirmReflow, confirmRelocation, relocate, relocateReflow, resolve} from './index.js'
import {fromSpecificResource, pageResources, toSpecificResource} from './w3c.js'

// SA-01..SA-04: a cover sheet moves the quote to page 2. Same output as the original example.
const doc = {scope: 'demo', id: 'report', version: '1', pages: ['A 🌍 result']}
const ref = anchor(doc, {page: 1, start: 2, end: 3})
console.log(resolve(ref, {...doc, version: '2', pages: ['cover', ...doc.pages]}))

// SA-05: W3C Web Annotation round trip of an astral emoji and a combining mark.
const lab = {scope: 'demo', id: 'lab-notes', version: '1', pages: ['Note: 🧪 cafe\u0301 stable']}
const quoteRef = anchor(lab, {page: 1, start: 6, end: 13})
const resources = pageResources('https://example.org/lab-notes/v1.pdf', 1)
const target = toSpecificResource(quoteRef, lab, {resources})
console.log('SA-05 target', JSON.stringify(target))
console.log('SA-05 utf-16 position', JSON.stringify(toSpecificResource(quoteRef, lab, {resources, unit: 'utf-16'}).selector[1]))
console.log('SA-05 round trip', fromSpecificResource(JSON.parse(JSON.stringify(target)), lab, {resources}).status)

// SA-07: two exact copies in a new revision are listed for review; a person confirms one explicitly.
const v2 = {...doc, version: '2', pages: ['A 🌍 result', 'Appendix: A 🌍 result']}
const review = relocate(ref, v2, {includeContext: true, maxContextChars: 4})
console.log('SA-07 review', review.status, JSON.stringify(review.candidates.map(({page, start, end, prefix, suffix}) =>
  ({page, start, end, prefix, suffix}))))
const onExactChoice = choice => confirmRelocation(ref, v2, choice)
void onExactChoice

// Reflow relocation: follow a passage across a hyphenated line break and page split, then confirm explicitly.
const proseV1 = {scope: 'demo', id: 'guide', version: '1', pages: ['The observatory dome glows at dusk.']}
const proseRef = anchor(proseV1, {page: 1, start: 0, end: proseV1.pages[0].length})
const proseV2 = {...proseV1, version: '2', pages: ['The obser-\nvatory dome', 'glows at dusk.']}
const reflowReview = relocateReflow(proseRef, proseV2, {origin: proseV1})
console.log('Reflow suggestions:', reflowReview.suggestions.length)
// Wire each suggestion's Confirm button to its own handler. Listing never selects one.
const reflowChoices = reflowReview.suggestions.map(suggestion => ({
  segments: suggestion.segments,
  onConfirmClick: () => confirmReflow(proseRef, proseV2, suggestion),
}))
void reflowChoices

// SA-06: optional PDF.js adapter. Runs when pdfjs-dist is installed; otherwise reports that it is missing.
const {extractPdfBytes, highlight, pdfSource, resolvePdf, relocatePdf, confirmPdfRelocation, revalidatePdfConfirmation,
  relocatePdfReflow, confirmPdfReflow, revalidatePdfReflow} = await import('./pdf.js')
const {applyOcrResults} = await import('./ocr.js')
const {twoPagePdf} = await import('./fixtures/synthetic-pdf.js')
try {
  const identity = rotation => ({scope: 'demo', id: 'field-report', version: `rot-${rotation}`})
  let pdfRef
  for (const rotation of [0, 90, 180, 270]) {
    const extraction = await extractPdfBytes(twoPagePdf({rotate: rotation}))
    const text = extraction.pages[1].text
    const start = text.indexOf('control sample', text.indexOf('control sample') + 1)
    pdfRef ??= anchor(pdfSource(extraction, identity(rotation)), {page: 2, start, end: start + 14})
    const {boxes} = highlight(extraction, pdfRef)
    console.log(`SA-06 rotate ${rotation}`, JSON.stringify({pdf: boxes[0].pdf, normalized: boxes[0].normalized}))
  }
  const scanned = await extractPdfBytes(twoPagePdf({ocr: true}))
  console.log('SA-06 OCR-only page', JSON.stringify(resolvePdf(pdfRef, scanned, identity('scan'))))
  const firstPage = anchor({...identity('initial'), pages: ['Synthetic field report']}, {page: 1, start: 0, end: 9})
  const pending = relocatePdf(firstPage, scanned, identity('scan'))
  console.log('SA-08 review', pending.status, pending.coverage, pending.missingPages)
  // Only a UI selection handler should call this; do not auto-pick the first result.
  const onHumanChoice = choice => confirmPdfRelocation(firstPage, scanned, identity('scan'), choice, {humanSelected: true})
  void onHumanChoice

  // SA-16: list a passage for review in its own version. Later page 2 is read and holds a copy.
  const v1 = {scope: 'demo', id: 'field-report', version: '1'}
  const here = {includeSameRevision: true}
  const selected = anchor(pdfSource(scanned, v1), {page: 1, start: 0, end: 22})
  const initial = relocatePdf(selected, scanned, v1, here)
  console.log('Same revision:', initial.status, initial.coverage, initial.candidates.length)
  const onSameRevisionChoice = choice => {
    const decision = confirmPdfRelocation(selected, scanned, v1, choice, {humanSelected: true})
    return JSON.stringify(decision)
  }
  void onSameRevisionChoice

  const read = applyOcrResults(scanned, [{page: 2, text: 'Copy: Synthetic field report', confidence: 1, ambiguities: [], spans: []}])
  // If a person previously chose a match, revalidate that saved decision before use.
  const checkSaved = stored => revalidatePdfConfirmation(JSON.parse(stored), read, v1)
  void checkSaved
  const again = relocatePdf(selected, read, v1, here)
  console.log('After reading page 2:', again.status, again.coverage,
    JSON.stringify(again.candidates.map(({page, start, end}) => ({page, start, end}))))

  // PDF reflow: suggestions stay unverified (uniquenessProven: false) and revalidate against the current extraction.
  const pdfReflow = relocatePdfReflow(selected, read, v1, here)
  const pdfChoices = pdfReflow.suggestions.map(suggestion => ({
    segments: suggestion.segments,
    onConfirmClick() {
      const saved = confirmPdfReflow(selected, read, v1, suggestion, {humanSelected: true})
      return saved.status === 'confirmed' ? revalidatePdfReflow(saved, read, v1) : saved
    },
  }))
  console.log('PDF reflow suggestions:', pdfChoices.length)
} catch (error) {
  if (error.message !== 'pdfjs-dist is not installed') throw error
  console.log('SA-06 skipped: pdfjs-dist is not installed (optional peer dependency)')
}
