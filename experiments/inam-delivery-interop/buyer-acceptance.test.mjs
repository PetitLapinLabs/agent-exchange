import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAcceptance, verifyDelivery } from './verifier.mjs';
import { owner, loadVectors, measure, run } from './buyer-acceptance.mjs';

const quiet = () => {};
test('one fixed ACME/USD requirement, two authenticated alternatives', () => {
  const vectors = loadVectors();
  const results = run(vectors, undefined, quiet);
  assert.deepEqual(results.map(r => r.acceptance), ['satisfied', 'rejected']);
  assert.deepEqual(vectors.cases.map(c => JSON.parse(c.observed.response.body).currency), ['USD', 'CAD']);
  assert.ok(Object.isFrozen(owner.criterion));
  assert.equal(owner.criterion.expectedCurrency, 'USD');
});

test('tampered response', () => {
  const c = loadVectors().cases[0];
  c.observed.response.body = c.observed.response.body.replace('USD', 'CAD');
  const { evidence, acceptance } = measure(c);
  assert.equal(evidence.verdict, 'not-these-bytes');
  assert.equal(acceptance, 'not-measured');
});

test('missing buyer signature', () => {
  const c = loadVectors().cases[0];
  delete c.receipt.signatures.agentA;
  const { evidence, acceptance } = measure(c);
  assert.equal(evidence.verdict, 'decides-nothing');
  assert.equal(acceptance, 'not-measured');
});

test('substituted request or owner scope fails closed', () => {
  const c = loadVectors().cases[0];
  assert.throws(() => measure(c, { ...owner, jobId: 'other' }), assert.AssertionError);
  c.observed.request.body = c.observed.request.body.replace('USD', 'CAD');
  assert.equal(verifyDelivery(c.receipt, c.observed).verdict, 'not-these-bytes');
  assert.throws(() => measure(c), assert.AssertionError);
  assert.throws(() => measure(c, { ...owner, request: c.observed.request }), assert.AssertionError);
});

test('missing or substituted criterion cannot authorize acceptance', () => {
  const c = loadVectors().cases[1];
  assert.equal(checkAcceptance(c.receipt, c.observed, undefined), 'not-measured');
  assert.throws(() => measure(c, { ...owner, criterion: undefined }), assert.AssertionError);
  const criterion = { ...owner.criterion, expectedCurrency: 'CAD' };
  assert.throws(() => measure(c, { ...owner, criterion }), assert.AssertionError);
});

test('mutating an expected label changes the assertion, never the observation', () => {
  const vectors = loadVectors();
  const lines = [];
  assert.throws(() => run(vectors, { USD: 'satisfied', CAD: 'satisfied' },
    line => lines.push(line)), assert.AssertionError);
  assert.match(lines[1], /acceptance observed=rejected expected=satisfied/);
  assert.equal(measure(vectors.cases[1]).acceptance, 'rejected');
  const mutated = structuredClone(vectors.cases[1]);
  mutated.expected.acceptance = 'satisfied';
  assert.equal(measure(mutated).acceptance, 'rejected');
});
