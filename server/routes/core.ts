import { Router } from 'express';
import { all, audit, byId, get, insert, isHosted, nowIso, run, update, todayIso } from '../db/index.js';
import { normalizeUniversityName, domainFromUrl } from '../lib/normalize.js';
import { allSettings, getSetting, setSetting } from '../lib/settings.js';
import { encryptSecret, keyStorage } from '../lib/crypto.js';
import { kickWorkers } from '../research/queue.js';
import { activeProvider, clearPause, keyStatus, researchConfigured } from '../research/providers.js';
import { waitUntil } from '@vercel/functions';
import { getProfile, listPrograms, notify, recordHistory, updateTracked, groupBy } from '../lib/services.js';
import { profileCompleteness } from '../lib/eligibility.js';
import * as C from '../../shared/constants.js';
import { SUBMITTED_STATUSES, STARTED_STATUSES } from '../../shared/constants.js';

export const coreRouter = Router();

coreRouter.get('/meta', (_req, res) => {
  res.json({
    ...C,
    aiConfigured: researchConfigured(),
    researchProvider: activeProvider(),
    researchKeys: keyStatus(),
    aiKeySource: process.env.ANTHROPIC_API_KEY ? 'environment' : getSetting<any>('ai')?.api_key_enc ? 'settings (encrypted)' : null,
    keyStorage,
    hosted: isHosted(),
    today: todayIso(),
  });
});

// ---------------------------------------------------------------- profile
coreRouter.get('/profile', (_req, res) => {
  const p = getProfile();
  res.json({ profile: p, completeness: profileCompleteness(p) });
});

coreRouter.put('/profile', (req, res) => {
  const body = { ...req.body };
  delete body.id;
  update('applicant_profile', 1, body);
  audit('profile', 1, 'update', { fields: Object.keys(body) });
  const p = getProfile();
  res.json({ profile: p, completeness: profileCompleteness(p) });
});

// ---------------------------------------------------------------- universities
function universityStats() {
  const programs = listPrograms({ archived: 'all' }).filter((p) => !p.archived);
  const byUni = groupBy(programs, 'university_id');
  const apps = all(`SELECT a.status, p.university_id FROM applications a JOIN programs p ON p.id = a.program_id WHERE a.archived = 0`);
  const appsByUni = groupBy(apps, 'university_id');
  return { byUni, appsByUni };
}

coreRouter.get('/universities', (req, res) => {
  const q = req.query as Record<string, string>;
  const where = [q.archived === '1' ? 'u.archived = 1' : q.archived === 'all' ? '1=1' : 'u.archived = 0'];
  const params: any[] = [];
  if (q.tier) { where.push('u.tier = ?'); params.push(Number(q.tier)); }
  if (q.country) { where.push('u.country = ?'); params.push(q.country); }
  if (q.q) { where.push('(u.name LIKE ? OR u.official_name LIKE ? OR u.country LIKE ? OR u.city LIKE ?)'); params.push(...Array(4).fill(`%${q.q}%`)); }
  const unis = all(`SELECT u.*, (SELECT MIN(rank_value) FROM university_rankings r WHERE r.university_id = u.id AND r.scope = 'Global') AS best_rank
    FROM universities u WHERE ${where.join(' AND ')} ORDER BY u.tier, u.name`, params);
  const { byUni, appsByUni } = universityStats();
  const today = todayIso();
  const jobs = new Map(all(`SELECT * FROM research_jobs WHERE id IN (SELECT MAX(id) FROM research_jobs GROUP BY university_id)`).map((j) => [j.university_id, j]));
  let rows = unis.map((u) => {
    const job = jobs.get(u.id);
    const progs = byUni.get(u.id) ?? [];
    const apps = appsByUni.get(u.id) ?? [];
    const nextDeadline = progs.map((p) => p.next_deadline).filter((d): d is string => !!d && d >= today).sort()[0] ?? null;
    return {
      ...u,
      program_count: progs.length,
      eligible_programs: progs.filter((p) => p.eligibility.status === 'Eligible').length,
      potentially_eligible_programs: progs.filter((p) => p.eligibility.status === 'Potentially Eligible').length,
      spring_programs: progs.filter((p) => p.spring).length,
      fall_programs: progs.filter((p) => p.fall).length,
      categories: [...new Set(progs.map((p) => p.category).filter(Boolean))],
      applications_started: apps.filter((a) => STARTED_STATUSES.includes(a.status)).length,
      applications_total: apps.length,
      applications_submitted: apps.filter((a) => SUBMITTED_STATUSES.includes(a.status)).length,
      next_deadline: nextDeadline,
      shortlisted: progs.some((p) => p.shortlisted),
      research: job ? { status: job.status, error: job.error, programs_found: job.programs_found, programs_added: job.programs_added, finished_at: job.finished_at, started_at: job.started_at } : null,
    };
  });
  if (q.eligible === '1') rows = rows.filter((r) => r.eligible_programs + r.potentially_eligible_programs > 0);
  if (q.spring === '1') rows = rows.filter((r) => r.spring_programs > 0);
  if (q.fall === '1') rows = rows.filter((r) => r.fall_programs > 0);
  if (q.applied === '1') rows = rows.filter((r) => r.applications_total > 0);
  if (q.applied === '0') rows = rows.filter((r) => r.applications_total === 0);
  if (q.category) rows = rows.filter((r) => r.categories.includes(q.category));
  if (q.maxRank) rows = rows.filter((r) => r.best_rank != null && r.best_rank <= Number(q.maxRank));
  res.json(rows);
});

coreRouter.post('/universities', (req, res) => {
  const b = req.body ?? {};
  if (!b.name?.trim()) return res.status(400).json({ error: 'Name is required' });
  const normalized = normalizeUniversityName(b.name);
  const dup = get('SELECT id, name FROM universities WHERE normalized_name = ?', [normalized]);
  if (dup) return res.status(409).json({ error: `Duplicate of existing university "${dup.name}"`, duplicate_id: dup.id });
  const id = insert('universities', {
    ...b, name: b.name.trim(), normalized_name: normalized, domain: b.domain || domainFromUrl(b.website),
    tier: Number(b.tier ?? 2), origin: b.origin ?? 'manual',
  });
  audit('university', id, 'create', { name: b.name });
  res.status(201).json(byId('universities', id));
});

coreRouter.get('/universities/:id', (req, res) => {
  const id = Number(req.params.id);
  const u = get(`SELECT u.*, (SELECT MIN(rank_value) FROM university_rankings r WHERE r.university_id = u.id AND r.scope='Global') AS best_rank FROM universities u WHERE id = ?`, [id]);
  if (!u) return res.status(404).json({ error: 'Not found' });
  const programs = listPrograms({ university_id: String(id), archived: 'all' });
  const rankings = all('SELECT * FROM university_rankings WHERE university_id = ? ORDER BY year DESC', [id]);
  const applications = all(`SELECT a.id, a.status, a.updated_at, p.name AS program_name, i.season, i.year FROM applications a JOIN programs p ON p.id = a.program_id JOIN intakes i ON i.id = a.intake_id WHERE p.university_id = ?`, [id]);
  const notifications = all('SELECT * FROM notifications WHERE university_id = ? ORDER BY created_at DESC LIMIT 50', [id]);
  const history = all(`SELECT * FROM research_history WHERE (entity_type='university' AND entity_id = ?) OR (entity_type='program' AND entity_id IN (SELECT id FROM programs WHERE university_id = ?)) ORDER BY changed_at DESC LIMIT 100`, [id, id]);
  const sources = all(`SELECT * FROM sources WHERE (entity_type='university' AND entity_id = ?) ORDER BY discovered_at DESC`, [id]);
  const scholarships = all('SELECT * FROM scholarships WHERE university_id = ? ORDER BY deadline', [id]);
  res.json({ ...u, programs, rankings, applications, notifications, history, sources, scholarships });
});

coreRouter.patch('/universities/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = { ...req.body };
  if (b.name) {
    b.normalized_name = normalizeUniversityName(b.name);
    const dup = get('SELECT id, name FROM universities WHERE normalized_name = ? AND id != ?', [b.normalized_name, id]);
    if (dup) return res.status(409).json({ error: `Another university "${dup.name}" has the same name` });
  }
  if (b.website && !b.domain) b.domain = domainFromUrl(b.website);
  if (b.tier != null) b.tier = Number(b.tier);
  const u = updateTracked('universities', 'university', id, b, 'user');
  audit('university', id, 'update', { fields: Object.keys(b) });
  res.json(u);
});

coreRouter.post('/universities/:id/tier', (req, res) => {
  const id = Number(req.params.id);
  const tier = Number(req.body?.tier);
  if (![1, 2].includes(tier)) return res.status(400).json({ error: 'tier must be 1 or 2' });
  const before = byId('universities', id);
  if (!before) return res.status(404).json({ error: 'Not found' });
  // Only the tier column changes; programs, intakes, applications and history are untouched.
  updateTracked('universities', 'university', id, { tier }, 'user');
  audit('university', id, 'tier_change', { from: before.tier, to: tier });
  if (before.tier !== tier && tier === 1) {
    notify({ type: 'Tier change', title: `${before.name} moved to Tier 1 shortlist`, university_id: id, verification_status: 'Officially Verified', dedupe_key: `tier:${id}:${tier}:${nowIso()}` });
  }
  res.json(byId('universities', id));
});

coreRouter.post('/universities/:id/archive', (req, res) => {
  const id = Number(req.params.id);
  const archived = req.body?.archived === false ? 0 : 1;
  update('universities', id, { archived });
  audit('university', id, archived ? 'archive' : 'unarchive');
  res.json(byId('universities', id));
});

coreRouter.post('/universities/:id/rankings', (req, res) => {
  const id = insert('university_rankings', { ...req.body, university_id: Number(req.params.id) });
  audit('university', Number(req.params.id), 'ranking_add', req.body);
  res.status(201).json(byId('university_rankings', id));
});
coreRouter.delete('/rankings/:id', (req, res) => {
  run('DELETE FROM university_rankings WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

coreRouter.post('/universities/:id/scholarships', (req, res) => {
  const id = insert('scholarships', { ...req.body, university_id: Number(req.params.id) });
  res.status(201).json(byId('scholarships', id));
});
coreRouter.patch('/scholarships/:id', (req, res) => {
  update('scholarships', Number(req.params.id), req.body);
  res.json(byId('scholarships', Number(req.params.id)));
});
coreRouter.delete('/scholarships/:id', (req, res) => {
  run('DELETE FROM scholarships WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- sources
coreRouter.post('/sources', (req, res) => {
  const b = req.body ?? {};
  if (!b.url || !b.entity_type || !b.entity_id) return res.status(400).json({ error: 'url, entity_type, entity_id required' });
  run(`INSERT INTO sources (url, title, source_type, is_official, entity_type, entity_id, discovered_at, verification_status, confidence, notes)
       VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(url, entity_type, entity_id) DO UPDATE SET title=excluded.title, source_type=excluded.source_type, is_official=excluded.is_official, notes=excluded.notes`,
    [b.url, b.title, b.source_type ?? 'Other', b.is_official ? 1 : 0, b.entity_type, Number(b.entity_id), nowIso(), b.verification_status ?? 'Unverified', b.confidence, b.notes]);
  res.status(201).json({ ok: true });
});
coreRouter.patch('/sources/:id', (req, res) => {
  const b = { ...req.body };
  if (b.verification_status === 'Officially Verified') b.last_verified_at = nowIso();
  update('sources', Number(req.params.id), b);
  res.json(byId('sources', Number(req.params.id)));
});
coreRouter.delete('/sources/:id', (req, res) => {
  run('DELETE FROM sources WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

/** Mark any record as verified "now" (records history). */
coreRouter.post('/verify', (req, res) => {
  const { entity_type, entity_id, verification_status = 'Officially Verified', source_url } = req.body ?? {};
  const table: Record<string, [string, string]> = {
    university: ['universities', 'id'], program: ['programs', 'id'], intake: ['intakes', 'id'], requirements: ['program_requirements', 'program_id'], deadline: ['intake_deadlines', 'id'],
  };
  const t = table[entity_type];
  if (!t) return res.status(400).json({ error: 'Unknown entity_type' });
  const before = get(`SELECT * FROM ${t[0]} WHERE ${t[1]} = ?`, [Number(entity_id)]);
  if (!before) return res.status(404).json({ error: 'Not found' });
  const data: Record<string, any> = { verification_status };
  if ('last_verified_at' in before) data.last_verified_at = verification_status === 'Officially Verified' ? nowIso() : before.last_verified_at;
  if (source_url && 'source_url' in before) data.source_url = source_url;
  update(t[0], Number(entity_id), data, t[1]);
  recordHistory(entity_type, Number(entity_id), 'verification_status', before.verification_status, verification_status, 'user', source_url ?? null, 'other');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- settings & credentials
coreRouter.get('/settings', (_req, res) => {
  const s = allSettings();
  // Never return secrets – only whether each key is set.
  if (s.ai) {
    const { api_key_enc, gemini_key_enc, tavily_key_enc, ...rest } = s.ai;
    s.ai = { ...rest, api_key_set: !!api_key_enc, gemini_key_set: !!gemini_key_enc, tavily_key_set: !!tavily_key_enc };
  }
  const jobs = all('SELECT * FROM scheduled_jobs ORDER BY id');
  res.json({ settings: s, jobs });
});

coreRouter.put('/settings/:key', (req, res) => {
  const key = req.params.key;
  let value = req.body?.value;
  if (key === 'ai') {
    const current = getSetting<any>('ai');
    value = { ...current, ...value };
    // Plain keys arrive once, are encrypted, and are never stored or returned in clear text.
    for (const [plain, enc] of [['api_key', 'api_key_enc'], ['gemini_key', 'gemini_key_enc'], ['tavily_key', 'tavily_key_enc']] as const) {
      if (typeof value[plain] === 'string') {
        if (value[plain].trim()) value[enc] = encryptSecret(value[plain].trim());
        else delete value[enc];
      }
      delete value[plain];
    }
    delete value.api_key_set; delete value.gemini_key_set; delete value.tavily_key_set;
  }
  setSetting(key, value);
  audit('settings', null, 'update', { key });
  if (key === 'ai' && researchConfigured()) { clearPause(); const p = kickWorkers(); if (isHosted()) waitUntil(p); } // start queued research now that keys exist
  res.json({ ok: true });
});

coreRouter.patch('/jobs/:name', (req, res) => {
  const b = req.body ?? {};
  const job = get('SELECT * FROM scheduled_jobs WHERE name = ?', [req.params.name]);
  if (!job) return res.status(404).json({ error: 'Unknown job' });
  const data: any = {};
  if (b.frequency) {
    if (!C.FREQUENCIES.includes(b.frequency) && b.frequency !== 'hourly') return res.status(400).json({ error: 'Invalid frequency' });
    data.frequency = b.frequency;
  }
  if (b.enabled != null) data.enabled = b.enabled ? 1 : 0;
  if (b.paused != null) data.paused = b.paused ? 1 : 0;
  if (b.next_run_at !== undefined) data.next_run_at = b.next_run_at;
  const keys = Object.keys(data);
  if (keys.length) run(`UPDATE scheduled_jobs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE name = ?`, [...keys.map((k) => data[k]), req.params.name]);
  audit('job', job.id, 'update', data);
  res.json(get('SELECT * FROM scheduled_jobs WHERE name = ?', [req.params.name]));
});

coreRouter.get('/credentials', (_req, res) => {
  res.json(all('SELECT id, label, portal_url, username, created_at, updated_at FROM credentials ORDER BY label'));
});
coreRouter.post('/credentials', (req, res) => {
  const { label, portal_url, username, password } = req.body ?? {};
  if (!label || !password) return res.status(400).json({ error: 'label and password are required' });
  const id = insert('credentials', { label, portal_url, username, secret_enc: encryptSecret(String(password)) });
  audit('credential', id, 'create', { label }); // never log the secret
  res.status(201).json({ id, label, portal_url, username });
});
coreRouter.delete('/credentials/:id', (req, res) => {
  run('DELETE FROM credentials WHERE id = ?', [Number(req.params.id)]);
  audit('credential', Number(req.params.id), 'delete');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- saved views
coreRouter.get('/saved-views', (req, res) => {
  const page = req.query.page as string | undefined;
  res.json(page ? all('SELECT * FROM saved_views WHERE page = ? ORDER BY name', [page]) : all('SELECT * FROM saved_views ORDER BY page, name'));
});
coreRouter.post('/saved-views', (req, res) => {
  const { page, name, filters } = req.body ?? {};
  if (!page || !name) return res.status(400).json({ error: 'page and name required' });
  run('INSERT INTO saved_views (page, name, filters_json, created_at) VALUES (?,?,?,?) ON CONFLICT(page, name) DO UPDATE SET filters_json = excluded.filters_json', [page, name, JSON.stringify(filters ?? {}), nowIso()]);
  res.status(201).json({ ok: true });
});
coreRouter.delete('/saved-views/:id', (req, res) => {
  run('DELETE FROM saved_views WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- global search
coreRouter.get('/search', (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) return res.json({ universities: [], programs: [], applications: [], deadlines: [], scholarships: [] });
  const like = `%${q}%`;
  const universities = all('SELECT id, name, country, tier FROM universities WHERE archived = 0 AND (name LIKE ? OR official_name LIKE ? OR country LIKE ? OR city LIKE ?) LIMIT 10', [like, like, like, like]);
  const programs = listPrograms({ q }).slice(0, 15).map((p) => ({ id: p.id, name: p.name, university_name: p.university_name, tier: p.tier, eligibility: p.eligibility.status, degree_type: p.degree_type }));
  const lower = q.toLowerCase();
  const eligMatch = C.ELIGIBILITY_STATUSES.find((s) => s.toLowerCase() === lower);
  const eligPrograms = eligMatch ? listPrograms({ eligibility: eligMatch }).slice(0, 15).map((p) => ({ id: p.id, name: p.name, university_name: p.university_name, tier: p.tier, eligibility: p.eligibility.status, degree_type: p.degree_type })) : [];
  const applications = all(`SELECT a.id, a.status, p.name AS program_name, u.name AS university_name, i.season, i.year FROM applications a
    JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id JOIN intakes i ON i.id = a.intake_id
    WHERE a.status LIKE ? OR p.name LIKE ? OR u.name LIKE ? OR (i.season || ' ' || i.year) LIKE ? LIMIT 10`, [like, like, like, like]);
  const deadlines = all(`SELECT d.id, d.kind, d.date, i.season, i.year, p.id AS program_id, p.name AS program_name, u.name AS university_name FROM intake_deadlines d
    JOIN intakes i ON i.id = d.intake_id JOIN programs p ON p.id = i.program_id JOIN universities u ON u.id = p.university_id
    WHERE d.date LIKE ? OR d.kind LIKE ? OR (i.season || ' ' || i.year) LIKE ? ORDER BY d.date LIMIT 10`, [like, like, like]);
  const scholarships = all(`SELECT s.id, s.name, s.deadline, u.name AS university_name, s.university_id FROM scholarships s LEFT JOIN universities u ON u.id = s.university_id WHERE s.name LIKE ? OR s.eligibility LIKE ? LIMIT 10`, [like, like]);
  const feeWaivers = /waiver/i.test(q) ? all(`SELECT f.application_id AS id, f.status, p.name AS program_name, u.name AS university_name FROM fee_waivers f JOIN applications a ON a.id = f.application_id JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id LIMIT 10`) : [];
  res.json({ universities, programs: [...programs, ...eligPrograms.filter((e) => !programs.some((p) => p.id === e.id))], applications, deadlines, scholarships, feeWaivers });
});

coreRouter.get('/audit', (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 200), 1000);
  res.json(all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?', [limit]));
});
