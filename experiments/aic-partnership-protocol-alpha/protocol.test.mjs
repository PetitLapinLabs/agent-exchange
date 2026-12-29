import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from './demo.mjs'
import { canonical, hash, journal, replay } from './protocol.mjs'
const {throws, equal, deepEqual} = assert

function setup(stage = 1) {
  const x = example()
  if (stage >= 1) x.send('agree',x.terms)
  if (stage >= 2) x.send('work',x.job)
  if (stage >= 3) x.accept()
  if (stage >= 4) x.allocate()
  return x
}
for (const [name,change] of Object.entries({
  extra:{fallback:true}, string:{version:'1'}, fractional:{perUse:0.5},
  unsafe:{expires:2**53}, boolean:{epoch:true}, split:{humanBps:7499},
  duplicate:{classes:['sampling','sampling']}, order:{classes:['sampling','benchmark']},
  wildcard:{classes:['all']}, whitespace:{purpose:'catalog-quality-research '},
  rounding:{remainder:'ai'}, initialVersion:{version:2}, expired:{expires:1}
})) test('reject terms ' + name, () => {
  const {send,terms} = example()
  throws(() => send('agree',{...terms,...change}))
})
test('duplicate JSON fields and alternate numeric spelling', () => {
  const {book,wire,terms} = example()
  const w = wire('agree',terms)
  for (const a of ['"at":1,"at":1','"at":1.0']) throws(() => book.submit(w.replace('"at":1',a)),/noncanonical/)
})
test('exact signed bytes', () => {
  const {book,wire,terms} = example()
  throws(() => book.submit(wire('agree',terms).replace('"perUse":20','"perUse":19')),/signature/)
})
test('swapped signatures', () => {
  const {book,wire,terms} = example()
  const e = JSON.parse(wire('agree',terms))
  const {ai,human} = e.signatures
  e.signatures = {ai:human,human:ai}
  throws(() => book.submit(canonical(e)),/signature/)
})
test('distinct reviewer key', () => {
  const {anchor} = example()
  anchor.reviewer.key = anchor.ai.key
  throws(() => journal(anchor,()=>1))
})
test('forged acceptance with AI key', () => {
  const {book,wire,artifact} = setup(2)
  const e = JSON.parse(wire('accept',{work:book.read().pending.work,artifact},['ai']))
  e.signatures = {reviewer:e.signatures.ai}
  throws(() => book.submit(canonical(e)),/signature/)
})
test('evidence must bind exact authorized job', () => {
  const {send,artifact} = setup(2)
  throws(() => send('accept',{work:hash('other'),artifact}))
})
test('no claim before acceptance', () => {
  const {send,book} = setup(2)
  throws(() => send('allocate',{evidence:book.read().pending.work}))
  equal(book.read().pool,10000)
})
test('accepted work alone earns no posted credit', () => {
  const {book,allocate} = setup(3)
  equal(book.read().ai,0)
  allocate()
  const {pool,human,ai,spent} = book.read()
  deepEqual([pool,human,ai,spent],[9897,78,25,0])
  equal(pool+human+ai+spent,10000)
})
test('fresh claim cannot double allocate', () => {
  const {send,book,allocate} = setup(3)
  const evidence = book.read().pending.evidence
  allocate()
  throws(() => send('allocate',{evidence}))
})
test('artifact reuse across jobs', () => {
  const {send,job,accept} = setup(4)
  send('work',{...job,id:'another'})
  throws(accept,/duplicate artifact/)
})
test('business research without another human signature', () => {
  const {send,use,book} = setup(4)
  send('use',use)
  equal(book.read().ai,15)
  equal(book.read().spent,10)
  throws(() => send('use',use),/duplicate id/)
})
for (const [name,patch] of Object.entries({
  overCap:{units:21}, negative:{units:-1}, zero:{units:0}, unrelated:{purpose:'marketing'},
  expansion:{task:'self-renew'}, transfer:{destination:'other'}, stale:{agreement:hash('old')}
})) test('atomic rejection ' + name, () => {
  const {send,use,book} = setup(4)
  const before = book.read()
  throws(() => send('use',{...use,...patch}))
  deepEqual(book.read(),before)
})
test('cannot spend unearned units', () => {
  const {send,use} = setup()
  throws(() => send('use',use))
})
test('expiry boundary', () => {
  const {time,send,use,job} = setup(4)
  time(100)
  throws(() => send('use',use),/inactive/)
  throws(() => send('work',{...job,id:'next'}),/inactive/)
})
test('signed before expiry but delivered late', () => {
  const {time,book,wire,job} = setup()
  const w = wire('work',job)
  time(101)
  throws(() => book.submit(w),/clock/)
})
test('revocation preserves prior obligations and is terminal', () => {
  const {send,terms,accept,allocate,use,book,job} = setup(2)
  send('revoke',{})
  accept()
  allocate()
  equal(book.read().ai,25)
  throws(() => send('use',use),/inactive/)
  throws(() => send('work',{...job,id:'next'}),/inactive/)
  throws(() => send('agree',{...terms,version:2}),/inactive/)
})
test('no amendment during pending job', () => {
  const {send,terms} = setup(2)
  throws(() => send('agree',{...terms,version:2}),/outstanding/)
})
for (const [name,patch] of Object.entries({
  epoch:{epoch:2}, skip:{version:3}, repeat:{version:1}, renew:{expires:101},
  cap:{workCap:501}, budget:{lifetime:31}, substitution:{parties:example().anchor}
})) test('reject amendment ' + name, () => {
  const {send,terms} = setup()
  throws(() => send('agree',{...terms,version:2,...patch}))
})
test('both partners required', () => {
  const {send,terms} = setup()
  for (const r of ['human','ai']) throws(() => send('agree',{...terms,version:2},[r]))
})
test('amend prospectively without resetting spend or restoring scope', () => {
  const {send,terms,use,book,job} = setup(4)
  send('use',{...use,units:20})
  const next = {...terms,version:2,classes:['benchmark'],aiBps:5000,humanBps:5000}
  send('agree',next)
  equal(book.read().ai,5)
  throws(() => send('agree',{...terms,version:3}),/scope/)
  throws(() => send('use',{...use,id:'two',task:'sampling',units:1}),/scope/)
  throws(() => send('work',{...job,id:'new',agreement:hash(terms)}),/agreement/)
  send('work',{...job,id:'new'})
  send('accept',{work:book.read().pending.work,artifact:hash('second')})
  send('allocate',{evidence:book.read().pending.evidence})
  equal(book.read().ai,56)
  throws(() => send('use',{...use,id:'two',units:11}))
  send('use',{...use,id:'two'})
  equal(book.read().spent,30)
})
test('lost response, freeze and reconcile against trusted head', () => {
  const {book,anchor,wire,use} = setup(4)
  const w = wire('use',use)
  const head = book.submit(w)
  book.freeze()
  throws(() => book.submit(w),/reconcile/)
  throws(() => book.reconcile(hash('wrong')))
  throws(() => book.submit(w),/reconcile/)
  book.reconcile(head)
  const restored = journal(anchor,()=>1,book.receipts(),head)
  equal(restored.submit(w),'already recorded')
  equal(restored.read().spent,10)
})
test('immutable log, detached state, truncation and replay', () => {
  const {book,anchor} = setup(4)
  const log = book.receipts(), head = book.read().head
  throws(() => log.pop())
  book.read().ai = 999
  equal(book.read().ai,25)
  throws(() => replay(anchor,log.slice(0,-1),head),/reconcile/)
  throws(() => replay(anchor,[...log,log.at(-1)],head),/stale/)
  throws(() => replay(anchor,log.toReversed(),head))
})
test('balance binds even below both spending caps', () => {
  const {send,use,book} = setup(4)
  send('use',{...use,units:20})
  throws(() => send('use',{...use,id:'last',units:6}))
  equal(book.read().ai,5)
})
test('exhausted fixed pool cannot fund another job', () => {
  const {send,terms,job,accept,allocate,book} = example()
  send('agree',{...terms,workCap:10000})
  send('work',{...job,units:10000})
  accept()
  allocate()
  equal(book.read().pool,0)
  throws(() => send('work',{...job,id:'extra',units:1}))
})
test('work cap limits admission before acceptance', () => {
  const {send,job} = setup()
  throws(() => send('work',{...job,units:501}))
})
