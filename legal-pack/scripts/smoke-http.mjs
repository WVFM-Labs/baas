#!/usr/bin/env node
// Smoke test for a running pack in public mode: no token for reads, a token
// for writes, and every citation link opens the passage it names.
//
//   npm run smoke:http -- --base http://127.0.0.1:3000 --token "$LEGAL_PACK_TOKEN"
import { argv } from 'node:process';

function arg(name, fallback = '') {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : argv[index + 1] ?? fallback;
}

const base = arg('base', process.env.LEGAL_PACK_BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const corpusSlug = arg('corpus', process.env.LEGAL_PACK_PUBLIC_CORPUS || 'legal-demo');
const privateSlug = arg('private-corpus', process.env.LEGAL_PACK_PRIVATE_CORPUS || '');
const token = arg('token', process.env.LEGAL_PACK_TOKEN || '');
const question = arg('question', 'what are the termination notice requirements in these contracts?');

const results = [];
function check(name, condition, detail = '') {
  results.push({ name, pass: Boolean(condition) });
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function headers(withToken = false) {
  return withToken && token ? { authorization: `Bearer ${token}` } : {};
}

async function get(path, withToken = false) {
  const response = await fetch(`${base}${path}`, { headers: headers(withToken) });
  const type = response.headers.get('content-type') || '';
  const body = type.includes('application/json') ? await response.json() : await response.text();
  return { status: response.status, body, type };
}

async function post(path, payload, withToken = false) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers(withToken) },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

try {
  // A visitor with no token sees the public corpus and nothing else.
  const health = await get('/api/health');
  const visitor = health.body;
  check('health answers without a token', health.status === 200 && visitor.ok === true);
  check('auth is on and names the public corpus', visitor.auth?.enabled === true && visitor.auth?.publicRead === corpusSlug,
    `publicRead=${visitor.auth?.publicRead}`);
  check('the public corpus is ready', visitor.ready === true && visitor.corpus?.slug === corpusSlug,
    `corpus=${visitor.corpus?.slug}`);
  check('a visitor sees only the public corpus',
    Array.isArray(visitor.corpora) && visitor.corpora.length === 1 && visitor.corpora[0].slug === corpusSlug,
    (visitor.corpora || []).map((corpus) => corpus.slug).join(' '));

  const corpus = await get(`/api/corpus?corpus=${encodeURIComponent(corpusSlug)}`);
  const documents = corpus.body?.documents || [];
  check('the public corpus reads without a token', corpus.status === 200 && corpus.body?.corpus?.slug === corpusSlug);
  check('the public corpus has documents and chunks', documents.length > 0 && corpus.body.stats.chunks > 0,
    `${documents.length} documents, ${corpus.body?.stats?.chunks} chunks`);

  // A citation link is ?corpus=<slug>&chunk=<id>. Follow it like a visitor.
  const firstDocument = documents[0];
  const document = await get(`/api/documents/${encodeURIComponent(firstDocument.id)}`);
  const firstChunk = document.body?.chunks?.[0];
  check('a public document reads without a token', document.status === 200 && document.body?.chunks?.length > 0);

  const chunk = await get(`/api/chunks/${encodeURIComponent(firstChunk.id)}`);
  const part = chunk.body?.chunk;
  const quoted = part ? chunk.body.document.text.slice(part.char_start, part.char_end).trim() : '';
  check('a citation target opens without a token', chunk.status === 200 && part?.id === firstChunk.id);
  check('the cited passage is the text the link names', quoted === part?.text.trim(),
    `chars ${part?.char_start}–${part?.char_end}`);
  check('a visitor sees no annotation', Array.isArray(chunk.body?.annotations) && chunk.body.annotations.length === 0);

  const page = await get(`/?corpus=${encodeURIComponent(corpusSlug)}&tab=corpus&chunk=${encodeURIComponent(firstChunk.id)}`);
  check('the citation link serves the app', page.status === 200 && page.type.includes('text/html') && page.body.includes('id="root"'));

  // A second corpus makes the scope test real: if public read ever widened,
  // these three requests would answer 200 instead of 404.
  if (privateSlug && token) {
    const hidden = await get(`/api/corpus?corpus=${encodeURIComponent(privateSlug)}`);
    check('a second corpus stays hidden from a visitor', hidden.status === 404, `status ${hidden.status}`);
    const privateCorpus = await get(`/api/corpus?corpus=${encodeURIComponent(privateSlug)}`, true);
    check('the token reads the second corpus', privateCorpus.status === 200);
    const privateDocument = await get(
      `/api/documents/${encodeURIComponent(privateCorpus.body?.documents?.[0]?.id || 'missing')}`,
    );
    check('a private document stays hidden from a visitor', privateDocument.status === 404);
    const privateDocumentFull = await get(
      `/api/documents/${encodeURIComponent(privateCorpus.body?.documents?.[0]?.id || 'missing')}`,
      true,
    );
    check('the token reads the private document', privateDocumentFull.status === 200);
    const privateChunk = await get(
      `/api/chunks/${encodeURIComponent(privateDocumentFull.body?.chunks?.[0]?.id || 'missing')}`,
    );
    check('a private citation target stays hidden from a visitor', privateChunk.status === 404);
    const adminCorpora = (await get('/api/health', true)).body?.corpora || [];
    check('the token sees every corpus', adminCorpora.length >= 2, `${adminCorpora.length} corpora`);
  } else if (privateSlug) {
    check('a private corpus needs a token', false, 'pass --token to run the private corpus checks');
  } else {
    check('another corpus stays hidden', (await get('/api/corpus?corpus=not-public')).status === 404);
  }

  // Writes stay closed.
  check('ask needs the token', (await post('/api/ask', { question, corpus: corpusSlug })).status === 401);
  check('a note needs the token', (await post('/api/annotations', { chunkId: firstChunk.id, body: 'visitor note' })).status === 401);

  if (!token) {
    console.log('skip  token checks: pass --token to run them');
  } else {
    const answer = await post('/api/ask', { question, corpus: corpusSlug }, true);
    const result = answer.body;
    check('a token answers a question', answer.status === 200 && result.notFound === false,
      `${result.citations?.length ?? 0} citations`);
    check('the answer cites passages', Array.isArray(result.citations) && result.citations.length > 0);

    let open = 0;
    let exact = 0;
    for (const citation of result.citations || []) {
      const target = await get(`/api/chunks/${encodeURIComponent(citation.chunkId)}`, true);
      if (target.status !== 200) continue;
      open += 1;
      if (target.body.chunk?.text.includes(citation.quote.slice(0, 40))) exact += 1;
    }
    check('every citation link opens its passage', open === (result.citations || []).length,
      `${open}/${result.citations?.length ?? 0}`);
    check('every citation quote is in that passage', exact === open, `${exact}/${open}`);

    const markers = [...String(result.answer || '').matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
    check('inline markers match the citation list',
      markers.length > 0 && markers.every((n) => n >= 1 && n <= (result.citations || []).length));

    const offTopic = await post('/api/ask', {
      question: 'what are the patent licensing royalties for cryptocurrency mining?',
      corpus: corpusSlug,
    }, true);
    check('an off-topic question is refused', offTopic.body?.notFound === true && offTopic.body?.citations?.length === 0);
  }

  const failed = results.filter((result) => !result.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
} catch (error) {
  console.error(`smoke:http failed: ${error.message}`);
  process.exitCode = 1;
}
