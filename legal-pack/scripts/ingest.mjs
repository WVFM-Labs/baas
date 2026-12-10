#!/usr/bin/env node
// Build (or rebuild) the corpus from a folder of documents.
//   npm run ingest
//   npm run ingest -- ./sample-corpus
//   npm run ingest -- ../some-folder --slug=client-a --name="Client A"

import path from 'node:path';
import { DEFAULT_CORPUS_SLUG, SAMPLE_DIR, getDb } from '../lib/db.mjs';
import { ingestCorpus } from '../lib/ingest.mjs';

const args = process.argv.slice(2);
const flags = new Map();
const positional = [];
for (const arg of args) {
  if (arg.startsWith('--')) {
    const [key, value = 'true'] = arg.replace(/^--/, '').split('=');
    flags.set(key, value);
  } else {
    positional.push(arg);
  }
}

const folder = path.resolve(positional[0] || SAMPLE_DIR);
const db = getDb();

try {
  const result = await ingestCorpus({
    db,
    folder,
    slug: flags.get('slug') || DEFAULT_CORPUS_SLUG,
    name: flags.get('name') || 'Legal demo corpus',
    description: flags.get('description') || '',
  });
  console.log(`corpus      ${result.slug} (${result.corpusId})`);
  console.log(`source      ${result.source}`);
  console.log(`documents   ${result.documents}`);
  console.log(`chunks      ${result.chunks}`);
  console.log(`citations   ${result.citations}`);
  console.log(`embedder    ${result.embedder.name} (${result.embedder.kind}, ${result.embedder.dims}d)`);
  if (result.notes.length) {
    console.log('notes');
    for (const note of result.notes) console.log(`  - ${note}`);
  }
} catch (error) {
  console.error(`ingest failed: ${error.message}`);
  process.exitCode = 1;
}
