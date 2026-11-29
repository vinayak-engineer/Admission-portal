import { Link } from 'react-router-dom';
import { Loader2, KeyRound, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { api, queryClient, relTime, useAction, useApi } from '../lib/api';
import { Badge } from './ui';

/** Live progress of the automatic research queue (polls while work is in progress). */
export function ResearchBanner() {
  const { data } = useApi<any>(['research-status'], '/research/status', { refetchInterval: (q: any) => (q.state.data?.active ? 5000 : 60000) } as any);
  // Each time a university finishes, refresh everything so new courses show up immediately.
  const finished = data ? data.counts.done + data.counts.failed : null;
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (finished != null && prev.current != null && finished !== prev.current) queryClient.invalidateQueries();
    prev.current = finished;
  }, [finished]);
  const retryAll = useAction(() => api('/research/all', { method: 'POST', body: {} }), { success: 'Research restarted' });
  const resume = useAction(() => api('/research/resume', { method: 'POST' }), { success: 'Resumed' });
  if (!data) return null;
  const { counts, active, aiConfigured, latest } = data;
  const failed = latest.filter((j: any) => j.status === 'failed');
  if (!aiConfigured && (latest.length || counts.queued)) {
    return (
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <KeyRound size={16} className="mt-0.5 shrink-0" />
        <div><b>Automatic research is waiting for its keys.</b> {counts.queued} universit{counts.queued === 1 ? 'y is' : 'ies are'} queued. <Link to="/settings?tab=ai" className="link">Add the two free keys (Tavily + Gemini) in Settings → AI & search provider</Link> and research starts automatically.</div>
      </div>
    );
  }
  if (data.pause && counts.queued) {
    return (
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
        <div className="flex-1"><b>Research paused:</b> {data.pause.reason} {counts.queued} universit{counts.queued === 1 ? 'y is' : 'ies are'} waiting · resumes {new Date(data.pause.until).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</div>
        <button className="btn-secondary btn-sm" onClick={() => resume.mutate(undefined)}>Resume now</button>
      </div>
    );
  }
  if (active) {
    const running = latest.filter((j: any) => j.status === 'running');
    return (
      <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
        <div className="flex items-center gap-2 font-medium"><Loader2 size={16} className="animate-spin" />Researching universities – {counts.running} in progress, {counts.queued} waiting</div>
        <div className="mt-1 text-xs text-indigo-800">Each university takes about 2–4 minutes. Courses appear as soon as each one finishes – you can keep working or close this page.</div>
        {running.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{running.map((j: any) => <Badge key={j.id} color="indigo">{j.university_name}</Badge>)}</div>}
      </div>
    );
  }
  if (failed.length) {
    return (
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
        <div className="flex-1">
          <b>Research failed for {failed.length} universit{failed.length === 1 ? 'y' : 'ies'}:</b> {failed.slice(0, 4).map((j: any) => j.university_name).join(', ')}{failed.length > 4 ? '…' : ''}
          <div className="text-xs">{failed[0].error}</div>
        </div>
        <button className="btn-secondary btn-sm" onClick={() => retryAll.mutate(undefined)}>Retry</button>
      </div>
    );
  }
  return null;
}

export function ResearchBadge({ r }: { r: any }) {
  if (!r) return <span className="text-xs text-slate-400">not researched</span>;
  if (r.status === 'queued') return <Badge color="slate">Waiting…</Badge>;
  if (r.status === 'running') return <Badge color="indigo"><Loader2 size={10} className="animate-spin" />Researching</Badge>;
  if (r.status === 'failed') return <Badge color="red" title={r.error ?? ''}>Failed</Badge>;
  return <Badge color="green" title={`Finished ${relTime(r.finished_at)}`}><CheckCircle2 size={10} />{r.programs_found} found</Badge>;
}
