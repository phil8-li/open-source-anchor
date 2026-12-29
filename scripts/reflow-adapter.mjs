// Adapter wiring open-source-anchor reflow relocation to scripts/eval-reflow.mjs.
// Run from checkout root: node scripts/eval-reflow.mjs scripts/reflow-adapter.mjs --pdf --details
import {relocateReflow} from '../index.js'
import {relocatePdfReflow} from '../pdf.js'

export function suggest({ref, origin, doc, unreadPages, extraction, originExtraction}) {
  if (!extraction) return relocateReflow(ref, doc, {origin, unreadPages})
  const {scope, id, version} = doc
  return relocatePdfReflow(ref, extraction, {scope, id, version}, {originExtraction})
}
