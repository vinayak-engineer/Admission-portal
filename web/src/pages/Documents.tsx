import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, ShieldCheck } from 'lucide-react';
import { api, download, fmtDate, qs, useAction, useApi } from '../lib/api';
import { Badge, Callout, Card, Empty, Kpi, PageHeader, Progress, Select, Spinner, StatusBadge, Tabs, TierBadge } from '../components/ui';
import { DOCUMENT_STATUSES } from '../../../shared/constants';

export default function Documents() {
  const [f, setF] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<'master' | 'all' | 'apps'>('master');
  const { data, isLoading } = useApi<any>(['documents', f], `/documents${qs(f)}`);
  const updMaster = useAction(({ id, ...b }: any) => api(`/document-types/${id}`, { method: 'PATCH', body: b }));
  const updItem = useAction(({ id, ...b }: any) => api(`/application-documents/${id}`, { method: 'PATCH', body: b }));
  const addType = useAction((name: string) => api('/document-types', { method: 'POST', body: { name } }), { success: 'Document type added' });
  if (isLoading || !data) return <Spinner />;
  const s = data.summary;
  const categories = [...new Set(data.catalog.map((c: any) => c.category))] as string[];
  const set = (k: string, v: string) => setF((o) => { const n = { ...o }; if (v) n[k] = v; else delete n[k]; return n; });

  return (
    <div>
      <PageHeader title="Document readiness" subtitle="A checklist only – the portal never uploads, stores, hosts or reads your documents. Your files stay on your PC."
        actions={<><button className="btn-secondary" onClick={() => download('/export/documents?format=xlsx')}><Download size={14} />Excel</button><button className="btn-secondary" onClick={() => download('/export/documents')}><Download size={14} />CSV</button></>} />
      <Callout kind="success" className="mb-4"><ShieldCheck size={14} className="mr-1 inline" />No upload fields exist anywhere in this app. {data.allowLocalReferences ? 'Optional local file-name references are enabled (text only, never read).' : 'Optional local file-name references are disabled (Settings → Security &amp; credentials).'}</Callout>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Required (all applications)" value={s.total_required} />
        <Kpi label="Ready" value={s.ready} color="green" />
        <Kpi label="Pending" value={s.pending} color="amber" />
        <Kpi label="Need revision" value={s.needs_revision} color="red" />
        <Kpi label="Apps with complete documents" value={`${s.apps_complete}/${s.apps_total}`} color="indigo" />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'master', label: `Master checklist (${s.master_ready}/${s.master_total} ready)` }, { key: 'all', label: `All application items (${data.items.length})` }, { key: 'apps', label: 'Per application' }]} />

      {tab === 'master' && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {categories.map((cat) => (
            <Card key={cat} title={cat} bodyClass="p-0">
              <ul className="divide-y divide-slate-100">
                {data.catalog.filter((c: any) => c.category === cat).map((c: any) => (
                  <li key={c.id} className="flex items-center gap-2 px-3 py-1.5">
                    <span className="flex-1 text-sm">{c.name}</span>
                    <Select className="w-36 py-1 text-xs" value={c.status} onChange={(v) => updMaster.mutate({ id: c.id, status: v })} options={[...DOCUMENT_STATUSES]} />
                    <span className="w-16 text-right text-[11px] text-slate-400">{fmtDate(c.last_checked_at)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
          <div className="card flex items-center justify-center p-4"><button className="btn-secondary" onClick={() => { const n = prompt('New document type'); if (n) addType.mutate(n); }}>+ Add document type</button></div>
        </div>
      )}

      {tab === 'all' && (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <Select className="w-56" value={f.doc_key} onChange={(v) => set('doc_key', v)} placeholder="All document types" options={data.catalog.map((c: any) => ({ value: c.doc_key, label: c.name }))} />
            <Select className="w-64" value={f.application_id} onChange={(v) => set('application_id', v)} placeholder="All applications" options={data.perApplication.map((a: any) => ({ value: String(a.id), label: `${a.university_name} – ${a.program_name} (${a.intake})` }))} />
            <Select className="w-32" value={f.tier} onChange={(v) => set('tier', v)} placeholder="All tiers" options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} />
            <Select className="w-44" value={f.status} onChange={(v) => set('status', v)} placeholder="Any status" options={[{ value: 'not_ready', label: 'Not ready' }, ...DOCUMENT_STATUSES.map((x) => ({ value: x, label: x }))]} />
          </div>
          <div className="card overflow-x-auto">
            {!data.items.length ? <Empty title="No checklist items">Create an application to generate its document checklist.</Empty> : (
              <table className="w-full">
                <thead className="border-b bg-slate-50"><tr>{['Document', 'Application', 'Tier', 'Required', 'Needed for', 'Status', 'Notes'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((d: any) => (
                    <tr key={d.id}>
                      <td className="td font-medium">{d.name}</td>
                      <td className="td"><Link to={`/applications/${d.application_id}?tab=documents`} className="link">{d.program_name}</Link><div className="text-xs text-slate-500">{d.university_name} · {d.season} {d.year}</div></td>
                      <td className="td"><TierBadge tier={d.tier} /></td>
                      <td className="td">{d.required ? 'Yes' : 'No'}</td>
                      <td className="td text-xs">{d.required_for}</td>
                      <td className="td w-52"><Select value={d.status ?? 'inherit'} onChange={(v) => updItem.mutate({ id: d.id, status: v })} options={[{ value: 'inherit', label: `Inherit (${d.master_status})` }, ...DOCUMENT_STATUSES.map((x) => ({ value: x, label: x }))]} /></td>
                      <td className="td text-xs text-slate-600">{d.app_specific_requirement ?? d.notes ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === 'apps' && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {!data.perApplication.length && <div className="card col-span-full"><Empty title="No applications yet" /></div>}
          {data.perApplication.map((a: any) => (
            <Link key={a.id} to={`/applications/${a.id}?tab=documents`} className="card block p-4 hover:border-indigo-300">
              <div className="mb-1 flex items-center gap-2"><TierBadge tier={a.tier} /><span className="font-medium">{a.program_name}</span></div>
              <div className="mb-2 text-xs text-slate-500">{a.university_name} · {a.intake}</div>
              <Progress value={a.docs.required ? Math.round((a.docs.ready / a.docs.required) * 100) : 0} />
              <div className="mt-2 flex items-center gap-2 text-xs">{a.docs.complete ? <Badge color="green">All required ready</Badge> : <><StatusBadge status={`${a.docs.pending} Pending`} />{a.docs.needsRevision > 0 && <Badge color="red">{a.docs.needsRevision} need revision</Badge>}</>}</div>
              {!a.docs.complete && <div className="mt-1 truncate text-xs text-slate-500">Missing: {a.docs.missing.join(', ')}</div>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
