# Checking many quotes in one revision

Use a batch when several anchors name the same document and you have one current revision. The results follow input order, including duplicates. A candidate in another revision is still a suggestion, not a confirmed occurrence.

```js
import {anchor, resolveBatch, relocateBatch} from 'open-source-anchor'
import {extractPdf, resolvePdfBatch, relocatePdfBatch, revalidatePdfBatch} from 'open-source-anchor/pdf'

const identity = {scope: 'notes', id: 'weather', version: '2'}
const original = {...identity, version: '1', pages: ['Rain and sun']}
const refs = [anchor(original, {page: 1, start: 0, end: 4}), anchor(original, {page: 1, start: 9, end: 12})]
const source = {...identity, pages: ['Today: Rain and sun']}
const statuses = resolveBatch(refs, source)
const reviews = relocateBatch(refs, source, {includeContext: true, maxCandidates: 3})

// Keep the extraction when checking a PDF. A plain source cannot describe unread pages.
// A synthetic one-page reader stands in for an open PDF.js document.
const extraction = await extractPdf({numPages: 1, getPage: async () => ({
  view: [0, 0, 300, 200],
  getTextContent: async () => ({items: [{str: source.pages[0], width: 110, height: 12,
    transform: [12, 0, 0, 12, 20, 150]}]}),
})})
const decisions = [] // Supply full confirmations saved after a person chose each occurrence.
const checks = resolvePdfBatch(refs, extraction, identity)
const choices = relocatePdfBatch(refs, extraction, identity, {includeSameRevision: true})
const validations = revalidatePdfBatch(decisions, extraction, identity)
console.log(statuses.map(result => result.status), checks.map(result => result.status))
```

Each result has the same fields as the corresponding single call. Limits apply to **each** quote, not to the batch as a whole. Overlapping matches count. The array of results is new; core results can be edited independently. PDF results are frozen. Confirmation is still individual and requires a human choice. Keep the entire confirmation for `revalidatePdfBatch`. A broken extraction reopens saved decisions; ordinary anchors still require valid inputs.

Pass a dense array with its own elements. A non-array or a hole throws `invalid batch`. An empty array still checks the source or extraction, identity and options. Input fields are snapshotted once. If provided, options are checked after the first reference and before the next.

## Costs and limits

Every call builds its own temporary index for distinct quotes. The page scan checks a selected four-unit UTF-16 substring and compares the full quote before counting a match. Shorter quotes use native substring search. There is no normalization, page joining or approximate matching. A quote stops accumulating hits after the second for resolution or one beyond its candidate limit for listing. Position checks and context can require a code-point array for each affected page. The index is not retained after the call.

For a single quote prefer the single API. Many distinct short strings, many quotes sharing the same four-unit substrings, or large candidate and context limits can increase work and memory. Split large batches if their returned reviews would exceed the host's memory budget.

From a checkout run `node --expose-gc scripts/bench-batch.mjs` for a synthetic comparison on 10,000 distinct quotes over 2,000,000 code points. It checks every result against the corresponding single call, alternating run order. Three observations are a smoke measurement: p95 is the slowest one. Process peak RSS includes fixture setup and both sets of results. Timings exclude PDF extraction and do not predict performance for other documents.

For a mix of missing, conflicting, overlapping, repeated and unchanged quotes, run `node --expose-gc scripts/bench-batch-10k.mjs --revision "$(git rev-parse --short HEAD)" --rounds 3`. It also checks revalidation against a partial PDF extraction, uses an independent code-point oracle, and prints the corpus fingerprint. Run `node scripts/bench-batch-10k.mjs --self-test` for the smaller untimed check.
