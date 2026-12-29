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

## 0.4.0 acceptance checks

### SA-15 | Review reference integration

Build a review reference integration on the public PDF entry points. Keep the chosen occurrence and the coverage of the
whole document separate. Identity, storage, permissions and OCR quality stay with the host.

| Behavior | Observable outcome | Verification in checkout |
| --- | --- | --- |
| Save and reload | The JSON record gives the same decision after a restart and a page reload. | `test/review-host.test.js`, `scripts/review-check.mjs` |
| Changed extraction or removed page, same label | The choice is reopened with a reason. Opening the old file does not revive it. | same |
| Stale and concurrent confirmation | One write wins. The other gets `conflict`, writes nothing and must review again. A write that does not say what the person saw is a conflict too. | same, including 150 seeded interleavings of three tabs |
| Review deleted in another tab | An old tab gets `conflict`, also when a new review started at the same revision number. The page says the review was deleted. | same |
| Rejection, then new text or a new version | The rejection is invalidated with a reason, and the matches are open for review. The same or a rotated file keeps it. | same |
| Invalid extraction, quotation or identity | Refused before anything is written. | `test/review-host.test.js` |
| OCR adds a duplicate | The local choice on partial coverage is kept until page 2 is read, then reopened. Both copies are listed. | same |
| Rotation | At 0, 90, 180 and 270 degrees the decision stays and the overlay follows the page. | same, `test/layout.test.js` |
| Mixed Chinese and English table, vertical text, fallback fonts | Boxes follow the declared widths. Substitute fonts, OCR boxes and unknown widths are marked approximate. | `test/layout.test.js`, [ink measurement](BENCHMARKS.md#highlight-and-painted-ink) |
| Text that cannot be read | A font PDF.js cannot load, or text in an annotation, makes the page uncertain. Uniqueness is not proven. The check follows the current font through `q`/`Q`, form XObjects (each with its own `q`/`Q` stack) and `gs`; an unused font does not count. If PDF.js never ends a form, the font is unknown and a font that failed to load makes the page uncertain. | `test/layout.test.js`, including 200 seeded files checked against PDF.js with the character maps |
| Encrypted, unsupported, damaged and empty files | A recovery state with one next action and no renderer message. | `test/review-host.test.js`, `scripts/review-check.mjs` |
| Password | Not in results, storage, console, page or address after the call. PDF.js is released. Text typed but not used is cleared, and a password goes only to the file that asked. | same |
| Change in another tab during a recovery screen | The recovery message stays. When the review is back, the page asks to load the latest state. | `scripts/review-check.mjs` |
| Keyboard | The next step is a button. Focus moves to a visible control after every action. | `scripts/review-check.mjs` |

## 0.5.0 acceptance checks

### SA-16 | Review inside one revision

A person confirms a passage in the version it was selected from, and decides again when the reading of that version changes.
No invented version label.

| Behavior | Observable outcome | Verification in checkout |
| --- | --- | --- |
| First confirmation | With `includeSameRevision` the list holds the selected place. The decision is valid, survives JSON and names the real version. | `test/same-revision.test.js`, [example](../example.mjs) |
| New decision | After page 2 is read and holds a copy, the old decision reopens. The plain and the saved anchor list both places. | same |
| Same checks | A changed candidate, one from an earlier reading, one for another place and a page over a limit are refused. | same, `test/coverage.test.js` |
| Doubtful OCR | Such a place can be chosen. The result says `partial`. | `test/same-revision.test.js` |
| Old calls | Without the option every result is the same. The core lists nothing inside one revision. | same, `test/relocation.test.js` |
| Stored decisions | Decisions stored by 0.3.0 and 0.4.0 are valid in any key order, after a new extraction, and when only the geometry changed. | `test/same-revision.test.js` with two stored files |
| Text in annotations, drawn or only held in the file; failed operator list or annotations | The page is uncertain. Nothing on it is called unique or missing. | `test/layout.test.js` |
| Highlights on a page with annotations | As exact as without them. | same |
| Malformed OCR evidence | `invalid extraction`, never another error. | `test/ocr.test.js` |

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

| SA-15 | A page has readable text and also text in a font PDF.js could not load. | The page stays `extracted` so the readable text can be cited, and it is uncertain so nothing is called unique. A gap would hide readable text; `complete` would be false. |
| SA-16 | The label of a version was reused for other text, and the quotation is now at another place. | With the option it is a `candidate` at the new place. Without it, `conflict` as before. |
| SA-16 | A saved decision that no longer holds is passed with the option. | A review with candidates, not `reopenReview`. The reasons come from `revalidatePdfConfirmation`. |
| SA-15 | A form field shows only white space. | The page stays complete. A check mark counts as text, also when it is drawn with lines: it is visible, and the page text does not have it. |
| SA-15 | A link has a description for assistive technology that repeats the quotation. | The page stays complete. PDF/UA asks for such a description on every link, and no reader paints it. |
| SA-15 | A note is hidden, or not for the screen. | The page stays complete, as when PDF.js draws the page. |
| SA-15 | The file was only rotated and the label did not change. | The decision stays valid because the text is the same. The stored geometry is replaced. |
| SA-15 | Two tabs confirm the same candidate at the same moment. | One is saved. The other is still a conflict: that person did not see the saved state. |
| SA-15 | A person rejected every match while page 2 was unread, and OCR then reads page 2. | The rejection is invalidated. Nobody has judged the text of page 2. |

## Requirement-to-test matrix

`npm test` runs 156 tests in 13 files. An earlier suite of 150 tests passed on Node.js 22.12.0, 22.23.5 and 24.22.3 (macOS arm64). For 0.3.0, CI passed on
ubuntu-latest with Node.js 22.12.0, 22 and 24 on 2026-12-23. CI has the same steps for 0.5.0 and runs when the branch is pushed.

| ID | Status | Tests (file: test names) |
| --- | --- | --- |
| SA-01 | Pass (regression) | index.test.js: *Unicode uses code points*, *wrong boundary and invalid ranges*. test/core.test.js: *SA-01 the README example still returns the same candidate*, *SA-01 invalid boundaries, blank quotes, malformed Unicode and out-of-bounds ranges throw fixed messages*, *SA-01 hardening: null and non-object inputs throw the documented messages, not TypeErrors*, *SA-01/SA-03 property: candidates agree with a code point oracle (seeded, 400 cases)*, *hardening: each Source and Anchor field is read once, so an accessor cannot change it after validation*, *compatibility: Sources and Anchors may still be class instances or inherit fields, as in 0.1.0* |
| SA-02 | Pass (regression) | index.test.js: *reuse of version label conflicts*, *wrong boundary and invalid ranges*. test/core.test.js: *SA-02 scope or document substitution throws; same revision compares the exact range* |
| SA-03 | Pass (regression) | index.test.js: *moved page remains a suggestion*, *two matches and no match*, *overlap counts*. test/core.test.js: *SA-03 one match is a candidate, overlaps and cross-page copies are ambiguous, none is missing*, property test above |
| SA-04 | Pass (regression) | test/core.test.js: *SA-04 inputs stay unchanged and results never copy the document*. test/relocation.test.js: *inputs stay frozen and unchanged; results do not alias them* |
| SA-05 | Baseline | test/w3c.test.js (19): *ambiguous case written first…*, *round trip keeps an astral emoji and a combining mark exact in code points (the W3C rule)*, *round trip with UTF-16 code units for DOM-based tools; core offsets stay code points*, *position-only and quote-only selectors import; context is exported only on request*, *no Unicode normalization: NFC text does not match an NFD quote*, *unknown coordinate units are rejected*, *page mismatches and unknown or cross-version resources are rejected*, *selectors spanning resources or pages are rejected*, *malformed selectors are rejected with fixed messages*, *resource lists and exports are validated*, *offset helpers convert between code points and UTF-16 code units*, *inputs stay frozen and unchanged*, *property: seeded round trips in both units match a native UTF-16 oracle (500 cases)*. Review regressions: *a UTF-16 position read as code points past the page end is a conflict when a quote is present*, *sparse target arrays and repeated source arrays are invalid selectors, not spans*, *inherited fields never pass the selector allowlist, and each field is read once*, *source objects and SpecificResource metadata are validated, not ignored*, *quote-only import is linear and stops at the second match (40 000 code points, 15 000 of prefix)*, *property: quote-only import with prefix and suffix agrees with a brute-force code point oracle (seeded, 600 cases)* |
| SA-06 | Baseline | test/pdf.test.js (21): *ambiguous case written first: an OCR-only page…*, *extraction map: physical pages, labels, code point spans and deterministic output*, *the same occurrence highlights identically at 0, 90, 180 and 270 degrees*, *cropped and offset pages use the CropBox clipped to the MediaBox*, *boxes outside the visible page are reported as hidden, not dropped*, *a new revision with a rotated cover page yields a candidate…*, *page rotation is normalized and limits make truncation explicit*, *caller bytes are copied, never detached or changed*, *malformed PDFs, documents, extractions and ranges are rejected…*, *duck-typed documents: astral text maps to code point offsets…*, *optional dependency: pdfjs-dist is a dev and optional peer dependency only*, *the core, the W3C adapter and the PDF adapter module load and run without pdfjs-dist*, *the real loader returns PDF.js when it is installed*, *inputs stay unchanged across adapter calls*, *property: random ranges, rotations and crops agree with the PDF.js viewport oracle (seeded, 48 cases)*. Review regressions: *a Node.js Buffer (what fs.readFile returns) is copied into a plain Uint8Array*, *synchronous PDF.js errors and cleanup failures never leak PDF.js messages*, *sparse page labels become null, never undefined*, *coordinates past the PDF real-number limit never become Infinity or NaN*; hardening found during the fixes: *PDF.js-shaped data is read once, and a throwing getter becomes an error gap, not a leaked message*, *PDF methods are read once and each text item, page and span is copied before the next getter*. Renderer-free install: `scripts/consumer-check.mjs` (offline install, zero packages besides this one) |
| SA-07 | Baseline | test/relocation.test.js (14): *ambiguous case written first: two exact copies are listed for review, never chosen*, *a single exact match stays a candidate with deterministic code point offsets*, *surrounding text appears only when requested and stays within maxContextChars code points*, *candidate lists are bounded and truncation is explicit*, *same revision never relocates: verified or conflict, no candidates*, *confirmation is a separate explicit step that re-verifies the exact text*, *a score or a forged verified flag never upgrades a candidate*, *confirmation is rejected after a second revision*, *mismatched coordinates, quote, scope, context or source anchor are rejected without leaking data*, *malformed options and anchors are rejected before any output*, *inputs stay frozen and unchanged; results do not alias them*, *property: relocation agrees with resolve and a brute-force code point oracle (seeded, 300 cases)*. Review regressions: *returned context is all four fields or none*, *inherited fields never pass confirmation, and each field is read once* |
| SA-08, SA-12 | Pass | test/coverage.test.js (9), test/ocr.test.js: *OCR can reveal a duplicate; invalidations are append-only and do not reactivate prior decisions*, *an OCR confidence change alone invalidates a complete decision even with identical text* |
| SA-09, SA-13 | Pass | test/glyph.test.js (5), test/layout.test.js: *a vertical run is centered on its origin…*, *every cell of a mixed Chinese and English table…*, *letter spacing and merged runs still decline precision…*, *painted ink of single characters stays inside its highlight…*, *what an annotation draws does not change how exact the highlights…* |
| SA-10 | Pass | test/ocr.test.js (7), including rejection of incomplete quads before a page is accepted |
| SA-11 | Pass | test/span.test.js (4) |
| SA-14 | Pass, in a browser | `scripts/review-check.mjs`: *playground*, *playground-svg* |
| SA-16 | Pass | test/same-revision.test.js (8) |
| SA-15 | Pass | test/review-host.test.js (27), test/layout.test.js (22). In a browser: `scripts/review-check.mjs`, `scripts/overlay-error.mjs` |
| Packaging | Pass | test/package.test.js (5): *every export has a JavaScript file and a declaration file, and both are packed*, *the lockfile resolves only from the public npm registry*, *packed sources and docs contain no absolute local paths or file URLs*, *README install command names the current packed version*, *the demo server answers for every module that its pages import* |

Independent oracles: SA-01/SA-03 and SA-07 compare against brute-force matching on code point arrays; SA-05 against native UTF-16 string slicing and, for quote-only import with context, a brute-force code point search; SA-06 against PDF.js's own `PageViewport.convertToViewportPoint` and a hand-derived rotation formula.

## Non-functional requirements

- Deterministic output for the same ordered JSON inputs. Reject invalid boundaries before returning results. Never change caller data.
- Core code must work offline in an unrelated Node project. No shell, server or framework should be needed to consume the API.
- Distinguish incomplete evidence from a verified success. No output authorizes a real-world action.
- Keep documented public contracts compatible. Specify migration behavior and old fixtures before introducing incompatible schema changes.
- Publish benchmark input sizes, runtime, environment, memory observations and limitations before making performance claims.
