// Upload path: POST /api/documents takes files, a job runs the ingest, and the
// job is polled with GET /api/jobs/:id. Folder ingest must still work.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PACK_ROOT, SAMPLE_DIR, openDb } from '../lib/db.mjs';
import { createApi } from '../server/api.mjs';
import { createJobQueue } from '../server/jobs.mjs';

const LIMITS = {
  maxFileBytes: 2 * 1024 * 1024,
  maxTotalBytes: 3 * 1024 * 1024,
  maxFiles: 5,
  extensions: ['.pdf', '.docx', '.md', '.markdown', '.txt'],
};
const UPLOAD_ROOT = path.join(PACK_ROOT, 'data', 'uploads-test');

let db;
let server;
let base;
let tmp;

before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'legal-pack-upload-'));
  db = openDb(path.join(tmp, 'test.sqlite'));
  const app = express();
  app.use('/api', createApi({ db, limits: LIMITS, uploadRoot: UPLOAD_ROOT }));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(tmp, { recursive: true, force: true });
  rmSync(UPLOAD_ROOT, { recursive: true, force: true });
});

async function waitForJob(id, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { job } = await (await fetch(`${base}/api/jobs/${id}`)).json();
    if (job.status === 'done' || job.status === 'failed') return job;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`job ${id} did not finish`);
}

function form(fields) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  return body;
}

test('a file with a type that is not allowed is rejected', async () => {
  const body = form({ slug: 'upload-test' });
  body.append('files', new Blob([Buffer.from('MZ\0\0binary')], { type: 'application/octet-stream' }), 'tool.exe');
  const res = await fetch(`${base}/api/documents`, { method: 'POST', body });
  assert.equal(res.status, 415);
  const payload = await res.json();
  assert.equal(payload.error.code, 'unsupported_type');
  assert.equal((await (await fetch(`${base}/api/jobs`)).json()).jobs.length, 0, 'no job is created');
  assert.equal(readdirSync(UPLOAD_ROOT).length, 0, 'no upload folder is left behind');
});

test('a text file renamed to .pdf is rejected', async () => {
  const body = form({ slug: 'upload-test' });
  body.append('files', new Blob([Buffer.from('not a pdf at all')], { type: 'application/pdf' }), 'fake.pdf');
  const res = await fetch(`${base}/api/documents`, { method: 'POST', body });
  assert.equal(res.status, 415);
  const payload = await res.json();
  assert.equal(payload.error.code, 'invalid_file');
  assert.match(payload.error.message, /PDF header/);
});

test('a slug with bad characters is rejected', async () => {
  const body = form({ slug: 'Bad Slug!' });
  body.append('files', new Blob([Buffer.from('# Note\n')]), 'note.md');
  const res = await fetch(`${base}/api/documents`, { method: 'POST', body });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'invalid_slug');
  assert.equal(readdirSync(UPLOAD_ROOT).length, 0, 'no upload folder is left behind');
  assert.equal((await (await fetch(`${base}/api/jobs`)).json()).jobs.length, 0, 'no job is created');
});

test('a file over the size limit is rejected', async () => {
  const body = form({ slug: 'upload-test' });
  body.append('files', new Blob([Buffer.alloc(LIMITS.maxFileBytes + 1024)]), 'big.pdf');
  const res = await fetch(`${base}/api/documents`, { method: 'POST', body });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error.code, 'file_too_large');
  assert.equal(readdirSync(UPLOAD_ROOT).length, 0, 'no upload folder is left behind');
});

test('a request over the total size limit is rejected', async () => {
  const chunk = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(Math.floor(1.8 * 1024 * 1024))]);
  const body = form({ slug: 'upload-test' });
  body.append('files', new Blob([chunk]), 'a.pdf');
  body.append('files', new Blob([chunk]), 'b.pdf');
  const res = await fetch(`${base}/api/documents`, { method: 'POST', body });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error.code, 'request_too_large');
  assert.equal(readdirSync(UPLOAD_ROOT).length, 0, 'no upload folder is left behind');
});

test('an upload returns a job id, and polling reaches done', async () => {
  const pdf = readFileSync(path.join(SAMPLE_DIR, '01-master-services-agreement.pdf'));
  const body = form({ slug: 'upload-test', name: 'Uploaded MSA' });
  body.append('files', new Blob([pdf], { type: 'application/pdf' }), 'master-services-agreement.pdf');
  body.append('files', new Blob([Buffer.from('# Rent schedule\n\nRent is due on the first day.\n')], { type: 'text/markdown' }), 'rent.md');

  const res = await fetch(`${base}/api/documents`, { method: 'POST', body });
  assert.equal(res.status, 202);
  const created = await res.json();
  assert.match(created.job.id, /^job_/);
  assert.equal(created.job.status, 'queued');
  assert.equal(created.job.files, 2, 'the file count is known before the job runs');
  assert.equal(created.poll, `/api/jobs/${created.job.id}`);

  const job = await waitForJob(created.job.id);
  assert.equal(job.status, 'done', job.error ?? '');
  assert.equal(job.progress, 100);
  assert.equal(job.files, 2);
  assert.equal(job.processed, 2);
  assert.equal(job.result.documents, 2);
  assert.equal(job.corpus, 'upload-test');
  assert.equal(readdirSync(UPLOAD_ROOT).length, 0, 'the upload folder is removed when the job ends');

  const corpus = await (await fetch(`${base}/api/corpus?corpus=upload-test`)).json();
  assert.equal(corpus.corpus.slug, 'upload-test');
  assert.equal(corpus.stats.documents, 2);
  assert.ok(corpus.stats.chunks > 10);
});

test('a file that fails extraction fails the job, keeps the old corpus, and leaves no folder', async () => {
  const body = form({ slug: 'upload-test' });
  body.append('files', new Blob([Buffer.from('%PDF-1.4\nnot really a pdf\n')], { type: 'application/pdf' }), 'broken.pdf');
  const res = await fetch(`${base}/api/documents`, { method: 'POST', body });
  assert.equal(res.status, 202);

  const { job } = await res.json();
  const failed = await waitForJob(job.id);
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /failed extraction|No chunks/i);
  assert.equal(failed.result, null);
  assert.equal(readdirSync(UPLOAD_ROOT).length, 0, 'the upload folder is removed after a failure');

  const corpus = await (await fetch(`${base}/api/corpus?corpus=upload-test`)).json();
  assert.equal(corpus.stats.documents, 2, 'the corpus from the earlier upload is untouched');
});

test('folder ingest still works', async () => {
  const res = await fetch(`${base}/api/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ folder: SAMPLE_DIR, slug: 'folder-test' }),
  });
  assert.equal(res.status, 200);
  const result = await res.json();
  assert.equal(result.documents, 5);
  assert.equal(result.slug, 'folder-test');

  const corpus = await (await fetch(`${base}/api/corpus?corpus=folder-test`)).json();
  assert.equal(corpus.stats.documents, 5);
});

test('a restart marks unfinished jobs failed and clears their files', async () => {
  const leftover = path.join(UPLOAD_ROOT, 'up_stale');
  mkdirSync(leftover, { recursive: true });
  writeFileSync(path.join(leftover, 'note.md'), '# Note\n');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO ingest_jobs (id, corpus_slug, status, stage, progress, total_files, done_files, created_at, updated_at)
     VALUES ('job_stale0001', 'upload-test', 'running', 'extract', 10, 1, 0, ?, ?)`,
  ).run(now, now);

  createJobQueue(db, { root: UPLOAD_ROOT });

  const row = db.prepare("SELECT status, stage, error FROM ingest_jobs WHERE id = 'job_stale0001'").get();
  assert.equal(row.status, 'failed');
  assert.equal(row.stage, 'failed');
  assert.match(row.error, /restarted/i);
  assert.equal(existsSync(UPLOAD_ROOT), false, 'leftover upload files are removed');
});
