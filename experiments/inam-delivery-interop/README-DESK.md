# Local delivery evidence desk

A loopback browser interface for the existing evidence store. Use synthetic or public receipt data only. There is no user authentication or account isolation. Anyone with local process access may be able to operate the desk.

No provider calls, real charges, settlement authorization or institutional readiness claims.

## Run

Use a current Node.js release with the SQLite support required by `desk-store.mjs`. No external packages are required.

Keep these files together with the existing `desk-store.mjs`, `provider-evidence.mjs`, `desk-demo.json` and their local dependencies.

```sh
node desk-app.mjs
node desk-app.mjs --db desk.sqlite --port 8765 --demo
node desk-app.mjs --db custom.sqlite --seed owner.json
node desk-app.mjs --db custom.sqlite --import rows.json
node --test desk-app.test.mjs
```

Open the printed URL exactly as shown. The default port is ephemeral. The default database is `desk.sqlite` in the working directory. Stop with Ctrl+C.

```text
node desk-app.mjs [--db PATH] [--port N] [--demo | --seed PATH]
node desk-app.mjs [--db PATH] --import PATH
```

The default startup file is `desk-demo.json` beside the server module. It contains the three initial CAD evidence rows and a separate map of signed USD corrections.

Only the seed array is passed to `openDesk`. Demo corrections remain in host memory until submitted. Restarting against the same database preserves the store's existing records and decisions.

## Trusted owner files

Use a separate database for custom mappings. A startup file can contain a seed array or an object with `seed` and an optional `demo` map.

For an empty custom desk, save `empty.json` containing `[]`.

```sh
node desk-app.mjs --db custom.sqlite --seed empty.json
```

Stop the server before importing owner records.

```sh
node desk-app.mjs --db custom.sqlite --import rows.json
node desk-app.mjs --db custom.sqlite --seed empty.json
```

Import accepts one existing store-compatible row or an array of rows. It calls `ingest` for each row and exits without starting HTTP. Store conflicts are propagated. There is no overwrite mode. Earlier successful imports may remain if a later row fails.

For startup seeding, supply an owner file with this structure, replacing the illustrative values with actual store-compatible signed material.

```json
{
  "seed": [],
  "demo": {}
}
```

Each demo map key is a case ID. Its value contains `deliveryCase` and `envelope`, using the signed replacement format from `desk-demo.json`.

The store retains its fixed ACME/USD requirements and initial valid buyer-rejection checks. It remains authoritative for correction validation, queue deduplication and replay.

## Operator workflow

1. Select a provider case and inspect its spend, signed receipt, evaluation and history.
2. Request a correction.
3. Submit the configured demo replacement or paste signed correction JSON containing `deliveryCase` and `envelope`.
4. Inspect the returned state, resolution and queue. Refresh to see changes made by another local client.

## HTTP agent contract

Use the exact printed origin, including the assigned port. For example, `http://127.0.0.1:8765`.

| Method | Path | Request |
|---|---|---|
| GET | `/api/state` | No body |
| POST | `/api/request` | `{"id":"case-id"}` |
| POST | `/api/replace` | `{"id":"case-id","deliveryCase":{},"envelope":{}}` |
| POST | `/api/demo-correction` | `{"id":"case-id"}` |

The empty objects illustrate field placement. A real replacement requires the correct signed evidence.

`GET /api/state` returns `{token,cases,demoIds}`. Each case contains the store item and an `evaluation` field produced by `evaluate(mapping,envelope,deliveryCase)` using the resolution when present, otherwise the original record. For a closed case, the projected `receiptId` comes from the persisted replacement receipt.

Every POST requires all three headers.

```text
Origin: http://127.0.0.1:8765
Content-Type: application/json
x-cfa-token: TOKEN_FROM_STATE
```

Successful POST responses return the updated case directly. The demo endpoint accepts only configured cases in `REQUESTED` state. The server chooses the corresponding correction from its host file.

Example Node.js agent using built-in fetch and a local signed correction file.

```js
import { readFile } from 'node:fs/promises';

const origin = 'http://127.0.0.1:8765';
const { token, cases } = await fetch(`${origin}/api/state`).then(r => r.json());
const id = cases.find(c => c.state === 'OPEN').id;

async function post(action, body) {
  const response = await fetch(`${origin}/api/${action}`, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'x-cfa-token': token
    },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  return result;
}

await post('request', { id });
const { deliveryCase, envelope } =
  JSON.parse(await readFile('correction.json', 'utf8'));
console.log(await post('replace', { id, deliveryCase, envelope }));
```

The correction must correspond to the selected case. Retry an identical signed replacement through `/api/replace` using the same case ID.

Errors return `{error}` with an HTTP error status. The payload limit is 256 KiB. HTTP exposes no ingestion or mapping update endpoint.

The listener binds exclusively to `127.0.0.1`. Host validation, origin checks and a process-local CSRF token protect browser operations. No CORS access is provided. Do not expose the listener publicly or forward it through a proxy.

## Existing module contract

```js
const desk = openDesk(path, seed);
desk.list();
desk.get(id);
desk.ingest(row);
desk.request(id);
desk.replace(id, deliveryCase, envelope);
desk.close();
```

Store items have the following shape.

```text
{
  id,
  mapping: {
    provider, account, txn, card, tenant,
    currency: 'USD', amountMinor: 1250,
    jobId, receiptId, buyer, seller
  },
  record: { envelope, deliveryCase },
  state: 'OPEN' | 'REQUESTED' | 'CLOSED',
  resolution: null | { envelope, deliveryCase },
  history: [{ seq, event, reason, at }],
  queue: [{ correctionId, id }]
}
```

The server exports `startDesk({dbPath,seed=[],demo={},port=0})` and resolves to `{url,close}`. Await `close()` before removing a database, particularly on Windows.

## Verification

The included Node test exercises real ephemeral loopback HTTP, host and origin rejection, CSRF, concurrent requests, replacement validation, replay, demo submission and restart persistence.

On Windows, all 14 adapter tests and 10 store tests passed. The UI reads the transaction, delivery, and buyer verdicts directly from the evaluation. The complete evaluation is available in the evidence disclosure.

Double-click `Start Desk.cmd` to launch the desk with the default demo. A custom `--db` without `--seed` starts with empty seed and demo data and preserves existing database contents.
