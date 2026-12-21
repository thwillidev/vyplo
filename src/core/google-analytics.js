/**
 * Vyplo Google Search Console & GA4 Service Account Connector.
 * Zero dependencies, portable ES Modules (Cloudflare Workers + Node.js 22.13+).
 */

import { encryptSecret, decryptSecret, toBase64Url } from './auth-security.js';
import { getSetting, setSetting } from './site-config.js';
import { isDemoMode } from './demo-mode.js';

export const GOOGLE_API_CONFIG_KEY = 'google_api_config';
export const GOOGLE_API_CACHE_KEY = 'google_api_cache';
export const GOOGLE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const GOOGLE_REFRESH_COOLDOWN_MS = 15 * 1000;

const SECRET_OPTS = Object.freeze({ purpose: 'google-sa', aad: GOOGLE_API_CONFIG_KEY });
const OAUTH_URL = 'https://oauth2.googleapis.com/token';
const GSC_SITES = 'https://searchconsole.googleapis.com/webmasters/v3/sites/';
const GSC_INSPECT = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const GA4_PROPS = 'https://analyticsdata.googleapis.com/v1beta/properties/';
const SCOPE_GSC = 'https://www.googleapis.com/auth/webmasters.readonly';
const SCOPE_GA4 = 'https://www.googleapis.com/auth/analytics.readonly';

const MAX_SA_BYTES = 16384;
const DAY_MS = 86400_000;
const DAYS_SET = new Set([7, 28, 90]);
const CTRL_RE = /[\u0000-\u001f\u007f]/;
const GSC_RE = /^(sc-domain:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+|https?:\/\/[^\s<>"']+)$/i;
const GA4_RE = /^\d{5,20}$/;
const EMAIL_RE = /^[a-z0-9._-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PEM_DASH = '-'.repeat(5);
const PEM_KEY_LABEL = 'PRIVATE KEY';
const PEM_BEGIN = `${PEM_DASH}BEGIN ${PEM_KEY_LABEL}${PEM_DASH}`;
const PEM_END = `${PEM_DASH}END ${PEM_KEY_LABEL}${PEM_DASH}`;
const PEM_REDACT_RE = new RegExp(`${PEM_DASH}BEGIN [A-Z ]*${PEM_KEY_LABEL}${PEM_DASH}[\\s\\S]*`, 'g');
const GA4_METRICS = ['sessions', 'activeUsers', 'engagedSessions', 'screenPageViews'];

const enc = new TextEncoder();
const dec = new TextDecoder();
const fail = (status, error) => ({ ok: false, status, error });
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const clampIdx = (v) => Math.min(10, Math.max(0, Number.parseInt(String(v ?? '0'), 10) || 0));
const cleanStr = (v, max = 240) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const rowsOf = (d, n) => (Array.isArray(d?.rows) ? d.rows : []).slice(0, n);
const timeoutSignal = () => (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(10000) : undefined);

function cleanErr(v, fallback = 'Google API request failed.') {
  return cleanStr(v, 400)
    .replace(PEM_REDACT_RE, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:ya29\.[A-Za-z0-9._~+/=-]+|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, '[redacted]')
    .slice(0, 240) || fallback;
}

function b64ToBytes(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\s+/g, '');
  if (!s || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  try {
    const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function isSafeHttpUrl(str, maxLen) {
  if (!str || str.length > maxLen || CTRL_RE.test(str)) return false;
  try {
    const u = new URL(str);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

async function readObj(ctx, key) {
  const v = await getSetting(ctx, key);
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

export function normalizeGscProperty(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, value: '', error: 'Search Console property is required.' };
  if (value.length > 256 || CTRL_RE.test(value) || !GSC_RE.test(value)) {
    return { ok: false, value: '', error: 'Use sc-domain:example.com or an http(s):// URL (max 256 chars).' };
  }
  if (/^sc-domain:/i.test(value)) return { ok: true, value: value.toLowerCase(), error: '' };
  if (!isSafeHttpUrl(value, 256)) return { ok: false, value: '', error: 'Invalid http(s):// property URL.' };
  return { ok: true, value, error: '' };
}

export function normalizeGa4PropertyId(raw) {
  const value = String(raw ?? '').trim().replace(/^properties\//i, '').trim();
  if (!GA4_RE.test(value)) return { ok: false, value: '', error: 'GA4 Property ID must be 5 to 20 digits.' };
  return { ok: true, value, error: '' };
}

function parseOpt(raw, fn) {
  return String(raw ?? '').trim() ? fn(raw) : { ok: true, value: '', error: '' };
}

async function importPkcs8PrivateKey(pem) {
  const s = typeof pem === 'string' ? pem.trim() : '';
  const end = s.indexOf(PEM_END);
  if (!s.startsWith(PEM_BEGIN) || end < 0) throw new Error('Invalid PEM block.');
  const der = b64ToBytes(s.slice(PEM_BEGIN.length, end));
  if (!der?.length) throw new Error('Invalid key encoding.');
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

function parseSa(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, error: 'Service account JSON is empty.' };
  if (enc.encode(raw).length > MAX_SA_BYTES) return { ok: false, error: 'Service account JSON exceeds 16384 bytes.' };
  let obj;
  try { obj = JSON.parse(raw); } catch { return { ok: false, error: 'Invalid service account JSON.' }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj.type !== 'service_account') {
    return { ok: false, error: 'JSON type must be "service_account".' };
  }
  const client_email = String(obj.client_email || '').trim();
  if (!EMAIL_RE.test(client_email)) return { ok: false, error: 'Invalid client_email.' };
  const private_key = typeof obj.private_key === 'string' ? obj.private_key.trim() : '';
  if (!private_key.startsWith(PEM_BEGIN) || !private_key.includes(PEM_END)) {
    return { ok: false, error: 'private_key must be a PKCS#8 PEM block.' };
  }
  return { ok: true, sa: { type: 'service_account', client_email, private_key, project_id: cleanStr(obj.project_id, 128) } };
}

function readEnvSa(ctx) {
  const b64 = String(ctx?.env?.GOOGLE_SA_JSON_B64 || '').trim();
  if (!b64 || b64.length > Math.ceil((MAX_SA_BYTES * 4) / 3) + 16) return null;
  const bytes = b64ToBytes(b64);
  if (!bytes || bytes.length > MAX_SA_BYTES) return null;
  const res = parseSa(dec.decode(bytes));
  return res.ok ? res.sa : null;
}

export async function createServiceAccountJwt(sa, scopes, nowSec = Math.floor(Date.now() / 1000)) {
  if (!sa || !EMAIL_RE.test(String(sa.client_email || ''))) throw new Error('Invalid service account.');
  if (!Array.isArray(scopes) || !scopes.length) throw new Error('Scopes are required.');
  const iat = Math.floor(Number(nowSec));
  if (!Number.isFinite(iat)) throw new Error('Invalid timestamp.');
  const h = toBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const p = toBase64Url(enc.encode(JSON.stringify({
    iss: sa.client_email, scope: scopes.join(' '), aud: OAUTH_URL, iat, exp: iat + 3600,
  })));
  const input = `${h}.${p}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await importPkcs8PrivateKey(sa.private_key), enc.encode(input));
  return `${input}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function getGoogleApiPublicStatus(ctx) {
  const [cfg, cache] = await Promise.all([readObj(ctx, GOOGLE_API_CONFIG_KEY), readObj(ctx, GOOGLE_API_CACHE_KEY)]);
  const hasDb = typeof cfg?.sa_json_enc === 'string' && cfg.sa_json_enc.length > 0;
  const envSa = hasDb ? null : readEnvSa(ctx);
  const source = hasDb ? 'db' : envSa ? 'env' : null;
  return {
    configured: source !== null,
    source,
    client_email: hasDb ? String(cfg.client_email || '') : envSa ? envSa.client_email : '',
    project_id: hasDb ? String(cfg.project_id || '') : envSa ? envSa.project_id : '',
    gsc_property: String(cfg?.gsc_property || ''),
    ga4_property_id: String(cfg?.ga4_property_id || ''),
    gsc_account_index: clampIdx(cfg?.gsc_account_index),
    connected_at: hasDb ? String(cfg.connected_at || '') : '',
    cached_at: String(cache?.cached_at || ''),
    demo_blocked: isDemoMode(ctx),
  };
}

export async function saveGoogleApiConfig(
  ctx,
  { saJsonRaw = '', gscProperty = '', ga4PropertyId = '', gscAccountIndex = 0, clearCredentials = false } = {}
) {
  if (isDemoMode(ctx)) return fail(403, 'Google API configuration is disabled in demo mode.');
  const gsc = parseOpt(gscProperty, normalizeGscProperty);
  if (!gsc.ok) return fail(400, gsc.error);
  const ga4 = parseOpt(ga4PropertyId, normalizeGa4PropertyId);
  if (!ga4.ok) return fail(400, ga4.error);

  const prev = (await readObj(ctx, GOOGLE_API_CONFIG_KEY)) || {};
  let sa_json_enc = '', client_email = '', project_id = '', connected_at = '', credsChanged = false;

  if (typeof saJsonRaw === 'string' && saJsonRaw.trim()) {
    const parsed = parseSa(saJsonRaw);
    if (!parsed.ok) return fail(400, parsed.error);
    try { await importPkcs8PrivateKey(parsed.sa.private_key); }
    catch { return fail(400, 'private_key is not a valid PKCS#8 RSA key.'); }
    const secret = ctx?.secrets?.sessionSecret;
    if (!secret) return fail(500, 'Session secret is not configured.');
    sa_json_enc = await encryptSecret(JSON.stringify(parsed.sa), secret, SECRET_OPTS);
    ({ client_email, project_id } = parsed.sa);
    connected_at = new Date().toISOString();
    credsChanged = true;
  } else if (clearCredentials) {
    credsChanged = Boolean(prev.sa_json_enc);
  } else if (typeof prev.sa_json_enc === 'string' && prev.sa_json_enc) {
    sa_json_enc = prev.sa_json_enc;
    client_email = String(prev.client_email || '');
    project_id = String(prev.project_id || '');
    connected_at = String(prev.connected_at || '');
  }

  await setSetting(ctx, GOOGLE_API_CONFIG_KEY, {
    sa_json_enc, client_email, project_id, connected_at,
    gsc_property: gsc.value, ga4_property_id: ga4.value, gsc_account_index: clampIdx(gscAccountIndex),
  });
  if (credsChanged || String(prev.gsc_property || '') !== gsc.value || String(prev.ga4_property_id || '') !== ga4.value) {
    await ctx.db.run('DELETE FROM settings WHERE key = ?', [GOOGLE_API_CACHE_KEY]);
  }
  return { ok: true, status: await getGoogleApiPublicStatus(ctx) };
}

export async function disconnectGoogleApi(ctx) {
  if (isDemoMode(ctx)) return fail(403, 'Disabled in demo mode.');
  await ctx.db.run('DELETE FROM settings WHERE key IN (?, ?)', [GOOGLE_API_CONFIG_KEY, GOOGLE_API_CACHE_KEY]);
  return { ok: true };
}

export async function getCachedGoogleReport(ctx) {
  return readObj(ctx, GOOGLE_API_CACHE_KEY);
}

async function fetchWithRetry(fn, { retries = 2, baseDelayMs = 250 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fn();
      if (res && (res.status === 429 || (res.status >= 500 && res.status <= 599)) && i < retries) {
        res.body?.cancel?.().catch?.(() => {});
        if (baseDelayMs > 0) await new Promise((r) => setTimeout(r, baseDelayMs * (2 ** i)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (i < retries && baseDelayMs > 0) await new Promise((r) => setTimeout(r, baseDelayMs * (2 ** i)));
    }
  }
  throw lastErr || new Error('Network request failed.');
}

async function readResError(res, fallback) {
  try {
    const txt = await res.text();
    if (!txt) return fallback;
    try {
      const j = JSON.parse(txt);
      return cleanErr(j?.error?.message || j?.error_description || (typeof j?.error === 'string' ? j.error : ''), fallback);
    } catch {
      return cleanErr(txt, fallback);
    }
  } catch {
    return fallback;
  }
}

async function postGoogle(doFetch, url, { body, headers, retryDelayMs, label }) {
  const res = await fetchWithRetry(
    () => doFetch(url, { method: 'POST', headers, body, signal: timeoutSignal() }),
    { retries: 2, baseDelayMs: retryDelayMs }
  );
  if (!res.ok) throw new Error(await readResError(res, `${label} failed (HTTP ${res.status}).`));
  return res.json();
}

async function resolveAuth(ctx, cfg, scopes, fetchImpl, retryDelayMs) {
  let sa = null;
  if (typeof cfg?.sa_json_enc === 'string' && cfg.sa_json_enc) {
    const secret = ctx?.secrets?.sessionSecret;
    if (!secret) return fail(500, 'Session secret is not configured.');
    const plain = await decryptSecret(cfg.sa_json_enc, secret, SECRET_OPTS);
    const parsed = plain ? parseSa(plain) : null;
    if (!parsed?.ok) return fail(400, 'Stored Google credentials could not be decrypted. Please reconnect.');
    sa = parsed.sa;
  } else {
    sa = readEnvSa(ctx);
  }
  if (!sa) return fail(400, 'Google service account is not configured.');
  const doFetch = fetchImpl || ctx?.fetch || globalThis.fetch;
  if (typeof doFetch !== 'function') return fail(500, 'Fetch API is unavailable.');
  try {
    const assertion = await createServiceAccountJwt(sa, scopes);
    const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString();
    const data = await postGoogle(doFetch, OAUTH_URL, {
      body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, retryDelayMs, label: 'Google OAuth',
    });
    const token = typeof data?.access_token === 'string' ? data.access_token.trim() : '';
    if (!token) return fail(502, 'Google OAuth response missing access_token.');
    const postJson = (url, payload, label) => postGoogle(doFetch, url, {
      body: JSON.stringify(payload),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      retryDelayMs,
      label,
    });
    return { ok: true, postJson };
  } catch (err) {
    return fail(502, cleanErr(err?.message, 'Google OAuth token exchange failed.'));
  }
}

const gscRow = (r = {}) => ({
  clicks: Number(r.clicks || 0),
  impressions: Number(r.impressions || 0),
  ctr: Number(r.ctr || 0),
  position: Number(r.position || 0),
});
const ga4Row = (r = {}) => {
  const v = Array.isArray(r.metricValues) ? r.metricValues : [];
  return Object.fromEntries(GA4_METRICS.map((m, i) => [m, Number(v[i]?.value || 0)]));
};

export async function fetchGoogleDashboardReport(
  ctx,
  { days = 7, forceRefresh = false, fetchImpl = null, retryDelayMs = 250 } = {}
) {
  if (isDemoMode(ctx)) return fail(403, 'Disabled in demo mode.');
  const windowDays = DAYS_SET.has(Number(days)) ? Number(days) : 7;
  const cached = await getCachedGoogleReport(ctx);
  const nowMs = Date.now();
  const cachedAt = cached?.cached_at ? Date.parse(cached.cached_at) : Number.NaN;
  const ageMs = Number.isFinite(cachedAt) ? Math.max(0, nowMs - cachedAt) : Infinity;

  if (cached && cached.days === windowDays && ageMs < GOOGLE_CACHE_TTL_MS && !forceRefresh) {
    return { ok: true, cached: true, ...cached };
  }
  if (forceRefresh && cached && ageMs < GOOGLE_REFRESH_COOLDOWN_MS && retryDelayMs !== 0) {
    return { ok: true, cached: true, cooldown: true, ...cached };
  }

  const cfg = (await readObj(ctx, GOOGLE_API_CONFIG_KEY)) || {};
  const gscProperty = parseOpt(cfg.gsc_property, normalizeGscProperty).value;
  const ga4PropertyId = parseOpt(cfg.ga4_property_id, normalizeGa4PropertyId).value;
  if (!gscProperty && !ga4PropertyId) {
    return fail(400, 'Configure a Search Console property or GA4 Property ID first.');
  }

  const auth = await resolveAuth(ctx, cfg, [SCOPE_GSC, SCOPE_GA4], fetchImpl, retryDelayMs);
  if (!auth.ok) return auth;
  const { postJson } = auth;

  let endDate = isoDay(nowMs - 3 * DAY_MS);
  const errors = {};
  let gscFailed = false;
  const gscUrl = gscProperty ? `${GSC_SITES}${encodeURIComponent(gscProperty)}/searchAnalytics/query` : '';

  if (gscProperty) {
    try {
      const probe = await postJson(gscUrl, {
        startDate: isoDay(nowMs - 14 * DAY_MS), endDate: isoDay(nowMs),
        dimensions: ['date'], type: 'web', dataState: 'final', rowLimit: 20,
      }, 'Search Console');
      const latest = rowsOf(probe, 20).map((r) => String(r?.keys?.[0] || '')).filter((d) => DATE_RE.test(d)).sort().pop();
      if (latest) endDate = latest;
    } catch (err) {
      gscFailed = true;
      errors.gsc = cleanErr(err?.message, 'Search Console fetch failed.');
    }
  }

  const startDate = isoDay(Date.parse(`${endDate}T00:00:00Z`) - (windowDays - 1) * DAY_MS);
  let gsc = null, ga4 = null;

  await Promise.all([
    (async () => {
      if (!gscProperty || gscFailed) return;
      try {
        const base = { startDate, endDate, type: 'web', dataState: 'final' };
        const [tot, q, p] = await Promise.all([
          postJson(gscUrl, base, 'Search Console'),
          postJson(gscUrl, { ...base, dimensions: ['query'], rowLimit: 15 }, 'Search Console'),
          postJson(gscUrl, { ...base, dimensions: ['page'], rowLimit: 15 }, 'Search Console'),
        ]);
        gsc = {
          property: gscProperty, startDate, endDate,
          totals: gscRow(tot?.rows?.[0]),
          topQueries: rowsOf(q, 15).map((r) => ({ query: cleanStr(r?.keys?.[0], 300), ...gscRow(r) })),
          topPages: rowsOf(p, 15).map((r) => ({ page: cleanStr(r?.keys?.[0], 500), ...gscRow(r) })),
        };
      } catch (err) {
        errors.gsc = cleanErr(err?.message, 'Search Console fetch failed.');
      }
    })(),
    (async () => {
      if (!ga4PropertyId) return;
      try {
        const ga4Url = `${GA4_PROPS}${encodeURIComponent(ga4PropertyId)}:runReport`;
        const base = { dateRanges: [{ startDate, endDate }], metrics: GA4_METRICS.map((name) => ({ name })) };
        const orderBys = [{ metric: { metricName: 'sessions' }, desc: true }];
        const [tot, p, s] = await Promise.all([
          postJson(ga4Url, base, 'GA4'),
          postJson(ga4Url, { ...base, dimensions: [{ name: 'landingPage' }], limit: 15, orderBys }, 'GA4'),
          postJson(ga4Url, { ...base, dimensions: [{ name: 'sessionSourceMedium' }], limit: 10, orderBys }, 'GA4'),
        ]);
        ga4 = {
          propertyId: ga4PropertyId, startDate, endDate,
          totals: ga4Row(tot?.rows?.[0] || tot?.totals?.[0]),
          topPages: rowsOf(p, 15).map((r) => ({ page: cleanStr(r?.dimensionValues?.[0]?.value, 500), ...ga4Row(r) })),
          topSources: rowsOf(s, 10).map((r) => ({ sourceMedium: cleanStr(r?.dimensionValues?.[0]?.value, 240), ...ga4Row(r) })),
        };
      } catch (err) {
        errors.ga4 = cleanErr(err?.message, 'GA4 fetch failed.');
      }
    })(),
  ]);

  const report = { days: windowDays, startDate, endDate, cached_at: new Date().toISOString(), gsc, ga4, errors };
  await setSetting(ctx, GOOGLE_API_CACHE_KEY, report);
  return { ok: true, cached: false, ...report };
}

export async function inspectGoogleUrl(ctx, targetUrl, { fetchImpl = null, retryDelayMs = 250 } = {}) {
  if (isDemoMode(ctx)) return fail(403, 'Disabled in demo mode.');
  const rawUrl = String(targetUrl ?? '').trim();
  if (!isSafeHttpUrl(rawUrl, 2048)) {
    return fail(400, 'Target URL must be a valid http(s):// URL (max 2048 chars).');
  }
  const cfg = (await readObj(ctx, GOOGLE_API_CONFIG_KEY)) || {};
  const gscProperty = parseOpt(cfg.gsc_property, normalizeGscProperty).value;
  if (!gscProperty) return fail(400, 'Search Console property is not configured.');

  const auth = await resolveAuth(ctx, cfg, [SCOPE_GSC], fetchImpl, retryDelayMs);
  if (!auth.ok) return auth;

  try {
    const data = await auth.postJson(GSC_INSPECT, { inspectionUrl: rawUrl, siteUrl: gscProperty }, 'URL Inspection');
    const idx = data?.inspectionResult?.indexStatusResult || {};
    return {
      ok: true,
      verdict: cleanStr(idx.verdict || 'VERDICT_UNSPECIFIED', 64),
      coverageState: cleanStr(idx.coverageState, 240),
      lastCrawlTime: cleanStr(idx.lastCrawlTime, 64),
      googleCanonical: cleanStr(idx.googleCanonical, 2048),
      userCanonical: cleanStr(idx.userCanonical, 2048),
      inspectionResultLink: cleanStr(data?.inspectionResult?.inspectionResultLink, 2048),
    };
  } catch (err) {
    return fail(502, cleanErr(err?.message, 'URL inspection failed.'));
  }
}
