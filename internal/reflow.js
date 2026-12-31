// Find a quotation again after its lines, hyphens, ligatures or pages moved. Not a public entry point: index.js and pdf.js
// export thin functions. The rules are fixed. Nothing here measures similarity, and every result is a suggestion for a person.
//
// How it works. White space, hyphens (- U+2010 U+00AD) and the borders between pages are "gaps"; everything else is text.
// Text must be equal, character by character. Each pair of gaps must have a common reading (see readings()). At a page
// border the search may also leave out running headers, footers and footnotes, and it always reports what it left out.
// No step leads into, out of or over a page that was not completely read.
import {digest, seal} from './coverage.js'
import {anchorSpan} from './span.js'
import {
  codePointLength, contextAround, denseCopy, fail, findOccurrences, intWithin, isObject, isRecord, isSafeInteger, isText, isWellFormedString, keysWithin, ownFields,
  readAnchor, readOptions, readSource, sliceCodePoints,
} from './text.js'

const TRANSFORMS = Object.freeze(['line-break', 'whitespace', 'hyphen-join', 'ligature', 'page-break', 'skipped-header-footer', 'skipped-footnote', 'inferred-space'])
const [LINE, SPACE, HYPHEN, LIGATURE, PAGE, MATTER, NOTE, MADE] = TRANSFORMS.map((_, i) => 1 << i)
const AGREEMENT = Object.freeze(['both', 'prefix', 'suffix', 'none', 'not-checked'])
const LIGATURES = new Map(['ff', 'fi', 'fl', 'ffi', 'ffl', 'st', 'st'].map((letters, i) => [0xfb00 + i, letters]))
// The Hebrew alef-lamed and the Arabic presentation forms: lam-alef and other ligatures, and letters in their joined form. A
// form with a space inside (a whole phrase, or a mark by itself) stays one character: its words would have no place of their own.
for (const [from, to] of [[0xfb4f, 0xfdff], [0xfe70, 0xfefc]]) {
  for (let code = from; code <= to; code++) {
    const form = String.fromCharCode(code), letters = form.normalize('NFKC')
    if (letters !== form && !/\s/.test(letters)) LIGATURES.set(code, letters)
  }
}

// Bounds, so that repetitive text cannot make one call run for minutes. Reaching one sets `truncated`.
const MAX_STEPS = 5_000_000
const MAX_MATCHES = 100_000
/** Lines at a page edge that can be running matter, and lines that can belong to footnotes. */
const EDGE_LINES = 4
const NOTE_LINES = 24
const MAX_RUNNING_LINE = 200
/** Characters of text (gaps not counted) that must agree on one side of the quotation. */
const CONTEXT = 16

const BREAK = /[\n\v\f\r\u2028\u2029]/
const isBreak = text => BREAK.test(text)
const isHyphen = c => c === '-' || c === '\u2010'
const isGap = code => code < 128 ? code === 32 || code === 45 || (code > 8 && code < 14)
  : code === 0xad || code === 0x2010 || /\s/.test(String.fromCodePoint(code))
const is = (pattern, code) => code !== undefined && pattern.test(String.fromCodePoint(code))

/**
 * The text characters of a page. For character k: `code` is the code point, `at` its code point offset, `pos` its UTF-16
 * offset and `ligature` the ligature it came from, or 0. All letters of one ligature share `at` and `pos`.
 */
function read(text) {
  const code = [], at = [], pos = [], ligature = []
  let offset = 0
  for (let i = 0; i < text.length; offset++) {
    const c = text.codePointAt(i)
    const letters = LIGATURES.get(c)
    if (letters) {
      for (const letter of letters) code.push(letter.charCodeAt(0)), at.push(offset), pos.push(i), ligature.push(c)
    } else if (!isGap(c)) code.push(c), at.push(offset), pos.push(i), ligature.push(0)
    i += c > 0xffff ? 2 : 1
  }
  return {text, length: offset, code, at, pos, ligature, joins: [], firstExit: Infinity, bodyStart: 0, bodyEnd: code.length - 1}
}
const after = (part, k) => part.pos[k] + (part.code[k] > 0xffff ? 2 : 1)
/** The gap between characters k and k + 1. */
const gapAfter = (part, k) => part.at[k + 1] === part.at[k] ? '' : part.text.slice(after(part, k), part.pos[k + 1] ?? part.text.length)
/** The gap as compareGaps() reads it. `bare` is the gap without the spaces that the page does not paint, when it has any. */
function gapOf(part, k) {
  const text = gapAfter(part, k)
  if (!part.made?.size || !text) return {text}
  const first = part.at[k] + 1
  const chars = Array.from(text)
  const bare = chars.filter((_, i) => !part.made.has(first + i))
  return bare.length < chars.length ? {text, bare: bare.join('')} : {text}
}
const gapBefore = (part, k) => part.text.slice(k ? after(part, k - 1) : 0, part.pos[k])

// ---- Lines at the edges of a page ----

/** Lines that contain text: UTF-16 range, first and last character index. */
function linesOf(part) {
  const lines = []
  let k = 0
  for (const {0: line, index} of part.text.matchAll(/[^\n\v\f\r\u2028\u2029]+/g)) {
    const first = k
    while (k < part.code.length && part.pos[k] < index + line.length) k++
    if (k > first) lines.push({from: index, first, last: k - 1, text: line.trim().replace(/\s+/g, ' ')})
  }
  return lines
}

const ROMAN = '(?=[ivxlc])c{0,3}(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})'
const PAGE_NUMBERS = [
  /^[-–—|· ]*(?:(?:page|pg\.?|p\.) ?)?\d{1,4}(?: ?(?:of|\/) ?\d{1,4})?[-–—|· ]*$/i,
  new RegExp(`^[-–—|· ]*(?:[Pp]age )?${ROMAN}[-–—|· ]*$`),
  /^第? ?\d{1,4} ?[页頁](?: ?[,，/]? ?共 ?\d{1,4} ?[页頁])?$/,
]
const isPageNumber = text => PAGE_NUMBERS.some(pattern => pattern.test(text))

/** The line itself, and the line with one number replaced by `mark(number)`: for example its distance to the page number. */
function forms(text, mark) {
  if (text.length > MAX_RUNNING_LINE) return []
  const numbers = [...text.matchAll(/\d+/g)].slice(0, 6)
  return [text, ...numbers.map(({0: n, index}) => `${text.slice(0, index)}\0${mark(Number(n))}\0${text.slice(index + n.length)}`)]
}
const edges = lines => [['top', lines.slice(0, EDGE_LINES)], ['end', lines.slice(-EDGE_LINES)]]

/**
 * Which lines repeat at the same edge of two or more pages, with the same numbers or with one number that follows the page
 * number. `anyNumber` has the lines found, to recognize the running matter of another revision.
 */
function runningMatter(parts) {
  const pages = new Map()
  const each = visit => {
    for (const part of parts) {
      if (part.closed) continue
      for (const [edge, lines] of edges(part.lines)) for (const {text} of lines) visit(edge, text, forms(text, n => n - part.page).map(form => edge + form), part)
    }
  }
  each((edge, text, keys, part) => {
    for (const key of keys) {
      const seen = pages.get(key)
      if (!seen) pages.set(key, {last: part, count: 1})
      else if (seen.last !== part) seen.last = part, seen.count++
    }
  })
  const repeats = keys => keys.some(key => pages.get(key)?.count > 1)
  const anyNumber = new Set()
  each((edge, text, keys) => { if (repeats(keys)) for (const form of forms(text, () => '')) anyNumber.add(form) })
  return {anyNumber, repeats: (edge, text, page) => repeats(forms(text, n => n - page).map(form => edge + form))}
}

/** A line that starts a footnote. A plain number counts only when the text above refers to it, as in `lookout1`. */
function startsNote(part, {text, from}) {
  if (/^(?:\[\d{1,3}\]|[*†‡§¶]{1,3}|[¹²³⁰⁴-⁹]{1,3}) ?\S/u.test(text)) return true
  const [, n] = text.match(/^(\d{1,3})[.)]? \S/) ?? []
  return n !== undefined && new RegExp(`[\\p{L}.,;:!?)\\]”’"']${n}(?!\\d)`, 'u').test(part.text.slice(0, from))
}

/** Where text can leave `part` at its end: {k, to, skipped}. The first way leaves nothing out. */
function exitsOf(part, isRunning) {
  const {lines, page} = part
  const exits = [{k: part.code.length - 1, to: part.text.length, skipped: []}]
  const range = (kind, a, b) => {
    const lead = part.text.slice(lines[a].from, part.pos[lines[a].first]).trimStart()
    const start = part.at[lines[a].first] - lead.length
    const tail = gapAfter(part, lines[b].last).match(/^[^\n\v\f\r\u2028\u2029]*/)[0].trimEnd()
    return {kind, page, start: part.base + start, end: part.base + part.at[lines[b].last] + 1 + tail.length}
  }
  const cut = (i, skipped) => exits.push({k: lines[i - 1].last, to: lines[i].from, skipped})
  let footer = lines.length
  while (footer > 1 && lines.length - footer < EDGE_LINES && isRunning('end', lines[footer - 1].text, page)) {
    footer--
    cut(footer, [range('header-footer', footer, lines.length - 1)])
  }
  const matter = footer < lines.length ? [range('header-footer', footer, lines.length - 1)] : []
  for (let i = footer - 1; i > 0 && i >= footer - NOTE_LINES; i--) {
    if (startsNote(part, lines[i])) {
      const start = i > 1 && /^[_─—–=]{3,}$/.test(lines[i - 1].text) ? i - 1 : i
      cut(start, [range('footnote', start, footer - 1), ...matter])
    }
  }
  return {exits, range}
}

/** Where text can enter `part` at its start: {k, from, skipped}. */
function entriesOf(part, isRunning, range) {
  const {lines, page} = part
  const entries = [{k: 0, from: 0, skipped: []}]
  for (let i = 0; i < lines.length - 1 && i < EDGE_LINES && isRunning('top', lines[i].text, page); i++) {
    entries.push({k: lines[i + 1].first, from: lines[i + 1].from, skipped: [range('header-footer', 0, i)]})
  }
  return entries
}

/** Connect each part to the next one, unless one of them is closed. */
function connect(parts, side, isRunning) {
  const plain = part => ({exits: [{k: part.code.length - 1, to: part.text.length, skipped: []}], entries: [{k: 0, from: 0, skipped: []}]})
  const ways = parts.map(part => {
    if (part.closed) return null
    const {exits, range} = exitsOf(part, isRunning)
    const entries = entriesOf(part, isRunning, range)
    part.bodyEnd = Math.min(...exits.map(exit => exit.k))
    part.bodyStart = entries.at(-1).k
    if (part.bodyStart > part.bodyEnd) part.bodyStart = 0, part.bodyEnd = part.code.length - 1
    return {exits, entries}
  })
  for (const [i, part] of parts.entries()) {
    const next = parts[i + 1]
    if (!next || part.closed || next.closed) continue
    const page = next.page !== part.page
    const {exits} = page ? ways[i] : plain(part)
    const {entries} = page && next.base === 0 ? ways[i + 1] : plain(next)
    for (const exit of exits) for (const entry of entries) {
      const tail = part.text.slice(after(part, exit.k), exit.to)
      const head = next.text.slice(entry.from, next.pos[entry.k])
      const skipped = [...exit.skipped, ...entry.skipped].map(skip => ({side, ...skip}))
      part.joins.push({from: exit.k, k: entry.k, tail, head, page, skipped,
        // Without a skip the segments meet at the page border, so together they are one continuous range.
        end: skipped.length ? part.at[exit.k] + 1 + tail.trimEnd().length : part.length,
        start: skipped.length ? next.at[entry.k] - head.trimStart().length : 0})
    }
    part.firstExit = Math.min(...exits.map(exit => exit.k))
  }
  return parts
}

/** The pages of a revision. A blank page is as closed as a page that was not read: nothing shows that it is really empty. */
function pageParts(pages, unread, side = 'revision', made) {
  const parts = pages.map((text, i) => {
    const part = Object.assign(read(text), {page: i + 1, base: 0, made: made?.[i]})
    part.closed = unread.has(i + 1) || !part.code.length
    part.lines = part.closed ? [] : linesOf(part)
    return part
  })
  const matter = runningMatter(parts)
  connect(parts, side, (edge, text, page) => isPageNumber(text) || matter.repeats(edge, text, page))
  return Object.assign(parts, {anyNumber: matter.anyNumber})
}

/** The segments of a quotation. Its running matter is recognized from itself and from the reviewed revision only. */
function quoteParts(segments, anyNumber) {
  const parts = segments.map(({page, start, quote}) => {
    const part = Object.assign(read(quote), {page, base: start})
    part.closed = !part.code.length
    part.lines = part.closed ? [] : linesOf(part)
    return part
  })
  const matter = runningMatter(parts)
  return connect(parts, 'origin', (edge, text, page) => isPageNumber(text) || matter.repeats(edge, text, page) ||
    forms(text, () => '').some(form => anyNumber.has(form)))
}

// ---- Gaps ----

/**
 * What a gap can stand for. White space is one space; at a line or page break it can also be nothing. A hyphen stays,
 * except at the end of a line between two letters. U+00AD is never visible inside a line.
 * `join` is false when removing a break would run two numbers together.
 */
function readings(gap, join, letters) {
  if (/^[ \t]*\u00ad[ \t]*[\n\v\f\r\u2028\u2029][ \t]*$/.test(gap)) return ['']
  const tokens = gap.replaceAll('\u00ad', '').match(/\s+|[-\u2010]/g) ?? []
  if (tokens.length > 6) return [tokens.map(token => isHyphen(token) ? token : ' ').join('')]
  let out = ['']
  for (const [i, token] of tokens.entries()) {
    const ways = isHyphen(token) ? (isBreak(tokens[i + 1] ?? '') ? ['-', '\u2010'] : [token])
      : isBreak(token) && (join || (i > 0 && isHyphen(tokens[i - 1]))) ? ['', ' '] : [' ']
    out = out.flatMap(start => ways.map(way => start + way))
  }
  if (letters && tokens.length === 2 && isHyphen(tokens[0]) && isBreak(tokens[1])) out.push('')
  return out
}

const spaces = gap => gap.replace(/[-\u2010\u00ad]/g, '')
const lineBreaks = gap => gap.replace(/[^\n\v\f\r\u2028\u2029]/g, '')
const hyphens = gap => gap.replace(/\s/g, '')

/** The transforms between two gaps that have a common reading. A gap is {text, join}, with `join` at a page border. */
function changesBetween(a, b) {
  let mask = hyphens(a.text) === hyphens(b.text) ? 0 : HYPHEN
  if (Boolean(a.join?.page) !== Boolean(b.join?.page)) return mask | PAGE
  if (mask && (!spaces(a.text) || !spaces(b.text))) return mask
  if (lineBreaks(a.text) !== lineBreaks(b.text)) mask |= LINE
  else if (spaces(a.text) !== spaces(b.text)) mask |= SPACE
  return mask || (a.text === b.text && !a.join === !b.join ? 0 : LINE)
}

/** Would these characters be one number without the gap between them? */
const inNumber = (before2, before, next) => is(/\p{Nd}/u, next) && (is(/\p{Nd}/u, before) || (is(/[.,]/, before) && is(/\p{Nd}/u, before2)))

/** The transforms between two gaps, or -1 when they cannot be the same text. */
function compareGaps(a, b, before2, before, next) {
  if (a.text === b.text && !a.join && !b.join) return 0
  const join = !inNumber(before2, before, next)
  const letters = is(/[\p{L}\p{M}]/u, before) && is(/\p{L}/u, next)
  const read = gap => readings(gap.join ? `${gap.join.tail}\f${gap.join.head}` : gap.text, join, letters)
  const other = read(b)
  if (read(a).some(reading => other.includes(reading))) return changesBetween(a, b)
  // Only when the caller asked for it: a space that PDF.js made from a gap can also be nothing. A painted space never is, and
  // two numbers are never run together, because a gap is also how the columns of a table are kept apart.
  if (b.bare === undefined || !join) return -1
  const change = compareGaps(a, {text: b.bare}, before2, before, next)
  return change < 0 ? -1 : change | MADE
}

/**
 * White space and hyphens at an outer edge of the quotation. Returns how much of the gap in the page belongs to the match.
 * White space at the edge may be missing in the page only at a break or page border; a hyphen may not.
 */
function edge(want, have, lead, atEdge) {
  if (!want) return {length: 0, mask: 0}
  if (lead ? have.endsWith(want) : have.startsWith(want)) return {length: want.length, mask: 0}
  const inner = {text: lead ? want.trimStart() : want.trimEnd()}
  for (let length = 0; length <= have.length && length <= 100; length++) {
    const text = lead ? have.slice(have.length - length) : have.slice(0, length)
    if (text !== (lead ? text.trimStart() : text.trimEnd())) continue
    if (!text && want !== inner.text && !atEdge && !/\s/.test(have)) continue
    if (compareGaps(inner, {text}) >= 0) return {length, mask: changesBetween({text: want}, {text})}
  }
  return null
}

// ---- Search ----

const bits = mask => TRANSFORMS.filter((_, i) => mask & 1 << i)
const cost = match => bits(match.mask).length * 1000 + match.skipped.length

/** Every match in page then offset order, each place once. `onlyPage` limits where a match may start. */
function search(quote, doc, onlyPage) {
  const matches = []
  let steps = 0
  let limited = false
  if (quote.some(part => part.closed)) return {matches, limited}
  const last = quote.length - 1
  const lead = gapBefore(quote[0], 0)
  const trail = gapAfter(quote[last], quote[last].code.length - 1)

  /** The ways on from character k: the next one on the page, and each join that leaves from here. */
  const waysOn = (parts, p, k) => {
    const part = parts[p]
    const ways = k + 1 < part.code.length ? [{p, k: k + 1, gap: gapOf(part, k)}] : []
    for (const join of part.joins) if (join.from === k) ways.push({p: p + 1, k: join.k, gap: {text: join.tail + join.head, join}})
    return ways
  }
  /** Follow one start to the end. `state` is {mask, skipped, segments, start}: finished segments, and where this one starts. */
  function follow(qp, qk, dp, dk, state, results) {
    let {mask} = state
    for (;;) {
      const q = quote[qp], d = doc[dp]
      if (q.code[qk] !== d.code[dk]) return
      if (++steps > MAX_STEPS) { limited = true; return }
      if (q.ligature[qk] !== d.ligature[dk]) mask |= LIGATURE
      if (qp === last && qk === q.code.length - 1) {
        if (d.ligature[dk] && d.at[dk + 1] === d.at[dk]) return // never half a ligature
        const end = edge(trail, gapAfter(d, dk), false, dk === d.code.length - 1)
        if (end) results.push({mask: mask | end.mask, skipped: state.skipped,
          segments: [...state.segments, {page: d.page, start: state.start, end: d.at[dk] + 1 + end.length}]})
        return
      }
      if (qk < q.firstExit && dk < d.firstExit) { // the usual case: one way on, on both sides
        const next = d.code[dk + 1]
        if (next === undefined || q.code[qk + 1] !== next) return
        const change = compareGaps({text: gapAfter(q, qk)}, gapOf(d, dk), d.code[dk - 1], d.code[dk], next)
        if (change < 0) return
        mask |= change
        qk++
        dk++
        continue
      }
      for (const a of waysOn(quote, qp, qk)) for (const b of waysOn(doc, dp, dk)) {
        const next = doc[b.p].code[b.k]
        if (quote[a.p].code[a.k] !== next) continue
        const change = compareGaps(a.gap, b.gap, d.code[dk - 1], d.code[dk], next)
        if (change < 0) continue
        const skipped = [...(a.gap.join?.skipped ?? []), ...(b.gap.join?.skipped ?? [])]
        const {join} = b.gap
        follow(a.p, a.k, b.p, b.k, {
          mask: skipped.reduce((sum, {kind}) => sum | (kind === 'footnote' ? NOTE : MATTER), mask | change),
          skipped: [...state.skipped, ...skipped],
          segments: join ? [...state.segments, {page: d.page, start: state.start, end: join.end}] : state.segments,
          start: join ? join.start : state.start,
        }, results)
      }
      return
    }
  }

  const first = quote[0].code[0]
  const second = quote[0].code.length > 1 && quote[0].firstExit > 0 ? quote[0].code[1] : undefined
  for (const [p, part] of doc.entries()) {
    if (onlyPage !== undefined && part.page !== onlyPage) continue
    for (let k = 0; k < part.code.length; k++) {
      if (part.code[k] !== first || (part.ligature[k] && k && part.at[k - 1] === part.at[k])) continue
      if (second !== undefined && k < part.firstExit && part.code[k + 1] !== second) continue
      const start = edge(lead, gapBefore(part, k), true, k === 0)
      if (!start) continue
      const results = []
      follow(0, 0, p, k, {mask: start.mask, skipped: [], segments: [], start: part.at[k] - start.length}, results)
      // Different ways can end at the same place. Keep the one with the least to explain.
      const places = new Map()
      for (const match of results) {
        const key = placeOf(match.segments)
        if (!places.has(key) || cost(match) < cost(places.get(key))) places.set(key, match)
      }
      for (const [key, match] of places) matches.push({...match, key, p, k})
      if (matches.length >= MAX_MATCHES) limited = true
      if (limited) return {matches, limited}
    }
  }
  return {matches, limited}
}
const placeOf = segments => JSON.stringify(segments.map(({page, start, end}) => [page, start, end]))

/** The text characters next to a place, nearest first. With `body`, running matter and footnotes at page borders are left out. */
function near(parts, p, k, step, body) {
  const out = []
  let inBody = body && (k - step) >= parts[p].bodyStart && (k - step) <= parts[p].bodyEnd
  for (;;) {
    const part = parts[p]
    const [low, high] = inBody ? [part.bodyStart, part.bodyEnd] : [0, part.code.length - 1]
    for (; k >= low && k <= high && out.length < CONTEXT; k += step) out.push(part.code[k])
    const from = step > 0 ? p : p - 1
    if (out.length === CONTEXT || !parts[from]?.joins.length) return String.fromCodePoint(...out)
    p += step
    const next = parts[p]
    inBody = body
    k = step > 0 ? (body ? next.bodyStart : 0) : body ? next.bodyEnd : next.code.length - 1
  }
}
const around = (parts, p, k, step) => [near(parts, p, k, step, false), near(parts, p, k, step, true)]

/** Character index at a code point offset, or of the first character after it. */
function indexAt(part, offset) {
  const k = part.at.findIndex(at => at >= offset)
  return k < 0 ? part.code.length : k
}

/** The text to look for before and after a match, from the old revision or from a hint. */
function wantedContext(at, origin, hint) {
  if (origin) {
    const {source, unread} = origin
    const [first, final] = [at.segments[0], at.segments.at(-1)]
    for (const {page, start, end, quote} of at.segments) {
      const text = source.pages[page - 1]
      if (text === undefined || sliceCodePoints(text, start, end) !== quote) fail('origin mismatch')
    }
    const parts = pageParts(source.pages, unread, 'origin')
    return {prefix: around(parts, first.page - 1, indexAt(parts[first.page - 1], first.start) - 1, -1).filter(Boolean),
      suffix: around(parts, final.page - 1, indexAt(parts[final.page - 1], final.end), 1).filter(Boolean)}
  }
  const nearest = (text, reverse) => {
    const {code} = read(text ?? '')
    return code.length ? [String.fromCodePoint(...(reverse ? code.reverse() : code).slice(0, CONTEXT))] : []
  }
  return {prefix: nearest(hint?.prefix, true), suffix: nearest(hint?.suffix, false)}
}

function agreement(match, doc, want) {
  if (!want.prefix.length && !want.suffix.length) return 'not-checked'
  const final = match.segments.at(-1)
  const agrees = (list, have) => list.some(text => have.some(other => other.startsWith(text)))
  const prefix = want.prefix.length > 0 && agrees(want.prefix, around(doc, match.p, match.k - 1, -1))
  const suffix = want.suffix.length > 0 && agrees(want.suffix, around(doc, final.page - 1, indexAt(doc[final.page - 1], final.end), 1))
  return prefix && suffix ? 'both' : prefix ? 'prefix' : suffix ? 'suffix' : 'none'
}
const RANK = {both: 0, prefix: 1, suffix: 1, none: 2, 'not-checked': 0}

// ---- Reading input ----

/** An anchor, a span or an earlier confirmation as {version, segments}. Segments may touch, but never overlap or skip a page. */
export function readReflowRef(ref, source) {
  if (!isRecord(ref)) fail('invalid anchor')
  const {scope, id, version, segments: list} = ref
  if (scope !== source.scope || id !== source.id) fail('wrong document')
  if (list === undefined) {
    const {page, start, end, quote} = ref
    return {version, segments: [readAnchor({scope, id, version, page, start, end, quote}, source)]}
  }
  if (!isText(version) || !Array.isArray(list)) fail('invalid span')
  const segments = denseCopy(list, undefined, value => readAnchor(value, source)) ?? fail('invalid anchor')
  if (!segments.length || segments.some((segment, i) => {
    const previous = segments[i - 1]
    return segment.version !== version || (i > 0 && segment.page !== previous.page + 1 && (segment.page !== previous.page || segment.start < previous.end))
  })) fail('invalid span')
  return {version, segments}
}

/** Copy plain data once: own fields of plain objects, dense arrays and defined simple values. */
export function snapshot(value, depth = 6) {
  if (value === undefined) fail('invalid confirmation')
  if (!isObject(value)) return value
  if (!depth) fail('invalid confirmation')
  if (Array.isArray(value)) return denseCopy(value, undefined, item => snapshot(item, depth - 1)) ?? fail('invalid confirmation')
  const fields = ownFields(value) ?? fail('invalid confirmation')
  for (const key of Object.keys(fields)) fields[key] = snapshot(fields[key], depth - 1)
  return fields
}

/** JSON with sorted keys, so a store that changes their order does not change an ID or a comparison. */
export const stable = value => JSON.stringify(value, (_, v) => isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v)
export const reflowId = fields => digest(`reflow-v1:${stable(fields)}`)

const RANGE_KEYS = ['page', 'start', 'end']
const CONTEXT_KEYS = ['prefix', 'suffix', 'prefixTruncated', 'suffixTruncated']
const CHOICE_KEYS = ['scope', 'id', 'version', 'from', 'segments', 'transforms', 'skipped', 'contextAgreement']
const exactly = (fields, keys) => isRecord(fields) && Object.keys(fields).length === keys.length && keys.every(key => Object.hasOwn(fields, key))
const listOf = (list, check) => Array.isArray(list) && list.every(check)
const isRange = value => RANGE_KEYS.every(key => isSafeInteger(value[key]))
const isSegment = value => exactly(value, [...RANGE_KEYS, 'quote']) && isRange(value) && isWellFormedString(value.quote)
const isSkip = value => exactly(value, ['side', 'kind', ...RANGE_KEYS]) && isRange(value) &&
  (value.side === 'origin' || value.side === 'revision') && (value.kind === 'header-footer' || value.kind === 'footnote')

export function readReflowChoice(value) {
  const choice = snapshot(value)
  const hasContext = isRecord(choice) && CONTEXT_KEYS.some(key => Object.hasOwn(choice, key))
  if (!exactly(choice, hasContext ? [...CHOICE_KEYS, ...CONTEXT_KEYS] : CHOICE_KEYS) || ![choice.scope, choice.id, choice.version].every(isText) ||
    !exactly(choice.from, ['version', 'segments']) || !isText(choice.from.version) || !listOf(choice.from.segments, isSegment) ||
    !listOf(choice.segments, isSegment) || !choice.segments.length || !listOf(choice.transforms, name => TRANSFORMS.includes(name)) ||
    !listOf(choice.skipped, isSkip) || !AGREEMENT.includes(choice.contextAgreement) ||
    (hasContext && (!isWellFormedString(choice.prefix) || !isWellFormedString(choice.suffix) ||
      typeof choice.prefixTruncated !== 'boolean' || typeof choice.suffixTruncated !== 'boolean'))) fail('invalid confirmation')
  return {...choice, hasContext}
}

const isList = value => Array.isArray(value)
export const REFLOW_RULES = Object.freeze({
  includeContext: value => typeof value === 'boolean',
  maxContextChars: intWithin(0, 1000),
  maxCandidates: intWithin(1, 1000),
  contextHint: isObject,
})
export const REFLOW_DEFAULTS = Object.freeze({includeContext: false, maxContextChars: 32, maxCandidates: 10})
const CORE_RULES = Object.freeze({...REFLOW_RULES, unreadPages: isList, origin: () => true})
const CONFIRM_RULES = Object.freeze({unreadPages: isList})

function readUnread(list, source) {
  const pages = denseCopy(list ?? []) ?? fail('invalid options')
  if (!pages.every(intWithin(1, source.pages.length))) fail('invalid options')
  return new Set(pages)
}

export function readHint(value) {
  if (value === undefined) return undefined
  const hint = ownFields(value)
  if (!hint || !keysWithin(hint, new Set(['prefix', 'suffix'])) ||
    ![hint.prefix, hint.suffix].every(text => text === undefined || isWellFormedString(text))) fail('invalid options')
  return hint
}

// ---- Results. These take validated snapshots only. ----

const originOf = at => ({version: at.version, segments: at.segments.map(({page, start, end, quote}) => ({page, start, end, quote}))})
const withQuotes = (segments, source) => segments.map(({page, start, end}) =>
  ({page, start, end, quote: sliceCodePoints(source.pages[page - 1], start, end)}))
function contextOf(segments, source, max) {
  const [first, final] = [segments[0], segments.at(-1)]
  const {prefix, prefixTruncated} = contextAround(Array.from(source.pages[first.page - 1]), first.start, first.end, max)
  const {suffix, suffixTruncated} = contextAround(Array.from(source.pages[final.page - 1]), final.start, final.end, max)
  return {prefix, suffix, prefixTruncated, suffixTruncated}
}

/** `origin` is {source, unread} or undefined. Returns the review and whether the text matches in more than one place. */
export function listReflow(at, source, unread, limits, {origin, hint, sameRevision = false, needMultiple = false, made}) {
  const {includeContext, maxContextChars, maxCandidates} = limits
  const want = wantedContext(at, origin, hint)
  const from = originOf(at)
  const {scope, id, version} = source
  const listing = at.version !== version || sameRevision
  if (!listing && !needMultiple) {
    return {multiple: false, review: {status: 'sameRevision', scope, id, version, from, suggestions: [], truncated: false}}
  }
  const doc = pageParts(source.pages, unread, 'revision', made)
  const {matches, limited} = search(quoteParts(at.segments, doc.anyNumber), doc)
  const ranked = listing ? matches.map((match, order) => ({...match, order, agreement: agreement(match, doc, want)}))
    .sort((a, b) => RANK[a.agreement] - RANK[b.agreement] || cost(a) - cost(b) || a.order - b.order) : []
  const suggestions = ranked.slice(0, maxCandidates).map(match => ({scope, id, version, from,
    segments: withQuotes(match.segments, source), transforms: bits(match.mask), skipped: match.skipped, contextAgreement: match.agreement,
    ...(includeContext ? contextOf(match.segments, source, maxContextChars) : {})}))
  return {multiple: matches.length > 1 || limited, review: {status: !listing ? 'sameRevision' : suggestions.length ? 'suggested' : 'none',
    scope, id, version, from, suggestions, truncated: listing && (limited || matches.length > maxCandidates)}}
}

/**
 * How many places hold the text of an anchor in any layout, exact copies included. A page that was read in part is searched by
 * itself: its copies count, but no text is joined to it. `cache` keeps the parsed pages for the next anchor on this extraction.
 */
export function countCopies(at, source, unread, cache) {
  const {doc, alone} = cache.layout ??= {doc: pageParts(source.pages, unread),
    alone: [...unread].filter(page => source.pages[page - 1].trim()).map(page => ({page, parts: pageParts([source.pages[page - 1]], new Set())}))}
  const places = new Set()
  const quote = quoteParts([at], doc.anyNumber)
  let truncated = false
  const add = (parts, move) => {
    const {matches, limited} = search(quote, parts)
    for (const {segments} of matches) places.add(placeOf(segments.map(move)))
    truncated ||= limited
  }
  add(doc, segment => segment)
  for (const {page, parts} of alone) add(parts, segment => ({...segment, page}))
  for (const [i, text] of source.pages.entries()) {
    const {starts, more} = findOccurrences(text, at.quote, MAX_MATCHES)
    for (const start of starts) places.add(placeOf([{page: i + 1, start, end: start + at.end - at.start}]))
    truncated ||= more
  }
  return {count: places.size, truncated}
}

/** Search again and build the confirmation for exactly these segments, or null. */
export function acceptReflow(at, source, unread, segments, onlyPage, made) {
  const doc = pageParts(source.pages, unread, 'revision', made)
  const {matches, limited} = search(quoteParts(at.segments, doc.anyNumber), doc, onlyPage)
  const multiple = matches.length > 1 || limited
  const key = placeOf(segments)
  const match = matches.find(match => match.key === key)
  if (!match) return {multiple, confirmation: null}
  const {scope, id, version} = source
  const anchors = withQuotes(match.segments, source).map(segment => ({scope, id, version, ...segment}))
  const [first, final] = [anchors[0], anchors.at(-1)]
  const whole = anchors.length === 1 ? {anchor: {...first}}
    : match.skipped.some(skip => skip.side === 'revision') ? {}
      : {span: anchorSpan(source, {start: {page: first.page, offset: first.start}, end: {page: final.page, offset: final.end}})}
  return {multiple, confirmation: {status: 'confirmed', method: 'reflow', scope, id, version, from: originOf(at), transforms: bits(match.mask),
    skipped: match.skipped, segments: anchors, ...whole}}
}

/** Check whether a validated choice matches the freshly computed confirmation and current context. */
export function choiceMatches(choice, confirmation, source) {
  if (!confirmation || stable(choice.from) !== stable(confirmation.from) || stable(choice.transforms) !== stable(confirmation.transforms) ||
    stable(choice.skipped) !== stable(confirmation.skipped) ||
    choice.segments.some(({quote}, i) => quote !== confirmation.segments[i].quote)) return 'candidate mismatch'
  if (choice.hasContext) {
    const max = Math.max(codePointLength(choice.prefix), codePointLength(choice.suffix))
    if (max > 1000) return 'context mismatch'
    const {prefix, suffix, prefixTruncated, suffixTruncated} = contextOf(choice.segments, source, max)
    // One side can be shorter than the other only because its page ends there.
    if (prefix !== choice.prefix || suffix !== choice.suffix || prefixTruncated !== choice.prefixTruncated ||
      suffixTruncated !== choice.suffixTruncated) return 'context mismatch'
  }
  return null
}

/** Accept a listed suggestion. Everything the person saw must still be what the rules give. */
export function confirmReflowChoice(at, source, unread, value, {sameRevision, everyMatch}) {
  const choice = readReflowChoice(value)
  if (choice.scope !== source.scope || choice.id !== source.id) fail('wrong document')
  if (choice.version !== source.version) fail('revision mismatch')
  if (at.version === source.version && !sameRevision) fail('invalid confirmation')
  const {multiple, confirmation} = acceptReflow(at, source, unread, choice.segments, everyMatch ? undefined : choice.segments[0].page)
  const problem = choiceMatches(choice, confirmation, source)
  if (problem) fail(problem)
  return {multiple, confirmation}
}

// ---- Core entry points ----

/** List where the quotation continues in another revision after a change of layout. Suggestions only. */
export function relocateReflow(ref, doc, options) {
  const source = readSource(doc)
  const at = readReflowRef(ref, source)
  const {unreadPages, origin, contextHint, ...limits} = readOptions(options, CORE_RULES, REFLOW_DEFAULTS)
  if (origin !== undefined && contextHint !== undefined) fail('invalid options')
  const unread = readUnread(unreadPages, source)
  const hint = readHint(contextHint)
  let old
  if (origin !== undefined) {
    old = readSource(origin)
    if (old.scope !== source.scope || old.id !== source.id) fail('wrong document')
    if (old.version !== at.version) fail('origin mismatch')
  }
  return seal(listReflow(at, source, unread, limits, {origin: old && {source: old, unread: new Set()}, hint}).review)
}

/** Accept one suggestion after a person chose it. The rules are applied again; nothing in the choice is taken on trust. */
export function confirmReflow(ref, doc, choice, options) {
  const source = readSource(doc)
  const at = readReflowRef(ref, source)
  const {unreadPages} = readOptions(options, CONFIRM_RULES, {})
  const unread = readUnread(unreadPages, source)
  return seal(confirmReflowChoice(at, source, unread, choice, {sameRevision: false, everyMatch: false}).confirmation)
}
