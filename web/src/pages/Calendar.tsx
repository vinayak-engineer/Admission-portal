import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus, Download, Trash2 } from 'lucide-react';
import { api, daysUntil, download, fmtDate, qs, useAction, useApi } from '../lib/api';
import { Badge, Card, DeadlineChip, Empty, Field, Modal, PageHeader, Select, Spinner, StatusBadge, Tabs, TierBadge, clsx } from '../components/ui';

const KIND_COLOR: Record<string, string> = {
  'Application deadline': 'red', 'International deadline': 'red', 'Priority deadline': 'orange', 'Application opens': 'green', 'Scholarship deadline': 'violet',
  'Fee waiver deadline': 'cyan', 'Funding deadline': 'violet', 'Document deadline': 'amber', Interview: 'blue', 'University event': 'slate', Reminder: 'slate',
};
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export default function CalendarPage() {
  const [tier, setTier] = useState('');
  const [view, setView] = useState<'month' | 'week' | 'upcoming' | 'list'>('month');
  const [cursor, setCursor] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [form, setForm] = useState<any>(null);
  const { data, isLoading } = useApi<any>(['calendar', tier], `/calendar${qs({ tier })}`);
  const { data: apps } = useApi<any[]>(['applications', {}], '/applications');
  const add = useAction((b: any) => api('/calendar-events', { method: 'POST', body: b }), { success: 'Event added', onSuccess: () => setForm(null) });
  const del = useAction((id: number) => api(`/calendar-events/${id}`, { method: 'DELETE' }));
  const byDate = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const e of data?.events ?? []) { if (!m.has(e.date)) m.set(e.date, []); m.get(e.date)!.push(e); }
    return m;
  }, [data]);
  if (isLoading || !data) return <Spinner />;
  const today = data.today;
  const events = data.events as any[];
  const upcoming = (days: number) => events.filter((e) => e.date >= today && (daysUntil(e.date) ?? 0) <= days);
  const overdue = events.filter((e) => e.date < today && /deadline/i.test(e.kind) && !['Submitted', 'Submission Confirmation Received', 'Under Review', 'Admission Offer Received', 'Rejected', 'Withdrawn'].includes(e.application_status) && (e.application_id || e.source === 'event'));

  const Ev = ({ e, compact }: { e: any; compact?: boolean }) => {
    const target = e.application_id ? `/applications/${e.application_id}` : e.program_id ? `/courses/${e.program_id}` : e.university_id ? `/universities/${e.university_id}` : '#';
    return (
      <Link to={target} title={`${e.kind}: ${e.program_name} – ${e.university_name ?? ''}`} className={clsx('block truncate rounded px-1 py-0.5 text-[11px]', e.tier === 1 ? 'border-l-2 border-violet-600 bg-violet-50 text-violet-900' : e.tier === 2 ? 'border-l-2 border-cyan-600 bg-cyan-50 text-cyan-900' : 'border-l-2 border-slate-400 bg-slate-100')}>
        {compact ? '' : <b>{e.kind.replace(' deadline', '')}: </b>}{e.program_name}
      </Link>
    );
  };

  const monthGrid = () => {
    const first = new Date(cursor);
    const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
    const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
    return (
      <div className="card overflow-hidden">
        <div className="grid grid-cols-7 border-b bg-slate-50 text-center text-xs font-semibold text-slate-500">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-1.5">{d}</div>)}</div>
        <div className="grid grid-cols-7">
          {cells.map((d) => {
            const k = iso(d);
            const evs = byDate.get(k) ?? [];
            return (
              <div key={k} className={clsx('min-h-[104px] border-b border-r border-slate-100 p-1', d.getMonth() !== cursor.getMonth() && 'bg-slate-50/70 text-slate-400', k === today && 'bg-indigo-50/60')}>
                <div className={clsx('mb-0.5 text-right text-xs', k === today && 'font-bold text-indigo-700')}>{d.getDate()}</div>
                <div className="space-y-0.5">{evs.slice(0, 4).map((e) => <Ev key={`${e.source}-${e.id}`} e={e} />)}{evs.length > 4 && <div className="text-[10px] text-slate-500">+{evs.length - 4} more</div>}</div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const weekGrid = () => {
    const start = new Date(); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
    return (
      <div className="grid grid-cols-7 gap-2">
        {days.map((d) => { const k = iso(d); const evs = byDate.get(k) ?? []; return (
          <div key={k} className={clsx('card min-h-[140px] p-2', k === today && 'ring-2 ring-indigo-300')}>
            <div className="mb-1 text-xs font-semibold text-slate-600">{d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
            <div className="space-y-1">{evs.map((e) => <Ev key={`${e.source}-${e.id}`} e={e} />)}</div>
          </div>
        ); })}
      </div>
    );
  };

  const List = ({ rows, empty }: { rows: any[]; empty: string }) => !rows.length ? <Empty title={empty} /> : (
    <table className="w-full">
      <tbody className="divide-y divide-slate-100">
        {rows.map((e) => (
          <tr key={`${e.source}-${e.id}`}>
            <td className="td w-48"><DeadlineChip date={e.date} /></td>
            <td className="td w-8">{e.tier && <TierBadge tier={e.tier} />}</td>
            <td className="td"><Badge color={KIND_COLOR[e.kind] ?? 'slate'}>{e.kind}</Badge></td>
            <td className="td"><Link to={e.application_id ? `/applications/${e.application_id}` : `/courses/${e.program_id}`} className="link">{e.program_name}</Link><div className="text-xs text-slate-500">{e.university_name}{e.season ? ` · ${e.season} ${e.year}` : ''}</div></td>
            <td className="td">{e.application_status ? <StatusBadge status={e.application_status} /> : <span className="text-xs text-slate-400">no application</span>}</td>
            <td className="td">{e.source === 'event' && <button className="btn-ghost btn-sm" onClick={() => del.mutate(e.id)}><Trash2 size={12} /></button>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <div>
      <PageHeader title="Deadlines calendar" subtitle={<>Opening dates, priority/final deadlines, scholarships, fee waivers, interviews and your own events. <span className="ml-1 inline-flex items-center gap-1"><span className="h-2 w-2 rounded bg-violet-600" />Tier 1 <span className="ml-2 h-2 w-2 rounded bg-cyan-600" />Tier 2</span></>}
        actions={<>
          <Select className="w-32" value={tier} onChange={setTier} placeholder="All tiers" options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} />
          <button className="btn-secondary" onClick={() => download('/export/deadlines?format=xlsx')}><Download size={14} />Export</button>
          <button className="btn-primary" onClick={() => setForm({ kind: 'Interview', date: today })}><Plus size={14} />Add event</button>
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[['Next 7 days', upcoming(7).length, 'red'], ['Next 30 days', upcoming(30).length, 'amber'], ['Next 60 days', upcoming(60).length, 'indigo'], ['Overdue (not submitted)', overdue.length, 'slate']].map(([l, v, c]: any) => (
          <div key={l} className="card px-4 py-3"><div className="text-[11px] font-medium uppercase text-slate-500">{l}</div><div className={clsx('text-2xl font-semibold', c === 'red' ? 'text-rose-600' : c === 'amber' ? 'text-amber-600' : '')}>{v}</div></div>
        ))}
      </div>
      <Tabs value={view} onChange={setView} tabs={[{ key: 'month', label: 'Month' }, { key: 'week', label: '2 weeks' }, { key: 'upcoming', label: 'Upcoming' }, { key: 'list', label: 'Deadline list' }]} />
      {view === 'month' && (
        <>
          <div className="mb-2 flex items-center gap-2">
            <button className="btn-secondary btn-sm" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}><ChevronLeft size={14} /></button>
            <span className="w-40 text-center font-medium">{cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
            <button className="btn-secondary btn-sm" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}><ChevronRight size={14} /></button>
            <button className="btn-ghost btn-sm" onClick={() => { const d = new Date(); d.setDate(1); setCursor(d); }}>Today</button>
          </div>
          {monthGrid()}
        </>
      )}
      {view === 'week' && weekGrid()}
      {view === 'upcoming' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="Overdue" bodyClass="p-0"><List rows={overdue} empty="Nothing overdue" /></Card>
          <Card title="Next 7 days" bodyClass="p-0"><List rows={upcoming(7)} empty="Nothing in the next 7 days" /></Card>
          <Card title="8–30 days" bodyClass="p-0"><List rows={upcoming(30).filter((e) => (daysUntil(e.date) ?? 0) > 7)} empty="Nothing" /></Card>
          <Card title="31–60 days" bodyClass="p-0"><List rows={upcoming(60).filter((e) => (daysUntil(e.date) ?? 0) > 30)} empty="Nothing" /></Card>
        </div>
      )}
      {view === 'list' && <Card bodyClass="p-0"><List rows={events.filter((e) => e.date >= today)} empty="No upcoming dates recorded" /></Card>}
      <div className="mt-3 text-xs text-slate-500">Reminders are created at {(data.reminderDays ?? []).join(', ')} days before deadlines for shortlisted programs and applications (configure in Settings).</div>
      <Modal open={!!form} onClose={() => setForm(null)} title="Add calendar event" footer={<button className="btn-primary" disabled={!form?.title || !form?.date} onClick={() => add.mutate({ ...form, application_id: form.application_id ? Number(form.application_id) : null })}>Save</button>}>
        {form && <div className="grid grid-cols-2 gap-3">
          <Field label="Type"><Select value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} options={['Interview', 'Document deadline', 'University event', 'Reminder', 'Other']} /></Field>
          <Field label="Date"><input type="date" className="input" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
          <Field label="Title" className="col-span-2"><input className="input" value={form.title ?? ''} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Application (optional)" className="col-span-2"><Select value={form.application_id} onChange={(v) => setForm({ ...form, application_id: v })} placeholder="—" options={(apps ?? []).map((a) => ({ value: String(a.id), label: `${a.university_name} – ${a.program_name} (${a.intake})` }))} /></Field>
          <Field label="Notes" className="col-span-2"><input className="input" value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
