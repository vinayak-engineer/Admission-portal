import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIGRATIONS } from './schema.js';
// Static import so Vercel's bundler includes the Turso driver (its native binary is added via vercel.json includeFiles).
import Libsql from 'libsql';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(here, '../..');
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(PROJECT_ROOT, 'data');

type Row = Record<string, any>;

/** Minimal synchronous driver surface shared by node:sqlite and libsql (Turso). */
interface Driver {
  exec(sql: string): unknown;
  prepare(sql: string): { all(...p: any[]): unknown[]; get(...p: any[]): unknown; run(...p: any[]): { changes: number | bigint; lastInsertRowid: number | bigint } };
  close(): void;
}

let db: Driver | null = null;
let currentPath = '';
const columnCache = new Map<string, Set<string>>();

/** Turso (hosted) mode is active when a libSQL URL is configured. */
export function remoteUrl(): string | null {
  return process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL || null;
}
export function isRemoteDb() {
  return !!remoteUrl() && currentPath === remoteUrl();
}
/** True when running on Vercel (serverless): no local disk, no browser automation, no in-process scheduler. */
export function isHosted() {
  return !!process.env.VERCEL;
}

function openLibsql(target: string, authToken?: string): Driver {
  // libsql has a better-sqlite3-compatible synchronous API.
  return new (Libsql as any)(target, authToken ? { authToken } : {}) as Driver;
}

export function nowIso() {
  return new Date().toISOString();
}
export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function dbPath() {
  return currentPath;
}

/**
 * Open (or re-open) the database.
 *  - TURSO_DATABASE_URL set → hosted Turso database (libsql driver)
 *  - otherwise a local SQLite file (node:sqlite). `file` may be ':memory:' for tests.
 *  - DB_DRIVER=libsql forces the libsql driver on a local file (used to test Turso compatibility).
 */
export function openDb(file?: string) {
  if (db) db.close();
  columnCache.clear();
  const url = remoteUrl();
  if (!file && url) {
    db = openLibsql(url, process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN);
    currentPath = url;
    db.exec('PRAGMA foreign_keys = ON;');
    migrate();
    return db;
  }
  if (!file && isHosted()) {
    throw new Error('TURSO_DATABASE_URL is not set. On Vercel the portal needs a Turso database (see README → Hosting on Vercel).');
  }
  file = file ?? (process.env.DATABASE_PATH || path.join(DATA_DIR, 'portal.db'));
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
    if (path.resolve(path.dirname(file)) === path.resolve(DATA_DIR)) {
      try { fs.chmodSync(DATA_DIR, 0o700); } catch { /* ignore */ }
    }
  }
  db = process.env.DB_DRIVER === 'libsql' ? openLibsql(file) : new DatabaseSync(file);
  currentPath = file;
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  migrate();
  if (file !== ':memory:') {
    try { fs.chmodSync(file, 0o600); } catch { /* ignore */ }
  }
  return db;
}

export function closeDb() {
  if (db) db.close();
  db = null;
}

export function raw(): Driver {
  if (!db) openDb();
  return db!;
}

function migrate() {
  const d = db!;
  d.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set((d.prepare('SELECT name FROM schema_migrations').all() as Row[]).map((r) => r.name));
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    d.exec('BEGIN');
    try {
      d.exec(m.sql);
      d.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(m.name, nowIso());
      d.exec('COMMIT');
    } catch (e) {
      try { d.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw new Error(`Migration ${m.name} failed: ${(e as Error).message}`);
    }
  }
}

// ---------------------------------------------------------------- value conversion
function toSql(v: any): any {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  if (v === '') return null;
  return v;
}

/** Parse *_json columns on the way out (and normalise any upper-case column names from the server). */
export function hydrate<T extends Row | undefined>(row: T): T {
  if (!row) return row;
  const out: Row = {};
  for (const [rawKey, v] of Object.entries(row)) {
    if (rawKey === '_metadata') continue; // libsql driver internals
    const k = /[A-Z]/.test(rawKey) ? rawKey.toLowerCase() : rawKey;
    if (k.endsWith('_json') && typeof v === 'string') {
      try { out[k] = JSON.parse(v); } catch { out[k] = v; }
    } else out[k] = v;
  }
  return out as T;
}

function bindParams(params: any): any[] | Row {
  if (Array.isArray(params)) return params.map(toSql);
  const o: Row = {};
  for (const [k, v] of Object.entries(params ?? {})) o[k] = toSql(v);
  return o;
}

/**
 * Turso closes idle connections; the next query then fails with "connection closed" / stream errors.
 * Outside a transaction such a query is safe to retry once on a fresh connection.
 */
const DROPPED = /connection closed|Hrana\(Http|stream (not found|expired|closed)|STREAM_EXPIRED|ECONNRESET|socket hang up/i;
function withReconnect<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e: any) {
    if (!isRemoteDb() || txDepth > 0 || !DROPPED.test(String(e?.message ?? e))) throw e;
    console.warn("[db] connection dropped – reconnecting:", String(e?.message ?? e).slice(0, 120));
    openDb();
    return fn();
  }
}

export function all<T = any>(sql: string, params: any = []): T[] {
  return withReconnect(() => {
    const st = raw().prepare(sql);
    const p = bindParams(params);
    const rows = Array.isArray(p) ? st.all(...p) : st.all(p);
    return (rows as Row[]).map((r) => hydrate({ ...r })) as T[];
  });
}

export function get<T = any>(sql: string, params: any = []): T | undefined {
  return withReconnect(() => {
    const st = raw().prepare(sql);
    const p = bindParams(params);
    const r = Array.isArray(p) ? st.get(...p) : st.get(p);
    return r ? (hydrate({ ...(r as Row) }) as T) : undefined;
  });
}

export function run(sql: string, params: any = []) {
  return withReconnect(() => {
    const st = raw().prepare(sql);
    const p = bindParams(params);
    const r = Array.isArray(p) ? st.run(...p) : st.run(p);
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  });
}

let txDepth = 0;
export function tx<T>(fn: () => T): T {
  const d = raw();
  if (txDepth > 0) {
    txDepth++;
    try { return fn(); } finally { txDepth--; }
  }
  d.exec('BEGIN IMMEDIATE');
  txDepth++;
  try {
    const r = fn();
    d.exec('COMMIT');
    return r;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  } finally {
    txDepth--;
  }
}

export function columns(table: string): Set<string> {
  let c = columnCache.get(table);
  if (!c) {
    // Lower-cased: SQLite column names are case-insensitive, and Turso's server may report some in upper case
    // (e.g. "TRIGGER"). All columns in this app's schema are lower case.
    c = new Set((raw().prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((r) => String(r.name).toLowerCase()));
    columnCache.set(table, c);
  }
  return c;
}

/** Keep only real, writable columns of `table`. */
export function pick(table: string, data: Row, exclude: string[] = ['id', 'created_at']): Row {
  const cols = columns(table);
  const out: Row = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (cols.has(k) && !exclude.includes(k) && v !== undefined) out[k] = v;
  }
  return out;
}

/** Quote an identifier (column names come only from PRAGMA table_info, never from user input). */
const q = (name: string) => `"${name.replace(/"/g, '')}"`;

export function insert(table: string, data: Row): number {
  const cols = columns(table);
  const row = pick(table, data, ['id']);
  if (cols.has('created_at') && row.created_at == null) row.created_at = nowIso();
  if (cols.has('updated_at') && row.updated_at == null) row.updated_at = nowIso();
  const keys = Object.keys(row);
  // Column names are quoted: some (e.g. "trigger") are SQL keywords that Turso rejects unquoted.
  const sql = `INSERT INTO ${table} (${keys.map(q).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  return run(sql, keys.map((k) => row[k])).lastId;
}

export function update(table: string, id: number, data: Row, idCol = 'id'): number {
  const cols = columns(table);
  const row = pick(table, data, ['id', 'created_at', idCol]);
  if (cols.has('updated_at')) row.updated_at = nowIso();
  const keys = Object.keys(row);
  if (!keys.length) return 0;
  const sql = `UPDATE ${table} SET ${keys.map((k) => `${q(k)} = ?`).join(', ')} WHERE ${q(idCol)} = ?`;
  return run(sql, [...keys.map((k) => row[k]), id]).changes;
}

export function byId<T = any>(table: string, id: number | string): T | undefined {
  return get<T>(`SELECT * FROM ${table} WHERE id = ?`, [Number(id)]);
}

export function audit(entity_type: string, entity_id: number | null, action: string, details?: any, actor = 'user') {
  run('INSERT INTO audit_logs (at, actor, entity_type, entity_id, action, details) VALUES (?,?,?,?,?,?)', [
    nowIso(), actor, entity_type, entity_id, action, details == null ? null : JSON.stringify(details),
  ]);
}
