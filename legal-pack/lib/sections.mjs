// Section detection. Works on document lines for PDF/text, and on explicit
// heading levels for Markdown and DOCX.

import { squash } from './text.mjs';

const NUMBERED = /^(?:Section\s+)?(\d+(?:\.\d+){0,3})\.?\s+([A-Z"“(][^.;]{1,88})$/;
const ARTICLE = /^ARTICLE\s+([IVXLC]+|\d+)\b\s*[.:-]?\s*(.*)$/i;
const EXHIBIT = /^EXHIBIT\s+([A-Z0-9]+)\b\s*[-:.]?\s*(.*)$/i;
const SCHEDULE = /^SCHEDULE\s+([A-Z0-9]+)\b\s*[-:.]?\s*(.*)$/i;
const BARE_HEADING = /^(?:PART|APPENDIX)\s+([A-Z0-9]+)\b\s*[-:.]?\s*(.*)$/i;

/** A line that only looks like a heading if it is short and title-like. */
export function headingFromLine(line) {
  const text = squash(line).replace(/^#+\s*/, '');
  if (!text || text.length > 100) return null;

  const numbered = text.match(NUMBERED);
  if (numbered) {
    const number = numbered[1];
    const title = numbered[2].trim();
    const words = title.split(/\s+/);
    // A dotted number at the start of a line is a clause, not a heading. Clause
    // boundaries are handled by the chunker, which keeps the text.
    if (number.includes('.')) return null;
    if (words.length > 9 || title.length > 72) return null;
    if (/[.;,]$/.test(title)) return null;
    if (/\b(shall|means|is|are|may|will)\b/i.test(title)) return null;
    return { level: 1, number, title };
  }

  const article = text.match(ARTICLE);
  if (article) {
    const title = (article[2] || '').trim().replace(/[.:-]$/, '');
    return { level: 1, number: `Art. ${article[1].toUpperCase()}`, title: title || `Article ${article[1]}` };
  }

  for (const pattern of [EXHIBIT, SCHEDULE, BARE_HEADING]) {
    const match = text.match(pattern);
    if (match) {
      const title = (match[2] || '').trim().replace(/[.:-]$/, '');
      return { level: 1, number: match[0].split(/\s+/)[0].toUpperCase(), title: title || match[0] };
    }
  }

  // ALL CAPS short lines are top-level headings in legal documents.
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 4 && text === text.toUpperCase() && text.length <= 90 && !/\d{5,}/.test(text)) {
    return { level: 1, number: null, title: titleCase(text) };
  }
  return null;
}

export function titleCase(text) {
  const small = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((word, index) => {
      if (index > 0 && small.has(word)) return word;
      return word
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('-');
    })
    .join(' ');
}

/** Explicit heading from a format that already knows its structure. */
export function headingFromLevel(text, level) {
  const clean = squash(text);
  if (!clean) return null;
  const match = clean.match(/^(?:Section\s+)?(\d+(?:\.\d+){0,3})\.?\s+(.+)$/);
  if (match) return { level, number: match[1], title: match[2].trim().replace(/[.:]$/, '') };
  return { level, number: null, title: clean.replace(/[.:]$/, '') };
}
