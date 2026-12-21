/**
 * Vyplo Wave 3 Functional & Regression Audit Suite (Zero Dependencies — uses node:test)
 * Covers all Wave 3 P0/P1 functional fixes end-to-end:
 *  1. Redirects modal DOM IDs (#rm-to, #rm-code) aligned with public/assets/admin-editor.js
 *  2. admin-editor.js zero undefined siteUrl references, .g-surface[data-visual], and .g-lp-frame flex: 0 0 auto
 *  3. Lead Reply (POST /api/admin/leads/reply) email-disabled guard & email.js replyTo forwarding
 *  4. Canvas Image Editor (POST /api/admin/media/edit-image) >2 MB upload acceptance & storage_key rotation on replace
 *  5. WP-Compat GET /wp-json/wp/v2/posts default per_page=20 (>1 post returned)
 *  6. MCP POST /mcp: vyplo_get_post preserves content.id on multilingual posts, notifications/initialized -> 202, vyplo_get_integration_guide respects headless & collections
 *  7. Distribution feeds: /rss.xml valid RSS 2.0, /llms.txt omits dead /{lang}/c/... in headless, /sitemap-en.xml emits xhtml:link hreflang
 *  8. [vyplo-form id="..."] numeric shortcode SSR rendering
 *  9. subscriber login redirect to /admin/profile (not /admin 403) & Quick Draft whitespace-only title 400
 * 10. French Editor renders Voir (not View) & Arabic RTL Dashboard renders .vp-spark-layout (direction: ltr) + .vp-table-scroll
 * 11. CLI --version (exit 0), unknown subcommand (exit 1), and Laravel connectProject (VyploProxyController.php + .gitignore .local-data/)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { createNodeContext } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { createSession, generateApiToken, hashPassword } from '../src/core/auth.js';
import { saveEmailConfig, sendTransactionalEmail } from '../src/core/email.js';
import { setSetting } from '../src/core/site-config.js';
import { connectProject } from '../bin/connect.mjs';

const ORIGIN = 'https://cms.vyplo.test';

function createIsolatedEnv(t) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-audit-v1-'));
  fs.cpSync(path.resolve('migrations'), path.join(tmpDir, 'migrations'), { recursive: true });
  const prevSecret = process.env.SESSION_SECRET;
  delete process.env.SESSION_SECRET;
  const ctx = createNodeContext(tmpDir);
  if (prevSecret !== undefined) process.env.SESSION_SECRET = prevSecret;
  ctx.siteUrl = ORIGIN;
  if (t && typeof t.after === 'function') {
    t.after(async () => {
      try {
        await ctx.db?.close?.();
      } catch {}
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    });
  }
  return { tmpDir, ctx };
}

async function seedUser(ctx, { username = 'rootadmin', role = 'admin', password = 'StrongPass!2026' } = {}) {
  const pwHash = await hashPassword(password);
  const ins = await ctx.db.run(
    'INSERT INTO users (username, email, password_hash, role, display_name) VALUES (?, ?, ?, ?, ?)',
    [username, `${username}@vyplo.test`, pwHash, role, username]
  );
  const id = Number(ins.lastRowId);
  const cookie = (await createSession(ctx, id, false)).split(';')[0];
  const token = await generateApiToken(ctx, id, `${username}-tok`);
  return { id, username, role, password, cookie, token };
}

function buildValidPngOverBytes(minBytes) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const makeChunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const ihdr = makeChunk('IHDR', ihdrData);
  const idatPayload = new Uint8Array(minBytes);
  idatPayload.set([0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01]);
  const idat = makeChunk('IDAT', idatPayload);
  const iend = makeChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(sig.length + ihdr.length + idat.length + iend.length);
  let off = 0;
  for (const part of [sig, ihdr, idat, iend]) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

test('1. Redirects modal DOM IDs (#rm-to, #rm-code) in /admin/redirects align with admin-editor.js', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  const res = await handleRequest(new Request(`${ORIGIN}/admin/redirects`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('id="redirect-modal"'), 'Redirects modal wrapper must exist');
  assert.ok(html.includes('id="rm-from"'), 'Redirects modal source input #rm-from must exist');
  assert.ok(html.includes('id="rm-to"'), 'Redirects modal destination input #rm-to must exist');
  assert.ok(html.includes('id="rm-code"'), 'Redirects modal status code select #rm-code must exist');

  const editorJs = fs.readFileSync(path.resolve('public/assets/admin-editor.js'), 'utf8');
  assert.ok(editorJs.includes("getElementById('rm-to')"), 'admin-editor.js must query #rm-to');
  assert.ok(editorJs.includes("getElementById('rm-code')"), 'admin-editor.js must query #rm-code');
});

test('2. admin-editor.js has zero undefined siteUrl references, uses .g-surface[data-visual], and admin-ui.js emits flex: 0 0 auto on .g-lp-frame', async (t) => {
  const editorJs = fs.readFileSync(path.resolve('public/assets/admin-editor.js'), 'utf8');

  // Verify valid JS syntax
  assert.doesNotThrow(() => new vm.Script(editorJs, { filename: 'public/assets/admin-editor.js' }));

  // Strip comments and string literals so only real JS identifier usages of siteUrl are checked,
  // and verify every line referencing siteUrl lives inside a function scope that declares `const siteUrl`.
  const lines = editorJs.split('\n');
  const siteUrlLines = [];
  for (let i = 0; i < lines.length; i++) {
    // Ignore CSS attribute selectors / string literals containing [name="siteUrl"]
    const stripped = lines[i].replace(/(['"`])(?:\\.|(?!\1).)*\1/g, (m) => (m.includes('${siteUrl}') ? m : '""'));
    if (/\bsiteUrl\b/.test(stripped)) {
      siteUrlLines.push({ lineNo: i + 1, text: lines[i] });
    }
  }
  assert.ok(siteUrlLines.length > 0, 'Expected siteUrl declarations in admin-editor.js');

  // Group into function blocks and confirm each function block with siteUrl declares `const siteUrl =`
  const declLineNos = siteUrlLines.filter((x) => /\b(?:const|let|var)\s+siteUrl\b/.test(x.text)).map((x) => x.lineNo);
  assert.ok(declLineNos.length >= 2, 'Expected local siteUrl declarations in resolveClientEntryUrl and runWpRest');
  for (const ref of siteUrlLines) {
    const hasPrecedingLocalDecl = declLineNos.some((d) => ref.lineNo >= d && ref.lineNo - d <= 60);
    assert.ok(
      hasPrecedingLocalDecl,
      `Potential undefined siteUrl reference at admin-editor.js:${ref.lineNo}: ${ref.text.trim()}`
    );
  }

  // Verify Forms Builder uses fbSiteUrl (regression guard for previously undefined siteUrl)
  assert.ok(editorJs.includes('const fbSiteUrl ='), 'Forms Builder must declare fbSiteUrl');
  assert.ok(editorJs.includes('.g-surface[data-visual='), 'admin-editor.js must target .g-surface[data-visual=...]');

  // Check admin-ui.js source and live /admin/posts/new CSS emit `flex: 0 0 auto` on `.g-lp-frame`
  const adminUiSrc = fs.readFileSync(path.resolve('src/core/admin-ui.js'), 'utf8');
  assert.match(adminUiSrc, /\.g-lp-frame\s*\{[^}]*\bflex:\s*0\s+0\s+auto\b/);

  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);
  const rNew = await handleRequest(new Request(`${ORIGIN}/admin/posts/new`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rNew.status, 200);
  const newHtml = await rNew.text();
  assert.match(newHtml, /\.g-lp-frame\s*\{[^}]*\bflex:\s*0\s+0\s+auto\b/);
});

test('3. Lead Reply (POST /api/admin/leads/reply) checks await getEmailConfig(ctx), handles disabled email cleanly & email.js supports replyTo', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  const leadIns = await ctx.db.run(
    `INSERT INTO leads (form_name, name, email, subject, message, status)
     VALUES ('contact', 'Grace Hopper', 'grace@navy.example', 'Edge Question', 'Need details on Workers', 'new')`
  );
  const leadId = Number(leadIns.lastRowId);

  // When email connector is disabled (default), POST /api/admin/leads/reply returns clean 400 JSON (never crashes)
  const rDisabled = await handleRequest(
    new Request(`${ORIGIN}/api/admin/leads/reply`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: leadId, subject: 'Re: Edge Question', message: 'Happy to share details!' }),
    }),
    ctx
  );
  assert.equal(rDisabled.status, 400);
  const disabledJson = await rDisabled.json();
  assert.equal(disabledJson.ok, false);
  assert.match(disabledJson.error, /Email connector is not configured/i);

  // Configure Resend email connector and verify sendTransactionalEmail forwards replyTo + leads/reply succeeds
  await saveEmailConfig(ctx, {
    provider: 'resend',
    from_email: 'noreply@vyplo.test',
    from_name: 'Vyplo Support',
    api_key: 're_test_audit_key',
  });

  const capturedPayloads = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    capturedPayloads.push({ url: String(url), body: JSON.parse(String(init.body || '{}')) });
    return new Response(JSON.stringify({ id: 'em_mock_1' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const directRes = await sendTransactionalEmail(ctx, {
      to: 'grace@navy.example',
      subject: 'Direct Reply Check',
      text: 'Hello Grace',
      html: '<p>Hello Grace</p>',
      replyTo: 'founders@vyplo.test',
    });
    assert.equal(directRes.ok, true);
    assert.equal(capturedPayloads[0].url, 'https://api.resend.com/emails');
    assert.equal(capturedPayloads[0].body.reply_to, 'founders@vyplo.test');

    const rReply = await handleRequest(
      new Request(`${ORIGIN}/api/admin/leads/reply`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: leadId, subject: 'Re: Edge Question', message: 'Here are the Workers details.' }),
      }),
      ctx
    );
    assert.equal(rReply.status, 200);
    const replyJson = await rReply.json();
    assert.deepEqual(replyJson, { ok: true, id: leadId, status: 'read' });
    assert.equal(capturedPayloads.length, 2);
    assert.deepEqual(capturedPayloads[1].body.to, ['grace@navy.example']);

    const leadRow = await ctx.db.first('SELECT status FROM leads WHERE id = ?', [leadId]);
    assert.equal(leadRow.status, 'read');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('4. Canvas Image Editor (POST /api/admin/media/edit-image) accepts >2 MB valid PNG and rotates storage_key on mode=replace', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  const origKey = '2026-12/original-canvas.png';
  const tinyPng = buildValidPngOverBytes(64);
  await ctx.storage.put(origKey, tinyPng, { contentType: 'image/png' });
  const medIns = await ctx.db.run(
    `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, dimensions, original_url, uploaded_by, alt_text, title)
     VALUES (?, 'original-canvas.png', 'png', 'image/png', 'image', ?, '1x1', ?, ?, 'Canvas alt', 'Canvas')`,
    [origKey, tinyPng.byteLength, `/media/${origKey}`, admin.id]
  );
  const mediaId = Number(medIns.lastRowId);

  // Build >2 MB valid PNG payload (exceeds default 2 MB safeFormData limit if not overridden)
  const bigPng = buildValidPngOverBytes(2_200_000);
  assert.ok(bigPng.byteLength > 2 * 1024 * 1024, 'Test PNG must exceed 2 MB');

  const fd = new FormData();
  fd.set('id', String(mediaId));
  fd.set('mode', 'replace');
  fd.set('dimensions', '640x480');
  fd.set('file', new File([bigPng], 'edited-large.png', { type: 'image/png' }));

  const rEdit = await handleRequest(
    new Request(`${ORIGIN}/api/admin/media/edit-image`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: ORIGIN },
      body: fd,
    }),
    ctx
  );
  assert.equal(rEdit.status, 200, 'edit-image must accept >2 MB valid PNG');
  const editJson = await rEdit.json();
  assert.equal(editJson.ok, true);
  assert.equal(editJson.mode, 'replace');
  assert.equal(Number(editJson.id), mediaId);
  assert.notEqual(editJson.storage_key, origKey, 'mode=replace must rotate storage_key for cache busting');

  const storedNew = await ctx.storage.get(editJson.storage_key);
  assert.ok(storedNew, 'New rotated storage object must exist');
  assert.equal(storedNew.size, bigPng.byteLength);
  assert.equal(storedNew.body.byteLength, bigPng.byteLength);

  const storedOld = await ctx.storage.get(origKey);
  assert.equal(storedOld, null, 'Previous storage object must be deleted after replacement');

  const dbRow = await ctx.db.first('SELECT storage_key, file_size, dimensions FROM media WHERE id = ?', [mediaId]);
  assert.equal(dbRow.storage_key, editJson.storage_key);
  assert.equal(Number(dbRow.file_size), bigPng.byteLength);
  assert.equal(dbRow.dimensions, '640x480');
});

test('5. WP-Compat GET /wp-json/wp/v2/posts defaults per_page to 20 and returns >1 published posts', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  for (let i = 1; i <= 3; i++) {
    const ins = await ctx.db.run(
      "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))",
      [admin.id]
    );
    await ctx.db.run(
      "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text) VALUES (?, 'en', ?, ?, ?, '<p>Body</p>', 'Body')",
      [ins.lastRowId, `wp-compat-post-${i}`, `WP Compat Post ${i}`, `Summary ${i}`]
    );
  }

  const rWp = await handleRequest(new Request(`${ORIGIN}/wp-json/wp/v2/posts`), ctx);
  assert.equal(rWp.status, 200);
  assert.equal(rWp.headers.get('X-WP-Total'), '3');
  assert.equal(rWp.headers.get('X-WP-TotalPages'), '1');
  const posts = await rWp.json();
  assert.ok(Array.isArray(posts));
  assert.equal(posts.length, 3, 'Default per_page=20 must return all 3 published posts (>1)');
});

test('6. MCP POST /mcp: vyplo_get_post preserves content.id on multilingual posts, notifications/initialized returns 202, and vyplo_get_integration_guide reflects headless & collections', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  // Seed post #1 (EN only -> ct.id=1) and post #2 (EN + FR -> content.id=2, FR ct.id=3)
  const p1 = await ctx.db.run("INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))", [admin.id]);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'first-post', 'First', '<p>1</p>', '1')",
    [p1.lastRowId]
  );
  const p2 = await ctx.db.run("INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))", [admin.id]);
  const post2Id = Number(p2.lastRowId);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'multi-post', 'Multi EN', '<p>EN</p>', 'EN')",
    [post2Id]
  );
  const frTr = await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'fr', 'multi-post-fr', 'Multi FR', '<p>FR</p>', 'FR')",
    [post2Id]
  );
  assert.notEqual(Number(frTr.lastRowId), post2Id, 'Test setup requires ct.id !== content.id for FR translation');

  // 6a. vyplo_get_post must preserve content.id (not ct.id)
  const rGet = await handleRequest(
    new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'vyplo_get_post', arguments: { id: post2Id, lang: 'fr' } },
      }),
    }),
    ctx
  );
  assert.equal(rGet.status, 200);
  const getRpc = await rGet.json();
  const postPayload = JSON.parse(getRpc.result.content[0].text);
  assert.equal(postPayload.id, post2Id, 'vyplo_get_post must return content.id, not content_translations.id');
  assert.equal(postPayload.content_id, post2Id);
  assert.equal(postPayload.lang, 'fr');

  // 6b. notifications/initialized returns HTTP 202 with empty body
  const rNotif = await handleRequest(
    new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    }),
    ctx
  );
  assert.equal(rNotif.status, 202);
  assert.equal(await rNotif.text(), '');

  // 6c. vyplo_get_integration_guide in headless mode reflects site_mode, collections, and omits ./frontend/*.html
  await setSetting(ctx, 'site_config', {
    site_name: 'Headless Hub',
    site_mode: 'headless',
    frontend_url: 'https://front.vyplo.test',
    default_lang: 'en',
    languages: ['en', 'fr'],
  });
  await ctx.db.run(
    `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive)
     VALUES ('projects', 'Projects', 'Project', 'Case studies', '[{"name":"client","label":"Client","type":"text"}]', 1)`
  );

  const rGuide = await handleRequest(
    new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'vyplo_get_integration_guide', arguments: {} },
      }),
    }),
    ctx
  );
  assert.equal(rGuide.status, 200);
  const guide = JSON.parse((await rGuide.json()).result.content[0].text);
  assert.equal(guide.site_mode, 'headless');
  assert.equal(guide.frontend_workflow?.mode, 'headless');
  assert.equal(guide.frontend_workflow?.do_not_create_frontend_dir, true);
  assert.equal(guide.frontend_workflow?.files, undefined);
  assert.equal(guide.frontend_workflow?.recommended_dir, undefined);
  const guideJsonText = JSON.stringify(guide);
  assert.ok(!guideJsonText.includes('frontend/index.html'), 'headless guide must not emit hardcoded frontend/*.html paths');
  assert.ok(guide.collections.some((c) => c.slug === 'projects' && c.public_archive === true), 'Guide must list projects collection');
});

test('7. Distribution feeds: /rss.xml returns RSS 2.0 XML, /llms.txt in headless omits dead /{lang}/c/... URLs, and /sitemap-en.xml emits xhtml:link hreflang', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  await setSetting(ctx, 'site_config', {
    site_name: 'Feed Site',
    tagline: 'Edge RSS & GEO',
    site_mode: 'fullstack',
    default_lang: 'en',
    languages: ['en', 'fr'],
  });
  await setSetting(ctx, 'seo_global', { allow_indexing: true });

  const ins = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))",
    [admin.id]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text, robots_index) VALUES (?, 'en', 'rss-hello', 'RSS Hello', 'Hello summary', '<p>Body</p>', 'Body', 1)",
    [ins.lastRowId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text, robots_index) VALUES (?, 'fr', 'rss-bonjour', 'RSS Bonjour', 'Résumé', '<p>Corps</p>', 'Corps', 1)",
    [ins.lastRowId]
  );
  await ctx.db.run(
    `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive)
     VALUES ('showcase', 'Showcase', 'Item', 'Public showcase', '[]', 1)`
  );

  // /rss.xml -> valid RSS 2.0 XML
  const rRss = await handleRequest(new Request(`${ORIGIN}/rss.xml`), ctx);
  assert.equal(rRss.status, 200);
  assert.ok((rRss.headers.get('Content-Type') || '').includes('application/rss+xml'));
  const rssXml = await rRss.text();
  assert.ok(rssXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(rssXml.includes('<rss version="2.0"'));
  assert.ok(rssXml.includes('<channel>') && rssXml.includes('<title>Feed Site</title>'));
  assert.ok(rssXml.includes('<item><title>RSS Hello</title>'));

  // /sitemap-en.xml -> includes xhtml:link hreflang alternates + x-default
  const rSmEn = await handleRequest(new Request(`${ORIGIN}/sitemap-en.xml`), ctx);
  assert.equal(rSmEn.status, 200);
  const smXml = await rSmEn.text();
  assert.ok(smXml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'));
  assert.ok(smXml.includes('<xhtml:link rel="alternate" hreflang="en"'));
  assert.ok(smXml.includes('<xhtml:link rel="alternate" hreflang="fr"'));
  assert.ok(smXml.includes('<xhtml:link rel="alternate" hreflang="x-default"'));

  // /llms.txt in headless mode -> omits dead /{lang}/c/... URLs, uses API endpoint instead
  await setSetting(ctx, 'site_config', {
    site_name: 'Feed Site',
    tagline: 'Edge RSS & GEO',
    site_mode: 'headless',
    frontend_url: 'https://front.vyplo.test',
    default_lang: 'en',
    languages: ['en', 'fr'],
  });
  const rLlms = await handleRequest(new Request(`${ORIGIN}/llms.txt`), ctx);
  assert.equal(rLlms.status, 200);
  const llmsTxt = await rLlms.text();
  assert.ok(llmsTxt.includes('/api/v1/collections/showcase'), 'headless /llms.txt must reference API collection endpoint');
  assert.ok(!llmsTxt.includes('/en/c/showcase'), 'headless /llms.txt must omit dead /{lang}/c/... URLs');
});

test('8. [vyplo-form id="..."] numeric shortcode renders the form in public SSR', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  const rFormSave = await handleRequest(
    new Request(`${ORIGIN}/api/admin/forms/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Numeric Shortcode Form',
        slug: 'numeric-ssr-form',
        submit_label: 'Send Now',
        confirmation_type: 'message',
        confirmation_message: 'Received!',
        is_active: true,
        fields: [
          { name: 'name', label: 'Your Name', type: 'text', required: true, width: 50 },
          { name: 'email', label: 'Email Address', type: 'email', required: true, width: 50 },
        ],
      }),
    }),
    ctx
  );
  assert.equal(rFormSave.status, 200);
  const savedForm = await rFormSave.json();
  const formId = Number(savedForm.form?.id);
  assert.ok(Number.isInteger(formId) && formId > 0);

  const rPost = await handleRequest(
    new Request(`${ORIGIN}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'SSR Shortcode By ID',
            slug: 'ssr-shortcode-by-id',
            body_html: `<p>Contact us below:</p><p>[vyplo-form id="${formId}"]</p>`,
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(rPost.status, 200);

  const rPage = await handleRequest(new Request(`${ORIGIN}/en/ssr-shortcode-by-id`), ctx);
  assert.equal(rPage.status, 200);
  const html = await rPage.text();
  assert.ok(html.includes('<form class="vp-dyn-form"'), 'SSR page must render form markup for [vyplo-form id="..."]');
  assert.ok(html.includes('data-vyplo-form-ssr="1"'));
  assert.ok(html.includes('data-form-slug="numeric-ssr-form"'));
  assert.ok(html.includes('Send Now'));
  assert.ok(!html.includes(`[vyplo-form id="${formId}"]`), 'Raw shortcode must be replaced in SSR output');
});

test('9. subscriber login redirects to /admin/profile (not /admin 403), and Quick Draft rejects whitespace-only title with 400', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);
  await seedUser(ctx, { username: 'subreader', role: 'subscriber', password: 'SubPass!2026' });

  const fdLogin = new FormData();
  fdLogin.set('username', 'subreader');
  fdLogin.set('password', 'SubPass!2026');
  const rLogin = await handleRequest(
    new Request(`${ORIGIN}/admin/login`, {
      method: 'POST',
      headers: { Origin: ORIGIN },
      body: fdLogin,
    }),
    ctx
  );
  assert.equal(rLogin.status, 302);
  assert.equal(rLogin.headers.get('Location'), '/admin/profile', 'subscriber login must redirect to /admin/profile');

  const subCookie = (rLogin.headers.get('Set-Cookie') || '').split(';')[0];
  assert.ok(subCookie.startsWith('vy_session='));

  const rProfile = await handleRequest(new Request(`${ORIGIN}/admin/profile`, { headers: { Cookie: subCookie } }), ctx);
  assert.equal(rProfile.status, 200, 'subscriber must be able to access /admin/profile');

  const rDash = await handleRequest(new Request(`${ORIGIN}/admin`, { headers: { Cookie: subCookie } }), ctx);
  assert.equal(rDash.status, 403, 'subscriber accessing /admin directly gets 403, proving /admin/profile redirect avoids 403');

  // Quick Draft whitespace-only title/body -> 400
  const rQuickDraft = await handleRequest(
    new Request(`${ORIGIN}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        translations: {
          en: { title: '   \t\n  ', body_html: '<p>   </p>' },
        },
      }),
    }),
    ctx
  );
  assert.equal(rQuickDraft.status, 400);
  const qdJson = await rQuickDraft.json();
  assert.equal(qdJson.ok, false);
});

test('10. French Editor renders Voir (not View) & Arabic RTL Dashboard renders .vp-spark-layout with direction: ltr and .vp-table-scroll around tables', async (t) => {
  const { ctx } = createIsolatedEnv(t);
  const admin = await seedUser(ctx);

  // French Editor checks
  await setSetting(ctx, 'site_config', { admin_lang: 'fr', default_lang: 'fr' });
  const rFrNew = await handleRequest(new Request(`${ORIGIN}/admin/posts/new`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rFrNew.status, 200);
  const frNewHtml = await rFrNew.text();
  assert.ok(
    frNewHtml.includes('<button type="button" class="btn btn-sm ed-mode-btn" data-mode="preview">Voir</button>'),
    'French Editor preview mode button must render Voir'
  );
  assert.ok(!frNewHtml.includes('data-mode="preview">View</button>'), 'French Editor must not render English View');

  // Arabic RTL Dashboard checks
  await setSetting(ctx, 'site_config', { admin_lang: 'ar', default_lang: 'ar' });
  const rArDash = await handleRequest(new Request(`${ORIGIN}/admin`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rArDash.status, 200);
  const arHtml = await rArDash.text();
  assert.ok(arHtml.includes('dir="rtl"'), 'Arabic dashboard must render dir="rtl"');
  assert.match(arHtml, /\.vp-spark-layout\s*\{[^}]*\bdirection:\s*ltr\b/, '.vp-spark-layout must enforce direction: ltr');
  assert.ok(arHtml.includes('<div class="vp-spark-layout">'), 'Dashboard must render .vp-spark-layout');
  assert.ok(arHtml.includes('<div class="vp-table-scroll">'), 'Dashboard must wrap tables in .vp-table-scroll');
  assert.match(arHtml, /<div class="vp-table-scroll">\s*<table\b/);
});

test('11. CLI --version exits 0, unknown subcommand exits 1, and Laravel connectProject generates VyploProxyController.php + .gitignore with .local-data/', async (t) => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
  const cliPath = path.resolve('bin/cli.js');

  const verRes = spawnSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' });
  assert.equal(verRes.status, 0, `Expected --version exit 0, got ${verRes.status} (stderr: ${verRes.stderr})`);
  assert.ok(verRes.stdout.includes(pkg.version), `Expected --version output to include ${pkg.version}, got: ${verRes.stdout}`);

  const unkRes = spawnSync(process.execPath, [cliPath, 'unknown-subcmd'], { encoding: 'utf8' });
  assert.equal(unkRes.status, 1, `Expected unknown subcommand exit 1, got ${unkRes.status}`);
  assert.match(unkRes.stderr, /Unknown command:\s*unknown-subcmd/i);

  // Laravel connectProject test
  const tmpLaravel = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-laravel-audit-'));
  t.after(() => {
    try {
      fs.rmSync(tmpLaravel, { recursive: true, force: true });
    } catch {}
  });
  fs.writeFileSync(path.join(tmpLaravel, 'artisan'), '#!/usr/bin/env php\n', 'utf8');
  fs.writeFileSync(
    path.join(tmpLaravel, 'composer.json'),
    JSON.stringify({ name: 'acme/laravel-site', require: { php: '^8.2', 'laravel/framework': '^11.0' } }, null, 2),
    'utf8'
  );
  fs.mkdirSync(path.join(tmpLaravel, 'routes'), { recursive: true });
  fs.writeFileSync(path.join(tmpLaravel, 'routes', 'web.php'), "<?php\n\nuse Illuminate\\Support\\Facades\\Route;\n", 'utf8');

  const conn = connectProject(tmpLaravel, {
    vyploUrl: 'http://127.0.0.1:8787',
    defaultLang: 'en',
    agent: 'none',
    importContent: false,
    bindForms: false,
    writeGuide: false,
    createRedirects: false,
    importLocalImages: false,
    dryRun: false,
  });

  assert.equal(conn.stack.framework, 'laravel');
  const ctrlPath = path.join(tmpLaravel, 'app', 'Http', 'Controllers', 'VyploProxyController.php');
  assert.ok(fs.existsSync(ctrlPath), 'VyploProxyController.php must be generated for Laravel');
  assert.ok(fs.readFileSync(ctrlPath, 'utf8').includes('class VyploProxyController'));

  const gitignorePath = path.join(tmpLaravel, '.gitignore');
  assert.ok(fs.existsSync(gitignorePath), '.gitignore must be created/updated for Laravel');
  assert.ok(fs.readFileSync(gitignorePath, 'utf8').includes('.local-data/'), '.gitignore must include .local-data/');
});
