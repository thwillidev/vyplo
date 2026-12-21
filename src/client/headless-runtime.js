/**
 * Vyplo Headless Runtime & Client SDK (Zero Dependencies, Pure Web Standards)
 *
 * Runs identically on Cloudflare Workers, Node.js 22+, Deno, Bun, Astro,
 * Next.js, SvelteKit, Nuxt, and browsers.
 * Zero `node:*` imports. Zero external runtime npm dependencies.
 */

const DEFAULT_ROBOTS_META = 'index, follow, max-image-preview:large, max-snippet:-1';
const DEFAULT_REFERRER_POLICY = 'strict-origin-when-cross-origin';
const DEFAULT_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()';

const VALID_MAX_IMAGE_PREVIEWS = new Set(['none', 'standard', 'large']);
const VALID_REFERRER_POLICIES = new Set([
  'no-referrer',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
]);
const VALID_REDIRECT_HTTP_CODES = new Set([301, 302, 307, 308]);
const SIMPLE_CACHE_CONTROL_TOKENS = new Set([
  'public',
  'private',
  'no-cache',
  'no-store',
  'must-revalidate',
  'proxy-revalidate',
  'immutable',
  'no-transform',
]);
const SIMPLE_X_ROBOTS_TOKENS = new Set([
  'all',
  'none',
  'index',
  'noindex',
  'follow',
  'nofollow',
  'noarchive',
  'nosnippet',
  'noimageindex',
  'notranslate',
  'indexifembedded',
]);

const CTRL_RE = /[\u0000-\u001f\u007f]/;
const CTRL_OR_BS_RE = /[\u0000-\u001f\u007f\\]/;
const TERMINAL_STATUS_CODES = new Set([410, 451]);
const PARAM_RE = /^\[([a-zA-Z][a-zA-Z0-9_]{0,31})\]$/;
const REST_RE = /^\[\.\.\.([a-zA-Z][a-zA-Z0-9_]{0,31})\]$/;

function normalizeRedirectPath(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 260) return null;
  if (CTRL_OR_BS_RE.test(s)) return null;
  if (!s.startsWith('/') || s.startsWith('//')) return null;
  const clean = s.split('?')[0].split('#')[0];
  if (clean.length > 1 && clean.endsWith('/')) return clean.slice(0, -1);
  return clean;
}

function validateRedirectDestination(raw) {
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

function encodeLocationHeader(dest) {
  return String(dest || '').replace(/[^\x21-\x7e]/g, (ch) => encodeURIComponent(ch));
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

function matchRedirectPattern(patternPath, requestPath, destTemplate, statusCode = 301) {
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

function escapeHtml(str = '') {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripControlChars(val, max = 500) {
  if (typeof val !== 'string' && typeof val !== 'number') return '';
  return String(val)
    .split(/[\r\n]/)[0]
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);
}

function parseRobotsMetaObj(raw) {
  if (!raw) return {};
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    return {};
  }
  return typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function sanitizeCacheControl(raw) {
  const clean = stripControlChars(raw, 200).toLowerCase();
  if (!clean) return '';
  const parts = clean
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const safe = [];
  for (const part of parts.slice(0, 8)) {
    if (SIMPLE_CACHE_CONTROL_TOKENS.has(part)) {
      safe.push(part);
    } else {
      const m = part.match(/^(max-age|s-maxage|stale-while-revalidate|stale-if-error)=(\d{1,9})$/);
      if (m) safe.push(`${m[1]}=${m[2]}`);
    }
  }
  return safe.length ? [...new Set(safe)].join(', ') : '';
}

function sanitizePermissionsPolicy(raw) {
  const clean = stripControlChars(raw, 300);
  if (!clean) return '';
  const directives = clean
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);
  const safe = [];
  for (const d of directives.slice(0, 12)) {
    if (/^[a-z-]{2,32}=\((?:self|\*|"https:\/\/[a-z0-9.-]+")?(?:\s+(?:self|"https:\/\/[a-z0-9.-]+"))*\)$/.test(d)) {
      safe.push(d);
    }
  }
  return safe.length ? safe.join(', ') : '';
}

function sanitizeXRobotsValue(raw) {
  const clean = stripControlChars(raw, 200).toLowerCase();
  if (!clean) return '';
  const tokens = clean
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const safe = [];
  for (const tok of tokens.slice(0, 10)) {
    if (SIMPLE_X_ROBOTS_TOKENS.has(tok)) {
      safe.push(tok);
    } else if (/^max-snippet:(-1|\d{1,4})$/.test(tok)) {
      safe.push(tok);
    } else if (/^max-video-preview:(-1|\d{1,4})$/.test(tok)) {
      safe.push(tok);
    } else if (/^max-image-preview:(none|standard|large)$/.test(tok)) {
      safe.push(tok);
    }
  }
  return safe.length ? [...new Set(safe)].join(', ') : '';
}

function sanitizeXRobotsRules(rawRules) {
  if (!Array.isArray(rawRules)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawRules.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const prefix = stripControlChars(item.prefix, 120).replace(/\s+/g, '');
    const value = sanitizeXRobotsValue(item.value);
    if (!prefix || !prefix.startsWith('/') || prefix.startsWith('//') || !value) continue;
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    out.push({ prefix, value });
  }
  return out;
}

function isTruthyFlag(val) {
  return val === true || val === 1 || val === '1' || val === 'true';
}

function hasAdminPathPrefix(rawPath) {
  const rawLower = String(rawPath || '').toLowerCase();
  if (rawLower === '/admin' || rawLower.startsWith('/admin/')) return true;
  let decodedLower = '';
  try {
    decodedLower = decodeURIComponent(rawPath).toLowerCase();
  } catch {
    return true;
  }
  return decodedLower === '/admin' || decodedLower.startsWith('/admin/');
}

function validateSafeRedirectLocation(rawDest, trimmedSourcePath) {
  const dest = String(rawDest || '').trim();
  if (!dest || dest.length > 500) return null;
  if (CTRL_OR_BS_RE.test(dest)) return null;
  if (dest.startsWith('//') || dest.startsWith('/\\')) return null;

  if (dest.startsWith('/')) {
    const destPathOnly = dest.split(/[?#]/)[0];
    if (hasAdminPathPrefix(destPathOnly)) return null;
    const destNoTrail = destPathOnly.length > 1 ? destPathOnly.replace(/\/+$/, '') || '/' : destPathOnly;
    if (dest === trimmedSourcePath) return null;
    if (!dest.includes('?') && !dest.includes('#') && destNoTrail === trimmedSourcePath) {
      return null;
    }
    return dest;
  }

  if (/^https?:\/\//i.test(dest)) {
    try {
      const parsed = new URL(dest);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      if (parsed.username || parsed.password) return null;
      if (hasAdminPathPrefix(parsed.pathname)) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Create a portable, zero-dependency Vyplo Headless CMS client.
 */
export function createVyploClient({ url, lang = 'en', fetch: fetchImpl, token = '' } = {}) {
  const baseUrl = String(url || '').trim().replace(/\/+$/, '');
  const defaultLang = String(lang || 'en').trim() || 'en';
  const defaultToken = String(token || '').trim();
  const doFetch =
    typeof fetchImpl === 'function'
      ? fetchImpl
      : typeof globalThis.fetch === 'function'
        ? globalThis.fetch.bind(globalThis)
        : null;

  function resolveBaseUrl(opts) {
    if (opts && opts.baseUrl !== undefined) {
      return String(opts.baseUrl || '').trim().replace(/\/+$/, '');
    }
    return baseUrl;
  }

  function resolveFetch(opts) {
    if (opts && typeof opts.fetch === 'function') return opts.fetch;
    return doFetch;
  }

  function buildHeaders(opts = {}, extra = {}) {
    const headers = { Accept: 'application/json', ...extra };
    if (opts && opts.headers && typeof opts.headers === 'object') {
      if (typeof Headers !== 'undefined' && opts.headers instanceof Headers) {
        opts.headers.forEach((value, key) => {
          headers[key] = value;
        });
      } else {
        Object.assign(headers, opts.headers);
      }
    }
    const rawToken = opts && opts.token !== undefined ? opts.token : defaultToken;
    const effToken = String(rawToken || '').trim();
    if (effToken) {
      headers.Authorization = `Bearer ${effToken}`;
    }
    return headers;
  }

  function buildRequestInit(opts = {}, method = 'GET', body = undefined) {
    const extra = body !== undefined ? { 'Content-Type': 'application/json' } : {};
    const headers = buildHeaders(opts, extra);
    const init = { method, headers };
    if (opts?.signal) init.signal = opts.signal;
    if (opts?.cache) init.cache = opts.cache;
    if (opts?.next) init.next = opts.next;
    if (body !== undefined) init.body = body;
    return init;
  }

  async function fetchJson(endpoint, opts = {}, { allow404 = false, defaultSilent = false } = {}) {
    const shouldThrow = defaultSilent ? opts?.throwOnError === true : opts?.throwOnError !== false;
    const fetchFn = resolveFetch(opts);
    const root = resolveBaseUrl(opts);

    if (!fetchFn || !root) {
      if (shouldThrow) {
        throw new Error('Vyplo client requires a valid url and fetch implementation');
      }
      return null;
    }

    let res;
    try {
      res = await fetchFn(`${root}${endpoint}`, buildRequestInit(opts, 'GET'));
    } catch (err) {
      if (shouldThrow) throw err;
      return null;
    }

    if (allow404 && res.status === 404) {
      return null;
    }

    if (!res.ok) {
      if (shouldThrow) {
        let msg = `Vyplo API request failed (${res.status}) for ${endpoint}`;
        try {
          const errBody = await res.json();
          if (errBody && typeof errBody.error === 'string' && errBody.error) {
            msg = `${msg}: ${errBody.error}`;
          }
        } catch {
          // Ignore non-JSON error body
        }
        const err = new Error(msg);
        err.status = res.status;
        throw err;
      }
      return null;
    }

    try {
      return await res.json();
    } catch (err) {
      if (shouldThrow) throw err;
      return null;
    }
  }

  async function getSite(opts = {}) {
    const effLang = String(opts.lang || defaultLang).trim() || defaultLang;
    const params = new URLSearchParams();
    params.set('lang', effLang);
    const json = await fetchJson(`/api/v1/site?${params.toString()}`, opts, {
      allow404: false,
      defaultSilent: true,
    });
    return json?.data || null;
  }

  async function getPosts(opts = {}) {
    const params = new URLSearchParams();
    params.set('lang', String(opts.lang || defaultLang).trim() || defaultLang);
    if (opts.limit !== undefined && opts.limit !== null && opts.limit !== '') {
      params.set('limit', String(opts.limit));
    }
    if (opts.offset !== undefined && opts.offset !== null && opts.offset !== '') {
      params.set('offset', String(opts.offset));
    }
    if (opts.category) params.set('category', String(opts.category));
    if (opts.tag) params.set('tag', String(opts.tag));
    const q = opts.q !== undefined ? opts.q : opts.search;
    if (q) params.set('q', String(q));
    if (opts.format) params.set('format', String(opts.format));

    const json = await fetchJson(`/api/v1/posts?${params.toString()}`, opts);
    return json || { ok: false, lang: params.get('lang'), total: 0, limit: 0, offset: 0, count: 0, data: [] };
  }

  async function getPost(idOrSlug, opts = {}) {
    const key = String(idOrSlug ?? '').trim();
    if (!key) return null;
    const params = new URLSearchParams();
    params.set('lang', String(opts.lang || defaultLang).trim() || defaultLang);
    if (opts.format) params.set('format', String(opts.format));
    const json = await fetchJson(
      `/api/v1/posts/${encodeURIComponent(key)}?${params.toString()}`,
      opts,
      { allow404: true }
    );
    return json?.data || null;
  }

  async function getPages(opts = {}) {
    const params = new URLSearchParams();
    params.set('lang', String(opts.lang || defaultLang).trim() || defaultLang);
    if (opts.limit !== undefined && opts.limit !== null && opts.limit !== '') {
      params.set('limit', String(opts.limit));
    }
    if (opts.offset !== undefined && opts.offset !== null && opts.offset !== '') {
      params.set('offset', String(opts.offset));
    }
    if (opts.format) params.set('format', String(opts.format));

    const json = await fetchJson(`/api/v1/pages?${params.toString()}`, opts);
    return json || { ok: false, lang: params.get('lang'), total: 0, limit: 0, offset: 0, count: 0, data: [] };
  }

  async function getPage(idOrSlug, opts = {}) {
    const key = String(idOrSlug ?? '').trim();
    if (!key) return null;
    const params = new URLSearchParams();
    params.set('lang', String(opts.lang || defaultLang).trim() || defaultLang);
    if (opts.format) params.set('format', String(opts.format));
    const json = await fetchJson(
      `/api/v1/pages/${encodeURIComponent(key)}?${params.toString()}`,
      opts,
      { allow404: true }
    );
    return json?.data || null;
  }

  async function getCategories(opts = {}) {
    const params = new URLSearchParams();
    params.set('lang', String(opts.lang || defaultLang).trim() || defaultLang);
    const json = await fetchJson(`/api/v1/categories?${params.toString()}`, opts, {
      allow404: true,
      defaultSilent: true,
    });
    return Array.isArray(json?.data) ? json.data : [];
  }

  async function getCollection(slug, opts = {}) {
    const cleanSlug = String(slug ?? '').trim();
    if (!cleanSlug) {
      return { ok: false, collection: '', total: 0, limit: 0, offset: 0, count: 0, data: [] };
    }
    const params = new URLSearchParams();
    params.set('lang', String(opts.lang || defaultLang).trim() || defaultLang);
    if (opts.limit !== undefined && opts.limit !== null && opts.limit !== '') {
      params.set('limit', String(opts.limit));
    }
    if (opts.offset !== undefined && opts.offset !== null && opts.offset !== '') {
      params.set('offset', String(opts.offset));
    }
    if (isTruthyFlag(opts.expand)) {
      params.set('expand', '1');
    }

    const json = await fetchJson(
      `/api/v1/collections/${encodeURIComponent(cleanSlug)}?${params.toString()}`,
      opts
    );
    return json || { ok: false, collection: cleanSlug, total: 0, limit: 0, offset: 0, count: 0, data: [] };
  }

  async function getCollectionItem(slug, idOrSlug, opts = {}) {
    const cleanSlug = String(slug ?? '').trim();
    const key = String(idOrSlug ?? '').trim();
    if (!cleanSlug || !key) return null;
    const params = new URLSearchParams();
    params.set('lang', String(opts.lang || defaultLang).trim() || defaultLang);
    if (isTruthyFlag(opts.expand)) {
      params.set('expand', '1');
    }
    const json = await fetchJson(
      `/api/v1/collections/${encodeURIComponent(cleanSlug)}/${encodeURIComponent(key)}?${params.toString()}`,
      opts,
      { allow404: true }
    );
    return json?.data || null;
  }

  async function getForm(slug, opts = {}) {
    const cleanSlug = String(slug ?? '').trim();
    if (!cleanSlug) return null;
    const json = await fetchJson(
      `/api/v1/forms/${encodeURIComponent(cleanSlug)}`,
      opts,
      { allow404: true }
    );
    return json?.form ?? json?.data ?? null;
  }

  async function submitForm(slug, payload = {}, opts = {}) {
    const cleanSlug = String(slug ?? '').trim();
    if (!cleanSlug) {
      return {
        ok: false,
        status: 400,
        id: null,
        confirmation_type: null,
        confirmation_message: '',
        confirmation_redirect: '',
        error: 'Form slug is required',
        errors: null,
      };
    }

    const fetchFn = resolveFetch(opts);
    const root = resolveBaseUrl(opts);
    if (!fetchFn || !root) {
      return {
        ok: false,
        status: 0,
        id: null,
        confirmation_type: null,
        confirmation_message: '',
        confirmation_redirect: '',
        error: 'Vyplo client requires a valid url and fetch implementation',
        errors: null,
      };
    }

    let res;
    try {
      res = await fetchFn(
        `${root}/api/v1/forms/${encodeURIComponent(cleanSlug)}/submit`,
        buildRequestInit(
          opts,
          'POST',
          JSON.stringify(payload && typeof payload === 'object' ? payload : {})
        )
      );
    } catch (err) {
      if (opts?.throwOnError === true) throw err;
      return {
        ok: false,
        status: 0,
        id: null,
        confirmation_type: null,
        confirmation_message: '',
        confirmation_redirect: '',
        error: String(err?.message || 'Network error'),
        errors: null,
      };
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    const ok = Boolean(res.ok && body?.ok !== false);
    return {
      ok,
      status: res.status,
      id: body?.id ?? null,
      confirmation_type: typeof body?.confirmation_type === 'string' ? body.confirmation_type : null,
      confirmation_message: typeof body?.confirmation_message === 'string' ? body.confirmation_message : '',
      confirmation_redirect: typeof body?.confirmation_redirect === 'string' ? body.confirmation_redirect : '',
      error: ok
        ? ''
        : typeof body?.error === 'string' && body.error
          ? body.error
          : `Request failed (${res.status})`,
      errors: body?.errors && typeof body.errors === 'object' ? body.errors : null,
    };
  }

  async function getRedirects(opts = {}) {
    const json = await fetchJson('/api/v1/redirects', opts, {
      allow404: true,
      defaultSilent: true,
    });
    return Array.isArray(json?.data) ? json.data : [];
  }

  async function getComments(idOrSlug, opts = {}) {
    const rawKey = String(idOrSlug ?? '').trim();
    if (!rawKey) return [];

    const isNumericId =
      (typeof idOrSlug === 'number' && Number.isInteger(idOrSlug) && idOrSlug > 0) ||
      (/^\d+$/.test(rawKey) && Number(rawKey) > 0);

    let endpoint;
    if (isNumericId) {
      endpoint = `/api/comments?content_id=${encodeURIComponent(rawKey)}`;
    } else {
      const effLang = String(opts.lang || defaultLang).trim() || defaultLang;
      endpoint = `/api/comments?slug=${encodeURIComponent(rawKey)}&lang=${encodeURIComponent(effLang)}`;
    }

    const json = await fetchJson(endpoint, opts, {
      allow404: true,
      defaultSilent: true,
    });
    return Array.isArray(json?.items) ? json.items : [];
  }

  async function submitComment(payload = {}, opts = {}) {
    const fetchFn = resolveFetch(opts);
    const root = resolveBaseUrl(opts);
    if (!fetchFn || !root) {
      return {
        ok: false,
        status: 0,
        id: null,
        error: 'Vyplo client requires a valid url and fetch implementation',
      };
    }

    const basePayload = payload && typeof payload === 'object' ? payload : {};
    const wirePayload =
      basePayload.slug && !basePayload.lang
        ? { lang: String(opts.lang || defaultLang).trim() || defaultLang, ...basePayload }
        : basePayload;

    let res;
    try {
      res = await fetchFn(
        `${root}/api/comments`,
        buildRequestInit(opts, 'POST', JSON.stringify(wirePayload))
      );
    } catch (err) {
      if (opts?.throwOnError === true) throw err;
      return {
        ok: false,
        status: 0,
        id: null,
        error: String(err?.message || 'Network error'),
      };
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    const ok = Boolean(res.ok && body?.ok !== false);
    return {
      ok,
      status: res.status,
      id: body?.id ?? null,
      error: ok
        ? ''
        : typeof body?.error === 'string' && body.error
          ? body.error
          : `Request failed (${res.status})`,
    };
  }

  async function trackPageView({ path = '/', lang: l, referrer = '' } = {}, opts = {}) {
    const fetchFn = resolveFetch(opts);
    const root = resolveBaseUrl(opts);
    if (!fetchFn || !root) return false;
    try {
      const payload = {
        path: String(path || '/'),
        lang: String(l || opts.lang || defaultLang).trim() || defaultLang,
        referrer: String(referrer || ''),
      };
      const res = await fetchFn(
        `${root}/api/v1/events/pageview`,
        buildRequestInit(opts, 'POST', JSON.stringify(payload))
      );
      return Boolean(res && res.ok);
    } catch {
      return false;
    }
  }

  async function reportNotFound({ path = '/', referrer = '' } = {}, opts = {}) {
    const fetchFn = resolveFetch(opts);
    const root = resolveBaseUrl(opts);
    if (!fetchFn || !root) return false;
    try {
      const payload = {
        path: String(path || '/'),
        referrer: String(referrer || ''),
      };
      const res = await fetchFn(
        `${root}/api/v1/events/not-found`,
        buildRequestInit(opts, 'POST', JSON.stringify(payload))
      );
      return Boolean(res && res.ok);
    } catch {
      return false;
    }
  }

  function getMediaUrl(rawPath) {
    if (!rawPath) return '';
    const raw = String(rawPath).trim();
    if (!raw || CTRL_RE.test(raw)) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('//') || raw.startsWith('/\\')) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return '';
    if (raw.startsWith('/')) {
      return baseUrl ? `${baseUrl}${raw}` : raw;
    }
    const encoded = raw
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/');
    if (!encoded) return '';
    return baseUrl ? `${baseUrl}/media/${encoded}` : `/media/${encoded}`;
  }

  return {
    url: baseUrl,
    lang: defaultLang,
    getSite,
    getPosts,
    getPost,
    getPages,
    getPage,
    getCategories,
    getCollection,
    getCollectionItem,
    getForm,
    submitForm,
    getRedirects,
    getComments,
    submitComment,
    trackPageView,
    reportNotFound,
    getMediaUrl,
  };
}

/**
 * Match a request pathname against Vyplo redirect rules (exact first, then linear-time pattern).
 */
export function matchVyploRedirect(pathname, rules = []) {
  if (!Array.isArray(rules) || rules.length === 0) return null;
  const raw = String(pathname || '');
  if (!raw || !raw.startsWith('/')) return null;
  const cleanPath = raw.split('?')[0].split('#')[0];
  const trimmedPath = cleanPath.length > 1 ? cleanPath.replace(/\/+$/, '') || '/' : cleanPath;

  for (const r of rules) {
    if (!r || typeof r !== 'object' || r.enabled === 0 || r.enabled === false) continue;
    const isExact =
      r.match_type === 'exact' || (!r.match_type && !String(r.from_path || '').includes('['));
    if (!isExact) continue;
    const ruleFrom = String(r.from_path || '');
    const normRuleFrom = ruleFrom.length > 1 ? ruleFrom.replace(/\/+$/, '') || '/' : ruleFrom;
    if (normRuleFrom !== trimmedPath) continue;

    const rawCode = Number(r.status_code || 301);
    if (TERMINAL_STATUS_CODES.has(rawCode)) {
      return { status: rawCode, location: '', terminal: true };
    }
    const code = VALID_REDIRECT_HTTP_CODES.has(rawCode) ? rawCode : 301;
    const dest = validateSafeRedirectLocation(r.to_path, trimmedPath);
    if (dest) {
      return {
        status: code,
        location: encodeLocationHeader(dest),
        terminal: false,
      };
    }
  }

  for (const r of rules) {
    if (!r || typeof r !== 'object' || r.enabled === 0 || r.enabled === false) continue;
    const isPattern =
      r.match_type === 'pattern' || (!r.match_type && String(r.from_path || '').includes('['));
    if (!isPattern) continue;

    const rawCode = Number(r.status_code || 301);
    const target = matchRedirectPattern(r.from_path, trimmedPath, r.to_path, rawCode);
    if (target === null) continue;

    if (TERMINAL_STATUS_CODES.has(rawCode)) {
      return { status: rawCode, location: '', terminal: true };
    }
    const code = VALID_REDIRECT_HTTP_CODES.has(rawCode) ? rawCode : 301;
    const dest = validateSafeRedirectLocation(target, trimmedPath);
    if (dest) {
      return {
        status: code,
        location: encodeLocationHeader(dest),
        terminal: false,
      };
    }
  }

  return null;
}

/**
 * Resolve the effective `<meta name="robots" content="...">` string matching Vyplo Core.
 */
export function resolveVyploRobotsMeta(siteSeo = null, entryRobotsMeta = null) {
  const entry = parseRobotsMetaObj(entryRobotsMeta);
  const entryForbidsIndex =
    entry.noindex === true ||
    entry.index === false ||
    entry.robots_index === 0 ||
    entry.robots_index === false;

  if (!siteSeo || typeof siteSeo !== 'object') {
    const hasCustomEntryDirectives =
      entryForbidsIndex ||
      entry.nofollow === true ||
      entry.follow === false ||
      entry.robots_follow === 0 ||
      entry.robots_follow === false ||
      entry.noarchive === true ||
      entry.noimageindex === true ||
      entry.robots_noimageindex === 1 ||
      entry.robots_noimageindex === true ||
      entry.nosnippet === true ||
      (entry.max_snippet !== undefined && entry.max_snippet !== null && entry.max_snippet !== '') ||
      (entry.max_video_preview !== undefined &&
        entry.max_video_preview !== null &&
        entry.max_video_preview !== '') ||
      Boolean(entry.max_image_preview);

    if (!hasCustomEntryDirectives) {
      return DEFAULT_ROBOTS_META;
    }
  }

  if (siteSeo && siteSeo.allow_indexing === false) {
    const customNoindex = typeof siteSeo.robots_meta === 'string' ? siteSeo.robots_meta.trim() : '';
    return customNoindex || 'noindex, nofollow, noimageindex';
  }

  const globalRobots =
    siteSeo && typeof siteSeo.global_robots === 'object' && siteSeo.global_robots
      ? siteSeo.global_robots
      : !siteSeo
        ? { index: true, max_image_preview: 'large', max_snippet: -1 }
        : {};

  const shouldIndex = entryForbidsIndex
    ? false
    : globalRobots.index !== false &&
      globalRobots.robots_index !== 0 &&
      globalRobots.robots_index !== false;

  const entryForbidsFollow =
    entry.nofollow === true ||
    entry.follow === false ||
    entry.robots_follow === 0 ||
    entry.robots_follow === false;
  const entryForcesFollow = entry.nofollow === false || entry.follow === true;
  const globalForbidsFollow =
    globalRobots.nofollow === true ||
    globalRobots.follow === false ||
    globalRobots.robots_follow === 0 ||
    globalRobots.robots_follow === false;
  const shouldFollow = entryForbidsFollow ? false : entryForcesFollow ? true : !globalForbidsFollow;

  const parts = [shouldIndex ? 'index' : 'noindex', shouldFollow ? 'follow' : 'nofollow'];

  const noarchive =
    entry.noarchive === true || (entry.noarchive !== false && globalRobots.noarchive === true);
  const noimageindex =
    entry.noimageindex === true ||
    entry.robots_noimageindex === 1 ||
    entry.robots_noimageindex === true ||
    (entry.noimageindex !== false &&
      (globalRobots.noimageindex === true ||
        globalRobots.robots_noimageindex === 1 ||
        globalRobots.robots_noimageindex === true));
  const nosnippet =
    entry.nosnippet === true || (entry.nosnippet !== false && globalRobots.nosnippet === true);

  if (noarchive) parts.push('noarchive');
  if (noimageindex) parts.push('noimageindex');
  if (nosnippet) parts.push('nosnippet');

  if (shouldIndex && !nosnippet) {
    const rawMaxSnippet =
      entry.max_snippet !== undefined && entry.max_snippet !== null && entry.max_snippet !== ''
        ? entry.max_snippet
        : globalRobots.max_snippet;
    if (rawMaxSnippet !== undefined && rawMaxSnippet !== null && rawMaxSnippet !== '') {
      const ms = Number(rawMaxSnippet);
      if (Number.isFinite(ms)) {
        parts.push(`max-snippet:${Math.max(-1, Math.min(500, Math.trunc(ms)))}`);
      }
    }

    const rawMaxVideo =
      entry.max_video_preview !== undefined &&
      entry.max_video_preview !== null &&
      entry.max_video_preview !== ''
        ? entry.max_video_preview
        : globalRobots.max_video_preview;
    if (rawMaxVideo !== undefined && rawMaxVideo !== null && rawMaxVideo !== '') {
      const mv = Number(rawMaxVideo);
      if (Number.isFinite(mv)) {
        parts.push(`max-video-preview:${Math.max(-1, Math.min(600, Math.trunc(mv)))}`);
      }
    }

    const rawMaxImg = String(entry.max_image_preview || globalRobots.max_image_preview || '').trim();
    if (VALID_MAX_IMAGE_PREVIEWS.has(rawMaxImg)) {
      parts.push(`max-image-preview:${rawMaxImg}`);
    }
  }

  return parts.join(', ');
}

/**
 * Determine whether a content entry should be included in search indexes, sitemaps, and feeds.
 */
export function isVyploEntryIndexed(siteSeo = null, entry = null) {
  if (siteSeo && typeof siteSeo === 'object') {
    if (siteSeo.allow_indexing === false) return false;
    if (siteSeo.global_robots && siteSeo.global_robots.index === false) return false;
  }
  if (!entry || typeof entry !== 'object') return true;
  if (entry.robotsIndex === false || entry.robots_index === false || entry.robots_index === 0) {
    return false;
  }
  const sources = [entry.robotsMeta, entry.robots_meta, entry.robots_meta_json];
  for (const src of sources) {
    if (!src) continue;
    const rm = parseRobotsMetaObj(src);
    if (
      rm.noindex === true ||
      rm.index === false ||
      rm.robots_index === false ||
      rm.robots_index === 0
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Match a request pathname against an enabled IndexNow verification key file (`/<key>.txt`).
 */
export function matchVyploIndexNowKey(pathname, siteSeo = null) {
  if (!siteSeo || typeof siteSeo !== 'object' || siteSeo.indexnow_enabled !== true) {
    return '';
  }
  const key = String(siteSeo.indexnow_key || '').trim();
  if (!/^[a-f0-9]{16,128}$/i.test(key)) {
    return '';
  }
  return String(pathname || '') === `/${key}.txt` ? key : '';
}

/**
 * Safely apply baseline security headers, Edge Headers config, X-Robots-Tag rules,
 * and no-store/noindex enforcement on headless responses.
 */
export function applyVyploEdgeHeaders(
  headers,
  pathname = '/',
  siteSeo = null,
  { robotsMeta = '', isHttps = true, liveCms = false } = {}
) {
  if (!headers || typeof headers.set !== 'function') {
    return headers;
  }

  const path = String(pathname || '/');
  const hasSeo = Boolean(siteSeo && typeof siteSeo === 'object');
  const edgeEnabled = !hasSeo || !siteSeo.modules || siteSeo.modules.edge_headers !== false;
  const eh =
    hasSeo && siteSeo.edge_headers && typeof siteSeo.edge_headers === 'object'
      ? siteSeo.edge_headers
      : {};

  // Baseline security headers
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }

  const refPol = edgeEnabled ? stripControlChars(eh.referrer_policy || '', 60) : '';
  if (refPol && VALID_REFERRER_POLICIES.has(refPol)) {
    headers.set('Referrer-Policy', refPol);
  } else if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', DEFAULT_REFERRER_POLICY);
  }

  const permPol = edgeEnabled ? sanitizePermissionsPolicy(eh.permissions_policy || '') : '';
  if (permPol) {
    headers.set('Permissions-Policy', permPol);
  } else if (!headers.has('Permissions-Policy')) {
    headers.set('Permissions-Policy', DEFAULT_PERMISSIONS_POLICY);
  }

  if (isHttps && eh.hsts_enabled !== false) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Longest-prefix X-Robots-Tag rule match
  if (edgeEnabled && Array.isArray(eh.x_robots_rules) && eh.x_robots_rules.length) {
    const safeRules = sanitizeXRobotsRules(eh.x_robots_rules);
    let matched = null;
    for (const rule of safeRules) {
      const matches =
        rule.prefix === '/'
          ? true
          : path === rule.prefix ||
            path.startsWith(rule.prefix.endsWith('/') ? rule.prefix : `${rule.prefix}/`);
      if (matches && (!matched || rule.prefix.length > matched.prefix.length)) {
        matched = rule;
      }
    }
    const curRobots = String(headers.get('X-Robots-Tag') || '').toLowerCase();
    if (matched && matched.value && !curRobots.includes('noindex')) {
      headers.set('X-Robots-Tag', matched.value);
    }
  }

  const noIndexDisabled = hasSeo && siteSeo.allow_indexing === false;
  const safeRobotsMeta = sanitizeXRobotsValue(robotsMeta);
  const safeSiteRobots = hasSeo ? sanitizeXRobotsValue(siteSeo.robots_meta || '') : '';

  const ct = String(headers.get('Content-Type') || '').toLowerCase();
  const lowerPath = path.toLowerCase();
  const isLlmsPath = lowerPath === '/llms.txt' || lowerPath === '/llms-full.txt';
  const isXmlOrRssPath =
    lowerPath === '/sitemap.xml' ||
    lowerPath === '/rss.xml' ||
    lowerPath.endsWith('.xml') ||
    lowerPath.endsWith('.rss');
  const isStaticNonDocAsset =
    lowerPath === '/robots.txt' ||
    lowerPath.startsWith('/assets/') ||
    lowerPath.startsWith('/media/') ||
    lowerPath.startsWith('/cms-media/') ||
    /\.(?:css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav)$/i.test(
      lowerPath
    );
  const isDocResponse =
    lowerPath !== '/robots.txt' &&
    (ct.includes('text/html') ||
      ct.includes('xml') ||
      isLlmsPath ||
      isXmlOrRssPath ||
      (!ct && !isStaticNonDocAsset));

  if (noIndexDisabled) {
    headers.set('Cache-Control', 'no-store, must-revalidate');
    if (isDocResponse) {
      const effectiveNoindex =
        safeRobotsMeta && /\bnoindex\b/i.test(safeRobotsMeta)
          ? safeRobotsMeta
          : safeSiteRobots && /\bnoindex\b/i.test(safeSiteRobots)
            ? safeSiteRobots
            : 'noindex, nofollow';
      headers.set('X-Robots-Tag', effectiveNoindex);
    }
  } else {
    const existingCc = String(headers.get('Cache-Control') || '').toLowerCase();
    const isNoStoreOrPrivate = existingCc.includes('no-store') || existingCc.includes('private');
    if (liveCms && !isNoStoreOrPrivate) {
      headers.set('Cache-Control', 'no-store, must-revalidate');
    } else if (!existingCc && !isNoStoreOrPrivate && edgeEnabled) {
      if (
        lowerPath.startsWith('/media/') ||
        lowerPath.startsWith('/cms-media/') ||
        lowerPath.startsWith('/assets/') ||
        lowerPath.startsWith('/_vyplo/assets/')
      ) {
        const mediaCc = sanitizeCacheControl(eh.media_cache_control);
        if (mediaCc) headers.set('Cache-Control', mediaCc);
      } else {
        const htmlCc = sanitizeCacheControl(eh.html_cache_control);
        if (htmlCc) headers.set('Cache-Control', htmlCc);
      }
    }

    if (safeRobotsMeta && /\b(?:noindex|nofollow)\b/i.test(safeRobotsMeta)) {
      headers.set('X-Robots-Tag', safeRobotsMeta);
    }
  }

  return headers;
}

/**
 * Render a validated Google Search Console verification `<meta>` tag or empty string.
 */
export function renderVyploGscMetaTag(site = null) {
  const code = String(site?.analytics?.gsc_verification || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(code)) return '';
  return `  <meta name="google-site-verification" content="${code}">\n`;
}

function filterVyploAnalyticsForHtmlLower(analytics, htmlLower) {
  if (!analytics || typeof analytics !== 'object') return null;
  const filtered = {};
  if (
    analytics.consent_mode_v2 === true &&
    !htmlLower.includes('data-vyplo-analytics="consent-v2"') &&
    !htmlLower.includes('vyplo-consent')
  ) {
    filtered.consent_mode_v2 = true;
  }
  if (
    analytics.gtm_id &&
    !htmlLower.includes('data-vyplo-analytics="gtm"') &&
    !htmlLower.includes('googletagmanager.com/gtm.js') &&
    !htmlLower.includes('gtm.js?id=')
  ) {
    filtered.gtm_id = analytics.gtm_id;
  }
  if (
    analytics.ga4_id &&
    !htmlLower.includes('data-vyplo-analytics="ga4"') &&
    !htmlLower.includes('gtag/js?id=g-')
  ) {
    filtered.ga4_id = analytics.ga4_id;
  }
  if (
    analytics.plausible_domain &&
    !htmlLower.includes('data-vyplo-analytics="plausible"') &&
    !htmlLower.includes('plausible.io/js/')
  ) {
    filtered.plausible_domain = analytics.plausible_domain;
  }
  if (
    analytics.gsc_verification &&
    !htmlLower.includes('data-vyplo-analytics="gsc"') &&
    !htmlLower.includes('google-site-verification')
  ) {
    filtered.gsc_verification = analytics.gsc_verification;
  }
  if (
    analytics.meta_pixel_id &&
    !htmlLower.includes('data-vyplo-analytics="meta-pixel"') &&
    !htmlLower.includes('fbevents.js')
  ) {
    filtered.meta_pixel_id = analytics.meta_pixel_id;
  }
  if (
    analytics.tiktok_pixel_id &&
    !htmlLower.includes('data-vyplo-analytics="tiktok-pixel"') &&
    !htmlLower.includes('analytics.tiktok.com/i18n/pixel')
  ) {
    filtered.tiktok_pixel_id = analytics.tiktok_pixel_id;
  }
  if (
    analytics.snapchat_pixel_id &&
    !htmlLower.includes('data-vyplo-analytics="snapchat-pixel"') &&
    !htmlLower.includes('sc-static.net/scevent.min.js')
  ) {
    filtered.snapchat_pixel_id = analytics.snapchat_pixel_id;
  }
  return filtered;
}

/**
 * Render validated analytics, GTM, Consent Mode v2, GSC, and pixel `<head>` tags or empty string.
 */
export function renderVyploAnalyticsHeadTags(site = null) {
  const analytics = site?.analytics;
  if (!analytics || typeof analytics !== 'object') return '';
  const tags = [];
  const ga4 = String(analytics.ga4_id || '').trim();
  const hasGa4 = /^G-[A-Z0-9]{6,20}$/.test(ga4);
  const gtm = String(analytics.gtm_id || '').trim();
  const hasGtm = /^GTM-[A-Z0-9]{4,16}$/.test(gtm);
  if (analytics.consent_mode_v2 === true && (hasGa4 || hasGtm)) {
    tags.push(
      `<script data-vyplo-analytics="consent-v2">window.dataLayer=window.dataLayer||[];if(typeof window.gtag!=='function'){function gtag(){dataLayer.push(arguments);}window.gtag=gtag;}window.gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',functionality_storage:'granted',security_storage:'granted',wait_for_update:500});</script>`
    );
  }
  if (hasGtm) {
    tags.push(
      `<script data-vyplo-analytics="gtm">(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${gtm}');</script>`
    );
  }
  if (hasGa4) {
    tags.push(
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}" data-vyplo-analytics="ga4"></script>` +
      `<script data-vyplo-analytics="ga4-config">window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${ga4}');</script>`
    );
  }
  const plausible = String(analytics.plausible_domain || '').trim();
  if (/^(?!.*\.\.)[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(plausible)) {
    tags.push(
      `<script defer data-domain="${escapeHtml(plausible)}" src="https://plausible.io/js/script.js" data-vyplo-analytics="plausible"></script>`
    );
  }
  const gsc = String(analytics.gsc_verification || '').trim();
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(gsc)) {
    tags.push(`<meta name="google-site-verification" content="${escapeHtml(gsc)}" data-vyplo-analytics="gsc">`);
  }
  const metaPx = String(analytics.meta_pixel_id || '').trim();
  if (/^\d{8,24}$/.test(metaPx)) {
    tags.push(
      `<script data-vyplo-analytics="meta-pixel">!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${metaPx}');fbq('track','PageView');</script>`
    );
  }
  const tiktokPx = String(analytics.tiktok_pixel_id || '').trim();
  if (/^[A-Z0-9]{8,30}$/.test(tiktokPx)) {
    tags.push(
      `<script data-vyplo-analytics="tiktok-pixel">!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{};ttq._i[e]=[];ttq._i[e]._u=i;ttq._t=ttq._t||{};ttq._t[e]=+new Date;ttq._o=ttq._o||{};ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript";o.async=!0;o.src=i+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};ttq.load('${tiktokPx}');ttq.page();}(window,document,'ttq');</script>`
    );
  }
  const snapPx = String(analytics.snapchat_pixel_id || '').trim();
  if (/^[a-fA-F0-9-]{16,40}$/.test(snapPx)) {
    tags.push(
      `<script data-vyplo-analytics="snapchat-pixel">(function(e,t,n){if(e.snaptr)return;var a=e.snaptr=function(){a.handleRequest?a.handleRequest.apply(a,arguments):a.queue.push(arguments)};a.queue=[];var s='script';var r=t.createElement(s);r.async=!0;r.src=n;var u=t.getElementsByTagName(s)[0];u.parentNode.insertBefore(r,u);})(window,document,'https://sc-static.net/scevent.min.js');snaptr('init','${snapPx}');snaptr('track','PAGE_VIEW');</script>`
    );
  }
  return tags.length ? `${tags.map((t) => `  ${t}`).join('\n')}\n` : '';
}

/**
 * Apply live Vyplo robots meta, analytics/GSC head tags, and optional embed.js script tag to HTML.
 */
export function applyVyploHtmlRuntime(
  html,
  site = null,
  { embedScriptTag = '', entryRobotsMeta = null } = {}
) {
  let out = String(html ?? '');
  if (!out) return out;

  if (site?.seo && typeof site.seo === 'object') {
    const robots = resolveVyploRobotsMeta(site.seo, entryRobotsMeta);
    const robotsTag = `<meta name="robots" content="${escapeHtml(robots)}">`;
    if (/<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*>/i.test(out)) {
      out = out.replace(/<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*>/gi, () => robotsTag);
    } else if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, (m) => `  ${robotsTag}\n${m}`);
    }
  }

  if (site?.analytics && typeof site.analytics === 'object') {
    const lower = out.toLowerCase();
    const headCloseIdx = lower.indexOf('</head>');
    if (headCloseIdx !== -1) {
      const filteredAnalytics = filterVyploAnalyticsForHtmlLower(site.analytics, lower);
      const analyticsTags = renderVyploAnalyticsHeadTags({ analytics: filteredAnalytics });
      if (analyticsTags) {
        out = `${out.slice(0, headCloseIdx)}${analyticsTags}${out.slice(headCloseIdx)}`;
      }
    }
  }

  const cleanEmbed = String(embedScriptTag || '').trim();
  const hasEmbedScript = /<script\b[^>]*\bsrc\s*=\s*["'][^"']*embed\.js/i.test(out);
  if (cleanEmbed && !hasEmbedScript && /<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, (m) => `  ${cleanEmbed}\n${m}`);
  }

  return out;
}
