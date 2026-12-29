// Package hygiene: every entry point is exported, typed and packed; no private links or absolute paths ship.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))

const PUBLIC_DOCS = [
  'docs/ABOUT.md',
  'docs/ARCHITECTURE.md',
  'docs/BATCH.md',
  'docs/BENCHMARKS.md',
  'docs/INTEGRATION.md',
  'docs/MIGRATION.md',
  'docs/REQUIREMENTS.md',
  'docs/ROADMAP.md',
  'docs/TESTING.md',
]

test('every export has a JavaScript file and a declaration file, and both are packed', () => {
  assert.deepEqual(Object.keys(pkg.exports), ['.', './w3c', './pdf', './ocr', './viewer', './react', './package.json'])
  for (const key of ['.', './w3c', './pdf', './ocr', './viewer', './react']) {
    const {types, default: js} = pkg.exports[key]
    for (const file of [types, js]) {
      assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${file} exists`)
      assert.ok(pkg.files.includes(file.slice(2)), `${file} is packed`)
    }
  }
  for (const file of ['relocation.js', 'internal', 'fixtures', 'example.mjs', 'THIRD_PARTY_NOTICES.md', 'CHANGELOG.md', 'demo', ...PUBLIC_DOCS]) {
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), `${file} exists`)
    assert.ok(pkg.files.includes(file), `${file} is packed`)
  }
  for (const excluded of ['AGENTS.md', 'docs/HANDOFF.md', 'docs']) {
    assert.ok(!pkg.files.includes(excluded), `${excluded} is not listed in pkg.files`)
  }
  assert.deepEqual(pkg.peerDependenciesMeta, {'pdfjs-dist': {optional: true}, react: {optional: true}})
  assert.equal(pkg.private, true, 'the private flag still prevents accidental publication')
  assert.equal(pkg.license, 'MIT')
  assert.match(read('LICENSE'), /^MIT License\n\nCopyright \(c\) 2026 phil8-li\n/)
})

test('npm pack excludes AGENTS.md and docs/HANDOFF.md and includes all exports and public docs', () => {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const root = fileURLToPath(new URL('..', import.meta.url))
  const result = spawnSync(npm, ['pack', '--dry-run', '--json'], {cwd: root, encoding: 'utf8'})
  assert.equal(result.status, 0, result.stderr || result.stdout)
  const [{files}] = JSON.parse(result.stdout)
  const packed = new Set(files.map(entry => entry.path))
  assert.ok(!packed.has('AGENTS.md'), 'AGENTS.md must not be packed')
  assert.ok(!packed.has('docs/HANDOFF.md'), 'docs/HANDOFF.md must not be packed')
  for (const path of packed) {
    assert.ok(!path.startsWith('site/') && !path.startsWith('test/') && !path.startsWith('scripts/'),
      `unexpected internal file in tarball: ${path}`)
  }
  for (const key of ['.', './w3c', './pdf', './ocr', './viewer', './react']) {
    assert.ok(packed.has(pkg.exports[key].default.slice(2)), `${pkg.exports[key].default} is in tarball`)
    assert.ok(packed.has(pkg.exports[key].types.slice(2)), `${pkg.exports[key].types} is in tarball`)
  }
  for (const file of ['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md',
    'example.mjs', 'relocation.js', ...PUBLIC_DOCS]) {
    assert.ok(packed.has(file), `${file} is in tarball`)
  }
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
    'react.js', 'react.d.ts', 'internal/text.js', 'internal/annotations.js', 'internal/glyphs.js', 'internal/reflow.js',
    'internal/batch.js', 'internal/viewer-ui.js',
    'fixtures/synthetic-pdf.js', 'example.mjs', 'README.md', 'THIRD_PARTY_NOTICES.md', 'docs/ARCHITECTURE.md', 'docs/BATCH.md',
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

test('README puts install and ESM setup instructions before any JS code snippet', () => {
  const readme = read('README.md')
  const tarball = `/absolute/path/to/${pkg.name}-${pkg.version}.tgz`
  const installMatch = [...readme.matchAll(/^~~~sh\n([\s\S]*?)^~~~$/gm)].find(m => m[1].includes(tarball))
  assert.ok(installMatch, 'README has a ~~~sh block installing the tarball')
  assert.match(installMatch[1], /\bnpm init -y\b/, 'README install block initializes package.json')
  assert.match(installMatch[1], /\bnpm pkg set type=module\b/, 'README install block enables ESM')
  const firstJs = readme.match(/^~~~(?:js|javascript)\n/m)
  assert.ok(firstJs, 'README has a JS code snippet')
  assert.ok(installMatch.index < firstJs.index, 'install block must appear before the first JS snippet')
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

test('reflow example waits for selection', t => {
  const example = read('example.mjs')
  assert.doesNotMatch(example, /suggestions\[0\]/)
  const dir = mkdtempSync(join(tmpdir(), 'example-coverage-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const result = spawnSync(process.execPath, ['example.mjs'], {
    encoding: 'utf8', env: {...process.env, NODE_V8_COVERAGE: dir},
  })
  assert.equal(result.status, 0, result.stderr)
  for (const prefix of ['A', 'Longer', '42', 'a-b', 'café', 'index', 'Appendix B', '🌊', 'e\u0301', '']) {
    const variant = example.replace('Appendix:', prefix + ':').replace('Copy:', prefix + ':')
    const run = spawnSync(process.execPath, ['--input-type=module'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), input: variant,
      encoding: 'utf8', env: {...process.env, NODE_V8_COVERAGE: dir},
    })
    assert.equal(run.status, 0, run.stderr)
    assert.match(run.stdout, /PDF reflow suggestions:/)
  }
  const scripts = readdirSync(dir).flatMap(file => JSON.parse(readFileSync(join(dir, file), 'utf8')).result)
  for (const name of ['confirmReflow', 'confirmPdfReflow', 'confirmRelocation', 'confirmPdfRelocation']) {
    const calls = scripts.flatMap(script => script.functions).filter(fn => fn.functionName === name)
    assert.ok(calls.length, `Missing coverage for ${name}`)
    for (const fn of calls) assert.equal(fn.ranges[0].count, 0, name)
  }
  assert.match(result.stdout, /Reflow suggestions: 1/)
  assert.doesNotMatch(result.stdout, /Reflow confirmed|PDF reflow confirmed/)
})

test('packaged Markdown omits suite and per-file test counts', () => {
  const counts = /\b\d+\s+(?:Node )?tests\b|\.test\.js\s*\(\d+\)/gi
  const found = ['README.md', 'CHANGELOG.md', ...PUBLIC_DOCS].flatMap(file =>
    [...read(file).matchAll(counts)].map(match => [file, match[0]]))
  assert.deepEqual(found, [])
})
