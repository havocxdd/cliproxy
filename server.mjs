import { createServer } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { timingSafeEqual } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const bases = new Map([
  ['openai', 'https://api.openai.com/v1'],
  ['claude', 'https://api.anthropic.com/v1'],
  ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai']
])

export function config(env) {
  const tokens = (env.CLIENT_TOKENS || '').split(',').map(t => t.trim())
  if (tokens.some(t => !/^[A-Za-z0-9_-]{32,}$/.test(t)))
    throw Error('Set CLIENT_TOKENS to random tokens of at least 32 characters')
  const order = (env.ORDER || 'openai').split(',').map(s => s.trim())
  if (new Set(order).size !== order.length) throw Error('Duplicate provider')
  const routes = order.map(id => {
    if (!bases.has(id)) throw Error('Unknown provider in ORDER')
    const prefix = id.toUpperCase()
    const key = env[prefix + '_KEY']?.trim()
    const model = env[prefix + '_MODEL']?.trim()
    if (!key || !model) throw Error('Missing key or model for ' + id)
    return {id, key, model, url: bases.get(id) + '/chat/completions', until: 0}
  })
  return {routes, tokens: tokens.map(t => Buffer.from('Bearer ' + t))}
}

function cooldown(value, now) {
  if (value && /^\d+$/.test(value)) return Math.max(1000, Number(value) * 1000)
  const date = Date.parse(value || '')
  return date > now ? date - now : 30000
}

export function gateway(env, send = fetch, now = Date.now) {
  const {routes, tokens} = config(env)
  return createServer(async (req, res) => {
    const json = (status, data) => res.writeHead(status, {
      'content-type':'application/json', 'cache-control':'no-store'
    }).end(JSON.stringify(data))
    const fail = (status, message) => json(status, {error:{message}})
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    try {
      const auth = Buffer.from(req.headers.authorization || '')
      if (!tokens.some(t => auth.length === t.length && timingSafeEqual(auth,t)))
        return fail(401, 'Invalid client token')
      const ids = ['auto', ...routes.map(r => r.id)]
      if (req.method === 'GET' && req.url === '/v1/models')
        return json(200, {object:'list', data:ids.map(id => ({id,object:'model',owned_by:'cliproxy'}))})
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions')
        return fail(404, 'Unknown endpoint')

      let size = 0
      const chunks = []
      for await (const chunk of req) {
        size += chunk.length
        if (size > 1048576) return fail(413, 'Request exceeds 1 MiB')
        chunks.push(chunk)
      }
      let body
      try { body = JSON.parse(Buffer.concat(chunks).toString()) }
      catch { return fail(400, 'Invalid JSON') }
      if (!ids.includes(body?.model) || !Array.isArray(body.messages) || !body.messages.length)
        return fail(400, 'Expected a configured model alias and messages')

      const pool = routes.filter(r => body.model === 'auto' || body.model === r.id)
      let transient = false
      for (const route of pool) {
        if (abort.signal.aborted) return
        if (route.until > now()) continue
        const upstream = await send(route.url, {
          method:'POST', redirect:'error',
          headers:{authorization:'Bearer ' + route.key, 'content-type':'application/json'},
          body: JSON.stringify({...body, model:route.model}),
          signal:AbortSignal.any([abort.signal, AbortSignal.timeout(180000)])
        })
        if (!upstream.ok) {
          const code = upstream.status
          await upstream.body?.cancel()
          if (code === 429) {
            const time = now()
            route.until = Math.max(route.until, time + cooldown(upstream.headers.get('retry-after'), time))
            continue
          }
          if ([500,502,503,504,529].includes(code)) {
            transient = true
            continue
          }
          res.setHeader('x-cliproxy-provider', route.id)
          return fail(code, 'Provider rejected the request')
        }
        // Once streaming begins, never replay a request on another route.
        res.writeHead(200, {
          'content-type': body.stream ? 'text/event-stream' : 'application/json',
          'cache-control':'no-store', 'x-cliproxy-provider':route.id
        })
        await pipeline(upstream.body, res)
        return
      }
      if (transient) return fail(503, 'No provider available')
      const wait = Math.min(...pool.map(r => r.until)) - now()
      res.setHeader('retry-after', Math.max(1, Math.ceil(wait / 1000)))
      return fail(429, 'Providers cooling down')
    } catch {
      if (!res.headersSent && !res.destroyed) fail(502, 'Upstream connection failed')
      else res.destroy()
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8787)
  gateway(process.env).listen(port, '127.0.0.1', () =>
    console.log('CLIProxy listening on http://127.0.0.1:' + port + '/v1'))
}
