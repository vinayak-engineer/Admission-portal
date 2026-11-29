// Hosted (Vercel) mode: password login, cron secret, local-only features disabled.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { openDb } from '../server/db/index.js';
import { ensureDefaults } from '../server/db/seed.js';
import { createApp } from '../server/app.js';
import { makeSessionToken, verifySessionToken } from '../server/lib/auth.js';

const saved = { ...process.env };
let app: ReturnType<typeof createApp>;
const H = { 'X-Portal-Client': '1', Host: 'my-portal.vercel.app' };

beforeAll(() => {
  Object.assign(process.env, { VERCEL: '1', APP_PASSWORD: 'correct horse battery', SESSION_SECRET: 'x'.repeat(40), CRON_SECRET: 'cron-secret-123' });
  openDb(':memory:');
  ensureDefaults();
  app = createApp();
});
afterAll(() => {
  for (const k of ['VERCEL', 'APP_PASSWORD', 'SESSION_SECRET', 'CRON_SECRET']) if (!(k in saved)) delete process.env[k];
});

async function login() {
  const r = await request(app).post('/api/auth/login').set(H).send({ password: 'correct horse battery' });
  expect(r.status).toBe(200);
  const cookie = r.headers['set-cookie'][0];
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Strict/);
  return cookie.split(';')[0];
}

describe('hosted mode', () => {
  it('accepts the public host but requires sign-in for every API route', async () => {
    expect((await request(app).get('/api/health').set(H)).status).toBe(200);
    const r = await request(app).get('/api/universities').set(H);
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('UNAUTHENTICATED');
    expect((await request(app).get('/api/auth/me').set(H)).body).toMatchObject({ authRequired: true, authenticated: false, configError: null });
  });

  it('rejects wrong passwords and grants access with the session cookie', async () => {
    expect((await request(app).post('/api/auth/login').set(H).send({ password: 'nope' })).status).toBe(401);
    const cookie = await login();
    expect((await request(app).get('/api/universities').set(H).set('Cookie', cookie)).status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(H).set('Cookie', cookie)).body.authenticated).toBe(true);
    expect((await request(app).get('/api/universities').set(H).set('Cookie', 'portal_session=forged.token')).status).toBe(401);
  });

  it('signs sessions and expires them', () => {
    expect(verifySessionToken(makeSessionToken())).toBe(true);
    expect(verifySessionToken(makeSessionToken(Date.now() - 31 * 86400_000))).toBe(false);
    const [p] = makeSessionToken().split('.');
    expect(verifySessionToken(`${p}.AAAA`)).toBe(false);
  });

  it('protects the cron endpoint with CRON_SECRET and runs due jobs', async () => {
    expect((await request(app).get('/api/cron/tick').set(H)).status).toBe(401);
    const r = await request(app).get('/api/cron/tick').set(H).set('Authorization', 'Bearer cron-secret-123');
    expect(r.status).toBe(200);
    expect(r.body.ran.map((x: any) => x.job)).toEqual(expect.arrayContaining(['deadline_reminders', 'intake_status_refresh']));
  });

  it('disables local-only features (browser automation, mock portal)', async () => {
    const cookie = await login();
    const c = (m: 'post' | 'get', p: string) => request(app)[m](`/api${p}`).set(H).set('Cookie', cookie);
    const u = await c('post', '/universities').send({ name: 'Hosted University', tier: 1 });
    const p = await c('post', '/programs').send({ university_id: u.body.id, name: 'MSc AI' });
    const i = await c('post', `/programs/${p.body.id}/intakes`).send({ season: 'Fall', year: 2027, status: 'Open' });
    const a = await c('post', '/applications').send({ program_id: p.body.id, intake_id: i.body.id });
    const s = await c('post', '/automation/sessions').send({ application_id: a.body.id, mode: 'Autofill', url: 'https://example.edu' });
    expect(s.status).toBe(400);
    expect(s.body.error).toMatch(/local app/);
    expect((await c('post', '/automation/sessions').send({ application_id: a.body.id, mode: 'Assisted' })).status).toBe(201);
    expect((await request(app).get('/mock-portal/').set(H)).status).not.toBe(200);
    expect((await c('get', '/meta')).body.hosted).toBe(true);
  });

  it('fails closed when login is not configured', async () => {
    const secret = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    const r = await request(app).get('/api/universities').set(H);
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('AUTH_NOT_CONFIGURED');
    process.env.SESSION_SECRET = secret;
  });
});
