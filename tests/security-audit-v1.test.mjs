/**
 * Vyplo v1.0 Security Audit Regression Suite (Wave 2 + Wave 3 P0 & P1 Verification)
 * Zero runtime dependencies — uses node:test + node:assert/strict.
 *
 * Covers:
 *  1. C-SEC-01 & Portability: zero node:* imports in src/core/*.js + pinned fetch transport wiring
 *  2. C-SEC-02 & C-SEC-03: static-host.mjs & /media/* block Windows 8.3 names, trailing dots/spaces & deep sensitive paths
 *  3. S03 RBAC/IDOR: inline_redirect, foreign featured_media_id, private collections, ?expand=1 user isolation, settings redaction & draft media hiding
 *  4. S04 & S09 XSS/CSP/Static-Pages: $&/$` replacement safety, shell sanitization, attribute shortcode isolation, SAMEORIGIN + CSP + HTTPS-only HSTS
 *  5. S05 & S11 SQL/Importers/CSV: WP page=1e300 resilience, \f/\v SQL INSERT parsing <100ms, CSV formula neutralization, audit LIKE wildcard escaping
 *  6. S07 Host/CSRF: octal IPv4 & foo..local rejection, strict /api/admin/session OPTIONS CORS allowlist, Unicode /preview/:id Location encoding
 *  7. S10, S13, S14, S15: /wp-json brute-force 429 + Retry-After, anti-ReDoS <150ms, Turnstile fail-closed on corrupt secret, CF ipSalt isolation & DEMO_MODE blocks
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { createNodeContext, nodePinnedFetch } from '../src/adapters/node.js';
import { createCloudflareContext } from '../src/adapters/cloudflare.js';
import { handleRequest } from '../src/core/app.js';
import { createSession, generateApiToken, hashPassword } from '../src/core/auth.js';
import { htmlToStructuredBlocks } from '../src/core/blocks-parser.js';
import { expandCollectionRelationsBatch } from '../src/core/collections.js';
import { getTurnstileConfig, verifyTurnstileToken } from '../src/core/forms.js';
import { formatAuditLogsCsv, listAuditLogs, logAuditEvent } from '../src/core/governance.js';
import { markdownToHtml, parseMarkdownDocument, parseUniversalExport } from '../src/core/importers.js';
import { renderHtmlDocument, resolveEmbeddedFormsHtml } from '../src/core/renderer.js';
import { extractAllJsonLdFromHtml, extractFaqFromHtml, extractGutenbergSchemaBlocks } from '../src/core/schema.js';
import { applySecurityHeaders, resetRateLimit, sha256Hex } from '../src/core/security.js';
import { adaptFrontendUrlForRequestOrigin, setSetting } from '../src/core/site-config.js';
import {
  applyDynamicFrontendHeadOverlay,
  extractStaticPageMetadata,
  renderStaticBlogPostFromShell,
} from '../src/core/static-pages.js';
import { parseWordPressSqlBackup } from '../src/core/wp-sql-importer.js';
import { tryServeStaticHostFile } from '../src/static-host.mjs';

function createIsolatedEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-audit-v1-'));
  fs.cpSync(path.resolve('migrations'), path.join(tmpDir, 'migrations'), { recursive: true });
  const prevSecret = process.env.SESSION_SECRET;
  delete process.env.SESSION_SECRET;
  const ctx = createNodeContext(tmpDir);
  if (prevSecret !== undefined) process.env.SESSION_SECRET = prevSecret;
  ctx.siteUrl = 'https://cms.vyplo.test';
  return { tmpDir, ctx };
}

async function seedUsers(ctx) {
  const pwHash = await hashPassword('StrongPass!2026');
  const mk = async (username, role) => {
    const ins = await ctx.db.run(
      'INSERT INTO users (username, email, password_hash, role, display_name) VALUES (?, ?, ?, ?, ?)',
      [username, `${username}@vyplo.test`, pwHash, role, `${username} Display`]
    );
    const id = ins.lastRowId;
    const cookie = (await createSession(ctx, id, false)).split(';')[0];
    const token = await generateApiToken(ctx, id, `${username}-tok`);
    return { id, cookie, token };
  };
  return {
    admin: await mk('rootadmin', 'admin'),
    editor: await mk('chiefeditor', 'editor'),
    author1: await mk('authorone', 'author'),
    author2: await mk('authortwo', 'author'),
    subscriber: await mk('basicuser', 'subscriber'),
  };
}

test('1. C-SEC-01 & Portability: src/core/* has ZERO node: imports and node.js wires registerPinnedFetchTransport', async () => {
  const coreDir = path.resolve('src/core');
  const coreFiles = fs.readdirSync(coreDir).filter((f) => f.endsWith('.js') || f.endsWith('.mjs'));
  assert.ok(coreFiles.length > 10, 'Expected core modules in src/core');

  const nodeImportRe = /(?:^|\n)\s*(?:import\b[^'"]*['"]node:|export\b[^'"]*['"]node:|(?:import|require)\s*\(\s*['"]node:)/m;
  for (const file of coreFiles) {
    const src = fs.readFileSync(path.join(coreDir, file), 'utf8');
    assert.equal(nodeImportRe.test(src), false, `Portable module src/core/${file} must not import any node:* built-in`);
  }

  const nodeAdapterSrc = fs.readFileSync(path.resolve('src/adapters/node.js'), 'utf8');
  assert.match(
    nodeAdapterSrc,
    /registerPinnedFetchTransport\s*\(\s*nodePinnedFetch\s*\)/,
    'src/adapters/node.js must register nodePinnedFetch via registerPinnedFetchTransport'
  );
  assert.equal(typeof nodePinnedFetch, 'function', 'nodePinnedFetch must be exported');

  const securitySrc = fs.readFileSync(path.resolve('src/core/security.js'), 'utf8');
  assert.match(securitySrc, /export\s+function\s+registerPinnedFetchTransport\b/, 'security.js must export registerPinnedFetchTransport');

  // Verify pinned transport rejects loopback / private IP targets when invoked
  await assert.rejects(
    () => nodePinnedFetch('http://127.0.0.1:8080/secret'),
    /Blocked private or loopback external IP address/
  );
  await assert.rejects(
    () => nodePinnedFetch('http://169.254.169.254/latest/meta-data/'),
    /Blocked private or loopback external IP address/
  );
});

test('2. C-SEC-02 & C-SEC-03: static-host.mjs and /media/* block Windows 8.3 short names, trailing dots/spaces, and deep sensitive paths', async () => {
  const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-static-sec-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<html><body><h1>Home</h1></body></html>');
  fs.writeFileSync(path.join(staticDir, 'ENV~1'), 'SECRET=1');
  fs.writeFileSync(path.join(staticDir, 'vyplo.proxy.mjs'), 'export default {}');
  fs.writeFileSync(path.join(staticDir, 'opencode.json'), '{"key":"secret"}');
  fs.mkdirSync(path.join(staticDir, 'LOCAL-~1'), { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'LOCAL-~1', 'SESSIO~1'), 'sess');
  fs.mkdirSync(path.join(staticDir, 'vendor'), { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'vendor', 'autoload.php'), '<?php // secret');
  fs.mkdirSync(path.join(staticDir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(staticDir, 'sub', 'package.json'), '{"name":"leak"}');
  fs.mkdirSync(path.join(staticDir, '.local-data'), { recursive: true });
  fs.writeFileSync(path.join(staticDir, '.local-data', 'main.sqlite-wal'), 'wal-data');

  // Sanity: legitimate index.html still serves 200
  const okRes = await tryServeStaticHostFile(staticDir, '/');
  assert.equal(okRes?.status, 200);

  const blockedPaths = [
    '/ENV~1',
    '/LOCAL-~1/SESSIO~1',
    '/index.html.',
    '/index.html ',
    '/index.html%20',
    '/sub/file.txt.',
    '/vendor/autoload.php',
    '/sub/package.json',
    '/vyplo.proxy.mjs',
    '/opencode.json',
    '/.local-data/main.sqlite-wal',
    '/.env.production',
    '/sub/.env',
  ];

  for (const p of blockedPaths) {
    const res = await tryServeStaticHostFile(staticDir, p);
    assert.ok(res instanceof Response, `Expected 404 Response (not null) for blocked path ${p}`);
    assert.equal(res.status, 404, `Blocked path ${p} must return 404`);
  }

  // Also verify /media/* rejects Windows 8.3 short names and trailing dots/spaces
  const { ctx } = createIsolatedEnv();
  for (const badMedia of ['/media/ENV~1', '/media/LOCAL-~1/SESSIO~1', '/media/photo.png.', '/media/photo.png%20']) {
    const mRes = await handleRequest(new Request(`https://cms.vyplo.test${badMedia}`), ctx);
    assert.equal(mRes.status, 400, `Bad media key ${badMedia} must return 400`);
  }
});

test('3. S03 RBAC/IDOR: inline_redirect, foreign featured_media_id, private collections, ?expand=1 username isolation, settings redaction & draft media hiding', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, editor, author1, author2 } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // Seed admin-owned media attached to a draft post, and a published post with public media
  const adminDraftMediaIns = await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, robots_noimageindex, title) VALUES ('admin-draft.png', 'admin-draft.png', 'png', 'image/png', 'image', 100, ?, 0, 'ADMIN_DRAFT_SECRET_MEDIA')",
    [admin.id]
  );
  const adminDraftMediaId = adminDraftMediaIns.lastRowId;

  const adminDraftPostIns = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, featured_media_id) VALUES ('post', 'draft', ?, ?)",
    [admin.id, adminDraftMediaId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'admin-draft-post', 'Draft Post', '<p>Hidden</p>', 'Hidden')",
    [adminDraftPostIns.lastRowId]
  );

  const orphanMediaIns = await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, robots_noimageindex, title) VALUES ('orphan.png', 'orphan.png', 'png', 'image/png', 'image', 100, ?, 0, 'ORPHAN_UNATTACHED_MEDIA')",
    [admin.id]
  );
  assert.ok(orphanMediaIns.lastRowId > 0);

  const pubMediaIns = await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, robots_noimageindex, title) VALUES ('public-hero.png', 'public-hero.png', 'png', 'image/png', 'image', 100, ?, 0, 'PUBLIC_PUBLISHED_MEDIA')",
    [admin.id]
  );
  const pubPostIns = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, featured_media_id, published_at) VALUES ('post', 'published', ?, ?, datetime('now'))",
    [admin.id, pubMediaIns.lastRowId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'public-hero-post', 'Public Post', '<p>Visible</p>', 'Visible')",
    [pubPostIns.lastRowId]
  );

  // 3a. Author gets 403 setting inline_redirect on create and on own post update
  const rAuthorRedirCreate = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        inline_redirect_enabled: true,
        inline_redirect_code: 301,
        inline_redirect_url: '/en/hijack',
        translations: { en: { title: 'Author Redirect Attempt', slug: 'author-redir-attempt', body_html: '<p>Hi</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rAuthorRedirCreate.status, 403, 'Author must receive 403 when setting inline_redirect');

  // Create normal post for author1, then try to add inline_redirect on update
  const rAuthorNormal = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        translations: { en: { title: 'Author Legit Post', slug: 'author-legit-post', body_html: '<p>Hi</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rAuthorNormal.status, 200);
  const authorPostId = (await rAuthorNormal.json()).content_id;

  const rAuthorRedirPatch = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_id: authorPostId,
        post_type: 'post',
        status: 'draft',
        inline_redirect: { enabled: true, status_code: 302, to_path: 'https://evil.example' },
        translations: { en: { title: 'Author Legit Post', slug: 'author-legit-post', body_html: '<p>Hi</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rAuthorRedirPatch.status, 403, 'Author must receive 403 when mutating inline_redirect on existing post');

  // 3b. Author gets 403 attaching another user's featured_media_id (Admin UI, API v1, WP Bridge)
  const rAdminSaveForeignMedia = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        featured_media_id: adminDraftMediaId,
        translations: { en: { title: 'IDOR Media', slug: 'idor-media-1', body_html: '<p>x</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rAdminSaveForeignMedia.status, 403, 'Author must receive 403 attaching foreign featured_media_id via /api/admin/content/save');

  const rV1ForeignMedia = await handleRequest(
    new Request(`${origin}/api/v1/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${author1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'IDOR Media V1',
        body_html: '<p>x</p>',
        featured_media_id: adminDraftMediaId,
      }),
    }),
    ctx
  );
  assert.equal(rV1ForeignMedia.status, 403, 'Author must receive 403 attaching foreign featured_media_id via /api/v1/posts');

  const authorBasic = 'Basic ' + btoa(`authorone:${author1.token}`);
  const rWpForeignMedia = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts`, {
      method: 'POST',
      headers: { Authorization: authorBasic, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'IDOR Media WP',
        content: '<p>x</p>',
        featured_media: adminDraftMediaId,
      }),
    }),
    ctx
  );
  assert.equal(rWpForeignMedia.status, 403, 'Author must receive 403 attaching foreign featured_media via /wp-json/wp/v2/posts');

  // 3c. Author cannot read other authors' items in public_archive = 0 private collections via /api/v1/collections/:slug
  const privCtIns = await ctx.db.run(
    "INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive) VALUES ('private-vault', 'Private Vault', 'Secret', '', '[]', 0)"
  );
  const privItemIns = await ctx.db.run(
    "INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at) VALUES (?, 'a2-secret', 'Author2 Secret Note', 'published', '{}', ?, datetime('now'))",
    [privCtIns.lastRowId, author2.id]
  );

  const rAuthorPrivList = await handleRequest(
    new Request(`${origin}/api/v1/collections/private-vault`, {
      headers: { Authorization: `Bearer ${author1.token}` },
    }),
    ctx
  );
  assert.equal(rAuthorPrivList.status, 404, 'Author must not list private collection items via /api/v1/collections/:slug');

  const rAuthorPrivSingle = await handleRequest(
    new Request(`${origin}/api/v1/collections/private-vault/${privItemIns.lastRowId}`, {
      headers: { Authorization: `Bearer ${author1.token}` },
    }),
    ctx
  );
  assert.equal(rAuthorPrivSingle.status, 404, 'Author must not read other author item in private collection');

  const rAdminPrivList = await handleRequest(
    new Request(`${origin}/api/v1/collections/private-vault`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    }),
    ctx
  );
  assert.equal(rAdminPrivList.status, 200);

  // 3d. Unauthenticated ?expand=1 does NOT expose users.username
  const userRelFields = [{ key: 'owner_user', label: 'Owner', type: 'relation', relation_target: 'users', required: false }];
  const pubCtIns = await ctx.db.run(
    'INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive) VALUES (?, ?, ?, ?, ?, 1)',
    ['team-articles', 'Team Articles', 'Article', '', JSON.stringify(userRelFields)]
  );
  await ctx.db.run(
    "INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at) VALUES (?, 'team-post-1', 'Team Post 1', 'published', ?, ?, datetime('now'))",
    [pubCtIns.lastRowId, JSON.stringify({ owner_user: admin.id }), admin.id]
  );

  const rAnonExpandList = await handleRequest(new Request(`${origin}/api/v1/collections/team-articles?expand=1`), ctx);
  assert.equal(rAnonExpandList.status, 200);
  const expandListText = await rAnonExpandList.text();
  assert.ok(!expandListText.includes('rootadmin'), 'Unauthenticated ?expand=1 list must NEVER expose users.username');
  const expandListJson = JSON.parse(expandListText);
  assert.equal(expandListJson.data[0].expanded.owner_user, null);

  const rAnonExpandSingle = await handleRequest(new Request(`${origin}/api/v1/collections/team-articles/team-post-1?expand=1`), ctx);
  assert.equal(rAnonExpandSingle.status, 200);
  const expandSingleText = await rAnonExpandSingle.text();
  assert.ok(!expandSingleText.includes('rootadmin'), 'Unauthenticated ?expand=1 item must NEVER expose users.username');

  // Even when allowUsers=true with includeDrafts=false, username must be omitted
  const [directExpanded] = await expandCollectionRelationsBatch(
    ctx,
    userRelFields,
    [{ owner_user: 'rootadmin' }],
    { includeDrafts: false, allowUsers: true }
  );
  assert.equal(directExpanded.owner_user?.display_name, 'rootadmin Display');
  assert.equal(Object.hasOwn(directExpanded.owner_user || {}, 'username'), false, 'Non-draft user expansion must omit username');

  // 3e. /api/v1/settings hides admin_login_path and refuses mutation
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo Audit',
    default_lang: 'en',
    admin_lang: 'en',
    primary_author_lang: 'en',
    languages: ['en'],
    admin_login_path: '/hidden-citadel-login',
  });
  const rGetSettings = await handleRequest(
    new Request(`${origin}/api/v1/settings`, { headers: { Authorization: `Bearer ${admin.token}` } }),
    ctx
  );
  assert.equal(rGetSettings.status, 200);
  const getSettingsText = await rGetSettings.text();
  assert.ok(!getSettingsText.includes('/hidden-citadel-login'), 'GET /api/v1/settings must redact admin_login_path');
  assert.equal(JSON.parse(getSettingsText).data.site_config.admin_login_path, undefined);

  const rPatchSettings = await handleRequest(
    new Request(`${origin}/api/v1/settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ site_name: 'Vyplo Audit 2', admin_login_path: '/admin/login' }),
    }),
    ctx
  );
  assert.equal(rPatchSettings.status, 200);
  const patchSettingsText = await rPatchSettings.text();
  assert.ok(!patchSettingsText.includes('/hidden-citadel-login'), 'PATCH /api/v1/settings must redact admin_login_path');
  const storedCfgRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
  assert.equal(JSON.parse(storedCfgRow.value_json).admin_login_path, '/hidden-citadel-login', 'PATCH /api/v1/settings must not overwrite admin_login_path');

  // 3f. /api/v1/media hides draft and orphan media from unauthenticated callers & other authors
  const rAnonMedia = await handleRequest(new Request(`${origin}/api/v1/media`), ctx);
  assert.equal(rAnonMedia.status, 200);
  const anonMediaText = await rAnonMedia.text();
  assert.ok(anonMediaText.includes('PUBLIC_PUBLISHED_MEDIA'), 'Published post media should be visible');
  assert.ok(!anonMediaText.includes('ADMIN_DRAFT_SECRET_MEDIA'), 'Draft post media must be hidden from public /api/v1/media');
  assert.ok(!anonMediaText.includes('ORPHAN_UNATTACHED_MEDIA'), 'Orphan media must be hidden from public /api/v1/media');

  const rAuthorMedia = await handleRequest(
    new Request(`${origin}/api/v1/media`, { headers: { Authorization: `Bearer ${author1.token}` } }),
    ctx
  );
  assert.equal(rAuthorMedia.status, 200);
  const authorMediaText = await rAuthorMedia.text();
  assert.ok(!authorMediaText.includes('ADMIN_DRAFT_SECRET_MEDIA'), 'Admin draft media must be hidden from other authors on /api/v1/media');

  // Editor CAN see all media
  const rEditorMedia = await handleRequest(
    new Request(`${origin}/api/v1/media`, { headers: { Authorization: `Bearer ${editor.token}` } }),
    ctx
  );
  assert.equal(rEditorMedia.status, 200);
  assert.ok((await rEditorMedia.text()).includes('ADMIN_DRAFT_SECRET_MEDIA'));
});

test('4. S04 & S09 XSS/CSP/Static-Pages: $&/$` safety, shell sanitization, attribute shortcode isolation, SAMEORIGIN + CSP + HTTPS-only HSTS', async () => {
  const { ctx } = createIsolatedEnv();
  const origin = 'https://cms.vyplo.test';

  // 4a. $& and $` in title/summary/slug must NOT corrupt HTML or break out of attributes
  const baseShell = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Shell Title</title>
  <meta name="description" content="Shell description">
  <meta property="og:title" content="Shell OG">
  <meta property="og:description" content="Shell OG Desc">
  <meta property="og:url" content="https://cms.vyplo.test/blog/old">
  <meta name="twitter:title" content="Shell Tw">
  <meta name="twitter:description" content="Shell Tw Desc">
  <script type="application/ld+json">{"@type":"Article"}</script>
  <script src="/embed.js" data-vyplo-lang="en"></script>
</head>
<body>
  <nav><span class="current">Old Crumb</span></nav>
  <article>
    <span class="article-category">Cat</span>
    <time class="article-date"></time>
    <span class="article-read-time">1 min</span>
    <h1>Old H1</h1>
    <p class="article-excerpt">Old Excerpt</p>
    <div class="author-name">Author</div>
    <div class="author-avatar">AU</div>
    <ul class="toc-list"></ul>
    <div class="article-body"><p>Old body</p></div>
  </article>
</body>
</html>`;

  const dollarTitle = 'Sale $& and $` $\' $1 " onload="alert(1)" <script>alert(2)</script>';
  const dollarSummary = 'Summary $& $` "$&" <img src=x onerror=alert(3)>';
  const dollarSlug = 'deal-$&-$`-slug';

  const renderedShell = renderStaticBlogPostFromShell(baseShell, {
    post: { id: 42, published_at: '2026-12-01 12:00:00' },
    translation: {
      title: dollarTitle,
      summary: dollarSummary,
      slug: dollarSlug,
      body_html: '<p>Safe intro</p><script>alert("xss-in-shell")</script><img src=x onerror=alert(9)>',
    },
    siteName: 'Vyplo',
    canonicalUrl: `${origin}/blog/safe`,
    lang: 'en',
  });

  assert.ok(!renderedShell.includes('<script>alert("xss-in-shell")</script>'), 'renderStaticBlogPostFromShell must sanitize <script> in body_html');
  assert.ok(!renderedShell.includes('onerror=alert(9)'), 'renderStaticBlogPostFromShell must strip onerror handlers in body_html');
  assert.ok(!renderedShell.includes('" onload="alert(1)"'), 'Quote in title must be escaped so it cannot break out of attributes');
  assert.ok(!renderedShell.includes('<script>alert(2)</script>'), 'Title <script> must be HTML-escaped');
  assert.equal((renderedShell.match(/<\/head>/gi) || []).length, 1, '$` must never duplicate </head> inside head meta replacements');
  assert.equal((renderedShell.match(/<title>/gi) || []).length, 1, '$& must never duplicate <title>');
  assert.ok(renderedShell.includes('data-vyplo-page-slug="deal-$&amp;-$`-slug"'), 'Slug with $&/$` must be safely escaped inside data-vyplo-page-slug attribute');
  assert.ok(renderedShell.includes('<meta name="vyplo-slug" content="deal-$&amp;-$`-slug">'), 'Slug with $&/$` must be safely escaped inside vyplo-slug meta');

  const overlayHtml = applyDynamicFrontendHeadOverlay(baseShell, {
    title: dollarTitle,
    description: dollarSummary,
    slug: dollarSlug,
    canonicalUrl: `${origin}/en/test`,
    lang: 'en',
  });
  assert.equal((overlayHtml.match(/<\/head>/gi) || []).length, 1, 'applyDynamicFrontendHeadOverlay must not expand $` into HTML');
  assert.ok(!overlayHtml.includes('" onload="alert(1)"'), 'applyDynamicFrontendHeadOverlay must escape quotes in meta attributes');

  // 4b. [vyplo-form slug="contact"] inside <p title="..."> is NOT expanded
  await ctx.db.run(
    `INSERT INTO forms (slug, title, fields_json, is_active) VALUES ('contact', 'Contact Us', ?, 1)`,
    [JSON.stringify([{ name: 'email', label: 'Email', type: 'email', required: true }])]
  );
  const attrPayload1 = '<p title="[vyplo-form slug=&quot;contact&quot;]">Hover text</p>';
  const attrPayload2 = '<p title=\'[vyplo-form slug="contact"]\'>Hover text</p>';
  const resAttr1 = await resolveEmbeddedFormsHtml(ctx, attrPayload1, origin);
  const resAttr2 = await resolveEmbeddedFormsHtml(ctx, attrPayload2, origin);
  assert.equal(resAttr1.count, 0, 'Shortcode inside HTML attribute (&quot;) must NOT be expanded');
  assert.ok(!resAttr1.html.includes('<form'), 'No <form> element may appear inside attribute expansion');
  assert.equal(resAttr2.count, 0, 'Shortcode inside single-quoted HTML attribute must NOT be expanded');
  assert.ok(!resAttr2.html.includes('<form'));

  const resReal = await resolveEmbeddedFormsHtml(ctx, '<p>[vyplo-form slug="contact"]</p>', origin);
  assert.equal(resReal.count, 1, 'Shortcode in text node should still expand');
  assert.ok(resReal.html.includes('<form'));

  // 4c. Public SSR HTML emits X-Frame-Options: SAMEORIGIN + baseline CSP; HSTS ONLY when HTTPS
  const ssrResHttps = await renderHtmlDocument({
    lang: 'en',
    title: 'Public Page',
    body: '<p>Hello</p>',
    siteConfig: { site_name: 'Vyplo' },
    isHttps: true,
  });
  assert.equal(ssrResHttps.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  const ssrCsp = ssrResHttps.headers.get('Content-Security-Policy') || '';
  assert.ok(
    ssrCsp.includes("base-uri 'self'") && ssrCsp.includes("object-src 'none'") && ssrCsp.includes("frame-ancestors 'self'"),
    `Public SSR CSP must enforce baseline directives: ${ssrCsp}`
  );
  assert.equal(
    ssrResHttps.headers.get('Strict-Transport-Security'),
    'max-age=31536000; includeSubDomains',
    'HTTPS SSR response must emit HSTS'
  );

  const ssrResHttp = await renderHtmlDocument({
    lang: 'en',
    title: 'Public HTTP Page',
    body: '<p>Hello</p>',
    siteConfig: { site_name: 'Vyplo' },
    isHttps: false,
  });
  assert.equal(ssrResHttp.headers.get('Strict-Transport-Security'), null, 'Plain HTTP response must NEVER emit HSTS');

  // Verify via handleRequest HTTP vs HTTPS as well
  const hdrsHttps = applySecurityHeaders(new Headers(), { isHtml: true, isHttps: true });
  const hdrsHttp = applySecurityHeaders(new Headers(), { isHtml: true, isHttps: false });
  assert.ok(hdrsHttps.get('Strict-Transport-Security'));
  assert.equal(hdrsHttp.get('Strict-Transport-Security'), null);

  const liveHttpRes = await handleRequest(new Request('http://cms.vyplo.test/en/'), ctx);
  assert.equal(liveHttpRes.status, 200);
  assert.equal(liveHttpRes.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.ok((liveHttpRes.headers.get('Content-Security-Policy') || '').includes("frame-ancestors 'self'"));
  assert.equal(liveHttpRes.headers.get('Strict-Transport-Security'), null, 'HTTP handleRequest must never emit HSTS');

  const liveHttpsRes = await handleRequest(new Request('https://cms.vyplo.test/en/'), ctx);
  assert.equal(liveHttpsRes.status, 200);
  assert.equal(liveHttpsRes.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.ok((liveHttpsRes.headers.get('Content-Security-Policy') || '').includes("frame-ancestors 'self'"));
  assert.ok(liveHttpsRes.headers.get('Strict-Transport-Security'), 'HTTPS handleRequest must emit HSTS');
});

test('5. S05 & S11 SQL/Importers/CSV: WP page=1e300 returns 200, \\f/\\v SQL INSERT parses <100ms, CSV formula neutralization, audit LIKE wildcard escaping', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 5a. GET /wp-json/wp/v2/posts?page=1e300 returns 200 (not 500)
  const rHugePage = await handleRequest(new Request(`${origin}/wp-json/wp/v2/posts?page=1e300&per_page=1e300`), ctx);
  assert.equal(rHugePage.status, 200, 'page=1e300 must be clamped safely and return 200');
  const hugeJson = await rHugePage.json();
  assert.ok(Array.isArray(hugeJson));

  // 5b. parseWordPressSqlBackup with \f/\v whitespace in INSERT INTO wp_posts (\fID) completes in < 100ms (no infinite loop)
  const evilWsSql = [
    'CREATE TABLE wp_posts (ID bigint(20), post_title text, post_name varchar(200), post_content longtext, post_status varchar(20), post_type varchar(20));',
    "INSERT INTO wp_posts (\fID,\vpost_title,\fpost_name,\vpost_content,\fpost_status,\vpost_type) VALUES (101,'FormFeed Test','ff-test','<p>Body</p>','publish','post');",
  ].join('\n');
  const t0 = performance.now();
  const parsedSql = parseWordPressSqlBackup(evilWsSql);
  const elapsedSqlMs = performance.now() - t0;
  assert.ok(elapsedSqlMs < 100, `parseWordPressSqlBackup with \\f/\\v took ${elapsedSqlMs.toFixed(2)}ms (must be < 100ms)`);
  assert.equal(parsedSql.posts.length, 1);
  assert.equal(parsedSql.posts[0].slug, 'ff-test');

  // 5c. formatAuditLogsCsv neutralizes \n=CMD, " =SUM(1,2)", \u200b+1
  const csvOut = formatAuditLogsCsv([
    {
      id: 1,
      created_at: '2026-12-07 12:00:00',
      actor_id: 1,
      actor_name: '\n=CMD("calc")',
      action: ' =SUM(1,2)',
      resource_type: 'post',
      resource_id: '10',
      details_json: '\u200b+1+1',
    },
  ]);
  const dataRow = csvOut.split('\r\n')[1] || '';
  assert.ok(dataRow.includes('"\' =CMD(""calc"")"'), `Expected neutralized \\n=CMD cell, got: ${dataRow}`);
  assert.ok(dataRow.includes('"\' =SUM(1,2)"'), `Expected neutralized leading-space formula cell, got: ${dataRow}`);
  assert.ok(dataRow.includes('"\'\u200b+1+1"'), `Expected neutralized zero-width-space formula cell, got: ${dataRow}`);

  // 5d. listAuditLogs escapes % and _ LIKE wildcards
  await logAuditEvent(ctx, {
    actor: { id: admin.id, username: 'rootadmin' },
    action: 'custom.literal_pct',
    resourceType: 'post',
    resourceId: '1',
    details: { note: 'discount_100%_off' },
  });
  await logAuditEvent(ctx, {
    actor: { id: admin.id, username: 'rootadmin' },
    action: 'custom.other_event',
    resourceType: 'post',
    resourceId: '2',
    details: { note: 'discount_100XYoff' },
  });

  const wildcardRes = await listAuditLogs(ctx, { search: '100%_' });
  assert.equal(wildcardRes.total, 1, 'Search for literal "100%_" must not match "100XY" as SQL LIKE wildcards');
  assert.equal(wildcardRes.rows[0].action, 'custom.literal_pct');

  const onlyPctRes = await listAuditLogs(ctx, { search: '%' });
  assert.equal(onlyPctRes.total, 1, 'Search for "%" must only match rows containing literal "%"');
});

test('6. S07 Host/CSRF: octal IPv4 & foo..local blocked, strict OPTIONS /api/admin/session CORS, Unicode /preview/:id Location encoding', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 6a. Octal IPv4 & malformed foo..local rejected by isPrivateLanHostname (via adaptFrontendUrlForRequestOrigin)
  assert.equal(
    adaptFrontendUrlForRequestOrigin('http://localhost:3000', 'http://0172.016.0.1:8787'),
    'http://localhost:3000',
    'Octal IPv4 0172.016.0.1 must be rejected as LAN host'
  );
  assert.equal(
    adaptFrontendUrlForRequestOrigin('http://localhost:3000', 'http://012.0.0.1:8787'),
    'http://localhost:3000',
    'Octal IPv4 012.0.0.1 must be rejected as LAN host'
  );
  assert.equal(
    adaptFrontendUrlForRequestOrigin('http://localhost:3000', 'http://foo..local:8787'),
    'http://localhost:3000',
    'Malformed foo..local must be rejected as LAN host'
  );
  assert.equal(
    adaptFrontendUrlForRequestOrigin('http://localhost:3000', 'http://192.168.1.42:8787'),
    'http://192.168.1.42:3000',
    'Canonical private RFC1918 IPv4 should still adapt localhost frontend_url'
  );

  // 6b. OPTIONS /api/admin/session returns 204 with strict CORS allowlist
  const rOptAllowed = await handleRequest(
    new Request(`${origin}/api/admin/session`, {
      method: 'OPTIONS',
      headers: { Origin: origin },
    }),
    ctx
  );
  assert.equal(rOptAllowed.status, 204);
  assert.equal(rOptAllowed.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(rOptAllowed.headers.get('Access-Control-Allow-Credentials'), 'true');
  assert.ok((rOptAllowed.headers.get('Vary') || '').includes('Origin'));

  const rOptEvil = await handleRequest(
    new Request(`${origin}/api/admin/session`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    }),
    ctx
  );
  assert.equal(rOptEvil.status, 204);
  assert.equal(rOptEvil.headers.get('Access-Control-Allow-Origin'), null, 'Disallowed Origin must not receive ACAO header');
  assert.equal(rOptEvil.headers.get('Access-Control-Allow-Credentials'), null);

  // 6c. /preview/:id with Unicode static path encodes Location without throwing 500
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo Static',
    site_mode: 'static_host',
    default_lang: 'en',
    admin_lang: 'en',
    primary_author_lang: 'en',
    languages: ['en'],
  });
  const unicodePageIns = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, template) VALUES ('page', 'published', ?, ?)",
    [admin.id, 'static-file:guides/café-résumé-日本語.html']
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'cafe-guide', 'Café Guide', '<p>Hi</p>', 'Hi')",
    [unicodePageIns.lastRowId]
  );

  const rUniPreview = await handleRequest(
    new Request(`${origin}/preview/${unicodePageIns.lastRowId}`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rUniPreview.status, 302, 'Unicode static path /preview/:id must return 302 (never 500 ByteString error)');
  const loc = rUniPreview.headers.get('Location') || '';
  assert.ok(loc.includes('%C3%A9') && /^[\x21-\x7e]+$/.test(loc), `Location header must be ASCII percent-encoded, got: ${loc}`);
});

test('7. S10, S13, S14, S15: /wp-json brute-force 429, anti-ReDoS <500ms, Turnstile fail-closed, CF ipSalt & DEMO_MODE blocks', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 7a. /wp-json auth brute-force returns 429 with Retry-After
  const bruteIp = '198.51.100.222';
  resetRateLimit(`wp-auth:${bruteIp}`);
  let bruteRes = null;
  for (let i = 0; i < 32; i++) {
    bruteRes = await handleRequest(
      new Request(`${origin}/wp-json/wp/v2/users/me`, {
        headers: {
          Authorization: `Bearer vy_${String(i).padStart(48, '0')}`,
          'X-Vyplo-Remote-Addr': bruteIp,
        },
      }),
      ctx
    );
    if (bruteRes.status === 429) break;
  }
  assert.equal(bruteRes?.status, 429, '/wp-json auth brute-force must return 429');
  const retryAfter = Number(bruteRes.headers.get('Retry-After') || 0);
  assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1, '429 response must include positive Retry-After header');
  const bruteJson = await bruteRes.json();
  assert.equal(bruteJson.code, 'rest_too_many_requests');

  // 7b. Anti-ReDoS < 500ms on pathological inputs across 5 parsers
  const measureUnder500Ms = (label, fn) => {
    const start = performance.now();
    fn();
    const ms = performance.now() - start;
    assert.ok(ms < 500, `Anti-ReDoS check failed for ${label}: took ${ms.toFixed(2)}ms (>= 500ms)`);
  };

  const evilHtmlTags = '<meta name="description" content="' + 'a'.repeat(40000) + ' '.repeat(10000) + '<'.repeat(5000);
  const evilArticleShell = '<html><head><title>x</title></head><body><div class="article-body">' + '<div '.repeat(8000) + '</div></body></html>';
  measureUnder500Ms('static-pages.js (extractStaticPageMetadata)', () => extractStaticPageMetadata(evilHtmlTags, 'evil.html'));
  measureUnder500Ms('static-pages.js (applyDynamicFrontendHeadOverlay)', () =>
    applyDynamicFrontendHeadOverlay(evilHtmlTags + '</head>', { title: 'Test', description: 'Desc', slug: 's' })
  );
  measureUnder500Ms('static-pages.js (renderStaticBlogPostFromShell)', () =>
    renderStaticBlogPostFromShell(evilArticleShell, { translation: { title: 'T', slug: 's', body_html: '<p>x</p>' } })
  );

  const evilSql =
    'INSERT INTO wp_posts (\f\vID,\fpost_title) VALUES ' +
    Array.from({ length: 1000 }, (_, i) => `(${i},'${'a'.repeat(30)}')`).join(',') +
    ';\n[tasty-recipe id="' +
    '1'.repeat(20000);
  measureUnder500Ms('wp-sql-importer.js (parseWordPressSqlBackup)', () => parseWordPressSqlBackup(evilSql));

  const evilMd = '---\ntitle: Test\n---\n' + '*a '.repeat(8000) + '\n' + '[x]('.repeat(4000) + '\n' + '_'.repeat(8000);
  measureUnder500Ms('importers.js (markdownToHtml)', () => markdownToHtml(evilMd));
  measureUnder500Ms('importers.js (parseMarkdownDocument)', () => parseMarkdownDocument(evilMd));
  measureUnder500Ms('importers.js (parseUniversalExport)', () => parseUniversalExport(evilMd, { filename: 'evil.md' }));

  const evilBlocksHtml = '<p>' + '<span attr="'.repeat(4000) + 'text' + '<div class="x" '.repeat(4000);
  measureUnder500Ms('blocks-parser.js (htmlToStructuredBlocks)', () => htmlToStructuredBlocks(evilBlocksHtml));

  const evilSchemaHtml =
    '<details><summary>Question?</summary>' +
    '<script '.repeat(4000) +
    '<!-- wp:rank-math/faq-block '.repeat(3000) +
    '<div>'.repeat(3000);
  measureUnder500Ms('schema.js (extractFaqFromHtml)', () => extractFaqFromHtml(evilSchemaHtml));
  measureUnder500Ms('schema.js (extractAllJsonLdFromHtml)', () => extractAllJsonLdFromHtml(evilSchemaHtml));
  measureUnder500Ms('schema.js (extractGutenbergSchemaBlocks)', () => extractGutenbergSchemaBlocks(evilSchemaHtml));

  // 7c. Turnstile fails CLOSED when secret_key_enc cannot decrypt
  await setSetting(ctx, 'turnstile_config', {
    enabled: true,
    site_key: '0x4AAAAAA_PUBLIC_KEY',
    secret_key_enc: 'v2:corrupted-iv:corrupted-ciphertext',
  });
  const tsCfg = await getTurnstileConfig(ctx);
  assert.equal(tsCfg.has_corrupt_secret, true);
  assert.equal(tsCfg.secret_key, '');

  const tsVerifyRes = await verifyTurnstileToken(ctx, 'some-user-token', '203.0.113.10');
  assert.equal(tsVerifyRes.ok, false, 'Turnstile MUST fail closed when secret_key_enc fails to decrypt');

  // Also confirm live form submission rejects when Turnstile secret is corrupt
  await ctx.db.run(
    "INSERT INTO forms (slug, title, fields_json, is_active) VALUES ('corrupt-ts-form', 'Contact', ?, 1)",
    [JSON.stringify([{ name: 'email', label: 'Email', type: 'email', required: true }])]
  );
  resetRateLimit('forms:203.0.113.55');
  const rFormCorrupt = await handleRequest(
    new Request(`${origin}/api/forms/corrupt-ts-form/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.55' },
      body: JSON.stringify({
        email: 'user@vyplo.test',
        turnstile_token: 'dummy-token',
        _ts: Date.now() - 5000,
      }),
    }),
    ctx
  );
  assert.equal(rFormCorrupt.status, 400, 'Form submit must reject when Turnstile secret_key_enc cannot decrypt');

  // 7d. Cloudflare adapter ipSalt does NOT leak sessionSecret.slice(0, 16)
  const cfSecret = 'super-secret-cf-token-value-1234567890';
  const cfCtx = createCloudflareContext({ SESSION_SECRET: cfSecret, DB: null, MEDIA_BUCKET: null }, {});
  assert.ok(/^[0-9a-f]{32}$/.test(cfCtx.secrets.ipSalt), 'CF ipSalt should be 32-char SHA-256 hex digest');
  assert.notEqual(cfCtx.secrets.ipSalt.slice(0, 16), cfSecret.slice(0, 16), 'CF ipSalt must NOT equal sessionSecret.slice(0, 16)');
  assert.ok(!cfCtx.secrets.ipSalt.includes(cfSecret.slice(0, 8)), 'CF ipSalt must never contain raw sessionSecret substring');
  const expectedIpSalt = (await sha256Hex(`vyplo:ip-salt:v2:${cfSecret}`)).slice(0, 32);
  assert.equal(cfCtx.secrets.ipSalt, expectedIpSalt);

  // 7e. DEMO_MODE blocks /api/admin/translate, /api/admin/seo/indexnow/ping, and PATCH /api/v1/settings
  const demoCtx = { ...ctx, env: { ...(ctx.env || {}), DEMO_MODE: '1' } };

  const rDemoTranslate = await handleRequest(
    new Request(`${origin}/api/admin/translate`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello', targetLang: 'fr' }),
    }),
    demoCtx
  );
  assert.equal(rDemoTranslate.status, 403, 'DEMO_MODE must block POST /api/admin/translate');

  const rDemoIndexNow = await handleRequest(
    new Request(`${origin}/api/admin/seo/indexnow/ping`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: [`${origin}/en/test`] }),
    }),
    demoCtx
  );
  assert.equal(rDemoIndexNow.status, 403, 'DEMO_MODE must block POST /api/admin/seo/indexnow/ping');

  const rDemoSettingsPatch = await handleRequest(
    new Request(`${origin}/api/v1/settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ site_name: 'Hacked Demo' }),
    }),
    demoCtx
  );
  assert.equal(rDemoSettingsPatch.status, 403, 'DEMO_MODE must block PATCH /api/v1/settings');
});
