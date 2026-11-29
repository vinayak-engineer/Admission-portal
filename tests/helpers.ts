import request from 'supertest';
import { openDb } from '../server/db/index.js';
import { ensureDefaults } from '../server/db/seed.js';
import { createApp } from '../server/app.js';

process.env.NODE_ENV = 'test';
process.env.PORTAL_NO_KEYCHAIN = '1';

export function setup() {
  openDb(':memory:');
  ensureDefaults();
  const app = createApp();
  const H = { 'X-Portal-Client': '1' };
  const call = {
    get: (p: string) => request(app).get(`/api${p}`),
    post: (p: string, body?: any) => request(app).post(`/api${p}`).set(H).send(body ?? {}),
    put: (p: string, body?: any) => request(app).put(`/api${p}`).set(H).send(body ?? {}),
    patch: (p: string, body?: any) => request(app).patch(`/api${p}`).set(H).send(body ?? {}),
    del: (p: string) => request(app).delete(`/api${p}`).set(H),
  };
  return { app, api: call };
}

/** Creates a university + program (+ optional intakes) through the API. */
export async function makeProgram(api: ReturnType<typeof setup>['api'], opts: { uni?: string; tier?: number; name?: string; degree_type?: string; requirements?: any; intakes?: any[] } = {}) {
  const u = await api.post('/universities', { name: opts.uni ?? 'Test University', tier: opts.tier ?? 1, country: 'Germany', website: 'https://www.test-uni.de' });
  const uid = u.body.id ?? (await api.get('/universities?archived=all')).body.find((x: any) => x.name === (opts.uni ?? 'Test University')).id;
  const p = await api.post('/programs', { university_id: uid, name: opts.name ?? 'MSc Data Science', degree_type: opts.degree_type, requirements: opts.requirements ?? {} });
  const intakeIds: number[] = [];
  for (const it of opts.intakes ?? []) intakeIds.push((await api.post(`/programs/${p.body.id}/intakes`, it)).body.id);
  return { universityId: uid, programId: p.body.id as number, intakeIds };
}
