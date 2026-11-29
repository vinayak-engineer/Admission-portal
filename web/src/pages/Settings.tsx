import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Upload, Save, Trash2, KeyRound, DatabaseBackup } from 'lucide-react';
import { api, download, fmtDateTime, toast, useAction, useApi } from '../lib/api';
import { Badge, Callout, Card, Empty, Field, ListInput, PageHeader, Select, Spinner, Tabs, clsx } from '../components/ui';
import { DEFAULT_SECTIONS, NOTIFICATION_TYPES } from '../../../shared/constants';

export default function SettingsPage() {
  const [sp] = useSearchParams();
  const [tab, setTab] = useState<'general' | 'rules' | 'ai' | 'security' | 'import' | 'data' | 'audit'>((sp.get('tab') as any) ?? 'general');
  const { data } = useApi<any>(['settings'], '/settings');
  const { data: meta } = useApi<any>(['meta'], '/meta');
  if (!data || !meta) return <Spinner />;
  return (
    <div>
      <PageHeader title="Settings" subtitle="Preferences, rules, providers, security, import/export and backups." />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'general', label: 'General & notifications' }, { key: 'rules', label: 'Eligibility & completion' }, { key: 'ai', label: 'AI & search provider' },
        { key: 'security', label: 'Security & credentials' }, { key: 'import', label: 'Import' }, { key: 'data', label: 'Export & backup' }, { key: 'audit', label: 'Audit log' },
      ]} />
      {tab === 'general' && <General s={data.settings} />}
      {tab === 'rules' && <Rules s={data.settings} />}
      {tab === 'ai' && <AI s={data.settings} meta={meta} />}
      {tab === 'security' && <Security s={data.settings} meta={meta} />}
      {tab === 'import' && <Import />}
      {tab === 'data' && <DataTab />}
      {tab === 'audit' && <Audit />}
    </div>
  );
}

function useSaveSetting(key: string) {
  return useAction((value: any) => api(`/settings/${key}`, { method: 'PUT', body: { value } }), { success: 'Saved' });
}

function General({ s }: { s: any }) {
  const [years, setYears] = useState<string[]>((s.intake_years ?? []).map(String));
  const [seasons, setSeasons] = useState<string[]>(s.season_preference ?? []);
  const [rem, setRem] = useState<string[]>((s.reminder_days ?? []).map(String));
  const [prefs, setPrefs] = useState<any>(s.notification_prefs ?? {});
  const sYears = useSaveSetting('intake_years');
  const sSeasons = useSaveSetting('season_preference');
  const sRem = useSaveSetting('reminder_days');
  const sPrefs = useSaveSetting('notification_prefs');
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Intakes" actions={<button className="btn-primary btn-sm" onClick={() => { sYears.mutate(years.map(Number).filter(Boolean)); sSeasons.mutate(seasons); }}><Save size={13} />Save</button>}>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Intake years you're targeting"><ListInput value={years} onChange={setYears} placeholder="2027, 2028" /></Field>
          <Field label="Spring / Fall preference">
            <div className="flex gap-2">{['Fall', 'Spring', 'Summer', 'Winter'].map((x) => <label key={x} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={seasons.includes(x)} onChange={(e) => setSeasons(e.target.checked ? [...seasons, x] : seasons.filter((y) => y !== x))} />{x}</label>)}</div>
          </Field>
        </div>
        <div className="mt-2 text-xs text-slate-500">Discovery's own years/seasons are configured in Automation Center → Search scope. Preferred countries, budget and preferred universities live in your Applicant Profile.</div>
      </Card>
      <Card title="Deadline reminders" actions={<button className="btn-primary btn-sm" onClick={() => sRem.mutate(rem.map(Number).filter((n) => n > 0))}><Save size={13} />Save</button>}>
        <Field label="Remind me this many days before each deadline" hint="Applies to shortlisted programs and programs with an application"><ListInput value={rem} onChange={setRem} placeholder="30, 14, 7, 3, 1" /></Field>
        <div className="mt-2 text-xs text-slate-500">Delivered as in-app notifications (daily job). Email / desktop / calendar integrations are planned extension points.</div>
      </Card>
      <Card title="Notification preferences" className="xl:col-span-2" actions={<button className="btn-primary btn-sm" onClick={() => sPrefs.mutate(prefs)}><Save size={13} />Save</button>}>
        <div className="grid grid-cols-2 gap-1.5 md:grid-cols-4">
          {NOTIFICATION_TYPES.map((t) => <label key={t} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={prefs[t] !== false} onChange={(e) => setPrefs({ ...prefs, [t]: e.target.checked })} />{t}</label>)}
        </div>
        <div className="mt-2 text-xs text-slate-500">You can also mute individual universities (Edit university → Notification preference).</div>
      </Card>
    </div>
  );
}

function Rules({ s }: { s: any }) {
  const [w, setW] = useState<any>(s.completion_weights);
  const [credit, setCredit] = useState<number>(s.in_progress_credit);
  const [rules, setRules] = useState<any>(s.eligibility_rules);
  const sW = useSaveSetting('completion_weights');
  const sC = useSaveSetting('in_progress_credit');
  const sR = useSaveSetting('eligibility_rules');
  const total = Object.values(w).reduce((a: number, b: any) => a + Number(b || 0), 0);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Completion weights" actions={<button className="btn-primary btn-sm" onClick={() => { sW.mutate(Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Number(v)]))); sC.mutate(Number(credit)); }}><Save size={13} />Save</button>}>
        <div className="grid grid-cols-2 gap-2">
          {DEFAULT_SECTIONS.map((sec) => <Field key={sec.key} label={sec.name}><input className="input" type="number" min={0} value={w[sec.key] ?? sec.weight} onChange={(e) => setW({ ...w, [sec.key]: e.target.value })} /></Field>)}
        </div>
        <div className="mt-2 text-sm">Total: <b>{total}</b> (weights are relative; they don't need to add up to 100). Not-applicable sections are excluded automatically.</div>
        <Field label="Partial credit for “In Progress” / “Requires Review” (0–1)" className="mt-3"><input className="input w-32" type="number" step="0.1" min={0} max={1} value={credit} onChange={(e) => setCredit(Number(e.target.value))} /></Field>
      </Card>
      <Card title="Eligibility rules" actions={<button className="btn-primary btn-sm" onClick={() => sR.mutate(rules)}><Save size={13} />Save</button>}>
        <Callout className="mb-3">Mandatory requirements always dominate. Estimates are never used to declare you eligible – they only appear as “requires manual verification”.</Callout>
        <div className="grid gap-3">
          <Field label="CGPA → percentage estimate multiplier" hint="Shown as an estimate only (many Indian universities use 9.5). Enter your official equivalent in the profile for exact checks."><input className="input w-32" type="number" step="0.05" value={rules.cgpa_to_percentage_multiplier} onChange={(e) => setRules({ ...rules, cgpa_to_percentage_multiplier: Number(e.target.value) })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!rules.moi_counts_as_english_proof} onChange={(e) => setRules({ ...rules, moi_counts_as_english_proof: e.target.checked })} />Treat English medium of instruction as meeting the English requirement where the program lists an MOI waiver</label>
          <Field label="Warn about incomplete applications/documents this many days before the deadline"><input className="input w-32" type="number" value={rules.deadline_warning_days} onChange={(e) => setRules({ ...rules, deadline_warning_days: Number(e.target.value) })} /></Field>
        </div>
      </Card>
    </div>
  );
}

function AI({ s, meta }: { s: any; meta: any }) {
  const [ai, setAi] = useState<any>({ ...s.ai, api_key: '', gemini_key: '', tavily_key: '' });
  const save = useSaveSetting('ai');
  const keys = meta.researchKeys ?? {};
  const engine = meta.researchProvider;
  const keyField = ({ k, label, set, placeholder, hint }: { k: string; label: string; set: boolean; placeholder: string; hint: ReactNode }) => (
    <Field label={<span className="flex items-center gap-2">{label}{set ? <Badge color="green">saved</Badge> : <Badge color="amber">not set</Badge>}</span>} hint={hint}>
      <div className="flex gap-2">
        <input className="input font-mono" type="password" autoComplete="off" placeholder={set ? '•••••••• (saved – paste a new key to replace)' : placeholder} value={ai[k]} onChange={(e) => setAi({ ...ai, [k]: e.target.value })} />
        {set && <button className="btn-ghost btn-sm" title="Remove saved key" onClick={() => confirm(`Remove the saved ${label}?`) && save.mutate({ [k]: '' })}><Trash2 size={12} /></button>}
      </div>
    </Field>
  );
  const saveKeys = () => {
    const body: any = { research_provider: ai.research_provider ?? 'auto', model: ai.model, effort: ai.effort, gemini_model: ai.gemini_model || undefined };
    for (const k of ['api_key', 'gemini_key', 'tavily_key']) if (ai[k]?.trim()) body[k] = ai[k].trim();
    save.mutate(body);
    setAi({ ...ai, api_key: '', gemini_key: '', tavily_key: '' });
  };
  return (
    <div className="space-y-4">
      <Callout kind={engine ? 'success' : 'warn'}>
        {engine === 'free' ? <>Automatic research is <b>on</b>, using the free engine (Tavily search + Google Gemini).</>
          : engine === 'anthropic' ? <>Automatic research is <b>on</b>, using Claude (Anthropic).</>
          : <>Automatic research is <b>off</b>: add the two free keys below (Tavily + Gemini) or an Anthropic key, then click <b>Save keys</b>. Universities you've added start researching right away.</>}
      </Callout>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={<span className="flex items-center gap-2">Free research engine <Badge color="green">free</Badge></span>} actions={<button className="btn-primary btn-sm" onClick={saveKeys}><Save size={13} />Save keys</button>}>
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li><b>Tavily</b> (finds the official pages): sign up free at <a className="link" href="https://app.tavily.com" target="_blank" rel="noreferrer">app.tavily.com</a> – no card needed – and copy your API key (starts with <code>tvly-</code>). Free plan: 1,000 credits/month ≈ 100–150 universities.</li>
            <li><b>Google Gemini</b> (reads the pages): sign in at <a className="link" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a> with a Google account and click <b>Create API key</b>.</li>
            <li>Paste both keys below and click <b>Save keys</b>.</li>
          </ol>
          <div className="grid gap-3">
            {keyField({ k: "tavily_key", label: "Tavily API key", set: !!keys.tavily, placeholder: "tvly-…", hint: "Stored encrypted. Used only to search university websites." })}
            {keyField({ k: "gemini_key", label: "Gemini API key", set: !!keys.gemini, placeholder: "AIza…", hint: "Stored encrypted. On Google's free tier, content you send may be used to improve Google's products – only university names and public web pages are sent, never your profile." })}
            <Field label="Gemini model" hint="Leave as is unless Google retires it."><input className="input font-mono" value={ai.gemini_model ?? ''} placeholder="gemini-3.8-flash" onChange={(e) => setAi({ ...ai, gemini_model: e.target.value })} /></Field>
          </div>
          <div className="mt-3 text-xs text-slate-500">When a free limit is reached (Tavily's monthly credits or Gemini's daily limit) research pauses and continues automatically when the limit resets.</div>
        </Card>
        <Card title="Anthropic Claude (paid, optional)" actions={<button className="btn-primary btn-sm" onClick={saveKeys}><Save size={13} />Save keys</button>}>
          <div className="grid gap-3">
            {keyField({ k: "api_key", label: "Anthropic API key", set: !!keys.anthropic, placeholder: "sk-ant-…", hint: "Optional. Claude searches the web itself and usually gives more complete results; it costs money per university. Also enables the weekly discovery of new programs." })}
            <Field label="Claude model"><Select value={ai.model} onChange={(v) => setAi({ ...ai, model: v })} options={['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']} /></Field>
            <Field label="Research effort"><Select value={ai.effort} onChange={(v) => setAi({ ...ai, effort: v })} options={['low', 'medium', 'high']} /></Field>
          </div>
        </Card>
      </div>
      <Card title="Which engine to use">
        <Field label="Research engine" hint="Automatic: uses Claude if an Anthropic key is saved, otherwise the free engine."><Select className="max-w-md" value={ai.research_provider ?? 'auto'} onChange={(v) => { setAi({ ...ai, research_provider: v }); save.mutate({ research_provider: v }); }} options={[{ value: 'auto', label: 'Automatic' }, { value: 'free', label: 'Always the free engine (Tavily + Gemini)' }, { value: 'anthropic', label: 'Always Claude (Anthropic)' }]} /></Field>
        <div className="mt-2 text-xs text-slate-500">Data sent for research: university names, your search areas (program categories, degree types, intake years) and public web pages. Your applicant profile is never sent.</div>
      </Card>
    </div>
  );
}

function Security({ s, meta }: { s: any; meta: any }) {
  const { data: creds } = useApi<any[]>(['credentials'], '/credentials');
  const [c, setC] = useState<any>({});
  const add = useAction((b: any) => api('/credentials', { method: 'POST', body: b }), { success: 'Credential stored encrypted', onSuccess: () => setC({}) });
  const del = useAction((id: number) => api(`/credentials/${id}`, { method: 'DELETE' }), { success: 'Credential deleted' });
  const auto = s.automation;
  const saveAuto = useSaveSetting('automation');
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title={<span className="flex items-center gap-2"><KeyRound size={15} />Portal credential vault</span>}>
        <Callout className="mb-3">Passwords are encrypted with AES-256-GCM. The master key is stored in {meta.keyStorage === 'keychain' ? 'your macOS Keychain' : meta.keyStorage === 'file' ? 'a 0600 key file in data/' : 'memory'}. They are never shown again, never returned by the API and never written to logs. Link a credential to an application to let the agent fill the login/registration password field.</Callout>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Label *"><input className="input" value={c.label ?? ''} onChange={(e) => setC({ ...c, label: e.target.value })} placeholder="e.g. University X portal" /></Field>
          <Field label="Portal URL"><input className="input" value={c.portal_url ?? ''} onChange={(e) => setC({ ...c, portal_url: e.target.value })} /></Field>
          <Field label="Username / email"><input className="input" autoComplete="off" value={c.username ?? ''} onChange={(e) => setC({ ...c, username: e.target.value })} /></Field>
          <Field label="Password *"><input className="input" type="password" autoComplete="new-password" value={c.password ?? ''} onChange={(e) => setC({ ...c, password: e.target.value })} /></Field>
        </div>
        <button className="btn-primary btn-sm mt-2" disabled={!c.label || !c.password} onClick={() => add.mutate(c)}>Store encrypted</button>
        <div className="mt-4 divide-y divide-slate-100">
          {(creds ?? []).map((x) => <div key={x.id} className="flex items-center gap-2 py-1.5 text-sm"><span className="font-medium">{x.label}</span><span className="text-slate-500">{x.username}</span><span className="truncate text-xs text-slate-400">{x.portal_url}</span><button className="btn-ghost btn-sm ml-auto" onClick={() => confirm('Delete this credential?') && del.mutate(x.id)}><Trash2 size={12} /></button></div>)}
          {!creds?.length && <div className="py-2 text-sm text-slate-500">No credentials stored.</div>}
        </div>
      </Card>
      <Card title="Privacy & access">
        <ul className="space-y-2 text-sm text-slate-700">
          <li>• The server listens on <b>127.0.0.1 only</b> – not reachable from your network or the internet.</li>
          <li>• Requests with a non-localhost Host header are rejected (DNS-rebinding protection); changes require a custom header other websites can't send.</li>
          <li>• No document uploads exist anywhere. Document contents are never stored or read.</li>
          <li>• The database file and backups are created with owner-only permissions (0600).</li>
          <li>• Browser automation uses a separate Chromium profile per application in <code>data/browser-profile</code> (owner-only). Delete that folder to clear portal sessions/cookies.</li>
          <li>• Logs redact anything that looks like a password, token or API key.</li>
        </ul>
        <div className="mt-4 rounded-lg border border-slate-200 p-3">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={!!auto.allow_local_file_references} onChange={(e) => saveAuto.mutate({ ...auto, allow_local_file_references: e.target.checked })} />
            <span><b>Allow local file-name references on document checklist items</b> (off by default). Stores only the text you type (e.g. “~/Documents/SOP_v3.pdf”) – files are never opened, read or uploaded.</span></label>
        </div>
      </Card>
    </div>
  );
}

function Import() {
  const { data: meta } = useApi<any>(['meta'], '/meta');
  const [entity, setEntity] = useState<'universities' | 'programs'>('programs');
  const [file, setFile] = useState<{ name: string; b64: string } | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [analysis, setAnalysis] = useState<any>(null);
  const [decisions, setDecisions] = useState<Record<number, string>>({});
  const [result, setResult] = useState<any>(null);
  const onFile = (f: File) => {
    const max = meta?.hosted ? 3 : 15;
    if (f.size > max * 1024 * 1024) return toast(`File too large (max ${max} MB${meta?.hosted ? ' on the hosted portal – split it or use the local app' : ''})`, 'error');
    const r = new FileReader();
    r.onload = () => { const s = String(r.result); setFile({ name: f.name, b64: s.slice(s.indexOf(',') + 1) }); setPreview(null); setAnalysis(null); setResult(null); };
    r.readAsDataURL(f);
  };
  const doPreview = useAction(() => api('/import/preview', { method: 'POST', body: { entity, filename: file!.name, content_base64: file!.b64 } }), { onSuccess: (r: any) => { setPreview(r); setMapping(r.suggestedMapping); setAnalysis(null); } });
  const doAnalyze = useAction(() => api('/import/analyze', { method: 'POST', body: { entity, rows: preview.rows, mapping } }), {
    onSuccess: (r: any) => { setAnalysis(r); setDecisions(Object.fromEntries(r.results.map((x: any) => [x.row, x.action === 'create' ? 'create' : 'skip']))); },
  });
  const doCommit = useAction(() => api('/import/commit', { method: 'POST', body: { entity, rows: preview.rows, mapping, decisions } }), { success: (r: any) => `Imported: ${r.created} created, ${r.updated} updated, ${r.skipped} skipped`, onSuccess: setResult });
  return (
    <div className="space-y-4">
      <Card title="1 · Choose file">
        <Callout className="mb-3">Import your existing Excel (.xlsx) or CSV lists. The file is read once to create records – it is not stored. Nothing is overwritten without you seeing the differences first.</Callout>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="What are you importing?"><Select className="w-56" value={entity} onChange={(v) => { setEntity(v as any); setPreview(null); setAnalysis(null); }} options={[{ value: 'programs', label: 'Courses (with universities, intakes)' }, { value: 'universities', label: 'Universities' }]} /></Field>
          <Field label="Spreadsheet (.xlsx or .csv)"><input type="file" accept=".csv,.xlsx" className="text-sm" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} /></Field>
          <button className="btn-primary" disabled={!file || doPreview.isPending} onClick={() => doPreview.mutate(undefined)}><Upload size={14} />Preview</button>
          <button className="btn-ghost" onClick={() => download(`/import/template/${entity}`)}><Download size={14} />Download template</button>
        </div>
      </Card>
      {preview && (
        <Card title={`2 · Map columns (${preview.totalRows} rows)`} actions={<button className="btn-primary btn-sm" onClick={() => doAnalyze.mutate(undefined)}>Check for duplicates & changes</button>}>
          <div className="grid gap-2 md:grid-cols-3 xl:grid-cols-4">
            {preview.fields.map((f: any) => (
              <Field key={f.key} label={<>{f.label}{f.required && ' *'}</>}><Select value={mapping[f.key] ?? ''} onChange={(v) => setMapping({ ...mapping, [f.key]: v })} placeholder="— not imported —" options={preview.headers} /></Field>
            ))}
          </div>
          <div className="mt-3 overflow-x-auto"><table className="w-full text-xs"><thead className="bg-slate-50"><tr>{preview.headers.map((h: string) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>{preview.rows.slice(0, 5).map((r: any, i: number) => <tr key={i} className="border-t">{preview.headers.map((h: string) => <td key={h} className="px-2 py-1">{r[h]}</td>)}</tr>)}</tbody></table></div>
        </Card>
      )}
      {analysis && (
        <Card title="3 · Review" actions={<button className="btn-primary btn-sm" disabled={doCommit.isPending} onClick={() => doCommit.mutate(undefined)}>Import selected</button>} bodyClass="p-0">
          <div className="flex flex-wrap gap-2 p-3 text-sm">{Object.entries(analysis.counts).map(([k, v]) => <Badge key={k} color={k === 'create' ? 'green' : k === 'update' ? 'amber' : k === 'error' ? 'red' : 'slate'}>{k}: {String(v)}</Badge>)}
            <button className="btn-ghost btn-sm" onClick={() => setDecisions(Object.fromEntries(analysis.results.map((x: any) => [x.row, x.action === 'create' || x.action === 'update' ? x.action : 'skip'])))}>Accept all updates too</button></div>
          <div className="max-h-[480px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50"><tr>{['Row', 'Record', 'Detected', 'Differences (current → file)', 'Action'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100">
                {analysis.results.map((r: any) => (
                  <tr key={r.row} className={clsx(r.action === 'error' && 'bg-rose-50')}>
                    <td className="td text-xs">{r.row + 2}</td><td className="td">{r.label ?? r.message}{r.newUniversity && <Badge color="indigo" className="ml-1">new university</Badge>}</td>
                    <td className="td"><Badge color={r.action === 'create' ? 'green' : r.action === 'update' ? 'amber' : r.action === 'error' ? 'red' : 'slate'}>{r.action}</Badge></td>
                    <td className="td text-xs">{(r.diffs ?? []).map((d: any) => <div key={d.field}><b>{d.field}</b>: <span className="text-rose-600">{String(d.current ?? '∅')}</span> → <span className="text-emerald-700">{String(d.incoming)}</span></div>)}</td>
                    <td className="td w-36">{['create', 'update'].includes(r.action) ? <Select value={decisions[r.row]} onChange={(v) => setDecisions({ ...decisions, [r.row]: v })} options={[{ value: r.action, label: r.action === 'create' ? 'Create' : 'Apply changes' }, { value: 'skip', label: 'Skip' }]} /> : <span className="text-xs text-slate-400">skip</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {result && <Callout kind={result.errors.length ? 'warn' : 'success'}>Created {result.created}, updated {result.updated}, skipped {result.skipped}.{result.errors.length > 0 && <div>{result.errors.slice(0, 10).join(' · ')}</div>}</Callout>}
    </div>
  );
}

function DataTab() {
  const { data: b } = useApi<any>(['backups'], '/backups');
  const create = useAction(() => api('/backups', { method: 'POST' }), { success: (r: any) => `Backup created: ${r.file}` });
  const restore = useAction((file: string) => api('/backups/restore', { method: 'POST', body: { file, confirm: 'RESTORE' } }), { success: 'Database restored (a safety backup of the previous state was made)' });
  const exports: [string, string][] = [['universities', 'University list'], ['courses', 'Course list'], ['applications', 'Applications'], ['shortlist', 'Shortlist'], ['deadlines', 'Deadlines'], ['documents', 'Document readiness'], ['fee-waivers', 'Fee waiver tracker']];
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Export">
        <div className="divide-y divide-slate-100">
          {exports.map(([k, l]) => <div key={k} className="flex items-center gap-2 py-2 text-sm"><span className="flex-1">{l}</span><button className="btn-secondary btn-sm" onClick={() => download(`/export/${k}?format=xlsx`)}><Download size={12} />Excel</button><button className="btn-secondary btn-sm" onClick={() => download(`/export/${k}`)}><Download size={12} />CSV</button></div>)}
          <div className="flex items-center gap-2 py-2 text-sm"><span className="flex-1">Everything (JSON, excludes credentials & API keys)</span><button className="btn-secondary btn-sm" onClick={() => download('/export/full.json')}><Download size={12} />JSON</button></div>
        </div>
      </Card>
      <Card title={<span className="flex items-center gap-2"><DatabaseBackup size={15} />Backups</span>} actions={<button className="btn-primary btn-sm" onClick={() => create.mutate(undefined)}>Back up now</button>}>
        {b?.hosted && <Callout className="mb-2">Your data is in a hosted Turso database, which keeps automatic point-in-time backups (restore them from the Turso dashboard). Use <b>Export → Everything (JSON)</b> for your own copy.</Callout>}
        <div className="mb-2 text-xs text-slate-500">Database: <code>{b?.database}</code><br />Backups folder: <code>{b?.dir}</code> (daily automatic backup, last 20 kept)</div>
        {!b?.files?.length ? <Empty title="No backups yet" /> : (
          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {b.files.map((f: any) => <div key={f.file} className="flex items-center gap-2 py-1.5 text-xs"><span className="flex-1 font-mono">{f.file}</span><span>{(f.size / 1024).toFixed(0)} KB</span><span className="text-slate-500">{fmtDateTime(f.created_at)}</span><button className="btn-secondary btn-sm" onClick={() => confirm(`Restore ${f.file}? Your current data will be replaced (a safety backup is made first).`) && restore.mutate(f.file)}>Restore</button></div>)}
          </div>
        )}
      </Card>
    </div>
  );
}

function Audit() {
  const { data } = useApi<any[]>(['audit'], '/audit?limit=500');
  if (!data) return <Spinner />;
  return (
    <Card bodyClass="p-0 max-h-[70vh] overflow-y-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-slate-50"><tr>{['When', 'Actor', 'Entity', 'Action', 'Details'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">{data.map((a) => <tr key={a.id}><td className="td whitespace-nowrap text-xs">{fmtDateTime(a.at)}</td><td className="td text-xs">{a.actor}</td><td className="td text-xs">{a.entity_type} {a.entity_id ?? ''}</td><td className="td text-xs font-medium">{a.action}</td><td className="td max-w-xl truncate text-xs text-slate-500" title={a.details}>{a.details}</td></tr>)}</tbody>
      </table>
    </Card>
  );
}
