import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Download, Star, Save, GitCompare } from 'lucide-react';
import { api, download, money, qs, toast, useAction, useApi } from '../lib/api';
import { Badge, DeadlineChip, EligibilityBadge, Empty, PageHeader, Select, Spinner, StatusBadge, TierBadge, VerificationBadge } from '../components/ui';
import { AddToShortlist, CreateApplication, ProgramForm } from '../components/forms';
import { DEGREE_TYPES, ELIGIBILITY_STATUSES, PROGRAM_CATEGORIES } from '../../../shared/constants';

const SORTS = [
  ['tier', 'Tier'], ['ranking', 'University ranking'], ['eligibility', 'Eligibility'], ['deadline', 'Deadline'], ['tuition', 'Tuition'],
  ['name', 'Course name'], ['relevance', 'Relevance to my interests'], ['recent', 'Recently discovered'], ['updated', 'Recently updated'],
];

export default function Courses() {
  const [sp, setSp] = useSearchParams();
  const f = Object.fromEntries(sp.entries());
  const setF = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const { data, isLoading } = useApi<any[]>(['programs', f], `/programs${qs(f)}`);
  const { data: views } = useApi<any[]>(['views', 'courses'], '/saved-views?page=courses');
  const { data: unis } = useApi<any[]>(['unis-all'], '/universities?archived=all');
  const [add, setAdd] = useState(false);
  const [shortlistFor, setShortlistFor] = useState<any>(null);
  const [applyFor, setApplyFor] = useState<any>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const nav = useNavigate();
  const saveView = useAction((name: string) => api('/saved-views', { method: 'POST', body: { page: 'courses', name, filters: f } }), { success: 'View saved' });
  const delView = useAction((id: number) => api(`/saved-views/${id}`, { method: 'DELETE' }));
  const countries = [...new Set((unis ?? []).map((u) => u.country).filter(Boolean))].sort();
  const active = Object.keys(f).filter((k) => k !== 'sort').length;

  return (
    <div>
      <PageHeader title="Courses" subtitle="All Master's and Integrated Master's + PhD programs. Eligibility is computed live from your profile against recorded official requirements."
        actions={<>
          {selected.length >= 2 && <button className="btn-secondary" onClick={() => nav(`/shortlist?compare=${selected.join(',')}`)}><GitCompare size={14} />Compare {selected.length}</button>}
          <button className="btn-secondary" onClick={() => download(`/export/courses${qs({ ...f, format: 'xlsx' })}`)}><Download size={14} />Excel</button>
          <button className="btn-secondary" onClick={() => download(`/export/courses${qs(f)}`)}><Download size={14} />CSV</button>
          <button className="btn-primary" onClick={() => setAdd(true)}><Plus size={14} />Add course</button>
        </>} />

      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium text-slate-500">Saved views:</span>
        {(views ?? []).map((v) => (
          <span key={v.id} className="group inline-flex items-center">
            <button className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs hover:border-indigo-400" onClick={() => setSp(new URLSearchParams(v.filters_json), { replace: true })}>{v.name}</button>
            <button className="ml-0.5 hidden text-xs text-slate-400 group-hover:inline" onClick={() => delView.mutate(v.id)}>✕</button>
          </span>
        ))}
        {active > 0 && <button className="btn-ghost btn-sm" onClick={() => { const n = prompt('Name this view'); if (n) saveView.mutate(n); }}><Save size={12} />Save current view</button>}
      </div>
      <div className="card mb-3 grid grid-cols-2 gap-2 p-3 md:grid-cols-4 xl:grid-cols-8">
        <input className="input col-span-2" placeholder="Search course, university, country…" value={f.q ?? ''} onChange={(e) => setF('q', e.target.value)} />
        <Select value={f.tier} onChange={(v) => setF('tier', v)} placeholder="All tiers" options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} />
        <Select value={f.country} onChange={(v) => setF('country', v)} placeholder="All countries" options={countries} />
        <Select value={f.family} onChange={(v) => setF('family', v)} placeholder="All program types" options={[{ value: 'Masters', label: "Master's" }, { value: 'Integrated Masters + PhD', label: "Integrated Master's + PhD" }, { value: 'Doctoral', label: 'Direct-entry doctoral' }]} />
        <Select value={f.degree_type} onChange={(v) => setF('degree_type', v)} placeholder="Any degree" options={[...DEGREE_TYPES]} />
        <Select value={f.category} onChange={(v) => setF('category', v)} placeholder="Any category" options={[...PROGRAM_CATEGORIES]} />
        <Select value={f.season} onChange={(v) => setF('season', v)} placeholder="Spring & Fall" options={['Spring', 'Fall', 'Summer', 'Winter']} />
        <Select value={f.year} onChange={(v) => setF('year', v)} placeholder="Any year" options={['2026', '2027', '2028', '2029']} />
        <Select value={f.eligibility} onChange={(v) => setF('eligibility', v)} placeholder="Any eligibility" options={[...ELIGIBILITY_STATUSES]} />
        <Select value={f.shortlisted} onChange={(v) => setF('shortlisted', v)} placeholder="Shortlist: any" options={[{ value: '1', label: 'Shortlisted' }, { value: '0', label: 'Not shortlisted' }]} />
        <Select value={f.applied} onChange={(v) => setF('applied', v)} placeholder="Applied: any" options={[{ value: '1', label: 'Has application' }, { value: 'submitted', label: 'Submitted' }, { value: '0', label: 'Not applied' }]} />
        <Select value={f.feeWaiver} onChange={(v) => setF('feeWaiver', v)} placeholder="Fee waiver: any" options={[{ value: 'Yes', label: 'Fee waiver available' }, { value: 'No', label: 'No fee waiver' }, { value: 'Unknown', label: 'Unknown' }]} />
        <Select value={f.deadlineWithin} onChange={(v) => setF('deadlineWithin', v)} placeholder="Any deadline" options={[{ value: '14', label: 'Deadline ≤ 14 days' }, { value: '30', label: '≤ 30 days' }, { value: '60', label: '≤ 60 days' }]} />
        <Select value={f.origin} onChange={(v) => setF('origin', v)} placeholder="Any origin" options={[{ value: 'discovery', label: 'Discovered' }, { value: 'manual', label: 'Manual' }, { value: 'import', label: 'Imported' }]} />
        <Select value={f.sort ?? 'tier'} onChange={(v) => setF('sort', v)} options={SORTS.map(([value, label]) => ({ value, label: `Sort: ${label}` }))} />
        {active > 0 && <button className="btn-ghost" onClick={() => setSp(f.sort ? { sort: f.sort } : {}, { replace: true })}>Clear filters</button>}
      </div>

      {isLoading ? <Spinner /> : !data?.length ? (
        <div className="card"><Empty title="No courses match">Add courses manually, import a spreadsheet, or run discovery.</Empty></div>
      ) : (
        <div className="card overflow-x-auto">
          <div className="border-b border-slate-100 px-3 py-1.5 text-xs text-slate-500">{data.length} course{data.length === 1 ? '' : 's'}{selected.length ? ` · ${selected.length} selected for comparison` : ' · tick rows to compare'}</div>
          <table className="w-full">
            <thead className="border-b border-slate-200 bg-slate-50"><tr>
              <th className="th w-6"></th>
              {['Course', 'University', 'Tier', 'Country', 'Degree', 'Intakes', 'Eligibility', 'Tuition', 'App fee', 'Fee waiver', 'Next deadline', 'Application', ''].map((h) => <th key={h} className="th">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="td"><input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => { if (e.target.checked && selected.length >= 6) return toast('Compare up to 6 courses', 'error'); setSelected(e.target.checked ? [...selected, p.id] : selected.filter((x) => x !== p.id)); }} /></td>
                  <td className="td min-w-[220px]">
                    <Link to={`/courses/${p.id}`} className="link font-medium">{p.name}</Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-slate-500">{p.category}{p.origin === 'discovery' && <Badge color="indigo">discovered</Badge>}<VerificationBadge status={p.verification_status} />{!p.requirements_recorded && <Badge color="amber">no requirements</Badge>}</div>
                  </td>
                  <td className="td"><Link to={`/universities/${p.university_id}`} className="hover:underline">{p.university_name}</Link>{p.best_rank && <div className="text-xs text-slate-400">#{p.best_rank}</div>}</td>
                  <td className="td"><TierBadge tier={p.tier} /></td>
                  <td className="td">{p.country ?? '—'}</td>
                  <td className="td"><Badge color={p.program_family === 'Integrated Masters + PhD' ? 'violet' : 'slate'}>{p.degree_type}</Badge></td>
                  <td className="td"><div className="flex max-w-[180px] flex-wrap gap-1">{p.intakes.map((i: any) => <Badge key={i.id} color={i.status === 'Not Offered' ? 'red' : i.status === 'Deadline Passed' || i.status === 'Closed' ? 'slate' : i.season === 'Spring' ? 'green' : 'indigo'} title={`${i.status}${i.deadline ? ` · deadline ${i.deadline}` : ''}`}>{i.label}{i.status === 'Not Offered' ? ' ✕' : i.status === 'Expected' ? ' ?' : ''}</Badge>)}{!p.intakes.length && <span className="text-xs text-slate-400">none</span>}</div></td>
                  <td className="td"><EligibilityBadge status={p.eligibility.status} score={p.eligibility.score} /></td>
                  <td className="td whitespace-nowrap">{money(p.tuition_amount, p.tuition_currency)}</td>
                  <td className="td whitespace-nowrap">{money(p.application_fee, p.application_fee_currency)}</td>
                  <td className="td">{p.fee_waiver_available ? <Badge color={p.fee_waiver_available === 'Yes' ? 'green' : p.fee_waiver_available === 'No' ? 'slate' : 'amber'}>{p.fee_waiver_available}</Badge> : '—'}</td>
                  <td className="td"><DeadlineChip date={p.next_deadline} kind={p.next_deadline_kind} />{p.next_deadline_intake && <div className="text-[11px] text-slate-400">{p.next_deadline_intake}</div>}</td>
                  <td className="td">{p.applications.length ? p.applications.map((a: any) => <Link key={a.id} to={`/applications/${a.id}`}><StatusBadge status={a.status} /></Link>) : <span className="text-xs text-slate-400">Not applied</span>}</td>
                  <td className="td whitespace-nowrap text-right">
                    <button className={`btn-ghost btn-sm ${p.shortlisted ? 'text-amber-500' : ''}`} title={p.shortlisted ? `Shortlisted (${p.shortlist?.priority})` : 'Add to shortlist'} onClick={() => setShortlistFor(p)}><Star size={13} fill={p.shortlisted ? 'currentColor' : 'none'} /></button>
                    <button className="btn-ghost btn-sm" onClick={() => setApplyFor(p)}>Apply</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ProgramForm open={add} onClose={() => setAdd(false)} universityId={f.university_id ? Number(f.university_id) : undefined} />
      <AddToShortlist open={!!shortlistFor} onClose={() => setShortlistFor(null)} program={shortlistFor} />
      <CreateApplication open={!!applyFor} onClose={() => setApplyFor(null)} program={applyFor} />
    </div>
  );
}
