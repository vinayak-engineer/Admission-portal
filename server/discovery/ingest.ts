// Discovery ingestion pipeline: validate -> match/dedupe -> add or compare -> history/pending -> notify.
// Used by every discovery provider and by tests. Never silently overwrites important data:
// differing values become pending_changes that you accept or reject in Discovery & Notifications.
import { z } from 'zod/v4';
import { all, get, insert, nowIso, run, tx, update } from '../db/index.js';
import { classifyDegreeType, domainFromUrl, isOfficialUrl, normalizeProgramName, normalizeUniversityName } from '../lib/normalize.js';
import { notify, recordHistory, updateTracked } from '../lib/services.js';
import { getSetting } from '../lib/settings.js';
import { PROGRAM_FAMILY, PROGRAM_CATEGORIES } from '../../shared/constants.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nullableStr = z.string().nullable().optional();
const nullableNum = z.number().nullable().optional();

export const CandidateSchema = z.object({
  university: z.object({
    name: z.string().min(2),
    country: nullableStr, city: nullableStr, website: nullableStr, admissions_url: nullableStr,
  }),
  program: z.object({
    name: z.string().min(2),
    official_title: nullableStr,
    degree_hint: nullableStr,
    category: nullableStr,
    department: nullableStr,
    program_url: nullableStr, admissions_url: nullableStr, portal_url: nullableStr,
    duration_months: nullableNum,
    study_mode: z.enum(['On-campus', 'Online', 'Hybrid']).nullable().optional(),
    tuition_amount: nullableNum, tuition_currency: nullableStr, tuition_period: nullableStr,
    application_fee: nullableNum, application_fee_currency: nullableStr,
    fee_waiver_available: z.enum(['Yes', 'No', 'Unknown']).nullable().optional(),
    fee_waiver_notes: nullableStr,
    funding_options: nullableStr,
  }),
  intakes: z.array(z.object({
    season: z.enum(['Spring', 'Summer', 'Fall', 'Winter', 'Other']),
    year: z.number().int(),
    status: z.enum(['Not Announced', 'Expected', 'Open', 'Closed', 'Not Offered', 'Confirmed Available', 'Information Unverified']).nullable().optional(),
    deadlines: z.array(z.object({
      kind: z.enum(['Application opens', 'Priority deadline', 'Application deadline', 'International deadline', 'Scholarship deadline', 'Fee waiver deadline', 'Funding deadline', 'Other']),
      date: isoDate,
    })).optional().default([]),
    source_url: nullableStr,
  })).optional().default([]),
  requirements: z.object({
    min_degree: nullableStr,
    accepted_disciplines: z.array(z.string()).nullable().optional(),
    min_cgpa: nullableNum, min_cgpa_scale: nullableNum, min_percentage: nullableNum, min_gpa_4: nullableNum, min_uk_class: nullableStr,
    ielts_min: nullableNum, toefl_min: nullableNum, pte_min: nullableNum, duolingo_min: nullableNum,
    english_waiver_moi: z.boolean().nullable().optional(),
    gre_requirement: z.enum(['Required', 'Optional', 'Recommended', 'Not accepted', 'Not required']).nullable().optional(),
    gmat_requirement: z.enum(['Required', 'Optional', 'Recommended', 'Not accepted', 'Not required']).nullable().optional(),
    work_experience_months_min: nullableNum,
    math_requirement: z.enum(['Required', 'Recommended', 'Not required']).nullable().optional(),
    programming_requirement: z.enum(['Required', 'Recommended', 'Not required']).nullable().optional(),
    additional_conditions: nullableStr,
    source_url: nullableStr,
  }).nullable().optional(),
  scholarships: z.array(z.object({ name: z.string(), amount: nullableStr, deadline: isoDate.nullable().optional(), url: nullableStr })).optional().default([]),
  source_url: z.string().url(),
  confidence: z.enum(['High', 'Medium', 'Low']).default('Medium'),
  evidence: nullableStr,
});
export type Candidate = z.infer<typeof CandidateSchema>;

export interface RunCounters {
  runId: number;
  programs_found: number; programs_added: number; programs_updated: number; universities_added: number;
  notifications_created: number; log: string[];
}

function record(runId: number, kind: string, payload: any, action: string, extra: { type?: string; id?: number; confidence?: string; source_url?: string; note?: string } = {}) {
  insert('discovery_records', {
    run_id: runId, kind, payload_json: payload, matched_entity_type: extra.type ?? null, matched_entity_id: extra.id ?? null,
    action, confidence: extra.confidence ?? null, source_url: extra.source_url ?? null, note: extra.note ?? null, created_at: nowIso(),
  });
}

function n(c: RunCounters, id: number | null) {
  if (id) c.notifications_created++;
}

function validUrl(u?: string | null) {
  if (!u) return null;
  try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.toString() : null; } catch { return null; }
}

/** Reasonable date window: no deadlines in the distant past or far future (guards against hallucinated values). */
function plausibleDate(d: string) {
  const y = Number(d.slice(0, 4));
  const now = new Date().getUTCFullYear();
  return y >= now - 1 && y <= now + 4 && !isNaN(Date.parse(d));
}

export function findUniversity(name: string, website?: string | null) {
  const norm = normalizeUniversityName(name);
  const exact = get('SELECT * FROM universities WHERE normalized_name = ?', [norm]);
  if (exact) return exact;
  const dom = domainFromUrl(website);
  if (dom) {
    const byDomain = get('SELECT * FROM universities WHERE domain = ?', [dom]);
    if (byDomain) return byDomain;
  }
  for (const u of all('SELECT * FROM universities WHERE aliases_json IS NOT NULL AND aliases_json != \'[]\'')) {
    if ((u.aliases_json ?? []).some((a: string) => normalizeUniversityName(a) === norm)) return u;
  }
  return null;
}

export function findProgram(universityId: number, name: string, degreeType: string) {
  const norm = normalizeProgramName(name);
  const exact = get('SELECT * FROM programs WHERE university_id = ? AND normalized_name = ? AND degree_type = ?', [universityId, norm, degreeType]);
  if (exact) return exact;
  // Same normalized name and same family (e.g. "Masters" vs "MSc") => same program.
  const family = PROGRAM_FAMILY[degreeType];
  return get('SELECT * FROM programs WHERE university_id = ? AND normalized_name = ? AND program_family = ?', [universityId, norm, family]) ?? null;
}

function categorize(name: string, hint?: string | null): string | null {
  if (hint && (PROGRAM_CATEGORIES as readonly string[]).includes(hint)) return hint;
  const t = `${name} ${hint ?? ''}`.toLowerCase();
  const rules: [RegExp, string][] = [
    [/business analytics/, 'Business Analytics'], [/data analytics|analytics/, 'Data Analytics'], [/artificial intelligence|\bai\b/, 'Artificial Intelligence'],
    [/machine learning/, 'Machine Learning'], [/data science/, 'Data Science'], [/management information|\bmis\b/, 'Management Information Systems'],
    [/information systems/, 'Information Systems'], [/product management/, 'Product Management'], [/project management/, 'Project Management'],
    [/engineering management/, 'Engineering Management'], [/technology management|management of technology/, 'Technology Management'],
    [/digital transformation/, 'Digital Transformation'], [/computer engineering/, 'Computer Engineering'], [/computer science|computing/, 'Computer Science'],
  ];
  for (const [re, c] of rules) if (re.test(t)) return c;
  return hint ?? null;
}

export interface IngestOptions {
  autoAdd?: boolean; allowNewUniversities?: boolean; families?: string[]; years?: number[];
  /** Targeted research: attach every candidate to this university (no name matching, no new universities). */
  universityId?: number;
}

/**
 * Ingest one candidate. Returns what happened. All writes are in one transaction.
 */
export function ingestCandidate(raw: unknown, c: RunCounters, opts: IngestOptions = {}): { action: string; programId?: number; reason?: string } {
  const parsed = CandidateSchema.safeParse(raw);
  if (!parsed.success) {
    record(c.runId, 'program', raw, 'failed', { note: `Validation failed: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` });
    return { action: 'failed', reason: 'validation' };
  }
  const cand = parsed.data;
  const cfg = getSetting<any>('discovery');
  const autoAdd = opts.autoAdd ?? cfg.auto_add_programs;
  const allowNewUnis = opts.allowNewUniversities ?? cfg.discover_new_universities;
  const families: string[] = opts.families ?? cfg.degree_types ?? ['Masters', 'Integrated Masters + PhD'];
  const degreeType = classifyDegreeType(cand.program.official_title || cand.program.name, cand.program.degree_hint);
  const family = PROGRAM_FAMILY[degreeType];
  c.programs_found++;

  if (!families.includes(family)) {
    record(c.runId, 'program', cand, 'ignored', { note: `Degree family "${family}" not in discovery scope`, source_url: cand.source_url });
    return { action: 'ignored', reason: 'family' };
  }

  return tx(() => {
    // ---- university
    let uni = opts.universityId ? get('SELECT * FROM universities WHERE id = ?', [opts.universityId]) : findUniversity(cand.university.name, cand.university.website);
    const now = nowIso();
    if (opts.universityId && uni) {
      // Fill in basic details the user did not provide (never overwrite what they entered).
      const fill: Record<string, any> = {};
      const site = validUrl(cand.university.website);
      if (!uni.website && site) { fill.website = site; fill.domain = domainFromUrl(site); }
      if (!uni.country && cand.university.country) fill.country = cand.university.country;
      if (!uni.city && cand.university.city) fill.city = cand.university.city;
      if (!uni.admissions_url && validUrl(cand.university.admissions_url)) fill.admissions_url = validUrl(cand.university.admissions_url);
      if (Object.keys(fill).length) { update('universities', uni.id, fill); uni = get('SELECT * FROM universities WHERE id = ?', [uni.id]); }
    }
    if (!uni) {
      if (!allowNewUnis) {
        record(c.runId, 'university', cand.university, 'ignored', { note: 'New universities disabled in discovery settings', source_url: cand.source_url });
        return { action: 'ignored', reason: 'new_university_disabled' };
      }
      const website = validUrl(cand.university.website);
      const official = isOfficialUrl(cand.source_url, website);
      const uid = insert('universities', {
        name: cand.university.name.trim(), normalized_name: normalizeUniversityName(cand.university.name), country: cand.university.country, city: cand.university.city,
        website, admissions_url: validUrl(cand.university.admissions_url), domain: domainFromUrl(website), tier: 2, origin: 'discovery',
        verification_status: official ? 'Officially Verified' : 'Secondary Source', data_confidence: cand.confidence, last_researched_at: now,
        notes: 'Added by discovery engine. Review tier and details.',
      });
      uni = get('SELECT * FROM universities WHERE id = ?', [uid])!;
      c.universities_added++;
      record(c.runId, 'university', cand.university, 'added', { type: 'university', id: uid, confidence: cand.confidence, source_url: cand.source_url });
      n(c, notify({ type: 'New university', title: `New university discovered: ${uni.name}`, description: `${uni.country ?? ''} • found while researching ${cand.program.name}. Added as Tier 2 – review the tier.`, university_id: uid, source_url: cand.source_url, verification_status: uni.verification_status, confidence: cand.confidence, dedupe_key: `newuni:${uid}`, discovery_run_id: c.runId }));
    } else {
      update('universities', uni.id, { last_researched_at: now });
    }
    const official = isOfficialUrl(cand.source_url, uni.website, uni.domain) && cand.confidence !== 'Low';
    const verification = official ? 'Officially Verified' : 'Secondary Source';

    // ---- program
    let prog = findProgram(uni.id, cand.program.name, degreeType);
    const progData = {
      name: cand.program.name.trim(), official_title: cand.program.official_title, category: categorize(cand.program.name, cand.program.category),
      department: cand.program.department, program_url: validUrl(cand.program.program_url), admissions_url: validUrl(cand.program.admissions_url),
      portal_url: validUrl(cand.program.portal_url), duration_months: cand.program.duration_months, study_mode: cand.program.study_mode,
      tuition_amount: cand.program.tuition_amount, tuition_currency: cand.program.tuition_currency, tuition_period: cand.program.tuition_period,
      application_fee: cand.program.application_fee, application_fee_currency: cand.program.application_fee_currency,
      fee_waiver_available: cand.program.fee_waiver_available, fee_waiver_eligibility: cand.program.fee_waiver_notes, funding_options: cand.program.funding_options,
    };
    let action = 'duplicate';
    if (!prog) {
      if (!autoAdd) {
        record(c.runId, 'program', cand, 'pending_review', { type: 'university', id: uni.id, confidence: cand.confidence, source_url: cand.source_url, note: 'Auto-add disabled' });
        n(c, notify({ type: 'New course', title: `Candidate course found: ${cand.program.name} at ${uni.name}`, description: 'Auto-add is off. Review the discovery record and add it manually if relevant.', university_id: uni.id, source_url: cand.source_url, verification_status: verification, confidence: cand.confidence, dedupe_key: `cand:${uni.id}:${normalizeProgramName(cand.program.name)}:${degreeType}`, discovery_run_id: c.runId }));
        return { action: 'pending_review' };
      }
      const pid = insert('programs', {
        ...progData, university_id: uni.id, normalized_name: normalizeProgramName(cand.program.name), degree_type: degreeType, program_family: family,
        origin: 'discovery', source_url: cand.source_url, source_type: official ? 'Official program page' : 'Other', source_is_official: official ? 1 : 0,
        source_date: now.slice(0, 10), last_checked_at: now, last_verified_at: official ? now : null,
        verification_status: verification, data_confidence: cand.confidence, research_notes: cand.evidence ?? null,
      });
      insert('program_requirements', requirementsRow(pid, cand, official));
      prog = get('SELECT * FROM programs WHERE id = ?', [pid])!;
      addSource(cand.source_url, 'program', pid, official);
      c.programs_added++;
      action = 'added';
      record(c.runId, 'program', cand, 'added', { type: 'program', id: pid, confidence: cand.confidence, source_url: cand.source_url });
      const integrated = family === 'Integrated Masters + PhD';
      n(c, notify({ type: 'New course', title: `${integrated ? 'New Integrated Master\'s + PhD' : 'New course'} found at ${uni.name}`, description: `${prog.name} (${degreeType})${cand.evidence ? ` – ${cand.evidence.slice(0, 200)}` : ''}`, university_id: uni.id, program_id: pid, source_url: cand.source_url, verification_status: verification, confidence: cand.confidence, dedupe_key: `newprog:${pid}`, discovery_run_id: c.runId }));
    } else {
      // ---- compare against existing program
      let changed = false;
      for (const [k, v] of Object.entries(progData)) {
        if (v === null || v === undefined || k === 'name') continue;
        const cur = prog[k];
        if (cur === null || cur === undefined || cur === '') {
          update('programs', prog.id, { [k]: v });
          recordHistory('program', prog.id, k, null, v, 'discovery', cand.source_url, 'other', 'Filled empty field');
          changed = true;
        } else if (String(cur) !== String(v) && ['tuition_amount', 'application_fee', 'fee_waiver_available', 'tuition_currency', 'application_fee_currency'].includes(k)) {
          changed = proposeChange(c, 'program', prog.id, k, cur, v, cand.source_url, official, prog.source_is_official, prog.source_url, prog, uni) || changed;
        }
      }
      // requirements
      const reqNew = requirementsRow(prog.id, cand, official);
      const reqCur = get('SELECT * FROM program_requirements WHERE program_id = ?', [prog.id]);
      if (!reqCur) insert('program_requirements', reqNew);
      else for (const [k, v] of Object.entries(reqNew)) {
        if (['program_id', 'verification_status', 'source_url', 'source_is_official', 'last_verified_at'].includes(k) || v === null || v === undefined) continue;
        if (Array.isArray(v) && !v.length) continue;
        const cur = reqCur[k];
        const empty = cur === null || cur === undefined || (Array.isArray(cur) && !cur.length);
        if (empty) {
          update('program_requirements', prog.id, { [k]: v }, 'program_id');
          recordHistory('requirements', prog.id, k, null, v, 'discovery', cand.source_url, 'eligibility', 'Filled empty field');
          changed = true;
        } else if (JSON.stringify(cur) !== JSON.stringify(v)) {
          changed = proposeChange(c, 'requirements', prog.id, k, cur, v, cand.source_url, official, reqCur.source_is_official, reqCur.source_url, prog, uni) || changed;
        }
      }
      update('programs', prog.id, { last_checked_at: now });
      addSource(cand.source_url, 'program', prog.id, official);
      if (changed) { c.programs_updated++; action = 'updated'; }
      record(c.runId, 'program', cand, changed ? 'updated' : 'duplicate', { type: 'program', id: prog.id, confidence: cand.confidence, source_url: cand.source_url });
    }

    // ---- intakes & deadlines
    const yearWindow = opts.years;
    const thisYear = new Date().getUTCFullYear();
    for (const it of cand.intakes) {
      if (yearWindow?.length && !yearWindow.includes(it.year)) continue;
      if (it.year < thisYear - 1 || it.year > thisYear + 5) { record(c.runId, "intake", it, "ignored", { note: "Implausible intake year", source_url: cand.source_url }); continue; }
      const src = validUrl(it.source_url) ?? cand.source_url;
      const itOfficial = isOfficialUrl(src, uni.website, uni.domain);
      let intake = get('SELECT * FROM intakes WHERE program_id = ? AND season = ? AND year = ?', [prog.id, it.season, it.year]);
      const status = it.status ?? 'Information Unverified';
      if (!intake) {
        const iid = insert('intakes', { program_id: prog.id, season: it.season, year: it.year, status, is_confirmed: ['Open', 'Confirmed Available'].includes(status) && itOfficial ? 1 : 0, source_url: src, source_is_official: itOfficial ? 1 : 0, verification_status: itOfficial ? 'Officially Verified' : 'Secondary Source', last_verified_at: itOfficial ? now : null });
        recordHistory('intake', iid, 'created', null, `${it.season} ${it.year}: ${status}`, 'discovery', src, 'intake');
        intake = get('SELECT * FROM intakes WHERE id = ?', [iid])!;
        record(c.runId, 'intake', it, 'added', { type: 'intake', id: iid, source_url: src });
        if (action !== 'added') {
          n(c, notify({ type: status === 'Open' ? 'Application opened' : 'Intake announced', title: `${status === 'Open' ? `${it.season} ${it.year} applications open` : `${it.season} ${it.year} intake found`}: ${prog.name}`, description: `${uni.name} • status: ${status}`, university_id: uni.id, program_id: prog.id, intake_id: iid, source_url: src, verification_status: itOfficial ? 'Officially Verified' : 'Secondary Source', confidence: cand.confidence, dedupe_key: `intake:${iid}`, discovery_run_id: c.runId }));
        }
      } else if (it.status && intake.status !== it.status) {
        proposeChange(c, 'intake', intake.id, 'status', intake.status, it.status, src, itOfficial, intake.source_is_official, intake.source_url, prog, uni, intake);
      }
      for (const d of it.deadlines ?? []) {
        if (!plausibleDate(d.date)) { record(c.runId, 'deadline', d, 'ignored', { note: 'Implausible date', source_url: src }); continue; }
        const cur = get('SELECT * FROM intake_deadlines WHERE intake_id = ? AND kind = ? ORDER BY id LIMIT 1', [intake.id, d.kind]);
        if (!cur) {
          const did = insert('intake_deadlines', { intake_id: intake.id, kind: d.kind, date: d.date, source_url: src, verification_status: itOfficial ? 'Officially Verified' : 'Secondary Source' });
          recordHistory('deadline', did, 'date', null, d.date, 'discovery', src, 'deadline', d.kind);
          record(c.runId, 'deadline', d, 'added', { type: 'deadline', id: did, source_url: src });
        } else if (cur.date !== d.date) {
          proposeChange(c, 'deadline', cur.id, 'date', cur.date, d.date, src, itOfficial, cur.verification_status === 'Officially Verified' ? 1 : 0, cur.source_url, prog, uni, intake, d.kind);
        }
      }
    }

    // ---- scholarships
    for (const s of cand.scholarships ?? []) {
      const exists = get('SELECT id FROM scholarships WHERE university_id = ? AND lower(name) = lower(?)', [uni.id, s.name]);
      if (exists) continue;
      const sid = insert('scholarships', { university_id: uni.id, program_id: prog.id, name: s.name, amount: s.amount, deadline: s.deadline, url: validUrl(s.url) ?? cand.source_url, verification_status: verification });
      record(c.runId, 'scholarship', s, 'added', { type: 'scholarship', id: sid, source_url: cand.source_url });
      n(c, notify({ type: 'Scholarship', title: `Scholarship found: ${s.name}`, description: `${uni.name}${s.amount ? ` • ${s.amount}` : ''}${s.deadline ? ` • deadline ${s.deadline}` : ''}`, university_id: uni.id, program_id: prog.id, source_url: validUrl(s.url) ?? cand.source_url, verification_status: verification, dedupe_key: `sch:${sid}`, discovery_run_id: c.runId }));
    }
    if (cand.program.fee_waiver_available === 'Yes' && action !== 'added') {
      n(c, notify({ type: 'Fee waiver', title: `Fee waiver available: ${prog.name}`, description: `${uni.name}${cand.program.fee_waiver_notes ? ` – ${cand.program.fee_waiver_notes}` : ''}`, university_id: uni.id, program_id: prog.id, source_url: cand.source_url, verification_status: verification, dedupe_key: `fw:${prog.id}`, discovery_run_id: c.runId }));
    }
    return { action, programId: prog.id };
  });
}

function requirementsRow(programId: number, cand: Candidate, official: boolean) {
  const r = cand.requirements;
  if (!r) return { program_id: programId };
  return {
    program_id: programId, min_degree: r.min_degree, accepted_disciplines_json: r.accepted_disciplines ?? [], min_cgpa: r.min_cgpa, min_cgpa_scale: r.min_cgpa_scale,
    min_percentage: r.min_percentage, min_gpa_4: r.min_gpa_4, min_uk_class: r.min_uk_class, ielts_min: r.ielts_min, toefl_min: r.toefl_min, pte_min: r.pte_min,
    duolingo_min: r.duolingo_min, english_waiver_moi: r.english_waiver_moi == null ? null : r.english_waiver_moi ? 1 : 0, gre_requirement: r.gre_requirement,
    gmat_requirement: r.gmat_requirement, work_experience_months_min: r.work_experience_months_min, math_requirement: r.math_requirement,
    programming_requirement: r.programming_requirement, additional_conditions: r.additional_conditions,
    source_url: validUrl(r.source_url) ?? cand.source_url, source_is_official: official ? 1 : 0,
    verification_status: official ? 'Officially Verified' : 'Secondary Source', last_verified_at: official ? nowIso() : null,
  };
}

function addSource(url: string, entity: string, id: number, official: boolean) {
  run(`INSERT INTO sources (url, source_type, is_official, entity_type, entity_id, discovered_at, last_checked_at, verification_status, confidence)
       VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(url, entity_type, entity_id) DO UPDATE SET last_checked_at = excluded.last_checked_at`,
    [url, official ? 'Official program page' : 'Other', official ? 1 : 0, entity, id, nowIso(), nowIso(), official ? 'Officially Verified' : 'Secondary Source', official ? 'High' : 'Medium']);
}

const KIND_TO_NOTIFICATION: Record<string, string> = {
  tuition_amount: 'Tuition changed', tuition_currency: 'Tuition changed', application_fee: 'Application fee changed', application_fee_currency: 'Application fee changed',
  fee_waiver_available: 'Fee waiver', status: 'Intake announced', date: 'Deadline changed',
};

/**
 * Store a differing value as a pending change. If the current value came from an official source and the new
 * one did not, the change is marked "Conflict" (both sources are shown; nothing is selected automatically).
 */
function proposeChange(c: RunCounters, entity: string, id: number, field: string, current: any, proposed: any, sourceUrl: string, newOfficial: boolean,
  curOfficial: any, curSource: string | null, prog: any, uni: any, intake?: any, label?: string): boolean {
  const s = (v: any) => (v == null ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));
  const dupe = get(`SELECT id FROM pending_changes WHERE entity_type = ? AND entity_id = ? AND field = ? AND proposed_value IS ? AND status IN ('Pending','Conflict')`, [entity, id, field, s(proposed)]);
  if (dupe) return false;
  const conflict = !!curOfficial && !newOfficial;
  insert('pending_changes', {
    entity_type: entity, entity_id: id, field, current_value: s(current), proposed_value: s(proposed), change_kind: entity === 'requirements' ? 'eligibility' : field,
    source_url: sourceUrl, source_is_official: newOfficial ? 1 : 0, current_source_url: curSource, status: conflict ? 'Conflict' : 'Pending', discovery_run_id: c.runId, detected_at: nowIso(),
  });
  if (conflict) {
    const table = entity === 'program' ? 'programs' : entity === 'requirements' ? 'program_requirements' : entity === 'intake' ? 'intakes' : 'intake_deadlines';
    const idCol = entity === 'requirements' ? 'program_id' : 'id';
    run(`UPDATE ${table} SET verification_status = 'Conflicting Sources' WHERE ${idCol} = ?`, [id]);
  }
  const type = conflict ? 'Conflicting sources' : entity === 'requirements' ? 'Eligibility changed' : KIND_TO_NOTIFICATION[field] ?? 'Page changed';
  const what = entity === 'deadline' ? `${label ?? 'Deadline'}${intake ? ` (${intake.season} ${intake.year})` : ''}` : entity === 'intake' ? `${intake.season} ${intake.year} status` : field.replace(/_json$/, '').replace(/_/g, ' ');
  n(c, notify({
    type, title: `${conflict ? 'Conflicting information' : 'Update detected'}: ${what} – ${prog.name}`,
    description: `${uni.name}: "${s(current)}" → "${s(proposed)}". Not applied yet – review in Discovery & Notifications.`,
    university_id: uni.id, program_id: prog.id, intake_id: intake?.id ?? null, source_url: sourceUrl,
    verification_status: conflict ? 'Conflicting Sources' : newOfficial ? 'Officially Verified' : 'Secondary Source',
    dedupe_key: `chg:${entity}:${id}:${field}:${s(proposed)}`, discovery_run_id: c.runId,
  }));
  return true;
}

/** Accept a pending change: apply it with history (changed_by = discovery). */
export function acceptPendingChange(id: number) {
  const pc = get('SELECT * FROM pending_changes WHERE id = ?', [id]);
  if (!pc) throw Object.assign(new Error('Not found'), { status: 404 });
  if (!['Pending', 'Conflict'].includes(pc.status)) throw Object.assign(new Error(`Already ${pc.status}`), { status: 409 });
  const map: Record<string, [string, string]> = { program: ['programs', 'id'], requirements: ['program_requirements', 'program_id'], intake: ['intakes', 'id'], deadline: ['intake_deadlines', 'id'] };
  const [table, idCol] = map[pc.entity_type];
  let value: any = pc.proposed_value;
  if (pc.field.endsWith('_json')) value = JSON.parse(value);
  else if (value !== null && /^-?\d+(\.\d+)?$/.test(value) && !['date', 'status'].includes(pc.field)) value = Number(value);
  updateTracked(table, pc.entity_type, pc.entity_id, { [pc.field]: value, verification_status: pc.source_is_official ? 'Officially Verified' : 'Secondary Source' }, 'discovery', pc.source_url, idCol);
  update('pending_changes', id, { status: 'Accepted', resolved_at: nowIso() });
  return pc;
}

export function rejectPendingChange(id: number) {
  const pc = get('SELECT * FROM pending_changes WHERE id = ?', [id]);
  if (!pc) throw Object.assign(new Error('Not found'), { status: 404 });
  update('pending_changes', id, { status: 'Rejected', resolved_at: nowIso() });
  if (pc.status === 'Conflict') {
    const map: Record<string, [string, string]> = { program: ['programs', 'id'], requirements: ['program_requirements', 'program_id'], intake: ['intakes', 'id'], deadline: ['intake_deadlines', 'id'] };
    const [table, idCol] = map[pc.entity_type];
    const remaining = get(`SELECT COUNT(*) AS n FROM pending_changes WHERE entity_type = ? AND entity_id = ? AND status = 'Conflict'`, [pc.entity_type, pc.entity_id])!.n;
    if (!remaining) run(`UPDATE ${table} SET verification_status = 'Needs Review' WHERE ${idCol} = ? AND verification_status = 'Conflicting Sources'`, [pc.entity_id]);
  }
  return pc;
}
