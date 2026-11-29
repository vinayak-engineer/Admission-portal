import { useEffect, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { X, Info, CheckCircle2, AlertTriangle, ExternalLink, Inbox } from 'lucide-react';
import { subscribeToasts, daysUntil, fmtDate } from '../lib/api';

export { clsx };

// ---------------------------------------------------------------- badges
const tone: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200', indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200', cyan: 'bg-cyan-50 text-cyan-700 ring-cyan-200',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200', blue: 'bg-sky-50 text-sky-700 ring-sky-200', orange: 'bg-orange-50 text-orange-700 ring-orange-200',
};
export function Badge({ children, color = 'slate', className, title }: { children: ReactNode; color?: keyof typeof tone | string; className?: string; title?: string }) {
  return <span title={title} className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', tone[color] ?? tone.slate, className)}>{children}</span>;
}

export function TierBadge({ tier }: { tier: number }) {
  return <span className={clsx('inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-bold', tier === 1 ? 'bg-violet-600 text-white' : 'bg-cyan-600 text-white')}>T{tier}</span>;
}

export const ELIG_COLOR: Record<string, string> = {
  Eligible: 'green', 'Potentially Eligible': 'amber', 'Not Eligible': 'red', 'Requires Manual Review': 'blue', 'Profile Incomplete': 'slate',
};
export const ELIG_HEX: Record<string, string> = {
  Eligible: '#10b981', 'Potentially Eligible': '#f59e0b', 'Not Eligible': '#f43f5e', 'Requires Manual Review': '#0ea5e9', 'Profile Incomplete': '#94a3b8',
};
export function EligibilityBadge({ status, score }: { status?: string; score?: number }) {
  if (!status) return <span className="text-slate-400">—</span>;
  return <Badge color={ELIG_COLOR[status]}>{status}{score != null && <span className="opacity-70">· {score}%</span>}</Badge>;
}

export function statusColor(s?: string | null): string {
  if (!s) return 'slate';
  if (/Offer|Approved|Submitted|Confirmation|Completed|Ready|Open|Verified|Applied|Eligible$/.test(s) && !/Not Submitted|Not Eligible/.test(s)) return 'green';
  if (/Rejected|Not Eligible|Closed|Passed|Not Offered|Withdrawn|Failed|Conflict|Outdated|Not Available|Needs Revision/.test(s)) return 'red';
  if (/Waitlist|Pending|Requested|Progress|Partially|Preparing|Draft|Expected|Awaiting|Attempted|Review|Unknown|Interview/.test(s)) return 'amber';
  if (/Registered|Shortlisted|Secondary/.test(s)) return 'blue';
  return 'slate';
}
export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return <span className="text-slate-400">—</span>;
  return <Badge color={statusColor(status)}>{status}</Badge>;
}

export function VerificationBadge({ status }: { status?: string | null }) {
  if (!status) return null;
  const c = status === 'Officially Verified' ? 'green' : status === 'Secondary Source' ? 'blue' : status === 'Conflicting Sources' ? 'red' : status === 'Outdated' ? 'orange' : 'amber';
  return <Badge color={c} title="Data verification status">{status === 'Officially Verified' ? '✓ ' : ''}{status}</Badge>;
}

export function DeadlineChip({ date, kind }: { date?: string | null; kind?: string | null }) {
  if (!date) return <span className="text-slate-400">—</span>;
  const d = daysUntil(date)!;
  const color = d < 0 ? 'text-slate-400 line-through' : d <= 7 ? 'text-rose-600 font-semibold' : d <= 30 ? 'text-amber-700 font-medium' : 'text-slate-700';
  return (
    <span className={clsx('whitespace-nowrap text-sm', color)} title={kind ?? undefined}>
      {fmtDate(date)} <span className="text-[11px] font-normal text-slate-500">{d < 0 ? `${-d}d ago` : d === 0 ? 'today' : `in ${d}d`}</span>
    </span>
  );
}

// ---------------------------------------------------------------- layout bits
export function Card({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={clsx('card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
          <h3 className="text-sm font-semibold text-slate-800">{title}</h3>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={clsx('p-4', bodyClass)}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

export function Kpi({ label, value, hint, color = 'indigo', onClick }: { label: string; value: ReactNode; hint?: ReactNode; color?: string; onClick?: () => void }) {
  const bar: Record<string, string> = { indigo: 'bg-indigo-500', violet: 'bg-violet-500', cyan: 'bg-cyan-500', green: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-rose-500', slate: 'bg-slate-400', blue: 'bg-sky-500' };
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className="card relative overflow-hidden px-4 py-3 text-left transition enabled:hover:border-indigo-300 enabled:hover:shadow">
      <span className={clsx('absolute left-0 top-0 h-full w-1', bar[color] ?? bar.indigo)} />
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </button>
  );
}

export function Progress({ value, className, color }: { value: number; className?: string; color?: string }) {
  const c = color ?? (value >= 100 ? 'bg-emerald-500' : value >= 60 ? 'bg-indigo-500' : value >= 30 ? 'bg-amber-500' : 'bg-rose-400');
  return (
    <div className={clsx('flex items-center gap-2', className)}>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200"><div className={clsx('h-full rounded-full transition-all', c)} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div>
      <span className="w-9 text-right text-xs font-medium tabular-nums text-slate-600">{value}%</span>
    </div>
  );
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 rounded-full bg-slate-100 p-3 text-slate-400">{icon ?? <Inbox size={22} />}</div>
      <div className="text-sm font-medium text-slate-700">{title}</div>
      {children && <div className="mt-1 max-w-md text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function Callout({ kind = 'info', children, className }: { kind?: 'info' | 'warn' | 'success' | 'danger'; children: ReactNode; className?: string }) {
  const s = { info: 'border-sky-200 bg-sky-50 text-sky-900', warn: 'border-amber-200 bg-amber-50 text-amber-900', success: 'border-emerald-200 bg-emerald-50 text-emerald-900', danger: 'border-rose-200 bg-rose-50 text-rose-900' }[kind];
  const Icon = kind === 'success' ? CheckCircle2 : kind === 'info' ? Info : AlertTriangle;
  return <div className={clsx('flex gap-2 rounded-lg border px-3 py-2 text-sm', s, className)}><Icon size={16} className="mt-0.5 shrink-0" /><div className="min-w-0">{children}</div></div>;
}

export function ExtLink({ href, children, className }: { href?: string | null; children?: ReactNode; className?: string }) {
  if (!href) return <span className="text-slate-400">—</span>;
  return <a href={href} target="_blank" rel="noreferrer noopener" className={clsx('link inline-flex items-center gap-1 break-all', className)}>{children ?? href}<ExternalLink size={12} className="shrink-0" /></a>;
}

// ---------------------------------------------------------------- modal / drawer
export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean | 'xl' }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-[6vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={clsx('w-full rounded-xl bg-white shadow-2xl', wide === 'xl' ? 'max-w-6xl' : wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button className="btn-ghost p-1" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="max-h-[72vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.map((t) => (
        <button key={t.key} onClick={() => onChange(t.key)} className={clsx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', value === t.key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>{t.label}</button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- form inputs
export function Field({ label, children, hint, className }: { label: ReactNode; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

export function Select({ value, onChange, options, placeholder, className }: { value: any; onChange: (v: string) => void; options: (string | { value: any; label: string })[]; placeholder?: string; className?: string }) {
  return (
    <select className={clsx('input', className)} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={String(o.value)} value={o.value}>{o.label}</option>))}
    </select>
  );
}

/** Edit a list of strings as comma/newline separated text. */
export function ListInput({ value, onChange, placeholder, rows = 2 }: { value: string[] | null | undefined; onChange: (v: string[]) => void; placeholder?: string; rows?: number }) {
  const [text, setText] = useState((value ?? []).join('\n'));
  useEffect(() => { setText((value ?? []).join('\n')); }, [JSON.stringify(value)]);
  return <textarea className="input" rows={rows} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={() => onChange(text.split(/\n|,/).map((s) => s.trim()).filter(Boolean))} />;
}

export function Toaster() {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => subscribeToasts(setItems), []);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} className={clsx('pointer-events-auto max-w-sm rounded-lg px-4 py-2.5 text-sm shadow-lg', t.kind === 'error' ? 'bg-rose-600 text-white' : t.kind === 'success' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-white')}>{t.text}</div>
      ))}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return <div className="flex items-center gap-2 p-6 text-sm text-slate-500"><span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />{label}</div>;
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm text-slate-800">{value ?? '—'}</div>
    </div>
  );
}
