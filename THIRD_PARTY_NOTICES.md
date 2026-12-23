# Third-party notices

The open-source-anchor package is MIT licensed (see [LICENSE](LICENSE)). The packed demo includes CSS tokens and authored SVG symbols under MIT; it bundles no fonts, framework, PDF engine or third-party documents.

## Optional peer dependency: PDF.js (`pdfjs-dist`)

- Project: Mozilla PDF.js, https://github.com/mozilla/pdf.js (npm `pdfjs-dist`, https://mozilla.github.io/pdf.js/)
- License: Apache License 2.0
- Tested version: 6.5.438 (devDependency, exact). Declared as an optional peer dependency (`^6.5.438`).
- Use: the optional entry point `open-source-anchor/pdf` imports it, on demand, when a host calls
  `loadPdfJs()` or `extractPdfBytes()`. The demo can also import the locally installed browser build and worker. The core and `open-source-anchor/w3c` never load it.
- Not bundled or redistributed by this package. A host that installs `pdfjs-dist` receives it under its own license
  and must keep its notices when it redistributes it. PDF.js may install its own optional dependency
  (`@napi-rs/canvas`, MIT) for rendering; text extraction does not need it.

## Demo assets and React

- The demo vendors Open Design System palette and tokens, and only `source: authored` Open Icon Library symbols.
  See [asset inventory and full MIT license](demo/assets/NOTICES.txt). No Lucide-derived icons are included.
- `open-source-anchor/react` alone imports React (MIT, https://github.com/facebook/react), an optional peer.
  React and its types are not bundled. The local playground does not need React.

## Specifications referenced (no text copied)

- W3C Web Annotation Data Model, W3C Recommendation 23 February 2017, https://www.w3.org/TR/annotation-model/
- RFC 8118, The application/pdf Media Type (`#page=` fragment identifiers), https://www.rfc-editor.org/rfc/rfc8118
- ISO 32000-1 (PDF 1.7), page boundaries (MediaBox, CropBox) and the `/Rotate` page attribute.

## Fixtures

`fixtures/synthetic-pdf.js` writes original synthetic PDFs (MIT, part of this package). They use the standard
Helvetica font by name only (no embedded font program) and an inline 2x2 grey image or a synthetic raster made by `fixtures/scan.js` on a host canvas. All text is invented.
