import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createDomainAnchorProtocol } from './owner-anchor-core.mjs';
import { createAnchorProtocol } from './global-anchor.mjs';

const SCHEMA = `
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
`;

function requireValue(value, message = 'Invalid value') {
  if (!value) throw new Error(message);
}

function open(path, readOnly) {
  const db = new DatabaseSync(path, { readOnly });
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;');
    if (!readOnly) db.exec('PRAGMA synchronous=FULL;');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function close(db) {
  db?.close();
}

function transaction(db, action, immediate = true) {
  db.exec(immediate ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function sha256(text) {
  return 'sha256:' + createHash('sha256').update(text).digest('hex');
}

function eventRoot(db) {
  const rows = db.prepare(`
    SELECT id,hex(CAST(value AS BLOB)) AS bytes
    FROM events NOT INDEXED ORDER BY id LIMIT 17
  `).all();
  requireValue(rows.length <= 16, 'Too many fixture events');
  return sha256(JSON.stringify(rows.map(row => [row.id, row.bytes])));
}

function options(overrides = {}) {
  return {
    domain: 'fixture.alpha', version: 1, schema: SCHEMA,
    domainRoot: eventRoot, open, close, transaction, requireValue,
    ...overrides
  };
}

function context(t) {
  const root = realpathSync(tmpdir());
  const directory = resolve(mkdtempSync(join(root, 'owner-anchor-')));
  const name = basename(directory);
  const created = lstatSync(directory, { bigint: true });
  const path = join(directory, 'authority.sqlite');
  let db;
  t.after(() => {
    close(db);
    const current = lstatSync(directory, { bigint: true });
    requireValue(dirname(directory) === root && /^owner-anchor-[a-zA-Z0-9]{6}$/.test(name) &&
      current.isDirectory() && !current.isSymbolicLink() &&
      current.dev === created.dev && current.ino === created.ino &&
      realpathSync(directory) === directory, 'Unsafe fixture cleanup target');
    rmSync(directory, { recursive: true });
  });
  return {
    path,
    openAuthority() {
      return db ??= open(path, false);
    },
    anchorPath: join(directory, 'anchor.sqlite'),
    authorityId: 'fixture-owner', generation: 7
  };
}

function fixture(t, overrides = {}) {
  const ctx = context(t);
  const protocol = createDomainAnchorProtocol(options(overrides));
  protocol.initialize(ctx);
  const db = ctx.openAuthority();
  return { protocol, ctx, db };
}

function withAnchor(ctx, action, readOnly = true) {
  const db = open(ctx.anchorPath, readOnly);
  try {
    return action(db);
  } finally {
    close(db);
  }
}

function anchorRow(ctx) {
  return withAnchor(ctx, db => db.prepare('SELECT * FROM owner_anchor').get());
}

function insert(db) {
  return db.prepare('INSERT INTO events VALUES(?,?)').run(1, 'one').changes;
}

function count(db) {
  return db.prepare('SELECT count(*) AS n FROM events').get().n;
}

function forbidden() {
  assert.fail('Action must not be admitted');
}

test('initialize, write one event, read committed and dispatch', t => {
  const { protocol, ctx, db } = fixture(t);
  assert.ok(Object.isFrozen(protocol));
  assert.deepEqual(Object.keys(protocol).sort(),
    ['dispatch', 'initialize', 'phase', 'read', 'write']);
  const initial = anchorRow(ctx);
  assert.equal(initial.version, 1);
  assert.equal(initial.state, 'STABLE');
  assert.equal(initial.authority_id, ctx.authorityId);
  assert.equal(initial.generation, ctx.generation);
  assert.match(initial.global_root, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(initial.global_root, eventRoot(db));
  assert.equal(protocol.read(db, ctx, () => count(db)), 0);
  const phases = [];
  ctx.phase = (stage, point) => { phases.push([stage, point]); };
  assert.equal(protocol.write(db, ctx, 'admission', () => insert(db)), 1);
  assert.deepEqual(phases, [['admission', 'pending'], ['admission', 'committed']]);
  const committed = anchorRow(ctx);
  assert.equal(committed.state, 'STABLE');
  assert.notEqual(committed.global_root, initial.global_root);
  assert.equal(committed.prev_root, null);
  assert.equal(committed.next_root, null);
  assert.equal(committed.transition_id, null);
  const reopened = open(ctx.path, true);
  try {
    assert.equal(protocol.read(reopened, ctx, () =>
      reopened.prepare('SELECT value FROM events WHERE id=1').get().value), 'one');
  } finally {
    close(reopened);
  }
  assert.equal(protocol.dispatch(db, ctx, () => count(db)), 1);
  assert.equal(protocol.write(db, ctx, 'admission', () => 42), 42);
  assert.equal(phases.length, 2);
  assert.deepEqual(anchorRow(ctx), committed);
});

for (const method of ['read', 'dispatch']) {
  test(`${method} rejects and rolls back ordinary mutation immediately`, t => {
    const { protocol, db, ctx } = fixture(t);
    const initial = anchorRow(ctx);
    let calls = 0;
    assert.throws(() => protocol[method](db, ctx, () => {
      calls++;
      return insert(db);
    }), /Global authority root mismatch/);
    assert.equal(calls, 1);
    assert.equal(db.isTransaction, false);
    assert.equal(count(db), 0);
    assert.deepEqual(anchorRow(ctx), initial);
    assert.equal(protocol[method](db, ctx, () => count(db)), 0);
  });
}

test('recognizable deferred callbacks reject before transactions or invocation', t => {
  let calls = 0;
  const callbacks = [
    async () => { calls++; },
    function* () { calls++; },
    async function* () { calls++; }
  ];
  const { db, ctx } = fixture(t);
  const protocol = createDomainAnchorProtocol(options({ transaction: forbidden }));
  for (const callback of callbacks) {
    assert.throws(() => createDomainAnchorProtocol(options({ domainRoot: callback })),
      /Expected synchronous callback/);
    assert.throws(() => protocol.read(db, ctx, callback), /Expected synchronous callback/);
    assert.throws(() => protocol.dispatch(db, ctx, callback), /Expected synchronous callback/);
    assert.throws(() => protocol.write(db, ctx, 'admission', callback),
      /Expected synchronous callback/);
    const phased = { ...ctx, phase: callback };
    assert.throws(() => protocol.write(db, phased, 'admission', forbidden),
      /Expected synchronous callback/);
    assert.throws(() => protocol.phase(phased, 'admission', 'pending'),
      /Expected synchronous callback/);
  }
  assert.equal(calls, 0);
});

test('deferred action results reject without promotion, awaiting or retry', t => {
  const { protocol, db, ctx } = fixture(t);
  const initial = anchorRow(ctx);
  ctx.phase = forbidden;
  for (const result of [Promise.resolve(1), { then: forbidden }, { next: forbidden }]) {
    for (const invoke of [
      action => protocol.read(db, ctx, action),
      action => protocol.dispatch(db, ctx, action),
      action => protocol.write(db, ctx, 'admission', action)
    ]) {
      let calls = 0;
      assert.throws(() => invoke(() => {
        calls++;
        insert(db);
        return result;
      }), /Expected synchronous action result/);
      assert.equal(calls, 1);
      assert.equal(db.isTransaction, false);
      assert.equal(count(db), 0);
      assert.deepEqual(anchorRow(ctx), initial);
    }
  }
  assert.equal(protocol.read(db, ctx, () => count(db)), 0);
});

test('unsupported incomplete root accepts an omitted authority event', t => {
  const { protocol, db, ctx } = fixture(t, {
    domainRoot: () => sha256('omits events')
  });
  const initial = anchorRow(ctx);
  insert(db);
  assert.equal(protocol.read(db, ctx, () => count(db)), 1);
  assert.deepEqual(anchorRow(ctx), initial);
});

test('unsupported reversible full-state root accepts ABA without history', t => {
  const { protocol, db, ctx } = fixture(t);
  const initial = anchorRow(ctx);
  protocol.write(db, ctx, 'admission', () => insert(db));
  assert.notEqual(anchorRow(ctx).global_root, initial.global_root);
  protocol.write(db, ctx, 'admission', () => {
    db.exec('DELETE FROM events');
  });
  assert.deepEqual(anchorRow(ctx), initial);
  assert.equal(protocol.read(db, ctx, () => count(db)), 0);
});

test('identical raw digests produce distinct domain and version roots', t => {
  const a = fixture(t);
  const b = fixture(t, { domain: 'fixture.beta' });
  const c = fixture(t, { version: 2 });
  assert.equal(eventRoot(a.db), eventRoot(b.db));
  assert.equal(eventRoot(a.db), eventRoot(c.db));
  const roots = [a, b, c].map(f => anchorRow(f.ctx).global_root);
  assert.equal(new Set(roots).size, 3);
  for (const other of [b, c]) {
    assert.throws(() => other.protocol.read(a.db, a.ctx, forbidden),
      /Global authority root mismatch/);
    assert.throws(() => other.protocol.dispatch(a.db, a.ctx, forbidden),
      /Global authority root mismatch/);
    assert.throws(() => other.protocol.write(a.db, a.ctx, 'admission', forbidden),
      /Global authority root mismatch/);
    const crossed = { ...other.ctx, anchorPath: a.ctx.anchorPath };
    assert.throws(() => other.protocol.read(other.db, crossed, forbidden),
      /Global authority root mismatch/);
  }
  assert.equal(anchorRow(a.ctx).global_root, roots[0]);
});

test('factory captures domain, version and callback independently of context', t => {
  const config = options();
  const protocol = createDomainAnchorProtocol(config);
  config.domain = 'fixture.beta';
  config.version = 2;
  config.domainRoot = forbidden;
  const ctx = {
    ...context(t), domain: 'fixture.beta', version: 2,
    domainRoot: forbidden, root: forbidden, globalRoot: sha256('injected')
  };
  protocol.initialize(ctx);
  const db = ctx.openAuthority();
  const reference = fixture(t);
  assert.equal(anchorRow(ctx).global_root, anchorRow(reference.ctx).global_root);
  protocol.write(db, ctx, 'admission', () => {
    ctx.domain = 'fixture.gamma';
    ctx.version = 99;
    ctx.root = () => sha256('replacement');
    insert(db);
    return { domain: 'fixture.beta', root: sha256('injected') };
  });
  reference.protocol.write(reference.db, reference.ctx, 'admission',
    () => insert(reference.db));
  assert.equal(anchorRow(ctx).global_root, anchorRow(reference.ctx).global_root);
  assert.equal(createDomainAnchorProtocol(options()).read(db, ctx, () => count(db)), 1);
  assert.throws(() => createDomainAnchorProtocol(options({ domain: 'fixture.beta' }))
    .read(db, ctx, forbidden), /Global authority root mismatch/);
});

test('reject invalid domain provisioning and reserved x402 names', () => {
  for (const domain of [undefined, null, '', 'X402', 'x402', 'synthetic-x402',
    'synthetic-x402/global-authority/v1', 'x402.example', 'test.x402.alpha',
    'a..b', 'a\0b', 'a\n', 'a b', 'a'.repeat(129), {}, 1]) {
    assert.throws(() => createDomainAnchorProtocol(options({ domain })),
      /Invalid or reserved authority domain/);
  }
  for (const version of [0, -1, 1.5, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => createDomainAnchorProtocol(options({ version })),
      /Invalid authority domain version/);
  }
  assert.throws(() => createDomainAnchorProtocol(options({ domainRoot: null })),
    /Expected trusted domain root callback/);
  assert.throws(() => createDomainAnchorProtocol(options({ schema: '' })),
    /Invalid authority schema/);
  assert.throws(() => createDomainAnchorProtocol(options({
    schema: 'DROP TABLE authority_identity; CREATE TABLE authority_identity(x TEXT);'
  })), /Invalid authority identity schema/);
});

test('exact configured schema is checked before invoking the callback', t => {
  const { db, ctx } = fixture(t);
  const wrong = createDomainAnchorProtocol(options({
    schema: SCHEMA.replace('value TEXT', 'value BLOB'), domainRoot: forbidden
  }));
  assert.throws(() => wrong.read(db, ctx, forbidden), /Authority schema mismatch/);
  const guarded = createDomainAnchorProtocol(options({ domainRoot: forbidden }));
  db.exec('CREATE TABLE unexpected (id INTEGER) STRICT');
  assert.throws(() => guarded.write(db, ctx, 'admission', forbidden),
    /Authority schema mismatch/);
});

test('schema version and identity are checked before each callback', t => {
  let calls = 0;
  const { protocol, db, ctx } = fixture(t, {
    domainRoot(db) { calls++; return eventRoot(db); }
  });
  calls = 0;
  db.exec('PRAGMA user_version=2');
  assert.throws(() => protocol.read(db, ctx, forbidden), /Authority schema mismatch/);
  db.exec('PRAGMA user_version=1');
  db.exec("UPDATE authority_identity SET authority_id='wrong'");
  assert.throws(() => protocol.dispatch(db, ctx, forbidden), /Authority identity mismatch/);
  assert.equal(calls, 0);
  db.prepare('UPDATE authority_identity SET authority_id=?,generation=?')
    .run(ctx.authorityId, ctx.generation + 1);
  assert.throws(() => protocol.write(db, ctx, 'admission', forbidden),
    /Authority identity mismatch/);
  assert.equal(calls, 0);
  db.prepare('UPDATE authority_identity SET generation=?').run(ctx.generation);
  assert.throws(() => protocol.write(db, ctx, 'admission', () => {
    db.exec('DELETE FROM authority_identity');
  }), /Missing authority identity/);
  assert.equal(calls, 1);
  assert.equal(protocol.read(db, ctx, () => count(db)), 0);
});

test('wrong anchor identity and anchor schema reject before domain callbacks', t => {
  const { db, ctx } = fixture(t);
  const guarded = createDomainAnchorProtocol(options({ domainRoot: forbidden }));
  assert.throws(() => guarded.read(db, { ...ctx, authorityId: 'other' }, forbidden),
    /Authority identity mismatch/);
  assert.throws(() => guarded.read(db, { ...ctx, generation: 8 }, forbidden),
    /Authority identity mismatch/);
  withAnchor(ctx, anchor => anchor.exec('CREATE TABLE extra (id INTEGER) STRICT'), false);
  assert.throws(() => guarded.read(db, ctx, forbidden), /Authority schema mismatch/);
});

test('changed authority bytes or substituted anchor root reject admission', t => {
  const a = fixture(t);
  insert(a.db);
  assert.throws(() => a.protocol.read(a.db, a.ctx, forbidden),
    /Global authority root mismatch/);
  assert.throws(() => a.protocol.write(a.db, a.ctx, 'admission', forbidden),
    /Global authority root mismatch/);
  const b = fixture(t);
  withAnchor(b.ctx, anchor => {
    anchor.prepare('UPDATE owner_anchor SET global_root=?').run(eventRoot(b.db));
  }, false);
  assert.throws(() => b.protocol.dispatch(b.db, b.ctx, forbidden),
    /Global authority root mismatch/);
});

test('malformed callback results reject before admission without changing either store', t => {
  const { db, ctx } = fixture(t);
  const initial = anchorRow(ctx);
  for (const value of [undefined, null, 1, {}, Buffer.alloc(32),
    Promise.resolve(sha256('x')), '0'.repeat(64), 'sha256:' + 'A'.repeat(64),
    'sha256:' + '0'.repeat(63), sha256('x') + '\n']) {
    const bad = createDomainAnchorProtocol(options({ domainRoot: () => value }));
    assert.throws(() => bad.write(db, ctx, 'admission', forbidden),
      /Invalid authority digest/);
    assert.throws(() => bad.read(db, ctx, forbidden), /Invalid authority digest/);
  }
  assert.deepEqual(anchorRow(ctx), initial);
  assert.equal(count(db), 0);
});

test('invalid initial digest rolls back authority initialization', t => {
  const ctx = context(t);
  const bad = createDomainAnchorProtocol(options({ domainRoot: () => 'bad' }));
  assert.throws(() => bad.initialize(ctx), /Invalid authority digest/);
  for (const path of [ctx.path, ctx.anchorPath]) {
    const db = open(path, true);
    try {
      assert.equal(db.prepare('SELECT count(*) AS n FROM sqlite_schema').get().n, 0);
    } finally {
      close(db);
    }
  }
});

test('failure after action but before PENDING rolls back and never retries action', t => {
  const { db, ctx } = fixture(t);
  const initial = anchorRow(ctx);
  let actions = 0;
  const bad = createDomainAnchorProtocol(options({
    domainRoot: db => count(db) === 0 ? eventRoot(db) : 'bad'
  }));
  assert.throws(() => bad.write(db, ctx, 'admission', () => {
    actions++;
    insert(db);
  }), /Invalid authority digest/);
  assert.equal(actions, 1);
  assert.equal(count(db), 0);
  assert.deepEqual(anchorRow(ctx), initial);
});

for (const point of ['pending', 'committed']) {
  test(`interruption at ${point} permanently freezes the pair`, t => {
    const { protocol, db, ctx } = fixture(t);
    const initial = anchorRow(ctx);
    let actions = 0;
    ctx.phase = (stage, current) => {
      assert.equal(stage, 'admission');
      if (current === point) throw new Error('Simulated interruption');
    };
    assert.throws(() => protocol.write(db, ctx, 'admission', () => {
      actions++;
      insert(db);
    }), /Simulated interruption/);
    delete ctx.phase;
    assert.equal(actions, 1);
    assert.equal(count(db), point === 'pending' ? 0 : 1);
    const frozen = anchorRow(ctx);
    assert.equal(frozen.state, 'PENDING');
    assert.equal(frozen.global_root, initial.global_root);
    assert.equal(frozen.prev_root, initial.global_root);
    assert.notEqual(frozen.next_root, frozen.prev_root);
    assert.match(frozen.transition_id, /^[0-9a-f]{64}$/);
    const reopened = createDomainAnchorProtocol(options());
    assert.throws(() => reopened.read(db, ctx, forbidden), /PENDING/);
    assert.throws(() => reopened.write(db, ctx, 'completion', forbidden), /PENDING/);
    const other = createDomainAnchorProtocol(options({ domain: 'fixture.beta' }));
    assert.throws(() => other.write(db, ctx, 'admission', forbidden),
      /Global authority root mismatch/);
    const started = process.hrtime.bigint();
    const attempt = point === 'pending'
      ? () => reopened.write(db, ctx, 'admission', forbidden)
      : () => reopened.dispatch(db, ctx, forbidden);
    assert.throws(attempt, /Owner anchor PENDING/);
    assert.ok(process.hrtime.bigint() - started >= 1_900_000_000n);
    assert.equal(db.isTransaction, false);
    assert.deepEqual(anchorRow(ctx), frozen);
    assert.equal(actions, 1);
  });
}

test('failed stabilization CAS leaves the committed authority frozen', t => {
  const { protocol, db, ctx } = fixture(t);
  let actions = 0;
  ctx.phase = (stage, point) => {
    if (point === 'committed') {
      withAnchor(ctx, anchor => {
        anchor.prepare('UPDATE owner_anchor SET transition_id=?').run('f'.repeat(64));
      }, false);
    }
  };
  assert.throws(() => protocol.write(db, ctx, 'admission', () => {
    actions++;
    insert(db);
  }), /Owner stabilization CAS failed/);
  assert.equal(actions, 1);
  assert.equal(count(db), 1);
  assert.equal(anchorRow(ctx).state, 'PENDING');
  assert.throws(() => protocol.read(db, ctx, forbidden), /PENDING/);
});

test('legacy caller retains the original empty x402 root bytes', t => {
  // A minimal empty projection fixture exercises the historical caller and
  // all three scans without creating any claims or synthetic operations.
  const schema = `
    PRAGMA user_version=1;
    CREATE TABLE authority_identity (
      singleton INTEGER PRIMARY KEY CHECK (singleton=1),
      version INTEGER NOT NULL CHECK (version=1),
      authority_id TEXT NOT NULL,
      generation INTEGER NOT NULL CHECK (generation>0)
    ) STRICT;
    CREATE TABLE operations (
      operation_id TEXT PRIMARY KEY, binding TEXT NOT NULL,
      state TEXT NOT NULL, head TEXT NOT NULL, seq INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE credit_claims (
      operation_id TEXT PRIMARY KEY, binding TEXT NOT NULL,
      logical_credit TEXT NOT NULL, source_event TEXT NOT NULL,
      source_receipt TEXT NOT NULL
    ) STRICT;
    CREATE TABLE audit (
      operation_id TEXT NOT NULL, seq INTEGER NOT NULL,
      prev_digest TEXT NOT NULL, nonce TEXT NOT NULL,
      ciphertext TEXT NOT NULL, tag TEXT NOT NULL,
      PRIMARY KEY(operation_id,seq)
    ) STRICT;
  `;
  const ctx = context(t);
  const legacy = createAnchorProtocol({
    schema, open, close, transaction, requireValue,
    identifier: forbidden,
    digest(value) {
      assert.match(value, /^sha256:[0-9a-f]{64}$/);
      return value;
    },
    commitment: forbidden, record: forbidden, hex: forbidden,
    ZERO: 'sha256:' + '0'.repeat(64), STATES: new Set(),
    MAX_EVENTS: 4, MAX_OPERATIONS: 8
  });
  legacy.initialize(ctx);
  const db = ctx.openAuthority();

  // Independent historical byte oracle. No production framing, schema or
  // domain-root helper participates in construction of the expected digest.
  const rows = db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_schema')
    .all().map(row => [row.type, row.name, row.tbl_name, row.sql]);
  rows.sort((a, b) => {
    const left = JSON.stringify(a);
    const right = JSON.stringify(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  assert.equal(db.prepare('PRAGMA schema_version').get().schema_version, 4);
  const frames = [
    ['synthetic-x402/global-authority/v1'],
    ['schema-version', 1, 4],
    ...rows.map(row => ['schema', ...row]),
    ['identity', 1, 1, 'fixture-owner', 7]
  ];
  const chunks = [];
  for (const values of frames) {
    const bytes = Buffer.from(JSON.stringify(values), 'utf8');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length, 0);
    chunks.push(length, bytes);
  }
  const expected = 'sha256:' + createHash('sha256')
    .update(Buffer.concat(chunks)).digest('hex');
  assert.equal(anchorRow(ctx).global_root, expected);
  assert.equal(legacy.read(db, ctx, () => 'accepted'), 'accepted');
  assert.equal(legacy.write(db, ctx, 'admission', () => 'unchanged'), 'unchanged');
  assert.equal(anchorRow(ctx).global_root, expected);
});
