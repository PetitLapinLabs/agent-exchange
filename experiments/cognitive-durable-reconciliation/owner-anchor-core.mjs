// Local synthetic authority only. The trusted owner controls the anchor
// file independently of authority backups and pins its identity externally.
// No recovery API is provided. An interrupted PENDING transition permanently
// freezes this pair, including when the authority still equals the prior root.
// Never recreate an anchor from an observed authority or an operation head.
// A compromised host or simultaneous rollback of both stores is outside the
// protection provided here. All factories and callbacks belong to the trusted
// host. Importing this module is not a capability or isolation boundary.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { types } from 'node:util';

const ANCHOR_SCHEMA = `
  PRAGMA user_version=1;
  CREATE TABLE owner_anchor (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1),
    version INTEGER NOT NULL CHECK (version=1),
    authority_id TEXT NOT NULL,
    generation INTEGER NOT NULL CHECK (generation>0),
    global_root TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('STABLE','PENDING')),
    prev_root TEXT,
    next_root TEXT,
    transition_id TEXT,
    CHECK (
      (state='STABLE' AND prev_root IS NULL AND next_root IS NULL
        AND transition_id IS NULL)
      OR
      (state='PENDING' AND prev_root IS NOT NULL AND next_root IS NOT NULL
        AND transition_id IS NOT NULL AND prev_root=global_root
        AND next_root<>prev_root)
    )
  ) STRICT;
`;

// New domains supply only their additional trusted DDL. The legacy adapter
// continues to supply its original complete schema, byte for byte.
const IDENTITY_SCHEMA = `
  PRAGMA user_version=1;
  CREATE TABLE authority_identity (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1),
    version INTEGER NOT NULL CHECK (version=1),
    authority_id TEXT NOT NULL,
    generation INTEGER NOT NULL CHECK (generation>0)
  ) STRICT;
`;

// Internal projection helpers shared with the legacy adapter. Only fixed
// internal identifiers enter these projections. Reject malformed bytes before
// passing text to JS, including embedded NUL and invalid UTF-8.
export function textColumn(name, limit = 128) {
  return `CASE WHEN typeof(${name})='text'
    AND length(CAST(${name} AS BLOB)) BETWEEN 1 AND ${limit}
    THEN hex(CAST(${name} AS BLOB)) END AS ${name}`;
}

export function decode(value) {
  if (typeof value !== 'string') throw new Error('Invalid authority field');
  const bytes = Buffer.from(value, 'hex');
  const text = bytes.toString('utf8');
  if (text.includes('\0') || !Buffer.from(text).equals(bytes)) {
    throw new Error('Invalid authority text');
  }
  return text;
}

export function frame(hash, values) {
  const bytes = Buffer.from(JSON.stringify(values), 'utf8');
  const length = Buffer.allocUnsafe(4);
  length.writeUInt32BE(bytes.length);
  hash.update(length).update(bytes);
}

function schemaRows(db) {
  const rows = [];
  for (const row of db.prepare(`
    SELECT ${textColumn('type')}, ${textColumn('name')},
      ${textColumn('tbl_name')}, ${textColumn('sql', 8192)},
      sql IS NULL AS implicit_index
    FROM sqlite_schema LIMIT 33
  `).iterate()) {
    const type = decode(row.type);
    const name = decode(row.name);
    const table = decode(row.tbl_name);
    const sql = row.implicit_index ? null : decode(row.sql);
    rows.push([type, name, table, sql]);
  }
  if (rows.length > 32) throw new Error('Authority schema too large');
  rows.sort((a, b) => {
    const left = JSON.stringify(a);
    const right = JSON.stringify(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return rows;
}

function expectedSchema(sql) {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(sql);
    return JSON.stringify(schemaRows(db));
  } finally {
    db.close();
  }
}

function canonicalDigest(value) {
  if (typeof value !== 'string' || value.length !== 71 ||
      !/^sha256:[0-9a-f]{64}$/.test(value)) {
    throw new Error('Invalid authority digest');
  }
  return value;
}

// Internal compatibility entry point exclusively for global-anchor.mjs.
// The trusted importing host chooses the legacy callback. Its raw digest is
// already the complete historical x402 root and must never be wrapped again.
// Do not expose this factory or its callback selection to untrusted agents.
export function createLegacyX402AnchorProtocol({
  schema, open, close, transaction, requireValue, digest, root
}) {
  return createCore({
    schema, open, close, transaction, requireValue, digest, computeRoot: root
  });
}

function synchronousCallback(callback) {
  if (typeof callback !== 'function' || types.isAsyncFunction(callback) ||
      types.isGeneratorFunction(callback)) {
    throw new TypeError('Expected synchronous callback');
  }
}

function synchronousResult(value) {
  if (types.isPromise(value) || typeof value?.then === 'function' ||
      typeof value?.next === 'function') {
    throw new TypeError('Expected synchronous action result');
  }
  return value;
}

// Provision a fresh authority/anchor pair for each new domain and version.
// domain is a lowercase ASCII name with optional '.', '_' or '-' separators.
// schema is trusted additional DDL. domainRoot(db) is a trusted, synchronous,
// deterministic, read-only callback covering all domain state and invariants.
// The callback must return a canonical lowercase sha256 digest. Its reference,
// domain and version are captured once. No per-call input selects any of them.
// Host actions and connection/transaction helpers are likewise trusted code.
// The core anchors only what the callback commits. It must cover ALL domain
// state and history, including a monotonic append-only revision and everything
// governing future transitions. The domain must enforce those semantics.
// Omitted state and ABA when history can reverse are unprotected. This is
// not general rollback prevention.
// Trusted synchronous read/dispatch actions MUST NOT mutate the authority DB,
// transaction or settings. The post-check detects only changes represented by
// the complete root. External effects may already have begun, including in a
// disguised synchronous callback returning deferred work. Rejection cannot
// undo them. Actions are never retried or awaited. Only write may change state.
// The optional synchronous phase fixture must have no application effects.
export function createDomainAnchorProtocol({
  domain, version, schema, domainRoot, open, close, transaction, requireValue
}) {
  if (typeof domain !== 'string' || domain.length < 1 || domain.length > 128 ||
      !/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(domain) ||
      /(?:^|[._-])x402(?:$|[._-])/.test(domain)) {
    throw new Error('Invalid or reserved authority domain');
  }
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error('Invalid authority domain version');
  }
  if (typeof schema !== 'string' || schema.trim().length === 0 ||
      schema.includes('\0')) {
    throw new Error('Invalid authority schema');
  }
  if (typeof domainRoot !== 'function') {
    throw new TypeError('Expected trusted domain root callback');
  }
  synchronousCallback(domainRoot);

  const authorityDDL = IDENTITY_SCHEMA + '\n' + schema;
  const identityDDL = JSON.parse(expectedSchema(IDENTITY_SCHEMA))[0];
  const configured = JSON.parse(expectedSchema(authorityDDL));
  if (!configured.some(row => JSON.stringify(row) === JSON.stringify(identityDDL))) {
    throw new Error('Invalid authority identity schema');
  }

  function computeRoot(db, ctx, rows) {
    const hash = createHash('sha256');
    frame(hash, ['owner-anchor/domain-authority/v1']);
    frame(hash, ['domain', domain, version]);
    frame(hash, ['identity', 1, 1, ctx.authorityId, ctx.generation]);
    frame(hash, ['schema-version', 1,
      db.prepare('PRAGMA schema_version').get().schema_version]);
    for (const row of rows) frame(hash, ['schema', ...row]);
    frame(hash, ['domain-root', canonicalDigest(domainRoot(db))]);
    return 'sha256:' + hash.digest('hex');
  }

  return createCore({
    schema: authorityDDL, open, close, transaction, requireValue,
    digest: canonicalDigest, computeRoot, generic: true
  });
}

function createCore({
  schema, open, close, transaction, requireValue, digest, computeRoot,
  generic = false
}) {
  const authoritySchema = expectedSchema(schema);
  const anchorSchema = expectedSchema(ANCHOR_SCHEMA);

  function verifySchema(db, expected) {
    const rows = schemaRows(db);
    requireValue(JSON.stringify(rows) === expected &&
      db.prepare('PRAGMA user_version').get().user_version === 1 &&
      db.prepare('PRAGMA encoding').get().encoding === 'UTF-8',
    'Authority schema mismatch');
    return rows;
  }

  function identity(row, ctx) {
    requireValue(row && row.singleton === 1 && row.version === 1 &&
      decode(row.authority_id) === ctx.authorityId &&
      row.generation === ctx.generation, 'Authority identity mismatch');
  }

  function root(db, ctx) {
    const rows = verifySchema(db, authoritySchema);
    const ids = db.prepare(`
      SELECT singleton,version,${textColumn('authority_id')},generation
      FROM authority_identity LIMIT 2
    `).all();
    requireValue(ids.length === 1, 'Missing authority identity');
    identity(ids[0], ctx);
    return computeRoot(db, ctx, rows);
  }

  const PENDING = Symbol('owner pending');
  const sleeper = new Int32Array(new SharedArrayBuffer(4));

  function stable(anchor, ctx, pendingRoot) {
    verifySchema(anchor, anchorSchema);
    const rows = anchor.prepare(`
      SELECT singleton,version,${textColumn('authority_id')},generation,
        ${textColumn('global_root', 71)},${textColumn('state', 8)},
        ${textColumn('prev_root', 71)},${textColumn('next_root', 71)},
        ${textColumn('transition_id', 64)},
        prev_root IS NULL AND next_root IS NULL AND transition_id IS NULL
          AS cleared
      FROM owner_anchor LIMIT 2
    `).all();
    requireValue(rows.length === 1, 'Missing owner anchor');
    identity(rows[0], ctx);
    const row = rows[0];
    const state = decode(row.state);
    const prior = digest(decode(row.global_root));
    if (state === 'PENDING' && pendingRoot !== undefined) {
      const prev = digest(decode(row.prev_root));
      const next = digest(decode(row.next_root));
      const token = decode(row.transition_id);
      requireValue(prev === prior && next !== prev &&
        /^[0-9a-f]{64}$/.test(token), 'Invalid owner anchor PENDING');
      const current = pendingRoot();
      requireValue(current === prev || current === next,
        'Global authority root mismatch');
      return PENDING;
    }
    requireValue(state === 'STABLE' && row.cleared === 1,
      'Owner anchor PENDING or invalid');
    return prior;
  }

  // Only the initial, pre-action check can return this private sentinel.
  // Both transactions and the anchor handle are released before sleeping.
  function awaitStable(attempt) {
    const deadline = process.hrtime.bigint() + 2_000_000_000n;
    for (;;) {
      const result = attempt();
      if (result !== PENDING) return result;
      const remaining = deadline - process.hrtime.bigint();
      requireValue(remaining > 0n, 'Owner anchor PENDING');
      Atomics.wait(sleeper, 0, 0, Math.min(10, Number(remaining) / 1e6));
      requireValue(process.hrtime.bigint() < deadline,
        'Owner anchor PENDING');
    }
  }

  function initialize(ctx) {
    const db = open(ctx.path, false);
    let anchor;
    try {
      anchor = open(ctx.anchorPath, false);
      const initial = transaction(db, () => {
        db.exec(schema);
        db.prepare('INSERT INTO authority_identity VALUES(1,1,?,?)')
          .run(ctx.authorityId, ctx.generation);
        return root(db, ctx);
      });
      transaction(db, () => {
        requireValue(root(db, ctx) === initial);
        transaction(anchor, () => {
          anchor.exec(ANCHOR_SCHEMA);
          anchor.prepare(`
            INSERT INTO owner_anchor VALUES(1,1,?,?,?,'STABLE',NULL,NULL,NULL)
          `).run(ctx.authorityId, ctx.generation, initial);
          requireValue(stable(anchor, ctx) === initial);
        });
      });
    } finally {
      try { close(anchor); } finally { close(db); }
    }
  }

  function phase(ctx, stage, point) {
    // Trusted synchronous crash fixture only. No key, root or payload.
    // The return value cannot choose an outcome or override any check.
    if (ctx.phase !== undefined) {
      if (generic) synchronousCallback(ctx.phase);
      requireValue(ctx.phase(stage, point) === undefined,
        'Expected synchronous test phase');
    }
  }

  function checked(db, ctx, action, immediate) {
    if (generic) synchronousCallback(action);
    const attempt = () => transaction(db, () => {
      const anchor = open(ctx.anchorPath, true);
      try {
        return transaction(anchor, () => {
          const prior = stable(anchor, ctx,
            immediate ? () => root(db, ctx) : undefined);
          if (prior === PENDING) return PENDING;
          requireValue(root(db, ctx) === prior, 'Global authority root mismatch');
          if (!generic) return action();
          const value = synchronousResult(action());
          requireValue(root(db, ctx) === prior, 'Global authority root mismatch');
          return value;
        }, false);
      } finally {
        close(anchor);
      }
    }, immediate);
    return immediate ? awaitStable(attempt) : attempt();
  }

  function write(db, ctx, stage, action) {
    if (generic) {
      synchronousCallback(action);
      if (ctx.phase !== undefined) synchronousCallback(ctx.phase);
    }
    const attempt = () => writeOnce(db, ctx, stage, action);
    return stage === 'admission' ? awaitStable(attempt) : attempt();
  }

  function writeOnce(db, ctx, stage, action) {
    let anchor;
    let prior;
    let next;
    let token;
    try {
      const result = transaction(db, () => {
        anchor = open(ctx.anchorPath, false);
        prior = transaction(anchor, () => stable(anchor, ctx,
          stage === 'admission' ? () => root(db, ctx) : undefined), false);
        if (prior === PENDING) return PENDING;
        requireValue(root(db, ctx) === prior, 'Global authority root mismatch');
        const value = action();
        if (generic) synchronousResult(value);
        next = root(db, ctx);
        if (next === prior) return value;
        token = randomBytes(32).toString('hex');
        transaction(anchor, () => {
          requireValue(stable(anchor, ctx) === prior, 'Stale owner anchor');
          const change = anchor.prepare(`
            UPDATE owner_anchor SET state='PENDING',prev_root=?,
              next_root=?,transition_id=?
            WHERE singleton=1 AND version=1 AND authority_id=?
              AND generation=? AND state='STABLE' AND global_root=?
              AND prev_root IS NULL AND next_root IS NULL
              AND transition_id IS NULL
          `).run(prior, next, token, ctx.authorityId, ctx.generation, prior);
          requireValue(change.changes === 1, 'Owner anchor CAS failed');
        });
        phase(ctx, stage, 'pending');
        return value;
      });
      if (token !== undefined) {
        phase(ctx, stage, 'committed');
        // Durable PENDING excludes admissions across the COMMIT gap.
        // Reacquire BEGIN IMMEDIATE before validating the committed root.
        // Only this writer may stabilize its exact transition.
        transaction(db, () => {
          requireValue(root(db, ctx) === next, 'Committed root mismatch');
          transaction(anchor, () => {
            verifySchema(anchor, anchorSchema);
            const change = anchor.prepare(`
              UPDATE owner_anchor SET state='STABLE',global_root=?,
                prev_root=NULL,next_root=NULL,transition_id=NULL
              WHERE singleton=1 AND version=1 AND authority_id=?
                AND generation=? AND state='PENDING' AND global_root=?
                AND prev_root=? AND next_root=? AND transition_id=?
            `).run(next, ctx.authorityId, ctx.generation, prior,
              prior, next, token);
            requireValue(change.changes === 1 && stable(anchor, ctx) === next,
              'Owner stabilization CAS failed');
          });
        });
      }
      return result;
    } finally {
      close(anchor);
    }
  }

  return Object.freeze({
    initialize, write, phase,
    read: (db, ctx, action) => checked(db, ctx, action, false),
    dispatch: (db, ctx, action) => checked(db, ctx, action, true)
  });
}
