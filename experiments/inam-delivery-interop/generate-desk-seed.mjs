import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture, evaluate } from './provider-evidence.mjs';

const generator = fileURLToPath(new URL('./generate-buyer-acceptance.mjs', import.meta.url));
const { mappings, records } = await fixture();
const seed = [];
const demo = {};
const buyers = new Set();
const sellers = new Set();

for (const index of [1, 3, 5]) {
  const { cases: [usd, cad] } = JSON.parse(
    execFileSync(process.execPath, [generator], { encoding: 'utf8' })
  );
  const { jobId, receiptId, agentA, agentB } = cad.receipt;
  const mapping = {
    ...mappings[index],
    jobId,
    receiptId,
    buyer: agentA.id,
    seller: agentB.id
  };
  const id = mapping.provider;
  const envelope = records[index].envelope;

  if (buyers.has(agentA.id) || sellers.has(agentB.id))
    throw new Error('Generator reused an identity');
  buyers.add(agentA.id);
  sellers.add(agentB.id);

  for (const [deliveryCase, expected] of [[cad, 'REJECTED'], [usd, 'ACCEPTED']]) {
    const result = evaluate(
      { ...mapping, receiptId: deliveryCase.receipt.receiptId },
      envelope,
      deliveryCase
    );
    if (result.transaction.verdict !== 'MATCH' ||
        result.delivery.verdict !== 'VERIFIED' ||
        result.buyer.verdict !== expected)
      throw new Error(`Unexpected ${id} evidence: ${JSON.stringify(result)}`);
  }

  seed.push({ id, mapping, record: { envelope, deliveryCase: cad } });
  demo[id] = { envelope, deliveryCase: usd };
}

process.stdout.write(JSON.stringify({ seed, demo }, null, 2) + '\n');
