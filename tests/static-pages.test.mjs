import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  applyStaticPageOverlay,
  extractStaticPageMetadata,
  parseStaticPageTemplate,
  relPathToPublicUrl,
  relPathToSlug,
  sanitizeSafeLinkUrl,
} from '../src/core/static-pages.js';
import { connectProject } from '../bin/connect.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(baseUrl, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${baseUrl}/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Server did not start at ${baseUrl}`);
}

function getSetCookies(res) {
  if (typeof res.headers.getSetCookie === 'function') {
    return res.headers.getSetCookie();
  }
  const raw = res.headers.get('set-cookie');
  return raw ? [raw] : [];
}

function mergeCookies(existing, setCookies) {
  const jar = new Map();
  if (existing) {
    for (const part of existing.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) jar.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
  for (const sc of setCookies) {
    const pair = sc.split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  return Array.from(jar.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

test('Static Pages Engine: metadata extraction, lightweight <head> SEO/JSON-LD overlay & untouched body HTML', () => {
  const sampleHtml = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>About Us &amp; Team — Demo Studio</title>
  <meta name="description" content="Original meta description.">
  <link rel="canonical" href="https://example.com/about/">
</head>
<body>
  <header>
    <a class="brand" href="/"><img src="/assets/logo.png" alt="Brand Logo"></a>
    <a href="/contact">Contact</a>
  </header>
  <main>
    <div class="badge-pill"><i class="bi bi-people"></i> About Us</div>
    <h1><span class="text-gradient">Original Hero Title</span></h1>
    <h3><i class="bi bi-star"></i> Key Feature</h3>
    <p>Original paragraph content for SEO scoring.</p>
    <img src="/assets/team.jpg" alt="Team photo">
    <a class="cta" href="/contact">Contact Us</a>
  </main>
</body>
</html>`;

  assert.equal(parseStaticPageTemplate('static-file:about/index.html'), 'about/index.html');
  assert.equal(parseStaticPageTemplate('static-file:../etc/passwd'), null);
  assert.equal(relPathToPublicUrl('index.html'), '/');
  assert.equal(relPathToPublicUrl('about/index.html'), '/about/');
  assert.equal(relPathToSlug('services/pinterest/index.html'), 'services-pinterest');
  assert.equal(sanitizeSafeLinkUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeSafeLinkUrl('https://example.com/about'), 'https://example.com/about');

  const meta = extractStaticPageMetadata(sampleHtml, 'about/index.html');
  assert.equal(meta.title, 'Original Hero Title');
  assert.equal(meta.seoTitle, 'About Us & Team — Demo Studio');
  assert.equal(meta.seoDescription, 'Original meta description.');
  assert.equal(meta.canonicalUrl, 'https://example.com/about/');
  assert.equal(meta.robotsIndex, 1);
  assert.ok(meta.bodyHtml.includes('<h1>Original Hero Title</h1>'));
  assert.ok(meta.bodyText.includes('Original paragraph content'));

  const overlaid = applyStaticPageOverlay(sampleHtml, {
    pageRow: { id: 42 },
    translationRow: {
      slug: 'about',
      seo_title: 'Updated <script>alert(1)</script> SEO Title',
      seo_description: 'Updated SEO Description',
      canonical_url: 'https://example.com/about-canonical/',
      robots_index: 0,
      robots_follow: 1,
      schema_type: 'Custom',
      schema_data_json: JSON.stringify({
        custom_json: JSON.stringify({ '@context': 'https://schema.org', '@type': 'AboutPage', name: 'Demo </script>' }),
      }),
    },
    lang: 'ar',
  });

  // 1. Updated <title> (XSS escaped), meta description, canonical, robots, and safe JSON-LD
  assert.ok(overlaid.includes('<title>Updated &lt;script&gt;alert(1)&lt;/script&gt; SEO Title</title>'));
  assert.ok(overlaid.includes('<meta name="description" content="Updated SEO Description">'));
  assert.ok(overlaid.includes('<link rel="canonical" href="https://example.com/about-canonical/">'));
  assert.ok(overlaid.includes('<meta name="robots" content="noindex, follow">'));
  assert.ok(overlaid.includes('data-vyplo-schema="custom"'));
  assert.ok(!overlaid.includes('</script>"'), 'JSON-LD must escape </script>');
  // 2. Original <body> HTML stays 100% clean (no Visual Studio data-vyplo-el / data-vyplo-sec bloat)
  assert.ok(overlaid.includes('<span class="text-gradient">Original Hero Title</span>'));
  assert.ok(!overlaid.includes('data-vyplo-el='));
  assert.ok(!overlaid.includes('data-vyplo-sec='));
  // 3. Auto-injected /embed.js with page identity for light Frontend Admin Top Bar
  assert.ok(overlaid.includes('src="/embed.js"'));
  assert.ok(overlaid.includes('data-vyplo-page-id="42"'));
  assert.ok(overlaid.includes('data-vyplo-page-slug="about"'));
});

test('Static HTML Pages E2E: CLI connect auto-discovery, Admin UI, SEO Overlay SSR, Draft 404 & Scan API', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-static-pages-'));
  let child = null;
  try {
    // Create realistic multi-page static site + ignored dirs (old/ and php-app/)
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      `<!DOCTYPE html><html lang="ar" dir="rtl"><head><title>Client Home</title><meta name="description" content="Home desc"></head><body><h1>Welcome Home</h1><form id="contact-form"><input name="name" required><input type="email" name="email" required><textarea name="message"></textarea><button type="submit">Send</button></form></body></html>`,
      'utf8'
    );
    fs.mkdirSync(path.join(tmpDir, 'about'), { recursive: true });
    const aboutOriginal = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><title>About Page</title><meta name="description" content="About desc"></head><body><h1><span class="grad">About Our Team</span></h1><p>Original about paragraph.</p><img src="/img/office.png" alt="Office"></body></html>`;
    fs.writeFileSync(path.join(tmpDir, 'about', 'index.html'), aboutOriginal, 'utf8');

    fs.mkdirSync(path.join(tmpDir, 'services'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'services', 'index.html'),
      `<!DOCTYPE html><html lang="ar" dir="rtl"><head><title>Services</title></head><body><h1>Our Services</h1><p>Fast delivery.</p></body></html>`,
      'utf8'
    );

    // Ignored directories: old/ and PHP subdirectory
    fs.mkdirSync(path.join(tmpDir, 'old'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'old', 'legacy.html'), '<html><body><h1>Legacy</h1></body></html>', 'utf8');
    fs.mkdirSync(path.join(tmpDir, 'php-tool'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'php-tool', 'api.php'), '<?php echo 1; ?>', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'php-tool', 'panel.html'), '<html><body><h1>PHP Subtool</h1></body></html>', 'utf8');

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Run connectProject — should auto-discover 3 public static pages and ignore old/ & php-tool/
    const conn = await connectProject(tmpDir, {
      vyploUrl: baseUrl,
      defaultLang: 'ar',
      agent: 'antigravity',
    });
    assert.equal(conn.siteMode, 'static_host');
    assert.ok(conn.staticPages);
    assert.equal(conn.staticPages.count, 3);
    assert.equal(conn.staticPages.created, 3);

    // Verify subpage HTML on disk was NOT mutated
    assert.equal(fs.readFileSync(path.join(tmpDir, 'about', 'index.html'), 'utf8'), aboutOriginal);

    // 2. Start unified single-port Node server in tmpDir via bin/cli.js start
    child = spawn(process.execPath, [path.join(ROOT, 'bin', 'cli.js'), 'start'], {
      cwd: tmpDir,
      env: { ...process.env, PORT: String(port), SITE_URL: baseUrl, VYPLO_SITE_MODE: 'static_host', VYPLO_STATIC_DIR: '.' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForServer(baseUrl);

    // 3. Unauthenticated /api/admin/session must NOT leak site metadata or currentEntry
    const anonSess = await fetch(`${baseUrl}/api/admin/session?path=/about/`).then((r) => r.json());
    assert.equal(anonSess.authenticated, false);
    assert.equal(anonSess.currentEntry, undefined);

    // 3B. Arabic RTL Setup Wizard MUST render RTL-correct directional arrows
    const arSetupHtml = await fetch(`${baseUrl}/admin/setup?ui_lang=ar`).then((r) => r.text());
    assert.ok(arSetupHtml.includes('dir="rtl"'));
    assert.ok(arSetupHtml.includes('متابعة ←'), 'Arabic RTL Continue arrow must point left (←)');
    assert.ok(arSetupHtml.includes('→ رجوع'), 'Arabic RTL Back arrow must point right (→)');
    assert.ok(!arSetupHtml.includes('متابعة →'), 'Arabic RTL Continue arrow must NOT point right (→)');

    // 4. Complete setup wizard to get authenticated admin cookie
    const setupForm = new URLSearchParams({
      site_name: 'Client Static Site',
      tagline: 'Universal Test',
      default_lang: 'ar',
      site_mode: 'static_host',
      start_mode: 'empty',
      username: 'owner',
      email: 'owner@example.com',
      display_name: 'Site Owner',
      password: 'StrongPassword#2027',
    });
    const setupRes = await fetch(`${baseUrl}/admin/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl },
      body: setupForm.toString(),
      redirect: 'manual',
    });
    assert.equal(setupRes.status, 302);
    const cookie = mergeCookies('', getSetCookies(setupRes));
    assert.ok(cookie.includes('vy_session='));

    // 5. Check /admin/pages lists all 3 static pages with real URLs, Static HTML badge & Scan button (and NO Visual Studio links)
    const pagesHtml = await fetch(`${baseUrl}/admin/pages`, { headers: { Cookie: cookie } }).then((r) => r.text());
    assert.ok(pagesHtml.includes('About Our Team'));
    assert.ok(pagesHtml.includes('Our Services'));
    assert.ok(pagesHtml.includes('Static HTML'));
    assert.ok(!pagesHtml.includes('vyplo_edit=1'), 'Visual Studio links must be detached');
    assert.ok(pagesHtml.includes('/api/admin/pages/scan-static'));
    assert.ok(!pagesHtml.includes('PHP Subtool'));
    assert.ok(!pagesHtml.includes('Legacy'));

    // 6. Authenticated /api/admin/session?path=/about/ resolves currentEntry & counts
    const authSess = await fetch(`${baseUrl}/api/admin/session?path=/about/`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(authSess.authenticated, true);
    assert.ok(authSess.currentEntry);
    assert.equal(authSess.currentEntry.isStaticPage, true);
    assert.equal(authSess.currentEntry.staticPath, 'about/index.html');
    assert.equal(authSess.currentEntry.publicUrl, '/about/');
    const aboutId = authSess.currentEntry.id;

    // 6B. /admin/pages/edit/:id renders the clean Static Page Cockpit without Visual Studio overrides UI
    const editPageHtml = await fetch(`${baseUrl}/admin/pages/edit/${aboutId}`, {
      headers: { Cookie: cookie },
    }).then((r) => r.text());
    assert.ok(editPageHtml.includes('id="vp-static-page-panel"'));
    assert.ok(!editPageHtml.includes('vyplo_edit=1'));
    assert.ok(!editPageHtml.includes('vp-sp-slots-list'));

    // 6C. /preview/:id redirects static pages to their REAL static URL & detached /assets/visual-editor.js is 404
    const previewRes = await fetch(`${baseUrl}/preview/${aboutId}?lang=ar`, {
      headers: { Cookie: cookie },
      redirect: 'manual',
    });
    assert.equal(previewRes.status, 302);
    assert.equal(previewRes.headers.get('location'), '/about/');

    const studioAssetRes = await fetch(`${baseUrl}/assets/visual-editor.js`);
    assert.equal(studioAssetRes.status, 404, 'Detached Visual Studio asset must return 404');

    // 6D. GET /api/admin/pages/static-list returns all 3 static pages sorted with '/' first
    const staticListRes = await fetch(`${baseUrl}/api/admin/pages/static-list`, {
      headers: { Cookie: cookie },
    });
    assert.equal(staticListRes.status, 200);
    const staticListJson = await staticListRes.json();
    assert.equal(staticListJson.ok, true);
    assert.equal(staticListJson.pages.length, 3);
    assert.equal(staticListJson.pages[0].publicUrl, '/');
    assert.equal(staticListJson.pages[0].visualEditUrl, undefined);

    // 6E. SEO API (GET & POST /api/admin/pages/:id/seo) + CSRF defense + Forms List-JSON & numeric Form ID lookup
    const getSeoRes = await fetch(`${baseUrl}/api/admin/pages/${aboutId}/seo`, { headers: { Cookie: cookie } }).then((r) => r.json());
    assert.equal(getSeoRes.ok, true);
    assert.equal(getSeoRes.publicUrl, '/about/');
    assert.ok(typeof getSeoRes.seoScore?.score === 'number');

    const csrfSeoRes = await fetch(`${baseUrl}/api/admin/pages/${aboutId}/seo`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ seo_title: 'Blocked' }),
    });
    assert.equal(csrfSeoRes.status, 403);

    const postSeoRes = await fetch(`${baseUrl}/api/admin/pages/${aboutId}/seo`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seo_title: 'Managed SEO Title 2027',
        seo_description: 'Updated via Vyplo Static Page SEO API.',
        focus_keyword: 'arab va',
        status: 'published',
        robots_index: 1,
      }),
    }).then((r) => r.json());
    assert.equal(postSeoRes.ok, true);
    assert.equal(postSeoRes.seo_title, 'Managed SEO Title 2027');

    const formsJson = await fetch(`${baseUrl}/api/admin/forms/list-json`, { headers: { Cookie: cookie } }).then((r) => r.json());
    assert.equal(formsJson.ok, true);
    assert.ok(Array.isArray(formsJson.forms) && formsJson.forms.length >= 1);
    assert.ok(Array.isArray(formsJson.forms[0].fields) && formsJson.forms[0].fields.length >= 1);
    const formByIdSpec = await fetch(`${baseUrl}/api/forms/${formsJson.forms[0].id}`).then((r) => r.json());
    assert.equal(formByIdSpec.ok, true);
    assert.equal(formByIdSpec.form.slug, formsJson.forms[0].slug);

    // 7. GET /about/ serves SSR <head> SEO overlay + /embed.js while body HTML & disk file stay untouched
    const liveAboutHtml = await fetch(`${baseUrl}/about/`).then((r) => r.text());
    assert.ok(liveAboutHtml.includes('<title>Managed SEO Title 2027</title>'));
    assert.ok(liveAboutHtml.includes('Updated via Vyplo Static Page SEO API.'));
    assert.ok(liveAboutHtml.includes('<span class="grad">About Our Team</span>'));
    assert.ok(!liveAboutHtml.includes('data-vyplo-el='));
    assert.ok(liveAboutHtml.includes(`data-vyplo-page-id="${aboutId}"`));
    assert.equal(fs.readFileSync(path.join(tmpDir, 'about', 'index.html'), 'utf8'), aboutOriginal);

    // 8. Saving metadata via /api/admin/content/save preserves static-file:* template & switches page to draft -> 404 for visitors, 200 for admin!
    const saveRes = await fetch(`${baseUrl}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_id: aboutId,
        post_type: 'page',
        status: 'draft',
        template: 'default', // Attempt to overwrite template — MUST be ignored for static-file:* pages!
        translations: {
          ar: { title: 'About Our Team', slug: 'about', body_html: '<p>Mirror</p>', seo_title: 'Draft About SEO' },
        },
      }),
    });
    assert.equal(saveRes.status, 200);

    const anonDraftRes = await fetch(`${baseUrl}/about/`);
    assert.equal(anonDraftRes.status, 404);
    const adminDraftRes = await fetch(`${baseUrl}/about/`, { headers: { Cookie: cookie } });
    assert.equal(adminDraftRes.status, 200);
    const adminDraftHtml = await adminDraftRes.text();
    assert.ok(adminDraftHtml.includes('<title>Draft About SEO</title>'));

    // 9. Add a brand-new static HTML page on disk & run POST /api/admin/pages/scan-static
    fs.mkdirSync(path.join(tmpDir, 'pricing'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'pricing', 'index.html'),
      '<!DOCTYPE html><html><head><title>Pricing Plans</title></head><body><h1>Pricing</h1></body></html>',
      'utf8'
    );
    const scanRes = await fetch(`${baseUrl}/api/admin/pages/scan-static`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, Accept: 'application/json' },
    });
    assert.equal(scanRes.status, 200);
    const scanJson = await scanRes.json();
    assert.equal(scanJson.ok, true);
    assert.equal(scanJson.total, 4);
    assert.equal(scanJson.created, 1);
  } finally {
    if (child) {
      try { child.kill('SIGTERM'); } catch {}
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Universal Static HTML Blog SSR + Clean URL Fallback + Deploy Blocking + FormSubmit Honeypot E2E', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-static-blog-e2e-'));
  let child = null;

  try {
    // 1. Build realistic static HTML site with clean URLs, deploy/, google verification, FormSubmit honeypot & blog/
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      `<!DOCTYPE html><html lang="en"><head><title>PinDemo Home</title></head><body>
        <header class="site-header"><a href="/extension-pro/">Pro</a><a href="/blog/">Blog</a></header>
        <section id="contact">
          <h2>Get in Touch</h2>
          <form id="contact-form" action="https://formsubmit.co/hello@example.com" method="POST">
            <input type="hidden" name="_subject" value="New Contact">
            <input type="text" name="_honey" style="display:none">
            <input type="text" name="name" placeholder="Your Name" required>
            <input type="email" name="email" placeholder="Your Email" required>
            <textarea name="message" placeholder="Message" required></textarea>
            <button type="submit">Send</button>
          </form>
        </section>
      </body></html>`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'extension-pro.html'),
      '<!DOCTYPE html><html lang="en"><head><title>Extension Pro</title></head><body><h1>Extension Pro</h1></body></html>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'google17b6c234c0e4ac28.html'),
      'google-site-verification: google17b6c234c0e4ac28.html',
      'utf8'
    );
    fs.mkdirSync(path.join(tmpDir, 'deploy', 'nginx'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'deploy', 'nginx', 'site.conf'), 'server { listen 80; }', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'docker-compose.yml'), 'version: "3"\n', 'utf8');

    // Static blog hub + sitemap + 1 rich SEO article (Article + HowTo + FAQPage)
    fs.mkdirSync(path.join(tmpDir, 'blog', 'seo-guide'), { recursive: true });
    const originalBlogIndex = `<!DOCTYPE html><html lang="en"><head><title>Blog | PinDemo</title><link rel="stylesheet" href="/css/style.css"></head><body>
      <header class="site-header">PinDemo Header</header>
      <div class="blog-grid">
        <article class="article-card" data-category="pinterest-seo" data-title="Complete SEO Guide" data-excerpt="Rank higher fast.">
          <div class="card-meta"><span class="card-date">Jan 15, 2026</span><span class="card-category">Pinterest SEO</span></div>
          <a href="/blog/seo-guide/" class="card-title">Complete SEO Guide</a>
          <p class="card-excerpt">Rank higher fast.</p>
        </article>
      </div>
      <footer class="site-footer">PinDemo Footer</footer>
    </body></html>`;
    fs.writeFileSync(path.join(tmpDir, 'blog', 'index.html'), originalBlogIndex, 'utf8');

    const originalSitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://pindemo.example/blog/</loc>
    <lastmod>2026-01-15</lastmod>
  </url>
  <url>
    <loc>https://pindemo.example/blog/seo-guide/</loc>
    <lastmod>2026-01-15</lastmod>
  </url>
</urlset>
`;
    fs.writeFileSync(path.join(tmpDir, 'blog', 'sitemap.xml'), originalSitemap, 'utf8');

    const originalArticleHtml = `<!DOCTYPE html><html lang="en"><head>
      <title>Complete SEO Guide | PinDemo</title>
      <meta name="description" content="Master Pinterest SEO step by step.">
      <link rel="canonical" href="https://pindemo.example/blog/seo-guide/">
      <link rel="stylesheet" href="/css/article.css">
      <script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[
        {"@type":"Article","headline":"Complete SEO Guide","datePublished":"2026-01-15","author":{"@type":"Person","name":"Jessica Moore"}},
        {"@type":"HowTo","name":"How to Rank Pins","step":[{"@type":"HowToStep","text":"Research keywords"}]},
        {"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Does SEO work?","acceptedAnswer":{"@type":"Answer","text":"Yes!"}}]}
      ]}
      </script>
    </head><body>
      <header class="site-header">PinDemo Article Header</header>
      <nav class="breadcrumb"><a href="/blog/">Blog</a> / <span class="current">Complete SEO Guide</span></nav>
      <aside class="toc"><ul class="toc-list"><li><a href="#intro">Intro</a></li></ul></aside>
      <article class="article-shell">
        <span class="article-category">Pinterest SEO</span>
        <time class="article-date" datetime="2026-01-15">January 15, 2026</time>
        <span class="article-read-time">4 min read</span>
        <h1>Complete SEO Guide</h1>
        <p class="article-excerpt">Master Pinterest SEO step by step.</p>
        <div class="author-avatar">JM</div>
        <div class="author-name">Jessica Moore</div>
        <div class="article-body">
          <h2 id="intro">Original Static Intro</h2>
          <p>Read our <a href="../other-guide/">other guide</a> for more tips.</p>
        </div>
      </article>
      <footer class="site-footer">PinDemo Article Footer</footer>
    </body></html>`;
    fs.writeFileSync(path.join(tmpDir, 'blog', 'seo-guide', 'index.html'), originalArticleHtml, 'utf8');

    // 2. Run connectProject — verify blog import, honeypot filter, google verification exclusion & idempotency
    const conn = connectProject(tmpDir, {
      vyploUrl: 'http://localhost:8787',
      defaultLang: 'en',
      agent: 'none',
    });
    assert.equal(conn.siteMode, 'static_host');
    assert.equal(conn.postUrlPattern, '/blog/{slug}/');
    assert.equal(conn.import.importedPosts, 1);
    assert.equal(conn.import.seoPreserved, 1);
    assert.equal(conn.import.schemasPreserved, 1);
    assert.equal(conn.forms.created, 1);
    assert.equal(conn.forms.items[0].fieldCount, 3, 'FormSubmit _honey must NOT be imported as a field');
    assert.ok(conn.staticPages.items.every((p) => !p.relPath.startsWith('blog/seo-guide')));
    assert.ok(conn.staticPages.items.every((p) => !p.relPath.startsWith('google')));

    // Re-running connectProject must be idempotent and preserve static_blog_config
    const conn2 = connectProject(tmpDir, {
      vyploUrl: 'http://localhost:8787',
      defaultLang: 'en',
      agent: 'none',
    });
    assert.equal(conn2.import.importedPosts, 0);

    // 3. Boot standalone Node server with VYPLO_STATIC_DIR = tmpDir
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [path.join(ROOT, 'src', 'node-server.mjs')], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        SITE_URL: baseUrl,
        DEFAULT_LANG: 'en',
        VYPLO_SITE_MODE: 'static_host',
        VYPLO_STATIC_DIR: tmpDir,
        VYPLO_DATA_DIR: path.join(tmpDir, '.local-data'),
        VYPLO_STORAGE_DIR: path.join(tmpDir, 'storage'),
      },
      stdio: 'pipe',
    });
    await waitForServer(baseUrl);

    // 4. Clean URL trailing-slash .html fallback + deploy/ & .yml blocking + google verification still reachable
    const extProRes = await fetch(`${baseUrl}/extension-pro/`);
    assert.equal(extProRes.status, 200);
    assert.ok((await extProRes.text()).includes('<h1>Extension Pro</h1>'));
    assert.equal((await fetch(`${baseUrl}/deploy/nginx/site.conf`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/docker-compose.yml`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/google17b6c234c0e4ac28.html`)).status, 200);

    // 5. Untouched imported blog article serves original HTML 1:1 + Vyplo admin bar ID
    const untouchedRes = await fetch(`${baseUrl}/blog/seo-guide/`);
    assert.equal(untouchedRes.status, 200);
    const untouchedHtml = await untouchedRes.text();
    assert.ok(untouchedHtml.includes('Original Static Intro'));
    assert.ok(untouchedHtml.includes('PinDemo Article Header'));
    assert.ok(untouchedHtml.includes('data-vyplo-page-id='));

    // 6. Setup admin user
    const setupForm = new URLSearchParams({
      site_name: 'PinDemo',
      tagline: 'Pinterest Growth',
      default_lang: 'en',
      site_mode: 'static_host',
      start_mode: 'empty',
      username: 'admin',
      email: 'admin@pindemo.example',
      display_name: 'Admin',
      password: 'StrongPassword#2027',
    });
    const setupRes = await fetch(`${baseUrl}/admin/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl },
      body: setupForm.toString(),
      redirect: 'manual',
    });
    assert.equal(setupRes.status, 302);
    const cookie = mergeCookies('', getSetCookies(setupRes));

    // 7. Create a brand-new post in Vyplo -> must immediately render SSR at /blog/brand-new-guide/, appear on /blog/ & /blog/sitemap.xml!
    const createPostRes = await fetch(`${baseUrl}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'Brand New Pinterest Strategy 2027',
            slug: 'brand-new-guide',
            summary: 'Fresh traffic blueprint created inside Vyplo.',
            body_html: '<h2>Step One Research</h2><p>Find high-intent keywords.</p><h2>Step Two Publish</h2><p>Publish daily pins.</p>',
            seo_title: 'Brand New Pinterest Strategy 2027 | PinDemo',
            seo_description: 'Fresh traffic blueprint created inside Vyplo.',
          },
        },
      }),
    });
    assert.equal(createPostRes.status, 200);

    const newPostRes = await fetch(`${baseUrl}/blog/brand-new-guide/`);
    assert.equal(newPostRes.status, 200);
    const newPostHtml = await newPostRes.text();
    assert.ok(newPostHtml.includes('PinDemo Article Header'), 'New post inherits static site header');
    assert.ok(newPostHtml.includes('PinDemo Article Footer'), 'New post inherits static site footer');
    assert.ok(newPostHtml.includes('/css/article.css'), 'New post inherits static site CSS');
    assert.ok(newPostHtml.includes('<h1>Brand New Pinterest Strategy 2027</h1>'));
    assert.ok(newPostHtml.includes('href="#step-one-research"'), 'Auto-generated TOC links to H2s');
    assert.ok(newPostHtml.includes('<h2 id="step-one-research">Step One Research</h2>'));
    assert.ok(newPostHtml.includes('application/ld+json'));

    const hubHtml = await fetch(`${baseUrl}/blog/`).then((r) => r.text());
    assert.ok(hubHtml.includes('/blog/brand-new-guide/'), 'New post card injected into /blog/ hub');
    assert.ok(hubHtml.includes('Brand New Pinterest Strategy 2027'));
    assert.equal(fs.readFileSync(path.join(tmpDir, 'blog', 'index.html'), 'utf8'), originalBlogIndex, 'Disk blog/index.html untouched');

    const sitemapXml = await fetch(`${baseUrl}/blog/sitemap.xml`).then((r) => r.text());
    assert.ok(sitemapXml.includes('https://pindemo.example/blog/brand-new-guide/'), 'New post merged into /blog/sitemap.xml with production origin');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'blog', 'sitemap.xml'), 'utf8'), originalSitemap, 'Disk blog/sitemap.xml untouched');

    // 8. Edit imported post (seo-guide) -> SSR renders updated content inside shell without mutating disk file
    const postsApi = await fetch(`${baseUrl}/api/v1/posts?lang=en&limit=20`).then((r) => r.json());
    const seoGuide = (postsApi.items || postsApi.data || []).find((p) => p.slug === 'seo-guide');
    assert.ok(seoGuide && seoGuide.id, 'Imported seo-guide present in API');
    assert.ok(String(seoGuide.body_html || '').includes('/blog/other-guide/'), 'Relative sibling link rewritten to /blog/other-guide/');

    const editRes = await fetch(`${baseUrl}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_id: seoGuide.id,
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'Updated Complete SEO Guide',
            slug: 'seo-guide',
            summary: 'Updated excerpt from Vyplo.',
            body_html: '<h2>Updated Section</h2><p>Freshly edited inside Vyplo!</p>',
            seo_title: 'Updated Complete SEO Guide | PinDemo',
            seo_description: 'Updated excerpt from Vyplo.',
          },
        },
      }),
    });
    assert.equal(editRes.status, 200);
    const editedLiveHtml = await fetch(`${baseUrl}/blog/seo-guide/`).then((r) => r.text());
    assert.ok(editedLiveHtml.includes('<h1>Updated Complete SEO Guide</h1>'));
    assert.ok(editedLiveHtml.includes('Freshly edited inside Vyplo!'));
    assert.ok(editedLiveHtml.includes('PinDemo Article Header'));
    assert.equal(fs.readFileSync(path.join(tmpDir, 'blog', 'seo-guide', 'index.html'), 'utf8'), originalArticleHtml, 'Disk article untouched');

    // 9. Switch seo-guide to draft -> 404 for visitors, 200 for admin, hidden from /blog/ & /blog/sitemap.xml
    const draftRes = await fetch(`${baseUrl}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_id: seoGuide.id,
        post_type: 'post',
        status: 'draft',
        translations: {
          en: {
            title: 'Updated Complete SEO Guide',
            slug: 'seo-guide',
            summary: 'Updated excerpt from Vyplo.',
            body_html: '<h2>Updated Section</h2><p>Draft preview only.</p>',
          },
        },
      }),
    });
    assert.equal(draftRes.status, 200);

    assert.equal((await fetch(`${baseUrl}/blog/seo-guide/`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/blog/seo-guide/`, { headers: { Cookie: cookie } })).status, 200);
    const hubAfterDraft = await fetch(`${baseUrl}/blog/`).then((r) => r.text());
    assert.ok(!hubAfterDraft.includes('/blog/seo-guide/'), 'Draft post card hidden from /blog/');
    assert.ok(hubAfterDraft.includes('/blog/brand-new-guide/'), 'Published post card remains on /blog/');
    const sitemapAfterDraft = await fetch(`${baseUrl}/blog/sitemap.xml`).then((r) => r.text());
    assert.ok(!sitemapAfterDraft.includes('/blog/seo-guide/'), 'Draft post omitted from /blog/sitemap.xml');
    assert.ok(sitemapAfterDraft.includes('/blog/brand-new-guide/'), 'Published post stays in /blog/sitemap.xml');

    // 10. Unified URL & Preview Regression Guards across Editor, /preview/:id, /admin/menus, /api/v1/pages & Auto-301
    const postsAllApi = await fetch(`${baseUrl}/api/v1/posts?lang=en&limit=20`).then((r) => r.json());
    const brandNewPost = (postsAllApi.items || postsAllApi.data || []).find((p) => p.slug === 'brand-new-guide');
    assert.ok(brandNewPost && brandNewPost.id);

    const editPostHtml = await fetch(`${baseUrl}/admin/posts/edit/${brandNewPost.id}`, { headers: { Cookie: cookie } }).then((r) => r.text());
    assert.ok(editPostHtml.includes('data-site-mode="static_host"'));
    assert.ok(editPostHtml.includes('data-post-url-pattern="/blog/{slug}/"'));
    assert.ok(editPostHtml.includes('data-has-static-blog="1"'));
    assert.ok(editPostHtml.includes('id="ed-preview-live-btn" href="/blog/brand-new-guide/"'), 'Editor View button uses real /blog/{slug}/ URL');
    assert.ok(editPostHtml.includes('data-base-src="/blog/brand-new-guide/"'), 'Split Live Preview uses real /blog/{slug}/ URL');
    assert.ok(editPostHtml.includes('id="g-lp-open-tab" href="/blog/brand-new-guide/"'), 'Split Open in New Tab uses real /blog/{slug}/ URL');
    assert.ok(!editPostHtml.includes('href="/en/brand-new-guide"'), 'Never emits broken /en/{slug} link in editor');
    assert.ok(editPostHtml.includes('href="/admin/posts" class="active"'), 'Editing existing post highlights All Posts (not Add Post)');

    // /preview/:id on static_host blog redirects 302 to real /blog/<slug>/ (for both published and draft)
    const previewPubRes = await fetch(`${baseUrl}/preview/${brandNewPost.id}?lang=en`, { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(previewPubRes.status, 302);
    assert.equal(previewPubRes.headers.get('location'), '/blog/brand-new-guide/');
    const previewDraftRes = await fetch(`${baseUrl}/preview/${seoGuide.id}?lang=en`, { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(previewDraftRes.status, 302);
    assert.equal(previewDraftRes.headers.get('location'), '/blog/seo-guide/');

    // /api/v1/pages returns real static page URLs (e.g. /extension-pro.html)
    const pagesV1 = await fetch(`${baseUrl}/api/v1/pages?lang=en&limit=20`).then((r) => r.json());
    assert.ok((pagesV1.data || []).some((p) => p.url === '/extension-pro.html'), '/api/v1/pages exposes real static URL');

    // /admin/menus uses real /blog/{slug}/ & static page URLs in internal pickers
    const menusHtml = await fetch(`${baseUrl}/admin/menus`, { headers: { Cookie: cookie } }).then((r) => r.text());
    assert.ok(menusHtml.includes('value="/blog/brand-new-guide/"'), 'Menus picker uses real /blog/{slug}/');
    assert.ok(menusHtml.includes('value="/extension-pro.html"'), 'Menus picker uses real static page URL');

    // Changing slug of a published static blog post creates Auto-301 on /blog/old -> /blog/new/ (not /en/old)
    const renameRes = await fetch(`${baseUrl}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_id: brandNewPost.id,
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'Brand New Pinterest Strategy 2027',
            slug: 'brand-new-guide-v2',
            summary: 'Fresh traffic blueprint created inside Vyplo.',
            body_html: '<h2>Step One Research</h2><p>Updated slug.</p>',
          },
        },
      }),
    });
    assert.equal(renameRes.status, 200);
    const renameJson = await renameRes.json();
    assert.equal(renameJson.view_url, '/blog/brand-new-guide-v2/');
    assert.equal(renameJson.preview_url, '/blog/brand-new-guide-v2/');
    const redirectsHtml = await fetch(`${baseUrl}/admin/redirects`, { headers: { Cookie: cookie } }).then((r) => r.text());
    assert.ok(redirectsHtml.includes('/blog/brand-new-guide'), 'Auto-301 from_path uses real /blog/ path');
    assert.ok(redirectsHtml.includes('/blog/brand-new-guide-v2/'), 'Auto-301 to_path uses real /blog/ path');
  } finally {
    if (child) {
      try { child.kill('SIGTERM'); } catch {}
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
