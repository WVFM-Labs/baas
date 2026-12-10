// Clause-aware chunking: never split inside a numbered clause unless the clause
// is longer than the hard limit. Every chunk keeps its section path, its clause
// number and its page range so a citation can point at a real place in the source.

import { splitSentences, squash } from './text.mjs';

export const MAX_CHUNK = 1100;
export const HARD_MAX = 1800;
export const MIN_CHUNK = 300;
const SPLIT_TARGET = 900;
const CLAUSE_START = /^(\d+(?:\.\d+){1,3})[.)]?\s+/;

function headingOf(block) {
  if (block.kind !== 'h1' && block.kind !== 'h2' && block.kind !== 'h3') return null;
  const match = block.text.match(/^(?:Section\s+)?(\d+(?:\.\d+){0,3})\.?\s+(.+)$/);
  return {
    level: block.kind === 'h1' ? 1 : block.kind === 'h2' ? 2 : 3,
    number: match ? match[1] : null,
    title: block.text,
  };
}

function splitLongBlock(text) {
  const sentences = splitSentences(text);
  const parts = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && current.length + sentence.length + 1 > SPLIT_TARGET) {
      parts.push(current.trim());
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/**
 * @param {{text: string, blocks: Array<{kind: string, text: string, start: number, end: number, page: number|null}>}} doc
 */
export function chunkDocument(doc) {
  const chunks = [];
  const stack = [];
  let current = null;

  const flush = () => {
    if (!current || !current.parts.length) {
      current = null;
      return;
    }
    for (const part of current.parts) {
      const text = squash(part.text);
      if (!text) continue;
      chunks.push({
        text,
        sectionLabel: current.sectionLabel,
        sectionNumber: current.sectionNumber,
        clauseNumber: part.clauseNumber ?? current.clauseNumber ?? null,
        sectionPath: current.sectionPath,
        pageStart: part.pageStart,
        pageEnd: part.pageEnd,
        charStart: part.charStart,
        charEnd: part.charEnd,
      });
    }
    current = null;
  };

  const begin = (clauseNumber = null) => {
    const top = stack.length ? stack[stack.length - 1] : null;
    current = {
      sectionLabel: top ? top.title : '',
      sectionNumber: top ? top.number : null,
      clauseNumber,
      sectionPath: stack.map((entry) => entry.title).join(' › '),
      parts: [],
      length: 0,
    };
  };

  for (const block of doc.blocks) {
    const heading = headingOf(block);
    if (heading) {
      flush();
      while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
      stack.push(heading);
      continue;
    }

    const text = squash(block.text);
    const clauseNumber = text.match(CLAUSE_START)?.[1] ?? null;
    if (!current) begin(clauseNumber);

    // A new number at the start of a paragraph starts a new clause chunk.
    if (clauseNumber && current.parts.length) {
      flush();
      begin(clauseNumber);
    } else if (current.length && current.length + text.length > MAX_CHUNK && current.length >= MIN_CHUNK) {
      flush();
      begin(clauseNumber);
    }

    const page = block.page ?? null;
    if (text.length > HARD_MAX) {
      // One enormous clause: split at sentence boundaries, keeping offsets.
      flush();
      begin(clauseNumber);
      let cursor = block.start;
      for (const piece of splitLongBlock(text)) {
        const offset = doc.text.indexOf(piece, cursor);
        const start = offset >= 0 ? offset : cursor;
        const end = start + piece.length;
        cursor = end;
        current.parts.push({ text: piece, charStart: start, charEnd: end, pageStart: page, pageEnd: page, clauseNumber });
      }
      current.length = text.length;
      flush();
      continue;
    }

    current.parts.push({ text, charStart: block.start, charEnd: block.end, pageStart: page, pageEnd: page, clauseNumber });
    current.length += text.length;
  }
  flush();
  return chunks;
}
