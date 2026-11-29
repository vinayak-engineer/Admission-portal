// Application Automation Agent (Playwright).
//
// Modes
//   Assisted               – no browser control. Data pack + checklist; you do everything.
//   Autofill               – opens the portal in a visible browser; you log in/navigate; the agent fills
//                            fields it can map confidently from your profile. It never clicks anything.
//   Controlled Automation  – as Autofill, plus it may click Save / Next / Back. It stops before payment,
//                            declarations and final submission, and on CAPTCHA/MFA/blocks.
// Final submission is only possible via submitApproved(), which requires an Approved approval record
// created after you reviewed the snapshot, and it verifies confirmation evidence afterwards.
import path from 'node:path';
import fs from 'node:fs';
import { DATA_DIR, get, insert, isHosted, nowIso, update, run } from '../db/index.js';
import { decryptSecret, redact } from '../lib/crypto.js';
import { getProfile, notify, setApplicationStatus } from '../lib/services.js';
import { getSetting } from '../lib/settings.js';
import { planFill, type FormField } from './fieldMap.js';
import { classifyButton, detectBlocked, detectCaptcha, detectMfa, isClickAllowed, isPaymentField, verifySubmission } from './safeguards.js';

type BrowserContext = import('playwright').BrowserContext;
type Page = import('playwright').Page;

interface LiveSession { id: number; appId: number; mode: string; context: BrowserContext; page: Page }
const live = new Map<number, LiveSession>();

export function log(sessionId: number | null, appId: number, mode: string, action: string, result: 'ok' | 'skipped' | 'blocked' | 'error' | 'needs_user', extra: { target?: string; error?: string; details?: string; manual?: boolean; approval?: string } = {}) {
  insert('automation_actions', {
    session_id: sessionId, application_id: appId, at: nowIso(), mode, action, target: extra.target ? redact(extra.target).slice(0, 300) : null, result,
    error: extra.error ? redact(extra.error).slice(0, 500) : null, details: extra.details ? redact(extra.details).slice(0, 2000) : null,
    manual_intervention: extra.manual || result === 'needs_user' || result === 'blocked' ? 1 : 0, approval_status: extra.approval ?? null,
  });
}

function sessionRow(id: number) {
  return get('SELECT * FROM automation_sessions WHERE id = ?', [id]);
}

function stopWithReason(s: LiveSession, reason: string, status: 'waiting_for_user' | 'stopped' | 'failed' = 'waiting_for_user') {
  update('automation_sessions', s.id, { status, stop_reason: reason });
  const app = get('SELECT a.id, p.name AS program_name, u.name AS university_name, p.id AS program_id, u.id AS university_id FROM applications a JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id WHERE a.id = ?', [s.appId]);
  notify({ type: 'Automation stopped', title: `Automation paused: ${app?.program_name ?? 'application'}`, description: `${app?.university_name ?? ''} – ${reason}`, application_id: s.appId, program_id: app?.program_id, university_id: app?.university_id, dedupe_key: `autostop:${s.id}:${reason.slice(0, 40)}` });
}

function portalUrlFor(appId: number): string | null {
  const a = get(`SELECT a.portal_url, p.portal_url AS p_portal, p.admissions_url AS p_adm, u.portal_url AS u_portal, u.admissions_url AS u_adm FROM applications a JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id WHERE a.id = ?`, [appId]);
  return a ? a.portal_url || a.p_portal || a.u_portal || a.p_adm || a.u_adm || null : null;
}

export async function startSession(appId: number, opts: { mode?: string; url?: string; headless?: boolean } = {}) {
  const app = get('SELECT * FROM applications WHERE id = ?', [appId]);
  if (!app) throw Object.assign(new Error('Application not found'), { status: 404 });
  const mode = opts.mode ?? app.automation_mode;
  const url = opts.url ?? portalUrlFor(appId);
  const sid = insert('automation_sessions', { application_id: appId, mode, status: 'starting', current_url: url, started_at: nowIso() });
  if (mode === 'Assisted') {
    update('automation_sessions', sid, { status: 'completed', ended_at: nowIso(), stop_reason: 'Assisted mode – no browser control' });
    log(sid, appId, mode, 'assisted_session', 'ok', { details: 'Prepared data pack and checklist; you complete the portal yourself.' });
    return sessionRow(sid);
  }
  if (isHosted()) {
    update('automation_sessions', sid, { status: 'failed', ended_at: nowIso(), stop_reason: 'Browser automation runs only in the local app' });
    throw Object.assign(new Error('Autofill and Controlled Automation need a browser on your own computer. Open the local app (./start.sh) for this step, or switch this application to Assisted mode.'), { status: 400 });
  }
  if (!url) {
    update('automation_sessions', sid, { status: 'failed', ended_at: nowIso(), stop_reason: 'No portal URL recorded for this application/program/university' });
    log(sid, appId, mode, 'start', 'error', { error: 'No portal URL' });
    throw Object.assign(new Error('No application portal URL recorded. Add one to the application, program or university.'), { status: 400 });
  }
  for (const s of live.values()) if (s.appId === appId) await closeSession(s.id, 'Replaced by a new session');
  const { chromium } = await import('playwright');
  const cfg = getSetting<any>('automation');
  const profileDir = path.join(DATA_DIR, 'browser-profile', `app-${appId}`);
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(profileDir, { headless: opts.headless ?? !!cfg.headless, slowMo: cfg.slow_mo_ms ?? 0, viewport: { width: 1280, height: 860 } });
  } catch (e: any) {
    update('automation_sessions', sid, { status: 'failed', ended_at: nowIso(), stop_reason: 'Browser failed to start' });
    log(sid, appId, mode, 'launch_browser', 'error', { error: String(e?.message ?? e) });
    throw Object.assign(new Error(`Could not start Chromium. Run "npm run playwright:install". (${String(e?.message ?? e).split('\n')[0]})`), { status: 500 });
  }
  const page = context.pages()[0] ?? (await context.newPage());
  const s: LiveSession = { id: sid, appId, mode, context, page };
  live.set(sid, s);
  context.on('close', () => { live.delete(sid); const r = sessionRow(sid); if (r && !['completed', 'stopped', 'failed'].includes(r.status)) update('automation_sessions', sid, { status: 'stopped', ended_at: nowIso(), stop_reason: 'Browser closed' }); });
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    update('automation_sessions', sid, { status: 'running', current_url: page.url() });
    log(sid, appId, mode, 'open_portal', 'ok', { target: page.url() });
    await checkGuards(s);
  } catch (e: any) {
    log(sid, appId, mode, 'open_portal', 'error', { target: url, error: String(e?.message ?? e) });
    stopWithReason(s, `Could not open portal: ${String(e?.message ?? e).split('\n')[0]}`);
  }
  return sessionRow(sid);
}

/** Stops (and hands over) if CAPTCHA, MFA or a block page is present. Returns true when the agent must stop. */
async function checkGuards(s: LiveSession): Promise<boolean> {
  const html = await s.page.content();
  const text = await s.page.innerText('body').catch(() => '');
  if (detectCaptcha(html)) { log(s.id, s.appId, s.mode, 'guard', 'blocked', { target: 'CAPTCHA', details: 'CAPTCHA detected – please solve it yourself in the browser window, then press "Continue" in the Automation Center.' }); stopWithReason(s, 'CAPTCHA detected – solve it yourself, then continue.'); return true; }
  if (detectMfa(text)) { log(s.id, s.appId, s.mode, 'guard', 'blocked', { target: 'MFA/OTP', details: 'Verification code requested – enter it yourself.' }); stopWithReason(s, 'Verification code / MFA requested – complete it yourself, then continue.'); return true; }
  if (detectBlocked(text)) { log(s.id, s.appId, s.mode, 'guard', 'blocked', { target: 'Access restriction', details: 'Portal appears to block automation – continue manually.' }); stopWithReason(s, 'Portal blocked automated access – continue manually.'); return true; }
  return false;
}

async function scanFields(page: Page): Promise<FormField[]> {
  return page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('input, select, textarea')) as (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[];
    const out: any[] = [];
    els.forEach((el, idx) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || (el as HTMLInputElement).type === 'hidden') return;
      if (!el.getAttribute('data-portal-agent-id')) el.setAttribute('data-portal-agent-id', `f${idx}`);
      let label = '';
      if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) label = (l as HTMLElement).innerText; }
      if (!label) { const l = el.closest('label'); if (l) label = (l as HTMLElement).innerText; }
      if (!label) label = el.getAttribute('aria-label') ?? '';
      if (!label) { const lb = el.getAttribute('aria-labelledby'); if (lb) label = lb.split(' ').map((i) => document.getElementById(i)?.innerText ?? '').join(' '); }
      if (!label) { const prev = el.parentElement?.querySelector('label, .label, legend'); if (prev) label = (prev as HTMLElement).innerText; }
      out.push({
        selector: `[data-portal-agent-id="${el.getAttribute('data-portal-agent-id')}"]`,
        tag: el.tagName.toLowerCase(), type: (el as HTMLInputElement).type ?? el.tagName.toLowerCase(), name: el.getAttribute('name') ?? '', id: el.id ?? '',
        label: label.replace(/\s+/g, ' ').trim().slice(0, 200), placeholder: el.getAttribute('placeholder') ?? '', autocomplete: el.getAttribute('autocomplete'),
        maxLength: (el as HTMLInputElement).maxLength > 0 ? (el as HTMLInputElement).maxLength : null, required: !!(el as HTMLInputElement).required,
        value: (el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio' ? ((el as HTMLInputElement).checked ? 'checked' : '') : (el as HTMLInputElement).value ?? '',
        options: el.tagName === 'SELECT' ? Array.from((el as HTMLSelectElement).options).map((o) => ({ value: o.value, text: o.text })) : undefined,
      });
    });
    return out;
  });
}

async function scanButtons(page: Page) {
  return page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('button, input[type=submit], input[type=button], a[role=button], a.button, a.btn')) as HTMLElement[];
    return els.map((el, idx) => {
      if (!el.getAttribute('data-portal-agent-btn')) el.setAttribute('data-portal-agent-btn', `b${idx}`);
      return { selector: `[data-portal-agent-btn="${el.getAttribute('data-portal-agent-btn')}"]`, text: (el.innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '').trim().slice(0, 100) };
    });
  });
}

function live$(sessionId: number): LiveSession {
  const s = live.get(sessionId);
  if (!s) throw Object.assign(new Error('Session is not active (browser closed or server restarted). Start a new session.'), { status: 409 });
  return s;
}

/** Scan the current page: what can be filled, what needs you, what is blocked. */
export async function scanPage(sessionId: number) {
  const s = live$(sessionId);
  if (await checkGuards(s)) return { stopped: true, reason: sessionRow(sessionId)?.stop_reason };
  const fields = await scanFields(s.page);
  const cred = credentialFor(s.appId);
  const plan = planFill(fields, getProfile(), { allowPassword: !!cred, password: cred?.password ?? null, username: cred?.username ?? null });
  const buttons = (await scanButtons(s.page)).map((b) => ({ ...b, class: classifyButton(b.text), allowed: isClickAllowed(classifyButton(b.text), s.mode) }));
  update('automation_sessions', sessionId, { current_url: s.page.url(), status: 'running' });
  log(sessionId, s.appId, s.mode, 'scan_page', 'ok', { target: s.page.url(), details: `${fields.length} fields, ${plan.filter((p) => p.action === 'fill' || p.action === 'select').length} fillable, ${plan.filter((p) => p.action === 'needs_user').length} need you` });
  return { url: s.page.url(), title: await s.page.title(), plan: plan.map((p) => ({ ...p, value: p.profileKey === 'credential' ? '••••••' : p.value })), buttons };
}

function credentialFor(appId: number): { username: string | null; password: string } | null {
  const a = get('SELECT credential_id FROM applications WHERE id = ?', [appId]);
  if (!a?.credential_id) return null;
  const c = get('SELECT username, secret_enc FROM credentials WHERE id = ?', [a.credential_id]);
  if (!c) return null;
  try { return { username: c.username, password: decryptSecret(c.secret_enc) }; } catch { return null; }
}

/** Fill all confidently-mapped fields on the current page. Never clicks. */
export async function fillPage(sessionId: number) {
  const s = live$(sessionId);
  if (s.mode === 'Assisted') throw Object.assign(new Error('Assisted mode does not control the browser'), { status: 400 });
  if (await checkGuards(s)) return { stopped: true, reason: sessionRow(sessionId)?.stop_reason };
  const fields = await scanFields(s.page);
  const cred = credentialFor(s.appId);
  const plan = planFill(fields, getProfile(), { allowPassword: !!cred, password: cred?.password ?? null, username: cred?.username ?? null });
  const filled: { label: string; profileKey?: string }[] = [];
  const needsUser: { label: string; reason: string }[] = [];
  for (const p of plan) {
    const label = p.field.label || p.field.name || p.field.id || p.field.selector;
    try {
      if (p.action === 'fill') {
        await s.page.fill(p.field.selector, p.value!);
        filled.push({ label, profileKey: p.profileKey });
        log(sessionId, s.appId, s.mode, 'fill_field', 'ok', { target: label, details: p.profileKey === 'credential' ? 'password from encrypted vault (redacted)' : `from ${p.profileKey}` });
      } else if (p.action === 'select') {
        await s.page.selectOption(p.field.selector, p.value!);
        filled.push({ label, profileKey: p.profileKey });
        log(sessionId, s.appId, s.mode, 'select_option', 'ok', { target: label, details: `from ${p.profileKey}` });
      } else if (p.action === 'needs_user' || p.action === 'blocked') {
        needsUser.push({ label, reason: p.reason });
        log(sessionId, s.appId, s.mode, p.action === 'blocked' ? 'skip_protected_field' : 'needs_input', p.action === 'blocked' ? 'blocked' : 'needs_user', { target: label, details: p.reason });
      }
    } catch (e: any) {
      log(sessionId, s.appId, s.mode, 'fill_field', 'error', { target: label, error: String(e?.message ?? e).split('\n')[0] });
    }
  }
  const prev = sessionRow(sessionId)?.summary_json ?? {};
  const summary = { ...prev, filled: [...(prev.filled ?? []), ...filled], needs_user: needsUser, last_page: s.page.url(), updated_at: nowIso() };
  update('automation_sessions', sessionId, { summary_json: summary, current_url: s.page.url(), status: needsUser.length ? 'waiting_for_user' : 'running', stop_reason: needsUser.length ? `${needsUser.length} field(s) need your input` : null });
  run(`INSERT INTO application_progress (application_id, milestone, achieved, achieved_at, source, evidence) VALUES (?, 'application_started', 1, ?, 'automation', ?) ON CONFLICT(application_id, milestone) DO NOTHING`, [s.appId, nowIso(), `Autofill on ${s.page.url()}`]);
  return { filled, needsUser };
}

/** Controlled mode only: click a button the safety rules allow (save/next/back). */
export async function clickButton(sessionId: number, selector: string) {
  const s = live$(sessionId);
  const btns = await scanButtons(s.page);
  const b = btns.find((x) => x.selector === selector);
  if (!b) throw Object.assign(new Error('Button not found on current page'), { status: 404 });
  const cls = classifyButton(b.text);
  if (!isClickAllowed(cls, s.mode)) {
    log(sessionId, s.appId, s.mode, 'click', 'blocked', { target: b.text, details: `${cls} buttons are not clicked automatically in ${s.mode} mode` });
    throw Object.assign(new Error(cls === 'submit' ? 'Final submission requires approval (use Approve & Submit).' : cls === 'payment' ? 'The agent never pays fees. Pay yourself in the browser window.' : `Clicking "${b.text}" is not allowed in ${s.mode} mode.`), { status: 403 });
  }
  if (await checkGuards(s)) return { stopped: true };
  await Promise.all([s.page.waitForLoadState('domcontentloaded').catch(() => {}), s.page.click(selector)]);
  await s.page.waitForTimeout(500);
  log(sessionId, s.appId, s.mode, `click_${cls}`, 'ok', { target: b.text });
  if (cls === 'save') {
    run(`INSERT INTO application_progress (application_id, milestone, achieved, achieved_at, source, evidence) VALUES (?, 'application_saved', 1, ?, 'automation', ?) ON CONFLICT(application_id, milestone) DO UPDATE SET achieved_at = excluded.achieved_at, evidence = excluded.evidence`, [s.appId, nowIso(), `Clicked "${b.text}" on ${s.page.url()}`]);
    const app = get('SELECT status FROM applications WHERE id = ?', [s.appId])!;
    if (['Registered', 'Portal Registration Pending', 'Ready to Apply', 'Interested', 'Shortlisted'].includes(app.status)) setApplicationStatus(s.appId, 'Application In Progress', 'automation', 'Draft saved by agent');
  }
  update('automation_sessions', sessionId, { current_url: s.page.url() });
  await checkGuards(s);
  return { ok: true, url: s.page.url() };
}

/**
 * Final submission after explicit approval. Requirements:
 *   - an Approved "Final submission" approval for this application, decided within the last 24 h and not yet used;
 *   - mode is Controlled Automation (otherwise you click Submit yourself);
 *   - a submit button exists on the current page; no payment field, CAPTCHA or MFA present.
 * After clicking, submission is only marked as Submitted when confirmation evidence is detected.
 */
export async function submitApproved(sessionId: number) {
  const s = live$(sessionId);
  const approval = get(`SELECT * FROM application_approvals WHERE application_id = ? AND kind = 'Final submission' AND status = 'Approved' ORDER BY decided_at DESC LIMIT 1`, [s.appId]);
  if (!approval) { log(sessionId, s.appId, s.mode, 'submit', 'blocked', { details: 'No approved final-submission approval', approval: 'missing' }); throw Object.assign(new Error('No approved final-submission approval. Request and approve it first.'), { status: 403 }); }
  if (Date.now() - Date.parse(approval.decided_at) > 24 * 3600_000) { update('application_approvals', approval.id, { status: 'Expired' }); throw Object.assign(new Error('Approval expired (older than 24 hours). Request a new review.'), { status: 403 }); }
  if (s.mode !== 'Controlled Automation') throw Object.assign(new Error('Only Controlled Automation mode can submit. In other modes, click Submit yourself and record the evidence.'), { status: 403 });
  if (await checkGuards(s)) return { stopped: true };
  const fields = await scanFields(s.page);
  if (fields.some((f) => isPaymentField(`${f.label} ${f.name}`, f.autocomplete))) { stopWithReason(s, 'Payment form on page – pay yourself first.'); throw Object.assign(new Error('Payment fields present – the agent does not pay.'), { status: 403 }); }
  const submitBtn = (await scanButtons(s.page)).find((b) => classifyButton(b.text) === 'submit');
  if (!submitBtn) throw Object.assign(new Error('No submit button found on the current page. Navigate to the final review page.'), { status: 404 });
  const unchecked = fields.filter((f) => f.type === 'checkbox' && f.required && !f.value);
  if (unchecked.length) { stopWithReason(s, 'Required declarations/consents are unchecked – tick them yourself after reading.'); throw Object.assign(new Error('Required declaration checkboxes are not ticked. Read and tick them yourself.'), { status: 409 }); }
  update('application_approvals', approval.id, { status: 'Used' });
  const attemptedAt = nowIso();
  await Promise.all([s.page.waitForLoadState('domcontentloaded').catch(() => {}), s.page.click(submitBtn.selector)]);
  await s.page.waitForTimeout(1500);
  log(sessionId, s.appId, s.mode, 'click_submit', 'ok', { target: submitBtn.text, approval: `approval #${approval.id}` });
  const text = await s.page.innerText('body').catch(() => '');
  const v = verifySubmission(text);
  insert('application_submission_records', { application_id: s.appId, approval_id: approval.id, attempted_at: attemptedAt, verification_status: v.verified ? 'Verified' : 'Verification Pending', evidence_type: v.verified ? (v.reference ? 'Confirmation number' : 'Confirmation page') : null, confirmation_ref: v.reference, notes: `Submitted by agent at ${s.page.url()}` });
  if (v.verified) {
    update('applications', s.appId, { submitted_at: attemptedAt, confirmation_ref: v.reference });
    setApplicationStatus(s.appId, v.reference ? 'Submission Confirmation Received' : 'Submitted', 'automation', 'Confirmation page detected');
    run(`UPDATE application_sections SET status = 'Completed', updated_by = 'automation', updated_at = ? WHERE application_id = ? AND key IN ('submission','review')`, [nowIso(), s.appId]);
    for (const m of ['application_submitted', ...(v.reference ? ['confirmation_received'] : [])]) run(`INSERT INTO application_progress (application_id, milestone, achieved, achieved_at, source, evidence) VALUES (?,?,1,?,'automation',?) ON CONFLICT(application_id, milestone) DO UPDATE SET achieved = 1, achieved_at = excluded.achieved_at, evidence = excluded.evidence`, [s.appId, m, nowIso(), v.reference ? `Ref ${v.reference}` : 'Confirmation page']);
    log(sessionId, s.appId, s.mode, 'verify_submission', 'ok', { details: v.reference ? `Confirmation reference ${v.reference}` : 'Confirmation page detected' });
    update('automation_sessions', sessionId, { status: 'completed', stop_reason: 'Submitted and verified' });
    const a = get('SELECT p.name, p.id AS pid, u.name AS uname, u.id AS uid FROM applications a JOIN programs p ON p.id = a.program_id JOIN universities u ON u.id = p.university_id WHERE a.id = ?', [s.appId]);
    notify({ type: 'Application submitted', title: `Submitted: ${a?.name}`, description: `${a?.uname}${v.reference ? ` • Ref ${v.reference}` : ''}`, application_id: s.appId, program_id: a?.pid, university_id: a?.uid, verification_status: 'Officially Verified', dedupe_key: `submitted:${s.appId}` });
  } else {
    setApplicationStatus(s.appId, 'Submission Attempted – Verification Pending', 'automation', 'No confirmation detected after clicking submit');
    log(sessionId, s.appId, s.mode, 'verify_submission', 'needs_user', { details: 'No confirmation detected. Check the portal/email and record evidence.' });
    stopWithReason(s, 'Submission attempted but not verified – check the portal or your email and record the confirmation.');
  }
  return { verified: v.verified, reference: v.reference };
}

export async function resumeSession(sessionId: number) {
  const s = live$(sessionId);
  update('automation_sessions', sessionId, { status: 'running', stop_reason: null, current_url: s.page.url() });
  log(sessionId, s.appId, s.mode, 'resume_after_user', 'ok', { target: s.page.url() });
  const stopped = await checkGuards(s);
  return { stopped, url: s.page.url() };
}

export async function closeSession(sessionId: number, reason = 'Stopped by user') {
  const s = live.get(sessionId);
  if (s) {
    live.delete(sessionId);
    await s.context.close().catch(() => {});
  }
  const r = sessionRow(sessionId);
  if (r && !['completed', 'failed'].includes(r.status)) update('automation_sessions', sessionId, { status: 'stopped', ended_at: nowIso(), stop_reason: reason });
  if (r) log(sessionId, r.application_id, r.mode, 'stop_session', 'ok', { details: reason });
  return sessionRow(sessionId);
}

export function isLive(sessionId: number) {
  return live.has(sessionId);
}

/** Test helper: lets the e2e test act as the human user in the browser (e.g. ticking a declaration). */
export function getLivePageForTests(sessionId: number) {
  if (process.env.NODE_ENV !== 'test') throw new Error('Only available in tests');
  return live.get(sessionId)?.page;
}

export async function closeAll() {
  for (const id of [...live.keys()]) await closeSession(id, 'Server shutting down');
}
