// Eligibility Assessment Engine.
//
// Compares the applicant profile against a program's recorded requirements and explains the
// result line by line. Principles:
//   * Mandatory requirements dominate: one clearly unmet mandatory requirement => Not Eligible.
//   * Nothing is assumed. Missing profile data => "missing" (never "met").
//   * Equivalency guesses (e.g. CGPA -> %, 10-pt -> 4.0 GPA, UK class) are shown as estimates
//     and always routed to manual review.
//   * Unverified requirement data is flagged as a warning.
import type { EligibilityStatus } from '../../shared/constants.js';
import { textMatchesAny } from './normalize.js';

export type Outcome = 'met' | 'not_met' | 'missing' | 'manual' | 'info';
export interface Check {
  key: string;
  label: string;
  requirement: string;
  outcome: Outcome;
  mandatory: boolean;
  detail: string;
}
export interface EligibilityResult {
  status: EligibilityStatus;
  score: number; // 0-100, weighted, mandatory items count 3x
  relevance: number; // 0-100, how well the program matches stated interests/career goals (not eligibility)
  checks: Check[];
  met: Check[];
  notMet: Check[];
  missing: Check[];
  manual: Check[];
  warnings: string[];
  nextSteps: string[];
  explanation: string;
}

export interface EligibilityOptions {
  cgpaToPercentageMultiplier?: number;
  moiCountsAsEnglishProof?: boolean;
  intakeStart?: string | null; // YYYY-MM or YYYY-MM-DD; used to warn about graduation timing
}

type Profile = Record<string, any>;
type Req = Record<string, any> | null | undefined;

const arr = (v: any): string[] => (Array.isArray(v) ? v.filter((x) => x != null && String(x).trim() !== '').map(String) : []);
const num = (v: any): number | null => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

function profileSubjectsText(p: Profile): string {
  return [p.degree_discipline, p.degree, ...arr(p.academic_subjects_json), ...arr(p.skills_json), ...arr(p.certifications_json)].join(' | ');
}

function isCsDiscipline(p: Profile): boolean {
  return !!textMatchesAny(`${p.degree_discipline ?? ''}`, ['computer science', 'computing', 'information technology', 'data science', 'software']);
}

export function hasRequirementData(req: Req): boolean {
  if (!req) return false;
  const ignore = new Set(['program_id', 'updated_at', 'verification_status', 'source_url', 'source_is_official', 'last_verified_at', 'min_cgpa_strict', 'work_experience_strict', 'case_by_case']);
  for (const [k, v] of Object.entries(req)) {
    if (ignore.has(k)) continue;
    if (Array.isArray(v) ? v.length : v !== null && v !== undefined && v !== '') return true;
  }
  return !!req.case_by_case;
}

export function profileCompleteness(p: Profile): { missingCore: string[]; missingUseful: string[] } {
  const missingCore: string[] = [];
  if (!p.degree) missingCore.push('Bachelor\'s degree');
  if (!p.degree_discipline) missingCore.push('Degree discipline');
  if (num(p.cgpa) == null) missingCore.push('CGPA');
  if (num(p.cgpa) != null && num(p.cgpa_scale) == null) missingCore.push('CGPA scale');
  const missingUseful: string[] = [];
  if (num(p.ielts_overall) == null && num(p.toefl_total) == null && num(p.pte_overall) == null && num(p.duolingo_score) == null)
    missingUseful.push('English test score (IELTS/TOEFL/PTE/Duolingo)');
  if (num(p.work_experience_months) == null) missingUseful.push('Work experience (months)');
  if (!arr(p.academic_subjects_json).length) missingUseful.push('Academic subjects (e.g. Mathematics, Statistics, Programming)');
  if (!p.full_name) missingUseful.push('Full name');
  if (!arr(p.preferred_countries_json).length) missingUseful.push('Preferred countries');
  return { missingCore, missingUseful };
}

export function relevanceScore(p: Profile, program: Record<string, any>): number {
  const interests = [...arr(p.academic_interests_json), ...arr(p.career_goals_json)];
  if (!interests.length) return 0;
  const text = [program.name, program.official_title, program.category, program.department, program.career_outcomes].filter(Boolean).join(' | ');
  if (!text) return 0;
  let hits = 0;
  for (const i of interests) if (textMatchesAny(text, [i])) hits++;
  // 1 strong match is already meaningful; saturate at 3 matches.
  return Math.min(100, Math.round((hits / Math.min(3, interests.length)) * 100));
}

export function assessEligibility(profile: Profile, req: Req, program: Record<string, any> = {}, opts: EligibilityOptions = {}): EligibilityResult {
  const checks: Check[] = [];
  const warnings: string[] = [];
  const nextSteps: string[] = [];
  const add = (c: Check) => checks.push(c);
  const mult = opts.cgpaToPercentageMultiplier ?? 9.5;
  const relevance = relevanceScore(profile, program);

  const { missingCore } = profileCompleteness(profile);
  if (missingCore.length) {
    return finish('Profile Incomplete', checks, [`Your profile is missing: ${missingCore.join(', ')}.`], ['Complete the Applicant Profile (Education section).'], relevance,
      `Cannot assess eligibility without: ${missingCore.join(', ')}.`);
  }

  if (!hasRequirementData(req)) {
    return finish('Requires Manual Review', checks, ['No admission requirements have been recorded for this program.'],
      ['Open the official admissions page and record the requirements (Courses > program > Requirements).'], relevance,
      'No official requirements on record, so eligibility cannot be determined. It is NOT assumed from the program description.');
  }
  const r = req!;
  if (r.verification_status && r.verification_status !== 'Officially Verified') {
    warnings.push(`Requirement data is "${r.verification_status}" – confirm against the official admissions page before relying on this result.`);
  }

  // 1. Degree level / duration ---------------------------------------------------------
  if (r.min_degree || num(r.min_degree_years) != null) {
    const yrs = num(profile.degree_duration_years);
    const need = num(r.min_degree_years);
    if (need != null) {
      if (yrs == null) add({ key: 'degree', label: 'Bachelor\'s degree', requirement: `${r.min_degree ?? 'Bachelor\'s'} (${need}-year)`, outcome: 'missing', mandatory: true, detail: 'Degree duration not in profile.' });
      else add({ key: 'degree', label: 'Bachelor\'s degree', requirement: `${r.min_degree ?? 'Bachelor\'s'} (${need}-year)`, outcome: yrs >= need ? 'met' : 'not_met', mandatory: true,
        detail: `Your ${profile.degree} is ${yrs} years.` });
    } else {
      add({ key: 'degree', label: 'Bachelor\'s degree', requirement: r.min_degree, outcome: profile.degree ? 'met' : 'missing', mandatory: true,
        detail: profile.degree ? `You hold a ${profile.degree}. Confirm it is recognised as equivalent to "${r.min_degree}".` : 'Degree missing.' });
    }
  }
  if (profile.graduation_date && opts.intakeStart && String(profile.graduation_date) > String(opts.intakeStart)) {
    warnings.push(`Your graduation (${profile.graduation_date}) is after the intake start (${opts.intakeStart}).`);
  }

  // 2. Discipline ------------------------------------------------------------------------
  const required = arr(r.required_disciplines_json);
  const accepted = arr(r.accepted_disciplines_json);
  const disciplineList = required.length ? required : accepted;
  if (disciplineList.length) {
    const any = disciplineList.some((d) => /^(any|all)( discipline| field| subject)?s?$/i.test(d.trim()));
    const match = any ? 'Any discipline' : textMatchesAny(`${profile.degree_discipline} | ${profile.degree}`, disciplineList);
    add({
      key: 'discipline', label: 'Undergraduate discipline', requirement: disciplineList.join(', '),
      outcome: match ? 'met' : 'manual', mandatory: required.length > 0,
      detail: match ? `"${profile.degree_discipline}" matches "${match}".` : `"${profile.degree_discipline}" did not match the listed disciplines by keyword – check whether it is accepted.`,
    });
  }

  // 3. Academic score --------------------------------------------------------------------
  const cgpa = num(profile.cgpa);
  const scale = num(profile.cgpa_scale);
  const strict = r.min_cgpa_strict === null || r.min_cgpa_strict === undefined ? true : !!r.min_cgpa_strict;
  if (num(r.min_cgpa) != null) {
    const reqScale = num(r.min_cgpa_scale) ?? scale;
    const minC = num(r.min_cgpa)!;
    const label = `Minimum CGPA ${minC}${reqScale ? `/${reqScale}` : ''}${strict ? '' : ' (competitive / recommended)'}`;
    if (reqScale === scale) {
      const ok = cgpa! >= minC;
      add({ key: 'cgpa', label: 'Minimum CGPA', requirement: label, outcome: ok ? 'met' : strict ? 'not_met' : 'manual', mandatory: strict,
        detail: `Your CGPA is ${cgpa}/${scale}.${ok ? '' : strict ? ' Below the stated minimum.' : ' Below the recommended level – competitiveness reduced.'}` });
    } else if (reqScale === 4 && num(profile.gpa_4_scale) != null) {
      const ok = num(profile.gpa_4_scale)! >= minC;
      add({ key: 'cgpa', label: 'Minimum GPA', requirement: label, outcome: ok ? 'met' : strict ? 'not_met' : 'manual', mandatory: strict,
        detail: `Your evaluated GPA is ${profile.gpa_4_scale}/4.` });
    } else {
      const est = reqScale ? Math.round(((cgpa! / scale!) * reqScale) * 100) / 100 : null;
      add({ key: 'cgpa', label: 'Minimum CGPA', requirement: label, outcome: 'manual', mandatory: strict,
        detail: `Different grading scale. Linear estimate ≈ ${est ?? '?'}${reqScale ? `/${reqScale}` : ''} (estimate only – official conversion required).` });
      nextSteps.push('Get an official grade conversion (university or credential evaluator such as WES) and record it in your profile.');
    }
  }
  if (num(r.min_gpa_4) != null) {
    const minG = num(r.min_gpa_4)!;
    if (num(profile.gpa_4_scale) != null) {
      const ok = num(profile.gpa_4_scale)! >= minG;
      add({ key: 'gpa4', label: 'Minimum GPA (4.0 scale)', requirement: `${minG}/4.0`, outcome: ok ? 'met' : strict ? 'not_met' : 'manual', mandatory: strict, detail: `Your evaluated GPA is ${profile.gpa_4_scale}/4.0.` });
    } else {
      const est = Math.round(((cgpa! / scale!) * 4) * 100) / 100;
      add({ key: 'gpa4', label: 'Minimum GPA (4.0 scale)', requirement: `${minG}/4.0`, outcome: 'manual', mandatory: strict,
        detail: `No evaluated 4.0 GPA in profile. Linear estimate ≈ ${est}/4.0 (not reliable – evaluators may differ).` });
    }
  }
  if (num(r.min_percentage) != null) {
    const minP = num(r.min_percentage)!;
    const official = num(profile.degree_percentage_equivalent);
    if (official != null) {
      const ok = official >= minP;
      add({ key: 'percentage', label: 'Minimum percentage', requirement: `${minP}%`, outcome: ok ? 'met' : strict ? 'not_met' : 'manual', mandatory: strict, detail: `Your official percentage equivalent is ${official}%.` });
    } else {
      const est = Math.round(cgpa! * (10 / scale!) * mult * 10) / 10;
      add({ key: 'percentage', label: 'Minimum percentage', requirement: `${minP}%`, outcome: 'manual', mandatory: strict,
        detail: `No official percentage on record. Estimate ≈ ${est}% (CGPA × ${mult}; estimate only).${est < minP ? ' The estimate is below the requirement.' : ''}` });
    }
  }
  if (r.min_uk_class) {
    add({ key: 'uk_class', label: 'UK degree classification equivalent', requirement: r.min_uk_class, outcome: 'manual', mandatory: true,
      detail: 'UK-class equivalence for Indian degrees varies by university (often published per-country). Check the university\'s country-specific page.' });
  }

  // 4. English ---------------------------------------------------------------------------
  const ieltsMin = num(r.ielts_min), toeflMin = num(r.toefl_min), pteMin = num(r.pte_min), duoMin = num(r.duolingo_min);
  if (ieltsMin != null || toeflMin != null || pteMin != null || duoMin != null || r.english_requirement) {
    const reqTxt = [ieltsMin != null && `IELTS ${ieltsMin}${num(r.ielts_min_band) != null ? ` (min band ${r.ielts_min_band})` : ''}`,
      toeflMin != null && `TOEFL ${toeflMin}`, pteMin != null && `PTE ${pteMin}`, duoMin != null && `Duolingo ${duoMin}`, r.english_requirement]
      .filter(Boolean).join(' / ');
    const tests: [string, number | null, number | null][] = [
      ['IELTS', num(profile.ielts_overall), ieltsMin], ['TOEFL', num(profile.toefl_total), toeflMin],
      ['PTE', num(profile.pte_overall), pteMin], ['Duolingo', num(profile.duolingo_score), duoMin],
    ];
    const comparable = tests.filter(([, have, need]) => have != null && need != null);
    const passed = comparable.find(([, have, need]) => have! >= need!);
    const moiEnglish = /english/i.test(profile.medium_of_instruction || '');
    if (passed) {
      add({ key: 'english', label: 'English proficiency', requirement: reqTxt, outcome: 'met', mandatory: true, detail: `${passed[0]} ${passed[1]} meets ${passed[2]}.` });
      if (num(r.ielts_min_band) != null && passed[0] === 'IELTS') warnings.push('Check IELTS per-band minimums against your section scores.');
    } else if (comparable.length) {
      add({ key: 'english', label: 'English proficiency', requirement: reqTxt, outcome: 'not_met', mandatory: true,
        detail: comparable.map(([t, h, n]) => `${t} ${h} < ${n}`).join('; ') });
    } else if (r.english_waiver_moi && moiEnglish) {
      add({ key: 'english', label: 'English proficiency', requirement: reqTxt, outcome: opts.moiCountsAsEnglishProof ? 'met' : 'manual', mandatory: true,
        detail: 'Program lists a waiver for English-medium degrees and your medium of instruction is English. Confirm your country/university qualifies and obtain an MOI certificate.' });
    } else {
      add({ key: 'english', label: 'English proficiency', requirement: reqTxt, outcome: 'missing', mandatory: true,
        detail: 'No English test score in your profile.' });
      nextSteps.push('Take/record an English test (IELTS/TOEFL/PTE) or confirm whether an MOI waiver applies.');
    }
  }

  // 5. Standardized tests -----------------------------------------------------------------
  for (const [test, reqField, minField, scoreField] of [['GRE', 'gre_requirement', 'gre_min', 'gre_total'], ['GMAT', 'gmat_requirement', 'gmat_min', 'gmat_total']] as const) {
    const level = r[reqField];
    if (!level) continue;
    const have = num(profile[scoreField]);
    const min = num(r[minField]);
    if (level === 'Required') {
      if (have == null) {
        add({ key: test.toLowerCase(), label: test, requirement: `Required${min ? ` (min ${min})` : ''}`, outcome: 'missing', mandatory: true, detail: `No ${test} score in profile.` });
        nextSteps.push(`Plan a ${test} attempt or check whether a waiver is offered.`);
      } else if (min != null && have < min) {
        add({ key: test.toLowerCase(), label: test, requirement: `Required (min ${min})`, outcome: 'not_met', mandatory: true, detail: `Your ${test} is ${have}.` });
      } else add({ key: test.toLowerCase(), label: test, requirement: `Required${min ? ` (min ${min})` : ''}`, outcome: 'met', mandatory: true, detail: `Your ${test} is ${have}.` });
    } else {
      add({ key: test.toLowerCase(), label: test, requirement: level, outcome: 'info', mandatory: false,
        detail: have != null ? `You have a ${test} score (${have}).` : level === 'Recommended' ? `A ${test} score may strengthen the application.` : `${test} is ${level.toLowerCase()}.` });
    }
  }

  // 6. Work experience ---------------------------------------------------------------------
  if (num(r.work_experience_months_min) != null && num(r.work_experience_months_min)! > 0) {
    const need = num(r.work_experience_months_min)!;
    const have = num(profile.work_experience_months);
    const wStrict = r.work_experience_strict === null || r.work_experience_strict === undefined ? true : !!r.work_experience_strict;
    add({
      key: 'work', label: 'Work experience', requirement: `${need} months${wStrict ? '' : ' (preferred)'}`,
      outcome: have == null ? 'missing' : have >= need ? 'met' : wStrict ? 'not_met' : 'manual', mandatory: wStrict,
      detail: have == null ? 'Work experience not recorded in profile.' : `You have ${have} months.`,
    });
  }

  // 7. Subject backgrounds -----------------------------------------------------------------
  const subjText = profileSubjectsText(profile);
  const subjectReqs: [string, string, string[]][] = [
    ['math_requirement', 'Mathematics background', ['mathematics', 'calculus', 'linear algebra', 'discrete math', 'maths']],
    ['stats_requirement', 'Statistics background', ['statistics', 'probability', 'statistical']],
    ['programming_requirement', 'Programming background', ['programming', 'python', 'java', 'c++', 'software', 'computer science']],
    ['cs_requirement', 'Computer science background', ['computer science', 'computing', 'data structures', 'algorithms']],
  ];
  for (const [field, label, kws] of subjectReqs) {
    const level = r[field];
    if (!level || level === 'Not required') continue;
    const viaDiscipline = (field === 'programming_requirement' || field === 'cs_requirement') && isCsDiscipline(profile);
    const viaSubjects = textMatchesAny(subjText, kws);
    const mandatory = level === 'Required';
    if (viaDiscipline || viaSubjects) {
      add({ key: field, label, requirement: level, outcome: 'met', mandatory,
        detail: viaSubjects ? `Profile lists "${viaSubjects}".` : `Implied by your ${profile.degree_discipline} degree – confirm credit hours if specified.` });
    } else {
      add({ key: field, label, requirement: level + (r.required_credits ? ` (${r.required_credits})` : ''), outcome: 'manual', mandatory,
        detail: 'Not evident from your profile. Verify the relevant courses/credits on your transcript and add them to Academic subjects.' });
    }
  }
  for (const s of arr(r.required_subjects_json)) {
    const m = textMatchesAny(subjText, [s]);
    add({ key: `subject:${s}`, label: `Subject: ${s}`, requirement: 'Required', outcome: m ? 'met' : 'manual', mandatory: true,
      detail: m ? 'Listed in your profile.' : 'Not listed in your profile subjects – verify on transcript.' });
  }
  for (const s of arr(r.prerequisite_courses_json)) {
    const m = textMatchesAny(subjText, [s]);
    add({ key: `prereq:${s}`, label: `Prerequisite: ${s}`, requirement: 'Prerequisite', outcome: m ? 'met' : 'manual', mandatory: true,
      detail: m ? 'Listed in your profile.' : 'Verify on transcript.' });
  }
  for (const c of arr(r.required_certifications_json)) {
    const m = textMatchesAny(arr(profile.certifications_json).join(' | '), [c]);
    add({ key: `cert:${c}`, label: `Certification: ${c}`, requirement: 'Required', outcome: m ? 'met' : 'missing', mandatory: true, detail: m ? 'In profile.' : 'Not in profile.' });
  }

  // 8. Research ---------------------------------------------------------------------------
  if (r.research_requirement && r.research_requirement !== 'Not required') {
    const has = arr(profile.research_experience_json).length > 0 || arr(profile.publications_json).length > 0;
    add({ key: 'research', label: 'Research experience', requirement: r.research_requirement,
      outcome: has ? 'met' : r.research_requirement === 'Required' ? 'missing' : 'info', mandatory: r.research_requirement === 'Required',
      detail: has ? 'Research/publications listed in profile.' : 'No research experience recorded.' });
  }

  // 9. Free-text conditions ---------------------------------------------------------------
  if (r.additional_conditions || r.international_requirements || r.country_specific_requirements) {
    add({ key: 'conditions', label: 'Additional conditions', requirement: [r.additional_conditions, r.international_requirements, r.country_specific_requirements].filter(Boolean).join(' • '),
      outcome: 'manual', mandatory: true, detail: 'Free-text conditions need a human check.' });
  }
  if (r.case_by_case) warnings.push('The university evaluates applicants case-by-case.');

  // ---------------------------------------------------------------- classification
  // Classification (mirrors the definitions in the requirements):
  //   Not Eligible            – any clearly defined mandatory requirement is not met
  //   Requires Manual Review  – case-by-case evaluation, unclear grade equivalency, or nothing determinable
  //   Potentially Eligible    – nothing failed, but some information is missing or needs confirmation
  //   Eligible                – every mandatory requirement is met
  const EQUIVALENCY = new Set(['cgpa', 'gpa4', 'percentage', 'uk_class']);
  const mandatory = checks.filter((c) => c.mandatory);
  let status: EligibilityStatus;
  if (mandatory.some((c) => c.outcome === 'not_met')) status = 'Not Eligible';
  else if (mandatory.length === 0) status = 'Requires Manual Review';
  else if (r.case_by_case) status = 'Requires Manual Review';
  else if (mandatory.some((c) => c.outcome === 'manual' && EQUIVALENCY.has(c.key))) status = 'Requires Manual Review';
  else if (mandatory.some((c) => c.outcome === 'missing' || c.outcome === 'manual')) status = 'Potentially Eligible';
  else status = 'Eligible';
  for (const c of checks) if (c.outcome === 'missing' && !nextSteps.some((s) => s.includes(c.label))) nextSteps.push(`Add/confirm: ${c.label}.`);
  if (checks.some((c) => c.outcome === 'manual')) nextSteps.push('Resolve the "manual review" items using the official admissions page or by emailing admissions.');

  const explanation = buildExplanation(status, checks);
  return finish(status, checks, warnings, nextSteps, relevance, explanation);
}

function buildExplanation(status: EligibilityStatus, checks: Check[]): string {
  const m = checks.filter((c) => c.mandatory);
  const cnt = (o: Outcome) => m.filter((c) => c.outcome === o).length;
  const parts = [`${cnt('met')} of ${m.length} mandatory requirements met`];
  if (cnt('not_met')) parts.push(`${cnt('not_met')} not met (${m.filter((c) => c.outcome === 'not_met').map((c) => c.label).join(', ')})`);
  if (cnt('missing')) parts.push(`${cnt('missing')} missing information`);
  if (cnt('manual')) parts.push(`${cnt('manual')} need manual verification`);
  return `${status}: ${parts.join('; ')}.`;
}

function finish(status: EligibilityStatus, checks: Check[], warnings: string[], nextSteps: string[], relevance: number, explanation: string): EligibilityResult {
  const weightOf = (c: Check) => (c.mandatory ? 3 : 1);
  const credit: Record<Outcome, number | null> = { met: 1, manual: 0.5, missing: 0.4, not_met: 0, info: null };
  let total = 0, got = 0;
  for (const c of checks) {
    const cr = credit[c.outcome];
    if (cr == null) continue;
    total += weightOf(c);
    got += weightOf(c) * cr;
  }
  let score = total ? Math.round((got / total) * 100) : 0;
  if (status === 'Not Eligible') score = Math.min(score, 40);
  return {
    status, score, relevance, checks,
    met: checks.filter((c) => c.outcome === 'met'),
    notMet: checks.filter((c) => c.outcome === 'not_met'),
    missing: checks.filter((c) => c.outcome === 'missing'),
    manual: checks.filter((c) => c.outcome === 'manual'),
    warnings, nextSteps: [...new Set(nextSteps)], explanation,
  };
}
