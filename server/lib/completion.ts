// Application completion, document readiness, milestones and "next action" derivation.
import { DEFAULT_SECTIONS, DOC_READY_STATUSES, MILESTONES } from '../../shared/constants.js';

export interface SectionRow { key: string; name: string; status: string; weight: number | null; sort_order?: number }
export interface Completion {
  percent: number;
  completed: number;
  remaining: number;
  applicable: number;
  inProgress: number;
  currentStage: string;
  nextSection: string | null;
}

/**
 * Weighted completion. Not Applicable sections are excluded from both numerator and denominator.
 * Completed = full credit; In Progress / Requires Review = `partialCredit` (default 0.5).
 */
export function computeCompletion(sections: SectionRow[], weights: Record<string, number>, partialCredit = 0.5): Completion {
  const applicable = sections.filter((s) => s.status !== 'Not Applicable');
  let total = 0, got = 0;
  for (const s of applicable) {
    const w = s.weight ?? weights[s.key] ?? DEFAULT_SECTIONS.find((d) => d.key === s.key)?.weight ?? 5;
    total += w;
    if (s.status === 'Completed') got += w;
    else if (s.status === 'In Progress' || s.status === 'Requires Review') got += w * partialCredit;
  }
  const completed = applicable.filter((s) => s.status === 'Completed').length;
  const ordered = [...applicable].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const next = ordered.find((s) => s.status === 'Requires Review') ?? ordered.find((s) => s.status === 'In Progress') ?? ordered.find((s) => s.status === 'Not Started');
  const lastDone = [...ordered].reverse().find((s) => s.status === 'Completed');
  return {
    percent: total ? Math.round((got / total) * 100) : 0,
    completed,
    remaining: applicable.length - completed,
    applicable: applicable.length,
    inProgress: applicable.filter((s) => s.status === 'In Progress' || s.status === 'Requires Review').length,
    currentStage: next ? next.name : lastDone ? 'All sections complete' : 'Not started',
    nextSection: next?.name ?? null,
  };
}

export interface DocRow { doc_key: string; name: string; required: number; required_for: string; status: string | null; master_status?: string | null }
export interface DocSummary { total: number; required: number; ready: number; pending: number; needsRevision: number; complete: boolean; missing: string[] }

export function effectiveDocStatus(d: DocRow): string {
  return d.status ?? d.master_status ?? 'Not Available';
}

/** Readiness counts only documents required for submission. */
export function summarizeDocs(docs: DocRow[]): DocSummary {
  const req = docs.filter((d) => d.required && d.required_for === 'Submission');
  const isReady = (d: DocRow) => DOC_READY_STATUSES.includes(effectiveDocStatus(d));
  const ready = req.filter(isReady);
  return {
    total: docs.length,
    required: req.length,
    ready: ready.length,
    pending: req.length - ready.length,
    needsRevision: req.filter((d) => effectiveDocStatus(d) === 'Needs Revision').length,
    complete: req.length > 0 && ready.length === req.length,
    missing: req.filter((d) => !isReady(d)).map((d) => d.name),
  };
}

export interface MilestoneState { key: string; label: string; achieved: boolean; achieved_at: string | null; source: string; evidence: string | null }

export function deriveMilestones(
  records: { milestone: string; achieved: number; achieved_at: string | null; source: string; evidence: string | null }[],
  sections: SectionRow[],
  docs: DocSummary,
  docRows: DocRow[],
  feeWaiver: { status?: string; requested?: number } | null,
  app: { status: string; submitted_at?: string | null; confirmation_ref?: string | null },
): MilestoneState[] {
  const rec = new Map(records.map((r) => [r.milestone, r]));
  const sec = new Map(sections.map((s) => [s.key, s.status]));
  const docReady = (keys: string[]) => {
    const rows = docRows.filter((d) => keys.includes(d.doc_key) && d.required);
    return rows.length > 0 && rows.every((d) => DOC_READY_STATUSES.includes(effectiveDocStatus(d)));
  };
  const fw = feeWaiver?.status ?? 'Not Investigated';
  const derived: Record<string, boolean> = {
    application_started: sections.some((s) => s.status !== 'Not Started' && s.status !== 'Not Applicable'),
    documents_ready: docs.complete,
    sop_ready: docReady(['sop', 'personal_statement', 'motivation_letter']),
    recommendations_ready: docReady(['lor1', 'lor2', 'lor3']),
    fee_waiver_investigated: fw !== 'Not Investigated',
    fee_waiver_requested: !!feeWaiver?.requested || ['Requested', 'Approved', 'Rejected', 'Waiver Code Received', 'Waiver Applied'].includes(fw),
    fee_waiver_approved: ['Approved', 'Waiver Code Received', 'Waiver Applied'].includes(fw),
  };
  return MILESTONES.map((m) => {
    const r = rec.get(m.key);
    if (r) return { key: m.key, label: m.label, achieved: !!r.achieved, achieved_at: r.achieved_at, source: r.source, evidence: r.evidence };
    let achieved = derived[m.key] ?? false;
    if (m.derivedFromSection) achieved = sec.get(m.derivedFromSection) === 'Completed';
    return { key: m.key, label: m.label, achieved, achieved_at: null, source: 'derived', evidence: null };
  });
}

export function deriveNextAction(
  app: { status: string; next_action?: string | null },
  completion: Completion,
  docs: DocSummary,
  feeWaiver: { status?: string; waiver_available?: string | null } | null,
  pendingApproval: boolean,
): string {
  if (app.next_action) return app.next_action;
  const s = app.status;
  if (pendingApproval) return 'Review and approve/reject the final submission';
  if (s === 'Submission Attempted – Verification Pending') return 'Verify submission (confirmation page/email/number)';
  if (['Submitted', 'Submission Confirmation Received', 'Under Review'].includes(s)) return 'Wait for decision; watch email/portal';
  if (s === 'Interview Invited') return 'Prepare for interview';
  if (s === 'Additional Documents Requested') return 'Send requested documents';
  if (['Admission Offer Received', 'Conditional Offer'].includes(s)) return 'Review offer and respond before the deadline';
  if (['Rejected', 'Withdrawn', 'Application Closed'].includes(s)) return 'No action';
  if (s === 'Interested' || s === 'Shortlisted') return 'Check eligibility and confirm intake/deadline';
  if (s === 'Portal Registration Pending') return 'Register on the application portal';
  const fw = feeWaiver?.status;
  if ((feeWaiver?.waiver_available === 'Yes' || fw === 'Available' || fw === 'Eligible') && !['Requested', 'Approved', 'Waiver Code Received', 'Waiver Applied'].includes(fw ?? '')) {
    return 'Request the application fee waiver';
  }
  if (docs.pending > 0) return `Prepare documents: ${docs.missing.slice(0, 3).join(', ')}${docs.missing.length > 3 ? '…' : ''}`;
  if (completion.nextSection) return `Complete section: ${completion.nextSection}`;
  if (completion.percent >= 95) return 'Request final-submission approval';
  return 'Continue application';
}
