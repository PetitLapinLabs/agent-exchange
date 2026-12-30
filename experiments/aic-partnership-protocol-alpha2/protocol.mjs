import { createHash, createPublicKey, verify } from 'node:crypto'
import check from 'node:assert/strict'

// Wire values are arrays and primitives only.
export const wire = JSON.stringify
export const hash = value => createHash('sha256').update(wire(value)).digest('hex')
export const message = (role, body) => Buffer.from(wire(['AIC-alpha2', role, body]))
const terms = ['catalog-audit',500,2500,'floor-ai','claim-or-zero', 'person-1','partner-1','review-1','judge-1']
export const genesis = anchor => hash(['AIC-alpha2',anchor,terms])
export const agreement = hash(terms)
const roles = ['human','ai','reviewer','judge']

function parse(text) {
  check(typeof text === 'string')
  const value = JSON.parse(text)
  check(Array.isArray(value) && wire(value) === text)
  return value
}
function hex(x,n) {
  check(typeof x === 'string' && x.length === n && /^[0-9a-f]+$/.test(x))
}
function key(x) {
  hex(x,88)
  check(x.startsWith('302a300506032b6570032100'))
  return createPublicKey({key:Buffer.from(x,'hex'),format:'der',type:'spki'})
}
function label(x) {
  check(typeof x === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(x))
}

// The caller supplies the original trust roots and expected tip independently.
export function replay(journal, pin) {
  const trust = parse(pin)
  check.equal(trust.length,2)
  const [anchor,tip] = trust
  hex(tip,64)
  check(Array.isArray(anchor) && anchor.length === 5)
  const used = new Set(anchor.slice(0,4))
  check.equal(used.size,4)
  const keys = Object.fromEntries(roles.map((r,i)=>[r,key(anchor[i])]))
  let model = anchor[4], version = 1
  label(model)
  const events = parse(journal)
  check(events.length > 0)
  const jobs = new Map(), artifacts = new Set()
  let head = genesis(anchor)
  let human = 0, ai = 0, pool = 500, reserved = 0, revoked = false

  for (const [index,event] of events.entries()) {
    check(Array.isArray(event) && event.length === 2)
    const [body,sigs] = event
    check(Array.isArray(body) && body.length === 5 && Array.isArray(sigs))
    const [prev,v,t,op,args] = body
    check(prev === head && v === version && t === agreement && Array.isArray(args))
    check((index === 0) === (op === 'agree'))
    const next = hash(event)
    function requireEvent(count,...signers) {
      check(args.length === count && sigs.length === signers.length)
      signers.forEach((role,i)=>{
        hex(sigs[i],128)
        check(verify(null,message(role,body),keys[role],Buffer.from(sigs[i],'hex')))
      })
    }
    const [id,x,y,z,result] = args
    const job = jobs.get(id)
    function claim(status) {
      check(job?.status === status && job.work === x && job.evidence === y)
    }
    function finish(pay) {
      reserved -= job.units
      job.status = pay ? 'paid' : 'rejected'
      if (pay) {
        const share = Math.floor(job.units / 4)
        ai += share
        human += job.units - share
        pool -= job.units
      }
    }
    switch (op) {
      case 'agree':
        requireEvent(0,'human','ai')
        break
      case 'rotate':
        check(!revoked && id === 'partner-1' && x === version+1 && !used.has(y))
        label(z)
        check(z !== model)
        keys.incoming = key(y)
        requireEvent(4,'human','ai','incoming')
        used.add(y)
        keys.ai = keys.incoming
        model = z
        version = x
        break
      case 'work':
        requireEvent(2,'ai')
        label(id)
        check(!revoked && !job && Number.isSafeInteger(x) && x > 0 && x <= pool-reserved)
        reserved += x
        jobs.set(id,{id,units:x,version,model,work:next,status:'open'})
        break
      case 'accept':
        requireEvent(3,'reviewer')
        hex(y,64)
        check(job?.status === 'open' && job.work === x && !artifacts.has(y))
        artifacts.add(y)
        Object.assign(job,{artifact:y,evidence:next,status:'pending'})
        break
      case 'settle':
        requireEvent(3,'ai')
        claim('pending')
        finish(true)
        break
      case 'dispute':
        check(z === 'ai' || z === 'human')
        requireEvent(4,z)
        claim('pending')
        Object.assign(job,{status:'frozen',dispute:next})
        break
      case 'resolve':
        requireEvent(5,'judge')
        claim('frozen')
        check(z === job.dispute && (result === 'uphold' || result === 'reject'))
        finish(result === 'uphold')
        break
      case 'revoke':
        requireEvent(0,'human')
        check(!revoked)
        revoked = true
        break
      default: check.fail('unknown operation')
    }
    check(pool >= reserved && reserved >= 0 && human+ai+pool === 500)
    head = next
  }
  check.equal(head,tip)
  return {head,version,model,human,ai,pool,reserved,revoked,jobs:[...jobs.values()]}
}
