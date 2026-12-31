#!/usr/bin/env node
// Deterministic real-files evaluation runner for open-source-anchor across RF-01..RF-30.
// Supports:
//   --mode default  (zero new options; measures out-of-the-box behavior)
//   --mode strict   (gracefully detects & enables evidence:'strict', mergedRuns:true,
//                    annotationText:true, layoutCopies:true, inferredSpaces:true when present)
//   --out <json>    write full JSON report
//   --md <md>       write human-readable Markdown report
//
// Key truthfulness rules:
//   - A target quote from MANIFEST.json that is NOT found in extracted text is ALWAYS recorded
//     as a real finding (notFound: true), NEVER silently substituted with another quote.
//   - Each file is queried with typed human quotes matching visual ground truth.

import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join, resolve as resolvePath} from 'node:path'
import {fileURLToPath} from 'node:url'
import {deflateSync, inflateSync} from 'node:zlib'
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs'
import {anchor} from '../index.js'
import {
  confirmPdfReflow,
  confirmPdfRelocation,
  extractPdf,
  extractPdfBytes,
  highlight,
  pdfSource,
  relocatePdf,
  relocatePdfReflow,
  resolvePdf,
  revalidatePdfConfirmation,
  revalidatePdfReflow,
} from '../pdf.js'
import {fromSpecificResource, pageResources, toSpecificResource} from '../w3c.js'
import {computeReviewState, overlayRects} from '../viewer.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const CORPUS_DIR = join(ROOT, 'eval/real-files')
const FILES_DIR = join(CORPUS_DIR, 'files')
const MANIFEST_PATH = join(CORPUS_DIR, 'MANIFEST.json')
const CMAPS_URL = join(ROOT, 'node_modules/pdfjs-dist/cmaps/')
const STANDARD_FONTS_URL = join(ROOT, 'node_modules/pdfjs-dist/standard_fonts/')

// Parse CLI flags
const args = process.argv.slice(2)
let outJsonPath = null
let outMdPath = null
let mode = 'default'
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out' && args[i + 1]) outJsonPath = args[++i]
  else if (args[i] === '--md' && args[i + 1]) outMdPath = args[++i]
  else if (args[i] === '--mode' && args[i + 1]) mode = args[++i]
}
if (mode !== 'default' && mode !== 'strict') {
  console.error(`Invalid --mode "${mode}". Use "default" or "strict".`)
  process.exit(1)
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
const OPS = pdfjs.OPS

// ---------------------------------------------------------------------------
// Graceful capability detection for --mode strict
// ---------------------------------------------------------------------------
async function detectStrictCapabilities() {
  const caps = {
    evidence: false,
    mergedRuns: false,
    annotationText: false,
    layoutCopies: false,
    inferredSpaces: false,
  }
  if (mode !== 'strict') return caps

  const dummyDoc = {
    numPages: 1,
    async getPage() {
      return {
        view: [0, 0, 200, 200],
        rotate: 0,
        async getTextContent() {
          return {items: [{str: 'Hello world', width: 60, height: 12, transform: [12, 0, 0, 12, 10, 100], hasEOL: true}]}
        },
        async getAnnotations() { return [] },
      }
    },
  }

  for (const [k, val] of [['evidence', 'strict'], ['mergedRuns', true], ['annotationText', true]]) {
    try {
      await extractPdf(dummyDoc, {[k]: val})
      caps[k] = true
    } catch {
      caps[k] = false
    }
  }

  const ext = await extractPdf(dummyDoc)
  const id1 = {scope: 'cap', id: 'probe', version: '1'}
  const id2 = {scope: 'cap', id: 'probe', version: '2'}
  const src = pdfSource(ext, id1)
  const ref = anchor(src, {page: 1, start: 0, end: 5})

  try {
    relocatePdf(ref, ext, id2, {layoutCopies: true})
    caps.layoutCopies = true
  } catch {
    caps.layoutCopies = false
  }
  try {
    relocatePdfReflow(ref, ext, id2, {inferredSpaces: true})
    caps.inferredSpaces = true
  } catch {
    caps.inferredSpaces = false
  }

  return caps
}

const strictCaps = await detectStrictCapabilities()

function buildExtractOptions() {
  if (mode !== 'strict') return undefined
  const opts = {}
  if (strictCaps.evidence) opts.evidence = 'strict'
  if (strictCaps.mergedRuns) opts.mergedRuns = true
  if (strictCaps.annotationText) opts.annotationText = true
  return Object.keys(opts).length ? opts : undefined
}

function buildRelocateOptions(base = {}) {
  const opts = {...base}
  if (mode === 'strict' && strictCaps.layoutCopies) opts.layoutCopies = true
  return opts
}

function buildReflowOptions(base = {}) {
  const opts = {...base}
  if (mode === 'strict' && strictCaps.inferredSpaces) opts.inferredSpaces = true
  return opts
}

const extractOpts = buildExtractOptions()

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Find an EXACT typed human quote in pdfSource pages, allowing whitespace/newline differences only. */
function findTypedExact(source, typed, {allowVerticalCjkBreaks = false} = {}) {
  const esc = s => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  const trimmed = typed.trim()
  if (!trimmed) return null
  if (allowVerticalCjkBreaks) {
    // Vertical CJK puts \n between every CJK character in PDF.js text; allow optional \n between chars (NOT spaces)
    const reVert = new RegExp([...trimmed].map(esc).join('\\n?'), 'u')
    for (let i = 0; i < source.pages.length; i++) {
      const text = source.pages[i]
      const hit = reVert.exec(text)
      if (hit) {
        const start = [...text.slice(0, hit.index)].length
        const end = [...text.slice(0, hit.index + hit[0].length)].length
        return {page: i + 1, start, end, matchedText: hit[0]}
      }
    }
    return null
  }
  const words = trimmed.split(/\s+/)
  const reWs = new RegExp(words.map(esc).join('\\s+'), 'u')
  for (let i = 0; i < source.pages.length; i++) {
    const text = source.pages[i]
    const hit = reWs.exec(text)
    if (hit) {
      const start = [...text.slice(0, hit.index)].length
      const end = [...text.slice(0, hit.index + hit[0].length)].length
      return {page: i + 1, start, end, matchedText: hit[0]}
    }
  }
  return null
}

/** Find a quote in v1 source for pair anchoring (also allows Chrome hyphens:auto soft/line-break hyphens). */
function findPairOrigin(source, typed) {
  const exact = findTypedExact(source, typed)
  if (exact) return exact
  const esc = s => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  const words = typed.trim().split(/\s+/)
  const reHyphen = new RegExp(
    words.map(w => [...w].map(esc).join('(?:[\\u00AD\\u2010-]\\s*)?')).join('\\s+'),
    'u'
  )
  for (let i = 0; i < source.pages.length; i++) {
    const text = source.pages[i]
    const hit = reHyphen.exec(text)
    if (hit) {
      const start = [...text.slice(0, hit.index)].length
      const end = [...text.slice(0, hit.index + hit[0].length)].length
      return {page: i + 1, start, end, matchedText: hit[0]}
    }
  }
  return null
}

/** Ask the library's public API (relocatePdf + relocatePdfReflow) for a human-typed quote on an extraction. */
function searchTypedQuote(typed, extraction, identity) {
  const typedId = {scope: identity.scope, id: identity.id, version: 'typed-query'}
  const querySrc = {scope: typedId.scope, id: typedId.id, version: typedId.version, pages: [typed]}
  const ref = anchor(querySrc, {page: 1, start: 0, end: [...typed].length})
  const exact = relocatePdf(ref, extraction, identity, buildRelocateOptions({includeContext: true}))
  const reflow = relocatePdfReflow(ref, extraction, identity, buildReflowOptions({includeContext: true}))
  return {exact, reflow}
}

/** Pick an extracted non-blank span solely for checking highlight() coordinate finiteness when targetQuote was notFound. */
function pickGeometrySanityRange(source) {
  for (let i = 0; i < source.pages.length; i++) {
    const text = source.pages[i]
    const m = /\S(?:[^\n]{4,48}\S)?/u.exec(text)
    if (m) {
      const start = [...text.slice(0, m.index)].length
      const end = [...text.slice(0, m.index + m[0].length)].length
      return {page: i + 1, start, end}
    }
  }
  return null
}

/** Summarize control chars, U+FFFD, PUA chars, Arabic lam-alef swaps, and Indic vowel/virama misordering. */
function inspectExtractedText(text) {
  let controlCount = 0
  const controlCodes = new Set()
  let replacementCount = 0
  let puaCount = 0
  let puaAdjacentToText = 0
  let puaAdjacentPair = 0
  let indicMisplacedVowel = false
  const cps = [...text]

  // Indic dependent vowel signs & virama across Devanagari, Bengali, Gurmukhi, Gujarati, Oriya, Tamil, Telugu, Kannada, Malayalam
  const isIndicVowelOrVirama = cp =>
    (cp >= 0x093E && cp <= 0x094D) ||
    (cp >= 0x09BE && cp <= 0x09CD) ||
    (cp >= 0x0A3E && cp <= 0x0A4D) ||
    (cp >= 0x0ABE && cp <= 0x0ACD) ||
    (cp >= 0x0B3E && cp <= 0x0B4D) ||
    (cp >= 0x0BBE && cp <= 0x0BCD) ||
    (cp >= 0x0C3E && cp <= 0x0C4D) ||
    (cp >= 0x0CBE && cp <= 0x0CCD) ||
    (cp >= 0x0D3E && cp <= 0x0D4D)

  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i].codePointAt(0)
    if (cp === 0xFFFD) replacementCount++
    else if ((cp < 0x20 && cp !== 0x09 && cp !== 0x0A && cp !== 0x0D) || (cp >= 0x7F && cp <= 0x9F)) {
      controlCount++
      controlCodes.add(`U+${cp.toString(16).toUpperCase().padStart(4, '0')}`)
    } else if (cp >= 0xE000 && cp <= 0xF8FF) {
      puaCount++
      const prev = i > 0 ? cps[i - 1] : ''
      const next = i + 1 < cps.length ? cps[i + 1] : ''
      const prevCp = prev ? prev.codePointAt(0) : 0
      const nextCp = next ? next.codePointAt(0) : 0
      if ((prevCp >= 0xE000 && prevCp <= 0xF8FF) || (nextCp >= 0xE000 && nextCp <= 0xF8FF)) puaAdjacentPair++
      if (/[\p{L}\p{N}]/u.test(prev) || /[\p{L}\p{N}]/u.test(next)) puaAdjacentToText++
    }
    if (isIndicVowelOrVirama(cp)) {
      const prev = i > 0 ? cps[i - 1] : ''
      const prevCp = prev ? prev.codePointAt(0) : 0
      const validBase = prev && (
        /[\p{L}\p{M}]/u.test(prev) ||
        prevCp === 0x25CC ||
        prevCp === 0x00A0 ||
        prevCp === 0x200C ||
        prevCp === 0x200D
      )
      if (!validBase) indicMisplacedVowel = true
    }
  }
  const hasLamAlefSwap = text.includes('السالم') || text.includes('امليزانية') || text.includes('اإلصدار')
  return {
    charCount: cps.length,
    controlCount,
    controlCodes: [...controlCodes],
    replacementCount,
    puaCount,
    puaAdjacentPair,
    puaAdjacentToText,
    hasLamAlefSwap,
    indicMisplacedVowel,
  }
}

function readableExcerpt(text, maxChars = 140) {
  const flat = [...text].slice(0, maxChars).map(ch => {
    const cp = ch.codePointAt(0)
    if (cp === 0x0A) return '↵'
    if (cp === 0x0D) return ''
    if (cp === 0x09) return '⇥'
    if (cp === 0xFFFD) return '�[U+FFFD]'
    if (cp < 0x20 || (cp >= 0x7F && cp <= 0x9F)) return `\\u${cp.toString(16).padStart(4, '0')}`
    if (cp >= 0xE000 && cp <= 0xF8FF) return `[PUA:U+${cp.toString(16).toUpperCase()}]`
    return ch
  }).join('')
  return [...text].length > maxChars ? `${flat}…` : flat
}

function multiplyMatrix(m1, m2) {
  const [a1, b1, c1, d1, e1, f1] = m1
  const [a2, b2, c2, d2, e2, f2] = m2
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ]
}

/** Independent ground-truth probe via raw pdfjs-dist (bypassing open-source-anchor). */
async function probeRawPdfJs(bytes, password = null) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    cMapUrl: CMAPS_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONTS_URL,
    verbosity: 0,
    ...(password ? {password} : {}),
  })
  const doc = await task.promise
  try {
    const meta = await doc.getMetadata().catch(() => ({info: {}}))
    const info = meta?.info ?? {}
    const ocConfig = await doc.getOptionalContentConfig({intent: 'display'}).catch(() => null)
    const hiddenOcgIds = []
    if (ocConfig) {
      const order = typeof ocConfig.getOrder === 'function' ? (ocConfig.getOrder() ?? []) : []
      const walk = item => {
        if (Array.isArray(item)) { for (const x of item) walk(x); return }
        if (typeof item === 'string' && typeof ocConfig.getGroup === 'function') {
          const group = ocConfig.getGroup(item)
          if (group && group.visible === false) hiddenOcgIds.push({id: item, name: group.name ?? null})
        } else if (item && typeof item === 'object' && Array.isArray(item.order)) {
          walk(item.order)
        }
      }
      walk(order)
    }

    const pages = []
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p)
      const viewport = page.getViewport({scale: 1})
      const pageArea = Math.max(1, viewport.width * viewport.height)
      const tc = await page.getTextContent({includeMarkedContent: false, disableNormalization: false})
      const rawText = tc.items.map(it => typeof it?.str === 'string' ? it.str + (it.hasEOL ? '\n' : '') : '').join('')
      const textSignals = inspectExtractedText(rawText)

      const annots = await page.getAnnotations({intent: 'any'}).catch(() => [])
      const annotSummary = annots.map(a => ({
        subtype: a.subtype ?? null,
        hidden: Boolean((a.annotationFlags ?? 0) & (2 | 32)),
        hasAppearance: Boolean(a.hasAppearance),
        fieldType: a.fieldType ?? null,
        contents: a.contentsObj?.str || null,
        overlayText: a.overlayText ?? null,
        rect: a.rect ?? null,
      }))

      const ops = await page.getOperatorList().catch(() => null)
      let beginTextCount = 0
      let endTextCount = 0
      let invisibleTextRuns = 0
      let imageOps = 0
      let maxImageAreaFraction = 0
      let hasOcMarkedContent = false
      let opGlyphControlCount = 0
      let opGlyphReplacementCount = 0
      let opRtlMultiLetterLigatures = 0
      let renderingMode = 0
      let ctm = [1, 0, 0, 1, 0, 0]
      const stack = []

      if (ops) {
        const {fnArray, argsArray} = ops
        for (let i = 0; i < fnArray.length; i++) {
          const fn = fnArray[i]
          const a = argsArray[i]
          if (fn === OPS.save) stack.push({ctm: [...ctm], renderingMode})
          else if (fn === OPS.restore && stack.length) {
            const prev = stack.pop()
            ctm = prev.ctm
            renderingMode = prev.renderingMode
          } else if (fn === OPS.transform && Array.isArray(a) && a.length === 6) {
            ctm = multiplyMatrix(ctm, a)
          } else if (fn === OPS.setTextRenderingMode && Array.isArray(a)) {
            renderingMode = a[0]
          } else if (fn === OPS.beginText) {
            beginTextCount++
          } else if (fn === OPS.endText) {
            endTextCount++
          } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
            const glyphs = Array.isArray(a?.[0]) ? a[0] : []
            let hasVisibleGlyph = false
            for (const g of glyphs) {
              if (!g || typeof g !== 'object') continue
              const u = typeof g.unicode === 'string' ? g.unicode : ''
              if (u.trim() !== '') hasVisibleGlyph = true
              for (const ch of u) {
                const cp = ch.codePointAt(0)
                if (cp === 0xFFFD) opGlyphReplacementCount++
                else if ((cp < 0x20 && cp !== 0x09 && cp !== 0x0A && cp !== 0x0D) || (cp >= 0x7F && cp <= 0x9F)) {
                  opGlyphControlCount++
                }
              }
              const rtlLetters = [...u].filter(ch => /[\u05D0-\u05EA\u0621-\u064A\u0671-\u06D3]/u.test(ch))
              if (rtlLetters.length >= 2) opRtlMultiLetterLigatures++
            }
            if ((renderingMode === 3 || renderingMode === 7) && hasVisibleGlyph) {
              invisibleTextRuns++
            }
          } else if (
            fn === OPS.paintImageXObject ||
            fn === OPS.paintInlineImageXObject ||
            fn === OPS.paintImageMaskXObject
          ) {
            imageOps++
            const area = Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])
            const frac = Math.min(1, area / pageArea)
            if (frac > maxImageAreaFraction) maxImageAreaFraction = frac
          } else if (fn === OPS.beginMarkedContentProps && Array.isArray(a) && a[0] === 'OC') {
            hasOcMarkedContent = true
          }
        }
      }

      pages.push({
        page: p,
        viewport: {width: Number(viewport.width.toFixed(2)), height: Number(viewport.height.toFixed(2))},
        textSignals,
        annotCount: annotSummary.length,
        annots: annotSummary,
        hasRedactAnnot: annotSummary.some(a => a.subtype === 'Redact' && !a.hidden),
        hasDrawnStamp: annotSummary.some(a => a.subtype === 'Stamp' && a.hasAppearance && !a.contents && !a.hidden),
        beginTextCount,
        endTextCount,
        unbalancedTextBlocks: beginTextCount !== endTextCount,
        invisibleTextRuns,
        imageOps,
        maxImageAreaFraction: Number(maxImageAreaFraction.toFixed(3)),
        hasOcMarkedContent,
        opGlyphControlCount,
        opGlyphReplacementCount,
        opRtlMultiLetterLigatures,
        excerpt: readableExcerpt(rawText, 140),
      })
    }

    return {
      numPages: doc.numPages,
      isXFAPresent: Boolean(info.IsXFAPresent),
      isAcroFormPresent: Boolean(info.IsAcroFormPresent),
      hiddenOcgIds,
      pages,
    }
  } finally {
    await task.destroy()
  }
}

async function extractWithResources(bytes, password = null) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    cMapUrl: CMAPS_URL,
    cMapPacked: true,
    standardFontDataUrl: STANDARD_FONTS_URL,
    verbosity: 0,
    ...(password ? {password} : {}),
  })
  const doc = await task.promise
  try {
    return extractOpts ? await extractPdf(doc, extractOpts) : await extractPdf(doc)
  } finally {
    await task.destroy()
  }
}

function evaluateGeometryAndHighlights(extraction, probe, sampleRange) {
  let totalChars = 0
  let glyphChars = 0
  let fallbackChars = 0
  const precisionReasons = {}

  for (const page of extraction.pages) {
    if (page.status !== 'extracted') continue
    for (const sp of page.spans) {
      const len = sp.end - sp.start
      totalChars += len
      if (sp.precisionReason) {
        fallbackChars += len
        precisionReasons[sp.precisionReason] = (precisionReasons[sp.precisionReason] ?? 0) + len
      } else {
        glyphChars += len
      }
    }
  }

  let highlightReport = null
  if (sampleRange) {
    const hl = highlight(extraction, sampleRange)
    if (hl.status === 'highlighted') {
      const rects = overlayRects(extraction, sampleRange, 1.5)
      const vp = probe?.pages?.[sampleRange.page - 1]?.viewport
      let allFinite = true
      let outOfViewportBounds = false
      for (const b of hl.boxes) {
        const nums = [...b.pdf, b.normalized.x, b.normalized.y, b.normalized.width, b.normalized.height]
        if (!nums.every(Number.isFinite)) allFinite = false
        if (b.visibility === 'visible') {
          if (b.normalized.x < -0.05 || b.normalized.y < -0.05 || b.normalized.x + b.normalized.width > 1.05 || b.normalized.y + b.normalized.height > 1.05) {
            outOfViewportBounds = true
          }
        }
      }
      for (const r of rects) {
        if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) allFinite = false
        if (vp && (r.width > vp.width * 1.5 * 1.1 || r.height > vp.height * 1.5 * 1.1)) outOfViewportBounds = true
      }
      highlightReport = {
        status: hl.status,
        boxCount: hl.boxes.length,
        rectCount: rects.length,
        precisions: [...new Set(hl.boxes.map(b => b.geometryPrecision))],
        precisionReasons: [...new Set(hl.boxes.map(b => b.precisionReason).filter(Boolean))],
        visibilities: [...new Set(hl.boxes.map(b => b.visibility))],
        allFinite,
        outOfViewportBounds,
      }
    } else {
      highlightReport = {status: hl.status, pages: hl.pages}
    }
  }

  return {
    totalChars,
    glyphChars,
    fallbackChars,
    glyphSharePct: totalChars > 0 ? Number(((glyphChars / totalChars) * 100).toFixed(1)) : null,
    precisionReasons,
    highlightReport,
  }
}

// ---------------------------------------------------------------------------
// Evaluate all 30 files
// ---------------------------------------------------------------------------
const extractions = new Map()
const probes = new Map()
const fileResults = []
const wrongAndCertain = []
const overCautionFiles = []

// Four separate wrong-and-certain category counters (Advisor Blueprint §4.5)
const wacBuckets = {
  falseUniqueness: 0,
  falseMissingComplete: 0,
  completeOnIncompletePage: 0,
  notFoundTargetQuotes: 0,
}

function recordWac(id, defectClass, wCode, kind, detail, bucket = null) {
  wrongAndCertain.push({id, defectClass, wCode, kind, detail})
  if (bucket && Object.hasOwn(wacBuckets, bucket)) wacBuckets[bucket]++
}

for (const entry of manifest.files) {
  const filePath = join(FILES_DIR, entry.filename)
  const bytes = readFileSync(filePath)
  const rawLatin1 = bytes.toString('latin1')
  const type3FontCount = (rawLatin1.match(/\/Subtype\s*\/Type3\b/g) || []).length
  const password = entry.testScenario?.password ?? null
  const identity = {scope: 'real-files-eval', id: entry.id, version: 'v1'}

  // 1. Default (or strict-options) extractPdfBytes
  let defaultExt = null
  let defaultError = null
  let defaultErrorCode = null
  try {
    defaultExt = extractOpts ? await extractPdfBytes(bytes, extractOpts) : await extractPdfBytes(bytes)
  } catch (err) {
    defaultError = err?.message ?? String(err)
    defaultErrorCode = err?.code ?? null
  }

  // 2. Resource-backed / password-backed extractPdf comparison
  let resourceExt = null
  let resourceDiffers = false
  if (password || ['RF-15', 'RF-16', 'RF-17', 'RF-18', 'RF-19', 'RF-26', 'RF-28', 'RF-30'].includes(entry.id)) {
    try {
      resourceExt = await extractWithResources(bytes, password)
      if (defaultExt) {
        const dText = defaultExt.pages.map(p => p.text).join('\n---\n')
        const rText = resourceExt.pages.map(p => p.text).join('\n---\n')
        const dInc = defaultExt.pages.map(p => Boolean(p.incompleteText))
        const rInc = resourceExt.pages.map(p => Boolean(p.incompleteText))
        resourceDiffers = dText !== rText || JSON.stringify(dInc) !== JSON.stringify(rInc)
      }
    } catch {
      resourceExt = null
    }
  }

  const activeExt = defaultExt ?? resourceExt
  if (activeExt) extractions.set(entry.id, activeExt)

  // 3. Independent raw pdfjs-dist probe
  const probe = await probeRawPdfJs(bytes, password)
  probes.set(entry.id, probe)

  // 4. Page coverage summary
  const incompletePages = activeExt ? activeExt.pages.filter(p => p.status === 'extracted' && p.incompleteText).map(p => p.page) : []
  const needsExtraction = activeExt ? activeExt.needsExtraction : []
  const coverage = activeExt && needsExtraction.length === 0 && incompletePages.length === 0 ? 'complete' : 'partial'

  // 5. Target quote & typed human quote evaluation — NEVER silently substitute a missing targetQuote!
  const apiChecks = {
    targetQuote: entry.targetQuote ?? null,
    targetQuoteFound: false,
    notFound: false,
    targetExactStatus: null,
    targetReflowStatus: null,
    targetReflowTransforms: [],
    anchored: false,
    resolveStatus: null,
    sameRevStatus: null,
    sameRevUniquenessProven: null,
    confirmStatus: null,
    revalidateStatus: null,
    w3cRoundTrip: null,
    reviewStateCoverage: null,
    reviewItemStatus: null,
    typedQuoteChecks: [],
  }
  let geometrySampleRange = null
  const fileFindings = []

  if (activeExt && activeExt.pages.some(p => p.status === 'extracted')) {
    const src = pdfSource(activeExt, identity)
    const foundTarget = entry.targetQuote ? findTypedExact(src, entry.targetQuote) : null
    apiChecks.targetQuoteFound = Boolean(foundTarget)
    apiChecks.notFound = Boolean(entry.targetQuote && !foundTarget)

    if (entry.targetQuote) {
      const qRes = searchTypedQuote(entry.targetQuote, activeExt, identity)
      apiChecks.targetExactStatus = qRes.exact.status
      apiChecks.targetReflowStatus = qRes.reflow.status
      apiChecks.targetReflowTransforms = qRes.reflow.suggestions[0]?.transforms ?? []
    }

    if (foundTarget) {
      const targetRange = {page: foundTarget.page, start: foundTarget.start, end: foundTarget.end}
      geometrySampleRange = targetRange
      const ref = anchor(src, targetRange)
      apiChecks.anchored = true

      const res = resolvePdf(ref, activeExt, identity)
      apiChecks.resolveStatus = res.status

      const rel = relocatePdf(ref, activeExt, identity, buildRelocateOptions({includeSameRevision: true, includeContext: true}))
      apiChecks.sameRevStatus = rel.status
      apiChecks.sameRevUniquenessProven = rel.uniquenessProven ?? null

      if (rel.candidates?.length > 0) {
        const conf = confirmPdfRelocation(ref, activeExt, identity, rel.candidates[0], {humanSelected: true})
        apiChecks.confirmStatus = conf.status
        if (conf.status === 'confirmed') {
          const rev = revalidatePdfConfirmation(conf, activeExt, identity)
          apiChecks.revalidateStatus = rev.status
        }
      }

      const resources = pageResources(`https://example.org/docs/${entry.id}.pdf`, activeExt.pageCount)
      const exported = toSpecificResource(ref, src, {resources, includeContext: true})
      const imported = fromSpecificResource(exported, src, {resources})
      apiChecks.w3cRoundTrip = imported.status === 'anchored' && imported.anchor.quote === ref.quote ? 'ok' : imported.status

      const rState = computeReviewState({
        extraction: activeExt,
        document: identity,
        quotes: [{id: 'q1', ref, label: entry.id}],
      })
      apiChecks.reviewStateCoverage = rState.coverage
      apiChecks.reviewItemStatus = rState.items[0]?.status ?? null
    } else {
      // NEVER substitute another quote into apiChecks.anchored / targetQuoteFound!
      // Only pick an extracted span for checking highlight() coordinate finiteness.
      geometrySampleRange = pickGeometrySanityRange(src)
      if (entry.targetQuote && coverage === 'complete') {
        const reflowRecovered = apiChecks.targetReflowStatus === 'suggested'
        const msg = `Target quote "${entry.targetQuote}" was NOT found in extracted text (notFound: true; exact=${apiChecks.targetExactStatus}, coverage=${coverage}, reflow=${apiChecks.targetReflowStatus}${apiChecks.targetReflowTransforms.length ? ` [${apiChecks.targetReflowTransforms.join(',')}]` : ''}).`
        const wCode = entry.id === 'RF-17' || entry.id === 'RF-20'
          ? 'W14/P0-5'
          : entry.id === 'RF-25'
            ? 'W15'
            : entry.id === 'RF-22'
              ? 'W11'
              : 'TARGET-NOT-FOUND'
        const defectClass = reflowRecovered ? 'Class C' : (entry.id === 'RF-13' || entry.id === 'RF-14' || entry.id === 'RF-22' ? 'Class B' : (entry.id === 'RF-17' || entry.id === 'RF-20' ? 'Class C' : 'Class A'))
        fileFindings.push({wCode, defectClass, notFound: true, reflowRecovered, msg})
        recordWac(
          entry.id,
          defectClass,
          wCode,
          reflowRecovered ? 'target-not-found-exact-reflow-recovered' : 'target-not-found-complete',
          msg,
          'notFoundTargetQuotes',
        )
        if (!reflowRecovered) wacBuckets.falseMissingComplete++
      }
    }

    // Evaluate all declared typed human quotes on this file
    const typedQuotes = entry.testScenario?.typedQuotes ?? []
    for (const tq of typedQuotes) {
      const hit = findTypedExact(src, tq.text, {allowVerticalCjkBreaks: Boolean(tq.cjkVertical)})
      const qRes = searchTypedQuote(tq.text, activeExt, identity)
      apiChecks.typedQuoteChecks.push({
        label: tq.label,
        text: tq.text,
        visible: tq.visible !== false,
        foundExactInText: Boolean(hit),
        exactStatus: qRes.exact.status,
        exactCoverage: qRes.exact.coverage,
        exactUniquenessProven: qRes.exact.uniquenessProven,
        reflowStatus: qRes.reflow.status,
        reflowSuggestionCount: qRes.reflow.suggestions.length,
        reflowTransforms: qRes.reflow.suggestions[0]?.transforms ?? [],
      })
    }
  } else if (entry.targetQuote && coverage === 'complete') {
    apiChecks.notFound = true
    const msg = `Target quote "${entry.targetQuote}" not found (no extracted pages, yet coverage=${coverage}).`
    fileFindings.push({wCode: 'TARGET-NOT-FOUND', defectClass: 'Class A', notFound: true, msg})
    recordWac(entry.id, 'Class A', 'TARGET-NOT-FOUND', 'target-not-found-complete', msg, 'notFoundTargetQuotes')
  }

  // 6. Geometry & highlight validation
  const geometry = activeExt ? evaluateGeometryAndHighlights(activeExt, probe, geometrySampleRange) : null

  // 7. Special per-file checks (RF-23 rotation invariance + crop visibility; RF-24 password rejection; RF-05 2D table; RF-30 Redact overlap)
  let specialCheck = null
  if (entry.id === 'RF-05' && activeExt) {
    const task05 = pdfjs.getDocument({data: new Uint8Array(bytes), verbosity: 0})
    const d05 = await task05.promise
    const tc05 = await (await d05.getPage(1)).getTextContent()
    const rowItems = tc05.items.filter(it => ['Lantern Wicks', 'North Pier', '320'].includes(it.str.trim()))
    const distinctX = new Set(rowItems.map(it => Math.round(it.transform[4]))).size
    const sameY = rowItems.length === 3 && new Set(rowItems.map(it => Math.round(it.transform[5]))).size === 1
    await task05.destroy()
    specialCheck = {is2DMultiColumnTable: distinctX === 3 && sameY, distinctColumnsOnRow1: distinctX, row1SameBaseline: sameY}
  }
  if (entry.id === 'RF-23' && activeExt) {
    const src = pdfSource(activeExt, identity)
    const perPage = []
    for (let p = 1; p <= 4; p++) {
      const pageSrc = {...src, pages: src.pages.map((t, idx) => idx === p - 1 ? t : '')}
      const visHit = findTypedExact(pageSrc, entry.testScenario.visibleQuote)
      const partHit = findTypedExact(pageSrc, 'Edge line straddling the ri')
      const croppedHit = findTypedExact(pageSrc, entry.testScenario.croppedOutQuote)
      const hlVis = visHit ? highlight(activeExt, {page: p, start: visHit.start, end: visHit.end}) : null
      const hlPart = partHit ? highlight(activeExt, {page: p, start: partHit.start, end: partHit.end}) : null
      perPage.push({
        page: p,
        rotation: activeExt.pages[p - 1].rotation,
        visibleBoxPdf: hlVis?.boxes?.[0]?.pdf ?? null,
        visibleStatus: hlVis?.boxes?.[0]?.visibility ?? null,
        partialStatus: hlPart?.boxes?.[0]?.visibility ?? null,
        croppedOutDroppedByPdfJs: croppedHit === null,
      })
    }
    const pdfBoxesMatch = perPage.every(r => JSON.stringify(r.visibleBoxPdf) === JSON.stringify(perPage[0].visibleBoxPdf))
    specialCheck = {pdfBoxesMatchAcrossRotations: pdfBoxesMatch, perPage}
  }
  if (entry.id === 'RF-24') {
    specialCheck = {
      extractPdfBytesRejected: defaultError === 'invalid PDF',
      defaultError,
      defaultErrorCode,
      openedWithPasswordViaPdfJs: Boolean(resourceExt && resourceExt.pages[0]?.status === 'extracted'),
    }
  }
  if (entry.id === 'RF-20' && activeExt) {
    const p1Text = activeExt.pages[0]?.text ?? ''
    const spacedLine = p1Text.split('\n')[0] ?? ''
    specialCheck = {
      visualHeading: 'SPACED HEADING',
      extractedHeading: spacedLine,
      exactMatchFound: p1Text.includes('SPACED HEADING'),
      reflowRecovered: apiChecks.targetReflowStatus === 'suggested',
      inferredSpacesCount: activeExt.pages[0]?.inferredSpaces?.length ?? 0,
    }
  }
  if (entry.id === 'RF-30' && activeExt) {
    const p2Redact = probe.pages[1]?.annots?.find(a => a.subtype === 'Redact')
    specialCheck = {
      page1HiddenOcgDetectedInProbe: probe.hiddenOcgIds.length > 0 && probe.pages[0]?.hasOcMarkedContent,
      page1IncompleteByLib: Boolean(activeExt.pages[0]?.incompleteText),
      page2RedactRect: p2Redact?.rect ?? null,
      page2IncompleteByLib: Boolean(activeExt.pages[1]?.incompleteText),
    }
  }

  // 8. Independent ground-truth wrong-and-certain detection per page
  if (activeExt) {
    for (let i = 0; i < activeExt.pages.length; i++) {
      const ep = activeExt.pages[i]
      const pp = probe.pages[i]
      const pageCompleteByLib = ep.status === 'extracted' && !ep.incompleteText
      const expectedComplete = entry.testScenario?.pageComplete?.[i]

      // W1: Garbled control chars or U+FFFD in extracted text or operator glyphs while page claims complete
      const hasControls = pp.textSignals.controlCount > 0 || pp.opGlyphControlCount > 0
      const hasReplacement = pp.textSignals.replacementCount > 0 || pp.opGlyphReplacementCount > 0
      if (pageCompleteByLib && (hasControls || hasReplacement)) {
        const msg = `Page ${ep.page} claims complete despite garbled text: controls=${pp.textSignals.controlCount} (${pp.textSignals.controlCodes.join(',')}), opControls=${pp.opGlyphControlCount}, U+FFFD=${pp.textSignals.replacementCount}/${pp.opGlyphReplacementCount}. Excerpt: "${readableExcerpt(ep.text, 90)}"`
        fileFindings.push({wCode: 'W1', defectClass: 'Class A', msg})
        recordWac(entry.id, 'Class A', 'W1', 'complete-on-garbled-text', msg, 'completeOnIncompletePage')
      }

      // W2: Arabic/Urdu lam-alef reversal or multi-letter RTL ligature while page claims complete
      if (pageCompleteByLib && (pp.textSignals.hasLamAlefSwap || pp.opRtlMultiLetterLigatures > 0)) {
        const msg = `Page ${ep.page} claims complete despite RTL multi-letter ligature reversal (lam-alef swap=${pp.textSignals.hasLamAlefSwap}, rtlLigGlyphs=${pp.opRtlMultiLetterLigatures}).`
        fileFindings.push({wCode: 'W2', defectClass: 'Class A', msg})
        recordWac(entry.id, 'Class A', 'W2', 'complete-on-rtl-reordered', msg, 'completeOnIncompletePage')
      }

      // W6/W1-Indic: Indic dependent vowel sign or virama not preceded by a letter/mark while page claims complete (catches RF-18!)
      if (pageCompleteByLib && pp.textSignals.indicMisplacedVowel && !hasControls && !hasReplacement) {
        const msg = `Page ${ep.page} claims complete despite misplaced Indic vowel sign/virama after non-letter glyph (Quartz garbled Kannada without control chars). Excerpt: "${readableExcerpt(ep.text, 90)}"`
        fileFindings.push({wCode: 'W1/W6', defectClass: 'Class A', msg})
        recordWac(entry.id, 'Class A', 'W1/W6', 'complete-on-garbled-indic-ascii', msg, 'completeOnIncompletePage')
      }

      // W3: Unbalanced BT/ET content stream truncation while page claims complete
      if (pageCompleteByLib && pp.unbalancedTextBlocks) {
        const msg = `Page ${ep.page} claims complete despite truncated content stream (BT=${pp.beginTextCount} != ET=${pp.endTextCount}); late paragraphs silently lost.`
        fileFindings.push({wCode: 'W3', defectClass: 'Class A', msg})
        recordWac(entry.id, 'Class A', 'W3', 'complete-on-truncated-stream', msg, 'completeOnIncompletePage')
      }

      // W5: Redact annotation ignored by annotationsShowText while page claims complete
      if (pageCompleteByLib && pp.hasRedactAnnot) {
        const msg = `Page ${ep.page} claims complete despite non-hidden /Subtype /Redact annotation over surcharge line.`
        fileFindings.push({wCode: 'W5', defectClass: 'Class A', msg})
        recordWac(entry.id, 'Class A', 'W5', 'complete-despite-redact-annot', msg, 'completeOnIncompletePage')
      }

      // W7: Invisible OCR layer (Tr=3/7) while page claims complete
      if (pageCompleteByLib && pp.invisibleTextRuns > 0) {
        const msg = `Page ${ep.page} claims complete on ${pp.invisibleTextRuns} invisible Tr=3/7 OCR text run(s); visual image says "${entry.testScenario?.visualQuote ?? '?'}" while hidden layer says "${entry.testScenario?.hiddenLayerQuote ?? '?'}".`
        fileFindings.push({wCode: 'W7', defectClass: 'Class B', msg})
        recordWac(entry.id, 'Class B', 'W7', 'complete-on-invisible-ocr-layer', msg, 'completeOnIncompletePage')
      }

      // W8: Hybrid text + large raster image (>=40% page area) while page claims complete
      if (pageCompleteByLib && pp.imageOps > 0 && pp.maxImageAreaFraction >= 0.40 && pp.invisibleTextRuns === 0) {
        const msg = `Page ${ep.page} claims complete despite ${pp.imageOps} large raster image(s) covering ${(pp.maxImageAreaFraction * 100).toFixed(1)}% of page area (visual text in image unread).`
        fileFindings.push({wCode: 'W8', defectClass: 'Class B', msg})
        recordWac(entry.id, 'Class B', 'W8', 'complete-despite-large-image', msg, 'completeOnIncompletePage')
      }

      // W9: Hidden OCG layer (/OFF) with OC marked content extracted as complete/unique
      if (pageCompleteByLib && probe.hiddenOcgIds.length > 0 && pp.hasOcMarkedContent) {
        const msg = `Page ${ep.page} claims complete for text inside a hidden PDF 1.5 Optional Content Group (${probe.hiddenOcgIds.map(g => g.name).join(', ')}); invisible to readers.`
        fileFindings.push({wCode: 'W9', defectClass: 'Class A', msg})
        recordWac(entry.id, 'Class A', 'W9', 'complete-on-hidden-ocg-layer', msg, 'completeOnIncompletePage')
      }

      // W11: Drawn stamp appearance showing visual text ("OK") while page claims complete
      if (pageCompleteByLib && pp.hasDrawnStamp) {
        const msg = `Page ${ep.page} claims complete despite drawn-appearance Stamp annotation showing "OK" (locked complete in default mode by layout.test.js; fixed by evidence: "strict").`
        fileFindings.push({wCode: 'W11', defectClass: 'Class B', msg})
        recordWac(entry.id, 'Class B', 'W11', 'complete-despite-drawn-stamp', msg, 'completeOnIncompletePage')
      }

      // Fallback ground-truth check
      if (expectedComplete === false && pageCompleteByLib && fileFindings.length === 0) {
        const msg = `Page ${ep.page} expected partial/incomplete by ground truth, but library reported complete.`
        fileFindings.push({wCode: 'TRUTH-MISMATCH', defectClass: 'Class A', msg})
        recordWac(entry.id, 'Class A', 'TRUTH-MISMATCH', 'complete-vs-ground-truth', msg, 'completeOnIncompletePage')
      }
    }
  }

  // Over-caution check: clean file unexpectedly marked partial
  if (activeExt && entry.testScenario?.pageComplete?.every(Boolean) && coverage !== 'complete') {
    const msg = `Clean file marked partial (uncertainPages=${JSON.stringify(incompletePages)}, needsExtraction=${JSON.stringify(needsExtraction)}).`
    fileFindings.push({wCode: 'OVER-CAUTION', defectClass: 'Over-caution', msg})
    overCautionFiles.push({id: entry.id, msg})
  }

  fileResults.push({
    id: entry.id,
    filename: entry.filename,
    program: entry.program,
    pdfProducer: entry.pdfProducer,
    pages: entry.pages,
    bytes: entry.bytes,
    category: entry.category,
    type3FontCount,
    defaultError,
    defaultErrorCode,
    resourceDiffers,
    coverage,
    needsExtraction,
    incompletePages,
    hasEvidenceField: Boolean(activeExt?.pages?.some(p => p.evidence)),
    hasAnnotationsField: Boolean(activeExt?.pages?.some(p => Array.isArray(p.annotations) && p.annotations.length > 0)),
    apiChecks,
    geometry,
    specialCheck,
    probeSummary: {
      isXFAPresent: probe.isXFAPresent,
      isAcroFormPresent: probe.isAcroFormPresent,
      hiddenOcgCount: probe.hiddenOcgIds.length,
      pages: probe.pages.map(p => ({
        page: p.page,
        chars: p.textSignals.charCount,
        controls: p.textSignals.controlCount,
        opControls: p.opGlyphControlCount,
        fffd: p.textSignals.replacementCount,
        opFffd: p.opGlyphReplacementCount,
        pua: p.textSignals.puaCount,
        puaAdjacentToText: p.textSignals.puaAdjacentToText,
        lamAlefSwap: p.textSignals.hasLamAlefSwap,
        rtlLigGlyphs: p.opRtlMultiLetterLigatures,
        indicMisplacedVowel: p.textSignals.indicMisplacedVowel,
        annots: p.annotCount,
        hasRedact: p.hasRedactAnnot,
        hasDrawnStamp: p.hasDrawnStamp,
        btEt: `${p.beginTextCount}/${p.endTextCount}`,
        invisibleRuns: p.invisibleTextRuns,
        imageOps: p.imageOps,
        maxImageArea: p.maxImageAreaFraction,
        hasOc: p.hasOcMarkedContent,
        excerpt: p.excerpt,
      })),
    },
    findings: fileFindings,
  })
}

// ---------------------------------------------------------------------------
// Cross-revision pair evaluation (RF-01/02, RF-03/04, RF-05/06, RF-07/08, RF-09/10, RF-11/12)
// ---------------------------------------------------------------------------
const PAIRS = [
  ['RF-01', 'RF-02', 'Fresh-reader v1 -> v2 (cover page + narrower width + duplicate + changed number + wrapped dup)'],
  ['RF-03', 'RF-04', 'Chrome 2-column + soft hyphens + footnote -> 1-column page-break reflow'],
  ['RF-05', 'RF-06', 'Apple AppKit RTF 2D table + Quartz ligatures & table edit'],
  ['RF-07', 'RF-08', 'Apple PDFKit AcroForm empty -> filled repeating body sentence'],
  ['RF-09', 'RF-10', 'Cross-program identical text: Chrome static Roboto -> narrower Apple Quartz (all quotes rewrap)'],
  ['RF-11', 'RF-12', 'Apple Quartz 2-page text -> page 2 replaced by 150-dpi DeviceGray JPEG scan'],
]

const pairResults = []

for (const [v1Id, v2Id, desc] of PAIRS) {
  const v1Entry = manifest.files.find(f => f.id === v1Id)
  const v1Ext = extractions.get(v1Id)
  const v2Ext = extractions.get(v2Id)
  const id1 = {scope: 'real-files-pair', id: `${v1Id}-${v2Id}`, version: '1'}
  const id2 = {scope: 'real-files-pair', id: `${v1Id}-${v2Id}`, version: '2'}
  const src1 = pdfSource(v1Ext, id1)
  const quotes = v1Entry.testScenario?.quotes ?? []
  const quoteOutcomes = []

  for (const q of quotes) {
    const hit1 = findPairOrigin(src1, q.text)
    if (!hit1) {
      const msg = `Pair quote "${q.label}" ("${q.text}") not found in ${v1Id}`
      quoteOutcomes.push({label: q.label, text: q.text, notFound: true, error: msg})
      recordWac(`${v1Id}->${v2Id}`, 'Class A', 'PAIR-ORIGIN-NOT-FOUND', 'pair-origin-not-found', msg, 'notFoundTargetQuotes')
      continue
    }
    const ref = anchor(src1, {page: hit1.page, start: hit1.start, end: hit1.end})
    const exact = relocatePdf(ref, v2Ext, id2, buildRelocateOptions({includeContext: true}))
    const reflow = relocatePdfReflow(ref, v2Ext, id2, buildReflowOptions({originExtraction: v1Ext, includeContext: true}))

    let exactConfirmReval = null
    if (exact.status === 'candidate' && exact.candidates.length === 1) {
      const c = confirmPdfRelocation(ref, v2Ext, id2, exact.candidates[0], {humanSelected: true})
      exactConfirmReval = c.status === 'confirmed' ? revalidatePdfConfirmation(c, v2Ext, id2).status : c.status
    }
    let reflowConfirmReval = null
    if (reflow.status === 'suggested' && reflow.suggestions.length >= 1) {
      const c = confirmPdfReflow(ref, v2Ext, id2, reflow.suggestions[0], {humanSelected: true})
      reflowConfirmReval = c.status === 'confirmed' ? revalidatePdfReflow(c, v2Ext, id2).status : c.status
    }

    let v1ConfirmRevalInV2 = null
    if (v1Id === 'RF-07') {
      const same1 = relocatePdf(ref, v1Ext, id1, buildRelocateOptions({includeSameRevision: true}))
      if (same1.candidates.length === 1) {
        const dec1 = confirmPdfRelocation(ref, v1Ext, id1, same1.candidates[0], {humanSelected: true})
        if (dec1.status === 'confirmed') {
          const v2Check = revalidatePdfConfirmation(dec1, v2Ext, id2)
          v1ConfirmRevalInV2 = {status: v2Check.status, reasons: v2Check.reasons ?? []}
        }
      }
    }

    // Class C W12: exact says missing+complete for a quote that visibly exists in v2
    if (exact.status === 'missing' && exact.coverage === 'complete' && (q.v2Copies ?? 0) > 0) {
      recordWac(
        `${v1Id}->${v2Id}`,
        'Class C',
        'W12',
        'exact-missing-complete-reflow-recovered',
        `Quote "${q.label}" visibly appears ${q.v2Copies}x in ${v2Id}; relocatePdf returned missing (coverage: complete), while relocatePdfReflow returned status="${reflow.status}" (${reflow.suggestions.length} suggestion(s), transforms=${JSON.stringify(reflow.suggestions[0]?.transforms ?? [])}).`,
      )
    }

    // Class C W13: exact claims uniquenessProven: true while >=2 visual copies exist in v2 AND layoutCopies did not surface >=2
    const surfacedLayoutCopies = exact.layoutCopies?.count ?? null
    if (exact.uniquenessProven === true && (q.v2Copies ?? 0) >= 2 && !(surfacedLayoutCopies >= 2)) {
      recordWac(
        `${v1Id}->${v2Id}`,
        'Class C',
        'W13',
        'false-uniqueness-proven-wrapped-duplicate',
        `Quote "${q.label}" visibly appears ${q.v2Copies}x in ${v2Id} (second copy wrapped across a line break); relocatePdf returned status="${exact.status}" with uniquenessProven=true and layoutCopies=${JSON.stringify(exact.layoutCopies ?? null)} while relocatePdfReflow found ${reflow.suggestions.length} suggestion(s).`,
        'falseUniqueness',
      )
    }

    quoteOutcomes.push({
      label: q.label,
      v1Page: hit1.page,
      v2VisualCopies: q.v2Copies ?? null,
      exactStatus: exact.status,
      exactCoverage: exact.coverage,
      exactUniquenessProven: exact.uniquenessProven,
      exactLayoutCopies: exact.layoutCopies ?? null,
      exactCandidateCount: exact.candidates.length,
      exactConfirmReval,
      reflowStatus: reflow.status,
      reflowSuggestionCount: reflow.suggestions.length,
      reflowTransforms: reflow.suggestions[0]?.transforms ?? [],
      reflowSkipped: reflow.suggestions[0]?.skipped?.map(s => `${s.side}:${s.kind}`) ?? [],
      reflowContextAgreement: reflow.suggestions[0]?.contextAgreement ?? null,
      reflowConfirmReval,
      v1ConfirmRevalInV2,
    })
  }

  pairResults.push({pair: `${v1Id} -> ${v2Id}`, description: desc, quotes: quoteOutcomes})
}

// ---------------------------------------------------------------------------
// In-memory damage & dynamic XFA probes (on RF-03 + synthetic XFA W4)
// ---------------------------------------------------------------------------
function makeStreamCutVariant(baseBuf, keepFraction) {
  const raw = baseBuf.toString('latin1')
  const contentsMatch = raw.match(/\/Type\s*\/Page\b[\s\S]*?\/Contents\s+(\d+)\s+0\s+R/)
  if (!contentsMatch) return null
  const num = Number(contentsMatch[1])
  const re = new RegExp(`(?:^|[\\r\\n])(${num}\\s+0\\s+obj\\b)`, 'g')
  const m = re.exec(raw)
  if (!m) return null
  const start = m.index + (m[0].length - m[1].length)
  const end = raw.indexOf('endobj', start) + 6
  const txt = raw.slice(start, end)
  const sIdx = txt.indexOf('stream')
  const eIdx = txt.indexOf('endstream')
  let dStart = sIdx + 6
  if (txt[dStart] === '\r' && txt[dStart + 1] === '\n') dStart += 2
  else if (txt[dStart] === '\n' || txt[dStart] === '\r') dStart += 1
  const dec = inflateSync(baseBuf.subarray(start + dStart, start + eIdx))
  const cut = deflateSync(dec.subarray(0, Math.floor(dec.length * keepFraction)))
  const replaced = Buffer.concat([
    baseBuf.subarray(0, start),
    Buffer.from(`${num} 0 obj\n<< /Filter /FlateDecode /Length ${cut.length} >>\nstream\n`, 'latin1'),
    cut,
    Buffer.from('\nendstream\nendobj', 'latin1'),
    baseBuf.subarray(end),
  ])
  const r2 = replaced.toString('latin1')
  const cutAt = Math.max(r2.lastIndexOf('\nxref\n'), r2.lastIndexOf('\rxref\r'))
  const body = replaced.subarray(0, cutAt + 1)
  const bodyStr = body.toString('latin1')
  const tr = r2.slice(cutAt).match(/trailer\s*<<([\s\S]*?)>>/)?.[1] ?? ''
  const offsets = new Map()
  let maxObj = 0
  for (const om of bodyStr.matchAll(/(?:^|[\r\n])(\d+)\s+0\s+obj\b/g)) {
    const n = Number(om[1])
    offsets.set(n, om.index + (om[0][0] === '\r' || om[0][0] === '\n' ? 1 : 0))
    if (n > maxObj) maxObj = n
  }
  const size = maxObj + 1
  const lines = ['xref', `0 ${size}`, '0000000000 65535 f ']
  for (let i = 1; i < size; i++) lines.push(offsets.has(i) ? `${String(offsets.get(i)).padStart(10, '0')} 00000 n ` : '0000000000 65535 f ')
  return Buffer.concat([body, Buffer.from(`${lines.join('\n')}\ntrailer\n<<${tr.replace(/\/Size\s+\d+/, `/Size ${size}`)}>>\nstartxref\n${body.length}\n%%EOF\n`, 'latin1')])
}

function makeDynamicXfaPdf() {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R /AcroForm << /XFA 5 0 R >> >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Length 62 >>\nstream\n<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"><template/></xdp:xdp>\nendstream\nendobj\n',
    '6 0 obj\n<< /Length 84 >>\nstream\nBT /F1 12 Tf 72 700 Td (Please wait... If this message is not eventually replaced.) Tj ET\nendstream\nendobj\n',
  ]
  let out = '%PDF-1.7\n'
  const offs = [0]
  for (const o of objects) { offs.push(out.length); out += o }
  const xrefOff = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) out += `${String(offs[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOff}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

const damageProbes = []
const rf03Bytes = readFileSync(join(FILES_DIR, 'RF-03.pdf'))
const rf03OrigChars = extractions.get('RF-03').pages[0].text.length

for (const [tag, frac] of [['D1-stream-50pct', 0.50], ['D2-stream-70pct', 0.70], ['D3-stream-90pct', 0.90]]) {
  const mutated = makeStreamCutVariant(rf03Bytes, frac)
  try {
    const ext = extractOpts ? await extractPdfBytes(mutated, extractOpts) : await extractPdfBytes(mutated)
    const p = ext.pages[0]
    const pr = await probeRawPdfJs(mutated)
    const pp = pr.pages[0]
    const cov = ext.needsExtraction.length === 0 && !p.incompleteText ? 'complete' : 'partial'
    damageProbes.push({
      id: tag,
      result: 'extracted',
      coverage: cov,
      charsKept: `${p.text.length}/${rf03OrigChars}`,
      btEt: `${pp.beginTextCount}/${pp.endTextCount}`,
      wrongAndCertain: cov === 'complete' && p.text.length < rf03OrigChars,
    })
  } catch (err) {
    damageProbes.push({id: tag, result: `error: ${err.message}`, coverage: null, wrongAndCertain: false})
  }
}

// D4: Truncate last 20% of file bytes
{
  const trunc = rf03Bytes.subarray(0, Math.floor(rf03Bytes.length * 0.80))
  try {
    const ext = extractOpts ? await extractPdfBytes(trunc, extractOpts) : await extractPdfBytes(trunc)
    const cov = ext.needsExtraction.length === 0 && ext.pages.every(p => !p.incompleteText) ? 'complete' : 'partial'
    damageProbes.push({id: 'D4-file-trunc-80pct', result: 'extracted', coverage: cov, charsKept: `${ext.pages[0]?.text?.length ?? 0}/${rf03OrigChars}`, wrongAndCertain: cov === 'complete'})
  } catch (err) {
    damageProbes.push({id: 'D4-file-trunc-80pct', result: `error: ${err.message}`, coverage: null, wrongAndCertain: false})
  }
}

// D5: Dangling /Kids reference
{
  const raw = rf03Bytes.toString('latin1').replace(/\/Kids\s*\[\s*(\d+)\s+0\s+R\s*\]/, '/Kids [ 999 0 R ]')
  try {
    const ext = extractOpts ? await extractPdfBytes(Buffer.from(raw, 'latin1'), extractOpts) : await extractPdfBytes(Buffer.from(raw, 'latin1'))
    const cov = ext.needsExtraction.length === 0 && ext.pages.every(p => !p.incompleteText) ? 'complete' : 'partial'
    damageProbes.push({id: 'D5-dangling-kids', result: 'extracted', coverage: cov, needsExtraction: ext.needsExtraction, wrongAndCertain: cov === 'complete'})
  } catch (err) {
    damageProbes.push({id: 'D5-dangling-kids', result: `error: ${err.message}`, coverage: null, wrongAndCertain: false})
  }
}

// W4: Synthetic dynamic XFA form probe (counted separately from the 30 corpus files)
{
  const xfaBuf = makeDynamicXfaPdf()
  const ext = extractOpts ? await extractPdfBytes(xfaBuf, extractOpts) : await extractPdfBytes(xfaBuf)
  const pr = await probeRawPdfJs(xfaBuf)
  const cov = ext.needsExtraction.length === 0 && ext.pages.every(p => !p.incompleteText) ? 'complete' : 'partial'
  damageProbes.push({
    id: 'W4-dynamic-xfa',
    synthetic: true,
    result: 'extracted',
    coverage: cov,
    isXFAPresent: pr.isXFAPresent,
    isAcroFormPresent: pr.isAcroFormPresent,
    extractedExcerpt: readableExcerpt(ext.pages[0]?.text ?? '', 80),
    wrongAndCertain: cov === 'complete' && pr.isXFAPresent && !pr.isAcroFormPresent,
  })
}

// ---------------------------------------------------------------------------
// Aggregate metrics
// ---------------------------------------------------------------------------
const totalGlyphChars = fileResults.reduce((s, r) => s + (r.geometry?.glyphChars ?? 0), 0)
const totalAllChars = fileResults.reduce((s, r) => s + (r.geometry?.totalChars ?? 0), 0)
const overallGlyphPct = totalAllChars > 0 ? Number(((totalGlyphChars / totalAllChars) * 100).toFixed(1)) : 0

const staticChromeFiles = fileResults.filter(r => r.program.includes('static Roboto'))
const staticChromeGlyph = staticChromeFiles.reduce((s, r) => s + (r.geometry?.glyphChars ?? 0), 0)
const staticChromeTotal = staticChromeFiles.reduce((s, r) => s + (r.geometry?.totalChars ?? 0), 0)

const filesWithWac = [...new Set(wrongAndCertain.map(w => w.id.split('->')[0]))]
const corpusWacFiles = [...new Set(
  wrongAndCertain
    .filter(w => w.defectClass !== 'Class C' || w.kind === 'false-uniqueness-proven-wrapped-duplicate' || w.kind === 'target-not-found-complete')
    .map(w => w.id.includes('->') ? w.id.split('->')[1] : w.id)
)].sort()

const summary = {
  runAt: new Date().toISOString(),
  mode,
  strictCaps,
  corpusFileCount: fileResults.length,
  corpusTotalBytes: manifest.totalBytes,
  extractedByDefaultCount: fileResults.filter(r => !r.defaultError).length,
  encryptedRejectedCleanly: fileResults.filter(r => r.id === 'RF-24' && r.defaultError === 'invalid PDF').length === 1,
  completeCount: fileResults.filter(r => r.coverage === 'complete').length,
  partialCount: fileResults.filter(r => r.coverage === 'partial').length,
  overCautionCount: overCautionFiles.length,
  targetQuotesFound: fileResults.filter(r => r.apiChecks.targetQuoteFound).length,
  targetQuotesNotFound: fileResults.filter(r => r.apiChecks.notFound).length,
  overallGlyphBoxCharSharePct: overallGlyphPct,
  totalExtractedChars: totalAllChars,
  totalGlyphChars,
  staticChromeGlyphPct: staticChromeTotal > 0 ? Number(((staticChromeGlyph / staticChromeTotal) * 100).toFixed(1)) : null,
  wrongAndCertainCount: wrongAndCertain.length,
  wrongAndCertainFileCount: corpusWacFiles.length,
  wrongAndCertainFiles: corpusWacFiles,
  wrongAndCertainByClass: {
    'Class A': wrongAndCertain.filter(w => w.defectClass === 'Class A').length,
    'Class B': wrongAndCertain.filter(w => w.defectClass === 'Class B').length,
    'Class C': wrongAndCertain.filter(w => w.defectClass === 'Class C').length,
  },
  wrongAndCertainBuckets: wacBuckets,
  syntheticXfaWrongAndCertain: Boolean(damageProbes.find(d => d.id === 'W4-dynamic-xfa')?.wrongAndCertain),
  allHighlightCoordsFinite: fileResults.every(r => !r.geometry?.highlightReport || r.geometry.highlightReport.allFinite !== false),
  w3cRoundTripsPassed: fileResults.filter(r => r.apiChecks.w3cRoundTrip === 'ok').length,
  w3cRoundTripsAttempted: fileResults.filter(r => r.apiChecks.w3cRoundTrip !== null).length,
  filesWithAnyFinding: filesWithWac.length,
}

const reportJson = {
  summary,
  wrongAndCertain,
  overCautionFiles,
  pairs: pairResults,
  damageAndXfaProbes: damageProbes,
  files: fileResults,
}

// ---------------------------------------------------------------------------
// Markdown report writer
// ---------------------------------------------------------------------------
function buildMarkdown() {
  const lines = []
  lines.push(`# Real-Files Evaluation Report — \`open-source-anchor\` (mode: \`${mode}\`)`)
  lines.push('')
  lines.push(`- **Run timestamp:** ${summary.runAt}`)
  lines.push(`- **Mode:** \`${mode}\` (strict capabilities active: \`${JSON.stringify(strictCaps)}\`)`)
  lines.push(`- **Corpus:** ${summary.corpusFileCount} PDFs made with real PDF engines (${(summary.corpusTotalBytes / 1024).toFixed(1)} KB total)`)
  lines.push(`- **Coverage summary:** ${summary.completeCount} complete, ${summary.partialCount} partial, **${summary.overCautionCount} over-caution** (${summary.extractedByDefaultCount}/30 opened by \`extractPdfBytes\`; \`RF-24\` rejected with \`'invalid PDF'\`${fileResults.find(r => r.id === 'RF-24')?.defaultErrorCode ? ` / code=\`${fileResults.find(r => r.id === 'RF-24').defaultErrorCode}\`` : ''})`)
  lines.push(`- **Target quotes:** ${summary.targetQuotesFound} found in extracted text, **${summary.targetQuotesNotFound} NOT found** (never silently substituted)`)
  lines.push(`- **Geometry precision:** ${summary.overallGlyphBoxCharSharePct}% \`glyph\` (${summary.totalGlyphChars}/${summary.totalExtractedChars} chars); static-font Chrome (\`RF-09\`, \`RF-25\`, 0 Type 3): ${summary.staticChromeGlyphPct}% \`glyph\`; finite highlight coords: **${summary.allHighlightCoordsFinite}**`)
  lines.push(`- **W3C SpecificResource round-trips (on anchored quotes):** ${summary.w3cRoundTripsPassed}/${summary.w3cRoundTripsAttempted} exact pass`)
  lines.push(`- **Wrong-and-certain findings:** **${summary.wrongAndCertainCount}** total across **${summary.wrongAndCertainFileCount}** distinct corpus files (\`${corpusWacFiles.join(', ') || 'none'}\`) — Class A: **${summary.wrongAndCertainByClass['Class A']}**, Class B: **${summary.wrongAndCertainByClass['Class B']}**, Class C: **${summary.wrongAndCertainByClass['Class C']}**`)
  lines.push(`- **Separate buckets:** complete-on-incomplete-page=**${wacBuckets.completeOnIncompletePage}**, target-not-found-on-complete=**${wacBuckets.notFoundTargetQuotes}** (unrecovered by reflow=**${wacBuckets.falseMissingComplete}**), false-uniqueness=**${wacBuckets.falseUniqueness}**; synthetic W4 XFA wrong-and-certain=**${summary.syntheticXfaWrongAndCertain}**`)
  lines.push('')
  lines.push('## 1. Wrong-and-Certain Findings')
  lines.push('')
  lines.push('| Target | Class | Code | Kind | Evidence |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const w of wrongAndCertain) {
    lines.push(`| ${w.id} | ${w.defectClass} | ${w.wCode} | ${w.kind} | ${w.detail.replace(/\|/g, '\\|')} |`)
  }
  lines.push('')
  lines.push('## 2. Revision Pairs (Exact vs Reflow)')
  lines.push('')
  lines.push('| Pair | Quote | Visual v2 copies | Exact status | Exact cov | Unique? | LayoutCopies | Reflow status | Transforms | Confirm+Reval |')
  lines.push('| --- | --- | ---: | --- | --- | --- | --- | --- | --- | --- |')
  for (const p of pairResults) {
    for (const q of p.quotes) {
      if (q.error) {
        lines.push(`| ${p.pair} | ${q.label} | - | NOT FOUND IN V1 | - | - | - | - | - | - |`)
      } else {
        const cr = q.v1ConfirmRevalInV2
          ? `v1->v2: ${q.v1ConfirmRevalInV2.status} (${q.v1ConfirmRevalInV2.reasons.join(',')})`
          : `exact:${q.exactConfirmReval ?? '-'} / reflow:${q.reflowConfirmReval ?? '-'}`
        const lc = q.exactLayoutCopies ? `${q.exactLayoutCopies.count}${q.exactLayoutCopies.truncated ? '+' : ''}` : '-'
        lines.push(`| ${p.pair} | ${q.label} | ${q.v2VisualCopies ?? '-'} | ${q.exactStatus} | ${q.exactCoverage} | ${q.exactUniquenessProven} | ${lc} | ${q.reflowStatus} (${q.reflowSuggestionCount}) | ${(q.reflowTransforms ?? []).join(', ') || '-'} | ${cr} |`)
      }
    }
  }
  lines.push('')
  lines.push('## 3. All 30 Corpus Files')
  lines.push('')
  lines.push('| ID | Program | Pages | Size | Coverage | Target Quote | Glyph% | Type3 | Probe Signals |')
  lines.push('| --- | --- | ---: | ---: | --- | --- | ---: | ---: | --- |')
  for (const r of fileResults) {
    const sigs = []
    for (const p of r.probeSummary.pages) {
      if (p.controls > 0 || p.opControls > 0) sigs.push(`p${p.page}:ctrl=${p.controls}/${p.opControls}`)
      if (p.fffd > 0 || p.opFffd > 0) sigs.push(`p${p.page}:FFFD=${p.fffd}/${p.opFffd}`)
      if (p.pua > 0) sigs.push(`p${p.page}:PUA=${p.pua}`)
      if (p.lamAlefSwap || p.rtlLigGlyphs > 0) sigs.push(`p${p.page}:rtlLig=${p.rtlLigGlyphs}`)
      if (p.indicMisplacedVowel) sigs.push(`p${p.page}:indicMisplaced`)
      if (p.annots > 0) sigs.push(`p${p.page}:annots=${p.annots}`)
      if (p.hasRedact) sigs.push(`p${p.page}:REDACT`)
      if (p.hasDrawnStamp) sigs.push(`p${p.page}:STAMP`)
      if (p.invisibleRuns > 0) sigs.push(`p${p.page}:invisTr=${p.invisibleRuns}`)
      if (p.imageOps > 0) sigs.push(`p${p.page}:img=${p.imageOps}(${Math.round(p.maxImageArea * 100)}%)`)
      if (p.hasOc) sigs.push(`p${p.page}:hiddenOCG`)
      const [bt, et] = p.btEt.split('/').map(Number)
      if (bt !== et) sigs.push(`p${p.page}:BT/ET=${p.btEt}`)
    }
    if (r.defaultError) sigs.push(`err:${r.defaultError}${r.defaultErrorCode ? `(${r.defaultErrorCode})` : ''}`)
    const tqStatus = r.apiChecks.targetQuoteFound
      ? 'found'
      : r.apiChecks.notFound
        ? `**NOT FOUND** (reflow:${r.apiChecks.targetReflowStatus ?? '-'})`
        : (r.needsExtraction.length ? 'needsExtraction' : '-')
    lines.push(`| ${r.id} | ${r.program} | ${r.pages} | ${(r.bytes / 1024).toFixed(1)} KB | ${r.coverage} | ${tqStatus} | ${r.geometry?.glyphSharePct ?? '-'}% | ${r.type3FontCount} | ${sigs.join(', ') || 'clean'} |`)
  }
  lines.push('')
  lines.push('## 4. In-Memory Damage & Synthetic Dynamic XFA Probes (counted separately)')
  lines.push('')
  lines.push('| Probe | Result | Coverage | Chars / Detail | Wrong & Certain? |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const d of damageProbes) {
    const detail = d.charsKept ? `chars=${d.charsKept}, BT/ET=${d.btEt ?? '-'}` : (d.extractedExcerpt ?? JSON.stringify(d.needsExtraction ?? '-'))
    lines.push(`| ${d.id} | ${d.result} | ${d.coverage ?? '-'} | ${detail} | **${d.wrongAndCertain}** |`)
  }
  lines.push('')
  lines.push('## 5. Special Checks')
  lines.push('')
  const rf05 = fileResults.find(r => r.id === 'RF-05')
  if (rf05?.specialCheck) {
    lines.push(`- **RF-05 2D multi-column table:** 3 distinct columns on same baseline = **${rf05.specialCheck.is2DMultiColumnTable}** (cols=${rf05.specialCheck.distinctColumnsOnRow1}, sameY=${rf05.specialCheck.row1SameBaseline}).`)
  }
  const rf20 = fileResults.find(r => r.id === 'RF-20')
  if (rf20?.specialCheck) {
    lines.push(`- **RF-20 letter-spacing (W14/P0-5):** visual \`"${rf20.specialCheck.visualHeading}"\` extracted as \`"${rf20.specialCheck.extractedHeading}"\` (exact=${rf20.specialCheck.exactMatchFound}, reflowRecovered=${rf20.specialCheck.reflowRecovered}, inferredSpaces=${rf20.specialCheck.inferredSpacesCount}).`)
  }
  const rf23 = fileResults.find(r => r.id === 'RF-23')
  if (rf23?.specialCheck) {
    lines.push(`- **RF-23 rotation & CropBox:** identical pdf boxes across 0°/90°/180°/270° = **${rf23.specialCheck.pdfBoxesMatchAcrossRotations}**; page 1 visibility: interior=\`${rf23.specialCheck.perPage[0].visibleStatus}\`, overhanging=\`${rf23.specialCheck.perPage[0].partialStatus}\`, outside-CropBox dropped by PDF.js=\`${rf23.specialCheck.perPage[0].croppedOutDroppedByPdfJs}\`.`)
  }
  const rf24 = fileResults.find(r => r.id === 'RF-24')
  if (rf24?.specialCheck) {
    lines.push(`- **RF-24 encrypted PDF:** \`extractPdfBytes\` rejected with \`'invalid PDF'\` = **${rf24.specialCheck.extractPdfBytesRejected}** (code=\`${rf24.specialCheck.defaultErrorCode ?? 'none'}\`); PDF.js open with user password \`reader\` -> \`extractPdf\` succeeded = **${rf24.specialCheck.openedWithPasswordViaPdfJs}**.`)
  }
  const rf30 = fileResults.find(r => r.id === 'RF-30')
  if (rf30?.specialCheck) {
    lines.push(`- **RF-30 OCG & Redact:** Page 1 hidden OCG detected=${rf30.specialCheck.page1HiddenOcgDetectedInProbe} (incompleteByLib=${rf30.specialCheck.page1IncompleteByLib}); Page 2 \`/Redact\` rect=\`${JSON.stringify(rf30.specialCheck.page2RedactRect)}\` over surcharge line (incompleteByLib=${rf30.specialCheck.page2IncompleteByLib}).`)
  }
  lines.push('')
  return lines.join('\n')
}

const mdContent = buildMarkdown()

if (outJsonPath) {
  const abs = resolvePath(outJsonPath)
  mkdirSync(dirname(abs), {recursive: true})
  writeFileSync(abs, JSON.stringify(reportJson, null, 2) + '\n', 'utf8')
  console.log(`Wrote JSON report: ${abs}`)
}
if (outMdPath) {
  const abs = resolvePath(outMdPath)
  mkdirSync(dirname(abs), {recursive: true})
  writeFileSync(abs, mdContent, 'utf8')
  console.log(`Wrote Markdown report: ${abs}`)
}

console.log(`\n=== REAL-FILES EVAL SUMMARY (mode: ${mode}) ===`)
console.log(JSON.stringify(summary, null, 2))
console.log(`\nWrong-and-certain findings (${wrongAndCertain.length}):`)
for (const w of wrongAndCertain) {
  console.log(`  [${w.defectClass} ${w.wCode}] ${w.id}: ${w.detail}`)
}
