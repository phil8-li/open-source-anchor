#!/usr/bin/env node
// Render site/og.svg to a 1200x630 PNG (site/og.png) with zero npm dependencies. Checkout tooling, not packed.
// Prefers Playwright Chromium when --playwright <dir> is supplied, then system Chromium/Chrome headless, then ImageMagick.
// Usage: node scripts/render-og.mjs [--playwright <dir>] [--check] [--in <svg>] [--out <png>]
import {spawnSync} from 'node:child_process'
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {loadPlaywright} from './browser/serve.mjs'

const WIDTH = 1200
const HEIGHT = 630
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function assertPng(bytes, label) {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${label} is not a valid PNG`)
  }
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  if (width !== WIDTH || height !== HEIGHT) {
    throw new Error(`${label} must be ${WIDTH}x${HEIGHT}, got ${width}x${height}`)
  }
}

function wrapHtml(svg) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: #152b30; }
  svg { display: block; width: ${WIDTH}px; height: ${HEIGHT}px; }
</style>
</head>
<body>${svg}</body>
</html>
`
}

function hasBinary(name) {
  const probe = spawnSync('which', [name], {encoding: 'utf8'})
  return probe.status === 0 && probe.stdout.trim().length > 0
}

async function renderWithPlaywright(folder, html, outputPath) {
  const playwright = await loadPlaywright(folder)
  const browser = await playwright.chromium.launch()
  try {
    const page = await browser.newPage({viewport: {width: WIDTH, height: HEIGHT}, deviceScaleFactor: 1})
    await page.setContent(html, {waitUntil: 'load'})
    await page.screenshot({path: outputPath, type: 'png', clip: {x: 0, y: 0, width: WIDTH, height: HEIGHT}})
    return `playwright chromium ${browser.version()}`
  } finally {
    await browser.close()
  }
}

function renderWithChrome(binary, htmlPath, outputPath) {
  const args = [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${WIDTH},${HEIGHT}`,
    `--screenshot=${outputPath}`,
    pathToFileURL(htmlPath).href,
  ]
  const result = spawnSync(binary, args, {encoding: 'utf8'})
  if (result.status !== 0 || !existsSync(outputPath)) {
    throw new Error(`${binary} failed (status ${result.status}): ${(result.stderr || result.stdout || '').trim()}`)
  }
  return binary
}

function renderWithImageMagick(binary, inputPath, outputPath) {
  const args = ['-background', '#152b30', '-density', '96', inputPath, '-resize', `${WIDTH}x${HEIGHT}!`, `png:${outputPath}`]
  const result = spawnSync(binary, args, {encoding: 'utf8'})
  if (result.status !== 0 || !existsSync(outputPath)) {
    throw new Error(`${binary} failed (status ${result.status}): ${(result.stderr || result.stdout || '').trim()}`)
  }
  return binary
}

const {values} = parseArgs({
  options: {
    playwright: {type: 'string'},
    check: {type: 'boolean', default: false},
    in: {type: 'string'},
    out: {type: 'string'},
  },
})

const inputPath = resolve(values.in ?? join(root, 'site/og.svg'))
const outputPath = resolve(values.out ?? join(root, 'site/og.png'))
const svg = readFileSync(inputPath, 'utf8')
const html = wrapHtml(svg)

const work = mkdtempSync(join(tmpdir(), 'osa-render-og-'))
try {
  const htmlPath = join(work, 'og.html')
  const renderedPath = join(work, 'og.png')
  writeFileSync(htmlPath, html)

  let renderer
  if (values.playwright) {
    renderer = await renderWithPlaywright(values.playwright, html, renderedPath)
  } else {
    const chrome = ['google-chrome', 'chromium', 'chromium-browser'].find(hasBinary)
    const magick = ['magick', 'convert'].find(hasBinary)
    if (chrome) renderer = renderWithChrome(chrome, htmlPath, renderedPath)
    else if (magick) renderer = renderWithImageMagick(magick, inputPath, renderedPath)
    else {
      throw new Error('No SVG renderer found. Pass --playwright <dir> or install google-chrome, chromium, or ImageMagick.')
    }
  }

  const rendered = readFileSync(renderedPath)
  assertPng(rendered, renderedPath)

  if (values.check) {
    if (!existsSync(outputPath)) {
      console.error(`Missing ${outputPath}; run node scripts/render-og.mjs`)
      process.exitCode = 1
    } else {
      const current = readFileSync(outputPath)
      assertPng(current, outputPath)
      if (!current.equals(rendered)) {
        console.error(`Stale ${outputPath} (${current.length} bytes vs ${rendered.length} bytes via ${renderer}); run node scripts/render-og.mjs`)
        process.exitCode = 1
      } else {
        console.log(`ok ${outputPath} matches ${inputPath} (${WIDTH}x${HEIGHT}, ${rendered.length} bytes, ${renderer})`)
      }
    }
  } else {
    writeFileSync(outputPath, rendered)
    console.log(`Rendered ${outputPath} (${WIDTH}x${HEIGHT}, ${rendered.length} bytes) via ${renderer}`)
  }
} finally {
  rmSync(work, {recursive: true, force: true})
}
