#!/usr/bin/env node
// Clean-consumer check for a packed tarball: offline install with zero runtime dependencies, README smoke test,
// the packed example, and (with --tsc) a strict NodeNext type check of every exported declaration file.
// With --pdfjs <npm spec or folder>, it then installs the optional PDF.js peer and checks the PDF adapter end to end.
// Usage: node scripts/consumer-check.mjs <tarball> <new empty directory> [--tsc <path to tsc>] [--pdfjs <spec>] [--react]
import {spawnSync} from 'node:child_process'
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join, relative, resolve} from 'node:path'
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

// 2. README smoke test: every ~~~js block of the packed README runs as its own ESM file.
const readme = readFileSync(join(dir, 'node_modules/open-source-anchor/README.md'), 'utf8')
const root = join(dir, 'node_modules/open-source-anchor')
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
  if (!withPdf.includes('SA-16 confirmed in its own version 1 partial valid') || !withPdf.includes('SA-16 after page 2 was read reopenReview true ambiguous'))
    throw new Error('the example did not confirm a passage in its own version')
  console.log('ok packed example with pdfjs-dist (4 rotations, an OCR-only page, and a decision inside one version)')
  console.log(`ok reference integration with pdfjs-dist: ${reviewSmoke()}`)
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
  copyFileSync(join(here, 'consumer/react-smoke.mjs'), join(dir, 'react-smoke.mjs'))
  run(process.execPath, ['react-smoke.mjs'])
  console.log('ok React overlay rendered with measured inner edges')
  if (tsc) {
    copyFileSync(join(here, 'consumer/react-check.ts'), join(dir, 'react-check.ts'))
    run(resolve(tsc), ['--strict', '--exactOptionalPropertyTypes', '--module', 'NodeNext', '--noEmit', 'react-check.ts'])
    console.log('ok React strict NodeNext type check')
  }
}
