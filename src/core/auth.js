/**
 * Authentication & Session Management
 * Uses Web Crypto API (PBKDF2 + SHA-256) and HttpOnly cookies.
 */

import { hashClientIp, sha256Hex, timingSafeEqualStr } from './security.js';

const SESSION_COOKIE = 'vy_session';
const PENDING_2FA_COOKIE = 'vy_2fa_pending';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function toHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex) {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function formatCookieFlags(name, value, { maxAge, isHttps = true } = {}) {
  const flags = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) flags.push('Secure');
  return flags.join('; ');
}

function requireSessionSecret(ctx) {
  const secret = typeof ctx?.secrets?.sessionSecret === 'string' ? ctx.secrets.sessionSecret.trim() : '';
  if (secret.length < 16) {
    throw new Error('Invalid or missing SESSION_SECRET');
  }
  return secret;
}

export const PASSWORD_POLICY_MSG =
  'Password must be 8–128 characters and include at least one uppercase letter, one lowercase letter, one number, and one symbol (e.g. . @ ! #).';

// Valid-format PBKDF2 dummy hash for constant-time login mitigation against user enumeration
export const DUMMY_PBKDF2_HASH =
  'pbkdf2:000102030405060708090a0b0c0d0e0f:0000000000000000000000000000000000000000000000000000000000000000';

export function validatePasswordStrength(password) {
  const pw = typeof password === 'string' ? password : '';
  if (pw.length < 8 || pw.length > 128) return { ok: false, error: PASSWORD_POLICY_MSG };
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw) || !/[^A-Za-z0-9\s]/.test(pw)) {
    return { ok: false, error: PASSWORD_POLICY_MSG };
  }
  return { ok: true };
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2:${toHex(salt)}:${toHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || password.length === 0 || password.length > 512) return false;
  if (typeof storedHash !== 'string' || !storedHash.startsWith('pbkdf2:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex || !/^[0-9a-f]{64}$/i.test(hashHex)) return false;
  const salt = fromHex(saltHex);
  if (!salt || salt.length < 8) return false;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const candidateHex = toHex(new Uint8Array(derived));
  return timingSafeEqualStr(candidateHex, hashHex);
}

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const cookies = Object.create(null);
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

export async function createSession(ctx, userId, isHttps = true, meta = {}) {
  const secret = requireSessionSecret(ctx);
  const rawToken = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(`${secret}:${rawToken}`);
  const sessionId = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  const userAgent = String(meta.userAgent || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 160);
  const ipHash = meta.ip ? (await hashClientIp(ctx, meta.ip)).slice(0, 16) : '';

  await ctx.db.run(
    "INSERT INTO sessions (id, user_id, token_hash, expires_at, user_agent, ip_hash, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))",
    [sessionId, userId, tokenHash, expiresAt, userAgent, ipHash]
  );

  return formatCookieFlags(SESSION_COOKIE, encodeURIComponent(rawToken), {
    maxAge: SESSION_TTL_SECONDS,
    isHttps: Boolean(isHttps),
  });
}

export function buildPending2FaCookie(rawToken, isHttps = true) {
  return formatCookieFlags(PENDING_2FA_COOKIE, encodeURIComponent(rawToken), {
    maxAge: 300,
    isHttps: Boolean(isHttps),
  });
}

export function clearPending2FaCookie(isHttps = true) {
  return formatCookieFlags(PENDING_2FA_COOKIE, '', {
    maxAge: 0,
    isHttps: Boolean(isHttps),
  });
}

export function getPending2FaToken(request) {
  const cookies = parseCookies(request);
  return cookies[PENDING_2FA_COOKIE] || '';
}

export async function getAuthenticatedUser(request, ctx) {
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken) return null;
  const secret = typeof ctx?.secrets?.sessionSecret === 'string' ? ctx.secrets.sessionSecret.trim() : '';
  if (secret.length < 16) return null;

  const tokenHash = await sha256Hex(`${secret}:${rawToken}`);
  const row = await ctx.db.first(
    `SELECT u.id, u.username, u.email, u.role, u.display_name, u.color_scheme, u.last_login, u.is_active,
            u.bio, u.website, u.location,
            s.id AS session_id, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    [tokenHash]
  );

  if (!row) return null;
  const expMs = Date.parse(row.expires_at);
  if (row.is_active === 0 || !Number.isFinite(expMs) || expMs <= Date.now()) {
    await ctx.db.run('DELETE FROM sessions WHERE id = ?', [row.session_id]);
    return null;
  }
  return row;
}

export async function destroySession(request, ctx, isHttps = true) {
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE];
  const secret = typeof ctx?.secrets?.sessionSecret === 'string' ? ctx.secrets.sessionSecret.trim() : '';
  if (rawToken && secret.length >= 16) {
    const tokenHash = await sha256Hex(`${secret}:${rawToken}`);
    await ctx.db.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
  }
  return formatCookieFlags(SESSION_COOKIE, '', {
    maxAge: 0,
    isHttps: Boolean(isHttps),
  });
}

export async function hasAnyUsers(ctx) {
  const row = await ctx.db.first('SELECT id FROM users LIMIT 1');
  return Boolean(row);
}

export async function generateApiToken(ctx, userId, name) {
  const secret = requireSessionSecret(ctx);
  const raw = 'vy_' + toHex(crypto.getRandomValues(new Uint8Array(24)));
  const tokenHash = await sha256Hex(`${secret}:${raw}`);
  const prefix = raw.slice(0, 10) + '...';
  await ctx.db.run(
    'INSERT INTO api_tokens (user_id, name, token_prefix, token_hash) VALUES (?, ?, ?, ?)',
    [userId, name, prefix, tokenHash]
  );
  return raw;
}

export async function verifyRawApiToken(rawToken, ctx, { expectedUsername = null } = {}) {
  const raw = String(rawToken || '').trim();
  if (!/^vy_[0-9a-f]{48}$/.test(raw)) return null;
  const secret = typeof ctx?.secrets?.sessionSecret === 'string' ? ctx.secrets.sessionSecret.trim() : '';
  if (secret.length < 16) return null;
  const tokenHash = await sha256Hex(`${secret}:${raw}`);
  const row = await ctx.db.first(
    `SELECT t.id AS token_id, u.id, u.username, u.email, u.role, u.display_name, u.is_active
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ?`,
    [tokenHash]
  );
  if (!row || row.is_active === 0) return null;
  if (expectedUsername !== null) {
    const exp = String(expectedUsername || '').trim().toLowerCase();
    if (!exp || (String(row.username || '').toLowerCase() !== exp && String(row.email || '').toLowerCase() !== exp)) {
      return null;
    }
  }
  await ctx.db.run("UPDATE api_tokens SET last_used_at = datetime('now') WHERE id = ?", [row.token_id]);
  return row;
}

export async function authenticateApiToken(request, ctx) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer vy_')) return null;
  return await verifyRawApiToken(auth.slice(7).trim(), ctx);
}
