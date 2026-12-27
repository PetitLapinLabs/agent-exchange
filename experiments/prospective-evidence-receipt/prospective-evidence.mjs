// Offline synthetic fixtures only. The owner provisions paths, identity, clock,
// public keys and optional fault fixture outside the agent's control. Keep the
// protected anchor directory outside authority backups. Protect both directories
// against replacement and symlinks. No repair, production time authority, real
// source trust, or protection against host compromise or dual-store rollback.
import { DatabaseSync } from 'node:sqlite';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createDomainAnchorProtocol, textColumn, decode, frame } from '../cognitive-durable-reconciliation/owner-anchor-core.mjs';

const DOMAIN = 'synthetic.prospective-evidence';
const VERSION = 1;
const SERIES = 'BTC15m.synthetic';
const POLICY = 'synthetic-readiness-v1';
const WINDOW = 900_000;
const DELAY = 60_000; // Synthetic fixture delay only, not a Chainlink verifier rule.
const MAX_CASES = 128;
const MAX_RAW = 2048;
const MAX_BODY = 8192;
const MAX_NS = (1n << 63n) - 1n;
const ZERO = 'sha256:' + '0'.repeat(64);
const STEPS = ['plan', 'quote', 'opening', 'freeze', 'decision', 'corroboration', 'outcome', 'receipt'];
const ROLES = Object.freeze({ quote: 'venue', opening: 'venue', decision: 'decision', corroboration: 'corroborator', outcome: 'venue' });
const MAX_CONFLICTS = 8;
const MAX_HISTORY = STEPS.length + MAX_CONFLICTS;
const LIMIT = MAX_CASES * MAX_HISTORY;
const json = JSON.stringify;

function need(ok, message = 'Invalid synthetic evidence') {
  if (!ok) throw new Error(message);
}
function integer(n) {
  need(Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0), 'Invalid integer');
  return n;
}
function id(s) {
  need(typeof s === 'string' && s.length <= 96 && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(s), 'Invalid identity');
  return s;
}
function digest(bytes) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}
function hash(value) { return digest(Buffer.from(json(value))); }
function commitment(value) {
  need(typeof value === 'string' && value.length === 71 && /^sha256:[0-9a-f]{64}$/.test(value), 'Invalid commitment');
  return value;
}
function exact(a, b, message) { need(json(a) === json(b), message); }
function base64(s, max) {
  need(typeof s === 'string' && s.length > 0 && s.length <= 4 * Math.ceil(max / 3), 'Invalid encoded bytes');
  const bytes = Buffer.from(s, 'base64');
  need(bytes.length <= max && bytes.toString('base64') === s, 'Noncanonical bytes');
  return bytes;
}

// The condition itself fixes its event boundary. There is no caller-selected
// case ID or independently editable start time. All times are fixture epoch ms.
export function conditionFor(start) {
  integer(start);
  need(start > 0 && start % WINDOW === 0 && Number.isSafeInteger(start + WINDOW + DELAY), 'Invalid window');
  return `synthetic-btc15m-${start}`;
}
function describe(condition) {
  id(condition);
  const start = Number(condition.slice('synthetic-btc15m-'.length));
  need(conditionFor(start) === condition, 'Noncanonical condition');
  const key = hash([DOMAIN, VERSION, condition, SERIES, POLICY]);
  return { condition, key, start, end: start + WINDOW };
}
export function caseKey(condition) { return describe(condition).key; }

// Opening and corroboration carry exact integer synthetic price ticks.
// Corroboration also signs the opening raw digest. The signed decision is
// an opaque synthetic model input commitment, with no model authority.
// Outcome signs the decision raw digest and an exact Up or Down label.
export function fixturePayload(condition, kind, sourceId, eventMs, link, observation) {
  const c = describe(condition);
  need(Object.hasOwn(ROLES, kind), 'Invalid source event');
  if (kind === 'outcome') need(observation === 'Up' || observation === 'Down', 'Invalid outcome label');
  else if (kind === 'opening' || kind === 'corroboration') {
    need(integer(observation) > 0, 'Invalid synthetic price ticks');
  } else commitment(observation);
  return Buffer.from(json([DOMAIN, VERSION, c.key, condition, SERIES, POLICY,
    c.start, c.end, kind, ROLES[kind], id(sourceId), 1, integer(eventMs),
    link === null ? null : commitment(link), observation]));
}

function provision(sources) {
  const pins = [];
  const keys = Object.create(null);
  for (const role of ['venue', 'corroborator', 'decision']) {
    const source = sources[role];
    const sourceId = id(source.id);
    const der = base64(source.spki, 128);
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    need(key.asymmetricKeyType === 'ed25519' && key.export({ format: 'der', type: 'spki' }).equals(der), 'Invalid Ed25519 pin');
    need(!pins.some(p => p[1] === sourceId || p[2] === source.spki), 'Sources must be independent');
    pins.push([role, sourceId, source.spki, 1]);
    keys[role] = { id: sourceId, key };
  }
  return { pins, keys };
}

const schema = `
  CREATE TABLE evidence (
    n INTEGER PRIMARY KEY CHECK(n BETWEEN 1 AND ${LIMIT}),
    case_key TEXT NOT NULL CHECK(length(case_key)=71),
    seq INTEGER NOT NULL CHECK(seq BETWEEN 1 AND ${MAX_HISTORY}),
    condition TEXT UNIQUE,
    body TEXT NOT NULL CHECK(length(CAST(body AS BLOB)) BETWEEN 1 AND ${MAX_BODY}),
    record_hash TEXT NOT NULL UNIQUE CHECK(length(record_hash)=71),
    CHECK((seq=1 AND condition IS NOT NULL) OR (seq<>1 AND condition IS NULL)),
    UNIQUE(case_key,seq)
  ) STRICT, WITHOUT ROWID;
  CREATE TRIGGER evidence_no_update BEFORE UPDATE ON evidence BEGIN
    SELECT RAISE(ABORT,'append only');
  END;
  CREATE TRIGGER evidence_no_delete BEFORE DELETE ON evidence BEGIN
    SELECT RAISE(ABORT,'append only');
  END;
  CREATE TRIGGER evidence_no_replace BEFORE INSERT ON evidence
  WHEN EXISTS(SELECT 1 FROM evidence WHERE n=NEW.n OR
    (case_key=NEW.case_key AND seq=NEW.seq) OR condition=NEW.condition OR record_hash=NEW.record_hash)
  BEGIN SELECT RAISE(ABORT,'append only'); END;
`;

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
function close(db) { db?.close(); }
function fileId(path) {
  const stat = lstatSync(path, { bigint: true });
  need(stat.isFile() && stat.nlink === 1n && stat.ino !== 0n, 'Unsafe database file');
  return `${stat.dev}:${stat.ino}`;
}
function absent(path) {
  need(lstatSync(path, { throwIfNoEntry: false }) === undefined, 'Owner path already exists');
}
function outside(a, b) {
  const r = relative(a, b);
  return isAbsolute(r) || r === '..' || r.startsWith('..' + sep);
}

// Both preplanned leaf directories must be fresh, with existing trusted parents.
// A failed initialization intentionally leaves its artifacts for the owner.
function paths(authorityDir, anchorDir) {
  const dirs = [authorityDir, anchorDir].map(d => {
    need(typeof d === 'string' && isAbsolute(d) && resolve(d) === d && dirname(d) !== d, 'Expected absolute directory');
    need(realpathSync.native(dirname(d)) === dirname(d), 'Noncanonical parent');
    return d;
  });
  need(outside(dirs[0], dirs[1]) && outside(dirs[1], dirs[0]), 'Separate owner directories required');
  const files = dirs.map(d => resolve(d, 'store.sqlite'));
  function check() {
    for (const d of dirs) need(lstatSync(d).isDirectory() && realpathSync.native(d) === d, 'Unsafe owner directory');
    const ids = files.map(fileId);
    need(ids[0] !== ids[1], 'Aliased stores');
    return ids;
  }
  function create() {
    for (const d of dirs) absent(d);
    for (const d of dirs) mkdirSync(d, { mode: 0o700 });
    for (const file of files) {
      absent(file);
      closeSync(openSync(file, 'wx', 0o600));
    }
    return check();
  }
  return { files, check, create };
}

function ns(value) {
  if (typeof value === 'number') value = BigInt(integer(value));
  need(typeof value === 'bigint' && value >= 0n && value <= MAX_NS, 'Invalid monotonic time');
  return value;
}
function sample(clock, generation) {
  const t = clock();
  need(t.domain === DOMAIN && t.generation === generation, 'Clock identity mismatch');
  return [generation, integer(t.wallMs), ns(t.monoNs).toString()];
}
function checkTime(t, prior, generation) {
  need(Array.isArray(t) && t.length === 3 && t[0] === generation, 'Clock generation mismatch');
  integer(t[1]);
  need(typeof t[2] === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(t[2]), 'Invalid monotonic encoding');
  const current = ns(BigInt(t[2]));
  if (!prior) return;
  const wall = BigInt(t[1] - prior[1]) * 1_000_000n;
  const elapsed = current - BigInt(prior[2]);
  need(wall > 0n && elapsed > 0n, 'Clock rollback or repeated sample');
  // Allow 2 ms of quantization plus 100 ppm of elapsed-time drift.
  const tolerance = 2_000_000n + elapsed / 10_000n;
  need(wall >= elapsed - tolerance && wall <= elapsed + tolerance, 'Clock elapsed mismatch');
}

function verifySource(c, kind, data, wall, keys) {
  need(Array.isArray(data) && data.length === 3, 'Invalid source envelope');
  const raw = base64(data[0], MAX_RAW);
  const signature = base64(data[1], 64);
  const source = keys[ROLES[kind]];
  need(signature.length === 64 && verify(null, raw, source.key, signature), 'Invalid fixture signature');
  need(data[2] === digest(raw), 'Raw digest mismatch');
  const payload = JSON.parse(raw.toString('utf8'));
  need(Array.isArray(payload) && payload.length === 15, 'Invalid signed payload');
  const event = integer(payload[12]);
  const link = ({ decision: c.input, corroboration: c.opening, outcome: c.decision })[kind] ?? null;
  if (kind !== 'quote' && kind !== 'opening') need(link !== null, 'Missing source input');
  need(raw.equals(fixturePayload(c.condition, kind, source.id, event, link, payload[14])), 'Signed source, revision, case or input mismatch');
  need(event <= wall, 'Future observation');
  if (kind === 'corroboration') need(event >= c.end + DELAY, 'Early corroboration');
  else if (kind === 'outcome') need(event >= c.end, 'Early outcome');
  else {
    need(event >= c.start && event < c.end && (c[kind] || wall < c.end), 'Outside input window');
    if (kind === 'opening') need(event === c.start, 'Wrong opening boundary');
    if (kind === 'decision') need(event >= c.frozenAt, 'Decision predates freeze');
  }
  return payload[14];
}
function classify(c, kind, data, wall, keys) {
  const value = verifySource(c, kind, data, wall, keys);
  if (c.seen.has(data[2])) return { retry: true };
  const mismatch = kind === 'corroboration' && value !== c.values.opening;
  if (c[kind]) need(value !== c.values[kind], 'Unexpected or duplicate event');
  return { value, conflict: mismatch || !!c[kind] };
}
function conflictResult(c) {
  return Object.freeze({
    kind: 'synthetic-evidence-conflict', caseKey: c.key,
    count: c.conflicts, head: c.head, sequence: c.history.length,
    source: c.lastConflict.kind, digest: c.lastConflict.digest,
    exhausted: c.conflicts === MAX_CONFLICTS
  });
}
function inputFor(c) {
  return hash([DOMAIN, VERSION, 'frozen-input', c.key, c.quote, c.opening, c.head]);
}
// An unkeyed historical diagnostic. Only anchored inspect/replay establishes
// its current status. A detached receipt is neither proof nor a real score.
function readiness(c, request, time, n, configHash) {
  const fields = {
    kind: 'synthetic-diagnostic-readiness', version: VERSION,
    source_authority: 'fixture', realScoreable: false, strict: false,
    caseKey: c.key, condition: c.condition, series: SERIES, policy: POLICY,
    startMs: c.start, closeMs: c.end, configuration: configHash,
    request: commitment(request), input: c.input, quote: c.quote,
    opening: c.opening, decision: c.decision, corroboration: c.corroboration,
    outcome: c.outcome, outcomeLabel: c.values.outcome, evidence: [...c.history], previous: c.head,
    sequence: n, received: time
  };
  return { ...fields, binding: hash([DOMAIN, 'receipt', fields]) };
}
function immutable(receipt) {
  Object.freeze(receipt.evidence);
  Object.freeze(receipt.received);
  return Object.freeze(receipt);
}

// Supply SPKI DER public keys as canonical base64. The trusted fixture clock
// must preserve its domain, generation and monotonic epoch across restarts.
// Pass only the returned evidence interface to a less trusted caller. Keep
// initializeOwnerOnly and the factory under owner control.
export function createProspectiveEvidence({ authorityDir, anchorDir, authorityId, generation, sources, clock, phase }) {
  id(authorityId);
  need(integer(generation) > 0 && typeof clock === 'function', 'Invalid host configuration');
  const stores = paths(authorityDir, anchorDir);
  const [path, anchorPath] = stores.files;
  const ctx = Object.freeze({ path, anchorPath, authorityId, generation, phase });
  const { pins, keys } = provision(sources);
  const config = [DOMAIN, VERSION, authorityId, generation, SERIES, POLICY,
    WINDOW, DELAY, MAX_CASES, MAX_RAW, MAX_BODY, 'ed25519', pins, STEPS,
    Object.entries(ROLES), 'clock-ms-ns-v1', 2_000_000, 10_000,
    'condition-start-aligned-v1', 'canonical-json-array-v1', 'fixture',
    'synthetic-price-ticks-v1', 'append-only-conflicts-v1', MAX_CONFLICTS];
  const configHash = hash(config);
  let fileIds;
  function open(file, readOnly) {
    const index = stores.files.indexOf(file);
    need(index >= 0 && fileIds && fileId(file) === fileIds[index], 'Store identity changed');
    const db = new DatabaseSync(file, { readOnly, timeout: 5000, allowExtension: false });
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA recursive_triggers=ON; PRAGMA synchronous=FULL;');
      need(db.prepare('PRAGMA journal_mode').get().journal_mode === 'delete' &&
        db.prepare('PRAGMA synchronous').get().synchronous === 2, 'Unsafe SQLite configuration');
      if (readOnly) db.exec('PRAGMA query_only=ON');
      need(fileId(file) === fileIds[index], 'Store identity changed');
      return db;
    } catch (error) { db.close(); throw error; }
  }

  // Replay is the single validator for both candidate inserts and stored rows.
  // Every logical row, including the global ordinal, is framed into the root.
  function apply(state, n, key, seq, condition, body, recordHash) {
    need(n === state.n + 1 && n <= LIMIT, 'Invalid global sequence');
    commitment(key);
    const fields = JSON.parse(body);
    need(Array.isArray(fields) && fields.length === 4 && json(fields) === body && Buffer.byteLength(body) <= MAX_BODY, 'Noncanonical record');
    const [kind, time, previous, data] = fields;
    checkTime(time, state.time, generation);
    if (state.n > 1) checkTime(time, state.firstTime, generation);
    let c = state.cases.get(key);
    if (seq === 1) {
      need(!c && state.cases.size < MAX_CASES, 'Duplicate or excessive enrollment');
      c = { ...describe(condition), head: ZERO, history: [], conflicts: 0,
        seen: new Set(), values: Object.create(null) };
      need(c.key === key, 'Wrong derived case key');
      state.cases.set(key, c);
    } else need(c && condition === null, 'Missing enrollment');
    need(seq === c.history.length + 1 && seq <= MAX_HISTORY, 'Invalid case sequence');
    need(previous === c.head, 'Wrong parent');
    need(recordHash === hash([DOMAIN, VERSION, configHash, n, key, seq, condition, body]), 'Invalid record hash');
    const wall = time[1];
    if (kind === 'conflict') {
      need(Array.isArray(data) && data.length === 2, 'Invalid conflict envelope');
      const [source, envelope] = data;
      need(typeof source === 'string' && Object.hasOwn(ROLES, source), 'Invalid conflict source');
      need(c[source] || (source === 'corroboration' && c.decision), 'Unexpected conflict');
      need(classify(c, source, envelope, wall, keys).conflict, 'Invalid or duplicate conflict');
      need(c.conflicts < MAX_CONFLICTS, 'Conflict history exhausted');
      c.conflicts++;
      c.lastConflict = { kind: source, digest: envelope[2] };
      c.seen.add(envelope[2]);
    } else {
      need(!c.conflicts && kind === STEPS[seq - 1], 'Unexpected or duplicate event');
    }
    if (kind === 'plan') {
      need(wall < c.start && data === null, 'Enrollment must precede start');
    } else if (kind === 'freeze') {
      need(wall >= c.start && wall < c.end, 'Late freeze');
      need(data === inputFor(c), 'Wrong frozen input');
      c.input = data;
      c.frozenAt = wall;
    } else if (kind === 'receipt') {
      exact(data, readiness(c, data.request, time, n, configHash), 'Invalid readiness receipt');
      c.receipt = immutable(data);
    } else if (kind !== 'conflict') {
      const observation = classify(c, kind, data, wall, keys);
      need(!observation.retry && !observation.conflict, 'Unrecorded source conflict');
      c[kind] = data[2];
      c.values[kind] = observation.value;
      c.seen.add(data[2]);
    }
    c.head = recordHash;
    c.history.push(recordHash);
    state.n = n;
    state.firstTime ??= time;
    state.time = time;
    return c;
  }
  function scan(db) {
    const state = { n: 0, time: null, firstTime: null, cases: new Map() };
    const h = createHash('sha256');
    frame(h, config);
    const rows = db.prepare(`SELECT n, ${textColumn('case_key', 71)}, seq,
      condition IS NULL AS no_condition, ${textColumn('condition', 96)},
      ${textColumn('body', MAX_BODY)}, ${textColumn('record_hash', 71)}
      FROM evidence ORDER BY n LIMIT ${LIMIT + 1}`);
    for (const row of rows.iterate()) {
      const values = [row.n, decode(row.case_key), row.seq,
        row.no_condition ? null : decode(row.condition), decode(row.body), decode(row.record_hash)];
      apply(state, ...values);
      frame(h, values);
    }
    frame(h, ['count', state.n]);
    state.root = 'sha256:' + h.digest('hex');
    return state;
  }
  const protocol = createDomainAnchorProtocol({
    domain: DOMAIN, version: VERSION, schema, domainRoot: db => scan(db).root,
    open, close, transaction, requireValue: need
  });
  function initializeOwnerOnly() {
    need(!fileIds, 'Already opened');
    fileIds = stores.create();
    protocol.initialize(ctx);
  }
  function run(write, action) {
    const current = stores.check();
    fileIds ??= current;
    exact(current, fileIds, 'Store identity changed');
    const db = open(path, !write);
    try {
      const trusted = () => action(db, scan(db));
      return write ? protocol.write(db, ctx, 'admission', trusted) : protocol.read(db, ctx, trusted);
    } finally { close(db); }
  }
  function append(condition, kind, value) {
    const key = caseKey(condition);
    return run(true, (db, state) => {
      const c = state.cases.get(key);
      if (kind === 'receipt' && c?.conflicts) return conflictResult(c);
      if (kind === 'receipt' && c?.receipt) {
        need(c.receipt.request === value, 'Divergent finalization');
        return c.receipt;
      }
      const seq = (c?.history.length ?? 0) + 1;
      const source = Object.hasOwn(ROLES, kind);
      if (source && c?.seen.has(value[2])) {
        verifySource(c, kind, value, state.time[1], keys);
        return c.conflicts ? conflictResult(c) : value[2];
      }
      const expected = !c?.conflicts && kind === STEPS[seq - 1];
      need(expected || (source && (c?.[kind] || (kind === 'corroboration' && c?.decision))),
        'Unexpected or duplicate event');
      const n = state.n + 1;
      const time = sample(clock, generation);
      let data = value;
      let recordKind = kind;
      if (source) {
        const observation = classify(c, kind, value, time[1], keys);
        if (observation.conflict) {
          need(c.conflicts < MAX_CONFLICTS, 'Conflict history exhausted');
          recordKind = 'conflict';
          data = [kind, value];
        } else need(expected, 'Unexpected or duplicate event');
      }
      if (kind === 'freeze') data = inputFor(c);
      if (kind === 'receipt') data = readiness(c, value, time, n, configHash);
      const enrollment = seq === 1 ? condition : null;
      const body = json([recordKind, time, c?.head ?? ZERO, data]);
      const recordHash = hash([DOMAIN, VERSION, configHash, n, key, seq, enrollment, body]);
      const row = [n, key, seq, enrollment, body, recordHash];
      const next = apply(state, ...row);
      need(db.prepare('INSERT INTO evidence VALUES(?,?,?,?,?,?)').run(...row).changes === 1, 'Insert failed');
      if (recordKind === 'conflict') return conflictResult(next);
      if (kind === 'receipt') return next.receipt;
      if (kind === 'freeze') return next.input;
      return kind === 'plan' ? key : next[kind];
    });
  }
  const evidence = Object.freeze({
    plan(condition) {
      need(arguments.length === 1, 'Unexpected enrollment fields');
      return append(condition, 'plan', null);
    },
    observe(condition, kind, raw, signature) {
      need(arguments.length === 4 && typeof kind === 'string' && Object.hasOwn(ROLES, kind), 'Invalid source event');
      need(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= MAX_RAW && Buffer.isBuffer(signature) && signature.length === 64, 'Invalid source bytes');
      const bytes = Buffer.from(raw);
      return append(condition, kind, [bytes.toString('base64'), Buffer.from(signature).toString('base64'), digest(bytes)]);
    },
    freeze(condition) {
      need(arguments.length === 1, 'Unexpected freeze fields');
      return append(condition, 'freeze', null);
    },
    finalize(condition, request) {
      need(arguments.length === 2, 'Unexpected finalization fields');
      return append(condition, 'receipt', commitment(request));
    },
    inspect(condition) {
      const key = caseKey(condition);
      return run(false, (_db, state) => {
        const c = state.cases.get(key);
        return Object.freeze({ root: state.root, count: state.n, key,
          sequence: c?.history.length ?? 0, head: c?.head ?? null,
          conflict: c?.conflicts ? conflictResult(c) : null,
          receipt: c?.receipt ?? null });
      });
    }
  });
  return Object.freeze({ initializeOwnerOnly, evidence });
}
