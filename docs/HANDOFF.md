# Engineering handoff

Version 0.3.0 is private, for review only. Baseline `368c1ae` already includes SA-01..07. Review
`feat/sa-08-coverage-aware-pdf-relocation` first, then its child `feat/sa-09-14-glyphs-ocr-w3c-viewer`.
Do not rewrite or add tags. Start with [requirements](REQUIREMENTS.md), [architecture](ARCHITECTURE.md),
[migration](MIGRATION.md) and [verification](TESTING.md).

Reproduce SA-08: capture `[0,9)` of “Synthetic field report” on page 1 of v1. In v2 the second page is a scan.
Plain text checks can verify page 1 but cannot know page 2 is missing. Use `relocatePdf`, require an explicit
selection and retain the complete decision. A newly transcribed second occurrence must invalidate it.
The [demo](../demo/index.html) is served by `node demo/serve.mjs`, not opened as a local file.

Review focus: `internal/coverage.js` handles serialization, `pdf.js` owns revalidation, `ocr.js` preserves
uncertainty, `internal/glyphs.js` rejects unsupported alignment, and `internal/span.js` enforces continuity.
The [roadmap](ROADMAP.md) tracks remaining checks. No release, browser compatibility or production claims.
