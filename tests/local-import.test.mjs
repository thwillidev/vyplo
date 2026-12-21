/**
 * Vyplo Lot 9C Functional & Security Test Suite (Zero Dependencies — uses node:test)
 * Covers:
 *  1. Local .md/.mdx Zero-SEO-Loss Auto-Import + Local Raster Images + --no-import (`connectProject` & CLI)
 *  2. Local JSON Auto-Import (`data/posts.json`) & Non-CMS JSON Exclusion
 *  3. Native `node:sqlite` Read-Only Introspection & Comment Preservation
 *  4. Read-Only Frontend Smart Locator & `VYPLO_CONNECT_GUIDE.md`
 *  5. Direct CLI `node bin/cli.js import <source>` across WXR XML, Sanity NDJSON, Payload JSON, Substack CSV, SQLite & MD dir
 *  6. Red-Team Security Suite (Path Traversal, SVG/Fake-PNG Polyglots, Symlink/Junction Escape, Hostile SQLite Table Names, Dry-Run Guarantee)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { connectProject } from '../bin/connect.mjs';
import {
  extractEntriesFromSqlite,
  importLocalImageIntoVyplo,
  importLocalSourcesIntoVyplo,
  introspectSqliteDatabase,
  isContainedRealPath,
  scanFrontendDataLoaders,
  scanLocalProjectSources,
} from '../bin/local-import.mjs';
import { migrateNodeDatabase } from '../src/adapters/node.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(REPO_ROOT, 'bin', 'cli.js');
const MIGRATION_SQL_PATH = path.join(REPO_ROOT, 'migrations', '0001_core.sql');

// Two distinct valid 1x1 PNG binaries (authentic PNG magic signature 89 50 4E 47 0D 0A 1A 0A + IHDR/IDAT/IEND)
const VALID_PNG_HERO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);
const VALID_PNG_DIAGRAM = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function writeBytes(filePath, buf) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function listTreeRelative(rootDir, currentDir = rootDir) {
  const entries = [];
  for (const dirent of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const abs = path.join(currentDir, dirent.name);
    const rel = path.relative(rootDir, abs).replace(/\\/g, '/');
    entries.push(rel);
    if (dirent.isDirectory() && !dirent.isSymbolicLink()) {
      entries.push(...listTreeRelative(rootDir, abs));
    }
  }
  return entries.sort();
}

function snapshotFileHashes(rootDir, fileRelPaths) {
  const hashes = new Map();
  for (const rel of fileRelPaths) {
    const abs = path.join(rootDir, ...rel.split('/'));
    hashes.set(rel, sha256File(abs));
  }
  return hashes;
}

function createIsolatedVyploCtx() {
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

  return {
    db,
    memStore,
    ctx: {
      platform: 'node',
      env: {},
      executionCtx: null,
      db: wrappedDb,
      storage,
      ai: null,
      assets: null,
      publicDir: path.join(REPO_ROOT, 'public'),
      siteUrl: 'http://localhost:8788',
      secrets: {
        sessionSecret: crypto.randomBytes(32).toString('hex'),
        ipSalt: crypto.randomBytes(16).toString('hex'),
      },
    },
    close() {
      try { db.close(); } catch { /* ignore */ }
    },
  };
}

function queryReadOnlyDb(dbPath, fn) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return fn(db);
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function cleanCliEnv() {
  const env = { ...process.env };
  delete env.VYPLO_URL;
  delete env.VYPLO_DATA_DIR;
  delete env.VYPLO_STORAGE_DIR;
  return env;
}

function buildPrismaSqliteFixture(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE Post (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        published INTEGER NOT NULL DEFAULT 1,
        metaTitle TEXT,
        metaDescription TEXT,
        jsonLd TEXT,
        createdAt TEXT
      );
      CREATE TABLE Comment (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        postId INTEGER NOT NULL,
        authorName TEXT NOT NULL,
        authorEmail TEXT,
        body TEXT NOT NULL,
        status TEXT DEFAULT 'approved',
        createdAt TEXT
      );
    `);

    const lexicalContent = JSON.stringify({
      root: {
        type: 'root',
        children: [
          {
            type: 'heading',
            tag: 'h2',
            children: [{ type: 'text', text: 'Zero-Loss Prisma Migration' }],
          },
          {
            type: 'paragraph',
            children: [
              { type: 'text', text: 'Preserves ' },
              { type: 'text', text: 'Lexical rich text', format: 1 },
              { type: 'text', text: ' and SEO metadata.' },
            ],
          },
        ],
      },
    });

    const howToJsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'HowTo',
      name: 'Migrate Prisma SQLite to Vyplo',
      step: [
        { '@type': 'HowToStep', text: 'Run npx vyplo connect' },
        { '@type': 'HowToStep', text: 'Verify migration-manifest.json' },
      ],
    });

    const p1 = db
      .prepare(
        `INSERT INTO Post (slug, title, content, published, metaTitle, metaDescription, jsonLd, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'prisma-lexical-guide',
        'Prisma Lexical Guide',
        lexicalContent,
        1,
        'Prisma Lexical Guide | SEO Title',
        'Preserve Prisma posts, Lexical bodies, JSON-LD, and comments.',
        howToJsonLd,
        '2026-09-10 14:30:00'
      );

    const p2 = db
      .prepare(
        `INSERT INTO Post (slug, title, content, published, metaTitle, metaDescription, jsonLd, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'prisma-markdown-draft',
        'Prisma Markdown Draft',
        '## Draft Notes\n\nThis draft uses **Markdown** body syntax.',
        0,
        'Draft Meta Title',
        'Draft Meta Description',
        null,
        '2026-09-12 08:15:00'
      );

    const p1Id = Number(p1.lastInsertRowid);
    const p2Id = Number(p2.lastInsertRowid);

    db.prepare(
      `INSERT INTO Comment (postId, authorName, authorEmail, body, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(p1Id, 'Alice Dev', 'alice@example.com', '<p>Super helpful <b>migration</b> guide!</p>', 'approved', '2026-09-11 09:00:00');

    db.prepare(
      `INSERT INTO Comment (postId, authorName, authorEmail, body, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(p1Id, 'Bob Ops', 'bob@example.com', 'Works smoothly with zero downtime.', 'pending', '2026-09-11 10:30:00');

    db.prepare(
      `INSERT INTO Comment (postId, authorName, authorEmail, body, status, createdAt)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(p2Id, 'Claire Reviewer', 'claire@example.com', 'Ready for review soon.', 'approved', '2026-09-12 11:00:00');
  } finally {
    db.close();
  }
}

// ============================================================================
// 1. Local .md / .mdx Zero-SEO-Loss Auto-Import + Local Images (`connectProject`)
// ============================================================================

test('1. Local .md/.mdx Zero-SEO-Loss Auto-Import + Local Images + --no-import (connectProject)', () => {
  const tmpDirs = [];
  const mk = (label) => {
    const dir = makeTempDir(`vyplo-9c-mdx-${label}-`);
    tmpDirs.push(dir);
    return dir;
  };

  const mdxContent = [
    '---',
    'title: "Guide SEO Technique 2027"',
    'slug: guide-seo-2027',
    'description: "Guide complet pour préserver le SEO technique en 2027."',
    'meta_title: "Guide SEO 2027 | Vyplo"',
    'canonical_url: "https://example.com/fr/guide-seo-2027"',
    'robots: "noindex, follow"',
    'published_at: "2027-01-15 10:30:00"',
    'old_path: "/blog/2027/guide-seo-2027"',
    'tags:',
    '  - seo',
    '  - edge',
    'image: ./hero.png',
    '---',
    '',
    '# Guide SEO Technique 2027',
    '',
    'Voici notre architecture Edge :',
    '',
    '![Diagram](/images/diagram.png)',
    '',
    '<script type="application/ld+json">',
    '{',
    '  "@context": "https://schema.org",',
    '  "@type": "FAQPage",',
    '  "mainEntity": [',
    '    {',
    '      "@type": "Question",',
    '      "name": "Vyplo préserve-t-il le SEO ?",',
    '      "acceptedAnswer": {',
    '        "@type": "Answer",',
    '        "text": "Oui, 100% des slugs, balises méta et JSON-LD sont préservés."',
    '      }',
    '    }',
    '  ]',
    '}',
    '</script>',
    '',
  ].join('\n');

  const scaffoldNextProject = (dir) => {
    writeText(
      path.join(dir, 'package.json'),
      JSON.stringify(
        {
          name: 'next-mdx-seo',
          type: 'module',
          scripts: { dev: 'next dev' },
          dependencies: { next: '15.2.0', react: '19.0.0' },
        },
        null,
        2
      ) + '\n'
    );
    writeText(path.join(dir, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }\n');
    writeText(path.join(dir, 'next.config.mjs'), 'export default { reactStrictMode: true };\n');
    writeText(path.join(dir, 'app', 'page.tsx'), 'export default function Home() { return <main>Home</main>; }\n');
    writeBytes(path.join(dir, 'content', 'posts', 'hero.png'), VALID_PNG_HERO);
    writeBytes(path.join(dir, 'public', 'images', 'diagram.png'), VALID_PNG_DIAGRAM);
    writeText(path.join(dir, 'content', 'posts', 'guide-seo-2027.mdx'), mdxContent);
  };

  try {
    // 1A. Dry-run first: strictly 0 disk writes, 0 .local-data, 0 storage, 0 manifest
    const nextDir = mk('live');
    scaffoldNextProject(nextDir);

    const treeBeforeDryRun = listTreeRelative(nextDir);
    const dryRes = connectProject(nextDir, {
      vyploUrl: 'http://localhost:8788',
      defaultLang: 'fr',
      dryRun: true,
    });

    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.import.status, 'would_import');
    assert.equal(dryRes.import.plannedPosts, 1);
    assert.equal(dryRes.import.importedPosts, 0);
    assert.equal(dryRes.import.localImagesPlanned, 2);
    assert.equal(dryRes.import.localImagesImported, 0);
    assert.equal(dryRes.import.seoPreserved, 1);
    assert.equal(dryRes.import.schemasPreserved, 1);
    assert.equal(dryRes.import.redirectsPlanned, 1);
    assert.deepEqual(listTreeRelative(nextDir), treeBeforeDryRun, 'dryRun must perform 0 disk writes');
    assert.equal(fs.existsSync(path.join(nextDir, '.local-data')), false, 'dryRun must not create .local-data');
    assert.equal(fs.existsSync(path.join(nextDir, 'storage')), false, 'dryRun must not create storage');
    assert.equal(fs.existsSync(path.join(nextDir, 'migration-manifest.json')), false, 'dryRun must not write manifest');

    // 1B. Live connectProject
    const liveRes = connectProject(nextDir, {
      vyploUrl: 'http://localhost:8788',
      defaultLang: 'fr',
    });

    assert.equal(liveRes.ok, true);
    assert.equal(liveRes.import.status, 'imported');
    assert.equal(liveRes.import.importedPosts, 1);
    assert.equal(liveRes.import.localImagesImported, 2);
    assert.equal(liveRes.import.seoPreserved, 1);
    assert.equal(liveRes.import.schemasPreserved, 1);
    assert.equal(liveRes.import.redirectsCreated, 1);
    assert.equal(liveRes.manifest.status, 'created');
    assert.equal(liveRes.manifest.file, 'migration-manifest.json');

    const vyploDbPath = path.join(nextDir, '.local-data', 'main.sqlite');
    assert.equal(fs.existsSync(vyploDbPath), true, 'Local Vyplo SQLite DB must exist');

    const dbCheck = queryReadOnlyDb(vyploDbPath, (db) => {
      const post = db
        .prepare(
          `SELECT c.id AS content_id, c.post_type, c.status, c.featured_media_id, c.published_at, c.robots_meta_json,
                  ct.lang, ct.slug, ct.title, ct.summary, ct.body_html, ct.seo_title, ct.seo_description,
                  ct.canonical_url, ct.robots_index, ct.schema_type, ct.schema_data_json
           FROM content c
           JOIN content_translations ct ON ct.content_id = c.id
           WHERE ct.slug = ?`
        )
        .get('guide-seo-2027');

      const mediaRows = db.prepare('SELECT id, storage_key, mime_type, original_url, uploaded_to_id FROM media ORDER BY id ASC').all();
      const tagRows = db
        .prepare(
          `SELECT tt.name, tt.slug FROM content_terms ctr
           JOIN terms t ON t.id = ctr.term_id
           JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = 'fr'
           WHERE ctr.content_id = ? AND t.taxonomy = 'tag'
           ORDER BY tt.name ASC`
        )
        .all(post.content_id);
      const redirects = db.prepare('SELECT from_path, to_path, status_code FROM redirects').all();

      return { post, mediaRows, tagRows, redirects };
    });

    // Exact slug & 1:1 SEO preservation
    assert.ok(dbCheck.post, 'guide-seo-2027 must exist in Vyplo DB');
    assert.equal(dbCheck.post.lang, 'fr');
    assert.equal(dbCheck.post.slug, 'guide-seo-2027');
    assert.equal(dbCheck.post.title, 'Guide SEO Technique 2027');
    assert.equal(dbCheck.post.seo_title, 'Guide SEO 2027 | Vyplo');
    assert.equal(dbCheck.post.seo_description, 'Guide complet pour préserver le SEO technique en 2027.');
    assert.equal(dbCheck.post.canonical_url, 'https://example.com/fr/guide-seo-2027');
    assert.equal(dbCheck.post.robots_index, 0, 'robots: noindex must set robots_index = 0');
    assert.deepEqual(JSON.parse(dbCheck.post.robots_meta_json), { noindex: true });
    assert.equal(dbCheck.post.published_at, '2027-01-15 10:30:00');

    // Embedded JSON-LD schema preserved safely as Custom schema
    assert.equal(dbCheck.post.schema_type, 'Custom');
    const schemaWrapper = JSON.parse(dbCheck.post.schema_data_json);
    assert.ok(typeof schemaWrapper.custom_json === 'string' && schemaWrapper.custom_json.length > 0);
    const parsedLd = JSON.parse(schemaWrapper.custom_json);
    assert.equal(parsedLd['@type'], 'FAQPage');
    assert.equal(parsedLd.mainEntity[0].name, 'Vyplo préserve-t-il le SEO ?');
    assert.equal(dbCheck.post.body_html.includes('<script'), false, 'Raw <script> tag must be stripped from body_html');

    // Both local PNG images imported into media + storage/
    assert.equal(dbCheck.mediaRows.length, 2, 'Both hero.png and diagram.png must be imported');
    assert.ok(dbCheck.post.featured_media_id > 0, 'featured_media_id must be set');
    const featuredMedia = dbCheck.mediaRows.find((m) => m.id === dbCheck.post.featured_media_id);
    assert.ok(featuredMedia, 'featured_media_id must reference a media row');
    assert.equal(featuredMedia.mime_type, 'image/png');
    assert.equal(featuredMedia.uploaded_to_id, dbCheck.post.content_id);
    const featuredDiskPath = path.join(nextDir, 'storage', ...featuredMedia.storage_key.split('/'));
    assert.equal(fs.existsSync(featuredDiskPath), true, 'Featured PNG must exist in storage/');
    assert.deepEqual(fs.readFileSync(featuredDiskPath), VALID_PNG_HERO, 'Stored hero PNG bytes must match source');

    const inlineMedia = dbCheck.mediaRows.find((m) => m.id !== dbCheck.post.featured_media_id);
    assert.ok(inlineMedia, 'Inline diagram.png media row must exist');
    assert.equal(inlineMedia.mime_type, 'image/png');
    assert.ok(
      dbCheck.post.body_html.includes(`<img src="${inlineMedia.original_url}"`),
      `Inline <img src> must be rewritten to ${inlineMedia.original_url} (got: ${dbCheck.post.body_html})`
    );
    const inlineDiskPath = path.join(nextDir, 'storage', ...inlineMedia.storage_key.split('/'));
    assert.equal(fs.existsSync(inlineDiskPath), true, 'Inline diagram PNG must exist in storage/');
    assert.deepEqual(fs.readFileSync(inlineDiskPath), VALID_PNG_DIAGRAM, 'Stored diagram PNG bytes must match source');

    // Tags & 301 redirect
    assert.deepEqual(
      dbCheck.tagRows.map((t) => t.slug),
      ['edge', 'seo']
    );
    assert.equal(dbCheck.redirects.length, 1);
    assert.equal(dbCheck.redirects[0].from_path, '/blog/2027/guide-seo-2027');
    assert.equal(dbCheck.redirects[0].to_path, '/fr/guide-seo-2027');
    assert.equal(dbCheck.redirects[0].status_code, 301);

    // migration-manifest.json validation
    const manifestPath = path.join(nextDir, 'migration-manifest.json');
    assert.equal(fs.existsSync(manifestPath), true, 'migration-manifest.json must be created');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.lang, 'fr');
    assert.equal(manifest.dryRun, false);
    assert.equal(manifest.summary.importedPosts, 1);
    assert.equal(manifest.summary.localImagesImported, 2);
    assert.equal(manifest.summary.seoPreserved, 1);
    assert.equal(manifest.summary.schemasPreserved, 1);
    assert.equal(manifest.summary.redirectsCreated, 1);
    assert.equal(manifest.entries.length, 1);
    const entry0 = manifest.entries[0];
    assert.equal(entry0.slug, 'guide-seo-2027');
    assert.equal(entry0.lang, 'fr');
    assert.equal(entry0.hasSeo, true);
    assert.equal(entry0.hasSchema, true);
    assert.equal(entry0.schemaType, 'Custom');
    assert.equal(entry0.redirectFrom, '/blog/2027/guide-seo-2027');
    assert.equal(entry0.redirectTo, '/fr/guide-seo-2027');
    assert.equal(entry0.featuredMediaId, featuredMedia.id);
    assert.equal(entry0.featuredImageUrl, featuredMedia.original_url);

    // 1C. connectProject with importContent: false (--no-import) skips import while still setting up proxy & SDK
    const noImportDir = mk('no-import');
    scaffoldNextProject(noImportDir);

    const noImpRes = connectProject(noImportDir, {
      vyploUrl: 'http://localhost:8788',
      defaultLang: 'fr',
      importContent: false,
    });
    assert.equal(noImpRes.ok, true);
    assert.equal(noImpRes.import.status, 'disabled');
    assert.equal(noImpRes.manifest.status, 'skipped');
    assert.equal(noImpRes.proxy.status, 'patched');
    assert.equal(noImpRes.client.status, 'created');
    assert.equal(fs.existsSync(path.join(noImportDir, '.local-data')), false, 'importContent:false must not create .local-data');
    assert.equal(fs.existsSync(path.join(noImportDir, 'migration-manifest.json')), false, 'importContent:false must not create manifest');
    assert.equal(fs.existsSync(path.join(noImportDir, 'vyplo.proxy.mjs')), true, 'Proxy helper must still be created');
    assert.equal(fs.existsSync(path.join(noImportDir, 'lib', 'vyplo.ts')), true, 'Client SDK must still be created');

    // Also verify CLI `--no-import` flag via `node bin/cli.js connect`
    const noImportCliDir = mk('no-import-cli');
    scaffoldNextProject(noImportCliDir);
    const cliOut = execFileSync(
      process.execPath,
      [CLI_PATH, 'connect', noImportCliDir, '--yes', '--url', 'http://localhost:8788', '--lang', 'fr', '--no-import'],
      { encoding: 'utf8', env: cleanCliEnv() }
    );
    assert.ok(cliOut.includes('--no-import'), 'CLI output should report --no-import skip');
    assert.equal(fs.existsSync(path.join(noImportCliDir, '.local-data')), false, 'CLI --no-import must not create .local-data');
    assert.equal(fs.existsSync(path.join(noImportCliDir, 'vyplo.proxy.mjs')), true, 'CLI --no-import must still configure proxy');
    assert.equal(fs.existsSync(path.join(noImportCliDir, 'lib', 'vyplo.ts')), true, 'CLI --no-import must still create SDK');
  } finally {
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

// ============================================================================
// 2. Local JSON Auto-Import (`data/posts.json`) & Non-CMS JSON Exclusion
// ============================================================================

test('2. Local JSON Auto-Import (data/posts.json) & Non-CMS JSON Exclusion', () => {
  const tmpDir = makeTempDir('vyplo-9c-json-');
  try {
    writeText(
      path.join(tmpDir, 'package.json'),
      JSON.stringify(
        {
          name: 'vite-json-blog',
          type: 'module',
          description: 'A Vite site with local JSON posts',
          scripts: { dev: 'vite' },
          dependencies: { react: '19.0.0' },
          devDependencies: { vite: '6.0.0' },
        },
        null,
        2
      ) + '\n'
    );
    writeText(path.join(tmpDir, 'tsconfig.json'), '{ "compilerOptions": { "target": "ES2022" } }\n');
    writeText(path.join(tmpDir, 'vite.config.mjs'), 'export default { server: { port: 5173 } };\n');
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });

    // Non-CMS JSON files even inside data/ that MUST NEVER be imported
    writeText(
      path.join(tmpDir, 'data', 'package.json'),
      JSON.stringify({ name: 'nested-pkg', title: 'Should Never Import', body: 'Ignored', slug: 'ignored-pkg' })
    );
    writeText(
      path.join(tmpDir, 'data', 'tsconfig.json'),
      JSON.stringify({ title: 'Should Never Import TSConfig', body: 'Ignored', slug: 'ignored-ts' })
    );
    writeText(
      path.join(tmpDir, 'data', 'migration-manifest.json'),
      JSON.stringify([{ title: 'Old Manifest Entry', slug: 'old-manifest', body: 'Ignored' }])
    );
    writeText(
      path.join(tmpDir, 'data', 'theme-config.json'),
      JSON.stringify({ primaryColor: '#10b981', darkMode: true })
    );

    // Legitimate CMS JSON posts
    const jsonPosts = [
      {
        slug: 'edge-caching-patterns',
        title: 'Edge Caching Patterns',
        summary: 'Stale-while-revalidate strategies at the edge.',
        body: '## Edge Caching\n\nServe cached responses in under 15ms globally.',
        status: 'published',
        published_at: '2026-10-01 09:00:00',
        seo_title: 'Edge Caching Patterns | Engineering',
        seo_description: 'Deep dive into edge caching and SWR.',
        canonical_url: 'https://blog.example.com/edge-caching-patterns',
        old_path: '/articles/edge-caching-patterns',
        tags: ['edge', 'performance'],
        json_ld: {
          '@context': 'https://schema.org',
          '@type': 'HowTo',
          name: 'Configure Edge SWR',
          step: [{ '@type': 'HowToStep', text: 'Set Cache-Control headers' }],
        },
      },
      {
        slug: 'zero-dep-cms-design',
        title: 'Zero-Dependency CMS Design',
        summary: 'Why zero runtime dependencies maximize edge longevity.',
        body: '<p>Pure ES Modules eliminate supply-chain bloat.</p>',
        status: 'published',
        published_at: '2026-10-05 12:00:00',
        seo_title: 'Zero-Dependency CMS Design',
        seo_description: 'Building resilient software with standard platform APIs.',
        tags: ['architecture', 'security'],
      },
    ];
    writeText(path.join(tmpDir, 'data', 'posts.json'), JSON.stringify(jsonPosts, null, 2) + '\n');

    // Scanner must find ONLY data/posts.json
    const preScan = scanLocalProjectSources(tmpDir, { defaultLang: 'en' });
    assert.equal(preScan.jsonFiles.length, 1, 'Only data/posts.json should be detected');
    assert.equal(preScan.jsonFiles[0].relPath, 'data/posts.json');
    assert.equal(preScan.jsonFiles[0].recordCount, 2);

    const res = connectProject(tmpDir, {
      vyploUrl: 'http://localhost:8789',
      defaultLang: 'en',
    });

    assert.equal(res.ok, true);
    assert.equal(res.stack.framework, 'vite-react');
    assert.equal(res.import.status, 'imported');
    assert.equal(res.import.importedPosts, 2);
    assert.equal(res.import.seoPreserved, 2);
    assert.equal(res.import.schemasPreserved, 1);
    assert.equal(res.import.redirectsCreated, 1);

    const dbPath = path.join(tmpDir, '.local-data', 'main.sqlite');
    const rows = queryReadOnlyDb(dbPath, (db) => {
      const posts = db
        .prepare(
          `SELECT ct.slug, ct.title, ct.seo_title, ct.seo_description, ct.canonical_url, ct.schema_type, ct.schema_data_json
           FROM content_translations ct ORDER BY ct.slug ASC`
        )
        .all();
      const redirects = db.prepare('SELECT from_path, to_path, status_code FROM redirects').all();
      return { posts, redirects };
    });

    assert.equal(rows.posts.length, 2, 'Exactly 2 posts from data/posts.json must be imported');
    assert.deepEqual(
      rows.posts.map((p) => p.slug),
      ['edge-caching-patterns', 'zero-dep-cms-design']
    );
    const edgePost = rows.posts[0];
    assert.equal(edgePost.seo_title, 'Edge Caching Patterns | Engineering');
    assert.equal(edgePost.canonical_url, 'https://blog.example.com/edge-caching-patterns');
    assert.equal(edgePost.schema_type, 'Custom');
    assert.equal(JSON.parse(JSON.parse(edgePost.schema_data_json).custom_json)['@type'], 'HowTo');
    assert.equal(rows.redirects.length, 1);
    assert.equal(rows.redirects[0].from_path, '/articles/edge-caching-patterns');
    assert.equal(rows.redirects[0].to_path, '/en/edge-caching-patterns');

    // Verify migration-manifest.json written accurately
    const manifest = JSON.parse(fs.readFileSync(path.join(tmpDir, 'migration-manifest.json'), 'utf8'));
    assert.equal(manifest.summary.importedPosts, 2);
    assert.deepEqual(
      manifest.entries.map((e) => e.slug),
      ['edge-caching-patterns', 'zero-dep-cms-design']
    );

    // Re-scanning after migration-manifest.json was created in root MUST still exclude it, package.json, tsconfig.json
    const postScan = scanLocalProjectSources(tmpDir, { defaultLang: 'en' });
    assert.deepEqual(
      postScan.jsonFiles.map((j) => j.relPath),
      ['data/posts.json'],
      'package.json, tsconfig.json, and migration-manifest.json must never be detected as CMS JSON sources'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. Native node:sqlite Read-Only Introspection & Comment Preservation
// ============================================================================

test('3. Native node:sqlite Read-Only Introspection & Comment Preservation', async () => {
  const tmpDir = makeTempDir('vyplo-9c-sqlite-');
  const iso = createIsolatedVyploCtx();

  try {
    const devDbPath = path.join(tmpDir, 'prisma', 'dev.db');
    buildPrismaSqliteFixture(devDbPath);

    // Snapshot source DB metadata & SHA-256 before read-only introspection/import
    const statBefore = fs.statSync(devDbPath);
    const shaBefore = sha256File(devDbPath);

    const intro = introspectSqliteDatabase(devDbPath);
    assert.equal(intro.ok, true);
    assert.equal(intro.contentTables.length, 1);
    assert.equal(intro.contentTables[0].name, 'Post');
    assert.equal(intro.contentTables[0].rowCount, 2);
    assert.equal(intro.contentTables[0].mapping.seo_title, 'metaTitle');
    assert.equal(intro.contentTables[0].mapping.seo_description, 'metaDescription');
    assert.equal(intro.contentTables[0].mapping.schema, 'jsonLd');
    assert.equal(intro.commentTables.length, 1);
    assert.equal(intro.commentTables[0].name, 'Comment');
    assert.equal(intro.commentTables[0].rowCount, 3);
    assert.equal(intro.commentTables[0].mapping.foreign_key, 'postId');

    const extracted = extractEntriesFromSqlite(devDbPath, { defaultLang: 'en' });
    assert.equal(extracted.length, 2);
    const lexEntry = extracted.find((e) => e.slug === 'prisma-lexical-guide');
    const draftEntry = extracted.find((e) => e.slug === 'prisma-markdown-draft');
    assert.ok(lexEntry && draftEntry);
    assert.equal(lexEntry.status, 'published');
    assert.ok(lexEntry.body_html.includes('<h2>Zero-Loss Prisma Migration</h2>'));
    assert.ok(lexEntry.body_html.includes('<strong>Lexical rich text</strong>'));
    assert.equal(lexEntry.seo_title, 'Prisma Lexical Guide | SEO Title');
    assert.equal(lexEntry.schema_type, 'Custom');
    assert.equal(lexEntry._sqliteComments.length, 2);
    assert.equal(draftEntry.status, 'draft');
    assert.ok(draftEntry.body_html.includes('<strong>Markdown</strong>'));
    assert.equal(draftEntry._sqliteComments.length, 1);

    // Import into isolated Vyplo DB via importLocalSourcesIntoVyplo
    const impRes = await importLocalSourcesIntoVyplo(iso.ctx, tmpDir, {
      defaultLang: 'en',
      createRedirects: true,
    });

    assert.equal(impRes.ok, true);
    assert.equal(impRes.importedPosts, 2);
    assert.equal(impRes.importedComments, 3);
    assert.equal(impRes.seoPreserved, 2);
    assert.equal(impRes.schemasPreserved, 1);

    // Verify source DB was NEVER modified and left zero WAL/SHM sidecar files
    const statAfter = fs.statSync(devDbPath);
    assert.equal(statAfter.size, statBefore.size, 'Source SQLite file size must remain unchanged');
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs, 'Source SQLite mtime must remain unchanged');
    assert.equal(sha256File(devDbPath), shaBefore, 'Source SQLite SHA-256 must remain identical');
    assert.equal(fs.existsSync(`${devDbPath}-wal`), false, 'Read-only introspection must not create -wal file');
    assert.equal(fs.existsSync(`${devDbPath}-shm`), false, 'Read-only introspection must not create -shm file');

    // Verify imported posts, SEO, JSON-LD, and linked comments in Vyplo DB
    const dbLexPost = await iso.ctx.db.first(
      `SELECT c.id AS content_id, c.status, c.published_at, ct.slug, ct.seo_title, ct.seo_description, ct.schema_type, ct.schema_data_json, ct.body_html
       FROM content c JOIN content_translations ct ON ct.content_id = c.id
       WHERE ct.slug = ?`,
      ['prisma-lexical-guide']
    );
    assert.ok(dbLexPost);
    assert.equal(dbLexPost.status, 'published');
    assert.equal(dbLexPost.seo_title, 'Prisma Lexical Guide | SEO Title');
    assert.equal(dbLexPost.seo_description, 'Preserve Prisma posts, Lexical bodies, JSON-LD, and comments.');
    assert.equal(dbLexPost.schema_type, 'Custom');
    const parsedSchema = JSON.parse(JSON.parse(dbLexPost.schema_data_json).custom_json);
    assert.equal(parsedSchema['@type'], 'HowTo');
    assert.equal(parsedSchema.name, 'Migrate Prisma SQLite to Vyplo');

    const post1Comments = await iso.ctx.db.all(
      'SELECT author_name, author_email, body, status FROM comments WHERE content_id = ? ORDER BY id ASC',
      [dbLexPost.content_id]
    );
    assert.equal(post1Comments.length, 2, 'Both comments for post 1 must be linked to its Vyplo content_id');
    assert.equal(post1Comments[0].author_name, 'Alice Dev');
    assert.equal(post1Comments[0].author_email, 'alice@example.com');
    assert.equal(post1Comments[0].status, 'approved');
    assert.equal(post1Comments[0].body.includes('<p>'), false, 'HTML tags in comment body must be stripped');
    assert.ok(post1Comments[0].body.includes('migration'));
    assert.equal(post1Comments[1].author_name, 'Bob Ops');
    assert.equal(post1Comments[1].status, 'pending');

    const dbDraftPost = await iso.ctx.db.first(
      `SELECT c.id AS content_id, c.status FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE ct.slug = ?`,
      ['prisma-markdown-draft']
    );
    assert.ok(dbDraftPost);
    assert.equal(dbDraftPost.status, 'draft');
    const post2Comments = await iso.ctx.db.all('SELECT author_name, body FROM comments WHERE content_id = ?', [
      dbDraftPost.content_id,
    ]);
    assert.equal(post2Comments.length, 1);
    assert.equal(post2Comments[0].author_name, 'Claire Reviewer');

    // Also verify the synchronous `connectProject` auto-import path (`importLocalSourcesSync`) with prisma/dev.db
    writeText(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'prisma-connect-sync', type: 'module', dependencies: { next: '15.2.0' } }, null, 2) + '\n'
    );
    writeText(path.join(tmpDir, 'next.config.mjs'), 'export default {};\n');

    const syncRes = connectProject(tmpDir, { vyploUrl: 'http://localhost:8788', defaultLang: 'en' });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.import.status, 'imported');
    assert.equal(syncRes.import.importedPosts, 2);
    assert.equal(syncRes.import.importedComments, 3);
    assert.equal(syncRes.import.schemasPreserved, 1);

    const syncDbStats = queryReadOnlyDb(path.join(tmpDir, '.local-data', 'main.sqlite'), (db) => ({
      posts: db.prepare('SELECT COUNT(*) AS cnt FROM content').get().cnt,
      comments: db.prepare('SELECT COUNT(*) AS cnt FROM comments').get().cnt,
      lexSchemaType: db.prepare("SELECT schema_type FROM content_translations WHERE slug = 'prisma-lexical-guide'").get().schema_type,
    }));
    assert.equal(syncDbStats.posts, 2);
    assert.equal(syncDbStats.comments, 3);
    assert.equal(syncDbStats.lexSchemaType, 'Custom');

    // Source prisma/dev.db must STILL be byte-identical after sync connectProject import
    assert.equal(sha256File(devDbPath), shaBefore, 'Source prisma/dev.db must remain byte-identical after connectProject');
    assert.equal(fs.existsSync(`${devDbPath}-wal`), false, 'connectProject must not leave -wal sidecar on source DB');
    assert.equal(fs.existsSync(`${devDbPath}-shm`), false, 'connectProject must not leave -shm sidecar on source DB');
  } finally {
    iso.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. Read-Only Frontend Smart Locator & VYPLO_CONNECT_GUIDE.md
// ============================================================================

test('4. Read-Only Frontend Smart Locator & VYPLO_CONNECT_GUIDE.md (0 User Source Mutations)', () => {
  const tmpDir = makeTempDir('vyplo-9c-locator-');
  try {
    writeText(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'next-smart-locator', type: 'module', dependencies: { next: '15.2.0', react: '19.0.0' } }, null, 2) + '\n'
    );
    writeText(path.join(tmpDir, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }\n');
    writeText(path.join(tmpDir, 'next.config.mjs'), 'export default { reactStrictMode: true };\n');

    const blogPageLines = [
      "import fs from 'node:fs';",
      "import path from 'node:path';",
      "import matter from 'gray-matter';", // line 3: gray-matter
      "import { prisma } from '@/lib/prisma';",
      "import { getAllPosts } from '@/lib/legacy-posts';",
      '',
      'export default async function BlogPage() {',
      "  const raw = fs.readFileSync(path.join(process.cwd(), 'content/posts/hello.mdx'), 'utf8');", // line 8: fs.readFileSync
      '  const { data } = matter(raw);',
      '  const dbPosts = await prisma.post.findMany({ where: { published: true } });', // line 10: prisma.post.findMany
      '  const legacyPosts = await getAllPosts();', // line 11: getAllPosts
      '  return <main>{data.title} ({dbPosts.length + legacyPosts.length})</main>;',
      '}',
      '',
    ];
    writeText(path.join(tmpDir, 'app', 'blog', 'page.tsx'), blogPageLines.join('\n'));

    const legacyLibLines = [
      "import fs from 'node:fs';",
      "import path from 'node:path';",
      '',
      'export async function getAllPosts() {', // line 4: getAllPosts
      "  const files = fs.readdirSync(path.join(process.cwd(), 'content/posts'));", // line 5: readdirSync
      '  return files;',
      '}',
      '',
    ];
    writeText(path.join(tmpDir, 'lib', 'legacy-posts.ts'), legacyLibLines.join('\n'));

    const userSourceFiles = ['app/blog/page.tsx', 'lib/legacy-posts.ts'];
    const hashesBefore = snapshotFileHashes(tmpDir, userSourceFiles);

    const res = connectProject(tmpDir, {
      vyploUrl: 'http://localhost:8788',
      defaultLang: 'en',
    });

    assert.equal(res.ok, true);
    assert.equal(res.guide.status, 'created');
    assert.equal(res.guide.file, 'VYPLO_CONNECT_GUIDE.md');

    // Every single user .tsx/.ts file MUST remain 100% byte-identical
    for (const rel of userSourceFiles) {
      const abs = path.join(tmpDir, ...rel.split('/'));
      assert.equal(sha256File(abs), hashesBefore.get(rel), `User source file ${rel} must never be modified`);
    }

    // Verify detected hits and exact 1-based line numbers
    const pageHits = res.loaderHits.filter((h) => h.file === 'app/blog/page.tsx');
    assert.ok(pageHits.some((h) => h.line === 3 && h.kind === 'markdown'), 'Expected gray-matter hit at line 3');
    assert.ok(pageHits.some((h) => h.line === 8 && h.kind === 'markdown'), 'Expected fs.readFileSync hit at line 8');
    assert.ok(pageHits.some((h) => h.line === 10 && h.kind === 'database'), 'Expected prisma.post.findMany hit at line 10');
    assert.ok(pageHits.some((h) => h.line === 11 && h.kind === 'json'), 'Expected getAllPosts hit at line 11');

    const guidePath = path.join(tmpDir, 'VYPLO_CONNECT_GUIDE.md');
    assert.equal(fs.existsSync(guidePath), true, 'VYPLO_CONNECT_GUIDE.md must exist');
    const guideMd = fs.readFileSync(guidePath, 'utf8');

    assert.ok(guideMd.includes('| `app/blog/page.tsx` | 3 |'), 'Guide must list app/blog/page.tsx line 3');
    assert.ok(guideMd.includes('| `app/blog/page.tsx` | 8 |'), 'Guide must list app/blog/page.tsx line 8');
    assert.ok(guideMd.includes('| `app/blog/page.tsx` | 10 |'), 'Guide must list app/blog/page.tsx line 10');
    assert.ok(guideMd.includes('| `app/blog/page.tsx` | 11 |'), 'Guide must list app/blog/page.tsx line 11');
    assert.ok(guideMd.includes('| `lib/legacy-posts.ts` | 4 |'), 'Guide must list lib/legacy-posts.ts line 4');
    assert.ok(guideMd.includes('| `lib/legacy-posts.ts` | 5 |'), 'Guide must list lib/legacy-posts.ts line 5');

    // Verify 3-line Vyplo SDK snippet
    assert.ok(guideMd.includes('import { getPosts, getPost, getMediaUrl } from'), 'Guide must include Vyplo SDK import');
    assert.ok(guideMd.includes("await getPosts({ lang: 'en', limit: 20 })"), 'Guide must include getPosts SDK snippet');
    assert.ok(guideMd.includes("await getPost(slug, { lang: 'en' })"), 'Guide must include getPost SDK snippet');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. Direct CLI `node bin/cli.js import <source>` Across All Formats
// ============================================================================

test('5. Direct CLI `node bin/cli.js import <source>` Across All Formats', () => {
  const tmpRoot = makeTempDir('vyplo-9c-cli-import-');
  const cliEnv = cleanCliEnv();

  const runCliImport = (args, cwd) =>
    execFileSync(process.execPath, [CLI_PATH, 'import', ...args], {
      cwd,
      encoding: 'utf8',
      env: cliEnv,
    });

  try {
    // ------------------------------------------------------------------------
    // 5A. WordPress WXR .xml (Rank Math SEO + JSON-LD + 301 Redirect + Comment): --dry-run then live
    // ------------------------------------------------------------------------
    const wxrDir = path.join(tmpRoot, 'wxr');
    const wxrFile = path.join(wxrDir, 'wp-export.xml');
    const wxrXml = `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0"
  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:wp="http://wordpress.org/export/1.2/">
  <channel>
    <title>Legacy WP Site</title>
    <link>https://legacy.example.com</link>
    <wp:wxr_version>1.2</wp:wxr_version>
    <item>
      <title>WordPress Rank Math Migration</title>
      <link>https://legacy.example.com/2025/11/wp-rankmath-post/</link>
      <content:encoded><![CDATA[<!-- wp:paragraph --><p>Migrated cleanly from WordPress.</p><!-- /wp:paragraph -->]]></content:encoded>
      <excerpt:encoded><![CDATA[Zero SEO loss from WordPress WXR.]]></excerpt:encoded>
      <wp:post_id>42</wp:post_id>
      <wp:post_date_gmt>2025-11-20 15:00:00</wp:post_date_gmt>
      <wp:post_name>wp-rankmath-post</wp:post_name>
      <wp:status>publish</wp:status>
      <wp:post_type>post</wp:post_type>
      <category domain="category" nicename="seo"><![CDATA[SEO]]></category>
      <wp:postmeta>
        <wp:meta_key>rank_math_title</wp:meta_key>
        <wp:meta_value><![CDATA[WP Rank Math SEO Title]]></wp:meta_value>
      </wp:postmeta>
      <wp:postmeta>
        <wp:meta_key>rank_math_description</wp:meta_key>
        <wp:meta_value><![CDATA[Rank Math meta description preserved 1:1.]]></wp:meta_value>
      </wp:postmeta>
      <wp:postmeta>
        <wp:meta_key>rank_math_focus_keyword</wp:meta_key>
        <wp:meta_value><![CDATA[wordpress migration,vyplo]]></wp:meta_value>
      </wp:postmeta>
      <wp:postmeta>
        <wp:meta_key>rank_math_canonical_url</wp:meta_key>
        <wp:meta_value><![CDATA[https://legacy.example.com/2025/11/wp-rankmath-post/]]></wp:meta_value>
      </wp:postmeta>
      <wp:postmeta>
        <wp:meta_key>rank_math_schema_FAQPage</wp:meta_key>
        <wp:meta_value><![CDATA[{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Keep 301s?","acceptedAnswer":{"@type":"Answer","text":"Yes."}}]}]]></wp:meta_value>
      </wp:postmeta>
      <wp:comment>
        <wp:comment_id>9</wp:comment_id>
        <wp:comment_author><![CDATA[WP Reader]]></wp:comment_author>
        <wp:comment_author_email>reader@example.com</wp:comment_author_email>
        <wp:comment_date_gmt>2025-11-21 10:00:00</wp:comment_date_gmt>
        <wp:comment_content><![CDATA[Great WordPress export!]]></wp:comment_content>
        <wp:comment_approved>1</wp:comment_approved>
      </wp:comment>
    </item>
  </channel>
</rss>`;
    writeText(wxrFile, wxrXml);

    const wxrDryData = path.join(wxrDir, 'dry-data');
    const wxrDryOut = runCliImport([wxrFile, '--lang', 'en', '--dry-run', '--data-dir', wxrDryData], wxrDir);
    assert.ok(wxrDryOut.includes('Vyplo Import Preview (--dry-run)'));
    assert.ok(/Posts\s*:\s*1/.test(wxrDryOut));
    assert.ok(/SEO Meta Preserved\s*:\s*1/.test(wxrDryOut));
    assert.ok(/JSON-LD Schemas\s*:\s*1/.test(wxrDryOut));
    assert.ok(/301 Redirects\s*:\s*1/.test(wxrDryOut));
    assert.equal(fs.existsSync(wxrDryData), false, 'WXR --dry-run must not create data-dir');
    assert.equal(fs.existsSync(path.join(wxrDir, 'migration-manifest.json')), false, 'WXR --dry-run must not write manifest');
    assert.equal(fs.existsSync(path.join(wxrDir, 'storage')), false, 'WXR --dry-run must not create storage');

    const wxrLiveData = path.join(wxrDir, 'live-data');
    const wxrLiveStorage = path.join(wxrDir, 'live-storage');
    const wxrLiveOut = runCliImport(
      [wxrFile, '--lang', 'en', '--data-dir', wxrLiveData, '--storage-dir', wxrLiveStorage],
      wxrDir
    );
    assert.ok(wxrLiveOut.includes('Vyplo Import Complete'));
    assert.equal(fs.existsSync(path.join(wxrDir, 'migration-manifest.json')), true, 'Live WXR import must write manifest');

    const wxrDbCheck = queryReadOnlyDb(path.join(wxrLiveData, 'main.sqlite'), (db) => ({
      post: db
        .prepare(
          `SELECT ct.slug, ct.seo_title, ct.seo_description, ct.focus_keyword, ct.canonical_url, ct.schema_type, ct.schema_data_json
           FROM content_translations ct WHERE ct.slug = 'wp-rankmath-post'`
        )
        .get(),
      redirect: db.prepare("SELECT from_path, to_path, status_code FROM redirects WHERE from_path = '/2025/11/wp-rankmath-post'").get(),
      comments: db.prepare('SELECT author_name, body FROM comments').all(),
    }));
    assert.ok(wxrDbCheck.post);
    assert.equal(wxrDbCheck.post.seo_title, 'WP Rank Math SEO Title');
    assert.equal(wxrDbCheck.post.seo_description, 'Rank Math meta description preserved 1:1.');
    assert.equal(wxrDbCheck.post.focus_keyword, 'wordpress migration');
    assert.equal(wxrDbCheck.post.schema_type, 'Custom');
    assert.equal(JSON.parse(JSON.parse(wxrDbCheck.post.schema_data_json).custom_json)['@type'], 'FAQPage');
    assert.ok(wxrDbCheck.redirect);
    assert.equal(wxrDbCheck.redirect.to_path, '/en/wp-rankmath-post');
    assert.equal(wxrDbCheck.redirect.status_code, 301);
    assert.equal(wxrDbCheck.comments.length, 1);
    assert.equal(wxrDbCheck.comments[0].author_name, 'WP Reader');

    // ------------------------------------------------------------------------
    // 5B. Sanity .ndjson (Portable Text)
    // ------------------------------------------------------------------------
    const sanityDir = path.join(tmpRoot, 'sanity');
    const sanityFile = path.join(sanityDir, 'export.ndjson');
    const sanityNdjson = [
      JSON.stringify({ _id: 'cat-1', _type: 'category', title: 'Sanity Guides' }),
      JSON.stringify({
        _id: 'post-sanity-1',
        _type: 'post',
        _rev: 'rev1',
        title: 'Sanity Portable Text Post',
        slug: { current: 'sanity-portable-text' },
        categories: [{ _type: 'reference', _ref: 'cat-1' }],
        seo: { metaTitle: 'Sanity SEO Title', metaDescription: 'Sanity SEO Desc' },
        body: [
          { _type: 'block', _key: 'b1', style: 'h2', children: [{ _type: 'span', text: 'Portable Heading', marks: [] }] },
          { _type: 'block', _key: 'b2', style: 'normal', children: [{ _type: 'span', text: 'Bold Sanity text', marks: ['strong'] }] },
        ],
      }),
    ].join('\n') + '\n';
    writeText(sanityFile, sanityNdjson);

    const sanityData = path.join(sanityDir, 'data');
    runCliImport([sanityFile, '--lang', 'en', '--data-dir', sanityData, '--storage-dir', path.join(sanityDir, 'storage')], sanityDir);
    const sanityPost = queryReadOnlyDb(path.join(sanityData, 'main.sqlite'), (db) =>
      db.prepare("SELECT slug, title, body_html, seo_title FROM content_translations WHERE slug = 'sanity-portable-text'").get()
    );
    assert.ok(sanityPost);
    assert.equal(sanityPost.seo_title, 'Sanity SEO Title');
    assert.ok(sanityPost.body_html.includes('<h2>Portable Heading</h2>'));
    assert.ok(sanityPost.body_html.includes('<strong>Bold Sanity text</strong>'));

    // ------------------------------------------------------------------------
    // 5C. Payload / Generic .json (Lexical rich text)
    // ------------------------------------------------------------------------
    const payloadDir = path.join(tmpRoot, 'payload');
    const payloadFile = path.join(payloadDir, 'payload-posts.json');
    writeText(
      payloadFile,
      JSON.stringify(
        {
          totalDocs: 1,
          docs: [
            {
              id: 'p1',
              slug: 'payload-lexical-entry',
              title: 'Payload Lexical Entry',
              _status: 'published',
              meta_title: 'Payload SEO Title',
              content: {
                root: {
                  type: 'root',
                  children: [
                    { type: 'heading', tag: 'h2', children: [{ type: 'text', text: 'Lexical Section' }] },
                    { type: 'paragraph', children: [{ type: 'text', text: 'Payload body', format: 2 }] },
                  ],
                },
              },
            },
          ],
        },
        null,
        2
      )
    );

    const payloadData = path.join(payloadDir, 'data');
    runCliImport(
      [payloadFile, '--lang', 'en', '--data-dir', payloadData, '--storage-dir', path.join(payloadDir, 'storage')],
      payloadDir
    );
    const payloadPost = queryReadOnlyDb(path.join(payloadData, 'main.sqlite'), (db) =>
      db.prepare("SELECT slug, title, body_html, seo_title FROM content_translations WHERE slug = 'payload-lexical-entry'").get()
    );
    assert.ok(payloadPost);
    assert.equal(payloadPost.seo_title, 'Payload SEO Title');
    assert.ok(payloadPost.body_html.includes('<h2>Lexical Section</h2>'));
    assert.ok(payloadPost.body_html.includes('<em>Payload body</em>'));

    // ------------------------------------------------------------------------
    // 5D. Substack .csv
    // ------------------------------------------------------------------------
    const csvDir = path.join(tmpRoot, 'substack');
    const csvFile = path.join(csvDir, 'posts.csv');
    writeText(
      csvFile,
      [
        'post_id,post_date,is_published,title,subtitle,body_html',
        '123456.substack-edge-issue,2026-07-01T10:00:00Z,true,"Substack Edge Issue","Weekly dispatch","<p>Hello from Substack!</p>"',
      ].join('\n') + '\n'
    );

    const csvData = path.join(csvDir, 'data');
    runCliImport([csvFile, '--lang', 'en', '--data-dir', csvData, '--storage-dir', path.join(csvDir, 'storage')], csvDir);
    const csvCheck = queryReadOnlyDb(path.join(csvData, 'main.sqlite'), (db) => ({
      post: db.prepare("SELECT slug, title, body_html FROM content_translations WHERE slug = 'substack-edge-issue'").get(),
      redirect: db.prepare("SELECT from_path, to_path FROM redirects WHERE from_path = '/p/substack-edge-issue'").get(),
    }));
    assert.ok(csvCheck.post);
    assert.equal(csvCheck.post.title, 'Substack Edge Issue');
    assert.ok(csvCheck.post.body_html.includes('Hello from Substack!'));
    assert.ok(csvCheck.redirect, 'Substack CSV should create /p/<slug> -> /en/<slug> 301 redirect');
    assert.equal(csvCheck.redirect.to_path, '/en/substack-edge-issue');

    // ------------------------------------------------------------------------
    // 5E. SQLite .db (with Comments)
    // ------------------------------------------------------------------------
    const sqlDir = path.join(tmpRoot, 'sqlite');
    const srcDbFile = path.join(sqlDir, 'legacy.db');
    buildPrismaSqliteFixture(srcDbFile);

    const sqlData = path.join(sqlDir, 'data');
    runCliImport([srcDbFile, '--lang', 'en', '--data-dir', sqlData, '--storage-dir', path.join(sqlDir, 'storage')], sqlDir);
    const sqlCheck = queryReadOnlyDb(path.join(sqlData, 'main.sqlite'), (db) => ({
      posts: db.prepare('SELECT slug FROM content_translations ORDER BY slug ASC').all(),
      comments: db.prepare('SELECT COUNT(*) AS cnt FROM comments').get(),
    }));
    assert.deepEqual(
      sqlCheck.posts.map((p) => p.slug),
      ['prisma-lexical-guide', 'prisma-markdown-draft']
    );
    assert.equal(sqlCheck.comments.cnt, 3);

    // ------------------------------------------------------------------------
    // 5F. Local .md/.mdx directory (with local PNG image)
    // ------------------------------------------------------------------------
    const mdWorkDir = path.join(tmpRoot, 'md-dir');
    const mdSrcDir = path.join(mdWorkDir, 'articles');
    writeBytes(path.join(mdSrcDir, 'cover.png'), VALID_PNG_HERO);
    writeText(
      path.join(mdSrcDir, 'edge-guide.mdx'),
      [
        '---',
        'title: "Guide Edge Directory"',
        'slug: guide-edge-directory',
        'image: ./cover.png',
        'meta_title: "Guide Edge Directory | FR"',
        '---',
        '',
        'Contenu local importé directement via CLI.',
        '',
      ].join('\n')
    );

    const mdData = path.join(mdWorkDir, 'data');
    const mdStorage = path.join(mdWorkDir, 'storage');
    runCliImport([mdSrcDir, '--lang', 'fr', '--data-dir', mdData, '--storage-dir', mdStorage], mdWorkDir);
    const mdCheck = queryReadOnlyDb(path.join(mdData, 'main.sqlite'), (db) => ({
      post: db
        .prepare(
          `SELECT c.featured_media_id, ct.lang, ct.slug, ct.seo_title
           FROM content c JOIN content_translations ct ON ct.content_id = c.id
           WHERE ct.slug = 'guide-edge-directory'`
        )
        .get(),
      mediaCount: db.prepare('SELECT COUNT(*) AS cnt FROM media').get().cnt,
    }));
    assert.ok(mdCheck.post);
    assert.equal(mdCheck.post.lang, 'fr');
    assert.equal(mdCheck.post.seo_title, 'Guide Edge Directory | FR');
    assert.ok(mdCheck.post.featured_media_id > 0);
    assert.equal(mdCheck.mediaCount, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. Red-Team Security Suite (MUST ALL PASS)
// ============================================================================

test('6. Red-Team Security Suite (Traversal, SVG/Polyglot, Symlink/Junction, Hostile SQLite, Dry-Run)', async () => {
  const tmpRoot = makeTempDir('vyplo-9c-sec-');
  const iso = createIsolatedVyploCtx();
  const cleanupLinks = [];

  try {
    // ------------------------------------------------------------------------
    // 6A. Path Traversal Local Image Escape (relative, percent-encoded & absolute)
    // ------------------------------------------------------------------------
    const outsideSecretPng = path.join(tmpRoot, 'outside-secret.png');
    writeBytes(outsideSecretPng, VALID_PNG_HERO);

    const travProj = path.join(tmpRoot, 'proj-traversal');
    writeText(
      path.join(travProj, 'package.json'),
      JSON.stringify({ name: 'sec-trav', type: 'module', dependencies: { next: '15.0.0' } })
    );
    writeText(path.join(travProj, 'next.config.mjs'), 'export default {};\n');

    const postDir = path.join(travProj, 'content', 'posts');
    const absPosixSecret = outsideSecretPng.replace(/\\/g, '/');
    writeText(
      path.join(postDir, 'leak.mdx'),
      [
        '---',
        'title: "Traversal Test"',
        'slug: traversal-test',
        'image: ../../../outside-secret.png',
        '---',
        '',
        '![RelLeak](../../../outside-secret.png)',
        '![EncodedLeak](%2e%2e/%2e%2e/%2e%2e/outside-secret.png)',
        `![AbsLeak](${absPosixSecret})`,
        '![RootAbsLeak](/outside-secret.png)',
        '',
      ].join('\n')
    );

    // Direct function assertions
    for (const badRef of [
      '../../../outside-secret.png',
      '%2e%2e/%2e%2e/%2e%2e/outside-secret.png',
      outsideSecretPng,
      absPosixSecret,
      '/outside-secret.png',
    ]) {
      const blocked = await importLocalImageIntoVyplo(iso.ctx, travProj, badRef, { docDir: postDir });
      assert.equal(blocked, null, `Traversal/outside image ref MUST be blocked: ${badRef}`);
    }
    assert.equal(iso.memStore.size, 0, 'Zero escaped files may enter Vyplo storage');

    // End-to-end connectProject assertion
    const travRes = connectProject(travProj, { vyploUrl: 'http://localhost:8788', defaultLang: 'en' });
    assert.equal(travRes.import.localImagesImported, 0);
    const travDb = queryReadOnlyDb(path.join(travProj, '.local-data', 'main.sqlite'), (db) => ({
      mediaCount: db.prepare('SELECT COUNT(*) AS cnt FROM media').get().cnt,
      post: db.prepare("SELECT c.featured_media_id, ct.body_html FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE ct.slug = 'traversal-test'").get(),
    }));
    assert.equal(travDb.mediaCount, 0, 'No outside PNG may be inserted into media table');
    assert.equal(travDb.post.featured_media_id, null, 'Escaped featured image must stay null');
    assert.equal(travDb.post.body_html.includes('/media/'), false, 'No escaped image URL may appear in body_html');

    // ------------------------------------------------------------------------
    // 6B. SVG & Polyglot Fake-PNG Local Image Rejection
    // ------------------------------------------------------------------------
    const polyProj = path.join(tmpRoot, 'proj-polyglot');
    writeText(path.join(polyProj, 'package.json'), JSON.stringify({ name: 'sec-poly', type: 'module', dependencies: { vite: '6.0.0' } }));
    writeText(path.join(polyProj, 'vite.config.mjs'), 'export default {};\n');

    const polyPostDir = path.join(polyProj, 'content', 'posts');
    writeText(path.join(polyPostDir, 'evil.svg'), '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
    writeBytes(
      path.join(polyPostDir, 'polyglot.svg'),
      Buffer.concat([VALID_PNG_HERO, Buffer.from('<svg onload=alert(1)></svg>', 'utf8')])
    );
    writeText(path.join(polyPostDir, 'fake-html.png'), '<!doctype html><script>alert(1)</script>');
    writeText(path.join(polyPostDir, 'fake-text.png'), 'plain text pretending to be a png');
    writeBytes(path.join(polyPostDir, 'pdf-as-image.png'), Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n', 'utf8'));
    writeText(
      path.join(polyPostDir, 'polyglot-post.mdx'),
      [
        '---',
        'title: "Polyglot Media Test"',
        'slug: polyglot-media-test',
        'image: ./evil.svg',
        '---',
        '',
        '![SVG](./evil.svg)',
        '![PolySVG](./polyglot.svg)',
        '![FakeHTML](./fake-html.png)',
        '![FakeText](./fake-text.png)',
        '![PdfDisguised](./pdf-as-image.png)',
        '',
      ].join('\n')
    );

    for (const badAsset of ['./evil.svg', './polyglot.svg', './fake-html.png', './fake-text.png', './pdf-as-image.png']) {
      const rejected = await importLocalImageIntoVyplo(iso.ctx, polyProj, badAsset, { docDir: polyPostDir });
      assert.equal(rejected, null, `Dangerous/fake media MUST be rejected: ${badAsset}`);
    }

    // Also verify connectProject rejects manifestPath traversal outside project root
    assert.throws(
      () => connectProject(polyProj, { vyploUrl: 'http://localhost:8788', defaultLang: 'en', dryRun: true, manifestPath: '../escaped-manifest.json' }),
      /outside project directory/i,
      'connectProject must block manifestPath escaping targetDir'
    );

    const polyRes = connectProject(polyProj, { vyploUrl: 'http://localhost:8788', defaultLang: 'en' });
    assert.equal(polyRes.import.localImagesImported, 0);
    const polyMediaCount = queryReadOnlyDb(path.join(polyProj, '.local-data', 'main.sqlite'), (db) =>
      db.prepare('SELECT COUNT(*) AS cnt FROM media').get().cnt
    );
    assert.equal(polyMediaCount, 0, 'SVG and fake PNG files must never be stored in media table');

    // ------------------------------------------------------------------------
    // 6C. Symlink / Directory Junction Escape Guard (works unprivileged on Windows via 'junction')
    // ------------------------------------------------------------------------
    const outsideVault = path.join(tmpRoot, 'outside-vault');
    writeText(
      path.join(outsideVault, 'secret.md'),
      '---\ntitle: "Top Secret Outside Post"\nslug: top-secret-outside\n---\n\nConfidential payload.\n'
    );
    writeBytes(path.join(outsideVault, 'secret.png'), VALID_PNG_HERO);
    writeText(path.join(outsideVault, 'secret-loader.tsx'), "import matter from 'gray-matter';\nexport const x = getAllPosts();\n");

    const linkProj = path.join(tmpRoot, 'proj-junction');
    writeText(path.join(linkProj, 'package.json'), JSON.stringify({ name: 'sec-link', type: 'module', dependencies: { next: '15.0.0' } }));
    writeText(path.join(linkProj, 'next.config.mjs'), 'export default {};\n');
    fs.mkdirSync(path.join(linkProj, 'content'), { recursive: true });

    const junctionPath = path.join(linkProj, 'content', 'escaped-vault');
    fs.symlinkSync(outsideVault, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
    cleanupLinks.push(junctionPath);

    assert.equal(isContainedRealPath(linkProj, junctionPath), false, 'Junction directory must fail containment check');
    assert.equal(
      isContainedRealPath(linkProj, path.join(junctionPath, 'secret.md')),
      false,
      'File inside escaping junction must fail containment check'
    );
    assert.equal(
      isContainedRealPath(linkProj, path.join(junctionPath, 'secret.png')),
      false,
      'Image inside escaping junction must fail containment check'
    );
    assert.equal(
      isContainedRealPath(linkProj, path.join(linkProj, '..', 'outside-vault', 'secret.png')),
      false,
      'Relative .. traversal must fail containment check'
    );

    const linkScan = scanLocalProjectSources(linkProj, { defaultLang: 'en' });
    assert.equal(linkScan.markdownFiles.length, 0, 'Scanner must skip files inside escaping junction/symlink');
    assert.equal(linkScan.totalCandidates, 0);

    const linkLoaderHits = scanFrontendDataLoaders(linkProj);
    assert.equal(linkLoaderHits.length, 0, 'Smart Locator must skip source files inside escaping junction/symlink');

    const linkImgAttempt = await importLocalImageIntoVyplo(iso.ctx, linkProj, './escaped-vault/secret.png', {
      docDir: path.join(linkProj, 'content'),
    });
    assert.equal(linkImgAttempt, null, 'Image importer must refuse images through escaping junction/symlink');

    // ------------------------------------------------------------------------
    // 6D. SQLite Malicious Table Name & Read-Only Safety
    // ------------------------------------------------------------------------
    const hostileProj = path.join(tmpRoot, 'proj-hostile-sqlite');
    const hostileDbPath = path.join(hostileProj, 'db', 'hostile.sqlite');
    fs.mkdirSync(path.dirname(hostileDbPath), { recursive: true });
    const hostileTableName = 'posts"; DROP TABLE content; --';

    {
      const hdb = new DatabaseSync(hostileDbPath);
      try {
        hdb.exec(`
          CREATE TABLE "posts""; DROP TABLE content; --" (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            slug TEXT NOT NULL,
            title TEXT NOT NULL,
            content TEXT NOT NULL
          );
          CREATE TABLE content (
            id INTEGER PRIMARY KEY,
            marker TEXT NOT NULL
          );
          INSERT INTO content (id, marker) VALUES (1, 'sentinel-intact');
        `);
        hdb
          .prepare('INSERT INTO "posts""; DROP TABLE content; --" (slug, title, content) VALUES (?, ?, ?)')
          .run('hostile-table-post', 'Hostile Table Post', '<p>Clean paragraph</p><script>alert(1)</script>');
      } finally {
        hdb.close();
      }
    }

    const hostileShaBefore = sha256File(hostileDbPath);
    const hostileIntro = introspectSqliteDatabase(hostileDbPath);
    assert.equal(hostileIntro.ok, true, 'Hostile table name must be safely quoted during introspection');
    assert.ok(
      hostileIntro.contentTables.some((t) => t.name === hostileTableName),
      'Hostile table with title+content columns should be safely introspected'
    );

    const hostileEntries = extractEntriesFromSqlite(hostileDbPath, { defaultLang: 'en' });
    const hEntry = hostileEntries.find((e) => e.slug === 'hostile-table-post');
    assert.ok(hEntry, 'Row from hostilely named SQLite table must be safely extracted');
    assert.equal(hEntry.body_html.includes('<script'), false, 'XSS <script> must be stripped from extracted HTML');
    assert.ok(hEntry.body_html.includes('Clean paragraph'));

    // Source DB must be untouched and its sentinel `content` table intact
    assert.equal(sha256File(hostileDbPath), hostileShaBefore, 'Hostile source DB must remain read-only/unchanged');
    const sentinelRow = queryReadOnlyDb(hostileDbPath, (db) => db.prepare('SELECT marker FROM content WHERE id = 1').get());
    assert.equal(sentinelRow.marker, 'sentinel-intact');

    // Import into Vyplo DB must preserve Vyplo's `content` table without SQL injection
    const hostileImpRes = await importLocalSourcesIntoVyplo(iso.ctx, hostileProj, { defaultLang: 'en' });
    assert.equal(hostileImpRes.ok, true);
    assert.equal(hostileImpRes.importedPosts, 1);
    const vyploImportedRow = await iso.ctx.db.first(
      "SELECT slug, body_html FROM content_translations WHERE slug = 'hostile-table-post'"
    );
    assert.ok(vyploImportedRow, 'Vyplo content table must remain intact and contain sanitized imported row');
    assert.equal(vyploImportedRow.body_html.includes('<script'), false);

    // ------------------------------------------------------------------------
    // 6E. Dry-Run Side-Effect Guarantee (connectProject + CLI import against new & existing DB)
    // ------------------------------------------------------------------------
    const dryProj = path.join(tmpRoot, 'proj-dry-guarantee');
    writeText(
      path.join(dryProj, 'package.json'),
      JSON.stringify({ name: 'dry-guarantee', type: 'module', dependencies: { next: '15.2.0', react: '19.0.0' } }, null, 2) + '\n'
    );
    writeText(path.join(dryProj, 'tsconfig.json'), '{}\n');
    writeText(path.join(dryProj, 'next.config.mjs'), 'export default {};\n');
    writeText(path.join(dryProj, 'app', 'blog', 'page.tsx'), "import matter from 'gray-matter';\nexport const p = getAllPosts();\n");
    writeBytes(path.join(dryProj, 'content', 'posts', 'hero.png'), VALID_PNG_HERO);
    writeText(path.join(dryProj, 'content', 'posts', 'hello.mdx'), '---\ntitle: Hello\nslug: hello\nimage: ./hero.png\n---\n\nBody.\n');
    writeText(
      path.join(dryProj, 'data', 'posts.json'),
      JSON.stringify([{ slug: 'json-hello', title: 'JSON Hello', body: '<p>Hello</p>' }])
    );
    buildPrismaSqliteFixture(path.join(dryProj, 'prisma', 'dev.db'));

    const allFilesBeforeDry = listTreeRelative(dryProj);
    const hashesBeforeDry = snapshotFileHashes(
      dryProj,
      allFilesBeforeDry.filter((rel) => fs.statSync(path.join(dryProj, ...rel.split('/'))).isFile())
    );

    const dryConnect = connectProject(dryProj, {
      dryRun: true,
      vyploUrl: 'http://localhost:8788',
      defaultLang: 'en',
      agent: 'all',
    });
    assert.equal(dryConnect.ok, true);
    assert.equal(dryConnect.dryRun, true);
    assert.equal(dryConnect.import.status, 'would_import');
    assert.equal(dryConnect.guide.status, 'would_create');
    assert.equal(dryConnect.manifest.status, 'would_create');
    assert.deepEqual(listTreeRelative(dryProj), allFilesBeforeDry, 'connectProject({ dryRun: true }) must create 0 files/dirs');
    for (const [rel, prevHash] of hashesBeforeDry.entries()) {
      assert.equal(sha256File(path.join(dryProj, ...rel.split('/'))), prevHash, `dryRun must not alter ${rel}`);
    }

    // CLI --dry-run against an EXISTING Vyplo DB must insert 0 rows & create 0 files
    const existingWorkDir = path.join(tmpRoot, 'dry-existing-cli');
    const existingDataDir = path.join(existingWorkDir, 'existing-data');
    const existingStorageDir = path.join(existingWorkDir, 'existing-storage');
    fs.mkdirSync(existingDataDir, { recursive: true });
    const existingDbFile = path.join(existingDataDir, 'main.sqlite');
    {
      const edb = new DatabaseSync(existingDbFile);
      try {
        edb.exec(fs.readFileSync(MIGRATION_SQL_PATH, 'utf8'));
        migrateNodeDatabase(edb);
        const ins = edb.prepare("INSERT INTO content (post_type, status) VALUES ('post', 'published')").run();
        edb
          .prepare("INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'sentinel-post', 'Sentinel', '<p>Keep</p>', 'Keep')")
          .run(Number(ins.lastInsertRowid));
      } finally {
        edb.close();
      }
    }

    const dryCliOut = execFileSync(
      process.execPath,
      [CLI_PATH, 'import', path.join(dryProj, 'content'), '--dry-run', '--data-dir', existingDataDir, '--storage-dir', existingStorageDir],
      { cwd: existingWorkDir, encoding: 'utf8', env: cleanCliEnv() }
    );
    assert.ok(dryCliOut.includes('Vyplo Import Preview (--dry-run)'));
    assert.equal(fs.existsSync(existingStorageDir), false, 'CLI --dry-run must not create storage-dir');
    assert.equal(fs.existsSync(path.join(existingWorkDir, 'migration-manifest.json')), false, 'CLI --dry-run must not create manifest');
    const rowCountAfterDry = queryReadOnlyDb(existingDbFile, (db) => db.prepare('SELECT COUNT(*) AS cnt FROM content').get().cnt);
    assert.equal(rowCountAfterDry, 1, 'CLI --dry-run must insert 0 rows into existing Vyplo DB');
  } finally {
    iso.close();
    for (const linkPath of cleanupLinks) {
      try { fs.rmSync(linkPath, { force: true }); } catch { /* ignore */ }
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 7. Astro/Markdown camelCase SEO Frontmatter + YAML faq[] -> Native FAQPage JSON-LD
// ============================================================================

test('7. Markdown camelCase SEO Frontmatter, YAML faq[] -> Native FAQPage & Custom post_url_pattern', () => {
  const tmpDir = makeTempDir('vyplo-astro-faq-');
  try {
    writeText(
      path.join(tmpDir, 'package.json'),
      JSON.stringify(
        {
          name: 'astro-faq-site',
          type: 'module',
          dependencies: { astro: '5.5.0' },
        },
        null,
        2
      ) + '\n'
    );
    writeText(path.join(tmpDir, 'astro.config.mjs'), "import { defineConfig } from 'astro/config';\nexport default defineConfig({});\n");
    writeText(path.join(tmpDir, 'src', 'pages', 'blog', '[category]', '[slug].astro'), '---\n---\n<main />\n');
    writeText(
      path.join(tmpDir, 'src', 'content', 'articles', 'pinterest-monetization.md'),
      [
        '---',
        'title: "How to Monetize Pinterest in 2026"',
        'slug: "pinterest-monetization"',
        'category: "make-money-online"',
        'seoTitle: "Pinterest Monetization Guide (2026)"',
        'seoDescription: "Step-by-step guide to earning revenue from Pinterest traffic."',
        'primaryKeyword: "pinterest monetization"',
        'canonicalUrl: "https://example.com/blog/make-money-online/pinterest-monetization/"',
        'publishedAt: "2026-04-01"',
        'faq:',
        '  - question: "Can you make money on Pinterest without a blog?"',
        '    answer: "Yes, through affiliate links and brand sponsorships."',
        '  - question: "How many views do you need?"',
        '    answer: "Consistent clicks matter more than raw impressions."',
        '---',
        '',
        '## Getting Started',
        '',
        'Pinterest is a visual search engine with strong buyer intent.',
        '',
      ].join('\n')
    );

    const res = connectProject(tmpDir, { vyploUrl: 'http://localhost:8797', defaultLang: 'en' });
    assert.equal(res.ok, true);
    assert.equal(res.postUrlPattern, '/blog/{category}/{slug}/');
    assert.equal(res.import.importedPosts, 1);
    assert.equal(res.import.seoPreserved, 1);
    assert.equal(res.import.schemasPreserved, 1, 'Native FAQPage from YAML faq[] must be counted as preserved schema');

    const dbPath = path.join(tmpDir, '.local-data', 'main.sqlite');
    const row = queryReadOnlyDb(dbPath, (db) => {
      const post = db
        .prepare(
          `SELECT ct.slug, ct.seo_title, ct.seo_description, ct.focus_keyword, ct.canonical_url, ct.schema_type, ct.schema_data_json
           FROM content_translations ct WHERE ct.slug = 'pinterest-monetization'`
        )
        .get();
      const sc = db.prepare("SELECT value_json FROM settings WHERE key = 'site_config'").get();
      const cat = db.prepare("SELECT tt.slug, tt.name FROM terms t JOIN term_translations tt ON tt.term_id = t.id WHERE t.taxonomy = 'category' AND tt.lang = 'en' LIMIT 1").get();
      return { post, siteConfig: JSON.parse(sc.value_json), cat };
    });

    assert.equal(row.post.seo_title, 'Pinterest Monetization Guide (2026)');
    assert.equal(row.post.seo_description, 'Step-by-step guide to earning revenue from Pinterest traffic.');
    assert.equal(row.post.focus_keyword, 'pinterest monetization');
    assert.equal(row.post.canonical_url, 'https://example.com/blog/make-money-online/pinterest-monetization/');
    assert.equal(row.post.schema_type, 'FAQPage');
    const schemaData = JSON.parse(row.post.schema_data_json);
    assert.equal(schemaData.faqs.length, 2);
    assert.equal(schemaData.faqs[0].q, 'Can you make money on Pinterest without a blog?');
    assert.equal(schemaData.faqs[1].a, 'Consistent clicks matter more than raw impressions.');
    assert.equal(row.siteConfig.post_url_pattern, '/blog/{category}/{slug}/');
    assert.equal(row.siteConfig.url_mode, 'root', 'Monolingual headless site should default to root url_mode');
    assert.equal(row.cat.slug, 'make-money-online');
    assert.equal(row.cat.name, 'Make Money Online', 'Slugified Markdown category should be prettified into Title Case');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
