# AI Behavior Contracts

This suite protects the model-backed `AiService` behavior used during refactoring. It exercises the
real `AiService -> ai-core` image path against the AI SDK V3 mock model interface from `ai/test`.
Image requests resolve their connection and build only image parameters. It does not emulate
provider HTTP endpoints or SSE wire formats.

## Ownership

- `AiService.generateImage.test.ts` owns the model-backed image entry point.
- Provider capabilities, provider-native tools, message rules, tool approval, MCP transport, and
  `listModels` remain owned by their existing focused suites.

The harness temporarily replaces the global `openai-compatible` extension. Run this directory in
band, never use `test.concurrent`, and always restore the extension after each test. Both
`globalThis.fetch` and `expo/fetch` are guarded so an unexpected network request fails immediately.

## Snapshot Policy

Model call options are projected into stable data before snapshotting. Runtime functions, object
identity, and timing values are deliberately excluded. Critical fields also have explicit assertions.

Snapshots describe existing behavior. A refactor-only change must not update them. If intended
behavior changes, update the explicit assertions and snapshots in a separate behavior-change commit.
Do not delete an older wiring test until an equivalent behavior contract is passing and its ownership
is documented here.

Run the suite with:

```sh
pnpm test:ai-contract
```

## HayalAI scoped manual approval

The legacy suite now explicitly grants the exact fixture model/provider/operation using the production
approval API, with real SHA-256 in the crypto mock and a configured test credential. It does not
bypass the gate; both native and web HTTP are mock-only. All 100 original test cases and 3 snapshots
remain. Explicit credential override requests are denied before network. For Vertex Gemini, one
native multipart/edit POST is admitted; requesting multiple provider POSTs cannot submit the second.
MiniMax and AiHubMix routes with a configured origin different from the actual vendor submit origin
are rejected; tests then configure the matching route and grant anew before testing vendor behavior.
AiHubMix wraps transport refusals in a generic vendor error, so the test additionally verifies that
neither network mock was called. Legacy mock-only attribution/retry tests exercise the SDK's
processing behavior, not permission to make multiple real POSTs. Existing image download privacy
assertions are unchanged in meaning: credentials are stripped when downloading cross-origin output.

The separate `src/backend/ai/__tests__/AiService.scopedApproval.test.ts` exercises the actual service
entry point with a mock model, and `src/shared/utils/__tests__/hayalSpending.scoped.test.ts` covers
native storage, credential revision, scope, expiry, racing claims and pre-transport verification.
These tests do not prove live vendor availability, billing or real-device behavior.

Batch25 also binds per-request image headers to the already approved provider connection.
Four real SDK/mock HTTP regressions reject alternate authorization, Google key, arbitrary tenant
routing and ambiguous case-duplicate headers before either transport or credential resolution.
Each then submits an exact matching header using the still-pending approval, showing the configured
key is sent and the permit is consumed only on the legitimate operation. The original 100 cases
and three snapshots remain; the suite now has 104 cases. Arbitrary custom authentication/routing
headers cannot be safely enumerated by name, so unconfigured request headers fail closed.
