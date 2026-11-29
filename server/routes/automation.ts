import { Router } from 'express';
import { all, get, update, audit } from '../db/index.js';
import { buildAutofillPack } from '../automation/fieldMap.js';
import { clickButton, closeSession, fillPage, isLive, log, resumeSession, scanPage, startSession, submitApproved } from '../automation/agent.js';
import { getApplicationDetail, getProfile } from '../lib/services.js';
import { profileCompleteness } from '../lib/eligibility.js';
import { AUTOMATION_MODES } from '../../shared/constants.js';

export const automationRouter = Router();

automationRouter.get('/automation/overview', (_req, res) => {
  const sessions = all(`SELECT s.*, p.name AS program_name, u.name AS university_name, u.tier FROM automation_sessions s
    JOIN applications a ON a.id = s.application_id JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id ORDER BY s.id DESC LIMIT 50`)
    .map((s) => ({ ...s, live: isLive(s.id) }));
  const interventions = all(`SELECT x.*, p.name AS program_name, u.name AS university_name FROM automation_actions x JOIN applications a ON a.id = x.application_id
    JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id WHERE x.manual_intervention = 1 ORDER BY x.id DESC LIMIT 50`);
  const errors = all(`SELECT x.*, p.name AS program_name FROM automation_actions x JOIN applications a ON a.id = x.application_id JOIN programs p ON p.id = a.program_id WHERE x.result = 'error' ORDER BY x.id DESC LIMIT 50`);
  const pendingApprovals = all(`SELECT ap.*, p.name AS program_name, u.name AS university_name FROM application_approvals ap JOIN applications a ON a.id = ap.application_id
    JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id WHERE ap.status = 'Pending' ORDER BY ap.requested_at DESC`);
  res.json({ sessions, interventions, errors, pendingApprovals });
});

automationRouter.get('/automation/actions', (req, res) => {
  const q = req.query as Record<string, string>;
  const where = ['1=1'];
  const params: any[] = [];
  if (q.application_id) { where.push('x.application_id = ?'); params.push(Number(q.application_id)); }
  if (q.session_id) { where.push('x.session_id = ?'); params.push(Number(q.session_id)); }
  if (q.result) { where.push('x.result = ?'); params.push(q.result); }
  res.json(all(`SELECT x.*, p.name AS program_name, u.name AS university_name FROM automation_actions x LEFT JOIN applications a ON a.id = x.application_id
    LEFT JOIN programs p ON p.id = a.program_id LEFT JOIN universities u ON u.id = p.university_id WHERE ${where.join(' AND ')} ORDER BY x.id DESC LIMIT 500`, params));
});

automationRouter.get('/applications/:id/autofill-pack', (req, res) => {
  const app = getApplicationDetail(Number(req.params.id));
  if (!app) return res.status(404).json({ error: 'Not found' });
  const profile = getProfile();
  res.json({
    portal: app.portal,
    pack: buildAutofillPack(profile),
    profileGaps: profileCompleteness(profile),
    documents: app.documents.map((d: any) => ({ name: d.name, status: d.effective_status, required: !!d.required })),
    fee: app.fee_waiver,
    reminders: [
      'Personal statements, essays and recommendation details are never written by the agent – use your own approved text.',
      'Upload documents yourself directly to the university portal (this app never stores files).',
      'Do not tick declarations or pay fees until you have reviewed everything.',
    ],
  });
});

automationRouter.patch('/applications/:id/automation-mode', (req, res) => {
  const mode = req.body?.mode;
  if (!AUTOMATION_MODES.includes(mode)) return res.status(400).json({ error: 'Invalid mode' });
  update('applications', Number(req.params.id), { automation_mode: mode });
  audit('application', Number(req.params.id), 'automation_mode', { mode });
  res.json({ ok: true });
});

automationRouter.post('/automation/sessions', async (req, res) => {
  const { application_id, mode, url, headless } = req.body ?? {};
  if (!application_id) return res.status(400).json({ error: 'application_id required' });
  try {
    res.status(201).json(await startSession(Number(application_id), { mode, url, headless }));
  } catch (e: any) {
    res.status(e?.status ?? 500).json({ error: String(e?.message ?? e) });
  }
});

const wrap = (fn: (id: number, body: any) => Promise<any>) => async (req: any, res: any) => {
  try {
    res.json(await fn(Number(req.params.id), req.body ?? {}));
  } catch (e: any) {
    res.status(e?.status ?? 500).json({ error: String(e?.message ?? e).split('\n')[0] });
  }
};
automationRouter.post('/automation/sessions/:id/scan', wrap((id) => scanPage(id)));
automationRouter.post('/automation/sessions/:id/fill', wrap((id) => fillPage(id)));
automationRouter.post('/automation/sessions/:id/click', wrap((id, b) => clickButton(id, b.selector)));
automationRouter.post('/automation/sessions/:id/resume', wrap((id) => resumeSession(id)));
automationRouter.post('/automation/sessions/:id/submit', wrap((id) => submitApproved(id)));
automationRouter.post('/automation/sessions/:id/stop', wrap((id) => closeSession(id)));
automationRouter.get('/automation/sessions/:id', (req, res) => {
  const s = get('SELECT * FROM automation_sessions WHERE id = ?', [Number(req.params.id)]);
  if (!s) return res.status(404).json({ error: 'Not found' });
  res.json({ ...s, live: isLive(s.id), actions: all('SELECT * FROM automation_actions WHERE session_id = ? ORDER BY id DESC', [s.id]) });
});

/** Manual log entry (Assisted mode: "I registered on the portal", etc.) */
automationRouter.post('/applications/:id/activity', (req, res) => {
  const appId = Number(req.params.id);
  const { action, details } = req.body ?? {};
  if (!action) return res.status(400).json({ error: 'action required' });
  log(null, appId, 'Assisted', String(action).slice(0, 100), 'ok', { details, manual: false });
  res.status(201).json({ ok: true });
});
