# Legal Pack

A working demo of the "vertical pack" idea: LocalSync, with a legal brain for law firms.

You give it a folder of legal documents. It builds a corpus of clause-aware chunks, a
graph of the citations between those documents, and a Q&A surface that answers with
inline citations to the exact passage, section and page. When the corpus does not
contain the answer, it says so.

This is the first vertical. The point is the data model and the honesty rules, not the
legal text: the same shape (corpus → documents → chunks → citation edges →
annotations) works for accounting, insurance or property management packs.

Model based on [OpenContracts](https://github.com/Open-Source-Legal/OpenContracts) (MIT),
rebuilt small so we own it. No part of that Django stack is vendored.

---

## Run it

Requires Node 24 (the app uses the built-in `node:sqlite`). No other service.

```bash
cd legal-pack
npm install
npm run dev
```

Open <http://localhost:3000>. The first start seeds the sample corpus automatically,
so there is no setup step and no service to sign up for. `npm run dev` reads `.env` if
it exists: copy `.env.example` to `.env`, or export the variables in your shell.

Ask: **what are the termination notice requirements in these contracts?**

You get four quoted passages with `[1]`–`[4]` chips: the MSA (60 days for convenience),
the lease (9 months for early termination), the NDA (30 days), and the NDA's return of
materials clause. Click a chip to open the source with the passage highlighted, its page
and section, and the citation edges in both directions.

Then ask something the corpus cannot answer, for example *"what are the patent licensing
royalties for cryptocurrency mining?"*. The answer states that the corpus does not cover
it, lists the missing terms, and shows the closest passages as evidence rather than
guessing.

### Offline

Yes. No API key, no model download, no network call. Retrieval uses BM25 over stemmed
terms plus a local hashing embedder stored in SQLite, and answers are quoted word for
word from the corpus. The UI labels this state plainly ("retrieval only · offline").

Set a model key to change how the answer is written. The pack uses the OpenAI chat
completions API, so either key works:

```bash
# OpenAI, or any compatible endpoint via OPENAI_BASE_URL
OPENAI_API_KEY=... npm run dev

# Vercel AI Gateway: model ids are provider/model
AI_GATEWAY_API_KEY=... LEGAL_PACK_MODEL=openai/gpt-5.4-nano npm run dev
```

The gateway uses `https://ai-gateway.vercel.sh/v1` by default and needs an explicit model
id, because its ids are `provider/model`. gpt-5.4-nano is a cheap, fast choice: about
0.1 cent for one answer over eight passages. A plain `OPENAI_API_KEY` defaults to
`gpt-4.1-mini`. Set one key: if both are set, the gateway key wins, and a gateway key
without `LEGAL_PACK_MODEL` keeps quoted answers. The citations are still checked: markers outside the passage set are removed, and sentences whose
citations do not match the cited passage are dropped. If the model cannot answer it must
reply `NOT_IN_CORPUS`, and the API returns the not-found state. If the model call fails,
the app falls back to the quoted answer and says so.

`LEGAL_PACK_LLM=none` forces retrieval-only mode even when a key is present.

## Agent

`legal-agent/` is a small [eve](https://eve.dev) agent that answers through this pack's
MCP tools. Start the pack first, then start the agent:

```bash
cd legal-agent
AI_GATEWAY_API_KEY=... npm run dev
```

The default eve HTTP session routes are disabled; ask through the guarded route in a
second terminal, from `legal-pack/legal-agent`:

```bash
npm run ask -- "what are the termination notice requirements in these contracts?"
```

It calls `ask_corpus` and returns the pack's cited answer, or `not_found`; every citation
link is checked against the pack answer first. See
[legal-agent/README.md](legal-agent/README.md).

---

## Ingest your own folder

```bash
npm run ingest -- ./sample-corpus
npm run ingest -- ./corpus/acme-holdings --slug=acme --name="Acme Holdings"
```

Supported: `.pdf`, `.docx`, `.md`, `.txt`. The folder must be inside `legal-pack/`
(the folder comes from a request body in `/api/ingest`, so the guard keeps the server
from reading arbitrary paths). Copy a client folder to `legal-pack/corpus/<client>/`
and ingest it.

The same work is available over HTTP: `POST /api/ingest` with
`{"folder":"./corpus/acme-holdings","slug":"acme"}`.

### Upload from the dashboard

`POST /api/documents` takes files as `multipart/form-data` and returns a job. The
ingest runs in the background, so a large file does not hold the request open.

```bash
curl -s localhost:3000/api/documents \
  -F 'slug=acme' \
  -F 'files=@contract.pdf' \
  -F 'files=@amendment.pdf'
# → 202 { "job": { "id": "job_4f2c9a01", "status": "queued", … }, "poll": "/api/jobs/job_4f2c9a01" }

curl -s localhost:3000/api/jobs/job_4f2c9a01
# → { "job": { "status": "done", "progress": 100, "result": { … } } }
```

Limits: 15 MB per file, 50 MB per request, 20 files per request. Types: `.pdf`,
`.docx`, `.md`, `.markdown`, `.txt`. The server checks the file bytes as well as the
name, so a renamed `.exe` is rejected. A rejected request creates no job.

```bash
LEGAL_PACK_MAX_FILE_MB=25 LEGAL_PACK_MAX_TOTAL_MB=100 npm run dev
```

`GET /api/health` reports the limits, so the dashboard can show them before the user
picks files. Uploaded files are deleted from disk when the job ends; the text stays
in the database. Uploading to the same slug replaces that corpus. One job runs at a
time. A restart marks an unfinished job `failed` and deletes its files.

Sample corpus (5 files, generated by `npm run samples`):

| File | Format | What it exercises |
|---|---|---|
| `01-master-services-agreement.pdf` | PDF, 4 pages | page mapping, numbered clauses, internal section references |
| `02-mutual-nda.docx` | DOCX | heading levels, no page model |
| `03-commercial-office-lease.md` | Markdown | explicit headings |
| `04-model-consumer-data-protection-act.txt` | Text | statute sections, "Section 4" references |
| `05-amendment-no-2-to-msa.pdf` | PDF, 1 page | cross-document edges: amends MSA § 8.2 and § 10.2 |

The statute excerpt is illustrative demo text, not the law of any jurisdiction.

---

## How it works

```
folder ──▶ extract (pdf/docx/md/txt) ──▶ blocks with page + heading
       ──▶ clause-aware chunks (section path, clause number, page range, char range)
       ──▶ citation detection (section refs, document refs, statutes, cases)
       ──▶ SQLite: corpora, documents, chunks, citation_edges, annotations, vectors
       ──▶ hybrid retrieval (BM25 + local embeddings + MMR)
       ──▶ answer: quoted (default) or model prose, both citation-checked
```

Data model, the small OpenContracts subset:

| Table | Meaning |
|---|---|
| `corpora` | one folder of documents, one per client or matter |
| `documents` | file, title, aliases, full text, page count, hash |
| `chunks` | passage with `section_label`, `section_number`, `clause_number`, `page_start/end`, `char_start/end` |
| `citation_edges` | mention → target chunk or document; `resolved` says whether the target is in the corpus |
| `annotations` | human notes attached to a chunk; never used to generate answers |

Chunking never splits inside a numbered clause unless the clause is longer than 1,800
characters. A chunk always knows where it came from, which is why a citation can open
the source at the right place.

Citation resolution:

- `Section 8.2` inside the amendment resolves forward to the MSA clause, because the
  target document is named after the reference ("Section 8.2 of the Master Services
  Agreement"). A name earlier in the sentence is not used as a hint.
- `Section 12.4` inside the MSA resolves within the MSA.
- `15 U.S.C. § 1681` is detected and kept as an unresolved external edge: it is a real
  citation, but the statute is not in the corpus.

A second answer pass uses the graph: if a retrieved passage amends another cited passage
(an amendment pointing at the clause it replaces), that passage joins the answer even
when its own wording scores low. That is why the termination answer ends with Amendment
No. 2 raising the MSA notice from 60 to 90 days. The edge is shown as
"linked by citation" in the passage panel.

Honesty rules, enforced in code:

1. If fewer than 60% of the question's content terms appear in the retrieved passages,
   the answer is `notFound`, with no citations.
2. A quoted answer only cites passages that carry at least half of the question's content
   terms, and only sentences that match at least one of them. Retrieval can be broad; the
   answer stays tight.
3. With a model, every `[n]` must be in the passage set, and each cited sentence must
   share terms with the passage it cites, or the sentence is removed.

---

## API and LocalSync bridge

`GET /api/corpus`, `POST /api/search`, `POST /api/ask`, `GET /api/chunks/:id`,
`POST /api/documents` with `GET /api/jobs/:id`, and an MCP-shaped JSON-RPC endpoint at
`POST /api/mcp` (`tools/list`, `tools/call` with `search_corpus`, `ask_corpus`,
`get_document`, `get_citations`, `list_corpora`).

Full request and response shapes: [CONTRACT.md](CONTRACT.md).
How the pack sits beside LocalSync, who stores what, and the Argus tools:
[INTEGRATION.md](INTEGRATION.md).

Auth is one bearer token, off by default:

```bash
LEGAL_PACK_TOKEN=long-random-string npm run dev
```

Then every `/api` route except `/api/health` needs `Authorization: Bearer <token>`.
The UI stores a token in the browser only if you enter one in the API tab.

A public deploy requires a token of at least 32 characters. Set
`LEGAL_PACK_PUBLIC_READ=1` to keep citation links open for visitors: GET
`/api/corpus`, `/api/documents/:id` and `/api/chunks/:id` then read only the
public corpus. Ask, search, MCP, uploads and annotations still need the token.

```bash
curl -s localhost:3000/api/ask \
  -H 'content-type: application/json' \
  -d '{"question":"what are the termination notice requirements in these contracts?"}'
```

---

## Public deploy

Run one process with one bearer token and one persistent disk. The SQLite
database and uploads live under `LEGAL_PACK_DATA_DIR`, so mount a volume there.
An ephemeral filesystem loses the corpus on restart.

```bash
docker build -t legal-pack:0.1.0 .
docker volume create legal-pack-data
cp .env.production.example .env.production
# Set LEGAL_PACK_TOKEN, LEGAL_PACK_UI_URL and LEGAL_PACK_PUBLIC_CORPUS.
docker run -d --name legal-pack --restart unless-stopped \
  -p 127.0.0.1:3001:3000 \
  --env-file .env.production \
  -v legal-pack-data:/data \
  legal-pack:0.1.0
```

Put a TLS proxy in front: Caddy, Nginx, or a Cloudflare Tunnel. The pack serves
plain HTTP on port 3000.

The server refuses to start in production when `LEGAL_PACK_TOKEN` is missing or
shorter than 32 characters, when `LEGAL_PACK_UI_URL` is missing, not http(s), or
points at localhost, when neither `LEGAL_PACK_DATA_DIR` nor `LEGAL_PACK_DB` is
set, or when `LEGAL_PACK_PUBLIC_READ=1` is set without
`LEGAL_PACK_PUBLIC_CORPUS`. The image sets `LEGAL_PACK_SEED=0`, so the sample
contracts are not loaded.

Upload the firm's reviewed public documents. Do not include client files:

```bash
TOKEN=... # same value as LEGAL_PACK_TOKEN
curl -s http://127.0.0.1:3001/api/documents \
  -H "Authorization: Bearer $TOKEN" \
  -F 'slug=firm-public' \
  -F 'name=Firm public documents' \
  -F 'files=@practice-areas.pdf' \
  -F 'files=@fees.md'
curl -s http://127.0.0.1:3001/api/jobs/<job-id> \
  -H "Authorization: Bearer $TOKEN"
```

Set `LEGAL_PACK_PUBLIC_CORPUS=firm-public` to match the slug. Use the same value
for `LEGAL_PACK_CORPUS` in Answered. `GET /api/health` without a token then lists
only that corpus and reports `ready: true` when the job is done. Back up the
volume: it holds the database and the upload staging folder.

To ingest a folder that is already on the host, mount it read-only and run the
CLI in the container:

```bash
docker run --rm --env-file .env.production -v legal-pack-data:/data \
  -v "$PWD/corpus/firm-public:/app/corpus/firm-public:ro" legal-pack:0.1.0 \
  node scripts/ingest.mjs ./corpus/firm-public --slug=firm-public --name="Firm public documents"
```

The folder must be inside `/app` or `LEGAL_PACK_DATA_DIR`.

## Files

```
legal-pack/
  server/          Express API, MCP handler, upload rules, ingest queue, dev/prod server
  lib/             extract, chunker, citations, search, answer, llm, embedder, db, deploy rules
  scripts/         ingest CLI, sample generator, smoke test
  tests/           citation, upload, deploy and public-read checks
  sample-corpus/   five sample documents
  src/             React UI (ask, corpus + citations, API)
  data/            SQLite database and temporary uploads (git-ignored)
  Dockerfile       public image with a /data volume
  .env.production.example
```

Checks:

```bash
npm run smoke      # ingest + retrieval + citations + not-found + MCP, no server needed
npm test           # citation check with a stub model, plus upload and job polling
npm run build      # production build
npm run smoke:http -- --base http://127.0.0.1:3000 --token "$LEGAL_PACK_TOKEN" \
  --private-corpus private-probe
                   # a running pack: public reads, token writes, citation links
```

CI runs the pack tests in a Docker build stage, builds the image, starts it in
production mode with a public corpus, waits for the container healthcheck, adds
a second corpus, and runs `smoke:http` against it. The second corpus proves a
visitor cannot read it. See
[../.github/workflows/legal-pack.yml](../.github/workflows/legal-pack.yml).

The test starts a local stub model that returns bad answers. It proves that a citation
outside the passage set, and a citation the sentence does not support, are both removed,
and that the answer then falls back to quoted passages. A supported citation is accepted,
so the check is not simply always failing.

The upload test sends real multipart requests to the API. It checks a good upload
(202, poll to done, corpus readable), a wrong type, a renamed file, an oversized file,
and that folder ingest still works. The deploy test checks the production gate and
the token comparison. The public-read test checks that one corpus stays readable
while ask and writes need the token.

---

## Limits, stated plainly

- Text extraction only. Scanned PDFs need OCR, which is not included.
- DOCX, Markdown and text have no fixed page numbers; citations show section and clause
  instead. Word decides pagination when it opens the file.
- The local embedder is a hashed lexical vector, not a semantic model. It helps with
  word-form variation, not with paraphrase. A hosted embedder is wired
  (`LEGAL_PACK_EMBEDDER=openai`) but not required.
- SQLite with `node:sqlite`, single process. Fine for a firm's corpus, not for a shared
  multi-tenant service.
- No sign-in, no per-matter permissions, no audit trail in this demo. Auth is a single
  bearer token.
- Citation checking is lexical support, not legal verification. It stops invented
  references; a lawyer still reads the passage.
- English only.
