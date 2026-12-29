import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { replay } from './protocol.mjs'

const {anchor,receipts,state} = JSON.parse(readFileSync(process.argv[2],'utf8'))
const actual = replay(anchor, receipts, state.head)
assert.deepEqual(actual,state)
const {pool,human,ai,spent,revoked,head} = actual
console.log({pool,human,ai,spent,revoked,head})
