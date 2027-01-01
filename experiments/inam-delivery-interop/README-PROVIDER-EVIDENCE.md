# Offline provider evidence

Requires Node 24 and the existing `buyer-acceptance.mjs` with its pinned
public INAM fixtures. No dependencies, credentials or network requests.

    node provider-evidence.mjs
    node --test provider-evidence.test.mjs
    node provider-evidence.mjs owners.json evidence.json

The two input files contain parallel JSON arrays of equal length.

An owner mapping has this shape.

    {
      "provider": "stripe",
      "account": "account-stripe",
      "txn": "demo-stripe-0",
      "card": "card-stripe",
      "currency": "USD",
      "amountMinor": 1250,
      "jobId": "...",
      "receiptId": "...",
      "buyer": "...",
      "seller": "...",
      "tenant": "..."
    }

Each evidence record contains `envelope` with `provider`, `account`,
`tenant` and `body`, plus `deliveryCase` in the buyer-acceptance input
format. Supply the tenant from a trusted, independent owner envelope.
The receipt contains no tenant field.

`evaluate(mapping, envelope, deliveryCase)` returns transaction, delivery
and buyer verdicts with reason codes. Transaction matching is independent
of delivery. Known transaction and delivery mismatches survive missing
fields. `batch` rejects every occurrence of a repeated owner
provider/account/transaction tuple.

`await fixture()` returns `{ mappings, records }`. The demo models three
synthetic provider purchases against each of two alternative actual INAM
deliveries. Every purchase is USD 12.50, including the CAD report case.
Each has a distinct synthetic transaction ID. The fixture constructs
owner bindings from trusted archived receipts before ingestion and uses
`synthetic` as the owner and envelope tenant. Production mappings must be
established independently before ingestion. Never derive them from the
current submitted evidence.

## Buyer-acceptance integration

`loadVectors()` returns `{ suite, cases }`. Each USD or CAD case contains
`id`, `receipt`, `observed` and `expected`. Observations contain `request`
and `response`, with `status` and `body` on the response.

The owner mapping must match `receipt.jobId`, `receipt.receiptId`,
`receipt.agentA.id` (buyer) and `receipt.agentB.id` (seller) exactly.
The envelope tenant must match the owner tenant independently.

`measure(case)` returns `{ evidence, acceptance }`. Evidence contains
`verdict`, `failedChecks` and `checks`. Only `weighs-against-claim` with
no failed checks can certify delivery. `not-these-bytes` is a mismatch.
`invalid` and `decides-nothing` produce distinct reasons for unknown
evidence. The adapter separately requires numeric HTTP status 200.
The status is unsigned.

A request or owner scope mismatch can cause `measure()` to throw. Direct
delivery verification preserves known byte mismatches in that path.
An unsuccessful measurement cannot certify delivery or buyer acceptance.

Buyer acceptance requires valid scope, verified delivery and measured
`satisfied`. A measured `rejected` remains rejected even when transaction
evidence is missing. Unmeasured or insufficient evidence leaves buyer
acceptance unknown. No verdict authorizes payment.

The actual pinned verifier.mjs and measure() were exercised on Windows, Node.js v24.24.0. All 14 provider evidence tests passed; three alternatives matched their buyer rule and three were rejected despite matching synthetic transactions and valid byte evidence.

## Scope

The account and envelope identity are owner assertions. Offline field
matching supplies no authenticated provider proof, payment authorization,
settlement finality or guarantee against later disputes. The demo creates
no charge. Duplicate detection applies only within one batch. Persistent
replay protection belongs to the integrating application.

Provider field references:

- [Brex transaction examples](https://developer.brex.com/examples/transactions_examples)
- [Ramp developer OpenAPI](https://docs.ramp.com/openapi/developer-api.json)
- [Stripe Issuing transaction object](https://docs.stripe.com/api/issuing/transactions/object)

Stripe matching accepts test-mode captures only. All three adapters
intentionally require the specified USD purchase shape.
