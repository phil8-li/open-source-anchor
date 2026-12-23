# Changelog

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

## 0.3.0 — on main

- SA-08: extraction-bound PDF choices, independent coverage and uniqueness, explicit selection and revalidation.
- SA-09: glyph-aware highlights, flagged uniform fallback, UserUnit scaling and optional grapheme-safe export.
- SA-10..12: local uncorrected OCR, continuous page spans, W3C profiles and immutable invalidation history.
- SA-13..14: optional PDF.js and React viewer surfaces and a local review desk with synthetic inputs.
- Updated installed documentation, strict consumer checks and Node matrix. See [migration](docs/MIGRATION.md).

## 0.2.0 — baseline on main

Page-specific W3C selectors, optional PDF.js extraction and explicit text relocation. No tag added here.

## 0.1.0

Exact page-local references and code-point resolution.
