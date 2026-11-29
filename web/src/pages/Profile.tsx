import { useEffect, useState } from 'react';
import { Save, Plus, Trash2 } from 'lucide-react';
import { api, useAction, useApi, fmtDateTime } from '../lib/api';
import { Callout, Card, Field, ListInput, PageHeader, Select, Spinner } from '../components/ui';

type Obj = Record<string, any>;

export default function Profile() {
  const { data } = useApi<any>(['profile'], '/profile');
  const [o, setO] = useState<Obj | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (data && !dirty) setO(data.profile); }, [data]);
  const save = useAction((b: Obj) => api('/profile', { method: 'PUT', body: b }), { success: 'Profile saved – eligibility recalculated for all courses', onSuccess: () => setDirty(false) });
  if (!o) return <Spinner />;
  const up = (k: string, v: any) => { setO({ ...o, [k]: v }); setDirty(true); };
  const t = (k: string, label: string, opts: { type?: string; hint?: string; placeholder?: string; span?: boolean } = {}) => (
    <Field label={label} hint={opts.hint} className={opts.span ? 'md:col-span-2' : ''}>
      <input className="input" type={opts.type ?? 'text'} placeholder={opts.placeholder} value={o[k] ?? ''} onChange={(e) => up(k, opts.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />
    </Field>
  );
  const ta = (k: string, label: string, rows = 3) => <Field label={label} className="md:col-span-2"><textarea className="input" rows={rows} value={o[k] ?? ''} onChange={(e) => up(k, e.target.value)} /></Field>;
  const list = (k: string, label: string, placeholder?: string) => <Field label={label} className="md:col-span-2"><ListInput value={o[k]} onChange={(v) => up(k, v)} placeholder={placeholder} rows={3} /></Field>;
  const c = data.completeness;
  const body = { ...o };
  delete body.id; delete body.updated_at;

  return (
    <div>
      <PageHeader title="Applicant profile" subtitle={`Reusable information for eligibility checks and application autofill. Last saved ${fmtDateTime(o.updated_at)}.`}
        actions={<button className="btn-primary" disabled={!dirty || save.isPending} onClick={() => save.mutate(body)}><Save size={14} />{dirty ? 'Save profile' : 'Saved'}</button>} />
      {(c.missingCore.length > 0 || c.missingUseful.length > 0) && (
        <Callout kind={c.missingCore.length ? 'danger' : 'warn'} className="mb-4">
          {c.missingCore.length > 0 && <div><b>Required for eligibility:</b> {c.missingCore.join(', ')}</div>}
          {c.missingUseful.length > 0 && <div><b>Incomplete:</b> {c.missingUseful.join(', ')}. Nothing is assumed – programs needing these show “missing information”.</div>}
        </Callout>
      )}
      <Callout className="mb-4">This data stays in your local database. It is never sent to an AI provider by discovery. Autofill only uses values you entered here; empty fields are left for you.</Callout>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Personal">
          <div className="grid gap-3 md:grid-cols-2">
            {t('full_name', 'Full name')}{t('email', 'Email', { type: 'email' })}{t('phone', 'Phone number')}{t('date_of_birth', 'Date of birth', { type: 'date' })}
            {t('nationality', 'Nationality')}{t('country_of_residence', 'Country of residence')}
            {t('passport_number', 'Passport number (optional)')}{t('passport_expiry', 'Passport expiry (optional)', { type: 'date' })}
            {t('passport_issuing_country', 'Passport issuing country (optional)')}
            {ta('current_address', 'Current address', 2)}
          </div>
        </Card>
        <Card title="Education">
          <div className="grid gap-3 md:grid-cols-2">
            {t('degree', "Bachelor's degree", { placeholder: 'B.Tech' })}{t('degree_discipline', 'Degree discipline')}
            {t('degree_university', 'University / college', { span: true })}
            {t('degree_duration_years', 'Degree duration (years)', { type: 'number' })}{t('graduation_date', 'Graduation (YYYY-MM or YYYY-MM-DD)')}
            <Field label="Graduation status"><Select value={o.graduation_status} onChange={(v) => up('graduation_status', v || null)} placeholder="—" options={['Expected', 'Completed – results awaited', 'Completed – degree awarded']} /></Field>
            {t('medium_of_instruction', 'Medium of instruction')}
            {t('cgpa', 'CGPA', { type: 'number' })}{t('cgpa_scale', 'CGPA scale', { type: 'number' })}
            {t('degree_percentage_equivalent', 'Official percentage equivalent', { type: 'number', hint: 'Only if your university issues an official conversion' })}
            {t('gpa_4_scale', 'Evaluated GPA (4.0 scale)', { type: 'number', hint: 'Only from a credential evaluation (e.g. WES)' })}
            {t('class10_board', 'Class 10 board')}{t('class10_percent', 'Class 10 %', { type: 'number' })}
            {t('class12_board', 'Class 12 board')}{t('class12_percent', 'Class 12 %', { type: 'number' })}
            {list('academic_subjects_json', 'Academic subjects / key courses', 'Mathematics, Statistics, Programming in Python, Data Structures, Machine Learning…')}
          </div>
        </Card>
        <Card title="English & standardized tests">
          <div className="grid gap-3 md:grid-cols-2">
            {t('ielts_overall', 'IELTS overall', { type: 'number' })}{t('toefl_total', 'TOEFL iBT total', { type: 'number' })}
            {t('pte_overall', 'PTE overall', { type: 'number' })}{t('duolingo_score', 'Duolingo', { type: 'number' })}
            {t('gre_total', 'GRE total', { type: 'number' })}{t('gre_quant', 'GRE Quant', { type: 'number' })}
            {t('gre_verbal', 'GRE Verbal', { type: 'number' })}{t('gre_awa', 'GRE AWA', { type: 'number' })}
            {t('gmat_total', 'GMAT total', { type: 'number' })}
          </div>
          <RowsEditor label="Test details (dates, section scores)" value={o.english_tests_json} onChange={(v) => up('english_tests_json', v)} fields={[['test', 'Test'], ['overall', 'Overall'], ['date', 'Date'], ['sections', 'Sections (L/R/W/S)']]} />
        </Card>
        <Card title="Experience">
          <div className="grid gap-3 md:grid-cols-2">
            {t('work_experience_months', 'Total work experience (months)', { type: 'number', hint: 'Enter 0 if none – empty means “unknown”' })}
            {ta('professional_experience', 'Professional experience summary', 2)}
          </div>
          <RowsEditor label="Work experience" value={o.work_experience_json} onChange={(v) => up('work_experience_json', v)} fields={[['organization', 'Organization'], ['role', 'Role'], ['start', 'Start'], ['end', 'End'], ['description', 'Description']]} />
          <RowsEditor label="Internships" value={o.internships_json} onChange={(v) => up('internships_json', v)} fields={[['organization', 'Organization'], ['role', 'Role'], ['start', 'Start'], ['end', 'End'], ['description', 'Description']]} />
          <RowsEditor label="Research experience" value={o.research_experience_json} onChange={(v) => up('research_experience_json', v)} fields={[['title', 'Project'], ['institution', 'Institution'], ['period', 'Period'], ['description', 'Description']]} />
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {list('skills_json', 'Skills')}
            {list('certifications_json', 'Certifications')}
            {list('publications_json', 'Publications')}
          </div>
        </Card>
        <Card title="Goals & preferences">
          <div className="grid gap-3 md:grid-cols-2">
            {list('academic_interests_json', 'Academic interests (used for course relevance)')}
            {list('career_goals_json', 'Career goals')}
            {list('preferred_countries_json', 'Preferred countries (default discovery scope)')}
            {list('preferred_universities_json', 'Preferred universities')}
            {t('budget_amount', 'Budget (total)', { type: 'number' })}{t('budget_currency', 'Budget currency')}
            <Field label="Scholarship requirement"><Select value={o.scholarship_required} onChange={(v) => up('scholarship_required', v || null)} placeholder="—" options={['Not needed', 'Preferred', 'Required', 'Full funding required']} /></Field>
            {t('preferred_intake', 'Preferred intake', { placeholder: 'Fall 2027' })}
          </div>
        </Card>
        <Card title="Statement of purpose profile & other">
          <Callout kind="info" className="mb-3">Notes for your own SOP writing. The automation agent never writes SOPs or essays for you.</Callout>
          <div className="grid gap-3 md:grid-cols-2">{ta('sop_profile', 'SOP profile / key themes', 5)}{ta('other_information', 'Other information relevant to applications', 3)}</div>
        </Card>
      </div>
      {dirty && <div className="sticky bottom-4 mt-4 flex justify-end"><button className="btn-primary shadow-lg" onClick={() => save.mutate(body)}><Save size={14} />Save profile</button></div>}
    </div>
  );
}

function RowsEditor({ label, value, onChange, fields }: { label: string; value: any[]; onChange: (v: any[]) => void; fields: [string, string][] }) {
  const rows: Obj[] = Array.isArray(value) ? value.map((r) => (typeof r === 'string' ? { [fields[0][0]]: r } : r)) : [];
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center justify-between"><span className="label">{label}</span><button className="btn-ghost btn-sm" onClick={() => onChange([...rows, {}])}><Plus size={12} />Add</button></div>
      {!rows.length && <div className="text-xs text-slate-400">None recorded.</div>}
      {rows.map((r, i) => (
        <div key={i} className="mb-1.5 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${fields.length}, minmax(0,1fr)) auto` }}>
          {fields.map(([k, l]) => <input key={k} className="input text-xs" placeholder={l} value={r[k] ?? ''} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />)}
          <button className="btn-ghost btn-sm" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 size={12} /></button>
        </div>
      ))}
    </div>
  );
}
