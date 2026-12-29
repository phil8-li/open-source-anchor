# Delivery sequence

- Baseline: SA-01..07, plain text, page selectors, extraction and human relocation.
- Then: SA-08, local confirmation versus complete coverage.
- 0.3.0 added SA-09..14, measured advances, local OCR, spans, decision history, viewer and demo.
- 0.4.0 added SA-15, the reference integration.
- 0.5.0 added SA-16, review inside one version. `main` includes SA-01..16 at 0.5.0.

## Before release

Keep `private: true`. Human review must check the optional peer licenses, minimum Node matrix, installed
consumer, [benchmarks](BENCHMARKS.md) and keyboard/mobile behavior. No version tags or publication here.

## Open work

- Measure complex shaping, ligatures, adjusted letter spacing and right-to-left ink. They still use the approximate split.
- Vertical text with its own origin table (`/W2`) and rotated Latin inside vertical lines.
- Read the text of form fields and notes instead of only reporting that it was not read.
- Offer a separate search that ignores line breaks. It must stay a suggestion, never a proof.
- Detect text lost when PDF.js repairs a damaged page without a report.
- Review with real screen readers, native Safari, and Firefox on macOS and Windows.

Define persistence and identity policy in the consuming product, not in the core. OCR quality is a host concern.
