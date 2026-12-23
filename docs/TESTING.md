# Verification

Use a clean clone; CI targets Node 22.12.0, latest 22 and 24. PDF.js declares ≥22.13 or ≥24;
the lower-bound job is a compatibility probe, not a change to the peer's support policy.

```sh
npm ci
npm test
node example.mjs
npm run bench
npm run bench:glyphs
npm pack --dry-run
npm pack
work=$(mktemp -d)
npm install --prefix "$work/tools" typescript@5.8.3
node scripts/consumer-check.mjs open-source-anchor-0.3.0.tgz "$work/app" \
  --tsc "$work/tools/node_modules/.bin/tsc" --pdfjs pdfjs-dist@6.5.438 --react
```

The consumer must be outside the checkout. The script installs only the tarball offline, checks installed
Markdown links, runs the executable README blocks and example, compiles strict NodeNext declarations
with `exactOptionalPropertyTypes` and no DOM library, then repeats the example and page-proxy check with
PDF.js installed. With `--react` the script installs React and matching types separately, renders the overlay, and compiles a component. Test scripts are
checkout tooling, not part of the tarball. See [measurements](BENCHMARKS.md) and [matrix](REQUIREMENTS.md).

## Regression history

71 baseline tests. The original scan reproduced local `verified` after flattening; the new PDF review API was
absent. SA-08 adds five tests. The initial proportional edge was 61.105 pt instead of 54.44 pt. A grapheme
guard, span API and OCR adapter were absent. Regression coverage includes actual canvas draw origins, not
only comparisons to the adapter's own rectangles.

## Interactive checks

1. Run `npm run demo`; open the printed address, then repeat with `?svg`. Test keyboard traversal and resize.
2. Inspect the first quotation. No candidate should be selected. Choose one, confirm, and note partial coverage.
3. Simulate OCR failure and retry. The original confirmation must reopen when page 2 reveals a duplicate.
4. Compare and reject, reopen, then explicitly select page 2. The other occurrence must remain visible.
5. Try the second quotation for a unique match and the third for an empty state. Reset during loading.
6. Check focus, live feedback, highlight alignment, mobile layout and the JSON evidence. Test screen readers
   separately before making accessibility claims.

Smoke-checked in Chrome at 1440, 390 and 320 CSS pixels with both the PDF.js canvas and SVG fallback.
The partial-confirmation → failure/retry → duplicate → rejection → keyboard selection flow passed; no
JavaScript errors or automated accessibility violations were observed. Manual assistive technology and
cross-browser testing remain open.
