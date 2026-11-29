import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Download, LayoutGrid, Rows3, Archive, ArrowLeftRight, Sparkles, RefreshCw } from 'lucide-react';
import AddUniversities from '../components/AddUniversities';
import { ResearchBadge, ResearchBanner } from '../components/ResearchStatus';
import { api, download, qs, useAction, useApi, relTime } from '../lib/api';
import { DeadlineChip, Empty, PageHeader, Select, Spinner, TierBadge, VerificationBadge, Badge } from '../components/ui';
import { ProgramForm, UniversityForm } from '../components/forms';
import { PROGRAM_CATEGORIES } from '../../../shared/constants';

export default function Universities() {
  const [sp, setSp] = useSearchParams();
  const f = Object.fromEntries(sp.entries());
  const setF = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const { data, isLoading } = useApi<any[]>(['universities', f], `/universities${qs(f)}`, {
    refetchInterval: (q: any) => (q.state.data?.some((u: any) => u.research && ['queued', 'running'].includes(u.research.status)) ? 8000 : false),
  } as any);
  const [form, setForm] = useState<any>(null);
  const [addMany, setAddMany] = useState(false);
  const research = useAction((id: number) => api(`/universities/${id}/research`, { method: 'POST' }), { success: (r: any) => (r.aiConfigured ? 'Research started' : 'Queued – add the free research keys in Settings to start') });
  const [addCourseFor, setAddCourseFor] = useState<number | null>(null);
  const [view, setView] = useState<'table' | 'cards'>('table');
  const nav = useNavigate();
  const tier = useAction(({ id, tier }: any) => api(`/universities/${id}/tier`, { method: 'POST', body: { tier } }), { success: (r: any) => `${r.name} moved to Tier ${r.tier}` });
  const archive = useAction(({ id, archived }: any) => api(`/universities/${id}/archive`, { method: 'POST', body: { archived } }), { success: 'Updated' });
  const countries = [...new Set((data ?? []).map((u) => u.country).filter(Boolean))].sort();

  return (
    <div>
      <PageHeader title="Universities" subtitle="Tier 1 = priority, Tier 2 = strong alternatives. Both tiers have identical features; switching tier never loses data."
        actions={<>
          <button className="btn-secondary" onClick={() => download(`/export/universities${qs({ tier: f.tier, format: 'xlsx' })}`)}><Download size={14} />Excel</button>
          <button className="btn-secondary" onClick={() => download(`/export/universities${qs({ tier: f.tier })}`)}><Download size={14} />CSV</button>
          <button className="btn-secondary" onClick={() => setForm({})}><Plus size={14} />Add one with details</button>
          <button className="btn-primary" onClick={() => setAddMany(true)}><Sparkles size={14} />Add universities</button>
        </>} />
      <ResearchBanner />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
          {[['', 'All'], ['1', 'Tier 1'], ['2', 'Tier 2']].map(([v, l]) => <button key={v} onClick={() => setF('tier', v)} className={`rounded px-3 py-1 ${(f.tier ?? '') === v ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>{l}</button>)}
        </div>
        <input className="input w-56" placeholder="Search name, country, city…" value={f.q ?? ''} onChange={(e) => setF('q', e.target.value)} />
        <Select className="w-40" value={f.country} onChange={(v) => setF('country', v)} placeholder="All countries" options={countries} />
        <Select className="w-48" value={f.category} onChange={(v) => setF('category', v)} placeholder="Any program category" options={[...PROGRAM_CATEGORIES]} />
        <Select className="w-36" value={f.maxRank} onChange={(v) => setF('maxRank', v)} placeholder="Any ranking" options={['50', '100', '200', '500'].map((r) => ({ value: r, label: `Top ${r}` }))} />
        <Select className="w-40" value={f.eligible} onChange={(v) => setF('eligible', v)} placeholder="Eligibility: any" options={[{ value: '1', label: 'Has eligible programs' }]} />
        <Select className="w-32" value={f.spring || f.fall ? (f.spring ? 'spring' : 'fall') : ''} onChange={(v) => { const n = new URLSearchParams(sp); n.delete('spring'); n.delete('fall'); if (v) n.set(v, '1'); setSp(n, { replace: true }); }} placeholder="Any intake" options={[{ value: 'spring', label: 'Spring' }, { value: 'fall', label: 'Fall' }]} />
        <Select className="w-32" value={f.applied} onChange={(v) => setF('applied', v)} placeholder="Applied: any" options={[{ value: '1', label: 'Applied' }, { value: '0', label: 'Not applied' }]} />
        <Select className="w-32" value={f.archived} onChange={(v) => setF('archived', v)} placeholder="Active" options={[{ value: '1', label: 'Archived' }, { value: 'all', label: 'All' }]} />
        <div className="ml-auto inline-flex rounded-md border border-slate-300 bg-white p-0.5">
          <button className={`rounded p-1 ${view === 'table' ? 'bg-slate-100' : ''}`} onClick={() => setView('table')} title="Table"><Rows3 size={16} /></button>
          <button className={`rounded p-1 ${view === 'cards' ? 'bg-slate-100' : ''}`} onClick={() => setView('cards')} title="Cards"><LayoutGrid size={16} /></button>
        </div>
      </div>
      {isLoading ? <Spinner /> : !data?.length ? (
        <div className="card"><Empty title="No universities yet">Type your Tier 1 and Tier 2 university names or upload your Excel list – the portal researches the courses for you.<div className="mt-3"><button className="btn-primary" onClick={() => setAddMany(true)}><Sparkles size={14} />Add universities</button></div></Empty></div>
      ) : view === 'cards' ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.map((u) => (
            <div key={u.id} className="card cursor-pointer p-4 hover:border-indigo-300" onClick={() => nav(`/universities/${u.id}`)}>
              <div className="mb-2 flex items-start gap-2"><TierBadge tier={u.tier} /><div className="min-w-0 flex-1"><div className="truncate font-medium">{u.name}</div><div className="text-xs text-slate-500">{[u.city, u.country].filter(Boolean).join(', ')}{u.best_rank ? ` · #${u.best_rank}` : ''}</div></div></div>
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                <div><div className="text-lg font-semibold">{u.program_count}</div>programs</div>
                <div><div className="text-lg font-semibold text-emerald-600">{u.eligible_programs}</div>eligible</div>
                <div><div className="text-lg font-semibold">{u.applications_started}</div>started</div>
                <div><div className="text-lg font-semibold">{u.applications_submitted}</div>submitted</div>
              </div>
              <div className="mt-2 flex items-center justify-between text-xs"><span>Next: <DeadlineChip date={u.next_deadline} /></span><VerificationBadge status={u.verification_status} /></div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full">
            <thead className="border-b border-slate-200 bg-slate-50"><tr>
              {['University', 'Tier', 'Research', 'Country', 'City', 'Ranking', 'Programs', 'Eligible', 'Spring', 'Fall', 'Apps started', 'Submitted', 'Next deadline', 'Last researched', ''].map((h) => <th key={h} className="th">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="td"><button className="link text-left font-medium" onClick={() => nav(`/universities/${u.id}`)}>{u.name}</button>{u.origin === 'discovery' && <Badge color="indigo" className="ml-1">discovered</Badge>}{u.archived ? <Badge className="ml-1">archived</Badge> : null}</td>
                  <td className="td"><TierBadge tier={u.tier} /></td>
                  <td className="td"><ResearchBadge r={u.research} /></td>
                  <td className="td">{u.country ?? '—'}</td>
                  <td className="td">{u.city ?? '—'}</td>
                  <td className="td tabular-nums">{u.best_rank ? `#${u.best_rank}` : '—'}</td>
                  <td className="td tabular-nums">{u.program_count}</td>
                  <td className="td tabular-nums text-emerald-700">{u.eligible_programs}{u.potentially_eligible_programs ? <span className="text-amber-600"> +{u.potentially_eligible_programs}</span> : null}</td>
                  <td className="td tabular-nums">{u.spring_programs}</td>
                  <td className="td tabular-nums">{u.fall_programs}</td>
                  <td className="td tabular-nums">{u.applications_started}</td>
                  <td className="td tabular-nums">{u.applications_submitted}</td>
                  <td className="td"><DeadlineChip date={u.next_deadline} /></td>
                  <td className="td text-xs text-slate-500">{relTime(u.last_researched_at)}</td>
                  <td className="td whitespace-nowrap text-right">
                    <button className="btn-ghost btn-sm" title="Search the web again for this university's courses" disabled={u.research && ['queued', 'running'].includes(u.research.status)} onClick={() => research.mutate(u.id)}><RefreshCw size={12} />Research</button>
                    <button className="btn-ghost btn-sm" onClick={() => setForm(u)}>Edit</button>
                    <button className="btn-ghost btn-sm" title="Change tier" onClick={() => tier.mutate({ id: u.id, tier: u.tier === 1 ? 2 : 1 })}><ArrowLeftRight size={12} />T{u.tier === 1 ? 2 : 1}</button>
                    <button className="btn-ghost btn-sm" onClick={() => setAddCourseFor(u.id)}>+ Course</button>
                    <button className="btn-ghost btn-sm" onClick={() => nav(`/courses?university_id=${u.id}`)}>Shortlist/Apply</button>
                    <button className="btn-ghost btn-sm" title={u.archived ? 'Unarchive' : 'Archive'} onClick={() => archive.mutate({ id: u.id, archived: !u.archived })}><Archive size={12} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AddUniversities open={addMany} onClose={() => setAddMany(false)} />
      <UniversityForm open={!!form} onClose={() => setForm(null)} initial={form?.id ? form : undefined} />
      <ProgramForm open={!!addCourseFor} onClose={() => setAddCourseFor(null)} universityId={addCourseFor ?? undefined} />
    </div>
  );
}
