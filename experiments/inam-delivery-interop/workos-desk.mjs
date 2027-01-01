import http from 'node:http';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {openDesk} from './desk-store.mjs';

const api = 'https://api.workos.com';
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const string = x => typeof x === 'string' && !!x && x.trim() === x;
const own = (x,k) => Object.hasOwn(x,k) ? x[k] : undefined;
const fail = status => { throw Object.assign(new Error('Denied'),{status}); };
const check = (x,status=403) => { if (!x) fail(status); };
const future = exp => Number.isSafeInteger(exp) && exp > Date.now()/1000;
const json = bytes => JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));

function claims(token) {
  const parts = token.split('.');
  check(parts.length === 3,401);
  const bytes = parts.map(p => {
    const b = Buffer.from(p,'base64url');
    check(p && b.toString('base64url') === p,401);
    return b;
  });
  try {
    const c = json(bytes[1]);
    check(object(c),401);
    return c;
  } catch { fail(401); }
}

export function createDeskServer(desk,config,fetcher=globalThis.fetch) {
  const {issuer,clientId,audience,clientSecret,apiKey,tenants,memberships} = structuredClone(config);
  const url = new URL(issuer);
  check(url.protocol === 'https:' && url.origin === issuer &&
    [clientId,audience,clientSecret,apiKey].every(string) && object(tenants) && object(memberships));
  const orgId = x => string(x) && /^org_[A-Za-z0-9]+$/.test(x);
  check(Object.keys(tenants).length && Object.entries(tenants).every(([tenant,org]) => string(tenant) && orgId(org)));
  check(Object.keys(memberships).length && Object.entries(memberships).every(([user,orgs]) =>
    /^user_[A-Za-z0-9]+$/.test(user) && object(orgs) && Object.keys(orgs).length &&
    Object.entries(orgs).every(([org,id]) => orgId(org) && string(id) && /^[A-Za-z0-9_-]+$/.test(id))));
  async function remote(url,options={}) {
    try {
      const r = await fetcher(url,{headers:{Authorization:`Bearer ${apiKey}`},
        ...options,redirect:'error',signal:AbortSignal.timeout(5000),cache:'no-store'});
      check(r.status === 200);
      const x = await r.json();
      check(object(x));
      return x;
    } catch { fail(403); }
  }
  async function authorize(token,action) {
    const t = await remote(issuer+'/oauth2/introspection',{method:'POST',
      headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,
        token,token_type_hint:'access_token'})});
    check(t.active === true && t.token_type === 'access_token' && t.client_id === clientId &&
      t.iss === issuer && t.aud === audience && string(t.sub) && /^user_[A-Za-z0-9]+$/.test(t.sub) &&
      string(t.org_id) && /^org_[A-Za-z0-9]+$/.test(t.org_id) && future(t.exp),401);
    const c = claims(token);
    check(['iss','aud','client_id','sub','org_id','exp'].every(k => c[k] === t[k]) &&
      ![c,t].some(x => x.sub_profile === 'ai_agent' || x.sub_profile?.type === 'ai_agent'),401);
    const needed = action === 'read' ? ['cfa:read'] : ['cfa:read','cfa:'+action];
    check(typeof c.scope === 'string' && /^[\x21\x23-\x5B\x5D-\x7E]+(?: [\x21\x23-\x5B\x5D-\x7E]+)*$/.test(c.scope) &&
      needed.every(p => c.scope.split(' ').includes(p)));
    const org = t.org_id, users = own(memberships,t.sub);
    const id = object(users) && own(users,org);
    check(string(id) && /^[A-Za-z0-9_-]+$/.test(id));
    const m = await remote(`${api}/user_management/organization_memberships/${id}`);
    check(m.object === 'organization_membership' && m.id === id && m.user_id === t.sub &&
      m.organization_id === org && m.status === 'active');
    const roles = Object.hasOwn(m,'roles') ? m.roles : [m.role];
    check(Array.isArray(roles) && roles.length > 0);
    const permissions = new Set();
    for (const role of roles) {
      const slug = role?.slug;
      check(string(slug) && /^[A-Za-z0-9_-]+$/.test(slug));
      const r = await remote(`${api}/authorization/organizations/${org}/roles/${slug}`);
      check(r.object === 'role' && r.slug === slug && r.resource_type_slug === 'organization' &&
        Array.isArray(r.permissions) && r.permissions.every(string));
      for (const p of r.permissions) permissions.add(p);
    }
    check(needed.every(p => permissions.has(p)));
    return t;
  }
  const server = http.createServer({requestTimeout:10000,headersTimeout:5000},async (req,res) => {
    const send = (status,data) => {
      const body = JSON.stringify(data);
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Connection':'close'});
      res.end(body);
    };
    try {
      const h = req.headersDistinct;
      check(req.socket.remoteAddress === '127.0.0.1' && req.socket.localAddress === '127.0.0.1' &&
        h.host?.length === 1 && h.host[0] === `127.0.0.1:${server.address().port}` &&
        !h.origin && !h.cookie && !h['cookie2'] && !h['content-encoding'],400);
      const match = /^\/cases(?:\/([A-Za-z0-9_-]+)(?:\/(request|replace))?)?$/.exec(req.url);
      check(match && req.method === (match[2] ? 'POST' : 'GET'),404);
      const [,id,verb] = match, action = verb || 'read';
      const auth = h.authorization;
      check(auth?.length === 1 && /^Bearer [A-Za-z0-9._~-]+$/.test(auth[0]),401);
      const chunks = [];
      let size = 0, input;
      for await (const chunk of req.iterator({destroyOnReturn:false})) {
        size += chunk.length;
        check(size <= 262144,413);
        chunks.push(chunk);
      }
      if (action === 'replace') {
        check(h['content-type']?.length === 1 && /^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type'][0]),415);
        try { input = json(Buffer.concat(chunks)); } catch { fail(400); }
        check(object(input) && object(input.deliveryCase) && object(input.envelope) &&
          Object.keys(input).length === 2,400);
      } else check(!size,400);
      const t = await authorize(auth[0].slice(7),action);
      const visible = item => string(item?.mapping?.tenant) && own(tenants,item.mapping.tenant) === t.org_id;
      check(future(t.exp),401);
      if (!id) return send(200,desk.list().filter(visible));
      let item;
      try { item = desk.get(id); } catch { fail(404); }
      check(item?.id === id && visible(item),404);
      check(future(t.exp),401);
      const denied = x => x.history.filter(r => r.event === 'DENIED').length;
      const before = action === 'replace' && denied(item);
      try {
        if (action === 'request') desk.request(id);
        if (action === 'replace') desk.replace(id,input.deliveryCase,input.envelope);
      } catch { fail(400); }
      const result = desk.get(id);
      check(result?.id === id && visible(result),404);
      if (action === 'replace') check(result.state === 'CLOSED' && denied(result) === before,409);
      send(200,result);
    } catch (e) {
      const status = [400,401,403,404,409,413,415].includes(e.status) ? e.status : 500;
      if (!res.headersSent) send(status,{error:'Request rejected'});
      else res.destroy();
    }
  });
  server.on('upgrade',(_,socket) => socket.destroy());
  server.on('connect',(_,socket) => socket.destroy());
  server.setTimeout(15000,socket => socket.destroy());
  return server;
}

export async function simulation() {
  const {seed,demo} = JSON.parse(readFileSync(new URL('./desk-demo.json',import.meta.url),'utf8'));
  const id = Object.keys(demo)[0], desk = openDesk(':memory:',seed);
  const tenant = desk.get(id).mapping.tenant;
  const config = {issuer:'https://example.invalid',clientId:'client_test',audience:'desk',
    clientSecret:'synthetic',apiKey:'synthetic',tenants:{[tenant]:'org_A',[tenant+'-other']:'org_B'},
    memberships:{user_A:{org_A:'om_A',org_B:'om_B'}}};
  const permissions = ['cfa:read','cfa:request','cfa:replace'];
  const mock = {active:true,status:'active',permissions,roles:[{slug:'operator'}],calls:[]};
  const base = {iss:config.issuer,aud:'desk',client_id:'client_test',sub:'user_A',
    org_id:'org_A',exp:Math.floor(Date.now()/1000)+3600};
  const tokens = new Map();
  const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  function token(overrides={}) {
    const c = {...base,scope:permissions.join(' '),...overrides};
    const jwt = [encode({alg:'RS256'}),encode(c),encode('synthetic')].join('.');
    const {scope,...identity} = c;
    tokens.set(jwt,identity);
    return jwt;
  }
  async function fetcher(url,o) {
    mock.calls.push(url);
    if (o.redirect !== 'error' || !o.signal) throw Error();
    if (url === config.issuer+'/oauth2/introspection') {
      const b = o.body, identity = tokens.get(b.get('token'));
      if (o.method !== 'POST' || !(b instanceof URLSearchParams) || !identity ||
        b.get('client_secret') !== config.clientSecret || b.get('client_id') !== config.clientId ||
        b.get('token_type_hint') !== 'access_token') throw Error();
      return Response.json({...identity,active:mock.active,token_type:'access_token',...mock.introspection});
    }
    if (o.headers.Authorization !== 'Bearer synthetic') throw Error();
    if (url === api+'/user_management/organization_memberships/om_B')
      return Response.json({object:'organization_membership',id:'om_B',user_id:'user_A',
        organization_id:'org_B',status:'active',roles:[{slug:'operator'}]});
    if (url === api+'/authorization/organizations/org_B/roles/operator')
      return Response.json({object:'role',slug:'operator',resource_type_slug:'organization',permissions});
    if (url === api+'/user_management/organization_memberships/om_A')
      return Response.json({object:'organization_membership',id:'om_A',user_id:'user_A',
        organization_id:'org_A',status:mock.status,roles:mock.roles,role:{slug:'operator'}});
    if (url === api+'/authorization/organizations/org_A/roles/operator') {
      if (mock.roleUnavailable) return new Response(null,{status:503});
      return Response.json({object:'role',slug:'operator',resource_type_slug:'organization',permissions:mock.permissions});
    }
    throw Error();
  }
  const server = createDeskServer(desk,config,fetcher);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const bearer = token();
  const call = (suffix='',body,jwt=bearer,headers={},caseId=id) => fetch(
    `http://127.0.0.1:${server.address().port}/cases/${caseId}${suffix}`,
    {method:suffix ? 'POST':'GET',headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json',...headers},
      body:body === undefined ? undefined : JSON.stringify(body)});
  return {mock,token,call,desk,id,replacement:demo[id],close:async () => {
    await new Promise(resolve => server.close(resolve)); desk.close();
  }};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === '--demo') {
      const s = await simulation();
      try {
        const run = async (path,expected,state) => {
          const r = await s.call(path,path === '/replace' ? s.replacement : undefined);
          const actual = s.desk.get(s.id).state;
          console.log(path || '/read',r.status,actual);
          check(r.status === expected && (!state || actual === state));
        };
        await run('',200);
        await run('/request',200,'REQUESTED');
        const granted = s.mock.permissions;
        s.mock.permissions = granted.filter(p => p !== 'cfa:replace');
        await run('/replace',403,'REQUESTED');
        s.mock.permissions = granted;
        await run('/replace',200,'CLOSED');
      } finally { await s.close(); }
    } else {
      check(args.length === 5 && args[0] === '--serve' && args[1] === '--db' &&
        args[3] === '--config' && string(args[2]) && args[2] !== ':memory:');
      const config = JSON.parse(readFileSync(args[4],'utf8'));
      check(object(config));
      const desk = openDesk(args[2]);
      let server;
      try {
        server = createDeskServer(desk,{...config,clientSecret:process.env.WORKOS_CLIENT_SECRET,
          apiKey:process.env.WORKOS_API_KEY});
      } catch (e) { desk.close(); throw e; }
      server.on('error',() => { console.error('Server unavailable'); desk.close(); process.exitCode=1; });
      server.on('close',() => desk.close());
      server.listen(8787,'127.0.0.1',() => console.log('Listening on http://127.0.0.1:8787'));
    }
  } catch { console.error('Desk operation failed'); process.exitCode=1; }
}
