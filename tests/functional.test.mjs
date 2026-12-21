/**
 * Vyplo Lot 2 Functional & Regression Test Suite (Zero Dependencies — uses node:test)
 * Verifies:
 *  1. 8-Language Editor Save, Empty <p></p> Tab Filtering & Duplicate Slug Collision Handling
 *  2. Full 8-Language Editor i18n, RTL Attributes, Featured Image Picker & Zero Legacy Heritage Strings
 *  3. Featured Image (featured_media_id) End-to-End Persistence, SSR Render & Author Private Media Isolation
 *  4. All 8 Language Sitemaps (/sitemap.xml + /sitemap-{en,fr,ar,es,pt,zh,ja,de}.xml)
 *  5. Public Full-Text Search (/{lang}/search) via FTS5 + CJK Fallback + Adversarial Query & Draft Isolation
 *  6. REST API v1 PATCH Language Upsert, Pagination (offset/limit/total), 404 Handling & MCP Upsert
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createNodeContext, migrateNodeDatabase } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { createSession, generateApiToken, hashPassword } from '../src/core/auth.js';
import { buildSafeFtsQuery } from '../src/core/router.js';
import { computeSeoScore } from '../src/core/seo-score.js';
import { parseVideoEmbedUrl, sniffSafeMedia } from '../src/core/security.js';
import { setSetting } from '../src/core/site-config.js';
import { generateTotpCode, toBase64Url } from '../src/core/auth-security.js';
import { FORM_TEMPLATES, VALID_FIELD_TYPES, getTurnstileConfig, renderFormEmailTemplate } from '../src/core/forms.js';
import { isDemoMode } from '../src/core/demo-mode.js';
import { buildEntryJsonLd, VALID_SCHEMA_TYPES } from '../src/core/schema.js';
import { getPlugoSpeedConfig } from '../src/core/plugo-speed.js';

const ALL_8_LANGS = ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'];

function createIsolatedEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-func-'));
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
      [username, `${username}@vyplo.test`, pwHash, role, username]
    );
    const id = ins.lastRowId;
    const cookie = (await createSession(ctx, id, false)).split(';')[0];
    const token = await generateApiToken(ctx, id, `${username}-tok`);
    return { id, cookie, token };
  };
  return {
    admin: await mk('rootadmin', 'admin'),
    author1: await mk('authorone', 'author'),
    author2: await mk('authortwo', 'author'),
  };
}

test('1. 8-language editor save persists all 8 langs, skips empty <p></p> tabs & resolves slug collisions', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  const translations8 = {
    en: { title: 'Edge Architecture', body_html: '<p>Zero dependency CMS</p>', summary: 'EN summary' },
    fr: { title: 'Architecture Edge', body_html: '<p>CMS sans dépendance</p>', summary: 'FR summary' },
    ar: { title: 'هندسة الحافة', body_html: '<p>نظام إدارة محتوى سريع</p>', summary: 'ملخص عربي' },
    es: { title: 'Arquitectura Edge', body_html: '<p>CMS sin dependencias</p>', summary: 'ES summary' },
    pt: { title: 'Arquitetura Edge', body_html: '<p>CMS sem dependências</p>', summary: 'PT summary' },
    zh: { title: '边缘计算架构', body_html: '<p>零依赖内容管理系统</p>', summary: '中文摘要' },
    ja: { title: 'エッジアーキテクチャ', body_html: '<p>依存関係ゼロのCMS</p>', summary: '日本語要約' },
    de: { title: 'Edge-Architektur', body_html: '<p>CMS ohne Abhängigkeiten</p>', summary: 'DE summary' },
  };

  const rSave8 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ post_type: 'post', status: 'published', translations: translations8 }),
    }),
    ctx
  );
  assert.equal(rSave8.status, 200);
  const d8 = await rSave8.json();
  assert.equal(d8.ok, true);

  const savedRows = await ctx.db.all('SELECT lang, title FROM content_translations WHERE content_id = ?', [d8.content_id]);
  assert.equal(savedRows.length, 8, 'All 8 languages must be persisted');
  for (const l of ALL_8_LANGS) {
    assert.ok(savedRows.some((r) => r.lang === l && r.title === translations8[l].title), `Missing lang ${l}`);
  }

  // Empty <p></p> tabs must NOT create ghost translations
  const onlyZhPayload = {
    post_type: 'post',
    status: 'published',
    translations: {
      en: { title: '', body_html: '<p></p>' },
      fr: { title: '', body_html: '<p></p>' },
      zh: { title: '仅中文发布', body_html: '<p>测试空标签过滤</p>' },
      de: { title: '', body_html: '<p>   </p>' },
    },
  };
  const rZh = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify(onlyZhPayload),
    }),
    ctx
  );
  assert.equal(rZh.status, 200);
  const dZh = await rZh.json();
  const zhRows = await ctx.db.all('SELECT lang FROM content_translations WHERE content_id = ?', [dZh.content_id]);
  assert.deepEqual(zhRows.map((r) => r.lang), ['zh']);

  // Duplicate title/slug must NOT crash with 500 UNIQUE constraint error
  const rDup = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'Edge Architecture', slug: 'edge-architecture', body_html: '<p>Second post</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rDup.status, 200);
  const dDup = await rDup.json();
  assert.equal(dDup.ok, true);
  assert.notEqual(dDup.content_id, d8.content_id);
});

test('2. Editor UI is 100% localized across all 8 languages, supports RTL, and has zero legacy heritage text', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  const clientJs = fs.readFileSync(path.resolve('public/assets/admin-editor.js'), 'utf8');
  for (const forbidden of ['Historical Proof', 'Historical quote', 'Archival Note', 'archival transcription', 'era_id', 'unesco_status']) {
    assert.ok(!clientJs.includes(forbidden), `admin-editor.js must not contain legacy string: ${forbidden}`);
  }
  assert.ok(!clientJs.includes("['ar', 'en', 'fr', 'es']"), 'admin-editor.js must not hardcode 4-language array');

  const expectedByLang = {
    fr: ['Enregistrer l’article', 'Image mise en avant', 'Paragraphe', 'Encadré'],
    ar: ['حفظ المقال', 'الصورة البارزة', 'فقرة', 'مربع ملاحظة'],
    zh: ['保存文章', '封面图片', '段落', '提示框'],
    ja: ['投稿を保存', 'アイキャッチ画像', '段落', 'コールアウト'],
    de: ['Beitrag speichern', 'Beitragsbild', 'Absatz', 'Hinweisbox'],
    pt: ['Salvar post', 'Imagem destacada', 'Parágrafo', 'Destaque'],
    es: ['Guardar artículo', 'Imagen destacada', 'Párrafo', 'Cuadro destacado'],
    en: ['Save Post', 'Featured Image', 'Paragraph', 'Callout Box'],
  };

  for (const l of ALL_8_LANGS) {
    await setSetting(ctx, 'site_config', { admin_lang: l, primary_author_lang: l });
    const res = await handleRequest(
      new Request('https://cms.vyplo.test/admin/posts/new', { headers: { Cookie: admin.cookie } }),
      ctx
    );
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes(l === 'ar' ? 'dir="rtl"' : 'dir="ltr"'), `Wrong dir for ${l}`);
    assert.ok(html.includes('id="featured-media-id"'), 'Featured media picker missing');
    assert.ok(html.includes('data-langs="'), 'data-langs missing on editor form');
    for (const token of expectedByLang[l]) {
      assert.ok(html.includes(token), `Editor in ${l} missing localized token: ${token}`);
    }
    assert.ok(!html.includes('Proof Box') && !html.includes('Historical Proof'), `Legacy Proof Box leaked in ${l}`);
  }
});

test('3. Featured Image (featured_media_id) persists via Admin & REST API, renders in SSR, and isolates private media', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author2 } = await seedUsers(ctx);

  // Upload public image & private (noimageindex=1) admin image
  const pubMedia = await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, alt_text, robots_noimageindex) VALUES ('hero-cover.png', 'hero-cover.png', 'png', 'image/png', 'image', 1200, ?, 'Hero Cover Alt', 0)",
    [admin.id]
  );
  const privMedia = await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, alt_text, robots_noimageindex) VALUES ('secret-doc.png', 'secret-doc.png', 'png', 'image/png', 'image', 1200, ?, 'Secret', 1)",
    [admin.id]
  );

  // Save post with featured_media_id via Admin
  const rSave = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        featured_media_id: pubMedia.lastRowId,
        translations: { en: { title: 'Featured Post', slug: 'featured-post', body_html: '<p>With cover</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rSave.status, 200);
  const saved = await rSave.json();

  // Verify editor page shows preview
  const rEdit = await handleRequest(
    new Request(`https://cms.vyplo.test/admin/posts/edit/${saved.content_id}`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  const editHtml = await rEdit.text();
  assert.ok(editHtml.includes('hero-cover.png'), 'Editor must display existing featured image preview');

  // Verify SSR entry page & REST API return featured_image
  const rSsr = await handleRequest(new Request('https://cms.vyplo.test/en/featured-post'), ctx);
  assert.equal(rSsr.status, 200);
  assert.ok((await rSsr.text()).includes('/media/hero-cover.png'));

  const rApi = await handleRequest(new Request('https://cms.vyplo.test/api/v1/posts/featured-post?lang=en'), ctx);
  const apiJson = await rApi.json();
  assert.equal(apiJson.data.featured_media_id, pubMedia.lastRowId);
  assert.equal(apiJson.data.featured_image, 'https://cms.vyplo.test/media/hero-cover.png');

  // Author2 CANNOT attach admin's private media (403)
  const rPrivAdmin = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        featured_media_id: privMedia.lastRowId,
        translations: { en: { title: 'Sneaky', body_html: '<p>x</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rPrivAdmin.status, 403);

  const rPrivApi = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author2.token}` },
      body: JSON.stringify({ title: 'Sneaky API', featured_media_id: privMedia.lastRowId }),
    }),
    ctx
  );
  assert.equal(rPrivApi.status, 403);

  // Non-existent media ID -> 400
  const rMissing = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: 'Bad Media', featured_media_id: 999999 }),
    }),
    ctx
  );
  assert.equal(rMissing.status, 400);

  // Clearing featured_media_id to null via PATCH works
  const rClear = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${saved.content_id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ featured_media_id: null }),
    }),
    ctx
  );
  assert.equal(rClear.status, 200);
  const rAfter = await handleRequest(new Request('https://cms.vyplo.test/api/v1/posts/featured-post?lang=en'), ctx);
  assert.equal((await rAfter.json()).data.featured_image, null);
});

test('4. Sitemaps serve all 8 languages (/sitemap-{en,fr,ar,es,pt,zh,ja,de}.xml) and exclude drafts/noindex', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'seo_global', { allow_indexing: true });

  const insPub = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'published', ?)", [admin.id]);
  const insDraft = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)", [admin.id]);

  for (const l of ALL_8_LANGS) {
    await ctx.db.run(
      'INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text, robots_index) VALUES (?, ?, ?, ?, ?, ?, 1)',
      [insPub.lastRowId, l, `hello-${l}`, `Title ${l}`, '<p>ok</p>', 'ok']
    );
    await ctx.db.run(
      'INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text, robots_index) VALUES (?, ?, ?, ?, ?, ?, 1)',
      [insDraft.lastRowId, l, `secret-draft-${l}`, `Draft ${l}`, '<p>no</p>', 'no']
    );
  }

  const rIdx = await handleRequest(new Request('https://cms.vyplo.test/sitemap.xml'), ctx);
  assert.equal(rIdx.status, 200);
  const idxXml = await rIdx.text();
  for (const l of ALL_8_LANGS) {
    assert.ok(idxXml.includes(`/sitemap-${l}.xml`), `Sitemap index missing ${l}`);
    const rLang = await handleRequest(new Request(`https://cms.vyplo.test/sitemap-${l}.xml`), ctx);
    assert.equal(rLang.status, 200, `/sitemap-${l}.xml must return 200`);
    const xml = await rLang.text();
    assert.ok(xml.includes(`/${l}/hello-${l}`), `Sitemap ${l} missing published slug`);
    assert.ok(!xml.includes(`secret-draft-${l}`), `Sitemap ${l} must not include draft`);
  }

  const rBad = await handleRequest(new Request('https://cms.vyplo.test/sitemap-xx.xml'), ctx);
  assert.equal(rBad.status, 404);
});

test('5. Public FTS5 search (/{lang}/search) works across all scripts, blocks drafts & resists FTS5 injection/XSS', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  const p1 = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'published', ?)", [admin.id]);
  const pDraft = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)", [admin.id]);

  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text) VALUES (?, 'en', 'cloudflare-edge', 'Cloudflare Edge Guide', 'Fast global CMS', '<p>Deploy Vyplo globally</p>', 'Deploy Vyplo globally')",
    [p1.lastRowId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text) VALUES (?, 'ar', 'ar-edge', 'دليل الحافة السحابية', 'نظام إدارة محتوى', '<p>نشر فايبلو عالمياً</p>', 'نشر فايبلو عالمياً')",
    [p1.lastRowId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text) VALUES (?, 'zh', 'zh-edge', '边缘部署指南', '全球零依赖', '<p>使用边缘计算发布内容</p>', '使用边缘计算发布内容')",
    [p1.lastRowId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text) VALUES (?, 'en', 'classified-draft', 'Cloudflare Secret Draft', 'Do not leak', '<p>Classified Cloudflare blueprint</p>', 'Classified Cloudflare blueprint')",
    [pDraft.lastRowId]
  );

  // English FTS5 search finds published post, NEVER leaks draft
  const rEn = await handleRequest(new Request('https://cms.vyplo.test/en/search?q=Cloudflare'), ctx);
  assert.equal(rEn.status, 200);
  const enHtml = await rEn.text();
  assert.ok(enHtml.includes('Cloudflare Edge Guide'));
  assert.ok(!enHtml.includes('Cloudflare Secret Draft'), 'Search must NEVER leak drafts');
  assert.ok(enHtml.includes('noindex'), 'Search result page must be noindex');

  // Arabic FTS5 search works
  const rAr = await handleRequest(new Request(`https://cms.vyplo.test/ar/search?q=${encodeURIComponent('الحافة')}`), ctx);
  assert.equal(rAr.status, 200);
  assert.ok((await rAr.text()).includes('دليل الحافة السحابية'));

  // Chinese CJK substring search works
  const rZh = await handleRequest(new Request(`https://cms.vyplo.test/zh/search?q=${encodeURIComponent('边缘计算')}`), ctx);
  assert.equal(rZh.status, 200);
  assert.ok((await rZh.text()).includes('边缘部署指南'));

  // Adversarial FTS5 operator syntax & XSS query -> 200 (never 500, never unescaped XSS)
  const evilQueries = [
    '"unclosed quote',
    'title:Secret NEAR/5 NOT * ()',
    '---***^^^',
    '<script>alert(1)</script>',
    '',
  ];
  for (const eq of evilQueries) {
    const r = await handleRequest(new Request(`https://cms.vyplo.test/en/search?q=${encodeURIComponent(eq)}&page=-3`), ctx);
    assert.equal(r.status, 200, `Adversarial search query must not crash: ${eq}`);
    const body = await r.text();
    assert.ok(!body.includes('<script>alert(1)</script>'), 'Search page must escape query against XSS');
  }

  // Unit check buildSafeFtsQuery strips operators
  assert.equal(buildSafeFtsQuery('title:foo NEAR/2 "bar').ftsQuery, '"title"* "foo"* "NEAR"* "2" "bar"*');
});

test('6. REST API v1 PATCH language upsert, offset/total pagination, 404 & MCP language upsert', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  // Create 3 published EN posts
  const createdIds = [];
  for (let i = 1; i <= 3; i++) {
    const r = await handleRequest(
      new Request('https://cms.vyplo.test/api/v1/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
        body: JSON.stringify({ lang: 'en', status: 'published', title: `Post Number ${i}`, body_html: `<p>Body ${i}</p>` }),
      }),
      ctx
    );
    assert.equal(r.status, 201);
    createdIds.push((await r.json()).id);
  }

  // Pagination with limit + offset + total
  const rPage1 = await handleRequest(new Request('https://cms.vyplo.test/api/v1/posts?lang=en&limit=2&offset=0'), ctx);
  const j1 = await rPage1.json();
  assert.equal(j1.total, 3);
  assert.equal(j1.limit, 2);
  assert.equal(j1.offset, 0);
  assert.equal(j1.count, 2);

  const rPage2 = await handleRequest(new Request('https://cms.vyplo.test/api/v1/posts?lang=en&limit=2&offset=2'), ctx);
  const j2 = await rPage2.json();
  assert.equal(j2.total, 3);
  assert.equal(j2.offset, 2);
  assert.equal(j2.count, 1);
  assert.notEqual(j2.data[0].id, j1.data[0].id);

  // Negative/NaN offset safely clamps to 0
  const rBadOff = await handleRequest(new Request('https://cms.vyplo.test/api/v1/posts?lang=en&offset=-50'), ctx);
  assert.equal((await rBadOff.json()).offset, 0);

  // PATCH upserts brand-new Japanese translation onto existing EN post
  const targetId = createdIds[0];
  const rUpsertJa = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${targetId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ lang: 'ja', title: '日本語の追加タイトル', body_html: '<p>新しい翻訳です</p>' }),
    }),
    ctx
  );
  assert.equal(rUpsertJa.status, 200);
  const jJa = await rUpsertJa.json();
  assert.equal(jJa.lang, 'ja');

  const rGetJa = await handleRequest(new Request(`https://cms.vyplo.test/api/v1/posts/${targetId}?lang=ja`), ctx);
  assert.equal(rGetJa.status, 200);
  assert.equal((await rGetJa.json()).data.title, '日本語の追加タイトル');

  // PATCH adding new language without title -> 400
  const rNoTitle = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${targetId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ lang: 'pt', body_html: '<p>Sem titulo</p>' }),
    }),
    ctx
  );
  assert.equal(rNoTitle.status, 400);

  // PATCH on non-existent ID -> 404
  const r404 = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts/999999', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: 'Ghost' }),
    }),
    ctx
  );
  assert.equal(r404.status, 404);

  // MCP vyplo_update_post upserts German translation cleanly
  const rMcpDe = await handleRequest(
    new Request('https://cms.vyplo.test/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'vyplo_update_post', arguments: { id: targetId, lang: 'de', title: 'Deutscher Titel', body_html: '<p>Inhalt</p>' } },
      }),
    }),
    ctx
  );
  const mcpJson = await rMcpDe.json();
  assert.ok(!mcpJson.error, 'MCP update should upsert German translation');
  const rGetDe = await handleRequest(new Request(`https://cms.vyplo.test/api/v1/posts/${targetId}?lang=de`), ctx);
  assert.equal(rGetDe.status, 200);
  assert.equal((await rGetDe.json()).data.title, 'Deutscher Titel');
});

test('7. QA regression guards: primary-lang listTerms, atomic PATCH 400, boolean featured_media_id, MCP post_type & non-string fields', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'en' });

  // 1. Categories listTerms respects primary_author_lang ('en') & shows English description
  const catFd = new FormData();
  catFd.set('taxonomy', 'category');
  catFd.set('name_en', 'Technology');
  catFd.set('name_ar', 'تقنية');
  catFd.set('description_en', 'English tech description');
  const rCatCreate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/create', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: catFd,
    }),
    ctx
  );
  assert.equal(rCatCreate.status, 302);
  const rCats = await handleRequest(
    new Request('https://cms.vyplo.test/admin/categories', { headers: { Cookie: admin.cookie } }),
    ctx
  );
  const catsHtml = await rCats.text();
  assert.ok(catsHtml.includes('Technology'), 'Categories page must show primary_author_lang name');
  assert.ok(catsHtml.includes('English tech description'), 'Categories page must show primary_author_lang description');

  // 2. Boolean featured_media_id rejected with 400 (not coerced to 1)
  await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by) VALUES ('m1.png', 'm1.png', 'png', 'image/png', 'image', 10, ?)",
    [admin.id]
  );
  const rBoolApi = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: 'Bool Test', featured_media_id: true }),
    }),
    ctx
  );
  assert.equal(rBoolApi.status, 400);

  const rBoolAdmin = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ post_type: 'post', featured_media_id: true, translations: { en: { title: 'Bool Admin', body_html: '<p>x</p>' } } }),
    }),
    ctx
  );
  assert.equal(rBoolAdmin.status, 400);

  // 3. Atomic PATCH: invalid lang/missing title returning 400 MUST NOT mutate status
  const rCreate = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ lang: 'en', status: 'published', title: 'Atomic Post', subtitle: { bad: 1 }, body_html: '<p>ok</p>' }),
    }),
    ctx
  );
  assert.equal(rCreate.status, 201, 'Non-string JSON field must not cause 500');
  const postId = (await rCreate.json()).id;

  const rBadPatch = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${postId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ status: 'draft', lang: 'es', body_html: '<p>no title</p>' }),
    }),
    ctx
  );
  assert.equal(rBadPatch.status, 400);
  const postRow = await ctx.db.first('SELECT status FROM content WHERE id = ?', [postId]);
  assert.equal(postRow.status, 'published', 'Failed 400 PATCH must NOT mutate content.status');

  // 4. MCP vyplo_update_page rejects a post ID and rejects unsupported lang
  const rCrossType = await handleRequest(
    new Request('https://cms.vyplo.test/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 8,
        method: 'tools/call',
        params: { name: 'vyplo_update_page', arguments: { id: postId, lang: 'fr', title: 'Wrong Type' } },
      }),
    }),
    ctx
  );
  assert.ok((await rCrossType.json()).error, 'MCP vyplo_update_page must reject a post ID');

  const rBadLangMcp = await handleRequest(
    new Request('https://cms.vyplo.test/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/call',
        params: { name: 'vyplo_update_post', arguments: { id: postId, lang: 'xx', title: 'Bad Lang' } },
      }),
    }),
    ctx
  );
  assert.ok((await rBadLangMcp.json()).error, 'MCP vyplo_update_post must reject unsupported lang');
});

test('8. Lot 4A Rehearsal: legacy 4-lang DB auto-migration (0 data loss), clean category slugs, inline edit, cycle block & dashboard page links', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-mig-'));
  const dataDir = path.join(tmpDir, '.local-data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.cpSync(path.resolve('migrations'), path.join(tmpDir, 'migrations'), { recursive: true });

  // 1. Seed a genuine LEGACY 4-lang SQLite DB (CHECK lang IN ('ar','en','fr','es') & NO parent_id/menu_order/template)
  const dbPath = path.join(dataDir, 'main.sqlite');
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'admin', display_name TEXT NOT NULL, color_scheme TEXT NOT NULL DEFAULT 'emerald', last_login TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE api_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, token_prefix TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, last_used_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE terms (id INTEGER PRIMARY KEY AUTOINCREMENT, taxonomy TEXT NOT NULL CHECK (taxonomy IN ('category', 'tag')), parent_id INTEGER REFERENCES terms(id) ON DELETE SET NULL, post_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE term_translations (id INTEGER PRIMARY KEY AUTOINCREMENT, term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE, lang TEXT NOT NULL CHECK (lang IN ('ar', 'en', 'fr', 'es')), slug TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', UNIQUE (term_id, lang), UNIQUE (lang, slug));
    CREATE TABLE media (id INTEGER PRIMARY KEY AUTOINCREMENT, storage_key TEXT NOT NULL UNIQUE, file_name TEXT NOT NULL, file_type TEXT NOT NULL, mime_type TEXT NOT NULL, media_category TEXT NOT NULL DEFAULT 'other', file_size INTEGER NOT NULL DEFAULT 0, dimensions TEXT NOT NULL DEFAULT '', original_url TEXT NOT NULL DEFAULT '', uploaded_by INTEGER, uploaded_to_id INTEGER, alt_text TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', caption TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', robots_noimageindex INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE content (id INTEGER PRIMARY KEY AUTOINCREMENT, post_type TEXT NOT NULL DEFAULT 'post', status TEXT NOT NULL DEFAULT 'draft', is_pillar INTEGER NOT NULL DEFAULT 0, author_id INTEGER, featured_media_id INTEGER, published_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE content_translations (id INTEGER PRIMARY KEY AUTOINCREMENT, content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE, lang TEXT NOT NULL CHECK (lang IN ('ar', 'en', 'fr', 'es')), slug TEXT NOT NULL, title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', body_html TEXT NOT NULL DEFAULT '', body_text TEXT NOT NULL DEFAULT '', seo_title TEXT NOT NULL DEFAULT '', seo_description TEXT NOT NULL DEFAULT '', focus_keyword TEXT NOT NULL DEFAULT '', robots_index INTEGER NOT NULL DEFAULT 1, robots_follow INTEGER NOT NULL DEFAULT 1, robots_noimageindex INTEGER NOT NULL DEFAULT 0, canonical_url TEXT NOT NULL DEFAULT '', is_auto_translated INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (content_id, lang), UNIQUE (lang, slug));
    CREATE VIRTUAL TABLE content_fts USING fts5(title, subtitle, summary, body_text, content='content_translations', content_rowid='id', tokenize='unicode61');
    CREATE TABLE content_terms (content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE, term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE, PRIMARY KEY (content_id, term_id));
    CREATE TABLE revisions (id INTEGER PRIMARY KEY AUTOINCREMENT, content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE, lang TEXT NOT NULL CHECK (lang IN ('ar', 'en', 'fr', 'es')), title TEXT NOT NULL, body_html TEXT NOT NULL, editor_id INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE menus (id INTEGER PRIMARY KEY AUTOINCREMENT, location TEXT NOT NULL, lang TEXT NOT NULL CHECK (lang IN ('ar', 'en', 'fr', 'es')), items_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (location, lang));
    CREATE TABLE redirects (id INTEGER PRIMARY KEY AUTOINCREMENT, from_path TEXT NOT NULL UNIQUE, to_path TEXT NOT NULL, status_code INTEGER NOT NULL DEFAULT 301, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO settings (key, value_json) VALUES ('site_config', '{"site_name":"Legacy Vyplo","default_lang":"en","admin_lang":"en","primary_author_lang":"en","languages":["en","fr","ar","es","pt","zh","ja","de"]}');
    INSERT INTO content (id, post_type, status) VALUES (1, 'post', 'published'), (2, 'page', 'published');
    INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (1, 'en', 'legacy-post', 'Legacy Preserved Post', '<p>Original text</p>', 'Original text');
    INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (2, 'en', 'about-us', 'About Legacy Page', '<p>Page body</p>', 'Page body');
    INSERT INTO terms (id, taxonomy) VALUES (1, 'category');
    INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (1, 'en', 'legacy-cat', 'Legacy Cat', 'Old desc');
    INSERT INTO revisions (content_id, lang, title, body_html) VALUES (1, 'en', 'Legacy Rev 1', '<p>v1</p>');
  `);
  legacyDb.close();

  // 2. Opening via createNodeContext() triggers migrateNodeDatabase() automatically with ZERO data loss
  const ctx = createNodeContext(tmpDir);
  ctx.siteUrl = 'https://cms.vyplo.test';
  const { admin } = await seedUsers(ctx);

  // Legacy data preserved + FTS5 rebuilt + new content columns exist
  const preservedPost = await ctx.db.first("SELECT title FROM content_translations WHERE content_id = 1 AND lang = 'en'");
  assert.equal(preservedPost?.title, 'Legacy Preserved Post');
  const preservedRev = await ctx.db.first('SELECT title FROM revisions WHERE content_id = 1');
  assert.equal(preservedRev?.title, 'Legacy Rev 1');
  const ftsHit = await ctx.db.first("SELECT rowid FROM content_fts WHERE content_fts MATCH '\"Legacy\"'");
  assert.ok(ftsHit, 'FTS5 index must be rebuilt after content_translations migration');
  const contentCols = (await ctx.db.all('PRAGMA table_info(content)')).map((c) => c.name);
  assert.ok(contentCols.includes('parent_id') && contentCols.includes('menu_order') && contentCols.includes('template'));

  // 3. Creating a category across all 8 languages succeeds with 302 (ZERO 500 CHECK error!) & clean slug
  const fd1 = new FormData();
  fd1.set('taxonomy', 'category');
  fd1.set('name_en', 'Summarize Vyplo');
  fd1.set('slug_en', 'summarize-vyplo');
  fd1.set('description_en', 'Clean category description');
  const rCreate1 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/create', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fd1,
    }),
    ctx
  );
  assert.equal(rCreate1.status, 302, 'Category create on migrated DB must succeed with 302, not 500');
  const createdTrans = await ctx.db.all("SELECT lang, slug, name FROM term_translations WHERE name = 'Summarize Vyplo'");
  assert.equal(createdTrans.length, 8, 'All 8 languages must be inserted for new category');
  const enSlug = createdTrans.find((r) => r.lang === 'en')?.slug;
  assert.equal(enSlug, 'summarize-vyplo', 'Clean slug must NOT append -id when free');

  // 4. Duplicate slug safely disambiguates without 500
  const fdDup = new FormData();
  fdDup.set('taxonomy', 'category');
  fdDup.set('name_en', 'Summarize Vyplo');
  fdDup.set('slug_en', 'summarize-vyplo');
  const rDup = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/create', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdDup,
    }),
    ctx
  );
  assert.equal(rDup.status, 302);
  const allTerms = await ctx.db.all("SELECT id FROM terms WHERE taxonomy = 'category' ORDER BY id ASC");
  assert.equal(allTerms.length, 3); // legacy #1 + #2 + #3

  // 5. Inline edit updates name, slug, parent & description cleanly
  const cat2Id = allTerms[1].id;
  const cat3Id = allTerms[2].id;
  const fdUpd = new FormData();
  fdUpd.set('id', String(cat3Id));
  fdUpd.set('taxonomy', 'category');
  fdUpd.set('name_en', 'Updated Child Cat');
  fdUpd.set('slug_en', 'updated-child-cat');
  fdUpd.set('parent_id', String(cat2Id));
  fdUpd.set('description_en', 'Updated child description');
  const rUpd = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/update', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdUpd,
    }),
    ctx
  );
  assert.equal(rUpd.status, 302);
  const updRow = await ctx.db.first("SELECT t.parent_id, tt.name, tt.slug, tt.description FROM terms t JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = 'en' WHERE t.id = ?", [cat3Id]);
  assert.equal(updRow.parent_id, cat2Id);
  assert.equal(updRow.name, 'Updated Child Cat');
  assert.equal(updRow.slug, 'updated-child-cat');
  assert.equal(updRow.description, 'Updated child description');

  // 6. Circular parent hierarchy (cat2 -> cat3 while cat3 -> cat2, and self-parent) blocked with 400
  const fdCycle = new FormData();
  fdCycle.set('id', String(cat2Id));
  fdCycle.set('name_en', 'Parent Cycle');
  fdCycle.set('parent_id', String(cat3Id));
  const rCycle = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/update', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdCycle,
    }),
    ctx
  );
  assert.equal(rCycle.status, 400, 'Circular parent hierarchy must be rejected with 400');

  // 7. Dashboard Recent Activity links pages to /admin/pages/edit/:id and posts to /admin/posts/edit/:id
  const rDash = await handleRequest(
    new Request('https://cms.vyplo.test/admin', { headers: { Cookie: admin.cookie } }),
    ctx
  );
  const dashHtml = await rDash.text();
  assert.ok(dashHtml.includes('/admin/posts/edit/1'), 'Post must link to /admin/posts/edit/1');
  assert.ok(dashHtml.includes('/admin/pages/edit/2'), 'Page must link to /admin/pages/edit/2');

  // 8. Round 1 QA regression: legacy DB without content_fts & without revisions.editor_id/created_at migrates cleanly
  const minDb = new DatabaseSync(':memory:');
  minDb.exec(`
    CREATE TABLE content (id INTEGER PRIMARY KEY AUTOINCREMENT, post_type TEXT NOT NULL DEFAULT 'post', status TEXT NOT NULL DEFAULT 'draft');
    CREATE TABLE content_translations (id INTEGER PRIMARY KEY AUTOINCREMENT, content_id INTEGER NOT NULL, lang TEXT NOT NULL CHECK (lang IN ('ar','en','fr','es')), slug TEXT NOT NULL, title TEXT NOT NULL);
    CREATE TABLE revisions (id INTEGER PRIMARY KEY AUTOINCREMENT, content_id INTEGER NOT NULL, lang TEXT NOT NULL CHECK (lang IN ('ar','en','fr','es')), title TEXT NOT NULL, body_html TEXT NOT NULL);
    INSERT INTO content (id) VALUES (1);
    INSERT INTO content_translations (content_id, lang, slug, title) VALUES (1, 'en', 'min', 'Minimal');
    INSERT INTO revisions (content_id, lang, title, body_html) VALUES (1, 'en', 'Minimal Rev', '<p>hi</p>');
  `);
  assert.doesNotThrow(() => migrateNodeDatabase(minDb));
  assert.equal(minDb.prepare('SELECT COUNT(*) c FROM revisions').get().c, 1);
  minDb.close();

  // 9. Round 1 QA regression: terms/update on AR site preserves EN slug, custom FR slug & omitted description
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'ar' });
  await ctx.db.run("UPDATE term_translations SET slug = 'custom-fr-slug', name = 'Tech FR' WHERE term_id = ? AND lang = 'fr'", [cat2Id]);
  await ctx.db.run("UPDATE term_translations SET description = 'Keep AR desc' WHERE term_id = ? AND lang = 'ar'", [cat2Id]);
  const fdAr = new FormData();
  fdAr.set('id', String(cat2Id));
  fdAr.set('name_ar', 'أخبار عاجلة');
  fdAr.set('slug_ar', 'أخبار-عاجلة');
  fdAr.set('name_fr', 'Tech FR'); // unchanged name, no slug_fr -> must keep custom-fr-slug
  // Omit description_ar and slug_en -> both must be preserved
  const rArUpd = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/update', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdAr,
    }),
    ctx
  );
  assert.equal(rArUpd.status, 302);
  const enAfter = await ctx.db.first("SELECT slug FROM term_translations WHERE term_id = ? AND lang = 'en'", [cat2Id]);
  const frAfter = await ctx.db.first("SELECT slug FROM term_translations WHERE term_id = ? AND lang = 'fr'", [cat2Id]);
  const arAfter = await ctx.db.first("SELECT description FROM term_translations WHERE term_id = ? AND lang = 'ar'", [cat2Id]);
  assert.equal(enAfter.slug, 'summarize-vyplo', 'EN slug must NOT be corrupted by Arabic slug_ar');
  assert.equal(frAfter.slug, 'custom-fr-slug', 'Unchanged FR name must NOT overwrite custom-fr-slug');
  assert.equal(arAfter.description, 'Keep AR desc', 'Omitted description must NOT be wiped');
});

test('9. Lot 4A SEO Score Engine (0–100, CJK, links) & video-only post save + parseVideoEmbedUrl', async () => {
  // Empty -> 0 / na
  const empty = computeSeoScore({});
  assert.equal(empty.score, 0);
  assert.equal(empty.grade, 'na');

  // Full 100/100 score (genuine 20/20 Rank Math + Yoast hybrid article)
  const fillerPara = `<p>${Array(20).fill('modern lightweight architecture performance').join(' ')}</p>`;
  const longBody = [
    '<nav class="vp-toc"><ul><li><a href="#arch">Architecture</a></li></ul></nav>',
    '<p>Vyplo is a fast zero-dependency edge CMS built for Cloudflare Workers and Node.js developers.</p>',
    '<h2 id="arch">Vyplo Architecture</h2>',
    '<figure><img src="/media/vyplo.png" alt="Vyplo edge CMS diagram"></figure>',
    '<p>Deploy Vyplo in seconds with <a href="/en/docs">Docs</a> and learn web standards on <a href="https://example.org">Ref</a>.</p>',
    '<p>Another quick note on Vyplo performance at the edge.</p>',
    ...Array(8).fill(fillerPara),
  ].join('');
  const full = computeSeoScore({
    title: 'Vyplo Edge CMS Complete Guide',
    slug: 'vyplo-edge-cms-guide',
    bodyHtml: longBody,
    seoTitle: 'Vyplo Edge CMS Complete Guide (2026)',
    seoDescription: 'Learn how Vyplo runs zero-dependency edge CMS workloads on Cloudflare Workers and Node.js 22+ with native MCP.',
    focusKeyword: 'vyplo',
    hasFeaturedMedia: true,
    lang: 'en',
  });
  assert.equal(full.score, 100);
  assert.equal(full.grade, 'good');
  assert.equal(full.internalLinks, 1);
  assert.equal(full.externalLinks, 1);
  assert.equal(full.headingCount, 1);

  // Yoast-style smart keyphrase matching: function words ("a", "is") & singular/plural ("description" vs "Descriptions")
  const yoastRes = computeSeoScore({
    title: 'Is a Pinterest Business Account Free? Business vs Personal Account',
    slug: 'pinterest-business-vs-personal-account',
    seoTitle: 'Is a Pinterest Business Account Free? Best Guide (2026)',
    seoDescription: 'Yes, a Pinterest business account is free to sign up for and includes analytics.',
    focusKeyword: 'is pinterest business account free',
    bodyHtml: '<p>Yes, a Pinterest business account is free for bloggers.</p><h2>Is a Pinterest business account free?</h2><p>Creating a Pinterest business account costs nothing.</p>',
    hasFeaturedMedia: true,
    lang: 'en',
  });
  assert.equal(yoastRes.categories.basic.checks.find((c) => c.id === 'kw_in_title')?.ok, true, 'Function word "a" must not break kw_in_title');
  assert.equal(yoastRes.categories.basic.checks.find((c) => c.id === 'kw_in_slug')?.ok, true, 'Short SEO slug must pass Yoast token match');
  assert.equal(yoastRes.categories.basic.checks.find((c) => c.id === 'kw_in_intro')?.ok, true, 'Function word must not break kw_in_intro');
  assert.equal(yoastRes.categories.additional.checks.find((c) => c.id === 'kw_in_headings')?.ok, true, 'Heading match must ignore function words');

  const pluralRes = computeSeoScore({
    title: 'Pinterest Pin Descriptions: A Simple Formula With Examples',
    slug: 'pinterest-pin-descriptions',
    seoTitle: 'Pinterest Pin Descriptions: A Simple Formula With Examples',
    seoDescription: 'Write better Pinterest pin descriptions using these clear examples.',
    focusKeyword: 'pinterest pin description examples',
    bodyHtml: '<p>Great Pinterest pin descriptions use clear examples to drive clicks.</p>',
    hasFeaturedMedia: true,
    lang: 'en',
  });
  assert.equal(pluralRes.categories.basic.checks.find((c) => c.id === 'kw_in_title')?.ok, true, 'Singular/plural stem ("description" vs "Descriptions") must pass');
  assert.equal(pluralRes.categories.basic.checks.find((c) => c.id === 'kw_in_desc')?.ok, true, 'Singular/plural stem must pass in meta description');

  // CJK word count support (600+ Chinese chars + links + alt)
  const zhRes = computeSeoScore({
    title: '零依赖边缘内容管理系统完整指南',
    slug: 'edge-cms-zh',
    bodyHtml: `<nav class="vp-toc"><ul><li>架构</li></ul></nav><h2>边缘架构</h2><img src="/media/zh.png" alt="边缘架构图"><p>${'边缘计算内容管理系统架构性能分析指南'.repeat(70)} <a href="/zh/docs">文档</a> <a href="https://example.org">参考</a></p>`,
    seoTitle: '零依赖边缘内容管理系统完整指南 2026',
    seoDescription: '全面介绍如何在 Cloudflare Workers 与 Node.js 上部署零依赖边缘内容管理系统并集成人工智能工作流与多语言支持。',
    focusKeyword: '边缘',
    hasFeaturedMedia: true,
    lang: 'zh',
  });
  assert.ok(zhRes.wordCount >= 600, `Expected CJK wordCount >= 600, got ${zhRes.wordCount}`);
  assert.ok(zhRes.score >= 80, `Expected high CJK SEO score, got ${zhRes.score}`);

  // Video URL parser (including trailing slashes & non-www embed URLs)
  assert.equal(parseVideoEmbedUrl('https://youtu.be/dQw4w9WgXcQ/'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(parseVideoEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(parseVideoEmbedUrl('https://youtube.com/shorts/dQw4w9WgXcQ/'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(parseVideoEmbedUrl('https://vimeo.com/123456789/'), 'https://player.vimeo.com/video/123456789');
  assert.equal(parseVideoEmbedUrl('https://evil.example/embed/dQw4w9WgXcQ'), null);
  assert.equal(parseVideoEmbedUrl('javascript:alert(1)'), null);

  // Whitespace-only alt="   " must NOT pass media_alt check
  const wsAlt = computeSeoScore({ title: 'Test Alt', bodyHtml: '<img src="/a.png" alt="   ">', hasFeaturedMedia: false });
  assert.equal(wsAlt.checks.find((c) => c.id === 'media_alt')?.ok, false);

  // Media/video-only post saves cleanly via Admin content/save
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const rVid = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'Video Demo',
            body_html: '<div class="vp-embed"><iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="Demo"></iframe></div>',
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(rVid.status, 200);
  const savedVid = await ctx.db.first("SELECT body_html FROM content_translations WHERE lang = 'en' ORDER BY id DESC LIMIT 1");
  assert.ok(savedVid.body_html.includes('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'));
});

test('10. Lot 4B Posts & Pages List: real categories/tags, SEO Details column, cross-lang search, SEO filter & page hierarchy', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'en' });

  // Create category & tag
  const cFd = new FormData();
  cFd.set('taxonomy', 'category');
  cFd.set('name_en', 'Recipes');
  await handleRequest(new Request('https://cms.vyplo.test/api/admin/terms/create', { method: 'POST', headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: cFd }), ctx);
  const tFd = new FormData();
  tFd.set('taxonomy', 'tag');
  tFd.set('name_en', 'Healthy');
  await handleRequest(new Request('https://cms.vyplo.test/api/admin/terms/create', { method: 'POST', headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: tFd }), ctx);

  const catRow = await ctx.db.first("SELECT id FROM terms WHERE taxonomy = 'category' LIMIT 1");
  const tagRow = await ctx.db.first("SELECT id FROM terms WHERE taxonomy = 'tag' LIMIT 1");

  // Create 100/100 SEO published post with category + tag + media + links + Auto-ToC
  await setSetting(ctx, 'site_config', { enable_toc: true });
  const mIns = await ctx.db.run("INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by) VALUES ('salad.png', 'salad.png', 'png', 'image/png', 'image', 100, ?)", [admin.id]);
  const saladFiller = `<p>${Array(15).fill('fresh garden basil olive oil seasoning').join(' ')}</p>`;
  const longHtml = [
    '<nav class="vp-toc"><ul><li><a href="#prep">Prep</a></li></ul></nav>',
    '<p>This classic tomato salad recipe takes 10 minutes with ripe summer produce.</p>',
    '<h2 id="prep">Fresh Tomato Salad Preparation</h2>',
    '<img src="/media/salad.png" alt="Fresh tomato salad bowl">',
    '<p>Serve tomato salad chilled. Read <a href="/en/about">About</a> and <a href="https://example.org">Source</a>.</p>',
    '<p>Another quick serving tip for tomato salad lovers.</p>',
    ...Array(7).fill(saladFiller),
  ].join('');
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        featured_media_id: mIns.lastRowId,
        term_ids: [catRow.id, tagRow.id],
        translations: {
          en: {
            title: 'Classic Tomato Salad Recipe',
            slug: 'classic-tomato-salad',
            body_html: longHtml,
            seo_title: 'Classic Tomato Salad: Best 10-Min Guide',
            seo_description: 'Discover the classic tomato salad recipe with fresh basil, olive oil, and mozzarella ready in ten minutes.',
            focus_keyword: 'tomato salad',
            robots_index: true,
          },
        },
      }),
    }),
    ctx
  );

  // Create Japanese-only noindex draft post
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        translations: {
          ja: {
            title: '日本語レシピ下書き',
            slug: 'ja-recipe-draft',
            body_html: '<p>短いテキスト</p>',
            robots_index: false,
          },
        },
      }),
    }),
    ctx
  );

  // Verify /admin/posts renders real categories, tags, SEO 100 / 100, No Index badge, hover actions & counts
  const rList = await handleRequest(new Request('https://cms.vyplo.test/admin/posts', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rList.status, 200);
  const html = await rList.text();
  assert.ok(html.includes('Recipes'), 'Posts list must display real category name');
  assert.ok(html.includes('Healthy'), 'Posts list must display real tag name');
  assert.ok(html.includes('100 / 100'), 'Posts list must render live 100 / 100 SEO score');
  assert.ok(html.includes('No Index'), 'Posts list must render No Index badge');
  assert.ok(html.includes('Quick Edit'), 'Posts list must render Quick Edit action');
  assert.ok(html.includes('Duplicate'), 'Posts list must render Duplicate action');
  assert.ok(html.includes('1 int · 1 ext'), 'Posts list must display internal & external link counts');
  assert.ok(html.includes('(2)'), 'All tab must show accurate count (2)');

  // Cross-language search finds Japanese-only post even when primary_author_lang is 'en'
  const rSearchJa = await handleRequest(new Request('https://cms.vyplo.test/admin/posts?q=%E6%97%A5%E6%9C%AC%E8%AA%9E', { headers: { Cookie: admin.cookie } }), ctx);
  const jaHtml = await rSearchJa.text();
  assert.ok(jaHtml.includes('日本語レシピ下書き'));
  assert.ok(!jaHtml.includes('Classic Tomato Salad Recipe'));

  // SEO filter ?seo=noindex returns only the noindex post
  const rNoIdx = await handleRequest(new Request('https://cms.vyplo.test/admin/posts?seo=noindex', { headers: { Cookie: admin.cookie } }), ctx);
  const noIdxHtml = await rNoIdx.text();
  assert.ok(noIdxHtml.includes('日本語レシピ下書き'));
  assert.ok(!noIdxHtml.includes('Classic Tomato Salad Recipe'));

  // Pages hierarchy indentation (Parent -> — Child Page)
  const pParent = await ctx.db.run("INSERT INTO content (post_type, status, template, menu_order, author_id) VALUES ('page', 'published', 'landing', 1, ?)", [admin.id]);
  await ctx.db.run("INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'company', 'Company Root', '<p>Root</p>', 'Root')", [pParent.lastRowId]);
  const pChild = await ctx.db.run("INSERT INTO content (post_type, status, parent_id, template, menu_order, author_id) VALUES ('page', 'published', ?, 'full-width', 2, ?)", [pParent.lastRowId, admin.id]);
  await ctx.db.run("INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'team', 'Team Child', '<p>Team</p>', 'Team')", [pChild.lastRowId]);

  const rPages = await handleRequest(new Request('https://cms.vyplo.test/admin/pages', { headers: { Cookie: admin.cookie } }), ctx);
  const pagesHtml = await rPages.text();
  assert.ok(pagesHtml.includes('— Team Child'), 'Child page must be indented with em-dash');
  assert.ok(pagesHtml.includes('full-width'), 'Page template badge must render');
  assert.ok(pagesHtml.indexOf('Company Root') < pagesHtml.indexOf('— Team Child'), 'Parent page must appear before child page');
});

test('11. Lot 4B Quick Edit, Bulk Edit, 1-Click Duplicate & Revisions Undoable Restore', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  // Create category & initial post (creating revision #1)
  const cFd = new FormData();
  cFd.set('taxonomy', 'category');
  cFd.set('name_en', 'Guides');
  await handleRequest(new Request('https://cms.vyplo.test/api/admin/terms/create', { method: 'POST', headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: cFd }), ctx);
  const cat = await ctx.db.first("SELECT id FROM terms WHERE taxonomy = 'category' LIMIT 1");

  const rSave1 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        translations: { en: { title: 'Version One Title', body_html: '<p>Version one body</p>' } },
      }),
    }),
    ctx
  );
  const postId = (await rSave1.json()).content_id;

  // Update via editor save (creating revision #2)
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: postId,
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'Version Two Title', body_html: '<p>Version two body</p>' } },
      }),
    }),
    ctx
  );

  // 1. Quick Edit updates title, slug, status, date, SEO, canonical, robots_index & categories
  const rQe = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: postId,
        lang: 'en',
        title: 'Quick Edited Title',
        slug: 'quick-edited-slug',
        status: 'scheduled',
        published_at: '2026-12-25T10:30',
        seo_title: 'Quick SEO Title',
        seo_description: 'Quick meta description',
        focus_keyword: 'quick edit',
        canonical_url: 'https://vyplo.dev/en/quick-edited-slug',
        robots_index: false,
        term_ids: [cat.id],
      }),
    }),
    ctx
  );
  assert.equal(rQe.status, 200);
  const qeRow = await ctx.db.first(
    "SELECT c.status, c.published_at, ct.title, ct.slug, ct.seo_title, ct.focus_keyword, ct.canonical_url, ct.robots_index FROM content c JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = 'en' WHERE c.id = ?",
    [postId]
  );
  assert.equal(qeRow.status, 'scheduled');
  assert.equal(qeRow.published_at, '2026-12-25 10:30:00');
  assert.equal(qeRow.title, 'Quick Edited Title');
  assert.equal(qeRow.slug, 'quick-edited-slug');
  assert.equal(qeRow.canonical_url, 'https://vyplo.dev/en/quick-edited-slug');
  assert.equal(qeRow.robots_index, 0);
  assert.equal((await ctx.db.first('SELECT post_count FROM terms WHERE id = ?', [cat.id])).post_count, 1);

  // Invalid calendar date (2026-02-31) rejected with 400
  const rBadDate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postId, lang: 'en', title: 'X', published_at: '2026-02-31T10:00' }),
    }),
    ctx
  );
  assert.equal(rBadDate.status, 400);

  // 2. 1-Click Duplicate clones translations + categories into a new draft with unique slug
  const rDup = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/duplicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: postId }),
    }),
    ctx
  );
  assert.equal(rDup.status, 201);
  const dupId = (await rDup.json()).id;
  assert.notEqual(dupId, postId);
  const dupRow = await ctx.db.first(
    "SELECT c.status, ct.title, ct.slug FROM content c JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = 'en' WHERE c.id = ?",
    [dupId]
  );
  assert.equal(dupRow.status, 'draft');
  assert.ok(dupRow.title.includes('(Copy)'));
  assert.ok(dupRow.slug.includes('copy'));
  assert.equal((await ctx.db.first('SELECT post_count FROM terms WHERE id = ?', [cat.id])).post_count, 2);

  // 3. Bulk Edit updates status + robots_index across multiple posts
  const bFd = new FormData();
  bFd.set('bulk_action', 'bulk_edit');
  bFd.append('ids', String(postId));
  bFd.append('ids', String(dupId));
  bFd.set('bulk_status', 'published');
  bFd.set('bulk_robots_index', '1');
  const rBulk = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/bulk', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: bFd,
    }),
    ctx
  );
  assert.equal(rBulk.status, 302);
  const afterBulk = await ctx.db.all('SELECT status FROM content WHERE id IN (?, ?)', [postId, dupId]);
  assert.ok(afterBulk.every((r) => r.status === 'published'));

  // 4. Revisions list & undoable restore back to Version One
  const rRevs = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/content/revisions?id=${postId}&lang=en`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rRevs.status, 200);
  const revJson = await rRevs.json();
  assert.ok(revJson.revisions.length >= 2);
  const rev1 = revJson.revisions.find((rv) => rv.title === 'Version One Title');
  assert.ok(rev1, 'Revision #1 must be listed');

  const rRestore = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/revisions/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postId, revision_id: rev1.id }),
    }),
    ctx
  );
  assert.equal(rRestore.status, 200);
  const restored = await ctx.db.first("SELECT title, body_html FROM content_translations WHERE content_id = ? AND lang = 'en'", [postId]);
  assert.equal(restored.title, 'Version One Title');
  assert.ok(restored.body_html.includes('Version one body'));
  // Snapshot before restore must exist in revisions
  const revCountAfter = (await ctx.db.first('SELECT COUNT(*) c FROM revisions WHERE content_id = ?', [postId])).c;
  assert.ok(revCountAfter >= 3, 'Restore must snapshot current version first for undo safety');

  // 5. Circular page hierarchy blocked in Quick Edit
  const pg1 = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('page', 'published', ?)", [admin.id]);
  const pg2 = await ctx.db.run("INSERT INTO content (post_type, status, parent_id, author_id) VALUES ('page', 'published', ?, ?)", [pg1.lastRowId, admin.id]);
  const rPgCycle = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: pg1.lastRowId, lang: 'en', title: 'Cycle Page', parent_id: pg2.lastRowId }),
    }),
    ctx
  );
  assert.equal(rPgCycle.status, 400, 'Circular page hierarchy must return 400');

  // 6. Round 1 QA regression: Partial Quick Edit preserves canonical_url & robots flags when omitted
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: postId,
        lang: 'en',
        title: 'Seed Flags',
        canonical_url: '/en/original-canonical',
        robots_index: false,
        robots_follow: false,
        robots_noimageindex: true,
      }),
    }),
    ctx
  );
  const rPartialQe = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postId, lang: 'en', title: 'Updated Title Only' }),
    }),
    ctx
  );
  assert.equal(rPartialQe.status, 200);
  const afterPartial = await ctx.db.first(
    "SELECT title, canonical_url, robots_index, robots_follow, robots_noimageindex FROM content_translations WHERE content_id = ? AND lang = 'en'",
    [postId]
  );
  assert.equal(afterPartial.title, 'Updated Title Only');
  assert.equal(afterPartial.canonical_url, '/en/original-canonical', 'Partial Quick Edit must preserve canonical_url');
  assert.equal(afterPartial.robots_index, 0, 'Partial Quick Edit must preserve robots_index=0');
  assert.equal(afterPartial.robots_follow, 0, 'Partial Quick Edit must preserve robots_follow=0');
  assert.equal(afterPartial.robots_noimageindex, 1, 'Partial Quick Edit must preserve robots_noimageindex=1');
});

test('12. Lot 4C Unified 3-Tab Media Modal, Media Usage Tracking, Magic-Byte Validation & Safe Delete', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'en' });

  // 1. Magic-byte detection unit checks (PNG/JPEG/WebP/PDF allowed; SVG/HTML/JS & non-image when imageOnly rejected)
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
  const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const htmlBytes = new TextEncoder().encode('<!DOCTYPE html><html><script>alert(1)</script></html>');

  assert.equal(sniffSafeMedia(pngBytes, 'application/octet-stream', 'photo.png', { imageOnly: true }).mime, 'image/png');
  assert.equal(sniffSafeMedia(jpgBytes, 'image/jpeg', 'pic.jpg', { imageOnly: true }).mime, 'image/jpeg');
  assert.equal(sniffSafeMedia(webpBytes, 'image/webp', 'pic.webp', { imageOnly: true }).mime, 'image/webp');
  assert.equal(sniffSafeMedia(pdfBytes, 'application/pdf', 'doc.pdf', { imageOnly: false }).mime, 'application/pdf');
  assert.equal(sniffSafeMedia(pdfBytes, 'application/pdf', 'doc.pdf', { imageOnly: true }).error ? true : false, true, 'PDF must fail when imageOnly=true');
  assert.equal(Boolean(sniffSafeMedia(svgBytes, 'image/svg+xml', 'x.svg', { imageOnly: false }).error), true, 'SVG must be blocked');
  assert.equal(Boolean(sniffSafeMedia(svgBytes, 'image/png', 'disguised.png', { imageOnly: true }).error), true, 'SVG disguised as image/png must be blocked');
  assert.equal(Boolean(sniffSafeMedia(htmlBytes, 'text/html', 'evil.html', { imageOnly: false }).error), true, 'HTML must be blocked');

  // 2. Upload two media items (one image attached to a post, one PDF) & verify GET /api/admin/media/list filtering
  const postRes = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'Media Host Post', slug: 'media-host-post', body_html: '<p>Initial body</p>' } },
      }),
    }),
    ctx
  );
  const postId = (await postRes.json()).content_id;

  const fdImg = new FormData();
  fdImg.append('file', new File([pngBytes], 'hero-banner.png', { type: 'image/png' }));
  fdImg.set('uploaded_to_id', String(postId));
  const rUpImg = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/upload', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdImg,
    }),
    ctx
  );
  assert.equal(rUpImg.status, 200);
  const imgUp = await rUpImg.json();
  assert.equal(imgUp.item.uploaded_to_id, postId);
  assert.equal(imgUp.item.media_category, 'image');

  const fdPdf = new FormData();
  fdPdf.append('file', new File([pdfBytes], 'annual-report.pdf', { type: 'application/pdf' }));
  const rUpPdf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/upload', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdPdf,
    }),
    ctx
  );
  assert.equal(rUpPdf.status, 200);

  const rListImg = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/list?type=image&q=hero', { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rListImg.status, 200);
  const listImgJson = await rListImg.json();
  assert.equal(listImgJson.items.length, 1);
  assert.equal(listImgJson.items[0].file_name, 'hero-banner.png');

  // 3. Media Usage Tracking: featured on postId, embedded in body (encoded URL) on a second page -> both detected!
  await ctx.db.run('UPDATE content SET featured_media_id = ? WHERE id = ?', [imgUp.id, postId]);
  const pageRes = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'page',
        status: 'published',
        translations: {
          en: {
            title: 'Gallery Page',
            slug: 'gallery-page',
            body_html: `<figure class="vp-align-center"><img src="/media/${encodeURIComponent(imgUp.storage_key)}" alt="Hero"></figure>`,
          },
        },
      }),
    }),
    ctx
  );
  const pageId = (await pageRes.json()).content_id;

  const rUsage = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/media/usage?id=${imgUp.id}`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rUsage.status, 200);
  const usageJson = await rUsage.json();
  assert.equal(usageJson.usage_count, 2, 'Media must report usage in both featured post and body-embedded page');
  const postUsage = usageJson.items.find((u) => u.id === postId);
  const pageUsage = usageJson.items.find((u) => u.id === pageId);
  assert.equal(postUsage?.usage_type, 'featured');
  assert.equal(pageUsage?.usage_type, 'body');

  // 4. SSR checks: /admin/media renders Drag & Drop + Import from URL + Usage section; /admin/posts/new renders Add Media + 3-tab modal
  const rMediaPage = await handleRequest(new Request('https://cms.vyplo.test/admin/media', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rMediaPage.status, 200);
  const mediaHtml = await rMediaPage.text();
  assert.ok(mediaHtml.includes('id="media-dropzone"'), 'Media library must render Drag & Drop dropzone');
  assert.ok(mediaHtml.includes('id="media-import-url-form"'), 'Media library must render Import from URL form');
  assert.ok(mediaHtml.includes('id="mm-usage-list"'), 'Media modal must render Media Usage Tracking list');

  const rEditor = await handleRequest(new Request('https://cms.vyplo.test/admin/posts/new', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rEditor.status, 200);
  const editorHtml = await rEditor.text();
  assert.ok(editorHtml.includes('id="ed-add-media-btn"'), 'Editor formatbar must render Add Media button');
  assert.ok(editorHtml.includes('data-media-tab="upload"') && editorHtml.includes('data-media-tab="library"') && editorHtml.includes('data-media-tab="url"'), 'Editor modal must render all 3 tabs');

  // 5. Deleting media clears featured_media_id cleanly on referencing post, and deleting missing ID returns 404
  const rDelMissing = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: 999999 }),
    }),
    ctx
  );
  assert.equal(rDelMissing.status, 404, 'Deleting non-existent media ID must return 404');

  // QA Round 1 regression: multilingual post with media ONLY in EN & FR bodies (no featured_media_id) MUST report 'body', never 'featured+body'
  const multiBodyPost = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: { title: 'EN Only Body', slug: 'en-only-body', body_html: `<p><img src="/media/${imgUp.storage_key}" alt="x"></p>` },
          fr: { title: 'FR Only Body', slug: 'fr-only-body', body_html: `<p><img src="/media/${imgUp.storage_key}" alt="y"></p>` },
        },
      }),
    }),
    ctx
  );
  const multiBodyId = (await multiBodyPost.json()).content_id;
  const rMultiUsage = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/media/usage?id=${imgUp.id}`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  const multiUsageJson = await rMultiUsage.json();
  const multiItem = multiUsageJson.items.find((u) => u.id === multiBodyId);
  assert.equal(multiItem?.usage_type, 'body', 'Multilingual body-only post must NOT be misclassified as featured+body');

  // QA Round 1 regression: genuine MP4/WebM/Ogg/WAV/MP3 magic bytes pass even when served as application/octet-stream
  const mp4Bytes = new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0, 0, 0, 0]);
  const webmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
  const oggBytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2, 0, 0]);
  const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
  const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0]);
  assert.equal(sniffSafeMedia(mp4Bytes, 'application/octet-stream', 'clip.mp4', { imageOnly: false }).mime, 'video/mp4');
  assert.equal(sniffSafeMedia(webmBytes, 'application/octet-stream', 'clip.webm', { imageOnly: false }).mime, 'video/webm');
  assert.equal(sniffSafeMedia(oggBytes, 'application/octet-stream', 'sound.ogg', { imageOnly: false }).mime, 'audio/ogg');
  assert.equal(sniffSafeMedia(wavBytes, 'application/octet-stream', 'sound.wav', { imageOnly: false }).mime, 'audio/wav');
  assert.equal(sniffSafeMedia(mp3Bytes, 'application/octet-stream', 'track.mp3', { imageOnly: false }).mime, 'audio/mpeg');

  const rDel = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: imgUp.id }),
    }),
    ctx
  );
  assert.equal(rDel.status, 200);
  const postAfterDel = await ctx.db.first('SELECT featured_media_id FROM content WHERE id = ?', [postId]);
  assert.equal(postAfterDel.featured_media_id, null, 'Deleting media must clear featured_media_id');
});

test('13. Lot 4D Gutenberg Pro Editor: SSR UI, Autosave (no revision spam), Page Attributes, Canonical URL & Block Survival', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'en' });

  // 1. SSR check on /admin/posts/new & /admin/pages/new
  const rNewPost = await handleRequest(new Request('https://cms.vyplo.test/admin/posts/new', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rNewPost.status, 200);
  const postHtml = await rNewPost.text();
  for (const token of [
    'id="g-toggle-outline"',
    'id="g-toggle-fullscreen"',
    'id="ed-autosave-pill"',
    'data-viewport="tablet"',
    'data-viewport="mobile"',
    'id="g-block-search"',
    'data-inserter-tab="patterns"',
    'data-inserter-tab="media"',
    'id="g-outline-drawer"',
    'id="g-block-toolbar"',
    'id="g-slash-menu"',
    'id="seo-serp-preview"',
    'data-insp-tab="revisions"',
    'name="published_at"',
    'name="canonical_url_en"',
  ]) {
    assert.ok(postHtml.includes(token), `Post editor must include ${token}`);
  }

  const rNewPage = await handleRequest(new Request('https://cms.vyplo.test/admin/pages/new', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rNewPage.status, 200);
  const pageHtml = await rNewPage.text();
  assert.ok(pageHtml.includes('name="parent_id"') && pageHtml.includes('name="menu_order"') && pageHtml.includes('name="template"'), 'Page editor must render Page Attributes');
  assert.ok(pageHtml.includes('Parent Page') && pageHtml.includes('— None (Top Level) —') && pageHtml.includes('Menu Order'), 'Page Attributes labels must be resolved in DICT.en (no raw keys)');

  // 2. Autosave on brand-new post forces draft status & creates 0 revisions
  const rAuto = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published', // autosave on brand-new post MUST force draft
        autosave: true,
        translations: { en: { title: 'Autosaved Draft Post', body_html: '<p>Drafting...</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rAuto.status, 200);
  const autoJson = await rAuto.json();
  assert.equal(autoJson.autosave, true);
  const savedAutoRow = await ctx.db.first('SELECT status FROM content WHERE id = ?', [autoJson.content_id]);
  assert.equal(savedAutoRow.status, 'draft', 'New post autosave must stay draft');
  const revCountAuto = (await ctx.db.first('SELECT COUNT(*) c FROM revisions WHERE content_id = ?', [autoJson.content_id])).c;
  assert.equal(revCountAuto, 0, 'Autosave must not spam revisions table');

  // 3. Explicit save persists scheduled status, published_at, canonical_url, all Gutenberg Pro block classes & creates 1 revision
  const richBlocksHtml = [
    '<div class="vp-cover"><h2>Hero Headline</h2><p><a class="vp-btn" href="https://example.com" target="_blank" rel="noopener noreferrer">CTA</a></p></div>',
    '<div class="vp-cols-2"><div class="vp-callout"><h3>Col 1</h3><p>Alpha</p></div><div class="vp-callout"><h3>Col 2</h3><p>Beta</p></div></div>',
    '<div class="vp-cols-3"><div><p>A</p></div><div><p>B</p></div><div><p>C</p></div></div>',
    '<div class="vp-media-text"><div><p>Visual</p></div><div><p>Copy</p></div></div>',
    '<div class="vp-gallery"><figure><figcaption>Pic 1</figcaption></figure></div>',
    '<div class="vp-spacer"></div>',
    '<details><summary>FAQ</summary><p>Answer</p></details>',
    '<ol><li>One</li><li>Two</li></ol>',
  ].join('');

  const rSave = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: autoJson.content_id,
        post_type: 'post',
        status: 'scheduled',
        published_at: '2027-06-15T09:30',
        autosave: false,
        translations: {
          en: {
            title: 'Scheduled Pro Article',
            body_html: richBlocksHtml,
            canonical_url: '/en/post/canonical-pro',
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(rSave.status, 200);
  const cAfter = await ctx.db.first('SELECT status, published_at FROM content WHERE id = ?', [autoJson.content_id]);
  assert.equal(cAfter.status, 'scheduled');
  assert.equal(cAfter.published_at, '2027-06-15 09:30:00');
  const trAfter = await ctx.db.first("SELECT body_html, canonical_url FROM content_translations WHERE content_id = ? AND lang = 'en'", [autoJson.content_id]);
  assert.equal(trAfter.canonical_url, '/en/post/canonical-pro');
  for (const cls of ['vp-cover', 'vp-btn', 'vp-cols-2', 'vp-cols-3', 'vp-callout', 'vp-media-text', 'vp-gallery', 'vp-spacer']) {
    assert.ok(trAfter.body_html.includes(cls), `Block class ${cls} must survive sanitizeHtml()`);
  }
  const revCountSaved = (await ctx.db.first('SELECT COUNT(*) c FROM revisions WHERE content_id = ?', [autoJson.content_id])).c;
  assert.equal(revCountSaved, 1, 'Explicit save must create 1 revision');

  // 4. Page save persists parent_id, menu_order & template
  const rParentPg = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'page',
        status: 'published',
        template: 'landing',
        menu_order: 2,
        translations: { en: { title: 'Parent Landing Page', body_html: '<p>Parent</p>' } },
      }),
    }),
    ctx
  );
  const parentPgId = (await rParentPg.json()).content_id;
  const rChildPg = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'page',
        status: 'published',
        parent_id: parentPgId,
        menu_order: 5,
        template: 'full-width',
        translations: { en: { title: 'Child Full Page', body_html: '<p>Child</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rChildPg.status, 200);
  const childPgId = (await rChildPg.json()).content_id;
  const childRow = await ctx.db.first('SELECT parent_id, menu_order, template FROM content WHERE id = ?', [childPgId]);
  assert.equal(childRow.parent_id, parentPgId);
  assert.equal(childRow.menu_order, 5);
  assert.equal(childRow.template, 'full-width');

  // 5. QA Round 1 regressions:
  // 5a. Clearing published_at when moving scheduled -> draft sets published_at = NULL
  const rClearDate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: autoJson.content_id,
        post_type: 'post',
        status: 'draft',
        published_at: '',
        translations: { en: { title: 'Back To Draft', body_html: '<p>Draft</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rClearDate.status, 200);
  const clearedRow = await ctx.db.first('SELECT status, published_at FROM content WHERE id = ?', [autoJson.content_id]);
  assert.equal(clearedRow.status, 'draft');
  assert.equal(clearedRow.published_at, null, 'Clearing published_at on draft must set NULL');

  // 5b. Autosave on an existing draft with status='published' MUST NOT auto-publish it, and autosave on a published post MUST NOT unpublish it!
  const rAutoDraft = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: autoJson.content_id,
        post_type: 'post',
        status: 'published',
        autosave: true,
        translations: { en: { title: 'Still Draft', body_html: '<p>Draft edit</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rAutoDraft.status, 200);
  assert.equal((await ctx.db.first('SELECT status FROM content WHERE id = ?', [autoJson.content_id])).status, 'draft', 'Autosave must NOT auto-publish an existing draft');

  await ctx.db.run("UPDATE content SET status = 'published' WHERE id = ?", [autoJson.content_id]);
  const rAutoPub = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: autoJson.content_id,
        post_type: 'post',
        autosave: true,
        translations: { en: { title: 'Still Published', body_html: '<p>Live edit</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rAutoPub.status, 200);
  assert.equal((await ctx.db.first('SELECT status FROM content WHERE id = ?', [autoJson.content_id])).status, 'published', 'Autosave must NEVER downgrade a live published post to draft');

  // 5c. Opening a post via /admin/pages/edit/:id redirects canonically to /admin/posts/edit/:id
  const rMismatch = await handleRequest(
    new Request(`https://cms.vyplo.test/admin/pages/edit/${autoJson.content_id}`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rMismatch.status, 302);
  assert.equal(rMismatch.headers.get('Location'), `/admin/posts/edit/${autoJson.content_id}`);
});

test('14. Lot 4E Editorial Calendar, Redirects Pro ([param]/[...rest]), 404 Tracker, Auto-301 & Reusable Sections', async () => {
  // 1. Legacy redirects table (301/302 only) auto-migrates cleanly preserving existing rows
  const legDb = new DatabaseSync(':memory:');
  legDb.exec(`
    CREATE TABLE redirects (id INTEGER PRIMARY KEY AUTOINCREMENT, from_path TEXT NOT NULL UNIQUE, to_path TEXT NOT NULL, status_code INTEGER NOT NULL DEFAULT 301 CHECK (status_code IN (301, 302)), created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO redirects (from_path, to_path, status_code) VALUES ('/legacy-old', '/en/new', 301);
  `);
  assert.doesNotThrow(() => migrateNodeDatabase(legDb));
  const kept = legDb.prepare("SELECT from_path, to_path, status_code, enabled, match_type FROM redirects WHERE from_path = '/legacy-old'").get();
  assert.equal(kept.to_path, '/en/new');
  assert.equal(kept.enabled, 1);
  assert.equal(kept.match_type, 'exact');
  assert.doesNotThrow(() => legDb.prepare("INSERT INTO redirects (from_path, to_path, status_code) VALUES ('/v308', '/en/v308', 308)").run());
  assert.equal(legDb.prepare('SELECT COUNT(*) c FROM sections').get().c, 2, 'Starter theme sections must be seeded');
  legDb.close();

  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'en' });

  // 2. Editorial Calendar (Month + Agenda) & Reschedule
  const pubPost = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'scheduled',
        published_at: '2026-12-10T14:00',
        translations: { en: { title: 'December Launch Post', slug: 'dec-launch', body_html: '<p>Launch!</p>' } },
      }),
    }),
    ctx
  );
  const postId = (await pubPost.json()).content_id;

  const rCalMonth = await handleRequest(new Request('https://cms.vyplo.test/admin/calendar?view=month&month=2026-12', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rCalMonth.status, 200);
  const calMonthHtml = await rCalMonth.text();
  assert.ok(calMonthHtml.includes('December Launch Post') && calMonthHtml.includes('December 2026'));

  const rCalAgenda = await handleRequest(new Request('https://cms.vyplo.test/admin/calendar?view=agenda&month=2026-12', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rCalAgenda.status, 200);
  assert.ok((await rCalAgenda.text()).includes('December Launch Post'));

  const rResched = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/calendar/reschedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postId, published_at: '2026-12-20T09:15', status: 'published' }),
    }),
    ctx
  );
  assert.equal(rResched.status, 200);
  const reschedRow = await ctx.db.first('SELECT status, published_at FROM content WHERE id = ?', [postId]);
  assert.equal(reschedRow.status, 'published');
  assert.equal(reschedRow.published_at, '2026-12-20 09:15:00');

  // 3. Redirects Pro: exact 308, [param], [...rest], hit counting, toggle disable & 404 tracking
  const rPat = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ from_path: '/blog/[slug]', to_path: '/en/[slug]', status_code: 301, group_name: 'blog' }),
    }),
    ctx
  );
  assert.equal(rPat.status, 201);
  const patId = (await rPat.json()).redirect.id;

  const rRest = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ from_path: '/archive/[...rest]', to_path: '/en/[...rest]', status_code: 308, group_name: 'archive' }),
    }),
    ctx
  );
  assert.equal(rRest.status, 201);

  const rHitPat = await handleRequest(new Request('https://cms.vyplo.test/blog/dec-launch'), ctx);
  assert.equal(rHitPat.status, 301);
  assert.equal(rHitPat.headers.get('Location'), '/en/dec-launch');
  assert.equal((await ctx.db.first('SELECT hit_count FROM redirects WHERE id = ?', [patId])).hit_count, 1);

  const rHitRest = await handleRequest(new Request('https://cms.vyplo.test/archive/2025/spring-notes'), ctx);
  assert.equal(rHitRest.status, 308);
  assert.equal(rHitRest.headers.get('Location'), '/en/2025/spring-notes');

  // Toggle disable -> /blog/dec-launch now returns 404 and logs to not_found_logs
  const rTog = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: patId }),
    }),
    ctx
  );
  assert.equal(rTog.status, 200);
  const rDisabled = await handleRequest(new Request('https://cms.vyplo.test/blog/dec-launch', { headers: { Referer: 'https://ref.example/page' } }), ctx);
  assert.equal(rDisabled.status, 404);
  await handleRequest(new Request('https://cms.vyplo.test/blog/dec-launch'), ctx);
  const nfRow = await ctx.db.first("SELECT hit_count, last_referrer FROM not_found_logs WHERE path = '/blog/dec-launch'");
  assert.equal(nfRow.hit_count, 2);
  assert.equal(nfRow.last_referrer, 'https://ref.example/page');

  // Creating exact redirect for logged 404 clears it from not_found_logs
  const rFix404 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ from_path: '/blog/dec-launch', to_path: '/en/dec-launch', status_code: 301, group_name: '404-fix' }),
    }),
    ctx
  );
  assert.equal(rFix404.status, 201);
  assert.equal(await ctx.db.first("SELECT id FROM not_found_logs WHERE path = '/blog/dec-launch'"), null);

  // 4. Auto-301 on published slug change (save + quick-edit) and no ping-pong loop on revert
  const rRename = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: postId,
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'December Launch Post', slug: 'dec-launch-v2', body_html: '<p>Launch v2!</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rRename.status, 200);
  const rAuto301 = await handleRequest(new Request('https://cms.vyplo.test/en/dec-launch'), ctx);
  assert.equal(rAuto301.status, 301, 'Old published slug must auto-redirect 301 to new slug');
  assert.equal(rAuto301.headers.get('Location'), '/en/dec-launch-v2');

  // 5. Reusable Sections CRUD + list + Admin SSR views
  const rSecCreate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/sections/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        name: 'Promo Banner',
        description: 'Reusable product promo banner',
        tags: 'promo, cta',
        body_html: '<div class="vp-callout"><h3>Try Vyplo</h3></div>',
      }),
    }),
    ctx
  );
  assert.equal(rSecCreate.status, 201);
  const secId = (await rSecCreate.json()).section.id;

  const rSecList = await handleRequest(new Request('https://cms.vyplo.test/api/admin/sections/list', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rSecList.status, 200);
  const secListJson = await rSecList.json();
  assert.ok(secListJson.items.some((s) => s.slug === 'promo-banner' && s.tags.includes('promo')));

  const rRedirPage = await handleRequest(new Request('https://cms.vyplo.test/admin/redirects', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rRedirPage.status, 200);
  assert.ok((await rRedirPage.text()).includes('/en/dec-launch-v2'));

  const rSecPage = await handleRequest(new Request('https://cms.vyplo.test/admin/sections', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rSecPage.status, 200);
  assert.ok((await rSecPage.text()).includes('Promo Banner'));

  const rSecDel = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/sections/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: secId }),
    }),
    ctx
  );
  assert.equal(rSecDel.status, 200);

  // 6. Round 1 QA regressions:
  // 6a. Non-ASCII Arabic Auto-301 & manual Unicode destination return valid ASCII Location (zero ByteString TypeError / 500)
  const arPostRes = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: { ar: { title: 'مقال قديم', slug: 'مقال-قديم', body_html: '<p>محتوى</p>' } },
      }),
    }),
    ctx
  );
  const arPostId = (await arPostRes.json()).content_id;
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: arPostId,
        post_type: 'post',
        status: 'published',
        translations: { ar: { title: 'مقال جديد', slug: 'مقال-جديد', body_html: '<p>محتوى محدث</p>' } },
      }),
    }),
    ctx
  );
  const rArAuto = await handleRequest(new Request(`https://cms.vyplo.test/ar/${encodeURIComponent('مقال-قديم')}`), ctx);
  assert.equal(rArAuto.status, 301, 'Arabic Auto-301 must match percent-encoded request');
  assert.equal(rArAuto.headers.get('Location'), `/ar/${encodeURIComponent('مقال-جديد')}`);

  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ from_path: '/go-ar', to_path: '/ar/مقال-جديد', status_code: 301 }),
    }),
    ctx
  );
  const rGoAr = await handleRequest(new Request('https://cms.vyplo.test/go-ar'), ctx);
  assert.equal(rGoAr.status, 301, 'Manual Unicode destination must NOT throw ByteString TypeError');
  assert.equal(rGoAr.headers.get('Location'), `/ar/${encodeURIComponent('مقال-جديد')}`);

  // 6b. Trailing-slash self-redirect loop rejected with 400
  const rTrailLoop = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ from_path: '/old', to_path: '/old/', status_code: 301 }),
    }),
    ctx
  );
  assert.equal(rTrailLoop.status, 400, 'Trailing-slash self-redirect loop must return 400');

  // 6c. Section edit slug collision auto-resolves cleanly without 500 UNIQUE crash
  const s1 = await (await handleRequest(new Request('https://cms.vyplo.test/api/admin/sections/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: JSON.stringify({ name: 'Promo', slug: 'promo', body_html: '<p>1</p>' }) }), ctx)).json();
  const s2 = await (await handleRequest(new Request('https://cms.vyplo.test/api/admin/sections/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: JSON.stringify({ name: 'Other', slug: 'other', body_html: '<p>2</p>' }) }), ctx)).json();
  await handleRequest(new Request('https://cms.vyplo.test/api/admin/sections/save', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: JSON.stringify({ name: 'Promo 2', slug: 'promo-2', body_html: '<p>3</p>' }) }), ctx);
  const rEditCollide = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/sections/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: s2.section.id, name: 'Other', slug: s1.section.slug, body_html: '<p>2b</p>' }),
    }),
    ctx
  );
  assert.equal(rEditCollide.status, 200, 'Editing section onto colliding slug must disambiguate cleanly without 500');
  assert.equal((await rEditCollide.json()).section.slug, 'promo-3');
});

test('15. Lot 4F Community & Layout: Migration, Menus, Drag-Drop Widgets, Bylines, Comments Moderation, Users Slide-Over & Settings Hub', async () => {
  // 1. Legacy DB migration adds users.is_active, widget_areas, bylines & comments idempotently
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-legacy-4f-'));
  const legacyDataDir = path.join(legacyDir, '.local-data');
  fs.mkdirSync(legacyDataDir, { recursive: true });
  fs.cpSync(path.resolve('migrations'), path.join(legacyDir, 'migrations'), { recursive: true });
  const legacyDbPath = path.join(legacyDataDir, 'main.sqlite');
  const rawDb = new DatabaseSync(legacyDbPath);
  rawDb.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, email TEXT UNIQUE, password_hash TEXT, display_name TEXT, role TEXT DEFAULT 'author', color_scheme TEXT DEFAULT 'emerald');
    INSERT INTO users (username, email, password_hash, display_name, role) VALUES ('boss', 'boss@example.com', 'h', 'Boss', 'admin');
  `);
  rawDb.close();
  const migCtx = createNodeContext(legacyDir);
  const migUser = await migCtx.db.first('SELECT is_active FROM users WHERE username = ?', ['boss']);
  assert.equal(migUser.is_active, 1, 'Migrated users.is_active must default to 1');
  const seededAreas = await migCtx.db.all('SELECT slug FROM widget_areas ORDER BY slug');
  assert.ok(seededAreas.some((a) => a.slug === 'footer') && seededAreas.some((a) => a.slug === 'sidebar'));
  const seededBylines = await migCtx.db.all('SELECT slug FROM bylines ORDER BY slug');
  assert.ok(seededBylines.some((b) => b.slug === 'guest-contributor') && seededBylines.some((b) => b.slug === 'vyplo-editorial'));

  // 2. Main isolated CMS test
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'en' });

  // 2a. Menus Builder save + GET /admin/menus
  const rMenuSave = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/menus/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        location: 'primary',
        lang: 'en',
        items: [
          { label: 'Home', url: '/en', target: '' },
          { label: 'Docs', url: 'https://vyplo.dev/docs', target: '_blank' },
        ],
      }),
    }),
    ctx
  );
  assert.equal(rMenuSave.status, 200);
  const rMenuView = await handleRequest(new Request('https://cms.vyplo.test/admin/menus?location=primary&lang=en', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rMenuView.status, 200);
  const menuHtml = await rMenuView.text();
  assert.ok(menuHtml.includes('Docs') && menuHtml.includes('menu-builder-root'));

  // 2b. Widgets Area create, save widgets, view & delete
  const rAreaCreate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/widgets/area/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ name: 'Post Footer', description: 'Below single articles' }),
    }),
    ctx
  );
  assert.equal(rAreaCreate.status, 201);
  const newAreaId = (await rAreaCreate.json()).area.id;

  const rWidSave = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/widgets/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        area_id: newAreaId,
        widgets: [
          { type: 'content', title: 'About Box', content: '<p>Hello Vyplo</p>' },
          { type: 'recent_posts', title: 'Latest', limit: 3 },
        ],
      }),
    }),
    ctx
  );
  assert.equal(rWidSave.status, 200);
  const rWidView = await handleRequest(new Request('https://cms.vyplo.test/admin/widgets', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rWidView.status, 200);
  assert.ok((await rWidView.text()).includes('Post Footer'));

  const rAreaDel = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/widgets/area/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: newAreaId }),
    }),
    ctx
  );
  assert.equal(rAreaDel.status, 200);
  const rAreaDel404 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/widgets/area/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: newAreaId }),
    }),
    ctx
  );
  assert.equal(rAreaDel404.status, 404);

  // 2c. Bylines CRUD + edit slug collision auto-disambiguation
  const rByl1 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/bylines/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ name: 'Jane Writer', slug: 'jane-writer', byline_type: 'guest', website: 'https://jane.example' }),
    }),
    ctx
  );
  assert.equal(rByl1.status, 201);
  const byl1Id = (await rByl1.json()).byline.id;

  const rByl2 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/bylines/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ name: 'Team Desk', slug: 'team-desk', byline_type: 'linked', user_id: admin.id }),
    }),
    ctx
  );
  assert.equal(rByl2.status, 201);
  const byl2Id = (await rByl2.json()).byline.id;

  const rBylCollide = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/bylines/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: byl2Id, name: 'Team Desk', slug: 'jane-writer', byline_type: 'unlinked' }),
    }),
    ctx
  );
  assert.equal(rBylCollide.status, 200);
  assert.equal((await rBylCollide.json()).byline.slug, 'jane-writer-2');

  const rBylView = await handleRequest(new Request('https://cms.vyplo.test/admin/bylines', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rBylView.status, 200);
  assert.ok((await rBylView.text()).includes('Jane Writer'));

  const rBylDel = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/bylines/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: byl1Id }),
    }),
    ctx
  );
  assert.equal(rBylDel.status, 200);

  // 2d. Public Comments -> Pending -> Admin Approve -> Visible without email/IP -> Spam/Trash/Delete
  const postRes = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'Commented Post', slug: 'commented-post', body_html: '<p>Discuss below</p>' } },
      }),
    }),
    ctx
  );
  const postId = (await postRes.json()).content_id;

  const rComPost = await handleRequest(
    new Request('https://cms.vyplo.test/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.10' },
      body: JSON.stringify({
        content_id: postId,
        author_name: 'Reader Alice',
        author_email: 'alice@private.example',
        author_url: 'https://alice.example',
        body: 'Great article about Vyplo!',
      }),
    }),
    ctx
  );
  assert.equal(rComPost.status, 201);
  const comJson = await rComPost.json();
  assert.equal(comJson.status, 'pending');
  const commentId = comJson.id;

  // Before approval, public GET /api/comments returns 0 items
  const rComPub1 = await handleRequest(new Request(`https://cms.vyplo.test/api/comments?content_id=${postId}`), ctx);
  assert.equal(rComPub1.status, 200);
  assert.equal((await rComPub1.json()).items.length, 0);

  // Admin comments screen renders pending comment
  const rComAdmin = await handleRequest(new Request('https://cms.vyplo.test/admin/comments?status=pending', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rComAdmin.status, 200);
  assert.ok((await rComAdmin.text()).includes('Reader Alice'));

  // Admin approves comment
  const rComApprove = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/comments/moderate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: commentId, action: 'approve' }),
    }),
    ctx
  );
  assert.equal(rComApprove.status, 200);

  // Now public GET /api/comments returns approved comment with zero email/IP disclosure
  const rComPub2 = await handleRequest(new Request(`https://cms.vyplo.test/api/comments?content_id=${postId}`), ctx);
  const pubItems = (await rComPub2.json()).items;
  assert.equal(pubItems.length, 1);
  assert.equal(pubItems[0].author_name, 'Reader Alice');
  assert.equal(pubItems[0].author_email, undefined, 'Public comment API must NOT expose author_email');
  assert.equal(pubItems[0].ip_hash, undefined, 'Public comment API must NOT expose ip_hash');

  // Trash -> Delete -> 404
  const rComDel = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/comments/moderate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: commentId, action: 'delete' }),
    }),
    ctx
  );
  assert.equal(rComDel.status, 200);

  // 2e. Users Slide-Over Pro update/toggle & Settings Hub + Social Links
  const rUsersView = await handleRequest(new Request('https://cms.vyplo.test/admin/users', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rUsersView.status, 200);
  assert.ok((await rUsersView.text()).includes('user-drawer-backdrop'));

  const rUsrUpd = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: author1.id, display_name: 'Author One Pro', email: 'author1-pro@vyplo.test', role: 'editor' }),
    }),
    ctx
  );
  assert.equal(rUsrUpd.status, 200);
  const updUsr = await ctx.db.first('SELECT display_name, role FROM users WHERE id = ?', [author1.id]);
  assert.equal(updUsr.display_name, 'Author One Pro');
  assert.equal(updUsr.role, 'editor');

  const rUsrTog = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: author1.id }),
    }),
    ctx
  );
  assert.equal(rUsrTog.status, 200);
  assert.equal((await rUsrTog.json()).is_active, 0);

  // Settings Hub (default tab=hub) & Social Links save
  const rHub = await handleRequest(new Request('https://cms.vyplo.test/admin/settings', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rHub.status, 200);
  assert.ok((await rHub.text()).includes('settings-hub-card'));

  const socFd = new FormData();
  socFd.set('tab', 'social');
  socFd.set('social_github', 'https://github.com/vyplocms');
  socFd.set('social_twitter', 'https://x.com/vyplocms');
  const rSoc = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/settings/save', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: socFd,
    }),
    ctx
  );
  assert.equal(rSoc.status, 302);
  const cfgRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
  const cfgObj = JSON.parse(cfgRow.value_json);
  assert.equal(cfgObj.social_links.github, 'https://github.com/vyplocms');

  // 2f. Round 1 QA regressions:
  // (a) Demoting an already-disabled admin succeeds cleanly when 1 other active admin exists
  const adm2Ins = await ctx.db.run(
    "INSERT INTO users (username, email, password_hash, role, display_name, is_active) VALUES ('admin2', 'admin2@vyplo.test', 'h', 'admin', 'Admin 2', 0)"
  );
  const rDemoteInactiveAdm = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: adm2Ins.lastRowId, display_name: 'Admin 2', email: 'admin2@vyplo.test', role: 'editor' }),
    }),
    ctx
  );
  assert.equal(rDemoteInactiveAdm.status, 200, 'Demoting an already-disabled admin must succeed when another active admin exists');

  // (b) Public /{lang}/category/{slug} archive route returns 200 with published category posts (matches Menu Quick-Add URL)
  const catFd = new FormData();
  catFd.set('taxonomy', 'category');
  catFd.set('name_en', 'Tutorials');
  catFd.set('slug_en', 'tutorials');
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/create', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: catFd,
    }),
    ctx
  );
  const tutTerm = await ctx.db.first("SELECT term_id FROM term_translations WHERE lang = 'en' AND slug = 'tutorials'");
  await ctx.db.run('INSERT INTO content_terms (content_id, term_id) VALUES (?, ?)', [postId, tutTerm.term_id]);
  const rCatArch = await handleRequest(new Request('https://cms.vyplo.test/en/category/tutorials'), ctx);
  assert.equal(rCatArch.status, 200, 'Public /{lang}/category/{slug} archive must return 200 OK');
  const catArchHtml = await rCatArch.text();
  assert.ok(catArchHtml.includes('Tutorials') && catArchHtml.includes('Commented Post'));
});

test('16. Lot 4G Custom Content Types (Collections + REST v1 + Public SSR), WordPress WXR Importer & Full Backup Transfer', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_lang: 'en', primary_author_lang: 'en' });

  // 1. Create Custom Content Type ("Portfolio") with typed fields
  const rCtCreate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content-types/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        name: 'Portfolio',
        singular_name: 'Project',
        slug: 'portfolio',
        description: 'Client showcase projects',
        public_archive: true,
        fields: [
          { key: 'client', label: 'Client', type: 'text', required: true },
          { key: 'live_url', label: 'Live URL', type: 'url', required: false },
          { key: 'tier', label: 'Tier', type: 'select', required: true, options: ['Starter', 'Enterprise'] },
          { key: 'featured', label: 'Featured', type: 'boolean', required: false },
          { key: 'year', label: 'Year', type: 'number', required: false },
          { key: 'summary', label: 'Summary', type: 'richtext', required: false },
        ],
      }),
    }),
    ctx
  );
  assert.equal(rCtCreate.status, 201);
  const ctId = (await rCtCreate.json()).content_type.id;

  // Duplicate slug returns 409
  const rCtDup = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content-types/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ name: 'Portfolio 2', slug: 'portfolio', fields: [] }),
    }),
    ctx
  );
  assert.equal(rCtDup.status, 409);

  // Admin Content Types screen renders cleanly
  const rCtView = await handleRequest(new Request('https://cms.vyplo.test/admin/content-types', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rCtView.status, 200);
  assert.ok((await rCtView.text()).includes('Portfolio'));

  // 2. Create Collection Item via Admin + verify slug collision disambiguation
  const rItem1 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        type_id: ctId,
        title: 'Edge Cloud Launch',
        slug: 'edge-launch',
        status: 'published',
        data: {
          client: 'Acme Corp',
          live_url: 'https://acme.example',
          tier: 'Enterprise',
          featured: true,
          year: 2026,
          summary: '<p>Zero-dependency launch.</p>',
        },
      }),
    }),
    ctx
  );
  assert.equal(rItem1.status, 201);
  const item1 = (await rItem1.json()).item;
  assert.equal(item1.slug, 'edge-launch');

  const rItem2 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        type_id: ctId,
        title: 'Edge Cloud Launch 2',
        slug: 'edge-launch',
        status: 'draft',
        data: { client: 'Beta Inc', tier: 'Starter' },
      }),
    }),
    ctx
  );
  assert.equal(rItem2.status, 201);
  assert.equal((await rItem2.json()).item.slug, 'edge-launch-2');

  // Admin Collection Items screen
  const rColAdmin = await handleRequest(new Request('https://cms.vyplo.test/admin/collections/portfolio', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rColAdmin.status, 200);
  assert.ok((await rColAdmin.text()).includes('Edge Cloud Launch'));

  // 3. Headless REST API v1 Collections Read & Write + Public SSR Archive & Detail
  const rV1Cols = await handleRequest(new Request('https://cms.vyplo.test/api/v1/collections'), ctx);
  assert.equal(rV1Cols.status, 200);
  assert.ok((await rV1Cols.json()).data.some((c) => c.slug === 'portfolio'));

  const rV1List = await handleRequest(new Request('https://cms.vyplo.test/api/v1/collections/portfolio'), ctx);
  assert.equal(rV1List.status, 200);
  const v1ListJson = await rV1List.json();
  assert.equal(v1ListJson.total, 1, 'Public REST collection list must return only published items');
  assert.equal(v1ListJson.data[0].data.client, 'Acme Corp');

  const rV1Create = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/collections/portfolio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: 'API Project', status: 'published', data: { client: 'API Co', tier: 'Enterprise', year: 2027 } }),
    }),
    ctx
  );
  assert.equal(rV1Create.status, 201);
  const apiItemId = (await rV1Create.json()).id;

  const rV1Patch = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/collections/portfolio/${apiItemId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: 'API Project Updated', data: { client: 'API Co v2' } }),
    }),
    ctx
  );
  assert.equal(rV1Patch.status, 200);
  assert.equal((await rV1Patch.json()).data.client, 'API Co v2');

  const rSsrArchive = await handleRequest(new Request('https://cms.vyplo.test/en/c/portfolio'), ctx);
  assert.equal(rSsrArchive.status, 200);
  assert.ok((await rSsrArchive.text()).includes('Edge Cloud Launch'));

  const rSsrDetail = await handleRequest(new Request('https://cms.vyplo.test/en/c/portfolio/edge-launch'), ctx);
  assert.equal(rSsrDetail.status, 200);
  const detailHtml = await rSsrDetail.text();
  assert.ok(detailHtml.includes('Acme Corp') && detailHtml.includes('Zero-dependency launch.'));

  // 4. WordPress WXR (.xml) Importer — Dry Run + Live Import
  const sampleWxr = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <title>Legacy WP Blog</title>
    <wp:category><wp:category_nicename>engineering</wp:category_nicename><wp:cat_name><![CDATA[Engineering]]></wp:cat_name></wp:category>
    <wp:tag><wp:tag_slug>edge</wp:tag_slug><wp:tag_name><![CDATA[Edge]]></wp:tag_name></wp:tag>
    <item>
      <title>Migrated From WordPress</title>
      <wp:post_name>migrated-from-wp</wp:post_name>
      <wp:post_type>post</wp:post_type>
      <wp:status>publish</wp:status>
      <wp:post_date_gmt>2026-10-15 12:00:00</wp:post_date_gmt>
      <category domain="category" nicename="engineering"><![CDATA[Engineering]]></category>
      <category domain="post_tag" nicename="edge"><![CDATA[Edge]]></category>
      <content:encoded><![CDATA[<!-- wp:paragraph --><p>Welcome to Vyplo &amp; Edge!</p><!-- /wp:paragraph -->]]></content:encoded>
      <excerpt:encoded><![CDATA[Short WP excerpt]]></excerpt:encoded>
      <wp:comment>
        <wp:comment_author><![CDATA[WP Reader]]></wp:comment_author>
        <wp:comment_author_email>reader@wp.example</wp:comment_author_email>
        <wp:comment_author_url>https://reader.example</wp:comment_author_url>
        <wp:comment_content><![CDATA[Awesome migration!]]></wp:comment_content>
        <wp:comment_approved>1</wp:comment_approved>
      </wp:comment>
    </item>
    <item>
      <title>About Legacy WP</title>
      <wp:post_name>about-legacy-wp</wp:post_name>
      <wp:post_type>page</wp:post_type>
      <wp:status>draft</wp:status>
      <content:encoded><![CDATA[<p>About page text.</p>]]></content:encoded>
    </item>
  </channel>
</rss>`;

  const rDry = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import/wxr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ xml: sampleWxr, lang: 'en', dry_run: true }),
    }),
    ctx
  );
  assert.equal(rDry.status, 200);
  const dryJson = await rDry.json();
  assert.equal(dryJson.dry_run, true);
  assert.equal(dryJson.counts.posts, 1);
  assert.equal(dryJson.counts.pages, 1);
  assert.equal(dryJson.counts.comments, 1);
  assert.equal((await ctx.db.first('SELECT COUNT(*) c FROM content')).c, 0, 'Dry run must NOT insert any rows');

  const rWxrLive = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import/wxr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ xml: sampleWxr, lang: 'en', dry_run: false }),
    }),
    ctx
  );
  assert.equal(rWxrLive.status, 200);
  const wxrLiveJson = await rWxrLive.json();
  assert.equal(wxrLiveJson.imported.posts, 1);
  assert.equal(wxrLiveJson.imported.pages, 1);
  assert.equal(wxrLiveJson.imported.comments, 1);
  const wpPost = await ctx.db.first("SELECT body_html FROM content_translations WHERE slug = 'migrated-from-wp'");
  assert.ok(wpPost && wpPost.body_html.includes('Welcome to Vyplo &amp; Edge!') && !wpPost.body_html.includes('<!-- wp:'));

  // 5. Full Export & Round-Trip Transfer into Fresh Isolated DB
  const rExp = await handleRequest(new Request('https://cms.vyplo.test/api/admin/export', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rExp.status, 200);
  const backupJson = await rExp.json();
  assert.equal(backupJson.schema_version, 2);
  assert.equal(backupJson.secrets_excluded, true);
  assert.ok(backupJson.content_types.length >= 1 && backupJson.collection_items.length >= 2);

  const { ctx: freshCtx } = createIsolatedEnv();
  const { admin: freshAdmin } = await seedUsers(freshCtx);
  const rImp = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: freshAdmin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify(backupJson),
    }),
    freshCtx
  );
  assert.equal(rImp.status, 200);
  const impSummary = (await rImp.json()).imported;
  assert.ok(impSummary.content >= 2 && impSummary.content_types >= 1 && impSummary.collection_items >= 2);
  const restoredItem = await freshCtx.db.first("SELECT title FROM collection_items WHERE slug = 'edge-launch'");
  assert.equal(restoredItem?.title, 'Edge Cloud Launch');

  // Admin Import/Transfer UI renders cleanly
  const rImpPage = await handleRequest(new Request('https://cms.vyplo.test/admin/import', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rImpPage.status, 200);
  assert.ok((await rImpPage.text()).includes('wxr-import-form'));

  // 6. Round 1 QA regressions:
  // 6a. Numeric collection slug works via REST v1, boolean rejected for number field, no duplicate site_name in SSR <title>
  const rNumItem = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ type_id: ctId, title: 'Year 2026 Report', slug: '2026', status: 'published', data: { client: 'Annual', tier: 'Enterprise', year: 2026 } }),
    }),
    ctx
  );
  assert.equal(rNumItem.status, 201);
  const rV1NumSlug = await handleRequest(new Request('https://cms.vyplo.test/api/v1/collections/portfolio/2026'), ctx);
  assert.equal(rV1NumSlug.status, 200, 'REST v1 collection lookup must fall back to numeric slug when ID not found');
  const rBoolNum = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ type_id: ctId, title: 'Bad Num', status: 'draft', data: { client: 'X', tier: 'Starter', year: true } }),
    }),
    ctx
  );
  assert.equal(rBoolNum.status, 400, 'Boolean must NOT be coerced into a number field');
  const rArcTitle = await (await handleRequest(new Request('https://cms.vyplo.test/en/c/portfolio'), ctx)).text();
  assert.ok(!rArcTitle.includes('— Vyplo — Vyplo'), 'Collection SSR <title> must NOT duplicate site name');

  // 6b. WXR concatenated CDATA (]]]]><![CDATA[>), self-closing <category />, Arabic Unicode slug & wp:comment_date fallback
  const edgeWxr = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
    <channel><item>
      <title><![CDATA[مقال عربي ]]]]><![CDATA[> اختبار]]></title>
      <wp:post_type>post</wp:post_type><wp:status>publish</wp:status>
      <category domain="category" nicename="empty" />
      <category domain="category"><![CDATA[أخبار]]></category>
      <content:encoded><![CDATA[<p>Code: a[b[0]]]]><![CDATA[> = 1</p>]]></content:encoded>
      <wp:comment><wp:comment_author>Ali</wp:comment_author><wp:comment_content>Great Arabic post!</wp:comment_content><wp:comment_approved>1</wp:comment_approved><wp:comment_date_gmt>0000-00-00 00:00:00</wp:comment_date_gmt><wp:comment_date>2025-05-01 10:00:00</wp:comment_date></wp:comment>
    </item></channel></rss>`;
  const rEdgeWxr = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import/wxr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ xml: edgeWxr, lang: 'ar' }),
    }),
    ctx
  );
  assert.equal(rEdgeWxr.status, 200);
  const arRow = await ctx.db.first("SELECT slug, title, body_html FROM content_translations WHERE lang = 'ar' ORDER BY id DESC LIMIT 1");
  assert.equal(arRow.title, 'مقال عربي ]]> اختبار', 'Concatenated CDATA must decode cleanly');
  assert.ok(arRow.slug.includes('مقال-عربي'), `Arabic WXR slug must preserve Unicode, got: ${arRow.slug}`);
  const arCm = await ctx.db.first("SELECT created_at FROM comments WHERE author_name = 'Ali'");
  assert.equal(arCm?.created_at, '2025-05-01 10:00:00', 'Comment must fall back to wp:comment_date when GMT is 0000');

  // 6c. Backup Restore: child-before-parent hierarchical pages/terms, cross-site ID collision & SEO metadata update
  const crossBackup = {
    terms: [
      { id: 1, taxonomy: 'category', parent_id: 2, post_count: 0 },
      { id: 2, taxonomy: 'category', parent_id: null, post_count: 0 },
    ],
    term_translations: [
      { term_id: 1, lang: 'en', name: 'Child Cat', slug: 'child-cat', description: '' },
      { term_id: 2, lang: 'en', name: 'Parent Cat', slug: 'parent-cat', description: '' },
      { term_id: 9999, lang: 'en', name: 'Dangling', slug: 'dangling', description: '' },
    ],
    content: [
      { id: 1, post_type: 'page', status: 'published', parent_id: 2, template: 'default' },
      { id: 2, post_type: 'page', status: 'published', parent_id: null, template: 'default' },
    ],
    translations: [
      { content_id: 1, lang: 'en', slug: 'child-page-x', title: 'Child Page X', body_html: '<p>C</p>', seo_title: 'Child SEO', seo_description: 'Child Desc', focus_keyword: 'child' },
      { content_id: 2, lang: 'en', slug: 'parent-page-x', title: 'Parent Page X', body_html: '<p>P</p>', seo_title: 'Parent SEO', seo_description: 'Parent Desc', focus_keyword: 'parent' },
    ],
  };
  // Seed an existing post with id=1 on target site to test cross-site ID collision protection!
  const { ctx: siteC } = createIsolatedEnv();
  const { admin: adminC } = await seedUsers(siteC);
  await siteC.db.run("INSERT INTO content (id, post_type, status, author_id) VALUES (1, 'post', 'published', ?)", [adminC.id]);
  await siteC.db.run("INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (1, 'en', 'site-c-orig', 'Site C Original Post', '<p>Keep me</p>', 'Keep me')");

  const rCross = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminC.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify(crossBackup),
    }),
    siteC
  );
  assert.equal(rCross.status, 200, 'Child-before-parent & dangling-FK backup must NEVER 500');
  const origRow1 = await siteC.db.first("SELECT c.post_type, ct.title, ct.slug FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE c.id = 1 AND ct.lang = 'en'");
  assert.equal(origRow1.title, 'Site C Original Post', 'Cross-site ID collision must NEVER overwrite existing post #1');
  const childPg = await siteC.db.first("SELECT c.id, c.parent_id, ct.seo_title FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE ct.slug = 'child-page-x'");
  const parentPg = await siteC.db.first("SELECT c.id FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE ct.slug = 'parent-page-x'");
  assert.equal(childPg?.parent_id, parentPg?.id, 'Two-pass restore must preserve child->parent page hierarchy across remapped IDs');
  assert.equal(childPg?.seo_title, 'Child SEO');
});

test('17. Lot 4G-ter: Draft/Scheduled Numeric Preview, Save Slugs, Safe Formatting, Canvas Image Edit API & Connected Public Theme', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  // 1. Save a draft post with formatted inline styles & <strike> -> check returned slugs, preview_url, and sanitized survival
  const rSaveDraft = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        translations: {
          fr: {
            title: 'Brouillon de prévisualisation numérique',
            body_html:
              '<p class="vp-align-center"><span style="color:#10b981" class="vp-font-serif">Texte émeraude</span> <mark style="background-color:#fef08a">surligné</mark> <strike>barré</strike></p><figure><img src="/media/demo/vylolo-coder.jpg" class="vp-img-md" style="width:65%"></figure>',
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(rSaveDraft.status, 200);
  const savedDraft = await rSaveDraft.json();
  assert.ok(savedDraft.ok && savedDraft.content_id > 0);
  assert.equal(savedDraft.preview_url, `/preview/${savedDraft.content_id}`);
  assert.ok(savedDraft.slugs?.fr, 'Save API must return resolved slugs');

  // 2. Preview route (/preview/:id?lang=fr AND WordPress alias /?p=:id&preview=true&lang=fr) works for Admin & preserves safe styles
  for (const prevPath of [
    `/preview/${savedDraft.content_id}?lang=fr`,
    `/?p=${savedDraft.content_id}&preview=true&lang=fr`,
  ]) {
    const rPrev = await handleRequest(
      new Request(`https://cms.vyplo.test${prevPath}`, { headers: { Cookie: admin.cookie } }),
      ctx
    );
    assert.equal(rPrev.status, 200, `Preview must return 200 on ${prevPath}`);
    assert.match(rPrev.headers.get('Cache-Control') || '', /no-store/);
    assert.match(rPrev.headers.get('X-Robots-Tag') || '', /noindex/);
    const html = await rPrev.text();
    assert.ok(html.includes('Preview Mode'), 'Must render floating preview bar');
    assert.ok(html.includes('color:#10b981'), 'Safe hex text color must survive sanitizeHtml');
    assert.ok(html.includes('background-color:#fef08a'), 'Safe hex highlight color must survive sanitizeHtml');
    assert.ok(html.includes('<s>barré</s>'), '<strike> must normalize to <s>');
    assert.ok(html.includes('width:65%'), 'Safe % width on img must survive sanitizeHtml');
  }

  // 3. Posts list shows Preview link on Draft row
  const rPostsList = await handleRequest(
    new Request('https://cms.vyplo.test/admin/posts', { headers: { Cookie: admin.cookie } }),
    ctx
  );
  const postsHtml = await rPostsList.text();
  assert.ok(postsHtml.includes(`/preview/${savedDraft.content_id}?lang=`), 'Posts list must render Preview link for drafts');

  // 4. Media Edit-Image API (copy + replace) with valid 1x1 PNG
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const fdUp = new FormData();
  fdUp.append('file', new File([pngBytes], 'crop-source.png', { type: 'image/png' }));
  const rUp = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/upload', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdUp,
    }),
    ctx
  );
  const upJson = await rUp.json();
  assert.ok(upJson.ok && upJson.id > 0);

  const fdCopy = new FormData();
  fdCopy.set('id', String(upJson.id));
  fdCopy.set('mode', 'copy');
  fdCopy.set('dimensions', '120x80');
  fdCopy.append('file', new File([pngBytes], 'edited.png', { type: 'image/png' }));
  const rEditCopy = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/edit-image', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdCopy,
    }),
    ctx
  );
  assert.equal(rEditCopy.status, 201);
  const copyJson = await rEditCopy.json();
  assert.equal(copyJson.mode, 'copy');
  assert.equal(copyJson.item.dimensions, '120x80');
  assert.notEqual(copyJson.id, upJson.id);

  const fdRep = new FormData();
  fdRep.set('id', String(upJson.id));
  fdRep.set('mode', 'replace');
  fdRep.set('dimensions', '64x64');
  fdRep.append('file', new File([pngBytes], 'replaced.png', { type: 'image/png' }));
  const rEditRep = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/edit-image', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdRep,
    }),
    ctx
  );
  assert.equal(rEditRep.status, 200);
  const repJson = await rEditRep.json();
  assert.equal(repJson.mode, 'replace');
  assert.equal(repJson.item.dimensions, '64x64');

  // 4b. Non-raster media (PDF) rejected on edit-image (400), and ".." filename dots collapsed on copy
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  const fdPdf = new FormData();
  fdPdf.append('file', new File([pdfBytes], 'spec.pdf', { type: 'application/pdf' }));
  const pdfId = (await (await handleRequest(new Request('https://cms.vyplo.test/api/admin/media/upload', { method: 'POST', headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: fdPdf }), ctx)).json()).id;
  const fdPdfEdit = new FormData();
  fdPdfEdit.set('id', String(pdfId));
  fdPdfEdit.set('mode', 'replace');
  fdPdfEdit.append('file', new File([pngBytes], 'hijack.png', { type: 'image/png' }));
  const rPdfEdit = await handleRequest(new Request('https://cms.vyplo.test/api/admin/media/edit-image', { method: 'POST', headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: fdPdfEdit }), ctx);
  assert.equal(rPdfEdit.status, 400, 'edit-image must reject non-raster PDF target with 400');

  const fdDots = new FormData();
  fdDots.append('file', new File([pngBytes], 'my..pic.png', { type: 'image/png' }));
  const dotImgId = (await (await handleRequest(new Request('https://cms.vyplo.test/api/admin/media/upload', { method: 'POST', headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: fdDots }), ctx)).json()).id;
  const fdDotCopy = new FormData();
  fdDotCopy.set('id', String(dotImgId));
  fdDotCopy.set('mode', 'copy');
  fdDotCopy.append('file', new File([pngBytes], 'edited.png', { type: 'image/png' }));
  const rDotCopy = await handleRequest(new Request('https://cms.vyplo.test/api/admin/media/edit-image', { method: 'POST', headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' }, body: fdDotCopy }), ctx);
  assert.equal(rDotCopy.status, 201);
  const dotCopyJson = await rDotCopy.json();
  assert.ok(!dotCopyJson.storage_key.includes('..'), 'Copied storage_key must collapse consecutive dots');

  // 5. Public Theme renders real primary menu (including #anchor links), footer widgets, social links, 8-lang switcher & comments section
  await ctx.db.run(
    `INSERT INTO menus (location, lang, items_json) VALUES ('primary', 'en', ?) ON CONFLICT(location, lang) DO UPDATE SET items_json = excluded.items_json`,
    [JSON.stringify([{ label: 'Showcase Menu Link', url: '/en/c/portfolio', target: '' }, { label: 'Anchor Jump', url: '#comments', target: '' }])]
  );
  await ctx.db.run("UPDATE widget_areas SET widgets_json = ? WHERE slug = 'footer'", [
    JSON.stringify([{ type: 'content', title: 'Footer Widget Title', content: '<p>Live footer block</p>' }]),
  ]);
  const rPubPost = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        featured_media_id: upJson.id,
        translations: { en: { title: 'Public Theme Connected Post', slug: 'public-theme-connected', body_html: '<p>Body</p>' } },
      }),
    }),
    ctx
  );
  const pubId = (await rPubPost.json()).content_id;
  await ctx.db.run(
    "INSERT INTO comments (content_id, author_name, body, status) VALUES (?, 'Maya', 'Awesome responsive theme!', 'approved')",
    [pubId]
  );

  const rPublic = await handleRequest(new Request('https://cms.vyplo.test/en/public-theme-connected'), ctx);
  assert.equal(rPublic.status, 200);
  const pubHtml = await rPublic.text();
  assert.ok(pubHtml.includes('Showcase Menu Link'), 'Header must render real primary menu');
  assert.ok(pubHtml.includes('href="#comments"'), 'Header menu must preserve safe #anchor links');
  assert.ok(pubHtml.includes('Footer Widget Title'), 'Footer must render real footer widget area');
  assert.ok(pubHtml.includes('Awesome responsive theme!'), 'Article must render approved public comments');
  assert.ok(pubHtml.includes('vp-public-comment-form'), 'Article must render public comment submission form');
  assert.ok(pubHtml.includes('img { max-width: 100%; height: auto; }'), 'Public theme CSS must constrain images responsively');

  // 6. REST API v1 emits segment-safe /media/YYYY-MM/... (no %2F)
  const rApiPost = await handleRequest(new Request('https://cms.vyplo.test/api/v1/posts/public-theme-connected?lang=en'), ctx);
  const apiPostJson = await rApiPost.json();
  assert.ok(apiPostJson.data?.featured_image?.includes('/media/'), 'REST v1 featured_image must be present');
  assert.ok(!apiPostJson.data.featured_image.includes('%2F'), 'REST v1 featured_image must not encode path slashes as %2F');
});

test('18. Lot 4H: 100% 8-Language Admin i18n Key Parity (510/510) & Full Arabic RTL Admin Screens', async () => {
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const enBlock = i18nSrc.match(/en:\s*\{([\s\S]*?)\n  \},\s*\n\s*fr:/)[1];
  const enKeys = [...enBlock.matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys.length >= 500, `Expected >= 500 DICT.en keys, found ${enKeys.length}`);

  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = i18nSrc.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing dictionary block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing = enKeys.filter((k) => !lKeys.has(k));
    assert.equal(missing.length, 0, `Language ${l} is missing Admin i18n keys: ${missing.slice(0, 10).join(', ')}`);
  }

  // Verify key Lot 4A-4G-ter screens render native Arabic RTL (<html lang="ar" dir="rtl">)
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo',
    tagline: 'Edge CMS',
    default_lang: 'ar',
    admin_lang: 'ar',
    primary_author_lang: 'ar',
    languages: ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'],
    admin_login_path: '/admin/login',
  });
  for (const route of ['/admin/calendar', '/admin/redirects', '/admin/sections', '/admin/menus', '/admin/widgets', '/admin/comments', '/admin/content-types', '/admin/import']) {
    const r = await handleRequest(new Request(`https://cms.vyplo.test${route}`, { headers: { Cookie: admin.cookie } }), ctx);
    assert.equal(r.status, 200, `Arabic RTL ${route} must return 200`);
    const html = await r.text();
    assert.ok(html.includes('<html lang="ar" dir="rtl"'), `${route} must render <html lang="ar" dir="rtl">`);
  }
});

test('19. Lot 5A: 5-Group Collapsible Sidebar, 3-Step Setup Wizard, ?ui_lang Switcher & Welcome Modal', async () => {
  const { ctx } = createIsolatedEnv();

  // 1. Setup page renders 3-step wizard and respects ?ui_lang=fr & ?ui_lang=ar (RTL)
  const rFr = await handleRequest(new Request('https://cms.vyplo.test/admin/setup?ui_lang=fr'), ctx);
  assert.equal(rFr.status, 200);
  const htmlFr = await rFr.text();
  assert.ok(htmlFr.includes('<html lang="fr" dir="ltr"'), 'Setup ?ui_lang=fr must set lang=fr');
  assert.ok(htmlFr.includes('id="setup-wizard-form"'), 'Setup page must render 3-step wizard');
  assert.ok(htmlFr.includes('id="auth-lang-select"'), 'Setup page must render language selector');
  assert.ok(htmlFr.includes('/assets/vylolo/vylolo-explorer.webp'), 'Setup page must display Vylolo sticker');
  assert.ok((rFr.headers.get('Set-Cookie') || '').includes('vy_ui_lang=fr'), 'Setup ?ui_lang=fr must set vy_ui_lang cookie');

  const rAr = await handleRequest(new Request('https://cms.vyplo.test/admin/setup?ui_lang=ar'), ctx);
  const htmlAr = await rAr.text();
  assert.ok(htmlAr.includes('<html lang="ar" dir="rtl"'), 'Setup ?ui_lang=ar must render RTL');

  // 2. Submit Setup Wizard with start_mode=demo -> seeds starter pack + redirects to /admin?welcome=1&start=demo
  const fd = new FormData();
  fd.set('site_name', 'Atelier Vyplo');
  fd.set('tagline', 'Edge Studio');
  fd.set('primary_author_lang', 'fr');
  fd.set('start_mode', 'demo');
  fd.set('username', 'founder');
  fd.set('email', 'founder@vyplo.test');
  fd.set('display_name', 'Yassine');
  fd.set('password', 'VyploStrong2026!');
  const rPost = await handleRequest(
    new Request('https://cms.vyplo.test/admin/setup?ui_lang=fr', {
      method: 'POST',
      headers: { Origin: 'https://cms.vyplo.test' },
      body: fd,
    }),
    ctx
  );
  assert.equal(rPost.status, 302);
  assert.equal(rPost.headers.get('Location'), '/admin?welcome=1&start=demo');
  const sessionCookie = (rPost.headers.get('Set-Cookie') || '').split(';')[0];
  assert.ok(sessionCookie.includes('='), 'Setup must issue session cookie');

  // Verify starter pack seeded
  const postsCnt = await ctx.db.first("SELECT COUNT(*) AS c FROM content WHERE post_type='post'");
  const portfolioCt = await ctx.db.first("SELECT id FROM content_types WHERE slug='portfolio'");
  assert.ok((postsCnt?.c || 0) >= 3, 'Demo start_mode must seed starter posts');
  assert.ok(portfolioCt?.id, 'Demo start_mode must seed portfolio collection');

  // 3. Dashboard renders Welcome Modal + 5 collapsible sidebar groups
  const rDash = await handleRequest(
    new Request('https://cms.vyplo.test/admin?welcome=1&start=demo', {
      headers: { Cookie: sessionCookie },
    }),
    ctx
  );
  assert.equal(rDash.status, 200);
  const dashHtml = await rDash.text();
  assert.ok(dashHtml.includes('id="welcome-modal"'), 'Dashboard ?welcome=1 must render welcome modal');
  assert.ok(dashHtml.includes('vylolo-celebrate.webp'), 'Welcome modal must render Vylolo celebrate sticker');
  for (const grpKey of ['content', 'design', 'community', 'ai', 'system']) {
    assert.ok(dashHtml.includes(`data-acc-key="${grpKey}"`), `Sidebar must include ${grpKey} accordion group`);
  }

  // 4. Verify LOT5A_EXT 8-language parity
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const lot5aSection = i18nSrc.slice(i18nSrc.indexOf('const LOT5A_EXT = {'));
  const enMatch = lot5aSection.match(/en:\s*\{([\s\S]*?)\n  \},/);
  const enKeys = [...enMatch[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys.length >= 40, `Expected >= 40 LOT5A_EXT keys, found ${enKeys.length}`);
  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = lot5aSection.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing LOT5A_EXT block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing = enKeys.filter((k) => !lKeys.has(k));
    assert.equal(missing.length, 0, `LOT5A_EXT ${l} missing keys: ${missing.join(', ')}`);
  }
});

// Helper: Real Web Crypto P-256 WebAuthn Attestation & Assertion Generator (Zero Mocks)
async function buildTestPasskey(rpId, origin, signCountInit = 1) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const fromB64u = (s) => Uint8Array.from(Buffer.from(s, 'base64url'));
  const x = fromB64u(jwk.x);
  const y = fromB64u(jwk.y);
  const credId = crypto.getRandomValues(new Uint8Array(16));
  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));

  // Minimal CBOR encoder for COSE ES256 map & attestationObject { fmt: 'none', authData }
  const cborBytes = (b) => {
    const hdr = b.length < 24 ? [0x40 | b.length] : b.length < 256 ? [0x58, b.length] : [0x59, b.length >> 8, b.length & 0xff];
    return Uint8Array.from([...hdr, ...b]);
  };
  const cborStr = (s) => {
    const b = new TextEncoder().encode(s);
    return Uint8Array.from([0x60 | b.length, ...b]);
  };
  // COSE Map { 1: 2, 3: -7, -1: 1, -2: x, -3: y } (5 pairs -> 0xa5)
  const coseKey = Uint8Array.from([
    0xa5,
    0x01, 0x02,
    0x03, 0x26, // -7 = -1 - 6
    0x20, 0x01, // -1 = -1 - 0
    0x21, ...cborBytes(x),
    0x22, ...cborBytes(y),
  ]);
  const concat = (...arrs) => {
    const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0));
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  };
  const rawToDer = (raw64) => {
    const encInt = (b) => {
      let i = 0;
      while (i < b.length - 1 && b[i] === 0) i++;
      const t = b.subarray(i);
      const body = (t[0] & 0x80) ? concat(new Uint8Array([0]), t) : t;
      return concat(new Uint8Array([0x02, body.length]), body);
    };
    const r = encInt(raw64.subarray(0, 32));
    const s = encInt(raw64.subarray(32, 64));
    return concat(new Uint8Array([0x30, r.length + s.length]), r, s);
  };

  let counter = signCountInit;
  return {
    credentialId: toBase64Url(credId),
    makeRegistration(challenge, customOrigin = origin) {
      const clientDataBytes = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: customOrigin }));
      const scBuf = new Uint8Array(4);
      new DataView(scBuf.buffer).setUint32(0, counter, false);
      const credLenBuf = new Uint8Array([credId.length >> 8, credId.length & 0xff]);
      const authData = concat(rpHash, new Uint8Array([0x45]), scBuf, new Uint8Array(16), credLenBuf, credId, coseKey);
      const attObj = concat(new Uint8Array([0xa2]), cborStr('fmt'), cborStr('none'), cborStr('authData'), cborBytes(authData));
      return {
        credentialId: toBase64Url(credId),
        clientDataJSON: toBase64Url(clientDataBytes),
        attestationObject: toBase64Url(attObj),
      };
    },
    async makeAssertion(challenge, { customOrigin = origin, forceCounter = null } = {}) {
      counter = forceCounter !== null ? forceCounter : counter + 1;
      const clientDataBytes = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge, origin: customOrigin }));
      const scBuf = new Uint8Array(4);
      new DataView(scBuf.buffer).setUint32(0, counter, false);
      const authData = concat(rpHash, new Uint8Array([0x05]), scBuf);
      const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataBytes));
      const signedData = concat(authData, clientHash);
      const rawSig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, signedData));
      return {
        credentialId: toBase64Url(credId),
        clientDataJSON: toBase64Url(clientDataBytes),
        authenticatorData: toBase64Url(authData),
        signature: toBase64Url(rawToDer(rawSig)),
      };
    },
  };
}

test('20. Lot 5B: WebAuthn Passkeys, 2FA TOTP + Recovery Codes, Active Sessions & 8-Lang Parity', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';
  const rpId = 'cms.vyplo.test';

  // 1. Register real ECDSA P-256 Passkey
  const rOpt = await handleRequest(
    new Request(`${origin}/api/admin/profile/passkeys/options`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_password: 'StrongPass!2026' }),
    }),
    ctx
  );
  assert.equal(rOpt.status, 200);
  const optJson = await rOpt.json();
  assert.ok(optJson.ok && optJson.options?.challenge, 'Passkey options must include challenge');

  const pk = await buildTestPasskey(rpId, origin, 1);
  const regPayload = pk.makeRegistration(optJson.options.challenge);
  const rRegVer = await handleRequest(
    new Request(`${origin}/api/admin/profile/passkeys/verify`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'MacBook TouchID', challenge: optJson.options.challenge, ...regPayload }),
    }),
    ctx
  );
  assert.equal(rRegVer.status, 201, 'Valid WebAuthn registration must return 201');

  // 2. Passwordless Passkey Sign-In
  const rLogOpt = await handleRequest(
    new Request(`${origin}/admin/login/passkey/options`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    }),
    ctx
  );
  assert.equal(rLogOpt.status, 200);
  const logOptJson = await rLogOpt.json();
  const assertPayload = await pk.makeAssertion(logOptJson.options.challenge);
  const rLogVer = await handleRequest(
    new Request(`${origin}/admin/login/passkey/verify`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 Chrome/125.0 Windows' },
      body: JSON.stringify({ challenge: logOptJson.options.challenge, ...assertPayload }),
    }),
    ctx
  );
  assert.equal(rLogVer.status, 200, 'Valid Passkey login must return 200');
  const pkSessionCookie = (rLogVer.headers.get('Set-Cookie') || '').split(';')[0];
  assert.ok(pkSessionCookie.startsWith('vy_session='), 'Passkey login must issue vy_session cookie');

  // 3. Setup & Enable 2FA TOTP -> receives 8 one-time recovery codes
  const rTotpSetup = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/setup`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    }),
    ctx
  );
  assert.equal(rTotpSetup.status, 200);
  const setupJson = await rTotpSetup.json();
  assert.ok(setupJson.secret && setupJson.otpauthUri.startsWith('otpauth://totp/'));

  const liveCode = await generateTotpCode(setupJson.secret, Math.floor(Date.now() / 30000));
  const rTotpEnable = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/enable`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: liveCode, current_password: 'StrongPass!2026' }),
    }),
    ctx
  );
  assert.equal(rTotpEnable.status, 200);
  const enableJson = await rTotpEnable.json();
  assert.equal(enableJson.recoveryCodes?.length, 8, 'Enabling 2FA must return 8 recovery codes');

  // 4. Password Login with 2FA enabled -> redirects to /admin/login/2fa (no vy_session yet) -> Recovery Code completes login
  const fdLogin = new FormData();
  fdLogin.set('username', 'rootadmin');
  fdLogin.set('password', 'StrongPass!2026');
  const rLogin = await handleRequest(
    new Request(`${origin}/admin/login`, { method: 'POST', headers: { Origin: origin }, body: fdLogin }),
    ctx
  );
  assert.equal(rLogin.status, 302);
  assert.equal(rLogin.headers.get('Location'), '/admin/login/2fa');
  const pendingCookie = (rLogin.headers.get('Set-Cookie') || '').split(';')[0];
  assert.ok(pendingCookie.startsWith('vy_2fa_pending='), '2FA login must set vy_2fa_pending cookie');

  const fd2fa = new FormData();
  fd2fa.set('totp_code', enableJson.recoveryCodes[0]);
  const r2fa = await handleRequest(
    new Request(`${origin}/admin/login/2fa`, {
      method: 'POST',
      headers: { Cookie: pendingCookie, Origin: origin },
      body: fd2fa,
    }),
    ctx
  );
  assert.equal(r2fa.status, 302);
  assert.equal(r2fa.headers.get('Location'), '/admin');
  assert.ok((r2fa.headers.get('Set-Cookie') || '').includes('vy_session='), 'Valid recovery code must issue vy_session');

  // 5. Profile shows Passkeys, 2FA (7 recovery codes left), Sessions & revoke-others kills other session
  const rProf = await handleRequest(new Request(`${origin}/admin/profile`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rProf.status, 200);
  const profHtml = await rProf.text();
  assert.ok(profHtml.includes('MacBook TouchID'), 'Profile must list registered passkey');
  assert.ok(profHtml.includes('Remaining recovery codes: 7'), 'Profile must show 7 remaining recovery codes');
  assert.ok(profHtml.includes('id="sec-sessions-card"'), 'Profile must render active sessions card');

  const rRevokeOthers = await handleRequest(
    new Request(`${origin}/api/admin/profile/sessions/revoke-others`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
    }),
    ctx
  );
  assert.equal(rRevokeOthers.status, 302);
  const rOldSess = await handleRequest(new Request(`${origin}/admin`, { headers: { Cookie: pkSessionCookie } }), ctx);
  assert.equal(rOldSess.status, 302, 'Revoked session cookie must no longer access /admin');

  // 6. Verify LOT5B_EXT 8-language parity (34 keys x 8 languages)
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const lot5bSection = i18nSrc.slice(i18nSrc.indexOf('const LOT5B_EXT = {'));
  const enMatch = lot5bSection.match(/en:\s*\{([\s\S]*?)\n  \},/);
  const enKeys = [...enMatch[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys.length >= 34, `Expected >= 34 LOT5B_EXT keys, found ${enKeys.length}`);
  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = lot5bSection.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing LOT5B_EXT block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing = enKeys.filter((k) => !lKeys.has(k));
    assert.equal(missing.length, 0, `LOT5B_EXT ${l} missing keys: ${missing.join(', ')}`);
  }
});

test('21. Lot 5B-bis: Local QR Code SVG for 2FA, Google-Style Adaptive Login, Forgot Password Recovery & Optional Email Connector', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. 2FA setup returns local QR code data URI + formatted secret (and Profile UI uses Copy Key, not Copy URL / Open App)
  const rSetup = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/setup`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    }),
    ctx
  );
  assert.equal(rSetup.status, 200);
  const setupJson = await rSetup.json();
  assert.ok(setupJson.qrDataUri?.startsWith('data:image/svg+xml;base64,'), 'TOTP setup must return local SVG QR data URI');
  const svgDecoded = Buffer.from(setupJson.qrDataUri.split(',')[1], 'base64').toString('utf8');
  assert.ok(svgDecoded.includes('<svg ') && svgDecoded.includes('<path d="M'), 'Decoded QR SVG must be valid vector matrix');
  assert.ok(setupJson.formattedSecret?.includes(' '), 'TOTP setup must return grouped formattedSecret');

  const rProf = await handleRequest(new Request(`${origin}/admin/profile`, { headers: { Cookie: admin.cookie } }), ctx);
  const profHtml = await rProf.text();
  assert.ok(profHtml.includes('id="totp-qr-img"'), 'Profile must include QR code img element');
  assert.ok(profHtml.includes('Copy Key'), 'Profile must label secret button as Copy Key');
  assert.ok(!profHtml.includes('id="totp-open-app"'), 'Useless Open Authenticator App desktop link must be removed');

  // Enable 2FA to get recovery codes
  const code = await generateTotpCode(setupJson.secret, Math.floor(Date.now() / 30000));
  const rEn = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/enable`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, current_password: 'StrongPass!2026' }),
    }),
    ctx
  );
  const { recoveryCodes } = await rEn.json();

  // 2. Google-style adaptive login page renders password default + Try another way + Forgot password link
  const rLoginPage = await handleRequest(new Request(`${origin}/admin/login`), ctx);
  const loginHtml = await rLoginPage.text();
  assert.ok(loginHtml.includes('id="auth-panel-password"'), 'Login must have password default panel');
  assert.ok(loginHtml.includes('id="auth-panel-passkey"'), 'Login must have passkey panel');
  assert.ok(loginHtml.includes('id="auth-switch-method-btn"'), 'Login must have Google-style Try another way switcher');
  assert.ok(loginHtml.includes('/admin/login/forgot-password'), 'Login must link to Forgot Password');

  // 3. Forgot password via 2FA recovery code resets password, revokes old session & redirects ?reset=1
  const fdForgot = new FormData();
  fdForgot.set('recovery_type', 'recovery_code');
  fdForgot.set('identifier', 'rootadmin');
  fdForgot.set('recovery_code', recoveryCodes[0]);
  fdForgot.set('new_password', 'RecoveredPass2026!');
  const rForgot = await handleRequest(
    new Request(`${origin}/admin/login/forgot-password`, { method: 'POST', headers: { Origin: origin }, body: fdForgot }),
    ctx
  );
  assert.equal(rForgot.status, 302);
  assert.equal(rForgot.headers.get('Location'), '/admin/login?reset=1');

  // Old session must be revoked
  const rOld = await handleRequest(new Request(`${origin}/admin`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rOld.status, 302, 'Old session must be revoked after password recovery');

  // New password must work (leads to 2FA prompt)
  const fdNewLogin = new FormData();
  fdNewLogin.set('username', 'rootadmin');
  fdNewLogin.set('password', 'RecoveredPass2026!');
  const rNewLogin = await handleRequest(
    new Request(`${origin}/admin/login`, { method: 'POST', headers: { Origin: origin }, body: fdNewLogin }),
    ctx
  );
  assert.equal(rNewLogin.status, 302);
  assert.equal(rNewLogin.headers.get('Location'), '/admin/login/2fa');

  // 4. Optional Email Connector UI tab renders cleanly & hides API key
  const freshCookie = (await createSession(ctx, admin.id, true)).split(';')[0];
  const fdEmail = new FormData();
  fdEmail.set('provider', 'resend');
  fdEmail.set('from_name', 'Vyplo Studio');
  fdEmail.set('from_email', 'auth@vyplo.dev');
  fdEmail.set('api_key', 're_super_secret_key_999');
  const rSaveEm = await handleRequest(
    new Request(`${origin}/api/admin/connectors/email/save`, { method: 'POST', headers: { Cookie: freshCookie, Origin: origin }, body: fdEmail }),
    ctx
  );
  assert.equal(rSaveEm.status, 302);
  const rEmTab = await handleRequest(new Request(`${origin}/admin/connectors?tab=email`, { headers: { Cookie: freshCookie } }), ctx);
  assert.equal(rEmTab.status, 200);
  const emHtml = await rEmTab.text();
  assert.ok(emHtml.includes('auth@vyplo.dev'), 'Email tab must show saved sender address');
  assert.ok(!emHtml.includes('re_super_secret_key_999'), 'Email API key must NEVER render in Admin HTML');

  // 5. Verify LOT5B2_EXT 8-language key parity
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const lot5b2Section = i18nSrc.slice(i18nSrc.indexOf('const LOT5B2_EXT = {'));
  const enMatch = lot5b2Section.match(/en:\s*\{([\s\S]*?)\n  \},/);
  const enKeys = [...enMatch[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys.length >= 38, `Expected >= 38 LOT5B2_EXT keys, found ${enKeys.length}`);
  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = lot5b2Section.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing LOT5B2_EXT block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing = enKeys.filter((k) => !lKeys.has(k));
    assert.equal(missing.length, 0, `LOT5B2_EXT ${l} missing keys: ${missing.join(', ')}`);
  }
});

test('22. Lot 5D: Single-Language Clean Editor/Terms/Menus/Public & Opt-In Active Site Languages in Settings', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. Settings -> General removes Primary Authoring Language & exposes default_lang + single clean multilingual toggle
  const rSetPage = await handleRequest(new Request(`${origin}/admin/settings?tab=general`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rSetPage.status, 200);
  const setHtml = await rSetPage.text();
  assert.ok(!setHtml.includes('name="primary_author_lang"'), 'Primary Authoring Language dropdown must be removed');
  assert.ok(setHtml.includes('name="default_lang"'), 'Site Content Language dropdown must exist');
  assert.ok(setHtml.includes('name="multilingual_mode"'), 'Multilingual mode toggle must exist');

  // 2. Save single-language configuration (default_lang=fr, multilingual_mode unchecked) -> Editor, Terms, Menus & Public hide multi-lang clutter
  const fdSingle = new FormData();
  fdSingle.set('tab', 'general');
  fdSingle.set('site_name', 'Blog FR');
  fdSingle.set('tagline', 'Simple');
  fdSingle.set('admin_lang', 'fr');
  fdSingle.set('default_lang', 'fr');
  const rSave1 = await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdSingle }),
    ctx
  );
  assert.equal(rSave1.status, 302);

  const rEd1 = await handleRequest(new Request(`${origin}/admin/posts/new`, { headers: { Cookie: admin.cookie } }), ctx);
  const ed1 = await rEd1.text();
  assert.ok(ed1.includes('data-langs="fr"'), 'Editor must only expose active language fr');
  assert.ok(!ed1.includes('class="g-lang-tabs"'), 'Single-language Editor must hide language tabs bar');
  assert.ok(!ed1.includes('id="auto-translate-btn"'), 'Single-language Editor must hide Auto-Translate button');
  assert.ok(!ed1.includes('data-lang-panel="en"'), 'Single-language Editor must not render disabled language panels');

  const rCat1 = await handleRequest(new Request(`${origin}/admin/categories`, { headers: { Cookie: admin.cookie } }), ctx);
  const cat1 = await rCat1.text();
  assert.ok(!cat1.includes('name="name_en"'), 'Single-language Categories must not render disabled language fields');

  const rPub1 = await handleRequest(new Request(`${origin}/fr/`), ctx);
  const pub1 = await rPub1.text();
  assert.ok(!pub1.includes('class="vp-lang-bar"'), 'Single-language public site must hide language switcher bar');

  // 3. Enable 2 active languages (fr + en) -> Editor & Public show ONLY those 2 languages
  const fdMulti = new FormData();
  fdMulti.set('tab', 'general');
  fdMulti.set('site_name', 'Blog FR+EN');
  fdMulti.set('tagline', 'Bilingual');
  fdMulti.set('admin_lang', 'fr');
  fdMulti.set('default_lang', 'fr');
  fdMulti.append('languages', 'fr');
  fdMulti.append('languages', 'en');
  await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdMulti }),
    ctx
  );

  const rEd2 = await handleRequest(new Request(`${origin}/admin/posts/new`, { headers: { Cookie: admin.cookie } }), ctx);
  const ed2 = await rEd2.text();
  assert.ok(ed2.includes('data-langs="fr,en"'), 'Bilingual Editor must expose fr,en');
  assert.ok(ed2.includes('data-lang-tab="fr"') && ed2.includes('data-lang-tab="en"'), 'Bilingual Editor must show FR & EN tabs');
  assert.ok(!ed2.includes('data-lang-tab="zh"'), 'Disabled language tabs must remain hidden');
  assert.ok(ed2.includes('id="auto-translate-btn"'), 'Bilingual Editor must show Auto-Translate button');

  const rPub2 = await handleRequest(new Request(`${origin}/fr/`), ctx);
  const pub2 = await rPub2.text();
  assert.ok(pub2.includes('class="vp-lang-bar"'), 'Bilingual public site must show language switcher');

  // 3b. QA regression: non-English multilingual site (fr + ar) uses slug_fr on Add Category (no forced slug_en)
  const fdFrAr = new FormData();
  fdFrAr.set('tab', 'general');
  fdFrAr.set('site_name', 'Blog FR+AR');
  fdFrAr.set('tagline', 'Bilingual');
  fdFrAr.set('admin_lang', 'fr');
  fdFrAr.set('default_lang', 'fr');
  fdFrAr.append('languages', 'fr');
  fdFrAr.append('languages', 'ar');
  await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdFrAr }),
    ctx
  );
  const rCatFrAr = await handleRequest(new Request(`${origin}/admin/categories`, { headers: { Cookie: admin.cookie } }), ctx);
  const catFrArHtml = await rCatFrAr.text();
  assert.ok(catFrArHtml.includes('name="slug_fr"'), 'Non-English multilingual Add Category must use primary slug_fr');
  assert.ok(!catFrArHtml.includes('name="slug_en"'), 'Non-English multilingual Add Category must NOT render slug_en');

  // 4. Verify LOT5D_EXT 8-language parity
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const lot5dSection = i18nSrc.slice(i18nSrc.indexOf('const LOT5D_EXT = {'));
  const enMatch = lot5dSection.match(/en:\s*\{([\s\S]*?)\n  \},/);
  const enKeys = [...enMatch[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys.length >= 3);
  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = lot5dSection.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing LOT5D_EXT block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing5d = enKeys.filter((k) => !lKeys.has(k));
    assert.equal(missing5d.length, 0, `LOT5D_EXT ${l} missing keys: ${missing5d.join(', ')}`);
  }
});

test('23. Lot 6A: Dynamic Social Links, Analytics & Pixels, Rich JSON-LD Schema, WP REST Bridge (/wp-json) & Plugo Speed', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. Dynamic Social Links (+ Add Social Link)
  const fdSoc = new FormData();
  fdSoc.set('tab', 'social');
  fdSoc.append('social_label[]', 'TikTok');
  fdSoc.append('social_url[]', 'https://tiktok.com/@vyplo');
  fdSoc.append('social_label[]', 'Discord');
  fdSoc.append('social_url[]', 'https://discord.gg/vyplo');
  const rSoc = await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdSoc }),
    ctx
  );
  assert.equal(rSoc.status, 302);
  const rHomeSoc = await handleRequest(new Request(`${origin}/en/`), ctx);
  const homeSocHtml = await rHomeSoc.text();
  assert.ok(homeSocHtml.includes('https://tiktok.com/@vyplo') && homeSocHtml.includes('>TikTok<'));
  assert.ok(homeSocHtml.includes('https://discord.gg/vyplo') && homeSocHtml.includes('>Discord<'));

  // 2. Analytics & Ad Pixels
  const fdAn = new FormData();
  fdAn.set('tab', 'analytics');
  fdAn.set('ga4_id', 'G-VYPLO12345');
  fdAn.set('plausible_domain', 'blog.vyplo.dev');
  fdAn.set('gsc_verification', 'gsc_token_abc12345');
  fdAn.set('meta_pixel_id', '123456789012345');
  fdAn.set('tiktok_pixel_id', 'CTIKTOKPIXEL123');
  fdAn.set('snapchat_pixel_id', '12345678-1234-1234-1234-1234567890ab');
  const rAn = await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdAn }),
    ctx
  );
  assert.equal(rAn.status, 302);
  const rPubAn = await handleRequest(new Request(`${origin}/en/`), ctx);
  const pubAnHtml = await rPubAn.text();
  assert.ok(pubAnHtml.includes('G-VYPLO12345') && pubAnHtml.includes('blog.vyplo.dev'));
  assert.ok(pubAnHtml.includes('gsc_token_abc12345') && pubAnHtml.includes('123456789012345'));
  assert.ok(pubAnHtml.includes('CTIKTOKPIXEL123') && pubAnHtml.includes('12345678-1234-1234-1234-1234567890ab'));

  // 3. Rich JSON-LD Schema (FAQPage & Recipe)
  const rFaqSave = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'Vyplo FAQ Guide',
            slug: 'vyplo-faq-guide',
            body_html: '<p>Answers to common questions.</p>',
            schema_type: 'FAQPage',
            schema_data: { faq_text: 'What is Vyplo? | An edge-native CMS.\nIs it fast? | Yes, zero dependencies.' },
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(rFaqSave.status, 200);
  const rFaqPage = await handleRequest(new Request(`${origin}/en/vyplo-faq-guide`), ctx);
  const faqHtml = await rFaqPage.text();
  assert.ok(faqHtml.includes('"@type":"FAQPage"') && faqHtml.includes('What is Vyplo?'));

  const rApiPost = await handleRequest(new Request(`${origin}/api/v1/posts/vyplo-faq-guide?lang=en`), ctx);
  const apiPostJson = await rApiPost.json();
  assert.equal(apiPostJson.data.schema_type, 'FAQPage');
  assert.equal(apiPostJson.data.json_ld['@type'], 'FAQPage');
  assert.ok(faqHtml.includes('"datePublished"'), 'SSR JSON-LD must include datePublished');

  // 3b. REST API v1 POST with Recipe schema persists & returns json_ld
  const rApiRecipe = await handleRequest(
    new Request(`${origin}/api/v1/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'API Recipe',
        body_html: '<p>Yum</p>',
        status: 'published',
        schema_type: 'Recipe',
        schema_data: { prep_time: 'PT10M', cook_time: 'PT20M', ingredients_text: 'Flour\nWater', steps_text: 'Mix\nBake' },
      }),
    }),
    ctx
  );
  assert.equal(rApiRecipe.status, 201);
  const apiRecipeId = (await rApiRecipe.json()).id;
  const rApiRecipeGet = await handleRequest(new Request(`${origin}/api/v1/posts/${apiRecipeId}?lang=en`), ctx);
  const apiRecipeGetJson = await rApiRecipeGet.json();
  assert.equal(apiRecipeGetJson.data.schema_type, 'Recipe');
  assert.equal(apiRecipeGetJson.data.json_ld['@type'], 'Recipe');

  // 3c. REST API v1 PATCH with schema-only update persists
  const rApiPatchSchema = await handleRequest(
    new Request(`${origin}/api/v1/posts/${apiRecipeId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang: 'en', schema_type: 'FAQPage', schema_data: { faq_text: 'Q1 | A1\nQ2 | A2' } }),
    }),
    ctx
  );
  assert.equal(rApiPatchSchema.status, 200);
  const rApiAfterPatch = await handleRequest(new Request(`${origin}/api/v1/posts/${apiRecipeId}?lang=en`), ctx);
  const afterPatchJson = await rApiAfterPatch.json();
  assert.equal(afterPatchJson.data.schema_type, 'FAQPage');
  assert.equal(afterPatchJson.data.json_ld.mainEntity.length, 2);

  // 4. Universal WP-Compatible REST Bridge (/wp-json/wp/v2/*) with Basic Auth Application Password
  const basicAuth = 'Basic ' + btoa(`rootadmin:${admin.token}`);
  const rWpDisc = await handleRequest(new Request(`${origin}/wp-json/`), ctx);
  assert.equal(rWpDisc.status, 200);
  const wpDisc = await rWpDisc.json();
  assert.ok(wpDisc.namespaces.includes('wp/v2'));

  const rWpMe = await handleRequest(new Request(`${origin}/wp-json/wp/v2/users/me`, { headers: { Authorization: basicAuth } }), ctx);
  assert.equal(rWpMe.status, 200);
  assert.equal((await rWpMe.json()).slug, 'rootadmin');

  const rWpCreate = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts`, {
      method: 'POST',
      headers: { Authorization: basicAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Published via WP Bridge',
        content: '<p>Hello from n8n/Make automation!</p>',
        excerpt: 'Short summary',
        status: 'publish',
        schema_type: 'HowTo',
        schema_data: { total_time: 'PT10M', steps_text: 'Connect token\nPublish post' },
      }),
    }),
    ctx
  );
  assert.equal(rWpCreate.status, 201);
  const wpCreated = await rWpCreate.json();
  assert.equal(wpCreated.status, 'publish');
  assert.equal(wpCreated.schema_type, 'HowTo');
  assert.equal(wpCreated.json_ld['@type'], 'HowTo');

  // 5. Plugo Speed Connector
  const fdPs = new FormData();
  fdPs.set('enabled', '1');
  fdPs.set('api_url', 'https://api.plugospeed.com');
  fdPs.set('license_key', 'ps_live_secret_987654');
  fdPs.set('webp_on_upload', '1');
  fdPs.set('purge_on_publish', '1');
  const rPs = await handleRequest(
    new Request(`${origin}/api/admin/connectors/plugospeed/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdPs }),
    ctx
  );
  assert.equal(rPs.status, 302);
  const rPsPage = await handleRequest(new Request(`${origin}/admin/connectors?tab=plugospeed`, { headers: { Cookie: admin.cookie } }), ctx);
  const psHtml = await rPsPage.text();
  assert.ok(psHtml.includes('https://api.plugospeed.com'));
  assert.ok(!psHtml.includes('ps_live_secret_987654'), 'Plugo Speed license_key must never be leaked in HTML');

  // 6. Verify LOT6A_EXT 8-language parity
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const lot6aSection = i18nSrc.slice(i18nSrc.indexOf('const LOT6A_EXT = {'));
  const enMatch6a = lot6aSection.match(/en:\s*\{([\s\S]*?)\n  \},/);
  const enKeys6a = [...enMatch6a[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys6a.length >= 15);
  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = lot6aSection.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing LOT6A_EXT block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing6a = enKeys6a.filter((k) => !lKeys.has(k));
    assert.equal(missing6a.length, 0, `LOT6A_EXT ${l} missing keys: ${missing6a.join(', ')}`);
  }
});

test('24. Lot 6B: Forms & Leads Inbox + Opt-In Table of Contents & Social Share SVG Buttons', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. Public Lead Submission (POST /api/leads) + Honeypot skip
  const rSpam = await handleRequest(
    new Request(`${origin}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.50' },
      body: JSON.stringify({ _gotcha: 'bot', email: 'bot@spam.test', message: 'Buy crypto' }),
    }),
    ctx
  );
  assert.equal(rSpam.status, 201);
  assert.equal((await rSpam.json()).id, 0, 'Honeypot must not store lead');

  const rLead = await handleRequest(
    new Request(`${origin}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.51' },
      body: JSON.stringify({
        form_name: 'pricing',
        name: 'Alice',
        email: 'alice@example.com',
        subject: 'Enterprise Plan',
        message: 'Interested in Vyplo Enterprise',
        page_url: '/en/pricing',
      }),
    }),
    ctx
  );
  assert.equal(rLead.status, 201);
  const leadId = (await rLead.json()).id;
  assert.ok(leadId > 0);

  // Admin Inbox & API v1
  const rInbox = await handleRequest(new Request(`${origin}/admin/leads`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rInbox.status, 200);
  assert.ok((await rInbox.text()).includes('alice@example.com'));

  const rApiLeads = await handleRequest(new Request(`${origin}/api/v1/leads`, { headers: { Authorization: `Bearer ${admin.token}` } }), ctx);
  assert.equal(rApiLeads.status, 200);
  assert.equal((await rApiLeads.json()).data[0].email, 'alice@example.com');

  const fdRead = new FormData();
  fdRead.set('id', String(leadId));
  fdRead.set('status', 'read');
  const rMark = await handleRequest(
    new Request(`${origin}/api/admin/leads/status`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdRead }),
    ctx
  );
  assert.equal(rMark.status, 302);
  assert.equal((await ctx.db.first('SELECT status FROM leads WHERE id = ?', [leadId])).status, 'read');

  // 2. Opt-in Table of Contents & Social Share SVG Buttons
  await handleRequest(
    new Request(`${origin}/api/v1/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Editorial Comfort Post',
        slug: 'editorial-comfort',
        status: 'published',
        body_html: '<h2>First &amp; Best Section</h2><p>Alpha</p><h3>Sub Section</h3><p>Beta</p><h2>Second Section</h2><p>Gamma</p>',
      }),
    }),
    ctx
  );

  // Default (disabled)
  const rOff = await handleRequest(new Request(`${origin}/en/editorial-comfort`), ctx);
  const htmlOff = await rOff.text();
  assert.ok(!htmlOff.includes('class="vp-toc"'), 'ToC must be opt-in (hidden by default)');
  assert.ok(!htmlOff.includes('class="vp-share-bar"'), 'Share bar must be opt-in (hidden by default)');

  // Enable in Settings -> Reading
  const fdReading = new FormData();
  fdReading.set('tab', 'reading');
  fdReading.set('posts_per_page', '12');
  fdReading.set('enable_toc', '1');
  fdReading.set('enable_social_share', '1');
  const rReadSave = await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdReading }),
    ctx
  );
  assert.equal(rReadSave.status, 302);

  const rOn = await handleRequest(new Request(`${origin}/en/editorial-comfort`), ctx);
  const htmlOn = await rOn.text();
  assert.ok(htmlOn.includes('class="vp-toc"') && htmlOn.includes('href="#sec-1"') && htmlOn.includes('id="sec-1"'), 'ToC must render and anchor H2/H3');
  assert.ok(htmlOn.includes('First &amp; Best Section') && !htmlOn.includes('First &amp;amp; Best Section'), 'ToC must not double-escape HTML entities');
  assert.ok(htmlOn.includes('class="vp-share-bar"') && htmlOn.includes('data-copy-url='), 'Social Share SVG bar must render');
  assert.ok(htmlOn.includes('Twitter / X') && !htmlOn.includes('<span>X</span>'), 'X share button must not duplicate single X glyph');

  // Custom selectable networks (12 available: select WhatsApp, Telegram, Pinterest, Reddit, Bluesky, Email)
  const fdNets = new FormData();
  fdNets.set('tab', 'reading');
  fdNets.set('posts_per_page', '12');
  fdNets.set('enable_toc', '1');
  fdNets.set('enable_social_share', '1');
  fdNets.set('social_share_networks_submitted', '1');
  for (const net of ['whatsapp', 'telegram', 'pinterest', 'reddit', 'bluesky', 'email']) {
    fdNets.append('social_share_networks[]', net);
  }
  const rNetSave = await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdNets }),
    ctx
  );
  assert.equal(rNetSave.status, 302);
  const htmlNets = await (await handleRequest(new Request(`${origin}/en/editorial-comfort`), ctx)).text();
  assert.ok(htmlNets.includes('WhatsApp') && htmlNets.includes('Telegram') && htmlNets.includes('Pinterest') && htmlNets.includes('Reddit') && htmlNets.includes('Bluesky') && htmlNets.includes('Email'), 'Selected social networks must render');
  assert.ok(!htmlNets.includes('Share on Facebook') && !htmlNets.includes('Share on LinkedIn'), 'Unselected social networks must stay hidden');

  // Contrast guarantee: even dark customizer colors derive dark --surface-alt & explicit [data-theme="light"]/[data-theme="dark"]
  const { renderDefaultStyles } = await import('../src/themes/default/styles.js');
  const darkCustomCss = renderDefaultStyles({ bg: '#061311', surface: '#0c1f1c', text: '#f4f4f5' });
  assert.ok(darkCustomCss.includes('--surface-alt: #18181b;'), 'Dark base theme must automatically derive dark --surface-alt');
  assert.ok(darkCustomCss.includes('[data-theme="light"]') && darkCustomCss.includes('[data-theme="dark"]'), 'Default theme must define explicit light & dark token overrides');

  // 3. Verify LOT6B_EXT 8-language parity
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const lot6bSection = i18nSrc.slice(i18nSrc.indexOf('const LOT6B_EXT = {'));
  const enMatch6b = lot6bSection.match(/en:\s*\{([\s\S]*?)\n  \},/);
  const enKeys6b = [...enMatch6b[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys6b.length >= 15);
  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = lot6bSection.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing LOT6B_EXT block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing6b = enKeys6b.filter((k) => !lKeys.has(k));
    assert.equal(missing6b.length, 0, `LOT6B_EXT ${l} missing keys: ${missing6b.join(', ')}`);
  }
});

test('25. Deep Audit Fixes: 2FA QR Code V7-10 Alignment, Form Error Redirects & Fresh D1 Migrations', async () => {
  // 1. Verify 2FA QR Code V7-10 Alignment Patterns on row/col 6 are NOT skipped by Timing Patterns
  const { generateQrMatrix, renderQrDataUri } = await import('../src/core/qr.js');
  const otpUri = 'otpauth://totp/Vyplo%20Blog:yassine%40vyplo.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Vyplo%20Blog&algorithm=SHA1&digits=6&period=30';
  const qr = generateQrMatrix(otpUri);
  assert.ok(qr.version >= 7, `Expected Version >= 7 for otpauth URI, got V${qr.version}`);
  // For V7 (size=45), alignment centers are [6, 22, 38]; (6, 22) and (22, 6) must have the 5x5 alignment ring!
  const c2 = qr.version === 7 ? 22 : qr.version === 8 ? 24 : qr.version === 9 ? 26 : 28;
  assert.equal(qr.modules[6 * qr.size + c2], 1, 'Alignment center at (6, c2) must be dark');
  assert.equal(qr.modules[5 * qr.size + c2], 0, 'Alignment white ring at (5, c2) must be light (not overwritten)');
  assert.equal(qr.modules[c2 * qr.size + 6], 1, 'Alignment center at (c2, 6) must be dark');
  assert.equal(qr.modules[c2 * qr.size + 5], 0, 'Alignment white ring at (c2, 5) must be light');
  assert.ok(renderQrDataUri(otpUri).startsWith('data:image/svg+xml;base64,'));

  // 2. Verify native browser form error redirects to /admin/users?error=... with HTML banner (no raw JSON page)
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';
  const fdDup = new FormData();
  fdDup.set('username', 'rootadmin');
  fdDup.set('email', 'rootadmin@vyplo.test');
  fdDup.set('password', 'StrongPass!2026');
  const rDupBrowser = await handleRequest(
    new Request(`${origin}/api/admin/users/create`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, Accept: 'text/html,application/xhtml+xml' },
      body: fdDup,
    }),
    ctx
  );
  assert.equal(rDupBrowser.status, 302, 'Browser form submit error must redirect back to /admin/users');
  const loc = rDupBrowser.headers.get('Location');
  assert.ok(loc && loc.startsWith('/admin/users?error='), `Expected /admin/users?error=..., got ${loc}`);
  const rUsersPage = await handleRequest(new Request(`${origin}${loc}`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rUsersPage.status, 200);
  const usersHtml = await rUsersPage.text();
  assert.ok(usersHtml.includes('role="alert"') && usersHtml.includes('Username or email already exists'));

  // 3. Verify all 0001..0008 D1 migrations apply cleanly on a fresh SQLite DB
  const freshDb = new DatabaseSync(':memory:');
  const migFiles = fs.readdirSync(path.resolve('migrations')).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(migFiles.length >= 8);
  for (const mf of migFiles) {
    assert.doesNotThrow(() => freshDb.exec(fs.readFileSync(path.resolve('migrations', mf), 'utf8')), `Migration ${mf} failed on fresh DB`);
  }
  freshDb.close();
});

test('26. Lot 7A–7D Enterprise Suite: Audit Log, Edit Lock, Review Workflow, types.d.ts, ?format=blocks, Pro Collections, Git Schema, Analytics & Ghost/MD Importers', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. Create a draft post as author1, test Edit Lock + Takeover + Review Workflow
  const rPost = await handleRequest(
    new Request(`${origin}/api/v1/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${author1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Lot 7 Architecture Guide',
        slug: 'lot7-architecture-guide',
        status: 'draft',
        body_html: '<h2>Zero Dependencies</h2><p>Edge native CMS.</p><blockquote><p>Fast and clean.</p></blockquote><pre><code>const x = 1;</code></pre><ul><li>Item A</li><li>Item B</li></ul>',
      }),
    }),
    ctx
  );
  assert.equal(rPost.status, 201);
  const postId = (await rPost.json()).id;

  // Author1 acquires lock
  const rLock1 = await handleRequest(
    new Request(`${origin}/api/admin/content/lock`, {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: postId }),
    }),
    ctx
  );
  assert.equal(rLock1.status, 200);
  assert.equal((await rLock1.json()).lockedByOther, false);

  // Admin sees lockedByOther=true, then forces takeover (logged in audit_logs)
  const rLock2 = await handleRequest(
    new Request(`${origin}/api/admin/content/lock`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: postId }),
    }),
    ctx
  );
  assert.equal((await rLock2.json()).lockedByOther, true);

  const rTakeover = await handleRequest(
    new Request(`${origin}/api/admin/content/lock`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: postId, force: true }),
    }),
    ctx
  );
  assert.equal((await rTakeover.json()).lockedByOther, false);

  // Review Workflow: Author1 submits in_review, Admin approves & publishes
  const rSubmitRev = await handleRequest(
    new Request(`${origin}/api/admin/content/review`, {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: postId, action: 'in_review' }),
    }),
    ctx
  );
  assert.equal(rSubmitRev.status, 200);
  assert.equal((await rSubmitRev.json()).review_status, 'in_review');

  const rApprove = await handleRequest(
    new Request(`${origin}/api/admin/content/review`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: postId, action: 'approve_publish' }),
    }),
    ctx
  );
  assert.equal(rApprove.status, 200);
  const appJson = await rApprove.json();
  assert.equal(appJson.status, 'published');
  assert.equal(appJson.review_status, 'approved');

  // Audit Log UI & CSV export contain lock_takeover & review_approved_published
  const rAuditHtml = await handleRequest(new Request(`${origin}/admin/audit-log`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rAuditHtml.status, 200);
  const auditHtml = await rAuditHtml.text();
  assert.ok(auditHtml.includes('content.lock_takeover') && auditHtml.includes('content.review_approved_published'));
  const rAuditCsv = await handleRequest(new Request(`${origin}/api/admin/audit-log/export.csv`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rAuditCsv.status, 200);
  assert.ok((await rAuditCsv.text()).includes('content.review_approved_published'));

  // 2. Lot 7B: ?format=blocks & GET /api/v1/types.d.ts
  const rBlocks = await handleRequest(new Request(`${origin}/api/v1/posts/lot7-architecture-guide?lang=en&format=blocks`), ctx);
  assert.equal(rBlocks.status, 200);
  const blocksData = (await rBlocks.json()).data;
  assert.ok(Array.isArray(blocksData.blocks) && blocksData.blocks.length >= 5);
  assert.equal(blocksData.blocks[0].type, 'heading');
  assert.ok(blocksData.blocks.some((b) => b.type === 'quote') && blocksData.blocks.some((b) => b.type === 'code') && blocksData.blocks.some((b) => b.type === 'list'));

  // 3. Lot 7C: Git Schema Push/Pull + Pro Collection fields (relation, repeater, tags, json) + ?expand=1
  const schemaPayload = {
    collections: [
      {
        slug: 'recipes',
        name: 'Recipes',
        singular_name: 'Recipe',
        description: 'Structured recipes',
        public_archive: true,
        fields: [
          { key: 'related_post', label: 'Related Post', type: 'relation', relation_target: 'posts', multiple: false, required: false },
          { key: 'ingredients', label: 'Ingredients', type: 'repeater', subfields: ['item', 'qty'], required: true },
          { key: 'diet_tags', label: 'Diet Tags', type: 'tags', required: false },
          { key: 'nutrition', label: 'Nutrition', type: 'json', required: false },
        ],
      },
    ],
  };
  const rPush = await handleRequest(
    new Request(`${origin}/api/v1/schema`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(schemaPayload),
    }),
    ctx
  );
  assert.equal(rPush.status, 200);
  assert.equal((await rPush.json()).created, 1);

  const rPull = await handleRequest(new Request(`${origin}/api/v1/schema`, { headers: { Authorization: `Bearer ${admin.token}` } }), ctx);
  assert.equal(rPull.status, 200);
  assert.ok((await rPull.json()).schema.collections.some((c) => c.slug === 'recipes'));

  const rDts = await handleRequest(new Request(`${origin}/api/v1/types.d.ts`), ctx);
  assert.equal(rDts.status, 200);
  const dtsText = await rDts.text();
  assert.ok(dtsText.includes('interface VyploCollectionRecipesData') && dtsText.includes('diet_tags?: string[];'));

  // Create collection item with Pro fields & test ?expand=1
  const rColItem = await handleRequest(
    new Request(`${origin}/api/v1/collections/recipes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Classic Garlic Zucchini',
        slug: 'classic-garlic-zucchini',
        status: 'published',
        data: {
          related_post: postId,
          ingredients: [{ item: 'Zucchini', qty: '500g' }, { item: 'Garlic', qty: '3 cloves' }],
          diet_tags: ['mediterranean', 'quick'],
          nutrition: { kcal: 120 },
        },
      }),
    }),
    ctx
  );
  assert.equal(rColItem.status, 201);

  const rExp = await handleRequest(new Request(`${origin}/api/v1/collections/recipes/classic-garlic-zucchini?expand=1`), ctx);
  assert.equal(rExp.status, 200);
  const expJson = (await rExp.json()).data;
  assert.equal(expJson.expanded.related_post.slug, 'lot7-architecture-guide');
  assert.deepEqual(expJson.data.diet_tags, ['mediterranean', 'quick']);
  assert.equal(expJson.data.ingredients.length, 2);

  // 4. Lot 7D: Opt-in Cookie-Free Internal Analytics + Ghost JSON & Markdown Importers
  const fdAn = new FormData();
  fdAn.set('tab', 'analytics');
  fdAn.set('enable_internal_analytics', '1');
  await handleRequest(new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdAn }), ctx);

  await handleRequest(
    new Request(`${origin}/en/lot7-architecture-guide`, {
      headers: { 'User-Agent': 'Mozilla/5.0 RealBrowser', Referer: 'https://news.ycombinator.com/item?id=123' },
    }),
    ctx
  );
  const rAnApi = await handleRequest(new Request(`${origin}/api/v1/analytics?days=30`, { headers: { Authorization: `Bearer ${admin.token}` } }), ctx);
  assert.equal(rAnApi.status, 200);
  const anData = (await rAnApi.json()).data;
  assert.ok(anData.totalViews >= 1);
  assert.ok(anData.topReferrers.some((r) => r.referrer_host === 'news.ycombinator.com'));

  // Ghost JSON Import
  const ghostJson = JSON.stringify({
    db: [{ data: { posts: [{ title: 'Migrated from Ghost', slug: 'migrated-ghost', status: 'published', html: '<p>Hello from Ghost!</p>' }] } }],
  });
  const fdGhost = new FormData();
  fdGhost.set('lang', 'en');
  fdGhost.set('ghost', new File([ghostJson], 'ghost-export.json', { type: 'application/json' }));
  const rGhost = await handleRequest(
    new Request(`${origin}/api/admin/import/ghost`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' }, body: fdGhost }),
    ctx
  );
  assert.equal(rGhost.status, 200);
  assert.equal((await rGhost.json()).importedPosts, 1);

  // Markdown + Frontmatter Import
  const fdMd = new FormData();
  fdMd.set('lang', 'en');
  fdMd.set('markdown_text', '---\ntitle: Hello Markdown\nslug: hello-markdown\nstatus: published\n---\n\n## Intro\nBuilt with **Vyplo**.');
  const rMd = await handleRequest(
    new Request(`${origin}/api/admin/import/markdown`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' }, body: fdMd }),
    ctx
  );
  assert.equal(rMd.status, 200);
  assert.equal((await rMd.json()).importedPosts, 1);

  // 5. Verify LOT7_EXT 8-language parity
  const i18nSrc = fs.readFileSync(path.resolve('src/core/admin-i18n.js'), 'utf8');
  const lot7Section = i18nSrc.slice(i18nSrc.indexOf('const LOT7_EXT = {'));
  const enMatch7 = lot7Section.match(/en:\s*\{([\s\S]*?)\n  \},/);
  const enKeys7 = [...enMatch7[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
  assert.ok(enKeys7.length >= 30);
  for (const l of ['fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de']) {
    const m = lot7Section.match(new RegExp(`\\b${l}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    assert.ok(m, `Missing LOT7_EXT block for ${l}`);
    const lKeys = new Set([...m[1].matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)].map((x) => x[1]));
    const missing7 = enKeys7.filter((k) => !lKeys.has(k));
    assert.equal(missing7.length, 0, `LOT7_EXT ${l} missing keys: ${missing7.join(', ')}`);
  }
});

test('27. Lot 8 (8A–8F): Editor Pro, Ecosystem/Profile/Menus/Analytics/Tables, Forms & Media Focal/Folders, DEMO_MODE, SEO/GEO Pro & PlugoSPEED v2', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo Lot 8 Lab',
    tagline: 'Edge-first multilingual CMS',
    admin_lang: 'en',
    primary_author_lang: 'en',
    whats_new_remote_feed: false,
  });
  await setSetting(ctx, 'seo_global', {
    allow_indexing: true,
    default_og_image: '',
    robots_txt: `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml`,
  });

  // =========================================================================
  // 1. Lot 8A: Editor Pro (Live Preview, API tab, Inline Feature, SEO Donut,
  //    Snippet & Schema Modals, Slug Lock/Unlock on Published Edit)
  // =========================================================================
  const rNewEditor = await handleRequest(
    new Request(`${origin}/admin/posts/new`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rNewEditor.status, 200);
  const newEditorHtml = await rNewEditor.text();
  assert.ok(newEditorHtml.includes('id="g-toggle-live-preview"'), 'Editor must include Split Live Preview toggle');
  assert.ok(newEditorHtml.includes('id="g-live-preview"'), 'Editor must include Split Live Preview pane');
  assert.ok(newEditorHtml.includes('data-insp-tab="api"'), 'Editor inspector must include API tab');
  assert.ok(newEditorHtml.includes('id="ed-inline-feature-btn"'), 'Editor must include + Add feature image button');
  assert.ok(newEditorHtml.includes('id="ed-seo-donut"'), 'Editor must include interactive 4-pillar SEO/GEO donut');
  assert.ok(newEditorHtml.includes('id="ed-snippet-modal"'), 'Editor must include Snippet preview modal');
  assert.ok(newEditorHtml.includes('id="ed-schema-modal"'), 'Editor must include Schema builder modal');

  // Create a published post and verify Slug Lock/Unlock on edit
  const rPub8a = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'Best 7 Edge CMS Tips for 2026',
            slug: 'edge-cms-tips',
            seo_title: 'Best 7 Edge CMS Tips for 2026',
            seo_description: 'Learn the 7 best edge CMS tips for blazing fast multilingual publishing with Vyplo in 2026.',
            focus_keyword: 'edge cms',
            body_html:
              '<p>An edge cms delivers sub-50ms TTFB globally across 300+ cities in 2026.</p>' +
              '<h2>Why choose an edge cms?</h2>' +
              '<p>Modern teams adopt an edge cms to eliminate origin bottlenecks.</p>' +
              '<ul><li>Zero runtime dependencies</li><li>Global SQLite &amp; D1</li></ul>' +
              '<h2>How to deploy an edge cms?</h2>' +
              '<p>Read our <a href="/en/docs">internal docs</a> and <a href="https://web.dev/vitals/">Web Vitals guide</a>.</p>',
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(rPub8a.status, 200);
  const pub8aId = (await rPub8a.json()).content_id;

  const rEdit8a = await handleRequest(
    new Request(`${origin}/admin/posts/edit/${pub8aId}`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rEdit8a.status, 200);
  const edit8aHtml = await rEdit8a.text();
  assert.ok(edit8aHtml.includes('ed-slug-unlock-btn'), 'Published post edit must render Slug lock/unlock button');
  assert.ok(edit8aHtml.includes('data-slug-locked="1"'), 'Published post slug input must default to locked');

  // =========================================================================
  // 2. Lot 8B: What's New, Profile Bio/Website/Location, Menus target/link_type,
  //    Analytics Comment Card & Table Column Picker + Sortable Headers
  // =========================================================================
  const rWhatsNew = await handleRequest(
    new Request(`${origin}/admin/whats-new`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rWhatsNew.status, 200);
  const whatsNewHtml = await rWhatsNew.text();
  assert.ok(whatsNewHtml.includes('v1.0.0'), "What's New must render release timeline");
  assert.ok(
    whatsNewHtml.includes('FSL-1.1-MIT') && whatsNewHtml.includes('Node.js 22+'),
    "What's New must render system environment card"
  );

  // Profile save bio, website, location
  const profFd = new FormData();
  profFd.set('display_name', 'Root Admin');
  profFd.set('color_scheme', 'emerald');
  profFd.set('bio', 'Principal edge architect building Vyplo.');
  profFd.set('website', 'https://vyplo.dev');
  profFd.set('location', 'Paris, France');
  const rProfSave = await handleRequest(
    new Request(`${origin}/api/admin/profile/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: profFd,
    }),
    ctx
  );
  assert.equal(rProfSave.status, 302);
  const rProfPage = await handleRequest(
    new Request(`${origin}/admin/profile`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rProfPage.status, 200);
  const profHtml = await rProfPage.text();
  assert.ok(profHtml.includes('Principal edge architect building Vyplo.'), 'Profile must render saved bio');
  assert.ok(profHtml.includes('https://vyplo.dev'), 'Profile must render saved website');
  assert.ok(profHtml.includes('Paris, France'), 'Profile must render saved location');

  // Menus save preserves target: '_blank' and link_type
  const rMenuSave = await handleRequest(
    new Request(`${origin}/api/admin/menus/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        location: 'primary',
        lang: 'en',
        items: [
          { label: 'Edge Tips', url: '/en/edge-cms-tips', target: '', link_type: 'post' },
          { label: 'GitHub Repo', url: 'https://github.com/vyplocms/vyplo', target: '_blank', link_type: 'external' },
        ],
      }),
    }),
    ctx
  );
  assert.equal(rMenuSave.status, 200);
  const menuRow = await ctx.db.first("SELECT items_json FROM menus WHERE location = 'primary' AND lang = 'en'");
  const savedMenuItems = JSON.parse(menuRow.items_json);
  assert.equal(savedMenuItems[0].link_type, 'post');
  assert.equal(savedMenuItems[1].target, '_blank');
  assert.equal(savedMenuItems[1].link_type, 'external');

  const rMenusPage = await handleRequest(
    new Request(`${origin}/admin/menus?location=primary&lang=en`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rMenusPage.status, 200);
  const menusHtml = await rMenusPage.text();
  assert.ok(menusHtml.includes('GitHub Repo') && menusHtml.includes('_blank'), 'Menus UI must reflect saved menu item');

  // Analytics renders Comment Analytics card
  const rAnalytics = await handleRequest(
    new Request(`${origin}/admin/analytics`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rAnalytics.status, 200);
  assert.ok((await rAnalytics.text()).includes('Comment Analytics'), 'Analytics must render Comment Analytics card');

  // Posts table renders Columns picker & sortable headers
  const rPostsList = await handleRequest(
    new Request(`${origin}/admin/posts`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rPostsList.status, 200);
  const postsListHtml = await rPostsList.text();
  assert.ok(postsListHtml.includes('vp-col-picker-wrap') && postsListHtml.includes('Columns ▾'), 'Posts table must render Columns picker');
  assert.ok(postsListHtml.includes('vp-sortable-th'), 'Posts table must render sortable column headers');

  // =========================================================================
  // 3. Lot 8C: Visual Form Builder & Media Focal Point / Folders
  // =========================================================================
  const rFormSave = await handleRequest(
    new Request(`${origin}/api/admin/forms/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Enterprise Demo Request',
        slug: 'enterprise-demo',
        submit_label: 'Request Demo',
        confirmation_type: 'message',
        confirmation_message: 'Thanks! Our solutions team will reach out shortly.',
        fields: [
          { name: 'name', label: 'Full Name', type: 'text', required: true, width: 50 },
          { name: 'email', label: 'Work Email', type: 'email', required: true, width: 50 },
          { name: 'plan', label: 'Plan Tier', type: 'select', required: true, options: ['Starter', 'Enterprise'] },
        ],
        email_rules: [
          {
            to: 'sales@vyplo.test',
            reply_to: '{{email}}',
            subject: 'New lead from {{name}}',
            message: 'Hello team,\nLead: {{name}}\n\n{{*table}}',
          },
        ],
        is_active: true,
      }),
    }),
    ctx
  );
  assert.equal(rFormSave.status, 200);
  const savedForm = (await rFormSave.json()).form;
  assert.equal(savedForm.slug, 'enterprise-demo');
  assert.equal(savedForm.fields.length, 3);

  // Admin forms UI renders saved form
  const rFormsAdmin = await handleRequest(
    new Request(`${origin}/admin/forms`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rFormsAdmin.status, 200);
  assert.ok((await rFormsAdmin.text()).includes('Enterprise Demo Request'));

  // Public form schema endpoint (CORS *, no email_rules leak)
  const rFormPublic = await handleRequest(new Request(`${origin}/api/forms/enterprise-demo`), ctx);
  assert.equal(rFormPublic.status, 200);
  assert.equal(rFormPublic.headers.get('Access-Control-Allow-Origin'), '*');
  const pubFormJson = await rFormPublic.json();
  assert.equal(pubFormJson.form.slug, 'enterprise-demo');
  assert.equal(pubFormJson.form.fields.length, 3);
  assert.equal(pubFormJson.form.email_rules, undefined, 'Public form spec must never leak email_rules');

  // Validation rejects missing required fields (400)
  const rFormBad = await handleRequest(
    new Request(`${origin}/api/forms/enterprise-demo/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.81' },
      body: JSON.stringify({ name: 'Ada Lovelace' }),
    }),
    ctx
  );
  assert.equal(rFormBad.status, 400);
  const formBadJson = await rFormBad.json();
  assert.equal(formBadJson.ok, false);
  assert.ok(formBadJson.errors.email && formBadJson.errors.plan, 'Missing required email & plan must be flagged');

  // Valid submission persists into leads with payload_json
  const rFormOk = await handleRequest(
    new Request(`${origin}/api/forms/enterprise-demo/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.82' },
      body: JSON.stringify({ name: 'Ada Lovelace', email: 'ada@analytical.example', plan: 'Enterprise' }),
    }),
    ctx
  );
  assert.equal(rFormOk.status, 201);
  const formOkJson = await rFormOk.json();
  assert.equal(formOkJson.ok, true);
  assert.equal(formOkJson.confirmation_message, 'Thanks! Our solutions team will reach out shortly.');
  const leadRow = await ctx.db.first('SELECT form_name, name, email, payload_json FROM leads WHERE id = ?', [formOkJson.id]);
  assert.equal(leadRow.form_name, 'enterprise-demo');
  assert.equal(leadRow.name, 'Ada Lovelace');
  assert.equal(leadRow.email, 'ada@analytical.example');
  const leadPayload = JSON.parse(leadRow.payload_json);
  assert.equal(leadPayload.fields.plan, 'Enterprise');

  // renderFormEmailTemplate safe substitution ({{name}} & {{*table}}) + XSS escaping
  const renderedHtml = renderFormEmailTemplate(
    'Lead: {{name}}\n\n{{*table}}',
    { name: 'Ada <script>alert(1)</script>', plan: 'Enterprise' },
    { html: true }
  );
  assert.ok(renderedHtml.includes('Ada &lt;script&gt;alert(1)&lt;/script&gt;'), 'Template must escape HTML in {{name}}');
  assert.ok(renderedHtml.includes('<table') && renderedHtml.includes('Enterprise'), 'Template must render HTML table for {{*table}}');
  assert.ok(!renderedHtml.includes('<script>'), 'Raw <script> tag must never appear in rendered HTML email');

  // Media focal point & folders
  const mHeroIns = await ctx.db.run(
    `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, alt_text, title, uploaded_by, robots_noimageindex)
     VALUES ('2026/hero-banner.webp', 'hero-banner.webp', 'webp', 'image/webp', 'image', 4096, 'Hero banner', 'Hero Banner', ?, 0)`,
    [admin.id]
  );
  const heroMediaId = Number(mHeroIns.lastRowId);
  await ctx.db.run(
    `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, alt_text, title, uploaded_by, robots_noimageindex)
     VALUES ('2026/other-asset.webp', 'other-asset.webp', 'webp', 'image/webp', 'image', 2048, 'Other', 'Other Asset', ?, 0)`,
    [admin.id]
  );

  const rFocal = await handleRequest(
    new Request(`${origin}/api/admin/media/focal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: heroMediaId, focal_x: 25, focal_y: 75 }),
    }),
    ctx
  );
  assert.equal(rFocal.status, 200);
  assert.deepEqual(await rFocal.json(), { ok: true, id: heroMediaId, focal_x: 25, focal_y: 75 });

  const rMeta = await handleRequest(
    new Request(`${origin}/api/admin/media/meta`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: heroMediaId, alt_text: 'Hero banner updated', title: 'Hero Banner', folder: 'hero/2027' }),
    }),
    ctx
  );
  assert.equal(rMeta.status, 200);
  const metaJson = await rMeta.json();
  assert.equal(metaJson.folder, 'hero/2027');
  assert.equal(metaJson.focal_x, 25);
  assert.equal(metaJson.focal_y, 75);

  const rMediaFilter = await handleRequest(
    new Request(`${origin}/admin/media?folder=hero/2027`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rMediaFilter.status, 200);
  const mediaFilterHtml = await rMediaFilter.text();
  assert.ok(mediaFilterHtml.includes('hero-banner.webp'), 'Folder filter must include matching media item');
  assert.ok(!mediaFilterHtml.includes('other-asset.webp'), 'Folder filter must exclude non-matching media items');

  // Unauthenticated /api/v1/media must hide unattached media
  const rV1MediaAnonBefore = await handleRequest(new Request(`${origin}/api/v1/media`), ctx);
  assert.equal(rV1MediaAnonBefore.status, 200);
  const anonBeforeData = (await rV1MediaAnonBefore.json()).data;
  assert.equal(
    anonBeforeData.some((m) => Number(m.id) === heroMediaId),
    false,
    'Unauthenticated /api/v1/media must hide unattached media'
  );

  // Admin Bearer token sees all media including focal_point & folder
  const rV1MediaAdmin = await handleRequest(
    new Request(`${origin}/api/v1/media`, { headers: { Authorization: `Bearer ${admin.token}` } }),
    ctx
  );
  assert.equal(rV1MediaAdmin.status, 200);
  const v1AdminHero = (await rV1MediaAdmin.json()).data.find((m) => Number(m.id) === heroMediaId);
  assert.ok(v1AdminHero, 'Authenticated admin must see hero media in /api/v1/media');
  assert.deepEqual(v1AdminHero.focal_point, { x: 25, y: 75 });
  assert.equal(v1AdminHero.folder, 'hero/2027');

  // Attaching heroMediaId to a published post exposes it publicly while unattached media remains hidden
  await ctx.db.run('UPDATE content SET featured_media_id = ? WHERE id = ?', [heroMediaId, pub8aId]);
  const rV1Media = await handleRequest(new Request(`${origin}/api/v1/media`), ctx);
  assert.equal(rV1Media.status, 200);
  const v1PubData = (await rV1Media.json()).data;
  const v1Hero = v1PubData.find((m) => Number(m.id) === heroMediaId);
  assert.ok(v1Hero, 'Media attached to a published post must appear in public /api/v1/media');
  assert.equal(
    v1PubData.some((m) => m.file_name === 'other-asset.webp'),
    false,
    'Unattached media must remain hidden from unauthenticated /api/v1/media'
  );
  assert.deepEqual(v1Hero.focal_point, { x: 25, y: 75 });
  assert.equal(v1Hero.folder, 'hero/2027');

  // =========================================================================
  // 4. Lot 8D: DEMO_MODE Sandbox Login, Banner & Destructive Guard
  // =========================================================================
  assert.equal(isDemoMode(ctx), false, 'isDemoMode must be false by default');
  const { ctx: demoCtx } = createIsolatedEnv();
  demoCtx.env = { DEMO_MODE: '1' };
  assert.equal(isDemoMode(demoCtx), true, 'isDemoMode must be true when DEMO_MODE=1');

  const rDemoGet = await handleRequest(
    new Request(`${origin}/demo`, { headers: { 'X-Forwarded-For': '198.51.100.83' } }),
    demoCtx
  );
  assert.equal(rDemoGet.status, 302);
  assert.equal(rDemoGet.headers.get('Location'), '/admin');
  const demoCookie = (rDemoGet.headers.get('Set-Cookie') || '').split(';')[0];
  assert.ok(demoCookie.length > 0, 'GET /demo must issue a session cookie');

  const rDemoPost = await handleRequest(
    new Request(`${origin}/api/demo/login`, {
      method: 'POST',
      headers: { Origin: origin, 'X-Forwarded-For': '198.51.100.84' },
    }),
    demoCtx
  );
  assert.equal(rDemoPost.status, 302);
  assert.equal(rDemoPost.headers.get('Location'), '/admin');

  const rDemoDash = await handleRequest(
    new Request(`${origin}/admin`, { headers: { Cookie: demoCookie } }),
    demoCtx
  );
  assert.equal(rDemoDash.status, 200);
  const demoDashHtml = await rDemoDash.text();
  assert.ok(demoDashHtml.includes('data-vyplo-demo-banner="1"'), 'Demo admin shell must render Demo Mode banner');

  // =========================================================================
  // 5. Lot 8E: Rank Math-Beating SEO & GEO Suite
  // =========================================================================
  const seoScoreRes = computeSeoScore({
    title: 'Best 7 Edge CMS Tips for 2026',
    slug: 'edge-cms-tips',
    seoTitle: 'Best 7 Edge CMS Tips for 2026',
    seoDescription: 'Learn the 7 best edge CMS tips for blazing fast multilingual publishing with Vyplo in 2026.',
    focusKeyword: 'edge cms',
    hasFeaturedMedia: true,
    siteUrl: origin,
    bodyHtml:
      '<p>An edge cms delivers 40ms latency in 2026 with zero dependencies.</p>' +
      '<h2>Why use an edge cms?</h2>' +
      '<p>Teams pick an edge cms for speed and portability across clouds.</p>' +
      '<ul><li>Instant deploys</li><li>Built-in GEO</li></ul>' +
      '<h2>How does an edge cms scale?</h2>' +
      '<p>See <a href="/en/docs">docs</a> and <a href="https://web.dev/">Web.dev</a> plus <img src="/media/a.webp" alt="edge cms architecture">.</p>',
  });
  assert.equal(typeof seoScoreRes.score, 'number');
  assert.ok(seoScoreRes.score >= 70, `Expected high SEO score, got ${seoScoreRes.score}`);
  assert.equal(typeof seoScoreRes.geoScore, 'number');
  assert.ok(seoScoreRes.geoScore >= 80, `Expected high GEO score, got ${seoScoreRes.geoScore}`);
  assert.ok(seoScoreRes.categories.basic && seoScoreRes.categories.additional && seoScoreRes.categories.title_readability && seoScoreRes.categories.content_readability);
  assert.ok(Array.isArray(seoScoreRes.geoChecks) && seoScoreRes.geoChecks.length === 5);
  assert.ok(seoScoreRes.pixelWidths.titlePx > 0 && seoScoreRes.pixelWidths.descPx > 0);
  assert.ok(seoScoreRes.keywordDensity > 0);
  assert.equal(seoScoreRes.doFollowExternalLinks, 1);

  // buildEntryJsonLd across new Lot 8E rich schema types + Custom JSON-LD
  assert.ok(VALID_SCHEMA_TYPES.length >= 16);
  const schemaSamples = [
    ['Course', { provider: 'Vyplo Academy', course_mode: 'online', duration: 'PT4H', price: '0', currency: 'USD' }, 'Course'],
    ['Event', { start_date: '2026-09-01T09:00:00Z', location_name: 'Edge Summit', price: '99', currency: 'USD' }, 'Event'],
    ['JobPosting', { company: 'Vyplo Labs', location: 'Remote', employment_type: 'FULL_TIME', salary: '140000', salary_currency: 'USD', remote: 'yes' }, 'JobPosting'],
    ['Book', { author_name: 'Ada Author', isbn: '978-3-16-148410-0', publisher_name: 'Edge Press', book_format: 'EBook' }, 'Book'],
    ['Dataset', { creator: 'Open Telemetry Lab', version: '2.0', license: 'https://creativecommons.org/licenses/by/4.0/' }, 'Dataset'],
    ['FactCheck', { claim_reviewed: 'Edge CMS requires zero servers', rating_value: '5', rating_label: 'True' }, 'ClaimReview'],
    ['LocalBusiness', { business_name: 'Vyplo Bistro', address: '42 Rue de Rivoli, Paris', phone: '+33142685500', geo_lat: '48.8566', geo_lng: '2.3522' }, 'LocalBusiness'],
    ['Person', { person_name: 'Grace Hopper', job_title: 'Rear Admiral', works_for: 'US Navy' }, 'Person'],
    ['SoftwareApplication', { os: 'Web, Linux', category: 'DeveloperApplication', software_version: '1.0.0', price: '0', currency: 'USD' }, 'SoftwareApplication'],
    ['VideoObject', { video_url: 'https://cdn.example.com/demo.mp4', duration: 'PT3M', upload_date: '2026-12-01' }, 'VideoObject'],
    ['Custom', { custom_json: JSON.stringify({ '@type': 'Service', name: 'Managed Edge CMS', provider: { '@type': 'Organization', name: 'Vyplo' } }) }, 'Service'],
  ];
  for (const [schemaType, schemaData, expectedAtType] of schemaSamples) {
    const ld = buildEntryJsonLd(
      {
        title: `Sample ${schemaType}`,
        slug: `sample-${schemaType.toLowerCase()}`,
        summary: `Summary for ${schemaType}`,
        schema_type: schemaType,
        schema_data_json: JSON.stringify(schemaData),
      },
      { siteUrl: origin, siteName: 'Vyplo Lot 8 Lab', lang: 'en' }
    );
    assert.ok(ld && ld['@context'] === 'https://schema.org', `Schema ${schemaType} must emit valid @context`);
    assert.equal(ld['@type'], expectedAtType, `Schema ${schemaType} must emit @type=${expectedAtType}`);
  }

  // GET /admin/seo renders all 7 tabs & analyzer tab renders #vp-seo-analyzer-donut
  const rSeoHub = await handleRequest(
    new Request(`${origin}/admin/seo`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rSeoHub.status, 200);
  const seoHubHtml = await rSeoHub.text();
  for (const tabKey of ['modules', 'titles', 'geo', 'robots', 'indexnow', 'headers', 'analyzer']) {
    assert.ok(seoHubHtml.includes(`/admin/seo?tab=${tabKey}`), `SEO Hub must render tab link for ${tabKey}`);
  }
  const rSeoAnalyzer = await handleRequest(
    new Request(`${origin}/admin/seo?tab=analyzer`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rSeoAnalyzer.status, 200);
  assert.ok((await rSeoAnalyzer.text()).includes('id="vp-seo-analyzer-donut"'), 'SEO Analyzer tab must render donut');

  // POST /api/admin/seo/pro saves Title Separator, AI Crawlers, Edge Headers, IndexNow + Regenerates Key
  const rSeoProSave = await handleRequest(
    new Request(`${origin}/api/admin/seo/pro`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title_separator: '|',
        llms_intro: 'Authoritative edge CMS documentation.',
        ai_crawlers: { GPTBot: 'disallow', ClaudeBot: 'allow', PerplexityBot: 'allow' },
        indexnow_enabled: true,
        edge_headers: {
          html_cache_control: 'public, max-age=120, s-maxage=600',
          hsts_enabled: true,
          referrer_policy: 'same-origin',
          permissions_policy: 'camera=(), microphone=()',
          x_robots_rules: [{ prefix: '/en/edge-cms-tips', value: 'index, follow' }],
        },
      }),
    }),
    ctx
  );
  assert.equal(rSeoProSave.status, 200);
  const seoProJson = await rSeoProSave.json();
  assert.equal(seoProJson.config.title_separator, '|');
  assert.equal(seoProJson.config.ai_crawlers.GPTBot, 'disallow');
  assert.equal(seoProJson.config.indexnow_enabled, true);

  const rRegenKey = await handleRequest(
    new Request(`${origin}/api/admin/seo/pro`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'regenerate_key' }),
    }),
    ctx
  );
  assert.equal(rRegenKey.status, 200);
  const indexNowKey = (await rRegenKey.json()).indexnow_key;
  assert.ok(/^[a-f0-9]{32}$/i.test(indexNowKey), 'Regenerated IndexNow key must be 32-char hex');

  // GET /{key}.txt returns exact key text
  const rKeyFile = await handleRequest(new Request(`${origin}/${indexNowKey}.txt`), ctx);
  assert.equal(rKeyFile.status, 200);
  assert.equal(await rKeyFile.text(), indexNowKey);

  // GET /robots.txt includes AI crawler blocks
  const rRobots = await handleRequest(new Request(`${origin}/robots.txt`), ctx);
  assert.equal(rRobots.status, 200);
  const robotsText = await rRobots.text();
  assert.ok(robotsText.includes('User-agent: GPTBot\nDisallow: /'), 'robots.txt must include GPTBot disallow rule');

  // GET /llms.txt and GET /llms-full.txt return 200
  const rLlms = await handleRequest(new Request(`${origin}/llms.txt`), ctx);
  assert.equal(rLlms.status, 200);
  assert.ok((await rLlms.text()).includes('edge-cms-tips'));

  const rLlmsFull = await handleRequest(new Request(`${origin}/llms-full.txt`), ctx);
  assert.equal(rLlmsFull.status, 200);
  const llmsFullText = await rLlmsFull.text();
  assert.ok(llmsFullText.includes('Authoritative edge CMS documentation.') && llmsFullText.includes('Best 7 Edge CMS Tips for 2026'));

  // Public page response includes configured Edge headers
  const rPubPage = await handleRequest(new Request(`${origin}/en/edge-cms-tips`), ctx);
  assert.equal(rPubPage.status, 200);
  assert.equal(rPubPage.headers.get('Referrer-Policy'), 'same-origin');
  assert.equal(rPubPage.headers.get('Strict-Transport-Security'), 'max-age=31536000; includeSubDomains');
  assert.equal(rPubPage.headers.get('X-Robots-Tag'), 'index, follow');
  assert.ok((rPubPage.headers.get('Cache-Control') || '').includes('max-age=120'));

  // POST /api/admin/seo/test-robots RFC 9309 evaluation
  const sampleRobots = 'User-agent: *\nDisallow: /private/\nAllow: /private/public-doc\n\nUser-agent: GPTBot\nDisallow: /\n';
  const rTestAllow = await handleRequest(
    new Request(`${origin}/api/admin/seo/test-robots`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ robotsTxt: sampleRobots, url: '/private/public-doc', userAgent: '*' }),
    }),
    ctx
  );
  assert.equal(rTestAllow.status, 200);
  assert.equal((await rTestAllow.json()).allowed, true, 'Longer Allow rule must beat shorter Disallow rule');

  const rTestDisallow = await handleRequest(
    new Request(`${origin}/api/admin/seo/test-robots`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ robotsTxt: sampleRobots, url: '/en/edge-cms-tips', userAgent: 'GPTBot' }),
    }),
    ctx
  );
  assert.equal(rTestDisallow.status, 200);
  assert.equal((await rTestDisallow.json()).allowed, false, 'GPTBot-specific Disallow: / must block GPTBot');

  // GET /api/admin/seo/check-keyword detects duplicate focus_keyword
  const rKwDup = await handleRequest(
    new Request(`${origin}/api/admin/seo/check-keyword?keyword=${encodeURIComponent('edge cms')}&lang=en`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rKwDup.status, 200);
  const kwDupJson = await rKwDup.json();
  assert.equal(kwDupJson.duplicate, true);
  assert.ok(kwDupJson.matches.some((m) => Number(m.id) === pub8aId));

  const rKwExcl = await handleRequest(
    new Request(`${origin}/api/admin/seo/check-keyword?keyword=${encodeURIComponent('edge cms')}&lang=en&exclude_id=${pub8aId}`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rKwExcl.status, 200);
  assert.equal((await rKwExcl.json()).duplicate, false, 'exclude_id must exclude current post from duplicate detection');

  // Redirects 410 Gone & 451 Unavailable For Legal Reasons with empty target
  const r410Create = await handleRequest(
    new Request(`${origin}/api/admin/redirects/create`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from_path: '/removed-legacy-post', to_path: '', status_code: 410 }),
    }),
    ctx
  );
  assert.equal(r410Create.status, 201);
  const r410Hit = await handleRequest(new Request(`${origin}/removed-legacy-post`), ctx);
  assert.equal(r410Hit.status, 410);

  const r451Create = await handleRequest(
    new Request(`${origin}/api/admin/redirects/create`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from_path: '/dmca-takedown-item', to_path: '', status_code: 451 }),
    }),
    ctx
  );
  assert.equal(r451Create.status, 201);
  const r451Hit = await handleRequest(new Request(`${origin}/dmca-takedown-item`), ctx);
  assert.equal(r451Hit.status, 451);

  // Inline content redirect via POST /api/admin/content/save
  const rInlineRedirSave = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        inline_redirect: { enabled: true, status_code: 301, to_path: '/en/edge-cms-tips' },
        translations: {
          en: { title: 'Moved Announcement', slug: 'moved-announcement', body_html: '<p>Moved.</p>' },
        },
      }),
    }),
    ctx
  );
  assert.equal(rInlineRedirSave.status, 200);
  const rInlineHit = await handleRequest(new Request(`${origin}/en/moved-announcement`), ctx);
  assert.equal(rInlineHit.status, 301);
  assert.equal(rInlineHit.headers.get('Location'), '/en/edge-cms-tips');

  // =========================================================================
  // 6. Lot 8F: PlugoSPEED v2 (AVIF, Delay JS, Exact Branding, Cloud Actions)
  // =========================================================================
  const psFd = new FormData();
  psFd.set('enabled', '1');
  psFd.set('api_url', 'https://api.plugospeed.example');
  psFd.set('license_key', 'ps_live_lot8f_token');
  psFd.set('webp_on_upload', '1');
  psFd.set('purge_on_publish', '1');
  psFd.set('target_format', 'avif');
  psFd.set('delay_js_enabled', '1');
  const rPsSave = await handleRequest(
    new Request(`${origin}/api/admin/connectors/plugospeed/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: psFd,
    }),
    ctx
  );
  assert.equal(rPsSave.status, 302);
  const psCfg = await getPlugoSpeedConfig(ctx);
  assert.equal(psCfg.target_format, 'avif');
  assert.equal(psCfg.delay_js_enabled, true);

  const rPsPage = await handleRequest(
    new Request(`${origin}/admin/connectors?tab=plugospeed`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rPsPage.status, 200);
  const psHtml = await rPsPage.text();
  assert.ok(psHtml.includes('PlugoSPEED'), 'Connectors tab must render exact PlugoSPEED branding');
  assert.ok(!psHtml.includes('Plugo Speed'), 'Connectors tab must contain zero legacy "Plugo Speed" strings');
  assert.ok(psHtml.includes('id="ps-validate-btn"'), 'PlugoSPEED tab must render Validate License button');
  assert.ok(psHtml.includes('id="ps-preload-btn"'), 'PlugoSPEED tab must render Preload Sitemap button');
  assert.ok(psHtml.includes('id="ps-score-btn"'), 'PlugoSPEED tab must render Check PageSpeed Score button');
});

test('28. Forms Pro (WPForms-Killer): 11 fields, Conditional Logic, 6 Templates, Smart Tags, /forms/:slug Preview, Embed-to-Page, SSR Shortcode & Per-Form CSV', async () => {
  // 1. Verify FORM_TEMPLATES (6 starter templates) & quote conditional logic on other_details
  assert.equal(FORM_TEMPLATES.length, 6, 'FORM_TEMPLATES must contain exactly 6 starter templates');
  assert.deepEqual(
    FORM_TEMPLATES.map((t) => t.id),
    ['contact', 'quote', 'newsletter', 'support', 'event', 'feedback']
  );
  const quoteTpl = FORM_TEMPLATES.find((t) => t.id === 'quote');
  assert.ok(quoteTpl, 'quote template must exist');
  const quoteOtherField = quoteTpl.fields.find((f) => f.name === 'other_details');
  assert.ok(quoteOtherField, 'quote template must define other_details field');
  assert.equal(quoteOtherField.required, true);
  assert.deepEqual(quoteOtherField.condition, {
    enabled: true,
    field: 'service',
    operator: 'equals',
    value: 'Other',
  });
  assert.deepEqual(VALID_FIELD_TYPES, [
    'text',
    'email',
    'phone',
    'url',
    'number',
    'date',
    'textarea',
    'select',
    'radio',
    'checkbox',
    'hidden',
  ]);

  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo Pro Site',
    admin_lang: 'en',
    primary_author_lang: 'en',
    default_lang: 'en',
  });

  // 2. Save a form containing all 11 field types + conditional required field (other_details when service === 'Other')
  const slug = 'pro-inquiry';
  const allFields = [
    { name: 'name', label: 'Full Name', type: 'text', required: true, width: 50, placeholder: 'Ada Lovelace' },
    { name: 'email', label: 'Work Email', type: 'email', required: true, width: 50, placeholder: 'ada@example.com' },
    { name: 'phone', label: 'Phone Number', type: 'phone', required: false, width: 50, placeholder: '+1 555 010 2026' },
    { name: 'portfolio_url', label: 'Company Website', type: 'url', required: false, width: 50, placeholder: 'https://example.com' },
    { name: 'team_size', label: 'Team Size', type: 'number', required: true, width: 50, default_value: '5' },
    { name: 'launch_date', label: 'Target Launch Date', type: 'date', required: true, width: 50 },
    { name: 'notes', label: 'Project Notes', type: 'textarea', required: true, width: 100, placeholder: 'Tell us more...' },
    { name: 'service', label: 'Service Needed', type: 'select', required: true, width: 50, options: ['Website', 'Edge CMS', 'Other'] },
    {
      name: 'other_details',
      label: 'Other Service Details',
      type: 'text',
      required: true,
      width: 50,
      placeholder: 'Describe custom service',
      condition: { enabled: true, field: 'service', operator: 'equals', value: 'Other' },
    },
    { name: 'budget', label: 'Estimated Budget', type: 'radio', required: true, width: 100, options: ['< $2k', '$2k-$10k', '$10k+'] },
    { name: 'consent', label: 'Accept Privacy Policy', type: 'checkbox', required: true, width: 100 },
    { name: 'campaign_source', label: 'Campaign Source', type: 'hidden', required: false, default_value: 'spring-launch' },
  ];

  const rSave = await handleRequest(
    new Request(`${origin}/api/admin/forms/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        title: 'Pro Inquiry Form',
        slug,
        submit_label: 'Send Inquiry',
        confirmation_type: 'message',
        confirmation_message: 'Thanks {{name}}, {{site_name}} received your {{service}} request!',
        fields: allFields,
        is_active: true,
      }),
    }),
    ctx
  );
  assert.equal(rSave.status, 200);
  const saveJson = await rSave.json();
  assert.equal(saveJson.ok, true);
  assert.equal(saveJson.form.slug, slug);
  assert.equal(saveJson.form.fields.length, 12);
  const savedTypes = new Set(saveJson.form.fields.map((f) => f.type));
  for (const t of VALID_FIELD_TYPES) {
    assert.ok(savedTypes.has(t), `Saved form must preserve field type "${t}"`);
  }

  // 3. Submit via POST /api/forms/:slug/submit — conditional required skip, conditional required enforce, Smart Tags
  const submitBase = {
    name: 'Ada Lovelace',
    email: 'ada@vyplo.test',
    phone: '+1 (555) 234-5678',
    portfolio_url: 'https://analytical.example',
    team_size: '12',
    launch_date: '2026-12-15',
    notes: 'Building an edge portal.',
    budget: '$2k-$10k',
    consent: true,
    campaign_source: 'spring-launch',
  };

  // 3a. service='Website' with empty other_details -> 201 (conditional logic skips required on hidden field)
  const rSubHiddenOk = await handleRequest(
    new Request(`${origin}/api/forms/${slug}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.28' },
      body: JSON.stringify({ ...submitBase, service: 'Website', other_details: '' }),
    }),
    ctx
  );
  assert.equal(rSubHiddenOk.status, 201, 'Hidden conditional required field must be skipped when condition is false');
  const subHiddenJson = await rSubHiddenOk.json();
  assert.equal(subHiddenJson.ok, true);
  assert.ok(Number(subHiddenJson.id) > 0);
  assert.equal(subHiddenJson.confirmation_message, 'Thanks Ada Lovelace, Vyplo Pro Site received your Website request!');

  // 3b. service='Other' with empty other_details -> 400 (conditional field is visible and required)
  const rSubCondFail = await handleRequest(
    new Request(`${origin}/api/forms/${slug}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.28' },
      body: JSON.stringify({ ...submitBase, name: 'Grace Hopper', email: 'grace@vyplo.test', service: 'Other', other_details: '' }),
    }),
    ctx
  );
  assert.equal(rSubCondFail.status, 400, 'Visible conditional required field must fail with 400 when empty');
  const subFailJson = await rSubCondFail.json();
  assert.equal(subFailJson.ok, false);
  assert.ok(subFailJson.errors && subFailJson.errors.other_details, '400 response must report error on other_details');

  // 3c. service='Other' with other_details='Custom' -> 201 + Smart Tags rendered in confirmation_message
  const rSubCondOk = await handleRequest(
    new Request(`${origin}/api/forms/${slug}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.28' },
      body: JSON.stringify({ ...submitBase, name: 'Grace Hopper', email: 'grace@vyplo.test', service: 'Other', other_details: 'Custom' }),
    }),
    ctx
  );
  assert.equal(rSubCondOk.status, 201);
  const subCondJson = await rSubCondOk.json();
  assert.equal(subCondJson.ok, true);
  assert.equal(subCondJson.confirmation_message, 'Thanks Grace Hopper, Vyplo Pro Site received your Other request!');
  assert.ok(!subCondJson.confirmation_message.includes('{{name}}') && !subCondJson.confirmation_message.includes('{{site_name}}'));

  // 4. GET /forms/:slug returns 200 standalone HTML with .vp-dyn-form, data-cond-field="service", all fields & zero inline <script>
  const rStandalone = await handleRequest(new Request(`${origin}/forms/${slug}`), ctx);
  assert.equal(rStandalone.status, 200);
  const standaloneHtml = await rStandalone.text();
  assert.ok(standaloneHtml.includes('class="vp-dyn-form"'), 'Standalone form page must render .vp-dyn-form');
  assert.ok(standaloneHtml.includes('data-cond-field="service"'), 'Standalone form must include data-cond-field="service"');
  assert.ok(standaloneHtml.includes('data-cond-op="equals"') && standaloneHtml.includes('data-cond-val="Other"'));
  for (const f of allFields) {
    assert.ok(standaloneHtml.includes(`name="${f.name}"`), `Standalone form must render field "${f.name}"`);
  }
  assert.equal(
    /<script(?![^>]*\bsrc=)(?![^>]*\btype=["']application\/ld\+json["'])[^>]*>/i.test(standaloneHtml),
    false,
    'Standalone /forms/:slug page must have zero executable inline <script> tags'
  );

  // Also verify ?preview=1 renders preview mode with noindex for authenticated admin
  const rPreview = await handleRequest(
    new Request(`${origin}/forms/${slug}?preview=1`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rPreview.status, 200);
  const previewHtml = await rPreview.text();
  assert.ok(previewHtml.includes('Form Preview Mode') && previewHtml.includes('noindex'));

  // 5. POST /api/admin/forms/embed-page (mode: 'create') creates published Page with shortcode & GET /{lang}/{pageSlug} expands SSR HTML
  const rEmbedPage = await handleRequest(
    new Request(`${origin}/api/admin/forms/embed-page`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ slug, mode: 'create', new_title: 'Pro Inquiry Landing' }),
    }),
    ctx
  );
  assert.equal(rEmbedPage.status, 200);
  const embedJson = await rEmbedPage.json();
  assert.equal(embedJson.ok, true);
  assert.ok(Number(embedJson.page_id) > 0);
  assert.ok(embedJson.view_url.startsWith('/en/'), 'Embed page view_url must start with /en/');

  const pageMeta = await ctx.db.first('SELECT post_type, status FROM content WHERE id = ?', [embedJson.page_id]);
  assert.equal(pageMeta.post_type, 'page');
  assert.equal(pageMeta.status, 'published');
  const pageTrans = await ctx.db.first(
    "SELECT body_html FROM content_translations WHERE content_id = ? AND lang = 'en'",
    [embedJson.page_id]
  );
  assert.ok(pageTrans.body_html.includes(`[vyplo-form slug="${slug}"]`), 'Created page must store [vyplo-form] shortcode');

  const rPublicPage = await handleRequest(new Request(`${origin}${embedJson.view_url}`), ctx);
  assert.equal(rPublicPage.status, 200);
  const publicPageHtml = await rPublicPage.text();
  assert.ok(publicPageHtml.includes('class="vp-dyn-form"'), 'SSR page must expand [vyplo-form] into .vp-dyn-form');
  assert.ok(publicPageHtml.includes(`data-form-slug="${slug}"`) && publicPageHtml.includes('data-cond-field="service"'));
  assert.ok(!publicPageHtml.includes(`[vyplo-form slug="${slug}"]`), 'Raw shortcode must not remain unexpanded in rendered HTML');

  // 6. GET /admin/forms, /api/admin/forms/list-json, /admin/leads?form=:slug & /api/admin/leads/export.csv?form=:slug
  const rAdminForms = await handleRequest(new Request(`${origin}/admin/forms`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rAdminForms.status, 200);
  const adminFormsHtml = await rAdminForms.text();
  assert.ok(adminFormsHtml.includes('Pro Inquiry Form') && adminFormsHtml.includes(slug));

  const rListJson = await handleRequest(
    new Request(`${origin}/api/admin/forms/list-json`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rListJson.status, 200);
  const listJson = await rListJson.json();
  assert.equal(listJson.ok, true);
  assert.ok(listJson.forms.some((f) => f.slug === slug && f.field_count === 12));

  const rLeadsFiltered = await handleRequest(
    new Request(`${origin}/admin/leads?form=${slug}`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rLeadsFiltered.status, 200);
  const leadsHtml = await rLeadsFiltered.text();
  assert.ok(leadsHtml.includes('Ada Lovelace') && leadsHtml.includes('Grace Hopper'));

  const rCsv = await handleRequest(
    new Request(`${origin}/api/admin/leads/export.csv?form=${slug}`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rCsv.status, 200);
  assert.ok((rCsv.headers.get('Content-Type') || '').includes('text/csv'));
  assert.ok((rCsv.headers.get('Content-Disposition') || '').includes(`vyplo-leads-${slug}.csv`));
  const csvText = await rCsv.text();
  const csvHeader = csvText.split(/\r?\n/)[0];
  for (const col of ['Full Name', 'Work Email', 'Phone Number', 'Company Website', 'Team Size', 'Target Launch Date', 'Project Notes', 'Service Needed', 'Other Service Details', 'Estimated Budget', 'Accept Privacy Policy', 'Campaign Source']) {
    assert.ok(csvHeader.includes(col), `Per-form CSV header must include dynamic field column "${col}"`);
  }
  assert.ok(csvText.includes('Ada Lovelace') && csvText.includes('Grace Hopper') && csvText.includes('Custom') && csvText.includes('spring-launch'));

  // 7. POST /api/admin/forms/turnstile saves site_key + encrypted secret_key, preserves secret when blank & GET /admin/forms never leaks secret_key
  const tsSecret = '0x4AAAAAA_SUPER_SECRET_TURNSTILE_KEY_2027';
  const rTsSave = await handleRequest(
    new Request(`${origin}/api/admin/forms/turnstile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        enabled: true,
        site_key: '0x4AAAAAA_PUBLIC_SITE_KEY_1',
        secret_key: tsSecret,
      }),
    }),
    ctx
  );
  assert.equal(rTsSave.status, 200);
  const tsSaveJson = await rTsSave.json();
  assert.equal(tsSaveJson.ok, true);
  assert.equal(tsSaveJson.enabled, true);
  assert.equal(tsSaveJson.site_key, '0x4AAAAAA_PUBLIC_SITE_KEY_1');
  assert.equal(tsSaveJson.has_secret, true);
  assert.equal(tsSaveJson.secret_key, undefined, 'Turnstile save API must never echo raw secret_key');

  const rawTsRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'turnstile_config'");
  assert.ok(rawTsRow && rawTsRow.value_json, 'turnstile_config setting must be persisted');
  assert.ok(!rawTsRow.value_json.includes(tsSecret), 'Turnstile secret_key must be stored encrypted, never plaintext');
  const rawTsObj = JSON.parse(rawTsRow.value_json);
  assert.ok(typeof rawTsObj.secret_key_enc === 'string' && rawTsObj.secret_key_enc.length > 10);

  const decryptedTs1 = await getTurnstileConfig(ctx);
  assert.equal(decryptedTs1.secret_key, tsSecret);

  // Update site_key with blank secret_key -> existing encrypted secret must be preserved
  const rTsKeep = await handleRequest(
    new Request(`${origin}/api/admin/forms/turnstile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        enabled: true,
        site_key: '0x4AAAAAA_PUBLIC_SITE_KEY_2',
        secret_key: '',
      }),
    }),
    ctx
  );
  assert.equal(rTsKeep.status, 200);
  const tsKeepJson = await rTsKeep.json();
  assert.equal(tsKeepJson.site_key, '0x4AAAAAA_PUBLIC_SITE_KEY_2');
  assert.equal(tsKeepJson.has_secret, true);
  const decryptedTs2 = await getTurnstileConfig(ctx);
  assert.equal(decryptedTs2.secret_key, tsSecret, 'Blank secret_key update must preserve previously saved secret');

  // GET /admin/forms must display site_key and NEVER leak raw secret_key
  const rAdminFormsAfterTs = await handleRequest(
    new Request(`${origin}/admin/forms`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rAdminFormsAfterTs.status, 200);
  const adminFormsAfterTsHtml = await rAdminFormsAfterTs.text();
  assert.ok(adminFormsAfterTsHtml.includes('0x4AAAAAA_PUBLIC_SITE_KEY_2'));
  assert.ok(!adminFormsAfterTsHtml.includes(tsSecret), 'GET /admin/forms must NEVER leak raw Turnstile secret_key');
});

test('29. Lot 9A Zero-SEO-Loss Multi-CMS Importers: WordPress Rank Math/Yoast/301, Ghost, Markdown/MDX, Sanity NDJSON/Portable Text & Universal Payload/Strapi/Directus/Substack', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. All 6 /admin/import tabs return 200 and render the 3-step migration banner + expected forms
  const tabExpectations = [
    { tab: 'wxr', markers: ['vp-imp-steps', '1. Choose Source', '2. Dry-Run SEO Audit', '3. Import &amp; Download Manifest', 'wxr-import-form', 'wp-api-import-form'] },
    { tab: 'ghost', markers: ['vp-imp-steps', '1. Choose Source', '2. Dry-Run SEO Audit', 'ghost-import-form'] },
    { tab: 'sanity', markers: ['vp-imp-steps', '1. Choose Source', '2. Dry-Run SEO Audit', 'sanity-import-form'] },
    { tab: 'markdown', markers: ['vp-imp-steps', '1. Choose Source', '2. Dry-Run SEO Audit', 'md-import-form'] },
    { tab: 'universal', markers: ['vp-imp-steps', '1. Choose Source', '2. Dry-Run SEO Audit', 'univ-import-form', 'univ-inspect-btn'] },
    { tab: 'backup', markers: ['vyplo-backup-import-form', '/api/admin/export'] },
  ];
  for (const { tab, markers } of tabExpectations) {
    const rTab = await handleRequest(
      new Request(`${origin}/admin/import?tab=${tab}`, { headers: { Cookie: admin.cookie } }),
      ctx
    );
    assert.equal(rTab.status, 200, `GET /admin/import?tab=${tab} must return 200`);
    const html = await rTab.text();
    for (const navTab of ['wxr', 'ghost', 'sanity', 'markdown', 'universal', 'backup']) {
      assert.ok(html.includes(`/admin/import?tab=${navTab}`), `Tab ${tab} must include nav link for ${navTab}`);
    }
    for (const marker of markers) {
      assert.ok(html.includes(marker), `Tab ${tab} HTML must include "${marker}"`);
    }
  }

  // 2. WordPress WXR Zero-SEO-Loss (Rank Math + Yoast + JSON-LD + 301 Redirects + Comments)
  const sampleWxr = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <title>Old Blog</title>
    <link>https://oldblog.test</link>
    <wp:category><wp:category_nicename>seo-guides</wp:category_nicename><wp:cat_name><![CDATA[SEO Guides]]></wp:cat_name></wp:category>
    <item>
      <title>Rank Math SEO Guide</title>
      <link>https://oldblog.test/2024/05/rank-math-post/</link>
      <wp:post_id>101</wp:post_id>
      <wp:post_date_gmt>2024-05-12 09:30:00</wp:post_date_gmt>
      <wp:post_name>rank-math-post</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <category domain="category" nicename="seo-guides"><![CDATA[SEO Guides]]></category>
      <content:encoded><![CDATA[<p>Rank Math migration body.</p><script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Does Vyplo keep SEO?","acceptedAnswer":{"@type":"Answer","text":"Yes, zero SEO loss."}}]}</script>]]></content:encoded>
      <excerpt:encoded><![CDATA[Rank Math summary excerpt]]></excerpt:encoded>
      <wp:postmeta><wp:meta_key>rank_math_title</wp:meta_key><wp:meta_value><![CDATA[%title% | %sitename%]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>rank_math_description</wp:meta_key><wp:meta_value><![CDATA[Zero-SEO-loss Rank Math meta description]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>rank_math_focus_keyword</wp:meta_key><wp:meta_value><![CDATA[rank math migration, wordpress seo]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>rank_math_canonical_url</wp:meta_key><wp:meta_value><![CDATA[https://canonical.example/rank-math-post]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>rank_math_robots</wp:meta_key><wp:meta_value><![CDATA[a:2:{i:0;s:7:"noindex";i:1;s:8:"nofollow";}]]></wp:meta_value></wp:postmeta>
      <wp:comment>
        <wp:comment_author><![CDATA[Alice Reviewer]]></wp:comment_author>
        <wp:comment_author_email>alice@oldblog.test</wp:comment_author_email>
        <wp:comment_author_url>https://alice.example</wp:comment_author_url>
        <wp:comment_date_gmt>2024-05-13 11:00:00</wp:comment_date_gmt>
        <wp:comment_content><![CDATA[Great zero-loss migration guide!]]></wp:comment_content>
        <wp:comment_approved>1</wp:comment_approved>
        <wp:comment_type></wp:comment_type>
      </wp:comment>
    </item>
    <item>
      <title>Yoast Recipe Post</title>
      <link>https://oldblog.test/2024/06/yoast-recipe/</link>
      <wp:post_id>102</wp:post_id>
      <wp:post_date_gmt>2024-06-18 14:15:00</wp:post_date_gmt>
      <wp:post_name>yoast-recipe</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <content:encoded><![CDATA[<p>Artisan sourdough recipe instructions.</p><script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Edge Sourdough","recipeIngredient":["Flour","Water","Salt"]}</script>]]></content:encoded>
      <excerpt:encoded><![CDATA[Sourdough recipe excerpt]]></excerpt:encoded>
      <wp:postmeta><wp:meta_key>_yoast_wpseo_title</wp:meta_key><wp:meta_value><![CDATA[%%title%% %%sep%% %%sitename%%]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_yoast_wpseo_metadesc</wp:meta_key><wp:meta_value><![CDATA[Best Yoast sourdough recipe description]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_yoast_wpseo_focuskw</wp:meta_key><wp:meta_value><![CDATA[edge sourdough]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_yoast_wpseo_canonical</wp:meta_key><wp:meta_value><![CDATA[https://canonical.example/yoast-recipe]]></wp:meta_value></wp:postmeta>
    </item>
  </channel>
</rss>`;

  // 2a. WXR Dry-Run (dry_run=1) writes 0 rows to content or redirects
  const fdWxrDry = new FormData();
  fdWxrDry.set('wxr', new File([sampleWxr], 'wp-export.xml', { type: 'application/xml' }));
  fdWxrDry.set('lang', 'en');
  fdWxrDry.set('dry_run', '1');
  fdWxrDry.set('create_redirects', '1');
  const rWxrDry = await handleRequest(
    new Request(`${origin}/api/admin/import/wxr`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' },
      body: fdWxrDry,
    }),
    ctx
  );
  assert.equal(rWxrDry.status, 200);
  const wxrDry = await rWxrDry.json();
  assert.equal(wxrDry.ok, true);
  assert.equal(wxrDry.dryRun, true);
  assert.ok(wxrDry.seoPreserved >= 2, 'WXR dry-run must count >= 2 SEO-preserved entries');
  assert.ok(wxrDry.schemasPreserved >= 1, 'WXR dry-run must count >= 1 preserved JSON-LD schemas');
  assert.ok(wxrDry.redirectsPlanned >= 1, 'WXR dry-run must plan >= 1 301 redirects');
  assert.ok(Array.isArray(wxrDry.manifest) && wxrDry.manifest.length >= 2, 'WXR dry-run must return manifest');
  assert.equal((await ctx.db.first('SELECT COUNT(*) AS c FROM content')).c, 0, 'WXR dry-run must write 0 content rows');
  assert.equal((await ctx.db.first('SELECT COUNT(*) AS c FROM redirects')).c, 0, 'WXR dry-run must write 0 redirect rows');

  // 2b. WXR Live (dry_run=0, create_redirects=1)
  const fdWxrLive = new FormData();
  fdWxrLive.set('wxr', new File([sampleWxr], 'wp-export.xml', { type: 'application/xml' }));
  fdWxrLive.set('lang', 'en');
  fdWxrLive.set('dry_run', '0');
  fdWxrLive.set('create_redirects', '1');
  const rWxrLive = await handleRequest(
    new Request(`${origin}/api/admin/import/wxr`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' },
      body: fdWxrLive,
    }),
    ctx
  );
  assert.equal(rWxrLive.status, 200);
  const wxrLive = await rWxrLive.json();
  assert.equal(wxrLive.ok, true);
  assert.equal(wxrLive.dryRun, false);
  assert.equal(wxrLive.importedPosts, 2);
  assert.equal(wxrLive.importedComments, 1);
  assert.ok(wxrLive.seoPreserved >= 2);
  assert.ok(wxrLive.schemasPreserved >= 2);
  assert.ok(wxrLive.redirectsCreated >= 2);

  const rmRow = await ctx.db.first(
    `SELECT ct.*, c.robots_meta_json FROM content_translations ct
     JOIN content c ON c.id = ct.content_id
     WHERE ct.lang = 'en' AND ct.slug = 'rank-math-post'`
  );
  assert.ok(rmRow, 'Rank Math post must be persisted');
  assert.equal(rmRow.seo_title, 'Rank Math SEO Guide | Old Blog');
  assert.equal(rmRow.seo_description, 'Zero-SEO-loss Rank Math meta description');
  assert.equal(rmRow.focus_keyword, 'rank math migration');
  assert.equal(rmRow.canonical_url, 'https://canonical.example/rank-math-post');
  assert.equal(rmRow.schema_type, 'Custom');
  assert.ok(String(rmRow.schema_data_json).includes('FAQPage'));
  assert.equal(rmRow.robots_index, 0, 'Rank Math PHP-serialized noindex must set robots_index = 0');
  assert.equal(rmRow.robots_follow, 0);
  assert.ok(!String(rmRow.body_html).includes('<script'), 'Embedded JSON-LD script must be stripped from sanitized body_html');

  const yoastRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'yoast-recipe'"
  );
  assert.ok(yoastRow, 'Yoast post must be persisted');
  assert.equal(yoastRow.seo_title, 'Yoast Recipe Post | Old Blog');
  assert.equal(yoastRow.seo_description, 'Best Yoast sourdough recipe description');
  assert.equal(yoastRow.focus_keyword, 'edge sourdough');
  assert.equal(yoastRow.canonical_url, 'https://canonical.example/yoast-recipe');
  assert.equal(yoastRow.schema_type, 'Custom');
  assert.ok(String(yoastRow.schema_data_json).includes('Recipe'));
  assert.equal(yoastRow.robots_index, 1);

  const wpComment = await ctx.db.first('SELECT * FROM comments WHERE content_id = ?', [rmRow.content_id]);
  assert.ok(wpComment && wpComment.author_name === 'Alice Reviewer' && wpComment.body.includes('zero-loss migration guide'));

  const wpRedirect = await ctx.db.first("SELECT * FROM redirects WHERE from_path = '/2024/05/rank-math-post'");
  assert.ok(wpRedirect, '301 redirect rule for /2024/05/rank-math-post must exist');
  assert.equal(wpRedirect.to_path, '/en/rank-math-post');
  assert.equal(wpRedirect.status_code, 301);

  const rWp301 = await handleRequest(new Request(`${origin}/2024/05/rank-math-post/`), ctx);
  assert.equal(rWp301.status, 301, 'Live GET /2024/05/rank-math-post/ must return HTTP 301');
  assert.equal(rWp301.headers.get('Location'), '/en/rank-math-post');

  // 3. Sanity NDJSON + Portable Text (POST /api/admin/import/sanity)
  const sanityNdjson = [
    JSON.stringify({ _id: 'image-sanity-hero-1', _type: 'sanity.imageAsset', url: 'https://cdn.sanity.io/images/proj/prod/hero.png' }),
    JSON.stringify({ _id: 'cat-sanity-arch', _type: 'category', title: 'Sanity Architecture' }),
    JSON.stringify({
      _id: 'post-sanity-1',
      _type: 'post',
      title: 'Portable Text Migration',
      slug: { current: 'sanity-portable-post' },
      excerpt: 'Migrated directly from Sanity NDJSON.',
      mainImage: { _type: 'image', asset: { _type: 'reference', _ref: 'image-sanity-hero-1' } },
      categories: [{ _type: 'reference', _ref: 'cat-sanity-arch' }],
      body: [
        { _type: 'block', _key: 'b1', style: 'h2', children: [{ _type: 'span', _key: 's1', text: 'Portable Heading', marks: [] }] },
        {
          _type: 'block',
          _key: 'b2',
          style: 'normal',
          markDefs: [{ _key: 'lnk1', _type: 'link', href: 'https://vyplo.dev/docs' }],
          children: [
            { _type: 'span', _key: 's2', text: 'Powered by ', marks: [] },
            { _type: 'span', _key: 's3', text: 'Strong Portable Text', marks: ['strong'] },
            { _type: 'span', _key: 's4', text: ' via ', marks: [] },
            { _type: 'span', _key: 's5', text: 'Vyplo Docs', marks: ['lnk1'] },
          ],
        },
        { _type: 'block', _key: 'b3', style: 'normal', listItem: 'bullet', children: [{ _type: 'span', _key: 's6', text: 'Bullet Alpha', marks: [] }] },
        { _type: 'block', _key: 'b4', style: 'normal', listItem: 'bullet', children: [{ _type: 'span', _key: 's7', text: 'Bullet Beta', marks: [] }] },
      ],
      seo: {
        metaTitle: 'Sanity Portable SEO Title',
        metaDescription: 'Sanity Portable SEO Description',
        canonicalUrl: 'https://sanity.example/sanity-portable-post',
        focusKeyword: 'portable text',
      },
      schema: { '@context': 'https://schema.org', '@type': 'HowTo', name: 'Migrate Sanity to Vyplo' },
    }),
  ].join('\n');

  const contentCountBeforeSanity = (await ctx.db.first('SELECT COUNT(*) AS c FROM content')).c;
  const redirectCountBeforeSanity = (await ctx.db.first('SELECT COUNT(*) AS c FROM redirects')).c;

  // 3a. Sanity Dry-Run writes 0 rows
  const fdSanityDry = new FormData();
  fdSanityDry.set('sanity', new File([sanityNdjson], 'production.ndjson', { type: 'application/x-ndjson' }));
  fdSanityDry.set('lang', 'en');
  fdSanityDry.set('dry_run', '1');
  fdSanityDry.set('create_redirects', '1');
  const rSanityDry = await handleRequest(
    new Request(`${origin}/api/admin/import/sanity`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' },
      body: fdSanityDry,
    }),
    ctx
  );
  assert.equal(rSanityDry.status, 200);
  const sanityDry = await rSanityDry.json();
  assert.equal(sanityDry.ok, true);
  assert.equal(sanityDry.dryRun, true);
  assert.equal(sanityDry.posts, 1);
  assert.equal(sanityDry.seoPreserved, 1);
  assert.equal(sanityDry.schemasPreserved, 1);
  assert.equal(sanityDry.mediaCandidates, 1);
  assert.equal(sanityDry.manifest.length, 1);
  assert.equal((await ctx.db.first('SELECT COUNT(*) AS c FROM content')).c, contentCountBeforeSanity, 'Sanity dry-run must write 0 content rows');
  assert.equal((await ctx.db.first('SELECT COUNT(*) AS c FROM redirects')).c, redirectCountBeforeSanity, 'Sanity dry-run must write 0 redirect rows');

  // 3b. Sanity Live import
  const fdSanityLive = new FormData();
  fdSanityLive.set('sanity', new File([sanityNdjson], 'production.ndjson', { type: 'application/x-ndjson' }));
  fdSanityLive.set('lang', 'en');
  fdSanityLive.set('dry_run', '0');
  fdSanityLive.set('create_redirects', '1');
  const rSanityLive = await handleRequest(
    new Request(`${origin}/api/admin/import/sanity`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' },
      body: fdSanityLive,
    }),
    ctx
  );
  assert.equal(rSanityLive.status, 200);
  const sanityLive = await rSanityLive.json();
  assert.equal(sanityLive.ok, true);
  assert.equal(sanityLive.dryRun, false);
  assert.equal(sanityLive.importedPosts, 1);
  assert.ok(sanityLive.importedCategories >= 1);
  assert.equal(sanityLive.seoPreserved, 1);
  assert.equal(sanityLive.schemasPreserved, 1);
  assert.equal(sanityLive.manifest.length, 1);

  const sanityRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'sanity-portable-post'"
  );
  assert.ok(sanityRow, 'Sanity post must be persisted');
  assert.ok(sanityRow.body_html.includes('<h2>Portable Heading</h2>'), 'Portable Text h2 must render cleanly');
  assert.ok(sanityRow.body_html.includes('<strong>Strong Portable Text</strong>'), 'Portable Text strong mark must render cleanly');
  assert.ok(sanityRow.body_html.includes('<a href="https://vyplo.dev/docs"'), 'Portable Text link markDef must render cleanly');
  assert.ok(sanityRow.body_html.includes('<ul><li>Bullet Alpha</li><li>Bullet Beta</li></ul>'), 'Portable Text bullet list must render cleanly');
  assert.equal(sanityRow.seo_title, 'Sanity Portable SEO Title');
  assert.equal(sanityRow.seo_description, 'Sanity Portable SEO Description');
  assert.equal(sanityRow.canonical_url, 'https://sanity.example/sanity-portable-post');
  assert.equal(sanityRow.focus_keyword, 'portable text');
  assert.equal(sanityRow.schema_type, 'Custom');
  assert.ok(String(sanityRow.schema_data_json).includes('HowTo'));
  const sanityTerm = await ctx.db.first(
    `SELECT tt.name FROM content_terms ctr
     JOIN term_translations tt ON tt.term_id = ctr.term_id AND tt.lang = 'en'
     WHERE ctr.content_id = ?`,
    [sanityRow.content_id]
  );
  assert.equal(sanityTerm?.name, 'Sanity Architecture');

  // 4. Markdown / MDX Batch (POST /api/admin/import/markdown) with YAML SEO + embedded JSON-LD
  const mdxDoc1 = `---
title: MDX Edge Guide
slug: mdx-edge-guide
status: published
seo_title: MDX Custom SEO Title
seo_description: MDX frontmatter meta description
canonical_url: https://docs.example/mdx-edge-guide
tags: [mdx, seo-migration]
old_path: /docs/legacy-mdx
---

## MDX Heading

Hello from **MDX** frontmatter.

<script type="application/ld+json">{"@context":"https://schema.org","@type":"TechArticle","headline":"MDX Edge Guide"}</script>
`;
  const mdDoc2 = `---
title: Second Batch Markdown Note
status: published
tags: [batch-notes]
---

Second file content in **Markdown**.
`;
  const rMdBatch = await handleRequest(
    new Request(`${origin}/api/admin/import/markdown`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        lang: 'en',
        dry_run: false,
        create_redirects: true,
        files: [
          { name: 'mdx-edge-guide.mdx', content: mdxDoc1 },
          { name: 'second-note.md', content: mdDoc2 },
        ],
      }),
    }),
    ctx
  );
  assert.equal(rMdBatch.status, 200);
  const mdBatch = await rMdBatch.json();
  assert.equal(mdBatch.ok, true);
  assert.equal(mdBatch.importedPosts, 2);
  assert.ok(mdBatch.seoPreserved >= 1);
  assert.equal(mdBatch.schemasPreserved, 1);
  assert.equal(mdBatch.manifest.length, 2);

  const mdxRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'mdx-edge-guide'"
  );
  assert.ok(mdxRow, 'MDX entry must be persisted');
  assert.equal(mdxRow.seo_title, 'MDX Custom SEO Title');
  assert.equal(mdxRow.canonical_url, 'https://docs.example/mdx-edge-guide');
  assert.equal(mdxRow.schema_type, 'Custom');
  assert.ok(String(mdxRow.schema_data_json).includes('TechArticle'));
  assert.ok(mdxRow.body_html.includes('<h2>MDX Heading</h2>') && !mdxRow.body_html.includes('<script'));
  const mdxTags = await ctx.db.all(
    `SELECT tt.name FROM content_terms ctr
     JOIN terms t ON t.id = ctr.term_id
     JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = 'en'
     WHERE ctr.content_id = ? AND t.taxonomy = 'tag'`,
    [mdxRow.content_id]
  );
  const mdxTagNames = mdxTags.map((r) => r.name);
  assert.ok(mdxTagNames.includes('mdx') && mdxTagNames.includes('seo-migration'));

  // 5. Universal Importer (/api/admin/import/universal/inspect + /api/admin/import/universal)
  // 5a. Payload CMS v3 Lexical JSON
  const payloadExport = JSON.stringify({
    totalDocs: 1,
    limit: 10,
    docs: [
      {
        id: 'pl-1',
        title: 'Payload Lexical Guide',
        slug: 'payload-lexical-guide',
        _status: 'published',
        content: {
          root: {
            type: 'root',
            children: [
              { type: 'heading', tag: 'h2', children: [{ type: 'text', text: 'Lexical Heading', format: 0 }] },
              {
                type: 'paragraph',
                children: [
                  { type: 'text', text: 'Built with ', format: 0 },
                  { type: 'text', text: 'Bold Lexical', format: 1 },
                ],
              },
            ],
          },
        },
        meta: {
          title: 'Payload SEO Title',
          description: 'Payload SEO Meta Description',
          canonical: 'https://payload.example/payload-lexical-guide',
        },
      },
    ],
  });
  const rPayloadInspect = await handleRequest(
    new Request(`${origin}/api/admin/import/universal/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: payloadExport, filename: 'payload.json', lang: 'en' }),
    }),
    ctx
  );
  assert.equal(rPayloadInspect.status, 200);
  const payloadInspect = await rPayloadInspect.json();
  assert.equal(payloadInspect.ok, true);
  assert.equal(payloadInspect.detectedFormat, 'payload');
  assert.equal(payloadInspect.recordCount, 1);

  const rPayloadLive = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: payloadExport, filename: 'payload.json', lang: 'en', dry_run: false }),
    }),
    ctx
  );
  assert.equal(rPayloadLive.status, 200);
  const payloadLive = await rPayloadLive.json();
  assert.equal(payloadLive.ok, true);
  assert.equal(payloadLive.detectedFormat, 'payload');
  assert.equal(payloadLive.importedPosts, 1);
  assert.equal(payloadLive.seoPreserved, 1);

  const payloadRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'payload-lexical-guide'"
  );
  assert.ok(payloadRow, 'Payload post must keep exact slug');
  assert.ok(payloadRow.body_html.includes('<h2>Lexical Heading</h2>') && payloadRow.body_html.includes('<strong>Bold Lexical</strong>'));
  assert.equal(payloadRow.seo_title, 'Payload SEO Title');
  assert.equal(payloadRow.seo_description, 'Payload SEO Meta Description');
  assert.equal(payloadRow.canonical_url, 'https://payload.example/payload-lexical-guide');

  // 5b. Strapi v4 attributes
  const strapiExport = JSON.stringify({
    data: [
      {
        id: 42,
        attributes: {
          title: 'Strapi v4 Article',
          slug: 'strapi-v4-article',
          content: '## Strapi Section\nMigrated cleanly from **Strapi v4**.',
          seo: { metaTitle: 'Strapi SEO Title', metaDescription: 'Strapi SEO Desc' },
          publishedAt: '2026-03-10T08:00:00Z',
        },
      },
    ],
  });
  const rStrapiInspect = await handleRequest(
    new Request(`${origin}/api/admin/import/universal/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: strapiExport, filename: 'strapi.json', lang: 'en' }),
    }),
    ctx
  );
  assert.equal(rStrapiInspect.status, 200);
  assert.equal((await rStrapiInspect.json()).detectedFormat, 'strapi');

  const rStrapiLive = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: strapiExport, filename: 'strapi.json', lang: 'en', dry_run: false }),
    }),
    ctx
  );
  assert.equal(rStrapiLive.status, 200);
  const strapiLive = await rStrapiLive.json();
  assert.equal(strapiLive.ok, true);
  assert.equal(strapiLive.detectedFormat, 'strapi');
  assert.equal(strapiLive.importedPosts, 1);
  const strapiRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'strapi-v4-article'"
  );
  assert.ok(strapiRow && strapiRow.seo_title === 'Strapi SEO Title' && strapiRow.body_html.includes('<strong>Strapi v4</strong>'));

  // 5c. Directus data[]
  const directusExport = JSON.stringify({
    data: [
      {
        id: 'dir-7',
        status: 'published',
        title: 'Directus Edge Story',
        slug: 'directus-edge-story',
        body: '<p>Directus exported HTML body.</p>',
        seo_title: 'Directus SEO Title',
        seo_description: 'Directus SEO Desc',
      },
    ],
  });
  const rDirectusInspect = await handleRequest(
    new Request(`${origin}/api/admin/import/universal/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: directusExport, filename: 'directus.json', lang: 'en' }),
    }),
    ctx
  );
  assert.equal(rDirectusInspect.status, 200);
  assert.equal((await rDirectusInspect.json()).detectedFormat, 'directus');

  const rDirectusLive = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: directusExport, filename: 'directus.json', lang: 'en', dry_run: false }),
    }),
    ctx
  );
  assert.equal(rDirectusLive.status, 200);
  const directusLive = await rDirectusLive.json();
  assert.equal(directusLive.ok, true);
  assert.equal(directusLive.detectedFormat, 'directus');
  assert.equal(directusLive.importedPosts, 1);
  const directusRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'directus-edge-story'"
  );
  assert.ok(directusRow && directusRow.seo_title === 'Directus SEO Title' && directusRow.body_html.includes('Directus exported HTML body.'));

  // 5d. Substack CSV (quoted commas + multiline body + /p/... 301 redirect)
  const substackCsv = [
    'post_id,post_date,is_published,title,subtitle,body',
    '987654.substack-edge-dispatch,2026-04-01T12:00:00Z,true,"Substack, Dispatch: Edge CMS","A subtitle, with a comma","<p>Line one, with a comma.</p>\n<p>Line two after newline.</p>"',
  ].join('\n');
  const rSubstackInspect = await handleRequest(
    new Request(`${origin}/api/admin/import/universal/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: substackCsv, filename: 'posts.csv', lang: 'en' }),
    }),
    ctx
  );
  assert.equal(rSubstackInspect.status, 200);
  assert.equal((await rSubstackInspect.json()).detectedFormat, 'substack_csv');

  const rSubstackLive = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({ text: substackCsv, filename: 'posts.csv', lang: 'en', dry_run: false, create_redirects: true }),
    }),
    ctx
  );
  assert.equal(rSubstackLive.status, 200);
  const substackLive = await rSubstackLive.json();
  assert.equal(substackLive.ok, true);
  assert.equal(substackLive.detectedFormat, 'substack_csv');
  assert.equal(substackLive.importedPosts, 1);
  assert.equal(substackLive.redirectsCreated, 1);

  const substackRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'substack-edge-dispatch'"
  );
  assert.ok(substackRow, 'Substack CSV post must be persisted');
  assert.equal(substackRow.title, 'Substack, Dispatch: Edge CMS');
  assert.equal(substackRow.summary, 'A subtitle, with a comma');
  assert.ok(substackRow.body_html.includes('Line one, with a comma.') && substackRow.body_html.includes('Line two after newline.'));

  const substackRedir = await ctx.db.first("SELECT * FROM redirects WHERE from_path = '/p/substack-edge-dispatch'");
  assert.ok(substackRedir && substackRedir.to_path === '/en/substack-edge-dispatch' && substackRedir.status_code === 301);
  const rSubstack301 = await handleRequest(new Request(`${origin}/p/substack-edge-dispatch`), ctx);
  assert.equal(rSubstack301.status, 301);
  assert.equal(rSubstack301.headers.get('Location'), '/en/substack-edge-dispatch');

  // 6. Ghost JSON Upgrade (POST /api/admin/import/ghost with dry_run=1 & live)
  const ghostExport = JSON.stringify({
    db: [
      {
        meta: { exported_on: 1710000000000, version: '5.80.0' },
        data: {
          posts: [
            {
              id: 'ghost-p1',
              title: 'Ghost Zero Loss Post',
              slug: 'ghost-zero-loss',
              status: 'published',
              type: 'post',
              html: '<p>Ghost migrated content body.</p>',
              custom_excerpt: 'Ghost summary excerpt',
              canonical_url: 'https://ghost.example/ghost-zero-loss',
              codeinjection_head: '<script type="application/ld+json">{"@context":"https://schema.org","@type":"NewsArticle","headline":"Ghost News"}</script>',
            },
          ],
          posts_meta: [
            {
              post_id: 'ghost-p1',
              meta_title: 'Ghost Meta SEO Title',
              meta_description: 'Ghost Meta SEO Description',
            },
          ],
          tags: [
            { id: 'gt1', name: 'GhostTag', slug: 'ghosttag', visibility: 'public' },
            { id: 'gt2', name: '#internal-tag', slug: 'hash-internal', visibility: 'internal' },
          ],
          posts_tags: [
            { post_id: 'ghost-p1', tag_id: 'gt1', sort_order: 0 },
            { post_id: 'ghost-p1', tag_id: 'gt2', sort_order: 1 },
          ],
        },
      },
    ],
  });

  const contentCountBeforeGhost = (await ctx.db.first('SELECT COUNT(*) AS c FROM content')).c;
  const fdGhostDry = new FormData();
  fdGhostDry.set('ghost', new File([ghostExport], 'ghost.json', { type: 'application/json' }));
  fdGhostDry.set('lang', 'en');
  fdGhostDry.set('dry_run', '1');
  fdGhostDry.set('create_redirects', '1');
  const rGhostDry = await handleRequest(
    new Request(`${origin}/api/admin/import/ghost`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' },
      body: fdGhostDry,
    }),
    ctx
  );
  assert.equal(rGhostDry.status, 200);
  const ghostDry = await rGhostDry.json();
  assert.equal(ghostDry.ok, true);
  assert.equal(ghostDry.dryRun, true);
  assert.equal(ghostDry.posts, 1);
  assert.equal(ghostDry.seoPreserved, 1);
  assert.equal(ghostDry.schemasPreserved, 1);
  assert.equal((await ctx.db.first('SELECT COUNT(*) AS c FROM content')).c, contentCountBeforeGhost, 'Ghost dry-run must write 0 content rows');

  const fdGhostLive = new FormData();
  fdGhostLive.set('ghost', new File([ghostExport], 'ghost.json', { type: 'application/json' }));
  fdGhostLive.set('lang', 'en');
  fdGhostLive.set('dry_run', '0');
  fdGhostLive.set('create_redirects', '1');
  const rGhostLive = await handleRequest(
    new Request(`${origin}/api/admin/import/ghost`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' },
      body: fdGhostLive,
    }),
    ctx
  );
  assert.equal(rGhostLive.status, 200);
  const ghostLive = await rGhostLive.json();
  assert.equal(ghostLive.ok, true);
  assert.equal(ghostLive.dryRun, false);
  assert.equal(ghostLive.importedPosts, 1);
  assert.equal(ghostLive.seoPreserved, 1);
  assert.equal(ghostLive.schemasPreserved, 1);

  const ghostRow = await ctx.db.first(
    "SELECT * FROM content_translations WHERE lang = 'en' AND slug = 'ghost-zero-loss'"
  );
  assert.ok(ghostRow, 'Ghost post must be persisted');
  assert.equal(ghostRow.seo_title, 'Ghost Meta SEO Title');
  assert.equal(ghostRow.seo_description, 'Ghost Meta SEO Description');
  assert.equal(ghostRow.canonical_url, 'https://ghost.example/ghost-zero-loss');
  assert.equal(ghostRow.schema_type, 'Custom');
  assert.ok(String(ghostRow.schema_data_json).includes('NewsArticle'));
  const ghostTags = await ctx.db.all(
    `SELECT tt.name FROM content_terms ctr
     JOIN terms t ON t.id = ctr.term_id
     JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = 'en'
     WHERE ctr.content_id = ? AND t.taxonomy = 'tag'`,
    [ghostRow.content_id]
  );
  const ghostTagNames = ghostTags.map((r) => r.name);
  assert.ok(ghostTagNames.includes('GhostTag'), 'Ghost public tag from posts_tags must be linked');
  assert.ok(!ghostTagNames.includes('#internal-tag'), 'Ghost internal #tag must be excluded');
});

test('30. Universal GET /api/admin/session?path=... resolves custom post patterns, root pages, collections & isolates unauth', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  await setSetting(ctx, 'site_config', {
    admin_lang: 'en',
    primary_author_lang: 'en',
    default_lang: 'en',
    post_url_pattern: '/blog/{slug}',
  });

  // Seed a published post
  const rPost = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: { title: 'Edge CMS Launch', slug: 'edge-cms-launch', body_html: '<p>Universal session test</p>' },
        },
      }),
    }),
    ctx
  );
  assert.equal(rPost.status, 200);
  const postId = (await rPost.json()).content_id;

  // Seed a published root page
  const rPage = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        post_type: 'page',
        status: 'published',
        translations: {
          en: { title: 'About Vyplo', slug: 'about-vyplo', body_html: '<p>About page</p>' },
        },
      }),
    }),
    ctx
  );
  assert.equal(rPage.status, 200);
  const pageId = (await rPage.json()).content_id;

  // Seed a Custom Collection ("docs")
  const rCol = await handleRequest(
    new Request(`${origin}/api/admin/content-types/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        name: 'Documentation',
        singular_name: 'Doc',
        slug: 'docs',
        description: 'Product documentation',
        public_archive: true,
        fields: [{ key: 'section', label: 'Section', type: 'text', required: false }],
      }),
    }),
    ctx
  );
  assert.equal(rCol.status, 201);

  // 1. Custom post_url_pattern '/blog/{slug}' resolves post + editUrl (with & without trailing slash)
  for (const reqPath of ['/blog/edge-cms-launch', '/blog/edge-cms-launch/']) {
    const rSessPost = await handleRequest(
      new Request(`${origin}/api/admin/session?path=${encodeURIComponent(reqPath)}`, {
        headers: { Cookie: admin.cookie },
      }),
      ctx
    );
    assert.equal(rSessPost.status, 200);
    const sPost = await rSessPost.json();
    assert.equal(sPost.authenticated, true);
    assert.ok(sPost.currentEntry, `Expected currentEntry for ${reqPath}`);
    assert.equal(sPost.currentEntry.post_type, 'post');
    assert.equal(sPost.currentEntry.id, postId);
    assert.equal(sPost.currentEntry.slug, 'edge-cms-launch');
    assert.equal(sPost.currentEntry.editUrl, `/admin/posts/edit/${postId}`);
  }

  // 2. Root single-segment page '/about-vyplo' resolves page + editUrl
  const rSessPage = await handleRequest(
    new Request(`${origin}/api/admin/session?path=${encodeURIComponent('/about-vyplo')}`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rSessPage.status, 200);
  const sPage = await rSessPage.json();
  assert.equal(sPage.authenticated, true);
  assert.ok(sPage.currentEntry, 'Expected currentEntry for root page');
  assert.equal(sPage.currentEntry.post_type, 'page');
  assert.equal(sPage.currentEntry.id, pageId);
  assert.equal(sPage.currentEntry.slug, 'about-vyplo');
  assert.equal(sPage.currentEntry.editUrl, `/admin/pages/edit/${pageId}`);

  // 3. Nested Custom Collection path '/docs/getting-started/intro' resolves collection + editUrl + collection metadata
  const rSessCol = await handleRequest(
    new Request(`${origin}/api/admin/session?path=${encodeURIComponent('/docs/getting-started/intro')}`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rSessCol.status, 200);
  const sCol = await rSessCol.json();
  assert.equal(sCol.authenticated, true);
  assert.ok(sCol.currentEntry, 'Expected currentEntry for custom collection path');
  assert.equal(sCol.currentEntry.post_type, 'collection');
  assert.equal(sCol.currentEntry.editUrl, '/admin/collections/docs');
  assert.equal(sCol.currentEntry.collectionSlug, 'docs');
  assert.equal(sCol.currentEntry.title, 'Documentation');

  // Non-admin author must not receive collection edit link
  const rAuthorCol = await handleRequest(
    new Request(`${origin}/api/admin/session?path=${encodeURIComponent('/docs/getting-started/intro')}`, {
      headers: { Cookie: author1.cookie },
    }),
    ctx
  );
  assert.equal(rAuthorCol.status, 200);
  const sAuthorCol = await rAuthorCol.json();
  assert.equal(sAuthorCol.authenticated, true);
  assert.equal(sAuthorCol.currentEntry, null);

  // 4. Unauthenticated request returns authenticated: false without leaking currentEntry
  const rUnauth = await handleRequest(
    new Request(`${origin}/api/admin/session?path=${encodeURIComponent('/blog/edge-cms-launch')}`),
    ctx
  );
  assert.equal(rUnauth.status, 200);
  const sUnauth = await rUnauth.json();
  assert.equal(sUnauth.authenticated, false);
  assert.equal(sUnauth.user, null);
  assert.equal(sUnauth.currentEntry, undefined);
  assert.equal(sUnauth.currentPost, undefined);
});

test('31. Editor formats date-only YYYY-MM-DD published_at as valid datetime-local value (YYYY-MM-DDT00:00)', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // Insert post with date-only published_at (as stored from Markdown frontmatter imports)
  const rCreate = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: origin },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: { title: 'Frontmatter Date Post', slug: 'frontmatter-date-post', body_html: '<p>Imported from Markdown</p>' },
        },
      }),
    }),
    ctx
  );
  assert.equal(rCreate.status, 200);
  const postId = (await rCreate.json()).content_id;

  // Persist exact YYYY-MM-DD date-only string in DB
  await ctx.db.run("UPDATE content SET published_at = '2026-04-21' WHERE id = ?", [postId]);

  const rEdit = await handleRequest(
    new Request(`${origin}/admin/posts/edit/${postId}`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rEdit.status, 200);
  const html = await rEdit.text();
  assert.ok(
    html.includes('type="datetime-local" name="published_at" value="2026-04-21T00:00"'),
    'Editor must format YYYY-MM-DD published_at as 2026-04-21T00:00 for datetime-local input'
  );

  // Full SQL datetime continues to format to YYYY-MM-DDTHH:MM cleanly
  await ctx.db.run("UPDATE content SET published_at = '2026-04-21 14:35:00' WHERE id = ?", [postId]);
  const rEditFull = await handleRequest(
    new Request(`${origin}/admin/posts/edit/${postId}`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rEditFull.status, 200);
  const htmlFull = await rEditFull.text();
  assert.ok(
    htmlFull.includes('type="datetime-local" name="published_at" value="2026-04-21T14:35"'),
    'Editor must format full SQL datetime as YYYY-MM-DDTHH:MM'
  );
});

test('32. MCP Pro (POST /mcp): initialize instructions/prompts, prompts/list & prompts/get, offset pagination & 80 KB budget guard', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  const callMcp = async (id, method, params = {}) => {
    const res = await handleRequest(
      new Request(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${admin.token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      }),
      ctx
    );
    assert.equal(res.status, 200);
    return res.json();
  };

  // 1. initialize returns non-empty instructions mentioning Vyplo & prompts capability
  const initRes = await callMcp(1, 'initialize', {});
  assert.equal(initRes.error, undefined);
  assert.equal(typeof initRes.result.instructions, 'string');
  assert.ok(initRes.result.instructions.length > 20, 'instructions must be non-empty');
  assert.ok(initRes.result.instructions.includes('Vyplo'), 'instructions must mention Vyplo');
  assert.ok(initRes.result.capabilities && initRes.result.capabilities.prompts, 'capabilities.prompts must be exposed');

  // 2. prompts/list returns the 4 built-in Vyplo prompts
  const listPromptsRes = await callMcp(2, 'prompts/list', {});
  assert.equal(listPromptsRes.error, undefined);
  assert.ok(Array.isArray(listPromptsRes.result.prompts));
  assert.equal(listPromptsRes.result.prompts.length, 4);
  const promptNames = listPromptsRes.result.prompts.map((p) => p.name);
  assert.deepEqual(promptNames, [
    'vyplo_wire_frontend',
    'vyplo_audit_seo',
    'vyplo_create_collection_page',
    'vyplo_post_migration_check',
  ]);

  // 3. prompts/get for vyplo_wire_frontend returns valid user message; unknown prompt returns -32602 error
  const getPromptRes = await callMcp(3, 'prompts/get', {
    name: 'vyplo_wire_frontend',
    arguments: { framework: 'nextjs-app', lang: 'fr' },
  });
  assert.equal(getPromptRes.error, undefined);
  assert.ok(Array.isArray(getPromptRes.result.messages) && getPromptRes.result.messages.length >= 1);
  assert.equal(getPromptRes.result.messages[0].role, 'user');
  assert.equal(getPromptRes.result.messages[0].content.type, 'text');
  assert.ok(getPromptRes.result.messages[0].content.text.includes('nextjs-app'));
  assert.ok(getPromptRes.result.messages[0].content.text.includes('fr'));
  assert.ok(getPromptRes.result.messages[0].content.text.includes('vyplo_get_integration_guide'));

  const badPromptRes = await callMcp(4, 'prompts/get', { name: 'vyplo_unknown_prompt' });
  assert.ok(badPromptRes.error, 'Unknown prompt must return a JSON-RPC error');
  assert.equal(badPromptRes.error.code, -32602);

  // 4. tools/call vyplo_list_posts with offset skips expected posts and returns remaining slice
  const createdIds = [];
  for (let i = 1; i <= 5; i++) {
    const ins = await ctx.db.run(
      "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))",
      [admin.id]
    );
    const cid = Number(ins.lastRowId);
    createdIds.push(cid);
    await ctx.db.run(
      "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text) VALUES (?, 'en', ?, ?, ?, '<p>Body</p>', 'Body')",
      [cid, `offset-post-${i}`, `Offset Post ${i}`, `Summary ${i}`]
    );
  }
  // vyplo_list_posts orders by c.id DESC
  const descIds = [...createdIds].reverse();

  const page1Res = await callMcp(5, 'tools/call', {
    name: 'vyplo_list_posts',
    arguments: { lang: 'en', status: 'published', limit: 2, offset: 0 },
  });
  assert.equal(page1Res.error, undefined);
  const page1Items = JSON.parse(page1Res.result.content[0].text);
  assert.deepEqual(page1Items.map((p) => p.id), descIds.slice(0, 2));

  const page2Res = await callMcp(6, 'tools/call', {
    name: 'vyplo_list_posts',
    arguments: { lang: 'en', status: 'published', limit: 2, offset: 2 },
  });
  assert.equal(page2Res.error, undefined);
  const page2Items = JSON.parse(page2Res.result.content[0].text);
  assert.deepEqual(page2Items.map((p) => p.id), descIds.slice(2, 4));

  const page3Res = await callMcp(7, 'tools/call', {
    name: 'vyplo_list_posts',
    arguments: { lang: 'en', status: 'published', limit: 10, offset: 4 },
  });
  assert.equal(page3Res.error, undefined);
  const page3Items = JSON.parse(page3Res.result.content[0].text);
  assert.deepEqual(page3Items.map((p) => p.id), descIds.slice(4));

  // 5. 80 KB context-safety response budget guard trims oversized array payloads
  const largeSummary = 'V'.repeat(5000);
  for (let i = 1; i <= 20; i++) {
    const ins = await ctx.db.run(
      "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))",
      [admin.id]
    );
    const cid = Number(ins.lastRowId);
    await ctx.db.run(
      "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text) VALUES (?, 'en', ?, ?, ?, '<p>Large</p>', 'Large')",
      [cid, `budget-post-${i}`, `Budget Guard Post ${i}`, largeSummary]
    );
  }

  const budgetRes = await callMcp(8, 'tools/call', {
    name: 'vyplo_list_posts',
    arguments: { lang: 'en', status: 'published', limit: 50, offset: 0 },
  });
  assert.equal(budgetRes.error, undefined);
  const serializedText = budgetRes.result.content[0].text;
  assert.ok(
    serializedText.length <= 82 * 1024,
    `Serialized MCP text (${serializedText.length} bytes) must stay within ~82 KB context budget`
  );
  const budgetPayload = JSON.parse(serializedText);
  assert.equal(budgetPayload.truncated_for_context_budget, true);
  assert.equal(budgetPayload.budget_bytes, 80 * 1024);
  assert.equal(budgetPayload.total_in_batch, 25); // 5 offset posts + 20 large posts
  assert.ok(budgetPayload.returned > 0 && budgetPayload.returned < budgetPayload.total_in_batch);
  assert.equal(budgetPayload.items.length, budgetPayload.returned);
});
