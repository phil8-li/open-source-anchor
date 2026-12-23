import {createElement} from 'react'
import {HighlightOverlay} from 'open-source-anchor/react'
import type {PdfExtraction} from 'open-source-anchor/pdf'

export function overlay(extraction: PdfExtraction) {
  return createElement(HighlightOverlay, {extraction, range: {page: 1, start: 0, end: 1}})
}
