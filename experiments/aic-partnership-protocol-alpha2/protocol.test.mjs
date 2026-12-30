import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fixture,scenario} from './demo.mjs'
import {hash,replay,wire} from './protocol.mjs'

const trio = ['human','ai','incoming']
for (const [party,outcome,balances] of [
  ['human','uphold',[138,45,317]],['ai','reject',[60,20,420]]
]) test(party+' dispute / '+outcome,()=>{
  const f = scenario(party)
  const {add,read,one,decision} = f
  assert.deepEqual(read().jobs.map(j=>j.status),['frozen','paid'])
  assert.equal(read().reserved,103)
  assert.equal(read().jobs[0].model,'model-a')
  assert.equal(read().model,'model-b')
  assert.throws(()=>add('settle',one,['ai'],['incoming']))
  assert.throws(()=>add('work',['new',1],['ai'],['incoming']))
  assert.throws(()=>add('dispute',[...one,'human'],['human']))
  const resolve = (args,owner='judge')=>add('resolve',args,['judge'],[owner])
  const valid = [...decision,outcome]
  for (const role of ['reviewer','human','ai','incoming']) assert.throws(()=>resolve(valid,role))
  for (const bad of [[...decision,'partial'],[...one,hash('other'),outcome],
    [...f.two,decision[3],outcome],[...valid,10]]) assert.throws(()=>resolve(bad))
  resolve(valid)
  const {human,ai,pool,reserved} = read()
  assert.deepEqual([human,ai,pool,reserved],[...balances,0])
  assert.throws(()=>resolve([...decision,outcome==='reject'?'uphold':'reject']))
  assert.throws(()=>add('settle',one,['ai'],['incoming']))
})

test('rotation binds all approvals and retires every predecessor',()=>{
  const {pub,add,make,append,read} = fixture()
  const args = ['partner-1',2,pub('incoming'),'model-b']
  for (const r of trio) assert.throws(()=>add('rotate',args,trio.filter(x=>x!==r)))
  for (const r of ['judge','human','ai','reviewer'])
    assert.throws(()=>add('rotate',[args[0],2,pub(r),args[3]],trio,['human','ai',r]))
  for (const [i,value] of [[0,'other'],[1,3],[3,'model-a']])
    assert.throws(()=>add('rotate',args.with(i,value),trio))
  const e = make('rotate',[...args],trio)
  e[0][4][3] = 'model-c'
  assert.throws(()=>append(e))
  assert.throws(()=>add('rotate',args,trio,['human','ai','third']))
  const stale = make('work',['later',1],['ai'])
  add('rotate',args,trio)
  assert.throws(()=>append(stale))
  assert.throws(()=>add('work',['later',1],['ai']))
  add('work',['later',1],['ai'],['incoming'])
  add('rotate',[args[0],3,pub('third'),'model-c'],trio,['human','incoming','third'])
  for (const old of ['ai','incoming'])
    assert.throws(()=>add('rotate',[args[0],4,pub(old),'model-d'],trio,['human','third',old]))
  assert.equal(read().version,3)
})

test('strict reservations, unique evidence and exact references',()=>{
  const {add} = fixture()
  const work = (...args)=>add('work',args,['ai'])
  const a = work('a',490)
  for (const n of [11,0,-1,1.5,'1',true,null,{},[1],2**54]) assert.throws(()=>work('b',n))
  assert.throws(()=>work('a',1))
  assert.throws(()=>work('b',1,'extra'))
  const b = work('b',10)
  const artifact = hash('a')
  const accept = (...args)=>add('accept',args,['reviewer'])
  assert.throws(()=>accept('a',b,artifact))
  assert.throws(()=>accept('a',a,'bad'))
  const proof = accept('a',a,artifact)
  assert.throws(()=>accept('b',b,artifact))
  assert.throws(()=>accept('a',a,hash('replacement')))
  const other = accept('b',b,hash('b'))
  assert.throws(()=>add('dispute',['a',a,other,'human'],['human']))
  assert.throws(()=>add('dispute',['a',a,proof,'ai'],['ai'],['human']))
  assert.throws(()=>add('settle',['b',b,proof],['ai']))
  add('settle',['a',a,proof],['ai'])
  assert.throws(()=>work('c',1))
})

test('canonical input, rollback, substitution and re-pinned corruption',()=>{
  const f = scenario(), list = f.events, pin = f.pin(), journal = wire(list)
  for (const bad of [journal+' ',journal.replace('103','103.0'), '{}','[null]',
    wire(list.slice(0,-1)),wire([...list,list.at(-1)])]) assert.throws(()=>replay(bad,pin))
  for (const bad of [undefined,pin+' ',fixture().pin(),wire([fixture().anchor,f.read().head])])
    assert.throws(()=>replay(journal,bad))
  list.at(-1)[1][0] = '0'.repeat(128)
  assert.throws(()=>replay(wire(list),f.pin()))
})

test('published synthetic example',()=>{
  const read = name=>readFileSync(new URL(name,import.meta.url),'utf8')
  assert.equal(replay(read('example.json'),read('pin.json')).ai,45)
})
