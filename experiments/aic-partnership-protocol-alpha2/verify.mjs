import {readFileSync} from 'node:fs'
import {replay} from './protocol.mjs'

try {
  if (process.argv.length !== 4) throw Error()
  const {jobs,...summary} = replay(...process.argv.slice(2).map(p=>readFileSync(p,'utf8')))
  console.log(JSON.stringify({...summary,status:jobs.map(j=>j.status)}))
} catch {
  console.error('Invalid journal or pin. Expected journal then independent pin.')
  process.exitCode = 1
}
