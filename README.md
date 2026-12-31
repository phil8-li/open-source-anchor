# Open Source Anchor

Resolve page-local text references against a versioned source without silently retargeting them.

Researchers reference an exact passage across revised reports. Technical writers need links to quotations that survive inserted pages without silently adopting a changed sentence.

**Status (2026-12-31):** Version `0.5.0` private review build (`v0.1.0` tagged; SA-01..SA-16 implemented). The package sets `"private": true` and is not published to npm. A static product site lives under `site/` and the Offline SVG demo lives under `demo/` (staged together by `site/stage.mjs` for planned GitHub Pages canonical `https://phil8-li.github.io/open-source-anchor/`, pending Pages enablement). See the [30-file real-engine evaluation report](https://github.com/phil8-li/open-source-anchor/blob/main/eval/real-files/REPORT.md) for measured PDF engine behavior.

## Quick start

Working with PDFs? Jump to [End-to-end PDF review](#end-to-end-pdf-review).

Node.js 22.12+ or 24. No accounts, paid APIs, model or runtime dependencies. This is a reference implementation with open work. The private npm flag prevents accidental registry publication.

Clone the repository, run the checks, and build the local tarball:

~~~sh
git clone https://github.com/phil8-li/open-source-anchor.git
cd open-source-anchor
npm ci
npm test
node example.mjs
npm pack
~~~

`npm ci` installs `pdfjs-dist` for the PDF tests. The core needs no installation.

In a separate empty directory, initialize an ESM project and install the filename printed by `npm pack` (no npm registry availability is implied):

~~~sh
npm init -y
npm pkg set type=module
npm install /absolute/path/to/open-source-anchor-0.5.0.tgz
~~~

Save this first example as `index.js`. JavaScript string indexes (such as `indexOf` and DOM ranges) count UTF-16 code units, while `open-source-anchor` counts Unicode code points; use `toCodePointOffset` and `toUtf16Offset` to convert between them:

~~~js
import {anchor, resolve, toCodePointOffset, toUtf16Offset} from 'open-source-anchor'
const page = 'A 🌍 result'
const doc = {scope: 'demo', id: 'report', version: '1', pages: [page]}
const u16 = page.indexOf('result') // 5 in UTF-16 ('🌍' is 2 code units)
const ref = anchor(doc, {
  page: 1,
  start: toCodePointOffset(page, u16),
  end: toCodePointOffset(page, u16 + 'result'.length),
})
const moved = resolve(ref, {...doc, version: '2', pages: ['cover', page]})
console.log(moved)
if (moved.status === 'candidate') {
  const start = toUtf16Offset(page, moved.candidate.start)
  const end = toUtf16Offset(page, moved.candidate.end)
  console.log({utf16: [start, end], slice: page.slice(start, end)})
}
~~~

Run it:

~~~sh
node index.js
~~~

Expected output:

~~~text
{ status: 'candidate', candidate: { page: 2, start: 4, end: 10 } }
{ utf16: [ 5, 11 ], slice: 'result' }
~~~

`anchor(source, range)` validates and captures a quote. `resolve(anchor, source)` checks scope and source ID before resolving. A same-version check compares the exact range. Another version searches for overlapping exact occurrences and returns `candidate`, `ambiguous` or `missing`. No mutation. Provider version labels must identify immutable snapshots.

Each page is a separate string. Physical pages start at 1. Offsets count Unicode code points, zero based, end exclusive. `toCodePointOffset` and `toUtf16Offset` (also exported from `open-source-anchor/w3c`) throw `invalid coordinates` past the end of the text, inside a surrogate pair, or on malformed input. The single-page resolver does not normalize text, run OCR or search across page boundaries. Verification covers only that local text range. Search cost depends on the native substring implementation. Quotes may be sensitive. Never log them by default.

## PDF review is not plain-text search

`pdfSource` substitutes empty strings for gaps. Never infer uniqueness from `relocate` on that projection.
In particular, `resolve(decision.anchor, pdfSource(updated, identity))` can say `verified` for the
local range even after OCR reveals a duplicate elsewhere. That is **not** a current PDF approval.
Importing a W3C selector does not revalidate coverage either.

Use `relocatePdf(ref, extraction, identity)` from `open-source-anchor/pdf`. Only after a person chooses a
candidate call `confirmPdfRelocation(ref, extraction, identity, choice, {humanSelected: true})`.
A `confirmed` result can still have `coverage: 'partial'`, `missingPages: [2]` and `uniquenessProven: false`.
Store the whole decision as JSON and call `revalidatePdfConfirmation(decision, extraction, identity)` on every use.
`uniquenessProven` means that every page was read and the text holds one exact match. A copy that breaks to a new line is
not counted. For anchor-only stores use `serializePdfAnchor`, `deserializePdfAnchor` and `verifyPdfAnchor`.
A `reopenReview` result is never an approval. Re-extract after a page limit. Fingerprints detect changes to
extracted text and coverage; they are neither file hashes nor authentication. Hosts own version IDs and human consent.

To confirm a passage in the version it was selected from, or to decide again after the reading of that version changed, add one
option to `relocatePdf` (or `relocatePdfReflow`). No other version is needed. With `{includeSameRevision: true}`, `relocatePdf`
returns `'candidate'`, `'ambiguous'`, `'missing'`, or `'needsExtraction'` (never `'verified'`):

~~~javascript
const {candidates} = relocatePdf(ref, extraction, identity, {includeSameRevision: true})
// Pass ONLY {humanSelected: true} to confirmPdfRelocation — never pass includeSameRevision there.
const decision = confirmPdfRelocation(ref, extraction, identity, candidates[0], {humanSelected: true})
~~~

Passing an unknown key such as `includeSameRevision` to `confirmPdfRelocation` throws `'invalid options'`. See [the recipe](docs/INTEGRATION.md#confirm-a-passage-in-its-own-version).

### End-to-end PDF review

Exact match, reflow fallback, highlights, and revalidation: use `relocatePdf` (not `resolvePdf`) for human review and confirmation. `resolvePdf` is a single-check summary that omits the candidate list on `'ambiguous'` and cannot feed `confirmPdfRelocation`.

`highlight(extraction, range)` returns `{ boxes }`; each box has `pdf: [x1, y1, x2, y2]`, `normalized: { x, y, width, height }`, `visibility`, `geometryPrecision` (`'glyph'` or `'uniform-fallback'`), and `precisionReason`.

PDF.js inserts `\n` at visual line wraps in `v1.pages[i].text` (and `pdfSource(v1, id1).pages[i]`), so normalize whitespace when finding a multi-line quote's UTF-16 index before converting with `toCodePointOffset`:

~~~javascript
import {readFile} from 'node:fs/promises'
import {anchor, toCodePointOffset} from 'open-source-anchor'
import {
  extractPdfBytes, pdfSource, relocatePdf, relocatePdfReflow,
  highlight, confirmPdfRelocation, revalidatePdfConfirmation,
  confirmPdfReflow, revalidatePdfReflow,
} from 'open-source-anchor/pdf'

// Pass evidence: 'strict' to also flag invisible OCR, drawn stamps, and >=25% raster images.
const opts = {mergedRuns: true, evidence: 'strict'}
const v1 = await extractPdfBytes(await readFile('report-v1.pdf'), opts)
const v2 = await extractPdfBytes(await readFile('report-v2.pdf'), opts)
const id1 = {scope: 'demo', id: 'report', version: '1'}
const id2 = {scope: 'demo', id: 'report', version: '2'}
const src1 = pdfSource(v1, id1)

// 1. Anchor a quote in v1 (allow \n line breaks when locating the initial UTF-16 span)
const pageText = src1.pages[0]
const hit = /approved\s+the\s+autumn\s+schedule/.exec(pageText)
const ref = anchor(src1, {
  page: 1,
  start: toCodePointOffset(pageText, hit.index),
  end: toCodePointOffset(pageText, hit.index + hit[0].length),
})

// 2. Exact search first (layoutCopies.count includes exact matches; > candidates.length means a wrapped copy exists)
const exact = relocatePdf(ref, v2, id2, {layoutCopies: true})
if (exact.status === 'candidate') {
  if (exact.layoutCopies.count > exact.candidates.length) {
    // Another copy wraps across a line break — show reflow suggestions before confirming.
  }
  const chosen = exact.candidates[0]                       // show to a person first!
  const boxes = highlight(v2, chosen).boxes
  // Pass ONLY {humanSelected: true} (never includeSameRevision)
  const decision = confirmPdfRelocation(ref, v2, id2, chosen, {humanSelected: true})
  const loaded = JSON.parse(JSON.stringify(decision))      // store the whole decision, not decision.anchor
  const check = revalidatePdfConfirmation(loaded, v2, id2) // check.status === 'valid' | 'reopenReview'
  console.log(boxes.length, decision.anchor.decisionId, check.status)
} else if (exact.status === 'missing') {
  // 'missing' means no exact character sequence matched (e.g. a new line break), NOT that text was deleted.
  // Pass inferredSpaces: true to also recover letter-spaced text where PDF.js injected spaces from gaps.
  const reflow = relocatePdfReflow(ref, v2, id2, {inferredSpaces: true})
  if (reflow.status === 'suggested') {
    const suggestion = reflow.suggestions[0]               // check reflow.multipleMatches when > 1
    // Pass each segment to highlight(); passing the whole suggestion throws 'invalid coordinates'.
    const segmentBoxes = suggestion.segments.map(seg => highlight(v2, seg))
    const decision = confirmPdfReflow(ref, v2, id2, suggestion, {humanSelected: true})
    const loaded = JSON.parse(JSON.stringify(decision))
    const check = revalidatePdfReflow(loaded, v2, id2)     // check.status === 'valid' | 'reopenReview'
    console.log(segmentBoxes.length, decision.decisionId, check.status)
  }
  // If reflow.status === 'none', the passage was edited or deleted — do not retarget.
}
~~~

### Reflow review (`relocatePdfReflow`, `confirmPdfReflow`, `revalidatePdfReflow`)

When a passage rewraps across lines, hyphens, ligatures, running headers/footers, footnotes, or pages, `relocatePdf` returns `status: 'missing'` because the exact character sequence changed. Call `relocatePdfReflow(ref, extraction, identity, options)` as the fallback:

- Returns `status: 'suggested' | 'none' | 'sameRevision' | 'needsExtraction'` and `suggestions` (not `candidates`).
- Each suggestion carries `segments: [{page, start, end, quote}]`, `transforms` (e.g. `'line-break'`, `'hyphen-join'`, `'ligature'`, `'page-break'`, `'inferred-space'`), `skipped`, and `multipleMatches`.
- Multiple matches still return `status: 'suggested'`; always check `multipleMatches` (or `suggestions.length > 1`) before asking a reviewer to choose.
- `uniquenessProven` is always `false` on reflow results because layout transforms cannot prove exact uniqueness.
- Highlight reflow matches per segment (`suggestion.segments.map(s => highlight(v2, s))`); passing `suggestion` directly throws `'invalid coordinates'`.
- **Decision shape difference:** exact confirmation nests the ID at `decision.anchor.decisionId` and `revalidatePdfConfirmation` returns `{status: 'valid', ..., anchor}` (pass the whole `decision`, never `decision.anchor`). Reflow confirmation places `decision.decisionId` at the top level and `revalidatePdfReflow` returns `{status: 'valid', ..., decision}`.

### PDF review return statuses

| Function | Return `status` values | Key fields to check |
| --- | --- | --- |
| `relocatePdf` | `'candidate'` \| `'ambiguous'` \| `'missing'` \| `'needsExtraction'` \| `'verified'` \| `'conflict'` \| `'reopenReview'` | `candidates`, `coverage`, `uniquenessProven`, `multipleMatches`, `layoutCopies?` |
| `relocatePdfReflow` | `'suggested'` \| `'none'` \| `'sameRevision'` \| `'needsExtraction'` | `suggestions[].segments`, `transforms`, `multipleMatches`, `uniquenessProven: false` |
| `confirmPdfRelocation` | `'confirmed'` \| `'reopenReview'` | `anchor.decisionId`, `coverage`, `uniquenessProven` (or `reasons`) |
| `revalidatePdfConfirmation` | `'valid'` \| `'reopenReview'` | `anchor`, `coverage`, `uniquenessProven` (or `reasons`) |
| `confirmPdfReflow` | `'confirmed'` \| `'reopenReview'` | top-level `decisionId`, `segments`, `anchor?`, `span?` (or `reasons`) |
| `revalidatePdfReflow` | `'valid'` \| `'reopenReview'` | `decision`, `coverage`, `uniquenessProven: false` (or `reasons`) |

### Opt-in PDF options and error codes

Default extraction preserves backward-compatible `extractionId` values on clean files while flagging garbled characters, unbalanced text blocks, hidden Optional Content layers, XFA-only forms, and visible `/Redact` annotations as `incompleteText: true`. Five opt-in flags cover stricter evidence, layout-aware review, and tighter geometry:

- `extractPdfBytes(bytes, {evidence: 'report' | 'strict'})`: `'report'` attaches `page.evidence` (`invisibleText`, `imageArea`, `drawnStamp`) without changing coverage; `'strict'` also sets `incompleteText: true` when invisible OCR layers, drawn stamps, or images covering ≥ 25% of the page are present.
- `extractPdfBytes(bytes, {mergedRuns: true})`: evaluates glyph advance alignment per text item instead of declining the whole page on one mismatched item, yielding `geometryPrecision: 'glyph'` across merged Chrome/Quartz/cairo runs.
- `extractPdfBytes(bytes, {annotationText: true})`: attaches `page.annotations` (`kind`, `text`, `rect?`) for visible form fields and notes separately from page text (without author names or password values) while keeping `incompleteText: true`.
- `relocatePdf(ref, extraction, identity, {layoutCopies: true})`: adds `layoutCopies: {count, truncated}`. `layoutCopies.count` is the total reflow-equivalent copies (including exact matches); `count > candidates.length` means another copy wraps across a line break.
- `relocatePdfReflow(ref, extraction, identity, {inferredSpaces: true})`: allows spaces PDF.js synthesized from visual gaps (`page.inferredSpaces`, such as letter-spaced headings) to collapse as transform `'inferred-space'` while keeping painted spaces and never merging two numbers.
- **Password-protected PDFs:** `extractPdfBytes` rejects with `Error('invalid PDF')` carrying `error.code === 'passwordRequired'` (otherwise `'invalidPdf'`). Open encrypted files with PDF.js yourself and pass the document to `extractPdf`.

**Exact characters (`-` vs `−`):** matching is exact Unicode code-point comparison with no character folding. A typographic minus sign `−` (U+2212) does not match an ASCII hyphen-minus `-` (U+002D), just as curly quotes do not match straight quotes.

## Try the review desk

In a checkout run `npm ci` and `npm run demo`, then open the printed loopback address. In an installed
project run `node node_modules/open-source-anchor/demo/serve.mjs` (the SVG fixture works without peers).
Select the first quote and confirm its page 1 candidate. Request simulated OCR: the same sentence appears
on page 2. Compare both contexts and select again or reject. Try the failure checkbox, then retry, or
choose the third quote to see the empty result. No data leaves the local app. Use `?svg` for the fallback.

## Build your own review screen

`/demo/dropin/` mounts the zero-dependency drop-in review viewer (`createReviewViewer` from `open-source-anchor/viewer`,
with a React wrapper `<ReviewViewer>` in `open-source-anchor/react`) in ~20 lines of code: multi-quote list, canvas or
text/SVG highlights, unread-page banner with OCR hook, full keyboard operation, and light/dark themes. To use strict
evidence or `mergedRuns`, extract first with `extractPdf(doc, opts)` and pass `extraction`.

`/demo/review/` on the same server is a reference integration on the public entry points: saved decisions, two tabs,
OCR that adds a duplicate, changed and removed pages, rotated and vertical text, password-protected and damaged files.
It shows the chosen occurrence and the coverage of the whole document as two separate facts, with one next step.
Read [the integration guide](docs/INTEGRATION.md) for the storage contract, the recovery states and what stays with your
product: identity, storage, permissions and OCR quality, and [batch verification](docs/BATCH.md) for checking thousands
of references in one pass.

### React starter

In a React 18 or 19 app with matching `react-dom` and `<div id="root"></div>`, use this client entry.
The synthetic reader keeps the example offline. Replace it with an open PDF.js document for your file.
The viewer handles candidate lists, highlights and confirmation controls. Keep the full decision for revalidation.

~~~javascript
import {createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {anchor} from 'open-source-anchor'
import {extractPdf} from 'open-source-anchor/pdf'
import {ReviewViewer} from 'open-source-anchor/react'

const identity = {scope: 'notes', id: 'weather', version: '2'}
const ref = anchor({...identity, version: '1', pages: ['Rain']}, {page: 1, start: 0, end: 4})
const reader = {numPages: 1, getPage: async () => ({
  view: [0, 0, 300, 200],
  getTextContent: async () => ({items: [{str: 'Today: Rain', width: 66, height: 12,
    transform: [12, 0, 0, 12, 20, 150]}]}),
})}
const extraction = await extractPdf(reader)
const saved = new Map()
const save = decision => saved.set(decision.quoteId, decision)
export const review = createElement(ReviewViewer, {
  document: identity, extraction, quotes: [{id: 'weather-note', ref}],
  onConfirm: save, onReject: save, onReopen: id => saved.delete(id),
})
if (typeof document !== 'undefined') createRoot(document.getElementById('root')).render(review)
~~~

New viewer decisions include the original `ref`. Keep it with the decision. Without it, rejections reopen.
An older exact confirmation must pass PDF revalidation and match the quote text. Its target page
and offsets must match when the quote and target are in the same revision.
When changing files, pass the new source and identity together. Supply `renderPage` with each new
source that needs custom drawing. Pass both `extraction` and `pdfDocument` to use a precomputed map with a canvas.

## Entry points

| Import | Requirement | Dependencies |
| --- | --- | --- |
| `open-source-anchor` | SA-01..SA-04 `anchor`, `resolve`; `toCodePointOffset`, `toUtf16Offset`; SA-07 `relocate`, `confirmRelocation`; `anchorSpan`, `resolveSpan`; reflow suggestions (`relocateReflow`, `confirmReflow`); batch (`resolveBatch`, `relocateBatch`) | none |
| `open-source-anchor/w3c` | SA-05 W3C Web Annotation selectors | none |
| `open-source-anchor/pdf` | extraction, `highlight`, PDF review, reflow (`relocatePdfReflow`, `confirmPdfReflow`, `revalidatePdfReflow`), batch (`resolvePdfBatch`, `relocatePdfBatch`, `revalidatePdfBatch`), `DecisionLog` | optional peer `pdfjs-dist` (Apache-2.0), loaded on demand |
| `open-source-anchor/ocr` | `createOcrAdapter`, `applyOcrResults` | host supplies recognition locally |
| `open-source-anchor/viewer` | `renderPdfPage`, `overlayRects`, drop-in `computeReviewState`, `createReviewViewer`, `VIEWER_CSS` | host supplies a PDF.js page/canvas or uses built-in text/SVG fallback |
| `open-source-anchor/react` | decorative `HighlightOverlay`, drop-in SSR-safe `ReviewViewer` | optional peer React 18 or 19; TypeScript users also install matching React types |

Every function validates its input and throws an `Error` with a fixed message (listed in the [declarations](index.d.ts)). Messages never contain source text, quotes or caller identifiers. No function changes its arguments. Each input field is read once, so a getter or proxy cannot change a value after validation. Objects checked against a key list (options, confirmation choices, W3C selectors, the PDF identity) must be plain: an object literal, parsed JSON or a null-prototype object; inherited keys are rejected. A `Source` or `Anchor` may still be a class instance, as in 0.1.0. Arrays must have an own element at each index.

## Reviewable relocation (SA-07)

`relocate(anchor, source, options)` lists every exact occurrence of the quote in another revision for a person to review. It returns the same status as `resolve`, plus `candidates` with code point offsets and `truncated`. It never returns `verified` for another revision and has no score. Surrounding text appears only with `includeContext: true`, at most `maxContextChars` code points per side (default 32, max 1000). `maxCandidates` (default 10, max 1000) bounds the list.

`confirmRelocation(anchor, source, candidate)` is the separate, explicit step. It re-checks document, revision, source anchor, exact text and any returned context, then returns `{status: 'confirmed', anchor}` in the reviewed revision. A candidate from an older review throws `revision mismatch`. Extra fields such as `score`, inherited fields, and a partial context (for example `prefixTruncated` without `prefix`) throw `invalid confirmation`: pass all four context fields or none.

## W3C selectors (SA-05)

~~~js
import {anchor,relocate,confirmRelocation} from 'open-source-anchor'
import {pageResources,toSpecificResource,fromSpecificResource} from 'open-source-anchor/w3c'
const doc={scope:'demo',id:'notes',version:'1',pages:['Note: 🧪 cafe\u0301 stable']}
const ref=anchor(doc,{page:1,start:6,end:13})
const resources=pageResources('https://example.org/notes/v1.pdf',1)
const target=toSpecificResource(ref,doc,{resources})
console.log(JSON.stringify(target), fromSpecificResource(target,doc,{resources}).status)
const v2={...doc,version:'2',pages:['Cover','Note: 🧪 cafe\u0301 stable']}
const review=relocate(ref,v2)
console.log(review.status, confirmRelocation(ref,v2,review.candidates[0]).anchor.page)
~~~

| Core | W3C Web Annotation Data Model |
| --- | --- |
| one physical page of one revision | one `SpecificResource`; `source` is that page's IRI from the caller's `resources` list |
| `anchor.quote` | `TextQuoteSelector.exact` |
| text before and after | `TextQuoteSelector.prefix` / `suffix`, only with `includeContext: true` |
| `anchor.start`, `anchor.end` | `TextPositionSelector.start`, `end` |

The W3C model counts Unicode code points, like the core, so the default `unit: 'code-point'` copies the numbers. `unit: 'utf-16'` converts to UTF-16 code units (JavaScript string indexes) for DOM-based tools; core offsets never change. Other units throw `invalid unit`. No Unicode normalization: `e\u0301` stays two code points. `fromSpecificResource` returns `anchored`, `conflict` (position and quote disagree, including a position past the page end or inside a surrogate pair in the declared unit), `missing` or `ambiguous`. A quote-only search runs once over prefix, exact and suffix together and stops at the second match. It throws for an unknown resource, a page mismatch, a selector that spans resources, `RangeSelector`, `refinedBy`, `state`, unknown keys (also on a described `source` object) or malformed selectors and metadata (`id`, `purpose`, `styleClass`, `@context`).

For cross-page selections use an ordered `List` of individual resources. `graphemeSafe: true` rejects
split graphemes on export without changing offsets. `toRangeSelector`/`fromRangeSelector` are a separate,
**lossy** position-only profile for one page. Check `status`, `lossy` and `warnings`; do not discard evidence.

~~~js
import {anchorSpan, resolveSpan} from 'open-source-anchor'
import {pageResources, toSpecificResource, fromSpecificResource} from 'open-source-anchor/w3c'
const doc = {scope: 'demo', id: 'notes', version: '1', pages: ['pre🧭', '报告 end']}
const span = anchorSpan(doc, {start: {page: 1, offset: 3}, end: {page: 2, offset: 2}})
const resources = pageResources('https://example.org/notes/v1.pdf', 2)
const list = toSpecificResource(span, doc, {resources, graphemeSafe: true})
const wire = JSON.parse(JSON.stringify(list))
const back = fromSpecificResource(wire, doc, {resources})
if (back.status === 'anchored') {
  if ('span' in back) console.log(resolveSpan(back.span, doc).status)
  else console.log('Single resource on page', back.anchor.page)
}
~~~

## PDF geometry (SA-06)

For a single quick check without building a candidate review flow, `resolvePdf` returns one `candidate` (or `ambiguous` / `missing` / `needsExtraction` / `verified` / `conflict`). For candidate lists and human confirmation, use `relocatePdf` shown above:

~~~javascript
import {anchor} from 'open-source-anchor'
import {readFile} from 'node:fs/promises'
import {extractPdfBytes, pdfSource, resolvePdf, highlight} from 'open-source-anchor/pdf'
const v1Bytes = await readFile('report-v1.pdf')          // any Uint8Array; a Node.js Buffer is copied
const v1 = await extractPdfBytes(v1Bytes)                // needs: npm install pdfjs-dist
const ref = anchor(pdfSource(v1, {scope: 'demo', id: 'report', version: '1'}), {page: 1, start: 0, end: 12})
const v2 = await extractPdfBytes(await readFile('report-v2.pdf'))
const result = resolvePdf(ref, v2, {scope: 'demo', id: 'report', version: '2'})
if (result.status === 'candidate') console.log(highlight(v2, result.candidate).boxes)
~~~

A page that shows text which PDF.js leaves out of the page text has `incompleteText: true`: text in a font it could not load, garbled/unmapped glyphs, unbalanced text blocks, hidden Optional Content layers, XFA-only forms, visible redaction marks, or text in a form field, a note or a stamp (also when the file holds that text without a picture of it). PDF.js reports no error, so the page counts as uncertain and a match is never called unique. Chinese, Japanese and Korean files often need the PDF.js
character maps: see [the integration guide](docs/INTEGRATION.md#chinese-japanese-and-korean-fonts).

Pages are physical PDF pages; labels are reported but never used for addressing. Each box has `pdf` (user-space units before `/Rotate`, identical at 0, 90, 180 and 270 degrees) and `normalized` (fractions of the displayed page after the CropBox and `/Rotate`, origin top-left), plus `visibility`. A page without a text layer (a scan) returns `needsExtraction`, never `missing`. `extractPdf(pdfDocument)` accepts an already loaded PDF.js document. PDF.js errors, thrown or rejected, become `invalid PDF` (with `error.code === 'passwordRequired' | 'invalidPdf'`). A page box or text quad past the largest PDF number (3.403e38) becomes an `error` gap or throws `invalid extraction`, so no output number is `Infinity` or `NaN`.

PDF.js 6.5.438 targets Node ≥22.13 or ≥24. Use `npm install pdfjs-dist@6.5.438` in a consuming project
for byte extraction. `pdf` boxes are unscaled PDF user units; `size` and `overlayRects` account for
`/UserUnit`. Use the same `scale` for the canvas and overlay. A `uniform-fallback` box is an approximate
highlight rectangle, not a failed text match: `precisionReason: 'unmatched-text'` means glyph-width alignment
could not safely pair PDF.js text items with drawing operators (so box edges fell back to uniform character
widths), while the match offsets themselves remain exact; pass `{mergedRuns: true}` to `extractPdfBytes` to
align per item. OCR results without geometry have no overlay, not a fabricated rectangle.

`applyOcrResults(extraction, [{page: 2, text: '日期 2O26', confidence: 0.7, spans: [], ambiguities: ['O or zero']}])`
returns a new map. Low confidence or any ambiguity leaves `uncertainPages` and prevents uniqueness.
Omit `quad` when a span has no geometry. If supplied, it must contain eight finite coordinates within ±3.403e38.
A missing or invalid coordinate makes `applyOcrResults` throw `invalid OCR result`. The adapter returned by
`createOcrAdapter` rejects with `OCR failed`. Stored OCR text and confidence are checked on read, and
`highlight` validates stored geometry for the requested page.
See [migration](docs/MIGRATION.md), [examples and limitations](docs/ABOUT.md), [benchmarks](docs/BENCHMARKS.md)
and the [changelog](CHANGELOG.md).

## Start contributing

Read [AGENTS.md](https://github.com/phil8-li/open-source-anchor/blob/main/AGENTS.md), [handoff](https://github.com/phil8-li/open-source-anchor/blob/main/docs/HANDOFF.md), [requirements](docs/REQUIREMENTS.md) (requirement-to-test matrix), [architecture](docs/ARCHITECTURE.md), [testing](docs/TESTING.md), [integration](docs/INTEGRATION.md) and [roadmap](docs/ROADMAP.md). See the API: [core](index.d.ts), [W3C](w3c.d.ts), [PDF](pdf.d.ts). [MIT](LICENSE); [third-party notices](THIRD_PARTY_NOTICES.md).
