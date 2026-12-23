#!/usr/bin/env node
// Measure highlight rectangles against rendered glyph ink in real browsers. Checkout tooling, not packed.
// Usage: node scripts/overlay-error.mjs --playwright <folder with playwright in node_modules> [--browsers a,b] [--out file.json]
import {writeFileSync} from 'node:fs'
import {loadPlaywright, serveCheckout} from './browser/serve.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const folder = flag('--playwright')
if (!folder) {
  console.error('usage: node scripts/overlay-error.mjs --playwright <folder> [--browsers chromium,firefox,webkit] [--out file.json]')
  process.exit(2)
}
const page = (...runs) => ({mediaBox: [0, 0, 320, 160], runs})
const mixed = {x: 30, y: 90, size: 16, text: '样本 Sample 保持 4 °C'}
const table = [
  {x: 30, y: 110, size: 12, text: '项目 Item'}, {x: 170, y: 110, size: 12, text: '金额 Amount'},
  {x: 30, y: 84, size: 12, text: '试剂 Reagent'}, {x: 170, y: 84, size: 12, text: '¥1,240.00'},
  {x: 30, y: 58, size: 12, text: '离心管 Tubes'}, {x: 170, y: 58, size: 12, text: '¥86.50'},
]
const cases = [
  {name: 'latin-embedded', spec: {pages: [page({x: 30, y: 90, size: 16, text: 'Sample held: 32 ppm, ilWM'})]}, runs: [0]},
  {name: 'chinese-embedded', spec: {pages: [page({x: 30, y: 90, size: 16, text: '样本在保持稳定，读数重复。'})]}, runs: [0]},
  ...[0, 90, 180, 270].map(rotate => ({name: `mixed-line-rotate-${rotate}`, spec: {rotate, pages: [page(mixed)]}, runs: [0]})),
  {name: 'mixed-table', spec: {pages: [page(...table)]}, runs: [0, 1, 2, 3, 4, 5]},
  {name: 'vertical-chinese', spec: {pages: [page({font: 'vertical', x: 160, y: 145, size: 16, text: '样本保持稳定。'})]}, runs: [0]},
  {name: 'vertical-beside-horizontal', spec: {pages: [page({x: 30, y: 90, size: 16, text: '竖排 Sample'},
    {font: 'vertical', x: 260, y: 145, size: 16, text: '记录方向'})]}, runs: [0, 1]},
  {name: 'fallback-latin', spec: {pages: [page({font: 'latin', x: 30, y: 90, size: 16, text: 'Sample held 32 ppm, ilWM'})]}, runs: [0]},
  {name: 'fallback-chinese', spec: {pages: [page({font: 'chinese', x: 30, y: 90, size: 16, text: '样本保持稳定'})]}, runs: [0]},
  {name: 'letter-spaced', spec: {pages: [page({x: 30, y: 90, size: 16, charSpacing: 1.5, text: 'ilWM 样本 32'})]}, runs: [0]},
]
const round = n => Math.round(n * 1000) / 1000
function spread(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const at = q => round(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)])
  return {p50: at(0.5), p95: at(0.95), max: at(1)}
}

const playwright = await loadPlaywright(folder)
const server = await serveCheckout()
const report = {unit: 'pt', scale: '8 px per pt', resolution: '0.125 pt', ink: 'pixels at most half white', browsers: {}, summary: [], rows: []}
try {
  for (const name of flag('--browsers', 'chromium,firefox,webkit').split(',')) {
    const browser = await playwright[name].launch()
    try {
      report.browsers[name] = browser.version()
      const tab = await browser.newPage()
      tab.on('pageerror', error => console.error(name, error.message))
      await tab.goto(`${server.url}scripts/browser/overlay.html`)
      await tab.waitForFunction(() => window.ready === true)
      for (const item of cases) {
        const rows = (await tab.evaluate(c => window.measureOverlay(c), item)).map(row => ({browser: name, ...row}))
        report.rows.push(...rows)
        const one = rows.filter(row => !row.whole)
        report.summary.push({browser: name, case: item.name, characters: one.length, approximated: one.filter(r => r.approximated).length,
          inkOutside: spread(one.map(r => Math.max(...Object.values(r.outside)))),
          inlineEdge: spread(one.flatMap(r => Object.values(r.edge))), inlineCenter: spread(one.map(r => r.center.inline)),
          blockCenter: spread(one.map(r => r.center.block)), leastInkCovered: round(Math.min(...one.map(r => r.inkShare))),
          wholeRunInkOutside: round(Math.max(...rows.filter(r => r.whole).map(r => Math.max(...Object.values(r.outside)))))})
      }
    } finally { await browser.close() }
  }
} finally { await server.close() }
if (args.includes('--out')) writeFileSync(flag('--out'), `${JSON.stringify(report, null, 1)}\n`)
const f = s => `${s.p50} / ${s.p95} / ${s.max}`
console.log('| Browser | Case | Characters (approximate) | Ink outside p50 / p95 / max | Inline edge | Inline center | Block center | Least ink covered | Whole run outside |')
console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
for (const s of report.summary) console.log(`| ${s.browser} | ${s.case} | ${s.characters} (${s.approximated}) | ${f(s.inkOutside)} | ${f(s.inlineEdge)} | ` +
  `${f(s.inlineCenter)} | ${f(s.blockCenter)} | ${Math.round(s.leastInkCovered * 100)}% | ${s.wholeRunInkOutside} |`)
