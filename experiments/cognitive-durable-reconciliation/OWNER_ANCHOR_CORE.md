# Reusable local owner-anchor core

This follow-up extracts the independently reviewed local x402 anchor protocol into an owner-configured, domain-separated building block. The legacy x402 adapter retains its previous root encoding and behavior. No payment service, live market feed, or production authorization system is deployed here.

## Contract

- `createLegacyX402AnchorProtocol` retains the original x402 representation.
- `createDomainAnchorProtocol` captures the trusted host's domain and version, schema, and deterministic state-root callback when the factory is created. New domains are distinct from each other and from the legacy encoding.
- Independently retained anchor identity, exclusive bootstrap, trusted durable synchronous transaction helpers, and complete state commitments are required. An interrupted PENDING state fails closed. Recovery is not supplied.
- Generic read/dispatch callbacks must be synchronous and read-only with respect to authority state. A represented mutation is rejected before transaction commit. Deferred callbacks/results are refused; this cannot stop disguised asynchronous work or undo external effects already initiated. Do not put external effects inside write callbacks.
- This core anchors the callback-complete **current state**, not an independently authenticated history. The domain must enforce monotonic, append-only consumption/effect history and cover all material state in its root. Tests named unsupported deliberately demonstrate that omitted state and reversible ABA history are not protected. The core is not a capability boundary, a universal replay-prevention mechanism, or distributed consensus. A compromised trusted host or simultaneous rollback of the independent anchor and authority store is outside scope.

## Reproduction

Use the existing pinned dependencies and Node 24 with SQLite support. From the repository root:

```sh
node --test experiments/cognitive-durable-reconciliation/durable.test.mjs experiments/cognitive-durable-reconciliation/owner-anchor-core.test.mjs experiments/cognitive-x402-guard/guard.test.mjs
```

The exact candidate was independently checked on Node 24.24.0 with x402 SDK 2.35.0: 125/125 tests passed (47 legacy durable, 21 reusable-core, 57 guard). A separate author run repeated 24 original concurrency scenarios successfully. The preceding extraction candidate also demonstrated that old and extracted legacy implementations could reopen each other's populated anchored database without rehashing or migration. These are local synthetic tests, not real settlement or a production deployment.

## Next integration

A separately provisioned prospective evidence case ledger could use this core for pre-event enrollment, immutable source/receipt revisions, and an atomically consumed score receipt. The actual independent source verifier, clock/receipt authority, complete case-domain history and external anchor provisioning must be supplied and tested separately. This branch does not implement or admit real evidence scores.
