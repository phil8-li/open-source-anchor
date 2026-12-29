import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'

test('staged demo links offline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stage-'))
  try {
    execFileSync(process.execPath, ['site/stage.mjs', dir])
    // Link the entire application. Evaluation stops at the first DOM access in Node.
    await assert.rejects(import(pathToFileURL(join(dir, 'demo/app.js'))), /document is not defined/)

    // A newly added transitive re-export must not require a manifest edit.
    mkdirSync(join(dir, 'site'))
    for (const file of ['stage.mjs', 'module-graph.mjs', 'entity.json']) {
      copyFileSync(join('site', file), join(dir, 'site', file))
    }
    writeFileSync(join(dir, 'extra.js'), 'export const value = 1')
    writeFileSync(join(dir, 'demo/example.js'), "export {value} from '../extra.js'")
    const {rootFiles} = await import(pathToFileURL(join(dir, 'site/stage.mjs')))
    assert.ok(rootFiles.includes('extra.js'))
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

test('public pages omit test counts', () => {
  for (const file of ['index.html', 'index.md', 'llms.txt', 'llms-full.txt', 'entity.json', 'og.svg',
    'compare/index.html', 'compare/index.md', 'aeo-gen.mjs', 'favicon.svg']) {
    const text = readFileSync(join('site', file), 'utf8').replace(/<[^>]+>/g, ' ')
    assert.doesNotMatch(text, /\d+\s+(?:Node )?tests\b|"tests":\s*\d+|npm test\s+\d+\/\d+|facts\.tests/i, file)
  }
})
