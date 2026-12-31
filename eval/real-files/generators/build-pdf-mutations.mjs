// Applies realistic structural PDF mutations to Chrome Skia/PDF bases:
// - RF-28: /ToUnicode CMap stripped (simulating legacy/Distiller missing-ToUnicode bug - W1)
// - RF-29: 14-paragraph page content stream truncated at 70% (W3)
// - RF-30: ISO 32000-1 incremental update adding:
//          Page 1 hidden Optional Content Group (OCG /OFF layer - W9)
//          Page 2 /Subtype /Redact annotation placed directly over the "Provisional surcharge..." line (W5)
import {readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {deflateSync, inflateSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import * as pdfjs from '../../../node_modules/pdfjs-dist/legacy/build/pdf.mjs'

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const OUT_DIR = join(ROOT, 'eval/real-files/files')
const TMP_ROOT = process.env.OSA_TMP_DIR || join(ROOT, '../tmp-v2')
const BUILD_DIR = join(TMP_ROOT, 'build')

function findObjectRange(raw, objNum) {
  const headerRe = new RegExp(`(?:^|[\\r\\n])(${objNum}\\s+0\\s+obj\\b)`, 'g')
  const match = headerRe.exec(raw)
  if (!match) throw new Error(`Object ${objNum} not found`)
  const objStart = match.index + (match[0].length - match[1].length)
  const endIdx = raw.indexOf('endobj', objStart)
  if (endIdx < 0) throw new Error(`endobj not found for ${objNum}`)
  return {start: objStart, end: endIdx + 6, text: raw.slice(objStart, endIdx + 6)}
}

function rebuildXref(buf) {
  const raw = buf.toString('latin1')
  const xrefPos = raw.lastIndexOf('\nxref\n')
  const xrefPosCr = raw.lastIndexOf('\rxref\r')
  const cutAt = Math.max(xrefPos, xrefPosCr)
  if (cutAt < 0) throw new Error('Could not find xref table to rebuild')
  const body = buf.subarray(0, cutAt + 1)
  const bodyStr = body.toString('latin1')
  const trailerMatch = raw.slice(cutAt).match(/trailer\s*<<([\s\S]*?)>>/)
  if (!trailerMatch) throw new Error('Could not find trailer dictionary')

  const offsets = new Map()
  const objRe = /(?:^|[\r\n])(\d+)\s+0\s+obj\b/g
  let m
  let maxObj = 0
  while ((m = objRe.exec(bodyStr)) !== null) {
    const num = Number(m[1])
    const off = m.index + (m[0][0] === '\r' || m[0][0] === '\n' ? 1 : 0)
    offsets.set(num, off)
    if (num > maxObj) maxObj = num
  }
  const size = maxObj + 1
  const lines = ['xref', `0 ${size}`, '0000000000 65535 f ']
  for (let i = 1; i < size; i++) {
    const off = offsets.get(i)
    if (off !== undefined) lines.push(`${String(off).padStart(10, '0')} 00000 n `)
    else lines.push('0000000000 65535 f ')
  }
  const newTrailer = trailerMatch[1].replace(/\/Size\s+\d+/, `/Size ${size}`)
  const startxref = body.length
  const tail = Buffer.from(`${lines.join('\n')}\ntrailer\n<<${newTrailer}>>\nstartxref\n${startxref}\n%%EOF\n`, 'latin1')
  return Buffer.concat([body, tail])
}

// ---------------------------------------------------------------------------
// RF-28: Strip /ToUnicode from Chrome PDF (in-place same-length overwrite preserves xref)
// ---------------------------------------------------------------------------
{
  const baseBuf = readFileSync(join(BUILD_DIR, 'RF-28-base.pdf'))
  let raw = baseBuf.toString('latin1')
  let stripped = 0
  raw = raw.replace(/\/ToUnicode\s+\d+\s+\d+\s+R/g, match => {
    stripped++
    return ' '.repeat(match.length)
  })
  if (stripped === 0) throw new Error('RF-28: No /ToUnicode reference found to strip')
  writeFileSync(join(OUT_DIR, 'RF-28.pdf'), Buffer.from(raw, 'latin1'))
  console.log(`Mutated RF-28: stripped ${stripped} /ToUnicode CMap reference(s) from Chrome PDF`)
}

// ---------------------------------------------------------------------------
// RF-29: Truncate decompressed page content stream of 14-paragraph Chrome PDF at 70% (W3)
// ---------------------------------------------------------------------------
{
  const baseBuf = readFileSync(join(BUILD_DIR, 'RF-29-base.pdf'))
  const raw = baseBuf.toString('latin1')
  const contentsMatch = raw.match(/\/Type\s*\/Page\b[\s\S]*?\/Contents\s+(\d+)\s+0\s+R/)
  if (!contentsMatch) throw new Error('RF-29: Page /Contents reference not found')
  const streamObjNum = Number(contentsMatch[1])
  const obj = findObjectRange(raw, streamObjNum)
  const streamIdx = obj.text.indexOf('stream')
  const endStreamIdx = obj.text.indexOf('endstream')
  if (streamIdx < 0 || endStreamIdx < 0) throw new Error('RF-29: stream markers not found')
  let dataStart = streamIdx + 6
  if (obj.text[dataStart] === '\r' && obj.text[dataStart + 1] === '\n') dataStart += 2
  else if (obj.text[dataStart] === '\n' || obj.text[dataStart] === '\r') dataStart += 1

  const compressed = baseBuf.subarray(obj.start + dataStart, obj.start + endStreamIdx)
  const decompressed = inflateSync(compressed)
  const cutLen = Math.floor(decompressed.length * 0.70)
  const truncated = decompressed.subarray(0, cutLen)
  const recompressed = deflateSync(truncated)

  const newDict = `${streamObjNum} 0 obj\n<< /Filter /FlateDecode /Length ${recompressed.length} >>\nstream\n`
  const newEnd = '\nendstream\nendobj'
  const replaced = Buffer.concat([
    baseBuf.subarray(0, obj.start),
    Buffer.from(newDict, 'latin1'),
    recompressed,
    Buffer.from(newEnd, 'latin1'),
    baseBuf.subarray(obj.end),
  ])
  const finalBuf = rebuildXref(replaced)
  writeFileSync(join(OUT_DIR, 'RF-29.pdf'), finalBuf)
  console.log(`Mutated RF-29: truncated page content stream from ${decompressed.length} to ${cutLen} bytes (70%)`)
}

// ---------------------------------------------------------------------------
// RF-30: Append standard ISO 32000-1 incremental update to 2-page Chrome PDF:
//   - Page 1: Hidden Optional Content Group (/OC /OC1 BDC ... EMC, /OFF by default) -> W9
//   - Page 2: /Subtype /Redact annotation placed directly over "Provisional surcharge..." line -> W5
// ---------------------------------------------------------------------------
{
  const baseBuf = readFileSync(join(BUILD_DIR, 'RF-30-base.pdf'))

  // Measure the exact bounding box of "Provisional surcharge..." on Page 2 via PDF.js
  let redactRect = [44, 224, 376, 244]
  const task = pdfjs.getDocument({data: new Uint8Array(baseBuf), isEvalSupported: false, disableFontFace: true, verbosity: 0})
  const doc = await task.promise
  try {
    const p2 = await doc.getPage(2)
    const tc = await p2.getTextContent()
    const matchItem = tc.items.find(it => typeof it?.str === 'string' && it.str.includes('Provisional surcharge'))
    if (matchItem) {
      const x0 = matchItem.transform[4]
      const y0 = matchItem.transform[5]
      const w = matchItem.width || 320
      const h = matchItem.height || 13
      redactRect = [
        Number((x0 - 3).toFixed(2)),
        Number((y0 - 4).toFixed(2)),
        Number((x0 + w + 3).toFixed(2)),
        Number((y0 + h + 3).toFixed(2)),
      ]
    }
  } finally {
    await task.destroy()
  }

  const raw = baseBuf.toString('latin1')
  const startxrefMatch = raw.match(/startxref\s+(\d+)\s+%%EOF/)
  if (!startxrefMatch) throw new Error('RF-30: startxref not found')
  const prevStartXref = Number(startxrefMatch[1])

  const rootMatch = raw.match(/\/Root\s+(\d+)\s+0\s+R/)
  const infoMatch = raw.match(/\/Info\s+(\d+)\s+0\s+R/)
  const sizeMatch = raw.match(/\/Size\s+(\d+)/)
  if (!rootMatch || !sizeMatch) throw new Error('RF-30: /Root or /Size not found in trailer')
  const rootNum = Number(rootMatch[1])
  const infoRef = infoMatch ? ` /Info ${infoMatch[1]} 0 R` : ''
  const baseSize = Number(sizeMatch[1])

  const pageNums = []
  const pageRe = /(?:^|[\r\n])(\d+)\s+0\s+obj\b[\s\S]*?endobj/g
  let m
  while ((m = pageRe.exec(raw)) !== null) {
    if (/\/Type\s*\/Page\b(?!s)/.test(m[0])) pageNums.push(Number(m[1]))
  }
  if (pageNums.length !== 2) throw new Error(`RF-30: Expected 2 page objects, got ${pageNums.length}`)
  const [p1Num, p2Num] = pageNums

  const rootObj = findObjectRange(raw, rootNum)
  const p1Obj = findObjectRange(raw, p1Num)
  const p2Obj = findObjectRange(raw, p2Num)

  const ocgNum = baseSize
  const hiddenStreamNum = baseSize + 1
  const helvFontNum = baseSize + 2
  const redactAnnotNum = baseSize + 3
  const newSize = baseSize + 4

  const rootInner = rootObj.text.match(/<<([\s\S]*)>>/)?.[1]
  if (!rootInner) throw new Error('RF-30: Root dict parse failed')
  const newRootBody = `<<${rootInner}\n/OCProperties << /OCGs [ ${ocgNum} 0 R ] /D << /Name (Default) /BaseState /ON /Order [ ${ocgNum} 0 R ] /OFF [ ${ocgNum} 0 R ] >> >> >>`

  const p1Inner = p1Obj.text.match(/<<([\s\S]*)>>/)?.[1]
  if (!p1Inner) throw new Error('RF-30: Page 1 dict parse failed')
  const p1ContentsRef = p1Inner.match(/\/Contents\s+(\d+\s+0\s+R)/)?.[1]
  if (!p1ContentsRef) throw new Error('RF-30: Page 1 /Contents ref not found')
  let newP1Inner = p1Inner.replace(/\/Contents\s+\d+\s+0\s+R/, `/Contents [ ${p1ContentsRef} ${hiddenStreamNum} 0 R ]`)

  const resRefMatch = newP1Inner.match(/\/Resources\s+(\d+)\s+0\s+R/)
  let extraResObj = null
  if (resRefMatch) {
    const resNum = Number(resRefMatch[1])
    const resObj = findObjectRange(raw, resNum)
    const resInner = resObj.text.match(/<<([\s\S]*)>>/)?.[1] ?? ''
    let modRes = resInner
    if (/\/Font\s*<</.test(modRes)) {
      modRes = modRes.replace(/\/Font\s*<</, `/Font << /FStd ${helvFontNum} 0 R `)
    } else {
      modRes += ` /Font << /FStd ${helvFontNum} 0 R >>`
    }
    modRes += ` /Properties << /OC1 ${ocgNum} 0 R >>`
    extraResObj = {num: resNum, body: `<<${modRes}>>`}
  } else {
    if (/\/Font\s*<</.test(newP1Inner)) {
      newP1Inner = newP1Inner.replace(/\/Font\s*<</, `/Font << /FStd ${helvFontNum} 0 R `)
    }
    newP1Inner = newP1Inner.replace(/\/Resources\s*<</, `/Resources << /Properties << /OC1 ${ocgNum} 0 R >> `)
  }

  const p2Inner = p2Obj.text.match(/<<([\s\S]*)>>/)?.[1]
  if (!p2Inner) throw new Error('RF-30: Page 2 dict parse failed')
  const newP2Inner = `${p2Inner}\n/Annots [ ${redactAnnotNum} 0 R ]`

  const hiddenStreamData = 'q\n/OC /OC1 BDC\nBT\n/FStd 12 Tf\n48 96 Td\n(CONFIDENTIAL DRAFT 9900 - HIDDEN OCG LAYER) Tj\nET\nEMC\nQ\n'

  const updates = [
    {num: rootNum, body: newRootBody},
    {num: p1Num, body: `<<${newP1Inner}>>`},
    {num: p2Num, body: `<<${newP2Inner}>>`},
    ...(extraResObj ? [extraResObj] : []),
    {num: ocgNum, body: '<< /Type /OCG /Name (Internal Draft Layer) /Usage << /View << /ViewState /OFF >> >> >>'},
    {num: hiddenStreamNum, body: `<< /Length ${hiddenStreamData.length} >>\nstream\n${hiddenStreamData}endstream`},
    {num: helvFontNum, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'},
    {num: redactAnnotNum, body: `<< /Type /Annot /Subtype /Redact /Rect [ ${redactRect.join(' ')} ] /IC [ 0 0 0 ] /OverlayText (REDACTED) /F 4 >>`},
  ]

  const parts = [baseBuf, Buffer.from('\n', 'latin1')]
  let cursor = baseBuf.length + 1
  const xrefEntries = []
  for (const u of updates) {
    const chunk = Buffer.from(`${u.num} 0 obj\n${u.body}\nendobj\n`, 'latin1')
    xrefEntries.push({num: u.num, offset: cursor})
    parts.push(chunk)
    cursor += chunk.length
  }
  xrefEntries.sort((a, b) => a.num - b.num)
  const xrefStart = cursor
  const xrefLines = ['xref']
  for (const e of xrefEntries) {
    xrefLines.push(`${e.num} 1`)
    xrefLines.push(`${String(e.offset).padStart(10, '0')} 00000 n `)
  }
  const trailer = `trailer\n<< /Size ${newSize} /Root ${rootNum} 0 R${infoRef} /Prev ${prevStartXref} >>\nstartxref\n${xrefStart}\n%%EOF\n`
  parts.push(Buffer.from(xrefLines.join('\n') + '\n' + trailer, 'latin1'))

  writeFileSync(join(OUT_DIR, 'RF-30.pdf'), Buffer.concat(parts))
  console.log(`Mutated RF-30: appended hidden OCG layer (Page 1, W9) and /Redact annotation over surcharge line Rect=[${redactRect.join(' ')}] (Page 2, W5)`)
}
