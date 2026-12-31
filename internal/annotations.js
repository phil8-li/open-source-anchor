// Text that a reader sees in an annotation (a form field, a note, a stamp) although PDF.js gives no operator for it: the
// field or note has no appearance, or an old one, and readers draw the text from the entries. By default the text is only
// tested, never kept or returned. With `wantText` it is returned beside the page text, never inside it.

import {denseCopy, fail, isText} from './text.js'
import {inRange} from './glyphs.js'

const entries = (value, read) => denseCopy(value, undefined, read) ?? fail('invalid extraction')
const copyField = value => Array.isArray(value) ? entries(value, copyField) : value

// Hidden and NoView (ISO 32000-1, 12.5.3): not shown on the screen.
const NOT_SHOWN = 2 | 32
// For these, `Contents` describes the annotation for assistive technology. PDF/UA asks for it on every link.
const DESCRIBED = ['Link', 'Widget']
const REDACT = 26 // PDF.js AnnotationType. 12 is a strikeout.

const hasText = value => (Array.isArray(value) ? value.some(hasText) : typeof value === 'string' && value.trim() !== '')

/** A check box or radio button that is on. PDF.js gives no `buttonValue` for a radio button without pictures. */
const isOn = (own, fieldValue) => hasText(fieldValue) && fieldValue !== 'Off' && ((own ?? null) === null || own === fieldValue)

/** The entries of a menu or a list: {label, chosen}. A menu shows the chosen entry, a list shows all of them. No value chooses nothing. */
const choices = (combo, options, fieldValue) => entries(options ?? [], option => {
  const {exportValue} = option
  const chosen = (exportValue ?? null) !== null && [fieldValue].flat().includes(exportValue)
  return {chosen, label: !combo || chosen ? copyField(option.displayValue) : null}
})

const texts = value => [value].flat(Infinity).filter(hasText)

function readRect(value) {
  const list = denseCopy(value, 4)
  if (!list?.every(inRange)) return undefined
  const [x1, y1, x2, y2] = list
  return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]
}

/**
 * Read one annotation. Each entry is read once. `shows` says that it shows text; `note` is that text, when it is asked for.
 * The author (`titleObj`), the field name and the description of a field are never read. A password is never returned.
 */
function readAnnotation(annotation, wantText) {
  const {subtype, annotationType, annotationFlags, hasAppearance, checkBox, radioButton, pushButton, contentsObj, richText} = annotation
  if (annotationFlags & NOT_SHOWN) return {shows: false, note: null}
  // What a redaction covers, or writes over the page, is not in the entries. This is a warning, not a proof.
  if (subtype === 'Redact' || annotationType === REDACT) return {shows: true, note: null}
  const stamp = subtype === 'Stamp' && Boolean(hasAppearance)
  const fieldValue = copyField(annotation.fieldValue)
  if (checkBox || radioButton) {
    const shows = isOn(checkBox ? annotation.exportValue : annotation.buttonValue, fieldValue)
    return {shows, note: wantText && shows ? readNote(annotation, subtype, fieldValue) : null}
  }
  // Without an appearance readers write the caption of a button and the name of a stamp. PDF.js does not give either.
  const unnamed = (pushButton || subtype === 'Stamp') && !hasAppearance
  const known = unnamed || hasText(fieldValue)
  if (known && (!wantText || pushButton)) return {shows: true, stamp, note: null}
  let list, comment
  try {
    list = choices(annotation.combo, annotation.options, fieldValue)
    comment = DESCRIBED.includes(subtype) ? [] : [copyField(contentsObj?.str), copyField(richText?.str)]
  } catch (error) {
    if (!known) throw error
    return {shows: true, stamp, note: undefined} // only the note needed them
  }
  const shows = known || list.some(({label}) => hasText(label)) || hasText(comment)
  if (!wantText) return {shows, stamp}
  const chosen = list.filter(entry => entry.chosen).map(({label}) => label)
  return {shows, stamp, note: pushButton ? null : readNote(annotation, subtype,
    [chosen, fieldValue, ...comment].find(hasText), fieldValue === undefined || fieldValue === null)}
}

/** An annotation that cannot be read counts as one that shows text. It says nothing about the other ones. */
function readSafely(annotation, wantText) {
  try { return readAnnotation(annotation, wantText) } catch { return {shows: true, stamp: false, note: undefined} }
}

/** The option must not change what the page is worth, so an entry that only the text needs cannot fail the coverage check. */
function readNote(annotation, subtype, found, unset = false) {
  try {
    if (subtype === 'Popup' || annotation.password) return null // a popup repeats the comment of its parent
    let list = texts(found)
    if (!list.length && !DESCRIBED.includes(subtype)) list = texts(copyField(annotation.contents))
    if (!list.length && unset) list = texts(copyField(annotation.defaultFieldValue))
    if (!list.length) return null
    const rect = readRect(annotation.rect)
    return {kind: isText(subtype) ? subtype : 'Unknown', text: list.join('\n').toWellFormed(), ...(rect ? {rect} : {})}
  } catch { return undefined }
}

/**
 * showsText: an annotation of this page shows text. Also true when the page has annotations that cannot be read.
 * drawnStamp: a visible stamp has a picture, which can hold drawn letters.
 * notes: with `wantText`, [{kind, text, rect}]; null when the entries could not be read, so nobody takes it for "none".
 */
export async function readAnnotations(page, wantText = false) {
  try {
    const {getAnnotations} = page
    if (getAnnotations == null) return {showsText: false, drawnStamp: false, notes: []} // a host's own page object without this evidence
    // 'any' also gives an annotation that PDF.js does not draw because its QuadPoints are not valid.
    // Anything but a dense list throws here.
    const list = entries(await Reflect.apply(getAnnotations, page, [{intent: 'any'}]), annotation => readSafely(annotation, wantText))
    const notes = list.map(({note}) => note)
    return {showsText: list.some(({shows}) => shows), drawnStamp: list.some(({stamp}) => stamp === true),
      notes: notes.includes(undefined) && wantText ? null : notes.filter(Boolean)}
  } catch { return {showsText: true, drawnStamp: false, notes: null} }
}
