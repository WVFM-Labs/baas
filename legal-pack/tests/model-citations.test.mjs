// Proves the citation check: a model answer that cites outside the passage set,
// or that cites a passage its sentence does not support, is rejected. The app
// then returns the quoted answer instead. A supported citation is accepted, so
// the test also shows the check is not always failing.
//
// The model is a local stub server. No key and no network.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SAMPLE_DIR, getCorpus, openDb } from '../lib/db.mjs';
import { ingestCorpus } from '../lib/ingest.mjs';
import { askQuestion } from '../lib/answer.mjs';
import { squash } from '../lib/text.mjs';

const QUESTION = 'what are the termination notice requirements in these contracts?';

let db;
let corpus;
let server;
let tmp;
let scenario = 'good';
let modelCalls = 0;
let lastAuth = '';

/** Longest sentence of passage 1, so the stub cites real text. */
function quoteFromPrompt(prompt) {
  const passage = prompt.match(/\[1\] Document:[^\n]*\n([\s\S]*?)(?=\n\n\[2\]|$)/)?.[1] ?? '';
  const sentences = passage.split(/(?<=\.)\s+/).filter(Boolean);
  const longest = sentences.sort((a, b) => b.length - a.length)[0] ?? 'No passage.';
  return longest.slice(0, 300);
}

before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'legal-pack-model-'));
  db = openDb(path.join(tmp, 'test.sqlite'));
  await ingestCorpus({ db, folder: SAMPLE_DIR, slug: 'legal-demo' });
  corpus = getCorpus(db, 'legal-demo');

  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      modelCalls += 1;
      lastAuth = req.headers.authorization;
      const payload = JSON.parse(raw || '{}');
      const quote = quoteFromPrompt(payload.messages?.[1]?.content ?? '');
      const answers = {
        good: `${quote} [1]`,
        'out-of-range': `${quote} [9]`,
        unsupported:
          'The supplier must pay a royalty of nine percent on all cryptocurrency mining revenue worldwide [1].',
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'stub-model',
          choices: [{ message: { content: answers[scenario] } }],
          usage: {},
        }),
      );
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  process.env.OPENAI_API_KEY = 'stub-key';
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.LEGAL_PACK_MODEL = 'stub-model';
  delete process.env.LEGAL_PACK_LLM;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_BASE_URL;
  delete process.env.LEGAL_PACK_MODEL;
});

test('a marker outside the passage set is rejected and quotes are returned', async () => {
  scenario = 'out-of-range';
  const before = modelCalls;
  const result = await askQuestion({ db, corpus, question: QUESTION });

  assert.equal(modelCalls, before + 1, 'the stub model was called');
  assert.equal(result.mode, 'retrieval', 'falls back to quoted answers');
  assert.equal(result.notFound, false);
  assert.ok(!result.answer.includes('[9]'), 'the invalid marker is gone');
  assert.ok(result.citations.length > 0, 'the quoted answer still cites the corpus');
  assert.ok(
    result.notes.some((note) => /no citation that survived checking/i.test(note)),
    'the answer says why it fell back',
  );
});

test('a citation the sentence does not support is removed', async () => {
  scenario = 'unsupported';
  const result = await askQuestion({ db, corpus, question: QUESTION });

  assert.equal(result.mode, 'retrieval', 'falls back to quoted answers');
  assert.ok(!/royalty/i.test(result.answer), 'the unsupported claim is not shown');
  assert.ok(
    result.notes.some((note) => /no citation that survived checking/i.test(note)),
    'the answer says why it fell back',
  );

  // Every quoted citation points at real corpus text.
  for (const citation of result.citations) {
    const chunk = db.prepare('SELECT text FROM chunks WHERE id = ?').get(citation.chunkId);
    assert.ok(chunk, `chunk ${citation.chunkId} exists`);
    assert.ok(
      chunk.text.includes(citation.quote.slice(0, 60)),
      'the quote is copied from the cited chunk',
    );
  }
});

test('a gateway key is sent to the model endpoint', async () => {
  process.env.AI_GATEWAY_API_KEY = 'gw-stub-key';
  delete process.env.OPENAI_API_KEY;
  try {
    scenario = 'good';
    const result = await askQuestion({ db, corpus, question: QUESTION });

    assert.equal(result.mode, 'llm', 'the gateway key enables the model');
    assert.equal(lastAuth, 'Bearer gw-stub-key', 'the gateway key is the one sent');
  } finally {
    delete process.env.AI_GATEWAY_API_KEY;
    process.env.OPENAI_API_KEY = 'stub-key';
  }
});

test('a supported citation is accepted', async () => {
  scenario = 'good';
  const result = await askQuestion({ db, corpus, question: QUESTION });

  assert.equal(result.mode, 'llm', 'the model answer is used');
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].chunkId, result.passages[0].chunkId, 'cites the passage the model named');
  assert.match(result.answer, /\[1\]/);
  assert.match(result.notes[0], /Answer written by stub-model/);

  // A model answer still carries a verbatim passage quote for its citation.
  const citation = result.citations[0];
  assert.equal(typeof citation.quote, 'string', 'the citation quote is a string');
  assert.ok(citation.quote.length > 0, 'the citation quote is not empty');
  const passage = result.passages.find((item) => item.chunkId === citation.chunkId);
  assert.ok(passage, 'the cited passage is in the result');
  assert.ok(
    squash(passage.text).includes(citation.quote.slice(0, 40)),
    'the quote is copied from the cited passage',
  );
});
