// File extractors. Each one returns structural blocks with a page number where
// the format knows one. Nothing here calls the network.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { extractText } from 'unpdf';
import mammoth from 'mammoth';
import { headingFromLevel, headingFromLine } from '../sections.mjs';
import { normalizeWhitespace, squash } from '../text.mjs';

const FOOTER = /^\s*(?:page\s+)?\d+\s*(?:of|\/)\s*\d+\s*$/i;
// Start a new paragraph at a clause number or a lettered sub-clause marker.
// "(72) hours" is not a sub-clause marker, so parenthesised numbers are excluded.
const CLAUSE_START = /^\s*(?:\d+(?:\.\d+){1,3}|\([a-z]{1,3}\)|[a-z]\.)\s+/i;

function headingLabel(heading) {
  return heading.number ? `${heading.number}. ${heading.title}` : heading.title;
}

function pushParagraph(blocks, buffer, page) {
  if (!buffer.lines.length) return;
  const text = squash(buffer.lines.join(' ')).replace(/\s+([,.;:])/g, '$1');
  if (text) blocks.push({ kind: 'p', text, page: buffer.page ?? page ?? null });
  buffer.lines = [];
  buffer.page = null;
}

/** De-hyphenate a line break that split a word. */
function joinLine(previous, line) {
  if (!previous) return line;
  if (/[a-z]-$/.test(previous) && /^[a-z]/.test(line)) return previous.slice(0, -1) + line;
  return `${previous} ${line}`;
}

async function extractPdf(filePath) {
  const data = new Uint8Array(readFileSync(filePath));
  const { totalPages, text } = await extractText(data, { mergePages: false });
  const pages = Array.isArray(text) ? text : [text];
  const blocks = [];
  const buffer = { lines: [], page: null };

  pages.forEach((pageText, index) => {
    const page = index + 1;
    const lines = normalizeWhitespace(pageText ?? '').split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || FOOTER.test(line)) continue;
      const heading = headingFromLine(line);
      if (heading) {
        pushParagraph(blocks, buffer, page);
        blocks.push({ kind: heading.level === 1 ? 'h1' : 'h2', text: headingLabel(heading), page });
        continue;
      }
      if (CLAUSE_START.test(line) && buffer.lines.length) pushParagraph(blocks, buffer, page);
      if (buffer.page == null) buffer.page = page;
      if (buffer.lines.length) {
        buffer.lines[buffer.lines.length - 1] = joinLine(buffer.lines[buffer.lines.length - 1], line);
      } else {
        buffer.lines.push(line);
      }
    }
    pushParagraph(blocks, buffer, page);
  });

  return { blocks, pageCount: totalPages ?? pages.length, mime: 'application/pdf' };
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function htmlToBlocks(html) {
  const blocks = [];
  const pattern = /<(h[1-6]|p|li)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    const tag = match[1].toLowerCase();
    const text = squash(decodeEntities(match[2].replace(/<[^>]+>/g, ' ')));
    if (!text) continue;
    if (!tag.startsWith('h')) {
      blocks.push({ kind: 'p', text, page: null });
      continue;
    }
    const level = Number(tag.slice(1));
    const heading = headingFromLevel(text, level === 1 ? 1 : 2);
    blocks.push({ kind: level === 1 ? 'h1' : 'h2', text: heading ? headingLabel(heading) : text, page: null });
  }
  return blocks;
}

async function extractDocx(filePath) {
  const { value } = await mammoth.convertToHtml({ buffer: readFileSync(filePath) });
  return {
    blocks: htmlToBlocks(value),
    pageCount: null,
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
}

/** Markdown and plain text share one line parser; only headings differ. */
function extractLines(filePath, { mime, markdown }) {
  const raw = normalizeWhitespace(readFileSync(filePath, 'utf8'));
  const blocks = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'p', text: squash(paragraph.join(' ')), page: null });
    paragraph = [];
  };

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) {
      flush();
      continue;
    }
    const hashes = markdown ? trimmed.match(/^(#{1,6})\s+(.*)$/) : null;
    if (hashes) {
      flush();
      blocks.push({ kind: hashes[1].length === 1 ? 'h1' : 'h2', text: hashes[2].trim(), page: null });
      continue;
    }
    const heading = markdown ? null : headingFromLine(trimmed);
    if (heading) {
      flush();
      blocks.push({ kind: heading.level === 1 ? 'h1' : 'h2', text: headingLabel(heading), page: null });
      continue;
    }
    paragraph.push(trimmed);
  }
  flush();
  return { blocks, pageCount: null, mime };
}

/** Join blocks into one document text, keeping exact character offsets. */
export function assemble(blocks) {
  let text = '';
  const placed = [];
  for (const block of blocks) {
    if (!block.text) continue;
    if (text) text += '\n\n';
    const start = text.length;
    text += block.text;
    placed.push({ ...block, start, end: text.length });
  }
  return { text, blocks: placed };
}

const EXTENSIONS = new Set(['.pdf', '.docx', '.md', '.markdown', '.txt']);

export function isSupported(filePath) {
  return EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export async function extractFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  let result;
  if (ext === '.pdf') result = await extractPdf(filePath);
  else if (ext === '.docx') result = await extractDocx(filePath);
  else if (ext === '.md' || ext === '.markdown') result = extractLines(filePath, { mime: 'text/markdown', markdown: true });
  else if (ext === '.txt') result = extractLines(filePath, { mime: 'text/plain', markdown: false });
  else throw new Error(`Unsupported file type: ${ext}`);

  const { text, blocks } = assemble(result.blocks);
  if (!text.trim()) throw new Error(`No extractable text in ${path.basename(filePath)}`);
  return { ...result, text, blocks };
}
