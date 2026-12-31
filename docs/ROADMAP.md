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

- Measure complex shaping, split ligatures, and mixed-direction runs beyond the glyph cells supported by default and `mergedRuns: true`.
- Rotated Latin inside vertical lines.
- Interactive anchoring and highlighting directly inside form fields and notes (beyond read-only `annotationText: true` extraction).
- Extend reflow and real-engine evaluation to additional layouts and PDF producers (matches remain human-reviewed suggestions).
- Detect silent content-stream cuts that land cleanly between complete `BT`/`ET` text blocks and other silent PDF.js repairs, plus plausible wrong `/ToUnicode` mappings outside Indic scripts.
- Review with real screen readers, native Safari, and Firefox on macOS and Windows.

Define persistence and identity policy in the consuming product, not in the core. OCR quality is a host concern.
