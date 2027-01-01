# Sandbox provider connectors

These connectors demonstrate Stripe Issuing transaction metadata updates and Ramp transaction reads using closed desk obligations. They do not initiate real payments.

## Run locally

Use a Node.js version supporting `node:sqlite`. Prepare a desk database containing the requested and replaced demo obligations.

The CLI defaults to mock mode. Neither command below requires credentials or contacts a provider.

```sh
node sandbox-connectors.mjs stripe-metadata-demo --db desk.sqlite --id stripe
node sandbox-connectors.mjs ramp-read-demo --db desk.sqlite --id ramp
```

Mock Stripe maintains metadata in memory for the invocation. Mock Ramp reads the persisted evidence body.

## Optional provider sandbox access

Supply your own sandbox credential through the appropriate environment variable before running an explicitly opted-in command.

| Provider | Environment variable | Opt-in | Operation |
|---|---|---|---|
| Stripe | `STRIPE_TEST_KEY` | `--sandbox-write` | Retrieve and conditionally update metadata |
| Ramp | `RAMP_SANDBOX_TOKEN` | `--sandbox-read` | Retrieve a demo transaction |

```sh
node sandbox-connectors.mjs stripe-metadata-demo --db desk.sqlite --id stripe --sandbox-write
node sandbox-connectors.mjs ramp-read-demo --db desk.sqlite --id ramp --sandbox-read
```

Use obligations mapped to transactions available in your sandbox account. Local fixture identifiers may have no corresponding provider transaction.

The connector reads credentials from the environment and never stores them in the database, source files, or output. Keep credentials out of shell history and version control.

## Validation and safety

- Require a closed obligation and matching provider, account, and tenant.
- Require a replacement receipt distinct from the original CAD receipt.
- Project the replacement receipt ID onto a copy of the mapping and evaluate it against the persisted original envelope and delivery case.
- Require transaction `MATCH`, delivery `VERIFIED`, and buyer `ACCEPTED` through the existing evaluator.
- Restrict requests to fixed HTTPS endpoints, reject redirects, and apply an eight-second timeout.
- Require explicit transport write authorization for Stripe POST. Ramp remains read-only.

Stripe requires an Issuing transaction capture with matching transaction ID, card, negative amount, USD currency, strict `livemode === false`, and no dispute.

The only permitted update is `metadata[cfa_case]` containing the obligation ID. A matching marker acknowledges immediately. A different existing marker prevents writing. Updates use a deterministic idempotency key.

Ramp evaluates the retrieved transaction body within the persisted envelope and uses the original replacement delivery case.

## Results

| Status | Meaning |
|---|---|
| `ACKNOWLEDGED` | Stripe returned the expected marker or already contained it |
| `MATCH` | Ramp transaction evidence matched |
| `REJECTED` | Validation or retrieval failed before a confirmed update |
| `UNKNOWN` | A Stripe POST was attempted and its outcome could not be confirmed |

An uncertain POST is never automatically retried. Inspect the sandbox transaction before deciding whether to retry.

The CLI exits unsuccessfully for `REJECTED` and `UNKNOWN`.

## Trust boundaries

Persisted evidence and evaluator checks do not guarantee authentication provenance. They do not establish that an envelope originally came from a provider.

Credential format checks cannot independently establish credential ownership or authorization. Use only sandbox credentials and controlled demo data.

No provider execution or real payment is part of the automated tests.

## Tests

```sh
node --test sandbox-connectors.test.mjs
```

The tests use `desk-demo.json`, an in-memory SQLite desk, injected mock transports, and fake credentials. They require no network access.

All seven new mocked connector tests passed on Windows with Node.js v24.24.0, bringing the total to 66 passing checks (59 prior + 7 new). No external providers were executed, and provider compatibility remains unverified.

## Primary provider documentation

- [Stripe Issuing transaction object](https://docs.stripe.com/api/issuing/transactions/object)
- [Retrieve a Stripe Issuing transaction](https://docs.stripe.com/api/issuing/transactions/retrieve)
- [Update a Stripe Issuing transaction](https://docs.stripe.com/api/issuing/transactions/update)
- [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)
- [Stripe testing](https://docs.stripe.com/testing)
- [Ramp developer documentation](https://docs.ramp.com/)
- [Ramp API reference](https://docs.ramp.com/developer-api/v1/)
