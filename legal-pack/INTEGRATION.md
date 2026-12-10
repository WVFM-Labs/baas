# Where Legal Pack runs, and how LocalSync uses it

This answers one question: does the legal pack live inside LocalSync, or is it a
separate site that LocalSync talks to?

Short answer: **LocalSync is the front door. The pack is a small service behind it.
Documents live in the pack. LocalSync stores a pointer.**

```
        ┌──────────────────────────────────────────────┐
        │ LocalSync dashboard (Next.js, Clerk, Neon)   │
        │  Documents tab · workspace chat · Argus      │
        └───────────────┬──────────────────────────────┘
                        │ HTTP + bearer token
                        │  POST /api/search   POST /api/ask
                        │  GET  /api/chunks/:id
        ┌───────────────▼──────────────────────────────┐
        │ Legal Pack service                           │
        │  SQLite: corpora, documents, chunks,          │
        │  citation edges, annotations, embeddings      │
        │  ingest from a folder or an upload            │
        └──────────────────────────────────────────────┘
```

The firm never opens a second product. It uploads documents and asks questions in the
LocalSync window. The pack is an implementation detail, like a database.

---

## 1. Why the pack is beside LocalSync, not inside it

| | Inside LocalSync (a module) | Beside it (a service) |
|---|---|---|
| Deploy | one app | two processes |
| Data | pack tables in LocalSync's Neon database | pack owns its database |
| Parsing | PDF/DOCX parsing and chunking run in the Next runtime | runs in a normal Node process |
| Isolation | a bad migration touches the product database | pack can break without touching product data |
| Second vertical | every vertical adds tables to the product | new corpus, same service |
| Removal | needs a migration and code deletion | delete the pointer |

Two concrete reasons for "beside" now:

1. Document work is CPU-heavy and long-running. LocalSync runs on Vercel with Neon over
   HTTP and Inngest for jobs. A PDF parser and an embedder in that runtime is the wrong
   shape, and the 5-minute serverless limit is real.
2. LocalSync's business tables have no row-level security. Adding a second class of
   sensitive data (client documents) to that database before fixing isolation increases
   the risk. The pack already has its own store and its own token.

This keeps the earlier decision intact: LocalSync proves the pack, and the pack stays a
thing we can sell or replace later.

**When to change it:** only if LocalSync must ship a single binary for on-premise firms.
Then run the pack as a sidecar container in the same deployment, not as Next.js routes.
The API stays the same.

---

## 2. Who stores what

| Data | Lives in | Notes |
|---|---|---|
| Corpus, documents, chunks | Pack | the source of truth for citations |
| Citation edges, annotations | Pack | product value; exportable |
| Embeddings | Pack | rebuildable from documents |
| Workspace → pack URL, corpus slug | LocalSync | one row per workspace |
| Pack secret (token) | LocalSync server env / secret manager | never in the browser |
| Chat messages, which citations were opened | LocalSync | product analytics |
| Client identity, permissions | LocalSync (Clerk) | the pack does not know users |

Two rules:

1. **LocalSync never stores the documents.** It stores the slug and the endpoint.
2. **The pack never stores identities.** It has one token. If a firm must have
   per-user access later, add signed workspace claims to the token; do not copy Clerk
   into the pack.

---

## 3. The three flows

### A. Upload (needs work)

Today ingest reads a folder inside `legal-pack/` (`npm run ingest`, `POST /api/ingest`).
A dashboard cannot send a folder path on the server, so there are two options:

1. **Upload endpoint** (recommended): `POST /api/documents` with multipart files, or a
   signed URL per file. LocalSync sends the files, the pack stores them under
   `data/corpora/<slug>/` and ingests. Add a per-corpus size limit and a content-type
   check.
2. **Shared volume**: LocalSync writes to a mounted folder, then calls
   `POST /api/ingest {"folder": "..."}`. Simpler, but it ties both apps to one host.

Either way, ingestion must return the job state. Parsing a 200-page PDF takes seconds,
not milliseconds, so `POST /api/ingest` should return `202` with an `ingestRunId`, and
the dashboard polls `GET /api/runs/:id`. This is the one real gap in the current demo.

### B. Ask (works today)

1. User asks in the workspace chat.
2. LocalSync (server side) calls `POST /api/ask` with the token.
3. LocalSync renders `answer` and maps `[n]` to `citations[n-1]`.
4. A citation click calls `GET /api/chunks/:id` and shows the passage, page, section and
   the citation graph.
5. `notFound: true` is shown as a real state, never hidden.

### C. Argus (the bridge you asked about)

Argus is LocalSync's agent worker. It writes text in a workspace. Give it three tools,
not a new brain:

| Tool | Call | What Argus does with it |
|---|---|---|
| `legal_search` | `POST /api/search` | find passages before answering |
| `legal_ask` | `POST /api/ask` | get a cited answer and quote it |
| `legal_open` | `GET /api/chunks/:id` | read the full passage and page |

Rules for the Argus side:

1. Read-only. Argus never ingests, deletes or annotates.
2. Argus must pass through the citation markers. If it summarises, it keeps `[n]`.
3. If `notFound` is true, Argus says the firm's documents do not cover it. It must not
   answer from general legal knowledge.
4. One workspace maps to one corpus. The tool resolves the slug from the workspace, not
   from the model's arguments.

Note: LocalSync's `app/mcp/route.ts` is an MCP **server** for outside clients. Argus is
inside the app, so it should call the pack's JSON API directly. Use `/api/mcp` when an
external MCP client (Claude, another agent) needs the corpus.

---

## 4. Auth

- One bearer token per pack instance: `LEGAL_PACK_TOKEN`.
- Off by default locally. On in any shared deployment.
- LocalSync reads it from its server environment. It never reaches the browser.
- Later, if firms need separate access: sign a short-lived workspace token in LocalSync
  and teach the pack to verify it. Do not add per-user accounts to the pack.

---

## 5. Running it on your own PC

```bash
cd legal-pack
npm ci
npm run dev          # http://localhost:3000
```

- Node 24 (the app uses the built-in `node:sqlite`; no native build).
- No Freebuff dependency. Plain Node, Vite and npm. Nothing here calls a Freebuff
  service.
- `data/` is git-ignored. A fresh clone seeds the sample corpus on first start.
- `npm run smoke` checks ingest, citations, refusal and MCP without a browser.

To test against LocalSync on the same machine, run LocalSync as usual and point its
pack client at `http://localhost:3000` with the token.

---

## 6. Phases

| Phase | Work | Exit |
|---|---|---|
| 1. Standalone pack | done | the demo answers with citations and refuses |
| 2. Upload + async ingest | `POST /api/documents`, `GET /api/runs/:id`, per-corpus limits | a firm's folder becomes a corpus from the dashboard |
| 3. LocalSync module | Documents tab, workspace → corpus row, chat surface | a workspace uses its own corpus end to end |
| 4. Argus tools | three read-only tools, citation pass-through, refusal rule | Argus answers from documents with citations |
| 5. Second vertical | same code, new corpus and prompt | proves the pack is a platform, not a legal app |

---

## 7. A second front door: Answered (getanswered.xyz)

The same pack can serve two products. That is the strongest version of the idea: one
cited-answer service, two surfaces.

| | LocalSync | Answered |
|---|---|---|
| Who asks | the firm's staff, inside a workspace | the firm's customers, on a public page |
| Corpus | private client documents | practice areas, services, fees, FAQs |
| Risk | a wrong answer to a lawyer | a wrong answer to the public |
| When it fails | show the passage, let the lawyer judge | refuse, then hand off to a human |

Two corpus classes, never mixed:

1. **Public corpus** — what the firm wants the world to know. Safe to answer to anyone.
2. **Private corpus** — client documents. Only inside that firm's workspace.

This needs one change to the token model: a token carries a **corpus scope**. A public
token can read public corpora only. A workspace token reads one private corpus. Add this
before Answered goes live, not after.

Answered adapter, about 150 lines:

- `ask(question)` calls `POST /api/ask` and renders the answer with citation links.
- `notFound` becomes a handoff: contact form or live chat, with the question attached.
- Every answer is logged with its citations for review.
- A visible line: general information about the firm, not legal advice.

Product rule for the public surface: only firm and practice questions. Not "is my lease
illegal?" That is legal advice, and a public bot must not give it.

Sequence: LocalSync first (private corpus, internal, lower risk), Answered second (public
corpus). The pack does not change. Only the corpus and the guardrails change.

---

## 8. Keygate: not the admin system

[Keygate](https://github.com/tabloy/keygate) is a self-hosted **license server**: licence
keys, trials, seats, entitlements, usage quotas, Stripe, a customer portal and its own
admin dashboard. Go plus PostgreSQL, AGPL-3.0.

It is not an identity provider and not an operations admin panel. LocalSync already has
Clerk for identity and orgs, Stripe for billing, and its own entitlement and usage tables.
Putting Keygate under LocalSync would duplicate all three and add a service.

Where it does fit, later: **selling a self-hosted pack to a firm.** One licence per firm,
a trial, and a quota on questions per month. The pack checks a licence at start and daily.
WVFM's internal admin calls Keygate's server-to-server API to issue keys. That is a one-day
integration, and only worth it when an external firm pays for a self-hosted pack.

Licence note: AGPL means the "Powered by Keygate" line stays, and changes you serve must
be published, unless you buy their commercial licence. Fine for an internal tool, not fine
for a white-label portal.

**Recommendation: no Keygate integration now.** Revisit at the first paid self-hosted pack.

---

## 9. What is generic, and what is legal

| Generic (reuse for every vertical) | Legal (this pack only) |
|---|---|
| schema, ingest, chunker, search, answer pipeline | document aliases, citation patterns |
| citation graph and resolution | the system prompt wording |
| JSON API and MCP endpoint | the sample corpus |
| annotation model | the "matter" vocabulary |

A vertical is a corpus, a prompt and a small config file, not a fork. That is the test
of the idea: if the second vertical needs a code fork, the abstraction is wrong.

---

## 10. Decisions to confirm

| # | Decision | Recommendation |
|---|---|---|
| 1 | Pack runs as a service beside LocalSync | yes |
| 2 | Documents live in the pack; LocalSync stores URL + slug + secret | yes |
| 3 | One workspace = one private corpus | yes |
| 4 | Add upload + async ingest before dashboard work | yes |
| 5 | Argus gets three read-only tools, and must pass citations through | yes |
| 6 | Answered is the second front door, public corpora only | yes, after LocalSync |
| 7 | Token carries a corpus scope (public or one private) | yes, before Answered |
| 8 | Keygate now | no |
| 9 | Pack UI restyled to LocalSync tokens, or dropped for the dashboard rail | later, after the dashboard module |
