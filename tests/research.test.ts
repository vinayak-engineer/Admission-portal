import { beforeEach, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { setup } from './helpers.js';
import { parseSheets, parseTier, parseUniversityList } from '../server/lib/universityList.js';
import { claimNext, drainQueue, enqueueResearch, processJob } from '../server/research/queue.js';
import { ingestCandidate, type RunCounters } from '../server/discovery/ingest.js';
import { researchUniversity } from '../server/discovery/providers/claude.js';
import { all, get, run } from '../server/db/index.js';

let ctx: ReturnType<typeof setup>;
beforeEach(() => { ctx = setup(); });

const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('university list parsing (no column mapping)', () => {
  it('reads a name column with a tier column', () => {
    const r = parseSheets([{ name: 'Sheet1', rows: [['University', 'Country', 'Tier'], ['University of Edinburgh', 'UK', 'Tier 1'], ['University of Twente', 'Netherlands', '2'], ['TU Delft', 'Netherlands', 'T1']] }]);
    expect(r.universities.map((u) => [u.name, u.tier, u.country])).toEqual([['University of Edinburgh', 1, 'UK'], ['University of Twente', 2, 'Netherlands'], ['TU Delft', 1, 'Netherlands']]);
    expect(r.warnings).toHaveLength(0);
  });

  it('reads "Tier 1" / "Tier 2" columns', () => {
    const r = parseSheets([{ name: 'List', rows: [['Tier 1', 'Tier 2'], ['ETH Zurich', 'University College Dublin'], ['NUS', ''], ['', 'Trinity College Dublin']] }]);
    expect(r.universities.map((u) => `${u.tier}:${u.name}`)).toEqual(['1:ETH Zurich', '2:University College Dublin', '1:NUS', '2:Trinity College Dublin']);
  });

  it('reads heading rows in a single column and a plain list without tiers', () => {
    const r = parseSheets([{ name: 'x.csv', rows: [['Tier 1'], ['Imperial College London'], ['Tier 2'], ['University of Leeds'], ['University of Glasgow']] }]);
    expect(r.universities.map((u) => u.tier)).toEqual([1, 2, 2]);
    const plain = parseSheets([{ name: 'x.csv', rows: [['McGill University'], ['University of Toronto']] }]);
    expect(plain.universities.map((u) => u.tier)).toEqual([null, null]);
    expect(plain.warnings.join(' ')).toMatch(/no tier/);
  });

  it('reads separate sheets named Tier 1 / Tier 2 from a real Excel file and de-duplicates', async () => {
    const wb = new ExcelJS.Workbook();
    const s1 = wb.addWorksheet('Tier 1 Universities');
    s1.addRow(['Name', 'Country']); s1.addRow(['The University of Edinburgh', 'UK']); s1.addRow(['KTH Royal Institute of Technology', 'Sweden']);
    const s2 = wb.addWorksheet('Tier 2');
    s2.addRow(['Name']); s2.addRow(['University of Edinburgh']); s2.addRow(['Aalto University']);
    const out = await parseUniversityList('list.xlsx', Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'));
    expect(out.universities.map((u) => `${u.tier}:${u.name}`)).toEqual(['1:The University of Edinburgh', '1:KTH Royal Institute of Technology', '2:Aalto University']);
    expect(out.warnings.join(' ')).toMatch(/more than once/);
  });

  it('parses tier values', () => {
    expect(['Tier 1', 'T1', '1', 'tier-I', 'Primary', 'Dream'].map(parseTier)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(['Tier 2', 'T2', '2', 'Tier II', 'Backup', 'secondary'].map(parseTier)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(parseTier('')).toBeNull();
  });

  it('exposes parsing through the API, marking universities you already have', async () => {
    await ctx.api.post('/universities', { name: 'University of Edinburgh', tier: 1 });
    const r = await ctx.api.post('/universities/parse-list', { filename: 'u.csv', content_base64: b64('University,Tier\nUniversity of Edinburgh,1\nAalto University,2\n') });
    expect(r.body.universities.map((u: any) => !!u.existing)).toEqual([true, false]);
  });
});

describe('adding universities starts research', () => {
  it('bulk-adds by name, skips duplicates, updates tiers and queues research', async () => {
    await ctx.api.post('/universities', { name: 'Aalto University', tier: 2 });
    const r = await ctx.api.post('/universities/bulk', { universities: [{ name: 'ETH Zurich', tier: 1 }, { name: 'eth zurich', tier: 1 }, { name: 'Aalto University', tier: 1 }, { name: 'University of Twente', tier: 2 }], updateTiers: true });
    expect(r.status).toBe(201);
    expect(r.body.created.map((u: any) => u.name)).toEqual(['ETH Zurich', 'University of Twente']);
    expect(r.body.existing.map((u: any) => u.name)).toEqual(['Aalto University']);
    expect(r.body.queued).toBe(3);
    expect(r.body.aiConfigured).toBe(false);
    expect(get(`SELECT tier FROM universities WHERE name = 'Aalto University'`).tier).toBe(1);
    const st = (await ctx.api.get('/research/status')).body;
    expect(st.counts.queued).toBe(3);
    const unis = (await ctx.api.get('/universities')).body;
    expect(unis.every((u: any) => u.research?.status === 'queued')).toBe(true);
    // re-adding does not queue twice
    expect((await ctx.api.post('/universities/bulk', { universities: [{ name: 'ETH Zurich', tier: 1 }] })).body.queued).toBe(0);
  });
});

describe('research queue', () => {
  const cand = (name: string, uniName = 'ETH') => ({
    university: { name: uniName, country: 'Switzerland', city: 'Zurich', website: 'https://ethz.ch' },
    program: { name },
    intakes: [{ season: 'Fall', year: new Date().getFullYear() + 1, status: 'Open', deadlines: [] }],
    requirements: { ielts_min: 7 },
    source_url: 'https://ethz.ch/en/studies/master/' + name.replace(/\W+/g, '-'),
    confidence: 'High',
  });

  it('attaches research results to the university you added (even if the AI names it differently) and fills its details', async () => {
    const { body } = await ctx.api.post('/universities/bulk', { universities: [{ name: 'ETH Zurich', tier: 1 }] });
    const uid = body.created[0].id;
    const job = claimNext();
    expect(job.status).toBe('running');
    await processJob(job, async (uni: any, c: RunCounters) => {
      ingestCandidate(cand('MSc Data Science', 'Swiss Federal Institute of Technology'), c, { universityId: uni.id });
      ingestCandidate(cand('MSc Computer Science', 'ETH'), c, { universityId: uni.id });
    });
    expect(all('SELECT name, university_id FROM programs').every((p) => p.university_id === uid)).toBe(true);
    expect(get('SELECT COUNT(*) AS n FROM universities').n).toBe(1);
    const u = get('SELECT * FROM universities WHERE id = ?', [uid]);
    expect(u).toMatchObject({ country: 'Switzerland', city: 'Zurich', website: 'https://ethz.ch/' });
    expect(u.last_researched_at).toBeTruthy();
    const j = get('SELECT * FROM research_jobs WHERE id = ?', [job.id]);
    expect(j).toMatchObject({ status: 'done', programs_found: 2, programs_added: 2 });
    // results are visible to the user immediately
    expect((await ctx.api.get(`/programs?university_id=${uid}`)).body).toHaveLength(2);
  });

  it('keeps jobs waiting without an API key, and retries temporary errors up to 3 times', async () => {
    await ctx.api.post('/universities/bulk', { universities: [{ name: 'ETH Zurich', tier: 1 }, { name: 'Aalto University', tier: 2 }] });
    expect(await drainQueue()).toEqual({ processed: 0, remaining: 2 }); // no key: nothing is attempted
    const j1 = claimNext();
    await processJob(j1); // real researchUniversity: no key
    expect(get('SELECT status, error, attempts FROM research_jobs WHERE id = ?', [j1.id])).toMatchObject({ status: 'queued', error: expect.stringMatching(/API key/), attempts: 0 });
    run(`UPDATE research_jobs SET status = 'done' WHERE id = ?`, [j1.id]);
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const flaky = async () => { throw new Anthropic.APIConnectionError({ message: 'down' } as any); };
    for (let i = 0; i < 3; i++) { const j = claimNext(); if (j) await processJob(j, flaky); }
    const j2 = get(`SELECT * FROM research_jobs WHERE id != ?`, [j1.id]);
    expect(j2).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('drains the queue, never claims a job twice, and recovers interrupted jobs', async () => {
    await ctx.api.post('/universities/bulk', { universities: [{ name: 'A University', tier: 1 }, { name: 'B University', tier: 2 }] });
    const a = claimNext();
    const b = claimNext();
    expect(a.id).not.toBe(b.id);
    expect(claimNext()).toBeNull();
    run(`UPDATE research_jobs SET started_at = ? WHERE id = ?`, [new Date(Date.now() - 20 * 60_000).toISOString(), a.id]);
    run(`UPDATE research_jobs SET status = 'done' WHERE id = ?`, [b.id]);
    const seen: string[] = [];
    const out = await drainQueue({ researchFn: async (uni: any) => { seen.push(uni.name); } });
    expect(seen).toEqual(['A University']);
    expect(out).toEqual({ processed: 1, remaining: 0 });
    expect(enqueueResearch([a.university_id])).toBe(1);
  });

  it('researchUniversity requires a key', async () => {
    await expect(researchUniversity({ id: 1, name: 'X' }, { runId: 0, programs_found: 0, programs_added: 0, programs_updated: 0, universities_added: 0, notifications_created: 0, log: [] })).rejects.toThrow(/API key/);
  });
});
