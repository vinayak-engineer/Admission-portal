import { get, insert, isHosted, nowIso, run, update } from '../db/index.js';
import { getSetting } from '../lib/settings.js';
import { notify } from '../lib/services.js';
import type { RunCounters } from './ingest.js';
import { runPageMonitor, type fetchPageText } from './providers/pageMonitor.js';
import { runClaudeDiscovery, type ResearchTask } from './providers/claude.js';

let running = false;
const STALE_MS = 15 * 60_000;
/** Running = in this process, or a run row started recently by another (serverless) instance. */
export function isDiscoveryRunning() {
  if (running) return true;
  return !!get(`SELECT id FROM discovery_runs WHERE status = 'running' AND started_at > ?`, [new Date(Date.now() - STALE_MS).toISOString()]);
}
/** Runs left "running" by a crashed or timed-out instance are closed as failed. */
function failStaleRuns() {
  run(`UPDATE discovery_runs SET status = 'failed', finished_at = ?, errors_json = '[{"provider":"engine","error":"Run was interrupted (timeout or restart)"}]'
       WHERE status = 'running' AND started_at <= ?`, [nowIso(), new Date(Date.now() - STALE_MS).toISOString()]);
}

export interface RunOptions {
  trigger: 'scheduled' | 'manual' | 'retry';
  providers?: string[];
  retryOf?: number; // run id whose failed tasks should be retried
  fetcher?: typeof fetchPageText; // for tests
}

export async function runDiscovery(opts: RunOptions) {
  failStaleRuns();
  if (isDiscoveryRunning()) throw Object.assign(new Error('A discovery run is already in progress'), { status: 409 });
  running = true;
  // Vercel functions are stopped after 300 s, so a hosted run works within a time budget.
  const hosted = isHosted();
  const started = Date.now();
  const budget = Number(process.env.DISCOVERY_TIME_BUDGET_MS ?? 270_000);
  const cfg = getSetting<any>('discovery');
  const providers: string[] = opts.providers ?? cfg.providers ?? ['page_monitor', 'claude'];
  let retryMonitor: number[] | undefined;
  let retryTasks: ResearchTask[] | undefined;
  if (opts.retryOf) {
    const prev = get('SELECT errors_json FROM discovery_runs WHERE id = ?', [opts.retryOf]);
    const errs: any[] = prev?.errors_json ?? [];
    retryMonitor = errs.filter((e) => e.provider === 'page_monitor').map((e) => e.sourceId);
    retryTasks = errs.filter((e) => e.provider === 'claude').map((e) => e.task);
  }
  const runId = insert('discovery_runs', {
    trigger: opts.trigger, providers_json: providers, started_at: nowIso(), status: 'running',
    scope_json: { countries: cfg.countries, categories: cfg.program_categories, degree_types: cfg.degree_types, seasons: cfg.seasons, years: cfg.years },
  });
  const c: RunCounters = { runId, programs_found: 0, programs_added: 0, programs_updated: 0, universities_added: 0, notifications_created: 0, log: [] };
  const errors: any[] = [];
  let sourcesChecked = 0, unisScanned = 0, failedSearches = 0;
  let status = 'completed';
  try {
    if (providers.includes('page_monitor') && (!opts.retryOf || retryMonitor?.length)) {
      c.log.push('[monitor] checking official pages');
      const r = await runPageMonitor(c, { onlySourceIds: retryMonitor, fetcher: opts.fetcher, deadline: hosted ? started + 90_000 : undefined });
      sourcesChecked += r.checked;
      for (const f of r.failed) errors.push({ provider: 'page_monitor', ...f });
      c.log.push(`[monitor] checked ${r.checked}, failed ${r.failed.length}`);
    }
    if (providers.includes('claude') && (!opts.retryOf || retryTasks?.length)) {
      const r = await runClaudeDiscovery(c, { tasks: retryTasks, deadline: hosted ? started + budget : undefined });
      if ('skipped' in r && r.skipped) c.log.push(`[claude] skipped: ${r.skipped}`);
      unisScanned += (r as any).scanned ?? 0;
      for (const t of r.failedTasks as any[]) { errors.push({ provider: 'claude', task: t, error: t.error }); failedSearches++; }
    }
    if (errors.length) status = 'completed_with_errors';
  } catch (e: any) {
    status = 'failed';
    errors.push({ provider: 'engine', error: String(e?.message ?? e) });
  } finally {
    running = false;
    update('discovery_runs', runId, {
      status, finished_at: nowIso(), sources_checked: sourcesChecked, universities_scanned: unisScanned,
      programs_found: c.programs_found, programs_added: c.programs_added, programs_updated: c.programs_updated,
      universities_added: c.universities_added, notifications_created: c.notifications_created,
      failed_searches: failedSearches + errors.filter((e) => e.provider === 'page_monitor').length,
      errors_json: errors, log_json: c.log.slice(-500),
    });
  }
  if (status === 'failed') notify({ type: 'System', title: 'Discovery run failed', description: errors.map((e) => e.error).join('; ').slice(0, 400), dedupe_key: `runfail:${runId}`, discovery_run_id: runId });
  return get('SELECT * FROM discovery_runs WHERE id = ?', [runId]);
}
