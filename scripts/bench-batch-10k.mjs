// Run from a checkout: node scripts/bench-batch-10k.mjs --self-test
// Full run: node --expose-gc scripts/bench-batch-10k.mjs --revision <commit> [--rounds 5]
// [--only resolve|relocate|relocatePdf|revalidatePdfConfirmation] [--adapter scripts/adapter.mjs]
// Adapter: named exports resolveBatch, relocateBatch, relocatePdfBatch, revalidatePdfBatch.
// Each takes the array of first arguments followed by the unchanged scalar API's remaining
// arguments. Return an ordered array (or promise thereof); include all indexing in the call.
// Without --adapter, look for those exports on the corresponding public entry points.

import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import * as os from 'node:os'
import {basename, resolve} from 'node:path'
import {performance} from 'node:perf_hooks'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual as equal, parseArgs} from 'node:util'

const seed = 0x7e1d2026
const identity = {scope: 'almanac', id: 'weather', version: 'v2'}
const earlier = {...identity, version: 'v1'}
const options = {includeContext: true, maxContextChars: 18, maxCandidates: 3}
const pdfOptions = {...options, includeSameRevision: true}
const missingPages = Array.from({length: 10}, (_, i) => 2 + 100 * i)
const uncertainPages = Array.from({length: 10}, (_, i) => 1 + 100 * i)
const methods = ['resolve', 'relocate', 'relocatePdf', 'revalidatePdfConfirmation']
const size = text => Array.from(text).length
const slice = (text, start, end) => Array.from(text).slice(start, end).join('')
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Build two editions, then capture positions from the text itself. No package imports.
function corpus() {
  let state = seed
  function random(n) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor(state * n / 2 ** 32)
  }
  const pick = items => items[random(items.length)]
  const weather = ['fine mist', 'a thin frost', 'a light shower', 'warm air', 'drifting fog', 'clear skies']
  const places = ['reed beds', 'low dunes', 'ponds', 'cliffs', 'hills', 'cedars', 'eastern slopes']
  const line = () => `At ${pick(['dawn', 'noon', 'sunset', 'midnight'])}, ${pick(weather)} over the ${pick(places)}. ` +
    `The wind turned ${pick(['west', 'north', 'south', 'east'])} at ${1 + random(28)} km/h. `
  const pages = [], originals = [], rows = []
  for (let page = 1; page <= 1000; page++) {
    const code = String(page).padStart(4, '0')
    const pair = String(Math.ceil(page / 2)).padStart(3, '0')
    const heading = 'Daily weather notes'
    const mixed = `🌦 ${code} · Cafe\u0301 terrace: ${pick(weather)} near the ${pick(places)}.`
    const short = `W-${code}`
    const long = `图表${code}：海面平静。 ` + line() + line() + line() + line()
    const twice = `Bay ${pair} — keep the gauge above the tide line.`
    const beat = `滴${code}·`
    const removed = `台站${code}：旧雨量计已移至山坡。`
    const same = `夜间${code}：薄云散去，可见星光。✨`
    const changed = `Plot ${code} received light rain.`
    const current = changed.replace('light', 'heavy')
    const body = [heading, mixed, line(), `Station ${short}`, long, line(), twice, beat.repeat(3),
      same, line(), current, line()].join('\n') + '\n'
    let text = body
    while (size(text) < 2000) text += line()
    pages.push(slice(text, 0, 2000))
    const oldPage = page % 1000 + 1
    const previous = `Draft\n${removed}\n` + text.replace(current, changed)
    originals[oldPage - 1] = previous
    function add(kind, quote, local = false) {
      const source = local ? text : previous
      const index = source.indexOf(kind === 'conflict' ? current : quote)
      assert(index >= 0)
      const start = size(source.slice(0, index))
      const ref = {...(local ? identity : earlier), page: local ? page : oldPage,
        start, end: start + size(quote), quote}
      rows.push({kind, page, ref})
    }
    add('mixed', mixed)
    add('short', short)
    add('long', long)
    add('pair', twice)
    add('overlap', beat.repeat(2))
    add('missing', removed)
    add('same', same, true)
    add('conflict', changed, true)
    add('heading', heading)
    rows.push({...structuredClone(rows.at(-9 + random(3))), kind: 'duplicate'})
  }
  for (let i = rows.length - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[rows[i], rows[j]] = [rows[j], rows[i]]
  }
  return {pages, originals, rows}
}

// Independent, exhaustive code-point oracle. Bucket by the first six points; compare
// the full quote at every possible start, including overlapping occurrences.
function groundTruth({rows, pages, originals}) {
  const buckets = new Map(), hits = new Map()
  for (const {ref, kind} of rows) {
    const {quote, version, page, start, end} = ref
    const actual = slice((version === 'v2' ? pages : originals)[page - 1], start, end)
    assert.equal(actual === quote, kind !== 'conflict')
    assert(size(quote) >= 6 && size(quote) === end - start)
    if (hits.has(quote)) continue
    const key = slice(quote, 0, 6)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push({quote, length: size(quote)})
    hits.set(quote, [])
  }
  pages.forEach((text, i) => {
    const chars = Array.from(text)
    assert.equal(chars.length, 2000)
    for (let start = 0; start <= chars.length - 6; start++) {
      const bucket = buckets.get(chars.slice(start, start + 6).join(''))
      if (!bucket) continue
      for (const {quote, length} of bucket) {
        const end = start + length
        if (chars.slice(start, end).join('') === quote) hits.get(quote).push({page: i + 1, start, end})
      }
    }
  })
  const counts = {mixed: 1, short: 1, long: 1, pair: 2, overlap: 2, missing: 0,
    same: 1, conflict: 0, heading: 1000, duplicate: 1}
  for (const row of rows) {
    const found = hits.get(row.ref.quote)
    assert.equal(found.length, counts[row.kind])
    if (row.kind === 'overlap') assert(found[0].end > found[1].start && found[0].page === found[1].page)
    if (row.kind === 'long') assert(size(row.ref.quote) >= 200)
    if (row.kind === 'mixed') assert(row.ref.quote.includes('🌦') && row.ref.quote.includes('\u0301'))
    row.hits = found
    row.read = found.filter(hit => !missingPages.includes(hit.page))
  }
  assert.equal(rows.length, 10000)
  assert.equal(new Set(rows.map(row => JSON.stringify(row.ref))).size, 9000)
  return hits
}

// Real public extraction on synthetic page proxies, not physical PDF decoding.
// Never flatten an extraction. Unread pages have no text; another ten pages have
// readable text but failed annotation scans. This setup is outside both timers.
async function extraction(pdf, pages, partial) {
  const result = await pdf.extractPdf({numPages: pages.length, async getPage(page) {
    return {
      view: [0, 0, 600, 800],
      async getTextContent() {
        const items = partial && missingPages.includes(page) ? [] :
          [{str: pages[page - 1], transform: [12, 0, 0, 12, 10, 760], width: 570, height: 12}]
        return {items}
      },
      async getAnnotations() {
        if (partial && uncertainPages.includes(page)) throw new Error('unread annotations')
        return []
      }
    }
  }})
  assert.deepEqual(result.needsExtraction, partial ? missingPages : [])
  assert.deepEqual(result.pages.filter(p => p.incompleteText).map(p => p.page), partial ? uncertainPages : [])
  result.pages.forEach((p, i) => assert.equal(p.text, result.needsExtraction.includes(i + 1) ? '' : pages[i]))
  return result
}

// Generate authentic serialized input records only. Whether each should remain
// valid is fixed by the corpus, not inferred from either revalidation function.
async function records(pdf, data, partial) {
  const previous = await extraction(pdf, data.originals, false)
  const complete = await extraction(pdf, data.pages, false)
  const decisions = []
  for (const {ref, hits, read} of data.rows) {
    const source = read.length ? partial : hits.length ? complete : previous
    const target = hits.length ? identity : earlier
    const review = pdf.relocatePdf(ref, source, target, pdfOptions)
    const choice = review.candidates.at(-1)
    assert(choice)
    const record = pdf.confirmPdfRelocation(ref, source, target, choice, {humanSelected: true})
    assert.equal(record.status, 'confirmed')
    decisions.push(record)
  }
  return JSON.parse(JSON.stringify(decisions))
}

function status(method, row) {
  if (method === 'revalidatePdfConfirmation') return row.read.length ? 'valid' : 'reopenReview'
  const pdf = method === 'relocatePdf'
  if (!pdf && row.ref.version === identity.version) return row.kind === 'same' ? 'verified' : 'conflict'
  const count = (pdf ? row.read : row.hits).length
  return count > 1 ? 'ambiguous' : count ? 'candidate' : pdf ? 'needsExtraction' : 'missing'
}

function covered(value, count) {
  return value?.pageCount === 1000 && value.coverage === 'partial' && value.uniquenessProven === false &&
    value.multipleMatches === (count > 1) && equal(value.missingPages, missingPages) &&
    equal(value.uncertainPages, uncertainPages)
}

function correct(method, row, result) {
  const expected = status(method, row)
  if (result?.status !== expected) return false
  const range = ({page, start, end}) => ({page, start, end})
  if (method === 'resolve') return expected !== 'candidate' || equal(result.candidate, row.hits[0])
  if (method === 'revalidatePdfConfirmation') {
    if (expected === 'reopenReview') return result.reasons.includes(row.hits.length ? 'coverageChanged' : 'sourceRevisionChanged')
    return covered(result, row.read.length) && covered(result.anchor, row.read.length) &&
      equal(range(result.anchor), row.read.slice(0, options.maxCandidates).at(-1))
  }
  const pdf = method === 'relocatePdf'
  const matches = pdf ? row.read : row.ref.version === identity.version ? [] : row.hits
  return (!pdf || (covered(result, matches.length) && result.candidates.every(c => covered(c, matches.length)))) &&
    result.truncated === (matches.length > options.maxCandidates) &&
    equal(result.candidates.map(range), matches.slice(0, options.maxCandidates))
}

function score(method, rows, results) {
  assert(Array.isArray(results) && results.length === rows.length)
  const stats = {errors: 0, falsePositives: 0, falseNegatives: 0, statuses: {}}
  const hit = value => ['candidate', 'ambiguous', 'verified', 'valid'].includes(value)
  rows.forEach((row, i) => {
    const actual = results[i]?.status
    stats.statuses[actual] = (stats.statuses[actual] ?? 0) + 1
    if (correct(method, row, results[i])) return
    stats.errors++
    const expectedHit = hit(status(method, row))
    if (!expectedHit && hit(actual)) stats.falsePositives++
    if (expectedHit && !hit(actual)) stats.falseNegatives++
  })
  return stats
}

function summary(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const n = sorted.length
  return {medianMs: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2,
    p95Ms: sorted[Math.ceil(n * 0.95) - 1], samplesMs: samples}
}

async function compare(method, single, batch, rows, args, rounds, smoke) {
  const run = {
    sequential: (refs, ...rest) => refs.map(ref => single(ref, ...rest)),
    batch
  }
  const times = {sequential: [], batch: []}
  let parityErrors = 0, sequentialErrors = 0, batchErrors = 0
  const history = []
  for (let i = 0; i < rounds; i++) {
    const results = {}
    for (const name of i % 2 ? ['batch', 'sequential'] : ['sequential', 'batch']) {
      if (name === 'batch' && !batch) continue
      // No reuse of object-keyed caches across runs. Both paths get the whole input.
      const input = structuredClone(args)
      global.gc?.()
      const start = performance.now()
      results[name] = await run[name](...input)
      times[name].push(performance.now() - start)
      assert(equal(args, input), `${method}: input mutation`)
    }
    const sequential = score(method, rows, results.sequential)
    sequentialErrors += sequential.errors
    if (!batch) { history.push({sequential}); continue }
    const candidate = score(method, rows, results.batch)
    batchErrors += candidate.errors
    let mismatches = 0
    for (let j = 0; j < rows.length; j++) if (!equal(results.sequential[j], results.batch[j])) mismatches++
    parityErrors += mismatches
    history.push({sequential, batch: candidate, mismatches})
  }
  const report = {method, quotes: rows.length, rounds, history, parityChecks: batch ? rounds * rows.length : 0,
    parityErrors, sequentialErrors, batchErrors}
  if (parityErrors || sequentialErrors || batchErrors) process.exitCode = 1
  if (smoke) return report
  const sequential = summary(times.sequential), candidate = summary(times.batch)
  const medianSpeedup = sequential.medianMs / candidate.medianMs
  return {...report, sequential, batch: candidate, medianSpeedup, p95Speedup: sequential.p95Ms / candidate.p95Ms,
    meetsTarget: !parityErrors && !sequentialErrors && !batchErrors && medianSpeedup >= 10}
}

const load = path => import(pathToFileURL(resolve(process.cwd(), path)).href)
const {values: flags} = parseArgs({options: {'self-test': {type: 'boolean'}, adapter: {type: 'string'},
  only: {type: 'string'}, revision: {type: 'string'}, rounds: {type: 'string', default: '5'}}})
const smoke = flags['self-test']
const rounds = smoke ? 1 : Number(flags.rounds)
if (!smoke) {
  assert(/^[0-9a-f]{7,40}$/.test(flags.revision ?? ''), 'Supply --revision with the commit being measured')
  assert(Number.isSafeInteger(rounds) && rounds >= 3, 'Measure at least three rounds')
}
if (flags.only) assert(methods.includes(flags.only), 'Unknown operation')
const data = corpus()
const hits = groundTruth(data)
const fingerprint = digest([data.pages, data.originals, data.rows.map(({kind, ref}) => [kind, ref]),
  [...hits], missingPages, uncertainPages, options, pdfOptions])
assert.equal(fingerprint, '8d0ba421706a4fbd616c4ba2bdb0fd9717ee7244d82870abb4902de70c5cddc9', 'Corpus drift')
const stats = {seed, pages: data.pages.length, codePoints: data.pages.reduce((n, text) => n + size(text), 0),
  queries: data.rows.length, distinctQuotes: hits.size, missingPages, uncertainPages, fingerprint}
if (smoke) data.rows = data.rows.filter(row => [1, 2, 1000].includes(row.page))
const core = await load('index.js'), pdf = await load('pdf.js')
const adapter = flags.adapter && await load(flags.adapter)
const env = {node: process.version, v8: process.versions.v8, os: os.platform(),
  arch: os.arch(), cpu: os.cpus()[0].model, parallelism: os.availableParallelism(), memoryBytes: os.totalmem(),
  gc: Boolean(global.gc), revision: flags.revision, mode: smoke ? 'smoke (not timed)' : 'paired alternating, whole batch',
  command: `node ${global.gc ? '--expose-gc ' : ''}scripts/${basename(process.argv[1])}` +
    (smoke ? ' --self-test' : ` --revision ${flags.revision} --rounds ${rounds}`) +
    (flags.only ? ` --only ${flags.only}` : '') + (flags.adapter ? ` --adapter ${/^scripts\/[\w.-]+$/.test(flags.adapter) ? flags.adapter : basename(flags.adapter)}` : '')}
console.log(JSON.stringify({stats, env}))
let partial
for (const method of flags.only ? [flags.only] : methods) {
  const isPdf = method === 'relocatePdf' || method === 'revalidatePdfConfirmation'
  const api = isPdf ? pdf : core
  const batchName = method === 'revalidatePdfConfirmation' ? 'revalidatePdfBatch' : `${method}Batch`
  const batch = (adapter || api)[batchName]
  if (!smoke || adapter) assert.equal(typeof batch, 'function', `Missing ${batchName}; provide --adapter`)
  if (isPdf) partial ??= await extraction(pdf, data.pages, true)
  const inputs = method === 'revalidatePdfConfirmation' ? await records(pdf, data, partial) : data.rows.map(row => row.ref)
  const args = isPdf ? [inputs, partial, identity] : [inputs, {...identity, pages: data.pages}]
  if (method === 'relocate') args.push(options)
  if (method === 'relocatePdf') args.push(pdfOptions)
  const report = await compare(method, api[method], batch, data.rows, args, rounds, smoke)
  console.log(JSON.stringify({...report, processPeakRssKiB: process.resourceUsage().maxRSS}))
}
