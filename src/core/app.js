/**
 * Portable HTTP Request Handler
 * Shared identically between Cloudflare Workers (worker.js) and Node.js (node-server.mjs).
 */

import { routeRequest } from './router.js';
import { getSetting } from './site-config.js';
import { applySecurityHeaders, isDangerousMediaMime, SAFE_INLINE_MEDIA_MIMES } from './security.js';

function isCanonicalStorageKey(key) {
  if (!key || typeof key !== 'string' || key.length > 512) return false;
  if (key.includes('\0') || key.includes('\\') || key.includes(':') || key.startsWith('/') || key.endsWith('/') || key.includes('//')) {
    return false;
  }
  const segments = key.split('/');
  for (const seg of segments) {
    if (!seg || /^\.+$/.test(seg)) return false;
    if (/[.\s]+$/.test(seg) || /^\s+/.test(seg) || /~\d+(?:\.|$)/.test(seg)) return false;
    if (seg.toLowerCase().replace(/[.\s]+$/, '').endsWith('.meta.json')) return false;
  }
  return true;
}

function parseRangeHeader(rangeHeader, totalSize) {
  if (typeof rangeHeader !== 'string' || !Number.isFinite(totalSize) || totalSize <= 0) return null;
  const m = rangeHeader.trim().match(/^bytes=(?:(\d+)-(\d*)|-(\d+))$/);
  if (!m) return null;
  if (m[3] !== undefined) {
    const suffixLen = Number(m[3]);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return null;
    const length = Math.min(suffixLen, totalSize);
    const offset = totalSize - length;
    return length > 0 ? { offset, length } : null;
  }
  const start = Number(m[1]);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return null;
  const end = m[2] !== '' ? Math.min(Number(m[2]), totalSize - 1) : totalSize - 1;
  if (!Number.isSafeInteger(end) || start > end) return null;
  return { offset: start, length: end - start + 1 };
}

function isSafeStaticAssetSubpath(subpath) {
  if (!subpath || typeof subpath !== 'string' || subpath.length > 512) return false;
  let decoded;
  try { decoded = decodeURIComponent(subpath); } catch { return false; }
  if (!decoded || decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':') || decoded.includes('//')) return false;
  const segs = decoded.split('/');
  return !segs.some((s) => !s || /^\.+$/.test(s) || s.startsWith('.') || /[.\s]+$/.test(s));
}

function errorResponse(body, status, isHttps, extraHeaders = null) {
  const headers = new Headers(extraHeaders || undefined);
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  applySecurityHeaders(headers, { isApi: true, isHttps });
  return new Response(body, { status, headers });
}

async function handleMediaRequest(request, ctx, key, isHttps = false) {
  if (!ctx.storage || !isCanonicalStorageKey(key)) {
    return errorResponse('Bad Request', 400, isHttps);
  }
  if (request.method === 'OPTIONS') {
    const headers = new Headers({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Max-Age': '86400',
    });
    applySecurityHeaders(headers, { isApi: true, isHttps });
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return errorResponse('Method Not Allowed', 405, isHttps, { Allow: 'GET, HEAD, OPTIONS' });
  }

  const seoGlobal = await getSetting(ctx, 'seo_global');
  const mediaMeta = await ctx.db.first(
    'SELECT mime_type, robots_noimageindex FROM media WHERE lower(storage_key) = lower(?) ORDER BY CASE WHEN storage_key = ? THEN 0 ELSE 1 END LIMIT 1',
    [key, key]
  );

  if (request.method === 'HEAD') {
    let head;
    try { head = await ctx.storage.head(key); } catch { return errorResponse('Bad Request', 400, isHttps); }
    if (!head) return errorResponse('Not Found', 404, isHttps);
    const resolvedMime = mediaMeta?.mime_type || head.contentType || 'application/octet-stream';
    const baseMime = String(resolvedMime).toLowerCase().split(';')[0].trim();
    const dangerous = isDangerousMediaMime(resolvedMime, key);
    const headers = new Headers();
    headers.set('Content-Type', resolvedMime);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    headers.set('Content-Length', String(head.size));
    applySecurityHeaders(headers, { isMedia: true, isDangerousMedia: dangerous, isHttps });
    if (!dangerous) {
      headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
      headers.set('Access-Control-Allow-Origin', '*');
    }
    if (!dangerous && !SAFE_INLINE_MEDIA_MIMES.has(baseMime)) {
      headers.set('Content-Disposition', 'attachment');
    }
    if (head.etag) headers.set('ETag', head.etag);
    if (!seoGlobal.allow_indexing || mediaMeta?.robots_noimageindex) {
      headers.set('X-Robots-Tag', 'noimageindex, noindex');
    }
    return new Response(null, { status: 200, headers });
  }

  const rangeHeader = request.headers.get('Range');
  let rangeOpt = null;
  if (rangeHeader) {
    let head;
    try { head = await ctx.storage.head(key); } catch { return errorResponse('Bad Request', 400, isHttps); }
    if (!head) return errorResponse('Not Found', 404, isHttps);
    rangeOpt = parseRangeHeader(rangeHeader, head.size);
    if (!rangeOpt) {
      return errorResponse('Range Not Satisfiable', 416, isHttps, {
        'Content-Range': `bytes */${head.size}`,
      });
    }
  }

  let obj;
  try {
    obj = await ctx.storage.get(key, rangeOpt ? { range: rangeOpt } : {});
  } catch {
    return errorResponse('Bad Request', 400, isHttps);
  }
  if (!obj) return errorResponse('Not Found', 404, isHttps);

  const resolvedMime = mediaMeta?.mime_type || obj.contentType || 'application/octet-stream';
  const baseMime = String(resolvedMime).toLowerCase().split(';')[0].trim();
  const dangerous = isDangerousMediaMime(resolvedMime, key);
  const headers = new Headers();
  headers.set('Content-Type', resolvedMime);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  applySecurityHeaders(headers, { isMedia: true, isDangerousMedia: dangerous, isHttps });
  if (!dangerous) {
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    headers.set('Access-Control-Allow-Origin', '*');
  }
  if (!dangerous && !SAFE_INLINE_MEDIA_MIMES.has(baseMime)) {
    headers.set('Content-Disposition', 'attachment');
  }
  if (obj.etag) headers.set('ETag', obj.etag);

  if (!seoGlobal.allow_indexing || mediaMeta?.robots_noimageindex) {
    headers.set('X-Robots-Tag', 'noimageindex, noindex');
  }

  if (rangeOpt && obj.range) {
    const start = Number(obj.range.offset);
    const length = Number(obj.range.length);
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(length) ||
      length <= 0 ||
      start < 0 ||
      start >= obj.size ||
      start + length > obj.size
    ) {
      try { await obj.body?.cancel?.(); } catch {}
      return errorResponse('Range Not Satisfiable', 416, isHttps, {
        'Content-Range': `bytes */${obj.size}`,
      });
    }
    const end = start + length - 1;
    headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
    headers.set('Content-Length', String(length));
    return new Response(obj.body, { status: 206, headers });
  }

  headers.set('Content-Length', String(obj.size));
  return new Response(obj.body, { status: 200, headers });
}

export async function handleRequest(request, ctx) {
  let isHttps = false;
  try {
    const url = new URL(request.url);
    isHttps = url.protocol === 'https:';

    // 1. Media streaming from R2 / local storage (/media/*)
    if (url.pathname.startsWith('/media/')) {
      let key;
      try { key = decodeURIComponent(url.pathname.slice('/media/'.length)); } catch { return errorResponse('Bad Request', 400, isHttps); }
      if (!isCanonicalStorageKey(key)) {
        return errorResponse('Bad Request', 400, isHttps);
      }
      return await handleMediaRequest(request, ctx, key, isHttps);
    }

    // 1b. Browser favicon (/favicon.ico) — serve /assets/favicon.svg directly on Workers or 302 fallback
    if (url.pathname === '/favicon.ico') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return errorResponse('Method Not Allowed', 405, isHttps, { Allow: 'GET, HEAD' });
      }
      if (ctx.assets) {
        try {
          const assetUrl = new URL('/assets/favicon.svg', url.origin);
          const assetResp = await ctx.assets.fetch(new Request(assetUrl.toString(), request));
          if (assetResp && (assetResp.status === 200 || assetResp.status === 304)) {
            const headers = new Headers(assetResp.headers);
            if (assetResp.status === 200) {
              headers.set('Content-Type', 'image/svg+xml; charset=utf-8');
            }
            headers.set('Cache-Control', 'public, max-age=86400');
            headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
            applySecurityHeaders(headers, { isHttps });
            if (request.method === 'HEAD') {
              try { await assetResp.body?.cancel?.(); } catch {}
              return new Response(null, { status: assetResp.status, headers });
            }
            return new Response(assetResp.body, { status: assetResp.status, headers });
          }
          try { await assetResp?.body?.cancel?.(); } catch {}
        } catch {}
      }
      const headers = new Headers({
        Location: '/_vyplo/assets/favicon.svg',
        'Cache-Control': 'public, max-age=86400',
      });
      applySecurityHeaders(headers, { isApi: true, isHttps });
      return new Response(null, { status: 302, headers });
    }

    // 2. Universal embed script (/embed.js) & static assets on Cloudflare Workers
    if (url.pathname === '/embed.js' && ctx.assets) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return errorResponse('Method Not Allowed', 405, isHttps, { Allow: 'GET, HEAD' });
      }
      const assetUrl = new URL('/assets/embed.js', url.origin);
      const assetResp = await ctx.assets.fetch(new Request(assetUrl.toString(), request));
      const headers = new Headers(assetResp.headers);
      if (assetResp.status >= 400) {
        headers.set('Cache-Control', 'no-store');
        applySecurityHeaders(headers, { isApi: true, isHttps });
      } else {
        headers.set('Content-Type', 'application/javascript; charset=utf-8');
        headers.set('Access-Control-Allow-Origin', '*');
        headers.set('Cache-Control', 'public, max-age=3600');
        applySecurityHeaders(headers, { isHttps });
      }
      return new Response(assetResp.body, { status: assetResp.status, headers });
    }
    if (url.pathname.startsWith('/_vyplo/assets/') && ctx.assets) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return errorResponse('Method Not Allowed', 405, isHttps, { Allow: 'GET, HEAD' });
      }
      const sub = url.pathname.slice('/_vyplo/assets/'.length);
      if (!isSafeStaticAssetSubpath(sub)) {
        return errorResponse('Not Found', 404, isHttps);
      }
      const mappedUrl = new URL(`/assets/${sub}`, url.origin);
      const assetResp = await ctx.assets.fetch(new Request(mappedUrl.toString(), request));
      const headers = new Headers(assetResp.headers);
      if (assetResp.status >= 400) {
        headers.set('Cache-Control', 'no-store');
        applySecurityHeaders(headers, { isApi: true, isHttps });
      } else {
        applySecurityHeaders(headers, { isHttps });
        if (sub.toLowerCase().endsWith('.svg')) {
          headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
        }
      }
      return new Response(assetResp.body, { status: assetResp.status, headers });
    }
    if (url.pathname.startsWith('/assets/') && ctx.assets) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return errorResponse('Method Not Allowed', 405, isHttps, { Allow: 'GET, HEAD' });
      }
      const sub = url.pathname.slice('/assets/'.length);
      if (!isSafeStaticAssetSubpath(sub)) {
        return errorResponse('Not Found', 404, isHttps);
      }
      const assetResp = await ctx.assets.fetch(request);
      const headers = new Headers(assetResp.headers);
      if (assetResp.status >= 400) {
        headers.set('Cache-Control', 'no-store');
        applySecurityHeaders(headers, { isApi: true, isHttps });
      } else {
        applySecurityHeaders(headers, { isHttps });
        if (sub.toLowerCase().endsWith('.svg')) {
          headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
        }
      }
      return new Response(assetResp.body, { status: assetResp.status, headers });
    }

    // 3. SSR, Admin, API, Sitemaps & Robots
    const effectiveSiteUrl = (ctx.siteUrl || url.origin).replace(/\/+$/, '');
    const reqCtx = ctx._internalFetch
      ? (ctx.siteUrl ? ctx : { ...ctx, siteUrl: effectiveSiteUrl })
      : { ...ctx, siteUrl: effectiveSiteUrl, _internalFetch: (req) => handleRequest(req, reqCtx) };
    return await routeRequest(request, reqCtx);
  } catch (err) {
    console.error('Unhandled request error:', err);
    return errorResponse('Internal Server Error', 500, isHttps);
  }
}
