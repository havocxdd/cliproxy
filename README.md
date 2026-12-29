# CLIProxy

One local endpoint for OpenAI, Claude and Gemini. Connect several machines without distributing your provider keys. Choose a provider by name or let `auto` try the next one when a request hits a rate limit.

**Node.js 22.9+ · Zero runtime dependencies · Streaming Chat Completions**

```mermaid
flowchart LR
  A["Laptop · CLI"] --> P
  B["Workstation · IDE"] --> P
  C["Other machines"] --> P
  P["CLIProxy :8787"] --> O["OpenAI"]
  P --> H["Claude"]
  P --> G["Gemini"]
```

## Run locally

```sh
git clone https://github.com/havocxdd/cliproxy.git
cd cliproxy
node init.mjs 7
```

Open the new `.env` on the host. Set `ORDER` to the providers you want, in priority order. For example, for Gemini alone set `ORDER=gemini`, `GEMINI_KEY` and `GEMINI_MODEL`. Use the exact model ID available to your API account. Keep the generated client tokens private. Start the gateway with `npm start`.

In another terminal, set `CLIPROXY_TOKEN` to **one** generated token and run this Bash example.

```sh
curl -N http://127.0.0.1:8787/v1/chat/completions \
  -H "Authorization: Bearer $CLIPROXY_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"model":"auto","messages":[{"role":"user","content":"Say hello in Kashmiri."}],"stream":true}'
```

For a Chat Completions client, set its base URL to `http://127.0.0.1:8787/v1`, API key to one client token and model to an alias below. Authenticated `GET /v1/models` lists enabled aliases.

| Alias | Destination |
| --- | --- |
| `auto` | First available provider in ORDER |
| `openai` | OPENAI_MODEL only |
| `claude` | CLAUDE_MODEL only |
| `gemini` | GEMINI_MODEL only |

## Connect another machine

The server listens on loopback. With SSH access to the host, run this on each remote machine and keep the session open. Replace user and host with your own values.

```sh
ssh -N -L 127.0.0.1:8787:127.0.0.1:8787 user@host
```

Use the same localhost URL and a different token per machine. Remove a token from the host's .env and restart to revoke it. Every token can use all configured models and incur API charges. Set budgets with each provider and share access only with trusted clients.

## Routing and limits

- **Privacy** — With auto, the entire request may reach multiple providers. Pin a provider for sensitive data. The response header `X-CLIProxy-Provider` identifies the successful route.
- **429** — Skip that provider across clients for Retry-After or 30 seconds by default. Cooldowns live in memory. If all routes are cooling down, clients receive 429 with Retry-After.
- **500, 502, 503, 504, 529** — Auto tries each remaining provider once. Network errors and interrupted streams stop the request to avoid replaying uncertain work.
- **Scope** — One authorized API key per provider. No subscription logins or account rotation. Provider quotas and billing apply. Request limit 1 MiB, timeout 180 seconds per upstream attempt.
- **Compatibility** — Uses providers' OpenAI-compatible Chat Completions endpoints. Extra parameters pass through and support varies. Native Messages, Responses API and model-specific CLI login flows are outside this version.

## Test

Run `npm test` with no keys. Tests use a real local HTTP listener and simulated upstream responses.
