// Package hygiene: every entry point is exported, typed and packed; no private links or absolute paths ship.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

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
  const files = ['index.js', 'index.d.ts', 'relocation.js', 'w3c.js', 'w3c.d.ts', 'pdf.js', 'pdf.d.ts', 'viewer.js', 'viewer.d.ts',
    'react.js', 'react.d.ts', 'internal/text.js', 'internal/annotations.js', 'internal/viewer-ui.js',
    'fixtures/synthetic-pdf.js', 'example.mjs', 'README.md', 'THIRD_PARTY_NOTICES.md', 'docs/ARCHITECTURE.md',
    'docs/HANDOFF.md', 'docs/REQUIREMENTS.md', 'docs/ROADMAP.md', 'docs/TESTING.md', 'docs/INTEGRATION.md', 'demo/serve.mjs',
    'demo/review/host.js', 'demo/review/storage.js', 'demo/review/documents.js', 'demo/review/app.js', 'demo/review/index.html',
    'demo/dropin/index.html', 'demo/dropin/app.js', 'demo/dropin/sample.js', 'demo/dropin/dropin.css',
    'fixtures/layout-pdf.js', 'fixtures/cjk-font.js', 'fixtures/encrypted-pdf.js']
  for (const file of files) {
    const text = read(file)
    assert.ok(!/\/Users\/|\/home\/|[A-Z]:\\\\|file:\/\//.test(text), `${file} has no absolute path`)
  }
})

test('README install command names the current packed version', () => {
  assert.ok(read('README.md').includes(`${pkg.name}-${pkg.version}.tgz`))
})

test('the demo server answers for every module that its pages import', async () => {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../demo/serve.mjs', import.meta.url))], {env: {...process.env, PORT: '0'}, stdio: ['ignore', 'pipe', 'inherit']})
  try {
    const origin = await new Promise((done, fail) => {
      server.stdout.on('data', data => done(String(data).match(/http:\S+\//)[0]))
      server.on('exit', () => fail(Error('the demo server stopped')))
    })
    const seen = new Set()
    for (const page of ['demo/', 'demo/review/', 'demo/dropin/']) {
      const html = await (await fetch(origin + page)).text()
      const {imports} = JSON.parse(html.match(/<script type="importmap">([^]*?)<\/script>/)?.[1] ?? '{"imports": {}}')
      const queue = [new URL(html.match(/<script type="module" src="([^"]+)"/)[1], origin).href]
      for (const address of queue) { // grows while it runs
        if (seen.has(address)) continue
        seen.add(address)
        const answer = await fetch(address)
        assert.equal(answer.status, 200, address.slice(origin.length))
        for (const [, name] of (await answer.text()).matchAll(/^(?:import|export|\}) [^'\n]*?from '([^']+)'|^import '([^']+)'/gm)) queue.push(new URL(imports[name] ?? name, address).href)
      }
    }
    for (const file of ['pdf.js', 'internal/text.js', 'demo/review/host.js']) assert.ok(seen.has(origin + file), `${file} was followed`)
  } finally { server.kill() }
})
