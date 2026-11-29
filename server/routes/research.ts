import { Router } from 'express';
import { waitUntil } from '@vercel/functions';
import { all, audit, get, insert, isHosted, tx, update } from '../db/index.js';
import { updateTracked } from '../lib/services.js';
import { domainFromUrl, normalizeUniversityName } from '../lib/normalize.js';
import { parseUniversityList } from '../lib/universityList.js';
import { activeProvider, clearPause, keyStatus, researchConfigured } from '../research/providers.js';
import { enqueueResearch, kickWorkers, researchStatus } from '../research/queue.js';

export const researchRouter = Router();

/** Start research workers without making the user wait (keeps the serverless function alive briefly). */
function startWork() {
  const p = kickWorkers();
  if (isHosted()) waitUntil(p);
}

/** Read an uploaded Excel/CSV and return the universities + tiers found (nothing is saved yet). */
researchRouter.post('/universities/parse-list', async (req, res) => {
  const { filename, content_base64 } = req.body ?? {};
  if (!filename || !content_base64) return res.status(400).json({ error: 'filename and content_base64 are required' });
  const parsed = await parseUniversityList(String(filename), String(content_base64));
  const existing = new Map(all('SELECT id, name, normalized_name, tier FROM universities').map((u) => [u.normalized_name, u]));
  res.json({
    ...parsed,
    universities: parsed.universities.map((u) => {
      const ex = existing.get(normalizeUniversityName(u.name));
      return { ...u, existing: ex ? { id: ex.id, name: ex.name, tier: ex.tier } : null };
    }),
  });
});

/**
 * Add universities by name (typed or from a file) and start researching them.
 * Body: { universities: [{ name, tier, country?, city?, website? }], research?: boolean (default true), updateTiers?: boolean }
 */
researchRouter.post('/universities/bulk', (req, res) => {
  const list = Array.isArray(req.body?.universities) ? req.body.universities : [];
  if (!list.length) return res.status(400).json({ error: 'No universities given' });
  if (list.length > 500) return res.status(400).json({ error: 'At most 500 universities at a time' });
  const doResearch = req.body?.research !== false;
  const created: any[] = [];
  const existing: any[] = [];
  const skipped: string[] = [];
  tx(() => {
    const seen = new Set<string>();
    for (const raw of list) {
      const name = String(raw?.name ?? '').trim().replace(/\s+/g, ' ');
      const key = normalizeUniversityName(name);
      if (!name || !key || name.length > 200) { if (name) skipped.push(name); continue; }
      if (seen.has(key)) continue;
      seen.add(key);
      const tier = Number(raw.tier) === 1 ? 1 : 2;
      const found = get('SELECT * FROM universities WHERE normalized_name = ?', [key]);
      if (found) {
        if (req.body?.updateTiers && found.tier !== tier) updateTracked('universities', 'university', found.id, { tier }, 'user');
        if (found.archived) update('universities', found.id, { archived: 0 });
        existing.push({ id: found.id, name: found.name, tier: req.body?.updateTiers ? tier : found.tier });
        continue;
      }
      const website = raw.website && /^https?:\/\//i.test(raw.website) ? raw.website : null;
      const id = insert('universities', {
        name, normalized_name: key, tier, country: raw.country || null, city: raw.city || null, website, domain: domainFromUrl(website),
        origin: raw.origin === 'import' ? 'import' : 'manual', verification_status: 'Unverified',
      });
      created.push({ id, name, tier });
    }
  });
  const ids = [...created, ...existing].map((u) => u.id);
  const queued = doResearch ? enqueueResearch(ids) : 0;
  audit('university', null, 'bulk_add', { created: created.length, existing: existing.length, queued });
  if (queued) startWork();
  res.status(201).json({ created, existing, skipped, queued, aiConfigured: researchConfigured() });
});

researchRouter.post('/universities/:id/research', (req, res) => {
  const id = Number(req.params.id);
  if (!get('SELECT id FROM universities WHERE id = ?', [id])) return res.status(404).json({ error: 'Not found' });
  const queued = enqueueResearch([id]);
  startWork();
  res.json({ queued, aiConfigured: researchConfigured() });
});

/** Research every (active) university – e.g. after adding the API key. */
researchRouter.post('/research/all', (req, res) => {
  const where = req.body?.onlyUnresearched ? 'AND last_researched_at IS NULL' : '';
  const ids = all(`SELECT id FROM universities WHERE archived = 0 ${where} ORDER BY tier, name`).map((u) => u.id);
  const queued = enqueueResearch(ids);
  startWork();
  res.json({ queued, aiConfigured: researchConfigured() });
});

researchRouter.get('/research/status', (_req, res) => {
  const s = researchStatus();
  // If work is queued but no worker seems to be running (e.g. a restart), nudge one.
  if (s.counts.queued > 0 && s.counts.running === 0) startWork();
  res.json({ ...s, aiConfigured: researchConfigured(), provider: activeProvider(), keys: keyStatus() });
});

/** Resume a queue paused because a free limit was reached (e.g. after upgrading a plan). */
researchRouter.post('/research/resume', (_req, res) => {
  clearPause();
  startWork();
  res.json({ ok: true });
});

researchRouter.get('/research/jobs/:universityId', (req, res) => {
  res.json(all('SELECT * FROM research_jobs WHERE university_id = ? ORDER BY id DESC LIMIT 10', [Number(req.params.universityId)]));
});
