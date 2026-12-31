# GitHub Front-Page Proposal — `phil8-li/open-source-anchor`

This proposal aligns the GitHub repository About panel with the current `0.5.0` codebase, real-engine PDF evaluation, and contributor privacy audit.

## 1. Proposed About Description (<= 120 characters)

> Verify exact text citations across revised PDFs without silent retargeting; W3C selectors, coverage, and OCR.

- **Exact character count:** `109` characters (strictly <= 120).

## 2. Proposed GitHub Topics (10 topics)

1. `pdf`
2. `pdfjs`
3. `citations`
4. `web-annotations`
5. `w3c-annotation`
6. `text-anchoring`
7. `ocr`
8. `typescript`
9. `javascript`
10. `esm`

## 3. Website / Homepage URL (with Pages Precondition)

- **Proposed URL:** `https://phil8-li.github.io/open-source-anchor/`
- **WARNING — Do NOT set `--homepage` until GitHub Pages is live!**
  `site/entity.json` currently records `"pagesStatus": "pending"`. Enable GitHub Pages (Source: GitHub Actions, `.github/workflows/pages.yml`) and verify `https://phil8-li.github.io/open-source-anchor/` returns HTTP 200 **before** setting the repository Homepage URL, otherwise the front-page link will 404. Once live, also update `site/entity.json` (`"pagesStatus": "live"`), remove the "pending GitHub Pages enablement" wording in `README.md`, `site/index.html`, and `site/aeo-gen.mjs`, and run `node site/aeo-gen.mjs`.

## 4. Ready-to-Run Maintainer Command (`gh repo edit`)

Inspect current live settings first:

```sh
gh repo view phil8-li/open-source-anchor --json description,homepageUrl,repositoryTopics,hasPages,url
```

Apply description and topics now (omit `--homepage` until Pages returns HTTP 200):

```sh
gh repo edit phil8-li/open-source-anchor \
  --description "Verify exact text citations across revised PDFs without silent retargeting; W3C selectors, coverage, and OCR." \
  --add-topic pdf \
  --add-topic pdfjs \
  --add-topic citations \
  --add-topic web-annotations \
  --add-topic w3c-annotation \
  --add-topic text-anchoring \
  --add-topic ocr \
  --add-topic typescript \
  --add-topic javascript \
  --add-topic esm
```

After GitHub Pages is enabled and returning HTTP 200:

```sh
gh repo edit phil8-li/open-source-anchor \
  --homepage "https://phil8-li.github.io/open-source-anchor/"
```

## 5. Privacy & Repository Hygiene Summary

1. **Working tree & packed npm tarball:** **Clean.** Zero private email addresses, local filesystem paths, secrets, or proprietary color profiles exist in any tracked file, binary image (`site/og.png`, `site/favicon.ico`), font fixture (`fixtures/cjk-font.js`), or any of the 30 real-engine corpus PDFs (`eval/real-files/files/RF-01.pdf`..`RF-30.pdf`). Enforced dynamically across all packed files in `test/corpus.test.js`.
2. **Future GitHub web merges:** Enable **Keep my email addresses private** in GitHub account email settings so future GitHub web PR merge commits automatically author with the account's GitHub noreply address. Historical commits are never rewritten.
3. **Public attribution & third-party notices:** Public site metadata in `site/entity.json` and vendored MIT copyright notices in `demo/assets/NOTICES.txt` remain intact and pass `site/check.mjs`, `site/aeo-audit.mjs`, and `test/package.test.js`.
