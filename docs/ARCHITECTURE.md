# Architecture

## Contract

[Declarations](../index.d.ts) describe input and output fields. The pure entry point is [index.js](../index.js). Start with [the runnable consumer](../example.mjs).

anchor(source, range) validates and captures a quote. resolve(anchor, source) checks scope and source ID before resolving. A same-version check compares the exact range. Another version searches for overlapping exact occurrences and returns candidate, ambiguous or missing. No mutation. Provider version labels must identify immutable snapshots.

Each page is a separate string. Physical pages start at 1. Offsets count Unicode code points, zero based, end exclusive. No normalization, OCR, grapheme conversion or cross-page match. Verification covers only that local text range. Search cost depends on the native substring implementation. Quotes may be sensitive. Never log them by default.

## Reuse assessment

PDF.js renders PDF pages (https://github.com/mozilla/pdf.js). The Hypothesis DOM quote library targets DOM ranges (https://github.com/hypothesis/dom-anchor-text-quote). Reuse those in optional host adapters. This core accepts already extracted page strings and returns revision-aware outcomes. No fuzzy matching.

## Trust boundary

Accept plain JSON from a caller that has authorized the input and chosen its revision. Never resolve network locations or assume an ID is proof of access. Scope equality is an integrity check only. The host owns permissions, persistence, evidence collection, human decisions and redaction. Keep source text and identifiers out of errors. Fail the whole call on invalid input. New adapters must live behind optional entry points and pass the core tests without their dependencies.
