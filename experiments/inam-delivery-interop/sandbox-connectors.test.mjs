import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDesk } from './desk-store.mjs';
import { createSandboxTransport, stripeMetadata, rampRead, mockStripe } from './sandbox-connectors.mjs';

const data = JSON.parse(readFileSync(new URL('./desk-demo.json', import.meta.url), 'utf8'));
const key = 'sk_test_fixture';
function closed(id) {
  const desk = openDesk(':memory:', data.seed);
  try {
    desk.request(id);
    desk.replace(id, data.demo[id].deliveryCase, data.demo[id].envelope);
    return desk.get(id);
  } finally { desk.close(); }
}
const stripe = closed('stripe'), ramp = closed('ramp');
const su = `https://api.stripe.com/v1/issuing/transactions/${stripe.mapping.txn}`;
const ru = `https://demo-api.ramp.com/developer/v1/transactions/${ramp.mapping.txn}`;
const response = (url, body) => ({ status: 200, url, redirected: false, json: async () => body });
const post = { method: 'POST', body: new URLSearchParams([['metadata[cfa_case]', stripe.id]]),
  headers: { 'Idempotency-Key': 'a'.repeat(64) } };

test('replacement is distinct and persisted evidence passes without mutation', async () => {
  const before = structuredClone(stripe);
  assert.notEqual(stripe.mapping.receiptId, stripe.resolution.deliveryCase.receipt.receiptId);
  assert.deepEqual(stripe.resolution.envelope, data.demo.stripe.envelope);
  assert.deepEqual(await stripeMetadata(stripe, mockStripe(stripe.mapping)), { status: 'ACKNOWLEDGED' });
  assert.deepEqual(stripe, before);
});

test('Stripe fixed endpoint, strict transport and marker-only POST', async () => {
  const calls = [], mock = mockStripe(stripe.mapping);
  const transport = createSandboxTransport('stripe', key, async (url, options) => {
    calls.push({ url, ...options });
    return response(url, (await mock(url, options)).body);
  }, true);
  assert.deepEqual(await stripeMetadata(stripe, transport), { status: 'ACKNOWLEDGED' });
  assert.deepEqual(calls.map(c => [c.url, c.method]), [[su, 'GET'], [su, 'POST']]);
  for (const c of calls) {
    assert.equal(c.redirect, 'error');
    assert.ok(c.signal instanceof AbortSignal);
    assert.equal(c.headers.Authorization, `Bearer ${key}`);
  }
  assert.equal(calls[0].body, undefined);
  assert.deepEqual([...calls[1].body], [['metadata[cfa_case]', stripe.id]]);
  assert.match(calls[1].headers['Idempotency-Key'], /^[a-f0-9]{64}$/);
});

test('transport refuses live keys, malformed endpoints, unsafe POST and extra fields', async () => {
  let calls = 0;
  const fake = async () => { calls++; throw Error(); };
  assert.throws(() => createSandboxTransport('stripe', 'sk_live_fixture', fake));
  const read = createSandboxTransport('stripe', key, fake);
  const write = createSandboxTransport('stripe', key, fake, true);
  for (const url of [su + '/x', su + '?x', su + '#x', su + '%2Fx', su.replace('.com/', '.com.invalid/'), ru])
    await assert.rejects(read(url));
  await assert.rejects(read(su, post));
  await assert.rejects(write(su, { method: 'DELETE' }));
  await assert.rejects(write(su, { ...post, body: new URLSearchParams([...post.body, ['extra', 'x']]) }));
  await assert.rejects(createSandboxTransport('ramp', key, fake, true)(ru, post));
  assert.equal(calls, 0);
});

test('Stripe rejects mismatches and preserves existing markers without POST', async () => {
  for (const change of [{ livemode: true }, { livemode: 0 }, { livemode: undefined },
    { object: 'charge' }, { object: undefined }, { card: 'wrong' }, { id: 'wrong' },
    { amount: 0 }, { currency: 'cad' }, { dispute: 'dp_fixture' }, { type: 'refund' },
    { metadata: { cfa_case: 'other' } }, { metadata: { cfa_case: stripe.id } }]) {
    const methods = [], mock = mockStripe(stripe.mapping);
    const result = await stripeMetadata(stripe, async (url, options) => {
      methods.push(options.method);
      const res = await mock(url, options);
      return { ...res, body: { ...res.body, ...change } };
    });
    assert.deepEqual(methods, ['GET']);
    assert.deepEqual(result, { status: change.metadata?.cfa_case === stripe.id ? 'ACKNOWLEDGED' : 'REJECTED' });
  }
});

test('uncertain POST stops after two calls', async () => {
  const calls = [], mock = mockStripe(stripe.mapping);
  const result = await stripeMetadata(stripe, async (url, options) => {
    calls.push(options.method);
    if (options.method === 'POST') throw Error('timeout');
    return mock(url, options);
  });
  assert.deepEqual(result, { status: 'UNKNOWN' });
  assert.deepEqual(calls, ['GET', 'POST']);
});

test('OPEN, original receipt and lowercase mapping currency fail closed', async () => {
  const original = structuredClone(stripe);
  original.resolution.deliveryCase.receipt.receiptId = original.mapping.receiptId;
  for (const item of [{ ...stripe, state: 'OPEN' }, original,
    { ...stripe, mapping: { ...stripe.mapping, currency: 'usd' } }]) {
    const methods = [], mock = mockStripe(item.mapping);
    assert.deepEqual(await stripeMetadata(item, async (url, opts) => {
      methods.push(opts.method); return mock(url, opts);
    }), { status: 'REJECTED' });
    if (item.mapping.currency === 'USD') assert.deepEqual(methods, []);
    assert.ok(!methods.includes('POST'));
  }
});

test('Ramp reads only the fixed demo URL and rejects mismatched evidence', async () => {
  for (const mismatch of [false, true]) {
    const calls = [], body = structuredClone(ramp.resolution.envelope.body);
    if (mismatch) body.id = 'wrong';
    const transport = createSandboxTransport('ramp', key, async (url, opts) => {
      calls.push([url, opts.method, opts.redirect, opts.signal instanceof AbortSignal]);
      return response(url, body);
    });
    assert.deepEqual(await rampRead(ramp, transport), { status: mismatch ? 'REJECTED' : 'MATCH' });
    assert.deepEqual(calls, [[ru, 'GET', 'error', true]]);
  }
});
