/**
 * Vyplo Lot 7A — Enterprise Governance Engine (Zero Dependencies)
 * - Audit Logs (immutable activity trail + safe CSV export)
 * - Editorial Edit Locks (anti-overwrite heartbeat & takeover)
 * - Editorial Review Workflow (none | in_review | approved | changes_requested)
 */

import { escapeCsvCell } from './security.js';

export const REVIEW_STATUSES = ['none', 'in_review', 'approved', 'changes_requested'];
export const EDIT_LOCK_TTL_SECONDS = 90;
const MAX_AUDIT_ROWS = 5000;
const BLOCKED_AUDIT_KEY_RE = /pass|secret|token|key|hash|cookie|auth|credential|signature|private/i;
const EMAIL_KEY_RE = /^(?:to|email|recipient|lead_email|author_email)$/i;

export function normalizeReviewStatus(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return REVIEW_STATUSES.includes(s) ? s : 'none';
}

function maskEmailAddress(raw) {
  const s = String(raw || '').trim();
  const at = s.indexOf('@');
  if (at <= 0 || at === s.length - 1 || /\s/.test(s)) return s;
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const prefix = local.length > 2 ? local[0] : '';
  return `${prefix}***@${domain}`;
}

function scrubSecretStrings(str) {
  return String(str || '')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{6,}/gi, 'Basic [REDACTED]')
    .replace(/\bvy_[0-9a-f]{12,}\b/gi, 'vy_[REDACTED]')
    .replace(/\b(?:sk|pk|rk|re|xkeysib|whsec)_[A-Za-z0-9._-]{8,}\b/g, '[REDACTED]')
    .replace(/\bAIza[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1[REDACTED]@');
}

function sanitizeDetailValue(val, { action = '', key = '', depth = 0 } = {}) {
  if (depth > 4) return '[Truncated]';
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    let cleaned = scrubSecretStrings(val);
    if (EMAIL_KEY_RE.test(key) || (action.startsWith('lead.') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned.trim()))) {
      cleaned = maskEmailAddress(cleaned);
    }
    return cleaned.slice(0, 300);
  }
  if (Array.isArray(val)) {
    return val
      .slice(0, 20)
      .map((item) => sanitizeDetailValue(item, { action, depth: depth + 1 }))
      .filter((item) => item !== undefined);
  }
  if (typeof val === 'object') {
    const nested = Object.create(null);
    let count = 0;
    for (const [k, v] of Object.entries(val)) {
      if (count >= 30) break;
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (BLOCKED_AUDIT_KEY_RE.test(k)) continue;
      const cleanVal = sanitizeDetailValue(v, { action, key: k, depth: depth + 1 });
      if (cleanVal !== undefined) {
        nested[k] = cleanVal;
        count++;
      }
    }
    return nested;
  }
  return undefined;
}

function sanitizeDetails(details, action = '') {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
  return sanitizeDetailValue(details, { action: String(action || '').toLowerCase(), depth: 0 }) || {};
}

export async function logAuditEvent(ctx, { actor = null, action = '', resourceType = '', resourceId = '', details = {}, ipHash = '' } = {}) {
  const cleanAction = String(action || '').trim().slice(0, 80);
  if (!cleanAction || !ctx?.db) return;
  const actorId = actor && Number(actor.id) > 0 ? Number(actor.id) : null;
  const actorName = String(actor?.display_name || actor?.username || actor?.email || (actorId ? `User #${actorId}` : 'System')).slice(0, 120);
  const resType = String(resourceType || '').trim().slice(0, 60);
  const resId = String(resourceId ?? '').trim().slice(0, 120);
  const detailsJson = JSON.stringify(sanitizeDetails(details, cleanAction));
  const cleanIp = String(ipHash || '').slice(0, 64);

  try {
    await ctx.db.run(
      `INSERT INTO audit_logs (actor_id, actor_name, action, resource_type, resource_id, details_json, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      [actorId, actorName, cleanAction, resType, resId, detailsJson, cleanIp]
    );
    // Keep table bounded on small Edge D1 instances
    const cnt = await ctx.db.first('SELECT COUNT(*) AS n FROM audit_logs');
    if (Number(cnt?.n || 0) > MAX_AUDIT_ROWS) {
      await ctx.db.run(
        'DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT ?)',
        [MAX_AUDIT_ROWS]
      );
    }
  } catch {
    // Non-blocking audit logging on older schemas
  }
}

export async function listAuditLogs(ctx, { action = '', search = '', limit = 50, offset = 0 } = {}) {
  const lim = Math.min(200, Math.max(1, Math.trunc(Number(limit) || 50)));
  const off = Math.min(100000, Math.max(0, Math.trunc(Number(offset) || 0)));
  const where = [];
  const params = [];
  if (action && action !== 'all') {
    where.push('action = ?');
    params.push(String(action).trim().slice(0, 80));
  }
  if (search) {
    const escaped = String(search)
      .trim()
      .slice(0, 100)
      .replace(/[\\%_]/g, '\\$&');
    if (escaped) {
      const q = `%${escaped}%`;
      where.push(
        "(actor_name LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR resource_type LIKE ? ESCAPE '\\' OR resource_id LIKE ? ESCAPE '\\' OR details_json LIKE ? ESCAPE '\\')"
      );
      params.push(q, q, q, q, q);
    }
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows, totalRow, actionRows] = await Promise.all([
    ctx.db.all(
      `SELECT id, actor_id, actor_name, action, resource_type, resource_id, details_json, created_at
       FROM audit_logs ${whereSql}
       ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, lim, off]
    ),
    ctx.db.first(`SELECT COUNT(*) AS n FROM audit_logs ${whereSql}`, params),
    ctx.db.all('SELECT DISTINCT action FROM audit_logs ORDER BY action ASC LIMIT 100'),
  ]);
  return {
    rows: rows || [],
    total: Number(totalRow?.n || 0),
    actions: (actionRows || []).map((r) => r.action).filter(Boolean),
  };
}

export function formatAuditLogsCsv(rows = []) {
  const header = ['ID', 'Timestamp (UTC)', 'Actor ID', 'Actor', 'Action', 'Resource Type', 'Resource ID', 'Details'];
  const lines = [header.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [r.id, r.created_at, r.actor_id ?? '', r.actor_name, r.action, r.resource_type, r.resource_id, r.details_json]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

export async function getActiveContentLock(ctx, contentId) {
  const cid = Number(contentId || 0);
  if (!cid) return null;
  try {
    await ctx.db.run("DELETE FROM content_locks WHERE expires_at <= datetime('now')");
    return await ctx.db.first(
      "SELECT content_id, user_id, user_name, locked_at, expires_at FROM content_locks WHERE content_id = ? AND expires_at > datetime('now')",
      [cid]
    );
  } catch {
    return null;
  }
}

export async function acquireContentLock(ctx, { contentId, user, force = false } = {}) {
  const cid = Number(contentId || 0);
  if (!cid || !user?.id) return { ok: false, error: 'Invalid lock request' };
  const uname = String(user.display_name || user.username || `User #${user.id}`).slice(0, 120);
  const existing = await getActiveContentLock(ctx, cid);
  if (existing && Number(existing.user_id) !== Number(user.id) && !force) {
    return {
      ok: true,
      lockedByOther: true,
      lock: existing,
    };
  }
  const takenOverFrom = existing && Number(existing.user_id) !== Number(user.id) ? existing.user_name : '';
  await ctx.db.run(
    `INSERT INTO content_locks (content_id, user_id, user_name, locked_at, expires_at)
     VALUES (?, ?, ?, datetime('now'), datetime('now', '+${EDIT_LOCK_TTL_SECONDS} seconds'))
     ON CONFLICT(content_id) DO UPDATE SET
       user_id = excluded.user_id,
       user_name = excluded.user_name,
       locked_at = CASE WHEN content_locks.user_id = excluded.user_id THEN content_locks.locked_at ELSE excluded.locked_at END,
       expires_at = excluded.expires_at`,
    [cid, Number(user.id), uname]
  );
  if (takenOverFrom) {
    await logAuditEvent(ctx, {
      actor: user,
      action: 'content.lock_takeover',
      resourceType: 'content',
      resourceId: String(cid),
      details: { previous_editor: takenOverFrom },
    });
  }
  const lock = await getActiveContentLock(ctx, cid);
  return { ok: true, lockedByOther: false, lock };
}

export async function releaseContentLock(ctx, { contentId, userId, force = false } = {}) {
  const cid = Number(contentId || 0);
  if (!cid) return;
  try {
    if (force) {
      await ctx.db.run('DELETE FROM content_locks WHERE content_id = ?', [cid]);
    } else {
      await ctx.db.run('DELETE FROM content_locks WHERE content_id = ? AND user_id = ?', [cid, Number(userId || 0)]);
    }
  } catch {}
}
