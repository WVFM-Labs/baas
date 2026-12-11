// Ingest: folder -> corpus. Extract, chunk, embed, then build citation edges
// across the whole corpus.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  DATA_DIR,
  DEFAULT_CORPUS_SLUG,
  PACK_ROOT,
  SAMPLE_DIR,
  float32ToBlob,
  tx,
} from './db.mjs';
import { aliasesFor, titleFromBlocks } from './aliases.mjs';
import { chunkDocument } from './chunker.mjs';
import { buildResolver, detectChunkCitations } from './citations.mjs';
import { extractFile, isSupported } from './extract/index.mjs';
import { getEmbedder } from './embedder.mjs';
import { indexTextFor } from './search.mjs';
import { shortHash } from './text.mjs';

function listFiles(folder) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  walk(folder);
  return out.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

function assertInsideDataRoots(folder) {
  const resolved = path.resolve(folder);
  const inside = [PACK_ROOT, DATA_DIR].some((root) => {
    const relative = path.relative(root, resolved);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  });
  if (!inside) {
    throw new Error(`Ingest folder must be inside ${PACK_ROOT} or ${DATA_DIR}`);
  }
  return resolved;
}

/**
 * @param {{db: import('node:sqlite').DatabaseSync, folder?: string, slug?: string,
 *          name?: string, description?: string}} options
 */
export async function ingestCorpus({
  db,
  folder = SAMPLE_DIR,
  slug = DEFAULT_CORPUS_SLUG,
  name,
  description,
  onProgress,
}) {
  const sourceDir = assertInsideDataRoots(folder);
  const files = listFiles(sourceDir).filter(isSupported);
  if (!files.length) throw new Error(`No supported files (.pdf, .docx, .md, .txt) in ${sourceDir}`);

  const embedder = await getEmbedder();
  const notes = [];
  const startedAt = new Date().toISOString();
  const corpusId = `cor_${shortHash(slug)}`;

  const prepared = [];
  let processed = 0;
  onProgress?.({ stage: 'extract', done: 0, total: files.length });
  for (const file of files) {
    const relative = path.relative(sourceDir, file);
    try {
      const extracted = await extractFile(file);
      const title = titleFromBlocks(extracted.blocks, path.basename(file));
      const chunks = chunkDocument(extracted);
      if (!chunks.length) throw new Error('No chunks produced');
      const vectors = await embedder.embed(
        chunks.map((chunk) => indexTextFor({ ...chunk, document_title: title })),
      );
      prepared.push({
        file,
        relative,
        extracted,
        title,
        chunks,
        vectors,
        sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
      });
    } catch (error) {
      notes.push(`skipped ${relative}: ${error.message}`);
    }
    processed += 1;
    onProgress?.({ stage: 'extract', done: processed, total: files.length });
  }
  if (!prepared.length) throw new Error('Every file failed extraction');
  onProgress?.({ stage: 'index', done: files.length, total: files.length });

  const summary = tx(db, () => {
    db.prepare('DELETE FROM corpora WHERE slug = ? OR id = ?').run(slug, corpusId);
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO corpora (id, slug, name, description, source_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(corpusId, slug, name || 'Legal demo corpus', description || '', sourceDir, now, now);

    let chunkCount = 0;
    let citationCount = 0;

    for (const [index, item] of prepared.entries()) {
      const docId = `doc_${shortHash(`${slug}:${item.relative}`)}`;
      const aliases = aliasesFor(item.title, path.basename(item.file));
      db.prepare(
        `INSERT INTO documents (id, corpus_id, ord, filename, rel_path, title, mime, page_count,
           char_count, sha256, text, aliases) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        docId,
        corpusId,
        index,
        path.basename(item.file),
        item.relative,
        item.title,
        item.extracted.mime,
        item.extracted.pageCount ?? null,
        item.extracted.text.length,
        item.sha256,
        item.extracted.text,
        JSON.stringify(aliases),
      );

      item.chunks.forEach((chunk, ordinal) => {
        const chunkId = `chk_${shortHash(`${docId}:${ordinal}`)}`;
        db.prepare(
          `INSERT INTO chunks (id, corpus_id, document_id, ord, text, section_label, section_number,
             clause_number, section_path, page_start, page_end, char_start, char_end)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          chunkId,
          corpusId,
          docId,
          ordinal,
          chunk.text,
          chunk.sectionLabel,
          chunk.sectionNumber,
          chunk.clauseNumber ?? null,
          chunk.sectionPath,
          chunk.pageStart,
          chunk.pageEnd,
          chunk.charStart,
          chunk.charEnd,
        );
        db.prepare('INSERT INTO chunk_vectors (chunk_id, model, dims, vector) VALUES (?, ?, ?, ?)').run(
          chunkId,
          embedder.name,
          embedder.dims,
          float32ToBlob(item.vectors[ordinal]),
        );
        chunkCount += 1;
      });
    }

    // Citation edges, second pass, because they resolve across documents.
    const documents = db.prepare('SELECT * FROM documents WHERE corpus_id = ?').all(corpusId);
    const chunks = db.prepare('SELECT * FROM chunks WHERE corpus_id = ? ORDER BY document_id, ord').all(corpusId);
    const resolver = buildResolver({ documents, chunks });
    const docById = new Map(documents.map((doc) => [doc.id, doc]));

    for (const chunk of chunks) {
      const sourceDoc = docById.get(chunk.document_id);
      const edges = detectChunkCitations({
        chunk,
        sourceDoc,
        resolver,
        docText: sourceDoc.text,
      });
      for (const edge of edges) {
        const edgeId = `cit_${shortHash(`${chunk.id}:${edge.kind}:${edge.char_start}`)}`;
        db.prepare(
          `INSERT OR IGNORE INTO citation_edges (id, corpus_id, source_document_id, source_chunk_id, raw,
             normalized, kind, label, char_start, char_end, target_document_id, target_chunk_id, resolved)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          edgeId,
          corpusId,
          chunk.document_id,
          chunk.id,
          edge.raw,
          edge.normalized,
          edge.kind,
          edge.label,
          edge.char_start,
          edge.char_end,
          edge.target_document_id ?? null,
          edge.target_chunk_id ?? null,
          edge.resolved ? 1 : 0,
        );
        citationCount += 1;
      }
    }

    db.prepare('UPDATE corpora SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), corpusId);
    db.prepare(
      `INSERT INTO ingest_runs (id, corpus_id, started_at, finished_at, source_path, documents, chunks, citations, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `run_${shortHash(startedAt + corpusId)}`,
      corpusId,
      startedAt,
      new Date().toISOString(),
      sourceDir,
      prepared.length,
      chunkCount,
      citationCount,
      JSON.stringify(notes),
    );

    return { corpusId, documents: prepared.length, chunks: chunkCount, citations: citationCount };
  });

  onProgress?.({ stage: 'done', done: files.length, total: files.length });
  return {
    ...summary,
    slug,
    source: sourceDir,
    embedder: { name: embedder.name, kind: embedder.kind, dims: embedder.dims },
    notes,
  };
}

export async function ensureSeedCorpus(db) {
  const existing = db.prepare('SELECT 1 AS ok FROM corpora LIMIT 1').get();
  if (existing) return { seeded: false };
  const result = await ingestCorpus({ db, folder: SAMPLE_DIR, slug: DEFAULT_CORPUS_SLUG });
  return { seeded: true, ...result };
}
