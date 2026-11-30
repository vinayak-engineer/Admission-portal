// Vercel serverless entry: every /api/* request is handled by the same Express app used locally.
// The database connection (Turso) and defaults are set up once per warm function instance.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { openDb } from '../server/db/index.js';
import { ensureDefaults } from '../server/db/seed.js';
import { createApp } from '../server/app.js';
import { requeueColumnBugFailures } from '../server/research/queue.js';

let app: ReturnType<typeof createApp> | null = null;
let initError: string | null = null;

function init() {
  if (app || initError) return;
  try {
    openDb();
    ensureDefaults();
    requeueColumnBugFailures();
    app = createApp();
  } catch (e: any) {
    initError = String(e?.message ?? e);
    console.error('[init]', initError);
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  init();
  if (!app) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: `Server not configured: ${initError}`, code: 'SERVER_NOT_CONFIGURED' }));
    initError = null; // retry on the next request (e.g. after env vars are added and redeployed)
    return;
  }
  return (app as any)(req, res);
}
