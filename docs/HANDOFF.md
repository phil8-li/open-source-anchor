# Open Source Anchor — engineering handoff

**State:** reference core and synthetic tests included. No production readiness claim. Read [requirements](REQUIREMENTS.md), [architecture](ARCHITECTURE.md), [testing](TESTING.md) and [roadmap](ROADMAP.md).

**Reproduce first:** run npm test and node example.mjs. Inspect [index.js](../index.js), [types](../index.d.ts) and [tests](../index.test.js). Compare with this scenario:

A cover sheet moves a quotation from page one to page two. The new revision is a candidate. A second copy makes it ambiguous. A changed passage at the old coordinates in the same revision is a conflict.

**First assignment: SA-05 — Selector interop**

Add an optional W3C Web Annotation selector adapter using page-specific resources. Keep core offsets unchanged.

Round-trip a quote containing an emoji and a combining mark. Reject unknown coordinate units, page mismatches and selectors spanning resources. Document mappings to TextQuoteSelector and TextPositionSelector.

Before coding, write down one ambiguous case and the expected behavior. Add a failing regression, implement the smallest compatible interface and test from a real packed consumer. Deliver a branch with the original and updated results, documented API, failure modes, migration notes and the next unresolved ticket. Do not require any outside context or claim that planned work is implemented.
