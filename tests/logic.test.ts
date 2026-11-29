import { describe, expect, it } from 'vitest';
import { assessEligibility } from '../server/lib/eligibility.js';
import { computeCompletion, summarizeDocs } from '../server/lib/completion.js';
import { classifyDegreeType, normalizeProgramName, normalizeUniversityName, isOfficialUrl } from '../server/lib/normalize.js';
import { classifyButton, detectCaptcha, detectMfa, isClickAllowed, isDeclaration, needsPersonalAnswer, verifySubmission } from '../server/automation/safeguards.js';
import { planFill, type FormField } from '../server/automation/fieldMap.js';
import { encryptSecret, decryptSecret, redact } from '../server/lib/crypto.js';
import { findIntakeMentions, findDateMentions, htmlToText } from '../server/discovery/providers/pageMonitor.js';
import { DEFAULT_SECTIONS } from '../shared/constants.js';

process.env.NODE_ENV = 'test';

const profile = {
  degree: 'B.Tech', degree_discipline: 'Computer Science – Data Science', degree_duration_years: 4, cgpa: 6.86, cgpa_scale: 10,
  medium_of_instruction: 'English', academic_interests_json: ['Artificial Intelligence', 'Data Science', 'Product Management'], career_goals_json: [],
};

describe('eligibility engine', () => {
  it('reports Profile Incomplete when core data is missing', () => {
    const r = assessEligibility({ degree: 'B.Tech' }, { min_cgpa: 7, min_cgpa_scale: 10 });
    expect(r.status).toBe('Profile Incomplete');
  });

  it('never assumes eligibility when no official requirements are recorded', () => {
    const r = assessEligibility(profile, null, { name: 'MSc Artificial Intelligence' });
    expect(r.status).toBe('Requires Manual Review');
    expect(r.explanation).toMatch(/NOT assumed/);
  });

  it('marks Not Eligible when a clearly defined mandatory requirement is unmet, and explains why', () => {
    const r = assessEligibility(profile, { min_cgpa: 7.0, min_cgpa_scale: 10, ielts_min: 6.5 });
    expect(r.status).toBe('Not Eligible');
    expect(r.notMet.map((c) => c.key)).toContain('cgpa');
    expect(r.missing.map((c) => c.key)).toContain('english');
    expect(r.explanation).toMatch(/Minimum CGPA/);
    expect(r.score).toBeLessThanOrEqual(40);
  });

  it('treats a competitive (non-strict) CGPA as manual review instead of a hard fail', () => {
    const r = assessEligibility(profile, { min_cgpa: 7.0, min_cgpa_scale: 10, min_cgpa_strict: 0, accepted_disciplines_json: ['Computer Science'] });
    expect(r.status).not.toBe('Not Eligible');
    expect(r.checks.find((c) => c.key === 'cgpa')!.outcome).toBe('manual');
  });

  it('is Potentially Eligible when main requirements are met but English score is missing', () => {
    const r = assessEligibility(profile, { min_degree_years: 4, accepted_disciplines_json: ['Computer Science', 'Engineering'], min_cgpa: 6.5, min_cgpa_scale: 10, ielts_min: 6.5 });
    expect(r.status).toBe('Potentially Eligible');
    expect(r.met.map((c) => c.key)).toEqual(expect.arrayContaining(['degree', 'discipline', 'cgpa']));
    expect(r.nextSteps.join(' ')).toMatch(/English/);
  });

  it('is Eligible when all mandatory requirements are satisfied', () => {
    const r = assessEligibility({ ...profile, ielts_overall: 7 }, { min_degree_years: 4, accepted_disciplines_json: ['Any'], min_cgpa: 6.5, min_cgpa_scale: 10, ielts_min: 6.5, verification_status: 'Officially Verified' });
    expect(r.status).toBe('Eligible');
    expect(r.warnings).toHaveLength(0);
  });

  it('never uses a CGPA→percentage estimate to declare eligibility', () => {
    const r = assessEligibility({ ...profile, ielts_overall: 7 }, { min_percentage: 60, ielts_min: 6.5 });
    expect(r.checks.find((c) => c.key === 'percentage')!.outcome).toBe('manual');
    expect(r.status).not.toBe('Eligible');
    const official = assessEligibility({ ...profile, ielts_overall: 7, degree_percentage_equivalent: 68 }, { min_percentage: 60, ielts_min: 6.5 });
    expect(official.status).toBe('Eligible');
  });

  it('requires manual verification for mathematics not evident in the profile (matches the spec example)', () => {
    const r = assessEligibility(profile, { math_requirement: 'Required', programming_requirement: 'Required' });
    expect(r.checks.find((c) => c.key === 'math_requirement')!.outcome).toBe('manual');
    expect(r.checks.find((c) => c.key === 'programming_requirement')!.outcome).toBe('met');
  });

  it('uses Requires Manual Review for unclear grade equivalency and case-by-case programs', () => {
    const equiv = assessEligibility({ ...profile, ielts_overall: 7 }, { min_degree_years: 4, min_gpa_4: 3.0, ielts_min: 6.5 });
    expect(equiv.status).toBe('Requires Manual Review');
    const cbc = assessEligibility({ ...profile, ielts_overall: 7 }, { min_degree_years: 4, ielts_min: 6.5, case_by_case: 1 });
    expect(cbc.status).toBe('Requires Manual Review');
    const wording = assessEligibility({ ...profile, ielts_overall: 7 }, { min_degree_years: 4, required_disciplines_json: ['Mechanical Engineering'], math_requirement: 'Required' });
    expect(wording.status).toBe('Potentially Eligible');
  });

  it('flags a required GRE as missing information', () => {
    const r = assessEligibility(profile, { gre_requirement: 'Required', min_cgpa: 6, min_cgpa_scale: 10 });
    expect(r.missing.map((c) => c.key)).toContain('gre');
  });

  it('warns when requirement data is not officially verified', () => {
    const r = assessEligibility(profile, { min_cgpa: 6, min_cgpa_scale: 10, verification_status: 'Secondary Source' });
    expect(r.warnings.join(' ')).toMatch(/Secondary Source/);
  });

  it('computes relevance separately from eligibility', () => {
    const r = assessEligibility(profile, null, { name: 'MSc Artificial Intelligence' });
    expect(r.relevance).toBeGreaterThan(0);
  });
});

describe('completion percentage', () => {
  const weights = Object.fromEntries(DEFAULT_SECTIONS.map((s) => [s.key, s.weight]));
  const base = DEFAULT_SECTIONS.map((s, i) => ({ key: s.key, name: s.name, status: 'Not Started', weight: null, sort_order: i }));
  it('is 0 when nothing started and 100 when everything is done', () => {
    expect(computeCompletion(base, weights).percent).toBe(0);
    expect(computeCompletion(base.map((s) => ({ ...s, status: 'Completed' })), weights).percent).toBe(100);
  });
  it('uses configurable weights and excludes Not Applicable sections', () => {
    const secs = base.map((s) => (s.key === 'registration' ? { ...s, status: 'Completed' } : s.key === 'work' ? { ...s, status: 'Not Applicable' } : s));
    const r = computeCompletion(secs, weights);
    expect(r.percent).toBe(Math.round((5 / 95) * 100));
    expect(r.applicable).toBe(15);
    const heavy = computeCompletion(secs, { ...weights, registration: 95 });
    expect(heavy.percent).toBe(Math.round((95 / 185) * 100));
  });
  it('gives partial credit for in-progress sections', () => {
    const secs = base.map((s) => (s.key === 'sop' ? { ...s, status: 'In Progress' } : s));
    expect(computeCompletion(secs, weights, 0.5).percent).toBe(5);
    expect(computeCompletion(secs, weights, 0).percent).toBe(0);
  });
  it('summarizes document readiness using inherited master status', () => {
    const s = summarizeDocs([
      { doc_key: 'cv', name: 'CV', required: 1, required_for: 'Submission', status: null, master_status: 'Ready' },
      { doc_key: 'sop', name: 'SOP', required: 1, required_for: 'Submission', status: 'Preparing', master_status: 'Ready' },
      { doc_key: 'final', name: 'Final degree', required: 1, required_for: 'After admission', status: null, master_status: 'Not Available' },
    ]);
    expect(s).toMatchObject({ required: 2, ready: 1, pending: 1, complete: false, missing: ['SOP'] });
  });
});

describe('normalization & classification', () => {
  it('normalizes university names for de-duplication', () => {
    expect(normalizeUniversityName('The University of Edinburgh')).toBe(normalizeUniversityName('University of Edinburgh'));
    expect(normalizeUniversityName('Univ. of Toronto')).toBe('university toronto');
    expect(normalizeUniversityName('Technical University of Munich (TUM)')).toBe('technical university munich');
  });
  it('normalizes program names', () => {
    expect(normalizeProgramName('MSc in Data Science')).toBe(normalizeProgramName('Master of Science in Data Science'));
    expect(normalizeProgramName('MS Computer Science (Full-time)')).toBe('computer science');
  });
  it('does not classify standalone degrees as integrated Masters + PhD', () => {
    expect(classifyDegreeType('PhD in Computer Science')).toBe('Direct-entry PhD');
    expect(classifyDegreeType('MSc Artificial Intelligence')).toBe('MSc');
    expect(classifyDegreeType('MS in Computer Science')).toBe('MS');
    expect(classifyDegreeType('Master of Engineering in ECE')).toBe('MEng');
    expect(classifyDegreeType('Integrated MS-PhD in Machine Learning')).toBe('Integrated Masters + PhD');
    expect(classifyDegreeType('MS/PhD in Computer Science')).toBe('Integrated Masters + PhD');
    expect(classifyDegreeType('MRes leading to PhD in Data Science')).toBe('Masters leading to PhD');
    expect(classifyDegreeType('Business Analytics MBA')).toBe('MBA');
  });
  it('recognises official sources by domain', () => {
    expect(isOfficialUrl('https://grad.cs.example.edu/apply', 'https://www.example.edu')).toBe(true);
    expect(isOfficialUrl('https://www.ox.ac.uk/admissions', 'https://ox.ac.uk')).toBe(true);
    expect(isOfficialUrl('https://www.topuniversities.com/example', 'https://www.example.edu')).toBe(false);
  });
});

describe('automation safeguards', () => {
  it('classifies buttons and never allows submit/payment clicks', () => {
    expect(classifyButton('Submit application')).toBe('submit');
    expect(classifyButton('Pay application fee')).toBe('payment');
    expect(classifyButton('Save and continue')).toBe('next');
    expect(classifyButton('Save draft')).toBe('save');
    for (const mode of ['Assisted', 'Autofill', 'Controlled Automation']) {
      expect(isClickAllowed('submit', mode)).toBe(false);
      expect(isClickAllowed('payment', mode)).toBe(false);
    }
    expect(isClickAllowed('save', 'Controlled Automation')).toBe(true);
    expect(isClickAllowed('save', 'Autofill')).toBe(false);
  });
  it('detects declarations, CAPTCHA and MFA', () => {
    expect(isDeclaration('I declare that the information provided is accurate and complete.')).toBe(true);
    expect(isDeclaration('I agree to the Terms and Conditions')).toBe(true);
    expect(detectCaptcha('<div class="g-recaptcha" data-sitekey="x"></div>')).toBe(true);
    expect(detectMfa('Enter the verification code we sent to your email')).toBe(true);
  });
  it('only verifies submission with confirmation evidence', () => {
    expect(verifySubmission('Your application has been submitted successfully. Application reference number: ABC-12345').verified).toBe(true);
    expect(verifySubmission('Your application has been submitted successfully. Application reference number: ABC-12345').reference).toBe('ABC-12345');
    expect(verifySubmission('Review your application before submitting').verified).toBe(false);
  });
  it('plans fills from profile only and never writes essays, passwords, declarations or uploads', () => {
    const f = (o: Partial<FormField>): FormField => ({ selector: '#x', tag: 'input', type: 'text', name: '', id: '', label: '', placeholder: '', autocomplete: null, maxLength: null, required: false, value: '', ...o });
    const plan = planFill([
      f({ label: 'Email address', type: 'email' }), f({ label: 'Given name' }), f({ label: 'Password', type: 'password' }),
      f({ label: 'Why do you want to join?', tag: 'textarea' }), f({ label: 'Upload CV', type: 'file' }), f({ label: 'I declare the information is accurate', type: 'checkbox' }),
      f({ label: 'Phone' }), f({ label: 'Card number', autocomplete: 'cc-number' }),
    ], { full_name: 'Asha Kumar', email: 'a@example.com' });
    expect(plan.map((p) => p.action)).toEqual(['fill', 'fill', 'needs_user', 'needs_user', 'needs_user', 'blocked', 'needs_user', 'blocked']);
    expect(plan[1].value).toBe('Asha');
    expect(planFill([f({ label: 'Password', type: 'password' })], {}, { allowPassword: true, password: 'pw' })[0].action).toBe('fill');
    expect(needsPersonalAnswer('Describe a challenge', 'input', 2000)).toBe(true);
  });
  it('encrypts secrets and redacts logs', () => {
    const blob = encryptSecret('hunter2');
    expect(blob).not.toContain('hunter2');
    expect(decryptSecret(blob)).toBe('hunter2');
    expect(redact('password=hunter2 key sk-ant-abc123')).not.toMatch(/hunter2|abc123/);
  });
});

describe('page monitor parsing', () => {
  it('extracts text, intake mentions and dates', () => {
    const t = htmlToText('<html><script>x</script><p>Applications for <b>Fall 2028</b> open on 1 October 2027.</p><p>Spring intake 2028 is not offered.</p></html>');
    expect(t).toContain('Fall 2028');
    expect(findIntakeMentions(t).map((m) => `${m.season} ${m.year}`)).toEqual(['Fall 2028', 'Spring 2028']);
    expect(findDateMentions(t)).toContain('1 October 2027');
  });
});
