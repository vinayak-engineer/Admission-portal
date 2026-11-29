import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeftRight, Pencil, Plus, Archive, Trash2, RefreshCw } from 'lucide-react';
import { ResearchBadge } from '../components/ResearchStatus';
import { api, fmtDate, fmtDateTime, useAction, useApi, money } from '../lib/api';
import { Card, DeadlineChip, EligibilityBadge, Empty, ExtLink, Field, Modal, PageHeader, Spinner, Stat, StatusBadge, Tabs, TierBadge, VerificationBadge, Badge, Select } from '../components/ui';
import { ProgramForm, UniversityForm } from '../components/forms';

export default function UniversityDetail() {
  const { id } = useParams();
  const { data: u, isLoading } = useApi<any>(['university', id], `/universities/${id}`);
  const [tab, setTab] = useState<'programs' | 'overview' | 'applications' | 'updates'>('programs');
  const [edit, setEdit] = useState(false);
  const [addCourse, setAddCourse] = useState(false);
  const [rank, setRank] = useState<any>(null);
  const [sch, setSch] = useState<any>(null);
  const tier = useAction((t: number) => api(`/universities/${id}/tier`, { method: 'POST', body: { tier: t } }), { success: (r: any) => `Moved to Tier ${r.tier} – all programs and applications kept` });
  const archive = useAction(() => api(`/universities/${id}/archive`, { method: 'POST', body: { archived: !u.archived } }), { success: 'Updated' });
  const addRank = useAction((b: any) => api(`/universities/${id}/rankings`, { method: 'POST', body: b }), { success: 'Ranking added', onSuccess: () => setRank(null) });
  const delRank = useAction((rid: number) => api(`/rankings/${rid}`, { method: 'DELETE' }));
  const addSch = useAction((b: any) => api(`/universities/${id}/scholarships`, { method: 'POST', body: b }), { success: 'Scholarship added', onSuccess: () => setSch(null) });
  const verify = useAction(() => api('/verify', { method: 'POST', body: { entity_type: 'university', entity_id: Number(id), verification_status: 'Officially Verified' } }), { success: 'Marked as officially verified today' });
  const { data: jobs } = useApi<any[]>(['research-jobs', id], `/research/jobs/${id}`, { refetchInterval: (q: any) => (q.state.data?.[0] && ['queued', 'running'].includes(q.state.data[0].status) ? 5000 : false) } as any);
  const researchNow = useAction(() => api(`/universities/${id}/research`, { method: 'POST' }), { success: (r: any) => (r.aiConfigured ? 'Research started – this takes about 2–4 minutes' : 'Queued – add the free research keys in Settings to start') });
  const job = jobs?.[0];
  if (isLoading || !u) return <Spinner />;

  return (
    <div>
      <div className="mb-2 text-sm"><Link to="/universities" className="link">← Universities</Link></div>
      <PageHeader title={u.name} subtitle={<span className="flex flex-wrap items-center gap-2"><TierBadge tier={u.tier} />{[u.city, u.country].filter(Boolean).join(', ')}{u.best_rank ? ` · Best global rank #${u.best_rank}` : ''}<VerificationBadge status={u.verification_status} />{u.archived ? <Badge>Archived</Badge> : null}</span>}
        actions={<>
          <button className="btn-primary" disabled={job && ['queued', 'running'].includes(job.status)} onClick={() => researchNow.mutate(undefined)}><RefreshCw size={14} />{job && ['queued', 'running'].includes(job.status) ? 'Researching…' : job ? 'Research again' : 'Research now'}</button>
          <button className="btn-secondary" onClick={() => tier.mutate(u.tier === 1 ? 2 : 1)}><ArrowLeftRight size={14} />Move to Tier {u.tier === 1 ? 2 : 1}</button>
          <button className="btn-secondary" onClick={() => verify.mutate(undefined)}>Mark verified</button>
          <button className="btn-secondary" onClick={() => archive.mutate(undefined)}><Archive size={14} />{u.archived ? 'Unarchive' : 'Archive'}</button>
          <button className="btn-secondary" onClick={() => setEdit(true)}><Pencil size={14} />Edit</button>
          <button className="btn-primary" onClick={() => setAddCourse(true)}><Plus size={14} />Add course</button>
        </>} />
      {job && (
        <div className={`mb-4 rounded-lg border px-4 py-2.5 text-sm ${job.status === 'failed' ? 'border-rose-200 bg-rose-50 text-rose-900' : job.status === 'done' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-indigo-200 bg-indigo-50 text-indigo-900'}`}>
          <div className="flex flex-wrap items-center gap-2"><b>Automatic research:</b> <ResearchBadge r={job} />
            {job.status === 'done' && <span>{job.programs_found} matching course(s) found, {job.programs_added} new · finished {fmtDateTime(job.finished_at)}</span>}
            {job.status === 'running' && <span>searching the official website… started {fmtDateTime(job.started_at)}</span>}
            {job.status === 'queued' && <span>waiting for a free research slot</span>}
            {job.status === 'failed' && <span>{job.error}</span>}
          </div>
          {job.log_json?.length > 0 && <details className="mt-1 text-xs"><summary className="cursor-pointer">Research log</summary><pre className="mt-1 whitespace-pre-wrap">{job.log_json.join('\n')}</pre></details>}
        </div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'programs', label: `Programs (${u.programs.length})` }, { key: 'overview', label: 'Overview & links' }, { key: 'applications', label: `Applications (${u.applications.length})` }, { key: 'updates', label: 'Research updates & history' }]} />

      {tab === 'programs' && (
        <div className="card overflow-x-auto">
          {!u.programs.length ? <Empty title="No programs recorded">Add a course or run discovery for this university.</Empty> : (
            <table className="w-full">
              <thead className="border-b bg-slate-50"><tr>{['Program', 'Degree', 'Intakes', 'Eligibility', 'Tuition', 'Next deadline', 'Status'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {u.programs.map((p: any) => (
                  <tr key={p.id} className={p.archived ? 'opacity-50' : ''}>
                    <td className="td"><Link to={`/courses/${p.id}`} className="link font-medium">{p.name}</Link><div className="text-xs text-slate-500">{p.category}</div></td>
                    <td className="td"><Badge color={p.program_family === 'Integrated Masters + PhD' ? 'violet' : 'slate'}>{p.degree_type}</Badge></td>
                    <td className="td"><div className="flex flex-wrap gap-1">{p.intakes.map((i: any) => <Badge key={i.id} color={i.status === 'Not Offered' ? 'red' : i.season === 'Spring' ? 'green' : 'indigo'} title={i.status}>{i.label}</Badge>)}{!p.intakes.length && <span className="text-xs text-slate-400">none recorded</span>}</div></td>
                    <td className="td"><EligibilityBadge status={p.eligibility.status} score={p.eligibility.score} /></td>
                    <td className="td">{money(p.tuition_amount, p.tuition_currency)}</td>
                    <td className="td"><DeadlineChip date={p.next_deadline} kind={p.next_deadline_kind} /></td>
                    <td className="td">{p.applications.length ? p.applications.map((a: any) => <StatusBadge key={a.id} status={a.status} />) : p.shortlisted ? <Badge color="violet">Shortlisted</Badge> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Details" className="lg:col-span-2">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
              <Stat label="Official name" value={u.official_name} />
              <Stat label="Type" value={[u.university_type, u.ownership].filter(Boolean).join(' · ') || '—'} />
              <Stat label="Application fee" value={money(u.application_fee, u.application_fee_currency)} />
              <Stat label="Fee waiver" value={u.fee_waiver_info} />
              <Stat label="Tuition range" value={u.tuition_range} />
              <Stat label="Living costs" value={u.living_costs} />
              <Stat label="Scholarships" value={u.scholarship_availability} />
              <Stat label="Funding" value={u.funding_opportunities} />
              <Stat label="Research strength" value={u.research_strength} />
              <Stat label="AI / CS / DS strength" value={u.ai_cs_strength} />
              <Stat label="Visa notes" value={u.visa_notes} />
              <Stat label="Data confidence" value={u.data_confidence} />
              <Stat label="Last researched" value={fmtDateTime(u.last_researched_at)} />
              <Stat label="Last verified" value={fmtDateTime(u.last_verified_at)} />
              <Stat label="Origin" value={u.origin} />
            </div>
            {u.reputation_notes && <div className="mt-4 text-sm"><div className="label">Reputation notes</div>{u.reputation_notes}</div>}
            {u.notes && <div className="mt-3 whitespace-pre-wrap text-sm"><div className="label">Notes</div>{u.notes}</div>}
          </Card>
          <div className="space-y-4">
            <Card title="Links">
              <div className="space-y-2 text-sm">
                <div><div className="label">Website</div><ExtLink href={u.website} /></div>
                <div><div className="label">Admissions</div><ExtLink href={u.admissions_url} /></div>
                <div><div className="label">International admissions</div><ExtLink href={u.intl_admissions_url} /></div>
                <div><div className="label">Application portal</div><ExtLink href={u.portal_url} /></div>
              </div>
            </Card>
            <Card title="Rankings" actions={<button className="btn-ghost btn-sm" onClick={() => setRank({ scope: 'Global', year: new Date().getFullYear() })}>+ Add</button>}>
              {!u.rankings.length ? <div className="text-sm text-slate-500">No rankings recorded.</div> : u.rankings.map((r: any) => (
                <div key={r.id} className="flex items-center justify-between border-b border-slate-100 py-1 text-sm last:border-0">
                  <span><b>#{r.rank_value ?? r.rank_band}</b> {r.source} {r.year} <span className="text-xs text-slate-500">({r.scope}{r.subject ? `: ${r.subject}` : ''})</span></span>
                  <button className="btn-ghost btn-sm" onClick={() => delRank.mutate(r.id)}><Trash2 size={12} /></button>
                </div>
              ))}
            </Card>
            <Card title="Scholarships" actions={<button className="btn-ghost btn-sm" onClick={() => setSch({})}>+ Add</button>}>
              {!u.scholarships.length ? <div className="text-sm text-slate-500">None recorded.</div> : u.scholarships.map((s: any) => (
                <div key={s.id} className="border-b border-slate-100 py-1.5 text-sm last:border-0"><div className="font-medium">{s.name}</div><div className="text-xs text-slate-500">{s.amount} {s.deadline && `· deadline ${fmtDate(s.deadline)}`}</div>{s.url && <ExtLink href={s.url}>source</ExtLink>}</div>
              ))}
            </Card>
          </div>
        </div>
      )}

      {tab === 'applications' && (
        <div className="card">
          {!u.applications.length ? <Empty title="No applications for this university" /> : (
            <ul className="divide-y divide-slate-100">{u.applications.map((a: any) => <li key={a.id} className="flex items-center gap-3 px-4 py-2 text-sm"><Link to={`/applications/${a.id}`} className="link">{a.program_name}</Link><span className="text-slate-500">{a.season} {a.year}</span><StatusBadge status={a.status} /><span className="ml-auto text-xs text-slate-400">updated {fmtDateTime(a.updated_at)}</span></li>)}</ul>
          )}
        </div>
      )}

      {tab === 'updates' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Notifications for this university" bodyClass="p-0">
            {!u.notifications.length ? <Empty title="No notifications" /> : <ul className="divide-y divide-slate-100">{u.notifications.map((n: any) => <li key={n.id} className="px-4 py-2 text-sm"><Badge color="indigo">{n.type}</Badge> {n.title}<div className="text-xs text-slate-500">{fmtDateTime(n.created_at)}</div></li>)}</ul>}
          </Card>
          <Card title="Change history" bodyClass="p-0">
            {!u.history.length ? <Empty title="No changes recorded yet" /> : <ul className="divide-y divide-slate-100">{u.history.map((h: any) => <li key={h.id} className="px-4 py-2 text-xs"><b>{h.entity_type} #{h.entity_id}</b> · {h.field}: <span className="text-rose-600 line-through">{h.old_value ?? '∅'}</span> → <span className="text-emerald-700">{h.new_value ?? '∅'}</span> <span className="text-slate-400">by {h.changed_by} · {fmtDateTime(h.changed_at)}</span></li>)}</ul>}
          </Card>
        </div>
      )}

      <UniversityForm open={edit} onClose={() => setEdit(false)} initial={u} />
      <ProgramForm open={addCourse} onClose={() => setAddCourse(false)} universityId={u.id} />
      <Modal open={!!rank} onClose={() => setRank(null)} title="Add ranking" footer={<button className="btn-primary" disabled={!rank?.source} onClick={() => addRank.mutate(rank)}>Save</button>}>
        {rank && <div className="grid grid-cols-2 gap-3">
          <Field label="Source *"><input className="input" placeholder="QS, THE, ARWU, US News…" value={rank.source ?? ''} onChange={(e) => setRank({ ...rank, source: e.target.value })} /></Field>
          <Field label="Year"><input className="input" type="number" value={rank.year ?? ''} onChange={(e) => setRank({ ...rank, year: Number(e.target.value) })} /></Field>
          <Field label="Scope"><Select value={rank.scope} onChange={(v) => setRank({ ...rank, scope: v })} options={['Global', 'National', 'Subject']} /></Field>
          <Field label="Subject (if subject ranking)"><input className="input" value={rank.subject ?? ''} onChange={(e) => setRank({ ...rank, subject: e.target.value })} /></Field>
          <Field label="Rank"><input className="input" type="number" value={rank.rank_value ?? ''} onChange={(e) => setRank({ ...rank, rank_value: Number(e.target.value) })} /></Field>
          <Field label="Or band (e.g. 101-150)"><input className="input" value={rank.rank_band ?? ''} onChange={(e) => setRank({ ...rank, rank_band: e.target.value })} /></Field>
          <Field label="Source URL" className="col-span-2"><input className="input" value={rank.source_url ?? ''} onChange={(e) => setRank({ ...rank, source_url: e.target.value })} /></Field>
        </div>}
      </Modal>
      <Modal open={!!sch} onClose={() => setSch(null)} title="Add scholarship" footer={<button className="btn-primary" disabled={!sch?.name} onClick={() => addSch.mutate(sch)}>Save</button>}>
        {sch && <div className="grid grid-cols-2 gap-3">
          <Field label="Name *" className="col-span-2"><input className="input" value={sch.name ?? ''} onChange={(e) => setSch({ ...sch, name: e.target.value })} /></Field>
          <Field label="Amount"><input className="input" value={sch.amount ?? ''} onChange={(e) => setSch({ ...sch, amount: e.target.value })} /></Field>
          <Field label="Deadline"><input className="input" type="date" value={sch.deadline ?? ''} onChange={(e) => setSch({ ...sch, deadline: e.target.value })} /></Field>
          <Field label="Eligibility" className="col-span-2"><input className="input" value={sch.eligibility ?? ''} onChange={(e) => setSch({ ...sch, eligibility: e.target.value })} /></Field>
          <Field label="URL" className="col-span-2"><input className="input" value={sch.url ?? ''} onChange={(e) => setSch({ ...sch, url: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
