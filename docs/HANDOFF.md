# Engineering handoff

Version 0.5.0 is private, for review only. `main` (`f365f85`, 0.3.0) includes SA-01..14; its push workflow passed on
ubuntu-latest on 2026-12-23. SA-15 (0.4.0) and SA-16 (0.5.0) are on branches in review, SA-16 on top of SA-15. Do not rewrite or add tags. Start with [requirements](REQUIREMENTS.md), [architecture](ARCHITECTURE.md),
[migration](MIGRATION.md) and [verification](TESTING.md).

Reproduce SA-08: capture `[0,9)` of “Synthetic field report” on page 1 of v1. In v2 the second page is a scan.
Plain text checks can verify page 1 but cannot know page 2 is missing. Use `relocatePdf`, require an explicit
selection and retain the complete decision. A newly transcribed second occurrence must invalidate it.
The [demo](../demo/index.html) is served by `node demo/serve.mjs`, not opened as a local file.

Reproduce SA-15: open the file made by `layoutPdf` in `test/layout.test.js` with 0.3.0. The page shows the quotation twice,
once in a Chinese font that is not embedded, and 0.3.0 answers `uniquenessProven: true`. Then run `npm run demo` and
open `/demo/review/`; [the integration guide](INTEGRATION.md) explains each part.

Reproduce SA-16: capture “Synthetic field report” in the version that is open, then call `relocatePdf` for that same version. In
0.4.0 it lists nothing, so nothing can be confirmed. With `includeSameRevision` it lists the place; the last lines of
[the example](../example.mjs) also show the new decision after page 2 is read.

Review focus: `internal/glyphs.js` pairs text items with operators and detects lost text; `demo/review/host.js` holds the
storage contract and must never keep a password. Every decision there names `{reviewId, revision}`; do not go back to the number alone.
Also: `internal/coverage.js` handles serialization, `pdf.js` owns revalidation, `ocr.js` preserves
uncertainty, `internal/glyphs.js` rejects unsupported alignment, and `internal/span.js` enforces continuity.
The [roadmap](ROADMAP.md) tracks remaining checks. No release or production claims. Browser checks run through
Playwright only: Chromium 138 and WebKit 18.5 on macOS and Linux, Firefox 139 on Linux.

`internal/glyphs.js` must follow the font as PDF.js does: every form XObject has its own `q`/`Q` stack. Do not merge the stacks again.
It must fail closed: if the operators cannot be read, the page is uncertain. Do not return “nothing lost” from its `catch`.
`internal/annotations.js` finds annotation text that PDF.js does not draw, and must fail closed too. Both checks are needed: an
appearance can show text that the entries do not have, and the other way round.
`relocation.js` exports two functions for `pdf.js` that `index.js` must not export, because the core refuses one revision.

Known limits, not fixed: a copy that breaks to a new line is not counted; text in form fields and notes is reported as not read,
but not returned; extractions stored by 0.4.0 keep their old coverage until the file is extracted again; an embedded font without a character table gives wrong text that counts as read; lost text
inside a form that PDF.js skips, and text in a tiling pattern, are not reported; the page has no
direct way from a rejection to an unread page; geometry (spans) in a stored record is not validated until it is drawn. See
[limits](INTEGRATION.md#limits).
