import { Router } from 'express';
import { all, audit, get, isHosted, run } from '../db/index.js';
import { waitUntil } from '@vercel/functions';
import { getSetting, setSetting } from '../lib/settings.js';
import { runDiscovery, isDiscoveryRunning } from '../discovery/engine.js';
import { acceptPendingChange, rejectPendingChange } from '../discovery/ingest.js';
import { getAnthropicKey, planTasks } from '../discovery/providers/claude.js';
import { runJob, nextRunFrom } from '../scheduler.js';

export const discoveryRouter = Router();

discoveryRouter.get('/discovery/status', (_req, res) => {
  const job = get(`SELECT * FROM scheduled_jobs WHERE name = 'discovery'`);
  const last = get('SELECT * FROM discovery_runs ORDER BY id DESC LIMIT 1');
  const totals = get(`SELECT COUNT(*) AS runs, COALESCE(SUM(programs_added),0) AS programs_added, COALESCE(SUM(programs_updated),0) AS programs_updated,
    COALESCE(SUM(universities_scanned),0) AS universities_scanned, COALESCE(SUM(notifications_created),0) AS notifications, COALESCE(SUM(failed_searches),0) AS failed,
    COALESCE(SUM(sources_checked),0) AS sources_checked FROM discovery_runs`);
  const pending = get(`SELECT COUNT(*) AS n FROM pending_changes WHERE status IN ('Pending','Conflict')`)!.n;
  const cfg = getSetting<any>('discovery');
  res.json({
    running: isDiscoveryRunning(), job, last, totals, pendingChanges: pending,
    aiConfigured: !!getAnthropicKey(),
    mode: getAnthropicKey() ? 'Full (Claude web research + official page monitor)' : 'Limited (official page monitor only – add an Anthropic API key to enable web research)',
    externalServices: [
      { name: 'Official university websites', used: cfg.providers?.includes('page_monitor'), data: 'Plain HTTP GET of URLs stored in your database. No personal data sent.' },
      { name: 'Anthropic Claude API (web search + fetch)', used: cfg.providers?.includes('claude') && !!getAnthropicKey(), data: 'Search criteria only (countries, program areas, degree types, intake years, university names). No applicant profile data.' },
    ],
    plannedTasks: getAnthropicKey() ? planTasks().map((t) => t.label) : [],
    monitoredSources: get('SELECT COUNT(*) AS n FROM sources WHERE monitor = 1')!.n,
  });
});

discoveryRouter.post('/discovery/run', async (req, res) => {
  if (isDiscoveryRunning()) return res.status(409).json({ error: 'A discovery run is already in progress' });
  const providers = Array.isArray(req.body?.providers) ? req.body.providers : undefined;
  const retryOf = req.body?.retryOf ? Number(req.body.retryOf) : undefined;
  audit('discovery', null, 'manual_run', { providers, retryOf });
  // Run in the background; the UI polls /discovery/status.
  const work = runDiscovery({ trigger: retryOf ? 'retry' : 'manual', providers, retryOf })
    .then(() => {
      const job = get(`SELECT * FROM scheduled_jobs WHERE name = 'discovery'`);
      run(`UPDATE scheduled_jobs SET last_run_at = ?, next_run_at = COALESCE(next_run_at, ?) WHERE name = 'discovery'`, [new Date().toISOString(), nextRunFrom(job?.frequency ?? 'weekly')]);
    })
    .catch((e) => console.error('[discovery]', e?.message ?? e));
  // On Vercel, keep the function alive after responding until the run finishes (within its time budget).
  if (isHosted()) waitUntil(work);
  res.status(202).json({ started: true });
});

discoveryRouter.post('/discovery/pause', (_req, res) => {
  run(`UPDATE scheduled_jobs SET paused = 1 WHERE name = 'discovery'`);
  audit('discovery', null, 'pause');
  res.json({ ok: true });
});
discoveryRouter.post('/discovery/resume', (_req, res) => {
  run(`UPDATE scheduled_jobs SET paused = 0, next_run_at = COALESCE(next_run_at, ?) WHERE name = 'discovery'`, [new Date(Date.now() + 60_000).toISOString()]);
  audit('discovery', null, 'resume');
  res.json({ ok: true });
});

discoveryRouter.get('/discovery/runs', (_req, res) => {
  res.json(all('SELECT id, "trigger", providers_json, status, started_at, finished_at, sources_checked, universities_scanned, programs_found, programs_added, programs_updated, universities_added, notifications_created, failed_searches, errors_json FROM discovery_runs ORDER BY id DESC LIMIT 100'));
});
discoveryRouter.get('/discovery/runs/:id', (req, res) => {
  const r = get('SELECT * FROM discovery_runs WHERE id = ?', [Number(req.params.id)]);
  if (!r) return res.status(404).json({ error: 'Not found' });
  const records = all('SELECT * FROM discovery_records WHERE run_id = ? ORDER BY id', [r.id]);
  res.json({ ...r, records });
});

discoveryRouter.get('/discovery/config', (_req, res) => res.json(getSetting('discovery')));
discoveryRouter.put('/discovery/config', (req, res) => {
  const merged = { ...getSetting<any>('discovery'), ...(req.body ?? {}) };
  setSetting('discovery', merged);
  audit('discovery', null, 'config_update', Object.keys(req.body ?? {}));
  res.json(merged);
});

discoveryRouter.get('/pending-changes', (req, res) => {
  const status = (req.query.status as string) || 'open';
  const where = status === 'open' ? `pc.status IN ('Pending','Conflict')` : 'pc.status = ?';
  res.json(all(`SELECT pc.*,
      CASE pc.entity_type
        WHEN 'program' THEN (SELECT p.name FROM programs p WHERE p.id = pc.entity_id)
        WHEN 'requirements' THEN (SELECT p.name FROM programs p WHERE p.id = pc.entity_id)
        WHEN 'intake' THEN (SELECT p.name || ' – ' || i.season || ' ' || i.year FROM intakes i JOIN programs p ON p.id = i.program_id WHERE i.id = pc.entity_id)
        WHEN 'deadline' THEN (SELECT p.name || ' – ' || i.season || ' ' || i.year || ' – ' || d.kind FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id JOIN programs p ON p.id = i.program_id WHERE d.id = pc.entity_id)
      END AS entity_label,
      CASE pc.entity_type
        WHEN 'program' THEN pc.entity_id WHEN 'requirements' THEN pc.entity_id
        WHEN 'intake' THEN (SELECT program_id FROM intakes WHERE id = pc.entity_id)
        WHEN 'deadline' THEN (SELECT i.program_id FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id WHERE d.id = pc.entity_id)
      END AS program_id
    FROM pending_changes pc WHERE ${where} ORDER BY pc.detected_at DESC LIMIT 300`, status === 'open' ? [] : [status]));
});
discoveryRouter.post('/pending-changes/:id/accept', (req, res) => {
  const pc = acceptPendingChange(Number(req.params.id));
  audit('pending_change', pc.id, 'accept', { entity: pc.entity_type, field: pc.field });
  res.json({ ok: true });
});
discoveryRouter.post('/pending-changes/:id/reject', (req, res) => {
  const pc = rejectPendingChange(Number(req.params.id));
  audit('pending_change', pc.id, 'reject', { entity: pc.entity_type, field: pc.field });
  res.json({ ok: true });
});

discoveryRouter.post('/jobs/:name/run', async (req, res) => {
  const name = req.params.name;
  if (name === 'discovery') return res.status(400).json({ error: 'Use POST /api/discovery/run' });
  try {
    await runJob(name);
    res.json(get('SELECT * FROM scheduled_jobs WHERE name = ?', [name]));
  } catch (e: any) {
    res.status(e?.status ?? 500).json({ error: String(e?.message ?? e) });
  }
});
