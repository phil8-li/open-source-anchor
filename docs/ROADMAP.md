# Delivery sequence

Reference baseline: SA-01 through SA-04. See [requirements](REQUIREMENTS.md) for acceptance details.

1. **SA-05 | Selector interop** (open). Add an optional W3C Web Annotation selector adapter using page-specific resources. Keep core offsets unchanged.

2. **SA-06 | PDF geometry adapter** (open). Add a separate, optional PDF.js adapter for physical pages, rotation, crop boxes and extraction maps.

3. **SA-07 | Reviewable relocation** (open). Return bounded context candidates with deterministic offsets and a separate explicit confirmation operation.

Keep milestones independently reviewable. A release requires a clean packed consumer, test matrix, upstream license review and human approval. A later milestone must not silently change the previous contract.
