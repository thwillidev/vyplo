/**
 * Vyplo Lot 9D Functional & Security Test Suite (Zero Dependencies — uses node:test)
 * Covers:
 *  1. Linear-Time HTML SEO Signal Parser, Manifest Normalizer & ReDoS Guard
 *  2. Full Audit Matrix against Live Local HTTP Mock Server (`auditMigrationManifest`) & Formula-Safe CSV Export
 *  3. Real End-to-End WXR Migration -> `/admin/import?tab=verify` & `/api/admin/import/verify` (In-Process Local Audit)
 *  4. Direct CLI `node bin/cli.js verify` Live HTTP Subprocess E2E
 *  5. Red-Team Security Suite (RBAC, CSRF, SSRF, Internal Fetcher Isolation, Same-Origin Image Containment,
 *     DEMO_MODE, CLI `--report` Symlink/Junction Refusal, Admin Verify Rate Limit 429)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { createNodeContext } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { createSession, generateApiToken, hashPassword } from '../src/core/auth.js';
import { resetRateLimit } from '../src/core/security.js';
import { setSetting } from '../src/core/site-config.js';
import {
  auditMigrationManifest,
  buildAutoManifestFromDb,
  buildVerifyReportCsv,
  createExternalSafeFetcher,
  createInternalVyploFetcher,
  MAX_VERIFY_MANIFEST_BYTES,
  normalizeManifestInput,
  parseHtmlSeoSignals,
} from '../src/core/migration-verify.js';
import { createCliHttpFetcher } from '../bin/verify.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(REPO_ROOT, 'bin', 'cli.js');
const MIGRATIONS_DIR = path.join(REPO_ROOT, 'migrations');

// Authentic 1x1 PNG binary (magic bytes 89 50 4E 47 0D 0A 1A 0A)
const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDirSafe(dir) {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Best-effort secondary cleanup
  }
}

function createIsolatedVyploEnv(prefix = 'vyplo-9d-') {
  const tmpDir = makeTempDir(prefix);
  fs.cpSync(MIGRATIONS_DIR, path.join(tmpDir, 'migrations'), { recursive: true });

  const savedEnv = {
    SESSION_SECRET: process.env.SESSION_SECRET,
    VYPLO_DATA_DIR: process.env.VYPLO_DATA_DIR,
    VYPLO_STORAGE_DIR: process.env.VYPLO_STORAGE_DIR,
    DEMO_MODE: process.env.DEMO_MODE,
  };
  delete process.env.SESSION_SECRET;
  delete process.env.VYPLO_DATA_DIR;
  delete process.env.VYPLO_STORAGE_DIR;
  delete process.env.DEMO_MODE;

  let ctx;
  try {
    ctx = createNodeContext(tmpDir);
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // Clone env so individual tests can toggle DEMO_MODE without mutating process.env
  ctx.env = { ...process.env };
  delete ctx.env.DEMO_MODE;
  ctx.siteUrl = 'https://cms.vyplo.test';

  return {
    tmpDir,
    ctx,
    cleanup() {
      try {
        ctx.db?.close?.();
      } catch {}
      removeDirSafe(tmpDir);
    },
  };
}

async function seedUsers(ctx) {
  const pwHash = await hashPassword('StrongPass!2026');
  const mk = async (username, role) => {
    const ins = await ctx.db.run(
      'INSERT INTO users (username, email, password_hash, role, display_name) VALUES (?, ?, ?, ?, ?)',
      [username, `${username}@vyplo.test`, pwHash, role, username]
    );
    const id = ins.lastRowId;
    const cookie = (await createSession(ctx, id, false)).split(';')[0];
    const token = await generateApiToken(ctx, id, `${username}-tok`);
    return { id, cookie, token };
  };
  return {
    admin: await mk('rootadmin', 'admin'),
    editor: await mk('chiefeditor', 'editor'),
    author: await mk('authorone', 'author'),
  };
}

async function startMockServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    port: addr.port,
    baseUrl,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

function cleanCliEnv() {
  const env = { ...process.env };
  delete env.VYPLO_URL;
  delete env.VYPLO_DATA_DIR;
  delete env.VYPLO_STORAGE_DIR;
  delete env.DEMO_MODE;
  env.NO_COLOR = '1';
  return env;
}

function runCliAsync(args, { cwd = REPO_ROOT, env = cleanCliEnv(), timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {}
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}

function buildHtmlPage({
  title = 'Default Title',
  description = 'Default meta description.',
  canonical = '',
  robots = 'index, follow',
  jsonLdBlocks = [],
  body = '<p>Content</p>',
} = {}) {
  const ldHtml = jsonLdBlocks
    .map((block) =>
      typeof block === 'string'
        ? `<script type="application/ld+json">${block}</script>`
        : `<script type="application/ld+json">${JSON.stringify(block)}</script>`
    )
    .join('\n  ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  ${description !== null ? `<meta name="description" content="${description}">` : ''}
  ${robots !== null ? `<meta name="robots" content="${robots}">` : ''}
  ${canonical ? `<link rel="canonical" href="${canonical}">` : ''}
  ${ldHtml}
</head>
<body>
  <main>${body}</main>
</body>
</html>`;
}

// ============================================================================
// 1. Linear-Time HTML SEO Signal Parser, Manifest Normalizer & ReDoS Guard
// ============================================================================

test('1A. normalizeManifestInput supports WXR, Universal/CLI, bare array, validation & prototype-pollution stripping', () => {
  // 1) WXR format ({ manifest: [...] })
  const wxrNorm = normalizeManifestInput({
    source: 'wxr',
    manifest: [
      {
        old_path: '/2024/05/seo-guide/',
        new_path: '/en/seo-guide/',
        slug: 'seo-guide',
        post_type: 'post',
        status: 'published',
        title: 'SEO Guide',
        seo_title: 'SEO Guide | Vyplo',
        seo_description: 'Complete WordPress to Vyplo SEO guide.',
        canonical_url: 'https://example.com/en/seo-guide',
        has_schema: true,
        schema_type: 'Custom',
      },
    ],
  });
  assert.equal(wxrNorm.ok, true);
  assert.equal(wxrNorm.source, 'wxr');
  assert.equal(wxrNorm.entries.length, 1);
  assert.equal(wxrNorm.entries[0].old_path, '/2024/05/seo-guide');
  assert.equal(wxrNorm.entries[0].new_path, '/en/seo-guide');
  assert.equal(wxrNorm.entries[0].expected_seo_title, 'SEO Guide | Vyplo');
  assert.equal(wxrNorm.entries[0].expected_seo_description, 'Complete WordPress to Vyplo SEO guide.');
  assert.equal(wxrNorm.entries[0].expected_canonical, 'https://example.com/en/seo-guide');
  assert.equal(wxrNorm.entries[0].expects_seo, true);
  assert.equal(wxrNorm.entries[0].expects_schema, true);
  assert.equal(wxrNorm.entries[0].expected_schema_type, 'Custom');

  // 2) Universal / CLI format ({ lang, entries: [...] })
  const cliNorm = normalizeManifestInput({
    source: 'vyplo-connect-local',
    lang: 'fr',
    entries: [
      {
        slug: 'guide-edge',
        redirectFrom: 'https://legacy.example.com/blog/guide-edge/',
        redirectTo: '/fr/guide-edge',
        type: 'page',
        title: 'Guide Edge',
        meta_title: 'Guide Edge FR',
        meta_description: 'Description Edge FR',
        canonical: '/fr/guide-edge',
        hasSeo: true,
        hasSchema: true,
        schemaType: 'HowTo',
        featuredImageUrl: '/media/hero.png',
        robots_index: 0,
      },
      {
        slug: 'no-schema-post',
        new_path: '/fr/no-schema-post',
        has_schema: false,
        schema_type: 'Custom',
      },
      {
        slug: 'none-schema-post',
        new_path: '/fr/none-schema-post',
        schema_type: 'none',
      },
    ],
  });
  assert.equal(cliNorm.ok, true);
  assert.equal(cliNorm.entries.length, 3);
  assert.equal(cliNorm.entries[0].lang, 'fr');
  assert.equal(cliNorm.entries[0].post_type, 'page');
  assert.equal(cliNorm.entries[0].old_path, '/blog/guide-edge');
  assert.equal(cliNorm.entries[0].new_path, '/fr/guide-edge');
  assert.equal(cliNorm.entries[0].expected_seo_title, 'Guide Edge FR');
  assert.equal(cliNorm.entries[0].expected_seo_description, 'Description Edge FR');
  assert.equal(cliNorm.entries[0].expected_canonical, '/fr/guide-edge');
  assert.equal(cliNorm.entries[0].expects_schema, true);
  assert.equal(cliNorm.entries[0].expected_schema_type, 'HowTo');
  assert.equal(cliNorm.entries[0].featured_image_url, '/media/hero.png');
  assert.equal(cliNorm.entries[0].expects_noindex, true);
  // Explicit has_schema: false & schema_type: 'none' must NOT falsely expect schema
  assert.equal(cliNorm.entries[1].expects_schema, false);
  assert.equal(cliNorm.entries[1].expected_schema_type, '');
  assert.equal(cliNorm.entries[2].expects_schema, false);
  assert.equal(cliNorm.entries[2].expected_schema_type, '');

  // 3) Bare array format
  const arrNorm = normalizeManifestInput([
    {
      old_path: '/legacy-faq',
      slug: 'new-faq',
      expected_schema_type: 'FAQPage',
    },
  ]);
  assert.equal(arrNorm.ok, true);
  assert.equal(arrNorm.source, 'array');
  assert.equal(arrNorm.entries.length, 1);
  assert.equal(arrNorm.entries[0].old_path, '/legacy-faq');
  assert.equal(arrNorm.entries[0].new_path, '/en/new-faq');
  assert.equal(arrNorm.entries[0].expects_schema, true);
  assert.equal(arrNorm.entries[0].expected_schema_type, 'FAQPage');

  // 4) Invalid JSON, empty input, wrong top-level object
  assert.equal(normalizeManifestInput('').ok, false);
  assert.equal(normalizeManifestInput('   ').ok, false);
  assert.equal(normalizeManifestInput('{bad json').ok, false);
  assert.equal(normalizeManifestInput({ nope: [] }).ok, false);
  assert.equal(normalizeManifestInput(null).ok, false);

  // 5) Oversize > 2 MB rejected
  const oversized = `{"entries":[{"new_path":"/en/a","title":"${'x'.repeat(MAX_VERIFY_MANIFEST_BYTES + 64)}"}]}`;
  const overRes = normalizeManifestInput(oversized);
  assert.equal(overRes.ok, false);
  assert.match(overRes.error, /maximum size/i);

  // 6) Prototype pollution stripping (__proto__, constructor, prototype)
  const hostileJson = `{
    "__proto__": { "vyploPollutedRoot": "pwned" },
    "constructor": { "prototype": { "vyploPollutedCtor": "pwned" } },
    "prototype": { "vyploPollutedProto": "pwned" },
    "entries": [
      {
        "__proto__": { "vyploPollutedEntry": "pwned" },
        "constructor": { "prototype": { "vyploPollutedEntryCtor": "pwned" } },
        "old_path": "/safe-old",
        "new_path": "/en/safe-new",
        "title": "Clean Entry"
      }
    ]
  }`;
  const safeNorm = normalizeManifestInput(hostileJson);
  assert.equal(safeNorm.ok, true);
  assert.equal(safeNorm.entries.length, 1);
  assert.equal(({}).vyploPollutedRoot, undefined);
  assert.equal(({}).vyploPollutedCtor, undefined);
  assert.equal(({}).vyploPollutedProto, undefined);
  assert.equal(({}).vyploPollutedEntry, undefined);
  assert.equal(({}).vyploPollutedEntryCtor, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(safeNorm.entries[0], '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safeNorm.entries[0], 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safeNorm.entries[0], 'prototype'), false);
});

test('1B. parseHtmlSeoSignals handles reversed attributes, quotes, entities, JSON-LD variants, image dedupe & ignored blocks', () => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <title>
    Vyplo &amp; Edge&#39;s Guide &#x2014; &quot;Fast&quot;
  </title>
  <!-- <meta name="description" content="Commented description should be ignored"> -->
  <!-- <img src="/media/in-comment.png" alt="ignored"> -->
  <meta content='Single-quoted &amp; decoded &#39;description&#39;' name='description'>
  <meta content="noindex, follow" name="robots">
  <meta content="OG Title &mdash; Vyplo" property="og:title">
  <link href="https://example.com/en/guide?a=1&amp;b=2" rel="alternate canonical">
  <style>
    .bg { background: url("/media/in-style.png"); }
    /* <img src="/media/in-style-tag.png"> */
  </style>
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Works?"}]}
  </script>
  <script type="application/ld+json; charset=utf-8">
    [{"@type":"BreadcrumbList"},{"@type":["Article","TechArticle"]}]
  </script>
  <script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"WebPage"}]}
  </script>
  <script type="application/ld+json">
    {"@type":"BrokenJson",
  </script>
  <script type="text/javascript">
    const fake = '<img src="/media/in-script.png">';
  </script>
</head>
<body>
  <img alt="Hero &amp; Cover" src="/media/hero.png">
  <img src="/media/hero.png" alt="Duplicate should be deduped">
  <img src='/media/diagram.webp' alt='Diagram'>
  <img src="data:image/png;base64,AAAA">
  <img src="blob:https://example.com/1234-5678">
  <img src="javascript:alert(1)">
  <template><img src="/media/in-template.png"></template>
  <noscript><img src="/media/in-noscript.png"></noscript>
</body>
</html>`;

  const sig = parseHtmlSeoSignals(html);
  assert.equal(sig.title, 'Vyplo & Edge\'s Guide \u2014 "Fast"');
  assert.equal(sig.metaDescription, "Single-quoted & decoded 'description'");
  assert.equal(sig.robots, 'noindex, follow');
  assert.equal(sig.ogTitle, 'OG Title \u2014 Vyplo');
  assert.equal(sig.canonical, 'https://example.com/en/guide?a=1&b=2');

  assert.equal(sig.jsonLdBlocks.length, 4);
  assert.equal(sig.jsonLdBlocks[0].valid, true);
  assert.deepEqual(sig.jsonLdBlocks[0].types, ['FAQPage']);
  assert.equal(sig.jsonLdBlocks[1].valid, true);
  assert.deepEqual(sig.jsonLdBlocks[1].types, ['BreadcrumbList', 'Article', 'TechArticle']);
  assert.equal(sig.jsonLdBlocks[2].valid, true);
  assert.deepEqual(sig.jsonLdBlocks[2].types, ['Organization', 'WebPage']);
  assert.equal(sig.jsonLdBlocks[3].valid, false);
  assert.ok(sig.jsonLdBlocks[3].error && sig.jsonLdBlocks[3].error.length > 0);

  assert.deepEqual(
    sig.images.map((i) => i.src),
    ['/media/hero.png', '/media/diagram.webp']
  );
  assert.equal(sig.images[0].alt, 'Hero & Cover');
});

test('1C. ReDoS guard parses >200 KB pathological <meta>/<img/<script soup in < 150ms', () => {
  const pathologicalChunks = [
    '<!DOCTYPE html><html><head><title>Stress &amp; Test</title>',
    '<meta '.repeat(8000),
    '<meta name="x" content="' + '&amp'.repeat(8000) + '">',
    '<img '.repeat(8000) + 'src="/media/a.png">',
    '<script type="application/ld+json">'.repeat(4000),
    '<<<<<<>>>>>>'.repeat(4000),
    '<meta content="ok" name="description">',
    '</head><body></body></html>',
  ];
  const soup = pathologicalChunks.join('');
  assert.ok(soup.length > 200 * 1024, `Expected >200KB payload, got ${soup.length}`);

  // Warmup tiny call so JIT overhead doesn't skew timing
  parseHtmlSeoSignals('<html><head><title>Warm</title></head></html>');

  const t0 = performance.now();
  const sig = parseHtmlSeoSignals(soup);
  const elapsedMs = performance.now() - t0;

  assert.equal(sig.title, 'Stress & Test');
  assert.ok(elapsedMs < 150, `Expected linear-time parse < 150ms, took ${elapsedMs.toFixed(2)}ms`);

  // Also test >200 KB well-formed soup of repeated meta/img/script tags
  const repeatedTags =
    '<title>Linear</title>' +
    '<meta data-k="a" content="value &amp; text" name="other">'.repeat(2500) +
    '<img data-id="1" src="/media/p.png">'.repeat(2500) +
    '<script>var a = 1;</script>'.repeat(1500);
  assert.ok(repeatedTags.length > 200 * 1024);

  const t1 = performance.now();
  const sig2 = parseHtmlSeoSignals(repeatedTags);
  const elapsedMs2 = performance.now() - t1;
  assert.equal(sig2.title, 'Linear');
  assert.equal(sig2.images.length, 1);
  assert.ok(elapsedMs2 < 150, `Expected repeated-tag parse < 150ms, took ${elapsedMs2.toFixed(2)}ms`);
});

// ============================================================================
// 2. Full Audit Matrix against Live Local HTTP Mock Server & Formula-Safe CSV
// ============================================================================

test('2. Full Audit Matrix against Live Local HTTP Mock Server + Formula-Safe RFC 4180 CSV', async () => {
  const imageMethodsSeen = new Map();

  const srv = await startMockServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const method = req.method || 'GET';

    // Redirect matrix
    if (pathname === '/old-guide') {
      res.writeHead(301, { Location: '/en/guide' });
      res.end();
      return;
    }
    if (pathname === '/temp-old') {
      res.writeHead(302, { Location: '/en/temp' });
      res.end();
      return;
    }
    if (pathname === '/chain-1') {
      res.writeHead(301, { Location: '/chain-2' });
      res.end();
      return;
    }
    if (pathname === '/chain-2') {
      res.writeHead(301, { Location: '/en/chain-final' });
      res.end();
      return;
    }
    if (pathname === '/loop-a') {
      res.writeHead(301, { Location: '/loop-b' });
      res.end();
      return;
    }
    if (pathname === '/loop-b') {
      res.writeHead(301, { Location: '/loop-a' });
      res.end();
      return;
    }

    // Local image endpoints
    if (pathname === '/media/hero.png') {
      const list = imageMethodsSeen.get(pathname) || [];
      list.push(method);
      imageMethodsSeen.set(pathname, list);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(VALID_PNG.length) });
      if (method === 'HEAD') res.end();
      else res.end(VALID_PNG);
      return;
    }
    if (pathname === '/media/no-head.png') {
      const list = imageMethodsSeen.get(pathname) || [];
      list.push(method);
      imageMethodsSeen.set(pathname, list);
      if (method === 'HEAD') {
        res.writeHead(405, { Allow: 'GET' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(VALID_PNG.length) });
      res.end(VALID_PNG);
      return;
    }
    if (pathname === '/media/missing.png') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
      return;
    }

    // Target HTML pages
    if (pathname === '/en/guide') {
      const html = buildHtmlPage({
        title: 'Ultimate SEO Guide | Vyplo',
        description: 'Complete zero-SEO-loss migration guide.',
        canonical: `${srv.baseUrl}/en/guide`,
        jsonLdBlocks: [
          {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: [{ '@type': 'Question', name: 'Zero SEO loss?', acceptedAnswer: { '@type': 'Answer', text: 'Yes' } }],
          },
        ],
        body: '<article><h1>Guide</h1><img src="/media/hero.png" alt="Hero"></article>',
      });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (pathname === '/en/temp') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Temp Target',
          description: 'Temp target description.',
          canonical: `${srv.baseUrl}/en/temp`,
        })
      );
      return;
    }

    if (pathname === '/en/chain-final') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Chain Final',
          description: 'Chain final description.',
          canonical: `${srv.baseUrl}/en/chain-final`,
        })
      );
      return;
    }

    if (pathname === '/en/loop-target') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Loop Target',
          description: 'Loop target description.',
          canonical: `${srv.baseUrl}/en/loop-target`,
        })
      );
      return;
    }

    if (pathname === '/en/missing-404') {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h1>404 Not Found</h1>');
      return;
    }

    if (pathname === '/en/bad-jsonld') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Broken JSON-LD Page',
          description: 'Has syntax error in JSON-LD.',
          canonical: `${srv.baseUrl}/en/bad-jsonld`,
          jsonLdBlocks: ['{bad'],
        })
      );
      return;
    }

    if (pathname === '/en/missing-jsonld') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Missing JSON-LD Page',
          description: 'Has zero JSON-LD blocks.',
          canonical: `${srv.baseUrl}/en/missing-jsonld`,
          jsonLdBlocks: [],
        })
      );
      return;
    }

    if (pathname === '/en/seo-mismatch') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Actual Wrong Title',
          description: 'Actual wrong meta description.',
          canonical: `${srv.baseUrl}/en/different-canonical`,
        })
      );
      return;
    }

    if (pathname === '/en/broken-img') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Broken Image Page',
          description: 'References missing image.',
          canonical: `${srv.baseUrl}/en/broken-img`,
          body: '<img src="/media/missing.png" alt="Missing">',
        })
      );
      return;
    }

    if (pathname === '/en/head-405-img') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'HEAD 405 Fallback Page',
          description: 'Image rejects HEAD with 405 but allows GET 200.',
          canonical: `${srv.baseUrl}/en/head-405-img`,
          body: '<img src="/media/no-head.png" alt="Fallback">',
        })
      );
      return;
    }

    if (pathname === '/en/draft-post') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Draft Post Title',
          description: 'Draft post description.',
          canonical: `${srv.baseUrl}/en/draft-post`,
        })
      );
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  try {
    const manifest = {
      source: 'matrix-test',
      entries: [
        {
          old_path: '/old-guide',
          new_path: '/en/guide',
          title: 'Perfect Guide',
          seo_title: 'Ultimate SEO Guide | Vyplo',
          seo_description: 'Complete zero-SEO-loss migration guide.',
          canonical_url: `${srv.baseUrl}/en/guide`,
          expects_schema: true,
          expected_schema_type: 'FAQPage',
          featured_image_url: '/media/hero.png',
        },
        {
          old_path: '/temp-old',
          new_path: '/en/temp',
          title: 'Temp Redirect',
          seo_title: 'Temp Target',
          seo_description: 'Temp target description.',
          canonical_url: `${srv.baseUrl}/en/temp`,
        },
        {
          old_path: '/chain-1',
          new_path: '/en/chain-final',
          title: 'Redirect Chain',
          seo_title: 'Chain Final',
          seo_description: 'Chain final description.',
          canonical_url: `${srv.baseUrl}/en/chain-final`,
        },
        {
          old_path: '/loop-a',
          new_path: '/en/loop-target',
          title: 'Redirect Loop',
          seo_title: 'Loop Target',
          seo_description: 'Loop target description.',
          canonical_url: `${srv.baseUrl}/en/loop-target`,
        },
        {
          new_path: '/en/missing-404',
          title: 'Missing Target',
        },
        {
          new_path: '/en/bad-jsonld',
          title: 'Broken JSON-LD',
          seo_title: 'Broken JSON-LD Page',
          seo_description: 'Has syntax error in JSON-LD.',
          canonical_url: `${srv.baseUrl}/en/bad-jsonld`,
        },
        {
          new_path: '/en/missing-jsonld',
          title: 'Missing Expected JSON-LD',
          seo_title: 'Missing JSON-LD Page',
          seo_description: 'Has zero JSON-LD blocks.',
          canonical_url: `${srv.baseUrl}/en/missing-jsonld`,
          expects_schema: true,
        },
        {
          new_path: '/en/seo-mismatch',
          title: 'SEO Mismatch',
          seo_title: 'Expected SEO Title',
          seo_description: 'Expected SEO Description.',
          canonical_url: `${srv.baseUrl}/en/seo-mismatch`,
        },
        {
          new_path: '/en/broken-img',
          title: 'Broken Local Image',
          seo_title: 'Broken Image Page',
          seo_description: 'References missing image.',
          canonical_url: `${srv.baseUrl}/en/broken-img`,
        },
        {
          new_path: '/en/head-405-img',
          title: 'HEAD 405 Image Fallback',
          seo_title: 'HEAD 405 Fallback Page',
          seo_description: 'Image rejects HEAD with 405 but allows GET 200.',
          canonical_url: `${srv.baseUrl}/en/head-405-img`,
        },
        {
          new_path: '/en/draft-post',
          title: 'Draft Entry',
          status: 'draft',
          seo_title: 'Draft Post Title',
          seo_description: 'Draft post description.',
          canonical_url: `${srv.baseUrl}/en/draft-post`,
        },
      ],
    };

    const fetcher = createCliHttpFetcher({ baseUrl: srv.baseUrl, timeoutMs: 5000 });
    const report = await auditMigrationManifest({
      manifest,
      baseUrl: srv.baseUrl,
      fetcher,
      checkImages: true,
      includeDrafts: false,
      maxEntries: 50,
    });

    assert.equal(report.ok, true);
    const byPath = new Map(report.results.map((r) => [r.new_path, r]));

    // 1. Perfect migrated post -> pass
    const perfect = byPath.get('/en/guide');
    assert.equal(perfect.status, 'pass');
    assert.equal(perfect.httpStatus, 200);
    assert.equal(perfect.checks.redirect.status, 'pass');
    assert.equal(perfect.checks.redirect.httpStatus, 301);
    assert.equal(perfect.checks.title.status, 'pass');
    assert.equal(perfect.checks.metaDescription.status, 'pass');
    assert.equal(perfect.checks.canonical.status, 'pass');
    assert.equal(perfect.checks.jsonLd.status, 'pass');
    assert.ok(perfect.checks.jsonLd.types.includes('FAQPage'));
    assert.equal(perfect.checks.images.status, 'pass');
    assert.equal(perfect.checks.images.ok, 1);
    assert.deepEqual(imageMethodsSeen.get('/media/hero.png'), ['HEAD']);

    // 2. Temporary 302 redirect -> warn
    const temp = byPath.get('/en/temp');
    assert.equal(temp.status, 'warn');
    assert.equal(temp.checks.redirect.status, 'warn');
    assert.equal(temp.checks.redirect.httpStatus, 302);

    // 3. Redirect chain -> warn, redirectChains >= 1
    const chain = byPath.get('/en/chain-final');
    assert.equal(chain.status, 'warn');
    assert.equal(chain.checks.redirect.status, 'warn');
    assert.equal(chain.checks.redirect.isChain, true);
    assert.equal(chain.checks.redirect.hops.length, 2);
    assert.ok(report.summary.redirectChains >= 1);

    // 4. Redirect loop -> fail
    const loop = byPath.get('/en/loop-target');
    assert.equal(loop.status, 'fail');
    assert.equal(loop.checks.redirect.status, 'fail');
    assert.equal(loop.checks.redirect.isLoop, true);

    // 5. Missing target 404 -> fail
    const missing = byPath.get('/en/missing-404');
    assert.equal(missing.status, 'fail');
    assert.equal(missing.httpStatus, 404);
    assert.equal(missing.checks.target.status, 'fail');

    // 6. Broken JSON-LD -> fail, schemasInvalid >= 1
    const badLd = byPath.get('/en/bad-jsonld');
    assert.equal(badLd.status, 'fail');
    assert.equal(badLd.checks.jsonLd.status, 'fail');
    assert.equal(badLd.checks.jsonLd.invalidCount, 1);
    assert.ok(report.summary.schemasInvalid >= 1);

    // 7. Missing expected JSON-LD -> fail, schemasMissing >= 1
    const missingLd = byPath.get('/en/missing-jsonld');
    assert.equal(missingLd.status, 'fail');
    assert.equal(missingLd.checks.jsonLd.status, 'fail');
    assert.ok(report.summary.schemasMissing >= 1);

    // 8. SEO diff mismatch -> warn with exact expected vs actual details
    const seoDiff = byPath.get('/en/seo-mismatch');
    assert.equal(seoDiff.status, 'warn');
    assert.equal(seoDiff.checks.title.status, 'warn');
    assert.equal(seoDiff.checks.title.expected, 'Expected SEO Title');
    assert.equal(seoDiff.checks.title.actual, 'Actual Wrong Title');
    assert.equal(seoDiff.checks.metaDescription.status, 'warn');
    assert.equal(seoDiff.checks.metaDescription.expected, 'Expected SEO Description.');
    assert.equal(seoDiff.checks.metaDescription.actual, 'Actual wrong meta description.');
    assert.equal(seoDiff.checks.canonical.status, 'warn');
    assert.equal(seoDiff.checks.canonical.expected, `${srv.baseUrl}/en/seo-mismatch`);
    assert.equal(seoDiff.checks.canonical.actual, `${srv.baseUrl}/en/different-canonical`);

    // 9. Broken local image -> fail (imagesBroken >= 1), HEAD 405 -> GET 200 -> pass
    const brokenImg = byPath.get('/en/broken-img');
    assert.equal(brokenImg.status, 'fail');
    assert.equal(brokenImg.checks.images.status, 'fail');
    assert.equal(brokenImg.checks.images.broken.length, 1);
    assert.equal(brokenImg.checks.images.broken[0].url, '/media/missing.png');
    assert.equal(brokenImg.checks.images.broken[0].status, 404);
    assert.ok(report.summary.imagesBroken >= 1);

    const fallbackImg = byPath.get('/en/head-405-img');
    assert.equal(fallbackImg.status, 'pass');
    assert.equal(fallbackImg.checks.images.status, 'pass');
    assert.equal(fallbackImg.checks.images.ok, 1);
    assert.deepEqual(imageMethodsSeen.get('/media/no-head.png'), ['HEAD', 'GET']);

    // 10. Draft skipped by default, audited when includeDrafts: true
    const draftSkipped = byPath.get('/en/draft-post');
    assert.equal(draftSkipped.status, 'skipped');
    assert.equal(draftSkipped.skipReason, 'draft');
    assert.equal(report.summary.skipped, 1);

    const draftIncludedReport = await auditMigrationManifest({
      manifest: [manifest.entries[manifest.entries.length - 1]],
      baseUrl: srv.baseUrl,
      fetcher,
      includeDrafts: true,
    });
    assert.equal(draftIncludedReport.ok, true);
    assert.equal(draftIncludedReport.summary.skipped, 0);
    assert.equal(draftIncludedReport.summary.audited, 1);
    assert.equal(draftIncludedReport.results[0].status, 'pass');

    // 11. RFC 4180 CSV formula injection neutralization
    const hostileReport = {
      results: [
        { status: 'pass', title: '=CMD()', old_path: '/a', new_path: '/en/a', httpStatus: 200, checks: {}, issues: ['=HYPERLINK("http://x")'] },
        { status: 'pass', title: '+1', old_path: '/b', new_path: '/en/b', httpStatus: 200, checks: {}, issues: [] },
        { status: 'pass', title: '-2', old_path: '/c', new_path: '/en/c', httpStatus: 200, checks: {}, issues: [] },
        { status: 'pass', title: '@SUM(A1:A2)', old_path: '/d', new_path: '/en/d', httpStatus: 200, checks: {}, issues: [] },
        { status: 'pass', title: '\t=1', old_path: '/e', new_path: '/en/e', httpStatus: 200, checks: {}, issues: [] },
        { status: 'pass', title: ' =1', old_path: '/f', new_path: '/en/f', httpStatus: 200, checks: {}, issues: ['Quoted "text"\nnewline'] },
      ],
    };
    const csv = buildVerifyReportCsv(hostileReport);
    assert.ok(csv.includes('\r\n'), 'CSV must use RFC 4180 CRLF line endings');
    const lines = csv.trimEnd().split('\r\n');
    assert.equal(lines.length, 7);
    assert.ok(lines[1].includes(`"'=CMD()"`), `Expected =CMD() neutralized, got: ${lines[1]}`);
    assert.ok(lines[1].includes(`"'=HYPERLINK(""http://x"")"`), `Expected issue formula + quote escaping, got: ${lines[1]}`);
    assert.ok(lines[2].includes(`"'+1"`), `Expected +1 neutralized, got: ${lines[2]}`);
    assert.ok(lines[3].includes(`"'-2"`), `Expected -2 neutralized, got: ${lines[3]}`);
    assert.ok(lines[4].includes(`"'@SUM(A1:A2)"`), `Expected @SUM neutralized, got: ${lines[4]}`);
    assert.ok(lines[5].includes(`"'\t=1"`), `Expected \\t=1 neutralized, got: ${lines[5]}`);
    assert.ok(lines[6].includes(`"' =1"`), `Expected leading-space =1 neutralized, got: ${lines[6]}`);
    assert.ok(lines[6].includes(`"Quoted ""text"" newline"`), `Expected quotes escaped and newlines flattened, got: ${lines[6]}`);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 3. Real End-to-End WXR Migration -> /admin/import?tab=verify & /api/admin/import/verify
// ============================================================================

test('3. Real End-to-End WXR Migration -> /admin/import?tab=verify & /api/admin/import/verify (In-Process Local Audit)', async () => {
  const env = createIsolatedVyploEnv('vyplo-9d-e2e-');
  const { ctx } = env;
  let adminId = null;

  try {
    const { admin } = await seedUsers(ctx);
    adminId = admin.id;
    resetRateLimit(`admin-verify:${admin.id}`);

    // Store a real PNG in ctx.storage + media table
    const storageKey = 'uploads/2026/hero-seo.png';
    await ctx.storage.put(storageKey, VALID_PNG, { contentType: 'image/png' });
    await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by)
       VALUES (?, 'hero-seo.png', 'png', 'image/png', 'image', ?, ?, ?)`,
      [storageKey, VALID_PNG.length, `/media/${storageKey}`, admin.id]
    );

    // Import a real WordPress WXR XML with Rank Math SEO, FAQPage JSON-LD, old permalink, and local /media/... image
    const wxrXml = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:wp="http://wordpress.org/export/1.2/"
>
<channel>
  <title>Legacy WP Site</title>
  <link>https://old-wp.example</link>
  <wp:wxr_version>1.2</wp:wxr_version>
  <item>
    <title>Complete SEO Migration Guide</title>
    <link>https://old-wp.example/2024/05/seo-guide/</link>
    <wp:post_id>42</wp:post_id>
    <wp:post_date>2024-05-10 12:00:00</wp:post_date>
    <wp:post_name>seo-guide</wp:post_name>
    <wp:status>publish</wp:status>
    <wp:post_type>post</wp:post_type>
    <excerpt:encoded><![CDATA[Preserve rankings during your WordPress to Vyplo migration.]]></excerpt:encoded>
    <content:encoded><![CDATA[
      <p>Migrating from WordPress to Vyplo preserves every SEO signal.</p>
      <figure><img src="/media/uploads/2026/hero-seo.png" alt="SEO Migration Architecture"></figure>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "Does Vyplo verify 301 redirects?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "Yes, in-process and via CLI."
            }
          }
        ]
      }
      </script>
    ]]></content:encoded>
    <wp:postmeta>
      <wp:meta_key>rank_math_title</wp:meta_key>
      <wp:meta_value><![CDATA[SEO Migration Guide | Vyplo]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key>rank_math_description</wp:meta_key>
      <wp:meta_value><![CDATA[Step-by-step WordPress to Vyplo SEO migration verification guide.]]></wp:meta_value>
    </wp:postmeta>
    <wp:postmeta>
      <wp:meta_key>rank_math_canonical_url</wp:meta_key>
      <wp:meta_value><![CDATA[https://cms.vyplo.test/en/seo-guide]]></wp:meta_value>
    </wp:postmeta>
  </item>
</channel>
</rss>`;

    const wxrRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/wxr', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          xml: wxrXml,
          lang: 'en',
          dryRun: false,
          createRedirects: true,
          downloadMedia: false,
        }),
      }),
      ctx
    );
    assert.equal(wxrRes.status, 200);
    const wxrData = await wxrRes.json();
    assert.equal(wxrData.ok, true);
    assert.equal(wxrData.importedPosts, 1);
    assert.equal(wxrData.redirectsCreated, 1);
    assert.equal(wxrData.schemasPreserved, 1);
    assert.equal(wxrData.manifest.length, 1);

    // 3A. Verify GET /admin/import?tab=verify (200, #verify-audit-form, strict CSP, zero inline <script>/on*=)
    const tabRes = await handleRequest(
      new Request('https://cms.vyplo.test/admin/import?tab=verify', {
        headers: { Cookie: admin.cookie },
      }),
      ctx
    );
    assert.equal(tabRes.status, 200);
    const csp = tabRes.headers.get('Content-Security-Policy') || '';
    assert.ok(csp.includes("script-src 'self'"), `Expected strict CSP script-src 'self', got: ${csp}`);
    const tabHtml = await tabRes.text();
    assert.ok(tabHtml.includes('id="verify-audit-form"'), 'Verify tab must render #verify-audit-form');

    // Assert zero inline <script> blocks (every <script> must have src= and empty body)
    const scriptMatches = [...tabHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const m of scriptMatches) {
      const attrs = m[1] || '';
      const body = (m[2] || '').trim();
      assert.ok(/\bsrc\s*=/i.test(attrs), `Found inline <script> without src attribute: <script${attrs}>`);
      assert.equal(body, '', `Found non-empty inline <script> body: ${body.slice(0, 80)}`);
    }
    // Assert zero inline event handlers (on*=) inside HTML tags
    const inlineHandlerRe = /<[a-z][^>]*\s+on[a-z]+\s*=/i;
    assert.equal(inlineHandlerRe.test(tabHtml), false, 'Admin verify page must contain zero inline on*= event handlers');

    // Assert admin-editor.js binds #verify-audit-form cleanly using DOM APIs (zero innerHTML in verify controller)
    assert.ok(tabHtml.includes('/assets/admin-editor.js'), 'Admin verify page must load /assets/admin-editor.js');
    const editorJs = fs.readFileSync(path.join(REPO_ROOT, 'public', 'assets', 'admin-editor.js'), 'utf8');
    const verifyStart = editorJs.indexOf("const verifyForm = document.getElementById('verify-audit-form');");
    assert.ok(verifyStart > 0, 'public/assets/admin-editor.js must contain #verify-audit-form controller');
    const verifyEnd = editorJs.indexOf('  // 13.', verifyStart);
    const verifySlice = verifyEnd > verifyStart ? editorJs.slice(verifyStart, verifyEnd) : editorJs.slice(verifyStart, verifyStart + 35000);
    assert.equal(/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/.test(verifySlice), false, 'Verify UI controller must never use innerHTML/outerHTML/insertAdjacentHTML');

    // 3B. Verify GET /api/admin/import/verify/auto-manifest
    const autoManifestRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify/auto-manifest', {
        headers: { Cookie: admin.cookie },
      }),
      ctx
    );
    assert.equal(autoManifestRes.status, 200);
    const autoManifestJson = await autoManifestRes.json();
    assert.equal(autoManifestJson.ok, true);
    assert.equal(autoManifestJson.manifest.source, 'vyplo-db-auto');
    const autoEntry = autoManifestJson.manifest.entries.find((e) => e.slug === 'seo-guide');
    assert.ok(autoEntry, 'Auto-manifest must include imported published post seo-guide');
    assert.equal(autoEntry.old_path, '/2024/05/seo-guide');
    assert.equal(autoEntry.new_path, '/en/seo-guide');
    assert.equal(autoEntry.seo_title, 'SEO Migration Guide | Vyplo');
    assert.equal(autoEntry.seo_description, 'Step-by-step WordPress to Vyplo SEO migration verification guide.');
    assert.equal(autoEntry.has_schema, true);

    // 3C-pre. Fresh Vyplo DB has seo_global.allow_indexing=false by default: verify auditor catches accidental noindex!
    const preIndexRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto', mode: 'local', checkImages: true }),
      }),
      ctx
    );
    assert.equal(preIndexRes.status, 200);
    const preIndexJson = await preIndexRes.json();
    assert.equal(preIndexJson.report.results[0].checks.robots.status, 'warn');
    assert.match(preIndexJson.report.results[0].checks.robots.actual, /noindex/i);

    // Enable site-wide search engine indexing for go-live verification
    await setSetting(ctx, 'seo_global', {
      allow_indexing: true,
      default_og_image: '',
      robots_txt: 'User-agent: *\nAllow: /\nSitemap: https://cms.vyplo.test/sitemap.xml',
    });

    // 3C. Verify POST /api/admin/import/verify — JSON sourceMode: 'auto'
    const autoRunRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto', mode: 'local', checkImages: true }),
      }),
      ctx
    );
    assert.equal(autoRunRes.status, 200);
    const autoRunJson = await autoRunRes.json();
    assert.equal(autoRunJson.ok, true);
    assert.equal(autoRunJson.mode, 'local');
    assert.equal(autoRunJson.sourceMode, 'auto');
    assert.equal(autoRunJson.report.summary.score, 100);
    assert.equal(autoRunJson.report.summary.failed, 0);
    assert.equal(autoRunJson.report.summary.warned, 0);
    assert.equal(autoRunJson.report.summary.redirectsOk, 1);

    const auditedRow = autoRunJson.report.results.find((r) => r.new_path === '/en/seo-guide');
    assert.ok(auditedRow);
    assert.equal(auditedRow.status, 'pass');
    assert.equal(auditedRow.httpStatus, 200);
    assert.equal(auditedRow.checks.redirect.status, 'pass');
    assert.equal(auditedRow.checks.redirect.httpStatus, 301);
    assert.equal(auditedRow.checks.title.status, 'pass');
    assert.equal(auditedRow.checks.metaDescription.status, 'pass');
    assert.equal(auditedRow.checks.canonical.status, 'pass');
    assert.equal(auditedRow.checks.jsonLd.status, 'pass');
    assert.ok(auditedRow.checks.jsonLd.types.includes('FAQPage'), `Expected FAQPage in JSON-LD types, got: ${JSON.stringify(auditedRow.checks.jsonLd.types)}`);
    assert.equal(auditedRow.checks.images.status, 'pass');
    assert.ok(auditedRow.checks.images.ok >= 1, 'Expected local image /media/uploads/2026/hero-seo.png verified HTTP 200');

    // 3D. Verify POST /api/admin/import/verify — JSON sourceMode: 'manifest'
    const manifestRunRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sourceMode: 'manifest',
          mode: 'local',
          manifest: { source: 'wxr', manifest: wxrData.manifest },
        }),
      }),
      ctx
    );
    assert.equal(manifestRunRes.status, 200);
    const manifestRunJson = await manifestRunRes.json();
    assert.equal(manifestRunJson.ok, true);
    assert.equal(manifestRunJson.sourceMode, 'manifest');
    assert.equal(manifestRunJson.report.summary.score, 100);
    assert.equal(manifestRunJson.report.summary.failed, 0);

    // 3E. Verify POST /api/admin/import/verify — multipart/form-data uploaded migration-manifest.json
    const fd = new FormData();
    fd.set('source_mode', 'manifest');
    fd.set('target_mode', 'local');
    fd.set('check_images', '1');
    fd.set(
      'manifest_file',
      new File([JSON.stringify({ source: 'wxr', manifest: wxrData.manifest })], 'migration-manifest.json', {
        type: 'application/json',
      })
    );
    const multipartRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
        },
        body: fd,
      }),
      ctx
    );
    assert.equal(multipartRes.status, 200);
    const multipartJson = await multipartRes.json();
    assert.equal(multipartJson.ok, true);
    assert.equal(multipartJson.report.summary.score, 100);
    assert.equal(multipartJson.report.summary.failed, 0);

    // 3F. Verify POST /api/admin/import/verify — format: 'csv'
    const csvRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto', mode: 'local', format: 'csv' }),
      }),
      ctx
    );
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get('Content-Type') || '').toLowerCase().includes('text/csv'));
    assert.equal(csvRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.ok((csvRes.headers.get('Content-Disposition') || '').includes('attachment'));
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('/2024/05/seo-guide'));
    assert.ok(csvText.includes('/en/seo-guide'));
    assert.ok(csvText.includes('"pass"'));
  } finally {
    if (adminId !== null) resetRateLimit(`admin-verify:${adminId}`);
    env.cleanup();
  }
});

// ============================================================================
// 4. Direct CLI `node bin/cli.js verify` Live HTTP Subprocess E2E
// ============================================================================

test('4. Direct CLI `node bin/cli.js verify` Live HTTP Subprocess E2E', async () => {
  const workDir = makeTempDir('vyplo-9d-cli-');

  const srv = await startMockServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/old-clean') {
      res.writeHead(301, { Location: '/en/clean' });
      res.end();
      return;
    }
    if (pathname === '/old-warn') {
      res.writeHead(302, { Location: '/en/warn' });
      res.end();
      return;
    }
    if (pathname === '/media/ok.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(VALID_PNG.length) });
      if (req.method === 'HEAD') res.end();
      else res.end(VALID_PNG);
      return;
    }
    if (pathname === '/en/clean') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: '=SUM(1,2) Clean Guide',
          description: 'Clean migrated guide.',
          canonical: `${srv.baseUrl}/en/clean`,
          jsonLdBlocks: [{ '@context': 'https://schema.org', '@type': 'Article', headline: 'Clean' }],
          body: '<img src="/media/ok.png" alt="OK">',
        })
      );
      return;
    }
    if (pathname === '/en/warn') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Warn Page',
          description: 'Has 302 redirect.',
          canonical: `${srv.baseUrl}/en/warn`,
        })
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  try {
    const cleanManifestPath = path.join(workDir, 'clean-manifest.json');
    fs.writeFileSync(
      cleanManifestPath,
      JSON.stringify(
        {
          source: 'cli-test',
          entries: [
            {
              old_path: '/old-clean',
              new_path: '/en/clean',
              title: '=SUM(1,2) Clean Guide',
              seo_title: '=SUM(1,2) Clean Guide',
              seo_description: 'Clean migrated guide.',
              canonical_url: `${srv.baseUrl}/en/clean`,
              expects_schema: true,
            },
          ],
        },
        null,
        2
      ),
      'utf8'
    );

    const warnManifestPath = path.join(workDir, 'warn-manifest.json');
    fs.writeFileSync(
      warnManifestPath,
      JSON.stringify({
        entries: [
          {
            old_path: '/old-warn',
            new_path: '/en/warn',
            title: 'Warn Page',
            seo_title: 'Warn Page',
            seo_description: 'Has 302 redirect.',
            canonical_url: `${srv.baseUrl}/en/warn`,
          },
        ],
      }),
      'utf8'
    );

    const failManifestPath = path.join(workDir, 'fail-manifest.json');
    fs.writeFileSync(
      failManifestPath,
      JSON.stringify({
        entries: [{ new_path: '/en/does-not-exist-404', title: 'Missing 404' }],
      }),
      'utf8'
    );

    // 4A. Clean manifest + --json -> exit 0, valid JSON, score === 100, failed === 0
    const resClean = await runCliAsync(
      ['verify', cleanManifestPath, '--url', srv.baseUrl, '--json'],
      { cwd: workDir }
    );
    assert.equal(resClean.timedOut, false);
    assert.equal(resClean.code, 0, `Expected exit 0, got ${resClean.code}; stderr=${resClean.stderr}`);
    const parsedClean = JSON.parse(resClean.stdout);
    assert.equal(parsedClean.ok, true);
    assert.equal(parsedClean.summary.score, 100);
    assert.equal(parsedClean.summary.failed, 0);

    // 4B. --report out.json & --report out.csv -> writes valid JSON report and formula-safe CSV
    const resJsonReport = await runCliAsync(
      ['verify', '--manifest', cleanManifestPath, '--url', srv.baseUrl, '--report', 'out.json'],
      { cwd: workDir }
    );
    assert.equal(resJsonReport.code, 0, `stderr=${resJsonReport.stderr}`);
    const outJsonPath = path.join(workDir, 'out.json');
    assert.equal(fs.existsSync(outJsonPath), true);
    const writtenJson = JSON.parse(fs.readFileSync(outJsonPath, 'utf8'));
    assert.equal(writtenJson.summary.score, 100);

    const resCsvReport = await runCliAsync(
      ['verify', '--manifest', cleanManifestPath, '--url', srv.baseUrl, '--report', 'out.csv'],
      { cwd: workDir }
    );
    assert.equal(resCsvReport.code, 0, `stderr=${resCsvReport.stderr}`);
    const outCsvPath = path.join(workDir, 'out.csv');
    assert.equal(fs.existsSync(outCsvPath), true);
    const writtenCsv = fs.readFileSync(outCsvPath, 'utf8');
    assert.ok(writtenCsv.includes(`"'=SUM(1,2) Clean Guide"`), `Expected formula-neutralized title in CSV, got: ${writtenCsv}`);

    // 4C. Manifest with warning: without --strict -> exit 0; with --strict -> exit 1
    const resWarnDefault = await runCliAsync(
      ['verify', warnManifestPath, '--url', srv.baseUrl, '--json'],
      { cwd: workDir }
    );
    assert.equal(resWarnDefault.code, 0, 'Warning without --strict must exit 0');
    const warnData = JSON.parse(resWarnDefault.stdout);
    assert.equal(warnData.summary.warned, 1);
    assert.equal(warnData.summary.failed, 0);

    const resWarnStrict = await runCliAsync(
      ['verify', warnManifestPath, '--url', srv.baseUrl, '--strict', '--json'],
      { cwd: workDir }
    );
    assert.equal(resWarnStrict.code, 1, 'Warning with --strict must exit 1');

    // 4D. Manifest with 404 failure -> exit 1
    const resFail = await runCliAsync(
      ['verify', failManifestPath, '--url', srv.baseUrl, '--json'],
      { cwd: workDir }
    );
    assert.equal(resFail.code, 1, '404 failure must exit 1');
    const failData = JSON.parse(resFail.stdout);
    assert.equal(failData.summary.failed, 1);

    // 4E. --help -> exit 0
    const resHelp = await runCliAsync(['verify', '--help'], { cwd: workDir });
    assert.equal(resHelp.code, 0);
    assert.match(resHelp.stdout, /vyplo verify/i);
  } finally {
    await srv.close();
    removeDirSafe(workDir);
  }
});

// ============================================================================
// 5. Red-Team Security Suite (Lot 9D)
// ============================================================================

test('5A. Red-Team RBAC & CSRF enforcement on verify endpoints', async () => {
  const env = createIsolatedVyploEnv('vyplo-9d-rbac-');
  const { ctx } = env;
  let adminId = null;

  try {
    const { admin, editor } = await seedUsers(ctx);
    adminId = admin.id;
    resetRateLimit(`admin-verify:${admin.id}`);

    // Unauthenticated blocked (401 on API, 302 on HTML tab)
    const unauthAuto = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify/auto-manifest'),
      ctx
    );
    assert.equal(unauthAuto.status, 401);

    const unauthVerify = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: { Origin: 'https://cms.vyplo.test', 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceMode: 'auto' }),
      }),
      ctx
    );
    assert.equal(unauthVerify.status, 401);

    const unauthTab = await handleRequest(
      new Request('https://cms.vyplo.test/admin/import?tab=verify'),
      ctx
    );
    assert.equal(unauthTab.status, 302);

    // Logged-in editor receives 403 on both API endpoints & verify tab
    const editorAuto = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify/auto-manifest', {
        headers: { Cookie: editor.cookie },
      }),
      ctx
    );
    assert.equal(editorAuto.status, 403);

    const editorVerify = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: editor.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto' }),
      }),
      ctx
    );
    assert.equal(editorVerify.status, 403);

    const editorTab = await handleRequest(
      new Request('https://cms.vyplo.test/admin/import?tab=verify', {
        headers: { Cookie: editor.cookie },
      }),
      ctx
    );
    assert.equal(editorTab.status, 403);

    // Admin POST with mismatched Origin -> 403 (CSRF)
    const evilOriginRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto' }),
      }),
      ctx
    );
    assert.equal(evilOriginRes.status, 403);

    // Admin POST with missing Origin/Referer -> 403 (CSRF)
    const missingOriginRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto' }),
      }),
      ctx
    );
    assert.equal(missingOriginRes.status, 403);
  } finally {
    if (adminId !== null) resetRateLimit(`admin-verify:${adminId}`);
    env.cleanup();
  }
});

test('5B. Red-Team External SSRF Guard blocks loopback, RFC1918, metadata, file & javascript URLs', async () => {
  const env = createIsolatedVyploEnv('vyplo-9d-ssrf-');
  const { ctx } = env;
  let adminId = null;

  try {
    const { admin } = await seedUsers(ctx);
    adminId = admin.id;
    resetRateLimit(`admin-verify:${admin.id}`);

    const blockedUrls = [
      'http://127.0.0.1:8787',
      'http://localhost:8788',
      'http://[::1]:8787',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.5',
      'http://192.168.1.10',
      'file:///etc/passwd',
      'javascript:alert(1)',
    ];

    for (const targetUrl of blockedUrls) {
      const res = await handleRequest(
        new Request('https://cms.vyplo.test/api/admin/import/verify', {
          method: 'POST',
          headers: {
            Cookie: admin.cookie,
            Origin: 'https://cms.vyplo.test',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            sourceMode: 'auto',
            mode: 'external',
            target_url: targetUrl,
          }),
        }),
        ctx
      );
      assert.equal(res.status, 400, `SSRF target ${targetUrl} must return HTTP 400, got ${res.status}`);
      const body = await res.json();
      assert.equal(body.ok, false);
    }

    // Also verify createExternalSafeFetcher throws directly for unsafe URLs
    assert.throws(() => createExternalSafeFetcher('http://169.254.169.254/latest/meta-data'));
    assert.throws(() => createExternalSafeFetcher('http://127.0.0.1:8787'));
  } finally {
    if (adminId !== null) resetRateLimit(`admin-verify:${adminId}`);
    env.cleanup();
  }
});

test('5C. Red-Team Internal Fetcher Isolation blocks /admin, /%61dmin, /api/admin/export, cross-origin & strips Cookies', async () => {
  const observedRequests = [];
  const fakeCtx = {
    assets: null,
    async _internalFetch(req) {
      observedRequests.push(req);
      return new Response('<html><head><title>Public</title></head><body>OK</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };

  const fetcher = createInternalVyploFetcher(fakeCtx, 'https://cms.vyplo.test');

  const blockedTargets = [
    'https://cms.vyplo.test/admin',
    'https://cms.vyplo.test/admin/users',
    'https://cms.vyplo.test/%61dmin',
    'https://cms.vyplo.test/%61dmin/users',
    'https://cms.vyplo.test/api/admin/export',
    'https://evil.example/en/post',
    'http://169.254.169.254/latest/meta-data',
  ];

  for (const target of blockedTargets) {
    const res = await fetcher(target, { method: 'GET' });
    assert.equal(res.ok, false, `Internal fetcher must block ${target}`);
    assert.equal(res.status, 0);
  }
  assert.equal(observedRequests.length, 0, '_internalFetch must NEVER be invoked for restricted or cross-origin paths');

  // Allowed public path works and carries zero Cookie / Authorization headers
  const okRes = await fetcher('https://cms.vyplo.test/en/hello', { method: 'GET' });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.status, 200);
  assert.equal(observedRequests.length, 1);
  assert.equal(observedRequests[0].headers.get('cookie'), null, 'Internal fetcher must never send Cookie headers');
  assert.equal(observedRequests[0].headers.get('authorization'), null, 'Internal fetcher must never send Authorization headers');
});

test('5D. Red-Team Same-Origin Image Containment never probes external or metadata image origins', async () => {
  const fetchedUrls = [];
  const baseUrl = 'https://site.vyplo.test';

  const spyFetcher = async (url, opts = {}) => {
    fetchedUrls.push({ url, method: opts.method || 'GET' });
    const parsed = new URL(url);
    if (parsed.pathname === '/en/containment') {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        text: buildHtmlPage({
          title: 'Containment Page',
          description: 'Tests strict same-origin image containment.',
          canonical: `${baseUrl}/en/containment`,
          body: `
            <img src="http://169.254.169.254/leak.png" alt="Metadata SSRF">
            <img src="https://thirdparty.invalid/tracker.png" alt="Third-party tracker">
            <img src="/media/local-safe.png" alt="Local Safe">
          `,
        }),
      };
    }
    if (parsed.pathname === '/media/local-safe.png') {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/png' }),
        text: '',
      };
    }
    return { ok: true, status: 404, headers: new Headers(), text: '' };
  };

  const report = await auditMigrationManifest({
    manifest: [
      {
        new_path: '/en/containment',
        title: 'Containment Page',
        seo_title: 'Containment Page',
        seo_description: 'Tests strict same-origin image containment.',
        canonical_url: `${baseUrl}/en/containment`,
        featured_image_url: 'http://169.254.169.254/featured-leak.png',
      },
    ],
    baseUrl,
    fetcher: spyFetcher,
    checkImages: true,
  });

  assert.equal(report.ok, true);
  assert.equal(report.results[0].status, 'pass');
  assert.equal(report.results[0].checks.images.status, 'pass');
  assert.equal(report.results[0].checks.images.checked, 1);
  assert.equal(report.results[0].checks.images.ok, 1);
  assert.equal(report.results[0].checks.images.skippedExternal, 3);

  for (const call of fetchedUrls) {
    const u = new URL(call.url);
    assert.equal(u.origin, baseUrl, `Fetcher must NEVER probe external origin: ${call.url}`);
    assert.ok(!call.url.includes('169.254.169.254'), `Leaked metadata probe: ${call.url}`);
    assert.ok(!call.url.includes('thirdparty.invalid'), `Leaked third-party probe: ${call.url}`);
  }
});

test('5E. Red-Team DEMO_MODE allows read-only local verify (200) and blocks external verify (403)', async () => {
  const env = createIsolatedVyploEnv('vyplo-9d-demo-');
  const { ctx } = env;
  let adminId = null;

  try {
    const { admin } = await seedUsers(ctx);
    adminId = admin.id;
    resetRateLimit(`admin-verify:${admin.id}`);
    ctx.env = { ...ctx.env, DEMO_MODE: '1' };

    // Local in-process verify -> 200
    const localRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto', mode: 'local' }),
      }),
      ctx
    );
    assert.equal(localRes.status, 200);
    const localJson = await localRes.json();
    assert.equal(localJson.ok, true);

    // External URL verify in DEMO_MODE -> 403
    const extRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sourceMode: 'auto',
          mode: 'external',
          target_url: 'https://example.com',
        }),
      }),
      ctx
    );
    assert.equal(extRes.status, 403);
    const extJson = await extRes.json();
    assert.equal(extJson.ok, false);
    assert.match(extJson.error, /demo/i);
  } finally {
    if (adminId !== null) resetRateLimit(`admin-verify:${adminId}`);
    env.cleanup();
  }
});

test('5F. Red-Team CLI --report refuses symlinks/junctions (inside & outside cwd) and directory overwrites', async () => {
  const rootDir = makeTempDir('vyplo-9d-symlink-');
  const workDir = path.join(rootDir, 'work');
  const outsideTargetDir = path.join(rootDir, 'outside-secret');
  const existingSubDir = path.join(workDir, 'existing-dir');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outsideTargetDir, { recursive: true });
  fs.mkdirSync(existingSubDir, { recursive: true });

  const srv = await startMockServer((req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (pathname === '/en/safe') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        buildHtmlPage({
          title: 'Safe Page',
          description: 'Safe description.',
          canonical: `${srv.baseUrl}/en/safe`,
        })
      );
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });

  try {
    const manifestPath = path.join(workDir, 'manifest.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        entries: [{ new_path: '/en/safe', title: 'Safe Page', seo_title: 'Safe Page', seo_description: 'Safe description.' }],
      }),
      'utf8'
    );

    // Directory symlink/junction works without elevated privileges on both Windows ('junction') and POSIX ('dir')
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    const insideLink = path.join(workDir, 'escape-link');
    const outsideLink = path.join(rootDir, 'outside-link');
    fs.symlinkSync(outsideTargetDir, insideLink, linkType);
    fs.symlinkSync(outsideTargetDir, outsideLink, linkType);

    // 1. Inside-CWD symlink/junction traversal refused
    const resInside = await runCliAsync(
      ['verify', manifestPath, '--url', srv.baseUrl, '--report', path.join('escape-link', 'pwned.json')],
      { cwd: workDir }
    );
    assert.equal(resInside.code, 1, 'CLI must refuse writing --report through a symlink/junction inside cwd');
    assert.match(`${resInside.stdout}\n${resInside.stderr}`, /symbolic link/i);
    assert.equal(fs.existsSync(path.join(outsideTargetDir, 'pwned.json')), false);

    // 2. Outside-CWD nested symlink/junction traversal refused
    const resOutsideNested = await runCliAsync(
      ['verify', manifestPath, '--url', srv.baseUrl, '--report', path.join('..', 'outside-link', 'nested', 'pwned2.json')],
      { cwd: workDir }
    );
    assert.equal(resOutsideNested.code, 1, 'CLI must refuse writing --report through a symlink/junction outside cwd');
    assert.match(`${resOutsideNested.stdout}\n${resOutsideNested.stderr}`, /symbolic link/i);
    assert.equal(fs.existsSync(path.join(outsideTargetDir, 'nested', 'pwned2.json')), false);

    // 3. Existing directory overwrite refused
    const resDirOverwrite = await runCliAsync(
      ['verify', manifestPath, '--url', srv.baseUrl, '--report', 'existing-dir'],
      { cwd: workDir }
    );
    assert.equal(resDirOverwrite.code, 1, 'CLI must refuse overwriting an existing directory');
    assert.match(`${resDirOverwrite.stdout}\n${resDirOverwrite.stderr}`, /directory/i);

    // Remove junctions cleanly before recursive directory removal
    try { fs.unlinkSync(insideLink); } catch {}
    try { fs.unlinkSync(outsideLink); } catch {}
  } finally {
    await srv.close();
    removeDirSafe(rootDir);
  }
});

test('5G. Red-Team Admin Verify Rate Limit returns HTTP 429 with Retry-After after 30 requests', async () => {
  const env = createIsolatedVyploEnv('vyplo-9d-rl-');
  const { ctx } = env;
  let adminId = null;

  try {
    const { admin } = await seedUsers(ctx);
    adminId = admin.id;
    resetRateLimit(`admin-verify:${admin.id}`);

    // First 30 requests succeed
    for (let i = 0; i < 30; i++) {
      const res = await handleRequest(
        new Request('https://cms.vyplo.test/api/admin/import/verify', {
          method: 'POST',
          headers: {
            Cookie: admin.cookie,
            Origin: 'https://cms.vyplo.test',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ sourceMode: 'auto', mode: 'local' }),
        }),
        ctx
      );
      assert.equal(res.status, 200, `Request #${i + 1} should succeed with 200, got ${res.status}`);
    }

    // 31st request must be rate-limited with 429 + Retry-After
    const blockedRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/import/verify', {
        method: 'POST',
        headers: {
          Cookie: admin.cookie,
          Origin: 'https://cms.vyplo.test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sourceMode: 'auto', mode: 'local' }),
      }),
      ctx
    );
    assert.equal(blockedRes.status, 429);
    const retryAfter = Number(blockedRes.headers.get('Retry-After'));
    assert.ok(Number.isFinite(retryAfter) && retryAfter > 0, `Expected positive Retry-After header, got: ${blockedRes.headers.get('Retry-After')}`);
    const body = await blockedRes.json();
    assert.equal(body.ok, false);
  } finally {
    if (adminId !== null) resetRateLimit(`admin-verify:${adminId}`);
    env.cleanup();
  }
});
