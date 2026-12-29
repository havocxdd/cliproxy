import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const count = Number(process.argv[2] || 7)
if (!Number.isInteger(count) || count < 1 || count > 1000) throw Error('Choose 1 to 1000 clients')
const tokens = Array.from({length:count}, () => randomBytes(32).toString('hex'))
const template = readFileSync(new URL('.env.example',import.meta.url),'utf8')
writeFileSync('.env',template.replace('CLIENT_TOKENS=', 'CLIENT_TOKENS=' + tokens.join(',')),
  {flag:'wx', mode:0o600})
console.log('Created .env with ' + count + ' tokens. Configure ORDER, keys and models before starting.')
