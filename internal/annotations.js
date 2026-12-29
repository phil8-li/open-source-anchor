// Text that a reader sees in an annotation (a form field, a note, a stamp) although PDF.js gives no operator for it: the
// field or note has no appearance, or an old one, and readers draw the text from the entries. The text is only tested, never
// kept or returned.

import {denseCopy, fail} from './text.js'

const entries = (value, read) => denseCopy(value, undefined, read) ?? fail('invalid extraction')
const copyField = value => Array.isArray(value) ? entries(value, copyField) : value

// Hidden and NoView (ISO 32000-1, 12.5.3): not shown on the screen.
const NOT_SHOWN = 2 | 32
// For these, `Contents` describes the annotation for assistive technology. PDF/UA asks for it on every link.
const DESCRIBED = ['Link', 'Widget']

const hasText = value => (Array.isArray(value) ? value.some(hasText) : typeof value === 'string' && value.trim() !== '')

/** A check box or radio button that is on. PDF.js gives no `buttonValue` for a radio button without pictures. */
function isOn({exportValue, buttonValue}, checkBox, fieldValue) {
  const own = checkBox ? exportValue : buttonValue
  return hasText(fieldValue) && fieldValue !== 'Off' && ((own ?? null) === null || own === fieldValue)
}

/** The labels a menu or a list shows. A menu shows the chosen entry, a list shows all of them. */
const labels = ({combo, options}, fieldValue) =>
  entries(options ?? [], option => !combo || [fieldValue].flat().includes(option.exportValue)
    ? copyField(option.displayValue) : null)

function showsText(annotation) {
  const {subtype, annotationFlags, hasAppearance, checkBox, radioButton, pushButton, contentsObj, richText} = annotation
  if (annotationFlags & NOT_SHOWN) return false
  const fieldValue = copyField(annotation.fieldValue)
  if (checkBox || radioButton) return isOn(annotation, checkBox, fieldValue)
  // Without an appearance readers write the caption of a button and the name of a stamp. PDF.js does not give either.
  if ((pushButton || subtype === 'Stamp') && !hasAppearance) return true
  return hasText(fieldValue) || hasText(labels(annotation, fieldValue)) ||
    (!DESCRIBED.includes(subtype) && (hasText(copyField(contentsObj?.str)) || hasText(copyField(richText?.str))))
}

/** Does an annotation of this page show text? Also true when the page has annotations that cannot be read. */
export async function annotationsShowText(page) {
  try {
    const {getAnnotations} = page
    if (getAnnotations == null) return false // a host's own page object without this evidence
    // 'any' also gives an annotation that PDF.js does not draw because its QuadPoints are not valid.
    // Anything but a list of objects throws here.
    return entries(await Reflect.apply(getAnnotations, page, [{intent: 'any'}]), showsText).some(Boolean)
  } catch { return true }
}
