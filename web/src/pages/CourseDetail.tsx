import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, XCircle, HelpCircle, AlertCircle, Info, Pencil, Plus, Star, Trash2, Archive, ShieldCheck } from 'lucide-react';
import { api, fmtDate, fmtDateTime, money, useAction, useApi } from '../lib/api';
import { Badge, Callout, Card, DeadlineChip, EligibilityBadge, Empty, ExtLink, Field, ListInput, Modal, PageHeader, Select, Spinner, Stat, StatusBadge, Tabs, TierBadge, VerificationBadge, clsx } from '../components/ui';
import { AddToShortlist, ConfirmButton, CreateApplication, IntakeForm, ProgramForm } from '../components/forms';
import { DEADLINE_KINDS, VERIFICATION_STATUSES } from '../../../shared/constants';

const OUTCOME: Record<string, { icon: any; cls: string; label: string }> = {
  met: { icon: CheckCircle2, cls: 'text-emerald-600', label: 'Met' },
  not_met: { icon: XCircle, cls: 'text-rose-600', label: 'Not met' },
  missing: { icon: HelpCircle, cls: 'text-amber-600', label: 'Missing information' },
  manual: { icon: AlertCircle, cls: 'text-sky-600', label: 'Requires manual verification' },
  info: { icon: Info, cls: 'text-slate-400', label: 'Info' },
};

export function EligibilityPanel({ e }: { e: any }) {
  if (!e) return null;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <EligibilityBadge status={e.status} />
        <span className="text-sm text-slate-600">Match score <b>{e.score}%</b></span>
        <span className="text-sm text-slate-600">Relevance to your interests <b>{e.relevance}%</b></span>
      </div>
      <p className="mb-3 text-sm text-slate-700">{e.explanation}</p>
      {e.checks.length > 0 && (
        <table className="mb-3 w-full text-sm">
          <thead><tr className="border-b"><th className="th">Requirement</th><th className="th">Program asks</th><th className="th">Result</th><th className="th">Why</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {e.checks.map((c: any) => {
              const o = OUTCOME[c.outcome];
              return (
                <tr key={c.key}>
                  <td className="td font-medium">{c.label}{c.mandatory ? '' : <span className="ml-1 text-[11px] font-normal text-slate-400">(not mandatory)</span>}</td>
                  <td className="td text-slate-600">{c.requirement}</td>
                  <td className={clsx('td whitespace-nowrap', o.cls)}><span className="inline-flex items-center gap-1"><o.icon size={14} />{o.label}</span></td>
                  <td className="td text-slate-600">{c.detail}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {e.warnings.map((w: string, i: number) => <Callout key={i} kind="warn" className="mb-2">{w}</Callout>)}
      {e.nextSteps.length > 0 && (
        <div className="rounded-lg bg-slate-50 p-3 text-sm"><div className="mb-1 font-medium">Suggested next steps</div><ul className="list-disc space-y-0.5 pl-5 text-slate-700">{e.nextSteps.map((s: string, i: number) => <li key={i}>{s}</li>)}</ul></div>
      )}
    </div>
  );
}

export default function CourseDetail() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const { data: p, isLoading } = useApi<any>(['program', id], `/programs/${id}`);
  const [tab, setTab] = useState<string>(sp.get('tab') ?? 'overview');
  const [edit, setEdit] = useState(false);
  const [intakeForm, setIntakeForm] = useState<any>(null);
  const [dlFor, setDlFor] = useState<any>(null);
  const [shortlist, setShortlist] = useState(false);
  const [apply, setApply] = useState<number | null | false>(false);
  const [srcForm, setSrcForm] = useState<any>(null);
  const delIntake = useAction((iid: number) => api(`/intakes/${iid}`, { method: 'DELETE' }), { success: 'Intake removed' });
  const delDl = useAction((did: number) => api(`/deadlines/${did}`, { method: 'DELETE' }), { success: 'Date removed' });
  const addDl = useAction((b: any) => api(`/intakes/${b.intake_id}/deadlines`, { method: 'POST', body: b }), { success: 'Date added', onSuccess: () => setDlFor(null) });
  const archive = useAction(() => api(`/programs/${id}/archive`, { method: 'POST', body: { archived: !p.archived } }), { success: 'Updated' });
  const verify = useAction((b: any) => api('/verify', { method: 'POST', body: b }), { success: 'Verification recorded' });
  const accept = useAction((pid: number) => api(`/pending-changes/${pid}/accept`, { method: 'POST' }), { success: 'Change applied' });
  const reject = useAction((pid: number) => api(`/pending-changes/${pid}/reject`, { method: 'POST' }), { success: 'Change rejected' });
  const addSrc = useAction((b: any) => api('/sources', { method: 'POST', body: b }), { success: 'Source added', onSuccess: () => setSrcForm(null) });
  const delSrc = useAction((sid: number) => api(`/sources/${sid}`, { method: 'DELETE' }));
  if (isLoading || !p) return <Spinner />;

  return (
    <div>
      <div className="mb-2 text-sm"><Link to="/courses" className="link">← Courses</Link> · <Link to={`/universities/${p.university_id}`} className="link">{p.university_name}</Link></div>
      <PageHeader title={p.name}
        subtitle={<span className="flex flex-wrap items-center gap-2"><TierBadge tier={p.tier} />{p.university_name} · {p.country}<Badge color={p.program_family === 'Integrated Masters + PhD' ? 'violet' : 'slate'}>{p.degree_type}</Badge><VerificationBadge status={p.verification_status} />{p.archived ? <Badge>Archived</Badge> : null}</span>}
        actions={<>
          <button className="btn-secondary" onClick={() => setShortlist(true)}><Star size={14} />{p.shortlist.length ? `Shortlisted (${p.shortlist.map((s: any) => s.priority).join(', ')})` : 'Shortlist'}</button>
          <button className="btn-secondary" onClick={() => archive.mutate(undefined)}><Archive size={14} />{p.archived ? 'Unarchive' : 'Archive'}</button>
          <button className="btn-secondary" onClick={() => setEdit(true)}><Pencil size={14} />Edit</button>
          <button className="btn-primary" onClick={() => setApply(null)}>Start application</button>
        </>} />
      {p.pending.length > 0 && <Callout kind="warn" className="mb-4">{p.pending.length} detected change(s) are waiting for your review. <button className="link" onClick={() => setTab('sources')}>Review →</button></Callout>}
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'overview', label: 'Overview' }, { key: 'eligibility', label: <span>Eligibility & requirements <EligibilityBadge status={p.eligibility.status} /></span> },
        { key: 'intakes', label: `Intakes & deadlines (${p.intakes.length})` }, { key: 'sources', label: `Sources & history${p.pending.length ? ` (${p.pending.length} pending)` : ''}` },
      ]} />

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Program details" className="lg:col-span-2">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              <Stat label="Official title" value={p.official_title} />
              <Stat label="Category" value={p.category} />
              <Stat label="Department / School" value={[p.department, p.school].filter(Boolean).join(' · ') || '—'} />
              <Stat label="Campus / mode" value={[p.campus, p.study_mode, p.attendance].filter(Boolean).join(' · ') || '—'} />
              <Stat label="Duration" value={p.duration_months ? `${p.duration_months} months` : '—'} />
              <Stat label="Start / end" value={`${fmtDate(p.start_date)} – ${fmtDate(p.end_date)}`} />
              <Stat label="Tuition" value={`${money(p.tuition_amount, p.tuition_currency)} ${p.tuition_period ?? ''}`} />
              <Stat label="Application fee" value={money(p.application_fee, p.application_fee_currency)} />
              <Stat label="Fee waiver" value={p.fee_waiver_available ? `${p.fee_waiver_available}${p.fee_waiver_eligibility ? ` – ${p.fee_waiver_eligibility}` : ''}` : '—'} />
              <Stat label="Fee waiver process / deadline" value={[p.fee_waiver_process, p.fee_waiver_deadline && fmtDate(p.fee_waiver_deadline)].filter(Boolean).join(' · ') || '—'} />
              <Stat label="Scholarships" value={p.scholarship_options} />
              <Stat label="Funding" value={[p.funding_options, p.funding_deadline && `deadline ${fmtDate(p.funding_deadline)}`].filter(Boolean).join(' · ') || '—'} />
              <Stat label="Assistantships" value={[p.graduate_assistantships && 'GA', p.teaching_assistantships && 'TA', p.research_assistantships && 'RA'].filter(Boolean).join(', ') || '—'} />
              <Stat label="Data confidence" value={p.data_confidence} />
              <Stat label="Last checked / verified" value={`${fmtDateTime(p.last_checked_at)} / ${fmtDateTime(p.last_verified_at)}`} />
            </div>
            {p.career_outcomes && <div className="mt-4 text-sm"><div className="label">Career outcomes</div>{p.career_outcomes}</div>}
            {p.notes && <div className="mt-3 whitespace-pre-wrap text-sm"><div className="label">Notes</div>{p.notes}</div>}
            {p.research_notes && <div className="mt-3 whitespace-pre-wrap text-sm"><div className="label">Research notes</div>{p.research_notes}</div>}
          </Card>
          <div className="space-y-4">
            <Card title="Links">
              <div className="space-y-2 text-sm">
                <div><div className="label">Program page</div><ExtLink href={p.program_url} /></div>
                <div><div className="label">Admissions</div><ExtLink href={p.admissions_url} /></div>
                <div><div className="label">Application portal</div><ExtLink href={p.portal_url} /></div>
                <div><div className="label">Source</div><ExtLink href={p.source_url} /> {p.source_is_official ? <Badge color="green">official</Badge> : null}</div>
              </div>
            </Card>
            <Card title="Applications">
              {!p.applications.length ? <div className="text-sm text-slate-500">Not applied yet.</div> : p.applications.map((a: any) => <div key={a.id} className="flex items-center justify-between py-1 text-sm"><Link to={`/applications/${a.id}`} className="link">{a.season} {a.year}</Link><StatusBadge status={a.status} /></div>)}
            </Card>
            <Card title="Scholarships">
              {!p.scholarships.length ? <div className="text-sm text-slate-500">None recorded.</div> : p.scholarships.map((s: any) => <div key={s.id} className="py-1 text-sm"><b>{s.name}</b> {s.amount} {s.deadline && <DeadlineChip date={s.deadline} />}</div>)}
            </Card>
          </div>
        </div>
      )}

      {tab === 'eligibility' && (
        <div className="grid gap-4 xl:grid-cols-5">
          <Card title="Eligibility assessment" className="xl:col-span-3"><EligibilityPanel e={p.eligibility} /></Card>
          <RequirementsEditor programId={p.id} req={p.requirements} />
        </div>
      )}

      {tab === 'intakes' && (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <Callout className="flex-1">Each intake (e.g. Fall 2027, Spring 2028) is a separate record – availability in one season never implies the other.</Callout>
            <button className="btn-primary ml-3" onClick={() => setIntakeForm({})}><Plus size={14} />Add intake</button>
          </div>
          {!p.intakes.length ? <div className="card"><Empty title="No intakes recorded">Add the admission cycles you know about from the official page.</Empty></div> : (
            <div className="grid gap-3 md:grid-cols-2">
              {p.intakes.map((i: any) => (
                <div key={i.id} className={clsx('card p-4', i.status === 'Not Offered' && 'opacity-70')}>
                  <div className="mb-2 flex items-center gap-2">
                    <span className={clsx('rounded-md px-2 py-0.5 text-sm font-semibold', i.season === 'Spring' ? 'bg-emerald-100 text-emerald-800' : i.season === 'Fall' ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100')}>{i.season} {i.year}</span>
                    <StatusBadge status={i.status} />
                    {i.rolling_admissions ? <Badge>Rolling</Badge> : null}
                    {i.is_confirmed ? <Badge color="green">Confirmed</Badge> : <Badge color="amber">Not confirmed</Badge>}
                    <VerificationBadge status={i.verification_status} />
                    <div className="ml-auto flex">
                      <button className="btn-ghost btn-sm" title="Mark verified today" onClick={() => verify.mutate({ entity_type: 'intake', entity_id: i.id, verification_status: 'Officially Verified' })}><ShieldCheck size={13} /></button>
                      <button className="btn-ghost btn-sm" onClick={() => setIntakeForm(i)}><Pencil size={13} /></button>
                      <ConfirmButton className="btn-ghost btn-sm" label={<Trash2 size={13} />} confirmText={`Delete ${i.season} ${i.year}? (Intakes with applications can't be deleted – mark them Not Offered instead.)`} onConfirm={() => delIntake.mutate(i.id)} />
                    </div>
                  </div>
                  <table className="w-full text-sm">
                    <tbody>
                      {i.deadlines.map((d: any) => (
                        <tr key={d.id} className="border-t border-slate-100"><td className="py-1 text-slate-600">{d.kind}{d.label ? ` (${d.label})` : ''}</td><td className="py-1"><DeadlineChip date={d.date} /></td><td className="py-1"><VerificationBadge status={d.verification_status} /></td><td className="py-1 text-right"><button className="btn-ghost btn-sm" onClick={() => delDl.mutate(d.id)}><Trash2 size={12} /></button></td></tr>
                      ))}
                    </tbody>
                  </table>
                  {!i.deadlines.length && <div className="text-xs text-slate-400">No dates recorded.</div>}
                  <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                    <button className="link" onClick={() => setDlFor({ intake_id: i.id, kind: 'Application deadline', date: '', verification_status: 'Unverified' })}>+ Add date</button>
                    <span>{i.source_url ? <ExtLink href={i.source_url}>source</ExtLink> : 'no source'} · verified {fmtDate(i.last_verified_at)}</span>
                  </div>
                  {i.status !== 'Not Offered' && !p.applications.some((a: any) => a.intake_id === i.id) && <button className="btn-secondary btn-sm mt-2" onClick={() => setApply(i.id)}>Apply for {i.season} {i.year}</button>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'sources' && (
        <div className="space-y-4">
          {p.pending.length > 0 && (
            <Card title="Detected changes awaiting review" bodyClass="p-0">
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr>{['What', 'Current', 'Proposed', 'Source', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {p.pending.map((c: any) => (
                    <tr key={c.id} className={c.status === 'Conflict' ? 'bg-rose-50/50' : ''}>
                      <td className="td">{c.entity_type} · {c.field.replace(/_json$/, '')} {c.status === 'Conflict' && <Badge color="red">Conflicting sources</Badge>}</td>
                      <td className="td">{c.current_value ?? '∅'}{c.current_source_url && <div><ExtLink href={c.current_source_url}>current source</ExtLink></div>}</td>
                      <td className="td font-medium">{c.proposed_value ?? '∅'}</td>
                      <td className="td"><ExtLink href={c.source_url}>{c.source_is_official ? 'official' : 'secondary'}</ExtLink></td>
                      <td className="td whitespace-nowrap"><button className="btn-primary btn-sm" onClick={() => accept.mutate(c.id)}>Accept</button> <button className="btn-secondary btn-sm" onClick={() => reject.mutate(c.id)}>Reject</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          <Card title="Sources" actions={<button className="btn-ghost btn-sm" onClick={() => setSrcForm({ entity_type: 'program', entity_id: p.id, source_type: 'Official program page', is_official: true })}>+ Add source</button>} bodyClass="p-0">
            {!p.sources.length ? <Empty title="No sources recorded">Add the official page you used. Discovery monitors official sources for changes.</Empty> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr>{['URL', 'Type', 'Official', 'Status', 'Discovered', 'Last checked', 'Last verified', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {p.sources.map((s: any) => (
                    <tr key={s.id}>
                      <td className="td max-w-xs"><ExtLink href={s.url} /></td><td className="td">{s.source_type}</td><td className="td">{s.is_official ? <Badge color="green">Yes</Badge> : <Badge>No</Badge>}</td>
                      <td className="td"><VerificationBadge status={s.verification_status} /><div className="text-[11px] text-slate-400">{s.last_check_status}</div></td>
                      <td className="td text-xs">{fmtDateTime(s.discovered_at)}</td><td className="td text-xs">{fmtDateTime(s.last_checked_at)}</td><td className="td text-xs">{fmtDateTime(s.last_verified_at)}</td>
                      <td className="td"><button className="btn-ghost btn-sm" onClick={() => delSrc.mutate(s.id)}><Trash2 size={12} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Change history" bodyClass="p-0">
            {!p.history.length ? <Empty title="No changes recorded" /> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr>{['When', 'What', 'From', 'To', 'Kind', 'By', 'Source'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {p.history.map((h: any) => (
                    <tr key={h.id}><td className="td whitespace-nowrap text-xs">{fmtDateTime(h.changed_at)}</td><td className="td">{h.entity_type} · {h.field}{h.note ? <div className="text-xs text-slate-400">{h.note}</div> : null}</td><td className="td text-rose-600">{h.old_value ?? '∅'}</td><td className="td text-emerald-700">{h.new_value ?? '∅'}</td><td className="td">{h.change_kind}</td><td className="td">{h.changed_by}</td><td className="td">{h.source_url ? <ExtLink href={h.source_url}>link</ExtLink> : '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      <ProgramForm open={edit} onClose={() => setEdit(false)} initial={p} />
      <IntakeForm open={!!intakeForm} onClose={() => setIntakeForm(null)} programId={p.id} initial={intakeForm?.id ? intakeForm : undefined} />
      <AddToShortlist open={shortlist} onClose={() => setShortlist(false)} program={p} />
      <CreateApplication open={apply !== false} onClose={() => setApply(false)} program={p} defaultIntakeId={apply || null} />
      <Modal open={!!dlFor} onClose={() => setDlFor(null)} title="Add date" footer={<button className="btn-primary" disabled={!dlFor?.date} onClick={() => addDl.mutate(dlFor)}>Save</button>}>
        {dlFor && <div className="grid grid-cols-2 gap-3">
          <Field label="Kind"><Select value={dlFor.kind} onChange={(v) => setDlFor({ ...dlFor, kind: v })} options={[...DEADLINE_KINDS]} /></Field>
          <Field label="Date"><input type="date" className="input" value={dlFor.date} onChange={(e) => setDlFor({ ...dlFor, date: e.target.value })} /></Field>
          <Field label="Label (optional, e.g. Round 2)"><input className="input" value={dlFor.label ?? ''} onChange={(e) => setDlFor({ ...dlFor, label: e.target.value })} /></Field>
          <Field label="Verification"><Select value={dlFor.verification_status} onChange={(v) => setDlFor({ ...dlFor, verification_status: v })} options={[...VERIFICATION_STATUSES]} /></Field>
          <Field label="Source URL" className="col-span-2"><input className="input" value={dlFor.source_url ?? ''} onChange={(e) => setDlFor({ ...dlFor, source_url: e.target.value })} /></Field>
        </div>}
      </Modal>
      <Modal open={!!srcForm} onClose={() => setSrcForm(null)} title="Add source" footer={<button className="btn-primary" disabled={!srcForm?.url} onClick={() => addSrc.mutate(srcForm)}>Save</button>}>
        {srcForm && <div className="space-y-3">
          <Field label="URL"><input className="input" value={srcForm.url ?? ''} onChange={(e) => setSrcForm({ ...srcForm, url: e.target.value })} /></Field>
          <Field label="Applies to"><Select value={srcForm.entity_type} onChange={(v) => setSrcForm({ ...srcForm, entity_type: v })} options={[{ value: 'program', label: 'Program' }, { value: 'requirements', label: 'Requirements' }]} /></Field>
          <Field label="Type"><Select value={srcForm.source_type} onChange={(v) => setSrcForm({ ...srcForm, source_type: v })} options={['Official program page', 'Official admissions page', 'Official graduate school', 'Official international admissions', 'Official scholarship page', 'Official application portal', 'Ranking', 'Directory', 'News', 'Other']} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!srcForm.is_official} onChange={(e) => setSrcForm({ ...srcForm, is_official: e.target.checked })} />Official university source</label>
          <Field label="Notes"><input className="input" value={srcForm.notes ?? ''} onChange={(e) => setSrcForm({ ...srcForm, notes: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

function RequirementsEditor({ programId, req }: { programId: number; req: any }) {
  const [o, setO] = useState<any>(req ?? {});
  useEffect(() => setO(req ?? {}), [JSON.stringify(req)]);
  const save = useAction((b: any) => api(`/programs/${programId}/requirements`, { method: 'PUT', body: b }), {
    success: (r: any) => (r.previous_status !== r.eligibility.status ? `Saved – eligibility changed: ${r.previous_status} → ${r.eligibility.status}` : 'Requirements saved'),
  });
  const n = (k: string, label: string, step = 'any') => <Field label={label}><input className="input" type="number" step={step} value={o[k] ?? ''} onChange={(e) => setO({ ...o, [k]: e.target.value === '' ? null : Number(e.target.value) })} /></Field>;
  const s = (k: string, label: string) => <Field label={label}><input className="input" value={o[k] ?? ''} onChange={(e) => setO({ ...o, [k]: e.target.value })} /></Field>;
  const lvl = (k: string, label: string, opts = ['Required', 'Recommended', 'Not required']) => <Field label={label}><Select value={o[k]} onChange={(v) => setO({ ...o, [k]: v || null })} placeholder="Not stated" options={opts} /></Field>;
  const chk = (k: string, label: string) => <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={!!o[k]} onChange={(e) => setO({ ...o, [k]: e.target.checked ? 1 : 0 })} />{label}</label>;
  const body = { ...o };
  delete body.program_id; delete body.updated_at;
  return (
    <Card title="Official requirements" className="xl:col-span-2" actions={<button className="btn-primary btn-sm" disabled={save.isPending} onClick={() => save.mutate(body)}>Save requirements</button>}>
      <Callout className="mb-3">Enter only what the <b>official</b> admissions page states. Leave unknown fields empty – the engine reports them as unverified instead of guessing.</Callout>
      <div className="grid grid-cols-2 gap-3">
        {s('min_degree', 'Minimum degree')}
        {n('min_degree_years', 'Min. bachelor duration (years)')}
        <Field label="Required disciplines (strict)" className="col-span-2"><ListInput value={o.required_disciplines_json} onChange={(v) => setO({ ...o, required_disciplines_json: v })} placeholder="One per line" /></Field>
        <Field label="Accepted disciplines" className="col-span-2" hint='Use "Any" if any discipline is accepted'><ListInput value={o.accepted_disciplines_json} onChange={(v) => setO({ ...o, accepted_disciplines_json: v })} placeholder="Computer Science, Engineering…" /></Field>
        {n('min_cgpa', 'Minimum CGPA')}
        {n('min_cgpa_scale', 'on scale of')}
        <div className="col-span-2">{chk('min_cgpa_strict', 'Minimum CGPA/percentage is a hard requirement (untick if it is "competitive/recommended")')}</div>
        {n('min_gpa_4', 'Minimum GPA (4.0 scale)')}
        {n('min_percentage', 'Minimum percentage')}
        {s('min_uk_class', 'UK classification (e.g. 2:1)')}
        {s('gpa_conversion_notes', 'GPA conversion notes')}
        {n('ielts_min', 'IELTS overall')}
        {n('ielts_min_band', 'IELTS min band')}
        {n('toefl_min', 'TOEFL iBT')}
        {n('pte_min', 'PTE')}
        {n('duolingo_min', 'Duolingo')}
        {s('english_requirement', 'Other English requirement')}
        <div className="col-span-2">{chk('english_waiver_moi', 'English test waived for English-medium degrees (MOI)')}</div>
        {lvl('gre_requirement', 'GRE', ['Required', 'Optional', 'Recommended', 'Not accepted', 'Not required'])}
        {n('gre_min', 'GRE minimum')}
        {lvl('gmat_requirement', 'GMAT', ['Required', 'Optional', 'Recommended', 'Not accepted', 'Not required'])}
        {n('gmat_min', 'GMAT minimum')}
        {n('work_experience_months_min', 'Work experience (months)', '1')}
        <div className="flex items-end pb-2">{chk('work_experience_strict', 'Work experience is mandatory')}</div>
        {lvl('math_requirement', 'Mathematics')}
        {lvl('stats_requirement', 'Statistics')}
        {lvl('programming_requirement', 'Programming')}
        {lvl('cs_requirement', 'Computer science')}
        {lvl('research_requirement', 'Research experience')}
        {s('required_credits', 'Required credits')}
        <Field label="Required subjects" className="col-span-2"><ListInput value={o.required_subjects_json} onChange={(v) => setO({ ...o, required_subjects_json: v })} /></Field>
        <Field label="Prerequisite courses" className="col-span-2"><ListInput value={o.prerequisite_courses_json} onChange={(v) => setO({ ...o, prerequisite_courses_json: v })} /></Field>
        <Field label="Required certifications" className="col-span-2"><ListInput value={o.required_certifications_json} onChange={(v) => setO({ ...o, required_certifications_json: v })} /></Field>
        <Field label="Required documents (added to new applications' checklist)" className="col-span-2"><ListInput value={o.required_documents_json} onChange={(v) => setO({ ...o, required_documents_json: v })} /></Field>
        <Field label="Additional conditions" className="col-span-2"><textarea className="input" rows={2} value={o.additional_conditions ?? ''} onChange={(e) => setO({ ...o, additional_conditions: e.target.value })} /></Field>
        <Field label="International / country-specific requirements" className="col-span-2"><textarea className="input" rows={2} value={o.international_requirements ?? ''} onChange={(e) => setO({ ...o, international_requirements: e.target.value })} /></Field>
        <div className="col-span-2">{chk('case_by_case', 'University evaluates case-by-case')}</div>
        <Field label="Eligibility notes" className="col-span-2"><textarea className="input" rows={2} value={o.eligibility_notes ?? ''} onChange={(e) => setO({ ...o, eligibility_notes: e.target.value })} /></Field>
        {s('source_url', 'Source URL')}
        <Field label="Verification"><Select value={o.verification_status ?? 'Unverified'} onChange={(v) => setO({ ...o, verification_status: v })} options={[...VERIFICATION_STATUSES]} /></Field>
      </div>
    </Card>
  );
}
