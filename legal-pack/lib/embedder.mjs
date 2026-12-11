// Embeddings. The default is a deterministic local hashing embedder: no model
// download, no key, no network. Set LEGAL_PACK_EMBEDDER=openai with an API key
// to swap in a hosted embedder; the rest of the pipeline does not change.

import { hashString, tokenize, isStopword, stem } from './text.mjs';

export const LOCAL_MODEL = 'local-hash-384';
export const DIMENSIONS = 384;

function addFeature(vector, feature, weight) {
  const hash = hashString(feature);
  const index = hash % DIMENSIONS;
  const sign = (hash >>> 31) === 1 ? -1 : 1;
  vector[index] += weight * sign;
  // Second bucket reduces the damage of collisions.
  vector[(index * 7 + 11) % DIMENSIONS] += weight * sign * 0.5;
}

export function localEmbed(text) {
  const vector = new Float32Array(DIMENSIONS);
  const tokens = tokenize(text).filter((token) => !isStopword(token)).map(stem);
  for (let i = 0; i < tokens.length; i += 1) {
    addFeature(vector, tokens[i], 1);
    if (i + 1 < tokens.length) addFeature(vector, `${tokens[i]}_${tokens[i + 1]}`, 0.55);
    if (i + 2 < tokens.length) addFeature(vector, `${tokens[i]}_${tokens[i + 1]}_${tokens[i + 2]}`, 0.3);
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vector.length; i += 1) vector[i] /= norm;
  return vector;
}

export function cosine(a, b) {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) sum += a[i] * b[i];
  return sum;
}

export function embedderInfo() {
  const wanted = (process.env.LEGAL_PACK_EMBEDDER || 'local').toLowerCase();
  const key = process.env.OPENAI_API_KEY;
  if (wanted === 'openai' && key) {
    return { name: process.env.LEGAL_PACK_EMBED_MODEL || 'text-embedding-3-small', kind: 'openai', dims: DIMENSIONS };
  }
  return { name: LOCAL_MODEL, kind: 'local', dims: DIMENSIONS };
}

async function openaiEmbed(texts, { model, key, baseUrl }) {
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/embeddings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, input: texts, dimensions: DIMENSIONS }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`Embedding request failed (${response.status}): ${await response.text()}`);
  const payload = await response.json();
  return payload.data
    .sort((a, b) => a.index - b.index)
    .map((item) => Float32Array.from(item.embedding));
}

/** @returns {Promise<{name: string, kind: string, dims: number, embed(texts: string[]): Promise<Float32Array[]>}>} */
export async function getEmbedder() {
  const info = embedderInfo();
  if (info.kind === 'openai') {
    const key = process.env.OPENAI_API_KEY;
    const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    return {
      ...info,
      async embed(texts) {
        const out = [];
        for (let i = 0; i < texts.length; i += 64) {
          out.push(...(await openaiEmbed(texts.slice(i, i + 64), { model: info.name, key, baseUrl })));
        }
        return out;
      },
    };
  }
  return { ...info, embed: async (texts) => texts.map(localEmbed) };
}
