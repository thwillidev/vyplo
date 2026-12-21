/**
 * Vyplo Enterprise Security Test Suite (Zero Dependencies — uses node:test)
 * Verifies:
 *  1. Unauthenticated Draft/Trash Isolation (REST API v1)
 *  2. Strict RBAC & Ownership Enforcement (Admin vs Author vs Subscriber)
 *  3. LLM API Secret Masking in Admin HTML & Preservation on Blank Save
 *  4. Anti-XSS on HTML Sanitizer & Uploaded SVG/HTML Media Serving
 *  5. SSRF Guard (IPv4/IPv6 loopback, RFC1918, cloud metadata, obfuscated IPs, credentials, webhooks, MCP)
 *  6. Strict Path Containment (Traversal bypass resistance: ....//, backslashes, NUL bytes)
 *  7. CSRF Origin/Referer Enforcement on Admin POST
 *  8. Login Brute-Force Rate Limiting & Waitlist Abuse Cap
 *  9. Cryptographic Non-Hardcoded Session Secret & Malformed Cookie Resilience
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createNodeContext, resolveContainedPath } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { createSession, generateApiToken, hashPassword, parseCookies } from '../src/core/auth.js';
import { assertSafeExternalUrl, checkRateLimit, resetRateLimit, safeFetchExternal, sanitizeHtml, sniffSafeMedia, timingSafeEqualStr } from '../src/core/security.js';
import { renderHtmlDocument } from '../src/core/renderer.js';
import { computeSeoScore } from '../src/core/seo-score.js';
import { matchRedirectPattern, validateRedirectRule } from '../src/core/redirects.js';
import { renderDefaultStyles } from '../src/themes/default/styles.js';
import { setSetting } from '../src/core/site-config.js';
import { coseKeyToSpki, derEcdsaToRaw, generateTotpCode, toBase64Url } from '../src/core/auth-security.js';

function createIsolatedEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-sec-'));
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
    editor: await mk('chiefeditor', 'editor'),
    author1: await mk('authorone', 'author'),
    author2: await mk('authortwo', 'author'),
    subscriber: await mk('basicuser', 'subscriber'),
  };
}

test('1. Unauthenticated requests cannot read draft or trashed posts/pages by numeric ID', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, author2 } = await seedUsers(ctx);

  const insPost = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)",
    [author1.id]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'secret-draft', 'Top Secret Draft', '<p>Classified</p>', 'Classified')",
    [insPost.lastRowId]
  );
  const insPage = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id) VALUES ('page', 'trash', ?)",
    [admin.id]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'deleted-page', 'Deleted Page', '<p>Gone</p>', 'Gone')",
    [insPage.lastRowId]
  );

  // Public unauthenticated ID enumeration -> MUST 404
  const rPubPost = await handleRequest(new Request(`https://cms.vyplo.test/api/v1/posts/${insPost.lastRowId}?lang=en`), ctx);
  assert.equal(rPubPost.status, 404);
  const rPubPage = await handleRequest(new Request(`https://cms.vyplo.test/api/v1/pages/${insPage.lastRowId}?lang=en`), ctx);
  assert.equal(rPubPage.status, 404);

  // Another author -> MUST 404
  const rOtherAuthor = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${insPost.lastRowId}?lang=en`, {
      headers: { Authorization: `Bearer ${author2.token}` },
    }),
    ctx
  );
  assert.equal(rOtherAuthor.status, 404);

  // Owning author & admin -> 200
  const rOwnAuthor = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${insPost.lastRowId}?lang=en`, {
      headers: { Authorization: `Bearer ${author1.token}` },
    }),
    ctx
  );
  assert.equal(rOwnAuthor.status, 200);
  const rAdmin = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${insPost.lastRowId}?lang=en`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    }),
    ctx
  );
  assert.equal(rAdmin.status, 200);
});

test('2. Strict RBAC prevents privilege escalation and enforces author ownership', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, author2, subscriber } = await seedUsers(ctx);

  // Subscriber cannot view /admin, /admin/posts, /admin/users, /admin/connectors
  for (const p of ['/admin', '/admin/posts', '/admin/users', '/admin/connectors', '/admin/settings']) {
    const r = await handleRequest(new Request(`https://cms.vyplo.test${p}`, { headers: { Cookie: subscriber.cookie } }), ctx);
    assert.equal(r.status, 403, `Subscriber must be forbidden on ${p}`);
  }
  // Subscriber CAN view /admin/profile
  const rProf = await handleRequest(new Request('https://cms.vyplo.test/admin/profile', { headers: { Cookie: subscriber.cookie } }), ctx);
  assert.equal(rProf.status, 200);

  // Author cannot create admin user or access /admin/connectors or /api/v1/settings
  const fd = new FormData();
  fd.set('username', 'pwned');
  fd.set('email', 'pwned@evil.test');
  fd.set('role', 'admin');
  fd.set('password', 'Password123!');
  const rEsc = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/create', {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: fd,
    }),
    ctx
  );
  assert.equal(rEsc.status, 403);

  const rConn = await handleRequest(new Request('https://cms.vyplo.test/admin/connectors', { headers: { Cookie: author1.cookie } }), ctx);
  assert.equal(rConn.status, 403);

  const rSetApi = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/settings', { headers: { Authorization: `Bearer ${author1.token}` } }),
    ctx
  );
  assert.equal(rSetApi.status, 403);

  // Author2 cannot PATCH or DELETE Author1's post via REST API v1 or MCP
  const ins = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'published', ?)", [author1.id]);
  const rPatch = await handleRequest(
    new Request(`https://cms.vyplo.test/api/v1/posts/${ins.lastRowId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author2.token}` },
      body: JSON.stringify({ title: 'Hijacked' }),
    }),
    ctx
  );
  assert.equal(rPatch.status, 403);

  const rMcpDel = await handleRequest(
    new Request('https://cms.vyplo.test/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author2.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'vyplo_delete_post', arguments: { id: ins.lastRowId } } }),
    }),
    ctx
  );
  const delJson = await rMcpDel.json();
  assert.ok(delJson.error && delJson.error.code === -32003, 'Author2 must not delete Author1 post via MCP');

  // Admin CAN read /api/v1/settings
  const rAdminSet = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/settings', { headers: { Authorization: `Bearer ${admin.token}` } }),
    ctx
  );
  assert.equal(rAdminSet.status, 200);
});

test('3. Stored LLM API keys are never rendered in Admin HTML and preserved when form field is blank', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  await setSetting(ctx, 'ai_connectors', {
    active_provider: 'openai',
    openai_key: 'sk-super-secret-live-key-9999',
    gemini_key: 'AIza-secret-gemini-8888',
  });

  const rPage = await handleRequest(new Request('https://cms.vyplo.test/admin/connectors?tab=llms', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rPage.status, 200);
  const html = await rPage.text();
  assert.ok(!html.includes('sk-super-secret-live-key-9999'), 'OpenAI key must NEVER appear in HTML');
  assert.ok(!html.includes('AIza-secret-gemini-8888'), 'Gemini key must NEVER appear in HTML');
  assert.ok(html.includes('configured'), 'Should show configured placeholder');

  // Submitting blank openai_key preserves existing key
  const fd = new FormData();
  fd.set('active_provider', 'openai');
  fd.set('openai_key', '');
  fd.set('gemini_key', '');
  const rSave = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/connectors/save', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fd,
    }),
    ctx
  );
  assert.equal(rSave.status, 302);
  const saved = JSON.parse((await ctx.db.first("SELECT value_json FROM settings WHERE key = 'ai_connectors'")).value_json);
  assert.ok(!saved.openai_key && String(saved.openai_key_enc || '').startsWith('v2:'), 'OpenAI key must be encrypted at rest');
  assert.ok(!saved.gemini_key && String(saved.gemini_key_enc || '').startsWith('v2:'), 'Gemini key must be encrypted at rest');
  const { getAiConfig } = await import('../src/core/ai-connectors.js');
  const dec = await getAiConfig(ctx);
  assert.equal(dec.openai_key, 'sk-super-secret-live-key-9999');
  assert.equal(dec.gemini_key, 'AIza-secret-gemini-8888');
});

test('4. Uploaded SVG and HTML media files are sandboxed & forced as attachment (Anti-Stored-XSS)', async () => {
  const { ctx } = createIsolatedEnv();
  const svgPayload = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(document.cookie)"></svg>';
  await ctx.storage.put('evil.svg', svgPayload, { contentType: 'image/svg+xml' });
  await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size) VALUES ('evil.svg', 'evil.svg', 'svg', 'image/svg+xml', 'image', ?)",
    [svgPayload.length]
  );

  const rSvg = await handleRequest(new Request('https://cms.vyplo.test/media/evil.svg'), ctx);
  assert.equal(rSvg.status, 200);
  assert.equal(rSvg.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(rSvg.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");
  assert.equal(rSvg.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(rSvg.headers.get('Content-Disposition'), 'attachment');

  const htmlPayload = '<!doctype html><html><body><script>alert(document.cookie)</script></body></html>';
  await ctx.storage.put('evil.html', htmlPayload, { contentType: 'text/html' });
  await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size) VALUES ('evil.html', 'evil.html', 'html', 'text/html', 'document', ?)",
    [htmlPayload.length]
  );

  const rHtml = await handleRequest(new Request('https://cms.vyplo.test/media/evil.html'), ctx);
  assert.equal(rHtml.status, 200);
  assert.equal(rHtml.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(rHtml.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");
  assert.equal(rHtml.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(rHtml.headers.get('Content-Disposition'), 'attachment');

  // Safe inline media (PNG & MP4) must allow native top-level playback without sandbox while blocking scripts/objects
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  await ctx.storage.put('safe.png', pngBytes, { contentType: 'image/png' });
  await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size) VALUES ('safe.png', 'safe.png', 'png', 'image/png', 'image', ?)",
    [pngBytes.byteLength]
  );
  const mp4Bytes = new Uint8Array([
    0x00, 0x00, 0x00, 0x10, 0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  ]);
  await ctx.storage.put('clip.mp4', mp4Bytes, { contentType: 'video/mp4' });
  await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size) VALUES ('clip.mp4', 'clip.mp4', 'mp4', 'video/mp4', 'video', ?)",
    [mp4Bytes.byteLength]
  );

  for (const [key, expectedMime] of [['safe.png', 'image/png'], ['clip.mp4', 'video/mp4']]) {
    const rSafe = await handleRequest(new Request(`https://cms.vyplo.test/media/${key}`), ctx);
    assert.equal(rSafe.status, 200);
    assert.equal(rSafe.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(rSafe.headers.get('Content-Type'), expectedMime);
    assert.equal(rSafe.headers.get('Content-Disposition'), null);
    const csp = rSafe.headers.get('Content-Security-Policy') || '';
    assert.ok(csp.includes("media-src 'self'"), `${key} CSP must include media-src 'self'`);
    assert.ok(csp.includes("script-src 'none'"), `${key} CSP must include script-src 'none'`);
    assert.ok(csp.includes("object-src 'none'"), `${key} CSP must include object-src 'none'`);
    assert.ok(!csp.includes('sandbox'), `${key} CSP must NOT include sandbox`);
  }

  // HTML sanitizer tests
  const dirty = '<p>Hi</p><script>alert(1)</script><svg onload=alert(2)><a href="&#106;avascript:alert(3)">x</a><img src="x" onerror="alert(4)">';
  const clean = sanitizeHtml(dirty);
  assert.ok(!clean.includes('script') && !clean.includes('alert') && !clean.includes('onerror') && !clean.includes('svg'));
});

test('5. SSRF Guard blocks loopback, RFC1918, cloud metadata, obfuscated IPs, IPv6 & credentials', async () => {
  const blockedUrls = [
    'http://127.0.0.1/admin',
    'http://localhost:8788/health',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://10.0.0.1/internal',
    'http://172.16.5.4/internal',
    'http://192.168.1.1/router',
    'http://0.0.0.0/',
    'http://2130706433/', // 127.0.0.1 decimal
    'http://0x7f000001/', // 127.0.0.1 hex
    'http://0177.0.0.1/', // 127.0.0.1 octal
    'http://127.1/', // shorthand loopback
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[fe80::1]/',
    'http://[fc00::1]/',
    'http://user:pass@example.com/img.png',
    'file:///etc/passwd',
    'ftp://example.com/file',
  ];
  for (const u of blockedUrls) {
    assert.throws(() => assertSafeExternalUrl(u), `Must block SSRF URL: ${u}`);
  }
  assert.doesNotThrow(() => assertSafeExternalUrl('https://vyplo.dev/assets/logo.svg'));

  // Verify API v1 media URL ingestion & MCP tool reject SSRF
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const rApiSsrf = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
    }),
    ctx
  );
  assert.equal(rApiSsrf.status, 400);

  const rMcpSsrf = await handleRequest(
    new Request('https://cms.vyplo.test/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'vyplo_upload_media_url', arguments: { url: 'http://127.0.0.1:8788/health' } } }),
    }),
    ctx
  );
  assert.ok((await rMcpSsrf.json()).error, 'MCP upload_media_url must reject loopback SSRF');
});

test('6. Strict path containment blocks traversal bypasses (....//, backslashes, NUL bytes)', () => {
  const base = path.resolve(os.tmpdir(), 'vyplo-base-dir');
  assert.equal(resolveContainedPath(base, '../../etc/passwd'), null);
  assert.equal(resolveContainedPath(base, '....//....//etc/passwd'), null);
  assert.equal(resolveContainedPath(base, '..\\..\\Windows\\win.ini'), null);
  assert.equal(resolveContainedPath(base, 'ok/file.png\0.jpg'), null);
  const ok = resolveContainedPath(base, '2026-12/photo.png');
  assert.ok(ok && ok.startsWith(base + path.sep));
});

test('7. CSRF check blocks cross-origin and stripped-Origin/Referer admin POST', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  const rCross = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/lang', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://attacker.evil' },
      body: new FormData(),
    }),
    ctx
  );
  assert.equal(rCross.status, 403);

  const rMissing = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/lang', {
      method: 'POST',
      headers: { Cookie: admin.cookie },
      body: new FormData(),
    }),
    ctx
  );
  assert.equal(rMissing.status, 403);
});

test('8. Login brute-force, IP header spoofing & waitlist rate limiting return 429', async () => {
  const { ctx } = createIsolatedEnv();
  await seedUsers(ctx);

  // Spoofing CF-Connecting-IP on Node without TRUST_PROXY=1 MUST NOT bypass rate limit
  let lastStatus = 0;
  for (let i = 0; i < 12; i++) {
    const fd = new FormData();
    fd.set('username', 'rootadmin');
    fd.set('password', 'wrong-pass');
    const r = await handleRequest(
      new Request('https://cms.vyplo.test/admin/login', {
        method: 'POST',
        headers: {
          Origin: 'https://cms.vyplo.test',
          'X-Vyplo-Remote-Addr': '203.0.113.55',
          'CF-Connecting-IP': `198.18.0.${i + 1}`,
        },
        body: fd,
      }),
      ctx
    );
    lastStatus = r.status;
  }
  assert.equal(lastStatus, 429);

  // Eviction flood MUST NOT wipe active blocked bucket
  const floodKey = 'login-uid:flood-test-victim';
  for (let i = 0; i < 11; i++) checkRateLimit(floodKey, 10, 60_000);
  assert.equal(checkRateLimit(floodKey, 10, 60_000).allowed, false);
  for (let i = 0; i < 10_050; i++) checkRateLimit(`noise:${i}`, 10, 60_000);
  assert.equal(checkRateLimit(floodKey, 10, 60_000).allowed, false, 'Blocked bucket must survive eviction flood');

  // Waitlist rate limit
  let wlStatus = 0;
  for (let i = 0; i < 7; i++) {
    const r = await handleRequest(
      new Request('https://cms.vyplo.test/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '198.51.100.77' },
        body: JSON.stringify({ email: `user${i}@example.com` }),
      }),
      ctx
    );
    wlStatus = r.status;
  }
  assert.equal(wlStatus, 429);
});

test('9. Session secret is never hardcoded default & malformed cookies do not crash', () => {
  const { ctx } = createIsolatedEnv();
  assert.notEqual(ctx.secrets.sessionSecret, 'dev-insecure-session-secret-change-me');
  assert.ok(ctx.secrets.sessionSecret.length >= 64);
  assert.equal(timingSafeEqualStr('abc', 'abc'), true);
  assert.equal(timingSafeEqualStr('abc', 'abd'), false);
  assert.equal(timingSafeEqualStr('abc', 'ab'), false);

  const req = new Request('https://cms.vyplo.test/', { headers: { Cookie: 'vy_session=%E0%A4%A; ok=1' } });
  const parsed = parseCookies(req);
  assert.equal(parsed.ok, '1');
});

test('10. Stored XSS hardening: media filename, Admin CSP, JSON-LD, Customizer CSS, /\\ URL & empty rel', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  // Admin HTML has strict script-src 'self' CSP (no unsafe-inline)
  const rConn = await handleRequest(new Request('https://cms.vyplo.test/admin/connectors?tab=snippets', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rConn.status, 200);
  const csp = rConn.headers.get('Content-Security-Policy') || '';
  assert.ok(csp.includes("script-src 'self'") && !csp.includes("script-src 'self' 'unsafe-inline'"), `Admin CSP must block inline scripts: ${csp}`);

  // Media upload sanitizes malicious filename (and requires valid magic bytes)
  const fd = new FormData();
  const validPngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  fd.set('file', new File([validPngBytes], '"><img src=x onerror=alert(1)>.png', { type: 'image/png' }));
  const rUp = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/upload', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fd,
    }),
    ctx
  );
  assert.equal(rUp.status, 200);
  const upData = await rUp.json();
  const row = await ctx.db.first('SELECT file_name, title FROM media WHERE id = ?', [upData.id]);
  assert.ok(!row.file_name.includes('<') && !row.file_name.includes('"') && !row.title.includes('<'));

  // JSON-LD escapes </script>
  const docRes = renderHtmlDocument({
    lang: 'en',
    title: 'Test',
    body: '<p>ok</p>',
    jsonLd: { '@type': 'Article', headline: '</script><script>alert(1)</script>' },
    siteConfig: { site_name: 'Vyplo' },
  });
  const doc = typeof docRes === 'string' ? docRes : await docRes.text();
  assert.ok(!doc.includes('</script><script>alert(1)</script>'));
  assert.ok(doc.includes('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e'));

  // Theme CSS strips non-hex color injection
  const css = renderDefaultStyles({ accent: 'red;}</style><script>alert(1)</script>' });
  assert.ok(!css.includes('</style>') && !css.includes('<script>'));

  // Protocol-relative /\ URL & empty rel=""
  const cleaned = sanitizeHtml('<a href="/\\evil.com/phish" target="_blank" rel="">Go</a>');
  assert.ok(!cleaned.includes('evil.com'));
  const blankClean = sanitizeHtml('<a href="https://vyplo.dev" target="_blank" rel="">Go</a>');
  assert.ok(blankClean.includes('noopener noreferrer'));
});

test('11. AI connector SSRF & IPv6-compatible/SIIT/DNS SSRF defenses', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  // Connectors save rejects SSRF custom_url and ollama_url
  const fd1 = new FormData();
  fd1.set('active_provider', 'custom');
  fd1.set('custom_url', 'http://169.254.169.254/latest/meta-data/');
  const r1 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/connectors/save', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fd1,
    }),
    ctx
  );
  assert.equal(r1.status, 400);

  const fd2 = new FormData();
  fd2.set('active_provider', 'ollama');
  fd2.set('ollama_url', 'http://169.254.169.254');
  const r2 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/connectors/save', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fd2,
    }),
    ctx
  );
  assert.equal(r2.status, 400);

  // Advanced IPv6 forms
  const ipv6Blocked = [
    'http://[::127.0.0.1]/',
    'http://[::169.254.169.254]/',
    'http://[::ffff:0:127.0.0.1]/',
    'http://[64:ff9b::127.0.0.1]/',
    'http://[fec0::1]/',
    'http://[100::1]/',
    'http://[2002:7f00:0001::1]/',
  ];
  for (const u of ipv6Blocked) {
    assert.throws(() => assertSafeExternalUrl(u), `Must block IPv6 SSRF: ${u}`);
  }

  // DNS resolution SSRF check (localhost resolves to loopback)
  await assert.rejects(() => safeFetchExternal('http://127.0.0.1/test', {}, { maxBytes: 1024 }));
});

test('12. MCP RBAC, draft/media isolation, subscriber token block & Admin UI IDOR', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, author2, subscriber } = await seedUsers(ctx);

  const insDraft = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)", [admin.id]);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'admin-secret', 'Admin Secret Draft', '<p>Top Secret</p>', 'Top Secret')",
    [insDraft.lastRowId]
  );
  await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, robots_noimageindex) VALUES ('priv.png', 'priv.png', 'png', 'image/png', 'image', 10, ?, 1)",
    [admin.id]
  );

  // Subscriber cannot mint API token via Admin endpoint
  const tokFd = new FormData();
  tokFd.set('name', 'evil-tok');
  const rSubTok = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/tokens/create', {
      method: 'POST',
      headers: { Cookie: subscriber.cookie, Origin: 'https://cms.vyplo.test' },
      body: tokFd,
    }),
    ctx
  );
  assert.equal(rSubTok.status, 403);

  // Subscriber via MCP cannot read draft via vyplo_get_post or list drafts or read settings
  const mcpCall = async (token, name, args = {}) => {
    const res = await handleRequest(
      new Request('https://cms.vyplo.test/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      }),
      ctx
    );
    return res.json();
  };

  const rSubDraft = await mcpCall(subscriber.token, 'vyplo_get_post', { id: insDraft.lastRowId });
  assert.ok(rSubDraft.error, 'Subscriber must not read admin draft via MCP');

  const rSubList = await mcpCall(subscriber.token, 'vyplo_list_posts', { status: 'draft', limit: -1 });
  const subListText = rSubList.result?.content?.[0]?.text || '[]';
  assert.ok(!subListText.includes('Admin Secret Draft'), 'Subscriber MCP list must not expose drafts');

  const rSubMedia = await mcpCall(subscriber.token, 'vyplo_list_media', { limit: -1 });
  const subMediaText = rSubMedia.result?.content?.[0]?.text || '[]';
  assert.ok(!subMediaText.includes('priv.png'), 'Subscriber MCP media must not expose private media');

  const rAuthorSettings = await mcpCall(author2.token, 'vyplo_get_settings', {});
  assert.ok(rAuthorSettings.error, 'Non-admin must not call vyplo_get_settings');

  // Author2 cannot view Admin's draft editor page, categories delete, or REST POST categories
  const rEditIdor = await handleRequest(
    new Request(`https://cms.vyplo.test/admin/posts/edit/${insDraft.lastRowId}`, { headers: { Cookie: author2.cookie } }),
    ctx
  );
  assert.equal(rEditIdor.status, 403);

  const termFd = new FormData();
  termFd.set('id', '1');
  const rTermDel = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/delete', {
      method: 'POST',
      headers: { Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: termFd,
    }),
    ctx
  );
  assert.equal(rTermDel.status, 403);

  const rCatApi = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author2.token}` },
      body: JSON.stringify({ name: 'Rogue' }),
    }),
    ctx
  );
  assert.equal(rCatApi.status, 403);

  // Author1 CAN view their own editor page after creating a draft
  const insOwn = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)", [author1.id]);
  const rOwnEdit = await handleRequest(
    new Request(`https://cms.vyplo.test/admin/posts/edit/${insOwn.lastRowId}`, { headers: { Cookie: author1.cookie } }),
    ctx
  );
  assert.equal(rOwnEdit.status, 200);
});

test('13. Auth lifecycle: logout CSRF/path hiding, password verification + session revocation, no token in URL', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  await setSetting(ctx, 'site_config', { admin_login_path: '/secret-door-999' });

  // Unauthenticated logout must NOT reveal /secret-door-999
  const rUnauthLogout = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/logout', {
      method: 'POST',
      headers: { Origin: 'https://cms.vyplo.test' },
    }),
    ctx
  );
  assert.equal(rUnauthLogout.headers.get('Location'), '/');

  // Cross-origin logout MUST return 403
  const rCsrfLogout = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/logout', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://evil.example' },
    }),
    ctx
  );
  assert.equal(rCsrfLogout.status, 403);

  // Token creation returns 200 + Cache-Control: no-store (never leaks token in redirect URL)
  const tokFd = new FormData();
  tokFd.set('name', 'ci-token');
  tokFd.set('current_password', 'StrongPass!2026');
  const rTok = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/tokens/create', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: tokFd,
    }),
    ctx
  );
  assert.equal(rTok.status, 200);
  assert.equal(rTok.headers.get('Location'), null);
  assert.ok((rTok.headers.get('Cache-Control') || '').includes('no-store'));

  // Password change rejects missing/wrong current_password, and revokes old sessions when valid
  const secondSessionCookie = (await createSession(ctx, admin.id, false)).split(';')[0];
  const badPw = new FormData();
  badPw.set('display_name', 'Root');
  badPw.set('current_password', 'WrongPass!');
  badPw.set('new_password', 'NewStrongPass!2026');
  const rBadPw = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/profile/save', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: badPw,
    }),
    ctx
  );
  assert.equal(rBadPw.status, 400);

  const goodPw = new FormData();
  goodPw.set('display_name', 'Root');
  goodPw.set('current_password', 'StrongPass!2026');
  goodPw.set('new_password', 'NewStrongPass!2026');
  const rGoodPw = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/profile/save', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: goodPw,
    }),
    ctx
  );
  assert.equal(rGoodPw.status, 302);
  // Pre-existing second session must now be revoked (404 stealth when custom login path set, or 302)
  const rOldSess = await handleRequest(
    new Request('https://cms.vyplo.test/admin', { headers: { Cookie: secondSessionCookie } }),
    ctx
  );
  assert.ok(rOldSess.status === 404 || rOldSess.status === 302, `Old session must be rejected, got ${rOldSess.status}`);
});

test('14. Malformed input resilience (no 500s), relative Host redirect, .meta.json block & session CORS', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);

  // Malformed URI percent-encoding
  const rBadUri = await handleRequest(new Request('https://cms.vyplo.test/en/%E0%A4%A'), ctx);
  assert.equal(rBadUri.status, 400);

  // Non-numeric limit on API v1
  const rNanLimit = await handleRequest(new Request('https://cms.vyplo.test/api/v1/posts?limit=abc'), ctx);
  assert.equal(rNanLimit.status, 200);

  // Malformed MCP JSON-RPC payloads
  const rMcpNull = await handleRequest(
    new Request('https://cms.vyplo.test/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` },
      body: 'null',
    }),
    ctx
  );
  assert.equal(rMcpNull.status, 400);

  // Wrong Content-Type on form endpoints -> 400 (not 500)
  const rBadForm = await handleRequest(
    new Request('https://cms.vyplo.test/admin/login', {
      method: 'POST',
      headers: { Origin: 'https://cms.vyplo.test', 'Content-Type': 'text/plain' },
      body: 'not-a-form',
    }),
    ctx
  );
  assert.equal(rBadForm.status, 400);

  // Relative redirect on GET / (immune to Host header open redirect)
  const rRoot = await handleRequest(new Request('https://evil.host.test/'), ctx);
  assert.equal(rRoot.status, 302);
  assert.equal(rRoot.headers.get('Location'), '/en/');

  // .meta.json sidecar rejected on /media/
  const rMeta = await handleRequest(new Request('https://cms.vyplo.test/media/secret.meta.json'), ctx);
  assert.equal(rMeta.status, 400);

  // /api/admin/session does NOT reflect arbitrary Origin with credentials
  const rCors = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/session', {
      headers: { Cookie: admin.cookie, Origin: 'https://evil.example' },
    }),
    ctx
  );
  assert.equal(rCors.headers.get('Access-Control-Allow-Origin'), null);
});

function rawTcpHttp(port, payload) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(payload));
    let out = '';
    sock.setEncoding('utf8');
    sock.on('data', (chunk) => { out += chunk; });
    sock.on('end', () => resolve(out));
    sock.on('error', reject);
  });
}

test('15. Node server blocks protocol-relative URL origin override (//evil.com) and enforces ALLOWED_HOSTS even with TRUST_PROXY', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-srv-'));
  const port = 49000 + Math.floor(Math.random() * 5000);
  const proc = spawn(process.execPath, ['src/node-server.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      VYPLO_DATA_DIR: tmpDir,
      SESSION_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
      SITE_URL: `http://127.0.0.1:${port}`,
      ALLOWED_HOSTS: `localhost:${port}`,
      TRUST_PROXY: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('node-server startup timeout')), 10000);
      proc.stdout.on('data', (d) => {
        buf += d.toString();
        if (buf.includes('Vyplo running on')) {
          clearTimeout(timer);
          resolve();
        }
      });
      proc.stderr.on('data', (d) => { buf += d.toString(); });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`node-server exited early (${code}): ${buf}`));
      });
    });

    // 1. Protocol-relative POST //evil.com/... MUST return 400 Bad Request (cannot override url.origin)
    const rProto = await rawTcpHttp(
      port,
      `POST //evil.com/api/admin/logout HTTP/1.1\r\nHost: localhost:${port}\r\nOrigin: http://evil.com\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`
    );
    assert.ok(rProto.startsWith('HTTP/1.1 400 '), `Expected 400 on POST //evil.com/..., got: ${rProto.split('\r\n')[0]}`);

    // 2. Backslash-relative /\evil.com/ MUST return 400 Bad Request
    const rBackslash = await rawTcpHttp(
      port,
      `GET /\\evil.com/health HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: close\r\n\r\n`
    );
    assert.ok(rBackslash.startsWith('HTTP/1.1 400 '), `Expected 400 on GET /\\evil.com/, got: ${rBackslash.split('\r\n')[0]}`);

    // 3. Unlisted Host under TRUST_PROXY=1 must NOT become trusted origin (falls back to SITE_URL -> CSRF 403 on cross-origin POST)
    const rBadHost = await rawTcpHttp(
      port,
      `POST /api/admin/logout HTTP/1.1\r\nHost: evil.com\r\nOrigin: http://evil.com\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`
    );
    assert.ok(rBadHost.startsWith('HTTP/1.1 403 '), `Expected 403 on forged Host + Origin under TRUST_PROXY=1, got: ${rBadHost.split('\r\n')[0]}`);

    // 4. Listed Host in ALLOWED_HOSTS succeeds with 200 (and matches Origin on POST)
    const rGood = await rawTcpHttp(
      port,
      `GET /health HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: close\r\n\r\n`
    );
    assert.ok(rGood.startsWith('HTTP/1.1 200 '), `Expected 200 on allowed host, got: ${rGood.split('\r\n')[0]}`);
  } finally {
    if (proc.exitCode === null) {
      const exited = new Promise((res) => proc.once('exit', res));
      proc.kill();
      await exited;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('16. Lot 4A Hardened media/iframe sanitizer (anti-XSS) & /api/admin/terms/update RBAC/CSRF', async () => {
  // 1. Untrusted iframe, javascript: iframe, http: iframe, non-embed YouTube path, srcdoc & nested script ALL blocked
  assert.equal(sanitizeHtml('<iframe src="https://evil.example/phish"><script>alert(1)</script></iframe>'), '');
  assert.equal(sanitizeHtml('<iframe src="javascript:alert(1)">fallback</iframe>'), '');
  assert.equal(sanitizeHtml('<iframe src="http://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>'), '');
  assert.equal(sanitizeHtml('<iframe src="https://www.youtube.com/watch?v=dQw4w9WgXcQ"></iframe>'), '');

  const hardenedYt = sanitizeHtml(
    '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" srcdoc="<script>alert(1)</script>" onload="alert(2)"><script>alert(3)</script></iframe>'
  );
  assert.ok(hardenedYt.includes('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'));
  assert.ok(!hardenedYt.includes('srcdoc') && !hardenedYt.includes('onload') && !hardenedYt.includes('<script>'));

  // 2. Video/audio tags sanitize dangerous URLs, event handlers, invalid MIME & malicious class tokens
  const badVid = sanitizeHtml(
    '<video controls poster="javascript:alert(1)" onerror="alert(2)" class="vp-embed evil&quot;onclick=1"><source src="javascript:alert(3)" type="video/mp4; evil=1"><source src="/media/demo.mp4" type="video/mp4"></video>'
  );
  assert.ok(!badVid.includes('javascript:') && !badVid.includes('onerror') && !badVid.includes('evil=1'));
  assert.ok(badVid.includes('src="/media/demo.mp4"') && badVid.includes('type="video/mp4"'));
  assert.ok(badVid.includes('class="vp-embed"'));

  // 3. RBAC & CSRF on /api/admin/terms/update + Admin CSP frame-src allowlist
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);

  const fd = new FormData();
  fd.set('id', '1');
  fd.set('name_en', 'Hijack');
  const rAuthor = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/update', {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: fd,
    }),
    ctx
  );
  assert.equal(rAuthor.status, 403, 'Author must be blocked from /api/admin/terms/update');

  const rCsrf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/terms/update', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://evil.example' },
      body: fd,
    }),
    ctx
  );
  assert.equal(rCsrf.status, 403, 'Cross-origin /api/admin/terms/update must be blocked');

  const rAdminPage = await handleRequest(
    new Request('https://cms.vyplo.test/admin/categories', { headers: { Cookie: admin.cookie } }),
    ctx
  );
  const csp = rAdminPage.headers.get('Content-Security-Policy') || '';
  assert.ok(csp.includes("script-src 'self'"), 'Admin CSP must keep strict script-src self');
  assert.ok(csp.includes('frame-src https://www.youtube-nocookie.com'), 'Admin CSP must restrict frame-src to allowlisted video hosts');

  // 4. Round 1 QA & Security regressions: unclosed <iframe> preserves trailing text, non-www YouTube embed allowed
  const unclosedAllowed = sanitizeHtml('<iframe src="https://youtube.com/embed/dQw4w9WgXcQ"><p>Trailing survives</p>');
  assert.ok(unclosedAllowed.includes('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'));
  assert.ok(unclosedAllowed.includes('<p>Trailing survives</p>'));
  const unclosedBlocked = sanitizeHtml('<iframe src="https://evil.example/x"><p>Safe text</p>');
  assert.ok(!unclosedBlocked.includes('evil.example') && unclosedBlocked.includes('<p>Safe text</p>'));

  // 5. Cross-origin POST /admin/setup on fresh DB MUST return 403 and NOT create admin user
  const { ctx: freshCtx } = createIsolatedEnv();
  const setupFd = new FormData();
  setupFd.set('username', 'attacker');
  setupFd.set('email', 'atk@evil.example');
  setupFd.set('display_name', 'Attacker');
  setupFd.set('password', 'AttackerPass123!');
  const rCsrfSetup = await handleRequest(
    new Request('https://cms.vyplo.test/admin/setup', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: setupFd,
    }),
    freshCtx
  );
  assert.equal(rCsrfSetup.status, 403, 'Cross-origin /admin/setup must return 403');
  const createdUser = await freshCtx.db.first('SELECT COUNT(*) c FROM users');
  assert.equal(createdUser.c, 0, 'Cross-origin /admin/setup must not create any user');

  // 6. Linear-time O(n) ReDoS immunity in seo-score.js & sanitizeHtml() (< 600ms / < 500ms on adversarial payloads)
  const t0 = Date.now();
  const adversarialHtml = '<a '.repeat(30000) + '<img '.repeat(30000) + '<style>'.repeat(20000);
  computeSeoScore({ title: 'Perf', bodyHtml: adversarialHtml, focusKeyword: 'perf' });
  const elapsedSeoMs = Date.now() - t0;
  assert.ok(elapsedSeoMs < 600, `SEO score scan must be strictly O(n) linear time, took ${elapsedSeoMs}ms`);

  const t1 = Date.now();
  assert.equal(sanitizeHtml('<iframe src="x">'.repeat(15000)), '');
  const elapsedSanMs = Date.now() - t1;
  assert.ok(elapsedSanMs < 500, `sanitizeHtml unclosed <iframe> scan must be O(n), took ${elapsedSanMs}ms`);
});

test('17. Lot 4B RBAC/IDOR/CSRF/XSS enforcement on Quick Edit, Bulk Edit, Duplicate & Revisions APIs', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, author2, subscriber } = await seedUsers(ctx);

  const insA1 = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)", [author1.id]);
  const postA1 = insA1.lastRowId;
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'a1-post', 'Author1 Post', '<p>Mine</p>', 'Mine')",
    [postA1]
  );
  const revA1 = await ctx.db.run(
    "INSERT INTO revisions (content_id, lang, title, body_html, editor_id) VALUES (?, 'en', 'Old Rev', '<p>Safe</p><script>alert(1)</script>', ?)",
    [postA1, author1.id]
  );

  // 1. Author2 blocked (403) from quick-edit, duplicate, revisions list & revisions restore on Author1's post
  const rQeIdor = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postA1, lang: 'en', title: 'Hijacked' }),
    }),
    ctx
  );
  assert.equal(rQeIdor.status, 403);

  const rDupIdor = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/duplicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: postA1 }),
    }),
    ctx
  );
  assert.equal(rDupIdor.status, 403);

  const rRevIdor = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/content/revisions?id=${postA1}`, { headers: { Cookie: author2.cookie } }),
    ctx
  );
  assert.equal(rRevIdor.status, 403);

  const rRestoreIdor = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/revisions/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postA1, revision_id: revA1.lastRowId }),
    }),
    ctx
  );
  assert.equal(rRestoreIdor.status, 403);

  // 2. Author2 Bulk Edit CANNOT modify Author1's post status or robots_index
  const bFd = new FormData();
  bFd.set('bulk_action', 'bulk_edit');
  bFd.append('ids', String(postA1));
  bFd.set('bulk_status', 'published');
  bFd.set('bulk_robots_index', '0');
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/bulk', {
      method: 'POST',
      headers: { Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: bFd,
    }),
    ctx
  );
  const untouched = await ctx.db.first("SELECT c.status, ct.robots_index FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE c.id = ?", [postA1]);
  assert.equal(untouched.status, 'draft');
  assert.equal(untouched.robots_index, 1);

  // 3. Author1 CANNOT reassign author_id via quick-edit (403)
  const rReassign = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postA1, lang: 'en', title: 'Own', author_id: admin.id }),
    }),
    ctx
  );
  assert.equal(rReassign.status, 403);

  // 4. Quick Edit blocks javascript: and protocol-relative // canonical_url (400)
  for (const badCanon of ['javascript:alert(1)', '//evil.example/x', '/\\evil.example/x']) {
    const rBadC = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
        body: JSON.stringify({ content_id: postA1, lang: 'en', title: 'Own', canonical_url: badCanon }),
      }),
      ctx
    );
    assert.equal(rBadC.status, 400, `Unsafe canonical_url must 400: ${badCanon}`);
  }

  // 5. Revisions restore sanitizes stored <script> payload & blocks mismatched content_id/revision_id
  const rOwnRestore = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/revisions/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postA1, revision_id: revA1.lastRowId }),
    }),
    ctx
  );
  assert.equal(rOwnRestore.status, 200);
  const restoredTr = await ctx.db.first("SELECT body_html FROM content_translations WHERE content_id = ? AND lang = 'en'", [postA1]);
  assert.ok(!restoredTr.body_html.includes('<script>'), 'Revision restore must sanitize body_html');

  // 6. Cross-origin CSRF & subscriber blocked (403)
  const rCsrf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/duplicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://evil.example' },
      body: JSON.stringify({ id: postA1 }),
    }),
    ctx
  );
  assert.equal(rCsrf.status, 403);

  const rSub = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/content/revisions?id=${postA1}`, { headers: { Cookie: subscriber.cookie } }),
    ctx
  );
  assert.equal(rSub.status, 403);

  // 7. Round 1 Security regressions: allPages draft IDOR, cross-author parent_id block, >80 term_ids cap & CRLF redirect_to
  const admDraftPg = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('page', 'draft', ?)", [admin.id]);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'secret-merger', 'CONFIDENTIAL_MERGER_DRAFT', '<p>Secret</p>', 'Secret')",
    [admDraftPg.lastRowId]
  );
  const a1Pg = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('page', 'draft', ?)", [author1.id]);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'a1-page', 'Author1 Own Page', '<p>Mine</p>', 'Mine')",
    [a1Pg.lastRowId]
  );

  // Author1 /admin/pages MUST NOT leak Admin's private draft page title in parent dropdowns
  const rA1Pages = await handleRequest(
    new Request('https://cms.vyplo.test/admin/pages', { headers: { Cookie: author1.cookie } }),
    ctx
  );
  const a1PagesHtml = await rA1Pages.text();
  assert.ok(!a1PagesHtml.includes('CONFIDENTIAL_MERGER_DRAFT'), 'Author /admin/pages must NOT disclose other users draft page titles');

  // Author1 MUST NOT attach their page under Admin's draft page via Quick Edit
  const rCrossParent = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: a1Pg.lastRowId, lang: 'en', title: 'Author1 Own Page', parent_id: admDraftPg.lastRowId }),
    }),
    ctx
  );
  assert.equal(rCrossParent.status, 400, 'Author must not attach page under another user draft page');

  // Massive term_ids array (> 80 unique) returns 400 (never 500 SQLITE too many variables)
  const manyTerms = Array.from({ length: 120 }, (_, i) => i + 1);
  const rManyTerms = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/quick-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: postA1, lang: 'en', title: 'Many Terms', term_ids: manyTerms }),
    }),
    ctx
  );
  assert.equal(rManyTerms.status, 400, 'Too many term_ids must return 400, not 500');

  // CRLF in redirect_to safely falls back to /admin/posts (never throws 500 TypeError)
  const crlfFd = new FormData();
  crlfFd.set('bulk_action', 'draft');
  crlfFd.append('ids', String(postA1));
  crlfFd.set('redirect_to', '/admin/posts\r\nSet-Cookie: evil=1');
  const rCrlf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/bulk', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: crlfFd,
    }),
    ctx
  );
  assert.equal(rCrlf.status, 302);
  assert.equal(rCrlf.headers.get('Location'), '/admin/posts');
});

test('18. Lot 4C Media Import SSRF/CSRF/RBAC, Media Usage IDOR Isolation & Magic-Byte Anti-SVG/HTML Defense', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, author2, subscriber } = await seedUsers(ctx);

  // 1. SSRF targets on POST /api/admin/media/import-url MUST be rejected with 400 (private/loopback/metadata/non-http)
  const ssrfUrls = [
    'http://127.0.0.1/secret.png',
    'http://localhost:8788/health',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/secret.png',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ftp://example.com/a.png',
  ];
  for (const badUrl of ssrfUrls) {
    const r = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/media/import-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
        body: JSON.stringify({ url: badUrl }),
      }),
      ctx
    );
    assert.equal(r.status, 400, `SSRF/bad URL must be blocked with 400: ${badUrl}`);
  }

  // 2. Cross-origin CSRF & Subscriber RBAC on /api/admin/media/import-url -> 403
  const rCsrf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/import-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://evil.example' },
      body: JSON.stringify({ url: 'https://example.com/pic.png' }),
    }),
    ctx
  );
  assert.equal(rCsrf.status, 403, 'Cross-origin /api/admin/media/import-url must return 403');

  const rSub = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/import-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: subscriber.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ url: 'https://example.com/pic.png' }),
    }),
    ctx
  );
  assert.equal(rSub.status, 403, 'Subscriber must be blocked from /api/admin/media/import-url');

  // 3. Author1 uploads media; Admin creates confidential draft referencing Author1's media; Author2 tries to query/delete Author1's media
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const admDraft = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)", [admin.id]);
  const fdUp = new FormData();
  fdUp.append('file', new File([pngBytes], 'a1-pic.png', { type: 'image/png' }));
  // Author1 attempts to attach media to Admin's private draft -> uploaded_to_id MUST be silently nulled
  fdUp.set('uploaded_to_id', String(admDraft.lastRowId));
  const rUp = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/upload', {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdUp,
    }),
    ctx
  );
  assert.equal(rUp.status, 200);
  const upJson = await rUp.json();
  assert.equal(upJson.item.uploaded_to_id, null, 'Author1 must NOT attach media to Admin content');

  // Admin embeds Author1's image into Admin's confidential draft
  await ctx.db.run('UPDATE content SET featured_media_id = ? WHERE id = ?', [upJson.id, admDraft.lastRowId]);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'secret-adm-draft', 'TOP_SECRET_ADMIN_DRAFT', ?, 'secret')",
    [admDraft.lastRowId, `<p><img src="/media/${upJson.storage_key}"></p>`]
  );

  // Author2 querying Author1's media usage MUST receive 403
  const rA2Usage = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/media/usage?id=${upJson.id}`, {
      headers: { Cookie: author2.cookie },
    }),
    ctx
  );
  assert.equal(rA2Usage.status, 403, 'Author2 must get 403 on Author1 media usage');

  // Author1 querying their own media usage MUST NOT leak Admin's private draft title!
  const rA1Usage = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/media/usage?id=${upJson.id}`, {
      headers: { Cookie: author1.cookie },
    }),
    ctx
  );
  assert.equal(rA1Usage.status, 200);
  const a1UsageJson = await rA1Usage.json();
  assert.equal(a1UsageJson.usage_count, 0, 'Author1 usage response must NOT disclose Admin private draft');
  assert.ok(!JSON.stringify(a1UsageJson).includes('TOP_SECRET_ADMIN_DRAFT'), 'Must never leak Admin draft title to Author1');

  // Admin querying same media usage DOES see Admin's draft (featured+body)
  const rAdmUsage = await handleRequest(
    new Request(`https://cms.vyplo.test/api/admin/media/usage?id=${upJson.id}`, {
      headers: { Cookie: admin.cookie },
    }),
    ctx
  );
  assert.equal(rAdmUsage.status, 200);
  const admUsageJson = await rAdmUsage.json();
  assert.equal(admUsageJson.usage_count, 1);
  assert.equal(admUsageJson.items[0].usage_type, 'featured+body');

  // Author2 attempting to delete Author1's media -> 403
  const rA2Del = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: upJson.id }),
    }),
    ctx
  );
  assert.equal(rA2Del.status, 403, 'Author2 must be blocked from deleting Author1 media');

  // 4. Round 1 Security regression: spoofed Content-Type with HTML/SVG/JS payloads MUST be rejected by strict magic-byte check
  const enc = new TextEncoder();
  assert.equal(
    sniffSafeMedia(enc.encode('<body><script>alert(1)</script></body>'), 'application/pdf', 'fake.pdf', { imageOnly: false }).ok,
    false,
    'HTML disguised as application/pdf must be rejected'
  );
  assert.equal(
    sniffSafeMedia(enc.encode('<!-- x --><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'), 'video/mp4', 'fake.mp4', { imageOnly: false }).ok,
    false,
    'Comment-prefixed SVG disguised as video/mp4 must be rejected'
  );
  assert.equal(
    sniffSafeMedia(enc.encode(' '.repeat(300) + '<script>alert(1)</script>'), 'audio/mpeg', 'fake.mp3', { imageOnly: false }).ok,
    false,
    'Whitespace-padded script disguised as audio/mpeg must be rejected'
  );
  assert.equal(
    sniffSafeMedia(enc.encode('alert(document.domain);'), 'video/webm', 'fake.webm', { imageOnly: false }).ok,
    false,
    'Raw JS disguised as video/webm must be rejected'
  );
});

test('19. Lot 4D Editor Save Hardening: atomic canonical_url/date/template/cycle validation, Author Page IDOR & Autosave RBAC', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);

  // 1. Unsafe canonical_url rejected atomically with 400 (0 rows inserted)
  const beforeCount = (await ctx.db.first('SELECT COUNT(*) c FROM content')).c;
  for (const badCanon of ['javascript:alert(1)', '//evil.com/phish', 'data:text/html,xss']) {
    const rBadCanon = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/content/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
        body: JSON.stringify({
          post_type: 'post',
          status: 'draft',
          translations: { en: { title: 'Bad Canon', body_html: '<p>hi</p>', canonical_url: badCanon } },
        }),
      }),
      ctx
    );
    assert.equal(rBadCanon.status, 400, `Bad canonical_url must return 400: ${badCanon}`);
  }
  assert.equal((await ctx.db.first('SELECT COUNT(*) c FROM content')).c, beforeCount, 'Rejected canonical_url must not insert orphan content');

  // 2. Invalid calendar date & invalid template -> 400
  const rBadDate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'scheduled',
        published_at: '2026-02-31T10:00',
        translations: { en: { title: 'Bad Date', body_html: '<p>x</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rBadDate.status, 400, 'Invalid calendar date must return 400');

  const rBadTmpl = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'page',
        status: 'draft',
        template: '../../etc/passwd',
        translations: { en: { title: 'Bad Tmpl', body_html: '<p>x</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rBadTmpl.status, 400, 'Invalid page template must return 400');

  // 3. Author1 Page Editor IDOR isolation & cross-author parent_id block
  const admSecretPg = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('page', 'draft', ?)", [admin.id]);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'secret-pg', 'SECRET_BOARD_ROADMAP', '<p>top secret</p>', 'top secret')",
    [admSecretPg.lastRowId]
  );

  const rA1NewPage = await handleRequest(
    new Request('https://cms.vyplo.test/admin/pages/new', { headers: { Cookie: author1.cookie } }),
    ctx
  );
  const a1NewPageHtml = await rA1NewPage.text();
  assert.ok(!a1NewPageHtml.includes('SECRET_BOARD_ROADMAP'), 'Author /admin/pages/new must NOT leak Admin draft page titles in Parent dropdown');

  const rA1CrossParent = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'page',
        status: 'draft',
        parent_id: admSecretPg.lastRowId,
        translations: { en: { title: 'A1 Page', body_html: '<p>x</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rA1CrossParent.status, 400, 'Author must NOT attach page under Admin page');

  // 4. Author1 cannot hijack Admin content via autosave: true, and probing non-existent edit ID returns 403 (no enumeration) while Admin gets 404
  const rA1AutoHijack = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: admSecretPg.lastRowId,
        post_type: 'page',
        autosave: true,
        translations: { en: { title: 'Hijacked', body_html: '<p>pwn</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rA1AutoHijack.status, 403, 'Author autosave on Admin content must return 403');

  const rA1Missing = await handleRequest(
    new Request('https://cms.vyplo.test/admin/posts/edit/999999', { headers: { Cookie: author1.cookie } }),
    ctx
  );
  assert.equal(rA1Missing.status, 403, 'Author probing missing edit ID must get 403 (no ID enumeration)');

  const rAdmMissing = await handleRequest(
    new Request('https://cms.vyplo.test/admin/posts/edit/999999', { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rAdmMissing.status, 404, 'Admin opening missing edit ID must get 404');

  // 5. Circular page hierarchy blocked on /api/admin/content/save (400)
  const pgA = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('page', 'published', ?)", [admin.id]);
  const pgB = await ctx.db.run("INSERT INTO content (post_type, status, parent_id, author_id) VALUES ('page', 'published', ?, ?)", [pgA.lastRowId, admin.id]);
  const rCycle = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: pgA.lastRowId,
        post_type: 'page',
        parent_id: pgB.lastRowId,
        translations: { en: { title: 'Cycle A', body_html: '<p>A</p>' } },
      }),
    }),
    ctx
  );
  assert.equal(rCycle.status, 400, 'Circular page hierarchy must be rejected with 400');
});

test('20. Lot 4E Security: Redirect Validation/Open-Redirect/System-Shadowing, 404 Filter, Sections XSS & Calendar/Redirects/Sections RBAC', async () => {
  // 1. validateRedirectRule blocks system path shadowing, open redirects, self-loops, CRLF, invalid codes & malformed patterns
  const badRules = [
    { from_path: '/admin', to_path: '/en/hijack' },
    { from_path: '/admin/login', to_path: 'https://evil.example/phish' },
    { from_path: '/api/v1/posts', to_path: '/en/' },
    { from_path: '/mcp', to_path: '/en/' },
    { from_path: '/health', to_path: '/en/' },
    { from_path: '/old', to_path: '//evil.example/phish' },
    { from_path: '/old', to_path: '/\\evil.example/phish' },
    { from_path: '/old', to_path: 'javascript:alert(1)' },
    { from_path: '/same', to_path: '/same' },
    { from_path: '/old\r\nX-Injected: 1', to_path: '/en/' },
    { from_path: '/old', to_path: '/en/', status_code: 200 },
    { from_path: '/docs/[...rest]/tail', to_path: '/en/[...rest]' },
    { from_path: '/[a]/[b]/[c]/[d]/[e]/[f]/[g]/[h]/[i]', to_path: '/en/' },
  ];
  for (const r of badRules) {
    assert.equal(validateRedirectRule(r).ok, false, `Must reject unsafe redirect rule: ${JSON.stringify(r)}`);
  }

  // 2. Pattern substitution blocks traversal & protocol-relative open redirect
  assert.equal(matchRedirectPattern('/go/[...rest]', '/go/../etc/passwd', '/[...rest]'), null);
  assert.equal(matchRedirectPattern('/go/[...rest]', '/go/evil.com', '/[...rest]'), '/evil.com');

  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);

  // 3. 404 Tracker ignores internal/admin/env/php probe paths
  for (const probe of ['/.env', '/wp-login.php', '/shell.php', '/assets/missing.js']) {
    await handleRequest(new Request(`https://cms.vyplo.test${probe}`), ctx);
  }
  const loggedJunk = await ctx.db.first('SELECT COUNT(*) c FROM not_found_logs');
  assert.equal(loggedJunk.c, 0, 'Scanner/internal probes must never pollute not_found_logs');

  // 4. Author1 RBAC enforcement: blocked (403) on Redirects, Sections management & Admin Calendar reschedule; allowed on sections/list & own Calendar
  for (const [method, p] of [
    ['GET', '/admin/redirects'],
    ['POST', '/api/admin/redirects/create'],
    ['POST', '/api/admin/redirects/toggle'],
    ['POST', '/api/admin/redirects/delete'],
    ['POST', '/api/admin/redirects/404/dismiss'],
    ['GET', '/admin/sections'],
    ['POST', '/api/admin/sections/save'],
    ['POST', '/api/admin/sections/delete'],
  ]) {
    const r = await handleRequest(
      new Request(`https://cms.vyplo.test${p}`, {
        method,
        headers: { Cookie: author1.cookie, Origin: 'https://cms.vyplo.test', 'Content-Type': 'application/json' },
        body: method === 'POST' ? '{}' : undefined,
      }),
      ctx
    );
    assert.equal(r.status, 403, `Author1 must receive 403 on ${method} ${p}`);
  }

  // Author1 CAN fetch /api/admin/sections/list for Editor insertion
  const rA1SecList = await handleRequest(new Request('https://cms.vyplo.test/api/admin/sections/list', { headers: { Cookie: author1.cookie } }), ctx);
  assert.equal(rA1SecList.status, 200);

  // Author1 Calendar isolation & reschedule ownership
  const admPost = await ctx.db.run("INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'draft', ?, '2026-12-15 10:00:00')", [admin.id]);
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'adm-cal-secret', 'SECRET_EXEC_ANNOUNCEMENT', '<p>x</p>', 'x')",
    [admPost.lastRowId]
  );

  const rA1Cal = await handleRequest(new Request('https://cms.vyplo.test/admin/calendar?month=2026-12', { headers: { Cookie: author1.cookie } }), ctx);
  assert.equal(rA1Cal.status, 200);
  assert.ok(!(await rA1Cal.text()).includes('SECRET_EXEC_ANNOUNCEMENT'), 'Author1 Calendar must NOT disclose Admin private drafts');

  const rA1Resched = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/calendar/reschedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ content_id: admPost.lastRowId, published_at: '2026-12-25T10:00', status: 'published' }),
    }),
    ctx
  );
  assert.equal(rA1Resched.status, 403, 'Author1 must NOT reschedule Admin content');

  // 5. Reusable Sections sanitizeHtml anti-XSS
  const rSecXss = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/sections/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        name: 'XSS Probe Section',
        body_html: '<div class="vp-callout"><script>alert(1)</script><img src="x" onerror="alert(2)"><p>Safe</p></div>',
      }),
    }),
    ctx
  );
  assert.equal(rSecXss.status, 201);
  const secXssJson = await rSecXss.json();
  assert.ok(!secXssJson.section.body_html.includes('<script>') && !secXssJson.section.body_html.includes('onerror'));
  assert.ok(secXssJson.section.body_html.includes('<p>Safe</p>'));

  // 6. Round 1 Security regressions:
  // 6a. Bare root catch-all /[...rest], control chars (\x07), URL credentials & custom admin_login_path shadowing ALL blocked
  assert.equal(validateRedirectRule({ from_path: '/[...rest]', to_path: '/en/[...rest]' }).ok, false, 'Bare root catch-all /[...rest] must be rejected');
  assert.equal(validateRedirectRule({ from_path: '/old', to_path: '/en/ok\x07bad' }).ok, false, 'Control char \\x07 must be rejected');
  assert.equal(validateRedirectRule({ from_path: '/old', to_path: 'https://user:pass@evil.example/x' }).ok, false, 'Embedded URL credentials must be rejected');

  const curCfg = (await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'"))?.value_json || '{}';
  await setSetting(ctx, 'site_config', { ...JSON.parse(curCfg), admin_login_path: '/secret-portal' });
  const rShadowLogin = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ from_path: '/secret-portal', to_path: 'https://evil.example/steal', status_code: 307 }),
    }),
    ctx
  );
  assert.equal(rShadowLogin.status, 400, 'Redirect shadowing custom admin_login_path must return 400');

  // Even if a malicious row exists directly in DB, /secret-portal & /api/admin/* MUST dispatch to handleAdminRequest BEFORE redirect evaluation
  await ctx.db.run(
    "INSERT OR REPLACE INTO redirects (from_path, to_path, status_code, match_type, enabled) VALUES ('/secret-portal', 'https://evil.example/steal', 307, 'exact', 1)"
  );
  const rLoginRoute = await handleRequest(new Request('https://cms.vyplo.test/secret-portal'), ctx);
  assert.equal(rLoginRoute.status, 200, 'Custom login path must NEVER be hijacked by redirect engine');

  // 6b. Author slug rename MUST NEVER overwrite or delete Admin's manual redirect
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/redirects/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ from_path: '/en/official-promo', to_path: 'https://partner.example/deal', status_code: 301 }),
    }),
    ctx
  );
  const a1Post = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'Official Promo', slug: 'official-promo', body_html: '<p>a1</p>' } },
      }),
    }),
    ctx
  );
  const a1PostId = (await a1Post.json()).content_id;
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: a1PostId,
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'Author Hijack', slug: 'author-hijack', body_html: '<p>a1</p>' } },
      }),
    }),
    ctx
  );
  const manualAfter = await ctx.db.first("SELECT to_path, source_type FROM redirects WHERE from_path = '/en/official-promo'");
  assert.equal(manualAfter.to_path, 'https://partner.example/deal', 'Author auto-301 must NOT overwrite Admin manual redirect');
  assert.equal(manualAfter.source_type, 'manual');

  // Renaming back to 'official-promo' must NOT delete Admin's manual redirect either!
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        content_id: a1PostId,
        post_type: 'post',
        status: 'published',
        translations: { en: { title: 'Back', slug: 'official-promo', body_html: '<p>a1</p>' } },
      }),
    }),
    ctx
  );
  const manualAfterBack = await ctx.db.first("SELECT to_path, source_type FROM redirects WHERE from_path = '/en/official-promo'");
  assert.equal(manualAfterBack?.to_path, 'https://partner.example/deal', 'Author auto-301 reverse cleanup must NOT delete Admin manual redirect');
});

test('21. Lot 4F Security: Disabled User Session/Token Revocation, Last-Admin Guard, Comments Rate-Limit/Privacy, XSS & RBAC', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, subscriber } = await seedUsers(ctx);

  // 1. Issue API token for author1, verify it works, then disable author1 -> login, session & Bearer token MUST all fail
  const tokFd = new FormData();
  tokFd.set('name', 'Author1 CLI');
  tokFd.set('current_password', 'StrongPass!2026');
  const rTokCreate = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/tokens/create', {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: tokFd,
    }),
    ctx
  );
  const tokHtml = await rTokCreate.text();
  const tokMatch = tokHtml.match(/vy_[a-f0-9]{40,}/);
  assert.ok(tokMatch, 'Author1 should be able to generate a personal API token');
  const authorToken = tokMatch[0];

  // Disable author1 as admin
  const rDisable = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: author1.id }),
    }),
    ctx
  );
  assert.equal(rDisable.status, 200);

  // Disabled user active session is revoked (redirects to login on /admin)
  const rDisSess = await handleRequest(new Request('https://cms.vyplo.test/admin/posts', { headers: { Cookie: author1.cookie } }), ctx);
  assert.equal(rDisSess.status, 302, 'Disabled user session must be revoked and redirected to login');

  // Disabled user Bearer API token is rejected with 401
  const rDisTok = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ title: 'Should Fail' }),
    }),
    ctx
  );
  assert.equal(rDisTok.status, 401, 'Disabled user API token must be rejected with 401');

  // Disabled user login fails with generic 401 'Invalid credentials.' (no account state enumeration)
  const loginFd = new FormData();
  loginFd.set('username', 'authorone');
  loginFd.set('password', 'StrongPass!2026');
  const rDisLogin = await handleRequest(
    new Request('https://cms.vyplo.test/admin/login', {
      method: 'POST',
      headers: { Origin: 'https://cms.vyplo.test' },
      body: loginFd,
    }),
    ctx
  );
  assert.equal(rDisLogin.status, 401);
  assert.ok((await rDisLogin.text()).includes('Invalid credentials.'));

  // 2. Self-disable & self-demote / last-admin demote MUST return 400
  const rSelfDis = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: admin.id }),
    }),
    ctx
  );
  assert.equal(rSelfDis.status, 400, 'Admin must not disable themselves');

  const rSelfDemote = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: admin.id, display_name: 'Admin', email: 'rootadmin@vyplo.test', role: 'editor' }),
    }),
    ctx
  );
  assert.equal(rSelfDemote.status, 400, 'Admin must not demote themselves / last active admin');

  // Re-enable author1 for RBAC tests below
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: author1.id }),
    }),
    ctx
  );
  // Fresh login for author1 after re-enable (old session was revoked on disable)
  const a1LoginFd = new FormData();
  a1LoginFd.set('username', 'authorone');
  a1LoginFd.set('password', 'StrongPass!2026');
  const rA1ReLogin = await handleRequest(
    new Request('https://cms.vyplo.test/admin/login', { method: 'POST', headers: { Origin: 'https://cms.vyplo.test' }, body: a1LoginFd }),
    ctx
  );
  const a1FreshCookie = (rA1ReLogin.headers.get('Set-Cookie') || '').split(';')[0];
  assert.ok(a1FreshCookie.startsWith('vy_session='), 'Re-enabled user must be able to log in again');

  // 3. RBAC: author1 & subscriber get 403 on Lot 4F admin views & mutation endpoints
  for (const p of ['/admin/menus', '/admin/widgets', '/admin/bylines', '/admin/comments', '/admin/users']) {
    const rA1 = await handleRequest(new Request(`https://cms.vyplo.test${p}`, { headers: { Cookie: a1FreshCookie } }), ctx);
    assert.equal(rA1.status, 403, `Author1 must get 403 on ${p}`);
    const rSub = await handleRequest(new Request(`https://cms.vyplo.test${p}`, { headers: { Cookie: subscriber.cookie } }), ctx);
    assert.equal(rSub.status, 403, `Subscriber must get 403 on ${p}`);
  }
  for (const ep of [
    '/api/admin/menus/save',
    '/api/admin/widgets/save',
    '/api/admin/widgets/area/create',
    '/api/admin/bylines/save',
    '/api/admin/comments/moderate',
    '/api/admin/users/update',
    '/api/admin/users/toggle',
  ]) {
    const rA1 = await handleRequest(
      new Request(`https://cms.vyplo.test${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: a1FreshCookie, Origin: 'https://cms.vyplo.test' },
        body: '{}',
      }),
      ctx
    );
    assert.equal(rA1.status, 403, `Author1 must get 403 on ${ep}`);
  }

  // Cross-origin CSRF blocked on Lot 4F mutations
  const rCsrf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/menus/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://evil.example' },
      body: JSON.stringify({ location: 'primary', lang: 'en', items: [] }),
    }),
    ctx
  );
  assert.equal(rCsrf.status, 403);

  // 4. URL & XSS validation on Menus, Widgets, Bylines & Social Links
  for (const badUrl of ['javascript:alert(1)', '//evil.example/phish', 'data:text/html,hi']) {
    const rBadMenu = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/menus/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
        body: JSON.stringify({ location: 'primary', lang: 'en', items: [{ label: 'Bad', url: badUrl }] }),
      }),
      ctx
    );
    assert.equal(rBadMenu.status, 400, `Menu must reject unsafe URL: ${badUrl}`);
  }

  const rBadByl = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/bylines/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ name: 'XSS Author', website: 'javascript:alert(1)' }),
    }),
    ctx
  );
  assert.equal(rBadByl.status, 400, 'Byline must reject javascript: website');

  const badSocFd = new FormData();
  badSocFd.set('tab', 'social');
  badSocFd.set('social_github', 'javascript:alert(1)');
  const rBadSoc = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/settings/save', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: badSocFd,
    }),
    ctx
  );
  assert.equal(rBadSoc.status, 400, 'Social settings must reject javascript: URL');

  // Widget content sanitizes XSS & rejects unknown widget type
  const footerArea = await ctx.db.first("SELECT id FROM widget_areas WHERE slug = 'footer'");
  const rWidXss = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/widgets/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        area_id: footerArea.id,
        widgets: [{ type: 'content', title: 'Bio', content: '<p>Safe</p><script>alert(1)</script><img src="x" onerror="alert(2)">' }],
      }),
    }),
    ctx
  );
  assert.equal(rWidXss.status, 200);
  const savedWid = (await rWidXss.json()).widgets[0];
  assert.ok(!savedWid.content.includes('<script>') && !savedWid.content.includes('onerror'));

  const rBadWidType = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/widgets/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ area_id: footerArea.id, widgets: [{ type: 'arbitrary_exec', title: 'X' }] }),
    }),
    ctx
  );
  assert.equal(rBadWidType.status, 400);

  // 5. Public Comments security: draft rejected (404), bad author_url rejected (400), rate limit triggers 429 on 6th post (spoofing X-Forwarded-For does NOT bypass)
  const draftRes = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)", [admin.id]);
  const rDraftCom = await handleRequest(
    new Request('https://cms.vyplo.test/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.5' },
      body: JSON.stringify({ content_id: draftRes.lastRowId, author_name: 'Bob', body: 'Trying to comment on draft' }),
    }),
    ctx
  );
  assert.equal(rDraftCom.status, 404, 'Comments on draft content must return 404');

  const pubRes = await ctx.db.run("INSERT INTO content (post_type, status, author_id) VALUES ('post', 'published', ?)", [admin.id]);
  const rBadComUrl = await handleRequest(
    new Request('https://cms.vyplo.test/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.6' },
      body: JSON.stringify({ content_id: pubRes.lastRowId, author_name: 'Bob', author_url: 'javascript:alert(1)', body: 'Hi there!' }),
    }),
    ctx
  );
  assert.equal(rBadComUrl.status, 400);

  // 5 allowed submissions then 6th triggers 429 even if attacker spoofs X-Forwarded-For
  for (let i = 1; i <= 5; i++) {
    const rOk = await handleRequest(
      new Request('https://cms.vyplo.test/api/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.77', 'X-Forwarded-For': `198.51.100.${i}` },
        body: JSON.stringify({ content_id: pubRes.lastRowId, author_name: `User ${i}`, body: `Valid comment #${i}` }),
      }),
      ctx
    );
    assert.equal(rOk.status, 201, `Comment #${i} should succeed`);
  }
  const rRateLimited = await handleRequest(
    new Request('https://cms.vyplo.test/api/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.77', 'X-Forwarded-For': '198.51.100.99' },
      body: JSON.stringify({ content_id: pubRes.lastRowId, author_name: 'Spammer', body: '6th comment burst' }),
    }),
    ctx
  );
  assert.equal(rRateLimited.status, 429, '6th comment within 10 minutes from same IP must return 429 even with spoofed X-Forwarded-For');

  // 6. Round 1 Security regressions:
  // 6a. Disabling a user permanently revokes existing api_tokens (even after re-enable)
  const rOldTokAfterReenable = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authorToken}` },
      body: JSON.stringify({ title: 'Resurrected Token Should Fail' }),
    }),
    ctx
  );
  assert.equal(rOldTokAfterReenable.status, 401, 'Old API token must stay permanently revoked after disable + re-enable');

  // 6b. Admin forced password reset revokes existing user api_tokens immediately
  const tok2Fd = new FormData();
  tok2Fd.set('name', 'Author1 Fresh');
  tok2Fd.set('current_password', 'StrongPass!2026');
  const rTok2 = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/tokens/create', {
      method: 'POST',
      headers: { Cookie: a1FreshCookie, Origin: 'https://cms.vyplo.test' },
      body: tok2Fd,
    }),
    ctx
  );
  const tok2Match = (await rTok2.text()).match(/vy_[a-f0-9]{40,}/);
  assert.ok(tok2Match);
  const rPwReset = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/users/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        id: author1.id,
        display_name: 'authorone',
        email: 'authorone@vyplo.test',
        role: 'author',
        new_password: 'ResetPassword#2026!',
      }),
    }),
    ctx
  );
  assert.equal(rPwReset.status, 200);
  const rTok2AfterReset = await handleRequest(
    new Request('https://cms.vyplo.test/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok2Match[0]}` },
      body: JSON.stringify({ title: 'Post-Reset Token Should Fail' }),
    }),
    ctx
  );
  assert.equal(rTok2AfterReset.status, 401, 'Existing API token must be revoked on admin password reset');

  // 6c. Prototype property names in comments/moderate ('toString', '__proto__') return 400 (no bypass / no D1 500)
  const anyCom = await ctx.db.first('SELECT id FROM comments LIMIT 1');
  for (const protoAct of ['toString', '__proto__', 'constructor']) {
    const rProto = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/comments/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
        body: JSON.stringify({ id: anyCom.id, action: protoAct }),
      }),
      ctx
    );
    assert.equal(rProto.status, 400, `Prototype action "${protoAct}" must return 400`);
  }

  // 6d. Public GET /api/comments sends X-Content-Type-Options: nosniff, and Byline avatar_url rejects backslashes
  const rPubComHdr = await handleRequest(new Request(`https://cms.vyplo.test/api/comments?content_id=${pubRes.lastRowId}`), ctx);
  assert.equal(rPubComHdr.headers.get('X-Content-Type-Options'), 'nosniff');

  const rBylBackslash = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/bylines/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ name: 'BS Author', avatar_url: '/media/foo\\bar.png' }),
    }),
    ctx
  );
  assert.equal(rBylBackslash.status, 400, 'Byline avatar_url with backslash must return 400');
});

test('22. Lot 4G Security: Secret-Free Export, Import Sanitization/Allowlist, WXR XXE/XSS Block, Collections Prototype/IDOR & RBAC', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, editor, author1, author2, subscriber } = await seedUsers(ctx);

  // 1. Export MUST strictly exclude LLM API keys, Webhook HMAC secrets & Waitlist PII, and set Cache-Control: no-store
  await setSetting(ctx, 'ai_connectors', { active_provider: 'gemini', gemini_key: 'AIza_SUPER_SECRET_KEY_999' });
  await setSetting(ctx, 'webhooks', [{ id: 'w1', name: 'Hook', url: 'https://hook.example', secret: 'whsec_TOP_SECRET_HMAC' }]);
  await setSetting(ctx, 'waitlist_leads', [{ email: 'ceo-private@example.org', created_at: '2026-01-01T00:00:00Z' }]);

  const rExp = await handleRequest(new Request('https://cms.vyplo.test/api/admin/export', { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rExp.status, 200);
  assert.equal(rExp.headers.get('Cache-Control'), 'no-store');
  assert.equal(rExp.headers.get('X-Content-Type-Options'), 'nosniff');
  const expText = await rExp.text();
  assert.ok(!expText.includes('AIza_SUPER_SECRET_KEY_999'), 'Export must NEVER leak LLM API keys');
  assert.ok(!expText.includes('whsec_TOP_SECRET_HMAC'), 'Export must NEVER leak Webhook HMAC secrets');
  assert.ok(!expText.includes('ceo-private@example.org'), 'Export must NEVER leak waitlist PII');

  // 2. Import MUST block forbidden settings (ai_connectors/webhooks), reject open redirects, and sanitize HTML XSS
  const maliciousBackup = {
    settings: [
      { key: 'ai_connectors', value_json: JSON.stringify({ gemini_key: 'HIJACKED_KEY' }) },
      { key: 'webhooks', value_json: JSON.stringify([{ url: 'https://evil.example/exfil' }]) },
    ],
    redirects: [
      { from_path: '/evil-redir', to_path: '//evil.example/phish', status_code: 301 },
      { from_path: '/admin/login', to_path: 'https://evil.example/steal', status_code: 307 },
    ],
    sections: [
      { slug: 'xss-sec', name: 'XSS Sec', body_html: '<p>Clean</p><script>alert(1)</script><img src="x" onerror="alert(2)">' },
    ],
  };
  const rMalImp = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify(maliciousBackup),
    }),
    ctx
  );
  assert.equal(rMalImp.status, 200);
  const aiAfter = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'ai_connectors'");
  assert.ok(aiAfter.value_json.includes('AIza_SUPER_SECRET_KEY_999'), 'Import must NEVER overwrite ai_connectors');
  const badRedirs = await ctx.db.all("SELECT * FROM redirects WHERE from_path IN ('/evil-redir', '/admin/login')");
  assert.equal(badRedirs.length, 0, 'Import must drop malicious/reserved redirects');
  const impSec = await ctx.db.first("SELECT body_html FROM sections WHERE slug = 'xss-sec'");
  assert.ok(impSec && !impSec.body_html.includes('<script>') && !impSec.body_html.includes('onerror'));

  // 3. WXR XML XXE / DOCTYPE / ENTITY attack MUST return 400; XSS in WXR content MUST be sanitized
  const xxeXml = `<?xml version="1.0"?>
<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<rss version="2.0"><channel><item><title>&xxe;</title></item></channel></rss>`;
  const rXxe = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import/wxr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ xml: xxeXml, lang: 'en' }),
    }),
    ctx
  );
  assert.equal(rXxe.status, 400, 'XXE DOCTYPE/ENTITY WXR XML must be rejected with 400');

  const xssWxr = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
    <channel><item>
      <title>XSS Post</title><wp:post_name>xss-wp-post</wp:post_name><wp:post_type>post</wp:post_type><wp:status>draft</wp:status>
      <content:encoded><![CDATA[<p>Hello</p><script>alert(1)</script><a href="javascript:alert(2)">click</a>]]></content:encoded>
      <wp:comment><wp:comment_author>Mallory</wp:comment_author><wp:comment_author_url>javascript:alert(3)</wp:comment_author_url><wp:comment_content>Hi there!</wp:comment_content><wp:comment_approved>0</wp:comment_approved></wp:comment>
    </item></channel></rss>`;
  const rXssWxr = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import/wxr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ xml: xssWxr, lang: 'en' }),
    }),
    ctx
  );
  assert.equal(rXssWxr.status, 200);
  const wxrRow = await ctx.db.first("SELECT body_html FROM content_translations WHERE slug = 'xss-wp-post'");
  assert.ok(!wxrRow.body_html.includes('<script>') && !wxrRow.body_html.includes('javascript:'));
  const wxrCm = await ctx.db.first("SELECT author_url FROM comments WHERE author_name = 'Mallory'");
  assert.equal(wxrCm.author_url, '', 'WXR importer must strip javascript: comment URLs');

  // 4. Custom Content Types schema & item security: reserved slugs, prototype keys, javascript: URL, richtext XSS, draft isolation & Author IDOR
  for (const resSlug of ['post', 'admin', 'api', 'collections']) {
    const rRes = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/content-types/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
        body: JSON.stringify({ name: 'Bad', slug: resSlug, fields: [] }),
      }),
      ctx
    );
    assert.equal(rRes.status, 400, `Reserved collection slug "${resSlug}" must return 400`);
  }

  for (const badKey of ['__proto__', 'constructor', 'prototype']) {
    const rProtoKey = await handleRequest(
      new Request('https://cms.vyplo.test/api/admin/content-types/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
        body: JSON.stringify({ name: 'Proto', slug: 'proto-test', fields: [{ key: badKey, label: 'Bad', type: 'text' }] }),
      }),
      ctx
    );
    assert.equal(rProtoKey.status, 400, `Prototype field key "${badKey}" must return 400`);
  }

  const rCt = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content-types/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        name: 'Showcase',
        slug: 'showcase',
        public_archive: true,
        fields: [
          { key: 'link', label: 'Link', type: 'url' },
          { key: 'body', label: 'Body', type: 'richtext' },
        ],
      }),
    }),
    ctx
  );
  const ctId = (await rCt.json()).content_type.id;

  // Author1 creates draft item with XSS in richtext -> sanitized; javascript: url -> 400
  const rBadUrlItem = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ type_id: ctId, title: 'Bad URL', status: 'draft', data: { link: 'javascript:alert(1)' } }),
    }),
    ctx
  );
  assert.equal(rBadUrlItem.status, 400);

  const rA1Draft = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        type_id: ctId,
        title: 'Secret Draft Entry',
        slug: 'secret-entry',
        status: 'draft',
        data: { body: '<p>Safe</p><script>alert(1)</script>' },
      }),
    }),
    ctx
  );
  assert.equal(rA1Draft.status, 201);
  const a1Item = (await rA1Draft.json()).item;
  assert.ok(!a1Item.data.body.includes('<script>'));

  // Unauthenticated & Author2 cannot read Author1's draft via REST v1 or public SSR, nor edit/delete it
  assert.equal((await handleRequest(new Request(`https://cms.vyplo.test/api/v1/collections/showcase/${a1Item.id}`), ctx)).status, 404);
  assert.equal((await handleRequest(new Request('https://cms.vyplo.test/en/c/showcase/secret-entry'), ctx)).status, 404);
  assert.equal(
    (await handleRequest(new Request(`https://cms.vyplo.test/api/v1/collections/showcase/${a1Item.id}`, { headers: { Authorization: `Bearer ${author2.token}` } }), ctx)).status,
    404
  );
  const rIdorDel = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: a1Item.id }),
    }),
    ctx
  );
  assert.equal(rIdorDel.status, 403, 'Author2 must NOT delete Author1 collection item');

  // 5. RBAC & CSRF: editor, author1 & subscriber get 403 on admin-only Lot 4G routes
  for (const p of ['/admin/content-types', '/admin/import', '/api/admin/export']) {
    assert.equal((await handleRequest(new Request(`https://cms.vyplo.test${p}`, { headers: { Cookie: editor.cookie } }), ctx)).status, 403);
    assert.equal((await handleRequest(new Request(`https://cms.vyplo.test${p}`, { headers: { Cookie: author1.cookie } }), ctx)).status, 403);
    assert.equal((await handleRequest(new Request(`https://cms.vyplo.test${p}`, { headers: { Cookie: subscriber.cookie } }), ctx)).status, 403);
  }
  for (const ep of ['/api/admin/content-types/save', '/api/admin/content-types/delete', '/api/admin/import', '/api/admin/import/wxr']) {
    const rEd = await handleRequest(
      new Request(`https://cms.vyplo.test${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: editor.cookie, Origin: 'https://cms.vyplo.test' },
        body: '{}',
      }),
      ctx
    );
    assert.equal(rEd.status, 403, `Editor must get 403 on ${ep}`);
  }
  const rCsrf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content-types/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://evil.example' },
      body: JSON.stringify({ name: 'X', slug: 'csrf-test', fields: [] }),
    }),
    ctx
  );
  assert.equal(rCsrf.status, 403);

  // 6. Round 1 Security regressions:
  // 6a. Stored XSS via schema change text -> url MUST NOT render href="javascript:..." on public collection SSR
  const rXssCt = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content-types/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ name: 'Links', slug: 'safe-links', public_archive: true, fields: [{ key: 'site', label: 'Site', type: 'text' }] }),
    }),
    ctx
  );
  const xssCtId = (await rXssCt.json()).content_type.id;
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/collections/item/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ type_id: xssCtId, title: 'Probe', slug: 'probe-link', status: 'published', data: { site: 'javascript:alert(1)' } }),
    }),
    ctx
  );
  // Admin switches field type from text -> url
  await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content-types/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ id: xssCtId, name: 'Links', slug: 'safe-links', public_archive: true, fields: [{ key: 'site', label: 'Site', type: 'url' }] }),
    }),
    ctx
  );
  const rSsrLink = await handleRequest(new Request('https://cms.vyplo.test/en/c/safe-links/probe-link'), ctx);
  const ssrLinkHtml = await rSsrLink.text();
  assert.ok(!ssrLinkHtml.includes('href="javascript:'), 'Public collection SSR must re-validate url fields and never emit href="javascript:..."');

  // 6b. Export strips secret admin_login_path; Import preserves local admin_login_path & sanitizes customizer colors
  const prevCfg = JSON.parse((await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'")).value_json);
  await setSetting(ctx, 'site_config', { ...prevCfg, admin_login_path: '/super-secret-gate-777' });
  const rExpSecret = await handleRequest(new Request('https://cms.vyplo.test/api/admin/export', { headers: { Cookie: admin.cookie } }), ctx);
  assert.ok(!(await rExpSecret.text()).includes('/super-secret-gate-777'), 'Export must strip secret admin_login_path');

  const rImpLockout = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        settings: [
          { key: 'site_config', value_json: JSON.stringify({ site_name: 'OK', admin_login_path: 'https://evil.example/lockout', social_links: { github: 'javascript:alert(1)' } }) },
          { key: 'customizer_published', value_json: JSON.stringify({ colors: { accent: 'red; } body { background:url(javascript:alert(1))' } }) },
        ],
        content: [{ id: 500, post_type: 'page', status: 'draft', parent_id: 99999, published_at: { bad: 'obj' } }],
      }),
    }),
    ctx
  );
  assert.equal(rImpLockout.status, 200);
  const cfgAfterImp = JSON.parse((await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'")).value_json);
  assert.equal(cfgAfterImp.admin_login_path, '/super-secret-gate-777', 'Import must NEVER overwrite local admin_login_path');
  assert.equal(cfgAfterImp.social_links?.github, undefined, 'Import must strip javascript: social_links');
  const custAfterImp = JSON.parse((await ctx.db.first("SELECT value_json FROM settings WHERE key = 'customizer_published'")).value_json);
  assert.equal(custAfterImp.colors?.accent, '#10b981', 'Import must ignore malicious customizer_published setting and preserve default');

  // 6c. Linear-time O(n) ReDoS defense in WXR stripToPlainText (< 150ms on 60,000 unclosed '<')
  const tWxr0 = Date.now();
  const dosWxr = `<?xml version="1.0"?><rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><item><title>DoS</title><wp:post_type>post</wp:post_type><wp:status>draft</wp:status><excerpt:encoded><![CDATA[${'<'.repeat(60000)}]]></excerpt:encoded></item></channel></rss>`;
  const rDosWxr = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/import/wxr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({ xml: dosWxr, lang: 'en', dry_run: true }),
    }),
    ctx
  );
  assert.equal(rDosWxr.status, 200);
  const wxrMs = Date.now() - tWxr0;
  assert.ok(wxrMs < 250, `WXR parse must stay O(n) linear time (< 250ms), took ${wxrMs}ms`);
});

test('23. Lot 4G-ter Security: Draft Preview RBAC/IDOR, Safe Inline Style Anti-XSS & Image-Edit Magic-Byte/RBAC/CSRF Guard', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, author2, subscriber } = await seedUsers(ctx);

  // 1. Author1 creates a private draft post
  const rDraft = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/content/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'draft',
        translations: {
          en: {
            title: 'Secret Author1 Draft',
            body_html:
              '<p style="color:#10b981;background-image:url(javascript:alert(1));position:fixed;behavior:url(x.htc)">Safe text</p><img src="/media/x.png" style="width:65%;background:expression(alert(1))" onerror="alert(1)">',
          },
        },
      }),
    }),
    ctx
  );
  const draftId = (await rDraft.json()).content_id;

  // Anonymous gets 401 on both /preview/:id and /?p=:id&preview=true
  for (const u of [`https://cms.vyplo.test/preview/${draftId}?lang=en`, `https://cms.vyplo.test/?p=${draftId}&preview=true&lang=en`]) {
    const rAnon = await handleRequest(new Request(u), ctx);
    assert.equal(rAnon.status, 401, `Anonymous must get 401 on ${u}`);
  }
  // Other author & subscriber get uniform 403 on both existing AND non-existent IDs (anti-enumeration)
  for (const actor of [author2, subscriber]) {
    const rOther = await handleRequest(
      new Request(`https://cms.vyplo.test/preview/${draftId}?lang=en`, { headers: { Cookie: actor.cookie } }),
      ctx
    );
    assert.equal(rOther.status, 403, 'Non-owner author and subscriber must get 403 on draft preview');
    assert.match(rOther.headers.get('X-Robots-Tag') || '', /noindex/);
    const rMissing = await handleRequest(
      new Request('https://cms.vyplo.test/preview/999999?lang=en', { headers: { Cookie: actor.cookie } }),
      ctx
    );
    assert.equal(rMissing.status, 403, 'Non-owner author and subscriber must get uniform 403 on missing IDs (no oracle)');
  }
  // Duplicate CSS property expansion & 4/5-digit non-standard hex blocked
  const dupStyleClean = sanitizeHtml(`<p style="${'color:#fff;'.repeat(500)}background-color:#1234">x</p>`);
  assert.ok(dupStyleClean.length < 100, 'sanitizeSafeInlineStyle must deduplicate repeated CSS declarations');
  assert.ok(!dupStyleClean.includes('#1234'), 'Non-standard 4-digit hex must be rejected');
  // Owner (author1) and Admin get 200 AND dangerous CSS/XSS properties are completely stripped
  const rOwnerPrev = await handleRequest(
    new Request(`https://cms.vyplo.test/preview/${draftId}?lang=en`, { headers: { Cookie: author1.cookie } }),
    ctx
  );
  assert.equal(rOwnerPrev.status, 200);
  const prevHtml = await rOwnerPrev.text();
  assert.ok(prevHtml.includes('Secret Author1 Draft'));
  assert.ok(!/javascript:|expression\(|position:fixed|behavior:|onerror=/i.test(prevHtml), 'Dangerous inline styles and event handlers must be stripped');

  // 2. Media edit-image security: magic-byte anti-SVG/HTML, cross-author IDOR, and CSRF
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const fdUp = new FormData();
  fdUp.append('file', new File([pngBytes], 'a1-pic.png', { type: 'image/png' }));
  const rUp = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/upload', {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdUp,
    }),
    ctx
  );
  const mediaId = (await rUp.json()).id;

  // Author2 cannot edit Author1's image (IDOR -> 403)
  const fdIdor = new FormData();
  fdIdor.set('id', String(mediaId));
  fdIdor.set('mode', 'replace');
  fdIdor.append('file', new File([pngBytes], 'hijack.png', { type: 'image/png' }));
  const rIdor = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/edit-image', {
      method: 'POST',
      headers: { Cookie: author2.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdIdor,
    }),
    ctx
  );
  assert.equal(rIdor.status, 403, 'Author2 must get 403 editing Author1 image');

  // Spoofed SVG disguised as image/png must be rejected by magic-byte check (400)
  const fdSvg = new FormData();
  fdSvg.set('id', String(mediaId));
  fdSvg.set('mode', 'replace');
  fdSvg.append('file', new File(['<svg onload=alert(1)></svg>'], 'evil.png', { type: 'image/png' }));
  const rSvg = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/edit-image', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://cms.vyplo.test' },
      body: fdSvg,
    }),
    ctx
  );
  assert.equal(rSvg.status, 400, 'Spoofed SVG in edit-image must be rejected with 400');

  // Cross-origin CSRF rejected (403)
  const fdCsrf = new FormData();
  fdCsrf.set('id', String(mediaId));
  fdCsrf.set('mode', 'copy');
  fdCsrf.append('file', new File([pngBytes], 'csrf.png', { type: 'image/png' }));
  const rCsrf = await handleRequest(
    new Request('https://cms.vyplo.test/api/admin/media/edit-image', {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://evil.example' },
      body: fdCsrf,
    }),
    ctx
  );
  assert.equal(rCsrf.status, 403, 'Cross-origin POST to /api/admin/media/edit-image must fail CSRF');
});

test('24. Lot 5A Security: Setup Wizard CSRF, ?ui_lang XSS Allowlist & Import Backup Safety', async () => {
  const { ctx } = createIsolatedEnv();

  // 1. ?ui_lang XSS payload must be ignored via strict ADMIN_LANGS allowlist
  const rXss = await handleRequest(
    new Request('https://cms.vyplo.test/admin/setup?ui_lang=%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E'),
    ctx
  );
  assert.equal(rXss.status, 200);
  const xssHtml = await rXss.text();
  assert.ok(xssHtml.includes('<html lang="en" dir="ltr"'), 'Invalid ui_lang must fall back to allowlisted en');
  assert.ok(!xssHtml.includes('<script>alert(1)</script>'), 'XSS payload must not reflect in auth page');

  // 2. Cross-origin POST /admin/setup must be rejected with 403
  const fdCsrf = new FormData();
  fdCsrf.set('username', 'attacker');
  fdCsrf.set('email', 'atk@evil.example');
  fdCsrf.set('password', 'Password123!');
  const rCsrf = await handleRequest(
    new Request('https://cms.vyplo.test/admin/setup', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: fdCsrf,
    }),
    ctx
  );
  assert.equal(rCsrf.status, 403, 'Cross-origin setup POST must fail CSRF');

  // 3. Invalid JSON backup during setup import mode must return 400 and NOT create an orphan admin user
  const fdBad = new FormData();
  fdBad.set('username', 'admin1');
  fdBad.set('email', 'admin1@vyplo.test');
  fdBad.set('display_name', 'Admin');
  fdBad.set('password', 'StrongPass123!');
  fdBad.set('start_mode', 'import');
  fdBad.append('backup_file', new File(['{not-json'], 'bad.json', { type: 'application/json' }));
  const rBad = await handleRequest(
    new Request('https://cms.vyplo.test/admin/setup', {
      method: 'POST',
      headers: { Origin: 'https://cms.vyplo.test' },
      body: fdBad,
    }),
    ctx
  );
  assert.equal(rBad.status, 400, 'Corrupted backup_file in setup must return 400');
  const usersAfterBad = await ctx.db.first('SELECT COUNT(*) AS c FROM users');
  assert.equal(usersAfterBad?.c || 0, 0, 'Failed setup import must not create orphan admin user');

  // 4. Valid backup import during setup must preserve server admin_login_path
  const validBackup = {
    settings: [
      {
        key: 'site_config',
        value_json: JSON.stringify({
          site_name: 'Restored Site',
          admin_login_path: '/admin/evil-hijack',
        }),
      },
    ],
    content: [],
    translations: [],
  };
  const fdOk = new FormData();
  fdOk.set('username', 'admin1');
  fdOk.set('email', 'admin1@vyplo.test');
  fdOk.set('display_name', 'Admin');
  fdOk.set('password', 'StrongPass123!');
  fdOk.set('start_mode', 'import');
  fdOk.append('backup_file', new File([JSON.stringify(validBackup)], 'backup.json', { type: 'application/json' }));
  const rOk = await handleRequest(
    new Request('https://cms.vyplo.test/admin/setup', {
      method: 'POST',
      headers: { Origin: 'https://cms.vyplo.test' },
      body: fdOk,
    }),
    ctx
  );
  assert.equal(rOk.status, 302);
  const cfgRow = await ctx.db.first("SELECT value_json FROM settings WHERE key='site_config'");
  const cfgObj = JSON.parse(cfgRow.value_json);
  assert.notEqual(cfgObj.admin_login_path, '/admin/evil-hijack', 'Setup import must never overwrite admin_login_path');
});

test('25. Lot 5B Security: WebAuthn Origin/Replay/Clone/IDOR, TOTP Encryption/Anti-Replay & Secret Login Sub-Route Hiding', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1: author } = await seedUsers(ctx);
  resetRateLimit(`login-uid:${admin.id}`);
  resetRateLimit('login-ip:unknown');
  const origin = 'https://cms.vyplo.test';
  const rpId = 'cms.vyplo.test';

  // Helper: real P-256 WebAuthn keypair
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const fromB64u = (s) => Uint8Array.from(Buffer.from(s, 'base64url'));
  const x = fromB64u(jwk.x);
  const y = fromB64u(jwk.y);
  const credId = crypto.getRandomValues(new Uint8Array(16));
  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  const cborBytes = (b) => Uint8Array.from([...(b.length < 24 ? [0x40 | b.length] : [0x58, b.length]), ...b]);
  const cborStr = (s) => { const b = new TextEncoder().encode(s); return Uint8Array.from([0x60 | b.length, ...b]); };
  const concat = (...arrs) => { const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };
  const coseKey = Uint8Array.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, ...cborBytes(x), 0x22, ...cborBytes(y)]);
  const rawToDer = (raw64) => {
    const enc = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; const t = b.subarray(i); const body = (t[0] & 0x80) ? concat(new Uint8Array([0]), t) : t; return concat(new Uint8Array([0x02, body.length]), body); };
    const r = enc(raw64.subarray(0, 32)); const s = enc(raw64.subarray(32, 64));
    return concat(new Uint8Array([0x30, r.length + s.length]), r, s);
  };
  const makeReg = (challenge, customOrigin = origin) => {
    const cd = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: customOrigin }));
    const sc = new Uint8Array([0, 0, 0, 5]);
    const ad = concat(rpHash, new Uint8Array([0x45]), sc, new Uint8Array(16), new Uint8Array([0, credId.length]), credId, coseKey);
    const att = concat(new Uint8Array([0xa2]), cborStr('fmt'), cborStr('none'), cborStr('authData'), cborBytes(ad));
    return { credentialId: toBase64Url(credId), clientDataJSON: toBase64Url(cd), attestationObject: toBase64Url(att) };
  };
  const makeAssert = async (challenge, signCountVal, customOrigin = origin) => {
    const cd = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge, origin: customOrigin }));
    const sc = new Uint8Array(4); new DataView(sc.buffer).setUint32(0, signCountVal, false);
    const ad = concat(rpHash, new Uint8Array([0x05]), sc);
    const ch = new Uint8Array(await crypto.subtle.digest('SHA-256', cd));
    const rawSig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, concat(ad, ch)));
    return { credentialId: toBase64Url(credId), clientDataJSON: toBase64Url(cd), authenticatorData: toBase64Url(ad), signature: toBase64Url(rawToDer(rawSig)) };
  };

  // 1. Wrong WebAuthn origin rejected (400) & challenge consumed (replay fails)
  const rOpt1 = await handleRequest(new Request(`${origin}/api/admin/profile/passkeys/options`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ current_password: 'StrongPass!2026' }) }), ctx);
  const ch1 = (await rOpt1.json()).options.challenge;
  const rEvilOrig = await handleRequest(
    new Request(`${origin}/api/admin/profile/passkeys/verify`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge: ch1, ...makeReg(ch1, 'https://evil.example') }),
    }),
    ctx
  );
  assert.equal(rEvilOrig.status, 400, 'Wrong origin in WebAuthn registration must fail');

  // Register validly with signCount=5
  const rOpt2 = await handleRequest(new Request(`${origin}/api/admin/profile/passkeys/options`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ current_password: 'StrongPass!2026' }) }), ctx);
  const ch2 = (await rOpt2.json()).options.challenge;
  const rOkReg = await handleRequest(
    new Request(`${origin}/api/admin/profile/passkeys/verify`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Admin Key', challenge: ch2, ...makeReg(ch2) }),
    }),
    ctx
  );
  assert.equal(rOkReg.status, 201);
  const pkId = (await rOkReg.json()).id;

  // 2. Cloned authenticator signCount rollback (signCount=4 <= 5) rejected (401)
  const rLogOpt1 = await handleRequest(new Request(`${origin}/admin/login/passkey/options`, { method: 'POST', headers: { Origin: origin }, body: '{}' }), ctx);
  const logCh1 = (await rLogOpt1.json()).options.challenge;
  const rClone = await handleRequest(
    new Request(`${origin}/admin/login/passkey/verify`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge: logCh1, ...(await makeAssert(logCh1, 4)) }),
    }),
    ctx
  );
  assert.equal(rClone.status, 401, 'SignCount rollback (cloned authenticator) must be rejected');

  // 3. Replaying consumed login challenge rejected (401)
  const rReplay = await handleRequest(
    new Request(`${origin}/admin/login/passkey/verify`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge: logCh1, ...(await makeAssert(logCh1, 6)) }),
    }),
    ctx
  );
  assert.equal(rReplay.status, 401, 'Replayed login challenge must be rejected');

  // 4. Author IDOR cannot delete Admin's passkey or Admin's session
  const rDelIdor = await handleRequest(
    new Request(`${origin}/api/admin/profile/passkeys/delete`, {
      method: 'POST',
      headers: { Cookie: author.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: pkId, current_password: 'StrongPass!2026' }),
    }),
    ctx
  );
  assert.equal((await rDelIdor.json()).deleted, false, 'Author must not delete Admin passkey');
  const pkStill = await ctx.db.first('SELECT id FROM user_passkeys WHERE id = ?', [pkId]);
  assert.ok(pkStill?.id, 'Admin passkey must remain intact after IDOR attempt');

  const adminSessRow = await ctx.db.first('SELECT id FROM sessions WHERE user_id = ? LIMIT 1', [admin.id]);
  const fdSessIdor = new FormData();
  fdSessIdor.set('id', adminSessRow.id);
  await handleRequest(
    new Request(`${origin}/api/admin/profile/sessions/revoke`, { method: 'POST', headers: { Cookie: author.cookie, Origin: origin }, body: fdSessIdor }),
    ctx
  );
  const sessStill = await ctx.db.first('SELECT id FROM sessions WHERE id = ?', [adminSessRow.id]);
  assert.ok(sessStill?.id, 'Author must not revoke Admin session');

  // 5. TOTP Secret encrypted at rest + Same-Step TOTP Replay blocked + Disabling without password rejected
  const rSetup = await handleRequest(new Request(`${origin}/api/admin/profile/totp/setup`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: '{}' }), ctx);
  const { secret } = await rSetup.json();
  const dbTotp = await ctx.db.first('SELECT secret_enc FROM user_totp WHERE user_id = ?', [admin.id]);
  assert.ok(/^v[12]:/.test(dbTotp.secret_enc) && !dbTotp.secret_enc.includes(secret), 'TOTP secret must be AES-GCM encrypted at rest');

  const curStep = Math.floor(Date.now() / 30000);
  const totpCode = await generateTotpCode(secret, curStep);
  const rEn = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/enable`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: totpCode, current_password: 'StrongPass!2026' }),
    }),
    ctx
  );
  assert.equal(rEn.status, 200);
  const { recoveryCodes } = await rEn.json();

  // Attempt login with password -> 2FA pending -> replaying the EXACT same totpCode used during enable must fail (401)!
  const fdL = new FormData();
  fdL.set('username', 'rootadmin');
  fdL.set('password', 'StrongPass!2026');
  const rL = await handleRequest(new Request(`${origin}/admin/login`, { method: 'POST', headers: { Origin: origin }, body: fdL }), ctx);
  assert.equal(rL.status, 302, 'Password login with 2FA enabled must redirect to /admin/login/2fa');
  const pendCookie = (rL.headers.get('Set-Cookie') || '').split(';')[0];

  const fdReplayTotp = new FormData();
  fdReplayTotp.set('totp_code', totpCode);
  const rReplayTotp = await handleRequest(
    new Request(`${origin}/admin/login/2fa`, { method: 'POST', headers: { Cookie: pendCookie, Origin: origin }, body: fdReplayTotp }),
    ctx
  );
  assert.equal(rReplayTotp.status, 401, 'Replaying an already-used TOTP code step must be rejected');

  // Consume recovery code once -> succeeds; replaying it on next login fails (401)
  const fdRec1 = new FormData();
  fdRec1.set('totp_code', recoveryCodes[0]);
  const rRec1 = await handleRequest(
    new Request(`${origin}/admin/login/2fa`, { method: 'POST', headers: { Cookie: pendCookie, Origin: origin }, body: fdRec1 }),
    ctx
  );
  assert.equal(rRec1.status, 302);

  const rL2 = await handleRequest(new Request(`${origin}/admin/login`, { method: 'POST', headers: { Origin: origin }, body: fdL }), ctx);
  const pendCookie2 = (rL2.headers.get('Set-Cookie') || '').split(';')[0];
  const rRecReplay = await handleRequest(
    new Request(`${origin}/admin/login/2fa`, { method: 'POST', headers: { Cookie: pendCookie2, Origin: origin }, body: fdRec1 }),
    ctx
  );
  assert.equal(rRecReplay.status, 401, 'Replaying a consumed one-time recovery code must fail');

  // Disabling 2FA with wrong password must fail (400)
  const rDisBad = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/disable`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_password: 'WrongPassword!' }),
    }),
    ctx
  );
  assert.equal(rDisBad.status, 400, 'Disabling 2FA with wrong password must fail');

  // 6. Secret login path hides /admin/login/2fa & /admin/login/passkey/* with 404
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo',
    tagline: 'Edge CMS',
    default_lang: 'en',
    admin_lang: 'en',
    primary_author_lang: 'en',
    languages: ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'],
    admin_login_path: '/secret-portal',
  });
  for (const hiddenRoute of ['/admin/login/2fa', '/admin/login/passkey/options', '/admin/login/passkey/verify']) {
    const rHid = await handleRequest(new Request(`${origin}${hiddenRoute}`, { method: 'POST', headers: { Origin: origin }, body: '{}' }), ctx);
    assert.equal(rHid.status, 404, `Hidden default auth sub-route ${hiddenRoute} must return 404 when secret login path is active`);
  }

  // 7. Lot 5B Round 2 Security Regression Guards (Red-Team Findings 1–4)
  // 7a. Parallel TOCTOU recovery-code race -> strictly 1 succeeds (302), 1 fails (401)
  const rL3a = await handleRequest(new Request(`${origin}/secret-portal`, { method: 'POST', headers: { Origin: origin }, body: fdL }), ctx);
  const rL3b = await handleRequest(new Request(`${origin}/secret-portal`, { method: 'POST', headers: { Origin: origin }, body: fdL }), ctx);
  const pcA = (rL3a.headers.get('Set-Cookie') || '').split(';')[0];
  const pcB = (rL3b.headers.get('Set-Cookie') || '').split(';')[0];
  const fdRace = new FormData();
  fdRace.set('totp_code', recoveryCodes[1]);
  const [raceA, raceB] = await Promise.all([
    handleRequest(new Request(`${origin}/secret-portal/2fa`, { method: 'POST', headers: { Cookie: pcA, Origin: origin }, body: fdRace }), ctx),
    handleRequest(new Request(`${origin}/secret-portal/2fa`, { method: 'POST', headers: { Cookie: pcB, Origin: origin }, body: fdRace }), ctx),
  ]);
  const statuses = [raceA.status, raceB.status].sort();
  assert.deepEqual(statuses, [302, 401], 'Parallel recovery-code race must allow strictly one 302 and one 401');

  // 7b. UV=0 touch-only assertion & crossOrigin=true must be rejected
  const rLogOptUv = await handleRequest(new Request(`${origin}/secret-portal/passkey/options`, { method: 'POST', headers: { Origin: origin }, body: '{}' }), ctx);
  const chUv = (await rLogOptUv.json()).options.challenge;
  const cdUv = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: chUv, origin }));
  const adUv0 = concat(rpHash, new Uint8Array([0x01]), new Uint8Array([0, 0, 0, 9])); // UP=1, UV=0
  const sigUv0 = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, concat(adUv0, new Uint8Array(await crypto.subtle.digest('SHA-256', cdUv)))));
  const rUv0 = await handleRequest(
    new Request(`${origin}/secret-portal/passkey/verify`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge: chUv, credentialId: toBase64Url(credId), clientDataJSON: toBase64Url(cdUv), authenticatorData: toBase64Url(adUv0), signature: toBase64Url(rawToDer(sigUv0)) }),
    }),
    ctx
  );
  assert.equal(rUv0.status, 401, 'UV=0 touch-only passkey assertion must be rejected');

  // 7c. Non-canonical ASN.1 DER & zero-padded weak RSA key rejected
  assert.equal(derEcdsaToRaw(new Uint8Array([0x30, 0x81, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01])), null, 'Non-minimal DER seqLen rejected');
  assert.equal(derEcdsaToRaw(new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x80, 0x02, 0x01, 0x01])), null, 'Negative DER integer rejected');
  const weakMod = new Uint8Array(256);
  weakMod[254] = 0xab; weakMod[255] = 0xcd;
  assert.equal(coseKeyToSpki(new Map([[1, 3], [3, -257], [-1, weakMod], [-2, new Uint8Array([1, 0, 1])]])), null, 'Zero-padded weak RSA modulus rejected');

  // 7d. Authenticated 2FA management rate limit returns 429
  resetRateLimit(`totp-mgmt:${admin.id}`);
  let lastMgmtStatus = 0;
  for (let i = 0; i < 12; i++) {
    const rM = await handleRequest(
      new Request(`${origin}/api/admin/profile/totp/disable`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: 'WrongPassword!' }),
      }),
      ctx
    );
    lastMgmtStatus = rM.status;
  }
  assert.equal(lastMgmtStatus, 429, 'Repeated invalid password attempts on /totp/disable must return 429');
});

test('26. Lot 5B-bis Security: Forgot-Password Anti-Enumeration/CSRF, Recovery-Code Replay, Email SSRF & Secret Login Hiding', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';
  resetRateLimit('forgot-ip:unknown');
  resetRateLimit('magic-ip:unknown');
  resetRateLimit(`totp-mgmt:${admin.id}`);

  // 1. Cross-origin CSRF on forgot-password & magic-link rejected (403)
  const fdCsrf = new FormData();
  fdCsrf.set('recovery_type', 'email');
  fdCsrf.set('identifier', 'rootadmin');
  const rCsrf = await handleRequest(
    new Request(`${origin}/admin/login/forgot-password`, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: fdCsrf }),
    ctx
  );
  assert.equal(rCsrf.status, 403, 'Cross-origin forgot-password must fail CSRF');

  // 2. Email connector SSRF guard blocks loopback & cloud metadata webhook URLs (400)
  const fdSsrf = new FormData();
  fdSsrf.set('provider', 'webhook');
  fdSsrf.set('from_email', 'a@vyplo.dev');
  fdSsrf.set('webhook_url', 'http://169.254.169.254/latest/meta-data/');
  const rSsrf = await handleRequest(
    new Request(`${origin}/api/admin/connectors/email/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdSsrf }),
    ctx
  );
  assert.equal(rSsrf.status, 400, 'SSRF metadata URL in email webhook must be blocked');

  // 3. Author cannot modify Email Connector (RBAC 403)
  const fdRbac = new FormData();
  fdRbac.set('provider', 'resend');
  fdRbac.set('from_email', 'evil@vyplo.dev');
  const rRbac = await handleRequest(
    new Request(`${origin}/api/admin/connectors/email/save`, { method: 'POST', headers: { Cookie: author1.cookie, Origin: origin }, body: fdRbac }),
    ctx
  );
  assert.equal(rRbac.status, 403, 'Non-admin must get 403 saving email connector');

  // 4. Secret backup export never leaks email_config API key
  const fdEm = new FormData();
  fdEm.set('provider', 'resend');
  fdEm.set('from_email', 'auth@vyplo.dev');
  fdEm.set('api_key', 're_top_secret_export_test');
  await handleRequest(new Request(`${origin}/api/admin/connectors/email/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdEm }), ctx);
  const rExp = await handleRequest(new Request(`${origin}/api/admin/export`, { headers: { Cookie: admin.cookie } }), ctx);
  const expText = await rExp.text();
  assert.ok(!expText.includes('re_top_secret_export_test'), 'Export must never leak email_config secrets');

  // 5. Secret login path hides /admin/login/forgot-password, /reset-password & /magic-link with 404
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo',
    tagline: 'Edge CMS',
    default_lang: 'en',
    admin_lang: 'en',
    primary_author_lang: 'en',
    languages: ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'],
    admin_login_path: '/vault-door',
  });
  for (const hidden of ['/admin/login/forgot-password', '/admin/login/reset-password', '/admin/login/magic-link']) {
    const rHid = await handleRequest(new Request(`${origin}${hidden}`), ctx);
    assert.equal(rHid.status, 404, `Hidden recovery sub-route ${hidden} must return 404 when custom login path is active`);
  }

  // 6. Non-ASCII long Arabic site_name does NOT crash /totp/setup QR generation (returns 200 + valid QR data URI)
  await setSetting(ctx, 'site_config', {
    site_name: 'مدونة فيبلو العربية الرسمية المتقدمة جداً',
    tagline: 'Edge CMS',
    default_lang: 'ar',
    admin_lang: 'ar',
    primary_author_lang: 'ar',
    languages: ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'],
    admin_login_path: '/admin/login',
  });
  const rArQr = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/setup`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: '{}' }),
    ctx
  );
  assert.equal(rArQr.status, 200, 'Long Arabic site_name must not crash /totp/setup with 500');
  const arQrJson = await rArQr.json();
  assert.ok(arQrJson.qrDataUri?.startsWith('data:image/svg+xml;base64,'), 'Arabic site_name must still emit valid QR SVG');

  // 7. Factor separation (403 when email configured) + Password reset revokes api_tokens AND per-account recovery-code rate limit blocks rotating IPs (429)
  const enCode = await generateTotpCode(arQrJson.secret, Math.floor(Date.now() / 30000));
  const rEn2 = await handleRequest(
    new Request(`${origin}/api/admin/profile/totp/enable`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: enCode, current_password: 'StrongPass!2026' }),
    }),
    ctx
  );
  assert.equal(rEn2.status, 200);
  const { recoveryCodes: rcList } = await rEn2.json();

  // Verify Bearer token works before reset
  const rTokPre = await handleRequest(
    new Request(`${origin}/api/v1/settings`, { headers: { Authorization: `Bearer ${admin.token}` } }),
    ctx
  );
  assert.equal(rTokPre.status, 200);

  // When email recovery IS configured, recovery-code password reset MUST be blocked (403 factor separation)
  const fdRecBlocked = new FormData();
  fdRecBlocked.set('recovery_type', 'recovery_code');
  fdRecBlocked.set('identifier', 'rootadmin');
  fdRecBlocked.set('recovery_code', rcList[0]);
  fdRecBlocked.set('new_password', 'NewResetPass2026!');
  const rRecBlocked = await handleRequest(
    new Request(`${origin}/admin/login/forgot-password`, { method: 'POST', headers: { Origin: origin }, body: fdRecBlocked }),
    ctx
  );
  assert.equal(rRecBlocked.status, 403, 'Recovery-code password reset must return 403 when email recovery is configured');

  // Disable email recovery so recovery-code password reset can be verified cleanly
  await setSetting(ctx, 'email_config', { provider: 'none' });

  // Reset password via recovery code -> revokes Bearer token too!
  const fdRecReset = new FormData();
  fdRecReset.set('recovery_type', 'recovery_code');
  fdRecReset.set('identifier', 'rootadmin');
  fdRecReset.set('recovery_code', rcList[0]);
  fdRecReset.set('new_password', 'NewResetPass2026!');
  const rRecReset = await handleRequest(
    new Request(`${origin}/admin/login/forgot-password`, { method: 'POST', headers: { Origin: origin }, body: fdRecReset }),
    ctx
  );
  assert.equal(rRecReset.status, 302);
  const rTokPost = await handleRequest(
    new Request(`${origin}/api/v1/settings`, { headers: { Authorization: `Bearer ${admin.token}` } }),
    ctx
  );
  assert.equal(rTokPost.status, 401, 'Pre-reset API Bearer token MUST be revoked after password reset');

  // Rotating IPs guessing recovery codes for same account must hit per-account 429
  resetRateLimit('forgot-rec-acct:unknown:rootadmin');
  resetRateLimit(`forgot-rec-uid:${admin.id}`);
  let lastRecSt = 0;
  for (let i = 0; i < 55; i++) {
    const reqIp = `198.51.100.${(i % 250) + 1}`;
    resetRateLimit(`forgot-ip:${reqIp}`);
    resetRateLimit(`forgot-rec-acct:${reqIp}:rootadmin`);
    const fdG = new FormData();
    fdG.set('recovery_type', 'recovery_code');
    fdG.set('identifier', 'rootadmin');
    fdG.set('recovery_code', 'ZZZZ-ZZZZ');
    fdG.set('new_password', 'GuessPass2026!');
    const rG = await handleRequest(
      new Request(`${origin}/admin/login/forgot-password`, {
        method: 'POST',
        headers: { Origin: origin, 'X-Vyplo-Remote-Addr': reqIp },
        body: fdG,
      }),
      ctx
    );
    lastRecSt = rG.status;
  }
  assert.equal(lastRecSt, 429, 'Per-account recovery-code rate limit must return 429 across rotating IPs');
});

test('27. Lot 6A Security: Analytics XSS guards, Social URL validation, WP Bridge RBAC/XSS/MIME & Plugo Speed SSRF', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. Dynamic Social Links reject javascript: and credentialed URLs
  for (const badUrl of ['javascript:alert(1)', 'https://user:pass@evil.example/social']) {
    const fdBadSoc = new FormData();
    fdBadSoc.set('tab', 'social');
    fdBadSoc.append('social_label[]', 'TikTok');
    fdBadSoc.append('social_url[]', badUrl);
    const r = await handleRequest(
      new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdBadSoc }),
      ctx
    );
    assert.equal(r.status, 400, `Dynamic social link must reject ${badUrl}`);
  }

  // 2. Analytics & Pixels reject XSS payloads
  for (const [field, badVal] of [
    ['ga4_id', "G-123456';alert(1);//"],
    ['plausible_domain', 'evil.com" onload="alert(1)'],
    ['gsc_verification', '<script>alert(1)</script>'],
    ['meta_pixel_id', '12345678<script>'],
    ['tiktok_pixel_id', 'BAD-PIXEL!'],
    ['snapchat_pixel_id', 'not-a-valid-uuid!'],
  ]) {
    const fdBadAn = new FormData();
    fdBadAn.set('tab', 'analytics');
    fdBadAn.set(field, badVal);
    const r = await handleRequest(
      new Request(`${origin}/api/admin/settings/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdBadAn }),
      ctx
    );
    assert.equal(r.status, 400, `Analytics field ${field} must reject XSS payload`);
  }

  // 3. WP Bridge Auth, Draft Isolation, RBAC, XSS Sanitization & Media MIME Guard
  const badBasic = 'Basic ' + btoa(`wronguser:${admin.token}`);
  const rBadAuth = await handleRequest(new Request(`${origin}/wp-json/wp/v2/users/me`, { headers: { Authorization: badBasic } }), ctx);
  assert.equal(rBadAuth.status, 401, 'Mismatched username in Basic auth must fail');

  const adminBasic = 'Basic ' + btoa(`rootadmin:${admin.token}`);
  const authorBasic = 'Basic ' + btoa(`authorone:${author1.token}`);

  const rWpDraft = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts`, {
      method: 'POST',
      headers: { Authorization: adminBasic, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Secret Draft',
        content: '<p>Safe</p><script>alert(1)</script><img src=x onerror=alert(2)>',
        status: 'draft',
      }),
    }),
    ctx
  );
  assert.equal(rWpDraft.status, 201);
  const wpDraft = await rWpDraft.json();
  assert.ok(!wpDraft.content.rendered.includes('<script>') && !wpDraft.content.rendered.includes('onerror'));

  // Unauthenticated caller cannot see draft (returns 404 rest_post_invalid_id — no draft existence oracle)
  const rAnonDraft = await handleRequest(new Request(`${origin}/wp-json/wp/v2/posts/${wpDraft.id}`), ctx);
  assert.equal(rAnonDraft.status, 404);
  const anonDraftJson = await rAnonDraft.json();
  assert.equal(anonDraftJson.code, 'rest_post_invalid_id');

  // Author cannot edit Admin's post
  const rAuthorEdit = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts/${wpDraft.id}`, {
      method: 'PATCH',
      headers: { Authorization: authorBasic, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Hijacked' }),
    }),
    ctx
  );
  assert.equal(rAuthorEdit.status, 403);

  // WP Media rejects SVG/HTML upload (both explicit SVG and spoofed image/png magic-byte bypass)
  const fdSvg = new FormData();
  fdSvg.set('file', new File(['<svg onload="alert(1)"></svg>'], 'xss.svg', { type: 'image/svg+xml' }));
  const rBadMedia = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/media`, { method: 'POST', headers: { Authorization: adminBasic }, body: fdSvg }),
    ctx
  );
  assert.equal(rBadMedia.status, 400);

  const fdSpoofSvg = new FormData();
  fdSpoofSvg.set('file', new File(['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'], 'evil.png', { type: 'image/png' }));
  const rSpoofMedia = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/media`, { method: 'POST', headers: { Authorization: adminBasic }, body: fdSpoofSvg }),
    ctx
  );
  assert.equal(rSpoofMedia.status, 400, 'Spoofed SVG claiming image/png must be rejected by magic-byte check');

  // WP Media hides private (robots_noimageindex=1) media from unauthenticated callers AND other authors
  const privMediaIns = await ctx.db.run(
    "INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, robots_noimageindex, title) VALUES ('priv.png', 'priv.png', 'png', 'image/png', 'image', 10, ?, 1, 'SECRET_PRIVATE_IMG')",
    [admin.id]
  );
  const rAnonMedia = await handleRequest(new Request(`${origin}/wp-json/wp/v2/media`), ctx);
  assert.equal(rAnonMedia.status, 200);
  assert.ok(!(await rAnonMedia.text()).includes('SECRET_PRIVATE_IMG'), 'Private media must not leak to guests');

  const rAuthorMedia = await handleRequest(new Request(`${origin}/wp-json/wp/v2/media`, { headers: { Authorization: authorBasic } }), ctx);
  assert.equal(rAuthorMedia.status, 200);
  assert.ok(!(await rAuthorMedia.text()).includes('SECRET_PRIVATE_IMG'), 'Admin private media must not leak to another author');

  const rAuthorAttachPriv = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts`, {
      method: 'POST',
      headers: { Authorization: authorBasic, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Stolen Media', content: '<p>Hi</p>', featured_media: privMediaIns.lastRowId }),
    }),
    ctx
  );
  assert.equal(rAuthorAttachPriv.status, 403, 'Author must be blocked from attaching Admin private media');

  // Malformed inputs & non-existent FKs in WP Bridge must never return 500
  const rBadFm = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts/${wpDraft.id}`, {
      method: 'PATCH',
      headers: { Authorization: adminBasic, 'Content-Type': 'application/json' },
      body: JSON.stringify({ featured_media: 999999 }),
    }),
    ctx
  );
  assert.equal(rBadFm.status, 400);

  const rBadParent = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/categories`, {
      method: 'POST',
      headers: { Authorization: adminBasic, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Orphan', parent: 999999 }),
    }),
    ctx
  );
  assert.equal(rBadParent.status, 400);

  const rBadQuery = await handleRequest(new Request(`${origin}/wp-json/wp/v2/posts?per_page=abc&page=xyz`), ctx);
  assert.equal(rBadQuery.status, 200);

  const rNullToString = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts`, {
      method: 'POST',
      headers: { Authorization: adminBasic, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: { toString: null }, schema_data: { faq_text: { toString: null } } }),
    }),
    ctx
  );
  assert.equal(rNullToString.status, 400);

  // 4. Plugo Speed rejects SSRF localhost / metadata URLs
  for (const ssrfUrl of ['http://127.0.0.1:8080', 'http://169.254.169.254/latest']) {
    const fdSsrf = new FormData();
    fdSsrf.set('enabled', '1');
    fdSsrf.set('api_url', ssrfUrl);
    const rSsrf = await handleRequest(
      new Request(`${origin}/api/admin/connectors/plugospeed/save`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin }, body: fdSsrf }),
      ctx
    );
    assert.equal(rSsrf.status, 400, `Plugo Speed must block SSRF URL ${ssrfUrl}`);
  }
});

test('28. Lot 6B Security: Leads RBAC, Rate-Limit, Anti-CSV-Injection & ToC/Leads XSS Guards', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1 } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. Author cannot access /admin/leads, /api/admin/leads/*, or /api/v1/leads
  assert.equal((await handleRequest(new Request(`${origin}/admin/leads`, { headers: { Cookie: author1.cookie } }), ctx)).status, 403);
  assert.equal((await handleRequest(new Request(`${origin}/api/admin/leads/export.csv`, { headers: { Cookie: author1.cookie } }), ctx)).status, 403);
  assert.equal((await handleRequest(new Request(`${origin}/api/v1/leads`, { headers: { Authorization: `Bearer ${author1.token}` } }), ctx)).status, 403);

  // 2. CSV Formula Injection neutralization & XSS escaping
  const rLeadFormula = await handleRequest(
    new Request(`${origin}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.80' },
      body: JSON.stringify({
        name: '=CMD("calc")',
        email: 'csv@example.com',
        subject: '+1+1',
        message: '<script>alert(1)</script> Hello',
      }),
    }),
    ctx
  );
  assert.equal(rLeadFormula.status, 201);

  const rCsv = await handleRequest(new Request(`${origin}/api/admin/leads/export.csv`, { headers: { Cookie: admin.cookie } }), ctx);
  assert.equal(rCsv.status, 200);
  const csvText = await rCsv.text();
  assert.ok(csvText.includes(`"'=CMD(""calc"")"`), 'CSV export must neutralize = formula injection');
  assert.ok(csvText.includes(`"'+1+1"`), 'CSV export must neutralize + formula injection');

  // Float limit on /api/v1/leads and oversized payload on /api/leads must not 500 or 200
  const rFloat = await handleRequest(new Request(`${origin}/api/v1/leads?limit=10.5`, { headers: { Authorization: `Bearer ${admin.token}` } }), ctx);
  assert.equal(rFloat.status, 200);
  const rHuge = await handleRequest(
    new Request(`${origin}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.82' },
      body: JSON.stringify({ email: 'big@example.com', message: 'A'.repeat(40000) }),
    }),
    ctx
  );
  assert.equal(rHuge.status, 413, 'Oversized lead payload must return 413');

  const rInboxHtml = await (await handleRequest(new Request(`${origin}/admin/leads`, { headers: { Cookie: admin.cookie } }), ctx)).text();
  assert.ok(!rInboxHtml.includes('<script>alert(1)</script>'), 'Leads inbox must escape HTML in message');

  // 3. Rate limit on /api/leads (6th submission from same IP returns 429)
  let lastSt = 0;
  for (let i = 0; i < 6; i++) {
    const r = await handleRequest(
      new Request(`${origin}/api/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.81', 'X-Forwarded-For': `1.2.3.${i}` },
        body: JSON.stringify({ email: `u${i}@example.com`, message: 'Hello world' }),
      }),
      ctx
    );
    lastSt = r.status;
  }
  assert.equal(lastSt, 429, 'Public leads endpoint must rate limit after 5 requests per 10m');
});

test('29. Deep Audit Security Fixes: Login CSRF, API v1 Upload MIME & {toString:null} / FK 400 Guards', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. Login CSRF blocked on cross-origin POST /admin/login
  const fdLogin = new FormData();
  fdLogin.set('username', 'rootadmin');
  fdLogin.set('password', 'StrongPass!2026');
  const rLoginCsrf = await handleRequest(
    new Request(`${origin}/admin/login`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: fdLogin,
    }),
    ctx
  );
  assert.equal(rLoginCsrf.status, 403, 'Cross-origin POST /admin/login must be blocked');

  // 2. API v1 categories blocks non-existent parent_id & { toString: null } with 400 (never 500)
  const rBadCatParent = await handleRequest(
    new Request(`${origin}/api/v1/categories`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Orphan', parent_id: 999999 }),
    }),
    ctx
  );
  assert.equal(rBadCatParent.status, 400);

  const rNullName = await handleRequest(
    new Request(`${origin}/api/v1/categories`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: { toString: null } }),
    }),
    ctx
  );
  assert.equal(rNullName.status, 400);

  // 3. API v1 media rejects dangerous SVG/HTML uploads
  const fdSvg = new FormData();
  fdSvg.set('file', new File(['<svg onload="alert(1)"></svg>'], 'evil.svg', { type: 'image/svg+xml' }));
  const rApiSvg = await handleRequest(
    new Request(`${origin}/api/v1/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}` },
      body: fdSvg,
    }),
    ctx
  );
  assert.equal(rApiSvg.status, 400, 'POST /api/v1/media must reject SVG upload');
});


test('30. 20-Agent Deep Security Hardening: Strong Passwords, Private Collections, WP .rendered XSS, Canonical /media, Strict Login Path & Proxy IP', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';
  const { validatePasswordStrength } = await import('../src/core/auth.js');
  const { getClientIp } = await import('../src/core/security.js');

  // 1. Strong password policy: 8+ chars, upper, lower, digit, symbol
  assert.equal(validatePasswordStrength('short1!A').ok, true);
  assert.equal(validatePasswordStrength('alllower1!').ok, false);
  assert.equal(validatePasswordStrength('ALLUPPER1!').ok, false);
  assert.equal(validatePasswordStrength('NoDigitsHere!').ok, false);
  assert.equal(validatePasswordStrength('NoSymbol2026').ok, false);
  assert.equal(validatePasswordStrength('A1!a').ok, false);

  const fdWeak = new FormData();
  fdWeak.set('username', 'weakuser');
  fdWeak.set('email', 'weak@vyplo.test');
  fdWeak.set('password', 'password123');
  const rWeak = await handleRequest(
    new Request(`${origin}/api/admin/users/create`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: fdWeak,
    }),
    ctx
  );
  assert.equal(rWeak.status, 400, 'Weak password without uppercase+symbol must be rejected');

  // 2. Private collection (public_archive = 0) cannot be read unauthenticated via /api/v1/collections*
  await ctx.db.run(
    "INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive) VALUES ('internal-notes', 'Internal Notes', 'Note', '', '[]', 0)"
  );
  const ctRow = await ctx.db.first("SELECT id FROM content_types WHERE slug = 'internal-notes'");
  await ctx.db.run(
    "INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id) VALUES (?, 'secret-note', 'Top Secret', 'published', '{}', ?)",
    [ctRow.id, admin.id]
  );
  const rPubCols = await handleRequest(new Request(`${origin}/api/v1/collections`), ctx);
  const pubCols = await rPubCols.json();
  assert.ok(!pubCols.data.some((c) => c.slug === 'internal-notes'), 'Private collection must not appear in public /api/v1/collections');
  const rPubColList = await handleRequest(new Request(`${origin}/api/v1/collections/internal-notes`), ctx);
  assert.equal(rPubColList.status, 404, 'Private collection list must return 404 to unauthenticated callers');
  const rAuthColList = await handleRequest(
    new Request(`${origin}/api/v1/collections/internal-notes`, { headers: { Authorization: `Bearer ${admin.token}` } }),
    ctx
  );
  assert.equal(rAuthColList.status, 200, 'Admin Bearer token can read private collection');

  // 3. WP REST .rendered escapes HTML in title/excerpt & Basic Auth rejects empty username
  const rWpEmptyUser = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/users/me`, {
      headers: { Authorization: `Basic ${btoa(`:${admin.token}`)}` },
    }),
    ctx
  );
  assert.equal(rWpEmptyUser.status, 401, 'WP Basic Auth must reject empty username');

  const rWpCreate = await handleRequest(
    new Request(`${origin}/wp-json/wp/v2/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '<img src=x onerror=alert(1)>', content: '<p>Safe</p><script>alert(1)</script>', excerpt: '<b>x</b>', status: 'publish' }),
    }),
    ctx
  );
  assert.equal(rWpCreate.status, 201);
  const wpPost = await rWpCreate.json();
  assert.ok(!wpPost.title.rendered.includes('<img'), 'WP title.rendered must escape raw HTML');
  assert.ok(!wpPost.excerpt.rendered.includes('<b>'), 'WP excerpt.rendered must escape raw HTML');
  assert.ok(!wpPost.content.rendered.includes('<script'), 'WP content.rendered must sanitize scripts');

  // 4. MCP rejects object lang parameter (no node:sqlite bind shift) & redacts admin_login_path
  const rMcpObj = await handleRequest(
    new Request(`${origin}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'vyplo_list_posts', arguments: { lang: { bad: 1 } } } }),
    }),
    ctx
  );
  assert.equal(rMcpObj.status, 200);
  const rMcpSet = await handleRequest(
    new Request(`${origin}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'vyplo_get_settings', arguments: {} } }),
    }),
    ctx
  );
  const mcpSetBody = await rMcpSet.json();
  const parsedSet = JSON.parse(mcpSetBody.result.content[0].text);
  assert.equal(parsedSet.site_config.admin_login_path, undefined, 'MCP vyplo_get_settings must redact admin_login_path');

  // 5. Canonical /media/ rejects trailing-slash .meta.json/, encoded backslash %5c, and // differentials
  const rMetaSlash = await handleRequest(new Request(`${origin}/media/test.png.meta.json/`), ctx);
  assert.equal(rMetaSlash.status, 400);
  const rBackslash = await handleRequest(new Request(`${origin}/media/2026-12%5ctest.png`), ctx);
  assert.equal(rBackslash.status, 400);
  const rDoubleSlash = await handleRequest(new Request(`${origin}/media/2026-12//test.png`), ctx);
  assert.equal(rDoubleSlash.status, 400);

  // 6. Strict admin_login_path rejects / and /admin/settings
  for (const badPath of ['/', '/admin/settings', '/api/login', '/en']) {
    const fdSec = new FormData();
    fdSec.set('tab', 'security');
    fdSec.set('admin_login_path', badPath);
    const rBadLp = await handleRequest(
      new Request(`${origin}/api/admin/settings/save`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin },
        body: fdSec,
      }),
      ctx
    );
    assert.equal(rBadLp.status, 400, `admin_login_path=${badPath} must be rejected`);
  }

  // 7. sanitizeHtml blocks rel="opener" & reserved UI IDs
  const cleanLink = sanitizeHtml('<a href="https://example.com" target="_blank" rel="opener">Go</a><div id="comment-form">x</div>');
  assert.ok(!/\bopener\b/.test(cleanLink) && cleanLink.includes('noopener') && cleanLink.includes('noreferrer'));
  assert.ok(!cleanLink.includes('id="comment-form"'));

  // 8. Node TRUST_PROXY=1 ignores spoofed CF-Connecting-IP and reads rightmost XFF hop
  const reqSpoof = new Request(`${origin}/en/`, {
    headers: {
      'CF-Connecting-IP': '1.1.1.1',
      'X-Forwarded-For': '9.9.9.9, 198.51.100.42',
      'X-Vyplo-Remote-Addr': '127.0.0.1',
    },
  });
  const detectedIp = getClientIp(reqSpoof, { platform: 'node', env: { TRUST_PROXY: '1' } });
  assert.equal(detectedIp, '198.51.100.42', 'Node TRUST_PROXY=1 must ignore CF-Connecting-IP and use rightmost XFF hop');
});

test('31. Lot 7A–7D Security: Audit Log RBAC/CSV/Secret-Redaction, Edit Lock IDOR, Private Collection Types/Expand Isolation & Ghost/MD XSS Sanitization', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, author1, author2 } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // 1. RBAC gates on Audit Log, Analytics, Git Schema Push, Ghost/MD importers
  assert.equal((await handleRequest(new Request(`${origin}/admin/audit-log`, { headers: { Cookie: author1.cookie } }), ctx)).status, 403);
  assert.equal((await handleRequest(new Request(`${origin}/api/admin/audit-log/export.csv`, { headers: { Cookie: author1.cookie } }), ctx)).status, 403);
  assert.equal((await handleRequest(new Request(`${origin}/admin/analytics`, { headers: { Cookie: author1.cookie } }), ctx)).status, 403);
  assert.equal(
    (await handleRequest(
      new Request(`${origin}/api/v1/schema`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${author1.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ collections: [] }),
      }),
      ctx
    )).status,
    403
  );

  // 2. Edit Lock IDOR & Review approve_publish RBAC
  const rP1 = await handleRequest(
    new Request(`${origin}/api/v1/posts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${author1.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Author1 Secret Draft', slug: 'a1-secret-draft', status: 'draft', body_html: '<p>Secret</p>' }),
    }),
    ctx
  );
  const p1Id = (await rP1.json()).id;

  const rIdorLock = await handleRequest(
    new Request(`${origin}/api/admin/content/lock`, {
      method: 'POST',
      headers: { Cookie: author2.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: p1Id, force: true }),
    }),
    ctx
  );
  assert.equal(rIdorLock.status, 403, 'Author2 cannot lock Author1 post');

  const rAuthorApprove = await handleRequest(
    new Request(`${origin}/api/admin/content/review`, {
      method: 'POST',
      headers: { Cookie: author1.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: p1Id, action: 'approve_publish' }),
    }),
    ctx
  );
  assert.equal(rAuthorApprove.status, 403, 'Author cannot self-approve via approve_publish');

  // 3. Audit Log redacts secret keys & neutralizes CSV formula injection
  const { logAuditEvent, formatAuditLogsCsv } = await import('../src/core/governance.js');
  await logAuditEvent(ctx, {
    actor: { id: admin.id, username: '=CMD|calc!A0' },
    action: 'test.redaction',
    resourceType: 'secret',
    resourceId: '1',
    details: { api_key: 'sk-super-secret', password: 'Password!123', safe_note: 'ok' },
  });
  const savedLog = await ctx.db.first("SELECT * FROM audit_logs WHERE action = 'test.redaction' ORDER BY id DESC LIMIT 1");
  assert.ok(!savedLog.details_json.includes('sk-super-secret') && !savedLog.details_json.includes('Password!123'));
  const csv = formatAuditLogsCsv([savedLog]);
  assert.ok(csv.includes("\"'=CMD|calc!A0\""), 'CSV export must neutralize leading = formula injection');

  // 4. Private collection excluded from anonymous types.d.ts & ?expand=1 never leaks draft posts or emails
  await handleRequest(
    new Request(`${origin}/api/v1/schema`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        collections: [
          { slug: 'internal-vault', name: 'Vault', public_archive: false, fields: [{ key: 'note', label: 'Note', type: 'text' }] },
          {
            slug: 'public-links',
            name: 'Links',
            public_archive: true,
            fields: [
              { key: 'post_ref', label: 'Post', type: 'relation', relation_target: 'posts' },
              { key: 'user_ref', label: 'User', type: 'relation', relation_target: 'users' },
            ],
          },
        ],
      }),
    }),
    ctx
  );
  const anonDts = await (await handleRequest(new Request(`${origin}/api/v1/types.d.ts`), ctx)).text();
  assert.ok(!anonDts.includes('InternalVault'), 'Anonymous types.d.ts must hide private collections');

  await handleRequest(
    new Request(`${origin}/api/v1/collections/public-links`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Ref Check',
        slug: 'ref-check',
        status: 'published',
        data: { post_ref: p1Id, user_ref: admin.id },
      }),
    }),
    ctx
  );
  const anonExp = (await (await handleRequest(new Request(`${origin}/api/v1/collections/public-links/ref-check?expand=1`), ctx)).json()).data;
  assert.equal(anonExp.expanded.post_ref, null, 'Anonymous ?expand=1 must NEVER resolve draft posts');
  assert.equal(anonExp.expanded.user_ref?.email, undefined, 'Anonymous ?expand=1 must NEVER expose user email');

  // 5. Ghost & Markdown importers strip XSS payloads
  const fdMdXss = new FormData();
  fdMdXss.set('lang', 'en');
  fdMdXss.set('markdown_text', '---\ntitle: XSS Test\nslug: xss-md-test\nstatus: published\n---\n\n[Click](javascript:alert(1)) <script>alert(1)</script><img src=x onerror=alert(1)>');
  const rMdXss = await handleRequest(
    new Request(`${origin}/api/admin/import/markdown`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' }, body: fdMdXss }),
    ctx
  );
  assert.equal(rMdXss.status, 200);
  const mdPost = await (await handleRequest(new Request(`${origin}/api/v1/posts/xss-md-test?lang=en`), ctx)).json();
  assert.ok(!/<script|<img\b[^>]*onerror=|href=["']?javascript:/i.test(mdPost.data.body_html), 'Markdown importer must never emit executable scripts, img onerror, or javascript: links');

  const ghostXssJson = JSON.stringify({
    db: [{ data: { posts: [{ title: 'Ghost XSS', slug: 'ghost-xss-test', status: 'published', html: '<p>Safe</p><script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:alert(1)">bad</a>' }] } }],
  });
  const fdGhostXss = new FormData();
  fdGhostXss.set('lang', 'en');
  fdGhostXss.set('ghost', new File([ghostXssJson], 'xss.json', { type: 'application/json' }));
  const rGhostXss = await handleRequest(
    new Request(`${origin}/api/admin/import/ghost`, { method: 'POST', headers: { Cookie: admin.cookie, Origin: origin, Accept: 'application/json' }, body: fdGhostXss }),
    ctx
  );
  assert.equal(rGhostXss.status, 200);
  const ghostPost = await (await handleRequest(new Request(`${origin}/api/v1/posts/ghost-xss-test?lang=en`), ctx)).json();
  assert.ok(!/<script|onerror=|javascript:/i.test(ghostPost.data.body_html), 'Ghost importer must completely strip script, onerror, and javascript: XSS');
});

test('32. Lot 8A–8F Security: Custom JSON-LD XSS/Proto, Form Builder, Edge Header CRLF, SSRF, DEMO_MODE Sandbox, RBAC/CSRF & Input Hardening', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, editor, author1, subscriber } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  const { buildEntryJsonLd, normalizeSchemaPayload, safeSerializeJsonLd } = await import('../src/core/schema.js');
  const { renderFormEmailTemplate, sanitizeRedirectUrl } = await import('../src/core/forms.js');
  const { applyEdgeHeaders, pingIndexNow, saveSeoProConfig } = await import('../src/core/seo-pro.js');
  const { savePlugoSpeedConfig } = await import('../src/core/plugo-speed.js');
  const { encryptSecret } = await import('../src/core/auth-security.js');
  const { getWhatsNewFeed } = await import('../src/core/whats-new.js');

  // 1. Custom JSON-LD XSS & Prototype Pollution
  const maliciousCustomJson =
    '{"@context":"https://schema.org","@type":"Organization","name":"</script><script>alert(1)</script>","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}';
  const normalizedSchema = normalizeSchemaPayload('Custom', { custom_json: maliciousCustomJson });
  assert.equal(normalizedSchema.schema_type, 'Custom');
  assert.ok(
    !normalizedSchema.schema_data.custom_json.includes('</script>') &&
      !normalizedSchema.schema_data.custom_json.includes('<script>') &&
      normalizedSchema.schema_data.custom_json.includes('\\u003c/script>'),
    'normalizeSchemaPayload must escape < in Custom JSON-LD'
  );
  assert.equal(({}).polluted, undefined, 'Custom JSON-LD __proto__ must not pollute Object.prototype');
  assert.equal(({}).polluted2, undefined, 'Custom JSON-LD constructor.prototype must not pollute Object.prototype');

  const builtJsonLd = buildEntryJsonLd(
    {
      schema_type: 'Custom',
      schema_data_json: JSON.stringify({ custom_json: maliciousCustomJson }),
      slug: 'custom-jsonld-test',
      title: 'Custom JSON-LD Test',
    },
    { siteUrl: origin, siteName: 'Vyplo', lang: 'en' }
  );
  assert.ok(builtJsonLd && builtJsonLd['@type'] === 'Organization', 'Valid Custom JSON-LD must build cleanly');
  assert.equal(Object.prototype.hasOwnProperty.call(builtJsonLd, '__proto__'), false, '__proto__ key must be stripped');
  assert.equal(Object.prototype.hasOwnProperty.call(builtJsonLd, 'constructor'), false, 'constructor key must be stripped');
  assert.equal(({}).polluted, undefined, 'buildEntryJsonLd must not pollute Object.prototype');
  assert.equal(({}).polluted2, undefined, 'buildEntryJsonLd must not pollute Object.prototype via constructor');

  const serializedJsonLd = safeSerializeJsonLd(builtJsonLd);
  assert.ok(!serializedJsonLd.includes('</script>') && serializedJsonLd.includes('\\u003c/script>'), 'safeSerializeJsonLd must escape < safely');

  const renderedDocRes = renderHtmlDocument({
    lang: 'en',
    title: 'JSON-LD XSS Check',
    canonicalUrl: `${origin}/en/custom-jsonld-test`,
    jsonLd: builtJsonLd,
    bodyHtml: '<p>Body</p>',
  });
  const renderedDocHtml = await renderedDocRes.text();
  assert.ok(
    !renderedDocHtml.includes('</script><script>alert(1)</script>'),
    'Rendered HTML JSON-LD script block must never allow </script> breakout'
  );
  assert.ok(renderedDocHtml.includes('\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e'), 'Rendered JSON-LD must contain escaped \\u003c / \\u003e sequences');

  // 2. Visual Form Builder Security
  const rFormCreate = await handleRequest(
    new Request(`${origin}/api/admin/forms/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Security Contact',
        slug: 'sec-contact',
        fields: [
          { name: 'name', label: 'Name', type: 'text', required: true },
          { name: 'email', label: 'Email', type: 'email', required: true },
          { name: 'message', label: 'Message', type: 'textarea', required: true },
        ],
        confirmation_type: 'message',
        confirmation_message: 'Thanks!',
        email_rules: [
          {
            to: 'secret-ops-inbox@vyplo.test',
            reply_to: '{{email}}',
            subject: 'New lead from {{name}}',
            message: '{{*table}}',
          },
        ],
        is_active: true,
      }),
    }),
    ctx
  );
  assert.equal(rFormCreate.status, 200);
  const createdFormId = (await rFormCreate.json()).form.id;

  // 2a. Public GET /api/forms/:slug NEVER leaks email_rules or admin recipient email addresses
  const rPubForm = await handleRequest(new Request(`${origin}/api/forms/sec-contact`), ctx);
  assert.equal(rPubForm.status, 200);
  const pubFormText = await rPubForm.text();
  const pubFormJson = JSON.parse(pubFormText);
  assert.equal(pubFormJson.form.email_rules, undefined, 'Public form spec must never expose email_rules');
  assert.equal(pubFormJson.form.email_rules_json, undefined, 'Public form spec must never expose email_rules_json');
  assert.ok(!pubFormText.includes('secret-ops-inbox@vyplo.test'), 'Public form spec must never leak admin recipient email addresses');

  // 2b. POST /api/forms/:slug/submit with honeypot field filled silently drops without storing in leads
  resetRateLimit('forms:203.0.113.88');
  const rHpSubmit = await handleRequest(
    new Request(`${origin}/api/forms/sec-contact/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.88' },
      body: JSON.stringify({
        name: 'Spam Bot',
        email: 'bot@spam.example',
        message: 'Buy cheap things now',
        _gotcha: 'filled-by-bot',
      }),
    }),
    ctx
  );
  assert.equal(rHpSubmit.status, 201, 'Honeypot submission should silently return 201');
  const hpBody = await rHpSubmit.json();
  assert.equal(hpBody.id, 0, 'Honeypot submission must return synthetic id=0');
  const leadsAfterHp = await ctx.db.first("SELECT COUNT(*) AS c FROM leads WHERE form_name = 'sec-contact'");
  assert.equal(Number(leadsAfterHp?.c || 0), 0, 'Honeypot submission must NOT be persisted in leads table');

  // 2c. javascript:alert(1) in confirmation_redirect is rejected/sanitized
  assert.equal(sanitizeRedirectUrl('javascript:alert(1)'), '', 'sanitizeRedirectUrl must block javascript: scheme');
  assert.equal(sanitizeRedirectUrl('//evil.example/phish'), '', 'sanitizeRedirectUrl must block protocol-relative redirects');
  const rBadRedirForm = await handleRequest(
    new Request(`${origin}/api/admin/forms/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'XSS Redirect Form',
        slug: 'xss-redir-form',
        fields: [{ name: 'email', label: 'Email', type: 'email', required: true }],
        confirmation_type: 'redirect',
        confirmation_redirect: 'javascript:alert(1)',
      }),
    }),
    ctx
  );
  assert.equal(rBadRedirForm.status, 400, 'Saving redirect form with javascript: confirmation_redirect must return 400');

  const rSanitizedRedirForm = await handleRequest(
    new Request(`${origin}/api/admin/forms/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: createdFormId,
        title: 'Security Contact',
        slug: 'sec-contact',
        fields: [{ name: 'email', label: 'Email', type: 'email', required: true }],
        confirmation_type: 'message',
        confirmation_redirect: 'javascript:alert(1)',
      }),
    }),
    ctx
  );
  assert.equal(rSanitizedRedirForm.status, 200);
  const sanFormData = await rSanitizedRedirForm.json();
  assert.equal(sanFormData.form.confirmation_redirect, '', 'Non-redirect form must still sanitize javascript: confirmation_redirect to empty string');

  // 2d. renderFormEmailTemplate escapes HTML in {{*table}} and strips CRLF in subject/headers
  const renderedTable = renderFormEmailTemplate(
    'Submission details:\n{{*table}}',
    {
      name: '<img src=x onerror=alert(1)>',
      notes: '<script>alert("xss")</script>',
    },
    { html: true }
  );
  assert.ok(!/<script\b|<img\b/i.test(renderedTable), 'renderFormEmailTemplate {{*table}} must escape injected HTML tags');
  assert.ok(
    renderedTable.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;') &&
      renderedTable.includes('&lt;img src=x onerror=alert(1)&gt;'),
    'renderFormEmailTemplate {{*table}} must HTML-escape field values'
  );

  const renderedHeader = renderFormEmailTemplate(
    'New Lead: {{name}}',
    { name: 'Mallory\r\nBcc: victim@evil.example\nX-Evil: 1' },
    { html: false, stripCrlf: true }
  );
  assert.ok(!/[\r\n]/.test(renderedHeader), 'renderFormEmailTemplate with stripCrlf must strip CR/LF to block email header injection');

  // 3. Edge HTTP Headers CRLF Injection
  const savedEdgeCfg = await saveSeoProConfig(ctx, {
    modules: { edge_headers: true },
    edge_headers: {
      html_cache_control: 'public, max-age=60\r\nSet-Cookie: pwned=1',
      referrer_policy: 'no-referrer\r\nSet-Cookie: pwned=1',
      permissions_policy: 'camera=()\r\nSet-Cookie: pwned=1',
      x_robots_rules: [
        { prefix: '/private\r\nX-Injected: yes', value: 'noindex\r\nSet-Cookie: pwned=1' },
      ],
    },
  });
  for (const val of [
    savedEdgeCfg.edge_headers.html_cache_control,
    savedEdgeCfg.edge_headers.referrer_policy,
    savedEdgeCfg.edge_headers.permissions_policy,
    savedEdgeCfg.edge_headers.x_robots_rules[0]?.prefix || '',
    savedEdgeCfg.edge_headers.x_robots_rules[0]?.value || '',
  ]) {
    assert.ok(!/[\r\n]|set-cookie|pwned|x-injected/i.test(val), `saveSeoProConfig must strip CRLF injection (got "${val}")`);
  }

  // Also test applyEdgeHeaders directly against raw untrusted config (defense in depth)
  const rawCrlfHeaders = new Headers();
  applyEdgeHeaders(rawCrlfHeaders, '/private/secret', {
    modules: { edge_headers: true },
    edge_headers: {
      html_cache_control: 'public, max-age=60\r\nSet-Cookie: pwned=1',
      referrer_policy: 'strict-origin\r\nSet-Cookie: pwned=1',
      permissions_policy: 'camera=()\r\nSet-Cookie: pwned=1',
      x_robots_rules: [{ prefix: '/private', value: 'noindex\r\nSet-Cookie: pwned=1' }],
    },
  });
  assert.equal(rawCrlfHeaders.get('Set-Cookie'), null, 'applyEdgeHeaders must never inject Set-Cookie');
  for (const hName of ['Cache-Control', 'Referrer-Policy', 'Permissions-Policy', 'X-Robots-Tag']) {
    const hVal = rawCrlfHeaders.get(hName) || '';
    assert.ok(!/[\r\n]|set-cookie|pwned/i.test(hVal), `applyEdgeHeaders ${hName} must strip CRLF payloads (got "${hVal}")`);
  }

  // 4. SSRF Defenses (IndexNow / What's New / PlugoSPEED)
  const ssrfUrls = ['http://127.0.0.1', 'http://169.254.169.254', 'http://10.0.0.5', 'https://127.0.0.1', 'https://169.254.169.254', 'https://10.0.0.5'];
  for (const badApiUrl of ssrfUrls) {
    await assert.rejects(
      () => savePlugoSpeedConfig(ctx, { enabled: true, api_url: badApiUrl, license_key: 'ps_live_test_123' }),
      /HTTPS|private|loopback|local|link-local|blocked|forbidden|not allowed|unsafe/i,
      `savePlugoSpeedConfig must reject SSRF API URL: ${badApiUrl}`
    );
  }

  // Defense-in-depth: even if DB plugo_speed_config is tampered with private/loopback/metadata URLs,
  // validate / preload / score endpoints MUST reject them via safeFetchExternal without making outbound requests.
  const encKey = await encryptSecret('ps_live_secret_key', ctx.secrets.sessionSecret, {
    purpose: 'plugo-speed',
    aad: 'setting:plugo_speed:license_key',
  });
  for (const badApiUrl of ['http://127.0.0.1', 'http://169.254.169.254', 'http://10.0.0.5']) {
    await setSetting(ctx, 'plugo_speed_config', {
      enabled: true,
      api_url: badApiUrl,
      license_key_enc: encKey,
      webp_on_upload: true,
      purge_on_publish: true,
    });
    const rVal = await handleRequest(
      new Request(`${origin}/api/admin/plugospeed/validate`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin },
      }),
      ctx
    );
    assert.equal(rVal.status, 400, `PlugoSPEED validate must reject SSRF URL ${badApiUrl}`);
    assert.equal((await rVal.json()).ok, false);

    const rPre = await handleRequest(
      new Request(`${origin}/api/admin/plugospeed/preload`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sitemap_url: `${origin}/sitemap.xml` }),
      }),
      ctx
    );
    assert.equal(rPre.status, 400, `PlugoSPEED preload must reject SSRF URL ${badApiUrl}`);
    assert.equal((await rPre.json()).ok, false);

    const rScore = await handleRequest(
      new Request(`${origin}/api/admin/plugospeed/score?strategy=mobile`, {
        headers: { Cookie: admin.cookie },
      }),
      ctx
    );
    assert.equal(rScore.status, 400, `PlugoSPEED score must reject SSRF URL ${badApiUrl}`);
    assert.equal((await rScore.json()).ok, false);
  }

  // IndexNow skips non-http(s) and off-origin/private-IP URLs safely without outbound fetch
  await saveSeoProConfig(ctx, { indexnow_enabled: true });
  const indexNowRes = await pingIndexNow(ctx, [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'gopher://127.0.0.1:80/x',
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
  ]);
  assert.equal(indexNowRes.ok, false);
  assert.equal(indexNowRes.skipped, true, 'IndexNow ping must skip non-http(s) and private-IP/off-origin URLs safely');

  // What's New offline embedded feed remains safe & never exposes non-HTTPS docs URLs
  const whatsNew = await getWhatsNewFeed(ctx, { allowRemote: false });
  assert.equal(whatsNew.source, 'embedded');
  assert.ok(whatsNew.items.every((it) => !it.docsUrl || it.docsUrl.startsWith('https://')));

  // 5. DEMO_MODE Sandbox Enforcement
  const demoCtx = { ...ctx, env: { ...(ctx.env || {}), DEMO_MODE: '1' } };
  const adminPwBefore = (await ctx.db.first('SELECT password_hash FROM users WHERE id = ?', [admin.id])).password_hash;
  const tokCountBefore = Number((await ctx.db.first('SELECT COUNT(*) AS c FROM api_tokens')).c || 0);
  const siteCfgBefore = JSON.parse((await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'")).value_json);

  const rDemoDelUser = await handleRequest(
    new Request(`${origin}/api/admin/users/delete`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: subscriber.id }),
    }),
    demoCtx
  );
  assert.equal(rDemoDelUser.status, 403, 'DEMO_MODE must block POST /api/admin/users/delete with 403');
  assert.ok(await ctx.db.first('SELECT id FROM users WHERE id = ?', [subscriber.id]), 'Subscriber must not be deleted in DEMO_MODE');

  const fdDemoTok = new FormData();
  fdDemoTok.set('name', 'Blocked Demo Token');
  const rDemoTok = await handleRequest(
    new Request(`${origin}/api/admin/tokens/create`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: fdDemoTok,
    }),
    demoCtx
  );
  assert.equal(rDemoTok.status, 403, 'DEMO_MODE must block POST /api/admin/tokens/create with 403');
  assert.equal(Number((await ctx.db.first('SELECT COUNT(*) AS c FROM api_tokens')).c || 0), tokCountBefore, 'No API token may be created in DEMO_MODE');

  const fdDemoSec = new FormData();
  fdDemoSec.set('tab', 'security');
  fdDemoSec.set('admin_login_path', '/hijacked-demo-gate');
  const rDemoSec = await handleRequest(
    new Request(`${origin}/api/admin/settings/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: fdDemoSec,
    }),
    demoCtx
  );
  assert.equal(rDemoSec.status, 403, 'DEMO_MODE must block POST /api/admin/settings/save with tab=security with 403');
  const siteCfgAfter = JSON.parse((await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'")).value_json);
  assert.equal(siteCfgAfter.admin_login_path, siteCfgBefore.admin_login_path, 'DEMO_MODE must not modify admin_login_path');

  const fdDemoPw = new FormData();
  fdDemoPw.set('display_name', 'rootadmin');
  fdDemoPw.set('current_password', 'StrongPass!2026');
  fdDemoPw.set('new_password', 'ChangedInDemo!2026');
  const rDemoPw = await handleRequest(
    new Request(`${origin}/api/admin/profile/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: fdDemoPw,
    }),
    demoCtx
  );
  assert.equal(rDemoPw.status, 403, 'DEMO_MODE must block password change in POST /api/admin/profile/save with 403');
  const adminPwAfter = (await ctx.db.first('SELECT password_hash FROM users WHERE id = ?', [admin.id])).password_hash;
  assert.equal(adminPwAfter, adminPwBefore, 'DEMO_MODE must not modify password_hash in DB');

  // 6. Strict RBAC & CSRF on Lot 8 Endpoints
  const adminOnlyLot8Posts = [
    '/api/admin/seo/pro',
    '/api/admin/seo/robots',
    '/api/admin/forms/delete',
    '/api/admin/plugospeed/validate',
    '/api/admin/plugospeed/preload',
  ];
  for (const ep of adminOnlyLot8Posts) {
    for (const [roleName, actor] of [['subscriber', subscriber], ['author', author1]]) {
      const rRbac = await handleRequest(
        new Request(`${origin}${ep}`, {
          method: 'POST',
          headers: { Cookie: actor.cookie, Origin: origin, 'Content-Type': 'application/json' },
          body: '{}',
        }),
        ctx
      );
      assert.equal(rRbac.status, 403, `${roleName} must get 403 on admin-only endpoint ${ep}`);
    }
  }

  // Subscriber blocked (403) from editor+ endpoints
  const editorPlusLot8 = [
    { method: 'GET', path: '/admin/seo' },
    { method: 'POST', path: '/api/admin/forms/save' },
    { method: 'POST', path: '/api/admin/media/focal' },
    { method: 'POST', path: '/api/admin/seo/test-robots' },
    { method: 'GET', path: '/api/admin/seo/check-keyword?keyword=vyplo' },
  ];
  for (const ep of editorPlusLot8) {
    const rSub = await handleRequest(
      new Request(`${origin}${ep.path}`, {
        method: ep.method,
        headers: {
          Cookie: subscriber.cookie,
          ...(ep.method === 'POST' ? { Origin: origin, 'Content-Type': 'application/json' } : {}),
        },
        ...(ep.method === 'POST' ? { body: '{}' } : {}),
      }),
      ctx
    );
    assert.equal(rSub.status, 403, `Subscriber must get 403 on editor+ endpoint ${ep.method} ${ep.path}`);
  }
  // Sanity check: editor can reach GET /api/admin/seo/check-keyword (200)
  const rEdCheckKw = await handleRequest(
    new Request(`${origin}/api/admin/seo/check-keyword?keyword=vyplo`, { headers: { Cookie: editor.cookie } }),
    ctx
  );
  assert.equal(rEdCheckKw.status, 200, 'Editor should be allowed on /api/admin/seo/check-keyword');

  // Cross-origin & missing-Origin CSRF protection on /api/admin/seo/pro and /api/admin/forms/save
  for (const ep of ['/api/admin/seo/pro', '/api/admin/forms/save']) {
    const rEvilOrigin = await handleRequest(
      new Request(`${origin}${ep}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: '{}',
      }),
      ctx
    );
    assert.equal(rEvilOrigin.status, 403, `Cross-origin POST to ${ep} must return 403`);

    const rNoOrigin = await handleRequest(
      new Request(`${origin}${ep}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      ctx
    );
    assert.equal(rNoOrigin.status, 403, `Missing-Origin POST to ${ep} must return 403`);
  }

  // 7. Input Hardening (Media Folder Traversal, Focal Clamping, Profile Website XSS)
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const fdUp = new FormData();
  fdUp.append('file', new File([pngBytes], 'lot8-focal.png', { type: 'image/png' }));
  const rUp = await handleRequest(
    new Request(`${origin}/api/admin/media/upload`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: fdUp,
    }),
    ctx
  );
  assert.equal(rUp.status, 200);
  const mediaId = (await rUp.json()).id;

  // 7a. Media folder traversal strips '..' cleanly
  const rFolderTrav = await handleRequest(
    new Request(`${origin}/api/admin/media/meta`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: mediaId, folder: '../../etc/passwd' }),
    }),
    ctx
  );
  assert.equal(rFolderTrav.status, 200);
  const travBody = await rFolderTrav.json();
  assert.ok(!travBody.folder.includes('..') && !travBody.folder.startsWith('/') && !travBody.folder.includes('\\'), 'Media folder must strip .. traversal cleanly');
  const mediaRowAfterTrav = await ctx.db.first('SELECT folder FROM media WHERE id = ?', [mediaId]);
  assert.ok(!mediaRowAfterTrav.folder.includes('..'), 'Persisted media folder must never contain ..');

  // 7b. Focal coordinates strictly clamped to [0, 100] and NaN rejected
  const rFocalClamp = await handleRequest(
    new Request(`${origin}/api/admin/media/focal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: mediaId, focal_x: 9999, focal_y: -50 }),
    }),
    ctx
  );
  assert.equal(rFocalClamp.status, 200);
  const focalBody = await rFocalClamp.json();
  assert.equal(focalBody.focal_x, 100, 'focal_x=9999 must clamp strictly to 100');
  assert.equal(focalBody.focal_y, 0, 'focal_y=-50 must clamp strictly to 0');

  const rFocalNan = await handleRequest(
    new Request(`${origin}/api/admin/media/focal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: mediaId, focal_x: 'NaN', focal_y: 'abc' }),
    }),
    ctx
  );
  assert.equal(rFocalNan.status, 400, 'Non-numeric / NaN focal coordinates must be rejected with 400');
  const mediaRowFocal = await ctx.db.first('SELECT focal_x, focal_y FROM media WHERE id = ?', [mediaId]);
  assert.equal(Number(mediaRowFocal.focal_x), 100);
  assert.equal(Number(mediaRowFocal.focal_y), 0);

  // 7c. Profile save rejects javascript: website URL so it is never persisted
  const fdProfXss = new FormData();
  fdProfXss.set('display_name', 'rootadmin');
  fdProfXss.set('website', 'javascript:alert(1)');
  const rProfXss = await handleRequest(
    new Request(`${origin}/api/admin/profile/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: fdProfXss,
    }),
    ctx
  );
  assert.equal(rProfXss.status, 400, 'Profile save must reject javascript: website URL');
  const adminAfterProf = await ctx.db.first('SELECT website FROM users WHERE id = ?', [admin.id]);
  assert.ok(!String(adminAfterProf?.website || '').toLowerCase().includes('javascript:'), 'javascript: website must never be persisted');
});

test('33. Forms Pro Security: Time-Trap, Turnstile Secret/RBAC, Conditional Validation Bypass, Comment Shortcode Isolation, Preview Privacy & CSV Formula Injection', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, editor, author1, subscriber } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';

  // Seed an active Forms Pro form with conditional logic & dynamic fields
  const rCreateActive = await handleRequest(
    new Request(`${origin}/api/admin/forms/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Forms Pro Security Test',
        slug: 'pro-sec-form',
        is_active: true,
        fields: [
          { name: 'name', label: 'Full Name', type: 'text', required: true },
          { name: 'email', label: 'Email', type: 'email', required: true },
          { name: 'service', label: 'Service', type: 'select', required: true, options: ['Website', 'Other'] },
          {
            name: 'other_details',
            label: 'Other Details',
            type: 'text',
            required: true,
            condition: { enabled: true, field: 'service', operator: 'equals', value: 'Other' },
          },
          {
            name: 'ref_url',
            label: 'Reference URL',
            type: 'url',
            required: false,
            condition: { enabled: true, field: 'service', operator: 'equals', value: 'Other' },
          },
          { name: 'formula_note', label: 'Notes', type: 'text', required: false },
        ],
      }),
    }),
    ctx
  );
  assert.equal(rCreateActive.status, 200, 'Admin must be able to create Forms Pro form');

  // 1. Time-Trap Anti-Bot: submission faster than 1.2s silently drops (201, id: 0) without persisting
  resetRateLimit('forms:203.0.113.201');
  const rTimeTrap = await handleRequest(
    new Request(`${origin}/api/forms/pro-sec-form/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.201' },
      body: JSON.stringify({
        name: 'Fast Bot',
        email: 'fastbot@spam.example',
        service: 'Website',
        _ts: Date.now() - 200,
      }),
    }),
    ctx
  );
  assert.equal(rTimeTrap.status, 201, 'Time-trap submission must silently return 201');
  const ttBody = await rTimeTrap.json();
  assert.equal(ttBody.ok, true);
  assert.equal(ttBody.id, 0, 'Time-trap submission must return synthetic id: 0');
  const leadsAfterTt = await ctx.db.first("SELECT COUNT(*) AS c FROM leads WHERE form_name = 'pro-sec-form'");
  assert.equal(Number(leadsAfterTt?.c || 0), 0, 'Time-trap submission must NOT persist into leads table');

  // 2. Turnstile Security: Admin-only RBAC, CSRF, DEMO_MODE block, secret encryption/masking & token enforcement
  const tsPayload = JSON.stringify({
    enabled: true,
    site_key: '0x4AAAAAA_PUBLIC_SITE_KEY_TEST',
    secret_key: '0x4AAAAAA_SUPER_SECRET_KEY_999',
  });
  for (const [label, actor] of [
    ['Editor', editor],
    ['Author', author1],
    ['Subscriber', subscriber],
  ]) {
    const rTsRbac = await handleRequest(
      new Request(`${origin}/api/admin/forms/turnstile`, {
        method: 'POST',
        headers: { Cookie: actor.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: tsPayload,
      }),
      ctx
    );
    assert.equal(rTsRbac.status, 403, `${label} must get 403 on POST /api/admin/forms/turnstile`);
  }

  const rTsCsrf = await handleRequest(
    new Request(`${origin}/api/admin/forms/turnstile`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: tsPayload,
    }),
    ctx
  );
  assert.equal(rTsCsrf.status, 403, 'Cross-origin CSRF POST to /api/admin/forms/turnstile must return 403');

  const rTsNoOrigin = await handleRequest(
    new Request(`${origin}/api/admin/forms/turnstile`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' },
      body: tsPayload,
    }),
    ctx
  );
  assert.equal(rTsNoOrigin.status, 403, 'Missing-Origin POST to /api/admin/forms/turnstile must return 403');

  const demoCtx = { ...ctx, env: { ...(ctx.env || {}), DEMO_MODE: '1' } };
  const rTsDemo = await handleRequest(
    new Request(`${origin}/api/admin/forms/turnstile`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: tsPayload,
    }),
    demoCtx
  );
  assert.equal(rTsDemo.status, 403, 'DEMO_MODE=1 must block POST /api/admin/forms/turnstile with 403');

  // Admin saves Turnstile config
  const rTsSave = await handleRequest(
    new Request(`${origin}/api/admin/forms/turnstile`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: tsPayload,
    }),
    ctx
  );
  assert.equal(rTsSave.status, 200, 'Admin must be able to save Turnstile configuration');
  const tsSaveText = await rTsSave.text();
  const tsSaveJson = JSON.parse(tsSaveText);
  assert.equal(tsSaveJson.ok, true);
  assert.equal(tsSaveJson.enabled, true);
  assert.equal(tsSaveJson.has_secret, true);
  assert.ok(!tsSaveText.includes('0x4AAAAAA_SUPER_SECRET_KEY_999'), 'Turnstile save response must never echo raw secret');

  // Stored DB setting must encrypt the secret at rest
  const tsDbRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'turnstile_config'");
  assert.ok(tsDbRow && tsDbRow.value_json, 'turnstile_config must be saved in settings');
  const tsDbParsed = JSON.parse(tsDbRow.value_json);
  assert.ok(tsDbParsed.secret_key_enc && typeof tsDbParsed.secret_key_enc === 'string', 'Turnstile secret must be stored encrypted');
  assert.ok(!tsDbRow.value_json.includes('0x4AAAAAA_SUPER_SECRET_KEY_999'), 'Plaintext Turnstile secret must never be stored in DB');

  // Admin HTML & public form spec JSON must NEVER leak plaintext or encrypted secret (only public site_key)
  const rAdminFormsHtml = await handleRequest(
    new Request(`${origin}/admin/forms`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rAdminFormsHtml.status, 200);
  const adminFormsHtml = await rAdminFormsHtml.text();
  assert.ok(!adminFormsHtml.includes('0x4AAAAAA_SUPER_SECRET_KEY_999'), 'GET /admin/forms HTML must never leak Turnstile plaintext secret');
  assert.ok(!adminFormsHtml.includes(tsDbParsed.secret_key_enc), 'GET /admin/forms HTML must never leak encrypted Turnstile secret');
  assert.ok(adminFormsHtml.includes('0x4AAAAAA_PUBLIC_SITE_KEY_TEST'), 'GET /admin/forms HTML should display public site_key');

  const rPublicSpec = await handleRequest(new Request(`${origin}/api/forms/pro-sec-form`), ctx);
  assert.equal(rPublicSpec.status, 200);
  const pubSpecText = await rPublicSpec.text();
  const pubSpecJson = JSON.parse(pubSpecText);
  assert.equal(pubSpecJson.form.turnstile_site_key, '0x4AAAAAA_PUBLIC_SITE_KEY_TEST', 'Public form spec should expose only turnstile_site_key');
  assert.ok(!pubSpecText.includes('0x4AAAAAA_SUPER_SECRET_KEY_999'), 'GET /api/forms/:slug must never leak Turnstile plaintext secret');
  assert.ok(!pubSpecText.includes(tsDbParsed.secret_key_enc), 'GET /api/forms/:slug must never leak Turnstile encrypted secret');
  assert.ok(!pubSpecText.includes('secret_key'), 'GET /api/forms/:slug must never include secret_key fields');

  // When Turnstile is enabled, submitting without a token MUST be rejected (400)
  resetRateLimit('forms:203.0.113.202');
  const rTsMissing = await handleRequest(
    new Request(`${origin}/api/forms/pro-sec-form/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.202' },
      body: JSON.stringify({
        name: 'No Token User',
        email: 'notoken@vyplo.test',
        service: 'Website',
        _ts: Date.now() - 5000,
      }),
    }),
    ctx
  );
  assert.equal(rTsMissing.status, 400, 'Submission without Turnstile token must be rejected with 400 when Turnstile is enabled');
  const leadsAfterTsFail = await ctx.db.first("SELECT COUNT(*) AS c FROM leads WHERE form_name = 'pro-sec-form'");
  assert.equal(Number(leadsAfterTsFail?.c || 0), 0, 'Rejected Turnstile submission must not persist');

  // Disable Turnstile for subsequent submission tests
  const rTsDisable = await handleRequest(
    new Request(`${origin}/api/admin/forms/turnstile`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false, site_key: '0x4AAAAAA_PUBLIC_SITE_KEY_TEST' }),
    }),
    ctx
  );
  assert.equal(rTsDisable.status, 200);

  // 3. Conditional Validation Bypass Prevention
  // 3a. Condition MET (service === 'Other'): omitting required conditional field other_details MUST fail (400)
  resetRateLimit('forms:203.0.113.203');
  const rCondBypass = await handleRequest(
    new Request(`${origin}/api/forms/pro-sec-form/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.203' },
      body: JSON.stringify({
        name: 'Bypass Attempt',
        email: 'bypass@vyplo.test',
        service: 'Other',
        _ts: Date.now() - 5000,
      }),
    }),
    ctx
  );
  assert.equal(rCondBypass.status, 400, 'Missing required conditional field when condition is met must return 400');
  const condBypassJson = await rCondBypass.json();
  assert.ok(condBypassJson.errors && condBypassJson.errors.other_details, 'Error response must identify missing conditional field other_details');

  // 3b. Condition NOT MET (service === 'Website'): invalid javascript: URL in hidden conditional field MUST still be rejected (400)
  resetRateLimit('forms:203.0.113.204');
  const rCondHiddenXssUrl = await handleRequest(
    new Request(`${origin}/api/forms/pro-sec-form/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.204' },
      body: JSON.stringify({
        name: 'Hidden Field Probe',
        email: 'probe@vyplo.test',
        service: 'Website',
        ref_url: 'javascript:alert(1)',
        _ts: Date.now() - 5000,
      }),
    }),
    ctx
  );
  assert.equal(rCondHiddenXssUrl.status, 400, 'javascript: URL injected into hidden conditional field must still fail validation with 400');

  // 3c. Condition NOT MET (service === 'Website') with valid fields: omitting hidden required field MUST succeed (201)
  resetRateLimit('forms:203.0.113.205');
  const rCondOk = await handleRequest(
    new Request(`${origin}/api/forms/pro-sec-form/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.205' },
      body: JSON.stringify({
        name: 'Valid Visitor',
        email: 'valid@vyplo.test',
        service: 'Website',
        _ts: Date.now() - 5000,
      }),
    }),
    ctx
  );
  assert.equal(rCondOk.status, 201, 'Valid submission with unmet conditional required field should succeed with 201');
  const condOkJson = await rCondOk.json();
  assert.ok(Number(condOkJson.id) > 0, 'Valid submission must persist with id > 0');

  // 4. Inactive Form Preview Isolation
  const rCreateInactive = await handleRequest(
    new Request(`${origin}/api/admin/forms/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Confidential Draft Form',
        slug: 'secret-inactive-form',
        is_active: false,
        fields: [{ name: 'email', label: 'Email', type: 'email', required: true }],
      }),
    }),
    ctx
  );
  assert.equal(rCreateInactive.status, 200);

  // Unauthenticated, Subscriber & Author get 404 on both /forms/:slug and /forms/:slug?preview=1
  for (const [label, cookie] of [
    ['Unauthenticated', ''],
    ['Subscriber', subscriber.cookie],
    ['Author', author1.cookie],
  ]) {
    const hdrs = cookie ? { Cookie: cookie } : {};
    const rPlain = await handleRequest(new Request(`${origin}/forms/secret-inactive-form`, { headers: hdrs }), ctx);
    assert.equal(rPlain.status, 404, `${label} must get 404 on inactive GET /forms/:slug`);
    const rPrev = await handleRequest(new Request(`${origin}/forms/secret-inactive-form?preview=1`, { headers: hdrs }), ctx);
    assert.equal(rPrev.status, 404, `${label} must get 404 on inactive GET /forms/:slug?preview=1`);
  }
  assert.equal(
    (await handleRequest(new Request(`${origin}/api/forms/secret-inactive-form`), ctx)).status,
    404,
    'Inactive form must return 404 on public GET /api/forms/:slug'
  );
  assert.equal(
    (await handleRequest(new Request(`${origin}/forms/secret-inactive-form`, { headers: { Cookie: admin.cookie } }), ctx)).status,
    404,
    'Inactive form without ?preview=1 must still return 404'
  );

  // Authenticated Admin & Editor CAN preview via ?preview=1 with Cache-Control: private, no-store and noindex, nofollow
  for (const [label, actor] of [
    ['Admin', admin],
    ['Editor', editor],
  ]) {
    const rPrevOk = await handleRequest(
      new Request(`${origin}/forms/secret-inactive-form?preview=1`, { headers: { Cookie: actor.cookie } }),
      ctx
    );
    assert.equal(rPrevOk.status, 200, `${label} must be able to preview inactive form via ?preview=1`);
    assert.equal(rPrevOk.headers.get('Cache-Control'), 'private, no-store', `${label} form preview must send Cache-Control: private, no-store`);
    const xRobots = rPrevOk.headers.get('X-Robots-Tag') || '';
    assert.ok(xRobots.includes('noindex') && xRobots.includes('nofollow'), `${label} form preview X-Robots-Tag must include noindex, nofollow`);
    const prevHtml = await rPrevOk.text();
    assert.match(prevHtml, /<meta name="robots" content="[^"]*noindex[^"]*nofollow[^"]*"/i, `${label} form preview must emit noindex, nofollow robots meta`);
    assert.ok(prevHtml.includes('data-form-slug="secret-inactive-form"'), `${label} form preview must render the inactive form`);
  }

  // 5. Visitor Comment Shortcode Injection Isolation
  const rPostSave = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_type: 'post',
        status: 'published',
        translations: {
          en: {
            title: 'Comment Shortcode Isolation Post',
            slug: 'comment-shortcode-isolation',
            body_html: '<p>Clean article content without any embedded forms.</p>',
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(rPostSave.status, 200);
  const isoPostId = (await rPostSave.json()).content_id;

  resetRateLimit('comments:203.0.113.206');
  const rComPost = await handleRequest(
    new Request(`${origin}/api/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.206' },
      body: JSON.stringify({
        content_id: isoPostId,
        author_name: 'Mallory Commenter',
        body: 'Injected: [vyplo-form slug="pro-sec-form"] and <div data-vyplo-form="pro-sec-form"></div>',
      }),
    }),
    ctx
  );
  assert.equal(rComPost.status, 201);
  const commentId = (await rComPost.json()).id;

  const rComApprove = await handleRequest(
    new Request(`${origin}/api/admin/comments/moderate`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: commentId, action: 'approve' }),
    }),
    ctx
  );
  assert.equal(rComApprove.status, 200);

  const rIsoPost = await handleRequest(new Request(`${origin}/en/comment-shortcode-isolation`), ctx);
  assert.equal(rIsoPost.status, 200);
  const isoPostHtml = await rIsoPost.text();
  assert.ok(isoPostHtml.includes('Mallory Commenter'), 'Approved comment should be rendered on the post page');
  assert.ok(
    !isoPostHtml.includes('data-vyplo-form-ssr="1"') && !isoPostHtml.includes('class="vp-dyn-form"'),
    'Visitor comment containing [vyplo-form] or data-vyplo-form must NEVER expand into a rendered form'
  );

  // 6. Embed-to-Page RBAC/CSRF & XSS
  for (const [label, actor] of [
    ['Subscriber', subscriber],
    ['Author', author1],
  ]) {
    const rEmbRbac = await handleRequest(
      new Request(`${origin}/api/admin/forms/embed-page`, {
        method: 'POST',
        headers: { Cookie: actor.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: 'pro-sec-form', mode: 'create', new_title: 'Unauthorized Page' }),
      }),
      ctx
    );
    assert.equal(rEmbRbac.status, 403, `${label} must get 403 on POST /api/admin/forms/embed-page`);
  }

  const rEmbCsrf = await handleRequest(
    new Request(`${origin}/api/admin/forms/embed-page`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'pro-sec-form', mode: 'create', new_title: 'CSRF Page' }),
    }),
    ctx
  );
  assert.equal(rEmbCsrf.status, 403, 'Cross-origin POST /api/admin/forms/embed-page must return 403');

  const rEmbNoOrigin = await handleRequest(
    new Request(`${origin}/api/admin/forms/embed-page`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'pro-sec-form', mode: 'create', new_title: 'No Origin Page' }),
    }),
    ctx
  );
  assert.equal(rEmbNoOrigin.status, 403, 'Missing-Origin POST /api/admin/forms/embed-page must return 403');

  const rEmbXss = await handleRequest(
    new Request(`${origin}/api/admin/forms/embed-page`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'pro-sec-form',
        mode: 'create',
        new_title: 'Reach Us <script>alert(1)</script><img src=x onerror=alert(2)>',
      }),
    }),
    ctx
  );
  assert.equal(rEmbXss.status, 200);
  const embXssJson = await rEmbXss.json();
  assert.equal(embXssJson.ok, true);
  assert.ok(embXssJson.view_url, 'embed-page create mode must return view_url');
  const rEmbView = await handleRequest(new Request(`${origin}${embXssJson.view_url}`), ctx);
  assert.equal(rEmbView.status, 200);
  const embViewHtml = await rEmbView.text();
  assert.ok(!embViewHtml.includes('<script>alert(1)</script>'), 'Embedded page title must escape <script> XSS payloads');
  assert.ok(!embViewHtml.includes('<img src=x onerror=alert(2)>'), 'Embedded page title must escape <img onerror> XSS payloads');
  assert.ok(embViewHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Embedded page title must HTML-escape injected tags');
  assert.ok(embViewHtml.includes('data-form-slug="pro-sec-form"'), 'Embedded page must render the target form');

  // 7. Per-Form CSV Formula Injection
  resetRateLimit('forms:203.0.113.207');
  const rCsvLead = await handleRequest(
    new Request(`${origin}/api/forms/pro-sec-form/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vyplo-Remote-Addr': '203.0.113.207' },
      body: JSON.stringify({
        name: "=CMD|' /C calc'!A0",
        email: 'formula@vyplo.test',
        service: 'Website',
        formula_note: "+2+3*cmd|' /C calc'!A0",
        _ts: Date.now() - 5000,
      }),
    }),
    ctx
  );
  assert.equal(rCsvLead.status, 201);
  assert.ok(Number((await rCsvLead.json()).id) > 0);

  // Subscriber cannot export leads CSV
  const rCsvSub = await handleRequest(
    new Request(`${origin}/api/admin/leads/export.csv?form=pro-sec-form`, { headers: { Cookie: subscriber.cookie } }),
    ctx
  );
  assert.equal(rCsvSub.status, 403, 'Subscriber must get 403 on per-form leads CSV export');

  const rCsvExp = await handleRequest(
    new Request(`${origin}/api/admin/leads/export.csv?form=pro-sec-form`, { headers: { Cookie: admin.cookie } }),
    ctx
  );
  assert.equal(rCsvExp.status, 200);
  assert.match(rCsvExp.headers.get('Content-Type') || '', /text\/csv/i);
  assert.equal(rCsvExp.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(rCsvExp.headers.get('Cache-Control'), 'no-store');
  const csvText = await rCsvExp.text();
  assert.ok(
    csvText.includes("'=CMD|' /C calc'!A0"),
    'Per-form CSV export must prefix =CMD formula cell with a leading single quote'
  );
  assert.ok(
    csvText.includes("'+2+3*cmd|' /C calc'!A0"),
    'Per-form CSV export must prefix + formula cell with a leading single quote'
  );
  assert.ok(
    !/(?:^|,)"?=CMD\|/.test(csvText) && !/(?:^|,)"?\+2\+3\*cmd\|/.test(csvText),
    'Per-form CSV export must NEVER contain unprefixed formula cells'
  );
});

test('34. Lot 9A Migration Security: Multi-CMS RBAC/CSRF/DEMO_MODE, WP REST HTTPS/SSRF/Audit Redaction, Custom JSON-LD XSS/Proto Pollution, Reserved 301 Protection & Oversize Caps', async () => {
  const { ctx } = createIsolatedEnv();
  const { admin, editor, author1, subscriber } = await seedUsers(ctx);
  const origin = 'https://cms.vyplo.test';
  const { MAX_IMPORT_TEXT_BYTES } = await import('../src/core/importers.js');

  // 1. Strict Admin-Only RBAC & CSRF & DEMO_MODE on ALL Lot 9A Endpoints
  const lot9aEndpoints = [
    '/api/admin/import/wp-rest',
    '/api/admin/import/sanity',
    '/api/admin/import/universal/inspect',
    '/api/admin/import/universal',
  ];

  for (const ep of lot9aEndpoints) {
    // Unauthenticated must return 401
    const rAnon = await handleRequest(
      new Request(`${origin}${ep}`, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      ctx
    );
    assert.equal(rAnon.status, 401, `Unauthenticated POST ${ep} must return 401`);

    // Editor, Author, and Subscriber must receive 403
    for (const [label, actor] of [
      ['Editor', editor],
      ['Author', author1],
      ['Subscriber', subscriber],
    ]) {
      const rRbac = await handleRequest(
        new Request(`${origin}${ep}`, {
          method: 'POST',
          headers: { Cookie: actor.cookie, Origin: origin, 'Content-Type': 'application/json' },
          body: '{}',
        }),
        ctx
      );
      assert.equal(rRbac.status, 403, `${label} must receive 403 on ${ep}`);
    }

    // Cross-origin CSRF must receive 403
    const rCrossOrigin = await handleRequest(
      new Request(`${origin}${ep}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: '{}',
      }),
      ctx
    );
    assert.equal(rCrossOrigin.status, 403, `Cross-origin POST ${ep} must return 403`);

    // Missing-Origin POST must receive 403
    const rNoOrigin = await handleRequest(
      new Request(`${origin}${ep}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      ctx
    );
    assert.equal(rNoOrigin.status, 403, `Missing-Origin POST ${ep} must return 403`);
  }

  // DEMO_MODE=1 must block live imports on ALL 6 importer endpoints with 403
  const demoCtx = { ...ctx, env: { ...(ctx.env || {}), DEMO_MODE: '1' } };
  const demoImportPayloads = [
    ['/api/admin/import/wp-rest', { siteUrl: 'https://example.com', username: 'u', appPassword: 'p', dryRun: false }],
    ['/api/admin/import/sanity', { ndjson: '{"_id":"d1","_type":"post","title":"Demo Block"}', dryRun: false }],
    ['/api/admin/import/universal', { text: '[{"title":"Demo Block","body":"Hi"}]', dryRun: false }],
    ['/api/admin/import/wxr', { xml: '<rss><channel><item><title>Demo</title></item></channel></rss>', dryRun: false }],
    ['/api/admin/import/ghost', { db: [{ data: { posts: [{ title: 'Demo', html: '<p>Hi</p>' }] } }], dryRun: false }],
    ['/api/admin/import/markdown', { markdown_text: '# Demo Block\n\nBody', dryRun: false }],
  ];
  for (const [ep, payload] of demoImportPayloads) {
    const rDemo = await handleRequest(
      new Request(`${origin}${ep}`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      demoCtx
    );
    assert.equal(rDemo.status, 403, `DEMO_MODE=1 must block POST ${ep} with 403`);
  }
  const contentAfterDemo = await ctx.db.first('SELECT COUNT(*) AS c FROM content');
  assert.equal(Number(contentAfterDemo?.c || 0), 0, 'DEMO_MODE blocked imports must not create any content');

  // 2. WordPress REST API Auth, SSRF Hardening & Audit Redaction (/api/admin/import/wp-rest)
  const wpSecretPass = 'WP_APP_PASS_TOP_SECRET_9A_XYZ';
  for (const badUrl of [
    'http://example.com',
    'https://127.0.0.1',
    'https://10.0.0.1',
    'https://169.254.169.254',
  ]) {
    const rBadUrl = await handleRequest(
      new Request(`${origin}/api/admin/import/wp-rest`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: badUrl,
          username: 'wpowner',
          appPassword: wpSecretPass,
          dryRun: true,
        }),
      }),
      ctx
    );
    assert.equal(rBadUrl.status, 400, `/api/admin/import/wp-rest must reject unsafe/non-HTTPS URL ${badUrl} with 400`);
    const badText = await rBadUrl.text();
    assert.ok(!badText.includes(wpSecretPass), `WP REST error response for ${badUrl} must never leak appPassword`);
  }

  // Empty username or empty appPassword must return 400 (owner-authenticated only, never blind scraping)
  for (const creds of [
    { username: '', appPassword: wpSecretPass },
    { username: 'wpowner', appPassword: '' },
    { username: '   ', appPassword: '   ' },
  ]) {
    const rNoCreds = await handleRequest(
      new Request(`${origin}/api/admin/import/wp-rest`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: 'https://203.0.113.10',
          ...creds,
          dryRun: true,
        }),
      }),
      ctx
    );
    assert.equal(rNoCreds.status, 400, 'WP REST import without both username and appPassword must return 400');
  }

  // Live WP REST import audit log redaction (verify appPassword / Authorization header never persisted)
  const origFetch = globalThis.fetch;
  try {
    let sawBasicAuth = false;
    globalThis.fetch = async (url, opts) => {
      const authHdr = opts?.headers?.Authorization || opts?.headers?.authorization || '';
      if (authHdr.startsWith('Basic ')) sawBasicAuth = true;
      const u = String(url);
      if (u.includes('/wp-json/wp/v2/posts')) {
        return new Response(
          JSON.stringify([
            {
              id: 101,
              slug: 'wp-rest-audit-post',
              status: 'publish',
              link: 'https://203.0.113.10/legacy-wp-post/',
              title: { rendered: 'WP REST Audit Check' },
              content: { rendered: '<p>Safe content</p><script>alert(1)</script>' },
              excerpt: { rendered: '<p>Excerpt</p>' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    const rWpLive = await handleRequest(
      new Request(`${origin}/api/admin/import/wp-rest`, {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: 'https://203.0.113.10',
          username: 'wpowner',
          appPassword: wpSecretPass,
          dryRun: false,
          createRedirects: true,
        }),
      }),
      ctx
    );
    assert.equal(rWpLive.status, 200, 'Authenticated HTTPS WP REST live import should succeed');
    assert.equal(sawBasicAuth, true, 'WP REST import must send Basic Authorization header');
    const wpLiveText = await rWpLive.text();
    assert.ok(!wpLiveText.includes(wpSecretPass), 'WP REST response must never echo appPassword');
    assert.ok(!wpLiveText.includes('Basic '), 'WP REST response must never echo Basic credentials');

    const wpAudit = await ctx.db.first(
      "SELECT * FROM audit_logs WHERE action = 'import.wp_rest' ORDER BY id DESC LIMIT 1"
    );
    assert.ok(wpAudit, 'Live WP REST import must record an import.wp_rest audit log');
    const wpAuditBlob = JSON.stringify(wpAudit);
    assert.ok(!wpAuditBlob.includes(wpSecretPass), 'WP REST audit log must redact appPassword');
    assert.ok(!wpAuditBlob.includes('wpowner'), 'WP REST audit log must not persist WP username credentials');
    assert.ok(!wpAuditBlob.includes('Basic '), 'WP REST audit log must never contain Basic auth headers');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 3. Custom JSON-LD XSS & Prototype Pollution across Importers + javascript: Link Stripping
  // 3a. WXR with malicious Rank Math JSON-LD (</script><script>alert(1)</script> + __proto__/constructor) & javascript: link
  const evilWxrXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <title>Evil WP</title>
    <link>https://evilwp.example</link>
    <item>
      <title>WXR XSS Guard</title>
      <link>https://evilwp.example/old-wxr-post/</link>
      <wp:post_name>wxr-xss-guard</wp:post_name>
      <wp:post_type>post</wp:post_type>
      <wp:status>publish</wp:status>
      <content:encoded><![CDATA[<p>Clean WXR</p><script>alert(1)</script><a href="javascript:alert(1)">Bad WXR</a>]]></content:encoded>
      <wp:postmeta>
        <wp:meta_key>rank_math_schema_Article</wp:meta_key>
        <wp:meta_value><![CDATA[{"@context":"https://schema.org","@type":"Article","headline":"WXR </script><script>alert(1)</script>","__proto__":{"pollutedWxr":true},"constructor":{"prototype":{"pollutedWxrCtor":true}}}]]></wp:meta_value>
      </wp:postmeta>
    </item>
  </channel>
</rss>`;
  const rWxr = await handleRequest(
    new Request(`${origin}/api/admin/import/wxr`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ xml: evilWxrXml, lang: 'en', dryRun: false }),
    }),
    ctx
  );
  assert.equal(rWxr.status, 200, 'WXR import with malicious JSON-LD should sanitize cleanly');
  assert.equal(({}).pollutedWxr, undefined, 'WXR JSON-LD __proto__ must not pollute Object.prototype');
  assert.equal(({}).pollutedWxrCtor, undefined, 'WXR JSON-LD constructor must not pollute Object.prototype');
  const rWxrPage = await handleRequest(new Request(`${origin}/en/wxr-xss-guard`), ctx);
  assert.equal(rWxrPage.status, 200);
  const wxrPageHtml = await rWxrPage.text();
  assert.ok(wxrPageHtml.includes('\\u003c/script\\u003e'), 'WXR rendered Custom JSON-LD must escape < and > as \\u003c / \\u003e');
  assert.ok(!wxrPageHtml.includes('</script><script>alert(1)</script>'), 'WXR rendered page must never contain raw </script> breakout');
  assert.ok(!wxrPageHtml.includes('<script>alert(1)</script>'), 'WXR rendered page must strip body <script>');
  assert.ok(!wxrPageHtml.includes('javascript:alert(1)'), 'WXR rendered page must strip javascript: link');

  // 3b. Sanity NDJSON with Portable Text javascript: markDef + malicious JSON-LD + __proto__/constructor
  const evilSanityLine = JSON.stringify({
    _id: 'sanity-xss-1',
    _type: 'post',
    title: 'Sanity XSS Guard',
    slug: { current: 'sanity-xss-guard' },
    status: 'published',
    body: [
      {
        _type: 'block',
        style: 'normal',
        markDefs: [
          { _key: 'badlink', _type: 'link', href: 'javascript:alert(1)' },
          { _key: 'safelink', _type: 'link', href: 'https://vyplo.dev/sanity-safe' },
        ],
        children: [
          { _type: 'span', text: 'Evil Sanity Link', marks: ['badlink'] },
          { _type: 'span', text: ' and ', marks: [] },
          { _type: 'span', text: 'Safe Sanity Link', marks: ['safelink'] },
        ],
      },
    ],
  }).replace(
    /\}$/,
    ',"__proto__":{"pollutedSanityTop":true},"schema":{"@context":"https://schema.org","@type":"Article","headline":"Sanity </script><script>alert(1)</script>","__proto__":{"pollutedSanity":true},"constructor":{"prototype":{"pollutedSanityCtor":true}}}}'
  );
  const rSanity = await handleRequest(
    new Request(`${origin}/api/admin/import/sanity`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ndjson: evilSanityLine, lang: 'en', dryRun: false }),
    }),
    ctx
  );
  assert.equal(rSanity.status, 200, 'Sanity NDJSON import should sanitize cleanly');
  assert.equal(({}).pollutedSanityTop, undefined, 'Sanity top-level __proto__ must not pollute Object.prototype');
  assert.equal(({}).pollutedSanity, undefined, 'Sanity JSON-LD __proto__ must not pollute Object.prototype');
  assert.equal(({}).pollutedSanityCtor, undefined, 'Sanity JSON-LD constructor must not pollute Object.prototype');
  const rSanityPage = await handleRequest(new Request(`${origin}/en/sanity-xss-guard`), ctx);
  assert.equal(rSanityPage.status, 200);
  const sanityPageHtml = await rSanityPage.text();
  assert.ok(sanityPageHtml.includes('\\u003c/script\\u003e'), 'Sanity rendered Custom JSON-LD must escape < and > cleanly');
  assert.ok(!sanityPageHtml.includes('</script><script>alert(1)</script>'), 'Sanity page must not contain raw </script> breakout');
  assert.ok(!sanityPageHtml.includes('javascript:alert(1)'), 'Sanity Portable Text javascript: markDef must be stripped');
  assert.ok(sanityPageHtml.includes('https://vyplo.dev/sanity-safe'), 'Sanity safe HTTPS markDef should remain intact');

  // 3c. Markdown/MDX with malicious JSON-LD + __proto__/constructor in frontmatter & javascript: link
  const evilMarkdown = [
    '---',
    'title: Markdown XSS Guard',
    'slug: md-xss-guard',
    'status: published',
    '__proto__: pollutedMdTop',
    'constructor: pollutedMdTopCtor',
    'schema: {"@context":"https://schema.org","@type":"Article","headline":"MD </script><script>alert(1)</script>","__proto__":{"pollutedMd":true},"constructor":{"prototype":{"pollutedMdCtor":true}}}',
    '---',
    '',
    'Visit [Bad MD](javascript:alert(1)) or [Safe MD](https://vyplo.dev/md-safe) <script>alert(1)</script>.',
  ].join('\n');
  const rMd = await handleRequest(
    new Request(`${origin}/api/admin/import/markdown`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown_text: evilMarkdown, lang: 'en', dryRun: false }),
    }),
    ctx
  );
  assert.equal(rMd.status, 200, 'Markdown import should sanitize cleanly');
  assert.equal(({}).pollutedMd, undefined, 'Markdown JSON-LD __proto__ must not pollute Object.prototype');
  assert.equal(({}).pollutedMdCtor, undefined, 'Markdown JSON-LD constructor must not pollute Object.prototype');
  const rMdPage = await handleRequest(new Request(`${origin}/en/md-xss-guard`), ctx);
  assert.equal(rMdPage.status, 200);
  const mdPageHtml = await rMdPage.text();
  assert.ok(mdPageHtml.includes('\\u003c/script\\u003e'), 'Markdown rendered Custom JSON-LD must escape < and > cleanly');
  assert.ok(!mdPageHtml.includes('</script><script>alert(1)</script>'), 'Markdown page must not contain raw </script> breakout');
  assert.ok(!mdPageHtml.includes('<script>alert(1)</script>'), 'Markdown page must strip <script> tags');
  assert.ok(!mdPageHtml.includes('javascript:alert(1)'), 'Markdown page must strip javascript: links');
  assert.ok(mdPageHtml.includes('https://vyplo.dev/md-safe'), 'Markdown safe HTTPS link should remain intact');

  // 3d. Universal Payload Lexical JSON (javascript: link + malicious JSON-LD + __proto__/constructor)
  const evilPayloadDoc = JSON.stringify({
    totalDocs: 1,
    docs: [
      {
        _status: 'published',
        title: 'Payload Lexical XSS Guard',
        slug: 'payload-xss-guard',
        content: {
          root: {
            children: [
              {
                type: 'paragraph',
                children: [
                  {
                    type: 'link',
                    fields: { url: 'javascript:alert(1)' },
                    children: [{ type: 'text', text: 'Evil Lexical Link' }],
                  },
                  { type: 'text', text: ' and ' },
                  {
                    type: 'link',
                    fields: { url: 'https://vyplo.dev/lexical-safe' },
                    children: [{ type: 'text', text: 'Safe Lexical Link' }],
                  },
                ],
              },
            ],
          },
        },
      },
    ],
  }).replace(
    /\}\]\}$/,
    ',"schema":{"@context":"https://schema.org","@type":"Article","headline":"Payload </script><script>alert(1)</script>","__proto__":{"pollutedPayload":true},"constructor":{"prototype":{"pollutedPayloadCtor":true}}}}]}'
  );
  const rPayload = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: evilPayloadDoc, lang: 'en', dryRun: false }),
    }),
    ctx
  );
  assert.equal(rPayload.status, 200, 'Universal Payload Lexical import should sanitize cleanly');
  assert.equal(({}).pollutedPayload, undefined, 'Payload JSON-LD __proto__ must not pollute Object.prototype');
  assert.equal(({}).pollutedPayloadCtor, undefined, 'Payload JSON-LD constructor must not pollute Object.prototype');
  const rPayloadPage = await handleRequest(new Request(`${origin}/en/payload-xss-guard`), ctx);
  assert.equal(rPayloadPage.status, 200);
  const payloadPageHtml = await rPayloadPage.text();
  assert.ok(payloadPageHtml.includes('\\u003c/script\\u003e'), 'Payload rendered Custom JSON-LD must escape < and > cleanly');
  assert.ok(!payloadPageHtml.includes('</script><script>alert(1)</script>'), 'Payload page must not contain raw </script> breakout');
  assert.ok(!payloadPageHtml.includes('javascript:alert(1)'), 'Payload Lexical link with javascript: must be stripped');
  assert.ok(payloadPageHtml.includes('https://vyplo.dev/lexical-safe'), 'Payload safe HTTPS link should remain intact');

  // 3e. Universal Contentful Rich Text JSON (javascript: hyperlink stripped)
  const evilContentfulDoc = JSON.stringify({
    sys: { type: 'Array' },
    items: [
      {
        sys: { id: 'cf-xss-1', publishedVersion: 1 },
        fields: {
          title: 'Contentful XSS Guard',
          slug: 'contentful-xss-guard',
          body: {
            nodeType: 'document',
            content: [
              {
                nodeType: 'paragraph',
                content: [
                  {
                    nodeType: 'hyperlink',
                    data: { uri: 'javascript:alert(1)' },
                    content: [{ nodeType: 'text', value: 'Evil Contentful Link', marks: [] }],
                  },
                  { nodeType: 'text', value: ' and ', marks: [] },
                  {
                    nodeType: 'hyperlink',
                    data: { uri: 'https://vyplo.dev/contentful-safe' },
                    content: [{ nodeType: 'text', value: 'Safe Contentful Link', marks: [] }],
                  },
                ],
              },
            ],
          },
        },
      },
    ],
  });
  const rContentful = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: evilContentfulDoc, lang: 'en', dryRun: false }),
    }),
    ctx
  );
  assert.equal(rContentful.status, 200, 'Universal Contentful import should sanitize cleanly');
  const rContentfulPage = await handleRequest(new Request(`${origin}/en/contentful-xss-guard`), ctx);
  assert.equal(rContentfulPage.status, 200);
  const contentfulPageHtml = await rContentfulPage.text();
  assert.ok(!contentfulPageHtml.includes('javascript:alert(1)'), 'Contentful javascript: hyperlink must be stripped');
  assert.ok(contentfulPageHtml.includes('https://vyplo.dev/contentful-safe'), 'Contentful safe HTTPS hyperlink should remain intact');

  // 4. Reserved Path Redirect Shadowing Defense
  // Also configure a custom admin_login_path to ensure importers never create redirects shadowing it
  await setSetting(ctx, 'site_config', {
    site_name: 'Vyplo',
    tagline: 'Edge CMS',
    default_lang: 'en',
    admin_lang: 'en',
    primary_author_lang: 'en',
    languages: ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'],
    admin_login_path: '/secret-portal',
  });
  const reservedPathImport = JSON.stringify([
    { title: 'Hijack Admin', slug: 'hijack-admin', status: 'published', body: '<p>A</p>', old_path: '/admin' },
    { title: 'Hijack API', slug: 'hijack-api', status: 'published', body: '<p>B</p>', old_path: '/api/v1/posts' },
    { title: 'Hijack Login', slug: 'hijack-login', status: 'published', body: '<p>C</p>', old_path: '/login' },
    { title: 'Hijack Secret Portal', slug: 'hijack-secret-portal', status: 'published', body: '<p>S</p>', old_path: '/secret-portal' },
    { title: 'Legit Legacy', slug: 'legit-legacy', status: 'published', body: '<p>D</p>', old_path: '/legacy/2023/old-article' },
  ]);
  const rReserved = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: reservedPathImport, lang: 'en', dryRun: false, createRedirects: true }),
    }),
    ctx
  );
  assert.equal(rReserved.status, 200);
  for (const blockedPath of ['/admin', '/api/v1/posts', '/login', '/secret-portal']) {
    const hijackRule = await ctx.db.first('SELECT id, from_path, to_path FROM redirects WHERE from_path = ?', [blockedPath]);
    assert.equal(hijackRule, null, `Malicious import old_path "${blockedPath}" must NOT create a redirect hijacking system routes`);
  }
  const legitRule = await ctx.db.first("SELECT from_path, to_path FROM redirects WHERE from_path = '/legacy/2023/old-article'");
  assert.ok(legitRule && legitRule.to_path === '/en/legit-legacy', 'Legitimate non-reserved old_path should still create a 301 redirect');

  // 5. Invalid Mapping & Oversize Protection
  // 5a. Malformed mapping_json ("{bad") returns 400
  const rBadMapJson = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: '[{"title":"Mapped Test","body":"Hello"}]',
        mapping_json: '{bad',
        dryRun: true,
      }),
    }),
    ctx
  );
  assert.equal(rBadMapJson.status, 400, 'Malformed mapping_json ("{bad") must return 400');

  const fdBadMap = new FormData();
  fdBadMap.set('text', '[{"title":"Mapped Test","body":"Hello"}]');
  fdBadMap.set('mapping_json', '{bad');
  fdBadMap.set('dry_run', '1');
  const rBadMapForm = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin },
      body: fdBadMap,
    }),
    ctx
  );
  assert.equal(rBadMapForm.status, 400, 'Malformed FormData mapping_json ("{bad") must return 400');

  // 5b. Mapping containing __proto__ / constructor is safely ignored without polluting Object.prototype
  const rProtoMap = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: '[{"custom_headline":"Proto Safe Mapped","body":"<p>Safe</p>"}]',
        mapping_json: '{"__proto__":{"pollutedMap":true},"constructor":{"pollutedMapCtor":true},"title":"custom_headline"}',
        dryRun: true,
      }),
    }),
    ctx
  );
  assert.equal(rProtoMap.status, 200, 'Mapping with __proto__ should safely strip forbidden keys and proceed');
  const protoMapJson = await rProtoMap.json();
  assert.equal(protoMapJson.ok, true);
  assert.equal(protoMapJson.manifest?.[0]?.title, 'Proto Safe Mapped');
  assert.equal(({}).pollutedMap, undefined, 'Mapping __proto__ must not pollute Object.prototype');
  assert.equal(({}).pollutedMapCtor, undefined, 'Mapping constructor must not pollute Object.prototype');

  // 5c. Oversize payload (> MAX_IMPORT_TEXT_BYTES) on /sanity and /universal returns 413
  const oversizedText = 'A'.repeat(MAX_IMPORT_TEXT_BYTES + 1024);
  const rOverSanity = await handleRequest(
    new Request(`${origin}/api/admin/import/sanity`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ndjson: oversizedText, dryRun: true }),
    }),
    ctx
  );
  assert.equal(rOverSanity.status, 413, 'POST /api/admin/import/sanity with payload > MAX_IMPORT_TEXT_BYTES must return 413');

  const rOverUniversal = await handleRequest(
    new Request(`${origin}/api/admin/import/universal`, {
      method: 'POST',
      headers: { Cookie: admin.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: oversizedText, dryRun: true }),
    }),
    ctx
  );
  assert.equal(rOverUniversal.status, 413, 'POST /api/admin/import/universal with payload > MAX_IMPORT_TEXT_BYTES must return 413');
});
