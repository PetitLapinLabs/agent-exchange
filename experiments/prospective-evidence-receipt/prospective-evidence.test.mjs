// Node 24.24.0, node --test prospective-evidence.test.mjs
// All keys, observations and clock values are synthetic. The fault test throws
// in-process. It is not a process-kill test. The shared core owns crash tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { copyFileSync, mkdtempSync, realpathSync, rmSync, unlinkSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createProspectiveEvidence, conditionFor, caseKey, fixturePayload } from './prospective-evidence.mjs';

const DOMAIN = 'synthetic.prospective-evidence';
const START = 1_800_000_000_000;
const END = START + 900_000;
const A = conditionFor(START);
const B = conditionFor(END);
const H = s => 'sha256:' + createHash('sha256').update(s).digest('hex');
const REQUEST = H('synthetic diagnostic request');
const TICKS = 12_345;
const role = { quote: 'venue', opening: 'venue', decision: 'decision', corroboration: 'corroborator', outcome: 'venue' };
const stamp = wallMs => ({ domain: DOMAIN, generation: 7, wallMs, monoNs: BigInt(wallMs - START + 1_000_000) * 1_000_000n });

if (!isMainThread) {
  const { options, gate } = workerData;
  const sync = new Int32Array(gate);
  const api = createProspectiveEvidence({ ...options, clock: () => stamp(END + 60_030) }).evidence;
  parentPort.postMessage('ready');
  Atomics.wait(sync, 0, 0, 10_000);
  try {
    const { packet, request = REQUEST } = workerData;
    parentPort.postMessage(packet
      ? api.observe(A, 'outcome', ...packet.map(bytes => Buffer.from(bytes)))
      : api.finalize(A, request));
  } catch (error) {
    if (error.message !== 'Divergent finalization') throw error;
    parentPort.postMessage({ error: error.message });
  }
} else {
  function withDb(file, action) {
    const db = new DatabaseSync(file);
    try { return action(db); } finally { db.close(); }
  }
  function setup(t) {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'prospective-fixture-')));
    t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3 }));
    const sources = {};
    const privateKeys = {};
    for (const r of ['venue', 'corroborator', 'decision']) {
      const pair = generateKeyPairSync('ed25519');
      privateKeys[r] = pair.privateKey;
      sources[r] = { id: `fixture-${r}`, spki: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
    }
    const options = { authorityDir: join(base, 'authority'), anchorDir: join(base, 'protected-owner'),
      authorityId: 'fixture-owner-001', generation: 7, sources };
    const f = {
      base, options, sources, privateKeys, now: START - 100, overrides: {}, samples: 0,
      authority: join(options.authorityDir, 'store.sqlite'), anchor: join(options.anchorDir, 'store.sqlite'),
      host(extra = {}) {
        return createProspectiveEvidence({ ...options, clock: () => {
          f.samples++;
          return { ...stamp(f.now), ...f.overrides };
        }, ...extra });
      },
      packet(kind, event, link = null, changes = {}) {
        const r = role[kind];
        const observation = kind === 'outcome' ? (changes.label ?? 'Up')
          : kind === 'opening' || kind === 'corroboration' ? (changes.ticks ?? TICKS)
          : changes.commit ?? H(`opaque-${kind}`);
        let raw = fixturePayload(changes.condition ?? A, kind, changes.id ?? sources[r].id,
          event, link, observation);
        if (changes.edit) {
          const fields = JSON.parse(raw.toString());
          changes.edit(fields);
          raw = Buffer.from(JSON.stringify(fields));
        }
        if (changes.padding) raw = Buffer.concat([raw, Buffer.from(' ')]);
        return [raw, sign(null, raw, privateKeys[changes.writer ?? r])];
      },
      send(kind, event, link = null, changes = {}) {
        return f.api.observe(A, kind, ...f.packet(kind, event, link, changes));
      },
      plan() { return f.api.plan(A); },
      inputs() {
        f.plan();
        f.now = START + 10;
        f.quote = f.send('quote', START + 5);
        f.now = START + 20;
        f.opening = f.send('opening', START);
      },
      decide() {
        f.inputs();
        f.now = START + 30;
        f.input = f.api.freeze(A);
        f.now = START + 40;
        f.decision = f.send('decision', START + 35, f.input);
      },
      ready() {
        f.decide();
        f.now = END + 60_010;
        f.corroboration = f.send('corroboration', END + 60_000, f.opening);
        f.now = END + 60_020;
        f.outcome = f.send('outcome', END + 1, f.decision);
        f.now = END + 60_030;
      }
    };
    const host = f.host();
    host.initializeOwnerOnly();
    f.api = host.evidence;
    return f;
  }

  test('complete synthetic flow, immutable receipt, restart and exact replay', t => {
    const f = setup(t);
    const initial = f.api.inspect(A);
    assert.equal(initial.count, 0);
    f.ready();
    const before = f.api.inspect(A);
    assert.equal(before.sequence, 7);
    assert.notEqual(before.root, initial.root);
    const receipt = f.api.finalize(A, REQUEST);
    assert.equal(receipt.source_authority, 'fixture');
    assert.equal(receipt.realScoreable, false);
    assert.equal(receipt.strict, false);
    assert.equal(receipt.outcomeLabel, 'Up');
    assert.equal(receipt.caseKey, caseKey(A));
    assert.equal(receipt.previous, before.head);
    assert.equal(receipt.evidence.length, 7);
    for (const k of ['quote', 'opening', 'decision', 'corroboration', 'outcome', 'input']) assert.equal(receipt[k], f[k]);
    assert.ok(Object.isFrozen(receipt) && Object.isFrozen(receipt.evidence) && Object.isFrozen(receipt.received));
    assert.throws(() => { receipt.strict = true; });
    const after = f.api.inspect(A);
    assert.equal(after.count, 8);
    assert.notEqual(after.root, before.root);
    const reopened = f.host({ clock: () => { throw new Error('replay sampled clock'); } }).evidence;
    assert.equal(JSON.stringify(reopened.finalize(A, REQUEST)), JSON.stringify(receipt));
    assert.deepEqual(reopened.inspect(A), after);
    assert.throws(() => reopened.finalize(A, H('different')), /Divergent/);
    assert.throws(() => reopened.finalize(A, REQUEST, true));
    assert.throws(() => f.send('outcome', END + 2, f.decision), /duplicate/);
    assert.deepEqual(reopened.inspect(A), after);
    withDb(f.authority, db => {
      const rows = db.prepare('SELECT * FROM evidence ORDER BY n').all();
      assert.equal(rows.length, 8);
      const [kind, time, parent, envelope] = JSON.parse(rows[1].body);
      assert.equal(kind, 'quote');
      assert.equal(time[1], START + 10);
      assert.equal(parent, rows[0].record_hash);
      assert.equal(H(Buffer.from(envelope[0], 'base64')), f.quote);
      assert.equal(JSON.parse(Buffer.from(envelope[0], 'base64').toString())[11], 1);
    });
  });

  test('owner-only exclusive creation, unchanged identity and independent pins', t => {
    const f = setup(t);
    assert.throws(() => f.host().initializeOwnerOnly(), /already exists/);
    assert.throws(() => f.host({ anchorDir: f.options.authorityDir }), /Separate/);
    assert.throws(() => f.host({ authorityId: 'another-owner' }).evidence.inspect(A), /identity/);
    assert.throws(() => f.host({ generation: 8 }).evidence.inspect(A), /identity/);
    const sources = structuredClone(f.sources);
    sources.decision.spki = sources.venue.spki;
    assert.throws(() => f.host({ sources }), /independent/);
    sources.decision.spki = f.sources.decision.spki;
    sources.decision.id = sources.venue.id;
    assert.throws(() => f.host({ sources }), /independent/);
    unlinkSync(f.anchor);
    assert.throws(() => f.api.inspect(A));
    assert.throws(() => f.host().initializeOwnerOnly());
    linkSync(f.authority, f.anchor);
    assert.throws(() => f.host().evidence.inspect(A), /Unsafe|Aliased/);
  });

  test('host prewindow gate, canonical condition, no historical relabel or alternate ID', t => {
    const f = setup(t);
    f.now = START;
    assert.throws(() => f.plan(), /precede/);
    f.now = END + 1;
    assert.throws(() => f.plan(), /precede/);
    assert.throws(() => f.api.plan(A, 'alternate-id'));
    assert.throws(() => f.api.plan(A, { wallMs: START - 1 }));
    assert.throws(() => f.api.plan(A.replace('-180', '-0180')));
    assert.throws(() => f.api.plan(A + '-alternate'));
    assert.equal(f.api.inspect(A).count, 0);
    const future = conditionFor(END + 900_000);
    assert.equal(f.api.plan(future), caseKey(future));
    f.now++;
    assert.throws(() => f.api.plan(future), /duplicate/);
    assert.throws(() => f.api.plan(future, 'other'));
    assert.throws(() => f.api.observe(future, 'quote', ...f.packet('quote', START + 1)), /mismatch/);
  });

  test('source bytes, signature, writer, identity, revision, boundary and duplicate checks', t => {
    const f = setup(t);
    f.plan();
    f.now = START + 10;
    const [raw, sig] = f.packet('quote', START + 1);
    const modified = Buffer.from(raw);
    modified[5] ^= 1;
    assert.throws(() => f.api.observe(A, 'quote', modified, sig), /signature/);
    assert.throws(() => f.api.observe(A, 'quote', raw, Buffer.alloc(64)), /signature/);
    assert.throws(() => f.api.observe(A, 'quote', raw, sig, START - 1));
    assert.throws(() => f.api.observe(A, 'quote', Buffer.alloc(2049), sig));
    for (const change of [
      { writer: 'decision' }, { id: 'unknown-writer' }, { condition: B },
      { edit: a => { a[11] = 2; } }, { edit: a => { a[9] = 'decision'; } },
      { edit: a => { a[6]++; } }, { edit: a => { a[4] = 'other-series'; } },
      { edit: a => { a[5] = 'other-policy'; } }, { padding: true }
    ]) assert.throws(() => f.send('quote', START + 1, null, change));
    assert.throws(() => f.send('quote', START - 1), /window/);
    assert.throws(() => f.send('quote', START + 11), /Future/);
    assert.equal(f.api.inspect(A).count, 1);
    f.api.observe(A, 'quote', raw, sig);
    f.now++;
    assert.equal(f.api.observe(A, 'quote', raw, sig), H(raw));
    assert.throws(() => f.send('opening', START + 1), /boundary/);
    assert.equal(f.api.inspect(A).count, 2);
  });

  test('late quote denied', t => {
    const f = setup(t);
    f.plan();
    f.now = END;
    assert.throws(() => f.send('quote', START), /window/);
  });
  test('late opening and premature freeze denied', t => {
    const f = setup(t);
    f.plan();
    f.now = START + 5;
    f.send('quote', START);
    assert.throws(() => f.api.freeze(A));
    f.now = END;
    assert.throws(() => f.send('opening', START), /window/);
  });
  test('late freeze denied', t => {
    const f = setup(t);
    f.inputs();
    f.now = END;
    assert.throws(() => f.api.freeze(A), /Late freeze/);
  });
  test('decision binds frozen input and cannot arrive at close', t => {
    const f = setup(t);
    f.inputs();
    f.now = START + 30;
    const input = f.api.freeze(A);
    f.now += 10;
    assert.throws(() => f.send('decision', START + 35, H('wrong input')), /mismatch/);
    assert.throws(() => f.send('decision', START + 29, input), /predates/);
    assert.throws(() => f.send('decision', START + 35, input, { writer: 'venue' }), /signature/);
    assert.equal(f.send('opening', START), f.opening);
    f.now = END;
    assert.throws(() => f.send('decision', END - 1, input), /window/);
  });

  test('delayed independent corroboration and final venue outcome are mandatory', t => {
    const f = setup(t);
    f.decide();
    f.now = END + 59_999;
    assert.throws(() => f.send('corroboration', f.now, f.opening), /Early/);
    assert.throws(() => f.send('corroboration', END + 60_000, f.opening), /Future/);
    assert.throws(() => f.send('outcome', END, f.decision), /Unexpected/);
    f.now = END + 60_010;
    const delayed = END + 60_000;
    assert.throws(() => f.send('corroboration', delayed, f.quote), /mismatch/);
    assert.throws(() => f.send('corroboration', delayed, f.opening, { condition: B }), /mismatch/);
    assert.throws(() => f.send('corroboration', delayed, f.opening, { writer: 'venue' }), /signature/);
    f.send('corroboration', delayed, f.opening);
    f.now++;
    assert.throws(() => f.api.finalize(A, REQUEST), /Unexpected/);
    assert.throws(() => f.send('outcome', END - 1, f.decision), /Early/);
    assert.throws(() => f.send('outcome', END, f.decision, { condition: B }), /mismatch/);
    assert.throws(() => f.send('outcome', END, f.decision, { writer: 'corroborator' }), /signature/);
    assert.throws(() => f.send('outcome', END, f.opening), /mismatch/);
    const [, upSignature] = f.packet('outcome', END, f.decision);
    const [down, downSignature] = f.packet('outcome', END, f.decision, { label: 'Down' });
    assert.throws(() => f.api.observe(A, 'outcome', down, upSignature), /signature/);
    for (const label of ['Tie', 'Unknown', 'up', 'Down ', '', null, 1, ['Up'], H('opaque-outcome')]) {
      const packet = f.packet('outcome', END, f.decision, { edit: a => { a[14] = label; } });
      assert.throws(() => f.api.observe(A, 'outcome', ...packet), /Invalid outcome label/);
    }
    assert.equal(f.api.inspect(A).sequence, 6);
    f.api.observe(A, 'outcome', down, downSignature);
    f.now++;
    const receipt = f.api.finalize(A, REQUEST);
    assert.equal(receipt.strict, false);
    assert.equal(receipt.outcomeLabel, 'Down');
    assert.equal(receipt.outcome, H(down));
  });

  for (const finalized of [false, true]) {
    test(`signed opposite venue labels survive restart ${finalized ? 'after' : 'before'} finalization`, t => {
      const f = setup(t);
      f.ready();
      const receipt = finalized ? f.api.finalize(A, REQUEST) : null;
      const before = f.api.inspect(A);
      f.now++;
      const [raw, signature] = f.packet('outcome', END + 1, f.decision, { label: 'Down' });
      assert.throws(() => f.api.observe(A, 'outcome', raw, Buffer.alloc(64)), /signature/);
      assert.throws(() => f.send('outcome', END + 1, f.opening, { label: 'Down' }), /mismatch/);
      assert.throws(() => f.send('outcome', END + 1, f.decision,
        { label: 'Down', writer: 'corroborator' }), /signature/);
      assert.throws(() => f.send('outcome', END + 1, f.decision,
        { edit: a => { a[14] = 'down'; } }), /Invalid outcome label/);
      assert.deepEqual(f.api.inspect(A), before);

      const conflict = f.api.observe(A, 'outcome', raw, signature);
      assert.equal(conflict.kind, 'synthetic-evidence-conflict');
      assert.equal(conflict.source, 'outcome');
      assert.equal(conflict.digest, H(raw));
      assert.equal(conflict.count, 1);
      assert.ok(Object.isFrozen(conflict));
      const after = f.api.inspect(A);
      assert.equal(after.count, before.count + 1);
      assert.notEqual(after.root, before.root);
      assert.deepEqual(after.conflict, conflict);
      assert.deepEqual(after.receipt, receipt);
      if (receipt) {
        assert.ok(Object.isFrozen(after.receipt));
        assert.equal(after.receipt.outcomeLabel, 'Up');
      }
      withDb(f.authority, db => {
        const row = db.prepare('SELECT * FROM evidence ORDER BY n DESC LIMIT 1').get();
        assert.equal(row.n, after.count);
        assert.equal(row.seq, after.sequence);
        assert.equal(row.record_hash, conflict.head);
        assert.deepEqual(JSON.parse(row.body), ['conflict',
          [7, f.now, stamp(f.now).monoNs.toString()], before.head,
          ['outcome', [raw.toString('base64'), signature.toString('base64'), H(raw)]]]);
      });
      const reopened = f.host({ clock: () => assert.fail('retry sampled clock') }).evidence;
      assert.deepEqual(reopened.inspect(A), after);
      assert.deepEqual(reopened.observe(A, 'outcome', raw, signature), conflict);
      assert.throws(() => reopened.observe(A, 'outcome', raw, Buffer.alloc(64)), /signature/);
      assert.deepEqual(reopened.finalize(A, REQUEST), conflict);
      assert.deepEqual(reopened.finalize(A, H('another request')), conflict);
      assert.deepEqual(reopened.inspect(A), after);
    });
  }

  test('corroboration signs both the opening digest and exact synthetic ticks', t => {
    const f = setup(t);
    f.decide();
    f.now = END + 60_010;
    const event = END + 60_000;
    const before = f.api.inspect(A);
    for (const value of [String(TICKS), TICKS + 0.5, 0, -1, null, [TICKS], H('agreement')]) {
      assert.throws(() => f.send('corroboration', event, f.opening,
        { edit: a => { a[14] = value; } }));
    }
    assert.throws(() => f.send('corroboration', event, f.quote, { ticks: TICKS + 1 }), /mismatch/);
    assert.throws(() => f.send('corroboration', event, f.opening,
      { ticks: TICKS + 1, writer: 'venue' }), /signature/);
    assert.deepEqual(f.api.inspect(A), before);
    const conflict = f.send('corroboration', event, f.opening, { ticks: TICKS + 1 });
    assert.equal(conflict.kind, 'synthetic-evidence-conflict');
    assert.equal(conflict.source, 'corroboration');
    assert.equal(f.api.inspect(A).receipt, null);
    f.api = f.host().evidence;
    assert.deepEqual(f.api.finalize(A, REQUEST), conflict);
    assert.deepEqual(f.send('corroboration', event, f.opening, { ticks: TICKS + 1 }), conflict);
    assert.equal(f.api.inspect(A).count, before.count + 1);
  });

  test('late contradictory corroboration preserves the historical receipt and fails closed at capacity', t => {
    const f = setup(t);
    f.ready();
    const receipt = f.api.finalize(A, REQUEST);
    let conflict;
    for (let i = 1; i <= 8; i++) {
      f.now++;
      conflict = f.send('corroboration', f.now, f.opening, { ticks: TICKS + i });
      assert.equal(conflict.count, i);
      assert.equal(conflict.exhausted, i === 8);
    }
    const full = f.host().evidence.inspect(A);
    assert.equal(full.sequence, 16);
    assert.deepEqual(full.receipt, receipt);
    assert.deepEqual(full.conflict, conflict);
    assert.deepEqual(f.send('corroboration', f.now, f.opening, { ticks: TICKS + 8 }), conflict);
    f.now++;
    assert.throws(() => f.send('corroboration', f.now, f.opening, { ticks: TICKS + 9 }), /exhausted/);
    assert.deepEqual(f.api.finalize(A, REQUEST), conflict);
    assert.deepEqual(f.api.inspect(A), full);
  });

  test('late signed opening contradiction cannot replace frozen evidence', t => {
    const f = setup(t);
    f.ready();
    const conflict = f.send('opening', START, null, { ticks: TICKS + 1 });
    assert.equal(conflict.source, 'opening');
    assert.deepEqual(f.api.finalize(A, REQUEST), conflict);
    assert.equal(f.api.inspect(A).receipt, null);
  });

  test('global paired clock persists across cases and restarts', t => {
    const f = setup(t);
    f.plan();
    const prior = stamp(f.now);
    f.api = f.host().evidence;
    f.now += 100;
    for (const overrides of [
      { generation: 8 }, { domain: 'other' }, { wallMs: prior.wallMs - 1 },
      { wallMs: prior.wallMs }, { monoNs: prior.monoNs },
      { monoNs: prior.monoNs - 1n }, { monoNs: prior.monoNs + 500_000_000n },
      { monoNs: Number.MAX_SAFE_INTEGER + 1 }, { wallMs: 1.5 }
    ]) {
      f.overrides = overrides;
      assert.throws(() => f.api.plan(B));
    }
    f.overrides = { monoNs: Number(stamp(f.now).monoNs) };
    assert.equal(f.api.plan(B), caseKey(B));
    assert.equal(f.api.inspect(A).count, 2);
  });

  test('global first sample rejects cumulative drift within adjacent tolerances', t => {
    const f = setup(t);
    f.plan();
    const first = stamp(f.now);
    f.now += 10;
    f.overrides = { monoNs: first.monoNs + 8_000_000n };
    assert.equal(f.api.plan(B), caseKey(B));
    f.api = f.host().evidence;
    f.now += 10;
    f.overrides = { monoNs: first.monoNs + 16_000_000n };
    // Each adjacent pair differs by 2 ms, but the global difference is 4 ms.
    assert.throws(() => f.api.plan(conditionFor(END + 900_000)), /Clock elapsed mismatch/);
    assert.equal(f.api.inspect(A).count, 2);
  });

  test('authority-only restore after a different case leaves protected anchor unchanged', t => {
    const f = setup(t);
    f.plan();
    const backup = join(f.base, 'authority-backup.sqlite');
    copyFileSync(f.authority, backup);
    f.now++;
    f.api.plan(B);
    const anchorRow = () => withDb(f.anchor, db => db.prepare('SELECT * FROM owner_anchor').get());
    const stable = anchorRow();
    assert.equal(stable.state, 'STABLE');
    copyFileSync(backup, f.authority);
    const reopened = f.host().evidence;
    assert.throws(() => reopened.inspect(A), /root mismatch/);
    assert.throws(() => reopened.inspect(B), /root mismatch/);
    assert.throws(() => reopened.plan(B), /root mismatch/);
    assert.deepEqual(anchorRow(), stable);
  });

  test('append-only triggers reject update, delete and replace on an ordinary connection', t => {
    const f = setup(t);
    f.plan();
    withDb(f.authority, db => {
      db.exec('PRAGMA recursive_triggers=OFF');
      for (const sql of [
        'UPDATE evidence SET body=body', 'DELETE FROM evidence',
        'INSERT OR REPLACE INTO evidence SELECT * FROM evidence'
      ]) assert.throws(() => db.exec(sql), /append only/);
    });
    assert.equal(f.api.inspect(A).count, 1);
  });

  test('root covers even unused pins, complete history, and schema', t => {
    const f = setup(t);
    f.inputs();
    const sources = structuredClone(f.sources);
    sources.decision.spki = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    assert.throws(() => f.host({ sources }).evidence.inspect(A), /Invalid record hash/);
    sources.decision = { ...f.sources.decision, id: 'another-decision' };
    assert.throws(() => f.host({ sources }).evidence.inspect(A), /Invalid record hash/);
    withDb(f.authority, db => db.exec('CREATE TABLE hidden_history(v TEXT)'));
    assert.throws(() => f.api.inspect(A), /schema mismatch/);
  });

  test('read-only root replay rejects an unanchored malformed historical row', t => {
    const f = setup(t);
    f.inputs();
    withDb(f.authority, db => {
      const sql = db.prepare("SELECT sql FROM sqlite_schema WHERE name='evidence_no_update'").get().sql;
      const version = db.prepare('PRAGMA schema_version').get().schema_version;
      db.exec('DROP TRIGGER evidence_no_update');
      const fields = JSON.parse(db.prepare('SELECT body FROM evidence WHERE n=2').get().body);
      fields[2] = H('foreign parent');
      db.prepare('UPDATE evidence SET body=? WHERE n=2').run(JSON.stringify(fields));
      db.exec(sql);
      db.exec(`PRAGMA schema_version=${version}`);
    });
    assert.throws(() => f.api.inspect(A), /Wrong parent/);
  });

  test('injected exception after durable PENDING freezes the pair without repair', t => {
    const f = setup(t);
    const broken = f.host({ phase(stage, point) {
      if (stage === 'admission' && point === 'pending') throw new Error('fixture interrupt');
    } }).evidence;
    assert.throws(() => broken.plan(A), /fixture interrupt/);
    withDb(f.anchor, db => assert.equal(db.prepare('SELECT state FROM owner_anchor').get().state, 'PENDING'));
    withDb(f.authority, db => assert.equal(db.prepare('SELECT count(*) AS n FROM evidence').get().n, 0));
    assert.throws(() => f.host().evidence.inspect(A), /PENDING/);
    assert.throws(() => f.host().evidence.plan(A), /PENDING/);
    assert.throws(() => f.host().initializeOwnerOnly(), /already exists/);
  });

  async function race(f, left = {}, right = {}) {
    const gate = new SharedArrayBuffer(4);
    const sync = new Int32Array(gate);
    const workers = [];
    let ready = 0;
    function contender(operation) {
      return new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), {
          workerData: { options: f.options, gate, ...operation }, execArgv: []
        });
        workers.push(worker);
        let receipt;
        worker.on('message', message => {
          if (message === 'ready') {
            if (++ready === 2) {
              Atomics.store(sync, 0, 1);
              Atomics.notify(sync, 0);
            }
          } else receipt = message;
        });
        worker.once('error', reject);
        worker.once('exit', code => {
          if (code !== 0 || !receipt) reject(new Error(`Worker exit ${code} without receipt`));
          else resolve(receipt);
        });
      });
    }
    try {
      const results = await Promise.all([contender(left), contender(right)]);
      assert.equal(ready, 2);
      return results;
    } finally {
      Atomics.store(sync, 0, 1);
      Atomics.notify(sync, 0);
      await Promise.allSettled(workers.map(w => w.terminate()));
    }
  }

  test('two worker connections race identical finalization and append one receipt', { timeout: 30_000 }, async t => {
    const f = setup(t);
    f.ready();
    const [left, right] = await race(f);
    assert.deepEqual(left, right);
    const state = f.api.inspect(A);
    assert.equal(state.count, 8);
    assert.deepEqual(state.receipt, left);
    withDb(f.authority, db => assert.equal(db.prepare('SELECT count(*) AS n FROM evidence WHERE seq=8').get().n, 1));
  });

  test('same-case concurrent signed conflict replay appends once', { timeout: 30_000 }, async t => {
    const f = setup(t);
    f.ready();
    const packet = f.packet('outcome', END + 1, f.decision, { label: 'Down' });
    const [left, right] = await race(f, { packet }, { packet });
    assert.deepEqual(left, right);
    assert.equal(left.kind, 'synthetic-evidence-conflict');
    assert.equal(f.api.inspect(A).count, 8);
    assert.deepEqual(f.host().evidence.finalize(A, REQUEST), left);
  });

  test('competing finalization request digests have one winner', { timeout: 30_000 }, async t => {
    const f = setup(t);
    f.ready();
    const requests = [REQUEST, H('competing request')];
    const results = await race(f, ...requests.map(request => ({ request })));
    const state = f.host().evidence.inspect(A);
    assert.equal(state.count, 8);
    const winner = requests.indexOf(state.receipt.request);
    assert.ok(winner >= 0);
    assert.deepEqual(results[winner], state.receipt);
    assert.deepEqual(results[1 - winner], { error: 'Divergent finalization' });
    assert.deepEqual(f.api.finalize(A, requests[winner]), state.receipt);
    assert.throws(() => f.api.finalize(A, requests[1 - winner]), /Divergent/);
  });
}
