#!/usr/bin/env node
// Micro-benchmark with synthetic inputs. Run: npm run bench (adds --expose-gc for heap numbers).
// Reports input sizes, median wall time and heap/RSS deltas. Numbers are environment-specific; see docs/TESTING.md.
import {performance} from 'node:perf_hooks'
import os from 'node:os'
import {anchor, relocate, resolve} from '../index.js'
import {fromSpecificResource, pageResources, toSpecificResource} from '../w3c.js'
import {syntheticPdf, REPORT_LINES} from '../fixtures/synthetic-pdf.js'

const gc = globalThis.gc ?? (() => {})
const mb = bytes => Math.round(bytes / 1024 / 102.4) / 10

function measure(name, size, fn, runs = 7) {
  fn() // warm up
  gc()
  const before = process.memoryUsage()
  const times = []
  let result
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    result = fn()
    times.push(performance.now() - t)
  }
  const after = process.memoryUsage()
  times.sort((a, b) => a - b)
  console.log(JSON.stringify({name, size, medianMs: Math.round(times[runs >> 1] * 100) / 100, runs,
    heapDeltaMB: mb(after.heapUsed - before.heapUsed), rssMB: mb(after.rss)}))
  return result
}

async function measureAsync(name, size, fn, runs = 5) {
  await fn()
  gc()
  const before = process.memoryUsage()
  const times = []
  for (let i = 0; i < runs; i++) {
    const t = performance.now()
    await fn()
    times.push(performance.now() - t)
  }
  const after = process.memoryUsage()
  times.sort((a, b) => a - b)
  console.log(JSON.stringify({name, size, medianMs: Math.round(times[runs >> 1] * 100) / 100, runs,
    heapDeltaMB: mb(after.heapUsed - before.heapUsed), rssMB: mb(after.rss)}))
}

console.log(JSON.stringify({node: process.version, platform: `${os.platform()} ${os.release()} ${os.arch()}`,
  cpu: os.cpus()[0]?.model, cpus: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30), gc: Boolean(globalThis.gc)}))

// 1000 pages x 2000 code points, one astral character per 50; the quote occurs once, on the last page.
const fillerChars = Array.from({length: 2000}, (_, i) => (i % 50 === 49 ? (i % 100 === 99 ? '🧪' : 'é') : 'abcdefghij klmnop'[i % 17]))
const filler = fillerChars.join('')
const pages = Array.from({length: 1000}, (_, i) => (i === 999 ? `${fillerChars.slice(0, 1976).join('')} unique synthetic marker` : filler))
const big = {scope: 'bench', id: 'doc', version: '1', pages}
const lastChars = Array.from(pages[999])
const markerStart = lastChars.join('').indexOf('unique synthetic marker')
const ref = anchor(big, {page: 1000, start: Array.from(pages[999].slice(0, markerStart)).length,
  end: Array.from(pages[999].slice(0, markerStart)).length + 23})
const v2 = {...big, version: '2'}
const totalCodePoints = pages.reduce((n, p) => n + Array.from(p).length, 0)
measure('resolve same revision', {pages: 1000, codePoints: totalCodePoints}, () => resolve(ref, big))
measure('resolve other revision (search)', {pages: 1000, codePoints: totalCodePoints}, () => resolve(ref, v2))
measure('relocate with context', {pages: 1000, codePoints: totalCodePoints}, () => relocate(ref, v2, {includeContext: true}))

// Worst case for candidate enumeration: one page of 1,000,000 'a', quote 'aa', bounded at 1000 candidates.
const flat = {scope: 'bench', id: 'flat', version: '2', pages: ['a'.repeat(1_000_000)]}
const aa = anchor({...flat, version: '1', pages: ['aa']}, {page: 1, start: 0, end: 2})
const review = measure('relocate 1M same-letter page, maxCandidates 1000', {codePoints: 1_000_000},
  () => relocate(aa, flat, {maxCandidates: 1000}))
console.log(JSON.stringify({check: 'bounded', candidates: review.candidates.length, truncated: review.truncated}))

// W3C round trip on a 2000 code point page with astral characters, UTF-16 unit (the costly conversion).
const page = {scope: 'bench', id: 'w3c', version: '1', pages: [filler]}
const near = anchor(page, {page: 1, start: 1500, end: 1510})
const resources = pageResources('urn:example:bench', 1)
measure('W3C utf-16 round trip x1000', {codePoints: Array.from(filler).length}, () => {
  for (let i = 0; i < 1000; i++) {
    fromSpecificResource(toSpecificResource(near, page, {resources, unit: 'utf-16'}), page, {resources, unit: 'utf-16'})
  }
})

// Quote-only import, the adversarial review's worst case: 40,000 'a' and a 15,000 code point prefix (before the fix
// about 2.3 s). The search runs on prefix + exact + suffix and stops at the second match; the unique case scans to the end.
const flatPage = {scope: 'bench', id: 'quote', version: '1', pages: ['a'.repeat(40_000)]}
const quoteOnly = {type: 'SpecificResource', source: resources[0],
  selector: {type: 'TextQuoteSelector', exact: 'a', prefix: 'a'.repeat(15_000)}}
const twice = measure('W3C quote-only import, 40k same-letter page, 15k prefix', {codePoints: 40_000, prefix: 15_000},
  () => fromSpecificResource(quoteOnly, flatPage, {resources}))
const lastPage = {...flatPage, pages: [`${'a'.repeat(39_999)}b`]}
const once = measure('W3C quote-only import, unique match at the page end', {codePoints: 40_000, prefix: 15_000},
  () => fromSpecificResource({...quoteOnly, selector: {...quoteOnly.selector, suffix: 'b'}}, lastPage, {resources}))
console.log(JSON.stringify({check: 'quote-only', statuses: [twice.status, once.status]}))

// PDF.js extraction (optional dependency): a synthetic 100-page PDF, 3 lines per page.
try {
  const {extractPdfBytes, highlight} = await import('../pdf.js')
  const bytes = syntheticPdf({pages: Array.from({length: 100}, () => ({lines: REPORT_LINES}))})
  let extraction
  await measureAsync('extractPdfBytes 100 pages', {pages: 100, bytes: bytes.byteLength},
    async () => { extraction = await extractPdfBytes(bytes) })
  measure('highlight x1000', {pages: 100}, () => {
    for (let i = 0; i < 1000; i++) highlight(extraction, {page: (i % 100) + 1, start: 0, end: 100})
  })
} catch (error) {
  if (error.message !== 'pdfjs-dist is not installed') throw error
  console.log(JSON.stringify({name: 'PDF', skipped: 'pdfjs-dist is not installed'}))
}
