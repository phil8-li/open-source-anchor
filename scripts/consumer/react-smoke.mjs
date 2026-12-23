import {strict as assert} from 'node:assert'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {HighlightOverlay} from 'open-source-anchor/react'
import {extractPdf} from 'open-source-anchor/pdf'

const extraction = await extractPdf({numPages: 1, getPage: async () => ({view: [0, 0, 100, 100],
  getTextContent: async () => ({items: [{str: 'iW', width: 40, height: 10, advances: [1, 3],
    transform: [10, 0, 0, 10, 10, 30]}]})})})
const element = createElement(HighlightOverlay, {extraction, range: {page: 1, start: 1, end: 2}})
const markup = renderToStaticMarkup(element)
assert.match(markup, /left:20px/)
assert.match(markup, /width:30px/)
assert.match(markup, /aria-hidden="true"/)
