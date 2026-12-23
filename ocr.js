// Local adapter only: the host supplies recognition, not a URL or an automatically corrected transcript.
import {codePointLength, fail, isText, keysWithin, ownFields} from './internal/text.js'
import {fingerprint, seal} from './internal/coverage.js'
import {pdfSource} from './pdf.js'

const validScore = n => Number.isFinite(n) && n >= 0 && n <= 1
const reject = () => fail('invalid OCR result')
const PAGE_KEYS = new Set(['page', 'text', 'confidence', 'ambiguities', 'spans'])
const SPAN_KEYS = new Set(['start', 'end', 'confidence', 'quad', 'dir'])

function transcribe(map, input, seen) {
  const result = ownFields(input)
  if (!result || !keysWithin(result, PAGE_KEYS)) reject()
  const {page, text, confidence, ambiguities, spans} = result
  if (!Number.isSafeInteger(page) || seen.has(page) || !isText(text) || !validScore(confidence) ||
    !Array.isArray(ambiguities) || !Array.isArray(spans)) reject()
  seen.add(page)
  const previous = map.pages[page - 1]
  if (!previous?.view || (previous.status !== 'needsExtraction' && !previous.ocr && !previous.incompleteText) || previous.reason === 'limit') reject()
  const flags = Array.from(ambiguities)
  if (!flags.every(isText)) reject()
  let last = 0
  const length = codePointLength(text)
  const geometry = []
  const readings = Array.from(spans, value => {
    const span = ownFields(value)
    if (!span || !keysWithin(span, SPAN_KEYS)) reject()
    const {start, end, confidence, dir = 'ltr', quad} = span
    if (![start, end].every(Number.isSafeInteger) || start < last || end <= start || end > length ||
      !validScore(confidence) || !['ltr', 'rtl', 'ttb'].includes(dir)) reject()
    last = end
    if (quad !== undefined) {
      if (!Array.isArray(quad) || quad.length !== 8 || !quad.every(n => Number.isFinite(n) && Math.abs(n) <= 3.403e38)) reject()
      geometry.push({start, end, dir, quad: [...quad]})
    }
    return {start, end, confidence}
  })
  const {reason, incompleteText, ...base} = previous
  map.pages[page - 1] = {...base, status: 'extracted', text, spans: geometry,
    ocr: {text, confidence, spans: readings, ambiguities: flags}}
}

function snapshot(extraction) {
  const map = structuredClone(extraction)
  pdfSource(map, {scope: 'local', id: 'input', version: 'ocr'})
  if (map.extractionId !== fingerprint(map)) reject()
  return map
}

export function applyOcrResults(extraction, results) {
  try {
    const map = snapshot(extraction)
    if (!Array.isArray(results) || results.length > map.pageCount) reject()
    const seen = new Set()
    for (const result of structuredClone(results)) transcribe(map, result, seen)
    map.needsExtraction = map.needsExtraction.filter(n => !seen.has(n))
    map.extractionId = fingerprint(map)
    return seal(map)
  } catch { reject() }
}

export function createOcrAdapter(recognize) {
  if (typeof recognize !== 'function') fail('invalid OCR adapter')
  return async extraction => {
    try {
      const map = snapshot(extraction)
      const results = []
      for (const page of map.needsExtraction) {
        const result = structuredClone(await recognize(page))
        if (result?.page !== page) reject()
        results.push(result)
      }
      return applyOcrResults(map, results)
    } catch { fail('OCR failed') }
  }
}
