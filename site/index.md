# Open Source Anchor

> Open Source Anchor by Haoyang (Phil) Li (phil8-li) is an open-source, MIT-licensed ESM citation library that resolves page-local text references across revised documents and PDFs in exact Unicode code points without silent fuzzy retargeting, with W3C Web Annotation selectors, glyph-accurate PDF highlights, partial-coverage checks, and OCR revalidation.

[Home](https://phil8-li.github.io/open-source-anchor/) · [Interactive PDF Review Playground](https://phil8-li.github.io/open-source-anchor/demo/) · [Comparison & FAQ](https://phil8-li.github.io/open-source-anchor/compare/index.md) · [GitHub](https://github.com/phil8-li/open-source-anchor) · [LLM index](https://phil8-li.github.io/open-source-anchor/llms.txt)

## Verify citations across revised documents without silent retargeting

For researchers, legal and compliance reviewers, technical writers, and PDF or annotation platform engineers who need exact Unicode code-point citations, whole-document coverage accounting, W3C Web Annotation interoperability, and explicit human confirmation.

**Status (2026-12-31):** Version 0.5.0 private review build (v0.1.0 tagged; SA-01 through SA-16 implemented). Marked private in package.json to prevent accidental npm registry publishing; install from GitHub source or local tarball.
**GitHub Pages URL status:** `https://phil8-li.github.io/open-source-anchor/` is the planned canonical URL pending GitHub Pages enablement by the repository owner.

## Verified install (not published to npm)

`open-source-anchor` sets `"private": true` in `package.json` (enforced by `test/package.test.js`). Core anchoring and W3C selectors need zero peers; `pdfjs-dist@6.5.438` and React 18/19 are optional peers.

```sh
git clone https://github.com/phil8-li/open-source-anchor.git
cd open-source-anchor
npm ci
npm test
node example.mjs
npm run demo
```

Install into another ESM project from a local tarball:

```sh
npm pack
npm install /absolute/path/to/open-source-anchor-0.5.0.tgz
npm install pdfjs-dist@6.5.438
```

## Minimal working example (zero peers)

```js
import { anchor, resolve } from 'open-source-anchor'

const doc = { scope: 'demo', id: 'report', version: '1', pages: ['A 🌍 result'] }
const ref = anchor(doc, { page: 1, start: 2, end: 3 })
console.log(resolve(ref, { ...doc, version: '2', pages: ['cover', ...doc.pages] }))
// { status: 'candidate', candidate: { page: 2, start: 2, end: 3 } }
```

## Interactive demo modes

- **Local and staged playground (`./demo/`, pending GitHub Pages enablement):** Runs statically in **Offline SVG mode** with zero peers or uploads. Confirm page 1, request simulated OCR on page 2, and observe `reopenReview` (`duplicateQuoteRevealed`).
- **Full PDF.js reference (`/demo/review/`):** Runs locally via `npm ci && npm run demo` to exercise `pdfjs-dist@6.5.438`, CJK character maps, vertical text, damaged PDFs, and AES-256 password-protected PDFs.

## Key facts & verified measurements

- **Dependencies:** 0 runtime dependencies; optional peers `pdfjs-dist@^6.5.438` and `react@^18.0.0 || ^19.0.0`
- **Entry points:** 6 typed ESM exports (`.`, `./w3c`, `./pdf`, `./ocr`, `./viewer`, `./react`)
- **Glyph highlight accuracy:** 0.00 pt max inner-edge error vs. 13.33 pt uniform advance; 0 pt painted-ink overhang on embedded Latin, Chinese, rotated, table, and vertical fixtures across Chromium 138, Firefox 139, and WebKit 18.5 on Linux
- **Batch revalidation (0.5.0):** Median 0.2 ms per text-layer check across 40 quotes in a 200-page document (macOS arm64, Node 24.22.3)

## Compatibility matrix (verified 2026-12-31)

| Surface | Status | Verification source |
| --- | --- | --- |
| Node.js 22.12.0, 22.x, 24.x (Ubuntu Linux) | Verified | CI matrix (.github/workflows/ci.yml) including strict TypeScript 5.8.3 NodeNext, offline install without peers, and optional pdfjs-dist@6.5.438 + React checks |
| Node.js 24.x (macOS arm64) | Verified locally | 200-page revalidation benchmark on Node 24.22.3 |
| Browsers — Chromium 138, Firefox 139, WebKit 18.5 (Linux) | Verified | CI browser suite (.github/workflows/browsers.yml): review-check.mjs and overlay-error.mjs painted-ink measurements |
| Optional peers: pdfjs-dist@6.5.438, react@18/19 | Verified (optional) | Marked optional in peerDependenciesMeta; core and ./w3c run offline with zero peers installed (PDF.js 6.5.438 targets Node >=22.13 or >=24) |
| Windows | Untested in CI | Explicitly documented in docs/ARCHITECTURE.md Residual Risks |

## Honest limitations

- Not a document store, OCR engine, fuzzy matcher, or automatic citation repairer. Host applications own document identity, storage, permissions, OCR recognition, and human consent.
- Only pdfjs-dist@6.5.438 is exercised; PDF.js byte extraction targets Node >=22.13 or >=24 while core and ./w3c require Node >=22.12.0.
- uniquenessProven checks exact character sequences within extracted page text; a duplicate passage split across a line break is another sequence unless you also inspect layoutCopies: true or relocatePdfReflow.
- Under default mode, visual text inside raster images, invisible OCR layers, or drawn stamps leaves a page complete; evidence: 'strict' flags invisible Tr=3/7 text, drawn stamps, and raster images covering 25% or more of the visible page (imageArea >= 0.25). Even under evidence: 'strict', pages remain complete for text under an opaque black bar (without /Redact), white/opacity-0/clipped text, raster images under 25% of the page, handwritten vector /Ink annotations, silent cuts cleanly between complete BT/ET blocks, and plausible wrong Latin font mappings.
- Highlight geometry uses PDF glyph advance widths rather than painted ink outlines; mergedRuns: true aligns per text item across Chrome, Quartz, and cairo runs, while split ligatures remain approximate and scans without geometry have no overlay.
- Extraction fingerprints use a portable non-cryptographic digest to detect accidental extraction drift; they are neither file hashes nor cryptographic authentication.
- Core entry points have no password option (extractPdfBytes sets error.code = 'passwordRequired'); password handling is demonstrated in demo/review/ and docs/INTEGRATION.md and must never be stored or logged.
- Native substring search has no formal worst-case complexity bound, and Windows is not covered in CI.

## Documentation & source

- [README and quick start](https://github.com/phil8-li/open-source-anchor#readme)
- [About](https://github.com/phil8-li/open-source-anchor/blob/main/docs/ABOUT.md)
- [Integration guide (SA-15)](https://github.com/phil8-li/open-source-anchor/blob/main/docs/INTEGRATION.md)
- [Architecture and residual risks](https://github.com/phil8-li/open-source-anchor/blob/main/docs/ARCHITECTURE.md)
- [Benchmarks and ink measurements](https://github.com/phil8-li/open-source-anchor/blob/main/docs/BENCHMARKS.md)
- [Requirements](https://github.com/phil8-li/open-source-anchor/blob/main/docs/REQUIREMENTS.md)
- [Migration guide](https://github.com/phil8-li/open-source-anchor/blob/main/docs/MIGRATION.md)
- [Testing](https://github.com/phil8-li/open-source-anchor/blob/main/docs/TESTING.md)
- [Core API declarations](https://github.com/phil8-li/open-source-anchor/blob/main/index.d.ts)
- [W3C API declarations](https://github.com/phil8-li/open-source-anchor/blob/main/w3c.d.ts)
- [PDF API declarations](https://github.com/phil8-li/open-source-anchor/blob/main/pdf.d.ts)
- [Contributor contract (AGENTS.md)](https://github.com/phil8-li/open-source-anchor/blob/main/AGENTS.md)
- [Third-party notices](https://github.com/phil8-li/open-source-anchor/blob/main/THIRD_PARTY_NOTICES.md)
- [MIT License](https://github.com/phil8-li/open-source-anchor/blob/main/LICENSE)
