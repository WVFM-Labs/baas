// SQLite access. Uses node:sqlite (built into Node 22.5+), so the app needs no
// native build step and works with no network.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACK_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const SAMPLE_DIR = path.join(PACK_ROOT, 'sample-corpus');

// A public deploy mounts one persistent disk and points this at it. The
// database and uploads then survive a container restart together.
export function dataDir(env = process.env) {
  const configured = env.LEGAL_PACK_DATA_DIR?.trim();
  return configured ? path.resolve(PACK_ROOT, configured) : path.join(PACK_ROOT, 'data');
}

export function dbPath(env = process.env) {
  const configured = env.LEGAL_PACK_DB?.trim();
  return configured ? path.resolve(PACK_ROOT, configured) : path.join(dataDir(env), 'legal-pack.sqlite');
}

export const DATA_DIR = dataDir();
export const DB_PATH = dbPath();
export const DEFAULT_CORPUS_SLUG = 'legal-demo';

let cached = null;

export function openDb(file = DB_PATH) {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(readFileSync(path.join(PACK_ROOT, 'lib', 'schema.sql'), 'utf8'));
  migrate(db);
  return db;
}

// Small forward-only migrations for databases created by an earlier version.
function migrate(db) {
  const columns = db.prepare('PRAGMA table_info(chunks)').all().map((column) => column.name);
  if (!columns.includes('clause_number')) {
    db.exec('ALTER TABLE chunks ADD COLUMN clause_number TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS chunks_by_clause ON chunks(corpus_id, clause_number)');
  }
}

export function getDb() {
  if (!cached) cached = openDb();
  return cached;
}

export function getCorpus(db, slugOrId) {
  if (!slugOrId) {
    return db.prepare('SELECT * FROM corpora ORDER BY created_at LIMIT 1').get() ?? null;
  }
  return (
    db.prepare('SELECT * FROM corpora WHERE slug = ?').get(slugOrId) ??
    db.prepare('SELECT * FROM corpora WHERE id = ?').get(slugOrId) ??
    null
  );
}

export function corpusExists(db) {
  return Boolean(db.prepare('SELECT 1 AS ok FROM corpora LIMIT 1').get());
}

export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function float32ToBlob(vector) {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function blobToFloat32(blob) {
  const buffer = Buffer.from(blob);
  return new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
}
