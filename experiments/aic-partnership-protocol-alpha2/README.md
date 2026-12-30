# AIC partnership protocol | research alpha 2

Can an AI partner change signing keys and model while two accepted audits
remain unpaid? This offline experiment keeps the participant and the original
split fixed. A dispute pauses settlement of the named claim alone.

Original research source and control: PetitLapinLabs/agent-exchange,
AIC partnership protocol alpha, commit
da05a3b560aa955345be680a564d6ef6699fd0b4. MIT covers this new extension only.
The control runs independently. No v1 imports, receipt migration or changes.

## Reproduce

Use Node 24 built-ins from this directory. Tested with v24.24.0.

    node --test --test-isolation=none --test-reporter=tap protocol.test.mjs
    node verify.mjs example.json pin.json
    node demo.mjs

The last command emits a fresh public journal on stdout and a matching
public fixture pin on stderr, each without a newline. To verify a fresh run
in memory without shell encoding or redirection changes, use

    node --input-type=module -e "import {scenario} from './demo.mjs'; import {replay} from './protocol.mjs'; const f=scenario(); console.log(replay(JSON.stringify(f.events),f.pin()).reserved)"

This prints 103 just before judgment. The saved example goes one step further.
After both reviews the partners rotate from model-a to model-b. The human
disputes one and revokes future work. The successor settles two for 80
(60 human, 20 AI). Upholding one pays 103 (78 human, 25 AI), ending at
138 human, 45 AI, 317 pool and zero reserved. Rejection instead releases
103 back to availability, leaving 60, 20 and 420. No earned units move.
Tests also exercise an AI challenge. Each run generates ephemeral Ed25519
keys. Only public material leaves the signing helper.

### Control limitation

From the unchanged alpha1 directory run

    node --test --test-isolation=none --test-reporter=tap protocol.test.mjs
    node verify.mjs vector.json
    node --input-type=module -e "import {example} from './demo.mjs'; const {send,terms,job}=example(); send('agree',terms); send('work',job); try{send('work',{...job,id:'batch-two'})}catch(e){console.log(e.message)}"

The second job fails the single pending slot assertion (!s.pending).
V1 also fixes identities and has no dispute decision. Its vector ends
at 702ecce5c446f65a8105dad2420d1b6aee13babcd62a592a66015232e5f8ff3b.
This narrower v2 omits spending, amendments, clocks, expiry, retry recovery
and live journal management.

## Replay contract

Pass original canonical UTF-8 text to replay(journal,pin). JSON.stringify
must reproduce each input exactly. Only positional arrays, ASCII strings
and bounded integers are admitted. No objects, whitespace or trailing newline.
Labels match [a-z][a-z0-9-]{0,31}. Hex is lowercase. H is SHA-256 of
canonical JSON. The separate pin is [anchor,currentHead]. Anchor is
[humanKey,aiKey,reviewerKey,judgeKey,initialModel] using distinct Ed25519
DER SPKI hex keys. Fixed roles correspond to person-1, partner-1, review-1
and judge-1. The terms tuple in protocol.mjs pins these IDs, catalog audit
scope, 500 units, 2500 AI basis points rounded down and binary judgment.

Journal is an array of [body,signatures]. Body is
[previousHead,currentVersion,H(terms),operation,args]. Version starts at 1.
Initial head is H(["AIC-alpha2",anchor,terms]). Each subsequent head is
H(entire signed event). Signatures in table order are Ed25519 hex over
UTF-8 JSON of ["AIC-alpha2",role,body]. References below are full signed
event hashes. Every event commits to the same immutable admission terms.

| Operation | Arguments in order | Signers |
|---|---|---|
| agree | empty, first only | human, ai |
| work | unique batch ID, positive units | ai |
| accept | ID, work hash, unique artifact digest | reviewer |
| rotate | partner-1, next version, fresh key, changed model label | human, ai, incoming |
| settle | ID, work hash, accept hash | ai |
| dispute | ID, work hash, accept hash, signing principal | human or ai |
| resolve | ID, work hash, accept hash, dispute hash, uphold or reject | judge |
| revoke | empty | human |

Replay verifies against the original anchor then advances AI authority only
after all three proofs. Outgoing keys stay retired throughout that history.
Admission records keep their version and model. The successor acts for the
same participant. Revocation permanently blocks admission and rotation.
Previously admitted jobs can still progress from open to pending on review,
then to paid on settlement or frozen on dispute. Only the pinned judge can
close a frozen claim once, paying the full original allocation or rejecting
it unpaid. No appeals, partial awards, replacements or post-payment disputes.
Journal order decides races. No guaranteed challenge interval or timeout.
Open, pending and frozen amounts reserve part of the pool. Paid amounts
consume it permanently. Pool plus both balances always equals 500.

## Trust boundary

Supply the initial anchor and latest head from independently trusted state.
The verifier never learns either from the journal. Both bundled files and
the demo's computed candidate pins illustrate consistency only. Substituting
both files or rolling back both together can pass. A trusted writer must
serialize choices and retain the latest checkpoint independently. No durable
storage, fork selection, freshness oracle or recovery from lost keys.
Replay starts over each time. A failed check returns no accepted state.

Assume small inputs and honestly generated Node Ed25519 key pairs, including
successors. Public key format checks do not establish safe key generation,
distinct operators or custody. One process simulates every signer. Separate
roles enforce signature separation only. Model labels are declarations,
artifact digests are opaque, and the judge supplies the merits decision.
There is no model attestation, evidence inspection, collusion protection,
identity verification or guarantee of availability. Fictional integer units
only. No external action, legal agreement, corporation, real payment,
autonomous operation or production security claim.
