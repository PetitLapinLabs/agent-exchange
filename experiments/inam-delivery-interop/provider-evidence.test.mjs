import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, evaluate, batch } from './provider-evidence.mjs';

const { mappings, records } = await fixture();

function sample(i = 0) {
  const m = structuredClone(mappings[i]);
  const { envelope: e, deliveryCase: c } = structuredClone(records[i]);
  return { m, e, c, run: () => evaluate(m, e, c) };
}

test('three providers, two actual deliveries, fixed USD purchase', () => {
  const before = structuredClone({ mappings, records });
  const results = batch(mappings, records);
  assert.equal(results.length, 6);
  assert.equal(new Set(mappings.map(m => m.txn)).size, 6);
  for (const [i, result] of results.entries()) {
    assert.equal(mappings[i].amountMinor, 1250);
    assert.equal(mappings[i].currency, 'USD');
    assert.equal(result.transaction.verdict, 'MATCH');
    assert.equal(result.delivery.verdict, 'VERIFIED');
    const { envelope, deliveryCase } = records[i];
    assert.equal(mappings[i].tenant, 'synthetic');
    assert.equal(envelope.tenant, mappings[i].tenant);
    assert.equal(mappings[i].buyer, deliveryCase.receipt.agentA.id);
    assert.equal(mappings[i].seller, deliveryCase.receipt.agentB.id);
    assert.equal(mappings[i].jobId, deliveryCase.receipt.jobId);
    assert.equal(mappings[i].receiptId, deliveryCase.receipt.receiptId);
    assert.equal(deliveryCase.observed.response.status, 200);
    assert.equal(result.buyer.verdict,
      deliveryCase.id === 'USD' ? 'ACCEPTED' : 'REJECTED');
  }
  assert.deepEqual({ mappings, records }, before);
});

test('known mismatches survive missing evidence', () => {
  const { m, e, run } = sample();
  delete e.account;
  e.body.items[0].card_id = 'wrong';
  const t = run().transaction;
  assert.equal(t.verdict, 'MISMATCH');
  assert.ok(t.reasons.includes('ACCOUNT_MISSING'));
  assert.ok(t.reasons.includes('CARD_MISMATCH'));
  delete e.body;
  m.receiptId = 'wrong';
  assert.equal(run().transaction.verdict, 'UNKNOWN');
  assert.equal(run().delivery.verdict, 'MISMATCH');
});

const usd = records.findIndex(r => r.deliveryCase.id === 'USD');
const cad = records.findIndex(r => r.deliveryCase.id === 'CAD');

test('owner bindings cannot be replaced by submitted identity', () => {
  for (const k of ['buyer', 'seller', 'jobId', 'receiptId']) {
    const { m, run } = sample(usd);
    m[k] = 'wrong';
    const result = run();
    assert.equal(result.delivery.verdict, 'MISMATCH');
    assert.equal(result.buyer.verdict, 'UNKNOWN');
  }
});

test('tenant is independently scoped by the envelope', () => {
  const { e, run } = sample(usd);
  e.tenant = 'wrong';
  assert.equal(run().delivery.verdict, 'MISMATCH');
  assert.equal(run().buyer.verdict, 'UNKNOWN');
  delete e.tenant;
  assert.equal(run().delivery.verdict, 'UNKNOWN');
  assert.equal(run().buyer.verdict, 'UNKNOWN');
});

test('unsigned response status must be exactly 200', () => {
  const { c, run } = sample(usd);
  for (const status of [201, 500, '200']) {
    c.observed.response.status = status;
    const result = run();
    assert.equal(result.delivery.verdict, 'MISMATCH');
    assert.ok(result.delivery.reasons.includes('RESPONSE_STATUS_MISMATCH'));
    assert.equal(result.buyer.verdict, 'UNKNOWN');
  }
  delete c.observed.response.status;
  assert.equal(run().delivery.verdict, 'UNKNOWN');
  assert.equal(run().buyer.verdict, 'UNKNOWN');
});

test('transaction mismatch survives absent delivery', () => {
  const { m, e } = sample(usd);
  e.account = 'wrong';
  const result = evaluate(m, e, null);
  assert.equal(result.transaction.verdict, 'MISMATCH');
  assert.ok(result.transaction.reasons.includes('ACCOUNT_MISMATCH'));
  assert.equal(result.delivery.verdict, 'UNKNOWN');
  assert.equal(result.buyer.verdict, 'UNKNOWN');
});

test('actual criterion rejection survives missing transaction', () => {
  const { e, run } = sample(cad);
  delete e.body;
  const result = run();
  assert.equal(result.transaction.verdict, 'UNKNOWN');
  assert.equal(result.delivery.verdict, 'VERIFIED');
  assert.equal(result.buyer.verdict, 'REJECTED');
});

test('changed response bytes cannot certify delivery', () => {
  const { c, run } = sample(usd);
  c.observed.response.body = 'different bytes';
  const result = run();
  assert.notEqual(result.delivery.verdict, 'VERIFIED');
  assert.notEqual(result.buyer.verdict, 'ACCEPTED');
});

test('missing receipt cannot certify delivery or acceptance', () => {
  const { c, run } = sample(usd);
  delete c.receipt;
  const result = run();
  assert.equal(result.delivery.verdict, 'UNKNOWN');
  assert.equal(result.buyer.verdict, 'UNKNOWN');
});

for (const [i, changes] of [
  [0, [
    b => b.items[0].type = 'REFUND',
    b => b.items[0].posted_at_date = '2025-02-29',
    b => b.items[0].amount.amount = -1250,
    b => b.items[0].amount.amount = '1250',
    b => b.items.push(structuredClone(b.items[0]))
  ]],
  [2, [
    b => b.state = 'PENDING',
    b => b.entity_amount.value = 1251,
    b => b.merchant_amount.value = -1250,
    b => b.merchant_amount.currency = 'CAD',
    b => b.disputes.push({})
  ]],
  [4, [
    b => b.type = 'refund',
    b => b.amount = 1250,
    b => b.amount = -1251,
    b => b.currency = 'USD',
    b => b.livemode = true,
    b => b.dispute = 'dispute'
  ]]
]) {
  test(`${mappings[i].provider} rejects invalid provider facts`, () => {
    for (const change of changes) {
      const { e, run } = sample(i);
      change(e.body);
      assert.equal(run().transaction.verdict, 'MISMATCH');
    }
  });
}

test('missing required field is unknown', () => {
  const { e, run } = sample(4);
  delete e.body.dispute;
  assert.equal(run().transaction.verdict, 'UNKNOWN');
});

test('duplicate tuple invalidates both rows and lengths must agree', () => {
  const results = batch([mappings[0], mappings[0]], [records[0], records[0]]);
  for (const r of results) {
    assert.equal(r.transaction.verdict, 'MISMATCH');
    assert.ok(r.transaction.reasons.includes('DUPLICATE_TRANSACTION_MISMATCH'));
  }
  assert.throws(() => batch(mappings, []), TypeError);
});
