// Automatic research queue: every university you add gets a research job. A worker picks jobs one at a
// time (a few workers may run in parallel) and researches the university with the configured engine
// (free: Tavily + Gemini, or Claude web research – see providers.ts).
//
// Locally the worker runs in the background of the server process. On Vercel each worker is a
// serverless invocation of /api/research/worker that processes jobs within its time limit and then
// hands over to a fresh invocation, so any number of universities can be researched.
import { all, get, insert, isHosted, nowIso, run, update } from '../db/index.js';
import { notify } from '../lib/services.js';
import { NoApiKeyError } from '../discovery/providers/claude.js';
import { describeResearchError, getPause, maxParallel, researchConfigured, runResearch, setPause } from './providers.js';
import type { RunCounters } from '../discovery/ingest.js';

const STALE_MS = 12 * 60_000; // a job "running" this long was interrupted
const MAX_ATTEMPTS = 3;

export type ResearchFn = (uni: any, c: RunCounters) => Promise<unknown>;

/** Queue research for these universities (skips ones already queued or running). Returns how many were queued. */
export function enqueueResearch(universityIds: number[]): number {
  let n = 0;
  for (const id of [...new Set(universityIds)]) {
    const active = get(`SELECT id FROM research_jobs WHERE university_id = ? AND status IN ('queued','running')`, [id]);
    if (active) continue;
    insert('research_jobs', { university_id: id, status: 'queued', created_at: nowIso() });
    n++;
  }
  return n;
}

function recoverStale() {
  // A job claimed but never started (setup error / instance died at once) goes back quickly, without using an attempt.
  run(`UPDATE research_jobs SET status = 'queued', attempts = MAX(0, attempts - 1) WHERE status = 'running' AND discovery_run_id IS NULL AND started_at < ?`, [new Date(Date.now() - 2 * 60_000).toISOString()]);
  const cutoff = new Date(Date.now() - STALE_MS).toISOString();
  run(`UPDATE research_jobs SET status = 'failed', finished_at = ?, error = 'Research was interrupted repeatedly (time limit).'
       WHERE status = 'running' AND started_at < ? AND attempts >= ?`, [nowIso(), cutoff, MAX_ATTEMPTS]);
  run(`UPDATE research_jobs SET status = 'queued' WHERE status = 'running' AND started_at < ?`, [cutoff]);
}

/** Atomically claim the oldest queued job (safe with several workers). */
export function claimNext(): any | null {
  recoverStale();
  const running = get(`SELECT COUNT(*) AS n FROM research_jobs WHERE status = 'running'`)!.n;
  if (running >= maxParallel()) return null;
  for (let i = 0; i < 5; i++) {
    const next = get(`SELECT id FROM research_jobs WHERE status = 'queued' ORDER BY created_at, id LIMIT 1`);
    if (!next) return null;
    const r = run(`UPDATE research_jobs SET status = 'running', started_at = ?, attempts = attempts + 1, error = NULL WHERE id = ? AND status = 'queued'`, [nowIso(), next.id]);
    if (r.changes === 1) return get(`SELECT * FROM research_jobs WHERE id = ?`, [next.id]);
  }
  return null;
}

export async function processJob(job: any, researchFn: ResearchFn = runResearch) {
  const uni = get('SELECT * FROM universities WHERE id = ?', [job.university_id]);
  if (!uni) { update('research_jobs', job.id, { status: 'failed', error: 'University was deleted', finished_at: nowIso() }); return; }
  let runId: number;
  try {
    runId = insert('discovery_runs', { trigger: 'manual', providers_json: ['research'], scope_json: { university: uni.name }, status: 'running', started_at: nowIso() });
    update('research_jobs', job.id, { discovery_run_id: runId });
  } catch (e: any) {
    update('research_jobs', job.id, { status: 'failed', finished_at: nowIso(), error: `Could not start research (database error): ${String(e?.message ?? e).slice(0, 200)}` });
    return;
  }
  const c: RunCounters = { runId, programs_found: 0, programs_added: 0, programs_updated: 0, universities_added: 0, notifications_created: 0, log: [] };
  try {
    await researchFn(uni, c);
    run('UPDATE universities SET last_researched_at = ? WHERE id = ?', [nowIso(), uni.id]);
    update('research_jobs', job.id, { status: 'done', finished_at: nowIso(), programs_found: c.programs_found, programs_added: c.programs_added, programs_updated: c.programs_updated, log_json: c.log });
    update('discovery_runs', runId, { status: 'completed', finished_at: nowIso(), universities_scanned: 1, programs_found: c.programs_found, programs_added: c.programs_added, programs_updated: c.programs_updated, notifications_created: c.notifications_created, log_json: c.log });
    if (c.programs_found === 0) {
      notify({ type: 'System', title: `No matching courses found at ${uni.name}`, description: 'Research finished but found no programs in your areas of interest. Check the university name or try "Research again".', university_id: uni.id, dedupe_key: `research-empty:${job.id}` });
    }
  } catch (e: any) {
    if (e instanceof NoApiKeyError) {
      // Not a real failure: keep the job waiting until a key is configured.
      update('research_jobs', job.id, { status: 'queued', attempts: Math.max(0, job.attempts - 1), started_at: null, error: e.message });
      update('discovery_runs', runId, { status: 'cancelled', finished_at: nowIso(), log_json: [e.message] });
      return;
    }
    const { message, retryable, pauseUntil } = describeResearchError(e);
    if (pauseUntil) {
      // A free quota ran out: pause the whole queue and put this job back without counting an attempt.
      setPause(pauseUntil, message);
      update('research_jobs', job.id, { status: 'queued', attempts: Math.max(0, job.attempts - 1), started_at: null, error: message, log_json: c.log });
      update('discovery_runs', runId, { status: 'cancelled', finished_at: nowIso(), log_json: [...c.log, message] });
      return;
    }
    c.log.push(`[research] FAILED: ${message}`);
    const retry = retryable && job.attempts < MAX_ATTEMPTS;
    update('research_jobs', job.id, { status: retry ? 'queued' : 'failed', error: message, finished_at: retry ? null : nowIso(), log_json: c.log, programs_found: c.programs_found, programs_added: c.programs_added });
    update('discovery_runs', runId, { status: 'failed', finished_at: nowIso(), errors_json: [{ provider: 'research', error: message }], log_json: c.log, programs_found: c.programs_found, programs_added: c.programs_added });
  }
}

/** Process queued jobs until none are left or the deadline is near (a job needs ~2–4 minutes). */
export async function drainQueue(opts: { deadline?: number; researchFn?: ResearchFn } = {}) {
  let processed = 0;
  while ((opts.researchFn || researchConfigured()) && !getPause() && (!opts.deadline || opts.deadline - Date.now() > 200_000)) {
    const job = claimNext();
    if (!job) break;
    await processJob(job, opts.researchFn);
    processed++;
  }
  const remaining = get(`SELECT COUNT(*) AS n FROM research_jobs WHERE status = 'queued'`)!.n;
  return { processed, remaining };
}

// ---------------------------------------------------------------- starting workers
let localDraining = false;

/**
 * Make sure work is happening. Locally: start background workers in this process.
 * On Vercel: start fresh serverless worker invocations (each runs up to ~5 minutes).
 */
export async function kickWorkers(count = maxParallel()) {
  if (!researchConfigured() || getPause()) return; // no keys yet, or a free quota is used up – jobs wait
  const queued = get(`SELECT COUNT(*) AS n FROM research_jobs WHERE status = 'queued'`)!.n;
  if (!queued) return;
  if (!isHosted()) {
    if (localDraining || process.env.NODE_ENV === 'test') return;
    localDraining = true;
    const workers = Array.from({ length: Math.min(count, queued) }, () => drainQueue());
    Promise.all(workers).catch((e) => console.error('[research]', e)).finally(() => { localDraining = false; });
    return;
  }
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  if (!host || !process.env.CRON_SECRET) { console.error('[research] cannot start worker: missing host or CRON_SECRET'); return; }
  // Never start more workers than there are free slots.
  const running = get(`SELECT COUNT(*) AS n FROM research_jobs WHERE status = 'running'`)!.n;
  const n = Math.min(count, queued, Math.max(0, maxParallel() - running));
  if (n <= 0) return;
  await Promise.all(Array.from({ length: n }, () =>
    // Fire the request and move on – the worker keeps running on its own after we stop waiting.
    fetch(`https://${host}/api/research/worker`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.CRON_SECRET}`, 'X-Portal-Client': '1' }, signal: AbortSignal.timeout(2500) })
      .catch(() => { /* timeout expected: the worker continues */ })));
}

export function researchStatus() {
  recoverStale(); // the UI polls this, so interrupted jobs get picked up again promptly
  const counts = Object.fromEntries(all(`SELECT status, COUNT(*) AS n FROM research_jobs GROUP BY status`).map((r) => [r.status, r.n]));
  // Latest job per university
  const latest = all(`SELECT j.*, u.name AS university_name, u.tier FROM research_jobs j JOIN universities u ON u.id = j.university_id
    WHERE j.id IN (SELECT MAX(id) FROM research_jobs GROUP BY university_id) ORDER BY j.id DESC`);
  const active = latest.filter((j) => j.status === 'queued' || j.status === 'running');
  return { counts: { queued: counts.queued ?? 0, running: counts.running ?? 0, done: counts.done ?? 0, failed: counts.failed ?? 0 }, active: active.length, latest, pause: getPause() };
}

/**
 * One-time repair (Dec 2026): jobs that failed with the Turso column-name bug ("Could not start research
 * (database error)…TRIGGER") are put back in the queue once the fix is deployed. Runs only once.
 */
export function requeueColumnBugFailures() {
  const flag = get(`SELECT value_json FROM user_settings WHERE key = 'repair_trigger_case'`);
  if (flag) return 0;
  const r = run(`UPDATE research_jobs SET status = 'queued', attempts = 0, error = NULL, finished_at = NULL
                 WHERE status = 'failed' AND error LIKE 'Could not start research (database error)%'`);
  run(`INSERT OR REPLACE INTO user_settings (key, value_json, updated_at) VALUES ('repair_trigger_case', ?, ?)`, [JSON.stringify({ requeued: r.changes, at: nowIso() }), nowIso()]);
  return r.changes;
}
