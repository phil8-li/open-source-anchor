import type {ReactElement} from 'react'
import type {Range} from './index.js'
import type {PdfExtraction} from './pdf.js'
import type {ReviewViewerOptions} from './viewer.js'
export function HighlightOverlay(props: {extraction: PdfExtraction; range: Range; scale?: number}): ReactElement
export function ReviewViewer(props: ReviewViewerOptions & {className?: string}): ReactElement
