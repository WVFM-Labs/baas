// One command for local work: Express API + Vite in middleware mode, one port
// and one HTTP server, so HMR uses the same origin as the page.
import http from 'node:http';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { getDb } from '../lib/db.mjs';
import { seedEnabled } from '../lib/deploy.mjs';
import { ensureSeedCorpus } from '../lib/ingest.mjs';
import { llmInfo } from '../lib/llm.mjs';
import { createApi } from './api.mjs';

const port = Number(process.env.PORT || 3000);
const db = getDb();

if (seedEnabled()) {
  const seed = await ensureSeedCorpus(db);
  if (seed.seeded) console.log(`[legal-pack] seeded sample corpus: ${seed.chunks} chunks, ${seed.citations} citations`);
} else {
  console.log('[legal-pack] seeding is off; upload or ingest a corpus');
}

const app = express();
app.use('/api', createApi({ db }));

const server = http.createServer(app);
const vite = await createViteServer({
  server: { middlewareMode: true, hmr: { server } },
  appType: 'spa',
});
app.use(vite.middlewares);

server.listen(port, '0.0.0.0', () => {
  const llm = llmInfo();
  console.log(`[legal-pack] http://localhost:${port}`);
  console.log(`[legal-pack] answers: ${llm.enabled ? `model ${llm.model}` : `retrieval-only (${llm.reason})`}`);
});
