/**
 * Vyplo Lot 9B Functional & Security Test Suite (Zero Dependencies — uses node:test)
 * Tests `npx vyplo connect` (`bin/connect.mjs` & `bin/cli.js`):
 *  1. Stack Detection across Next.js App/Pages, Vite React, Astro & Static HTML
 *  2. Proxy Patching (.bak, Idempotency, Exotic Fallback) & Live Proxy Helper Execution
 *  3. Generated Client SDK Live HTTP E2E against Vyplo + CLI Execution (Vite, Astro & Static HTML)
 *  4. Security: URL Code-Injection Blocking, Lang Validation, Secret Preservation & Symlink/Traversal Refusal
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  SUPPORTED_LANGS,
  VYPLO_NEXT_REWRITE_PATHS,
  VYPLO_VITE_PROXY_PATHS,
  connectProject,
  detectPostUrlPattern,
  detectProjectStack,
  validateLang,
  validateVyploUrl,
} from '../bin/connect.mjs';
import { runDoctor } from '../bin/doctor.mjs';
import { migrateNodeDatabase } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { resolveEntryPublicUrl } from '../src/core/site-config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(REPO_ROOT, 'bin', 'cli.js');
const MIGRATION_SQL_PATH = path.join(REPO_ROOT, 'migrations', '0001_core.sql');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function checkJsSyntax(filePath) {
  execFileSync(process.execPath, ['--check', filePath], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function listTreeRelative(rootDir, currentDir = rootDir) {
  const entries = [];
  for (const dirent of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const abs = path.join(currentDir, dirent.name);
    const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
    entries.push(rel);
    if (dirent.isDirectory()) {
      entries.push(...listTreeRelative(rootDir, abs));
    }
  }
  return entries.sort();
}

function createIsolatedEnv() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(MIGRATION_SQL_PATH, 'utf8'));
  migrateNodeDatabase(db);
  db.exec('PRAGMA foreign_keys = ON;');

  const wrappedDb = {
    async all(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async first(sql, params = []) {
      const row = db.prepare(sql).get(...params);
      return row ?? null;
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
        const results = [];
        for (const { sql, params = [] } of statements) {
          const res = db.prepare(sql).run(...params);
          results.push({
            success: true,
            changes: Number(res.changes ?? 0),
            lastRowId: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : null,
          });
        }
        db.exec('COMMIT');
        return results;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      }
    },
  };

  const memStore = new Map();
  const storage = {
    async put(key, body, options = {}) {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
      memStore.set(key, { body: buf, contentType: options.contentType || 'application/octet-stream' });
      return { key, size: buf.length };
    },
    async get(key) {
      const item = memStore.get(key);
      if (!item) return null;
      return { body: item.body, size: item.body.length, contentType: item.contentType };
    },
    async head(key) {
      const item = memStore.get(key);
      if (!item) return null;
      return { size: item.body.length, contentType: item.contentType };
    },
    async delete(key) {
      memStore.delete(key);
    },
  };

  const sessionSecret = crypto.randomBytes(32).toString('hex');
  const ipSalt = crypto.randomBytes(16).toString('hex');

  const ctx = {
    platform: 'node',
    env: {},
    executionCtx: null,
    db: wrappedDb,
    storage,
    ai: null,
    assets: null,
    publicDir: path.join(REPO_ROOT, 'public'),
    siteUrl: 'http://127.0.0.1:8787',
    secrets: {
      sessionSecret,
      turnstileSecret: '',
      turnstileSiteKey: '',
      geminiApiKey: '',
      openaiApiKey: '',
      anthropicApiKey: '',
      ipSalt,
    },
  };

  return {
    db,
    ctx,
    close() {
      db.close();
    },
  };
}

async function startIsolatedVyploServer(ctx) {
  const server = http.createServer(async (req, res) => {
    try {
      const rawUrl = req.url || '/';
      const fullUrl = new URL(rawUrl, ctx.siteUrl);
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const chunks = [];
      if (hasBody) {
        for await (const chunk of req) chunks.push(chunk);
      }
      const headers = { ...req.headers, 'x-vyplo-remote-addr': req.socket?.remoteAddress || '127.0.0.1' };
      const webReq = new Request(fullUrl.toString(), {
        method: req.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
      });
      const webResp = await handleRequest(webReq, ctx);
      res.statusCode = webResp.status;
      webResp.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      if (webResp.body && req.method !== 'HEAD') {
        res.end(Buffer.from(await webResp.arrayBuffer()));
      } else {
        res.end();
      }
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Internal Server Error' }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const addr = server.address();
  assert.ok(addr && typeof addr === 'object' && typeof addr.port === 'number');
  const port = addr.port;
  ctx.siteUrl = `http://localhost:${port}`;

  return {
    port,
    server,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('1. Lot 9B Stack Detection across Next.js App/Pages, Vite React, Astro & Static HTML', () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-stack-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };

  try {
    // 1) Next.js App Router (TypeScript + pnpm + src/app/ + next.config.mjs)
    const nextAppDir = mk('next-app');
    writeText(
      path.join(nextAppDir, 'package.json'),
      JSON.stringify({ name: 'next-app', type: 'module', dependencies: { next: '15.2.0', react: '19.0.0' } }, null, 2)
    );
    writeText(path.join(nextAppDir, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }\n');
    writeText(path.join(nextAppDir, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    writeText(path.join(nextAppDir, 'next.config.mjs'), 'export default {};\n');
    fs.mkdirSync(path.join(nextAppDir, 'src', 'app'), { recursive: true });

    const sNextApp = detectProjectStack(nextAppDir);
    assert.equal(sNextApp.framework, 'nextjs-app');
    assert.equal(sNextApp.language, 'ts');
    assert.equal(sNextApp.packageManager, 'pnpm');
    assert.equal(sNextApp.srcRoot, 'src');
    assert.equal(sNextApp.configFile, 'next.config.mjs');
    assert.equal(sNextApp.envPrefix, 'NEXT_PUBLIC_');
    assert.equal(sNextApp.envFile, '.env.local');
    assert.equal(sNextApp.hasPackageJson, true);
    assert.equal(sNextApp.isModule, true);

    // 2) Next.js Pages Router (JavaScript + yarn + pages/ + next.config.js)
    const nextPagesDir = mk('next-pages');
    writeText(
      path.join(nextPagesDir, 'package.json'),
      JSON.stringify({ name: 'next-pages', dependencies: { next: '14.2.0', react: '18.3.1' } }, null, 2)
    );
    writeText(path.join(nextPagesDir, 'yarn.lock'), '# yarn lockfile v1\n');
    writeText(path.join(nextPagesDir, 'next.config.js'), 'module.exports = {};\n');
    fs.mkdirSync(path.join(nextPagesDir, 'pages'), { recursive: true });

    const sNextPages = detectProjectStack(nextPagesDir);
    assert.equal(sNextPages.framework, 'nextjs-pages');
    assert.equal(sNextPages.language, 'js');
    assert.equal(sNextPages.packageManager, 'yarn');
    assert.equal(sNextPages.srcRoot, '.');
    assert.equal(sNextPages.configFile, 'next.config.js');
    assert.equal(sNextPages.envPrefix, 'NEXT_PUBLIC_');
    assert.equal(sNextPages.envFile, '.env.local');
    assert.equal(sNextPages.hasPackageJson, true);
    assert.equal(sNextPages.isModule, false);

    // 3) Vite + React (TypeScript + bun + src/ + vite.config.ts)
    const viteDir = mk('vite-react');
    writeText(
      path.join(viteDir, 'package.json'),
      JSON.stringify(
        { name: 'vite-react', type: 'module', dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } },
        null,
        2
      )
    );
    writeText(path.join(viteDir, 'bun.lock'), '{}\n');
    writeText(path.join(viteDir, 'vite.config.ts'), 'export default {};\n');
    fs.mkdirSync(path.join(viteDir, 'src'), { recursive: true });

    const sVite = detectProjectStack(viteDir);
    assert.equal(sVite.framework, 'vite-react');
    assert.equal(sVite.language, 'ts');
    assert.equal(sVite.packageManager, 'bun');
    assert.equal(sVite.srcRoot, 'src');
    assert.equal(sVite.configFile, 'vite.config.ts');
    assert.equal(sVite.envPrefix, 'VITE_');
    assert.equal(sVite.envFile, '.env.local');
    assert.equal(sVite.hasPackageJson, true);

    // 4) Astro (JavaScript + npm + src/ + astro.config.mjs)
    const astroDir = mk('astro');
    writeText(
      path.join(astroDir, 'package.json'),
      JSON.stringify({ name: 'astro-site', type: 'module', dependencies: { astro: '5.1.0' } }, null, 2)
    );
    writeText(path.join(astroDir, 'package-lock.json'), '{ "lockfileVersion": 3 }\n');
    writeText(path.join(astroDir, 'astro.config.mjs'), 'export default {};\n');
    fs.mkdirSync(path.join(astroDir, 'src'), { recursive: true });

    const sAstro = detectProjectStack(astroDir);
    assert.equal(sAstro.framework, 'astro');
    assert.equal(sAstro.language, 'js');
    assert.equal(sAstro.packageManager, 'npm');
    assert.equal(sAstro.srcRoot, 'src');
    assert.equal(sAstro.configFile, 'astro.config.mjs');
    assert.equal(sAstro.envPrefix, 'PUBLIC_');
    assert.equal(sAstro.envFile, '.env');
    assert.equal(sAstro.hasPackageJson, true);

    // 5) Static HTML (plain HTML, no package.json, no framework config)
    const htmlDir = mk('static-html');
    writeText(path.join(htmlDir, 'index.html'), '<!doctype html><html><body><h1>Static</h1></body></html>\n');

    const sHtml = detectProjectStack(htmlDir);
    assert.equal(sHtml.framework, 'static-html');
    assert.equal(sHtml.language, 'js');
    assert.equal(sHtml.packageManager, 'npm');
    assert.equal(sHtml.srcRoot, '.');
    assert.equal(sHtml.configFile, null);
    assert.equal(sHtml.envPrefix, '');
    assert.equal(sHtml.envFile, '.env');
    assert.equal(sHtml.hasPackageJson, false);
  } finally {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('2. Lot 9B Proxy Patching (.bak, Idempotency, Exotic Fallback) & Live Proxy Helper Execution', async () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-proxy-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  const prevVyploUrlEnv = process.env.VYPLO_URL;
  delete process.env.VYPLO_URL;

  try {
    // ------------------------------------------------------------------------
    // A. Next.js App Router TS (ESM next.config.mjs + array rewrites + trailing comment)
    // ------------------------------------------------------------------------
    const nextEsmDir = mk('next-esm');
    writeText(
      path.join(nextEsmDir, 'package.json'),
      JSON.stringify({ name: 'next-esm', type: 'module', dependencies: { next: '15.0.0' }, scripts: { dev: 'next dev' } }, null, 2)
    );
    writeText(path.join(nextEsmDir, 'tsconfig.json'), '{}\n');
    fs.mkdirSync(path.join(nextEsmDir, 'src', 'app'), { recursive: true });

    const originalNextEsm = [
      '/** @type {import("next").NextConfig} */',
      'const nextConfig = {',
      '  reactStrictMode: true,',
      '  async rewrites() {',
      '    return [',
      "      { source: '/legacy-blog/:slug', destination: '/blog/:slug' },",
      '    ];',
      '  },',
      '};',
      '',
      'export default nextConfig; // trailing comment must remain intact',
      '',
    ].join('\n');
    const nextConfigPath = path.join(nextEsmDir, 'next.config.mjs');
    writeText(nextConfigPath, originalNextEsm);

    // Dry-run writes 0 files and leaves config untouched
    const treeBeforeDryRun = listTreeRelative(nextEsmDir);
    const dryRes = connectProject(nextEsmDir, {
      dryRun: true,
      vyploUrl: 'http://localhost:8791',
      defaultLang: 'en',
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.proxy.status, 'would_patch');
    assert.equal(dryRes.client.status, 'would_create');
    assert.equal(dryRes.env.status, 'would_create');
    assert.equal(dryRes.scripts.status, 'would_update');
    assert.deepEqual(listTreeRelative(nextEsmDir), treeBeforeDryRun, '--dry-run must write 0 files');
    assert.equal(fs.readFileSync(nextConfigPath, 'utf8'), originalNextEsm, '--dry-run must not modify next.config.mjs');
    assert.equal(fs.existsSync(`${nextConfigPath}.bak`), false, '--dry-run must not create .bak');

    // Live connectProject
    const liveRes = connectProject(nextEsmDir, {
      vyploUrl: 'http://localhost:8791',
      defaultLang: 'en',
    });
    assert.equal(liveRes.ok, true);
    assert.equal(liveRes.proxy.status, 'patched');
    assert.equal(liveRes.proxy.proxyFile, 'vyplo.proxy.mjs');
    assert.equal(liveRes.proxy.backupFile, 'next.config.mjs.bak');
    assert.equal(liveRes.client.file, 'src/lib/vyplo.ts');

    const bakPath = `${nextConfigPath}.bak`;
    const proxyHelperPath = path.join(nextEsmDir, 'vyplo.proxy.mjs');
    assert.equal(fs.existsSync(bakPath), true, 'next.config.mjs.bak must exist');
    assert.equal(fs.readFileSync(bakPath, 'utf8'), originalNextEsm, '.bak must match original file byte-for-byte');
    assert.equal(fs.existsSync(proxyHelperPath), true, 'vyplo.proxy.mjs must exist');

    const patchedNextContent = fs.readFileSync(nextConfigPath, 'utf8');
    assert.ok(patchedNextContent.includes('trailing comment must remain intact'), 'trailing comment should be preserved');
    checkJsSyntax(proxyHelperPath);
    checkJsSyntax(nextConfigPath);

    // Dynamically import patched next.config.mjs and execute rewrites()
    const importedNext = await import(`${pathToFileURL(nextConfigPath).href}?t=${Date.now()}`);
    const cfg = importedNext.default;
    assert.equal(cfg.reactStrictMode, true);
    const rulesObj = await cfg.rewrites();
    assert.ok(rulesObj && typeof rulesObj === 'object' && Array.isArray(rulesObj.beforeFiles), 'rewrites() must return beforeFiles object');
    const beforeRules = rulesObj.beforeFiles;
    const afterRules = Array.isArray(rulesObj.afterFiles) ? rulesObj.afterFiles : [];

    const requiredNextRoutes = [
      '/admin',
      '/admin/:path*',
      '/api/v1/:path*',
      '/media/:path*',
      '/preview/:path*',
      '/embed.js',
      '/forms/:path*',
      ...VYPLO_NEXT_REWRITE_PATHS,
    ];
    for (const route of requiredNextRoutes) {
      assert.ok(
        beforeRules.some((r) => r.source === route && r.destination === `http://localhost:8791${route}`),
        `Missing expected Vyplo beforeFiles rewrite for ${route}`
      );
    }
    assert.ok(
      afterRules.some((r) => r.source === '/legacy-blog/:slug' && r.destination === '/blog/:slug'),
      'Existing user rewrite rule must be preserved in afterFiles'
    );

    // Also verify object rewrites ({ beforeFiles, afterFiles, fallback }) and sync/async function configs
    const { withVyploProxy } = await import(`${pathToFileURL(proxyHelperPath).href}?t=${Date.now()}`);

    const objWrapped = withVyploProxy({
      poweredByHeader: false,
      async rewrites() {
        return {
          beforeFiles: [{ source: '/custom-before', destination: '/before-dest' }],
          afterFiles: [{ source: '/custom-after', destination: '/after-dest' }],
          fallback: [{ source: '/custom-fallback', destination: '/fallback-dest' }],
        };
      },
    });
    const objRewrites = await objWrapped.rewrites();
    assert.equal(objWrapped.poweredByHeader, false);
    assert.ok(Array.isArray(objRewrites.beforeFiles));
    assert.ok(objRewrites.beforeFiles.some((r) => r.source === '/admin' && r.destination === 'http://localhost:8791/admin'));
    assert.ok(objRewrites.beforeFiles.some((r) => r.source === '/custom-before' && r.destination === '/before-dest'));
    assert.deepEqual(objRewrites.afterFiles, [{ source: '/custom-after', destination: '/after-dest' }]);
    assert.deepEqual(objRewrites.fallback, [{ source: '/custom-fallback', destination: '/fallback-dest' }]);

    // Sync function config
    const syncFnWrapped = withVyploProxy((phase, opts) => ({
      phase,
      basePath: opts?.defaultConfig?.basePath,
      async rewrites() {
        return [{ source: '/sync-route', destination: '/sync-target' }];
      },
    }));
    const syncCfg = syncFnWrapped('phase-development-server', { defaultConfig: { basePath: '/docs' } });
    assert.equal(syncCfg.phase, 'phase-development-server');
    assert.equal(syncCfg.basePath, '/docs');
    const syncRules = await syncCfg.rewrites();
    assert.ok(syncRules.beforeFiles.some((r) => r.source === '/admin' && r.destination === 'http://localhost:8791/admin'));
    assert.ok(syncRules.afterFiles.some((r) => r.source === '/sync-route' && r.destination === '/sync-target'));

    // Async function config
    const asyncFnWrapped = withVyploProxy(async (phase) => ({
      asyncPhase: phase,
      async rewrites() {
        return [{ source: '/async-route', destination: '/async-target' }];
      },
    }));
    const asyncCfg = await asyncFnWrapped('phase-production-build', {});
    assert.equal(asyncCfg.asyncPhase, 'phase-production-build');
    const asyncRules = await asyncCfg.rewrites();
    assert.ok(asyncRules.beforeFiles.some((r) => r.source === '/api/v1/:path*' && r.destination === 'http://localhost:8791/api/v1/:path*'));
    assert.ok(asyncRules.afterFiles.some((r) => r.source === '/async-route' && r.destination === '/async-target'));

    // 2nd run must be 100% idempotent (already_configured, original .bak untouched)
    const bakStatBefore = fs.statSync(bakPath);
    const secondRes = connectProject(nextEsmDir, {
      vyploUrl: 'http://localhost:8791',
      defaultLang: 'en',
    });
    assert.equal(secondRes.proxy.status, 'already_configured');
    assert.equal(secondRes.proxy.backupFile, null);
    assert.equal(secondRes.client.status, 'already_configured');
    assert.equal(secondRes.env.status, 'already_configured');
    assert.equal(secondRes.scripts.status, 'already_configured');
    assert.equal(fs.readFileSync(nextConfigPath, 'utf8'), patchedNextContent);
    assert.equal(fs.readFileSync(bakPath, 'utf8'), originalNextEsm);
    assert.equal(fs.statSync(bakPath).mtimeMs, bakStatBefore.mtimeMs, 'Original .bak must not be overwritten');

    // ------------------------------------------------------------------------
    // B. Next.js Pages Router CJS (next.config.js without "type": "module")
    // ------------------------------------------------------------------------
    const nextCjsDir = mk('next-cjs');
    writeText(
      path.join(nextCjsDir, 'package.json'),
      JSON.stringify({ name: 'next-cjs', dependencies: { next: '14.2.0' } }, null, 2)
    );
    fs.mkdirSync(path.join(nextCjsDir, 'pages'), { recursive: true });
    const cjsConfigPath = path.join(nextCjsDir, 'next.config.js');
    writeText(
      cjsConfigPath,
      [
        'const nextConfig = {',
        '  images: { unoptimized: true },',
        '  async rewrites() {',
        "    return [{ source: '/old-pages', destination: '/new-pages' }];",
        '  },',
        '};',
        'module.exports = nextConfig;',
        '',
      ].join('\n')
    );

    const cjsRes = connectProject(nextCjsDir, { vyploUrl: 'http://localhost:8792' });
    assert.equal(cjsRes.proxy.status, 'patched');
    assert.equal(cjsRes.proxy.proxyFile, 'vyplo.proxy.cjs');
    assert.equal(cjsRes.proxy.backupFile, 'next.config.js.bak');

    const cjsProxyPath = path.join(nextCjsDir, 'vyplo.proxy.cjs');
    assert.equal(fs.existsSync(cjsProxyPath), true);
    checkJsSyntax(cjsProxyPath);
    checkJsSyntax(cjsConfigPath);

    const localRequire = createRequire(import.meta.url);
    const loadedCjsCfg = localRequire(cjsConfigPath);
    assert.equal(loadedCjsCfg.images.unoptimized, true);
    const cjsRules = await loadedCjsCfg.rewrites();
    assert.ok(cjsRules.beforeFiles.some((r) => r.source === '/admin' && r.destination === 'http://localhost:8792/admin'));
    assert.ok(cjsRules.beforeFiles.some((r) => r.source === '/forms/:path*' && r.destination === 'http://localhost:8792/forms/:path*'));
    assert.ok(cjsRules.afterFiles.some((r) => r.source === '/old-pages' && r.destination === '/new-pages'));

    // ------------------------------------------------------------------------
    // C. Vite + React (vite.config.mjs with custom server.port & server.proxy)
    // ------------------------------------------------------------------------
    const viteDir = mk('vite-esm');
    writeText(
      path.join(viteDir, 'package.json'),
      JSON.stringify({ name: 'vite-esm', type: 'module', dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } }, null, 2)
    );
    fs.mkdirSync(path.join(viteDir, 'src'), { recursive: true });
    const viteConfigPath = path.join(viteDir, 'vite.config.mjs');
    writeText(
      viteConfigPath,
      [
        'export default {',
        '  server: {',
        '    port: 5179,',
        '    proxy: {',
        "      '/custom-api': { target: 'http://localhost:4000', changeOrigin: true },",
        '    },',
        '  },',
        '};',
        '',
      ].join('\n')
    );

    const viteRes = connectProject(viteDir, { vyploUrl: 'http://localhost:8793' });
    assert.equal(viteRes.proxy.status, 'patched');
    assert.equal(viteRes.proxy.proxyFile, 'vyplo.proxy.mjs');
    assert.equal(viteRes.proxy.backupFile, 'vite.config.mjs.bak');

    const viteProxyPath = path.join(viteDir, 'vyplo.proxy.mjs');
    checkJsSyntax(viteProxyPath);
    checkJsSyntax(viteConfigPath);

    const importedVite = await import(`${pathToFileURL(viteConfigPath).href}?t=${Date.now()}`);
    const viteCfg = importedVite.default;
    assert.equal(viteCfg.server.port, 5179, 'Custom server.port must be preserved');
    assert.deepEqual(
      viteCfg.server.proxy['/custom-api'],
      { target: 'http://localhost:4000', changeOrigin: true },
      'Custom server.proxy entry must be preserved'
    );
    for (const route of ['/admin', '/api/v1', '/media', '/embed.js', '/forms', ...VYPLO_VITE_PROXY_PATHS]) {
      assert.deepEqual(
        viteCfg.server.proxy[route],
        { target: 'http://localhost:8793', changeOrigin: true, xfwd: true },
        `Vite proxy route ${route} missing or misconfigured`
      );
    }

    // Verify withVyploViteProxy works on both sync and async function configs
    const { withVyploViteProxy } = await import(`${pathToFileURL(viteProxyPath).href}?t=${Date.now()}`);
    const syncViteFn = withVyploViteProxy(({ mode }) => ({
      mode,
      server: { port: 4123, proxy: { '/graphql': { target: 'http://localhost:9090', changeOrigin: false } } },
    }));
    const resolvedSyncVite = syncViteFn({ mode: 'development' });
    assert.equal(resolvedSyncVite.mode, 'development');
    assert.equal(resolvedSyncVite.server.port, 4123);
    assert.deepEqual(resolvedSyncVite.server.proxy['/graphql'], { target: 'http://localhost:9090', changeOrigin: false });
    assert.deepEqual(resolvedSyncVite.server.proxy['/admin'], { target: 'http://localhost:8793', changeOrigin: true, xfwd: true });
    assert.deepEqual(resolvedSyncVite.server.proxy['/forms'], { target: 'http://localhost:8793', changeOrigin: true, xfwd: true });

    const asyncViteFn = withVyploViteProxy(async ({ command }) => ({
      command,
      server: { proxy: { '/ws': { target: 'ws://localhost:9091', ws: true } } },
    }));
    const resolvedAsyncVite = await asyncViteFn({ command: 'serve' });
    assert.equal(resolvedAsyncVite.command, 'serve');
    assert.deepEqual(resolvedAsyncVite.server.proxy['/ws'], { target: 'ws://localhost:9091', ws: true });
    assert.deepEqual(resolvedAsyncVite.server.proxy['/api/v1'], { target: 'http://localhost:8793', changeOrigin: true, xfwd: true });

    // ------------------------------------------------------------------------
    // D. Exotic Config (`export { myCfg as default }`) -> manual_snippet fallback
    // ------------------------------------------------------------------------
    const exoticDir = mk('next-exotic');
    writeText(
      path.join(exoticDir, 'package.json'),
      JSON.stringify({ name: 'next-exotic', type: 'module', dependencies: { next: '15.0.0' } }, null, 2)
    );
    fs.mkdirSync(path.join(exoticDir, 'src', 'app'), { recursive: true });
    const exoticConfigPath = path.join(exoticDir, 'next.config.mjs');
    const exoticOriginal = 'const myCfg = { reactStrictMode: true };\nexport { myCfg as default };\n';
    writeText(exoticConfigPath, exoticOriginal);

    const exoticRes = connectProject(exoticDir, { vyploUrl: 'http://localhost:8794' });
    assert.equal(exoticRes.proxy.status, 'manual_snippet');
    assert.equal(exoticRes.proxy.backupFile, null);
    assert.ok(typeof exoticRes.proxy.snippet === 'string' && exoticRes.proxy.snippet.includes('withVyploProxy'));
    assert.equal(fs.readFileSync(exoticConfigPath, 'utf8'), exoticOriginal, 'Exotic config must not be modified');
    assert.equal(fs.existsSync(`${exoticConfigPath}.bak`), false, 'Exotic fallback must not create .bak');
  } finally {
    if (prevVyploUrlEnv !== undefined) process.env.VYPLO_URL = prevVyploUrlEnv;
    else delete process.env.VYPLO_URL;
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('3. Lot 9B Generated Client SDK Live HTTP E2E against Vyplo + CLI Execution (Astro & Static HTML)', async () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-e2e-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  const iso = createIsolatedEnv();
  let srv = null;
  const prevVyploUrlEnv = process.env.VYPLO_URL;
  delete process.env.VYPLO_URL;

  try {
    // Seed an isolated in-memory Vyplo instance with a category & published post
    const userIns = await iso.ctx.db.run(
      "INSERT INTO users (username, email, password_hash, role, display_name) VALUES ('admin', 'admin@vyplo.test', 'hash', 'admin', 'Admin')"
    );
    const catIns = await iso.ctx.db.run("INSERT INTO terms (taxonomy, post_count) VALUES ('category', 1)");
    await iso.ctx.db.run(
      "INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, 'en', 'engineering', 'Engineering', 'Edge architecture notes')",
      [catIns.lastRowId]
    );

    const postSlug = 'vyplo-connect-live-e2e';
    const postIns = await iso.ctx.db.run(
      "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, datetime('now'))",
      [userIns.lastRowId]
    );
    await iso.ctx.db.run(
      `INSERT INTO content_translations (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description)
       VALUES (?, 'en', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        postIns.lastRowId,
        postSlug,
        'Vyplo Connect E2E Title',
        'Zero-Dependency SDK',
        'End-to-end verification summary',
        '<h2>Architecture</h2><p>Connected live over HTTP to Vyplo CMS.</p><ul><li>Zero deps</li><li>Typed</li></ul>',
        'Architecture Connected live over HTTP to Vyplo CMS. Zero deps Typed',
        'Vyplo Connect SEO',
        'SEO description',
      ]
    );

    // Also seed a draft post to ensure public SDK calls never leak unpublished content
    const draftIns = await iso.ctx.db.run(
      "INSERT INTO content (post_type, status, author_id) VALUES ('post', 'draft', ?)",
      [userIns.lastRowId]
    );
    await iso.ctx.db.run(
      "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'secret-draft', 'Unpublished Draft', '<p>Secret</p>', 'Secret')",
      [draftIns.lastRowId]
    );

    srv = await startIsolatedVyploServer(iso.ctx);
    const ephemeralPort = srv.port;
    const expectedBaseUrl = `http://localhost:${ephemeralPort}`;

    // Clean CLI child env so ambient VYPLO_URL never interferes
    const cliEnv = { ...process.env };
    delete cliEnv.VYPLO_URL;

    // ------------------------------------------------------------------------
    // A. Vite JS Project via CLI (`node bin/cli.js connect <viteDir> --yes --port <port> --lang en --agent all`)
    // ------------------------------------------------------------------------
    const viteDir = mk('vite-cli');
    writeText(
      path.join(viteDir, 'package.json'),
      JSON.stringify(
        {
          name: 'vite-live-e2e',
          type: 'module',
          scripts: { dev: 'vite', build: 'vite build' },
          dependencies: { react: '19.0.0' },
          devDependencies: { vite: '6.0.0' },
        },
        null,
        2
      ) + '\n'
    );
    fs.mkdirSync(path.join(viteDir, 'src'), { recursive: true });
    writeText(path.join(viteDir, 'vite.config.mjs'), 'export default { server: { port: 5173 } };\n');
    writeText(path.join(viteDir, '.env.local'), 'DATABASE_URL=secret_keep_me\n');

    const cliOut = execFileSync(
      process.execPath,
      [CLI_PATH, 'connect', viteDir, '--yes', '--port', String(ephemeralPort), '--lang', 'en', '--agent', 'all'],
      { encoding: 'utf8', env: cliEnv }
    );
    assert.ok(cliOut.includes('Frontend Connected to Vyplo CMS'));

    // Verify .env.local preserves pre-existing secrets and adds VYPLO_URL + VITE_VYPLO_URL
    const envLocal = fs.readFileSync(path.join(viteDir, '.env.local'), 'utf8');
    assert.ok(envLocal.includes('DATABASE_URL=secret_keep_me'), 'Pre-existing secret must be preserved');
    assert.ok(envLocal.includes(`VYPLO_URL=${expectedBaseUrl}`), 'VYPLO_URL must be added');
    assert.ok(envLocal.includes(`VITE_VYPLO_URL=${expectedBaseUrl}`), 'VITE_VYPLO_URL must be added');
    assert.ok(envLocal.includes('VYPLO_DEFAULT_LANG=en'), 'VYPLO_DEFAULT_LANG must be added');

    // Verify package.json preserves existing scripts and adds vyplo + vyplo:types
    const updatedPkg = JSON.parse(fs.readFileSync(path.join(viteDir, 'package.json'), 'utf8'));
    assert.equal(updatedPkg.scripts.dev, 'vite');
    assert.equal(updatedPkg.scripts.build, 'vite build');
    assert.equal(updatedPkg.scripts.vyplo, 'npx vyplo@latest start');
    assert.equal(updatedPkg.scripts['vyplo:types'], `npx vyplo@latest types --url ${expectedBaseUrl} --out src/lib/vyplo.d.ts`);

    // Verify all AI coding agent configs created
    const rootMcp = JSON.parse(fs.readFileSync(path.join(viteDir, '.mcp.json'), 'utf8'));
    const cursorMcp = JSON.parse(fs.readFileSync(path.join(viteDir, '.cursor', 'mcp.json'), 'utf8'));
    assert.equal(rootMcp.mcpServers.vyplo.url, `${expectedBaseUrl}/mcp`);
    assert.equal(cursorMcp.mcpServers.vyplo.url, `${expectedBaseUrl}/mcp`);
    assert.ok(fs.readFileSync(path.join(viteDir, 'AGENTS.md'), 'utf8').includes(expectedBaseUrl));
    assert.ok(fs.readFileSync(path.join(viteDir, 'CLAUDE.md'), 'utf8').includes(expectedBaseUrl));

    // Dynamically import generated src/lib/vyplo.js and execute real live HTTP calls
    const sdkPath = path.join(viteDir, 'src', 'lib', 'vyplo.js');
    checkJsSyntax(sdkPath);
    const sdk = await import(`${pathToFileURL(sdkPath).href}?t=${Date.now()}`);
    assert.equal(sdk.VYPLO_URL, expectedBaseUrl);

    const postsList = await sdk.getPosts({ lang: 'en' });
    assert.equal(postsList.ok, true);
    assert.equal(postsList.lang, 'en');
    assert.equal(postsList.total, 1, 'Only published posts should be returned');
    assert.equal(postsList.count, 1);
    assert.equal(postsList.data[0].slug, postSlug);
    assert.equal(postsList.data[0].title, 'Vyplo Connect E2E Title');

    const singlePost = await sdk.getPost(postSlug, { lang: 'en' });
    assert.ok(singlePost, 'getPost must return the seeded published post');
    assert.equal(singlePost.slug, postSlug);
    assert.equal(singlePost.title, 'Vyplo Connect E2E Title');
    assert.ok(singlePost.body_html.includes('Connected live over HTTP to Vyplo CMS.'));
    assert.equal(singlePost.blocks, undefined, 'blocks should only be included when format=blocks');

    const blockPost = await sdk.getPost(postSlug, { lang: 'en', format: 'blocks' });
    assert.ok(blockPost && Array.isArray(blockPost.blocks), 'format=blocks must return structured blocks array');
    assert.ok(
      blockPost.blocks.some((b) => b.type === 'heading' && b.level === 2 && b.text === 'Architecture'),
      'Expected h2 heading block'
    );
    assert.ok(
      blockPost.blocks.some((b) => b.type === 'paragraph' && b.text === 'Connected live over HTTP to Vyplo CMS.'),
      'Expected paragraph block'
    );
    assert.ok(
      blockPost.blocks.some((b) => b.type === 'list' && b.style === 'unordered' && b.items.includes('Zero deps')),
      'Expected unordered list block'
    );

    const missingPost = await sdk.getPost('non-existent-slug', { lang: 'en' });
    assert.equal(missingPost, null, '404 post lookup must resolve cleanly to null');

    const categories = await sdk.getCategories({ lang: 'en' });
    assert.ok(Array.isArray(categories));
    assert.equal(categories.length, 1);
    assert.equal(categories[0].slug, 'engineering');
    assert.equal(categories[0].name, 'Engineering');

    assert.equal(sdk.getMediaUrl('/media/test.png'), `${expectedBaseUrl}/media/test.png`);
    assert.equal(sdk.getMediaUrl('uploads/hero.webp'), `${expectedBaseUrl}/media/uploads/hero.webp`);
    assert.equal(sdk.getMediaUrl('https://cdn.example.com/a.png'), 'https://cdn.example.com/a.png');
    assert.equal(sdk.getMediaUrl(null), '');

    // ------------------------------------------------------------------------
    // B. Astro CLI Execution (PUBLIC_VYPLO_URL, .env, vyplo.proxy.mjs)
    // ------------------------------------------------------------------------
    const astroDir = mk('astro-cli');
    writeText(
      path.join(astroDir, 'package.json'),
      JSON.stringify({ name: 'astro-e2e', type: 'module', dependencies: { astro: '5.1.0' } }, null, 2) + '\n'
    );
    fs.mkdirSync(path.join(astroDir, 'src'), { recursive: true });
    writeText(path.join(astroDir, 'astro.config.mjs'), 'export default {};\n');

    execFileSync(
      process.execPath,
      [CLI_PATH, 'connect', astroDir, '--yes', '--url', 'http://localhost:8795', '--lang', 'fr'],
      { encoding: 'utf8', env: cliEnv }
    );

    const astroEnvPath = path.join(astroDir, '.env');
    assert.equal(fs.existsSync(astroEnvPath), true, 'Astro must write .env');
    const astroEnv = fs.readFileSync(astroEnvPath, 'utf8');
    assert.ok(astroEnv.includes('VYPLO_URL=http://localhost:8795'));
    assert.ok(astroEnv.includes('PUBLIC_VYPLO_URL=http://localhost:8795'));
    assert.ok(astroEnv.includes('VYPLO_DEFAULT_LANG=fr'));

    const astroProxyPath = path.join(astroDir, 'vyplo.proxy.mjs');
    assert.equal(fs.existsSync(astroProxyPath), true, 'Astro must generate vyplo.proxy.mjs');
    checkJsSyntax(astroProxyPath);
    assert.ok(fs.readFileSync(astroProxyPath, 'utf8').includes('withVyploViteProxy'));

    const astroClientPath = path.join(astroDir, 'src', 'lib', 'vyplo.js');
    assert.equal(fs.existsSync(astroClientPath), true);
    checkJsSyntax(astroClientPath);
    assert.ok(fs.readFileSync(astroClientPath, 'utf8').includes('PUBLIC_VYPLO_URL'));

    // ------------------------------------------------------------------------
    // C. Static HTML CLI Execution (vyplo-embed-snippet.html, vyplo-client.js)
    // ------------------------------------------------------------------------
    const htmlDir = mk('html-cli');
    const origHtml = '<!doctype html><html><body><h1>My Static Site</h1></body></html>\n';
    writeText(path.join(htmlDir, 'index.html'), origHtml);

    execFileSync(
      process.execPath,
      [CLI_PATH, 'connect', htmlDir, '--yes', '--url', 'http://localhost:8796', '--lang', 'es'],
      { encoding: 'utf8', env: cliEnv }
    );

    const snippetPath = path.join(htmlDir, 'vyplo-embed-snippet.html');
    const htmlClientPath = path.join(htmlDir, 'vyplo-client.js');
    assert.equal(fs.existsSync(snippetPath), true, 'Static HTML must create vyplo-embed-snippet.html');
    assert.equal(fs.existsSync(htmlClientPath), true, 'Static HTML must create vyplo-client.js');
    checkJsSyntax(htmlClientPath);

    const snippetHtml = fs.readFileSync(snippetPath, 'utf8');
    assert.ok(snippetHtml.includes('src="http://localhost:8796/embed.js"'));
    assert.ok(snippetHtml.includes('data-vyplo-site="http://localhost:8796"'));
    assert.ok(snippetHtml.includes('data-vyplo-lang="es"'));
    assert.equal(fs.readFileSync(path.join(htmlDir, 'index.html'), 'utf8'), origHtml, 'Existing index.html must stay untouched');
  } finally {
    if (prevVyploUrlEnv !== undefined) process.env.VYPLO_URL = prevVyploUrlEnv;
    else delete process.env.VYPLO_URL;
    if (srv) await srv.close();
    iso.close();
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('4. Lot 9B Security: URL Code-Injection Blocking, Lang Validation, Secret Preservation & Symlink/Traversal Refusal', () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-sec-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };

  try {
    // ------------------------------------------------------------------------
    // A. validateVyploUrl rejects code injection, credentials, non-http, newlines, query/hash
    // ------------------------------------------------------------------------
    const maliciousUrls = [
      "http://evil.com';process.exit(1);//",
      'http://evil.com`${alert(1)}`',
      'http://user:pass@evil.com',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'http://evil.com\nFAKE=1',
      'http://evil.com\r\nINJECT=1',
      'http://evil.com?foo=bar',
      'http://evil.com#fragment',
      'http://evil.com$(whoami)',
      '   ',
      '',
    ];
    for (const badUrl of maliciousUrls) {
      assert.throws(
        () => validateVyploUrl(badUrl),
        /Invalid Vyplo URL/i,
        `validateVyploUrl must reject malicious URL: ${JSON.stringify(badUrl)}`
      );
    }
    assert.throws(() => validateVyploUrl(null), /Invalid Vyplo URL/i);
    assert.equal(validateVyploUrl('https://cms.vyplo.dev///'), 'https://cms.vyplo.dev');
    assert.equal(validateVyploUrl('http://localhost:8787/'), 'http://localhost:8787');

    // ------------------------------------------------------------------------
    // B. validateLang rejects traversal, shell/code injection & unknown codes
    // ------------------------------------------------------------------------
    for (const badLang of ['../etc', 'en;rm -rf', 'xx', 'klingon', 'en\nFAKE=1', '', null]) {
      assert.throws(
        () => validateLang(badLang),
        /Unsupported language/i,
        `validateLang must reject: ${JSON.stringify(badLang)}`
      );
    }
    for (const okLang of SUPPORTED_LANGS) {
      assert.equal(validateLang(` ${okLang.toUpperCase()} `), okLang);
    }

    // ------------------------------------------------------------------------
    // C. Secret preservation: existing secrets & existing VYPLO_URL must never be overwritten
    // ------------------------------------------------------------------------
    const secretDir = mk('secrets');
    writeText(
      path.join(secretDir, 'package.json'),
      JSON.stringify({ name: 'secret-app', type: 'module', dependencies: { next: '15.0.0' } }, null, 2)
    );
    fs.mkdirSync(path.join(secretDir, 'src', 'app'), { recursive: true });
    writeText(path.join(secretDir, 'next.config.mjs'), 'export default {};\n');
    const preExistingEnv = [
      'DATABASE_URL=postgres://user:topsecret@db.internal/app',
      'STRIPE_SECRET_KEY=sk_live_never_overwrite',
      'VYPLO_URL=https://existing-prod.example.com',
      '',
    ].join('\n');
    const secretEnvPath = path.join(secretDir, '.env.local');
    writeText(secretEnvPath, preExistingEnv);

    connectProject(secretDir, { vyploUrl: 'http://localhost:8787', defaultLang: 'en' });
    const mergedEnv = fs.readFileSync(secretEnvPath, 'utf8');
    assert.ok(mergedEnv.includes('DATABASE_URL=postgres://user:topsecret@db.internal/app'));
    assert.ok(mergedEnv.includes('STRIPE_SECRET_KEY=sk_live_never_overwrite'));
    assert.ok(mergedEnv.includes('VYPLO_URL=https://existing-prod.example.com'), 'Existing VYPLO_URL must not be overwritten');
    assert.equal(
      mergedEnv.match(/^VYPLO_URL=/gm)?.length,
      1,
      'Must not duplicate an already-defined VYPLO_URL key'
    );
    assert.ok(mergedEnv.includes('NEXT_PUBLIC_VYPLO_URL=http://localhost:8787'));

    // ------------------------------------------------------------------------
    // D. Symlink / Junction Traversal Refusal (src/ directory & .env.local target)
    // ------------------------------------------------------------------------
    const outsideDir = mk('outside');
    const outsideSecretPath = path.join(outsideDir, 'host-secret.txt');
    writeText(outsideSecretPath, 'HOST_SECRET_DO_NOT_TOUCH=1\n');

    // D1a. Symlinked/junctioned src/ directory: detectProjectStack ignores symlinked src/
    //      so connectProject NEVER traverses outside the workspace via src/
    const symSrcProj = mk('symlink-src');
    writeText(
      path.join(symSrcProj, 'package.json'),
      JSON.stringify({ name: 'sym-src', type: 'module', dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } }, null, 2)
    );
    writeText(path.join(symSrcProj, 'vite.config.mjs'), 'export default {};\n');
    fs.symlinkSync(outsideDir, path.join(symSrcProj, 'src'), process.platform === 'win32' ? 'junction' : 'dir');

    const symSrcStack = detectProjectStack(symSrcProj);
    assert.equal(symSrcStack.srcRoot, '.', 'detectProjectStack must not treat symlinked src/ as a real directory');
    connectProject(symSrcProj, { vyploUrl: 'http://localhost:8787', noProxy: true });
    assert.equal(fs.existsSync(path.join(outsideDir, 'lib', 'vyplo.js')), false, 'Nothing may be written through symlinked src/');
    assert.equal(fs.existsSync(path.join(outsideDir, 'vyplo.js')), false, 'Nothing may be written into outside symlink target');

    // D1b. Real src/ with symlinked/junctioned src/lib/ -> connectProject must throw & refuse write
    const symSrcLibProj = mk('symlink-srclib');
    writeText(
      path.join(symSrcLibProj, 'package.json'),
      JSON.stringify({ name: 'sym-srclib', type: 'module', dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } }, null, 2)
    );
    writeText(path.join(symSrcLibProj, 'vite.config.mjs'), 'export default {};\n');
    fs.mkdirSync(path.join(symSrcLibProj, 'src'), { recursive: true });
    fs.symlinkSync(outsideDir, path.join(symSrcLibProj, 'src', 'lib'), process.platform === 'win32' ? 'junction' : 'dir');

    assert.throws(
      () => connectProject(symSrcLibProj, { vyploUrl: 'http://localhost:8787', noProxy: true }),
      /symbolic link/i,
      'connectProject must refuse writing SDK through a symlinked/junctioned src/lib/ directory'
    );
    assert.equal(fs.existsSync(path.join(outsideDir, 'vyplo.js')), false, 'Nothing may be written outside project root via src/lib/');

    // D2. Symlinked .env.local (file symlink when OS permits, falling back to junction on unprivileged Windows)
    const symEnvProj = mk('symlink-env');
    writeText(
      path.join(symEnvProj, 'package.json'),
      JSON.stringify({ name: 'sym-env', type: 'module', dependencies: { next: '15.0.0' } }, null, 2)
    );
    fs.mkdirSync(path.join(symEnvProj, 'src', 'app'), { recursive: true });
    writeText(path.join(symEnvProj, 'next.config.mjs'), 'export default {};\n');
    const envLinkPath = path.join(symEnvProj, '.env.local');
    try {
      fs.symlinkSync(outsideSecretPath, envLinkPath, 'file');
    } catch (err) {
      if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EACCES')) {
        fs.symlinkSync(outsideDir, envLinkPath, 'junction');
      } else {
        throw err;
      }
    }

    assert.throws(
      () => connectProject(symEnvProj, { vyploUrl: 'http://localhost:8787', noProxy: true }),
      /symbolic link/i,
      'connectProject must refuse modifying a symlinked .env.local'
    );
    assert.equal(
      fs.readFileSync(outsideSecretPath, 'utf8'),
      'HOST_SECRET_DO_NOT_TOUCH=1\n',
      'Outside symlink target must remain completely untouched'
    );

    // D3. NUL-byte path traversal attempt in targetDir
    assert.throws(() => connectProject(`${secretDir}\0evil`), /Invalid target directory/i);

    // ------------------------------------------------------------------------
    // E. CLI exits non-zero and writes 0 files on malicious --url
    // ------------------------------------------------------------------------
    const malDir = mk('cli-malicious');
    const origPkg = JSON.stringify({ name: 'mal-check', type: 'module', dependencies: { next: '15.0.0' } }, null, 2) + '\n';
    writeText(path.join(malDir, 'package.json'), origPkg);
    const beforeFiles = listTreeRelative(malDir);

    const cliEnv = { ...process.env };
    delete cliEnv.VYPLO_URL;
    const cliRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'connect', malDir, '--yes', '--url', "http://evil.com';alert(1)//"],
      { encoding: 'utf8', env: cliEnv }
    );

    assert.notEqual(cliRes.status, 0, 'CLI must exit with non-zero status on malicious URL');
    assert.match(cliRes.stderr || '', /Invalid Vyplo URL/i);
    assert.deepEqual(listTreeRelative(malDir), beforeFiles, 'CLI must write 0 files when URL validation fails');
    assert.equal(fs.readFileSync(path.join(malDir, 'package.json'), 'utf8'), origPkg);
  } finally {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('5. Astro 5 Smart Proxy Patching, Post URL Pattern Auto-Detection, Headless PORT/.env & Content Layer Loaders', async () => {
  const iso = createIsolatedEnv();
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-astro5-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  let srv = null;

  try {
    // Seed a published post & page in isolated Vyplo DB for live Astro Content Layer loader test
    const now = '2026-12-07 00:00:00';
    const postIns = await iso.ctx.db.run(
      "INSERT INTO content (post_type, status, published_at, created_at, updated_at) VALUES ('post', 'published', ?, ?, ?)",
      [now, now, now]
    );
    await iso.ctx.db.run(
      `INSERT INTO content_translations
        (content_id, lang, slug, title, summary, body_html, body_text, seo_title, seo_description, updated_at)
       VALUES (?, 'en', 'astro-edge-cms', 'Astro Edge CMS', 'Fast Astro loader guide', '<p>Astro Content Layer works!</p>', 'Astro Content Layer works!', 'Astro Edge CMS', 'Fast Astro loader guide', ?)`,
      [postIns.lastRowId, now]
    );
    const pageIns = await iso.ctx.db.run(
      "INSERT INTO content (post_type, status, published_at, created_at, updated_at) VALUES ('page', 'published', ?, ?, ?)",
      [now, now, now]
    );
    await iso.ctx.db.run(
      `INSERT INTO content_translations
        (content_id, lang, slug, title, summary, body_html, body_text, updated_at)
       VALUES (?, 'en', 'about-astro', 'About Astro', 'About page', '<p>About us</p>', 'About us', ?)`,
      [pageIns.lastRowId, now]
    );

    srv = await startIsolatedVyploServer(iso.ctx);
    const srvBaseUrl = `http://localhost:${srv.port}`;

    // 1. Astro 5 project with existing vite: { ssr: { external: ['payload'] } } & /blog/[category]/[slug].astro
    const astroDir = mk('ssr-site');
    writeText(
      path.join(astroDir, 'package.json'),
      JSON.stringify(
        {
          name: 'astro-traffic-letter',
          type: 'module',
          scripts: { dev: 'astro dev', build: 'astro build' },
          dependencies: { astro: '5.5.0', '@astrojs/cloudflare': '12.0.0' },
        },
        null,
        2
      ) + '\n'
    );
    const origAstroConfig = [
      "import { defineConfig } from 'astro/config';",
      '',
      'export default defineConfig({',
      "  output: 'server',",
      '  vite: {',
      "    ssr: { external: ['payload', 'sharp'] },",
      '  },',
      '});',
      '',
    ].join('\n');
    const astroConfigPath = path.join(astroDir, 'astro.config.mjs');
    writeText(astroConfigPath, origAstroConfig);
    writeText(path.join(astroDir, 'src', 'pages', 'blog', '[category]', '[slug].astro'), '---\n---\n<article />\n');

    assert.equal(detectPostUrlPattern(astroDir, 'astro'), '/blog/{category}/{slug}/');

    const res = connectProject(astroDir, {
      vyploUrl: srvBaseUrl,
      defaultLang: 'en',
      importContent: false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.postUrlPattern, '/blog/{category}/{slug}/');
    assert.equal(res.proxy.status, 'patched', 'Astro config with existing vite: { ... } must be auto-patched');
    assert.equal(res.proxy.backupFile, 'astro.config.mjs.bak');

    const patchedAstro = fs.readFileSync(astroConfigPath, 'utf8');
    assert.equal(fs.readFileSync(path.join(astroDir, 'astro.config.mjs.bak'), 'utf8'), origAstroConfig);
    assert.ok(patchedAstro.includes("import { withVyploViteProxy } from './vyplo.proxy.mjs';"));
    assert.ok(patchedAstro.includes('vite: withVyploViteProxy({'));
    assert.ok(patchedAstro.includes("external: ['payload', 'sharp']"), 'Existing vite.ssr.external must stay intact');
    checkJsSyntax(astroConfigPath);

    // Regression guard: proxy MUST NEVER hijack user's /assets/* folder (uses /_vyplo instead)
    const { getVyploViteProxyMap } = await import(`${pathToFileURL(path.join(astroDir, 'vyplo.proxy.mjs')).href}?t=${Date.now()}`);
    const proxyMap = getVyploViteProxyMap(srvBaseUrl);
    assert.equal(proxyMap['/assets'], undefined, 'Vyplo proxy must NEVER hijack /assets (breaks user site public/assets/* images & CSS)');
    assert.deepEqual(proxyMap['/_vyplo'], { target: srvBaseUrl, changeOrigin: true, xfwd: true }, 'Vyplo internal assets must proxy via /_vyplo');
    assert.equal(VYPLO_NEXT_REWRITE_PATHS.includes('/assets/:path*'), false, 'Next.js rewrites must NEVER hijack /assets/:path*');
    assert.equal(VYPLO_NEXT_REWRITE_PATHS.includes('/_vyplo/:path*'), true, 'Next.js rewrites must proxy /_vyplo/:path*');

    // 2nd run must be 100% idempotent
    const res2 = connectProject(astroDir, { vyploUrl: srvBaseUrl, defaultLang: 'en', importContent: false });
    assert.equal(res2.proxy.status, 'already_configured');
    assert.equal(fs.readFileSync(astroConfigPath, 'utf8'), patchedAstro);

    // .env must include VYPLO_PORT (not bare PORT, avoiding Nuxt/framework port hijack), SITE_URL, PUBLIC_VYPLO_URL & VYPLO_POST_URL_PATTERN in headless Astro mode
    const envContent = fs.readFileSync(path.join(astroDir, '.env'), 'utf8');
    const srvPort = String(srv.port);
    assert.ok(envContent.includes(`VYPLO_PORT=${srvPort}`), 'Headless .env must persist VYPLO_PORT for vyplo start');
    assert.ok(!/^PORT=/m.test(envContent), 'Headless .env must NOT write bare PORT= so framework dev servers keep their own port');
    assert.ok(envContent.includes(`SITE_URL=${srvBaseUrl}`), 'Headless .env must persist SITE_URL for vyplo start');
    assert.ok(envContent.includes('VYPLO_POST_URL_PATTERN=/blog/{category}/{slug}/'));

    // 2. Live execution of generated Astro 5 Content Layer Loaders (vyploPostsLoader & vyploPagesLoader)
    const astroSdkPath = path.join(astroDir, 'src', 'lib', 'vyplo.js');
    checkJsSyntax(astroSdkPath);
    const astroSdkText = fs.readFileSync(astroSdkPath, 'utf8');
    assert.ok(astroSdkText.includes('export function vyploPostsLoader'));
    assert.ok(astroSdkText.includes('export function vyploPagesLoader'));
    assert.ok(astroSdkText.includes('export function vyploCollectionLoader'));

    const astroSdk = await import(`${pathToFileURL(astroSdkPath).href}?t=${Date.now()}`);
    const storeMap = new Map();
    const fakeStore = {
      clear() { storeMap.clear(); },
      set(entry) { storeMap.set(entry.id, entry); },
    };
    const postsLoader = astroSdk.vyploPostsLoader({ lang: 'en', baseUrl: srvBaseUrl });
    assert.equal(postsLoader.name, 'vyplo-posts-loader');
    await postsLoader.load({ store: fakeStore });
    assert.equal(storeMap.size, 1);
    const loadedPost = storeMap.get('astro-edge-cms');
    assert.ok(loadedPost, 'vyploPostsLoader must store post keyed by slug');
    assert.equal(loadedPost.data.title, 'Astro Edge CMS');
    assert.equal(loadedPost.rendered.html, '<p>Astro Content Layer works!</p>');

    const pagesMap = new Map();
    const pagesLoader = astroSdk.vyploPagesLoader({ lang: 'en', baseUrl: srvBaseUrl });
    await pagesLoader.load({
      store: { clear() { pagesMap.clear(); }, set(entry) { pagesMap.set(entry.id, entry); } },
    });
    assert.equal(pagesMap.get('about-astro')?.data?.title, 'About Astro');

    // 3. resolveEntryPublicUrl across headless, static_host & fullstack modes
    const headlessWithFrontend = resolveEntryPublicUrl(
      { site_mode: 'headless', frontend_url: 'http://localhost:4321/', post_url_pattern: '/blog/{category}/{slug}/', url_mode: 'root' },
      { postType: 'post', lang: 'en', slug: 'my-post', categorySlug: 'make-money-online' }
    );
    assert.equal(headlessWithFrontend.href, 'http://localhost:4321/blog/make-money-online/my-post/');
    assert.equal(headlessWithFrontend.displayPath, '/blog/make-money-online/my-post/');

    const headlessNoFrontend = resolveEntryPublicUrl(
      { site_mode: 'headless', frontend_url: '', post_url_pattern: '/blog/{category}/{slug}/', url_mode: 'root' },
      { postType: 'post', lang: 'en', slug: 'my-post', categorySlug: 'make-money-online' }
    );
    assert.equal(headlessNoFrontend.href, '', 'Headless without frontend_url must not emit a broken Vyplo link');
    assert.equal(headlessNoFrontend.displayPath, '/blog/make-money-online/my-post/');

    const fullstackPrefixed = resolveEntryPublicUrl(
      { site_mode: 'fullstack', url_mode: 'prefixed', default_lang: 'en', post_url_pattern: '' },
      { postType: 'post', lang: 'fr', slug: 'bonjour' }
    );
    assert.equal(fullstackPrefixed.href, '/fr/bonjour');
    assert.equal(fullstackPrefixed.displayPath, '/fr/bonjour');
  } finally {
    if (srv) await srv.close();
    iso.close();
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('6. Vite React+TS Custom Port (8080), React Router /blog/:slug, vyplo.proxy.d.mts, import.meta.glob & .env.local loading', async () => {
  const tmpDir = makeTempDir('vyplo-connect-vite-ts-');
  let child = null;
  try {
    writeText(
      path.join(tmpDir, 'package.json'),
      JSON.stringify(
        {
          name: 'lovable-vite-app',
          type: 'module',
          scripts: { dev: 'vite', build: 'tsc -b && vite build' },
          dependencies: { react: '^18.3.0', 'react-router-dom': '^6.28.0' },
          devDependencies: { vite: '^5.4.0', typescript: '^5.6.0' },
        },
        null,
        2
      )
    );
    writeText(path.join(tmpDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }));
    writeText(
      path.join(tmpDir, 'vite.config.ts'),
      `import { defineConfig } from "vite";\nexport default defineConfig({\n  server: { host: "::", port: 8080 },\n});\n`
    );
    writeText(
      path.join(tmpDir, 'src', 'App.tsx'),
      `import { Route, Routes } from "react-router-dom";\nexport default function App() {\n  return <Routes><Route path="/blog/categorie/:slug" /><Route path="/blog/:slug" /></Routes>;\n}\n`
    );
    writeText(
      path.join(tmpDir, 'src', 'lib', 'site.ts'),
      `export const SITE = {\n  name: "Planora",\n  tagline: "Le planning d'équipe pensé pour les agences",\n  email: "bonjour@planora.example",\n  company: { director: "Camille Renaud, Présidente" },\n};\n`
    );
    writeText(
      path.join(tmpDir, 'src', 'lib', 'blog.ts'),
      `const files = import.meta.glob("../content/blog/*.md", { query: "?raw", eager: true });\nexport const count = Object.keys(files).length;\n`
    );
    writeText(
      path.join(tmpDir, 'src', 'content', 'blog', 'calculer-tjm.md'),
      `---\ntitle: "Calculer le TJM"\ndescription: "Guide TJM agence."\ncategory: facturation\ndate: 2026-05-06\n---\n\nContenu complet.\n`
    );

    const freePort = await new Promise((resolve, reject) => {
      const s = http.createServer();
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
      s.on('error', reject);
    });
    const vyploUrl = `http://localhost:${freePort}`;

    const res = connectProject(tmpDir, { vyploUrl, defaultLang: 'fr', agent: 'none' });
    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'vite-react');
    assert.equal(res.frontendUrl, 'http://localhost:8080', 'Must auto-detect Vite server.port 8080');
    assert.equal(res.postUrlPattern, '/blog/{slug}', 'Must auto-detect React Router /blog/:slug (ignoring /blog/categorie/:slug)');
    assert.equal(res.import.importedPosts, 1);
    assert.ok(fs.existsSync(path.join(tmpDir, 'vyplo.proxy.d.mts')), 'Must emit vyplo.proxy.d.mts for strict TS builds');
    assert.ok(res.guide.loaderHits.some((h) => h.file === 'src/lib/blog.ts'), 'Smart Locator must detect import.meta.glob');

    const sdkTs = fs.readFileSync(path.join(tmpDir, 'src', 'lib', 'vyplo.ts'), 'utf8');
    assert.ok(!sdkTs.includes('typeof process !=='), 'Browser TS SDK must not require @types/node global process');

    // Boot real Node server WITHOUT passing PORT/SITE_URL in env to prove .env.local is loaded by src/adapters/node.js!
    const cleanEnv = { ...process.env };
    delete cleanEnv.PORT;
    delete cleanEnv.SITE_URL;
    delete cleanEnv.VYPLO_SITE_MODE;
    delete cleanEnv.VYPLO_FRONTEND_URL;
    delete cleanEnv.VYPLO_POST_URL_PATTERN;
    delete cleanEnv.DEFAULT_LANG;

    child = spawn(process.execPath, [path.join(REPO_ROOT, 'src', 'node-server.mjs')], {
      cwd: tmpDir,
      env: {
        ...cleanEnv,
        VYPLO_DATA_DIR: path.join(tmpDir, '.local-data'),
        VYPLO_STORAGE_DIR: path.join(tmpDir, 'storage'),
      },
      stdio: 'pipe',
    });

    let healthy = false;
    for (let i = 0; i < 60; i += 1) {
      try {
        const r = await fetch(`http://127.0.0.1:${freePort}/health`);
        if (r.ok) { healthy = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(healthy, true, 'Node server must boot on PORT from .env.local');

    const postsJson = await fetch(`http://127.0.0.1:${freePort}/api/v1/posts?lang=fr`).then((r) => r.json());
    assert.equal(postsJson.total, 1);
    assert.equal(postsJson.data[0].url, '/blog/calculer-tjm');

    // Setup Wizard must pre-fill Site Title, Tagline, Username, Email & Display Name from project metadata
    const setupHtml = await fetch(`http://127.0.0.1:${freePort}/admin`).then((r) => r.text());
    assert.ok(setupHtml.includes('value="Planora"'), 'Setup Wizard pre-fills Site Title');
    assert.ok(setupHtml.includes('value="Le planning d&#39;équipe pensé pour les agences"'), 'Setup Wizard pre-fills Tagline');
    assert.ok(setupHtml.includes('value="bonjour@planora.example"'), 'Setup Wizard pre-fills Email');
    assert.ok(setupHtml.includes('value="Camille Renaud"'), 'Setup Wizard pre-fills Display Name');
    assert.ok(setupHtml.includes('value="camille-renaud"'), 'Setup Wizard pre-fills Username');
  } finally {
    if (child) {
      const exited = new Promise((r) => child.once('exit', r));
      try { child.kill('SIGTERM'); } catch {}
      await Promise.race([exited, new Promise((r) => setTimeout(r, 500))]);
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Next.js App Router: route detection ignores opengraph-image, beforeFiles + /preview proxy, multi-collection Markdown & layout metadata prefill', async () => {
  const tmpDir = makeTempDir('vyplo-next-app-multi-');
  const writeFiles = (root, map) => {
    for (const [rel, content] of Object.entries(map)) {
      writeText(path.join(root, ...rel.split('/')), content);
    }
  };
  try {
    writeFiles(tmpDir, {
      'package.json': JSON.stringify({
        name: 'devisio-demo',
        private: true,
        scripts: { dev: 'next dev', build: 'next build' },
        dependencies: { next: '^16.5.0', react: '^19.3.0', 'react-dom': '^19.3.0' },
        devDependencies: { typescript: '^5.9.0' },
      }),
      'next.config.ts': [
        'import type { NextConfig } from "next";',
        'const nextConfig: NextConfig = { poweredByHeader: false };',
        'export default nextConfig;',
      ].join('\n'),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, allowJs: false, noEmit: true } }),
      'src/app/layout.tsx': [
        'import type { Metadata } from "next";',
        'export const metadata: Metadata = {',
        '  title: { default: "Devisio — Devis en ligne", template: "%s | Devisio" },',
        '  description: "Logiciel de devis et factures pour freelances.",',
        '};',
        'export default function RootLayout({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }',
      ].join('\n'),
      'src/app/blog/[slug]/opengraph-image.tsx': 'export default function Og() { return null; }\n',
      'src/app/blog/[slug]/page.tsx': 'export default function PostPage() { return null; }\n',
      'src/app/blog/categorie/[categorie]/page.tsx': 'export default function CatPage() { return null; }\n',
      'src/app/(legal)/[legal]/page.tsx': 'export default function LegalPage() { return null; }\n',
      'src/lib/actions.ts': [
        '"use server";',
        'export async function sendContact(_prev: unknown, formData: FormData) { return { ok: true, formData }; }',
      ].join('\n'),
      'content/blog/facturation.md': [
        '---',
        'title: "Facturation 2026"',
        'description: "Tout savoir sur la facturation."',
        'date: "2026-04-21"',
        'category: "fiscalite"',
        'tags: ["facture", "tva"]',
        '---',
        'Contenu article blog.',
      ].join('\n'),
      'content/legal/mentions-legales.md': [
        '---',
        'title: "Mentions légales"',
        'description: "Éditeur et hébergement."',
        'updated: "2026-11-15"',
        '---',
        'Contenu légal.',
      ].join('\n'),
      'content/docs/demarrer/creer-son-compte.md': [
        '---',
        'title: "Créer son compte"',
        'description: "Guide rapide."',
        'order: 1',
        '---',
        'Étape 1 : inscription.',
      ].join('\n'),
      'content/changelog/2026-11-18-rapports.md': [
        '---',
        'title: "Rapports de CA"',
        'date: "2026-11-18"',
        'version: "3.5.0"',
        'tags: ["nouveau"]',
        '---',
        'Nouveaux tableaux de bord.',
      ].join('\n'),
    });

    const res = connectProject(tmpDir, { vyploUrl: 'http://localhost:8796', defaultLang: 'fr' });
    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'nextjs-app');
    assert.equal(res.postUrlPattern, '/blog/{slug}', 'Must ignore opengraph-image.tsx and detect /blog/{slug}');

    // Proxy must include /preview/:path*, use beforeFiles, and export matching TS declaration
    const proxyJs = fs.readFileSync(path.join(tmpDir, 'vyplo.proxy.mjs'), 'utf8');
    assert.ok(proxyJs.includes('/preview/:path*'), 'Next.js proxy must forward /preview/:path*');
    assert.ok(proxyJs.includes('beforeFiles: vyploRules'), 'Next.js proxy must register Vyplo rules in beforeFiles');
    const proxyDts = fs.readFileSync(path.join(tmpDir, 'vyplo.proxy.d.mts'), 'utf8');
    assert.ok(proxyDts.includes('getVyploRewriteRules'), 'vyplo.proxy.d.mts must declare getVyploRewriteRules');

    // Multi-collection Markdown classification: 1 post, 1 legal page, 2 collections (docs: 1, changelog: 1)
    assert.equal(res.import.importedPosts, 1);
    assert.equal(res.import.importedPages, 1);
    assert.equal(res.import.importedCollections, 2);
    assert.equal(res.import.importedCollectionItems, 2);

    // Smart Locator must detect Server Action & Smart Guide must include getCollection()
    assert.ok(res.guide.loaderHits.some((h) => h.file === 'src/lib/actions.ts' && h.kind === 'form'));
    const guideMd = fs.readFileSync(path.join(tmpDir, 'VYPLO_CONNECT_GUIDE.md'), 'utf8');
    assert.ok(guideMd.includes("getCollection('docs'"), 'Guide must include docs getCollection snippet');
    assert.ok(guideMd.includes("getCollection('changelog'"), 'Guide must include changelog getCollection snippet');

    // Verify SQLite DB state: site_config prefill from app/layout.tsx + legal page published_at from updated:
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path.join(tmpDir, '.local-data', 'main.sqlite'));
    try {
      const cfg = JSON.parse(db.prepare("SELECT value_json FROM settings WHERE key = 'site_config'").get().value_json);
      assert.equal(cfg.site_name, 'Devisio');
      assert.equal(cfg.tagline, 'Logiciel de devis et factures pour freelances.');
      assert.equal(cfg.post_url_pattern, '/blog/{slug}');

      const legalPage = db.prepare("SELECT c.post_type, c.published_at, ct.slug FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE ct.slug = 'mentions-legales'").get();
      assert.equal(legalPage.post_type, 'page');
      assert.equal(legalPage.published_at, '2026-11-15');

      const docsType = db.prepare("SELECT id, fields_json FROM content_types WHERE slug = 'docs'").get();
      assert.ok(docsType, 'docs collection must exist');
      const docItem = db.prepare('SELECT slug, data_json FROM collection_items WHERE type_id = ?').get(docsType.id);
      assert.equal(docItem.slug, 'creer-son-compte');
      const docData = JSON.parse(docItem.data_json);
      assert.equal(docData.section, 'demarrer');
      assert.equal(docData.order, 1);
      assert.ok(docData.body.includes('inscription'));
    } finally {
      db.close();
    }

    // Re-running connectProject must be idempotent and preserve VYPLO_CONNECT_GUIDE.md
    const res2 = connectProject(tmpDir, { vyploUrl: 'http://localhost:8796', defaultLang: 'fr' });
    assert.equal(res2.import.importedPosts, 0);
    assert.equal(res2.import.importedPages, 0);
    assert.equal(res2.import.importedCollectionItems, 0);
    assert.equal(res2.guide.status, 'already_configured');
    const guideAfter = fs.readFileSync(path.join(tmpDir, 'VYPLO_CONNECT_GUIDE.md'), 'utf8');
    assert.ok(guideAfter.includes("getCollection('docs'"), 'Idempotent re-run must preserve VYPLO_CONNECT_GUIDE.md');
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('8. Vite vyplo-admin-bar transformIndexHtml Plugin (Zero-Touch index.html & Idempotency)', async () => {
  const tmpDir = makeTempDir('vyplo-vite-admin-bar-');
  try {
    const originalIndexHtml = '<!doctype html>\n<html lang="en">\n<head><title>Vite App</title></head>\n<body>\n  <div id="root"></div>\n</body>\n</html>\n';
    writeText(
      path.join(tmpDir, 'package.json'),
      JSON.stringify(
        {
          name: 'vite-admin-bar-fixture',
          type: 'module',
          dependencies: { react: '^19.0.0' },
          devDependencies: { vite: '^6.0.0', typescript: '^5.6.0' },
        },
        null,
        2
      )
    );
    writeText(path.join(tmpDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }));
    writeText(
      path.join(tmpDir, 'vite.config.ts'),
      'import { defineConfig } from "vite";\nexport default defineConfig({ server: { port: 5173 } });\n'
    );
    writeText(path.join(tmpDir, 'index.html'), originalIndexHtml);
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });

    const res = connectProject(tmpDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'en',
      importContent: false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'vite-react');
    assert.equal(res.adminBar.status, 'vite_plugin');
    assert.equal(res.adminBar.file, 'vyplo.proxy.mjs');

    // Vite Admin Bar must NOT touch user's index.html on disk
    assert.equal(
      fs.readFileSync(path.join(tmpDir, 'index.html'), 'utf8'),
      originalIndexHtml,
      'index.html on disk must remain completely unmodified for Vite projects'
    );
    assert.equal(fs.existsSync(path.join(tmpDir, 'index.html.bak')), false, 'index.html.bak must not be created');

    const proxyPath = path.join(tmpDir, 'vyplo.proxy.mjs');
    assert.equal(fs.existsSync(proxyPath), true, 'vyplo.proxy.mjs must be created');
    checkJsSyntax(proxyPath);

    const proxySrc = fs.readFileSync(proxyPath, 'utf8');
    assert.ok(proxySrc.includes('withVyploViteProxy'), 'vyplo.proxy.mjs must export withVyploViteProxy');
    assert.ok(proxySrc.includes('vyplo-admin-bar'), 'vyplo.proxy.mjs must define vyplo-admin-bar plugin');
    assert.ok(proxySrc.includes('transformIndexHtml'), 'vyplo.proxy.mjs must define transformIndexHtml hook');

    // Dynamically import generated vyplo.proxy.mjs and execute transformIndexHtml
    const mod = await import(`${pathToFileURL(proxyPath).href}?t=${Date.now()}`);
    assert.equal(typeof mod.withVyploViteProxy, 'function');

    const wrappedCfg = mod.withVyploViteProxy({
      plugins: [{ name: 'existing-react-plugin' }],
    });
    assert.ok(Array.isArray(wrappedCfg.plugins));
    assert.ok(wrappedCfg.plugins.some((p) => p?.name === 'existing-react-plugin'), 'Existing Vite plugins must be preserved');

    const adminBarPlugin = wrappedCfg.plugins.find((p) => p?.name === 'vyplo-admin-bar');
    assert.ok(adminBarPlugin, 'vyplo-admin-bar plugin must be attached to Vite config plugins');
    assert.equal(typeof adminBarPlugin.transformIndexHtml, 'function');

    // Wrapping again must not duplicate vyplo-admin-bar plugin
    const rewrappedCfg = mod.withVyploViteProxy(wrappedCfg);
    assert.equal(
      rewrappedCfg.plugins.filter((p) => p?.name === 'vyplo-admin-bar').length,
      1,
      'vyplo-admin-bar plugin must not be duplicated on repeated wrapping'
    );

    const sampleHtml = '<html><head></head><body><h1>Hi</h1></body></html>';
    const transformed = adminBarPlugin.transformIndexHtml(sampleHtml);
    const scriptTag = '<script src="/embed.js" defer></script>';
    assert.ok(transformed.includes(scriptTag), 'transformIndexHtml must inject /embed.js script tag');
    assert.ok(
      transformed.indexOf(scriptTag) < transformed.indexOf('</body>'),
      'Injected /embed.js script tag must appear before </body>'
    );

    // Idempotency: calling transformIndexHtml on HTML that already has /embed.js must not duplicate it
    const transformedTwice = adminBarPlugin.transformIndexHtml(transformed);
    assert.equal(transformedTwice, transformed, 'transformIndexHtml must be idempotent on already-injected HTML');
    assert.equal(transformedTwice.match(/\/embed\.js/g)?.length, 1);

    const preExistingEmbedHtml = '<html><head></head><body><script src="/embed.js"></script></body></html>';
    assert.equal(
      adminBarPlugin.transformIndexHtml(preExistingEmbedHtml),
      preExistingEmbedHtml,
      'transformIndexHtml must leave HTML untouched if /embed.js is already present'
    );
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('9. Next.js App Router Admin Bar Patching (layout.tsx, .bak, Idempotency & --no-admin-bar Opt-Out)', () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-next-admin-bar-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  const createNextFixture = (dir) => {
    const layoutContent = [
      'import type { ReactNode } from "react";',
      '',
      'export default function RootLayout({ children }: { children: ReactNode }) {',
      '  return (',
      '    <html lang="en">',
      '      <body>',
      '        {children}',
      '      </body>',
      '    </html>',
      '  );',
      '}',
      '',
    ].join('\n');
    writeText(
      path.join(dir, 'package.json'),
      JSON.stringify(
        {
          name: 'next-admin-bar-fixture',
          type: 'module',
          dependencies: { next: '^15.2.0', react: '^19.0.0', 'react-dom': '^19.0.0' },
          devDependencies: { typescript: '^5.6.0' },
        },
        null,
        2
      )
    );
    writeText(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }));
    writeText(
      path.join(dir, 'next.config.ts'),
      'import type { NextConfig } from "next";\nconst nextConfig: NextConfig = {};\nexport default nextConfig;\n'
    );
    writeText(path.join(dir, 'src', 'app', 'layout.tsx'), layoutContent);
    return layoutContent;
  };

  try {
    // A. Default connectProject patches src/app/layout.tsx with .bak and is idempotent on force re-run
    const dirA = mk('patch');
    const origLayoutA = createNextFixture(dirA);
    writeText(
      path.join(dirA, 'content', 'blog', 'hello-force.md'),
      '---\ntitle: Hello Force\ndate: 2026-04-21\n---\n\nForce re-run must never duplicate existing content.\n'
    );
    const layoutPathA = path.join(dirA, 'src', 'app', 'layout.tsx');
    const bakPathA = `${layoutPathA}.bak`;

    const res1 = connectProject(dirA, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'en',
      importContent: true,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.adminBar.status, 'patched');
    assert.equal(res1.adminBar.file, 'src/app/layout.tsx');
    assert.equal(res1.adminBar.backupFile, 'src/app/layout.tsx.bak');
    assert.equal(res1.import.importedPosts, 1, 'First connect must import the blog post once');

    const patchedLayoutA = fs.readFileSync(layoutPathA, 'utf8');
    const expectedTag = '<script src="/embed.js" defer />';
    assert.ok(patchedLayoutA.includes(expectedTag), 'layout.tsx must include <script src="/embed.js" defer />');
    assert.ok(
      patchedLayoutA.indexOf(expectedTag) < patchedLayoutA.indexOf('</body>'),
      'Injected Admin Bar script must appear before </body>'
    );
    assert.equal(fs.existsSync(bakPathA), true, 'src/app/layout.tsx.bak must be created');
    assert.equal(fs.readFileSync(bakPathA, 'utf8'), origLayoutA, 'src/app/layout.tsx.bak must preserve original layout byte-for-byte');

    // Re-run with force: true -> must NOT duplicate <script src="/embed.js" defer /> OR existing posts in SQLite
    const res2 = connectProject(dirA, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'en',
      force: true,
      importContent: true,
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.adminBar.status, 'already_configured');
    assert.equal(res2.import.importedPosts, 0, 'Re-running connect --force must NOT duplicate existing posts');
    assert.equal(res2.import.skipped, 1, 'Existing post must be cleanly skipped on --force re-run');
    const layoutAfterForce = fs.readFileSync(layoutPathA, 'utf8');
    assert.equal(layoutAfterForce.match(/\/embed\.js/g)?.length, 1, 'Re-running with force: true must not duplicate /embed.js');
    assert.equal(fs.readFileSync(bakPathA, 'utf8'), origLayoutA, 'Original .bak must remain untouched after force re-run');

    // B. Opt-out via connectProject(..., { adminBar: false })
    const dirB = mk('disabled-api');
    const origLayoutB = createNextFixture(dirB);
    const resDisabled = connectProject(dirB, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'en',
      adminBar: false,
      importContent: false,
    });
    assert.equal(resDisabled.ok, true);
    assert.equal(resDisabled.adminBar.status, 'disabled');
    assert.equal(resDisabled.adminBar.file, null);
    assert.equal(
      fs.readFileSync(path.join(dirB, 'src', 'app', 'layout.tsx'), 'utf8'),
      origLayoutB,
      'layout.tsx must stay untouched when adminBar: false'
    );
    assert.equal(fs.existsSync(path.join(dirB, 'src', 'app', 'layout.tsx.bak')), false);

    // C. Opt-out via CLI `--no-admin-bar`
    const dirC = mk('disabled-cli');
    const origLayoutC = createNextFixture(dirC);
    const cliEnv = { ...process.env };
    delete cliEnv.VYPLO_URL;
    execFileSync(
      process.execPath,
      [CLI_PATH, 'connect', dirC, '--yes', '--url', 'http://localhost:8797', '--no-admin-bar', '--no-import'],
      { encoding: 'utf8', env: cliEnv }
    );
    assert.equal(
      fs.readFileSync(path.join(dirC, 'src', 'app', 'layout.tsx'), 'utf8'),
      origLayoutC,
      'layout.tsx must stay untouched when CLI --no-admin-bar is passed'
    );
    assert.equal(fs.existsSync(path.join(dirC, 'src', 'app', 'layout.tsx.bak')), false);
  } finally {
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
});

test('10. Multi-Agent Config Generation (--agent all: VS Code, Codex, OpenCode & Portable SKILL.md)', () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-agents-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };

  try {
    const dirAll = mk('all');
    writeText(
      path.join(dirAll, 'package.json'),
      JSON.stringify({ name: 'multi-agent-app', type: 'module', dependencies: { react: '^19.0.0' }, devDependencies: { vite: '^6.0.0' } }, null, 2)
    );
    writeText(path.join(dirAll, 'vite.config.ts'), 'export default {};\n');
    fs.mkdirSync(path.join(dirAll, 'src'), { recursive: true });

    const vyploUrl = 'http://localhost:8798';
    const res = connectProject(dirAll, {
      vyploUrl,
      defaultLang: 'en',
      agent: 'all',
      force: true,
      importContent: false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.agent, 'all');

    // .vscode/mcp.json
    const vscodePath = path.join(dirAll, '.vscode', 'mcp.json');
    assert.equal(fs.existsSync(vscodePath), true, '.vscode/mcp.json must be created');
    const vscodeCfg = JSON.parse(fs.readFileSync(vscodePath, 'utf8'));
    assert.equal(vscodeCfg.servers.vyplo.type, 'http');
    assert.equal(vscodeCfg.servers.vyplo.url, `${vyploUrl}/mcp`);
    assert.ok(String(vscodeCfg.servers.vyplo.headers?.Authorization || '').startsWith('Bearer '));

    // .codex/config.toml
    const codexPath = path.join(dirAll, '.codex', 'config.toml');
    assert.equal(fs.existsSync(codexPath), true, '.codex/config.toml must be created');
    const codexToml = fs.readFileSync(codexPath, 'utf8');
    assert.ok(codexToml.includes('[mcp_servers.vyplo]'));
    assert.ok(codexToml.includes(`url = "${vyploUrl}/mcp"`));
    assert.ok(codexToml.includes('bearer_token_env_var = "VYPLO_TOKEN"'));

    // opencode.json
    const openCodePath = path.join(dirAll, 'opencode.json');
    assert.equal(fs.existsSync(openCodePath), true, 'opencode.json must be created');
    const openCodeCfg = JSON.parse(fs.readFileSync(openCodePath, 'utf8'));
    assert.equal(openCodeCfg.mcp.vyplo.type, 'remote');
    assert.equal(openCodeCfg.mcp.vyplo.url, `${vyploUrl}/mcp`);
    assert.equal(openCodeCfg.mcp.vyplo.enabled, true);
    assert.ok(String(openCodeCfg.mcp.vyplo.headers?.Authorization || '').startsWith('Bearer '));

    // .mcp.json & .cursor/mcp.json
    for (const rel of ['.mcp.json', '.cursor/mcp.json']) {
      const mcpCfg = JSON.parse(fs.readFileSync(path.join(dirAll, ...rel.split('/')), 'utf8'));
      assert.equal(mcpCfg.mcpServers.vyplo.url, `${vyploUrl}/mcp`, `${rel} must point to /mcp`);
      assert.ok(String(mcpCfg.mcpServers.vyplo.headers?.Authorization || '').startsWith('Bearer '));
    }

    // Portable SKILL.md (.agents/skills/vyplo/SKILL.md & .claude/skills/vyplo/SKILL.md)
    for (const rel of ['.agents/skills/vyplo/SKILL.md', '.claude/skills/vyplo/SKILL.md']) {
      const skillPath = path.join(dirAll, ...rel.split('/'));
      assert.equal(fs.existsSync(skillPath), true, `${rel} must be created`);
      const skillMd = fs.readFileSync(skillPath, 'utf8');
      assert.ok(skillMd.includes('name: vyplo-cms'), `${rel} must include YAML frontmatter name`);
      assert.ok(skillMd.includes(vyploUrl), `${rel} must include Vyplo URL`);
      assert.ok(skillMd.includes('/mcp'), `${rel} must reference /mcp`);
      assert.ok(skillMd.includes('vyplo_get_integration_guide'), `${rel} must mention vyplo_get_integration_guide`);
      assert.ok(skillMd.includes('npx vyplo doctor'), `${rel} must mention npx vyplo doctor`);
    }

    // Single-agent scoping check (`agent: 'codex'` does not create unrelated agent files)
    const dirCodex = mk('codex-only');
    writeText(path.join(dirCodex, 'index.html'), '<!doctype html><html><body>Hi</body></html>\n');
    connectProject(dirCodex, { vyploUrl, defaultLang: 'en', agent: 'codex', importContent: false });
    assert.equal(fs.existsSync(path.join(dirCodex, '.codex', 'config.toml')), true);
    assert.equal(fs.existsSync(path.join(dirCodex, '.agents', 'skills', 'vyplo', 'SKILL.md')), true);
    assert.equal(fs.existsSync(path.join(dirCodex, '.vscode', 'mcp.json')), false);
    assert.equal(fs.existsSync(path.join(dirCodex, 'opencode.json')), false);
  } finally {
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
});

test('11. Vyplo Doctor Diagnostics (runDoctor API Healthy/Broken States & CLI --json --offline)', async () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-doctor-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };

  try {
    // A. Healthy freshly-connected Next.js App Router project with valid SQLite DB & real MCP token
    const healthyDir = mk('healthy');
    writeText(
      path.join(healthyDir, 'package.json'),
      JSON.stringify(
        {
          name: 'doctor-healthy-app',
          type: 'module',
          dependencies: { next: '^15.2.0', react: '^19.0.0' },
          devDependencies: { typescript: '^5.6.0' },
        },
        null,
        2
      )
    );
    writeText(path.join(healthyDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }));
    writeText(path.join(healthyDir, 'next.config.ts'), 'export default {};\n');
    writeText(
      path.join(healthyDir, 'src', 'app', 'layout.tsx'),
      'export default function Layout({ children }: { children: React.ReactNode }) {\n  return <html><body>{children}</body></html>;\n}\n'
    );
    writeText(
      path.join(healthyDir, 'content', 'blog', 'hello-doctor.md'),
      '---\ntitle: "Hello Doctor"\ndescription: "Health check seed post."\ndate: "2026-12-01"\n---\nBody content.\n'
    );

    const connRes = connectProject(healthyDir, {
      vyploUrl: 'http://localhost:8799',
      defaultLang: 'en',
      agent: 'all',
    });
    assert.equal(connRes.ok, true);

    // Replace placeholder MCP tokens with a realistic token so agents:mcp reports 'ok'
    for (const rel of ['.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json', 'opencode.json']) {
      const p = path.join(healthyDir, ...rel.split('/'));
      const updated = fs.readFileSync(p, 'utf8').replaceAll('vy_REPLACE_WITH_YOUR_API_TOKEN', 'vy_test_token_1234567890');
      fs.writeFileSync(p, updated, 'utf8');
    }

    const report = await runDoctor(healthyDir, { live: false });
    assert.equal(report.ok, true);
    assert.equal(report.healthy, true);
    assert.ok(Array.isArray(report.checks));

    const findCheck = (rep, id) => rep.checks.find((ch) => ch.id === id);
    assert.equal(findCheck(report, 'runtime:node')?.status, 'ok');
    assert.equal(findCheck(report, 'project:stack')?.status, 'ok');
    assert.equal(findCheck(report, 'config:env')?.status, 'ok');
    assert.equal(findCheck(report, 'config:proxy')?.status, 'ok');
    assert.equal(findCheck(report, 'config:admin-bar')?.status, 'ok');
    assert.equal(findCheck(report, 'database:sqlite')?.status, 'ok');
    assert.ok(findCheck(report, 'database:sqlite').message.includes('1 posts'));
    assert.equal(findCheck(report, 'agents:mcp')?.status, 'ok');
    assert.ok(findCheck(report, 'agents:mcp').message.includes('SKILL.md'));
    assert.equal(findCheck(report, 'live:vyplo'), undefined, 'live: false must skip live HTTP probes');

    // B. Unconfigured / broken directory (missing .env, missing proxy, missing Admin Bar, placeholder MCP token)
    const brokenDir = mk('broken');
    writeText(
      path.join(brokenDir, 'package.json'),
      JSON.stringify({ name: 'doctor-broken-app', type: 'module', dependencies: { react: '^19.0.0' }, devDependencies: { vite: '^6.0.0' } }, null, 2)
    );
    writeText(path.join(brokenDir, 'vite.config.ts'), 'export default {};\n');
    writeText(path.join(brokenDir, 'index.html'), '<!doctype html><html><body><h1>Unwired</h1></body></html>\n');
    writeText(
      path.join(brokenDir, '.mcp.json'),
      JSON.stringify(
        {
          mcpServers: {
            vyplo: {
              url: 'http://localhost:8787/mcp',
              headers: { Authorization: 'Bearer vy_REPLACE_WITH_YOUR_API_TOKEN' },
            },
          },
        },
        null,
        2
      )
    );

    const brokenReport = await runDoctor(brokenDir, { live: false });
    assert.equal(brokenReport.ok, true);
    for (const warnId of ['config:env', 'config:proxy', 'config:admin-bar', 'agents:mcp']) {
      const ch = findCheck(brokenReport, warnId);
      assert.ok(ch, `Expected check ${warnId} in broken directory report`);
      assert.equal(ch.status, 'warn', `Expected ${warnId} to warn on broken directory`);
      assert.ok(typeof ch.fix === 'string' && ch.fix.length > 0, `Expected remediation fix string on ${warnId}`);
    }
    assert.ok(findCheck(brokenReport, 'agents:mcp').fix.includes('/admin/profile'));

    // Non-existent directory must report fail & healthy: false
    const missingReport = await runDoctor(path.join(brokenDir, 'non-existent-subdir'), { live: false });
    assert.equal(missingReport.ok, false);
    assert.equal(missingReport.healthy, false);
    assert.equal(findCheck(missingReport, 'project:dir')?.status, 'fail');

    // C. CLI: `node bin/cli.js doctor --json --offline`
    const cliEnv = { ...process.env };
    delete cliEnv.VYPLO_URL;
    const cliRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'doctor', '--json', '--offline'],
      { cwd: healthyDir, encoding: 'utf8', env: cliEnv }
    );
    assert.equal(cliRes.status, 0, `CLI doctor --json --offline failed: ${cliRes.stderr}`);
    const parsed = JSON.parse(cliRes.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.healthy, true);
    assert.ok(Array.isArray(parsed.checks) && parsed.checks.length >= 6);
    assert.equal(parsed.checks.find((ch) => ch.id === 'runtime:node')?.status, 'ok');
    assert.equal(parsed.checks.find((ch) => ch.id === 'config:proxy')?.status, 'ok');
    assert.equal(parsed.checks.find((ch) => ch.id === 'config:admin-bar')?.status, 'ok');
    assert.equal(parsed.checks.find((ch) => ch.id === 'agents:mcp')?.status, 'ok');
    assert.equal(parsed.checks.some((ch) => ch.id.startsWith('live:')), false, '--offline must skip live checks');
  } finally {
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
});

test('12. Nuxt 3/4 First-Class Support: Detection, Nitro Proxy + Forwarded-Host Hook, app.head Admin Bar, .data Skip, Prefill, vue Smart Locator & Doctor', async () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-nuxt-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  const prevVyploUrlEnv = process.env.VYPLO_URL;
  delete process.env.VYPLO_URL;

  try {
    // ------------------------------------------------------------------------
    // A. Full Nuxt 4 + @nuxt/content + @tailwindcss/vite fixture
    // ------------------------------------------------------------------------
    const nuxtDir = mk('full');
    writeText(
      path.join(nuxtDir, 'package.json'),
      JSON.stringify(
        {
          name: 'devisio-nuxt',
          type: 'module',
          scripts: { dev: 'nuxt dev', build: 'nuxt build' },
          dependencies: {
            nuxt: '^4.7.1',
            '@nuxt/content': '^3.17.0',
          },
          devDependencies: {
            '@tailwindcss/vite': '^4.1.0',
            vite: '^6.2.0',
            typescript: '^5.7.0',
          },
        },
        null,
        2
      ) + '\n'
    );
    writeText(path.join(nuxtDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }) + '\n');

    const originalNuxtConfig = [
      'export default defineNuxtConfig({',
      '  devServer: { port: 3005 },',
      '  app: {',
      '    head: {',
      "      script: [{ innerHTML: '/* theme */' }],",
      '    },',
      '  },',
      '  hooks: {',
      "    'content:file:afterParse'() {},",
      '  },',
      '  routeRules: {',
      "    '/pricing': { redirect: { to: '/tarifs', statusCode: 301 } },",
      "    '/**': { headers: { 'X-Frame-Options': 'SAMEORIGIN' } },",
      '  },',
      '});',
      '',
    ].join('\n');
    const nuxtConfigPath = path.join(nuxtDir, 'nuxt.config.ts');
    writeText(nuxtConfigPath, originalNuxtConfig);

    writeText(
      path.join(nuxtDir, 'app', 'pages', 'blog', '[slug].vue'),
      [
        '<script setup lang="ts">',
        'const route = useRoute();',
        "const { data: post } = await useAsyncData(() => queryCollection('blog').path(route.path).first());",
        '</script>',
        '<template><article><h1>{{ post?.title }}</h1></article></template>',
        '',
      ].join('\n')
    );

    writeText(
      path.join(nuxtDir, 'shared', 'utils', 'site.ts'),
      [
        'export const SITE = {',
        "  name: 'Devisio',",
        "  tagline: 'Devis et factures',",
        "  email: 'contact@devisio.example',",
        '} as const;',
        '',
      ].join('\n')
    );

    writeText(
      path.join(nuxtDir, 'server', 'api', 'contact.post.ts'),
      [
        'export default defineEventHandler(async (event) => {',
        '  const body = await readBody(event);',
        '  return { ok: true, received: body };',
        '});',
        '',
      ].join('\n')
    );

    writeText(
      path.join(nuxtDir, 'content', 'blog', 'hello.md'),
      [
        '---',
        'title: Bonjour Devisio',
        'description: Premier article Nuxt Content.',
        'date: 2026-12-01',
        '---',
        '',
        'Contenu de test pour la migration Nuxt vers Vyplo.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(nuxtDir, 'content', 'legal', 'cgu.md'),
      [
        '---',
        'title: Conditions Generales',
        'description: Mentions et CGU Devisio.',
        '---',
        '',
        'Texte legal des conditions generales.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(nuxtDir, 'content', 'docs', 'start', 'intro.md'),
      [
        '---',
        'title: Demarrage rapide',
        'description: Guide de prise en main Devisio.',
        '---',
        '',
        'Bienvenue dans la documentation Devisio.',
        '',
      ].join('\n')
    );

    // Fake @nuxt/content cache SQLite DB inside .data/ with real SQLite magic header + posts table
    const fakeDataSqlitePath = path.join(nuxtDir, '.data', 'content', 'contents.sqlite');
    fs.mkdirSync(path.dirname(fakeDataSqlitePath), { recursive: true });
    const fakeDb = new DatabaseSync(fakeDataSqlitePath);
    try {
      fakeDb.exec('CREATE TABLE posts (id INTEGER PRIMARY KEY, slug TEXT, title TEXT, body TEXT);');
      fakeDb.exec("INSERT INTO posts (slug, title, body) VALUES ('should-not-import', 'Cache Only', 'Must be ignored');");
    } finally {
      fakeDb.close();
    }
    const fakeHeader = fs.readFileSync(fakeDataSqlitePath).subarray(0, 16).toString('utf8');
    assert.equal(fakeHeader, 'SQLite format 3\0', 'Fixture .data/content/contents.sqlite must have valid SQLite header');

    const res = connectProject(nuxtDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'fr',
      agent: 'claude',
      importContent: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'nuxt', 'nuxt must win over vite-react even when @tailwindcss/vite & vite are present');
    assert.equal(res.stack.srcRoot, 'app');
    assert.equal(res.stack.envFile, '.env');
    assert.equal(res.stack.envPrefix, 'NUXT_PUBLIC_');

    assert.equal(res.postUrlPattern, '/blog/{slug}');
    assert.equal(res.frontendUrl, 'http://localhost:3005');

    assert.equal(res.proxy.status, 'patched');
    assert.equal(res.proxy.proxyFile, 'vyplo.proxy.mjs');
    assert.equal(fs.existsSync(path.join(nuxtDir, 'vyplo.proxy.d.mts')), true, 'vyplo.proxy.d.mts must be generated for TS Nuxt project');

    const patchedNuxtConfig = fs.readFileSync(nuxtConfigPath, 'utf8');
    assert.ok(
      /withVyploNuxtProxy\s*\(\s*defineNuxtConfig\s*\(/.test(patchedNuxtConfig),
      'nuxt.config.ts must wrap defineNuxtConfig(...) with withVyploNuxtProxy(...)'
    );
    const bakPath = `${nuxtConfigPath}.bak`;
    assert.equal(fs.existsSync(bakPath), true, 'nuxt.config.ts.bak must be created');
    assert.equal(fs.readFileSync(bakPath, 'utf8'), originalNuxtConfig, 'nuxt.config.ts.bak must preserve original config byte-for-byte');

    assert.equal(res.adminBar.status, 'nuxt_head');
    assert.equal(res.client.file, 'app/lib/vyplo.ts');
    const clientAbsPath = path.join(nuxtDir, 'app', 'lib', 'vyplo.ts');
    assert.equal(fs.existsSync(clientAbsPath), true, 'app/lib/vyplo.ts must exist');
    const clientSrc = fs.readFileSync(clientAbsPath, 'utf8');
    assert.equal(
      /\bprocess\.env\b/.test(clientSrc),
      false,
      'Generated Nuxt SDK app/lib/vyplo.ts must contain zero bare process.env references'
    );

    // Verify local content import & .data/ SQLite skip
    assert.equal(res.import.importedPosts, 1);
    assert.equal(res.import.importedPages, 1);
    assert.equal(res.import.importedCollectionItems, 1);
    assert.equal(res.discoveredSources.sqliteFiles.length, 0, '.data/content/contents.sqlite must be skipped by scanner');

    // Verify prefill & non-import of .data/content/contents.sqlite in .local-data/main.sqlite
    const mainDbPath = path.join(nuxtDir, '.local-data', 'main.sqlite');
    const mainDb = new DatabaseSync(mainDbPath, { readOnly: true });
    try {
      const ignoredRow = mainDb
        .prepare("SELECT id FROM content_translations WHERE slug = 'should-not-import' LIMIT 1")
        .get();
      assert.equal(ignoredRow, undefined, '.data/content/contents.sqlite entry must NOT be imported into SQLite');

      const siteCfgRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'site_config' LIMIT 1").get();
      const siteCfg = JSON.parse(siteCfgRow.value_json);
      assert.equal(siteCfg.site_name, 'Devisio');
      assert.equal(siteCfg.tagline, 'Devis et factures');

      const prefillRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'setup_prefill' LIMIT 1").get();
      const prefill = JSON.parse(prefillRow.value_json);
      assert.equal(prefill.email, 'contact@devisio.example');
    } finally {
      mainDb.close();
    }

    // Verify Smart Locator detects BOTH queryCollection (.vue) AND defineEventHandler (server/api/contact.post.ts)
    assert.ok(Array.isArray(res.loaderHits) && res.loaderHits.length >= 2);
    assert.ok(
      res.loaderHits.some(
        (h) => h.file === 'app/pages/blog/[slug].vue' && h.snippet.includes('queryCollection')
      ),
      'loaderHits must detect queryCollection in app/pages/blog/[slug].vue'
    );
    assert.ok(
      res.loaderHits.some(
        (h) => h.file === 'server/api/contact.post.ts' && h.snippet.includes('defineEventHandler')
      ),
      'loaderHits must detect defineEventHandler in server/api/contact.post.ts'
    );
    assert.equal(res.guide.file, 'VYPLO_CONNECT_GUIDE.md');
    const guideMd = fs.readFileSync(path.join(nuxtDir, 'VYPLO_CONNECT_GUIDE.md'), 'utf8');
    assert.ok(guideMd.includes('app/pages/blog/[slug].vue'));
    assert.ok(guideMd.includes('server/api/contact.post.ts'));

    // Dynamically import vyplo.proxy.mjs and execute withVyploNuxtProxy
    const proxyPath = path.join(nuxtDir, 'vyplo.proxy.mjs');
    checkJsSyntax(proxyPath);
    const { withVyploNuxtProxy } = await import(`${pathToFileURL(proxyPath).href}?t=${Date.now()}`);
    assert.equal(typeof withVyploNuxtProxy, 'function');

    const merged = withVyploNuxtProxy({
      app: { head: { script: [{ innerHTML: 'a' }] } },
      hooks: {
        'content:file:afterParse': () => 'ok',
        'nitro:init': async (n) => {
          n.custom = true;
        },
      },
      routeRules: {
        '/pricing': { redirect: { to: '/tarifs' } },
      },
    });

    assert.equal(merged.routeRules['/admin'].proxy.to, 'http://localhost:8797/admin');
    assert.equal(merged.routeRules['/admin'].proxy.fetchOptions.redirect, 'manual');
    assert.deepEqual(merged.routeRules['/pricing'], { redirect: { to: '/tarifs' } });
    assert.equal(merged.hooks['content:file:afterParse'](), 'ok');

    assert.equal(merged.app.head.script.length, 2);
    assert.deepEqual(merged.app.head.script[0], { innerHTML: 'a' });
    assert.deepEqual(merged.app.head.script[1], { src: '/embed.js', defer: true });

    // Calling withVyploNuxtProxy again must NOT duplicate /embed.js
    const mergedTwice = withVyploNuxtProxy(merged);
    assert.equal(mergedTwice.app.head.script.length, 2, 'Calling withVyploNuxtProxy twice must not duplicate /embed.js');

    // Invoke merged nitro:init hook and verify forwarded-host Nitro virtual plugin
    const mockNitro = { options: {} };
    await merged.hooks['nitro:init'](mockNitro);
    assert.equal(mockNitro.custom, true);
    assert.ok(Array.isArray(mockNitro.options.plugins));
    assert.equal(mockNitro.options.plugins.includes('#vyplo-forwarded-host'), true);
    assert.equal(typeof mockNitro.options.virtual['#vyplo-forwarded-host'], 'string');
    assert.ok(
      mockNitro.options.virtual['#vyplo-forwarded-host'].includes('x-forwarded-host'),
      'Virtual Nitro plugin #vyplo-forwarded-host must set x-forwarded-host'
    );

    // Re-run connectProject(..., { force: true }) -> idempotent, zero duplicates
    const resForce = connectProject(nuxtDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'fr',
      agent: 'claude',
      importContent: true,
      force: true,
    });
    assert.equal(resForce.ok, true);
    assert.equal(resForce.adminBar.status, 'nuxt_head');
    assert.equal(resForce.proxy.status, 'already_configured');
    assert.equal(resForce.import.importedPosts, 0);
    assert.equal(resForce.import.importedPages, 0);
    assert.equal(resForce.import.importedCollectionItems, 0);

    // Run runDoctor(dir, { live: false })
    const docReport = await runDoctor(nuxtDir, { live: false });
    assert.equal(docReport.ok, true);
    assert.equal(docReport.healthy, true);
    const findDocCheck = (id) => docReport.checks.find((ch) => ch.id === id);
    assert.equal(findDocCheck('project:stack')?.status, 'ok');
    assert.equal(findDocCheck('config:proxy')?.status, 'ok');
    assert.equal(findDocCheck('config:admin-bar')?.status, 'ok');
    assert.equal(findDocCheck('database:sqlite')?.status, 'ok');

    // ------------------------------------------------------------------------
    // B. Second Nuxt fixture with adminBar: false (--no-admin-bar)
    // ------------------------------------------------------------------------
    const nuxtNoBarDir = mk('no-admin-bar');
    writeText(
      path.join(nuxtNoBarDir, 'package.json'),
      JSON.stringify(
        {
          name: 'nuxt-no-admin-bar',
          type: 'module',
          dependencies: { nuxt: '^4.7.1' },
        },
        null,
        2
      ) + '\n'
    );
    writeText(
      path.join(nuxtNoBarDir, 'nuxt.config.ts'),
      'export default defineNuxtConfig({ devServer: { port: 3006 } });\n'
    );

    const noBarRes = connectProject(nuxtNoBarDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'en',
      adminBar: false,
      importContent: false,
    });
    assert.equal(noBarRes.ok, true);
    assert.equal(noBarRes.stack.framework, 'nuxt');
    assert.equal(noBarRes.adminBar.status, 'disabled');

    const noBarProxyPath = path.join(nuxtNoBarDir, 'vyplo.proxy.mjs');
    checkJsSyntax(noBarProxyPath);
    const { withVyploNuxtProxy: withNoBarProxy } = await import(`${pathToFileURL(noBarProxyPath).href}?t=${Date.now()}`);
    const noBarMerged = withNoBarProxy({
      app: { head: { script: [{ innerHTML: 'keep-only' }] } },
    });
    assert.deepEqual(noBarMerged.app.head.script, [{ innerHTML: 'keep-only' }]);
    const noBarEmpty = withNoBarProxy({});
    assert.equal(noBarEmpty.app, undefined, 'vyplo.proxy.mjs with adminBar: false must not inject app.head.script');
  } finally {
    if (prevVyploUrlEnv !== undefined) process.env.VYPLO_URL = prevVyploUrlEnv;
    else delete process.env.VYPLO_URL;
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
});

test('13. Laravel / Blade First-Class Support: Detection, routes/vyplo.php, VyploClient.php, Blade Admin Bar, database/content + SQLite Dedup, Prefill, PHP Locator & Doctor', async () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-laravel-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  const prevVyploUrlEnv = process.env.VYPLO_URL;
  delete process.env.VYPLO_URL;

  try {
    // ------------------------------------------------------------------------
    // A. Full Laravel + Blade + Vite + database/content + mirrored SQLite fixture
    // ------------------------------------------------------------------------
    const laravelDir = mk('full');
    writeText(path.join(laravelDir, 'artisan'), '#!/usr/bin/env php\n<?php\n// Laravel Artisan\n');
    writeText(
      path.join(laravelDir, 'composer.json'),
      JSON.stringify(
        {
          name: 'devisio/laravel-app',
          require: {
            php: '^8.3',
            'laravel/framework': '^13.17',
          },
        },
        null,
        2
      ) + '\n'
    );
    writeText(
      path.join(laravelDir, 'package.json'),
      JSON.stringify(
        {
          name: 'devisio-laravel',
          private: true,
          type: 'module',
          devDependencies: {
            vite: '^8.0.0',
            'laravel-vite-plugin': '^3.1',
          },
        },
        null,
        2
      ) + '\n'
    );

    const originalViteConfig = 'export default { plugins: [] };\n';
    const viteConfigPath = path.join(laravelDir, 'vite.config.js');
    writeText(viteConfigPath, originalViteConfig);

    writeText(
      path.join(laravelDir, '.env'),
      'APP_NAME=Devisio\nAPP_URL=http://localhost:8000\nSITE_URL=https://devisio.example\n'
    );

    writeText(
      path.join(laravelDir, 'config', 'site.php'),
      "<?php return ['name' => 'Devisio', 'tagline' => 'Devis et factures pour indépendants', 'email' => 'contact@devisio.example'];\n"
    );

    const originalWebRoutes = [
      '<?php',
      '',
      'use App\\Http\\Controllers\\BlogController;',
      'use Illuminate\\Support\\Facades\\Route;',
      '',
      "Route::controller(BlogController::class)->prefix('blog')->name('blog.')->group(function () {",
      "    Route::get('/{post:slug}', 'show')->name('show');",
      '});',
      '',
    ].join('\n');
    const webRoutesPath = path.join(laravelDir, 'routes', 'web.php');
    writeText(webRoutesPath, originalWebRoutes);

    const originalBladeLayout = '<!DOCTYPE html><html><body>{{ $slot }}</body></html>';
    const bladeLayoutPath = path.join(laravelDir, 'resources', 'views', 'components', 'layouts', 'app.blade.php');
    writeText(bladeLayoutPath, originalBladeLayout);

    // Markdown sources in database/content/**
    writeText(
      path.join(laravelDir, 'database', 'content', 'blog', 'hello-laravel.md'),
      [
        '---',
        'title: Bonjour Laravel',
        'slug: hello-laravel',
        'description: Premier article Laravel importe dans Vyplo.',
        'date: 2026-12-01',
        '---',
        '',
        'Contenu Markdown pour tester la migration Laravel vers Vyplo.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(laravelDir, 'database', 'content', 'legal', 'mentions-legales.md'),
      [
        '---',
        'title: Mentions Legales',
        'slug: mentions-legales',
        'description: Mentions legales de Devisio.',
        '---',
        '',
        'Informations legales de Devisio.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(laravelDir, 'database', 'content', 'docs', 'start', 'intro.md'),
      [
        '---',
        'title: Demarrage rapide',
        'description: Guide de prise en main Devisio.',
        '---',
        '',
        'Bienvenue dans la documentation Devisio.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(laravelDir, 'database', 'content', 'changelog', 'v1.md'),
      [
        '---',
        'title: Version 1.0',
        'description: Sortie initiale de Devisio.',
        '---',
        '',
        'Nouveautes de la version 1.0.',
        '',
      ].join('\n')
    );

    // Mirrored SQLite database in database/database.sqlite (same hello-laravel slug + Laravel system tables)
    const laravelSqlitePath = path.join(laravelDir, 'database', 'database.sqlite');
    fs.mkdirSync(path.dirname(laravelSqlitePath), { recursive: true });
    const laravelDb = new DatabaseSync(laravelSqlitePath);
    try {
      laravelDb.exec('CREATE TABLE posts (id INTEGER PRIMARY KEY, slug TEXT, title TEXT, body TEXT, status TEXT);');
      laravelDb.exec(
        "INSERT INTO posts (slug, title, body, status) VALUES ('hello-laravel', 'Bonjour Laravel (SQLite Mirror)', '<p>Mirrored copy</p>', 'published');"
      );
      laravelDb.exec('CREATE TABLE cache (key TEXT PRIMARY KEY, value TEXT, expiration INTEGER);');
      laravelDb.exec("INSERT INTO cache (key, value, expiration) VALUES ('k1', 'cached_payload', 9999999999);");
      laravelDb.exec('CREATE TABLE jobs (id INTEGER PRIMARY KEY, queue TEXT, payload TEXT, attempts INTEGER);');
      laravelDb.exec("INSERT INTO jobs (queue, payload, attempts) VALUES ('default', '{\"job\":\"SendMail\"}', 0);");
      laravelDb.exec('CREATE TABLE contact_messages (id INTEGER PRIMARY KEY, slug TEXT, title TEXT, body TEXT);');
      laravelDb.exec(
        "INSERT INTO contact_messages (slug, title, body) VALUES ('msg-1', 'Contact Inquiry', 'Should never be imported as a post');"
      );
    } finally {
      laravelDb.close();
    }

    // PHP controllers (should be found by PHP Smart Locator) + vendor/ file (must be skipped)
    writeText(
      path.join(laravelDir, 'app', 'Http', 'Controllers', 'BlogController.php'),
      [
        '<?php',
        'namespace App\\Http\\Controllers;',
        'use App\\Models\\Post;',
        'class BlogController {',
        '    public function index() {',
        '        return Post::forListing()->get();',
        '    }',
        '}',
        '',
      ].join('\n')
    );
    writeText(
      path.join(laravelDir, 'app', 'Http', 'Controllers', 'FormController.php'),
      [
        '<?php',
        'namespace App\\Http\\Controllers;',
        'use App\\Models\\ContactMessage;',
        'class FormController {',
        '    public function contact(array $data) {',
        '        return ContactMessage::create($data);',
        '    }',
        '}',
        '',
      ].join('\n')
    );
    writeText(
      path.join(laravelDir, 'vendor', 'laravel', 'framework', 'Dummy.php'),
      [
        '<?php',
        'class Dummy {',
        '    public function run() {',
        '        return Post::all();',
        '    }',
        '}',
        '',
      ].join('\n')
    );

    const res = connectProject(laravelDir, {
      vyploUrl: 'http://localhost:8798',
      defaultLang: 'fr',
      agent: 'claude',
      importContent: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'laravel', 'laravel must win over vite-react when artisan + composer.json exist');
    assert.equal(res.stack.language, 'php');
    assert.equal(res.postUrlPattern, '/blog/{slug}');
    assert.equal(res.frontendUrl, 'http://localhost:8000');

    // vite.config.js must remain byte-for-byte untouched (and no .bak)
    assert.equal(fs.readFileSync(viteConfigPath, 'utf8'), originalViteConfig, 'vite.config.js must remain byte-for-byte untouched');
    assert.equal(fs.existsSync(`${viteConfigPath}.bak`), false, 'vite.config.js.bak must not be created');

    // routes/vyplo.php, routes/web.php, routes/web.php.bak
    assert.equal(res.proxy.status, 'patched');
    assert.equal(res.proxy.proxyFile, 'routes/vyplo.php');
    assert.equal(res.proxy.backupFile, 'routes/web.php.bak');
    const vyploRoutesPath = path.join(laravelDir, 'routes', 'vyplo.php');
    assert.equal(fs.existsSync(vyploRoutesPath), true, 'routes/vyplo.php must be created');
    const vyploRoutesSrc = fs.readFileSync(vyploRoutesPath, 'utf8');
    assert.ok(vyploRoutesSrc.includes('X-Forwarded-Host'), 'routes/vyplo.php must forward X-Forwarded-Host');
    assert.ok(vyploRoutesSrc.includes('withoutRedirecting'), 'routes/vyplo.php must use withoutRedirecting');
    assert.ok(vyploRoutesSrc.includes('Set-Cookie'), 'routes/vyplo.php must forward Set-Cookie headers');
    assert.ok(vyploRoutesSrc.includes('ValidateCsrfToken'), 'routes/vyplo.php must exclude ValidateCsrfToken');

    const patchedWebRoutes = fs.readFileSync(webRoutesPath, 'utf8');
    assert.ok(/require\s+__DIR__\s*\.\s*['"]\/vyplo\.php['"]\s*;/.test(patchedWebRoutes), 'routes/web.php must require vyplo.php');
    assert.equal(fs.readFileSync(`${webRoutesPath}.bak`, 'utf8'), originalWebRoutes, 'routes/web.php.bak must preserve original');

    // app/Services/VyploClient.php
    assert.equal(res.client.file, 'app/Services/VyploClient.php');
    assert.equal(res.client.language, 'php');
    const phpClientPath = path.join(laravelDir, 'app', 'Services', 'VyploClient.php');
    assert.equal(fs.existsSync(phpClientPath), true, 'app/Services/VyploClient.php must be created');
    const phpClientSrc = fs.readFileSync(phpClientPath, 'utf8');
    assert.ok(phpClientSrc.includes('namespace App\\Services;'));
    assert.ok(phpClientSrc.includes('class VyploClient'));
    assert.ok(phpClientSrc.includes('getPosts'));
    assert.ok(phpClientSrc.includes('submitForm'));

    // Blade Admin Bar injection + .bak
    assert.equal(res.adminBar.status, 'patched');
    assert.equal(res.adminBar.file, 'resources/views/components/layouts/app.blade.php');
    const patchedBlade = fs.readFileSync(bladeLayoutPath, 'utf8');
    const scriptTag = '<script src="/embed.js" defer></script>';
    const scriptIdx = patchedBlade.indexOf(scriptTag);
    const bodyCloseIdx = patchedBlade.toLowerCase().lastIndexOf('</body>');
    assert.ok(scriptIdx !== -1 && bodyCloseIdx !== -1 && scriptIdx < bodyCloseIdx, 'app.blade.php must contain <script src="/embed.js" defer></script> before </body>');
    assert.equal(fs.readFileSync(`${bladeLayoutPath}.bak`, 'utf8'), originalBladeLayout, 'app.blade.php.bak must preserve original');

    // .env preservation + Vyplo vars + no bare PORT=
    const updatedEnv = fs.readFileSync(path.join(laravelDir, '.env'), 'utf8');
    assert.ok(updatedEnv.includes('SITE_URL=https://devisio.example'), '.env must preserve existing SITE_URL');
    assert.ok(updatedEnv.includes('VYPLO_URL=http://localhost:8798'), '.env must add VYPLO_URL');
    assert.ok(updatedEnv.includes('VYPLO_PORT=8798'), '.env must add VYPLO_PORT');
    assert.ok(updatedEnv.includes('VYPLO_STORAGE_DIR=.local-data/storage'), '.env must add VYPLO_STORAGE_DIR');
    assert.equal(/^\s*(?:export\s+)?PORT\s*=/m.test(updatedEnv), false, '.env must NOT add bare PORT=');

    // Content import + cross-source Markdown/SQLite deduplication + system tables ignored
    assert.equal(res.import.importedPosts, 1);
    assert.equal(res.import.importedPages, 1);
    assert.equal(res.import.importedCollectionItems, 2);

    const mainDbPath = path.join(laravelDir, '.local-data', 'main.sqlite');
    const mainDb = new DatabaseSync(mainDbPath, { readOnly: true });
    try {
      const postSlugs = mainDb
        .prepare("SELECT ct.slug FROM content_translations ct JOIN content c ON c.id = ct.content_id WHERE c.post_type = 'post'")
        .all()
        .map((r) => r.slug);
      assert.deepEqual(postSlugs, ['hello-laravel'], 'Mirrored SQLite post must be deduplicated with 0 -2 duplicates and system tables ignored');

      const siteCfgRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'site_config' LIMIT 1").get();
      const siteCfg = JSON.parse(siteCfgRow.value_json);
      assert.equal(siteCfg.site_name, 'Devisio');
      assert.equal(siteCfg.tagline, 'Devis et factures pour indépendants');

      const prefillRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'setup_prefill' LIMIT 1").get();
      const prefill = JSON.parse(prefillRow.value_json);
      assert.equal(prefill.email, 'contact@devisio.example');
    } finally {
      mainDb.close();
    }

    // PHP Smart Locator hits: BlogController + FormController included; vendor/, VyploClient.php, routes/vyplo.php excluded
    assert.ok(Array.isArray(res.loaderHits));
    assert.ok(
      res.loaderHits.some((h) => h.file === 'app/Http/Controllers/BlogController.php'),
      'loaderHits must include app/Http/Controllers/BlogController.php'
    );
    assert.ok(
      res.loaderHits.some((h) => h.file === 'app/Http/Controllers/FormController.php'),
      'loaderHits must include app/Http/Controllers/FormController.php'
    );
    assert.equal(
      res.loaderHits.some((h) => h.file.startsWith('vendor/')),
      false,
      'loaderHits must NOT include vendor/'
    );
    assert.equal(
      res.loaderHits.some((h) => h.file.endsWith('VyploClient.php') || h.file === 'routes/vyplo.php'),
      false,
      'loaderHits must NOT include VyploClient.php or routes/vyplo.php'
    );

    // Re-run with force: true -> idempotent, zero new imports, single require & single embed.js
    const resForce = connectProject(laravelDir, {
      vyploUrl: 'http://localhost:8798',
      defaultLang: 'fr',
      force: true,
      importContent: true,
    });
    assert.equal(resForce.ok, true);
    assert.equal(resForce.import.importedPosts, 0);
    assert.equal(resForce.import.importedPages, 0);
    assert.equal(resForce.import.importedCollectionItems, 0);

    const webRoutesAfterForce = fs.readFileSync(webRoutesPath, 'utf8');
    const vyploRequireMatches = webRoutesAfterForce.match(/vyplo\.php/gi) || [];
    assert.equal(vyploRequireMatches.length, 1, 'routes/web.php must still have a single vyplo.php require after --force');

    const bladeAfterForce = fs.readFileSync(bladeLayoutPath, 'utf8');
    const embedMatches = bladeAfterForce.match(/\/embed\.js\b/gi) || [];
    assert.equal(embedMatches.length, 1, 'app.blade.php must still have a single /embed.js tag after --force');

    // runDoctor(dir, { live: false }) -> project:stack, config:proxy, config:admin-bar, database:sqlite all ok
    const docReport = await runDoctor(laravelDir, { live: false });
    assert.equal(docReport.ok, true);
    assert.equal(docReport.healthy, true);
    const findDocCheck = (id) => docReport.checks.find((ch) => ch.id === id);
    assert.equal(findDocCheck('project:stack')?.status, 'ok');
    assert.equal(findDocCheck('config:proxy')?.status, 'ok');
    assert.equal(findDocCheck('config:admin-bar')?.status, 'ok');
    assert.equal(findDocCheck('database:sqlite')?.status, 'ok');

    // ------------------------------------------------------------------------
    // B. Second small Laravel fixture with adminBar: false (--no-admin-bar)
    // ------------------------------------------------------------------------
    const laravelNoBarDir = mk('no-admin-bar');
    writeText(path.join(laravelNoBarDir, 'artisan'), '#!/usr/bin/env php\n<?php\n');
    writeText(
      path.join(laravelNoBarDir, 'composer.json'),
      JSON.stringify({ name: 'test/laravel-no-bar', require: { 'laravel/framework': '^13.17' } }, null, 2) + '\n'
    );
    writeText(path.join(laravelNoBarDir, 'routes', 'web.php'), "<?php\nuse Illuminate\\Support\\Facades\\Route;\n");
    const noBarBladePath = path.join(laravelNoBarDir, 'resources', 'views', 'components', 'layouts', 'app.blade.php');
    writeText(noBarBladePath, originalBladeLayout);

    const noBarRes = connectProject(laravelNoBarDir, {
      vyploUrl: 'http://localhost:8798',
      defaultLang: 'en',
      adminBar: false,
      importContent: false,
    });
    assert.equal(noBarRes.ok, true);
    assert.equal(noBarRes.stack.framework, 'laravel');
    assert.equal(noBarRes.adminBar.status, 'disabled');
    assert.equal(fs.readFileSync(noBarBladePath, 'utf8'), originalBladeLayout, 'app.blade.php must remain untouched when adminBar: false');
    assert.equal(fs.existsSync(`${noBarBladePath}.bak`), false, 'app.blade.php.bak must not be created when adminBar: false');
  } finally {
    if (prevVyploUrlEnv !== undefined) process.env.VYPLO_URL = prevVyploUrlEnv;
    else delete process.env.VYPLO_URL;
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
});

test('14. SvelteKit First-Class Support: Detection, Vite Proxy (no transformIndexHtml), src/app.html Admin Bar, +page.svelte Route Detection, .svelte-kit Skip, Form Actions & Doctor', async () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-sveltekit-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  const prevVyploUrlEnv = process.env.VYPLO_URL;
  delete process.env.VYPLO_URL;

  try {
    // ------------------------------------------------------------------------
    // A. Full SvelteKit + Vite 8 + TypeScript 6 + Multi-Collection Markdown fixture
    // ------------------------------------------------------------------------
    const svelteDir = mk('full');
    writeText(
      path.join(svelteDir, 'package.json'),
      JSON.stringify(
        {
          name: 'devisio-sveltekit',
          private: true,
          type: 'module',
          scripts: {
            dev: 'vite dev',
            build: 'vite build',
          },
          devDependencies: {
            '@sveltejs/kit': '^3.2.0',
            vite: '^8.3.8',
            typescript: '^6.0.3',
          },
        },
        null,
        2
      ) + '\n'
    );

    const originalViteConfig = "import { defineConfig } from 'vite';\nexport default defineConfig({ plugins: [] });\n";
    const viteConfigPath = path.join(svelteDir, 'vite.config.ts');
    writeText(viteConfigPath, originalViteConfig);
    writeText(
      path.join(svelteDir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true, moduleResolution: 'bundler' } }, null, 2) + '\n'
    );

    const originalAppHtml = [
      '<!doctype html>',
      '<html lang="fr">',
      '  <head>',
      '    <meta charset="utf-8" />',
      '    %sveltekit.head%',
      '  </head>',
      '  <body>',
      '    <div>%sveltekit.body%</div>',
      '  </body>',
      '</html>',
      '',
    ].join('\n');
    const appHtmlPath = path.join(svelteDir, 'src', 'app.html');
    writeText(appHtmlPath, originalAppHtml);

    writeText(
      path.join(svelteDir, 'src', 'lib', 'site.ts'),
      [
        'export const SITE = {',
        "  name: 'Devisio',",
        "  tagline: 'Devis et factures',",
        "  email: 'contact@devisio.example',",
        '};',
        '',
      ].join('\n')
    );

    writeText(path.join(svelteDir, '.env'), 'SITE_URL=https://devisio.example\n');

    writeText(path.join(svelteDir, 'src', 'routes', 'blog', '[slug]', '+page.svelte'), '<article>Post</article>\n');
    writeText(
      path.join(svelteDir, 'src', 'routes', 'blog', 'categorie', '[category]', '+page.svelte'),
      '<section>Category</section>\n'
    );
    writeText(path.join(svelteDir, 'src', 'routes', '[legal=legal]', '+page.svelte'), '<section>Legal</section>\n');
    writeText(
      path.join(svelteDir, 'src', 'routes', 'contact', '+page.server.ts'),
      'export const actions = { default: async () => ({ ok: true }) };\n'
    );

    // Generated .svelte-kit/ directory must be skipped by Smart Locator
    writeText(
      path.join(svelteDir, '.svelte-kit', 'generated', '+page.server.ts'),
      'export const actions = {};\n'
    );

    // Multi-collection Markdown content (1 post, 1 page, 2 collection items)
    writeText(
      path.join(svelteDir, 'content', 'blog', 'hello-svelte.md'),
      [
        '---',
        'title: Bonjour SvelteKit',
        'slug: hello-svelte',
        'description: Premier article SvelteKit importe dans Vyplo.',
        'date: 2026-12-01',
        '---',
        '',
        'Contenu Markdown pour tester SvelteKit avec Vyplo.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(svelteDir, 'content', 'legal', 'mentions-legales.md'),
      [
        '---',
        'title: Mentions Legales',
        'slug: mentions-legales',
        'description: Mentions legales de Devisio.',
        '---',
        '',
        'Informations legales de Devisio.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(svelteDir, 'content', 'docs', 'start', 'intro.md'),
      [
        '---',
        'title: Demarrage rapide',
        'description: Guide de prise en main Devisio.',
        '---',
        '',
        'Bienvenue dans la documentation Devisio.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(svelteDir, 'content', 'changelog', 'v1.md'),
      [
        '---',
        'title: Version 1.0',
        'description: Sortie initiale de Devisio.',
        '---',
        '',
        'Nouveautes de la version 1.0.',
        '',
      ].join('\n')
    );

    const res = connectProject(svelteDir, {
      vyploUrl: 'http://localhost:8799',
      defaultLang: 'fr',
      agent: 'claude',
      importContent: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'sveltekit');
    assert.equal(res.stack.envFile, '.env');
    assert.equal(res.stack.envPrefix, 'PUBLIC_');
    assert.equal(res.postUrlPattern, '/blog/{slug}');
    assert.equal(res.frontendUrl, 'http://localhost:5173');

    // vyplo.proxy.mjs (SvelteKit: // @ts-nocheck, xfwd: true, NO vyplo-admin-bar/transformIndexHtml, + vyplo.proxy.d.mts)
    assert.equal(res.proxy.status, 'patched');
    assert.equal(res.proxy.proxyFile, 'vyplo.proxy.mjs');
    assert.equal(res.proxy.backupFile, 'vite.config.ts.bak');
    assert.equal(fs.readFileSync(`${viteConfigPath}.bak`, 'utf8'), originalViteConfig);

    const proxyPath = path.join(svelteDir, 'vyplo.proxy.mjs');
    assert.equal(fs.existsSync(proxyPath), true, 'vyplo.proxy.mjs must be created');
    checkJsSyntax(proxyPath);
    const proxySrc = fs.readFileSync(proxyPath, 'utf8');
    assert.ok(proxySrc.startsWith('// @ts-nocheck'), 'vyplo.proxy.mjs must start with // @ts-nocheck');
    assert.ok(proxySrc.includes('xfwd: true'), 'vyplo.proxy.mjs must enable xfwd: true');
    assert.equal(proxySrc.includes('vyplo-admin-bar'), false, 'SvelteKit vyplo.proxy.mjs must NOT contain vyplo-admin-bar');
    assert.equal(proxySrc.includes('transformIndexHtml'), false, 'SvelteKit vyplo.proxy.mjs must NOT contain transformIndexHtml');
    assert.equal(fs.existsSync(path.join(svelteDir, 'vyplo.proxy.d.mts')), true, 'vyplo.proxy.d.mts must be created');

    // src/app.html Admin Bar injection + src/app.html.bak
    assert.equal(res.adminBar.status, 'patched');
    assert.equal(res.adminBar.file, 'src/app.html');
    const patchedAppHtml = fs.readFileSync(appHtmlPath, 'utf8');
    const scriptTag = '<script src="/embed.js" defer></script>';
    const scriptIdx = patchedAppHtml.indexOf(scriptTag);
    const bodyCloseIdx = patchedAppHtml.toLowerCase().lastIndexOf('</body>');
    assert.ok(
      scriptIdx !== -1 && bodyCloseIdx !== -1 && scriptIdx < bodyCloseIdx,
      'src/app.html must contain <script src="/embed.js" defer></script> before </body>'
    );
    assert.equal(fs.readFileSync(`${appHtmlPath}.bak`, 'utf8'), originalAppHtml, 'src/app.html.bak must preserve original');

    // .env preservation + SvelteKit Vyplo vars + NO bare PORT=
    const updatedEnv = fs.readFileSync(path.join(svelteDir, '.env'), 'utf8');
    assert.ok(updatedEnv.includes('SITE_URL=https://devisio.example'), '.env must preserve existing SITE_URL');
    assert.ok(updatedEnv.includes('VYPLO_URL=http://localhost:8799'), '.env must add VYPLO_URL');
    assert.ok(updatedEnv.includes('PUBLIC_VYPLO_URL=http://localhost:8799'), '.env must add PUBLIC_VYPLO_URL');
    assert.ok(updatedEnv.includes('VYPLO_PORT=8799'), '.env must add VYPLO_PORT');
    assert.equal(/^\s*(?:export\s+)?PORT\s*=/m.test(updatedEnv), false, '.env must NOT add bare PORT=');

    // src/lib/vyplo.ts — zero bare process.env references, checks PUBLIC_VYPLO_URL + VITE_VYPLO_URL
    assert.equal(res.client.file, 'src/lib/vyplo.ts');
    const sdkTsPath = path.join(svelteDir, 'src', 'lib', 'vyplo.ts');
    assert.equal(fs.existsSync(sdkTsPath), true, 'src/lib/vyplo.ts must be created');
    const sdkTs = fs.readFileSync(sdkTsPath, 'utf8');
    assert.equal(/(?<![.\w])process(?:\?\.|\.)env\b/.test(sdkTs), false, 'src/lib/vyplo.ts must have zero bare process.env references');
    assert.equal(sdkTs.includes('typeof process !=='), false, 'src/lib/vyplo.ts must not reference bare process');
    assert.ok(sdkTs.includes('PUBLIC_VYPLO_URL'), 'src/lib/vyplo.ts must check PUBLIC_VYPLO_URL');
    assert.ok(sdkTs.includes('VITE_VYPLO_URL'), 'src/lib/vyplo.ts must check VITE_VYPLO_URL');

    // Multi-collection Markdown import + site metadata prefill from src/lib/site.ts
    assert.equal(res.import.importedPosts, 1);
    assert.equal(res.import.importedPages, 1);
    assert.equal(res.import.importedCollectionItems, 2);

    const mainDbPath = path.join(svelteDir, '.local-data', 'main.sqlite');
    const mainDb = new DatabaseSync(mainDbPath, { readOnly: true });
    try {
      const siteCfgRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'site_config' LIMIT 1").get();
      const siteCfg = JSON.parse(siteCfgRow.value_json);
      assert.equal(siteCfg.site_name, 'Devisio');
      assert.equal(siteCfg.tagline, 'Devis et factures');

      const prefillRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'setup_prefill' LIMIT 1").get();
      const prefill = JSON.parse(prefillRow.value_json);
      assert.equal(prefill.email, 'contact@devisio.example');
    } finally {
      mainDb.close();
    }

    // Smart Locator: SvelteKit Form Action handler detected, .svelte-kit/ skipped
    assert.ok(Array.isArray(res.loaderHits));
    assert.ok(
      res.loaderHits.some(
        (h) => h.file === 'src/routes/contact/+page.server.ts' && h.pattern === 'SvelteKit Form Action handler'
      ),
      'loaderHits must include src/routes/contact/+page.server.ts as SvelteKit Form Action handler'
    );
    assert.equal(
      res.loaderHits.some((h) => h.file.startsWith('.svelte-kit/') || h.file.includes('/.svelte-kit/')),
      false,
      'loaderHits must NOT include anything under .svelte-kit/'
    );

    // Re-run with force: true -> 100% idempotent (0 new imports, single /embed.js in src/app.html)
    const resForce = connectProject(svelteDir, {
      vyploUrl: 'http://localhost:8799',
      defaultLang: 'fr',
      force: true,
      importContent: true,
    });
    assert.equal(resForce.ok, true);
    assert.equal(resForce.import.importedPosts, 0);
    assert.equal(resForce.import.importedPages, 0);
    assert.equal(resForce.import.importedCollectionItems, 0);

    const appHtmlAfterForce = fs.readFileSync(appHtmlPath, 'utf8');
    const embedMatches = appHtmlAfterForce.match(/\/embed\.js\b/gi) || [];
    assert.equal(embedMatches.length, 1, 'src/app.html must still contain a single /embed.js tag after --force');

    // runDoctor(dir, { live: false }) -> project:stack, config:proxy, config:admin-bar, database:sqlite all ok
    const docReport = await runDoctor(svelteDir, { live: false });
    assert.equal(docReport.ok, true);
    assert.equal(docReport.healthy, true);
    const findDocCheck = (id) => docReport.checks.find((ch) => ch.id === id);
    assert.equal(findDocCheck('project:stack')?.status, 'ok');
    assert.equal(findDocCheck('config:proxy')?.status, 'ok');
    assert.equal(findDocCheck('config:admin-bar')?.status, 'ok');
    assert.equal(findDocCheck('database:sqlite')?.status, 'ok');

    // ------------------------------------------------------------------------
    // B. Second SvelteKit fixture with adminBar: false (--no-admin-bar)
    // ------------------------------------------------------------------------
    const svelteNoBarDir = mk('no-admin-bar');
    writeText(
      path.join(svelteNoBarDir, 'package.json'),
      JSON.stringify(
        {
          name: 'sveltekit-no-admin-bar',
          private: true,
          type: 'module',
          devDependencies: {
            '@sveltejs/kit': '^3.2.0',
            vite: '^8.3.8',
            typescript: '^6.0.3',
          },
        },
        null,
        2
      ) + '\n'
    );
    writeText(path.join(svelteNoBarDir, 'vite.config.ts'), originalViteConfig);
    const noBarAppHtmlPath = path.join(svelteNoBarDir, 'src', 'app.html');
    writeText(noBarAppHtmlPath, originalAppHtml);

    const noBarRes = connectProject(svelteNoBarDir, {
      vyploUrl: 'http://localhost:8799',
      defaultLang: 'en',
      adminBar: false,
      importContent: false,
    });
    assert.equal(noBarRes.ok, true);
    assert.equal(noBarRes.stack.framework, 'sveltekit');
    assert.equal(noBarRes.adminBar.status, 'disabled');
    assert.equal(
      fs.readFileSync(noBarAppHtmlPath, 'utf8'),
      originalAppHtml,
      'src/app.html must remain untouched when adminBar: false'
    );
    assert.equal(
      fs.existsSync(`${noBarAppHtmlPath}.bak`),
      false,
      'src/app.html.bak must not be created when adminBar: false'
    );
  } finally {
    if (prevVyploUrlEnv !== undefined) process.env.VYPLO_URL = prevVyploUrlEnv;
    else delete process.env.VYPLO_URL;
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
});

test('15. Angular First-Class Support: Detection, angular.json proxyConfig + vyplo.proxy.cjs, src/index.html Admin Bar, Angular Router /blog/:slug, .angular Skip, Prefill, TS4111 Strict SDK & Doctor', async () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-angular-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };
  const prevVyploUrlEnv = process.env.VYPLO_URL;
  delete process.env.VYPLO_URL;

  try {
    // ------------------------------------------------------------------------
    // A. Full Angular 22 + SSR + TS 6 (noPropertyAccessFromIndexSignature) fixture
    // ------------------------------------------------------------------------
    const angularDir = mk('full');
    writeText(
      path.join(angularDir, 'package.json'),
      JSON.stringify(
        {
          name: 'devisio-angular',
          private: true,
          scripts: {
            start: 'ng serve',
            build: 'ng build',
          },
          dependencies: {
            '@angular/core': '^22.3.0',
            '@angular/ssr': '^22.3.0',
          },
          devDependencies: {
            '@angular/build': '^22.3.0',
            typescript: '~6.0.2',
          },
        },
        null,
        2
      ) + '\n'
    );

    const originalAngularJson =
      JSON.stringify(
        {
          $schema: './node_modules/@angular/cli/lib/config/schema.json',
          version: 1,
          projects: {
            devisio: {
              projectType: 'application',
              root: '',
              sourceRoot: 'src',
              architect: {
                build: {
                  builder: '@angular/build:application',
                  options: {
                    index: 'src/index.html',
                    browser: 'src/main.ts',
                    server: 'src/main.server.ts',
                  },
                },
                serve: {
                  builder: '@angular/build:dev-server',
                  configurations: {
                    development: {
                      buildTarget: 'devisio:build:development',
                    },
                  },
                },
              },
            },
          },
        },
        null,
        2
      ) + '\n';
    const angularJsonPath = path.join(angularDir, 'angular.json');
    writeText(angularJsonPath, originalAngularJson);

    writeText(
      path.join(angularDir, 'tsconfig.json'),
      JSON.stringify(
        {
          compileOnSave: false,
          compilerOptions: {
            strict: true,
            noPropertyAccessFromIndexSignature: true,
            noImplicitOverride: true,
            noImplicitReturns: true,
            moduleResolution: 'bundler',
          },
        },
        null,
        2
      ) + '\n'
    );
    writeText(
      path.join(angularDir, 'tsconfig.app.json'),
      JSON.stringify(
        {
          extends: './tsconfig.json',
          compilerOptions: { outDir: './out-tsc/app', types: ['node'] },
          include: ['src/**/*.ts'],
        },
        null,
        2
      ) + '\n'
    );

    const originalIndexHtml = [
      '<!doctype html>',
      '<html lang="fr">',
      '<head>',
      '  <meta charset="utf-8">',
      '  <title>Devisio</title>',
      '  <base href="/">',
      '</head>',
      '<body><app-root></app-root></body>',
      '</html>',
      '',
    ].join('\n');
    const indexHtmlPath = path.join(angularDir, 'src', 'index.html');
    writeText(indexHtmlPath, originalIndexHtml);

    writeText(
      path.join(angularDir, 'src', 'app', 'lib', 'site.ts'),
      [
        'export const SITE = {',
        "  name: 'Devisio',",
        "  tagline: 'Devis et factures pour indépendants',",
        "  email: 'contact@devisio.example',",
        '} as const;',
        '',
      ].join('\n')
    );

    writeText(
      path.join(angularDir, 'src', 'app', 'app.routes.ts'),
      [
        "import type { Routes } from '@angular/router';",
        '',
        'export const routes: Routes = [',
        "  { path: 'blog/categorie/:categorie', loadComponent: () => import('./blog/cat.component').then(m => m.CatComponent) },",
        "  { path: 'blog/auteur/:auteur', loadComponent: () => import('./blog/author.component').then(m => m.AuthorComponent) },",
        "  { path: 'blog/page/:page', loadComponent: () => import('./blog/list.component').then(m => m.ListComponent) },",
        "  { path: 'blog/:slug', loadComponent: () => import('./blog/post.component').then(m => m.PostComponent) },",
        '  {',
        "    path: 'docs',",
        '    children: [',
        "      { path: ':section/:slug', loadComponent: () => import('./docs/doc.component').then(m => m.DocComponent) },",
        '    ],',
        '  },',
        '];',
        '',
      ].join('\n')
    );

    writeText(
      path.join(angularDir, 'src', 'app', 'content', 'resolvers.ts'),
      [
        "import type { ResolveFn } from '@angular/router';",
        '',
        'export interface Post { slug: string; title: string; }',
        '',
        'export const postResolver: ResolveFn<Post> = (route) => {',
        "  return { slug: route.paramMap.get('slug') ?? '', title: 'Demo' };",
        '};',
        '',
      ].join('\n')
    );

    writeText(
      path.join(angularDir, 'src', 'server.ts'),
      [
        "import express from 'express';",
        'const app = express();',
        'const handlers = { contact: (_req: unknown, res: { json: (v: unknown) => void }) => res.json({ ok: true }) };',
        "app.post('/api/contact', handlers.contact);",
        'export default app;',
        '',
      ].join('\n')
    );

    // Generated .angular/ cache directory must be skipped by Smart Locator
    writeText(
      path.join(angularDir, '.angular', 'cache', 'fake.ts'),
      [
        "import type { ResolveFn } from '@angular/router';",
        'export const postResolver: ResolveFn<unknown> = () => null;',
        "app.post('/api/contact', () => {});",
        '',
      ].join('\n')
    );

    // Multi-collection Markdown content (1 post, 1 page, 2 collection items)
    writeText(
      path.join(angularDir, 'content', 'blog', 'hello-angular.md'),
      [
        '---',
        'title: Bonjour Angular',
        'slug: hello-angular',
        'description: Premier article Angular importe dans Vyplo.',
        'date: 2026-12-01',
        '---',
        '',
        'Contenu Markdown pour tester Angular avec Vyplo.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(angularDir, 'content', 'legal', 'mentions-legales.md'),
      [
        '---',
        'title: Mentions Legales',
        'slug: mentions-legales',
        'description: Mentions legales de Devisio.',
        '---',
        '',
        'Informations legales de Devisio.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(angularDir, 'content', 'docs', 'demarrer', 'intro.md'),
      [
        '---',
        'title: Demarrer avec Devisio',
        'description: Guide de prise en main Devisio.',
        '---',
        '',
        'Bienvenue dans la documentation Devisio.',
        '',
      ].join('\n')
    );

    writeText(
      path.join(angularDir, 'content', 'changelog', 'v1.md'),
      [
        '---',
        'title: Version 1.0',
        'description: Sortie initiale de Devisio.',
        '---',
        '',
        'Nouveautes de la version 1.0.',
        '',
      ].join('\n')
    );

    const res = connectProject(angularDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'fr',
      agent: 'claude',
      importContent: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'angular');
    assert.equal(res.stack.language, 'ts');
    assert.equal(res.stack.configFile, 'angular.json');
    assert.equal(res.stack.envFile, '.env');
    assert.equal(res.stack.devScript, 'start');
    assert.equal(res.postUrlPattern, '/blog/{slug}');
    assert.equal(res.frontendUrl, 'http://localhost:4200');

    // angular.json patched with proxyConfig: "vyplo.proxy.cjs" + angular.json.bak preserved
    assert.equal(res.proxy.status, 'patched');
    assert.equal(res.proxy.proxyFile, 'vyplo.proxy.cjs');
    assert.equal(res.proxy.backupFile, 'angular.json.bak');
    assert.equal(fs.readFileSync(`${angularJsonPath}.bak`, 'utf8'), originalAngularJson, 'angular.json.bak must preserve original');
    const patchedAngularJson = JSON.parse(fs.readFileSync(angularJsonPath, 'utf8'));
    assert.equal(
      patchedAngularJson.projects.devisio.architect.serve.options.proxyConfig,
      'vyplo.proxy.cjs',
      'angular.json must wire proxyConfig: "vyplo.proxy.cjs"'
    );

    // vyplo.proxy.cjs syntax + exported routes + xfwd/changeOrigin/secure + non-interference with custom /api/*
    const proxyPath = path.join(angularDir, 'vyplo.proxy.cjs');
    assert.equal(fs.existsSync(proxyPath), true, 'vyplo.proxy.cjs must be created');
    checkJsSyntax(proxyPath);
    const localRequire = createRequire(import.meta.url);
    const proxyConfig = localRequire(proxyPath);
    assert.equal(typeof proxyConfig, 'object');
    for (const route of ['/admin', '/api/admin', '/preview', '/embed.js', '/_vyplo']) {
      assert.deepEqual(
        proxyConfig[route],
        {
          target: 'http://localhost:8797',
          secure: true,
          changeOrigin: true,
          xfwd: true,
        },
        `vyplo.proxy.cjs must proxy ${route} with xfwd: true, changeOrigin: true, secure: true (TLS verified for non-loopback HTTPS)`
      );
    }
    assert.equal(proxyConfig['/api/newsletter'], undefined, 'vyplo.proxy.cjs must NOT proxy /api/newsletter');
    assert.equal(proxyConfig['/api/contact'], undefined, 'vyplo.proxy.cjs must NOT proxy /api/contact');
    assert.equal(proxyConfig['/api'], undefined, 'vyplo.proxy.cjs must NOT catch-all proxy /api');

    // src/index.html Admin Bar injection + src/index.html.bak
    assert.equal(res.adminBar.status, 'patched');
    assert.equal(res.adminBar.file, 'src/index.html');
    const patchedIndexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const scriptTag = '<script src="/embed.js" defer></script>';
    const scriptIdx = patchedIndexHtml.indexOf(scriptTag);
    const bodyCloseIdx = patchedIndexHtml.toLowerCase().lastIndexOf('</body>');
    assert.ok(
      scriptIdx !== -1 && bodyCloseIdx !== -1 && scriptIdx < bodyCloseIdx,
      'src/index.html must contain <script src="/embed.js" defer></script> before </body>'
    );
    assert.equal(fs.readFileSync(`${indexHtmlPath}.bak`, 'utf8'), originalIndexHtml, 'src/index.html.bak must preserve original');

    // .env sets VYPLO_URL, VYPLO_PORT, VYPLO_FRONTEND_URL, VYPLO_POST_URL_PATTERN and NO bare PORT=
    const updatedEnv = fs.readFileSync(path.join(angularDir, '.env'), 'utf8');
    assert.ok(updatedEnv.includes('VYPLO_URL=http://localhost:8797'), '.env must set VYPLO_URL');
    assert.ok(updatedEnv.includes('VYPLO_PORT=8797'), '.env must set VYPLO_PORT');
    assert.ok(updatedEnv.includes('VYPLO_FRONTEND_URL=http://localhost:4200'), '.env must set VYPLO_FRONTEND_URL=http://localhost:4200');
    assert.ok(updatedEnv.includes('VYPLO_POST_URL_PATTERN=/blog/{slug}'), '.env must set VYPLO_POST_URL_PATTERN=/blog/{slug}');
    assert.equal(/^\s*(?:export\s+)?PORT\s*=/m.test(updatedEnv), false, '.env must NOT add bare PORT=');

    // src/lib/vyplo.ts TS4111-safe bracket notation (noPropertyAccessFromIndexSignature: true)
    assert.equal(res.client.file, 'src/lib/vyplo.ts');
    const sdkTsPath = path.join(angularDir, 'src', 'lib', 'vyplo.ts');
    assert.equal(fs.existsSync(sdkTsPath), true, 'src/lib/vyplo.ts must be created');
    const sdkTs = fs.readFileSync(sdkTsPath, 'utf8');
    assert.ok(sdkTs.includes("['VYPLO_URL']"), "src/lib/vyplo.ts must use bracket notation ['VYPLO_URL']");
    assert.ok(sdkTs.includes("['VYPLO_TOKEN']"), "src/lib/vyplo.ts must use bracket notation ['VYPLO_TOKEN']");
    assert.ok(sdkTs.includes("headers['Authorization']"), "src/lib/vyplo.ts must use bracket notation headers['Authorization']");
    assert.ok(sdkTs.includes("body['ok']"), "src/lib/vyplo.ts must use bracket notation body['ok']");
    assert.equal(/env\??\.VYPLO_URL\b/.test(sdkTs), false, 'src/lib/vyplo.ts must have ZERO bare env.VYPLO_URL');
    assert.equal(/\.VYPLO_TOKEN\b/.test(sdkTs), false, 'src/lib/vyplo.ts must have ZERO bare .VYPLO_TOKEN');
    assert.equal(sdkTs.includes('headers.Authorization'), false, 'src/lib/vyplo.ts must have ZERO bare headers.Authorization');
    assert.equal(sdkTs.includes('body.ok'), false, 'src/lib/vyplo.ts must have ZERO bare body.ok');

    // Imported exact counts + SQLite site_config & setup_prefill
    assert.equal(res.import.importedPosts, 1);
    assert.equal(res.import.importedPages, 1);
    assert.equal(res.import.importedCollectionItems, 2);

    const mainDbPath = path.join(angularDir, '.local-data', 'main.sqlite');
    const mainDb = new DatabaseSync(mainDbPath, { readOnly: true });
    try {
      const siteCfgRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'site_config' LIMIT 1").get();
      const siteCfg = JSON.parse(siteCfgRow.value_json);
      assert.equal(siteCfg.site_name, 'Devisio');
      assert.equal(siteCfg.tagline, 'Devis et factures pour indépendants');

      const prefillRow = mainDb.prepare("SELECT value_json FROM settings WHERE key = 'setup_prefill' LIMIT 1").get();
      const prefill = JSON.parse(prefillRow.value_json);
      assert.equal(prefill.email, 'contact@devisio.example');
    } finally {
      mainDb.close();
    }

    // Smart Locator hits src/app/content/resolvers.ts & src/server.ts, and skips .angular/
    assert.ok(Array.isArray(res.loaderHits));
    assert.ok(
      res.loaderHits.some(
        (h) => h.file === 'src/app/content/resolvers.ts' && h.pattern === 'Angular Route ResolveFn content resolver'
      ),
      'loaderHits must include src/app/content/resolvers.ts'
    );
    assert.ok(
      res.loaderHits.some(
        (h) => h.file === 'src/server.ts' && h.pattern === 'Express / Angular SSR form endpoint'
      ),
      'loaderHits must include src/server.ts'
    );
    assert.equal(
      res.loaderHits.some((h) => h.file.startsWith('.angular/') || h.file.includes('/.angular/')),
      false,
      'loaderHits must NOT include anything under .angular/'
    );

    // Idempotency (force: true): 0 new imports, single /embed.js in src/index.html
    const resForce = connectProject(angularDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'fr',
      force: true,
      importContent: true,
    });
    assert.equal(resForce.ok, true);
    assert.equal(resForce.import.importedPosts, 0);
    assert.equal(resForce.import.importedPages, 0);
    assert.equal(resForce.import.importedCollectionItems, 0);

    const indexHtmlAfterForce = fs.readFileSync(indexHtmlPath, 'utf8');
    const embedMatches = indexHtmlAfterForce.match(/\/embed\.js\b/gi) || [];
    assert.equal(embedMatches.length, 1, 'src/index.html must still contain a single /embed.js tag after --force');

    // runDoctor(dir, { live: false }) -> project:stack, config:proxy, config:admin-bar, database:sqlite all ok
    const docReport = await runDoctor(angularDir, { live: false });
    assert.equal(docReport.ok, true);
    assert.equal(docReport.healthy, true);
    const findDocCheck = (id) => docReport.checks.find((ch) => ch.id === id);
    assert.equal(findDocCheck('project:stack')?.status, 'ok');
    assert.equal(findDocCheck('config:proxy')?.status, 'ok');
    assert.equal(findDocCheck('config:admin-bar')?.status, 'ok');
    assert.equal(findDocCheck('database:sqlite')?.status, 'ok');

    // ------------------------------------------------------------------------
    // B. Second Angular fixture with adminBar: false (--no-admin-bar)
    // ------------------------------------------------------------------------
    const angularNoBarDir = mk('no-admin-bar');
    writeText(
      path.join(angularNoBarDir, 'package.json'),
      JSON.stringify(
        {
          name: 'angular-no-admin-bar',
          private: true,
          scripts: { start: 'ng serve' },
          dependencies: { '@angular/core': '^22.3.0' },
        },
        null,
        2
      ) + '\n'
    );
    writeText(path.join(angularNoBarDir, 'angular.json'), originalAngularJson);
    const noBarIndexHtmlPath = path.join(angularNoBarDir, 'src', 'index.html');
    writeText(noBarIndexHtmlPath, originalIndexHtml);

    const noBarRes = connectProject(angularNoBarDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'en',
      adminBar: false,
      importContent: false,
    });
    assert.equal(noBarRes.ok, true);
    assert.equal(noBarRes.stack.framework, 'angular');
    assert.equal(noBarRes.adminBar.status, 'disabled');
    assert.equal(
      fs.readFileSync(noBarIndexHtmlPath, 'utf8'),
      originalIndexHtml,
      'src/index.html must remain untouched when adminBar: false'
    );
    assert.equal(
      fs.existsSync(`${noBarIndexHtmlPath}.bak`),
      false,
      'src/index.html.bak must not be created when adminBar: false'
    );

    // ------------------------------------------------------------------------
    // C. Third Angular fixture with existing custom proxyConfig ("proxy.custom.json") & force: false
    // ------------------------------------------------------------------------
    const angularCustomProxyDir = mk('custom-proxy');
    writeText(
      path.join(angularCustomProxyDir, 'package.json'),
      JSON.stringify(
        {
          name: 'angular-custom-proxy',
          private: true,
          scripts: { start: 'ng serve' },
          dependencies: { '@angular/core': '^22.3.0' },
        },
        null,
        2
      ) + '\n'
    );
    const customProxyAngularJson =
      JSON.stringify(
        {
          version: 1,
          projects: {
            devisio: {
              projectType: 'application',
              root: '',
              sourceRoot: 'src',
              architect: {
                build: {
                  builder: '@angular/build:application',
                  options: { index: 'src/index.html' },
                },
                serve: {
                  builder: '@angular/build:dev-server',
                  options: {
                    proxyConfig: 'proxy.custom.json',
                  },
                },
              },
            },
          },
        },
        null,
        2
      ) + '\n';
    const customProxyAngularJsonPath = path.join(angularCustomProxyDir, 'angular.json');
    writeText(customProxyAngularJsonPath, customProxyAngularJson);
    writeText(path.join(angularCustomProxyDir, 'src', 'index.html'), originalIndexHtml);

    const customProxyRes = connectProject(angularCustomProxyDir, {
      vyploUrl: 'http://localhost:8797',
      defaultLang: 'en',
      force: false,
      importContent: false,
    });
    assert.equal(customProxyRes.ok, true);
    assert.equal(customProxyRes.stack.framework, 'angular');
    assert.equal(customProxyRes.proxy.status, 'manual_snippet');
    assert.equal(customProxyRes.proxy.backupFile, null);
    assert.equal(
      fs.readFileSync(customProxyAngularJsonPath, 'utf8'),
      customProxyAngularJson,
      'angular.json with custom proxyConfig must remain completely untouched when force: false'
    );
    const customParsed = JSON.parse(fs.readFileSync(customProxyAngularJsonPath, 'utf8'));
    assert.equal(customParsed.projects.devisio.architect.serve.options.proxyConfig, 'proxy.custom.json');
    assert.equal(
      fs.existsSync(`${customProxyAngularJsonPath}.bak`),
      false,
      'angular.json.bak must not be created on manual_snippet'
    );
  } finally {
    if (prevVyploUrlEnv !== undefined) process.env.VYPLO_URL = prevVyploUrlEnv;
    else delete process.env.VYPLO_URL;
    for (const dir of tmpDirs) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  }
});
