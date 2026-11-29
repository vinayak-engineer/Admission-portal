import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, Star, ClipboardPlus, Check, X, ShieldCheck, ExternalLink, Play, CalendarPlus } from 'lucide-react';
import { api, fmtDateTime, qs, relTime, toast, useAction, useApi } from '../lib/api';
import { Badge, Callout, Card, Empty, ExtLink, PageHeader, Select, Spinner, StatusBadge, Tabs, TierBadge, VerificationBadge, clsx } from '../components/ui';
import { AddToShortlist, CreateApplication, IntakeForm } from '../components/forms';

const GROUPS: [string, string][] = [
  ['', 'All'], ['new_courses', 'New courses'], ['new_universities', 'New universities'], ['new_intakes', 'New intakes'], ['deadline_changes', 'Deadlines'],
  ['fee_waivers', 'Fee waivers'], ['scholarships', 'Scholarships'], ['eligibility', 'Eligibility changes'], ['page_changes', 'Page & data changes'], ['applications', 'Applications'],
];

export default function Discovery() {
  const [tab, setTab] = useState<'notifications' | 'pending' | 'history'>('notifications');
  const [f, setF] = useState<Record<string, string>>({});
  const { data: status } = useApi<any>(['discovery-status'], '/discovery/status', { refetchInterval: (q: any) => (q.state.data?.running ? 3000 : 30000) } as any);
  const { data: notes, isLoading } = useApi<any[]>(['notifications', f], `/notifications${qs(f)}`);
  const { data: pending } = useApi<any[]>(['pending-changes'], '/pending-changes');
  const { data: runs } = useApi<any[]>(['runs'], tab === 'history' ? '/discovery/runs' : null);
  const [runDetail, setRunDetail] = useState<number | null>(null);
  const { data: run } = useApi<any>(['run', runDetail], runDetail ? `/discovery/runs/${runDetail}` : null);
  const [shortlistFor, setShortlistFor] = useState<any>(null);
  const [applyFor, setApplyFor] = useState<any>(null);
  const [intakeFor, setIntakeFor] = useState<any>(null);
  const nav = useNavigate();
  const patch = useAction(({ id, ...b }: any) => api(`/notifications/${id}`, { method: 'PATCH', body: b }));
  const readAll = useAction(() => api('/notifications/read-all', { method: 'POST' }), { success: 'All marked as read' });
  const runNow = useAction(() => api('/discovery/run', { method: 'POST', body: {} }), { success: 'Discovery started – results appear here as they come in' });
  const accept = useAction((id: number) => api(`/pending-changes/${id}/accept`, { method: 'POST' }), { success: 'Applied (history recorded)' });
  const reject = useAction((id: number) => api(`/pending-changes/${id}/reject`, { method: 'POST' }), { success: 'Rejected' });
  const set = (k: string, v: string) => setF((o) => { const n = { ...o }; if (v) n[k] = v; else delete n[k]; return n; });
  const loadProgram = async (id: number) => api(`/programs/${id}`).catch((e) => { toast(e.message, 'error'); return null; });

  return (
    <div>
      <PageHeader title="Discovery & Notifications" subtitle="Everything the discovery engine found or changed, plus deadline and application alerts. Nothing important is overwritten without your review."
        actions={<>
          <button className="btn-secondary" onClick={() => readAll.mutate(undefined)}>Mark all read</button>
          <button className="btn-primary" disabled={status?.running || runNow.isPending} onClick={() => runNow.mutate(undefined)}><Play size={14} />{status?.running ? 'Discovery running…' : 'Run discovery now'}</button>
        </>} />
      {status && (
        <Callout kind={status.aiConfigured ? 'info' : 'warn'} className="mb-4">
          <b>Mode:</b> {status.mode}. Last run: {status.last ? `${relTime(status.last.started_at)} (${status.last.status})` : 'never'} · next scheduled: {status.job?.paused ? 'paused' : fmtDateTime(status.job?.next_run_at)} · <Link to="/automation" className="link">Configure in Automation Center</Link>
        </Callout>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'notifications', label: 'Notifications' }, { key: 'pending', label: <span>Changes to review {pending?.length ? <Badge color="red">{pending.length}</Badge> : null}</span> }, { key: 'history', label: 'Discovery history' }]} />

      {tab === 'notifications' && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-1.5">
            {GROUPS.map(([k, l]) => <button key={k} onClick={() => set('group', k)} className={clsx('rounded-full border px-3 py-1 text-xs', (f.group ?? '') === k ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white hover:border-indigo-400')}>{l}</button>)}
            <span className="mx-1 h-5 w-px bg-slate-300" />
            <Select className="w-28" value={f.tier} onChange={(v) => set('tier', v)} placeholder="All tiers" options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} />
            <Select className="w-28" value={f.unread} onChange={(v) => set('unread', v)} placeholder="Read & unread" options={[{ value: '1', label: 'Unread' }]} />
            <Select className="w-32" value={f.verified} onChange={(v) => set('verified', v)} placeholder="Any verification" options={[{ value: '1', label: 'Verified' }, { value: '0', label: 'Unverified' }]} />
            <Select className="w-32" value={f.dismissed} onChange={(v) => set('dismissed', v)} placeholder="Active" options={[{ value: '1', label: 'Dismissed' }]} />
            <input className="input w-48" placeholder="Search…" value={f.q ?? ''} onChange={(e) => set('q', e.target.value)} />
          </div>
          {isLoading ? <Spinner /> : !notes?.length ? <div className="card"><Empty title="No notifications">Run discovery, or add programs/intakes – alerts will appear here.</Empty></div> : (
            <div className="space-y-2">
              {notes.map((n) => (
                <div key={n.id} className={clsx('card flex gap-3 p-3', !n.is_read && 'border-l-4 border-l-indigo-500')}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {n.tier && <TierBadge tier={n.tier} />}
                      <Badge color="indigo">{n.type}</Badge>
                      <span className={clsx('text-sm', !n.is_read && 'font-semibold')}>{n.title}</span>
                    </div>
                    {n.description && <p className="mt-1 text-sm text-slate-600">{n.description}</p>}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {n.university_name && <Link to={`/universities/${n.university_id}`} className="hover:underline">{n.university_name}</Link>}
                      {n.program_name && <span>· {n.program_name}</span>}{n.intake && <span>· {n.intake}</span>}
                      <span>· {fmtDateTime(n.created_at)}</span>
                      <VerificationBadge status={n.verification_status} />{n.confidence && <Badge>confidence: {n.confidence}</Badge>}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-start justify-end gap-1">
                    {n.program_id && <button className="btn-ghost btn-sm" title="View course" onClick={() => { patch.mutate({ id: n.id, is_read: true }); nav(`/courses/${n.program_id}`); }}><Eye size={13} />View</button>}
                    {n.application_id && <button className="btn-ghost btn-sm" onClick={() => { patch.mutate({ id: n.id, is_read: true }); nav(`/applications/${n.application_id}`); }}><Eye size={13} />Application</button>}
                    {n.program_id && <button className="btn-ghost btn-sm" title="Add to shortlist" onClick={async () => { const p = await loadProgram(n.program_id); if (p) setShortlistFor(p); }}><Star size={13} /></button>}
                    {n.program_id && <button className="btn-ghost btn-sm" title="Add to applications" onClick={async () => { const p = await loadProgram(n.program_id); if (p) setApplyFor({ p, intake: n.intake_id }); }}><ClipboardPlus size={13} /></button>}
                    {n.type === 'Intake announced' && n.program_id && !n.intake_id && <button className="btn-ghost btn-sm" title="Add this intake after verifying" onClick={() => { const m = n.title.match(/(Spring|Summer|Fall|Winter) (\d{4})/); setIntakeFor({ programId: n.program_id, preset: m ? { season: m[1], year: Number(m[2]), status: 'Expected', source_url: n.source_url } : {} }); }}><CalendarPlus size={13} /></button>}
                    {n.verification_status !== 'Officially Verified' && n.program_id && <button className="btn-ghost btn-sm" title="Verify information" onClick={() => { patch.mutate({ id: n.id, is_read: true }); nav(`/courses/${n.program_id}?tab=sources`); }}><ShieldCheck size={13} /></button>}
                    {n.source_url && <a className="btn-ghost btn-sm" href={n.source_url} target="_blank" rel="noreferrer" title="Open official source"><ExternalLink size={13} /></a>}
                    {!n.is_read ? <button className="btn-ghost btn-sm" title="Mark as read" onClick={() => patch.mutate({ id: n.id, is_read: true })}><Check size={13} /></button> : <button className="btn-ghost btn-sm text-xs" onClick={() => patch.mutate({ id: n.id, is_read: false })}>unread</button>}
                    {!n.dismissed ? <button className="btn-ghost btn-sm" title="Dismiss" onClick={() => patch.mutate({ id: n.id, dismissed: true, is_read: true })}><X size={13} /></button> : <button className="btn-ghost btn-sm text-xs" onClick={() => patch.mutate({ id: n.id, dismissed: false })}>restore</button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === 'pending' && (
        <Card bodyClass="p-0">
          {!pending?.length ? <Empty title="No changes waiting">When discovery finds a value that differs from your records (deadlines, intake status, tuition, fees, requirements), it is queued here instead of overwriting.</Empty> : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr>{['Detected', 'Record', 'Field', 'Current', 'Proposed', 'Sources', 'Status', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {pending.map((c) => (
                  <tr key={c.id} className={c.status === 'Conflict' ? 'bg-rose-50/40' : ''}>
                    <td className="td whitespace-nowrap text-xs">{fmtDateTime(c.detected_at)}</td>
                    <td className="td">{c.program_id ? <Link to={`/courses/${c.program_id}?tab=sources`} className="link">{c.entity_label}</Link> : c.entity_label}</td>
                    <td className="td">{c.field.replace(/_json$/, '').replace(/_/g, ' ')}</td>
                    <td className="td text-rose-700">{c.current_value ?? '∅'}</td>
                    <td className="td font-medium text-emerald-700">{c.proposed_value ?? '∅'}</td>
                    <td className="td text-xs"><div>new: <ExtLink href={c.source_url}>{c.source_is_official ? 'official' : 'secondary'}</ExtLink></div>{c.current_source_url && <div>current: <ExtLink href={c.current_source_url}>link</ExtLink></div>}</td>
                    <td className="td"><StatusBadge status={c.status === 'Conflict' ? 'Conflicting Sources' : 'Needs Review'} /></td>
                    <td className="td whitespace-nowrap"><button className="btn-primary btn-sm" onClick={() => accept.mutate(c.id)}>Accept</button> <button className="btn-secondary btn-sm" onClick={() => reject.mutate(c.id)}>Reject</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'history' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="Runs" bodyClass="p-0">
            {!runs?.length ? <Empty title="No discovery runs yet" /> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr>{['Started', 'Trigger', 'Status', 'Pages', 'Unis', 'Found', 'Added', 'Updated', 'Alerts', 'Failed'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {runs.map((r) => (
                    <tr key={r.id} className={clsx('cursor-pointer hover:bg-slate-50', runDetail === r.id && 'bg-indigo-50')} onClick={() => setRunDetail(r.id)}>
                      <td className="td whitespace-nowrap text-xs">{fmtDateTime(r.started_at)}</td><td className="td">{r.trigger}</td><td className="td"><StatusBadge status={r.status} /></td>
                      <td className="td">{r.sources_checked}</td><td className="td">{r.universities_scanned}</td><td className="td">{r.programs_found}</td><td className="td">{r.programs_added}</td><td className="td">{r.programs_updated}</td><td className="td">{r.notifications_created}</td><td className="td">{r.failed_searches}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title={run ? `Run #${run.id} details` : 'Select a run'} bodyClass="max-h-[600px] overflow-y-auto">
            {!run ? <div className="text-sm text-slate-500">Click a run to see its log and records.</div> : (
              <div className="space-y-3 text-sm">
                {run.errors_json?.length > 0 && <Callout kind="danger">{run.errors_json.length} failure(s): {run.errors_json.slice(0, 5).map((e: any) => e.error).join('; ')}</Callout>}
                <div><div className="label">Log</div><pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-slate-900 p-2 text-[11px] text-slate-100">{(run.log_json ?? []).join('\n') || '(empty)'}</pre></div>
                <div><div className="label">Records ({run.records.length})</div>
                  {run.records.map((r: any) => <div key={r.id} className="border-b border-slate-100 py-1 text-xs"><Badge>{r.kind}</Badge> <StatusBadge status={r.action === 'added' ? 'Completed' : r.action} /> {r.payload_json?.program?.name ?? r.payload_json?.name ?? r.payload_json?.url ?? ''} {r.note && <span className="text-slate-500">– {r.note}</span>}</div>)}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
      <AddToShortlist open={!!shortlistFor} onClose={() => setShortlistFor(null)} program={shortlistFor} />
      <CreateApplication open={!!applyFor} onClose={() => setApplyFor(null)} program={applyFor?.p ?? null} defaultIntakeId={applyFor?.intake} />
      {intakeFor && <IntakeForm open onClose={() => setIntakeFor(null)} programId={intakeFor.programId} preset={intakeFor.preset} />}
    </div>
  );
}
