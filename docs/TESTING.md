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
node scripts/consumer-check.mjs open-source-anchor-0.5.0.tgz "$work/app" \
  --tsc "$work/tools/node_modules/.bin/tsc" --pdfjs pdfjs-dist@6.5.438 --react
```

The consumer must be outside the checkout. The script installs only the tarball offline, checks installed
Markdown links, runs the executable README blocks and example, compiles strict NodeNext declarations
with `exactOptionalPropertyTypes` and no DOM library, then repeats the example and page-proxy check with
PDF.js installed. With `--react` the script installs React and matching types separately, renders the overlay, and compiles a component. Test scripts are
checkout tooling, not part of the tarball. See [measurements](BENCHMARKS.md) and [matrix](REQUIREMENTS.md).

The same run loads the packed [reference integration](INTEGRATION.md) without PDF.js, then with it, and starts the
packed demo server.

## Browser checks

These need Playwright and axe-core, which are not dependencies. Install them in a folder outside the checkout:

```sh
npm install --prefix "$work/browsers" playwright@1.53.0 axe-core
npx --prefix "$work/browsers" playwright install chromium firefox webkit
node scripts/review-check.mjs --playwright "$work/browsers" --browsers chromium,firefox,webkit
node scripts/overlay-error.mjs --playwright "$work/browsers" --browsers chromium,firefox,webkit
```

`review-check.mjs` drives both demo pages: keyboard only, focus after each action, live text, saved decisions after a
reload, two tabs at once, a review deleted elsewhere, a change elsewhere during a recovery screen, password traces and unused passwords, recovery states, axe (WCAG
2.0 to 2.2 A and AA, and best practice) and 320 CSS pixels. `overlay-error.mjs` measures [highlights against painted
ink](BENCHMARKS.md#highlight-and-painted-ink).

Result for 0.5.0 on 2026-12-24, macOS arm64:

| Browser | Result |
| --- | --- |
| Chromium 138.0.7204.15 | 20 of 20 checks, 29 states without an axe violation |
| WebKit 18.5 (Playwright) | 20 of 20 checks, 29 states without an axe violation |
| Firefox 139 (Playwright) | **Not tested on macOS.** It does not start on this machine (macOS 27.2.1). See Linux below. |
| Native Safari | **Not tested.** Playwright WebKit is not Safari. |
| Screen readers and other assistive technology | **Not tested.** |

Playwright's WebKit reaches buttons with Option+Tab on macOS, and the script does the same.

[`browsers.yml`](https://github.com/phil8-li/open-source-anchor/blob/main/.github/workflows/browsers.yml) runs both scripts for each pull request, apart from the test matrix.
It has not run for 0.5.0. Result for 0.4.0 on 2026-12-23, GitHub Actions, ubuntu-24.04, run 51370032743:

| Browser | Result |
| --- | --- |
| Chromium 138.0.7204.15 | 18 of 18 checks, 26 states without an axe violation |
| Firefox 139.0 (Playwright) | 18 of 18 checks, 26 states without an axe violation |
| WebKit 18.5 (Playwright) | 18 of 18 checks, 26 states without an axe violation |

## Regression history

Use the `npm test` summary for the current count. The reflow corpus simulates four layout profiles.
The main text suite has 1,000 positives, 100 negatives and 50 unread-page traps. The PDF supplement uses one PDF writer for all
20 positive cases. Profile labels do not establish results for actual exports from different applications.
Run `node scripts/eval-reflow.mjs scripts/reflow-adapter.mjs --pdf` to include that supplement.

A separate 30-file real-engine evaluation corpus lives under `eval/real-files/` (excluded from the npm tarball) with PDFs made locally using Chrome Headless (Skia/PDF), Apple AppKit/CoreGraphics/CoreText/PDFKit/sips, and `rsvg-convert` (Pango + HarfBuzz + cairo). Run `node scripts/eval-real-files.mjs --mode default` and `--mode strict` to reproduce the [30-file real-engine report](https://github.com/phil8-li/open-source-anchor/blob/main/eval/real-files/REPORT.md).

For 0.3.0: the original scan reproduced local `verified` after flattening, the
initial proportional edge was 61.105 pt instead of 54.44 pt, and the grapheme guard, span API and OCR adapter were absent.
Regression coverage includes actual canvas draw origins, not only comparisons to the adapter's own rectangles.

For 0.4.0, five of the first six tests in `test/layout.test.js` failed on 0.3.0: lost text counted as read, its fingerprint, the
lost-text rule, the vertical origin and the table widths. One old assertion recorded the vertical defect and changed: see
[migration](MIGRATION.md#from-030-to-040). Ten single-line mutations of the new safeguards were each caught by the suite.

An independent review of the first 0.4.0 commit found six defects; a seventh and an eighth turned up while fixing them
(a font set with `gs` was missed, and the password form showed in other recovery states). Each has a regression test
that fails on that commit. The review also changed one assertion written for that commit, in `test/review-host.test.js`,
*any interleaving of three tabs*: before, an `invalidated` entry had to follow a confirmation; now it may also follow a
rejection. Calls in that file and in the installed-consumer check pass the record instead of its revision number.

A second review found that an extra `Q` inside a form XObject restored the font that the page had saved, so a lost second copy
was not reported (or text was reported lost that was not). A property test now builds 200 files with random `q`, `Q`, fonts
and nested forms and compares the report with what PDF.js reads when it has the character maps. While fixing it, two
related cases turned up: a form that calls itself, which PDF.js never ends, and text after a form that PDF.js refuses to
draw. Every new test failed before its fix.

For 0.5.0, two independent reviews of 0.4.0 found text in form fields and notes counted as read, a check that passed when it could not
run, OCR evidence that was not validated, and a stored review that the reference host could no longer read. The new tests for
these and for SA-16 failed before the fix. Three safeguards that were correct but untested have a test now: a candidate moved
to another real match, a page over the character limit, and one line that does not match its operator. 22 single-line mutations
of the safeguards touched in 0.5.0 are caught by the suite. 36,115 calls on 3,000 seeded inputs gave the same
bytes or the same error in 0.4.0 and 0.5.0 when no new option was used. `test/stored-0.3.0.json` and `test/stored-0.4.0.json`
were written by those releases. Do not make them again with newer code.

A review of 0.5.0 then found that the check saw only annotation text that PDF.js draws. A field without an appearance, or with an
old one, and the comment of a sticky note still counted as read. It also found that what an annotation draws made the highlights
of the whole page approximate, and that nested annotations ended too early. Each has a test that failed before the fix, on
files that PDF.js reads. 34 single-line mutations of these safeguards are caught by the suite.

The check asks PDF.js for the annotations of every page. For a page with links PDF.js then reads the text once more, so its
extraction takes about twice as long: 25 pages of 40 lines with 5 links each took 96 ms instead of 52 ms (median of 5, macOS
arm64, Node 24.22.3, load about 80). Without annotations it was 50 and 49 ms.

One old assertion changed, in `scripts/review-check.mjs`: see [migration](MIGRATION.md#from-040-to-050).

## Playground by hand

1. Run `npm run demo`; open the printed address, then repeat with `?svg`. Test keyboard traversal and resize.
2. Inspect the first quotation. No candidate should be selected. Choose one, confirm, and note partial coverage.
3. Simulate OCR failure and retry. The original confirmation must reopen when page 2 reveals a duplicate.
4. Compare and reject, reopen, then explicitly select page 2. The other occurrence must remain visible.
5. Try the second quotation for a unique match and the third for an empty state. Reset during loading.
6. Open `/demo/review/`, open the same file in two tabs, and decide in both.
7. Open “A filled form field”. The amount is on the page twice, one match is listed, and it is not called the only one.
