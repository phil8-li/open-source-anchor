# Architecture

## Contract

[Declarations](../index.d.ts) describe input and output fields. The pure entry point is [index.js](../index.js). Start with [the runnable consumer](../example.mjs).

anchor(source, range) validates and captures a quote. resolve(anchor, source) checks scope and source ID before resolving. A same-version check compares the exact range. Another version searches for overlapping exact occurrences and returns candidate, ambiguous or missing. No mutation. Provider version labels must identify immutable snapshots.

Each page is a separate string. Physical pages start at 1. Offsets count Unicode code points, zero based, end exclusive. No normalization, OCR, grapheme conversion or cross-page match. Verification covers only that local text range. Search cost depends on the native substring implementation. Quotes may be sensitive. Never log them by default.

## Modules

| File | Entry point | Role |
| --- | --- | --- |
| `index.js`, `index.d.ts` | `open-source-anchor` | `anchor`, `resolve` (SA-01..SA-04); re-exports SA-07 |
| `relocation.js` | (root) | `relocate`, `confirmRelocation` (SA-07) |
| `w3c.js`, `w3c.d.ts` | `open-source-anchor/w3c` | W3C selector adapter (SA-05) |
| `pdf.js`, `pdf.d.ts` | `open-source-anchor/pdf` | PDF.js geometry adapter (SA-06) |
| `internal/text.js` | none (hidden by `exports`) | input snapshots (`readSource`, `readAnchor`, `ownFields`, `readOptions`), fixed-message errors, code point and UTF-16 helpers, bounded occurrence search |
| `fixtures/synthetic-pdf.js` | none | synthetic PDF 1.4 writer used by tests and the example |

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

Not mapped: grapheme cluster checks (the core does not convert graphemes), HTML/XML text normalization (the host extracts page text), `RangeSelector` and nested refinement.

## SA-06 PDF geometry

`extractPdf(pdfDocument)` reads any object shaped like a PDF.js `PDFDocumentProxy`; `extractPdfBytes(bytes)` opens a private copy of the bytes with the PDF.js legacy build (`isEvalSupported: false`, `disableFontFace: true`, `verbosity: 0`) and destroys it afterwards.

- Bytes. Any `Uint8Array` works, including a Node.js `Buffer` from `fs.readFile`. The adapter copies exactly the caller's view into a new plain `Uint8Array` (PDF.js refuses `Buffer` and may detach what it receives; `Buffer#slice` would share memory and stay a `Buffer`). `getDocument()` runs inside the same `try` as the loading promise, so a thrown or rejected PDF.js error, or a document with no pages, is `invalid PDF`. A failing `destroy()` is ignored: cleanup cannot replace the result or forward a PDF.js message.

- Physical pages. Page `n` of the map is PDF page `n`. `/PageLabels` values appear as `label` and are never used for addressing. Labels are copied, and a list with a hole or a non-string gives `null` for every page.
- Text. Items in PDF.js order with `disableNormalization: true`; each item's `str` is appended, and `hasEOL` adds one `\n`. Each page and text item is read once, inside a `try`: anything a PDF.js-shaped object throws (also from a getter) becomes an `error` gap, and its message is not forwarded. Spans give each item's code point range and a text-direction quad. Font IDs are not stored, so the map is the same on every load.
- Coordinates. `pdf` boxes are PDF user space (points, origin bottom-left, before `/Rotate`) and do not depend on rotation. `view` is the CropBox clipped to the MediaBox, as PDF.js reports it. `normalized` boxes are fractions of the displayed page after the crop and `/Rotate`, origin top-left: for `view = [x1, y1, x2, y2]`, rotation 0 maps a point to `(x - x1, y2 - y)`, 90 to `(y - y1, x - x1)`, 180 to `(x2 - x, y - y1)`, 270 to `(y2 - y, x2 - x)`, divided by the displayed width and height. Tests compare this with PDF.js `PageViewport`.
- Glyph positions. PDF.js reports no per-glyph widths, so inside one item the advance is split evenly per code point. Item edges are exact; inner edges are an approximation for proportional fonts. Box height uses the font ascent and descent from PDF.js styles (defaults 0.8 and −0.2).
- Crop. PDF.js 6 drops glyphs whose origin lies outside the crop, so cropped-away text is not in `text`. A glyph it keeps can still overhang the crop: `visibility` is `visible`, `partial` or `hidden`.
- Gaps. A page with no text or only white space (a scan), a page over `maxCharsPerPage`, a page past `maxPages`, malformed text or a PDF.js error becomes `status: 'needsExtraction'` with `reason` `noText`, `limit`, `malformedText` or `error`, and is listed in `needsExtraction`. `resolvePdf` returns `{status: 'needsExtraction', pages}` whenever the outcome depends on such a page; `ambiguous` stays ambiguous. `pdfSource` gives those pages `''` so physical page numbers stay aligned.
- Limits. `maxPages` 1..100000 (default 1000), `maxCharsPerPage` 1..10000000 (default 1000000), documents over 100000 pages throw `page limit exceeded`.
- Number range. Every page box and text quad coordinate must be within ±3.403e38, the largest PDF real number (ISO 32000-1, Annex C). That bound keeps every sum, difference and ratio in `highlight` finite. Extraction turns a page box or item quad outside it into an `error` gap; `highlight` throws `invalid extraction` for a stored extraction outside it. Rounding returns values past 2^53 unchanged (they have no fraction left), so it cannot overflow.

Untested: vertical (`ttb`) and right-to-left text geometry, `/UserUnit`, encrypted PDFs (they throw `invalid PDF`), pdfjs-dist versions other than 6.5.438.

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

Adapters follow the same rules: page IRIs are compared as strings and never fetched; PDF.js receives bytes, never a URL; PDF.js error details are not forwarded (`invalid PDF`). Candidates carry context only on request. `confirmRelocation` is the only path from a candidate to a verified anchor, and the host must call it only after a person decided.

## Reading inputs

Every entry point reads each input field once into a private snapshot, validates the snapshot, and uses only the snapshot. A getter, a proxy or a prototype cannot change a value between the check and its use, and outputs always have the declared types. Two kinds of objects exist:

| Kind | Used for | Rule |
| --- | --- | --- |
| Record | `Source`, `Anchor`, `Range`, a stored PDF extraction and its pages and spans | Any non-array object. Fields may be inherited, so class instances keep working as in 0.1.0. There is no key allowlist to bypass. |
| Plain object | options bags, confirmation choices and their `from`, W3C targets, `source` objects and selectors, the PDF identity | Prototype `Object.prototype` or `null` (object literals, `JSON.parse` output, `Object.create(null)`). Only own enumerable keys count, and snapshots have a null prototype, so neither an inherited key nor a polluted `Object.prototype` can hide from the allowlist or supply a value. |

Objects from another JavaScript realm (for example a `vm` context) have a different `Object.prototype` and are rejected as plain objects; pass `structuredClone(value)` instead.

## Residual risks

Known and accepted after the cross-family adversarial review. Each one is a limitation, not a silent wrong answer.

- Environments. Tests pass on Node.js v26.8.2, v24.2.0 and v22.23.5 on macOS arm64. Linux runs only in CI, Windows is untested, and no live GitHub Actions run exists yet. The workflow's `actions/checkout@v7` and `actions/setup-node@v7` tags exist (GitHub API, 2026-12-22); the first live run is part of the release gate.
- Glyph boxes. Inside one PDF.js text item the advance is split evenly per code point, so inner box edges are approximate for proportional fonts. Item edges are exact.
- PDF coverage. Right-to-left (`rtl`) and vertical (`ttb`) text geometry, `/UserUnit` scaling and encrypted PDFs (they throw `invalid PDF`) have no automated tests, and only pdfjs-dist 6.5.438 is exercised.
- W3C scope. No grapheme cluster check (a range may split `e\u0301` or a ZWJ sequence), no `RangeSelector` and no nested `refinedBy`.
- Search cost. Quote search uses V8's native `indexOf`. It is linear on the measured worst cases (see [testing](TESTING.md#benchmark)), but V8 gives no formal bound for every pattern.
