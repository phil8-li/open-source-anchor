// Package hygiene: every entry point is exported, typed and packed; no private links or absolute paths ship.
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))

test('every export has a JavaScript file and a declaration file, and both are packed', () => {
  assert.deepEqual(Object.keys(pkg.exports), ['.', './w3c', './pdf', './ocr', './viewer', './react', './package.json'])
  for (const key of ['.', './w3c', './pdf', './ocr', './viewer', './react']) {
    const {types, default: js} = pkg.exports[key]
    for (const file of [types, js]) {
      assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${file} exists`)
      assert.ok(pkg.files.includes(file.slice(2)), `${file} is packed`)
    }
  }
  for (const file of ['relocation.js', 'internal', 'fixtures', 'docs', 'example.mjs', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(pkg.files.includes(file), `${file} is packed`)
  }
  assert.deepEqual(pkg.peerDependenciesMeta, {'pdfjs-dist': {optional: true}, react: {optional: true}})
  assert.equal(pkg.private, true, 'the private flag still prevents accidental publication')
  assert.equal(pkg.license, 'MIT')
  assert.match(read('LICENSE'), /^MIT License\n\nCopyright \(c\) 2026 phil8-li\n/)
})

test('the lockfile resolves only from the public npm registry', () => {
  const lock = JSON.parse(read('package-lock.json'))
  const resolved = Object.values(lock.packages).map(p => p.resolved).filter(Boolean)
  assert.ok(resolved.length > 0)
  for (const url of resolved) assert.ok(url.startsWith('https://registry.npmjs.org/'), 'public registry only')
  assert.equal(lock.packages[''].dependencies, undefined, 'no runtime dependencies')
})

test('packed sources and docs contain no absolute local paths or file URLs', () => {
  const files = ['index.js', 'index.d.ts', 'relocation.js', 'w3c.js', 'w3c.d.ts', 'pdf.js', 'pdf.d.ts', 'internal/text.js',
    'fixtures/synthetic-pdf.js', 'example.mjs', 'README.md', 'THIRD_PARTY_NOTICES.md', 'docs/ARCHITECTURE.md',
    'docs/HANDOFF.md', 'docs/REQUIREMENTS.md', 'docs/ROADMAP.md', 'docs/TESTING.md', 'docs/INTEGRATION.md', 'demo/serve.mjs',
    'demo/review/host.js', 'demo/review/storage.js', 'demo/review/documents.js', 'demo/review/app.js', 'demo/review/index.html',
    'fixtures/layout-pdf.js', 'fixtures/cjk-font.js', 'fixtures/encrypted-pdf.js']
  for (const file of files) {
    const text = read(file)
    assert.ok(!/\/Users\/|\/home\/|[A-Z]:\\\\|file:\/\//.test(text), `${file} has no absolute path`)
  }
})

test('README install command names the current packed version', () => {
  assert.ok(read('README.md').includes(`${pkg.name}-${pkg.version}.tgz`))
})
