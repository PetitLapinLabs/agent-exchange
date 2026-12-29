import { createHash, createPublicKey, verify } from 'node:crypto'
import assert from 'node:assert/strict'

export const canonical = value => {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object')
    return '{' + Object.keys(value).sort().map(k =>
      JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
  return JSON.stringify(value)
}
export const hash = x => createHash('sha256').update(canonical(x)).digest('hex')
export const message = (role, body) => Buffer.from(canonical(['AIC-alpha1', role, body]))
export const ROOT = '0'.repeat(64)
export const POOL = 10000

function fields(x, names) {
  assert(x && typeof x === 'object' && !Array.isArray(x))
  assert.deepEqual(Object.keys(x).sort(), names.split(' ').sort(), 'schema')
}
function integer(n, max = Number.MAX_SAFE_INTEGER, min = 1) {
  assert(Number.isSafeInteger(n) && n >= min && n <= max, 'integer range')
}
function id(s) {
  assert(typeof s === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(s), 'identifier')
}
const roles = ['human', 'ai', 'reviewer']
function publicKey(hex) {
  assert(typeof hex === 'string' && /^302a300506032b6570032100[0-9a-f]{64}$/.test(hex))
  return createPublicKey({key: Buffer.from(hex, 'hex'), type:'spki', format:'der'})
}
function identities(anchor) {
  fields(anchor, 'human ai reviewer')
  for (const role of roles) {
    fields(anchor[role], 'id key')
    id(anchor[role].id)
    publicKey(anchor[role].key)
  }
  for (const k of ['id','key']) assert.equal(new Set(roles.map(r => anchor[r][k])).size, 3)
}

function terms(t, anchor, prior, spent, at) {
  fields(t, 'parties epoch version purpose classes workCap perUse lifetime humanBps aiBps remainder expires')
  assert.deepEqual(t.parties, anchor)
  integer(t.epoch)
  integer(t.version)
  assert.equal(t.version, (prior?.version ?? 0) + 1)
  assert.equal(t.purpose, 'catalog-quality-research')
  assert(Array.isArray(t.classes) && t.classes.length)
  assert.deepEqual(t.classes, [...new Set(t.classes)].sort())
  for (const c of t.classes) assert(['benchmark','sampling'].includes(c))
  integer(t.workCap, POOL)
  integer(t.lifetime, POOL)
  integer(t.perUse, t.lifetime)
  assert(t.lifetime >= spent)
  integer(t.humanBps, 10000, 0)
  integer(t.aiBps, 10000, 0)
  assert.equal(t.humanBps + t.aiBps, 10000)
  assert.equal(t.remainder, 'human')
  integer(t.expires)
  assert(t.expires > at, 'expired terms')
  if (prior) {
    assert.equal(t.epoch, prior.epoch)
    assert(t.classes.every(c => prior.classes.includes(c)), 'scope')
    for (const k of ['workCap','perUse','lifetime','expires']) assert(t[k] <= prior[k], 'expansion')
  }
}

function authenticate(anchor, body, signatures, signers) {
  fields(signatures, signers.join(' '))
  for (const r of signers) {
    const s = signatures[r]
    assert(typeof s === 'string' && /^[0-9a-f]{128}$/.test(s) &&
      verify(null, message(r, body), publicKey(anchor[r].key), Buffer.from(s,'hex')), 'signature')
  }
}

// Only called on a disposable replay state. Nothing commits on failure.
function apply(s, anchor, wire) {
  assert.equal(typeof wire, 'string')
  const event = JSON.parse(wire)
  assert.equal(canonical(event), wire, 'noncanonical')
  fields(event, 'body signatures')
  const {body:b, signatures} = event
  fields(b, 'at prev kind data')
  integer(b.at)
  assert(b.at >= s.time && b.prev === s.head, 'stale')
  const d = b.data, t = s.terms
  const auth = (...rs) => authenticate(anchor, b, signatures, rs)
  const live = () => assert(!s.revoked && b.at < t.expires, 'inactive')
  if (b.kind === 'agree') {
    auth('human','ai')
    if (t) live()
    assert(!s.pending, 'outstanding work')
    terms(d, anchor, t, s.spent, b.at)
    s.terms = d
  } else {
    assert(t)
    assert.equal(d.agreement, hash(t), 'agreement')
    switch (b.kind) {
      case 'revoke':
        fields(d, 'agreement')
        auth('human')
        s.revoked = true
        break
      case 'work':
      case 'use': {
        live()
        fields(d, 'agreement id purpose task units')
        auth('ai')
        id(d.id)
        assert(!s.ids.includes(d.id), 'duplicate id')
        assert.equal(d.purpose, t.purpose)
        s.ids.push(d.id)
        if (b.kind === 'work') {
          assert.equal(d.task, 'audit-catalog')
          assert(!s.pending)
          integer(d.units, Math.min(t.workCap, s.pool))
          s.pending = {work:hash(event), units:d.units}
        } else {
          assert(t.classes.includes(d.task), 'scope')
          integer(d.units, Math.min(t.perUse, t.lifetime - s.spent, s.ai))
          s.ai -= d.units
          s.spent += d.units
        }
        break
      }
      case 'accept':
        fields(d, 'agreement work artifact')
        auth('reviewer')
        assert(s.pending && !s.pending.evidence && d.work === s.pending.work)
        assert(typeof d.artifact === 'string' && /^[a-f0-9]{64}$/.test(d.artifact))
        assert(!s.artifacts.includes(d.artifact), 'duplicate artifact')
        s.artifacts.push(d.artifact)
        s.pending.evidence = hash(event)
        break
      case 'allocate': {
        fields(d, 'agreement evidence')
        auth('ai')
        assert(s.pending?.evidence && d.evidence === s.pending.evidence)
        const n = s.pending.units
        const share = Math.floor(n * t.aiBps / 10000)
        s.pool -= n
        s.ai += share
        s.human += n - share
        s.pending = null
        break
      }
      default: throw Error('unknown operation')
    }
  }
  assert.equal(s.pool + s.ai + s.human + s.spent, POOL)
  s.time = b.at
  s.head = hash(event)
}

export function replay(anchor, receipts, expectedHead) {
  identities(anchor)
  const s = {head:ROOT,time:0,terms:null,pending:null,revoked:false,
    pool:POOL,human:0,ai:0,spent:0,ids:[],artifacts:[]}
  for (const wire of receipts) apply(s, anchor, wire)
  assert.equal(s.head, expectedHead, 'reconcile head')
  return s
}

export function journal(anchor, clock, receipts = [], expectedHead = ROOT) {
  const keys = structuredClone(anchor)
  let log = Object.freeze([...receipts])
  let state = replay(keys, log, expectedHead)
  let frozen = false
  return Object.freeze({
    read: () => structuredClone(state),
    receipts: () => log,
    freeze() { frozen = true },
    reconcile(head) {
      frozen = true
      state = replay(keys, log, head)
      frozen = false
    },
    submit(wire) {
      assert(!frozen, 'reconcile first')
      if (log.includes(wire)) return 'already recorded'
      const now = clock()
      assert(!frozen)
      const next = replay(keys, log, state.head)
      apply(next, keys, wire)
      assert.equal(next.time, now, 'clock')
      log = Object.freeze([...log, wire])
      state = next
      return state.head
    }
  })
}
