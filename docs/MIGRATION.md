# Migration

## Real-file coverage hardening & opt-in PDF options (unreleased after 0.5.0)

No function was removed or renamed. Clean files without the defects below keep the same `text`, offsets, and `extractionId`, so existing saved decisions stay `valid`.

- **Default `incompleteText` additions (Class A):** a page now sets `incompleteText: true` by default (so `coverage: 'partial'`, `uniquenessProven: false`, and missing quotes return `needsExtraction`) when any of the following is detected:
  - garbled or unmapped glyphs: control characters (outside tab/CR/LF), `U+FFFD`, Unicode noncharacters, Private Use Area characters embedded inside a word, misplaced Indic dependent vowel signs or viramas following no letter, or one glyph holding two Arabic/Hebrew letters (which PDF.js swaps);
  - unbalanced text blocks (`BT`/`ET` mismatch from a truncated content stream);
  - text inside a hidden PDF 1.5 Optional Content Group (`OCG` / `OCMD` layer switched off);
  - XFA-only dynamic forms (`IsXFAPresent: true` without AcroForm fields, which render a placeholder "please wait" page);
  - visible `/Subtype /Redact` annotations (`Hidden` and `NoView` annotations are ignored).
- **Default `page.inferredSpaces` field:** `extractPdf` and `extractPdfBytes` now attach `page.inferredSpaces: number[]` by default whenever PDF.js synthesizes spaces from visual gaps (omitted when empty, excluded from `fingerprint()` so `extractionId` stays unchanged).
- **Saved decisions on affected pages:** on a new extraction of a page with any of the Class A conditions above, `extractionId` changes and `revalidatePdfConfirmation` returns `reopenReview` (`extractionChanged` / `coverageChanged`). That is intended: older extractions could claim `complete` coverage over garbled, hidden, truncated, or redacted pages.
- **New opt-in options (all off by default):**
  - `extractPdfBytes` / `extractPdf`: `evidence: 'off' | 'report' | 'strict'` (only `'strict'` affects `incompleteText` and `extractionId`), `mergedRuns: boolean`, `annotationText: boolean`.
  - `relocatePdf` / `relocatePdfBatch` / `computeReviewState`: `layoutCopies: boolean`.
  - `relocatePdfReflow` / `computeReviewState`: `inferredSpaces: boolean`.
- **Error code & option validation:** `extractPdfBytes` still throws `Error('invalid PDF')`, now with `error.code === 'passwordRequired' | 'invalidPdf'`. `confirmPdfRelocation` now throws `'invalid options'` if `action` contains an unknown key (such as `includeSameRevision: true`) instead of returning `reopenReview` with `humanSelectionRequired`.

## Highlight geometry after 0.5.0

`highlight` still returns `glyph` or `uniform-fallback`. With a fresh extraction it can measure letter and word
spacing, horizontal scaling, TJ adjustments, monotonic right-to-left text, ligatures and vertical origins (`/W2`).
A measured box covers the glyph's design cell, not just dark pixels. Spacing moves the next cell without stretching
or clipping the current one. The glyphs may overlap.

- Existing `advances` still work. For layouts they cannot express, a span can instead have `positions`: one pair of
  fractions along the quad's first edge per **logical Unicode code point**. These already account for RTL; do not
  mirror them again. For vertical text `shifts` gives each cell’s two sideways edges as fractions along
  the quad from bottom-left toward top-left (`[0, 1]` if unshifted). A cell can extend past the original quad.
- `precisionReason` explains a fallback. A selection inside one multi-character glyph covers that **whole glyph**
  (`split-ligature`, `approximated: true`); selecting the entire glyph can be exact. Mixed directions, rotated
  glyphs and unsupported fonts may decline precision on one item. Merged or reordered text that cannot be paired
  safely still declines operator geometry across the page (`unmatched-text`). Missing or invalid metrics give
  `no-glyph-data`, as does `glyphMetrics: false`.
- No text, offset, extraction ID or decision migration is required. Re-extract to get new measurements and redraw
  cached rectangles. Continue to use `highlight` or `overlayRects` instead of interpolating stored spans yourself.

## From 0.4.0 to 0.5.0

No function was removed or renamed. `relocatePdf` has one new option, `includeSameRevision`. Without it, and for a completely
read page, every result is the same as in 0.4.0.

- **Text in form fields, notes and stamps.** A page that shows such text now has `incompleteText: true`. In 0.4.0 it counted as
  completely read, so `uniquenessProven` could be true, or the result `missing`, while the page showed the quotation in a field.
  Text that the file holds without drawing it counts too: see [which annotations count](INTEGRATION.md#form-fields-notes-and-stamps).
- **More exact highlights on pages with annotations.** What a field, a note or a stamp draws no longer changes the boxes of the
  page text. Where 0.4.0 gave `uniform-fallback` for that reason, a box now follows the character widths. Text offsets and
  extraction IDs do not depend on it. Discard stored rectangles and call `highlight` again.
- **An operator list that fails.** If `getOperatorList` of a page object exists but fails or gives unusable data, the page has
  `incompleteText: true`. The same holds for `getAnnotations`, and for a page object of your own that has an operator list but no
  `commonObjs`. A page object without `getOperatorList` and `getAnnotations` works as before.
- **Saved decisions.** Extraction IDs do not change for other pages. For the pages above the ID changes on a new extraction, and
  `revalidatePdfConfirmation` returns `reopenReview`. That is intended.
- **Stored extractions are not corrected.** An extraction that 0.4.0 made does not say that field text is missing, and a
  decision checked against it stays `valid`. Extract files again that can have form fields or notes.
- **Stored OCR evidence** in an extraction is checked field by field. A confidence that is not a number from 0 to 1, a range
  outside the text, or an ambiguity that is not text throws `invalid extraction`. `applyOcrResults` never wrote such values.
- **One exact match.** `uniquenessProven` did not change its meaning. The documents now say it: one exact character sequence
  in the text. A copy that breaks to a new line is not counted.
- **Reference integration**, if you copied it: `open` can return `limitReached`; a review survives another key order and a page
  that can no longer be opened; `nextAction` names only a page that can be read. Update `host.js` and `app.js` together.
- **Changed old assertion** (it recorded the wording, not a rule): `scripts/review-check.mjs`, *rotated, vertical, fallback and
  unreadable fonts*. Before “some text is in a font that cannot be read”, after “some visible text was not read”, because
  the text can also be in a form field.

**Go back to 0.4.0**: remove `includeSameRevision` from calls, because 0.4.0 refuses it with `invalid options`. Decisions made
inside one version have the same form as others, and 0.4.0 can check them. Extract files with form fields again: until then their
0.5.0 decisions stay bound to the 0.5.0 reading, and with a 0.4.0 reading they reopen. 0.4.0 then calls such pages complete again.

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

**Go back to 0.3.0**: decisions on a file with such a page reopen, because 0.3.0 gives the file another extraction ID, also when
it reads the stored 0.4.0 extraction. 0.3.0 then calls the page completely read again. Decisions on other files stay valid.
Vertical and table highlights move back when the file is extracted again.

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
