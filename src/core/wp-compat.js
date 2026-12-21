/**
 * Vyplo Universal WordPress-Compatible REST Bridge (/wp-json/wp/v2/*)
 * Enables WordPress-native automation tools, Make/Zapier/n8n, AI content generators,
 * and WP REST clients to publish directly to Vyplo using Application Passwords
 * (Basic auth with username + vy_... token) or Bearer vy_... tokens.
 */

import { verifyRawApiToken } from './auth.js';
import { isDemoMode } from './demo-mode.js';
import { optimizeImageWithPlugoSpeed } from './plugo-speed.js';
import { buildEntryJsonLd, normalizeSchemaPayload } from './schema.js';
import {
  applySecurityHeaders,
  checkRateLimit,
  encodeMediaUrlPath,
  escapeHtml,
  getClientIp,
  readBoundedBytes,
  readBoundedJson,
  safeFormData,
  sanitizeHtml,
  sniffSafeMedia,
  stripHtmlToText,
} from './security.js';
import { getSetting, resolveEntryPublicUrl } from './site-config.js';
import { slugify } from './translator.js';
import { dispatchWebhooks } from './webhooks.js';

const LANGS = ['en', 'ar', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];

const WP_CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Content-Disposition',
  'Access-Control-Expose-Headers': 'X-WP-Total, X-WP-TotalPages',
  'X-Content-Type-Options': 'nosniff',
};

const WP_PUBLIC_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=60, s-maxage=300',
  Vary: 'Authorization',
};

const WP_PRIVATE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Vary: 'Authorization',
};

const WP_AUTH_MAX_FAILS = 30;
const WP_AUTH_WINDOW_MS = 5 * 60 * 1000;
const BLOCKED_WP_AUTH_IPS = new Map();
const WP_AUTH_FAIL_WINDOWS = new Map();

function rememberAuthBucket(map, key, val) {
  if (map.size >= 4096 && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, val);
}

function recordWpAuthFailure(rlKey) {
  const now = Date.now();
  const rl = checkRateLimit(rlKey, { maxRequests: WP_AUTH_MAX_FAILS, windowMs: WP_AUTH_WINDOW_MS });
  let win = WP_AUTH_FAIL_WINDOWS.get(rlKey);
  if (!win || win.resetAt <= now) {
    win = { resetAt: now + WP_AUTH_WINDOW_MS };
    rememberAuthBucket(WP_AUTH_FAIL_WINDOWS, rlKey, win);
  }
  if (!rl.allowed) {
    const retryAfterSec = Math.max(1, rl.retryAfterSec || 60);
    rememberAuthBucket(BLOCKED_WP_AUTH_IPS, rlKey, now + retryAfterSec * 1000);
    return { rateLimited: true, retryAfterSec };
  }
  if (rl.remaining <= 0) {
    rememberAuthBucket(BLOCKED_WP_AUTH_IPS, rlKey, win.resetAt);
  }
  return { rateLimited: false, retryAfterSec: 0 };
}

function buildWpJson(data, status = 200, extraHeaders = {}, isHttps = false) {
  const headers = new Headers({ ...WP_CORS_HEADERS, ...extraHeaders });
  applySecurityHeaders(headers, { isApi: true, isHttps: Boolean(isHttps) });
  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

function buildWpError(code, message, status = 400, extraHeaders = {}, isHttps = false) {
  const secHeaders =
    status === 401 || status === 403 || status === 429
      ? WP_PRIVATE_HEADERS
      : {};
  return buildWpJson({ code, message, data: { status } }, status, { ...secHeaders, ...extraHeaders }, isHttps);
}

function coerceStr(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

function toWpStatus(vyploStatus) {
  if (vyploStatus === 'published') return 'publish';
  if (vyploStatus === 'scheduled') return 'future';
  return vyploStatus || 'draft';
}

function fromWpStatus(wpStatus) {
  const s = coerceStr(wpStatus).trim().toLowerCase();
  if (s === 'publish' || s === 'published') return 'published';
  if (s === 'future' || s === 'scheduled') return 'scheduled';
  if (s === 'trash') return 'trash';
  if (s === 'any') return 'any';
  return 'draft';
}

function toIsoDate(sqlDate) {
  if (!sqlDate) return new Date().toISOString().slice(0, 19);
  return String(sqlDate).replace(' ', 'T').slice(0, 19);
}

function coerceWpText(val) {
  if (typeof val === 'string' || typeof val === 'number') return String(val);
  if (val && typeof val === 'object') {
    if ('raw' in val && (typeof val.raw === 'string' || typeof val.raw === 'number')) return String(val.raw);
    if ('rendered' in val && (typeof val.rendered === 'string' || typeof val.rendered === 'number')) return String(val.rendered);
  }
  return '';
}

function parseWpPagination(url, defaultPer = 20) {
  const rawPerParam = url.searchParams.get('per_page');
  const rawPer = rawPerParam !== null && rawPerParam.trim() !== '' ? Number(rawPerParam) : NaN;
  const perPage = Number.isFinite(rawPer) ? Math.min(100, Math.max(1, Math.trunc(rawPer))) : defaultPer;

  const rawPageParam = url.searchParams.get('page');
  const rawPage = rawPageParam !== null && rawPageParam.trim() !== '' ? Number(rawPageParam) : NaN;
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(5000, Math.trunc(rawPage)) : 1;
  const offset = Math.min(100000, (page - 1) * perPage);
  return { perPage, page, offset };
}

function parseIntIdList(rawVal, maxItems = 20) {
  const str = coerceStr(rawVal).trim();
  if (!str) return [];
  const out = [];
  for (const part of str.split(',').slice(0, maxItems)) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n > 0) out.push(n);
  }
  return [...new Set(out)];
}

async function resolveAuthorizedWpFeaturedMedia(ctx, user, rawVal, isHttps = false) {
  if (rawVal === undefined || rawVal === null || rawVal === '' || rawVal === 0 || rawVal === '0') {
    return { ok: true, id: null };
  }
  if (typeof rawVal === 'boolean') {
    return { ok: false, response: buildWpError('rest_invalid_param', 'Invalid featured_media ID.', 400, WP_PRIVATE_HEADERS, isHttps) };
  }
  const validType =
    (typeof rawVal === 'number' && Number.isInteger(rawVal) && rawVal > 0) ||
    (typeof rawVal === 'string' && /^\d+$/.test(rawVal.trim()));
  const fmId = validType ? Number(rawVal) : NaN;
  if (!Number.isInteger(fmId) || fmId <= 0) {
    return { ok: false, response: buildWpError('rest_invalid_param', 'Invalid featured_media ID.', 400, WP_PRIVATE_HEADERS, isHttps) };
  }
  const m = await ctx.db.first('SELECT id, uploaded_by FROM media WHERE id = ?', [fmId]);
  if (user.role === 'author') {
    if (!m || m.uploaded_by !== user.id) {
      return { ok: false, response: buildWpError('rest_forbidden', 'Sorry, you are not allowed to attach this media.', 403, WP_PRIVATE_HEADERS, isHttps) };
    }
    return { ok: true, id: m.id };
  }
  if (!m) {
    return { ok: false, response: buildWpError('rest_invalid_param', 'featured_media not available.', 400, WP_PRIVATE_HEADERS, isHttps) };
  }
  return { ok: true, id: m.id };
}

async function resolveWpAuth(request, ctx) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth) return { user: null, rateLimited: false, retryAfterSec: 0 };
  const ip = getClientIp(request, ctx);
  const rlKey = `wp-auth:${ip}`;
  const now = Date.now();
  const blockedUntil = BLOCKED_WP_AUTH_IPS.get(rlKey);
  if (blockedUntil && blockedUntil > now) {
    return {
      user: null,
      rateLimited: true,
      retryAfterSec: Math.max(1, Math.ceil((blockedUntil - now) / 1000)),
    };
  }
  if (blockedUntil) BLOCKED_WP_AUTH_IPS.delete(rlKey);

  const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) {
    const token = bearerMatch[1].trim();
    if (!/^vy_[0-9a-f]{48}$/.test(token)) {
      const rl = recordWpAuthFailure(rlKey);
      return { user: null, ...rl };
    }
    const user = await verifyRawApiToken(token, ctx);
    if (!user) {
      const rl = recordWpAuthFailure(rlKey);
      return { user: null, ...rl };
    }
    return { user, rateLimited: false, retryAfterSec: 0 };
  }

  const basicMatch = auth.match(/^Basic\s+(.+)$/i);
  if (basicMatch) {
    const b64 = basicMatch[1].trim();
    if (!b64 || b64.length > 1024) {
      const rl = recordWpAuthFailure(rlKey);
      return { user: null, ...rl };
    }
    let decoded = '';
    try {
      decoded = atob(b64);
    } catch {
      const rl = recordWpAuthFailure(rlKey);
      return { user: null, ...rl };
    }
    const colon = decoded.indexOf(':');
    if (colon === -1) {
      const rl = recordWpAuthFailure(rlKey);
      return { user: null, ...rl };
    }
    const usernamePart = decoded.slice(0, colon).trim();
    const passPart = decoded.slice(colon + 1).trim();
    if (!usernamePart || !/^vy_[0-9a-f]{48}$/.test(passPart)) {
      const rl = recordWpAuthFailure(rlKey);
      return { user: null, ...rl };
    }
    const user = await verifyRawApiToken(passPart, ctx, { expectedUsername: usernamePart });
    if (!user) {
      const rl = recordWpAuthFailure(rlKey);
      return { user: null, ...rl };
    }
    return { user, rateLimited: false, retryAfterSec: 0 };
  }

  const rl = recordWpAuthFailure(rlKey);
  return { user: null, ...rl };
}

export async function authenticateWpRequest(request, ctx) {
  const res = await resolveWpAuth(request, ctx);
  return res.rateLimited ? null : res.user;
}

async function resolveUniqueWpSlug(ctx, lang, desiredSlug, excludeContentId = null) {
  const base = slugify(coerceStr(desiredSlug || 'post'), lang).slice(0, 120) || `post-${Date.now()}`;
  let candidate = base;
  for (let i = 1; i <= 50; i++) {
    const row = excludeContentId
      ? await ctx.db.first('SELECT content_id FROM content_translations WHERE lang = ? AND slug = ? AND content_id != ?', [lang, candidate, excludeContentId])
      : await ctx.db.first('SELECT content_id FROM content_translations WHERE lang = ? AND slug = ?', [lang, candidate]);
    if (!row) return candidate;
    candidate = `${base}-${i + 1}`;
  }
  return `${base}-${Date.now()}`;
}

async function loadWpTermsBatch(ctx, contentIds, lang) {
  const map = new Map();
  const cleanIds = [...new Set((contentIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!cleanIds.length) return map;
  for (let i = 0; i < cleanIds.length; i += 70) {
    const chunk = cleanIds.slice(i, i + 70);
    const ph = chunk.map(() => '?').join(',');
    const rows = await ctx.db.all(
      `SELECT ct.content_id, t.id, t.taxonomy, tt.slug
       FROM content_terms ct
       JOIN terms t ON t.id = ct.term_id
       LEFT JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
       WHERE ct.content_id IN (${ph})
       ORDER BY t.id ASC`,
      [lang, ...chunk]
    );
    for (const r of rows || []) {
      if (!map.has(r.content_id)) map.set(r.content_id, { categories: [], tags: [], primaryCategorySlug: '' });
      const b = map.get(r.content_id);
      if (r.taxonomy === 'tag') {
        b.tags.push(r.id);
      } else {
        b.categories.push(r.id);
        if (!b.primaryCategorySlug && r.slug) b.primaryCategorySlug = r.slug;
      }
    }
  }
  return map;
}

function buildWpFormattedEntry(ctx, row, siteConfig, termBucket) {
  const categories = termBucket?.categories || [];
  const tags = termBucket?.tags || [];
  const categorySlug = termBucket?.primaryCategorySlug || '';
  const urlInfo = resolveEntryPublicUrl(siteConfig, {
    postType: row.post_type === 'page' ? 'page' : 'post',
    lang: row.lang,
    slug: row.slug,
    categorySlug,
  });
  const absoluteUrl =
    (urlInfo.href && /^https?:\/\//i.test(urlInfo.href) ? urlInfo.href : '') ||
    `${ctx.siteUrl}${urlInfo.displayPath || `/${row.lang}/${encodeURIComponent(row.slug)}`}`;
  const canonicalForLd =
    (row.canonical_url && /^https?:\/\//i.test(row.canonical_url) ? row.canonical_url : '') || absoluteUrl;
  const featuredUrl = row.featured_key ? `${ctx.siteUrl}/media/${encodeMediaUrlPath(row.featured_key)}` : null;
  const siteName = siteConfig?.site_name || 'Vyplo';
  const modifiedIso = toIsoDate(row.updated_at || row.published_at || row.created_at);

  return {
    id: row.id,
    date: toIsoDate(row.published_at || row.created_at),
    date_gmt: toIsoDate(row.published_at || row.created_at),
    modified: modifiedIso,
    modified_gmt: modifiedIso,
    slug: row.slug,
    status: toWpStatus(row.status),
    type: row.post_type === 'page' ? 'page' : 'post',
    link: absoluteUrl,
    title: { rendered: escapeHtml(row.title || '') },
    content: { rendered: sanitizeHtml(row.body_html || ''), protected: false },
    excerpt: { rendered: escapeHtml(row.summary || ''), protected: false },
    author: row.author_id || 1,
    featured_media: row.featured_media_id || 0,
    featured_media_url: featuredUrl,
    categories,
    tags,
    lang: row.lang,
    schema_type: row.schema_type || 'Article',
    json_ld: buildEntryJsonLd(row, {
      siteUrl: ctx.siteUrl,
      siteName,
      lang: row.lang,
      canonicalUrl: canonicalForLd,
    }),
  };
}

async function formatWpEntry(ctx, row, siteConfig) {
  const termsMap = await loadWpTermsBatch(ctx, [row.id], row.lang);
  return buildWpFormattedEntry(ctx, row, siteConfig, termsMap.get(row.id));
}

async function refreshTermCounts(ctx, termIds) {
  const cleanIds = [...new Set((termIds || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  for (const tid of cleanIds) {
    const cntRow = await ctx.db.first(
      `SELECT COUNT(DISTINCT c.id) AS n
       FROM content_terms ctr
       JOIN content c ON c.id = ctr.content_id
       WHERE ctr.term_id = ? AND c.status = 'published' AND c.post_type = 'post'`,
      [tid]
    );
    await ctx.db.run('UPDATE terms SET post_count = ? WHERE id = ?', [Number(cntRow?.n || 0), tid]);
  }
}

async function syncPostTerms(ctx, contentId, { categories, tags, replaceExisting = false }) {
  const changedTermIds = [];
  if (replaceExisting) {
    const existingRows = await ctx.db.all('SELECT term_id FROM content_terms WHERE content_id = ?', [contentId]);
    for (const r of existingRows || []) changedTermIds.push(r.term_id);

    if (categories !== undefined) {
      await ctx.db.run(
        "DELETE FROM content_terms WHERE content_id = ? AND term_id IN (SELECT id FROM terms WHERE taxonomy = 'category')",
        [contentId]
      );
    }
    if (tags !== undefined) {
      await ctx.db.run(
        "DELETE FROM content_terms WHERE content_id = ? AND term_id IN (SELECT id FROM terms WHERE taxonomy = 'tag')",
        [contentId]
      );
    }
  }

  const attachForTax = async (ids, tax) => {
    if (!Array.isArray(ids)) return;
    const clean = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 60);
    if (!clean.length) return;
    const ph = clean.map(() => '?').join(',');
    const valid = await ctx.db.all(`SELECT id FROM terms WHERE taxonomy = ? AND id IN (${ph})`, [tax, ...clean]);
    for (const vt of valid || []) {
      await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [contentId, vt.id]);
      changedTermIds.push(vt.id);
    }
  };

  await attachForTax(categories, 'category');
  await attachForTax(tags, 'tag');
  await refreshTermCounts(ctx, changedTermIds);
}

const PUBLIC_WP_MEDIA_FILTER = `m.robots_noimageindex = 0
  AND (
    EXISTS (SELECT 1 FROM content cp WHERE cp.status = 'published' AND (cp.featured_media_id = m.id OR cp.id = m.uploaded_to_id))
    OR EXISTS (
      SELECT 1 FROM content_translations ct
      JOIN content c2 ON c2.id = ct.content_id
      WHERE c2.status = 'published'
        AND instr(ct.body_html, '/media/' || m.storage_key) > 0
    )
  )
  AND NOT EXISTS (
    SELECT 1 FROM content cf
    WHERE (cf.featured_media_id = m.id OR cf.id = m.uploaded_to_id) AND cf.status != 'published'
  )`;

export async function handleWpCompatApi(request, ctx) {
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';
  const hasAuthHeader = Boolean(request.headers.get('Authorization'));
  const wpJson = (data, status = 200, extraHeaders = {}) =>
    buildWpJson(
      data,
      status,
      hasAuthHeader ? { ...extraHeaders, ...WP_PRIVATE_HEADERS } : extraHeaders,
      isHttps
    );
  const wpError = (code, message, status = 400, extraHeaders = {}) =>
    buildWpError(
      code,
      message,
      status,
      hasAuthHeader ? { ...extraHeaders, ...WP_PRIVATE_HEADERS } : extraHeaders,
      isHttps
    );

  if (request.method === 'OPTIONS') {
    const headers = new Headers(WP_CORS_HEADERS);
    applySecurityHeaders(headers, { isApi: true, isHttps });
    return new Response(null, { status: 204, headers });
  }

  const authRes = await resolveWpAuth(request, ctx);
  if (authRes.rateLimited) {
    return wpError('rest_too_many_requests', 'Too many authentication failures.', 429, {
      'Retry-After': String(authRes.retryAfterSec),
    });
  }
  const user = authRes.user;
  const isAuthScoped = Boolean(user || hasAuthHeader);
  const publicReadHeaders = isAuthScoped ? WP_PRIVATE_HEADERS : WP_PUBLIC_CACHE_HEADERS;
  const authHeaders = isAuthScoped ? WP_PRIVATE_HEADERS : { Vary: 'Authorization' };
  const writeHeaders = WP_PRIVATE_HEADERS;

  const path = url.pathname;
  const siteConfig = await getSetting(ctx, 'site_config');
  const defaultLang = LANGS.includes(siteConfig.default_lang)
    ? siteConfig.default_lang
    : LANGS.includes(siteConfig.primary_author_lang)
    ? siteConfig.primary_author_lang
    : 'en';
  const reqLang = url.searchParams.get('lang');
  const lang = LANGS.includes(reqLang) ? reqLang : defaultLang;
  const siteName = siteConfig.site_name || 'Vyplo';

  // Discovery root: GET /wp-json or /wp-json/
  if ((path === '/wp-json' || path === '/wp-json/') && request.method === 'GET') {
    return wpJson({
      name: siteName,
      description: siteConfig.tagline || '',
      url: ctx.siteUrl,
      home: ctx.siteUrl,
      gmt_offset: '0',
      timezone_string: siteConfig.timezone || 'UTC',
      namespaces: ['wp/v2'],
      authentication: {
        'application-passwords': {
          endpoints: {
            authorization: `${ctx.siteUrl}/admin/profile`,
          },
        },
      },
      routes: {
        '/wp/v2/posts': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/pages': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/categories': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/tags': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/media': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/users/me': { namespace: 'wp/v2', methods: ['GET'] },
      },
    }, 200, publicReadHeaders);
  }

  // Namespace index: GET /wp-json/wp/v2
  if ((path === '/wp-json/wp/v2' || path === '/wp-json/wp/v2/') && request.method === 'GET') {
    return wpJson({
      namespace: 'wp/v2',
      routes: {
        '/wp/v2/posts': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/posts/(?P<id>[\\d]+)': { namespace: 'wp/v2', methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        '/wp/v2/pages': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/pages/(?P<id>[\\d]+)': { namespace: 'wp/v2', methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        '/wp/v2/categories': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/categories/(?P<id>[\\d]+)': { namespace: 'wp/v2', methods: ['GET'] },
        '/wp/v2/tags': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/tags/(?P<id>[\\d]+)': { namespace: 'wp/v2', methods: ['GET'] },
        '/wp/v2/media': { namespace: 'wp/v2', methods: ['GET', 'POST'] },
        '/wp/v2/media/(?P<id>[\\d]+)': { namespace: 'wp/v2', methods: ['GET', 'DELETE'] },
        '/wp/v2/users/me': { namespace: 'wp/v2', methods: ['GET'] },
      },
    }, 200, publicReadHeaders);
  }

  // GET /wp-json/wp/v2/users/me
  if (path === '/wp-json/wp/v2/users/me' && request.method === 'GET') {
    if (!user) return wpError('rest_not_logged_in', 'You are not currently logged in.', 401);
    return wpJson(
      {
        id: user.id,
        name: user.display_name || user.username,
        slug: user.username,
        email: user.email,
        roles: [user.role === 'admin' ? 'administrator' : user.role],
      },
      200,
      writeHeaders
    );
  }

  // Posts & Pages collection: /wp-json/wp/v2/posts | /wp-json/wp/v2/pages
  const collectionMatch = path.match(/^\/wp-json\/wp\/v2\/(posts|pages)$/);
  if (collectionMatch) {
    const postType = collectionMatch[1] === 'pages' ? 'page' : 'post';

    if (request.method === 'GET') {
      const { perPage, offset } = parseWpPagination(url, 20);
      const statusParam = url.searchParams.get('status');
      const reqStatus = fromWpStatus(statusParam || 'publish');
      const canReadPrivate = Boolean(user && ['admin', 'editor', 'author'].includes(user.role));
      const effectiveStatus = canReadPrivate && statusParam ? reqStatus : 'published';

      const slugFilter = String(url.searchParams.get('slug') || '').trim().slice(0, 120);
      const searchFilter = String(url.searchParams.get('search') || '').trim().slice(0, 120);
      if (searchFilter && searchFilter.length < 2) {
        return wpJson([], 200, { ...publicReadHeaders, 'X-WP-Total': '0', 'X-WP-TotalPages': '1' });
      }

      const whereParts = ['c.post_type = ?'];
      const params = [postType];
      if (effectiveStatus === 'any') {
        whereParts.push("c.status IN ('published', 'draft', 'scheduled')");
        if (user?.role === 'author') {
          whereParts.push("(c.status = 'published' OR c.author_id = ?)");
          params.push(user.id);
        }
      } else {
        whereParts.push('c.status = ?');
        params.push(effectiveStatus);
        if (effectiveStatus !== 'published' && user?.role === 'author') {
          whereParts.push('c.author_id = ?');
          params.push(user.id);
        }
      }

      if (slugFilter) {
        whereParts.push('ct.slug = ?');
        params.push(slugFilter);
      }
      if (searchFilter) {
        const esc = searchFilter.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
        const pat = `%${esc}%`;
        whereParts.push("(ct.title LIKE ? ESCAPE '\\' OR ct.summary LIKE ? ESCAPE '\\' OR ct.body_text LIKE ? ESCAPE '\\')");
        params.push(pat, pat, pat);
      }
      if (postType === 'post') {
        const catIds = parseIntIdList(url.searchParams.get('categories'));
        if (catIds.length) {
          const ph = catIds.map(() => '?').join(',');
          whereParts.push(
            `EXISTS (SELECT 1 FROM content_terms ctr_c JOIN terms t_c ON t_c.id = ctr_c.term_id WHERE ctr_c.content_id = c.id AND t_c.taxonomy = 'category' AND t_c.id IN (${ph}))`
          );
          params.push(...catIds);
        }
        const tagIds = parseIntIdList(url.searchParams.get('tags'));
        if (tagIds.length) {
          const ph = tagIds.map(() => '?').join(',');
          whereParts.push(
            `EXISTS (SELECT 1 FROM content_terms ctr_t JOIN terms t_t ON t_t.id = ctr_t.term_id WHERE ctr_t.content_id = c.id AND t_t.taxonomy = 'tag' AND t_t.id IN (${ph}))`
          );
          params.push(...tagIds);
        }
      }

      const where = whereParts.join(' AND ');
      const [countRow, rows] = await Promise.all([
        ctx.db.first(
          `SELECT COUNT(*) AS n FROM content c JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ? WHERE ${where}`,
          [lang, ...params]
        ),
        ctx.db.all(
          `SELECT c.id, c.post_type, c.status, c.author_id, c.featured_media_id, c.published_at, c.created_at, c.updated_at,
                  ct.lang, ct.slug, ct.title, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.canonical_url,
                  ct.schema_type, ct.schema_data_json, m.storage_key AS featured_key
           FROM content c
           JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
           LEFT JOIN media m ON m.id = c.featured_media_id
           WHERE ${where}
           ORDER BY c.id DESC LIMIT ? OFFSET ?`,
          [lang, ...params, perPage, offset]
        ),
      ]);
      const total = Number(countRow?.n || 0);
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      const termsMap = await loadWpTermsBatch(ctx, (rows || []).map((r) => r.id), lang);
      const formatted = (rows || []).map((r) => buildWpFormattedEntry(ctx, r, siteConfig, termsMap.get(r.id)));
      return wpJson(formatted, 200, {
        ...publicReadHeaders,
        'X-WP-Total': String(total),
        'X-WP-TotalPages': String(totalPages),
      });
    }

    if (request.method === 'POST') {
      if (!user) return wpError('rest_not_logged_in', 'Authentication required.', 401);
      if (!['admin', 'editor', 'author'].includes(user.role)) {
        return wpError('rest_cannot_create', 'Sorry, you are not allowed to create posts as this user.', 403);
      }
      const writeRl = checkRateLimit(`wp-write:${user.id}`, { maxRequests: 120, windowMs: 5 * 60 * 1000 });
      if (!writeRl.allowed) {
        return wpError('rest_too_many_requests', 'Write rate limit exceeded.', 429, { 'Retry-After': String(writeRl.retryAfterSec) });
      }
      const parsed = await readBoundedJson(request, 2 * 1024 * 1024);
      if (!parsed.ok) return wpError('rest_invalid_json', parsed.error, parsed.status, writeHeaders);
      const body = parsed.data;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return wpError('rest_invalid_json', 'JSON object body required.', 400, writeHeaders);
      }
      const targetLang = LANGS.includes(body.lang) ? body.lang : lang;
      const title = coerceWpText(body.title).trim().slice(0, 240);
      if (!title) return wpError('rest_missing_param', 'title is required.', 400, writeHeaders);

      const rawHtml = coerceWpText(body.content);
      const cleanHtml = sanitizeHtml(rawHtml);
      const summary = coerceWpText(body.excerpt).trim().slice(0, 500);
      const rawStatus = fromWpStatus(body.status || 'draft');
      const status = rawStatus === 'any' ? 'draft' : rawStatus;
      const uniqueSlug = await resolveUniqueWpSlug(ctx, targetLang, coerceWpText(body.slug) || title);
      const publishedAt = status === 'published' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;

      let featuredMediaId = null;
      if (body.featured_media !== undefined && body.featured_media !== null && body.featured_media !== '' && body.featured_media !== 0 && body.featured_media !== '0') {
        const fmRes = await resolveAuthorizedWpFeaturedMedia(ctx, user, body.featured_media, isHttps);
        if (!fmRes.ok) return fmRes.response;
        featuredMediaId = fmRes.id;
      }

      const schemaNorm = normalizeSchemaPayload(body.schema_type, body.schema_data ?? body.schema_data_json);

      const ins = await ctx.db.run(
        `INSERT INTO content (post_type, status, author_id, featured_media_id, published_at) VALUES (?, ?, ?, ?, ?)`,
        [postType, status, user.id, featuredMediaId, publishedAt]
      );
      const contentId = ins.lastRowId;

      await ctx.db.run(
        `INSERT INTO content_translations (
           content_id, lang, slug, title, subtitle, summary, body_html, body_text,
           seo_title, seo_description, schema_type, schema_data_json
         ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)`,
        [
          contentId,
          targetLang,
          uniqueSlug,
          title,
          summary,
          cleanHtml,
          stripHtmlToText(cleanHtml),
          coerceStr(body.seo_title).slice(0, 200),
          coerceStr(body.seo_description).slice(0, 320),
          schemaNorm.schema_type,
          schemaNorm.schema_data_json,
        ]
      );

      if (postType === 'post') {
        await syncPostTerms(ctx, contentId, {
          categories: Array.isArray(body.categories) ? body.categories : undefined,
          tags: Array.isArray(body.tags) ? body.tags : undefined,
          replaceExisting: false,
        });
      }

      const created = await ctx.db.first(
        `SELECT c.id, c.post_type, c.status, c.author_id, c.featured_media_id, c.published_at, c.created_at, c.updated_at,
                ct.lang, ct.slug, ct.title, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.canonical_url,
                ct.schema_type, ct.schema_data_json, m.storage_key AS featured_key
         FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         LEFT JOIN media m ON m.id = c.featured_media_id
         WHERE c.id = ?`,
        [targetLang, contentId]
      );
      await dispatchWebhooks(ctx, status === 'published' ? 'post.published' : 'post.updated', {
        id: contentId,
        content_id: contentId,
        post_type: postType,
        status,
        lang: targetLang,
        slug: uniqueSlug,
        source: 'wp-compat',
      });
      return wpJson(await formatWpEntry(ctx, created, siteConfig), 201, writeHeaders);
    }
  }

  // Single Post/Page: /wp-json/wp/v2/posts/:id | /wp-json/wp/v2/pages/:id
  const singleMatch = path.match(/^\/wp-json\/wp\/v2\/(posts|pages)\/(\d+)$/);
  if (singleMatch) {
    const postType = singleMatch[1] === 'pages' ? 'page' : 'post';
    const contentId = Number(singleMatch[2]);
    const existing = await ctx.db.first(
      `SELECT c.id, c.post_type, c.status, c.author_id, c.featured_media_id, c.published_at, c.created_at, c.updated_at,
              ct.lang, ct.slug, ct.title, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.canonical_url,
              ct.schema_type, ct.schema_data_json, m.storage_key AS featured_key
       FROM content c
       JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN media m ON m.id = c.featured_media_id
       WHERE c.id = ? AND c.post_type = ?`,
      [lang, contentId, postType]
    );

    if (request.method === 'GET') {
      if (!existing) return wpError('rest_post_invalid_id', 'Invalid post ID.', 404, authHeaders);
      if (existing.status !== 'published') {
        if (!user || !['admin', 'editor', 'author'].includes(user.role) || (user.role === 'author' && existing.author_id !== user.id)) {
          return wpError('rest_post_invalid_id', 'Invalid post ID.', 404, authHeaders);
        }
      }
      return wpJson(await formatWpEntry(ctx, existing, siteConfig), 200, publicReadHeaders);
    }

    if (!user) {
      return wpError('rest_not_logged_in', 'Authentication required.', 401);
    }
    if (!['admin', 'editor', 'author'].includes(user.role)) {
      return wpError('rest_cannot_edit', 'Sorry, you are not allowed to edit this post.', 403);
    }
    const writeRl = checkRateLimit(`wp-write:${user.id}`, { maxRequests: 120, windowMs: 5 * 60 * 1000 });
    if (!writeRl.allowed) {
      return wpError('rest_too_many_requests', 'Write rate limit exceeded.', 429, { 'Retry-After': String(writeRl.retryAfterSec) });
    }
    const baseRow = await ctx.db.first('SELECT id, author_id, status, published_at, featured_media_id FROM content WHERE id = ? AND post_type = ?', [contentId, postType]);
    if (!baseRow) return wpError('rest_post_invalid_id', 'Invalid post ID.', 404, writeHeaders);
    if (user.role === 'author' && baseRow.author_id !== user.id) {
      return wpError('rest_cannot_edit', 'Sorry, you are not allowed to edit this post.', 403);
    }

    if (request.method === 'DELETE') {
      const force = url.searchParams.get('force') === 'true';
      const boundTerms = postType === 'post'
        ? (await ctx.db.all('SELECT term_id FROM content_terms WHERE content_id = ?', [contentId])).map((r) => r.term_id)
        : [];
      if (force) {
        await ctx.db.run('DELETE FROM content WHERE id = ? AND post_type = ?', [contentId, postType]);
      } else {
        await ctx.db.run("UPDATE content SET status = 'trash', updated_at = datetime('now') WHERE id = ? AND post_type = ?", [contentId, postType]);
      }
      if (boundTerms.length) await refreshTermCounts(ctx, boundTerms);
      await dispatchWebhooks(ctx, force ? 'content.deleted' : 'post.updated', {
        id: contentId,
        content_id: contentId,
        post_type: postType,
        source: 'wp-compat',
      });
      return wpJson({ deleted: true, id: contentId }, 200, writeHeaders);
    }

    if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
      const parsed = await readBoundedJson(request, 2 * 1024 * 1024);
      if (!parsed.ok) return wpError('rest_invalid_json', parsed.error, parsed.status, writeHeaders);
      const body = parsed.data;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return wpError('rest_invalid_json', 'JSON object body required.', 400, writeHeaders);
      }
      const targetLang = LANGS.includes(body.lang) ? body.lang : lang;

      const rawNextStatus = body.status !== undefined ? fromWpStatus(body.status) : baseRow.status;
      const nextStatus = rawNextStatus === 'any' ? baseRow.status : rawNextStatus;
      const nextPublishedAt =
        nextStatus === 'published' && !baseRow.published_at
          ? new Date().toISOString().replace('T', ' ').slice(0, 19)
          : baseRow.published_at;
      let nextFeatured = baseRow.featured_media_id;
      if (body.featured_media !== undefined) {
        const fmRes = await resolveAuthorizedWpFeaturedMedia(ctx, user, body.featured_media, isHttps);
        if (!fmRes.ok) return fmRes.response;
        nextFeatured = fmRes.id;
      }

      const curTr = await ctx.db.first('SELECT * FROM content_translations WHERE content_id = ? AND lang = ?', [contentId, targetLang]);
      if (body.title !== undefined && !coerceWpText(body.title).trim()) {
        return wpError('rest_invalid_param', 'title cannot be empty.', 400, writeHeaders);
      }
      const nextTitle = body.title !== undefined ? coerceWpText(body.title).trim().slice(0, 240) : (curTr?.title || 'Untitled');
      if (!curTr && !nextTitle) {
        return wpError('rest_missing_param', 'title is required when adding a new translation.', 400, writeHeaders);
      }
      const nextHtml = body.content !== undefined ? sanitizeHtml(coerceWpText(body.content)) : (curTr?.body_html || '');
      const nextSummary = body.excerpt !== undefined ? coerceWpText(body.excerpt).trim().slice(0, 500) : (curTr?.summary || '');
      const rawSlugVal = body.slug !== undefined ? coerceWpText(body.slug) : '';
      const nextSlug = rawSlugVal
        ? await resolveUniqueWpSlug(ctx, targetLang, rawSlugVal, contentId)
        : (curTr?.slug || await resolveUniqueWpSlug(ctx, targetLang, nextTitle, contentId));

      const hasSchemaPatch = body.schema_type !== undefined || body.schema_data !== undefined || body.schema_data_json !== undefined;
      const schemaNorm = hasSchemaPatch
        ? normalizeSchemaPayload(body.schema_type ?? curTr?.schema_type, body.schema_data ?? body.schema_data_json ?? curTr?.schema_data_json)
        : normalizeSchemaPayload(curTr?.schema_type, curTr?.schema_data_json);

      await ctx.db.run(
        "UPDATE content SET status = ?, featured_media_id = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?",
        [nextStatus, nextFeatured, nextPublishedAt, contentId]
      );

      await ctx.db.run(
        `INSERT INTO content_translations (
           content_id, lang, slug, title, subtitle, summary, body_html, body_text,
           seo_title, seo_description, schema_type, schema_data_json
         ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(content_id, lang) DO UPDATE SET
           slug = excluded.slug, title = excluded.title, summary = excluded.summary,
           body_html = excluded.body_html, body_text = excluded.body_text,
           seo_title = excluded.seo_title, seo_description = excluded.seo_description,
           schema_type = excluded.schema_type, schema_data_json = excluded.schema_data_json,
           updated_at = datetime('now')`,
        [
          contentId,
          targetLang,
          nextSlug,
          nextTitle,
          nextSummary,
          nextHtml,
          stripHtmlToText(nextHtml),
          body.seo_title !== undefined ? coerceStr(body.seo_title).slice(0, 200) : (curTr?.seo_title || ''),
          body.seo_description !== undefined ? coerceStr(body.seo_description).slice(0, 320) : (curTr?.seo_description || ''),
          schemaNorm.schema_type,
          schemaNorm.schema_data_json,
        ]
      );

      if (postType === 'post' && (body.categories !== undefined || body.tags !== undefined)) {
        await syncPostTerms(ctx, contentId, {
          categories: Array.isArray(body.categories) ? body.categories : undefined,
          tags: Array.isArray(body.tags) ? body.tags : undefined,
          replaceExisting: true,
        });
      } else if (postType === 'post' && nextStatus !== baseRow.status) {
        const bound = await ctx.db.all('SELECT term_id FROM content_terms WHERE content_id = ?', [contentId]);
        if (bound?.length) await refreshTermCounts(ctx, bound.map((r) => r.term_id));
      }

      const updated = await ctx.db.first(
        `SELECT c.id, c.post_type, c.status, c.author_id, c.featured_media_id, c.published_at, c.created_at, c.updated_at,
                ct.lang, ct.slug, ct.title, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.canonical_url,
                ct.schema_type, ct.schema_data_json, m.storage_key AS featured_key
         FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         LEFT JOIN media m ON m.id = c.featured_media_id
         WHERE c.id = ?`,
        [targetLang, contentId]
      );
      const transitionedToPublished = baseRow.status !== 'published' && nextStatus === 'published';
      await dispatchWebhooks(ctx, transitionedToPublished ? 'post.published' : 'post.updated', {
        id: contentId,
        content_id: contentId,
        post_type: postType,
        status: nextStatus,
        lang: targetLang,
        slug: nextSlug,
        source: 'wp-compat',
      });
      return wpJson(await formatWpEntry(ctx, updated, siteConfig), 200, writeHeaders);
    }
  }

  // Categories & Tags: /wp-json/wp/v2/categories | /wp-json/wp/v2/tags
  const taxMatch = path.match(/^\/wp-json\/wp\/v2\/(categories|tags)$/);
  if (taxMatch) {
    const taxonomy = taxMatch[1] === 'tags' ? 'tag' : 'category';
    if (request.method === 'GET') {
      const { perPage, offset } = parseWpPagination(url, 100);
      const [countRow, rows] = await Promise.all([
        ctx.db.first(
          `SELECT COUNT(*) AS n FROM terms t JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ? WHERE t.taxonomy = ?`,
          [lang, taxonomy]
        ),
        ctx.db.all(
          `SELECT t.id, t.parent_id,
                  (SELECT COUNT(DISTINCT c.id)
                   FROM content_terms ctr
                   JOIN content c ON c.id = ctr.content_id
                   JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = tt.lang
                   WHERE ctr.term_id = t.id AND c.status = 'published' AND c.post_type = 'post') AS post_count,
                  tt.slug, tt.name, tt.description
           FROM terms t JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
           WHERE t.taxonomy = ? ORDER BY tt.name ASC LIMIT ? OFFSET ?`,
          [lang, taxonomy, perPage, offset]
        ),
      ]);
      const total = Number(countRow?.n || 0);
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      return wpJson(
        (rows || []).map((r) => ({
          id: r.id,
          count: Number(r.post_count || 0),
          description: r.description || '',
          name: r.name,
          slug: r.slug,
          taxonomy: taxonomy === 'tag' ? 'post_tag' : 'category',
          parent: r.parent_id || 0,
        })),
        200,
        { ...publicReadHeaders, 'X-WP-Total': String(total), 'X-WP-TotalPages': String(totalPages) }
      );
    }
    if (request.method === 'POST') {
      if (!user) return wpError('rest_not_logged_in', 'Authentication required.', 401);
      if (!['admin', 'editor'].includes(user.role)) {
        return wpError('rest_cannot_create', 'Editor or admin role required.', 403);
      }
      const writeRl = checkRateLimit(`wp-write:${user.id}`, { maxRequests: 120, windowMs: 5 * 60 * 1000 });
      if (!writeRl.allowed) {
        return wpError('rest_too_many_requests', 'Write rate limit exceeded.', 429, { 'Retry-After': String(writeRl.retryAfterSec) });
      }
      const parsed = await readBoundedJson(request, 64 * 1024);
      if (!parsed.ok) return wpError('rest_invalid_json', parsed.error, parsed.status, writeHeaders);
      if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
        return wpError('rest_invalid_json', 'JSON object body required.', 400, writeHeaders);
      }
      const name = coerceWpText(parsed.data.name).trim().slice(0, 120);
      if (!name) return wpError('rest_missing_param', 'name is required.', 400, writeHeaders);
      let parentId = null;
      if (taxonomy === 'category' && parsed.data.parent !== undefined && parsed.data.parent !== null && parsed.data.parent !== '' && parsed.data.parent !== 0 && parsed.data.parent !== '0') {
        if (typeof parsed.data.parent === 'boolean') {
          return wpError('rest_invalid_param', 'Invalid parent category ID.', 400, writeHeaders);
        }
        const pid = Number(parsed.data.parent);
        if (!Number.isInteger(pid) || pid <= 0) {
          return wpError('rest_invalid_param', 'Invalid parent category ID.', 400, writeHeaders);
        }
        const parentTerm = await ctx.db.first("SELECT id FROM terms WHERE id = ? AND taxonomy = 'category'", [pid]);
        if (!parentTerm) {
          return wpError('rest_invalid_param', 'Parent category not found.', 400, writeHeaders);
        }
        parentId = parentTerm.id;
      }
      const desc = coerceStr(parsed.data.description).slice(0, 500);
      const ins = await ctx.db.run('INSERT INTO terms (taxonomy, parent_id) VALUES (?, ?)', [
        taxonomy,
        parentId,
      ]);
      const termId = ins.lastRowId;
      for (const l of LANGS) {
        const s = `${slugify(name, l) || taxonomy}-${termId}`;
        await ctx.db.run(
          'INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)',
          [termId, l, s, name, desc]
        );
      }
      return wpJson(
        { id: termId, name, slug: `${slugify(name, lang) || taxonomy}-${termId}`, taxonomy: taxonomy === 'tag' ? 'post_tag' : 'category', parent: parentId || 0 },
        201,
        writeHeaders
      );
    }
  }

  // Single Category / Tag: /wp-json/wp/v2/(categories|tags)/:id
  const singleTaxMatch = path.match(/^\/wp-json\/wp\/v2\/(categories|tags)\/(\d+)$/);
  if (singleTaxMatch && request.method === 'GET') {
    const taxonomy = singleTaxMatch[1] === 'tags' ? 'tag' : 'category';
    const termId = Number(singleTaxMatch[2]);
    const r = await ctx.db.first(
      `SELECT t.id, t.parent_id,
              (SELECT COUNT(DISTINCT c.id)
               FROM content_terms ctr
               JOIN content c ON c.id = ctr.content_id
               JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = tt.lang
               WHERE ctr.term_id = t.id AND c.status = 'published' AND c.post_type = 'post') AS post_count,
              tt.slug, tt.name, tt.description
       FROM terms t JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
       WHERE t.id = ? AND t.taxonomy = ?`,
      [lang, termId, taxonomy]
    );
    if (!r) return wpError('rest_term_invalid', 'Term does not exist.', 404, authHeaders);
    return wpJson({
      id: r.id,
      count: Number(r.post_count || 0),
      description: r.description || '',
      name: r.name,
      slug: r.slug,
      taxonomy: taxonomy === 'tag' ? 'post_tag' : 'category',
      parent: r.parent_id || 0,
    }, 200, publicReadHeaders);
  }

  // Media: /wp-json/wp/v2/media
  if (path === '/wp-json/wp/v2/media') {
    if (request.method === 'GET') {
      const { perPage, offset } = parseWpPagination(url, 20);
      const isPrivileged = Boolean(user && ['admin', 'editor'].includes(user.role));
      const isAuthor = Boolean(user && user.role === 'author');
      const [countRow, rows] = isPrivileged
        ? await Promise.all([
            ctx.db.first('SELECT COUNT(*) AS n FROM media'),
            ctx.db.all('SELECT id, storage_key, file_name, mime_type, alt_text, title, created_at FROM media ORDER BY id DESC LIMIT ? OFFSET ?', [perPage, offset]),
          ])
        : isAuthor
        ? await Promise.all([
            ctx.db.first(`SELECT COUNT(*) AS n FROM media m WHERE m.uploaded_by = ? OR (${PUBLIC_WP_MEDIA_FILTER})`, [user.id]),
            ctx.db.all(
              `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.alt_text, m.title, m.created_at
               FROM media m
               WHERE m.uploaded_by = ? OR (${PUBLIC_WP_MEDIA_FILTER})
               ORDER BY m.id DESC LIMIT ? OFFSET ?`,
              [user.id, perPage, offset]
            ),
          ])
        : await Promise.all([
            ctx.db.first(`SELECT COUNT(*) AS n FROM media m WHERE ${PUBLIC_WP_MEDIA_FILTER}`),
            ctx.db.all(
              `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.alt_text, m.title, m.created_at
               FROM media m
               WHERE ${PUBLIC_WP_MEDIA_FILTER}
               ORDER BY m.id DESC LIMIT ? OFFSET ?`,
              [perPage, offset]
            ),
          ]);
      const total = Number(countRow?.n || 0);
      const totalPages = Math.max(1, Math.ceil(total / perPage));
      return wpJson(
        (rows || []).map((m) => ({
          id: m.id,
          date: toIsoDate(m.created_at),
          slug: m.file_name,
          type: 'attachment',
          media_type: String(m.mime_type || '').startsWith('image/') ? 'image' : 'file',
          mime_type: m.mime_type,
          title: { rendered: escapeHtml(m.title || m.file_name || '') },
          alt_text: m.alt_text || '',
          source_url: `${ctx.siteUrl}/media/${encodeMediaUrlPath(m.storage_key)}`,
        })),
        200,
        { ...publicReadHeaders, 'X-WP-Total': String(total), 'X-WP-TotalPages': String(totalPages) }
      );
    }
    if (request.method === 'POST') {
      if (!user) return wpError('rest_cannot_create', 'Authentication required.', 401);
      if (!['admin', 'editor', 'author'].includes(user.role)) {
        return wpError('rest_forbidden', 'Sorry, you are not allowed to upload media.', 403);
      }
      if (!ctx.storage) return wpError('rest_storage_unavailable', 'Storage adapter unavailable.', 500, writeHeaders);

      const demo = isDemoMode(ctx);
      const mediaRl = checkRateLimit(
        `wp-media:${user.id}`,
        demo ? { maxRequests: 5, windowMs: 10 * 60 * 1000 } : { maxRequests: 30, windowMs: 10 * 60 * 1000 }
      );
      if (!mediaRl.allowed) {
        return wpError('rest_too_many_requests', 'Media upload rate limit exceeded.', 429, { 'Retry-After': String(mediaRl.retryAfterSec) });
      }
      if (demo) {
        const stats = await ctx.db.first('SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS bytes FROM media');
        if (Number(stats?.cnt || 0) >= 30 || Number(stats?.bytes || 0) >= 25 * 1024 * 1024) {
          return wpError('rest_forbidden', 'Demo Sandbox media storage quota reached.', 403);
        }
      }

      const MAX_BYTES = demo ? 5 * 1024 * 1024 : 25 * 1024 * 1024;
      const contentLen = Number(request.headers.get('Content-Length') || 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_BYTES + 65536) {
        return wpError('rest_upload_too_large', `File exceeds ${demo ? '5' : '25'} MB limit.`, 413, writeHeaders);
      }
      const ct = (request.headers.get('Content-Type') || '').toLowerCase();
      let fileName = 'upload.bin';
      let mimeType = 'application/octet-stream';
      let bytes;
      let altText = '';
      let rawTitle = '';

      if (ct.includes('multipart/form-data')) {
        const pf = await safeFormData(request, MAX_BYTES + 65536);
        if (!pf.ok) return wpError('rest_upload_error', pf.error, pf.status || 400, writeHeaders);
        const file = pf.form.get('file');
        if (!file || typeof file === 'string') return wpError('rest_upload_no_data', 'No file field supplied.', 400, writeHeaders);
        if (typeof file.size === 'number' && file.size > MAX_BYTES) {
          return wpError('rest_upload_too_large', `File exceeds ${demo ? '5' : '25'} MB limit.`, 413, writeHeaders);
        }
        fileName = file.name || fileName;
        mimeType = file.type || mimeType;
        bytes = await file.arrayBuffer();
        altText = coerceStr(pf.form.get('alt_text')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 300);
        rawTitle = coerceStr(pf.form.get('title')).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200);
      } else {
        const cd = request.headers.get('Content-Disposition') || '';
        const fnStarMatch = cd.match(/filename\*\s*=\s*(?:UTF-8'')?"?([^";\r\n]+)"?/i);
        const fnPlainMatch = cd.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
        if (fnStarMatch) {
          try { fileName = decodeURIComponent(fnStarMatch[1]); } catch { fileName = fnStarMatch[1]; }
        } else if (fnPlainMatch) {
          fileName = fnPlainMatch[1];
        }
        mimeType = ct.split(';')[0].trim() || mimeType;
        const bounded = await readBoundedBytes(request, MAX_BYTES);
        if (!bounded.ok) return wpError('rest_upload_too_large', bounded.error, bounded.status || 413, writeHeaders);
        bytes = bounded.bytes;
      }

      if (!bytes || bytes.byteLength === 0) return wpError('rest_upload_no_data', 'Empty file.', 400, writeHeaders);
      if (bytes.byteLength > MAX_BYTES) return wpError('rest_upload_too_large', `File exceeds ${demo ? '5' : '25'} MB limit.`, 413, writeHeaders);
      const sniff = sniffSafeMedia(bytes, mimeType, fileName);
      if (!sniff.ok) {
        return wpError('rest_upload_invalid_type', sniff.error || 'Unsupported or unsafe file type.', 400, writeHeaders);
      }
      mimeType = sniff.mime;

      const baseStem = String(fileName || 'upload').slice(0, 100).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.meta\.json$/i, '').replace(/\.{2,}/g, '_').replace(/\.[a-zA-Z0-9]+$/, '') || 'upload';
      const safeInputName = `${baseStem}.${sniff.ext}`;
      const opt = await optimizeImageWithPlugoSpeed(ctx, { bytes, fileName: safeInputName, mimeType });
      bytes = opt.bytes;
      mimeType = opt.mimeType || sniff.mime;
      const finalExt = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/avif' ? 'avif' : sniff.ext;
      const cleanName = `${baseStem}.${finalExt}`;
      const title = rawTitle || cleanName;
      const randHex = crypto.randomUUID().slice(0, 8);
      const storageKey = `${Date.now()}-${randHex}-${cleanName}`;
      await ctx.storage.put(storageKey, bytes, { contentType: mimeType });
      const ins = await ctx.db.run(
        `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, alt_text, title)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [storageKey, cleanName, finalExt, mimeType, sniff.category, bytes.byteLength, user.id, altText, title]
      );
      const sourceUrl = `${ctx.siteUrl}/media/${encodeMediaUrlPath(storageKey)}`;
      await dispatchWebhooks(ctx, 'media.uploaded', { id: ins.lastRowId, storage_key: storageKey, url: sourceUrl, source: 'wp-compat' });
      return wpJson(
        {
          id: ins.lastRowId,
          slug: cleanName,
          type: 'attachment',
          media_type: mimeType.startsWith('image/') ? 'image' : 'file',
          mime_type: mimeType,
          title: { rendered: escapeHtml(title) },
          alt_text: altText,
          source_url: sourceUrl,
        },
        201,
        writeHeaders
      );
    }
  }

  // Single Media: /wp-json/wp/v2/media/:id
  const singleMediaMatch = path.match(/^\/wp-json\/wp\/v2\/media\/(\d+)$/);
  if (singleMediaMatch) {
    const mediaId = Number(singleMediaMatch[1]);
    if (request.method === 'GET') {
      const m = await ctx.db.first(
        `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.alt_text, m.title, m.created_at, m.uploaded_by
         FROM media m WHERE m.id = ?`,
        [mediaId]
      );
      if (!m) return wpError('rest_post_invalid_id', 'Invalid media ID.', 404, authHeaders);
      const isPrivileged = Boolean(user && ['admin', 'editor'].includes(user.role));
      if (!isPrivileged) {
        const isOwn = Boolean(user && user.role === 'author' && m.uploaded_by === user.id);
        if (!isOwn) {
          const pubRow = await ctx.db.first(
            `SELECT m.id FROM media m WHERE m.id = ? AND (${PUBLIC_WP_MEDIA_FILTER})`,
            [mediaId]
          );
          if (!pubRow) return wpError('rest_post_invalid_id', 'Invalid media ID.', 404, authHeaders);
        }
      }
      return wpJson(
        {
          id: m.id,
          date: toIsoDate(m.created_at),
          slug: m.file_name,
          type: 'attachment',
          media_type: String(m.mime_type || '').startsWith('image/') ? 'image' : 'file',
          mime_type: m.mime_type,
          title: { rendered: escapeHtml(m.title || m.file_name || '') },
          alt_text: m.alt_text || '',
          source_url: `${ctx.siteUrl}/media/${encodeMediaUrlPath(m.storage_key)}`,
        },
        200,
        publicReadHeaders
      );
    }
    if (request.method === 'DELETE') {
      if (!user) return wpError('rest_not_logged_in', 'Authentication required.', 401);
      if (!['admin', 'editor', 'author'].includes(user.role)) {
        return wpError('rest_cannot_delete', 'Sorry, you are not allowed to delete media.', 403);
      }
      const m = await ctx.db.first('SELECT id, storage_key, uploaded_by FROM media WHERE id = ?', [mediaId]);
      if (!m) return wpError('rest_post_invalid_id', 'Invalid media ID.', 404, writeHeaders);
      if (user.role === 'author' && m.uploaded_by !== user.id) {
        return wpError('rest_cannot_delete', 'Sorry, you are not allowed to delete this media.', 403);
      }
      await ctx.db.run('UPDATE content SET featured_media_id = NULL WHERE featured_media_id = ?', [mediaId]);
      await ctx.db.run('DELETE FROM media WHERE id = ?', [mediaId]);
      if (ctx.storage && typeof ctx.storage.delete === 'function' && m.storage_key) {
        try { await ctx.storage.delete(m.storage_key); } catch {}
      }
      return wpJson({ deleted: true, id: mediaId }, 200, writeHeaders);
    }
  }

  return wpError('rest_no_route', 'No route was found matching the URL and request method.', 404, authHeaders);
}
