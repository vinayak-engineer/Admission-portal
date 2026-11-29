import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Pause, RotateCcw, Save } from 'lucide-react';
import { api, fmtDateTime, relTime, useAction, useApi } from '../lib/api';
import { Badge, Callout, Card, Empty, Field, Kpi, ListInput, PageHeader, Select, Spinner, StatusBadge, Tabs, clsx } from '../components/ui';
import { ActionLog } from './ApplicationDetail';
import { AUTOMATION_MODES, PROGRAM_CATEGORIES, FREQUENCIES } from '../../../shared/constants';

const FREQ_LABEL: Record<string, string> = { hourly: 'Hourly', daily: 'Daily', every_3_days: 'Every 3 days', weekly: 'Weekly', every_2_weeks: 'Every 2 weeks', monthly: 'Monthly' };

export default function Automation() {
  const [tab, setTab] = useState<'discovery' | 'applications' | 'jobs' | 'log'>('discovery');
  const { data: st } = useApi<any>(['discovery-status'], '/discovery/status', { refetchInterval: (q: any) => (q.state.data?.running ? 3000 : 20000) } as any);
  const { data: ov } = useApi<any>(['automation-overview'], '/automation/overview', { refetchInterval: 10000 });
  const { data: settings } = useApi<any>(['settings'], '/settings');
  const runNow = useAction((b: any) => api('/discovery/run', { method: 'POST', body: b }), { success: 'Discovery started' });
  const pause = useAction(() => api(`/discovery/${st?.job?.paused ? 'resume' : 'pause'}`, { method: 'POST' }), { success: (r: any) => 'Updated' });
  const jobUpd = useAction(({ name, ...b }: any) => api(`/jobs/${name}`, { method: 'PATCH', body: b }), { success: 'Schedule updated' });
  const jobRun = useAction((name: string) => api(`/jobs/${name}/run`, { method: 'POST' }), { success: 'Job finished' });
  const autoSettings = useAction((v: any) => api('/settings/automation', { method: 'PUT', body: { value: v } }), { success: 'Automation settings saved' });
  const { data: allActions } = useApi<any[]>(['actions'], tab === 'log' ? '/automation/actions' : null);
  if (!st || !ov || !settings) return <Spinner />;
  const lastFailed = st.last && st.last.failed_searches > 0;
  const auto = settings.settings.automation;

  return (
    <div>
      <PageHeader title="Automation Center" subtitle="Scheduled discovery, page monitoring, reminders, backups and the application automation agent." />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Kpi label="Discovery" value={st.running ? 'Running…' : st.job?.paused ? 'Paused' : 'Active'} color={st.running ? 'amber' : st.job?.paused ? 'slate' : 'green'} />
        <Kpi label="Last run" value={st.last ? relTime(st.last.started_at) : 'never'} hint={st.last?.status} />
        <Kpi label="Next run" value={st.job?.paused ? 'paused' : st.job?.next_run_at ? relTime(st.job.next_run_at) : 'not set'} hint={st.job?.next_run_at ? fmtDateTime(st.job.next_run_at) : FREQ_LABEL[st.job?.frequency]} />
        <Kpi label="Universities scanned" value={st.totals.universities_scanned} hint={`${st.totals.sources_checked} official pages checked`} />
        <Kpi label="Programs discovered" value={st.totals.programs_added} color="indigo" />
        <Kpi label="Programs updated" value={st.totals.programs_updated} color="blue" />
        <Kpi label="Notifications" value={st.totals.notifications} color="violet" />
        <Kpi label="Failed searches" value={st.totals.failed} color={st.totals.failed ? 'red' : 'slate'} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'discovery', label: 'Discovery engine' }, { key: 'applications', label: `Application automation${ov.pendingApprovals.length ? ` (${ov.pendingApprovals.length} approvals)` : ''}` }, { key: 'jobs', label: 'Scheduled jobs' }, { key: 'log', label: 'Automation logs' }]} />

      {tab === 'discovery' && (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-4">
            <Card title="Controls">
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" disabled={st.running} onClick={() => runNow.mutate({})}><Play size={14} />Run discovery now</button>
                <button className="btn-secondary" disabled={st.running} onClick={() => runNow.mutate({ providers: ['page_monitor'] })}>Check official pages only</button>
                <button className="btn-secondary" onClick={() => pause.mutate(undefined)}>{st.job?.paused ? <><Play size={14} />Resume schedule</> : <><Pause size={14} />Pause schedule</>}</button>
                {lastFailed && <button className="btn-secondary" disabled={st.running} onClick={() => runNow.mutate({ retryOf: st.last.id })}><RotateCcw size={14} />Retry failed ({st.last.failed_searches})</button>}
              </div>
              <div className="mt-3">
                <Field label="Schedule"><Select value={st.job?.frequency} onChange={(v) => jobUpd.mutate({ name: 'discovery', frequency: v, next_run_at: new Date(Date.now() + 60_000).toISOString() })} options={FREQUENCIES.map((f) => ({ value: f, label: FREQ_LABEL[f] }))} /></Field>
              </div>
              <div className="mt-3 text-xs text-slate-500">{st.monitoredSources} official pages monitored · {st.pendingChanges} change(s) awaiting review in <Link to="/discovery" className="link">Discovery & Notifications</Link></div>
            </Card>
            <Card title="Mode & external services">
              <Callout kind={st.aiConfigured ? 'success' : 'warn'} className="mb-2">{st.mode}</Callout>
              {st.externalServices.map((s: any) => (
                <div key={s.name} className="mb-2 text-sm"><div className="flex items-center gap-2 font-medium">{s.name}<Badge color={s.used ? 'green' : 'slate'}>{s.used ? 'in use' : 'off'}</Badge></div><div className="text-xs text-slate-500">{s.data}</div></div>
              ))}
              {!st.aiConfigured && <div className="text-xs">Add an Anthropic API key in <Link to="/settings" className="link">Settings → AI provider</Link> to enable web research (finding new programs, intakes, deadlines, requirements).</div>}
              {st.plannedTasks.length > 0 && <div className="mt-2"><div className="label">Next run will research</div><ul className="list-disc pl-5 text-xs text-slate-600">{st.plannedTasks.map((t: string) => <li key={t}>{t}</li>)}</ul></div>}
            </Card>
          </div>
          <DiscoveryConfig />
        </div>
      )}

      {tab === 'applications' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card title="Agent settings">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Default mode for new applications"><Select value={auto.default_mode} onChange={(v) => autoSettings.mutate({ ...auto, default_mode: v })} options={[...AUTOMATION_MODES]} /></Field>
              <Field label="Browser"><Select value={auto.headless ? '1' : ''} onChange={(v) => autoSettings.mutate({ ...auto, headless: v === '1' })} options={[{ value: '', label: 'Visible window (recommended)' }, { value: '1', label: 'Headless (hidden)' }]} /></Field>
              <Field label="Action delay (ms)"><input className="input" type="number" defaultValue={auto.slow_mo_ms} onBlur={(e) => autoSettings.mutate({ ...auto, slow_mo_ms: Number(e.target.value) })} /></Field>
            </div>
            <Callout className="mt-3">Per-application mode is set on each application. Test the agent safely against the built-in <a className="link" href="/mock-portal/" target="_blank" rel="noreferrer">mock portal</a> (set it as an application's portal URL).</Callout>
          </Card>
          <Card title="Approvals waiting for you" bodyClass="p-0">
            {!ov.pendingApprovals.length ? <Empty title="No pending approvals" /> : <ul className="divide-y divide-slate-100">{ov.pendingApprovals.map((p: any) => <li key={p.id} className="px-4 py-2 text-sm"><Link to={`/applications/${p.application_id}?tab=submission`} className="link">{p.program_name}</Link> <span className="text-slate-500">{p.university_name} · {p.kind} · {relTime(p.requested_at)}</span></li>)}</ul>}
          </Card>
          <Card title="Sessions" className="xl:col-span-2" bodyClass="p-0">
            {!ov.sessions.length ? <Empty title="No automation sessions yet">Open an application → Automation tab → start a session.</Empty> : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50"><tr>{['Started', 'Application', 'Mode', 'Status', 'Stop reason', 'Filled', 'Live'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {ov.sessions.map((s: any) => (
                    <tr key={s.id}><td className="td whitespace-nowrap text-xs">{fmtDateTime(s.started_at)}</td><td className="td"><Link to={`/applications/${s.application_id}?tab=automation`} className="link">{s.program_name}</Link><div className="text-xs text-slate-500">{s.university_name}</div></td><td className="td">{s.mode}</td><td className="td"><StatusBadge status={s.status.replace(/_/g, ' ')} /></td><td className="td text-xs">{s.stop_reason}</td><td className="td">{s.summary_json?.filled?.length ?? 0}</td><td className="td">{s.live ? <Badge color="green">open</Badge> : '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Tasks requiring manual intervention" bodyClass="p-0 max-h-96 overflow-y-auto"><ActionLog actions={ov.interventions} /></Card>
          <Card title="Automation errors" bodyClass="p-0 max-h-96 overflow-y-auto"><ActionLog actions={ov.errors} /></Card>
        </div>
      )}

      {tab === 'jobs' && (
        <Card bodyClass="p-0">
          <table className="w-full text-sm">
            <thead className="bg-slate-50"><tr>{['Job', 'Frequency', 'Enabled', 'Last run', 'Next run', 'Last result', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {settings.jobs.map((j: any) => (
                <tr key={j.id}>
                  <td className="td"><div className="font-medium">{j.name}</div><div className="text-xs text-slate-500">{j.description}</div></td>
                  <td className="td w-44"><Select value={j.frequency} onChange={(v) => jobUpd.mutate({ name: j.name, frequency: v })} options={['hourly', ...FREQUENCIES].map((f) => ({ value: f, label: FREQ_LABEL[f] }))} /></td>
                  <td className="td"><input type="checkbox" checked={!!j.enabled && !j.paused} onChange={(e) => jobUpd.mutate({ name: j.name, enabled: e.target.checked, paused: !e.target.checked })} /></td>
                  <td className="td text-xs">{fmtDateTime(j.last_run_at)}</td>
                  <td className="td text-xs">{fmtDateTime(j.next_run_at)}</td>
                  <td className={clsx('td max-w-xs text-xs', j.last_status === 'error' && 'text-rose-600')}>{j.last_error ?? j.last_status}</td>
                  <td className="td">{j.name !== 'discovery' ? <button className="btn-secondary btn-sm" disabled={jobRun.isPending} onClick={() => jobRun.mutate(j.name)}>Run now</button> : <button className="btn-secondary btn-sm" onClick={() => runNow.mutate({})}>Run now</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {tab === 'log' && <Card title="All automation actions (latest 500)" bodyClass="p-0 max-h-[70vh] overflow-y-auto">{allActions ? <ActionLog actions={allActions} /> : <Spinner />}</Card>}
    </div>
  );
}

function DiscoveryConfig() {
  const { data } = useApi<any>(['discovery-config'], '/discovery/config');
  const [o, setO] = useState<any>(null);
  useEffect(() => { if (data) setO(data); }, [data]);
  const save = useAction((b: any) => api('/discovery/config', { method: 'PUT', body: b }), { success: 'Discovery scope saved' });
  if (!o) return <Spinner />;
  const toggle = (k: string, v: any) => setO({ ...o, [k]: o[k]?.includes(v) ? o[k].filter((x: any) => x !== v) : [...(o[k] ?? []), v] });
  const chips = (k: string, opts: any[], label?: (x: any) => string) => (
    <div className="flex flex-wrap gap-1">{opts.map((x) => <button key={String(x)} type="button" onClick={() => toggle(k, x)} className={clsx('rounded-full border px-2.5 py-0.5 text-xs', o[k]?.includes(x) ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white')}>{label ? label(x) : x}</button>)}</div>
  );
  const yr = new Date().getFullYear();
  return (
    <Card title="Search scope" className="xl:col-span-2" actions={<button className="btn-primary btn-sm" onClick={() => save.mutate(o)}><Save size={13} />Save scope</button>}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Providers">{chips('providers', ['page_monitor', 'claude'], (x) => (x === 'page_monitor' ? 'Official page monitor (no key)' : 'Claude web research (API key)'))}</Field>
        <Field label="Tiers to research">{chips('tiers', [1, 2], (x) => `Tier ${x}`)}</Field>
        <Field label="Countries" hint="Empty = your profile's preferred countries"><ListInput value={o.countries} onChange={(v) => setO({ ...o, countries: v })} placeholder="Germany, Ireland, United States…" /></Field>
        <Field label="Regions"><ListInput value={o.regions} onChange={(v) => setO({ ...o, regions: v })} placeholder="Europe, North America…" /></Field>
        <Field label="Specific universities to research" className="md:col-span-2"><ListInput value={o.universities} onChange={(v) => setO({ ...o, universities: v })} placeholder="One per line" /></Field>
        <Field label="Program categories" className="md:col-span-2">{chips('program_categories', [...PROGRAM_CATEGORIES])}</Field>
        <Field label="Degree types">{chips('degree_types', ['Masters', 'Integrated Masters + PhD', 'Doctoral'])}</Field>
        <Field label="Intakes">{chips('seasons', ['Spring', 'Fall', 'Summer', 'Winter'])}</Field>
        <Field label="Intake years">{chips('years', [yr, yr + 1, yr + 2, yr + 3])}</Field>
        <Field label="Max research tasks per run" hint="Bounds API cost"><input className="input" type="number" min={1} max={40} value={o.max_queries_per_run ?? 6} onChange={(e) => setO({ ...o, max_queries_per_run: Number(e.target.value) })} /></Field>
        <Field label="Minimum ranking (top N, optional)"><input className="input" type="number" value={o.min_ranking ?? ''} onChange={(e) => setO({ ...o, min_ranking: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Tuition budget (per year, optional)"><input className="input" value={o.tuition_budget ?? ''} placeholder="e.g. 30000 EUR" onChange={(e) => setO({ ...o, tuition_budget: e.target.value || null })} /></Field>
        <Field label="Scholarship preference"><Select value={o.scholarship_preference} onChange={(v) => setO({ ...o, scholarship_preference: v })} options={['Any', 'Scholarship preferred', 'Scholarship required', 'Fully funded only']} /></Field>
        <Field label="Max program duration (months)"><input className="input" type="number" value={o.max_duration_months ?? ''} onChange={(e) => setO({ ...o, max_duration_months: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Research interests" className="md:col-span-2"><ListInput value={o.research_interests} onChange={(v) => setO({ ...o, research_interests: v })} /></Field>
        <div className="space-y-1 text-sm md:col-span-2">
          <label className="flex items-center gap-2"><input type="checkbox" checked={!!o.auto_add_programs} onChange={(e) => setO({ ...o, auto_add_programs: e.target.checked })} />Automatically add validated new programs (otherwise only notify)</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={!!o.discover_new_universities} onChange={(e) => setO({ ...o, discover_new_universities: e.target.checked })} />Discover new universities (added as Tier 2 for your review)</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={!!o.detect_intake_mentions} onChange={(e) => setO({ ...o, detect_intake_mentions: e.target.checked })} />Flag new Spring/Fall intake mentions on official pages</label>
        </div>
      </div>
    </Card>
  );
}
