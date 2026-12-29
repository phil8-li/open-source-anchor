#!/usr/bin/env node
// Browser, keyboard, responsive, theme and axe-core check for the drop-in review viewer (/demo/dropin/).
// Usage: node scripts/dropin-check.mjs --playwright <folder> [--browsers chromium] [--shots <folder>]
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdirSync, readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {loadPlaywright} from './browser/serve.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const folder = flag('--playwright')
if (!folder) {
  console.error('usage: node scripts/dropin-check.mjs --playwright <folder> [--browsers chromium] [--shots <folder>]')
  process.exit(2)
}
const shots = flag('--shots')
if (shots) mkdirSync(shots, {recursive: true})
const axeSource = readFileSync(join(resolve(folder), 'node_modules/axe-core/axe.min.js'), 'utf8')
const playwright = await loadPlaywright(folder)

const server = spawn(process.execPath, [fileURLToPath(new URL('../demo/serve.mjs', import.meta.url))], {env: {...process.env, PORT: '0'}})
const origin = await new Promise((done, fail) => {
  server.stdout.on('data', data => done(String(data).match(/http:\S+?(?=\/\s)/)[0]))
  server.on('exit', code => fail(Error(`server exited with ${code}`)))
})

async function until(page, predicate, timeout = 30000) {
  for (const end = Date.now() + timeout; Date.now() < end; await page.waitForTimeout(25)) {
    if (await page.evaluate(predicate)) return
  }
  throw new Error(`timed out waiting for ${predicate}`)
}

async function run(name) {
  const browser = await playwright[name].launch({timeout: 120000})
  const errors = []
  let quiet = false
  const context = await browser.newContext({viewport: {width: 1280, height: 900}, colorScheme: 'light'})
  context.setDefaultTimeout(30000)

  const open = async (path = '/demo/dropin/', colorScheme = 'light') => {
    await context.close().catch(() => {})
    const ctx = await browser.newContext({viewport: {width: 1280, height: 900}, colorScheme})
    ctx.setDefaultTimeout(30000)
    const page = await ctx.newPage()
    page.on('console', msg => {
      if (msg.type() === 'error' || /Refused|Content Security/i.test(msg.text())) {
        if (!quiet || !msg.text().includes('stylesheet')) errors.push(`console(${msg.type()}): ${msg.text()}`)
      }
    })
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`))
    await page.goto(origin + path)
    await page.waitForSelector('html[data-ready=true]')
    await until(page, () => document.querySelectorAll('.osa-quote-btn').length === 3)
    return {ctx, page}
  }

  const audit = async (page, label, shotName) => {
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))))
    await page.evaluate(axeSource)
    const {violations} = await page.evaluate(() => window.axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
    }))
    const hiddenShown = await page.evaluate(() =>
      [...document.querySelectorAll('[hidden]')].filter(n => getComputedStyle(n).display !== 'none').map(n => n.className || n.tagName))
    assert.deepEqual(hiddenShown, [], `hidden element visible in ${label}`)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, `${label} overflows horizontally by ${overflow}px`)
    if (shots && shotName) {
      quiet = true
      await page.screenshot({path: join(shots, shotName), fullPage: true})
      quiet = false
    }
    const summary = violations.map(v => `${v.id} (${v.impact}): ${v.nodes.map(n => `${n.target.join(' ')} [${n.failureSummary?.replace(/\s+/g, ' ').slice(0, 140)}]`).join('; ')}`)
    assert.deepEqual(summary, [], `axe violations in ${label}`)
    console.log(`ok   ${name}: audit ${label} (overflow=${overflow}px, violations=0)`)
  }

  const activeInfo = page => page.evaluate(() => {
    const a = document.activeElement
    return {tag: a?.tagName, cls: a?.className || '', key: a?.dataset?.osaFocusKey || ''}
  })

  // 1. 1280x900 light & dark, 390x844 light & dark, 320x700 light & dark.
  let {ctx, page} = await open('/demo/dropin/', 'light')
  // Wait for PDF.js canvas to draw on page 1.
  await until(page, () => Boolean(document.querySelector('.osa-paper canvas')))
  await audit(page, '1280x900-light', 'dropin-1280-light.png')

  // Switch to dark via built-in toolbar toggle button.
  await page.click('.osa-theme-toggle')
  assert.equal(await page.getAttribute('.osa-viewer', 'data-osa-theme'), 'dark')
  await audit(page, '1280x900-dark', 'dropin-1280-dark.png')

  // Mobile 390x844 dark then light.
  await page.setViewportSize({width: 390, height: 844})
  await audit(page, '390x844-dark', 'dropin-390-dark.png')
  await page.click('.osa-theme-toggle')
  assert.equal(await page.getAttribute('.osa-viewer', 'data-osa-theme'), 'light')
  await audit(page, '390x844-light', 'dropin-390-light.png')

  // Narrow 320x700 light & dark.
  await page.setViewportSize({width: 320, height: 700})
  await audit(page, '320x700-light')
  await page.click('.osa-theme-toggle')
  await audit(page, '320x700-dark')

  // 2. Full keyboard-only flow at 1280x900 light.
  await page.setViewportSize({width: 1280, height: 900})
  await page.click('.osa-theme-toggle') // back to light
  // Focus first quote button via keyboard/focus.
  await page.locator('.osa-quote-btn').first().focus()
  assert.equal(await page.getAttribute('.osa-btn-confirm', 'aria-disabled'), 'true')
  assert.equal(await page.locator('.osa-match-radio').first().isChecked(), false)

  // Press `c` -> focuses Confirm without confirming; Enter moves focus to first radio.
  await page.keyboard.press('c')
  assert.equal((await activeInfo(page)).key, 'confirm')
  await page.keyboard.press('Enter')
  assert.ok((await activeInfo(page)).cls.includes('osa-match-radio'), 'confirm without selection focuses radio')
  assert.match(await page.textContent('.osa-fact'), /Not decided yet/)

  // Press Space -> selects first candidate; `c` + Enter -> confirms on page 1.
  await page.keyboard.press('Space')
  assert.equal(await page.getAttribute('.osa-btn-confirm', 'aria-disabled'), 'false')
  await page.keyboard.press('c')
  await page.keyboard.press('Enter')
  await until(page, () => /Confirmed on page 1/.test(document.querySelector('.osa-fact').textContent))
  assert.equal((await activeInfo(page)).key, 'reopen', 'focus moves to Review again after confirm')
  assert.equal(await page.locator('.osa-banner').isHidden(), false, 'unread banner stays visible after partial confirm')
  await audit(page, 'keyboard-confirmed-partial')

  // Trigger unread-page OCR via keyboard.
  await page.locator('.osa-ocr-btn').focus()
  await page.keyboard.press('Enter')
  await until(page, () => document.querySelectorAll('.osa-match-radio').length === 2)
  assert.equal(await page.locator('.osa-banner').isHidden(), true, 'banner hides once all pages are read')
  assert.match(await page.textContent('.osa-fact'), /Earlier decision reopened/)
  assert.notEqual((await activeInfo(page)).tag, 'BODY', 'focus never drops to BODY when OCR closes banner')

  // Navigate to second candidate (page 2) with ArrowDown and capture duplicate screenshot.
  await page.locator('.osa-match-radio').first().focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowDown')
  await until(page, () => document.querySelector('.osa-page-title').textContent.includes('Page 2 of 2'))
  await until(page, () => Boolean(document.querySelector('.osa-paper canvas')))
  await audit(page, 'keyboard-reopened-duplicate-p2', 'dropin-1280-duplicate.png')

  // Reject with `r` + Enter -> focus moves to Review again.
  await page.keyboard.press('r')
  assert.equal((await activeInfo(page)).key, 'reject')
  await page.keyboard.press('Enter')
  await until(page, () => /All listed matches were rejected/.test(document.querySelector('.osa-fact').textContent))
  assert.equal((await activeInfo(page)).key, 'reopen')

  // Reopen with Enter -> focus moves to first radio.
  await page.keyboard.press('Enter')
  await until(page, () => /Not decided yet/.test(document.querySelector('.osa-fact').textContent))
  assert.ok((await activeInfo(page)).cls.includes('osa-match-radio'))

  // Select second candidate (page 2) and confirm.
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('c')
  await page.keyboard.press('Enter')
  await until(page, () => /Confirmed on page 2/.test(document.querySelector('.osa-fact').textContent))
  assert.equal((await activeInfo(page)).key, 'reopen')

  // Quote shortcuts j/k and page shortcuts [/].
  await page.keyboard.press('j')
  await until(page, () => document.querySelectorAll('.osa-quote-btn')[1].getAttribute('aria-pressed') === 'true')
  await until(page, () => document.querySelector('.osa-page-title').textContent.includes('Page 1 of 2'))
  await page.keyboard.press(']')
  await until(page, () => document.querySelector('.osa-page-title').textContent.includes('Page 2 of 2'))
  await page.keyboard.press('[')
  await until(page, () => document.querySelector('.osa-page-title').textContent.includes('Page 1 of 2'))
  await page.keyboard.press('k')
  await until(page, () => document.querySelectorAll('.osa-quote-btn')[0].getAttribute('aria-pressed') === 'true')

  // ArrowDown/ArrowUp in quote list moves focus without activating until Enter.
  await page.keyboard.press('ArrowDown')
  assert.equal((await activeInfo(page)).key, 'quote:q-2')
  assert.equal(await page.locator('.osa-quote-btn').first().getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('.osa-quote-btn').nth(1).getAttribute('aria-pressed'), 'true')
  console.log(`ok   ${name}: full keyboard-only review flow passed`)

  // 3. prefers-reduced-motion: reduce.
  await page.emulateMedia({reducedMotion: 'reduce'})
  const dur = await page.evaluate(() => getComputedStyle(document.querySelector('.osa-theme-toggle')).transitionDuration)
  assert.ok(parseFloat(dur) <= 0.002, `expected reduced motion duration <= 0.002s, got ${dur}`)
  console.log(`ok   ${name}: prefers-reduced-motion enforced (${dur})`)
  await ctx.close()

  // 4. Text+SVG fallback mode (?svg) + OS prefers-color-scheme: dark.
  ;({ctx, page} = await open('/demo/dropin/?svg', 'dark'))
  assert.equal(await page.locator('.osa-paper canvas').count(), 0, 'svg fallback draws no canvas')
  assert.ok(await page.locator('.osa-paper svg .osa-svg-text').count() > 0, 'svg fallback renders text nodes')
  assert.equal(await page.locator('.osa-paper svg .osa-hl-exact').count() > 0, true, 'svg fallback renders highlights')
  assert.equal(await page.getAttribute('.osa-viewer', 'data-osa-theme'), 'auto')
  await audit(page, 'svg-fallback-auto-dark', 'dropin-1280-svg-dark.png')
  // Check page 2 unread fallback card.
  await page.click('.osa-page-btn[aria-label*="Page 2"]')
  await until(page, () => document.querySelectorAll('.osa-paper svg .osa-svg-gap-box').length === 1)
  await audit(page, 'svg-fallback-unread-p2')
  await ctx.close()

  assert.deepEqual(errors, [], `browser/CSP errors: ${errors.join(' | ')}`)
  console.log(`ok   ${name}: zero console, CSP, or page errors`)
  await browser.close()
}

try {
  for (const name of flag('--browsers', 'chromium').split(',')) {
    await run(name)
  }
} finally {
  server.kill()
}
