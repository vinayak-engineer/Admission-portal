import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';
import { pickOfficialDomain, researchUniversityFree, QuotaError } from '../server/discovery/providers/freeResearch.js';
import { activeProvider, getPause, keyStatus } from '../server/research/providers.js';
import { claimNext, drainQueue, processJob } from '../server/research/queue.js';
import { all, get, insert, nowIso } from '../server/db/index.js';
import type { RunCounters } from '../server/discovery/ingest.js';

let ctx: ReturnType<typeof setup>;
beforeEach(() => { ctx = setup(); process.env.TAVILY_API_KEY = 'tvly-test'; process.env.GEMINI_API_KEY = 'gem-test'; });
afterEach(() => { delete process.env.TAVILY_API_KEY; delete process.env.GEMINI_API_KEY; delete process.env.ANTHROPIC_API_KEY; });

const counters = (): RunCounters => ({ runId: insert('discovery_runs', { trigger: 'manual', status: 'completed', started_at: nowIso() }), programs_found: 0, programs_added: 0, programs_updated: 0, universities_added: 0, notifications_created: 0, log: [] });
const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Fake Tavily: first search finds the official site among aggregators; domain searches return program pages. */
function fakeTavily(calls: any[] = []) {
  return (async (url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (url.endsWith('/search') && !body.include_domains) {
      return json({ results: [
        { url: 'https://en.wikipedia.org/wiki/University_of_Edinburgh', title: 'University of Edinburgh - Wikipedia', content: '', score: 0.9 },
        { url: 'https://www.topuniversities.com/universities/university-edinburgh', title: 'Edinburgh | QS', content: '', score: 0.8 },
        { url: 'https://www.ed.ac.uk/', title: 'The University of Edinburgh', content: 'Official site', score: 0.85 },
        { url: 'https://www.ed.ac.uk/studying/postgraduate', title: 'Postgraduate study', content: 'Masters', score: 0.7 },
      ] });
    }
    if (url.endsWith('/search')) {
      expect(body.include_domains).toEqual(['ed.ac.uk']);
      return json({ results: [
        { url: 'https://www.ed.ac.uk/studying/postgraduate/degrees/msc-data-science', title: 'MSc Data Science', content: 'MSc Data Science, 1 year', score: 0.95 },
        { url: 'https://www.ed.ac.uk/studying/postgraduate/fees', title: 'Tuition fees', content: 'Fees', score: 0.6 },
      ] });
    }
    return json({ results: body.urls.map((u: string) => ({ url: u, raw_content: `Page text of ${u}. MSc Data Science. Application deadline 2027-03-31. IELTS 6.5.` })), failed_results: [] });
  }) as unknown as typeof fetch;
}

describe('free research engine (Tavily + Gemini)', () => {
  it('picks the official domain over aggregators', () => {
    expect(pickOfficialDomain([
      { url: 'https://en.wikipedia.org/wiki/X', title: '', content: '', score: 1 },
      { url: 'https://www.mastersportal.com/x', title: '', content: '', score: 1 },
      { url: 'https://www.ethz.ch/en.html', title: 'ETH Zurich', content: '', score: 1 },
    ], 'ETH Zurich')).toBe('ethz.ch');
    expect(pickOfficialDomain([], 'X', 'https://www.tum.de/en')).toBe('tum.de');
  });

  it('selects the engine from available keys', () => {
    expect(keyStatus()).toEqual({ anthropic: false, gemini: true, tavily: true });
    expect(activeProvider()).toBe('free');
    delete process.env.TAVILY_API_KEY;
    expect(activeProvider()).toBeNull();
    process.env.ANTHROPIC_API_KEY = 'sk-ant-x';
    expect(activeProvider()).toBe('anthropic');
  });

  it('researches a university end to end and only trusts fetched official pages', async () => {
    const { body } = await ctx.api.post('/universities/bulk', { universities: [{ name: 'University of Edinburgh', tier: 1 }] });
    const uni = get('SELECT * FROM universities WHERE id = ?', [body.created[0].id]);
    const calls: any[] = [];
    let prompt = '';
    const c = counters();
    const out = await researchUniversityFree(uni, c, {
      fetchImpl: fakeTavily(calls),
      extract: async (p) => {
        prompt = p;
        return [
          { university: { name: 'Edinburgh University' }, program: { name: 'MSc Data Science', tuition_amount: 38000, tuition_currency: 'GBP' },
            intakes: [{ season: 'Fall', year: new Date().getFullYear() + 1, status: 'Open', deadlines: [{ kind: 'Application deadline', date: `${new Date().getFullYear() + 1}-03-31` }] }],
            requirements: { ielts_min: 6.5 }, source_url: 'https://www.ed.ac.uk/studying/postgraduate/degrees/msc-data-science', confidence: 'High' },
          { university: { name: 'Edinburgh' }, program: { name: 'MSc Artificial Intelligence' }, source_url: 'https://made-up.example.com/ai', confidence: 'High' },
        ];
      },
    });
    expect(out.domain).toBe('ed.ac.uk');
    expect(calls.filter((x) => x.url.endsWith('/search'))).toHaveLength(4); // 1 site lookup + 3 domain searches
    expect(calls.find((x) => x.url.endsWith('/extract')).body.urls.every((u: string) => u.includes('ed.ac.uk'))).toBe(true);
    expect(prompt).toContain('=== PAGE 1: https://www.ed.ac.uk/');
    expect(prompt).not.toContain('wikipedia');
    const progs = all('SELECT name, university_id, verification_status, source_url FROM programs ORDER BY name');
    expect(progs.map((p) => p.university_id)).toEqual([uni.id, uni.id]);
    const ds = progs.find((p) => p.name === 'MSc Data Science')!;
    const ai = progs.find((p) => p.name === 'MSc Artificial Intelligence')!;
    expect(ds.verification_status).toBe('Officially Verified');
    expect(ai.source_url).toContain('ed.ac.uk'); // invented link replaced with a fetched page
    expect(ai.verification_status).not.toBe('Officially Verified');
    expect(get('SELECT website, domain FROM universities WHERE id = ?', [uni.id])).toMatchObject({ domain: 'ed.ac.uk' });
    expect(get(`SELECT date FROM intake_deadlines`).date).toMatch(/-03-31$/);
  });

  it('pauses the whole queue when the free Tavily credits run out, without failing the university', async () => {
    await ctx.api.post('/universities/bulk', { universities: [{ name: 'University of Edinburgh', tier: 1 }, { name: 'ETH Zurich', tier: 1 }] });
    const job = claimNext();
    const outOfCredits = (async () => json({ detail: { error: 'Plan limit exceeded' } }, 432)) as unknown as typeof fetch;
    await processJob(job, (uni, c) => researchUniversityFree(uni, c, { fetchImpl: outOfCredits, extract: async () => [] }));
    expect(get('SELECT status, attempts, error FROM research_jobs WHERE id = ?', [job.id])).toMatchObject({ status: 'queued', attempts: 0, error: expect.stringMatching(/Tavily free credits/) });
    const pause = getPause()!;
    expect(new Date(pause.until).getUTCDate()).toBe(1); // resumes on the 1st of next month
    expect(await drainQueue()).toMatchObject({ processed: 0, remaining: 2 }); // paused: nothing attempted
    const st = (await ctx.api.get('/research/status')).body;
    expect(st.pause.reason).toMatch(/Tavily/);
    expect(st.provider).toBe('free');
    await ctx.api.post('/research/resume');
    expect(getPause()).toBeNull();
  });

  it('treats a rejected key as a clear failure and a Gemini daily limit as a pause', async () => {
    await ctx.api.post('/universities/bulk', { universities: [{ name: 'University of Edinburgh', tier: 1 }] });
    const j = claimNext();
    await processJob(j, (uni, c) => researchUniversityFree(uni, c, { fetchImpl: (async () => json({}, 401)) as unknown as typeof fetch }));
    expect(get('SELECT status, error FROM research_jobs WHERE id = ?', [j.id])).toMatchObject({ status: 'failed', error: expect.stringMatching(/Tavily API key was rejected/) });
    await ctx.api.post(`/universities/${j.university_id}/research`);
    const j2 = claimNext();
    await processJob(j2, async () => { throw new QuotaError('Gemini free daily limit reached – research continues automatically tomorrow.', new Date(Date.now() + 3600_000), 'Gemini'); });
    expect(get('SELECT status FROM research_jobs WHERE id = ?', [j2.id]).status).toBe('queued');
    expect(getPause()!.reason).toMatch(/Gemini/);
  });

  it('stores the free keys encrypted and never returns them', async () => {
    delete process.env.TAVILY_API_KEY; delete process.env.GEMINI_API_KEY;
    await ctx.api.put('/settings/ai', { value: { tavily_key: 'tvly-secret-1', gemini_key: 'AIza-secret-2' } });
    const s = (await ctx.api.get('/settings')).body.settings.ai;
    expect(s).toMatchObject({ tavily_key_set: true, gemini_key_set: true });
    expect(JSON.stringify(s)).not.toMatch(/secret-1|secret-2|_enc/);
    expect(activeProvider()).toBe('free');
    expect((await ctx.api.get('/meta')).body).toMatchObject({ aiConfigured: true, researchProvider: 'free' });
    const raw = get(`SELECT value_json FROM user_settings WHERE key = 'ai'`).value_json;
    expect(JSON.stringify(raw)).not.toMatch(/secret-1|secret-2/);
  });
});
