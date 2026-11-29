import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Circle, Copy, Play, ScanSearch, PenLine, Square, Send, ShieldAlert, Archive, Trash2 } from 'lucide-react';
import { api, fmtDate, fmtDateTime, money, toast, useAction, useApi, relTime } from '../lib/api';
import { Badge, Callout, Card, DeadlineChip, Empty, ExtLink, Field, Modal, PageHeader, Progress, Select, Spinner, Stat, StatusBadge, Tabs, TierBadge, clsx, EligibilityBadge } from '../components/ui';
import { ConfirmButton } from '../components/forms';
import { EligibilityPanel } from './CourseDetail';
import { APPLICATION_STATUSES, AUTOMATION_MODES, DOCUMENT_STATUSES, FEE_WAIVER_STATUSES, SECTION_STATUSES } from '../../../shared/constants';

export default function ApplicationDetail() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { data: a, isLoading } = useApi<any>(['application', id], `/applications/${id}`);
  const { data: creds } = useApi<any[]>(['credentials'], '/credentials');
  const [tab, setTab] = useState(sp.get('tab') ?? 'overview');
  const patch = useAction((b: any) => api(`/applications/${id}`, { method: 'PATCH', body: b }), { success: 'Saved' });
  const archive = useAction(() => api(`/applications/${id}/archive`, { method: 'POST', body: { archived: !a.archived } }), { success: 'Updated' });
  const del = useAction(() => api(`/applications/${id}`, { method: 'DELETE' }), { success: 'Application deleted', onSuccess: () => nav('/applications') });
  if (isLoading || !a) return <Spinner />;

  const setStatus = (status: string) => {
    if (['Submitted', 'Submission Confirmation Received'].includes(status)) {
      if (!window.confirm('Mark as submitted without recorded evidence? Prefer "Record submission" in the Submission tab. Continue only if you submitted it yourself.')) return;
      patch.mutate({ status, confirm_manual_submission: true });
    } else patch.mutate({ status });
  };

  return (
    <div>
      <div className="mb-2 text-sm"><Link to="/applications" className="link">← Applications</Link> · <Link to={`/courses/${a.program_id}`} className="link">Course</Link> · <Link to={`/universities/${a.university_id}`} className="link">{a.university_name}</Link></div>
      <PageHeader title={a.program_name} subtitle={<span className="flex flex-wrap items-center gap-2"><TierBadge tier={a.tier} />{a.university_name} · <b>{a.intake}</b><StatusBadge status={a.status} /><Badge>{a.automation_mode}</Badge>{a.archived ? <Badge>Archived</Badge> : null}</span>}
        actions={<>
          {a.portal && <a className="btn-secondary" href={a.portal} target="_blank" rel="noreferrer">Open portal ↗</a>}
          <button className="btn-secondary" onClick={() => archive.mutate(undefined)}><Archive size={14} />{a.archived ? 'Unarchive' : 'Archive'}</button>
          <ConfirmButton className="btn-ghost" label={<Trash2 size={14} />} confirmText="Delete this application and its checklist/history permanently? This cannot be undone." onConfirm={() => del.mutate(undefined)} />
        </>} />

      <div className="mb-4 grid gap-3 md:grid-cols-5">
        <div className="card p-4 md:col-span-2">
          <div className="mb-1 flex items-center justify-between text-sm"><span className="font-medium">Completion</span><span className="text-2xl font-semibold">{a.completion.percent}%</span></div>
          <Progress value={a.completion.percent} />
          <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-slate-600">
            <div><b>{a.completion.completed}</b> sections done</div><div><b>{a.completion.remaining}</b> remaining</div><div>Stage: <b>{a.completion.currentStage}</b></div>
          </div>
        </div>
        <div className="card p-4"><div className="label">Deadline</div><DeadlineChip date={a.deadline} kind={a.deadline_kind} /><div className="text-xs text-slate-500">{a.deadline_kind}</div></div>
        <div className="card p-4"><div className="label">Documents</div><div className="text-lg font-semibold">{a.docs.ready}/{a.docs.required}</div><div className="text-xs text-slate-500">{a.docs.complete ? 'All required documents ready' : `${a.docs.pending} pending`}</div></div>
        <div className="card p-4"><div className="label">Next action</div><div className="text-sm font-medium text-indigo-700">{a.next_action_effective}</div><div className="mt-1 text-xs text-slate-500">Updated {relTime(a.updated_at)}</div></div>
      </div>

      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'overview', label: 'Overview' }, { key: 'sections', label: `Sections (${a.completion.completed}/${a.completion.applicable})` },
        { key: 'documents', label: `Documents (${a.docs.ready}/${a.docs.required})` }, { key: 'fee', label: 'Fee & waiver' },
        { key: 'automation', label: 'Automation' }, { key: 'submission', label: <span>Review & submission{a.pending_approval && <Badge color="red" className="ml-1">!</Badge>}</span> }, { key: 'history', label: 'History' },
      ]} />

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Application" className="lg:col-span-2">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Status"><Select value={a.status} onChange={setStatus} options={[...APPLICATION_STATUSES]} /></Field>
              <Field label="Automation mode"><Select value={a.automation_mode} onChange={(v) => patch.mutate({ automation_mode: v })} options={[...AUTOMATION_MODES]} /></Field>
              <Field label="Portal URL (overrides program/university)"><input className="input" defaultValue={a.portal_url ?? ''} placeholder={a.portal ?? 'https://'} onBlur={(e) => e.target.value !== (a.portal_url ?? '') && patch.mutate({ portal_url: e.target.value })} /></Field>
              <Field label="Portal username"><input className="input" defaultValue={a.portal_username ?? ''} onBlur={(e) => e.target.value !== (a.portal_username ?? '') && patch.mutate({ portal_username: e.target.value })} /></Field>
              <Field label="Saved credential (encrypted)" hint="Manage credentials in Settings → Security"><Select value={a.credential_id ?? ''} onChange={(v) => patch.mutate({ credential_id: v ? Number(v) : null })} placeholder="None" options={(creds ?? []).map((c) => ({ value: c.id, label: `${c.label}${c.username ? ` (${c.username})` : ''}` }))} /></Field>
              <Field label="Next action (override)"><input className="input" defaultValue={a.next_action ?? ''} placeholder="Auto-derived when empty" onBlur={(e) => e.target.value !== (a.next_action ?? '') && patch.mutate({ next_action: e.target.value })} /></Field>
              <Field label="Interview date"><input className="input" type="date" defaultValue={a.interview_date?.slice(0, 10) ?? ''} onBlur={(e) => patch.mutate({ interview_date: e.target.value || null })} /></Field>
              <Field label="Decision"><input className="input" defaultValue={a.decision ?? ''} onBlur={(e) => e.target.value !== (a.decision ?? '') && patch.mutate({ decision: e.target.value })} /></Field>
              <Field label="Notes" className="col-span-2"><textarea className="input" rows={3} defaultValue={a.notes ?? ''} onBlur={(e) => e.target.value !== (a.notes ?? '') && patch.mutate({ notes: e.target.value })} /></Field>
            </div>
          </Card>
          <Card title="Progress milestones">
            <Milestones a={a} />
          </Card>
          <Card title={<span className="flex items-center gap-2">Eligibility <EligibilityBadge status={a.eligibility.status} score={a.eligibility.score} /></span>} className="lg:col-span-3">
            <EligibilityPanel e={a.eligibility} />
          </Card>
        </div>
      )}
      {tab === 'sections' && <Sections a={a} />}
      {tab === 'documents' && <Documents a={a} />}
      {tab === 'fee' && <FeeWaiver a={a} />}
      {tab === 'automation' && <AutomationTab a={a} />}
      {tab === 'submission' && <Submission a={a} />}
      {tab === 'history' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Status history" bodyClass="p-0">
            <ul className="divide-y divide-slate-100">{a.history.map((h: any) => <li key={h.id} className="px-4 py-2 text-sm"><span className="text-slate-400">{h.from_status ?? 'created'}</span> → <StatusBadge status={h.to_status} /> <span className="text-xs text-slate-500">by {h.changed_by} · {fmtDateTime(h.changed_at)}</span>{h.note && <div className="text-xs text-slate-500">{h.note}</div>}</li>)}</ul>
          </Card>
          <Card title="Automation & activity log" bodyClass="p-0 max-h-[500px] overflow-y-auto"><ActionLog actions={a.automation} /></Card>
        </div>
      )}
    </div>
  );
}

function Milestones({ a }: { a: any }) {
  const set = useAction(({ key, achieved }: any) => api(`/applications/${a.id}/milestones/${key}`, { method: 'PUT', body: { achieved } }));
  return (
    <ul className="space-y-1 text-sm">
      {a.milestones.map((m: any) => {
        const locked = ['application_submitted', 'confirmation_received'].includes(m.key);
        return (
          <li key={m.key} className="flex items-center gap-2">
            <button disabled={locked} title={locked ? 'Set by recording a submission with evidence' : m.source === 'derived' ? 'Derived from sections/documents – click to set manually' : 'Toggle'} onClick={() => set.mutate({ key: m.key, achieved: !m.achieved })}>
              {m.achieved ? <CheckCircle2 size={16} className="text-emerald-600" /> : <Circle size={16} className="text-slate-300" />}
            </button>
            <span className={m.achieved ? '' : 'text-slate-500'}>{m.label}</span>
            <span className="ml-auto text-[11px] text-slate-400">{m.achieved ? (m.source === 'derived' ? 'auto' : m.source) : ''}{m.achieved_at ? ` · ${fmtDate(m.achieved_at)}` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Sections({ a }: { a: any }) {
  const { data: settings } = useApi<any>(['settings'], '/settings');
  const weights = settings?.settings?.completion_weights ?? {};
  const upd = useAction(({ sid, ...b }: any) => api(`/applications/${a.id}/sections/${sid}`, { method: 'PATCH', body: b }));
  const add = useAction((name: string) => api(`/applications/${a.id}/sections`, { method: 'POST', body: { name } }), { success: 'Section added' });
  const del = useAction((sid: number) => api(`/applications/${a.id}/sections/${sid}`, { method: 'DELETE' }));
  return (
    <Card title="Application sections" actions={<button className="btn-ghost btn-sm" onClick={() => { const n = prompt('Section name'); if (n) add.mutate(n); }}>+ Custom section</button>} bodyClass="p-0">
      <Callout className="m-3">Completion = Σ(weight × credit) / Σ(weights of applicable sections). Completed = 100%, In Progress / Requires Review = partial credit, Not Applicable is excluded. Default weights are configurable in Settings.</Callout>
      <table className="w-full">
        <thead className="border-y bg-slate-50"><tr>{['Section', 'Status', 'Weight', 'Notes', 'Updated', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {a.sections.map((s: any) => (
            <tr key={s.id} className={s.status === 'Not Applicable' ? 'opacity-50' : ''}>
              <td className="td font-medium">{s.name}</td>
              <td className="td w-48"><Select value={s.status} onChange={(v) => upd.mutate({ sid: s.id, status: v })} options={[...SECTION_STATUSES]} className={clsx(s.status === 'Completed' && 'border-emerald-300 bg-emerald-50', s.status === 'In Progress' && 'border-amber-300 bg-amber-50', s.status === 'Requires Review' && 'border-sky-300 bg-sky-50')} /></td>
              <td className="td w-28"><input className="input" type="number" placeholder={String(weights[s.key] ?? 5)} defaultValue={s.weight ?? ''} onBlur={(e) => upd.mutate({ sid: s.id, weight: e.target.value === '' ? null : Number(e.target.value) })} /></td>
              <td className="td"><input className="input" defaultValue={s.notes ?? ''} onBlur={(e) => e.target.value !== (s.notes ?? '') && upd.mutate({ sid: s.id, notes: e.target.value })} /></td>
              <td className="td whitespace-nowrap text-xs text-slate-500">{relTime(s.updated_at)} {s.updated_by !== 'user' && `(${s.updated_by})`}</td>
              <td className="td">{s.key.startsWith('custom_') && <button className="btn-ghost btn-sm" onClick={() => del.mutate(s.id)}><Trash2 size={12} /></button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Documents({ a }: { a: any }) {
  const { data: docs } = useApi<any>(['documents-catalog'], '/documents');
  const upd = useAction(({ did, ...b }: any) => api(`/application-documents/${did}`, { method: 'PATCH', body: b }));
  const add = useAction((b: any) => api(`/applications/${a.id}/documents`, { method: 'POST', body: b }), { success: 'Document added to checklist' });
  const del = useAction((did: number) => api(`/application-documents/${did}`, { method: 'DELETE' }));
  const have = new Set(a.documents.map((d: any) => d.doc_key));
  const allowRefs = docs?.allowLocalReferences;
  return (
    <Card title="Document checklist (no uploads – files stay on your PC)" bodyClass="p-0"
      actions={<Select className="w-64" value="" onChange={(v) => v === '__custom' ? (() => { const n = prompt('Document name'); if (n) add.mutate({ name: n }); })() : v && add.mutate({ doc_key: v })} placeholder="+ Add document…" options={[...(docs?.catalog ?? []).filter((c: any) => !have.has(c.doc_key)).map((c: any) => ({ value: c.doc_key, label: c.name })), { value: '__custom', label: 'Custom document…' }]} />}>
      <div className="m-3 flex flex-wrap items-center gap-2 text-sm">
        {a.docs.complete ? <Callout kind="success">All required submission documents are ready.</Callout> : <Callout kind="warn">Missing for submission: {a.docs.missing.join(', ') || '—'}</Callout>}
        <span className="text-xs text-slate-500">“Inherit” uses your master status from the Documents page (update your CV once, every application reflects it).</span>
      </div>
      <table className="w-full">
        <thead className="border-y bg-slate-50"><tr>{['Document', 'Required', 'Needed for', 'Status', 'Application-specific requirement', 'Notes', ...(allowRefs ? ['Local file reference'] : []), 'Checked', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {a.documents.map((d: any) => (
            <tr key={d.id}>
              <td className="td font-medium">{d.name}</td>
              <td className="td"><input type="checkbox" checked={!!d.required} onChange={(e) => upd.mutate({ did: d.id, required: e.target.checked ? 1 : 0 })} /></td>
              <td className="td w-40"><Select value={d.required_for} onChange={(v) => upd.mutate({ did: d.id, required_for: v })} options={['Submission', 'After admission', 'Optional']} /></td>
              <td className="td w-48">
                <Select value={d.status ?? 'inherit'} onChange={(v) => upd.mutate({ did: d.id, status: v })} options={[{ value: 'inherit', label: `Inherit (${d.master_status ?? 'Not Available'})` }, ...DOCUMENT_STATUSES.map((s) => ({ value: s, label: s }))]} />
              </td>
              <td className="td"><input className="input" defaultValue={d.app_specific_requirement ?? ''} placeholder="e.g. max 2 pages, signed" onBlur={(e) => e.target.value !== (d.app_specific_requirement ?? '') && upd.mutate({ did: d.id, app_specific_requirement: e.target.value })} /></td>
              <td className="td"><input className="input" defaultValue={d.notes ?? ''} onBlur={(e) => e.target.value !== (d.notes ?? '') && upd.mutate({ did: d.id, notes: e.target.value })} /></td>
              {allowRefs && <td className="td"><input className="input font-mono text-xs" defaultValue={d.local_reference ?? ''} placeholder="~/Documents/…" onBlur={(e) => e.target.value !== (d.local_reference ?? '') && upd.mutate({ did: d.id, local_reference: e.target.value })} /></td>}
              <td className="td whitespace-nowrap text-xs text-slate-500">{fmtDate(d.last_checked_at)}</td>
              <td className="td"><button className="btn-ghost btn-sm" onClick={() => del.mutate(d.id)}><Trash2 size={12} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function FeeWaiver({ a }: { a: any }) {
  const fw = a.fee_waiver ?? {};
  const [o, setO] = useState<any>(fw);
  useEffect(() => setO(fw), [JSON.stringify(fw)]);
  const save = useAction((b: any) => api(`/fee-waivers/${a.id}`, { method: 'PATCH', body: b }), { success: 'Fee waiver saved' });
  const t = (k: string, label: string, type = 'text') => <Field label={label}><input className="input" type={type} value={o[k] ?? ''} onChange={(e) => setO({ ...o, [k]: type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value })} /></Field>;
  const body = { ...o };
  ['id', 'application_id', 'updated_at'].forEach((k) => delete body[k]);
  return (
    <Card title="Application fee & fee waiver" actions={<button className="btn-primary btn-sm" onClick={() => save.mutate(body)}>Save</button>}>
      <Callout kind="info" className="mb-3">The agent never pays fees. Mark the fee as paid here after you pay it yourself.</Callout>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {t('fee_amount', 'Application fee', 'number')}
        {t('fee_currency', 'Currency')}
        <Field label="Waiver available"><Select value={o.waiver_available} onChange={(v) => setO({ ...o, waiver_available: v || null })} placeholder="—" options={['Yes', 'No', 'Unknown']} /></Field>
        <Field label="Waiver status"><Select value={o.status} onChange={(v) => setO({ ...o, status: v })} options={[...FEE_WAIVER_STATUSES]} /></Field>
        {t('waiver_type', 'Waiver type (merit, need, event, partner…)')}
        {t('waiver_eligibility', 'Waiver eligibility')}
        {t('deadline', 'Waiver deadline', 'date')}
        {t('request_date', 'Request date', 'date')}
        {t('approval_date', 'Approval date', 'date')}
        {t('rejection_date', 'Rejection date', 'date')}
        {t('waiver_code', 'Waiver code')}
        {t('source_url', 'Source URL')}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!o.requested} onChange={(e) => setO({ ...o, requested: e.target.checked ? 1 : 0 })} />Waiver requested</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!o.fee_paid} onChange={(e) => setO({ ...o, fee_paid: e.target.checked ? 1 : 0 })} />Application fee paid (by me)</label>
        {t('fee_paid_date', 'Paid on', 'date')}
        <Field label="Instructions" className="col-span-2 md:col-span-4"><textarea className="input" rows={2} value={o.instructions ?? ''} onChange={(e) => setO({ ...o, instructions: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2 md:col-span-4"><textarea className="input" rows={2} value={o.notes ?? ''} onChange={(e) => setO({ ...o, notes: e.target.value })} /></Field>
      </div>
      <div className="mt-3 text-sm text-slate-600">Current: {money(fw.fee_amount, fw.fee_currency)} · <StatusBadge status={fw.status} /></div>
    </Card>
  );
}

export function ActionLog({ actions }: { actions: any[] }) {
  if (!actions?.length) return <Empty title="No activity yet" />;
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-slate-50"><tr>{['When', 'Mode', 'Action', 'Target', 'Result', 'Details'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-slate-100">
        {actions.map((x) => (
          <tr key={x.id} className={x.manual_intervention ? 'bg-amber-50/60' : ''}>
            <td className="td whitespace-nowrap text-xs">{fmtDateTime(x.at)}</td><td className="td text-xs">{x.mode}</td><td className="td text-xs font-medium">{x.action}</td>
            <td className="td max-w-[200px] truncate text-xs" title={x.target}>{x.target}</td>
            <td className="td"><Badge color={x.result === 'ok' ? 'green' : x.result === 'error' ? 'red' : x.result === 'blocked' ? 'orange' : x.result === 'needs_user' ? 'amber' : 'slate'}>{x.result}</Badge></td>
            <td className="td max-w-[320px] text-xs text-slate-600">{x.error ?? x.details}{x.approval_status && <span className="ml-1 text-slate-400">[{x.approval_status}]</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AutomationTab({ a }: { a: any }) {
  const { data: pack } = useApi<any>(['pack', a.id], `/applications/${a.id}/autofill-pack`);
  const { data: meta } = useApi<any>(['meta'], '/meta');
  const { data: ov } = useApi<any>(['automation-overview'], '/automation/overview', { refetchInterval: 5000 });
  const session = ov?.sessions?.find((s: any) => s.application_id === a.id && s.live);
  const [scan, setScan] = useState<any>(null);
  const start = useAction(() => api('/automation/sessions', { method: 'POST', body: { application_id: a.id, mode: a.automation_mode } }), { success: (r: any) => (r.status === 'completed' ? 'Assisted mode: use the data pack below' : 'Browser opened – log in yourself if asked, then Scan / Fill') });
  const doScan = useAction(() => api(`/automation/sessions/${session.id}/scan`, { method: 'POST' }), { onSuccess: setScan });
  const fill = useAction(() => api(`/automation/sessions/${session.id}/fill`, { method: 'POST' }), { success: (r: any) => (r.stopped ? `Stopped: ${r.reason}` : `Filled ${r.filled.length} field(s); ${r.needsUser.length} need you`), onSuccess: () => doScan.mutate(undefined) });
  const click = useAction((selector: string) => api(`/automation/sessions/${session.id}/click`, { method: 'POST', body: { selector } }), { success: 'Clicked', onSuccess: () => doScan.mutate(undefined) });
  const resume = useAction(() => api(`/automation/sessions/${session.id}/resume`, { method: 'POST' }), { success: 'Continuing' });
  const stop = useAction(() => api(`/automation/sessions/${session.id}/stop`, { method: 'POST' }), { success: 'Session stopped', onSuccess: () => setScan(null) });
  const logAct = useAction((action: string) => api(`/applications/${a.id}/activity`, { method: 'POST', body: { action } }), { success: 'Logged' });
  const copy = (v: string) => { navigator.clipboard.writeText(v); toast('Copied', 'success'); };

  return (
    <div className="grid gap-4 xl:grid-cols-5">
      <div className="space-y-4 xl:col-span-3">
        <Card title={`Automation agent – ${a.automation_mode} mode`}>
          <div className="mb-3 text-sm text-slate-600">
            {a.automation_mode === 'Assisted' && 'You complete the portal yourself; the data pack on the right gives you copy-ready answers from your profile.'}
            {a.automation_mode === 'Autofill' && 'Opens the portal in a visible Chromium window. You log in / navigate; the agent fills fields it can map from your verified profile. It never clicks buttons.'}
            {a.automation_mode === 'Controlled Automation' && 'Like Autofill, and it may click Save / Next / Back. It always stops before payment, declarations/terms and final submission, and on CAPTCHA / verification codes.'}
          </div>
          {meta?.hosted && a.automation_mode !== 'Assisted' && <Callout kind="info" className="mb-3">You're using the hosted portal. Autofill and Controlled Automation open a browser on <b>your own computer</b>, so run them from the local app (<code>./start.sh</code>). Assisted mode and the data pack work here.</Callout>}
          <Callout kind="warn" className="mb-3"><b>Safeguards:</b> never invents data or essays · never ticks declarations · never pays · never submits without your approval · never bypasses CAPTCHA/MFA/blocks · passwords only from your encrypted vault and never logged.</Callout>
          {!a.portal && <Callout kind="danger" className="mb-3">No application portal URL recorded. Set it on the Overview tab, the course or the university.</Callout>}
          <div className="flex flex-wrap gap-2">
            {!session && <button className="btn-primary" disabled={start.isPending || (!a.portal && a.automation_mode !== 'Assisted')} onClick={() => start.mutate(undefined)}><Play size={14} />{a.automation_mode === 'Assisted' ? 'Start assisted session' : 'Open portal in browser'}</button>}
            {session && <>
              <Badge color={session.status === 'waiting_for_user' ? 'amber' : 'green'}>{session.status.replace(/_/g, ' ')}</Badge>
              <button className="btn-secondary" onClick={() => doScan.mutate(undefined)} disabled={doScan.isPending}><ScanSearch size={14} />Scan page</button>
              <button className="btn-primary" onClick={() => fill.mutate(undefined)} disabled={fill.isPending}><PenLine size={14} />Fill from profile</button>
              {session.status === 'waiting_for_user' && <button className="btn-secondary" onClick={() => resume.mutate(undefined)}>I've done my part – continue</button>}
              <button className="btn-ghost" onClick={() => stop.mutate(undefined)}><Square size={14} />Stop</button>
            </>}
          </div>
          {session?.stop_reason && <Callout kind="warn" className="mt-3">{session.stop_reason}</Callout>}
          {scan && !scan.stopped && (
            <div className="mt-4">
              <div className="mb-2 text-xs text-slate-500">{scan.title} · {scan.url}</div>
              <table className="w-full text-xs">
                <thead className="bg-slate-50"><tr>{['Field', 'Plan', 'Value / reason'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {scan.plan.filter((p: any) => p.action !== 'skip').map((p: any, i: number) => (
                    <tr key={i}><td className="td text-xs">{p.field.label || p.field.name || p.field.id}</td><td className="td"><Badge color={p.action === 'fill' || p.action === 'select' ? 'green' : p.action === 'blocked' ? 'red' : 'amber'}>{p.action === 'needs_user' ? 'needs you' : p.action}</Badge></td><td className="td text-xs">{p.value ? <b>{p.value}</b> : null} <span className="text-slate-500">{p.reason}</span></td></tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3"><div className="label">Buttons on this page</div>
                <div className="flex flex-wrap gap-1.5">
                  {scan.buttons.filter((b: any) => b.text).map((b: any) => (
                    <button key={b.selector} className={clsx('btn-sm btn', b.allowed ? 'btn-secondary' : 'cursor-not-allowed border border-dashed border-slate-300 text-slate-400')} disabled={!b.allowed} title={b.allowed ? 'Agent may click' : b.class === 'submit' ? 'Requires approval (Review & submission tab)' : b.class === 'payment' ? 'The agent never pays' : 'Not allowed in this mode – click it yourself'} onClick={() => click.mutate(b.selector)}>
                      {b.class === 'submit' || b.class === 'payment' ? <ShieldAlert size={12} /> : null}{b.text} <span className="opacity-60">({b.class})</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
          {scan?.stopped && <Callout kind="warn" className="mt-3">{scan.reason}</Callout>}
        </Card>
        <Card title="Log manual activity (Assisted mode)">
          <div className="flex flex-wrap gap-2">
            {['Opened portal', 'Created portal account', 'Filled personal details', 'Filled academic details', 'Uploaded documents myself', 'Saved draft', 'Paid application fee myself'].map((x) => <button key={x} className="btn-secondary btn-sm" onClick={() => logAct.mutate(x)}>{x}</button>)}
          </div>
          <div className="mt-2 text-xs text-slate-500">To update progress use the Sections tab and the milestone checklist.</div>
        </Card>
        <Card title="Activity log" bodyClass="p-0 max-h-96 overflow-y-auto"><ActionLog actions={a.automation} /></Card>
      </div>
      <Card title="Autofill data pack (from your profile)" className="xl:col-span-2" bodyClass="max-h-[800px] overflow-y-auto">
        {!pack ? <Spinner /> : <>
          {pack.profileGaps.missingCore.length + pack.profileGaps.missingUseful.length > 0 && <Callout kind="warn" className="mb-3">Profile gaps: {[...pack.profileGaps.missingCore, ...pack.profileGaps.missingUseful].join(', ')}. <Link to="/profile" className="link">Edit profile</Link></Callout>}
          {pack.pack.map((g: any) => (
            <div key={g.group} className="mb-3">
              <div className="label">{g.group}</div>
              {g.items.map((it: any) => (
                <div key={it.key} className="flex items-start gap-2 border-b border-slate-100 py-1 text-sm">
                  <span className="w-36 shrink-0 text-slate-500">{it.label}</span>
                  {it.missing ? <span className="text-xs italic text-amber-600">missing – add to profile</span> : <span className="flex-1 whitespace-pre-wrap">{it.value}</span>}
                  {!it.missing && <button className="btn-ghost btn-sm" onClick={() => copy(it.value)}><Copy size={12} /></button>}
                </div>
              ))}
            </div>
          ))}
          <div className="label mt-2">Reminders</div>
          <ul className="list-disc pl-5 text-xs text-slate-600">{pack.reminders.map((r: string) => <li key={r}>{r}</li>)}</ul>
        </>}
      </Card>
    </div>
  );
}

function Submission({ a }: { a: any }) {
  const { data: ov } = useApi<any>(['automation-overview'], '/automation/overview');
  const session = ov?.sessions?.find((s: any) => s.application_id === a.id && s.live);
  const pending = a.approvals.find((x: any) => x.status === 'Pending');
  const approved = a.approvals.find((x: any) => x.status === 'Approved');
  const [confirmText, setConfirmText] = useState('');
  const [ev, setEv] = useState<any>(null);
  const request = useAction(() => api(`/applications/${a.id}/approval-request`, { method: 'POST', body: { kind: 'Final submission' } }), { success: 'Review snapshot created' });
  const decide = useAction((b: any) => api(`/approvals/${b.id}/decide`, { method: 'POST', body: b }), { success: (r: any) => 'Decision recorded', onSuccess: () => setConfirmText('') });
  const submit = useAction(() => api(`/automation/sessions/${session.id}/submit`, { method: 'POST' }), { success: (r: any) => (r.verified ? `Submitted and verified${r.reference ? ` – ref ${r.reference}` : ''}` : 'Submit clicked but NOT verified – check portal/email') });
  const record = useAction((b: any) => api(`/applications/${a.id}/submission`, { method: 'POST', body: b }), { success: 'Submission recorded', onSuccess: () => setEv(null) });
  const snap = pending?.snapshot_json;

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="1 · Final review & approval">
        <ol className="mb-3 list-decimal space-y-0.5 pl-5 text-sm text-slate-600">
          <li>Complete the available fields (yourself or with the agent).</li><li>Create a review snapshot: entered data, missing sections, documents, fee and completion.</li>
          <li>Review everything, then approve or reject.</li><li>Only after approval can the agent click Submit (Controlled mode) – or submit yourself.</li><li>Submission counts only with evidence (confirmation page, email, number).</li>
        </ol>
        {!pending && <button className="btn-primary" onClick={() => request.mutate(undefined)}>Create review snapshot</button>}
        {pending && snap && (
          <div className="rounded-lg border border-amber-300 bg-amber-50/50 p-3 text-sm">
            <div className="mb-2 font-medium">Review snapshot · {fmtDateTime(snap.taken_at)}</div>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Program" value={`${snap.program} – ${snap.university}`} /><Stat label="Intake / deadline" value={`${snap.intake} · ${snap.deadline ?? 'no deadline'}`} />
              <Stat label="Completion" value={`${snap.completion.percent}% (${snap.completion.completed}/${snap.completion.applicable})`} /><Stat label="Eligibility" value={snap.eligibility} />
              <Stat label="Fee" value={`${money(snap.fee.amount, snap.fee.currency)} · waiver: ${snap.fee.waiver_status}${snap.fee.paid ? ' · paid' : ' · NOT paid'}`} />
            </div>
            {snap.missing_sections.length > 0 && <Callout kind="warn" className="mt-2">Incomplete sections: {snap.missing_sections.join(', ')}</Callout>}
            <div className="mt-2"><div className="label">Documents</div><div className="flex flex-wrap gap-1">{snap.documents.filter((d: any) => d.required).map((d: any) => <Badge key={d.name} color={['Ready', 'Submitted', 'Not Required'].includes(d.status) ? 'green' : 'red'}>{d.name}: {d.status}</Badge>)}</div></div>
            {snap.filled_fields?.length > 0 && <div className="mt-2"><div className="label">Fields filled by the agent</div><div className="text-xs text-slate-600">{snap.filled_fields.map((f: any) => f.label).join(' · ')}</div></div>}
            <div className="mt-3">
              <Field label={<>Type <code className="rounded bg-white px-1">I have reviewed this application</code> to approve</>}><input className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} /></Field>
              <div className="mt-2 flex gap-2">
                <button className="btn-primary" disabled={confirmText !== 'I have reviewed this application'} onClick={() => decide.mutate({ id: pending.id, decision: 'Approved', confirm: confirmText })}>Approve final submission</button>
                <button className="btn-secondary" onClick={() => decide.mutate({ id: pending.id, decision: 'Rejected', note: prompt('Reason (optional)') ?? '' })}>Reject</button>
              </div>
            </div>
          </div>
        )}
        {approved && <Callout kind="success" className="mt-3">Approved {fmtDateTime(approved.decided_at)} (valid 24 h, single use).</Callout>}
        {approved && session && a.automation_mode === 'Controlled Automation' && <button className="btn-danger mt-3" onClick={() => { if (confirm('The agent will click the Submit button on the current portal page. Continue?')) submit.mutate(undefined); }}><Send size={14} />Agent: submit now (approved)</button>}
        {approved && (!session || a.automation_mode !== 'Controlled Automation') && <div className="mt-2 text-xs text-slate-500">Submit yourself in the portal, then record the evidence →</div>}
        <div className="mt-4"><div className="label">Approval history</div>
          {a.approvals.map((x: any) => <div key={x.id} className="text-xs text-slate-600">{fmtDateTime(x.requested_at)} · {x.kind} · <StatusBadge status={x.status} /> {x.decision_note}</div>)}
          {!a.approvals.length && <div className="text-xs text-slate-400">None</div>}
        </div>
      </Card>
      <Card title="2 · Submission & verification" actions={<button className="btn-primary btn-sm" onClick={() => setEv({ evidence_type: 'Confirmation page' })}>Record submission</button>}>
        <Callout className="mb-3">An application is only marked Submitted with evidence. Without evidence it becomes “Submission Attempted – Verification Pending”.</Callout>
        {!a.submissions.length ? <Empty title="No submission recorded" /> : (
          <ul className="divide-y divide-slate-100 text-sm">{a.submissions.map((s: any) => <li key={s.id} className="py-2"><StatusBadge status={s.verification_status} /> {fmtDateTime(s.attempted_at)} · {s.evidence_type ?? 'no evidence'} {s.confirmation_ref && <b>· Ref {s.confirmation_ref}</b>}<div className="text-xs text-slate-500">{s.notes}</div></li>)}</ul>
        )}
        {a.submitted_at && <div className="mt-2 text-sm">Submitted at <b>{fmtDateTime(a.submitted_at)}</b>{a.confirmation_ref && <> · confirmation <b>{a.confirmation_ref}</b></>}</div>}
      </Card>
      <Modal open={!!ev} onClose={() => setEv(null)} title="Record submission" footer={<button className="btn-primary" onClick={() => record.mutate(ev)}>Save</button>}>
        {ev && <div className="space-y-3">
          <Field label="Evidence"><Select value={ev.evidence_type} onChange={(v) => setEv({ ...ev, evidence_type: v || null })} placeholder="No evidence yet (attempted)" options={['Confirmation page', 'Confirmation email', 'Portal status', 'Confirmation number', 'Manual']} /></Field>
          <Field label="Confirmation / reference number"><input className="input" value={ev.confirmation_ref ?? ''} onChange={(e) => setEv({ ...ev, confirmation_ref: e.target.value })} /></Field>
          <Field label="Submitted at"><input className="input" type="datetime-local" onChange={(e) => setEv({ ...ev, submitted_at: e.target.value ? new Date(e.target.value).toISOString() : undefined })} /></Field>
          <Field label="Notes"><input className="input" value={ev.notes ?? ''} onChange={(e) => setEv({ ...ev, notes: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}
