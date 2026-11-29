import { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import AddUniversities from '../components/AddUniversities';
import { ResearchBanner } from '../components/ResearchStatus';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { qs, useApi, relTime } from '../lib/api';
import { Card, DeadlineChip, ELIG_HEX, Empty, Kpi, PageHeader, Progress, Select, Spinner, TierBadge, VerificationBadge, Badge, Callout } from '../components/ui';
import { APPLICATION_STATUSES, DEGREE_TYPES, ELIGIBILITY_STATUSES, FEE_WAIVER_STATUSES } from '../../../shared/constants';

const STAGE_COLORS = ['#94a3b8', '#60a5fa', '#a78bfa', '#818cf8', '#6366f1', '#f59e0b', '#10b981', '#14b8a6', '#06b6d4', '#22c55e', '#f43f5e', '#fb923c', '#64748b'];
const SF_COLORS = ['#10b981', '#6366f1', '#8b5cf6', '#cbd5e1'];

export default function Dashboard() {
  const [sp, setSp] = useSearchParams();
  const f = Object.fromEntries(sp.entries());
  const setF = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const { data, isLoading } = useApi<any>(['dashboard', f], `/dashboard${qs(f)}`);
  const { data: profile } = useApi<any>(['profile'], '/profile');
  const nav = useNavigate();
  const go = (path: string, extra: Record<string, string> = {}) => nav(`${path}${qs({ tier: f.tier, ...extra })}`);
  const k = data?.kpis;
  const active = Object.values(f).filter(Boolean).length;
  const [addMany, setAddMany] = useState(false);

  return (
    <div>
      <PageHeader title="Admissions Dashboard" subtitle="Your single source of truth – every widget responds to the filters below." />
      {profile?.completeness?.missingCore?.length > 0 && (
        <Callout kind="warn" className="mb-4">Your profile is missing <b>{profile.completeness.missingCore.join(', ')}</b> – eligibility can't be assessed. <Link to="/profile" className="link">Complete profile →</Link></Callout>
      )}
      <ResearchBanner />
      {k && k.totalUniversities === 0 && active === 0 && (
        <div className="card mb-5 flex flex-col items-center gap-3 px-6 py-10 text-center">
          <div className="rounded-full bg-indigo-50 p-3 text-indigo-600"><Sparkles size={24} /></div>
          <h2 className="text-lg font-semibold">Start by adding your universities</h2>
          <p className="max-w-xl text-sm text-slate-600">Type your Tier 1 and Tier 2 university names, or upload your Excel list. The portal then researches each one on the web – courses, Spring/Fall intakes, deadlines, requirements, fees and fee waivers – and checks your eligibility automatically.</p>
          <button className="btn-primary" onClick={() => setAddMany(true)}><Sparkles size={14} />Add universities</button>
        </div>
      )}
      <AddUniversities open={addMany} onClose={() => setAddMany(false)} />
      <div className="card mb-5 grid grid-cols-2 gap-2 p-3 md:grid-cols-4 xl:grid-cols-8">
        <Select value={f.tier} onChange={(v) => setF('tier', v)} placeholder="All tiers" options={[{ value: '1', label: 'Tier 1' }, { value: '2', label: 'Tier 2' }]} />
        <Select value={f.country} onChange={(v) => setF('country', v)} placeholder="All countries" options={data?.filterOptions?.countries ?? []} />
        <Select value={f.university_id} onChange={(v) => setF('university_id', v)} placeholder="All universities" options={(data?.filterOptions?.universities ?? []).map((u: any) => ({ value: String(u.id), label: u.name }))} />
        <Select value={f.family} onChange={(v) => setF('family', v)} placeholder="Master's & Integrated" options={['Masters', 'Integrated Masters + PhD', 'Doctoral']} />
        <Select value={f.degree_type} onChange={(v) => setF('degree_type', v)} placeholder="All degree types" options={[...DEGREE_TYPES]} />
        <Select value={f.season} onChange={(v) => setF('season', v)} placeholder="Spring & Fall" options={['Spring', 'Fall', 'Summer', 'Winter']} />
        <Select value={f.year} onChange={(v) => setF('year', v)} placeholder="All years" options={(data?.filterOptions?.years ?? []).map(String)} />
        <Select value={f.eligibility} onChange={(v) => setF('eligibility', v)} placeholder="Any eligibility" options={[...ELIGIBILITY_STATUSES]} />
        <Select value={f.status} onChange={(v) => setF('status', v)} placeholder="Any app status" options={[...APPLICATION_STATUSES]} />
        <Select value={f.feeWaiver} onChange={(v) => setF('feeWaiver', v)} placeholder="Any fee waiver" options={[...FEE_WAIVER_STATUSES]} />
        <Select value={f.deadlineRange} onChange={(v) => setF('deadlineRange', v)} placeholder="Any deadline" options={[{ value: '7', label: 'Deadline ≤ 7 days' }, { value: '30', label: '≤ 30 days' }, { value: '60', label: '≤ 60 days' }, { value: '90', label: '≤ 90 days' }]} />
        <Select value={f.applied} onChange={(v) => setF('applied', v)} placeholder="Applied or not" options={[{ value: '1', label: 'Has application' }, { value: '0', label: 'Not applied' }, { value: 'submitted', label: 'Submitted' }]} />
        <Select value={f.shortlisted} onChange={(v) => setF('shortlisted', v)} placeholder="Shortlist: any" options={[{ value: '1', label: 'Shortlisted' }, { value: '0', label: 'Not shortlisted' }]} />
        <Select value={f.newDiscoveries} onChange={(v) => setF('newDiscoveries', v)} placeholder="All sources" options={[{ value: '1', label: 'New discoveries only' }]} />
        {active > 0 && <button className="btn-ghost" onClick={() => setSp({}, { replace: true })}>Clear {active} filter{active > 1 ? 's' : ''}</button>}
      </div>

      {isLoading || !k ? <Spinner /> : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
            <Kpi label="Total universities" value={k.totalUniversities} onClick={() => go('/universities')} />
            <Kpi label="Tier 1 universities" value={k.tier1Universities} color="violet" onClick={() => nav('/universities?tier=1')} />
            <Kpi label="Tier 2 universities" value={k.tier2Universities} color="cyan" onClick={() => nav('/universities?tier=2')} />
            <Kpi label="Courses discovered" value={k.coursesDiscovered} onClick={() => go('/courses')} />
            <Kpi label="Eligible courses" value={k.eligible} color="green" onClick={() => go('/courses', { eligibility: 'Eligible' })} />
            <Kpi label="Potentially eligible" value={k.potentiallyEligible} color="amber" onClick={() => go('/courses', { eligibility: 'Potentially Eligible' })} />
            <Kpi label="Shortlisted courses" value={k.shortlisted} color="violet" onClick={() => nav('/shortlist')} />
            <Kpi label="Applications started" value={k.applicationsStarted} color="blue" onClick={() => go('/applications')} />
            <Kpi label="Registered" value={k.applicationsRegistered} color="blue" onClick={() => go('/applications', { stage: 'Registered' })} />
            <Kpi label="In progress" value={k.applicationsInProgress} color="amber" onClick={() => go('/applications', { stage: 'In Progress' })} />
            <Kpi label="Completed (not submitted)" value={k.applicationsCompleted} color="indigo" onClick={() => go('/applications', { stage: 'Ready to Submit' })} />
            <Kpi label="Submitted" value={k.applicationsSubmitted} color="green" onClick={() => go('/applications', { stage: 'Submitted' })} />
            <Kpi label="Fee waivers available" value={k.feeWaiversAvailable} color="cyan" onClick={() => nav('/applications?view=fees')} />
            <Kpi label="Fee waivers requested" value={k.feeWaiversRequested} color="amber" onClick={() => nav('/applications?view=fees')} />
            <Kpi label="Fee waivers approved" value={k.feeWaiversApproved} color="green" onClick={() => nav('/applications?view=fees')} />
            <Kpi label="Deadlines (30 days)" value={k.upcomingDeadlines} color="red" onClick={() => nav('/calendar')} />
            <Kpi label="New discoveries" value={k.newDiscoveryNotifications} color="indigo" hint={`${k.unreadNotifications} unread notifications`} onClick={() => nav('/discovery')} />
          </div>

          <div className="mb-5 grid gap-4 lg:grid-cols-3">
            <Card title="Next actions" className="lg:col-span-2" bodyClass="p-0">
              {!data.actionItems.length ? <Empty title="No active applications">Shortlist a course and create an application to see next steps here.</Empty> : (
                <table className="w-full">
                  <tbody className="divide-y divide-slate-100">
                    {data.actionItems.map((a: any) => (
                      <tr key={a.id} className="cursor-pointer hover:bg-slate-50" onClick={() => nav(`/applications/${a.id}`)}>
                        <td className="td w-8"><TierBadge tier={a.tier} /></td>
                        <td className="td"><div className="font-medium">{a.program_name}</div><div className="text-xs text-slate-500">{a.university_name} · {a.intake}</div></td>
                        <td className="td text-slate-700">{a.next_action}</td>
                        <td className="td w-40"><Progress value={a.percent} /></td>
                        <td className="td w-44"><DeadlineChip date={a.deadline} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card title="Upcoming deadlines (60 days)" actions={<Link to="/calendar" className="link text-xs">Calendar →</Link>} bodyClass="p-0">
              {!data.upcomingDeadlines.length ? <Empty title="No deadlines in the next 60 days" /> : (
                <ul className="divide-y divide-slate-100">
                  {data.upcomingDeadlines.map((d: any) => (
                    <li key={d.id} className="flex cursor-pointer items-start gap-2 px-4 py-2 hover:bg-slate-50" onClick={() => nav(d.application_id ? `/applications/${d.application_id}` : `/courses/${d.program_id}`)}>
                      <TierBadge tier={d.tier} />
                      <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{d.program_name}</div><div className="truncate text-xs text-slate-500">{d.university_name} · {d.season} {d.year} · {d.kind}</div></div>
                      <DeadlineChip date={d.date} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Card title="Applications & courses by tier">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={data.charts.byTier}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" fontSize={12} /><YAxis allowDecimals={false} fontSize={12} /><Tooltip /><Legend />
                  <Bar dataKey="programs" name="Courses" fill="#a5b4fc" radius={[4, 4, 0, 0]} /><Bar dataKey="applications" name="Applications" fill="#6366f1" radius={[4, 4, 0, 0]} /></BarChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Applications by status">
              {!data.charts.byStage.length ? <Empty title="No applications yet" /> : (
                <ResponsiveContainer width="100%" height={220}>
                  <PieChart><Pie data={data.charts.byStage} dataKey="value" nameKey="name" innerRadius={50} outerRadius={85} paddingAngle={2}>{data.charts.byStage.map((_: any, i: number) => <Cell key={i} fill={STAGE_COLORS[i % STAGE_COLORS.length]} />)}</Pie><Tooltip /><Legend layout="vertical" align="right" verticalAlign="middle" iconSize={8} wrapperStyle={{ fontSize: 12 }} /></PieChart>
                </ResponsiveContainer>
              )}
            </Card>
            <Card title="Eligibility overview">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={data.charts.eligibility} layout="vertical" margin={{ left: 40 }}><CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" allowDecimals={false} fontSize={12} /><YAxis type="category" dataKey="name" fontSize={11} width={120} /><Tooltip />
                  <Bar dataKey="value" name="Courses" radius={[0, 4, 4, 0]} onClick={(d: any) => go('/courses', { eligibility: d.name })} cursor="pointer">{data.charts.eligibility.map((e: any) => <Cell key={e.name} fill={ELIG_HEX[e.name]} />)}</Bar></BarChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Courses by intake">
              {!data.charts.coursesByIntake.length ? <Empty title="No intakes recorded" /> : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={data.charts.coursesByIntake}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" fontSize={11} /><YAxis allowDecimals={false} fontSize={12} /><Tooltip />
                    <Bar dataKey="value" name="Courses" radius={[4, 4, 0, 0]}>{data.charts.coursesByIntake.map((e: any) => <Cell key={e.name} fill={e.name.startsWith('Spring') ? '#10b981' : e.name.startsWith('Fall') ? '#6366f1' : '#94a3b8'} />)}</Bar></BarChart>
                </ResponsiveContainer>
              )}
            </Card>
            <Card title="Spring vs Fall availability">
              <ResponsiveContainer width="100%" height={220}>
                <PieChart><Pie data={data.charts.springFall} dataKey="value" nameKey="name" outerRadius={85} label={(e: any) => (e.value ? e.value : '')}>{data.charts.springFall.map((_: any, i: number) => <Cell key={i} fill={SF_COLORS[i]} />)}</Pie><Tooltip /><Legend iconSize={8} wrapperStyle={{ fontSize: 12 }} /></PieChart>
              </ResponsiveContainer>
            </Card>
            <Card title="Fee waiver progress">
              {!data.charts.feeWaivers.length ? <Empty title="No applications yet" /> : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={data.charts.feeWaivers} layout="vertical" margin={{ left: 40 }}><XAxis type="number" allowDecimals={false} fontSize={12} /><YAxis type="category" dataKey="name" fontSize={11} width={130} /><Tooltip /><Bar dataKey="value" fill="#06b6d4" radius={[0, 4, 4, 0]} /></BarChart>
                </ResponsiveContainer>
              )}
            </Card>
            <Card title="Application completion" className="xl:col-span-2" bodyClass="max-h-72 overflow-y-auto">
              {!data.charts.completion.length ? <Empty title="No active applications" /> : (
                <div className="space-y-2">
                  {data.charts.completion.map((c: any) => (
                    <Link key={c.id} to={`/applications/${c.id}`} className="grid grid-cols-[auto_1fr_180px_120px] items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-slate-50">
                      <TierBadge tier={c.tier} /><span className="truncate">{c.name}</span><Progress value={c.percent} /><span className="text-right text-xs text-slate-500">{c.deadline ?? 'no deadline'}</span>
                    </Link>
                  ))}
                </div>
              )}
            </Card>
            <Card title="Document readiness" actions={<Link to="/documents" className="link text-xs">Documents →</Link>}>
              <div className="mb-3 grid grid-cols-2 gap-3 text-center">
                <div className="rounded-lg bg-emerald-50 p-2"><div className="text-xl font-semibold text-emerald-700">{data.charts.docs.complete}</div><div className="text-xs text-emerald-800">apps with all docs ready</div></div>
                <div className="rounded-lg bg-amber-50 p-2"><div className="text-xl font-semibold text-amber-700">{data.charts.docs.incomplete}</div><div className="text-xs text-amber-800">apps missing docs</div></div>
              </div>
              <div className="mb-1 text-xs text-slate-500">Required documents ready across applications</div>
              <Progress value={data.charts.docs.requiredDocs ? Math.round((data.charts.docs.readyDocs / data.charts.docs.requiredDocs) * 100) : 0} />
              <div className="mt-3 flex flex-wrap gap-1">{data.charts.masterDocs.map((m: any) => <Badge key={m.name}>{m.name}: {m.value}</Badge>)}</div>
            </Card>
            <Card title="Latest discoveries & updates" className="xl:col-span-3" actions={<Link to="/discovery" className="link text-xs">All notifications →</Link>} bodyClass="p-0">
              {!data.recentNotifications.length ? <Empty title="Nothing yet">Run discovery from the Automation Center or add universities/courses.</Empty> : (
                <ul className="divide-y divide-slate-100">
                  {data.recentNotifications.map((n: any) => (
                    <li key={n.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                      {n.tier ? <TierBadge tier={n.tier} /> : <span className="w-6" />}
                      <Badge color="indigo">{n.type}</Badge>
                      <span className={n.is_read ? 'text-slate-600' : 'font-medium'}>{n.title}</span>
                      <span className="ml-auto flex items-center gap-2"><VerificationBadge status={n.verification_status} /><span className="text-xs text-slate-400">{relTime(n.created_at)}</span></span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
