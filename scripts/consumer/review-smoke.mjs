// Runs in the clean consumer, twice: before and after pdfjs-dist is installed.
import {strict as assert} from 'node:assert'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createReview, describeReview, openPdf} from './node_modules/open-source-anchor/demo/review/host.js'
import {files, referenceFor} from './node_modules/open-source-anchor/demo/review/documents.js'
import {memoryStorage} from './node_modules/open-source-anchor/demo/review/storage.js'

const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs').catch(() => null)
const [file] = files
const opened = await openPdf({pdfjs, bytes: file.bytes()})
if (pdfjs) {
  assert.equal(opened.status, 'ready')
  const review = createReview(memoryStorage(), 'smoke')
  const {record} = await review.open({document: file.document, reference: referenceFor(file), extraction: opened.extraction})
  const saved = await review.confirm(record, describeReview(record).candidates[0])
  assert.equal(saved.status, 'saved')
  const {occurrence, document, nextAction} = describeReview(JSON.parse(JSON.stringify(saved.record)))
  assert.equal(occurrence.status, 'confirmed')
  assert.equal(document.coverage, 'partial')
  assert.deepEqual(nextAction, {kind: 'readPage', page: 2})
} else assert.deepEqual(opened, {status: 'recovery', problem: 'readerMissing', nextAction: 'installReader'})

const server = spawn(process.execPath, [fileURLToPath(new URL('./node_modules/open-source-anchor/demo/serve.mjs', import.meta.url))],
  {env: {...process.env, PORT: '0'}, stdio: ['ignore', 'pipe', 'inherit']})
try {
  const origin = await new Promise((done, fail) => {
    server.stdout.on('data', data => done(String(data).match(/http:\S+\//)[0]))
    server.on('exit', () => fail(Error('the demo server stopped')))
  })
  const statusOf = async path => (await fetch(origin + path)).status
  for (const path of ['', 'demo/review/', 'demo/review/app.js', 'fixtures/cjk-font.js', 'fixtures/OFL.txt']) assert.equal(await statusOf(path), 200, path)
  assert.equal(await statusOf('pdfjs/cmaps/UniGB-UCS2-H.bcmap'), pdfjs ? 200 : 404)
  for (const path of ['package.json', 'pdfjs/cmaps/../package.json']) assert.equal(await statusOf(path), 404, path)
} finally { server.kill() }
console.log(pdfjs ? 'one local decision, partial coverage, page 2 is next; server answers' : 'readerMissing; server answers')
