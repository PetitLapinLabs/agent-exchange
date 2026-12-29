import { generateKeyPairSync, sign } from 'node:crypto'
import { canonical, hash, journal, message } from './protocol.mjs'

export function example() {
  const anchor = {}, keys = {}
  for (const role of ['human','ai','reviewer']) {
    const {publicKey, privateKey} = generateKeyPairSync('ed25519')
    keys[role] = privateKey
    anchor[role] = {id:'mock-' + role, key:publicKey.export({type:'spki',format:'der'}).toString('hex')}
  }
  const terms = {parties:anchor, epoch:1, version:1, purpose:'catalog-quality-research',
    classes:['benchmark','sampling'], workCap:500, perUse:20, lifetime:30,
    humanBps:7500, aiBps:2500, remainder:'human', expires:100}
  let tick = 1
  const book = journal(anchor, () => tick)
  function wire(kind, data, roles) {
    const s = book.read()
    const body = {kind, prev:s.head, at:tick,
      data:kind === 'agree' ? data : {agreement:hash(s.terms), ...data}}
    const signatures = {}
    for (const role of roles ?? ({agree:['human','ai'], accept:['reviewer'], revoke:['human']}[kind] ?? ['ai']))
      signatures[role] = sign(null,message(role,body),keys[role]).toString('hex')
    return canonical({body,signatures})
  }
  const send = (...args) => book.submit(wire(...args))
  const job = {id:'batch-one', purpose:terms.purpose, task:'audit-catalog', units:103}
  const use = {...job,id:'trial-one',task:'benchmark',units:10}
  const artifact = hash({batch:'batch-one', missingDescriptions:['sku-b']})
  const accept = () => send('accept',{work:book.read().pending.work,artifact})
  const allocate = () => send('allocate',{evidence:book.read().pending.evidence})
  return {anchor,terms,book,wire,send,job,use,artifact,accept,allocate,time:n => {tick=n}}
}

if (import.meta.main) {
  const {anchor,book,terms,send,job,accept,allocate,use} = example()
  send('agree',terms)
  send('work',job)
  accept()
  allocate()
  send('use',use)
  send('revoke',{})
  console.log(JSON.stringify({anchor, receipts:book.receipts(), state:book.read()},null,2))
}
