// From a checkout: node scripts/eval-reflow.mjs <adapter.mjs> [--pdf] [--details]
// Export suggest({ref,origin,doc,unreadPages,gaps,originExtraction?,extraction?}).
// Return an ordered array, or {candidates} / {suggestions}; each entry is
// {segments:[{page,start,end,quote?},...]} or a single page-local range.
// Only the original anchor and the two revisions are sent to the adapter.
import assert from 'node:assert/strict'
import {readFileSync, existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {check, generate, slice} from './reflow-corpus.mjs'

const digests = {
  'day1-reflow-100': '20197c1a655172188f07d32f26c51acaed6154984a385f5ecae41ee010ff4490',
  'reflow-1000': '4de623dd624aae9b2f836a1d6158d05dceafc1ce6eac64f30f587832de16f8a3',
}
export function loadSuite(day1) {
  const name = day1 ? 'day1-reflow-100' : 'reflow-1000'
  const file = new URL(`./${name}.json`, import.meta.url)
  const text = existsSync(file) ? readFileSync(file, 'utf8') : JSON.stringify(generate(day1)) + '\n'
  assert.equal(createHash('sha256').update(text).digest('hex'), digests[name], 'Fixture digest mismatch')
  const suite = JSON.parse(text)
  check(suite)
  return suite
}
function input(row, document) {
  const {v1, v2, gaps, id, originExtraction, extraction} = document
  const identity = {scope: 'field-guides', id, version: 'v1'}
  const parts = row.from.map(range => ({...identity, ...range, quote: slice(v1, range)}))
  return structuredClone({ref: parts.length === 1 ? parts[0] : {...identity, segments: parts},
    origin: {...identity, pages: v1}, doc: {...identity, version: 'v2', pages: v2},
    unreadPages: gaps.map(g => g.page), gaps, originExtraction, extraction})
}
function grade(answer, row, pages) {
  const candidates = Array.isArray(answer) ? answer : answer?.candidates ?? answer?.suggestions
  assert(Array.isArray(candidates), 'adapter must return ranked suggestions')
  const safe = item => item.status !== 'verified' && item.uniquenessProven !== true && typeof item.score !== 'number'
  assert(safe(answer), 'suggestions only')
  let rank = 0
  for (const [i, candidate] of candidates.entries()) {
    assert(safe(candidate), 'unsafe candidate')
    const parts = candidate.segments ?? [candidate]
    assert(Array.isArray(parts) && parts.length > 0)
    let correct = parts.length === row.expected.length
    for (const [j, range] of parts.entries()) {
      const {page, start, end, quote} = range
      assert([page, start, end].every(Number.isSafeInteger) && page > 0 && page <= pages.length && start >= 0 &&
        start < end && end <= [...pages[page - 1]].length, 'invalid range')
      if (quote !== undefined) assert.equal(quote, slice(pages, range), 'candidate text does not match raw coordinates')
      const expected = row.expected[j]
      if (!expected || expected.page !== page || expected.start !== start || expected.end !== end) correct = false
    }
    if (correct && !rank) rank = i + 1
  }
  return {rank, returned: candidates.length}
}
function counts() {
  return {positive: 0, top1: 0, top3: 0, noSuggestions: 0, wrongOnly: 0, belowTop3: 0,
    negatives: 0, falsePositives: 0, gapTraps: 0, gapViolations: 0, gapCandidates: 0, errors: 0}
}
function record(group, kind, {rank, returned, error}) {
  if (error) group.errors++
  if (kind === 'positive') {
    group.positive++
    if (rank === 1) group.top1++
    if (rank && rank <= 3) group.top3++
    else if (!returned) group.noSuggestions++
    else if (!rank) group.wrongOnly++
    else group.belowTop3++
  } else if (kind === 'negative') {
    group.negatives++
    if (returned) group.falsePositives++
  } else {
    group.gapTraps++
    if (returned) group.gapViolations++
    group.gapCandidates += returned
  }
}
function finish(c) {
  const pct = n => c.positive ? 100 * n / c.positive : null
  return {...c, top1Pct: pct(c.top1), top3Pct: pct(c.top3), top3FalseNegativePct: pct(c.positive - c.top3),
    completeMissPct: pct(c.noSuggestions + c.wrongOnly), wrongOnlyPct: pct(c.wrongOnly),
    falsePositivePct: c.negatives ? 100 * c.falsePositives / c.negatives : null}
}
export async function evaluate(suite, suggest, details = false) {
  const all = counts(), exporters = {}, transforms = {}, failures = []
  for (const row of suite.cases) {
    const document = suite.documents[row.document]
    let result, answer
    try {
      answer = await suggest(input(row, document))
      result = grade(answer, row, document.v2)
    } catch (error) {
      // An exception never silently passes even when the correct result was empty.
      const candidates = Array.isArray(answer) ? answer : answer?.candidates ?? answer?.suggestions
      result = {rank: 0, returned: Array.isArray(candidates) ? candidates.length : 0, error: error.name || 'error'}
    }
    if (result.error || (row.kind === 'positive' ? result.rank !== 1 : result.returned > 0)) {
      failures.push({id: row.id, ...result})
    }
    for (const group of [all, exporters[row.exporter] ??= counts(), transforms[row.category] ??= counts()]) {
      record(group, row.kind, result)
    }
  }
  const groups = map => Object.fromEntries(Object.entries(map).map(([k, c]) => [k, finish(c)]))
  return {name: suite.name, total: finish(all), byExporter: groups(exporters), byTransform: groups(transforms),
    ...(details ? {failures} : {}), pass: all.top3 >= all.positive * 0.95 && !all.gapViolations && !all.falsePositives && !all.errors}
}
function selfTest(suite) {
  const row = suite.cases.find(r => r.expected.length === 2), pages = suite.documents[row.document].v2
  const hit = {segments: row.expected}, miss = {segments: row.expected.slice(0, 1)}
  assert.equal(grade([hit], row, pages).rank, 1)
  assert.equal(grade([miss, miss, hit], row, pages).rank, 3)
  assert.equal(grade([miss, miss, miss, hit], row, pages).rank, 4)
  assert.equal(grade([{...row.expected[0], start: row.expected[0].start + 1}], row, pages).rank, 0)
  assert.throws(() => grade({status: 'verified', candidates: [hit]}, row, pages))
  const trap = suite.cases.find(r => r.kind === 'gap-trap')
  const stats = counts()
  record(stats, trap.kind, grade([{segments: trap.trap}], trap, suite.documents[trap.document].v2))
  assert.equal(stats.gapViolations, 1)
  console.log(suite.name, check(suite), 'coordinates and scorer verified')
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2)
  const suites = [loadSuite(true), loadSuite(false)]
  if (args.includes('--pdf')) suites.push(await (await import('./reflow-pdfs.mjs')).pdfSuite())
  if (args.includes('--self-test')) {
    for (const suite of suites) {
      if (suite.cases.some(r => r.kind === 'gap-trap')) selfTest(suite)
      else console.log(suite.name, check(suite))
    }
  } else {
    const baseline = args.includes('--baseline')
    const adapter = args.find(arg => !arg.startsWith('--'))
    assert(adapter || baseline, 'Supply an adapter path or --baseline or --self-test')
    const {suggest} = baseline ? await exactBaseline() : await import(pathToFileURL(adapter))
    assert.equal(typeof suggest, 'function')
    const reports = []
    for (const suite of suites) reports.push(await evaluate(suite, suggest, args.includes('--details')))
    console.log(JSON.stringify(reports, null, 2))
    if (reports.some(r => r.total.errors || (!baseline && !r.pass))) process.exitCode = 1
  }
}
async function exactBaseline() {
  const {relocate} = await import(pathToFileURL('index.js'))
  // The old API cannot suggest a moved span. Count those as misses, not exclusions.
  return {suggest: ({ref, doc}) => ref.segments ? [] : relocate(ref, doc)}
}
