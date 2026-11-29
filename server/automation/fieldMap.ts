// Maps application-form fields to applicant-profile values. Only values that exist in the profile
// are used – nothing is invented. Unknown/ambiguous fields are reported as "needs your input".
import { isDeclaration, isForbiddenFieldType, isPaymentField, needsPersonalAnswer } from './safeguards.js';

export interface FormField {
  selector: string;
  tag: string;            // input | select | textarea
  type: string;           // text, email, date, checkbox, radio, password, ...
  name: string;
  id: string;
  label: string;          // best visible label text
  placeholder: string;
  autocomplete: string | null;
  maxLength: number | null;
  required: boolean;
  value: string;
  options?: { value: string; text: string }[];
}

export interface FillPlan {
  field: FormField;
  action: 'fill' | 'select' | 'skip' | 'needs_user' | 'blocked';
  profileKey?: string;
  value?: string;
  reason: string;
}

interface Rule { key: string; patterns: RegExp[]; autocomplete?: string[]; value: (p: any) => string | null }

const str = (v: any) => (v === null || v === undefined || v === '' ? null : String(v));
const splitName = (full: string | null) => {
  if (!full) return { first: null, last: null };
  const parts = full.trim().split(/\s+/);
  return { first: parts.slice(0, -1).join(' ') || parts[0], last: parts.length > 1 ? parts[parts.length - 1] : null };
};

export const RULES: Rule[] = [
  { key: 'first_name', patterns: [/first ?name|given ?name|forename/i], autocomplete: ['given-name'], value: (p) => splitName(p.full_name).first },
  { key: 'last_name', patterns: [/last ?name|surname|family ?name/i], autocomplete: ['family-name'], value: (p) => splitName(p.full_name).last },
  { key: 'full_name', patterns: [/^(full )?name$|full ?name|applicant name|your name/i], autocomplete: ['name'], value: (p) => str(p.full_name) },
  { key: 'email', patterns: [/e-?mail/i], autocomplete: ['email'], value: (p) => str(p.email) },
  { key: 'phone', patterns: [/phone|mobile|telephone|contact number/i], autocomplete: ['tel'], value: (p) => str(p.phone) },
  { key: 'date_of_birth', patterns: [/date of birth|birth ?date|\bdob\b/i], autocomplete: ['bday'], value: (p) => str(p.date_of_birth) },
  { key: 'nationality', patterns: [/nationality|citizenship/i], value: (p) => str(p.nationality) },
  { key: 'country_of_residence', patterns: [/country of residence|residence country|current country/i], autocomplete: ['country-name'], value: (p) => str(p.country_of_residence) },
  { key: 'passport_number', patterns: [/passport (no|number)/i], value: (p) => str(p.passport_number) },
  { key: 'current_address', patterns: [/address|street/i], autocomplete: ['street-address', 'address-line1'], value: (p) => str(p.current_address) },
  { key: 'degree', patterns: [/degree (name|title|type)|qualification|bachelor'?s degree|highest degree/i], value: (p) => str(p.degree) },
  { key: 'degree_university', patterns: [/university|institution|college|school attended|awarding body/i], value: (p) => str(p.degree_university) },
  { key: 'degree_discipline', patterns: [/major|discipline|field of study|subject area|speciali[sz]ation|branch/i], value: (p) => str(p.degree_discipline) },
  { key: 'graduation_date', patterns: [/graduation|completion date|date (of )?(completion|award)|year of passing/i], value: (p) => str(p.graduation_date) },
  { key: 'cgpa', patterns: [/\bc?gpa\b|grade point|cumulative grade/i], value: (p) => str(p.cgpa) },
  { key: 'cgpa_scale', patterns: [/gpa scale|grading scale|out of|maximum (gpa|grade)/i], value: (p) => str(p.cgpa_scale) },
  { key: 'degree_percentage_equivalent', patterns: [/percentage|percent/i], value: (p) => str(p.degree_percentage_equivalent) },
  { key: 'medium_of_instruction', patterns: [/medium of instruction|language of instruction/i], value: (p) => str(p.medium_of_instruction) },
  { key: 'ielts_overall', patterns: [/ielts/i], value: (p) => str(p.ielts_overall) },
  { key: 'toefl_total', patterns: [/toefl/i], value: (p) => str(p.toefl_total) },
  { key: 'gre_total', patterns: [/\bgre\b/i], value: (p) => str(p.gre_total) },
  { key: 'gmat_total', patterns: [/gmat/i], value: (p) => str(p.gmat_total) },
  { key: 'work_experience_months', patterns: [/months of (work )?experience|work experience \(months\)/i], value: (p) => str(p.work_experience_months) },
];

function fieldText(f: FormField) {
  return [f.label, f.name, f.id, f.placeholder].filter(Boolean).join(' | ');
}

/** Choose a select option matching the value (case-insensitive, exact text/value first). */
export function matchOption(options: { value: string; text: string }[], value: string): string | null {
  const v = value.trim().toLowerCase();
  const exact = options.find((o) => o.text.trim().toLowerCase() === v || o.value.trim().toLowerCase() === v);
  if (exact) return exact.value;
  const partial = options.filter((o) => o.text.toLowerCase().includes(v) || (v.length > 3 && v.includes(o.text.trim().toLowerCase()) && o.text.trim().length > 3));
  return partial.length === 1 ? partial[0].value : null;
}

/** Date inputs need YYYY-MM-DD; only fill when the profile has a full date. */
function normalizeForType(type: string, value: string): string | null {
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  if (type === 'month') return /^\d{4}-\d{2}/.test(value) ? value.slice(0, 7) : null;
  if (type === 'number') return isNaN(Number(value)) ? null : value;
  return value;
}

export function planFill(fields: FormField[], profile: any, opts: { allowPassword?: boolean; password?: string | null; username?: string | null } = {}): FillPlan[] {
  return fields.map((f): FillPlan => {
    const label = fieldText(f);
    if (isForbiddenFieldType(f.type)) return { field: f, action: f.type === 'file' ? 'needs_user' : 'skip', reason: f.type === 'file' ? 'File upload – you upload documents yourself (the portal never handles document files).' : 'Not a data field' };
    if (isPaymentField(f.label + ' ' + f.name, f.autocomplete)) return { field: f, action: 'blocked', reason: 'Payment field – the agent never enters payment details.' };
    if ((f.type === 'checkbox' || f.type === 'radio') && isDeclaration(f.label)) return { field: f, action: 'blocked', reason: 'Declaration/terms – requires your explicit decision.' };
    if (f.type === 'password') {
      if (opts.allowPassword && opts.password) return { field: f, action: 'fill', profileKey: 'credential', value: opts.password, reason: 'Saved portal credential (encrypted vault)' };
      return { field: f, action: 'needs_user', reason: 'Password – enter it yourself or save a credential for this portal.' };
    }
    if (/user ?name|login id|user id/i.test(label) && opts.username) return { field: f, action: 'fill', profileKey: 'credential.username', value: opts.username, reason: 'Saved portal username' };
    if (f.type === 'checkbox' || f.type === 'radio') return { field: f, action: 'needs_user', reason: 'Choice field – needs your decision.' };
    if (needsPersonalAnswer(f.label, f.tag, f.maxLength)) return { field: f, action: 'needs_user', reason: 'Personalised answer (SOP/essay/question) – the agent never writes these for you.' };
    if (f.value && f.value.trim()) return { field: f, action: 'skip', reason: 'Already has a value' };
    const rule = RULES.find((r) => (f.autocomplete && r.autocomplete?.includes(f.autocomplete)) || r.patterns.some((p) => p.test(label)));
    if (!rule) return { field: f, action: 'needs_user', reason: 'No matching profile field' };
    const raw = rule.value(profile);
    if (raw == null) return { field: f, action: 'needs_user', profileKey: rule.key, reason: `Your profile has no value for "${rule.key}" – add it to the Applicant Profile.` };
    if (f.tag === 'select') {
      const opt = matchOption(f.options ?? [], raw);
      return opt ? { field: f, action: 'select', profileKey: rule.key, value: opt, reason: `Profile: ${rule.key}` } : { field: f, action: 'needs_user', profileKey: rule.key, reason: `No option matches "${raw}"` };
    }
    const v = normalizeForType(f.type, raw);
    if (v == null) return { field: f, action: 'needs_user', profileKey: rule.key, reason: `Profile value "${raw}" does not fit a ${f.type} field` };
    return { field: f, action: 'fill', profileKey: rule.key, value: v, reason: `Profile: ${rule.key}` };
  });
}

/** Assisted mode: copy-ready data pack built from the profile. */
export function buildAutofillPack(profile: any) {
  const groups: Record<string, string[]> = {
    Personal: ['full_name', 'first_name', 'last_name', 'email', 'phone', 'date_of_birth', 'nationality', 'country_of_residence', 'current_address', 'passport_number'],
    Academic: ['degree', 'degree_university', 'degree_discipline', 'graduation_date', 'cgpa', 'cgpa_scale', 'degree_percentage_equivalent', 'medium_of_instruction'],
    Tests: ['ielts_overall', 'toefl_total', 'gre_total', 'gmat_total'],
    Experience: ['work_experience_months'],
  };
  const extra: Record<string, () => string | null> = {
    class10: () => (profile.class10_percent != null ? `${profile.class10_board ?? ''} ${profile.class10_percent}%`.trim() : null),
    class12: () => (profile.class12_percent != null ? `${profile.class12_board ?? ''} ${profile.class12_percent}%`.trim() : null),
  };
  const out = Object.entries(groups).map(([group, keys]) => ({
    group,
    items: keys.map((k) => {
      const rule = RULES.find((r) => r.key === k);
      const value = rule ? rule.value(profile) : str(profile[k]);
      return { key: k, label: k.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()), value, missing: value == null };
    }),
  }));
  out[1].items.push({ key: 'class10', label: 'Class 10', value: extra.class10(), missing: extra.class10() == null }, { key: 'class12', label: 'Class 12', value: extra.class12(), missing: extra.class12() == null });
  const lists: [string, any][] = [['Work experience', profile.work_experience_json], ['Internships', profile.internships_json], ['Skills', profile.skills_json], ['Certifications', profile.certifications_json]];
  out.push({ group: 'Lists', items: lists.map(([label, v]) => ({ key: label, label, value: Array.isArray(v) && v.length ? v.map((x: any) => (typeof x === 'string' ? x : Object.values(x).filter(Boolean).join(' – '))).join('\n') : null, missing: !(Array.isArray(v) && v.length) })) });
  return out;
}
