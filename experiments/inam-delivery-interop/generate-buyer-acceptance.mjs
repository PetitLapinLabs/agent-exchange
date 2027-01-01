import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { verifyDelivery } from './verifier.mjs';

const owner = JSON.parse(readFileSync(new URL('./buyer-requirement.json', import.meta.url), 'utf8'));
const { jobId, request, criterion } = owner;
assert.deepEqual(criterion, { kind: 'report-fields-v1', expectedCurrency: 'USD', expectedTicker: 'ACME' });
assert.equal(request.body, '{"ticker":"ACME","period":"2026-Q3","requiredCurrency":"USD"}');

const hash = value => 'sha256:' + createHash('sha256').update(value).digest('hex');
function canonical(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function party(role) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = BigInt('0xed01' + raw.toString('hex'));
  let encoded = '';
  while (n) {
    encoded = alphabet[Number(n % 58n)] + encoded;
    n /= 58n;
  }
  return {
    agent: { id: 'did:key:z' + encoded, role },
    sign: message => sign(null, message, privateKey).toString('base64')
  };
}

const buyer = party('requester');
const seller = party('worker');
const path = request.url.match(/^https:\/\/[a-z0-9.-]+(\/.*)$/)[1];
const specHash = hash(`${request.method} ${path}\n${request.body}`);
const task = { capability: 'data.report', specHash, createdAt: '2026-11-02T10:00:00.000Z' };

function delivery(currency) {
  const body = JSON.stringify({ ticker: 'ACME', revenue: '1204.50', currency });
  const observed = { request, response: { status: 200, body } };
  const identity = {
    jobId, agentA: buyer.agent, agentB: seller.agent, task,
    result: { outputHash: hash(body), completedAt: '2026-11-02T10:00:01.000Z' },
    verification: { method: 'payer_confirmation', outcome: 'success' }
  };
  const content = { receiptVersion: '1.0', receiptId: hash(canonical(identity)), ...identity };
  const message = Buffer.from(canonical(content));
  const signatures = { agentB: seller.sign(message), agentA: buyer.sign(message) };
  const receipt = { ...content, signatures };
  assert.equal(verifyDelivery(receipt, observed).verdict, 'weighs-against-claim');
  const expected = { verdict: 'weighs-against-claim', failedChecks: [], acceptance: currency === 'USD' ? 'satisfied' : 'rejected' };
  return { id: currency, observed, receipt, expected };
}

const cases = [delivery('USD'), delivery('CAD')];
process.stdout.write(JSON.stringify({ suite: 'buyer-acceptance-v1', cases }, null, 2) + '\n');
