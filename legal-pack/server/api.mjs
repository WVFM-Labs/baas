// JSON API. Every route is documented in CONTRACT.md; keep them in step.
import express from 'express';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { DEFAULT_CORPUS_SLUG, corpusExists, getCorpus } from '../lib/db.mjs';
import { requireToken } from '../lib/auth.mjs';
import {
  authEnabled,
  bearerToken,
  packToken,
  publicCorpusSlug,
  publicReadEnabled,
  seedEnabled,
  tokenMatches,
} from '../lib/deploy.mjs';
import { askQuestion } from '../lib/answer.mjs';
import { embedderInfo } from '../lib/embedder.mjs';
import { llmInfo } from '../lib/llm.mjs';
import { ensureSeedCorpus, ingestCorpus } from '../lib/ingest.mjs';
import { invalidateIndex, searchCorpus } from '../lib/search.mjs';
import { createMcpHandlers } from './mcp.mjs';
import { createJobQueue } from './jobs.mjs';
import {
  UploadError,
  createUploader,
  fileProblem,
  uploadDirectory,
  uploadLimits,
  uploadsRoot,
} from './uploads.mjs';

export function authInfo(env = process.env) {
  return {
    enabled: authEnabled(env),
    scheme: 'bearer',
    publicRead: publicReadEnabled(env) ? publicCorpusSlug(env) : null,
  };
}

function ok(res, payload) {
  res.set('Cache-Control', 'no-store');
  res.json(payload);
}

function fail(res, status, code, message) {
  res.status(status).json({ error: { code, message } });
}

function normaliseSlug(value, fallback) {
  const slug = String(value || '').trim().toLowerCase();
  if (!slug) return fallback;
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) {
    throw new UploadError(400, 'invalid_slug', 'Slug must be 2 to 41 characters: a-z, 0-9 and hyphen.');
  }
  return slug;
}

function corpusSummary(db, corpus, publicRead = false) {
  const documents = db
    .prepare(
      `SELECT d.id, d.title, d.filename, d.rel_path, d.mime, d.page_count, d.char_count, d.sha256,
         (SELECT COUNT(*) FROM chunks c WHERE c.document_id = d.id) AS chunks,
         (SELECT COUNT(*) FROM citation_edges e WHERE e.source_document_id = d.id) AS citations_out,
         (SELECT COUNT(*) FROM citation_edges e WHERE e.target_document_id = d.id) AS citations_in
       FROM documents d WHERE d.corpus_id = ? ORDER BY d.ord`,
    )
    .all(corpus.id);

  const edges = db
    .prepare(
      `SELECT e.id, e.kind, e.raw, e.label, e.resolved,
              e.source_document_id, sd.title AS source_title, sc.section_label AS source_section,
              e.source_chunk_id, e.target_document_id, td.title AS target_title,
              tc.section_label AS target_section
       FROM citation_edges e
       JOIN documents sd ON sd.id = e.source_document_id
       JOIN chunks sc ON sc.id = e.source_chunk_id
       LEFT JOIN documents td ON td.id = e.target_document_id
       LEFT JOIN chunks tc ON tc.id = e.target_chunk_id
       WHERE e.corpus_id = ?
       ORDER BY sd.ord, e.char_start LIMIT 500`,
    )
    .all(corpus.id);

  const chunkCount = db.prepare('SELECT COUNT(*) AS n FROM chunks WHERE corpus_id = ?').get(corpus.id).n;
  // The edge list is capped at 500, but the totals the UI shows must be exact.
  const edgeStats = db
    .prepare('SELECT COUNT(*) AS total, COALESCE(SUM(resolved), 0) AS resolved FROM citation_edges WHERE corpus_id = ?')
    .get(corpus.id);
  const byKind = Object.fromEntries(
    db
      .prepare('SELECT kind, COUNT(*) AS n FROM citation_edges WHERE corpus_id = ? GROUP BY kind')
      .all(corpus.id)
      .map((row) => [row.kind, row.n]),
  );

  return {
    corpus: {
      id: corpus.id,
      slug: corpus.slug,
      name: corpus.name,
      description: corpus.description,
      // A visitor never needs the server's filesystem layout.
      sourcePath: publicRead ? null : corpus.source_path,
      createdAt: corpus.created_at,
      updatedAt: corpus.updated_at,
    },
    documents,
    stats: {
      documents: documents.length,
      chunks: chunkCount,
      citations: edgeStats.total,
      resolved: edgeStats.resolved,
      byKind,
      pages: documents.reduce((sum, doc) => sum + (doc.page_count ?? 0), 0),
    },
    edges,
  };
}

export function createApi({ db, limits = uploadLimits(), uploadRoot = uploadsRoot() }) {
  const router = express.Router();
  const jobs = createJobQueue(db, { root: uploadRoot });
  const upload = createUploader(limits);
  router.use(express.json({ limit: '1mb' }));

  const requestAuthorized = (req) =>
    tokenMatches(packToken(), bearerToken(req.get('authorization') || ''));
  const publicCorpus = () => getCorpus(db, publicCorpusSlug());
  const isPublicCorpusId = (corpusId) => publicCorpus()?.id === corpusId;

  router.get('/health', async (req, res) => {
    if (seedEnabled() && !corpusExists(db)) await ensureSeedCorpus(db);
    const authorized = requestAuthorized(req);
    const restricted = authEnabled() && !authorized;
    const all = db.prepare('SELECT slug, name FROM corpora ORDER BY created_at').all();
    const corpora = restricted
      ? publicReadEnabled()
        ? all.filter((item) => item.slug === publicCorpusSlug())
        : []
      : all;
    const corpus = restricted
      ? publicReadEnabled()
        ? publicCorpus()
        : null
      : getCorpus(db, DEFAULT_CORPUS_SLUG) ?? getCorpus(db, null);
    const llm = llmInfo();
    const embedder = embedderInfo();
    ok(res, {
      ok: true,
      ready: Boolean(corpus),
      corpus: corpus ? { slug: corpus.slug, name: corpus.name, updatedAt: corpus.updated_at } : null,
      corpora,
      llm: { enabled: llm.enabled, model: llm.model, reason: llm.reason ?? null },
      embedder: { name: embedder.name, kind: embedder.kind, dims: embedder.dims },
      upload: {
        maxFileMb: Math.round(limits.maxFileBytes / 1048576),
        maxTotalMb: Math.round(limits.maxTotalBytes / 1048576),
        maxFiles: limits.maxFiles,
        extensions: limits.extensions,
      },
      auth: authInfo(),
    });
  });

  // A public deploy keeps citation links open, but only for the reviewed
  // public corpus. Search, ask, MCP, uploads and annotations stay behind the
  // token. A token is still checked first, so an admin can read every corpus.
  const readAccess = (req, res, next) => {
    if (requestAuthorized(req)) return next();
    // Express matches a route with an optional trailing slash. Normalize the
    // path here too, or /api/corpus/ needs a token while /api/corpus does not.
    const path = req.path.replace(/\/+$/, '') || '/';
    const isPublicRead =
      (req.method === 'GET' || req.method === 'HEAD') &&
      (path === '/corpus' || path.startsWith('/documents/') || path.startsWith('/chunks/'));
    if (publicReadEnabled() && isPublicRead) {
      req.publicRead = true;
      return next();
    }
    return requireToken(req, res, next);
  };

  router.use(readAccess);

  const resolveCorpus = (req, res) => {
    const requested = String(req.query.corpus || req.body?.corpus || '').trim();
    if (req.publicRead && requested && requested !== publicCorpusSlug()) {
      fail(res, 404, 'not_found', 'No public corpus with that slug.');
      return null;
    }
    // An explicit slug must exist. Only an omitted slug falls back to the
    // default corpus, so a typo cannot silently answer from another corpus.
    const corpus = requested
      ? getCorpus(db, requested)
      : req.publicRead
        ? publicCorpus()
        : getCorpus(db, DEFAULT_CORPUS_SLUG) ?? getCorpus(db, null);
    if (!corpus) {
      if (requested) fail(res, 404, 'not_found', `No corpus with slug "${requested}".`);
      else if (req.publicRead) fail(res, 404, 'no_corpus', 'The public corpus is not loaded.');
      else fail(res, 404, 'no_corpus', 'No corpus is loaded. Run npm run ingest.');
      return null;
    }
    return corpus;
  };

  router.get('/corpus', (req, res) => {
    const corpus = resolveCorpus(req, res);
    if (corpus) ok(res, corpusSummary(db, corpus, Boolean(req.publicRead)));
  });

  router.post('/search', async (req, res) => {
    const query = String(req.body?.query || req.body?.q || '').trim();
    if (!query) return fail(res, 400, 'missing_query', 'Body must include "query".');
    const corpus = resolveCorpus(req, res);
    if (!corpus) return;
    const k = Math.min(Math.max(Number(req.body?.k) || 6, 1), 12);
    const result = await searchCorpus({ db, corpus, query, k });
    return ok(res, {
      query,
      corpus: { slug: corpus.slug, name: corpus.name },
      embedder: result.embedder,
      abstained: result.abstained,
      coverage: result.coverage,
      missing: result.missing,
      passages: result.passages,
    });
  });

  router.post('/ask', async (req, res) => {
    const question = String(req.body?.question || req.body?.query || '').trim();
    if (!question) return fail(res, 400, 'missing_question', 'Body must include "question".');
    const corpus = resolveCorpus(req, res);
    if (!corpus) return;
    const k = Math.min(Math.max(Number(req.body?.k) || 6, 1), 12);
    ok(res, await askQuestion({ db, corpus, question, k }));
  });

  router.get('/documents/:id', (req, res) => {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(req.params.id);
    if (!doc) return fail(res, 404, 'not_found', 'No document with that id.');
    if (req.publicRead && !isPublicCorpusId(doc.corpus_id)) {
      return fail(res, 404, 'not_found', 'No document with that id.');
    }
    const chunks = db
      .prepare('SELECT id, ord, section_label, section_number, section_path, page_start, page_end, char_start, char_end, text FROM chunks WHERE document_id = ? ORDER BY ord')
      .all(doc.id);
    const edges = db
      .prepare(
        `SELECT e.id, e.kind, e.raw, e.label, e.resolved, e.source_chunk_id, e.target_document_id, e.target_chunk_id
         FROM citation_edges e WHERE e.source_document_id = ? ORDER BY e.char_start`,
      )
      .all(doc.id);
    return ok(res, { document: { ...doc, aliases: JSON.parse(doc.aliases || '[]') }, chunks, edges });
  });

  router.get('/chunks/:id', (req, res) => {
    const chunk = db.prepare('SELECT * FROM chunks WHERE id = ?').get(req.params.id);
    if (!chunk) return fail(res, 404, 'not_found', 'No chunk with that id.');
    if (req.publicRead && !isPublicCorpusId(chunk.corpus_id)) {
      return fail(res, 404, 'not_found', 'No chunk with that id.');
    }
    const document = db.prepare('SELECT * FROM documents WHERE id = ?').get(chunk.document_id);
    const outgoing = db
      .prepare(
        `SELECT e.*, td.title AS target_title, tc.section_label AS target_section
         FROM citation_edges e LEFT JOIN documents td ON td.id = e.target_document_id
         LEFT JOIN chunks tc ON tc.id = e.target_chunk_id
         WHERE e.source_chunk_id = ? ORDER BY e.char_start`,
      )
      .all(chunk.id);
    const incoming = db
      .prepare(
        `SELECT e.*, sd.title AS source_title, sc.section_label AS source_section, sc.clause_number AS source_clause
         FROM citation_edges e JOIN documents sd ON sd.id = e.source_document_id
         JOIN chunks sc ON sc.id = e.source_chunk_id
         WHERE e.target_chunk_id = ? ORDER BY e.char_start`,
      )
      .all(chunk.id);
    const annotations = req.publicRead
      ? []
      : db
          .prepare('SELECT * FROM annotations WHERE chunk_id = ? ORDER BY created_at')
          .all(chunk.id);
    return ok(res, { chunk, document: { ...document, aliases: JSON.parse(document.aliases || '[]') }, outgoing, incoming, annotations });
  });

  router.get('/annotations', (req, res) => {
    const chunkId = String(req.query.chunkId || '');
    if (!chunkId) return fail(res, 400, 'missing_chunk', 'Query must include chunkId.');
    return ok(res, {
      annotations: db.prepare('SELECT * FROM annotations WHERE chunk_id = ? ORDER BY created_at').all(chunkId),
    });
  });

  router.post('/annotations', (req, res) => {
    const chunkId = String(req.body?.chunkId || '');
    const body = String(req.body?.body || '').trim();
    if (!chunkId || !body) return fail(res, 400, 'invalid_annotation', 'Body needs chunkId and body.');
    const chunk = db.prepare('SELECT id, corpus_id FROM chunks WHERE id = ?').get(chunkId);
    if (!chunk) return fail(res, 404, 'not_found', 'No chunk with that id.');
    const annotation = {
      id: `ann_${randomUUID().slice(0, 8)}`,
      corpus_id: chunk.corpus_id,
      chunk_id: chunk.id,
      kind: ['note', 'highlight', 'citation_check'].includes(req.body?.kind) ? req.body.kind : 'note',
      body,
      author: String(req.body?.author || 'demo-user').slice(0, 60),
      created_at: new Date().toISOString(),
    };
    db.prepare(
      'INSERT INTO annotations (id, corpus_id, chunk_id, kind, body, author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(annotation.id, annotation.corpus_id, annotation.chunk_id, annotation.kind, annotation.body, annotation.author, annotation.created_at);
    return ok(res, { annotation });
  });

  router.post('/ingest', async (req, res) => {
    try {
      const result = await ingestCorpus({
        db,
        folder: req.body?.folder,
        slug: req.body?.slug || DEFAULT_CORPUS_SLUG,
        name: req.body?.name,
        description: req.body?.description,
      });
      invalidateIndex();
      return ok(res, result);
    } catch (error) {
      return fail(res, 400, 'ingest_failed', error.message);
    }
  });

  // Upload files, then poll the job. The folder under data/uploads is removed
  // when the job ends; the document text lives in the database.
  router.post(
    '/documents',
    (req, res, next) => {
      req.uploadDir = uploadDirectory(`up_${randomUUID().slice(0, 8)}`, uploadRoot);
      mkdirSync(req.uploadDir, { recursive: true });
      upload(req, res, (error) => {
        if (!error) return next();
        rmSync(req.uploadDir, { recursive: true, force: true });
        if (error instanceof UploadError) return fail(res, error.status, error.code, error.message);
        if (error.code === 'LIMIT_FILE_SIZE') {
          return fail(res, 413, 'file_too_large', `Each file must be at most ${Math.round(limits.maxFileBytes / 1048576)} MB.`);
        }
        if (error.code === 'LIMIT_FILE_COUNT') {
          return fail(res, 400, 'too_many_files', `Send at most ${limits.maxFiles} files per request.`);
        }
        if (error.code === 'LIMIT_UNEXPECTED_FILE') {
          return fail(res, 400, 'unexpected_field', 'Send files in the "files" field.');
        }
        return fail(res, 400, 'upload_failed', error.message);
      });
    },
    (req, res) => {
      const files = Array.isArray(req.files) ? req.files : [];
      const discard = () => rmSync(req.uploadDir, { recursive: true, force: true });

      if (!files.length) {
        discard();
        return fail(res, 400, 'no_files', 'Send one or more files in the "files" field.');
      }
      const total = files.reduce((sum, file) => sum + file.size, 0);
      if (total > limits.maxTotalBytes) {
        discard();
        return fail(res, 413, 'request_too_large', `Total upload must be at most ${Math.round(limits.maxTotalBytes / 1048576)} MB.`);
      }
      for (const file of files) {
        const problem = fileProblem(file);
        if (problem) {
          discard();
          return fail(res, 415, 'invalid_file', `${file.originalname}: ${problem}`);
        }
      }

      let slug;
      try {
        slug = normaliseSlug(req.body?.slug, 'legal-upload');
      } catch (error) {
        discard();
        return fail(res, error.status ?? 400, error.code ?? 'invalid_slug', error.message);
      }

      let id;
      try {
        id = jobs.enqueue({
          folder: req.uploadDir,
          slug,
          name: String(req.body?.name || 'Uploaded documents').slice(0, 120),
          description: String(req.body?.description || '').slice(0, 300),
          fileCount: files.length,
          cleanup: true,
        });
      } catch (error) {
        discard();
        throw error;
      }
      res.set('Cache-Control', 'no-store');
      return res.status(202).json({ job: jobs.get(id), poll: `/api/jobs/${id}` });
    },
  );

  router.get('/jobs', (req, res) => {
    ok(res, { jobs: jobs.list(Number(req.query.limit) || 20) });
  });

  router.get('/jobs/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return fail(res, 404, 'not_found', 'No job with that id.');
    return ok(res, { job });
  });

  const mcp = createMcpHandlers(db, { uiUrl: process.env.LEGAL_PACK_UI_URL });
  router.get('/mcp', (_req, res) => ok(res, mcp.card));
  router.post('/mcp', async (req, res) => {
    const response = await mcp.handle(req.body);
    if (response === null) return res.status(204).end();
    return ok(res, response);
  });

  router.use((error, _req, res, _next) => {
    fail(res, 500, 'server_error', error.message);
  });

  return router;
}
