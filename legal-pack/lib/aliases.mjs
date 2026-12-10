// Names a document can be cited by. Derived from its title and filename, plus a
// short table for the abbreviations the sample corpus actually uses.

import { titleCase } from './sections.mjs';

const KNOWN = [
  [/master services agreement/i, ['MSA', 'Master Services Agreement']],
  [/non-disclosure agreement/i, ['NDA', 'Non-Disclosure Agreement']],
  [/(?:office )?lease/i, ['Lease', 'Office Lease']],
  [/consumer data protection act/i, ['Model Act', 'the Act', 'Consumer Data Protection Act']],
  [/amendment no\.?\s*(\d+)/i, ['Amendment']],
];

const SMALL = new Set(['of', 'the', 'and', 'for', 'to', 'in', 'a', 'an', 'on']);

export function humanizeFilename(filename) {
  const stem = filename.replace(/\.[^.]+$/, '').replace(/^\d+[-_.\s]*/, '');
  return titleCase(stem.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim());
}

export function titleFromBlocks(blocks, filename) {
  const first = blocks.find((block) => block.kind === 'h1');
  let title = first ? first.text : humanizeFilename(filename);
  title = title.replace(/\s+/g, ' ').trim();
  if (title === title.toUpperCase()) title = titleCase(title);
  return title;
}

export function aliasesFor(title, filename) {
  const aliases = new Set();
  const add = (alias) => {
    const clean = alias.replace(/\s+/g, ' ').trim();
    if (clean.length >= 3) aliases.add(clean);
  };

  add(title);
  add(title.replace(/\s*\(\d{4}\)\s*$/, ''));
  add(humanizeFilename(filename));

  const acronym = title
    .replace(/\([^)]*\)/g, '')
    .split(/[\s\-–—]+/)
    .filter((word) => word && !SMALL.has(word.toLowerCase()))
    .map((word) => word[0])
    .join('')
    .toUpperCase();
  if (acronym.length >= 3 && acronym.length <= 6) add(acronym);

  for (const [pattern, extras] of KNOWN) {
    if (pattern.test(title) || pattern.test(filename)) for (const extra of extras) add(extra);
  }

  // Short aliases create false edges; keep them only when they are real names.
  return [...aliases].filter((alias) => alias.length >= 4 || /^[A-Z]{2,5}$/.test(alias));
}
