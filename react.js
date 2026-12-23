import {createElement} from 'react'
import {overlayRects} from './viewer.js'

/** Mount in the same positioned container as the PDF canvas. Provide accessible review controls separately. */
export function HighlightOverlay({extraction, range, scale = 1}) {
  const rects = overlayRects(extraction, range, scale)
  return createElement('div', {'aria-hidden': true, style: {position: 'absolute', inset: 0, overflow: 'hidden',
    pointerEvents: 'none'}}, rects.map(({x, y, width, height, approximated}, i) =>
    createElement('span', {key: i, 'data-approximated': approximated, style: {position: 'absolute', left: x, top: y,
      width, height, background: 'rgba(255, 205, 28, 0.32)', outline: `1px ${approximated ? 'dashed' : 'solid'} #875300`}})))
}
