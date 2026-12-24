#!/usr/bin/env node
// Browser check of the reference integration and the guided playground. Checkout tooling, not packed.
// Usage: node scripts/review-check.mjs --playwright <folder with playwright and axe-core> [--browsers a,b] [--shots folder] [--out file.json]
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {encryptedPdfPassword} from '../fixtures/encrypted-pdf.js'
import {loadPlaywright} from './browser/serve.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const folder = flag('--playwright')
if (!folder) {
  console.error('usage: node scripts/review-check.mjs --playwright <folder> [--browsers chromium,firefox,webkit] [--shots folder] [--out file.json]')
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
const WRONG = 'sentinel-wrong-7f3a'
const report = {origin: 'loopback', browsers: {}, checks: [], axe: []}

/** Poll with evaluate: Playwright's own waitForFunction needs eval, which the page's CSP refuses. */
async function until(page, predicate) {
  for (const end = Date.now() + 60000; Date.now() < end; await page.waitForTimeout(25)) if (await page.evaluate(predicate)) return
  throw Error(`timed out waiting for ${predicate}`)
}

async function run(name) {
  const browser = await playwright[name].launch({timeout: 180000})
  report.browsers[name] = browser.version()
  // Safari and Playwright's WebKit on macOS reach buttons with Option+Tab unless full keyboard access is on.
  const TAB = name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  const printed = []
  let quiet = false // Playwright's own screenshot style is refused by the page's CSP in WebKit; that is not a page error
  const context = await browser.newContext({viewport: {width: 1280, height: 900}})
  context.setDefaultTimeout(60000)
  const openPage = async (path, options) => {
    const page = await context.newPage()
    page.on('console', message => { if (!quiet || !message.text().includes('stylesheet')) printed.push(message.text()) })
    page.on('pageerror', error => printed.push(`pageerror ${error.message}`))
    if (options?.before) await options.before(page)
    await page.goto(origin + path)
    if (path.includes('review')) await page.waitForSelector('html[data-ready=true]')
    return page
  }
  const focus = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)
  const status = page => page.textContent('#status')
  const tabTo = async (page, id) => {
    const seen = []
    for (let i = 0; i < 30; i++) {
      seen.push(await focus(page))
      if (seen.at(-1) === id) return seen
      await page.keyboard.press(TAB)
    }
    throw Error(`${id} was not reached by keyboard: ${seen.join(' > ')}`)
  }
  const audit = async (page, state) => {
    // Colors are judged at rest: a button's background takes 0.14 s to change.
    await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))))
    await page.evaluate(axeSource) // runs in the page as text, so the page's CSP stays as served
    const {violations, incomplete} = await page.evaluate(() => window.axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']}))
    report.axe.push({browser: name, state, violations: violations.map(v => ({id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target.join(' '))})),
      incomplete: incomplete.map(v => v.id)})
    if (shots) {
      quiet = true
      await page.screenshot({path: join(shots, `${name}-${state}.png`), fullPage: true})
      quiet = false
    }
    // A class with its own display value can win over the hidden attribute.
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[hidden]')].filter(node => getComputedStyle(node).display !== 'none').map(node => node.id || node.tagName)), [], `hidden but shown: ${state}`)
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(wide <= 0, `${state} scrolls sideways by ${wide}px`)
    assert.deepEqual(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), [], `axe: ${state}`)
  }
  const check = async (title, body) => {
    try {
      const note = await body()
      report.checks.push({browser: name, check: title, passed: true, ...(note ? {note} : {})})
      console.log(`ok   ${name}: ${title}${note ? ` (${note})` : ''}`)
    } catch (error) {
      report.checks.push({browser: name, check: title, passed: false, error: error.message})
      console.log(`FAIL ${name}: ${title}\n     ${error.message.split('\n').slice(0, 6).join('\n     ')}`)
    }
  }
  const openFile = async (page, id) => {
    await page.locator('#file').selectOption({index: await page.evaluate(async id => (await import('/demo/review/documents.js')).files.findIndex(f => f.id === id), id)})
    await page.click('#open-file')
    await until(page, () => document.getElementById('open-file').getAttribute('aria-disabled') === 'false')
  }
  const view = page => page.evaluate(() => ({occurrence: document.querySelector('#occurrence dd').textContent, document: document.querySelector('#document dd').textContent,
    next: document.getElementById('next').hidden ? null : document.getElementById('next').textContent, matches: document.querySelectorAll('.candidate').length}))

  let page
  await check('review page: keyboard only from opening the file to a decision on a duplicate', async () => {
    page = await openPage('/demo/review/')
    await audit(page, 'review-start')
    await tabTo(page, 'open-file')
    await page.keyboard.press('Enter')
    await page.waitForSelector('#workspace:not([hidden])')
    assert.match(await status(page), /1 of 2 pages fully read\. Page 2 has no text to search\. Not proven to be the only match\./)
    await audit(page, 'review-open')
    await tabTo(page, 'next')
    await page.keyboard.press('Enter')
    assert.equal(await focus(page), 'candidate-0')
    await page.keyboard.press('Space')
    await tabTo(page, 'confirm')
    await page.keyboard.press('Enter')
    await until(page, () => document.getElementById('status').textContent.startsWith('Saved.'))
    assert.deepEqual(await view(page), {occurrence: 'Confirmed on page 1. This is your choice of place only.',
      document: '1 of 2 pages fully read. Page 2 has no text to search. Not proven to be the only match.', next: 'Read page 2 with simulated OCR', matches: 1})
    assert.equal(await focus(page), 'next', 'focus moves to the next step')
    await audit(page, 'review-confirmed-partial')
    await page.keyboard.press('Enter')
    await until(page, () => document.querySelectorAll('.candidate').length === 2)
    assert.match(await status(page), /^Page 2 was read\. Your earlier choice no longer holds: another copy of the quotation was found\. 2 of 2 pages fully read\. The quotation occurs more than once\./)
    assert.equal(await focus(page), 'next')
    await audit(page, 'review-duplicate')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ArrowDown')
    assert.equal(await focus(page), 'candidate-1')
    assert.match(await page.textContent('#position'), /^Approximate highlight/)
    await tabTo(page, 'confirm')
    await page.keyboard.press('Enter')
    await until(page, () => document.getElementById('status').textContent.startsWith('Saved. Confirmed on page 2'))
    assert.equal(await focus(page), 'reopen', 'focus is not lost when no step is open')
  })
  await check('review page: the decision is still there after a reload', async () => {
    await page.reload()
    await page.waitForSelector('html[data-ready=true]')
    await openFile(page, 'scan')
    const state = await view(page)
    assert.match(state.occurrence, /^Confirmed on page 2/)
    assert.match(state.document, /^2 of 2 pages fully read/)
  })
  await check('review page: changed text and a removed page under the same label reopen the choice', async () => {
    await openFile(page, 'changed')
    assert.match((await view(page)).occurrence, /^Your earlier choice no longer holds/)
    await openFile(page, 'scan')
    assert.match((await view(page)).occurrence, /^Your earlier choice no longer holds/, 'old bytes do not bring the approval back')
    await page.click('#next'); await page.keyboard.press('Space'); await page.click('#confirm')
    await until(page, () => document.getElementById('status').textContent.startsWith('Saved.'))
    await openFile(page, 'removed')
    assert.match((await view(page)).occurrence, /the file has fewer pages than before/)
  })
  const historyOf = tab => tab.evaluate(async () => {
    const database = await new Promise(done => { const r = indexedDB.open('open-source-anchor-review', 1); r.onsuccess = () => done(r.result) })
    return new Promise(done => { const r = database.transaction('reviews').objectStore('reviews').get('example/test-record'); r.onsuccess = () => done(JSON.parse(r.result).history.map(e => e.type)) })
  })
  /** Delete the open review and wait for the new one. The old status is cleared first, because it can have the same words. */
  const deleteReview = async tab => {
    await tab.evaluate(() => { document.getElementById('status').textContent = ''; document.getElementById('discard').click() })
    await until(tab, () => document.getElementById('status').textContent.startsWith('File opened. Not decided yet.') && document.getElementById('open-file').getAttribute('aria-disabled') === 'false')
  }
  const startOver = async tab => {
    await openFile(tab, 'scan')
    await deleteReview(tab)
  }
  await check('review page: two tabs confirm at once, one wins and the other reviews again', async () => {
    await startOver(page)
    // These tabs do not tell each other anything, so only the storage check can stop the second decision.
    const deaf = {before: tab => tab.addInitScript(() => { BroadcastChannel.prototype.postMessage = () => {} })}
    const tabs = [await openPage('/demo/review/', deaf), await openPage('/demo/review/', deaf)]
    for (const tab of tabs) {
      await openFile(tab, 'scan')
      await tab.locator('#candidate-0').check()
    }
    await Promise.all(tabs.map(tab => tab.evaluate(() => document.getElementById('confirm').click())))
    await Promise.all(tabs.map(tab => until(tab, () => /^(Saved|Not saved)/.test(document.getElementById('status').textContent))))
    const texts = await Promise.all(tabs.map(status))
    assert.equal(texts.filter(text => text.startsWith('Saved.')).length, 1, texts.join(' | '))
    const loser = tabs[texts.findIndex(text => text.startsWith('Not saved. Another tab changed this review first.'))]
    assert.deepEqual(await historyOf(loser), ['confirmed'])
    assert.equal(await focus(loser), 'next')
    assert.equal(await loser.textContent('#next'), 'Load latest state')
    await audit(loser, 'review-stale-tab')
    await loser.keyboard.press('Enter')
    await until(loser, () => document.getElementById('status').textContent.startsWith('Latest state loaded. Confirmed on page 1'))
    assert.equal(await focus(loser), 'next')
    for (const tab of tabs) await tab.close()
  })
  await check('review page: a tab hears about a change elsewhere and keeps its focus', async () => {
    await startOver(page)
    await page.locator('#candidate-0').focus()
    const other = await openPage('/demo/review/')
    await openFile(other, 'scan')
    await other.locator('#candidate-0').check()
    await other.click('#confirm')
    await until(page, () => document.getElementById('status').textContent.startsWith('This review changed in another tab.'))
    assert.equal(await focus(page), 'candidate-0')
    assert.equal(await page.textContent('#next'), 'Load latest state')
    // The other tab opens a turned copy of a file this tab has drawn: this tab must not put the new boxes on the old picture.
    await openFile(page, 'table-0')
    await openFile(other, 'table-90')
    await until(page, () => document.getElementById('next').textContent === 'Load latest state')
    await page.click('#next')
    await until(page, () => document.getElementById('position').textContent.startsWith('This tab has not drawn this version of the page.'))
    assert.equal(await page.locator('#paper canvas').count(), 0)
    await other.close()
  })
  await check('review page: a password is used once and leaves no copy', async () => {
    await openFile(page, 'encrypted')
    assert.equal(await focus(page), 'password')
    await audit(page, 'review-password')
    await page.keyboard.type(WRONG)
    await page.keyboard.press('Enter')
    assert.equal(await page.inputValue('#password'), '', 'the field is cleared at once')
    await until(page, () => document.getElementById('recovery-title').textContent.startsWith('That password'))
    assert.equal(await focus(page), 'password')
    await page.keyboard.type(encryptedPdfPassword)
    await page.keyboard.press('Enter')
    await page.waitForSelector('#workspace:not([hidden])')
    assert.equal((await view(page)).matches, 1)
    const traces = await page.evaluate(async () => {
      const databases = []
      for (const {name} of await indexedDB.databases()) {
        const database = await new Promise(done => { const r = indexedDB.open(name); r.onsuccess = () => done(r.result) })
        for (const store of database.objectStoreNames) databases.push(await new Promise(done => { const r = database.transaction(store).objectStore(store).getAll(); r.onsuccess = () => done(r.result) }))
      }
      return JSON.stringify([document.documentElement.outerHTML, [...document.querySelectorAll('input')].map(i => i.value), databases,
        {...localStorage}, {...sessionStorage}, document.cookie, location.href, history.state, performance.getEntries().map(e => e.name)])
    })
    for (const secret of [WRONG, encryptedPdfPassword]) {
      assert.ok(!traces.includes(secret), 'the password is in the page or in storage')
      assert.ok(!printed.some(line => line.includes(secret)), 'the password was printed')
    }
  })
  await check('review page: a password that was typed but not used is cleared, and goes only to the file that asked', async () => {
    const UNUSED = 'sentinel-unused-41c8'
    const type = async () => {
      await page.fill('#password', UNUSED)
      assert.equal(await page.inputValue('#password'), UNUSED)
    }
    const pick = async id => page.locator('#file').selectOption({index: await page.evaluate(async id => (await import('/demo/review/documents.js')).files.findIndex(f => f.id === id), id)})
    for (const other of ['scan', 'damaged']) {
      await openFile(page, 'encrypted')
      await type()
      // Set the choice without a change event, so only opening the other file can clear the field.
      await page.evaluate(async id => { document.getElementById('file').selectedIndex = (await import('/demo/review/documents.js')).files.findIndex(f => f.id === id) }, other)
      await page.click('#open-file')
      assert.equal(await page.inputValue('#password'), '', `opening ${other} clears it at once`)
      await until(page, () => document.getElementById('open-file').getAttribute('aria-disabled') === 'false')
      assert.equal(await page.inputValue('#password'), '')
    }
    await openFile(page, 'encrypted')
    await type()
    await pick('scan')
    assert.equal(await page.inputValue('#password'), '', 'choosing another file clears it')
    await type()
    await page.evaluate(() => dispatchEvent(new Event('pagehide')))
    assert.equal(await page.inputValue('#password'), '', 'leaving the page clears it')
    assert.equal(await page.textContent('#password-label'), 'Password for “Password-protected file”')
    await page.fill('#password', encryptedPdfPassword)
    await page.locator('#password').press('Enter') // the picker still shows the scan
    await until(page, () => !document.getElementById('workspace').hidden && document.getElementById('open-file').getAttribute('aria-disabled') === 'false')
    assert.equal(await page.textContent('#file-title'), 'Password-protected file')
  })
  await check('review page: a rejection does not cover text that was not on screen', async () => {
    await startOver(page)
    await page.click('#reject')
    await until(page, () => document.querySelector('#occurrence dd').textContent === 'You rejected every match.')
    await openFile(page, 'scan')
    assert.equal((await view(page)).occurrence, 'You rejected every match.', 'the same file keeps the rejection')
    await openFile(page, 'changed')
    assert.deepEqual(await view(page), {occurrence: 'Your earlier choice no longer holds: the text of the file changed.',
      document: '1 of 2 pages fully read. Page 2 has no text to search. Not proven to be the only match.', next: 'Go to matches', matches: 1})
    assert.ok(await page.locator('#confirm').isVisible())
  })
  await check('review page: a review deleted elsewhere is reported as deleted, and an old tab cannot decide on the new one', async () => {
    const deaf = {before: tab => tab.addInitScript(() => { BroadcastChannel.prototype.postMessage = () => {} })}
    const other = await openPage('/demo/review/', deaf)
    await startOver(page)
    await page.locator('#candidate-0').check()
    await other.evaluate(async () => {
      const database = await new Promise(done => { const r = indexedDB.open('open-source-anchor-review', 1); r.onsuccess = () => done(r.result) })
      await new Promise(done => { const t = database.transaction('reviews', 'readwrite'); t.objectStore('reviews').delete('example/test-record'); t.oncomplete = done })
    })
    await page.click('#confirm')
    await page.waitForSelector('#recovery:not([hidden])')
    assert.equal(await page.textContent('#recovery-title'), 'The saved review was deleted')
    assert.equal(await focus(page), 'recovery-title')
    await audit(page, 'review-deleted')
    await tabTo(page, 'recover')
    await page.keyboard.press('Enter')
    await until(page, () => document.getElementById('status').textContent.startsWith('File opened. Not decided yet.'))
    // The other tab deletes the review and starts again. Both reviews are at revision 1.
    await openFile(other, 'scan')
    await deleteReview(other)
    for (const [button, text] of [['reject', 'Not saved. Another tab'], ['discard', 'Not deleted. Another tab']]) {
      await page.evaluate(id => document.getElementById(id).click(), button)
      for (const end = Date.now() + 10000; Date.now() < end && !(await status(page)).startsWith(text); await page.waitForTimeout(25));
      assert.ok((await status(page)).startsWith(text), await status(page))
      assert.equal(await focus(page), 'next')
      assert.deepEqual(await historyOf(page), [])
    }
    await other.close()
  })
  await check('review page: a change elsewhere does not talk over a recovery screen, and is shown when the review is back', async () => {
    const put = (tab, text) => tab.evaluate(async text => {
      const database = await new Promise(done => { const r = indexedDB.open('open-source-anchor-review', 1); r.onsuccess = () => done(r.result) })
      await new Promise(done => { const t = database.transaction('reviews', 'readwrite'); t.objectStore('reviews').put(text, 'example/test-record'); t.oncomplete = done })
    }, text)
    const other = await openPage('/demo/review/')
    // The page listens first, so when this second listener has heard the message, the page has handled it.
    const announce = async () => {
      await page.evaluate(() => {
        window.heard = false
        new BroadcastChannel('open-source-anchor-review').onmessage = () => { window.heard = true }
      })
      await other.evaluate(() => new BroadcastChannel('open-source-anchor-review').postMessage('example/test-record'))
      await until(page, () => window.heard)
      await page.waitForTimeout(50)
    }
    await startOver(page)
    await page.locator('#candidate-0').check()
    await put(other, '{corrupt')
    await page.click('#confirm')
    await page.waitForSelector('#recovery:not([hidden])')
    await announce()
    assert.equal(await status(page), 'The saved review cannot be read.')
    assert.equal(await focus(page), 'recovery-title')
    await tabTo(page, 'recover')
    await page.keyboard.press('Enter')
    await until(page, () => document.getElementById('status').textContent.startsWith('File opened. Not decided yet.'))
    // Now the write fails, another tab changes the review, and the person goes back with Try again.
    await page.evaluate(() => {
      const {transaction} = IDBDatabase.prototype
      IDBDatabase.prototype.transaction = function () { IDBDatabase.prototype.transaction = transaction; throw Error('refused') }
      document.getElementById('reject').click()
    })
    await page.waitForSelector('#recovery:not([hidden])')
    await announce()
    assert.equal(await status(page), 'The review could not be saved.')
    await tabTo(page, 'recover')
    await page.keyboard.press('Enter')
    await page.waitForSelector('#workspace:not([hidden])')
    assert.equal(await status(page), 'This review changed in another tab. Load the latest state before you decide.')
    assert.equal(await focus(page), 'next')
    assert.equal(await page.textContent('#next'), 'Load latest state')
    await audit(page, 'review-changed-during-recovery')
    await other.close()
  })
  await check('review page: a state loaded from another tab marks its highlights approximate until the file is drawn here', async () => {
    await openFile(page, 'incomplete')
    await deleteReview(page)
    const other = await openPage('/demo/review/')
    await openFile(other, 'incomplete')
    await other.locator('#candidate-0').check()
    await other.click('#confirm')
    await until(other, () => document.getElementById('next').textContent === 'Read page 1 again')
    await other.click('#next')
    await until(other, () => document.querySelectorAll('.candidate').length === 2)
    await until(page, () => document.getElementById('next').textContent === 'Load latest state')
    // The second call comes while the first runs. It must not open or load twice.
    await page.evaluate(() => { document.getElementById('next').click(); document.getElementById('discard').click() })
    await until(page, () => document.getElementById('status').textContent.startsWith('Latest state loaded.'))
    const classes = tab => tab.evaluate(() => [...document.querySelectorAll('#paper rect')].map(rect => rect.getAttribute('class')))
    assert.deepEqual(await classes(other), ['approximate', 'approximate'])
    assert.deepEqual(await classes(page), ['approximate', 'approximate'])
    assert.equal((await view(page)).matches, 2, 'the delete that came at the same time did nothing')
    await other.close()
  })
  await check('review page: damaged and unsupported files explain the way on and keep focus', async () => {
    for (const [id, title] of [['damaged', 'This file is damaged or is not a PDF'], ['unsupported', 'This file uses a feature that cannot be read here']]) {
      await openFile(page, id)
      assert.equal(await page.textContent('#recovery-title'), title)
      assert.equal(await focus(page), 'recovery-title')
      await audit(page, `review-${id}`)
      await tabTo(page, 'recover')
      await page.keyboard.press('Enter')
      assert.equal(await focus(page), 'file')
    }
  })
  await check('review page: rotated, vertical, fallback and unreadable fonts', async () => {
    const seen = []
    for (const id of ['table-0', 'table-90', 'table-180', 'table-270', 'vertical', 'fallback', 'incomplete']) {
      await openFile(page, id)
      const position = await page.textContent('#position')
      assert.equal(position.startsWith('Approximate'), id === 'fallback', id)
      await audit(page, `review-${id}`)
      seen.push(id)
    }
    assert.match((await view(page)).document, /some visible text was not read\. Not proven to be the only match\./)
    await page.click('#next'); await page.keyboard.press('Space'); await page.click('#confirm')
    await until(page, () => document.getElementById('next').textContent === 'Read page 1 again')
    await page.keyboard.press('Enter')
    await until(page, () => document.querySelectorAll('.candidate').length === 2)
    assert.match((await view(page)).occurrence, /another copy of the quotation was found/)
    return seen.join(', ')
  })
  await check('review page: text in a filled form field is reported as not read, and no step promises to read it', async () => {
    await openFile(page, 'field')
    const {document, matches} = await view(page)
    assert.deepEqual([document, matches], ['0 of 1 page fully read. Page 1: some visible text was not read. Not proven to be the only match.', 1])
    await audit(page, 'review-field')
    await page.click('#next'); await page.keyboard.press('Space'); await page.click('#confirm')
    await until(page, () => document.getElementById('status').textContent.startsWith('Saved. Confirmed on page 1'))
    assert.equal((await view(page)).next, null)
    assert.match(await page.textContent('#next-text'), /^Page 1 shows text that cannot be read here, for example in a form field or a note\./)
    assert.equal(await focus(page), 'reopen')
    await audit(page, 'review-field-confirmed')
    await openFile(page, 'table-0')
    assert.equal((await view(page)).document, '1 of 1 page fully read. The text has one exact match.')
  })
  await check('review page: a page that could not be opened is explained and does not stop the page', async () => {
    await startOver(page)
    // Another tab saved a review whose second page has no box. The rest of the record is what the host itself writes.
    const other = await openPage('/demo/review/')
    await other.evaluate(async () => {
      const [{extractPdf}, {createReview}, {browserStorage}, {files, referenceFor}] = await Promise.all([import('open-source-anchor/pdf'),
        import('/demo/review/host.js'), import('/demo/review/storage.js'), import('/demo/review/documents.js')])
      const [{document, quote}] = files
      const extraction = await extractPdf({numPages: 2, async getPage(n) {
        if (n === 2) throw Error('no such page')
        return {view: [0, 0, 420, 300], getTextContent: async () => ({items: [{str: quote, width: 200, height: 15, transform: [15, 0, 0, 15, 36, 184]}]})}
      }})
      await createReview(await browserStorage('open-source-anchor-review'), 'example/test-record').open({document, reference: referenceFor(files[0]), extraction})
    })
    await until(page, () => document.getElementById('next').textContent === 'Load latest state')
    await page.click('#next')
    await until(page, () => document.getElementById('status').textContent.startsWith('Latest state loaded.'))
    await page.click('#pages button[value="2"]')
    assert.equal(await page.textContent('#position'), 'This page could not be opened, so it is not shown.')
    await audit(page, 'review-no-page')
    await page.click('#next'); await page.keyboard.press('Space'); await page.click('#confirm')
    await until(page, () => document.getElementById('status').textContent.startsWith('Saved. Confirmed on page 1'))
    assert.equal((await view(page)).next, 'Choose another file')
    await other.close()
  })
  await check('review page: 320 px wide without sideways scrolling', async () => {
    await page.setViewportSize({width: 320, height: 700})
    await openFile(page, 'scan')
    await audit(page, 'review-320')
    await page.setViewportSize({width: 1280, height: 900})
  })
  await check('review page: PDF.js missing and storage refused are explained', async () => {
    const bare = await openPage('/demo/review/', {before: async p => {
      await p.route('**/pdfjs/legacy/build/pdf.mjs', route => route.abort())
      await p.addInitScript(() => Object.defineProperty(window, 'indexedDB', {value: {open() { throw Error('denied') }}}))
    }})
    assert.match(await status(bare), /This browser does not allow storage\. Decisions last until you close this page\./)
    await bare.click('#open-file')
    await bare.waitForSelector('#recovery:not([hidden])')
    assert.equal(await bare.textContent('#recovery-title'), 'PDF.js is not installed')
    await bare.close()
  })

  for (const [path, label] of [['/demo/', 'playground'], ['/demo/?svg', 'playground-svg']]) {
    await check(`${label}: keyboard flow, focus after each action and axe`, async () => {
      const demo = await openPage(path)
      await demo.waitForSelector('#workspace:not([hidden])')
      const mode = await demo.textContent('#mode')
      await audit(demo, `${label}-start`)
      await tabTo(demo, 'candidate-0')
      await demo.keyboard.press('Space')
      await tabTo(demo, 'confirm')
      await demo.keyboard.press('Enter')
      assert.match(await demo.textContent('#outcome'), /^Confirmed on page 1\. Coverage is partial; uniqueness is unknown\./)
      assert.equal(await focus(demo), 'reopen')
      await demo.locator('#failure').check()
      await demo.locator('#ocr').focus()
      await demo.keyboard.press('Enter')
      await until(demo, () => document.querySelector('#ocr span').textContent !== 'Request OCR on page 2' && document.getElementById('ocr').getAttribute('aria-disabled') === 'false')
      assert.equal(await focus(demo), 'ocr')
      await audit(demo, `${label}-failure`)
      await demo.locator('#failure').uncheck()
      await demo.locator('#ocr').focus()
      await demo.keyboard.press('Enter')
      await until(demo, () => document.querySelectorAll('.candidate').length === 2)
      const after = await focus(demo)
      assert.notEqual(after, 'BODY', 'focus is kept when the OCR panel closes')
      await audit(demo, `${label}-duplicate`)
      await demo.locator('#reset').focus()
      await demo.keyboard.press('Enter')
      await until(demo, () => document.querySelectorAll('.candidate').length === 1)
      assert.equal(await focus(demo), 'reset', 'focus stays on Reset demo')
      await demo.setViewportSize({width: 320, height: 700})
      await audit(demo, `${label}-320`)
      await demo.close()
      return mode
    })
  }
  await check('no script errors', async () => {
    const errors = printed.filter(line => /pageerror|Refused|Content Security/i.test(line))
    assert.deepEqual(errors, [])
  })
  await browser.close()
}

try {
  for (const name of flag('--browsers', 'chromium,firefox,webkit').split(',')) {
    try { await run(name) } catch (error) {
      report.checks.push({browser: name, check: 'browser run', passed: false, error: error.message.slice(0, 600)})
      console.log(`FAIL ${name}: ${error.message.split('\n')[0]}`)
    }
  }
} finally { server.kill() }
const failed = report.checks.filter(check => !check.passed).length
if (args.includes('--out')) writeFileSync(flag('--out'), `${JSON.stringify(report, null, 1)}\n`)
console.log(`${report.checks.length - failed} passed, ${failed} failed; axe states ${report.axe.length}, violations ${report.axe.reduce((n, a) => n + a.violations.length, 0)}`)
process.exitCode = failed ? 1 : 0
