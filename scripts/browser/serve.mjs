// Checkout tooling: serve this checkout and the installed PDF.js on a loopback port for browser checks. Not packed.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {extname, join, normalize, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const types = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'}

export async function serveCheckout() {
  const server = createServer(async (req, res) => {
    const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://localhost').pathname)))
    if (!path.startsWith(root) || path.includes(`${sep}.git`)) return res.writeHead(404).end()
    try {
      const body = await readFile(path)
      res.writeHead(200, {'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'}).end(body)
    } catch { res.writeHead(404).end() }
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  return {url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise(done => server.close(done))}
}

/** Playwright is not a dependency: the caller names a folder that has it in node_modules. */
export async function loadPlaywright(folder) {
  const {createRequire} = await import('node:module')
  return createRequire(join(resolve(folder), 'package.json'))('playwright')
}
