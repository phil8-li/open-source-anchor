# Product requirements

## Users and acceptance story

Researchers reference an exact passage across revised reports. Technical writers need links to quotations that survive inserted pages without silently adopting a changed sentence.

A cover sheet moves a quotation from page one to page two. The new revision is a candidate. A second copy makes it ambiguous. A changed passage at the old coordinates in the same revision is a conflict.

## Reference behavior

- **SA-01** Reject invalid boundaries, blank quotes, malformed Unicode and out-of-bounds ranges. Verify astral text without UTF-16 offset drift.

- **SA-02** Reject scope or document substitution. For the same revision, compare the stored position and exact text. Never relocate silently.

- **SA-03** One match in a new version is a suggestion with new coordinates. Two overlapping matches or matches on different pages are ambiguous. Zero matches are missing.

- **SA-04** Keep source extraction and user confirmation outside the resolver. The resolver result must not copy the original document.

## Open deliverables

### SA-05 | Selector interop

Add an optional W3C Web Annotation selector adapter using page-specific resources. Keep core offsets unchanged.

Acceptance test — Round-trip a quote containing an emoji and a combining mark. Reject unknown coordinate units, page mismatches and selectors spanning resources. Document mappings to TextQuoteSelector and TextPositionSelector.

### SA-06 | PDF geometry adapter

Add a separate, optional PDF.js adapter for physical pages, rotation, crop boxes and extraction maps.

Acceptance test — Use a redistributable synthetic two-page PDF. At 0, 90, 180 and 270 degrees highlight the same occurrence. OCR-only pages return needsExtraction. Test renderer-free core installation.

### SA-07 | Reviewable relocation

Return bounded context candidates with deterministic offsets and a separate explicit confirmation operation.

Acceptance test — Never upgrade a candidate to verified on a score. Reject confirmation after a second revision. Do not include surrounding text unless requested.

## Non-functional requirements

- Deterministic output for the same ordered JSON inputs. Reject invalid boundaries before returning results. Never change caller data.
- Core code must work offline in an unrelated Node project. No shell, server or framework should be needed to consume the API.
- Distinguish incomplete evidence from a verified success. No output authorizes a real-world action.
- Keep documented public contracts compatible. Specify migration behavior and old fixtures before introducing incompatible schema changes.
- Publish benchmark input sizes, runtime, environment, memory observations and limitations before making performance claims.
