# Full-document recovery regression

The real Chromium smoke now accepts the first existing-chat fixture submission,
queues one independent loopback receipt, and reloads the whole document before
the original content script can observe a user message. A one-time synthetic
sessionStorage handoff reconstructs the accepted user turn in the replacement
document. It is not extension storage or a claim about ChatGPT's implementation.

The test requires a real navigation timing reload, exactly one matching visible
user turn, destination-based verification (submitMethod observed), consumption
of the fixture handoff, and the existing independent server receipt totals. The
fleet case still uses a same-document SPA route and checks the live effort picker.

Run the existing browser-smoke workflow or install its pinned Playwright and
Chromium and run xvfb-run -a node tests/browser-smoke.mjs. No production code,
permissions, authenticated account, browser binary, or runtime dependency is
changed.

Motivation: Chrome DevTools MCP 1.16.0 (2026-12-09) distinguishes new documents
using dedicated navigation events. Playwright's extension documentation also
describes lifecycle interruptions. The fixture is independently authored; no
upstream source code is copied.
