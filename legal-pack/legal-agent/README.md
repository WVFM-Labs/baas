# Legal agent

A small [eve](https://eve.dev) agent that answers questions through the legal pack's
MCP endpoint. The model is set in `agent/agent.ts` (`openai/gpt-5.4-nano`, on Vercel AI
Gateway).

The agent has no corpus of its own. It calls the pack's tools over MCP:

- `legal__ask_corpus` – a cited answer, or `not_found`; the result includes
  `answer_markdown`, with every `[n]` already linked to its passage
- `legal__search_corpus` – passages for a query
- `legal__list_corpora`, `legal__get_document`, `legal__get_citations`

The connection is `agent/connections/legal.ts`; the rules are in
`agent/instructions.md`. The agent copies the pack's `answer_markdown`, so it does not
build links itself. Each citation links to `?corpus=<slug>&chunk=<id>` on the pack's UI
base, `http://localhost:3000` by default (the pack's `LEGAL_PACK_UI_URL`). The pack
opens that passage when the page loads.

The agent has no shell, file, web or self-modification tools: `defaultTools: false` in
`agent/agent.ts` removes the tool defaults, and `npm run dev` passes
`--no-default-extensions` so the dev-only `self__modify` helper is not mounted. Only the
`legal` MCP connection can act on the world.

## Requirements

Node 26 is pinned by the eve scaffold. It also ran on Node 24 here, with an npm engine
warning. Run `npm install` in this folder once; the agent has its own dependencies.

## Run it

Start the pack first, from the folder above, if it is not already running:

```bash
cd .. && npm run dev
```

Then, in this folder, start the agent server:

```bash
AI_GATEWAY_API_KEY=... npm run dev
```

`npm run dev` starts the server without the terminal UI and disables the default eve HTTP
session routes. The only ask path is the guarded route, so a normal reply cannot bypass
the citation check. In a second terminal, ask:

```bash
npm run ask -- "what are the termination notice requirements in these contracts?"
```

The agent calls `ask_corpus` and answers with the pack's citations. `npm run ask` prints
the guarded reply. The route asks the agent, reads the pack's `answer_markdown` from the
same turn, and returns the model's reply only when every `[[n]](url)` matches the pack.
Otherwise it returns the pack's linked answer and sets `corrected: true`. The route is in
`agent/channels/legal-guard.ts`; the check is `agent/lib/guard.ts`; the default eve
channel is disabled in `agent/channels/eve.ts`.

If the pack runs with `LEGAL_PACK_TOKEN`, set the same token here; the connection sends
it as a bearer header.

The pack URL defaults to `http://localhost:3000/api/mcp`. Set `LEGAL_PACK_MCP_URL` to
use another host or port.

## Test the guard

```bash
npm test
```

It checks the replacement cases with Node's test runner. It needs no server and no
key.

## Check citation links

With the pack and the agent running, ask the fixed question through the guarded route
and compare its links with the pack's `answer_markdown` for the same turn:

```bash
npm run check:links
```

The route returns both the guarded reply and the pack answer it checked against, so the
script needs no trace. It fails if the model's reply drifted from the pack
(`corrected: true`, even though the guard replaced it), if a link points to a different
chunk, if the reply uses a number the pack did not return, or if a `[n]` is left
unlinked. One run costs one agent turn.

## Production

Build the agent, then start the built server on a spare port:

```bash
npm run build
PORT=3001 npm start # 3000 is the pack; 3001 is spare
```

In another terminal, check the guarded route with the fixed question:

```bash
EVE_URL=http://127.0.0.1:3001 npm run check:links
```

It exits 0 only when every link matches the pack. It exits 1 if the guard replaced the
reply or a link differs. The pack must be running and `AI_GATEWAY_API_KEY` must be set,
as above.

The raw eve session route stays off:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3001/eve/v1/session \
  -H 'content-type: application/json' -d '{}'
# 404
```

The smoke test runs the whole flow: build, start on port 3101, ask the fixed question,
and fail on a mismatch. A guard replacement is allowed and logged.

```bash
npm run smoke:prod
```

It needs the pack and `AI_GATEWAY_API_KEY`. Set `SMOKE_PORT` to use another port.

The build can warn that the default sandbox has no provider. The agent has no shell or
file tools, so this does not affect the guarded route.
