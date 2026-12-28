// The Clearlist daily page: http://127.0.0.1:4318 (local only).
//   node scripts/daily-server.mjs [--port 4318] [--db <sourcing.db>]
// Reads the store on every request, so it can stay running while the daily task refreshes data.
import http from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { openStore } from '../server/sourcing/store.js';
import { dataDir, dataPath, dataDirProblem, loadDotEnv } from '../server/config.js';
import { createApp } from '../server/daily/app.js';
import { createHttpClient } from '../server/sourcing/http.js';
import { checkPosting } from '../server/sourcing/liveness.js';

loadDotEnv(dataPath('.env'));
const { values } = parseArgs({ options: { port: { type: 'string', default: '4318' }, db: { type: 'string', default: dataPath('sourcing.db') } } });
// Refuse a data folder (or a --db) in OneDrive before opening anything (auto-apply plan H).
const oneDrive = dataDirProblem(dataDir()) || dataDirProblem(path.dirname(path.resolve(values.db)));
if (oneDrive) { console.error(oneDrive); process.exit(1); }
const port = Number(values.port);
const store = openStore(values.db);
// Opening a job page re-checks its posting with the same polite client the daily run uses.
const client = createHttpClient({ maxRetries: 0, timeoutMs: 7000, maxBytes: 3 * 1024 * 1024 });
const server = http.createServer(createApp({ store, dir: dataDir(), port, checkJob: (job) => checkPosting(client, job) }));
server.listen(port, '127.0.0.1', () => console.log(`Clearlist daily page: http://127.0.0.1:${port}`));
const stop = () => server.close(() => { store.close(); process.exit(0); });
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
