# Synthetic buyer acceptance

Offline Node.js 22+ companion to the public INAM delivery receipt vectors.
## Run

```sh
cd experiments/inam-delivery-interop
node buyer-acceptance.mjs
node --test buyer-acceptance.test.mjs verifier.test.mjs
# 34 tests passed (6 new, 28 unchanged)
```

The committed fixtures are ready to run. Regeneration is optional. See the [vectors](buyer-acceptance-vectors.json) and [buyer rule](buyer-requirement.json).

| Currency | Delivery verdict | Buyer acceptance |
| --- | --- | --- |
| USD | weighs-against-claim | satisfied |
| CAD | weighs-against-claim | rejected |

PetitLapinLabs branch base `15d8f8e0ad42311bc85a81f48f77e25ecf8a1e54`.
Credit to INAM for the original delivery vectors and PetitLapinLabs for the
independent verifier. The verifier, original vectors and original tests remain
unchanged. These additional examples are synthetic.

## Export to the INAM reader

Export each case separately as `{ observed, cases: [{ id, receipt, expected: { verdict, failedChecks } }] }`, using that case's `observed` and omitting buyer acceptance from `expected`. PetitLapinLabs independently replayed both synthetic case exports on Windows with Node.js v24.24.0 against the [unmodified pinned INAM reader](https://github.com/inamprotocol/inam-protocol/blob/c49a539c59ecb20b68e168207fe2f999d4a1f847/interop/delivery/verify.mjs). Both exports returned `weighs-against-claim`. Pairing each receipt with the other case’s response returned `not-these-bytes` in both directions because `outputHashMatchesObserved` was `false`. These results cover only the two synthetic cases and their swapped-response checks. They do not imply that INAM reviewed the new examples.

## Optional regeneration

Place these files beside `verifier.mjs`. Generate and retain the public fixture
`buyer-acceptance-vectors.json` once using UTF-8 stdout redirection.

    node generate-buyer-acceptance.mjs > buyer-acceptance-vectors.json

Use a byte-preserving shell such as PowerShell 7.4+ or cmd.exe.
Publish the saved JSON alongside these files. Readers need no regeneration.

    node buyer-acceptance.mjs
    node --test

The runner prints observed and expected verdicts and exits nonzero on mismatch.
Generation uses Node built-ins and fresh in-memory synthetic Ed25519 keypairs.
Only public identities and signatures are emitted as cryptographic material.
Private keys are never exported or saved. Regeneration changes the signed fixture.
The saved public vectors remain portable. No network, real credentials or payments.

## Interpretation

The owner separately stipulates ACME/USD before the request. The fixture times
describe the scenario and have no externally proven timestamp or ordering.
The two cases represent alternative deliveries for one job, request and pair
of identities. They do not represent simultaneous deliveries.

Both receipts pass all five delivery checks and yield `weighs-against-claim`.
The same local criterion yields `satisfied` for USD and `rejected` for CAD.
Countersignatures authenticate delivery evidence. They establish neither
approval of the report nor actual prior agreement, factual accuracy or payment.

The request hash covers method, space, literal path and query, newline and body.
The response hash covers only the body. The verifier excludes URL scheme and
host from the hash and does not authenticate HTTP status. The runner separately
pins the complete request URL. No URL is fetched.
