// Citation detection and resolution: turns mentions inside a chunk into graph
// edges. A resolved edge points at the chunk the mention refers to; an
// unresolved edge is still recorded, because external law is not in the corpus.

import { squash } from './text.mjs';

const DETECTORS = [
  {
    kind: 'statute',
    pattern: /\b\d+\s+U\.S\.C\.\s*§{1,2}\s*[\d]+[a-z]?(?:\([\w]+\))*/g,
    normalize: (raw) => squash(raw).replace(/\s+/g, ' '),
  },
  {
    kind: 'statute',
    pattern: /\b(?:[A-Z][a-z]{1,9}\.)?\s?[A-Z][A-Za-z.]{1,14}\.?\s(?:Code|Stat\.|Civ\.\sCode)\.?\s*§{1,2}\s*[\d.]+[a-z]?/g,
    normalize: (raw) => squash(raw),
  },
  {
    kind: 'case',
    pattern: /\b[A-Z][A-Za-z&'’.-]+(?:\s+[A-Z][A-Za-z&'’.-]+){0,5}\s+v\.\s+[A-Z][A-Za-z&'’.-]+/g,
    normalize: (raw) => squash(raw),
  },
  {
    kind: 'section_ref',
    pattern: /\bSection\s+\d+(?:\.\d+){0,3}(?:\s*\([a-z0-9]+\))?/g,
    number: (raw) => raw.match(/\d+(?:\.\d+){0,3}/)?.[0] ?? null,
    normalize: (raw) => squash(raw),
  },
  {
    kind: 'section_ref',
    pattern: /§{1,2}\s*\d+(?:\.\d+){0,3}/g,
    number: (raw) => raw.match(/\d+(?:\.\d+){0,3}/)?.[0] ?? null,
    normalize: (raw) => squash(raw),
  },
  {
    kind: 'section_ref',
    pattern: /\bArticle\s+(?:[IVXLC]+|\d+)\b/g,
    number: (raw) => `Art. ${(raw.match(/([IVXLC]+|\d+)/i) ?? [])[1] ?? ''}`.trim(),
    normalize: (raw) => squash(raw),
  },
  {
    kind: 'section_ref',
    pattern: /\bExhibit\s+[A-Z0-9]\b/g,
    number: (raw) => `Exhibit ${raw.split(/\s+/)[1]}`,
    normalize: (raw) => squash(raw),
  },
];

function overlaps(ranges, start, end) {
  return ranges.some((range) => start < range.end && end > range.start);
}

function pickSectionChunk(chunks, number) {
  if (!number) return null;
  return (
    chunks.find((chunk) => chunk.clause_number === number) ??
    chunks.find((chunk) => chunk.section_number === number) ??
    chunks.find((chunk) => chunk.section_number && chunk.section_number.startsWith(`${number}.`)) ??
    chunks.find((chunk) => chunk.text.startsWith(`${number} `) || chunk.text.startsWith(`${number}.`)) ??
    null
  );
}

/**
 * @param {{documents: Array, chunks: Array}} corpus
 */
export function buildResolver({ documents, chunks }) {
  const docs = documents.map((doc) => ({
    ...doc,
    aliasList: Array.isArray(doc.aliases) ? doc.aliases : JSON.parse(doc.aliases || '[]'),
  }));
  const chunksByDoc = new Map();
  const firstChunkByDoc = new Map();
  for (const chunk of chunks) {
    if (!chunksByDoc.has(chunk.document_id)) chunksByDoc.set(chunk.document_id, []);
    chunksByDoc.get(chunk.document_id).push(chunk);
    if (!firstChunkByDoc.has(chunk.document_id)) firstChunkByDoc.set(chunk.document_id, chunk);
  }

  function docNamedIn(text, excludeDocId) {
    const haystack = ` ${text.toLowerCase()} `;
    let best = null;
    for (const doc of docs) {
      if (doc.id === excludeDocId) continue;
      for (const alias of doc.aliasList) {
        if (alias.length < 4) continue;
        if (haystack.includes(` ${alias.toLowerCase()} `)) {
          if (!best || alias.length > best.alias.length) best = { doc, alias };
        }
      }
    }
    return best?.doc ?? null;
  }

  /** Resolve one detected mention. */
  function resolve({ sourceDoc, kind, raw, number, docText, charStart }) {
    if (kind === 'document_ref') return null; // handled by alias scan
    if (kind === 'section_ref') {
      // Look only forward: "Section 8.2 of the Master Services Agreement" names
      // its target after the reference. A name earlier in the sentence is not
      // a reliable signal.
      const context = docText.slice(charStart, Math.min(docText.length, charStart + 140));
      const targetDoc = docNamedIn(context, sourceDoc.id) ?? docs.find((doc) => doc.id === sourceDoc.id);
      const target = pickSectionChunk(chunksByDoc.get(targetDoc.id) ?? [], number);
      const label = target
        ? `${targetDoc.title} § ${number}`
        : `${targetDoc.title} § ${number} (section not found)`;
      return {
        target_document_id: targetDoc.id,
        target_chunk_id: target?.id ?? null,
        resolved: target ? 1 : 0,
        label,
      };
    }
    // Statute and case citations point outside the corpus unless a document
    // prints the same string as a section title.
    const normalized = squash(raw);
    const matchChunk = chunks.find(
      (chunk) => chunk.section_label && chunk.section_label.toLowerCase().includes(normalized.toLowerCase()),
    );
    return {
      target_document_id: matchChunk?.document_id ?? null,
      target_chunk_id: matchChunk?.id ?? null,
      resolved: matchChunk ? 1 : 0,
      label: matchChunk ? `${normalized}` : `${normalized} (outside corpus)`,
    };
  }

  return { docs, resolve, docNamedIn, chunksByDoc };
}

/** Find citations inside one chunk. Offsets are absolute in the document text. */
export function detectChunkCitations({ chunk, sourceDoc, resolver, docText }) {
  const text = chunk.text;
  const found = [];
  const claimed = [];

  for (const detector of DETECTORS) {
    detector.pattern.lastIndex = 0;
    let match;
    while ((match = detector.pattern.exec(text))) {
      const raw = squash(match[0]);
      const start = chunk.char_start + match.index;
      const end = start + match[0].length;
      if (overlaps(claimed, start, end)) continue;
      const number = detector.number ? detector.number(raw) : null;
      const resolution = resolver.resolve({
        sourceDoc,
        kind: detector.kind,
        raw,
        number,
        docText,
        charStart: Math.max(0, start - 40),
      });
      if (!resolution) continue;
      // A clause that names itself adds nothing to the graph.
      if (resolution.target_chunk_id && resolution.target_chunk_id === chunk.id) continue;
      claimed.push({ start, end });
      found.push({
        raw,
        normalized: detector.normalize(raw),
        kind: detector.kind,
        char_start: start,
        char_end: end,
        ...resolution,
      });
    }
  }

  // Document references: match known names, longest alias first.
  for (const doc of resolver.docs) {
    for (const alias of doc.aliasList) {
      if (alias.length < 4) continue;
      const pattern = new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
      let match;
      while ((match = pattern.exec(text))) {
        const start = chunk.char_start + match.index;
        const end = start + match[0].length;
        if (overlaps(claimed, start, end)) continue;
        // Ignore a document naming itself in its own title block.
        if (doc.id === sourceDoc.id && match.index < 120 && chunk.ord === 0) continue;
        claimed.push({ start, end });
        found.push({
          raw: squash(match[0]),
          normalized: doc.title,
          kind: 'document_ref',
          char_start: start,
          char_end: end,
          target_document_id: doc.id,
          target_chunk_id: resolver.chunksByDoc.get(doc.id)?.[0]?.id ?? null,
          resolved: 1,
          label: doc.title,
        });
        break; // one edge per alias per chunk is enough
      }
    }
  }

  return found.sort((a, b) => a.char_start - b.char_start);
}
