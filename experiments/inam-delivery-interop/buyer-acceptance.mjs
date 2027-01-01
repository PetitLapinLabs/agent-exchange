import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verifyDelivery, checkAcceptance } from './verifier.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
export const owner = read('./buyer-requirement.json');
Object.freeze(owner.request);
Object.freeze(owner.criterion);
Object.freeze(owner);

const fixedRequest = {
  method: 'POST', url: 'https://api.seller.example/v1/report?id=42',
  body: '{"ticker":"ACME","period":"2026-Q3","requiredCurrency":"USD"}'
};
const fixedCriterion = { kind: 'report-fields-v1', expectedCurrency: 'USD', expectedTicker: 'ACME' };
const expected = Object.freeze({ USD: 'satisfied', CAD: 'rejected' });

export function measure({ receipt, observed }, requirement = owner) {
  const evidence = verifyDelivery(receipt, observed);
  assert.equal(requirement.jobId, 'http:buyer-acceptance-v1');
  assert.equal(receipt.jobId, requirement.jobId);
  assert.deepEqual(requirement.request, fixedRequest);
  assert.deepEqual(observed.request, requirement.request);
  assert.deepEqual(requirement.criterion, fixedCriterion);
  assert.equal(requirement.specifiedAt, '2026-11-02T09:59:00.000Z');
  assert.equal(receipt.task.createdAt, '2026-11-02T10:00:00.000Z');
  const acceptance = checkAcceptance(receipt, observed, requirement.criterion);
  return { evidence, acceptance };
}

export function run(vectors, labels = expected, print = console.log) {
  assert.equal(vectors.suite, 'buyer-acceptance-v1');
  const { cases } = vectors;
  assert.deepEqual(cases.map(c => c.id), ['USD', 'CAD']);
  const [a, b] = cases.map(c => c.receipt);
  for (const key of ['agentA', 'agentB', 'task', 'jobId']) assert.deepEqual(a[key], b[key]);
  const results = cases.map(c => measure(c));
  for (const [i, { evidence, acceptance }] of results.entries()) {
    const { id } = cases[i];
    const delivery = 'weighs-against-claim';
    print(`${id} delivery observed=${evidence.verdict} expected=${delivery}` +
      ` acceptance observed=${acceptance} expected=${labels[id]}`);
    assert.equal(evidence.verdict, delivery);
    assert.deepEqual(evidence.failedChecks, []);
    assert.deepEqual(evidence.checks, {
      receiptId: true, sellerSignature: true, buyerSignature: true,
      specHashMatchesObserved: true, outputHashMatchesObserved: true
    });
    assert.equal(acceptance, labels[id]);
    assert.deepEqual(cases[i].expected, { verdict: delivery, failedChecks: [], acceptance: expected[id] });
  }
  return results;
}

export const loadVectors = () => read('./buyer-acceptance-vectors.json');
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run(loadVectors());
