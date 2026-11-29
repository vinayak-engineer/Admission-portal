import { all, get, insert, nowIso, run, todayIso, update, audit, tx } from '../db/index.js';
import { assessEligibility, type EligibilityResult } from './eligibility.js';
import { computeCompletion, deriveMilestones, deriveNextAction, summarizeDocs, type DocRow } from './completion.js';
import { getSetting } from './settings.js';
import { DEFAULT_SECTIONS, DOCUMENT_CATALOG, STATUS_TO_STAGE, SUBMITTED_STATUSES, STARTED_STATUSES, type ApplicationStatus } from '../../shared/constants.js';

type Row = Record<string, any>; // eslint-disable-line

// ---------------------------------------------------------------- history / notifications
const IMPORTANT_FIELDS: Record<string, Record<string, string>> = {
  program: {
    tuition_amount: 'tuition', tuition_currency: 'tuition', application_fee: 'application_fee', fee_waiver_available: 'fee_waiver',
    fee_waiver_eligibility: 'fee_waiver', fee_waiver_deadline: 'fee_waiver', archived: 'availability', name: 'other', degree_type: 'other',
  },
  intake: { status: 'intake', is_confirmed: 'intake', rolling_admissions: 'intake' },
  deadline: { date: 'deadline', kind: 'deadline' },
  requirements: { '*': 'eligibility' },
  university: { tier: 'other', application_fee: 'application_fee', fee_waiver_info: 'fee_waiver' },
};

export function changeKind(entity: string, field: string): string | null {
  const m = IMPORTANT_FIELDS[entity];
  if (!m) return null;
  return m[field] ?? m['*'] ?? null;
}

function same(a: any, b: any) {
  const norm = (v: any) => (v === undefined || v === '' ? null : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));
  return norm(a) === norm(b);
}

/** Update a row and record field-level history for tracked fields. */
export function updateTracked(table: string, entity: string, id: number, data: Row, by: string, sourceUrl?: string | null, idCol = 'id') {
  const before = get(`SELECT * FROM ${table} WHERE ${idCol} = ?`, [id]);
  if (!before) throw Object.assign(new Error(`${entity} ${id} not found`), { status: 404 });
  tx(() => {
    update(table, id, data, idCol);
    for (const [k, v] of Object.entries(data)) {
      if (!(k in before) || ['updated_at', 'created_at'].includes(k)) continue;
      const kind = changeKind(entity, k);
      if (!kind) continue;
      if (same(before[k], v)) continue;
      recordHistory(entity, id, k, before[k], v, by, sourceUrl ?? null, kind);
    }
  });
  return get(`SELECT * FROM ${table} WHERE ${idCol} = ?`, [id]);
}

export function recordHistory(entity: string, id: number, field: string, oldV: any, newV: any, by: string, sourceUrl: string | null, kind: string | null, note?: string) {
  const s = (v: any) => (v == null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
  run('INSERT INTO research_history (entity_type, entity_id, field, old_value, new_value, change_kind, changed_by, source_url, note, changed_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [entity, id, field, s(oldV), s(newV), kind, by, sourceUrl, note ?? null, nowIso()]);
}

export interface NotifyInput {
  type: string; title: string; description?: string | null;
  university_id?: number | null; program_id?: number | null; intake_id?: number | null; application_id?: number | null;
  source_url?: string | null; verification_status?: string | null; confidence?: string | null;
  dedupe_key?: string | null; discovery_run_id?: number | null;
}

/** Creates a notification unless disabled in preferences or already created (dedupe_key). Returns id or null. */
export function notify(n: NotifyInput): number | null {
  const prefs = getSetting<Record<string, boolean>>('notification_prefs') || {};
  if (prefs[n.type] === false) return null;
  if (n.university_id) {
    const u = get('SELECT notification_prefs_json FROM universities WHERE id = ?', [n.university_id]);
    if (u?.notification_prefs_json?.muted) return null;
  }
  if (n.dedupe_key && get('SELECT id FROM notifications WHERE dedupe_key = ?', [n.dedupe_key])) return null;
  return insert('notifications', { ...n, verification_status: n.verification_status ?? 'Unverified', created_at: nowIso() });
}

// ---------------------------------------------------------------- profile & eligibility
export function getProfile(): Row {
  return get('SELECT * FROM applicant_profile WHERE id = 1') ?? {};
}

export function eligibilityOpts() {
  const rules = getSetting<any>('eligibility_rules');
  return { cgpaToPercentageMultiplier: rules.cgpa_to_percentage_multiplier, moiCountsAsEnglishProof: rules.moi_counts_as_english_proof };
}

export function evaluateProgram(programId: number, profile = getProfile()): EligibilityResult {
  const p = get('SELECT * FROM programs WHERE id = ?', [programId]);
  const req = get('SELECT * FROM program_requirements WHERE program_id = ?', [programId]);
  return assessEligibility(profile, req, p ?? {}, eligibilityOpts());
}

// ---------------------------------------------------------------- programs (courses)
export interface ProgramFilters {
  q?: string; tier?: string; country?: string; university_id?: string; degree_type?: string; family?: string; category?: string;
  season?: string; year?: string; eligibility?: string; shortlisted?: string; applied?: string; feeWaiver?: string;
  deadlineWithin?: string; origin?: string; archived?: string; sort?: string; verification?: string;
}

export function intakeLabel(i: { season: string; year: number }) {
  return `${i.season} ${i.year}`;
}

function primaryDeadline(deadlines: Row[]): Row | null {
  const order = ['Application deadline', 'International deadline', 'Priority deadline'];
  for (const k of order) {
    const d = deadlines.find((x) => x.kind === k);
    if (d) return d;
  }
  return null;
}

export function listPrograms(f: ProgramFilters = {}) {
  const profile = getProfile();
  const opts = eligibilityOpts();
  const today = todayIso();
  const where: string[] = [];
  const params: any[] = [];
  where.push(f.archived === '1' ? 'p.archived = 1' : f.archived === 'all' ? '1=1' : 'p.archived = 0 AND u.archived = 0');
  if (f.tier) { where.push('u.tier = ?'); params.push(Number(f.tier)); }
  if (f.country) { where.push('u.country = ?'); params.push(f.country); }
  if (f.university_id) { where.push('p.university_id = ?'); params.push(Number(f.university_id)); }
  if (f.degree_type) { where.push('p.degree_type = ?'); params.push(f.degree_type); }
  if (f.family) { where.push('p.program_family = ?'); params.push(f.family); }
  if (f.category) { where.push('p.category = ?'); params.push(f.category); }
  if (f.origin) { where.push('p.origin = ?'); params.push(f.origin); }
  if (f.verification) { where.push('p.verification_status = ?'); params.push(f.verification); }
  if (f.feeWaiver) { where.push('p.fee_waiver_available = ?'); params.push(f.feeWaiver); }
  if (f.q) {
    where.push('(p.name LIKE ? OR p.official_title LIKE ? OR u.name LIKE ? OR u.country LIKE ? OR p.category LIKE ? OR p.department LIKE ?)');
    const q = `%${f.q}%`;
    params.push(q, q, q, q, q, q);
  }
  const programs = all(`SELECT p.*, u.name AS university_name, u.tier, u.country, u.city, u.normalized_name AS university_key
    FROM programs p JOIN universities u ON u.id = p.university_id WHERE ${where.join(' AND ')}`, params);
  if (!programs.length) return [];
  const ids = programs.map((p) => p.id);
  const inList = ids.join(',');
  const reqs = new Map(all(`SELECT * FROM program_requirements WHERE program_id IN (${inList})`).map((r) => [r.program_id, r]));
  const intakes = all(`SELECT * FROM intakes WHERE program_id IN (${inList}) ORDER BY year, CASE season WHEN 'Spring' THEN 1 WHEN 'Summer' THEN 2 WHEN 'Fall' THEN 3 ELSE 4 END`);
  const intakeIds = intakes.map((i) => i.id);
  const deadlines = intakeIds.length ? all(`SELECT * FROM intake_deadlines WHERE intake_id IN (${intakeIds.join(',')}) ORDER BY date`) : [];
  const dlByIntake = groupBy(deadlines, 'intake_id');
  const intakesByProgram = groupBy(intakes.map((i) => {
    const dls = dlByIntake.get(i.id) ?? [];
    const pd = primaryDeadline(dls);
    return { ...i, label: intakeLabel(i), deadlines: dls, deadline: pd?.date ?? null };
  }), 'program_id');
  const shortlists = groupBy(all(`SELECT * FROM shortlists WHERE program_id IN (${inList})`), 'program_id');
  const apps = groupBy(all(`SELECT id, program_id, intake_id, status FROM applications WHERE archived = 0 AND program_id IN (${inList})`), 'program_id');
  const ranks = new Map(all(`SELECT university_id, MIN(rank_value) AS best_rank FROM university_rankings WHERE scope = 'Global' AND rank_value IS NOT NULL GROUP BY university_id`).map((r) => [r.university_id, r.best_rank]));

  let rows = programs.map((p) => {
    const req = reqs.get(p.id);
    let pIntakes = intakesByProgram.get(p.id) ?? [];
    const matchingIntakes = pIntakes.filter((i) => (!f.season || i.season === f.season) && (!f.year || String(i.year) === String(f.year)) && i.status !== 'Not Offered');
    const elig = assessEligibility(profile, req, p, opts);
    const pApps = apps.get(p.id) ?? [];
    const upcoming = matchingIntakes.flatMap((i) => i.deadlines.filter((d: Row) => d.date >= today && /deadline/i.test(d.kind)).map((d: Row) => ({ ...d, intake: i.label })))
      .sort((a: Row, b: Row) => a.date.localeCompare(b.date));
    return {
      ...p,
      best_rank: ranks.get(p.university_id) ?? null,
      requirements_recorded: !!req,
      intakes: pIntakes,
      matching_intakes: matchingIntakes.map((i) => i.label),
      spring: pIntakes.some((i) => i.season === 'Spring' && i.status !== 'Not Offered'),
      fall: pIntakes.some((i) => i.season === 'Fall' && i.status !== 'Not Offered'),
      next_deadline: upcoming[0]?.date ?? null,
      next_deadline_kind: upcoming[0]?.kind ?? null,
      next_deadline_intake: upcoming[0]?.intake ?? null,
      eligibility: { status: elig.status, score: elig.score, relevance: elig.relevance, explanation: elig.explanation },
      shortlist: (shortlists.get(p.id) ?? [])[0] ?? null,
      shortlisted: (shortlists.get(p.id) ?? []).length > 0,
      applications: pApps,
      applied: pApps.some((a) => SUBMITTED_STATUSES.includes(a.status)),
      application_status: pApps.map((a) => a.status).join(', ') || null,
    };
  });

  if (f.season || f.year) rows = rows.filter((r) => r.matching_intakes.length > 0);
  if (f.eligibility) rows = rows.filter((r) => r.eligibility.status === f.eligibility);
  if (f.shortlisted === '1') rows = rows.filter((r) => r.shortlisted);
  if (f.shortlisted === '0') rows = rows.filter((r) => !r.shortlisted);
  if (f.applied === '1') rows = rows.filter((r) => r.applications.length > 0);
  if (f.applied === '0') rows = rows.filter((r) => r.applications.length === 0);
  if (f.applied === 'submitted') rows = rows.filter((r) => r.applied);
  if (f.deadlineWithin) {
    const lim = addDays(today, Number(f.deadlineWithin));
    rows = rows.filter((r) => r.next_deadline && r.next_deadline <= lim);
  }
  const eligOrder = ['Eligible', 'Potentially Eligible', 'Requires Manual Review', 'Profile Incomplete', 'Not Eligible'];
  const sorters: Record<string, (a: Row, b: Row) => number> = {
    ranking: (a, b) => (a.best_rank ?? 1e9) - (b.best_rank ?? 1e9),
    eligibility: (a, b) => eligOrder.indexOf(a.eligibility.status) - eligOrder.indexOf(b.eligibility.status) || b.eligibility.score - a.eligibility.score,
    deadline: (a, b) => (a.next_deadline ?? '9999').localeCompare(b.next_deadline ?? '9999'),
    tuition: (a, b) => (a.tuition_amount ?? 1e12) - (b.tuition_amount ?? 1e12),
    tier: (a, b) => a.tier - b.tier || a.university_name.localeCompare(b.university_name),
    name: (a, b) => a.name.localeCompare(b.name),
    recent: (a, b) => b.created_at.localeCompare(a.created_at),
    updated: (a, b) => b.updated_at.localeCompare(a.updated_at),
    relevance: (a, b) => b.eligibility.relevance - a.eligibility.relevance,
  };
  rows.sort(sorters[f.sort ?? 'tier'] ?? sorters.tier);
  return rows;
}

// ---------------------------------------------------------------- applications
export function ensureApplicationScaffold(appId: number) {
  const now = nowIso();
  const existing = new Set(all('SELECT key FROM application_sections WHERE application_id = ?', [appId]).map((r) => r.key));
  DEFAULT_SECTIONS.forEach((s, i) => {
    if (!existing.has(s.key)) run('INSERT INTO application_sections (application_id, key, name, status, sort_order, updated_at) VALUES (?,?,?,?,?,?)', [appId, s.key, s.name, 'Not Started', i, now]);
  });
  if (!get('SELECT id FROM fee_waivers WHERE application_id = ?', [appId])) {
    const p = get('SELECT p.application_fee, p.application_fee_currency, p.fee_waiver_available, p.fee_waiver_eligibility, p.fee_waiver_process, p.fee_waiver_deadline, u.application_fee AS u_fee, u.application_fee_currency AS u_cur FROM applications a JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id WHERE a.id = ?', [appId]);
    insert('fee_waivers', {
      application_id: appId,
      fee_amount: p?.application_fee ?? p?.u_fee ?? null,
      fee_currency: p?.application_fee_currency ?? p?.u_cur ?? null,
      waiver_available: p?.fee_waiver_available ?? null,
      waiver_eligibility: p?.fee_waiver_eligibility ?? null,
      instructions: p?.fee_waiver_process ?? null,
      deadline: p?.fee_waiver_deadline ?? null,
      status: p?.fee_waiver_available === 'Yes' ? 'Available' : p?.fee_waiver_available === 'No' ? 'Not Available' : 'Not Investigated',
    });
  }
  const docCount = get('SELECT COUNT(*) AS n FROM document_readiness WHERE application_id = ?', [appId])!.n;
  if (!docCount) {
    // Default checklist = catalog defaults + any documents listed in the program's requirements.
    const req = get('SELECT r.required_documents_json, r.ielts_min, r.toefl_min, r.gre_requirement, r.gmat_requirement FROM applications a LEFT JOIN program_requirements r ON r.program_id = a.program_id WHERE a.id = ?', [appId]);
    const listed: string[] = Array.isArray(req?.required_documents_json) ? req!.required_documents_json : [];
    const keys = new Set(DOCUMENT_CATALOG.filter((d) => d.defaultRequired).map((d) => d.key));
    if (req?.gre_requirement === 'Required') keys.add('gre');
    if (req?.gmat_requirement === 'Required') keys.add('gmat');
    for (const doc of DOCUMENT_CATALOG) {
      if (keys.has(doc.key)) run('INSERT OR IGNORE INTO document_readiness (application_id, doc_key, name, required, required_for, updated_at) VALUES (?,?,?,?,?,?)', [appId, doc.key, doc.name, 1, 'Submission', now]);
    }
    for (const name of listed) {
      const match = DOCUMENT_CATALOG.find((d) => d.name.toLowerCase() === String(name).toLowerCase());
      const key = match?.key ?? `custom:${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      run('INSERT OR IGNORE INTO document_readiness (application_id, doc_key, name, required, required_for, app_specific_requirement, updated_at) VALUES (?,?,?,?,?,?,?)', [appId, key, match?.name ?? String(name), 1, 'Submission', 'Listed by program', now]);
    }
  }
}

export function setApplicationStatus(appId: number, to: ApplicationStatus | string, by = 'user', note?: string) {
  const app = get('SELECT status FROM applications WHERE id = ?', [appId]);
  if (!app) throw Object.assign(new Error('Application not found'), { status: 404 });
  if (app.status === to) return;
  update('applications', appId, { status: to });
  run('INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, note, changed_at) VALUES (?,?,?,?,?,?)', [appId, app.status, to, by, note ?? null, nowIso()]);
  audit('application', appId, 'status_change', { from: app.status, to, note }, by);
}

export interface AppFilters { q?: string; tier?: string; status?: string; stage?: string; season?: string; year?: string; country?: string; feeWaiver?: string; docsIncomplete?: string; program_id?: string; university_id?: string; archived?: string }

export function listApplications(f: AppFilters = {}) {
  const where = [f.archived === '1' ? 'a.archived = 1' : 'a.archived = 0'];
  const params: any[] = [];
  if (f.tier) { where.push('u.tier = ?'); params.push(Number(f.tier)); }
  if (f.status) { where.push('a.status = ?'); params.push(f.status); }
  if (f.season) { where.push('i.season = ?'); params.push(f.season); }
  if (f.year) { where.push('i.year = ?'); params.push(Number(f.year)); }
  if (f.country) { where.push('u.country = ?'); params.push(f.country); }
  if (f.program_id) { where.push('a.program_id = ?'); params.push(Number(f.program_id)); }
  if (f.university_id) { where.push('u.id = ?'); params.push(Number(f.university_id)); }
  if (f.q) { where.push('(p.name LIKE ? OR u.name LIKE ?)'); params.push(`%${f.q}%`, `%${f.q}%`); }
  const apps = all(`SELECT a.*, p.name AS program_name, p.degree_type, p.program_family, p.portal_url AS program_portal_url, p.program_url,
      u.id AS university_id, u.name AS university_name, u.tier, u.country, u.portal_url AS university_portal_url,
      i.season, i.year, i.status AS intake_status
    FROM applications a JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id JOIN intakes i ON i.id = a.intake_id
    WHERE ${where.join(' AND ')} ORDER BY a.updated_at DESC`, params);
  if (!apps.length) return [];
  const ids = apps.map((a) => a.id).join(',');
  const sections = groupBy(all(`SELECT * FROM application_sections WHERE application_id IN (${ids}) ORDER BY sort_order`), 'application_id');
  const docs = groupBy(all(`SELECT d.*, m.status AS master_status FROM document_readiness d LEFT JOIN document_requirements m ON m.doc_key = d.doc_key WHERE d.application_id IN (${ids})`), 'application_id');
  const fws = new Map(all(`SELECT * FROM fee_waivers WHERE application_id IN (${ids})`).map((r) => [r.application_id, r]));
  const pendingApprovals = new Set(all(`SELECT application_id FROM application_approvals WHERE status = 'Pending' AND application_id IN (${ids})`).map((r) => r.application_id));
  const intakeIds = [...new Set(apps.map((a) => a.intake_id))].join(',');
  const dls = groupBy(all(`SELECT * FROM intake_deadlines WHERE intake_id IN (${intakeIds}) ORDER BY date`), 'intake_id');
  const weights = getSetting<Record<string, number>>('completion_weights');
  const credit = getSetting<number>('in_progress_credit');
  let rows = apps.map((a) => {
    const secs = sections.get(a.id) ?? [];
    const d = (docs.get(a.id) ?? []) as DocRow[];
    const fw = fws.get(a.id) ?? null;
    const completion = computeCompletion(secs as any, weights, credit);
    const docSummary = summarizeDocs(d);
    const deadline = primaryDeadline(dls.get(a.intake_id) ?? []);
    return {
      ...a,
      intake: `${a.season} ${a.year}`,
      stage: STATUS_TO_STAGE[a.status as ApplicationStatus] ?? 'Interested',
      portal: a.portal_url || a.program_portal_url || a.university_portal_url || null,
      completion,
      docs: docSummary,
      fee_waiver: fw,
      deadline: deadline?.date ?? null,
      deadline_kind: deadline?.kind ?? null,
      pending_approval: pendingApprovals.has(a.id),
      next_action_effective: deriveNextAction(a as any, completion, docSummary, fw, pendingApprovals.has(a.id)),
      started: STARTED_STATUSES.includes(a.status),
      submitted: SUBMITTED_STATUSES.includes(a.status),
    };
  });
  if (f.stage) rows = rows.filter((r) => r.stage === f.stage);
  if (f.feeWaiver) rows = rows.filter((r) => r.fee_waiver?.status === f.feeWaiver);
  if (f.docsIncomplete === '1') rows = rows.filter((r) => !r.docs.complete);
  return rows;
}

export function getApplicationDetail(id: number) {
  const base = listApplications({ archived: undefined }).find((a) => a.id === id) ?? listApplications({ archived: '1' }).find((a) => a.id === id);
  if (!base) return null;
  const sections = all('SELECT * FROM application_sections WHERE application_id = ? ORDER BY sort_order', [id]);
  const documents = all('SELECT d.*, m.status AS master_status FROM document_readiness d LEFT JOIN document_requirements m ON m.doc_key = d.doc_key WHERE d.application_id = ? ORDER BY d.required DESC, d.id', [id])
    .map((d) => ({ ...d, effective_status: d.status ?? d.master_status ?? 'Not Available', inherits: d.status == null }));
  const progress = all('SELECT * FROM application_progress WHERE application_id = ?', [id]);
  const milestones = deriveMilestones(progress as any, sections as any, base.docs, documents as any, base.fee_waiver, base as any);
  const history = all('SELECT * FROM application_status_history WHERE application_id = ? ORDER BY changed_at DESC', [id]);
  const approvals = all('SELECT * FROM application_approvals WHERE application_id = ? ORDER BY requested_at DESC', [id]);
  const submissions = all('SELECT * FROM application_submission_records WHERE application_id = ? ORDER BY attempted_at DESC', [id]);
  const automation = all('SELECT * FROM automation_actions WHERE application_id = ? ORDER BY at DESC LIMIT 100', [id]);
  const deadlines = all('SELECT * FROM intake_deadlines WHERE intake_id = ? ORDER BY date', [base.intake_id]);
  const eligibility = evaluateProgram(base.program_id);
  const credential = base.credential_id ? get('SELECT id, label, username, portal_url FROM credentials WHERE id = ?', [base.credential_id]) : null;
  return { ...base, sections, documents, milestones, history, approvals, submissions, automation, deadlines, eligibility, credential };
}

// ---------------------------------------------------------------- utils
export function groupBy<T extends Row>(rows: T[], key: string): Map<any, T[]> {
  const m = new Map<any, T[]>();
  for (const r of rows) {
    const k = r[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(r);
  }
  return m;
}

export function addDays(isoDate: string, days: number) {
  const d = new Date(isoDate + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
