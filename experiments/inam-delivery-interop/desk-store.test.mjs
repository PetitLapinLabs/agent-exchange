import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openDesk } from './desk-store.mjs';
import { evaluate } from './provider-evidence.mjs';

const generator = fileURLToPath(new URL('./generate-desk-seed.mjs', import.meta.url));
const generate = () => JSON.parse(
  execFileSync(process.execPath, [generator], { encoding: 'utf8' })
);
const { seed, demo } = generate();
const [first, second, third] = seed;
const clone = structuredClone;
const events = item => item.history.map(row => row.event);

function memory(t, rows = seed) {
  const desk = openDesk(':memory:', rows);
  t.after(() => desk.close());
  return desk;
}

function databasePath() {
  const dir = mkdtempSync(join(tmpdir(), 'desk-store-'));
  return { dir, path: join(dir, 'desk.sqlite') };
}

test('three independent signed pairs, with only negative evidence in seed', () => {
  assert.equal(seed.length, 3);
  assert.equal(new Set(seed.map(r => r.mapping.provider)).size, 3);
  assert.equal(new Set(seed.map(r => r.mapping.buyer)).size, 3);
  assert.equal(new Set(seed.map(r => r.mapping.seller)).size, 3);
  for (const { id, mapping, record } of seed) {
    const correction = demo[id];
    const initial = record.deliveryCase;
    const candidate = correction.deliveryCase;
    assert.deepEqual(Object.keys(record).sort(), ['deliveryCase', 'envelope']);
    assert.equal(JSON.stringify(seed).includes(candidate.receipt.receiptId), false);
    assert.notEqual(initial.receipt.receiptId, candidate.receipt.receiptId);
    assert.equal(initial.receipt.jobId, candidate.receipt.jobId);
    assert.deepEqual(initial.receipt.agentA, candidate.receipt.agentA);
    assert.deepEqual(initial.receipt.agentB, candidate.receipt.agentB);
    assert.deepEqual(initial.receipt.task, candidate.receipt.task);
    assert.deepEqual(initial.observed.request, candidate.observed.request);
    assert.deepEqual(record.envelope, correction.envelope);
    for (const [c, expected] of [[initial, 'REJECTED'], [candidate, 'ACCEPTED']]) {
      const result = evaluate(
        { ...mapping, receiptId: c.receipt.receiptId }, record.envelope, c
      );
      assert.equal(result.transaction.verdict, 'MATCH');
      assert.equal(result.delivery.verdict, 'VERIFIED');
      assert.equal(result.buyer.verdict, expected);
    }
  }
});

test('empty database and idempotent host import', t => {
  const desk = memory(t, []);
  assert.deepEqual(desk.list(), []);
  const item = desk.ingest(first);
  assert.equal(item.state, 'OPEN');
  assert.equal(item.resolution, null);
  assert.deepEqual(item.queue, []);
  assert.deepEqual(item.mapping, first.mapping);
  assert.deepEqual(item.record, first.record);
  assert.deepEqual(events(item), ['OPEN']);
  assert.deepEqual(desk.ingest(clone(first)), item);
  assert.equal(desk.list().length, 1);
});

test('initial evidence must be valid and buyer-rejected', t => {
  const desk = memory(t, []);
  const accepted = clone(first);
  accepted.record = clone(demo[first.id]);
  accepted.mapping.receiptId = accepted.record.deliveryCase.receipt.receiptId;
  assert.throws(() => desk.ingest(accepted));
  const bad = clone(first);
  bad.record.deliveryCase.observed.response.status = 500;
  assert.throws(() => desk.ingest(bad));
  const extra = clone(first);
  extra.replacement = demo[first.id];
  assert.throws(() => desk.ingest(extra));
  const wrong = clone(first);
  wrong.mapping.buyer = second.mapping.buyer;
  assert.throws(() => desk.ingest(wrong));
  assert.deepEqual(desk.list(), []);
  assert.equal(desk.ingest(first).state, 'OPEN');
});

test('globally unique transactions and original receipt claims', t => {
  const desk = memory(t, [first]);
  const duplicate = clone(first);
  duplicate.id = 'another-id';
  assert.throws(() => desk.ingest(duplicate), /UNIQUE/);
  const reused = clone(second);
  reused.record.deliveryCase = clone(first.record.deliveryCase);
  for (const key of ['jobId', 'receiptId', 'buyer', 'seller'])
    reused.mapping[key] = first.mapping[key];
  assert.throws(() => desk.ingest(reused), /UNIQUE/);
  assert.equal(desk.list().length, 1);
  assert.equal(desk.ingest(second).state, 'OPEN');
});

test('request is required and repeated requests create one queue entry', t => {
  const desk = memory(t);
  const { id } = first;
  const { deliveryCase, envelope } = demo[id];
  const denied = desk.replace(id, deliveryCase, envelope);
  assert.equal(denied.state, 'OPEN');
  assert.deepEqual(events(denied), ['OPEN', 'DENIED']);
  const requested = desk.request(id);
  assert.equal(requested.state, 'REQUESTED');
  assert.equal(requested.queue.length, 1);
  assert.deepEqual(desk.request(id), requested);
  assert.deepEqual(desk.ingest(first), requested);
});

test('invalid corrections remain requested and do not consume a valid receipt', t => {
  const desk = memory(t);
  const { id, record } = first;
  const { deliveryCase, envelope } = demo[id];
  desk.request(id);
  const status = clone(deliveryCase);
  status.observed.response.status = 500;
  const body = clone(deliveryCase);
  body.observed.response.body = 'tampered';
  const request = clone(deliveryCase);
  request.observed.request = {};
  const task = clone(deliveryCase);
  task.receipt.task = {};
  const role = clone(deliveryCase);
  role.receipt.agentA.role = 'worker';
  const buyer = clone(deliveryCase);
  buyer.receipt.agentA.id = second.mapping.buyer;
  const seller = clone(deliveryCase);
  seller.receipt.agentB.id = second.mapping.seller;
  const job = clone(deliveryCase);
  job.receipt.jobId = 'different-job';

  for (const [c, e] of [
    [status, envelope], [body, envelope], [request, envelope],
    [task, envelope], [role, envelope], [buyer, envelope],
    [seller, envelope], [job, envelope],
    [record.deliveryCase, envelope],
    [demo[second.id].deliveryCase, envelope],
    [deliveryCase, demo[second.id].envelope],
    [null, envelope]
  ]) {
    const before = desk.get(id);
    const result = desk.replace(id, c, e);
    assert.equal(result.state, 'REQUESTED');
    assert.equal(result.resolution, null);
    assert.equal(result.history.length, before.history.length + 1);
    assert.equal(events(result).at(-1), 'DENIED');
    assert.deepEqual(result.record, record);
  }
  assert.equal(desk.replace(id, deliveryCase, envelope).state, 'CLOSED');
});

test('all providers close on actual accepted evidence and replay exactly', t => {
  const desk = memory(t);
  for (const { id, mapping, record } of seed) {
    const { deliveryCase, envelope } = demo[id];
    desk.request(id);
    const reordered = Object.fromEntries(Object.entries(envelope).reverse());
    const closed = desk.replace(id, deliveryCase, reordered);
    assert.equal(closed.state, 'CLOSED');
    assert.deepEqual(closed.resolution, demo[id]);
    assert.deepEqual(closed.mapping, mapping);
    assert.deepEqual(closed.record, record);
    assert.deepEqual(events(closed), ['OPEN', 'REQUESTED', 'CLOSED']);
    assert.deepEqual(desk.replace(id, clone(deliveryCase), clone(envelope)), closed);
    assert.deepEqual(desk.request(id), closed);
    const denied = desk.replace(id, record.deliveryCase, envelope);
    assert.equal(denied.state, 'CLOSED');
    assert.deepEqual(denied.resolution, closed.resolution);
    assert.equal(events(denied).at(-1), 'DENIED');
  }
});

test('a claimed correction cannot close a second compatible obligation', t => {
  const other = clone(second);
  other.record.deliveryCase = clone(first.record.deliveryCase);
  for (const key of ['jobId', 'receiptId', 'buyer', 'seller'])
    other.mapping[key] = first.mapping[key];
  const desk = memory(t, [first]);
  desk.request(first.id);
  const correction = demo[first.id];
  desk.replace(first.id, correction.deliveryCase, correction.envelope);
  assert.throws(() => desk.ingest(other), /UNIQUE/);
  desk.ingest(second);
  desk.request(second.id);
  const result = desk.replace(second.id, correction.deliveryCase, second.record.envelope);
  assert.equal(result.state, 'REQUESTED');
  assert.equal(events(result).at(-1), 'DENIED');
});

test('restart without reseeding preserves owner, queue, claims and immutable audit', t => {
  const { dir, path } = databasePath();
  let desk = openDesk(path, seed);
  desk.request(first.id);
  desk.request(second.id);
  const correction = demo[first.id];
  desk.replace(first.id, correction.deliveryCase, correction.envelope);
  const before = desk.list();
  desk.close();

  const db = new DatabaseSync(path);
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM claims').get().n, 4);
    assert.equal(db.prepare('SELECT count(*) AS n FROM outbox').get().n, 2);
    const owners = db.prepare('SELECT owner FROM obligations').all();
    for (const { deliveryCase } of Object.values(demo))
      assert.equal(JSON.stringify(owners).includes(deliveryCase.receipt.receiptId), false);
    assert.throws(() => db.exec("UPDATE audit SET event='OPEN'"), /immutable/);
    assert.throws(() => db.exec('DELETE FROM audit'), /immutable/);
  } finally {
    db.close();
  }

  desk = openDesk(path);
  t.after(() => {
    desk.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  assert.deepEqual(desk.list(), before);
  assert.deepEqual(
    desk.replace(first.id, correction.deliveryCase, correction.envelope),
    before[0]
  );
  assert.equal(desk.get(second.id).state, 'REQUESTED');
  assert.equal(desk.get(third.id).state, 'OPEN');
});

test('new host import accepts a fresh signed pair under the fixed requirement', t => {
  const desk = memory(t, [first, second]);
  const fresh = generate();
  const row = fresh.seed[2];
  assert.notEqual(row.mapping.buyer, third.mapping.buyer);
  assert.notEqual(row.mapping.seller, third.mapping.seller);
  assert.deepEqual(
    row.record.deliveryCase.observed.request,
    third.record.deliveryCase.observed.request
  );
  assert.deepEqual(row.record.deliveryCase.receipt.task, third.record.deliveryCase.receipt.task);
  assert.equal(desk.ingest(row).state, 'OPEN');
  desk.request(row.id);
  const { deliveryCase, envelope } = fresh.demo[row.id];
  assert.equal(desk.replace(row.id, deliveryCase, envelope).state, 'CLOSED');
  const duplicate = clone(fresh.seed[0]);
  duplicate.id = 'fresh-identity-same-transaction';
  assert.throws(() => desk.ingest(duplicate), /UNIQUE/);
  assert.equal(desk.list().length, 3);
});
