import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { openDesk } from './desk-store.mjs';
import { evaluate } from './provider-evidence.mjs';

const limit = 256 * 1024;
const assets = new Map([
  ['/', ['desk.html', 'text/html']],
  ['/desk.css', ['desk.css', 'text/css']],
  ['/desk-ui.mjs', ['desk-ui.mjs', 'text/javascript']]
]);
const actions = new Set(['/api/request', '/api/replace', '/api/demo-correction']);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);

async function body(req) {
  if (Number(req.headers['content-length']) > limit) fail(413, 'Payload too large');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) fail(413, 'Payload too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch { fail(400, 'Invalid JSON'); }
}

export async function startDesk({ dbPath, seed = [], demo = {}, port = 0 }) {
  const token = randomBytes(32).toString('hex');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port');
  if (!Array.isArray(seed) || !object(demo)) throw Error('Invalid desk configuration');
  const files = new Map(await Promise.all([...assets].map(async ([route, [name, type]]) =>
    [route, [await readFile(new URL(name, import.meta.url)), type]])));
  const desk = openDesk(dbPath, seed);
  const demos = new Map(Object.entries(demo));
  let url;

  function present(item) {
    const { envelope, deliveryCase } = item.resolution ?? item.record;
    const mapping = item.resolution
      ? { ...item.mapping, receiptId: item.resolution.deliveryCase.receipt.receiptId }
      : item.mapping;
    return { ...item, evaluation: evaluate(mapping, envelope, deliveryCase) };
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      const h = req.headers;
      if (req.headersDistinct.host?.length !== 1 || h.host !== url.slice(7))
        fail(403, 'Invalid host');
      if (h.origin !== undefined && h.origin !== url) fail(403, 'Invalid origin');
      if (Number(h['content-length']) > limit) fail(413, 'Payload too large');
      const path = req.url;
      if (req.method === 'GET') {
        if (h['transfer-encoding'] || Number(h['content-length']) > 0)
          fail(400, 'GET body not allowed');
        if (path === '/api/state')
          return json(200, { token, cases: desk.list().map(present), demoIds: [...demos.keys()] });
        if (!files.has(path)) fail(404, 'Not found');
        const [bytes, type] = files.get(path);
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        return res.end(bytes);
      }
      if (req.method !== 'POST') fail(405, 'Method not allowed');
      if (!actions.has(path)) fail(404, 'Not found');
      if (h.origin !== url || h['x-cfa-token'] !== token) fail(403, 'Invalid origin or token');
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type'] ?? ''))
        fail(415, 'Expected application/json');
      const input = await body(req);
      const replace = path === '/api/replace';
      const keys = replace ? ['id', 'deliveryCase', 'envelope'] : ['id'];
      if (!object(input) || typeof input.id !== 'string' || !input.id ||
          Object.keys(input).length !== keys.length || !keys.every(k => Object.hasOwn(input, k)))
        fail(400, 'Invalid request fields');
      const { id } = input;
      let item;
      try {
        item = desk.get(id);
      } catch {
        fail(404, 'Unknown case');
      }
      if (!item) fail(404, 'Unknown case');
      if (path === '/api/demo-correction' && (!demos.has(id) || item.state !== 'REQUESTED'))
        fail(409, 'Demo correction unavailable');
      const payload = replace ? input : demos.get(id);
      try {
        if (path === '/api/request') desk.request(id);
        else desk.replace(id, payload.deliveryCase, payload.envelope);
      } catch { fail(409, 'Store declined the operation'); }
      return json(200, present(desk.get(id)));
    } catch (err) {
      if (!req.complete) {
        res.setHeader('Connection', 'close');
        req.resume();
      }
      if (!res.headersSent)
        json(err.status ?? 500, { error: err.status ? err.message : 'Desk operation failed' });
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        url = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  } catch (err) { desk.close(); throw err; }
  let closing;
  return {
    url,
    close: async () => {
      closing ??= new Promise(resolve => server.close(resolve)).then(() => desk.close());
      return closing;
    }
  };
}

const load = async path => JSON.parse(await readFile(path, 'utf8'));

async function main() {
  const { values: v } = parseArgs({ options: {
    db: { type: 'string', default: 'desk.sqlite' },
    port: { type: 'string', default: '0' },
    demo: { type: 'boolean' }, seed: { type: 'string' }, import: { type: 'string' }
  } });
  if ([v.demo, v.seed, v.import].filter(x => x !== undefined).length > 1)
    throw Error('Choose only one of --demo, --seed or --import');
  if (v.import !== undefined) {
    const data = await load(v.import);
    const desk = openDesk(v.db);
    try {
      for (const row of Array.isArray(data) ? data : [data]) desk.ingest(row);
    } finally { desk.close(); }
    return;
  }
  const data = v.seed != null
    ? await load(v.seed)
    : v.demo === true || v.db === 'desk.sqlite'
      ? await load(new URL('./desk-demo.json', import.meta.url))
      : { seed: [], demo: {} };
  const config = Array.isArray(data) ? { seed: data } : data;
  if (!Array.isArray(config?.seed)) throw Error('Expected a seed array or {seed, demo}');
  const app = await startDesk({
    dbPath: v.db, port: Number(v.port), seed: config.seed, demo: config.demo ?? {}
  });
  console.log(app.url);
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => app.close().catch(err => { console.error(err); process.exitCode = 1; }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(err => { console.error(err.message); process.exitCode = 1; });
