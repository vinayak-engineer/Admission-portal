import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import { all, audit, closeDb, dbPath, get, insert, isRemoteDb, nowIso, openDb, tx } from '../db/index.js';
import { classifyDegreeType, domainFromUrl, normalizeProgramName, normalizeUniversityName } from '../lib/normalize.js';
import { listApplications, listPrograms, recordHistory, updateTracked } from '../lib/services.js';
import { backupDatabase, backupDir } from '../scheduler.js';
import { ensureDefaults } from '../db/seed.js';
import { PROGRAM_FAMILY, DEGREE_TYPES, SEASONS } from '../../shared/constants.js';

export const dataRouter = Router();

// ---------------------------------------------------------------- import
export const IMPORT_FIELDS: Record<string, { key: string; label: string; synonyms: string[]; required?: boolean }[]> = {
  universities: [
    { key: 'name', label: 'University name', synonyms: ['university', 'university name', 'institution', 'name', 'college'], required: true },
    { key: 'country', label: 'Country', synonyms: ['country', 'nation'] },
    { key: 'city', label: 'City', synonyms: ['city', 'location', 'town'] },
    { key: 'tier', label: 'Tier (1/2)', synonyms: ['tier', 'category', 'priority tier'] },
    { key: 'website', label: 'Website', synonyms: ['website', 'url', 'site', 'homepage'] },
    { key: 'admissions_url', label: 'Admissions URL', synonyms: ['admissions', 'admissions url', 'admission link'] },
    { key: 'portal_url', label: 'Application portal URL', synonyms: ['portal', 'application portal', 'apply link', 'application link'] },
    { key: 'ownership', label: 'Public/Private', synonyms: ['public/private', 'ownership', 'type'] },
    { key: 'application_fee', label: 'Application fee', synonyms: ['application fee', 'app fee', 'fee'] },
    { key: 'application_fee_currency', label: 'Fee currency', synonyms: ['fee currency', 'currency'] },
    { key: 'fee_waiver_info', label: 'Fee waiver info', synonyms: ['fee waiver', 'waiver'] },
    { key: 'global_rank', label: 'Global ranking', synonyms: ['rank', 'ranking', 'qs rank', 'global rank', 'world rank', 'the rank'] },
    { key: 'ranking_source', label: 'Ranking source', synonyms: ['ranking source', 'rank source'] },
    { key: 'ranking_year', label: 'Ranking year', synonyms: ['ranking year', 'rank year'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'comments', 'remarks'] },
  ],
  programs: [
    { key: 'university', label: 'University name', synonyms: ['university', 'university name', 'institution', 'college', 'school name'], required: true },
    { key: 'name', label: 'Course / program name', synonyms: ['course', 'program', 'programme', 'course name', 'program name', 'programme name', 'degree name'], required: true },
    { key: 'degree_type', label: 'Degree type', synonyms: ['degree', 'degree type', 'level', 'qualification'] },
    { key: 'category', label: 'Category', synonyms: ['category', 'field', 'area', 'discipline'] },
    { key: 'country', label: 'Country', synonyms: ['country'] },
    { key: 'tier', label: 'University tier', synonyms: ['tier'] },
    { key: 'department', label: 'Department', synonyms: ['department', 'school', 'faculty'] },
    { key: 'program_url', label: 'Program URL', synonyms: ['url', 'link', 'program url', 'course link', 'website'] },
    { key: 'portal_url', label: 'Application portal URL', synonyms: ['portal', 'apply link', 'application link'] },
    { key: 'duration_months', label: 'Duration (months)', synonyms: ['duration', 'duration months', 'length'] },
    { key: 'tuition_amount', label: 'Tuition amount', synonyms: ['tuition', 'tuition fee', 'fees', 'annual tuition'] },
    { key: 'tuition_currency', label: 'Tuition currency', synonyms: ['currency', 'tuition currency'] },
    { key: 'application_fee', label: 'Application fee', synonyms: ['application fee', 'app fee'] },
    { key: 'fee_waiver_available', label: 'Fee waiver available (Yes/No)', synonyms: ['fee waiver', 'waiver available', 'fee waiver available'] },
    { key: 'intake_season', label: 'Intake season (Spring/Fall)', synonyms: ['intake', 'season', 'intake season', 'term'] },
    { key: 'intake_year', label: 'Intake year', synonyms: ['year', 'intake year'] },
    { key: 'intake_status', label: 'Intake status', synonyms: ['intake status', 'status'] },
    { key: 'application_deadline', label: 'Application deadline (YYYY-MM-DD)', synonyms: ['deadline', 'application deadline', 'last date'] },
    { key: 'priority_deadline', label: 'Priority deadline', synonyms: ['priority deadline', 'early deadline'] },
    { key: 'min_cgpa', label: 'Minimum CGPA', synonyms: ['min cgpa', 'minimum cgpa', 'cgpa', 'gpa requirement', 'min gpa'] },
    { key: 'min_cgpa_scale', label: 'CGPA scale', synonyms: ['cgpa scale', 'gpa scale'] },
    { key: 'min_percentage', label: 'Minimum percentage', synonyms: ['min percentage', 'percentage'] },
    { key: 'ielts_min', label: 'IELTS minimum', synonyms: ['ielts', 'ielts min', 'ielts requirement'] },
    { key: 'toefl_min', label: 'TOEFL minimum', synonyms: ['toefl', 'toefl min'] },
    { key: 'gre_requirement', label: 'GRE (Required/Optional/Not required)', synonyms: ['gre', 'gre requirement'] },
    { key: 'notes', label: 'Notes', synonyms: ['notes', 'comments', 'remarks'] },
  ],
};

async function parseFile(filename: string, base64: string): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const buf = Buffer.from(base64, 'base64');
  if (buf.length > 15 * 1024 * 1024) throw Object.assign(new Error('File too large (max 15 MB)'), { status: 400 });
  if (/\.xlsx$/i.test(filename)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.worksheets[0];
    if (!ws) return { headers: [], rows: [] };
    const headers: string[] = [];
    ws.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => { headers[col - 1] = String(cell.text ?? '').trim() || `Column ${col}`; });
    const rows: Record<string, string>[] = [];
    ws.eachRow((row, idx) => {
      if (idx === 1) return;
      const r: Record<string, string> = {};
      headers.forEach((h, i) => {
        const cell = row.getCell(i + 1);
        const v: any = cell.value;
        r[h] = v instanceof Date ? v.toISOString().slice(0, 10) : String(cell.text ?? '').trim();
      });
      if (Object.values(r).some((v) => v)) rows.push(r);
    });
    return { headers, rows };
  }
  if (/\.xls$/i.test(filename)) throw Object.assign(new Error('Old .xls files are not supported – save as .xlsx or .csv'), { status: 400 });
  const text = buf.toString('utf8').replace(/^﻿/, '');
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim() });
  return { headers: parsed.meta.fields ?? [], rows: parsed.data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '').trim()]))) };
}

function suggestMapping(entity: string, headers: string[]) {
  const fields = IMPORT_FIELDS[entity];
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  for (const f of fields) {
    const h = headers.find((h) => !used.has(h) && (norm(h) === norm(f.label) || f.synonyms.includes(norm(h)) || norm(h) === f.key.replace(/_/g, ' ')));
    if (h) { mapping[f.key] = h; used.add(h); }
  }
  return mapping;
}

dataRouter.post('/import/preview', async (req, res) => {
  const { entity, filename, content_base64 } = req.body ?? {};
  if (!IMPORT_FIELDS[entity]) return res.status(400).json({ error: 'entity must be universities or programs' });
  const { headers, rows } = await parseFile(filename ?? 'upload.csv', content_base64 ?? '');
  if (rows.length > 5000) return res.status(400).json({ error: 'Too many rows (max 5000 per import)' });
  res.json({ headers, rows, totalRows: rows.length, suggestedMapping: suggestMapping(entity, headers), fields: IMPORT_FIELDS[entity] });
});

const num = (v: any) => { if (v == null || v === '') return null; const n = Number(String(v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n; };
const dateOrNull = (v: any) => { if (!v) return null; const s = String(v).trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s; const d = Date.parse(s); return isNaN(d) ? null : new Date(d).toISOString().slice(0, 10); };

function mapRow(entity: string, row: Record<string, string>, mapping: Record<string, string>) {
  const out: Record<string, any> = {};
  for (const [field, header] of Object.entries(mapping)) if (header) out[field] = row[header] ?? '';
  if (entity === 'universities') {
    return {
      uni: {
        name: out.name, country: out.country || null, city: out.city || null, website: out.website || null, admissions_url: out.admissions_url || null,
        portal_url: out.portal_url || null, tier: out.tier ? (String(out.tier).includes('1') ? 1 : 2) : undefined,
        ownership: /public/i.test(out.ownership ?? '') ? 'Public' : /private/i.test(out.ownership ?? '') ? 'Private' : undefined,
        application_fee: num(out.application_fee), application_fee_currency: out.application_fee_currency || null, fee_waiver_info: out.fee_waiver_info || null, notes: out.notes || null,
      },
      ranking: num(out.global_rank) ? { rank_value: num(out.global_rank), source: out.ranking_source || 'Imported', year: num(out.ranking_year) } : null,
    };
  }
  const deg = out.degree_type && DEGREE_TYPES.includes(out.degree_type) ? out.degree_type : classifyDegreeType(`${out.name ?? ''} ${out.degree_type ?? ''}`);
  const season = SEASONS.find((s) => s.toLowerCase() === String(out.intake_season ?? '').trim().toLowerCase()) ?? (/autumn/i.test(out.intake_season ?? '') ? 'Fall' : null);
  return {
    university: { name: out.university, country: out.country || null, tier: out.tier ? (String(out.tier).includes('1') ? 1 : 2) : 2 },
    program: {
      name: out.name, degree_type: deg, category: out.category || null, department: out.department || null, program_url: out.program_url || null, portal_url: out.portal_url || null,
      duration_months: num(out.duration_months), tuition_amount: num(out.tuition_amount), tuition_currency: out.tuition_currency || null, application_fee: num(out.application_fee),
      fee_waiver_available: /^y/i.test(out.fee_waiver_available ?? '') ? 'Yes' : /^n/i.test(out.fee_waiver_available ?? '') ? 'No' : undefined, notes: out.notes || null,
    },
    intake: season && num(out.intake_year) ? { season, year: num(out.intake_year), status: out.intake_status || undefined, application_deadline: dateOrNull(out.application_deadline), priority_deadline: dateOrNull(out.priority_deadline) } : null,
    requirements: Object.fromEntries(Object.entries({ min_cgpa: num(out.min_cgpa), min_cgpa_scale: num(out.min_cgpa_scale), min_percentage: num(out.min_percentage), ielts_min: num(out.ielts_min), toefl_min: num(out.toefl_min), gre_requirement: ['Required', 'Optional', 'Recommended', 'Not required'].find((g) => g.toLowerCase() === String(out.gre_requirement ?? '').toLowerCase()) }).filter(([, v]) => v != null)),
  };
}

function diff(current: Record<string, any>, incoming: Record<string, any>) {
  const d: { field: string; current: any; incoming: any }[] = [];
  for (const [k, v] of Object.entries(incoming)) {
    if (v === undefined || v === null || v === '' || k === 'name') continue;
    if (current[k] == null || String(current[k]) !== String(v)) d.push({ field: k, current: current[k] ?? null, incoming: v });
  }
  return d;
}

/** Dry run: classify each row as create / update (with field diffs) / unchanged / error. Nothing is written. */
dataRouter.post('/import/analyze', (req, res) => {
  const { entity, rows, mapping } = req.body ?? {};
  if (!IMPORT_FIELDS[entity]) return res.status(400).json({ error: 'Unknown entity' });
  const missingRequired = IMPORT_FIELDS[entity].filter((f) => f.required && !mapping?.[f.key]);
  if (missingRequired.length) return res.status(400).json({ error: `Map required columns: ${missingRequired.map((f) => f.label).join(', ')}` });
  const seen = new Set<string>();
  const results = (rows as Record<string, string>[]).map((row, i) => {
    const m: any = mapRow(entity, row, mapping);
    if (entity === 'universities') {
      if (!m.uni.name) return { row: i, action: 'error', message: 'Missing university name' };
      const key = normalizeUniversityName(m.uni.name);
      if (seen.has(key)) return { row: i, action: 'skip', message: 'Duplicate row within file' };
      seen.add(key);
      const cur = get('SELECT * FROM universities WHERE normalized_name = ?', [key]);
      if (!cur) return { row: i, action: 'create', label: m.uni.name };
      const d = diff(cur, m.uni);
      return { row: i, action: d.length ? 'update' : 'unchanged', match_id: cur.id, label: cur.name, diffs: d };
    }
    if (!m.university.name || !m.program.name) return { row: i, action: 'error', message: 'Missing university or program name' };
    const uniKey = normalizeUniversityName(m.university.name);
    const progKey = `${uniKey}|${normalizeProgramName(m.program.name)}|${m.program.degree_type}|${m.intake?.season ?? ''}${m.intake?.year ?? ''}`;
    if (seen.has(progKey)) return { row: i, action: 'skip', message: 'Duplicate row within file' };
    seen.add(progKey);
    const uni = get('SELECT * FROM universities WHERE normalized_name = ?', [uniKey]);
    const prog = uni ? get('SELECT * FROM programs WHERE university_id = ? AND normalized_name = ? AND program_family = ?', [uni.id, normalizeProgramName(m.program.name), PROGRAM_FAMILY[m.program.degree_type]]) : null;
    if (!prog) return { row: i, action: 'create', label: `${m.program.name} @ ${m.university.name}`, newUniversity: !uni };
    const d = diff(prog, m.program);
    const req = get('SELECT * FROM program_requirements WHERE program_id = ?', [prog.id]) ?? {};
    d.push(...diff(req, m.requirements).map((x) => ({ ...x, field: `requirements.${x.field}` })));
    if (m.intake) {
      const it = get('SELECT * FROM intakes WHERE program_id = ? AND season = ? AND year = ?', [prog.id, m.intake.season, m.intake.year]);
      if (!it) d.push({ field: 'intake', current: null, incoming: `${m.intake.season} ${m.intake.year}` });
      else {
        const dl = get(`SELECT date FROM intake_deadlines WHERE intake_id = ? AND kind = 'Application deadline'`, [it.id]);
        if (m.intake.application_deadline && dl?.date !== m.intake.application_deadline) d.push({ field: `${m.intake.season} ${m.intake.year} application deadline`, current: dl?.date ?? null, incoming: m.intake.application_deadline });
      }
    }
    return { row: i, action: d.length ? 'update' : 'unchanged', match_id: prog.id, label: `${prog.name} @ ${uni!.name}`, diffs: d };
  });
  res.json({ results, counts: results.reduce((a: any, r: any) => ({ ...a, [r.action]: (a[r.action] ?? 0) + 1 }), {}) });
});

/** Apply. `decisions[rowIndex]` must be "create" | "update" | "skip"; updates only change the shown diff fields. */
dataRouter.post('/import/commit', (req, res) => {
  const { entity, rows, mapping, decisions } = req.body ?? {};
  if (!IMPORT_FIELDS[entity]) return res.status(400).json({ error: 'Unknown entity' });
  const stats = { created: 0, updated: 0, skipped: 0, errors: [] as string[] };
  tx(() => {
    (rows as Record<string, string>[]).forEach((row, i) => {
      const decision = decisions?.[i] ?? 'skip';
      if (decision === 'skip') { stats.skipped++; return; }
      try {
        const m: any = mapRow(entity, row, mapping);
        if (entity === 'universities') {
          const key = normalizeUniversityName(m.uni.name);
          const cur = get('SELECT * FROM universities WHERE normalized_name = ?', [key]);
          let id: number;
          if (!cur && decision === 'create') {
            id = insert('universities', { ...m.uni, tier: m.uni.tier ?? 2, normalized_name: key, domain: domainFromUrl(m.uni.website), origin: 'import' });
            stats.created++;
          } else if (cur && decision === 'update') {
            const upd = Object.fromEntries(Object.entries(m.uni).filter(([k, v]) => v != null && v !== '' && k !== 'name'));
            updateTracked('universities', 'university', cur.id, upd, 'import');
            id = cur.id; stats.updated++;
          } else { stats.skipped++; return; }
          if (m.ranking && !get('SELECT id FROM university_rankings WHERE university_id = ? AND source = ? AND IFNULL(year,0) = IFNULL(?,0)', [id, m.ranking.source, m.ranking.year])) {
            insert('university_rankings', { university_id: id, scope: 'Global', ...m.ranking });
          }
          return;
        }
        const uniKey = normalizeUniversityName(m.university.name);
        let uni = get('SELECT * FROM universities WHERE normalized_name = ?', [uniKey]);
        if (!uni) {
          const uid = insert('universities', { name: m.university.name, normalized_name: uniKey, country: m.university.country, tier: m.university.tier ?? 2, origin: 'import' });
          uni = get('SELECT * FROM universities WHERE id = ?', [uid]);
        }
        const normName = normalizeProgramName(m.program.name);
        let prog = get('SELECT * FROM programs WHERE university_id = ? AND normalized_name = ? AND program_family = ?', [uni!.id, normName, PROGRAM_FAMILY[m.program.degree_type]]);
        if (!prog && decision === 'create') {
          const pid = insert('programs', { ...m.program, university_id: uni!.id, normalized_name: normName, program_family: PROGRAM_FAMILY[m.program.degree_type], origin: 'import', verification_status: 'Unverified' });
          insert('program_requirements', { program_id: pid, ...m.requirements });
          prog = get('SELECT * FROM programs WHERE id = ?', [pid]);
          stats.created++;
        } else if (prog && decision === 'update') {
          const upd = Object.fromEntries(Object.entries(m.program).filter(([k, v]) => v != null && v !== '' && !['name', 'degree_type'].includes(k)));
          updateTracked('programs', 'program', prog.id, upd, 'import');
          if (Object.keys(m.requirements).length) {
            if (!get('SELECT program_id FROM program_requirements WHERE program_id = ?', [prog.id])) insert('program_requirements', { program_id: prog.id });
            updateTracked('program_requirements', 'requirements', prog.id, m.requirements, 'import', null, 'program_id');
          }
          stats.updated++;
        } else if (!prog) { stats.skipped++; return; }
        if (m.intake && prog) {
          let it = get('SELECT * FROM intakes WHERE program_id = ? AND season = ? AND year = ?', [prog.id, m.intake.season, m.intake.year]);
          if (!it) {
            const iid = insert('intakes', { program_id: prog.id, season: m.intake.season, year: m.intake.year, status: m.intake.status && /open|expected|closed|not offered|confirmed/i.test(m.intake.status) ? normalizeIntakeStatus(m.intake.status) : 'Information Unverified' });
            it = get('SELECT * FROM intakes WHERE id = ?', [iid]);
          }
          for (const [kind, date] of [['Application deadline', m.intake.application_deadline], ['Priority deadline', m.intake.priority_deadline]] as const) {
            if (!date) continue;
            const cur = get('SELECT * FROM intake_deadlines WHERE intake_id = ? AND kind = ?', [it!.id, kind]);
            if (!cur) { const did = insert('intake_deadlines', { intake_id: it!.id, kind, date }); recordHistory('deadline', did, 'date', null, date, 'import', null, 'deadline', kind); }
            else if (cur.date !== date && decision === 'update') updateTracked('intake_deadlines', 'deadline', cur.id, { date }, 'import');
          }
        }
      } catch (e: any) {
        stats.errors.push(`Row ${i + 2}: ${e?.message ?? e}`);
      }
    });
  });
  audit('import', null, 'commit', { entity, ...stats, errors: stats.errors.length });
  res.json(stats);
});

function normalizeIntakeStatus(s: string) {
  const t = s.toLowerCase();
  if (t.includes('not offered')) return 'Not Offered';
  if (t.includes('open')) return 'Open';
  if (t.includes('expected')) return 'Expected';
  if (t.includes('closed')) return 'Closed';
  if (t.includes('confirmed')) return 'Confirmed Available';
  return 'Information Unverified';
}

dataRouter.get('/import/template/:entity', (req, res) => {
  const fields = IMPORT_FIELDS[req.params.entity];
  if (!fields) return res.status(404).json({ error: 'Unknown entity' });
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.entity}-template.csv"`);
  res.send(Papa.unparse([fields.map((f) => f.label)]));
});

// ---------------------------------------------------------------- export
function exportRows(entity: string, q: Record<string, string>): Record<string, any>[] {
  switch (entity) {
    case 'universities':
      return all(`SELECT u.name, u.official_name, u.tier, u.country, u.city, u.ownership, u.website, u.admissions_url, u.portal_url, u.application_fee, u.application_fee_currency,
        u.fee_waiver_info, u.tuition_range, u.scholarship_availability, u.verification_status, u.last_verified_at, u.notes,
        (SELECT MIN(rank_value) FROM university_rankings r WHERE r.university_id = u.id AND r.scope='Global') AS best_global_rank,
        (SELECT COUNT(*) FROM programs p WHERE p.university_id = u.id AND p.archived = 0) AS programs
        FROM universities u WHERE u.archived = 0 ${q.tier ? 'AND u.tier = ' + Number(q.tier) : ''} ORDER BY u.tier, u.name`);
    case 'courses':
      return listPrograms(q as any).map((p) => ({
        university: p.university_name, tier: p.tier, country: p.country, course: p.name, degree_type: p.degree_type, family: p.program_family, category: p.category,
        intakes: p.intakes.map((i: any) => `${i.label} (${i.status})`).join('; '), next_deadline: p.next_deadline, eligibility: p.eligibility.status, eligibility_score: p.eligibility.score,
        tuition: p.tuition_amount, tuition_currency: p.tuition_currency, application_fee: p.application_fee, fee_waiver: p.fee_waiver_available,
        shortlisted: p.shortlisted ? 'Yes' : 'No', application_status: p.application_status, program_url: p.program_url, verification: p.verification_status,
      }));
    case 'applications':
      return listApplications(q as any).map((a) => ({
        university: a.university_name, tier: a.tier, program: a.program_name, intake: a.intake, status: a.status, stage: a.stage, completion_percent: a.completion.percent,
        sections_completed: a.completion.completed, sections_remaining: a.completion.remaining, deadline: a.deadline, documents_ready: `${a.docs.ready}/${a.docs.required}`,
        fee_waiver: a.fee_waiver?.status, next_action: a.next_action_effective, submitted_at: a.submitted_at, confirmation_ref: a.confirmation_ref, updated_at: a.updated_at,
      }));
    case 'shortlist':
      return all(`SELECT u.name AS university, u.tier, p.name AS program, s.priority, i.season || ' ' || i.year AS intake, s.notes FROM shortlists s JOIN programs p ON p.id = s.program_id
        JOIN universities u ON u.id = p.university_id LEFT JOIN intakes i ON i.id = s.intake_id ORDER BY s.priority, u.name`);
    case 'deadlines':
      return all(`SELECT d.date, d.kind, u.name AS university, u.tier, p.name AS program, i.season || ' ' || i.year AS intake, i.status AS intake_status, d.verification_status, d.source_url
        FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id JOIN programs p ON p.id = i.program_id JOIN universities u ON u.id = p.university_id WHERE p.archived = 0 ORDER BY d.date`);
    case 'documents':
      return all(`SELECT u.name AS university, p.name AS program, i.season || ' ' || i.year AS intake, d.name AS document, CASE d.required WHEN 1 THEN 'Required' ELSE 'Optional' END AS required,
        d.required_for, COALESCE(d.status, m.status, 'Not Available') AS status, d.notes, d.last_checked_at FROM document_readiness d JOIN applications a ON a.id = d.application_id
        JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id JOIN intakes i ON i.id = a.intake_id LEFT JOIN document_requirements m ON m.doc_key = d.doc_key ORDER BY u.name, p.name`);
    case 'fee-waivers':
      return all(`SELECT u.name AS university, u.tier, p.name AS program, i.season || ' ' || i.year AS intake, f.fee_amount, f.fee_currency, f.waiver_available, f.status, f.waiver_type,
        f.deadline, f.request_date, f.approval_date, f.rejection_date, CASE WHEN f.waiver_code IS NOT NULL THEN 'received' END AS waiver_code, f.notes, f.source_url
        FROM fee_waivers f JOIN applications a ON a.id = f.application_id JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id JOIN intakes i ON i.id = a.intake_id ORDER BY u.name`);
    default:
      throw Object.assign(new Error('Unknown export'), { status: 404 });
  }
}

dataRouter.get('/export/full.json', (_req, res) => {
  const tables = all(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'`).map((t) => t.name);
  const out: Record<string, any> = { exported_at: nowIso(), note: 'Credentials and API keys are excluded.' };
  for (const t of tables) {
    if (t === 'credentials') continue;
    let rows = all(`SELECT * FROM ${t}`);
    if (t === 'sources') rows = rows.map((r) => ({ ...r, content_excerpt: undefined }));
    if (t === 'user_settings') rows = rows.map((r) => (r.key === 'ai' ? { ...r, value_json: { ...r.value_json, api_key_enc: undefined } } : r));
    out[t] = rows;
  }
  res.setHeader('Content-Disposition', `attachment; filename="admissions-portal-${nowIso().slice(0, 10)}.json"`);
  res.json(out);
});

dataRouter.get('/export/:entity', async (req, res) => {
  const entity = req.params.entity;
  const format = (req.query.format as string) === 'xlsx' ? 'xlsx' : 'csv';
  const rows = exportRows(entity, req.query as any);
  const name = `${entity}-${nowIso().slice(0, 10)}.${format}`;
  audit('export', null, entity, { format, rows: rows.length });
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return res.send('﻿' + Papa.unparse(rows.length ? rows : [{ info: 'No rows' }]));
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(entity);
  const cols = rows.length ? Object.keys(rows[0]) : ['info'];
  ws.columns = cols.map((c) => ({ header: c.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()), key: c, width: Math.min(50, Math.max(12, c.length + 4)) }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  rows.forEach((r) => ws.addRow(r));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
});

// ---------------------------------------------------------------- backups
dataRouter.get('/backups', (_req, res) => {
  if (isRemoteDb()) return res.json({ hosted: true, files: [], database: 'Turso (hosted)', dir: null });
  const dir = backupDir();
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse().map((f) => {
    const st = fs.statSync(path.join(dir, f));
    return { file: f, size: st.size, created_at: st.mtime.toISOString() };
  }) : [];
  res.json({ dir, files, database: dbPath() });
});

dataRouter.post('/backups', (_req, res) => {
  const r = backupDatabase('manual');
  audit('backup', null, 'create', { file: path.basename(r.file) });
  res.status(201).json({ file: path.basename(r.file) });
});

dataRouter.post('/backups/restore', (req, res) => {
  const file = String(req.body?.file ?? '');
  if (!/^portal-[\w\-]+\.db$/.test(file)) return res.status(400).json({ error: 'Invalid backup name' });
  const src = path.join(backupDir(), file);
  if (!fs.existsSync(src)) return res.status(404).json({ error: 'Backup not found' });
  if (isRemoteDb()) return res.status(400).json({ error: 'Restore of file backups is only available in the local app. Turso keeps point-in-time backups of the hosted database.' });
  if (req.body?.confirm !== 'RESTORE') return res.status(400).json({ error: 'Confirmation required' });
  const target = dbPath();
  backupDatabase('pre-restore');
  closeDb();
  for (const ext of ['-wal', '-shm']) if (fs.existsSync(target + ext)) fs.unlinkSync(target + ext);
  fs.copyFileSync(src, target);
  fs.chmodSync(target, 0o600);
  openDb(target);
  ensureDefaults();
  audit('backup', null, 'restore', { file });
  res.json({ ok: true, restored: file });
});
