/**
 * Vyplo Static Site Host — Hardened Single-Port Static File Server
 * Serves a user's existing static HTML/CSS/JS website alongside Vyplo Admin & API
 * on one single port when `site_mode === 'static_host'` and `VYPLO_STATIC_DIR` is set.
 *
 * Security guarantees:
 * - Zero runtime npm dependencies (pure Node.js built-ins)
 * - Strict path containment + segment-by-segment symlink refusal
 * - Uniform 404 denylist for dotfiles, .env, .local-data, storage, node_modules,
 *   PHP/server scripts, SQLite DBs, .bak backups, and Vyplo workspace meta files
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { resolveContainedPath } from './adapters/node.js';
import { extractStaticPageMetadata } from './core/static-pages.js';

const realpathNative = fs.realpath.native || fs.realpath;
const realpathSyncNative = fsSync.realpathSync.native || fsSync.realpathSync;

function isContainedReal(rootReal, targetReal) {
  const prefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
  return targetReal === rootReal || targetReal.startsWith(prefix);
}

export const STATIC_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.rss': 'application/rss+xml; charset=utf-8',
  '.atom': 'application/atom+xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonld': 'application/ld+json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.cur': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
};

const BLOCKED_ANY_DIR_SEGMENTS = new Set([
  'node_modules',
  '.local-data',
  '.git',
  '.claude',
  '.cursor',
  '.codex',
  '.vscode',
  '.idea',
  'vendor',
  'storage',
  'migrations',
  'bin',
  'tests',
  'deploy',
  'old',
  'backup',
  'backups',
  'archive',
  'archives',
  'tmp',
  'temp',
]);

const BLOCKED_SENSITIVE_FILES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'composer.json',
  'composer.lock',
  'wrangler.toml',
  'wrangler.json',
  'wrangler.jsonc',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'vyplo-embed-snippet.html',
  'vyplo-client.js',
  'vyplo-client.ts',
  'vyplo.d.ts',
  'vyplo.schema.json',
  'migration-manifest.json',
  'opencode.json',
  '.mcp.json',
  'mcp.json',
  'auth.json',
  'agents.md',
  'claude.md',
  'identity.md',
  'security.md',
  'vyplo_connect_guide.md',
  'readme.md',
  'tsconfig.json',
  'jsconfig.json',
  'angular.json',
  'vercel.json',
  'netlify.json',
]);

const BLOCKED_EXTENSIONS = new Set([
  '.php',
  '.phtml',
  '.php3',
  '.php4',
  '.php5',
  '.php7',
  '.php8',
  '.phps',
  '.phar',
  '.inc',
  '.cgi',
  '.pl',
  '.py',
  '.rb',
  '.asp',
  '.aspx',
  '.jsp',
  '.bak',
  '.old',
  '.orig',
  '.backup',
  '.save',
  '.swp',
  '.swo',
  '.tmp',
  '.dist',
  '.sqlite',
  '.sqlite3',
  '.sqlite-wal',
  '.sqlite-shm',
  '.sqlite-journal',
  '.sqlite3-wal',
  '.sqlite3-shm',
  '.sqlite3-journal',
  '.db',
  '.db-wal',
  '.db-shm',
  '.db-journal',
  '.wal',
  '.shm',
  '.sql',
  '.env',
  '.ini',
  '.conf',
  '.cfg',
  '.toml',
  '.lock',
  '.lockb',
  '.log',
  '.pem',
  '.key',
  '.crt',
  '.p12',
  '.pfx',
  '.sh',
  '.bash',
  '.zsh',
  '.ps1',
  '.bat',
  '.cmd',
  '.exe',
  '.dll',
  '.msi',
  '.htpasswd',
  '.htaccess',
  '.yml',
  '.yaml',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.cjs',
]);

const RESERVED_VYPLO_PREFIXES = [
  '/admin',
  '/api',
  '/media',
  '/wp-json',
  '/forms',
  '/preview',
];

const RESERVED_VYPLO_EXACT = new Set([
  '/embed.js',
  '/mcp',
  '/demo',
  '/health',
  '/llms.txt',
  '/llms-full.txt',
  '/vyplo-connect.md',
]);

function decodePathnameOnceLower(pathname) {
  const raw = String(pathname || '');
  let dec = raw;
  try {
    dec = decodeURIComponent(raw);
  } catch {
    dec = raw;
  }
  return dec.toLowerCase();
}

export function isVyploCoreAssetPath(pathname) {
  const low = decodePathnameOnceLower(pathname);
  return (
    low === '/embed.js' ||
    low.startsWith('/_vyplo/') ||
    low === '/assets/admin-editor.js' ||
    low === '/assets/embed.js'
  );
}

export function isReservedVyploRoute(pathname, searchParams = null, customLoginPath = '/admin/login') {
  const low = decodePathnameOnceLower(pathname);
  if (RESERVED_VYPLO_EXACT.has(low)) return true;
  if (RESERVED_VYPLO_PREFIXES.some((p) => low === p || low.startsWith(`${p}/`))) return true;
  if (isVyploCoreAssetPath(low)) return true;

  const customNorm = String(customLoginPath || '/admin/login').trim().replace(/\/+$/, '').toLowerCase();
  if (customNorm && customNorm !== '/' && (low === customNorm || low.startsWith(`${customNorm}/`))) {
    return true;
  }

  if (
    low === '/' &&
    searchParams &&
    searchParams.get('preview') === 'true' &&
    /^\d+$/.test(String(searchParams.get('p') || ''))
  ) {
    return true;
  }
  return false;
}

function isBlockedFileName(name) {
  const raw = String(name || '');
  if (!raw || /[.\s]+$/.test(raw) || /^\s+/.test(raw) || /~\d+(?:\.|$)/.test(raw)) return true;
  const clean = raw.toLowerCase();
  if (!clean) return true;
  if (clean.endsWith('.meta.json')) return true;
  if (clean.startsWith('.env')) return true;
  if (clean.startsWith('vyplo.proxy.')) return true;
  if (clean.startsWith('wrangler.')) return true;
  if (BLOCKED_SENSITIVE_FILES.has(clean)) return true;
  if (/\.sqlite(?:\d*(?:-(?:wal|shm|journal))?)?(?:\.|$)/i.test(clean)) return true;
  const ext = path.extname(clean).toLowerCase();
  if (ext && BLOCKED_EXTENSIONS.has(ext)) return true;
  return false;
}

export function isBlockedStaticSegments(rawSegments) {
  if (!Array.isArray(rawSegments)) return true;
  for (let i = 0; i < rawSegments.length; i += 1) {
    const rawSeg = String(rawSegments[i] || '');
    if (!rawSeg || /[.\s]+$/.test(rawSeg) || /^\s+/.test(rawSeg) || /~\d+(?:\.|$)/.test(rawSeg)) return true;
    if (rawSeg.includes('\0') || rawSeg.includes('\\') || rawSeg.includes(':')) return true;
    if (rawSeg === '.' || rawSeg === '..' || /^\.{2,}$/.test(rawSeg)) return true;

    const low = rawSeg.toLowerCase();
    if (low.startsWith('.')) {
      const allowedWellKnown = i === 0 && low === '.well-known' && rawSegments.length > 1;
      if (!allowedWellKnown) return true;
    }

    if (BLOCKED_ANY_DIR_SEGMENTS.has(low)) return true;
    if (BLOCKED_SENSITIVE_FILES.has(low)) return true;

    if (i === rawSegments.length - 1) {
      if (isBlockedFileName(rawSeg)) return true;
    }
  }
  return false;
}

export async function hasNoSymlinkInChain(rootAbs, targetAbs) {
  const rel = path.relative(rootAbs, targetAbs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  if (!rel) return true;
  const parts = rel.split(path.sep).filter(Boolean);
  let cursor = rootAbs;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    try {
      const lst = await fs.lstat(cursor);
      if (lst.isSymbolicLink()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function buildBlockedNotFoundResponse() {
  return new Response('Not Found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function getHeaderCaseInsensitive(reqHeaders, name) {
  if (!reqHeaders) return '';
  if (typeof reqHeaders.get === 'function') {
    return String(reqHeaders.get(name) || '');
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(reqHeaders)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v.join(', ') : String(v || '');
    }
  }
  return '';
}

function etagMatches(ifNoneMatchHeader, etag) {
  if (!ifNoneMatchHeader || !etag) return false;
  const clean = String(ifNoneMatchHeader).trim();
  if (clean === '*') return true;
  const normTarget = etag.replace(/^W\//i, '');
  return clean
    .split(',')
    .map((t) => t.trim())
    .some((t) => t === etag || t.replace(/^W\//i, '') === normTarget);
}

async function readSafeStaticFileResponse(rootAbs, rootReal, candidateAbs, method, transformHtml = null, reqHeaders = null) {
  if (!(await hasNoSymlinkInChain(rootAbs, candidateAbs))) return null;
  let realTarget;
  try {
    realTarget = await realpathNative(candidateAbs);
  } catch {
    return null;
  }
  if (!isContainedReal(rootReal, realTarget)) {
    return null;
  }

  const realRel = path.relative(rootReal, realTarget);
  const realSegments = realRel.split(path.sep).filter(Boolean);
  if (realSegments.length === 0 || isBlockedStaticSegments(realSegments)) {
    return buildBlockedNotFoundResponse();
  }

  let stat;
  try {
    stat = await fs.stat(realTarget);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;

  const ext = path.extname(realTarget).toLowerCase();
  const isHtml = ext === '.html' || ext === '.htm';
  const isSvg = ext === '.svg';
  const isHtmlOrCode = isHtml || ext === '.js' || ext === '.mjs' || ext === '.css';
  let cacheControl = isHtmlOrCode ? 'public, max-age=0, must-revalidate' : 'public, max-age=3600';

  let bodyBuf = null;
  let contentLength = stat.size;
  let etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
  let extraHeaders = {};

  if (isHtml && typeof transformHtml === 'function') {
    const rawHtml = await fs.readFile(realTarget, 'utf8');
    const relNormalized = realRel.replace(/\\/g, '/');
    const tr = await transformHtml({ html: rawHtml, relPath: relNormalized, method });
    if (tr && tr.status === 404) {
      return buildBlockedNotFoundResponse();
    }
    if (tr && typeof tr.cacheControl === 'string' && tr.cacheControl) {
      cacheControl = tr.cacheControl;
    }
    if (tr && tr.extraHeaders && typeof tr.extraHeaders === 'object') {
      extraHeaders = tr.extraHeaders;
    }
    const finalHtml = typeof tr?.html === 'string' ? tr.html : rawHtml;
    const outBuf = Buffer.from(finalHtml, 'utf8');
    contentLength = outBuf.byteLength;
    bodyBuf = method === 'HEAD' ? null : outBuf;
    const isNoStore = cacheControl.toLowerCase().includes('no-store');
    if (isNoStore) {
      etag = '';
    } else {
      const digest = crypto.createHash('sha256').update(outBuf).digest('base64url').slice(0, 16);
      etag = `W/"${contentLength}-${digest}"`;
    }
  } else {
    bodyBuf = method === 'HEAD' ? null : await fs.readFile(realTarget);
  }

  const baseHeaders = {
    'Content-Type': STATIC_MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
  if (isSvg) {
    baseHeaders['Content-Security-Policy'] = "default-src 'none'; sandbox";
  } else if (isHtml) {
    baseHeaders['X-Frame-Options'] = 'SAMEORIGIN';
    baseHeaders['Content-Security-Policy'] = "base-uri 'self'; object-src 'none'; frame-ancestors 'self'";
  }
  for (const [k, v] of Object.entries(extraHeaders)) {
    if (v !== undefined && v !== null) baseHeaders[k] = String(v);
  }
  if (etag) {
    baseHeaders.ETag = etag;
    const ifNoneMatch = getHeaderCaseInsensitive(reqHeaders, 'if-none-match');
    if (etagMatches(ifNoneMatch, etag)) {
      return new Response(null, { status: 304, headers: baseHeaders });
    }
  }

  baseHeaders['Content-Length'] = String(contentLength);
  return new Response(bodyBuf, {
    status: 200,
    headers: baseHeaders,
  });
}

/**
 * Attempts to serve a safe static file from `staticHostDir` for a GET/HEAD request.
 * Returns:
 * - `Response` (200 file, 304 not modified, 301 trailing-slash redirect, or 404 security-blocked)
 * - `null` if no static file matched (caller may fall through to Vyplo router for redirects/robots/404)
 */
export async function tryServeStaticHostFile(staticHostDir, pathname, { method = 'GET', search = '', headers = null, transformHtml = null } = {}) {
  if (!staticHostDir) return null;
  if (method !== 'GET' && method !== 'HEAD') return null;

  const rawPath = String(pathname || '/');
  if (rawPath.includes('\0') || rawPath.includes('\\')) {
    return buildBlockedNotFoundResponse();
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return buildBlockedNotFoundResponse();
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) {
    return buildBlockedNotFoundResponse();
  }

  const rootAbs = path.resolve(staticHostDir);
  let rootReal;
  try {
    rootReal = await realpathNative(rootAbs);
  } catch {
    return null;
  }

  const segments = decoded.split('/').filter(Boolean);
  if (segments.length > 0 && isBlockedStaticSegments(segments)) {
    return buildBlockedNotFoundResponse();
  }
  // If VYPLO_STATIC_DIR points directly at Vyplo's own repository root, never serve internal src/ or scripts/
  if (
    segments.length > 0 &&
    (segments[0].toLowerCase() === 'src' || segments[0].toLowerCase() === 'scripts') &&
    fsSync.existsSync(path.join(rootAbs, 'src', 'node-server.mjs')) &&
    fsSync.existsSync(path.join(rootAbs, 'src', 'static-host.mjs'))
  ) {
    return buildBlockedNotFoundResponse();
  }

  const hasTrailingSlash = decoded.endsWith('/');

  // Root index: `/`
  if (segments.length === 0) {
    for (const idxName of ['index.html', 'index.htm']) {
      const idxPath = path.join(rootAbs, idxName);
      const resp = await readSafeStaticFileResponse(rootAbs, rootReal, idxPath, method, transformHtml, headers);
      if (resp) return resp;
    }
    return null;
  }

  const relPath = segments.join('/');
  const resolved = resolveContainedPath(rootAbs, relPath);
  if (!resolved) {
    return buildBlockedNotFoundResponse();
  }

  // If URL ends with `/`, serve `<dir>/index.html`, `<dir>/index.htm`, or clean-URL `<relPath>.html`/`.htm`
  if (hasTrailingSlash) {
    for (const idxName of ['index.html', 'index.htm']) {
      const idxCandidate = resolveContainedPath(rootAbs, `${relPath}/${idxName}`);
      if (!idxCandidate) continue;
      const resp = await readSafeStaticFileResponse(rootAbs, rootReal, idxCandidate, method, transformHtml, headers);
      if (resp) return resp;
    }
    const lastExt = path.extname(segments[segments.length - 1]).toLowerCase();
    if (!lastExt || !STATIC_MIME_TYPES[lastExt]) {
      for (const htmlExt of ['.html', '.htm']) {
        const htmlFallback = resolveContainedPath(rootAbs, `${relPath}${htmlExt}`);
        if (htmlFallback) {
          const resp = await readSafeStaticFileResponse(rootAbs, rootReal, htmlFallback, method, transformHtml, headers);
          if (resp) return resp;
        }
      }
    }
    return null;
  }

  // Exact file match or directory redirect (`/about` -> `/about/`)
  let lst = null;
  try {
    lst = await fs.lstat(resolved);
  } catch {
    lst = null;
  }

  if (lst) {
    if (lst.isSymbolicLink()) {
      return buildBlockedNotFoundResponse();
    }
    if (lst.isFile()) {
      return await readSafeStaticFileResponse(rootAbs, rootReal, resolved, method, transformHtml, headers);
    }
    if (lst.isDirectory()) {
      for (const idxName of ['index.html', 'index.htm']) {
        const idxCandidate = path.join(resolved, idxName);
        if (!(await hasNoSymlinkInChain(rootAbs, idxCandidate))) continue;
        try {
          const ist = await fs.stat(idxCandidate);
          if (ist.isFile()) {
            const safeLocPath = '/' + segments.map((s) => encodeURIComponent(s)).join('/') + '/';
            const safeSearch = typeof search === 'string' && search.startsWith('?') && !/[\r\n]/.test(search) ? search : '';
            return new Response(null, {
              status: 301,
              headers: {
                Location: `${safeLocPath}${safeSearch}`,
                'X-Content-Type-Options': 'nosniff',
              },
            });
          }
        } catch {}
      }
      // Fall through if directory has no index.html so clean URL `<dir>.html` can still match
    }
  }

  // Clean URL `.html` / `.htm` fallback (`/about` -> `about.html` or `about.htm`)
  const lastExt = path.extname(segments[segments.length - 1]).toLowerCase();
  if (!lastExt || !STATIC_MIME_TYPES[lastExt]) {
    for (const htmlExt of ['.html', '.htm']) {
      const htmlCandidate = resolveContainedPath(rootAbs, `${relPath}${htmlExt}`);
      if (htmlCandidate) {
        const resp = await readSafeStaticFileResponse(rootAbs, rootReal, htmlCandidate, method, transformHtml, headers);
        if (resp) return resp;
      }
    }
  }

  return null;
}

const SKIPPED_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  '.local-data',
  '.claude',
  '.cursor',
  '.codex',
  '.vscode',
  '.idea',
  'storage',
  'old',
  'backup',
  'backups',
  'archive',
  'archives',
  'tmp',
  'temp',
  'vendor',
  'dist',
  'build',
  'migrations',
  'tests',
  'bin',
  'deploy',
]);

const SKIPPED_SCAN_FILES = new Set([
  'vyplo-embed-snippet.html',
  '404.html',
  '500.html',
]);

const SITE_VERIFICATION_HTML_RE = /^(?:google[0-9a-f]{8,}|yandex_[0-9a-f]{8,})\.html$/i;

/**
 * Safely scans a static site root directory for public `.html` / `.htm` pages
 * (skipping `old/`, PHP subdirectories, dotfiles, symlinks, site-verification files, and Vyplo helper snippets).
 */
export function scanStaticHtmlPagesSync(
  staticRootDir,
  { maxFiles = 200, maxDepth = 5, maxBytes = 512 * 1024, excludeRelPaths = null } = {}
) {
  const excludedSet = excludeRelPaths instanceof Set ? excludeRelPaths : null;
  const rootAbs = path.resolve(String(staticRootDir || '.'));
  if (!fsSync.existsSync(rootAbs) || !fsSync.statSync(rootAbs).isDirectory()) return [];
  let rootReal;
  try {
    rootReal = realpathSyncNative(rootAbs);
  } catch {
    return [];
  }

  const found = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth || found.length >= maxFiles) return;
    let entries;
    try {
      entries = fsSync.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    // Skip any subdirectory containing .php files (e.g. internal PHP tools)
    if (depth > 0) {
      const hasPhp = entries.some((e) => e.isFile() && !e.isSymbolicLink() && e.name.toLowerCase().endsWith('.php'));
      if (hasPhp) return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (found.length >= maxFiles) break;
      if (entry.isSymbolicLink()) continue;
      const lowerName = entry.name.toLowerCase();
      if (lowerName.startsWith('.')) continue;
      const absPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (SKIPPED_SCAN_DIRS.has(lowerName) || isBlockedStaticSegments([entry.name])) continue;
        try {
          const rp = realpathSyncNative(absPath);
          if (!isContainedReal(rootReal, rp)) continue;
        } catch {
          continue;
        }
        walk(absPath, depth + 1);
      } else if (entry.isFile()) {
        if (!lowerName.endsWith('.html') && !lowerName.endsWith('.htm')) continue;
        if (SKIPPED_SCAN_FILES.has(lowerName) || SITE_VERIFICATION_HTML_RE.test(lowerName)) continue;
        try {
          const rp = realpathSyncNative(absPath);
          if (!isContainedReal(rootReal, rp)) continue;
          const st = fsSync.statSync(rp);
          if (st.size > maxBytes) continue;
          const relPath = path.relative(rootReal, rp).replace(/\\/g, '/');
          if (excludedSet && excludedSet.has(relPath)) continue;
          const segs = relPath.split('/').filter(Boolean);
          if (isBlockedStaticSegments(segs)) continue;
          const html = fsSync.readFileSync(rp, 'utf8');
          if (!/<(?:html|body|h1|main|section|article|div)/i.test(html)) continue;
          found.push(extractStaticPageMetadata(html, relPath));
        } catch {
          continue;
        }
      }
    }
  };

  walk(rootAbs, 0);
  // Sort so root index.html is always first, then alphabetical by publicUrl
  found.sort((a, b) => {
    if (a.publicUrl === '/') return -1;
    if (b.publicUrl === '/') return 1;
    return a.publicUrl.localeCompare(b.publicUrl);
  });
  return found;
}

export async function readSafeStaticTextFile(staticHostDir, relPath, { maxBytes = 2 * 1024 * 1024 } = {}) {
  if (!staticHostDir) return null;
  const cleanRel = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!cleanRel) return null;
  const segs = cleanRel.split('/').filter(Boolean);
  if (segs.length === 0 || isBlockedStaticSegments(segs)) return null;
  const rootAbs = path.resolve(staticHostDir);
  const resolved = resolveContainedPath(rootAbs, cleanRel);
  if (!resolved) return null;
  if (!(await hasNoSymlinkInChain(rootAbs, resolved))) return null;
  try {
    const rootReal = await realpathNative(rootAbs);
    const realTarget = await realpathNative(resolved);
    if (!isContainedReal(rootReal, realTarget)) return null;
    const realRel = path.relative(rootReal, realTarget);
    const realSegs = realRel.split(path.sep).filter(Boolean);
    if (realSegs.length === 0 || isBlockedStaticSegments(realSegs)) return null;
    const st = await fs.stat(realTarget);
    if (!st.isFile() || st.size > maxBytes) return null;
    return await fs.readFile(realTarget, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Portable adapter attached to `ctx.staticFiles` in Node.js mode when `VYPLO_STATIC_DIR` is configured.
 */
export function createStaticFilesAdapter(staticHostDir) {
  if (!staticHostDir) return null;
  const rootAbs = path.resolve(staticHostDir);
  return {
    rootDir: rootAbs,
    async readPageHtml(relPath) {
      return await readSafeStaticTextFile(rootAbs, relPath, { maxBytes: 1024 * 1024 });
    },
    async scanPages() {
      return scanStaticHtmlPagesSync(rootAbs);
    },
  };
}
