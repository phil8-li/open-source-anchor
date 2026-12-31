// Drop-in PDF review viewer and pure state computation.
// No DOM globals are touched at import time. No required runtime dependencies.
// All dynamic text is written via textContent or SVG text nodes; no HTML string parsing is used.
import * as pdfApi from '../pdf.js'
import {fingerprint, seal} from './coverage.js'
import {snapshot, stable} from './reflow.js'
import {readSpan} from './span.js'
import {
  denseCopy, fail, intWithin, isObject, isRecord, isText, isWellFormedString,
  keysWithin, ownFields, readAnchor, sliceCodePoints,
} from './text.js'

const {confirmPdfRelocation, extractPdf, highlight, loadPdfJs, pdfSource, relocatePdf, revalidatePdfConfirmation} = pdfApi

const SVG_NS = 'http://www.w3.org/2000/svg'
const INPUT_KEYS = new Set(['extraction', 'document', 'quotes', 'decisions', 'maxCandidates', 'layoutCopies', 'inferredSpaces'])
const QUOTE_KEYS = new Set(['id', 'ref', 'label', 'originExtraction'])
const CONFIRMED_KEYS = new Set(['quoteId', 'type', 'decision', 'ref'])
const REJECTED_KEYS = new Set(['quoteId', 'type', 'version', 'extractionId', 'ref'])
const VIEWER_KEYS = new Set([
  'extraction', 'pdf', 'pdfjs', 'pdfDocument', 'renderPage', 'theme', 'scale', 'styles',
  'document', 'quotes', 'decisions', 'maxCandidates', 'layoutCopies', 'inferredSpaces', 'onConfirm', 'onReject', 'onReopen', 'onRequestOcr',
])
const THEMES = new Set(['auto', 'light', 'dark'])
const MAX_CONTEXT_CHARS = 80
const DEFAULT_MAX_CANDIDATES = 10
const validMaxCandidates = intWithin(1, 1000)
// Options of the search that are off unless the host asks for them.
const SEARCH_FLAGS = ['layoutCopies', 'inferredSpaces']
const validFlags = fields => SEARCH_FLAGS.every(key => fields[key] === undefined || typeof fields[key] === 'boolean')
const searchOptions = fields => Object.fromEntries(['maxCandidates', ...SEARCH_FLAGS].filter(key => fields[key] !== undefined).map(key => [key, fields[key]]))

const REASON_TEXT = Object.freeze({
  duplicateQuoteRevealed: 'Another copy of this quotation was found.',
  sourceRevisionChanged: 'The document revision changed.',
  extractionChanged: 'The extracted text changed.',
  coverageChanged: 'Document page coverage changed.',
  truncatedPages: 'The document was truncated or hit an extraction limit.',
  wrongDocument: 'The document identity does not match.',
  staleCandidate: 'The previous match or decision could not be verified against this extraction.',
  humanSelectionRequired: 'An explicit human selection is required.',
})

const GAP_LABELS = Object.freeze({
  noText: 'no text layer',
  incompleteText: 'some text is missing, hidden or unreadable',
  uncertainOcr: 'uncertain OCR',
  malformedText: 'malformed text',
  error: 'could not be read',
  limit: 'skipped by extraction limit',
})

const TRANSFORM_LABELS = Object.freeze({
  'line-break': 'Line break',
  whitespace: 'Whitespace',
  'hyphen-join': 'Hyphen join',
  ligature: 'Ligature',
  'page-break': 'Page break',
  'skipped-header-footer': 'Skipped header/footer',
  'skipped-footnote': 'Skipped footnote',
  'inferred-space': 'Extra space',
})

const STATUS_LABELS = Object.freeze({
  needsChoice: 'Needs choice',
  needsExtraction: 'Needs OCR',
  missing: 'No match',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  reopened: 'Reopened',
})

const LIGHT_VARS = `
  color-scheme: light;
  --osa-bg: #f6f8f8;
  --osa-surface: #ffffff;
  --osa-surface-2: #eef2f2;
  --osa-bay: #e2e8e7;
  --osa-ink: #13262b;
  --osa-muted: #495b60;
  --osa-border: #c5d0cf;
  --osa-border-strong: #879897;
  --osa-accent: #095c56;
  --osa-accent-hover: #074742;
  --osa-accent-ink: #ffffff;
  --osa-accent-soft: #e1f3ee;
  --osa-accent-soft-ink: #074c46;
  --osa-warn-bg: #fef4da;
  --osa-warn-border: #c68b18;
  --osa-warn-ink: #5e3d05;
  --osa-warn-badge: #fceec7;
  --osa-danger-bg: #fdeceb;
  --osa-danger-border: #c94a3f;
  --osa-danger-ink: #7f1d1d;
  --osa-reflow-bg: #e8eefc;
  --osa-reflow-border: #4361ee;
  --osa-reflow-ink: #1e3a8a;
  --osa-neutral-bg: #e9eef0;
  --osa-neutral-ink: #334147;
  --osa-disabled-bg: #e5ebeb;
  --osa-disabled-border: #c3cece;
  --osa-disabled-ink: #47575a;
  --osa-mark-bg: #ffe98a;
  --osa-mark-ink: #13262b;
  --osa-focus: #2440d8;
  --osa-shadow: 0 1px 2px rgba(19, 38, 43, 0.06), 0 8px 24px -16px rgba(19, 38, 43, 0.16);
  --osa-paper-shadow: 0 2px 4px rgba(19, 38, 43, 0.1), 0 12px 24px -10px rgba(19, 38, 43, 0.18);
  --osa-radius-sm: 6px;
  --osa-radius-md: 10px;
  --osa-radius-lg: 14px;
  --osa-font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", ui-sans-serif, system-ui, sans-serif;
  --osa-font-serif: Georgia, "Times New Roman", ui-serif, serif;
  --osa-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
`

const DARK_VARS = `
  color-scheme: dark;
  --osa-bg: #0e1316;
  --osa-surface: #151c20;
  --osa-surface-2: #1d262b;
  --osa-bay: #0b1012;
  --osa-ink: #e9f1f3;
  --osa-muted: #9fb2b8;
  --osa-border: #2c3940;
  --osa-border-strong: #4e626c;
  --osa-accent: #45c7b0;
  --osa-accent-hover: #62d6c1;
  --osa-accent-ink: #06201c;
  --osa-accent-soft: #10322e;
  --osa-accent-soft-ink: #7de2cf;
  --osa-warn-bg: #2c210b;
  --osa-warn-border: #b8861d;
  --osa-warn-ink: #f8d486;
  --osa-warn-badge: #33250c;
  --osa-danger-bg: #331515;
  --osa-danger-border: #c9544b;
  --osa-danger-ink: #f8b4b4;
  --osa-reflow-bg: #172544;
  --osa-reflow-border: #6b8afd;
  --osa-reflow-ink: #b8ccff;
  --osa-neutral-bg: #232e34;
  --osa-neutral-ink: #c9d7dc;
  --osa-disabled-bg: #1c2429;
  --osa-disabled-border: #2f3c44;
  --osa-disabled-ink: #93a6ad;
  --osa-mark-bg: #5c4508;
  --osa-mark-ink: #fff1b8;
  --osa-focus: #7aa2ff;
  --osa-shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 10px 28px -18px rgba(0, 0, 0, 0.65);
  --osa-paper-shadow: 0 2px 6px rgba(0, 0, 0, 0.45), 0 14px 28px -10px rgba(0, 0, 0, 0.7);
`

export const VIEWER_CSS = `
.osa-viewer {
  ${LIGHT_VARS}
  font: 400 0.9375rem/1.5 var(--osa-font-sans);
  color: var(--osa-ink);
  background: var(--osa-bg);
  border: 1px solid var(--osa-border);
  border-radius: var(--osa-radius-lg);
  box-shadow: var(--osa-shadow);
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  min-width: 0;
  max-width: 100%;
  overflow-x: clip;
}
@media (prefers-color-scheme: dark) {
  .osa-viewer[data-osa-theme="auto"] { ${DARK_VARS} }
}
.dark .osa-viewer[data-osa-theme="auto"],
[data-theme="dark"] .osa-viewer[data-osa-theme="auto"],
.osa-viewer[data-osa-theme="auto"].dark,
.osa-viewer[data-osa-theme="auto"][data-theme="dark"] { ${DARK_VARS} }
[data-theme="light"] .osa-viewer[data-osa-theme="auto"],
.osa-viewer[data-osa-theme="auto"][data-theme="light"] { ${LIGHT_VARS} }
.osa-viewer[data-osa-theme="dark"] { ${DARK_VARS} }
.osa-viewer[data-osa-theme="light"] { ${LIGHT_VARS} }

.osa-viewer, .osa-viewer *, .osa-viewer *::before, .osa-viewer *::after { box-sizing: border-box; }
.osa-viewer [hidden] { display: none !important; }
.osa-viewer :focus-visible { outline: 3px solid var(--osa-focus); outline-offset: 2px; }
.osa-viewer button {
  font: 600 0.875rem/1.3 var(--osa-font-sans);
  color: var(--osa-ink);
  background: var(--osa-surface);
  border: 1px solid var(--osa-border-strong);
  border-radius: var(--osa-radius-sm);
  padding: 0.45rem 0.8rem;
  min-height: 2.35rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  max-width: 100%;
}
.osa-viewer button:hover:not(:disabled):not([aria-disabled="true"]) { background: var(--osa-surface-2); }
.osa-viewer button:disabled,
.osa-viewer button[aria-disabled="true"] {
  background: var(--osa-disabled-bg);
  border-color: var(--osa-disabled-border);
  color: var(--osa-disabled-ink);
  cursor: not-allowed;
}
.osa-viewer button svg { width: 1rem; height: 1rem; flex: none; }

.osa-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.65rem 0.85rem;
  background: var(--osa-surface);
  border: 1px solid var(--osa-border);
  border-radius: var(--osa-radius-md);
  min-width: 0;
}
.osa-doc-meta, .osa-toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.7rem;
  min-width: 0;
}
.osa-doc-id {
  font-weight: 650;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}
.osa-doc-ver {
  font: 500 0.8rem/1.2 var(--osa-font-mono);
  color: var(--osa-muted);
}
.osa-progress {
  font: 500 0.82rem/1.2 var(--osa-font-mono);
  color: var(--osa-muted);
}
.osa-theme-toggle { font-size: 0.82rem; min-height: 2.1rem; padding: 0.35rem 0.65rem; }

.osa-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.75rem;
  font-weight: 650;
  line-height: 1.2;
  padding: 0.22rem 0.55rem;
  border-radius: 999px;
  border: 1px solid transparent;
  white-space: nowrap;
}
.osa-badge-complete, .osa-badge-confirmed { background: var(--osa-accent-soft); color: var(--osa-accent-soft-ink); }
.osa-badge-partial, .osa-badge-needsChoice, .osa-badge-needsExtraction { background: var(--osa-warn-badge); color: var(--osa-warn-ink); }
.osa-badge-reopened { background: var(--osa-danger-bg); color: var(--osa-danger-ink); }
.osa-badge-rejected, .osa-badge-missing { background: var(--osa-neutral-bg); color: var(--osa-neutral-ink); }
.osa-badge-exact { background: var(--osa-warn-badge); color: var(--osa-warn-ink); border-color: var(--osa-warn-border); }
.osa-badge-reflow { background: var(--osa-reflow-bg); color: var(--osa-reflow-ink); border-color: var(--osa-reflow-border); }
.osa-badge-approx { background: var(--osa-neutral-bg); color: var(--osa-neutral-ink); border-style: dashed; border-color: var(--osa-border-strong); }
.osa-badge-pill { background: var(--osa-surface-2); color: var(--osa-muted); border-color: var(--osa-border); font-weight: 550; }

.osa-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1rem;
  padding: 0.85rem 1rem;
  background: var(--osa-warn-bg);
  color: var(--osa-warn-ink);
  border: 1px solid var(--osa-warn-border);
  border-left: 4px solid var(--osa-warn-border);
  border-radius: var(--osa-radius-md);
  min-width: 0;
}
.osa-banner-body { flex: 1 1 16rem; min-width: 0; display: flex; flex-direction: column; gap: 0.25rem; }
.osa-banner-title { font-weight: 700; font-size: 0.92rem; display: flex; align-items: center; gap: 0.4rem; }
.osa-banner-title svg { width: 1.05rem; height: 1.05rem; flex: none; }
.osa-banner-text { margin: 0; font-size: 0.875rem; overflow-wrap: anywhere; }
.osa-banner-error {
  margin: 0.35rem 0 0;
  padding: 0.4rem 0.65rem;
  border-radius: var(--osa-radius-sm);
  background: var(--osa-danger-bg);
  color: var(--osa-danger-ink);
  border: 1px solid var(--osa-danger-border);
  font-size: 0.84rem;
  font-weight: 600;
}
.osa-ocr-btn { flex: none; min-height: 2.5rem; }

.osa-error {
  margin: 0;
  padding: 0.85rem 1rem;
  background: var(--osa-danger-bg);
  color: var(--osa-danger-ink);
  border: 1px solid var(--osa-danger-border);
  border-radius: var(--osa-radius-md);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.osa-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
  min-width: 0;
}
.osa-stage, .osa-desk {
  background: var(--osa-surface);
  border: 1px solid var(--osa-border);
  border-radius: var(--osa-radius-md);
  min-width: 0;
  overflow: hidden;
}
.osa-stage-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.7rem 0.9rem;
  border-bottom: 1px solid var(--osa-border);
}
.osa-page-title { font-weight: 650; font-size: 0.9rem; }
.osa-page-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; max-width: 100%; }
.osa-page-btn { min-height: 2rem; min-width: 2rem; padding: 0.25rem 0.55rem; font-size: 0.82rem; }
.osa-page-btn[aria-pressed="true"] {
  background: var(--osa-accent);
  border-color: var(--osa-accent);
  color: var(--osa-accent-ink);
  text-decoration: underline;
  text-underline-offset: 0.18em;
}
.osa-page-btn[aria-pressed="true"]:hover { background: var(--osa-accent-hover); }
.osa-page-select {
  font: 600 0.82rem/1.3 var(--osa-font-sans);
  color: var(--osa-ink);
  background: var(--osa-surface);
  border: 1px solid var(--osa-border-strong);
  border-radius: var(--osa-radius-sm);
  min-height: 2rem;
  padding: 0.2rem 0.5rem;
  max-width: 100%;
}

.osa-figure {
  margin: 0;
  padding: 1rem;
  background: var(--osa-bay);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.65rem;
}
.osa-paper {
  position: relative;
  width: 100%;
  max-width: 100%;
  background: #ffffff;
  color: #13262b;
  box-shadow: var(--osa-paper-shadow);
  border-radius: 2px;
  overflow: hidden;
}
.osa-paper canvas, .osa-paper svg.osa-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.osa-paper svg.osa-overlay { pointer-events: none; }
.osa-paper .osa-svg-text {
  fill: #13262b;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
}
.osa-paper .osa-svg-muted { fill: #495b60; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; }
.osa-paper .osa-svg-gap-box { fill: #fef4da; stroke: #c68b18; stroke-width: 1.25; }
.osa-paper .osa-hl { mix-blend-mode: multiply; }
.osa-paper .osa-hl-exact { fill: #ffe066; fill-opacity: 0.55; stroke: #9a6700; stroke-width: 0.9; }
.osa-paper .osa-hl-reflow { fill: #93c5fd; fill-opacity: 0.5; stroke: #1d4ed8; stroke-width: 0.95; stroke-dasharray: 3 2; }
.osa-paper .osa-hl-selected.osa-hl-exact { fill: #ffd43b; fill-opacity: 0.78; stroke: #7c4d00; stroke-width: 1.5; }
.osa-paper .osa-hl-selected.osa-hl-reflow { fill: #60a5fa; fill-opacity: 0.72; stroke: #1e3a8a; stroke-width: 1.55; }
.osa-paper .osa-hl-approx { stroke-dasharray: 5 3; fill-opacity: 0.48; }
.osa-paper-text {
  position: absolute;
  inset: 0;
  margin: 0;
  padding: 5%;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 0.86rem/1.55 var(--osa-font-serif);
  color: #13262b;
  background: #ffffff;
}
.osa-paper-text mark { background: #ffe066; color: #13262b; padding: 0 1px; }
.osa-caption {
  width: 100%;
  font-size: 0.8rem;
  color: var(--osa-muted);
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
}

.osa-page-text { border-top: 1px solid var(--osa-border); padding: 0.65rem 0.9rem; font-size: 0.85rem; }
.osa-page-text summary { cursor: pointer; font-weight: 600; color: var(--osa-ink); }
.osa-page-text-body {
  margin: 0.55rem 0 0;
  padding: 0.65rem;
  background: var(--osa-surface-2);
  border: 1px solid var(--osa-border);
  border-radius: var(--osa-radius-sm);
  font: 0.8rem/1.55 var(--osa-font-mono);
  color: var(--osa-ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 14rem;
  overflow: auto;
}

.osa-desk { padding: 0.95rem; display: flex; flex-direction: column; gap: 0.95rem; }
.osa-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
.osa-section-title { font-weight: 700; font-size: 0.84rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--osa-muted); }
.osa-quote-list { display: flex; flex-direction: column; gap: 0.4rem; }
.osa-quote-btn {
  width: 100%;
  justify-content: space-between;
  text-align: left;
  padding: 0.55rem 0.7rem;
  min-height: 2.75rem;
  border-color: var(--osa-border);
  font-weight: 500;
  gap: 0.6rem;
}
.osa-quote-btn[aria-pressed="true"] {
  background: var(--osa-accent-soft);
  border-color: var(--osa-accent);
  color: var(--osa-accent-soft-ink);
  font-weight: 650;
}
.osa-quote-btn[aria-pressed="true"]:hover { background: var(--osa-accent-soft); }
.osa-quote-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 0.875rem;
  line-height: 1.35;
}
.osa-quote-right { display: inline-flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.35rem; flex: none; }

.osa-detail {
  border-top: 1px solid var(--osa-border);
  padding-top: 0.85rem;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  min-width: 0;
}
.osa-active-quote {
  margin: 0;
  padding: 0.55rem 0.75rem;
  border-left: 3px solid var(--osa-accent);
  background: var(--osa-surface-2);
  border-radius: 0 var(--osa-radius-sm) var(--osa-radius-sm) 0;
  font: 1.02rem/1.48 var(--osa-font-serif);
  color: var(--osa-ink);
  overflow-wrap: anywhere;
}
.osa-facts { display: grid; gap: 0.45rem; }
.osa-fact {
  padding: 0.5rem 0.7rem;
  border-radius: var(--osa-radius-sm);
  border-left: 3px solid var(--osa-border-strong);
  background: var(--osa-surface-2);
  font-size: 0.84rem;
  overflow-wrap: anywhere;
}
.osa-fact strong { display: block; font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--osa-muted); margin-bottom: 0.1rem; }
.osa-fact[data-tone="ok"] { border-left-color: var(--osa-accent); background: var(--osa-accent-soft); color: var(--osa-accent-soft-ink); }
.osa-fact[data-tone="ok"] strong { color: var(--osa-accent-soft-ink); }
.osa-fact[data-tone="warn"] { border-left-color: var(--osa-warn-border); background: var(--osa-warn-bg); color: var(--osa-warn-ink); }
.osa-fact[data-tone="warn"] strong { color: var(--osa-warn-ink); }
.osa-fact[data-tone="danger"] { border-left-color: var(--osa-danger-border); background: var(--osa-danger-bg); color: var(--osa-danger-ink); }
.osa-fact[data-tone="danger"] strong { color: var(--osa-danger-ink); }

.osa-candidates { border: 0; margin: 0; padding: 0; min-inline-size: 0; }
.osa-candidates legend { font-weight: 650; font-size: 0.86rem; padding: 0; margin-bottom: 0.45rem; color: var(--osa-ink); }
.osa-match-list { display: flex; flex-direction: column; gap: 0.5rem; }
.osa-match-card {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.7rem 0.75rem;
  border: 1px solid var(--osa-border);
  border-radius: var(--osa-radius-sm);
  background: var(--osa-surface);
  cursor: pointer;
  min-width: 0;
  transition: border-color 140ms ease, background-color 140ms ease;
}
.osa-match-card:hover { background: var(--osa-surface-2); }
.osa-match-card[data-selected="true"] {
  border-color: var(--osa-accent);
  box-shadow: inset 0 0 0 1px var(--osa-accent);
  background: var(--osa-accent-soft);
}
.osa-match-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.86rem;
  font-weight: 650;
}
.osa-match-radio {
  width: 1.05rem;
  height: 1.05rem;
  margin: 0;
  flex: none;
  accent-color: var(--osa-accent);
  cursor: pointer;
}
.osa-match-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.77rem;
  color: var(--osa-muted);
}
.osa-match-card[data-selected="true"] .osa-match-meta { color: var(--osa-accent-soft-ink); }
.osa-match-context {
  font: 0.9rem/1.48 var(--osa-font-serif);
  color: var(--osa-ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.osa-match-card[data-selected="true"] .osa-match-context { color: var(--osa-accent-soft-ink); }
.osa-match-context mark { background: var(--osa-mark-bg); color: var(--osa-mark-ink); padding: 0 0.1rem; border-radius: 2px; }
.osa-match-seg { display: block; }
.osa-match-seg + .osa-match-seg { margin-top: 0.25rem; padding-top: 0.25rem; border-top: 1px dashed var(--osa-border); }

.osa-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.osa-actions button { flex: 1 1 8.5rem; min-height: 2.75rem; white-space: nowrap; }
.osa-btn-confirm:not([aria-disabled="true"]) {
  background: var(--osa-accent);
  border-color: var(--osa-accent);
  color: var(--osa-accent-ink);
}
.osa-btn-confirm:not([aria-disabled="true"]):hover { background: var(--osa-accent-hover); border-color: var(--osa-accent-hover); }

.osa-shortcuts { margin: 0; font-size: 0.76rem; color: var(--osa-muted); overflow-wrap: anywhere; }
.osa-empty { margin: 0; font-size: 0.88rem; color: var(--osa-muted); }
.osa-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 920px) {
  .osa-grid { grid-template-columns: minmax(0, 1fr); }
  .osa-figure { padding: 0.75rem; }
  .osa-paper { max-width: 34rem; }
}
@media (max-width: 520px) {
  .osa-viewer { padding: 0.65rem; gap: 0.7rem; border-radius: var(--osa-radius-md); }
  .osa-toolbar, .osa-stage-bar, .osa-desk, .osa-banner { padding: 0.7rem; }
  .osa-toolbar-actions { width: 100%; justify-content: space-between; }
  .osa-figure { padding: 0.55rem; }
  .osa-quote-btn { padding: 0.5rem 0.6rem; }
  .osa-actions button { padding: 0.45rem 0.6rem; }
  .osa-shortcuts { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .osa-viewer, .osa-viewer * {
    transition-duration: 0.001ms !important;
    animation-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}
@media (forced-colors: active) {
  .osa-viewer, .osa-toolbar, .osa-stage, .osa-desk, .osa-banner, .osa-match-card, .osa-viewer button {
    border-color: ButtonBorder;
  }
  .osa-quote-btn[aria-pressed="true"],
  .osa-page-btn[aria-pressed="true"],
  .osa-match-card[data-selected="true"] {
    border: 2px solid Highlight;
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
  }
  .osa-paper .osa-hl { fill: none; stroke: Highlight; stroke-width: 2; mix-blend-mode: normal; }
  .osa-paper .osa-hl-approx, .osa-paper .osa-hl-reflow { stroke-dasharray: 5 3; }
}
`

let viewerUid = 0
const injectedRoots = new WeakMap()

function defaultHooks() {
  return {
    snapshotOrigin: reviewExtraction,
    relocatePdfReflow: typeof pdfApi.relocatePdfReflow === 'function' ? pdfApi.relocatePdfReflow : undefined,
    confirmPdfReflow: typeof pdfApi.confirmPdfReflow === 'function' ? pdfApi.confirmPdfReflow : undefined,
    revalidatePdfReflow: typeof pdfApi.revalidatePdfReflow === 'function' ? pdfApi.revalidatePdfReflow : undefined,
  }
}

function isSpanRef(ref) {
  return isRecord(ref) && Array.isArray(ref.segments) && !('quote' in ref)
}

function plainAnchorOf(ref) {
  return {scope: ref.scope, id: ref.id, version: ref.version, page: ref.page, start: ref.start, end: ref.end, quote: ref.quote}
}

function rangeSignature(ranges) {
  return ranges.map(r => `${r.page}:${r.start}-${r.end}`).join(',')
}

function unreadPagesOf(extraction) {
  const unread = []
  for (const page of extraction.pages) {
    if (page.status === 'needsExtraction') {
      unread.push({page: page.page, reason: page.reason, canOcr: Boolean(page.view) && page.reason !== 'limit'})
    } else if (page.incompleteText === true) {
      unread.push({page: page.page, reason: 'incompleteText', canOcr: Boolean(page.view)})
    } else if (page.ocr && (page.ocr.confidence !== 1 || page.ocr.ambiguities.length > 0 ||
      page.ocr.spans.some(span => span.confidence !== 1))) {
      unread.push({page: page.page, reason: 'uncertainOcr', canOcr: Boolean(page.view)})
    }
  }
  return unread
}

function copySpan(span) {
  if (!isRecord(span)) fail('invalid extraction')
  const {start, end, dir, precisionReason, quad, advances, positions, shifts} = span
  const copy = {start, end, dir, precisionReason, quad: denseCopy(quad) ?? fail('invalid extraction')}
  if (advances !== undefined) copy.advances = denseCopy(advances)
  if (positions !== undefined) copy.positions = denseCopy(positions)
  if (shifts !== undefined) copy.shifts = denseCopy(shifts)
  return copy
}

// Match, fingerprint and draw the same page data.
function reviewExtraction(raw) {
  try { return copyExtraction(raw) } catch { fail('invalid extraction') }
}

function copyExtraction(raw) {
  if (!isRecord(raw)) fail('invalid extraction')
  const {pageCount, truncated, needsExtraction, pages, extractionId} = raw
  const copy = denseCopy(pages, pageCount, value => {
    if (!isRecord(value)) fail('invalid extraction')
    const {page, status, reason, rotation, userUnit, view, incompleteText, inferredSpaces, text, spans, ocr, label, size} = value
    if (ocr !== undefined && !isRecord(ocr)) fail('invalid extraction')
    return {page, status, reason, rotation, userUnit, incompleteText, text, label,
      ...(inferredSpaces === undefined ? {} : {inferredSpaces: denseCopy(inferredSpaces) ?? null}),
      spans: denseCopy(spans, undefined, copySpan),
      size: size && {width: size.width, height: size.height},
      view: Array.isArray(view) ? denseCopy(view) : view,
      ocr: ocr === undefined ? undefined : {
        text: ocr.text, confidence: ocr.confidence, ambiguities: denseCopy(ocr.ambiguities),
        spans: denseCopy(ocr.spans, undefined, span => {
          if (!isRecord(span)) fail('invalid extraction')
          return {start: span.start, end: span.end, confidence: span.confidence}
        }),
      }}
  })
  return {pageCount, truncated, needsExtraction: denseCopy(needsExtraction), pages: copy, extractionId}
}

// Track the host input separately from the richer extraction returned by OCR.
// Strings are immutable, so comparing them needs no hashing or geometry copies.
function extractionShape({pageCount, pages}) {
  return denseCopy(pages, pageCount, ({text, spans}) => ({text, count: spans?.length}))
}

function snapshotRef(ref) {
  if (!isRecord(ref)) fail('invalid quotes')
  if ('segments' in ref && !('quote' in ref)) {
    const {scope, id, version, segments} = ref
    return readSpan({scope, id, version, segments}, {scope, id})
  }
  // Keep coverage on saved PDF anchors so relocation still revalidates them.
  return 'decisionId' in ref || 'coverage' in ref ? snapshot(ref) : plainAnchorOf(ref)
}

function originalRef(ref) {
  return isSpanRef(ref) ? ref : plainAnchorOf(ref)
}

function matchesOriginal(entry, ref) {
  if (entry.ref && stable(entry.ref) !== stable(originalRef(ref))) return false
  if (entry.type === 'rejected') return true
  const saved = entry.decision
  if (saved.method !== 'reflow') {
    if (isSpanRef(ref) || saved.anchor?.quote !== ref.quote) return false
    // Legacy records only store the target. Coordinates can move across revisions.
    return Boolean(entry.ref) || saved.anchor.version !== ref.version ||
      stable(plainAnchorOf(saved.anchor)) === stable(plainAnchorOf(ref))
  }
  const segments = (isSpanRef(ref) ? ref.segments : [ref]).map(({page, start, end, quote}) =>
    ({page, start, end, quote}))
  return saved.scope === ref.scope && saved.id === ref.id &&
    stable(saved.from) === stable({version: ref.version, segments})
}

function readQuotes(rawQuotes, source, snapshotOrigin) {
  const seen = new Set()
  const list = denseCopy(rawQuotes, undefined, item => {
    const q = ownFields(item)
    if (!q || !keysWithin(q, QUOTE_KEYS) || !isText(q.id) || seen.has(q.id)) fail('invalid quotes')
    if (q.label !== undefined && !isWellFormedString(q.label)) fail('invalid quotes')
    q.ref = snapshotRef(q.ref)
    if (q.originExtraction !== undefined) {
      if (snapshotOrigin) q.originExtraction = snapshotOrigin(q.originExtraction)
      pdfSource(q.originExtraction, {scope: 'local', id: 'origin', version: 'origin'})
      if (q.originExtraction.extractionId !== fingerprint(q.originExtraction)) fail('invalid extraction')
    }
    seen.add(q.id)
    const span = isSpanRef(q.ref)
    if (span) readSpan(q.ref, source)
    const defaultLabel = span ? q.ref.segments.map(s => s.quote).join(' … ')
      : (isText(q.ref.quote) ? q.ref.quote : q.id)
    return {
      id: q.id,
      ref: q.ref,
      span,
      label: q.label !== undefined && q.label.trim().length > 0 ? q.label : defaultLabel,
      originExtraction: q.originExtraction,
    }
  })
  if (!list) fail('invalid quotes')
  return list
}

function readDecisions(rawDecisions) {
  const map = new Map()
  if (rawDecisions === undefined) return map
  const list = denseCopy(rawDecisions, undefined, item => {
    const d = ownFields(item)
    if (!d || !isText(d.quoteId) || map.has(d.quoteId)) fail('invalid decisions')
    if (d.ref !== undefined) {
      const ref = snapshotRef(d.ref)
      d.ref = isSpanRef(ref) ? ref : readAnchor(ref, ref)
      if (!isText(ref.scope) || !isText(ref.id)) fail('invalid decisions')
    }
    if (d.type === 'confirmed') {
      if (!keysWithin(d, CONFIRMED_KEYS) || !isRecord(d.decision)) fail('invalid decisions')
      try { d.decision = snapshot(d.decision) } catch { fail('invalid decisions') }
    } else if (d.type === 'rejected') {
      if (!keysWithin(d, REJECTED_KEYS) || !isText(d.version) || !isText(d.extractionId)) fail('invalid decisions')
    } else {
      fail('invalid decisions')
    }
    map.set(d.quoteId, {...d})
    return d.quoteId
  })
  if (!list) fail('invalid decisions')
  return map
}

/** Pure, synchronous review state calculation with injectable reflow hooks (internal). */
export function computeReviewStateWith(input, hooks = defaultHooks()) {
  const fields = ownFields(input)
  if (!fields || !keysWithin(fields, INPUT_KEYS)) fail('invalid options')
  const {extraction: rawExtraction, document: rawDoc, quotes: rawQuotes, decisions: rawDecisions, maxCandidates: rawMax} = fields
  if ((rawMax !== undefined && !validMaxCandidates(rawMax)) || !validFlags(fields)) fail('invalid options')
  const maxCandidates = rawMax ?? DEFAULT_MAX_CANDIDATES
  const extraction = reviewExtraction(rawExtraction)
  const source = pdfSource(extraction, rawDoc)
  if (extraction.extractionId !== fingerprint(extraction)) fail('invalid extraction')
  const identity = {scope: source.scope, id: source.id, version: source.version}
  const quotes = readQuotes(rawQuotes, source, hooks?.snapshotOrigin)
  const decisions = readDecisions(rawDecisions)
  const unreadPages = unreadPagesOf(extraction)
  const coverage = !extraction.truncated && unreadPages.length === 0 ? 'complete' : 'partial'
  const relocateReflow = typeof hooks?.relocatePdfReflow === 'function' ? hooks.relocatePdfReflow : undefined
  const revalidateReflow = typeof hooks?.revalidatePdfReflow === 'function' ? hooks.revalidatePdfReflow : undefined

  const items = quotes.map(quote => {
    const matches = []
    const exactRanges = new Set()
    let truncated = false
    let layoutCopies

    if (!quote.span) {
      const exactReview = relocatePdf(quote.ref, extraction, identity, {
        includeSameRevision: true,
        includeContext: true,
        maxContextChars: MAX_CONTEXT_CHARS,
        maxCandidates,
        ...(fields.layoutCopies ? {layoutCopies: true} : {}),
      })
      truncated = Boolean(exactReview.truncated)
      ;({layoutCopies} = exactReview)
      for (const candidate of exactReview.candidates) {
        const ranges = [{page: candidate.page, start: candidate.start, end: candidate.end}]
        exactRanges.add(rangeSignature(ranges))
        matches.push({key: `exact:${candidate.candidateId}`, ranges, kind: 'exact', candidate})
      }
    }

    if (relocateReflow) {
      const reflowRef = quote.span ? quote.ref : plainAnchorOf(quote.ref)
      const reflowReview = relocateReflow(reflowRef, extraction, identity, {
        includeSameRevision: true,
        includeContext: true,
        maxContextChars: MAX_CONTEXT_CHARS,
        maxCandidates,
        ...(fields.inferredSpaces ? {inferredSpaces: true} : {}),
        ...(quote.originExtraction !== undefined ? {originExtraction: quote.originExtraction} : {}),
      })
      if (reflowReview?.truncated) truncated = true
      for (const suggestion of reflowReview?.suggestions ?? []) {
        const ranges = suggestion.segments.map(s => ({page: s.page, start: s.start, end: s.end}))
        if (exactRanges.has(rangeSignature(ranges))) continue
        matches.push({key: `reflow:${suggestion.suggestionId}`, ranges, kind: 'reflow', suggestion})
      }
    }

    const decision = decisions.get(quote.id)
    let status = matches.length > 0 ? 'needsChoice' : (coverage === 'partial' ? 'needsExtraction' : 'missing')
    let reasons = []

    if (decision && !matchesOriginal(decision, quote.ref)) {
      status = 'reopened'
      reasons = ['staleCandidate']
    } else if (decision?.type === 'confirmed') {
      if (decision.decision.method === 'reflow') {
        if (revalidateReflow) {
          const check = revalidateReflow(decision.decision, extraction, identity)
          if (check?.status === 'valid') status = 'confirmed'
          else { status = 'reopened'; reasons = [...(check?.reasons ?? ['staleCandidate'])] }
        } else {
          status = 'reopened'
          reasons = ['staleCandidate']
        }
      } else {
        const check = revalidatePdfConfirmation(decision.decision, extraction, identity)
        if (check.status === 'valid') status = 'confirmed'
        else { status = 'reopened'; reasons = [...check.reasons] }
      }
    } else if (decision?.type === 'rejected') {
      const changed = []
      if (decision.version !== identity.version) changed.push('sourceRevisionChanged')
      if (decision.extractionId !== extraction.extractionId) changed.push('extractionChanged')
      if (!changed.length && !decision.ref) changed.push('staleCandidate')
      if (changed.length === 0) status = 'rejected'
      else { status = 'reopened'; reasons = changed }
    }

    return {
      id: quote.id,
      label: quote.label,
      status,
      matches,
      truncated,
      ...(layoutCopies !== undefined ? {layoutCopies} : {}),
      ...(decision !== undefined ? {decision} : {}),
      reasons,
    }
  })

  return seal({
    document: identity,
    extractionId: extraction.extractionId,
    pageCount: extraction.pageCount,
    coverage,
    unreadPages,
    items,
  })
}

export function computeReviewState(input) {
  return computeReviewStateWith(input, defaultHooks())
}

function defaultOverlayRects(extraction, range, scale = 1) {
  const result = highlight(extraction, range)
  if (result.status !== 'highlighted') return []
  const w = result.size.width * scale
  const h = result.size.height * scale
  return result.boxes.filter(box => box.visibility !== 'hidden').map(({normalized: n, approximated}) => ({
    x: n.x * w, y: n.y * h, width: n.width * w, height: n.height * h, approximated,
  }))
}

async function defaultRenderPdfPage(page, canvas, scale = 1) {
  const viewport = page.getViewport({scale})
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await page.render({canvas, viewport}).promise
  return {width: viewport.width, height: viewport.height}
}

function attachStyles(container, doc, win) {
  const root = typeof container.getRootNode === 'function' ? container.getRootNode() : doc
  const existing = injectedRoots.get(root)
  if (existing) {
    existing.count++
    return () => releaseStyles(root)
  }
  let sheet = null
  let style = null
  if (root && 'adoptedStyleSheets' in root && root.adoptedStyleSheets && typeof win?.CSSStyleSheet === 'function') {
    try {
      sheet = new win.CSSStyleSheet()
      sheet.replaceSync(VIEWER_CSS)
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    } catch {
      sheet = null
    }
  }
  if (!sheet) {
    style = doc.createElement('style')
    style.setAttribute('data-osa-viewer', '')
    style.textContent = VIEWER_CSS
    const target = root && root !== doc && typeof root.appendChild === 'function' ? root : (doc.head ?? doc.documentElement)
    target?.appendChild(style)
  }
  injectedRoots.set(root, {count: 1, sheet, style})
  return () => releaseStyles(root)
}

function releaseStyles(root) {
  const entry = injectedRoots.get(root)
  if (!entry) return
  entry.count--
  if (entry.count > 0) return
  injectedRoots.delete(root)
  if (entry.sheet && 'adoptedStyleSheets' in root && root.adoptedStyleSheets) {
    try { root.adoptedStyleSheets = root.adoptedStyleSheets.filter(s => s !== entry.sheet) } catch { /* ignore */ }
  }
  entry.style?.remove()
}

const langOf = text => (/\p{Script=Han}/u.test(text || '') ? 'zh-Hans' : 'en')

function formatPageList(pages) {
  if (!pages.length) return ''
  const nums = pages.map(String)
  if (nums.length === 1) return `Page ${nums[0]}`
  if (typeof Intl !== 'undefined' && typeof Intl.ListFormat === 'function') {
    return `Pages ${new Intl.ListFormat('en').format(nums)}`
  }
  return `Pages ${nums.slice(0, -1).join(', ')} and ${nums.at(-1)}`
}

function formatRangePages(ranges) {
  const pages = [...new Set(ranges.map(r => r.page))].sort((a, b) => a - b)
  return pages.length === 1 ? `Page ${pages[0]}` : `Pages ${pages.join(', ')}`
}

function toViewportPoint(x, y, [x1, y1, x2, y2], rotation) {
  if (rotation === 90) return [y - y1, x - x1]
  if (rotation === 180) return [x2 - x, y - y1]
  if (rotation === 270) return [y2 - y, x2 - x]
  return [x - x1, y2 - y]
}

function icon(doc, paths) {
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  for (const d of paths) {
    const p = doc.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', d)
    svg.append(p)
  }
  return svg
}

const ICONS = Object.freeze({
  moon: ['M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'],
  sun: ['M12 2v2', 'M12 20v2', 'm4.93 4.93 1.41 1.41', 'm17.66 17.66 1.41 1.41', 'M2 12h2', 'M20 12h2',
    'm6.34 17.66-1.41 1.41', 'm19.07 4.93-1.41 1.41', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'],
  warn: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z', 'M12 9v4', 'M12 17h.01'],
  check: ['M20 6 9 17l-5-5'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  rotate: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  prev: ['m15 18-6-6 6-6'],
  next: ['m9 18 6-6-6-6'],
  scan: ['M3 7V5a2 2 0 0 1 2-2h2', 'M17 3h2a2 2 0 0 1 2 2v2', 'M21 17v2a2 2 0 0 1-2 2h-2',
    'M7 21H5a2 2 0 0 1-2-2v-2', 'M7 12h10'],
})

function validateViewerOptions(raw, partial = false) {
  const fields = ownFields(raw)
  if (!fields || !keysWithin(fields, VIEWER_KEYS)) fail('invalid options')
  if (fields.theme !== undefined && !THEMES.has(fields.theme)) fail('invalid options')
  if (fields.scale !== undefined && (!Number.isFinite(fields.scale) || fields.scale <= 0 || fields.scale > 100)) {
    fail('invalid scale')
  }
  if (fields.styles !== undefined && typeof fields.styles !== 'boolean') fail('invalid options')
  if ((fields.maxCandidates !== undefined && !validMaxCandidates(fields.maxCandidates)) || !validFlags(fields)) fail('invalid options')
  if (fields.renderPage !== undefined && typeof fields.renderPage !== 'function') fail('invalid options')
  if (!partial && (fields.document === undefined || fields.quotes === undefined)) fail('invalid options')
  // Rendering and later click handlers must use the same reference as matching.
  if (fields.quotes !== undefined) fields.quotes = denseCopy(fields.quotes, undefined, item => {
    const q = ownFields(item) ?? fail('invalid quotes')
    q.ref = snapshotRef(q.ref)
    if (q.originExtraction !== undefined) q.originExtraction = reviewExtraction(q.originExtraction)
    return q
  }) ?? fail('invalid quotes')
  if (fields.decisions !== undefined) fields.decisions = [...readDecisions(fields.decisions).values()]
  if (fields.document !== undefined) fields.document = ownFields(fields.document) ?? fail('invalid document')
  return fields
}

function isTextEntry(node) {
  if (!node || !node.tagName) return false
  const tag = node.tagName.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (node.isContentEditable) return true
  if (tag === 'INPUT') {
    const type = String(node.type || node.getAttribute?.('type') || 'text').toLowerCase()
    return type !== 'radio' && type !== 'checkbox' && type !== 'button' && type !== 'submit' && type !== 'reset'
  }
  return false
}

function confirmedMatchKey(item) {
  const dec = item.decision
  if (item.status !== 'confirmed' || dec?.type !== 'confirmed') return null
  if (dec.decision.method === 'reflow') {
    const sig = rangeSignature(dec.decision.segments ?? [])
    return item.matches.find(m => m.kind === 'reflow' && rangeSignature(m.ranges) === sig)?.key ?? null
  }
  const a = dec.decision.anchor
  return item.matches.find(m => m.kind === 'exact' && m.candidate.page === a.page &&
    m.candidate.start === a.start && m.candidate.end === a.end)?.key ?? null
}

function appendContext(doc, container, prefix, quote, suffix) {
  const before = prefix ? prefix.trimEnd().split('\n').slice(-2).join('\n') : ''
  const after = suffix ? suffix.trimStart().split('\n').slice(0, 1).join('\n') : ''
  if (before) container.append(doc.createTextNode(`${before}\n`))
  const mark = doc.createElement('mark')
  mark.textContent = quote
  container.append(mark)
  if (after) container.append(doc.createTextNode(`\n${after}`))
}

/** Internal factory accepting injectable reflow hooks and viewer helpers. */
export function createReviewViewerWith(container, initialOptions, hooks = defaultHooks(), helpers = {}) {
  if (!isObject(container) || !container.ownerDocument || typeof container.appendChild !== 'function') {
    fail('invalid container')
  }
  let opts = {...validateViewerOptions(initialOptions, false)}
  const overlayFn = helpers.overlayRects ?? defaultOverlayRects
  const renderPageFn = helpers.renderPdfPage ?? defaultRenderPdfPage
  const doc = container.ownerDocument
  const win = doc.defaultView ?? null
  const uid = ++viewerUid

  let destroyed = false
  let loadSeq = 0
  let pageRenderSeq = 0
  let ownedTask = null
  let activePdfDoc = opts.pdfDocument ?? null
  let activeExtraction = null
  let state = null
  let loadError = null
  let activeQuoteId = null
  let currentPage = 1
  let selectedMatchKey = null
  let themeOverride = null
  let ocrBusy = false
  let ocrError = null
  let actionError = null
  const internalDecisions = new Map()
  const canvasCache = new Map() // page -> {key, canvas}
  const detachStyles = opts.styles === false ? null : attachStyles(container, doc, win)

  const el = (tag, cls, text) => {
    const node = doc.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined) node.textContent = text
    return node
  }

  // Persistent DOM shell so focus never drops on re-render.
  const root = el('div', 'osa-viewer')
  root.setAttribute('role', 'region')
  root.setAttribute('aria-label', 'PDF quotation review')
  root.setAttribute('data-osa-theme', opts.theme ?? 'auto')

  const toolbar = el('div', 'osa-toolbar')
  const docMeta = el('div', 'osa-doc-meta')
  const docIdEl = el('span', 'osa-doc-id')
  const docVerEl = el('span', 'osa-doc-ver')
  const coverageBadge = el('span', 'osa-badge')
  docMeta.append(docIdEl, docVerEl, coverageBadge)

  const toolbarActions = el('div', 'osa-toolbar-actions')
  const progressEl = el('span', 'osa-progress')
  const themeBtn = el('button', 'osa-theme-toggle')
  themeBtn.type = 'button'
  themeBtn.dataset.osaFocusKey = 'theme'
  toolbarActions.append(progressEl, themeBtn)
  toolbar.append(docMeta, toolbarActions)

  const banner = el('div', 'osa-banner')
  banner.setAttribute('role', 'region')
  banner.setAttribute('aria-label', 'Unread and incomplete pages')
  banner.hidden = true
  const bannerBody = el('div', 'osa-banner-body')
  const bannerTitle = el('div', 'osa-banner-title')
  const bannerText = el('p', 'osa-banner-text')
  const bannerErr = el('p', 'osa-banner-error')
  bannerErr.setAttribute('role', 'alert')
  bannerErr.hidden = true
  bannerBody.append(bannerTitle, bannerText, bannerErr)
  const ocrBtn = el('button', 'osa-ocr-btn')
  ocrBtn.type = 'button'
  ocrBtn.dataset.osaFocusKey = 'ocr'
  ocrBtn.hidden = true
  banner.append(bannerBody, ocrBtn)

  const errorBox = el('p', 'osa-error')
  errorBox.setAttribute('role', 'alert')
  errorBox.hidden = true

  const grid = el('div', 'osa-grid')
  const stage = el('div', 'osa-stage')
  const stageBar = el('div', 'osa-stage-bar')
  const pageTitle = el('span', 'osa-page-title')
  const pageNav = el('div', 'osa-page-nav')
  pageNav.setAttribute('role', 'group')
  pageNav.setAttribute('aria-label', 'Page navigation')
  stageBar.append(pageTitle, pageNav)

  const figure = el('figure', 'osa-figure')
  const paper = el('div', 'osa-paper')
  paper.setAttribute('role', 'img')
  paper.setAttribute('aria-label', 'Document page')
  const caption = el('figcaption', 'osa-caption')
  const captionLeft = el('span')
  const captionRight = el('span')
  caption.append(captionLeft, captionRight)
  figure.append(paper, caption)

  const pageTextDetails = el('details', 'osa-page-text')
  const pageTextSummary = el('summary', '', 'Page text')
  const pageTextBody = el('pre', 'osa-page-text-body')
  pageTextBody.tabIndex = 0
  pageTextBody.setAttribute('role', 'region')
  pageTextBody.setAttribute('aria-label', 'Extracted text of current page')
  pageTextDetails.append(pageTextSummary, pageTextBody)
  stage.append(stageBar, figure, pageTextDetails)

  const desk = el('div', 'osa-desk')
  const quotesHead = el('div', 'osa-section-head')
  const quotesTitle = el('span', 'osa-section-title', 'Quotations')
  const quotesCount = el('span', 'osa-doc-ver')
  quotesHead.append(quotesTitle, quotesCount)
  const quoteList = el('div', 'osa-quote-list')
  quoteList.setAttribute('role', 'group')
  quoteList.setAttribute('aria-label', 'Quotations to review')

  const detail = el('div', 'osa-detail')
  const activeQuoteEl = el('blockquote', 'osa-active-quote')
  const facts = el('div', 'osa-facts')
  const occFact = el('div', 'osa-fact')
  const covFact = el('div', 'osa-fact')
  facts.append(occFact, covFact)

  const actionErrEl = el('p', 'osa-banner-error')
  actionErrEl.setAttribute('role', 'alert')
  actionErrEl.hidden = true

  const candidatesFieldset = el('fieldset', 'osa-candidates')
  const candidatesLegend = el('legend')
  const matchList = el('div', 'osa-match-list')
  candidatesFieldset.append(candidatesLegend, matchList)

  const actions = el('div', 'osa-actions')
  const confirmBtn = el('button', 'osa-btn-confirm')
  confirmBtn.type = 'button'
  confirmBtn.id = `osa-${uid}-confirm`
  confirmBtn.dataset.osaFocusKey = 'confirm'
  confirmBtn.append(icon(doc, ICONS.check), doc.createTextNode('Confirm match'))

  const rejectBtn = el('button', 'osa-btn-reject')
  rejectBtn.type = 'button'
  rejectBtn.id = `osa-${uid}-reject`
  rejectBtn.dataset.osaFocusKey = 'reject'
  rejectBtn.append(icon(doc, ICONS.x), doc.createTextNode('Reject all'))

  const reopenBtn = el('button', 'osa-btn-reopen')
  reopenBtn.type = 'button'
  reopenBtn.id = `osa-${uid}-reopen`
  reopenBtn.dataset.osaFocusKey = 'reopen'
  reopenBtn.append(icon(doc, ICONS.rotate), doc.createTextNode('Review again'))
  reopenBtn.hidden = true
  actions.append(confirmBtn, rejectBtn, reopenBtn)

  const shortcuts = el('p', 'osa-shortcuts', 'Keyboard: j/k quote · [/] page · Arrows pick match · c confirm · r reject')
  const emptyMsg = el('p', 'osa-empty', 'No quotations provided.')
  detail.append(activeQuoteEl, facts, actionErrEl, candidatesFieldset, actions, shortcuts)
  desk.append(quotesHead, quoteList, emptyMsg, detail)
  grid.append(stage, desk)

  const live = el('p', 'osa-sr-only')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('aria-atomic', 'true')

  root.append(toolbar, banner, errorBox, grid, live)
  if (typeof container.replaceChildren === 'function') container.replaceChildren(root)
  else container.appendChild(root)

  const announce = msg => { live.textContent = ''; live.textContent = msg }
  const isControlled = () => opts.decisions !== undefined
  const activeDecisions = () => (isControlled() ? opts.decisions : [...internalDecisions.values()])
  const activeItem = () => state?.items.find(i => i.id === activeQuoteId) ?? state?.items[0] ?? null
  const activeQuoteSpec = () => {
    const item = activeItem()
    return item ? opts.quotes.find(q => q.id === item.id) ?? null : null
  }
  const canOcrPages = () => (state?.unreadPages ?? []).filter(p => p.canOcr).map(p => p.page)

  function effectiveTheme() {
    if (themeOverride) return themeOverride
    if (opts.theme === 'light' || opts.theme === 'dark') return opts.theme
    const darkAncestor = container.closest?.('.dark, [data-theme="dark"]')
    const lightAncestor = container.closest?.('[data-theme="light"]')
    if (lightAncestor && (!darkAncestor || darkAncestor.contains(lightAncestor))) return 'light'
    if (darkAncestor) return 'dark'
    if (win?.matchMedia?.('(prefers-color-scheme: dark)')?.matches) return 'dark'
    return 'light'
  }

  function syncThemeButton() {
    const mode = themeOverride ?? opts.theme ?? 'auto'
    root.setAttribute('data-osa-theme', mode)
    const dark = effectiveTheme() === 'dark'
    themeBtn.setAttribute('aria-pressed', String(dark))
    themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme')
    themeBtn.replaceChildren(icon(doc, dark ? ICONS.sun : ICONS.moon), doc.createTextNode(dark ? 'Light' : 'Dark'))
  }

  function isVisible(node) {
    if (!node) return false
    if (typeof node.checkVisibility === 'function') return node.checkVisibility()
    let cur = node
    while (cur) { if (cur.hidden) return false; cur = cur.parentNode }
    return true
  }

  function keepFocus(preferred) {
    if (preferred && isVisible(preferred) && !preferred.disabled) {
      preferred.focus({preventScroll: true})
      return
    }
    const cur = doc.activeElement
    if (cur && root.contains(cur) && isVisible(cur) && !cur.disabled) return
    const fallbacks = [
      () => matchList.querySelector('input:not(:disabled)'),
      () => reopenBtn,
      () => rejectBtn,
      () => ocrBtn,
      () => quoteList.querySelector('[aria-pressed="true"]'),
      () => themeBtn,
    ]
    for (const get of fallbacks) {
      const target = get()
      if (target && isVisible(target) && !target.disabled && !target.closest?.('fieldset:disabled')) {
        target.focus({preventScroll: true})
        return
      }
    }
  }

  function pageCacheKey(pageMap) {
    return `${opts.scale ?? 2}|${pageMap.rotation}|${JSON.stringify(pageMap.view)}`
  }

  function drawOverlay(pageMap, item, hasCanvas) {
    const {width, height} = pageMap.size ?? {width: 612, height: 792}
    const svg = doc.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('class', 'osa-overlay')
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.setAttribute('aria-hidden', 'true')

    const svgEl = (tag, attrs, text) => {
      const node = doc.createElementNS(SVG_NS, tag)
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
      if (text !== undefined) node.textContent = text
      return node
    }

    if (!hasCanvas && pageMap.status === 'needsExtraction') {
      const pad = Math.min(width, height) * 0.08
      svg.append(svgEl('rect', {
        class: 'osa-svg-gap-box', x: pad, y: height * 0.34, width: width - pad * 2, height: Math.max(96, height * 0.28), rx: 6,
      }))
      svg.append(svgEl('text', {
        class: 'osa-svg-text', x: pad + 20, y: height * 0.44, 'font-size': Math.max(14, Math.min(22, width * 0.042)), 'font-weight': '650',
      }, `Page ${pageMap.page} — not fully read`))
      const reason = GAP_LABELS[pageMap.reason] ?? pageMap.reason
      svg.append(svgEl('text', {
        class: 'osa-svg-muted', x: pad + 20, y: height * 0.44 + Math.max(24, width * 0.06),
        'font-size': Math.max(11, Math.min(14, width * 0.028)),
      }, `Reason: ${reason}.`))
    } else if (!hasCanvas && pageMap.status === 'extracted' && pageMap.spans.length > 0 && pageMap.view) {
      const unit = pageMap.userUnit ?? 1
      for (const span of pageMap.spans) {
        const text = sliceCodePoints(pageMap.text, span.start, span.end)
        if (!text.trim()) continue
        const [blx, bly, brx, bry, , , tlx, tly] = span.quad
        const [vblx, vbly] = toViewportPoint(blx, bly, pageMap.view, pageMap.rotation).map(v => v * unit)
        const [vbrx, vbry] = toViewportPoint(brx, bry, pageMap.view, pageMap.rotation).map(v => v * unit)
        const [vtlx, vtly] = toViewportPoint(tlx, tly, pageMap.view, pageMap.rotation).map(v => v * unit)
        const spanW = Math.hypot(vbrx - vblx, vbry - vbly)
        const spanH = Math.max(6, Math.hypot(vtlx - vblx, vtly - vbly))
        const fontSize = Math.max(6, spanH * 0.85)
        const attrs = {
          class: 'osa-svg-text',
          x: vblx.toFixed(2),
          y: (vbly - spanH * 0.18).toFixed(2),
          'font-size': fontSize.toFixed(2),
        }
        const angle = Math.atan2(vbry - vbly, vbrx - vblx) * (180 / Math.PI)
        if (Math.abs(angle) > 1) attrs.transform = `rotate(${angle.toFixed(2)} ${vblx.toFixed(2)} ${vbly.toFixed(2)})`
        if (spanW > fontSize * 0.5 && Array.from(text).length >= 2 && span.dir === 'ltr' && Math.abs(angle) <= 1) {
          attrs.textLength = spanW.toFixed(2)
          attrs.lengthAdjust = 'spacingAndGlyphs'
        }
        svg.append(svgEl('text', attrs, text))
      }
    }

    const activeKey = selectedMatchKey ?? (item ? confirmedMatchKey(item) : null)
    let exactCount = 0
    let reflowCount = 0
    let anyApprox = false
    let unpositioned = 0

    if (item && pageMap.status === 'extracted') {
      for (const match of item.matches) {
        const onPage = match.ranges.filter(r => r.page === pageMap.page)
        if (!onPage.length) continue
        if (match.kind === 'exact') exactCount++
        else reflowCount++
        const selected = match.key === activeKey
        for (const range of onPage) {
          let rects = []
          try { rects = overlayFn(activeExtraction, range, 1) } catch { rects = [] }
          if (!rects.length) { unpositioned++; continue }
          for (const rect of rects) {
            if (rect.approximated) anyApprox = true
            const classes = ['osa-hl', match.kind === 'reflow' ? 'osa-hl-reflow' : 'osa-hl-exact']
            if (selected) classes.push('osa-hl-selected')
            if (rect.approximated) classes.push('osa-hl-approx')
            svg.append(svgEl('rect', {
              class: classes.join(' '),
              x: rect.x, y: rect.y, width: Math.max(rect.width, 1), height: Math.max(rect.height, 1), rx: 1.5,
            }))
          }
        }
      }
    }

    return {svg, exactCount, reflowCount, anyApprox, unpositioned, width, height}
  }

  function renderTextOnlyFallback(pageMap, item) {
    const pre = el('pre', 'osa-paper-text')
    pre.setAttribute('aria-hidden', 'true')
    const ranges = (item?.matches ?? []).flatMap(m => m.ranges.filter(r => r.page === pageMap.page))
      .sort((a, b) => a.start - b.start)
    if (!ranges.length) {
      pre.textContent = pageMap.text
      return pre
    }
    let cursor = 0
    for (const r of ranges) {
      if (r.start > cursor) pre.append(doc.createTextNode(sliceCodePoints(pageMap.text, cursor, r.start)))
      const s = Math.max(cursor, r.start)
      if (r.end > s) {
        const mark = doc.createElement('mark')
        mark.textContent = sliceCodePoints(pageMap.text, s, r.end)
        pre.append(mark)
        cursor = r.end
      }
    }
    pre.append(doc.createTextNode(sliceCodePoints(pageMap.text, cursor, Array.from(pageMap.text).length)))
    return pre
  }

  async function renderStage() {
    if (!activeExtraction || !state) return
    const seq = ++pageRenderSeq
    const pageNum = Math.min(Math.max(1, currentPage), activeExtraction.pageCount)
    currentPage = pageNum
    const pageMap = activeExtraction.pages[pageNum - 1]
    const item = activeItem()

    const labelSuffix = pageMap.label && pageMap.label !== String(pageNum) ? ` (${pageMap.label})` : ''
    pageTitle.textContent = `Page ${pageNum} of ${activeExtraction.pageCount}${labelSuffix}`

    // Page navigation controls.
    pageNav.replaceChildren()
    const prevBtn = el('button', 'osa-page-btn')
    prevBtn.type = 'button'
    prevBtn.dataset.osaFocusKey = 'page-prev'
    prevBtn.setAttribute('aria-label', 'Previous page')
    prevBtn.disabled = pageNum <= 1
    prevBtn.append(icon(doc, ICONS.prev))
    prevBtn.addEventListener('click', () => goToPage(pageNum - 1))
    pageNav.append(prevBtn)

    if (activeExtraction.pageCount <= 7) {
      for (let p = 1; p <= activeExtraction.pageCount; p++) {
        const btn = el('button', 'osa-page-btn', String(p))
        btn.type = 'button'
        btn.dataset.osaFocusKey = `page:${p}`
        btn.setAttribute('aria-pressed', String(p === pageNum))
        const unread = state.unreadPages.some(u => u.page === p)
        btn.setAttribute('aria-label', unread ? `Page ${p}, unread` : `Page ${p}`)
        btn.addEventListener('click', () => goToPage(p))
        pageNav.append(btn)
      }
    } else {
      const sel = el('select', 'osa-page-select')
      sel.setAttribute('aria-label', 'Jump to page')
      for (let p = 1; p <= activeExtraction.pageCount; p++) {
        const opt = el('option', '', `Page ${p}`)
        opt.value = String(p)
        if (p === pageNum) opt.selected = true
        sel.append(opt)
      }
      sel.addEventListener('change', () => goToPage(Number(sel.value)))
      pageNav.append(sel)
    }

    const nextBtn = el('button', 'osa-page-btn')
    nextBtn.type = 'button'
    nextBtn.dataset.osaFocusKey = 'page-next'
    nextBtn.setAttribute('aria-label', 'Next page')
    nextBtn.disabled = pageNum >= activeExtraction.pageCount
    nextBtn.append(icon(doc, ICONS.next))
    nextBtn.addEventListener('click', () => goToPage(pageNum + 1))
    pageNav.append(nextBtn)

    const key = pageCacheKey(pageMap)
    let canvas = canvasCache.get(pageNum)?.key === key ? canvasCache.get(pageNum).canvas : null
    const canDraw = Boolean(pageMap.size && (opts.renderPage || activePdfDoc))
    const show = drawnCanvas => {
      const hasCanvas = Boolean(drawnCanvas)
      const {svg, exactCount, reflowCount, anyApprox, unpositioned, width, height} = drawOverlay(pageMap, item, hasCanvas)
      paper.style.aspectRatio = `${width} / ${height}`
      if (!hasCanvas && pageMap.status === 'extracted' && pageMap.spans.length === 0) {
        paper.replaceChildren(renderTextOnlyFallback(pageMap, item))
      } else {
        paper.replaceChildren(...(hasCanvas ? [drawnCanvas] : []), svg)
      }
      const parts = []
      if (exactCount) parts.push(`${exactCount} exact ${exactCount === 1 ? 'match' : 'matches'}`)
      if (reflowCount) parts.push(`${reflowCount} reflow ${reflowCount === 1 ? 'suggestion' : 'suggestions'}`)
      const summary = parts.length ? `${parts.join(', ')} on this page` : 'No match on this page'
      paper.setAttribute('aria-label', `Page ${pageNum} of ${activeExtraction.pageCount}, ${summary}`)
      const details = [summary]
      if (anyApprox) details.push('dashed border indicates approximate highlight')
      if (unpositioned) details.push('text-only highlight (no box coordinates)')
      captionLeft.textContent = details.join(' · ')
      captionRight.textContent = hasCanvas ? (pageMap.ocr ? 'PDF canvas + OCR' : 'PDF canvas')
        : (pageMap.ocr ? 'Text view + OCR' : 'Text view')
    }

    // Draw immediately with cached canvas or text fallback, then upgrade asynchronously if rendering.
    show(canvas)
    pageTextSummary.textContent = `Text of page ${pageNum}`
    pageTextBody.setAttribute('aria-label', `Extracted text of page ${pageNum}`)
    pageTextBody.textContent = pageMap.text || 'This page has no extracted text.'
    pageTextBody.setAttribute('lang', langOf(pageMap.text))

    if (!canvas && canDraw) {
      try {
        const fresh = doc.createElement('canvas')
        const scale = opts.scale ?? 2
        if (opts.renderPage) {
          await opts.renderPage(pageNum, fresh, scale)
        } else if (activePdfDoc) {
          const pdfPage = await activePdfDoc.getPage(pageNum)
          await renderPageFn(pdfPage, fresh, scale)
        }
        if (destroyed || seq !== pageRenderSeq) return
        canvasCache.set(pageNum, {key, canvas: fresh})
        show(fresh)
      } catch {
        // Keep the text+SVG fallback already displayed.
      }
    }
  }

  function renderBanner() {
    if (!state || state.coverage === 'complete') {
      banner.hidden = true
      bannerErr.hidden = true
      return
    }
    banner.hidden = false
    const unread = state.unreadPages
    const n = unread.length
    bannerTitle.replaceChildren(
      icon(doc, ICONS.warn),
      doc.createTextNode(`Uniqueness cannot be proven — ${n} ${n === 1 ? 'page' : 'pages'} not fully read`),
    )
    const groups = new Map()
    for (const u of unread) {
      if (!groups.has(u.reason)) groups.set(u.reason, [])
      groups.get(u.reason).push(u.page)
    }
    const breakdown = [...groups.entries()].map(([reason, pages]) =>
      `${formatPageList(pages)}: ${GAP_LABELS[reason] ?? reason}.`).join(' ')
    const hasLimit = unread.some(u => u.reason === 'limit') || Boolean(activeExtraction?.truncated)
    const tail = hasLimit
      ? ' Confirmations cannot be saved while pages are omitted by an extraction limit.'
      : ' Matches on read pages cannot prove no other copy exists elsewhere in the document.'
    bannerText.textContent = `${breakdown}${tail}`

    if (ocrError) {
      bannerErr.textContent = ocrError
      bannerErr.hidden = false
    } else {
      bannerErr.hidden = true
      bannerErr.textContent = ''
    }

    const pages = canOcrPages()
    if (opts.onRequestOcr && pages.length > 0) {
      ocrBtn.hidden = false
      ocrBtn.setAttribute('aria-disabled', String(ocrBusy))
      const label = ocrBusy
        ? `Running OCR on ${formatPageList(pages).toLowerCase()}…`
        : `${ocrError ? 'Retry' : 'Run'} OCR on ${formatPageList(pages).toLowerCase()}`
      ocrBtn.replaceChildren(icon(doc, ICONS.scan), doc.createTextNode(label))
    } else {
      ocrBtn.hidden = true
    }
  }

  function describeItemFact(item) {
    if (item.status === 'confirmed') {
      const dec = item.decision.decision
      const where = dec.method === 'reflow' ? formatRangePages(dec.segments) : `page ${dec.anchor.page}`
      return ['ok', `Confirmed on ${where}. This records your choice of occurrence only.`]
    }
    if (item.status === 'rejected') return ['neutral', 'All listed matches were rejected. The original anchor is unchanged.']
    if (item.status === 'reopened') {
      const why = item.reasons.map(r => REASON_TEXT[r] ?? r).join(' ')
      return ['danger', `Earlier decision reopened. ${why || 'Review the current matches again.'}`]
    }
    if (item.status === 'needsExtraction') return ['warn', 'No match in the text read so far. Some pages remain unread.']
    if (item.status === 'missing') return ['neutral', 'No match found in the extracted document text.']
    return ['warn', 'Not decided yet. Select a match below and confirm, or reject all.']
  }

  function describeCoverageFact(item) {
    const readCount = state.pageCount - state.unreadPages.length
    const base = `${readCount} of ${state.pageCount} ${state.pageCount === 1 ? 'page' : 'pages'} fully read.`
    const exactMatches = item.matches.filter(m => m.kind === 'exact')
    const hasReflow = item.matches.some(m => m.kind === 'reflow')
    if (state.coverage === 'partial') return ['warn', `Partial coverage — ${base} Uniqueness is not proven.`]
    if (exactMatches.length > 1 || exactMatches[0]?.candidate.multipleMatches) {
      return ['warn', `Complete coverage — ${base} Multiple exact occurrences exist.`]
    }
    if (exactMatches.length === 1 && exactMatches[0].candidate.uniquenessProven && !hasReflow) {
      return ['ok', `Complete coverage — ${base} One exact match in the document.`]
    }
    if (hasReflow) return ['warn', `Complete coverage — ${base} Reflow suggestions never establish uniqueness.`]
    return ['ok', `Complete coverage — ${base}`]
  }

  function setFact(node, heading, tone, text) {
    node.dataset.tone = tone
    const strong = el('strong', '', heading)
    node.replaceChildren(strong, doc.createTextNode(text))
  }

  function makeBadge(cls, text) { return el('span', `osa-badge ${cls}`, text) }

  function renderMatchCard(match, index, item, deciding, checkedKey) {
    const card = el('label', 'osa-match-card')
    const selected = match.key === checkedKey
    card.dataset.selected = String(selected)
    const head = el('span', 'osa-match-head')
    const radio = el('input', 'osa-match-radio')
    radio.type = 'radio'
    radio.name = `osa-match-${uid}`
    radio.id = `osa-${uid}-match-${index}`
    radio.dataset.osaFocusKey = `match:${match.key}`
    radio.checked = selected
    radio.disabled = !deciding
    radio.addEventListener('change', () => {
      if (!deciding) return
      selectedMatchKey = match.key
      actionError = null
      const firstPage = match.ranges[0]?.page
      if (firstPage && firstPage !== currentPage) currentPage = firstPage
      render({preferredFocus: null, preserveFocus: true})
    })
    head.append(radio, doc.createTextNode(formatRangePages(match.ranges)))

    if (match.kind === 'exact') {
      head.append(makeBadge('osa-badge-exact', 'Exact match'))
    } else {
      head.append(makeBadge('osa-badge-reflow', 'Reflow suggestion'))
    }
    const approx = match.ranges.some(r => {
      try { return overlayFn(activeExtraction, r, 1).some(b => b.approximated) } catch { return false }
    })
    if (approx) head.append(makeBadge('osa-badge-approx', 'Approximate'))

    const meta = el('span', 'osa-match-meta')
    if (match.kind === 'exact') {
      const c = match.candidate
      const pageMap = activeExtraction.pages[c.page - 1]
      const src = pageMap?.ocr ? `OCR ${Math.round(pageMap.ocr.confidence * 100)}%` : 'Text layer'
      meta.append(makeBadge('osa-badge-pill', src), makeBadge('osa-badge-pill', `[${c.start}, ${c.end})`))
    } else {
      const s = match.suggestion
      for (const t of s.transforms ?? []) {
        meta.append(makeBadge('osa-badge-pill', TRANSFORM_LABELS[t] ?? t))
      }
      if (!s.transforms?.length) meta.append(makeBadge('osa-badge-pill', 'Unchanged text'))
      if (s.contextAgreement && s.contextAgreement !== 'not-checked') {
        meta.append(makeBadge('osa-badge-pill', `Context: ${s.contextAgreement}`))
      }
      if (s.skipped?.length) {
        meta.append(makeBadge('osa-badge-pill', `${s.skipped.length} skipped ${s.skipped.length === 1 ? 'region' : 'regions'}`))
      }
    }

    const ctx = el('span', 'osa-match-context')
    if (match.kind === 'exact') {
      const c = match.candidate
      appendContext(doc, ctx, c.prefix, c.quote, c.suffix)
      ctx.setAttribute('lang', langOf(c.quote))
    } else {
      const s = match.suggestion
      if (s.segments.length === 1) {
        appendContext(doc, ctx, s.prefix, s.segments[0].quote, s.suffix)
      } else {
        for (const [si, seg] of s.segments.entries()) {
          const line = el('span', 'osa-match-seg')
          const tag = el('span', 'osa-doc-ver', `p.${seg.page} `)
          line.append(tag)
          appendContext(doc, line, si === 0 ? s.prefix : '', seg.quote, si === s.segments.length - 1 ? s.suffix : '')
          ctx.append(line)
        }
      }
      ctx.setAttribute('lang', langOf(s.segments.map(seg => seg.quote).join(' ')))
    }

    card.append(head, meta, ctx)
    return card
  }

  function render({preferredFocus = null, preserveFocus = true} = {}) {
    if (destroyed) return
    const wasInside = preserveFocus && doc.activeElement && root.contains(doc.activeElement)
    const prevKey = wasInside ? doc.activeElement.dataset?.osaFocusKey : null

    syncThemeButton()

    if (loadError) {
      errorBox.textContent = loadError
      errorBox.hidden = false
      grid.hidden = true
      banner.hidden = true
      docIdEl.textContent = opts.document?.id ?? 'Document'
      docVerEl.textContent = opts.document?.version ? `v${opts.document.version}` : ''
      coverageBadge.hidden = true
      progressEl.textContent = ''
      return
    }
    errorBox.hidden = true

    if (!state) {
      grid.hidden = true
      banner.hidden = true
      docIdEl.textContent = opts.document?.id ?? 'Loading…'
      docVerEl.textContent = ''
      coverageBadge.hidden = false
      coverageBadge.className = 'osa-badge osa-badge-pill'
      coverageBadge.textContent = 'Loading…'
      progressEl.textContent = ''
      return
    }

    grid.hidden = false
    docIdEl.textContent = state.document.id
    docVerEl.textContent = `${state.document.scope} · v${state.document.version}`
    const readCount = state.pageCount - state.unreadPages.length
    coverageBadge.hidden = false
    coverageBadge.className = `osa-badge ${state.coverage === 'complete' ? 'osa-badge-complete' : 'osa-badge-partial'}`
    coverageBadge.textContent = state.coverage === 'complete'
      ? `Complete · ${readCount}/${state.pageCount} pages`
      : `Partial · ${readCount}/${state.pageCount} pages`

    const decided = state.items.filter(i => i.status === 'confirmed' || i.status === 'rejected').length
    progressEl.textContent = `${decided} of ${state.items.length} decided`

    renderBanner()

    // Ensure activeQuoteId and selectedMatchKey remain valid.
    if (!state.items.some(i => i.id === activeQuoteId)) {
      activeQuoteId = state.items[0]?.id ?? null
      selectedMatchKey = null
    }
    const item = activeItem()
    if (selectedMatchKey && !item?.matches.some(m => m.key === selectedMatchKey)) {
      selectedMatchKey = null
    }

    quotesCount.textContent = `${state.items.length} ${state.items.length === 1 ? 'item' : 'items'}`
    quoteList.replaceChildren(...state.items.map(entry => {
      const btn = el('button', 'osa-quote-btn')
      btn.type = 'button'
      btn.dataset.osaFocusKey = `quote:${entry.id}`
      btn.setAttribute('aria-pressed', String(entry.id === item?.id))
      const label = el('span', 'osa-quote-label', entry.label)
      label.setAttribute('lang', langOf(entry.label))
      const right = el('span', 'osa-quote-right')
      right.append(makeBadge(`osa-badge-${entry.status}`, STATUS_LABELS[entry.status] ?? entry.status))
      btn.append(label, right)
      btn.addEventListener('click', () => selectQuote(entry.id, true))
      return btn
    }))

    if (!item) {
      emptyMsg.hidden = false
      detail.hidden = true
    } else {
      emptyMsg.hidden = true
      detail.hidden = false
      const spec = activeQuoteSpec()
      const quoteText = spec && 'quote' in spec.ref ? spec.ref.quote : item.label
      activeQuoteEl.textContent = quoteText
      activeQuoteEl.setAttribute('lang', langOf(quoteText))

      const [occTone, occText] = describeItemFact(item)
      const [covTone, covText] = describeCoverageFact(item)
      setFact(occFact, 'This occurrence', occTone, occText)
      setFact(covFact, 'Whole document', covTone, covText)

      if (actionError) {
        actionErrEl.textContent = actionError
        actionErrEl.hidden = false
      } else {
        actionErrEl.hidden = true
        actionErrEl.textContent = ''
      }

      const deciding = item.status === 'needsChoice' || item.status === 'reopened'
      const hasMatches = item.matches.length > 0
      const checkedKey = deciding ? selectedMatchKey : confirmedMatchKey(item)
      candidatesFieldset.hidden = !hasMatches
      candidatesFieldset.disabled = !deciding

      const exactN = item.matches.filter(m => m.kind === 'exact').length
      const reflowN = item.matches.filter(m => m.kind === 'reflow').length
      const counts = []
      if (exactN) counts.push(`${exactN} exact ${exactN === 1 ? 'match' : 'matches'}`)
      if (reflowN) counts.push(`${reflowN} reflow ${reflowN === 1 ? 'suggestion' : 'suggestions'}`)
      const suffix = item.truncated ? ' (more exist)' : ''
      candidatesLegend.textContent = deciding
        ? `${counts.join(', ')}${suffix} — choose one to confirm`
        : `${counts.join(', ')}${suffix}`

      matchList.replaceChildren(...item.matches.map((m, i) => renderMatchCard(m, i, item, deciding, checkedKey)))

      confirmBtn.hidden = !deciding || !hasMatches
      confirmBtn.setAttribute('aria-disabled', String(!selectedMatchKey))
      rejectBtn.hidden = !deciding || !hasMatches
      reopenBtn.hidden = item.status !== 'confirmed' && item.status !== 'rejected'
    }

    renderStage()

    if (preferredFocus) {
      keepFocus(preferredFocus)
    } else if (wasInside) {
      const esc = win?.CSS?.escape ? win.CSS.escape(prevKey) : prevKey.replace(/["\\]/g, '\\$&')
      const target = prevKey ? root.querySelector(`[data-osa-focus-key="${esc}"]`) : null
      if (target && isVisible(target) && !target.disabled && !target.closest?.('fieldset:disabled')) {
        target.focus({preventScroll: true})
      } else {
        keepFocus(null)
      }
    }
  }

  function recompute(renderOpts) {
    if (!activeExtraction) return
    try {
      const input = {
        extraction: activeExtraction,
        document: opts.document,
        quotes: opts.quotes,
        decisions: activeDecisions(),
        ...searchOptions(opts),
      }
      state = computeReviewStateWith(input, hooks)
      loadError = null
    } catch (err) {
      state = null
      loadError = `Could not prepare review (${err?.message ?? 'invalid input'}).`
    }
    render(renderOpts)
  }

  function goToPage(page) {
    if (!activeExtraction) return
    const clamped = Math.min(Math.max(1, page), activeExtraction.pageCount)
    if (clamped === currentPage) return
    const prevKey = doc.activeElement?.dataset?.osaFocusKey
    currentPage = clamped
    renderStage()
    announce(`Showing page ${clamped} of ${activeExtraction.pageCount}.`)
    if (prevKey?.startsWith('page')) {
      const next = pageNav.querySelector(`[data-osa-focus-key="${prevKey}"]`)
      if (next && !next.disabled) next.focus({preventScroll: true})
      else pageNav.querySelector('button:not(:disabled), select')?.focus({preventScroll: true})
    }
  }

  function selectQuote(id, jumpToPage = true) {
    if (!state) return
    const item = state.items.find(i => i.id === id)
    if (!item) return
    activeQuoteId = item.id
    selectedMatchKey = null
    actionError = null
    if (jumpToPage) {
      const preferred = item.matches.find(m => m.key === confirmedMatchKey(item)) ?? item.matches[0]
      if (preferred?.ranges[0]?.page) currentPage = preferred.ranges[0].page
    }
    render({preserveFocus: true})
    announce(`Selected quotation: ${item.label}. ${STATUS_LABELS[item.status] ?? item.status}.`)
  }

  async function releaseOwnedTask() {
    const task = ownedTask
    ownedTask = null
    if (task && typeof task.destroy === 'function') {
      try { await task.destroy() } catch { /* ignore */ }
    }
  }

  let inputShape
  function contentChanged() {
    if (!opts.extraction) return false
    try {
      const shape = extractionShape(opts.extraction)
      return !shape || shape.length !== inputShape?.length || shape.some(({text, count}, i) =>
        text !== inputShape[i].text || count !== inputShape[i].count)
    } catch {
      return true
    }
  }

  async function loadSource(waitingForSource = false) {
    const seq = ++loadSeq
    ++pageRenderSeq
    for (const node of [paper, pageTitle, pageNav, pageTextBody, coverageBadge, quoteList, activeQuoteEl, matchList, live]) {
      node.replaceChildren()
    }
    ocrBusy = false
    activeExtraction = null
    activePdfDoc = null
    state = null
    canvasCache.clear()
    loadError = null
    actionError = null
    ocrError = null
    // Snapshot the replacement before yielding to the previous PDF's cleanup.
    let supplied
    inputShape = null
    if (opts.extraction) {
      try {
        supplied = reviewExtraction(opts.extraction)
        inputShape = extractionShape(supplied)
      } catch {
        loadError = 'Could not prepare review (invalid extraction).'
        render({preserveFocus: false})
        await releaseOwnedTask()
        return
      }
    }
    if (ownedTask) {
      render({preserveFocus: false})
      await releaseOwnedTask()
      if (destroyed || seq !== loadSeq) return
    }
    if (supplied) {
      activePdfDoc = opts.pdfDocument ?? null
      activeExtraction = supplied
      recompute({preserveFocus: false})
      const first = activeItem()
      if (first?.matches[0]?.ranges[0]?.page) {
        currentPage = first.matches[0].ranges[0].page
        renderStage()
      }
      return
    }
    if (opts.pdfDocument) {
      activePdfDoc = opts.pdfDocument
      render({preserveFocus: false})
      try {
        const extracted = await extractPdf(opts.pdfDocument)
        if (destroyed || seq !== loadSeq) return
        activeExtraction = extracted
        recompute({preserveFocus: false})
        const first = activeItem()
        if (first?.matches[0]?.ranges[0]?.page) {
          currentPage = first.matches[0].ranges[0].page
          renderStage()
        }
      } catch (err) {
        if (destroyed || seq !== loadSeq) return
        loadError = `Could not extract PDF (${err?.message ?? 'invalid PDF document'}).`
        render({preserveFocus: false})
      }
      return
    }
    if (opts.pdf instanceof Uint8Array && opts.pdf.byteLength > 0) {
      render({preserveFocus: false})
      let task = null
      try {
        const lib = opts.pdfjs ?? await loadPdfJs()
        if (destroyed || seq !== loadSeq) return
        const copy = new Uint8Array(opts.pdf.byteLength)
        copy.set(opts.pdf)
        task = lib.getDocument({data: copy, isEvalSupported: false, verbosity: 0})
        const pdfDoc = await task.promise
        if (destroyed || seq !== loadSeq) { await task.destroy?.().catch(() => {}); return }
        ownedTask = task
        activePdfDoc = pdfDoc
        const extracted = await extractPdf(pdfDoc)
        if (destroyed || seq !== loadSeq) return
        activeExtraction = extracted
        recompute({preserveFocus: false})
        const first = activeItem()
        if (first?.matches[0]?.ranges[0]?.page) {
          currentPage = first.matches[0].ranges[0].page
          renderStage()
        }
      } catch (err) {
        if (task && task !== ownedTask) await task.destroy?.().catch(() => {})
        if (destroyed || seq !== loadSeq) return
        loadError = err?.message === 'pdfjs-dist is not installed'
          ? 'PDF.js is not installed. Pass an extraction or install pdfjs-dist.'
          : 'Could not open this PDF file.'
        render({preserveFocus: false})
      }
      return
    }
    if (!waitingForSource) loadError = 'No PDF source was provided. Pass extraction, pdfDocument, or pdf bytes.'
    render({preserveFocus: false})
  }

  // Only an explicit click or key press on the Confirm button invokes confirmation with humanSelected: true.
  confirmBtn.addEventListener('click', () => {
    const item = activeItem()
    const spec = activeQuoteSpec()
    if (!item || !spec || !activeExtraction) return
    if (item.status !== 'needsChoice' && item.status !== 'reopened') return
    if (!selectedMatchKey) {
      announce('Select a match before confirming.')
      const firstRadio = matchList.querySelector('input:not(:disabled)')
      firstRadio?.focus({preventScroll: true})
      return
    }
    const match = item.matches.find(m => m.key === selectedMatchKey)
    if (!match) return
    const identity = state.document
    let result
    if (match.kind === 'exact') {
      result = confirmPdfRelocation(spec.ref, activeExtraction, identity, match.candidate, {humanSelected: true})
    } else if (typeof hooks?.confirmPdfReflow === 'function') {
      const ref = isSpanRef(spec.ref) ? spec.ref : plainAnchorOf(spec.ref)
      result = hooks.confirmPdfReflow(ref, activeExtraction, identity, match.suggestion, {humanSelected: true})
    } else {
      result = {status: 'reopenReview', reasons: ['staleCandidate']}
    }
    if (result.status !== 'confirmed') {
      actionError = `Could not confirm: ${result.reasons.map(r => REASON_TEXT[r] ?? r).join(' ')}`
      recompute({preserveFocus: true})
      announce(actionError)
      return
    }
    const entry = seal({quoteId: item.id, type: 'confirmed', ref: originalRef(spec.ref), decision: result})
    actionError = null
    if (!isControlled()) internalDecisions.set(item.id, entry)
    recompute({preferredFocus: isControlled() ? null : reopenBtn, preserveFocus: true})
    opts.onConfirm?.(entry)
    const where = result.method === 'reflow' ? formatRangePages(result.segments) : `page ${result.anchor.page}`
    const covNote = state.coverage === 'partial' ? ' Document coverage is partial; uniqueness is not proven.' : ''
    announce(`Confirmed on ${where}.${covNote}`)
  })

  rejectBtn.addEventListener('click', () => {
    const item = activeItem()
    if (!item || !state || !activeExtraction) return
    if (item.status !== 'needsChoice' && item.status !== 'reopened') return
    const entry = seal({quoteId: item.id, type: 'rejected', ref: originalRef(activeQuoteSpec().ref),
      version: state.document.version, extractionId: activeExtraction.extractionId})
    selectedMatchKey = null
    actionError = null
    if (!isControlled()) internalDecisions.set(item.id, entry)
    recompute({preferredFocus: isControlled() ? null : reopenBtn, preserveFocus: true})
    opts.onReject?.(entry)
    announce('All matches rejected. The original anchor is unchanged.')
  })

  reopenBtn.addEventListener('click', () => {
    const item = activeItem()
    if (!item || !state) return
    selectedMatchKey = null
    actionError = null
    if (!isControlled()) internalDecisions.delete(item.id)
    recompute({preserveFocus: false})
    opts.onReopen?.(item.id)
    const firstRadio = matchList.querySelector('input:not(:disabled)')
    keepFocus(firstRadio)
    announce('Review reopened. Select a match to confirm, or reject all.')
  })

  ocrBtn.addEventListener('click', async () => {
    if (ocrBusy || !opts.onRequestOcr || !state) return
    const pages = canOcrPages()
    if (!pages.length) return
    const mySeq = loadSeq
    const hadFocus = doc.activeElement === ocrBtn
    ocrBusy = true
    ocrError = null
    renderBanner()
    announce(`Running OCR on ${formatPageList(pages).toLowerCase()}.`)
    try {
      const updated = await opts.onRequestOcr(pages)
      if (destroyed || mySeq !== loadSeq) return
      ocrBusy = false
      if (updated && isRecord(updated)) {
        // Validate before replacing.
        const nextExtraction = reviewExtraction(updated)
        computeReviewStateWith({
          extraction: nextExtraction,
          document: opts.document,
          quotes: opts.quotes,
          decisions: activeDecisions(),
          ...searchOptions(opts),
        }, hooks)
        activeExtraction = nextExtraction
        for (const [p, cached] of canvasCache) {
          const pm = nextExtraction.pages[p - 1]
          if (!pm || cached.key !== pageCacheKey(pm)) canvasCache.delete(p)
        }
        recompute({preserveFocus: true})
        if (hadFocus) keepFocus(null)
        const item = activeItem()
        const reopened = item?.status === 'reopened' ? ' The active quotation was reopened for review.' : ''
        announce(`OCR complete for ${formatPageList(pages).toLowerCase()}.${reopened}`)
      } else {
        renderBanner()
        if (hadFocus) keepFocus(ocrBtn)
      }
    } catch {
      if (destroyed || mySeq !== loadSeq) return
      ocrBusy = false
      ocrError = 'OCR failed. Coverage is still partial. Select Retry OCR to try again.'
      renderBanner()
      announce(ocrError)
      if (hadFocus) ocrBtn.focus({preventScroll: true})
    }
  })

  themeBtn.addEventListener('click', () => {
    themeOverride = effectiveTheme() === 'dark' ? 'light' : 'dark'
    syncThemeButton()
    announce(`Switched to ${themeOverride} theme.`)
  })

  const onKeyDown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (isTextEntry(event.target)) return
    const key = event.key
    if ((key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') &&
      event.target?.classList?.contains('osa-quote-btn')) {
      const buttons = [...quoteList.querySelectorAll('.osa-quote-btn')]
      const idx = buttons.indexOf(event.target)
      if (idx < 0 || !buttons.length) return
      event.preventDefault()
      const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1
        : (idx + (key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
      buttons[next].focus({preventScroll: true})
      return
    }
    if (!state) return
    if (key === 'j' || key === 'k') {
      if (!state.items.length) return
      event.preventDefault()
      const idx = state.items.findIndex(i => i.id === activeQuoteId)
      const next = (idx + (key === 'j' ? 1 : -1) + state.items.length) % state.items.length
      selectQuote(state.items[next].id, true)
      const btn = quoteList.querySelectorAll('.osa-quote-btn')[next]
      btn?.focus({preventScroll: true})
    } else if (key === '[') {
      if (currentPage > 1) { event.preventDefault(); goToPage(currentPage - 1) }
    } else if (key === ']') {
      if (currentPage < state.pageCount) { event.preventDefault(); goToPage(currentPage + 1) }
    } else if (key === 'c') {
      if (isVisible(confirmBtn)) { event.preventDefault(); confirmBtn.focus({preventScroll: true}) }
    } else if (key === 'r') {
      if (isVisible(rejectBtn)) { event.preventDefault(); rejectBtn.focus({preventScroll: true}) }
      else if (isVisible(reopenBtn)) { event.preventDefault(); reopenBtn.focus({preventScroll: true}) }
    }
  }
  root.addEventListener('keydown', onKeyDown)

  const mql = win?.matchMedia?.('(prefers-color-scheme: dark)') ?? null
  const onMediaChange = () => { if (!themeOverride && (opts.theme ?? 'auto') === 'auto') syncThemeButton() }
  mql?.addEventListener?.('change', onMediaChange)

  // Start initial load. When extraction is supplied, this populates `state` synchronously before the first await.
  const ready = loadSource()

  return Object.freeze({
    ready,
    getState() { return state },
    update(changes) {
      if (destroyed) return
      const next = validateViewerOptions(changes, true)
      const prev = opts
      const sources = ['extraction', 'pdfDocument', 'pdf']
      opts = {...opts, ...next}
      const differentFile = prev.document?.scope !== opts.document?.scope || prev.document?.id !== opts.document?.id
      const identityChanged = differentFile || prev.document?.version !== opts.document?.version
      if (identityChanged || sources.some(key => next[key] != null && next[key] !== prev[key])) {
        for (const key of sources) if (!Object.hasOwn(next, key)) delete opts[key]
      }
      if (Object.hasOwn(next, 'theme') && next.theme !== prev.theme) themeOverride = null
      if (identityChanged) {
        for (const key of ['onConfirm', 'onReject', 'onReopen', 'onRequestOcr', 'renderPage']) {
          if (!Object.hasOwn(next, key)) delete opts[key]
        }
      }
      if (differentFile) {
        internalDecisions.clear()
        activeQuoteId = null
        selectedMatchKey = null
        currentPage = 1
        actionError = null
      }
      if (Object.hasOwn(next, 'scale') || Object.hasOwn(next, 'renderPage')) canvasCache.clear()
      const sourceChanged = sources.some(key => opts[key] !== prev[key])
      if (sourceChanged && !Object.hasOwn(next, 'renderPage')) delete opts.renderPage
      if (identityChanged || sourceChanged || opts.pdfjs !== prev.pdfjs || contentChanged()) {
        loadSource(identityChanged)
      } else if (activeExtraction && !['quotes', 'decisions', 'maxCandidates', ...SEARCH_FLAGS].some(key => Object.hasOwn(next, key))) {
        render({preserveFocus: true})
      } else if (activeExtraction) {
        recompute({preserveFocus: true})
      } else {
        syncThemeButton()
      }
    },
    focusQuote(id) {
      if (destroyed || !state) return
      const idx = state.items.findIndex(i => i.id === id)
      if (idx < 0) return
      selectQuote(id, true)
      quoteList.querySelectorAll('.osa-quote-btn')[idx]?.focus({preventScroll: true})
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      loadSeq++
      pageRenderSeq++
      root.removeEventListener('keydown', onKeyDown)
      mql?.removeEventListener?.('change', onMediaChange)
      canvasCache.clear()
      releaseOwnedTask()
      root.remove()
      detachStyles?.()
    },
  })
}

export function createReviewViewer(container, options, helpers) {
  return createReviewViewerWith(container, options, defaultHooks(), helpers)
}
