// Secret handling for portal credentials and API keys.
// Secrets are encrypted with AES-256-GCM. The 32-byte master key is kept in the macOS Keychain
// (service "admissions-portal-master-key"); if the Keychain is unavailable we fall back to a
// key file with 0600 permissions in the data directory. Plaintext secrets are never stored in
// the database, never returned by the API, and never written to logs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DATA_DIR } from '../db/index.js';

const SERVICE = 'admissions-portal-master-key';
let cachedKey: Buffer | null = null;
export let keyStorage: 'keychain' | 'file' | 'memory' | 'env' = 'file';

function tryKeychainRead(): string | null {
  if (process.platform !== 'darwin' || process.env.PORTAL_NO_KEYCHAIN) return null;
  try {
    return execFileSync('security', ['find-generic-password', '-s', SERVICE, '-a', 'portal', '-w'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
  } catch {
    return null;
  }
}

function tryKeychainWrite(hex: string): boolean {
  if (process.platform !== 'darwin' || process.env.PORTAL_NO_KEYCHAIN) return false;
  try {
    execFileSync('security', ['add-generic-password', '-s', SERVICE, '-a', 'portal', '-w', hex, '-U'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function masterKey(): Buffer {
  if (cachedKey) return cachedKey;
  if (process.env.NODE_ENV === 'test') {
    cachedKey = crypto.createHash('sha256').update('test-only-key').digest();
    keyStorage = 'memory';
    return cachedKey;
  }
  // Hosted deployments (Vercel) provide the key as an environment variable – there is no Keychain or disk.
  if (process.env.ENCRYPTION_KEY) {
    if (!/^[0-9a-f]{64}$/i.test(process.env.ENCRYPTION_KEY)) throw new Error('ENCRYPTION_KEY must be 64 hex characters');
    keyStorage = 'env';
    return (cachedKey = Buffer.from(process.env.ENCRYPTION_KEY, 'hex'));
  }
  if (process.env.VERCEL) throw new Error('ENCRYPTION_KEY is not configured – required to store credentials or API keys on the hosted portal.');
  const fromChain = tryKeychainRead();
  if (fromChain && /^[0-9a-f]{64}$/.test(fromChain)) {
    keyStorage = 'keychain';
    return (cachedKey = Buffer.from(fromChain, 'hex'));
  }
  const keyFile = path.join(DATA_DIR, '.master.key');
  if (fs.existsSync(keyFile)) {
    keyStorage = 'file';
    return (cachedKey = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex'));
  }
  const hex = crypto.randomBytes(32).toString('hex');
  if (tryKeychainWrite(hex)) {
    keyStorage = 'keychain';
  } else {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, hex, { mode: 0o600 });
    keyStorage = 'file';
  }
  return (cachedKey = Buffer.from(hex, 'hex'));
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

export function decryptSecret(blob: string): string {
  const [v, iv, tag, data] = blob.split(':');
  if (v !== 'v1') throw new Error('Unknown secret format');
  const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

/** Redact anything that looks like a secret before it goes into a log line. */
export function redact(text: string | null | undefined): string {
  if (!text) return '';
  return String(text)
    .replace(/sk-ant-[A-Za-z0-9_\-]+/g, 'sk-ant-***')
    .replace(/(password|passwd|pwd|secret|token|api[_-]?key)(["'\s:=]+)([^\s"',]+)/gi, '$1$2***');
}
