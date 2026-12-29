import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import entity from './entity.json' with { type: 'json' }

export const siteFiles = [
  'index.html',
  'styles.css',
  'favicon.ico',
  'favicon.svg',
  'og.png',
  'og.svg',
  'index.md',
  'llms.txt',
  'llms-full.txt',
  'robots.txt',
  'sitemap.xml',
  'compare/index.html',
  'compare/index.md',
]

export const rootFiles = [
  'LICENSE',
  'demo/index.html',
  ...JSON.parse(execFileSync(process.execPath, [
    '--experimental-vm-modules', '--no-warnings', join(import.meta.dirname, 'module-graph.mjs'),
    'demo/app.js', 'w3c.js',
  ], {encoding: 'utf8'})),
  'demo/style.css',
  'demo/assets/palette.css',
  'demo/assets/tokens.css',
  'demo/assets/icons.svg',
  'demo/assets/NOTICES.txt',
]

export const files = [...siteFiles, ...rootFiles]

export function source(file) {
  return join(import.meta.dirname, rootFiles.includes(file) ? '..' : '.', file)
}

const escapeAttr = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export const demoMeta = {
  title: 'PDF review playground · Open Source Anchor',
  description:
    'Review exact quotation matches across revisions of a synthetic PDF, then see how OCR changes the evidence. Runs locally.',
  breadcrumb: 'PDF Review Playground',
  imageAlt:
    'Proof sheet comparing a highlighted Page 1 quote with partial coverage against Page 2 OCR revalidation returning reopenReview and duplicateQuoteRevealed in Open Source Anchor',
}

// Rewrites root-relative /demo/ paths AND injects SEO/AEO metadata + real favicons ONLY inside
// the staged copy so source demo/serve.mjs and test/package.test.js stay 100% untouched.
export function stageDemoHtml(html) {
  const canonical = `${entity.url}demo/`
  const image = `${entity.url}og.png`
  const rewritten = html.replaceAll('"/demo/', '"./')
  const titleMatch = rewritten.match(/<title>(.*?)<\/title>/s)
  const pageTitle = titleMatch ? titleMatch[1].trim() : demoMeta.title
  const descMatch = rewritten.match(/<meta\s+name="description"\s+content="([^"]+)"\s*\/?>/i)
  const description = descMatch ? descMatch[1] : demoMeta.description

  const jsonLd = JSON.stringify(
    {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': `${canonical}#page`,
          url: canonical,
          name: pageTitle,
          description,
          about: { '@id': `${entity.url}#source` },
          isPartOf: { '@id': `${entity.url}#site` },
          breadcrumb: { '@id': `${canonical}#breadcrumbs` },
          inLanguage: 'en',
          dateModified: entity.updatedDate,
        },
        {
          '@type': 'BreadcrumbList',
          '@id': `${canonical}#breadcrumbs`,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: entity.name, item: entity.url },
            { '@type': 'ListItem', position: 2, name: demoMeta.breadcrumb, item: canonical },
          ],
        },
      ],
    },
    null,
    2,
  ).replaceAll('<', '\\u003c')

  const headTags = [
    ...(descMatch ? [] : [`  <meta name="description" content="${escapeAttr(description)}">`]),
    `  <link rel="canonical" href="${canonical}">`,
    `  <meta property="og:type" content="website">`,
    `  <meta property="og:site_name" content="${escapeAttr(entity.name)}">`,
    `  <meta property="og:title" content="${escapeAttr(pageTitle)}">`,
    `  <meta property="og:description" content="${escapeAttr(description)}">`,
    `  <meta property="og:url" content="${canonical}">`,
    `  <meta property="og:image" content="${image}">`,
    `  <meta property="og:image:width" content="1200">`,
    `  <meta property="og:image:height" content="630">`,
    `  <meta property="og:image:alt" content="${escapeAttr(demoMeta.imageAlt)}">`,
    `  <meta name="twitter:card" content="summary_large_image">`,
    `  <meta name="twitter:title" content="${escapeAttr(pageTitle)}">`,
    `  <meta name="twitter:description" content="${escapeAttr(description)}">`,
    `  <meta name="twitter:image" content="${image}">`,
    `  <meta name="twitter:image:alt" content="${escapeAttr(demoMeta.imageAlt)}">`,
    `  <script type="application/ld+json">\n${jsonLd}\n  </script>`,
  ].join('\n')

  const withIcons = rewritten.replace(
    /<link\s+rel="icon"\s+href="data:,"\s*\/?>/i,
    '<link rel="icon" href="../favicon.ico" sizes="any">\n  <link rel="icon" type="image/svg+xml" href="../favicon.svg">',
  )
  return withIcons.replace('</head>', `${headTags}\n</head>`)
}

export function stageDemoExample(js) {
  return js.replaceAll("fetch('/demo/peer.json')", "fetch('./peer.json')")
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const target = resolve(process.argv[2] || '.site')
  mkdirSync(target, { recursive: true })
  if (readdirSync(target).length) throw new Error('Choose an empty destination for the Pages build')
  for (const file of files) {
    const dest = join(target, file)
    mkdirSync(dirname(dest), { recursive: true })
    if (file === 'demo/index.html') {
      writeFileSync(dest, stageDemoHtml(readFileSync(source(file), 'utf8')))
    } else if (file === 'demo/example.js') {
      writeFileSync(dest, stageDemoExample(readFileSync(source(file), 'utf8')))
    } else {
      copyFileSync(source(file), dest)
    }
  }
  writeFileSync(join(target, 'demo/peer.json'), '{"available":false}\n')
  writeFileSync(join(target, '.nojekyll'), '')
  console.log(`Staged ${files.length} files plus demo/peer.json and .nojekyll into ${target}`)
}
