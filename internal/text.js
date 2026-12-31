// Shared validation and Unicode helpers. Not a public entry point: package.json "exports" hides this file.
// Every error message is a fixed string. Never interpolate source text, quotes or caller identifiers.
//
// Inputs are read once into private snapshots, then validated and used from the snapshot only, so an accessor or a
// proxy cannot change a value between the check and its use. Two kinds of objects exist:
//   records        Source, Anchor, Range, PDF extraction parts. Any non-array object; fields may be inherited (0.1.0).
//   plain objects  anything checked against a key allowlist (options, confirmation choices, W3C selectors, PDF identity).
//                  The prototype must be Object.prototype or null and only own enumerable keys count, so an inherited
//                  key can neither hide from the allowlist nor supply a value.

/** Throw a fixed-message error. */
export function fail(message) {
  throw new Error(message)
}

export const isObject = value => value !== null && typeof value === 'object'
/** A non-array object. Fields may be inherited (Source, Anchor and Range accept class instances, as in 0.1.0). */
export const isRecord = value => isObject(value) && !Array.isArray(value)
/** An object literal, JSON.parse output or null-prototype object: no other prototype can supply keys. */
export function isPlainObject(value) {
  if (!isRecord(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Own enumerable fields of a plain object, copied once into a null-prototype snapshot (each getter runs once), or
 * undefined when the value is not a plain object. Reads from the snapshot never reach Object.prototype.
 */
export const ownFields = value => (isPlainObject(value) ? Object.assign(Object.create(null), value) : undefined)

// Read only own indexed values, once. Array methods can skip holes and iterators can supply missing values.
// Snapshot a record before the next index can reuse it.
export function denseCopy(value, expectedLength, read) {
  if (!Array.isArray(value)) return null
  const copy = []
  const length = value.length
  if (!Number.isSafeInteger(length) || length < 0 || (expectedLength !== undefined && length !== expectedLength)) return null
  for (let i = 0; i < length; i++) {
    if (!Object.hasOwn(value, i)) return null
    copy.push(read ? read(value[i], i) : value[i])
  }
  return copy
}

/** Keys of a snapshot are all in the allowed set. */
export const keysWithin = (fields, allowed) => Object.keys(fields).every(key => allowed.has(key))

/** A non-blank, well-formed string (the core rule for scope, id, version and quotes). */
export const isText = value => typeof value === 'string' && value.trim().length > 0 && value.isWellFormed()

/** A well-formed string that may be empty. */
export const isWellFormedString = value => typeof value === 'string' && value.isWellFormed()

export const isSafeInteger = Number.isSafeInteger

/** An OCR confidence. */
export const isScore = value => Number.isFinite(value) && value >= 0 && value <= 1

/** Validate a core Source and return a snapshot {scope, id, version, pages}, each field read once. 'invalid document'. */
export function readSource(doc) {
  if (!isRecord(doc)) fail('invalid document')
  const {scope, id, version, pages: list} = doc
  const pages = denseCopy(list) ?? []
  if (![scope, id, version].every(isText) || !pages.length || !pages.every(isWellFormedString)) fail('invalid document')
  return {scope, id, version, pages}
}

/**
 * Validate an anchor against an already read source and return a snapshot, each field read once, in the order the core
 * resolver has always used: 'wrong document' for scope or ID substitution first, then 'invalid anchor'.
 */
export function readAnchor(ref, doc) {
  if (!isRecord(ref)) fail('invalid anchor')
  const {scope, id, version, page, start, end, quote} = ref
  if (scope !== doc.scope || id !== doc.id) fail('wrong document')
  if (!isText(quote) || !isText(version) || ![page, start, end].every(isSafeInteger) || page < 1 || start < 0 ||
    end - start !== codePointLength(quote)) fail('invalid anchor')
  return {scope, id, version, page, start, end, quote}
}

/** Number of Unicode code points in a well-formed string. */
export function codePointLength(text) {
  let n = 0
  for (const _ of text) n++
  return n
}

/** Code points [start, end) of text, joined. Out-of-range ends are clamped like Array#slice. */
export function sliceCodePoints(text, start, end) {
  return Array.from(text).slice(start, end).join('')
}

/** UTF-16 index of a code point offset, or -1 when the offset is past the end of the text. */
export function codePointToUtf16(text, offset) {
  let cp = 0
  let u16 = 0
  while (cp < offset) {
    if (u16 >= text.length) return -1
    u16 += text.codePointAt(u16) > 0xffff ? 2 : 1
    cp++
  }
  return u16
}

/** Code point offset of a UTF-16 index, or -1 when the index is past the end or splits a surrogate pair. */
export function utf16ToCodePoint(text, index) {
  if (index > text.length) return -1
  let cp = 0
  let u16 = 0
  while (u16 < index) {
    u16 += text.codePointAt(u16) > 0xffff ? 2 : 1
    cp++
  }
  return u16 === index ? cp : -1
}

/** UTF-16 code unit offset of a code point offset in text. Throws 'invalid coordinates'. */
export function toUtf16Offset(text, codePointOffset) {
  const u16 = isWellFormedString(text) && isSafeInteger(codePointOffset) && codePointOffset >= 0
    ? codePointToUtf16(text, codePointOffset) : -1
  if (u16 < 0) fail('invalid coordinates')
  return u16
}

/** Code point offset of a UTF-16 code unit offset in text. Throws 'invalid coordinates' inside a surrogate pair. */
export function toCodePointOffset(text, utf16Offset) {
  const cp = isWellFormedString(text) && isSafeInteger(utf16Offset) && utf16Offset >= 0
    ? utf16ToCodePoint(text, utf16Offset) : -1
  if (cp < 0) fail('invalid coordinates')
  return cp
}

/**
 * Every exact occurrence of quote in text, overlapping ones included, in order, as code point offsets.
 * Stops after `limit` hits so a pathological page cannot make the call unbounded. Work is linear in the text.
 * @returns {{starts: number[], more: boolean}} more is true when another occurrence exists past the limit
 */
export function findOccurrences(text, quote, limit) {
  const starts = []
  let u16 = 0 // UTF-16 position already converted
  let cp = 0 // code points before u16
  let at = text.indexOf(quote)
  while (at >= 0) {
    if (starts.length === limit) return {starts, more: true}
    while (u16 < at) {
      u16 += text.codePointAt(u16) > 0xffff ? 2 : 1
      cp++
    }
    starts.push(cp)
    at = text.indexOf(quote, at + 1)
  }
  return {starts, more: false}
}

/**
 * Read an options bag. Unknown keys are rejected so a typo never silently widens the output.
 * @param {unknown} options caller value (undefined means defaults); must be a plain object
 * @param {Record<string, (value: unknown) => boolean>} schema key -> validator
 * @param {Record<string, unknown>} defaults
 * @param {string} message fixed error message
 * @returns a null-prototype object with the defaults and the given values
 */
export function readOptions(options, schema, defaults, message = 'invalid options') {
  const out = Object.assign(Object.create(null), defaults)
  if (options === undefined) return out
  const given = ownFields(options)
  if (!given) fail(message)
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(schema, key)) fail(message)
    const value = given[key]
    if (value === undefined) continue
    if (!schema[key](value)) fail(message)
    out[key] = value
  }
  return out
}

/** Validator factory for an integer option within [min, max]. */
export const intWithin = (min, max) => value => isSafeInteger(value) && value >= min && value <= max

/** Bounded context around [start, end) on one page, counted in code points. */
export function contextAround(chars, start, end, max) {
  const from = Math.max(0, start - max)
  const to = Math.min(chars.length, end + max)
  return {
    prefix: chars.slice(from, start).join(''),
    suffix: chars.slice(end, to).join(''),
    prefixTruncated: from > 0,
    suffixTruncated: to < chars.length,
  }
}

// ---- Text that cannot be what the page shows ----

// Controls (TAB, LF and CR apart), U+FFFD and noncharacters. PDF.js returns them for a glyph whose character is not known.
const UNREADABLE = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ufffd\p{Noncharacter_Code_Point}]/u
// A private-use character alone is often a bullet or an icon. Inside a word it stands for a letter that nobody can know.
const PRIVATE_IN_WORD = /[\ue000-\uf8ff][\ue000-\uf8ff\p{L}\p{N}]|[\p{L}\p{N}][\ue000-\uf8ff]/u
// Vowel signs and viramas of the Indic scripts and Sinhala. In reading order each one follows a letter or a mark.
const INDIC_SIGNS = '\u093a\u093b\u093e-\u094c\u094d-\u094f\u0955-\u0957\u0962\u0963' + // Devanagari
  '\u09be-\u09c4\u09c7\u09c8\u09cb-\u09cd\u09d7\u09e2\u09e3' + // Bengali
  '\u0a3e-\u0a42\u0a47\u0a48\u0a4b-\u0a4d' + // Gurmukhi
  '\u0abe-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acd\u0ae2\u0ae3' + // Gujarati
  '\u0b3e-\u0b44\u0b47\u0b48\u0b4b-\u0b4d\u0b55-\u0b57\u0b62\u0b63' + // Oriya
  '\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcd\u0bd7' + // Tamil
  '\u0c3e-\u0c44\u0c46-\u0c48\u0c4a-\u0c4d\u0c55\u0c56\u0c62\u0c63' + // Telugu
  '\u0cbe-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccd\u0cd5\u0cd6\u0ce2\u0ce3' + // Kannada
  '\u0dca\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf\u0df2\u0df3' // Sinhala
const MALAYALAM_SIGNS = '\u0d3b\u0d3c\u0d3e-\u0d44\u0d46-\u0d48\u0d4a-\u0d4d\u0d57\u0d62\u0d63'
// A dotted circle, a no-break space and the joiners carry a sign on purpose. Malayalam also writes endings onto numbers: 15-ാം.
const STRAY_SIGN = new RegExp(`(?<![\\p{L}\\p{M}\\u25cc\\u00a0\\u200c\\u200d])(?:[${INDIC_SIGNS}]|(?<!\\p{Nd}[-\\u2010\\u2011]?)[${MALAYALAM_SIGNS}])`, 'u')

/** A character that no reader can see: the text of this glyph or text item is not what the page shows. */
export const isUnreadable = text => UNREADABLE.test(text) || (text.length > 1 && PRIVATE_IN_WORD.test(text))
/** Indic text in drawing order, or with other characters in place of its letters. */
export const hasStraySign = text => STRAY_SIGN.test(text)

// The scripts that PDF.js turns around, character by character. (It treats U+FB1D to U+FB4F as left-to-right.)
const RTL_LETTER = /(?=\p{L})[\u0590-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/u
/** One glyph with two or more different right-to-left letters, such as lam-alef. PDF.js swaps them. */
export const isSwappedLigature = text => text.length > 1 && new Set(Array.from(text).filter(c => RTL_LETTER.test(c))).size > 1
