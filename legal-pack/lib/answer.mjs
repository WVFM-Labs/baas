// Answer composition. Two modes:
//   retrieval - verbatim sentences from the retrieved passages, no model
//   llm       - model prose, but every citation marker is checked against the
//               passage set and unsupported sentences are removed
// Both modes refuse to answer when the corpus does not cover the question.

import { chat, llmInfo } from './llm.mjs';
import { bestSentence, passageFromRow, searchCorpus } from './search.mjs';
import { indexTerms, queryTerms, splitSentences, squash, stem, truncate } from './text.mjs';

const SYSTEM_PROMPT = `You are a legal document assistant. You answer only from the numbered passages given to you.

Rules:
1. Use only the passages in the user message. Do not use outside knowledge, and do not guess.
2. Put a citation marker after every factual sentence, like [2]. Use only markers that appear in the passage list.
3. When the question asks what a document requires, quote its exact words in quotation marks.
4. If the passages do not answer the question, reply with exactly: NOT_IN_CORPUS
5. Never invent a section number, date, party name or citation marker.
Answer in at most 180 words, as short paragraphs. Name each document as it is named in the passages.`;

function sectionRef(passage) {
  if (passage.clauseNumber) return `§ ${passage.clauseNumber}`;
  if (passage.section) return passage.section;
  if (passage.sectionNumber) return `§ ${passage.sectionNumber}`;
  return 'Document';
}

/** A verbatim passage sentence, trimmed the same way in both answer modes. */
function passageQuote(passage, terms) {
  const { sentence, hits } = bestSentence(passage, terms);
  return {
    quote: truncate(squash(sentence).replace(/^\d+(?:\.\d+)*[.)]?\s+/, ''), 420),
    hits,
  };
}

function citationFor(number, passage, quote) {
  return {
    n: number,
    chunkId: passage.chunkId,
    documentId: passage.documentId,
    documentTitle: passage.documentTitle,
    section: passage.section,
    sectionNumber: passage.sectionNumber,
    clauseNumber: passage.clauseNumber,
    pageStart: passage.pageStart,
    pageEnd: passage.pageEnd,
    quote,
    charStart: passage.charStart,
    charEnd: passage.charEnd,
    score: passage.score,
  };
}

/** Quoted answer: every line is verbatim corpus text plus one citation. */
function composeQuoted(question, passages, related, extras = []) {
  const { content } = queryTerms(question);
  const terms = new Set(content.map(stem));
  const lines = [];
  const citations = [];
  const perDocument = new Map();
  const seen = new Set();
  const contentTerms = [...terms];

  const add = (passage) => {
    const used = perDocument.get(passage.documentId) ?? 0;
    if (used >= 2) return false;
    const { quote, hits } = passageQuote(passage, terms);
    if (hits < 1) return false;
    if (seen.has(quote)) return false;
    seen.add(quote);
    perDocument.set(passage.documentId, used + 1);
    const number = citations.length + 1;
    citations.push(citationFor(number, passage, quote));
    lines.push(`**${passage.documentTitle}** · ${sectionRef(passage)} — "${quote}" [${number}]`);
    return true;
  };

  // Keep one slot for a passage that the citation graph adds in the second pass.
  for (const [index, passage] of passages.entries()) {
    if (citations.length >= 4) break;
    const used = perDocument.get(passage.documentId) ?? 0;
    if (used >= 2) continue;
    // Answer only from passages that carry at least half of the question's
    // content terms. Retrieval can be broad; the quoted answer must be tight.
    if (index > 0 && contentTerms.length) {
      const passageTerms = indexTerms(passage.text);
      const present = contentTerms.filter((term) => passageTerms.has(term)).length;
      if (present / contentTerms.length < 0.5) continue;
    }
    add(passage);
  }

  // Second pass: a passage that amends, or is amended by, a passage already
  // cited joins the answer even when its own wording is sparse. This is the
  // graph doing work that term matching cannot do.
  const citedIds = new Set(citations.map((citation) => citation.chunkId));
  const citedDocuments = new Set(citations.map((citation) => citation.documentId));
  const extraCited = [];
  // A passage from a document not yet cited goes first: an amendment outranks a
  // further clause from a document the answer already covers.
  const candidates = [...extras, ...passages]
    .filter((passage) => !citedIds.has(passage.chunkId))
    .sort(
      (a, b) =>
        Number(citedDocuments.has(a.documentId)) - Number(citedDocuments.has(b.documentId)) ||
        b.score - a.score,
    );
  for (const passage of candidates) {
    if (citations.length >= 5) break;
    if (citedIds.has(passage.chunkId)) continue;
    const neighbours = related.get(passage.chunkId);
    if (!neighbours || ![...neighbours].some((id) => citedIds.has(id))) continue;
    if (add(passage)) {
      citedIds.add(passage.chunkId);
      if (passage.via === 'citation-graph') extraCited.push(passage);
    }
  }

  return { lines, citations, extraCited };
}

function notFoundAnswer(search, reason) {
  const missing = search.missing.slice(0, 6);
  const detail = missing.length
    ? ` No passage covers: ${missing.join(', ')}.`
    : '';
  return {
    notFound: true,
    answer:
      `The corpus does not contain an answer to this question.${detail} ` +
      'Nothing is guessed here: the closest passages are listed beside this answer so you can judge them yourself.',
    notes: [reason],
  };
}

function validateModelAnswer(text, passages) {
  const cleaned = text.replace(/\[(\d+)\]/g, (match, digits) => {
    const number = Number(digits);
    return number >= 1 && number <= passages.length ? `[${number}]` : '';
  });
  const sentences = splitSentences(cleaned);
  const kept = [];
  const used = new Set();
  let removed = 0;

  for (const sentence of sentences) {
    const markers = [...sentence.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
    const sentenceTerms = [...indexTerms(sentence).keys()];
    if (!markers.length) {
      const isFraming = sentence.length < 90 && !/\d{2,}/.test(sentence) && sentenceTerms.length < 4;
      if (isFraming) kept.push(sentence);
      else removed += 1;
      continue;
    }
    const supported = markers.some((number) => {
      const passage = passages[number - 1];
      const words = indexTerms(`${passage.section} ${passage.text}`);
      const hits = sentenceTerms.filter((term) => words.has(term)).length;
      return hits >= 2;
    });
    if (supported) {
      kept.push(sentence);
      for (const number of markers) used.add(number);
    } else {
      removed += 1;
    }
  }

  return { answer: kept.join(' ').trim(), used: [...used].sort((a, b) => a - b), removed };
}

/** Chunks connected by a citation edge to the top passages, even if not retrieved. */
function graphNeighbours(db, corpus, passages, limit = 6) {
  const top = passages.slice(0, 4).map((passage) => passage.chunkId);
  if (!top.length) return [];
  const marks = top.map(() => '?').join(',');
  const edges = db
    .prepare(
      `SELECT source_chunk_id AS a, target_chunk_id AS b FROM citation_edges
       WHERE corpus_id = ? AND target_chunk_id IS NOT NULL
         AND (source_chunk_id IN (${marks}) OR target_chunk_id IN (${marks}))`,
    )
    .all(corpus.id, ...top, ...top);
  const known = new Set(passages.map((passage) => passage.chunkId));
  // Prefer passages that cite a retrieved passage (an amendment pointing at the
  // clause it changes) over passages that a retrieved passage merely refers to.
  const incoming = [];
  const outgoing = [];
  for (const edge of edges) {
    if (top.includes(edge.b) && !known.has(edge.a)) incoming.push(edge.a);
    if (top.includes(edge.a) && !known.has(edge.b)) outgoing.push(edge.b);
  }
  const ids = [...new Set([...incoming, ...outgoing])];
  if (!ids.length) return [];
  const rows = db
    .prepare(
      `SELECT c.*, d.title AS document_title, d.filename FROM chunks c
       JOIN documents d ON d.id = c.document_id
       WHERE c.id IN (${ids.map(() => '?').join(',')})`,
    )
    .all(...ids);
  // SQL does not keep the id order; restore it, strongest neighbour first.
  const rank = new Map(ids.map((id, index) => [id, index]));
  rows.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  return rows.slice(0, limit).map((row) => passageFromRow(row, { via: 'citation-graph' }));
}

function buildLlmPrompt(question, passages) {
  const blocks = passages.map((passage, index) => {
    const page = passage.pageStart ? ` | Page: ${passage.pageStart}${passage.pageEnd && passage.pageEnd !== passage.pageStart ? `-${passage.pageEnd}` : ''}` : '';
    return `[${index + 1}] Document: ${passage.documentTitle} | Section: ${sectionRef(passage)}${page}\n${passage.text}`;
  });
  return `Question: ${question}\n\nPassages:\n\n${blocks.join('\n\n')}`;
}

/**
 * @param {{db: any, corpus: any, question: string, k?: number}} options
 */
export async function askQuestion({ db, corpus, question, k = 8 }) {
  const started = Date.now();
  const search = await searchCorpus({ db, corpus, query: question, k });
  const retrievalMs = Date.now() - started;
  const llm = llmInfo();
  const base = {
    question,
    corpus: { id: corpus.id, slug: corpus.slug, name: corpus.name },
    passages: search.passages,
    coverage: search.coverage,
    mode: 'retrieval',
    model: null,
    llm: { enabled: llm.enabled, model: llm.model, reason: llm.reason ?? null },
    embedder: search.embedder,
    notFound: false,
    citations: [],
    notes: [],
  };

  if (search.abstained) {
    return {
      ...base,
      ...notFoundAnswer(search, 'Retrieval found no passage that covers enough of the question.'),
      confidence: 0,
      timings: { retrievalMs, answerMs: 0, totalMs: Date.now() - started },
    };
  }

  // Citation edges among the retrieved passages, used by the second pass.
  const chunkIds = search.passages.map((passage) => passage.chunkId);
  const related = new Map();
  if (chunkIds.length) {
    const marks = chunkIds.map(() => '?').join(',');
    const edges = db
      .prepare(
        `SELECT source_chunk_id, target_chunk_id FROM citation_edges
         WHERE corpus_id = ? AND target_chunk_id IS NOT NULL
           AND (source_chunk_id IN (${marks}) OR target_chunk_id IN (${marks}))`,
      )
      .all(corpus.id, ...chunkIds, ...chunkIds);
    for (const edge of edges) {
      if (edge.source_chunk_id === edge.target_chunk_id) continue;
      if (!related.has(edge.source_chunk_id)) related.set(edge.source_chunk_id, new Set());
      if (!related.has(edge.target_chunk_id)) related.set(edge.target_chunk_id, new Set());
      related.get(edge.source_chunk_id).add(edge.target_chunk_id);
      related.get(edge.target_chunk_id).add(edge.source_chunk_id);
    }
  }

  const extras = graphNeighbours(db, corpus, search.passages);
  const quoted = composeQuoted(question, search.passages, related, extras);
  const allPassages = [...search.passages, ...quoted.extraCited];
  if (!quoted.citations.length) {
    return {
      ...base,
      ...notFoundAnswer(search, 'Passages were retrieved but none contained the question terms.'),
      confidence: 0,
      timings: { retrievalMs, answerMs: 0, totalMs: Date.now() - started },
    };
  }

  const confidence = Number(
    ((search.passages[0]?.score ?? 0) * Math.min(1, search.coverage + 0.1)).toFixed(2),
  );
  const documentCount = new Set(quoted.citations.map((citation) => citation.documentId)).size;
  const summary = `The corpus has ${quoted.citations.length} passage${quoted.citations.length === 1 ? '' : 's'} on this question, from ${documentCount} document${documentCount === 1 ? '' : 's'}.`;
  const quotedAnswer = {
    ...base,
    mode: 'retrieval',
    passages: allPassages,
    answer: `${summary}\n\n${quoted.lines.join('\n\n')}`,
    citations: quoted.citations,
    confidence,
    notes: ['No model is configured. This answer is quoted from the corpus, not generated.'],
    timings: { retrievalMs, answerMs: 0, totalMs: Date.now() - started },
  };

  if (!llm.enabled) return quotedAnswer;

  const answerStarted = Date.now();
  try {
    const result = await chat({ system: SYSTEM_PROMPT, user: buildLlmPrompt(question, allPassages) });
    if (/^\s*NOT_IN_CORPUS/i.test(result.text)) {
      return {
        ...base,
        mode: 'llm',
        model: result.model,
        ...notFoundAnswer(search, 'The model was given the passages and reported that they do not answer the question.'),
        confidence: 0,
        timings: { retrievalMs, answerMs: Date.now() - answerStarted, totalMs: Date.now() - started },
      };
    }

    const checked = validateModelAnswer(result.text, allPassages);
    if (!checked.used.length || checked.answer.length < 20) {
      return {
        ...quotedAnswer,
        notes: [
          ...quotedAnswer.notes,
          'The model answer had no citation that survived checking, so quoted passages are shown instead.',
        ],
      };
    }

    const terms = new Set(queryTerms(question).content.map(stem));
    const citations = checked.used.map((number, index) => {
      const passage = allPassages[number - 1];
      return citationFor(index + 1, passage, passageQuote(passage, terms).quote);
    });
    const remap = new Map(checked.used.map((number, index) => [number, index + 1]));
    const answer = checked.answer.replace(/\[(\d+)\]/g, (match, digits) => {
      const mapped = remap.get(Number(digits));
      return mapped ? `[${mapped}]` : '';
    });

    return {
      ...base,
      mode: 'llm',
      model: result.model,
      passages: allPassages,
      answer,
      citations,
      confidence,
      notes: [
        `Answer written by ${result.model} from ${allPassages.length} retrieved passages.`,
        'Every citation number was checked against the passage set; sentences with unsupported citations were removed'
          + (checked.removed ? ` (${checked.removed} removed).` : '.'),
      ],
      timings: { retrievalMs, answerMs: Date.now() - answerStarted, totalMs: Date.now() - started },
    };
  } catch (error) {
    return {
      ...quotedAnswer,
      notes: [...quotedAnswer.notes, `Model call failed, so quoted passages are shown: ${error.message}`],
    };
  }
}
