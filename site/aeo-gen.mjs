// Deterministic AEO & SEO generator for Open Source Anchor.
// Updates JSON-LD inside site/index.html and generates index.md, compare/, llms.txt, llms-full.txt, robots.txt, sitemap.xml.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import entity from './entity.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }

const { name, packageName, owner, url, codeRepository: repo, updatedDate, facts, comparison: compare, compatibility, limitations, install, maturity } = entity
const source = `${repo}/blob/main/`
const image = `${url}og.png`
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const file = (path) => new URL(path, import.meta.url)
const start = '<!-- AEO:JSONLD:START -->'
const end = '<!-- AEO:JSONLD:END -->'

function metadata(comparison = false) {
  const { title, description } = comparison ? compare : entity
  const canonical = comparison ? `${url}compare/` : url
  const ref = (id) => ({ '@id': `${url}#${id}` })
  const breadcrumbs = comparison
    ? [
        { '@type': 'ListItem', position: 1, name, item: url },
        { '@type': 'ListItem', position: 2, name: 'Compare & FAQ', item: canonical },
      ]
    : [{ '@type': 'ListItem', position: 1, name, item: url }]

  const graph = [
    { '@type': 'Person', ...ref('author'), ...owner },
    { '@type': 'WebSite', ...ref('site'), name, url, publisher: ref('author'), inLanguage: 'en' },
    {
      '@type': 'SoftwareApplication',
      ...ref('app'),
      name,
      url,
      description: entity.description,
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Linux, macOS, Web Browser',
      softwareVersion: pkg.version,
      author: ref('author'),
      license: `${source}LICENSE`,
      codeRepository: repo,
      image,
    },
    {
      '@type': 'SoftwareSourceCode',
      ...ref('source'),
      name,
      url,
      codeRepository: repo,
      description: entity.description,
      author: ref('author'),
      license: `${source}LICENSE`,
      programmingLanguage: ['JavaScript', 'TypeScript'],
      runtimePlatform: `Node.js ${facts.minNode}, ES Modules (Browser)`,
      version: pkg.version,
      image,
    },
    {
      '@type': 'WebPage',
      '@id': `${canonical}#page`,
      url: canonical,
      name: title,
      description,
      about: ref('source'),
      mainEntity: comparison ? { '@id': `${canonical}#faq` } : ref('app'),
      isPartOf: ref('site'),
      breadcrumb: { '@id': `${canonical}#breadcrumbs` },
      inLanguage: 'en',
      dateModified: updatedDate,
    },
    {
      '@type': 'BreadcrumbList',
      '@id': `${canonical}#breadcrumbs`,
      itemListElement: breadcrumbs,
    },
  ]

  if (comparison) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${canonical}#faq`,
      isPartOf: { '@id': `${canonical}#page` },
      mainEntity: compare.faq.map(([question, answer]) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    })
  }

  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2).replaceAll('<', '\\u003c')
  return `${start}\n  <script type="application/ld+json">\n${json}\n  </script>\n  ${end}`
}

function homeHTML() {
  const html = readFileSync(file('index.html'), 'utf8')
  const a = html.indexOf(start), b = html.indexOf(end)
  if (a < 0 || b < a || b > html.indexOf('</head>') || a !== html.lastIndexOf(start) || b !== html.lastIndexOf(end)) {
    throw new Error('Expected one ordered pair of AEO:JSONLD markers inside site/index.html <head>')
  }
  return html.slice(0, a) + metadata(false) + html.slice(b + end.length)
}

const summary = `${name} by ${owner.name} (${owner.alternateName}) is an open-source, MIT-licensed ESM citation library that resolves page-local text references across revised documents and PDFs in exact Unicode code points without silent fuzzy retargeting, with W3C Web Annotation selectors, glyph-accurate PDF highlights, partial-coverage checks, and OCR revalidation.`
const tableRow = (cells) => `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`
const docsList = `- [README and quick start](${repo}#readme)
- [About](${source}docs/ABOUT.md)
- [Integration guide (SA-15)](${source}docs/INTEGRATION.md)
- [Architecture and residual risks](${source}docs/ARCHITECTURE.md)
- [Benchmarks and ink measurements](${source}docs/BENCHMARKS.md)
- [Requirements](${source}docs/REQUIREMENTS.md)
- [Migration guide](${source}docs/MIGRATION.md)
- [Testing](${source}docs/TESTING.md)
- [Core API declarations](${source}index.d.ts)
- [W3C API declarations](${source}w3c.d.ts)
- [PDF API declarations](${source}pdf.d.ts)
- [Contributor contract (AGENTS.md)](${source}AGENTS.md)
- [Third-party notices](${source}THIRD_PARTY_NOTICES.md)
- [MIT License](${source}LICENSE)`

const overview = `# ${name}

> ${summary}

[Home](${url}) · [Interactive PDF Review Playground](${url}demo/) · [Comparison & FAQ](${url}compare/index.md) · [GitHub](${repo}) · [LLM index](${url}llms.txt)

## ${entity.headline}

${entity.audience}

**Status (${updatedDate}):** ${maturity}
**GitHub Pages URL status:** \`${url}\` is the planned canonical URL pending GitHub Pages enablement by the repository owner.

## Verified install (not published to npm)

\`${packageName}\` sets \`"private": true\` in \`package.json\` (enforced by \`test/package.test.js\`). Core anchoring and W3C selectors need zero peers; \`pdfjs-dist@${facts.pdfjsTestedVersion}\` and React 18/19 are optional peers.

\`\`\`sh
${install.clone.join('\n')}
\`\`\`

Install into another ESM project from a local tarball:

\`\`\`sh
${install.pack.join('\n')}
\`\`\`

## Minimal working example (zero peers)

\`\`\`js
import { anchor, resolve } from '${packageName}'

const doc = { scope: 'demo', id: 'report', version: '1', pages: ['A 🌍 result'] }
const ref = anchor(doc, { page: 1, start: 2, end: 3 })
console.log(resolve(ref, { ...doc, version: '2', pages: ['cover', ...doc.pages] }))
// { status: 'candidate', candidate: { page: 2, start: 2, end: 3 } }
\`\`\`

## Interactive demo modes

- **Local and staged playground (\`./demo/\`, pending GitHub Pages enablement):** Runs statically in **Offline SVG mode** with zero peers or uploads. Confirm page 1, request simulated OCR on page 2, and observe \`reopenReview\` (\`duplicateQuoteRevealed\`).
- **Full PDF.js reference (\`/demo/review/\`):** Runs locally via \`npm ci && npm run demo\` to exercise \`pdfjs-dist@${facts.pdfjsTestedVersion}\`, CJK character maps, vertical text, damaged PDFs, and AES-256 password-protected PDFs.

## Key facts & verified measurements

- **Tests:** ${facts.tests} passing Node tests (\`npm test\`, verified ${updatedDate})
- **Dependencies:** ${facts.dependencies} runtime dependencies; optional peers \`pdfjs-dist@^${facts.pdfjsTestedVersion}\` and \`react@^18.0.0 || ^19.0.0\`
- **Entry points:** ${facts.entryPoints} typed ESM exports (\`.\`, \`./w3c\`, \`./pdf\`, \`./ocr\`, \`./viewer\`, \`./react\`)
- **Glyph highlight accuracy:** ${facts.glyphInnerEdgeErrorPt} pt max inner-edge error vs. ${facts.uniformInnerEdgeErrorPt} pt uniform advance; 0 pt painted-ink overhang on embedded Latin, Chinese, rotated, table, and vertical fixtures across Chromium 138, Firefox 139, and WebKit 18.5 on Linux
- **Batch revalidation (0.5.0):** Median ${facts.revalidationMedianMsPerCheck} ms per text-layer check across 40 quotes in a 200-page document (macOS arm64, Node 24.22.3)

## Compatibility matrix (verified ${updatedDate})

${tableRow(['Surface', 'Status', 'Verification source'])}
${tableRow(['---', '---', '---'])}
${compatibility.map(tableRow).join('\n')}

## Honest limitations

${limitations.map((item) => `- ${item}`).join('\n')}

## Documentation & source

${docsList}
`

const comparisonMD = `# ${compare.title}

> ${summary}

[Canonical comparison](${url}compare/) · [Home](${url}) · [Overview in Markdown](${url}index.md) · [Interactive Playground](${url}demo/) · [GitHub](${repo})

## ${compare.headline}

${compare.intro}

${tableRow(compare.columns)}
${tableRow(compare.columns.map(() => '---'))}
${compare.rows.map(tableRow).join('\n')}

${compare.note}

${compare.fit.map(([heading, text]) => `## ${heading}\n\n${text}`).join('\n\n')}

## Frequently asked questions

${compare.faq.map(([question, answer]) => `### ${question}\n\n${answer}`).join('\n\n')}

[LLM index](${url}llms.txt) · [Complete single-file docs](${url}llms-full.txt) · [Architecture](${source}docs/ARCHITECTURE.md)
`

const llms = `# ${name}

> ${summary}

Version ${pkg.version} · ${facts.tests} passing tests · ${facts.dependencies} required dependencies (optional peers: pdfjs-dist, react) · MIT License · Author: ${owner.name} (${owner.url}). Not published to npm (\`"private": true\`).

Note on GitHub Pages: canonical URLs below target \`${url}\` (pending GitHub Pages enablement; all docs and the \`demo/\` playground also run locally from the repository checkout).

## Start here (planned Pages URLs — pending GitHub Pages enablement)

- [Overview in Markdown](${url}index.md) *(pending GitHub Pages enablement)*: problem solved, verified tarball install, minimal ESM example, measurements, compatibility, and limitations.
- [Comparison & FAQ in Markdown](${url}compare/index.md) *(pending GitHub Pages enablement)*: honest comparison vs. dom-anchor-text-quote, Recogito, and raw PDF.js plus ${compare.faq.length} Q&As.
- [Complete single-file docs](${url}llms-full.txt) *(pending GitHub Pages enablement)*: combined Markdown bundle of overview and comparison/FAQ.
- [Local and staged playground (pending GitHub Pages enablement)](${url}demo/): runs statically in Offline SVG mode with simulated OCR revalidation (local source in \`demo/\`).

## Verified install (from GitHub source / local tarball)

\`\`\`sh
${install.clone.slice(0, 4).join('\n')}
${install.pack.join('\n')}
\`\`\`

## Documentation & source

${docsList}
`

const llmsFull = `# ${name} — Complete Documentation

> Single-file Markdown bundle combining index.md and compare/index.md for AI answer engines and coding agents.

- **Planned canonical website (pending GitHub Pages enablement):** ${url}
- **LLM index:** ${url}llms.txt
- **Source repository (MIT):** ${repo}
- **Author:** ${owner.name} (${owner.url})
- **Package version:** ${pkg.version} (private: true, not on npm)
- **Last updated:** ${updatedDate}

---

${overview.trimEnd()}

---

${comparisonMD.trimEnd()}
`

function comparisonHTML() {
  const title = escape(compare.title), description = escape(compare.description)
  const alt = 'Proof sheet comparing a highlighted Page 1 quote with partial coverage against Page 2 OCR revalidation returning reopenReview and duplicateQuoteRevealed in Open Source Anchor'
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#f6faf9" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#0c1719" media="(prefers-color-scheme: dark)">
  <link rel="canonical" href="${url}compare/">
  <link rel="alternate" type="text/markdown" href="./index.md">
  <link rel="icon" href="../favicon.ico" sizes="any">
  <link rel="icon" type="image/svg+xml" href="../favicon.svg">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${escape(name)}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${url}compare/">
  <meta property="og:image" content="${image}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${alt}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${image}">
  <meta name="twitter:image:alt" content="${alt}">
  <script>try{var t=localStorage.getItem('osa-theme');if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;}catch{}</script>
  <link rel="stylesheet" href="../styles.css">
  ${metadata(true)}
</head>
<body>
<a class="skip" href="#main">Skip to main content</a>
<main class="wrap comparison" id="main" tabindex="-1">
  <nav class="crumb-nav" aria-label="Breadcrumb">
    <a href="../">&larr; ${escape(name)}</a>
    <a href="../demo/">PDF review playground</a>
    <a href="./index.md">Markdown</a>
    <a href="${repo}">GitHub</a>
  </nav>
  <header>
    <h1>${escape(compare.headline)}</h1>
    <p>${escape(compare.intro)}</p>
  </header>
  <div class="matrix">
    <table aria-label="Citation anchoring approaches compared">
      <thead><tr>${compare.columns.map((col) => `<th scope="col">${escape(col)}</th>`).join('')}</tr></thead>
      <tbody>
${compare.rows.map(([label, ...cells]) => `        <tr><th scope="row">${escape(label)}</th>${cells.map((cell, i) => `<td><span aria-hidden="true">${escape(compare.columns[i + 1])}</span>${escape(cell)}</td>`).join('')}</tr>`).join('\n')}
      </tbody>
    </table>
  </div>
  <p class="caveat">${escape(compare.note)}</p>
  <div class="choice">
${compare.fit.map(([heading, body]) => `    <section><h2>${escape(heading)}</h2><p>${escape(body)}</p></section>`).join('\n')}
  </div>
  <section id="faq" aria-labelledby="faq-heading">
    <h2 id="faq-heading">Frequently asked questions</h2>
${compare.faq.map(([question, answer]) => `    <article><h3>${escape(question)}</h3><p>${escape(answer)}</p></article>`).join('\n')}
  </section>
  <div class="cta-row">
    <a class="btn btn-primary" href="../demo/">Open PDF Review Playground</a>
    <a class="btn btn-secondary" href="../">Back to overview</a>
    <a class="btn btn-secondary" href="${source}docs/ARCHITECTURE.md">Read Architecture</a>
  </div>
</main>
<footer class="site-footer">
  <div class="wrap footer-inner">
    <p>${escape(name)} v${escape(pkg.version)} · MIT License · By <a href="${escape(owner.url)}">${escape(owner.name)}</a> · Updated ${updatedDate}</p>
    <nav class="footer-links" aria-label="References">
      <a href="../index.md">Overview Markdown</a>
      <a href="./index.md">Comparison Markdown</a>
      <a href="../llms.txt">llms.txt</a>
      <a href="../llms-full.txt">llms-full.txt</a>
      <a href="${source}LICENSE">MIT License</a>
    </nav>
  </div>
</footer>
</body>
</html>
`
}

const agents = [
  '*', 'Googlebot', 'Google-Extended', 'OAI-SearchBot', 'GPTBot', 'ChatGPT-User',
  'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User',
  'Applebot', 'Applebot-Extended', 'bingbot',
]
const robots = agents.map((agent) => `User-agent: ${agent}\nAllow: /\n\n`).join('') + `Sitemap: ${url}sitemap.xml\n`
const sitemapPages = ['', 'compare/', 'demo/', 'index.md', 'compare/index.md', 'llms.txt', 'llms-full.txt']
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapPages.map((path) => `  <url><loc>${escape(url + path)}</loc><lastmod>${updatedDate}</lastmod></url>`).join('\n')}
</urlset>
`

export function generatedPages() {
  return {
    'index.html': homeHTML(),
    'index.md': overview,
    'llms.txt': llms,
    'llms-full.txt': llmsFull,
    'compare/index.html': comparisonHTML(),
    'compare/index.md': comparisonMD,
    'robots.txt': robots,
    'sitemap.xml': sitemap,
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' } } })
  for (const [path, body] of Object.entries(generatedPages())) {
    const target = file(path)
    if (existsSync(target) && readFileSync(target, 'utf8') === body) continue
    if (values.check) {
      console.error(`Stale or missing site/${path}; run node site/aeo-gen.mjs`)
      process.exitCode = 1
    } else {
      mkdirSync(new URL('.', target), { recursive: true })
      writeFileSync(target, body)
      console.log(`Updated site/${path}`)
    }
  }
  if (values.check && !process.exitCode) console.log('Generated pages and JSON-LD are current.')
}
