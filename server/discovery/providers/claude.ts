// AI-powered web discovery using the Claude API (server-side web search + web fetch).
//
// PRIVACY: only search criteria (countries, program categories, degree types, intake years and
// university names) are sent to Anthropic. No applicant profile data is ever included.
//
// Two steps per research task:
//   1. research  – Claude searches the web (official university sources first) and writes notes with URLs.
//   2. extract   – Claude converts the notes into strictly-typed candidates (structured outputs).
// The ingestion pipeline then validates, de-duplicates and records everything.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod/v4';
import { all, get, run } from '../../db/index.js';
import { decryptSecret } from '../../lib/crypto.js';
import { getSetting } from '../../lib/settings.js';
import { CandidateSchema, ingestCandidate, type RunCounters } from '../ingest.js';

export interface ResearchTask {
  kind: 'university' | 'country';
  label: string;
  university?: { name: string; website?: string | null; country?: string | null };
  country?: string;
}

export function getAnthropicKey(): string | null {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  const enc = getSetting<any>('ai')?.api_key_enc;
  if (!enc) return null;
  try { return decryptSecret(enc); } catch { return null; }
}

/** Build the list of research tasks from discovery settings (bounded by max_queries_per_run). */
export function planTasks(): ResearchTask[] {
  const cfg = getSetting<any>('discovery');
  const profile = get('SELECT preferred_countries_json FROM applicant_profile WHERE id = 1');
  const tiers: number[] = cfg.tiers?.length ? cfg.tiers : [1, 2];
  const max = Math.max(1, Math.min(Number(cfg.max_queries_per_run ?? 6), 40));
  const tasks: ResearchTask[] = [];
  // 1. Configured specific universities, then existing universities least-recently researched.
  for (const name of cfg.universities ?? []) tasks.push({ kind: 'university', label: `Research ${name}`, university: { name } });
  const unis = all(`SELECT name, website, country FROM universities WHERE archived = 0 AND tier IN (${tiers.map(Number).join(',')}) ORDER BY COALESCE(last_researched_at, ''), tier, name`);
  for (const u of unis) if (!tasks.some((t) => t.university?.name === u.name)) tasks.push({ kind: 'university', label: `Research ${u.name}`, university: u });
  // 2. New-university discovery by country.
  const countries: string[] = cfg.countries?.length ? cfg.countries : profile?.preferred_countries_json ?? [];
  const countryTasks: ResearchTask[] = cfg.discover_new_universities ? countries.map((c) => ({ kind: 'country' as const, label: `Discover programs in ${c}`, country: c })) : [];
  // Interleave so both kinds get a share of the budget.
  const out: ResearchTask[] = [];
  const uniTasks = tasks;
  while (out.length < max && (uniTasks.length || countryTasks.length)) {
    if (uniTasks.length) out.push(uniTasks.shift()!);
    if (out.length < max && countryTasks.length) out.push(countryTasks.shift()!);
  }
  return out;
}

export function scopeText() {
  const cfg = getSetting<any>('discovery');
  const parts = [
    `Program areas: ${(cfg.program_categories ?? []).join(', ') || 'computer science, AI, data science, analytics, information systems, technology/product management'}.`,
    `Degree types: ${(cfg.degree_types ?? ['Masters', 'Integrated Masters + PhD']).join(', ')} (do NOT list standalone PhDs unless "Doctoral" is included).`,
    `Intakes of interest: ${(cfg.seasons ?? ['Fall', 'Spring']).join(' and ')} for years ${(cfg.years ?? []).join(', ') || 'the next two cycles'}.`,
  ];
  if (cfg.tuition_budget) parts.push(`Prefer annual tuition under ${cfg.tuition_budget}.`);
  if (cfg.scholarship_preference && cfg.scholarship_preference !== 'Any') parts.push(`Scholarship preference: ${cfg.scholarship_preference}.`);
  if (cfg.max_duration_months) parts.push(`Maximum program duration: ${cfg.max_duration_months} months.`);
  if (cfg.min_ranking) parts.push(`Universities ranked roughly within the global top ${cfg.min_ranking}.`);
  if (cfg.research_interests?.length) parts.push(`Research interests: ${cfg.research_interests.join(', ')}.`);
  return parts.join('\n');
}

const RESEARCH_SYSTEM = `You are an admissions research assistant collecting FACTS about graduate programs for international applicants.
Rules:
- Prefer official university pages (program pages, graduate admissions, international admissions, fees, scholarships). Use rankings/directories only to discover names, then confirm on the official site.
- Never guess or invent programs, deadlines, fees, intakes or requirements. If something is not stated on a page you read, say "not stated".
- Spring and Fall intakes are independent facts: only report an intake if a page states it.
- Distinguish integrated Master's+PhD programs from separate Master's or PhD programs; only call something integrated if the page says so.
- For every fact give the exact URL where you read it. Give dates exactly as written plus ISO form (YYYY-MM-DD).
- Note requirements for applicants with Indian degrees (e.g. 4-year B.Tech equivalence, CGPA/percentage minimums) when the page states them.`;

export const EXTRACT_SYSTEM = `Convert research notes into structured program candidates.
Only include facts explicitly present in the notes, each candidate must have a source_url taken from the notes.
Use null for anything not stated. Dates must be ISO YYYY-MM-DD; omit deadlines without an exact date.
confidence: High = official university page; Medium = official page but partially stated; Low = third-party source only.
intake status: "Open" only if applications are stated as open now; "Expected" if mentioned as upcoming without confirmation; otherwise "Information Unverified".`;

export const ExtractionSchema = z.object({ candidates: z.array(CandidateSchema) });

async function research(client: Anthropic, task: ResearchTask, model: string, effort: string): Promise<string> {
  const scope = scopeText();
  const prompt = task.kind === 'university'
    ? `Research graduate programs at ${task.university!.name}${task.university!.country ? ` (${task.university!.country})` : ''}${task.university!.website ? `, official site ${task.university!.website}` : ''}.\n${scope}\nFirst identify the university's official website (and its country and city). Then find EVERY relevant program it offers within the scope (up to 15), including integrated Master's + PhD programs if it has them, using the official graduate program and admissions pages. For each relevant program report: official title, degree type, department, program URL, application portal URL, duration, tuition (amount, currency, period), application fee and any fee-waiver policy, intakes (season + year) with application opening/priority/final/international deadlines, and key entry requirements (minimum degree, accepted disciplines, minimum GPA/percentage, IELTS/TOEFL minimums, GRE/GMAT policy, work experience, math/programming prerequisites). Include scholarships with deadlines if stated.`
    : `Find universities in ${task.country} that offer graduate programs matching the scope below and accept international students.\n${scope}\nList up to 8 programs at well-regarded universities. For each, confirm on the official university website and report: university name, city, official website, program title, degree type, program URL, intakes with deadlines, tuition, application fee/fee waiver, and key entry requirements.`;
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: prompt }];
  let text = '';
  for (let turn = 0; turn < 5; turn++) {
    const stream = client.beta.messages.stream({
      model,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: effort as any },
      system: RESEARCH_SYSTEM,
      tools: [
        { type: 'web_search_20260209', name: 'web_search', max_uses: 8 },
        { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 8 },
      ],
      messages,
    } as any);
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('Research request declined by the model');
    for (const b of msg.content) if (b.type === 'text') text += b.text + '\n';
    if (msg.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: msg.content as any });
      continue;
    }
    break;
  }
  return text.trim();
}

async function extract(client: Anthropic, notes: string, model: string) {
  const resp = await client.messages.parse({
    model,
    max_tokens: 16000,
    output_config: { format: zodOutputFormat(ExtractionSchema), effort: 'low' },
    system: EXTRACT_SYSTEM,
    messages: [{ role: 'user', content: `Research notes:\n\n${notes}` }],
  } as any);
  if (resp.stop_reason === 'refusal') throw new Error('Extraction declined by the model');
  return (resp as any).parsed_output?.candidates ?? [];
}

export class NoApiKeyError extends Error {
  constructor() { super('No Anthropic API key configured. Add it in Settings → AI & search provider to enable automatic research.'); }
}

/** Human-readable message for an Anthropic SDK error. */
export function describeAiError(e: any): { message: string; retryable: boolean } {
  if (e instanceof NoApiKeyError) return { message: e.message, retryable: false };
  if (e instanceof Anthropic.AuthenticationError) return { message: 'The Anthropic API key was rejected – check it in Settings.', retryable: false };
  if (e instanceof Anthropic.PermissionDeniedError) return { message: 'The Anthropic API key has no access to this model or tool.', retryable: false };
  if (e instanceof Anthropic.RateLimitError) return { message: 'Anthropic API rate limit reached – will retry.', retryable: true };
  if (e instanceof Anthropic.APIError) return { message: `Anthropic API error ${e.status ?? ''}: ${e.message}`, retryable: (e.status ?? 500) >= 500 };
  if (e instanceof Anthropic.APIConnectionError) return { message: 'Could not reach the Anthropic API – will retry.', retryable: true };
  return { message: String(e?.message ?? e), retryable: false };
}

/**
 * Research ONE university (the one you added) and attach all programs, intakes, deadlines,
 * requirements, fees and scholarships found to it. Throws on failure (see describeAiError).
 */
export async function researchUniversity(uni: { id: number; name: string; website?: string | null; country?: string | null }, c: RunCounters) {
  const key = getAnthropicKey();
  if (!key) throw new NoApiKeyError();
  const ai = getSetting<any>('ai');
  const model = ai.model || 'claude-opus-5-5';
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 10 * 60 * 1000 });
  const task: ResearchTask = { kind: 'university', label: `Research ${uni.name}`, university: uni };
  c.log.push(`[research] ${uni.name}: searching official sources`);
  const notes = await research(client, task, model, ai.effort || 'medium');
  if (!notes) throw new Error('The research step returned no information.');
  c.log.push(`[research] ${uni.name}: extracting programs`);
  const candidates = await extract(client, notes, model);
  c.log.push(`[research] ${uni.name}: ${candidates.length} program(s) found`);
  const cfg = getSetting<any>('discovery');
  for (const cand of candidates) ingestCandidate(cand, c, { years: cfg.years, universityId: uni.id, autoAdd: true });
  return { notes, candidates: candidates.length };
}

export async function runClaudeDiscovery(c: RunCounters, opts: { tasks?: ResearchTask[]; deadline?: number } = {}) {
  const key = getAnthropicKey();
  if (!key) return { skipped: 'No Anthropic API key configured (Settings > AI provider). Running in limited mode.', failedTasks: [] as ResearchTask[] };
  const ai = getSetting<any>('ai');
  const model = ai.model || 'claude-opus-5-5';
  const client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 15 * 60 * 1000 });
  const tasks = opts.tasks ?? planTasks();
  const cfg = getSetting<any>('discovery');
  const failedTasks: (ResearchTask & { error: string })[] = [];
  let scanned = 0;
  for (const task of tasks) {
    // A research task can take a couple of minutes; on serverless, don't start one we can't finish.
    if (opts.deadline && opts.deadline - Date.now() < 150_000) {
      c.log.push(`[claude] time budget reached – remaining tasks continue in the next run (${tasks.length - tasks.indexOf(task)} left)`);
      break;
    }
    c.log.push(`[claude] ${task.label}`);
    if (task.kind === 'university' && task.university?.name) {
      run(`UPDATE universities SET last_researched_at = ? WHERE name = ?`, [new Date().toISOString(), task.university.name]);
    }
    try {
      const notes = await research(client, task, model, ai.effort || 'medium');
      if (!notes) throw new Error('No research output');
      const candidates = await extract(client, notes, model);
      c.log.push(`[claude] ${task.label}: ${candidates.length} candidate(s)`);
      for (const cand of candidates) ingestCandidate(cand, c, { years: cfg.years });
      if (task.kind === 'university') scanned++;
    } catch (e: any) {
      const msg = e instanceof Anthropic.AuthenticationError ? 'Invalid Anthropic API key'
        : e instanceof Anthropic.RateLimitError ? 'Rate limited by Anthropic API'
        : e instanceof Anthropic.APIError ? `Anthropic API error ${e.status ?? ''}: ${e.message}` : String(e?.message ?? e);
      failedTasks.push({ ...task, error: msg });
      c.log.push(`[claude] FAILED ${task.label}: ${msg}`);
      if (e instanceof Anthropic.AuthenticationError) break;
    }
  }
  return { scanned, failedTasks };
}
