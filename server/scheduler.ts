// Lightweight persistent scheduler. Job definitions/state live in the scheduled_jobs table, so
// schedules survive restarts. A missed run (PC was off) runs once at the next start-up.
import fs from 'node:fs';
import path from 'node:path';
import { all, get, nowIso, run, todayIso, DATA_DIR, raw, dbPath, isRemoteDb } from './db/index.js';
import { runDiscovery, isDiscoveryRunning } from './discovery/engine.js';
import { enqueueResearch, kickWorkers } from './research/queue.js';
import { activeProvider } from './research/providers.js';
import { addDays, listApplications, notify } from './lib/services.js';
import { getSetting } from './lib/settings.js';

const INTERVAL_DAYS: Record<string, number> = { hourly: 1 / 24, daily: 1, every_3_days: 3, weekly: 7, every_2_weeks: 14, monthly: 30 };

export function nextRunFrom(frequency: string, from = new Date()) {
  const d = new Date(from.getTime() + (INTERVAL_DAYS[frequency] ?? 7) * 86400_000);
  return d.toISOString();
}

export const JOBS: Record<string, () => Promise<string>> = {
  discovery: async () => {
    const r = await runDiscovery({ trigger: 'scheduled' });
    // With the free engine, keep data fresh by re-researching universities not checked for 30 days.
    let requeued = 0;
    if (activeProvider() === 'free') {
      const stale = all(`SELECT id FROM universities WHERE archived = 0 AND (last_researched_at IS NULL OR last_researched_at < ?)`, [new Date(Date.now() - 30 * 86400_000).toISOString()]).map((u) => u.id);
      requeued = enqueueResearch(stale);
      await kickWorkers();
    }
    return `run #${r?.id}: ${r?.status}${requeued ? `, ${requeued} universities queued for refresh` : ''}`;
  },
  deadline_reminders: async () => String(runDeadlineReminders()),
  intake_status_refresh: async () => String(refreshIntakeStatuses()),
  backup: async () => backupDatabase().file,
};

export async function runJob(name: string) {
  const job = get('SELECT * FROM scheduled_jobs WHERE name = ?', [name]);
  if (!job || !JOBS[name]) throw new Error(`Unknown job ${name}`);
  if (job.running && !(name === 'discovery' && !isDiscoveryRunning())) throw Object.assign(new Error('Job already running'), { status: 409 });
  run('UPDATE scheduled_jobs SET running = 1 WHERE name = ?', [name]);
  try {
    const out = await JOBS[name]();
    run('UPDATE scheduled_jobs SET running = 0, last_run_at = ?, next_run_at = ?, last_status = ?, last_error = NULL WHERE name = ?', [nowIso(), nextRunFrom(job.frequency), `ok: ${out}`.slice(0, 300), name]);
  } catch (e: any) {
    run('UPDATE scheduled_jobs SET running = 0, last_run_at = ?, next_run_at = ?, last_status = ?, last_error = ? WHERE name = ?', [nowIso(), nextRunFrom(job.frequency), 'error', String(e?.message ?? e).slice(0, 500), name]);
    throw e;
  }
}

/** Runs every job whose next_run_at has passed. Used by the local timer and by Vercel Cron (/api/cron/tick). */
export async function runDueJobs(): Promise<{ job: string; ok: boolean; error?: string }[]> {
  // A job flagged "running" for over 20 minutes was interrupted (crash, serverless timeout) – release it.
  run(`UPDATE scheduled_jobs SET running = 0 WHERE running = 1 AND (last_run_at IS NULL OR last_run_at < ?)`, [new Date(Date.now() - 20 * 60_000).toISOString()]);
  const due = all(`SELECT * FROM scheduled_jobs WHERE enabled = 1 AND paused = 0 AND running = 0 AND next_run_at IS NOT NULL AND next_run_at <= ?`, [nowIso()]);
  const out: { job: string; ok: boolean; error?: string }[] = [];
  for (const j of due) {
    try { await runJob(j.name); out.push({ job: j.name, ok: true }); } catch (e: any) {
      console.error(`[scheduler] ${j.name} failed:`, e?.message ?? e);
      out.push({ job: j.name, ok: false, error: String(e?.message ?? e) });
    }
  }
  return out;
}

let timer: NodeJS.Timeout | null = null;
export function startScheduler() {
  run('UPDATE scheduled_jobs SET running = 0'); // clear stale flags after a crash/restart
  const tick = () => runDueJobs().then(() => kickWorkers()).catch((e) => console.error('[scheduler]', e));
  setTimeout(tick, 5_000);
  timer = setInterval(tick, 60_000);
}
export function stopScheduler() {
  if (timer) clearInterval(timer);
}

/** Creates "Deadline approaching", "Application incomplete" and "Documents missing" notifications. */
export function runDeadlineReminders(today = todayIso()) {
  const days: number[] = getSetting('reminder_days') ?? [30, 14, 7, 3, 1];
  const maxDays = Math.max(...days, 0);
  let created = 0;
  const dl = all(`SELECT d.*, i.season, i.year, i.id AS intake_id, p.id AS program_id, p.name AS program_name, u.id AS university_id, u.name AS university_name,
      (SELECT a.id FROM applications a WHERE a.intake_id = i.id AND a.archived = 0 LIMIT 1) AS application_id,
      (SELECT a.status FROM applications a WHERE a.intake_id = i.id AND a.archived = 0 LIMIT 1) AS application_status,
      (SELECT COUNT(*) FROM shortlists s WHERE s.program_id = p.id) AS shortlisted
    FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id JOIN programs p ON p.id = i.program_id JOIN universities u ON u.id = p.university_id
    WHERE p.archived = 0 AND u.archived = 0 AND d.date >= ? AND d.date <= ?`, [today, addDays(today, maxDays)]);
  for (const d of dl) {
    // Only remind about programs you care about (shortlisted or with an application).
    if (!d.application_id && !d.shortlisted) continue;
    if (d.application_status && ['Submitted', 'Submission Confirmation Received', 'Under Review', 'Rejected', 'Withdrawn', 'Admission Offer Received', 'Conditional Offer'].includes(d.application_status) && /deadline/i.test(d.kind) && d.kind !== 'Scholarship deadline') continue;
    const left = Math.round((Date.parse(d.date) - Date.parse(today)) / 86400_000);
    const bucket = days.filter((x) => left <= x).sort((a, b) => a - b)[0];
    if (bucket == null) continue;
    created += notify({
      type: 'Deadline approaching', title: `${d.kind} in ${left} day${left === 1 ? '' : 's'}: ${d.program_name}`,
      description: `${d.university_name} • ${d.season} ${d.year} • ${d.date}${d.application_status ? ` • application: ${d.application_status}` : ' • not started'}`,
      university_id: d.university_id, program_id: d.program_id, intake_id: d.intake_id, application_id: d.application_id,
      verification_status: d.verification_status, dedupe_key: `remind:${d.id}:${bucket}:${d.date}`,
    }) ? 1 : 0;
  }
  // Incomplete applications / missing documents close to their deadline
  const warnDays = getSetting<any>('eligibility_rules')?.deadline_warning_days ?? 14;
  for (const a of listApplications()) {
    if (a.submitted || !a.deadline || a.deadline < today || a.deadline > addDays(today, warnDays)) continue;
    if (a.completion.percent < 100) {
      created += notify({ type: 'Application incomplete', title: `Application ${a.completion.percent}% complete – deadline ${a.deadline}`, description: `${a.university_name} • ${a.program_name} • next: ${a.next_action_effective}`, application_id: a.id, program_id: a.program_id, university_id: a.university_id, dedupe_key: `incomplete:${a.id}:${a.deadline}:${today.slice(0, 7)}` }) ? 1 : 0;
    }
    if (!a.docs.complete) {
      created += notify({ type: 'Documents missing', title: `${a.docs.pending} document(s) not ready – ${a.program_name}`, description: `${a.university_name} • missing: ${a.docs.missing.slice(0, 5).join(', ')}`, application_id: a.id, program_id: a.program_id, university_id: a.university_id, dedupe_key: `docs:${a.id}:${a.deadline}:${today.slice(0, 7)}` }) ? 1 : 0;
    }
  }
  return created;
}

/** Deterministic status updates from recorded dates only (never guesses availability). */
export function refreshIntakeStatuses(today = todayIso()) {
  let changed = 0;
  const intakes = all(`SELECT i.*, (SELECT MAX(date) FROM intake_deadlines d WHERE d.intake_id = i.id AND d.kind IN ('Application deadline','International deadline')) AS final_dl,
      (SELECT MAX(date) FROM intake_deadlines d WHERE d.intake_id = i.id AND d.kind = 'Priority deadline') AS prio_dl
    FROM intakes i WHERE i.status IN ('Open','Open – Priority Deadline Passed','Confirmed Available','Expected')`);
  for (const i of intakes) {
    let to: string | null = null;
    if (i.final_dl && i.final_dl < today && !i.rolling_admissions) to = 'Deadline Passed';
    else if (i.prio_dl && i.prio_dl < today && i.status === 'Open') to = 'Open – Priority Deadline Passed';
    if (to && to !== i.status) {
      run('UPDATE intakes SET status = ?, updated_at = ? WHERE id = ?', [to, nowIso(), i.id]);
      run('INSERT INTO research_history (entity_type, entity_id, field, old_value, new_value, change_kind, changed_by, note, changed_at) VALUES (?,?,?,?,?,?,?,?,?)',
        ['intake', i.id, 'status', i.status, to, 'intake', 'system', 'Derived from recorded deadline dates', nowIso()]);
      changed++;
    }
  }
  return changed;
}

export function backupDir() {
  return path.join(DATA_DIR, 'backups');
}

export function backupDatabase(label = 'auto') {
  if (dbPath() === ':memory:') return { file: '(in-memory database – nothing to back up)' };
  if (isRemoteDb()) return { file: '(hosted Turso database – backed up by Turso; use Export → JSON for your own copy)' };
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `portal-${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.db`);
  raw().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  fs.chmodSync(file, 0o600);
  const keep = getSetting<any>('backup')?.keep_last ?? 20;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(dir, f));
  return { file };
}
