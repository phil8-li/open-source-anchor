# Verification

Run these commands in a disposable clean clone with Node.js 22.12+ and 24. The core needs no installation; `npm ci` installs only the optional `pdfjs-dist` devDependency that the PDF tests use.

~~~sh
npm ci
npm test
node example.mjs
npm pack --dry-run
npm pack
~~~

Install the tarball in an empty ESM project. Copy the package-name import example from README.md to smoke.mjs. Run node smoke.mjs from there. Confirm that it runs without the source checkout. Verify declarations with a strict NodeNext TypeScript consumer. Inspect packed files for unintended data, absolute paths and private imports.

`scripts/consumer-check.mjs` does all of that in one command, and CI runs it on Node 22 and 24 ([workflow](../.github/workflows/ci.yml)):

~~~sh
npm pack --pack-destination /tmp/osa
node scripts/consumer-check.mjs /tmp/osa/open-source-anchor-0.2.0.tgz /tmp/osa/consumer \
  --tsc /path/to/typescript/bin/tsc --pdfjs pdfjs-dist@6.5.438
~~~

1. `npm install --offline` of the tarball; the consumer must contain no package except this one (zero runtime dependencies, no PDF.js).
2. Every `~~~js` block of the packed README runs as its own ESM file. Blocks fenced as `~~~javascript` are not run (the PDF block needs pdfjs-dist).
3. The packed `example.mjs` runs and reports that the optional PDF.js is missing.
4. With `--tsc`: `scripts/consumer/check.ts` compiles with `module`/`moduleResolution` NodeNext, `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess` and `skipLibCheck: false`, without `@types/node`. Its `@ts-expect-error` lines prove the types reject an unknown unit and misuse of a status.
5. With `--pdfjs`: installs PDF.js into the consumer, reruns the example (4 rotations and an OCR-only page) and type-checks a real `PDFDocumentProxy` as `PdfDocumentLike` (`scripts/consumer/pdfjs-check.ts`, compiled with `skipLibCheck: true` because `pdfjs-dist@6.5.438`'s own declarations reference `ImageDataArray`, which TypeScript 5.8's lib omits; step 4 already checks this package's own `.d.ts` files with `skipLibCheck: false`).

## Acceptance case

A cover sheet moves a quotation from page one to page two. The new revision is a candidate. A second copy makes it ambiguous. A changed passage at the old coordinates in the same revision is a conflict.

## Negative test requirements

- Reject invalid boundaries, blank quotes, malformed Unicode and out-of-bounds ranges. Verify astral text without UTF-16 offset drift.
- Reject scope or document substitution. For the same revision, compare the stored position and exact text. Never relocate silently.
- One match in a new version is a suggestion with new coordinates. Two overlapping matches or matches on different pages are ambiguous. Zero matches are missing.
- Keep source extraction and user confirmation outside the resolver. The resolver result must not copy the original document.
- SA-05: reject unknown units, page mismatches, unknown resources, selectors that span resources, unsupported selectors and malformed selectors and metadata; UTF-16 offsets inside a surrogate pair are invalid boundaries; with a quote, a position off the page is a conflict; sparse arrays are malformed; quote-only import stays linear on a 40,000 code point page with a 15,000 code point prefix.
- SA-06: pages without text return needsExtraction, never missing; bad options, bytes, documents, extractions and ranges throw fixed messages; caller bytes (also a Node.js Buffer) are never detached or shared; thrown or rejected PDF.js errors never reach the caller; coordinates past 3.403e38 never produce Infinity or NaN; page labels are a string or null.
- SA-07: no candidate becomes verified without confirmRelocation; confirmation rejects another revision, other coordinates, quote, scope, source anchor or context, unknown fields such as a score, a partial context and inherited fields.
- Allowlisted objects (options, choices, selectors, identity) with a custom prototype are rejected; null-prototype objects are accepted; getters run once, so outputs keep their declared types.
- Every error test checks the exact message and that it contains no marker string planted in scope, ID or text.

## Results

| Run | Command | Result |
| --- | --- | --- |
| Original baseline (a006a60) | `npm test` (then `node index.test.js`) | 6 tests, 6 pass |
| Original baseline | `node example.mjs` | `{ status: 'candidate', candidate: { page: 2, start: 2, end: 3 } }` |
| Failing first, before the fixes | `node --test test/core.test.js` | 7 tests, 6 pass, 1 fail: null inputs threw `TypeError` instead of `invalid document` |
| Failing first | `node --test test/w3c.test.js test/relocation.test.js` | load failure: `w3c.js` not found; `confirmRelocation` not exported |
| Failing first | `node --test test/pdf.test.js` | load failure: `pdf.js` not found |
| First review branch | `npm test` | 56 tests, 56 pass |
| Adversarial review, before the fixes | `node --test test/w3c.test.js test/relocation.test.js test/pdf.test.js test/core.test.js` with the new regression tests | 12 of the 14 review tests fail (the 2 that pass are an equivalence oracle and a compatibility guard); the quote-only test took 2540 ms. A 15th test, for single reads of PDF.js items, fails with a raw `TypeError` on a copy of the pre-fix extraction loop. |
| Review branch, after the fixes | `npm test` | 71 tests, 71 pass (index.test.js 6, core 9, w3c 19, relocation 14, pdf 20, package 3); the quote-only test takes under 1 ms |
| Review branch, other Node versions | `npm test` and `node example.mjs` with Node.js v22.23.5 and v24.2.0 | 71 of 71 pass on each; example output identical to Node 26 |
| Review branch | `node example.mjs` | the original first line unchanged, then SA-05, SA-07 and SA-06 lines |
| Review branch | `npm pack --dry-run` | 19 files, 39.9 kB packed, 125.4 kB unpacked; no tests, scripts or tarballs |
| Review branch | `scripts/consumer-check.mjs … --tsc … --pdfjs pdfjs-dist@6.5.438` | all 6 checks pass with TypeScript 5.8.3, including the new `@ts-expect-error` for a partial context and an empty `purpose` list |

Environment of these local runs: macOS 27.2.1 (Darwin 27.2.0) arm64, Apple M5 Pro, Node.js v26.8.2 (also v24.2.0 and v22.23.5 from the npm `node` package), npm 11.19.1, pdfjs-dist 6.5.438. **Untested locally:** Linux and Windows. The CI workflow runs Node 22 and 24 on Linux; no live run exists yet.

## Benchmark

`npm run bench` (`node --expose-gc scripts/bench.mjs`), same environment as above with Node.js v26.8.2, median of 7 runs (5 for PDF extraction). Synthetic inputs only. Heap delta is measured across the timed runs after a forced GC; RSS is the process total.

| Operation | Input | Median | Heap delta | RSS |
| --- | --- | --- | --- | --- |
| `resolve`, same revision | 1000 pages × 2000 code points (2,000,000), 1 astral char per 100 | 0.14 ms | 0.2 MB | 44 MB |
| `resolve`, other revision (search) | same, unique quote on the last page | 0.26 ms | 0.8 MB | 45 MB |
| `relocate`, `includeContext: true` | same | 0.31 ms | 0.2 MB | 48 MB |
| `relocate`, `maxCandidates: 1000` | one page of 1,000,000 `a`, quote `aa` | 0.08 ms (1000 candidates, `truncated: true`) | 1.7 MB | 50 MB |
| `toSpecificResource` + `fromSpecificResource`, `utf-16`, ×1000 | 2000 code point page | 16.7 ms (16.7 µs per round trip) | 0.4 MB | 53 MB |
| `fromSpecificResource`, quote only, `prefix` of 15,000 `a` | one page of 40,000 `a` (`ambiguous`; about 2300 ms before the review fix) | 0.01 ms | 0.1 MB | 53 MB |
| same, `suffix: 'b'` | 39,999 `a` then `b` (`anchored` at the page end: a full scan) | 0.14 ms | 0.2 MB | 53 MB |
| `extractPdfBytes` | synthetic 100-page PDF, 45 kB, 3 lines per page | 9.6 ms | 10.3 MB | 110 MB |
| `highlight`, ×1000 | 100 code points on pages of that extraction | 13.0 ms | 4.2 MB | 111 MB |

Limitations: one machine, warm JIT, tiny synthetic PDFs (real PDFs with embedded fonts and images extract much more slowly), V8 `indexOf` dominates search cost, and UTF-16 conversion is linear in the page length. `highlight` now snapshots the page-level fields of every page per call (about 2 µs more per call here). These numbers are observations, not guarantees.

## Before a release

Replay previous examples. Compare expected JSON outputs and errors, including unknown states. Test frozen input and repeated calls. Report operating system, Node version and test count. Mark untested environments explicitly. Run at least one independent oracle or property test for each new algorithm. Include one minimized regression for every bug found.
