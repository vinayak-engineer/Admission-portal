import { get, nowIso, run, all } from '../db/index.js';
import { DEFAULT_SETTINGS } from '../db/seed.js';

export function getSetting<T = any>(key: string): T {
  const row = get<{ value_json: any }>('SELECT value_json FROM user_settings WHERE key = ?', [key]);
  const def = DEFAULT_SETTINGS[key];
  if (!row) return def as T;
  const v = row.value_json;
  // merge object defaults so newly added keys get defaults
  if (def && typeof def === 'object' && !Array.isArray(def) && v && typeof v === 'object' && !Array.isArray(v)) {
    return { ...def, ...v } as T;
  }
  return v as T;
}

export function setSetting(key: string, value: any) {
  run(
    'INSERT INTO user_settings (key, value_json, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
    [key, JSON.stringify(value), nowIso()],
  );
}

export function allSettings(): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) out[key] = getSetting(key);
  for (const r of all<{ key: string; value_json: any }>('SELECT key, value_json FROM user_settings')) {
    if (!(r.key in out)) out[r.key] = r.value_json;
  }
  return out;
}
