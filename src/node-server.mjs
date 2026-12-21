/**
 * Standalone Node.js Entrypoint (Local dev & portable VPS/Docker deployment)
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createNodeContext, resolveContainedPath } from './adapters/node.js';
import { handleRequest } from './core/app.js';
import { getAuthenticatedUser } from './core/auth.js';
import { matchRedirectPattern, normalizeRedirectPath } from './core/redirects.js';
import { buildRobotsDirective } from './core/renderer.js';
import { buildEntryJsonLd, buildPageGraphJsonLd } from './core/schema.js';
import { applySecurityHeaders, encodeMediaUrlPath } from './core/security.js';
import { getSeoProConfig } from './core/seo-pro.js';
import { buildPublicPath, getSetting, isRootUrlMode, normalizeSiteMode, SUPPORTED_LANGS } from './core/site-config.js';
import {
  applyDynamicFrontendHeadOverlay,
  applyStaticPageOverlay,
  computeStaticBlogFingerprint,
  formatStaticPageTemplate,
  injectDynamicCardsIntoStaticBlogIndex,
  mergeDynamicPostsIntoSitemapXml,
  renderStaticBlogPostFromShell,
} from './core/static-pages.js';
import {
  createStaticFilesAdapter,
  hasNoSymlinkInChain,
  isBlockedStaticSegments,
  isReservedVyploRoute,
  isVyploCoreAssetPath,
  readSafeStaticTextFile,
  STATIC_MIME_TYPES,
  tryServeStaticHostFile,
} from './static-host.mjs';

const realpathNative = fs.realpath.native || fs.realpath;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const ctx = createNodeContext(rootDir);

const rawStaticDir = String(process.env.VYPLO_STATIC_DIR || '').trim();
const staticHostDir = rawStaticDir ? path.resolve(process.cwd(), rawStaticDir) : '';
const rawFrontendDir = String(process.env.VYPLO_FRONTEND_DIR || '').trim();
const autoFrontendDir = !staticHostDir ? path.resolve(process.cwd(), rawFrontendDir || 'frontend') : '';
if (staticHostDir) {
  ctx.staticHostDir = staticHostDir;
  ctx.staticFiles = createStaticFilesAdapter(staticHostDir);
}

function isContainedReal(rootReal, targetReal) {
  const prefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
  return targetReal === rootReal || targetReal.startsWith(prefix);
}

function isNoindexRobotsMetaJson(rawMeta) {
  if (!rawMeta) return false;
  try {
    const obj = typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta;
    return Boolean(obj && (obj.noindex === true || obj.index === false));
  } catch {
    return false;
  }
}

async function hasMatchingEnabledRedirect(pathname) {
  try {
    const normPath = normalizeRedirectPath(pathname);
    if (!normPath) return false;
    let decodedNorm = null;
    try {
      const dec = decodeURIComponent(normPath);
      if (dec !== normPath) decodedNorm = normalizeRedirectPath(dec);
    } catch {}
    const candidates = [...new Set([normPath, decodedNorm].filter(Boolean))];
    const ph = candidates.map(() => '?').join(',');
    const exact = await ctx.db.first(
      `SELECT id FROM redirects WHERE enabled = 1 AND match_type = 'exact' AND from_path IN (${ph}) LIMIT 1`,
      candidates
    );
    if (exact) return true;
    const patterns = await ctx.db.all(
      "SELECT from_path, to_path, status_code FROM redirects WHERE enabled = 1 AND match_type != 'exact' ORDER BY id ASC LIMIT 200"
    );
    for (const p of patterns || []) {
      const code = Number(p.status_code || 301);
      for (const cand of candidates) {
        if (matchRedirectPattern(p.from_path, cand, p.to_path, code) !== null) return true;
      }
    }
  } catch {}
  return false;
}

async function serveFirstAvailableShell(frontendDir, shellCandidates, method, reqHeaders, isHttps, overlayOpts) {
  const robotsStr = String(overlayOpts?.robots || '');
  const extraHeaders = {
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Content-Security-Policy': "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
    ...(isHttps ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
    ...(robotsStr.includes('noindex') ? { 'X-Robots-Tag': robotsStr } : {}),
  };
  for (const shellPath of shellCandidates) {
    const resp = await tryServeStaticHostFile(frontendDir, shellPath, {
      method,
      headers: reqHeaders,
      transformHtml: ({ html }) => ({
        html: applyDynamicFrontendHeadOverlay(html, overlayOpts),
        extraHeaders,
      }),
    });
    if (resp && (resp.status === 200 || resp.status === 304)) return resp;
  }
  return null;
}

const RAW_FRONTEND_SHELLS = new Set([
  '/post',
  '/post.html',
  '/post.htm',
  '/page',
  '/page.html',
  '/page.htm',
  '/category',
  '/category.html',
  '/category.htm',
]);

async function tryServeAutoFrontend(req, url, siteCfg) {
  if (!autoFrontendDir) return null;
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  if (normalizeSiteMode(siteCfg?.site_mode, 'fullstack') === 'headless') return null;
  if (!fsSync.existsSync(path.join(autoFrontendDir, 'index.html'))) return null;

  let decodedPathname;
  try {
    decodedPathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const lowPath = decodedPathname.toLowerCase();
  const customLoginPath = siteCfg?.admin_login_path || '/admin/login';
  if (
    isReservedVyploRoute(decodedPathname, url.searchParams, customLoginPath) ||
    lowPath === '/robots.txt' ||
    lowPath === '/sitemap.xml' ||
    /^\/sitemap-[a-z]{2}\.xml$/i.test(lowPath)
  ) {
    return null;
  }
  const referer = String(req.headers.referer || '');
  if (lowPath.startsWith('/assets/') && /^https?:\/\/[^/]+\/admin(?:\/|$|\?)/i.test(referer)) {
    return null;
  }

  // Let explicit redirects in Vyplo DB take precedence over dynamic frontend routing
  if (decodedPathname !== '/' && (await hasMatchingEnabledRedirect(decodedPathname))) {
    return null;
  }

  const isHttps = url.protocol === 'https:';
  const defaultLang = SUPPORTED_LANGS.includes(siteCfg?.default_lang)
    ? siteCfg.default_lang
    : SUPPORTED_LANGS.includes(siteCfg?.primary_author_lang)
    ? siteCfg.primary_author_lang
    : 'en';
  const siteName = String(siteCfg?.site_name || 'Vyplo');
  const siteLogo = String(siteCfg?.site_logo || '');
  const siteIcon = String(siteCfg?.site_icon || '');
  const isAutoPreview = url.searchParams.has('preview') || url.searchParams.has('vyplo_preview');
  const autoAnalytics = isAutoPreview ? null : siteCfg?.analytics || null;
  const rootUrls = isRootUrlMode(siteCfg);
  const seoGlobal = (await getSetting(ctx, 'seo_global').catch(() => null)) || { allow_indexing: true };
  const seoPro = await getSeoProConfig(ctx).catch(() => ({ modules: {} }));

  const reqOrigin = url.origin;
  const buildHomeGraph = (langCode, homeUrlStr) =>
    seoPro?.modules?.schema === false
      ? null
      : buildPageGraphJsonLd({
          pageType: 'WebPage',
          siteUrl: reqOrigin,
          siteName,
          siteLogo,
          homeUrl: homeUrlStr,
          searchUrl: `${reqOrigin}${buildPublicPath(siteCfg, langCode, 'search')}`,
          lang: langCode,
          url: homeUrlStr,
          title: siteName,
          description: String(siteCfg?.tagline || ''),
          breadcrumbs: [{ name: siteName, item: homeUrlStr }],
          seoPro,
          siteConfig: siteCfg,
        });

  // 1. Direct static asset or exact HTML file inside ./frontend/ (blocking direct access to unpopulated shell templates)
  if (!RAW_FRONTEND_SHELLS.has(lowPath)) {
    const homeRobots = buildRobotsDirective(seoGlobal, {}, { seoPro });
    const directResp = await tryServeStaticHostFile(autoFrontendDir, url.pathname, {
      method: req.method,
      search: url.search,
      headers: req.headers,
      transformHtml: ({ html, relPath }) => {
        const extraSec = {
          'X-Frame-Options': 'SAMEORIGIN',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
          'Content-Security-Policy': "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
          ...(isHttps ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
          ...(homeRobots.includes('noindex') ? { 'X-Robots-Tag': homeRobots } : {}),
        };
        const relLower = relPath.toLowerCase();
        if (relLower !== 'index.html') {
          return {
            html: applyDynamicFrontendHeadOverlay(html, {
              canonicalUrl: `${reqOrigin}${url.pathname}`,
              robots: homeRobots,
              routeType: 'page',
              lang: defaultLang,
              siteIcon,
              injectEmbed: true,
              analytics: relLower === '404.html' || relLower === '500.html' ? null : autoAnalytics,
            }),
            extraHeaders: extraSec,
          };
        }
        const homePath = buildPublicPath(siteCfg, defaultLang, '');
        const homeUrlStr = `${reqOrigin}${homePath}`;
        return {
          html: applyDynamicFrontendHeadOverlay(html, {
            title: siteName,
            description: String(siteCfg?.tagline || ''),
            canonicalUrl: homeUrlStr,
            robots: homeRobots,
            jsonLd: buildHomeGraph(defaultLang, homeUrlStr),
            routeType: 'home',
            lang: defaultLang,
            siteIcon,
            injectEmbed: true,
            analytics: autoAnalytics,
          }),
          extraHeaders: extraSec,
        };
      },
    });
    if (directResp) return directResp;
  }

  // 2. Dynamic content routes (1:1 clean URLs -> ./frontend/post.html | page.html | category.html | index.html)
  const rawSegs = decodedPathname.split('/').filter(Boolean);
  if (rawSegs.length === 0) return null;

  let routeLang = defaultLang;
  let segs = rawSegs;
  if (rootUrls) {
    if (rawSegs[0] === defaultLang) return null; // Let Vyplo router issue clean 301 to root
    if (SUPPORTED_LANGS.includes(rawSegs[0])) return null;
    segs = [defaultLang, ...rawSegs];
  } else {
    if (!SUPPORTED_LANGS.includes(rawSegs[0])) return null;
    routeLang = rawSegs[0];
  }

  if (segs.length === 1) {
    const homePath = buildPublicPath(siteCfg, routeLang, '');
    const homeUrlStr = `${reqOrigin}${homePath}`;
    return serveFirstAvailableShell(autoFrontendDir, ['/index.html'], req.method, req.headers, isHttps, {
      title: siteName,
      description: String(siteCfg?.tagline || ''),
      canonicalUrl: homeUrlStr,
      robots: buildRobotsDirective(seoGlobal, {}, { seoPro }),
      jsonLd: buildHomeGraph(routeLang, homeUrlStr),
      routeType: 'home',
      lang: routeLang,
      siteIcon,
      injectEmbed: true,
      analytics: autoAnalytics,
    });
  }

  if (segs.length === 2) {
    const slug = segs[1];
    let entry = null;
    try {
      entry = await ctx.db.first(
        `SELECT c.post_type, c.published_at, c.updated_at, c.inline_redirect_json, c.robots_meta_json, c.is_pillar,
                ct.*, c.id AS id, ct.content_id AS content_id, m.storage_key AS featured_key,
                COALESCE(NULLIF(u.display_name, ''), u.username, '') AS author_name,
                u.website AS author_url
         FROM content_translations ct
         JOIN content c ON c.id = ct.content_id
         LEFT JOIN media m ON m.id = c.featured_media_id
         LEFT JOIN users u ON u.id = c.author_id
         WHERE ct.lang = ? AND ct.slug = ? AND c.status = 'published'`,
        [routeLang, slug]
      );
    } catch {
      try {
        entry = await ctx.db.first(
          `SELECT c.post_type, c.published_at, c.updated_at, c.inline_redirect_json, c.robots_meta_json, c.is_pillar,
                  ct.*, c.id AS id, ct.content_id AS content_id, m.storage_key AS featured_key,
                  COALESCE(NULLIF(u.display_name, ''), u.username, '') AS author_name
           FROM content_translations ct
           JOIN content c ON c.id = ct.content_id
           LEFT JOIN media m ON m.id = c.featured_media_id
           LEFT JOIN users u ON u.id = c.author_id
           WHERE ct.lang = ? AND ct.slug = ? AND c.status = 'published'`,
          [routeLang, slug]
        );
      } catch {}
    }
    if (!entry) return null;
    if (entry.inline_redirect_json) {
      try {
        const ir = typeof entry.inline_redirect_json === 'string' ? JSON.parse(entry.inline_redirect_json) : entry.inline_redirect_json;
        if (ir && ir.enabled) return null; // Let Vyplo router handle inline 301/410/451
      } catch {}
    }
    const contentId = entry.content_id || entry.id;
    const publicPath = buildPublicPath(siteCfg, routeLang, encodeURIComponent(entry.slug));
    const defaultCanon = `${reqOrigin}${publicPath}`;
    const rawCanon = String(entry.canonical_url || '').trim();
    const canonicalUrl = rawCanon && /^https?:\/\//i.test(rawCanon) ? rawCanon : (rawCanon.startsWith('/') && !rawCanon.startsWith('//') ? `${reqOrigin}${rawCanon}` : defaultCanon);
    const ogImage = entry.featured_key ? `${reqOrigin}/media/${encodeMediaUrlPath(entry.featured_key)}` : '';
    const entryTerms = await ctx.db
      .all(
        `SELECT t.taxonomy, tt.slug, tt.name
         FROM content_terms ctr
         JOIN terms t ON t.id = ctr.term_id
         JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
         WHERE ctr.content_id = ?
         ORDER BY t.id ASC`,
        [routeLang, contentId]
      )
      .catch(() => []);
    const primaryCat = (entryTerms || []).find((x) => x.taxonomy === 'category') || null;
    const tagKeywords = (entryTerms || [])
      .filter((x) => x.taxonomy === 'tag')
      .map((x) => x.name)
      .join(', ');
    const homeUrl = `${reqOrigin}${buildPublicPath(siteCfg, routeLang, '')}`;
    const entrySearchUrl = `${reqOrigin}${buildPublicPath(siteCfg, routeLang, 'search')}`;
    const jsonLd =
      seoPro?.modules?.schema === false
        ? null
        : buildEntryJsonLd(entry, {
            siteUrl: reqOrigin,
            siteName,
            siteLogo,
            lang: routeLang,
            canonicalUrl,
            homeUrl,
            searchUrl: entrySearchUrl,
            authorName: entry.author_name || '',
            authorUrl: entry.author_url || '',
            categoryName: primaryCat?.name || '',
            categoryUrl: primaryCat ? buildPublicPath(siteCfg, routeLang, `category/${encodeURIComponent(primaryCat.slug)}`) : '',
            keywords: tagKeywords,
            includeGraph: true,
            seoPro,
            siteConfig: siteCfg,
          });
    const robots = buildRobotsDirective(
      seoGlobal,
      {
        robots_index: entry.robots_index,
        robots_follow: entry.robots_follow,
        robots_noimageindex: entry.robots_noimageindex,
        robots_meta_json: entry.robots_meta_json,
      },
      { seoPro, entry }
    );
    const shells = entry.post_type === 'page' ? ['/page.html', '/post.html', '/index.html'] : ['/post.html', '/index.html'];
    return serveFirstAvailableShell(autoFrontendDir, shells, req.method, req.headers, isHttps, {
      title: entry.seo_title || `${entry.title} — ${siteName}`,
      description: entry.seo_description || entry.summary || String(siteCfg?.tagline || ''),
      canonicalUrl,
      ogImage,
      robots,
      jsonLd,
      routeType: entry.post_type === 'page' ? 'page' : 'post',
      slug: entry.slug,
      lang: routeLang,
      pageId: contentId,
      siteIcon,
      injectEmbed: true,
      analytics: autoAnalytics,
    });
  }

  if (segs.length === 3 && (segs[1] === 'category' || segs[1] === 'tag')) {
    const taxonomy = segs[1];
    const termSlug = segs[2];
    const term = await ctx.db
      .first(
        `SELECT t.id, t.post_count, tt.name, tt.slug, tt.description
         FROM terms t
         JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
         WHERE t.taxonomy = ? AND tt.slug = ?`,
        [routeLang, taxonomy, termSlug]
      )
      .catch(() => null);
    if (!term) return null;
    let publishedTermCount = Number(term.post_count || 0);
    try {
      const cntRow = await ctx.db.first(
        `SELECT COUNT(*) AS c
         FROM content_terms ctr
         JOIN content c ON c.id = ctr.content_id
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         WHERE ctr.term_id = ? AND c.status = 'published'`,
        [routeLang, term.id]
      );
      if (cntRow && cntRow.c !== undefined) publishedTermCount = Number(cntRow.c);
    } catch {}
    const forceNoindex = publishedTermCount === 0 && seoPro?.noindex_empty_archives !== false;
    const catPath = buildPublicPath(siteCfg, routeLang, `${taxonomy}/${encodeURIComponent(term.slug)}`);
    const catCanonical = `${reqOrigin}${catPath}`;
    const catHomeUrl = `${reqOrigin}${buildPublicPath(siteCfg, routeLang, '')}`;
    const catSearchUrl = `${reqOrigin}${buildPublicPath(siteCfg, routeLang, 'search')}`;
    const catJsonLd =
      seoPro?.modules?.schema === false
        ? null
        : buildPageGraphJsonLd({
            pageType: 'CollectionPage',
            siteUrl: reqOrigin,
            siteName,
            siteLogo,
            homeUrl: catHomeUrl,
            searchUrl: catSearchUrl,
            lang: routeLang,
            url: catCanonical,
            title: `${term.name} — ${siteName}`,
            description: term.description || String(siteCfg?.tagline || ''),
            breadcrumbs: [
              { name: siteName, item: catHomeUrl },
              { name: term.name, item: catCanonical },
            ],
            seoPro,
            siteConfig: siteCfg,
          });
    return serveFirstAvailableShell(autoFrontendDir, ['/category.html', '/index.html'], req.method, req.headers, isHttps, {
      title: `${term.name} — ${siteName}`,
      description: term.description || String(siteCfg?.tagline || ''),
      canonicalUrl: catCanonical,
      robots: buildRobotsDirective(seoGlobal, {}, { seoPro, forceNoindex }),
      jsonLd: catJsonLd,
      routeType: taxonomy,
      slug: term.slug,
      lang: routeLang,
      siteIcon,
      injectEmbed: true,
      analytics: autoAnalytics,
    });
  }

  return null;
}

const MIME_TYPES = STATIC_MIME_TYPES;

async function tryServePublicAsset(pathname, method = 'GET', _extraHeaders = {}, isHttps = false) {
  if (method !== 'GET' && method !== 'HEAD') return null;
  let decoded;
  try {
    decoded = decodeURIComponent(String(pathname || ''));
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const low = decoded.toLowerCase();

  const assetsRoot = path.join(ctx.publicDir, 'assets');
  let candidates = [];
  let extraHeaders = {};

  if (low === '/embed.js') {
    candidates.push(path.join(assetsRoot, 'embed.js'));
    extraHeaders = { 'Access-Control-Allow-Origin': '*' };
  } else if (low.startsWith('/_vyplo/assets/') || low.startsWith('/assets/')) {
    const prefixLen = low.startsWith('/_vyplo/assets/') ? '/_vyplo/assets/'.length : '/assets/'.length;
    const relPart = decoded.slice(prefixLen);
    const relSegs = relPart.split('/').filter(Boolean);
    if (relSegs.length === 0 || isBlockedStaticSegments(relSegs)) return null;
    const safePath = resolveContainedPath(assetsRoot, relPart);
    if (!safePath) return null;
    candidates.push(safePath);
  } else {
    return null;
  }

  let assetsReal;
  try {
    assetsReal = await realpathNative(assetsRoot);
  } catch {
    return null;
  }

  for (const fullPath of candidates) {
    try {
      if (!(await hasNoSymlinkInChain(assetsRoot, fullPath))) continue;
      const realTarget = await realpathNative(fullPath);
      if (!isContainedReal(assetsReal, realTarget)) continue;
      const realRelSegs = path.relative(assetsReal, realTarget).split(path.sep).filter(Boolean);
      if (realRelSegs.length === 0 || isBlockedStaticSegments(realRelSegs)) continue;
      const stat = await fs.stat(realTarget);
      if (!stat.isFile()) continue;
      const data = method === 'HEAD' ? null : await fs.readFile(realTarget);
      const ext = path.extname(realTarget).toLowerCase();
      const isCode = ext === '.js' || ext === '.css';
      const headers = {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': String(stat.size),
        'Cache-Control': isCode ? 'public, max-age=0, must-revalidate' : 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
        'X-Frame-Options': 'SAMEORIGIN',
        ...extraHeaders,
      };
      if (isHttps) {
        headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
      }
      if (ext === '.svg') {
        headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
      }
      return new Response(data, { status: 200, headers });
    } catch {}
  }
  return null;
}

const port = Number(process.env.VYPLO_PORT || process.env.PORT || 8787);
const bindHost = process.env.HOST ? String(process.env.HOST).trim() : '';
const trustProxy = process.env.TRUST_PROXY === '1';
const trustProxyHops = Math.max(1, Math.min(10, parseInt(process.env.TRUST_PROXY_HOPS || '1', 10) || 1));
const allowedHosts = new Set(
  String(process.env.ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
);
const SAFE_HOST_RE = /^(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]{1,253})(?::([1-9]\d{0,4}))?$/;
const VALID_FWD_HOST_CHARS_RE = /^[a-zA-Z0-9.\[\]:-]+$/;
const DEC_OCTET_RE = /^(?:0|[1-9]\d{0,2})$/;
const STRICT_LOCAL_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+local$/;

function parseSafeHostParts(rawHost) {
  const s = String(rawHost || '').trim();
  if (!s || s.length > 260) return null;
  const m = s.match(SAFE_HOST_RE);
  if (!m) return null;
  let portNum = null;
  if (m[2] !== undefined) {
    portNum = Number(m[2]);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
  }
  let parsed;
  try {
    parsed = new URL(`http://${s}`);
  } catch {
    return null;
  }
  if (!parsed.hostname) return null;
  const rawHostname = m[1].toLowerCase();
  const canonHostname = parsed.hostname.toLowerCase();
  if (!rawHostname.startsWith('[') && /^\d+(?:\.\d+)*$/.test(rawHostname) && rawHostname !== canonHostname) {
    return null;
  }
  return { raw: s, lower: s.toLowerCase(), rawHostname, canonHostname, portNum };
}

function isLoopbackHost(hostVal) {
  const parsed = parseSafeHostParts(hostVal);
  if (!parsed) return false;
  const name = parsed.canonHostname;
  return name === 'localhost' || name === '127.0.0.1' || name === '[::1]';
}

function isPrivateLanHost(hostVal) {
  const parsed = parseSafeHostParts(hostVal);
  if (!parsed) return false;
  const name = parsed.canonHostname;
  if (!name || name.startsWith('[')) return false;
  if (name.endsWith('.local')) {
    return name.length <= 253 && STRICT_LOCAL_HOST_RE.test(name);
  }
  const m = parsed.rawHostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m || !m.slice(1).every((o) => DEC_OCTET_RE.test(o))) return false;
  if (parsed.canonHostname !== parsed.rawHostname) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function isLoopbackOrPrivateRemote(rawAddr) {
  let addr = String(rawAddr || '').trim().toLowerCase();
  if (addr.startsWith('::ffff:')) addr = addr.slice(7);
  if (!addr) return false;
  if (addr === '127.0.0.1' || addr === '::1') return true;
  const m = addr.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m || !m.slice(1).every((o) => DEC_OCTET_RE.test(o))) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function getRightmostForwardedHeader(rawVal, hops = 1) {
  if (typeof rawVal !== 'string' || !rawVal.trim()) return '';
  const parts = rawVal.split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return '';
  return parts[Math.max(0, parts.length - Math.max(1, Math.min(10, hops)))];
}

const server = http.createServer(async (req, res) => {
  try {
    const siteParsed = new URL(ctx.siteUrl);
    const siteHostLower = siteParsed.host.toLowerCase();
    const xfp = getRightmostForwardedHeader(req.headers['x-forwarded-proto'], trustProxyHops).toLowerCase();
    const proto = trustProxy && xfp === 'https' ? 'https' : siteParsed.protocol.replace(/:$/, '');
    const remoteAddr = String(req.socket?.remoteAddress || '').trim().toLowerCase();
    const isLoopbackRemote =
      remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1';
    const isPrivateOrLoopbackPeer = isLoopbackOrPrivateRemote(remoteAddr);
    const isProdEnv = process.env.NODE_ENV === 'production';
    const explicitAllowLan = process.env.ALLOW_LAN_DEV_HOSTS === '1';

    const rawXfh = getRightmostForwardedHeader(req.headers['x-forwarded-host'], trustProxyHops);
    const parsedXfh = rawXfh && VALID_FWD_HOST_CHARS_RE.test(rawXfh) ? parseSafeHostParts(rawXfh) : null;
    const allowedHostsHasLoopback =
      allowedHosts.size === 0
        ? isLoopbackHost(siteHostLower)
        : [...allowedHosts].some((h) => isLoopbackHost(h));
    const allowLocalLanDevHost =
      allowedHosts.size === 0 &&
      isLoopbackHost(siteHostLower) &&
      (explicitAllowLan || (!isProdEnv && !trustProxy && isPrivateOrLoopbackPeer));
    const xfhLower = parsedXfh ? parsedXfh.lower : '';
    const useForwardedHost =
      Boolean(parsedXfh) &&
      (trustProxy
        ? (allowedHosts.has(xfhLower) ||
            xfhLower === siteHostLower ||
            (isLoopbackHost(xfhLower) && allowedHostsHasLoopback) ||
            (explicitAllowLan && allowedHosts.size === 0 && isLoopbackHost(siteHostLower) && isPrivateLanHost(xfhLower)))
        : (isLoopbackRemote &&
            allowLocalLanDevHost &&
            (isPrivateLanHost(xfhLower) || isLoopbackHost(xfhLower))));

    const reqHost = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
    const parsedReqHost = parseSafeHostParts(reqHost);
    const reqHostLower = parsedReqHost ? parsedReqHost.lower : '';
    const hostAllowed =
      Boolean(parsedReqHost) &&
      (allowedHosts.has(reqHostLower) ||
        reqHostLower === siteHostLower ||
        (allowLocalLanDevHost && isPrivateLanHost(reqHostLower)));
    const host = useForwardedHost ? parsedXfh.raw : hostAllowed ? parsedReqHost.raw : siteParsed.host;
    let origin;
    const sendEarlyBadRequest = () => {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      if (proto === 'https') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
      res.end('Bad Request');
    };
    try {
      origin = new URL(`${proto}://${host}`).origin;
    } catch {
      sendEarlyBadRequest();
      return;
    }
    const rawReqUrl = req.url || '/';
    if (!rawReqUrl.startsWith('/') || rawReqUrl.startsWith('//') || rawReqUrl.startsWith('/\\')) {
      sendEarlyBadRequest();
      return;
    }
    let url;
    try {
      url = new URL(rawReqUrl, origin);
    } catch {
      sendEarlyBadRequest();
      return;
    }
    if (url.origin !== origin) {
      sendEarlyBadRequest();
      return;
    }

    let webResp = null;
    let reqSiteCfg = null;
    let reqSiteCfgLoaded = false;

    // 1. Vyplo's own core assets (/embed.js, /_vyplo/*, /assets/admin-editor.js, /assets/embed.js)
    //    Non-core user /assets/* (including user /assets/vylolo/*) are served from staticHostDir first
    //    in step 2, with Vyplo's public/ directory acting as fallback in step 3.
    if (isVyploCoreAssetPath(url.pathname)) {
      webResp = await tryServePublicAsset(url.pathname, req.method, {}, proto === 'https');
    }

    // 2. Unified Single-Port Static Site Host (when VYPLO_STATIC_DIR is configured & site_mode === 'static_host')
    if (!webResp && staticHostDir && (req.method === 'GET' || req.method === 'HEAD')) {
      const siteCfg = await getSetting(ctx, 'site_config').catch(() => null);
      reqSiteCfg = siteCfg;
      reqSiteCfgLoaded = true;
      if (normalizeSiteMode(siteCfg?.site_mode, 'fullstack') === 'static_host') {
        const customLoginPath = siteCfg?.admin_login_path || '/admin/login';
        let decodedStaticPath = null;
        try {
          decodedStaticPath = decodeURIComponent(url.pathname);
        } catch {
          decodedStaticPath = null;
        }
        if (decodedStaticPath === null) {
          webResp = new Response(req.method === 'HEAD' ? null : 'Not Found', {
            status: 404,
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'X-Content-Type-Options': 'nosniff',
              'X-Robots-Tag': 'noindex, nofollow',
            },
          });
        } else if (!isReservedVyploRoute(decodedStaticPath, url.searchParams, customLoginPath)) {
          const referer = String(req.headers.referer || '');
          const isAdminAssetReq =
            decodedStaticPath.toLowerCase().startsWith('/assets/') &&
            /^https?:\/\/[^/]+\/admin(?:\/|$|\?)/i.test(referer);
          const hasExplicitRedirect =
            !isAdminAssetReq && decodedStaticPath !== '/' && (await hasMatchingEnabledRedirect(decodedStaticPath));
          if (!isAdminAssetReq && !hasExplicitRedirect) {
            const isHttps = url.protocol === 'https:';
            const defaultLang = siteCfg?.default_lang || siteCfg?.primary_author_lang || 'en';
            const staticSiteName = String(siteCfg?.site_name || 'Vyplo');
            const isStaticPreview = url.searchParams.has('preview') || url.searchParams.has('vyplo_preview');
            const staticAnalytics = isStaticPreview ? null : siteCfg?.analytics || null;
            const seoGlobal = (await getSetting(ctx, 'seo_global').catch(() => null)) || { allow_indexing: false };
            const staticBlogCfg = await getSetting(ctx, 'static_blog_config').catch(() => null);
            const cleanBlogDir =
              staticBlogCfg && typeof staticBlogCfg.blogDir === 'string'
                ? staticBlogCfg.blogDir.replace(/^\/+|\/+$/g, '').toLowerCase()
                : '';
            let matchedUntouchedBlogPost = null;

            // 2.1 Universal Static HTML Blog SSR (Dynamic Sitemap + New/Edited Article Shell Rendering)
            if (cleanBlogDir && /^[a-z0-9_-]+$/i.test(cleanBlogDir)) {
              const lowerPath = decodedStaticPath.toLowerCase();

              // Case C: Dynamic /<blogDir>/sitemap.xml merge (zero disk mutation, symlink-safe)
              if (lowerPath === `/${cleanBlogDir}/sitemap.xml`) {
                const smRel = staticBlogCfg.sitemapRelPath || `${cleanBlogDir}/sitemap.xml`;
                let xmlText = (await readSafeStaticTextFile(staticHostDir, smRel)) || '';
                if (!xmlText) {
                  xmlText = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n';
                }
                const allPosts = await ctx.db
                  .all(
                    `SELECT c.id, c.status, c.published_at, c.updated_at, c.robots_meta_json, ct.slug, ct.robots_index, ct.lang
                     FROM content c
                     JOIN content_translations ct ON ct.content_id = c.id
                     WHERE c.post_type = 'post'
                     ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END, c.published_at DESC, c.id DESC`,
                    [defaultLang]
                  )
                  .catch(() => []);
                const seenIds = new Set();
                const publishedPosts = [];
                const hiddenSlugs = new Set();
                for (const r of allPosts || []) {
                  if (seenIds.has(r.id)) continue;
                  seenIds.add(r.id);
                  const sl = String(r.slug || '').trim().toLowerCase();
                  if (!sl) continue;
                  const metaNoindex = isNoindexRobotsMetaJson(r.robots_meta_json);
                  if (r.status === 'published' && r.robots_index !== 0 && !metaNoindex) publishedPosts.push(r);
                  else hiddenSlugs.add(sl);
                }
                const mergedXml = mergeDynamicPostsIntoSitemapXml(xmlText, {
                  siteOrigin: origin,
                  blogDir: cleanBlogDir,
                  publishedPosts,
                  hiddenSlugs,
                });
                const xmlLen = Buffer.byteLength(mergedXml, 'utf8');
                webResp = new Response(req.method === 'HEAD' ? null : mergedXml, {
                  status: 200,
                  headers: {
                    'Content-Type': 'application/xml; charset=utf-8',
                    'Content-Length': String(xmlLen),
                    'X-Content-Type-Options': 'nosniff',
                    'Cache-Control': 'public, max-age=300',
                  },
                });
              }

              // Case A: Single article under /<blogDir>/<slug>/ (or /<blogDir>/<slug>/index.html, symlink-safe & draft/trash-gated)
              if (!webResp && lowerPath.startsWith(`/${cleanBlogDir}/`)) {
                const subPart = decodedStaticPath.slice(cleanBlogDir.length + 2).replace(/\/+$/, '');
                const blogSegs = subPart.split('/').filter(Boolean);
                let isArticleCandidate = false;
                let rawSlugCandidate = '';
                if (blogSegs.length === 1) {
                  const s0 = blogSegs[0];
                  const l0 = s0.toLowerCase();
                  const isSpecialBlogFile =
                    l0 === 'index.html' ||
                    l0 === 'index.htm' ||
                    l0 === 'sitemap.xml' ||
                    (/\.[a-z0-9]{1,8}$/i.test(l0) && !l0.endsWith('.html') && !l0.endsWith('.htm'));
                  if (!isSpecialBlogFile) {
                    isArticleCandidate = true;
                    rawSlugCandidate = s0.replace(/\.html?$/i, '');
                  }
                } else if (
                  blogSegs.length === 2 &&
                  (blogSegs[1].toLowerCase() === 'index.html' || blogSegs[1].toLowerCase() === 'index.htm')
                ) {
                  isArticleCandidate = true;
                  rawSlugCandidate = blogSegs[0];
                }

                if (isArticleCandidate && rawSlugCandidate) {
                  const reqSlug = rawSlugCandidate.toLowerCase();
                  const importedMap =
                    staticBlogCfg.importedSlugs && typeof staticBlogCfg.importedSlugs === 'object'
                      ? staticBlogCfg.importedSlugs
                      : {};
                  const blogPostCols = `SELECT c.id, c.status, c.author_id, c.featured_media_id, c.published_at, c.created_at, c.updated_at, c.robots_meta_json,
                                               ct.lang, ct.slug, ct.title, ct.subtitle, ct.summary, ct.body_html, ct.body_text,
                                               ct.seo_title, ct.seo_description, ct.canonical_url, ct.robots_index, ct.robots_follow, ct.robots_noimageindex,
                                               ct.schema_type, ct.schema_data_json,
                                               u.display_name AS author_name,
                                               m.storage_key AS featured_key
                                        FROM content c
                                        JOIN content_translations ct ON ct.content_id = c.id
                                        LEFT JOIN users u ON u.id = c.author_id
                                        LEFT JOIN media m ON m.id = c.featured_media_id`;
                  let postRow = await ctx.db
                    .first(
                      `${blogPostCols}
                       WHERE c.post_type = 'post' AND lower(ct.slug) = ?
                       ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END, ct.id ASC
                       LIMIT 1`,
                      [reqSlug, defaultLang]
                    )
                    .catch(() => null);

                  if (!postRow && importedMap[reqSlug]?.contentId) {
                    postRow = await ctx.db
                      .first(
                        `${blogPostCols}
                         WHERE c.post_type = 'post' AND c.id = ?
                         ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END, ct.id ASC
                         LIMIT 1`,
                        [Number(importedMap[reqSlug].contentId), defaultLang]
                      )
                      .catch(() => null);
                  }

                  if (postRow) {
                    if (postRow.status === 'trash') {
                      webResp = new Response(req.method === 'HEAD' ? null : 'Not Found', {
                        status: 404,
                        headers: {
                          'Content-Type': 'text/plain; charset=utf-8',
                          'Cache-Control': 'private, no-store',
                          'X-Content-Type-Options': 'nosniff',
                          'X-Robots-Tag': 'noindex, nofollow',
                        },
                      });
                    }
                    const isDraftOrHidden = postRow.status !== 'published';
                    if (!webResp && isDraftOrHidden) {
                      const authReq = new Request(url.toString(), { method: 'GET', headers: req.headers });
                      const viewer = await getAuthenticatedUser(authReq, ctx).catch(() => null);
                      if (!viewer || !['admin', 'editor'].includes(viewer.role)) {
                        webResp = new Response(req.method === 'HEAD' ? null : 'Not Found', {
                          status: 404,
                          headers: {
                            'Content-Type': 'text/plain; charset=utf-8',
                            'Cache-Control': 'private, no-store',
                            'X-Content-Type-Options': 'nosniff',
                            'X-Robots-Tag': 'noindex, nofollow',
                          },
                        });
                      }
                    }

                    if (!webResp) {
                      const importedMeta = importedMap[reqSlug] || importedMap[String(postRow.slug || '').toLowerCase()] || null;
                      const staticRel = importedMeta?.relPath ? String(importedMeta.relPath) : '';
                      const staticHtmlOnDisk = staticRel ? await readSafeStaticTextFile(staticHostDir, staticRel) : null;
                      const staticFileExists = staticHtmlOnDisk !== null;
                      const currentFp = computeStaticBlogFingerprint(postRow);
                      const isEdited = Boolean(
                        importedMeta &&
                          ((importedMeta.fingerprint && currentFp !== importedMeta.fingerprint) ||
                            (!importedMeta.fingerprint && String(postRow.updated_at || '') !== String(importedMeta.importedAt || '')))
                      );
                      const shouldRenderFromShell = !importedMeta || !staticFileExists || isEdited || isDraftOrHidden;

                      if (shouldRenderFromShell) {
                        const shellHtml = staticFileExists
                          ? staticHtmlOnDisk
                          : await readSafeStaticTextFile(staticHostDir, String(staticBlogCfg.shellRelPath || ''));
                        if (shellHtml !== null) {
                          try {
                            const postLang = postRow.lang || defaultLang;
                            const catRow = await ctx.db
                              .first(
                                `SELECT tt.name, tt.slug
                                 FROM content_terms ctr
                                 JOIN terms t ON t.id = ctr.term_id
                                 JOIN term_translations tt ON tt.term_id = t.id
                                 WHERE ctr.content_id = ? AND t.taxonomy = 'category'
                                 ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1`,
                                [postRow.id, postLang]
                              )
                              .catch(() => null);
                            const seoProStatic = await getSeoProConfig(ctx).catch(() => ({ modules: {} }));
                            const featuredImageUrl = postRow.featured_key
                              ? `${origin}/media/${encodeMediaUrlPath(postRow.featured_key)}`
                              : '';
                            const rawPostCanon = String(postRow.canonical_url || '').trim();
                            const canonicalUrl = rawPostCanon
                              ? (rawPostCanon.startsWith('/') && !rawPostCanon.startsWith('//')
                                  ? `${origin}${rawPostCanon}`
                                  : rawPostCanon)
                              : `${origin}/${cleanBlogDir}/${encodeURIComponent(postRow.slug)}/`;
                            const robotsStr = buildRobotsDirective(
                              seoGlobal,
                              {
                                robots_index: postRow.robots_index,
                                robots_follow: postRow.robots_follow,
                                robots_noimageindex: postRow.robots_noimageindex,
                                robots_meta_json: postRow.robots_meta_json,
                              },
                              { seoPro: seoProStatic, entry: postRow }
                            );
                            const entryJsonLd =
                              seoProStatic?.modules?.schema === false
                                ? null
                                : buildEntryJsonLd(
                                    {
                                      ...postRow,
                                      post_type: 'post',
                                      featured_image_url: featuredImageUrl,
                                    },
                                    {
                                      siteUrl: origin,
                                      siteName: staticSiteName,
                                      siteLogo: String(siteCfg?.site_logo || ''),
                                      lang: postLang,
                                      canonicalUrl,
                                      homeUrl: `${origin}/`,
                                      includeGraph: true,
                                      seoPro: seoProStatic,
                                      siteConfig: siteCfg,
                                    }
                                  );
                            const renderedHtml = renderStaticBlogPostFromShell(shellHtml, {
                              post: { ...postRow, featured_image_url: featuredImageUrl },
                              translation: postRow,
                              categoryName: catRow?.name || 'Blog',
                              authorName: postRow.author_name || staticSiteName,
                              siteName: staticSiteName,
                              canonicalUrl,
                              lang: postLang,
                              jsonLd: entryJsonLd,
                              robots: robotsStr,
                              analytics: isDraftOrHidden ? null : staticAnalytics,
                            });
                            const respHeaders = new Headers({
                              'Content-Type': 'text/html; charset=utf-8',
                              'Content-Length': String(Buffer.byteLength(renderedHtml, 'utf8')),
                              'Cache-Control': isDraftOrHidden ? 'private, no-store' : 'public, max-age=60',
                              'Content-Security-Policy': "base-uri 'self'; object-src 'none'; frame-ancestors 'self'",
                            });
                            applySecurityHeaders(respHeaders, { isHtml: true, isHttps });
                            if (robotsStr.includes('noindex')) respHeaders.set('X-Robots-Tag', robotsStr);
                            webResp = new Response(req.method === 'HEAD' ? null : renderedHtml, {
                              status: 200,
                              headers: respHeaders,
                            });
                          } catch {}
                        }
                      } else {
                        matchedUntouchedBlogPost = postRow;
                      }
                    }
                  }
                }
              }
            }

            if (!webResp) {
              webResp = await tryServeStaticHostFile(staticHostDir, url.pathname, {
                method: req.method,
                search: url.search,
                headers: req.headers,
                transformHtml: async ({ html, relPath }) => {
                  const seoProStatic = await getSeoProConfig(ctx).catch(() => ({ modules: {} }));
                  // Case B: Inject newly published Vyplo posts (and hide draft/trash posts) on /<blogDir>/index.html or /<blogDir>.html
                  let workingHtml = html;
                  const relLower = String(relPath || '').replace(/\\/g, '/').toLowerCase();
                  const configuredIndexRel = String(staticBlogCfg?.indexRelPath || '')
                    .replace(/\\/g, '/')
                    .toLowerCase();
                  const isStaticBlogIndex =
                    (Boolean(configuredIndexRel) && relLower === configuredIndexRel) ||
                    (Boolean(cleanBlogDir) &&
                      (relLower === `${cleanBlogDir}.html` || relLower === `${cleanBlogDir}/index.html`));
                  if (isStaticBlogIndex) {
                    const allBlogPosts = await ctx.db
                      .all(
                        `SELECT c.id, c.status, c.published_at, c.created_at,
                                ct.lang, ct.slug, ct.title, ct.summary, ct.seo_description,
                                u.display_name AS author_name,
                                m.storage_key AS featured_key,
                                (SELECT tt.name
                                 FROM content_terms ctr
                                 JOIN terms t ON t.id = ctr.term_id
                                 JOIN term_translations tt ON tt.term_id = t.id
                                 WHERE ctr.content_id = c.id AND t.taxonomy = 'category'
                                 ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS category_name,
                                (SELECT tt.slug
                                 FROM content_terms ctr
                                 JOIN terms t ON t.id = ctr.term_id
                                 JOIN term_translations tt ON tt.term_id = t.id
                                 WHERE ctr.content_id = c.id AND t.taxonomy = 'category'
                                 ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS category_slug
                         FROM content c
                         JOIN content_translations ct ON ct.content_id = c.id
                         LEFT JOIN users u ON u.id = c.author_id
                         LEFT JOIN media m ON m.id = c.featured_media_id
                         WHERE c.post_type = 'post'
                         ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END, COALESCE(c.published_at, c.created_at) DESC, c.id DESC`,
                        [defaultLang, defaultLang, defaultLang]
                      )
                      .catch(() => []);
                    const seenIds = new Set();
                    const publishedBlogPosts = [];
                    const hiddenBlogSlugs = new Set();
                    for (const row of allBlogPosts || []) {
                      if (seenIds.has(row.id)) continue;
                      seenIds.add(row.id);
                      const sl = String(row.slug || '').trim().toLowerCase();
                      if (!sl) continue;
                      if (row.status === 'published') {
                        publishedBlogPosts.push({
                          ...row,
                          featured_image_url: row.featured_key
                            ? `${origin}/media/${encodeMediaUrlPath(row.featured_key)}`
                            : '',
                        });
                      } else {
                        hiddenBlogSlugs.add(sl);
                      }
                    }
                    workingHtml = injectDynamicCardsIntoStaticBlogIndex(workingHtml, {
                      blogDir: cleanBlogDir,
                      posts: publishedBlogPosts,
                      hiddenSlugs: hiddenBlogSlugs,
                      siteName: staticSiteName,
                    });
                  }

                  // Untouched imported static blog article: preserve original HTML 1:1, attach Vyplo admin bar ID & robots
                  if (matchedUntouchedBlogPost) {
                    const untouchedRobots = buildRobotsDirective(
                      seoGlobal,
                      {
                        robots_index: matchedUntouchedBlogPost.robots_index,
                        robots_follow: matchedUntouchedBlogPost.robots_follow,
                        robots_noimageindex: matchedUntouchedBlogPost.robots_noimageindex,
                        robots_meta_json: matchedUntouchedBlogPost.robots_meta_json,
                      },
                      { seoPro: seoProStatic, entry: matchedUntouchedBlogPost }
                    );
                    const transformed = applyStaticPageOverlay(workingHtml, {
                      pageRow: { id: matchedUntouchedBlogPost.id, status: matchedUntouchedBlogPost.status },
                      translationRow: { slug: matchedUntouchedBlogPost.slug },
                      lang: matchedUntouchedBlogPost.lang || defaultLang,
                      injectEmbed: true,
                      defaultJsonLd: null,
                      analytics: matchedUntouchedBlogPost.status !== 'published' ? null : staticAnalytics,
                    });
                    return {
                      html: transformed,
                      ...(matchedUntouchedBlogPost.status !== 'published' ? { cacheControl: 'private, no-store' } : {}),
                      ...(untouchedRobots.includes('noindex') ? { extraHeaders: { 'X-Robots-Tag': untouchedRobots } } : {}),
                    };
                  }

                  const tplKey = formatStaticPageTemplate(relPath);
                  let pageRow = null;
                  let translationRow = null;
                  try {
                    pageRow = await ctx.db.first(
                      "SELECT id, status, template, published_at, updated_at, robots_meta_json, featured_media_id FROM content WHERE post_type = 'page' AND lower(template) = lower(?) LIMIT 1",
                      [tplKey]
                    );
                  } catch {}
                  if (pageRow && pageRow.status === 'trash') {
                    return { status: 404 };
                  }
                  const isPageDraftOrHidden = Boolean(pageRow && pageRow.status !== 'published');
                  if (isPageDraftOrHidden) {
                    const authReq = new Request(url.toString(), { method: 'GET', headers: req.headers });
                    const viewer = await getAuthenticatedUser(authReq, ctx).catch(() => null);
                    if (!viewer || !['admin', 'editor'].includes(viewer.role)) {
                      return { status: 404 };
                    }
                  }
                  if (pageRow) {
                    try {
                      translationRow =
                        (await ctx.db.first('SELECT * FROM content_translations WHERE content_id = ? AND lang = ? LIMIT 1', [
                          pageRow.id,
                          defaultLang,
                        ])) ||
                        (await ctx.db.first('SELECT * FROM content_translations WHERE content_id = ? ORDER BY id ASC LIMIT 1', [
                          pageRow.id,
                        ]));
                    } catch {}
                    if (pageRow.featured_media_id && translationRow) {
                      try {
                        const fm = await ctx.db.first('SELECT storage_key FROM media WHERE id = ?', [pageRow.featured_media_id]);
                        if (fm?.storage_key) translationRow.featured_key = fm.storage_key;
                      } catch {}
                    }
                  }
                  const staticLang = translationRow?.lang || defaultLang;
                  const staticHomeUrl = `${origin}/`;
                  const rawPageCanon = String(translationRow?.canonical_url || '').trim();
                  const staticPageUrl = rawPageCanon
                    ? (/^https?:\/\//i.test(rawPageCanon)
                        ? rawPageCanon
                        : rawPageCanon.startsWith('/') && !rawPageCanon.startsWith('//')
                        ? `${origin}${rawPageCanon}`
                        : `${origin}${url.pathname}`)
                    : `${origin}${url.pathname}`;
                  const pageRobotsStr = translationRow
                    ? buildRobotsDirective(
                        seoGlobal,
                        {
                          robots_index: translationRow.robots_index,
                          robots_follow: translationRow.robots_follow,
                          robots_noimageindex: translationRow.robots_noimageindex,
                          robots_meta_json: pageRow?.robots_meta_json,
                        },
                        { seoPro: seoProStatic, entry: pageRow }
                      )
                    : '';
                  const staticDefaultLd =
                    seoProStatic?.modules?.schema === false
                      ? null
                      : translationRow
                      ? buildEntryJsonLd(
                          { ...translationRow, post_type: 'page', published_at: pageRow?.published_at, updated_at: pageRow?.updated_at },
                          {
                            siteUrl: origin,
                            siteName: staticSiteName,
                            siteLogo: String(siteCfg?.site_logo || ''),
                            lang: staticLang,
                            canonicalUrl: staticPageUrl,
                            homeUrl: staticHomeUrl,
                            includeGraph: true,
                            seoPro: seoProStatic,
                            siteConfig: siteCfg,
                          }
                        )
                      : buildPageGraphJsonLd({
                          pageType: 'WebPage',
                          siteUrl: origin,
                          siteName: staticSiteName,
                          siteLogo: String(siteCfg?.site_logo || ''),
                          homeUrl: staticHomeUrl,
                          lang: staticLang,
                          url: staticPageUrl,
                          title: staticSiteName,
                          description: String(siteCfg?.tagline || ''),
                          seoPro: seoProStatic,
                          siteConfig: siteCfg,
                        });
                  const transformed = applyStaticPageOverlay(workingHtml, {
                    pageRow,
                    translationRow,
                    lang: staticLang,
                    injectEmbed: true,
                    defaultJsonLd: staticDefaultLd,
                    robotsDirective: pageRobotsStr,
                    analytics:
                      isPageDraftOrHidden || relLower === '404.html' || relLower === '500.html'
                        ? null
                        : staticAnalytics,
                  });
                  return {
                    html: transformed,
                    ...(isPageDraftOrHidden ? { cacheControl: 'private, no-store' } : {}),
                    extraHeaders: {
                      ...(isHttps ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
                      ...(pageRobotsStr && pageRobotsStr.includes('noindex') ? { 'X-Robots-Tag': pageRobotsStr } : {}),
                    },
                  };
                },
              });
            }
          }
        }
      }
    }

    // 2B. Auto-served single-folder `./frontend/` with full server-side SEO <head> & JSON-LD injection
    if (!webResp && autoFrontendDir && (req.method === 'GET' || req.method === 'HEAD')) {
      const siteCfg = await getSetting(ctx, 'site_config').catch(() => null);
      webResp = await tryServeAutoFrontend(req, url, siteCfg);
    }

    // 3. Remaining Vyplo public assets (/assets/* fallback)
    if (!webResp) {
      webResp = await tryServePublicAsset(url.pathname, req.method, {}, proto === 'https');
    }

    if (!webResp) {
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const isUploadRoute =
        url.pathname === '/api/admin/media/upload' ||
        url.pathname === '/api/admin/media/edit-image' ||
        url.pathname === '/api/v1/media' ||
        url.pathname === '/wp-json/wp/v2/media' ||
        url.pathname === '/api/admin/import' ||
        url.pathname.startsWith('/api/admin/import/') ||
        url.pathname === '/admin/setup';
      const maxBodyBytes = isUploadRoute ? 26 * 1024 * 1024 : 2 * 1024 * 1024;
      const rawCl = req.headers['content-length'];
      if (hasBody && rawCl !== undefined && rawCl !== '') {
        const cl = Number(rawCl);
        if (!Number.isFinite(cl) || cl < 0) {
          res.statusCode = 400;
          res.setHeader('Connection', 'close');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.end(JSON.stringify({ ok: false, error: 'Invalid Content-Length header' }), () => {
            const t = setTimeout(() => { if (!req.destroyed) req.destroy(); }, 150);
            if (typeof t.unref === 'function') t.unref();
          });
          return;
        }
        if (cl > maxBodyBytes) {
          res.statusCode = 413;
          res.setHeader('Connection', 'close');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.end(JSON.stringify({ ok: false, error: 'Payload Too Large' }), () => {
            const t = setTimeout(() => { if (!req.destroyed) req.destroy(); }, 150);
            if (typeof t.unref === 'function') t.unref();
          });
          return;
        }
      }

      const hasIncomingStream =
        hasBody &&
        (Boolean(req.headers['transfer-encoding']) || Number(req.headers['content-length'] || 0) > 0);
      let reqBodyStream = undefined;
      let bodyCapExceeded = false;
      let streamEnded = false;
      if (hasIncomingStream) {
        let seen = 0;
        const limiter = new TransformStream({
          transform(chunk, controller) {
            seen += chunk.byteLength;
            if (seen > maxBodyBytes) {
              bodyCapExceeded = true;
              const err = new Error('Payload Too Large');
              err.statusCode = 413;
              controller.error(err);
              req.destroy();
              return;
            }
            controller.enqueue(chunk);
          },
          flush() {
            streamEnded = true;
          },
        });
        reqBodyStream = Readable.toWeb(req).pipeThrough(limiter);
      }

      const fwdHeaders = { ...req.headers };
      delete fwdHeaders['x-vyplo-remote-addr'];
      fwdHeaders['x-vyplo-remote-addr'] = req.socket?.remoteAddress || '127.0.0.1';
      const reqInit = {
        method: req.method,
        headers: fwdHeaders,
      };
      if (reqBodyStream) {
        reqInit.body = reqBodyStream;
        reqInit.duplex = 'half';
      }
      const webReq = new Request(url.toString(), reqInit);
      const reqCtx = origin === ctx.siteUrl ? ctx : { ...ctx, siteUrl: origin };
      webResp = await handleRequest(webReq, reqCtx);
      if (bodyCapExceeded && webResp.status === 400) {
        webResp = new Response(JSON.stringify({ ok: false, error: 'Payload Too Large' }), {
          status: 413,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      if (
        staticHostDir &&
        webResp.status === 404 &&
        (req.method === 'GET' || req.method === 'HEAD')
      ) {
        const lowerPath404 = url.pathname.toLowerCase();
        const isInternalOrAsset404 =
          lowerPath404 === '/api' ||
          lowerPath404.startsWith('/api/') ||
          lowerPath404.startsWith('/admin') ||
          lowerPath404.startsWith('/media/') ||
          lowerPath404.startsWith('/assets/') ||
          lowerPath404.startsWith('/_vyplo/') ||
          lowerPath404 === '/wp-json' ||
          lowerPath404.startsWith('/wp-json/');
        if (!isInternalOrAsset404) {
          const siteCfg404 = reqSiteCfgLoaded
            ? reqSiteCfg
            : await getSetting(ctx, 'site_config').catch(() => null);
          if (normalizeSiteMode(siteCfg404?.site_mode, 'fullstack') === 'static_host') {
            const custom404Html = await readSafeStaticTextFile(staticHostDir, '404.html');
            if (custom404Html !== null) {
              const defaultLang404 = siteCfg404?.default_lang || siteCfg404?.primary_author_lang || 'en';
              const wrapped404 = applyDynamicFrontendHeadOverlay(custom404Html, {
                robots: 'noindex, nofollow',
                lang: defaultLang404,
                routeType: 'page',
                injectEmbed: true,
                analytics: null,
              });
              const headers404 = new Headers({
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Length': String(Buffer.byteLength(wrapped404, 'utf8')),
                'Cache-Control': 'no-store',
                'X-Robots-Tag': 'noindex, nofollow',
              });
              applySecurityHeaders(headers404, { isHtml: true, isHttps: proto === 'https' });
              try {
                await webResp.body?.cancel?.();
              } catch {}
              webResp = new Response(req.method === 'HEAD' ? null : wrapped404, {
                status: 404,
                headers: headers404,
              });
            }
          }
        }
      }
      const unreadStream = Boolean(hasIncomingStream && !streamEnded && !req.complete && !req.destroyed);
      if (unreadStream) {
        const clVal = Number(req.headers['content-length'] || 0);
        if (Number.isFinite(clVal) && clVal > 0 && clVal <= 65536 && reqBodyStream && !reqBodyStream.locked) {
          // Drain small unread POST bodies gracefully so reverse proxies (LiteSpeed/hcdn/Nginx) keep HTTP keep-alive intact instead of throwing 503
          try {
            const reader = reqBodyStream.getReader();
            const drainPromise = (async () => {
              while (true) {
                const { done } = await reader.read();
                if (done) break;
              }
            })();
            await Promise.race([
              drainPromise,
              new Promise((resolve) => {
                const t = setTimeout(resolve, 400);
                if (typeof t.unref === 'function') t.unref();
              }),
            ]);
            try { reader.releaseLock(); } catch {}
          } catch {}
        }
        if (!streamEnded && !req.complete && !req.destroyed) {
          try { await reqBodyStream?.cancel?.(); } catch {}
          res.setHeader('Connection', 'close');
        }
      }
    }

    res.statusCode = webResp.status;
    const setCookies = typeof webResp.headers.getSetCookie === 'function' ? webResp.headers.getSetCookie() : [];
    webResp.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      res.setHeader(key, value);
    });
    if (setCookies.length) {
      res.setHeader('set-cookie', setCookies);
    }

    if (webResp.body && req.method !== 'HEAD') {
      if (typeof Readable.fromWeb === 'function') {
        const nodeStream = Readable.fromWeb(webResp.body);
        await new Promise((resolve) => {
          let finished = false;
          const done = () => {
            if (finished) return;
            finished = true;
            if (!nodeStream.destroyed) nodeStream.destroy();
            resolve();
          };
          nodeStream.on('error', () => {
            if (!res.headersSent) res.statusCode = 500;
            if (!res.writableEnded) res.end();
            done();
          });
          res.on('close', done);
          res.on('finish', done);
          nodeStream.pipe(res);
        });
      } else {
        const buf = Buffer.from(await webResp.arrayBuffer());
        await new Promise((resolve) => res.end(buf, resolve));
      }
    } else {
      if (webResp.body) {
        try { await webResp.body.cancel(); } catch {}
      }
      await new Promise((resolve) => res.end(resolve));
    }
    if (!req.complete && !req.destroyed) {
      const t = setTimeout(() => { if (!req.destroyed) req.destroy(); }, 150);
      if (typeof t.unref === 'function') t.unref();
    }
  } catch (err) {
    console.error('Node server error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }
    if (!res.writableEnded) res.end('Internal Server Error');
  }
});

server.headersTimeout = 10_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;
server.maxRequestsPerSocket = 100;

let shuttingDown = false;
function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const forceTimer = setTimeout(() => {
    try { ctx.db?.close?.(); } catch {}
    process.exit(0);
  }, 5000);
  if (typeof forceTimer.unref === 'function') forceTimer.unref();
  try {
    server.close(() => {
      clearTimeout(forceTimer);
      try { ctx.db?.close?.(); } catch {}
      process.exit(0);
    });
    if (typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
  } catch {
    clearTimeout(forceTimer);
    try { ctx.db?.close?.(); } catch {}
    process.exit(0);
  }
}

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

const onListen = async () => {
  const hostLabel = bindHost || 'localhost';
  const siteCfg = await getSetting(ctx, 'site_config').catch(() => null);
  const mode = normalizeSiteMode(siteCfg?.site_mode, 'fullstack');
  if (staticHostDir && mode === 'static_host') {
    console.log(`Vyplo running on http://${hostLabel}:${port} (Static Site Host: ${staticHostDir} | Admin: /admin)`);
  } else if (autoFrontendDir && mode !== 'headless' && fsSync.existsSync(path.join(autoFrontendDir, 'index.html'))) {
    console.log(`Vyplo running on http://${hostLabel}:${port} (Frontend: ${autoFrontendDir} | Admin: /admin)`);
  } else if (mode === 'headless') {
    console.log(`Vyplo running on http://${hostLabel}:${port} (Headless CMS mode | Admin: /admin)`);
  } else {
    console.log(`Vyplo running on http://${hostLabel}:${port} (Node.js portable mode)`);
  }
};
if (bindHost) {
  server.listen(port, bindHost, onListen);
} else {
  server.listen(port, onListen);
}
