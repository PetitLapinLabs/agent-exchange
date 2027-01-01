import { DatabaseSync } from 'node:sqlite';
import { evaluate } from './provider-evidence.mjs';

const json = JSON.stringify;
const parse = JSON.parse;
const canonical = value => json(value, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    : v);
const same = (a, b) => canonical(a) === canonical(b);
const validId = v => typeof v === 'string' && v.trim().length > 0;
const keys = 'provider account txn card tenant currency amountMinor jobId receiptId buyer seller'.split(' ');
const verdict = (result, buyer) =>
  result.transaction.verdict === 'MATCH' &&
  result.delivery.verdict === 'VERIFIED' &&
  result.buyer.verdict === buyer;

function bound(m, c) {
  const r = c.receipt;
  return r.jobId === m.jobId &&
    r.agentA.id === m.buyer && r.agentA.role === 'requester' &&
    r.agentB.id === m.seller && r.agentB.role === 'worker';
}

export function openDesk(path, seed = []) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS obligations(
      id TEXT PRIMARY KEY NOT NULL, provider TEXT NOT NULL,
      account TEXT NOT NULL, txn TEXT NOT NULL, owner TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('OPEN','REQUESTED','CLOSED')),
      resolution TEXT, UNIQUE(provider,account,txn));
    CREATE TABLE IF NOT EXISTS claims(
      receiptId TEXT PRIMARY KEY NOT NULL,
      id TEXT NOT NULL REFERENCES obligations(id));
    CREATE TABLE IF NOT EXISTS outbox(
      correctionId TEXT PRIMARY KEY NOT NULL,
      id TEXT NOT NULL UNIQUE REFERENCES obligations(id));
    CREATE TABLE IF NOT EXISTS audit(
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL REFERENCES obligations(id),
      event TEXT NOT NULL CHECK(event IN ('OPEN','REQUESTED','DENIED','CLOSED')),
      reason TEXT,
      at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
    CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
      BEGIN SELECT RAISE(ABORT,'immutable audit'); END;
    CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
      BEGIN SELECT RAISE(ABORT,'immutable audit'); END;
  `);

  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args).map(r => ({ ...r }));
  const audit = (id, event, reason = null) =>
    run('INSERT INTO audit(id,event,reason) VALUES(?,?,?)', id, event, reason);
  const claimed = rid => one('SELECT id FROM claims WHERE receiptId=?', rid);
  const claim = (rid, id) => run('INSERT INTO claims VALUES(?,?)', rid, id);

  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function get(id) {
    const row = one('SELECT * FROM obligations WHERE id=?', id);
    if (!row) throw new Error('Unknown obligation');
    return {
      ...parse(row.owner), state: row.state, resolution: parse(row.resolution),
      history: all('SELECT seq,event,reason,at FROM audit WHERE id=? ORDER BY seq', id),
      queue: all('SELECT correctionId,id FROM outbox WHERE id=?', id)
    };
  }

  function insert(row) {
    const { id, mapping: m, record } = row;
    if (!validId(id) || !same(Object.keys(row).sort(), ['id', 'mapping', 'record']) ||
        !same(Object.keys(record).sort(), ['deliveryCase', 'envelope']) ||
        !same(Object.keys(m).sort(), [...keys].sort()) ||
        !keys.every(k => k === 'amountMinor' ? Number.isSafeInteger(m[k]) : validId(m[k])))
      throw new Error('Invalid owner mapping');
    const existing = one('SELECT owner FROM obligations WHERE id=?', id);
    if (existing) {
      if (!same(parse(existing.owner), row)) throw new Error('Duplicate obligation');
      return get(id);
    }
    const { envelope, deliveryCase: c } = record;
    if (!bound(m, c) || c.receipt.receiptId !== m.receiptId ||
        !verdict(evaluate(m, envelope, c), 'REJECTED'))
      throw new Error('Invalid initial evidence');
    run("INSERT INTO obligations VALUES(?,?,?,?,?,'OPEN',NULL)",
      id, m.provider, m.account, m.txn, json(row));
    claim(m.receiptId, id);
    audit(id, 'OPEN');
    return get(id);
  }

  function request(id) {
    return atomic(() => {
      const item = get(id);
      if (item.state !== 'OPEN') return item;
      run("UPDATE obligations SET state='REQUESTED' WHERE id=?", id);
      run('INSERT INTO outbox VALUES(?,?)', `correction:${id}`, id);
      audit(id, 'REQUESTED');
      return get(id);
    });
  }

  function replace(id, deliveryCase, envelope) {
    return atomic(() => {
      const { state, mapping, record, resolution } = get(id);
      const candidate = { envelope, deliveryCase };
      const deny = reason => {
        audit(id, 'DENIED', reason);
        return get(id);
      };
      if (state === 'CLOSED')
        return same(candidate, resolution) ? get(id) : deny('Already closed');
      if (state !== 'REQUESTED') return deny('Correction not requested');
      if (!same(envelope, record.envelope)) return deny('Transaction changed');
      let rid;
      try {
        const original = record.deliveryCase;
        rid = deliveryCase.receipt.receiptId;
        if (!validId(rid) || !bound(mapping, deliveryCase) ||
            !same(deliveryCase.receipt.task, original.receipt.task) ||
            !same(deliveryCase.observed.request, original.observed.request))
          return deny('Delivery binding changed');
      } catch {
        return deny('Malformed delivery');
      }
      if (claimed(rid)) return deny('Receipt already claimed');
      let result;
      try {
        result = evaluate({ ...mapping, receiptId: rid }, envelope, deliveryCase);
      } catch {
        return deny('Invalid evidence');
      }
      if (!verdict(result, 'ACCEPTED')) return deny('Evidence not accepted');
      claim(rid, id);
      run("UPDATE obligations SET state='CLOSED',resolution=? WHERE id=?", json(candidate), id);
      audit(id, 'CLOSED');
      return get(id);
    });
  }

  try {
    atomic(() => seed.forEach(insert));
  } catch (error) {
    db.close();
    throw error;
  }

  return {
    list: () => all('SELECT id FROM obligations ORDER BY rowid').map(({ id }) => get(id)),
    get, ingest: row => atomic(() => insert(row)), request, replace,
    close: () => db.close()
  };
}
