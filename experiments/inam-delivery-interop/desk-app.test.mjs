import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDesk } from './desk-app.mjs';

const fixture = JSON.parse(await readFile(new URL('./desk-demo.json', import.meta.url), 'utf8'));

function send(url, path, data, headers = {}) {
  return new Promise((resolve, reject) => {
    const bytes = data === undefined ? null : Buffer.from(JSON.stringify(data));
    const req = request(url + path, {
      method: bytes ? 'POST' : 'GET',
      agent: false,
      headers: {
        ...(bytes && { Origin: url, 'Content-Type': 'application/json', 'Content-Length': bytes.length }),
        ...headers
      }
    }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers,
        body: res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : text
      }));
    });
    req.on('error', reject);
    req.end(bytes);
  });
}

test('loopback security, corrections and persistent replay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'desk-'));
  const options = { dbPath: join(dir, 'test.sqlite'), ...fixture, port: 0 };
  let app;
  try {
    app = await startDesk(options);
    const get = (path, headers) => send(app.url, path, undefined, headers);
    const state = await get('/api/state');
    assert.equal(state.status, 200);
    assert.equal(state.headers['cache-control'], 'no-store');
    assert.equal(state.headers['access-control-allow-origin'], undefined);
    assert.match(state.body.token, /^[a-f0-9]{64}$/);
    assert.equal(state.body.cases.length, 3);
    assert.match((await get('/')).body, /A paid transaction is not proof of delivery/);
    for (const path of ['/desk.css', '/desk-ui.mjs']) assert.equal((await get(path)).status, 200);
    assert.equal((await get('/desk-demo.json')).status, 404);
    assert.equal((await get('/api/state', { Host: 'localhost:1234' })).status, 403);
    assert.equal((await get('/api/state', { Origin: 'null' })).status, 403);

    const [first, second] = state.body.cases;
    const { id } = first;
    assert.equal(first.state, 'OPEN');
    assert.equal(first.resolution, null);
    const post = (path, data, headers) => send(app.url, `/api/${path}`, data, {
      'x-cfa-token': state.body.token, ...headers
    });
    assert.equal((await send(app.url, '/api/request', { id })).status, 403);
    assert.equal((await post('request', { id }, { Origin: 'https://foreign.test' })).status, 403);
    assert.equal((await post('request', { id }, { Origin: 'null' })).status, 403);
    assert.equal((await post('request', { id }, { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post('request', { id: 'x'.repeat(262144) })).status, 413);
    assert.equal((await post('ingest', { id })).status, 404);
    assert.equal((await post('demo-correction', { id })).status, 409);

    const retries = await Promise.all(Array.from({ length: 5 }, () => post('request', { id })));
    for (const result of retries) {
      assert.equal(result.status, 200);
      assert.equal(result.body.state, 'REQUESTED');
      assert.equal(result.body.queue.length, 1);
      assert.deepEqual(result.body.queue, retries[0].body.queue);
    }
    const current = async () => (await get('/api/state')).body.cases.find(c => c.id === id);
    const invalid = await post('replace', { id, ...first.record });
    assert.ok(invalid.status === 409 || invalid.body.state === 'REQUESTED');
    assert.equal((await current()).state, 'REQUESTED');
    assert.equal((await current()).resolution, null);

    const correction = { id, ...fixture.demo[id] };
    const valid = await post('replace', correction);
    assert.equal(valid.status, 200);
    assert.equal(valid.body.state, 'CLOSED');
    assert.equal(valid.body.evaluation.transaction.verdict, 'MATCH');
    assert.equal(valid.body.evaluation.delivery.verdict, 'VERIFIED');
    assert.equal(valid.body.evaluation.buyer.verdict, 'ACCEPTED');
    assert.deepEqual(valid.body.resolution, fixture.demo[id]);
    const replay = await post('replace', correction);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, valid.body);

    assert.equal((await post('request', { id: second.id })).status, 200);
    const demo = await post('demo-correction', { id: second.id });
    assert.equal(demo.status, 200);
    assert.equal(demo.body.state, 'CLOSED');
    assert.equal((await post('demo-correction', { id: second.id })).status, 409);
    const saved = (await get('/api/state')).body.cases;
    await app.close();
    app = await startDesk(options);
    assert.deepEqual((await get('/api/state')).body.cases, saved);
    const restarted = (await get('/api/state')).body;
    assert.notEqual(restarted.token, state.body.token);
    const evaluation = restarted.cases.find(c=>c.id===id).evaluation;
    assert.ok(evaluation.delivery.verdict);
    assert.ok(evaluation.transaction.verdict);
    const persisted = (await get('/api/state')).body.cases.find(item => item.state === 'CLOSED');
    assert.ok(persisted);
    assert.equal(persisted.evaluation.buyer.verdict, 'ACCEPTED');
  } finally {
    try { await app?.close(); }
    finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  }
});
