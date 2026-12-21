/**
 * Static HTML Blog Parity & Scenario-1 Regression Test Suite
 * (Zero Dependencies — uses node:test, node:assert/strict, node:sqlite)
 *
 * Guards:
 * 1. `renderStaticBlogPostFromShell` universal layout preservation (`.article-prose` editorial shell) + ReDoS budget
 * 2. `injectDynamicCardsIntoStaticBlogIndex` universal in-place card updates, `.blog-card` template cloning & draft/trash removal
 * 3. `detectStaticHtmlBlog` / `discoverStaticHtmlBlog` root `blog.html` index detection
 * 4. Live `static_host` Node server E2E: `/assets/vylolo/*` user file priority + CMS fallback, custom `404.html` + `X-Robots-Tag`, and `not_found_logs` 404 Monitor recording
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import {
  injectDynamicCardsIntoStaticBlogIndex,
  renderStaticBlogPostFromShell,
} from '../src/core/static-pages.js';
import * as localImport from '../bin/local-import.mjs';

const detectStaticHtmlBlog = localImport.detectStaticHtmlBlog || localImport.discoverStaticHtmlBlog;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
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

async function waitForHealth(baseUrl, timeoutMs = 10000) {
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

test('1. renderStaticBlogPostFromShell preserves editorial .article-prose shell, updates metadata & TOC, and stays ReDoS-safe', () => {
  const editorialShell = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Old Title | Editorial Site</title>
  <meta name="description" content="Old lead">
  <link rel="stylesheet" href="/assets/editorial.css">
</head>
<body>
  <header class="site-header">Editorial Header</header>
  <article class="blog-article-page">
    <header class="article-hero">
      <span class="blog-cat-badge">Old</span>
      <h1 class="article-title">Old Title</h1>
      <p class="article-standfirst">Old lead</p>
    </header>
    <div class="container article-layout">
      <div class="article-main">
        <div class="article-prose"><p>Old body</p></div>
      </div>
      <aside class="article-sidebar"><ul class="blog-toc-list"><li><a href="#old-heading">Old Heading</a></li></ul></aside>
    </div>
  </article>
  <footer class="site-footer">Editorial Footer</footer>
</body>
</html>`;

  const rendered = renderStaticBlogPostFromShell(editorialShell, {
    post: { id: 42, published_at: '2026-06-15T10:00:00Z' },
    translation: {
      title: 'Edited Editorial Story',
      slug: 'edited-editorial-story',
      summary: 'A fresh editorial standfirst for the updated story.',
      body_html:
        '<h2>Opening Thesis</h2><p>First updated paragraph.</p><h2>Deep Analysis</h2><p>Second updated paragraph.</p>',
      seo_title: 'Edited Editorial Story | Editorial Site',
      seo_description: 'A fresh editorial standfirst for the updated story.',
    },
    categoryName: 'Engineering',
    authorName: 'Nadia Karim',
    siteName: 'Editorial Site',
    canonicalUrl: 'https://editorial.example/blog/edited-editorial-story/',
    lang: 'en',
  });

  // Structural editorial shell 100% preserved
  assert.ok(rendered.includes('<header class="article-hero">'), 'Must preserve <header class="article-hero">');
  assert.ok(rendered.includes('<div class="container article-layout">'), 'Must preserve <div class="container article-layout">');
  assert.ok(rendered.includes('<div class="article-main">'), 'Must preserve <div class="article-main">');
  assert.ok(rendered.includes('<aside class="article-sidebar">'), 'Must preserve <aside class="article-sidebar">');
  assert.ok(rendered.includes('<header class="site-header">Editorial Header</header>'), 'Must preserve site header');
  assert.ok(rendered.includes('<footer class="site-footer">Editorial Footer</footer>'), 'Must preserve site footer');

  // Metadata, standfirst, prose body & TOC all cleanly updated
  assert.ok(rendered.includes('<span class="blog-cat-badge">Engineering</span>'), 'Must update .blog-cat-badge');
  assert.equal(rendered.includes('<span class="blog-cat-badge">Old</span>'), false, 'Old category badge must be replaced');

  assert.ok(rendered.includes('<h1 class="article-title">Edited Editorial Story</h1>'), 'Must update <h1 class="article-title">');
  assert.equal(rendered.includes('Old Title'), false, 'Old title must not remain');

  assert.ok(
    rendered.includes('<p class="article-standfirst">A fresh editorial standfirst for the updated story.</p>'),
    'Must update .article-standfirst'
  );
  assert.equal(rendered.includes('Old lead'), false, 'Old standfirst must not remain');

  assert.ok(rendered.includes('<div class="article-prose">'), 'Must keep .article-prose wrapper');
  assert.ok(rendered.includes('<h2 id="opening-thesis">Opening Thesis</h2>'), 'Must inject H2 with generated id into .article-prose');
  assert.ok(rendered.includes('<h2 id="deep-analysis">Deep Analysis</h2>'), 'Must inject second H2 with generated id');
  assert.ok(rendered.includes('First updated paragraph.'), 'Must inject updated body paragraphs');
  assert.equal(rendered.includes('Old body'), false, 'Old body must be replaced');

  const tocMatch = rendered.match(/<ul\b[^>]*class="[^"]*\bblog-toc-list\b[^"]*"[^>]*>([\s\S]*?)<\/ul>/i);
  assert.ok(tocMatch, 'Must preserve <ul class="blog-toc-list">');
  assert.ok(tocMatch[1].includes('href="#opening-thesis"'), 'TOC must link to #opening-thesis');
  assert.ok(tocMatch[1].includes('Opening Thesis'), 'TOC must include Opening Thesis label');
  assert.ok(tocMatch[1].includes('href="#deep-analysis"'), 'TOC must link to #deep-analysis');
  assert.ok(tocMatch[1].includes('Deep Analysis'), 'TOC must include Deep Analysis label');
  assert.equal(tocMatch[1].includes('Old Heading'), false, 'Old TOC entry must be replaced');

  // Linear-time / ReDoS guard (< 150ms on large adversarial shell + body)
  const noisePad = '<div class="pad-item" data-x="' + 'a'.repeat(40) + '"><span>noise</span></div>'.repeat(800);
  const adversarialShell = editorialShell.replace(
    '<footer class="site-footer">',
    `<div class="extra-noise">${noisePad}</div>\n  <footer class="site-footer">`
  );
  const largeBody = Array.from(
    { length: 40 },
    (_, i) => `<h2>Section Number ${i + 1}</h2><p>${'word '.repeat(30)}</p>`
  ).join('\n');

  const t0 = performance.now();
  const perfOut = renderStaticBlogPostFromShell(adversarialShell, {
    post: { id: 99, published_at: '2026-06-15T10:00:00Z' },
    translation: {
      title: 'Perf Guard Post',
      slug: 'perf-guard-post',
      summary: 'Linear-time parsing verification.',
      body_html: largeBody,
    },
    categoryName: 'Performance',
    lang: 'en',
  });
  const elapsedMs = performance.now() - t0;
  assert.ok(perfOut.includes('Perf Guard Post'));
  assert.ok(elapsedMs < 150, `Expected ReDoS-safe render under 150ms, took ${elapsedMs.toFixed(2)}ms`);
});

test('2. injectDynamicCardsIntoStaticBlogIndex updates existing cards in place, clones .blog-card for new posts & hides drafts/trash', () => {
  const blogHtml = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Editorial Blog</title></head>
<body>
  <main class="blog-page">
    <div class="blog-grid">
      <article class="blog-card" data-category="guides">
        <div class="blog-card-meta">
          <span class="blog-cat-badge">Guides</span>
          <time class="blog-card-date" datetime="2026-01-10">Jan 10, 2026</time>
        </div>
        <h2 class="blog-card-title"><a href="/blog/first-article/">Original First Title</a></h2>
        <p class="blog-card-excerpt">Original first summary text.</p>
        <a href="/blog/first-article/" class="blog-card-link">Read more</a>
      </article>
      <article class="blog-card" data-category="news">
        <div class="blog-card-meta">
          <span class="blog-cat-badge">News</span>
          <time class="blog-card-date" datetime="2026-01-05">Jan 5, 2026</time>
        </div>
        <h2 class="blog-card-title"><a href="/blog/second-article/">Trashed Second Title</a></h2>
        <p class="blog-card-excerpt">This draft or trashed post should disappear.</p>
        <a href="/blog/second-article/" class="blog-card-link">Read more</a>
      </article>
    </div>
  </main>
</body>
</html>`;

  const updated = injectDynamicCardsIntoStaticBlogIndex(blogHtml, {
    blogDir: 'blog',
    siteName: 'Editorial Site',
    posts: [
      {
        slug: 'first-article',
        title: 'Edited First Article Title',
        summary: 'Updated first summary from Vyplo CMS.',
        seo_description: 'Updated first summary from Vyplo CMS.',
        category_name: 'Engineering',
        category_slug: 'engineering',
        author_name: 'Nadia Karim',
        published_at: '2026-06-15T10:00:00Z',
        lang: 'en',
      },
      {
        slug: 'post-copy',
        title: 'Duplicated Post Copy Title',
        summary: 'Fresh duplicated post injected via template cloning.',
        seo_description: 'Fresh duplicated post injected via template cloning.',
        category_name: 'Guides',
        category_slug: 'guides',
        author_name: 'Nadia Karim',
        published_at: '2026-06-16T10:00:00Z',
        lang: 'en',
      },
    ],
    hiddenSlugs: new Set(['second-article']),
  });

  // (a) Existing static card updated in place with edited title & summary
  assert.ok(updated.includes('Edited First Article Title'), 'Edited post title must update in place');
  assert.ok(updated.includes('Updated first summary from Vyplo CMS.'), 'Edited post summary must update in place');
  assert.equal(updated.includes('Original First Title'), false, 'Stale static title must be replaced');
  assert.equal(updated.includes('Original first summary text.'), false, 'Stale static summary must be replaced');

  // (b) Newly created/duplicated post injected by cloning .blog-card (NOT generic .article-card)
  assert.ok(updated.includes('/blog/post-copy/'), 'Duplicated post link must be injected');
  assert.ok(updated.includes('Duplicated Post Copy Title'), 'Duplicated post title must be injected');
  assert.ok(
    updated.includes('Fresh duplicated post injected via template cloning.'),
    'Duplicated post summary must be injected'
  );
  assert.ok(updated.includes('class="blog-card"'), 'Injected card must preserve class="blog-card"');
  assert.equal(
    updated.includes('class="article-card"'),
    false,
    'Must NOT inject generic fallback class="article-card" when .blog-card exists'
  );

  const articleBlocks = updated.match(/<article\b[\s\S]*?<\/article>/gi) || [];
  assert.equal(articleBlocks.length, 2, 'Grid must contain exactly 2 visible cards (edited + cloned)');
  const copyCard = articleBlocks.find((b) => b.includes('/blog/post-copy/'));
  assert.ok(copyCard, 'Cloned card for /blog/post-copy/ must be a valid <article> block');
  assert.ok(/\bclass="[^"]*\bblog-card\b/.test(copyCard), 'Cloned card must retain .blog-card class');

  // (c) Draft/trash post removed
  assert.equal(updated.includes('/blog/second-article/'), false, 'Hidden/trashed post link must be removed');
  assert.equal(updated.includes('Trashed Second Title'), false, 'Hidden/trashed post title must be removed');
  assert.equal(
    updated.includes('This draft or trashed post should disappear.'),
    false,
    'Hidden/trashed post excerpt must be removed'
  );
});

test('3. detectStaticHtmlBlog detects root blog.html when blog/index.html does not exist', () => {
  assert.equal(typeof detectStaticHtmlBlog, 'function', 'bin/local-import.mjs must export static blog detector');
  const tmpDir = makeTempDir('vyplo-root-blog-detect-');
  try {
    writeText(
      path.join(tmpDir, 'blog.html'),
      `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Blog</title></head>
<body>
  <div class="blog-grid">
    <article class="blog-card" data-category="guides">
      <h2><a href="/blog/hello-world/">Hello World</a></h2>
      <p>Welcome to our static HTML blog.</p>
    </article>
  </div>
</body>
</html>`
    );

    writeText(
      path.join(tmpDir, 'blog', 'hello-world', 'index.html'),
      `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Hello World | Site</title></head>
<body>
  <article class="blog-article-page">
    <header class="article-hero"><h1>Hello World</h1></header>
    <div class="article-prose"><p>This is a full static HTML blog article with more than two hundred bytes of realistic content.</p></div>
  </article>
</body>
</html>`
    );

    const detected = detectStaticHtmlBlog(tmpDir);
    assert.equal(detected.detected, true, 'Static blog must be detected');
    assert.equal(detected.blogDir, 'blog');
    assert.equal(detected.indexRelPath, 'blog.html', 'Must detect root blog.html when blog/index.html is absent');
    assert.ok(
      Array.isArray(detected.articles) && detected.articles.some((a) => a.slug === 'hello-world'),
      'Must discover blog/hello-world/index.html'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. Live static_host Node server E2E: /assets/vylolo/ user priority, custom 404.html + X-Robots-Tag & 404 Monitor DB logging', async () => {
  const siteDir = makeTempDir('vyplo-static-parity-site-');
  const runtimeDir = makeTempDir('vyplo-static-parity-data-');
  const dataDir = path.join(runtimeDir, 'data');
  const storageDir = path.join(runtimeDir, 'storage');
  let proc = null;

  try {
    writeText(
      path.join(siteDir, 'index.html'),
      '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Home</title></head><body><h1>Home</h1></body></html>\n'
    );
    writeText(
      path.join(siteDir, '404.html'),
      '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Not Found</title></head><body><h1>Custom Branded 404 Vylolo</h1></body></html>\n'
    );
    writeText(path.join(siteDir, 'assets', 'vylolo', 'packs', 'custom.txt'), 'user-vylolo-pack');
    writeText(
      path.join(siteDir, 'blog.html'),
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Blog</title></head><body>
  <div class="blog-grid">
    <article class="blog-card">
      <h2><a href="/blog/first-post/">First Post</a></h2>
      <p>First static blog post summary.</p>
    </article>
  </div>
</body></html>\n`
    );
    writeText(
      path.join(siteDir, 'blog', 'first-post', 'index.html'),
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>First Post</title></head><body>
  <article class="blog-article-page">
    <header class="article-hero"><h1>First Post</h1></header>
    <div class="article-prose"><p>Static article content for live static_host parity end-to-end verification.</p></div>
  </article>
</body></html>\n`
    );

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const childEnv = {
      ...process.env,
      PORT: String(port),
      SITE_URL: baseUrl,
      DEFAULT_LANG: 'en',
      VYPLO_SITE_MODE: 'static_host',
      VYPLO_STATIC_DIR: siteDir,
      VYPLO_DATA_DIR: dataDir,
      VYPLO_STORAGE_DIR: storageDir,
    };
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

    // 1. User's own file under /assets/vylolo/ takes priority (NOT hijacked by CMS!)
    const userVyloloRes = await fetch(`${baseUrl}/assets/vylolo/packs/custom.txt`);
    assert.equal(userVyloloRes.status, 200, `User /assets/vylolo/ file must return 200 (stderr: ${stderrLog})`);
    assert.equal((await userVyloloRes.text()).trim(), 'user-vylolo-pack');

    // 2. CMS public/assets/vylolo/ fallback still works when user site does not have that file
    const cmsFallbackRes = await fetch(`${baseUrl}/assets/vylolo/vylolo-wave.webp`);
    assert.equal(cmsFallbackRes.status, 200, 'CMS public/assets/vylolo/vylolo-wave.webp fallback must return 200');
    const cmsBytes = new Uint8Array(await cmsFallbackRes.arrayBuffer());
    assert.ok(cmsBytes.byteLength > 0, 'CMS fallback asset must have non-empty body');

    // 3. Unknown route returns HTTP 404, renders user's custom 404.html, sets X-Robots-Tag: noindex, nofollow
    const missingPath = '/non-existent-route-404';
    const notFoundRes = await fetch(`${baseUrl}${missingPath}`);
    assert.equal(notFoundRes.status, 404, 'Unknown route must return HTTP 404');
    const notFoundHtml = await notFoundRes.text();
    assert.ok(
      notFoundHtml.includes('Custom Branded 404 Vylolo'),
      '404 response must render user site custom 404.html'
    );
    const xRobotsTag = String(notFoundRes.headers.get('x-robots-tag') || '').toLowerCase();
    assert.equal(xRobotsTag, 'noindex, nofollow', '404 response must set X-Robots-Tag: noindex, nofollow');

    // 4. Verify 404 Monitor logged the miss into temp SQLite `not_found_logs` with hit_count >= 1
    const dbPath = path.join(dataDir, 'main.sqlite');
    assert.ok(fs.existsSync(dbPath), 'Temp SQLite DB must exist');

    let loggedRow = null;
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        loggedRow = db
          .prepare('SELECT path, hit_count FROM not_found_logs WHERE path = ?')
          .get(missingPath);
      } finally {
        db.close();
      }
      if (loggedRow && Number(loggedRow.hit_count) >= 1) break;
      await new Promise((r) => setTimeout(r, 75));
    }

    assert.ok(loggedRow, `Expected ${missingPath} to be recorded in not_found_logs`);
    assert.ok(
      Number(loggedRow.hit_count) >= 1,
      `Expected hit_count >= 1 for ${missingPath}, got ${loggedRow.hit_count}`
    );
  } finally {
    await stopChildProcess(proc);
    fs.rmSync(siteDir, { recursive: true, force: true });
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  }
});
