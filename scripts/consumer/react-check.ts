import {createElement} from 'react'
import {HighlightOverlay, ReviewViewer} from 'open-source-anchor/react'
import type {Anchor} from 'open-source-anchor'
import type {PdfExtraction} from 'open-source-anchor/pdf'

export function overlay(extraction: PdfExtraction) {
  return createElement(HighlightOverlay, {extraction, range: {page: 1, start: 0, end: 1}})
}

export function viewer(extraction: PdfExtraction, ref: Anchor) {
  return createElement(ReviewViewer, {
    extraction,
    document: {scope: 'demo', id: 'report', version: '2'},
    quotes: [{id: 'q1', ref}],
    className: 'custom',
    theme: 'dark',
  })
}
