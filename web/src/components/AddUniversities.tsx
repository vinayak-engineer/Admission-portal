import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Upload, Sparkles, Trash2, FileSpreadsheet, Type } from 'lucide-react';
import { api, toast, useAction, useApi } from '../lib/api';
import { Badge, Callout, Field, Modal, Select, Tabs, TierBadge } from './ui';

type Row = { name: string; tier: 1 | 2 | null; country: string | null; city?: string | null; website?: string | null; existing?: { id: number; name: string; tier: number } | null };

/** The main way to put universities into the portal: names in, research happens automatically. */
export default function AddUniversities({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'type' | 'file'>('type');
  const [t1, setT1] = useState('');
  const [t2, setT2] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [layout, setLayout] = useState('');
  const [defaultTier, setDefaultTier] = useState<'1' | '2'>('2');
  const [updateTiers, setUpdateTiers] = useState(true);
  const [parsing, setParsing] = useState(false);
  const { data: meta } = useApi<any>(['meta'], open ? '/meta' : null);
  useEffect(() => { if (open) { setT1(''); setT2(''); setRows(null); setWarnings([]); } }, [open]);

  const typed: Row[] = [
    ...t1.split('\n').map((s) => s.trim()).filter(Boolean).map((name) => ({ name, tier: 1 as const, country: null })),
    ...t2.split('\n').map((s) => s.trim()).filter(Boolean).map((name) => ({ name, tier: 2 as const, country: null })),
  ];
  const list: Row[] = tab === 'type' ? typed : (rows ?? []).map((r) => ({ ...r, tier: r.tier ?? (Number(defaultTier) as 1 | 2) }));

  const add = useAction(() => api('/universities/bulk', { method: 'POST', body: { universities: list, research: true, updateTiers } }), {
    onSuccess: (r: any) => {
      toast(`${r.created.length} added${r.existing.length ? `, ${r.existing.length} already in your list` : ''}. ${r.aiConfigured ? `Researching ${r.queued} universit${r.queued === 1 ? 'y' : 'ies'} now…` : 'Add the free research keys in Settings to start research.'}`, 'success');
      onClose();
    },
  });

  const onFile = async (f: File) => {
    const max = meta?.hosted ? 3 : 15;
    if (f.size > max * 1024 * 1024) return toast(`File too large (max ${max} MB)`, 'error');
    setParsing(true);
    try {
      const b64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => { const s = String(r.result); res(s.slice(s.indexOf(',') + 1)); }; r.onerror = rej; r.readAsDataURL(f); });
      const out = await api('/universities/parse-list', { method: 'POST', body: { filename: f.name, content_base64: b64 } });
      setRows(out.universities);
      setWarnings(out.warnings);
      setLayout(out.layout);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setParsing(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} wide title="Add universities"
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={!list.length || add.isPending} onClick={() => add.mutate(undefined)}>
          <Sparkles size={14} />Add {list.length || ''} & research automatically
        </button>
      </>}>
      <p className="mb-3 text-sm text-slate-600">
        Just give the names. For each university the portal searches the official website and fills in the matching
        Master's and Integrated Master's + PhD courses, Spring/Fall intakes, deadlines, entry requirements, fees, fee waivers and scholarships.
      </p>
      {meta && !meta.aiConfigured && (
        <Callout kind="warn" className="mb-3">
          Automatic research needs two free keys (Tavily + Google Gemini) that aren't set yet. You can add the universities now; research starts as soon as you save the keys in{' '}
          <Link to="/settings?tab=ai" className="link" onClick={onClose}>Settings → AI & search provider</Link>.
        </Callout>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'type', label: <span className="inline-flex items-center gap-1"><Type size={14} />Type names</span> }, { key: 'file', label: <span className="inline-flex items-center gap-1"><FileSpreadsheet size={14} />Upload Excel / CSV</span> }]} />
      {tab === 'type' ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={<span className="flex items-center gap-1"><TierBadge tier={1} /> Tier 1 universities – one per line</span>}>
            <textarea className="input font-mono text-sm" rows={10} placeholder={'University of Edinburgh\nTechnical University of Munich\nNational University of Singapore'} value={t1} onChange={(e) => setT1(e.target.value)} />
          </Field>
          <Field label={<span className="flex items-center gap-1"><TierBadge tier={2} /> Tier 2 universities – one per line</span>}>
            <textarea className="input font-mono text-sm" rows={10} placeholder={'University College Dublin\nUniversity of Twente'} value={t2} onChange={(e) => setT2(e.target.value)} />
          </Field>
        </div>
      ) : (
        <div>
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-sm text-slate-600 hover:border-indigo-400">
            <Upload size={20} className="mb-1 text-slate-400" />
            {parsing ? 'Reading file…' : 'Choose your Excel (.xlsx) or CSV file'}
            <span className="mt-1 text-xs text-slate-400">Tiers are detected from a “Tier” column, “Tier 1/Tier 2” columns or sheets, or “Tier 1” heading rows. No column mapping needed.</span>
            <input type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
          {rows && (
            <div className="mt-3">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                <b>{rows.length}</b> universities found{layout && <span className="text-slate-500">({layout})</span>}
                <Badge color="violet">Tier 1: {list.filter((r) => r.tier === 1).length}</Badge>
                <Badge color="cyan">Tier 2: {list.filter((r) => r.tier === 2).length}</Badge>
                {rows.some((r) => !r.tier) && <span className="ml-auto flex items-center gap-1 text-xs">No tier in file → <Select className="w-24 py-0.5 text-xs" value={defaultTier} onChange={(v) => setDefaultTier(v as any)} options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} /></span>}
              </div>
              {warnings.map((w) => <Callout key={w} kind="warn" className="mb-2">{w}</Callout>)}
              <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50"><tr><th className="th">University</th><th className="th">Tier</th><th className="th">Country</th><th className="th"></th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r, i) => (
                      <tr key={i}>
                        <td className="td">{r.name}{r.existing && <Badge className="ml-1">already added</Badge>}</td>
                        <td className="td w-28"><Select className="py-0.5 text-xs" value={String(r.tier ?? '')} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, tier: v ? (Number(v) as 1 | 2) : null } : x)))} placeholder="(default)" options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} /></td>
                        <td className="td text-xs text-slate-500">{r.country ?? '—'}</td>
                        <td className="td"><button className="btn-ghost btn-sm" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={12} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
      {list.some((r) => r.existing) || tab === 'type' ? (
        <label className="mt-3 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={updateTiers} onChange={(e) => setUpdateTiers(e.target.checked)} />If a university is already in your list, update its tier to the one given here (its courses and applications are kept) and research it again.</label>
      ) : null}
    </Modal>
  );
}
