// Free research engine: Tavily (web search + page text) + Google Gemini free tier (reading/extraction).
//
// Per university (≈7 Tavily credits; free plan = 1,000 credits/month):
//   1. Tavily search → identify the university's official website (domain)
//   2. Three Tavily searches restricted to that domain: programs, admissions/deadlines, fees/scholarships
//   3. Tavily extract → full text of the most relevant official pages
//   4. Gemini reads ONLY those pages and returns structured candidates; every source_url must be one
//      of the fetched pages (anything else is replaced and marked low-confidence)
//
// PRIVACY: only the university name, search criteria and public web-page text are sent. Note: on Google's
// free tier, content may be used to improve Google's products.
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod/v4';
import { decryptSecret } from '../../lib/crypto.js';
import { getSetting } from '../../lib/settings.js';
import { domainFromUrl, rootDomain } from '../../lib/normalize.js';
import { ingestCandidate, CandidateSchema, type RunCounters } from '../ingest.js';
import { EXTRACT_SYSTEM, scopeText } from './claude.js';

const TAVILY = 'https://api.tavily.com';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

/** Thrown when a free quota is used up; the queue pauses until `resumeAt`. */
export class QuotaError extends Error {
  constructor(message: string, public resumeAt: Date, public service: 'Tavily' | 'Gemini') { super(message); }
}

function secret(envName: string, settingKey: string): string | null {
  if (process.env[envName]) return process.env[envName]!;
  const enc = getSetting<any>('ai')?.[settingKey];
  if (!enc) return null;
  try { return decryptSecret(enc); } catch { return null; }
}
export const getTavilyKey = () => secret('TAVILY_API_KEY', 'tavily_key_enc');
export const getGeminiKey = () => secret('GEMINI_API_KEY', 'gemini_key_enc') ?? (process.env.GOOGLE_API_KEY || null);

// ---------------------------------------------------------------- Tavily
type TavilyResult = { url: string; title: string; content: string; score: number };

function nextMonthStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 5));
}

async function tavily<T>(path: '/search' | '/extract', body: Record<string, unknown>, fetchImpl: typeof fetch): Promise<T> {
  const key = getTavilyKey();
  if (!key) throw new Error('No Tavily API key');
  const r = await fetchImpl(`${TAVILY}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (r.ok) return (await r.json()) as T;
  const detail = await r.text().catch(() => '');
  if (r.status === 401) throw Object.assign(new Error('The Tavily API key was rejected – check it in Settings.'), { fatal: true });
  if (r.status === 432 || r.status === 433) throw new QuotaError('Tavily free credits for this month are used up – research continues automatically next month (or upgrade your Tavily plan).', nextMonthStart(), 'Tavily');
  if (r.status === 429) {
    const after = Number(r.headers.get('retry-after')) || 60;
    throw new QuotaError('Tavily rate limit reached – continuing in a minute.', new Date(Date.now() + after * 1000), 'Tavily');
  }
  throw Object.assign(new Error(`Tavily error ${r.status}: ${detail.slice(0, 200)}`), { retryable: r.status >= 500 });
}

const NOT_OFFICIAL = /wikipedia|topuniversities|timeshighereducation|usnews|mastersportal|studyportals|shiksha|leverageedu|yocket|collegedunia|linkedin|facebook|youtube|reddit|quora|instagram|twitter|x\.com|glassdoor|niche\.com|findamasters|educations\.com|idp\.com|universityliving|gotouniversity/i;

/** Pick the university's official domain from search results (most frequent non-aggregator domain among top hits). */
export function pickOfficialDomain(results: TavilyResult[], uniName: string, knownWebsite?: string | null): string | null {
  if (knownWebsite) return rootDomain(domainFromUrl(knownWebsite));
  const votes = new Map<string, number>();
  const words = uniName.toLowerCase().split(/\W+/).filter((w) => w.length > 3 && !['university', 'institute', 'college', 'school', 'technology'].includes(w));
  results.forEach((r, i) => {
    const host = domainFromUrl(r.url);
    if (!host || NOT_OFFICIAL.test(host)) return;
    const root = rootDomain(host)!;
    let score = Math.max(1, 6 - i); // earlier results weigh more
    if (/\.(edu|ac\.[a-z]{2}|edu\.[a-z]{2})$/.test(root) || /\buni|univ/.test(root)) score += 3;
    if (words.some((w) => root.includes(w.slice(0, 5)))) score += 3;
    votes.set(root, (votes.get(root) ?? 0) + score);
  });
  return [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// ---------------------------------------------------------------- Gemini
export function geminiJsonSchema() {
  // JSON Schema for structured output, without keywords Gemini may not accept.
  const strip = (o: any): any => {
    if (Array.isArray(o)) return o.map(strip);
    if (!o || typeof o !== 'object') return o;
    const out: any = {};
    for (const [k, v] of Object.entries(o)) {
      if (['$schema', 'additionalProperties', 'pattern', 'format', 'default', '$id', 'id', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'].includes(k)) continue;
      out[k] = strip(v);
    }
    return out;
  };
  return strip(z.toJSONSchema(z.object({ candidates: z.array(CandidateSchema) }), { io: 'input', unrepresentable: 'any' }));
}

function quotaFromGemini(e: any): QuotaError | null {
  const status = e?.status ?? e?.code;
  const msg = String(e?.message ?? '');
  if (status !== 429 && !/RESOURCE_EXHAUSTED|quota/i.test(msg)) return null;
  if (/per ?day|PerDay|daily/i.test(msg)) {
    // Daily quotas reset at midnight Pacific time (≈ 08:00 UTC).
    const d = new Date();
    const resume = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (d.getUTCHours() >= 8 ? 1 : 0), 8, 10));
    return new QuotaError('Gemini free daily limit reached – research continues automatically tomorrow.', resume, 'Gemini');
  }
  return new QuotaError('Gemini free per-minute limit reached – continuing in a minute.', new Date(Date.now() + 70_000), 'Gemini');
}

async function geminiExtract(prompt: string): Promise<any[]> {
  const key = getGeminiKey();
  if (!key) throw new Error('No Gemini API key');
  const model = getSetting<any>('ai')?.gemini_model || DEFAULT_GEMINI_MODEL;
  const ai = new GoogleGenAI({ apiKey: key });
  const call = async (structured: boolean) => {
    const resp = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        systemInstruction: EXTRACT_SYSTEM + '\nReply with JSON only: {"candidates": [...]}.',
        responseMimeType: 'application/json',
        ...(structured ? { responseJsonSchema: geminiJsonSchema() } : {}),
        temperature: 0,
        maxOutputTokens: 32000,
      },
    });
    const text = resp.text ?? '';
    const json = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim());
    return Array.isArray(json?.candidates) ? json.candidates : [];
  };
  try {
    return await call(true);
  } catch (e: any) {
    const q = quotaFromGemini(e);
    if (q) throw q;
    if ((e?.status ?? 0) === 400 || e instanceof SyntaxError) return await call(false); // schema not accepted → plain JSON mode
    if ((e?.status ?? 0) === 401 || (e?.status ?? 0) === 403) throw Object.assign(new Error('The Gemini API key was rejected – check it in Settings.'), { fatal: true });
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { retryable: (e?.status ?? 500) >= 500 });
  }
}

// ---------------------------------------------------------------- pipeline
export interface FreeResearchDeps { fetchImpl?: typeof fetch; extract?: (prompt: string) => Promise<any[]> }

export async function researchUniversityFree(uni: { id: number; name: string; website?: string | null; country?: string | null }, c: RunCounters, deps: FreeResearchDeps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const extract = deps.extract ?? geminiExtract;
  const scope = getSetting<any>('discovery');
  const areas: string[] = (scope.program_categories ?? []).slice(0, 8);
  const loc = uni.country ? ` ${uni.country}` : '';

  // 1. Official website
  c.log.push(`[research] ${uni.name}: finding the official website`);
  const first = await tavily<{ results: TavilyResult[] }>('/search', { query: `${uni.name}${loc} official website graduate admissions`, search_depth: 'basic', max_results: 8 }, fetchImpl);
  const domain = pickOfficialDomain(first.results ?? [], uni.name, uni.website);
  if (!domain) throw new Error(`Could not identify the official website of "${uni.name}". Check the name (or add its website) and research again.`);
  c.log.push(`[research] official site: ${domain}`);

  // 2. Domain-restricted searches
  const queries = [
    `${uni.name} master's degree programs ${areas.join(' ')}`.slice(0, 380),
    `${uni.name} graduate admissions international students application deadline entry requirements IELTS TOEFL GPA`,
    `${uni.name} master's tuition fees application fee waiver scholarships international`,
  ];
  const all: TavilyResult[] = [...(first.results ?? []).filter((r) => rootDomain(domainFromUrl(r.url)) === domain)];
  for (const q of queries) {
    const r = await tavily<{ results: TavilyResult[] }>('/search', { query: q, search_depth: 'basic', max_results: 10, include_domains: [domain] }, fetchImpl);
    all.push(...(r.results ?? []));
  }
  const byUrl = new Map<string, TavilyResult>();
  for (const r of all) {
    const u = r.url.split('#')[0];
    if (!byUrl.has(u) || (byUrl.get(u)!.score ?? 0) < (r.score ?? 0)) byUrl.set(u, { ...r, url: u });
  }
  if (!byUrl.size) throw new Error(`No pages found on ${domain} about graduate programs.`);
  const ranked = [...byUrl.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  // 3. Full text of the best pages (prefer program / admissions / fees pages)
  const relevant = (r: TavilyResult) => /master|msc|m\.s|graduate|postgrad|admission|apply|deadline|tuition|fee|scholarship|program|programme|course/i.test(`${r.url} ${r.title}`);
  const toExtract = [...ranked.filter(relevant), ...ranked.filter((r) => !relevant(r))].slice(0, 12).map((r) => r.url);
  c.log.push(`[research] reading ${toExtract.length} official page(s)`);
  const ex = await tavily<{ results: { url: string; raw_content: string }[]; failed_results: { url: string }[] }>('/extract', { urls: toExtract, extract_depth: 'basic', format: 'text' }, fetchImpl);
  const pages = new Map<string, string>();
  for (const r of ex.results ?? []) if (r.raw_content) pages.set(r.url.split('#')[0], r.raw_content.replace(/\s+\n/g, '\n').slice(0, 14_000));
  for (const r of ranked) if (!pages.has(r.url) && r.content) pages.set(r.url, r.content); // fall back to search snippets
  const sources = [...pages.entries()].slice(0, 20);

  // 4. Gemini reads only these pages
  const prompt = [
    `University: ${uni.name}${uni.country ? ` (${uni.country})` : ''}. Official website domain: ${domain}.`,
    scopeText(),
    'Below are pages from the official website. Extract every relevant program that these pages describe. Use ONLY facts stated in the pages.',
    'Each candidate\'s "source_url" MUST be exactly one of the page URLs listed below (the page the facts came from). Set university.website to the official homepage URL if known, otherwise https://' + domain + '.',
    'If the pages describe no relevant programs, return {"candidates": []}.',
    '',
    ...sources.map(([url, text], i) => `=== PAGE ${i + 1}: ${url}\n${text}`),
  ].join('\n');
  c.log.push(`[research] extracting programs from ${sources.length} page(s)`);
  const candidates = await extract(prompt);

  // 5. Guard sources: must be a fetched page on the official domain
  const fetched = new Set(sources.map(([u]) => u));
  const fallbackUrl = sources.find(([u]) => /master|graduate|program|course/i.test(u))?.[0] ?? sources[0][0];
  let fixed = 0;
  for (const cand of candidates) {
    if (!cand || typeof cand !== 'object') continue;
    cand.university = { ...(cand.university ?? {}), name: uni.name };
    if (!cand.university.website || rootDomain(domainFromUrl(cand.university.website)) !== domain) cand.university.website = `https://${domain}`;
    const src = String(cand.source_url ?? '').split('#')[0];
    if (!fetched.has(src)) {
      cand.source_url = fallbackUrl;
      cand.confidence = 'Low';
      cand.evidence = `${cand.evidence ?? ''} (source link adjusted – verify on the official site)`.trim();
      fixed++;
    }
  }
  if (fixed) c.log.push(`[research] ${fixed} candidate source link(s) were not among the fetched pages – marked low confidence`);
  c.log.push(`[research] ${candidates.length} program(s) found`);
  const cfg = getSetting<any>('discovery');
  for (const cand of candidates) ingestCandidate(cand, c, { years: cfg.years, universityId: uni.id, autoAdd: true });
  return { candidates: candidates.length, pages: sources.length, domain };
}
