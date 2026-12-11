# Legal Pack API contract

Version 0.1.0. Every shape below is what this server returns today.

- Base path: `/api`
- Content type: `application/json`
- Auth: off by default. If the server has `LEGAL_PACK_TOKEN` set, every route except
  `GET /api/health` and the public reads below requires `Authorization: Bearer <token>`
  and returns `401` without it.
- A production server refuses to start without a token of at least 32 characters, a
  public `LEGAL_PACK_UI_URL`, and an explicit persistent path in `LEGAL_PACK_DATA_DIR`
  or `LEGAL_PACK_DB`. When `LEGAL_PACK_PUBLIC_READ=1`, it also requires
  `LEGAL_PACK_PUBLIC_CORPUS`.
- With `LEGAL_PACK_PUBLIC_READ=1`, unauthenticated GET requests may read the public
  corpus only: `GET /api/corpus`, `GET /api/documents/:id` and `GET /api/chunks/:id`.
  Ask, search, MCP, uploads and annotations still need the token.
- Errors: `{"error":{"code":"...","message":"..."}}` with status 400, 401, 404, 413, 415 or 500.
- The corpus is selected with `"corpus": "<slug>"` or `?corpus=<slug>`. Omitted means the
  first corpus in the database (the demo corpus, slug `legal-demo`).

The LocalSync dashboard needs three calls for the first integration:
`GET /api/corpus` to list what is indexed, `POST /api/ask` for the answer, and
`GET /api/chunks/:id` when a user clicks a citation.

---

## 1. `GET /api/health`

No auth. Use it as a readiness probe and to show the mode in the dashboard.

```json
{
  "ok": true,
  "ready": true,
  "corpus": { "slug": "legal-demo", "name": "Legal demo corpus", "updatedAt": "2026-12-10T15:57:07.986Z" },
  "corpora": [{ "slug": "legal-demo", "name": "Legal demo corpus" }],
  "llm": { "enabled": false, "model": null, "reason": "No model key set" },
  "embedder": { "name": "local-hash-384", "kind": "local", "dims": 384 },
  "upload": { "maxFileMb": 15, "maxTotalMb": 50, "maxFiles": 20, "extensions": [".pdf", ".docx", ".md", ".markdown", ".txt"] },
  "auth": { "enabled": false, "scheme": "bearer", "publicRead": null }
}
```

`llm.enabled: false` means answers are quoted from the corpus, not generated.
`llm.reason` names the cause: `No model key set`, `No LEGAL_PACK_MODEL set` (a gateway
key without a model id) or `LEGAL_PACK_LLM=none`.
`upload` is the same limit the server enforces on `POST /api/documents`. Show it
before the user picks files, so a rejection is not a surprise.

---

## 2. `GET /api/corpus`

Returns the corpus, its documents, counts and citation edges (first 500 edges).
The counts are exact; only the `edges` array is capped at 500.

```json
{
  "corpus": {
    "id": "cor_84b867d6472d",
    "slug": "legal-demo",
    "name": "Legal demo corpus",
    "description": "",
    "sourcePath": "./sample-corpus",
    "createdAt": "2026-12-10T15:57:07.986Z",
    "updatedAt": "2026-12-10T15:57:07.986Z"
  },
  "documents": [
    {
      "id": "doc_e3da117a1c9b",
      "title": "Master Services Agreement",
      "filename": "01-master-services-agreement.pdf",
      "rel_path": "01-master-services-agreement.pdf",
      "mime": "application/pdf",
      "page_count": 4,
      "char_count": 11224,
      "sha256": "…",
      "chunks": 36,
      "citations_out": 11,
      "citations_in": 17
    }
  ],
  "stats": {
    "documents": 5,
    "chunks": 100,
    "citations": 38,
    "resolved": 36,
    "byKind": { "document_ref": 20, "section_ref": 18 },
    "pages": 5
  },
  "edges": [
    {
      "id": "cit_5f2a…",
      "kind": "section_ref",
      "raw": "Section 8.2",
      "label": "Master Services Agreement § 8.2",
      "resolved": 1,
      "source_document_id": "doc_8c19fba0bf96",
      "source_title": "Amendment No. 2 to Master Services Agreement",
      "source_section": "Amendment No. 2 to Master Services Agreement",
      "source_chunk_id": "chk_…",
      "target_document_id": "doc_e3da117a1c9b",
      "target_title": "Master Services Agreement",
      "target_section": "8. Term and Termination"
    }
  ]
}
```

`sourcePath` is the folder the corpus was built from. A request without a token in
public-read mode gets `null`, so a visitor never sees the server's filesystem layout.

`kind` is one of `document_ref`, `section_ref`, `statute`, `case`.
`resolved: 0` means the mention was detected but no target exists in the corpus
(for example a statute cited by a contract). The dashboard should show those as
external references, not as broken links.

---

## 3. `POST /api/search`

Request:

```json
{ "query": "termination notice requirements", "k": 6 }
```

`k` is 1–12, default 6. Response:

```json
{
  "query": "termination notice requirements",
  "corpus": { "slug": "legal-demo", "name": "Legal demo corpus" },
  "embedder": "local-hash-384",
  "abstained": false,
  "coverage": 0.75,
  "missing": ["contract"],
  "passages": [
    {
      "chunkId": "chk_438f4bbfb40c",
      "documentId": "doc_e3da117a1c9b",
      "documentTitle": "Master Services Agreement",
      "filename": "01-master-services-agreement.pdf",
      "section": "8. Term and Termination",
      "sectionNumber": "8",
      "clauseNumber": "8.2",
      "sectionPath": "8. Term and Termination",
      "pageStart": 2,
      "pageEnd": 2,
      "text": "8.2 Termination for Convenience. Either party may terminate …",
      "charStart": 3912,
      "charEnd": 4189,
      "score": 0.7042,
      "lexical": 8.1057,
      "vectorScore": 0.2215
    }
  ]
}
```

- `coverage` is the share of the question's content terms found in the top passages.
- `abstained: true` means the corpus probably does not answer the question. Treat it
  as a signal, not a guarantee: `ask` applies the stricter check.
- `pageStart`/`pageEnd` are `null` when the format has no fixed pages (DOCX, Markdown, text).
- `charStart`/`charEnd` are offsets into the document `text`, so a UI can highlight
  exactly this place. `GET /api/documents/:id` returns that text.

---

## 4. `POST /api/ask`

Request:

```json
{ "question": "what are the termination notice requirements in these contracts?", "k": 8 }
```

`k` is 1–12 and defaults to 8. The answer cites at most 5 passages even when more
are retrieved.

Response:

```json
{
  "question": "what are the termination notice requirements in these contracts?",
  "corpus": { "id": "cor_84b867d6472d", "slug": "legal-demo", "name": "Legal demo corpus" },
  "mode": "retrieval",
  "model": null,
  "notFound": false,
  "confidence": 0.6,
  "answer": "The corpus has 4 passages on this question, from 3 documents.\n\n**Master Services Agreement** · § 8.2 — \"Either party may terminate …\" [1]",
  "citations": [
    {
      "n": 1,
      "chunkId": "chk_438f4bbfb40c",
      "documentId": "doc_e3da117a1c9b",
      "documentTitle": "Master Services Agreement",
      "section": "8. Term and Termination",
      "sectionNumber": "8",
      "clauseNumber": "8.2",
      "pageStart": 2,
      "pageEnd": 2,
      "quote": "Either party may terminate this Agreement for convenience upon sixty (60) days' prior written notice …",
      "charStart": 3912,
      "charEnd": 4189,
      "score": 0.7042
    }
  ],
  "passages": [ "…same shape as /api/search…" ],
  "notes": ["No model is configured. This answer is quoted from the corpus, not generated."],
  "coverage": 0.75,
  "embedder": "local-hash-384",
  "llm": { "enabled": false, "model": null, "reason": "No model key set" },
  "timings": { "retrievalMs": 3, "answerMs": 0, "totalMs": 3 }
}
```

Rules for consumers:

1. `answer` contains inline markers `[n]`. Each `n` maps to `citations[n-1].n` and
   `citations[n-1].chunkId`. Render them as links to `GET /api/chunks/:id`.
2. `mode: "retrieval"` means every sentence is copied from the corpus. `mode: "llm"`
   means a model wrote the prose; the server has already removed sentences whose
   citations did not match the cited passage, and removed markers outside the set.
3. `notFound: true` means the corpus does not answer the question. `citations` is
   empty and `answer` says so in plain words. Do not show an answer box without the
   not-found state: this is the behaviour that keeps the product honest.
4. `confidence` is the retrieval score times coverage. It is not a probability.
5. `passages` is the full retrieved set, including passages not cited. It can also
   contain passages pulled in through a citation edge (`"via": "citation-graph"`,
   `score: 0`) when one document amends another. Use it for the evidence column.
6. `notes` are user-facing caveats: no model, model failure, removed sentences.

### Not-found example

```json
{
  "notFound": true,
  "confidence": 0,
  "answer": "The corpus does not contain an answer to this question. No passage covers: licens, royalty, cryptocurrency, min. Nothing is guessed here: the closest passages are listed beside this answer so you can judge them yourself.",
  "citations": [],
  "passages": ["…ranked but insufficient…"]
}
```

---

## 5. `GET /api/documents/:id`

```json
{
  "document": {
    "id": "doc_e3da117a1c9b",
    "title": "Master Services Agreement",
    "filename": "01-master-services-agreement.pdf",
    "mime": "application/pdf",
    "page_count": 4,
    "text": "MASTER SERVICES AGREEMENT\n\nThis Master Services Agreement …",
    "aliases": ["Master Services Agreement", "MSA"],
    "sha256": "…"
  },
  "chunks": [
    {
      "id": "chk_…",
      "ord": 24,
      "section_label": "8. Term and Termination",
      "section_number": "8",
      "section_path": "8. Term and Termination",
      "page_start": 2,
      "page_end": 2,
      "char_start": 3912,
      "char_end": 4189,
      "text": "8.2 Termination for Convenience. …"
    }
  ],
  "edges": [
    { "id": "cit_…", "kind": "section_ref", "raw": "Section 8.2", "label": "Master Services Agreement § 8.2", "resolved": 1, "source_chunk_id": "chk_…", "target_document_id": "doc_…", "target_chunk_id": "chk_…" }
  ]
}
```

---

## 6. `GET /api/chunks/:id`

Returns the chunk, its document (with full text), its citation edges in both
directions and its annotations. This is the call behind a citation click.

```json
{
  "chunk": { "id": "chk_…", "document_id": "doc_…", "section_label": "8. Term and Termination", "clause_number": "8.2", "page_start": 2, "char_start": 3912, "char_end": 4189, "text": "…" },
  "document": { "id": "doc_…", "title": "Master Services Agreement", "text": "…" },
  "outgoing": [
    { "id": "cit_…", "kind": "section_ref", "label": "Master Services Agreement § 12.4", "resolved": 1, "target_chunk_id": "chk_…", "target_title": "Master Services Agreement", "target_section": "12. General" }
  ],
  "incoming": [
    { "id": "cit_…", "kind": "section_ref", "label": "Master Services Agreement § 8.2", "source_title": "Amendment No. 2 to Master Services Agreement", "source_clause": "1.1", "source_chunk_id": "chk_…" }
  ],
  "annotations": [
    { "id": "ann_1f3c9a02", "kind": "note", "body": "Check against the amendment.", "author": "demo-user", "created_at": "2026-12-10T16:02:11.000Z" }
  ]
}
```

---

## 7. `GET /api/annotations?chunkId=<id>` and `POST /api/annotations`

Request:

```json
{ "chunkId": "chk_…", "body": "Check against the amendment.", "kind": "note" }
```

`kind` is `note`, `highlight` or `citation_check`. Response is `{ "annotation": { … } }`.
Annotations are stored in SQLite and are read-only for the assistant: no answer is
ever generated from an annotation.

---

## 8. `POST /api/ingest`

Rebuilds a corpus from a folder on the server. The folder must be inside
`legal-pack/` (a guard against reading arbitrary paths).

```json
{ "folder": "./sample-corpus", "slug": "legal-demo", "name": "Legal demo corpus" }
```

Response: `{ "corpusId": "cor_…", "documents": 5, "chunks": 100, "citations": 38, "slug": "legal-demo", "source": "…", "embedder": { … }, "notes": [] }`.

Re-ingest deletes the previous rows for that slug and inserts fresh ones. Chunk ids
are derived from the document path and chunk order, so they are stable across runs
while the file set does not change.

This call is synchronous and can take a second or two on a large folder. For files
from a browser, use section 9 instead.

---

## 9. Upload: `POST /api/documents`

`multipart/form-data`. This is the call the dashboard uses to add files.

| Field | Required | Meaning |
|---|---|---|
| `files` | yes | One or more files. Repeat the field for each file. |
| `slug` | no | Corpus to write. Default `legal-upload`. Lowercase letters, digits, hyphen, 2–41 chars. |
| `name` | no | Corpus display name. Default "Uploaded documents". |
| `description` | no | Corpus description. |

Limits: 15 MB per file, 50 MB per request, 20 files per request. Allowed types:
`.pdf`, `.docx`, `.md`, `.markdown`, `.txt`. The server also checks the bytes, so a
renamed `.exe` is rejected. The limits come from `LEGAL_PACK_MAX_FILE_MB`,
`LEGAL_PACK_MAX_TOTAL_MB` and `LEGAL_PACK_MAX_FILES`; `GET /api/health` reports them.

Success is `202` with a job. The ingest runs in the background:

```json
{
  "job": {
    "id": "job_4f2c9a01",
    "status": "queued",
    "stage": "queued",
    "progress": 0,
    "files": 2,
    "processed": 0,
    "corpus": "upload-test",
    "error": null,
    "result": null,
    "createdAt": "2026-12-10T16:20:00.000Z",
    "updatedAt": "2026-12-10T16:20:00.000Z"
  },
  "poll": "/api/jobs/job_4f2c9a01"
}
```

Poll `GET /api/jobs/:id` every 500 ms until `status` is `done` or `failed`:

```json
{
  "job": {
    "id": "job_4f2c9a01",
    "status": "running",
    "stage": "extract",
    "progress": 40,
    "files": 2,
    "processed": 1,
    "corpus": "upload-test",
    "error": null,
    "result": null,
    "createdAt": "2026-12-10T16:20:00.000Z",
    "updatedAt": "2026-12-10T16:20:01.120Z"
  }
}
```

`stage` is `queued`, `extract`, `index`, `done` or `failed`. `progress` is 0–100 and
is approximate. `files` is the number of files in the request, known before the job
starts. On `done`, `result` holds the same summary that `POST /api/ingest` returns.
On `failed`, `error` holds a plain message and `stage` is `failed`.

One job runs at a time. If the server restarts with a job unfinished, that job is
marked `failed` with a restart message, and its files are removed. Upload again to
retry.

Re-uploading to the same `slug` replaces that corpus. Uploaded files are deleted
from disk when the job ends; the document text is kept in the database.

```bash
curl -s http://localhost:3000/api/documents \
  -H 'Authorization: Bearer <token>' \
  -F 'slug=upload-test' \
  -F 'files=@contract.pdf' \
  -F 'files=@amendment.pdf'
```

Errors: `400` `no_files`, `invalid_slug` or `too_many_files`; `413` `file_too_large`
or `request_too_large`; `415` `unsupported_type` or `invalid_file`. A rejected
request creates no job and leaves no file behind.

`GET /api/jobs?limit=20` lists recent jobs, newest first.

---

## 10. MCP endpoint: `POST /api/mcp`

JSON-RPC 2.0, same bearer token. Methods: `initialize`, `ping`, `tools/list`,
`tools/call`. Notifications return `204` with no body. `GET /api/mcp` returns a
server card with the tool names.

Tool list:

| Tool | Arguments | Returns |
|---|---|---|
| `list_corpora` | none | `{ corpora: [{ slug, name, description }] }` |
| `search_corpus` | `query`, `corpus?`, `limit?` | `abstained`, `coverage`, `passages[]` (snake_case fields) |
| `ask_corpus` | `question`, `corpus?`, `limit?` | `mode`, `not_found`, `answer`, `answer_markdown`, `citations[]` (each with a `url`), `confidence` |
| `get_document` | `document_id` | document, chunks, citations |
| `get_citations` | `corpus?`, `document_id?`, `limit?` | citation edges |

Example:

```bash
curl -s http://localhost:3000/api/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ask_corpus","arguments":{"question":"what is the liability cap?"}}}'
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [{ "type": "text", "text": "{ …json string of the structured result… }" }],
    "structuredContent": {
      "question": "what is the liability cap?",
      "corpus": "legal-demo",
      "mode": "retrieval",
      "not_found": false,
      "answer": "The corpus has 1 passages on this question, from 1 documents. …",
      "answer_markdown": "The corpus has 1 passages on this question, from 1 documents. … [[1]](http://localhost:3000/?corpus=legal-demo&chunk=chk_…)",
      "citations": [{ "n": 1, "chunk_id": "chk_…", "document_id": "doc_…", "document_title": "Amendment No. 2 to Master Services Agreement", "section": "Amendment No. 2 to Master Services Agreement", "page": 1, "quote": "…", "url": "http://localhost:3000/?corpus=legal-demo&chunk=chk_…" }],
      "confidence": 0.62,
      "notes": ["No model is configured. This answer is quoted from the corpus, not generated."]
    },
    "isError": false
  }
}
```

`answer_markdown` is `answer` with every `[n]` replaced by `[[n]](url)`. Use it when
the client should show the links without building them. `answer` stays plain text.

Each citation carries a `url` that opens that passage in the dashboard. The app reads
`?chunk=<id>` on load and opens the source drawer for it; `?corpus=<slug>` selects the
corpus. Closing the drawer removes `chunk`. The base URL comes from `LEGAL_PACK_UI_URL`, default
`http://localhost:$PORT`, so set it when the UI is behind another host.

A tool error returns `result.isError: true` with a text message, as the MCP spec
expects, not a JSON-RPC error.

---

## 11. How LocalSync should consume this

1. Add a `legal` module to the dashboard with one corpus per client workspace.
   Store `legal_corpus_slug`, the endpoint URL and a secret reference, not the token.
2. `GET /api/corpus` on page load. Show documents and the citation graph as a
   client-facing "documents" panel.
3. `POST /api/ask` from the workspace chat. Render `answer` with citation chips that
   call `GET /api/chunks/:id` and open the passage with the highlight range.
4. Add files with `POST /api/documents` and show the job progress from
   `GET /api/jobs/:id`. Keep `notFound` visible. The pack must never present a
   guess as an answer.
5. Send `Authorization: Bearer <token>` from a server-side call. Do not embed the
   token in the browser bundle.
6. The corpus is a separate store from LocalSync's tables. The platform stores the
   slug and the connection, not the documents, so the pack can be replaced without
   touching product data.
