// Parse static imports and re-exports without executing browser code.
import {readFileSync} from 'node:fs'
import {relative, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {SourceTextModule} from 'node:vm'

const root = resolve(import.meta.dirname, '..')
const files = new Set()
function visit(url) {
  const file = relative(root, fileURLToPath(url))
  if (file.startsWith('..' + sep)) throw new Error('Demo module outside the repository')
  if (files.has(file)) return
  files.add(file)
  const mod = new SourceTextModule(readFileSync(url, 'utf8'))
  for (const specifier of mod.dependencySpecifiers) {
    if (!specifier.startsWith('.')) throw new Error('Expected a relative demo import: ' + specifier)
    visit(new URL(specifier, url))
  }
}
for (const entry of process.argv.slice(2)) visit(new URL('../' + entry, import.meta.url))
console.log(JSON.stringify([...files].map(file => file.split(sep).join('/'))))
