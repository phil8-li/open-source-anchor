# About Open Source Anchor

Researchers and technical writers need to know whether a citation still points to the intended passage.
This library distinguishes an exact local match from a claim about the entire extracted document. It is an
MIT-licensed ESM reference implementation, not a document store, OCR service or automatic citation repairer.

The [example](../example.mjs) runs without a browser. The [review desk](../demo/index.html) uses only invented
field notes; the [reference integration](INTEGRATION.md) uses invented records; [bilingual scan data](../fixtures/scan.js) retains ambiguous characters rather than guessing them.
No uploaded files, telemetry or server-side rendering are required. Keep sensitive quotes out of logs.

See the [entry points](../README.md#entry-points), [design](ARCHITECTURE.md), [limitations](ROADMAP.md),
[license](../LICENSE) and [third-party notices](../THIRD_PARTY_NOTICES.md).
