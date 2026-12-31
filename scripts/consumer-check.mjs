#!/usr/bin/env node
// Clean-consumer check for a packed tarball: offline install with zero runtime dependencies, README smoke test,
// the packed example, and (with --tsc) a strict NodeNext type check of every exported declaration file.
// With --pdfjs <npm spec or folder>, it then installs the optional PDF.js peer and checks the PDF adapter end to end.
// Usage: node scripts/consumer-check.mjs <tarball> <new empty directory> [--tsc <path to tsc>] [--pdfjs <spec>] [--react]
import {spawnSync} from 'node:child_process'
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {delimiter, dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const [tarballArg, dirArg, ...rest] = process.argv.slice(2)
const flag = name => (rest.includes(name) ? rest[rest.indexOf(name) + 1] ?? '' : undefined)
const tsc = flag('--tsc')
const pdfjs = flag('--pdfjs')
if (!tarballArg || !dirArg || tsc === '' || pdfjs === '') {
  console.error('usage: node scripts/consumer-check.mjs <tarball> <new empty directory> [--tsc <path to tsc>] [--pdfjs <spec>] [--react]')
  process.exit(2)
}
const tarball = resolve(tarballArg)
const dir = resolve(dirArg)
const here = dirname(fileURLToPath(import.meta.url))

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {cwd: dir, encoding: 'utf8', ...options})
  if (result.status !== 0) {
    process.stdout.write(result.stdout ?? '')
    process.stderr.write(result.stderr ?? '')
    throw new Error(`${command} ${args[0] ?? ''} failed with status ${result.status}`)
  }
  return result.stdout
}

if (existsSync(dir) && readdirSync(dir).length) throw new Error('the consumer directory must be new or empty')
mkdirSync(dir, {recursive: true})
writeFileSync(join(dir, 'package.json'), `${JSON.stringify({name: 'osa-consumer', private: true, type: 'module'}, null, 2)}\n`)

// 1. Offline install: the tarball must not need the registry, so it has no required runtime dependency.
run('npm', ['install', '--offline', '--no-audit', '--no-fund', '--ignore-scripts', tarball])
const installed = readdirSync(join(dir, 'node_modules')).filter(name => !name.startsWith('.'))
if (installed.join() !== 'open-source-anchor') throw new Error(`unexpected installed packages: ${installed.join(', ')}`)
console.log('ok offline install, installed packages: open-source-anchor only')

// 2. README smoke test: excluded internal docs stay out, every relative link resolves, and every ~~~js block runs.
const readme = readFileSync(join(dir, 'node_modules/open-source-anchor/README.md'), 'utf8')
const root = join(dir, 'node_modules/open-source-anchor')
for (const excluded of ['AGENTS.md', 'docs/HANDOFF.md']) {
  if (existsSync(join(root, excluded))) throw new Error(`internal file was packed into tarball: ${excluded}`)
}
console.log('ok AGENTS.md and docs/HANDOFF.md excluded from installed package')
const markdown = [...readdirSync(root).filter(name => name.endsWith('.md')),
  ...readdirSync(join(root, 'docs')).filter(name => name.endsWith('.md')).map(name => `docs/${name}`)]
for (const file of markdown) {
  const text = readFileSync(join(root, file), 'utf8')
  for (const [, href] of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    if (/^https?:/.test(href)) continue
    const [path, anchor] = href.split('#')
    const target = path ? resolve(root, dirname(file), path) : join(root, file)
    if (relative(root, target).startsWith('..') || !existsSync(target)) throw Error(`broken link in ${file}: ${href}`)
    if (anchor && target.endsWith('.md') && !readFileSync(target, 'utf8').split('\n').some(line =>
      /^#+ /.test(line) && line.replace(/^#+ /, '').toLowerCase().replace(/[^a-z0-9 -]/g, '').replaceAll(' ', '-') === anchor))
      throw Error(`broken heading in ${file}: ${href}`)
  }
}
console.log(`ok relative links in ${markdown.length} installed Markdown files`)
const blocks = [...readme.matchAll(/^~~~js\n([\s\S]*?)^~~~$/gm)].map(match => match[1])
if (!blocks.length) throw new Error('README has no ~~~js block')
blocks.forEach((code, i) => {
  const file = `smoke-${i + 1}.mjs`
  writeFileSync(join(dir, file), code)
  console.log(`ok README block ${i + 1}: ${run(process.execPath, [file]).trim().replaceAll('\n', ' | ')}`)
})

const batch = readFileSync(join(root, 'docs/BATCH.md'), 'utf8').match(/^```js\n([\s\S]*?)^```$/m)
if (!batch) throw new Error('Missing batch starter')
writeFileSync(join(dir, 'batch-starter.mjs'), batch[1])
console.log('ok batch starter', run(process.execPath, ['batch-starter.mjs']).trim())

// 2b. Empty-directory verbatim README quick start: install and run the first example in a truly empty directory.
const installedPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const tarballPlaceholder = `/absolute/path/to/${installedPkg.name}-${installedPkg.version}.tgz`
const shMatches = [...readme.matchAll(/^~~~sh\n([\s\S]*?)^~~~$/gm)]
const jsMatches = [...readme.matchAll(/^~~~js\n([\s\S]*?)^~~~$/gm)]
const anyJsMatch = readme.match(/^~~~(?:js|javascript)\n/m)
const installMatch = shMatches.find(match => match[1].includes(tarballPlaceholder))
if (!installMatch) throw new Error(`README is missing a ~~~sh install block naming ${tarballPlaceholder}`)
if (!anyJsMatch || installMatch.index > anyJsMatch.index) throw new Error('README install block must precede any JS snippet')
const firstJs = jsMatches[0]
if (!firstJs || firstJs.index < installMatch.index) throw new Error('README first ~~~js example must follow the install block')
const runMatch = shMatches.find(match => match.index > firstJs.index && /^node\s+\S+/m.test(match[1]))
const runFileMatch = runMatch?.[1].trim().match(/^node\s+([A-Za-z0-9._-]+\.m?js)$/)
if (!runFileMatch) throw new Error('README is missing a verbatim `node <file>` block after the first ~~~js example')
const exampleFile = runFileMatch[1]
const textMatch = [...readme.matchAll(/^~~~text\n([\s\S]*?)^~~~$/gm)].find(match => match.index > runMatch.index)
if (!textMatch) throw new Error('README is missing an expected ~~~text output block after the first example run command')
const expectedOutput = [
  "{ status: 'candidate', candidate: { page: 2, start: 4, end: 10 } }",
  "{ utf16: [ 5, 11 ], slice: 'result' }",
].join('\n')
if (textMatch[1].trim() !== expectedOutput) {
  throw new Error(`README expected output block drifted:\n${textMatch[1].trim()}`)
}
const quickDir = mkdtempSync(join(tmpdir(), 'osa-quickstart-'))
try {
  if (readdirSync(quickDir).length !== 0) throw new Error('quick-start directory must start empty')
  const quotedTarball = `'${tarball.replaceAll("'", "'\\''")}'`
  const installScript = installMatch[1].replaceAll(tarballPlaceholder, quotedTarball)
  const quickEnv = {
    ...process.env,
    PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
    npm_config_offline: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_ignore_scripts: 'true',
  }
  run('sh', ['-eu'], {cwd: quickDir, env: quickEnv, input: installScript})
  const quickInstalled = readdirSync(join(quickDir, 'node_modules')).filter(name => !name.startsWith('.'))
  if (quickInstalled.join() !== 'open-source-anchor') {
    throw new Error(`unexpected quick-start packages: ${quickInstalled.join(', ')}`)
  }
  for (const excluded of ['AGENTS.md', 'docs/HANDOFF.md']) {
    if (existsSync(join(quickDir, 'node_modules/open-source-anchor', excluded))) {
      throw new Error(`internal file present in quick-start install: ${excluded}`)
    }
  }
  if (JSON.parse(readFileSync(join(quickDir, 'package.json'), 'utf8')).type !== 'module') {
    throw new Error('README quick-start install did not set "type": "module"')
  }
  writeFileSync(join(quickDir, exampleFile), firstJs[1])
  const quickOut = run('sh', ['-eu'], {cwd: quickDir, env: quickEnv, input: runMatch[1]}).trim()
  if (quickOut !== expectedOutput) {
    throw new Error(`README quick-start output mismatch.\nExpected:\n${expectedOutput}\nActual:\n${quickOut}`)
  }
  console.log(`ok empty-dir verbatim README quick start (${exampleFile})`)
} finally {
  rmSync(quickDir, {recursive: true, force: true})
}

// 3. The packed example runs without pdfjs-dist and says so for the PDF part.
const example = run(process.execPath, ['node_modules/open-source-anchor/example.mjs'])
if (!example.includes('pdfjs-dist is not installed')) throw new Error('the packed example did not report the missing optional PDF.js')
console.log('ok packed example without pdfjs-dist')

// 3b. The packed reference integration loads through the package's own exports and reports the missing reader.
const reviewSmoke = () => {
  copyFileSync(join(here, 'consumer/review-smoke.mjs'), join(dir, 'review-smoke.mjs'))
  return run(process.execPath, ['review-smoke.mjs']).trim()
}
console.log(`ok reference integration without pdfjs-dist: ${reviewSmoke()}`)

// 4. Strict NodeNext type check of index.d.ts, w3c.d.ts and pdf.d.ts through the package exports.
if (tsc) {
  copyFileSync(join(here, 'consumer/check.ts'), join(dir, 'check.ts'))
  copyFileSync(join(here, 'consumer/tsconfig.json'), join(dir, 'tsconfig.json'))
  run(resolve(tsc), ['-p', 'tsconfig.json'])
  console.log(`ok strict NodeNext type check (${run(resolve(tsc), ['--version']).trim()})`)
} else {
  console.log('skipped type check: pass --tsc <path>')
}

// 5. Optional peer: with pdfjs-dist installed, the packed PDF adapter extracts and highlights the synthetic PDF.
if (pdfjs) {
  run('npm', ['install', '--no-audit', '--no-fund', '--no-save', '--ignore-scripts', pdfjs])
  const withPdf = run(process.execPath, ['node_modules/open-source-anchor/example.mjs'])
  if (!withPdf.includes('SA-06 rotate 270') || !withPdf.includes('"needsExtraction"')) throw new Error('the PDF example did not run')
  if (!withPdf.includes('Same revision: candidate partial 1') || !withPdf.includes('After reading page 2: ambiguous complete') ||
      /confirmed/i.test(withPdf)) throw new Error('Expected unconfirmed matches before and after OCR')
  console.log('ok packed example with pdfjs-dist (4 rotations, an OCR-only page, and same-revision candidates)')
  console.log(`ok reference integration with pdfjs-dist: ${reviewSmoke()}`)
  // The options that are off by default, on the packed fixtures.
  writeFileSync(join(dir, 'options-smoke.mjs'), `import {pathToFileURL} from 'node:url'
import {anchor} from 'open-source-anchor'
import {extractPdfBytes, highlight, relocatePdf, relocatePdfReflow} from 'open-source-anchor/pdf'
const {layoutPdf} = await import(pathToFileURL('node_modules/open-source-anchor/fixtures/layout-pdf.js'))
const {encryptedPdf} = await import(pathToFileURL('node_modules/open-source-anchor/fixtures/encrypted-pdf.js'))
const id = {scope: 's', id: 'i', version: '2'}
const typed = quote => anchor({...id, version: '1', pages: [quote]}, {page: 1, start: 0, end: quote.length})
const file = layoutPdf({pages: [{runs: [{x: 40, y: 240, size: 10, text: 'W'}, {x: 48.78, y: 240, size: 10, text: 'M'}, {x: 40, y: 200, size: 20, text: 'WIDE', charSpacing: 5}]}]})
const map = await extractPdfBytes(file, {mergedRuns: true, evidence: 'report', annotationText: true})
const plain = await extractPdfBytes(file)
const [page] = map.pages
if (map.extractionId !== plain.extractionId || plain.pages[0].evidence || plain.pages[0].annotations) throw Error('the options changed the default')
if (page.evidence.invisibleText || page.evidence.imageArea !== 0 || page.annotations.length) throw Error('wrong evidence')
if (!page.inferredSpaces?.length || relocatePdfReflow(typed('WIDE'), map, id).status !== 'none' ||
  relocatePdfReflow(typed('WIDE'), map, id, {inferredSpaces: true}).suggestions[0].transforms[0] !== 'inferred-space') throw Error('made spaces')
if (relocatePdf(typed('WM'), map, id, {layoutCopies: true}).layoutCopies?.count !== 1) throw Error('copies')
const code = await extractPdfBytes(encryptedPdf()).then(() => 'opened', error => error.message + ' ' + error.code)
console.log([highlight(map, {page: 1, start: 0, end: 1}).boxes[0].geometryPrecision, code].join(', '))
`)
  const optionsOut = run(process.execPath, ['options-smoke.mjs']).trim()
  if (optionsOut !== 'glyph, invalid PDF passwordRequired') throw new Error(`the new options failed: ${optionsOut}`)
  console.log(`ok options that are off by default: ${optionsOut}`)
  if (tsc) {
    copyFileSync(join(here, 'consumer/pdfjs-check.ts'), join(dir, 'pdfjs-check.ts'))
    copyFileSync(join(here, 'consumer/tsconfig.pdfjs.json'), join(dir, 'tsconfig.pdfjs.json'))
    run(resolve(tsc), ['-p', 'tsconfig.pdfjs.json'])
    console.log('ok a real pdfjs-dist PDFDocumentProxy type-checks as PdfDocumentLike')
  }
}

// 6. React is optional even with the viewer installed. Check this subpath with matching peer types.
if (rest.includes('--react')) {
  run('npm', ['install', '--no-audit', '--no-fund', '--no-save', '--ignore-scripts',
    'react@19', 'react-dom@19', '@types/react@19'])
  const starter = readme.match(/^~~~javascript\n(import \{createElement\}[\s\S]*?)^~~~$/m)
  if (!starter) throw new Error('Missing React starter')
  writeFileSync(join(dir, 'react-starter.mjs'), starter[1])
  copyFileSync(join(here, 'consumer/react-smoke.mjs'), join(dir, 'react-smoke.mjs'))
  run(process.execPath, ['react-smoke.mjs'])
  console.log('ok React overlay rendered with measured inner edges')
  if (tsc) {
    copyFileSync(join(here, 'consumer/react-check.ts'), join(dir, 'react-check.ts'))
    run(resolve(tsc), ['--strict', '--exactOptionalPropertyTypes', '--module', 'NodeNext', '--noEmit', 'react-check.ts'])
    console.log('ok React strict NodeNext type check')
  }
}
