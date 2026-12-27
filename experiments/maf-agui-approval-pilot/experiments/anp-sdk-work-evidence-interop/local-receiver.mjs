// SPDX-License-Identifier: MIT
// Offline fixture construction adapted from the published atomic receiver test.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createDidWbaDocument, DidProfile, generateRfc9421OriginProof,
  parseImSignatureInput, VM_KEY_AUTH,
} from '@awiki/anp-typescript-sdk';
import {
  EXEC, RULE, authenticated, check, decode, encode, execution, hash,
  integer, parse, signed, tuple, wire,
} from '../anp-work-evidence-pilot/profile.mjs';
import { RECEIPT, receive } from './atomic-receiver.mjs';
import { verifyOriginBinding } from './origin-binding.mjs';

const configPath = join(process.cwd(), 'fixture.json');
const dbPath = join(process.cwd(), 'receiver.sqlite');
const pub = pair => pair.publicKey.export({ type: 'spki', format: 'pem' });
const priv = pair => pair.privateKey.export({ type: 'pkcs8', format: 'pem' });

function attachment(attachment_id, mime_type, bytes, object_uri) {
  return { attachment_id, mime_type, size: String(bytes.length),
    digest: { alg: 'sha-256', value_b64u: hash(bytes) },
    access_info: { object_uri }, encryption_info: { mode: 'none' } };
}

async function provision(now) {
  const worker = generateKeyPairSync('ed25519');
  const buyer = generateKeyPairSync('ed25519');
  const criterion = Buffer.from('Synthetic inventory sample: 17 blue tiles.\n');
  const artifact = Buffer.from('Synthetic inventory sample: 17 blue tiles.\n');
  const operation = `accept-${randomUUID()}`;
  const task = `sample-${randomUUID()}`;
  const nonce = `review-${randomUUID()}`;
  const { didDocument: doc, keys } = await createDidWbaDocument('sender.example', {
    didProfile: DidProfile.E1, pathSegments: ['sender'], enableE2ee: false,
  });
  const auth = doc.authentication[0];
  const keyId = typeof auth === 'string' ? auth : auth.id;
  const key = keys[keyId.slice(doc.id.length + 1)] ?? keys[VM_KEY_AUTH];
  check(key?.privateKeyPem, 'missing origin key');
  const local = attachment('artifact', 'text/plain', artifact, 'https://fixtures.invalid/artifact');
  const expectedExecution = [EXEC, 'worker-1', task, 1, 'mandate-1', operation,
    RULE, hash(criterion), 'message-1', local];
  const origin = {
    didDocument: doc, senderDid: doc.id, recipientDid: 'did:wba:buyer.example',
    messageId: 'message-1', operationId: operation, artifactId: 'artifact', envelopeId: 'execution',
    artifactUri: 'https://objects.example/work/artifact.txt',
    envelopeUri: 'https://objects.example/work/execution.json',
    workerPem: pub(worker), expectedExecution,
  };
  const policy = wire([origin, 'buyer-1', pub(buyer), encode(criterion), now - 30, now + 100, false]);
  const envelope = wire(signed(expectedExecution, worker.privateKey));
  const method = 'direct.send';
  const meta = {
    profile: 'anp.direct.base.v1', security_profile: 'transport-protected',
    sender_did: doc.id, target: { kind: 'agent', did: origin.recipientDid },
    operation_id: operation, message_id: origin.messageId,
    created_at: new Date(now * 1000).toISOString(),
    content_type: 'application/anp-attachment-manifest+json',
  };
  const body = { payload: { attachments: [
    attachment('artifact', 'text/plain', artifact, origin.artifactUri),
    attachment('execution', 'application/json', envelope, origin.envelopeUri),
  ] } };
  const origin_proof = await generateRfc9421OriginProof(method, meta, body,
    key.privateKeyPem, keyId, { created: now - 10, expires: now + 60, nonce });
  const packet = wire({ method, meta, body, origin_proof });
  check(await verifyOriginBinding(packet, artifact, envelope, origin, now) === true);
  const config = wire([now, encode(policy), priv(buyer), encode(packet), encode(artifact),
    encode(envelope), keyId, nonce]);
  writeFileSync(configPath, config, { flag: 'wx', mode: 0o600, flush: true });
  return {
    proposal: {
      operation: 'accept_synthetic_evidence', operation_id: operation, work_id: task,
      artifact: artifact.toString('utf8'), artifact_hash: hash(artifact), nonce,
      policy_digest: hash(policy),
    },
    expires: now + 60, config_digest: hash(config),
  };
}

function load(pin) {
  const bytes = readFileSync(configPath);
  check(hash(bytes) === pin, 'changed host fixture');
  const [issued, policy64, privatePem, packet64, artifact64, envelope64, keyId, nonce] =
    tuple(parse(bytes), 8);
  integer(issued);
  const policy = decode(policy64);
  const packet = decode(packet64);
  const artifact = decode(artifact64);
  const envelope = decode(envelope64);
  const [origin, buyer, buyerPem, criterion, start, end, revoked] = tuple(parse(policy), 7);
  const expected = execution(origin.expectedExecution);
  check(start === issued - 30 && end === issued + 100 && revoked === false);
  check(buyer === 'buyer-1' && buyer !== expected[1] && buyerPem !== origin.workerPem);
  check(origin.operationId === expected[5] && origin.messageId === expected[8]);
  check(origin.artifactId === expected[9].attachment_id);
  check(artifact.equals(decode(criterion)) && hash(artifact) === expected[7]);
  const proof = parse(packet).origin_proof;
  const names = ['signatureInput', 'signature_input'].filter(k => Object.hasOwn(proof, k));
  check(names.length === 1 && typeof proof[names[0]] === 'string');
  const input = parseImSignatureInput(proof[names[0]]);
  check(input.keyid === keyId && input.nonce === nonce);
  check(input.created === issued - 10 && input.expires === issued + 60);
  return { issued, policy, privatePem, packet, artifact, envelope, origin, buyer, buyerPem,
    expected, keyId, nonce, start, end, pin };
}

function verifyReceipt(bytes, f, sentAt) {
  const s = authenticated(parse(bytes), f.buyerPem, x => tuple(x, 16));
  const expected = [RECEIPT, f.buyer, f.origin.senderDid, f.origin.operationId,
    f.expected[2], f.expected[3], hash(f.packet), hash(f.artifact), hash(f.envelope),
    hash(f.policy), f.keyId, f.nonce, f.issued - 10, f.issued + 60, 'accepted', sentAt];
  check(wire(s).equals(wire(expected)), 'receipt binding mismatch');
  return { receipt: encode(bytes), config_digest: f.pin, verified_at: sentAt };
}

async function inspect(f, sentAt) {
  // This function has no receive call, write transaction, or retry path.
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let row;
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=3000;');
    const records = db.prepare('SELECT * FROM atomic_receipts LIMIT 2').all();
    check(records.length === 1, 'missing or ambiguous receipt');
    [row] = records;
    check(row.operation === f.origin.operationId && row.task === f.expected[2]);
    check(row.attempt === f.expected[3] && row.sender === f.origin.senderDid);
    check(row.nonce === f.nonce && row.verified_at === sentAt);
    check(row.packet_digest === hash(f.packet) && row.artifact_digest === hash(f.artifact));
    check(row.envelope_digest === hash(f.envelope) && row.policy_digest === hash(f.policy));
    check(row.receipt instanceof Uint8Array && row.receipt.length <= 1048576);
    row.receipt = Buffer.from(row.receipt);
  } finally {
    db.close();
  }
  check(await verifyOriginBinding(f.packet, f.artifact, f.envelope, f.origin, sentAt) === true);
  return verifyReceipt(row.receipt, f, sentAt);
}

async function main() {
  const input = readFileSync(0);
  check(input.length <= 4096);
  const [action, now, pin, sentAt] = tuple(parse(input), 4);
  integer(now);
  if (action === 'provision') {
    check(pin === '' && sentAt === null);
    return provision(now);
  }
  check(['submit', 'crash-after-commit', 'inspect'].includes(action));
  const f = load(pin);
  integer(sentAt);
  check(f.issued <= sentAt && sentAt < f.issued + 60 && sentAt <= now);
  check(f.start <= sentAt && sentAt < f.end);
  if (action === 'inspect') return inspect(f, sentAt);
  check(now === sentAt);
  const fault = action === 'crash-after-commit' ? 'after-commit' : undefined;
  const receipt = await receive(dbPath, f.policy, f.privatePem, f.packet,
    f.artifact, f.envelope, now, fault);
  const verified = verifyReceipt(receipt, f, sentAt);
  const stored = await inspect(f, sentAt);
  check(stored.receipt === verified.receipt, 'persisted response mismatch');
  return verified;
}

try {
  process.stdout.write(wire(await main()));
} catch {
  process.exitCode = 1;
}
