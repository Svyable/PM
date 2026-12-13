# MV3 cold-restart safety lab

This extends the real Chromium smoke test with two distinct recovery cases:
worker suspension and a full, graceful browser-process restart. Both use a
disposable unpacked extension and a synthetic HTTP fixture on an ephemeral
127.0.0.1 port. No live website, account, production extension permission or
new dependency is involved.

The fixture sends a bodyless POST to a fixed local receipt endpoint whenever
its synthetic form accepts a submission. The Node server keeps only a count
in memory; it outlives both browser processes. A DOM-only count could reset
when the browser restarts and conceal a duplicate submission. No prompt,
headers, credentials or request body are recorded by the receipt counter.

The test first expects three verified submissions, then exactly one more
during the existing worker-suspension case. It starts a fresh synthetic run
after explicitly stopping the paused run, waits for both a server receipt
and the persisted in-flight verification stage, closes Chromium, and opens
the same temporary profile. The same job must recover, the unconfirmed
attempt must become an uncertain failure requiring attention, and the
receipt count must remain unchanged through another 35-second observation.
A shutdown-triggered tab-closure result and a watchdog-triggered uncertain
result are both permitted; neither may be counted as a success.

## Replay

```sh
node --test tests/browser-receipts.test.mjs
npm install --no-save --no-package-lock playwright@1.65.2
npx playwright install --with-deps chromium
xvfb-run -a node tests/browser-smoke.mjs
```

The existing Chromium workflow runs the receipt unit test and full smoke.
This checks a bounded graceful restart scenario, not abrupt OS failure,
a power cut, an arbitrary number of restarts, or exactly-once delivery on
the production ChatGPT website. The beacon is synthetic test instrumentation,
not a production acknowledgement mechanism. A missing initial receipt
fails the test rather than being treated as successful isolation.

Upstream reference: [Playwright Chromium extension testing](https://playwright.dev/docs/chrome-extensions),
which documents persistent contexts and worker idle suspension as distinct
browser lifecycle behavior.
