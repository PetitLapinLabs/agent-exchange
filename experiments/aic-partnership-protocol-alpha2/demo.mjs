import { generateKeyPairSync, sign } from 'node:crypto'
import { genesis, agreement, hash, message, replay, wire } from './protocol.mjs'

export function fixture() {
  const pairs = Object.fromEntries(['human','ai','reviewer','judge','incoming','third']
    .map(r=>[r,generateKeyPairSync('ed25519')]))
  const pub = r => pairs[r].publicKey.export({format:'der',type:'spki'}).toString('hex')
  const anchor = [...['human','ai','reviewer','judge'].map(pub),'model-a']
  const events = []
  let state = {version:1,head:genesis(anchor)}
  function make(op,args,roles,owners=roles) {
    const body = [state.head,state.version,agreement,op,args]
    return [body,roles.map((role,i)=>sign(null,message(role,body),pairs[owners[i]].privateKey).toString('hex'))]
  }
  const pin = list => wire([anchor,hash(list.at(-1))])
  function append(event) {
    const list = [...events,event]
    state = replay(wire(list),pin(list))
    events.push(event)
    return hash(event)
  }
  const add = (...args)=>append(make(...args))
  add('agree',[],['human','ai'])
  return {add,make,append,pub,events,anchor,read:()=>state,pin:()=>pin(events)}
}

export function scenario(principal='human') {
  const f = fixture()
  const {add,pub} = f
  const work = (id,n)=>add('work',[id,n],['ai'])
  const a = work('one',103), b = work('two',80)
  const accept = (id,w)=>[id,w,add('accept',[id,w,hash(['findings',id])],['reviewer'])]
  const one = accept('one',a), two = accept('two',b)
  add('rotate',['partner-1',2,pub('incoming'),'model-b'],['human','ai','incoming'])
  const dispute = add('dispute',[...one,principal],[principal],[principal==='ai'?'incoming':'human'])
  add('revoke',[],['human'])
  add('settle',two,['ai'],['incoming'])
  return {...f,one,two,decision:[...one,dispute]}
}

if (import.meta.main) {
  const f = scenario()
  f.add('resolve',[...f.decision,'uphold'],['judge'])
  process.stdout.write(wire(f.events))
  process.stderr.write(f.pin())
}
