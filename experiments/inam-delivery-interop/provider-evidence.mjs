import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadVectors, measure } from './buyer-acceptance.mjs';
import { verifyDelivery } from './verifier.mjs';

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const string = x => typeof x === 'string' && x.trim().length > 0;
const positive = x => Number.isSafeInteger(x) && x > 0;
const providers = ['brex', 'ramp', 'stripe'];
const links = ['jobId', 'receiptId', 'buyer', 'seller'];

function dimension() {
  const missing = [], wrong = [];
  function check(key, value, valid, expected) {
    if (value === undefined) missing.push(`${key}_MISSING`);
    else if (!valid(value) || (expected !== undefined && value !== expected))
      wrong.push(`${key}_MISMATCH`);
  }
  function result(yes, no) {
    return { verdict: wrong.length ? no : missing.length ? 'UNKNOWN' : yes,
      reasons: [...wrong, ...missing] };
  }
  return { check, result };
}

function date(x) {
  return typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) &&
    Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
}

function transaction(m, e, duplicate) {
  const { check, result } = dimension();
  check('OWNER_PROVIDER', m.provider, x => providers.includes(x));
  for (const k of ['account', 'txn', 'card']) check(`OWNER_${k}`, m[k], string);
  check('OWNER_AMOUNT', m.amountMinor, positive);
  check('OWNER_CURRENCY', m.currency, string, 'USD');
  check('PROVIDER', e.provider, x => providers.includes(x), m.provider);
  check('ACCOUNT', e.account, string, m.account);
  check('BODY', e.body, object);
  if (duplicate) check('DUPLICATE_TRANSACTION', false, Boolean);
  const b = e.body;
  function identity(t, card) {
    check('TRANSACTION_ID', t?.id, string, m.txn);
    check('CARD', card, string, m.card);
  }
  function money(key, amount, currency, stripe = false) {
    check(`${key}_AMOUNT`, amount, x => positive(stripe ? -x : x) &&
      typeof x === 'number', positive(m.amountMinor) ?
      (stripe ? -m.amountMinor : m.amountMinor) : undefined);
    check(`${key}_CURRENCY`, currency, string, stripe ? 'usd' : 'USD');
  }
  if (e.provider === 'brex') {
    check('ITEMS', b?.items, Array.isArray);
    if (Array.isArray(b?.items) && string(m.txn)) {
      const hits = b.items.filter(t => object(t) && t.id === m.txn);
      if (!hits.length && b.items.some(t => t?.id === undefined))
        check('TRANSACTION_ID', undefined, string);
      else check('EXACT_ITEM_COUNT', hits.length, x => x === 1);
      for (const t of hits) {
        identity(t, t.card_id);
        check('TYPE', t.type, string, 'PURCHASE');
        check('POSTED_DATE', t.posted_at_date, date);
        check('AMOUNT_OBJECT', t.amount, object);
        money('PURCHASE', t.amount?.amount, t.amount?.currency);
      }
    }
  } else if (e.provider === 'ramp') {
    identity(b, b?.card_id);
    check('STATE', b?.state, string, 'CLEARED');
    for (const k of ['entity_amount', 'merchant_amount']) {
      check(k, b?.[k], object);
      money(k, b?.[k]?.value, b?.[k]?.currency);
    }
    check('DISPUTES', b?.disputes, x => Array.isArray(x) && !x.length);
  } else if (e.provider === 'stripe') {
    identity(b, b?.card);
    check('OBJECT', b?.object, string, 'issuing.transaction');
    check('TYPE', b?.type, string, 'capture');
    money('CAPTURE', b?.amount, b?.currency, true);
    check('DISPUTE', b?.dispute, x => x === null);
    check('LIVEMODE', b?.livemode, x => x === false);
  }
  return result('MATCH', 'MISMATCH');
}

function binding(r) {
  return { jobId: r?.jobId, receiptId: r?.receiptId,
    buyer: r?.agentA?.id, seller: r?.agentB?.id };
}

export function evaluate(mapping, envelope, deliveryCase, duplicate = false) {
  const m = object(mapping) ? mapping : {};
  const e = object(envelope) ? envelope : {};
  const tx = transaction(m, e, duplicate);
  const d = dimension(), r = binding(deliveryCase?.receipt);
  for (const k of links) {
    d.check(`OWNER_${k}`, m[k], string);
    d.check(`RECEIPT_${k}`, r[k], string, m[k]);
  }
  d.check('OWNER_TENANT', m.tenant, string);
  d.check('ENVELOPE_TENANT', e.tenant, string, m.tenant);
  d.check('RESPONSE_STATUS', deliveryCase?.observed?.response?.status,
    x => x === 200);
  let evidence, acceptance = 'not-measured';
  if (object(deliveryCase)) {
    try {
      ({ evidence, acceptance } = measure(structuredClone(deliveryCase)));
    } catch {
      d.check('MEASUREMENT', undefined, Boolean);
      try {
        const { receipt, observed } = structuredClone(deliveryCase);
        evidence = verifyDelivery(receipt, observed);
      } catch {
        evidence = { verdict: 'invalid' };
      }
    }
  }
  switch (evidence?.verdict) {
    case 'weighs-against-claim':
      d.check('FAILED_CHECKS', evidence.failedChecks,
        x => Array.isArray(x) && x.length === 0);
      break;
    case 'not-these-bytes':
      d.check('DELIVERY_BYTES', false, Boolean);
      break;
    case 'invalid':
      d.check('INVALID_EVIDENCE', undefined, Boolean);
      break;
    case 'decides-nothing':
      d.check('INSUFFICIENT_EVIDENCE', undefined, Boolean);
      break;
    default:
      d.check('EVIDENCE', undefined, Boolean);
  }
  const delivery = d.result('VERIFIED', 'MISMATCH');
  const buyer = acceptance === 'rejected'
    ? { verdict: 'REJECTED', reasons: ['BUYER_PREDICATE_REJECTED'] }
    : acceptance === 'satisfied' && delivery.verdict === 'VERIFIED'
      ? { verdict: 'ACCEPTED', reasons: [] }
      : { verdict: 'UNKNOWN', reasons: [...delivery.reasons,
          ...(acceptance === 'satisfied' ? [] : ['BUYER_NOT_MEASURED'])] };
  return { transaction: tx, delivery, buyer };
}

export function batch(mappings, records) {
  if (!Array.isArray(mappings) || !Array.isArray(records) ||
      mappings.length !== records.length) throw new TypeError('Expected parallel arrays');
  const keys = mappings.map(m => [m?.provider, m?.account, m?.txn])
    .map(k => k.every(string) ? JSON.stringify(k) : null);
  const counts = new Map();
  for (const k of keys) if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  return records.map((r, i) => evaluate(mappings[i], r?.envelope,
    r?.deliveryCase, counts.get(keys[i]) > 1));
}

export async function fixture() {
  const vectors = await loadVectors();
  const cases = vectors.cases;
  const tenant = 'synthetic';
  const mappings = [], records = [];
  for (const provider of providers) {
    for (const [i, deliveryCase] of cases.entries()) {
      const r = binding(deliveryCase.receipt);
      if (!links.every(k => string(r?.[k]))) throw Error('Missing pinned receipt binding');
      const id = `demo-${provider}-${i}`, card = `card-${provider}`;
      const account = `account-${provider}`;
      const mapping = { provider, account, txn: id, card, currency: 'USD',
        amountMinor: 1250, ...r, tenant };
      mappings.push(mapping);
      const body = provider === 'brex' ? { items: [{ id, card_id: card,
        type: 'PURCHASE', posted_at_date: '2025-01-01',
        amount: { amount: 1250, currency: 'USD' } }] } :
        provider === 'ramp' ? { id, card_id: card, state: 'CLEARED', disputes: [],
          entity_amount: { value: 1250, currency: 'USD' },
          merchant_amount: { value: 1250, currency: 'USD' } } :
        { id, card, object: 'issuing.transaction', type: 'capture',
          amount: -1250, currency: 'usd', dispute: null, livemode: false };
      records.push({ envelope: { provider, account, tenant, body },
        deliveryCase: structuredClone(deliveryCase) });
    }
  }
  if (cases.length !== 2 || new Set(cases.map(c => c.id)).size !== 2 ||
      !cases.every(c => ['USD', 'CAD'].includes(c.id)))
    throw Error('Expected the pinned USD/CAD pair');
  return { mappings, records };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (![0, 2].includes(args.length)) throw Error('Expected zero or two JSON files');
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const { mappings, records } = args.length ?
    { mappings: read(args[0]), records: read(args[1]) } : await fixture();
  console.log(JSON.stringify(batch(mappings, records), null, 2));
}
