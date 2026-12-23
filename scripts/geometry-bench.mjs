// Same extraction and public highlight path, varying only geometry strategy. Times exclude PDF parsing.
import {extractPdfBytes, highlight} from '../pdf.js'
import {syntheticPdf} from '../fixtures/synthetic-pdf.js'
const data = syntheticPdf({pages: [{lines: [{text: 'ilWM', x: 50, y: 130, size: 20}]}],
  widths: {i: 222, l: 222, W: 944, M: 833}})
const oracle = [50, 54.44, 58.88, 77.76, 94.42]
for (const glyphMetrics of [false, true]) {
  const ext = await extractPdfBytes(data, {glyphMetrics})
  const at = i => highlight(ext, {page: 1, start: i, end: i + 1}).boxes[0].pdf
  const maxError = Math.max(...[0, 1, 2, 3].flatMap(i => [Math.abs(at(i)[0] - oracle[i]), Math.abs(at(i)[2] - oracle[i + 1])]))
  for (let i = 0; i < 5000; i++) at(i % 4)
  const trials = []
  for (let j = 0; j < 7; j++) {
    const start = performance.now()
    for (let i = 0; i < 10000; i++) at(i % 4)
    trials.push(performance.now() - start)
  }
  console.log({glyphMetrics, maxErrorPt: +maxError.toFixed(4), medianMsPer10000: +trials.sort((a,b) => a-b)[3].toFixed(2)})
}
