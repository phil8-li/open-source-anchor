# Verification

Run these commands in a disposable clean clone with Node.js 22.12+ and 24. No installation is needed to test the core.

~~~sh
npm test
node example.mjs
npm pack --dry-run
npm pack
~~~

Install the tarball in an empty ESM project. Copy the package-name import example from README.md to smoke.mjs. Run node smoke.mjs from there. Confirm that it runs without the source checkout. Verify declarations with a strict NodeNext TypeScript consumer. Inspect packed files for unintended data, absolute paths and private imports.

## Acceptance case

A cover sheet moves a quotation from page one to page two. The new revision is a candidate. A second copy makes it ambiguous. A changed passage at the old coordinates in the same revision is a conflict.

## Negative test requirements

- Reject invalid boundaries, blank quotes, malformed Unicode and out-of-bounds ranges. Verify astral text without UTF-16 offset drift.
- Reject scope or document substitution. For the same revision, compare the stored position and exact text. Never relocate silently.
- One match in a new version is a suggestion with new coordinates. Two overlapping matches or matches on different pages are ambiguous. Zero matches are missing.
- Keep source extraction and user confirmation outside the resolver. The resolver result must not copy the original document.

## Before a release

Replay previous examples. Compare expected JSON outputs and errors, including unknown states. Test frozen input and repeated calls. Report operating system, Node version and test count. Mark untested environments explicitly. Run at least one independent oracle or property test for each new algorithm. Include one minimized regression for every bug found.
