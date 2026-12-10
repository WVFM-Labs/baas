-- Legal pack: a small, readable version of the OpenContracts data model.
-- corpus -> documents -> chunks (section + page) -> citation edges -> annotations.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS corpora (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source_path TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id         TEXT PRIMARY KEY,
  corpus_id  TEXT NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
  ord        INTEGER NOT NULL,
  filename   TEXT NOT NULL,
  rel_path   TEXT NOT NULL,
  title      TEXT NOT NULL,
  mime       TEXT NOT NULL,
  page_count INTEGER,
  char_count INTEGER NOT NULL,
  sha256     TEXT NOT NULL,
  text       TEXT NOT NULL,
  aliases    TEXT NOT NULL DEFAULT '[]',
  UNIQUE (corpus_id, rel_path)
);

CREATE TABLE IF NOT EXISTS chunks (
  id             TEXT PRIMARY KEY,
  corpus_id      TEXT NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
  document_id    TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ord            INTEGER NOT NULL,
  text           TEXT NOT NULL,
  section_label  TEXT NOT NULL DEFAULT '',
  section_number TEXT,
  clause_number  TEXT,
  section_path   TEXT NOT NULL DEFAULT '',
  page_start     INTEGER,
  page_end       INTEGER,
  char_start     INTEGER NOT NULL,
  char_end       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_by_doc ON chunks(document_id, ord);
CREATE INDEX IF NOT EXISTS chunks_by_section ON chunks(corpus_id, section_number);
CREATE INDEX IF NOT EXISTS chunks_by_clause ON chunks(corpus_id, clause_number);

CREATE TABLE IF NOT EXISTS citation_edges (
  id                 TEXT PRIMARY KEY,
  corpus_id          TEXT NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
  source_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  source_chunk_id    TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  raw                TEXT NOT NULL,
  normalized         TEXT NOT NULL,
  kind               TEXT NOT NULL,
  label              TEXT NOT NULL,
  char_start         INTEGER NOT NULL,
  char_end           INTEGER NOT NULL,
  target_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  target_chunk_id    TEXT REFERENCES chunks(id) ON DELETE SET NULL,
  resolved           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS citations_by_source ON citation_edges(source_chunk_id);
CREATE INDEX IF NOT EXISTS citations_by_target ON citation_edges(target_chunk_id);

CREATE TABLE IF NOT EXISTS annotations (
  id         TEXT PRIMARY KEY,
  corpus_id  TEXT NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
  chunk_id   TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT 'note',
  body       TEXT NOT NULL,
  author     TEXT NOT NULL DEFAULT 'demo-user',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS annotations_by_chunk ON annotations(chunk_id);

CREATE TABLE IF NOT EXISTS chunk_vectors (
  chunk_id TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  model    TEXT NOT NULL,
  dims     INTEGER NOT NULL,
  vector   BLOB NOT NULL,
  PRIMARY KEY (chunk_id, model)
);

CREATE TABLE IF NOT EXISTS ingest_jobs (
  id          TEXT PRIMARY KEY,
  corpus_slug TEXT NOT NULL,
  status      TEXT NOT NULL,
  stage       TEXT NOT NULL DEFAULT '',
  progress    INTEGER NOT NULL DEFAULT 0,
  total_files INTEGER NOT NULL DEFAULT 0,
  done_files  INTEGER NOT NULL DEFAULT 0,
  error       TEXT,
  result      TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingest_runs (
  id           TEXT PRIMARY KEY,
  corpus_id    TEXT NOT NULL REFERENCES corpora(id) ON DELETE CASCADE,
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  source_path  TEXT NOT NULL,
  documents    INTEGER NOT NULL DEFAULT 0,
  chunks       INTEGER NOT NULL DEFAULT 0,
  citations    INTEGER NOT NULL DEFAULT 0,
  notes        TEXT NOT NULL DEFAULT '[]'
);
