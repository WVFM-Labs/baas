// In-process ingest queue. One job runs at a time, so two uploads to the same
// corpus cannot replace each other halfway.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { ingestCorpus } from '../lib/ingest.mjs';
import { invalidateIndex } from '../lib/search.mjs';
import { uploadsRoot } from './uploads.mjs';

export function createJobQueue(db, { root = uploadsRoot() } = {}) {
  const queue = [];
  let running = false;

  // A restart cannot resume a job. Clear its files and stop it lying in the
  // list as "running" for ever.
  rmSync(root, { recursive: true, force: true });
  db.prepare(
    `UPDATE ingest_jobs SET status = 'failed', stage = 'failed', error = ?, updated_at = ?
     WHERE status IN ('queued', 'running')`,
  ).run('Server restarted before this job finished. Upload the files again.', new Date().toISOString());

  const update = (id, fields) => {
    const sets = [];
    const values = [];
    for (const [key, value] of Object.entries(fields)) {
      sets.push(`${key} = ?`);
      values.push(value);
    }
    sets.push('updated_at = ?');
    values.push(new Date().toISOString());
    db.prepare(`UPDATE ingest_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  };

  const progress = (id, { stage, done, total }) => {
    const percent = stage === 'done' ? 100 : stage === 'index' ? 90 : Math.round((done / Math.max(total, 1)) * 80);
    try {
      update(id, { stage, progress: percent, done_files: done, total_files: total });
    } catch {
      // Progress is best effort; it must not fail a good ingest.
    }
  };

  async function run() {
    if (running) return;
    const job = queue.shift();
    if (!job) return;
    running = true;

    try {
      update(job.id, { status: 'running', stage: 'extract' });
      const result = await ingestCorpus({
        db,
        folder: job.folder,
        slug: job.slug,
        name: job.name,
        description: job.description,
        onProgress: (event) => progress(job.id, event),
      });
      invalidateIndex();
      update(job.id, { status: 'done', stage: 'done', progress: 100, result: JSON.stringify(result) });
    } catch (error) {
      try {
        update(job.id, { status: 'failed', stage: 'failed', error: error.message });
      } catch {
        // The database is the only thing that can fail here; keep the queue alive.
      }
    } finally {
      if (job.cleanup) {
        try {
          rmSync(job.folder, { recursive: true, force: true });
        } catch {
          // A locked file must not stop the next job.
        }
      }
      running = false;
      if (queue.length) setImmediate(run);
    }
  }

  const shape = (row) => ({
    id: row.id,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    files: row.total_files,
    processed: row.done_files,
    corpus: row.corpus_slug,
    error: row.error ?? null,
    result: row.result ? JSON.parse(row.result) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

  return {
    enqueue({ folder, slug, name, description, fileCount = 0, cleanup = false }) {
      const id = `job_${randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO ingest_jobs (id, corpus_slug, status, stage, progress, total_files, done_files, created_at, updated_at)
         VALUES (?, ?, 'queued', 'queued', 0, ?, 0, ?, ?)`,
      ).run(id, slug, fileCount, now, now);
      queue.push({ id, folder, slug, name, description, cleanup });
      setImmediate(run);
      return id;
    },
    get(id) {
      const row = db.prepare('SELECT * FROM ingest_jobs WHERE id = ?').get(id);
      return row ? shape(row) : null;
    },
    list(limit = 20) {
      const size = Math.max(1, Math.min(Number(limit) || 20, 50));
      return db.prepare('SELECT * FROM ingest_jobs ORDER BY created_at DESC LIMIT ?').all(size).map(shape);
    },
  };
}
