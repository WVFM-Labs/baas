// Production server: static build from dist/ plus the same JSON API.
import express from 'express';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { PACK_ROOT, getDb } from '../lib/db.mjs';
import { ensureSeedCorpus } from '../lib/ingest.mjs';
import { createApi } from './api.mjs';

const port = Number(process.env.PORT || 3000);
const db = getDb();
await ensureSeedCorpus(db);

const app = express();
app.use('/api', createApi({ db }));

const dist = path.join(PACK_ROOT, 'dist');
if (!existsSync(dist)) {
  console.error('[legal-pack] dist/ is missing. Run npm run build first.');
  process.exit(1);
}
app.use(express.static(dist));
app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));

app.listen(port, '0.0.0.0', () => console.log(`[legal-pack] http://localhost:${port}`));
