/**
 * Vyplo Core SSR Router
 */

import {
  adaptSiteConfigForRequestOrigin,
  buildPublicPath,
  getAllSiteSettings,
  getSetting,
  isRootUrlMode,
  normalizeAdminLoginPath,
  normalizeFrontendUrl,
  normalizeSiteMode,
  normalizeUrlPattern,
  resolveEntryPreviewTarget,
  resolveEntryPublicUrl,
  setSetting,
} from './site-config.js';
import { createSession, getAuthenticatedUser, parseCookies } from './auth.js';
import {
  applySecurityHeaders,
  checkRateLimit,
  escapeHtml,
  getClientIp,
  readBoundedText,
  sanitizeHtml,
  sha256Hex,
} from './security.js';
import { parseFieldsJson, parseItemDataJson, validateCollectionUrl } from './collections.js';
import {
  BLOCKED_LANG_SUBROUTES_RE,
  BLOCKED_SOURCE_PREFIXES,
  encodeLocationHeader,
  matchRedirectPattern,
  normalizeRedirectPath,
  shouldTrackNotFoundPath,
  TERMINAL_STATUS_CODES,
  validateRedirectDestination,
} from './redirects.js';
import { applyEdgeHeaders, buildAiCrawlerRobotsBlock, buildEffectiveRobotsTxt, getSeoProConfig } from './seo-pro.js';
import {
  getFormBySlug,
  getPublicFormSpec,
  getTurnstilePublicConfig,
  renderPublicFormHtml,
  submitDynamicForm,
  verifyTurnstileToken,
} from './forms.js';
import { ensureDemoReady, isDemoMode } from './demo-mode.js';
import { handleAdminRequest } from './admin.js';
import { handleHeadlessApi } from './api-v1.js';
import { handleMcpRequest } from './mcp.js';
import { handleWpCompatApi } from './wp-compat.js';
import { dispatchWebhooks } from './webhooks.js';
import { recordPageView } from './analytics.js';
import {
  buildRobotsDirective,
  preserveFormEmbedsForSanitize,
  renderHtmlDocument,
  resolveEmbeddedFormsHtml,
} from './renderer.js';
import { buildEntryJsonLd, buildPageGraphJsonLd } from './schema.js';
import { parseStaticPageTemplate, relPathToPublicUrl } from './static-pages.js';
import { renderEntryPage, renderHomePage, renderSearchPage } from '../themes/default/layouts.js';

const SUPPORTED_LANGS = ['en', 'ar', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];

function getActiveContentLangs(siteConfig = {}) {
  const rawList = Array.isArray(siteConfig?.languages)
    ? [...new Set(siteConfig.languages.filter((l) => SUPPORTED_LANGS.includes(l)))]
    : [];
  if (rawList.length > 0) return rawList;
  const fallback = SUPPORTED_LANGS.includes(siteConfig?.default_lang)
    ? siteConfig.default_lang
    : SUPPORTED_LANGS.includes(siteConfig?.primary_author_lang)
    ? siteConfig.primary_author_lang
    : 'en';
  return [fallback];
}

function getEffectiveDefaultLang(siteConfig = {}, activeLangs = null) {
  const langs = Array.isArray(activeLangs) && activeLangs.length ? activeLangs : getActiveContentLangs(siteConfig);
  if (SUPPORTED_LANGS.includes(siteConfig?.default_lang) && langs.includes(siteConfig.default_lang)) {
    return siteConfig.default_lang;
  }
  return langs[0] || 'en';
}

/**
 * Build a strictly safe SQLite FTS5 MATCH query by quoting each Unicode word token.
 * Eliminates FTS5 syntax errors and operator injection (NEAR/NOT/OR/column:prefix/^),
 * and restricts prefix wildcard `*` expansion to tokens of length >= 2.
 */
export function buildSafeFtsQuery(rawQuery) {
  const cleaned = String(rawQuery || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, 120);
  const ftsInput = cleaned.replace(/\p{Mn}+/gu, '');
  const tokens = (ftsInput.match(/[\p{L}\p{N}]+/gu) || []).slice(0, 8);
  const hasCjk = /[\u3040-\u30ff\u3400-\u9fff]/.test(cleaned);
  const hasArabic = /\p{Script=Arabic}/u.test(cleaned);
  if (!tokens.length) return { cleaned, ftsQuery: '', hasCjk, hasArabic };
  const ftsQuery = tokens
    .map((tok) => {
      const quoted = `"${tok.replace(/"/g, '""')}"`;
      return tok.length >= 2 ? `${quoted}*` : quoted;
    })
    .join(' ');
  return { cleaned, ftsQuery, hasCjk, hasArabic };
}

function escapeLikePattern(str) {
  return String(str || '').replace(/[\\%_]/g, '\\$&');
}

function isSameOriginRequest(request, expectedOrigin) {
  const sourceHdr = request.headers.get('Origin') || request.headers.get('Referer');
  if (!sourceHdr) return false;
  try {
    return new URL(sourceHdr).origin === expectedOrigin;
  } catch {
    return false;
  }
}

function buildNotFoundResponse(isHttps = false, { noindex = false, request = null } = {}) {
  const accept = String(request?.headers?.get?.('accept') || '').toLowerCase();
  const wantsHtml = /\btext\/html\b/.test(accept);
  if (wantsHtml) {
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><link rel="icon" href="/_vyplo/assets/favicon.svg"><title>404 — Page Not Found</title><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#061311;color:#ecfdf5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:1.5rem}main{max-width:480px;width:100%;text-align:center;border:1px solid rgba(16,185,129,0.28);border-radius:14px;padding:2.25rem 1.75rem;background:rgba(16,185,129,0.06)}p.code{margin:0 0 0.5rem;font-size:0.85rem;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#10b981}h1{margin:0 0 0.75rem;font-size:1.6rem;color:#ecfdf5}p.msg{margin:0 0 1.5rem;color:#a7f3d0;line-height:1.55;font-size:0.95rem}a{display:inline-flex;align-items:center;justify-content:center;padding:0.6rem 1.2rem;border-radius:8px;background:#10b981;color:#061311;text-decoration:none;font-weight:600;font-size:0.9rem}a:hover{background:#34d399}</style></head><body><main><p class="code">Error 404</p><h1>Page Not Found</h1><p class="msg">The page you are looking for does not exist or may have been moved.</p><a href="/">Back to Home</a></main></body></html>`;
    const headers = new Headers({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    if (noindex) headers.set('X-Robots-Tag', 'noindex, nofollow');
    applySecurityHeaders(headers, { isHtml: true, isHttps: Boolean(isHttps) });
    return new Response(html, { status: 404, headers });
  }
  const headers = new Headers({
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  if (noindex) headers.set('X-Robots-Tag', 'noindex, nofollow');
  applySecurityHeaders(headers, { isApi: true, isHttps: Boolean(isHttps) });
  return new Response('Not Found', { status: 404, headers });
}

function buildTerminalStatusResponse(statusCode, isHttps = false) {
  const code = Number(statusCode) === 451 ? 451 : 410;
  const heading = code === 451 ? '451 Unavailable For Legal Reasons' : '410 Gone';
  const message =
    code === 451
      ? '451 Unavailable For Legal Reasons — This content is unavailable due to legal demands.'
      : '410 Gone — This content has been permanently removed.';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${heading}</title><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#061311;color:#ecfdf5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:1.5rem}main{max-width:520px;text-align:center;border:1px solid rgba(16,185,129,0.28);border-radius:14px;padding:2rem;background:rgba(16,185,129,0.06)}h1{margin:0 0 0.75rem;font-size:1.5rem;color:#6ee7b7}p{margin:0;color:#d1fae5;line-height:1.5}</style></head><body><main><h1>${heading}</h1><p>${message}</p></main></body></html>`;
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': 'noindex, nofollow',
    'Cache-Control': 'private, no-store',
  });
  applySecurityHeaders(headers, { isHtml: true, isHttps: Boolean(isHttps) });
  return new Response(html, { status: code, headers });
}

function withEdgeHeaders(response, path, seoPro, { isHttps = false } = {}) {
  if (!response) return response;
  if (path.startsWith('/admin') || path.startsWith('/api/admin')) return response;
  const headers = new Headers(response.headers);
  applyEdgeHeaders(headers, path, seoPro || null, { isHttps: Boolean(isHttps) });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isEntryNoindexForDistribution(row, seoGlobal, seoPro) {
  const directive = buildRobotsDirective(
    seoGlobal,
    { robots_index: row?.robots_index },
    { seoPro, entry: row }
  );
  return /\bnoindex\b/i.test(directive);
}

function isCanonicallyHostedElsewhere(rawCanon, entryFullUrl, siteOrigin = '') {
  const s = String(rawCanon || '').trim();
  if (!s) return false;
  let targetUrl;
  try {
    targetUrl = /^https?:\/\//i.test(s)
      ? new URL(s)
      : s.startsWith('/') && !s.startsWith('//') && siteOrigin
      ? new URL(s, siteOrigin)
      : null;
  } catch {
    return false;
  }
  if (!targetUrl) return false;
  let entryUrl;
  try {
    entryUrl = new URL(entryFullUrl);
  } catch {
    return false;
  }
  const norm = (u) => `${u.origin.toLowerCase()}${u.pathname.replace(/\/+$/, '') || '/'}`;
  return norm(targetUrl) !== norm(entryUrl);
}

function resolveDistributionSiteConfig(siteConfig = {}, staticBlogCfg = null) {
  const mode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  const blogDir = String(staticBlogCfg?.blogDir || '').trim().replace(/^\/+|\/+$/g, '');
  if (mode === 'static_host' && blogDir && !normalizeUrlPattern(siteConfig?.post_url_pattern || '').value) {
    return { ...siteConfig, post_url_pattern: `/${blogDir}/{slug}/` };
  }
  return siteConfig;
}

function resolveDistributionEntryUrl(ctx, distSiteConfig, entryRow, postType, staticBlogDir = '') {
  const stRel = postType === 'page' ? parseStaticPageTemplate(entryRow.template) : null;
  const staticPublicUrl = stRel ? relPathToPublicUrl(stRel) : '';
  const mode = normalizeSiteMode(distSiteConfig?.site_mode, 'fullstack');
  const hasFrontendUrl = Boolean(normalizeFrontendUrl(distSiteConfig?.frontend_url || '').value);
  const rawPat = postType === 'page' ? distSiteConfig?.page_url_pattern : distSiteConfig?.post_url_pattern;
  const hasPattern = Boolean(normalizeUrlPattern(rawPat || '').value);

  if (mode === 'static_host' && !staticPublicUrl && !hasPattern && !(postType === 'post' && staticBlogDir)) {
    return '';
  }
  if (mode === 'headless' && !hasFrontendUrl) {
    return '';
  }

  const info = resolveEntryPublicUrl(distSiteConfig, {
    postType,
    lang: entryRow.lang,
    slug: entryRow.slug,
    categorySlug: entryRow.primary_category_slug || '',
    staticPublicUrl,
  });
  if (!info.href) return '';
  if (/^https?:\/\//i.test(info.href)) return info.href;
  return `${ctx.siteUrl}${info.href}`;
}

function stripHtmlToPlain(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|pre|tr|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function detectLanguage(request, defaultLang = 'en', activeLangs = SUPPORTED_LANGS) {
  const allowed = Array.isArray(activeLangs) && activeLangs.length ? activeLangs : SUPPORTED_LANGS;
  const fallback = allowed.includes(defaultLang) ? defaultLang : allowed[0];
  const cookies = parseCookies(request);
  if (cookies.vy_lang && allowed.includes(cookies.vy_lang)) return cookies.vy_lang;
  const accept = (request.headers.get('Accept-Language') || '').toLowerCase();
  for (const part of accept.split(',')) {
    const code = part.trim().split(';')[0].split('-')[0];
    if (allowed.includes(code)) return code;
  }
  return fallback;
}

async function recordNotFound(ctx, request, pathname, seoPro = null, customLoginPath = '') {
  if (seoPro?.modules?.monitor_404 === false) return;
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  if (!shouldTrackNotFoundPath(pathname, customLoginPath)) return;
  const norm = normalizeRedirectPath(pathname);
  if (!norm || !shouldTrackNotFoundPath(norm, customLoginPath)) return;
  const ip = getClientIp(request, ctx);
  const rl = checkRateLimit(`404:${ip}`, { maxRequests: 20, windowMs: 60 * 1000 });
  if (!rl.allowed) return;
  const rawRef = String(request.headers.get('Referer') || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 250);
  try {
    const existing = await ctx.db.first('SELECT id FROM not_found_logs WHERE path = ?', [norm]);
    if (existing) {
      await ctx.db.run(
        "UPDATE not_found_logs SET hit_count = hit_count + 1, last_referrer = CASE WHEN ? != '' THEN ? ELSE last_referrer END, last_seen_at = datetime('now') WHERE id = ?",
        [rawRef, rawRef, existing.id]
      );
      return;
    }
    const cnt = await ctx.db.first('SELECT COUNT(*) AS n FROM not_found_logs');
    if (Number(cnt?.n || 0) >= 2000) return;
    await ctx.db.run(
      'INSERT OR IGNORE INTO not_found_logs (path, hit_count, last_referrer) VALUES (?, 1, ?)',
      [norm, rawRef]
    );
  } catch {}
}

async function loadPublicLayoutData(ctx, lang) {
  let primaryMenu = [];
  let footerMenu = [];
  let footerWidgets = [];
  let recentPosts = [];
  try {
    const menus = await ctx.db.all('SELECT location, items_json FROM menus WHERE lang = ?', [lang]);
    const menuByLoc = new Map();
    for (const m of menus) {
      try {
        const parsed = JSON.parse(m.items_json || '[]');
        if (Array.isArray(parsed)) menuByLoc.set(m.location, parsed);
      } catch {}
    }
    primaryMenu = menuByLoc.get('primary') || [];
    footerMenu = menuByLoc.get('footer') || [];
    const footerArea = await ctx.db.first("SELECT widgets_json FROM widget_areas WHERE slug = 'footer'");
    if (footerArea?.widgets_json) {
      const parsedW = JSON.parse(footerArea.widgets_json || '[]');
      if (Array.isArray(parsedW)) {
        footerWidgets = parsedW.map((w) => {
          if (w && w.type === 'menu') {
            return { ...w, _resolvedItems: menuByLoc.get(w.location || 'footer') || footerMenu };
          }
          return w;
        });
      }
    }
    if (footerWidgets.some((w) => w && w.type === 'recent_posts')) {
      recentPosts = await ctx.db.all(
        `SELECT ct.slug, ct.title FROM content c JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         WHERE c.status = 'published' AND c.post_type = 'post' ORDER BY c.id DESC LIMIT 10`,
        [lang]
      );
    }
  } catch {}
  return { primaryMenu, footerMenu, footerWidgets, recentPosts };
}

export async function routeRequest(request, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isHttps = url.protocol === 'https:';

  if (path === '/health') {
    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    applySecurityHeaders(headers, { isApi: true, isHttps });
    try {
      const row = await ctx.db.first('SELECT 1 AS ok');
      if (!row || Number(row.ok) !== 1) throw new Error('DB health probe failed');
      return new Response(
        JSON.stringify({ ok: true, db: 'ok', cms: 'vyplo', platform: ctx.platform, siteUrl: ctx.siteUrl }),
        { status: 200, headers }
      );
    } catch {
      return new Response(JSON.stringify({ ok: false, db: 'error', cms: 'vyplo' }), {
        status: 503,
        headers,
      });
    }
  }

  if (path === '/api/waitlist') {
    const cors = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405, headers: cors });
    const rl = checkRateLimit(`waitlist:${getClientIp(request, ctx)}`, { maxRequests: 5, windowMs: 15 * 60 * 1000 });
    if (!rl.allowed) {
      return new Response(JSON.stringify({ ok: false, error: 'Too many requests. Try again later.' }), {
        status: 429,
        headers: { ...cors, 'Retry-After': String(rl.retryAfterSec) },
      });
    }
    try {
      const bounded = await readBoundedText(request, 2048);
      if (!bounded.ok) {
        return new Response(JSON.stringify({ ok: false, error: bounded.error }), { status: bounded.status || 413, headers: cors });
      }
      const body = JSON.parse(bounded.text);
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
        return new Response(JSON.stringify({ ok: false, error: 'Please enter a valid email address.' }), { status: 400, headers: cors });
      }
      const list = (await getSetting(ctx, 'waitlist_leads')) || [];
      if (list.length >= 10000) {
        return new Response(JSON.stringify({ ok: false, error: 'Waitlist capacity reached.' }), { status: 503, headers: cors });
      }
      if (!list.some((item) => item.email === email)) {
        list.push({ email, created_at: new Date().toISOString() });
        await setSetting(ctx, 'waitlist_leads', list);
      }
      return new Response(JSON.stringify({ ok: true, count: list.length }), { status: 201, headers: cors });
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid request body.' }), { status: 400, headers: cors });
    }
  }

  if (path === '/api/comments') {
    const cors = {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const resolvePublishedPostId = async ({ rawContentId, rawSlug, rawLang }) => {
      const hasContentId =
        rawContentId !== undefined &&
        rawContentId !== null &&
        !(typeof rawContentId === 'string' && rawContentId.trim() === '');
      if (hasContentId) {
        if (typeof rawContentId === 'boolean' || (typeof rawContentId !== 'number' && typeof rawContentId !== 'string')) {
          return { status: 400, error: 'Valid content_id is required' };
        }
        const cid = Number(rawContentId);
        if (!Number.isInteger(cid) || cid <= 0) {
          return { status: 400, error: 'Valid content_id is required' };
        }
        const pubRow = await ctx.db.first(
          "SELECT id FROM content WHERE id = ? AND post_type = 'post' AND status = 'published'",
          [cid]
        );
        if (!pubRow) {
          return { status: 404, error: 'Content not found' };
        }
        return { cid: Number(pubRow.id) };
      }

      if (rawSlug !== undefined && rawSlug !== null && typeof rawSlug !== 'string') {
        return { status: 400, error: 'Comment fields must be strings' };
      }
      if (rawLang !== undefined && rawLang !== null && typeof rawLang !== 'string') {
        return { status: 400, error: 'Comment fields must be strings' };
      }
      const slug = String(rawSlug || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
      if (!slug) {
        return { status: 400, error: 'Valid content_id or slug is required' };
      }
      const cleanLang = String(rawLang || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase();
      const preferredLang = SUPPORTED_LANGS.includes(cleanLang) ? cleanLang : '';
      const pubRow = preferredLang
        ? await ctx.db.first(
            `SELECT c.id FROM content c
             JOIN content_translations ct ON ct.content_id = c.id
             WHERE c.post_type = 'post' AND c.status = 'published' AND ct.slug = ?
             ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END ASC, c.id ASC
             LIMIT 1`,
            [slug, preferredLang]
          )
        : await ctx.db.first(
            `SELECT c.id FROM content c
             JOIN content_translations ct ON ct.content_id = c.id
             WHERE c.post_type = 'post' AND c.status = 'published' AND ct.slug = ?
             ORDER BY c.id ASC
             LIMIT 1`,
            [slug]
          );
      if (!pubRow) {
        return { status: 404, error: 'Content not found' };
      }
      return { cid: Number(pubRow.id) };
    };

    if (request.method === 'GET') {
      const resolved = await resolvePublishedPostId({
        rawContentId: url.searchParams.get('content_id'),
        rawSlug: url.searchParams.get('slug'),
        rawLang: url.searchParams.get('lang'),
      });
      if (resolved.error) {
        return new Response(JSON.stringify({ ok: false, error: resolved.error }), { status: resolved.status, headers: cors });
      }
      const cid = resolved.cid;
      const rows = await ctx.db.all(
        `SELECT id, content_id, parent_id, author_name, author_url, body, created_at
         FROM comments WHERE content_id = ? AND status = 'approved' ORDER BY id ASC LIMIT 200`,
        [cid]
      );
      return new Response(JSON.stringify({ ok: true, content_id: cid, items: rows }), { status: 200, headers: cors });
    }
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405, headers: cors });
    }
    const clientIp = getClientIp(request, ctx);
    const rl = checkRateLimit(`comments:${clientIp}`, { maxRequests: 5, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) {
      return new Response(JSON.stringify({ ok: false, error: 'Too many comments submitted. Try again later.' }), {
        status: 429,
        headers: { ...cors, 'Retry-After': String(rl.retryAfterSec) },
      });
    }
    try {
      const bounded = await readBoundedText(request, 8192);
      if (!bounded.ok) {
        return new Response(JSON.stringify({ ok: false, error: bounded.error }), { status: bounded.status || 413, headers: cors });
      }
      const data = JSON.parse(bounded.text);
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }), { status: 400, headers: cors });
      }
      if (
        (data.author_name !== undefined && data.author_name !== null && typeof data.author_name !== 'string') ||
        (data.author_email !== undefined && data.author_email !== null && typeof data.author_email !== 'string') ||
        (data.author_url !== undefined && data.author_url !== null && typeof data.author_url !== 'string') ||
        (data.body !== undefined && data.body !== null && typeof data.body !== 'string') ||
        (data.slug !== undefined && data.slug !== null && typeof data.slug !== 'string') ||
        (data.lang !== undefined && data.lang !== null && typeof data.lang !== 'string')
      ) {
        return new Response(JSON.stringify({ ok: false, error: 'Comment fields must be strings' }), { status: 400, headers: cors });
      }
      const resolved = await resolvePublishedPostId({
        rawContentId: data.content_id,
        rawSlug: data.slug,
        rawLang: data.lang,
      });
      if (resolved.error) {
        return new Response(JSON.stringify({ ok: false, error: resolved.error }), { status: resolved.status, headers: cors });
      }
      const cid = resolved.cid;
      let parentId = null;
      if (data.parent_id !== undefined && data.parent_id !== null && data.parent_id !== '') {
        if (typeof data.parent_id === 'boolean' || (typeof data.parent_id !== 'number' && typeof data.parent_id !== 'string')) {
          return new Response(JSON.stringify({ ok: false, error: 'Invalid parent_id' }), { status: 400, headers: cors });
        }
        const pid = Number(data.parent_id);
        if (!Number.isInteger(pid) || pid <= 0) {
          return new Response(JSON.stringify({ ok: false, error: 'Invalid parent_id' }), { status: 400, headers: cors });
        }
        const parentRow = await ctx.db.first(
          "SELECT id FROM comments WHERE id = ? AND content_id = ? AND status = 'approved'",
          [pid, cid]
        );
        if (!parentRow) {
          return new Response(JSON.stringify({ ok: false, error: 'Parent comment not found' }), { status: 400, headers: cors });
        }
        parentId = parentRow.id;
      }
      const authorName = String(data.author_name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (authorName.length < 2 || authorName.length > 80) {
        return new Response(JSON.stringify({ ok: false, error: 'Author name must be 2–80 characters' }), { status: 400, headers: cors });
      }
      const authorEmail = String(data.author_email || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase().slice(0, 160);
      if (authorEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authorEmail)) {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid author email' }), { status: 400, headers: cors });
      }
      let authorUrl = String(data.author_url || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 260);
      if (authorUrl) {
        try {
          const u = new URL(authorUrl);
          if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) {
            return new Response(JSON.stringify({ ok: false, error: 'Invalid author URL' }), { status: 400, headers: cors });
          }
          authorUrl = u.toString();
        } catch {
          return new Response(JSON.stringify({ ok: false, error: 'Invalid author URL' }), { status: 400, headers: cors });
        }
      }
      const bodyText = String(data.body || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
      if (bodyText.length < 3 || bodyText.length > 2000) {
        return new Response(JSON.stringify({ ok: false, error: 'Comment body must be 3–2000 characters' }), { status: 400, headers: cors });
      }
      const ipHash = await sha256Hex(`${ctx.secrets?.ipSalt || ''}:${clientIp}`);
      const ins = await ctx.db.run(
        `INSERT INTO comments (content_id, parent_id, author_name, author_email, author_url, body, status, ip_hash)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
        [cid, parentId, authorName, authorEmail, authorUrl, bodyText, ipHash]
      );
      try {
        await dispatchWebhooks(ctx, 'comment.created', {
          id: ins.lastRowId,
          content_id: cid,
          parent_id: parentId,
          author_name: authorName,
          status: 'pending',
        });
      } catch {}
      return new Response(JSON.stringify({ ok: true, id: ins.lastRowId, content_id: cid, status: 'pending' }), { status: 201, headers: cors });
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid request body' }), { status: 400, headers: cors });
    }
  }

  if (path === '/api/leads' || path === '/api/forms/submit') {
    const cors = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'X-Content-Type-Options': 'nosniff',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method === 'POST') {
      const clientIp = getClientIp(request, ctx);
      const rl = checkRateLimit(`leads:${clientIp}`, { maxRequests: 5, windowMs: 10 * 60 * 1000 });
      if (!rl.allowed) {
        return new Response(JSON.stringify({ ok: false, error: 'Too many submissions. Please try again later.' }), {
          status: 429,
          headers: { ...cors, 'Retry-After': String(rl.retryAfterSec) },
        });
      }
      const bounded = await readBoundedText(request, 32 * 1024);
      if (!bounded.ok) {
        return new Response(JSON.stringify({ ok: false, error: bounded.error }), { status: bounded.status || 413, headers: cors });
      }
      let data;
      try {
        data = JSON.parse(bounded.text);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON body' }), { status: 400, headers: cors });
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }), { status: 400, headers: cors });
      }
      // Honeypot anti-bot field (type-agnostic): silently accept without storing
      const hasHoneypotValue = (v) => {
        if (v === undefined || v === null || v === false) return false;
        if (typeof v === 'string') return v.trim().length > 0;
        if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
        return true;
      };
      if (hasHoneypotValue(data._gotcha) || hasHoneypotValue(data._hp) || hasHoneypotValue(data.website)) {
        return new Response(JSON.stringify({ ok: true, id: 0 }), { status: 201, headers: cors });
      }
      // Time-Trap enforcement (supports client-measured _elapsed_ms or server/client _ts when provided)
      if (data._elapsed_ms !== undefined && data._elapsed_ms !== null && data._elapsed_ms !== '') {
        const elapsedMs =
          typeof data._elapsed_ms === 'string' || typeof data._elapsed_ms === 'number' ? Number(data._elapsed_ms) : NaN;
        if (!Number.isFinite(elapsedMs) || elapsedMs < 1200) {
          return new Response(JSON.stringify({ ok: true, id: 0 }), { status: 201, headers: cors });
        }
      }
      if (data._ts !== undefined && data._ts !== null && data._ts !== '') {
        const rawTs = typeof data._ts === 'string' || typeof data._ts === 'number' ? String(data._ts).trim() : '';
        if (!/^\d{10,16}$/.test(rawTs)) {
          return new Response(JSON.stringify({ ok: true, id: 0 }), { status: 201, headers: cors });
        }
        const elapsed = Date.now() - Number(rawTs);
        if (elapsed >= 0 && elapsed < 1200) {
          return new Response(JSON.stringify({ ok: true, id: 0 }), { status: 201, headers: cors });
        }
      }
      const tsToken =
        (typeof data['cf-turnstile-response'] === 'string' ? data['cf-turnstile-response'] : '') ||
        (typeof data.turnstile_token === 'string' ? data.turnstile_token : '');
      const tsCheck = await verifyTurnstileToken(ctx, tsToken, clientIp);
      if (!tsCheck.ok) {
        return new Response(JSON.stringify({ ok: false, error: 'Anti-spam verification failed. Please retry.' }), {
          status: 400,
          headers: cors,
        });
      }
      const cleanLine = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
      const cleanBody = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '');
      const formName = cleanLine(data.form_name || 'contact', 60).toLowerCase().replace(/[^a-z0-9_-]/g, '-') || 'contact';
      const name = cleanLine(data.name || '', 120);
      const email = cleanLine(data.email || '', 160).toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return new Response(JSON.stringify({ ok: false, error: 'Valid email is required' }), { status: 400, headers: cors });
      }
      const subject = cleanLine(data.subject || '', 200);
      const message = cleanBody(data.message || '', 5000);
      if (message.length < 2) {
        return new Response(JSON.stringify({ ok: false, error: 'Message is required' }), { status: 400, headers: cors });
      }
      const pageUrl = cleanLine(data.page_url || '', 300);
      const leadLang = SUPPORTED_LANGS.includes(data.lang) ? data.lang : 'en';
      const ipHash = (await sha256Hex(`${ctx.secrets?.ipSalt || ''}:${clientIp}`)).slice(0, 16);
      const ins = await ctx.db.run(
        `INSERT INTO leads (form_name, name, email, subject, message, page_url, lang, status, ip_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?)`,
        [formName, name, email, subject, message, pageUrl, leadLang, ipHash]
      );
      try {
        await dispatchWebhooks(ctx, 'lead.created', {
          id: ins.lastRowId,
          form_name: formName,
          email,
          lang: leadLang,
        });
      } catch {}
      return new Response(JSON.stringify({ ok: true, id: ins.lastRowId }), { status: 201, headers: cors });
    }
    return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405, headers: cors });
  }

  // Public Dynamic Form Endpoints (Lot 8C — CORS * enabled)
  const formSubmitMatch = path.match(/^\/api\/forms\/([^/]+)\/submit$/);
  if (formSubmitMatch) {
    const formCors = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'X-Content-Type-Options': 'nosniff',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: formCors });
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405, headers: formCors });
    }
    let slug;
    try {
      slug = decodeURIComponent(formSubmitMatch[1]);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid form slug' }), { status: 400, headers: formCors });
    }
    const clientIp = getClientIp(request, ctx);
    const rl = checkRateLimit(`forms:${clientIp}`, { maxRequests: 5, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) {
      return new Response(JSON.stringify({ ok: false, error: 'Too many submissions. Please try again later.' }), {
        status: 429,
        headers: { ...formCors, 'Retry-After': String(rl.retryAfterSec) },
      });
    }
    const bounded = await readBoundedText(request, 64 * 1024);
    if (!bounded.ok) {
      return new Response(JSON.stringify({ ok: false, error: bounded.error }), { status: bounded.status || 413, headers: formCors });
    }
    let payload;
    try {
      payload = JSON.parse(bounded.text);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON body' }), { status: 400, headers: formCors });
    }
    const refererHeader = request.headers.get('Referer') || '';
    const originHeader = request.headers.get('Origin') || refererHeader;
    let normalizedPayload = payload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const explicitPageUrl =
        (Object.prototype.hasOwnProperty.call(payload, '_page_url') ? String(payload._page_url || '').trim() : '') ||
        (Object.prototype.hasOwnProperty.call(payload, 'page_url') ? String(payload.page_url || '').trim() : '') ||
        refererHeader;
      normalizedPayload = { ...payload, page_url: explicitPageUrl };
    }
    const res = await submitDynamicForm(ctx, {
      slug,
      payload: normalizedPayload,
      ip: clientIp,
      userAgent: request.headers.get('User-Agent') || '',
      origin: originHeader,
      dispatchEmails: true,
    });
    if (!res.ok) {
      return new Response(
        JSON.stringify({ ok: false, error: res.error || 'Submission failed', ...(res.errors ? { errors: res.errors } : {}) }),
        { status: res.status || 400, headers: formCors }
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        id: res.id,
        confirmation_type: res.confirmation_type,
        confirmation_message: res.confirmation_message,
        confirmation_redirect: res.confirmation_redirect,
      }),
      { status: 201, headers: formCors }
    );
  }

  const formSpecMatch = path.match(/^\/api\/forms\/([^/]+)$/);
  if (formSpecMatch) {
    const formCors = {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'X-Content-Type-Options': 'nosniff',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: formCors });
    if (request.method !== 'GET') {
      return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405, headers: formCors });
    }
    let slug;
    try {
      slug = decodeURIComponent(formSpecMatch[1]);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid form slug' }), { status: 400, headers: formCors });
    }
    const form = await getPublicFormSpec(ctx, slug);
    if (!form) {
      return new Response(JSON.stringify({ ok: false, error: 'Form not found' }), { status: 404, headers: formCors });
    }
    return new Response(JSON.stringify({ ok: true, form }), { status: 200, headers: formCors });
  }

  // DEMO_MODE 1-Click Sandbox Login (strictly disabled / 404 unless DEMO_MODE is active)
  if (path === '/demo' || path === '/api/demo/login') {
    if (!isDemoMode(ctx)) {
      return buildNotFoundResponse(isHttps, { request });
    }
    if (path === '/demo' && request.method !== 'GET') {
      const headers = new Headers({ Allow: 'GET' });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Method Not Allowed', { status: 405, headers });
    }
    if (path === '/api/demo/login') {
      if (request.method !== 'POST') {
        const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8', Allow: 'POST' });
        applySecurityHeaders(headers, { isHtml: false, isHttps });
        return new Response(JSON.stringify({ ok: false, error: 'Method Not Allowed' }), { status: 405, headers });
      }
      if (!isSameOriginRequest(request, url.origin)) {
        const headers = new Headers({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store',
        });
        applySecurityHeaders(headers, { isHtml: false, isHttps });
        return new Response(JSON.stringify({ ok: false, error: 'Cross-origin demo login rejected' }), { status: 403, headers });
      }
    }
    const clientIp = getClientIp(request, ctx);
    const demoRl = checkRateLimit(`demo-login:${clientIp}`, { maxRequests: 20, windowMs: 10 * 60 * 1000 });
    if (!demoRl.allowed) {
      const headers = new Headers({
        'Retry-After': String(demoRl.retryAfterSec),
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, no-store',
      });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Too Many Requests', { status: 429, headers });
    }
    const { user } = await ensureDemoReady(ctx);
    if (!user) {
      const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Demo sandbox unavailable', { status: 503, headers });
    }
    try {
      await ctx.db.run("UPDATE users SET last_login = datetime('now') WHERE id = ?", [user.id]);
    } catch {}
    const sessionCookie = await createSession(ctx, user.id, isHttps, {
      userAgent: request.headers.get('User-Agent') || '',
      ip: clientIp,
    });
    const headers = new Headers({
      Location: '/admin',
      'Set-Cookie': sessionCookie,
      'Cache-Control': 'private, no-store',
    });
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(null, { status: 302, headers });
  }

  if (path === '/mcp') return await handleMcpRequest(request, ctx);
  if (path.startsWith('/api/v1/')) return await handleHeadlessApi(request, ctx);
  if (path === '/wp-json' || path.startsWith('/wp-json/')) return await handleWpCompatApi(request, ctx);

  const { siteConfig, seoGlobal, customizerPublished } = await getAllSiteSettings(ctx);
  const activeLangs = getActiveContentLangs(siteConfig);
  const effectiveDefaultLang = getEffectiveDefaultLang(siteConfig, activeLangs);
  const customLoginCheck = normalizeAdminLoginPath(siteConfig.admin_login_path || '/admin/login');
  const customLoginPath = customLoginCheck.ok ? customLoginCheck.value : '/admin/login';
  const normLowerPath = (path.length > 1 ? path.replace(/\/+$/, '') : path).toLowerCase();

  // Admin & custom login routes MUST ALWAYS execute before redirect evaluation (prevents lockout & 307 hijack)
  const isCustomLoginRoute =
    normLowerPath === customLoginPath ||
    normLowerPath === `${customLoginPath}/2fa` ||
    normLowerPath === `${customLoginPath}/forgot-password` ||
    normLowerPath === `${customLoginPath}/reset-password` ||
    normLowerPath === `${customLoginPath}/magic-link` ||
    normLowerPath === `${customLoginPath}/passkey/options` ||
    normLowerPath === `${customLoginPath}/passkey/verify`;
  if (
    normLowerPath === '/admin' ||
    normLowerPath.startsWith('/admin/') ||
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path.startsWith('/api/admin/') ||
    isCustomLoginRoute
  ) {
    return await handleAdminRequest(request, ctx);
  }

  const seoPro = await getSeoProConfig(ctx);

  // WordPress-style Authenticated Numeric Preview: GET /preview/:id?lang=xx OR GET /?p=:id&preview=true&lang=xx
  const previewPathMatch = path.match(/^\/preview\/(\d+)$/);
  const isWpPreviewQuery = path === '/' && url.searchParams.get('preview') === 'true' && /^\d+$/.test(url.searchParams.get('p') || '');
  if ((previewPathMatch || isWpPreviewQuery) && (request.method === 'GET' || request.method === 'HEAD')) {
    const previewErrHeaders = (extra = {}) => {
      const h = new Headers({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        ...extra,
      });
      applySecurityHeaders(h, { isHtml: false, isHttps });
      h.set('X-Frame-Options', 'DENY');
      h.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      return h;
    };
    const previewId = Number(previewPathMatch ? previewPathMatch[1] : url.searchParams.get('p'));
    const viewer = await getAuthenticatedUser(request, ctx);
    if (!viewer) {
      return new Response('Unauthorized — Sign in to preview unpublished content.', {
        status: 401,
        headers: previewErrHeaders(),
      });
    }
    if (!['admin', 'editor', 'author'].includes(viewer.role)) {
      return new Response('Forbidden', {
        status: 403,
        headers: previewErrHeaders(),
      });
    }
    const contentRow = await ctx.db.first(
      `SELECT c.id, c.post_type, c.status, c.author_id, c.featured_media_id, c.template,
              m.storage_key AS featured_key, m.alt_text AS featured_alt
       FROM content c LEFT JOIN media m ON m.id = c.featured_media_id
       WHERE c.id = ? AND c.status != 'trash'`,
      [previewId]
    );
    if (viewer.role === 'author') {
      if (!contentRow || Number(contentRow.author_id) !== Number(viewer.id)) {
        return new Response('Forbidden', {
          status: 403,
          headers: previewErrHeaders(),
        });
      }
    } else if (!contentRow) {
      return new Response('Not Found', {
        status: 404,
        headers: previewErrHeaders(),
      });
    }
    const previewStaticRel = contentRow.post_type === 'page' ? parseStaticPageTemplate(contentRow.template) : null;
    const reqLang = url.searchParams.get('lang') || siteConfig.primary_author_lang || 'en';
    const previewLang = SUPPORTED_LANGS.includes(reqLang) ? reqLang : 'en';
    let trans = await ctx.db.first('SELECT * FROM content_translations WHERE content_id = ? AND lang = ?', [previewId, previewLang]);
    if (!trans) {
      trans = await ctx.db.first('SELECT * FROM content_translations WHERE content_id = ? ORDER BY id ASC LIMIT 1', [previewId]);
    }
    const effLang = trans?.lang && SUPPORTED_LANGS.includes(trans.lang) ? trans.lang : previewLang;
    const primaryCatRow =
      contentRow.post_type === 'post'
        ? await ctx.db
            .first(
              `SELECT tt.slug FROM content_terms ctr
               JOIN terms t ON t.id = ctr.term_id
               JOIN term_translations tt ON tt.term_id = t.id
               WHERE ctr.content_id = ? AND t.taxonomy = 'category'
               ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1`,
              [previewId, effLang]
            )
            .catch(() => null)
        : null;
    const previewSiteMode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
    const staticBlogCfg =
      previewSiteMode === 'static_host' ? await getSetting(ctx, 'static_blog_config').catch(() => null) : null;
    const effectivePreviewSiteConfig = adaptSiteConfigForRequestOrigin(siteConfig, url.origin);
    const previewTarget = resolveEntryPreviewTarget(effectivePreviewSiteConfig, {
      contentId: contentRow.id,
      postType: contentRow.post_type,
      status: contentRow.status,
      lang: effLang,
      slug: trans?.slug || '',
      categorySlug: primaryCatRow?.slug || '',
      staticPublicUrl: previewStaticRel ? relPathToPublicUrl(previewStaticRel) : '',
      hasStaticBlog: Boolean(staticBlogCfg?.blogDir),
    });
    if (!previewTarget.usesNativeTheme) {
      if (previewTarget.href) {
        const destCheck = validateRedirectDestination(previewTarget.href);
        if (destCheck.ok) {
          const redirHeaders = new Headers({
            Location: encodeLocationHeader(destCheck.value),
            'Cache-Control': 'private, no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          });
          applySecurityHeaders(redirHeaders, { isHtml: true, isHttps });
          return new Response(null, { status: 302, headers: redirHeaders });
        }
      }
      const editHref = `${contentRow.post_type === 'page' ? '/admin/pages/edit/' : '/admin/posts/edit/'}${contentRow.id}`;
      const modeLabel = previewSiteMode === 'headless' ? 'Headless Frontend' : 'Static Site Host';
      const noticeHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>External Frontend Preview</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#061311;color:#e4e4e7;font-family:system-ui,-apple-system,sans-serif;padding:1.5rem}.card{max-width:480px;background:#0b1f1b;border:1px solid #17302b;border-radius:14px;padding:1.75rem;box-shadow:0 20px 50px rgba(0,0,0,.35)}h1{margin:0 0 .5rem;font-size:1.15rem;color:#fff}p{margin:0 0 1rem;font-size:.9rem;line-height:1.55;color:#a1a1aa}.acts{display:flex;gap:.6rem;flex-wrap:wrap}a{display:inline-flex;align-items:center;padding:.5rem .9rem;border-radius:8px;text-decoration:none;font-size:.85rem;font-weight:600}.pri{background:#10b981;color:#052e16}.sec{background:#132a25;color:#e4e4e7;border:1px solid #1e3a34}</style></head><body><div class="card"><h1>Preview managed by your ${escapeHtml(modeLabel)}</h1><p>This site runs in <strong>${escapeHtml(modeLabel)}</strong> mode, so Vyplo's default built-in theme is disabled. Configure your <code>Frontend Site URL</code> or <code>Post URL Pattern</code> in Settings to open live previews directly on your real site.</p><div class="acts"><a class="pri" href="/admin/settings?tab=general#frontend-url">Open Site Settings</a><a class="sec" href="${escapeHtml(editHref)}">Back to Editor</a></div></div></body></html>`;
      const noticeHeaders = new Headers({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      applySecurityHeaders(noticeHeaders, { isHtml: true, isHttps });
      return new Response(noticeHtml, { status: 200, headers: noticeHeaders });
    }
    const mergedEntry = {
      id: contentRow.id,
      content_id: contentRow.id,
      post_type: contentRow.post_type,
      status: contentRow.status,
      featured_key: contentRow.featured_key,
      featured_alt: contentRow.featured_alt,
      title: trans?.title || `(Untitled #${contentRow.id})`,
      subtitle: trans?.subtitle || '',
      summary: trans?.summary || '',
      body_html: sanitizeHtml(preserveFormEmbedsForSanitize(trans?.body_html || '<p><em>Empty draft content.</em></p>')),
      slug: trans?.slug || String(contentRow.id),
    };
    const editBase = contentRow.post_type === 'page' ? '/admin/pages/edit/' : '/admin/posts/edit/';
    const layoutData = await loadPublicLayoutData(ctx, effLang);
    const rawPreviewBody = renderEntryPage({ entry: mergedEntry, lang: effLang, comments: [], isPreview: true, siteConfig });
    const previewForms = await resolveEmbeddedFormsHtml(ctx, rawPreviewBody, ctx.siteUrl);
    return renderHtmlDocument({
      lang: effLang,
      title: `[Preview] ${mergedEntry.title}`,
      description: mergedEntry.summary,
      canonicalUrl: `${ctx.siteUrl}/preview/${contentRow.id}?lang=${effLang}`,
      seoGlobal,
      seoPro,
      itemSeo: { robots_index: 0, robots_follow: 0, robots_noimageindex: 1 },
      siteConfig,
      customizer: customizerPublished,
      ...layoutData,
      previewBanner: {
        id: contentRow.id,
        statusLabel: String(contentRow.status || 'draft').toUpperCase(),
        editUrl: `${editBase}${contentRow.id}`,
      },
      includeTurnstile: previewForms.hasTurnstile,
      isHttps,
      bodyHtml: previewForms.html,
    });
  }

  const normReqPath = normalizeRedirectPath(path);
  let decodedNormPath = null;
  let invalidDecodedPath = false;
  if (normReqPath) {
    try {
      const dec = decodeURIComponent(normReqPath);
      if (dec !== normReqPath) {
        decodedNormPath = normalizeRedirectPath(dec);
        if (!decodedNormPath) invalidDecodedPath = true;
      }
    } catch {
      invalidDecodedPath = true;
    }
  }
  const customLoginNorm = (normalizeRedirectPath(customLoginPath) || '/admin/login').toLowerCase();
  const isBlockedRedirectPath = (candidatePath) => {
    if (!candidatePath) return true;
    const low = candidatePath.toLowerCase();
    return (
      BLOCKED_SOURCE_PREFIXES.some((prefix) => low === prefix || low.startsWith(`${prefix}/`)) ||
      low.startsWith('/sitemap-') ||
      BLOCKED_LANG_SUBROUTES_RE.test(low) ||
      low === customLoginNorm ||
      low.startsWith(`${customLoginNorm}/`)
    );
  };
  const isReservedForRedirect =
    !normReqPath ||
    invalidDecodedPath ||
    isBlockedRedirectPath(normReqPath) ||
    (decodedNormPath ? isBlockedRedirectPath(decodedNormPath) : false);

  let matchedRedirect = null;
  if (!isReservedForRedirect) {
    const canonicalEncodedPath = decodedNormPath
      ? decodedNormPath
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/')
      : null;
    const canonicalEncodedLower = canonicalEncodedPath
      ? canonicalEncodedPath.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())
      : null;
    const exactCandidates = [
      ...new Set([path, normReqPath, decodedNormPath, canonicalEncodedPath, canonicalEncodedLower].filter(Boolean)),
    ];
    const exactPh = exactCandidates.map(() => '?').join(',');
    const exactRow = await ctx.db.first(
      `SELECT id, to_path, status_code FROM redirects WHERE enabled = 1 AND match_type = 'exact' AND from_path IN (${exactPh}) LIMIT 1`,
      exactCandidates
    );
    if (exactRow) {
      const statusCode = Number(exactRow.status_code || 301);
      if (TERMINAL_STATUS_CODES.has(statusCode)) {
        matchedRedirect = { id: exactRow.id, to: '', status: statusCode };
      } else {
        const destCheck = validateRedirectDestination(exactRow.to_path);
        if (destCheck.ok) {
          matchedRedirect = { id: exactRow.id, to: destCheck.value, status: statusCode };
        }
      }
    } else {
      const patternRows = await ctx.db.all(
        "SELECT id, from_path, to_path, status_code FROM redirects WHERE enabled = 1 AND match_type = 'pattern' ORDER BY id ASC LIMIT 200"
      );
      for (const pr of patternRows) {
        const prStatus = Number(pr.status_code || 301);
        const r1 = matchRedirectPattern(pr.from_path, normReqPath, pr.to_path, prStatus);
        const resolved =
          r1 !== null
            ? r1
            : decodedNormPath
            ? matchRedirectPattern(pr.from_path, decodedNormPath, pr.to_path, prStatus)
            : null;
        if (resolved !== null) {
          matchedRedirect = { id: pr.id, to: resolved, status: prStatus };
          break;
        }
      }
    }
  }
  if (matchedRedirect) {
    try {
      await ctx.db.run("UPDATE redirects SET hit_count = hit_count + 1, last_hit_at = datetime('now') WHERE id = ?", [
        matchedRedirect.id,
      ]);
    } catch {}
    const statusCode = Number(matchedRedirect.status || 301);
    if (TERMINAL_STATUS_CODES.has(statusCode)) {
      return buildTerminalStatusResponse(statusCode, isHttps);
    }
    const code = [301, 302, 307, 308].includes(statusCode) ? statusCode : 301;
    const safeLocation = encodeLocationHeader(matchedRedirect.to);
    const headers = new Headers({ Location: safeLocation });
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(null, { status: code, headers });
  }

  // IndexNow Verification Key File (GET /{indexnow_key}.txt)
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    seoPro.indexnow_enabled &&
    seoPro.indexnow_key &&
    path === `/${seoPro.indexnow_key}.txt`
  ) {
    const headers = new Headers({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    });
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(seoPro.indexnow_key, { status: 200, headers });
  }

  const siteMode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  const isBuiltInFrontendEnabled = siteMode === 'fullstack';
  let cachedStaticBlogCfg = undefined;
  const loadStaticBlogCfg = async () => {
    if (cachedStaticBlogCfg === undefined) {
      cachedStaticBlogCfg =
        siteMode === 'static_host' ? await getSetting(ctx, 'static_blog_config').catch(() => null) : null;
    }
    return cachedStaticBlogCfg;
  };

  if (path === '/robots.txt') {
    const staticBlogCfg = await loadStaticBlogCfg();
    const frontendUrl = normalizeFrontendUrl(siteConfig?.frontend_url || '').value;
    const body = buildEffectiveRobotsTxt(seoGlobal.robots_txt, {
      allowIndexing: Boolean(seoGlobal.allow_indexing),
      aiCrawlers: seoPro.ai_crawlers,
      geoEnabled: seoPro.modules?.geo_llms !== false,
      siteUrl: ctx.siteUrl,
      isBuiltInFrontendEnabled,
      frontendUrl,
      staticBlogDir: staticBlogCfg?.blogDir || '',
    });
    const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' });
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(body, { status: 200, headers });
  }

  if (path === '/llms.txt' || path === '/vyplo-connect.md') {
    if (seoPro.modules?.geo_llms === false) {
      return buildNotFoundResponse(isHttps, { noindex: true, request });
    }
    const staticBlogCfg = await loadStaticBlogCfg();
    const staticBlogDir = String(staticBlogCfg?.blogDir || '').trim().replace(/^\/+|\/+$/g, '');
    const distSiteConfig = resolveDistributionSiteConfig(siteConfig, staticBlogCfg);
    const includePosts = seoPro.llms_include_posts !== false;
    const includePages = seoPro.llms_include_pages !== false;
    const includeCollections = seoPro.llms_include_collections !== false;

    const rawRecent =
      seoGlobal.allow_indexing && includePosts
        ? await ctx.db.all(
            `SELECT c.id, c.robots_meta_json, ct.lang, ct.slug, ct.title, ct.robots_index,
                    (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug
             FROM content_translations ct
             JOIN content c ON c.id = ct.content_id
             WHERE c.status = 'published' AND c.post_type = 'post' AND ct.robots_index = 1
             ORDER BY c.id DESC LIMIT 24`,
            [effectiveDefaultLang]
          )
        : [];
    const recent = rawRecent.filter((r) => !isEntryNoindexForDistribution(r, seoGlobal, seoPro)).slice(0, 12);

    const rawPages =
      seoGlobal.allow_indexing && includePages
        ? await ctx.db.all(
            `SELECT c.id, c.template, c.robots_meta_json, ct.lang, ct.slug, ct.title, ct.robots_index FROM content_translations ct
             JOIN content c ON c.id = ct.content_id
             WHERE c.status = 'published' AND c.post_type = 'page' AND ct.robots_index = 1
             ORDER BY c.id DESC LIMIT 30`
          )
        : [];
    const pages = rawPages.filter((p) => !isEntryNoindexForDistribution(p, seoGlobal, seoPro)).slice(0, 20);

    let collections = [];
    if (seoGlobal.allow_indexing && includeCollections) {
      try {
        collections = await ctx.db.all(
          'SELECT slug, name, description FROM content_types WHERE public_archive = 1 ORDER BY id ASC LIMIT 20'
        );
      } catch {
        collections = [];
      }
    }
    const langs = activeLangs.join(', ');
    const defaultLang = effectiveDefaultLang;
    const sampleEntry = recent.find((r) => r.lang === defaultLang) || recent[0];
    const sampleSlug = sampleEntry?.slug || 'my-post-slug';
    const mdLines = [
      `# ${siteConfig.site_name || 'Vyplo'} — Universal AI & Vibe-Coding Integration Guide`,
      '',
      ...(seoPro.llms_intro ? [seoPro.llms_intro, ''] : []),
      `> Live Vyplo CMS URL: ${ctx.siteUrl}`,
      `> Full AI Digest: ${ctx.siteUrl}/llms-full.txt`,
      `> Active Languages: ${langs} (default: ${defaultLang})`,
      `> OpenAPI 3.1 Schema: ${ctx.siteUrl}/api/v1/openapi.json`,
      `> Auto-Generated TypeScript Types: ${ctx.siteUrl}/api/v1/types.d.ts`,
      `> Remote MCP Endpoint: ${ctx.siteUrl}/mcp (Authorization: Bearer vy_YOUR_TOKEN)`,
      '',
      '## Option 1: Zero-Build Universal Embed (`GET /embed.js`, ~17 KB gzip — Posts, Collections, Forms, Comments & Click-to-Edit)',
      'Works on any static HTML, PHP, Lovable, Bolt, ChanTan, Astro, or Next.js page:',
      '```html',
      `<h1 data-vyplo="${sampleSlug}:title">Loading...</h1>`,
      `<div data-vyplo="${sampleSlug}:body_html"></div>`,
      `<div data-vyplo-list="posts" data-vyplo-limit="6" data-vyplo-lang="${defaultLang}">`,
      '  <template>',
      '    <article>',
      '      <img data-vyplo-field="featured_image" alt="">',
      '      <a data-vyplo-field="url"><h2 data-vyplo-field="title"></h2></a>',
      '      <p data-vyplo-field="summary"></p>',
      '    </article>',
      '  </template>',
      '</div>',
      '<!-- Dynamic Collection embed (e.g. portfolio, faq, directory) -->',
      '<div data-vyplo-collection="portfolio" data-vyplo-limit="6"><template><article><a data-vyplo-field="url"><h3 data-vyplo-field="title"></h3></a></article></template></div>',
      '<!-- Drop-in Comments thread & submission form (accepts post slug or numeric content_id) -->',
      `<div data-vyplo-comments="${sampleSlug}" data-vyplo-lang="${defaultLang}"></div>`,
      `<script src="${ctx.siteUrl}/embed.js" data-vyplo-site="${ctx.siteUrl}" data-vyplo-edit-btn="true" defer></script>`,
      '```',
      '',
      '## Option 2: Headless REST API v1 (Public Reads CORS `*`)',
      `- Site config, SEO, analytics & menus: \`GET ${ctx.siteUrl}/api/v1/site?lang=${defaultLang}\` (brand, menus, categories, \`seo.allow_indexing\`, \`seo.robots_meta\`, \`seo.robots_txt\`, \`seo.edge_headers\`, \`seo.indexnow_key\`, \`analytics\`, \`enable_internal_analytics\`, \`social_links\`, reading settings)`,
      `- List posts: \`GET ${ctx.siteUrl}/api/v1/posts?lang=${defaultLang}&limit=20\` (supports \`&category=<slug>\`, \`&format=blocks\`)`,
      `- Single post: \`GET ${ctx.siteUrl}/api/v1/posts/${sampleSlug}?lang=${defaultLang}&format=blocks\``,
      `- List pages: \`GET ${ctx.siteUrl}/api/v1/pages?lang=${defaultLang}&limit=20\``,
      `- Categories: \`GET ${ctx.siteUrl}/api/v1/categories?lang=${defaultLang}\``,
      `- Collections: \`GET ${ctx.siteUrl}/api/v1/collections/{slug}?expand=1\``,
      `- Redirects (301/302/410 rules): \`GET ${ctx.siteUrl}/api/v1/redirects\``,
      `- Comments (public read & submit): \`GET/POST ${ctx.siteUrl}/api/comments\` (\`?content_id=\` or \`?slug=\` + optional \`&lang=\`, or drop-in \`<div data-vyplo-comments="slug-or-id"></div>\`)`,
      `- Cookieless internal analytics: \`POST ${ctx.siteUrl}/api/v1/events/pageview\` (privacy-first pageview telemetry when \`enable_internal_analytics\` is enabled)`,
      `- 404 Monitor reporting: \`POST ${ctx.siteUrl}/api/v1/events/not-found\` (reports missing frontend routes to Vyplo's 404 Monitor)`,
      `- TypeScript types: \`GET ${ctx.siteUrl}/api/v1/types.d.ts\` (or \`npx vyplo types\`)`,
      `- Git Schema Sync: \`GET/PUT ${ctx.siteUrl}/api/v1/schema\` (or \`npx vyplo schema pull|push\`)`,
      `- Media list: \`GET ${ctx.siteUrl}/api/v1/media?limit=20\``,
      '- Authenticated writes (`Authorization: Bearer vy_...` stored in server/project secrets only):',
      '  `POST/PATCH/DELETE /api/v1/posts`, `POST/PATCH/DELETE /api/v1/pages`, `POST /api/v1/media`, `GET/PATCH /api/v1/settings`',
      '',
      '### Write Payloads & Headless Rules (For Lovable, Bolt, ChanTan, Cursor, Claude Code)',
      '- **Response Envelope (CRITICAL):** ALL `/api/v1/*` endpoints return `{ "ok": true, "data": [...] }` (lists) or `{ "ok": true, "data": { ... } }` (single post/page/media/site). **ALWAYS unwrap `json.data`** (never run `Array.isArray(json)` on the outer response object).',
      `- **\`POST ${ctx.siteUrl}/api/v1/pages\`** (JSON): \`{"title":"About","slug":"about","lang":"${defaultLang}","status":"published","body_html":"<p>...</p>"}\``,
      `- **\`POST ${ctx.siteUrl}/api/v1/media\`** (prefer \`multipart/form-data\` field \`file\`; or JSON \`{"url":"https://...","alt_text":"..."}\` for public HTTPS URLs) -> returns \`{ "ok": true, "data": { "id": 5, "url": "..." } }\``,
      `- **\`POST ${ctx.siteUrl}/api/v1/posts\`** (JSON): \`{"title":"...","slug":"...","lang":"${defaultLang}","status":"published","summary":"...","body_html":"<p>...</p>","featured_media_id":5}\``,
      '- **Exact Response Fields (`GET /api/v1/posts`, `GET /api/v1/pages`):** `id`, `slug`, `lang`, `title`, `subtitle`, `summary`, `body_html`, `featured_image` (full URL string or `null` — note: field is `featured_image`, NOT `featured_image_url`), `featured_media_id`, `published_at`, `url`.',
      `- **Always Pass \`?lang=<code_lang>\` & Live Fetching:** Pass \`?lang=${defaultLang}\` (or \`?lang=fr\`, etc.) on \`/api/v1/posts\`, \`/api/v1/pages\`, \`/api/v1/categories\`, and \`/api/v1/posts/{slug}\`, fetch with \`cache: "no-store"\` (in Next.js App Router also add \`export const dynamic = "force-dynamic"\`), and never mask CMS updates with hardcoded fallback articles/pages.`,
      `- **Full Headless Parity (SEO, Redirects, Comments & Telemetry):** Hydrate global SEO (\`seo.allow_indexing\`, \`seo.robots_meta\`, \`seo.robots_txt\`, \`seo.edge_headers\`, \`seo.indexnow_key\`), \`analytics\`, and \`enable_internal_analytics\` from \`GET /api/v1/site?lang=${defaultLang}\`; enforce \`GET /api/v1/redirects\` in middleware; wire \`GET/POST /api/comments\` (or \`<div data-vyplo-comments="slug-or-id"></div>\`); and post hits to \`POST /api/v1/events/pageview\` and 404s to \`POST /api/v1/events/not-found\`.`,
      `- **Single-URL Admin Shortcut:** Add a \`/admin\` redirect (or reverse-proxy \`/admin*\`, \`/api/*\`, \`/media/*\`, \`/embed.js\`) to \`${ctx.siteUrl}/admin\` so site owners can open their CMS directly from \`YOUR_SITE/admin\`.`,
      '',
    ];
    if (includePosts) {
      const postLines = !seoGlobal.allow_indexing
        ? ['- Indexing is currently disabled for this site.']
        : recent.length
        ? recent.map((r) => {
            const fullUrl = resolveDistributionEntryUrl(ctx, distSiteConfig, r, 'post', staticBlogDir);
            return fullUrl
              ? `- [${r.lang}] \`${r.slug}\` — ${r.title} (${fullUrl})`
              : `- [${r.lang}] \`${r.slug}\` — ${r.title}`;
          })
        : ['- No published posts yet. Create one in /admin/posts/new.'];
      mdLines.push('## Published Slugs Available Right Now', ...postLines, '');
    }
    if (includePages && pages.length) {
      mdLines.push(
        '## Published Pages',
        ...pages.map((p) => {
          const fullUrl = resolveDistributionEntryUrl(ctx, distSiteConfig, p, 'page', staticBlogDir);
          return fullUrl
            ? `- [${p.lang}] \`${p.slug}\` — ${p.title} (${fullUrl})`
            : `- [${p.lang}] \`${p.slug}\` — ${p.title}`;
        }),
        ''
      );
    }
    if (includeCollections && collections.length) {
      mdLines.push(
        '## Public Collections',
        ...collections.map((col) => {
          const colUrl = isBuiltInFrontendEnabled
            ? `${ctx.siteUrl}${buildPublicPath(siteConfig, defaultLang, `c/${encodeURIComponent(col.slug)}`)}`
            : `\`GET ${ctx.siteUrl}/api/v1/collections/${encodeURIComponent(col.slug)}?expand=1\``;
          return `- \`${col.slug}\` — ${col.name}${col.description ? `: ${col.description}` : ''} (${colUrl})`;
        }),
        ''
      );
    }
    const md = mdLines.join('\n');
    const headers = new Headers({
      'Content-Type': path.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': seoGlobal.allow_indexing ? 'public, max-age=60, s-maxage=300' : 'no-store',
    });
    if (url.searchParams.get('download') === '1') {
      headers.set('Content-Disposition', 'attachment; filename="vyplo-connect.md"');
    }
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(md, { status: 200, headers });
  }

  if (path === '/llms-full.txt') {
    if (seoPro.modules?.geo_llms === false) {
      return buildNotFoundResponse(isHttps, { noindex: true, request });
    }
    const llmsFullIp = getClientIp(request, ctx);
    const llmsFullRl = checkRateLimit(`llms-full:${llmsFullIp}`, { maxRequests: 20, windowMs: 60 * 1000 });
    if (!llmsFullRl.allowed) {
      const headers = new Headers({
        'Content-Type': 'text/plain; charset=utf-8',
        'Retry-After': String(llmsFullRl.retryAfterSec),
      });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Too Many Requests', { status: 429, headers });
    }

    const staticBlogCfg = await loadStaticBlogCfg();
    const staticBlogDir = String(staticBlogCfg?.blogDir || '').trim().replace(/^\/+|\/+$/g, '');
    const distSiteConfig = resolveDistributionSiteConfig(siteConfig, staticBlogCfg);

    const MAX_LLMS_FULL_BYTES = 120 * 1024;
    const encoder = new TextEncoder();
    const TRUNC_MARKER = '\n\n<!-- Truncated at 120KB limit -->\n';
    const TRUNC_BYTES = encoder.encode(TRUNC_MARKER).byteLength;
    const chunks = [];
    let totalBytes = 0;
    let truncated = false;

    const appendChunk = (text) => {
      if (truncated || !text) return false;
      const b = encoder.encode(text).byteLength;
      if (totalBytes + b <= MAX_LLMS_FULL_BYTES - TRUNC_BYTES) {
        chunks.push(text);
        totalBytes += b;
        return true;
      }
      const avail = MAX_LLMS_FULL_BYTES - TRUNC_BYTES - totalBytes;
      if (avail > 256) {
        let slice = text.slice(0, avail);
        while (slice.length > 0 && encoder.encode(slice).byteLength > avail) {
          slice = slice.slice(0, Math.floor(slice.length * 0.85));
        }
        if (slice) {
          chunks.push(slice);
          totalBytes += encoder.encode(slice).byteLength;
        }
      }
      truncated = true;
      return false;
    };

    const langs = activeLangs.join(', ');
    const defaultLang = effectiveDefaultLang;
    appendChunk(`# ${siteConfig.site_name || 'Vyplo'} — Full Knowledge Digest\n\n`);
    if (seoPro.llms_intro) {
      appendChunk(`${seoPro.llms_intro}\n\n`);
    }
    appendChunk(
      `> Site URL: ${ctx.siteUrl}\n` +
        `> Summary Index: ${ctx.siteUrl}/llms.txt\n` +
        `> Active Languages: ${langs} (default: ${defaultLang})\n\n`
    );

    if (!seoGlobal.allow_indexing) {
      appendChunk('Indexing is currently disabled for this site.\n');
    } else {
      if (seoPro.llms_include_posts !== false && !truncated) {
        const posts = (
          await ctx.db.all(
            `SELECT c.id, c.robots_meta_json, ct.lang, ct.slug, ct.title, ct.summary, ct.body_text, ct.body_html, ct.robots_index, c.published_at, c.updated_at,
                    (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug
             FROM content_translations ct
             JOIN content c ON c.id = ct.content_id
             WHERE c.status = 'published' AND c.post_type = 'post' AND ct.robots_index = 1
             ORDER BY c.id DESC LIMIT 50`,
            [defaultLang]
          )
        ).filter((r) => !isEntryNoindexForDistribution(r, seoGlobal, seoPro));
        if (posts.length && appendChunk('## Published Posts\n\n')) {
          for (const r of posts) {
            const plainBody = (r.body_text && String(r.body_text).trim()) || stripHtmlToPlain(r.body_html);
            const dateStr = String(r.updated_at || r.published_at || '').slice(0, 10);
            const entryUrl = resolveDistributionEntryUrl(ctx, distSiteConfig, r, 'post', staticBlogDir);
            const entryMd =
              `### ${r.title || r.slug}\n` +
              (entryUrl ? `- URL: ${entryUrl}\n` : `- Slug: \`${r.slug}\`\n`) +
              `- Language: ${r.lang}\n` +
              (dateStr ? `- Updated: ${dateStr}\n` : '') +
              (r.summary ? `- Summary: ${r.summary}\n` : '') +
              `\n${plainBody}\n\n---\n\n`;
            if (!appendChunk(entryMd)) break;
          }
        }
      }

      if (seoPro.llms_include_pages !== false && !truncated) {
        const pages = (
          await ctx.db.all(
            `SELECT c.id, c.template, c.robots_meta_json, ct.lang, ct.slug, ct.title, ct.summary, ct.body_text, ct.body_html, ct.robots_index, c.published_at, c.updated_at
             FROM content_translations ct
             JOIN content c ON c.id = ct.content_id
             WHERE c.status = 'published' AND c.post_type = 'page' AND ct.robots_index = 1
             ORDER BY c.id DESC LIMIT 30`
          )
        ).filter((p) => !isEntryNoindexForDistribution(p, seoGlobal, seoPro));
        if (pages.length && appendChunk('## Published Pages\n\n')) {
          for (const p of pages) {
            const plainBody = (p.body_text && String(p.body_text).trim()) || stripHtmlToPlain(p.body_html);
            const dateStr = String(p.updated_at || p.published_at || '').slice(0, 10);
            const entryUrl = resolveDistributionEntryUrl(ctx, distSiteConfig, p, 'page', staticBlogDir);
            const entryMd =
              `### ${p.title || p.slug}\n` +
              (entryUrl ? `- URL: ${entryUrl}\n` : `- Slug: \`${p.slug}\`\n`) +
              `- Language: ${p.lang}\n` +
              (dateStr ? `- Updated: ${dateStr}\n` : '') +
              (p.summary ? `- Summary: ${p.summary}\n` : '') +
              `\n${plainBody}\n\n---\n\n`;
            if (!appendChunk(entryMd)) break;
          }
        }
      }

      if (seoPro.llms_include_collections !== false && !truncated) {
        try {
          const cols = await ctx.db.all(
            'SELECT id, slug, name, description FROM content_types WHERE public_archive = 1 ORDER BY id ASC LIMIT 20'
          );
          if (cols.length && appendChunk('## Public Collections\n\n')) {
            for (const col of cols) {
              const colArchiveLine = isBuiltInFrontendEnabled
                ? `- Archive: ${ctx.siteUrl}${buildPublicPath(siteConfig, defaultLang, `c/${encodeURIComponent(col.slug)}`)}\n`
                : `- API Endpoint: \`GET ${ctx.siteUrl}/api/v1/collections/${encodeURIComponent(col.slug)}?expand=1\`\n`;
              const colHeader =
                `### ${col.name} (\`${col.slug}\`)\n` +
                colArchiveLine +
                (col.description ? `- Description: ${col.description}\n` : '') +
                '\n';
              if (!appendChunk(colHeader)) break;
              const items = await ctx.db.all(
                "SELECT slug, title, published_at, created_at FROM collection_items WHERE type_id = ? AND status = 'published' ORDER BY id DESC LIMIT 20",
                [col.id]
              );
              for (const it of items) {
                const line = isBuiltInFrontendEnabled
                  ? `- ${it.title} — ${ctx.siteUrl}${buildPublicPath(siteConfig, defaultLang, `c/${encodeURIComponent(col.slug)}/${encodeURIComponent(it.slug)}`)}\n`
                  : `- ${it.title} (\`${it.slug}\`)\n`;
                if (!appendChunk(line)) break;
              }
              if (!appendChunk('\n')) break;
            }
          }
        } catch {}
      }
    }

    if (truncated) chunks.push(TRUNC_MARKER);
    const headers = new Headers({
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300',
    });
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(chunks.join(''), { status: 200, headers });
  }

  // RSS 2.0 Feed Routes: /rss.xml, /feed.xml, /feed, and /{lang}/rss.xml, /{lang}/feed.xml, /{lang}/feed
  const langRssMatch = path.match(/^\/([a-z]{2})\/(?:rss\.xml|feed\.xml|feed)\/?$/i);
  const isRootRss = /^\/(?:rss\.xml|feed\.xml|feed)\/?$/i.test(path);
  if ((isRootRss || (langRssMatch && SUPPORTED_LANGS.includes(langRssMatch[1].toLowerCase()))) && (request.method === 'GET' || request.method === 'HEAD')) {
    const staticBlogCfg = await loadStaticBlogCfg();
    const staticBlogDir = String(staticBlogCfg?.blogDir || '').trim().replace(/^\/+|\/+$/g, '');
    const distSiteConfig = resolveDistributionSiteConfig(siteConfig, staticBlogCfg);
    const cleanFrontendUrl = normalizeFrontendUrl(siteConfig?.frontend_url || '').value;
    const hasPostPattern = Boolean(normalizeUrlPattern(siteConfig?.post_url_pattern || '').value);

    let feedLang = effectiveDefaultLang;
    if (langRssMatch) {
      if (!isBuiltInFrontendEnabled) {
        return buildNotFoundResponse(isHttps, { noindex: true, request });
      }
      feedLang = langRssMatch[1].toLowerCase();
    } else {
      const canServeRootRss =
        isBuiltInFrontendEnabled ||
        (siteMode === 'headless' && Boolean(cleanFrontendUrl)) ||
        (siteMode === 'static_host' && (Boolean(staticBlogDir) || hasPostPattern));
      if (!canServeRootRss) {
        return buildNotFoundResponse(isHttps, { noindex: true, request });
      }
    }

    const feedSelfUrl = `${ctx.siteUrl}${path}`;
    const channelLink =
      siteMode === 'headless' && cleanFrontendUrl
        ? cleanFrontendUrl
        : isBuiltInFrontendEnabled
        ? `${ctx.siteUrl}${buildPublicPath(siteConfig, feedLang, '')}`
        : staticBlogDir
        ? `${ctx.siteUrl}/${staticBlogDir}/`
        : ctx.siteUrl;
    const siteName = siteConfig.site_name || 'Vyplo';
    const siteDesc = siteConfig.tagline || `${siteName} RSS Feed`;

    const feedItems = [];
    if (seoGlobal.allow_indexing) {
      const candidatePosts = await ctx.db.all(
        `SELECT c.id, c.post_type, c.published_at, c.updated_at, c.created_at, c.robots_meta_json,
                ct.lang, ct.slug, ct.title, ct.summary, ct.canonical_url, ct.robots_index,
                (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug
         FROM content_translations ct
         JOIN content c ON c.id = ct.content_id
         WHERE c.status = 'published' AND c.post_type = 'post' AND ct.lang = ? AND ct.robots_index = 1
         ORDER BY COALESCE(NULLIF(c.published_at, ''), c.created_at) DESC, c.id DESC
         LIMIT 50`,
        [feedLang, feedLang]
      );
      for (const row of candidatePosts) {
        if (feedItems.length >= 25) break;
        if (isEntryNoindexForDistribution(row, seoGlobal, seoPro)) continue;
        const itemUrl = resolveDistributionEntryUrl(ctx, distSiteConfig, row, 'post', staticBlogDir);
        if (!itemUrl || isCanonicallyHostedElsewhere(row.canonical_url, itemUrl, ctx.siteUrl)) continue;
        const rawDate = row.published_at || row.updated_at || row.created_at || '';
        const normIso = rawDate ? (String(rawDate).includes('T') ? String(rawDate) : `${String(rawDate).replace(' ', 'T')}Z`) : '';
        const parsedDate = normIso ? new Date(normIso) : null;
        const pubDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toUTCString() : '';
        feedItems.push({
          title: row.title || row.slug,
          link: itemUrl,
          guid: itemUrl,
          description: row.summary || '',
          pubDate,
        });
      }
    }

    const escXmlText = (v) =>
      escapeHtml(String(v || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ''));
    const lastBuildDate = feedItems[0]?.pubDate ? `<lastBuildDate>${escXmlText(feedItems[0].pubDate)}</lastBuildDate>` : '';
    const itemsXml = feedItems
      .map(
        (it) =>
          `<item><title>${escXmlText(it.title)}</title><link>${escXmlText(it.link)}</link><guid isPermaLink="true">${escXmlText(it.guid)}</guid>${it.pubDate ? `<pubDate>${escXmlText(it.pubDate)}</pubDate>` : ''}${it.description ? `<description>${escXmlText(it.description)}</description>` : ''}</item>`
      )
      .join('');
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${escXmlText(siteName)}</title><link>${escXmlText(channelLink)}</link><description>${escXmlText(siteDesc)}</description><language>${escXmlText(feedLang)}</language><atom:link href="${escXmlText(feedSelfUrl)}" rel="self" type="application/rss+xml"/>${lastBuildDate}${itemsXml}</channel></rss>`;
    const headers = new Headers({
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': seoGlobal.allow_indexing ? 'public, max-age=300' : 'no-store',
    });
    if (!seoGlobal.allow_indexing) {
      headers.set('X-Robots-Tag', 'noindex, nofollow');
    }
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(request.method === 'HEAD' ? null : rssXml, { status: 200, headers });
  }

  if (path === '/sitemap.xml') {
    if (!isBuiltInFrontendEnabled || seoPro.modules?.sitemaps === false) {
      return buildNotFoundResponse(isHttps, { noindex: true, request });
    }
    const xml = seoGlobal.allow_indexing
      ? `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${activeLangs.map((l) => `<sitemap><loc>${escapeHtml(`${ctx.siteUrl}/sitemap-${l}.xml`)}</loc></sitemap>`).join('')}</sitemapindex>`
      : '<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></sitemapindex>';
    const headers = new Headers({
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': seoGlobal.allow_indexing ? 'public, max-age=60, s-maxage=300' : 'no-store',
    });
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(xml, { status: 200, headers });
  }

  const sitemapMatch = path.match(/^\/sitemap-([a-z]{2})\.xml$/);
  if (sitemapMatch && SUPPORTED_LANGS.includes(sitemapMatch[1])) {
    if (!isBuiltInFrontendEnabled || seoPro.modules?.sitemaps === false) {
      return buildNotFoundResponse(isHttps, { noindex: true, request });
    }
    const lang = sitemapMatch[1];
    if (!seoGlobal.allow_indexing) {
      const headers = new Headers({
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml"></urlset>', {
        status: 200,
        headers,
      });
    }

    const activeLangSet = new Set(activeLangs);
    const rootUrlsForSitemap = isRootUrlMode(siteConfig);
    const renderAltLinks = (alts) => {
      if (!Array.isArray(alts) || alts.length < 2) return '';
      const seen = new Set();
      const ordered = [];
      for (const l of SUPPORTED_LANGS) {
        const hit = alts.find((a) => a.lang === l);
        if (hit && hit.url && !seen.has(hit.lang)) {
          seen.add(hit.lang);
          ordered.push(hit);
        }
      }
      if (ordered.length < 2) return '';
      const xDef = ordered.find((a) => a.lang === effectiveDefaultLang) || ordered[0];
      return (
        ordered
          .map((a) => `<xhtml:link rel="alternate" hreflang="${escapeHtml(a.lang)}" href="${escapeHtml(a.url)}"/>`)
          .join('') +
        (xDef ? `<xhtml:link rel="alternate" hreflang="x-default" href="${escapeHtml(xDef.url)}"/>` : '')
      );
    };

    const urlBlocks = [];
    const seenLocs = new Set();
    const pushUrlBlock = (loc, { lastmod = '', alts = [] } = {}) => {
      if (!loc || seenLocs.has(loc)) return;
      seenLocs.add(loc);
      const lm = lastmod ? `<lastmod>${escapeHtml(String(lastmod).slice(0, 10))}</lastmod>` : '';
      const altXml = renderAltLinks(alts);
      urlBlocks.push(`<url><loc>${escapeHtml(loc)}</loc>${lm}${altXml}</url>`);
    };

    // 1. Homepage (for active languages)
    if (activeLangSet.has(lang) && seoPro.global_robots?.index !== false) {
      const homeLoc = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, '')}`;
      const homeAlts =
        !rootUrlsForSitemap && activeLangs.length >= 2
          ? activeLangs.map((l) => ({ lang: l, url: `${ctx.siteUrl}${buildPublicPath(siteConfig, l, '')}` }))
          : [];
      pushUrlBlock(homeLoc, { alts: homeAlts });
    }

    // 2. Published Indexable Posts & Pages (custom URL patterns, static pages, robots_meta_json & hreflang alternates)
    const rows = await ctx.db.all(
      `SELECT c.id, c.post_type, c.template, c.robots_meta_json, ct.lang, ct.slug, ct.canonical_url, ct.robots_index, ct.updated_at,
              (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug
       FROM content_translations ct
       JOIN content c ON c.id = ct.content_id
       WHERE ct.lang = ? AND c.status = 'published' AND ct.robots_index = 1
       ORDER BY ct.updated_at DESC LIMIT 2000`,
      [lang, lang]
    );
    const altsByContentId = new Map();
    if (!rootUrlsForSitemap && activeLangs.length >= 2 && rows.length > 0) {
      const contentIds = [...new Set(rows.map((r) => Number(r.id)).filter(Boolean))];
      for (let i = 0; i < contentIds.length; i += 80) {
        const chunk = contentIds.slice(i, i + 80);
        const ph = chunk.map(() => '?').join(',');
        const trRows = await ctx.db.all(
          `SELECT ct.content_id, ct.lang, ct.slug, ct.robots_index, c.post_type, c.template, c.robots_meta_json,
                  (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ct.lang THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug
           FROM content_translations ct
           JOIN content c ON c.id = ct.content_id
           WHERE ct.content_id IN (${ph}) AND c.status = 'published' AND ct.robots_index = 1`,
          chunk
        );
        for (const tr of trRows) {
          if (!activeLangSet.has(tr.lang) || !tr.slug) continue;
          if (isEntryNoindexForDistribution(tr, seoGlobal, seoPro)) continue;
          const trUrl = resolveDistributionEntryUrl(ctx, siteConfig, tr, tr.post_type, '');
          if (!trUrl) continue;
          if (!altsByContentId.has(tr.content_id)) altsByContentId.set(tr.content_id, []);
          altsByContentId.get(tr.content_id).push({ lang: tr.lang, url: trUrl });
        }
      }
    }
    for (const r of rows) {
      if (isEntryNoindexForDistribution(r, seoGlobal, seoPro)) continue;
      const entryLoc = resolveDistributionEntryUrl(ctx, siteConfig, r, r.post_type, '');
      if (!entryLoc || isCanonicallyHostedElsewhere(r.canonical_url, entryLoc, ctx.siteUrl)) continue;
      pushUrlBlock(entryLoc, {
        lastmod: r.updated_at || '',
        alts: altsByContentId.get(r.id) || [],
      });
    }

    // 3. Non-empty Category & Tag Archives (+ hreflang alternates)
    if (seoPro.global_robots?.index !== false) {
      try {
        const termRows = await ctx.db.all(
          `SELECT t.id AS term_id, t.taxonomy, tt.lang, tt.slug
           FROM terms t
           JOIN term_translations tt ON tt.term_id = t.id
           WHERE tt.lang = ? AND t.taxonomy IN ('category', 'tag')
             AND EXISTS (
               SELECT 1 FROM content_terms ctr
               JOIN content c ON c.id = ctr.content_id
               JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = tt.lang
               WHERE ctr.term_id = t.id AND c.status = 'published' AND c.post_type = 'post' AND ct.robots_index = 1
             )
           ORDER BY t.id ASC LIMIT 500`,
          [lang]
        );
        const termAltsMap = new Map();
        if (!rootUrlsForSitemap && activeLangs.length >= 2 && termRows.length > 0) {
          const termIds = [...new Set(termRows.map((tr) => Number(tr.term_id)).filter(Boolean))];
          for (let i = 0; i < termIds.length; i += 80) {
            const chunk = termIds.slice(i, i + 80);
            const ph = chunk.map(() => '?').join(',');
            const trAlts = await ctx.db.all(
              `SELECT t.id AS term_id, t.taxonomy, tt.lang, tt.slug
               FROM terms t
               JOIN term_translations tt ON tt.term_id = t.id
               WHERE t.id IN (${ph})
                 AND EXISTS (
                   SELECT 1 FROM content_terms ctr
                   JOIN content c ON c.id = ctr.content_id
                   JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = tt.lang
                   WHERE ctr.term_id = t.id AND c.status = 'published' AND c.post_type = 'post' AND ct.robots_index = 1
                 )`,
              chunk
            );
            for (const ta of trAlts) {
              if (!activeLangSet.has(ta.lang) || !ta.slug) continue;
              const altLoc = `${ctx.siteUrl}${buildPublicPath(siteConfig, ta.lang, `${ta.taxonomy}/${encodeURIComponent(ta.slug)}`)}`;
              if (!termAltsMap.has(ta.term_id)) termAltsMap.set(ta.term_id, []);
              termAltsMap.get(ta.term_id).push({ lang: ta.lang, url: altLoc });
            }
          }
        }
        for (const tr of termRows) {
          const termLoc = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, `${tr.taxonomy}/${encodeURIComponent(tr.slug)}`)}`;
          pushUrlBlock(termLoc, { alts: termAltsMap.get(tr.term_id) || [] });
        }
      } catch {}
    }

    // 4. Public Collections Archives & Published Items
    if (activeLangSet.has(lang) && seoPro.global_robots?.index !== false) {
      try {
        const publicCols = await ctx.db.all(
          'SELECT id, slug FROM content_types WHERE public_archive = 1 ORDER BY id ASC LIMIT 50'
        );
        for (const col of publicCols) {
          const colItems = await ctx.db.all(
            "SELECT slug, updated_at, published_at, created_at FROM collection_items WHERE type_id = ? AND status = 'published' ORDER BY id DESC LIMIT 500",
            [col.id]
          );
          if (colItems.length === 0 && seoPro.noindex_empty_archives !== false) continue;
          const colSubPath = `c/${encodeURIComponent(col.slug)}`;
          const colLoc = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, colSubPath)}`;
          const colAlts =
            !rootUrlsForSitemap && activeLangs.length >= 2
              ? activeLangs.map((l) => ({ lang: l, url: `${ctx.siteUrl}${buildPublicPath(siteConfig, l, colSubPath)}` }))
              : [];
          pushUrlBlock(colLoc, { alts: colAlts });
          for (const it of colItems) {
            const itSubPath = `c/${encodeURIComponent(col.slug)}/${encodeURIComponent(it.slug)}`;
            const itLoc = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, itSubPath)}`;
            const itAlts =
              !rootUrlsForSitemap && activeLangs.length >= 2
                ? activeLangs.map((l) => ({ lang: l, url: `${ctx.siteUrl}${buildPublicPath(siteConfig, l, itSubPath)}` }))
                : [];
            pushUrlBlock(itLoc, {
              lastmod: it.updated_at || it.published_at || it.created_at || '',
              alts: itAlts,
            });
          }
        }
      } catch {}
    }

    // 5. Active Standalone Forms (canonical single-URL per form on primary language sitemap)
    if (lang === effectiveDefaultLang && seoPro.global_robots?.index !== false) {
      try {
        const activeForms = await ctx.db.all('SELECT slug, updated_at FROM forms WHERE is_active = 1 ORDER BY id ASC LIMIT 200');
        for (const f of activeForms) {
          if (!f.slug) continue;
          pushUrlBlock(`${ctx.siteUrl}/forms/${encodeURIComponent(f.slug)}`, { lastmod: f.updated_at || '' });
        }
      } catch {}
    }

    const headers = new Headers({
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=60, s-maxage=300',
    });
    applySecurityHeaders(headers, { isHtml: false, isHttps });
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${urlBlocks.join('')}</urlset>`,
      { status: 200, headers }
    );
  }

  // Standalone Public Form Page: GET /forms/:slug (supports ?preview=1 for authenticated editors/admins)
  const standaloneFormMatch = path.match(/^\/forms\/([a-z0-9_-]+)\/?$/i);
  if (standaloneFormMatch && (request.method === 'GET' || request.method === 'HEAD')) {
    const formSlug = standaloneFormMatch[1].toLowerCase();
    const wantsFormPreview = url.searchParams.get('preview') === '1';
    let isFormPreview = false;
    let formSpec = null;
    if (wantsFormPreview) {
      const viewer = await getAuthenticatedUser(request, ctx);
      if (viewer && ['admin', 'editor'].includes(viewer.role)) {
        isFormPreview = true;
        const rawForm = await getFormBySlug(ctx, formSlug);
        if (rawForm) {
          const tsPublic = await getTurnstilePublicConfig(ctx).catch(() => ({ enabled: false, site_key: '' }));
          formSpec = {
            id: rawForm.id,
            slug: rawForm.slug,
            title: rawForm.title,
            fields: Array.isArray(rawForm.fields) ? rawForm.fields : [],
            submit_label: rawForm.submit_label || 'Submit',
            confirmation_type: rawForm.confirmation_type || 'message',
            is_active: Number(rawForm.is_active) === 1,
            ...(tsPublic.enabled && tsPublic.site_key ? { turnstile_site_key: tsPublic.site_key } : {}),
          };
        }
      }
    }
    if (!formSpec) {
      formSpec = await getPublicFormSpec(ctx, formSlug);
    }
    if (!formSpec) {
      await recordNotFound(ctx, request, path, seoPro, customLoginPath);
      return buildNotFoundResponse(isHttps, { request });
    }
    const reqLang = url.searchParams.get('lang') || '';
    const formLang = SUPPORTED_LANGS.includes(reqLang)
      ? reqLang
      : detectLanguage(request, effectiveDefaultLang, activeLangs);
    const formLayoutData = await loadPublicLayoutData(ctx, formLang);
    const formHtml = renderPublicFormHtml(formSpec, {
      siteUrl: ctx.siteUrl,
      turnstileSiteKey: formSpec.turnstile_site_key || '',
    });
    const standaloneBody = `<section class="vp-form-standalone-wrap">
  <div class="vp-form-standalone-card">
    <header class="vp-form-standalone-head">
      <h1 class="vp-form-standalone-title">${escapeHtml(formSpec.title)}</h1>
    </header>
    ${formHtml}
  </div>
</section>`;
    const cleanFrontendUrl = normalizeFrontendUrl(siteConfig?.frontend_url || '').value;
    const formHomeUrl = isBuiltInFrontendEnabled
      ? `${ctx.siteUrl}${buildPublicPath(siteConfig, formLang, '')}`
      : cleanFrontendUrl || ctx.siteUrl;
    const formSearchUrl = isBuiltInFrontendEnabled
      ? `${ctx.siteUrl}${buildPublicPath(siteConfig, formLang, 'search')}`
      : '';
    const formCanonical = `${ctx.siteUrl}/forms/${encodeURIComponent(formSpec.slug)}`;
    const formEditUrl = formSpec.id ? `/admin/forms?id=${encodeURIComponent(formSpec.id)}` : '/admin/forms';
    const formJsonLd =
      seoPro.modules?.schema === false
        ? null
        : buildPageGraphJsonLd({
            pageType: 'ContactPage',
            siteUrl: ctx.siteUrl,
            siteName: siteConfig.site_name || 'Vyplo',
            siteLogo: siteConfig.site_logo || '',
            homeUrl: formHomeUrl,
            searchUrl: formSearchUrl,
            lang: formLang,
            url: formCanonical,
            title: formSpec.title,
            description: siteConfig.tagline || formSpec.title,
            breadcrumbs: [
              { name: siteConfig.site_name || 'Vyplo', item: formHomeUrl },
              { name: formSpec.title, item: formCanonical },
            ],
            seoPro,
            siteConfig,
          });
    const docResponse = renderHtmlDocument({
      lang: formLang,
      title: formSpec.title,
      description: siteConfig.tagline || formSpec.title,
      canonicalUrl: formCanonical,
      seoGlobal,
      seoPro,
      ...(isFormPreview ? { itemSeo: { robots_index: 0, robots_follow: 0, robots_noimageindex: 1 } } : {}),
      siteConfig,
      customizer: customizerPublished,
      jsonLd: formJsonLd,
      ...formLayoutData,
      previewBanner: isFormPreview
        ? {
            customText:
              formSpec.is_active === false
                ? 'Form Preview Mode (Paused — public submissions are disabled)'
                : 'Form Preview Mode — submissions test live',
            editUrl: formEditUrl,
            editLabel: '← Back to Forms',
          }
        : null,
      includeTurnstile: Boolean(formSpec.turnstile_site_key),
      isHttps,
      bodyHtml: standaloneBody,
    });
    return isFormPreview ? docResponse : withEdgeHeaders(docResponse, path, seoPro, { isHttps });
  }

  const rootUrls = isRootUrlMode(siteConfig);

  if (path === '/') {
    if (!isBuiltInFrontendEnabled) {
      if (customLoginPath !== '/admin/login') {
        const authUser = await getAuthenticatedUser(request, ctx);
        if (!authUser) {
          const fuCheck = normalizeFrontendUrl(siteConfig?.frontend_url || '');
          if (fuCheck.ok && fuCheck.value) {
            const headers = new Headers({
              Location: encodeLocationHeader(fuCheck.value),
              'Cache-Control': 'private, no-store',
              'X-Robots-Tag': 'noindex, nofollow',
            });
            applySecurityHeaders(headers, { isHtml: false, isHttps });
            headers.set('X-Frame-Options', 'DENY');
            return new Response(null, { status: 302, headers });
          }
          return buildNotFoundResponse(isHttps, { noindex: true, request });
        }
      }
      const headers = new Headers({
        Location: '/admin',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      headers.set('X-Frame-Options', 'DENY');
      return new Response(null, { status: 302, headers });
    }
    if (!rootUrls) {
      const lang = detectLanguage(request, effectiveDefaultLang, activeLangs);
      const headers = new Headers({ Location: `/${lang}/` });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      headers.set('X-Frame-Options', 'DENY');
      return new Response(null, { status: 302, headers });
    }
  }

  if (!isBuiltInFrontendEnabled) {
    if (seoPro.modules?.monitor_404 !== false) {
      await recordNotFound(ctx, request, path, seoPro, customLoginPath);
    }
    return buildNotFoundResponse(isHttps, { noindex: true, request });
  }

  const rawSegments = path.split('/').filter(Boolean);
  let segments = rawSegments;
  let lang = segments[0];

  if (rootUrls) {
    if (rawSegments.length === 0) {
      lang = effectiveDefaultLang;
      segments = [effectiveDefaultLang];
    } else if (rawSegments[0] === effectiveDefaultLang) {
      const stripped = rawSegments.slice(1).join('/');
      const qs = url.search || '';
      const headers = new Headers({ Location: encodeLocationHeader(`/${stripped}${qs}`) });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response(null, { status: 301, headers });
    } else if (!SUPPORTED_LANGS.includes(rawSegments[0])) {
      lang = effectiveDefaultLang;
      segments = [effectiveDefaultLang, ...rawSegments];
    }
  }

  if (!SUPPORTED_LANGS.includes(lang)) {
    await recordNotFound(ctx, request, path, seoPro, customLoginPath);
    return buildNotFoundResponse(isHttps, { request });
  }

  const activeCustomizer = customizerPublished;
  const layoutData = await loadPublicLayoutData(ctx, lang);
  const trackPublicView = (viewPath) => {
    if (!siteConfig?.enable_internal_analytics) return;
    const p = recordPageView(ctx, request, { path: viewPath, lang });
    if (ctx.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
      ctx.executionCtx.waitUntil(p);
    }
  };

  if (segments.length === 1) {
    const homePath = buildPublicPath(siteConfig, lang, '');
    trackPublicView(homePath);
    const entries = await ctx.db.all(
      `SELECT c.id, ct.slug, ct.title, ct.summary, m.storage_key AS featured_key, m.alt_text AS featured_alt
       FROM content c
       JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN media m ON m.id = c.featured_media_id
       WHERE c.status = 'published' AND c.post_type = 'post' ORDER BY c.id DESC LIMIT 12`,
      [lang]
    );
    const homeUrl = `${ctx.siteUrl}${homePath}`;
    const homeSearchUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, 'search')}`;
    const homeJsonLd =
      seoPro.modules?.schema === false
        ? null
        : buildPageGraphJsonLd({
            pageType: 'WebPage',
            siteUrl: ctx.siteUrl,
            siteName: siteConfig.site_name || 'Vyplo',
            siteLogo: siteConfig.site_logo || '',
            homeUrl,
            searchUrl: homeSearchUrl,
            lang,
            url: homeUrl,
            title: siteConfig.site_name || 'Vyplo',
            description: siteConfig.tagline || '',
            breadcrumbs: [{ name: siteConfig.site_name || 'Vyplo', item: homeUrl }],
            seoPro,
            siteConfig,
          });
    return withEdgeHeaders(
      renderHtmlDocument({
        lang,
        title: siteConfig.site_name,
        description: siteConfig.tagline,
        canonicalUrl: homeUrl,
        alternates: activeLangs.map((l) => ({ lang: l, url: `${ctx.siteUrl}${buildPublicPath(siteConfig, l, '')}` })),
        seoGlobal,
        seoPro,
        siteConfig,
        customizer: activeCustomizer,
        jsonLd: homeJsonLd,
        ...layoutData,
        isHttps,
        bodyHtml: renderHomePage({
          lang,
          siteConfig,
          customTexts: activeCustomizer.texts || {},
          entries,
        }),
      }),
      path,
      seoPro,
      { isHttps }
    );
  }

  if (segments.length === 2 && segments[1] === 'search') {
    const searchIp = getClientIp(request, ctx);
    const searchRl = checkRateLimit(`search:${searchIp}`, { maxRequests: 30, windowMs: 60 * 1000 });
    if (!searchRl.allowed) {
      const headers = new Headers({
        'Retry-After': String(searchRl.retryAfterSec),
        'Content-Type': 'text/plain; charset=utf-8',
      });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Too Many Requests', { status: 429, headers });
    }
    const rawQ = url.searchParams.get('q') || '';
    const { cleaned, ftsQuery, hasCjk, hasArabic } = buildSafeFtsQuery(rawQ);
    const perPage = 12;
    const rawPage = Number(url.searchParams.get('page'));
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(1000, Math.trunc(rawPage)) : 1;
    const offset = (page - 1) * perPage;

    let results = [];
    let total = 0;

    let needLikeFallback = false;
    if (ftsQuery) {
      try {
        const countRow = await ctx.db.first(
          `SELECT COUNT(*) AS n
           FROM content_fts
           JOIN content_translations ct ON ct.id = content_fts.rowid
           JOIN content c ON c.id = ct.content_id
           WHERE c.status = 'published' AND ct.lang = ? AND content_fts MATCH ?`,
          [lang, ftsQuery]
        );
        total = Number(countRow?.n || 0);
        if (total > 0) {
          results = await ctx.db.all(
            `SELECT c.id, ct.slug, ct.title, ct.summary,
                    substr(ct.body_text, 1, 200) AS excerpt,
                    m.storage_key AS featured_key, m.alt_text AS featured_alt
             FROM content_fts
             JOIN content_translations ct ON ct.id = content_fts.rowid
             JOIN content c ON c.id = ct.content_id
             LEFT JOIN media m ON m.id = c.featured_media_id
             WHERE c.status = 'published' AND ct.lang = ? AND content_fts MATCH ?
             ORDER BY bm25(content_fts), c.id DESC
             LIMIT ? OFFSET ?`,
            [lang, ftsQuery, perPage, offset]
          );
        } else if (hasCjk || hasArabic) {
          needLikeFallback = true;
        }
      } catch (ftsErr) {
        console.error('[Vyplo search] content_fts MATCH error, falling back to LIKE:', ftsErr?.message || ftsErr);
        needLikeFallback = true;
      }
    }

    if (needLikeFallback && cleaned) {
      // Normalized substring fallback (strips diacritics & punctuation, requires safe minimum length)
      const fallbackNeedle = cleaned
        .replace(/\p{Mn}+/gu, '')
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const hasIdeograph = /[\u3040-\u30ff\u3400-\u9fff]/.test(fallbackNeedle);
      if (fallbackNeedle.length >= 2 || (hasIdeograph && fallbackNeedle.length >= 1)) {
        const likePat = `%${escapeLikePattern(fallbackNeedle)}%`;
        const likeCount = await ctx.db.first(
          `SELECT COUNT(*) AS n
           FROM content_translations ct
           JOIN content c ON c.id = ct.content_id
           WHERE c.status = 'published' AND ct.lang = ?
             AND (ct.title LIKE ? ESCAPE '\\' OR ct.subtitle LIKE ? ESCAPE '\\' OR ct.summary LIKE ? ESCAPE '\\' OR ct.body_text LIKE ? ESCAPE '\\')`,
          [lang, likePat, likePat, likePat, likePat]
        );
        total = Number(likeCount?.n || 0);
        if (total > 0) {
          results = await ctx.db.all(
            `SELECT c.id, ct.slug, ct.title, ct.summary,
                    substr(ct.body_text, 1, 200) AS excerpt,
                    m.storage_key AS featured_key, m.alt_text AS featured_alt
             FROM content_translations ct
             JOIN content c ON c.id = ct.content_id
             LEFT JOIN media m ON m.id = c.featured_media_id
             WHERE c.status = 'published' AND ct.lang = ?
               AND (ct.title LIKE ? ESCAPE '\\' OR ct.subtitle LIKE ? ESCAPE '\\' OR ct.summary LIKE ? ESCAPE '\\' OR ct.body_text LIKE ? ESCAPE '\\')
             ORDER BY c.id DESC
             LIMIT ? OFFSET ?`,
            [lang, likePat, likePat, likePat, likePat, perPage, offset]
          );
        }
      }
    }

    const totalPages = Math.max(1, Math.ceil(total / perPage));
    const searchHomeUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, '')}`;
    const searchCanonical = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, 'search')}`;
    const searchJsonLd =
      seoPro.modules?.schema === false
        ? null
        : buildPageGraphJsonLd({
            pageType: 'SearchResultsPage',
            siteUrl: ctx.siteUrl,
            siteName: siteConfig.site_name || 'Vyplo',
            siteLogo: siteConfig.site_logo || '',
            homeUrl: searchHomeUrl,
            searchUrl: searchCanonical,
            lang,
            url: searchCanonical,
            title: cleaned ? `${cleaned} — ${siteConfig.site_name}` : `Search — ${siteConfig.site_name}`,
            description: siteConfig.tagline || '',
            breadcrumbs: [
              { name: siteConfig.site_name || 'Vyplo', item: searchHomeUrl },
              { name: cleaned || 'Search', item: searchCanonical },
            ],
            seoPro,
            siteConfig,
          });
    return withEdgeHeaders(
      renderHtmlDocument({
        lang,
        title: cleaned ? `${cleaned} — ${siteConfig.site_name}` : siteConfig.site_name,
        description: siteConfig.tagline,
        canonicalUrl: searchCanonical,
        seoGlobal,
        seoPro,
        itemSeo: { robots_index: 0, robots_follow: 1, robots_noimageindex: 0 },
        siteConfig,
        customizer: activeCustomizer,
        jsonLd: searchJsonLd,
        ...layoutData,
        isHttps,
        bodyHtml: renderSearchPage({ lang, query: cleaned, results, total, page, totalPages, siteConfig }),
      }),
      path,
      seoPro,
      { isHttps }
    );
  }

  if (segments.length === 3 && (segments[1] === 'category' || segments[1] === 'tag')) {
    const taxonomy = segments[1];
    let termSlug;
    try {
      termSlug = decodeURIComponent(segments[2]);
    } catch {
      const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Bad Request', { status: 400, headers });
    }
    const term = await ctx.db.first(
      `SELECT t.id, tt.name, tt.slug, tt.description
       FROM terms t
       JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
       WHERE t.taxonomy = ? AND tt.slug = ?`,
      [lang, taxonomy, termSlug]
    );
    if (!term) {
      await recordNotFound(ctx, request, path, seoPro, customLoginPath);
      return buildNotFoundResponse(isHttps, { request });
    }
    const entries = await ctx.db.all(
      `SELECT c.id, ct.slug, ct.title, ct.summary, m.storage_key AS featured_key, m.alt_text AS featured_alt
       FROM content c
       JOIN content_terms ctr ON ctr.content_id = c.id AND ctr.term_id = ?
       JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN media m ON m.id = c.featured_media_id
       WHERE c.status = 'published' AND c.post_type = 'post'
       ORDER BY c.id DESC LIMIT 24`,
      [term.id, lang]
    );
    const forceNoindex = entries.length === 0 && seoPro.noindex_empty_archives !== false;
    const activeLangSet = new Set(activeLangs);
    const termAlts =
      !forceNoindex && !rootUrls && activeLangs.length >= 2
        ? (
            await ctx.db
              .all('SELECT lang, slug FROM term_translations WHERE term_id = ?', [term.id])
              .catch(() => [])
          )
            .filter((r) => activeLangSet.has(r.lang) && r.slug)
            .map((r) => ({
              lang: r.lang,
              url: `${ctx.siteUrl}${buildPublicPath(siteConfig, r.lang, `${taxonomy}/${encodeURIComponent(r.slug)}`)}`,
            }))
        : [];
    const termHomeUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, '')}`;
    const termSearchUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, 'search')}`;
    const termCanonical = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, `${taxonomy}/${encodeURIComponent(term.slug)}`)}`;
    const termJsonLd =
      seoPro.modules?.schema === false
        ? null
        : buildPageGraphJsonLd({
            pageType: 'CollectionPage',
            siteUrl: ctx.siteUrl,
            siteName: siteConfig.site_name || 'Vyplo',
            siteLogo: siteConfig.site_logo || '',
            homeUrl: termHomeUrl,
            searchUrl: termSearchUrl,
            lang,
            url: termCanonical,
            title: `${term.name} — ${siteConfig.site_name}`,
            description: term.description || siteConfig.tagline || '',
            breadcrumbs: [
              { name: siteConfig.site_name || 'Vyplo', item: termHomeUrl },
              { name: term.name, item: termCanonical },
            ],
            seoPro,
            siteConfig,
          });
    return withEdgeHeaders(
      renderHtmlDocument({
        lang,
        title: `${term.name} — ${siteConfig.site_name}`,
        description: term.description || siteConfig.tagline,
        canonicalUrl: termCanonical,
        alternates: termAlts,
        seoGlobal,
        seoPro,
        forceNoindex,
        ...(forceNoindex ? { itemSeo: { robots_index: 0, robots_follow: 1, robots_noimageindex: 0 } } : {}),
        siteConfig,
        customizer: activeCustomizer,
        jsonLd: termJsonLd,
        ...layoutData,
        isHttps,
        bodyHtml: renderHomePage({
          lang,
          siteConfig: { ...siteConfig, site_name: term.name, tagline: term.description || siteConfig.tagline },
          customTexts: { [`hero_title_${lang}`]: term.name, [`hero_subtitle_${lang}`]: term.description || siteConfig.tagline },
          entries,
        }),
      }),
      path,
      seoPro,
      { isHttps }
    );
  }

  if (segments.length === 3 && segments[1] === 'c') {
    const typeSlug = segments[2].toLowerCase();
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ? AND public_archive = 1', [typeSlug]);
    if (!ct) {
      await recordNotFound(ctx, request, path, seoPro, customLoginPath);
      return buildNotFoundResponse(isHttps, { request });
    }
    const items = await ctx.db.all(
      `SELECT id, slug, title, published_at, created_at
       FROM collection_items WHERE type_id = ? AND status = 'published'
       ORDER BY id DESC LIMIT 50`,
      [ct.id]
    );
    const listHtml = `<section style="max-width:860px;margin:2rem auto;padding:0 1.25rem;">
      <h1>${escapeHtml(ct.name)}</h1>
      ${ct.description ? `<p style="opacity:0.8;">${escapeHtml(ct.description)}</p>` : ''}
      ${
        items.length
          ? `<div style="display:grid;gap:0.9rem;margin-top:1.25rem;">${items
              .map(
                (it) => `<article style="padding:1rem;border:1px solid rgba(128,128,128,0.22);border-radius:10px;">
            <h2 style="margin:0 0 0.25rem;font-size:1.15rem;"><a href="${escapeHtml(buildPublicPath(siteConfig, lang, `c/${encodeURIComponent(ct.slug)}/${encodeURIComponent(it.slug)}`))}">${escapeHtml(it.title)}</a></h2>
            <small style="opacity:0.7;">${escapeHtml(String(it.published_at || it.created_at || '').slice(0, 10))}</small>
          </article>`
              )
              .join('')}</div>`
          : '<p style="opacity:0.7;">No published items yet.</p>'
      }
    </section>`;
    const forceNoindex = items.length === 0 && seoPro.noindex_empty_archives !== false;
    const colSubPath = `c/${encodeURIComponent(ct.slug)}`;
    const colAlts =
      !forceNoindex && !rootUrls && activeLangs.length >= 2
        ? activeLangs.map((l) => ({ lang: l, url: `${ctx.siteUrl}${buildPublicPath(siteConfig, l, colSubPath)}` }))
        : [];
    const colHomeUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, '')}`;
    const colSearchUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, 'search')}`;
    const colCanonical = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, colSubPath)}`;
    const colJsonLd =
      seoPro.modules?.schema === false
        ? null
        : buildPageGraphJsonLd({
            pageType: 'CollectionPage',
            siteUrl: ctx.siteUrl,
            siteName: siteConfig.site_name || 'Vyplo',
            siteLogo: siteConfig.site_logo || '',
            homeUrl: colHomeUrl,
            searchUrl: colSearchUrl,
            lang,
            url: colCanonical,
            title: ct.name,
            description: ct.description || siteConfig.tagline || '',
            breadcrumbs: [
              { name: siteConfig.site_name || 'Vyplo', item: colHomeUrl },
              { name: ct.name, item: colCanonical },
            ],
            seoPro,
            siteConfig,
          });
    return withEdgeHeaders(
      renderHtmlDocument({
        lang,
        title: ct.name,
        description: ct.description || siteConfig.tagline,
        canonicalUrl: colCanonical,
        alternates: colAlts,
        seoGlobal,
        seoPro,
        forceNoindex,
        ...(forceNoindex ? { itemSeo: { robots_index: 0, robots_follow: 1, robots_noimageindex: 0 } } : {}),
        siteConfig,
        customizer: activeCustomizer,
        jsonLd: colJsonLd,
        ...layoutData,
        isHttps,
        bodyHtml: listHtml,
      }),
      path,
      seoPro,
      { isHttps }
    );
  }

  if (segments.length === 4 && segments[1] === 'c') {
    const typeSlug = segments[2].toLowerCase();
    let itemSlug;
    try {
      itemSlug = decodeURIComponent(segments[3]);
    } catch {
      const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Bad Request', { status: 400, headers });
    }
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ? AND public_archive = 1', [typeSlug]);
    if (!ct) {
      await recordNotFound(ctx, request, path, seoPro, customLoginPath);
      return buildNotFoundResponse(isHttps, { request });
    }
    const item = await ctx.db.first(
      "SELECT * FROM collection_items WHERE type_id = ? AND slug = ? AND status = 'published'",
      [ct.id, itemSlug]
    );
    if (!item) {
      await recordNotFound(ctx, request, path, seoPro, customLoginPath);
      return buildNotFoundResponse(isHttps, { request });
    }
    const fields = parseFieldsJson(ct.fields_json);
    const data = parseItemDataJson(item.data_json);
    const fieldsHtml = fields
      .map((f) => {
        const val = Object.hasOwn(data, f.key) ? data[f.key] : '';
        if (val === '' || val === null || val === undefined) return '';
        if (f.type === 'richtext') {
          return `<div style="margin-top:1.25rem;"><h3>${escapeHtml(f.label)}</h3><div>${sanitizeHtml(String(val))}</div></div>`;
        }
        if (f.type === 'url') {
          const uCheck = validateCollectionUrl(String(val));
          if (!uCheck.ok || !uCheck.value) {
            return `<div style="margin:0.5rem 0;"><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(String(val))}</div>`;
          }
          return `<div style="margin:0.5rem 0;"><strong>${escapeHtml(f.label)}:</strong> <a href="${escapeHtml(uCheck.value)}" rel="noopener noreferrer">${escapeHtml(uCheck.value)}</a></div>`;
        }
        if (f.type === 'boolean') {
          return `<div style="margin:0.5rem 0;"><strong>${escapeHtml(f.label)}:</strong> ${val ? 'Yes' : 'No'}</div>`;
        }
        if (f.type === 'tags' && Array.isArray(val)) {
          return `<div style="margin:0.5rem 0;"><strong>${escapeHtml(f.label)}:</strong> ${val.map((t) => `<span style="display:inline-block;padding:0.15rem 0.5rem;margin-inline-end:0.35rem;border:1px solid var(--border);border-radius:999px;font-size:0.85rem;">${escapeHtml(String(t))}</span>`).join('')}</div>`;
        }
        if (f.type === 'repeater' && Array.isArray(val)) {
          const rowsHtml = val.map((r) => `<li>${Object.entries(r || {}).map(([k, v]) => `<strong>${escapeHtml(k)}:</strong> ${escapeHtml(String(v ?? ''))}`).join(' · ')}</li>`).join('');
          return `<div style="margin:0.75rem 0;"><strong>${escapeHtml(f.label)}:</strong><ul>${rowsHtml}</ul></div>`;
        }
        if (f.type === 'json' || f.type === 'relation') {
          const txt = typeof val === 'object' ? JSON.stringify(val) : String(val);
          return `<div style="margin:0.5rem 0;"><strong>${escapeHtml(f.label)}:</strong> <code>${escapeHtml(txt)}</code></div>`;
        }
        return `<div style="margin:0.5rem 0;"><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(String(val))}</div>`;
      })
      .join('');
    const colBackHref = buildPublicPath(siteConfig, lang, `c/${encodeURIComponent(ct.slug)}`);
    const detailHtml = `<article style="max-width:860px;margin:2rem auto;padding:0 1.25rem;">
      <p><a href="${escapeHtml(colBackHref)}">← ${escapeHtml(ct.name)}</a></p>
      <h1>${escapeHtml(item.title)}</h1>
      ${fieldsHtml}
    </article>`;
    const itemSubPath = `c/${encodeURIComponent(ct.slug)}/${encodeURIComponent(item.slug)}`;
    trackPublicView(buildPublicPath(siteConfig, lang, itemSubPath));
    const itemHomeUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, '')}`;
    const itemSearchUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, 'search')}`;
    const itemArchiveUrl = `${ctx.siteUrl}${colBackHref}`;
    const itemCanonical = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, itemSubPath)}`;
    const itemAlts =
      !rootUrls && activeLangs.length >= 2
        ? activeLangs.map((l) => ({ lang: l, url: `${ctx.siteUrl}${buildPublicPath(siteConfig, l, itemSubPath)}` }))
        : [];
    const itemJsonLd =
      seoPro.modules?.schema === false
        ? null
        : buildPageGraphJsonLd({
            pageType: 'ItemPage',
            siteUrl: ctx.siteUrl,
            siteName: siteConfig.site_name || 'Vyplo',
            siteLogo: siteConfig.site_logo || '',
            homeUrl: itemHomeUrl,
            searchUrl: itemSearchUrl,
            lang,
            url: itemCanonical,
            title: `${item.title} — ${ct.name}`,
            description: ct.description || siteConfig.tagline || '',
            breadcrumbs: [
              { name: siteConfig.site_name || 'Vyplo', item: itemHomeUrl },
              { name: ct.name, item: itemArchiveUrl },
              { name: item.title, item: itemCanonical },
            ],
            seoPro,
            siteConfig,
          });
    return withEdgeHeaders(
      renderHtmlDocument({
        lang,
        title: `${item.title} — ${ct.name}`,
        description: ct.description || siteConfig.tagline,
        canonicalUrl: itemCanonical,
        alternates: itemAlts,
        seoGlobal,
        seoPro,
        siteConfig,
        customizer: activeCustomizer,
        jsonLd: itemJsonLd,
        ...layoutData,
        isHttps,
        bodyHtml: detailHtml,
      }),
      path,
      seoPro,
      { isHttps }
    );
  }

  if (segments.length === 2) {
    let slug;
    try {
      slug = decodeURIComponent(segments[1]);
    } catch {
      const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8' });
      applySecurityHeaders(headers, { isHtml: false, isHttps });
      return new Response('Bad Request', { status: 400, headers });
    }
    let entry;
    try {
      entry = await ctx.db.first(
        `SELECT c.id, c.post_type, c.published_at, c.updated_at, c.inline_redirect_json, c.robots_meta_json, c.is_pillar,
                ct.*, m.storage_key AS featured_key, m.alt_text AS featured_alt,
                COALESCE(NULLIF(u.display_name, ''), u.username, '') AS author_name,
                u.website AS author_url
         FROM content_translations ct
         JOIN content c ON c.id = ct.content_id
         LEFT JOIN media m ON m.id = c.featured_media_id
         LEFT JOIN users u ON u.id = c.author_id
         WHERE ct.lang = ? AND ct.slug = ? AND c.status = 'published'`,
        [lang, slug]
      );
    } catch {
      entry = await ctx.db.first(
        `SELECT c.id, c.post_type, c.published_at, c.updated_at, ct.*, m.storage_key AS featured_key, m.alt_text AS featured_alt,
                COALESCE(NULLIF(u.display_name, ''), u.username, '') AS author_name
         FROM content_translations ct
         JOIN content c ON c.id = ct.content_id
         LEFT JOIN media m ON m.id = c.featured_media_id
         LEFT JOIN users u ON u.id = c.author_id
         WHERE ct.lang = ? AND ct.slug = ? AND c.status = 'published'`,
        [lang, slug]
      );
    }
    if (!entry) {
      await recordNotFound(ctx, request, path, seoPro, customLoginPath);
      return buildNotFoundResponse(isHttps, { request });
    }
    // Inline Content Redirect (301/302/307/308 or 410/451)
    if (entry.inline_redirect_json) {
      let ir = null;
      try {
        ir =
          typeof entry.inline_redirect_json === 'string'
            ? JSON.parse(entry.inline_redirect_json)
            : entry.inline_redirect_json;
      } catch {
        ir = null;
      }
      if (ir && typeof ir === 'object' && ir.enabled) {
        const irCode = Number(ir.status_code ?? ir.status ?? 301);
        if (TERMINAL_STATUS_CODES.has(irCode)) {
          return buildTerminalStatusResponse(irCode, isHttps);
        }
        if ([301, 302, 307, 308].includes(irCode)) {
          const destRaw = ir.to_path || ir.url || ir.destination || '';
          const destCheck = validateRedirectDestination(destRaw);
          if (destCheck.ok) {
            const normDest =
              destCheck.value.startsWith('/') && !destCheck.value.includes('?')
                ? normalizeRedirectPath(destCheck.value)
                : null;
            if (!normDest || normDest !== normReqPath) {
              const headers = new Headers({ Location: encodeLocationHeader(destCheck.value) });
              applySecurityHeaders(headers, { isHtml: false, isHttps });
              return new Response(null, { status: irCode, headers });
            }
          }
        }
      }
    }
    const entryPublicPath = buildPublicPath(siteConfig, lang, encodeURIComponent(entry.slug));
    trackPublicView(entryPublicPath);
    const comments =
      entry.post_type === 'post'
        ? await ctx.db.all(
            `SELECT id, author_name, author_url, body, created_at
             FROM comments WHERE content_id = ? AND status = 'approved' ORDER BY id ASC LIMIT 200`,
            [entry.content_id]
          )
        : [];
    const defaultCanonicalUrl = `${ctx.siteUrl}${entryPublicPath}`;
    const rawCanon = String(entry.canonical_url || '').trim();
    let canonicalUrl = defaultCanonicalUrl;
    if (rawCanon && !/[\u0000-\u0020\u007f"'<>\\]/.test(rawCanon)) {
      if (/^https?:\/\//i.test(rawCanon)) {
        try {
          const cu = new URL(rawCanon);
          if ((cu.protocol === 'https:' || cu.protocol === 'http:') && !cu.username && !cu.password) {
            canonicalUrl = rawCanon;
          }
        } catch {}
      } else if (/^\/(?!\/)/.test(rawCanon)) {
        canonicalUrl = `${ctx.siteUrl}${rawCanon}`;
      }
    }
    const activeLangSet = new Set(activeLangs);
    const transRows = await ctx.db.all(
      'SELECT lang, slug, robots_index FROM content_translations WHERE content_id = ?',
      [entry.content_id]
    );
    const alternates = transRows
      .filter(
        (r) =>
          activeLangSet.has(r.lang) &&
          r.slug &&
          Number(r.robots_index) !== 0 &&
          !isEntryNoindexForDistribution(
            { robots_index: r.robots_index, robots_meta_json: entry.robots_meta_json },
            seoGlobal,
            seoPro
          )
      )
      .map((r) => ({ lang: r.lang, url: `${ctx.siteUrl}${buildPublicPath(siteConfig, r.lang, encodeURIComponent(r.slug))}` }));
    if (alternates.length >= 2) {
      const xDefaultEntry =
        alternates.find((a) => a.lang === effectiveDefaultLang) || alternates[0] || null;
      if (xDefaultEntry) {
        alternates.push({ lang: 'x-default', url: xDefaultEntry.url });
      }
    }
    let extraRobots = {};
    if (entry.robots_meta_json) {
      try {
        const parsed =
          typeof entry.robots_meta_json === 'string' ? JSON.parse(entry.robots_meta_json) : entry.robots_meta_json;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) extraRobots = parsed;
      } catch {}
    }
    const itemSeo = {
      ...extraRobots,
      robots_index: entry.robots_index,
      robots_follow: entry.robots_follow,
      robots_noimageindex: entry.robots_noimageindex,
      ...(entry.robots_meta_json ? { robots_meta_json: entry.robots_meta_json } : {}),
    };
    const entryForRender = {
      ...entry,
      body_html: preserveFormEmbedsForSanitize(entry.body_html || ''),
    };
    const rawEntryHtml = renderEntryPage({ entry: entryForRender, lang, comments, isPreview: false, siteConfig, canonicalUrl });
    const commentsMarker = '<section class="vp-comments"';
    const commentsIdx = rawEntryHtml.indexOf(commentsMarker);
    const beforeComments = commentsIdx === -1 ? rawEntryHtml : rawEntryHtml.slice(0, commentsIdx);
    const afterComments = commentsIdx === -1 ? '' : rawEntryHtml.slice(commentsIdx);
    const embeddedForms = await resolveEmbeddedFormsHtml(ctx, beforeComments, ctx.siteUrl);
    const finalEntryHtml = embeddedForms.html + afterComments;

    const entryTerms = await ctx.db
      .all(
        `SELECT t.taxonomy, tt.slug, tt.name
         FROM content_terms ctr
         JOIN terms t ON t.id = ctr.term_id
         JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
         WHERE ctr.content_id = ?
         ORDER BY t.id ASC`,
        [lang, entry.content_id]
      )
      .catch(() => []);
    const primaryCat = (entryTerms || []).find((x) => x.taxonomy === 'category') || null;
    const tagKeywords = (entryTerms || [])
      .filter((x) => x.taxonomy === 'tag')
      .map((x) => x.name)
      .join(', ');
    const homeUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, '')}`;
    const entrySearchUrl = `${ctx.siteUrl}${buildPublicPath(siteConfig, lang, 'search')}`;

    return withEdgeHeaders(
      renderHtmlDocument({
        lang,
        title: entry.seo_title || entry.title,
        seoTitle: entry.seo_title || '',
        hasExplicitSeoTitle: Boolean(entry.seo_title),
        description: entry.seo_description || entry.summary,
        canonicalUrl,
        alternates,
        seoGlobal,
        seoPro,
        itemSeo,
        entry,
        siteConfig,
        customizer: activeCustomizer,
        jsonLd:
          seoPro.modules?.schema === false
            ? null
            : buildEntryJsonLd(entry, {
                siteUrl: ctx.siteUrl,
                siteName: siteConfig.site_name || 'Vyplo',
                siteLogo: siteConfig.site_logo || '',
                lang,
                canonicalUrl,
                homeUrl,
                searchUrl: entrySearchUrl,
                authorName: entry.author_name || '',
                authorUrl: entry.author_url || '',
                categoryName: primaryCat?.name || '',
                categoryUrl: primaryCat ? buildPublicPath(siteConfig, lang, `category/${encodeURIComponent(primaryCat.slug)}`) : '',
                keywords: tagKeywords,
                includeGraph: true,
                seoPro,
                siteConfig,
              }),
        ...layoutData,
        includeTurnstile: embeddedForms.hasTurnstile,
        isHttps,
        bodyHtml: finalEntryHtml,
      }),
      path,
      seoPro,
      { isHttps }
    );
  }

  await recordNotFound(ctx, request, path, seoPro, customLoginPath);
  return buildNotFoundResponse(isHttps, { request });
}
