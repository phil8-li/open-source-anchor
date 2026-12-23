# Contributor contract

Read docs/HANDOFF.md, docs/REQUIREMENTS.md and docs/ARCHITECTURE.md first. Inspect git status, index.js, index.d.ts and index.test.js. Reproduce the example before changing a public interface. SA-01..07 are the compatibility baseline. SA-08..14 are on stacked review branches. Consult docs/ROADMAP.md before choosing the next ticket.

Work from this repository alone. Use only synthetic, redistributable inputs. Never require sibling source, private credentials, external services or production logs. No automatic publishing, user permissions, data collection, analytics or model calls. Keep runtime dependencies optional unless an explicit design review documents the tradeoff.

For each change reproduce a failing case first. Preserve old tests. Update code, declarations, installed consumer example, failure tests and docs together. Follow docs/TESTING.md. Report exact commands, results, remaining limitations and next ticket. Do not mark untested requirements complete. Preserve MIT and attribution. Use a review branch. Do not merge or publish a release on your own.

A confirmed occurrence is not a uniqueness claim. Never flatten an extraction for PDF review; persist coverage, scope and revision, and revalidate before use. Keep demo assets and notices local. Test offline installs with neither peer present, then check PDF.js and the optional React binding separately. The package stays private. Do not edit tags or publish.
