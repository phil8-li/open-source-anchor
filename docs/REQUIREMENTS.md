# Product requirements

## Users and acceptance story

Researchers reference an exact passage across revised reports. Technical writers need links to quotations that survive inserted pages without silently adopting a changed sentence.

A cover sheet moves a quotation from page one to page two. The new revision is a candidate. A second copy makes it ambiguous. A changed passage at the old coordinates in the same revision is a conflict.

## Reference behavior

- **SA-01** Reject invalid boundaries, blank quotes, malformed Unicode and out-of-bounds ranges. Verify astral text without UTF-16 offset drift.

- **SA-02** Reject scope or document substitution. For the same revision, compare the stored position and exact text. Never relocate silently.

- **SA-03** One match in a new version is a suggestion with new coordinates. Two overlapping matches or matches on different pages are ambiguous. Zero matches are missing.

- **SA-04** Keep source extraction and user confirmation outside the resolver. The resolver result must not copy the original document.

## Compatibility baseline (0.2.0)

### SA-05 | Selector interop

Add an optional W3C Web Annotation selector adapter using page-specific resources. Keep core offsets unchanged.

Acceptance test — Round-trip a quote containing an emoji and a combining mark. Reject unknown coordinate units, page mismatches and selectors spanning resources. Document mappings to TextQuoteSelector and TextPositionSelector.

### SA-06 | PDF geometry adapter

Add a separate, optional PDF.js adapter for physical pages, rotation, crop boxes and extraction maps.

Acceptance test — Use a redistributable synthetic two-page PDF. At 0, 90, 180 and 270 degrees highlight the same occurrence. OCR-only pages return needsExtraction. Test renderer-free core installation.

### SA-07 | Reviewable relocation

Return bounded context candidates with deterministic offsets and a separate explicit confirmation operation.

Acceptance test — Never upgrade a candidate to verified on a score. Reject confirmation after a second revision. Do not include surrounding text unless requested.

## 0.3.0 acceptance checks

| Requirement | Observable outcome | Verification in checkout |
| --- | --- | --- |
| SA-08 | Missing page 2 survives human selection, JSON, W3C and verification. A duplicate, changed extraction or page limit reopens review. | `test/coverage.test.js` |
| SA-09 | Inner edges within 0.5 pt of proportional drawing origins; rotation, crop, UserUnit, RTL/TTB, explicit fallback and opt-in grapheme guard. | `test/glyph.test.js`, `test/span.test.js`, [measurements](BENCHMARKS.md) |
| SA-10 | Mixed text and scanned pages retain uncorrected bilingual text, table, date, amount, obscured stamp, confidence and uncertainty. | `test/ocr.test.js`, [fixture](../fixtures/scan.js) |
| SA-11 | Continuous spans round-trip through ordered page targets. Report unsupported and position-only conversions. | `test/span.test.js` |
| SA-12 | Revision, coverage and extraction invalidate prior decisions without erasing history or reactivating an invalidated record. | `test/coverage.test.js`, `test/ocr.test.js` |
| SA-13 | Overlay geometry tracks PDF.js canvas draws at all right-angle rotations. React stays optional. | `test/glyph.test.js`, `test/package.test.js` |
| SA-14 | Local demo exposes missing, failure/retry, human selection, rejection and duplicate review. | [interaction recipe](TESTING.md) |

## Ambiguous cases written before coding

| ID | Case | Expected behavior |
| --- | --- | --- |
| SA-05 | A quote-only `TextQuoteSelector` whose `exact` occurs twice on its page, without a prefix or suffix. | `{status: 'ambiguous'}`. The adapter never picks one. The W3C model lets a client treat every match as selected; this adapter leaves that choice to the host. |
| SA-05 | A `TextPositionSelector` written in UTF-16 code units and read as code points (or the reverse). | `{status: 'conflict'}` when the quote is present, never a silent shift. This includes a position past the page end or inside a surrogate pair in the declared unit (decided after review). Without a quote, such a position throws `invalid coordinates`. |
| SA-06 | An anchored page becomes a scan (no text operators) in the next revision. | `{status: 'needsExtraction', pages: [2]}`. The core alone would say `missing` because the page string is empty. |
| SA-06 | The same quote twice on one page, at four rotations. | The same occurrence, identical `pdf` boxes, `normalized` boxes rotated clockwise with the page. |
| SA-07 | Two exact copies in the new revision. | `ambiguous`, both listed in page and offset order; a person may confirm either one explicitly. |
| SA-07 | A candidate reviewed for revision 2 is confirmed against revision 3 with identical text. | `revision mismatch`. A review is bound to the revision it read. |
| SA-07 | A choice with only some context fields (for example `prefixTruncated` without `prefix`), or with fields inherited from a prototype. | `invalid confirmation` (decided after review). Context is all four fields or none; only own fields of a plain object count. |
| SA-06 | PDF bytes passed as a Node.js `Buffer`, as `fs.readFile` returns them. | Accepted and copied into a private plain `Uint8Array` (decided after review). |
| SA-06 | A finite page box or text quad past the largest PDF real number (3.403e38). | Extraction gives an `error` gap; `highlight` throws `invalid extraction`. No output is `Infinity` or `NaN` (decided after review). |

## Requirement-to-test matrix

`npm test` runs 71 tests in 6 files. All pass on Node.js v26.8.2, v24.2.0 and v22.23.5 (macOS arm64). Node 22 and 24 on Linux run in CI.

| ID | Status | Tests (file: test names) |
| --- | --- | --- |
| SA-01 | Pass (regression) | index.test.js: *Unicode uses code points*, *wrong boundary and invalid ranges*. test/core.test.js: *SA-01 the README example still returns the same candidate*, *SA-01 invalid boundaries, blank quotes, malformed Unicode and out-of-bounds ranges throw fixed messages*, *SA-01 hardening: null and non-object inputs throw the documented messages, not TypeErrors*, *SA-01/SA-03 property: candidates agree with a code point oracle (seeded, 400 cases)*, *hardening: each Source and Anchor field is read once, so an accessor cannot change it after validation*, *compatibility: Sources and Anchors may still be class instances or inherit fields, as in 0.1.0* |
| SA-02 | Pass (regression) | index.test.js: *reuse of version label conflicts*, *wrong boundary and invalid ranges*. test/core.test.js: *SA-02 scope or document substitution throws; same revision compares the exact range* |
| SA-03 | Pass (regression) | index.test.js: *moved page remains a suggestion*, *two matches and no match*, *overlap counts*. test/core.test.js: *SA-03 one match is a candidate, overlaps and cross-page copies are ambiguous, none is missing*, property test above |
| SA-04 | Pass (regression) | test/core.test.js: *SA-04 inputs stay unchanged and results never copy the document*. test/relocation.test.js: *inputs stay frozen and unchanged; results do not alias them* |
| SA-05 | Baseline | test/w3c.test.js (19): *ambiguous case written first…*, *round trip keeps an astral emoji and a combining mark exact in code points (the W3C rule)*, *round trip with UTF-16 code units for DOM-based tools; core offsets stay code points*, *position-only and quote-only selectors import; context is exported only on request*, *no Unicode normalization: NFC text does not match an NFD quote*, *unknown coordinate units are rejected*, *page mismatches and unknown or cross-version resources are rejected*, *selectors spanning resources or pages are rejected*, *malformed selectors are rejected with fixed messages*, *resource lists and exports are validated*, *offset helpers convert between code points and UTF-16 code units*, *inputs stay frozen and unchanged*, *property: seeded round trips in both units match a native UTF-16 oracle (500 cases)*. Review regressions: *a UTF-16 position read as code points past the page end is a conflict when a quote is present*, *sparse target arrays and repeated source arrays are invalid selectors, not spans*, *inherited fields never pass the selector allowlist, and each field is read once*, *source objects and SpecificResource metadata are validated, not ignored*, *quote-only import is linear and stops at the second match (40 000 code points, 15 000 of prefix)*, *property: quote-only import with prefix and suffix agrees with a brute-force code point oracle (seeded, 600 cases)* |
| SA-06 | Baseline | test/pdf.test.js (20): *ambiguous case written first: an OCR-only page…*, *extraction map: physical pages, labels, code point spans and deterministic output*, *the same occurrence highlights identically at 0, 90, 180 and 270 degrees*, *cropped and offset pages use the CropBox clipped to the MediaBox*, *boxes outside the visible page are reported as hidden, not dropped*, *a new revision with a rotated cover page yields a candidate…*, *page rotation is normalized and limits make truncation explicit*, *caller bytes are copied, never detached or changed*, *malformed PDFs, documents, extractions and ranges are rejected…*, *duck-typed documents: astral text maps to code point offsets…*, *optional dependency: pdfjs-dist is a dev and optional peer dependency only*, *the core, the W3C adapter and the PDF adapter module load and run without pdfjs-dist*, *the real loader returns PDF.js when it is installed*, *inputs stay unchanged across adapter calls*, *property: random ranges, rotations and crops agree with the PDF.js viewport oracle (seeded, 48 cases)*. Review regressions: *a Node.js Buffer (what fs.readFile returns) is copied into a plain Uint8Array*, *synchronous PDF.js errors and cleanup failures never leak PDF.js messages*, *sparse page labels become null, never undefined*, *coordinates past the PDF real-number limit never become Infinity or NaN*; hardening found during the fixes: *PDF.js-shaped data is read once, and a throwing getter becomes an error gap, not a leaked message*. Renderer-free install: `scripts/consumer-check.mjs` (offline install, zero packages besides this one) |
| SA-07 | Baseline | test/relocation.test.js (14): *ambiguous case written first: two exact copies are listed for review, never chosen*, *a single exact match stays a candidate with deterministic code point offsets*, *surrounding text appears only when requested and stays within maxContextChars code points*, *candidate lists are bounded and truncation is explicit*, *same revision never relocates: verified or conflict, no candidates*, *confirmation is a separate explicit step that re-verifies the exact text*, *a score or a forged verified flag never upgrades a candidate*, *confirmation is rejected after a second revision*, *mismatched coordinates, quote, scope, context or source anchor are rejected without leaking data*, *malformed options and anchors are rejected before any output*, *inputs stay frozen and unchanged; results do not alias them*, *property: relocation agrees with resolve and a brute-force code point oracle (seeded, 300 cases)*. Review regressions: *returned context is all four fields or none*, *inherited fields never pass confirmation, and each field is read once* |
| Packaging | Pass | test/package.test.js (3): *every export has a JavaScript file and a declaration file, and both are packed*, *the lockfile resolves only from the public npm registry*, *packed sources and docs contain no absolute local paths or file URLs* |

Independent oracles: SA-01/SA-03 and SA-07 compare against brute-force matching on code point arrays; SA-05 against native UTF-16 string slicing and, for quote-only import with context, a brute-force code point search; SA-06 against PDF.js's own `PageViewport.convertToViewportPoint` and a hand-derived rotation formula.

## Non-functional requirements

- Deterministic output for the same ordered JSON inputs. Reject invalid boundaries before returning results. Never change caller data.
- Core code must work offline in an unrelated Node project. No shell, server or framework should be needed to consume the API.
- Distinguish incomplete evidence from a verified success. No output authorizes a real-world action.
- Keep documented public contracts compatible. Specify migration behavior and old fixtures before introducing incompatible schema changes.
- Publish benchmark input sizes, runtime, environment, memory observations and limitations before making performance claims.
