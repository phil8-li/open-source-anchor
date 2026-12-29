import {createElement, useEffect, useRef, useState} from 'react'
import {computeReviewState, createReviewViewer, overlayRects} from './viewer.js'

/** Mount in the same positioned container as the PDF canvas. Provide accessible review controls separately. */
export function HighlightOverlay({extraction, range, scale = 1}) {
  const rects = overlayRects(extraction, range, scale)
  return createElement('div', {'aria-hidden': true, style: {position: 'absolute', inset: 0, overflow: 'hidden',
    pointerEvents: 'none'}}, rects.map(({x, y, width, height, approximated}, i) =>
    createElement('span', {key: i, 'data-approximated': approximated, style: {position: 'absolute', left: x, top: y,
      width, height, background: 'rgba(255, 205, 28, 0.32)', outline: `1px ${approximated ? 'dashed' : 'solid'} #875300`}})))
}

function ssrSummary(options) {
  if (!options?.extraction || !options?.document || !options?.quotes) return null
  try {
    return computeReviewState({
      extraction: options.extraction,
      document: options.document,
      quotes: options.quotes,
      ...(options.decisions !== undefined ? {decisions: options.decisions} : {}),
      ...(options.maxCandidates !== undefined ? {maxCandidates: options.maxCandidates} : {}),
    })
  } catch {
    return null
  }
}

/** SSR-safe React wrapper around createReviewViewer. Renders a static accessible shell until hydrated. */
export function ReviewViewer({className, ...options}) {
  const [mounted, setMounted] = useState(false)
  const containerRef = useRef(null)
  const handleRef = useRef(null)
  const justMountedRef = useRef(false)
  const optionsRef = useRef(options)
  optionsRef.current = options

  useEffect(() => { setMounted(true) }, [])

  useEffect(() => {
    if (!mounted || !containerRef.current) return
    const handle = createReviewViewer(containerRef.current, optionsRef.current)
    handleRef.current = handle
    justMountedRef.current = true
    return () => {
      handleRef.current = null
      justMountedRef.current = false
      handle.destroy()
    }
  }, [mounted])

  useEffect(() => {
    if (!mounted || !handleRef.current) return
    if (justMountedRef.current) { justMountedRef.current = false; return }
    // React props replace omitted callbacks even when the document stays open.
    handleRef.current.update({onConfirm: undefined, onReject: undefined, onReopen: undefined,
      onRequestOcr: undefined, renderPage: undefined, ...options})
  })

  if (mounted) {
    return createElement('div', {
      ref: containerRef,
      className: className ? `osa-viewer-host ${className}` : 'osa-viewer-host',
    })
  }

  const state = ssrSummary(options)
  const unread = state?.unreadPages.length ?? 0
  return createElement('div', {
    className: className ? `osa-viewer-host osa-viewer-ssr ${className}` : 'osa-viewer-host osa-viewer-ssr',
    role: 'region',
    'aria-label': 'PDF quotation review',
    'data-osa-theme': options.theme ?? 'auto',
  }, state
    ? [
      createElement('p', {key: 'meta'}, `${state.document.id} (v${state.document.version}) · ${state.pageCount} ${state.pageCount === 1 ? 'page' : 'pages'} · ${state.coverage} coverage`),
      unread > 0 ? createElement('p', {key: 'unread', role: 'status'}, `${unread} ${unread === 1 ? 'page is' : 'pages are'} not fully read. Uniqueness cannot be proven.`) : null,
      createElement('ul', {key: 'items'}, state.items.map(item =>
        createElement('li', {key: item.id}, `${item.label} — ${item.status}`))),
    ]
    : createElement('p', null, 'Loading PDF quotation review…'))
}
