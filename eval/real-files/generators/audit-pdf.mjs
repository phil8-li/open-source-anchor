// Shared privacy, ICC color profile, font allowlist, and UTC timestamp auditor for corpus PDFs.
import {execFileSync} from 'node:child_process'
import {hostname, userInfo} from 'node:os'
import {inflateSync} from 'node:zlib'
import * as pdfjs from '../../../node_modules/pdfjs-dist/legacy/build/pdf.mjs'

export const ALLOWED_FONT_FAMILIES = [
  'STIXTwoText',
  'Roboto',
  'BIZUDGothic',
  'NotoSansKannada',
  'NotoNastaliqUrdu',
  'OSAFixtureSC',
]

// Standard-14 non-embedded PDF font names (never subsetted with XXXXXX+ prefix)
export const ALLOWED_STANDARD14 = new Set(['Helvetica', 'Times-Roman', 'Courier'])

export const NON_UTC_DATE_RE = /D:\d{14}[+-](?!00'00')\d{2}'\d{2}/
const EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi
const ALLOWED_EMAIL_DOMAINS = new Set(['example.org', 'example.com', 'users.noreply.github.com'])
const INTERNAL_DOMAIN_RE = /\b[a-z0-9-]+\.(?:corp|internal)\b/i
const ALLOWED_ANNOTATION_AUTHORS = new Set(['Synthetic Corpus'])

export const GENERIC_USERNAMES = new Set([
  'root', 'node', 'user', 'admin', 'runner', 'build', 'ci', 'ubuntu',
  'nobody', 'daemon', 'vscode', 'codespace', 'guest', 'test',
])

function escRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function stripPdfNameKeys(text) {
  let out = ''
  let i = 0
  let parenDepth = 0
  while (i < text.length) {
    const ch = text[i]
    if (parenDepth > 0) {
      out += ch
      if (ch === '\\' && i + 1 < text.length) {
        out += text[i + 1]
        i += 2
        continue
      }
      if (ch === '(') parenDepth++
      else if (ch === ')') parenDepth--
      i++
      continue
    }
    if (ch === '(') {
      parenDepth = 1
      out += ch
      i++
      continue
    }
    if (ch === '/') {
      let j = i + 1
      while (j < text.length && /[A-Za-z0-9._-]/.test(text[j])) j++
      if (j > i + 1) {
        out += ' '
        i = j
        continue
      }
    }
    out += ch
    i++
  }
  return out
}

export function getHostLeakTargets(overrides = {}) {
  const user = overrides.username !== undefined
    ? String(overrides.username)
    : (() => { try { return userInfo().username } catch { return '' } })()
  const host = overrides.host !== undefined
    ? String(overrides.host)
    : (() => { try { return hostname().split('.')[0] } catch { return '' } })()
  const fullName = overrides.fullName !== undefined
    ? String(overrides.fullName).trim()
    : (() => {
        try {
          return execFileSync('/usr/bin/id', ['-F'], {encoding: 'utf8'}).trim()
        } catch {
          return ''
        }
      })()
  const fullNameParts = fullName
    .split(/\s+/)
    .map(s => s.trim())
    .filter(s => s.length >= 2)

  const hostLoginNames = []
  if (user && user.length >= 4 && !GENERIC_USERNAMES.has(user.toLowerCase())) {
    hostLoginNames.push(user)
  }
  if (
    host &&
    host.length >= 4 &&
    host.toLowerCase() !== 'localhost' &&
    !GENERIC_USERNAMES.has(host.toLowerCase()) &&
    !hostLoginNames.some(n => n.toLowerCase() === host.toLowerCase())
  ) {
    hostLoginNames.push(host)
  }

  const forbiddenSubstrings = [
    '/Users/',
    '/home/',
    'file://',
    'Apple Inc',
    'Hewlett-Packard',
    ...(fullName ? [fullName] : []),
  ].filter(Boolean)

  return {fullName, fullNameParts, hostLoginNames, forbiddenSubstrings}
}

function stripStreamsForAsciiScan(raw) {
  return raw.replace(/stream(?:\r\n|\n|\r)[\s\S]*?endstream/g, 'stream endstream')
}

export function inflateAllStreams(buf) {
  const raw = buf.toString('latin1')
  const out = []
  let pos = 0
  while (true) {
    const s = raw.indexOf('stream', pos)
    if (s < 0) break
    const e = raw.indexOf('endstream', s + 6)
    if (e < 0) break
    let d = s + 6
    if (raw[d] === '\r' && raw[d + 1] === '\n') d += 2
    else if (raw[d] === '\n' || raw[d] === '\r') d += 1
    try {
      out.push(inflateSync(buf.subarray(d, e)).toString('latin1'))
    } catch {
      // Non-FlateDecode stream (e.g. DCTDecode JPEG or encrypted) — raw bytes are still scanned directly
    }
    pos = e + 9
  }
  return out
}

function findUnexpectedEmails(text) {
  const found = []
  for (const m of text.matchAll(EMAIL_RE)) {
    const email = m[0]
    const domain = email.split('@')[1]?.toLowerCase() ?? ''
    if (!ALLOWED_EMAIL_DOMAINS.has(domain)) found.push(email)
  }
  return found
}

export async function auditPdfBuffer(buf, label, {password = null, checkHost = true, extraForbidden = [], hostOverride = null} = {}) {
  const errors = []
  const baseTargets = hostOverride
    ? getHostLeakTargets(hostOverride)
    : checkHost
      ? getHostLeakTargets()
      : {
          fullNameParts: [],
          hostLoginNames: [],
          forbiddenSubstrings: [
            '/Users/', '/home/', 'file://', 'Apple Inc', 'Hewlett-Packard',
          ],
        }
  const fullNameParts = baseTargets.fullNameParts
  const hostLoginNames = baseTargets.hostLoginNames
  const forbiddenSubstrings = [...baseTargets.forbiddenSubstrings, ...extraForbidden]

  const raw = buf.toString('latin1')
  const asciiNonStream = stripStreamsForAsciiScan(raw)
  const asciiWithoutNameKeys = stripPdfNameKeys(asciiNonStream)
  const inflatedStreams = inflateAllStreams(buf)
  const inflatedWithoutNameKeys = inflatedStreams.map(stripPdfNameKeys)

  // 1. Substring, email, and internal-domain scan across raw bytes and all inflated FlateDecode streams
  for (const needle of forbiddenSubstrings) {
    const low = needle.toLowerCase()
    if (raw.toLowerCase().includes(low)) {
      errors.push(`${label}: forbidden string "${needle}" found in raw PDF bytes`)
    }
    for (let idx = 0; idx < inflatedStreams.length; idx++) {
      if (inflatedStreams[idx].toLowerCase().includes(low)) {
        errors.push(`${label}: forbidden string "${needle}" found in inflated stream #${idx}`)
        break
      }
    }
  }
  for (const email of findUnexpectedEmails(asciiNonStream)) {
    errors.push(`${label}: private email "${email}" found in PDF dictionary/object text`)
  }
  if (INTERNAL_DOMAIN_RE.test(asciiNonStream)) {
    errors.push(`${label}: internal domain found in PDF dictionary/object text`)
  }
  for (let idx = 0; idx < inflatedStreams.length; idx++) {
    for (const email of findUnexpectedEmails(inflatedStreams[idx])) {
      errors.push(`${label}: private email "${email}" found in inflated stream #${idx}`)
    }
    if (INTERNAL_DOMAIN_RE.test(inflatedStreams[idx])) {
      errors.push(`${label}: internal domain found in inflated stream #${idx}`)
      break
    }
  }

  // 2. Host login names (>=4 chars, non-generic) and full-name parts (>=2 chars):
  //    word-boundary scan on PDF text/strings & inflated streams with /Name dictionary keys stripped
  for (const login of hostLoginNames) {
    const re = new RegExp(`\\b${escRegex(login)}\\b`, 'i')
    if (re.test(asciiWithoutNameKeys)) {
      errors.push(`${label}: host login name "${login}" found in PDF dictionary/object text`)
    }
    for (let idx = 0; idx < inflatedWithoutNameKeys.length; idx++) {
      if (re.test(inflatedWithoutNameKeys[idx])) {
        errors.push(`${label}: host login name "${login}" found in inflated stream #${idx}`)
        break
      }
    }
  }
  for (const part of fullNameParts) {
    const flags = part.length >= 3 ? 'i' : ''
    const re = new RegExp(`\\b${escRegex(part)}\\b`, flags)
    if (re.test(asciiWithoutNameKeys)) {
      errors.push(`${label}: host name part "${part}" found in PDF dictionary/object text`)
    }
    for (let idx = 0; idx < inflatedWithoutNameKeys.length; idx++) {
      if (re.test(inflatedWithoutNameKeys[idx])) {
        errors.push(`${label}: host name part "${part}" found in inflated stream #${idx}`)
        break
      }
    }
  }

  // 3. Non-UTC timezone offset scan
  if (NON_UTC_DATE_RE.test(asciiNonStream)) {
    errors.push(`${label}: non-UTC PDF date offset found (${asciiNonStream.match(NON_UTC_DATE_RE)?.[0]})`)
  }
  for (const s of inflatedStreams) {
    if (NON_UTC_DATE_RE.test(s)) {
      errors.push(`${label}: non-UTC PDF date offset found in inflated stream (${s.match(NON_UTC_DATE_RE)?.[0]})`)
      break
    }
  }

  // 4. Zero /ICCBased references anywhere
  if (asciiNonStream.includes('/ICCBased')) {
    errors.push(`${label}: /ICCBased color space found (must use device color spaces only)`)
  }

  // 5. Strict font allowlist check
  const baseFonts = [...new Set([
    ...[...asciiNonStream.matchAll(/\/BaseFont\s*\/([^\s\/<>\[\]()]+)/g)].map(m => m[1]),
    ...[...asciiNonStream.matchAll(/\/FontName\s*\/([^\s\/<>\[\]()]+)/g)].map(m => m[1]),
  ])]
  for (const bf of baseFonts) {
    const clean = bf.replace(/^[A-Z]{6}\+/, '')
    const isSubset = /^[A-Z]{6}\+/.test(bf)
    const allowedEmbedded = ALLOWED_FONT_FAMILIES.some(fam => clean.startsWith(fam))
    const allowedStd14 = !isSubset && ALLOWED_STANDARD14.has(clean)
    if (!allowedEmbedded && !allowedStd14) {
      errors.push(`${label}: non-allowlisted font "${bf}" found in PDF`)
    }
  }

  // 6. PDF.js getMetadata() + getAnnotations() scan (/T, titleObj.str, /Contents, contentsObj.str, /M, modificationDate)
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
    ...(password ? {password} : {}),
  })
  const doc = await task.promise
  let info = {}
  const numPages = doc.numPages
  try {
    const meta = await doc.getMetadata().catch(() => ({info: {}}))
    info = meta?.info ?? {}
    for (const [k, v] of Object.entries(info)) {
      if (typeof v !== 'string') continue
      for (const needle of forbiddenSubstrings) {
        if (v.toLowerCase().includes(needle.toLowerCase())) {
          errors.push(`${label}: forbidden string "${needle}" in metadata.${k}="${v}"`)
        }
      }
      for (const login of hostLoginNames) {
        const re = new RegExp(`\\b${escRegex(login)}\\b`, 'i')
        if (re.test(v)) {
          errors.push(`${label}: host login name "${login}" in metadata.${k}="${v}"`)
        }
      }
      for (const part of fullNameParts) {
        const re = new RegExp(`\\b${escRegex(part)}\\b`, 'i')
        if (re.test(v)) {
          errors.push(`${label}: host name part "${part}" in metadata.${k}="${v}"`)
        }
      }
      if (NON_UTC_DATE_RE.test(v)) {
        errors.push(`${label}: non-UTC date in metadata.${k}="${v}"`)
      }
    }

    for (let p = 1; p <= numPages; p++) {
      const page = await doc.getPage(p)
      const annots = await page.getAnnotations({intent: 'any'}).catch(() => [])
      for (let ai = 0; ai < annots.length; ai++) {
        const a = annots[ai]
        const fields = [
          ['titleObj.str', a.titleObj?.str],
          ['fieldName', a.fieldName],
          ['contentsObj.str', a.contentsObj?.str],
          ['modificationDate', a.modificationDate],
          ['richText.str', a.richText?.str],
        ]
        for (const [fname, val] of fields) {
          if (typeof val !== 'string' || !val) continue
          if (fname === 'titleObj.str' && !ALLOWED_ANNOTATION_AUTHORS.has(val)) {
            errors.push(`${label} p${p} annot[${ai}].${fname}: unexpected annotation author "${val}"`)
          }
          for (const email of findUnexpectedEmails(val)) {
            errors.push(`${label} p${p} annot[${ai}].${fname}: private email "${email}" in "${val}"`)
          }
          for (const needle of forbiddenSubstrings) {
            if (val.toLowerCase().includes(needle.toLowerCase())) {
              errors.push(`${label} p${p} annot[${ai}].${fname}: forbidden string "${needle}" in "${val}"`)
            }
          }
          for (const login of hostLoginNames) {
            const re = new RegExp(`\\b${escRegex(login)}\\b`, 'i')
            if (re.test(val)) {
              errors.push(`${label} p${p} annot[${ai}].${fname}: host login name "${login}" in "${val}"`)
            }
          }
          for (const part of fullNameParts) {
            const re = new RegExp(`\\b${escRegex(part)}\\b`, 'i')
            if (re.test(val)) {
              errors.push(`${label} p${p} annot[${ai}].${fname}: host name part "${part}" in "${val}"`)
            }
          }
          if (NON_UTC_DATE_RE.test(val)) {
            errors.push(`${label} p${p} annot[${ai}].${fname}: non-UTC date "${val}"`)
          }
        }
      }
    }
  } finally {
    await task.destroy()
  }

  return {errors, info, numPages, baseFonts}
}
