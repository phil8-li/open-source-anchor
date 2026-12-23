# Migration

## From 0.3.0 to 0.4.0

No function was removed or renamed, and no result status was added. Core, W3C and span results are unchanged.

- **New field** `incompleteText?: true` on an extracted page. The page is then in `uncertainPages`, `coverage` is
  `partial` and `uniquenessProven` is `false`. `resolvePdf` returns `needsExtraction` when its outcome depends on that page.
- **Saved decisions**: extraction IDs are the same as in 0.3.0 for files without such a page, so those decisions stay
  valid. For a file with such a page the ID changes and `revalidatePdfConfirmation` returns `reopenReview`. That is
  intended: the old decision could claim uniqueness without all the text.
- **`glyphMetrics: false`** still gives the uniform split, but extraction now always reads the PDF.js operator list,
  because the check for lost text must not depend on a geometry option.
- **Vertical text**: boxes are centered on the column. In 0.3.0 they were placed as if the origin were a horizontal
  baseline. Discard stored rectangles and call `highlight` again.
- **Tables, columns and vertical runs** can now report `geometryPrecision: 'glyph'` where 0.3.0 reported
  `uniform-fallback`. Box edges move to the character widths. Text offsets do not change.
- **Changed old assertion** (it recorded the vertical defect): `test/glyph.test.js`, *RTL mirrors advances, TTB runs down
  the page, unusable widths never claim precision*. Expected box for the first of two vertical characters at x = 20, size 10:
  before `[18, 60, 28, 70]`, after `[15, 60, 25, 70]`.

## From 0.2.0 to 0.3.0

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
