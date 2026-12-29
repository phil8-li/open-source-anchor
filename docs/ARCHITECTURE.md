# Architecture

## Contract

[Declarations](../index.d.ts) describe input and output fields. The pure entry point is [index.js](../index.js). Start with [the runnable consumer](../example.mjs).

anchor(source, range) validates and captures a quote. resolve(anchor, source) checks scope and source ID before resolving. A same-version check compares the exact range. Another version searches for overlapping exact occurrences and returns candidate, ambiguous or missing. No mutation. Provider version labels must identify immutable snapshots.

Each page is a separate string. Physical pages start at 1. Offsets count Unicode code points, zero based, end exclusive. Single-page matching never normalizes text, runs OCR, converts graphemes or crosses a page boundary. Verification covers only that local text range. Search cost depends on the native substring implementation. Quotes may be sensitive. Never log them by default.

## Modules

| File | Entry point | Role |
| --- | --- | --- |
| `index.js`, `index.d.ts` | `open-source-anchor` | `anchor`, `resolve` (SA-01..SA-04); re-exports SA-07 |
| `relocation.js` | (root) | `relocate`, `confirmRelocation` (SA-07) |
| `w3c.js`, `w3c.d.ts` | `open-source-anchor/w3c` | W3C selector adapter (SA-05) |
| `pdf.js`, `pdf.d.ts` | `open-source-anchor/pdf` | PDF.js geometry, coverage and decisions (SA-06/08/09/12/16) |
| `internal/span.js` | root | continuous page segments (SA-11) |
| `ocr.js` | `open-source-anchor/ocr` | local transcript merge (SA-10) |
| `viewer.js`, `react.js` | `open-source-anchor/viewer`, `open-source-anchor/react` | scaled canvas rectangles and an optional decorative React overlay |
| `internal/text.js` | none (hidden by `exports`) | input snapshots (`readSource`, `readAnchor`, `ownFields`, `readOptions`), fixed-message errors, code point and UTF-16 helpers, bounded occurrence search |
| `fixtures/synthetic-pdf.js`, `fixtures/layout-pdf.js` | none | synthetic PDF writers used by tests, the example and the demos |
| `demo/review/` | none | reference integration on the entry points above: see [integration](INTEGRATION.md) |

The core and the W3C adapter import nothing outside this package. Only `pdf.js` reaches `pdfjs-dist`, through a dynamic `import()` inside `loadPdfJs()`.

## SA-07 reviewable relocation

`relocate(ref, doc, options)` validates like `resolve` (`invalid document`, `wrong document`, `invalid anchor`), then `invalid options` for unknown keys or out-of-range limits.

- Same revision: `verified` or `conflict`, no candidates. A revision label that changed text is a provider integrity problem, not a relocation.
- Other revision: every exact occurrence, overlapping ones included, in page then offset order, up to `maxCandidates`. The status follows `resolve`: 0 is `missing`, 1 is `candidate`, more is `ambiguous`. When one more occurrence exists past the limit, scanning stops and `truncated` is true.
- A candidate is `{scope, id, version, page, start, end, from}`; `from` is the stored anchor position. With `includeContext: true` it adds all four of `prefix`, `suffix`, `prefixTruncated`, `suffixTruncated`, counted in code points on the same page.
- No score, similarity or fuzzy match exists, so nothing can be upgraded on one.

`confirmRelocation(ref, doc, choice)` first validates `doc` and `ref` like `resolve` (`invalid document`, `wrong document`, `invalid anchor`). It then throws `invalid confirmation` when the choice is not a plain object (a custom prototype could hide keys from the allowlist or supply values), for unknown keys (for example `score`, `status`), wrong types, or a partial context (one to three of the four context fields), `wrong document` when the choice names another scope or ID, `revision mismatch` when the choice was reviewed for another revision, `invalid confirmation` when the anchor is already in this revision, `candidate mismatch` when `from`, the coordinates or the exact quote disagree, and `context mismatch` when returned context no longer matches. Success returns `{status: 'confirmed', anchor}`, and `resolve(anchor, doc)` is then `verified`.

## SA-05 W3C mapping

Reference: W3C Web Annotation Data Model, Recommendation 23 February 2017, sections 4 (Specific Resources, https://www.w3.org/TR/annotation-model/#specific-resources), 4.2.4 (https://www.w3.org/TR/annotation-model/#text-quote-selector) and 4.2.5 (https://www.w3.org/TR/annotation-model/#text-position-selector).

| Core | W3C | Notes |
| --- | --- | --- |
| page `n` of one revision | `SpecificResource.source = resources[n - 1]` | The caller supplies distinct IRIs, one per physical page of the revision. `pageResources(base, count)` writes `base#page=n` (RFC 8118). |
| `quote` | `TextQuoteSelector.exact` | Exact, never normalized. |
| context | `TextQuoteSelector.prefix`, `suffix` | Export only with `includeContext: true`, at most `maxContextChars` code points each. On import, present values must match. |
| `start`, `end` | `TextPositionSelector.start`, `end` | Zero based, end exclusive in both. |

Units. The W3C model says the selection is made in Unicode code points, not code units, and should not split grapheme clusters. The core already counts code points, so `unit: 'code-point'` (default) copies the numbers. `unit: 'utf-16'` converts with the page text: in `Note: 🧪 cafe\u0301 😀`, the quote `🧪 cafe\u0301 😀` is code points 6–15 and UTF-16 units 6–17 (each emoji is two units; the combining mark is one code point and one unit in both). A UTF-16 offset inside a surrogate pair throws `invalid coordinates`. The unit is not written into the JSON; reader and writer agree on it out of band. Core offsets are never rewritten.

Import outcomes. Position and quote that agree, or a position alone, give `anchored`. Position and quote that disagree give `conflict` (no fallback search, so nothing relocates silently). With a quote, a position that does not fit the page in the declared unit (past the end, or inside a surrogate pair for `utf-16`) is also `conflict`: two pieces of evidence disagree, as when UTF-16 numbers are read as code points near the page end. A position alone that does not fit throws `invalid coordinates`. A quote alone is searched on its page only: `anchored`, `ambiguous` or `missing`. The search runs once over `prefix + exact + suffix`, which matches exactly where `exact` matches with its context, and stops at the second match, so its cost is linear in the page (V8 `indexOf`) instead of one context slice per occurrence.

Accepted shape. Every object (target, `source` object, selectors) must be plain, and only its own keys count. A `source` may be the page IRI or a described External Web Resource whose descriptive properties (`type`, `format`, `language`, `processingLanguage`, `textDirection`, `accessibility`, `rights`, `canonical`, `via`) are one or more non-blank strings; any other key, such as `state` or `selector`, is a nested SpecificResource and unsupported. `id` on the target and the selectors must be an IRI (non-blank, no white space or control characters); `purpose` and `styleClass` are one or more non-blank strings (the W3C model allows 0 or more); `@context` is one or more IRIs. These values are validated, then ignored. A sparse target or `source` array is malformed, never a second resource.

Throws: `invalid document`, `invalid unit`, `invalid options`, `invalid resources`, `invalid selector` (shape, duplicates, blank `exact`, bad numbers, malformed metadata, custom prototypes), `unsupported selector` (`RangeSelector`, `XPathSelector`, `FragmentSelector`, `refinedBy`, `state`, unknown keys such as a `unit` hint, unknown `source` keys, an inline JSON-LD `@context` object), `selector spans resources` (a target array or `source` array that names more than one distinct page), `unknown resource`, `page mismatch` (`options.page` differs from the resource's page), `invalid coordinates`, `invalid range`. Export throws `version mismatch` or `stale anchor` unless the anchor verifies against that exact revision.

`graphemeSafe: true` checks both export boundaries with `Intl.Segmenter` in UTF-16 space before writing either unit. No rounding. HTML/XML normalization and nested refinement remain unsupported.

`anchorSpan` stores exact non-blank segments, from the first offset to page end, through every middle page, then from zero to the final offset. A version change always needs review. An ordered `List` of page-specific targets preserves order, count and quotes; an unsupported or discontinuous selection gets warnings, never a shorter quote. Use the separate `toRangeSelector` profile only for collapsed position endpoints on a single resource: it explicitly reports loss of quote evidence. The ordinary reader still rejects a raw RangeSelector. A PDF decision exports a namespaced serialized anchor; consumers stripping the extension lose the PDF evidence and must not treat the remaining target as approval.

## SA-06 PDF geometry

`extractPdf(pdfDocument)` reads any object shaped like a PDF.js `PDFDocumentProxy`; `extractPdfBytes(bytes)` opens a private copy of the bytes with the PDF.js legacy build (`isEvalSupported: false`, `disableFontFace: true`, `verbosity: 0`) and destroys it afterwards.

- Bytes. Any `Uint8Array` works, including a Node.js `Buffer` from `fs.readFile`. The adapter copies exactly the caller's view into a new plain `Uint8Array` (PDF.js refuses `Buffer` and may detach what it receives; `Buffer#slice` would share memory and stay a `Buffer`). `getDocument()` runs inside the same `try` as the loading promise, so a thrown or rejected PDF.js error, or a document with no pages, is `invalid PDF`. A failing `destroy()` is ignored: cleanup cannot replace the result or forward a PDF.js message.

- Physical pages. Page `n` of the map is PDF page `n`. `/PageLabels` values appear as `label` and are never used for addressing. Labels are copied, and a list with a hole or a non-string gives `null` for every page.
- Text. Items in PDF.js order with `disableNormalization: true`; each item's `str` is appended, and `hasEOL` adds one `\n`. Each page and text item is read once, inside a `try`: anything a PDF.js-shaped object throws (also from a getter) becomes an `error` gap, and its message is not forwarded. Spans give each item's code point range and a text-direction quad. Font IDs are not stored, so the map is the same on every load.
- Coordinates. `pdf` boxes are PDF user space (unscaled units, origin bottom-left, before `/Rotate`) and do not depend on rotation. `view` is the CropBox clipped to the MediaBox, as PDF.js reports it. `normalized` boxes are fractions of the displayed page after the crop and `/Rotate`, origin top-left: for `view = [x1, y1, x2, y2]`, rotation 0 maps a point to `(x - x1, y2 - y)`, 90 to `(y - y1, x - x1)`, 180 to `(x2 - x, y - y1)`, 270 to `(y2 - y, x2 - x)`, divided by the displayed width and height. Tests compare this with PDF.js `PageViewport`.
- Glyph positions. Prefer explicit `advances` (nonnegative relative weights per logical code point). Otherwise match one PDF.js 6 showText operator per item, in order, checking exact Unicode and one code point per glyph. White-space items that PDF.js adds for a gap (table cells, columns) have no operator and are skipped. Vertical runs use the vertical advances. Reject adjusted spacing, TJ numbers, merged or reordered text and any other mismatch for the whole page. Interpolate cumulative weights along the quad; mirror RTL fractions and orient vertical runs downwards. No safe alignment means `uniform-fallback`, as does `glyphMetrics: false`. `/UserUnit` scales displayed sizes, not raw coordinates. Box height uses the font ascent and descent from PDF.js styles (defaults 0.8 and −0.2). A vertical run is one em wide, centered on its origin (ISO 32000-1, 9.7.4.3); a font with its own vertical origins (`/W2`) can differ.
- Crop. PDF.js 6 drops glyphs whose origin lies outside the crop, so cropped-away text is not in `text`. A glyph it keeps can still overhang the crop: `visibility` is `visible`, `partial` or `hidden`.
- Gaps. A page with no text or only white space (a scan), a page over `maxCharsPerPage`, a page past `maxPages`, malformed text or a PDF.js error becomes `status: 'needsExtraction'` with `reason` `noText`, `limit`, `malformedText` or `error`, and is listed in `needsExtraction`. `resolvePdf` returns `{status: 'needsExtraction', pages}` whenever the outcome depends on such a page; `ambiguous` stays ambiguous. `pdfSource` gives those pages `''` so physical page numbers stay aligned.
- Lost text. PDF.js replaces a font it cannot load with an error entry and drops its characters. When the operator list shows text in such a font, the page is `extracted` with `incompleteText: true`: its text stays usable, but it is uncertain like low-confidence OCR. The current font follows `q`/`Q`, `gs` and form XObjects; a form starts with a copy of the font and an empty `q`/`Q` stack, as in PDF.js. If PDF.js never ends a form, the font after it is unknown, and one font on the page that failed to load is enough for `incompleteText`. The error text itself is never read out. A page with no other text is `noText`. Text shown between the operators that begin and end an annotation (a form field, a note, a stamp) is on the page but not in the text content, so it gives `incompleteText` too, unless it is only white space. Each annotation starts with a font state of its own, and what it draws is not paired with the text items of the page. PDF.js gives no operator for a field or note without an appearance, or for the comment of a note, so `internal/annotations.js` also tests the entries that `getAnnotations` returns: field values, menu and list labels, selected boxes, comments and rich text, except what is hidden and the description of a link or field. Nothing of them is returned. If the operator list, the font registry or the annotations of a page fail or are malformed, nothing was checked, and the page also gets `incompleteText`. Omitting either method skips that check without marking the page uncertain.
- Limits. `maxPages` 1..100000 (default 1000), `maxCharsPerPage` 1..10000000 (default 1000000), documents over 100000 pages throw `page limit exceeded`.
- Number range. Every page box and text quad coordinate must be within ±3.403e38, the largest PDF real number (ISO 32000-1, Annex C). That bound keeps every sum, difference and ratio in `highlight` finite. Extraction turns a page box or item quad outside it into an `error` gap; `highlight` throws `invalid extraction` for a stored extraction outside it. Rounding returns values past 2^53 unchanged (they have no fraction left), so it cannot overflow.

## Coverage and decisions

An extraction fingerprint covers ordered page numbers, count, statuses, gaps, reasons, truncation, text digests, `incompleteText` and OCR confidence/ambiguity metadata. Geometry is not text identity. A synchronous portable non-cryptographic digest detects accidental changes; it cannot authenticate input. Recompute from the supplied extraction, never trust an incoming uniqueness flag. A caller must supply a stable identity and a trustworthy source version.

Inside one revision `relocatePdf` returns `verified` or `conflict` and lists nothing. With `includeSameRevision` it lists the exact occurrences there as well, under the same rules as for another revision, and always returns a review. `confirmPdfRelocation` accepts such a candidate under the same checks; without the option a caller cannot get one. `relocate` and `confirmRelocation` in the core keep refusing it. The shared code is `listOccurrences` and `confirmOccurrence` in `relocation.js`, which the package does not export.

Page digests are remembered per page object in a `WeakMap`, together with the text they were made from. The text is compared on every call, so an edited page is always read again.

A candidate binds the old origin, target identity, exact selection, quote, context and coverage. `confirmPdfRelocation` requires `{humanSelected: true}`, verifies the binding and calls the exact text checker. Missing or uncertain pages prohibit uniqueness. Truncated extraction prevents confirmation; a truncated *candidate list* still means multiple occurrences. `revalidatePdfConfirmation` and `verifyPdfAnchor` check the current revision, fingerprint, coverage and local quote. `DecisionLog` appends invalidation events; an older extraction cannot undo one. The history is in memory and must be persisted separately by a host.

The local OCR adapter accepts only unread pages, pages with `incompleteText`, or revisions to prior OCR. It preserves text verbatim. Confidence lies in [0,1]; a page/span below 1 or any explicit ambiguity leaves that page uncertain, regardless of how the host calibrates scores. This is conservative evidence bookkeeping, not a prediction. Geometry is optional. A supplied OCR quad must have eight own, finite coordinates within the PDF number range.
The adapter validates a copy before accepting the page. Stored geometry is checked when highlighted. There is no OCR engine, language model, network fetch or silent correction.

## Reuse assessment

Checked on 2026-12-22 with `npm view <pkg> version license homepage time.modified --json --registry=https://registry.npmjs.org/` and the GitHub API (archived flag, last push). Acceptance case: page-local exact quotes with code point offsets, revision-aware outcomes, no fuzzy retargeting, zero runtime dependencies.

| Project | Version, license | Maintenance signal | Fit and tradeoff | Decision |
| --- | --- | --- | --- | --- |
| PDF.js, npm `pdfjs-dist`, https://github.com/mozilla/pdf.js | 6.5.438 (2026-11-01), Apache-2.0 | Active: repo pushed 2026-12-22, not archived | The reference PDF parser for text content, page `view`, `/Rotate` and viewports. 37.6 MB unpacked plus an optional native canvas package; requires Node ≥22.13. | **Reused** as an optional peer dependency behind `open-source-anchor/pdf`, never in `dependencies`. Its viewport transform is the test oracle. |
| dom-anchor-text-quote, https://github.com/tilgovi/dom-anchor-text-quote (a Hypothesis fork exists at https://github.com/hypothesis/dom-anchor-text-quote) | 4.0.2 (2017-02-10), MIT | Last npm release 2017; repo pushed 2023-07 | Maps W3C TextQuoteSelector to DOM ranges with diff-match-patch fuzzy matching. Needs a DOM; fuzzy matching would retarget quotes silently. | Not reused. Documented as a host-side DOM option. |
| dom-anchor-text-position, https://github.com/tilgovi/dom-anchor-text-position | 5.0.0 (2020-04-01), MIT | Repo pushed 2020-04 | TextPositionSelector to DOM ranges in UTF-16 units. DOM-only. | Not reused; its UTF-16 convention is supported through `unit: 'utf-16'`. |
| Apache Annotator, npm `@apache-annotator/selector` and `@apache-annotator/dom`, https://github.com/apache/incubator-annotator | 0.2.0 (2021-09-03), Apache-2.0 | Repo archived (last push 2024-06) | W3C selector matching for DOM and text; brings `@babel/runtime-corejs3`. | Not reused: archived, runtime dependencies, DOM focus. |
| approx-string-match, https://github.com/robertknight/approx-string-match-js | 2.0.3 (2026-11-15), MIT | Active | Fuzzy (edit distance) matching used by Hypothesis. | Not reused: SA-07 forbids score-based upgrades; exact matching only. |
| diff-match-patch, https://github.com/JackuB/diff-match-patch | 1.0.5 (2020-05-20), Apache-2.0 | Repo pushed 2023-05 | Fuzzy match and diff. | Not reused, same reason. |
| pdf-lib, https://github.com/Hopding/pdf-lib | 1.17.1 (2021-11-06), MIT | Repo pushed 2024-07 | Could write the test PDF; brings 4 runtime dependencies. | Not reused: a 100-line ASCII PDF 1.4 writer keeps fixtures dependency-free and reviewable. |
| unpdf, https://github.com/unjs/unpdf | 3.1.0 (2026-12-12), MIT | Active | A wrapper that bundles PDF.js for serverless runtimes. | Not reused: it hides the PDF.js version and adds a layer over the same API. |
| Recogito Text Annotator, npm `@recogito/text-annotator`, https://github.com/recogito/text-annotator-js | 4.4.0 (2026-12-04), BSD-3-Clause | Active | Browser annotation UI with W3C-style selectors; 9 runtime dependencies. | Not reused: UI framework, not a resolver. |

This core accepts already extracted page strings and returns revision-aware outcomes. No fuzzy matching.

## Trust boundary

Accept plain JSON from a caller that has authorized the input and chosen its revision. Never resolve network locations or assume an ID is proof of access. Scope equality is an integrity check only. The host owns permissions, persistence, evidence collection, human decisions and redaction. Keep source text and identifiers out of errors. Fail the whole call on invalid input. New adapters must live behind optional entry points and pass the core tests without their dependencies.

Adapters follow the same rules: page IRIs are compared as strings and never fetched; PDF.js receives bytes, never a URL; PDF.js error details are not forwarded (`invalid PDF`). Candidates carry context only on request. `confirmRelocation` or `confirmPdfRelocation` is the only path from a candidate to a verified anchor, and the host must call it only after a person decided.

## Reading inputs

Every entry point reads each input field once into a private snapshot, validates the snapshot, and uses only the snapshot. A getter, a proxy or a prototype cannot change a value between the check and its use, and outputs always have the declared types. Input arrays must have an own element at every index. Only indexed values count, even when a custom iterator would yield other values.
List checks use one length and read each record before the next indexed getter can overwrite it.
A hole in the text items makes the page an `error` gap. A hole in the operator, glyph or annotation lists makes it uncertain.
A `setFont` operator or a graphics state `Font` entry without its own font ID also leaves coverage partial.

Two kinds of objects exist:

| Kind | Used for | Rule |
| --- | --- | --- |
| Record | `Source`, `Anchor`, `Range`, a stored PDF extraction and its pages and spans | Any non-array object. Fields may be inherited, so class instances keep working as in 0.1.0. There is no key allowlist to bypass. |
| Plain object | options bags, confirmation choices and their `from`, W3C targets, `source` objects and selectors, the PDF identity | Prototype `Object.prototype` or `null` (object literals, `JSON.parse` output, `Object.create(null)`). Only own enumerable keys count, and snapshots have a null prototype, so neither an inherited key nor a polluted `Object.prototype` can hide from the allowlist or supply a value. |

Objects from another JavaScript realm (for example a `vm` context) have a different `Object.prototype` and are rejected as plain objects; pass `structuredClone(value)` instead.

## Residual risks

Only PDF.js 6.5.438 is exercised. Geometry is not an ink outline or a general shaping engine: complex layout, ligatures, scans and skew can require a host-supplied quad or explicit fallback. A full text layer is not proof that the page contains no unrecognized image text. `uniquenessProven` means one exact character sequence: a copy that breaks to a new line is another sequence and is not counted. PDF.js repairs some damaged files without a report, and text lost that way is not detected. The core has no password option; the [reference integration](INTEGRATION.md) shows one. Windows is not covered. Native substring search has no formal worst-case bound here. See [benchmarks](BENCHMARKS.md).
