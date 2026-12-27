// Legacy synthetic x402 authority. Preserve the original root framing,
// projections, validation rules and digest bytes for existing anchors.
import { createHash } from 'node:crypto';
import {
  createLegacyX402AnchorProtocol, textColumn, decode, frame
} from './owner-anchor-core.mjs';

export function createAnchorProtocol({
  schema, open, close, transaction, requireValue, identifier, digest,
  commitment, record, hex, ZERO, STATES, MAX_EVENTS, MAX_OPERATIONS
}) {
  function root(db, ctx, rows) {
    const hash = createHash('sha256');
    frame(hash, ['synthetic-x402/global-authority/v1']);
    frame(hash, ['schema-version', 1,
      db.prepare('PRAGMA schema_version').get().schema_version]);
    for (const row of rows) frame(hash, ['schema', ...row]);
    frame(hash, ['identity', 1, 1, ctx.authorityId, ctx.generation]);

    // Scan bounded table rows directly. Sort only bounded, validated keys
    // in JS. No SQL sort or aggregate over an unbounded authority table.
    const operations = new Map();
    for (const row of db.prepare(`
      SELECT ${textColumn('operation_id')},${textColumn('binding', 71)},
        ${textColumn('state', 16)},${textColumn('head', 71)},seq
      FROM operations NOT INDEXED LIMIT ${MAX_OPERATIONS + 1}
    `).iterate()) {
      const id = identifier(decode(row.operation_id));
      const state = decode(row.state);
      requireValue(operations.size < MAX_OPERATIONS && !operations.has(id) &&
        STATES.has(state) && Number.isSafeInteger(row.seq) &&
        row.seq >= 1 && row.seq <= MAX_EVENTS, 'Invalid authority operation');
      operations.set(id, {
        binding: digest(decode(row.binding)), state,
        head: digest(decode(row.head)), seq: row.seq,
        claim: null, audit: new Map()
      });
    }

    const unique = [new Set(), new Set(), new Set()];
    let claims = 0;
    for (const row of db.prepare(`
      SELECT ${textColumn('operation_id')},${textColumn('binding', 71)},
        ${textColumn('logical_credit', 71)},${textColumn('source_event', 71)},
        ${textColumn('source_receipt', 71)}
      FROM credit_claims NOT INDEXED LIMIT ${MAX_OPERATIONS + 1}
    `).iterate()) {
      const id = identifier(decode(row.operation_id));
      const op = operations.get(id);
      const binding = digest(decode(row.binding));
      requireValue(++claims <= MAX_OPERATIONS && op && !op.claim &&
        binding === op.binding && op.state !== 'READY',
      'Global credit claim mismatch');
      const values = [row.logical_credit, row.source_event, row.source_receipt]
        .map(value => digest(decode(value)));
      for (const [index, value] of values.entries()) {
        requireValue(!unique[index].has(value), 'Duplicate credit claim');
        unique[index].add(value);
      }
      op.claim = [binding, ...values];
    }

    // Keep only bounded record commitments and headers in memory. The
    // record commitment includes every ciphertext byte, nonce and tag.
    let audits = 0;
    for (const row of db.prepare(`
      SELECT ${textColumn('operation_id')},seq,
        ${textColumn('prev_digest', 71)},${textColumn('nonce', 24)},
        ${textColumn('ciphertext', 8192)},${textColumn('tag', 32)}
      FROM audit NOT INDEXED LIMIT ${MAX_OPERATIONS * MAX_EVENTS + 1}
    `).iterate()) {
      const id = identifier(decode(row.operation_id));
      const op = operations.get(id);
      requireValue(++audits <= MAX_OPERATIONS * MAX_EVENTS &&
        op && Number.isSafeInteger(row.seq) && row.seq >= 1 &&
        row.seq <= op.seq && !op.audit.has(row.seq),
      'Invalid global audit sequence');
      const entry = {
        seq: row.seq, prev_digest: digest(decode(row.prev_digest)),
        nonce: decode(row.nonce), ciphertext: decode(row.ciphertext),
        tag: decode(row.tag)
      };
      hex(entry.nonce, 12);
      hex(entry.tag, 16);
      requireValue(entry.ciphertext.length >= 2 &&
        entry.ciphertext.length % 2 === 0);
      hex(entry.ciphertext, entry.ciphertext.length / 2);
      const head = commitment(record({ operationCommitment: commitment(id) },
        entry));
      op.audit.set(row.seq, [entry.prev_digest, entry.nonce, head]);
    }

    requireValue(!db.prepare('PRAGMA foreign_key_check').get(),
      'Authority foreign key mismatch');
    for (const id of [...operations.keys()].sort()) {
      const op = operations.get(id);
      requireValue(op.audit.size === op.seq &&
        (op.state === 'QUARANTINED' ||
          Boolean(op.claim) === (op.state !== 'READY')) &&
        (op.state !== 'READY' || op.seq === 1) &&
        (op.state !== 'RESERVED' || op.seq === 2) &&
        (!['CREATED', 'UNKNOWN'].includes(op.state) || op.seq === 3) &&
        (op.state !== 'QUARANTINED' || op.seq === (op.claim ? 3 : 2)),
      'Global operation state mismatch');
      frame(hash, ['operation', id, op.binding, op.state, op.head, op.seq]);
      if (op.claim) frame(hash, ['claim', id, ...op.claim]);
      let head = ZERO;
      const nonces = new Set();
      for (let seq = 1; seq <= op.seq; seq++) {
        const entry = op.audit.get(seq);
        requireValue(entry && entry[0] === head && !nonces.has(entry[1]),
          'Global audit chain mismatch');
        nonces.add(entry[1]);
        head = entry[2];
        frame(hash, ['audit-record-v1', id, seq, ...entry]);
      }
      requireValue(head === op.head, 'Global audit head mismatch');
    }
    return 'sha256:' + hash.digest('hex');
  }

  return createLegacyX402AnchorProtocol({
    schema, open, close, transaction, requireValue, digest, root
  });
}
