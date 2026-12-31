# Changelog

## Unreleased

### Added

- Default Class-A PDF coverage safeguards (`incompleteText: true` on garbled/unmapped glyphs including control characters, `U+FFFD`, noncharacters, in-word PUA characters, misplaced Indic vowel signs/viramas, and swapped Arabic/Hebrew multi-letter glyphs; unbalanced `BT`/`ET` text blocks; hidden PDF 1.5 Optional Content Group layers; XFA-only dynamic forms; and visible `/Subtype /Redact` annotations).
- Opt-in PDF options (all off by default to preserve `extractionId` compatibility on clean files): `evidence: 'off' | 'report' | 'strict'`, `mergedRuns: boolean`, `annotationText: boolean` on `extractPdfBytes` / `extractPdf`; `layoutCopies: boolean` on `relocatePdf` / `relocatePdfBatch` / `computeReviewState`; and `inferredSpaces: boolean` on `relocatePdfReflow` / `computeReviewState`.
- Structured `error.code` (`'passwordRequired' | 'invalidPdf'`) on `InvalidPdfError` thrown by `extractPdfBytes`.
- 30-file real-engine PDF evaluation corpus and runner (`eval/real-files/`, `scripts/eval-real-files.mjs`, excluded from the packed npm tarball); see the [30-file real-engine report](https://github.com/phil8-li/open-source-anchor/blob/main/eval/real-files/REPORT.md).

### Fixed

- `confirmPdfRelocation` now throws `'invalid options'` when `action` contains an unknown key (such as `includeSameRevision: true`) instead of returning `reopenReview` with `humanSelectionRequired`.
- Reflow review finds a word whose Arabic or Hebrew letters are stored as one presentation-form character (such as `U+FEFB` lam-alef, `U+FDF2` or `U+FB4F`), with the transform `'ligature'`.
- `applyOcrResults` removes `inferredSpaces` and `evidence` from a page whose text it replaces.
- An error object that cannot be read still gives the fixed `'invalid PDF'` message.
- Older confirmations survive relocation when the quote matches and PDF revalidation succeeds.
- Unchanged extraction updates preserve pending and completed OCR, matches and the current page. Document switches and omitted React callbacks no longer reuse old handlers.
- Changing document identity without a replacement source clears the old review. Unreadable extractions show a fixed error.
- Review inputs are copied before use. Empty glyph cells fall back to approximate highlights.
- The static demo includes transitive imports. All example confirmations wait for a selection. Packaged requirements omit test counts.

### Changed

- Rejections without a stored reference now reopen because a reused quote ID alone cannot identify the rejected text.

## 0.5.0 — private review build

- Added: reflow-tolerant relocation suggestions (`relocateReflow`, `confirmReflow` on `open-source-anchor`;
  `relocatePdfReflow`, `confirmPdfReflow`, `revalidatePdfReflow` on `open-source-anchor/pdf`) across line breaks,
  hyphenation, ligatures, running headers/footers, footnotes, and repagination while preserving exact per-page
  code-point segments, strictly blocking joins across unread/uncertain pages, and requiring explicit human confirmation
  (never claiming `verified` or `uniquenessProven: true`).
- Added: drop-in zero-dependency review viewer (`computeReviewState`, `createReviewViewer`, `VIEWER_CSS` in
  `open-source-anchor/viewer`; SSR-safe `<ReviewViewer>` in `open-source-anchor/react`) with multi-quote exact and
  reflow review, prominent unread-page banners, full keyboard operation, light/dark themes, reduced motion, and a
  minimal `/demo/dropin/` example.
- Added: single-pass batch verification and relocation (`resolveBatch`, `relocateBatch` in `open-source-anchor`;
  `resolvePdfBatch`, `relocatePdfBatch`, `revalidatePdfBatch` in `open-source-anchor/pdf`; see [docs/BATCH.md](docs/BATCH.md)).
- Improved: PDF highlight geometry now measures letter/word/horizontal spacing (`Tc`, `Tw`, `Tz`), `TJ` kerning, whole
  ligatures, pure monotonic RTL runs, and vertical `/W2` glyph origins (`positions` and `shifts` on `PdfSpan`), while
  explicitly reporting `precisionReason` (`split-ligature`, `mixed-direction`, `rotated-glyph`, `unsupported-font`,
  `unmatched-text`, `no-glyph-data`) for unsupported sub-glyph or bidi layouts.
- Added: root entry point (`open-source-anchor`) now exports `toUtf16Offset` and `toCodePointOffset`, sharing the same
  implementation and declarations with `open-source-anchor/w3c`.
- Changed: excluded internal contributor files (`AGENTS.md` and `docs/HANDOFF.md`) from the packed npm tarball by
  listing public docs explicitly in `package.json`, and updated `README.md` links to point to GitHub.
- Changed: moved `README.md` quick-start and installation instructions ahead of code snippets, added UTF-16 offset
  conversion to the first runnable example, and extended `scripts/consumer-check.mjs` to execute the verbatim
  quick-start install and first example inside a fresh empty directory.
- Added: `scripts/render-og.mjs` (zero new dependencies, supports `--playwright` and `--check`) to generate
  `site/og.png` (1200x630) from `site/og.svg`, and regenerated the stale `site/og.png` with the updated test count.
- Added: characterization tests in `test/unread-resolve.test.js` documenting current `resolve` and same-revision
  `resolvePdf` behavior when another page is unread (`noText` or `incompleteText`).
- Fixed: OCR rejects a quad with missing coordinates before accepting the page. Previously the error surfaced only
  during highlighting. A stored quad with inherited coordinates also fails validation when highlighted.
- Fixed: array entries inherited from a prototype or supplied only by an iterator no longer fill gaps in page,
  span, coverage or selector lists. Missing PDF text items cause an `error` gap. Sparse operator, glyph or
  annotation lists leave the page uncertain.
- Fixed: changing array lengths could let stale spans verify or bypass W3C list checks. Each record is read
  before the next entry can overwrite it, including PDF annotations, glyphs and OCR results.
- Fixed: a missing font ID in a text or graphics state operator now leaves coverage partial.
- SA-16: `relocatePdf(..., {includeSameRevision: true})` also lists the matches inside the version the quotation came from, and
  `confirmPdfRelocation` accepts them. A passage can be confirmed where it was selected, and again after the reading changed.
- Fixed: text that a page shows in a form field, a note or a stamp was not reported as missing from the page text, so a match
  could be called unique, or `missing`, wrongly. Such a page now has `incompleteText: true`. This includes a field without an
  appearance, or with an old one, and the comment of a sticky note, a highlight or a stamp, which PDF.js does not draw.
- Fixed: a form field, a note or a stamp on a page made the highlights on the page text approximate.
- Fixed: if the operator list or the annotations of a page fail or are malformed, the page is no longer counted as completely read.
- Fixed: malformed OCR evidence in a stored extraction could throw a `TypeError` or be accepted. It is `invalid extraction` now.
- Checking many decisions against one extraction reads each page once. See the [measurement](docs/BENCHMARKS.md#check-many-decisions).
- Reference integration: a review is found again when a store changes the order of keys; what is stored is exactly what was
  checked; a page that can no longer be opened does not destroy the review or stop the page; a file read only up to a limit is
  refused with a reason; the next step is always a page that can be read.
- Documents: one exact match does not count a copy that breaks to a new line.

## 0.4.0 — private review build

- SA-15: reference integration in `demo/review/` on the public entry points, with an [integration guide](docs/INTEGRATION.md).
- Fixed: a page with text in a font PDF.js could not load was reported as completely read, so a match could be called
  unique while a second copy was visible. Such a page now has `incompleteText: true` and counts as uncertain.
- The lost-text check follows the font through `q`/`Q`, form XObjects and `gs`. An unused font that failed to load does not
  make a page incomplete, and a font set with `gs` is not missed. Each form has its own `q`/`Q` stack, as in PDF.js, so an
  extra `Q` in a form cannot hide lost text on the page or report text that was not lost.
- Reference integration, after review: a typed password is cleared when it is not used and goes only to the file that asked;
  a rejection does not cover text or a version that was not on screen; decisions name `{reviewId, revision}`, so a tab that
  saw a deleted review cannot decide on the next one; `open` refuses invalid input before it writes; a state loaded from
  another tab is marked approximate; the password form no longer shows in other recovery states; a
  change in another tab does not replace the message of a recovery screen and is shown when the review is back; `open()` and
  `openPdf()` without input return a recovery state.
- Fixed: highlights on vertical text were shifted sideways by 0.3 to 0.45 of the font size with the tested font metrics.
- Changed: table cells, columns and vertical runs use the font's widths instead of the approximate uniform split.
- Changed: `applyOcrResults` accepts a transcript for a page with `incompleteText`.
- The demo server uses the PDF.js legacy build. With the modern build the playground fell back to SVG in Chromium 138 and WebKit 18.5.
- New fixtures: an embedded Chinese and Latin font subset (SIL OFL 1.1), vertical text and an AES-256 encrypted file.

See [migration](docs/MIGRATION.md) for the one changed assertion.

## 0.3.0

- SA-08: extraction-bound PDF choices, independent coverage and uniqueness, explicit selection and revalidation.
- SA-09: glyph-aware highlights, flagged uniform fallback, UserUnit scaling and optional grapheme-safe export.
- SA-10..12: local uncorrected OCR, continuous page spans, W3C profiles and immutable invalidation history.
- SA-13..14: optional PDF.js and React viewer surfaces and a local review desk with synthetic inputs.
- Updated installed documentation, strict consumer checks and Node matrix. See [migration](docs/MIGRATION.md).

## 0.2.0 — baseline on main

Page-specific W3C selectors, optional PDF.js extraction and explicit text relocation. No tag added here.

## 0.1.0

Exact page-local references and code-point resolution.
