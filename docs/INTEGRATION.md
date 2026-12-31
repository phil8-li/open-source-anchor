# Reference integration

`demo/review/` is a small, complete host for reviewing a quotation in a PDF (SA-15). Run `npm run demo`, then open
`/demo/review/` at the printed address. Copy the files you need; they are examples, not entry points of the package.

| File | Role |
| --- | --- |
| [host.js](../demo/review/host.js) | Opens files, keeps one review as JSON, says what to show. No DOM. Uses `open-source-anchor/pdf`, `/ocr` and `/viewer` only. |
| [storage.js](../demo/review/storage.js) | IndexedDB and in-memory storage behind one method |
| [app.js](../demo/review/app.js), [index.html](../demo/review/index.html) | The page |
| [documents.js](../demo/review/documents.js) | Invented files and a fixed OCR transcript |

## Who is responsible for what

The library compares text and reports evidence. The host owns:

- **Identity**: scope, document ID and version label, and who the person is. The library cannot check them.
- **Storage**: the record, its access rules, retention and backup. The example keeps extracted text in this browser.
- **Permissions**: `coveragePolicyMet` is an input for your own check. It is not a permission, and neither is `confirmed`.
- **OCR quality**: the example adds a fixed transcript. The library only checks its shape and keeps its uncertainty.

## Two facts, shown separately

`describeReview(record)` returns both, and the page shows both.

| Field | Question it answers |
| --- | --- |
| `occurrence` | Did a person choose this place, and does that choice still hold? `needsChoice`, `confirmed`, `reopened`, `rejected` or `noMatch` |
| `document` | Which pages were completely read, and does that prove the quotation occurs once? `coverage`, `readPages`, `missingPages`, `uncertainPages`, `incompletePages`, `uniquenessProven`, `multipleMatches` |

`nextAction` names one step: `chooseMatch`, `readPage` (with the page), `reopen`, `chooseAnotherFile` or `none`.
A confirmation with page 2 unread stays a valid local choice, and the next step is page 2.

`uniquenessProven` is about the exact character sequence in the text that was read. The page therefore says “The text has
one exact match”, not that the document says it once: see [limits](#limits).

## Confirm a passage in its own version

A person selects a passage and wants to confirm it in the version that is open. No other version is needed, and no invented
version label. Ask `relocatePdf` to list the matches inside the version, too:

```javascript
const here = {includeSameRevision: true, includeContext: true}
const review = relocatePdf(ref, extraction, identity, here)
// The place the person selected is the candidate whose page, start and end equal review.from. Show the others beside it.
const decision = confirmPdfRelocation(ref, extraction, identity, chosen, {humanSelected: true})
```

1. Call `confirmPdfRelocation` only for a place that the person selected. Store the whole decision as JSON.
2. On every use, call `revalidatePdfConfirmation(decision, extraction, identity)`. Only `valid` permits use.
3. If it returns `reopenReview`, show its reasons. Then call `relocatePdf(decision.anchor, extraction, identity, here)` and let
   the person choose again. A candidate from the earlier list is refused, because the reading changed.

The review is always `candidate`, `ambiguous`, `missing` or `needsExtraction`, with the same coverage fields as for another
version. The list holds at most `maxCandidates` places (10 unless you set it, at most 1000). If `truncated` is true, the
selected place can be missing from it. The [packed example](../example.mjs) lists matches before and after a second page reveals a copy. Confirmation requires a selection.

The example page does not do this. Its record follows one quotation into other versions, one record for each document. To open
the version the quotation came from would replace the newer document in that record and end its decision, so `open` answers
`sameVersion` and changes nothing.

## Keep decisions for a long time

- The order of the keys in stored JSON does not matter. Decisions from 0.3.0 and 0.4.0 are read as they are.
- Do not add your own keys to a decision or an anchor. They are refused, and the result is `reopenReview` with
  `staleCandidate`. Store who decided and when beside the decision. An extraction may carry your keys.
- A page that was turned, cropped or given another label keeps its decisions. Only its text and its coverage count.
- Read the stored extraction once and check all decisions against that same object. The library then reads each long page once:
  see the [measurement](BENCHMARKS.md#check-many-decisions).
- A decision ID is made from the content of the decision. If the reading changes and then changes back, the same choice gives
  the same ID, and one `DecisionLog` does not record it twice. Start a new log for that review.

## The record and concurrent reviewers

`createReview(storage, key)` needs one storage method: `update(key, change)`. It must be atomic across all tabs and
users. It passes the stored string (or `null`) to the synchronous `change` and writes the returned string, or nothing
for `undefined`. On a server, use a transaction or a conditional write.

`confirm`, `reject`, `reopen`, `addOcr` and `discard` take the record that the person looked at, or its
`{reviewId, revision}`. If the stored review is in another state, or the argument is missing, the result is
`{status: 'conflict', record}` and nothing is written. The person reviews the returned record and decides again.
`record` is `null` when the review was deleted; the page then offers to open the file again. Every new review has its own
random `reviewId`, because a review that was deleted and started again begins at revision 1 once more.
`discard` needs no argument for a record that cannot be read. `open` makes a plain copy of its input as JSON keeps it, checks
that copy and stores the same copy, so nothing is stored that cannot be read back. A store may return keys in another order.

The history only grows: `confirmed`, `rejected`, `reopened`, `invalidated`. When new text no longer supports a
confirmation, the same write that stores the text also adds `invalidated`. Reopening the old file does not undo it.
A rejection covers only the version and the text that were on screen. Another version, changed text, a removed page or
text from OCR invalidates it in the same way. A file that was only rotated does not.
The stored extraction, not the one in the tab, is what a confirmation is checked against.

Page geometry is not part of the extraction fingerprint. If a page is only rotated, the decision stays valid. Always draw
from the geometry of the file you just opened; `open` replaces it and keeps saved OCR text. If the page can no longer be
opened at all, the saved geometry stays.

## Open files, and recover when they do not open

`openPdf({pdfjs, bytes, password, assets, visit})` returns `ready` or a recovery state. It never throws a PDF.js message.

| `problem` | Meaning | `nextAction` |
| --- | --- | --- |
| `passwordRequired`, `passwordIncorrect` | The file is encrypted | `enterPassword` |
| `damagedFile` | PDF.js found no valid PDF structure | `chooseAnotherFile` |
| `unsupportedFile` | Any other failure, for example an unknown encryption method | `chooseAnotherFile` |
| `emptyFile` | No bytes | `chooseAnotherFile` |
| `readerMissing` | `pdfjs-dist` is not installed | `installReader` |
| `storedReviewUnreadable` | The saved record is not valid. It is not changed. | `discardStoredReview` |
| `storageUnavailable` | The write failed | `retry` |
| `invalidInput` | The extraction, the quotation or the document identity is not valid, or they belong to different documents. Nothing was stored. | `chooseAnotherFile` |
| `sameVersion` | The quotation is from this version. This record is for other versions; see [above](#confirm-a-passage-in-its-own-version). To check only: `resolvePdf` for a plain anchor, `verifyPdfAnchor` for a saved decision. | `chooseAnotherFile` |
| `limitReached` | The file was read only up to `maxPages` or `maxCharsPerPage`. The library never confirms such a reading. Nothing was stored. | `chooseAnotherFile` |
| `wrongReview` | The saved record is about another document or another quotation. It is not changed. | `chooseAnotherFile` |
| `ocrRejected` | `addOcr` got text that `applyOcrResults` refuses, for example for a page that was read. Nothing was stored. | `retry` |

The core function `extractPdfBytes` reports every one of the file problems as `invalid PDF` and sets `error.code` to
`'passwordRequired'` when PDF.js asked for a password, or `'invalidPdf'` otherwise. It has no password option on
purpose: open the file with PDF.js and pass the document to `extractPdf`, as `openPdf` does.

**Passwords.** The password is an argument of one call. `openPdf` passes it to PDF.js and destroys the task when it is
done. It is not in the result, the record, an error or the console. The page clears the field before PDF.js answers, and
also when a person chooses or opens another file or leaves the page without using what was typed. The password goes to the
file that asked for it, even if the picker shows another one. The field has no `name`, so a form submission cannot put it
in an address. JavaScript strings cannot be erased from
memory; the promise is that no reference is kept, not that the memory is wiped. A browser can still offer to save what a
person types into a password field; that is the person's choice and outside the page.

## Chinese, Japanese and Korean fonts

Many of these fonts are named in the file but not embedded, and need character maps that ship with PDF.js. Pass them:

```javascript
const assets = {cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/'}
```

In Node.js these are folder paths that end with a slash, not `file:` addresses. Without the maps PDF.js drops the text
and reports no error. The adapter marks such a page `incompleteText: true`, so it counts as uncertain and uniqueness is
not proven. Open the file again with the maps, or replace the page text with `applyOcrResults`.

## Form fields, notes and stamps

PDF.js does not return the text of a filled form field, a note or a stamp as page text. The adapter looks for it in the drawing
operators and in the entries of the annotations, and marks the page `incompleteText: true`. The quotation can then be cited,
but it is never called unique or missing. To read such a page completely, give its whole text, with the fields, to `applyOcrResults`.

| Marks the page | Does not mark it |
| --- | --- |
| Any text that an annotation draws, except white space | A frame, a line, a signature field without text |
| The value of a field, also without an appearance or with an old one, and its default value | An empty field |
| The chosen entry of a menu, every entry of a list | A menu with nothing chosen |
| A selected check box or radio button | One that is not selected |
| The comment of a sticky note, a free text note, a highlight, a stamp or another markup | Its author and date; the description of a link or a field for assistive technology |
| A stamp or a push button without an appearance: readers write its name or caption, and PDF.js does not give it | Anything hidden, or not for the screen (`Hidden`, `NoView`) |

A highlight tool can store the highlighted words as the comment. Such a page is marked too, because the adapter cannot tell.

The same mark is set when PDF.js cannot give the drawing operators or the annotations, because then nobody checked for lost text.

## Opt-in extraction and review options

Default extraction keeps `extractionId` stable on clean files while marking garbled/unmapped glyphs, unbalanced `BT`/`ET`
text blocks, hidden Optional Content layers, XFA-only forms, and visible `/Redact` annotations as `incompleteText: true`.
Hosts that want stricter visual evidence, layout-aware review, or per-item glyph alignment can enable five opt-in flags:

- `evidence: 'report' | 'strict'` on `extractPdfBytes` / `extractPdf`: `'report'` attaches `page.evidence`
  (`{invisibleText, imageArea, drawnStamp}`) without changing coverage or `extractionId`. `'strict'` also marks the page
  `incompleteText: true` when invisible OCR text (`Tr=3` or `7`), a drawn-appearance stamp, or raster images covering at
  least 25% of the visible page are present.
- `mergedRuns: true` on `extractPdfBytes` / `extractPdf`: evaluates glyph advance alignment per text item instead of
  declining the whole page when one line merges or splits operators. Items whose glyphs align within 0.5 pt get
  `geometryPrecision: 'glyph'`.
- `annotationText: true` on `extractPdfBytes` / `extractPdf`: attaches `page.annotations` (`[{kind, text, rect?}]`) for
  visible form fields, selected checkboxes/radios, and markup comments separately from `page.text` (never copying author
  names, field names, or password values) while keeping `incompleteText: true`.
- `layoutCopies: true` on `relocatePdf` / `relocatePdfBatch` / `computeReviewState`: adds `layoutCopies: {count, truncated}`
  counting all copies that match under reflow rules, including copies wrapped across lines.
- `inferredSpaces: true` on `relocatePdfReflow` / `computeReviewState`: allows spaces in `page.inferredSpaces` (spaces PDF.js
  synthesized from visual gaps such as wide letter-spacing) to collapse as transform `'inferred-space'`. Painted spaces stay
  intact and two numbers are never joined.

## How exact a highlight is

`describeHighlight` returns `position` and `inkMeasured: false`. The rectangle comes from the font's advance widths, not
from painted pixels.

- `advanceWidths`: every character width is known (`geometryPrecision: 'glyph'`).
- `approximate`: a width is unknown (`geometryPrecision: 'uniform-fallback'`), the text came from OCR line boxes, or the
  page uses a font that is not embedded. Seeing `precisionReason: 'unmatched-text'` on a fallback box means per-glyph font
  metrics could not be safely paired with the drawing operators so the rectangle used uniform character widths — **not** that
  the text match failed. Your code-point offsets remain exact, and `{mergedRuns: true}` aligns most real-engine runs.
  The page draws a dashed outline and says so in words. A state loaded from another tab is approximate too, until this
  tab opens the file and knows its fonts.

See the [measured distance to the ink](BENCHMARKS.md#highlight-and-painted-ink).

## Limits

- **Exact Unicode matching (`-` vs `−`):** the library compares exact Unicode code points with no character folding. A
  typographic minus sign `−` (U+2212) does not match an ASCII hyphen-minus `-` (U+002D), curly quotes do not match straight
  quotes, and NFC does not match NFD. Only the reflow review reads a ligature or an Arabic presentation form (such as U+FEFB,
  lam-alef) as its letters, with the transform `'ligature'`.
- **Line-wrapped copies:** in default mode, `uniquenessProven` checks exact character sequences in extracted page text; a
  copy that breaks to a new line is another sequence (`\n`) and is not counted unless you pass `layoutCopies: true` to
  `relocatePdf` or inspect `relocatePdfReflow`.
- **Text inside images and remaining visibility blind spots:** a page with a text layer can also contain a raster image of text, an invisible OCR layer, or a drawn-appearance stamp. Default mode leaves such pages `complete` for backward compatibility; pass `evidence: 'strict'` (or `'report'`) to flag invisible `Tr=3/7` text, drawn stamps, and raster images covering **25% or more of the visible page (`imageArea >= 0.25`)**. Even with `evidence: 'strict'` enabled, a page still reports `complete` for text painted under an opaque black bar (a false redaction without a `/Redact` annotation), white-on-white / opacity-0 / clipped-away text, raster images covering less than 25% of the visible page (`imageArea < 0.25`), and handwritten vector `/Ink` annotations.
- **Plausible wrong characters outside Indic scripts:** garbled control characters, `U+FFFD`, noncharacters, in-word PUA
  code points, misplaced Indic vowel signs/viramas, and swapped Arabic/Hebrew multi-letter glyphs are flagged by default. A
  broken `/ToUnicode` table that happens to map glyphs onto plausible ordinary Latin letters with no control or replacement
  characters cannot be distinguished from real text without visual inspection or OCR.
- **Silent content-stream cuts:** unbalanced `BT`/`ET` text blocks catch most mid-stream truncations, but a cut that lands
  cleanly between two complete `BT ... ET` blocks leaves no syntactic trace (about 3 of 74 cut positions in synthetic tests).
- After a rejection the page offers only “Review again”. An unread page can be read after a match is confirmed, or by the
  host with `addOcr`, not directly from the rejected state.
- PDF.js repairs some damage without a report. Text lost in such a repair is not detected. One known case: PDF.js skips a
  form with an invalid entry, for example `/OC`, so text inside that form in a font that cannot be read is not reported.
- PDF.js leaves out an annotation that it cannot read, without a report. Visible `/Redact` annotations now mark the page
  `incompleteText: true`, though PDF.js still omits the replacement overlay text from page text.
- PDF.js does not read text inside a tiling pattern. It counts as part of the picture.
- The example handles one quotation for each document and shows at most 10 matches; `moreCandidates` says when there are more.
- Native Safari and screen readers were not tested, and Firefox only on Linux. See [verification](TESTING.md#browser-checks).
