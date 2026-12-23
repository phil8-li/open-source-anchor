# Measurements

Linux x64, Node 22.23.2, AMD EPYC 7B13, 64 logical CPUs visible. Synthetic local runs, not throughput promises.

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
