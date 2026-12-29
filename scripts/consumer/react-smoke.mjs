import {strict as assert} from 'node:assert'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {anchor} from 'open-source-anchor'
import {HighlightOverlay, ReviewViewer} from 'open-source-anchor/react'
import {extractPdf} from 'open-source-anchor/pdf'

const extraction = await extractPdf({numPages: 2, getPage: async n => ({view: [0, 0, 100, 100],
  getTextContent: async () => ({items: n === 1 ? [{str: 'iW', width: 40, height: 10, advances: [1, 3],
    transform: [10, 0, 0, 10, 10, 30]}] : []})})})
const element = createElement(HighlightOverlay, {extraction, range: {page: 1, start: 1, end: 2}})
const markup = renderToStaticMarkup(element)
assert.match(markup, /left:20px/)
assert.match(markup, /width:30px/)
assert.match(markup, /aria-hidden="true"/)

const identity = {scope: 'demo', id: 'report', version: '2'}
const ref = anchor({...identity, version: '1', pages: ['iW']}, {page: 1, start: 0, end: 2})
const ssr = renderToStaticMarkup(createElement(ReviewViewer, {
  extraction, document: identity, quotes: [{id: 'q1', ref, label: 'Sample quote'}], className: 'custom',
}))
assert.match(ssr, /role="region"/)
assert.match(ssr, /aria-label="PDF quotation review"/)
assert.match(ssr, /osa-viewer-ssr/)
assert.match(ssr, /not fully read/)
assert.match(ssr, /Sample quote/)

const {review} = await import('./react-starter.mjs')
assert.match(renderToStaticMarkup(review), /Rain — needsChoice/)
