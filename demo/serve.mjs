// Development server for the synthetic example. No directory serving, writes or uploads.
import {createServer} from 'node:http'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {extname} from 'node:path'

const files = [
  'demo/index.html', 'demo/app.js', 'demo/example.js', 'demo/style.css',
  'demo/assets/palette.css', 'demo/assets/tokens.css', 'demo/assets/icons.svg', 'demo/assets/NOTICES.txt',
  'index.js', 'pdf.js', 'viewer.js', 'ocr.js', 'relocation.js', 'fixtures/synthetic-pdf.js',
  'internal/coverage.js', 'internal/text.js', 'internal/glyphs.js', 'internal/span.js',
]
const paths = new Map(files.map(file => [`/${file}`, new URL(`../${file}`, import.meta.url)]))
for (const path of ['/', '/demo', '/demo/']) paths.set(path, paths.get('/demo/index.html'))
const mime = {
  '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.txt': 'text/plain',
  '.js': 'text/javascript', '.mjs': 'text/javascript',
}

// Serve the optional peer only when both files are available, not all of node_modules.
try {
  const script = new URL(import.meta.resolve('pdfjs-dist/build/pdf.mjs'))
  const worker = new URL(import.meta.resolve('pdfjs-dist/build/pdf.worker.mjs'))
  if (existsSync(script) && existsSync(worker)) {
    paths.set('/pdf.mjs', script)
    paths.set('/pdf.worker.mjs', worker)
  }
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' && error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error
}
const available = paths.has('/pdf.mjs')

const port = Number(process.env.PORT ?? 4173)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT')
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; font-src 'self' blob: data:")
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
    res.writeHead(200, {'Content-Type': `${mime[extname(file.pathname)]}; charset=utf-8`}).end(bytes)
  } catch {
    res.writeHead(404).end('Not found')
  }
})
server.listen(port, '127.0.0.1', () => {
  console.log(`Open Source Anchor: http://127.0.0.1:${server.address().port}/`)
})
