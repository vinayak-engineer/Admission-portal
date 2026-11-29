import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { GitCompare, Trash2, Download } from 'lucide-react';
import { api, download, money, useAction, useApi, toast } from '../lib/api';
import { Badge, Card, DeadlineChip, EligibilityBadge, Empty, PageHeader, Select, Spinner, StatusBadge, TierBadge, clsx } from '../components/ui';
import { CreateApplication } from '../components/forms';
import { SHORTLIST_PRIORITIES } from '../../../shared/constants';

const PRIORITY_COLOR: Record<string, string> = { Dream: 'violet', 'High Priority': 'indigo', Target: 'blue', Safe: 'green', Backup: 'slate', 'Research Further': 'amber' };

export default function Shortlist() {
  const [sp, setSp] = useSearchParams();
  const compare = sp.get('compare');
  const { data, isLoading } = useApi<any[]>(['shortlist'], '/shortlist');
  const [selected, setSelected] = useState<number[]>([]);
  const [applyFor, setApplyFor] = useState<any>(null);
  const upd = useAction(({ id, ...b }: any) => api(`/shortlist/${id}`, { method: 'PATCH', body: b }));
  const del = useAction((id: number) => api(`/shortlist/${id}`, { method: 'DELETE' }), { success: 'Removed from shortlist' });
  const openApply = async (programId: number, intakeId: number | null) => {
    try { const p = await api(`/programs/${programId}`); setApplyFor({ program: p, intakeId }); } catch (e: any) { toast(e.message, 'error'); }
  };

  if (compare) return <Compare ids={compare} onBack={() => setSp({})} />;
  return (
    <div>
      <PageHeader title="Shortlist" subtitle="Prioritise programs per intake. A program can be shortlisted separately for different intakes."
        actions={<>
          <button className="btn-secondary" onClick={() => download('/export/shortlist?format=xlsx')}><Download size={14} />Excel</button>
          <button className="btn-primary" disabled={selected.length < 2} onClick={() => setSp({ compare: [...new Set(selected)].join(',') })}><GitCompare size={14} />Compare selected ({selected.length})</button>
        </>} />
      {isLoading ? <Spinner /> : !data?.length ? <div className="card"><Empty title="Your shortlist is empty">Use the ☆ button on the Courses page to shortlist programs.</Empty></div> : (
        <div className="space-y-4">
          {SHORTLIST_PRIORITIES.filter((pr) => data.some((s) => s.priority === pr)).map((pr) => (
            <Card key={pr} title={<span className="flex items-center gap-2"><Badge color={PRIORITY_COLOR[pr]}>{pr}</Badge><span className="text-slate-500">{data.filter((s) => s.priority === pr).length}</span></span>} bodyClass="p-0">
              <table className="w-full">
                <thead className="border-b bg-slate-50"><tr>{['', 'Program', 'University', 'Intake', 'Eligibility', 'Tuition', 'Next deadline', 'Application', 'Priority', 'Notes', ''].map((h, i) => <th key={i} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.filter((s) => s.priority === pr).map((s) => (
                    <tr key={s.id}>
                      <td className="td w-6"><input type="checkbox" checked={selected.includes(s.program_id)} onChange={(e) => setSelected(e.target.checked ? [...selected, s.program_id] : selected.filter((x) => x !== s.program_id))} /></td>
                      <td className="td"><Link to={`/courses/${s.program_id}`} className="link font-medium">{s.program_name}</Link><div className="text-xs text-slate-500">{s.degree_type} · {s.category}</div></td>
                      <td className="td"><span className="flex items-center gap-1"><TierBadge tier={s.tier} />{s.university_name}</span><div className="text-xs text-slate-500">{s.country}{s.best_rank ? ` · #${s.best_rank}` : ''}</div></td>
                      <td className="td">{s.intake}</td>
                      <td className="td"><EligibilityBadge status={s.eligibility?.status} score={s.eligibility?.score} /></td>
                      <td className="td">{money(s.tuition_amount, s.tuition_currency)}</td>
                      <td className="td"><DeadlineChip date={s.next_deadline} /></td>
                      <td className="td">{s.applications.length ? s.applications.map((a: any) => <Link key={a.id} to={`/applications/${a.id}`}><StatusBadge status={a.status} /></Link>) : <button className="btn-secondary btn-sm" onClick={() => openApply(s.program_id, s.intake_id)}>Apply</button>}</td>
                      <td className="td w-40"><Select value={s.priority} onChange={(v) => upd.mutate({ id: s.id, priority: v })} options={[...SHORTLIST_PRIORITIES]} /></td>
                      <td className="td w-64"><input className="input" defaultValue={s.notes ?? ''} placeholder="Personal notes…" onBlur={(e) => e.target.value !== (s.notes ?? '') && upd.mutate({ id: s.id, notes: e.target.value })} /></td>
                      <td className="td"><button className="btn-ghost btn-sm" onClick={() => del.mutate(s.id)}><Trash2 size={13} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}
      <CreateApplication open={!!applyFor} onClose={() => setApplyFor(null)} program={applyFor?.program ?? null} defaultIntakeId={applyFor?.intakeId} />
    </div>
  );
}

function Compare({ ids, onBack }: { ids: string; onBack: () => void }) {
  const { data, isLoading } = useApi<any[]>(['compare', ids], `/compare?ids=${ids}`);
  if (isLoading || !data) return <Spinner />;
  const rows: [string, (p: any) => any][] = [
    ['University', (p) => <span className="flex items-center gap-1"><TierBadge tier={p.tier} />{p.university_name}</span>],
    ['Country / city', (p) => [p.city, p.country].filter(Boolean).join(', ')],
    ['Global ranking', (p) => (p.best_rank ? `#${p.best_rank}` : '—')],
    ['Degree', (p) => p.degree_type],
    ['Eligibility', (p) => <EligibilityBadge status={p.eligibility.status} score={p.eligibility.score} />],
    ['Requirements not met', (p) => p.eligibility_detail.notMet.map((c: any) => c.label).join(', ') || '—'],
    ['Missing / to verify', (p) => [...p.eligibility_detail.missing, ...p.eligibility_detail.manual].map((c: any) => c.label).join(', ') || '—'],
    ['Course relevance', (p) => `${p.eligibility.relevance}%`],
    ['Intakes', (p) => p.intakes.map((i: any) => `${i.label} (${i.status})`).join(', ') || '—'],
    ['Next deadline', (p) => <DeadlineChip date={p.next_deadline} />],
    ['Tuition', (p) => `${money(p.tuition_amount, p.tuition_currency)} ${p.tuition_period ?? ''}`],
    ['Application fee', (p) => money(p.application_fee, p.application_fee_currency)],
    ['Fee waiver', (p) => p.fee_waiver_available ?? '—'],
    ['Scholarships', (p) => [p.scholarship_options, ...p.scholarships.map((s: any) => s.name)].filter(Boolean).join('; ') || '—'],
    ['Funding', (p) => [p.funding_options, p.graduate_assistantships && 'GA', p.teaching_assistantships && 'TA', p.research_assistantships && 'RA'].filter(Boolean).join(', ') || '—'],
    ['Duration', (p) => (p.duration_months ? `${p.duration_months} months` : '—')],
    ['Career outcomes', (p) => p.career_outcomes ?? '—'],
    ['IELTS / TOEFL', (p) => [p.requirements?.ielts_min && `IELTS ${p.requirements.ielts_min}`, p.requirements?.toefl_min && `TOEFL ${p.requirements.toefl_min}`].filter(Boolean).join(' / ') || '—'],
    ['GRE / GMAT', (p) => [p.requirements?.gre_requirement && `GRE ${p.requirements.gre_requirement}`, p.requirements?.gmat_requirement && `GMAT ${p.requirements.gmat_requirement}`].filter(Boolean).join(' / ') || '—'],
    ['Shortlist / application', (p) => [p.shortlist?.priority, p.application_status].filter(Boolean).join(' · ') || '—'],
  ];
  return (
    <div>
      <PageHeader title="Compare courses" actions={<button className="btn-secondary" onClick={onBack}>← Back</button>} />
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b"><th className="th w-48"></th>{data.map((p) => <th key={p.id} className="th min-w-[220px] normal-case"><Link to={`/courses/${p.id}`} className="link text-sm font-semibold">{p.name}</Link></th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(([label, fn], i) => (
              <tr key={label} className={clsx(i % 2 && 'bg-slate-50/60')}><td className="td font-medium text-slate-600">{label}</td>{data.map((p) => <td key={p.id} className="td">{fn(p)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
