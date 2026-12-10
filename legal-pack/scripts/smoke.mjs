#!/usr/bin/env node
// End-to-end check without a browser: ingest, retrieve, cite, refuse, and MCP.
// Uses a temporary database so it never touches data/legal-pack.sqlite.

import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SAMPLE_DIR, openDb } from '../lib/db.mjs';
import { ingestCorpus } from '../lib/ingest.mjs';
import { askQuestion } from '../lib/answer.mjs';
import { searchCorpus } from '../lib/search.mjs';
import { createMcpHandlers } from '../server/mcp.mjs';

const results = [];
function check(name, condition, detail = '') {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'legal-pack-smoke-'));
const dbPath = path.join(tmp, 'smoke.sqlite');
const db = openDb(dbPath);

try {
  const ingest = await ingestCorpus({ db, folder: SAMPLE_DIR, slug: 'legal-demo' });
  check('ingest finds the five sample documents', ingest.documents === 5, `${ingest.documents} documents`);
  check('chunking produces a usable corpus', ingest.chunks > 80, `${ingest.chunks} chunks`);
  check('citation edges are detected', ingest.citations > 20, `${ingest.citations} edges`);
  check('every sample format is represented', new Set(
    db.prepare('SELECT mime FROM documents').all().map((row) => row.mime),
  ).size >= 4);

  const corpus = db.prepare('SELECT * FROM corpora').get();
  const chunks = db
    .prepare('SELECT c.*, d.text AS doc_text, d.title, d.mime FROM chunks c JOIN documents d ON d.id = c.document_id')
    .all();
  const badRange = chunks.filter((chunk) => {
    if (chunk.char_start >= chunk.char_end) return true;
    const slice = chunk.doc_text.slice(chunk.char_start, chunk.char_end);
    return !slice.trim() || slice.trim() !== chunk.text.trim();
  });
  check('every chunk points at a real document range', badRange.length === 0, `${badRange.length} bad`);

  const pdfChunks = chunks.filter((chunk) => chunk.mime === 'application/pdf');
  check(
    'PDF chunks keep page numbers',
    pdfChunks.length > 0 && pdfChunks.every((chunk) => chunk.page_start >= 1),
    `${pdfChunks.length} chunks`,
  );

  const question = 'what are the termination notice requirements in these contracts?';
  const answer = await askQuestion({ db, corpus, question });
  check('the demo question is answered', !answer.notFound && answer.citations.length >= 3, `${answer.citations.length} citations`);
  check('every citation points at a stored chunk', answer.citations.every((citation) =>
    db.prepare('SELECT 1 AS ok FROM chunks WHERE id = ?').get(citation.chunkId)));
  const markers = [...answer.answer.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
  check('inline markers match the citation list', markers.every((n) => n >= 1 && n <= answer.citations.length) && markers.length > 0);
  check('the answer covers more than one contract', new Set(answer.citations.map((citation) => citation.documentId)).size >= 2);
  check('quoted passages come from the corpus text', answer.citations.every((citation) => {
    const chunk = chunks.find((item) => item.id === citation.chunkId);
    return chunk && chunk.doc_text.includes(citation.quote.slice(0, 40));
  }));

  const offTopic = await askQuestion({
    db,
    corpus,
    question: 'what are the patent licensing royalties for cryptocurrency mining?',
  });
  check('an off-topic question is refused', offTopic.notFound && offTopic.citations.length === 0);
  check('the refusal names what is missing', /does not contain an answer/i.test(offTopic.answer));

  const search = await searchCorpus({ db, corpus, query: 'confidentiality survives termination', k: 5 });
  check('search returns ranked passages with sections', search.passages.length > 0 &&
    search.passages.every((passage) => typeof passage.section === 'string'));

  const mcp = createMcpHandlers(db, { uiUrl: 'http://localhost:3000/' });
  const list = await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  check('MCP advertises its tools', list.result.tools.length >= 5, `${list.result.tools.length} tools`);
  const call = await mcp.handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'ask_corpus', arguments: { question } },
  });
  check('MCP ask_corpus returns citations', call.result.isError === false &&
    call.result.structuredContent.citations.length > 0);
  const mcpResult = call.result.structuredContent;
  check(
    'MCP citation urls open the cited chunk in the pack',
    mcpResult.citations.every((citation) =>
      citation.url === `http://localhost:3000/?corpus=${mcpResult.corpus}&chunk=${citation.chunk_id}`),
    mcpResult.citations.map((citation) => citation.url).join(' '),
  );
  const linkPattern = /\[\[(\d+)\]\]\(([^)]+)\)/g;
  const linkedMarkers = [...mcpResult.answer_markdown.matchAll(linkPattern)];
  check(
    'MCP answer_markdown links each marker to its citation',
    linkedMarkers.length > 0 &&
      linkedMarkers.every(([, n, url]) =>
        mcpResult.citations.find((citation) => citation.n === Number(n))?.url === url) &&
      !mcpResult.answer_markdown.replace(linkPattern, '').match(/\[\d+\]/),
    `${linkedMarkers.length} linked markers`,
  );

  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} catch (error) {
  console.error('smoke failed:', error);
  process.exitCode = 1;
} finally {
  db.close();
  rmSync(tmp, { recursive: true, force: true });
}
