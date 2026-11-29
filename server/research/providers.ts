// Chooses the research engine from the keys you have configured.
//   free      – Tavily (search) + Google Gemini free tier (reading)       → needs both keys
//   anthropic – Claude with built-in web search (paid)                     → needs an Anthropic key
// Setting ai.research_provider ('auto' | 'free' | 'anthropic') can force one; 'auto' prefers whatever is set up,
// choosing Anthropic when both are available (higher quality) unless you pick 'free'.
import { getSetting, setSetting } from '../lib/settings.js';
import { NoApiKeyError, describeAiError, getAnthropicKey, researchUniversity } from '../discovery/providers/claude.js';
import { QuotaError, getGeminiKey, getTavilyKey, researchUniversityFree } from '../discovery/providers/freeResearch.js';
import type { RunCounters } from '../discovery/ingest.js';

export type Provider = 'free' | 'anthropic';

export function keyStatus() {
  return { anthropic: !!getAnthropicKey(), gemini: !!getGeminiKey(), tavily: !!getTavilyKey() };
}

export function activeProvider(): Provider | null {
  const pref = getSetting<any>('ai')?.research_provider ?? 'auto';
  const k = keyStatus();
  const freeReady = k.gemini && k.tavily;
  if (pref === 'free') return freeReady ? 'free' : null;
  if (pref === 'anthropic') return k.anthropic ? 'anthropic' : null;
  return k.anthropic ? 'anthropic' : freeReady ? 'free' : null;
}

export function researchConfigured() {
  return activeProvider() !== null;
}

/** Free tiers are rate-limited, so research one university at a time there. */
export function maxParallel() {
  return activeProvider() === 'free' ? 1 : 3;
}

export async function runResearch(uni: any, c: RunCounters) {
  const p = activeProvider();
  if (!p) throw new NoApiKeyError();
  c.log.push(`[research] engine: ${p === 'free' ? 'Tavily + Gemini (free)' : 'Claude web research'}`);
  return p === 'free' ? researchUniversityFree(uni, c) : researchUniversity(uni, c);
}

export function describeResearchError(e: any): { message: string; retryable: boolean; pauseUntil?: Date } {
  if (e instanceof QuotaError) return { message: e.message, retryable: true, pauseUntil: e.resumeAt };
  if (e?.fatal) return { message: e.message, retryable: false };
  if (e?.retryable) return { message: String(e.message), retryable: true };
  return describeAiError(e);
}

// ---------------------------------------------------------------- pause (free quota used up)
export function getPause(): { until: string; reason: string } | null {
  const p = getSetting<any>('research_pause');
  return p && p.until && Date.parse(p.until) > Date.now() ? p : null;
}
export function setPause(until: Date, reason: string) {
  setSetting('research_pause', { until: until.toISOString(), reason });
}
export function clearPause() {
  setSetting('research_pause', null);
}
