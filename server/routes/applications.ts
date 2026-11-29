import { Router } from 'express';
import { all, audit, byId, get, insert, nowIso, run, tx, update } from '../db/index.js';
import {
  ensureApplicationScaffold, getApplicationDetail, listApplications, notify, setApplicationStatus,
} from '../lib/services.js';
import { getSetting } from '../lib/settings.js';
import { APPLICATION_STATUSES, STAGE_DEFAULT_STATUS, MILESTONES, DOCUMENT_CATALOG, type KanbanStage } from '../../shared/constants.js';

export const applicationsRouter = Router();

applicationsRouter.get('/applications', (req, res) => {
  res.json(listApplications(req.query as any));
});

applicationsRouter.post('/applications', (req, res) => {
  const { program_id, intake_id, status, automation_mode, notes } = req.body ?? {};
  if (!program_id || !intake_id) return res.status(400).json({ error: 'program_id and intake_id are required (an application is for one specific intake)' });
  const intake = byId('intakes', intake_id);
  if (!intake || intake.program_id !== Number(program_id)) return res.status(400).json({ error: 'Intake does not belong to this program' });
  if (intake.status === 'Not Offered') return res.status(400).json({ error: `This program is marked "Not Offered" for ${intake.season} ${intake.year}` });
  const mode = automation_mode ?? getSetting<any>('automation').default_mode ?? 'Assisted';
  const id = tx(() => {
    const id = insert('applications', { program_id, intake_id, status: status ?? 'Interested', automation_mode: mode, notes });
    run('INSERT INTO application_status_history (application_id, from_status, to_status, changed_by, changed_at) VALUES (?,?,?,?,?)', [id, null, status ?? 'Interested', 'user', nowIso()]);
    ensureApplicationScaffold(id);
    return id;
  });
  audit('application', id, 'create', { program_id, intake_id });
  res.status(201).json(getApplicationDetail(id));
});

applicationsRouter.get('/applications/:id', (req, res) => {
  const d = getApplicationDetail(Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'Not found' });
  res.json(d);
});

applicationsRouter.patch('/applications/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = { ...req.body };
  if (!byId('applications', id)) return res.status(404).json({ error: 'Not found' });
  if (b.status) {
    if (!APPLICATION_STATUSES.includes(b.status)) return res.status(400).json({ error: 'Invalid status' });
    // Guard: "Submitted" requires evidence; use the submission endpoint instead.
    if (['Submitted', 'Submission Confirmation Received'].includes(b.status) && !b.confirm_manual_submission) {
      return res.status(409).json({ error: 'Record the submission with evidence (Submission panel) – or pass confirm_manual_submission if you submitted it yourself.', code: 'NEEDS_EVIDENCE' });
    }
    if (['Submitted', 'Submission Confirmation Received'].includes(b.status)) {
      insert('application_submission_records', { application_id: id, attempted_at: nowIso(), verification_status: 'Verified', evidence_type: 'Manual', confirmation_ref: b.confirmation_ref ?? null, notes: 'Marked submitted manually by the user' });
      b.submitted_at = b.submitted_at ?? nowIso();
    }
    setApplicationStatus(id, b.status, 'user', b.status_note);
  }
  delete b.status; delete b.status_note; delete b.confirm_manual_submission;
  if (b.credential_id === '') b.credential_id = null;
  if (Object.keys(b).length) update('applications', id, b);
  audit('application', id, 'update', { fields: Object.keys(req.body ?? {}) });
  res.json(getApplicationDetail(id));
});

/** Kanban drop: map stage to a concrete status. Submitted can't be reached by drag & drop. */
applicationsRouter.post('/applications/:id/stage', (req, res) => {
  const id = Number(req.params.id);
  const stage = req.body?.stage as KanbanStage;
  if (stage === 'Submitted') return res.status(409).json({ error: 'Submission needs evidence. Open the application and record the submission.', code: 'NEEDS_EVIDENCE' });
  const status = STAGE_DEFAULT_STATUS[stage];
  if (!status) return res.status(400).json({ error: 'Unknown stage' });
  setApplicationStatus(id, status, 'user', `Moved to "${stage}" on board`);
  res.json(getApplicationDetail(id));
});

applicationsRouter.post('/applications/:id/archive', (req, res) => {
  const id = Number(req.params.id);
  update('applications', id, { archived: req.body?.archived === false ? 0 : 1 });
  audit('application', id, 'archive');
  res.json({ ok: true });
});

applicationsRouter.delete('/applications/:id', (req, res) => {
  const id = Number(req.params.id);
  run('DELETE FROM applications WHERE id = ?', [id]);
  audit('application', id, 'delete');
  res.json({ ok: true });
});

// ---------------------------------------------------------------- sections
applicationsRouter.patch('/applications/:id/sections/:sectionId', (req, res) => {
  const appId = Number(req.params.id);
  const sid = Number(req.params.sectionId);
  const s = get('SELECT * FROM application_sections WHERE id = ? AND application_id = ?', [sid, appId]);
  if (!s) return res.status(404).json({ error: 'Section not found' });
  const b = req.body ?? {};
  update('application_sections', sid, { status: b.status ?? s.status, notes: b.notes ?? s.notes, weight: b.weight === undefined ? s.weight : b.weight, updated_by: 'user' });
  update('applications', appId, {}); // bump updated_at
  autoAdvanceStatus(appId);
  audit('application', appId, 'section_update', { section: s.key, status: b.status });
  res.json(getApplicationDetail(appId));
});

applicationsRouter.post('/applications/:id/sections', (req, res) => {
  const appId = Number(req.params.id);
  const { name, weight } = req.body ?? {};
  if (!name) return res.status(400).json({ error: 'name required' });
  const key = `custom_${Date.now()}`;
  const order = get('SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM application_sections WHERE application_id = ?', [appId])!.n;
  insert('application_sections', { application_id: appId, key, name, weight: weight ?? 5, sort_order: order });
  res.status(201).json(getApplicationDetail(appId));
});

applicationsRouter.delete('/applications/:id/sections/:sectionId', (req, res) => {
  run("DELETE FROM application_sections WHERE id = ? AND application_id = ? AND key LIKE 'custom_%'", [Number(req.params.sectionId), Number(req.params.id)]);
  res.json(getApplicationDetail(Number(req.params.id)));
});

/** Keep the lifecycle status in step with section progress (only moves forward through pre-submission states). */
export function autoAdvanceStatus(appId: number) {
  const app = getApplicationDetail(appId);
  if (!app) return;
  const early = ['Interested', 'Shortlisted', 'Eligibility Checked', 'Documents Preparing', 'Ready to Apply', 'Portal Registration Pending', 'Registered', 'Application In Progress', 'Application Partially Completed'];
  if (!early.includes(app.status)) return;
  const reg = app.sections.find((s: any) => s.key === 'registration')?.status;
  const pct = app.completion.percent;
  const nonSubmissionDone = app.sections.filter((s: any) => s.key !== 'submission' && s.status !== 'Not Applicable').every((s: any) => s.status === 'Completed');
  let target: string | null = null;
  if (nonSubmissionDone && pct > 0) target = 'Application Completed – Not Submitted';
  else if (pct >= 50 && reg === 'Completed') target = 'Application Partially Completed';
  else if (app.sections.some((s: any) => s.key !== 'registration' && ['In Progress', 'Completed', 'Requires Review'].includes(s.status)) && reg === 'Completed') target = 'Application In Progress';
  else if (reg === 'Completed') target = 'Registered';
  if (target && early.indexOf(target) > early.indexOf(app.status) || (target === 'Application Completed – Not Submitted' && early.includes(app.status))) {
    setApplicationStatus(appId, target!, 'system', 'Auto-updated from section progress');
    if (target === 'Application Completed – Not Submitted') {
      notify({ type: 'Ready for review', title: `Ready for review: ${app.program_name}`, description: `${app.university_name} – all sections except final submission are complete.`, application_id: appId, program_id: app.program_id, university_id: app.university_id, dedupe_key: `ready:${appId}` });
    }
  }
}

// ---------------------------------------------------------------- milestones
applicationsRouter.put('/applications/:id/milestones/:key', (req, res) => {
  const appId = Number(req.params.id);
  const key = req.params.key;
  if (!MILESTONES.some((m) => m.key === key)) return res.status(400).json({ error: 'Unknown milestone' });
  if (['application_submitted', 'confirmation_received'].includes(key) && req.body?.achieved) {
    return res.status(409).json({ error: 'Submission milestones are set by recording a submission with evidence.', code: 'NEEDS_EVIDENCE' });
  }
  const { achieved = true, evidence = null } = req.body ?? {};
  if (req.body?.clear) run('DELETE FROM application_progress WHERE application_id = ? AND milestone = ?', [appId, key]);
  else run(`INSERT INTO application_progress (application_id, milestone, achieved, achieved_at, source, evidence) VALUES (?,?,?,?,?,?)
    ON CONFLICT(application_id, milestone) DO UPDATE SET achieved = excluded.achieved, achieved_at = excluded.achieved_at, evidence = excluded.evidence, source = excluded.source`,
    [appId, key, achieved ? 1 : 0, achieved ? nowIso() : null, 'manual', evidence]);
  if (key === 'portal_account_created' && achieved) {
    const app = byId('applications', appId)!;
    if (['Interested', 'Shortlisted', 'Eligibility Checked', 'Documents Preparing', 'Ready to Apply', 'Portal Registration Pending'].includes(app.status)) setApplicationStatus(appId, 'Registered', 'user', 'Portal account created');
    run(`UPDATE application_sections SET status = 'Completed', updated_at = ? WHERE application_id = ? AND key = 'registration'`, [nowIso(), appId]);
  }
  if (key === 'application_saved' && achieved) {
    const app = byId('applications', appId)!;
    if (['Registered', 'Portal Registration Pending'].includes(app.status)) setApplicationStatus(appId, 'Application In Progress', 'user', 'Draft saved');
  }
  res.json(getApplicationDetail(appId));
});

// ---------------------------------------------------------------- documents (checklist only — no uploads)
function localRefsAllowed() {
  return !!getSetting<any>('automation')?.allow_local_file_references;
}
function sanitizeDocBody(b: Record<string, any>) {
  const out = { ...b };
  // Never accept file contents. Only a short text reference is allowed, and only when enabled.
  for (const k of Object.keys(out)) if (/content|file|data|base64|blob/i.test(k) && k !== 'local_reference') delete out[k];
  if ('local_reference' in out) {
    if (!localRefsAllowed()) delete out.local_reference;
    else if (out.local_reference && String(out.local_reference).length > 500) out.local_reference = String(out.local_reference).slice(0, 500);
  }
  return out;
}

applicationsRouter.get('/documents', (req, res) => {
  const q = req.query as Record<string, string>;
  const catalog = all('SELECT * FROM document_requirements ORDER BY sort_order, id');
  const where = ['a.archived = 0'];
  const params: any[] = [];
  if (q.tier) { where.push('u.tier = ?'); params.push(Number(q.tier)); }
  if (q.application_id) { where.push('a.id = ?'); params.push(Number(q.application_id)); }
  if (q.university_id) { where.push('u.id = ?'); params.push(Number(q.university_id)); }
  if (q.doc_key) { where.push('d.doc_key = ?'); params.push(q.doc_key); }
  let items = all(`SELECT d.*, m.status AS master_status, a.status AS application_status, p.name AS program_name, u.id AS university_id, u.name AS university_name, u.tier, i.season, i.year
    FROM document_readiness d JOIN applications a ON a.id = d.application_id JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id
    JOIN intakes i ON i.id = a.intake_id LEFT JOIN document_requirements m ON m.doc_key = d.doc_key WHERE ${where.join(' AND ')} ORDER BY u.name, p.name, d.id`, params)
    .map((d) => ({ ...d, effective_status: d.status ?? d.master_status ?? 'Not Available', inherits: d.status == null }));
  if (q.status === 'not_ready') items = items.filter((d) => !['Ready', 'Submitted', 'Not Required'].includes(d.effective_status));
  else if (q.status) items = items.filter((d) => d.effective_status === q.status);
  const apps = listApplications(q.tier ? { tier: q.tier } : {});
  const required = items.filter((d) => d.required && d.required_for === 'Submission');
  res.json({
    catalog,
    items,
    allowLocalReferences: localRefsAllowed(),
    summary: {
      total_required: required.length,
      ready: required.filter((d) => ['Ready', 'Submitted', 'Not Required'].includes(d.effective_status)).length,
      pending: required.filter((d) => !['Ready', 'Submitted', 'Not Required', 'Needs Revision'].includes(d.effective_status)).length,
      needs_revision: required.filter((d) => d.effective_status === 'Needs Revision').length,
      apps_complete: apps.filter((a) => a.docs.complete).length,
      apps_total: apps.length,
      master_ready: catalog.filter((c) => ['Ready', 'Submitted'].includes(c.status)).length,
      master_total: catalog.filter((c) => c.status !== 'Not Required').length,
    },
    perApplication: apps.map((a) => ({ id: a.id, program_name: a.program_name, university_name: a.university_name, tier: a.tier, intake: a.intake, docs: a.docs })),
  });
});

applicationsRouter.patch('/document-types/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = sanitizeDocBody(req.body ?? {});
  update('document_requirements', id, { ...b, last_checked_at: nowIso() });
  audit('document_type', id, 'update', { status: b.status });
  res.json(byId('document_requirements', id));
});

applicationsRouter.post('/document-types', (req, res) => {
  const { name, category } = req.body ?? {};
  if (!name) return res.status(400).json({ error: 'name required' });
  const key = `custom:${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  const order = get('SELECT COALESCE(MAX(sort_order),0)+1 AS n FROM document_requirements')!.n;
  const id = insert('document_requirements', { doc_key: key, name, category: category ?? 'Other', sort_order: order });
  res.status(201).json(byId('document_requirements', id));
});

applicationsRouter.post('/applications/:id/documents', (req, res) => {
  const appId = Number(req.params.id);
  const b = sanitizeDocBody(req.body ?? {});
  const cat = DOCUMENT_CATALOG.find((d) => d.key === b.doc_key) ?? get('SELECT * FROM document_requirements WHERE doc_key = ?', [b.doc_key ?? '']);
  const name = b.name ?? cat?.name;
  if (!name) return res.status(400).json({ error: 'doc_key or name required' });
  const key = b.doc_key ?? `custom:${String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  insert('document_readiness', { ...b, application_id: appId, doc_key: key, name, required: b.required ?? 1, required_for: b.required_for ?? 'Submission' });
  res.status(201).json(getApplicationDetail(appId));
});

applicationsRouter.patch('/application-documents/:id', (req, res) => {
  const id = Number(req.params.id);
  const d = byId('document_readiness', id);
  if (!d) return res.status(404).json({ error: 'Not found' });
  const b = sanitizeDocBody(req.body ?? {});
  if (b.status === 'inherit') b.status = null;
  update('document_readiness', id, { ...b, last_checked_at: nowIso() });
  audit('application', d.application_id, 'document_update', { doc: d.doc_key, status: b.status });
  res.json(getApplicationDetail(d.application_id));
});

applicationsRouter.delete('/application-documents/:id', (req, res) => {
  const d = byId('document_readiness', Number(req.params.id));
  run('DELETE FROM document_readiness WHERE id = ?', [Number(req.params.id)]);
  res.json(d ? getApplicationDetail(d.application_id) : { ok: true });
});

// ---------------------------------------------------------------- fee waivers
applicationsRouter.get('/fee-waivers', (req, res) => {
  const apps = listApplications(req.query as any);
  const rows = apps.map((a) => ({
    application_id: a.id, program_name: a.program_name, university_name: a.university_name, university_id: a.university_id, tier: a.tier,
    intake: a.intake, application_status: a.status, deadline: a.deadline, ...a.fee_waiver,
  }));
  const s = (st: string[]) => rows.filter((r) => st.includes(r.status)).length;
  res.json({
    rows,
    summary: {
      available_not_requested: rows.filter((r) => (r.waiver_available === 'Yes' || ['Available', 'Eligible', 'Request Not Started', 'Request In Progress'].includes(r.status)) && !r.requested).length,
      requested_pending: s(['Requested']),
      approved: s(['Approved', 'Waiver Code Received']),
      applied: s(['Waiver Applied']),
      payment_required: rows.filter((r) => r.status === 'Application Fee Required' || (['Not Available', 'Rejected', 'Not Eligible'].includes(r.status) && !r.fee_paid)).length,
      not_investigated: s(['Not Investigated']),
      total_fees: rows.reduce((acc: Record<string, number>, r) => {
        if (r.fee_amount && !['Approved', 'Waiver Code Received', 'Waiver Applied'].includes(r.status)) acc[r.fee_currency || '?'] = (acc[r.fee_currency || '?'] ?? 0) + Number(r.fee_amount);
        return acc;
      }, {}),
    },
  });
});

applicationsRouter.patch('/fee-waivers/:applicationId', (req, res) => {
  const appId = Number(req.params.applicationId);
  const fw = get('SELECT * FROM fee_waivers WHERE application_id = ?', [appId]);
  if (!fw) return res.status(404).json({ error: 'Not found' });
  const b = { ...req.body };
  const today = nowIso().slice(0, 10);
  if (b.status === 'Requested' && !fw.requested) { b.requested = 1; b.request_date = b.request_date ?? today; }
  if (b.status === 'Approved' && !b.approval_date) b.approval_date = today;
  if (b.status === 'Rejected' && !b.rejection_date) b.rejection_date = today;
  if (b.waiver_code && !b.status && !['Waiver Applied'].includes(fw.status)) b.status = 'Waiver Code Received';
  update('fee_waivers', fw.id, b);
  // mirror into application lifecycle where it is clearly a fee-waiver step
  const app = byId('applications', appId)!;
  const mirror: Record<string, string> = { Requested: 'Fee Waiver Requested', Approved: 'Fee Waiver Approved', Rejected: 'Fee Waiver Rejected' };
  if (b.status && mirror[b.status] && !['Submitted', 'Submission Confirmation Received', 'Under Review'].includes(app.status)) setApplicationStatus(appId, mirror[b.status], 'user', 'Fee waiver update');
  const fwSection = get(`SELECT id FROM application_sections WHERE application_id = ? AND key = 'fee_waiver'`, [appId]);
  if (fwSection && b.status) {
    const secStatus = ['Approved', 'Waiver Code Received', 'Waiver Applied', 'Not Available', 'Not Eligible', 'Rejected'].includes(b.status) ? 'Completed'
      : ['Requested', 'Request In Progress', 'Available', 'Eligible', 'Eligibility Unknown', 'Request Not Started'].includes(b.status) ? 'In Progress' : null;
    if (secStatus) update('application_sections', fwSection.id, { status: secStatus, updated_by: 'system' });
  }
  audit('fee_waiver', fw.id, 'update', { status: b.status }); // waiver code intentionally not logged
  res.json(getApplicationDetail(appId));
});

// ---------------------------------------------------------------- approval & submission
function approvalSnapshot(appId: number) {
  const a = getApplicationDetail(appId)!;
  return {
    taken_at: nowIso(),
    university: a.university_name, program: a.program_name, intake: a.intake, deadline: a.deadline,
    completion: a.completion,
    missing_sections: a.sections.filter((s: any) => !['Completed', 'Not Applicable'].includes(s.status) && s.key !== 'submission').map((s: any) => s.name),
    documents: a.documents.map((d: any) => ({ name: d.name, status: d.effective_status, required: !!d.required })),
    fee: { amount: a.fee_waiver?.fee_amount, currency: a.fee_waiver?.fee_currency, waiver_status: a.fee_waiver?.status, paid: !!a.fee_waiver?.fee_paid },
    eligibility: a.eligibility.status,
    filled_fields: (get(`SELECT summary_json FROM automation_sessions WHERE application_id = ? ORDER BY id DESC LIMIT 1`, [appId])?.summary_json?.filled ?? []),
  };
}

applicationsRouter.post('/applications/:id/approval-request', (req, res) => {
  const appId = Number(req.params.id);
  const kind = req.body?.kind ?? 'Final submission';
  run(`UPDATE application_approvals SET status = 'Expired' WHERE application_id = ? AND kind = ? AND status = 'Pending'`, [appId, kind]);
  const snap = approvalSnapshot(appId);
  const id = insert('application_approvals', { application_id: appId, kind, status: 'Pending', snapshot_json: snap, requested_at: nowIso() });
  const a = getApplicationDetail(appId)!;
  notify({ type: 'Submission needs approval', title: `Approval needed: ${a.program_name}`, description: `${a.university_name} • ${kind} • ${a.completion.percent}% complete`, application_id: appId, program_id: a.program_id, university_id: a.university_id, dedupe_key: `approval:${id}` });
  audit('approval', id, 'request', { application_id: appId, kind });
  res.status(201).json(byId('application_approvals', id));
});

applicationsRouter.post('/approvals/:id/decide', (req, res) => {
  const id = Number(req.params.id);
  const ap = byId('application_approvals', id);
  if (!ap) return res.status(404).json({ error: 'Not found' });
  if (ap.status !== 'Pending') return res.status(409).json({ error: `Approval is already ${ap.status}` });
  const decision = req.body?.decision;
  if (!['Approved', 'Rejected'].includes(decision)) return res.status(400).json({ error: 'decision must be Approved or Rejected' });
  if (decision === 'Approved' && req.body?.confirm !== 'I have reviewed this application') {
    return res.status(400).json({ error: 'Explicit confirmation text is required to approve.' });
  }
  update('application_approvals', id, { status: decision, decided_at: nowIso(), decision_note: req.body?.note ?? null });
  audit('approval', id, decision === 'Approved' ? 'approve' : 'reject', { application_id: ap.application_id });
  res.json(getApplicationDetail(ap.application_id));
});

/** Record a submission. Without evidence the status becomes "Submission Attempted – Verification Pending". */
applicationsRouter.post('/applications/:id/submission', (req, res) => {
  const appId = Number(req.params.id);
  const { evidence_type, confirmation_ref, notes, submitted_at } = req.body ?? {};
  const verified = !!evidence_type && evidence_type !== 'Manual' ? true : !!(evidence_type === 'Manual' && confirmation_ref);
  insert('application_submission_records', {
    application_id: appId, attempted_at: submitted_at ?? nowIso(), verification_status: verified ? 'Verified' : 'Verification Pending',
    evidence_type: evidence_type ?? null, confirmation_ref: confirmation_ref ?? null, notes,
  });
  if (verified) {
    update('applications', appId, { submitted_at: submitted_at ?? nowIso(), confirmation_ref: confirmation_ref ?? null });
    setApplicationStatus(appId, confirmation_ref || evidence_type === 'Confirmation email' ? 'Submission Confirmation Received' : 'Submitted', 'user', `Evidence: ${evidence_type}`);
    run(`UPDATE application_sections SET status = 'Completed', updated_at = ? WHERE application_id = ? AND key IN ('submission','review')`, [nowIso(), appId]);
    for (const m of ['application_submitted', ...(confirmation_ref || evidence_type === 'Confirmation email' ? ['confirmation_received'] : [])]) {
      run(`INSERT INTO application_progress (application_id, milestone, achieved, achieved_at, source, evidence) VALUES (?,?,1,?,?,?)
        ON CONFLICT(application_id, milestone) DO UPDATE SET achieved = 1, achieved_at = excluded.achieved_at, evidence = excluded.evidence`, [appId, m, nowIso(), 'manual', `${evidence_type}${confirmation_ref ? `: ${confirmation_ref}` : ''}`]);
    }
    const a = getApplicationDetail(appId)!;
    notify({ type: 'Application submitted', title: `Submitted: ${a.program_name}`, description: `${a.university_name} • ${a.intake}${confirmation_ref ? ` • Ref ${confirmation_ref}` : ''}`, application_id: appId, program_id: a.program_id, university_id: a.university_id, verification_status: 'Officially Verified', dedupe_key: `submitted:${appId}` });
  } else {
    setApplicationStatus(appId, 'Submission Attempted – Verification Pending', 'user', 'No evidence provided yet');
  }
  res.json(getApplicationDetail(appId));
});

// ---------------------------------------------------------------- calendar extras
applicationsRouter.post('/calendar-events', (req, res) => {
  const b = req.body ?? {};
  if (!b.title || !b.date || !b.kind) return res.status(400).json({ error: 'title, kind and date required' });
  const id = insert('calendar_events', b);
  if (b.kind === 'Interview' && b.application_id) update('applications', Number(b.application_id), { interview_date: b.date });
  res.status(201).json(byId('calendar_events', id));
});
applicationsRouter.delete('/calendar-events/:id', (req, res) => {
  run('DELETE FROM calendar_events WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
});
