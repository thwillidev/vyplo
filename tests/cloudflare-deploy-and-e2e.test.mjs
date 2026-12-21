/**
 * Cloudflare Worker Runtime Simulation & Scenario 1+2 End-to-End Test Suite
 * (Zero Dependencies — uses node:test, node:assert/strict, node:sqlite)
 *
 * 100% LOCAL ONLY:
 * - Scenario 1: Real copy of `site/` (cleanly skipped if absent in public CI) wired via
 *   `connectProject(...)` in `static_host` mode on a real Node server (`src/node-server.mjs`),
 *   verifying Setup Wizard, login, user `/assets/vylolo/*` priority, Admin edit + duplicate +
 *   publish blog parity (`.blog-card` + `.article-prose`), custom `404.html` + `X-Robots-Tag`
 *   + `not_found_logs`, live `allow_indexing` `<meta name="robots">` toggle, and `/mcp`.
 * - Scenario 2: Faithful in-memory Cloudflare Worker runtime (`src/worker.js` `fetch()`)
 *   backed by `node:sqlite` D1 shim, in-memory R2 bucket shim, and `ASSETS` fetcher:
 *   applies all 11 migrations in `migrations/`, verifies `headless` Setup Wizard, R2 media
 *   upload + `/media/<key>` streaming (full + HEAD + Range), `/embed.js` CORS `*`, REST API v1
 *   (`/api/v1/posts`, `/api/v1/site`, `/api/v1/openapi.json`), `/mcp`, `/api/v1/forms/:slug/submit`,
 *   and custom secret admin login path (`admin_login_path`).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { connectProject } from '../bin/connect.mjs';
import worker from '../src/worker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SITE_SRC_DIR = path.join(REPO_ROOT, 'site');
const PUBLIC_DIR = path.join(REPO_ROOT, 'public');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'migrations');
const SERVER_ENTRY = path.join(REPO_ROOT, 'src', 'node-server.mjs');

// Valid 1x1 transparent PNG (67 bytes, valid magic + IHDR + IDAT + IEND CRCs)
const PNG_1X1_BYTES = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
  )
);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health`);
}

async function stopChildProcess(proc) {
  if (!proc) return;
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.once('close', resolve);
  });
  try {
    proc.kill('SIGTERM');
  } catch {}
  await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
  if (proc.exitCode === null && proc.signalCode === null) {
    try {
      proc.kill('SIGKILL');
    } catch {}
    await Promise.race([exited, new Promise((r) => setTimeout(r, 1000))]);
  }
}

function extractSessionCookie(res) {
  const rawList =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
  for (const raw of rawList) {
    const pair = String(raw || '').split(';')[0].trim();
    if (pair.startsWith('vy_session=') || pair.startsWith('__Host-vy_session=')) {
      return pair;
    }
  }
  const first = rawList[0] ? String(rawList[0]).split(';')[0].trim() : '';
  return first;
}

function extractApiTokenFromProfileHtml(html) {
  const m = String(html || '').match(/vy_[0-9a-f]{48}/);
  return m ? m[0] : '';
}

function extractRobotsMetaContent(html) {
  const m = String(html || '').match(/<meta\s+[^>]*name=["']robots["'][^>]*>/i);
  if (!m) return '';
  const cm = m[0].match(/content=["']([^"']*)["']/i);
  return cm ? cm[1].trim() : '';
}

// ============================================================================
// Faithful In-Memory Cloudflare Runtime Shims (D1, R2, ASSETS, ExecutionContext)
// ============================================================================

function createD1Shim(sqliteDb) {
  function makeStatement(sql, boundParams = []) {
    return {
      _sql: sql,
      _params: boundParams,
      bind(...params) {
        return makeStatement(sql, params);
      },
      async all() {
        const stmt = sqliteDb.prepare(sql);
        const results = stmt.all(...boundParams);
        return {
          results,
          success: true,
          meta: { changes: 0, last_row_id: 0 },
        };
      },
      async first(colName) {
        const stmt = sqliteDb.prepare(sql);
        const row = stmt.get(...boundParams) ?? null;
        if (!row) return null;
        if (typeof colName === 'string') {
          return Object.prototype.hasOwnProperty.call(row, colName) ? row[colName] : null;
        }
        return row;
      },
      async run() {
        const stmt = sqliteDb.prepare(sql);
        const res = stmt.run(...boundParams);
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(res.changes ?? 0),
            last_row_id: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : null,
          },
        };
      },
      async raw() {
        const stmt = sqliteDb.prepare(sql);
        const rows = stmt.all(...boundParams);
        return rows.map((r) => Object.values(r));
      },
    };
  }

  return {
    prepare(sql) {
      return makeStatement(sql, []);
    },
    async batch(statements) {
      if (!Array.isArray(statements)) {
        throw new TypeError('D1 batch expects an array of prepared statements');
      }
      sqliteDb.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const st of statements) {
          const stmt = sqliteDb.prepare(st._sql);
          const isSelect = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(st._sql);
          if (isSelect) {
            const results = stmt.all(...(st._params || []));
            out.push({ results, success: true, meta: { changes: 0, last_row_id: 0 } });
          } else {
            const res = stmt.run(...(st._params || []));
            out.push({
              results: [],
              success: true,
              meta: {
                changes: Number(res.changes ?? 0),
                last_row_id: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : null,
              },
            });
          }
        }
        sqliteDb.exec('COMMIT');
        return out;
      } catch (err) {
        try {
          sqliteDb.exec('ROLLBACK');
        } catch {}
        throw err;
      }
    },
    async exec(sql) {
      const t0 = Date.now();
      sqliteDb.exec(sql);
      return { count: 1, duration: Date.now() - t0 };
    },
  };
}

async function toUint8Array(value) {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value && typeof value.arrayBuffer === 'function') {
    return new Uint8Array(await value.arrayBuffer());
  }
  if (value && typeof value.getReader === 'function') {
    const reader = value.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      const u8 = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      chunks.push(u8);
      total += u8.byteLength;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  }
  return new Uint8Array(0);
}

function bytesToReadableStream(bytes) {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function createR2BucketShim() {
  const store = new Map();

  return {
    _store: store,
    async put(key, value, options = {}) {
      const bytes = await toUint8Array(value);
      const etag = crypto.createHash('md5').update(bytes).digest('hex');
      const entry = {
        key: String(key),
        bytes,
        size: bytes.byteLength,
        etag,
        httpEtag: `"${etag}"`,
        httpMetadata: options?.httpMetadata ? { ...options.httpMetadata } : {},
        customMetadata: options?.customMetadata ? { ...options.customMetadata } : {},
        uploaded: new Date(),
      };
      store.set(entry.key, entry);
      return {
        key: entry.key,
        size: entry.size,
        etag: entry.etag,
        httpEtag: entry.httpEtag,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        uploaded: entry.uploaded,
      };
    },
    async get(key, options = {}) {
      const entry = store.get(String(key));
      if (!entry) return null;
      let slice = entry.bytes;
      let rangeInfo = undefined;
      if (options && options.range) {
        const r = options.range;
        let offset = 0;
        let length = entry.size;
        if (typeof r.suffix === 'number') {
          length = Math.min(r.suffix, entry.size);
          offset = entry.size - length;
        } else {
          offset = Math.max(0, Number(r.offset || 0));
          length = r.length != null ? Math.min(Number(r.length), entry.size - offset) : entry.size - offset;
        }
        slice = entry.bytes.subarray(offset, offset + length);
        rangeInfo = { offset, length: slice.byteLength };
      }
      return {
        key: entry.key,
        size: entry.size,
        etag: entry.etag,
        httpEtag: entry.httpEtag,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        uploaded: entry.uploaded,
        range: rangeInfo,
        body: bytesToReadableStream(slice),
        async arrayBuffer() {
          return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
        },
        async text() {
          return new TextDecoder().decode(slice);
        },
      };
    },
    async head(key) {
      const entry = store.get(String(key));
      if (!entry) return null;
      return {
        key: entry.key,
        size: entry.size,
        etag: entry.etag,
        httpEtag: entry.httpEtag,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        uploaded: entry.uploaded,
      };
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(String(k));
    },
    async list(options = {}) {
      const prefix = String(options?.prefix || '');
      const limit = Number(options?.limit || 1000);
      const objects = [];
      for (const [k, entry] of store.entries()) {
        if (prefix && !k.startsWith(prefix)) continue;
        objects.push({
          key: entry.key,
          size: entry.size,
          etag: entry.etag,
          httpEtag: entry.httpEtag,
          httpMetadata: entry.httpMetadata,
          customMetadata: entry.customMetadata,
          uploaded: entry.uploaded,
        });
        if (objects.length >= limit) break;
      }
      return { objects, truncated: false, delimitedPrefixes: [] };
    },
  };
}

const MIME_BY_EXT = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

function createAssetsFetcher(publicRoot) {
  const resolvedRoot = path.resolve(publicRoot);
  return {
    async fetch(reqOrUrl) {
      const req = reqOrUrl instanceof Request ? reqOrUrl : new Request(reqOrUrl);
      const u = new URL(req.url);
      let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      if (!rel || rel.includes('..') || rel.includes('\0')) {
        return new Response('Not Found', { status: 404 });
      }
      const abs = path.resolve(resolvedRoot, rel);
      if (!abs.startsWith(resolvedRoot + path.sep) && abs !== resolvedRoot) {
        return new Response('Not Found', { status: 404 });
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        return new Response('Not Found', { status: 404 });
      }
      const bytes = fs.readFileSync(abs);
      const ext = path.extname(abs).toLowerCase();
      const ct = MIME_BY_EXT[ext] || 'application/octet-stream';
      return new Response(req.method === 'HEAD' ? null : bytes, {
        status: 200,
        headers: {
          'Content-Type': ct,
          'Content-Length': String(bytes.byteLength),
        },
      });
    },
  };
}

function createExecutionCtxShim() {
  const pending = [];
  return {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    passThroughOnException() {},
    async flush() {
      const snapshot = pending.splice(0, pending.length);
      if (snapshot.length) await Promise.all(snapshot);
    },
  };
}

// ============================================================================
// SCENARIO 1: Full Automated Replay on Real Copy of `site/` (static_host)
// ============================================================================

test('1. Scenario 1 Full Automated Replay (Real copy of site/ via connectProject + live Node static_host)', async (t) => {
  const siteIndex = path.join(SITE_SRC_DIR, 'index.html');
  if (!fs.existsSync(siteIndex)) {
    t.skip('site/index.html is not present in this checkout (excluded in public CI)');
    return;
  }

  const siteDir = makeTempDir('vyplo-scenario1-site-');
  let proc = null;

  try {
    // Copy real site/ while skipping heavy multi-MB zip/mp4/gif archives so test completes in <15s
    fs.cpSync(SITE_SRC_DIR, siteDir, {
      recursive: true,
      filter: (src) => {
        const lower = src.toLowerCase();
        if (lower.endsWith('.zip') || lower.endsWith('.mp4')) return false;
        const rel = path.relative(SITE_SRC_DIR, src).replace(/\\/g, '/').toLowerCase();
        if (rel.startsWith('assets/vylolo/packs/gifs')) return false;
        if (rel.startsWith('assets/demos')) return false;
        return true;
      },
    });

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Run exact `npx vyplo connect` flow in `static_host` mode
    const conn = connectProject(siteDir, {
      vyploUrl: baseUrl,
      defaultLang: 'en',
      agent: 'antigravity',
    });
    assert.equal(conn.ok, true, 'connectProject must succeed on real site/ copy');
    assert.equal(conn.siteMode, 'static_host', 'Static HTML site must wire in static_host mode');

    // Boot real Node server driven by `.env` created by connectProject()
    const childEnv = {
      ...process.env,
      VYPLO_DATA_DIR: path.join(siteDir, '.local-data'),
      VYPLO_STORAGE_DIR: path.join(siteDir, 'storage'),
    };
    delete childEnv.PORT;
    delete childEnv.SITE_URL;
    delete childEnv.VYPLO_STATIC_DIR;
    delete childEnv.VYPLO_SITE_MODE;
    delete childEnv.VYPLO_FRONTEND_DIR;

    let stderrLog = '';
    proc = spawn(process.execPath, [SERVER_ENTRY], {
      cwd: siteDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.stderr?.on('data', (chunk) => {
      stderrLog += String(chunk);
    });

    await waitForHealth(baseUrl, 10000);

    // 1. Complete Setup Wizard via HTTP POST
    const adminPassword = 'StrongPassword!2026';
    const setupRes = await fetch(`${baseUrl}/admin/setup`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/setup`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        site_name: 'Vyplo Official',
        tagline: 'Zero-Dependency Edge & AI-Native CMS',
        default_lang: 'en',
        site_mode: 'static_host',
        start_mode: 'existing',
        username: 'admin',
        email: 'admin@vyplo.test',
        display_name: 'Admin',
        password: adminPassword,
      }).toString(),
    });
    assert.equal(setupRes.status, 302, `Setup Wizard POST must redirect (stderr: ${stderrLog})`);

    // 2. Explicit Login via POST /admin/login
    const loginRes = await fetch(`${baseUrl}/admin/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/login`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        username: 'admin',
        password: adminPassword,
      }).toString(),
    });
    assert.equal(loginRes.status, 302, 'Admin login must redirect on valid credentials');
    const sessionCookie = extractSessionCookie(loginRes);
    assert.ok(sessionCookie.includes('='), 'Login must issue session cookie');

    const adminDash = await fetch(`${baseUrl}/admin`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(adminDash.status, 200, 'Authenticated /admin dashboard must return 200');

    // 3. GET / returns 200 and serves user's own /assets/vylolo/... file (200)
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200, 'GET / must return 200');
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('Vyplo'), 'Homepage HTML must serve real site/index.html');

    const vyloloAssetPath = path.join(siteDir, 'assets', 'vylolo', 'mood-404.jpg');
    assert.ok(fs.existsSync(vyloloAssetPath), 'Expected site/assets/vylolo/mood-404.jpg in copied site');
    const expectedVyloloBytes = fs.readFileSync(vyloloAssetPath);

    const vyloloRes = await fetch(`${baseUrl}/assets/vylolo/mood-404.jpg`);
    assert.equal(vyloloRes.status, 200, 'User /assets/vylolo/mood-404.jpg must return 200');
    const actualVyloloBytes = Buffer.from(await vyloloRes.arrayBuffer());
    assert.equal(actualVyloloBytes.byteLength, expectedVyloloBytes.byteLength, 'Served /assets/vylolo/ file size must match');
    assert.ok(actualVyloloBytes.equals(expectedVyloloBytes), 'Served /assets/vylolo/ bytes must match user file exactly');

    // 4. Edit an imported post title + duplicate + publish via Admin API -> verify /blog & /blog/<slug>/ parity
    const listBeforeRes = await fetch(`${baseUrl}/api/v1/posts?lang=en&limit=20`);
    assert.equal(listBeforeRes.status, 200);
    const listBeforeJson = await listBeforeRes.json();
    assert.equal(listBeforeJson.ok, true);
    assert.ok(Array.isArray(listBeforeJson.data) && listBeforeJson.data.length >= 1, 'connectProject must import site/blog posts');

    const targetPost =
      listBeforeJson.data.find((p) => p.slug === 'vyplo-1-0-is-live') || listBeforeJson.data[0];
    const origId = targetPost.id;
    const origSlug = targetPost.slug;
    const editedTitle = 'Vyplo 1.0 Edited Live Headline';

    // Edit existing post title via Admin API quick-edit
    const editRes = await fetch(`${baseUrl}/api/admin/content/quick-edit`, {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/posts`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        content_id: origId,
        lang: 'en',
        title: editedTitle,
        status: 'published',
      }),
    });
    assert.equal(editRes.status, 200, 'Admin quick-edit must return 200');
    const editJson = await editRes.json();
    assert.equal(editJson.ok, true);

    // Duplicate post via Admin API
    const dupRes = await fetch(`${baseUrl}/api/admin/content/duplicate`, {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/posts`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ id: origId }),
    });
    assert.equal(dupRes.status, 201, 'Admin duplicate must return 201');
    const dupJson = await dupRes.json();
    assert.equal(dupJson.ok, true);
    const dupId = dupJson.id;
    assert.ok(Number.isInteger(dupId) && dupId > 0, 'Duplicate must return new content id');

    // Publish duplicated post with a distinct title via Admin API quick-edit
    const dupTitle = 'Vyplo 1.0 Cloned Card Story';
    const pubDupRes = await fetch(`${baseUrl}/api/admin/content/quick-edit`, {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/posts`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        content_id: dupId,
        lang: 'en',
        title: dupTitle,
        status: 'published',
      }),
    });
    assert.equal(pubDupRes.status, 200, 'Publishing duplicated post must return 200');
    const pubDupJson = await pubDupRes.json();
    assert.equal(pubDupJson.ok, true);

    const listAfterRes = await fetch(`${baseUrl}/api/v1/posts?lang=en&limit=20`);
    const listAfterJson = await listAfterRes.json();
    const dupPost = listAfterJson.data.find((p) => p.id === dupId);
    assert.ok(dupPost && dupPost.slug, 'Published duplicate post must appear in /api/v1/posts');
    const dupSlug = dupPost.slug;

    // Verify /blog reflects both updated card + cloned .blog-card
    const blogRes = await fetch(`${baseUrl}/blog`);
    assert.equal(blogRes.status, 200, 'GET /blog must return 200');
    const blogHtml = await blogRes.text();
    assert.ok(blogHtml.includes(editedTitle), '/blog must reflect edited post title in place');
    assert.ok(blogHtml.includes(dupTitle), '/blog must render duplicated published post title');
    assert.ok(blogHtml.includes(`/blog/${dupSlug}/`), '/blog must link to duplicated post URL');
    const blogArticleCards = blogHtml.match(/<article\b[\s\S]*?<\/article>/gi) || [];
    const clonedCard = blogArticleCards.find((b) => b.includes(`/blog/${dupSlug}/`) || b.includes(dupTitle));
    assert.ok(clonedCard, '/blog must render duplicated post inside an <article> card');
    assert.ok(/\bclass="[^"]*\bblog-card\b/.test(clonedCard), 'Cloned card must match .blog-card template');
    assert.equal(clonedCard.includes('article-card'), false, 'Cloned card must NOT fall back to generic .article-card');

    // Verify /blog/<origSlug>/ and /blog/<dupSlug>/ both preserve .article-prose editorial shell
    const origArticleRes = await fetch(`${baseUrl}/blog/${origSlug}/`);
    assert.equal(origArticleRes.status, 200, `GET /blog/${origSlug}/ must return 200`);
    const origArticleHtml = await origArticleRes.text();
    assert.ok(origArticleHtml.includes(editedTitle), 'Edited article page must display edited title');
    assert.ok(origArticleHtml.includes('article-prose'), 'Edited article page must preserve .article-prose editorial shell');

    const dupArticleRes = await fetch(`${baseUrl}/blog/${dupSlug}/`);
    assert.equal(dupArticleRes.status, 200, `GET /blog/${dupSlug}/ must return 200`);
    const dupArticleHtml = await dupArticleRes.text();
    assert.ok(dupArticleHtml.includes(dupTitle), 'Duplicated article page must display cloned title');
    assert.ok(dupArticleHtml.includes('article-prose'), 'Duplicated article page must preserve .article-prose editorial shell');

    // 5. Custom 404.html + X-Robots-Tag: noindex, nofollow + not_found_logs DB logging
    const missingUrl = '/non-existent-url-404';
    const notFoundRes = await fetch(`${baseUrl}${missingUrl}`);
    assert.equal(notFoundRes.status, 404, 'Unknown path must return HTTP 404');
    const notFoundHtml = await notFoundRes.text();
    assert.ok(
      notFoundHtml.includes('404 | Page Not Found | Vyplo') || notFoundHtml.includes('could not be found on vyplo.dev'),
      '404 response must serve user site 404.html content'
    );
    assert.equal(
      String(notFoundRes.headers.get('x-robots-tag') || '').toLowerCase(),
      'noindex, nofollow',
      '404 response must set X-Robots-Tag: noindex, nofollow'
    );

    const dbPath = path.join(siteDir, '.local-data', 'main.sqlite');
    let logged404 = null;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        logged404 = db.prepare('SELECT path, hit_count FROM not_found_logs WHERE path = ?').get(missingUrl);
      } finally {
        db.close();
      }
      if (logged404 && Number(logged404.hit_count) >= 1) break;
      await new Promise((r) => setTimeout(r, 75));
    }
    assert.ok(logged404 && Number(logged404.hit_count) >= 1, '404 Monitor must record /non-existent-url-404 in not_found_logs');

    // 6. Toggling allow_indexing updates <meta name="robots"> on / and /blog
    const setNoindexRes = await fetch(`${baseUrl}/api/admin/settings/save`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Cookie: sessionCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/settings?tab=security`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        tab: 'security',
        admin_login_path: '/admin/login',
        allow_indexing: '0',
      }).toString(),
    });
    assert.equal(setNoindexRes.status, 302, 'Saving allow_indexing=0 must redirect 302');

    const homeNoindexHtml = await (await fetch(`${baseUrl}/`)).text();
    const blogNoindexHtml = await (await fetch(`${baseUrl}/blog`)).text();
    assert.match(extractRobotsMetaContent(homeNoindexHtml), /noindex/i, '/ must have noindex <meta name="robots"> when allow_indexing=0');
    assert.match(extractRobotsMetaContent(blogNoindexHtml), /noindex/i, '/blog must have noindex <meta name="robots"> when allow_indexing=0');

    const setIndexRes = await fetch(`${baseUrl}/api/admin/settings/save`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Cookie: sessionCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/settings?tab=security`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        tab: 'security',
        admin_login_path: '/admin/login',
        allow_indexing: '1',
      }).toString(),
    });
    assert.equal(setIndexRes.status, 302, 'Saving allow_indexing=1 must redirect 302');

    const homeIndexHtml = await (await fetch(`${baseUrl}/`)).text();
    const docsIndexHtml = await (await fetch(`${baseUrl}/docs`)).text();
    const homeRobots = extractRobotsMetaContent(homeIndexHtml);
    const docsRobots = extractRobotsMetaContent(docsIndexHtml);
    assert.match(homeRobots, /\bindex\b/i, '/ must have index <meta name="robots"> when allow_indexing=1');
    assert.equal(/\bnoindex\b/i.test(homeRobots), false, '/ must NOT have noindex when allow_indexing=1');
    assert.match(docsRobots, /\bindex\b/i, '/docs must have index <meta name="robots"> when allow_indexing=1');
    assert.equal(/\bnoindex\b/i.test(docsRobots), false, '/docs must NOT have noindex when allow_indexing=1');

    // 7. Generate Bearer API Token (vy_...) & test POST /mcp end-to-end
    const tokRes = await fetch(`${baseUrl}/api/admin/tokens/create`, {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/profile`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        name: 'Scenario1MCP',
        current_password: adminPassword,
      }).toString(),
    });
    assert.equal(tokRes.status, 200, 'Token creation must return 200');
    const apiToken = extractApiTokenFromProfileHtml(await tokRes.text());
    assert.match(apiToken, /^vy_[0-9a-f]{48}$/, 'Profile view must expose generated vy_... Bearer token');

    const mcpCall = async (body) => {
      const r = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 200, `MCP ${body.method} must return 200`);
      return await r.json();
    };

    const mcpInit = await mcpCall({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'vyplo-test', version: '1.0' } },
    });
    assert.ok(mcpInit.result?.protocolVersion, 'MCP initialize must return protocolVersion');
    assert.ok(mcpInit.result?.serverInfo?.name, 'MCP initialize must return serverInfo.name');

    const mcpTools = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const toolNames = (mcpTools.result?.tools || []).map((tool) => tool.name);
    assert.ok(toolNames.includes('vyplo_get_integration_guide'), 'MCP tools/list must include vyplo_get_integration_guide');
    assert.ok(toolNames.includes('vyplo_list_posts'), 'MCP tools/list must include vyplo_list_posts');

    const mcpGuide = await mcpCall({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'vyplo_get_integration_guide', arguments: {} },
    });
    assert.equal(mcpGuide.result?.isError, undefined, 'vyplo_get_integration_guide must not error');
    const guideText = mcpGuide.result?.content?.[0]?.text || '';
    assert.ok(guideText.includes('static_host'), 'Integration guide must reflect static_host mode');

    const mcpPosts = await mcpCall({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'vyplo_list_posts', arguments: { lang: 'en', limit: 10 } },
    });
    assert.equal(mcpPosts.result?.isError, undefined, 'vyplo_list_posts must not error');
    const postsText = mcpPosts.result?.content?.[0]?.text || '';
    assert.ok(postsText.includes(editedTitle), 'vyplo_list_posts must include edited post');
    assert.ok(postsText.includes(dupTitle), 'vyplo_list_posts must include duplicated post');
  } finally {
    await stopChildProcess(proc);
    fs.rmSync(siteDir, { recursive: true, force: true });
  }
});

// ============================================================================
// SCENARIO 2A: Cloudflare D1 Migrations (0001..0011) & Batch Atomicity
// ============================================================================

async function applyAllCloudflareMigrations(d1) {
  const migrationFiles = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  assert.equal(migrationFiles.length, 11, `Expected 11 migration files in migrations/, found ${migrationFiles.length}`);
  assert.equal(migrationFiles[0], '0001_core.sql');
  assert.equal(migrationFiles[migrationFiles.length - 1], '0011_static_pages.sql');

  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    await assert.doesNotReject(
      async () => {
        await d1.exec(sql);
      },
      `Migration ${file} must apply cleanly on Cloudflare D1`
    );
  }
  return migrationFiles;
}

test('2. Scenario 2A Cloudflare D1 Migrations (all 11 SQL files 0001..0011) + D1 batch() atomicity', async () => {
  const sqliteDb = new DatabaseSync(':memory:');
  const d1 = createD1Shim(sqliteDb);
  try {
    const applied = await applyAllCloudflareMigrations(d1);
    assert.equal(applied.length, 11);

    // Spot-check schema columns added across migrations 0006..0011
    const contentCols = sqliteDb.prepare('PRAGMA table_info(content)').all().map((c) => c.name);
    for (const col of ['review_status', 'robots_meta_json', 'inline_redirect_json', 'static_overrides_json']) {
      assert.ok(contentCols.includes(col), `content table must contain migrated column ${col}`);
    }
    const transCols = sqliteDb.prepare('PRAGMA table_info(content_translations)').all().map((c) => c.name);
    for (const col of ['schema_type', 'schema_data_json']) {
      assert.ok(transCols.includes(col), `content_translations must contain migrated column ${col}`);
    }
    const mediaCols = sqliteDb.prepare('PRAGMA table_info(media)').all().map((c) => c.name);
    for (const col of ['focal_x', 'focal_y', 'folder']) {
      assert.ok(mediaCols.includes(col), `media table must contain migrated column ${col}`);
    }
    const leadsCols = sqliteDb.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
    assert.ok(leadsCols.includes('payload_json'), 'leads table must contain migrated column payload_json');

    // Verify D1 batch() commits atomically and rolls back on constraint violation
    const okBatch = await d1.batch([
      d1.prepare("INSERT INTO settings (key, value_json) VALUES (?, ?)").bind('cf_batch_a', '{"ok":1}'),
      d1.prepare("INSERT INTO settings (key, value_json) VALUES (?, ?)").bind('cf_batch_b', '{"ok":2}'),
    ]);
    assert.equal(okBatch.length, 2);
    assert.equal(okBatch[0].success, true);

    await assert.rejects(async () => {
      await d1.batch([
        d1.prepare("INSERT INTO settings (key, value_json) VALUES (?, ?)").bind('cf_batch_c', '{"ok":3}'),
        // Duplicate PRIMARY KEY triggers rollback of entire batch
        d1.prepare("INSERT INTO settings (key, value_json) VALUES (?, ?)").bind('cf_batch_a', '{"dup":true}'),
      ]);
    });
    const rolledBack = await d1.prepare('SELECT key FROM settings WHERE key = ?').bind('cf_batch_c').first();
    assert.equal(rolledBack, null, 'Failed D1 batch must roll back earlier statements');
  } finally {
    sqliteDb.close();
  }
});

// ============================================================================
// SCENARIO 2B: Cloudflare Worker Runtime Simulation (`src/worker.js` `fetch()`)
// ============================================================================

test('3. Scenario 2B Cloudflare Worker Runtime: headless setup + R2 media + embed.js + REST v1 + MCP + Forms + Secret Login', async () => {
  const sqliteDb = new DatabaseSync(':memory:');
  const d1 = createD1Shim(sqliteDb);
  const r2 = createR2BucketShim();
  const assets = createAssetsFetcher(PUBLIC_DIR);
  const execCtx = createExecutionCtxShim();

  const ORIGIN = 'https://cms.vyplo-cf.test';
  const env = {
    DB: d1,
    MEDIA_BUCKET: r2,
    ASSETS: assets,
    AI: null,
    SITE_URL: ORIGIN,
    SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
    IP_SALT: crypto.randomBytes(16).toString('hex'),
  };

  const wf = async (pathOrUrl, init = {}) => {
    const fullUrl = pathOrUrl.startsWith('http') ? pathOrUrl : `${ORIGIN}${pathOrUrl}`;
    const res = await worker.fetch(new Request(fullUrl, init), env, execCtx);
    await execCtx.flush();
    return res;
  };

  try {
    // 1. Apply all 11 migrations cleanly through the D1 shim
    await applyAllCloudflareMigrations(d1);

    // 2. Complete Setup Wizard in `headless` mode on Cloudflare Worker
    const adminPassword = 'WorkerPassword!2026';
    const setupRes = await wf('/admin/setup', {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Referer: `${ORIGIN}/admin/setup`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        site_name: 'Vyplo Edge Headless',
        tagline: 'Cloudflare Workers D1 + R2 CMS',
        default_lang: 'en',
        site_mode: 'headless',
        frontend_url: 'https://frontend.example.com',
        start_mode: 'empty',
        username: 'cfadmin',
        email: 'cfadmin@vyplo.test',
        display_name: 'CF Admin',
        password: adminPassword,
      }).toString(),
    });
    assert.equal(setupRes.status, 302, 'Worker Setup Wizard POST must return 302');
    const sessionCookie = extractSessionCookie(setupRes);
    assert.ok(sessionCookie.includes('='), 'Worker Setup Wizard must issue session cookie');

    // Verify headless behavior on Worker: GET / -> 302 /admin, GET /en/ -> 404 noindex
    const rootRes = await wf('/');
    assert.equal(rootRes.status, 302, 'Headless Worker GET / must redirect to /admin');
    assert.equal(rootRes.headers.get('location'), '/admin');

    const blogBlocked = await wf('/en/');
    assert.equal(blogBlocked.status, 404, 'Headless Worker must return 404 on /en/');
    assert.match(blogBlocked.headers.get('x-robots-tag') || '', /noindex/i);

    // 3. Create Personal API Token (vy_...) via Admin API
    const tokRes = await wf('/api/admin/tokens/create', {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: ORIGIN,
        Referer: `${ORIGIN}/admin/profile`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        name: 'CloudflareWorkerToken',
        current_password: adminPassword,
      }).toString(),
    });
    assert.equal(tokRes.status, 200, 'Token creation on Worker must return 200');
    const apiToken = extractApiTokenFromProfileHtml(await tokRes.text());
    assert.match(apiToken, /^vy_[0-9a-f]{48}$/, 'Worker must issue valid vy_... Bearer token');

    // 4. Media Upload via POST /api/v1/media -> R2 shim -> GET /media/<key>
    const uploadForm = new FormData();
    uploadForm.append('file', new Blob([PNG_1X1_BYTES], { type: 'image/png' }), 'pixel-test.png');
    uploadForm.append('alt_text', 'Edge pixel');
    uploadForm.append('folder', 'edge-tests');

    const uploadRes = await wf('/api/v1/media', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
      body: uploadForm,
    });
    assert.equal(uploadRes.status, 201, 'POST /api/v1/media multipart upload must return 201');
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.ok, true);
    assert.equal(uploadJson.mime_type, 'image/png');
    assert.ok(uploadJson.storage_key, 'Media upload must return storage_key');

    const r2Head = await r2.head(uploadJson.storage_key);
    assert.ok(r2Head, 'Uploaded media must exist in R2 bucket shim');
    assert.equal(r2Head.size, PNG_1X1_BYTES.byteLength);

    const mediaOptionsRes = await wf(`/media/${encodeURIComponent(uploadJson.storage_key)}`, {
      method: 'OPTIONS',
    });
    assert.equal(mediaOptionsRes.status, 204, 'OPTIONS /media/<key> must return 204');
    assert.equal(
      mediaOptionsRes.headers.get('access-control-allow-origin'),
      '*',
      'OPTIONS /media/<key> must send Access-Control-Allow-Origin: *'
    );

    const mediaGetRes = await wf(`/media/${encodeURIComponent(uploadJson.storage_key)}`);
    assert.equal(mediaGetRes.status, 200, 'GET /media/<key> must return 200');
    assert.equal(mediaGetRes.headers.get('content-type'), 'image/png', 'GET /media/<key> must return image/png');
    assert.equal(
      mediaGetRes.headers.get('access-control-allow-origin'),
      '*',
      'GET /media/<key> for safe PNG must send Access-Control-Allow-Origin: *'
    );
    assert.equal(
      mediaGetRes.headers.get('cross-origin-resource-policy'),
      'cross-origin',
      'GET /media/<key> for safe PNG must send Cross-Origin-Resource-Policy: cross-origin'
    );
    const mediaBytes = new Uint8Array(await mediaGetRes.arrayBuffer());
    assert.deepEqual(mediaBytes, PNG_1X1_BYTES, 'GET /media/<key> must return exact uploaded bytes');

    const mediaHeadRes = await wf(`/media/${encodeURIComponent(uploadJson.storage_key)}`, { method: 'HEAD' });
    assert.equal(mediaHeadRes.status, 200, 'HEAD /media/<key> must return 200');
    assert.equal(mediaHeadRes.headers.get('content-length'), String(PNG_1X1_BYTES.byteLength));

    const mediaRangeRes = await wf(`/media/${encodeURIComponent(uploadJson.storage_key)}`, {
      headers: { Range: 'bytes=0-7' },
    });
    assert.equal(mediaRangeRes.status, 206, 'Range request on /media/<key> must return 206 Partial Content');
    const rangeBytes = new Uint8Array(await mediaRangeRes.arrayBuffer());
    assert.deepEqual(rangeBytes, PNG_1X1_BYTES.subarray(0, 8), 'Range bytes must match PNG magic header');

    const r2List = await r2.list();
    assert.ok(r2List.objects.some((o) => o.key === uploadJson.storage_key), 'R2 list() must include uploaded key');

    const publicMediaListRes = await wf('/api/v1/media?limit=10');
    assert.equal(publicMediaListRes.status, 200);
    const publicMediaListJson = await publicMediaListRes.json();
    assert.equal(publicMediaListJson.ok, true);
    assert.equal(
      publicMediaListJson.data.some((m) => m.id === uploadJson.id),
      false,
      'Unauthenticated GET /api/v1/media must not leak unattached uploads'
    );

    const authMediaListRes = await wf('/api/v1/media?limit=10', {
      headers: { Authorization: `Bearer ${apiToken}` },
    });
    assert.equal(authMediaListRes.status, 200);
    const authMediaListJson = await authMediaListRes.json();
    assert.equal(authMediaListJson.ok, true);
    assert.ok(authMediaListJson.data.some((m) => m.id === uploadJson.id), 'Authenticated GET /api/v1/media must include uploaded asset');

    // Delete media via Admin API -> R2 delete() + subsequent GET /media/<key> returns 404
    const delMediaRes = await wf('/api/admin/media/delete', {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: ORIGIN,
        Referer: `${ORIGIN}/admin/media`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: uploadJson.id }),
    });
    assert.equal(delMediaRes.status, 200, 'Admin media delete must return 200');
    assert.equal(await r2.head(uploadJson.storage_key), null, 'Deleted media must be removed from R2 bucket');
    const mediaGoneRes = await wf(`/media/${encodeURIComponent(uploadJson.storage_key)}`);
    assert.equal(mediaGoneRes.status, 404, 'GET /media/<key> must return 404 after deletion');

    // 5. GET /embed.js returns 200 with Access-Control-Allow-Origin: *
    const embedRes = await wf('/embed.js');
    assert.equal(embedRes.status, 200, 'GET /embed.js on Worker must return 200');
    assert.equal(embedRes.headers.get('access-control-allow-origin'), '*', '/embed.js must send Access-Control-Allow-Origin: *');
    assert.match(embedRes.headers.get('content-type') || '', /javascript/i);
    const embedCode = await embedRes.text();
    assert.ok(embedCode.includes('bindExistingForms'), '/embed.js must serve real universal embed bundle');

    // 6. REST API v1 (/api/v1/posts, /api/v1/site, /api/v1/openapi.json) & POST /mcp on Worker
    const createPostRes = await wf('/api/v1/posts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        lang: 'en',
        status: 'published',
        title: 'Cloudflare Edge Launch',
        slug: 'cloudflare-edge-launch',
        summary: 'Running Vyplo directly on Cloudflare Workers D1 + R2.',
        body_html: '<p>Sub-5ms edge boot with zero dependencies.</p>',
      }),
    });
    assert.equal(createPostRes.status, 201, 'POST /api/v1/posts must return 201 on Worker');

    const postsRes = await wf('/api/v1/posts?lang=en');
    assert.equal(postsRes.status, 200);
    assert.equal(postsRes.headers.get('access-control-allow-origin'), '*');
    const postsJson = await postsRes.json();
    assert.equal(postsJson.ok, true);
    assert.ok(
      Array.isArray(postsJson.data) && postsJson.data.some((p) => p.slug === 'cloudflare-edge-launch'),
      'GET /api/v1/posts must include created published post'
    );

    const siteRes = await wf('/api/v1/site?lang=en');
    assert.equal(siteRes.status, 200);
    const siteJson = await siteRes.json();
    assert.equal(siteJson.ok, true);
    assert.equal(siteJson.data.site_mode, 'headless');
    assert.equal(siteJson.data.frontend_url, 'https://frontend.example.com');

    const openapiRes = await wf('/api/v1/openapi.json');
    assert.equal(openapiRes.status, 200);
    const openapiJson = await openapiRes.json();
    assert.equal(openapiJson.openapi, '3.1.0');
    assert.ok(openapiJson.paths['/api/v1/posts'], 'OpenAPI spec must document /api/v1/posts');
    assert.ok(openapiJson.paths['/api/v1/media'], 'OpenAPI spec must document /api/v1/media');

    const mcpWorkerCall = async (body) => {
      const r = await wf('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 200, `Worker MCP ${body.method} must return 200`);
      return await r.json();
    };

    const cfMcpInit = await mcpWorkerCall({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'cf-test', version: '1.0' } },
    });
    assert.ok(cfMcpInit.result?.protocolVersion);

    const cfMcpTools = await mcpWorkerCall({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/list',
      params: {},
    });
    const cfToolNames = (cfMcpTools.result?.tools || []).map((t) => t.name);
    assert.equal(cfToolNames.length, 14, 'Cloudflare Worker MCP must expose all 14 native tools');
    assert.ok(cfToolNames.includes('vyplo_get_integration_guide'));
    assert.ok(cfToolNames.includes('vyplo_list_posts'));

    const cfMcpGuide = await mcpWorkerCall({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'vyplo_get_integration_guide', arguments: {} },
    });
    const cfGuideText = cfMcpGuide.result?.content?.[0]?.text || '';
    assert.ok(cfGuideText.includes('headless'), 'Worker MCP integration guide must report headless mode');
    assert.ok(cfGuideText.includes('https://frontend.example.com'), 'Worker MCP integration guide must report frontend_url');

    const cfMcpPosts = await mcpWorkerCall({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'vyplo_list_posts', arguments: { lang: 'en' } },
    });
    assert.ok((cfMcpPosts.result?.content?.[0]?.text || '').includes('Cloudflare Edge Launch'));

    // 7. Dynamic Form creation + Public submission via POST /api/v1/forms/:slug/submit
    const saveFormRes = await wf('/api/admin/forms/save', {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: ORIGIN,
        Referer: `${ORIGIN}/admin/forms`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Edge Contact',
        slug: 'edge-contact',
        submit_label: 'Send',
        confirmation_type: 'message',
        confirmation_message: 'Thanks {{name}}, we received your edge inquiry!',
        is_active: true,
        fields: [
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'email', label: 'Email', type: 'email', required: true },
          { name: 'message', label: 'Message', type: 'textarea', required: true },
        ],
        email_rules: [],
      }),
    });
    assert.equal(saveFormRes.status, 200, 'Saving dynamic form via Admin API must return 200');
    const saveFormJson = await saveFormRes.json();
    assert.equal(saveFormJson.ok, true);

    const submitFormRes = await wf('/api/v1/forms/edge-contact/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://frontend.example.com',
      },
      body: JSON.stringify({
        name: 'Lina',
        email: 'lina@example.com',
        message: 'Testing Cloudflare Worker form submit!',
        _gotcha: '',
        _ts: Date.now() - 3500,
        page_url: 'https://frontend.example.com/contact',
      }),
    });
    assert.equal(submitFormRes.status, 201, 'POST /api/v1/forms/:slug/submit must return 201');
    assert.equal(submitFormRes.headers.get('access-control-allow-origin'), '*');
    const submitFormJson = await submitFormRes.json();
    assert.equal(submitFormJson.ok, true);
    assert.ok(submitFormJson.id > 0);
    assert.ok(submitFormJson.confirmation_message.includes('Lina'));

    const leadRow = sqliteDb.prepare('SELECT form_name, email, message FROM leads WHERE id = ?').get(submitFormJson.id);
    assert.ok(leadRow, 'Submitted form entry must be persisted in D1 leads table');
    assert.equal(leadRow.form_name, 'edge-contact');
    assert.equal(leadRow.email, 'lina@example.com');

    // 8. Custom Secret Admin Login Path (`admin_login_path`)
    // First confirm reserved path is rejected (400)
    const badPathRes = await wf('/api/admin/settings/save', {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: ORIGIN,
        Referer: `${ORIGIN}/admin/settings?tab=security`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        tab: 'security',
        admin_login_path: '/api/evil-login',
        allow_indexing: '1',
      }).toString(),
    });
    assert.equal(badPathRes.status, 400, 'Reserved admin_login_path prefix must be rejected with 400');

    // Configure valid secret login path
    const secretPath = '/secret-gate-2026';
    const setSecretLoginRes = await wf('/api/admin/settings/save', {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: ORIGIN,
        Referer: `${ORIGIN}/admin/settings?tab=security`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        tab: 'security',
        admin_login_path: secretPath,
        allow_indexing: '1',
      }).toString(),
    });
    assert.equal(setSecretLoginRes.status, 302, 'Saving valid custom admin_login_path must redirect 302');

    // Default /admin/login and sub-routes must now return 404
    const hiddenDefaultLogin = await wf('/admin/login');
    assert.equal(hiddenDefaultLogin.status, 404, 'Default /admin/login must return 404 when custom login path is active');
    const hiddenForgot = await wf('/admin/login/forgot-password');
    assert.equal(hiddenForgot.status, 404, 'Default /admin/login/forgot-password must return 404');

    // Stealth headless root: unauthenticated GET / must NOT leak /admin (redirects 302 to configured frontend_url)
    const stealthRootWithFrontend = await wf('/');
    assert.equal(
      stealthRootWithFrontend.status,
      302,
      'Headless GET / with custom admin_login_path and frontend_url must redirect 302 to frontend_url'
    );
    assert.notEqual(
      stealthRootWithFrontend.headers.get('location'),
      '/admin',
      'Headless GET / with custom admin_login_path must NOT redirect to /admin'
    );
    assert.equal(
      String(stealthRootWithFrontend.headers.get('location') || '').replace(/\/+$/, ''),
      'https://frontend.example.com',
      'Headless GET / with custom admin_login_path must redirect to configured frontend_url'
    );

    // Unauthenticated GET /admin must return 404 (not redirect to login) with X-Robots-Tag + Cache-Control: no-store
    const stealthUnauthAdmin = await wf('/admin');
    assert.equal(
      stealthUnauthAdmin.status,
      404,
      'Unauthenticated GET /admin must return 404 when custom admin_login_path is active'
    );
    assert.equal(
      String(stealthUnauthAdmin.headers.get('x-robots-tag') || '').toLowerCase(),
      'noindex, nofollow',
      'Stealth 404 on /admin must set X-Robots-Tag: noindex, nofollow'
    );
    assert.match(
      stealthUnauthAdmin.headers.get('cache-control') || '',
      /\bno-store\b/i,
      'Stealth 404 on /admin must set Cache-Control: no-store'
    );

    // Secret login GET renders login form targeting the secret path
    const secretLoginPage = await wf(secretPath);
    assert.equal(secretLoginPage.status, 200, `GET ${secretPath} must return 200`);
    const secretLoginHtml = await secretLoginPage.text();
    assert.ok(secretLoginHtml.includes(`action="${secretPath}"`), 'Secret login page must post to custom login path');

    // Trailing slash on secret login path must return 200 (not 404) and NEVER be logged in not_found_logs
    const secretLoginTrailing = await wf(`${secretPath}/`);
    assert.equal(secretLoginTrailing.status, 200, `GET ${secretPath}/ (trailing slash) must return 200`);
    const secretLoginTrailingHtml = await secretLoginTrailing.text();
    assert.ok(
      secretLoginTrailingHtml.includes(`action="${secretPath}"`),
      'Secret login trailing-slash route must render login form targeting custom login path'
    );
    const secretNotFoundRow = sqliteDb
      .prepare('SELECT path, hit_count FROM not_found_logs WHERE path = ? OR path = ?')
      .get(secretPath, `${secretPath}/`);
    assert.equal(secretNotFoundRow ?? null, null, `${secretPath}/ must NEVER be recorded in not_found_logs`);

    // Secret login POST authenticates and issues a valid session cookie
    const secretLoginPost = await wf(secretPath, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Referer: `${ORIGIN}${secretPath}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        username: 'cfadmin',
        password: adminPassword,
      }).toString(),
    });
    assert.equal(secretLoginPost.status, 302, `POST ${secretPath} must redirect 302 on valid credentials`);
    assert.equal(secretLoginPost.headers.get('location'), '/admin');
    const freshCookie = extractSessionCookie(secretLoginPost);
    assert.ok(freshCookie.includes('='), 'Secret login POST must issue a fresh session cookie');

    const adminAfterSecretLogin = await wf('/admin', {
      headers: { Cookie: freshCookie },
    });
    assert.equal(adminAfterSecretLogin.status, 200, 'Fresh session from secret login path must open /admin');

    // Clear frontend_url -> unauthenticated GET / in headless mode with custom login path must return 404 (never /admin)
    const clearFrontendRes = await wf('/api/v1/settings', {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ frontend_url: '' }),
    });
    assert.equal(clearFrontendRes.status, 200, 'Clearing frontend_url via PATCH /api/v1/settings must return 200');

    const stealthRootNoFrontend = await wf('/');
    assert.equal(
      stealthRootNoFrontend.status,
      404,
      'Headless GET / with custom admin_login_path and empty frontend_url must return 404'
    );
    assert.notEqual(
      stealthRootNoFrontend.headers.get('location'),
      '/admin',
      'Headless GET / with empty frontend_url must NOT redirect to /admin'
    );

    // Reset DB admin_login_path to default, then verify env.ADMIN_PATH overrides default /admin/login on Workers
    const resetLoginPathRes = await wf('/api/admin/settings/save', {
      method: 'POST',
      headers: {
        Cookie: freshCookie,
        Origin: ORIGIN,
        Referer: `${ORIGIN}/admin/settings?tab=security`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        tab: 'security',
        admin_login_path: '/admin/login',
        allow_indexing: '1',
      }).toString(),
    });
    assert.equal(resetLoginPathRes.status, 302, 'Resetting admin_login_path to default must redirect 302');

    env.ADMIN_PATH = '/env-secret-ops';
    try {
      const envSecretRes = await wf('/env-secret-ops');
      assert.equal(envSecretRes.status, 200, 'GET /env-secret-ops must return 200 when env.ADMIN_PATH is set');
      const envDefaultHidden = await wf('/admin/login');
      assert.equal(envDefaultHidden.status, 404, 'GET /admin/login must return 404 when env.ADMIN_PATH is set');
    } finally {
      delete env.ADMIN_PATH;
    }
  } finally {
    sqliteDb.close();
  }
});
