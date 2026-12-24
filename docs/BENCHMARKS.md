# Measurements

Unless a section names another machine: 0.3.0 on Linux x64, Node 22.23.2, AMD EPYC 7B13, 64 logical CPUs visible.
Synthetic local runs, not throughput promises.

## Glyph bottleneck

Run `npm run bench:glyphs`. A 20 pt Helvetica fixture has an explicit `/Widths` array for `ilWM`:
222, 222, 944, 833 units per thousand. Starting at x=50, expected edges in points are
50, 54.44, 58.88, 77.76, 94.42. Measure four one-character highlights; runtime is the median of seven
10,000-call runs after 5,000 warmups, excluding PDF decoding.

| Prototype | Maximum inner-edge error | Median per 10,000 highlights |
| --- | ---: | ---: |
| Uniform advance per code point | 13.33 pt | 105.83 ms |
| PDF.js glyph advance weights | 0.00 pt | 101.95 ms |

Reject uniform positioning as the default when metrics are available. Its midpoint is 72.21 rather than
58.88. Keep it only as a labeled fallback. The tiny timing difference is not a speed claim. Acquiring an
operator list costs extra time and memory at extraction. `test/glyph.test.js` independently observes real
canvas `fillText` origins and compares scaled rectangles with PDF.js viewport coordinates (0.5 pt tolerance)
at all four rotations, with crop and `/UserUnit 2`. This measures advances, not glyph ink outlines.

## Highlight and painted ink

Highlights use advance widths. This measures how far they are from what a reader sees. `scripts/overlay-error.mjs` opens
two PDFs with the same layout in a browser: the adapter reads the full one, and PDF.js paints the other, in which all
characters but one are invisible. The dark pixels are that character's ink. 8 px per point, pixels at most half white,
so one edge is known to about 0.125 pt. Text is 12 or 16 pt. Run on 2026-12-23, macOS arm64, Chromium 138.0.7204.15 and
WebKit 18.5, PDF.js 6.5.438. Firefox 139 did not start on this machine; its Linux result is below.

"Ink outside" is the largest part of a character that sticks out of its rectangle on any side, in points; the values are
the larger of the two browsers.

| Case | Characters | 0.3.0 p50 / p95 / max | 0.4.0 p50 / p95 / max | Marked in 0.4.0 |
| --- | ---: | ---: | ---: | --- |
| Latin, proportional, embedded | 21 | 0 / 0 / 0 | 0 / 0 / 0 | glyph |
| Chinese, embedded | 13 | 0 / 0 / 0 | 0 / 0 / 0 | glyph |
| Mixed line, each of 0, 90, 180, 270 degrees | 13 | 0 / 0 / 0 | 0 / 0 / 0 | glyph |
| Mixed Chinese and English table | 46 | 2.224 / 7.737 / 11.095 | 0 / 0 / 0.063 | glyph (was fallback) |
| Vertical Chinese | 7 | 2.892 / 3.017 / 3.017 | 0 / 0 / 0 | glyph (was fallback) |
| Vertical beside horizontal | 12 | 2.642 / 10.87 / 10.87 | 0 / 0 / 0 | glyph (was fallback) |
| Latin, not embedded | 20 | 0 / 0 / 0 | 0 / 0 / 0 | glyph |
| Chinese, not embedded | 6 | 0.58 / 0.83 / 0.83 | 0.58 / 0.83 / 0.83 | glyph; the integration says approximate |
| Letter spacing of 1.5 pt | 8 | 2.924 / 9.033 / 9.033 | 2.924 / 9.033 / 9.033 | uniform-fallback, approximate |

On Linux (ubuntu-24.04, Chromium 138.0.7204.15, Firefox 139.0, WebKit 18.5), 0.4.0 left no ink outside for embedded text in
all three browsers, at all rotations, in the table and in vertical text. The largest values elsewhere were 0.05 pt for Latin
that is not embedded (Chromium only), 0.205 pt for Chinese that is not embedded, and 8.908 pt for letter spacing.

A rectangle is the character's cell, so it is larger than the ink. The distance from the inline edges to the ink in 0.4.0:

| Case | p50 | p95 | max |
| --- | ---: | ---: | ---: |
| Latin, embedded | 0.917 | 1.515 | 1.735 |
| Chinese, embedded | 0.625 | 10.375 | 10.75 |
| Mixed line, all rotations | 0.721 | 1.497 | 1.511 |
| Mixed table | 0.555 | 1.187 | 1.875 |
| Vertical Chinese | 0.625 | 10.125 | 10.125 |
| Vertical beside horizontal | 0.791 | 1.5 | 1.511 |
| Latin, not embedded | 0.835 | 1.47 | 1.485 |
| Chinese, not embedded | 0.5 | 0.625 | 0.625 |
| Letter spacing | 2.924 | 11.533 | 11.533 |

The large Chinese values are the full stop and comma, which fill one corner of a full-width cell. Substitute fonts depend
on the machine: the Chinese one here was a macOS system font. Right-to-left text, ligatures and OCR boxes were not
measured against ink. `test/layout.test.js` repeats a small version of this check in Node.js with a 0.3 pt limit.

## Check many decisions

One document of 200 pages, 40 confirmed quotations, the extraction and the decisions read back from JSON. All 40 decisions are
checked with `revalidatePdfConfirmation` against the same extraction object, 15 rounds. macOS arm64, Node 24.22.3, 2026-12-24.
Other work ran on the machine (load 43 to 156), so the smallest value is the most useful one.

| Text | 0.4.0, 40 checks: min / median ms | 0.5.0, 40 checks: min / median ms | 0.5.0, one check: median ms |
| --- | ---: | ---: | ---: |
| 1,500 characters per page | 56 / 100 to 350 | 8 / 10 to 14 | 0.2 |
| 3,000 characters per page | 83 / 123 to 499 | 8 / 10 to 34 | 0.2 |
| 6,000 characters per page | 151 / 277 to 1,084 | 10 / 14 to 17 | 0.25 |
| 3,000 characters per page, all from OCR | 112 / 157 to 663 | 18 / 25 to 75 | 0.45 |

0.4.0 made the digest of every character again for each decision. 0.5.0 remembers the digest per page object together with the
text it came from, and uses it only while the page still has exactly that text. An extraction that is parsed again for every
decision has new page objects, so each check costs as much as before (1.4 to 5 ms), and more with OCR (6 instead of 3 ms).

## Other baselines

`node --expose-gc scripts/bench.mjs`, median of seven warm runs except five for PDF decoding:

| Work | Median ms | Heap delta MB | RSS MB |
| --- | ---: | ---: | ---: |
| Resolve same revision, 2M code points | 1.71 | 0.2 | 61.1 |
| Search another revision, 2M code points | 2.09 | 0.8 | 62.1 |
| Relocate with context, 2M code points | 3.36 | 1.0 | 62.4 |
| 1M overlapping input, 1,000 candidates plus truncation | 0.50 | 1.8 | 64.4 |
| W3C UTF-16 round trip ×1,000 | 90.68 | 1.8 | 65.2 |
| Extract 100 pages (44,954 bytes) | 132.72 | 20.7 | 183.4 |
| Highlight ×1,000 on the 100-page map | 87.64 | 3.2 | 180.6 |

Heap deltas reflect GC timing, not retained size. RSS is process-wide. Compare runs on the same machine;
no production PDFs, network, OCR engine or browser timing is included.
