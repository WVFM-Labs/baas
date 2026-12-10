// Hybrid retrieval: BM25 over stemmed terms plus local embeddings, then MMR to
// keep the passage set diverse. The abstain gate is what stops invented answers.

import { cosine, getEmbedder, localEmbed } from './embedder.mjs';
import { blobToFloat32 } from './db.mjs';
import { indexTerms, queryTerms, splitSentences, squash, stem } from './text.mjs';

const K1 = 1.2;
const B = 0.75;

export function indexTextFor(chunk) {
  return squash(`${chunk.section_path || ''} ${chunk.section_label || ''} ${chunk.document_title || ''} ${chunk.text}`);
}

/** One passage shape for retrieval results and graph-added passages. */
export function passageFromRow(row, extra = {}) {
  return {
    chunkId: row.id,
    documentId: row.document_id,
    documentTitle: row.document_title,
    filename: row.filename,
    section: row.section_label || '',
    sectionNumber: row.section_number || null,
    clauseNumber: row.clause_number || null,
    sectionPath: row.section_path || '',
    pageStart: row.page_start,
    pageEnd: row.page_end,
    text: row.text,
    charStart: row.char_start,
    charEnd: row.char_end,
    score: 0,
    lexical: 0,
    vectorScore: 0,
    ...extra,
  };
}

const cache = new Map();

export function invalidateIndex() {
  cache.clear();
}

function loadIndex(db, corpusId, embedderName) {
  const key = `${corpusId}:${embedderName}:${db.prepare('SELECT COUNT(*) AS n FROM chunks WHERE corpus_id = ?').get(corpusId).n}`;
  if (cache.has(key)) return cache.get(key);

  const rows = db
    .prepare(
      `SELECT c.*, d.title AS document_title, d.filename
       FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.corpus_id = ? ORDER BY d.ord, c.ord`,
    )
    .all(corpusId);

  const vectorRows = new Map(
    db
      .prepare(
        `SELECT v.chunk_id, v.vector FROM chunk_vectors v
         JOIN chunks c ON c.id = v.chunk_id WHERE c.corpus_id = ? AND v.model = ?`,
      )
      .all(corpusId, embedderName)
      .map((row) => [row.chunk_id, blobToFloat32(row.vector)]),
  );

  const df = new Map();
  let totalLength = 0;
  const docs = rows.map((row) => {
    const terms = indexTerms(indexTextFor(row));
    const length = [...terms.values()].reduce((sum, count) => sum + count, 0);
    totalLength += length;
    for (const term of terms.keys()) df.set(term, (df.get(term) ?? 0) + 1);
    return {
      ...row,
      terms,
      length,
      sectionTerms: indexTerms(`${row.section_path} ${row.section_label}`),
      vector: vectorRows.get(row.id) ?? localEmbed(indexTextFor(row)),
    };
  });

  const index = { docs, df, avgLength: totalLength / Math.max(docs.length, 1) };
  cache.set(key, index);
  return index;
}

function bm25(index, doc, weights) {
  let score = 0;
  const total = index.docs.length;
  for (const [term, weight] of weights) {
    const tf = doc.terms.get(term);
    if (!tf) continue;
    const docFreq = index.df.get(term) ?? 1;
    const idf = Math.log(1 + (total - docFreq + 0.5) / (docFreq + 0.5));
    const norm = tf + K1 * (1 - B + (B * doc.length) / (index.avgLength || 1));
    let termScore = (weight * idf * (tf * (K1 + 1))) / norm;
    if (doc.sectionTerms.has(term)) termScore += 0.3 * weight * idf;
    score += termScore;
  }
  return score;
}

/**
 * @returns {Promise<{passages: Array, abstained: boolean, coverage: number,
 *   missing: string[], embedder: string}>}
 */
export async function searchCorpus({ db, corpus, query, k = 6 }) {
  const embedder = await getEmbedder();
  const index = loadIndex(db, corpus.id, embedder.name);
  const { terms, content } = queryTerms(query);
  const queryVector = (await embedder.embed([query]))[0];

  if (!terms.size || !index.docs.length) {
    return { passages: [], abstained: true, coverage: 0, missing: content, embedder: embedder.name };
  }

  const scored = index.docs.map((doc) => {
    const lexical = bm25(index, doc, terms);
    const vector = Math.max(0, cosine(queryVector, doc.vector));
    return { doc, lexical, vector };
  });
  const maxLexical = Math.max(...scored.map((item) => item.lexical), 0.0001);

  for (const item of scored) {
    item.score = 0.62 * (item.lexical / maxLexical) + 0.38 * item.vector;
  }
  scored.sort((a, b) => b.score - a.score);

  const candidates = scored.slice(0, Math.min(30, scored.length));
  const selected = [];
  const contentTerms = [...new Set(content.map(stem))];

  while (selected.length < k && candidates.length) {
    let bestIndex = 0;
    let bestValue = -Infinity;
    candidates.forEach((candidate, position) => {
      const similarity = selected.length
        ? Math.max(...selected.map((chosen) => cosine(candidate.doc.vector, chosen.doc.vector)))
        : 0;
      const sameDoc = selected.filter((chosen) => chosen.doc.document_id === candidate.doc.document_id).length;
      const diversityPenalty = sameDoc >= 2 ? 0.16 * sameDoc : 0;
      const value = 0.74 * candidate.score - 0.26 * similarity - diversityPenalty;
      if (value > bestValue) {
        bestValue = value;
        bestIndex = position;
      }
    });
    selected.push(candidates.splice(bestIndex, 1)[0]);
  }

  const passages = selected.map((item) =>
    passageFromRow(item.doc, {
      score: Number(item.score.toFixed(4)),
      lexical: Number(item.lexical.toFixed(4)),
      vectorScore: Number(item.vector.toFixed(4)),
    }),
  );

  const topText = passages.slice(0, 4).map((passage) => `${passage.sectionPath} ${passage.text}`).join(' ');
  const missing = contentTerms.filter((term) => {
    const words = new Set(indexTerms(topText).keys());
    return !words.has(term) && !words.has(`${term}s`);
  });
  const coverage = contentTerms.length ? (contentTerms.length - missing.length) / contentTerms.length : 0;
  const best = passages[0]?.score ?? 0;
  const abstained = !passages.length || coverage < 0.6 || best < 0.3;

  return {
    passages,
    abstained,
    coverage: Number(coverage.toFixed(2)),
    missing,
    embedder: embedder.name,
  };
}

/** Best supporting sentence from a passage, for quoted (retrieval-only) answers. */
export function bestSentence(passage, terms) {
  const sentences = splitSentences(passage.text).filter((sentence) => sentence.length >= 40);
  if (!sentences.length) return { sentence: passage.text, score: 0, hits: 0 };
  let best = { sentence: sentences[0], score: 0, hits: 0 };
  for (const sentence of sentences) {
    const words = indexTerms(sentence);
    let hits = 0;
    for (const term of terms) if (words.has(term)) hits += 1;
    const score = hits + Math.min(sentence.length, 400) / 4000;
    if (score > best.score) best = { sentence, score, hits };
  }
  return best;
}
