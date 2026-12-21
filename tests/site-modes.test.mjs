/**
 * Vyplo 3-Mode Architecture (`fullstack` | `static_host` | `headless`) & Unified Single-Port
 * Static Site Host — Functional & Security Test Suite (Zero Dependencies — uses node:test)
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
import { migrateNodeDatabase } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { getSetting, normalizeFrontendUrl, resolveEntryPreviewTarget, resolveLiveSiteLink, setSetting } from '../src/core/site-config.js';
import { isBlockedStaticSegments, tryServeStaticHostFile } from '../src/static-host.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const MIGRATION_SQL_PATH = path.join(REPO_ROOT, 'migrations', '0001_core.sql');
const SERVER_ENTRY = path.join(REPO_ROOT, 'src', 'node-server.mjs');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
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

async function waitForHealth(baseUrl, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/health`);
}

function createMemoryCtx(envOverrides = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(MIGRATION_SQL_PATH, 'utf8'));
  migrateNodeDatabase(db);
  db.exec('PRAGMA foreign_keys = ON;');

  const wrappedDb = {
    async all(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async first(sql, params = []) {
      return db.prepare(sql).get(...params) ?? null;
    },
    async run(sql, params = []) {
      const res = db.prepare(sql).run(...params);
      return {
        success: true,
        changes: Number(res.changes ?? 0),
        lastRowId: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : null,
      };
    },
    async batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const { sql, params = [] } of statements) {
          const res = db.prepare(sql).run(...params);
          out.push({
            success: true,
            changes: Number(res.changes ?? 0),
            lastRowId: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : null,
          });
        }
        db.exec('COMMIT');
        return out;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw err;
      }
    },
  };

  const ctx = {
    platform: 'node',
    env: { ...envOverrides },
    executionCtx: null,
    db: wrappedDb,
    storage: {
      async put(key) { return { key, size: 0 }; },
      async get() { return null; },
      async head() { return null; },
      async delete() {},
    },
    ai: null,
    assets: null,
    publicDir: path.join(REPO_ROOT, 'public'),
    siteUrl: 'http://localhost:8787',
    secrets: {
      sessionSecret: crypto.randomBytes(32).toString('hex'),
      turnstileSecret: '',
      turnstileSiteKey: '',
      geminiApiKey: '',
      openaiApiKey: '',
      anthropicApiKey: '',
      ipSalt: crypto.randomBytes(16).toString('hex'),
    },
  };

  return { db, ctx, close: () => db.close() };
}

test('1. Site Mode routing & live link resolution (fullstack vs headless) + frontend_url security validation', async () => {
  const { ctx, close } = createMemoryCtx();
  try {
    // Default mode is fullstack (100% backwards compatible)
    const defaultCfg = await getSetting(ctx, 'site_config');
    assert.equal(defaultCfg.site_mode, 'fullstack');
    assert.equal(defaultCfg.frontend_url, '');

    const rootFullstack = await handleRequest(new Request('http://localhost:8787/'), ctx);
    assert.equal(rootFullstack.status, 302);
    assert.equal(rootFullstack.headers.get('location'), '/en/');

    const blogFullstack = await handleRequest(new Request('http://localhost:8787/en/'), ctx);
    assert.equal(blogFullstack.status, 200);

    const sitemapFullstack = await handleRequest(new Request('http://localhost:8787/sitemap.xml'), ctx);
    assert.equal(sitemapFullstack.status, 200);

    // Switch to headless mode without frontend_url
    await setSetting(ctx, 'site_config', { ...defaultCfg, site_mode: 'headless', frontend_url: '' });

    // GET / redirects to /admin (no phantom blog!)
    const rootHeadless = await handleRequest(new Request('http://localhost:8787/'), ctx);
    assert.equal(rootHeadless.status, 302);
    assert.equal(rootHeadless.headers.get('location'), '/admin');

    // Public SSR blog routes and sitemaps are disabled (404 + noindex)
    for (const p of ['/en/', '/ar/', '/en/hello-world', '/en/search?q=test', '/sitemap.xml', '/sitemap-en.xml']) {
      const r = await handleRequest(new Request(`http://localhost:8787${p}`), ctx);
      assert.equal(r.status, 404, `Headless mode must return 404 for ${p}`);
      assert.match(r.headers.get('x-robots-tag') || '', /noindex/i);
    }

    // Core Headless API, health, llms.txt, and admin remain 100% active
    const apiPosts = await handleRequest(new Request('http://localhost:8787/api/v1/posts'), ctx);
    assert.equal(apiPosts.status, 200);
    const health = await handleRequest(new Request('http://localhost:8787/health'), ctx);
    assert.equal(health.status, 200);
    const llms = await handleRequest(new Request('http://localhost:8787/llms.txt'), ctx);
    assert.equal(llms.status, 200);

    // Live site link helper across all 3 modes
    assert.deepEqual(resolveLiveSiteLink({ site_mode: 'fullstack', default_lang: 'ar' }), {
      mode: 'fullstack',
      href: '/ar/',
      external: true,
      configured: true,
    });
    assert.deepEqual(resolveLiveSiteLink({ site_mode: 'static_host', default_lang: 'ar', frontend_url: '' }), {
      mode: 'static_host',
      href: '/',
      external: true,
      configured: true,
    });
    assert.deepEqual(resolveLiveSiteLink({ site_mode: 'headless', default_lang: 'en', frontend_url: '' }), {
      mode: 'headless',
      href: '/admin/settings?tab=general#frontend-url',
      external: false,
      configured: false,
    });
    assert.deepEqual(
      resolveLiveSiteLink({ site_mode: 'headless', default_lang: 'en', frontend_url: 'https://frontend.example.com/' }),
      {
        mode: 'headless',
        href: 'https://frontend.example.com',
        external: true,
        configured: true,
      }
    );

    // Strict frontend_url validation blocks XSS, CRLF, file://, credentials
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'https://user:pass@evil.com',
      'https://evil.com\r\nX-Injected: 1',
      'https://evil.com" onclick="alert(1)',
      'not-a-url',
    ]) {
      const check = normalizeFrontendUrl(bad);
      assert.equal(check.ok, false, `normalizeFrontendUrl must reject: ${bad}`);
    }
    assert.deepEqual(normalizeFrontendUrl('https://rtl-demo.example/'), { ok: true, value: 'https://rtl-demo.example' });
    assert.deepEqual(normalizeFrontendUrl(''), { ok: true, value: '' });
  } finally {
    close();
  }
});

test('2. Static Host security denylist & symlink containment unit verification', async () => {
  const siteDir = makeTempDir('vyplo-statichost-unit-');
  const outsideDir = makeTempDir('vyplo-statichost-outside-');
  try {
    writeText(path.join(siteDir, 'index.html'), '<!doctype html><html><body><h1>Home</h1></body></html>');
    writeText(path.join(siteDir, 'about', 'index.html'), '<h1>About</h1>');
    writeText(path.join(siteDir, 'assets', 'css', 'style.css'), 'body{color:#fff}');
    writeText(path.join(siteDir, '.env'), 'SESSION_SECRET=supersecret\n');
    writeText(path.join(siteDir, '.local-data', 'main.sqlite'), 'SQLite format 3\0');
    writeText(path.join(siteDir, 'ContentFlow', 'api-proxy.php'), '<?php echo "secret"; ?>');
    writeText(path.join(siteDir, 'index.html.bak'), 'backup');
    writeText(path.join(siteDir, 'AGENTS.md'), '# internal');
    writeText(path.join(siteDir, 'storage', 'private.txt'), 'private');
    writeText(path.join(outsideDir, 'host-secret.txt'), 'OUTSIDE_SECRET');

    const linkPath = path.join(siteDir, 'leak-link.txt');
    try {
      fs.symlinkSync(path.join(outsideDir, 'host-secret.txt'), linkPath, 'file');
    } catch {
      fs.symlinkSync(outsideDir, path.join(siteDir, 'leak-dir'), 'junction');
    }

    // Valid files & clean URLs
    const home = await tryServeStaticHostFile(siteDir, '/');
    assert.equal(home.status, 200);
    assert.ok((await home.text()).includes('<h1>Home</h1>'));

    const aboutDirRedir = await tryServeStaticHostFile(siteDir, '/about');
    assert.equal(aboutDirRedir.status, 301);
    assert.equal(aboutDirRedir.headers.get('location'), '/about/');

    const aboutPage = await tryServeStaticHostFile(siteDir, '/about/');
    assert.equal(aboutPage.status, 200);
    assert.ok((await aboutPage.text()).includes('<h1>About</h1>'));

    const css = await tryServeStaticHostFile(siteDir, '/assets/css/style.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type') || '', /text\/css/);

    // Blocked sensitive files MUST return uniform 404
    const forbiddenPaths = [
      '/.env',
      '/%2eenv',
      '/.local-data/main.sqlite',
      '/ContentFlow/api-proxy.php',
      '/index.html.bak',
      '/AGENTS.md',
      '/storage/private.txt',
      '/../host-secret.txt',
      '/%2e%2e/host-secret.txt',
      '/leak-link.txt',
      '/leak-dir/host-secret.txt',
    ];
    for (const p of forbiddenPaths) {
      const r = await tryServeStaticHostFile(siteDir, p);
      if (r) {
        assert.equal(r.status, 404, `Forbidden path ${p} must return 404`);
      }
    }
    assert.equal(isBlockedStaticSegments(['.git', 'config']), true);
    assert.equal(isBlockedStaticSegments(['.well-known', 'security.txt']), false);
    assert.equal(isBlockedStaticSegments(['.well-known', '.secret']), true);
  } finally {
    fs.rmSync(siteDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('3. End-to-End Unified Single-Port Static Site Host + Smart Form Auto-Bind + Admin Switch (Live Node Server)', async () => {
  const siteDir = makeTempDir('vyplo-e2e-statichost-');
  const outsideDir = makeTempDir('vyplo-e2e-outside-');
  const port = await getFreePort();
  const baseUrl = `http://localhost:${port}`;
  let proc = null;

  try {
    // 1. Build a realistic Arabic RTL static site fixture (rtl-demo.example)
    writeText(
      path.join(siteDir, 'index.html'),
      `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><title>Arab VA</title><link rel="stylesheet" href="/assets/css/style.css"></head>
<body>
  <section id="contact">
    <h2>جاهز لبدء مشروعك الرقمي؟</h2>
    <form class="contact-form" action="https://formsubmit.co/contact@rtl-demo.example" method="POST">
      <label for="name">الاسم الكامل</label>
      <input id="name" name="name" type="text" placeholder="اسمك" required>
      <label for="email">البريد الإلكتروني</label>
      <input id="email" name="email" type="email" placeholder="email@example.com" required>
      <label for="message">رسالتك</label>
      <textarea id="message" name="message" placeholder="أخبرنا عن مشروعك..." required></textarea>
      <button type="submit">إرسال الرسالة</button>
    </form>
  </section>
</body>
</html>\n`
    );
    writeText(path.join(siteDir, 'about', 'index.html'), '<!doctype html><html lang="ar"><body><h1>من نحن</h1></body></html>\n');
    writeText(path.join(siteDir, 'assets', 'css', 'style.css'), 'body{background:#0b1120;color:#fff}\n');
    writeText(path.join(siteDir, 'robots.txt'), 'User-agent: *\nAllow: /\n# Custom Static Robots\n');
    writeText(path.join(siteDir, 'sitemap.xml'), '<?xml version="1.0"?><urlset><url><loc>https://rtl-demo.example/</loc></url></urlset>\n');
    writeText(path.join(siteDir, 'ContentFlow', 'api-proxy.php'), '<?php echo "SECRET_API_KEY"; ?>\n');
    writeText(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE\n');

    try {
      fs.symlinkSync(path.join(outsideDir, 'secret.txt'), path.join(siteDir, 'sym-secret.txt'), 'file');
    } catch {
      fs.symlinkSync(outsideDir, path.join(siteDir, 'sym-dir'), 'junction');
    }

    // 2. Run connectProject() on the static HTML site
    const conn = connectProject(siteDir, {
      vyploUrl: baseUrl,
      defaultLang: 'ar',
      agent: 'antigravity',
    });
    assert.equal(conn.ok, true);
    assert.equal(conn.siteMode, 'static_host');
    assert.equal(conn.forms.status, 'bound');
    assert.equal(conn.forms.created, 1);

    const envText = fs.readFileSync(path.join(siteDir, '.env'), 'utf8');
    assert.ok(envText.includes('VYPLO_SITE_MODE=static_host'));
    assert.ok(envText.includes('VYPLO_STATIC_DIR=.'));
    assert.ok(envText.includes(`PORT=${port}`));
    assert.ok(envText.includes('DEFAULT_LANG=ar'));

    const boundHtml = fs.readFileSync(path.join(siteDir, 'index.html'), 'utf8');
    assert.ok(boundHtml.includes('data-vyplo-bind="contact"'), 'index.html must bind form cleanly');
    assert.ok(boundHtml.includes('src="/embed.js"'), 'static_host bind must use same-origin /embed.js');
    assert.equal(boundHtml.includes('formsubmit.co'), false, 'External formsubmit.co action must be removed');
    assert.equal(fs.existsSync(path.join(siteDir, 'index.html.bak')), true, 'Original .bak backup must exist');

    // 3. Boot REAL unified Node server (`src/node-server.mjs`) with cwd = siteDir
    const childEnv = {
      ...process.env,
      VYPLO_DATA_DIR: path.join(siteDir, '.local-data'),
      VYPLO_STORAGE_DIR: path.join(siteDir, 'storage'),
    };
    delete childEnv.PORT;
    delete childEnv.SITE_URL;
    delete childEnv.VYPLO_STATIC_DIR;
    delete childEnv.VYPLO_SITE_MODE;

    proc = spawn(process.execPath, [SERVER_ENTRY], {
      cwd: siteDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await waitForHealth(baseUrl, 10000);

    // 4. Verify client's static site & assets AND Vyplo Admin/API/embed ALL work on ONE single port!
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const homeBody = await homeRes.text();
    assert.ok(homeBody.includes('جاهز لبدء مشروعك الرقمي؟'));
    assert.ok(homeBody.includes('data-vyplo-bind="contact"'));

    const aboutRes = await fetch(`${baseUrl}/about`, { redirect: 'manual' });
    assert.equal(aboutRes.status, 301);
    assert.equal(aboutRes.headers.get('location'), '/about/');
    const aboutFinal = await fetch(`${baseUrl}/about/`);
    assert.equal(aboutFinal.status, 200);
    assert.ok((await aboutFinal.text()).includes('من نحن'));

    // Client /assets/css/style.css AND Vyplo /assets/admin-editor.js & /assets/logo.svg coexist cleanly
    const clientCss = await fetch(`${baseUrl}/assets/css/style.css`);
    assert.equal(clientCss.status, 200);
    assert.ok((await clientCss.text()).includes('#0b1120'));

    const vyploAdminJs = await fetch(`${baseUrl}/_vyplo/assets/admin-editor.js`);
    assert.equal(vyploAdminJs.status, 200);
    assert.match(vyploAdminJs.headers.get('content-type') || '', /javascript/);

    const vyploLogo = await fetch(`${baseUrl}/_vyplo/assets/logo.svg`);
    assert.equal(vyploLogo.status, 200);
    assert.match(vyploLogo.headers.get('content-type') || '', /svg/);

    // Backward-compatible /assets/ alias also works when client does not shadow it
    const vyploLegacyAdminJs = await fetch(`${baseUrl}/assets/admin-editor.js`);
    assert.equal(vyploLegacyAdminJs.status, 200);

    const embedJs = await fetch(`${baseUrl}/embed.js`);
    assert.equal(embedJs.status, 200);
    assert.ok((await embedJs.text()).includes('bindExistingForms'));

    // Client's own robots.txt & sitemap.xml are preserved!
    const robotsRes = await fetch(`${baseUrl}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    assert.ok((await robotsRes.text()).includes('Custom Static Robots'));

    const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    assert.ok((await sitemapRes.text()).includes('https://rtl-demo.example/'));

    // NO phantom Vyplo blog at /ar/ or /en/!
    const phantomAr = await fetch(`${baseUrl}/ar/`);
    assert.equal(phantomAr.status, 404);
    const phantomEn = await fetch(`${baseUrl}/en/`);
    assert.equal(phantomEn.status, 404);

    // Security denylist: EVERY sensitive file returns 404!
    for (const secretPath of [
      '/.env',
      '/.local-data/main.sqlite',
      '/ContentFlow/api-proxy.php',
      '/index.html.bak',
      '/.mcp.json',
      '/AGENTS.md',
      '/vyplo-client.js',
      '/vyplo-embed-snippet.html',
      '/sym-secret.txt',
      '/sym-dir/secret.txt',
    ]) {
      const r = await fetch(`${baseUrl}${secretPath}`);
      assert.equal(r.status, 404, `Static host MUST block ${secretPath} with 404`);
    }

    // 5. Submit bound form (flat payload from embed.js) -> 201 + Arabic confirmation!
    const formRes = await fetch(`${baseUrl}/api/forms/contact/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Yassine',
        email: 'editor@rtl-demo.example',
        message: 'مرحباً، أريد موقعاً جديداً',
        _gotcha: '',
        _ts: Date.now() - 3000,
        page_url: `${baseUrl}/`,
        lang: 'ar',
      }),
    });
    assert.equal(formRes.status, 201);
    const formJson = await formRes.json();
    assert.equal(formJson.ok, true);
    assert.ok(formJson.confirmation_message.includes('Yassine'));

    // 6. Setup Wizard pre-selects `static_host` & `empty`, preserves mode on POST, and Admin links to `/`
    const setupPage = await fetch(`${baseUrl}/admin/setup`);
    assert.equal(setupPage.status, 200);
    const setupHtml = await setupPage.text();
    assert.ok(setupHtml.includes('<option value="static_host" selected>'), 'Setup wizard must pre-select static_host');
    assert.ok(setupHtml.includes('value="existing" checked'), 'Setup wizard must auto-lock to existing imported content when static pages/forms exist');
    assert.ok(setupHtml.includes('vp-mode-card-locked'), 'Locked card styling must be active for pre-imported sites');
    assert.ok(!setupHtml.includes('value="demo"'), 'Starter demo option must be locked off when pre-imported content exists');

    const setupForm = new URLSearchParams({
      site_name: 'Arab VA',
      tagline: 'فريق المساعدين الافتراضيين العرب',
      default_lang: 'ar',
      site_mode: 'static_host',
      start_mode: 'empty',
      username: 'admin',
      email: 'admin@rtl-demo.example',
      display_name: 'Yassine',
      password: 'StrongPassword!2026',
    });
    const setupPost = await fetch(`${baseUrl}/admin/setup`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/setup`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: setupForm.toString(),
    });
    assert.equal(setupPost.status, 302);
    const setCookie = setupPost.headers.get('set-cookie') || '';
    const sessionCookie = setCookie.split(';')[0];
    assert.ok(sessionCookie.includes('='), 'Setup must issue session cookie');

    // Admin dashboard top-left & View Live Site must point to `/` (NOT `/ar/`)!
    const adminDash = await fetch(`${baseUrl}/admin`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(adminDash.status, 200);
    const dashHtml = await adminDash.text();
    assert.ok(dashHtml.includes('href="/" target="_blank"'), 'Top-left & Dashboard live site link must point to / in static_host mode');
    assert.equal(dashHtml.includes('href="/ar/" target="_blank"'), false, 'Must NOT link to phantom /ar/ blog in static_host mode');

    // Settings → General rejects malicious javascript: frontend_url
    const badSettings = await fetch(`${baseUrl}/api/admin/settings/save`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/settings?tab=general`,
        Cookie: sessionCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        tab: 'general',
        site_name: 'Arab VA',
        tagline: 'Agency',
        site_mode: 'headless',
        frontend_url: 'javascript:alert(1)',
        admin_lang: 'en',
        default_lang: 'ar',
        translation_provider: 'workers-ai',
        timezone: 'UTC+0',
      }).toString(),
    });
    assert.equal(badSettings.status, 400);

    // Dynamically switching site_mode -> fullstack works live with ZERO restart!
    const switchFullstack = await fetch(`${baseUrl}/api/admin/settings/save`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: baseUrl,
        Referer: `${baseUrl}/admin/settings?tab=general`,
        Cookie: sessionCookie,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        tab: 'general',
        site_name: 'Arab VA',
        tagline: 'Agency',
        site_mode: 'fullstack',
        frontend_url: '',
        admin_lang: 'en',
        default_lang: 'ar',
        translation_provider: 'workers-ai',
        timezone: 'UTC+0',
      }).toString(),
    });
    assert.equal(switchFullstack.status, 302);

    const rootNowFullstack = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(rootNowFullstack.status, 302);
    assert.equal(rootNowFullstack.headers.get('location'), '/ar/');
  } finally {
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
    }
    fs.rmSync(siteDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('4. Admin Notification Badges, Electric Pulse Wave, Topbar Shortcuts & Lead Reader / Auto-Read / Reply API', async () => {
  const { db, ctx, close } = createMemoryCtx();
  try {
    // Seed admin user & session
    const uIns = await ctx.db.run(
      "INSERT INTO users (username, email, password_hash, role, display_name) VALUES ('admin', 'admin@vyplo.test', 'hash', 'admin', 'Admin')"
    );
    const { createSession } = await import('../src/core/auth.js');
    const cookieHeader = (await createSession(ctx, uIns.lastRowId, false, { userAgent: 'test', ip: '127.0.0.1' })).split(';')[0];

    // 1. With 0 unread leads & 0 pending comments: NO pulse dot, NO lead/comment badges, ONLY published posts pill (0)
    const emptyDash = await handleRequest(
      new Request('http://localhost:8787/admin', { headers: { Cookie: cookieHeader } }),
      ctx
    );
    assert.equal(emptyDash.status, 200);
    const emptyHtml = await emptyDash.text();
    assert.equal(emptyHtml.includes('id="nav-community-pulse"'), false, 'Pulse dot must be hidden when counts are 0');
    assert.equal(emptyHtml.includes('id="nav-leads-badge"'), false, 'Leads badge must be hidden when 0');
    assert.equal(emptyHtml.includes('id="topbar-leads-pill"'), false, 'Topbar leads pill must be hidden when 0');
    assert.ok(emptyHtml.includes('id="topbar-posts-pill"'), 'Published posts pill should appear in topbar');

    // 2. Seed 1 new lead with long message + 1 pending comment
    const longMsg = 'A'.repeat(280);
    const ldIns = await ctx.db.run(
      "INSERT INTO leads (form_name, name, email, subject, message, page_url, lang, status) VALUES ('contact', 'Yassine', 'y@example.com', 'Project Inquiry', ?, 'http://localhost:8787/', 'en', 'new')",
      [longMsg]
    );
    const pIns = await ctx.db.run(
      "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))",
      [uIns.lastRowId]
    );
    await ctx.db.run(
      "INSERT INTO comments (content_id, author_name, author_email, body, status) VALUES (?, 'Reader', 'r@example.com', 'Nice post', 'pending')",
      [pIns.lastRowId]
    );

    // 3. Verify /admin/leads shows pulse dot, sidebar badges, topbar pills, truncated preview, and reader modal
    const leadsRes = await handleRequest(
      new Request('http://localhost:8787/admin/leads', { headers: { Cookie: cookieHeader } }),
      ctx
    );
    assert.equal(leadsRes.status, 200);
    const leadsHtml = await leadsRes.text();
    assert.ok(leadsHtml.includes('id="nav-community-pulse"'), 'Community & SEO pulse dot must appear');
    assert.ok(leadsHtml.includes('id="nav-leads-badge">1<'), 'Sidebar Forms & Leads badge must show 1');
    assert.ok(leadsHtml.includes('id="nav-comments-badge">1<'), 'Sidebar Comments badge must show 1');
    assert.ok(leadsHtml.includes('id="topbar-leads-pill"'), 'Topbar leads pill must appear');
    assert.ok(leadsHtml.includes('id="topbar-comments-pill"'), 'Topbar comments pill must appear');
    assert.ok(leadsHtml.includes('vp-lead-preview'), 'Leads table must render compact truncated preview');
    assert.ok(leadsHtml.includes('id="lead-reader-modal"'), 'Lead reader modal must be present');

    // 4. JSON auto-mark-read endpoint works with same-origin CSRF
    const markReadRes = await handleRequest(
      new Request('http://localhost:8787/api/admin/leads/status', {
        method: 'POST',
        headers: {
          Cookie: cookieHeader,
          Origin: 'http://localhost:8787',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ id: ldIns.lastRowId, status: 'read' }),
      }),
      ctx
    );
    assert.equal(markReadRes.status, 200);
    const markJson = await markReadRes.json();
    assert.equal(markJson.ok, true);
    assert.equal(markJson.status, 'read');
    const dbLead = db.prepare('SELECT status FROM leads WHERE id = ?').get(ldIns.lastRowId);
    assert.equal(dbLead.status, 'read');

    // 5. Lead reply endpoint rejects when email connector is not configured (400) & enforces CSRF (403)
    const csrfReply = await handleRequest(
      new Request('http://localhost:8787/api/admin/leads/reply', {
        method: 'POST',
        headers: {
          Cookie: cookieHeader,
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: ldIns.lastRowId, subject: 'Re: Hi', message: 'Hello!' }),
      }),
      ctx
    );
    assert.equal(csrfReply.status, 403);

    const noConnReply = await handleRequest(
      new Request('http://localhost:8787/api/admin/leads/reply', {
        method: 'POST',
        headers: {
          Cookie: cookieHeader,
          Origin: 'http://localhost:8787',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: ldIns.lastRowId, subject: 'Re: Hi', message: 'Hello!' }),
      }),
      ctx
    );
    assert.equal(noConnReply.status, 400);
  } finally {
    close();
  }
});

test('5. Unified Preview Target Resolution across fullstack, static_host & headless (zero fallback theme leak)', async () => {
  // Unit assertions on resolveEntryPreviewTarget
  const hlWithUrl = resolveEntryPreviewTarget(
    { site_mode: 'headless', frontend_url: 'https://astro.example', post_url_pattern: '/blog/{category}/{slug}/' },
    { contentId: 7, postType: 'post', status: 'draft', lang: 'en', slug: 'pin-seo', categorySlug: 'seo' }
  );
  assert.equal(hlWithUrl.href, 'https://astro.example/blog/seo/pin-seo/');
  assert.equal(hlWithUrl.usesNativeTheme, false);

  const hlNoUrl = resolveEntryPreviewTarget(
    { site_mode: 'headless', frontend_url: '', post_url_pattern: '/blog/{slug}/' },
    { contentId: 7, postType: 'post', status: 'draft', lang: 'en', slug: 'pin-seo' }
  );
  assert.equal(hlNoUrl.href, '');
  assert.equal(hlNoUrl.usesNativeTheme, false);
  assert.equal(hlNoUrl.externalSiteNotice, true);

  const stBlog = resolveEntryPreviewTarget(
    { site_mode: 'static_host', post_url_pattern: '/blog/{slug}/' },
    { contentId: 20, postType: 'post', status: 'draft', lang: 'en', slug: 'guide', hasStaticBlog: true }
  );
  assert.equal(stBlog.href, '/blog/guide/');
  assert.equal(stBlog.usesNativeTheme, false);

  const fsDraft = resolveEntryPreviewTarget(
    { site_mode: 'fullstack', url_mode: 'prefixed' },
    { contentId: 5, postType: 'post', status: 'draft', lang: 'en', slug: 'my-draft' }
  );
  assert.equal(fsDraft.href, '/preview/5?lang=en');
  assert.equal(fsDraft.usesNativeTheme, true);

  // Live router assertions for /preview/:id in headless mode (with & without frontend_url)
  const { ctx, db, close } = createMemoryCtx();
  try {
    const setupRes = await handleRequest(
      new Request('http://localhost:8787/admin/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost:8787' },
        body: new URLSearchParams({
          site_name: 'Astro Headless',
          default_lang: 'en',
          site_mode: 'headless',
          frontend_url: 'http://localhost:4321',
          start_mode: 'empty',
          username: 'admin',
          email: 'admin@astro.example',
          display_name: 'Admin',
          password: 'StrongPassword#2027',
        }).toString(),
      }),
      ctx
    );
    assert.equal(setupRes.status, 302);
    const cookieHeader = (setupRes.headers.getSetCookie?.() || [setupRes.headers.get('set-cookie')])
      .map((c) => c.split(';')[0])
      .join('; ');

    const cfg = await getSetting(ctx, 'site_config');
    await setSetting(ctx, 'site_config', { ...cfg, site_mode: 'headless', frontend_url: 'http://localhost:4321', post_url_pattern: '/blog/{category}/{slug}/' });

    const catIns = await ctx.db.run("INSERT INTO terms (taxonomy) VALUES ('category')");
    await ctx.db.run("INSERT INTO term_translations (term_id, lang, slug, name) VALUES (?, 'en', 'seo', 'SEO')", [catIns.lastRowId]);
    const postIns = await ctx.db.run("INSERT INTO content (post_type, status) VALUES ('post', 'draft')");
    await ctx.db.run(
      "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'astro-post', 'Astro Post', '<p>Hi</p>', 'Hi')",
      [postIns.lastRowId]
    );
    await ctx.db.run('INSERT INTO content_terms (content_id, term_id) VALUES (?, ?)', [postIns.lastRowId, catIns.lastRowId]);

    // 1. Headless WITH frontend_url -> 302 to Astro URL (never renders Vyplo white fallback theme!)
    const prevWithUrl = await handleRequest(
      new Request(`http://localhost:8787/preview/${postIns.lastRowId}?lang=en`, { headers: { Cookie: cookieHeader } }),
      ctx
    );
    assert.equal(prevWithUrl.status, 302);
    assert.equal(prevWithUrl.headers.get('location'), 'http://localhost:4321/blog/seo/astro-post/');

    // 2. Headless WITHOUT frontend_url -> clean info notice (never renders Vyplo white fallback theme!)
    await setSetting(ctx, 'site_config', { ...cfg, site_mode: 'headless', frontend_url: '', post_url_pattern: '/blog/{category}/{slug}/' });
    const prevNoUrl = await handleRequest(
      new Request(`http://localhost:8787/preview/${postIns.lastRowId}?lang=en`, { headers: { Cookie: cookieHeader } }),
      ctx
    );
    assert.equal(prevNoUrl.status, 200);
    const noticeText = await prevNoUrl.text();
    assert.ok(noticeText.includes('Preview managed by your Headless Frontend'));
    assert.ok(!noticeText.includes('Preview Mode · DRAFT'));
  } finally {
    close();
  }
});
