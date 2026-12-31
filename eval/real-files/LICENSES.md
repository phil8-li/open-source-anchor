# Real-Files Corpus Licenses & Third-Party Notices

All 30 PDF files in `eval/real-files/files/` (`RF-01.pdf` through `RF-30.pdf`) are **30 PDFs made with real PDF engines**, using **100% synthetic invented prose** (zero personal names, real organizations, private emails, local filesystem paths, or third-party ICC color profiles). Every file is redistributable under MIT (text, synthetic scans, generator scripts) and SIL OFL-1.1 (embedded font subsets).

## 1. Synthetic Document Text, Raster Scans & Generator Scripts

- **License:** MIT License (see repository root [`LICENSE`](../../LICENSE))
- **Copyright:** Copyright (c) 2026 phil8-li
- **Scope:** All prose, tabular figures, synthetic raster scan images, form field labels, annotation contents, and generator scripts in `eval/real-files/generators/`.

## 2. Embedded Font Subsets (All SIL OFL-1.1)

Every embedded font subset inside `RF-01.pdf` through `RF-30.pdf` is verified against a strict allowlist during generation (`build-all.mjs`) and in `test/corpus.test.js` so zero proprietary operating-system fonts are embedded.

### STIX Two Text
- **Used in:** `RF-01`..`RF-08`, `RF-10`..`RF-16`, `RF-18`..`RF-24`, `RF-26`, `RF-28`..`RF-30`
- **Copyright:** Copyright 2001-2021 The STIX Fonts Project Authors (https://github.com/stipub/stixfonts)
- **License:** SIL Open Font License, Version 1.1 (`https://scripts.sil.org/OFL`)

### Roboto (Static TTF)
- **Used in:** `RF-09`, `RF-25`
- **Copyright:** Copyright 2011 The Roboto Project Authors (https://github.com/googlefonts/roboto-classic)
- **License:** SIL Open Font License, Version 1.1 (`https://openfontlicense.org`)

### BIZ UDGothic (Static Monospace TTF)
- **Used in:** `RF-26`
- **Copyright:** Copyright 2022 The BIZ UDGothic Project Authors (https://github.com/googlefonts/morisawa-biz-ud-gothic)
- **License:** SIL Open Font License, Version 1.1 (`https://scripts.sil.org/OFL`)

### Noto Sans Kannada
- **Used in:** `RF-15`, `RF-18`, `RF-19`
- **Copyright:** Copyright 2018 Google Inc. All Rights Reserved.
- **License:** SIL Open Font License, Version 1.1 (`https://scripts.sil.org/OFL`)

### Noto Nastaliq Urdu
- **Used in:** `RF-16`, `RF-19`
- **Copyright:** Copyright 2014-2017 Google Inc. All Rights Reserved.
- **License:** SIL Open Font License, Version 1.1 (`https://scripts.sil.org/OFL`)

### OSA Fixture SC (subset of Noto Sans SC Regular)
- **Used in:** `RF-17`, `RF-18`
- **Copyright:** Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source' (renamed `OSA Fixture SC` per OFL 1.1 Condition 3; full license verbatim in [`fixtures/OFL.txt`](../../fixtures/OFL.txt))
- **License:** SIL Open Font License, Version 1.1 (`https://scripts.sil.org/OFL`)

### Standard PDF-14 Non-Embedded Reference
- **Used in:** `RF-30` (hidden OCG text stream references `/BaseFont /Helvetica` by standard PDF-14 name only; no font program embedded).

## 3. Color Spaces & Privacy Hygiene

- All Apple Quartz, CoreGraphics, PDFKit, and `sips` outputs use device color spaces (`/DeviceGray` and `/DeviceRGB`); zero Apple or Hewlett-Packard ICC color profiles are embedded in any file (verified before encryption on `RF-24` and across all raw and inflated streams on all 30 files).
- All annotation authors (`/T`) on markup annotations are explicitly set to `"Synthetic Corpus"`.
- All PDF creation and modification timestamps are generated in UTC (`Z` / `+00'00'`).

## 4. PDF Engines Used (Not Bundled)

These 30 PDFs were made locally with genuine PDF-producing engines installed on the build host (none are bundled in this repository):
- Google Chrome Headless 160 (`Skia/PDF m160`)
- `rsvg-convert` 2.62.3 (`Pango 1.58.2` + `HarfBuzz 15.2.0` + `cairo 1.18.6`)
- Apple `AppKit` RTF (`NSTextTable`) + `NSLayoutManager` + `Quartz PDFContext`
- Apple `CoreGraphics` / `CoreText` / `PDFKit`
- Apple `sips` (`ImageIO` / `Quartz PDFContext`)

## 5. Offline Provenance Note

All 30 corpus files were made locally offline without network downloads. No file is mislabeled as Microsoft Word, Microsoft Excel, LibreOffice, pdfTeX, or Adobe Acrobat.
