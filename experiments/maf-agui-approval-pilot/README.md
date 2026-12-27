# Native MAF approval for offline ANP evidence acceptance

This synthetic experiment connects a native Microsoft Agent Framework AG-UI approval to the published atomic ANP receiver. The only scripted component of the agent is its model output. The experiment makes no network requests, performs no external work, and transfers no funds.

## Placement and prerequisites

Run this self-contained pilot from `experiments/maf-agui-approval-pilot/` (the pilot directory root). The nested ANP sources are exact unchanged copies from the pinned parent, except the new local bridge. The Node bridge is at `experiments/anp-sdk-work-evidence-interop/local-receiver.mjs` (relative to this pilot directory).

Use the unchanged published ANP source at commit `6c6c2239b60d144a9db3fd70c7b852653cfc9244`, including `atomic-receiver.mjs`, `origin-binding.mjs`, and the sibling `anp-work-evidence-pilot/profile.mjs`. Use the existing installation of `@awiki/anp-typescript-sdk` 0.9.5 and its dependencies verified against the exact official npm `package-lock.json`. The bridge imports those modules directly. It does not install dependencies or independently verify the checkout or lockfile. The bundled npm lock pins the official tarballs; `npm ci --ignore-scripts` in `experiments/anp-sdk-work-evidence-interop` is the standard installation route. The Windows validation used hash-verified extracted packages because npm was unavailable; that command itself was not rerun.

Use the exact verified PyPI lockfiles for Windows x64 and Python 3.13, including `agent-framework-ag-ui` 1.8.2, `agent-framework-core` 1.29.0, `ag-ui-protocol` 1.0.0, FastAPI TestClient, and pytest.

The host supplies `LocalOwner` with `node_executable` and `scratch_root` as absolute, existing, canonical `Path` values without symlinks. The host verifies the executable and protects both paths with appropriate permissions or ACLs. The bridge path is fixed. There is no PATH lookup or shell. Node must support `node:sqlite`, `DatabaseSync` read-only mode, `URL.parse`, and flushed file writes.

In a clean Windows Python 3.13 virtual environment, install the contained locks with `python -m pip install --require-hashes -r requirements.lock -r test-requirements.lock` and run `python -m pip check`. The verification used previously downloaded, hash-checked official wheels and offline installation. Run from the pilot directory root in the verified Python environment. Enter the absolute path to the verified Node executable when prompted. Tests use pytest's `tmp_path` as the scratch root.

```powershell
$env:MAF_ANP_NODE = Read-Host 'Absolute canonical path to the verified Node executable'
python -B -m pytest -p no:cacheprovider -q test_adapter.py
```

To repeat the unchanged receiver baseline, enter the nested `experiments/anp-sdk-work-evidence-interop/` directory and run `node --test atomic-receiver.test.mjs` using Node 24.24.0.

## Approval and delivery

Each owner provisions an exclusive directory before exposing its agent. A separate provisioning subprocess creates disposable worker, buyer, and DID authentication keys, an independent local byte criterion, a signed execution envelope, a signed ANP packet, and a fixed receiver policy. Provisioning does not call `receive` or create a receiver database. The host pins the serialized fixture and exposes only an immutable typed proposal.

FastAPI resolves the principal and scope from a host fixture. Native MAF AG-UI owns the scoped approval lifecycle, including resume of the same interrupt and tool invocation. The endpoint rejects edited decisions and restricts delivery authorization to a single affirmative resume. The callback validates all proposal fields against the original commitment. The sender samples the trusted clock during reservation within the 60-second approval interval. The receiver uses that timestamp without an independent clock check. Rejection, cancellation, or expiry leaves an unreserved sender `PENDING`.

A SQLite `BEGIN IMMEDIATE` transaction changes the sender from `PENDING` to `UNKNOWN` with a conditional update. Its commit completes before the delivery subprocess starts. Only the winner can submit. The host launches the fixed executable and script without a shell, with a 20-second timeout, a restricted environment, and a response size check. The response size check occurs after subprocess capture, so this is not a hard memory sandbox. The bridge and local installation are trusted.

The published receiver verifies the work evidence and atomically persists its signed receipt. The bridge independently authenticates all 16 receipt fields using the original profile, checks the stored row, and requires identical returned and persisted receipt bytes before the sender can become `ACKED`.

## Response loss and recovery

The host-only crash fixture passes the published receiver's `after-commit` fault. Exit 73 leaves one real receiver row and an `UNKNOWN` sender. A duplicate approval cannot resend.

The separate host-only `reconcile()` operation opens the receiver database read-only, checks every persisted binding against the pinned fixture and sender timestamp, re-verifies origin evidence at the original verification time, and authenticates the complete signed acceptance statement. It never calls `receive`. Missing, inconsistent, unverifiable, or unavailable evidence leaves the sender `UNKNOWN`. Recovery can also remain unresolved if the underlying SDK rejects historical origin verification. There is no automatic retry or administrative reset.

## Limits

The receipt records acceptance of authenticated synthetic bytes under the pinned local policy. It provides no portable authority, proof of actual task execution, or payment authorization.

The in-process identity fixture provides no production authentication. Native approvals and snapshots live in memory. Crash recovery covers only the receiver subprocess. There is no cross-process Python/MAF restart loader, distributed approval, or multi-replica coordination. The sender fence applies to this provisioned delivery. Rebuilding the host creates an independent fixture with no guarantee of irrevocable revocation across rebuilds.

`status()` and an existing `ACKED` state trust an unchanged sender database. There is no tamper or rollback guarantee. The local filesystem, Python process, Node installation, published source, and host clock are trusted. Tests remove only the exact child directories they created for completed fixtures. Interrupted runs can leave disposable keys in scratch.

The tests exercise actual FastAPI SSE requests and native approval resumes, rejection, cancellation, edited arguments, scope isolation, expiry, duplicate and parallel resumes, committed response loss, passive recovery, and damaged or missing historical evidence. They do not substitute a fake receiver.

Version 4b passed all 31 native MAF/AG-UI tests and all 14 unchanged ANP receiver tests in the author run and in two separate independent local reruns on Windows (Python 3.13.14, Node 24.24.0). The additional four tests reject invalid host paths before delivery subprocess launch. These are 45 distinct tests, not a production security certification or upstream adoption.
