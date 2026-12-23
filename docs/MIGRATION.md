# Migrating from 0.2.0

- Keep `anchor`, `resolve`, `relocate`, `confirmRelocation` and `pdfSource` for plain text. The projection of a
  missing PDF page is still `''`. An old plain anchor has **no evidence of PDF coverage**. Do not infer a
  complete extraction or carry an old approval forward. Re-extract the PDF and request a new review from
  the original revision. If the original version is unavailable, inspect the local quotation manually.
- Store the full `PdfConfirmation` as JSON, or preserve the `PdfAnchor` with the dedicated serializer.
  Revalidate against the current extraction and identity, not the flattened text. Only `valid` permits use
  of the stored decision. Only `uniquenessProven` says one exact match in the complete extracted text.
  On `reopenReview`, show the reasons and require a new choice. Never mutate a record to clear reasons.
- Recreate old extraction maps using `extractPdf` or `extractPdfBytes` for the required `extractionId`.
  Do not mint IDs yourself. Old maps remain readable by the plain projection and geometry runtime.
- Glyph-aware box boundaries can move. Select `glyphMetrics: false` at extraction time for the old uniform
  split. Existing core offsets and page numbers do not change. `graphemeSafe` is opt-in on W3C export.
- For lists, use `toSpecificResource` on `anchorSpan` and import the complete `List`. Keep the extension on
  a PDF-specific target. When parsing JSON of unknown shape, `status === 'anchored'` can indicate a
  single resource or a List. Narrow with `'span' in result` before using `result.span` or `result.anchor`.
  A statically typed single `SpecificResource` still returns `SelectorResult`. Position-only RangeSelectors cannot preserve a quote or a PDF decision.
- Use `DecisionLog` per review stream. Export its immutable entries for audit. The class has no persistence,
  user identification or authentication; the host must supply these and honor historical invalidations.
