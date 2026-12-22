# Delivery sequence

Reference baseline: SA-01 through SA-04. See [requirements](REQUIREMENTS.md) for acceptance details and the requirement-to-test matrix.

1. **SA-05 | Selector interop** (implemented on review branch `feat/sa-05-07`, pending review). Add an optional W3C Web Annotation selector adapter using page-specific resources. Keep core offsets unchanged.

2. **SA-06 | PDF geometry adapter** (implemented on review branch `feat/sa-05-07`, pending review). Add a separate, optional PDF.js adapter for physical pages, rotation, crop boxes and extraction maps.

3. **SA-07 | Reviewable relocation** (implemented on review branch `feat/sa-05-07`, pending review). Return bounded context candidates with deterministic offsets and a separate explicit confirmation operation.

**Review hardening** (done on `feat/sa-05-07`, pending review): every critical, major and minor finding of the cross-family adversarial review is fixed with a minimized regression test (Buffer input, linear quote-only import, plain-object allowlists and single reads, off-page positions as conflicts, all-or-none context, sparse arrays, source and metadata validation, sparse page labels, the PDF number range). The accepted residual risks are listed in [architecture](ARCHITECTURE.md#residual-risks).

Keep milestones independently reviewable. A release requires a clean packed consumer, test matrix, upstream license review and human approval. A later milestone must not silently change the previous contract.

## Next (not started)

4. **Release gate for 0.2.0** (next unresolved ticket). A green live CI run on Node 22 and 24 (both already pass locally on macOS), a human review of this branch, and an upstream license review of the optional PDF.js peer. No release or publication without approval.

5. **Proposal: glyph-accurate PDF boxes.** Replace the even per-code-point split inside a PDF.js text item with glyph advances (for example from the standard 14 font metrics or a host-provided measure function). Acceptance: inner box edges within 0.5 pt of the rendered glyphs on a synthetic proportional-font fixture.

6. **Proposal: grapheme-safe selector export.** An opt-in check that refuses W3C exports whose range splits a grapheme cluster (the W3C model says selections should not), using `Intl.Segmenter`. Acceptance: `e\u0301`, flags and ZWJ sequences.

7. **Proposal: right-to-left and vertical PDF text.** Fixtures and geometry tests for `dir: 'rtl'` and vertical writing, which the adapter handles but does not yet test.
