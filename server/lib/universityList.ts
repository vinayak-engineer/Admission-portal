// Reads a list of universities with tiers from an Excel (.xlsx) or CSV file – no column mapping needed.
// Recognised layouts (any mix):
//   1. Separate sheets named "Tier 1" / "Tier 2"
//   2. Columns titled "Tier 1" and "Tier 2", each listing names
//   3. A name column plus a tier column ("1", "Tier 2", "T1", "Primary", "Backup" …)
//   4. Heading rows such as "Tier 1" followed by names, then "Tier 2" …
//   5. A plain list of names (you choose the tier)
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { normalizeUniversityName } from './normalize.js';

export interface ParsedUniversity { name: string; tier: 1 | 2 | null; country: string | null; city: string | null; website: string | null; source: string }
export interface ParsedList { universities: ParsedUniversity[]; warnings: string[]; layout: string }

type Sheet = { name: string; rows: string[][] };

export function parseTier(v: string | null | undefined): 1 | 2 | null {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/(^|[^0-9])1([^0-9]|$)|\bone\b|\bi\b|primary|dream|top|priority/.test(s) && !/\b2\b|two|ii/.test(s)) return 1;
  if (/(^|[^0-9])2([^0-9]|$)|\btwo\b|\bii\b|secondary|backup|safe|alternative/.test(s)) return 2;
  return null;
}

// Only title-like cells count as a name header (so "McGill University" in a plain list is not a header).
const NAME_HEADER = /^\s*((university|universities|institution|institutions|college|colleges|school|schools)(\s*(\/|or)\s*(college|university|institution))?(\s+names?)?|names?|name of (the )?(university|institution|college|school)|university\s*\/\s*college)\s*$/i;
const TIER_HEADER = /^tier$|tier\s*(no|number|level)?$|^category$|^priority$|^group$|^list$/i;
const TIER_COLUMN = /^\s*tier[\s\-_]*([12]|one|two|i{1,2})\s*$/i;
const COUNTRY_HEADER = /^country$|nation/i;
const CITY_HEADER = /^city$|location|^town$/i;
const SITE_HEADER = /website|^url$|^link$|web\s*site|homepage/i;
const SECTION = /^\s*tier[\s\-_]*([12]|one|two|i{1,2})\b[\s:–-]*(universities|colleges|list)?\s*$/i;

function looksLikeName(s: string) {
  const t = s.trim();
  return t.length >= 3 && t.length <= 160 && /[a-z]/i.test(t) && !/^https?:\/\//i.test(t) && !SECTION.test(t);
}

export async function readSheets(filename: string, base64: string): Promise<Sheet[]> {
  const buf = Buffer.from(base64, 'base64');
  if (/\.xlsx$/i.test(filename)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    return wb.worksheets.map((ws) => {
      const rows: string[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => { vals[col - 1] = String(cell.text ?? '').trim(); });
        rows.push(Array.from(vals, (v) => v ?? ''));
      });
      return { name: ws.name, rows };
    });
  }
  if (/\.xls$/i.test(filename)) throw Object.assign(new Error('Old .xls files are not supported – please save as .xlsx or .csv'), { status: 400 });
  const text = buf.toString('utf8').replace(/^﻿/, '');
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  return [{ name: filename, rows: parsed.data.map((r) => r.map((c) => String(c ?? '').trim())) }];
}

export function parseSheets(sheets: Sheet[]): ParsedList {
  const out: ParsedUniversity[] = [];
  const warnings: string[] = [];
  const layouts = new Set<string>();
  for (const sh of sheets) {
    const rows = sh.rows.filter((r) => r.some((c) => c));
    if (!rows.length) continue;
    const sheetTier = SECTION.test(sh.name) || /tier/i.test(sh.name) ? parseTier(sh.name) : null;
    const header = rows[0].map((h) => h.trim());
    const tierCols = header.map((h, i) => ({ i, t: TIER_COLUMN.test(h) ? parseTier(h) : null })).filter((x) => x.t);
    const nameCol = header.findIndex((h) => NAME_HEADER.test(h) && !TIER_COLUMN.test(h));
    const tierCol = header.findIndex((h) => TIER_HEADER.test(h));
    const countryCol = header.findIndex((h) => COUNTRY_HEADER.test(h));
    const cityCol = header.findIndex((h) => CITY_HEADER.test(h));
    const siteCol = header.findIndex((h) => SITE_HEADER.test(h));
    const cell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() || null : null);

    // "Tier 1" at the top of a column could be a column title OR the first heading of a sectioned list:
    // if another tier heading appears further down the same column, treat it as headings.
    const sectioned = tierCols.some(({ i }) => rows.slice(1).some((r) => SECTION.test(r[i] ?? '')));
    if (tierCols.length && nameCol < 0 && !sectioned) {
      layouts.add('tier columns');
      for (const r of rows.slice(1)) for (const { i, t } of tierCols) {
        const v = (r[i] ?? '').trim();
        if (looksLikeName(v)) out.push({ name: v, tier: t as 1 | 2, country: null, city: null, website: null, source: `${sh.name}: column "${header[i]}"` });
      }
      continue;
    }
    const hasHeader = nameCol >= 0;
    const col = hasHeader ? nameCol : rows[0].findIndex((c) => c);
    let section: 1 | 2 | null = null;
    if (hasHeader) layouts.add(tierCol >= 0 ? 'name + tier columns' : sheetTier ? 'sheet per tier' : 'name column');
    for (const r of (hasHeader ? rows.slice(1) : rows)) {
      const first = r.find((c) => c) ?? '';
      if (SECTION.test(first) && r.filter((c) => c).length <= 2) { section = parseTier(first); layouts.add('tier headings'); continue; }
      const name = (r[col] ?? '').trim();
      if (!looksLikeName(name)) continue;
      if (!hasHeader && /^(universit(y|ies)|institutions?|colleges?|schools?|names?|university names?|institution names?)$/i.test(name)) continue; // stray header cell
      const tier = (tierCol >= 0 ? parseTier(r[tierCol]) : null) ?? section ?? sheetTier;
      out.push({ name, tier, country: cell(r, countryCol), city: cell(r, cityCol), website: cell(r, siteCol), source: sh.name });
    }
    if (!hasHeader && !section && !sheetTier) layouts.add('plain list');
  }
  // De-duplicate (same university listed twice → keep the higher tier and note it)
  const byKey = new Map<string, ParsedUniversity>();
  for (const u of out) {
    const k = normalizeUniversityName(u.name);
    if (!k) continue;
    const prev = byKey.get(k);
    if (!prev) { byKey.set(k, u); continue; }
    if (prev.tier !== u.tier && u.tier) {
      warnings.push(`"${u.name}" appears more than once with different tiers – kept Tier ${Math.min(prev.tier ?? 2, u.tier)}.`);
      prev.tier = Math.min(prev.tier ?? 2, u.tier) as 1 | 2;
    }
    prev.country ??= u.country; prev.city ??= u.city; prev.website ??= u.website;
  }
  const universities = [...byKey.values()];
  const noTier = universities.filter((u) => !u.tier).length;
  if (noTier) warnings.push(`${noTier} universit${noTier === 1 ? 'y has' : 'ies have'} no tier in the file – choose one below.`);
  if (!universities.length) warnings.push('No university names were found. Put names in a column titled "University" (and tiers in a "Tier" column), or use sheets named "Tier 1" and "Tier 2".');
  return { universities, warnings, layout: [...layouts].join(', ') || 'unknown' };
}

export async function parseUniversityList(filename: string, base64: string) {
  if (Buffer.byteLength(base64, 'base64') > 15 * 1024 * 1024) throw Object.assign(new Error('File too large (max 15 MB)'), { status: 400 });
  return parseSheets(await readSheets(filename, base64));
}
