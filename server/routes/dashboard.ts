import { Router } from 'express';
import { all, get, run, todayIso, update } from '../db/index.js';
import { addDays, listApplications, listPrograms } from '../lib/services.js';
import { STATUS_TO_STAGE, SUBMITTED_STATUSES, STARTED_STATUSES, KANBAN_STAGES, ELIGIBILITY_STATUSES, type ApplicationStatus } from '../../shared/constants.js';

export const dashboardRouter = Router();

/**
 * Dashboard with global filters. Every KPI and chart is computed from the same filtered program
 * and application sets, so all widgets respond to the filters together.
 */
dashboardRouter.get('/dashboard', (req, res) => {
  const f = req.query as Record<string, string>;
  const today = todayIso();
  const programFilters = {
    tier: f.tier, country: f.country, university_id: f.university_id, degree_type: f.degree_type, family: f.family,
    season: f.season, year: f.year, eligibility: f.eligibility, q: f.q, shortlisted: f.shortlisted,
    applied: f.applied, origin: f.newDiscoveries === '1' ? 'discovery' : undefined,
  };
  let programs = listPrograms(programFilters);
  let apps = listApplications({ tier: f.tier, country: f.country, university_id: f.university_id, season: f.season, year: f.year, status: f.status, feeWaiver: f.feeWaiver });
  const programIds = new Set(programs.map((p) => p.id));
  apps = apps.filter((a) => programIds.has(a.program_id));
  if (f.feeWaiver) programs = programs.filter((p) => apps.some((a) => a.program_id === p.id));
  if (f.status) programs = programs.filter((p) => apps.some((a) => a.program_id === p.id));
  const deadlineLimit = f.deadlineRange ? addDays(today, Number(f.deadlineRange)) : null;
  if (deadlineLimit) programs = programs.filter((p) => p.next_deadline && p.next_deadline <= deadlineLimit);

  const uniIds = new Set(programs.map((p) => p.university_id));
  const universities = all('SELECT id, tier FROM universities WHERE archived = 0');
  const uniScope = hasNarrowingFilter(f)
    ? universities.filter((u) => uniIds.has(u.id))
    : universities.filter((u) => !f.tier || String(u.tier) === f.tier);
  const count = <T,>(arr: T[], pred: (x: T) => boolean) => arr.filter(pred).length;

  const upcomingDeadlines = buildDeadlineList(programs.map((p) => p.id), today, addDays(today, 60));
  const unreadNotifications = get('SELECT COUNT(*) AS n FROM notifications WHERE is_read = 0 AND dismissed = 0')!.n;
  const newDiscoveries = get(`SELECT COUNT(*) AS n FROM notifications WHERE dismissed = 0 AND is_read = 0 AND type IN ('New course','New university','Intake announced','Application opened','Scholarship','Fee waiver')`)!.n;

  const kpis = {
    totalUniversities: uniScope.length,
    tier1Universities: count(uniScope, (u) => u.tier === 1),
    tier2Universities: count(uniScope, (u) => u.tier === 2),
    coursesDiscovered: programs.length,
    eligible: count(programs, (p) => p.eligibility.status === 'Eligible'),
    potentiallyEligible: count(programs, (p) => p.eligibility.status === 'Potentially Eligible'),
    shortlisted: count(programs, (p) => p.shortlisted),
    applicationsStarted: count(apps, (a) => STARTED_STATUSES.includes(a.status)),
    applicationsRegistered: count(apps, (a) => ['Registered', 'Application In Progress', 'Application Partially Completed', 'Application Completed – Not Submitted'].includes(a.status) || a.sections?.some?.((s: any) => s.key === 'registration' && s.status === 'Completed')),
    applicationsInProgress: count(apps, (a) => a.stage === 'In Progress'),
    applicationsCompleted: count(apps, (a) => a.stage === 'Ready to Submit'),
    applicationsSubmitted: count(apps, (a) => SUBMITTED_STATUSES.includes(a.status)),
    feeWaiversAvailable: count(apps, (a) => a.fee_waiver && (a.fee_waiver.waiver_available === 'Yes' || ['Available', 'Eligible'].includes(a.fee_waiver.status))),
    feeWaiversRequested: count(apps, (a) => a.fee_waiver?.status === 'Requested'),
    feeWaiversApproved: count(apps, (a) => ['Approved', 'Waiver Code Received', 'Waiver Applied'].includes(a.fee_waiver?.status)),
    upcomingDeadlines: upcomingDeadlines.filter((d) => d.date <= addDays(today, 30) && /deadline/i.test(d.kind)).length,
    newDiscoveryNotifications: newDiscoveries,
    unreadNotifications,
  };

  const byTier = [1, 2].map((t) => ({ name: `Tier ${t}`, applications: count(apps, (a) => a.tier === t), programs: count(programs, (p) => p.tier === t) }));
  const byStage = KANBAN_STAGES.map((s) => ({ name: s, value: count(apps, (a) => a.stage === s) })).filter((x) => x.value > 0);
  const intakeCounts = new Map<string, number>();
  for (const p of programs) for (const i of p.intakes) if (i.status !== 'Not Offered' && (!f.season || i.season === f.season) && (!f.year || String(i.year) === f.year)) intakeCounts.set(`${i.season} ${i.year}`, (intakeCounts.get(`${i.season} ${i.year}`) ?? 0) + 1);
  const coursesByIntake = [...intakeCounts.entries()].map(([name, value]) => ({ name, value }))
    .sort((a, b) => a.name.split(' ')[1].localeCompare(b.name.split(' ')[1]) || a.name.localeCompare(b.name));
  const springFall = [
    { name: 'Spring only', value: count(programs, (p) => p.spring && !p.fall) },
    { name: 'Fall only', value: count(programs, (p) => p.fall && !p.spring) },
    { name: 'Both', value: count(programs, (p) => p.spring && p.fall) },
    { name: 'No intake recorded', value: count(programs, (p) => !p.spring && !p.fall) },
  ];
  const eligibility = ELIGIBILITY_STATUSES.map((s) => ({ name: s, value: count(programs, (p) => p.eligibility.status === s) }));
  const completion = apps.filter((a) => !['Rejected', 'Withdrawn', 'Application Closed'].includes(a.status))
    .map((a) => ({ id: a.id, name: `${a.university_name} – ${a.program_name}`, short: a.university_name, percent: a.completion.percent, tier: a.tier, deadline: a.deadline, stage: a.stage }))
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
  const docs = { complete: count(apps, (a) => a.docs.complete), incomplete: count(apps, (a) => !a.docs.complete), readyDocs: apps.reduce((s, a) => s + a.docs.ready, 0), requiredDocs: apps.reduce((s, a) => s + a.docs.required, 0) };
  const masterDocs = all(`SELECT status, COUNT(*) AS value FROM document_requirements GROUP BY status`).map((r) => ({ name: r.status, value: r.value }));
  const fwCounts = new Map<string, number>();
  for (const a of apps) if (a.fee_waiver) fwCounts.set(a.fee_waiver.status, (fwCounts.get(a.fee_waiver.status) ?? 0) + 1);
  const feeWaivers = [...fwCounts.entries()].map(([name, value]) => ({ name, value }));
  const actionItems = apps.filter((a) => !a.submitted && !['Rejected', 'Withdrawn', 'Application Closed'].includes(a.status))
    .map((a) => ({ id: a.id, university_name: a.university_name, program_name: a.program_name, tier: a.tier, intake: a.intake, next_action: a.next_action_effective, deadline: a.deadline, percent: a.completion.percent }))
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999')).slice(0, 8);
  const recentNotifications = all('SELECT n.*, u.name AS university_name, u.tier FROM notifications n LEFT JOIN universities u ON u.id = n.university_id WHERE dismissed = 0 ORDER BY created_at DESC LIMIT 6');
  const countries = all('SELECT DISTINCT country FROM universities WHERE country IS NOT NULL AND archived = 0 ORDER BY country').map((r) => r.country);
  const years = [...new Set(all('SELECT DISTINCT year FROM intakes ORDER BY year').map((r) => r.year))];

  res.json({
    kpis,
    charts: { byTier, byStage, coursesByIntake, springFall, eligibility, completion, docs, masterDocs, feeWaivers },
    upcomingDeadlines: upcomingDeadlines.slice(0, 15),
    actionItems, recentNotifications,
    filterOptions: { countries, years, universities: all('SELECT id, name, tier FROM universities WHERE archived = 0 ORDER BY name') },
  });
});

function hasNarrowingFilter(f: Record<string, string>) {
  return ['country', 'university_id', 'degree_type', 'family', 'season', 'year', 'eligibility', 'status', 'feeWaiver', 'deadlineRange', 'shortlisted', 'applied', 'newDiscoveries', 'q'].some((k) => !!f[k]);
}

function buildDeadlineList(programIds: number[], from: string, to: string) {
  if (!programIds.length) return [];
  return all(`SELECT d.id, d.kind, d.date, d.verification_status, i.id AS intake_id, i.season, i.year, p.id AS program_id, p.name AS program_name, u.id AS university_id, u.name AS university_name, u.tier,
      (SELECT a.id FROM applications a WHERE a.intake_id = i.id AND a.archived = 0 LIMIT 1) AS application_id
    FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id JOIN programs p ON p.id = i.program_id JOIN universities u ON u.id = p.university_id
    WHERE p.id IN (${programIds.join(',')}) AND d.date >= ? AND d.date <= ? ORDER BY d.date`, [from, to]);
}

// ---------------------------------------------------------------- calendar
dashboardRouter.get('/calendar', (req, res) => {
  const q = req.query as Record<string, string>;
  const from = q.from ?? addDays(todayIso(), -365);
  const to = q.to ?? addDays(todayIso(), 730);
  const tierClause = q.tier ? 'AND u.tier = ?' : '';
  const tp = q.tier ? [Number(q.tier)] : [];
  const deadlines = all(`SELECT 'deadline' AS source, d.id, d.kind, d.date, d.verification_status, i.season, i.year, p.id AS program_id, p.name AS program_name, u.id AS university_id, u.name AS university_name, u.tier,
      (SELECT a.id FROM applications a WHERE a.intake_id = i.id AND a.archived = 0 LIMIT 1) AS application_id,
      (SELECT a.status FROM applications a WHERE a.intake_id = i.id AND a.archived = 0 LIMIT 1) AS application_status
    FROM intake_deadlines d JOIN intakes i ON i.id = d.intake_id JOIN programs p ON p.id = i.program_id JOIN universities u ON u.id = p.university_id
    WHERE p.archived = 0 AND u.archived = 0 AND d.date BETWEEN ? AND ? ${tierClause} ORDER BY d.date`, [from, to, ...tp]);
  const feeWaivers = all(`SELECT 'fee_waiver' AS source, f.id, 'Fee waiver deadline' AS kind, f.deadline AS date, NULL AS verification_status, i.season, i.year, p.id AS program_id, p.name AS program_name, u.id AS university_id, u.name AS university_name, u.tier, a.id AS application_id, a.status AS application_status
    FROM fee_waivers f JOIN applications a ON a.id = f.application_id JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id JOIN intakes i ON i.id = a.intake_id
    WHERE f.deadline IS NOT NULL AND f.deadline BETWEEN ? AND ? AND a.archived = 0 ${tierClause}`, [from, to, ...tp]);
  const scholarships = all(`SELECT 'scholarship' AS source, s.id, 'Scholarship deadline' AS kind, s.deadline AS date, s.verification_status, NULL AS season, NULL AS year, s.program_id, s.name AS program_name, u.id AS university_id, u.name AS university_name, u.tier, NULL AS application_id, NULL AS application_status
    FROM scholarships s LEFT JOIN universities u ON u.id = s.university_id WHERE s.deadline IS NOT NULL AND s.deadline BETWEEN ? AND ? ${tierClause}`, [from, to, ...tp]);
  const custom = all(`SELECT 'event' AS source, e.id, e.kind, e.date, NULL AS verification_status, NULL AS season, NULL AS year, COALESCE(e.program_id, a.program_id) AS program_id, e.title AS program_name,
      COALESCE(u.id, u2.id) AS university_id, COALESCE(u.name, u2.name) AS university_name, COALESCE(u.tier, u2.tier) AS tier, e.application_id, NULL AS application_status, e.notes
    FROM calendar_events e LEFT JOIN applications a ON a.id = e.application_id LEFT JOIN programs p ON p.id = COALESCE(e.program_id, a.program_id)
    LEFT JOIN universities u ON u.id = e.university_id LEFT JOIN universities u2 ON u2.id = p.university_id WHERE e.date BETWEEN ? AND ?`, [from, to])
    .filter((e) => !q.tier || String(e.tier) === q.tier);
  const interviews = all(`SELECT 'interview' AS source, a.id, 'Interview' AS kind, substr(a.interview_date,1,10) AS date, NULL AS verification_status, i.season, i.year, p.id AS program_id, p.name AS program_name, u.id AS university_id, u.name AS university_name, u.tier, a.id AS application_id, a.status AS application_status
    FROM applications a JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id JOIN intakes i ON i.id = a.intake_id
    WHERE a.interview_date IS NOT NULL AND a.interview_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM calendar_events e WHERE e.application_id = a.id AND e.kind = 'Interview') ${tierClause}`, [from, to, ...tp]);
  const events = [...deadlines, ...feeWaivers, ...scholarships, ...custom, ...interviews].sort((a, b) => a.date.localeCompare(b.date));
  res.json({ events, today: todayIso(), reminderDays: get(`SELECT value_json FROM user_settings WHERE key = 'reminder_days'`)?.value_json ?? [] });
});

// ---------------------------------------------------------------- notifications
dashboardRouter.get('/notifications', (req, res) => {
  const q = req.query as Record<string, string>;
  const where = [q.dismissed === '1' ? 'n.dismissed = 1' : 'n.dismissed = 0'];
  const params: any[] = [];
  const groups: Record<string, string[]> = {
    new_courses: ['New course'], new_universities: ['New university'], new_intakes: ['Intake announced', 'Application opened'],
    deadline_changes: ['Deadline changed', 'Deadline approaching'], fee_waivers: ['Fee waiver'], scholarships: ['Scholarship'],
    eligibility: ['Eligibility changed'], page_changes: ['Page changed', 'Conflicting sources', 'Tuition changed', 'Application fee changed', 'Program unavailable'],
    applications: ['Application incomplete', 'Documents missing', 'Ready for review', 'Automation stopped', 'Submission needs approval', 'Application submitted', 'Decision received'],
  };
  if (q.group && groups[q.group]) { where.push(`n.type IN (${groups[q.group].map(() => '?').join(',')})`); params.push(...groups[q.group]); }
  if (q.type) { where.push('n.type = ?'); params.push(q.type); }
  if (q.tier) { where.push('u.tier = ?'); params.push(Number(q.tier)); }
  if (q.unread === '1') where.push('n.is_read = 0');
  if (q.verified === '1') where.push(`n.verification_status = 'Officially Verified'`);
  if (q.verified === '0') where.push(`n.verification_status != 'Officially Verified'`);
  if (q.q) { where.push('(n.title LIKE ? OR n.description LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
  const rows = all(`SELECT n.*, u.name AS university_name, u.tier, p.name AS program_name, i.season || ' ' || i.year AS intake
    FROM notifications n LEFT JOIN universities u ON u.id = n.university_id LEFT JOIN programs p ON p.id = n.program_id LEFT JOIN intakes i ON i.id = n.intake_id
    WHERE ${where.join(' AND ')} ORDER BY n.created_at DESC LIMIT ?`, [...params, Number(q.limit ?? 300)]);
  res.json(rows);
});

dashboardRouter.get('/notifications/unread-count', (_req, res) => {
  res.json({ count: get('SELECT COUNT(*) AS n FROM notifications WHERE is_read = 0 AND dismissed = 0')!.n });
});

dashboardRouter.patch('/notifications/:id', (req, res) => {
  const b = req.body ?? {};
  const data: any = {};
  if (b.is_read != null) data.is_read = b.is_read ? 1 : 0;
  if (b.dismissed != null) data.dismissed = b.dismissed ? 1 : 0;
  if (b.verification_status) data.verification_status = b.verification_status;
  update('notifications', Number(req.params.id), data);
  res.json(get('SELECT * FROM notifications WHERE id = ?', [Number(req.params.id)]));
});

dashboardRouter.post('/notifications/read-all', (_req, res) => {
  run('UPDATE notifications SET is_read = 1 WHERE is_read = 0');
  res.json({ ok: true });
});
