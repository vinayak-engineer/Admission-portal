import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { setup, makeProgram } from './helpers.js';
import { runDeadlineReminders, refreshIntakeStatuses } from '../server/scheduler.js';
import { addDays } from '../server/lib/services.js';
import { todayIso } from '../server/db/index.js';

let ctx: ReturnType<typeof setup>;
beforeEach(() => { ctx = setup(); });
const fall = (year = 2027, dl?: string) => ({ season: 'Fall', year, status: 'Open', deadlines: dl ? [{ kind: 'Application deadline', date: dl }] : [] });
const spring = (year = 2027) => ({ season: 'Spring', year, status: 'Expected' });

describe('security', () => {
  it('rejects mutations without the client header and foreign Host headers', async () => {
    const r1 = await request(ctx.app).post('/api/universities').send({ name: 'X' });
    expect(r1.status).toBe(403);
    const r2 = await request(ctx.app).get('/api/health').set('Host', 'evil.example');
    expect(r2.status).toBe(403);
  });
});

describe('profile', () => {
  it('seeds the initial profile from the brief and lets the user edit it', async () => {
    const p = (await ctx.api.get('/profile')).body;
    expect(p.profile).toMatchObject({ degree: 'B.Tech', cgpa: 6.86, cgpa_scale: 10, class12_percent: 77.9, class10_percent: 81.1 });
    expect(p.completeness.missingUseful.join(' ')).toMatch(/English test/);
    const r = await ctx.api.put('/profile', { full_name: 'Test Person', ielts_overall: 7 });
    expect(r.body.profile.full_name).toBe('Test Person');
  });
});

describe('universities', () => {
  it('creates, searches, prevents duplicates and switches tier without losing data', async () => {
    const { universityId, programId, intakeIds } = await makeProgram(ctx.api, { tier: 1, intakes: [fall()] });
    const app = await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[0] });
    expect(app.status).toBe(201);
    const dup = await ctx.api.post('/universities', { name: 'The Test University' });
    expect(dup.status).toBe(409);
    expect((await ctx.api.get('/universities?q=Test')).body).toHaveLength(1);
    expect((await ctx.api.get('/universities?tier=2')).body).toHaveLength(0);
    const t = await ctx.api.post(`/universities/${universityId}/tier`, { tier: 2 });
    expect(t.body.tier).toBe(2);
    const detail = (await ctx.api.get(`/universities/${universityId}`)).body;
    expect(detail.programs).toHaveLength(1);
    expect(detail.applications).toHaveLength(1);
    expect((await ctx.api.get('/universities?tier=2')).body[0].applications_total).toBe(1);
    expect(detail.history.some((h: any) => h.field === 'tier')).toBe(true);
  });

  it('archives and restores', async () => {
    const { universityId } = await makeProgram(ctx.api);
    await ctx.api.post(`/universities/${universityId}/archive`, { archived: true });
    expect((await ctx.api.get('/universities')).body).toHaveLength(0);
    expect((await ctx.api.get('/universities?archived=1')).body).toHaveLength(1);
  });
});

describe('courses, intakes and eligibility', () => {
  it('prevents duplicate programs and edits courses', async () => {
    const { universityId, programId } = await makeProgram(ctx.api);
    const dup = await ctx.api.post('/programs', { university_id: universityId, name: 'Master of Science in Data Science' });
    expect(dup.status).toBe(409);
    const e = await ctx.api.patch(`/programs/${programId}`, { tuition_amount: 12000, tuition_currency: 'EUR' });
    expect(e.body.tuition_amount).toBe(12000);
    const d = (await ctx.api.get(`/programs/${programId}`)).body;
    expect(d.history.some((h: any) => h.field === 'tuition_amount' && h.changed_by === 'user')).toBe(true);
  });

  it('keeps Spring and Fall separate', async () => {
    const a = await makeProgram(ctx.api, { name: 'MSc AI', intakes: [fall(2027)] });
    await makeProgram(ctx.api, { uni: 'Other University', name: 'MSc Analytics', intakes: [spring(2027), { season: 'Fall', year: 2027, status: 'Not Offered' }] });
    const fallList = (await ctx.api.get('/programs?season=Fall')).body.map((p: any) => p.name);
    const springList = (await ctx.api.get('/programs?season=Spring')).body.map((p: any) => p.name);
    expect(fallList).toEqual(['MSc AI']);
    expect(springList).toEqual(['MSc Analytics']);
    const dupIntake = await ctx.api.post(`/programs/${a.programId}/intakes`, fall(2027));
    expect(dupIntake.status).toBe(409);
    expect((await ctx.api.get('/programs?season=Fall&year=2028')).body).toHaveLength(0);
  });

  it('separates Masters and Integrated Masters + PhD', async () => {
    await makeProgram(ctx.api, { name: 'MSc Data Science' });
    await makeProgram(ctx.api, { name: 'Integrated MS-PhD in Machine Learning' });
    const integrated = (await ctx.api.get(`/programs?family=${encodeURIComponent('Integrated Masters + PhD')}`)).body;
    expect(integrated.map((p: any) => p.degree_type)).toEqual(['Integrated Masters + PhD']);
    expect((await ctx.api.get('/programs?family=Masters')).body).toHaveLength(1);
  });

  it('recomputes eligibility when requirements or the profile change, and filters by it', async () => {
    const { programId } = await makeProgram(ctx.api, { requirements: { min_cgpa: 7, min_cgpa_scale: 10 } });
    expect((await ctx.api.get(`/programs/${programId}/eligibility`)).body.status).toBe('Not Eligible');
    expect((await ctx.api.get('/programs?eligibility=Not Eligible')).body).toHaveLength(1);
    const r = await ctx.api.put(`/programs/${programId}/requirements`, { min_cgpa: 6.5, ielts_min: 6.5 });
    expect(r.body.previous_status).toBe('Not Eligible');
    expect(r.body.eligibility.status).toBe('Potentially Eligible');
    const notes = (await ctx.api.get('/notifications?group=eligibility')).body;
    expect(notes).toHaveLength(1);
    await ctx.api.put('/profile', { ielts_overall: 7 });
    expect((await ctx.api.get(`/programs/${programId}/eligibility`)).body.status).toBe('Eligible');
    expect((await ctx.api.get('/programs?eligibility=Eligible')).body).toHaveLength(1);
  });
});

describe('applications', () => {
  async function newApp(dl?: string) {
    const { programId, intakeIds } = await makeProgram(ctx.api, { intakes: [fall(2027, dl)], requirements: { gre_requirement: 'Required' } });
    const a = await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[0] });
    return a.body;
  }

  it('requires a specific intake and allows separate Spring & Fall applications for the same program', async () => {
    const { programId, intakeIds } = await makeProgram(ctx.api, { intakes: [fall(2027), spring(2028)] });
    expect((await ctx.api.post('/applications', { program_id: programId })).status).toBe(400);
    expect((await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[0] })).status).toBe(201);
    expect((await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[1] })).status).toBe(201);
    expect((await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[0] })).status).toBe(409);
    expect((await ctx.api.get('/programs?applied=1')).body).toHaveLength(1);
    expect((await ctx.api.get('/programs?applied=0')).body).toHaveLength(0);
  });

  it('scaffolds sections, a document checklist (incl. program-required docs) and fee waiver', async () => {
    const a = await newApp();
    expect(a.sections).toHaveLength(16);
    expect(a.documents.map((d: any) => d.doc_key)).toEqual(expect.arrayContaining(['sop', 'cv', 'sem1', 'sem8', 'provisional_degree', 'gre']));
    expect(a.fee_waiver.status).toBe('Not Investigated');
    expect(a.completion.percent).toBe(0);
  });

  it('updates completion dynamically and auto-advances status with history', async () => {
    const a = await newApp();
    const sec = (k: string) => a.sections.find((s: any) => s.key === k).id;
    let r = await ctx.api.patch(`/applications/${a.id}/sections/${sec('registration')}`, { status: 'Completed' });
    expect(r.body.completion.percent).toBe(5);
    expect(r.body.status).toBe('Registered');
    r = await ctx.api.patch(`/applications/${a.id}/sections/${sec('personal')}`, { status: 'In Progress' });
    expect(r.body.completion.percent).toBe(8); // (5 + 2.5)/100
    expect(r.body.status).toBe('Application In Progress');
    r = await ctx.api.patch(`/applications/${a.id}/sections/${sec('work')}`, { status: 'Not Applicable' });
    expect(r.body.completion.applicable).toBe(15);
    expect(r.body.history.length).toBeGreaterThanOrEqual(3);
    // configurable weights
    await ctx.api.put('/settings/completion_weights', { value: { ...Object.fromEntries(a.sections.map((s: any) => [s.key, 0])), registration: 1, personal: 1 } });
    r = await ctx.api.get(`/applications/${a.id}`);
    expect(r.body.completion.percent).toBe(75);
  });

  it('blocks "Submitted" without evidence and records verified submissions', async () => {
    const a = await newApp();
    expect((await ctx.api.patch(`/applications/${a.id}`, { status: 'Submitted' })).status).toBe(409);
    expect((await ctx.api.post(`/applications/${a.id}/stage`, { stage: 'Submitted' })).status).toBe(409);
    expect((await ctx.api.put(`/applications/${a.id}/milestones/application_submitted`, { achieved: true })).status).toBe(409);
    let r = await ctx.api.post(`/applications/${a.id}/submission`, {});
    expect(r.body.status).toBe('Submission Attempted – Verification Pending');
    r = await ctx.api.post(`/applications/${a.id}/submission`, { evidence_type: 'Confirmation number', confirmation_ref: 'REF-99812' });
    expect(r.body.status).toBe('Submission Confirmation Received');
    expect(r.body.confirmation_ref).toBe('REF-99812');
    expect(r.body.milestones.find((m: any) => m.key === 'confirmation_received').achieved).toBe(true);
    expect((await ctx.api.get('/programs?applied=submitted')).body).toHaveLength(1);
  });

  it('moves between Kanban stages with audit history', async () => {
    const a = await newApp();
    const r = await ctx.api.post(`/applications/${a.id}/stage`, { stage: 'In Progress' });
    expect(r.body.status).toBe('Application In Progress');
    expect(r.body.history[0].note).toMatch(/board/);
    expect((await ctx.api.get('/applications?stage=In Progress')).body).toHaveLength(1);
  });

  it('requires explicit approval text and snapshots the application', async () => {
    const a = await newApp();
    const ap = (await ctx.api.post(`/applications/${a.id}/approval-request`, {})).body;
    expect(ap.snapshot_json.completion.percent).toBe(0);
    expect(ap.snapshot_json.documents.length).toBeGreaterThan(5);
    expect((await ctx.api.post(`/approvals/${ap.id}/decide`, { decision: 'Approved' })).status).toBe(400);
    const ok = await ctx.api.post(`/approvals/${ap.id}/decide`, { decision: 'Approved', confirm: 'I have reviewed this application' });
    expect(ok.body.approvals[0].status).toBe('Approved');
    expect((await ctx.api.post(`/approvals/${ap.id}/decide`, { decision: 'Rejected' })).status).toBe(409);
  });
});

describe('documents (checklist only)', () => {
  it('tracks readiness with master inheritance and never stores contents', async () => {
    const { programId, intakeIds } = await makeProgram(ctx.api, { intakes: [fall()] });
    const a = (await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[0] })).body;
    const cat = (await ctx.api.get('/documents')).body.catalog;
    const sop = cat.find((c: any) => c.doc_key === 'sop');
    await ctx.api.patch(`/document-types/${sop.id}`, { status: 'Ready', file_content: 'SECRET', content_base64: 'AAAA' });
    let d = (await ctx.api.get(`/applications/${a.id}`)).body;
    expect(d.documents.find((x: any) => x.doc_key === 'sop').effective_status).toBe('Ready');
    const item = d.documents.find((x: any) => x.doc_key === 'sop');
    d = (await ctx.api.patch(`/application-documents/${item.id}`, { status: 'Needs Revision', local_reference: '/Users/me/sop.pdf' })).body;
    const updated = d.documents.find((x: any) => x.doc_key === 'sop');
    expect(updated.effective_status).toBe('Needs Revision');
    expect(updated.local_reference).toBeNull(); // disabled by default
    const docs = (await ctx.api.get('/documents?status=Needs Revision')).body;
    expect(docs.items).toHaveLength(1);
    expect(docs.summary.needs_revision).toBe(1);
    // Mark all required docs ready → application documents complete
    for (const c of cat) await ctx.api.patch(`/document-types/${c.id}`, { status: 'Ready' });
    await ctx.api.patch(`/application-documents/${item.id}`, { status: 'inherit' });
    expect((await ctx.api.get(`/applications/${a.id}`)).body.docs.complete).toBe(true);
    // the API has no upload route
    expect((await ctx.api.post(`/applications/${a.id}/upload`, {})).status).toBe(404);
  });
});

describe('fee waivers', () => {
  it('tracks request → approval → code and summarises', async () => {
    const { programId, intakeIds } = await makeProgram(ctx.api, { intakes: [fall()] });
    await ctx.api.patch(`/programs/${programId}`, { application_fee: 90, application_fee_currency: 'USD', fee_waiver_available: 'Yes' });
    const a = (await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[0] })).body;
    expect(a.fee_waiver).toMatchObject({ fee_amount: 90, status: 'Available' });
    expect((await ctx.api.get('/fee-waivers')).body.summary.available_not_requested).toBe(1);
    let r = await ctx.api.patch(`/fee-waivers/${a.id}`, { status: 'Requested' });
    expect(r.body.fee_waiver.requested).toBe(1);
    expect(r.body.status).toBe('Fee Waiver Requested');
    r = await ctx.api.patch(`/fee-waivers/${a.id}`, { status: 'Approved' });
    expect(r.body.fee_waiver.approval_date).toBeTruthy();
    r = await ctx.api.patch(`/fee-waivers/${a.id}`, { waiver_code: 'WAIVE-1' });
    expect(r.body.fee_waiver.status).toBe('Waiver Code Received');
    const s = (await ctx.api.get('/fee-waivers')).body.summary;
    expect(s.approved).toBe(1);
    const audit = (await ctx.api.get('/audit')).body.map((x: any) => x.details ?? '').join(' ');
    expect(audit).not.toContain('WAIVE-1');
  });
});

describe('shortlist, compare, dashboard, search, calendar', () => {
  it('works end to end', async () => {
    const dl = addDays(todayIso(), 10);
    const { programId, intakeIds } = await makeProgram(ctx.api, { intakes: [fall(2027, dl)] });
    const s = await ctx.api.post('/shortlist', { program_id: programId, intake_id: intakeIds[0], priority: 'Dream' });
    expect(s.status).toBe(201);
    expect((await ctx.api.post('/shortlist', { program_id: programId, intake_id: intakeIds[0] })).status).toBe(409);
    expect((await ctx.api.post('/shortlist', { program_id: programId })).status).toBe(201); // any-intake entry is separate
    expect((await ctx.api.get('/shortlist')).body[0].priority).toBe('Dream');
    expect((await ctx.api.get(`/compare?ids=${programId}`)).body[0].eligibility_detail).toBeTruthy();
    const dash = (await ctx.api.get('/dashboard')).body;
    expect(dash.kpis).toMatchObject({ totalUniversities: 1, tier1Universities: 1, coursesDiscovered: 1, shortlisted: 1, upcomingDeadlines: 1 });
    expect((await ctx.api.get('/dashboard?tier=2')).body.kpis.coursesDiscovered).toBe(0);
    expect((await ctx.api.get('/dashboard?season=Spring')).body.kpis.coursesDiscovered).toBe(0);
    const search = (await ctx.api.get('/search?q=Germany')).body;
    expect(search.universities).toHaveLength(1);
    expect((await ctx.api.get('/search?q=Fall 2027')).body.deadlines).toHaveLength(1);
    const cal = (await ctx.api.get('/calendar')).body;
    expect(cal.events.some((e: any) => e.date === dl)).toBe(true);
  });

  it('creates deadline reminders once per window and refreshes intake statuses from dates', async () => {
    const dl = addDays(todayIso(), 5);
    const { programId, intakeIds } = await makeProgram(ctx.api, { intakes: [fall(2027, dl), { season: 'Spring', year: 2026, status: 'Open', deadlines: [{ kind: 'Application deadline', date: addDays(todayIso(), -3) }] }] });
    await ctx.api.post('/shortlist', { program_id: programId, intake_id: intakeIds[0] });
    expect(runDeadlineReminders()).toBe(1);
    expect(runDeadlineReminders()).toBe(0);
    expect((await ctx.api.get('/notifications?group=deadline_changes')).body[0].title).toMatch(/in 5 days/);
    expect(refreshIntakeStatuses()).toBe(1);
    const p = (await ctx.api.get(`/programs/${programId}`)).body;
    expect(p.intakes.find((i: any) => i.season === 'Spring').status).toBe('Deadline Passed');
    expect(p.intakes.find((i: any) => i.season === 'Fall').status).toBe('Open');
  });
});

describe('import & export', () => {
  it('previews, maps, detects duplicates with diffs and only applies chosen changes', async () => {
    await makeProgram(ctx.api, { uni: 'Alpha University', name: 'MSc Data Science' });
    const csv = 'University,Course,Country,Tier,Intake,Year,Deadline,Tuition,Min CGPA\n'
      + 'Alpha University,MSc Data Science,Germany,1,Fall,2027,2027-01-15,15000,7\n'
      + 'Beta Institute,MS in Business Analytics,Ireland,2,Spring,2028,2027-10-01,20000,\n'
      + 'Beta Institute,MS in Business Analytics,Ireland,2,Spring,2028,2027-10-01,20000,\n';
    const prev = (await ctx.api.post('/import/preview', { entity: 'programs', filename: 'x.csv', content_base64: Buffer.from(csv).toString('base64') })).body;
    expect(prev.totalRows).toBe(3);
    const mapping = { ...prev.suggestedMapping, intake_season: 'Intake', intake_year: 'Year', application_deadline: 'Deadline', tuition_amount: 'Tuition', min_cgpa: 'Min CGPA', name: 'Course' };
    expect(prev.suggestedMapping.university).toBe('University');
    const an = (await ctx.api.post('/import/analyze', { entity: 'programs', rows: prev.rows, mapping })).body;
    expect(an.results.map((r: any) => r.action)).toEqual(['update', 'create', 'skip']);
    expect(an.results[0].diffs.map((d: any) => d.field)).toEqual(expect.arrayContaining(['tuition_amount', 'requirements.min_cgpa', 'intake']));
    // decline the update, accept the create
    const res = (await ctx.api.post('/import/commit', { entity: 'programs', rows: prev.rows, mapping, decisions: { 0: 'skip', 1: 'create', 2: 'skip' } })).body;
    expect(res).toMatchObject({ created: 1, skipped: 2, updated: 0 });
    const progs = (await ctx.api.get('/programs')).body;
    expect(progs.find((p: any) => p.name === 'MSc Data Science').tuition_amount).toBeNull();
    const beta = progs.find((p: any) => p.name === 'MS in Business Analytics');
    expect(beta.intakes[0]).toMatchObject({ season: 'Spring', year: 2028 });
    expect(beta.tier).toBe(2);
  });

  it('imports xlsx universities and exports CSV/Excel', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Unis');
    ws.addRow(['University', 'Country', 'Tier', 'QS Rank']);
    ws.addRow(['Gamma University', 'Netherlands', 'Tier 1', 120]);
    const b64 = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const prev = (await ctx.api.post('/import/preview', { entity: 'universities', filename: 'u.xlsx', content_base64: b64 })).body;
    expect(prev.suggestedMapping).toMatchObject({ name: 'University', country: 'Country', tier: 'Tier', global_rank: 'QS Rank' });
    await ctx.api.post('/import/commit', { entity: 'universities', rows: prev.rows, mapping: prev.suggestedMapping, decisions: { 0: 'create' } });
    const unis = (await ctx.api.get('/universities')).body;
    expect(unis[0]).toMatchObject({ name: 'Gamma University', tier: 1, best_rank: 120 });
    const csv = await ctx.api.get('/export/universities');
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('Gamma University');
    const x = await request(ctx.app).get('/api/export/courses?format=xlsx').buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(x.headers['content-type']).toMatch(/spreadsheetml/);
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const full = (await ctx.api.get('/export/full.json')).body;
    expect(full.universities).toHaveLength(1);
    expect(full.credentials).toBeUndefined();
  });
});

describe('credentials & settings', () => {
  it('never returns secrets', async () => {
    const c = await ctx.api.post('/credentials', { label: 'Portal', username: 'me', password: 's3cret!' });
    expect(c.body.password).toBeUndefined();
    const list = (await ctx.api.get('/credentials')).body;
    expect(JSON.stringify(list)).not.toContain('s3cret');
    expect(JSON.stringify(list)).not.toContain('secret_enc');
    await ctx.api.put('/settings/ai', { value: { api_key: 'sk-ant-test-123' } });
    const s = (await ctx.api.get('/settings')).body.settings.ai;
    expect(s.api_key_set).toBe(true);
    expect(JSON.stringify(s)).not.toContain('sk-ant-test-123');
  });
});
