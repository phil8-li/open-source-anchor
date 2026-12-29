// Fabricated export *profiles*, not files from installed office applications.
// Coordinates come only from inserting known pieces into empty page buffers.
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

export const styles = ['word-libreoffice', 'latex-twocol', 'html-print', 'docs-clean']
const topics = ['Orchard walks', 'Night sky atlas', 'Island weather', 'Valley trails']
const types = [
  'line-wrap', 'crlf', 'trailing-space', 'hard-hyphen', 'hyphen-crlf', 'hyphen-2010', 'soft-hyphen',
  'compound-join', 'compound-break', 'page-split', 'span-join', 'span-shift', 'running-matter',
  'footnote', 'two-column', 'table', 'cjk', 'mixed-script', 'ligature', 'refrain',
]
const extras = [
  ['soft-hyphen', 'trailing-space', 'table', 'footnote', 'running-matter'],
  ['two-column', 'hard-hyphen', 'hyphen-2010', 'ligature', 'footnote'],
  ['line-wrap', 'running-matter', 'page-split', 'table', 'table'],
  ['span-join', 'span-shift', 'refrain', 'refrain', 'line-wrap'],
]
const colors = ['silver', 'pale', 'amber', 'violet', 'indigo', 'crimson', 'misty', 'bright', 'deep blue', 'golden', 'scarlet', 'pearl']
const places = ['cedar ridge', 'willow grove', 'orchard path', 'south trail', 'white dunes', 'salt marsh', 'upper lake', 'stony pass', 'east meadow', 'inner bay', 'river bend', 'northern bluff', 'pine forest']
const phases = ['at sunset', 'before sunrise', 'on rainy evenings', 'at first light', 'in early spring', 'on clear mornings', 'during the dry season', 'in late autumn', 'under the full moon']
const refrains = [
  'Follow the narrow path beside the orchard until it turns toward the lake.',
  'Trace the outer arc of the constellation before looking for the faint stars.',
  'Observe the changing direction of the wind from the sheltered side of the bay.',
  'Return to the trail marker before the last light fades over the valley.',
]
const len = s => [...s].length
export function slice(pages, {page, start, end}) {
  return [...pages[page - 1]].slice(start, end).join('')
}
function wrap(text, width, newline = '\n') {
  const lines = ['']
  for (const word of text.split(' ')) {
    const line = lines.at(-1)
    if (line && len(line) + 1 + len(word) > width) lines.push(word)
    else lines[lines.length - 1] = line ? `${line} ${word}` : word
  }
  return lines.join(newline)
}
function split(text, fraction) {
  const words = text.split(' ')
  const at = Math.floor(words.length * fraction)
  return [words.slice(0, at).join(' '), words.slice(at).join(' ')]
}
function passage(type, style, n) {
  const place = places[n % places.length], color = colors[n % colors.length], when = phases[n % phases.length]
  const article = /^[ai]/.test(color) ? 'an' : 'a'
  const prose = [
    `The ${color} blossoms near the ${place} reflect the light from the garden lanterns ${when}.`,
    `A glow of ${color} light appears above the ${place} as the smallest stars become visible ${when}.`,
    `The clouds above the ${place} turn ${color} as a thin layer of mist rises from the water ${when}.`,
    `Look for the ${color} marker beside the ${place} before the walking route divides ${when}.`,
  ][style]
  const width = style === 1 ? 16 + n % 6 : 27 + n % 13
  let v1 = [prose], v2 = [wrap(prose, width)]
  switch (type) {
    case 'line-wrap': v1 = [wrap(prose, 51 + n % 9)]; break
    case 'crlf': v1 = [wrap(prose, 47, '\n')]; v2 = [wrap(prose, width, '\r\n')]; break
    case 'trailing-space': v1 = [wrap(prose, 43, ' \r\n')]; v2 = [wrap(prose, width, '  \n')]; break
    case 'hard-hyphen': case 'hyphen-crlf': case 'hyphen-2010': case 'soft-hyphen': {
      const [first, last] = [['hori', 'zon'], ['obser', 'vatory'], ['constel', 'lation'], ['green', 'house'], ['water', 'fall']][n % 5]
      const marker = {'hard-hyphen': '-\n', 'hyphen-crlf': '-\r\n', 'hyphen-2010': '‐\n', 'soft-hyphen': '\u00ad'}[type]
      const line = `From the ${place}, the ${first}${last} takes on ${article} ${color} tint ${when}.`
      const broken = `From the ${place}, the ${first}${marker}${last} takes on ${article} ${color} tint ${when}.`
      v1 = [n % 2 ? broken : line]; v2 = [n % 2 ? line : broken]; break
    }
    case 'compound-join': case 'compound-break': {
      const compound = `A well-known route to the ${place} passes the ${color} sign near the pond.`
      const broken = compound.replace('well-known', 'well-\nknown')
      v1 = [type === 'compound-break' ? compound : broken]; v2 = [type === 'compound-break' ? broken : compound]; break
    }
    case 'span-join': v1 = split(prose, 0.43); break
    case 'span-shift': v1 = split(prose, 0.36); v2 = split(prose, 0.64).map(s => wrap(s, width)); break
    case 'page-split': case 'running-matter': case 'footnote': case 'gap-trap':
      v2 = split(prose, 0.5).map(s => type === 'gap-trap' ? s : wrap(s, width)); break
    case 'table': {
      const cells = [place, color + ' sky', when, `${4 + n % 19} mm`]
      v1 = [cells.join('  ')]; v2 = [cells.join(n % 2 ? '\t' : '\n')]; break
    }
    case 'two-column': v1 = [wrap(prose, 45)]; v2 = [wrap(prose, 14 + n % 7)]; break
    case 'cjk': case 'mixed-script': {
      const spot = ['北坡', '南岸', '河口', '石桥', '高原', '花园', '松林'][n % 7]
      const sky = ['彩霞', '薄云', '星光', '雾气', '月光'][n % 5]
      const tag = type === 'mixed-script' ? `Sky ${n % 17 + 1} 🌙` : ''
      const line = `沿着${spot}的小径向东走，看${tag}观测台上空的${sky}渐渐消散。`
      v1 = [line]; v2 = [line.replace('小径', '小\n径').replace('观测台', '观测\r\n台')]; break
    }
    case 'ligature': {
      const line = `The first flock of ${color} birds flies past the ${place} ${when}.`
      v1 = [line]; v2 = [wrap(line.replace('fi', 'ﬁ').replace('fl', 'ﬂ'), width)]; break
    }
    case 'refrain': v1 = [refrains[style]]; v2 = [wrap(v1[0], width)]; break
    case 'deleted': v2 = []; break
    case 'substitution': v2 = [wrap(prose.replace(color, 'green'), width)]; break
    default: throw new Error(`Unknown transform: ${type}`)
  }
  return {v1, v2, context: `🌿 ${place} · ${when} · ${color}`}
}

// No character search: record boundaries while composing each physical page.
function edition(style, revision, number, categories) {
  const pages = []
  const append = s => { pages[pages.length - 1] += s }
  const start = (text = '') => pages.push(text)
  const title = topics[style]
  function header() {
    const page = pages.length
    return [`${title} — Field notes`, `${page}. ${title}   Observations`, `05/12/2048   ${title}`, `${title}`][style] + '\n'
  }
  function footer() {
    const page = pages.length
    // Reserve equal-width page-count digits; substitution cannot shift any offsets.
    return '\n' + [`Page ${page}`, `${title}   ${page}`, `Page ${page} of ##`, `${page}`][style]
  }
  if (revision === 2 && !categories.includes('gap-trap')) start(`${title}\nIllustrated walking guide · Volume ${number}\n☀️ Updated trail and sky charts\n`)
  start(); append(header())
  append(`🌄 ${title} · Cafe\u0301 lookout\nThe following notes use the ridge as a reference point.\n`)
  if (revision === 2 && categories.includes('refrain')) {
    for (const heading of ['Winter overview', 'Spring overview', 'Summer overview', 'Autumn overview']) {
      append(`${heading}\n${wrap(refrains[style], 28)}\n`)
    }
  }
  function place(parts, type, context, gap) {
    if (len(pages.at(-1)) > (style === 1 ? 860 : 1100)) { append(footer()); start(); append(header()) }
    append(`\n${context}\n`)
    if (type === 'table') append('Location   Sky   Time   Rainfall\n')
    if (type === 'two-column') append('West route\nStay near the ridge.\nWatch for gulls.\n\nEast route\n')
    const segments = []
    for (const [i, part] of parts.entries()) {
      if (i) {
        const runs = revision === 2 && ['running-matter', 'footnote', 'span-shift'].includes(type)
        if (type === 'footnote') append('\n[1] Times refer to the eastern lookout.')
        if (runs) append(footer())
        if (gap) start(gap.text)
        start(); if (runs) append(header())
      }
      const offset = len(pages.at(-1))
      append(part)
      segments.push({page: pages.length, start: offset, end: offset + len(part)})
    }
    append(`\n${type === 'table' ? 'Total rainfall excludes morning dew.' : 'Compare the view from the valley floor.'}\n`)
    return segments
  }
  function finish() {
    append(footer())
    if (revision === 2 && style === 3) start('Appendix\nIndex of trail symbols and lookout points.')
    return pages.map(text => text.replaceAll('##', String(pages.length).padStart(2, '0')))
  }
  return {place, finish}
}
export function generate(day1 = false) {
  const documents = [], cases = []
  const name = day1 ? 'day1-reflow-100' : 'reflow-1000'
  function volume(style, categories) {
    const index = documents.length, id = `${name}-${index + 1}`
    const old = edition(style, 1, index + 1, categories), next = edition(style, 2, index + 1, categories)
    const gaps = []
    for (const category of categories) {
      const i = cases.length, n = day1 ? 2801 + 17 * i + Math.floor(index / 20) : 7 + 19 * i + 11 * index
      const kind = category === 'gap-trap' ? category : ['deleted', 'substitution'].includes(category) ? 'negative' : 'positive'
      const {v1, v2, context} = passage(category, style, n)
      const gapKind = ['noText', 'incompleteText', 'error', 'uncertainOcr', 'limit'][i % 5]
      const gap = kind === 'gap-trap' ? {reason: gapKind, text: ['incompleteText', 'uncertainOcr'].includes(gapKind) ? 'Mist' : ''} : null
      const from = old.place(v1, category, context)
      const target = next.place(v2, category, context, gap)
      if (gap) gaps.push({page: target[0].page + 1, reason: gap.reason})
      cases.push({id: `${name}-q${i + 1}`, document: index, exporter: styles[style], category, kind,
        from, originalText: v1, expected: kind === 'positive' ? target : [], expectedText: kind === 'positive' ? v2 : [],
        ...(gap ? {trap: target} : {})})
    }
    documents.push({id, v1: old.finish(), v2: next.finish(), gaps})
  }
  for (let style = 0; style < 4; style++) {
    if (day1) for (const type of types) volume(style, [type])
    else for (let j = 0; j < 10; j++) {
      const list = types.concat(extras[style])
      volume(style, list.slice(j).concat(list.slice(0, j)))
    }
  }
  for (let i = 0; i < (day1 ? 10 : 100); i++) volume(i % 4, [i % 3 ? 'deleted' : 'substitution'])
  for (let i = 0; i < (day1 ? 10 : 50); i++) volume(i % 4, ['gap-trap'])
  return {name, unit: 'code-point', documents, cases}
}

// This check is independent of the relocation algorithm. Starting with the
// constructed passages, read back *all* original and destination boundaries.
export function check({name, unit, cases, documents}) {
  assert.equal(unit, 'code-point')
  const counts = {positive: 0, negative: 0, 'gap-trap': 0}
  const canonical = s => s.replaceAll('ﬁ', 'fi').replaceAll('ﬂ', 'fl').replace(/[\s\u00ad‐-]/gu, '')
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length)
  for (const row of cases) {
    const {v1, v2, gaps} = documents[row.document]
    counts[row.kind]++
    for (const [pages, ranges, texts] of [[v1, row.from, row.originalText], [v2, row.expected, row.expectedText]]) {
      assert.equal(ranges.length, texts.length)
      for (const [i, range] of ranges.entries()) {
        const {page, start, end} = range
        assert([page, start, end].every(Number.isSafeInteger) && start >= 0 && end > start && end <= len(pages[page - 1]))
        assert.equal(slice(pages, range), texts[i], row.id)
        assert(texts[i].trim() && texts[i].isWellFormed())
        if (i) {
          assert.equal(page, ranges[i - 1].page + 1)
          if (pages === v1) { assert.equal(start, 0); assert.equal(ranges[i - 1].end, len(pages[page - 2])) }
        }
      }
    }
    assert(row.from.length > 0)
    const quote = canonical(row.originalText.join(''))
    if (row.kind === 'positive') {
      assert.equal(quote, canonical(row.expectedText.join('')), row.id)
      assert.notDeepEqual(row.originalText, row.expectedText, row.id)
      assert.equal(gaps.length, 0)
    } else {
      assert.equal(row.expected.length, 0)
      assert(v2.every(page => !canonical(page).includes(quote)))
      if (row.kind === 'gap-trap') {
        const [left, right] = row.trap
        assert.equal(gaps.length, 1); assert.equal(gaps[0].page, 2)
        assert.equal(left.page + 1, gaps[0].page); assert.equal(right.page - 1, gaps[0].page)
        assert.equal(left.end, len(v2[left.page - 1])); assert.equal(right.start, 0)
        assert.equal(slice(v2, left) + ' ' + slice(v2, right), row.originalText[0])
      }
    }
  }
  if (name === 'day1-reflow-100') assert.deepEqual(Object.values(counts), [80, 10, 10])
  if (name === 'reflow-1000') assert.deepEqual(Object.values(counts), [1000, 100, 50])
  return counts
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for (const day1 of [true, false]) {
    const suite = generate(day1)
    console.log(suite.name, check(suite))
    if (process.argv.includes('--write')) writeFileSync(new URL(`./${suite.name}.json`, import.meta.url), JSON.stringify(suite) + '\n')
  }
}
