// Deployment rules for a public pack instance. One process, one persistent
// disk and one bearer token keep the SQLite corpus and its citations intact.
import { timingSafeEqual } from 'node:crypto';
import { DEFAULT_CORPUS_SLUG, dataDir } from './db.mjs';

export const MIN_TOKEN_LENGTH = 32;

export function packToken(env = process.env) {
  return env.LEGAL_PACK_TOKEN?.trim() || '';
}

export function authEnabled(env = process.env) {
  return Boolean(packToken(env));
}

export function tokenMatches(expected, supplied) {
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function bearerToken(header = '') {
  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  return match ? match[1] : '';
}

// Local and test runs seed the demo contracts. A production deploy starts
// empty, so the firm's own public corpus is the only thing visitors can read.
export function seedEnabled(env = process.env) {
  const value = env.LEGAL_PACK_SEED?.trim();
  if (value === '1') return true;
  if (value === '0') return false;
  return env.NODE_ENV !== 'production';
}

export function publicReadEnabled(env = process.env) {
  return env.LEGAL_PACK_PUBLIC_READ === '1';
}

export function publicCorpusSlug(env = process.env) {
  return env.LEGAL_PACK_PUBLIC_CORPUS?.trim() || DEFAULT_CORPUS_SLUG;
}

function localHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    /^127\./.test(host)
  );
}

export function deployProblems(env = process.env) {
  if (env.NODE_ENV !== 'production') return [];

  const problems = [];
  const token = packToken(env);
  if (!token) problems.push('token_missing');
  else if (token.length < MIN_TOKEN_LENGTH) problems.push('token_short');

  const raw = env.LEGAL_PACK_UI_URL?.trim();
  if (!raw) {
    problems.push('ui_url_missing');
  } else {
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') problems.push('ui_url_invalid');
      else if (localHostname(url.hostname)) problems.push('ui_url_local');
    } catch {
      problems.push('ui_url_invalid');
    }
  }

  // An explicit path is the deploy owner's statement that the disk is
  // persistent. Without it, the default data/ folder may be ephemeral.
  if (!env.LEGAL_PACK_DATA_DIR?.trim() && !env.LEGAL_PACK_DB?.trim()) {
    problems.push('data_dir_missing');
  }

  // Public read without a named corpus would expose the demo corpus by default.
  if (publicReadEnabled(env) && !env.LEGAL_PACK_PUBLIC_CORPUS?.trim()) {
    problems.push('public_corpus_missing');
  }

  return problems;
}

export function assertDeployConfig(env = process.env) {
  const problems = deployProblems(env);
  if (problems.length) {
    throw new Error(
      `Refusing to start with an unsafe public configuration: ${problems.join(', ')}. ` +
        'Set LEGAL_PACK_TOKEN (32 or more characters), LEGAL_PACK_UI_URL (the public https origin) and LEGAL_PACK_DATA_DIR (the persistent disk).',
    );
  }
}

export function startupSummary(env = process.env) {
  const publicRead = publicReadEnabled(env) ? `on (${publicCorpusSlug(env)})` : 'off';
  return [
    `auth=${authEnabled(env) ? 'bearer' : 'off'}`,
    `seed=${seedEnabled(env) ? 'on' : 'off'}`,
    `public_read=${publicRead}`,
    `data=${dataDir(env)}`,
  ].join(' ');
}
