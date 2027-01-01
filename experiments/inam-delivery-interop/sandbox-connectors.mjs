import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { evaluate } from './provider-evidence.mjs';

const STRIPE = 'https://api.stripe.com/v1/issuing/transactions/';
const RAMP = 'https://demo-api.ramp.com/developer/v1/transactions/';
const VERSION = '2026-12-16.endive';
const safe = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(s);
function check(ok) { if (!ok) throw new Error('Sandbox validation failed'); }
function endpoint(provider, id) {
  check(safe(id) && (provider === 'stripe' || provider === 'ramp'));
  return (provider === 'stripe' ? STRIPE : RAMP) + id;
}
function marker(id) { return new URLSearchParams([['metadata[cfa_case]', id]]); }
function verify(item, provider) {
  const m = item?.mapping, r = item?.resolution, e = r?.envelope;
  check(item?.state === 'CLOSED' && safe(item.id) && m?.provider === provider && safe(m.txn));
  check(item.record);
  const initial = evaluate(m, item.record.envelope, item.record.deliveryCase);
  check(initial.transaction.verdict === 'MATCH' && initial.delivery.verdict === 'VERIFIED' && initial.buyer.verdict === 'REJECTED');
  check(isDeepStrictEqual(item.record.envelope, e));
  check(isDeepStrictEqual(item.record.deliveryCase.receipt.task, r.deliveryCase.receipt.task) && isDeepStrictEqual(item.record.deliveryCase.observed.request, r.deliveryCase.observed.request));
  check(e?.provider === provider && m.account && m.tenant && e.account === m.account && e.tenant === m.tenant);
  const receiptId = r.deliveryCase?.receipt?.receiptId;
  check(receiptId && m.receiptId && receiptId !== m.receiptId);
  const projected = { ...m, receiptId };
  const v = evaluate(projected, e, r.deliveryCase);
  check(v?.transaction?.verdict === 'MATCH' && v.delivery?.verdict === 'VERIFIED' && v.buyer?.verdict === 'ACCEPTED');
  return projected;
}
export function createSandboxTransport(provider, credential, fetchImpl = fetch, allowWrite = false) {
  const stripe = provider === 'stripe';
  check(typeof credential === 'string' && (stripe ? /^(sk|rk)_test_[A-Za-z0-9]+$/.test(credential)
    : provider === 'ramp' && /^[\x21-\x7e]+$/.test(credential) && !/^(sk|rk)_live_/.test(credential)));
  return async (url, { method = 'GET', body, headers = {} } = {}) => {
    try {
      check(typeof url === 'string' && url === endpoint(provider, url.split('/').pop()));
      const h = { Authorization: `Bearer ${credential}` };
      if (stripe) h['Stripe-Version'] = VERSION;
      let payload;
      if (method === 'POST') {
        check(allowWrite === true && stripe && body instanceof URLSearchParams);
        const id = body.get('metadata[cfa_case]'), key = headers['Idempotency-Key'];
        check(safe(id) && body.toString() === marker(id).toString() && /^[a-f0-9]{64}$/.test(key));
        h['Idempotency-Key'] = key;
        payload = marker(id);
      } else check(method === 'GET' && body === undefined);
      const res = await fetchImpl(url, { method, headers: h, body: payload, redirect: 'error', signal: AbortSignal.timeout(8000) });
      check(res.status === 200 && res.url === url && !res.redirected);
      return { status: 200, url, body: await res.json() };
    } catch { throw new Error('Sandbox request failed'); }
  };
}
async function request(transport, url, options) {
  const res = await transport(url, options);
  check(res?.status === 200 && res.url === url && res.body && typeof res.body === 'object');
  return res.body;
}
function stripeCheck(t, m) {
  check(t.object === 'issuing.transaction' && t.id === m.txn && safe(m.card) && t.card === m.card && t.type === 'capture');
  check(Number.isSafeInteger(m.amountMinor) && m.amountMinor > 0 && t.amount === -m.amountMinor);
  check(m.currency === 'USD' && t.currency === 'usd' && t.livemode === false && t.dispute === null);
  check(t.metadata && typeof t.metadata === 'object' && !Array.isArray(t.metadata));
}
export async function stripeMetadata(item, transport) {
  let posted = false;
  try {
    const m = verify(item, 'stripe'), url = endpoint('stripe', m.txn);
    const t = await request(transport, url, { method: 'GET' });
    stripeCheck(t, m);
    if (t.metadata.cfa_case === item.id) return { status: 'ACKNOWLEDGED' };
    check(!Object.hasOwn(t.metadata, 'cfa_case'));
    const scope = [VERSION, 'cfa_case', m.provider, m.account, m.tenant, m.txn, item.id];
    const key = createHash('sha256').update(JSON.stringify(scope)).digest('hex');
    posted = true;
    const ack = await request(transport, url, { method: 'POST', body: marker(item.id), headers: { 'Idempotency-Key': key } });
    stripeCheck(ack, m);
    check(ack.metadata.cfa_case === item.id);
    return { status: 'ACKNOWLEDGED' };
  } catch { return { status: posted ? 'UNKNOWN' : 'REJECTED' }; }
}
export async function rampRead(item, transport) {
  try {
    const m = verify(item, 'ramp'), url = endpoint('ramp', m.txn);
    const body = await request(transport, url, { method: 'GET' });
    check(body.id === m.txn);
    const v = evaluate(m, { ...item.resolution.envelope, body }, item.resolution.deliveryCase);
    check(v?.transaction?.verdict === 'MATCH');
    return { status: 'MATCH' };
  } catch { return { status: 'REJECTED' }; }
}
export function mockStripe(m) {
  const metadata = {};
  return async (url, { method, body }) => {
    check(url === endpoint('stripe', m.txn) && ['GET', 'POST'].includes(method));
    if (method === 'POST') metadata.cfa_case = body.get('metadata[cfa_case]');
    return { status: 200, url, body: { object: 'issuing.transaction', id: m.txn, card: m.card, type: 'capture', amount: -m.amountMinor, currency: 'usd', livemode: false, dispute: null, metadata: { ...metadata } } };
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [cmd, d, file, i, id, flag, ...rest] = process.argv.slice(2), stripe = cmd === 'stripe-metadata-demo';
    check((stripe || cmd === 'ramp-read-demo') && d === '--db' && file && i === '--id' && safe(id) && !rest.length);
    check(flag === undefined || flag === (stripe ? '--sandbox-write' : '--sandbox-read'));
    const db = new DatabaseSync(file, { readOnly: true });
    let row;
    try { row = db.prepare('SELECT owner,state,resolution FROM obligations WHERE id=?').get(id); } finally { db.close(); }
    const owner = JSON.parse(row.owner), item = { ...owner, id, state: row.state, resolution: JSON.parse(row.resolution) };
    const transport = flag ? createSandboxTransport(stripe ? 'stripe' : 'ramp', stripe ? process.env.STRIPE_TEST_KEY : process.env.RAMP_SANDBOX_TOKEN, fetch, flag === '--sandbox-write')
      : stripe ? mockStripe(item.mapping) : async url => ({ status: 200, url, body: item.resolution.envelope.body });
    const result = await (stripe ? stripeMetadata : rampRead)(item, transport);
    console.log(JSON.stringify({ mode: flag ? 'sandbox' : 'mock', ...result }));
    if (['REJECTED', 'UNKNOWN'].includes(result.status)) process.exitCode = 1;
  } catch { console.error('Sandbox operation failed'); process.exitCode = 1; }
}