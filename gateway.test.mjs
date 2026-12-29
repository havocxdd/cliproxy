import test from 'node:test'
import assert from 'node:assert/strict'
import {gateway, config} from './server.mjs'

const tokens = Array.from({length:7}, (_,i) => String(i).repeat(40))
const env = {CLIENT_TOKENS:tokens.join(','), ORDER:'openai,claude,gemini',
  OPENAI_KEY:'a', OPENAI_MODEL:'one', CLAUDE_KEY:'b', CLAUDE_MODEL:'two',
  GEMINI_KEY:'c', GEMINI_MODEL:'three'}

async function setup(t, statuses = []) {
  const calls = []
  let time = 10000
  const server = gateway(env, async (url, opts) => {
    const body = JSON.parse(opts.body)
    calls.push([new URL(url).hostname, opts.headers.authorization, body.model])
    const status = statuses.shift() || 200
    if (status === -1) throw Error('sensitive detail')
    return new Response(status !== 200 ? 'private' : body.stream ? 'data: [DONE]\n\n' : '{}',
      {status, headers:{'retry-after':'60'}})
  }, () => time)
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port + '/v1/'
  const headers = token => ({authorization:'Bearer '+token})
  const models = token => fetch(url+'models',{headers:headers(token)})
  const chat = (model='auto',stream=false) => fetch(url+'chat/completions',{
    method:'POST', headers:headers(tokens[0]),
    body:JSON.stringify({model,stream,messages:[{role:'user',content:'hi'}]})
  })
  return {calls,chat,models,advance:() => time += 61000}
}

test('requires valid configuration', () => {
  assert.throws(() => config({...env,CLIENT_TOKENS:''}))
  assert.throws(() => config({...env,ORDER:'unknown'}))
  assert.throws(() => config({...env,CLAUDE_KEY:''}))
})
test('seven clients can list aliases, unknown token denied', async t => {
  const {models} = await setup(t)
  assert.equal((await models('invalid')).status,401)
  for (const token of tokens)
    assert.deepEqual((await (await models(token)).json()).data.map(m=>m.id),['auto','openai','claude','gemini'])
})
test('rate limit skips provider until retry time',async t => {
  const {calls,chat,advance} = await setup(t,[429])
  assert.equal((await chat()).headers.get('x-cliproxy-provider'),'claude')
  await chat()
  advance()
  await chat()
  assert.deepEqual(calls.map(c=>c[2]),['one','two','two','one'])
})
test('pinned request stays pinned', async t => {
  const {calls,chat} = await setup(t,[429])
  assert.equal((await chat('claude')).headers.get('retry-after'),'60')
  assert.equal((await chat('claude')).status,429)
  assert.deepEqual(calls,[['api.anthropic.com','Bearer b','two']])
})
test('stream survives two transient failures', async t => {
  const {calls,chat} = await setup(t,[503,529])
  const res = await chat('auto',true)
  assert.equal(await res.text(),'data: [DONE]\n\n')
  assert.deepEqual(calls.at(-1),['generativelanguage.googleapis.com','Bearer c','three'])
})
test('unknown aliases, auth errors and network failures never trigger replay',async t => {
  const {calls,chat} = await setup(t,[403,-1])
  assert.equal((await chat('oops')).status,400)
  const denied = await chat()
  assert.equal(denied.status,403)
  assert.doesNotMatch(await denied.text(),/private/)
  assert.equal((await chat()).status,502)
  assert.equal(calls.length,2)
})
test('all providers limited returns 429 without repeated attempts',async t => {
  const {calls,chat} = await setup(t,[429,429,429])
  assert.equal((await chat()).status,429)
  assert.equal((await chat()).status,429)
  assert.equal(calls.length,3)
})
