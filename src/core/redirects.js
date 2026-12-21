/**
 * Vyplo Linear-Time Pattern Redirect Engine (Zero Dependencies, ReDoS-Proof)
 * Supports exact paths and EmDash/Next-style [param] & [...rest] path patterns
 * using pure O(n) segment comparison (never constructs dynamic RegExp from user input).
 */

export const VALID_REDIRECT_CODES = new Set([301, 302, 307, 308, 410, 451]);
export const TERMINAL_STATUS_CODES = new Set([410, 451]);
export const BLOCKED_SOURCE_PREFIXES = [
  '/admin',
  '/login',
  '/demo',
  '/forms',
  '/api',
  '/mcp',
  '/wp-json',
  '/preview',
  '/health',
  '/assets',
  '/media',
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
  '/llms-full.txt',
  '/embed.js',
  '/vyplo-connect.md',
];
export const BLOCKED_LANG_SUBROUTES_RE = /^\/(en|fr|ar|es|pt|zh|ja|de)\/(search|category|c|tag|tags|feed|rss)(\/|$)/i;
const PARAM_RE = /^\[([a-zA-Z][a-zA-Z0-9_]{0,31})\]$/;
const REST_RE = /^\[\.\.\.([a-zA-Z][a-zA-Z0-9_]{0,31})\]$/;
const CTRL_OR_BS_RE = /[\u0000-\u001f\u007f\\]/;

export function normalizeRedirectPath(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 260) return null;
  if (CTRL_OR_BS_RE.test(s)) return null;
  if (!s.startsWith('/') || s.startsWith('//')) return null;
  const clean = s.split('?')[0].split('#')[0];
  if (clean.length > 1 && clean.endsWith('/')) return clean.slice(0, -1);
  return clean;
}

export function validateRedirectDestination(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 500) return { ok: false, error: 'Destination path is required (max 500 chars)' };
  if (CTRL_OR_BS_RE.test(s)) return { ok: false, error: 'Destination path contains invalid control characters' };
  if (s.startsWith('/')) {
    if (s.startsWith('//') || s.startsWith('/\\')) {
      return { ok: false, error: 'Protocol-relative destination URLs are not allowed' };
    }
    return { ok: true, value: s };
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return { ok: false, error: 'Destination URL must use http:// or https://' };
      }
      if (u.username || u.password) {
        return { ok: false, error: 'Destination URL must not contain embedded credentials' };
      }
      return { ok: true, value: u.toString() };
    } catch {
      return { ok: false, error: 'Invalid destination URL' };
    }
  }
  return { ok: false, error: 'Destination must start with / or http(s)://' };
}

/**
 * Ensures outgoing HTTP Location headers contain only valid printable ASCII ByteString characters
 * (percent-encoding Arabic/CJK/accented UTF-8 characters so Fetch Response never throws ByteString TypeError).
 */
export function encodeLocationHeader(dest) {
  return String(dest || '').replace(/[^\x21-\x7e]/g, (ch) => encodeURIComponent(ch));
}

export function validateRedirectRule({ from_path, to_path, status_code = 301, group_name = '', reservedPaths = [] }) {
  const normFrom = normalizeRedirectPath(from_path);
  if (!normFrom) {
    return { ok: false, error: 'Source path must start with / (max 260 chars, no // or control characters)' };
  }
  let decodedRaw;
  try {
    decodedRaw = decodeURIComponent(normFrom);
  } catch {
    return { ok: false, error: 'Invalid percent-encoding in redirect source path.' };
  }
  const decodedNorm = normalizeRedirectPath(decodedRaw);
  if (!decodedNorm) {
    return { ok: false, error: 'Source path must start with / (max 260 chars, no // or control characters)' };
  }
  const candidatesLower = [...new Set([normFrom.toLowerCase(), decodedNorm.toLowerCase()])];
  const isBlockedSystem = (lowerPath) =>
    BLOCKED_SOURCE_PREFIXES.some((p) => lowerPath === p || lowerPath.startsWith(`${p}/`)) ||
    lowerPath.startsWith('/sitemap-') ||
    BLOCKED_LANG_SUBROUTES_RE.test(lowerPath);
  if (candidatesLower.some(isBlockedSystem)) {
    return { ok: false, error: 'Cannot create redirect shadowing reserved system or language routes' };
  }
  for (const rp of reservedPaths || []) {
    const normRp = normalizeRedirectPath(rp);
    if (!normRp) continue;
    const rpLower = normRp.toLowerCase();
    if (candidatesLower.some((c) => c === rpLower || c.startsWith(`${rpLower}/`))) {
      return { ok: false, error: 'Cannot create redirect shadowing the configured admin login path' };
    }
  }

  const code = Number(status_code || 301);
  if (!VALID_REDIRECT_CODES.has(code)) {
    return { ok: false, error: 'Status code must be 301, 302, 307, 308, 410, or 451' };
  }

  let normTo = '';
  if (!TERMINAL_STATUS_CODES.has(code)) {
    const destCheck = validateRedirectDestination(to_path);
    if (!destCheck.ok) return destCheck;
    normTo = destCheck.value;
    if (normTo === normFrom) {
      return { ok: false, error: 'Source and destination paths cannot be identical' };
    }
    // Block trailing-slash infinite self-redirect loops (e.g. /old -> /old/ when router strips trailing slashes)
    if (normTo.startsWith('/') && !normTo.includes('?') && !normTo.includes('#')) {
      const destNoTrail = normTo.length > 1 && normTo.endsWith('/') ? normTo.slice(0, -1) : normTo;
      if (destNoTrail === normFrom) {
        return { ok: false, error: 'Source and destination paths would create a trailing-slash redirect loop' };
      }
    }
  }

  const segments = normFrom.split('/').filter(Boolean);
  if (segments.length === 1 && REST_RE.test(segments[0])) {
    return { ok: false, error: 'Bare root catch-all /[...rest] redirects are not allowed; include a prefix (e.g. /blog/[...rest])' };
  }

  let hasPattern = false;
  let paramCount = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.includes('[') || seg.includes(']')) {
      hasPattern = true;
      if (PARAM_RE.test(seg)) {
        paramCount++;
      } else if (REST_RE.test(seg)) {
        if (i !== segments.length - 1) {
          return { ok: false, error: 'Catch-all [...rest] parameter must be the final path segment' };
        }
        paramCount++;
      } else {
        return { ok: false, error: `Invalid pattern segment "${seg}". Use [param] or [...rest].` };
      }
    }
  }
  if (paramCount > 8) {
    return { ok: false, error: 'Maximum 8 pattern parameters allowed per redirect' };
  }

  const group = String(group_name || '').trim().replace(/[^\w\s-]/g, '').slice(0, 60);
  return {
    ok: true,
    from_path: normFrom,
    to_path: normTo,
    status_code: code,
    group_name: group,
    match_type: hasPattern ? 'pattern' : 'exact',
  };
}

/**
 * Matches a pattern rule like /blog/[slug] or /docs/[...rest] against a request pathname
 * and safely substitutes captured params into destTemplate without allowing open redirects.
 */
export function matchRedirectPattern(patternPath, requestPath, destTemplate, statusCode = 301) {
  const normReq = requestPath.length > 1 && requestPath.endsWith('/') ? requestPath.slice(0, -1) : requestPath;
  const pSegs = String(patternPath || '').split('/').filter(Boolean);
  const rSegs = normReq.split('/').filter(Boolean);
  if (!pSegs.length) return null;

  const params = Object.create(null);
  for (let i = 0; i < pSegs.length; i++) {
    const ps = pSegs[i];
    const restMatch = ps.match(REST_RE);
    if (restMatch) {
      if (i >= rSegs.length) return null;
      const joined = rSegs.slice(i).join('/');
      if (joined.includes('..') || CTRL_OR_BS_RE.test(joined)) return null;
      params[restMatch[1]] = joined;
      return TERMINAL_STATUS_CODES.has(Number(statusCode)) ? '' : buildRedirectTarget(destTemplate, params);
    }
    if (i >= rSegs.length) return null;
    const paramMatch = ps.match(PARAM_RE);
    if (paramMatch) {
      const val = rSegs[i];
      if (!val || val === '.' || val === '..' || CTRL_OR_BS_RE.test(val)) return null;
      params[paramMatch[1]] = val;
    } else if (ps !== rSegs[i]) {
      return null;
    }
  }

  if (pSegs.length !== rSegs.length) return null;
  return TERMINAL_STATUS_CODES.has(Number(statusCode)) ? '' : buildRedirectTarget(destTemplate, params);
}

function buildRedirectTarget(destTemplate, params) {
  let out = String(destTemplate || '').trim();
  out = out.replace(/\[(?:\.\.\.)?([a-zA-Z][a-zA-Z0-9_]{0,31})\]/g, (full, key) => {
    if (!Object.hasOwn(params, key)) return full;
    return String(params[key]).replace(/^\/+/, '');
  });
  const check = validateRedirectDestination(out);
  return check.ok ? check.value : null;
}

export function shouldTrackNotFoundPath(pathname, customLoginPath = '') {
  const p = String(pathname || '').trim();
  if (!p || p === '/' || p.length > 260) return false;
  if (CTRL_OR_BS_RE.test(p)) return false;
  const lower = p.toLowerCase();
  const lowerNoTrail = lower.length > 1 ? lower.replace(/\/+$/, '') : lower;
  if (customLoginPath) {
    const cleanCustom = String(customLoginPath).trim().toLowerCase().replace(/\/+$/, '');
    if (cleanCustom && cleanCustom !== '/' && (lowerNoTrail === cleanCustom || lowerNoTrail.startsWith(`${cleanCustom}/`))) {
      return false;
    }
  }
  if (
    lower.startsWith('/admin') ||
    lower.startsWith('/api/') ||
    lower === '/api' ||
    lower.startsWith('/assets/') ||
    lower.startsWith('/_vyplo/') ||
    lower.startsWith('/media/') ||
    lower === '/mcp' ||
    lower === '/health' ||
    lower === '/favicon.ico' ||
    lower === '/robots.txt' ||
    lower === '/.env' ||
    lower.startsWith('/.git') ||
    lower.startsWith('/wp-') ||
    lower.endsWith('.php')
  ) {
    return false;
  }
  return true;
}
