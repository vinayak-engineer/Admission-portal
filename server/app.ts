import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { PROJECT_ROOT, isHosted } from './db/index.js';
import { isCronAuthorized, loginHandler, logoutHandler, meHandler, requireAuth } from './lib/auth.js';
import { runDueJobs } from './scheduler.js';
import { researchRouter } from './routes/research.js';
import { drainQueue, kickWorkers } from './research/queue.js';
import { coreRouter } from './routes/core.js';
import { programsRouter } from './routes/programs.js';
import { applicationsRouter } from './routes/applications.js';
import { dashboardRouter } from './routes/dashboard.js';
import { discoveryRouter } from './routes/discovery.js';
import { automationRouter } from './routes/automation.js';
import { dataRouter } from './routes/data.js';
import { mockPortalRouter } from './automation/mockPortal.js';

const ALLOWED_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // Local-only access control:
  //  1. Reject requests whose Host header is not localhost (blocks DNS-rebinding attacks).
  //  2. Mutating API requests must carry X-Portal-Client. Browsers cannot add custom headers to
  //     cross-site requests without a CORS preflight, which this server never approves – so other
  //     websites you visit cannot change your data.
  // On Vercel the portal is reached via its public domain; access is protected by the password login instead.
  const hosted = isHosted();
  if (hosted) app.set('trust proxy', true);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const host = req.headers.host ?? '';
    if (!hosted && !ALLOWED_HOSTS.test(host)) return res.status(403).json({ error: 'Forbidden host' });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (req.path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-portal-client'] !== '1') {
      return res.status(403).json({ error: 'Missing X-Portal-Client header' });
    }
    next();
  });
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.post('/api/auth/login', loginHandler);
  app.post('/api/auth/logout', logoutHandler);
  app.get('/api/auth/me', meHandler);
  app.use(requireAuth);
  // Scheduled jobs on Vercel: Vercel Cron calls this daily; it runs whatever jobs are due.
  app.get('/api/cron/tick', async (req, res) => {
    if (!isCronAuthorized(req)) return res.status(401).json({ error: 'Unauthorized' });
    const ran = await runDueJobs();
    await kickWorkers(); // resume any queued research
    res.json({ ran });
  });
  // Research worker (started by the app itself; protected by CRON_SECRET). Processes queued universities
  // within the serverless time limit, then hands over to a fresh invocation if more are waiting.
  app.post('/api/research/worker', async (req, res) => {
    if (!isCronAuthorized(req)) return res.status(401).json({ error: 'Unauthorized' });
    const started = Date.now();
    const result = await drainQueue({ deadline: isHosted() ? started + 290_000 : undefined });
    // Hand over only if this worker actually did work and stopped because of the time limit.
    // (A worker that found no free slot must not start another one, or workers would loop.)
    if (result.remaining > 0 && result.processed > 0) await kickWorkers(1);
    res.json(result);
  });
  app.use('/api', coreRouter);
  app.use('/api', programsRouter);
  app.use('/api', applicationsRouter);
  app.use('/api', dashboardRouter);
  app.use('/api', discoveryRouter);
  app.use('/api', automationRouter);
  app.use('/api', dataRouter);
  app.use('/api', researchRouter);
  // A local fake university portal used to test/demo the automation agent safely (local app only).
  if (!hosted) app.use('/mock-portal', mockPortalRouter);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  const dist = path.join(PROJECT_ROOT, 'dist');
  if (process.env.NODE_ENV === 'production' && fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const msg = String(err?.message ?? err);
    let status = err?.status ?? 500;
    if (/UNIQUE constraint failed/i.test(msg)) status = 409;
    else if (/CHECK constraint failed|NOT NULL constraint failed|FOREIGN KEY constraint failed|ZodError|Invalid/i.test(msg) || err?.name === 'ZodError') status = 400;
    if (status >= 500) console.error('[api error]', msg);
    res.status(status).json({ error: friendlyError(msg), detail: status >= 500 ? undefined : msg });
  });
  return app;
}

function friendlyError(msg: string) {
  if (/UNIQUE constraint failed: universities.normalized_name/.test(msg)) return 'A university with this name already exists.';
  if (/UNIQUE constraint failed: programs/.test(msg)) return 'This program already exists at this university with the same degree type.';
  if (/UNIQUE constraint failed: intakes/.test(msg)) return 'This intake (season + year) already exists for the program.';
  if (/UNIQUE constraint failed: applications/.test(msg)) return 'An application for this program and intake already exists.';
  if (/uq_shortlist|UNIQUE constraint failed: shortlists/.test(msg)) return 'Already shortlisted for this intake.';
  if (/CHECK constraint failed/.test(msg)) return 'A value is not allowed for this field.';
  if (/FOREIGN KEY constraint failed/.test(msg)) return 'This record is linked to other records (or a linked record does not exist).';
  return msg;
}
