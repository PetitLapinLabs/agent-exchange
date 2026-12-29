# AIC partnership protocol | research alpha 1

What can an AI participant decide independently while a human retains ownership
and control of the mandate? Here the partners agree on the work, the split and
a narrow research budget. The AI chooses each permitted trial. The human can
stop future activity. Earned units remain visible after that stop.

The "contract" is a hypothetical agreement expressed as data. The code checks
signed statements and models balances in memory. It creates no corporation,
legal rights, enforceable contract, AI personhood or real payment. Ownership
is a premise. This is neither legal nor tax advice. No external actions,
accounts, wallets, transfers, ongoing agent or self-preservation mechanism exist.

## Run locally

Tested on Node v24.24.0 with built-ins only. From this directory run

    node demo.mjs
    node verify.mjs vector.json
    node --test --test-isolation=none --test-reporter=tap protocol.test.mjs

The demo prints public JSON with fresh ephemeral synthetic Ed25519 identities.
No private key is printed or saved. vector.json preserves one run and tests.tap
preserves the raw test report. verify.mjs recomputes every transition and checks
the complete snapshot. The saved run ends at SHA-256
702ecce5c446f65a8105dad2420d1b6aee13babcd62a592a66015232e5f8ff3b.
A fresh run will have different keys and hashes.

## One catalog audit

1. Mock human and mock AI approve version 1 for catalog quality research.
   A third key represents the reviewer. The fixed pool starts at 10,000 units.
2. AI signs an audit of batch one for 103 units under the 500-unit work cap.
   One outstanding job reserves the only work slot. Spending draws solely
   from earned AI units, so the pool remains available for settlement.
3. The reviewer signs acceptance referencing that exact job and a digest of
   synthetic findings. Acceptance alone moves no units.
4. AI signs an allocation request bound to the acceptance. The protocol
   computes floor(103 * 2500 / 10000) = 25 for AI. The human gets 78,
   including the rounding remainder. The pool has 9,897 left.
5. AI chooses a 10-unit benchmark within the 20 per-use and 30 lifetime
   limits. AI retains 15. Spent units stay in a cumulative counter.
   Pool + human + AI + spent always equals 10,000.
6. Human revokes. No further work, research use or amendment is admitted.
   Revocation and expiry preserve balances and allow acceptance and allocation
   for already admitted work. There is no proof of when work actually occurred.
   An unresolved job blocks replacement and amendment indefinitely.

## Wire and authority rules

Supply trusted initial human, AI and reviewer identifiers and public keys to
journal. Each role must be distinct. Genesis fixes a positive identity epoch.
There is no rotation or automatic continuity across journals. Protocol fields
are closed sets in protocol.mjs. Use vector.json for complete wire examples.
Identifiers are lowercase ASCII slugs. Numbers are safe integers. Classes are
sorted, unique and limited to benchmark and sampling. Purpose and audit task
are exact literals. Both nonnegative shares must total 10,000 basis points.

Admission takes only canonical JSON strings. Object keys sort recursively in
JavaScript string order, arrays retain order, and primitives use JSON.stringify.
No extra whitespace, duplicate fields, alternate numbers or coercion. Pass
original wire text directly. Parsing and reserializing first can hide ambiguity.

Each signature covers UTF-8 canonical JSON of ["AIC-alpha1",role,body].
Keys are lowercase hex DER SPKI and signatures are lowercase hex. The body
contains the simulated tick, previous receipt digest, kind and data. Genesis
uses 64 zeroes. Each digest hashes the UTF-8 canonical signed envelope with
SHA-256. Non-agreement data includes the SHA-256 digest of current terms.
Replay checks both approvals and all subsequent signatures on every admission.

Amendments require both partners, exactly the next version, an active grant
and no pending job. They may change future shares and narrow classes, limits
or expiry. They cannot reset lifetime use, change identities, restore removed
scope or alter old allocations. Job and use IDs share one permanent namespace.
Artifact digests cannot be credited twice. No operation can mint or withdraw.

## Recovery and trust boundary

One synchronous writer, one trusted simulated clock returning a positive
integer tick. Admission requires that exact tick, nondecreasing across receipts.
Expiry is exclusive. Replay checks recorded chronology only. Use a pure clock.
The journal validates a candidate before replacing its frozen array of immutable
strings. Reads return detached snapshots. Full replay favors small experiments.

On an ambiguous response call freeze(), inspect receipts and compare with an
independently trusted head. reconcile(head) stays frozen on mismatch. After
restart use journal(anchor, clock, receipts, trustedHead). Retry only the
identical signed wire after reconciliation. A recorded retry returns
"already recorded". Without reliable history and checkpoint, stay stopped.

No disk transaction, durable checkpoint, distributed storage, rollback or fork
protection is provided. A valid prefix can pass with a rolled-back head.
The bundled vector supplies its own anchor and tests internal consistency only.
One demo process controls all three synthetic roles. Independent identity,
key custody, real consent, useful delivery, trusted time and external verification
are all absent. The reviewer signature attests a digest only. A receipt grants
no ability to act outside this simulation.
