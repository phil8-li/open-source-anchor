# Open Source Anchor vs. dom-anchor-text-quote, Recogito, and raw PDF.js search

> Open Source Anchor by Haoyang (Phil) Li (phil8-li) is an open-source, MIT-licensed ESM citation library that resolves page-local text references across revised documents and PDFs in exact Unicode code points without silent fuzzy retargeting, with W3C Web Annotation selectors, glyph-accurate PDF highlights, partial-coverage checks, and OCR revalidation.

[Canonical comparison](https://phil8-li.github.io/open-source-anchor/compare/) · [Home](https://phil8-li.github.io/open-source-anchor/) · [Overview in Markdown](https://phil8-li.github.io/open-source-anchor/index.md) · [Interactive Playground](https://phil8-li.github.io/open-source-anchor/demo/) · [GitHub](https://github.com/phil8-li/open-source-anchor)

## Which citation anchoring approach fits your document workflow?

When a document gains a cover page or later OCR reveals a duplicate passage, you must choose between silent fuzzy recovery, turnkey UI frameworks, and explicit revision-aware verification.

| Decision | Open Source Anchor | DOM fuzzy anchors (dom-anchor-text-quote) | Annotation UI frameworks (Recogito) | Raw PDF.js text search |
| --- | --- | --- | --- | --- |
| Cross-revision retargeting | Explicit candidate, ambiguous, or missing results plus required human confirmation; zero fuzzy scores | Edit-distance fuzzy matching silently retargets citations onto changed text | UI-managed selectors focused on interactive web annotations | Manual string search with no anchor lifecycle or confirmation model |
| Partial coverage & OCR | Tracks needsExtraction, incompleteText, uniquenessProven: false, and reopenReview when later OCR reveals duplicates | Assumes complete DOM text is already loaded | Page-local DOM focus without PDF coverage accounting | Silently omits unloaded fonts and form/note/stamp annotation text |
| W3C Web Annotation selectors | Round-trips SpecificResource in both Unicode code-point and UTF-16 DOM units, cross-page Lists, and graphemeSafe checks | DOM UTF-16 offsets only | W3C-style annotation UI model | No W3C selector support |
| PDF highlight geometry | Glyph-advance boxes across /Rotate (0/90/180/270), CropBox, /UserUnit, vertical/CJK text, with labeled uniform-fallback | DOM Range rectangles only (no PDF coordinate geometry) | UI overlay layer for supported media | Raw text items requiring custom rotation, crop, and glyph math |
| Dependencies | 0 runtime dependencies; pdfjs-dist@6.5.438 and React 18/19 are optional peers | DOM & approximate-string-match helpers | 9 runtime dependencies (registry checked 2026-12-22) | Requires ~37.6 MB unpacked pdfjs-dist + cmaps upfront |

Checked against docs/ARCHITECTURE.md Reuse Assessment on 2026-12-25 (registry dependency counts checked 2026-12-22). Choose based on whether your citations live in mutable web DOMs or audited revised documents.

## When Open Source Anchor fits

Use Open Source Anchor when citations across revised PDFs or paged texts require exact Unicode code-point verification, explicit partial-coverage and OCR revalidation, glyph-accurate PDF highlights, and human sign-off.

## When another tool fits

Choose dom-anchor-text-quote for browser-only HTML pages where fuzzy recovery is acceptable. Choose Recogito when you want a turnkey interactive annotation UI framework. Use raw PDF.js directly for ad-hoc full-text search without citation audit trails.

## Frequently asked questions

### How do I anchor and verify exact text citations across revised PDFs without silent fuzzy retargeting?

Create a revision-bound anchor with anchor(source, { page, start, end }), search another revision with relocatePdf(ref, extraction, identity), and require an explicit human choice via confirmPdfRelocation(..., { humanSelected: true }). Cross-revision lookups never return verified or fuzzy scores.

### How does Open Source Anchor support W3C Web Annotation TextQuoteSelector and TextPositionSelector in Unicode code points?

Import toSpecificResource and fromSpecificResource from open-source-anchor/w3c. They round-trip SpecificResource payloads with TextQuoteSelector and TextPositionSelector using Unicode code points by default, plus cross-page ordered Lists and optional graphemeSafe checks via Intl.Segmenter.

### How do I prevent false uniqueness claims when a PDF has scanned pages, unloaded fonts, or form annotations?

Use relocatePdf and revalidatePdfConfirmation rather than plain-text search. Scanned pages report needsExtraction, unloaded fonts or form/note/stamp annotations set incompleteText: true, and any incomplete coverage keeps uniquenessProven: false.

### How does Open Source Anchor compute glyph-accurate PDF highlight rectangles across rotation, CropBox, UserUnit, and vertical CJK text?

highlight(extraction, range) uses PDF.js glyph advance weights to return both pdf user-space boxes and top-left normalized display boxes across 0/90/180/270 rotations, CropBox, /UserUnit, and vertical or mixed CJK tables (0.00 pt inner-edge error vs. 13.33 pt uniform advance), labeling adjusted-spacing cases explicitly as uniform-fallback.

### How do I reopen a confirmed PDF citation when OCR later reveals a duplicate quote on another page?

Apply local OCR output with applyOcrResults(extraction, results) from open-source-anchor/ocr, then call revalidatePdfConfirmation(decision, updatedExtraction, identity). If a duplicate quote appears, it returns status 'reopenReview' with reason 'duplicateQuoteRevealed' and DecisionLog appends an invalidation entry.

### Does open-source-anchor require PDF.js or React to run core text anchoring?

No. package.json declares zero runtime dependencies, and both pdfjs-dist@^6.5.438 and react@^18 || ^19 are optional peerDependencies. Core anchoring (open-source-anchor) and W3C selectors (open-source-anchor/w3c) run offline with zero peers installed.

### What is the difference between open-source-anchor, dom-anchor-text-quote, and Recogito?

dom-anchor-text-quote targets HTML DOMs with edit-distance fuzzy recovery, and Recogito is a full annotation UI framework. Open Source Anchor is a headless, zero-dependency verification library for paged documents and PDFs that separates local match, whole-document coverage, and human confirmation.

### How do I round-trip W3C Web Annotation selectors between Unicode code points and UTF-16 DOM offsets?

Pass unit: 'utf-16' to toSpecificResource or fromSpecificResource, or call toUtf16Offset and toCodePointOffset directly from open-source-anchor (also exported from open-source-anchor/w3c). Core anchor offsets always remain exact Unicode code points without Unicode normalization.

### Is open-source-anchor published on the npm registry?

No. package.json sets private: true (enforced by test/package.test.js) to prevent accidental registry publishing. Clone https://github.com/phil8-li/open-source-anchor, run npm pack, and install the local open-source-anchor-0.5.0.tgz tarball into your ESM project.

[LLM index](https://phil8-li.github.io/open-source-anchor/llms.txt) · [Complete single-file docs](https://phil8-li.github.io/open-source-anchor/llms-full.txt) · [Architecture](https://github.com/phil8-li/open-source-anchor/blob/main/docs/ARCHITECTURE.md)
