import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Download, Columns3, Table2, BadgeDollarSign } from 'lucide-react';
import { api, download, money, qs, toast, useAction, useApi, relTime, fmtDate } from '../lib/api';
import { Badge, Callout, DeadlineChip, Empty, Kpi, PageHeader, Progress, Select, Spinner, StatusBadge, TierBadge, clsx } from '../components/ui';
import { APPLICATION_STATUSES, FEE_WAIVER_STATUSES, KANBAN_STAGES } from '../../../shared/constants';

export default function Applications() {
  const [sp, setSp] = useSearchParams();
  const f = Object.fromEntries(sp.entries());
  const view = f.view ?? 'table';
  const setF = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const filters = { ...f };
  delete filters.view;
  const { data, isLoading } = useApi<any[]>(['applications', filters], `/applications${qs(filters)}`);
  const { data: views } = useApi<any[]>(['views', 'applications'], '/saved-views?page=applications');

  return (
    <div>
      <PageHeader title="Applications" subtitle="Every application is tied to one university, program and intake. Completion is calculated from weighted sections."
        actions={<>
          <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
            {[['table', 'Table', Table2], ['kanban', 'Kanban', Columns3], ['fees', 'Fee waivers', BadgeDollarSign]].map(([v, l, I]: any) => (
              <button key={v} onClick={() => setF('view', v === 'table' ? '' : v)} className={clsx('inline-flex items-center gap-1 rounded px-2.5 py-1', view === v ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100')}><I size={14} />{l}</button>
            ))}
          </div>
          <button className="btn-secondary" onClick={() => download(`/export/${view === 'fees' ? 'fee-waivers' : 'applications'}${qs({ ...filters, format: 'xlsx' })}`)}><Download size={14} />Excel</button>
          <button className="btn-secondary" onClick={() => download(`/export/${view === 'fees' ? 'fee-waivers' : 'applications'}${qs(filters)}`)}><Download size={14} />CSV</button>
        </>} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input w-56" placeholder="Search program or university…" value={f.q ?? ''} onChange={(e) => setF('q', e.target.value)} />
        <Select className="w-32" value={f.tier} onChange={(v) => setF('tier', v)} placeholder="All tiers" options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} />
        <Select className="w-36" value={f.season} onChange={(v) => setF('season', v)} placeholder="Any season" options={['Spring', 'Fall']} />
        <Select className="w-28" value={f.year} onChange={(v) => setF('year', v)} placeholder="Any year" options={['2026', '2027', '2028', '2029']} />
        {view !== 'kanban' && <Select className="w-52" value={f.stage} onChange={(v) => setF('stage', v)} placeholder="Any stage" options={[...KANBAN_STAGES]} />}
        <Select className="w-60" value={f.status} onChange={(v) => setF('status', v)} placeholder="Any status" options={[...APPLICATION_STATUSES]} />
        <Select className="w-48" value={f.feeWaiver} onChange={(v) => setF('feeWaiver', v)} placeholder="Any fee waiver" options={[...FEE_WAIVER_STATUSES]} />
        <Select className="w-48" value={f.docsIncomplete} onChange={(v) => setF('docsIncomplete', v)} placeholder="Documents: any" options={[{ value: '1', label: 'Documents incomplete' }]} />
        {(views ?? []).map((v) => <button key={v.id} className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs hover:border-indigo-400" onClick={() => setSp(new URLSearchParams({ ...v.filters_json, ...(f.view ? { view: f.view } : {}) }), { replace: true })}>{v.name}</button>)}
      </div>
      {isLoading ? <Spinner /> : !data?.length ? (
        <div className="card"><Empty title="No applications">Create an application from a course page (“Start application”) – pick the specific intake you're applying for.</Empty></div>
      ) : view === 'kanban' ? <Kanban apps={data} /> : view === 'fees' ? <FeeWaivers filters={filters} /> : <AppTable apps={data} />}
    </div>
  );
}

function AppTable({ apps }: { apps: any[] }) {
  const nav = useNavigate();
  return (
    <div className="card overflow-x-auto">
      <table className="w-full">
        <thead className="border-b bg-slate-50"><tr>{['Program', 'University', 'Tier', 'Intake', 'Status', 'Completion', 'Sections', 'Documents', 'Fee waiver', 'Deadline', 'Next action', 'Updated'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {apps.map((a) => (
            <tr key={a.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/applications/${a.id}`)}>
              <td className="td font-medium">{a.program_name}<div className="text-xs font-normal text-slate-500">{a.degree_type} · {a.automation_mode}</div></td>
              <td className="td">{a.university_name}</td>
              <td className="td"><TierBadge tier={a.tier} /></td>
              <td className="td whitespace-nowrap">{a.intake}</td>
              <td className="td"><StatusBadge status={a.status} />{a.pending_approval && <Badge color="red" className="ml-1">approval pending</Badge>}</td>
              <td className="td w-36"><Progress value={a.completion.percent} /></td>
              <td className="td whitespace-nowrap text-xs">{a.completion.completed}/{a.completion.applicable} done</td>
              <td className="td whitespace-nowrap"><Badge color={a.docs.complete ? 'green' : a.docs.needsRevision ? 'red' : 'amber'}>{a.docs.ready}/{a.docs.required} ready</Badge></td>
              <td className="td"><StatusBadge status={a.fee_waiver?.status} /></td>
              <td className="td"><DeadlineChip date={a.deadline} kind={a.deadline_kind} /></td>
              <td className="td max-w-[220px] text-xs text-slate-700">{a.next_action_effective}</td>
              <td className="td whitespace-nowrap text-xs text-slate-500">{relTime(a.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Kanban({ apps }: { apps: any[] }) {
  const [over, setOver] = useState<string | null>(null);
  const move = useAction(({ id, stage }: any) => api(`/applications/${id}/stage`, { method: 'POST', body: { stage } }), { success: (r: any) => `Status → ${r.status} (logged in history)` });
  return (
    <div>
      <Callout className="mb-3">Drag cards between stages – each move sets a concrete status and is recorded in the application's history. “Submitted” can't be set by dragging: open the application and record the submission with evidence.</Callout>
      <div className="flex gap-3 overflow-x-auto pb-4">
        {KANBAN_STAGES.map((stage) => {
          const items = apps.filter((a) => a.stage === stage);
          return (
            <div key={stage} className={clsx('flex w-72 shrink-0 flex-col rounded-xl border bg-slate-100/70', over === stage ? 'border-indigo-400 bg-indigo-50' : 'border-transparent')}
              onDragOver={(e) => { e.preventDefault(); setOver(stage); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); const id = Number(e.dataTransfer.getData('text/plain')); const app = apps.find((a) => a.id === id); if (!app || app.stage === stage) return; if (stage === 'Submitted') { toast('Record submission evidence on the application page instead.', 'error'); return; } move.mutate({ id, stage }); }}>
              <div className="flex items-center justify-between px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-600">{stage}<span className="rounded-full bg-white px-1.5 text-slate-500">{items.length}</span></div>
              <div className="flex min-h-[80px] flex-col gap-2 px-2 pb-2">
                {items.map((a) => (
                  <Link key={a.id} to={`/applications/${a.id}`} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', String(a.id))}
                    className="block cursor-grab rounded-lg border border-slate-200 bg-white p-2.5 text-sm shadow-sm hover:border-indigo-300 active:cursor-grabbing">
                    <div className="mb-1 flex items-start gap-1.5"><TierBadge tier={a.tier} /><span className="font-medium leading-tight">{a.program_name}</span></div>
                    <div className="mb-1.5 text-xs text-slate-500">{a.university_name} · {a.intake}</div>
                    <Progress value={a.completion.percent} className="mb-1.5" />
                    <div className="flex flex-wrap gap-1"><Badge color={a.docs.complete ? 'green' : 'amber'}>docs {a.docs.ready}/{a.docs.required}</Badge>{a.fee_waiver && a.fee_waiver.status !== 'Not Investigated' && <Badge color="cyan">{a.fee_waiver.status}</Badge>}</div>
                    <div className="mt-1.5 flex items-center justify-between text-xs"><DeadlineChip date={a.deadline} /><span className="text-slate-400">{relTime(a.updated_at)}</span></div>
                    <div className="mt-1 truncate text-[11px] text-indigo-700">→ {a.next_action_effective}</div>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FeeWaivers({ filters }: { filters: any }) {
  const { data } = useApi<any>(['fee-waivers', filters], `/fee-waivers${qs(filters)}`);
  const [show, setShow] = useState('');
  const nav = useNavigate();
  const upd = useAction(({ id, ...b }: any) => api(`/fee-waivers/${id}`, { method: 'PATCH', body: b }), { success: 'Fee waiver updated' });
  if (!data) return <Spinner />;
  const s = data.summary;
  const groups: Record<string, (r: any) => boolean> = {
    available: (r) => (r.waiver_available === 'Yes' || ['Available', 'Eligible', 'Request Not Started', 'Request In Progress'].includes(r.status)) && !r.requested,
    requested: (r) => r.status === 'Requested',
    approved: (r) => ['Approved', 'Waiver Code Received'].includes(r.status),
    applied: (r) => r.status === 'Waiver Applied',
    payment: (r) => r.status === 'Application Fee Required' || (['Not Available', 'Rejected', 'Not Eligible'].includes(r.status) && !r.fee_paid),
    not_investigated: (r) => r.status === 'Not Investigated',
  };
  const rows = show ? data.rows.filter(groups[show]) : data.rows;
  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Kpi label="Available – not requested" value={s.available_not_requested} color="cyan" onClick={() => setShow('available')} />
        <Kpi label="Requested – awaiting" value={s.requested_pending} color="amber" onClick={() => setShow('requested')} />
        <Kpi label="Approved / code received" value={s.approved} color="green" onClick={() => setShow('approved')} />
        <Kpi label="Waiver applied" value={s.applied} color="green" onClick={() => setShow('applied')} />
        <Kpi label="Payment still required" value={s.payment_required} color="red" onClick={() => setShow('payment')} hint={Object.entries(s.total_fees).map(([c, v]) => money(v as number, c)).join(' + ') || undefined} />
        <Kpi label="Not investigated" value={s.not_investigated} color="slate" onClick={() => setShow('not_investigated')} />
      </div>
      {show && <button className="btn-ghost btn-sm mb-2" onClick={() => setShow('')}>Show all</button>}
      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead className="border-b bg-slate-50"><tr>{['Program', 'Tier', 'Intake', 'Fee', 'Waiver available', 'Status', 'Waiver type', 'Waiver deadline', 'Requested', 'Approved / rejected', 'Code', 'Fee paid'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r: any) => (
              <tr key={r.application_id}>
                <td className="td"><button className="link text-left" onClick={() => nav(`/applications/${r.application_id}?tab=fee`)}>{r.program_name}</button><div className="text-xs text-slate-500">{r.university_name}</div></td>
                <td className="td"><TierBadge tier={r.tier} /></td>
                <td className="td whitespace-nowrap">{r.intake}</td>
                <td className="td whitespace-nowrap">{money(r.fee_amount, r.fee_currency)}</td>
                <td className="td"><Select className="w-24" value={r.waiver_available} onChange={(v) => upd.mutate({ id: r.application_id, waiver_available: v || null })} placeholder="—" options={['Yes', 'No', 'Unknown']} /></td>
                <td className="td w-52"><Select value={r.status} onChange={(v) => upd.mutate({ id: r.application_id, status: v })} options={[...FEE_WAIVER_STATUSES]} /></td>
                <td className="td text-xs">{r.waiver_type ?? '—'}</td>
                <td className="td"><DeadlineChip date={r.deadline} /></td>
                <td className="td text-xs">{r.requested ? fmtDate(r.request_date) : '—'}</td>
                <td className="td text-xs">{r.approval_date ? `✓ ${fmtDate(r.approval_date)}` : r.rejection_date ? `✕ ${fmtDate(r.rejection_date)}` : '—'}</td>
                <td className="td text-xs">{r.waiver_code ? '•••• (saved)' : '—'}</td>
                <td className="td"><input type="checkbox" checked={!!r.fee_paid} onChange={(e) => upd.mutate({ id: r.application_id, fee_paid: e.target.checked ? 1 : 0, fee_paid_date: e.target.checked ? new Date().toISOString().slice(0, 10) : null })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
