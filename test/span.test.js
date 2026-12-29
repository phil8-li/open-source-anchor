import assert from 'node:assert/strict'
import {test} from 'node:test'
import * as core from '../index.js'
import * as w3c from '../w3c.js'

const source = {scope: 'study', id: 'report', version: 'A', pages: ['pre🧭', '报告', 'end!']}
const resources = w3c.pageResources('https://example.org/report', 3)
const selection = {start: {page: 1, offset: 3}, end: {page: 3, offset: 3}}

test('graphemeSafe checks, but never rounds, code point boundaries', () => {
  for (const text of ['e\u0301', '🇨🇳', '👩🏽‍🔬', '🐈‍⬛']) {
    const doc = {...source, pages: [text]}
    const options = {resources: [resources[0]]}
    const ref = core.anchor(doc, {page: 1, start: 0, end: 1})
    assert.equal(w3c.toSpecificResource(ref, doc, options).selector[1].end, 1)
    assert.throws(() => w3c.toSpecificResource(ref, doc, {...options, graphemeSafe: true}), /^Error: split grapheme$/)
    const whole = core.anchor(doc, {...ref, end: Array.from(text).length})
    const out = w3c.toSpecificResource(whole, doc, {...options, unit: 'utf-16', graphemeSafe: true})
    assert.equal(out.selector[1].end, text.length)
  }
})

test('a span preserves exact page segments, never silently relocates and reports lossy input', () => {
  const span = core.anchorSpan(source, selection)
  assert.deepEqual(span.segments.map(s => s.quote), ['🧭', '报告', 'end'])
  const segments = Object.setPrototypeOf(Array(3), span.segments)
  assert.throws(() => core.resolveSpan({...span, segments}, source), /^Error: invalid anchor$/)
  assert.equal(core.resolveSpan(span, source).status, 'verified')
  assert.equal(core.resolveSpan(span, {...source, version: 'B'}).status, 'reviewRequired')
  assert.equal(core.resolveSpan(span, {...source, pages: ['pre🧭 plus', '报告', 'end!']}).status, 'conflict')
  for (const unit of ['code-point', 'utf-16']) {
    const options = {resources, unit}
    const list = JSON.parse(JSON.stringify(w3c.toSpecificResource(span, source, options)))
    assert.equal(list.type, 'List')
    assert.deepEqual(w3c.fromSpecificResource(list, source, options), {status: 'anchored', span, lossy: false, warnings: []})
    const items = Object.setPrototypeOf(Array(3), list.items)
    assert.equal(w3c.fromSpecificResource({...list, items}, source, options).status, 'unsupported')
    list.items.splice(1, 1)
    const result = w3c.fromSpecificResource(list, source, options)
    assert.equal(result.lossy, true)
    assert.equal(result.status, 'unsupported')
    assert.ok(result.warnings.length)
  }
  assert.throws(() => core.anchorSpan({...source, pages: ['pre🧭', '', 'end!']}, selection), /^Error: invalid range$/)
})

test('RangeSelector endpoints can only specify one resource; multi-page needs a List', () => {
  const ref = core.anchor(source, {page: 1, start: 3, end: 4})
  const range = w3c.toRangeSelector(ref, source, {resources})
  assert.equal(range.selector.type, 'RangeSelector')
  assert.deepEqual(w3c.fromRangeSelector(range, source, {resources}).anchor, ref)
  const unsupported = w3c.toRangeSelector(core.anchorSpan(source, selection), source, {resources})
  assert.equal(unsupported.status, 'unsupported')
  assert.equal(unsupported.lossy, true)
})
