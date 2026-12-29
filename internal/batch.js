// Batch-local snapshots and exact occurrence lists. Nothing is cached across calls.
import {DEFAULTS, OPTIONS} from '../relocation.js'
import {fingerprint, readDecision, readDecisionAnchor, seal} from './coverage.js'
import {contextAround, fail, isRecord, readAnchor, readOptions, readSource} from './text.js'

const isSaved = ref => isRecord(ref) && ('decisionId' in ref || 'coverage' in ref)
const from = ({version, page, start, end}) => ({version, page, start, end})

// Reject non-arrays and sparse arrays before inspecting elements or options, then snapshot each element before reading the next.
function readBatch(list, read) {
  if (!Array.isArray(list)) fail('invalid batch')
  const length = list.length
  if (!Number.isSafeInteger(length) || length < 0) fail('invalid batch')
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(list, i)) fail('invalid batch')
  }
  const copy = []
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(list, i)) fail('invalid batch')
    copy.push(read(list[i], i))
  }
  return copy
}

// Hash successive UTF-16 units. A hit only proposes a start; startsWith checks the entire quote.
function gram4(text, i) {
  const value = ((text.charCodeAt(i) * 251 + text.charCodeAt(i + 1)) * 251 + text.charCodeAt(i + 2)) * 251 + text.charCodeAt(i + 3)
  return Math.imul(value, 0x9e3779b1) >>> 16
}

function gram2(text, i) {
  return Math.imul(text.charCodeAt(i) * 251 + text.charCodeAt(i + 1), 0x9e3779b1) >>> 16
}

// Build a bitset-filtered bucket table choosing each needle's least shared gram.
function buildIndex(needles, width, hash) {
  const counts = new Uint32Array(65536)
  for (const {quote} of needles) {
    for (let i = 0; i <= quote.length - width; i++) counts[hash(quote, i)]++
  }
  const present = new Uint32Array(2048)
  const buckets = new Map()
  for (const needle of needles) {
    const {quote} = needle
    let key = hash(quote, 0)
    for (let i = 1; counts[key] > 1 && i <= quote.length - width; i++) {
      const next = hash(quote, i)
      if (counts[next] < counts[key]) {
        key = next
        needle.offset = i
      }
    }
    present[key >>> 5] |= 1 << (key & 31)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(needle)
  }
  return {present, buckets}
}

function index4(needles) {
  const {present, buckets} = buildIndex(needles, 4, gram4)
  return function scan(text, hit) {
    if (!buckets.size) return
    for (let i = 0; i <= text.length - 4; i++) {
      const key = gram4(text, i)
      const bit = 1 << (key & 31)
      if (!(present[key >>> 5] & bit)) continue
      const bucket = buckets.get(key)
      for (let k = bucket.length - 1; k >= 0; k--) {
        const needle = bucket[k]
        const start = i - needle.offset
        if (start >= 0 && text.startsWith(needle.quote, start) && hit(needle, start)) {
          bucket[k] = bucket[bucket.length - 1]
          bucket.pop()
        }
      }
      if (!bucket.length) {
        present[key >>> 5] &= ~bit
        buckets.delete(key)
        if (!buckets.size) break
      }
    }
  }
}

function index2(needles) {
  const {present, buckets} = buildIndex(needles, 2, gram2)
  return function scan(text, hit) {
    if (!buckets.size) return
    for (let i = 0; i <= text.length - 2; i++) {
      const key = gram2(text, i)
      const bit = 1 << (key & 31)
      if (!(present[key >>> 5] & bit)) continue
      const bucket = buckets.get(key)
      for (let k = bucket.length - 1; k >= 0; k--) {
        const needle = bucket[k]
        const start = i - needle.offset
        if (start >= 0 && text.startsWith(needle.quote, start) && hit(needle, start)) {
          bucket[k] = bucket[bucket.length - 1]
          bucket.pop()
        }
      }
      if (!bucket.length) {
        present[key >>> 5] &= ~bit
        buckets.delete(key)
        if (!buckets.size) break
      }
    }
  }
}

function index1(needles) {
  const present = new Uint32Array(2048)
  const table = new Map()
  for (const needle of needles) {
    const code = needle.quote.charCodeAt(0)
    present[code >>> 5] |= 1 << (code & 31)
    table.set(code, needle)
  }
  return function scan(text, hit) {
    if (!table.size) return
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      const bit = 1 << (code & 31)
      if (!(present[code >>> 5] & bit)) continue
      if (hit(table.get(code), i)) {
        present[code >>> 5] &= ~bit
        table.delete(code)
        if (!table.size) break
      }
    }
  }
}

// Different gram positions can interleave hits out of start order across quotes (never within a quote).
// Convert just the hits, in one forward walk, only on pages with surrogate pairs.
function convert(text, hits, bmp) {
  if (!hits.length || bmp) return
  hits.sort((a, b) => a.start - b.start)
  let unit = 0, point = 0
  for (const hit of hits) {
    while (unit < hit.start) {
      unit += text.codePointAt(unit) > 0xffff ? 2 : 1
      point++
    }
    hit.start = point
  }
}

function search(pages, patterns, isBmp) {
  const short = new Set(), len1 = [], len23 = [], long = []
  for (const needle of patterns.values()) {
    const n = needle.quote.length
    if (n >= 4) long.push(needle)
    else if (n >= 2) len23.push(needle)
    else len1.push(needle)
  }
  const scans = []
  if (long.length) scans.push(index4(long))
  if (len23.length > 16) scans.push(index2(len23))
  else for (const needle of len23) short.add(needle)
  if (len1.length > 16) scans.push(index1(len1))
  else for (const needle of len1) short.add(needle)

  let remaining = patterns.size
  for (let i = 0; remaining && i < pages.length; i++) {
    const text = pages[i]
    const hits = []
    function hit(needle, start) {
      const location = {page: i + 1, start}
      hits.push(location)
      needle.hits.push(location)
      if (needle.hits.length < needle.limit) return false
      remaining--
      return true
    }
    for (const scan of scans) scan(text, hit)
    for (const needle of short) {
      for (let at = text.indexOf(needle.quote); at >= 0; at = text.indexOf(needle.quote, at + 1)) {
        if (hit(needle, at)) {
          short.delete(needle)
          break
        }
      }
    }
    if (hits.length) convert(text, hits, isBmp(i + 1))
  }
}

// A quote can serve more than one purpose: a uniqueness check needs two hits, a listing needs one past its limit.
function plan(source) {
  const patterns = new Map()
  const pages = new Map()
  const bmpCache = new Map()
  function isBmp(page) {
    if (!bmpCache.has(page)) bmpCache.set(page, !/[\uD800-\uDBFF]/.test(source.pages[page - 1]))
    return bmpCache.get(page)
  }
  function chars(page) {
    if (!pages.has(page)) pages.set(page, Array.from(source.pages[page - 1]))
    return pages.get(page)
  }
  function need(quote, limit) {
    if (!patterns.has(quote)) patterns.set(quote, {quote, limit, hits: [], offset: 0})
    const needle = patterns.get(quote)
    needle.limit = Math.max(needle.limit, limit)
    return needle.hits
  }
  function verified(at) {
    if (at.version !== source.version || at.page > source.pages.length) return false
    if (isBmp(at.page)) return source.pages[at.page - 1].slice(at.start, at.end) === at.quote
    return chars(at.page).slice(at.start, at.end).join('') === at.quote
  }
  function context(page, start, end, max) {
    if (!isBmp(page)) return contextAround(chars(page), start, end, max)
    const text = source.pages[page - 1]
    const begin = Math.max(0, start - max)
    const finish = Math.min(text.length, end + max)
    return {
      prefix: text.slice(begin, start),
      suffix: text.slice(end, finish),
      prefixTruncated: begin > 0,
      suffixTruncated: finish < text.length,
    }
  }
  return {need, verified, context, run: () => search(source.pages, patterns, isBmp)}
}

function resolveOne({at, hits}, search) {
  if (!hits) return {status: search.verified(at) ? 'verified' : 'conflict'}
  if (hits.length !== 1) return {status: hits.length ? 'ambiguous' : 'missing'}
  const {page, start} = hits[0]
  return {status: 'candidate', candidate: {page, start, end: start + at.end - at.start}}
}

function plain(ref, source, search) {
  const at = readAnchor(ref, source)
  return {at, hits: at.version === source.version ? null : search.need(at.quote, 2)}
}

export function resolveBatch(refs, doc) {
  const source = readSource(doc)
  const search = plan(source)
  const items = readBatch(refs, ref => plain(ref, source, search))
  search.run()
  return items.map(item => resolveOne(item, search))
}

function reviewOne({at, hits, list}, {scope, id, version}, search, limits) {
  const {maxCandidates, includeContext, maxContextChars} = limits
  const review = {status: 'missing', scope, id, version, from: from(at), candidates: [], truncated: false}
  if (!list) {
    review.status = search.verified(at) ? 'verified' : 'conflict'
    return review
  }
  review.truncated = hits.length > maxCandidates
  if (hits.length) review.status = hits.length > 1 ? 'ambiguous' : 'candidate'
  for (const {page, start} of hits.slice(0, maxCandidates)) {
    const end = start + (at.end - at.start)
    const candidate = {scope, id, version, page, start, end, from: from(at)}
    if (includeContext) Object.assign(candidate, search.context(page, start, end, maxContextChars))
    review.candidates.push(candidate)
  }
  return review
}

export function relocateBatch(refs, doc, options) {
  return reviews(refs, {source: readSource(doc)}, options)
}

export function reviews(refs, input, options, pdf) {
  const {source} = input
  const search = plan(source)
  const readLimits = () => readOptions(options, pdf?.rules ?? OPTIONS, pdf?.defaults ?? DEFAULTS)
  let limits
  const items = readBatch(refs, ref => {
    const saved = pdf && isSaved(ref) ? readDecisionAnchor(ref) : null
    const at = readAnchor(saved ?? ref, source)
    limits ??= readLimits() // The first anchor is checked before options, just as in a single call.
    const list = at.version !== source.version || limits.includeSameRevision
    // Only a saved, same-revision check can reopen instead of throwing for a stale fingerprint.
    if (input.inconsistent && (!saved || list)) fail('invalid extraction')
    const hits = list ? search.need(at.quote, limits.maxCandidates + 1) : pdf ? search.need(at.quote, 2) : null
    return {saved, at, hits, list}
  })
  if (!items.length) {
    readLimits()
    if (input.inconsistent) fail('invalid extraction')
  }
  search.run()
  return items.map(item => {
    const review = reviewOne(item, source, search, limits)
    if (!pdf) return review
    const multiple = review.status === 'ambiguous' || (review.status === 'verified' && item.hits.length > 1)
    return pdf.finishReview(input, item.at, item.saved, limits.includeSameRevision, review, multiple)
  })
}

// Stored anchors and decisions reopen on bad input. Plain anchors instead propagate extraction errors,
// and resolvePdf never depends on the declared fingerprint for those anchors.
export function pdfChecks(refs, extraction, identity, pdf, decisions) {
  let input, error, declaredId, declaredIdError = false
  try {
    const map = pdf.readExtraction(extraction)
    input = {map, source: pdf.sourceOf(map.pages, identity)}
  } catch (cause) { error = cause }
  if (input) {
    try { declaredId = extraction.extractionId } catch { declaredIdError = true }
  }
  const search = input && plan(input.source)
  let hasSaved = false
  const items = readBatch(refs, ref => {
    if (!decisions && !isSaved(ref)) {
      if (!input) throw error
      return plain(ref, input.source, search)
    }
    if (!input) return null
    try {
      const saved = decisions ? readDecision(ref).anchor : readDecisionAnchor(ref)
      hasSaved = true
      const sameDoc = saved.scope === input.source.scope && saved.id === input.source.id
      return {saved, hits: !declaredIdError && sameDoc ? search.need(saved.quote, 2) : null}
    } catch { return null }
  })
  if (!items.length && !input) throw error
  if (hasSaved && !declaredIdError) {
    input.extractionId = fingerprint(input.map)
    input.inconsistent = input.extractionId !== declaredId
  }
  search?.run()
  let gaps
  return items.map(item => {
    if (!item || (item.saved && declaredIdError)) return pdf.reopen('staleCandidate')
    if (item.saved) return pdf.finishVerification(item.saved, input, Boolean(item.hits && item.hits.length > 1), search.verified(item.saved))
    gaps ??= input.map.pages.filter(p => p.status !== 'extracted' || pdf.uncertain(p)).map(p => p.page)
    return seal(pdf.resolveWithGaps(item.at, input.source, resolveOne(item, search), gaps))
  })
}
