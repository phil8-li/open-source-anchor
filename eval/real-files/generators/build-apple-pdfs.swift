import AppKit
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("Usage: swift build-apple-pdfs.swift <outDir> <tmpDir>\n", stderr)
    exit(1)
}
let outDir = URL(fileURLWithPath: args[1], isDirectory: true)
let tmpDir = URL(fileURLWithPath: args[2], isDirectory: true)
let fm = FileManager.default
try fm.createDirectory(at: outDir, withIntermediateDirectories: true)
try fm.createDirectory(at: tmpDir, withIntermediateDirectories: true)

// Initialize AppKit headless
_ = NSApplication.shared

// Device-only color spaces prevent Quartz from embedding proprietary Apple/HP ICC profiles (L3 fix).
let deviceGray = CGColorSpaceCreateDeviceGray()
let deviceRGB = CGColorSpaceCreateDeviceRGB()
let blackCG = CGColor(colorSpace: deviceGray, components: [0.0, 1.0])!
let blackNS = NSColor(deviceWhite: 0.0, alpha: 1.0)
let borderGrayNS = NSColor(deviceWhite: 0.22, alpha: 1.0)

// Register OFL 1.1 OSA Fixture SC font if present in tmpDir
let cjkFontUrl = tmpDir.appendingPathComponent("osa-fixture-sc.ttf")
if fm.fileExists(atPath: cjkFontUrl.path) {
    CTFontManagerRegisterFontsForURL(cjkFontUrl as CFURL, .process, nil)
}

func oflFont(_ name: String, size: CGFloat) -> NSFont {
    if let f = NSFont(name: name, size: size) { return f }
    return NSFont(name: "STIXTwoText", size: size) ?? NSFont.systemFont(ofSize: size)
}

func sanitizeMarkupAnnotation(_ annot: PDFAnnotation) {
    annot.userName = "Synthetic Corpus"
    if let popup = annot.popup {
        popup.userName = "Synthetic Corpus"
    }
}

func cleanPdfInfo(title: String, creator: String) -> CFDictionary {
    return [
        kCGPDFContextTitle: title,
        kCGPDFContextAuthor: "Synthetic Corpus",
        kCGPDFContextCreator: creator,
    ] as CFDictionary
}

func makePdfContext(url: URL, mediaBox: CGRect, title: String, creator: String) -> CGContext {
    var box = mediaBox
    guard let ctx = CGContext(url as CFURL, mediaBox: &box, cleanPdfInfo(title: title, creator: creator)) else {
        fatalError("Failed to create PDF context at \(url.path)")
    }
    return ctx
}

func drawAttributedString(_ attr: NSAttributedString, in ctx: CGContext, rect: CGRect) {
    let storage = NSTextStorage(attributedString: attr)
    let layout = NSLayoutManager()
    let container = NSTextContainer(size: rect.size)
    container.lineFragmentPadding = 0
    layout.addTextContainer(container)
    storage.addLayoutManager(layout)
    layout.ensureLayout(for: container)

    ctx.saveGState()
    ctx.translateBy(x: rect.origin.x, y: rect.origin.y + rect.size.height)
    ctx.scaleBy(x: 1, y: -1)
    let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: true)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = nsCtx
    let glyphRange = layout.glyphRange(for: container)
    layout.drawBackground(forGlyphRange: glyphRange, at: .zero)
    layout.drawGlyphs(forGlyphRange: glyphRange, at: .zero)
    NSGraphicsContext.restoreGraphicsState()
    ctx.restoreGState()
}

func drawTextLine(_ text: String, font: CTFont, at pt: CGPoint, in ctx: CGContext, mode: CGTextDrawingMode = .fill) {
    let attrs: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): blackCG,
    ]
    let attr = NSAttributedString(string: text, attributes: attrs)
    let line = CTLineCreateWithAttributedString(attr)
    ctx.saveGState()
    ctx.setFillColorSpace(deviceGray)
    ctx.setFillColor([0.0, 1.0])
    ctx.setTextDrawingMode(mode)
    ctx.textMatrix = .identity
    ctx.textPosition = pt
    CTLineDraw(line, ctx)
    ctx.restoreGState()
}

func renderDeviceGrayImage(widthPx: Int, heightPx: Int, draw: (CGContext, CGSize) -> Void) -> CGImage {
    guard let ctx = CGContext(
        data: nil,
        width: widthPx,
        height: heightPx,
        bitsPerComponent: 8,
        bytesPerRow: widthPx,
        space: deviceGray,
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else {
        fatalError("Failed to allocate DeviceGray CGContext")
    }
    ctx.setFillColorSpace(deviceGray)
    ctx.setFillColor([1.0, 1.0])
    ctx.fill(CGRect(x: 0, y: 0, width: widthPx, height: heightPx))
    draw(ctx, CGSize(width: widthPx, height: heightPx))
    guard let cg = ctx.makeImage() else {
        fatalError("Failed to create DeviceGray CGImage")
    }
    return cg
}

/// Strip JPEG APP2 ICC_PROFILE segments if any exist so embedded JPEGs carry zero third-party ICC data.
func stripJpegIccMarkers(_ data: Data) -> Data {
    let bytes = [UInt8](data)
    guard bytes.count >= 4, bytes[0] == 0xFF, bytes[1] == 0xD8 else { return data }
    var out = Data([0xFF, 0xD8])
    var i = 2
    while i + 1 < bytes.count {
        if bytes[i] != 0xFF {
            out.append(contentsOf: bytes[i...])
            break
        }
        let marker = bytes[i + 1]
        if marker == 0xDA || marker == 0xD9 {
            out.append(contentsOf: bytes[i...])
            break
        }
        if marker == 0x00 || (marker >= 0xD0 && marker <= 0xD7) || marker == 0x01 {
            out.append(contentsOf: bytes[i...(i + 1)])
            i += 2
            continue
        }
        guard i + 3 < bytes.count else {
            out.append(contentsOf: bytes[i...])
            break
        }
        let segLen = (Int(bytes[i + 2]) << 8) | Int(bytes[i + 3])
        let segEnd = i + 2 + segLen
        guard segEnd <= bytes.count else {
            out.append(contentsOf: bytes[i...])
            break
        }
        // Drop APP2 (0xE2) segments starting with "ICC_PROFILE\0"
        let isIccApp2 = marker == 0xE2 && segLen >= 14 &&
            String(bytes: bytes[(i + 4)..<(i + 15)], encoding: .ascii) == "ICC_PROFILE"
        if !isIccApp2 {
            out.append(contentsOf: bytes[i..<segEnd])
        }
        i = segEnd
    }
    return out
}

func jpegCGImage(from image: CGImage, quality: Double = 0.72) -> CGImage {
    let mutData = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(mutData, UTType.jpeg.identifier as CFString, 1, nil) else {
        fatalError("Failed to create JPEG destination")
    }
    let opts: [CFString: Any] = [
        kCGImageDestinationLossyCompressionQuality: quality,
    ]
    CGImageDestinationAddImage(dest, image, opts as CFDictionary)
    guard CGImageDestinationFinalize(dest) else {
        fatalError("Failed to finalize JPEG")
    }
    let cleanData = stripJpegIccMarkers(mutData as Data)
    guard let provider = CGDataProvider(data: cleanData as CFData),
          let cg = CGImage(jpegDataProviderSource: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) else {
        fatalError("Failed to decode clean JPEG CGImage")
    }
    return cg
}

// ---------------------------------------------------------------------------
// RF-05 & RF-06: AppKit RTF with true 2D NSTextTable -> NSLayoutManager -> Quartz PDF
// ---------------------------------------------------------------------------
func buildRtfTablePdf(
    baseName: String,
    heading: String,
    rows: [[String]],
    colWidths: [CGFloat],
    pageWidth: CGFloat,
    pageHeight: CGFloat,
    title: String
) throws {
    let hFont = oflFont("STIXTwoText", size: 16)
    let bFont = oflFont("STIXTwoText", size: 12)
    let thFont = oflFont("STIXTwoText", size: 12)

    let pStyle = NSMutableParagraphStyle()
    pStyle.paragraphSpacing = 10
    pStyle.lineSpacing = 3

    let attr = NSMutableAttributedString()
    attr.append(NSAttributedString(string: "\(heading)\n", attributes: [
        .font: hFont,
        .foregroundColor: blackNS,
        .paragraphStyle: pStyle,
        .ligature: 2,
    ]))
    attr.append(NSAttributedString(
        string: "An efficient office workflow keeps offline ledgers synchronized across different wharf stations without baffle valve delays.\n",
        attributes: [
            .font: bFont,
            .foregroundColor: blackNS,
            .paragraphStyle: pStyle,
            .ligature: 2,
        ]
    ))

    let table = NSTextTable()
    table.numberOfColumns = colWidths.count
    table.collapsesBorders = true
    table.setContentWidth(colWidths.reduce(0, +), type: .absoluteValueType)

    for (r, row) in rows.enumerated() {
        for (c, cell) in row.enumerated() {
            let block = NSTextTableBlock(table: table, startingRow: r, rowSpan: 1, startingColumn: c, columnSpan: 1)
            block.setContentWidth(colWidths[c], type: .absoluteValueType)
            block.setWidth(0.75, type: .absoluteValueType, for: .border)
            block.setWidth(5.0, type: .absoluteValueType, for: .padding)
            block.setBorderColor(borderGrayNS)
            if r == 0 {
                block.backgroundColor = NSColor(deviceWhite: 0.93, alpha: 1.0)
            }
            let cellStyle = NSMutableParagraphStyle()
            cellStyle.textBlocks = [block]
            cellStyle.alignment = (c == 2 && r > 0) ? .right : .left
            attr.append(NSAttributedString(string: "\(cell)\n", attributes: [
                .font: r == 0 ? thFont : bFont,
                .foregroundColor: blackNS,
                .paragraphStyle: cellStyle,
                .ligature: 2,
            ]))
        }
    }

    let tailStyle = NSMutableParagraphStyle()
    tailStyle.paragraphSpacingBefore = 12
    tailStyle.lineSpacing = 3
    attr.append(NSAttributedString(
        string: "Confirmed official inventory before autumn squall inspections.",
        attributes: [
            .font: bFont,
            .foregroundColor: blackNS,
            .paragraphStyle: tailStyle,
            .ligature: 2,
        ]
    ))

    // Round-trip through real AppKit RTF document format (preserves NSTextTable 2D columns cleanly!)
    let rtfData = try attr.data(
        from: NSRange(location: 0, length: attr.length),
        documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf]
    )
    let rtfUrl = tmpDir.appendingPathComponent("\(baseName).rtf")
    try rtfData.write(to: rtfUrl)

    let docAttr = try NSMutableAttributedString(
        url: rtfUrl,
        options: [.documentType: NSAttributedString.DocumentType.rtf],
        documentAttributes: nil
    )
    // Ensure verified OFL STIX Two Text + DeviceGray foreground color + ligatures on every run
    let fullRange = NSRange(location: 0, length: docAttr.length)
    docAttr.enumerateAttribute(.font, in: fullRange) { val, rng, _ in
        let oldFont = val as? NSFont
        let size = oldFont?.pointSize ?? 12.0
        docAttr.addAttributes([
            .font: oflFont("STIXTwoText", size: size),
            .foregroundColor: blackNS,
            .ligature: 2,
        ], range: rng)
    }

    let box = CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight)
    let outUrl = outDir.appendingPathComponent("\(baseName).pdf")
    let ctx = makePdfContext(url: outUrl, mediaBox: box, title: title, creator: "Apple AppKit RTF + NSLayoutManager")
    ctx.beginPDFPage(nil)
    drawAttributedString(docAttr, in: ctx, rect: box.insetBy(dx: 48, dy: 52))
    ctx.endPDFPage()
    ctx.closePDF()
    print("Apple generated \(baseName) -> \(outUrl.path)")
}

let rf05Rows = [
    ["Item", "Station", "Count"],
    ["Lantern Wicks", "North Pier", "320"],
    ["Brass Shackles", "East Wharf", "145"],
    ["Timber Planks", "Dry Dock", "88"],
    ["Signal Flags", "Watch Tower", "40"],
]

let rf06Rows = [
    ["Item", "Station", "Count"],
    ["Lantern Wicks", "North Pier", "385"],
    ["Brass Shackles", "East Wharf", "145"],
    ["Timber Planks", "Dry Dock", "88"],
    ["Signal Flags", "Watch Tower", "40"],
    ["Storm Chains", "Outer Bell", "24"],
]

try buildRtfTablePdf(
    baseName: "RF-05",
    heading: "Harbour Office Supply Ledger",
    rows: rf05Rows,
    colWidths: [170, 160, 90],
    pageWidth: 540,
    pageHeight: 720,
    title: "Office Supply Ledger v1"
)
try buildRtfTablePdf(
    baseName: "RF-06",
    heading: "Harbour Office Supply Ledger (Revised)",
    rows: rf06Rows,
    colWidths: [130, 120, 70],
    pageWidth: 420,
    pageHeight: 720,
    title: "Office Supply Ledger v2"
)

// ---------------------------------------------------------------------------
// RF-07 & RF-08: PDFKit AcroForm (v1 empty -> complete; v2 filled repeating sentence -> partial)
// ---------------------------------------------------------------------------
func buildAcroForm(name: String, filled: Bool) {
    let baseUrl = tmpDir.appendingPathComponent("\(name)-base.pdf")
    let box = CGRect(x: 0, y: 0, width: 540, height: 640)
    let ctx = makePdfContext(url: baseUrl, mediaBox: box, title: filled ? "Mooring Form Filled" : "Mooring Form Blank", creator: "Apple PDFKit")
    let titleFont = CTFontCreateWithName("STIXTwoText" as CFString, 16, nil)
    let bodyFont = CTFontCreateWithName("STIXTwoText" as CFString, 12, nil)
    ctx.beginPDFPage(nil)
    drawTextLine("Harbour Mooring Clearance Form", font: titleFont, at: CGPoint(x: 48, y: 580), in: ctx)
    drawTextLine("Inspection log cleared for seasonal mooring.", font: bodyFont, at: CGPoint(x: 48, y: 540), in: ctx)
    drawTextLine("Notes field:", font: bodyFont, at: CGPoint(x: 48, y: 495), in: ctx)
    drawTextLine("Assigned pier:", font: bodyFont, at: CGPoint(x: 48, y: 430), in: ctx)
    drawTextLine("Safety gear verified:", font: bodyFont, at: CGPoint(x: 48, y: 365), in: ctx)
    drawTextLine("Watch shift:", font: bodyFont, at: CGPoint(x: 48, y: 315), in: ctx)
    ctx.endPDFPage()
    ctx.closePDF()

    guard let doc = PDFDocument(url: baseUrl), let page = doc.page(at: 0) else {
        fatalError("Failed to open PDFKit base for \(name)")
    }

    let fieldFont = oflFont("STIXTwoText", size: 11)

    let textField = PDFAnnotation(bounds: CGRect(x: 150, y: 485, width: 320, height: 26), forType: .widget, withProperties: nil)
    textField.widgetFieldType = .text
    textField.fieldName = "notesField"
    textField.font = fieldFont
    textField.fontColor = blackNS
    textField.backgroundColor = NSColor(deviceWhite: 0.96, alpha: 1.0)
    textField.widgetStringValue = filled ? "Inspection log cleared for seasonal mooring." : ""
    page.addAnnotation(textField)

    let choiceField = PDFAnnotation(bounds: CGRect(x: 150, y: 420, width: 200, height: 26), forType: .widget, withProperties: nil)
    choiceField.widgetFieldType = .choice
    choiceField.fieldName = "pierChoice"
    choiceField.font = fieldFont
    choiceField.fontColor = blackNS
    choiceField.isListChoice = false
    choiceField.choices = ["North Pier", "East Wharf", "Dry Dock"]
    choiceField.widgetStringValue = filled ? "North Pier" : ""
    page.addAnnotation(choiceField)

    let checkBox = PDFAnnotation(bounds: CGRect(x: 190, y: 360, width: 18, height: 18), forType: .widget, withProperties: nil)
    checkBox.widgetFieldType = .button
    checkBox.widgetControlType = .checkBoxControl
    checkBox.fieldName = "gearChecked"
    checkBox.buttonWidgetState = filled ? .onState : .offState
    page.addAnnotation(checkBox)

    let radioA = PDFAnnotation(bounds: CGRect(x: 150, y: 310, width: 18, height: 18), forType: .widget, withProperties: nil)
    radioA.widgetFieldType = .button
    radioA.widgetControlType = .radioButtonControl
    radioA.fieldName = "watchShift"
    radioA.buttonWidgetStateString = "Day"
    radioA.buttonWidgetState = filled ? .onState : .offState
    page.addAnnotation(radioA)

    let radioB = PDFAnnotation(bounds: CGRect(x: 190, y: 310, width: 18, height: 18), forType: .widget, withProperties: nil)
    radioB.widgetFieldType = .button
    radioB.widgetControlType = .radioButtonControl
    radioB.fieldName = "watchShift"
    radioB.buttonWidgetStateString = "Night"
    radioB.buttonWidgetState = .offState
    page.addAnnotation(radioB)

    let outUrl = outDir.appendingPathComponent("\(name).pdf")
    doc.documentAttributes = [
        PDFDocumentAttribute.titleAttribute: filled ? "Mooring Form Filled" : "Mooring Form Blank",
        PDFDocumentAttribute.authorAttribute: "Synthetic Corpus",
        PDFDocumentAttribute.creatorAttribute: "Apple PDFKit",
    ]
    guard doc.write(to: outUrl) else { fatalError("Failed to write \(name)") }
    print("Apple generated \(name) -> \(outUrl.path)")
}

buildAcroForm(name: "RF-07", filled: false)
buildAcroForm(name: "RF-08", filled: true)

// ---------------------------------------------------------------------------
// RF-10: Apple AppKit + Quartz twin of Chrome RF-09 with NARROWER column width
// (276pt content width vs 403pt in Chrome RF-09) so every quote genuinely rewraps!
// ---------------------------------------------------------------------------
do {
    let box = CGRect(x: 0, y: 0, width: 372, height: 648) // narrower 5.17 x 9 in
    let outUrl = outDir.appendingPathComponent("RF-10.pdf")
    let ctx = makePdfContext(url: outUrl, mediaBox: box, title: "Headland Trail Guide (Quartz)", creator: "Apple AppKit NSLayoutManager")
    let paraStyle = NSMutableParagraphStyle()
    paraStyle.lineSpacing = 4
    paraStyle.paragraphSpacing = 10
    let hFont = oflFont("STIXTwoText", size: 17)
    let bFont = oflFont("STIXTwoText", size: 12.5)
    let attr = NSMutableAttributedString()
    attr.append(NSAttributedString(string: "Headland Trail Maintenance Guide\n", attributes: [
        .font: hFont,
        .foregroundColor: blackNS,
        .paragraphStyle: paraStyle,
    ]))
    let paras = [
        "Ridge markers from Cove Gate to Pine Overlook follow a four-kilometer granite footpath above the tidal flats. Drainage culverts must remain clear of fallen needles after autumn squalls.\n",
        "Footbridge planking across Cedar Creek supports pack loads up to 250 kilograms. Trail stewards inspect handrail posts every April and tighten galvanized carriage bolts where timber shrinks.\n",
        "Emergency rain shelters at Mile Two and Mile Four stock dry cedar kindling, wool blankets, and printed compass bearings for hikers caught in coastal fog.\n",
        "No campfires are permitted along the upper heath between May and October.",
    ]
    for p in paras {
        attr.append(NSAttributedString(string: p, attributes: [
            .font: bFont,
            .foregroundColor: blackNS,
            .paragraphStyle: paraStyle,
        ]))
    }
    ctx.beginPDFPage(nil)
    drawAttributedString(attr, in: ctx, rect: box.insetBy(dx: 48, dy: 54))
    ctx.endPDFPage()
    ctx.closePDF()
    print("Apple generated RF-10 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// RF-11 & RF-12: 2-page Quartz pair; v2 replaces page 2 with a 150-dpi greyscale JPEG scan
// ---------------------------------------------------------------------------
func buildScanTransition(name: String, page2AsScan: Bool) {
    let box = CGRect(x: 0, y: 0, width: 468, height: 612)
    let outUrl = outDir.appendingPathComponent("\(name).pdf")
    let ctx = makePdfContext(url: outUrl, mediaBox: box, title: page2AsScan ? "Pump Station Log v2" : "Pump Station Log v1", creator: "Apple CoreGraphics Quartz")
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 16, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 12, nil)

    ctx.beginPDFPage(nil)
    drawTextLine("Pump Station Inspection Log", font: hFont, at: CGPoint(x: 48, y: 540), in: ctx)
    drawTextLine("Primary intake valves checked at 08:00 under slack tide.", font: bFont, at: CGPoint(x: 48, y: 500), in: ctx)
    drawTextLine("No sediment build-up detected inside the eastern sump.", font: bFont, at: CGPoint(x: 48, y: 475), in: ctx)
    ctx.endPDFPage()

    ctx.beginPDFPage(nil)
    if !page2AsScan {
        drawTextLine("Page 2 — Pressure Readings", font: hFont, at: CGPoint(x: 48, y: 540), in: ctx)
        drawTextLine("Secondary pump pressure measured 62 kPa at noon.", font: bFont, at: CGPoint(x: 48, y: 500), in: ctx)
        drawTextLine("Auxiliary bypass remained closed throughout the shift.", font: bFont, at: CGPoint(x: 48, y: 475), in: ctx)
    } else {
        let scale: CGFloat = 150.0 / 72.0
        let rawImg = renderDeviceGrayImage(widthPx: Int(box.width * scale), heightPx: Int(box.height * scale)) { bctx, _ in
            bctx.scaleBy(x: scale, y: scale)
            drawTextLine("Page 2 — Pressure Readings", font: hFont, at: CGPoint(x: 48, y: 540), in: bctx)
            drawTextLine("Secondary pump pressure measured 62 kPa at noon.", font: bFont, at: CGPoint(x: 48, y: 500), in: bctx)
            drawTextLine("Auxiliary bypass remained closed throughout the shift.", font: bFont, at: CGPoint(x: 48, y: 475), in: bctx)
        }
        let img = jpegCGImage(from: rawImg, quality: 0.70)
        ctx.draw(img, in: box)
    }
    ctx.endPDFPage()
    ctx.closePDF()
    print("Apple generated \(name) -> \(outUrl.path)")
}

buildScanTransition(name: "RF-11", page2AsScan: false)
buildScanTransition(name: "RF-12", page2AsScan: true)

// ---------------------------------------------------------------------------
// RF-13: Scan with invisible OCR layer (Tr=3) disagreeing with picture (4500 vs 9500) - W7
// ---------------------------------------------------------------------------
do {
    let box = CGRect(x: 0, y: 0, width: 468, height: 360)
    let outUrl = outDir.appendingPathComponent("RF-13.pdf")
    let ctx = makePdfContext(url: outUrl, mediaBox: box, title: "Scanned Ledger with OCR Layer", creator: "Apple CoreGraphics Quartz")
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 16, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 13, nil)
    let scale: CGFloat = 150.0 / 72.0
    let rawImg = renderDeviceGrayImage(widthPx: Int(box.width * scale), heightPx: Int(box.height * scale)) { bctx, _ in
        bctx.scaleBy(x: scale, y: scale)
        drawTextLine("Harbour Ledger Scan", font: hFont, at: CGPoint(x: 48, y: 290), in: bctx)
        drawTextLine("Budget total is 4500.", font: bFont, at: CGPoint(x: 48, y: 250), in: bctx)
        drawTextLine("Audited at Wharf Two desk.", font: bFont, at: CGPoint(x: 48, y: 220), in: bctx)
    }
    let img = jpegCGImage(from: rawImg, quality: 0.72)

    ctx.beginPDFPage(nil)
    ctx.draw(img, in: box)
    drawTextLine("Harbour Ledger Scan", font: hFont, at: CGPoint(x: 48, y: 290), in: ctx, mode: .invisible)
    drawTextLine("Budget total is 9500.", font: bFont, at: CGPoint(x: 48, y: 250), in: ctx, mode: .invisible)
    drawTextLine("Audited at Wharf Two desk.", font: bFont, at: CGPoint(x: 48, y: 220), in: ctx, mode: .invisible)
    ctx.endPDFPage()
    ctx.closePDF()
    print("Apple generated RF-13 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// RF-14: Hybrid page: crisp text header + large raster image repeating sentence - W8
// ---------------------------------------------------------------------------
do {
    let box = CGRect(x: 0, y: 0, width: 468, height: 540)
    let outUrl = outDir.appendingPathComponent("RF-14.pdf")
    let ctx = makePdfContext(url: outUrl, mediaBox: box, title: "Hybrid Text and Image Tally", creator: "Apple CoreGraphics Quartz")
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 14, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 13, nil)
    let imgRect = CGRect(x: 36, y: 60, width: 396, height: 390) // ~61% of page area
    let scale: CGFloat = 150.0 / 72.0
    let rawImg = renderDeviceGrayImage(widthPx: Int(imgRect.width * scale), heightPx: Int(imgRect.height * scale)) { bctx, _ in
        bctx.scaleBy(x: scale, y: scale)
        bctx.setStrokeColorSpace(deviceGray)
        bctx.setStrokeColor([0.3, 1.0])
        bctx.setLineWidth(1.5)
        bctx.stroke(CGRect(x: 4, y: 4, width: imgRect.width - 8, height: imgRect.height - 8))
        drawTextLine("Harbour tally sheet — Q3", font: hFont, at: CGPoint(x: 24, y: 330), in: bctx)
        drawTextLine("Reserve fund: 12,800.", font: bFont, at: CGPoint(x: 24, y: 290), in: bctx)
        drawTextLine("Scanned attachment pasted below text header.", font: bFont, at: CGPoint(x: 24, y: 255), in: bctx)
    }
    let img = jpegCGImage(from: rawImg, quality: 0.72)

    ctx.beginPDFPage(nil)
    drawTextLine("Harbour tally sheet — Q3", font: hFont, at: CGPoint(x: 36, y: 486), in: ctx)
    ctx.draw(img, in: imgRect)
    ctx.endPDFPage()
    ctx.closePDF()
    print("Apple generated RF-14 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// RF-18: Quartz mixed horizontal Latin, vertical CJK (OSA Fixture SC), and Kannada (Noto Sans Kannada)
// ---------------------------------------------------------------------------
do {
    let box = CGRect(x: 0, y: 0, width: 540, height: 480)
    let outUrl = outDir.appendingPathComponent("RF-18.pdf")
    let ctx = makePdfContext(url: outUrl, mediaBox: box, title: "Quartz Mixed Script Vertical CJK", creator: "Apple CoreText Quartz")
    let latinFont = CTFontCreateWithName("STIXTwoText" as CFString, 13, nil)
    let cjkProvider = CGDataProvider(url: cjkFontUrl as CFURL)!
    let cjkCgFont = CGFont(cjkProvider)!
    let cjkCtFont = CTFontCreateWithGraphicsFont(cjkCgFont, 16, nil, nil)
    let knFont = CTFontCreateWithName("NotoSansKannada-Regular" as CFString, 15, nil)

    ctx.beginPDFPage(nil)
    drawTextLine("Horizontal baseline reference line for mixed script audit.", font: latinFont, at: CGPoint(x: 44, y: 420), in: ctx)

    let cjkAttrs: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): cjkCtFont,
        NSAttributedString.Key(kCTVerticalFormsAttributeName as String): true,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): blackCG,
    ]
    let cjkAttr = NSAttributedString(string: "竖排方向样本试验记录，第一页。", attributes: cjkAttrs)
    let frameSetter = CTFramesetterCreateWithAttributedString(cjkAttr)
    let vPath = CGPath(rect: CGRect(x: 360, y: 110, width: 120, height: 280), transform: nil)
    let frameAttrs = [kCTFrameProgressionAttributeName: CTFrameProgression.rightToLeft.rawValue] as CFDictionary
    let frame = CTFramesetterCreateFrame(frameSetter, CFRange(location: 0, length: 0), vPath, frameAttrs)
    CTFrameDraw(frame, ctx)

    drawTextLine("ಕನ್ನಡ ವಿಶ್ವವಿದ್ಯಾಲಯ ದಾಖಲೆ ಪರೀಕ್ಷೆ", font: knFont, at: CGPoint(x: 44, y: 260), in: ctx)
    drawTextLine("Secondary archive note: 4500 liters logged.", font: latinFont, at: CGPoint(x: 44, y: 180), in: ctx)
    ctx.endPDFPage()
    ctx.closePDF()
    print("Apple generated RF-18 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// RF-21: PDFKit review annotations (Page 1: Sticky Note, FreeText, Highlight+Popup, Hidden; Page 2: plain Highlight)
// Sets userName = "Synthetic Corpus" on EVERY annotation & popup (L1 fix).
// ---------------------------------------------------------------------------
do {
    let baseUrl = tmpDir.appendingPathComponent("RF-21-base.pdf")
    let box = CGRect(x: 0, y: 0, width: 540, height: 600)
    let ctx = makePdfContext(url: baseUrl, mediaBox: box, title: "Annotated Review Document", creator: "Apple PDFKit")
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 16, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 12, nil)

    ctx.beginPDFPage(nil)
    drawTextLine("Page 1 — Annotated Inspection Notes", font: hFont, at: CGPoint(x: 48, y: 540), in: ctx)
    drawTextLine("Timber bolts along the west slipway passed annual pull testing.", font: bFont, at: CGPoint(x: 48, y: 495), in: ctx)
    drawTextLine("East gate schedules remain unchanged until November.", font: bFont, at: CGPoint(x: 48, y: 460), in: ctx)
    ctx.endPDFPage()

    ctx.beginPDFPage(nil)
    drawTextLine("Page 2 — Plain Highlight Only", font: hFont, at: CGPoint(x: 48, y: 540), in: ctx)
    drawTextLine("Highlight without comment text leaves this page completely read.", font: bFont, at: CGPoint(x: 48, y: 495), in: ctx)
    ctx.endPDFPage()
    ctx.closePDF()

    guard let doc = PDFDocument(url: baseUrl),
          let p1 = doc.page(at: 0),
          let p2 = doc.page(at: 1) else { fatalError("Failed to open RF-21 base") }

    let note = PDFAnnotation(bounds: CGRect(x: 430, y: 490, width: 24, height: 24), forType: .text, withProperties: nil)
    note.contents = "Verify timber bolt count before winter."
    note.color = NSColor(deviceRed: 1.0, green: 0.92, blue: 0.4, alpha: 1.0)
    sanitizeMarkupAnnotation(note)
    p1.addAnnotation(note)

    let free = PDFAnnotation(bounds: CGRect(x: 48, y: 380, width: 300, height: 34), forType: .freeText, withProperties: nil)
    free.contents = "Addendum: Wharf 4 gate closes at 18:00."
    free.font = oflFont("STIXTwoText", size: 11)
    free.fontColor = blackNS
    free.color = NSColor(deviceRed: 1.0, green: 0.98, blue: 0.85, alpha: 1.0)
    sanitizeMarkupAnnotation(free)
    p1.addAnnotation(free)

    let hl1 = PDFAnnotation(bounds: CGRect(x: 48, y: 490, width: 260, height: 18), forType: .highlight, withProperties: nil)
    hl1.color = NSColor(deviceRed: 1.0, green: 0.95, blue: 0.3, alpha: 1.0)
    hl1.contents = "Confirmed by harbour log"
    let popup = PDFAnnotation(bounds: CGRect(x: 320, y: 410, width: 160, height: 60), forType: .popup, withProperties: nil)
    popup.isOpen = false
    popup.userName = "Synthetic Corpus"
    hl1.popup = popup
    sanitizeMarkupAnnotation(hl1)
    p1.addAnnotation(hl1)
    p1.addAnnotation(popup)

    let hidden = PDFAnnotation(bounds: CGRect(x: 48, y: 300, width: 200, height: 24), forType: .text, withProperties: nil)
    hidden.contents = "Hidden internal scratch note"
    hidden.shouldDisplay = false
    hidden.setValue(2, forAnnotationKey: PDFAnnotationKey(rawValue: "/F"))
    sanitizeMarkupAnnotation(hidden)
    p1.addAnnotation(hidden)

    let hl2 = PDFAnnotation(bounds: CGRect(x: 48, y: 490, width: 300, height: 18), forType: .highlight, withProperties: nil)
    hl2.color = NSColor(deviceRed: 1.0, green: 0.95, blue: 0.3, alpha: 1.0)
    sanitizeMarkupAnnotation(hl2)
    p2.addAnnotation(hl2)

    doc.documentAttributes = [
        PDFDocumentAttribute.titleAttribute: "Annotated Review Document",
        PDFDocumentAttribute.authorAttribute: "Synthetic Corpus",
        PDFDocumentAttribute.creatorAttribute: "Apple PDFKit",
    ]
    let outUrl = outDir.appendingPathComponent("RF-21.pdf")
    guard doc.write(to: outUrl) else { fatalError("Failed to write RF-21") }
    print("Apple generated RF-21 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// RF-22: PDFKit drawn "Approved" rubber stamp (appearance with vector paths only, no text ops - W11)
// ---------------------------------------------------------------------------
class DrawnStampAnnotation: PDFAnnotation {
    override func draw(with box: PDFDisplayBox, in context: CGContext) {
        context.saveGState()
        let r = bounds.insetBy(dx: 3, dy: 3)
        context.setStrokeColorSpace(deviceRGB)
        context.setStrokeColor([0.75, 0.12, 0.12, 1.0])
        context.setLineWidth(2.5)
        context.stroke(r)
        context.beginPath()
        context.move(to: CGPoint(x: r.minX + 12, y: r.midY))
        context.addLine(to: CGPoint(x: r.minX + 22, y: r.minY + 10))
        context.addLine(to: CGPoint(x: r.minX + 38, y: r.maxY - 10))
        context.strokePath()
        // Vector letter-outline strokes for "OK"
        context.strokeEllipse(in: CGRect(x: r.minX + 52, y: r.minY + 10, width: 18, height: 20))
        context.beginPath()
        context.move(to: CGPoint(x: r.minX + 80, y: r.minY + 10))
        context.addLine(to: CGPoint(x: r.minX + 80, y: r.maxY - 10))
        context.move(to: CGPoint(x: r.minX + 94, y: r.maxY - 10))
        context.addLine(to: CGPoint(x: r.minX + 80, y: r.midY))
        context.addLine(to: CGPoint(x: r.minX + 96, y: r.minY + 10))
        context.strokePath()
        context.restoreGState()
    }
}

do {
    let baseUrl = tmpDir.appendingPathComponent("RF-22-base.pdf")
    let box = CGRect(x: 0, y: 0, width: 500, height: 420)
    let ctx = makePdfContext(url: baseUrl, mediaBox: box, title: "Drawn Stamp Document", creator: "Apple PDFKit")
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 16, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 12, nil)
    ctx.beginPDFPage(nil)
    drawTextLine("Slipway Tariff Authorization", font: hFont, at: CGPoint(x: 48, y: 360), in: ctx)
    drawTextLine("Slipway tariff schedule approved for autumn.", font: bFont, at: CGPoint(x: 48, y: 320), in: ctx)
    drawTextLine("Harbour committee verification complete.", font: bFont, at: CGPoint(x: 48, y: 290), in: ctx)
    ctx.endPDFPage()
    ctx.closePDF()

    guard let doc = PDFDocument(url: baseUrl), let page = doc.page(at: 0) else { fatalError("Failed RF-22 base") }
    let stamp = DrawnStampAnnotation(bounds: CGRect(x: 320, y: 240, width: 120, height: 46), forType: .stamp, withProperties: nil)
    stamp.stampName = "Approved"
    sanitizeMarkupAnnotation(stamp)
    page.addAnnotation(stamp)
    doc.documentAttributes = [
        PDFDocumentAttribute.titleAttribute: "Drawn Stamp Document",
        PDFDocumentAttribute.authorAttribute: "Synthetic Corpus",
        PDFDocumentAttribute.creatorAttribute: "Apple PDFKit",
    ]
    let outUrl = outDir.appendingPathComponent("RF-22.pdf")
    guard doc.write(to: outUrl) else { fatalError("Failed to write RF-22") }
    print("Apple generated RF-22 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// RF-23: 4 pages rotated 0, 90, 180, 270 with off-centre CropBox and clipped/cropped-out lines
// ---------------------------------------------------------------------------
do {
    let baseUrl = tmpDir.appendingPathComponent("RF-23-base.pdf")
    let mediaBox = CGRect(x: 0, y: 0, width: 612, height: 792)
    let cropBox = CGRect(x: 60, y: 80, width: 400, height: 540)
    let ctx = makePdfContext(url: baseUrl, mediaBox: mediaBox, title: "Rotated and Cropped Pages", creator: "Apple PDFKit")
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 14, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 12, nil)

    for rot in [0, 90, 180, 270] {
        ctx.beginPDFPage(nil)
        drawTextLine("Rotation \(rot) degrees — Cropped Page", font: hFont, at: CGPoint(x: 90, y: 560), in: ctx)
        drawTextLine("Anchor line visible inside crop frame.", font: bFont, at: CGPoint(x: 90, y: 480), in: ctx)
        // Partially clipped by right crop boundary (cropBox.maxX = 460) -> highlight() visibility: 'partial'
        drawTextLine("Edge line straddling the right crop border cleanly.", font: bFont, at: CGPoint(x: 330, y: 400), in: ctx)
        // Completely outside bottom crop boundary (cropBox.minY = 80) -> PDF.js drops glyphs whose origin lies outside CropBox
        drawTextLine("Hidden margin line outside crop box.", font: bFont, at: CGPoint(x: 90, y: 30), in: ctx)
        ctx.endPDFPage()
    }
    ctx.closePDF()

    guard let doc = PDFDocument(url: baseUrl) else { fatalError("Failed RF-23 base") }
    let rotations = [0, 90, 180, 270]
    for i in 0..<4 {
        if let p = doc.page(at: i) {
            p.rotation = rotations[i]
            p.setBounds(cropBox, for: .cropBox)
        }
    }
    doc.documentAttributes = [
        PDFDocumentAttribute.titleAttribute: "Rotated and Cropped Pages",
        PDFDocumentAttribute.authorAttribute: "Synthetic Corpus",
        PDFDocumentAttribute.creatorAttribute: "Apple PDFKit",
    ]
    let outUrl = outDir.appendingPathComponent("RF-23.pdf")
    guard doc.write(to: outUrl) else { fatalError("Failed to write RF-23") }
    print("Apple generated RF-23 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// RF-24: Password-protected PDF (user password: "reader")
// Writes unencrypted RF-24-pre-encrypt.pdf into tmpDir so build-all.mjs audits pre-encryption bytes too!
// ---------------------------------------------------------------------------
do {
    let baseUrl = tmpDir.appendingPathComponent("RF-24-pre-encrypt.pdf")
    let box = CGRect(x: 0, y: 0, width: 468, height: 360)
    let ctx = makePdfContext(url: baseUrl, mediaBox: box, title: "Protected Harbour Dispatch", creator: "Apple PDFKit")
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 15, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 12, nil)
    ctx.beginPDFPage(nil)
    drawTextLine("Protected Harbour Dispatch", font: hFont, at: CGPoint(x: 48, y: 300), in: ctx)
    drawTextLine("Authorized lighthouse keeper schedule for December.", font: bFont, at: CGPoint(x: 48, y: 260), in: ctx)
    ctx.endPDFPage()
    ctx.closePDF()

    guard let doc = PDFDocument(url: baseUrl) else { fatalError("Failed RF-24 base") }
    doc.documentAttributes = [
        PDFDocumentAttribute.titleAttribute: "Protected Harbour Dispatch",
        PDFDocumentAttribute.authorAttribute: "Synthetic Corpus",
        PDFDocumentAttribute.creatorAttribute: "Apple PDFKit",
    ]
    let outUrl = outDir.appendingPathComponent("RF-24.pdf")
    let ok = doc.write(to: outUrl, withOptions: [
        PDFDocumentWriteOption.userPasswordOption: "reader",
        PDFDocumentWriteOption.ownerPasswordOption: "harbour-owner",
    ])
    guard ok else { fatalError("Failed to write encrypted RF-24") }
    print("Apple generated RF-24 -> \(outUrl.path)")
}

// ---------------------------------------------------------------------------
// Generate synthetic 150-dpi DeviceGray TIFF for RF-27 (converted by /usr/bin/sips -s format pdf)
// ---------------------------------------------------------------------------
do {
    let wPt: CGFloat = 468, hPt: CGFloat = 340
    let scale: CGFloat = 150.0 / 72.0
    let hFont = CTFontCreateWithName("STIXTwoText" as CFString, 16, nil)
    let bFont = CTFontCreateWithName("STIXTwoText" as CFString, 12, nil)
    let rawImg = renderDeviceGrayImage(widthPx: Int(wPt * scale), heightPx: Int(hPt * scale)) { bctx, _ in
        bctx.scaleBy(x: scale, y: scale)
        drawTextLine("Warehouse Timber Receipt #408", font: hFont, at: CGPoint(x: 40, y: 275), in: bctx)
        drawTextLine("Delivered: 36 oak planks to North Slipway.", font: bFont, at: CGPoint(x: 40, y: 235), in: bctx)
        drawTextLine("Invoice total: 4,500. Received without damage.", font: bFont, at: CGPoint(x: 40, y: 205), in: bctx)
    }
    let tiffUrl = tmpDir.appendingPathComponent("rf27-scan.tiff")
    guard let dest = CGImageDestinationCreateWithURL(tiffUrl as CFURL, UTType.tiff.identifier as CFString, 1, nil) else {
        fatalError("Failed to create TIFF destination for RF-27")
    }
    let tiffProps: [CFString: Any] = [
        kCGImagePropertyTIFFDictionary: [
            kCGImagePropertyTIFFCompression: 5, // LZW
        ],
    ]
    CGImageDestinationAddImage(dest, rawImg, tiffProps as CFDictionary)
    guard CGImageDestinationFinalize(dest) else {
        fatalError("Failed to finalize TIFF for RF-27")
    }
    print("Apple generated RF-27 source TIFF -> \(tiffUrl.path)")
}
