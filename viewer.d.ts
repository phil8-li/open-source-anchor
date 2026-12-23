import type {Range} from './index.js'
import type {PdfExtraction, PdfPageSize} from './pdf.js'
export type OverlayRect = PdfPageSize & {x: number; y: number; approximated: boolean}
export function overlayRects(extraction: PdfExtraction, range: Range, scale?: number): OverlayRect[]
/** Use the same scale in overlayRects; crop and rotation come from the page. */
export function renderPdfPage<Canvas extends {width: number; height: number; getContext(type: '2d'): unknown},
  Viewport extends PdfPageSize>(page: {
    getViewport(options: {scale: number}): Viewport
    render(options: {canvas: NoInfer<Canvas>; viewport: Viewport}): {promise: Promise<unknown>}
  }, canvas: Canvas, scale?: number): Promise<PdfPageSize>
