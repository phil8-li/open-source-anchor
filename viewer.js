// No PDF.js import: use a page proxy owned by the host and the same viewport scale as the overlay.
import {highlight} from './pdf.js'
import {fail} from './internal/text.js'
import {computeReviewState, createReviewViewer as mountReviewViewer, VIEWER_CSS} from './internal/viewer-ui.js'

export {computeReviewState, VIEWER_CSS}

function checkScale(scale) {
  if (!Number.isFinite(scale) || scale <= 0 || scale > 100) fail('invalid scale')
}

export function overlayRects(extraction, range, scale = 1) {
  checkScale(scale)
  const result = highlight(extraction, range)
  if (result.status !== 'highlighted') fail('page needs extraction')
  const w = result.size.width * scale, h = result.size.height * scale
  return result.boxes.filter(box => box.visibility !== 'hidden').map(({normalized: n, approximated}) => ({
    x: n.x * w, y: n.y * h, width: n.width * w, height: n.height * h, approximated,
  }))
}

export async function renderPdfPage(page, canvas, scale = 1) {
  checkScale(scale)
  try {
    const viewport = page.getViewport({scale})
    const {width, height} = viewport
    if (![width, height].every(n => Number.isFinite(n) && n > 0 && n <= 32768) || width * height > 32_000_000)
      fail('invalid viewport')
    canvas.width = Math.ceil(width)
    canvas.height = Math.ceil(height)
    const canvasContext = canvas.getContext('2d')
    if (!canvasContext) fail('missing canvas')
    await page.render({canvas, viewport}).promise
    return {width, height}
  } catch { fail('page rendering failed') }
}

export function createReviewViewer(container, options) {
  return mountReviewViewer(container, options, {overlayRects, renderPdfPage})
}
