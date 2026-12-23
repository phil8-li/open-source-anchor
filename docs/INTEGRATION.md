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

## The record and concurrent reviewers

`createReview(storage, key)` needs one storage method: `update(key, change)`. It must be atomic across all tabs and
users. It passes the stored string (or `null`) to the synchronous `change` and writes the returned string, or nothing
for `undefined`. On a server, use a transaction or a conditional write.

`confirm`, `reject`, `reopen`, `addOcr` and `discard` take the record that the person looked at, or its
`{reviewId, revision}`. If the stored review is in another state, or the argument is missing, the result is
`{status: 'conflict', record}` and nothing is written. The person reviews the returned record and decides again.
`record` is `null` when the review was deleted; the page then offers to open the file again. Every new review has its own
random `reviewId`, because a review that was deleted and started again begins at revision 1 once more.
`discard` needs no argument for a record that cannot be read. `open` checks the file, the quotation and the version label
before it writes, so nothing is stored that cannot be read back.

The history only grows: `confirmed`, `rejected`, `reopened`, `invalidated`. When new text no longer supports a
confirmation, the same write that stores the text also adds `invalidated`. Reopening the old file does not undo it.
A rejection covers only the version and the text that were on screen. Another version, changed text, a removed page or
text from OCR invalidates it in the same way. A file that was only rotated does not.
The stored extraction, not the one in the tab, is what a confirmation is checked against.

Page geometry is not part of the extraction fingerprint. If a page is only rotated, the decision stays valid. Always draw
from the geometry of the file you just opened; `open` replaces it and keeps saved OCR text.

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
| `sameVersion` | The quotation is from this version, so nothing moved. Use `verifyPdfAnchor` or `resolvePdf`. | `chooseAnotherFile` |

The core function `extractPdfBytes` reports every one of the file problems as `invalid PDF`. It has no password option on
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

## How exact a highlight is

`describeHighlight` returns `position` and `inkMeasured: false`. The rectangle comes from the font's advance widths, not
from painted pixels.

- `advanceWidths`: every character width is known.
- `approximate`: a width is unknown, the text came from OCR line boxes, or the page uses a font that is not embedded.
  The page draws a dashed outline and says so in words. A state loaded from another tab is approximate too, until this
  tab opens the file and knows its fonts.

See the [measured distance to the ink](BENCHMARKS.md#highlight-and-painted-ink).

## Limits

- A page with a text layer can also contain a picture of text. PDF.js cannot see it, so the page still counts as read.
- An embedded font can lack the table that maps its glyphs to characters. PDF.js then returns other characters and reports
  nothing. A copy in such a font is not found, and the page still counts as read.
- After a rejection the page offers only “Review again”. An unread page can be read after a match is confirmed, or by the
  host with `addOcr`, not directly from the rejected state.
- PDF.js repairs some damage without a report. Text lost in such a repair is not detected. One known case: PDF.js skips a
  form with an invalid entry, for example `/OC`, so text inside that form in a font that cannot be read is not reported.
- PDF.js does not read text inside a tiling pattern. It counts as part of the picture.
- The example handles one quotation for each document and shows at most 10 matches; `moreCandidates` says when there are more.
- Native Safari and screen readers were not tested, and Firefox only on Linux. See [verification](TESTING.md#browser-checks).
