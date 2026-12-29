// Goal: find a quotation again after its lines, hyphens, ligatures or pages moved. Every result is a suggestion for a person.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {anchor, anchorSpan, confirmReflow, confirmRelocation, relocate, relocateReflow, resolve, resolveSpan} from '../index.js'
import {applyOcrResults} from '../ocr.js'
import {confirmPdfReflow, extractPdf, pdfSource, relocatePdfReflow, revalidatePdfReflow} from '../pdf.js'
import {deepFreeze, rng, throwsClean, unchanged} from './helpers.js'

const source = (version, ...pages) => ({scope: 'study', id: 'report', version, pages})
const slice = (text, start, end) => Array.from(text).slice(start, end).join('')
/** An anchor on the first occurrence of `quote`. */
function find(doc, quote) {
  for (const [i, text] of doc.pages.entries()) {
    const at = text.indexOf(quote)
    if (at < 0) continue
    const start = Array.from(text.slice(0, at)).length
    return anchor(doc, {page: i + 1, start, end: start + Array.from(quote).length})
  }
  throw Error('the test quote is not in the document')
}
const whole = text => find(source('1', text), text)
const quotes = suggestion => suggestion.segments.map(s => s.quote)
const listed = (quote, pages, options) => relocateReflow(whole(quote), source('2', ...[pages].flat()), options).suggestions
/** The only suggestion for a quote that is the whole old document. */
function only(quote, pages, options) {
  const list = listed(quote, pages, options)
  assert.equal(list.length, 1, JSON.stringify(list.map(quotes)))
  return list[0]
}

test('a review names the origin and gives exact text at every segment', () => {
  const old = source('1', 'Intro. The river reflects the evening light. End.')
  const next = source('2', 'Cover', '🌄 Intro. The river\nreflects the\r\nevening light. End.')
  const ref = find(old, 'The river reflects the evening light.')
  const review = relocateReflow(ref, next)
  const segment = {page: 2, start: 9, end: 47, quote: 'The river\nreflects the\r\nevening light.'}
  const from = {version: '1', segments: [{page: 1, start: 7, end: 44, quote: ref.quote}]}
  assert.deepEqual(review, {status: 'suggested', scope: 'study', id: 'report', version: '2', from, truncated: false,
    suggestions: [{scope: 'study', id: 'report', version: '2', from, segments: [segment], transforms: ['line-break'], skipped: [],
      contextAgreement: 'not-checked'}]})
  assert.equal(slice(next.pages[1], segment.start, segment.end), segment.quote)
  assert.ok(Object.isFrozen(review.suggestions[0].segments[0]))
  assert.equal(relocate(ref, next).status, 'missing', 'the exact search does not find it')
})

test('white space may change in amount, but appear or vanish only at a line break', () => {
  assert.deepEqual(only('a wide road', 'a  wide\troad').transforms, ['whitespace'])
  assert.deepEqual(only('a wide\nroad', 'a wide road').transforms, ['line-break'])
  assert.deepEqual(only('沿着小径向东走', '沿着小\n径向\r\n东走').transforms, ['line-break'])
  assert.deepEqual(only('沿着小\n径向东走', '沿着小径向东走').transforms, ['line-break'])
  assert.deepEqual(listed('to gether', 'together'), [])
  assert.deepEqual(listed('together', 'to gether'), [])
  assert.deepEqual(listed('沿着小径', '沿着 小径'), [])
})

test('hyphens may appear or vanish only at a line break between letters', () => {
  for (const mark of ['-\n', '-\r\n', '-  \n', '\u2010\n', '\u00ad', '\u00ad\n']) {
    assert.deepEqual(only('the observatory dome', `the obser${mark}vatory dome`).transforms, ['hyphen-join'], JSON.stringify(mark))
    assert.deepEqual(only(`the obser${mark}vatory dome`, 'the observatory dome').transforms, ['hyphen-join'], JSON.stringify(mark))
  }
  // PDF.js removes U+00AD from the text of a page, so a soft hyphen at a line end leaves only the break.
  assert.deepEqual(only('an example here', 'an exam\nple here').transforms, ['line-break'])
  // A compound keeps its hyphen, and the text says so.
  for (const [a, b] of [['a well-known road', 'a well-\nknown road'], ['a well-\nknown road', 'a well-known road']]) {
    const hit = only(a, b)
    assert.deepEqual(hit.transforms, ['line-break'])
    assert.deepEqual(quotes(hit), [b])
  }
  assert.deepEqual(only('cafe\u0301teria', 'cafe\u0301-\nteria').transforms, ['hyphen-join'])
  for (const [a, b] of [['please re-sign it', 'please resign it'], ['please resign it', 'please re-sign it'], ['a well-known road', 'a well\nknown road'],
    ['the obser vatory', 'the obser-\nvatory'], ['pages 1020', 'pages 10-\n20'], ['pages 1020', 'pages 10\n20'], ['is 1.5 m', 'is 1.\n5 m'],
    ['a - b', 'a b'], ['Re-sign', 're-sign'], ['x \u2013 y', 'x - y']]) assert.deepEqual(listed(a, b), [], `${a} | ${b}`)
  assert.deepEqual(only('pages 10-20', 'pages 10-\n20').transforms, ['line-break'])
})

test('ligatures match their letters and are never split', () => {
  const all = ['\ufb00', '\ufb01', '\ufb02', '\ufb03', '\ufb04', '\ufb05', '\ufb06']
  const letters = ['ff', 'fi', 'fl', 'ffi', 'ffl', 'st', 'st']
  assert.deepEqual(only(`x ${letters.join(' ')} y`, `x ${all.join(' ')} y`).transforms, ['ligature'])
  assert.deepEqual(only(`x ${all.join(' ')} y`, `x ${letters.join(' ')} y`).transforms, ['ligature'])
  assert.deepEqual(only('first office', '\ufb01rst\nof\ufb01ce').segments[0], {page: 1, start: 0, end: 10, quote: '\ufb01rst\nof\ufb01ce'})
  assert.deepEqual(only('di\ufb00erent', 'dif-\nferent').transforms, ['hyphen-join', 'ligature'])
  assert.deepEqual(listed('inner', '\ufb01nner'), [])
  assert.deepEqual(listed('irst light', '\ufb01rst light'), [])
  assert.deepEqual(listed('if', 'i\ufb01'), [])
  assert.deepEqual(listed('\u00bd ² Ａ', '1/2 2 A'), [], 'no other compatibility folding')
})

test('hyphens and white space at the edges of a quotation are kept', () => {
  assert.deepEqual(quotes(only('-5 degrees', 'at -5\ndegrees')), ['-5\ndegrees'])
  assert.deepEqual(listed('-5 degrees', 'at 5\ndegrees'), [])
  assert.deepEqual(quotes(only(' wide road ', 'the wide\nroad ahead')), [' wide\nroad '])
  assert.deepEqual(quotes(only(' wide road ', 'the\nwide\nroad\nahead')), ['wide\nroad'])
  assert.deepEqual(listed('--', 'a -- b'), [], 'nothing but hyphens has no text to follow')
})

test('unchanged text is listed with no transforms, and context puts the right copy first', () => {
  const line = 'Follow the narrow path to the lake.'
  const old = source('1', `Autumn walks\n${line}\nBring a lamp.`)
  const next = source('2', `Winter walks\n${line}\nStay warm.`, `Spring walks\n${line}\nBring a coat.`,
    `Autumn walks\n${line.replace('path ', 'path\n')}\nBring a lamp.`)
  const ref = find(old, line)
  const plain = relocateReflow(ref, next).suggestions
  assert.deepEqual(plain.map(s => [s.segments[0].page, s.transforms, s.contextAgreement]),
    [[1, [], 'not-checked'], [2, [], 'not-checked'], [3, ['line-break'], 'not-checked']])
  const pages = list => list.map(s => [s.segments[0].page, s.contextAgreement])
  assert.deepEqual(pages(relocateReflow(ref, next, {origin: old}).suggestions), [[3, 'both'], [1, 'none'], [2, 'none']])
  assert.deepEqual(pages(relocateReflow(ref, next, {contextHint: {prefix: 'Autumn walks '}}).suggestions), [[3, 'prefix'], [1, 'none'], [2, 'none']])
  assert.deepEqual(pages(relocateReflow(ref, next, {contextHint: {suffix: '\nBring a coat'}}).suggestions), [[2, 'suffix'], [1, 'none'], [3, 'none']])
  assert.equal(relocateReflow(ref, next, {contextHint: {}}).suggestions[0].contextAgreement, 'not-checked')
  // All matches are ranked before the list is cut.
  const cut = relocateReflow(ref, next, {origin: old, maxCandidates: 1})
  assert.deepEqual([pages(cut.suggestions), cut.truncated], [[[3, 'both']], true])
})

test('text split over two pages is one suggestion with one exact segment per page', () => {
  const next = source('2', 'Intro. The river reflects', 'the evening light. End.')
  const ref = whole('The river reflects the evening light.')
  const [hit, ...more] = relocateReflow(ref, next).suggestions
  assert.deepEqual(more, [])
  assert.deepEqual(hit.segments, [{page: 1, start: 7, end: 25, quote: 'The river reflects'}, {page: 2, start: 0, end: 18, quote: 'the evening light.'}])
  assert.deepEqual(hit.transforms, ['page-break'])
  const confirmed = confirmReflow(ref, next, hit)
  assert.equal(confirmed.anchor, undefined)
  assert.ok(!('anchor' in confirmed))
  assert.equal(resolveSpan(confirmed.span, next).status, 'verified')
  assert.deepEqual(confirmed.span, anchorSpan(next, {start: {page: 1, offset: 7}, end: {page: 2, offset: 18}}))
  for (const s of confirmed.segments) assert.equal(resolve(s, next).status, 'verified')
  // White space at the page edge belongs to the span, so it still covers everything between its two ends.
  const loose = relocateReflow(ref, source('2', 'The river reflects \n', '\nthe evening light.')).suggestions[0]
  assert.deepEqual(quotes(loose), ['The river reflects \n', '\nthe evening light.'])
  // A word broken at the page end.
  assert.deepEqual(only('the observatory dome', ['the obser-', 'vatory dome']).transforms, ['hyphen-join', 'page-break'])
})

test('a span joins on one page, moves to another break, or follows its pages', () => {
  const old = source('1', 'Intro. The river', 'reflects the evening light. End.')
  const span = anchorSpan(old, {start: {page: 1, offset: 7}, end: {page: 2, offset: 27}})
  const joined = source('2', 'Cover', 'Intro. The river reflects the evening light. End.')
  const [one] = relocateReflow(span, joined).suggestions
  assert.deepEqual(quotes(one), ['The river reflects the evening light.'])
  assert.deepEqual(one.transforms, ['page-break'])
  const confirmed = confirmReflow(span, joined, one)
  assert.equal(resolve(confirmed.anchor, joined).status, 'verified')
  assert.ok(!('span' in confirmed))
  const [moved] = relocateReflow(span, source('2', 'Intro. The river reflects the', 'evening light. End.')).suggestions
  assert.deepEqual(quotes(moved), ['The river reflects the', 'evening light.'])
  const [same] = relocateReflow(span, source('2', 'Cover', ...old.pages)).suggestions
  assert.deepEqual([same.segments.map(s => s.page), same.transforms], [[2, 3], []])
  // A confirmation can be followed into the next version.
  const again = relocateReflow(confirmed, source('3', 'The river\nreflects the evening light.'))
  assert.deepEqual([again.from.version, again.suggestions[0].transforms], ['2', ['line-break']])
})

test('three pages', () => {
  const ref = whole('one two three four five')
  const [hit] = relocateReflow(ref, source('2', 'one', 'two three four', 'five')).suggestions
  assert.deepEqual(quotes(hit), ['one', 'two three four', 'five'])
})

const running = body => body.map(([top, text], i) => `${top ?? 'Field notes'}\n${text}\nPage ${i + 1} of ${body.length}`)

test('running headers, footers and page numbers are left out and reported', () => {
  const pages = running([[null, 'Start. The river reflects'], [null, 'the evening light. Next.'], [null, 'Other text.']])
  const next = source('2', ...pages)
  const ref = whole('The river reflects the evening light.')
  const {suggestions: [hit, ...more]} = relocateReflow(ref, next)
  assert.deepEqual(more, [])
  assert.deepEqual(quotes(hit), ['The river reflects', 'the evening light.'])
  assert.deepEqual(hit.transforms, ['page-break', 'skipped-header-footer'])
  assert.deepEqual(hit.skipped.map(s => [s.side, s.kind, s.page, slice(pages[s.page - 1], s.start, s.end)]),
    [['revision', 'header-footer', 1, 'Page 1 of 3'], ['revision', 'header-footer', 2, 'Field notes']])
  const confirmed = confirmReflow(ref, next, hit)
  assert.ok(!('span' in confirmed) && !('anchor' in confirmed), 'something lies between the segments')
  assert.deepEqual(confirmed.segments.map(s => resolve(s, next).status), ['verified', 'verified'])
})

test('a line at a page edge is left out only when it repeats like running matter', () => {
  const ref = whole('The river reflects the evening light.')
  const text = ['The river reflects', 'the evening light.']
  const status = (...pages) => relocateReflow(ref, source('2', ...pages)).status
  assert.equal(status(`${text[0]}\nNot today.`, text[1]), 'none')
  assert.equal(status(text[0], `Moreover,\n${text[1]}`), 'none')
  // A number that does not follow the page number is text.
  assert.equal(status(text[0], `Table 7\n${text[1]}`, 'Table 9\nMore.'), 'none')
  assert.equal(status(text[0], `Notes 2\n${text[1]}`, 'Notes 3\nMore.'), 'suggested')
  for (const line of ['7', '- 7 -', 'Page 7', 'page 7 of 9', '7 / 9', 'xiv', '第 7 页']) assert.equal(status(`${text[0]}\n${line}`, text[1]), 'suggested', line)
  // Nothing inside a page is ever left out.
  assert.equal(status(`${text[0]}\nPage 7\n${text[1]}`), 'none')
})

test('footnotes between two page bodies are left out and reported', () => {
  const note = '[1] Times refer to the eastern lookout.\nThey vary.'
  const pages = running([[null, `The river reflects\n${note}`], [null, 'the evening light. Next.'], [null, 'Other.']])
  const [hit] = relocateReflow(whole('The river reflects the evening light.'), source('2', ...pages)).suggestions
  assert.deepEqual(hit.transforms, ['page-break', 'skipped-header-footer', 'skipped-footnote'])
  assert.deepEqual(hit.skipped.map(s => [s.kind, slice(pages[s.page - 1], s.start, s.end)]),
    [['footnote', note], ['header-footer', 'Page 1 of 3'], ['header-footer', 'Field notes']])
  const status = line => relocateReflow(whole('The river reflects the evening light.'), source('2', `A dam1 burst. The river reflects\n${line}`, 'the evening light.')).status
  for (const mark of ['* Note.', '\u2020 Note.', '¹ Note.', '1 Note.', '1. Note.']) assert.equal(status(mark), 'suggested', mark)
  assert.equal(status('2. A second list item.'), 'none', 'a number nothing refers to is a list, not a note')
})

test('headers and footers inside an old span are left out on the origin side', () => {
  const pages = running([[null, 'Start. The river reflects\n* A note.'], [null, 'the evening light. Next.']])
  const old = source('1', ...pages)
  const end = Array.from('Field notes\nthe evening light.').length
  const span = anchorSpan(old, {start: {page: 1, offset: 19}, end: {page: 2, offset: end}})
  const next = source('2', 'Start. The river reflects the evening light. Next.', ...running([[null, 'x'], [null, 'y']]))
  const [hit] = relocateReflow(span, next).suggestions
  assert.deepEqual(quotes(hit), ['The river reflects the evening light.'])
  assert.deepEqual(hit.skipped.map(s => [s.side, s.kind, slice(pages[s.page - 1], s.start, s.end)]),
    [['origin', 'footnote', '* A note.'], ['origin', 'header-footer', 'Page 1 of 2'], ['origin', 'header-footer', 'Field notes']])
  assert.deepEqual(confirmReflow(span, next, hit).skipped, hit.skipped)
})

test('nothing joins into, out of or across an unread page', () => {
  const ref = whole('The river reflects the evening light.')
  const [a, b] = ['The river reflects', 'the evening light.']
  const next = (...pages) => source('2', ...pages)
  assert.equal(relocateReflow(ref, next(a, b)).status, 'suggested')
  for (const unreadPages of [[1], [2], [1, 2]]) assert.equal(relocateReflow(ref, next(a, b), {unreadPages}).status, 'none')
  for (const blank of ['', ' \n']) assert.equal(relocateReflow(ref, next(a, blank, b)).status, 'none')
  assert.equal(relocateReflow(ref, next(a, 'Page 2', b)).status, 'none', 'a page between is never left out')
  assert.equal(relocateReflow(ref, next(a, 'Mist', b), {unreadPages: [2]}).status, 'none')
  // What was read of an uncertain page can still match by itself.
  assert.equal(relocateReflow(ref, next(`${a}\n${b}`), {unreadPages: [1]}).status, 'suggested')
  // A confirmation has the same limits.
  const choice = relocateReflow(ref, next(a, b)).suggestions[0]
  for (const unreadPages of [[1], [2]]) throwsClean(() => confirmReflow(ref, next(a, b), choice, {unreadPages}), 'candidate mismatch')
  assert.equal(confirmReflow(ref, next(a, b), choice, {unreadPages: []}).status, 'confirmed')
})

test('changed or deleted text gives no suggestion', () => {
  const quote = 'The amber blossoms near the ridge reflect the light.'
  for (const text of ['The green blossoms near the\nridge reflect the light.', 'The amber blossoms near the ridge.', 'the amber blossoms near the ridge reflect the light.',
    'The amber blossoms near the ridge will reflect the light.', 'The amber blossoms near the ridge reflect the light']) assert.deepEqual(listed(quote, text), [], text)
})

test('columns and table cells read in order are followed', () => {
  const cells = ['upper lake', 'pale sky', 'at dawn', '11 mm']
  for (const [a, b] of [['  ', '\n'], ['  ', '\t'], ['\n', ' ']]) assert.deepEqual(quotes(only(cells.join(a), `Place Sky\n${cells.join(b)}\nTotal`)), [cells.join(b)])
  assert.deepEqual(quotes(only('The path turns toward the narrow bridge.', 'West\nStay near.\n\nEast\nThe path\nturns toward\nthe narrow\nbridge.')),
    ['The path\nturns toward\nthe narrow\nbridge.'])
})

test('nothing is verified, unique or scored, and an exact confirmation refuses a suggestion', () => {
  const ref = whole('a wide road')
  const next = source('2', 'a wide\nroad')
  const review = relocateReflow(ref, next)
  const keys = JSON.stringify(review)
  for (const word of ['verified', 'uniquenessProven', 'score', 'confidence']) assert.ok(!keys.includes(word), word)
  assert.throws(() => confirmRelocation(ref, next, review.suggestions[0]), /^Error: invalid confirmation$/)
  const inside = relocateReflow(ref, source('1', 'a wide\nroad'))
  assert.deepEqual([inside.status, inside.suggestions], ['sameRevision', []])
  throwsClean(() => confirmReflow(ref, {...next, version: '1'}, {...review.suggestions[0], version: '1'}), 'invalid confirmation')
})

test('context is optional, bounded and checked again', () => {
  const ref = whole('one two')
  const next = source('2', '🌄 before one', 'two after 🌄')
  const [hit] = relocateReflow(ref, next, {includeContext: true, maxContextChars: 4}).suggestions
  assert.deepEqual([hit.prefix, hit.suffix, hit.prefixTruncated, hit.suffixTruncated], ['ore ', ' aft', true, true])
  assert.equal(confirmReflow(ref, next, hit).status, 'confirmed')
  throwsClean(() => confirmReflow(ref, next, {...hit, prefix: 'ure '}), 'context mismatch')
  throwsClean(() => confirmReflow(ref, next, {...hit, suffixTruncated: false}), 'context mismatch')
  const {prefix, ...partial} = hit
  throwsClean(() => confirmReflow(ref, next, partial), 'invalid confirmation')
})

test('a changed choice is refused', () => {
  const ref = whole('the wide road')
  const next = source('2', 'the wide\nroad, the wide road')
  const [exact, hit] = relocateReflow(ref, next).suggestions
  assert.deepEqual(hit.transforms, ['line-break'])
  assert.equal(confirmReflow(ref, next, JSON.parse(JSON.stringify(hit))).status, 'confirmed')
  const [segment] = hit.segments
  const mismatch = [{...hit, transforms: []}, {...hit, skipped: [{side: 'revision', kind: 'footnote', page: 1, start: 0, end: 1}]},
    {...hit, segments: exact.segments}, {...hit, segments: [{...segment, quote: 'the wide road'}]}, {...hit, segments: [{...segment, end: segment.end - 1}]},
    {...hit, segments: [segment, segment]}, {...hit, segments: [{...segment, page: 9}]}, {...hit, from: {...hit.from, version: '0'}},
    {...hit, from: {...hit.from, segments: [{...hit.from.segments[0], quote: 'the wide lane'}]}}]
  for (const [i, choice] of mismatch.entries()) throwsClean(() => confirmReflow(ref, next, choice), 'candidate mismatch', [String(i)])
  const invalid = [null, [], 'x', {...hit, score: 1}, {...hit, contextAgreement: 'all'}, {...hit, segments: []}, {...hit, segments: Array(1)}, {...hit, transforms: ['typo']},
    {...hit, transforms: undefined}, {...hit, skipped: null}, {...hit, segments: [{...segment, extra: 1}]}, {...hit, from: null}, Object.create(hit),
    {...hit, segments: [{...segment, start: '0'}]}]
  for (const choice of invalid) throwsClean(() => confirmReflow(ref, next, choice), 'invalid confirmation')
  throwsClean(() => confirmReflow(ref, next, {...hit, id: 'other'}), 'wrong document')
  throwsClean(() => confirmReflow(ref, next, {...hit, version: '3'}), 'revision mismatch')
  throwsClean(() => confirmReflow(find(source('1', 'x the wide road'), 'the wide road'), next, hit), 'candidate mismatch')
})

test('invalid input gives fixed messages without caller text', () => {
  const old = source('1', 'secret road')
  const ref = whole('secret road')
  const next = source('2', 'secret\nroad')
  const markers = ['secret']
  const bad = (fn, message) => throwsClean(fn, message, markers)
  bad(() => relocateReflow(ref, {...next, pages: []}), 'invalid document')
  bad(() => relocateReflow({...ref, id: 'secret'}, next), 'wrong document')
  bad(() => relocateReflow({...ref, end: 3}, next), 'invalid anchor')
  bad(() => relocateReflow(null, next), 'invalid anchor')
  const segments = [ref]
  for (const value of [{...old, segments: []}, {...old, segments: 'x'}, {...old, segments: [ref, ref]}, {...old, segments: [ref, {...ref, page: 3}]},
    {...old, segments: [{...ref, page: 2}, ref]}, {...old, version: '0', segments}]) bad(() => relocateReflow(value, next), 'invalid span')
  bad(() => relocateReflow({...old, segments: Array(1)}, next), 'invalid anchor')
  for (const options of [null, [], {secret: 1}, {unreadPages: 'x'}, {unreadPages: [0]}, {unreadPages: [2]}, {unreadPages: Array(1)}, {maxCandidates: 0},
    {contextHint: 'x'}, {contextHint: {before: 'x'}}, {contextHint: {prefix: 1}}, {contextHint: {prefix: '\ud800'}}, {origin: old, contextHint: {}}]) {
    bad(() => relocateReflow(ref, next, options), 'invalid options')
  }
  bad(() => relocateReflow(ref, next, {origin: {...old, pages: 'x'}}), 'invalid document')
  bad(() => relocateReflow(ref, next, {origin: {...old, scope: 'secret'}}), 'wrong document')
  bad(() => relocateReflow(ref, next, {origin: {...old, version: '0'}}), 'origin mismatch')
  bad(() => relocateReflow(ref, next, {origin: {...old, pages: ['secret lane']}}), 'origin mismatch')
  const [hit] = relocateReflow(ref, next).suggestions
  bad(() => confirmReflow(ref, next, hit, {unreadPages: [7]}), 'invalid options')
  bad(() => confirmReflow(ref, next, hit, {includeContext: true}), 'invalid options')
})

test('every input field is read once, and nothing the caller owns changes', () => {
  const once = value => {
    if (value === null || typeof value !== 'object') return value
    const copy = Array.isArray(value) ? [] : {}
    for (const key of Object.keys(value)) {
      let used = false
      Object.defineProperty(copy, key, {enumerable: true, configurable: true, get() {
        assert.ok(!used, `${key} was read twice`)
        used = true
        return once(value[key])
      }})
    }
    return copy
  }
  const old = source('1', 'The river', 'reflects light.')
  const span = JSON.parse(JSON.stringify(anchorSpan(old, {start: {page: 1, offset: 0}, end: {page: 2, offset: 15}})))
  const next = source('2', 'The river\nreflects light.')
  const same = [unchanged(old), unchanged(span), unchanged(next)]
  const review = relocateReflow(once(span), once(next), once({origin: old, unreadPages: [], maxCandidates: 3}))
  assert.equal(review.status, 'suggested')
  assert.equal(confirmReflow(once(span), once(next), once(review.suggestions[0]), once({unreadPages: []})).status, 'confirmed')
  same.forEach(check => check())
  deepFreeze([old, span, next])
  relocateReflow(span, next, {origin: old})
})

test('repetitive text stays bounded and says that more may exist', () => {
  const text = 'a'.repeat(60000)
  const ref = whole('a'.repeat(20000) + 'b')
  const start = performance.now()
  const review = relocateReflow(ref, source('2', text, text))
  assert.ok(performance.now() - start < 5000)
  assert.deepEqual([review.status, review.truncated], ['none', true])
})

test('property: any mix of line, hyphen, ligature and page changes is found at its exact place', () => {
  const next = rng(20261229)
  const words = ['river', 'offices', 'first', 'reflect', 'light', 'well-known', '小径', '🌄', 'cafe\u0301', '12', 'observatory', 'Re-entry.']
  for (let run = 0; run < 400; run++) {
    const list = Array.from({length: next.int(3, 12)}, () => next.pick(words))
    const quote = list.join(' ')
    let text = ''
    const pages = []
    const [before, after] = ['Before the quote ', ' and after it.']
    text += before
    const begin = {page: 1, offset: before.length}
    for (const [i, word] of list.entries()) {
      if (i) {
        const gap = next.pick([' ', '\n', '\r\n', '  ', ' \n', '\t', 'PAGE'])
        if (gap === 'PAGE') { pages.push(text); text = '' } else text += gap
      }
      let shown = word
      if (next() < 0.3) shown = shown.replace('ffi', '\ufb03').replace('fi', '\ufb01').replace('fl', '\ufb02')
      if (word === 'observatory' && next() < 0.7) shown = `obser${next.pick(['-\n', '\u2010\n', '\u00ad', '\n'])}vatory`
      if (word === 'well-known' && next() < 0.5) shown = 'well-\nknown'
      text += shown
    }
    const end = {page: pages.length + 1, offset: Array.from(text).length}
    pages.push(text + after)
    const doc = source('2', ...pages)
    const expected = anchorSpan(doc, {start: begin, end}).segments.map(({page, start, end, quote}) => ({page, start, end, quote}))
    const ref = whole(quote)
    const {suggestions} = relocateReflow(ref, doc)
    const hit = suggestions.find(s => JSON.stringify(s.segments) === JSON.stringify(expected))
    assert.ok(hit, JSON.stringify([quote, pages]))
    assert.equal(confirmReflow(ref, doc, hit).segments.length, expected.length)
    for (const s of suggestions) for (const {page, start, end, quote} of s.segments) assert.equal(slice(pages[page - 1], start, end), quote)
    // One changed letter anywhere ends the match.
    const changed = quote.replace(/[a-z](?=[^a-z]*$)/, 'z')
    if (changed !== quote) assert.deepEqual(relocateReflow(whole(changed), doc).suggestions, [], changed)
    // An unread page ends every join with it.
    if (pages.length > 1) {
      const unread = next.int(1, pages.length)
      for (const s of relocateReflow(ref, doc, {unreadPages: [unread]}).suggestions) {
        assert.ok(s.segments.length === 1 || s.segments.every(({page}) => page !== unread))
      }
    }
  }
})

test('property: everything between two segments is white space or reported as skipped', () => {
  const next = rng(7)
  for (let run = 0; run < 100; run++) {
    const list = Array.from({length: next.int(6, 14)}, (_, i) => `word${i}`)
    const bodies = [[]]
    for (const word of list) {
      if (bodies.at(-1).length > 1 && next() < 0.3) bodies.push([])
      bodies.at(-1).push(word)
    }
    const pages = bodies.map((body, i) => `Field notes\n${body.join(next.pick([' ', '\n']))}\n${next() < 0.4 ? '[1] A note.\n' : ''}${i + 1}`)
    const [hit] = relocateReflow(whole(list.join(' ')), source('2', ...pages, 'Field notes\nend')).suggestions
    assert.ok(hit, JSON.stringify(pages))
    for (const [i, s] of hit.segments.entries()) {
      const chars = Array.from(pages[s.page - 1])
      const cover = [s, ...hit.skipped.filter(k => k.page === s.page)]
      const rest = chars.filter((_, at) => !cover.some(({start, end}) => at >= start && at < end) &&
        (i > 0 || at >= s.start) && (i < hit.segments.length - 1 || at < s.end)).join('')
      assert.equal(rest.trim(), '', JSON.stringify([rest, pages]))
    }
  }
})

// PDF review

const identity = version => ({scope: 'study', id: 'report', version})
/** A PDF.js-shaped document with one text item per line. */
const pdf = (...pages) => extractPdf({numPages: pages.length, getPage: async n => ({view: [0, 0, 600, 800], rotate: 0,
  getTextContent: async () => ({styles: {}, items: pages[n - 1].split('\n').map((str, i, all) =>
    ({str, transform: [10, 0, 0, 10, 40, 700 - 20 * i], width: 200, height: 10, hasEOL: i < all.length - 1}))})})})
const HUMAN = {humanSelected: true}

test('PDF: a suggestion is bound to its reading, chosen by a person and checked on every use', async () => {
  const old = await pdf('Intro.\nThe river reflects the evening light.')
  const next = await pdf('Cover', 'The river reflects', 'the evening light.')
  const ref = find(pdfSource(old, identity('1')), 'The river reflects the evening light.')
  const review = relocatePdfReflow(ref, next, identity('2'), {originExtraction: old, includeContext: true})
  assert.deepEqual([review.status, review.coverage, review.uniquenessProven, review.multipleMatches, review.extractionId],
    ['suggested', 'complete', false, false, next.extractionId])
  const [choice] = review.suggestions
  assert.equal(choice.uniquenessProven, false)
  assert.match(choice.suggestionId, /^[0-9a-f]{32}$/)
  for (const action of [undefined, {}, {humanSelected: 1}, {humanSelected: true, x: 1}]) {
    assert.deepEqual(confirmPdfReflow(ref, next, identity('2'), choice, action), {status: 'reopenReview', reasons: ['humanSelectionRequired']})
  }
  const decision = confirmPdfReflow(ref, next, identity('2'), JSON.parse(JSON.stringify(choice)), HUMAN)
  assert.equal(decision.status, 'confirmed')
  assert.equal(decision.uniquenessProven, false)
  assert.equal(resolveSpan(decision.span, pdfSource(next, identity('2'))).status, 'verified')
  const stored = JSON.parse(JSON.stringify(decision))
  const valid = revalidatePdfReflow(stored, next, identity('2'))
  assert.deepEqual([valid.status, valid.uniquenessProven, valid.decision], ['valid', false, stored])
  assert.deepEqual(revalidatePdfReflow(stored, next, identity('3')).reasons, ['sourceRevisionChanged'])
  assert.deepEqual(revalidatePdfReflow(stored, next, {...identity('2'), id: 'other'}).reasons, ['wrongDocument'])
  const copy = await pdf('Cover', 'The river reflects', 'the evening light.', 'The river reflects the evening light.')
  const reopened = revalidatePdfReflow(stored, copy, identity('2'))
  assert.equal(reopened.status, 'reopenReview')
  for (const reason of ['extractionChanged', 'coverageChanged', 'duplicateQuoteRevealed']) assert.ok(reopened.reasons.includes(reason), reason)
  // A decision can be followed into a third version.
  const third = await pdf('The river\nreflects the evening light.')
  assert.equal(relocatePdfReflow(stored, third, identity('3')).suggestions[0].transforms[0], 'line-break')
})

test('PDF: a changed suggestion or decision reopens the review and never throws', async () => {
  const next = await pdf('Cover', 'a wide\nroad')
  const ref = whole('a wide road')
  const [choice] = relocatePdfReflow(ref, next, identity('2')).suggestions
  const decision = confirmPdfReflow(ref, next, identity('2'), choice, HUMAN)
  const stale = value => assert.deepEqual([value.status, value.reasons.includes('staleCandidate')], ['reopenReview', true])
  for (const [key, value] of Object.entries({transforms: [], skipped: null, segments: [], multipleMatches: true, uniquenessProven: true, coverage: 'partial', suggestionId: 'x',
    contextAgreement: 'both', extra: 1, version: '9', missingPages: [1], from: {}})) stale(confirmPdfReflow(ref, next, identity('2'), {...choice, [key]: value}, HUMAN))
  for (const value of [null, 1, [], {}]) stale(confirmPdfReflow(ref, next, identity('2'), value, HUMAN))
  stale(confirmPdfReflow(whole('a wide lane'), next, identity('2'), choice, HUMAN))
  for (const [key, value] of Object.entries({transforms: [], segments: [], anchor: null, uniquenessProven: true, decisionId: 'x', method: 'exact', extra: 1, from: null, status: 'x'})) {
    stale(revalidatePdfReflow({...decision, [key]: value}, next, identity('2')))
  }
  const loop = {...decision}
  loop.from = loop
  for (const value of [null, undefined, 'x', {}, [], loop, {...decision, get segments() { throw Error('secret') }}]) stale(revalidatePdfReflow(value, next, identity('2')))
  stale(revalidatePdfReflow(decision, null, identity('2')))
  stale(revalidatePdfReflow(decision, next, null))
  throwsClean(() => relocatePdfReflow(ref, {...next, extractionId: 'x'}, identity('2')), 'invalid extraction')
  throwsClean(() => relocatePdfReflow(ref, next, identity('2'), {originExtraction: null}), 'invalid extraction')
  throwsClean(() => relocatePdfReflow(ref, next, identity('2'), {originExtraction: next}), 'origin mismatch')
  throwsClean(() => relocatePdfReflow(ref, next, identity('2'), {originExtraction: next, contextHint: {}}), 'invalid options')
  throwsClean(() => relocatePdfReflow(ref, next, identity('2'), {unreadPages: []}), 'invalid options')
})

test('PDF: no join touches a page that was not read, was read in part, or was read with doubt', async () => {
  const [a, b] = ['The river reflects', 'the evening light.']
  const ref = whole(`${a} ${b}`)
  const gap = await pdf(a, ' ', b)
  const review = relocatePdfReflow(ref, gap, identity('2'))
  assert.deepEqual([review.status, review.suggestions, review.missingPages], ['needsExtraction', [], [2]])
  const two = await pdf(a, b)
  assert.equal(relocatePdfReflow(ref, two, identity('2')).status, 'suggested')
  const part = await extractPdf({numPages: 2, getPage: async n => ({view: [0, 0, 600, 800], rotate: 0,
    getTextContent: async () => ({styles: {}, items: [{str: [a, b][n - 1], transform: [10, 0, 0, 10, 40, 700], width: 200, height: 10}]}),
    ...(n === 2 ? {getAnnotations: async () => { throw Error('no') }} : {})})})
  assert.equal(part.pages[1].incompleteText, true)
  assert.equal(relocatePdfReflow(ref, part, identity('2')).status, 'needsExtraction')
  const scan = await pdf(a, ' ')
  const read = confidence => applyOcrResults(scan, [{page: 2, text: b, confidence, ambiguities: [], spans: []}])
  assert.equal(relocatePdfReflow(ref, read(0.8), identity('2')).status, 'needsExtraction')
  const sure = read(1)
  const [choice] = relocatePdfReflow(ref, sure, identity('2')).suggestions
  assert.equal(confirmPdfReflow(ref, sure, identity('2'), choice, HUMAN).status, 'confirmed')
  assert.equal(confirmPdfReflow(ref, read(0.8), identity('2'), choice, HUMAN).status, 'reopenReview')
  // Text that lies wholly inside a doubtful page is still a suggestion, with partial coverage.
  const inside = relocatePdfReflow(ref, applyOcrResults(scan, [{page: 2, text: `${a}\n${b}`, confidence: 0.8, ambiguities: [], spans: []}]), identity('2'))
  assert.deepEqual([inside.status, inside.coverage, inside.uncertainPages], ['suggested', 'partial', [2]])
})

test('PDF: one revision is searched only on request', async () => {
  const next = await pdf('a wide road', 'a wide\nroad')
  const ref = find(pdfSource(next, identity('1')), 'a wide road')
  const inside = relocatePdfReflow(ref, next, identity('1'))
  assert.deepEqual([inside.status, inside.suggestions], ['sameRevision', []])
  const review = relocatePdfReflow(ref, next, identity('1'), {includeSameRevision: true})
  assert.deepEqual([review.suggestions.map(s => s.transforms), review.multipleMatches], [[[], ['line-break']], true])
  const decision = confirmPdfReflow(ref, next, identity('1'), review.suggestions[1], HUMAN)
  assert.equal(revalidatePdfReflow(decision, next, identity('1')).status, 'valid')
})

test('soft hyphen with line break does not match a word space, and edge spaces never vanish mid-word', () => {
  assert.deepEqual(listed('obser vatory', 'obser\u00ad\nvatory'), [])
  assert.deepEqual(listed('obser\u00ad\nvatory', 'obser vatory'), [])
  assert.deepEqual(only('obser\u00ad\nvatory', 'obser-\nvatory').transforms, ['hyphen-join'])
  assert.deepEqual(listed(' wide road', 'thewide road'), [])
  assert.deepEqual(quotes(only(' wide road ', 'wide road')), ['wide road'])
})

test('context tie-breaking skips running headers and footers right next to the quotation', () => {
  const line = 'Follow the narrow path to the lake.'
  const old = source('1',
    'Field notes\nUnique autumn lookout.\nPage 1 of 3',
    `Field notes\n${line}\nPage 2 of 3`,
    'Field notes\nBring a warm lantern.\nPage 3 of 3')
  const ref = find(old, line)
  const next = source('2',
    `Wrong heading.\n${line}\nWrong ending.\n\nUnique autumn lookout.\n${line.replace('path ', 'path\n')}\nBring a warm lantern.`)
  const {suggestions} = relocateReflow(ref, next, {origin: old})
  assert.equal(suggestions.length, 2)
  assert.deepEqual([suggestions[0].contextAgreement, suggestions[0].transforms], ['both', ['line-break']])
  assert.equal(suggestions[1].contextAgreement, 'none')
})

test('footnote separator rules and chained multi-version skipped confirmations', () => {
  const v1 = source('1', 'The river reflects the evening light.')
  const ref = find(v1, v1.pages[0])
  const v2 = source('2',
    'Field notes\nThe river reflects\n________\n[1] Eastern lookout.\nPage 1 of 3',
    'Field notes\nthe evening light.\nPage 2 of 3',
    'Field notes\nAppendix.\nPage 3 of 3')
  const [hit2] = relocateReflow(ref, v2).suggestions
  assert.deepEqual(hit2.transforms, ['page-break', 'skipped-header-footer', 'skipped-footnote'])
  assert.equal(slice(v2.pages[0], hit2.skipped[0].start, hit2.skipped[0].end), '________\n[1] Eastern lookout.')
  const confirmed2 = confirmReflow(ref, v2, hit2)
  assert.ok(!('anchor' in confirmed2) && !('span' in confirmed2))
  const v3 = source('3', 'Cover', 'The river\nreflects the evening light.')
  const [hit3] = relocateReflow(confirmed2, v3).suggestions
  assert.deepEqual([hit3.transforms, hit3.skipped], [['line-break', 'page-break'], []])
  const confirmed3 = confirmReflow(confirmed2, v3, hit3)
  assert.equal(resolve(confirmed3.anchor, v3).status, 'verified')
})

test('discontinuous segments on one page are accepted as input and refused when malformed', () => {
  const v1 = source('1', 'hello --- world')
  const a = find(v1, 'hello')
  const b = find(v1, 'world')
  const samePageRef = {scope: 'study', id: 'report', version: '1', segments: [a, b]}
  const v2 = source('2', 'hello world')
  const [hit] = relocateReflow(samePageRef, v2).suggestions
  assert.deepEqual(quotes(hit), ['hello world'])
  assert.equal(confirmReflow(samePageRef, v2, hit).anchor.quote, 'hello world')
})

test('undefined keys, invalid skip enums, and inherited prototypes are rejected across core and PDF', async () => {
  const ref = whole('a wide road')
  const next = source('2', 'a wide\nroad')
  const [hit] = relocateReflow(ref, next).suggestions
  throwsClean(() => confirmReflow(ref, next, {...hit, extra: undefined}), 'invalid confirmation')
  throwsClean(() => confirmReflow(ref, next, {...hit, skipped: [{side: 'bogus', kind: 'footnote', page: 1, start: 0, end: 1}]}), 'invalid confirmation')
  throwsClean(() => confirmReflow(ref, next, {...hit, segments: [{...hit.segments[0], quote: '\ud800'}]}), 'invalid confirmation')
  throwsClean(() => relocateReflow(ref, next, {contextHint: Object.create({prefix: 'a'})}), 'invalid options')
  throwsClean(() => relocateReflow(ref, next, {unreadPages: Object.setPrototypeOf(Array(1), [1])}), 'invalid options')
  const ex1 = await pdf('a wide\nroad', ' ')
  const [choice] = relocatePdfReflow(ref, ex1, identity('2')).suggestions
  assert.deepEqual(confirmPdfReflow(ref, ex1, identity('2'), choice, Object.create({humanSelected: true})),
    {status: 'reopenReview', reasons: ['humanSelectionRequired']})
  assert.equal(confirmPdfReflow(ref, ex1, identity('2'), {...choice, extra: undefined}, HUMAN).status, 'reopenReview')
  // OCR adds a duplicate before confirmation: all relevant reasons are reported.
  const ex2 = applyOcrResults(ex1, [{page: 2, text: 'a wide road', confidence: 1, ambiguities: [], spans: []}])
  const dup = confirmPdfReflow(ref, ex2, identity('2'), choice, HUMAN)
  assert.equal(dup.status, 'reopenReview')
  for (const reason of ['extractionChanged', 'coverageChanged', 'duplicateQuoteRevealed', 'staleCandidate']) {
    assert.ok(dup.reasons.includes(reason), reason)
  }
  const decision = confirmPdfReflow(ref, ex1, identity('2'), choice, HUMAN)
  assert.equal(revalidatePdfReflow({...decision, extra: undefined}, ex1, identity('2')).status, 'reopenReview')
  assert.equal(revalidatePdfReflow({...decision, span: undefined}, ex1, identity('2')).status, 'reopenReview')
  assert.equal(revalidatePdfReflow(Object.create(decision), ex1, identity('2')).status, 'reopenReview')
  // Revalidation returns plain objects (Object.prototype) and reopens if a spanning page becomes uncertain.
  const two = await pdf('The river reflects', 'the evening light.')
  const spanRef = whole('The river reflects the evening light.')
  const [spanChoice] = relocatePdfReflow(spanRef, two, identity('2')).suggestions
  const spanDecision = confirmPdfReflow(spanRef, two, identity('2'), spanChoice, HUMAN)
  const valid = revalidatePdfReflow(spanDecision, two, identity('2'))
  assert.equal(valid.status, 'valid')
  assert.equal(Object.getPrototypeOf(valid.decision.from), Object.prototype)
  assert.equal(Object.getPrototypeOf(valid.decision.segments[0]), Object.prototype)
  const scan = await pdf('The river reflects', ' ')
  const uncertainTwo = applyOcrResults(scan, [{page: 2, text: 'the evening light.', confidence: 0.7, ambiguities: [], spans: []}])
  const reopened = revalidatePdfReflow(spanDecision, uncertainTwo, identity('2'))
  assert.equal(reopened.status, 'reopenReview')
  assert.ok(reopened.reasons.includes('coverageChanged'))
})
