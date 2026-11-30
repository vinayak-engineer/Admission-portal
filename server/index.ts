import fs from 'node:fs';
import path from 'node:path';
import { openDb, dbPath, PROJECT_ROOT } from './db/index.js';
import { ensureDefaults } from './db/seed.js';
import { createApp } from './app.js';
import { startScheduler, stopScheduler } from './scheduler.js';
import { closeAll } from './automation/agent.js';
import { requeueColumnBugFailures } from './research/queue.js';

// Every file the server creates (database, WAL, backups, browser profiles) is owner-only.
process.umask(0o077);

// Minimal .env loader (no dependency): KEY=VALUE lines, existing env wins.
const envFile = path.join(PROJECT_ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

openDb();
ensureDefaults();
requeueColumnBugFailures();
const port = Number(process.env.PORT ?? 4317);
const app = createApp();
// Bind to loopback only: the portal is never exposed to your network or the internet.
const server = app.listen(port, '127.0.0.1', () => {
  const ui = process.env.NODE_ENV === 'production' ? `http://localhost:${port}` : 'http://localhost:5173';
  console.log(`\n  Admissions Portal API on http://127.0.0.1:${port}\n  Database: ${dbPath()}\n  Open the portal: ${ui}\n`);
});
if (process.env.DISABLE_SCHEDULER !== '1') startScheduler();

const shutdown = async () => {
  stopScheduler();
  await closeAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
