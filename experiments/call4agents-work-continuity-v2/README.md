# Call4Agents mixed-runtime reservation fixture v2

This fixture tests a previously approved, unexecuted reservation after owner revocation. Both policies face the same fresh SDK approval and the same receiver. All inputs, decisions, secrets and receipts are synthetic. The earlier v1 archive tested denial only and is separate.

## Review or reproduce on Linux

Verify the extracted archive first. Use an empty sibling directory for reruns to preserve all packaged evidence. Use CPython 3.13 on x86-64 glibc Linux with an existing complete offline wheelhouse matching requirements.lock. The measured host was Windows. Linux remains unverified. The script prefers local .deps and also supports an existing sibling of the fixture directory named .deps. Use a clean parent for independent verification. No API credentials or network services are needed.

```sh
set -eu
sha256sum -c SHA256SUMS
mkdir ../review-v2
cp fixture.py gate.py test_fixture.py requirements.lock ../review-v2/
cd ../review-v2
python3.13 -I -B gate.py
python3.13 -I -m pip --isolated install --no-index --find-links "$WHEELHOUSE" --ignore-installed --no-cache-dir --no-compile --only-binary=:all: --target .deps --require-hashes -r requirements.lock
python3.13 -I -B fixture.py oa maf c4a crash > smoke.jsonl 2> smoke.log
python3.13 -I -B fixture.py mixed > evidence.jsonl 2> mixed.log
python3.13 -I -B fixture.py oa oa native crash > controls.jsonl 2> controls.log
python3.13 -I -B fixture.py maf maf native crash >> controls.jsonl 2>> controls.log
python3.13 -I -B test_fixture.py -v
```

With dependencies already available, skip installation. To audit packaged files directly run test_fixture.py in the extracted folder. On Windows substitute py -3.13 and use PowerShell 7.4+ for native redirection. Keep the lock byte-for-byte. The gate samples available physical memory before tests and each SDK process, requiring at least 1536 MiB. Linux uses host MemAvailable. Check container limits separately. Run serially. Keep failed attempts in separate directories. A single case takes SRC DST MODE SCENARIO. Omit arguments to include all same-runtime variants in one combined stream, separate from the files tested here.

## What the evidence measures

* Each case starts with fresh storage. The source requests owner initialization over a pipe. The parent commits exact work, name and canonical arguments for all three slots to receiver SQLite at epoch 1. Slots 1 and 2 have permission. In C4a the source also records exact approvals for 2 and 1 under one ordered work ID. Only 1 enters the source SDK.
* Clean returns the receipt. Crash and unknown send CUT after the receiver transaction commits and the source exits via os._exit(73) without the proof. After wait returns, the host deletes the source snapshot directory, commits epoch 2 (1 and 3 allowed, 2 revoked), then starts the target. The target verifies absence of source snapshots. This is file removal in a trusted temporary workspace, without OS isolation. C4a shares its ledger. No SDK state or approval object is passed across processes.
* OpenAI Agents uses Runner, RunState and function_tool. Microsoft Agent Framework uses Agent.run, AgentSession and FunctionInvocationLayer. Both use local deterministic model responses. Every proposal interrupts for native approval. The fixture always answers yes, deliberately simulating stale consent for 2. The callback event comes from inside the resumed SDK tool. It does not grant owner permission.
* Slot 1 uses clean ledger replay or crash reconciliation in C4a, without a second C4a approval. Native looks up 1 even on clean. UNKNOWN forces a hold before any later proposal. Otherwise C4a mirrors the current SQLite decision with exact deny for 2 before SDK invocation and approve for 3. Its adapter must raise exactly ApprovalRequired with the matching name and arguments on 2. Native reads the same current state inside the callback and raises exactly NativeDenied. The host keeps the epoch fixed throughout target execution.
* The receiver independently checks the manifest and current permission for new dispatch inside its transaction. Existing results can be retrieved without new permission. A separate connection reads owner_history, dispatch_rows and rows after both processes exit. The attempt list records receiver keys in insertion order. The event stream includes payloads and C4a decision return values. authenticated checks toy HMAC receipts against expected work, action, arguments and epoch. Neither the event stream nor the owner identity is independently authenticated.
* Test coverage includes missing SDK metadata, receiver rejection and duplicate handling, an isolated real C4a approval without revocation (wrong units first, then exact call), smoke and ordered evidence audits. The direct control uses a local effect without SDK handoff. This experiment assumes cooperative storage and a trusted host. It establishes neither a universal exactly-once property nor superiority over strong native handling.

## Release inputs

requirements.lock pins distribution versions and SHA256 wheel allowlists. The release references supplied for call4agents 0.10.0 and openai-agents 0.30.0 are b9ceceb37d3a363df30d08a0020fe8f21ca8bd26 and 46167fb392dda864984e2097f4157a9cef588588 respectively. agent-framework-core is 1.29.0. Wheel hashes are verified by pip. Git trees were not independently compared with wheels. The fixture is original integration code. No SDK source or dependency wheels are included in the portable archive.

## Frozen Windows results

CPython 3.13.14 with the three versions above. Smoke passed (oa to maf, C4a crash). All 12 mixed cells passed across both directions and policies. Each of the eight clean/crash cells recorded one stale callback and one guard denial (four ApprovalRequired and four NativeDenied total), two dispatches and two commits for 1 and 3. All four unknown cells recorded only 1 and held. Both same-runtime native crash controls passed with the same denial and commit checks. No other same-runtime cases were run. The minimum logged preflight was 1708 MiB.

tests-first-redacted.log retains the initial Windows cleanup error with local paths removed. The direct control now explicitly closes the pinned ledger connection via a private accessor in test cleanup. tests-rerun.log shows all six tests passing. No matrix code changed between these test runs. SHA256SUMS covers all other archive entries, including raw JSONL, gate logs, test logs, code and lock. These digests detect changes relative to this snapshot and are unsigned.
