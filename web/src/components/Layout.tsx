import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Building2, BookOpen, Star, ClipboardList, FileCheck2, CalendarDays, Bell, Bot, UserCircle, Settings, Search, GraduationCap,
} from 'lucide-react';
import { useApi, api } from '../lib/api';
import { TierBadge, clsx, EligibilityBadge, StatusBadge } from './ui';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/universities', label: 'Universities', icon: Building2 },
  { to: '/courses', label: 'Courses', icon: BookOpen },
  { to: '/shortlist', label: 'Shortlist', icon: Star },
  { to: '/applications', label: 'Applications', icon: ClipboardList },
  { to: '/documents', label: 'Documents', icon: FileCheck2 },
  { to: '/calendar', label: 'Deadlines Calendar', icon: CalendarDays },
  { to: '/discovery', label: 'Discovery & Notifications', icon: Bell, badge: true },
  { to: '/automation', label: 'Automation Center', icon: Bot },
  { to: '/profile', label: 'Applicant Profile', icon: UserCircle },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export default function Layout() {
  const { data: unread } = useApi<{ count: number }>(['unread'], '/notifications/unread-count', { refetchInterval: 30_000 });
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="flex items-center gap-2 px-4 py-4">
          <div className="rounded-lg bg-indigo-600 p-1.5 text-white"><GraduationCap size={18} /></div>
          <div>
            <div className="text-sm font-semibold leading-tight">Admissions Portal</div>
            <div className="text-[11px] text-slate-500">Local · single-user</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm', isActive ? 'bg-indigo-50 font-medium text-indigo-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')}>
              <n.icon size={16} />
              <span className="flex-1 truncate">{n.label}</span>
              {n.badge && !!unread?.count && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] font-semibold text-white">{unread.count > 99 ? '99+' : unread.count}</span>}
            </NavLink>
          ))}
        </nav>
        <SidebarFooter />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="mx-auto w-full max-w-[1500px] flex-1 px-5 py-5"><Outlet /></main>
      </div>
    </div>
  );
}

function TopBar() {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<any>(null);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ref.current?.focus(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    const t = setTimeout(() => api(`/search?q=${encodeURIComponent(q)}`).then(setRes).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q]);
  const go = (path: string) => { setOpen(false); setQ(''); nav(path); };
  const empty = res && !res.universities.length && !res.programs.length && !res.applications.length && !res.deadlines.length && !res.scholarships.length && !(res.feeWaivers ?? []).length;
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-5 backdrop-blur">
      <div className="relative w-full max-w-xl">
        <Search size={15} className="absolute left-2.5 top-2.5 text-slate-400" />
        <input ref={ref} className="input pl-8" placeholder="Search universities, courses, countries, intakes, statuses…  (⌘K)" value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
        {open && res && (
          <div className="absolute left-0 right-0 top-10 max-h-[70vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-xl">
            {empty && <div className="p-3 text-sm text-slate-500">No results for “{q}”.</div>}
            <Group title="Universities" items={res.universities} render={(u: any) => <button key={u.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50" onMouseDown={() => go(`/universities/${u.id}`)}><TierBadge tier={u.tier} />{u.name}<span className="text-xs text-slate-400">{u.country}</span></button>} />
            <Group title="Courses" items={res.programs} render={(p: any) => <button key={p.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50" onMouseDown={() => go(`/courses/${p.id}`)}><TierBadge tier={p.tier} /><span className="truncate">{p.name}</span><span className="truncate text-xs text-slate-400">{p.university_name}</span><span className="ml-auto"><EligibilityBadge status={p.eligibility} /></span></button>} />
            <Group title="Applications" items={res.applications} render={(a: any) => <button key={a.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50" onMouseDown={() => go(`/applications/${a.id}`)}><span className="truncate">{a.program_name}</span><span className="text-xs text-slate-400">{a.university_name} · {a.season} {a.year}</span><span className="ml-auto"><StatusBadge status={a.status} /></span></button>} />
            <Group title="Deadlines" items={res.deadlines} render={(d: any) => <button key={d.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50" onMouseDown={() => go(`/courses/${d.program_id}`)}><span className="font-medium">{d.date}</span>{d.kind}<span className="truncate text-xs text-slate-400">{d.program_name} · {d.university_name} · {d.season} {d.year}</span></button>} />
            <Group title="Scholarships" items={res.scholarships} render={(s: any) => <button key={s.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50" onMouseDown={() => go(`/universities/${s.university_id}`)}>{s.name}<span className="text-xs text-slate-400">{s.university_name}</span></button>} />
            <Group title="Fee waivers" items={res.feeWaivers ?? []} render={(f: any) => <button key={f.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50" onMouseDown={() => go(`/applications/${f.id}`)}>{f.program_name}<span className="text-xs text-slate-400">{f.university_name}</span><span className="ml-auto"><StatusBadge status={f.status} /></span></button>} />
          </div>
        )}
      </div>
      <div className="ml-auto text-xs text-slate-400">{new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</div>
    </header>
  );
}

function Group({ title, items, render }: { title: string; items: any[]; render: (x: any) => any }) {
  if (!items?.length) return null;
  return (
    <div className="mb-1">
      <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{title}</div>
      {items.map(render)}
    </div>
  );
}

function SidebarFooter() {
  const { data: me } = useApi<any>(['auth-me'], '/auth/me');
  const { data: meta } = useApi<any>(['meta'], '/meta');
  const signOut = async () => { await api('/auth/logout', { method: 'POST' }); window.location.reload(); };
  return (
    <div className="space-y-1 border-t border-slate-100 px-4 py-3 text-[11px] text-slate-400">
      <div>{meta?.hosted ? 'Hosted on Vercel · data in Turso' : 'Local app · data on this PC'}</div>
      <div>Documents are never uploaded or stored.</div>
      {me?.authRequired && <button className="text-indigo-600 hover:underline" onClick={signOut}>Sign out</button>}
    </div>
  );
}
