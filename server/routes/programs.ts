import { Router } from 'express';
import { all, audit, byId, get, insert, nowIso, run, tx, update } from '../db/index.js';
import { classifyDegreeType, normalizeProgramName } from '../lib/normalize.js';
import { evaluateProgram, getProfile, listPrograms, notify, recordHistory, updateTracked } from '../lib/services.js';
import { PROGRAM_FAMILY, DEGREE_TYPES } from '../../shared/constants.js';

export const programsRouter = Router();

function prepareProgram(b: Record<string, any>, existing?: Record<string, any>) {
  const out = { ...b };
  if (out.name) out.normalized_name = normalizeProgramName(out.name);
  if (!out.degree_type && out.name && !existing) out.degree_type = classifyDegreeType(out.official_title || out.name);
  if (out.degree_type) {
    if (!DEGREE_TYPES.includes(out.degree_type)) throw Object.assign(new Error(`Invalid degree type ${out.degree_type}`), { status: 400 });
    out.program_family = PROGRAM_FAMILY[out.degree_type];
  }
  return out;
}

programsRouter.get('/programs', (req, res) => {
  res.json(listPrograms(req.query as any));
});

programsRouter.get('/programs/check-duplicate', (req, res) => {
  const { university_id, name, degree_type } = req.query as Record<string, string>;
  const norm = normalizeProgramName(name ?? '');
  const matches = all('SELECT id, name, degree_type FROM programs WHERE university_id = ? AND normalized_name = ?', [Number(university_id), norm]);
  res.json({ normalized: norm, exact: matches.find((m) => m.degree_type === degree_type) ?? null, similar: matches });
});

programsRouter.post('/programs', (req, res) => {
  const b = prepareProgram(req.body ?? {});
  if (!b.university_id || !b.name) return res.status(400).json({ error: 'university_id and name are required' });
  const dup = get('SELECT id, name FROM programs WHERE university_id = ? AND normalized_name = ? AND degree_type = ?', [b.university_id, b.normalized_name, b.degree_type]);
  if (dup) return res.status(409).json({ error: `Duplicate of existing program "${dup.name}"`, duplicate_id: dup.id });
  const id = tx(() => {
    const id = insert('programs', { ...b, origin: b.origin ?? 'manual' });
    insert('program_requirements', { program_id: id, ...(b.requirements ?? {}) });
    for (const it of b.intakes ?? []) insert('intakes', { ...it, program_id: id });
    return id;
  });
  audit('program', id, 'create', { name: b.name });
  res.status(201).json(byId('programs', id));
});

programsRouter.get('/programs/:id', (req, res) => {
  const id = Number(req.params.id);
  const p = get(`SELECT p.*, u.name AS university_name, u.tier, u.country, u.city, u.website AS university_website, u.domain AS university_domain
    FROM programs p JOIN universities u ON u.id = p.university_id WHERE p.id = ?`, [id]);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const requirements = get('SELECT * FROM program_requirements WHERE program_id = ?', [id]) ?? null;
  const intakes = all(`SELECT * FROM intakes WHERE program_id = ? ORDER BY year, CASE season WHEN 'Spring' THEN 1 WHEN 'Summer' THEN 2 WHEN 'Fall' THEN 3 ELSE 4 END`, [id]).map((i) => ({
    ...i, deadlines: all('SELECT * FROM intake_deadlines WHERE intake_id = ? ORDER BY date', [i.id]),
  }));
  const eligibility = evaluateProgram(id);
  const shortlist = all('SELECT * FROM shortlists WHERE program_id = ?', [id]);
  const applications = all('SELECT a.id, a.status, a.intake_id, i.season, i.year FROM applications a JOIN intakes i ON i.id = a.intake_id WHERE a.program_id = ?', [id]);
  const sources = all(`SELECT * FROM sources WHERE (entity_type = 'program' AND entity_id = ?) OR (entity_type = 'requirements' AND entity_id = ?) OR (entity_type='intake' AND entity_id IN (SELECT id FROM intakes WHERE program_id = ?)) ORDER BY discovered_at DESC`, [id, id, id]);
  const history = all(`SELECT * FROM research_history WHERE (entity_type IN ('program','requirements') AND entity_id = ?)
    OR (entity_type = 'intake' AND entity_id IN (SELECT id FROM intakes WHERE program_id = ?))
    OR (entity_type = 'deadline' AND entity_id IN (SELECT d.id FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id WHERE i.program_id = ?))
    ORDER BY changed_at DESC LIMIT 200`, [id, id, id]);
  const pending = all(`SELECT * FROM pending_changes WHERE status IN ('Pending','Conflict') AND ((entity_type IN ('program','requirements') AND entity_id = ?)
    OR (entity_type = 'intake' AND entity_id IN (SELECT id FROM intakes WHERE program_id = ?))
    OR (entity_type = 'deadline' AND entity_id IN (SELECT d.id FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id WHERE i.program_id = ?)))`, [id, id, id]);
  const scholarships = all('SELECT * FROM scholarships WHERE program_id = ? OR (university_id = ? AND program_id IS NULL)', [id, p.university_id]);
  const notifications = all('SELECT * FROM notifications WHERE program_id = ? ORDER BY created_at DESC LIMIT 30', [id]);
  res.json({ ...p, requirements, intakes, eligibility, shortlist, applications, sources, history, pending, scholarships, notifications });
});

programsRouter.patch('/programs/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = byId('programs', id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const b = prepareProgram(req.body ?? {}, existing);
  if (b.name || b.degree_type) {
    const dup = get('SELECT id, name FROM programs WHERE university_id = ? AND normalized_name = ? AND degree_type = ? AND id != ?',
      [b.university_id ?? existing.university_id, b.normalized_name ?? existing.normalized_name, b.degree_type ?? existing.degree_type, id]);
    if (dup) return res.status(409).json({ error: `Would duplicate existing program "${dup.name}"` });
  }
  if (b.verification_status === 'Officially Verified' && !b.last_verified_at) b.last_verified_at = nowIso();
  const before = evaluateProgram(id).status;
  const p = updateTracked('programs', 'program', id, b, 'user', b.source_url);
  audit('program', id, 'update', { fields: Object.keys(b) });
  res.json({ ...p, eligibility_before: before });
});

programsRouter.post('/programs/:id/archive', (req, res) => {
  const id = Number(req.params.id);
  const archived = req.body?.archived === false ? 0 : 1;
  updateTracked('programs', 'program', id, { archived }, 'user');
  audit('program', id, archived ? 'archive' : 'unarchive');
  res.json(byId('programs', id));
});

programsRouter.put('/programs/:id/requirements', (req, res) => {
  const id = Number(req.params.id);
  if (!byId('programs', id)) return res.status(404).json({ error: 'Not found' });
  const before = evaluateProgram(id);
  const b = { ...req.body };
  delete b.program_id;
  if (b.verification_status === 'Officially Verified' && !b.last_verified_at) b.last_verified_at = nowIso();
  if (!get('SELECT program_id FROM program_requirements WHERE program_id = ?', [id])) insert('program_requirements', { program_id: id });
  updateTracked('program_requirements', 'requirements', id, b, 'user', b.source_url, 'program_id');
  const after = evaluateProgram(id);
  if (before.status !== after.status) {
    const p = byId('programs', id)!;
    notify({ type: 'Eligibility changed', title: `Eligibility changed: ${p.name}`, description: `${before.status} → ${after.status} after requirements were updated.`, program_id: id, university_id: p.university_id, verification_status: b.verification_status ?? 'Unverified', dedupe_key: `elig:${id}:${nowIso()}` });
  }
  audit('requirements', id, 'update', { fields: Object.keys(b) });
  res.json({ requirements: get('SELECT * FROM program_requirements WHERE program_id = ?', [id]), eligibility: after, previous_status: before.status });
});

programsRouter.get('/programs/:id/eligibility', (req, res) => {
  res.json(evaluateProgram(Number(req.params.id)));
});

// ---------------------------------------------------------------- intakes
programsRouter.post('/programs/:id/intakes', (req, res) => {
  const program_id = Number(req.params.id);
  const b = req.body ?? {};
  const id = tx(() => {
    const id = insert('intakes', { ...b, program_id, year: Number(b.year) });
    for (const d of b.deadlines ?? []) if (d.date) insert('intake_deadlines', { ...d, intake_id: id });
    return id;
  });
  recordHistory('intake', id, 'created', null, `${b.season} ${b.year}: ${b.status ?? 'Information Unverified'}`, 'user', b.source_url ?? null, 'intake');
  audit('intake', id, 'create', { program_id, season: b.season, year: b.year });
  res.status(201).json(byId('intakes', id));
});

programsRouter.patch('/intakes/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = { ...req.body };
  if (b.year) b.year = Number(b.year);
  if (b.verification_status === 'Officially Verified' && !b.last_verified_at) b.last_verified_at = nowIso();
  const it = updateTracked('intakes', 'intake', id, b, 'user', b.source_url);
  audit('intake', id, 'update', { fields: Object.keys(b) });
  res.json(it);
});

programsRouter.delete('/intakes/:id', (req, res) => {
  const id = Number(req.params.id);
  const apps = get('SELECT COUNT(*) AS n FROM applications WHERE intake_id = ?', [id])!.n;
  if (apps) return res.status(409).json({ error: 'This intake has applications. Mark it "Not Offered" or "Closed" instead of deleting.' });
  const it = byId('intakes', id);
  run('DELETE FROM intakes WHERE id = ?', [id]);
  if (it) recordHistory('intake', id, 'deleted', `${it.season} ${it.year}`, null, 'user', null, 'intake');
  res.json({ ok: true });
});

programsRouter.post('/intakes/:id/deadlines', (req, res) => {
  const intake_id = Number(req.params.id);
  const b = req.body ?? {};
  if (!b.date || !b.kind) return res.status(400).json({ error: 'kind and date required' });
  const id = insert('intake_deadlines', { ...b, intake_id });
  recordHistory('deadline', id, 'date', null, b.date, 'user', b.source_url ?? null, 'deadline', b.kind);
  res.status(201).json(byId('intake_deadlines', id));
});

programsRouter.patch('/deadlines/:id', (req, res) => {
  const id = Number(req.params.id);
  const d = updateTracked('intake_deadlines', 'deadline', id, req.body ?? {}, 'user', req.body?.source_url);
  res.json(d);
});

programsRouter.delete('/deadlines/:id', (req, res) => {
  const id = Number(req.params.id);
  const d = byId('intake_deadlines', id);
  run('DELETE FROM intake_deadlines WHERE id = ?', [id]);
  if (d) recordHistory('deadline', id, 'date', d.date, null, 'user', null, 'deadline', `${d.kind} removed`);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- shortlist & compare
programsRouter.get('/shortlist', (_req, res) => {
  const rows = all(`SELECT s.*, p.name AS program_name, p.degree_type, p.category, p.tuition_amount, p.tuition_currency, p.duration_months, p.fee_waiver_available,
      p.funding_options, p.scholarship_options, p.career_outcomes, u.id AS university_id, u.name AS university_name, u.tier, u.country, u.city,
      i.season, i.year
    FROM shortlists s JOIN programs p ON p.id = s.program_id JOIN universities u ON u.id = p.university_id LEFT JOIN intakes i ON i.id = s.intake_id
    ORDER BY CASE s.priority WHEN 'Dream' THEN 1 WHEN 'High Priority' THEN 2 WHEN 'Target' THEN 3 WHEN 'Safe' THEN 4 WHEN 'Backup' THEN 5 ELSE 6 END, u.tier, u.name`);
  const progMap = new Map(listPrograms({ archived: 'all' }).map((p) => [p.id, p]));
  res.json(rows.map((r) => {
    const p = progMap.get(r.program_id);
    return { ...r, intake: r.season ? `${r.season} ${r.year}` : 'Any intake', eligibility: p?.eligibility, next_deadline: p?.next_deadline, best_rank: p?.best_rank, applications: p?.applications ?? [] };
  }));
});

programsRouter.post('/shortlist', (req, res) => {
  const { program_id, intake_id, priority, notes } = req.body ?? {};
  if (!program_id) return res.status(400).json({ error: 'program_id required' });
  const id = insert('shortlists', { program_id, intake_id: intake_id || null, priority: priority ?? 'Research Further', notes });
  audit('shortlist', id, 'create', { program_id, intake_id });
  res.status(201).json(byId('shortlists', id));
});
programsRouter.patch('/shortlist/:id', (req, res) => {
  update('shortlists', Number(req.params.id), req.body ?? {});
  res.json(byId('shortlists', Number(req.params.id)));
});
programsRouter.delete('/shortlist/:id', (req, res) => {
  run('DELETE FROM shortlists WHERE id = ?', [Number(req.params.id)]);
  audit('shortlist', Number(req.params.id), 'delete');
  res.json({ ok: true });
});

programsRouter.get('/compare', (req, res) => {
  const ids = String(req.query.ids ?? '').split(',').map(Number).filter(Boolean).slice(0, 6);
  const progs = listPrograms({ archived: 'all' }).filter((p) => ids.includes(p.id));
  const profile = getProfile();
  res.json(progs.map((p) => {
    const elig = evaluateProgram(p.id, profile);
    const req = get('SELECT * FROM program_requirements WHERE program_id = ?', [p.id]);
    const scholarships = all('SELECT name, amount, deadline FROM scholarships WHERE program_id = ? OR (university_id = ? AND program_id IS NULL)', [p.id, p.university_id]);
    return { ...p, eligibility_detail: elig, requirements: req, scholarships };
  }));
});
