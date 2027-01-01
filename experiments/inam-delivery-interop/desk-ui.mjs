const el = id => document.getElementById(id);
const put = (id, value) => { el(id).textContent = value; };
const format = value => JSON.stringify(value, null, 2);
let cases = [], demoIds = [], token, selected, busy = false;

async function api(path, data) {
  const response = await fetch(`/api/${path}`, data === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cfa-token': token },
    body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? 'Request failed');
  return result;
}

function rows(id, entries) {
  el(id).replaceChildren(...(entries.length ? entries : ['None']).map(value => {
    const li = document.createElement('li');
    li.textContent = value;
    return li;
  }));
}

function draw() {
  put('count', cases.length);
  el('refresh').disabled = busy;
  el('cases').replaceChildren(...cases.map(item => {
    const button = document.createElement('button');
    button.textContent = item.mapping.provider;
    const note = document.createElement('small');
    note.textContent = `${item.id} · ${item.state}`;
    button.append(note);
    button.disabled = busy;
    button.setAttribute('aria-pressed', String(item.id === selected));
    button.onclick = () => {
      if (selected !== item.id) el('payload').value = '';
      selected = item.id;
      draw();
      el('cases').querySelector('[aria-pressed=true]').focus();
      put('status', `Selected ${selected}`);
    };
    return button;
  }));
  const item = cases.find(c => c.id === selected);
  el('detail').hidden = !item;
  if (!item) return;
  const { mapping: m, state, evaluation, record, resolution } = item;
  put('title', `${m.provider} / ${item.id}`);
  put('state', state);
  el('state').dataset.state = state;
  put('identity', `${m.account} · ${m.txn} · ${m.receiptId}`);
  put('spend', new Intl.NumberFormat('en-US', {
    style: 'currency', currency: m.currency
  }).format(m.amountMinor / 100) + ' · ' + evaluation.transaction.verdict);
  put('receipt', evaluation.delivery.verdict);
  put('criterion', evaluation.buyer.verdict);
  let currency = 'Unknown';
  try {
    const body = (resolution ?? record).deliveryCase.observed.response.body;
    currency = JSON.parse(body)?.currency ?? 'Unknown';
  } catch {}
  put('report', 'Requested USD report · Received ' + currency);
  put('evidence', format({ evaluation, mapping: m, record, resolution }));
  rows('history', item.history.map(h =>
    `#${h.seq} · ${h.event} · ${h.reason ?? ''} · ${h.at}`));
  rows('queue', item.queue.map(q => `${q.correctionId} · ${q.id}`));
  el('request').disabled = busy || state !== 'OPEN';
  el('demo').hidden = !demoIds.includes(item.id) || state !== 'REQUESTED';
  el('demo').disabled = busy;
  el('custom').hidden = state !== 'REQUESTED';
  el('submit').disabled = el('payload').disabled = busy;
}

async function run(action) {
  if (busy) return;
  busy = true;
  draw();
  try { await action(); }
  catch (err) { put('status', err.message); }
  finally { busy = false; draw(); }
}

function refresh() {
  return run(async () => {
    ({ cases, demoIds, token } = await api('state'));
    if (!cases.some(c => c.id === selected)) {
      selected = cases[0]?.id;
      el('payload').value = '';
    }
    put('status', cases.length ? `${cases.length} cases loaded` : 'No cases in this desk.');
  });
}

function submit(path) {
  return run(async () => {
    const data = { id: selected };
    if (path === 'replace') {
      const value = JSON.parse(el('payload').value);
      data.deliveryCase = value.deliveryCase;
      data.envelope = value.envelope;
    }
    const updated = await api(path, data);
    cases = cases.map(c => c.id === updated.id ? updated : c);
    if (updated.state === 'CLOSED') el('payload').value = '';
    put('status', `${updated.id} · ${updated.state}`);
  });
}

el('refresh').onclick = refresh;
el('request').onclick = () => submit('request');
el('demo').onclick = () => submit('demo-correction');
el('custom').onsubmit = event => { event.preventDefault(); submit('replace'); };
refresh();
