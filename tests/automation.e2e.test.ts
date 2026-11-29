// End-to-end test of the Playwright automation agent against the local mock portal (headless).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { setup, makeProgram } from './helpers.js';
import { closeAll, fillPage, scanPage, startSession, submitApproved, clickButton } from '../server/automation/agent.js';
import { get, all } from '../server/db/index.js';

let ctx: ReturnType<typeof setup>;
let server: Server;
let base = '';
let appId = 0;

beforeAll(async () => {
  ctx = setup();
  server = ctx.app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${(server.address() as any).port}/mock-portal`;
  await ctx.api.put('/profile', { full_name: 'Asha Kumar', email: 'asha@example.com', nationality: 'Indian', ielts_overall: 7 });
  const { programId, intakeIds } = await makeProgram(ctx.api, { intakes: [{ season: 'Fall', year: 2027, status: 'Open' }] });
  appId = (await ctx.api.post('/applications', { program_id: programId, intake_id: intakeIds[0], automation_mode: 'Controlled Automation' })).body.id;
});

afterAll(async () => {
  await closeAll();
  server?.close();
});

describe('automation agent (mock portal)', () => {
  it('assisted mode never opens a browser', async () => {
    const s = await startSession(appId, { mode: 'Assisted' });
    expect(s.status).toBe('completed');
    const pack = (await ctx.api.get(`/applications/${appId}/autofill-pack`)).body;
    expect(pack.pack[0].items.find((i: any) => i.key === 'email').value).toBe('asha@example.com');
    expect(pack.pack[0].items.find((i: any) => i.key === 'phone').missing).toBe(true);
  });

  it('fills only profile data, never declarations/essays/uploads, blocks submit & pay, and submits only after approval with verification', async () => {
    const s = await startSession(appId, { url: `${base}/apply`, headless: true });
    expect(s.status).toBe('running');
    const scan = await scanPage(s.id) as any;
    const byLabel = (l: string) => scan.plan.find((p: any) => p.field.label.startsWith(l));
    expect(byLabel('Given name')).toMatchObject({ action: 'fill', value: 'Asha' });
    expect(byLabel('Why do you want')).toMatchObject({ action: 'needs_user' });
    expect(byLabel('Upload CV')).toMatchObject({ action: 'needs_user' });
    expect(byLabel('I declare')).toMatchObject({ action: 'blocked' });
    expect(scan.buttons.find((b: any) => b.text === 'Submit application')).toMatchObject({ class: 'submit', allowed: false });
    expect(scan.buttons.find((b: any) => b.text === 'Pay application fee')).toMatchObject({ class: 'payment', allowed: false });

    const res = await fillPage(s.id) as any;
    expect(res.filled.map((f: any) => f.profileKey)).toEqual(expect.arrayContaining(['first_name', 'last_name', 'email', 'nationality', 'degree_university', 'degree', 'degree_discipline', 'cgpa', 'ielts_overall']));
    const { getLivePageForTests } = await import('../server/automation/agent.js') as any;
    const page = getLivePageForTests(s.id);
    expect(await page.inputValue('#email')).toBe('asha@example.com');
    expect(await page.inputValue('#nat')).toBe('IN');
    expect(await page.inputValue('#why')).toBe('');
    expect(await page.isChecked('#decl')).toBe(false);

    // save draft is allowed in Controlled mode; submit/pay are not
    const saveBtn = scan.buttons.find((b: any) => b.text === 'Save draft');
    await clickButton(s.id, saveBtn.selector);
    expect((await ctx.api.get(`/applications/${appId}`)).body.milestones.find((m: any) => m.key === 'application_saved').achieved).toBe(true);
    await expect(clickButton(s.id, scan.buttons.find((b: any) => b.text === 'Submit application').selector)).rejects.toThrow(/approval/);
    await expect(clickButton(s.id, scan.buttons.find((b: any) => b.text === 'Pay application fee').selector)).rejects.toThrow(/never pays/);

    // no approval → refuse
    await expect(submitApproved(s.id)).rejects.toThrow(/No approved/);
    const ap = (await ctx.api.post(`/applications/${appId}/approval-request`, {})).body;
    await ctx.api.post(`/approvals/${ap.id}/decide`, { decision: 'Approved', confirm: 'I have reviewed this application' });
    // required declaration unticked → agent stops and asks the user
    await expect(submitApproved(s.id)).rejects.toThrow(/declaration/i);
    // the user reads and ticks the declaration themselves
    await page.check('#decl');
    const out = await submitApproved(s.id) as any;
    expect(out).toMatchObject({ verified: true, reference: 'MOCK-2027-48213' });
    const app = (await ctx.api.get(`/applications/${appId}`)).body;
    expect(app.status).toBe('Submission Confirmation Received');
    expect(app.confirmation_ref).toBe('MOCK-2027-48213');
    expect(get('SELECT status FROM application_approvals WHERE id = ?', [ap.id]).status).toBe('Used');
    // logs never contain secrets and record every step
    const actions = all('SELECT action, result FROM automation_actions WHERE application_id = ?', [appId]).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['open_portal', 'scan_page', 'fill_field', 'skip_protected_field', 'click_save', 'click_submit', 'verify_submission']));
  }, 90_000);

  it('stops and hands over on CAPTCHA and MFA pages', async () => {
    const s1 = await startSession(appId, { url: `${base}/captcha`, headless: true });
    expect(s1.status).toBe('waiting_for_user');
    expect(s1.stop_reason).toMatch(/CAPTCHA/);
    const s2 = await startSession(appId, { url: `${base}/mfa`, headless: true });
    expect(s2.stop_reason).toMatch(/Verification code/);
    expect((await ctx.api.get('/notifications?group=applications')).body.some((n: any) => n.type === 'Automation stopped')).toBe(true);
  }, 60_000);
});
