// npm run db:copy-to-turso -- --yes
// Copies everything from your local database (data/portal.db) into the hosted Turso database,
// REPLACING what is in Turso. Needs TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in the environment
// (e.g. from `vercel env pull .env.local` – see README → Hosting on Vercel).
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { DATA_DIR, openDb, closeDb } from '../db/index.js';

const local = process.env.LOCAL_DATABASE_PATH ?? path.join(DATA_DIR, 'portal.db');
const url = process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL;
const token = process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN;
if (!url) { console.error('TURSO_DATABASE_URL is not set.'); process.exit(1); }
if (!fs.existsSync(local)) { console.error(`Local database not found: ${local}`); process.exit(1); }
if (!process.argv.includes('--yes')) {
  console.error(`This REPLACES all data in ${url.replace(/\?.*/, '')} with ${local}.\nRe-run with --yes to continue.`);
  process.exit(1);
}

// 1. Make sure the remote schema exists (runs migrations through the normal code path).
openDb();
closeDb();

// 2. Copy table by table.
const src = new DatabaseSync(local, { readOnly: true });
const Database = createRequire(import.meta.url)('libsql');
const dst = new Database(url, token ? { authToken: token } : {});
const tables = (src.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'`).all() as any[]).map((t) => t.name);
dst.exec('PRAGMA foreign_keys = OFF');
dst.exec('BEGIN');
try {
  for (const t of tables) {
    dst.exec(`DELETE FROM ${t}`);
    const rows = src.prepare(`SELECT * FROM ${t}`).all() as Record<string, any>[];
    if (!rows.length) continue;
    const cols = Object.keys(rows[0]);
    const stmt = dst.prepare(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
    for (const r of rows) stmt.run(...cols.map((c) => r[c]));
    console.log(`${t}: ${rows.length} row(s)`);
  }
  dst.exec('COMMIT');
} catch (e) {
  dst.exec('ROLLBACK');
  throw e;
} finally {
  dst.exec('PRAGMA foreign_keys = ON');
}
console.log('Done. Your hosted portal now has the same data as the local one.');
