// Normalization & classification helpers used for de-duplication and discovery ingestion.

const UNIVERSITY_STOPWORDS = new Set(['the', 'of', 'at', 'and', 'for', 'in', 'de', 'la', 'le', 'du', 'des', 'der', 'di']);

export function stripAccents(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** "The University of Edinburgh" -> "university edinburgh" ; "Univ. of X" -> "university x" */
export function normalizeUniversityName(name: string): string {
  return stripAccents(name || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\buniv\.?\b/g, 'university')
    .replace(/\btech\.?\b/g, 'technology')
    .replace(/\binst\.?\b/g, 'institute')
    .replace(/\([^)]*\)/g, ' ') // drop parenthetical acronyms "(MIT)"
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !UNIVERSITY_STOPWORDS.has(w))
    .join(' ')
    .trim();
}

const PROGRAM_NOISE = [
  /\bmaster(?:'s|s)? of science in\b/g, /\bmaster(?:'s|s)? of science\b/g, /\bmaster(?:'s|s)? of arts in\b/g,
  /\bmaster(?:'s|s)? of engineering in\b/g, /\bmaster(?:'s|s)? in\b/g, /\bmaster(?:'s|s)? of\b/g,
  /\bm\.?\s?sc\.?\b/g, /\bm\.?\s?s\.?\b/g, /\bm\.?\s?eng\.?\b/g, /\bm\.?\s?a\.?\b/g, /\bmasters?\b/g,
  /\bprogram(?:me)?\b/g, /\bdegree\b/g, /\bfull[- ]time\b/g, /\bpart[- ]time\b/g, /\bonline\b/g,
];

/** Normalized program name for de-duplication within a university+degree type. */
export function normalizeProgramName(name: string): string {
  let s = stripAccents(name || '').toLowerCase().replace(/&/g, ' and ');
  s = s.replace(/\([^)]*\)/g, ' ');
  for (const re of PROGRAM_NOISE) s = s.replace(re, ' ');
  return s
    .replace(/\bin\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function domainFromUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Registrable-ish root domain: "grad.cs.example.edu" -> "example.edu", "ox.ac.uk" stays. */
export function rootDomain(host?: string | null): string | null {
  if (!host) return null;
  const parts = host.split('.');
  const twoLevelTlds = ['ac.uk', 'co.uk', 'edu.au', 'ac.in', 'edu.in', 'ac.nz', 'edu.sg', 'ac.jp', 'edu.hk', 'ac.kr', 'edu.cn', 'ac.at', 'ac.be'];
  const last2 = parts.slice(-2).join('.');
  if (twoLevelTlds.includes(last2) && parts.length >= 3) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}

/** A source is "official" if it is on the university's own domain. */
export function isOfficialUrl(url: string | null | undefined, universityWebsite?: string | null, universityDomain?: string | null): boolean {
  const host = domainFromUrl(url);
  if (!host) return false;
  const uniRoot = rootDomain(universityDomain || domainFromUrl(universityWebsite));
  if (!uniRoot) return false;
  return rootDomain(host) === uniRoot;
}

/**
 * Classify a degree type from a title. Conservative: only labels something integrated
 * when the title explicitly says so. A standalone PhD or a standalone master's is never
 * classified as "Integrated Masters + PhD".
 */
export function classifyDegreeType(title: string, hint?: string | null): string {
  const t = ` ${stripAccents(title || '').toLowerCase()} `;
  const h = (hint || '').toLowerCase();
  const hasPhd = /\bph\.?\s?d\b|\bdoctor(?:al|ate)?\b|\bdphil\b/.test(t);
  const hasMasters = /\bmaster|\bm\.?sc\b|\bm\.?s\.?\b|\bmeng\b|\bm\.?eng\b|\bmphil\b|\bmres\b/.test(t);
  if (/\bintegrated\b/.test(t) && hasPhd) return 'Integrated Masters + PhD';
  if (/\b(ms|msc|m\.s\.|masters?)\s*[\/+\-–]\s*ph\.?\s?d\b/.test(t) || /\bdual degree\b.*\bphd\b/.test(t)) return 'Integrated Masters + PhD';
  if (/\b(?:leading|leads|pathway|route|progression) to (?:a )?ph\.?\s?d\b/.test(t) || /\bmres\b.*\bphd\b/.test(t)) return 'Masters leading to PhD';
  if (hasPhd && /\bdirect\b/.test(t)) return 'Direct-entry PhD';
  if (hasPhd && !hasMasters) return 'Direct-entry PhD';
  if (/\bmba\b/.test(t)) return 'MBA';
  if (/\bm\.?eng\b|master of engineering/.test(t)) return 'MEng';
  if (/\bmsc\b|\bm\.sc\b|master of science/.test(t)) return h === 'ms' ? 'MS' : 'MSc';
  if (/\bm\.?s\.?\b/.test(t)) return 'MS';
  if (/\bmphil\b/.test(t)) return 'MPhil';
  if (/\bm\.?a\.?\b|master of arts/.test(t)) return 'MA';
  if (hasMasters) return 'Masters';
  if (h) {
    const map: Record<string, string> = { msc: 'MSc', ms: 'MS', ma: 'MA', meng: 'MEng', mba: 'MBA', masters: 'Masters', "master's": 'Masters' };
    if (map[h]) return map[h];
  }
  return 'Other Graduate';
}

/** Lowercased word set with common synonyms expanded, for fuzzy discipline/interest matching. */
const SYNONYMS: Record<string, string[]> = {
  cs: ['computer science', 'computing'],
  'computer science': ['computing', 'cs', 'informatics'],
  'data science': ['data', 'analytics', 'computer science'],
  ai: ['artificial intelligence'],
  'artificial intelligence': ['ai', 'machine learning'],
  ml: ['machine learning'],
  it: ['information technology'],
  'information technology': ['it', 'computing', 'information systems'],
  'b.tech': ['engineering', 'technology', 'bachelor of technology'],
  btech: ['engineering', 'technology', 'bachelor of technology'],
  'b.e': ['engineering'],
  engineering: ['technology'],
  stem: ['science', 'technology', 'engineering', 'mathematics', 'computer science'],
};

export function expandTerms(text: string): string[] {
  const base = stripAccents(text || '').toLowerCase();
  const terms = new Set<string>([base]);
  for (const part of base.split(/[–\-,/;|()]+/)) {
    const p = part.trim();
    if (p) terms.add(p);
  }
  for (const [k, vs] of Object.entries(SYNONYMS)) {
    if (new RegExp(`(^|[^a-z])${k.replace('.', '\\.')}([^a-z]|$)`).test(base)) vs.forEach((v) => terms.add(v));
  }
  return [...terms];
}

export function textMatchesAny(haystack: string, needles: string[]): string | null {
  const hs = expandTerms(haystack);
  for (const n of needles) {
    const nn = stripAccents(n).toLowerCase().trim();
    if (!nn) continue;
    if (hs.some((h) => h.includes(nn) || (nn.length > 3 && nn.includes(h) && h.length > 3))) return n;
  }
  return null;
}
