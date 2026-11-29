// npm run seed:demo
// Creates a SEPARATE demo database (data/demo.db) filled with clearly fictional sample universities and
// programs so you can explore every screen. Your real database (data/portal.db) is never touched.
// Start the demo with:  DATABASE_PATH=./data/demo.db npm run dev
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, insert, openDb, run, get } from '../db/index.js';
import { ensureDefaults } from '../db/seed.js';
import { normalizeProgramName, normalizeUniversityName } from '../lib/normalize.js';
import { ensureApplicationScaffold, setApplicationStatus } from '../lib/services.js';
import { PROGRAM_FAMILY } from '../../shared/constants.js';

const file = process.env.DATABASE_PATH ?? path.join(DATA_DIR, 'demo.db');
if (path.basename(file) === 'portal.db') {
  console.error('Refusing to seed demo data into your real database (portal.db). Use a different DATABASE_PATH.');
  process.exit(1);
}
for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(file + ext)) fs.unlinkSync(file + ext);
openDb(file);
ensureDefaults();

const MOCK = 'http://localhost:4317/mock-portal/';
const y = new Date().getUTCFullYear();
const d = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400_000).toISOString().slice(0, 10);

const unis = [
  { name: 'Northbridge Institute of Technology (SAMPLE)', country: 'United States', city: 'Northbridge', tier: 1, fee: 90, cur: 'USD', rank: 45 },
  { name: 'University of Eastvale (SAMPLE)', country: 'United Kingdom', city: 'Eastvale', tier: 1, fee: 0, cur: 'GBP', rank: 88 },
  { name: 'Lakeshore Technical University (SAMPLE)', country: 'Germany', city: 'Lakeshore', tier: 2, fee: 75, cur: 'EUR', rank: 210 },
  { name: 'Maple Ridge University (SAMPLE)', country: 'Canada', city: 'Maple Ridge', tier: 2, fee: 120, cur: 'CAD', rank: 160 },
  { name: 'Harbourview University (SAMPLE)', country: 'Australia', city: 'Harbourview', tier: 1, fee: 100, cur: 'AUD', rank: 70 },
];

const programs: Record<string, any[]> = {
  'Northbridge Institute of Technology (SAMPLE)': [
    { name: 'MS in Computer Science', type: 'MS', cat: 'Computer Science', tuition: 52000, req: { min_degree_years: 4, accepted_disciplines_json: ['Computer Science', 'Engineering'], min_gpa_4: 3.0, toefl_min: 90, ielts_min: 7, gre_requirement: 'Optional', programming_requirement: 'Required', math_requirement: 'Required' }, intakes: [['Fall', y + 1, 'Open', [['Priority deadline', d(20)], ['Application deadline', d(55)]]], ['Spring', y + 1, 'Not Offered', []]], waiver: 'Yes' },
    { name: 'MS/PhD in Artificial Intelligence (Integrated)', type: 'Integrated Masters + PhD', cat: 'Artificial Intelligence', tuition: 0, req: { min_degree_years: 4, accepted_disciplines_json: ['Computer Science', 'Mathematics'], min_gpa_4: 3.5, research_requirement: 'Required', gre_requirement: 'Recommended', toefl_min: 100 }, intakes: [['Fall', y + 1, 'Open', [['Application deadline', d(12)]]]], waiver: 'Unknown' },
    { name: 'MS in Business Analytics', type: 'MS', cat: 'Business Analytics', tuition: 61000, req: { min_degree_years: 4, accepted_disciplines_json: ['Any'], toefl_min: 95, gmat_requirement: 'Optional', stats_requirement: 'Required' }, intakes: [['Fall', y + 1, 'Expected', []], ['Spring', y + 1, 'Open', [['Application deadline', d(-3)]]]], waiver: 'Yes' },
  ],
  'University of Eastvale (SAMPLE)': [
    { name: 'MSc Data Science', type: 'MSc', cat: 'Data Science', tuition: 32000, req: { min_degree_years: 3, accepted_disciplines_json: ['Computer Science', 'Statistics', 'Mathematics'], min_percentage: 65, ielts_min: 6.5, ielts_min_band: 6, english_waiver_moi: 1 }, intakes: [['Fall', y + 1, 'Open', [['Application deadline', d(90)], ['Scholarship deadline', d(30)]]]], waiver: 'No' },
    { name: 'MSc Management of Information Systems and Digital Innovation', type: 'MSc', cat: 'Information Systems', tuition: 34000, req: { min_degree_years: 3, accepted_disciplines_json: ['Any'], min_cgpa: 7.0, min_cgpa_scale: 10, ielts_min: 7 }, intakes: [['Fall', y + 1, 'Open', [['Application deadline', d(70)]]]], waiver: 'No' },
  ],
  'Lakeshore Technical University (SAMPLE)': [
    { name: 'MSc Data Engineering and Analytics', type: 'MSc', cat: 'Data Analytics', tuition: 3000, req: { min_degree_years: 3, accepted_disciplines_json: ['Computer Science', 'Information Technology'], min_cgpa: 6.5, min_cgpa_scale: 10, min_cgpa_strict: 0, ielts_min: 6.5, math_requirement: 'Required' }, intakes: [['Fall', y + 1, 'Expected', []], ['Spring', y + 1, 'Open', [['Application deadline', d(40)]]]], waiver: 'Unknown' },
  ],
  'Maple Ridge University (SAMPLE)': [
    { name: 'Master of Engineering in Electrical and Computer Engineering', type: 'MEng', cat: 'Computer Engineering', tuition: 38000, req: { min_degree_years: 4, accepted_disciplines_json: ['Electrical Engineering', 'Computer Engineering', 'Computer Science'], min_percentage: 70, ielts_min: 6.5 }, intakes: [['Fall', y + 1, 'Open', [['Application deadline', d(25)]]], ['Spring', y + 2, 'Not Announced', []]], waiver: 'Yes' },
    { name: 'Master of Management in Artificial Intelligence', type: 'Masters', cat: 'AI for Business', tuition: 45000, req: { min_degree_years: 4, accepted_disciplines_json: ['Any'], work_experience_months_min: 0, ielts_min: 7, case_by_case: 1 }, intakes: [['Fall', y + 1, 'Open', [['Application deadline', d(8)]]]], waiver: 'No' },
  ],
  'Harbourview University (SAMPLE)': [
    { name: 'Master of Information Technology', type: 'Masters', cat: 'Information Systems', tuition: 47000, req: { min_degree_years: 3, accepted_disciplines_json: ['Any'], min_percentage: 60, ielts_min: 6.5 }, intakes: [['Spring', y + 1, 'Open', [['Application deadline', d(35)]]], ['Fall', y + 1, 'Open', [['Application deadline', d(150)]]]], waiver: 'No' },
    { name: 'Master of Technology Management', type: 'Masters', cat: 'Technology Management', tuition: 44000, req: null, intakes: [['Spring', y + 1, 'Information Unverified', []]], waiver: 'Unknown' },
  ],
};

for (const u of unis) {
  const uid = insert('universities', {
    name: u.name, normalized_name: normalizeUniversityName(u.name), country: u.country, city: u.city, tier: u.tier, origin: 'sample',
    website: 'http://localhost:4317/mock-portal/', portal_url: MOCK, application_fee: u.fee, application_fee_currency: u.cur, verification_status: 'Unverified',
    notes: 'FICTIONAL SAMPLE DATA for demonstrating the portal. Not a real university.',
  });
  insert('university_rankings', { university_id: uid, source: 'Sample ranking', year: y, scope: 'Global', rank_value: u.rank });
  for (const p of programs[u.name] ?? []) {
    const pid = insert('programs', {
      university_id: uid, name: p.name, normalized_name: normalizeProgramName(p.name), degree_type: p.type, program_family: PROGRAM_FAMILY[p.type], category: p.cat,
      tuition_amount: p.tuition, tuition_currency: u.cur, tuition_period: 'per year', application_fee: u.fee, application_fee_currency: u.cur, fee_waiver_available: p.waiver,
      duration_months: p.type === 'Integrated Masters + PhD' ? 60 : 18, portal_url: MOCK, program_url: MOCK, origin: 'sample', verification_status: 'Unverified', study_mode: 'On-campus', attendance: 'Full-time',
    });
    insert('program_requirements', { program_id: pid, ...(p.req ?? {}), verification_status: 'Unverified' });
    for (const [season, year, status, dls] of p.intakes) {
      const iid = insert('intakes', { program_id: pid, season, year, status, verification_status: 'Unverified' });
      for (const [kind, date] of dls) insert('intake_deadlines', { intake_id: iid, kind, date });
    }
  }
}

const progId = (n: string) => get('SELECT id FROM programs WHERE name = ?', [n])!.id;
const intakeId = (pid: number, season: string) => get('SELECT id FROM intakes WHERE program_id = ? AND season = ? ORDER BY year LIMIT 1', [pid, season])!.id;
insert('shortlists', { program_id: progId('MS in Computer Science'), intake_id: intakeId(progId('MS in Computer Science'), 'Fall'), priority: 'Dream' });
insert('shortlists', { program_id: progId('MSc Data Science'), intake_id: intakeId(progId('MSc Data Science'), 'Fall'), priority: 'Target' });
insert('shortlists', { program_id: progId('Master of Information Technology'), intake_id: intakeId(progId('Master of Information Technology'), 'Spring'), priority: 'Safe' });

const mkApp = (name: string, season: string, status: string, done: string[], inProg: string[] = []) => {
  const pid = progId(name);
  const id = insert('applications', { program_id: pid, intake_id: intakeId(pid, season), status: 'Interested', automation_mode: 'Autofill' });
  ensureApplicationScaffold(id);
  for (const k of done) run(`UPDATE application_sections SET status = 'Completed' WHERE application_id = ? AND key = ?`, [id, k]);
  for (const k of inProg) run(`UPDATE application_sections SET status = 'In Progress' WHERE application_id = ? AND key = ?`, [id, k]);
  setApplicationStatus(id, status, 'system', 'Demo data');
  return id;
};
mkApp('MS in Computer Science', 'Fall', 'Application In Progress', ['registration', 'personal', 'academic', 'program'], ['sop', 'resume']);
mkApp('MSc Data Science', 'Fall', 'Registered', ['registration']);
mkApp('Master of Information Technology', 'Spring', 'Interested', []);
const ecId = mkApp('Master of Engineering in Electrical and Computer Engineering', 'Fall', 'Fee Waiver Requested', ['registration', 'personal', 'academic', 'program', 'resume', 'work'], ['sop']);
run(`UPDATE fee_waivers SET status = 'Requested', requested = 1, request_date = ? WHERE application_id = ?`, [d(-5), ecId]);

for (const k of ['cv', 'class10', 'class12', 'sem1', 'sem2', 'sem3', 'sem4', 'sem5', 'sem6']) run(`UPDATE document_requirements SET status = 'Ready' WHERE doc_key = ?`, [k]);
for (const k of ['sop', 'sem7', 'consolidated_transcript']) run(`UPDATE document_requirements SET status = 'Preparing' WHERE doc_key = ?`, [k]);
run(`UPDATE document_requirements SET status = 'Draft Ready' WHERE doc_key = 'lor1'`);
run(`UPDATE applicant_profile SET full_name = 'Sample Applicant', email = 'sample@example.com', preferred_countries_json = '["United States","United Kingdom","Germany","Canada","Australia"]' WHERE id = 1`);
insert('notifications', { type: 'System', title: 'Demo database loaded', description: 'Everything here is fictional sample data. Your real data lives in data/portal.db.', verification_status: 'Officially Verified', created_at: new Date().toISOString() });
console.log(`Demo database created at ${file}\nStart it with:  DATABASE_PATH=${file} npm run dev`);
