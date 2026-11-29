import { beforeEach, describe, expect, it } from 'vitest';
import { setup, makeProgram } from './helpers.js';
import { ingestCandidate, type RunCounters } from '../server/discovery/ingest.js';
import { runDiscovery } from '../server/discovery/engine.js';
import { insert, nowIso, all, get } from '../server/db/index.js';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod/v4';
import { CandidateSchema } from '../server/discovery/ingest.js';

let ctx: ReturnType<typeof setup>;
let c: RunCounters;
beforeEach(() => {
  ctx = setup();
  const runId = insert('discovery_runs', { trigger: 'manual', started_at: nowIso(), status: 'completed' });
  c = { runId, programs_found: 0, programs_added: 0, programs_updated: 0, universities_added: 0, notifications_created: 0, log: [] };
});

const candidate = (over: any = {}) => ({
  university: { name: 'Example University', country: 'Ireland', website: 'https://www.example.ie' },
  program: { name: 'MSc Business Analytics', tuition_amount: 20000, tuition_currency: 'EUR', fee_waiver_available: 'Unknown', ...(over.program ?? {}) },
  intakes: over.intakes ?? [{ season: 'Fall', year: 2027, status: 'Open', deadlines: [{ kind: 'Application deadline', date: '2027-03-01' }] }],
  requirements: over.requirements ?? { min_percentage: 60, ielts_min: 6.5 },
  scholarships: over.scholarships ?? [],
  source_url: over.source_url ?? 'https://www.example.ie/msc-business-analytics',
  confidence: 'High',
});

describe('discovery ingestion', () => {
  it('adds a new university + program with official verification and notifications', () => {
    const r = ingestCandidate(candidate(), c);
    expect(r.action).toBe('added');
    const p = get('SELECT * FROM programs WHERE id = ?', [r.programId]);
    expect(p).toMatchObject({ origin: 'discovery', verification_status: 'Officially Verified', degree_type: 'MSc', category: 'Business Analytics' });
    expect(get('SELECT tier FROM universities').tier).toBe(2);
    const types = all('SELECT type FROM notifications').map((n) => n.type);
    expect(types).toEqual(expect.arrayContaining(['New university', 'New course']));
    expect(c).toMatchObject({ programs_added: 1, universities_added: 1 });
    expect(all('SELECT * FROM sources')).toHaveLength(1);
  });

  it('de-duplicates by normalized names (no duplicate records on re-discovery)', () => {
    ingestCandidate(candidate(), c);
    const r = ingestCandidate(candidate({ program: { name: 'Master of Science in Business Analytics' } }), c);
    expect(r.action).toBe('duplicate');
    ingestCandidate({ ...candidate(), university: { name: 'The Example University' } }, c);
    expect(get('SELECT COUNT(*) AS n FROM programs').n).toBe(1);
    expect(get('SELECT COUNT(*) AS n FROM universities').n).toBe(1);
  });

  it('never silently overwrites: changed deadlines/tuition become pending changes; accepting applies with history', async () => {
    ingestCandidate(candidate(), c);
    const r = ingestCandidate(candidate({ program: { tuition_amount: 22000 }, intakes: [{ season: 'Fall', year: 2027, status: 'Open', deadlines: [{ kind: 'Application deadline', date: '2027-02-15' }] }] }), c);
    expect(r.action).toBe('updated');
    expect(get('SELECT tuition_amount FROM programs').tuition_amount).toBe(20000);
    expect(get('SELECT date FROM intake_deadlines').date).toBe('2027-03-01');
    const pending = (await ctx.api.get('/pending-changes')).body;
    expect(pending.map((p: any) => p.field).sort()).toEqual(['date', 'tuition_amount']);
    const dl = pending.find((p: any) => p.field === 'date');
    await ctx.api.post(`/pending-changes/${dl.id}/accept`);
    expect(get('SELECT date FROM intake_deadlines').date).toBe('2027-02-15');
    const hist = all(`SELECT * FROM research_history WHERE entity_type = 'deadline' AND field = 'date' AND changed_by = 'discovery'`);
    expect(hist.some((h) => h.old_value === '2027-03-01' && h.new_value === '2027-02-15')).toBe(true);
    const tu = pending.find((p: any) => p.field === 'tuition_amount');
    await ctx.api.post(`/pending-changes/${tu.id}/reject`);
    expect(get('SELECT tuition_amount FROM programs').tuition_amount).toBe(20000);
    expect((await ctx.api.get('/notifications?group=deadline_changes')).body.length).toBeGreaterThan(0);
  });

  it('marks conflicting sources instead of picking a value', () => {
    ingestCandidate(candidate(), c);
    ingestCandidate(candidate({ source_url: 'https://www.some-directory.com/example', program: { tuition_amount: 18000 } }), c);
    const pc = get('SELECT * FROM pending_changes');
    expect(pc.status).toBe('Conflict');
    expect(get('SELECT verification_status FROM programs').verification_status).toBe('Conflicting Sources');
    expect(all('SELECT type FROM notifications').map((n) => n.type)).toContain('Conflicting sources');
  });

  it('adds newly announced intakes independently and notifies', () => {
    ingestCandidate(candidate(), c);
    ingestCandidate(candidate({ intakes: [{ season: 'Spring', year: 2028, status: 'Expected', deadlines: [] }] }), c);
    const intakes = all('SELECT season, year, status FROM intakes ORDER BY id');
    expect(intakes).toEqual([{ season: 'Fall', year: 2027, status: 'Open' }, { season: 'Spring', year: 2028, status: 'Expected' }]);
    expect(all(`SELECT title FROM notifications WHERE type = 'Intake announced'`)[0].title).toMatch(/Spring 2028/);
  });

  it('validates candidates and respects degree-family scope', () => {
    expect(ingestCandidate({ ...candidate(), source_url: undefined }, c).action).toBe('failed');
    expect(ingestCandidate(candidate({ program: { name: 'PhD in Computer Science' } }), c).action).toBe('ignored');
    const r = ingestCandidate(candidate({ program: { name: 'Integrated MS-PhD in Machine Learning' } }), c);
    expect(get('SELECT degree_type FROM programs WHERE id = ?', [r.programId]).degree_type).toBe('Integrated Masters + PhD');
    expect(ingestCandidate(candidate({ program: { name: 'MSc Robotics' }, intakes: [{ season: 'Fall', year: 1999, deadlines: [{ kind: 'Application deadline', date: '1999-01-01' }] }] }), c).action).toBe('added');
    expect(get(`SELECT COUNT(*) AS n FROM intake_deadlines WHERE date = '1999-01-01'`).n).toBe(0);
  });

  it('builds a structured-output schema the SDK accepts', () => {
    expect(() => zodOutputFormat(z.object({ candidates: z.array(CandidateSchema) }))).not.toThrow();
  });
});

describe('official page monitor (keyless discovery)', () => {
  it('baselines, detects changes and flags unrecorded intake mentions', async () => {
    const { programId } = await makeProgram(ctx.api, { intakes: [{ season: 'Fall', year: 2027, status: 'Open' }] });
    await ctx.api.patch(`/programs/${programId}`, { program_url: 'https://www.test-uni.de/msc-ds' });
    let html = '<p>Applications for Fall 2027 close on 15 January 2027.</p>';
    const fetcher = async () => ({ ok: true, status: 200, text: html.replace(/<[^>]+>/g, '') });
    let run = await runDiscovery({ trigger: 'manual', providers: ['page_monitor'], fetcher });
    expect(run).toMatchObject({ status: 'completed', sources_checked: 1 });
    expect(all(`SELECT * FROM notifications WHERE type = 'Page changed'`)).toHaveLength(0);
    html = '<p>Applications for Fall 2027 close on 15 January 2027.</p>\n<p>New: Spring 2028 intake – application deadline 1 October 2027.</p>';
    run = await runDiscovery({ trigger: 'manual', providers: ['page_monitor'], fetcher });
    const n = all('SELECT type, title, description, verification_status FROM notifications');
    expect(n.find((x) => x.type === 'Page changed')!.description).toMatch(/1 October 2027/);
    expect(n.find((x) => x.type === 'Intake announced')).toMatchObject({ verification_status: 'Unverified' });
    expect(all('SELECT * FROM intakes')).toHaveLength(1); // mention only – nothing auto-created
    const status = (await ctx.api.get('/discovery/status')).body;
    expect(status.mode).toMatch(/Limited/);
    expect(status.totals.runs).toBe(3); // 2 monitor runs + the fixture run created in beforeEach
  });

  it('records failures for retry', async () => {
    const { programId } = await makeProgram(ctx.api);
    await ctx.api.patch(`/programs/${programId}`, { program_url: 'https://www.test-uni.de/gone' });
    const run = await runDiscovery({ trigger: 'manual', providers: ['page_monitor'], fetcher: async () => ({ ok: false, status: 404, text: '' }) });
    expect(run.status).toBe('completed_with_errors');
    expect(run.errors_json[0]).toMatchObject({ provider: 'page_monitor' });
    expect(all(`SELECT * FROM notifications WHERE type = 'Program unavailable'`)).toHaveLength(1);
    const retry = await runDiscovery({ trigger: 'retry', retryOf: run.id, fetcher: async () => ({ ok: true, status: 200, text: 'Back online' }) });
    expect(retry).toMatchObject({ status: 'completed', sources_checked: 1 });
  });

  it('runs in limited mode without an API key', async () => {
    const run = await runDiscovery({ trigger: 'manual', providers: ['claude'] });
    expect(run.status).toBe('completed');
    expect(run.log_json.join(' ')).toMatch(/No Anthropic API key/);
  });
});
