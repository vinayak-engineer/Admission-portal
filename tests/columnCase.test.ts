// Regression: Turso's server can report keyword-like column names in upper case (e.g. "TRIGGER").
// Inserts/updates must still include those columns, or NOT NULL constraints fail.
import { beforeEach, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';
import { get, insert, run, update } from '../server/db/index.js';

beforeEach(() => { setup(); });

describe('column names are matched case-insensitively', () => {
  it('inserts and updates a column the database reports in upper case', () => {
    run('CREATE TABLE case_probe (id INTEGER PRIMARY KEY, "TRIGGER" TEXT NOT NULL, "Status" TEXT)');
    const id = insert('case_probe', { trigger: 'manual', status: 'running' });
    expect(get('SELECT * FROM case_probe WHERE id = ?', [id])).toEqual({ id, trigger: 'manual', status: 'running' });
    update('case_probe', id, { status: 'done' });
    expect(get('SELECT status FROM case_probe WHERE id = ?', [id]).status).toBe('done');
  });
});

describe('one-time repair of jobs that hit the column bug', async () => {
  const { requeueColumnBugFailures } = await import('../server/research/queue.js');
  it('requeues those jobs exactly once', async () => {
    const ctx = setup();
    const { body } = await ctx.api.post('/universities/bulk', { universities: [{ name: 'ETH Zurich', tier: 1 }, { name: 'Aalto University', tier: 2 }] });
    run(`UPDATE research_jobs SET status = 'failed', error = 'Could not start research (database error): NOT NULL constraint failed: discovery_runs.TRIGGER' WHERE university_id = ?`, [body.created[0].id]);
    run(`UPDATE research_jobs SET status = 'failed', error = 'No programs page' WHERE university_id = ?`, [body.created[1].id]);
    expect(requeueColumnBugFailures()).toBe(1);
    expect(get('SELECT status, attempts FROM research_jobs WHERE university_id = ?', [body.created[0].id])).toEqual({ status: 'queued', attempts: 0 });
    expect(get('SELECT status FROM research_jobs WHERE university_id = ?', [body.created[1].id]).status).toBe('failed');
    run(`UPDATE research_jobs SET status = 'failed', error = 'Could not start research (database error): x'`);
    expect(requeueColumnBugFailures()).toBe(0); // only once
  });
});
