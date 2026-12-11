// Deployment rules: a public process needs a real token and a public UI URL,
// and one persistent directory holds both the database and the uploads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PACK_ROOT, dataDir, dbPath } from '../lib/db.mjs';
import {
  deployProblems,
  publicCorpusSlug,
  publicReadEnabled,
  seedEnabled,
  tokenMatches,
} from '../lib/deploy.mjs';

const TOKEN = 'a'.repeat(40);
const PRODUCTION = {
  NODE_ENV: 'production',
  LEGAL_PACK_TOKEN: TOKEN,
  LEGAL_PACK_UI_URL: 'https://pack.example.com',
  LEGAL_PACK_DATA_DIR: '/data',
};

test('a complete production configuration passes', () => {
  assert.deepEqual(deployProblems(PRODUCTION), []);
});

test('production refuses a missing or short token', () => {
  assert.ok(deployProblems({ ...PRODUCTION, LEGAL_PACK_TOKEN: '' }).includes('token_missing'));
  assert.ok(deployProblems({ ...PRODUCTION, LEGAL_PACK_TOKEN: 'short' }).includes('token_short'));
});

test('production refuses a missing, invalid or local UI URL', () => {
  assert.ok(deployProblems({ ...PRODUCTION, LEGAL_PACK_UI_URL: '' }).includes('ui_url_missing'));
  assert.ok(deployProblems({ ...PRODUCTION, LEGAL_PACK_UI_URL: 'ftp://pack.example.com' }).includes('ui_url_invalid'));
  assert.ok(deployProblems({ ...PRODUCTION, LEGAL_PACK_UI_URL: 'https://localhost:3000' }).includes('ui_url_local'));
  assert.ok(deployProblems({ ...PRODUCTION, LEGAL_PACK_UI_URL: 'http://127.0.0.1:3000' }).includes('ui_url_local'));
  assert.ok(deployProblems({ ...PRODUCTION, LEGAL_PACK_UI_URL: 'http://0.0.0.0:3000' }).includes('ui_url_local'));
});

test('production needs an explicit persistent data path', () => {
  const { LEGAL_PACK_DATA_DIR, ...noData } = PRODUCTION;
  assert.ok(deployProblems(noData).includes('data_dir_missing'));
  assert.deepEqual(deployProblems({ ...noData, LEGAL_PACK_DB: '/data/legal-pack.sqlite' }), []);
});

test('public read names its corpus in production', () => {
  const env = { ...PRODUCTION, LEGAL_PACK_PUBLIC_READ: '1' };
  assert.ok(deployProblems(env).includes('public_corpus_missing'));
  assert.deepEqual(deployProblems({ ...env, LEGAL_PACK_PUBLIC_CORPUS: 'firm-public' }), []);
});

test('local runs do not need a token', () => {
  assert.deepEqual(deployProblems({ NODE_ENV: 'development' }), []);
});

test('the token comparison is exact and length-safe', () => {
  assert.equal(tokenMatches(TOKEN, TOKEN), true);
  assert.equal(tokenMatches(TOKEN, 'b'.repeat(40)), false);
  assert.equal(tokenMatches(TOKEN, 'a'.repeat(39)), false);
  assert.equal(tokenMatches(TOKEN, ''), false);
  assert.equal(tokenMatches('', TOKEN), false);
});

test('the demo seed is off by default in production and on locally', () => {
  assert.equal(seedEnabled({}), true);
  assert.equal(seedEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(seedEnabled({ NODE_ENV: 'production', LEGAL_PACK_SEED: '1' }), true);
  assert.equal(seedEnabled({ LEGAL_PACK_SEED: '0' }), false);
});

test('public read is opt-in and names one corpus', () => {
  assert.equal(publicReadEnabled({}), false);
  assert.equal(publicReadEnabled({ LEGAL_PACK_PUBLIC_READ: '1' }), true);
  assert.equal(publicCorpusSlug({}), 'legal-demo');
  assert.equal(publicCorpusSlug({ LEGAL_PACK_PUBLIC_CORPUS: ' firm-public ' }), 'firm-public');
});

test('one data directory holds the database and uploads', () => {
  assert.equal(dataDir({}), path.join(PACK_ROOT, 'data'));
  assert.equal(dataDir({ LEGAL_PACK_DATA_DIR: '/var/lib/legal-pack' }), '/var/lib/legal-pack');
  assert.equal(
    dbPath({ LEGAL_PACK_DATA_DIR: '/var/lib/legal-pack' }),
    '/var/lib/legal-pack/legal-pack.sqlite',
  );
  assert.equal(dbPath({ LEGAL_PACK_DB: '/tmp/legal-pack.sqlite' }), '/tmp/legal-pack.sqlite');
});
