# Open Source Anchor — engineering handoff

**State:** SA-01..SA-04 reference core plus SA-05, SA-06 and SA-07 on review branch `feat/sa-05-07`, pending human review. Package version 0.2.0, still `private`. No production readiness claim. Read [requirements](REQUIREMENTS.md) (with the requirement-to-test matrix), [architecture](ARCHITECTURE.md), [testing](TESTING.md) and [roadmap](ROADMAP.md).

**Reproduce first:** run `npm ci`, `npm test` and `node example.mjs`. Inspect [index.js](../index.js), [relocation.js](../relocation.js), [w3c.js](../w3c.js), [pdf.js](../pdf.js), the [types](../index.d.ts) and the [tests](../test/). Compare with this scenario:

A cover sheet moves a quotation from page one to page two. The new revision is a candidate. A second copy makes it ambiguous. A changed passage at the old coordinates in the same revision is a conflict.

## Results

- Original (a006a60): 6 tests pass; the example prints `{ status: 'candidate', candidate: { page: 2, start: 2, end: 3 } }`.
- Updated: 71 tests pass on Node.js 26.8.2, 24.2.0 and 22.23.5 (macOS arm64); the example prints the same first line, then one line per new milestone. The clean consumer check (offline install, README smoke test, packed example, strict NodeNext types, optional PDF.js) passes. Details and environment are in [testing](TESTING.md#results).
- Each milestone started from a failing test: null inputs (TypeError instead of `invalid document`), then missing `w3c.js`, `relocation` exports and `pdf.js`.
- The adversarial review round added 15 tests; 13 failed before their fixes, and the other 2 guard equivalence and 0.1.0 compatibility (see [testing](TESTING.md#results)). The review's 20 probes now pass or throw the intended fixed message.

## What changed

- **SA-05** `open-source-anchor/w3c`: `toSpecificResource`, `fromSpecificResource`, `pageResources`, `toUtf16Offset`, `toCodePointOffset`, `W3C_CONTEXT`. Code points by default (the W3C rule), UTF-16 on request, no normalization.
- **SA-06** `open-source-anchor/pdf`: `extractPdf`, `extractPdfBytes`, `pdfSource`, `resolvePdf`, `highlight`, `loadPdfJs`. `pdfjs-dist` 6.5.438 (Apache-2.0) is a devDependency and an optional peer dependency only. The synthetic PDF writer is `fixtures/synthetic-pdf.js`.
- **SA-07** root export: `relocate`, `confirmRelocation`.
- Core hardening: `null` or non-object arguments now throw `invalid document`, `invalid coordinates` or `invalid anchor` instead of a `TypeError`. All other results and messages are unchanged.
- Tooling: `node --test` over `index.test.js` and `test/*.test.js`, `npm run bench`, `scripts/consumer-check.mjs`, `.github/workflows/ci.yml` (Node 22 and 24), `.gitignore`, `THIRD_PARTY_NOTICES.md`.
- Review hardening (cross-family adversarial review, 3 major and 6 minor findings, all fixed):
  - SA-06 `extractPdfBytes` accepts a Node.js `Buffer`: it copies the view into a plain `Uint8Array`, and a thrown or rejected PDF.js error, a document with no pages or a failing `destroy()` never forwards a PDF.js message.
  - SA-05 quote-only import searches `prefix + exact + suffix` once and stops at the second match: linear, 2540 ms to under 1 ms on the review's input.
  - All entry points read each input field once into a snapshot, PDF.js-shaped pages and text items included. Objects with a key allowlist must be plain (no custom prototype), so inherited keys can no longer bypass `confirmRelocation` or the selector allowlists, and a getter can no longer change a value after its check.
  - SA-05 with a quote, a position off the page (past the end, or inside a surrogate pair) is `conflict`; sparse arrays are `invalid selector`; `source` objects and `id`, `purpose`, `styleClass`, `@context` are validated.
  - SA-07 context is all four fields or none. SA-06 sparse page labels give `null`; coordinates past 3.403e38 give an `error` gap or `invalid extraction`, never `Infinity`.

## Failure modes

| Area | Throws (fixed messages) | Returns (data outcomes) |
| --- | --- | --- |
| Core | `invalid document`, `invalid coordinates`, `invalid range`, `wrong document`, `invalid anchor` | `verified`, `conflict`, `candidate`, `ambiguous`, `missing` |
| SA-05 | `invalid document`, `wrong document`, `invalid anchor`, `invalid unit`, `invalid options`, `invalid resources`, `invalid selector`, `unsupported selector`, `selector spans resources`, `unknown resource`, `page mismatch`, `invalid coordinates`, `invalid range`, `version mismatch`, `stale anchor` | `anchored`, `conflict` (also a position off the page when a quote is present), `missing`, `ambiguous` |
| SA-06 | `invalid options`, `invalid PDF data`, `invalid PDF`, `invalid PDF document`, `page limit exceeded`, `invalid extraction`, `invalid document`, `wrong document`, `invalid anchor`, `invalid coordinates`, `invalid range`, `pdfjs-dist is not installed`, `pdfjs-dist failed to load` | core outcomes, `needsExtraction` (with pages), `highlighted` |
| SA-07 | `invalid document`, `wrong document`, `invalid anchor`, `invalid options`, `invalid confirmation`, `revision mismatch`, `candidate mismatch`, `context mismatch` | review with status, candidates and `truncated`; `confirmed` |

## Migration notes (0.1.0 to 0.2.0)

- No breaking change to `anchor`, `resolve`, their types or their results. Old anchors and fixtures work unchanged.
- Code that caught a `TypeError` from `null` arguments now receives an `Error` with a documented message.
- `index.d.ts` adds the named type `ResolveResult`; the inline union it replaces is identical.
- New entry points are opt-in. The `exports` map now also lists `./w3c`, `./pdf` and `./package.json`; deep imports of other files stay blocked.
- To use the PDF adapter, install `pdfjs-dist@^6.5.438` (Node 22.13+). Without it, `open-source-anchor/pdf` still loads and `extractPdf` works on any PDF.js-shaped document; only `loadPdfJs`/`extractPdfBytes` reject.
- `npm test` now uses `node --test` and needs `npm ci` for the PDF tests.
- Stricter input on the new 0.2.0 APIs (unreleased, so no released contract changes): options bags, confirmation choices, W3C targets and selectors, and the PDF identity must be plain objects (object literal, JSON or null prototype). A class instance or `Object.create(proto)` there now throws `invalid options`, `invalid confirmation`, `invalid selector` or `invalid document`. `Source` and `Anchor` keep the 0.1.0 rule: class instances work.
- A confirmation choice with one to three of the four context fields throws `invalid confirmation`; pass the candidate as `relocate` returned it, or strip all four.
- `fromSpecificResource` now rejects unknown keys on a `source` object and malformed `id`, `purpose`, `styleClass` or `@context` values, and returns `conflict` instead of throwing `invalid coordinates` when a quote is present but the position does not fit the page.

## Open limitations and residual risks

The full list is in [architecture](ARCHITECTURE.md#residual-risks).

- No live CI run exists yet. Node 22.23.5 and 24.2.0 pass locally on macOS arm64; Linux runs only in CI and Windows is untested. The workflow's `actions/checkout@v7` and `actions/setup-node@v7` tags exist (checked 2026-12-22).
- PDF boxes split each text item evenly per code point; inner edges are approximate for proportional fonts.
- PDF.js 6 drops cropped-away glyphs, so a crop change changes page text (and gives a candidate, never a silent verification).
- Right-to-left, vertical text, `/UserUnit` and encrypted PDFs are untested; only pdfjs-dist 6.5.438 is tested.
- The W3C adapter does not check grapheme cluster boundaries and does not implement `RangeSelector` or nested refinement.
- Objects from another JavaScript realm (a `vm` context) are not plain objects here; hosts pass `structuredClone(value)`.

**Next unresolved ticket:** the 0.2.0 release gate in the [roadmap](ROADMAP.md#next-not-started): a green CI run on Node 22 and 24, human review and an upstream license review. Do not merge or publish without approval.
