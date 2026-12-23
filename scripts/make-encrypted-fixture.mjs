// Plain synthetic page for scripts/make-encrypted-fixture.py, on stdout.
import {layoutPdf} from '../fixtures/layout-pdf.js'
process.stdout.write(layoutPdf({pages: [{runs: [
  {font: 'latin', x: 36, y: 240, size: 20, text: 'Harbor survey'},
  {font: 'latin', x: 36, y: 196, size: 14, text: 'The tide gauge read 2.4 m.'},
  {font: 'latin', x: 36, y: 168, size: 11, text: 'This synthetic page is encrypted.'},
]}]}))
