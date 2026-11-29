// Single-user password login for the hosted (internet-facing) portal.
//
// Enabled whenever APP_PASSWORD is set, and always required on Vercel (fails closed if not configured).
// The session is a signed, HttpOnly, SameSite=Strict cookie (HMAC-SHA256 with SESSION_SECRET).
// Local use (./start.sh) needs no login unless you set APP_PASSWORD yourself.
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isHosted } from '../db/index.js';

const COOKIE = 'portal_session';
const MAX_AGE_DAYS = 30;

export function authRequired() {
  return isHosted() || !!process.env.APP_PASSWORD;
}

function configError(): string | null {
  if (!authRequired()) return null;
  if (!process.env.APP_PASSWORD) return 'APP_PASSWORD is not configured on the server.';
  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) return 'SESSION_SECRET is not configured (needs 32+ characters).';
  return null;
}

function sign(payload: string) {
  return crypto.createHmac('sha256', process.env.SESSION_SECRET!).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function makeSessionToken(now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ v: 1, exp: now + MAX_AGE_DAYS * 86400_000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined, now = Date.now()): boolean {
  if (!token || !process.env.SESSION_SECRET) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return typeof exp === 'number' && exp > now;
  } catch {
    return false;
  }
}

function readCookie(req: Request, name: string) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

function isHttps(req: Request) {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}

function setCookie(res: Response, req: Request, value: string, maxAgeSec: number) {
  const parts = [`${COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

// Simple brute-force protection: per-IP failure counter with lockout (per server instance).
const failures = new Map<string, { count: number; until: number }>();
function clientIp(req: Request) {
  return String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
}

export async function loginHandler(req: Request, res: Response) {
  const err = configError();
  if (err) return res.status(503).json({ error: `Login is not set up: ${err}` });
  const ip = clientIp(req);
  const f = failures.get(ip);
  if (f && f.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const password = String(req.body?.password ?? '');
  if (!password || !safeEqual(password, process.env.APP_PASSWORD!)) {
    const count = (f?.count ?? 0) + 1;
    failures.set(ip, { count, until: count >= 5 ? Date.now() + 5 * 60_000 : 0 });
    await new Promise((r) => setTimeout(r, 500)); // slow down guessing
    return res.status(401).json({ error: 'Incorrect password' });
  }
  failures.delete(ip);
  setCookie(res, req, makeSessionToken(), MAX_AGE_DAYS * 86400);
  res.json({ authenticated: true });
}

export function logoutHandler(req: Request, res: Response) {
  setCookie(res, req, '', 0);
  res.json({ authenticated: false });
}

export function isAuthenticated(req: Request) {
  if (!authRequired()) return true;
  return verifySessionToken(readCookie(req, COOKIE));
}

export function meHandler(req: Request, res: Response) {
  res.json({ authRequired: authRequired(), authenticated: isAuthenticated(req), configError: configError() });
}

/** Protects every /api route except auth endpoints, health check and the cron endpoint (which has its own secret). */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!authRequired()) return next();
  const p = req.path;
  if (p === '/api/health' || p.startsWith('/api/auth/') || p === '/api/cron/tick' || p === '/api/research/worker') return next();
  if (!p.startsWith('/api/')) return next(); // static UI assets; the UI shows the login screen
  const err = configError();
  if (err) return res.status(503).json({ error: `Login is not set up: ${err}`, code: 'AUTH_NOT_CONFIGURED' });
  if (!isAuthenticated(req)) return res.status(401).json({ error: 'Please sign in', code: 'UNAUTHENTICATED' });
  next();
}

/** Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". */
export function isCronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return !isHosted(); // locally allowed without a secret; on Vercel always required
  return safeEqual(String(req.headers.authorization ?? ''), `Bearer ${secret}`);
}
