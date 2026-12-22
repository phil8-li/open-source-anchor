# Open Source Anchor

Resolve page-local text references against a versioned source without silently retargeting them.

Researchers reference an exact passage across revised reports. Technical writers need links to quotations that survive inserted pages without silently adopting a changed sentence.

## Run locally

Node.js 22.12+ or 24. No accounts, paid APIs, model or runtime dependencies. This is a reference implementation with open work. The private npm flag prevents accidental registry publication.

~~~sh
npm test
node example.mjs
npm pack
~~~

Install the resulting tarball in a separate ESM project with npm install /absolute/path/to/open-source-anchor-0.1.0.tgz. Import using the package name. No npm registry availability is implied.

~~~js
import {anchor,resolve} from 'open-source-anchor'
const doc={scope:'demo',id:'report',version:'1',pages:['A 🌍 result']}
const ref=anchor(doc,{page:1,start:2,end:3})
console.log(resolve(ref,{...doc,version:'2',pages:['cover',...doc.pages]}))
~~~

anchor(source, range) validates and captures a quote. resolve(anchor, source) checks scope and source ID before resolving. A same-version check compares the exact range. Another version searches for overlapping exact occurrences and returns candidate, ambiguous or missing. No mutation. Provider version labels must identify immutable snapshots.

Each page is a separate string. Physical pages start at 1. Offsets count Unicode code points, zero based, end exclusive. No normalization, OCR, grapheme conversion or cross-page match. Verification covers only that local text range. Search cost depends on the native substring implementation. Quotes may be sensitive. Never log them by default.



## Start contributing

Read [AGENTS.md](AGENTS.md), [handoff](docs/HANDOFF.md), [requirements](docs/REQUIREMENTS.md), [architecture](docs/ARCHITECTURE.md), [testing](docs/TESTING.md) and [roadmap](docs/ROADMAP.md). See the [API](index.d.ts). [MIT](LICENSE).
