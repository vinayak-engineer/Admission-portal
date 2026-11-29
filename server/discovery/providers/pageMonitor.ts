// Official page monitor: works without any API key.
// Fetches the official URLs already in your database (program pages, admissions pages, sources),
// detects content changes, and flags new intake/deadline mentions. Findings are notifications for
// review – nothing is changed in your records automatically.
import crypto from 'node:crypto';
import { all, get, insert, nowIso, run, update } from '../../db/index.js';
import { isOfficialUrl } from '../../lib/normalize.js';
import { notify } from '../../lib/services.js';
import { getSetting } from '../../lib/settings.js';
import type { RunCounters } from '../ingest.js';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AdmissionsPortal/1.0 (personal admissions research; page-change monitor)';
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&ndash;|&mdash;/g, '-')
    .replace(/&[a-z]+;/g, ' ')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 2).join('\n');
}

export function findIntakeMentions(text: string): { season: string; year: number; context: string }[] {
  const out = new Map<string, { season: string; year: number; context: string }>();
  const re = /\b(Spring|Fall|Autumn|Summer|Winter)(?:\s+(?:semester|term|intake|admissions?|entry|session))?\s*[,\-–]?\s*(20\d{2})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const season = m[1].toLowerCase() === 'autumn' ? 'Fall' : m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    const year = Number(m[2]);
    const key = `${season}-${year}`;
    if (!out.has(key)) out.set(key, { season, year, context: text.slice(Math.max(0, m.index - 80), m.index + 100).replace(/\s+/g, ' ') });
  }
  return [...out.values()];
}

export function findDateMentions(text: string): string[] {
  const re = new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?,?\\s+20\\d{2}|(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+20\\d{2}|20\\d{2}-\\d{2}-\\d{2})\\b`, 'gi');
  return [...new Set(text.match(re) ?? [])].slice(0, 12);
}

function diffLines(oldText: string, newText: string) {
  const oldSet = new Set(oldText.split('\n'));
  const newSet = new Set(newText.split('\n'));
  return {
    added: newText.split('\n').filter((l) => !oldSet.has(l)),
    removed: oldText.split('\n').filter((l) => !newSet.has(l)),
  };
}

/** Make sure every official program/university URL is registered as a monitored source. */
export function syncMonitoredSources() {
  const now = nowIso();
  const progs = all(`SELECT p.id, p.program_url, p.admissions_url, u.website, u.domain FROM programs p JOIN universities u ON u.id = p.university_id WHERE p.archived = 0 AND u.archived = 0`);
  for (const p of progs) {
    for (const [url, type] of [[p.program_url, 'Official program page'], [p.admissions_url, 'Official admissions page']] as const) {
      if (!url) continue;
      const official = isOfficialUrl(url, p.website, p.domain);
      run(`INSERT OR IGNORE INTO sources (url, source_type, is_official, entity_type, entity_id, discovered_at, verification_status) VALUES (?,?,?,?,?,?,?)`,
        [url, official ? type : 'Other', official ? 1 : 0, 'program', p.id, now, official ? 'Officially Verified' : 'Unverified']);
    }
  }
  const unis = all(`SELECT id, admissions_url, intl_admissions_url, website, domain FROM universities WHERE archived = 0`);
  for (const u of unis) {
    for (const [url, type] of [[u.admissions_url, 'Official admissions page'], [u.intl_admissions_url, 'Official international admissions']] as const) {
      if (!url) continue;
      const official = isOfficialUrl(url, u.website, u.domain);
      run(`INSERT OR IGNORE INTO sources (url, source_type, is_official, entity_type, entity_id, discovered_at, verification_status) VALUES (?,?,?,?,?,?,?)`,
        [url, official ? type : 'Other', official ? 1 : 0, 'university', u.id, now, official ? 'Officially Verified' : 'Unverified']);
    }
  }
}

export async function fetchPageText(url: string, timeoutMs = 20000): Promise<{ ok: boolean; status: number; text: string; error?: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' }, redirect: 'follow', signal: ctrl.signal });
    const body = await r.text();
    return { ok: r.ok, status: r.status, text: htmlToText(body).slice(0, 200_000) };
  } catch (e: any) {
    return { ok: false, status: 0, text: '', error: e?.name === 'AbortError' ? 'timeout' : String(e?.message ?? e) };
  } finally {
    clearTimeout(t);
  }
}

export interface MonitorTask { sourceId: number }

export async function runPageMonitor(c: RunCounters, opts: { onlySourceIds?: number[]; fetcher?: typeof fetchPageText; deadline?: number } = {}) {
  syncMonitoredSources();
  const fetcher = opts.fetcher ?? fetchPageText;
  const cfg = getSetting<any>('discovery');
  const years: number[] = cfg.years ?? [];
  const sources = opts.onlySourceIds?.length
    ? all(`SELECT * FROM sources WHERE id IN (${opts.onlySourceIds.map(Number).join(',')})`)
    : all(`SELECT * FROM sources WHERE monitor = 1 AND url LIKE 'http%' ORDER BY COALESCE(last_checked_at, '') LIMIT 60`);
  const failed: { sourceId: number; url: string; error: string }[] = [];
  let checked = 0;
  const queue = [...sources];
  const worker = async () => {
    while (queue.length && Date.now() < (opts.deadline ?? Infinity)) {
      const s = queue.shift()!;
      const res = await fetcher(s.url);
      checked++;
      const now = nowIso();
      if (!res.ok || !res.text) {
        failed.push({ sourceId: s.id, url: s.url, error: res.error ?? `HTTP ${res.status}` });
        update('sources', s.id, { last_checked_at: now, last_check_status: res.error ?? `HTTP ${res.status}` });
        if (res.status === 404 || res.status === 410) {
          const ctx = entityContext(s);
          c.notifications_created += notify({ type: 'Program unavailable', title: `Official page not found (${res.status})`, description: `${s.url} – the program or admissions page may have moved or been discontinued. Verify manually.`, ...ctx, source_url: s.url, verification_status: 'Needs Review', dedupe_key: `gone:${s.id}:${res.status}` }) ? 1 : 0;
        }
        continue;
      }
      const hash = crypto.createHash('sha256').update(res.text).digest('hex');
      const ctx = entityContext(s);
      if (!s.content_hash) {
        update('sources', s.id, { content_hash: hash, content_excerpt: res.text.slice(0, 60_000), last_checked_at: now, last_check_status: 'baseline' });
      } else if (s.content_hash !== hash) {
        const { added, removed } = diffLines(s.content_excerpt ?? '', res.text.slice(0, 60_000));
        const addedText = added.join('\n');
        const dates = findDateMentions(addedText);
        const relevant = /deadline|apply|application|intake|admission|tuition|fee|waiver|scholarship|requirement|ielts|toefl|gre|gpa|cgpa|semester|spring|fall|autumn/i.test(addedText + removed.join(' '));
        update('sources', s.id, { content_hash: hash, content_excerpt: res.text.slice(0, 60_000), last_checked_at: now, last_check_status: 'changed', verification_status: 'Needs Review' });
        insert('discovery_records', { run_id: c.runId, kind: 'page_change', payload_json: { url: s.url, added: added.slice(0, 40), removed: removed.slice(0, 40), dates }, matched_entity_type: s.entity_type, matched_entity_id: s.entity_id, action: 'pending_review', source_url: s.url, created_at: now });
        if (relevant) {
          const snippet = added.filter((l) => /deadline|apply|intake|fee|tuition|waiver|requirement|spring|fall|20\d{2}/i.test(l)).slice(0, 3).join(' • ').slice(0, 400);
          c.notifications_created += notify({
            type: 'Page changed', title: `Official page updated${ctx.program_name ? `: ${ctx.program_name}` : ''}`,
            description: `${snippet || 'Admissions-related content changed.'}${dates.length ? ` | Dates mentioned: ${dates.slice(0, 4).join(', ')}` : ''} – review and update deadlines/requirements if needed.`,
            university_id: ctx.university_id, program_id: ctx.program_id, source_url: s.url, verification_status: 'Needs Review', confidence: 'Medium',
            dedupe_key: `page:${s.id}:${hash.slice(0, 16)}`, discovery_run_id: c.runId,
          }) ? 1 : 0;
        }
      } else {
        update('sources', s.id, { last_checked_at: now, last_check_status: 'unchanged' });
      }
      // Intake mentions on program pages that are not yet in the database (flag only; never auto-create).
      if (cfg.detect_intake_mentions !== false && s.entity_type === 'program') {
        for (const m of findIntakeMentions(res.text)) {
          if (years.length && !years.includes(m.year)) continue;
          const exists = get('SELECT id FROM intakes WHERE program_id = ? AND season = ? AND year = ?', [s.entity_id, m.season, m.year]);
          if (exists) continue;
          const key = `mention:${s.entity_id}:${m.season}:${m.year}`;
          if (get('SELECT id FROM notifications WHERE dedupe_key = ?', [key])) continue;
          insert('discovery_records', { run_id: c.runId, kind: 'intake_mention', payload_json: { ...m, url: s.url }, matched_entity_type: 'program', matched_entity_id: s.entity_id, action: 'pending_review', source_url: s.url, confidence: 'Low', note: 'Text mention only – verify', created_at: now });
          c.notifications_created += notify({
            type: 'Intake announced', title: `Possible ${m.season} ${m.year} intake mentioned: ${ctx.program_name ?? 'program'}`,
            description: `Found on ${s.is_official ? 'the official' : 'a'} page: “…${m.context}…” – unverified text mention. Use "Add intake" after checking.`,
            university_id: ctx.university_id, program_id: s.entity_id, source_url: s.url, verification_status: 'Unverified', confidence: 'Low', dedupe_key: key, discovery_run_id: c.runId,
          }) ? 1 : 0;
        }
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { checked, failed };
}

function entityContext(s: any): { university_id: number | null; program_id: number | null; program_name: string | null } {
  if (s.entity_type === 'program') {
    const p = get('SELECT id, name, university_id FROM programs WHERE id = ?', [s.entity_id]);
    return { university_id: p?.university_id ?? null, program_id: p?.id ?? null, program_name: p?.name ?? null };
  }
  if (s.entity_type === 'university') return { university_id: s.entity_id, program_id: null, program_name: null };
  return { university_id: null, program_id: null, program_name: null };
}
