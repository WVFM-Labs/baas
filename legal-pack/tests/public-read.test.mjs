// A public deploy keeps citation links open and everything else behind the
// token. The public read scope is one reviewed corpus, not the whole database.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACK_ROOT, openDb } from '../lib/db.mjs';
import { ensureSeedCorpus, ingestCorpus } from '../lib/ingest.mjs';
import { createApi } from '../server/api.mjs';

const TOKEN = 't'.repeat(40);
const AUTH = { authorization: `Bearer ${TOKEN}` };
const PUBLIC = 'firm-public';
const PRIVATE = 'legal-demo';

let db;
let server;
let base;
let tmp;
let corpusDir;
const saved = { ...process.env };

before(async () => {
  process.env.LEGAL_PACK_TOKEN = TOKEN;
  process.env.LEGAL_PACK_PUBLIC_READ = '1';
  process.env.LEGAL_PACK_PUBLIC_CORPUS = PUBLIC;

  tmp = mkdtempSync(path.join(os.tmpdir(), 'legal-pack-public-'));
  corpusDir = path.join(PACK_ROOT, 'data', 'public-test-corpus');
  mkdirSync(corpusDir, { recursive: true });
  writeFileSync(
    path.join(corpusDir, 'fees.md'),
    '# Fees\n\nThe initial consultation is free. We quote a fixed fee after the first meeting.\n',
  );

  db = openDb(path.join(tmp, 'test.sqlite'));
  await ensureSeedCorpus(db);
  await ingestCorpus({ db, folder: corpusDir, slug: PUBLIC, name: 'Firm public documents' });

  const app = express();
  app.use('/api', createApi({ db, uploadRoot: path.join(tmp, 'uploads') }));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(tmp, { recursive: true, force: true });
  rmSync(corpusDir, { recursive: true, force: true });
  for (const key of ['LEGAL_PACK_TOKEN', 'LEGAL_PACK_PUBLIC_READ', 'LEGAL_PACK_PUBLIC_CORPUS']) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function auth(token = TOKEN) {
  return token ? { authorization: `Bearer ${token}` } : {};
}

function post(route, body, token = '') {
  return fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...auth(token) },
    body: JSON.stringify(body),
  });
}

function firstId(sql) {
  return db.prepare(sql).get().id;
}

test('health lists only the public corpus without a token', async () => {
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.ready, true);
  assert.deepEqual(health.corpora.map((corpus) => corpus.slug), [PUBLIC]);
  assert.equal(health.corpus.slug, PUBLIC);
  assert.equal(health.auth.enabled, true);
  assert.equal(health.auth.publicRead, PUBLIC);
});

test('a token can list every corpus', async () => {
  const health = await (await fetch(`${base}/api/health`, { headers: AUTH })).json();
  assert.deepEqual(health.corpora.map((corpus) => corpus.slug).sort(), [PUBLIC, PRIVATE].sort());
});

test('the public corpus is readable and another corpus is not', async () => {
  assert.equal((await fetch(`${base}/api/corpus`)).status, 200);
  assert.equal((await fetch(`${base}/api/corpus?corpus=${PUBLIC}`)).status, 200);
  assert.equal((await fetch(`${base}/api/corpus?corpus=${PRIVATE}`)).status, 404);
  assert.equal((await fetch(`${base}/api/corpus?corpus=${PRIVATE}`, { headers: AUTH })).status, 200);
});

test('a public corpus URL with a trailing slash or HEAD still reads', async () => {
  assert.equal((await fetch(`${base}/api/corpus/`)).status, 200);
  assert.equal((await fetch(`${base}/api/corpus`, { method: 'HEAD' })).status, 200);
});

test('corpus stats count every edge while the edge list stays capped', async () => {
  const publicId = db.prepare('SELECT id FROM corpora WHERE slug = ?').get(PUBLIC).id;
  const chunk = db.prepare('SELECT id, document_id FROM chunks WHERE corpus_id = ? LIMIT 1').get(publicId);
  const before = db
    .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(resolved), 0) AS resolved FROM citation_edges WHERE corpus_id = ?')
    .get(publicId);
  const beforeSection = db
    .prepare("SELECT COUNT(*) AS n FROM citation_edges WHERE corpus_id = ? AND kind = 'section_ref'")
    .get(publicId).n;
  const insert = db.prepare(
    `INSERT INTO citation_edges (id, corpus_id, source_document_id, source_chunk_id, raw, normalized, kind, label, char_start, char_end, resolved)
     VALUES (?, ?, ?, ?, 'Section 1', 'section 1', 'section_ref', 'test edge', 0, 1, 1)`,
  );
  for (let i = 0; i < 501; i += 1) insert.run(`cit_test_${i}`, publicId, chunk.document_id, chunk.id);

  const body = await (await fetch(`${base}/api/corpus?corpus=${PUBLIC}`)).json();
  assert.equal(body.edges.length, 500);
  assert.equal(body.stats.citations, before.n + 501);
  assert.equal(body.stats.resolved, before.resolved + 501);
  assert.equal(body.stats.byKind.section_ref, beforeSection + 501);
});

test('an explicit unknown corpus is an error, not a fallback', async () => {
  assert.equal((await fetch(`${base}/api/corpus?corpus=no-such-corpus`, { headers: AUTH })).status, 404);
  const response = await post(
    '/api/mcp',
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'get_citations', arguments: { corpus: 'no-such-corpus' } },
    },
    TOKEN,
  );
  assert.equal((await response.json()).result.isError, true);
});

test('a visitor never sees the server filesystem path', async () => {
  const visitor = await (await fetch(`${base}/api/corpus?corpus=${PUBLIC}`)).json();
  assert.equal(visitor.corpus.sourcePath, null);
  const admin = await (await fetch(`${base}/api/corpus?corpus=${PUBLIC}`, { headers: AUTH })).json();
  assert.equal(typeof admin.corpus.sourcePath, 'string');
});

test('a public chunk and document open, a private one stays hidden', async () => {
  const publicChunk = firstId(
    `SELECT c.id FROM chunks c JOIN corpora co ON co.id = c.corpus_id WHERE co.slug = '${PUBLIC}' LIMIT 1`,
  );
  const privateChunk = firstId(
    `SELECT c.id FROM chunks c JOIN corpora co ON co.id = c.corpus_id WHERE co.slug = '${PRIVATE}' LIMIT 1`,
  );
  db.prepare(
    "INSERT INTO annotations (id, corpus_id, chunk_id, kind, body, author, created_at) VALUES (?, ?, ?, 'note', ?, 'staff', ?)",
  ).run(
    'ann_public_test',
    db.prepare('SELECT id FROM corpora WHERE slug = ?').get(PUBLIC).id,
    publicChunk,
    'INTERNAL note not for visitors',
    new Date().toISOString(),
  );
  const publicChunkPayload = await (await fetch(`${base}/api/chunks/${publicChunk}`)).json();
  assert.deepEqual(publicChunkPayload.annotations, []);
  const tokenChunkPayload = await (
    await fetch(`${base}/api/chunks/${publicChunk}`, { headers: AUTH })
  ).json();
  assert.equal(tokenChunkPayload.annotations.length, 1);
  assert.equal(tokenChunkPayload.annotations[0].body, 'INTERNAL note not for visitors');
  assert.equal((await fetch(`${base}/api/chunks/${privateChunk}`)).status, 404);
  assert.equal((await fetch(`${base}/api/chunks/${privateChunk}`, { headers: AUTH })).status, 200);

  const publicDoc = firstId(
    `SELECT d.id FROM documents d JOIN corpora co ON co.id = d.corpus_id WHERE co.slug = '${PUBLIC}' LIMIT 1`,
  );
  const privateDoc = firstId(
    `SELECT d.id FROM documents d JOIN corpora co ON co.id = d.corpus_id WHERE co.slug = '${PRIVATE}' LIMIT 1`,
  );
  assert.equal((await fetch(`${base}/api/documents/${publicDoc}`)).status, 200);
  assert.equal((await fetch(`${base}/api/documents/${privateDoc}`)).status, 404);
  assert.equal((await fetch(`${base}/api/documents/${privateDoc}`, { headers: AUTH })).status, 200);
});

test('ask, MCP and annotations need the token', async () => {
  assert.equal((await post('/api/ask', { question: 'What is the consultation fee?', corpus: PUBLIC })).status, 401);
  assert.equal(
    (await post('/api/ask', { question: 'What is the consultation fee?', corpus: PUBLIC }, TOKEN)).status,
    200,
  );
  assert.equal((await fetch(`${base}/api/mcp`)).status, 401);
  assert.equal((await fetch(`${base}/api/mcp`, { headers: AUTH })).status, 200);
  assert.equal((await post('/api/annotations', { chunkId: 'missing', body: 'note' })).status, 401);
});

test('auth without a token hides every corpus', async () => {
  process.env.LEGAL_PACK_PUBLIC_READ = '0';
  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.deepEqual(health.corpora, []);
    assert.equal(health.corpus, null);
    assert.equal(health.ready, false);
    assert.equal((await fetch(`${base}/api/corpus?corpus=${PUBLIC}`)).status, 401);
  } finally {
    process.env.LEGAL_PACK_PUBLIC_READ = '1';
  }
});
