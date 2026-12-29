// Development server for the synthetic example. No directory serving, writes or uploads.
import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'

const files = [
  'demo/index.html', 'demo/app.js', 'demo/example.js', 'demo/style.css',
  'demo/assets/palette.css', 'demo/assets/tokens.css', 'demo/assets/icons.svg', 'demo/assets/NOTICES.txt',
  'index.js', 'pdf.js', 'viewer.js', 'ocr.js', 'relocation.js', 'fixtures/synthetic-pdf.js',
  'demo/review/index.html', 'demo/review/app.js', 'demo/review/host.js', 'demo/review/storage.js', 'demo/review/documents.js',
  'demo/review/review.css', 'fixtures/layout-pdf.js', 'fixtures/cjk-font.js', 'fixtures/encrypted-pdf.js', 'fixtures/OFL.txt',
  'internal/batch.js', 'internal/coverage.js', 'internal/text.js', 'internal/glyphs.js', 'internal/annotations.js', 'internal/span.js', 'internal/reflow.js',
  'internal/viewer-ui.js', 'demo/dropin/index.html', 'demo/dropin/app.js', 'demo/dropin/sample.js', 'demo/dropin/dropin.css',
]
const paths = new Map(files.map(file => [`/${file}`, new URL(`../${file}`, import.meta.url)]))
for (const path of ['/', '/demo', '/demo/']) paths.set(path, paths.get('/demo/index.html'))
for (const path of ['/demo/review', '/demo/review/']) paths.set(path, paths.get('/demo/review/index.html'))
for (const path of ['/demo/dropin', '/demo/dropin/']) paths.set(path, paths.get('/demo/dropin/index.html'))
const mime = {
  '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.txt': 'text/plain',
  '.js': 'text/javascript', '.mjs': 'text/javascript',
}

// Serve the optional peer only when both files are available, not all of node_modules. The legacy build is
// used because the modern one needs JavaScript features that Chromium 138 and WebKit 18.5 do not have.
try {
  const script = new URL(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))
  const worker = new URL(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'))
  if (existsSync(script) && existsSync(worker)) {
    paths.set('/pdf.mjs', script)
    paths.set('/pdf.worker.mjs', worker)
  }
  // The reference integration uses the legacy build and the character maps and fonts that belong to it.
  const peer = new URL('.', import.meta.resolve('pdfjs-dist/package.json'))
  for (const folder of ['cmaps', 'standard_fonts']) {
    for (const name of readdirSync(new URL(`${folder}/`, peer))) paths.set(`/pdfjs/${folder}/${name}`, new URL(`${folder}/${name}`, peer))
  }
  for (const name of ['pdf.mjs', 'pdf.worker.mjs']) paths.set(`/pdfjs/legacy/build/${name}`, new URL(`legacy/build/${name}`, peer))
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' && error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error
}
const available = paths.has('/pdf.mjs')

// An import map has to be inline. Allow exactly the one in the page, by its hash.
const [, importMap] = readFileSync(paths.get('/demo/review/index.html'), 'utf8').match(/<script type="importmap">([^]*?)<\/script>/)
const importMapHash = createHash('sha256').update(importMap).digest('base64')

const port = Number(process.env.PORT ?? 4173)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT')
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self' 'sha256-${importMapHash}'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; font-src 'self' blob: data:`)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.writeHead(405, {Allow: 'GET, HEAD'}).end()
  }
  const path = req.url.split('?')[0]
  if (path === '/demo/peer.json') {
    return res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({available}))
  }
  const file = paths.get(path)
  if (!file) return res.writeHead(404).end('Not found')
  try {
    const bytes = await readFile(file)
    res.writeHead(200, {'Content-Type': mime[extname(file.pathname)] ? `${mime[extname(file.pathname)]}; charset=utf-8` : 'application/octet-stream'}).end(bytes)
  } catch {
    res.writeHead(404).end('Not found')
  }
})
server.listen(port, '127.0.0.1', () => {
  console.log(`Open Source Anchor: http://127.0.0.1:${server.address().port}/`)
})
