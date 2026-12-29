#!/usr/bin/env node
// Run from the checkout: node --expose-gc scripts/bench-batch.mjs
// The extraction and input data are prepared outside the timers. Each call builds its own search index.
import assert from 'node:assert/strict'
import os from 'node:os'
import {performance} from 'node:perf_hooks'
import {resolve, resolveBatch, relocate, relocateBatch} from '../index.js'
import {extractPdf, resolvePdf, resolvePdfBatch, relocatePdf, relocatePdfBatch} from '../pdf.js'

const rounds = 3
const identity = {scope: 'bench', id: 'notebook', version: '2'}
const label = n => `The specimen numbered ${String(n).padStart(5, '0')}`
const refs = Array.from({length: 10000}, (_, i) => {
  const quote = label(i)
  return {...identity, version: '1', quote, page: 1, start: 0, end: quote.length}
})
// 1000 pages, each with ten shared-prefix quotes and one astral character. Every query has one match.
const pages = Array.from({length: 1000}, (_, page) => {
  const markers = Array.from({length: 10}, (_, i) => label(page * 10 + i)).join('\n')
  return '🧪' + markers.padEnd(1999, ' Synthetic field notes. ')
})
const doc = {...identity, pages}
const extraction = await extractPdf({numPages: pages.length, async getPage(page) {
  return {view: [0, 0, 600, 800], async getTextContent() {
    return {items: [{str: pages[page - 1], transform: [10, 0, 0, 10, 20, 20], width: 500, height: 10}]}
  }}
}})
assert.deepEqual(extraction.pages.map(page => page.text), pages)
const codePoints = pages.reduce((count, text) => count + Array.from(text).length, 0)
assert.equal(codePoints, 2_000_000)
console.log(JSON.stringify({node: process.version, platform: os.platform(), arch: os.arch(), cpu: os.cpus()[0]?.model,
  pages: pages.length, codePoints, quotes: refs.length, rounds, gc: Boolean(globalThis.gc)}))

function summary(times) {
  times.sort((a, b) => a - b)
  return {medianMs: times[rounds >> 1], p95Ms: times[Math.ceil(rounds * 0.95) - 1]}
}

function measure(single, batch, ...args) {
  const times = {sequential: [], batch: []}
  for (let round = 0; round < rounds; round++) {
    const results = {}
    for (const mode of round % 2 ? ['batch', 'sequential'] : ['sequential', 'batch']) {
      const input = structuredClone(args)
      globalThis.gc?.()
      const start = performance.now()
      results[mode] = mode === 'batch' ? batch(refs, ...input) : refs.map(ref => single(ref, ...input))
      times[mode].push(performance.now() - start)
    }
    assert.deepEqual(results.batch, results.sequential)
    assert.ok(results.batch.every(item => item.status === 'candidate'))
  }
  const sequential = summary(times.sequential), grouped = summary(times.batch)
  console.log(JSON.stringify({method: batch.name, sequential, batch: grouped,
    medianSpeedup: sequential.medianMs / grouped.medianMs, p95Speedup: sequential.p95Ms / grouped.p95Ms,
    parityChecks: refs.length * rounds, processPeakRssKiB: process.resourceUsage().maxRSS}))
}

measure(resolve, resolveBatch, doc)
measure(relocate, relocateBatch, doc, {includeContext: true})
measure(resolvePdf, resolvePdfBatch, extraction, identity)
measure(relocatePdf, relocatePdfBatch, extraction, identity, {includeContext: true})
