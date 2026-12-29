// SA-05 selector interop: W3C Web Annotation SpecificResource with TextQuoteSelector and TextPositionSelector.
import test from 'node:test'
import assert from 'node:assert/strict'
import {anchor, resolve} from '../index.js'
import {fromSpecificResource, pageResources, toCodePointOffset, toSpecificResource, toUtf16Offset, W3C_CONTEXT}
  from '../w3c.js'
import {deepFreeze, rng, randomText, throwsClean, unchanged} from './helpers.js'

const SECRET = 'SECRET-c0de'
const doc = deepFreeze({scope: 'lab', id: 'report', version: '2', pages: ['Cover', 'Note: 🧪 cafe\u0301 😀 done. 🧪 cafe\u0301 😀 again']})
const resources = deepFreeze(pageResources('https://example.org/report/v2.pdf', 2))
const ref = deepFreeze(anchor(doc, {page: 2, start: 6, end: 15})) // '🧪 cafe\u0301 😀'

test('ambiguous case written first: a quote-only selector with two matches is ambiguous, never guessed', () => {
  const target = {type: 'SpecificResource', source: resources[1], selector: {type: 'TextQuoteSelector', exact: ref.quote}}
  assert.deepEqual(fromSpecificResource(target, doc, {resources}), {status: 'ambiguous'})
  const withPrefix = {...target, selector: {...target.selector, prefix: 'Note: '}}
  assert.deepEqual(fromSpecificResource(withPrefix, doc, {resources}), {status: 'anchored', anchor: ref})
  const withSuffix = {...target, selector: {...target.selector, suffix: ' again'}}
  assert.equal(fromSpecificResource(withSuffix, doc, {resources}).anchor.start, 22)
  assert.deepEqual(fromSpecificResource({...target, selector: {...target.selector, prefix: 'X'}}, doc, {resources}),
    {status: 'missing'})
})

test('round trip keeps an astral emoji and a combining mark exact in code points (the W3C rule)', () => {
  assert.equal(ref.quote, '🧪 cafe\u0301 😀')
  assert.equal(Array.from(ref.quote).length, 9)
  assert.equal(ref.quote.length, 11)
  const target = toSpecificResource(ref, doc, {resources})
  assert.deepEqual(target, {
    type: 'SpecificResource', source: 'https://example.org/report/v2.pdf#page=2',
    selector: [{type: 'TextQuoteSelector', exact: '🧪 cafe\u0301 😀'}, {type: 'TextPositionSelector', start: 6, end: 15}],
  })
  const stored = JSON.parse(JSON.stringify(target))
  assert.deepEqual(fromSpecificResource(stored, doc, {resources}), {status: 'anchored', anchor: ref})
  assert.equal(resolve(fromSpecificResource(stored, doc, {resources}).anchor, doc).status, 'verified')
})

test('round trip with UTF-16 code units for DOM-based tools; core offsets stay code points', () => {
  const target = toSpecificResource(ref, doc, {resources, unit: 'utf-16'})
  assert.deepEqual(target.selector[1], {type: 'TextPositionSelector', start: 6, end: 17})
  assert.equal(doc.pages[1].slice(6, 17), ref.quote, 'native UTF-16 slicing is the oracle')
  const back = fromSpecificResource(JSON.parse(JSON.stringify(target)), doc, {resources, unit: 'utf-16'})
  assert.deepEqual(back, {status: 'anchored', anchor: ref})
  assert.deepEqual([back.anchor.start, back.anchor.end], [6, 15])
  // Reading UTF-16 numbers as code points is a detectable conflict, not a silent shift.
  assert.deepEqual(fromSpecificResource(target, doc, {resources}), {status: 'conflict'})
})

test('position-only and quote-only selectors import; context is exported only on request', () => {
  const positionOnly = {type: 'SpecificResource', source: {id: resources[1]}, selector: {type: 'TextPositionSelector', start: 6, end: 15}}
  assert.deepEqual(fromSpecificResource(positionOnly, doc, {resources}), {status: 'anchored', anchor: ref})
  const plain = toSpecificResource(ref, doc, {resources, maxContextChars: 3})
  assert.ok(!('prefix' in plain.selector[0]) && !('suffix' in plain.selector[0]))
  const rich = toSpecificResource(ref, doc, {resources, includeContext: true, maxContextChars: 3})
  assert.deepEqual(rich.selector[0], {type: 'TextQuoteSelector', exact: ref.quote, prefix: 'e: ', suffix: ' do'})
  assert.deepEqual(fromSpecificResource(rich, doc, {resources}), {status: 'anchored', anchor: ref})
  const atStart = toSpecificResource(anchor(doc, {page: 1, start: 0, end: 5}), doc, {resources, includeContext: true})
  assert.deepEqual(atStart.selector[0], {type: 'TextQuoteSelector', exact: 'Cover', prefix: '', suffix: ''})
})

test('no Unicode normalization: NFC text does not match an NFD quote', () => {
  const nfc = {...doc, pages: ['Cover', doc.pages[1].normalize('NFC')]}
  const target = toSpecificResource(ref, doc, {resources})
  assert.deepEqual(fromSpecificResource(target, nfc, {resources}), {status: 'conflict'})
  assert.deepEqual(fromSpecificResource({...target, selector: target.selector[0]}, nfc, {resources}), {status: 'missing'})
})

test('unknown coordinate units are rejected', () => {
  for (const unit of ['utf8', 'utf-8', 'byte', 'grapheme', 'UTF-16', '', null, 16]) {
    throwsClean(() => toSpecificResource(ref, doc, {resources, unit}), 'invalid unit')
    throwsClean(() => fromSpecificResource(toSpecificResource(ref, doc, {resources}), doc, {resources, unit}), 'invalid unit')
  }
  const target = toSpecificResource(ref, doc, {resources})
  const hinted = {...target, selector: [target.selector[0], {...target.selector[1], unit: 'utf-16'}]}
  throwsClean(() => fromSpecificResource(hinted, doc, {resources}), 'unsupported selector')
})

test('page mismatches and unknown or cross-version resources are rejected', () => {
  const target = toSpecificResource(ref, doc, {resources})
  throwsClean(() => fromSpecificResource(target, doc, {resources, page: 1}), 'page mismatch')
  assert.equal(fromSpecificResource(target, doc, {resources, page: 2}).status, 'anchored')
  const v1Resources = pageResources('https://example.org/report/v1.pdf', 2)
  throwsClean(() => fromSpecificResource(target, doc, {resources: v1Resources}), 'unknown resource')
  throwsClean(() => fromSpecificResource({...target, source: `${SECRET}#page=2`}, doc, {resources}), 'unknown resource', [SECRET])
  throwsClean(() => fromSpecificResource(target, doc, {resources, page: 3}), 'invalid options')
})

test('selectors spanning resources or pages are rejected', () => {
  const target = toSpecificResource(ref, doc, {resources})
  const other = {...target, source: resources[0], selector: {type: 'TextPositionSelector', start: 0, end: 5}}
  throwsClean(() => fromSpecificResource([target, other], doc, {resources}), 'selector spans resources')
  throwsClean(() => fromSpecificResource({...target, source: [resources[0], resources[1]]}, doc, {resources}), 'selector spans resources')
  throwsClean(() => fromSpecificResource([target, target], doc, {resources}), 'invalid selector')
  assert.equal(fromSpecificResource([target], doc, {resources}).status, 'anchored')
  const range = {...target, selector: {type: 'RangeSelector', startSelector: target.selector[1], endSelector: target.selector[1]}}
  throwsClean(() => fromSpecificResource(range, doc, {resources}), 'unsupported selector')
})

test('malformed selectors are rejected with fixed messages', () => {
  const target = toSpecificResource(ref, doc, {resources})
  const [quote, position] = target.selector
  const cases = [
    [null, 'invalid selector'],
    [[], 'invalid selector'],
    [{...target, type: 'Annotation'}, 'invalid selector'],
    [{...target, source: ''}, 'invalid selector'],
    [{...target, source: {id: 7}}, 'invalid selector'],
    [{...target, selector: undefined}, 'invalid selector'],
    [{...target, selector: []}, 'invalid selector'],
    [{...target, selector: [quote, position, quote]}, 'invalid selector'],
    [{...target, selector: [quote, {...quote}]}, 'invalid selector'],
    [{...target, selector: {...quote, exact: '  '}}, 'invalid selector'],
    [{...target, selector: {...quote, exact: '\udc00'}}, 'invalid selector'],
    [{...target, selector: {...quote, prefix: 5}}, 'invalid selector'],
    [{...target, selector: {...position, start: 4, end: 4}}, 'invalid selector'],
    [{...target, selector: {...position, start: -1}}, 'invalid selector'],
    [{...target, selector: {...position, end: 7.5}}, 'invalid selector'],
    [{...target, selector: {...position, start: '6'}}, 'invalid selector'],
    [{...target, selector: {type: 'XPathSelector', value: '/p[2]'}}, 'unsupported selector'],
    [{...target, selector: {...quote, refinedBy: position}}, 'unsupported selector'],
    [{...target, state: {type: 'TimeState', sourceDate: '2026-01-01T00:00:00Z'}}, 'unsupported selector'],
    [{...target, selector: {...position, end: 99}}, 'invalid coordinates'],
  ]
  for (const [value, message] of cases) throwsClean(() => fromSpecificResource(value, doc, {resources}), message, [SECRET])
  // A UTF-16 offset inside a surrogate pair is an invalid boundary.
  const split = {...target, selector: {type: 'TextPositionSelector', start: 7, end: 12}}
  throwsClean(() => fromSpecificResource(split, doc, {resources, unit: 'utf-16'}), 'invalid coordinates')
  // A position that selects only white space cannot become an anchor.
  throwsClean(() => fromSpecificResource({...target, selector: {type: 'TextPositionSelector', start: 7, end: 8}}, doc, {resources}), 'invalid range')
})

test('resource lists and exports are validated', () => {
  for (const bad of [undefined, null, [resources[0]], [resources[0], resources[0]], ['a', ' '], ['a b', 'c'], 'x']) {
    throwsClean(() => toSpecificResource(ref, doc, {resources: bad}), 'invalid resources')
  }
  throwsClean(() => pageResources('https://example.org/x#frag', 2), 'invalid resources')
  throwsClean(() => pageResources('https://example.org/x', 0), 'invalid resources')
  throwsClean(() => toSpecificResource({...ref, version: '1'}, doc, {resources}), 'version mismatch')
  throwsClean(() => toSpecificResource(ref, {...doc, pages: ['Cover', 'changed']}, {resources}), 'stale anchor')
  throwsClean(() => toSpecificResource(ref, {...doc, scope: SECRET}, {resources}), 'wrong document', [SECRET])
  throwsClean(() => toSpecificResource(ref, doc, {resources, includeContext: 1}), 'invalid options')
  throwsClean(() => toSpecificResource(ref, doc, {resources, maxContextChars: 1001}), 'invalid options')
  throwsClean(() => toSpecificResource(ref, doc, {resources, extra: true}), 'invalid options')
  assert.equal(W3C_CONTEXT, 'http://www.w3.org/ns/anno.jsonld')
})

test('offset helpers convert between code points and UTF-16 code units', () => {
  const text = 'a😀e\u0301🧪'
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(n => toUtf16Offset(text, n)), [0, 1, 3, 4, 5, 7])
  assert.deepEqual([0, 1, 3, 4, 5, 7].map(n => toCodePointOffset(text, n)), [0, 1, 2, 3, 4, 5])
  throwsClean(() => toCodePointOffset(text, 2), 'invalid coordinates')
  throwsClean(() => toUtf16Offset(text, 6), 'invalid coordinates')
  throwsClean(() => toUtf16Offset('\ud800', 0), 'invalid coordinates')
  throwsClean(() => toUtf16Offset(text, -1), 'invalid coordinates')
})

test('inputs stay frozen and unchanged', () => {
  const options = deepFreeze({resources, unit: 'utf-16', includeContext: true, maxContextChars: 2})
  const readBack = deepFreeze({resources, unit: 'utf-16', page: 2})
  const checks = [unchanged(ref), unchanged(doc), unchanged(options), unchanged(readBack)]
  const target = deepFreeze(toSpecificResource(ref, doc, options))
  const back = fromSpecificResource(target, doc, readBack)
  assert.equal(back.status, 'anchored')
  // Export-only options are not silently accepted on import.
  throwsClean(() => fromSpecificResource(target, doc, options), 'invalid options')
  for (const check of checks) check()
  assert.notEqual(back.anchor, ref)
})

test('property: seeded round trips in both units match a native UTF-16 oracle (500 cases)', () => {
  const next = rng(0x5a05)
  for (let n = 0; n < 500; n++) {
    const pages = [randomText(next, 14), randomText(next, 14)]
    const page = next.int(1, 2)
    const chars = Array.from(pages[page - 1])
    const start = next.int(0, chars.length - 1)
    const end = next.int(start + 1, chars.length)
    if (!chars.slice(start, end).join('').trim()) continue
    const source = {scope: 's', id: 'i', version: '1', pages}
    const a = anchor(source, {page, start, end})
    const res = pageResources('urn:example:doc', 2)
    for (const unit of ['code-point', 'utf-16']) {
      const target = toSpecificResource(a, source, {resources: res, unit, includeContext: next() < 0.5, maxContextChars: 3})
      const [quote, position] = target.selector
      assert.equal(quote.exact, a.quote)
      if (unit === 'code-point') assert.deepEqual([position.start, position.end], [start, end])
      else assert.equal(pages[page - 1].slice(position.start, position.end), a.quote)
      assert.deepEqual(fromSpecificResource(JSON.parse(JSON.stringify(target)), source, {resources: res, unit}),
        {status: 'anchored', anchor: a})
    }
  }
})

// Minimized regressions from the cross-family adversarial review. Each one failed before its fix.

test('review regression: a UTF-16 position read as code points past the page end is a conflict when a quote is present', () => {
  const short = deepFreeze({scope: 's', id: 'd', version: '1', pages: ['Note: 🧪 cafe\u0301 😀']}) // 15 code points, 17 units
  const res = pageResources('urn:example:short', 1)
  const quoteRef = anchor(short, {page: 1, start: 6, end: 15})
  const utf16 = toSpecificResource(quoteRef, short, {resources: res, unit: 'utf-16'})
  assert.deepEqual(utf16.selector[1], {type: 'TextPositionSelector', start: 6, end: 17})
  // Before the fix: Error('invalid coordinates'), although the quote is present (docs/REQUIREMENTS.md ambiguous cases).
  assert.deepEqual(fromSpecificResource(utf16, short, {resources: res}), {status: 'conflict'})
  // The reverse mismatch: a position that splits a surrogate pair under the declared unit, with a quote, is a conflict.
  const astral = deepFreeze({scope: 's', id: 'd', version: '1', pages: ['😀😀x']})
  const split = {type: 'SpecificResource', source: res[0],
    selector: [{type: 'TextQuoteSelector', exact: '😀x'}, {type: 'TextPositionSelector', start: 1, end: 3}]}
  assert.deepEqual(fromSpecificResource(split, astral, {resources: res, unit: 'utf-16'}), {status: 'conflict'})
  assert.deepEqual(fromSpecificResource(split, astral, {resources: res}), {status: 'anchored',
    anchor: {scope: 's', id: 'd', version: '1', page: 1, start: 1, end: 3, quote: '😀x'}})
  // Without a quote there is no evidence to compare, so an unreadable position still throws.
  throwsClean(() => fromSpecificResource({...utf16, selector: utf16.selector[1]}, short, {resources: res}), 'invalid coordinates')
  throwsClean(() => fromSpecificResource({...split, selector: split.selector[1]}, astral, {resources: res, unit: 'utf-16'}),
    'invalid coordinates')
})

test('review regression: sparse target arrays and repeated source arrays are invalid selectors, not spans', () => {
  const target = toSpecificResource(ref, doc, {resources})
  const selector = Object.setPrototypeOf(Array(2), target.selector)
  throwsClean(() => fromSpecificResource({...target, selector}, doc, {resources}), 'invalid selector')
  throwsClean(() => fromSpecificResource({...target, purpose: Object.setPrototypeOf(Array(1), ['linking'])}, doc, {resources}), 'invalid selector')
  throwsClean(() => fromSpecificResource(target, doc, {resources: Object.setPrototypeOf(Array(resources.length), resources)}), 'invalid resources')
  // Before the fix: 'selector spans resources', because Array#map skipped the hole.
  throwsClean(() => fromSpecificResource([target, ,], doc, {resources}), 'invalid selector') // eslint-disable-line no-sparse-arrays
  throwsClean(() => fromSpecificResource([, target], doc, {resources}), 'invalid selector') // eslint-disable-line no-sparse-arrays
  throwsClean(() => fromSpecificResource([,], doc, {resources}), 'invalid selector') // eslint-disable-line no-sparse-arrays
  throwsClean(() => fromSpecificResource({...target, source: [resources[1], resources[1]]}, doc, {resources}), 'invalid selector')
  throwsClean(() => fromSpecificResource({...target, source: [resources[1], ,]}, doc, {resources}), 'invalid selector') // eslint-disable-line no-sparse-arrays
  throwsClean(() => fromSpecificResource({...target, source: [{id: resources[0]}, resources[1]]}, doc, {resources}),
    'selector spans resources')
})

test('review regression: inherited fields never pass the selector allowlist, and each field is read once', () => {
  const page = deepFreeze({scope: 's', id: 'd', version: '1', pages: ['Hello world']})
  const res = pageResources('urn:example:hello', 1)
  // Before the fix this returned {status: 'missing'}: Object.keys() saw no 'refinedBy' and the lone-surrogate prefix
  // was read through the prototype without validation.
  const inherited = Object.create({type: 'TextQuoteSelector', exact: 'Hello', prefix: '\ud800',
    refinedBy: {type: 'TextPositionSelector', start: 0, end: 5}})
  throwsClean(() => fromSpecificResource({type: 'SpecificResource', source: res[0], selector: inherited}, page, {resources: res}),
    'invalid selector')
  const resourceProto = Object.create({type: 'SpecificResource', source: res[0], selector: {type: 'TextQuoteSelector', exact: 'Hello'}})
  throwsClean(() => fromSpecificResource(resourceProto, page, {resources: res}), 'invalid selector')
  throwsClean(() => fromSpecificResource({type: 'SpecificResource', source: Object.create({id: res[0]}),
    selector: {type: 'TextQuoteSelector', exact: 'Hello'}}, page, {resources: res}), 'invalid selector')
  throwsClean(() => fromSpecificResource({type: 'SpecificResource', source: res[0], selector: {type: 'TextQuoteSelector',
    exact: 'Hello'}}, page, Object.create({resources: res})), 'invalid options')
  throwsClean(() => toSpecificResource(anchor(page, {page: 1, start: 0, end: 5}), page, Object.create({resources: res})),
    'invalid options')
  // Null-prototype objects are plain data (for example from Object.create(null) or some parsers) and are accepted.
  const bare = Object.assign(Object.create(null), {type: 'SpecificResource', source: res[0],
    selector: Object.assign(Object.create(null), {type: 'TextQuoteSelector', exact: 'Hello'})})
  assert.equal(fromSpecificResource(bare, page, {resources: res}).status, 'anchored')
  // An accessor is read once, so a value cannot change between validation and use. Before the fix the anchor
  // carried start '0' (a string) although validation had seen the number 0.
  let reads = 0
  const flip = {type: 'TextPositionSelector', end: 5, get start() { return reads++ ? '0' : 0 }}
  const out = fromSpecificResource({type: 'SpecificResource', source: res[0], selector: flip}, page, {resources: res})
  assert.deepEqual(out, {status: 'anchored', anchor: {scope: 's', id: 'd', version: '1', page: 1, start: 0, end: 5, quote: 'Hello'}})
  assert.equal(reads, 1)
})

test('review regression: source objects and SpecificResource metadata are validated, not ignored', () => {
  const target = toSpecificResource(ref, doc, {resources})
  const quote = target.selector[0]
  const reject = [
    // Before the fix all of these returned {status: 'anchored'}.
    [{...target, source: {id: resources[1], state: {type: 'TimeState'}}}, 'unsupported selector'],
    [{...target, source: {id: resources[1], unknownKey: 123}}, 'unsupported selector'],
    [{...target, source: {id: resources[1], selector: quote}}, 'unsupported selector'],
    [{...target, source: {id: resources[1], language: '\ud800'}}, 'invalid selector'],
    [{...target, source: {id: resources[1], type: 7}}, 'invalid selector'],
    [{...target, id: 12345}, 'invalid selector'],
    [{...target, id: 'urn:has space'}, 'invalid selector'],
    [{...target, purpose: '\ud800'}, 'invalid selector'],
    [{...target, purpose: []}, 'invalid selector'],
    [{...target, purpose: ['tagging', 5]}, 'invalid selector'],
    [{...target, styleClass: ' '}, 'invalid selector'],
    [{...target, '@context': 42}, 'invalid selector'],
    [{...target, '@context': [W3C_CONTEXT, 'not an iri']}, 'invalid selector'],
    [{...target, '@context': {'@vocab': 'urn:x:'}}, 'unsupported selector'],
    [{...target, selector: [{...quote, id: {bad: true}}, target.selector[1]]}, 'invalid selector'],
    [{...target, selector: [quote, {...target.selector[1], id: ''}]}, 'invalid selector'],
  ]
  for (const [value, message] of reject) throwsClean(() => fromSpecificResource(value, doc, {resources}), message, [SECRET])
  // Valid descriptive metadata (W3C: 0 or more purposes and styleClasses; a described source) is accepted and ignored.
  const described = {...target, '@context': W3C_CONTEXT, id: 'urn:example:target:1', purpose: ['tagging', 'describing'],
    styleClass: 'highlight', source: {id: resources[1], type: 'Text', format: 'application/pdf', language: ['en']},
    selector: [{...quote, id: 'urn:example:quote:1'}, {...target.selector[1], id: 'urn:example:position:1'}]}
  assert.deepEqual(fromSpecificResource(described, doc, {resources}), {status: 'anchored', anchor: ref})
})

test('review regression: quote-only import is linear and stops at the second match (40 000 code points, 15 000 of prefix)', () => {
  const page = {scope: 's', id: 'd', version: '1', pages: ['a'.repeat(40000)]}
  const res = pageResources('urn:example:long', 1)
  const target = {type: 'SpecificResource', source: res[0], selector: {type: 'TextQuoteSelector', exact: 'a', prefix: 'a'.repeat(15000)}}
  const started = performance.now()
  assert.deepEqual(fromSpecificResource(target, page, {resources: res}), {status: 'ambiguous'})
  const elapsed = performance.now() - started
  // Before the fix: about 2300 ms on an Apple M5 Pro (every occurrence collected, prefix sliced per occurrence).
  assert.ok(elapsed < 1000, `quote-only import took ${Math.round(elapsed)} ms`)
  const unique = {...target, selector: {...target.selector, suffix: 'b'}}
  assert.deepEqual(fromSpecificResource(unique, {...page, pages: [`${'a'.repeat(39999)}b`]}, {resources: res}),
    {status: 'anchored', anchor: {scope: 's', id: 'd', version: '1', page: 1, start: 39998, end: 39999, quote: 'a'}})
})

test('property: quote-only import with prefix and suffix agrees with a brute-force code point oracle (seeded, 600 cases)', () => {
  const next = rng(0x5a15)
  const res = pageResources('urn:example:oracle', 1)
  const piece = (chars, max) => {
    const from = next.int(0, chars.length)
    return chars.slice(from, Math.min(chars.length, from + next.int(0, max))).join('')
  }
  for (let n = 0; n < 600; n++) {
    const text = randomText(next, 16)
    const chars = Array.from(text)
    const exact = next() < 0.8 ? piece(chars, 3) : randomText(next, 2)
    if (!exact.trim()) continue
    const selector = {type: 'TextQuoteSelector', exact}
    if (next() < 0.6) selector.prefix = next() < 0.8 ? piece(chars, 3) : randomText(next, 2)
    if (next() < 0.6) selector.suffix = next() < 0.8 ? piece(chars, 3) : randomText(next, 2)
    const q = Array.from(exact)
    const p = Array.from(selector.prefix ?? '')
    const s = Array.from(selector.suffix ?? '')
    const hits = []
    for (let k = 0; k + q.length <= chars.length; k++) {
      const at = (list, offset) => list.every((c, j) => chars[offset + j] === c)
      if (at(q, k) && k >= p.length && at(p, k - p.length) && k + q.length + s.length <= chars.length && at(s, k + q.length))
        hits.push(k)
    }
    const out = fromSpecificResource({type: 'SpecificResource', source: res[0], selector},
      {scope: 's', id: 'i', version: '1', pages: [text]}, {resources: res})
    if (hits.length === 1) assert.deepEqual(out.anchor && [out.anchor.start, out.anchor.end], [hits[0], hits[0] + q.length])
    else assert.deepEqual(out, {status: hits.length ? 'ambiguous' : 'missing'})
  }
})
