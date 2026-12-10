// Text helpers: normalisation, tokenising, light stemming, sentence splitting.

const STOPWORD_LIST = `
a an the and or but if then than so as at by for from in into of on onto over under to up via with within without
is are was were be been being am do does did doing have has had having
this that these those it its it's their theirs they them we our ours you your yours he she his her
not no nor only also just very more most much many any all each other such same own few both either neither
may might must shall should will would can could
herein hereof hereby hereunder thereto thereof wherein whereby hereinabove
what which who whom whose when where why how
i e g eg ie etc
`.split(/\s+/).filter(Boolean);

export const STOPWORDS = new Set(STOPWORD_LIST);

// Terms that carry legal meaning in a question even though they are common words.
const KEEP = new Set(['notice', 'notices', 'days', 'day', 'months', 'month', 'years', 'year', 'written', 'writing']);

// Small legal thesaurus. Each key expands to related surface forms, lower weight.
export const SYNONYMS = {
  terminat: ['terminate', 'termination', 'cancel', 'cancellation', 'expire', 'expiry', 'expiration', 'end'],
  cancel: ['terminate', 'termination', 'cancellation'],
  contract: ['agreement', 'lease', 'nda', 'policy'],
  agreement: ['contract', 'lease', 'nda'],
  notice: ['notify', 'notification', 'notices', 'written'],
  rent: ['rental', 'lease', 'base rent'],
  lease: ['rent', 'tenant', 'landlord', 'premises'],
  confidential: ['confidentiality', 'nda', 'non-disclosure', 'secret'],
  nda: ['confidentiality', 'non-disclosure', 'confidential'],
  liabil: ['liability', 'damages', 'cap', 'limitation'],
  cap: ['limitation', 'liability', 'maximum'],
  breach: ['default', 'violation', 'cure'],
  default: ['breach', 'cure', 'remedy'],
  payment: ['pay', 'fees', 'invoice', 'billing'],
  fee: ['fees', 'payment', 'price', 'cost'],
  renew: ['renewal', 'extension', 'extend', 'term'],
  assign: ['assignment', 'transfer', 'sublet', 'sublease'],
  law: ['governing', 'jurisdiction', 'venue'],
  govern: ['governing', 'jurisdiction', 'venue', 'law'],
  indemn: ['indemnify', 'indemnification', 'indemnity'],
  insur: ['insurance', 'insured', 'coverage'],
  deposit: ['security', 'deposit'],
  delet: ['deletion', 'delete', 'erasure'],
  statute: ['act', 'code', 'section'],
  penalt: ['penalty', 'penalties', 'fine', 'damages'],
};

export function normalizeWhitespace(text) {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

export function squash(text) {
  return text.replace(/\s+/g, ' ').trim();
}

export function hashString(text) {
  // FNV-1a, 32 bit. Deterministic ids and vector hashing.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function shortHash(text, length = 12) {
  // Two independent FNV passes for a wider id space.
  const a = hashString(text).toString(16).padStart(8, '0');
  const b = hashString(text.split('').reverse().join('')).toString(16).padStart(8, '0');
  return (a + b).slice(0, length);
}

export function tokenize(text) {
  const matches = text.toLowerCase().match(/[a-z0-9][a-z0-9'’.\-]*[a-z0-9]|[a-z0-9]/g);
  if (!matches) return [];
  return matches.map((token) => token.replace(/[.'’-]+$/, '')).filter(Boolean);
}

export function stem(word) {
  let w = word.toLowerCase().replace(/[’']s$/, '').replace(/[^a-z0-9]/g, '');
  if (w.length <= 3) return w;
  w = w.replace(/ies$/, 'y');
  w = w.replace(/sses$/, 'ss');
  w = w.replace(/([^s])s$/, '$1');
  w = w.replace(/ements?$/, '');
  w = w.replace(/ments?$/, '');
  w = w.replace(/ations?$/, 'at');
  w = w.replace(/itions?$/, 'it');
  w = w.replace(/ingly$/, '');
  w = w.replace(/ing$/, '');
  w = w.replace(/edly$/, '');
  w = w.replace(/ed$/, '');
  w = w.replace(/ance$/, '');
  w = w.replace(/ence$/, '');
  w = w.replace(/ities$/, 'ity');
  w = w.replace(/ity$/, '');
  w = w.replace(/ally$/, '');
  w = w.replace(/ly$/, '');
  w = w.replace(/e$/, '');
  return w;
}

export function isStopword(word) {
  return STOPWORDS.has(word) && !KEEP.has(word);
}

/** Query terms with weights. Content terms get 1.0, thesaurus expansions 0.55. */
export function queryTerms(query) {
  const weights = new Map();
  const add = (term, weight) => {
    if (!term) return;
    weights.set(term, Math.max(weights.get(term) ?? 0, weight));
  };
  const raw = tokenize(query);
  const content = [];
  for (const token of raw) {
    if (isStopword(token)) continue;
    if (/^\d+$/.test(token) && token.length > 4) continue;
    content.push(token);
    add(stem(token), 1);
    const synonyms = SYNONYMS[stem(token)] ?? SYNONYMS[token];
    if (synonyms) for (const synonym of synonyms) add(stem(synonym), 0.55);
  }
  // Bare numbers and section markers matter ("section 8.2").
  for (const token of raw) {
    if (/^\d+(\.\d+)*$/.test(token)) add(token, 0.8);
  }
  return { terms: weights, content };
}

/** Index terms for a passage: stem -> count, weighted lightly by position. */
export function indexTerms(text) {
  const terms = new Map();
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (isStopword(token)) continue;
    const term = stem(token);
    if (!term) continue;
    terms.set(term, (terms.get(term) ?? 0) + 1);
    // Keep section numbers searchable: "8.2" -> "8.2"
    if (/^\d+(\.\d+)*$/.test(token)) terms.set(token, (terms.get(token) ?? 0) + 1);
  }
  return terms;
}

const ABBREVIATIONS = new Set(['inc', 'llc', 'llp', 'ltd', 'co', 'corp', 'vs', 'mr', 'mrs', 'ms', 'dr', 'sec', 'art', 'ex', 'approx', 'al', 'e.g', 'i.e', 'u.s', 'u.s.c', 'c.f.r']);

export function splitSentences(text) {
  const clean = squash(text);
  if (!clean) return [];
  const parts = [];
  let start = 0;
  const boundary = /[.!?]["')\]]?\s+(?=[*"'(]*[A-Z0-9])/g;
  let match;
  while ((match = boundary.exec(clean))) {
    const left = clean.slice(start, match.index + 1).trim();
    const lastWord = ((left.match(/([A-Za-z.]+)\.?$/) ?? [])[1] ?? '').replace(/\.$/, '');
    const lower = lastWord.toLowerCase();
    const next = clean[match.index + match[0].length] ?? '';
    if ((lower === 'no' || lower === 'nos') && /^\d/.test(next)) continue;
    if (ABBREVIATIONS.has(lower)) continue;
    if (/\b(?:Section|Sec|Article|Art)\.?$/i.test(left)) continue;
    parts.push(left);
    start = match.index + match[0].length;
  }
  const tail = clean.slice(start).trim();
  if (tail) parts.push(tail);
  return parts.filter((part) => part.length > 1);
}

export function truncate(text, length) {
  if (text.length <= length) return text;
  return `${text.slice(0, length).replace(/\s+\S*$/, '')}…`;
}

/** Turn each [n] in plain answer text into [[n]](url) for citation n. */
export function linkCitationMarkers(answer, citations) {
  const byNumber = new Map(citations.map((citation) => [citation.n, citation.url]));
  return answer.replace(/\[(\d+)\]/g, (match, number) => {
    const url = byNumber.get(Number(number));
    return url ? `[[${number}]](${url})` : match;
  });
}
