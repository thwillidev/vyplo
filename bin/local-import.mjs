/**
 * Vyplo Lot 9C — Local Zero-SEO-Loss Auto-Importer (.md/.mdx, .json, native node:sqlite),
 * `npx vyplo import <source>` CLI, and Read-Only Frontend Smart Locator.
 *
 * Pure Node.js 22+ built-ins only (zero runtime npm dependencies).
 * Security guarantees:
 * - Strict realpath + segment-by-segment lstat containment (never follows symlinks escaping rootDir)
 * - Magic-byte raster image verification via sniffSafeMedia(..., { imageOnly: true }) (blocks SVG/HTML/text)
 * - Read-only node:sqlite introspection (DatabaseSync with { readOnly: true }, closed in finally)
 * - Strictly read-only Frontend Smart Locator (never mutates user JSX/TSX/Astro components)
 * - Reuses Vyplo's Zero-SEO-Loss parsers, HTML sanitizer, JSON-LD validator & 301 redirect engine
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  MAX_IMPORT_TEXT_BYTES,
  importNormalizedEntries,
  inspectUniversalExport,
  parseMarkdownDocument,
  parseStaticHtmlArticle,
  parseUniversalExport,
  parseYamlFrontmatter,
  richValueToHtml,
} from '../src/core/importers.js';
import {
  parseFieldsJson,
  RESERVED_COLLECTION_SLUGS,
  validateCollectionItemData,
  validateContentTypeSchema,
} from '../src/core/collections.js';
import { MAX_WXR_BYTES, importWxrIntoDb, parseWxrXml } from '../src/core/wxr-importer.js';
import {
  isWordPressSqlDump,
  parseWordPressSqlBackup,
  renderRecipeCardHtml,
} from '../src/core/wp-sql-importer.js';
import { escapeHtml, sanitizeHtml, sniffSafeMedia, stripHtmlToText } from '../src/core/security.js';
import { cleanImportedSchemaNode, normalizeSchemaPayload, VALID_SCHEMA_TYPES } from '../src/core/schema.js';
import { validateRedirectRule } from '../src/core/redirects.js';
import { slugify } from '../src/core/translator.js';
import { normalizeFormFields } from '../src/core/forms.js';
import { ADMIN_LANGS } from '../src/core/admin-i18n.js';
import { computeStaticBlogFingerprint, formatStaticPageTemplate } from '../src/core/static-pages.js';
import { scanStaticHtmlPagesSync } from '../src/static-host.mjs';
import { createNodeContext, migrateNodeDatabase, resolveContainedPath } from '../src/adapters/node.js';

let _DatabaseSync = null;
function getDatabaseSync() {
  if (!_DatabaseSync) {
    const require = createRequire(import.meta.url);
    _DatabaseSync = require('node:sqlite').DatabaseSync;
  }
  return _DatabaseSync;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PKG_ROOT = path.resolve(__dirname, '..');

export const MAX_LOCAL_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_SCAN_DEPTH = 5;
const MAX_LOADER_SCAN_DEPTH = 6;
const MAX_MD_FILES = 500;
const MAX_JSON_FILES = 25;
const MAX_SQLITE_FILES = 10;
const MAX_LOADER_FILES = 400;
const MAX_LOADER_FILE_BYTES = 512 * 1024;
const MAX_LOADER_HITS = 100;
const MAX_SQLITE_ENTRIES = 500;
const MAX_COMMENTS_PER_ENTRY = 50;
const MAX_TOTAL_SQLITE_COMMENTS = 5000;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RESERVED_LANG_SLUGS = new Set(['search', 'category', 'c', 'tag', 'tags', 'feed', 'rss']);
const CTRL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const CTRL_CHARS_GLOBAL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export const SKIPPED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.angular',
  '.data',
  '.output',
  '.nitro',
  '.cache',
  '.astro',
  'dist',
  'build',
  'out',
  '.vercel',
  '.netlify',
  '.local-data',
  '.vyplo-demo-data',
  '.vyplo-demo-storage',
  'storage',
  'vendor',
  'coverage',
]);

const MARKDOWN_CONTENT_ROOTS = [
  'content',
  'posts',
  'articles',
  'blog',
  'src/content',
  'src/posts',
  'src/blog',
  'src/articles',
  'data/posts',
  'database/content',
  'resources/content',
  'docs',
];

const MARKDOWN_PAGE_FOLDERS = new Set([
  'pages',
  'page',
  'legal',
  'legals',
  'policies',
  'policy',
  'static',
  'company',
  'about',
  'info',
]);

const MARKDOWN_COLLECTION_FOLDERS = new Set([
  'docs',
  'documentation',
  'guides',
  'guide',
  'changelog',
  'changelogs',
  'releases',
  'release-notes',
  'tutorials',
  'faq',
  'faqs',
  'case-studies',
  'portfolio',
  'projects',
  'team',
  'careers',
  'jobs',
  'glossary',
  'integrations',
  'templates',
  'help',
  'knowledge-base',
  'kb',
]);

const COLLECTION_LABEL_PRESETS = {
  docs: { name: 'Docs', singular: 'Doc' },
  documentation: { name: 'Documentation', singular: 'Doc' },
  guides: { name: 'Guides', singular: 'Guide' },
  guide: { name: 'Guides', singular: 'Guide' },
  changelog: { name: 'Changelog', singular: 'Release' },
  changelogs: { name: 'Changelog', singular: 'Release' },
  releases: { name: 'Releases', singular: 'Release' },
  'release-notes': { name: 'Release Notes', singular: 'Release Note' },
  tutorials: { name: 'Tutorials', singular: 'Tutorial' },
  faq: { name: 'FAQ', singular: 'Question' },
  faqs: { name: 'FAQ', singular: 'Question' },
  'case-studies': { name: 'Case Studies', singular: 'Case Study' },
  portfolio: { name: 'Portfolio', singular: 'Project' },
  projects: { name: 'Projects', singular: 'Project' },
  team: { name: 'Team', singular: 'Team Member' },
  careers: { name: 'Careers', singular: 'Role' },
  jobs: { name: 'Jobs', singular: 'Job' },
  glossary: { name: 'Glossary', singular: 'Term' },
  integrations: { name: 'Integrations', singular: 'Integration' },
  templates: { name: 'Templates', singular: 'Template' },
  help: { name: 'Help Center', singular: 'Article' },
  'knowledge-base': { name: 'Knowledge Base', singular: 'Article' },
  kb: { name: 'Knowledge Base', singular: 'Article' },
};

const COLLECTION_RESERVED_FM_KEYS = new Set([
  'title',
  'slug',
  'status',
  'draft',
  'type',
  'post_type',
  'lang',
  'body',
  'content',
]);

const SKIPPED_MARKDOWN_NAMES = new Set([
  'readme.md',
  'agents.md',
  'claude.md',
  'changelog.md',
  'license.md',
  'vyplo_connect_guide.md',
  'contributing.md',
  'code_of_conduct.md',
  'security.md',
]);

const JSON_CONTENT_ROOTS = [
  'data',
  'src/data',
  'content',
  'posts',
  'src/content',
  'articles',
  'blog',
];

const ROOT_JSON_CANDIDATES = new Set([
  'posts.json',
  'articles.json',
  'pages.json',
  'blog.json',
  'content.json',
  'ghost-export.json',
]);

const SKIPPED_JSON_NAMES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'jsconfig.json',
  'migration-manifest.json',
  'vyplo.schema.json',
  'vercel.json',
  'netlify.json',
  'wrangler.json',
  'composer.json',
  'manifest.json',
  '.mcp.json',
  'mcp.json',
  'settings.json',
]);

const SQLITE_SEARCH_ROOTS = ['', 'prisma', 'db', 'data', 'database', 'src/db'];
const SQLITE_EXTENSIONS = new Set(['.db', '.sqlite', '.sqlite3']);
const SQLITE_HEADER_MAGIC = 'SQLite format 3\0';

const SQLITE_NON_CONTENT_TABLES = new Set([
  'users',
  'user',
  'sessions',
  'session',
  'accounts',
  'account',
  'tokens',
  'api_tokens',
  'verification_tokens',
  'redirects',
  'media',
  'settings',
  'leads',
  'audit_logs',
  'migrations',
  '__drizzle_migrations',
  'drizzle_migrations',
  'knex_migrations',
  'knex_migrations_lock',
  'schema_migrations',
  'categories',
  'tags',
  'terms',
  'term_translations',
  'content_terms',
  'posts_tags',
  'post_tags',
  'revisions',
  'menus',
  'forms',
  'bylines',
  'widget_areas',
  'sections',
  'not_found_logs',
  'indexnow_logs',
  'page_views_daily',
  'content_locks',
  'user_passkeys',
  'user_totp',
  'auth_challenges',
  'content_types',
  'password_reset_tokens',
  'cache',
  'cache_locks',
  'jobs',
  'job_batches',
  'failed_jobs',
  'sqlite_sequence',
  'personal_access_tokens',
  'contact_messages',
  'newsletter_subscribers',
  'telescope_entries',
  'pulse_entries',
]);

const SQLITE_CONTENT_TABLE_HINTS = new Set([
  'post',
  'posts',
  'article',
  'articles',
  'page',
  'pages',
  'blog',
  'blogs',
  'blog_posts',
  'entry',
  'entries',
  'content',
  'contents',
  'content_translations',
  'doc',
  'docs',
  'story',
  'stories',
  'news',
  'guide',
  'guides',
]);

const FRONTMATTER_IMAGE_KEYS = [
  'featured_image',
  'featured_image_url',
  'featuredimage',
  'cover',
  'cover_image',
  'coverimage',
  'hero_image',
  'heroimage',
  'image',
  'og_image',
  'thumbnail',
];

const LOADER_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.astro', '.vue', '.svelte', '.php']);

// ============================================================================
// ANSI Palette (matches bin/cli.js & bin/connect.mjs Emerald theme, zero emojis)
// ============================================================================

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const ansi = {
  reset: useColor ? '\x1b[0m' : '',
  bold: useColor ? '\x1b[1m' : '',
  dim: useColor ? '\x1b[2m' : '',
  emerald: useColor ? '\x1b[38;2;16;185;129m' : '',
  mint: useColor ? '\x1b[38;2;110;231;183m' : '',
  amber: useColor ? '\x1b[38;2;245;158;11m' : '',
  red: useColor ? '\x1b[38;2;239;68;68m' : '',
};

const c = {
  emerald: (s) => `${ansi.emerald}${s}${ansi.reset}`,
  mint: (s) => `${ansi.mint}${s}${ansi.reset}`,
  bold: (s) => `${ansi.bold}${s}${ansi.reset}`,
  dim: (s) => `${ansi.dim}${s}${ansi.reset}`,
  amber: (s) => `${ansi.amber}${s}${ansi.reset}`,
  red: (s) => `${ansi.red}${s}${ansi.reset}`,
  title: (s) => `${ansi.bold}${ansi.emerald}${s}${ansi.reset}`,
};

// ============================================================================
// 1. Strict Path Containment, Symlink Safety & Shared Utility Helpers
// ============================================================================

function randomShortHex() {
  return crypto.randomBytes(4).toString('hex');
}

function lstatOrNull(filePath) {
  try {
    return fs.lstatSync(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function toPosixRel(rootDir, absPath) {
  return path.relative(path.resolve(rootDir), path.resolve(absPath)).replace(/\\/g, '/');
}

function normalizePathForCompare(p) {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

/**
 * Strictly verifies that `candidatePath` exists, resides inside `rootDir`,
 * contains NO symbolic link at any segment below `rootDir`, and resolves via
 * `fs.realpathSync` strictly inside `fs.realpathSync(rootDir)`.
 */
export function isContainedRealPath(rootDir, candidatePath) {
  try {
    if (typeof rootDir !== 'string' || typeof candidatePath !== 'string') return false;
    if (!rootDir.trim() || !candidatePath.trim()) return false;
    if (rootDir.includes('\0') || candidatePath.includes('\0')) return false;

    const resolvedRoot = path.resolve(rootDir);
    const resolvedCandidate = path.resolve(candidatePath);

    const rel = path.relative(resolvedRoot, resolvedCandidate);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return false;

    // Walk every segment below resolvedRoot and refuse any symbolic link
    if (rel) {
      const segments = rel.split(path.sep).filter(Boolean);
      let cursor = resolvedRoot;
      for (const seg of segments) {
        cursor = path.join(cursor, seg);
        const st = lstatOrNull(cursor);
        if (!st || st.isSymbolicLink()) return false;
      }
    }

    const rootReal = fs.realpathSync(resolvedRoot);
    const candReal = fs.realpathSync(resolvedCandidate);
    const normRoot = normalizePathForCompare(rootReal);
    const normCand = normalizePathForCompare(candReal);
    const prefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
    return normCand === normRoot || normCand.startsWith(prefix);
  } catch {
    return false;
  }
}

/**
 * Symlink-hardened target path check for files about to be created or written inside rootDir.
 */
function assertSafeWritePath(rootDir, targetPath) {
  if (typeof rootDir !== 'string' || typeof targetPath !== 'string') {
    throw new Error('Invalid write path.');
  }
  if (rootDir.includes('\0') || targetPath.includes('\0')) {
    throw new Error('Refusing path with NUL byte.');
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !rel) {
    throw new Error(`Refusing to write outside directory: ${targetPath}`);
  }
  const segments = rel.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]);
    const st = lstatOrNull(cursor);
    if (!st) break;
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to follow or overwrite symbolic link: ${cursor}`);
    }
    const isLeaf = i === segments.length - 1;
    if (!isLeaf && !st.isDirectory()) {
      throw new Error(`Expected directory at ${cursor}`);
    }
    if (isLeaf && st.isDirectory()) {
      throw new Error(`Refusing to overwrite directory as file: ${cursor}`);
    }
  }
  return resolvedTarget;
}

function writeSafeOutputFile(rootDir, targetPath, content, { dryRun = false } = {}) {
  const safePath = assertSafeWritePath(rootDir, targetPath);
  const st = lstatOrNull(safePath);
  if (st && st.isSymbolicLink()) {
    throw new Error(`Refusing to overwrite symbolic link: ${safePath}`);
  }
  if (dryRun) {
    return { status: st ? 'would_overwrite' : 'would_create', path: safePath };
  }
  fs.mkdirSync(path.dirname(safePath), { recursive: true });
  fs.writeFileSync(safePath, content, { encoding: 'utf8', flag: 'w' });
  return { status: st ? 'updated' : 'created', path: safePath };
}

function assertSafeExternalOutputPath(resolvedBaseDir, targetAbs) {
  if (typeof targetAbs !== 'string' || !targetAbs.trim() || targetAbs.includes('\0')) {
    throw new Error('Refusing invalid output path.');
  }
  const resolvedTarget = path.resolve(targetAbs);
  const rel = path.relative(resolvedBaseDir, resolvedTarget);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    return assertSafeWritePath(resolvedBaseDir, resolvedTarget);
  }
  const leafStat = lstatOrNull(resolvedTarget);
  if (leafStat) {
    if (leafStat.isSymbolicLink()) {
      throw new Error(`Refusing to overwrite symbolic link: ${resolvedTarget}`);
    }
    if (leafStat.isDirectory()) {
      throw new Error(`Refusing to overwrite directory as file: ${resolvedTarget}`);
    }
  }
  const norm = (p) => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));
  const sysTmp = path.resolve(os.tmpdir());
  let sysTmpReal = sysTmp;
  try { sysTmpReal = fs.realpathSync(sysTmp); } catch {}
  const allowedOsSymlinks = new Set([norm(sysTmp), norm(sysTmpReal), '/tmp', '/var']);
  let cursor = path.dirname(resolvedTarget);
  while (cursor && !allowedOsSymlinks.has(norm(cursor))) {
    const st = lstatOrNull(cursor);
    if (st) {
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing to write through symbolic link directory: ${cursor}`);
      }
      if (!st.isDirectory()) {
        throw new Error(`Expected directory at ${cursor}`);
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return resolvedTarget;
}

function cleanText(val, max = 500) {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') return '';
  return String(val).replace(CTRL_CHARS_GLOBAL_RE, ' ').trim().slice(0, max);
}

function isTrueBool(val) {
  if (val === true || val === 1) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

function stripForbiddenKeysDeep(val, depth = 0) {
  if (depth > 32) return undefined;
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.slice(0, 2000).map((x) => stripForbiddenKeysDeep(x, depth + 1)).filter((x) => x !== undefined);
  }
  const out = {};
  for (const key of Object.keys(val)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const v = stripForbiddenKeysDeep(val[key], depth + 1);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

function safeJsonParse(raw) {
  try {
    return stripForbiddenKeysDeep(JSON.parse(String(raw || '')), 0);
  } catch {
    return null;
  }
}

function cleanCanonicalUrl(url) {
  const s = String(url || '').trim();
  if (!s || s.length > 500 || CTRL_CHARS_RE.test(s)) return '';
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) return s;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
        return u.toString().slice(0, 500);
      }
    } catch {
      return '';
    }
  }
  return '';
}

function cleanHttpUrl(url, maxLen = 260) {
  const s = String(url || '').trim();
  if (!s || s.length > maxLen || CTRL_CHARS_RE.test(s)) return '';
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
      return u.toString().slice(0, maxLen);
    }
  } catch {
    return '';
  }
  return '';
}

function normalizeOldPath(raw) {
  let s = String(raw || '').trim();
  if (!s || s.length > 1000 || CTRL_CHARS_RE.test(s) || s.includes('\\')) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      s = u.pathname || '';
      try {
        s = decodeURIComponent(s);
      } catch {
        // Keep raw pathname if percent-encoding is malformed
      }
      if (!s || CTRL_CHARS_RE.test(s) || s.includes('\\')) return '';
    } catch {
      return '';
    }
  }
  s = s.split('?')[0].split('#')[0].trim();
  if (!s) return '';
  if (!s.startsWith('/')) s = `/${s}`;
  if (s.startsWith('//')) return '';
  if (s.length > 1 && s.endsWith('/')) s = s.replace(/\/+$/, '');
  if (!s || s === '/' || s.length > 260) return '';
  return s;
}

function normalizeTermList(raw) {
  if (!raw) return [];
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const name = cleanText(v, 100);
    if (!name || name.startsWith('#')) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(name);
  };

  if (Array.isArray(raw)) {
    for (const item of raw.slice(0, 50)) {
      if (typeof item === 'string' || typeof item === 'number') push(item);
      else if (item && typeof item === 'object') push(item.name || item.title || item.label || item.slug || '');
    }
    return out;
  }
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (t.startsWith('[') && t.endsWith(']')) {
      const parsed = safeJsonParse(t);
      if (Array.isArray(parsed)) return normalizeTermList(parsed);
    }
    for (const part of t.split(',').slice(0, 50)) push(part);
    return out;
  }
  return out;
}

function extractJsonLdScriptsLinear(rawText) {
  const src = String(rawText || '');
  const lower = src.toLowerCase();
  let out = '';
  let idx = 0;
  const len = src.length;
  const payloads = [];

  while (idx < len) {
    const start = lower.indexOf('<script', idx);
    if (start === -1) {
      out += src.slice(idx);
      break;
    }
    const after = lower[start + 7];
    if (after && !/[\s/>]/.test(after)) {
      out += src.slice(idx, start + 7);
      idx = start + 7;
      continue;
    }
    const openEnd = src.indexOf('>', start + 7);
    if (openEnd === -1) {
      out += src.slice(idx);
      break;
    }
    const openTagAttrs = lower.slice(start + 7, openEnd);
    const closeStart = lower.indexOf('</script', openEnd + 1);
    if (closeStart === -1) {
      out += src.slice(idx);
      break;
    }
    const closeEnd = src.indexOf('>', closeStart + 8);
    if (closeEnd === -1) {
      out += src.slice(idx);
      break;
    }
    if (/type\s*=\s*["']?\s*application\/ld\+json\b/i.test(openTagAttrs)) {
      const inner = src.slice(openEnd + 1, closeStart).trim();
      if (inner) payloads.push(inner);
      out += src.slice(idx, start);
      idx = closeEnd + 1;
    } else {
      out += src.slice(idx, closeEnd + 1);
      idx = closeEnd + 1;
    }
  }
  return { payloads, strippedText: out };
}

const STRUCTURAL_LOCAL_SCHEMA_TYPES = new Set(['website', 'organization', 'webpage', 'breadcrumblist']);

function collectJsonLdNodesLocal(rawCandidate) {
  if (!rawCandidate) return [];
  let obj = typeof rawCandidate === 'string' ? safeJsonParse(rawCandidate.trim()) : stripForbiddenKeysDeep(rawCandidate, 0);
  if (!obj) return [];
  const ctxVal = !Array.isArray(obj) && typeof obj['@context'] === 'string' ? obj['@context'] : 'https://schema.org';
  const rawList = Array.isArray(obj)
    ? obj
    : Array.isArray(obj['@graph'])
    ? obj['@graph']
    : [obj];
  const nodes = [];
  for (const item of rawList.slice(0, 30)) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !item['@type']) continue;
    const cleaned = cleanImportedSchemaNode(item, {}, 0);
    if (!cleaned || !cleaned['@type']) continue;
    nodes.push(cleaned['@context'] ? cleaned : { '@context': ctxVal, ...cleaned });
  }
  return nodes;
}

function normalizeImportedSchemaLocal(rawSchema, explicitSchemaType = '') {
  const candidates = Array.isArray(rawSchema)
    ? rawSchema
    : rawSchema !== undefined && rawSchema !== null && rawSchema !== ''
      ? [rawSchema]
      : [];
  const allNodes = [];
  const seenTypes = new Set();

  for (const cand of candidates) {
    if (!cand) continue;
    let payload = cand;
    let preExtra = [];
    if (typeof cand === 'string') {
      const parsed = safeJsonParse(cand);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.custom_json === 'string' && !parsed['@type']) {
        payload = parsed.custom_json;
        if (Array.isArray(parsed.extra_schemas)) preExtra = parsed.extra_schemas;
      }
    } else if (typeof cand === 'object' && !Array.isArray(cand) && typeof cand.custom_json === 'string' && !cand['@type']) {
      payload = cand.custom_json;
      if (Array.isArray(cand.extra_schemas)) preExtra = cand.extra_schemas;
    }
    for (const node of [...collectJsonLdNodesLocal(payload), ...preExtra.flatMap((x) => collectJsonLdNodesLocal(x))]) {
      const rawT = Array.isArray(node['@type']) ? String(node['@type'][0] || '') : String(node['@type'] || '');
      const key = rawT.trim().toLowerCase();
      if (!key || seenTypes.has(key)) continue;
      seenTypes.add(key);
      allNodes.push(node);
    }
  }

  if (allNodes.length) {
    const nonStructural = allNodes.filter((n) => {
      const rawT = Array.isArray(n['@type']) ? String(n['@type'][0] || '') : String(n['@type'] || '');
      return !STRUCTURAL_LOCAL_SCHEMA_TYPES.has(rawT.trim().toLowerCase());
    });
    const pool = nonStructural.length ? nonStructural : allNodes;
    const primary = pool[0];
    const extras = pool.slice(1);
    const norm = normalizeSchemaPayload('Custom', {
      custom_json: primary,
      ...(extras.length ? { extra_schemas: extras } : {}),
    });
    if (norm?.schema_data?.custom_json) {
      return {
        hasSchema: true,
        schema_type: 'Custom',
        schema_data_json: norm.schema_data_json,
      };
    }
  }

  const trimmedType = String(explicitSchemaType || '').trim();
  if (trimmedType && trimmedType !== 'Custom' && VALID_SCHEMA_TYPES.includes(trimmedType)) {
    const rawData =
      rawSchema && typeof rawSchema === 'object' && !Array.isArray(rawSchema)
        ? rawSchema
        : typeof rawSchema === 'string'
          ? safeJsonParse(rawSchema) || {}
          : {};
    const norm = normalizeSchemaPayload(trimmedType, rawData);
    return {
      hasSchema: trimmedType !== 'Article' && trimmedType !== 'BlogPosting',
      schema_type: norm.schema_type,
      schema_data_json: norm.schema_data_json,
    };
  }
  return { hasSchema: false, schema_type: '', schema_data_json: '{}' };
}

function normalizeTimestamp(val) {
  if (val === null || val === undefined || val === '') return null;
  let numVal = null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    numVal = val;
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{9,13}$/.test(trimmed)) {
      numVal = Number(trimmed);
    }
  }
  if (numVal !== null && Number.isFinite(numVal)) {
    const ms = numVal >= 1e11 ? numVal : numVal >= 1e8 ? numVal * 1000 : null;
    if (ms === null) return null;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().replace('T', ' ').slice(0, 19);
  }
  const s = cleanText(val, 32);
  return s || null;
}

// ============================================================================
// 2. Local Media Importer (Path-Safe + Magic-Byte Raster Verified)
// ============================================================================

function isLocalImageRef(rawRef) {
  if (typeof rawRef !== 'string') return false;
  const s = rawRef.trim();
  if (!s || s.length > 500 || CTRL_CHARS_RE.test(s)) return false;
  if (/^(?:https?:|data:|blob:|mailto:|tel:|javascript:|\/\/)/i.test(s)) return false;
  if (s.startsWith('/media/')) return false;
  if (/^[a-zA-Z]:[\\/]/.test(s)) return false; // Block Windows drive-absolute refs
  return true;
}

/**
 * Resolves a local project image reference strictly inside `projectDir`,
 * validates containment + symlink safety + 5 MB cap + magic-byte raster format.
 */
function resolveAndValidateLocalImage(projectDir, rawImageRef, docDir = '') {
  if (!isLocalImageRef(rawImageRef)) return null;

  let cleanRef = String(rawImageRef).trim().split('?')[0].split('#')[0].trim();
  try {
    cleanRef = decodeURIComponent(cleanRef);
  } catch {
    // Keep raw cleanRef if percent-encoding is malformed
  }
  if (!cleanRef || cleanRef.includes('\0') || cleanRef.includes('\\')) return null;

  const resolvedRoot = path.resolve(projectDir);
  const candidates = [];

  if (cleanRef.startsWith('/')) {
    const stripped = cleanRef.replace(/^\/+/, '');
    if (!stripped) return null;
    candidates.push(path.resolve(resolvedRoot, 'public', stripped));
    candidates.push(path.resolve(resolvedRoot, 'static', stripped));
    candidates.push(path.resolve(resolvedRoot, stripped));
  } else {
    if (docDir && isContainedRealPath(resolvedRoot, docDir)) {
      candidates.push(path.resolve(docDir, cleanRef));
    }
    candidates.push(path.resolve(resolvedRoot, 'public', cleanRef));
    candidates.push(path.resolve(resolvedRoot, cleanRef));
  }

  for (const absPath of candidates) {
    if (!isContainedRealPath(resolvedRoot, absPath)) continue;
    const st = lstatOrNull(absPath);
    if (!st || !st.isFile() || st.isSymbolicLink()) continue;
    if (st.size <= 0 || st.size > MAX_LOCAL_IMAGE_BYTES) continue;

    const realPath = fs.realpathSync(absPath);
    const bytes = fs.readFileSync(realPath);
    if (!bytes.byteLength || bytes.byteLength > MAX_LOCAL_IMAGE_BYTES) continue;

    const fileName = path.basename(realPath);
    const sniff = sniffSafeMedia(bytes, '', fileName, { imageOnly: true });
    if (!sniff.ok) continue;

    const baseName =
      fileName
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '_')
        .slice(0, 80) || 'image';
    const safeName = `${baseName}.${sniff.ext}`;

    return {
      realPath,
      bytes,
      sniff,
      safeName,
    };
  }

  return null;
}

/**
 * Imports a local project raster image into Vyplo storage (`ctx.storage`) and the `media` table.
 * Strictly blocks directory traversal (`../../../etc/passwd`), escaping symlinks, and non-raster files (SVG/HTML/text).
 */
export async function importLocalImageIntoVyplo(
  ctx,
  projectDir,
  rawImageRef,
  { docDir = '', alt = '', folder = 'imported/local', cache = new Map(), authorId = null } = {}
) {
  if (!ctx?.storage || !ctx?.db) return null;

  const validated = resolveAndValidateLocalImage(projectDir, rawImageRef, docDir);
  if (!validated) return null;

  if (cache.has(validated.realPath)) {
    const cached = cache.get(validated.realPath);
    return { ...cached, cached: true };
  }

  const safeFolder = String(folder || 'imported/local')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/|\/$/g, '')
    .slice(0, 80) || 'imported/local';

  const storageKey = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${randomShortHex()}-${validated.safeName}`;
  const url = `/media/${storageKey}`;
  const altText = cleanText(alt, 200);

  await ctx.storage.put(storageKey, validated.bytes, { contentType: validated.sniff.mime });

  let ins;
  try {
    ins = await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by, alt_text, title, folder)
       VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?)`,
      [
        storageKey,
        validated.safeName,
        validated.sniff.ext,
        validated.sniff.mime,
        validated.bytes.byteLength,
        url,
        authorId || null,
        altText,
        validated.safeName,
        safeFolder,
      ]
    );
  } catch (err) {
    if (!String(err?.message || '').includes('no such column')) throw err;
    ins = await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by, alt_text, title)
       VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?)`,
      [
        storageKey,
        validated.safeName,
        validated.sniff.ext,
        validated.sniff.mime,
        validated.bytes.byteLength,
        url,
        authorId || null,
        altText,
        validated.safeName,
      ]
    );
  }

  const saved = {
    id: ins.lastRowId,
    url,
    storageKey,
    mime: validated.sniff.mime,
    sizeBytes: validated.bytes.byteLength,
  };
  cache.set(validated.realPath, saved);
  return { ...saved, cached: false };
}

/**
 * Synchronous counterpart used by `connectProject` to store validated local raster images
 * into Node.js local storage + `DatabaseSync` media table with identical layout & guarantees.
 */
function importLocalImageSync(
  db,
  storageDir,
  projectDir,
  rawImageRef,
  { docDir = '', alt = '', folder = 'imported/local', cache = new Map(), authorId = null } = {}
) {
  const validated = resolveAndValidateLocalImage(projectDir, rawImageRef, docDir);
  if (!validated) return null;

  if (cache.has(validated.realPath)) {
    const cached = cache.get(validated.realPath);
    return { ...cached, cached: true };
  }

  const safeFolder = String(folder || 'imported/local')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/|\/$/g, '')
    .slice(0, 80) || 'imported/local';

  const storageKey = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${randomShortHex()}-${validated.safeName}`;
  const url = `/media/${storageKey}`;
  const altText = cleanText(alt, 200);

  const destFile = resolveContainedPath(storageDir, storageKey);
  if (!destFile) return null;
  const storageRootStat = lstatOrNull(storageDir);
  if (storageRootStat && storageRootStat.isSymbolicLink()) return null;
  try {
    assertSafeWritePath(storageDir, destFile);
    assertSafeWritePath(storageDir, `${destFile}.meta.json`);
  } catch {
    return null;
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  fs.writeFileSync(destFile, validated.bytes);
  fs.writeFileSync(`${destFile}.meta.json`, JSON.stringify({ contentType: validated.sniff.mime }), 'utf8');

  let res;
  try {
    res = db
      .prepare(
        `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by, alt_text, title, folder)
         VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        storageKey,
        validated.safeName,
        validated.sniff.ext,
        validated.sniff.mime,
        validated.bytes.byteLength,
        url,
        authorId || null,
        altText,
        validated.safeName,
        safeFolder
      );
  } catch (err) {
    if (!String(err?.message || '').includes('no such column')) throw err;
    res = db
      .prepare(
        `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by, alt_text, title)
         VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?)`
      )
      .run(
        storageKey,
        validated.safeName,
        validated.sniff.ext,
        validated.sniff.mime,
        validated.bytes.byteLength,
        url,
        authorId || null,
        altText,
        validated.safeName
      );
  }

  const saved = {
    id: Number(res.lastInsertRowid),
    url,
    storageKey,
    mime: validated.sniff.mime,
    sizeBytes: validated.bytes.byteLength,
  };
  cache.set(validated.realPath, saved);
  return { ...saved, cached: false };
}

// ============================================================================
// 3. Native `node:sqlite` Read-Only Introspector & Content/Comment Extractor
// ============================================================================

function quoteSqlIdent(ident) {
  const s = String(ident ?? '');
  if (!s || s.includes('\0') || CTRL_CHARS_RE.test(s)) {
    throw new Error('Invalid SQLite identifier.');
  }
  return `"${s.replace(/"/g, '""')}"`;
}

function findColumnByCandidates(columns, candidates) {
  const lowerMap = new Map();
  for (const col of columns) {
    const lk = String(col).toLowerCase();
    if (!lowerMap.has(lk)) lowerMap.set(lk, col);
  }
  for (const cand of candidates) {
    const hit = lowerMap.get(cand.toLowerCase());
    if (hit) return hit;
  }
  return '';
}

function isSqliteFileMagic(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead < 16) return false;
    return buf.toString('utf8', 0, 16) === SQLITE_HEADER_MAGIC;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function hardenReadOnlySqliteConnection(db) {
  try {
    if (typeof db.enableDefensive === 'function') db.enableDefensive(true);
  } catch {}
  for (const pragmaSql of [
    'PRAGMA trusted_schema = OFF',
    'PRAGMA query_only = ON',
    'PRAGMA cell_size_check = ON',
  ]) {
    try { db.exec(pragmaSql); } catch {}
  }
  return db;
}

function openSqliteReadOnlyNoMutate(absPath) {
  const DatabaseSync = getDatabaseSync();
  if (!fs.existsSync(`${absPath}-wal`)) {
    try {
      const uri = `${pathToFileURL(absPath).href}?immutable=1`;
      return hardenReadOnlySqliteConnection(new DatabaseSync(uri, { readOnly: true }));
    } catch {
      // Fallback to standard readOnly path if SQLite URI flags are unsupported
    }
  }
  return hardenReadOnlySqliteConnection(new DatabaseSync(absPath, { readOnly: true }));
}

/**
 * Opens a SQLite database strictly in read-only mode (`{ readOnly: true }`),
 * introspects all user tables, and identifies content tables + comment tables.
 */
export function introspectSqliteDatabase(dbPath) {
  const absPath = path.resolve(String(dbPath || ''));
  if (!absPath || !fs.existsSync(absPath)) {
    return { ok: false, error: `SQLite file not found: ${dbPath}`, tables: [], contentTables: [], commentTables: [] };
  }
  const st = lstatOrNull(absPath);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    return { ok: false, error: `Not a regular file: ${dbPath}`, tables: [], contentTables: [], commentTables: [] };
  }
  if (!isSqliteFileMagic(absPath)) {
    return { ok: false, error: `Not a valid SQLite 3 database: ${dbPath}`, tables: [], contentTables: [], commentTables: [] };
  }

  let db = null;
  try {
    db = openSqliteReadOnlyNoMutate(absPath);
    const rawTables = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
           AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
           AND name NOT LIKE '\\_prisma\\_%' ESCAPE '\\'
           AND COALESCE(sql, '') NOT LIKE 'CREATE VIRTUAL TABLE%' ESCAPE '\\'
         ORDER BY name ASC`
      )
      .all();

    const tables = [];
    const contentTables = [];
    const commentTables = [];

    for (const row of rawTables) {
      const name = String(row.name || '');
      if (!name || CTRL_CHARS_RE.test(name)) continue;
      const lowerName = name.toLowerCase();
      // Skip FTS5 virtual shadow tables
      if (/_fts(?:_data|_idx|_content|_docsize|_config)?$/i.test(lowerName)) continue;

      const quoted = quoteSqlIdent(name);
      let colInfos = [];
      try {
        colInfos = db.prepare(`PRAGMA table_info(${quoted})`).all();
      } catch {
        continue;
      }
      const columns = colInfos.map((col) => String(col.name || '')).filter(Boolean);
      if (!columns.length) continue;

      let rowCount = 0;
      try {
        const cntRow = db.prepare(`SELECT COUNT(*) AS cnt FROM ${quoted}`).get();
        rowCount = Number(cntRow?.cnt || 0);
      } catch {
        rowCount = 0;
      }

      tables.push({ name, columns, rowCount });

      // 1. Comment table detection
      const isCommentTableName = /^(?:post_|article_|content_|page_)?comments?$/i.test(lowerName);
      if (isCommentTableName) {
        const fkCol = findColumnByCandidates(columns, [
          'post_id',
          'postId',
          'article_id',
          'articleId',
          'content_id',
          'contentId',
          'entry_id',
          'entryId',
          'page_id',
          'pageId',
        ]);
        const bodyCol = findColumnByCandidates(columns, ['body', 'content', 'text', 'comment', 'message']);
        if (fkCol && bodyCol) {
          let targetTable = '';
          try {
            const fkRows = db.prepare(`PRAGMA foreign_key_list(${quoted})`).all();
            const fkLower = fkCol.toLowerCase();
            const matchedFk = fkRows.find((r) => String(r?.from || '').toLowerCase() === fkLower);
            if (matchedFk && matchedFk.table) {
              targetTable = String(matchedFk.table);
            }
          } catch {}
          commentTables.push({
            name,
            rowCount,
            columns,
            targetTable,
            mapping: {
              id: findColumnByCandidates(columns, ['id', '_id']),
              foreign_key: fkCol,
              body: bodyCol,
              author_name: findColumnByCandidates(columns, ['author_name', 'authorName', 'author', 'name', 'username', 'user_name']),
              author_email: findColumnByCandidates(columns, ['author_email', 'authorEmail', 'email']),
              author_url: findColumnByCandidates(columns, ['author_url', 'authorUrl', 'website', 'url']),
              status: findColumnByCandidates(columns, ['status', 'approved', 'is_approved', 'isApproved']),
              created_at: findColumnByCandidates(columns, ['created_at', 'createdAt', 'date', 'posted_at', 'postedAt']),
            },
          });
          continue;
        }
      }

      // Skip known non-content metadata tables
      if (SQLITE_NON_CONTENT_TABLES.has(lowerName)) continue;

      // 2. Content table detection & scoring
      const isTranslationsTable = /(?:^|_)translations$/i.test(lowerName);
      const idCandidates = isTranslationsTable
        ? ['content_id', 'contentId', 'post_id', 'postId', 'article_id', 'entry_id', 'id', '_id', 'uuid']
        : ['id', '_id', 'post_id', 'article_id', 'content_id', 'uuid'];
      const mapping = {
        id: findColumnByCandidates(columns, idCandidates),
        title: findColumnByCandidates(columns, ['title', 'headline', 'post_title', 'name', 'subject']),
        slug: findColumnByCandidates(columns, ['slug', 'url_slug', 'handle', 'post_name', 'permalink']),
        body: findColumnByCandidates(columns, [
          'body_html',
          'body',
          'content',
          'html',
          'markdown',
          'body_markdown',
          'md',
          'article_body',
          'rich_text',
          'text',
        ]),
        summary: findColumnByCandidates(columns, ['summary', 'excerpt', 'description', 'subtitle', 'teaser', 'short_description']),
        status: findColumnByCandidates(columns, [
          'status',
          '_status',
          'state',
          'published',
          'is_published',
          'isPublished',
          'draft',
          'is_draft',
          'isDraft',
        ]),
        published_at: findColumnByCandidates(columns, [
          'published_at',
          'publishedAt',
          'date',
          'pub_date',
          'pubDate',
          'date_published',
          'created_at',
          'createdAt',
        ]),
        post_type: findColumnByCandidates(columns, ['post_type', 'postType', 'type', 'content_type', 'contentType', 'kind']),
        seo_title: findColumnByCandidates(columns, ['seo_title', 'seoTitle', 'meta_title', 'metaTitle', 'og_title', 'ogTitle']),
        seo_description: findColumnByCandidates(columns, [
          'seo_description',
          'seoDescription',
          'meta_description',
          'metaDescription',
          'og_description',
          'ogDescription',
        ]),
        canonical_url: findColumnByCandidates(columns, ['canonical_url', 'canonicalUrl', 'canonical']),
        focus_keyword: findColumnByCandidates(columns, ['focus_keyword', 'focusKeyword', 'keyword']),
        robots_noindex: findColumnByCandidates(columns, ['robots_noindex', 'robotsNoindex', 'noindex', 'noIndex', 'robots_index', 'robots']),
        robots_nofollow: findColumnByCandidates(columns, ['robots_nofollow', 'robotsNofollow', 'nofollow', 'noFollow', 'robots_follow']),
        robots_meta_json: findColumnByCandidates(columns, ['robots_meta_json', 'robotsMetaJson', 'robots_meta', 'robotsMeta']),
        schema: findColumnByCandidates(columns, [
          'schema',
          'schema_json',
          'schema_data_json',
          'json_ld',
          'jsonLd',
          'jsonld',
          'structured_data',
          'structuredData',
        ]),
        schema_type: findColumnByCandidates(columns, ['schema_type', 'schemaType']),
        featured_image: findColumnByCandidates(columns, [
          'featured_image',
          'featuredImage',
          'featured_image_url',
          'featuredImageUrl',
          'cover_image',
          'coverImage',
          'cover',
          'hero_image',
          'heroImage',
          'image',
          'image_url',
          'thumbnail',
        ]),
        old_path: findColumnByCandidates(columns, ['old_path', 'oldPath', 'permalink', 'url', 'path', 'pathname']),
        categories: findColumnByCandidates(columns, ['categories', 'category', 'section', 'topic', 'topics']),
        tags: findColumnByCandidates(columns, ['tags', 'tag', 'labels', 'keywords']),
        lang: findColumnByCandidates(columns, ['lang', 'language', 'locale']),
      };

      const hasTitleAndBody = Boolean(mapping.title && mapping.body);
      const hasExplicitTitleAndSlug =
        Boolean(mapping.title && mapping.slug) &&
        (mapping.title.toLowerCase() !== 'name' || SQLITE_CONTENT_TABLE_HINTS.has(lowerName));

      if (!hasTitleAndBody && !hasExplicitTitleAndSlug) continue;

      let score = 0;
      if (hasTitleAndBody) score += 50;
      if (mapping.slug) score += 20;
      if (SQLITE_CONTENT_TABLE_HINTS.has(lowerName)) score += 15;
      if (mapping.summary) score += 5;
      if (mapping.status) score += 5;
      if (mapping.published_at) score += 5;
      if (mapping.seo_title || mapping.seo_description) score += 10;
      if (mapping.schema) score += 10;
      if (mapping.featured_image) score += 5;
      if (rowCount > 0) score += 10;

      contentTables.push({
        name,
        score,
        rowCount,
        columns,
        mapping,
      });
    }

    contentTables.sort((a, b) => b.score - a.score || b.rowCount - a.rowCount);

    return {
      ok: true,
      dbPath: absPath,
      tables,
      contentTables,
      commentTables,
    };
  } catch {
    return {
      ok: false,
      error: 'Failed to introspect SQLite database',
      tables: [],
      contentTables: [],
      commentTables: [],
    };
  } finally {
    if (db) {
      try { db.close(); } catch {}
    }
  }
}

function normalizeSqliteStatus(colName, rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return 'published';
  const lc = String(colName || '').toLowerCase();

  if (lc === 'draft' || lc === 'is_draft' || lc === 'isdraft') {
    return isTrueBool(rawVal) ? 'draft' : 'published';
  }
  if (lc === 'published' || lc === 'is_published' || lc === 'ispublished') {
    return isTrueBool(rawVal) ? 'published' : 'draft';
  }

  if (rawVal === true || rawVal === 1) return 'published';
  if (rawVal === false || rawVal === 0) return 'draft';
  const s = String(rawVal).trim().toLowerCase();
  if (s === 'trash' || s === 'trashed' || s === 'deleted') return 'trash';
  if (s === 'published' || s === 'publish' || s === 'live' || s === 'true' || s === '1') return 'published';
  if (s === 'scheduled' || s === 'future') return 'scheduled';
  return 'draft';
}

function normalizeSqliteCommentStatus(colName, rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return 'pending';
  const lc = String(colName || '').toLowerCase();
  if (lc === 'approved' || lc === 'is_approved' || lc === 'isapproved') {
    return isTrueBool(rawVal) ? 'approved' : 'pending';
  }
  if (rawVal === true || rawVal === 1) return 'approved';
  const s = String(rawVal).trim().toLowerCase();
  if (s === 'approved' || s === 'published' || s === 'publish' || s === '1' || s === 'true') return 'approved';
  if (s === 'spam') return 'spam';
  if (s === 'trash' || s === 'deleted') return 'trash';
  return 'pending';
}

const SANITIZED_COMMENTS = new WeakSet();

function sanitizePlainCommentText(rawVal, maxLen) {
  const plain = stripHtmlToText(String(rawVal || '')).replace(/[<>]/g, '');
  return cleanText(plain, maxLen);
}

function sanitizeCommentForInsert(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (SANITIZED_COMMENTS.has(raw)) return raw;
  const body = sanitizePlainCommentText(raw.body || '', 4000);
  if (!body) return null;
  const authorName = sanitizePlainCommentText(raw.author_name || '', 120) || 'Anonymous';
  const rawEmail = cleanText(raw.author_email || '', 160);
  const authorEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : '';
  const authorUrl = cleanHttpUrl(raw.author_url || '', 260);
  const status = ['pending', 'approved', 'spam', 'trash'].includes(raw.status) ? raw.status : 'pending';
  const createdAt = normalizeTimestamp(raw.created_at);
  const result = {
    author_name: authorName,
    author_email: authorEmail,
    author_url: authorUrl,
    body,
    status,
    created_at: createdAt,
  };
  SANITIZED_COMMENTS.add(result);
  return result;
}

/**
 * Extracts normalized Vyplo entries from a SQLite database strictly in read-only mode.
 * Preserves statuses, rich body formats (HTML, Markdown, Lexical, Portable Text),
 * SEO meta, JSON-LD schema, local/remote images, and attaches matched `_sqliteComments`.
 */
export function extractEntriesFromSqlite(dbPath, { defaultLang = 'en', limit = MAX_SQLITE_ENTRIES } = {}) {
  const info = introspectSqliteDatabase(dbPath);
  if (!info.ok || !info.contentTables.length) return [];

  const cappedLimit = Math.max(1, Math.min(MAX_SQLITE_ENTRIES, Number(limit) || MAX_SQLITE_ENTRIES));
  const safeDefaultLang = ADMIN_LANGS.includes(String(defaultLang || '').toLowerCase())
    ? String(defaultLang).toLowerCase()
    : 'en';

  let db = null;
  try {
    db = openSqliteReadOnlyNoMutate(info.dbPath);

    // Load comments bucketed by comment table (preserving FK targetTable & column affinity)
    const commentBuckets = [];
    let totalLoadedComments = 0;
    for (const ct of info.commentTables) {
      if (totalLoadedComments >= MAX_TOTAL_SQLITE_COMMENTS) break;
      const m = ct.mapping;
      let rows = [];
      try {
        const quoted = quoteSqlIdent(ct.name);
        const selectCols = [...new Set(
          [m.id, m.foreign_key, m.body, m.author_name, m.author_email, m.author_url, m.status, m.created_at]
            .filter(Boolean)
        )];
        if (selectCols.length === 0) continue;
        const colsSql = selectCols.map(quoteSqlIdent).join(', ');
        const orderCol = m.created_at || m.id || '';
        const orderSql = orderCol ? ` ORDER BY ${quoteSqlIdent(orderCol)} ASC` : '';
        const remainingComments = MAX_TOTAL_SQLITE_COMMENTS - totalLoadedComments;
        rows = db.prepare(`SELECT ${colsSql} FROM ${quoted}${orderSql} LIMIT ?`).all(remainingComments);
      } catch {
        continue;
      }
      const byFk = new Map();
      for (const row of rows) {
        const fkVal = row[m.foreign_key];
        if (fkVal === null || fkVal === undefined || fkVal === '') continue;
        const fkKey = String(fkVal);
        const rawComment = {
          author_name: m.author_name ? row[m.author_name] : 'Anonymous',
          author_email: m.author_email ? row[m.author_email] : '',
          author_url: m.author_url ? row[m.author_url] : '',
          body: m.body ? row[m.body] : '',
          status: m.status ? normalizeSqliteCommentStatus(m.status, row[m.status]) : 'pending',
          created_at: m.created_at ? row[m.created_at] : null,
        };
        const cleanComment = sanitizeCommentForInsert(rawComment);
        if (!cleanComment) continue;
        if (!byFk.has(fkKey)) byFk.set(fkKey, []);
        const list = byFk.get(fkKey);
        if (list.length < MAX_COMMENTS_PER_ENTRY) {
          list.push(cleanComment);
          totalLoadedComments += 1;
        }
      }
      commentBuckets.push({
        tableName: ct.name,
        targetTable: String(ct.targetTable || ''),
        foreignKey: String(m.foreign_key || ''),
        byFk,
      });
    }

    const hasMultipleContentTables = info.contentTables.length > 1;
    const entries = [];
    for (const tbl of info.contentTables) {
      if (entries.length >= cappedLimit) break;
      const remaining = cappedLimit - entries.length;
      const m = tbl.mapping;
      let rows = [];
      try {
        const quoted = quoteSqlIdent(tbl.name);
        const selectCols = [...new Set(Object.values(m).filter(Boolean))];
        if (selectCols.length === 0) continue;
        const colsSql = selectCols.map(quoteSqlIdent).join(', ');
        const orderCol = m.id || m.published_at || m.slug || '';
        const orderSql = orderCol ? ` ORDER BY ${quoteSqlIdent(orderCol)} ASC` : '';
        rows = db.prepare(`SELECT ${colsSql} FROM ${quoted}${orderSql} LIMIT ?`).all(remaining);
      } catch {
        continue;
      }
      const tblLower = tbl.name.toLowerCase();
      const tableIsPage = /^pages?$/i.test(tbl.name);

      const applicableBuckets = commentBuckets.filter((bucket) => {
        if (bucket.targetTable) {
          return bucket.targetTable.toLowerCase() === tblLower;
        }
        if (hasMultipleContentTables) {
          if (/^(?:post|article|blog)_?id$/i.test(bucket.foreignKey) && tableIsPage) {
            return false;
          }
          if (/^pages?_?id$/i.test(bucket.foreignKey) && !tableIsPage) {
            return false;
          }
        }
        return true;
      });

      for (const row of rows) {
        const rawSlug = m.slug ? cleanText(row[m.slug], 200) : '';
        let title = m.title ? cleanText(row[m.title], 260) : '';
        if (!title && rawSlug) title = cleanText(rawSlug.replace(/[-_]+/g, ' '), 260);
        if (!title) continue;

        const rawLang = m.lang ? cleanText(row[m.lang], 10).toLowerCase().split('-')[0] : '';
        const lang = ADMIN_LANGS.includes(rawLang) ? rawLang : safeDefaultLang;
        const slug = slugify(rawSlug || title, lang) || `sqlite-${entries.length + 1}`;

        const rawType = m.post_type ? String(row[m.post_type] || '').trim().toLowerCase() : '';
        const postType =
          rawType === 'page' || rawType === 'pages' || rawType === 'static_page' || (!rawType && tableIsPage)
            ? 'page'
            : 'post';

        const status = m.status ? normalizeSqliteStatus(m.status, row[m.status]) : 'published';
        if (status === 'trash') continue;

        const rawBodyVal = m.body ? row[m.body] : '';
        let embeddedSchemas = [];
        let bodyHtml = '';
        if (typeof rawBodyVal === 'string') {
          const ld = extractJsonLdScriptsLinear(rawBodyVal);
          embeddedSchemas = ld.payloads;
          bodyHtml = richValueToHtml(ld.strippedText);
        } else {
          bodyHtml = richValueToHtml(rawBodyVal);
        }

        const summary = m.summary ? cleanText(row[m.summary], 500) : '';
        if (!bodyHtml) {
          bodyHtml = summary ? `<p>${escapeHtml(summary)}</p>` : '<p></p>';
        }

        const seoTitle = m.seo_title ? cleanText(row[m.seo_title], 260) : '';
        const seoDescription = m.seo_description ? cleanText(row[m.seo_description] || summary, 320) : cleanText(summary, 320);
        const canonicalUrl = m.canonical_url ? cleanCanonicalUrl(row[m.canonical_url]) : '';
        const focusKeyword = m.focus_keyword ? cleanText(row[m.focus_keyword], 120) : '';

        let robotsNoindex = false;
        let robotsNofollow = false;
        let robotsMetaObj = {};
        if (m.robots_meta_json && row[m.robots_meta_json]) {
          const parsedRm =
            typeof row[m.robots_meta_json] === 'string'
              ? safeJsonParse(row[m.robots_meta_json])
              : stripForbiddenKeysDeep(row[m.robots_meta_json], 0);
          if (parsedRm && typeof parsedRm === 'object' && !Array.isArray(parsedRm)) {
            robotsMetaObj = { ...parsedRm };
            if (parsedRm.noindex === true) robotsNoindex = true;
            if (parsedRm.nofollow === true) robotsNofollow = true;
          }
        }
        if (m.robots_noindex) {
          const rVal = row[m.robots_noindex];
          const colLower = m.robots_noindex.toLowerCase();
          if (colLower === 'robots_index') {
            if (rVal === 0 || rVal === false || String(rVal) === '0') robotsNoindex = true;
          } else if (colLower === 'robots') {
            const toks = parseRobotsDirectiveTokens(rVal);
            if (toks.includes('none')) {
              robotsNoindex = true;
              robotsNofollow = true;
            }
            if (toks.includes('noindex')) robotsNoindex = true;
            if (toks.includes('nofollow')) robotsNofollow = true;
            if (toks.includes('noarchive')) robotsMetaObj.noarchive = true;
            if (toks.includes('nosnippet')) robotsMetaObj.nosnippet = true;
            if (toks.includes('noimageindex')) robotsMetaObj.noimageindex = true;
          } else if (isTrueBool(rVal) || String(rVal || '').toLowerCase().includes('noindex')) {
            robotsNoindex = true;
          }
        }
        if (m.robots_nofollow) {
          const fVal = row[m.robots_nofollow];
          const colLower = m.robots_nofollow.toLowerCase();
          if (colLower === 'robots_follow') {
            if (fVal === 0 || fVal === false || String(fVal) === '0') robotsNofollow = true;
          } else if (isTrueBool(fVal) || String(fVal || '').toLowerCase().includes('nofollow')) {
            robotsNofollow = true;
          }
        }
        if (robotsNoindex) robotsMetaObj.noindex = true;
        if (robotsNofollow) robotsMetaObj.nofollow = true;
        const robotsMetaJson = Object.keys(robotsMetaObj).length > 0 ? JSON.stringify(robotsMetaObj) : '{}';

        const schemaCandidates = [];
        if (m.schema && row[m.schema] !== null && row[m.schema] !== undefined && row[m.schema] !== '') {
          schemaCandidates.push(row[m.schema]);
        }
        for (const s of embeddedSchemas) schemaCandidates.push(s);
        const explicitSchemaType = m.schema_type ? String(row[m.schema_type] || '') : '';
        const schemaRes = normalizeImportedSchemaLocal(schemaCandidates, explicitSchemaType);

        const rawFeatured = m.featured_image ? cleanText(row[m.featured_image], 1000) : '';
        let featuredImageUrl = '';
        let localFeaturedImage = '';
        if (/^https?:\/\//i.test(rawFeatured)) {
          featuredImageUrl = cleanHttpUrl(rawFeatured, 1000);
        } else if (isLocalImageRef(rawFeatured)) {
          localFeaturedImage = rawFeatured;
        }

        const oldPath = m.old_path ? normalizeOldPath(row[m.old_path]) : '';
        const categories = m.categories ? normalizeTermList(row[m.categories]) : [];
        const tags = m.tags ? normalizeTermList(row[m.tags]) : [];
        const publishedAt = m.published_at ? normalizeTimestamp(row[m.published_at]) : null;

        const rowId = m.id ? row[m.id] : null;
        const matchedComments = [];
        if (rowId !== null && rowId !== undefined) {
          const idKey = String(rowId);
          for (const bucket of applicableBuckets) {
            const list = bucket.byFk.get(idKey);
            if (!list) continue;
            for (const cm of list) {
              if (matchedComments.length >= MAX_COMMENTS_PER_ENTRY) break;
              matchedComments.push(cm);
            }
          }
        }

        entries.push({
          post_type: postType,
          status,
          lang,
          slug,
          title,
          summary,
          body_html: bodyHtml,
          seo_title: seoTitle,
          seo_description: seoDescription,
          canonical_url: canonicalUrl,
          focus_keyword: focusKeyword,
          robots_noindex: robotsNoindex,
          robots_nofollow: robotsNofollow,
          robots_meta_json: robotsMetaJson,
          featured_image_url: featuredImageUrl,
          old_path: oldPath,
          categories,
          tags,
          schema_type: schemaRes.schema_type,
          schema_data_json: schemaRes.schema_data_json,
          published_at: publishedAt,
          _sqliteComments: matchedComments,
          _localFeaturedImage: localFeaturedImage,
          _docDir: path.dirname(info.dbPath),
          _sourceTable: tbl.name,
        });
      }
    }

    return entries;
  } finally {
    if (db) {
      try { db.close(); } catch {}
    }
  }
}

// ============================================================================
// 4. Local Project Source Scanner
// ============================================================================

function isInNamedRoot(relPosix, rootPrefixes) {
  const lower = relPosix.toLowerCase();
  for (const prefix of rootPrefixes) {
    const lp = prefix.toLowerCase();
    if (!lp) {
      if (!lower.includes('/')) return true;
      continue;
    }
    if (lower.startsWith(`${lp}/`)) return true;
  }
  return false;
}

/**
 * Safely scans `targetDir` (max depth 5, skipping node_modules/.git/.local-data/symlinks)
 * for local Markdown/MDX posts, structured JSON exports, and SQLite databases.
 */
export function scanLocalProjectSources(targetDir, { defaultLang = 'en' } = {}) {
  const resolvedRoot = path.resolve(String(targetDir || '.'));
  const markdownFiles = [];
  const markdownDirSet = new Set();
  const jsonFiles = [];
  const sqliteFiles = [];

  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return {
      markdownDirs: [],
      markdownFiles,
      jsonFiles,
      sqliteFiles,
      totalCandidates: 0,
    };
  }

  function walk(currentDir, depth) {
    if (depth > MAX_SCAN_DEPTH) return;
    let dirents;
    try {
      dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) continue;
      const absPath = path.join(currentDir, dirent.name);
      const lowerName = dirent.name.toLowerCase();

      if (dirent.isDirectory()) {
        if (SKIPPED_DIRS.has(lowerName)) continue;
        if (!isContainedRealPath(resolvedRoot, absPath)) continue;
        walk(absPath, depth + 1);
        continue;
      }

      if (!dirent.isFile()) continue;
      if (!isContainedRealPath(resolvedRoot, absPath)) continue;

      const relPosix = toPosixRel(resolvedRoot, absPath);
      const ext = path.extname(lowerName);

      // 1. Markdown / MDX inside known content folders
      if ((ext === '.md' || ext === '.mdx') && markdownFiles.length < MAX_MD_FILES) {
        if (SKIPPED_MARKDOWN_NAMES.has(lowerName)) continue;
        if (!isInNamedRoot(relPosix, MARKDOWN_CONTENT_ROOTS)) continue;
        const st = lstatOrNull(absPath);
        if (!st || st.size <= 0 || st.size > MAX_IMPORT_TEXT_BYTES) continue;
        markdownFiles.push({
          path: absPath,
          relPath: relPosix,
          dir: path.dirname(absPath),
        });
        const relDir = path.posix.dirname(relPosix);
        if (relDir && relDir !== '.') markdownDirSet.add(relDir);
        continue;
      }

      // 2. JSON exports in data/content folders or root posts.json / articles.json
      if (ext === '.json' && jsonFiles.length < MAX_JSON_FILES) {
        if (SKIPPED_JSON_NAMES.has(lowerName)) continue;
        const inContentDir = isInNamedRoot(relPosix, JSON_CONTENT_ROOTS);
        const isRootCandidate = !relPosix.includes('/') && ROOT_JSON_CANDIDATES.has(lowerName);
        if (!inContentDir && !isRootCandidate) continue;
        const st = lstatOrNull(absPath);
        if (!st || st.size <= 0 || st.size > MAX_IMPORT_TEXT_BYTES) continue;
        try {
          const raw = fs.readFileSync(absPath, 'utf8');
          const inspected = inspectUniversalExport(raw, { filename: dirent.name, defaultLang });
          if (
            inspected.ok &&
            inspected.recordCount > 0 &&
            inspected.suggestedMapping?.title &&
            (inspected.suggestedMapping?.body || inspected.suggestedMapping?.slug)
          ) {
            jsonFiles.push({
              path: absPath,
              relPath: relPosix,
              detectedFormat: inspected.detectedFormat,
              recordCount: inspected.recordCount,
            });
          }
        } catch {
          // Ignore unreadable/malformed JSON
        }
        continue;
      }

      // 3. SQLite databases in root, prisma/, db/, data/, database/, src/db/
      if (SQLITE_EXTENSIONS.has(ext) && sqliteFiles.length < MAX_SQLITE_FILES) {
        if (!isInNamedRoot(relPosix, SQLITE_SEARCH_ROOTS)) continue;
        const info = introspectSqliteDatabase(absPath);
        if (info.ok && info.contentTables.length > 0) {
          const totalRows = info.contentTables.reduce((sum, t) => sum + (t.rowCount || 0), 0);
          sqliteFiles.push({
            path: absPath,
            relPath: relPosix,
            contentTables: info.contentTables.map((t) => ({ name: t.name, rowCount: t.rowCount, score: t.score })),
            commentTables: info.commentTables.map((t) => ({ name: t.name, rowCount: t.rowCount })),
            totalRows,
          });
        }
      }
    }
  }

  walk(resolvedRoot, 0);

  markdownFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));
  jsonFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));
  sqliteFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));

  return {
    markdownDirs: Array.from(markdownDirSet).sort(),
    markdownFiles,
    jsonFiles,
    sqliteFiles,
    totalCandidates: markdownFiles.length + jsonFiles.length + sqliteFiles.length,
  };
}

/**
 * Scans an explicit directory passed to `vyplo import <dir>` for all `.md` / `.mdx` files.
 */
function scanExplicitMarkdownDirectory(sourceDir) {
  const resolvedSource = path.resolve(sourceDir);
  const markdownFiles = [];
  const markdownDirSet = new Set();

  function walk(currentDir, depth) {
    if (depth > MAX_SCAN_DEPTH || markdownFiles.length >= MAX_MD_FILES) return;
    let dirents;
    try {
      dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of dirents) {
      if (dirent.isSymbolicLink()) continue;
      const absPath = path.join(currentDir, dirent.name);
      const lowerName = dirent.name.toLowerCase();
      if (dirent.isDirectory()) {
        if (SKIPPED_DIRS.has(lowerName)) continue;
        if (!isContainedRealPath(resolvedSource, absPath)) continue;
        walk(absPath, depth + 1);
        continue;
      }
      if (!dirent.isFile()) continue;
      if (!isContainedRealPath(resolvedSource, absPath)) continue;
      const ext = path.extname(lowerName);
      if (ext !== '.md' && ext !== '.mdx') continue;
      if (SKIPPED_MARKDOWN_NAMES.has(lowerName)) continue;
      const st = lstatOrNull(absPath);
      if (!st || st.size <= 0 || st.size > MAX_IMPORT_TEXT_BYTES) continue;
      const relPosix = toPosixRel(resolvedSource, absPath);
      markdownFiles.push({
        path: absPath,
        relPath: relPosix,
        dir: path.dirname(absPath),
      });
      const relDir = path.posix.dirname(relPosix);
      if (relDir && relDir !== '.') markdownDirSet.add(relDir);
    }
  }

  walk(resolvedSource, 0);
  markdownFiles.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return {
    markdownDirs: Array.from(markdownDirSet).sort(),
    markdownFiles,
    jsonFiles: [],
    sqliteFiles: [],
    totalCandidates: markdownFiles.length,
  };
}

// ============================================================================
// 5. Markdown / HTML Local Image Rewriting & Entry Preparation
// ============================================================================

function parseRobotsDirectiveTokens(rawVal) {
  const s = String(rawVal || '').trim().toLowerCase();
  if (!s) return [];
  return s
    .split(/[\s,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function extractRawFrontmatterRobots(rawMd) {
  const src = String(rawMd || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!src.startsWith('---\n')) return null;
  const endIdx = src.indexOf('\n---', 4);
  if (endIdx <= 0) return null;
  const fmBlock = src.slice(4, endIdx);
  let noindex = false;
  let nofollow = false;
  let noarchive = false;
  let nosnippet = false;
  let noimageindex = false;
  let foundAny = false;

  for (const line of fmBlock.split('\n')) {
    const m = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (key === 'robots' || key === 'robots_meta') {
      const tokens = parseRobotsDirectiveTokens(val);
      if (tokens.includes('none')) {
        noindex = true;
        nofollow = true;
        foundAny = true;
      }
      if (tokens.includes('noindex')) { noindex = true; foundAny = true; }
      if (tokens.includes('nofollow')) { nofollow = true; foundAny = true; }
      if (tokens.includes('noarchive')) { noarchive = true; foundAny = true; }
      if (tokens.includes('nosnippet')) { nosnippet = true; foundAny = true; }
      if (tokens.includes('noimageindex')) { noimageindex = true; foundAny = true; }
    } else if (key === 'noindex' || key === 'robots_noindex') {
      if (isTrueBool(val)) { noindex = true; foundAny = true; }
    } else if (key === 'nofollow' || key === 'robots_nofollow') {
      if (isTrueBool(val)) { nofollow = true; foundAny = true; }
    } else if (key === 'noarchive') {
      if (isTrueBool(val)) { noarchive = true; foundAny = true; }
    } else if (key === 'nosnippet') {
      if (isTrueBool(val)) { nosnippet = true; foundAny = true; }
    } else if (key === 'noimageindex' || key === 'robots_noimageindex') {
      if (isTrueBool(val)) { noimageindex = true; foundAny = true; }
    } else if (key === 'robots_follow') {
      if (val === '0' || val.toLowerCase() === 'false') { nofollow = true; foundAny = true; }
    } else if (key === 'robots_index') {
      if (val === '0' || val.toLowerCase() === 'false') { noindex = true; foundAny = true; }
    }
  }
  if (!foundAny) return null;
  const metaObj = {};
  if (noindex) metaObj.noindex = true;
  if (nofollow) metaObj.nofollow = true;
  if (noarchive) metaObj.noarchive = true;
  if (nosnippet) metaObj.nosnippet = true;
  if (noimageindex) metaObj.noimageindex = true;
  return {
    robots_noindex: noindex,
    robots_nofollow: nofollow,
    robots_noimageindex: noimageindex,
    robots_meta_json: Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : '{}',
  };
}

function mergeFallbackRobots(entry, fmRobots) {
  if (!entry || !fmRobots) return;
  if (fmRobots.robots_noindex && !entry.robots_noindex) entry.robots_noindex = true;
  if (fmRobots.robots_nofollow && !entry.robots_nofollow) entry.robots_nofollow = true;
  if (fmRobots.robots_noimageindex && !entry.robots_noimageindex) entry.robots_noimageindex = true;
  if (fmRobots.robots_meta_json && fmRobots.robots_meta_json !== '{}') {
    const existingObj =
      typeof entry.robots_meta_json === 'string' && entry.robots_meta_json.trim()
        ? safeJsonParse(entry.robots_meta_json) || {}
        : {};
    const fmObj = safeJsonParse(fmRobots.robots_meta_json) || {};
    const merged = { ...fmObj, ...existingObj };
    entry.robots_meta_json = Object.keys(merged).length > 0 ? JSON.stringify(merged) : '{}';
  }
}

function extractMarkdownFrontmatterMeta(rawMd) {
  const src = String(rawMd || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!src.startsWith('---\n')) return Object.create(null);
  const endIdx = src.indexOf('\n---', 4);
  if (endIdx <= 0) return Object.create(null);
  const afterDash = src[endIdx + 4];
  if (afterDash !== undefined && afterDash !== '\n' && afterDash !== ' ' && afterDash !== '\t') {
    return Object.create(null);
  }
  return parseYamlFrontmatter(src.slice(4, endIdx));
}

export function classifyMarkdownRelPath(relPath, rawFrontmatterMeta = null) {
  const meta = rawFrontmatterMeta && typeof rawFrontmatterMeta === 'object' ? rawFrontmatterMeta : null;
  const explicitType = String(meta?.type || meta?.post_type || '').trim().toLowerCase();
  if (explicitType === 'page' || explicitType === 'static_page') return { target: 'page' };
  if (explicitType === 'post' || explicitType === 'article' || explicitType === 'blog') return { target: 'post' };

  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const segs = norm.split('/').filter(Boolean);
  if (segs.length < 2) return { target: 'post' };

  const lowerSegs = segs.map((s) => s.toLowerCase());
  // Pattern 1: content/<folder>/... or {src,database,resources}/content/<folder>/...
  let folderIdx = -1;
  if (lowerSegs[0] === 'content' && segs.length >= 3) {
    folderIdx = 1;
  } else if (
    (lowerSegs[0] === 'src' || lowerSegs[0] === 'database' || lowerSegs[0] === 'resources') &&
    lowerSegs[1] === 'content' &&
    segs.length >= 4
  ) {
    folderIdx = 2;
  }

  if (folderIdx >= 0) {
    const folder = lowerSegs[folderIdx];
    if (MARKDOWN_PAGE_FOLDERS.has(folder)) {
      return { target: 'page', folder };
    }
    if (MARKDOWN_COLLECTION_FOLDERS.has(folder)) {
      const slugNorm = folder.replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
      if (slugNorm && !RESERVED_COLLECTION_SLUGS.has(slugNorm)) {
        const subDirs = segs.slice(folderIdx + 1, -1);
        return {
          target: 'collection',
          collectionSlug: slugNorm,
          sourceFolder: segs.slice(0, folderIdx + 1).join('/'),
          section: subDirs.join('/'),
        };
      }
    }
    return { target: 'post', folder };
  }

  // Pattern 2: top-level pages/... or legal/... or src/pages/*.md
  if (MARKDOWN_PAGE_FOLDERS.has(lowerSegs[0])) {
    return { target: 'page', folder: lowerSegs[0] };
  }
  return { target: 'post' };
}

function normalizeCollectionFieldKey(rawKey) {
  const cleaned = String(rawKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 39);
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned) || !/^[a-z][a-z0-9_]{0,39}$/.test(cleaned)) return '';
  return cleaned;
}

function humanizeCollectionLabel(raw) {
  return String(raw || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function inferCollectionFieldType(key, values) {
  const nonEmpty = values.filter((v) => v !== undefined && v !== null && String(v).trim() !== '');
  if (nonEmpty.length === 0) return 'text';
  if (nonEmpty.every((v) => Array.isArray(v)) || key === 'tags' || key === 'keywords') return 'tags';
  if (nonEmpty.every((v) => typeof v === 'boolean')) return 'boolean';
  if (
    nonEmpty.every((v) => typeof v === 'number' && Number.isFinite(v)) ||
    (nonEmpty.every((v) => /^-?\d+(?:\.\d+)?$/.test(String(v).trim())) &&
      /^(?:order|weight|position|priority|sort|rank|index|price|rating|count)$/.test(key))
  ) {
    return 'number';
  }
  if (
    nonEmpty.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) &&
    /(?:date|updated|published|created|released)/i.test(key)
  ) {
    return 'date';
  }
  if (key === 'description' || key === 'summary' || key === 'excerpt' || nonEmpty.some((v) => String(v).length > 140)) {
    return 'textarea';
  }
  if (/^(?:url|href|link|demo_url|repo_url|website)$/.test(key) && nonEmpty.every((v) => /^(?:https?:\/\/|\/)/i.test(String(v).trim()))) {
    return 'url';
  }
  return 'text';
}

function buildInferredCollectionSchema(collectionSlug, rawItems, sourceFolder = '') {
  const preset = COLLECTION_LABEL_PRESETS[collectionSlug];
  const name = preset ? preset.name : humanizeCollectionLabel(collectionSlug);
  const singularName = preset ? preset.singular : (name.endsWith('s') && name.length > 3 ? name.slice(0, -1) : name);
  const description = sourceFolder ? `Auto-imported from ${sourceFolder}/` : `Auto-imported ${name} collection`;

  const observedKeys = [];
  const keyValues = new Map();
  const hasSections = rawItems.some((it) => Boolean(it.section));

  const recordVal = (k, val) => {
    if (!keyValues.has(k)) {
      keyValues.set(k, []);
      observedKeys.push(k);
    }
    keyValues.get(k).push(val);
  };

  if (hasSections) {
    for (const it of rawItems) recordVal('section', it.section || '');
  }

  for (const it of rawItems) {
    const fm = it.frontmatter || {};
    for (const rawKey of Object.keys(fm)) {
      if (COLLECTION_RESERVED_FM_KEYS.has(rawKey.toLowerCase())) continue;
      const safeKey = normalizeCollectionFieldKey(rawKey);
      if (!safeKey || COLLECTION_RESERVED_FM_KEYS.has(safeKey) || safeKey === 'section') continue;
      const val = fm[rawKey];
      if (val && typeof val === 'object' && !Array.isArray(val)) continue;
      recordVal(safeKey, val);
    }
  }

  const fields = [];
  const seenKeys = new Set();
  for (const k of observedKeys) {
    if (fields.length >= 28 || seenKeys.has(k)) continue;
    seenKeys.add(k);
    const type = k === 'section' ? 'text' : inferCollectionFieldType(k, keyValues.get(k) || []);
    fields.push({
      key: k,
      label: humanizeCollectionLabel(k),
      type,
      required: false,
      options: [],
    });
  }
  if (!seenKeys.has('body')) {
    fields.push({ key: 'body', label: 'Content', type: 'richtext', required: false, options: [] });
  }

  const validated = validateContentTypeSchema({
    slug: collectionSlug,
    name,
    singular_name: singularName,
    description,
    fields,
    public_archive: 1,
  });
  return validated.ok ? validated.schema : null;
}

function buildCollectionItemRawData(item, fields) {
  const rawData = {};
  const fm = item.frontmatter || {};
  const fmByNorm = Object.create(null);
  for (const k of Object.keys(fm)) {
    const nk = normalizeCollectionFieldKey(k);
    if (nk) fmByNorm[nk] = fm[k];
  }
  for (const f of fields) {
    if (f.key === 'body') {
      rawData.body = item.entry.body_html || '';
    } else if (f.key === 'section') {
      rawData.section = item.section || fmByNorm.section || '';
    } else if (Object.hasOwn(fmByNorm, f.key)) {
      rawData[f.key] = fmByNorm[f.key];
    }
  }
  return rawData;
}

function importCollectionGroupsSync(
  db,
  collectionGroups,
  { dryRun = false, skipExistingSlugs = true, authorId = null, importLocalImages = true, handleLocalImageSync = null } = {}
) {
  let importedCollections = 0;
  let importedCollectionItems = 0;
  let plannedCollections = 0;
  let plannedCollectionItems = 0;
  let skipped = 0;
  const collectionsSummary = [];
  const manifestEntries = [];

  for (const [collectionSlug, group] of collectionGroups.entries()) {
    if (!group || !Array.isArray(group.items) || group.items.length === 0) continue;
    const inferredSchema = buildInferredCollectionSchema(collectionSlug, group.items, group.sourceFolder);
    if (!inferredSchema) continue;

    let typeId = null;
    let fields = inferredSchema.fields;
    let existedType = false;

    if (db) {
      const existingType = db.prepare('SELECT id, fields_json FROM content_types WHERE slug = ? LIMIT 1').get(inferredSchema.slug);
      if (existingType) {
        typeId = Number(existingType.id);
        fields = parseFieldsJson(existingType.fields_json);
        if (!fields.length) fields = inferredSchema.fields;
        existedType = true;
      }
    }

    if (!existedType) {
      plannedCollections += 1;
      if (!dryRun && db) {
        const insType = db
          .prepare(
            `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
          )
          .run(
            inferredSchema.slug,
            inferredSchema.name,
            inferredSchema.singular_name,
            inferredSchema.description,
            JSON.stringify(inferredSchema.fields),
            inferredSchema.public_archive
          );
        typeId = Number(insType.lastInsertRowid);
        importedCollections += 1;
      }
    }

    const usedSlugs = new Set();
    if (db && typeId) {
      for (const row of db.prepare('SELECT slug FROM collection_items WHERE type_id = ?').all(typeId)) {
        if (row?.slug) usedSlugs.add(String(row.slug));
      }
    }

    let groupCount = 0;
    for (const item of group.items) {
      const entry = item.entry;
      const title = cleanText(entry.title || 'Untitled', 260) || 'Untitled';
      const baseSlug = slugify(entry.slug || item.fallbackSlug || title, entry.lang || 'en').slice(0, 120) || 'item';
      const status = entry.status === 'draft' ? 'draft' : 'published';

      let finalSlug = baseSlug;
      if (usedSlugs.has(finalSlug)) {
        if (skipExistingSlugs && db && typeId) {
          const existsInDb = db.prepare('SELECT id FROM collection_items WHERE type_id = ? AND slug = ? LIMIT 1').get(typeId, finalSlug);
          if (existsInDb) {
            skipped += 1;
            continue;
          }
        }
        if (item.section) {
          const prefixed = slugify(`${item.section}-${baseSlug}`, entry.lang || 'en').slice(0, 120);
          if (prefixed && !usedSlugs.has(prefixed)) finalSlug = prefixed;
        }
        let n = 2;
        while (usedSlugs.has(finalSlug) && n < 100) {
          finalSlug = `${baseSlug}-${n++}`;
        }
      }
      usedSlugs.add(finalSlug);

      // Rewrite local images inside collection body_html
      if (importLocalImages && handleLocalImageSync && item.rawMd) {
        const bodyRefs = findLocalMarkdownBodyImageRefs(item.rawMd);
        if (bodyRefs.length > 0) {
          const rewriteMap = new Map();
          const rejectedRefs = new Set();
          for (const ref of bodyRefs) {
            if (rewriteMap.has(ref.rawRef) || rejectedRefs.has(ref.rawRef)) continue;
            const imgRes = handleLocalImageSync(ref.rawRef, item.docDir, ref.alt);
            if (imgRes?.url) rewriteMap.set(ref.rawRef, imgRes.url);
            else if (!imgRes) rejectedRefs.add(ref.rawRef);
          }
          if (!dryRun && (rewriteMap.size > 0 || rejectedRefs.size > 0)) {
            const rewrittenMd = rewriteMarkdownLocalImages(item.rawMd, rewriteMap, rejectedRefs);
            const reparsed = parseMarkdownDocument(rewrittenMd, {
              fallbackSlug: item.fallbackSlug,
              defaultLang: entry.lang || 'en',
            });
            entry.body_html = reparsed.body_html;
          }
        }
      }

      const rawData = buildCollectionItemRawData(item, fields);
      const valRes = validateCollectionItemData(fields, rawData);
      const safeData = valRes.ok ? valRes.data : { body: sanitizeHtml(entry.body_html || '') };
      const publishedAtVal = entry.published_at ? cleanText(entry.published_at, 32) : null;

      plannedCollectionItems += 1;
      groupCount += 1;

      const manifestItem = {
        title,
        post_type: `collection:${inferredSchema.slug}`,
        collection: inferredSchema.slug,
        status,
        lang: entry.lang || 'en',
        slug: finalSlug,
        new_path: `/c/${inferredSchema.slug}/${finalSlug}`,
        old_path: '',
        slugConflict: false,
        hasSeo: false,
        contentId: null,
      };

      if (!dryRun && db && typeId) {
        try {
          const ins = db
            .prepare(
              `INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END), datetime('now'), datetime('now'))`
            )
            .run(typeId, finalSlug, title, status, JSON.stringify(safeData), authorId || null, publishedAtVal, status);
          manifestItem.contentId = Number(ins.lastInsertRowid);
          importedCollectionItems += 1;
        } catch {
          skipped += 1;
          continue;
        }
      }
      manifestEntries.push(manifestItem);
    }

    if (groupCount > 0) {
      collectionsSummary.push({ slug: inferredSchema.slug, name: inferredSchema.name, count: groupCount });
    }
  }

  return {
    importedCollections,
    importedCollectionItems,
    plannedCollections,
    plannedCollectionItems,
    collectionsSummary,
    skipped,
    manifestEntries,
  };
}

async function importCollectionGroupsAsync(
  ctx,
  collectionGroups,
  { dryRun = false, authorId = null } = {}
) {
  let importedCollections = 0;
  let importedCollectionItems = 0;
  let plannedCollections = 0;
  let plannedCollectionItems = 0;
  let skipped = 0;
  const collectionsSummary = [];
  const manifestEntries = [];

  for (const [collectionSlug, group] of collectionGroups.entries()) {
    if (!group || !Array.isArray(group.items) || group.items.length === 0) continue;
    const inferredSchema = buildInferredCollectionSchema(collectionSlug, group.items, group.sourceFolder);
    if (!inferredSchema) continue;

    let typeId = null;
    let fields = inferredSchema.fields;
    const existingType = await ctx.db.first('SELECT id, fields_json FROM content_types WHERE slug = ? LIMIT 1', [inferredSchema.slug]);
    if (existingType) {
      typeId = Number(existingType.id);
      fields = parseFieldsJson(existingType.fields_json);
      if (!fields.length) fields = inferredSchema.fields;
    } else {
      plannedCollections += 1;
      if (!dryRun) {
        const insType = await ctx.db.run(
          `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
          [
            inferredSchema.slug,
            inferredSchema.name,
            inferredSchema.singular_name,
            inferredSchema.description,
            JSON.stringify(inferredSchema.fields),
            inferredSchema.public_archive,
          ]
        );
        typeId = Number(insType.lastRowId);
        importedCollections += 1;
      }
    }

    const usedSlugs = new Set();
    if (typeId) {
      const rows = await ctx.db.all('SELECT slug FROM collection_items WHERE type_id = ?', [typeId]);
      for (const row of rows || []) {
        if (row?.slug) usedSlugs.add(String(row.slug));
      }
    }

    let groupCount = 0;
    for (const item of group.items) {
      const entry = item.entry;
      const title = cleanText(entry.title || 'Untitled', 260) || 'Untitled';
      const baseSlug = slugify(entry.slug || item.fallbackSlug || title, entry.lang || 'en').slice(0, 120) || 'item';
      const status = entry.status === 'draft' ? 'draft' : 'published';

      let finalSlug = baseSlug;
      if (usedSlugs.has(finalSlug)) {
        if (typeId) {
          const existsInDb = await ctx.db.first('SELECT id FROM collection_items WHERE type_id = ? AND slug = ? LIMIT 1', [typeId, finalSlug]);
          if (existsInDb) {
            skipped += 1;
            continue;
          }
        }
        if (item.section) {
          const prefixed = slugify(`${item.section}-${baseSlug}`, entry.lang || 'en').slice(0, 120);
          if (prefixed && !usedSlugs.has(prefixed)) finalSlug = prefixed;
        }
        let n = 2;
        while (usedSlugs.has(finalSlug) && n < 100) finalSlug = `${baseSlug}-${n++}`;
      }
      usedSlugs.add(finalSlug);

      const rawData = buildCollectionItemRawData(item, fields);
      const valRes = validateCollectionItemData(fields, rawData);
      const safeData = valRes.ok ? valRes.data : { body: sanitizeHtml(entry.body_html || '') };
      const publishedAtVal = entry.published_at ? cleanText(entry.published_at, 32) : null;

      plannedCollectionItems += 1;
      groupCount += 1;

      const manifestItem = {
        title,
        post_type: `collection:${inferredSchema.slug}`,
        collection: inferredSchema.slug,
        status,
        lang: entry.lang || 'en',
        slug: finalSlug,
        new_path: `/c/${inferredSchema.slug}/${finalSlug}`,
        old_path: '',
        slugConflict: false,
        hasSeo: false,
        contentId: null,
      };

      if (!dryRun && typeId) {
        try {
          const ins = await ctx.db.run(
            `INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END), datetime('now'), datetime('now'))`,
            [typeId, finalSlug, title, status, JSON.stringify(safeData), authorId || null, publishedAtVal, status]
          );
          manifestItem.contentId = Number(ins.lastRowId);
          importedCollectionItems += 1;
        } catch {
          skipped += 1;
          continue;
        }
      }
      manifestEntries.push(manifestItem);
    }

    if (groupCount > 0) {
      collectionsSummary.push({ slug: inferredSchema.slug, name: inferredSchema.name, count: groupCount });
    }
  }

  return {
    importedCollections,
    importedCollectionItems,
    plannedCollections,
    plannedCollectionItems,
    collectionsSummary,
    skipped,
    manifestEntries,
  };
}

function extractRawFrontmatterLocalImage(rawMd) {
  const src = String(rawMd || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!src.startsWith('---\n')) return '';
  const endIdx = src.indexOf('\n---', 4);
  if (endIdx <= 0) return '';
  const fmBlock = src.slice(4, endIdx);
  for (const line of fmBlock.split('\n')) {
    const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (!FRONTMATTER_IMAGE_KEYS.includes(key)) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (isLocalImageRef(val)) return val;
  }
  return '';
}

function findLocalMarkdownBodyImageRefs(rawMd) {
  const refs = [];
  const src = String(rawMd || '');
  // Match ![alt](url) or ![alt](url "title")
  const mdRe = /!\[([^\]]{0,200})\]\(([^)\s]{1,500})(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  let m;
  while ((m = mdRe.exec(src)) !== null) {
    if (isLocalImageRef(m[2])) {
      refs.push({ kind: 'md', rawRef: m[2], alt: m[1] });
    }
  }
  // Match <img ... src="...">
  const imgRefs = extractLocalHtmlImgRefs(src);
  for (const ir of imgRefs) {
    refs.push({ kind: 'html', rawRef: ir.rawRef, alt: ir.alt });
  }
  return refs;
}

function extractLocalHtmlImgRefs(html) {
  const src = String(html || '');
  const lower = src.toLowerCase();
  const results = [];
  let cursor = 0;

  while (cursor < src.length && results.length < 100) {
    const start = lower.indexOf('<img', cursor);
    if (start === -1) break;
    const after = lower[start + 4];
    if (after !== '>' && after !== ' ' && after !== '\t' && after !== '\r' && after !== '\n' && after !== '/') {
      cursor = start + 4;
      continue;
    }
    let gt = -1;
    let inQuote = null;
    for (let j = start + 4; j < src.length; j += 1) {
      const ch = src[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }
    if (gt === -1) break;
    cursor = gt + 1;

    const tagAttrs = src.slice(start + 4, gt);
    const srcMatch = tagAttrs.match(/(?:^|\s)src\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i);
    if (!srcMatch) continue;
    const rawRef = (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '').trim();
    if (!isLocalImageRef(rawRef)) continue;
    const altMatch = tagAttrs.match(/(?:^|\s)alt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const alt = (altMatch?.[1] ?? altMatch?.[2] ?? '').trim();
    results.push({ rawRef, alt, fullStart: start, fullEnd: gt + 1 });
  }
  return results;
}

function rewriteMarkdownLocalImages(rawMd, refUrlMap, rejectedRefs = null) {
  const hasMapped = Boolean(refUrlMap && refUrlMap.size > 0);
  const hasRejected = Boolean(rejectedRefs && rejectedRefs.size > 0);
  if (!hasMapped && !hasRejected) return rawMd;
  let out = String(rawMd || '').replace(
    /!\[([^\]]{0,200})\]\(([^)\s]{1,500})(?:\s+(?:"[^"]*"|'[^']*'))?\)/g,
    (full, alt, rawUrl) => {
      const mapped = refUrlMap ? refUrlMap.get(rawUrl) : undefined;
      if (mapped) return `![${alt}](${mapped})`;
      if (rejectedRefs && rejectedRefs.has(rawUrl)) return '';
      return full;
    }
  );

  // Also rewrite or strip raw <img src="..."> tags inside MDX
  const htmlImgs = extractLocalHtmlImgRefs(out);
  if (htmlImgs.length > 0) {
    const parts = [];
    let cursor = 0;
    for (const img of htmlImgs) {
      const mapped = refUrlMap ? refUrlMap.get(img.rawRef) : undefined;
      if (mapped) {
        parts.push(out.slice(cursor, img.fullStart));
        const safeAlt = String(img.alt || '').replace(/[\[\]()\r\n]/g, ' ').trim();
        parts.push(`![${safeAlt}](${mapped})`);
        cursor = img.fullEnd;
      } else if (rejectedRefs && rejectedRefs.has(img.rawRef)) {
        parts.push(out.slice(cursor, img.fullStart));
        cursor = img.fullEnd;
      }
    }
    if (parts.length > 0) {
      parts.push(out.slice(cursor));
      out = parts.join('');
    }
  }
  return out;
}

function rewriteHtmlLocalImages(html, refUrlMap, rejectedRefs = null) {
  const hasMapped = Boolean(refUrlMap && refUrlMap.size > 0);
  const hasRejected = Boolean(rejectedRefs && rejectedRefs.size > 0);
  if (!html || (!hasMapped && !hasRejected)) return html;
  const imgs = extractLocalHtmlImgRefs(html);
  if (!imgs.length) return html;
  const parts = [];
  let cursor = 0;
  for (const img of imgs) {
    const mapped = refUrlMap ? refUrlMap.get(img.rawRef) : undefined;
    if (mapped) {
      parts.push(html.slice(cursor, img.fullStart));
      const fullTag = html.slice(img.fullStart, img.fullEnd);
      const updatedTag = fullTag.replace(
        /(\bsrc\s*=\s*)(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i,
        (match, prefix) => `${prefix}"${escapeHtml(mapped)}"`
      );
      parts.push(updatedTag);
      cursor = img.fullEnd;
    } else if (rejectedRefs && rejectedRefs.has(img.rawRef)) {
      parts.push(html.slice(cursor, img.fullStart));
      cursor = img.fullEnd;
    }
  }
  if (!parts.length) return html;
  parts.push(html.slice(cursor));
  return parts.join('');
}

function deriveMarkdownFallbackSlug(filePath) {
  const baseNoExt = path.basename(filePath).replace(/\.(?:md|mdx|markdown)$/i, '');
  if (baseNoExt.toLowerCase() === 'index') {
    return path.basename(path.dirname(filePath)) || 'index';
  }
  // Strip optional Jekyll/Hugo YYYY-MM-DD- date prefix if followed by Unicode letter or digit
  const strippedDate = baseNoExt.replace(/^\d{4}-\d{2}-\d{2}-(?=\p{L}|\p{N})/u, '');
  return strippedDate || baseNoExt;
}

function extractRawJsonLocalFeaturedRefs(rawText) {
  const parsed = safeJsonParse(rawText);
  if (!parsed || typeof parsed !== 'object') return [];
  const arr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.posts)
      ? parsed.posts
      : Array.isArray(parsed.articles)
        ? parsed.articles
        : Array.isArray(parsed.items)
          ? parsed.items
          : Array.isArray(parsed.docs)
            ? parsed.docs
            : Array.isArray(parsed.data)
              ? parsed.data
              : Array.isArray(parsed.entries)
                ? parsed.entries
                : [parsed];
  const bySlug = new Map();
  const byTitle = new Map();
  const list = arr.map((rec) => {
    if (!rec || typeof rec !== 'object') return '';
    const src = rec.attributes && typeof rec.attributes === 'object' ? rec.attributes : rec;
    let foundRef = '';
    for (const key of [
      'featured_image',
      'featuredImage',
      'featured_image_url',
      'cover_image',
      'coverImage',
      'cover',
      'hero_image',
      'heroImage',
      'image',
      'thumbnail',
    ]) {
      const val = src[key];
      if (typeof val === 'string' && isLocalImageRef(val)) {
        foundRef = val;
        break;
      }
      if (val && typeof val === 'object' && typeof val.url === 'string' && isLocalImageRef(val.url)) {
        foundRef = val.url;
        break;
      }
    }
    if (foundRef) {
      const slugVal = cleanText(src.slug || rec.slug || '', 200).toLowerCase();
      const titleVal = cleanText(src.title || rec.title || '', 260).toLowerCase();
      if (slugVal && !bySlug.has(slugVal)) bySlug.set(slugVal, foundRef);
      if (titleVal && !byTitle.has(titleVal)) byTitle.set(titleVal, foundRef);
    }
    return foundRef;
  });
  list.bySlug = bySlug;
  list.byTitle = byTitle;
  return list;
}

function lookupJsonLocalFeaturedRef(refsList, entry, index) {
  if (!refsList) return '';
  const slugKey = cleanText(entry?.slug || '', 200).toLowerCase();
  if (slugKey && refsList.bySlug && refsList.bySlug.has(slugKey)) {
    return refsList.bySlug.get(slugKey) || '';
  }
  const titleKey = cleanText(entry?.title || '', 260).toLowerCase();
  if (titleKey && refsList.byTitle && refsList.byTitle.has(titleKey)) {
    return refsList.byTitle.get(titleKey) || '';
  }
  return Array.isArray(refsList) ? (refsList[index] || '') : '';
}

// ============================================================================
// 6. Import Local Project Sources (Async via ctx + Sync for connectProject)
// ============================================================================

function computeNormalizedEntrySlug(entry, safeDefaultLang) {
  const lang = ADMIN_LANGS.includes(entry?.lang) ? entry.lang : safeDefaultLang;
  let baseSlug = slugify(entry?.slug || entry?.title, lang).slice(0, 140) || '';
  if (baseSlug && RESERVED_LANG_SLUGS.has(baseSlug.toLowerCase())) {
    baseSlug = `${baseSlug}-entry`;
  }
  return { lang, baseSlug, key: baseSlug ? `${lang}:${baseSlug}` : '' };
}

/**
 * Imports discovered local Markdown/MDX, JSON, and SQLite sources into Vyplo (`ctx.db` + `ctx.storage`),
 * importing local raster images, preserving exact slugs, SEO meta, JSON-LD schemas, 301 redirects,
 * and persisting SQLite comments linked to created `content_id`s.
 */
export async function importLocalSourcesIntoVyplo(
  ctx,
  targetDir,
  {
    sources = null,
    defaultLang = 'en',
    dryRun = false,
    createRedirects = true,
    downloadMedia = false,
    importLocalImages = true,
    authorId = null,
    pkgRoot = DEFAULT_PKG_ROOT,
  } = {}
) {
  void pkgRoot;
  const resolvedRoot = path.resolve(String(targetDir || '.'));
  const safeDefaultLang = ADMIN_LANGS.includes(String(defaultLang || '').toLowerCase())
    ? String(defaultLang).toLowerCase()
    : 'en';
  const discovered = sources || scanLocalProjectSources(resolvedRoot, { defaultLang: safeDefaultLang });

  const localImageCache = new Map();
  const dryCheckedImages = new Set();
  let localImagesImported = 0;
  let localImagesPlanned = 0;
  const allEntries = [];
  const collectionGroups = new Map();
  const priorContentBySlugKey = new Map();
  const priorCollectionSlugs = new Set();

  const handleLocalImageAsync = async (rawRef, docDir, alt) => {
    if (!importLocalImages || !isLocalImageRef(rawRef)) return null;
    if (dryRun) {
      const v = resolveAndValidateLocalImage(resolvedRoot, rawRef, docDir);
      if (!v) return null;
      if (!dryCheckedImages.has(v.realPath)) {
        dryCheckedImages.add(v.realPath);
        localImagesPlanned += 1;
      }
      return { ok: true, dryRun: true, realPath: v.realPath };
    }
    const res = await importLocalImageIntoVyplo(ctx, resolvedRoot, rawRef, {
      docDir,
      alt,
      folder: 'imported/local',
      cache: localImageCache,
      authorId,
    });
    if (res && !res.cached) {
      localImagesImported += 1;
      localImagesPlanned += 1;
    }
    return res;
  };

  // 1. Markdown / MDX files
  for (const mf of discovered.markdownFiles || []) {
    if (allEntries.length >= MAX_MD_FILES) break;
    if (!isContainedRealPath(resolvedRoot, mf.path)) continue;
    let rawMd = '';
    try {
      rawMd = fs.readFileSync(mf.path, 'utf8');
    } catch {
      continue;
    }
    if (!rawMd.trim()) continue;

    const docDir = path.dirname(mf.path);
    const rawLocalFeatured = extractRawFrontmatterLocalImage(rawMd);
    const fmRobots = extractRawFrontmatterRobots(rawMd);
    const bodyRefs = findLocalMarkdownBodyImageRefs(rawMd);
    const rewriteMap = new Map();
    const rejectedRefs = new Set();

    if (importLocalImages) {
      for (const ref of bodyRefs) {
        if (rewriteMap.has(ref.rawRef) || rejectedRefs.has(ref.rawRef)) continue;
        const imgRes = await handleLocalImageAsync(ref.rawRef, docDir, ref.alt);
        if (imgRes?.url) rewriteMap.set(ref.rawRef, imgRes.url);
        else if (!imgRes) rejectedRefs.add(ref.rawRef);
      }
    }

    const rewrittenMd = rewriteMarkdownLocalImages(rawMd, rewriteMap, rejectedRefs);
    const fallbackSlug = deriveMarkdownFallbackSlug(mf.path);
    const fmMeta = extractMarkdownFrontmatterMeta(rawMd);
    const classification = classifyMarkdownRelPath(mf.relPath || '', fmMeta);
    const entry = parseMarkdownDocument(rewrittenMd, {
      fallbackSlug,
      defaultLang: safeDefaultLang,
    });
    mergeFallbackRobots(entry, fmRobots);

    if (importLocalImages && rawLocalFeatured && !entry.featured_image_url) {
      const featRes = await handleLocalImageAsync(rawLocalFeatured, docDir, entry.title);
      if (featRes?.id) {
        entry._localFeaturedMediaId = featRes.id;
        entry._localFeaturedMediaUrl = featRes.url;
      }
    }

    // Rewrite or strip any local <img src> remaining in body_html
    if (importLocalImages) {
      const htmlRefs = extractLocalHtmlImgRefs(entry.body_html);
      if (htmlRefs.length > 0) {
        const htmlMap = new Map();
        const htmlRejected = new Set();
        for (const hr of htmlRefs) {
          if (htmlMap.has(hr.rawRef) || htmlRejected.has(hr.rawRef)) continue;
          const imgRes = await handleLocalImageAsync(hr.rawRef, docDir, hr.alt || entry.title);
          if (imgRes?.url) htmlMap.set(hr.rawRef, imgRes.url);
          else if (!imgRes) htmlRejected.add(hr.rawRef);
        }
        entry.body_html = rewriteHtmlLocalImages(entry.body_html, htmlMap, htmlRejected);
      }
    }

    if (classification.target === 'collection' && classification.collectionSlug) {
      if (!collectionGroups.has(classification.collectionSlug)) {
        collectionGroups.set(classification.collectionSlug, {
          sourceFolder: classification.sourceFolder || '',
          items: [],
        });
      }
      collectionGroups.get(classification.collectionSlug).items.push({
        entry,
        frontmatter: fmMeta,
        section: classification.section || '',
        fallbackSlug,
        docDir,
        rawMd,
      });
      const collSlugNorm = computeNormalizedEntrySlug(entry, safeDefaultLang).baseSlug;
      if (collSlugNorm) priorCollectionSlugs.add(collSlugNorm);
      continue;
    }

    if (classification.target === 'page') {
      entry.post_type = 'page';
    }
    const mdSlugKey = computeNormalizedEntrySlug(entry, safeDefaultLang).key;
    if (mdSlugKey && !priorContentBySlugKey.has(mdSlugKey)) {
      priorContentBySlugKey.set(mdSlugKey, entry);
    }
    allEntries.push(entry);
  }

  // 2. JSON files
  for (const jf of discovered.jsonFiles || []) {
    if (allEntries.length >= MAX_MD_FILES) break;
    if (!isContainedRealPath(resolvedRoot, jf.path)) continue;
    let rawJson = '';
    try {
      rawJson = fs.readFileSync(jf.path, 'utf8');
    } catch {
      continue;
    }
    const parsed = parseUniversalExport(rawJson, {
      filename: path.basename(jf.path),
      defaultLang: safeDefaultLang,
    });
    if (!parsed.ok || !Array.isArray(parsed.entries)) continue;

    const docDir = path.dirname(jf.path);
    const localFeaturedRefs = extractRawJsonLocalFeaturedRefs(rawJson);

    for (let i = 0; i < parsed.entries.length && allEntries.length < MAX_MD_FILES; i += 1) {
      const entry = parsed.entries[i];
      const rawFeat = lookupJsonLocalFeaturedRef(localFeaturedRefs, entry, i);
      if (importLocalImages && rawFeat && !entry.featured_image_url) {
        const featRes = await handleLocalImageAsync(rawFeat, docDir, entry.title);
        if (featRes?.id) {
          entry._localFeaturedMediaId = featRes.id;
          entry._localFeaturedMediaUrl = featRes.url;
        }
      }
      if (importLocalImages) {
        const htmlRefs = extractLocalHtmlImgRefs(entry.body_html);
        if (htmlRefs.length > 0) {
          const htmlMap = new Map();
          const htmlRejected = new Set();
          for (const hr of htmlRefs) {
            if (htmlMap.has(hr.rawRef) || htmlRejected.has(hr.rawRef)) continue;
            const imgRes = await handleLocalImageAsync(hr.rawRef, docDir, hr.alt || entry.title);
            if (imgRes?.url) htmlMap.set(hr.rawRef, imgRes.url);
            else if (!imgRes) htmlRejected.add(hr.rawRef);
          }
          entry.body_html = rewriteHtmlLocalImages(entry.body_html, htmlMap, htmlRejected);
        }
      }
      const jsonSlugKey = computeNormalizedEntrySlug(entry, safeDefaultLang).key;
      if (jsonSlugKey && !priorContentBySlugKey.has(jsonSlugKey)) {
        priorContentBySlugKey.set(jsonSlugKey, entry);
      }
      allEntries.push(entry);
    }
  }

  // 3. SQLite databases (skip rows already mirrored from Markdown/JSON with the same slug)
  for (const sf of discovered.sqliteFiles || []) {
    if (allEntries.length >= MAX_MD_FILES) break;
    if (!isContainedRealPath(resolvedRoot, sf.path)) continue;
    const sqliteEntries = extractEntriesFromSqlite(sf.path, {
      defaultLang: safeDefaultLang,
      limit: MAX_MD_FILES - allEntries.length,
    });
    const docDir = path.dirname(sf.path);
    for (const entry of sqliteEntries) {
      const { lang: entryLang, baseSlug, key } = computeNormalizedEntrySlug(entry, safeDefaultLang);
      const strippedSlug = baseSlug ? baseSlug.replace(/^\d{4}-\d{2}-\d{2}-(?=\p{L}|\p{N})/u, '') : '';
      const strippedKey = strippedSlug ? `${entryLang}:${strippedSlug}` : '';
      const matchedKey = key && priorContentBySlugKey.has(key) ? key : strippedKey && priorContentBySlugKey.has(strippedKey) ? strippedKey : '';
      if (matchedKey) {
        if (Array.isArray(entry._sqliteComments) && entry._sqliteComments.length > 0) {
          const winner = priorContentBySlugKey.get(matchedKey);
          if (!Array.isArray(winner._sqliteComments) || winner._sqliteComments.length === 0) {
            winner._sqliteComments = entry._sqliteComments;
          }
        }
        continue;
      }
      if ((baseSlug && priorCollectionSlugs.has(baseSlug)) || (strippedSlug && priorCollectionSlugs.has(strippedSlug))) {
        continue;
      }
      if (importLocalImages && entry._localFeaturedImage && !entry.featured_image_url) {
        const featRes = await handleLocalImageAsync(entry._localFeaturedImage, docDir, entry.title);
        if (featRes?.id) {
          entry._localFeaturedMediaId = featRes.id;
          entry._localFeaturedMediaUrl = featRes.url;
        }
      }
      if (importLocalImages) {
        const htmlRefs = extractLocalHtmlImgRefs(entry.body_html);
        if (htmlRefs.length > 0) {
          const htmlMap = new Map();
          const htmlRejected = new Set();
          for (const hr of htmlRefs) {
            if (htmlMap.has(hr.rawRef) || htmlRejected.has(hr.rawRef)) continue;
            const imgRes = await handleLocalImageAsync(hr.rawRef, docDir, hr.alt || entry.title);
            if (imgRes?.url) htmlMap.set(hr.rawRef, imgRes.url);
            else if (!imgRes) htmlRejected.add(hr.rawRef);
          }
          entry.body_html = rewriteHtmlLocalImages(entry.body_html, htmlMap, htmlRejected);
        }
      }
      allEntries.push(entry);
    }
  }

  const entryBySourceId = new Map();
  for (let i = 0; i < allEntries.length; i += 1) {
    const entry = allEntries[i];
    if (!entry || typeof entry !== 'object') continue;
    const sid = entry._sourceId !== undefined && entry._sourceId !== null ? entry._sourceId : `local:${i}`;
    entry._sourceId = sid;
    if (!entryBySourceId.has(sid)) entryBySourceId.set(sid, entry);
  }

  const res = await importNormalizedEntries(ctx, {
    entries: allEntries,
    authorId,
    defaultLang: safeDefaultLang,
    dryRun,
    createRedirects,
    downloadMedia,
    sourceName: 'local',
  });

  let importedComments = 0;
  let commentsPlanned = 0;

  // Wire local featured_media_id, enriched manifest fields, and SQLite comments strictly via sourceId
  // so published-first reordering inside importNormalizedEntries never misaligns manifest entries.
  for (const mItem of res.manifest || []) {
    if (!mItem) continue;
    const entry = mItem.sourceId !== undefined ? entryBySourceId.get(mItem.sourceId) : null;
    if (entry && dryRun && Array.isArray(entry._sqliteComments)) {
      commentsPlanned += entry._sqliteComments.length;
    }

    // Ensure complete SEO/path manifest fields for `vyplo verify`
    if (mItem.new_path === undefined) mItem.new_path = `/${mItem.lang}/${mItem.slug}`;
    if (mItem.old_path === undefined) mItem.old_path = mItem.redirectFrom || '';
    if (entry) {
      if (mItem.seo_title === undefined) mItem.seo_title = cleanText(entry.seo_title || '', 260);
      if (mItem.seo_description === undefined) mItem.seo_description = cleanText(entry.seo_description || '', 320);
      if (mItem.canonical_url === undefined) mItem.canonical_url = cleanCanonicalUrl(entry.canonical_url || '');
      const entryNoindex = Boolean(isTrueBool(entry.robots_noindex) || entry.robots_index === 0);
      if (mItem.robots_index === undefined) mItem.robots_index = entryNoindex ? 0 : 1;
      if (mItem.expects_noindex === undefined) mItem.expects_noindex = entryNoindex;
    }

    if (dryRun || !entry) continue;
    const cid = mItem.contentId;
    if (!cid) continue;

    if (entry._localFeaturedMediaId) {
      try {
        await ctx.db.run('UPDATE content SET featured_media_id = ? WHERE id = ?', [entry._localFeaturedMediaId, cid]);
        await ctx.db.run('UPDATE media SET uploaded_to_id = ? WHERE id = ? AND uploaded_to_id IS NULL', [
          cid,
          entry._localFeaturedMediaId,
        ]);
      } catch {}
      mItem.featuredImageUrl = entry._localFeaturedMediaUrl || mItem.featuredImageUrl;
      mItem.featuredMediaId = entry._localFeaturedMediaId;
    }

    if (Array.isArray(entry._sqliteComments) && entry._sqliteComments.length > 0) {
      for (const rawCm of entry._sqliteComments) {
        const cm = SANITIZED_COMMENTS.has(rawCm) ? rawCm : sanitizeCommentForInsert(rawCm);
        if (!cm) continue;
        await ctx.db.run(
          `INSERT INTO comments (content_id, author_name, author_email, author_url, body, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
          [cid, cm.author_name, cm.author_email, cm.author_url, cm.body, cm.status, cm.created_at]
        );
        importedComments += 1;
      }
    }
  }

  const collRes =
    collectionGroups.size > 0
      ? await importCollectionGroupsAsync(ctx, collectionGroups, { dryRun, authorId })
      : {
          importedCollections: 0,
          importedCollectionItems: 0,
          plannedCollections: 0,
          plannedCollectionItems: 0,
          collectionsSummary: [],
          skipped: 0,
          manifestEntries: [],
        };

  return {
    ok: true,
    dryRun: Boolean(dryRun),
    importedPosts: res.importedPosts,
    importedPages: res.importedPages,
    plannedPosts: res.posts,
    plannedPages: res.pages,
    importedCollections: collRes.importedCollections,
    importedCollectionItems: collRes.importedCollectionItems,
    plannedCollections: collRes.plannedCollections,
    plannedCollectionItems: collRes.plannedCollectionItems,
    collectionsSummary: collRes.collectionsSummary,
    importedComments,
    commentsPlanned,
    importedCategories: res.importedCategories,
    importedTags: res.importedTags,
    localImagesImported,
    localImagesPlanned,
    mediaDownloaded: res.mediaDownloaded,
    mediaFailed: res.mediaFailed,
    seoPreserved: res.seoPreserved,
    schemasPreserved: res.schemasPreserved,
    redirectsPlanned: res.redirectsPlanned,
    redirectsCreated: res.redirectsCreated,
    slugConflicts: res.slugConflicts,
    skipped: res.skipped + collRes.skipped,
    manifest: [...res.manifest, ...collRes.manifestEntries],
    sources: discovered,
  };
}

/**
 * Synchronous helper for `ensureImportedTerm` inside `importLocalSourcesSync`.
 */
const LOCAL_TERM_ACRONYMS = new Set([
  'seo', 'ai', 'ui', 'ux', 'api', 'cms', 'css', 'html', 'js', 'ts', 'sql', 'mcp',
  'saas', 'b2b', 'b2c', 'faq', 'diy', 'url', 'pdf', 'cta', 'ctr', 'roi', 'rpm', 'cpc', 'cpm',
]);

function prettifyLocalSlugTermName(raw) {
  const clean = cleanText(raw, 100);
  if (!clean) return '';
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(clean)) return clean;
  if (!clean.includes('-') && !clean.includes('_') && !LOCAL_TERM_ACRONYMS.has(clean)) {
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }
  return clean
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (LOCAL_TERM_ACRONYMS.has(part) ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

function ensureImportedTermSync(db, taxonomy, rawName, targetLang, termCache) {
  const name = taxonomy === 'category' ? prettifyLocalSlugTermName(rawName) : cleanText(rawName, 100);
  if (!name) return null;
  const safeSlug = slugify(rawName || name, targetLang).slice(0, 80) || 'term';
  const cacheKey = `${taxonomy}:${safeSlug}`;
  if (termCache.has(cacheKey)) {
    return { id: termCache.get(cacheKey), created: false };
  }
  const existing = db
    .prepare(
      `SELECT t.id FROM terms t JOIN term_translations tt ON tt.term_id = t.id
       WHERE t.taxonomy = ? AND tt.slug = ? LIMIT 1`
    )
    .get(taxonomy, safeSlug);
  if (existing) {
    termCache.set(cacheKey, Number(existing.id));
    return { id: Number(existing.id), created: false };
  }
  const ins = db.prepare('INSERT INTO terms (taxonomy) VALUES (?)').run(taxonomy);
  const termId = Number(ins.lastInsertRowid);
  for (const l of ADMIN_LANGS) {
    let candidate = safeSlug;
    let suffix = 2;
    while (db.prepare('SELECT id FROM term_translations WHERE lang = ? AND slug = ?').get(l, candidate)) {
      candidate = `${safeSlug}-${suffix++}`;
      if (suffix > 50) {
        candidate = `${safeSlug}-${Date.now()}`;
        break;
      }
    }
    db.prepare('INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)').run(
      termId,
      l,
      candidate,
      name,
      ''
    );
  }
  termCache.set(cacheKey, termId);
  return { id: termId, created: true };
}

function extractBraceBlock(src, openBraceIdx, maxLen = 3000) {
  if (openBraceIdx < 0 || src[openBraceIdx] !== '{') return '';
  const limit = Math.min(src.length, openBraceIdx + maxLen);
  let depth = 0;
  let quote = '';
  for (let i = openBraceIdx; i < limit; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      if (nl < 0 || nl >= limit) break;
      i = nl;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0 || end + 1 >= limit) break;
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(openBraceIdx + 1, i);
    }
  }
  return src.slice(openBraceIdx + 1, limit);
}

/**
 * Synchronous local content importer used by synchronous `connectProject(targetDir, opts)`
 * so existing synchronous callers keep 100% backwards compatibility while writing to
 * `.local-data/main.sqlite` + `storage/` (and writing 0 files/dirs on `dryRun: true`).
 */
function detectProjectSitePrefill(targetDir) {
  const out = { siteName: '', tagline: '', email: '', username: '', display_name: '' };
  if (!targetDir) return out;
  const root = path.resolve(String(targetDir));
  const readSafe = (rel) => {
    try {
      const abs = path.join(root, ...rel.split('/'));
      if (!fs.existsSync(abs) || fs.lstatSync(abs).isSymbolicLink()) return '';
      if (!isContainedRealPath(root, abs)) return '';
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > 512 * 1024) return '';
      return fs.readFileSync(abs, 'utf8');
    } catch {
      return '';
    }
  };

  // 1. Check common frontend site config modules (src/lib/site.*, src/config/site.*, src/data/site.*, Angular src/app/*, Nuxt 3/4 utils/lib)
  for (const rel of [
    'src/lib/site.ts',
    'src/lib/site.js',
    'src/config/site.ts',
    'src/config/site.js',
    'src/data/site.ts',
    'src/data/site.js',
    'src/app/lib/site.ts',
    'src/app/lib/site.js',
    'src/app/config/site.ts',
    'src/app/config/site.js',
    'src/app/data/site.ts',
    'src/app/data/site.js',
    'shared/utils/site.ts',
    'shared/utils/site.js',
    'app/utils/site.ts',
    'app/utils/site.js',
    'utils/site.ts',
    'utils/site.js',
    'app/lib/site.ts',
    'app/lib/site.js',
  ]) {
    const src = readSafe(rel);
    if (!src) continue;
    const nameM =
      src.match(/\bname\s*:\s*(?:"([^"\r\n]{1,120})"|'([^'\r\n]{1,120})')/) ||
      src.match(/\bsiteName\s*:\s*(?:"([^"\r\n]{1,120})"|'([^'\r\n]{1,120})')/);
    if (nameM && !out.siteName) out.siteName = (nameM[1] || nameM[2] || '').trim();
    const tagM = src.match(/\btagline\s*:\s*(?:\r?\n[ \t]*)?(?:"([^"\r\n]{1,240})"|'([^'\r\n]{1,240})')/);
    const descM = src.match(/\bdescription\s*:\s*(?:\r?\n[ \t]*)?(?:"([^"\r\n]{1,240})"|'([^'\r\n]{1,240})')/);
    if (!out.tagline) out.tagline = (tagM?.[1] || tagM?.[2] || descM?.[1] || descM?.[2] || '').trim();
    const emailM = src.match(/\b(?:email|contactEmail|supportEmail)\s*:\s*(?:"([^"\r\n@]+@[^"\r\n]+)"|'([^'\r\n@]+@[^'\r\n]+)')/i);
    if (emailM && !out.email) out.email = (emailM[1] || emailM[2] || '').trim();
    const dirM = src.match(/\b(?:director|author|founder)\s*:\s*(?:"([^"\r\n]{2,80})"|'([^'\r\n]{2,80})')/i);
    if (dirM && !out.display_name) {
      out.display_name = (dirM[1] || dirM[2] || '').split(',')[0].trim();
    }
    break;
  }

  // 2. Check Next.js App Router layout.tsx (`export const metadata = { title, description }`) as fallback
  if (!out.siteName || !out.tagline) {
    for (const rel of ['src/app/layout.tsx', 'app/layout.tsx', 'src/app/layout.jsx', 'app/layout.jsx']) {
      const layoutSrc = readSafe(rel);
      if (!layoutSrc) continue;
      const metaBlockMatch = layoutSrc.match(/export\s+const\s+metadata(?:\s*:\s*Metadata)?\s*=\s*\{([\s\S]{1,3000}?)\n\};/);
      if (metaBlockMatch) {
        const mb = metaBlockMatch[1];
        if (!out.siteName) {
          const appNameM = mb.match(/\b(?:applicationName|siteName)\s*:\s*(?:"([^"\r\n]{1,120})"|'([^'\r\n]{1,120})')/);
          const defTitleM = mb.match(/\bdefault\s*:\s*(?:"([^"\r\n]{1,160})"|'([^'\r\n]{1,160})')/);
          const plainTitleM = mb.match(/\btitle\s*:\s*(?:"([^"\r\n]{1,160})"|'([^'\r\n]{1,160})')/);
          const rawTitle = (appNameM?.[1] || appNameM?.[2] || defTitleM?.[1] || defTitleM?.[2] || plainTitleM?.[1] || plainTitleM?.[2] || '').trim();
          const cleanTitle = rawTitle.split(/\s+(?:—|–|\||·|-)\s+/)[0].trim();
          if (cleanTitle && cleanTitle.length <= 80) out.siteName = cleanTitle;
        }
        if (!out.tagline) {
          const descM = mb.match(/\bdescription\s*:\s*(?:\r?\n\s*)?(?:"([^"\r\n]{1,240})"|'([^'\r\n]{1,240})')/);
          if (descM) out.tagline = (descM[1] || descM[2] || '').trim();
        }
      }
      break;
    }
  }

  // 2b. Check Nuxt 3/4 config (`nuxt.config.ts` / `.mjs` / `.js` / `.cjs`) for `app.head` or `runtimeConfig.public`
  if (!out.siteName || !out.tagline) {
    for (const rel of ['nuxt.config.ts', 'nuxt.config.mjs', 'nuxt.config.js', 'nuxt.config.cjs']) {
      const nuxtSrc = readSafe(rel);
      if (!nuxtSrc) continue;

      const headMatch = nuxtSrc.match(/\bhead\s*:\s*\{/);
      if (headMatch) {
        const headBlock = extractBraceBlock(nuxtSrc, headMatch.index + headMatch[0].length - 1, 2500);
        if (!out.siteName) {
          const titleM = headBlock.match(/\btitle\s*:\s*(?:"([^"\r\n]{1,160})"|'([^'\r\n]{1,160})')/);
          const rawTitle = (titleM?.[1] || titleM?.[2] || '').trim();
          const cleanTitle = rawTitle.split(/\s+(?:—|–|\||·|-)\s+/)[0].trim();
          if (cleanTitle && cleanTitle.length <= 80) out.siteName = cleanTitle;
        }
        if (!out.tagline) {
          const descMetaM =
            headBlock.match(
              /\bname\s*:\s*["']description["']\s*,\s*content\s*:\s*(?:"([^"\r\n]{1,240})"|'([^'\r\n]{1,240})')/i
            ) ||
            headBlock.match(
              /\bcontent\s*:\s*(?:"([^"\r\n]{1,240})"|'([^'\r\n]{1,240})')\s*,\s*name\s*:\s*["']description["']/i
            );
          if (descMetaM) out.tagline = (descMetaM[1] || descMetaM[2] || '').trim();
        }
      }

      if (!out.siteName || !out.tagline) {
        const pubMatch = nuxtSrc.match(/\bpublic\s*:\s*\{/);
        if (pubMatch) {
          const pubBlock = extractBraceBlock(nuxtSrc, pubMatch.index + pubMatch[0].length - 1, 2500);
          if (!out.siteName) {
            const pubNameM = pubBlock.match(
              /\b(?:siteName|siteTitle|title|name)\s*:\s*(?:"([^"\r\n]{1,160})"|'([^'\r\n]{1,160})')/
            );
            const rawTitle = (pubNameM?.[1] || pubNameM?.[2] || '').trim();
            const cleanTitle = rawTitle.split(/\s+(?:—|–|\||·|-)\s+/)[0].trim();
            if (cleanTitle && cleanTitle.length <= 80) out.siteName = cleanTitle;
          }
          if (!out.tagline) {
            const pubDescM = pubBlock.match(
              /\b(?:siteDescription|tagline|description)\s*:\s*(?:"([^"\r\n]{1,240})"|'([^'\r\n]{1,240})')/
            );
            if (pubDescM) out.tagline = (pubDescM[1] || pubDescM[2] || '').trim();
          }
        }
      }

      if (!out.siteName || !out.tagline) {
        const siteMatch = nuxtSrc.match(/\bsite\s*:\s*\{/);
        if (siteMatch) {
          const siteBlock = extractBraceBlock(nuxtSrc, siteMatch.index + siteMatch[0].length - 1, 1500);
          if (!out.siteName) {
            const siteNameM = siteBlock.match(/\b(?:name|title)\s*:\s*(?:"([^"\r\n]{1,160})"|'([^'\r\n]{1,160})')/);
            const rawTitle = (siteNameM?.[1] || siteNameM?.[2] || '').trim();
            const cleanTitle = rawTitle.split(/\s+(?:—|–|\||·|-)\s+/)[0].trim();
            if (cleanTitle && cleanTitle.length <= 80) out.siteName = cleanTitle;
          }
          if (!out.tagline) {
            const siteDescM = siteBlock.match(
              /\b(?:description|tagline)\s*:\s*(?:"([^"\r\n]{1,240})"|'([^'\r\n]{1,240})')/
            );
            if (siteDescM) out.tagline = (siteDescM[1] || siteDescM[2] || '').trim();
          }
        }
      }
      break;
    }
  }

  // 2c. Check Laravel config (`config/site.php`, `.env` APP_NAME, `config/app.php`)
  if (!out.siteName || !out.tagline || !out.email) {
    const extractPhpArrayStr = (src, keyPattern) => {
      const direct = src.match(
        new RegExp(`['"]${keyPattern}['"]\\s*=>\\s*(?:'([^'\\r\\n]{1,240})'|"([^"\\r\\n]{1,240})")`, 'i')
      );
      if (direct) return (direct[1] || direct[2] || '').trim();
      const envDef = src.match(
        new RegExp(
          `['"]${keyPattern}['"]\\s*=>\\s*env\\s*\\(\\s*['"][A-Z0-9_]{1,64}['"]\\s*,\\s*(?:'([^'\\r\\n]{1,240})'|"([^"\\r\\n]{1,240})")\\s*\\)`,
          'i'
        )
      );
      return envDef ? (envDef[1] || envDef[2] || '').trim() : '';
    };

    const sitePhp = readSafe('config/site.php');
    if (sitePhp) {
      if (!out.siteName) {
        const nameVal = extractPhpArrayStr(sitePhp, '(?:name|site_name|title)');
        if (nameVal) out.siteName = nameVal.slice(0, 120);
      }
      if (!out.tagline) {
        const tagVal = extractPhpArrayStr(sitePhp, 'tagline') || extractPhpArrayStr(sitePhp, 'description');
        if (tagVal) out.tagline = tagVal.slice(0, 240);
      }
      if (!out.email) {
        const emailVal = extractPhpArrayStr(sitePhp, '(?:email|contact_email|support_email)');
        if (emailVal && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
          out.email = emailVal.slice(0, 120);
        }
      }
      if (!out.display_name) {
        const authorVal = extractPhpArrayStr(sitePhp, '(?:director|author|founder)');
        if (authorVal) out.display_name = authorVal.split(',')[0].trim().slice(0, 80);
      }
    }

    if (!out.siteName) {
      const envRaw = readSafe('.env');
      if (envRaw) {
        const appNameM = envRaw.match(
          /^\s*APP_NAME\s*=\s*(?:"([^"\r\n]{1,120})"|'([^'\r\n]{1,120})'|([^\r\n#]{1,120}))/m
        );
        const candidate = (appNameM?.[1] || appNameM?.[2] || appNameM?.[3] || '').trim();
        if (candidate && candidate.toLowerCase() !== 'laravel') {
          out.siteName = candidate.slice(0, 120);
        }
      }
    }

    if (!out.siteName) {
      const appPhp = readSafe('config/app.php');
      if (appPhp) {
        const candidate = extractPhpArrayStr(appPhp, 'name');
        if (candidate && candidate.toLowerCase() !== 'laravel') {
          out.siteName = candidate.slice(0, 120);
        }
      }
    }
  }

  // 3. Check index.html / public/index.html / src/index.html for <meta property="og:site_name">, <title>, <meta name="description">
  const idxHtml = readSafe('index.html') || readSafe('public/index.html') || readSafe('src/index.html');
  if (idxHtml) {
    if (!out.siteName) {
      const ogName = idxHtml.match(/<meta\b[^>]*property\s*=\s*["']og:site_name["'][^>]*content\s*=\s*["']([^"']{1,120})["']/i);
      if (ogName) out.siteName = ogName[1].trim();
    }
    if (!out.siteName) {
      const titleM = idxHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
      if (titleM) {
        const rawT = stripHtmlToText(titleM[1]).trim();
        const splitT = rawT.split(/\s+(?:—|–|\||·|-)\s+/)[0].trim();
        if (splitT && splitT.length <= 80) out.siteName = splitT;
      }
    }
    if (!out.tagline) {
      const descMeta = idxHtml.match(/<meta\b[^>]*name\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']{1,240})["']/i);
      if (descMeta) out.tagline = descMeta[1].trim();
    }
    if (!out.email) {
      const mailM = idxHtml.match(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
      if (mailM) out.email = mailM[1].trim();
    }
  }

  // 4. Fallback to package.json (name, description, author)
  const pkgRaw = readSafe('package.json');
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw);
      if (!out.siteName && typeof pkg.name === 'string' && pkg.name.trim()) {
        out.siteName = pkg.name
          .trim()
          .replace(/(?:-website|-web|-app|-frontend|-site|-nuxt|-sveltekit|-svelte|-angular|-laravel)$/i, '')
          .replace(/[-_]+/g, ' ')
          .replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
          .slice(0, 120);
      }
      if (!out.tagline && typeof pkg.description === 'string') {
        out.tagline = pkg.description.trim().slice(0, 240);
      }
      const authorStr = typeof pkg.author === 'string' ? pkg.author : (pkg.author?.name || '');
      const authorEmail = typeof pkg.author === 'object' ? (pkg.author?.email || '') : '';
      if (!out.display_name && authorStr) {
        out.display_name = authorStr.replace(/<[^>]+>/g, '').trim().slice(0, 80);
      }
      if (!out.email && authorEmail) {
        out.email = String(authorEmail).trim().slice(0, 120);
      } else if (!out.email && typeof pkg.author === 'string') {
        const em = pkg.author.match(/<([^>\s]+@[^>\s]+)>/);
        if (em) out.email = em[1].trim().slice(0, 120);
      }
    } catch {}
  }

  if (!out.display_name && out.siteName) {
    out.display_name = `${out.siteName} Team`.slice(0, 80);
  }
  if (!out.username && (out.display_name || out.siteName)) {
    const base = (out.display_name || out.siteName)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    if (base.length >= 3) out.username = base;
  }
  return out;
}

function readProjectRobotsTxtSafe(targetDir) {
  if (!targetDir) return '';
  const resolvedRoot = path.resolve(String(targetDir));
  for (const rel of ['robots.txt', 'public/robots.txt', 'static/robots.txt']) {
    const abs = path.join(resolvedRoot, ...rel.split('/'));
    if (!isContainedRealPath(resolvedRoot, abs)) continue;
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile() || st.size <= 0 || st.size > 32 * 1024) continue;
    try {
      const txt = fs.readFileSync(abs, 'utf8').replace(/\0/g, '').trim();
      if (txt) return txt.slice(0, 16000);
    } catch {}
  }
  return '';
}

function seedImportedSeoGlobalSync(db, { targetDir = '', siteUrl = '' } = {}) {
  try {
    const seoRow = db.prepare("SELECT value_json FROM settings WHERE key = 'seo_global'").get();
    const seo = seoRow?.value_json ? JSON.parse(seoRow.value_json) : {};
    if (!seo || typeof seo !== 'object' || Array.isArray(seo)) return;
    const existingRobots = typeof seo.robots_txt === 'string' ? seo.robots_txt : '';
    const isStockRobots = !existingRobots || existingRobots.includes('https://vyplo.app/sitemap.xml');
    if (!isStockRobots) return;

    const projectRobots = readProjectRobotsTxtSafe(targetDir);
    let nextRobots = projectRobots;
    if (!nextRobots) {
      let cleanBase = '';
      try {
        const u = new URL(String(siteUrl || '').trim());
        if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.toLowerCase() !== 'vyplo.app') {
          cleanBase = u.origin;
        }
      } catch {}
      const sitemapLine = cleanBase ? `${cleanBase}/sitemap.xml` : '/sitemap.xml';
      nextRobots = `User-agent: *\nAllow: /\nSitemap: ${sitemapLine}`;
    }
    seo.robots_txt = nextRobots;
    db.prepare(
      "INSERT INTO settings (key, value_json, updated_at) VALUES ('seo_global', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')"
    ).run(JSON.stringify(seo));
  } catch {}
}

function seedInitialSiteConfigSync(
  db,
  { defaultLang = 'en', siteMode = '', frontendUrl = '', postUrlPattern = '', targetDir = '' } = {}
) {
  try {
    const cfgRow = db.prepare("SELECT value_json FROM settings WHERE key = 'site_config'").get();
    if (!cfgRow?.value_json) return;
    const cfg = JSON.parse(cfgRow.value_json);
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return;
    if (defaultLang && ADMIN_LANGS.includes(defaultLang)) {
      cfg.default_lang = defaultLang;
      cfg.primary_author_lang = defaultLang;
      cfg.languages = [defaultLang];
    }
    const cleanMode = String(siteMode || '').trim().toLowerCase();
    if (['fullstack', 'static_host', 'headless'].includes(cleanMode)) {
      cfg.site_mode = cleanMode;
      if (cleanMode === 'headless' && Array.isArray(cfg.languages) && cfg.languages.length <= 1) {
        cfg.url_mode = 'root';
      }
    }
    if (typeof frontendUrl === 'string' && /^https?:\/\//i.test(frontendUrl.trim())) {
      cfg.frontend_url = frontendUrl.trim().replace(/\/+$/, '');
    }
    if (typeof postUrlPattern === 'string' && /^\/[a-zA-Z0-9/_\-{}]+$/.test(postUrlPattern.trim()) && !postUrlPattern.includes('..')) {
      cfg.post_url_pattern = postUrlPattern.trim();
    }
    const prefill = targetDir ? detectProjectSitePrefill(targetDir) : null;
    if (prefill?.siteName && (!cfg.site_name || cfg.site_name === 'Vyplo')) {
      cfg.site_name = prefill.siteName.slice(0, 120);
    }
    if (prefill?.tagline && (!cfg.tagline || cfg.tagline === 'The Zero-Dependency Edge & AI-Native CMS')) {
      cfg.tagline = prefill.tagline.slice(0, 240);
    }
    db.prepare("UPDATE settings SET value_json = ?, updated_at = datetime('now') WHERE key = 'site_config'").run(
      JSON.stringify(cfg)
    );
    seedImportedSeoGlobalSync(db, { targetDir, siteUrl: cfg.frontend_url || '' });
    if (prefill && (prefill.username || prefill.email || prefill.display_name)) {
      db.prepare(
        "INSERT OR IGNORE INTO settings (key, value_json, updated_at) VALUES ('setup_prefill', ?, datetime('now'))"
      ).run(
        JSON.stringify({
          username: prefill.username || '',
          email: prefill.email || '',
          display_name: prefill.display_name || '',
        })
      );
    }
  } catch {}
}

export function importLocalSourcesSync(
  targetDir,
  {
    sources = null,
    staticBlog = null,
    defaultLang = 'en',
    siteMode = '',
    frontendUrl = '',
    postUrlPattern = '',
    dryRun = false,
    createRedirects = true,
    importLocalImages = true,
    skipExistingSlugs = false,
    authorId = null,
    pkgRoot = DEFAULT_PKG_ROOT,
    dataDir = '',
    storageDir = '',
  } = {}
) {
  const resolvedRoot = path.resolve(String(targetDir || '.'));
  const resolvedPkgRoot = pkgRoot ? path.resolve(pkgRoot) : DEFAULT_PKG_ROOT;
  const resolvedDataDir = dataDir ? path.resolve(dataDir) : path.join(resolvedRoot, '.local-data');
  const resolvedStorageDir = storageDir ? path.resolve(storageDir) : path.join(resolvedRoot, 'storage');
  const safeDefaultLang = ADMIN_LANGS.includes(String(defaultLang || '').toLowerCase())
    ? String(defaultLang).toLowerCase()
    : 'en';
  const discovered = sources || scanLocalProjectSources(resolvedRoot, { defaultLang: safeDefaultLang });

  const dbFilePath = path.join(resolvedDataDir, 'main.sqlite');
  let db = null;
  const localImageCache = new Map();
  const dryCheckedImages = new Set();
  let localImagesImported = 0;
  let localImagesPlanned = 0;

  try {
    if (dryRun) {
      // Strictly 0 disk writes: only open existing DB read-only if present
      if (fs.existsSync(dbFilePath) && isSqliteFileMagic(dbFilePath)) {
        db = openSqliteReadOnlyNoMutate(dbFilePath);
      }
    } else {
      fs.mkdirSync(resolvedDataDir, { recursive: true });
      fs.mkdirSync(resolvedStorageDir, { recursive: true });
      const DatabaseSync = getDatabaseSync();
      db = new DatabaseSync(dbFilePath);
      const hasSettings = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'").get();
      if (!hasSettings) {
        const migrationPath = path.join(resolvedPkgRoot, 'migrations', '0001_core.sql');
        if (fs.existsSync(migrationPath)) {
          db.exec(fs.readFileSync(migrationPath, 'utf8'));
        }
      }
      migrateNodeDatabase(db);
      if (!hasSettings) {
        seedInitialSiteConfigSync(db, { defaultLang: safeDefaultLang, siteMode, frontendUrl, postUrlPattern, targetDir: resolvedRoot });
      }
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    }

    const handleLocalImageSync = (rawRef, docDir, alt) => {
      if (!importLocalImages || !isLocalImageRef(rawRef)) return null;
      if (dryRun) {
        const v = resolveAndValidateLocalImage(resolvedRoot, rawRef, docDir);
        if (!v) return null;
        if (!dryCheckedImages.has(v.realPath)) {
          dryCheckedImages.add(v.realPath);
          localImagesPlanned += 1;
        }
        return { ok: true, dryRun: true, realPath: v.realPath };
      }
      const res = importLocalImageSync(db, resolvedStorageDir, resolvedRoot, rawRef, {
        docDir,
        alt,
        folder: 'imported/local',
        cache: localImageCache,
        authorId,
      });
      if (res && !res.cached) {
        localImagesImported += 1;
        localImagesPlanned += 1;
      }
      return res;
    };

    // Phase 1: Pure read-only parse of all sources (deferring local media writes until after skipExistingSlugs check)
    const allEntries = [];
    const collectionGroups = new Map();
    const priorContentBySlugKey = new Map();
    const priorCollectionSlugs = new Set();

    // 1. Markdown / MDX
    for (const mf of discovered.markdownFiles || []) {
      if (allEntries.length >= MAX_MD_FILES) break;
      if (!isContainedRealPath(resolvedRoot, mf.path)) continue;
      let rawMd = '';
      try {
        rawMd = fs.readFileSync(mf.path, 'utf8');
      } catch {
        continue;
      }
      if (!rawMd.trim()) continue;

      const docDir = path.dirname(mf.path);
      const fallbackSlug = deriveMarkdownFallbackSlug(mf.path);
      const fmMeta = extractMarkdownFrontmatterMeta(rawMd);
      const classification = classifyMarkdownRelPath(mf.relPath || '', fmMeta);
      const entry = parseMarkdownDocument(rawMd, {
        fallbackSlug,
        defaultLang: safeDefaultLang,
      });
      mergeFallbackRobots(entry, extractRawFrontmatterRobots(rawMd));
      entry._rawMd = rawMd;
      entry._docDir = docDir;
      entry._fallbackSlug = fallbackSlug;
      entry._rawLocalFeatured = extractRawFrontmatterLocalImage(rawMd);

      if (classification.target === 'collection' && classification.collectionSlug) {
        if (!collectionGroups.has(classification.collectionSlug)) {
          collectionGroups.set(classification.collectionSlug, {
            sourceFolder: classification.sourceFolder || '',
            items: [],
          });
        }
        collectionGroups.get(classification.collectionSlug).items.push({
          entry,
          frontmatter: fmMeta,
          section: classification.section || '',
          fallbackSlug,
          docDir,
          rawMd,
        });
        const collSlugNorm = computeNormalizedEntrySlug(entry, safeDefaultLang).baseSlug;
        if (collSlugNorm) priorCollectionSlugs.add(collSlugNorm);
        continue;
      }

      if (classification.target === 'page') {
        entry.post_type = 'page';
      }
      const mdSlugKey = computeNormalizedEntrySlug(entry, safeDefaultLang).key;
      if (mdSlugKey && !priorContentBySlugKey.has(mdSlugKey)) {
        priorContentBySlugKey.set(mdSlugKey, entry);
      }
      allEntries.push(entry);
    }

    // 2. JSON
    for (const jf of discovered.jsonFiles || []) {
      if (allEntries.length >= MAX_MD_FILES) break;
      if (!isContainedRealPath(resolvedRoot, jf.path)) continue;
      let rawJson = '';
      try {
        rawJson = fs.readFileSync(jf.path, 'utf8');
      } catch {
        continue;
      }
      const parsed = parseUniversalExport(rawJson, {
        filename: path.basename(jf.path),
        defaultLang: safeDefaultLang,
      });
      if (!parsed.ok || !Array.isArray(parsed.entries)) continue;
      const docDir = path.dirname(jf.path);
      const localFeaturedRefs = extractRawJsonLocalFeaturedRefs(rawJson);
      for (let i = 0; i < parsed.entries.length && allEntries.length < MAX_MD_FILES; i += 1) {
        const entry = parsed.entries[i];
        entry._docDir = docDir;
        entry._rawLocalFeatured = lookupJsonLocalFeaturedRef(localFeaturedRefs, entry, i);
        const jsonSlugKey = computeNormalizedEntrySlug(entry, safeDefaultLang).key;
        if (jsonSlugKey && !priorContentBySlugKey.has(jsonSlugKey)) {
          priorContentBySlugKey.set(jsonSlugKey, entry);
        }
        allEntries.push(entry);
      }
    }

    // 3. SQLite (skip rows already mirrored from Markdown/JSON with the same slug)
    for (const sf of discovered.sqliteFiles || []) {
      if (allEntries.length >= MAX_MD_FILES) break;
      if (!isContainedRealPath(resolvedRoot, sf.path)) continue;
      const sqliteEntries = extractEntriesFromSqlite(sf.path, {
        defaultLang: safeDefaultLang,
        limit: MAX_MD_FILES - allEntries.length,
      });
      for (const entry of sqliteEntries) {
        const { lang: entryLang, baseSlug, key } = computeNormalizedEntrySlug(entry, safeDefaultLang);
        const strippedSlug = baseSlug ? baseSlug.replace(/^\d{4}-\d{2}-\d{2}-(?=\p{L}|\p{N})/u, '') : '';
        const strippedKey = strippedSlug ? `${entryLang}:${strippedSlug}` : '';
        const matchedKey = key && priorContentBySlugKey.has(key) ? key : strippedKey && priorContentBySlugKey.has(strippedKey) ? strippedKey : '';
        if (matchedKey) {
          if (Array.isArray(entry._sqliteComments) && entry._sqliteComments.length > 0) {
            const winner = priorContentBySlugKey.get(matchedKey);
            if (!Array.isArray(winner._sqliteComments) || winner._sqliteComments.length === 0) {
              winner._sqliteComments = entry._sqliteComments;
            }
          }
          continue;
        }
        if ((baseSlug && priorCollectionSlugs.has(baseSlug)) || (strippedSlug && priorCollectionSlugs.has(strippedSlug))) {
          continue;
        }
        allEntries.push(entry);
      }
    }

    // 4. Static HTML Blog Articles (`blog/<slug>/index.html`, `articles/<slug>/index.html`, etc.)
    const staticBlogSlugsMap = {};
    if (staticBlog && staticBlog.detected && Array.isArray(staticBlog.articles)) {
      for (const art of staticBlog.articles) {
        if (allEntries.length >= MAX_MD_FILES) break;
        if (!isContainedRealPath(resolvedRoot, art.absPath)) continue;
        let rawHtml = '';
        try {
          rawHtml = fs.readFileSync(art.absPath, 'utf8');
        } catch {
          continue;
        }
        if (!rawHtml.trim()) continue;
        const entry = parseStaticHtmlArticle(rawHtml, {
          slug: art.slug,
          blogPrefix: staticBlog.blogDir || 'blog',
          defaultLang: safeDefaultLang,
          fallbackCategory: art.categoryHint || '',
        });
        entry._docDir = path.dirname(art.absPath);
        entry._staticBlogRelPath = art.relPath;
        allEntries.push(entry);
      }
    }

    // Load reserved admin_login_path if DB is open
    const reservedPaths = [];
    if (db) {
      try {
        const cfgRow = db.prepare("SELECT value_json FROM settings WHERE key = 'site_config'").get();
        if (cfgRow?.value_json) {
          const cfg = JSON.parse(cfgRow.value_json);
          if (cfg && typeof cfg.admin_login_path === 'string' && cfg.admin_login_path.startsWith('/')) {
            reservedPaths.push(cfg.admin_login_path);
          }
        }
      } catch {}
    }

    let importedPosts = 0;
    let importedPages = 0;
    let plannedPosts = 0;
    let plannedPages = 0;
    let importedComments = 0;
    let commentsPlanned = 0;
    let importedCategories = 0;
    let importedTags = 0;
    let seoPreserved = 0;
    let schemasPreserved = 0;
    let redirectsPlanned = 0;
    let redirectsCreated = 0;
    let skipped = 0;
    const slugConflicts = [];
    const manifest = [];
    const usedSlugs = new Set();
    const termCache = new Map();
    const touchedTermIds = new Set();

    const hasSlugInDb = (lang, slug) => {
      if (!db) return false;
      try {
        return Boolean(db.prepare('SELECT id FROM content_translations WHERE lang = ? AND slug = ?').get(lang, slug));
      } catch {
        return false;
      }
    };

    for (const item of allEntries) {
      if (!item || typeof item !== 'object') {
        skipped += 1;
        continue;
      }
      const lang = ADMIN_LANGS.includes(item.lang) ? item.lang : safeDefaultLang;
      let baseSlug = slugify(item.slug || item.title, lang).slice(0, 140) || `import-${Date.now()}`;
      if (RESERVED_LANG_SLUGS.has(baseSlug.toLowerCase())) {
        baseSlug = `${baseSlug}-entry`;
      }

      // Idempotent re-run guard: skip entries whose (lang, baseSlug) already exists in DB
      // (while genuine in-batch collisions in `usedSlugs` still disambiguate to `-2`).
      if (skipExistingSlugs && !usedSlugs.has(`${lang}:${baseSlug}`) && hasSlugInDb(lang, baseSlug)) {
        skipped += 1;
        continue;
      }

      let finalSlug = baseSlug;
      let suffix = 1;
      let hadConflict = false;
      while (usedSlugs.has(`${lang}:${finalSlug}`) || hasSlugInDb(lang, finalSlug)) {
        hadConflict = true;
        suffix += 1;
        finalSlug = `${baseSlug}-${suffix}`;
        if (suffix > 50) {
          finalSlug = `${baseSlug}-${Date.now()}`;
          break;
        }
      }
      usedSlugs.add(`${lang}:${finalSlug}`);

      // Resolve/import local raster images and strip any rejected hostile/invalid local image refs
      const docDir = item._docDir || resolvedRoot;
      if (importLocalImages) {
        if (typeof item._rawMd === 'string') {
          const bodyRefs = findLocalMarkdownBodyImageRefs(item._rawMd);
          if (bodyRefs.length > 0) {
            const rewriteMap = new Map();
            const rejectedRefs = new Set();
            for (const ref of bodyRefs) {
              if (rewriteMap.has(ref.rawRef) || rejectedRefs.has(ref.rawRef)) continue;
              const imgRes = handleLocalImageSync(ref.rawRef, docDir, ref.alt);
              if (imgRes?.url) rewriteMap.set(ref.rawRef, imgRes.url);
              else if (!imgRes) rejectedRefs.add(ref.rawRef);
            }
            const rewrittenMd = rewriteMarkdownLocalImages(item._rawMd, rewriteMap, rejectedRefs);
            if (rewrittenMd !== item._rawMd) {
              const reparsed = parseMarkdownDocument(rewrittenMd, {
                fallbackSlug: item._fallbackSlug || baseSlug,
                defaultLang: safeDefaultLang,
              });
              item.body_html = reparsed.body_html;
            }
          }
        }

        const rawLocalFeat = item._rawLocalFeatured || item._localFeaturedImage || '';
        if (rawLocalFeat && !item.featured_image_url) {
          const featRes = handleLocalImageSync(rawLocalFeat, docDir, item.title);
          if (featRes?.id) {
            item._localFeaturedMediaId = featRes.id;
            item._localFeaturedMediaUrl = featRes.url;
          }
        }

        const htmlRefs = extractLocalHtmlImgRefs(item.body_html);
        if (htmlRefs.length > 0) {
          const htmlMap = new Map();
          const htmlRejected = new Set();
          for (const hr of htmlRefs) {
            if (htmlMap.has(hr.rawRef) || htmlRejected.has(hr.rawRef)) continue;
            const imgRes = handleLocalImageSync(hr.rawRef, docDir, hr.alt || item.title);
            if (imgRes?.url) htmlMap.set(hr.rawRef, imgRes.url);
            else if (!imgRes) htmlRejected.add(hr.rawRef);
          }
          item.body_html = rewriteHtmlLocalImages(item.body_html, htmlMap, htmlRejected);
        }
      }

      const postType = item.post_type === 'page' ? 'page' : 'post';
      const status = ['published', 'draft', 'scheduled'].includes(item.status) ? item.status : 'draft';
      const title = cleanText(item.title || 'Untitled', 260) || 'Untitled';
      const summary = cleanText(item.summary || '', 500);
      const bodyHtml = sanitizeHtml(item.body_html || '');
      const bodyText = stripHtmlToText(bodyHtml);

      if (postType === 'page') plannedPages += 1;
      else plannedPosts += 1;

      if (hadConflict) {
        slugConflicts.push({ originalSlug: baseSlug, resolvedSlug: finalSlug, lang, title });
      }

      const seoTitle = cleanText(item.seo_title || '', 260);
      const seoDescription = cleanText(item.seo_description || '', 320);
      const focusKeyword = cleanText(item.focus_keyword || '', 120);
      const canonicalUrl = cleanCanonicalUrl(item.canonical_url || '');

      const rmObj = {};
      if (typeof item.robots_meta_json === 'string' && item.robots_meta_json.trim()) {
        const parsedRm = safeJsonParse(item.robots_meta_json);
        if (parsedRm && typeof parsedRm === 'object' && !Array.isArray(parsedRm)) {
          Object.assign(rmObj, parsedRm);
        }
      } else if (item.robots_meta && typeof item.robots_meta === 'object' && !Array.isArray(item.robots_meta)) {
        Object.assign(rmObj, stripForbiddenKeysDeep(item.robots_meta, 0) || {});
      }
      const robotsNoindex = Boolean(
        isTrueBool(item.robots_noindex) ||
          item.robots_index === 0 ||
          item.robots_index === '0' ||
          rmObj.noindex === true
      );
      const robotsNofollow = Boolean(
        isTrueBool(item.robots_nofollow) ||
          item.robots_follow === 0 ||
          item.robots_follow === '0' ||
          rmObj.nofollow === true
      );
      const robotsNoimageindex = Boolean(
        isTrueBool(item.robots_noimageindex) ||
          item.robots_noimageindex === 1 ||
          rmObj.noimageindex === true
      );
      const robotsIndexInt = robotsNoindex ? 0 : 1;
      const robotsFollowInt = robotsNofollow ? 0 : 1;
      const robotsNoimageindexInt = robotsNoimageindex ? 1 : 0;
      if (robotsNoindex) rmObj.noindex = true;
      if (robotsNofollow) rmObj.nofollow = true;
      if (robotsNoimageindex) rmObj.noimageindex = true;
      const robotsMetaJson = Object.keys(rmObj).length > 0 ? JSON.stringify(rmObj) : '{}';

      let schemaType = 'Article';
      let schemaDataJson = '{}';
      let hasPreservedSchema = false;
      const rawSchemaInput = item.schema_data_json ?? item.schema_data ?? item.custom_json ?? item.schema ?? null;
      if (
        item.schema_type &&
        VALID_SCHEMA_TYPES.includes(item.schema_type) &&
        item.schema_type !== 'Custom' &&
        item.schema_type !== 'Article' &&
        item.schema_type !== 'BlogPosting'
      ) {
        const parsedObj = typeof rawSchemaInput === 'string' ? safeJsonParse(rawSchemaInput) || {} : rawSchemaInput || {};
        const norm = normalizeSchemaPayload(item.schema_type, parsedObj);
        schemaType = norm.schema_type;
        schemaDataJson = norm.schema_data_json;
        hasPreservedSchema = true;
      } else if (item.schema_type === 'Custom' || (rawSchemaInput && item.schema_type !== 'Article' && item.schema_type !== 'BlogPosting')) {
        const normRes = normalizeImportedSchemaLocal(rawSchemaInput, item.schema_type || '');
        if (normRes.schema_type) {
          schemaType = normRes.schema_type;
          schemaDataJson = normRes.schema_data_json;
          hasPreservedSchema = normRes.hasSchema;
        }
      } else if (item.schema_type && VALID_SCHEMA_TYPES.includes(item.schema_type)) {
        const norm = normalizeSchemaPayload(item.schema_type, rawSchemaInput || {});
        schemaType = norm.schema_type;
        schemaDataJson = norm.schema_data_json;
      }

      const hasSeo = Boolean(
        seoTitle ||
          seoDescription ||
          focusKeyword ||
          canonicalUrl ||
          robotsNoindex ||
          robotsNofollow ||
          robotsNoimageindex ||
          Object.keys(rmObj).length > 0
      );
      if (hasSeo) seoPreserved += 1;
      if (hasPreservedSchema) schemasPreserved += 1;

      const categories = normalizeTermList(item.categories);
      const tags = normalizeTermList(item.tags);

      const targetPath = `/${lang}/${finalSlug}`;
      const oldPath = normalizeOldPath(item.old_path || '');
      let plannedRedirect = null;
      if (createRedirects && status === 'published' && oldPath && oldPath !== targetPath) {
        const rule = validateRedirectRule({
          from_path: oldPath,
          to_path: targetPath,
          status_code: 301,
          group_name: 'migration',
          reservedPaths,
        });
        if (rule.ok && rule.match_type === 'exact') {
          plannedRedirect = { from_path: rule.from_path, to_path: rule.to_path };
          redirectsPlanned += 1;
        }
      }

      const manifestItem = {
        title,
        post_type: postType,
        status,
        lang,
        slug: finalSlug,
        new_path: targetPath,
        old_path: plannedRedirect ? plannedRedirect.from_path : '',
        slugConflict: hadConflict,
        hasSeo,
        seo_title: seoTitle,
        seo_description: seoDescription,
        canonical_url: canonicalUrl,
        robots_index: robotsIndexInt,
        expects_noindex: robotsNoindex,
        hasSchema: hasPreservedSchema,
        schemaType: hasPreservedSchema ? schemaType : '',
        featuredImageUrl: item._localFeaturedMediaUrl || item.featured_image_url || '',
        ...(item._localFeaturedMediaId ? { featuredMediaId: item._localFeaturedMediaId } : {}),
        redirectFrom: plannedRedirect ? plannedRedirect.from_path : '',
        redirectTo: plannedRedirect ? plannedRedirect.to_path : '',
        categories,
        tags,
        contentId: null,
      };

      if (dryRun) {
        if (Array.isArray(item._sqliteComments)) commentsPlanned += item._sqliteComments.length;
        manifest.push(manifestItem);
        continue;
      }

      try {
        const publishedAtVal = item.published_at ? cleanText(item.published_at, 32) : null;
        const featuredMediaId = item._localFeaturedMediaId || null;
        const ins = db
          .prepare(
            `INSERT INTO content (post_type, status, author_id, featured_media_id, published_at, robots_meta_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, COALESCE(?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END), ?, datetime('now'), datetime('now'))`
          )
          .run(postType, status, authorId || null, featuredMediaId, publishedAtVal, status, robotsMetaJson);
        const cid = Number(ins.lastInsertRowid);

        if (featuredMediaId) {
          try {
            db.prepare('UPDATE media SET uploaded_to_id = ? WHERE id = ? AND uploaded_to_id IS NULL').run(cid, featuredMediaId);
          } catch {}
        }

        db.prepare(
          `INSERT INTO content_translations (
             content_id, lang, slug, title, subtitle, summary, body_html, body_text,
             seo_title, seo_description, focus_keyword, canonical_url, robots_index, robots_follow, robots_noimageindex,
             schema_type, schema_data_json, updated_at
           ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
        ).run(
          cid,
          lang,
          finalSlug,
          title,
          summary,
          bodyHtml,
          bodyText,
          seoTitle,
          seoDescription,
          focusKeyword,
          canonicalUrl,
          robotsIndexInt,
          robotsFollowInt,
          robotsNoimageindexInt,
          schemaType,
          schemaDataJson
        );

        const boundTermIds = new Set();
        for (const catName of categories) {
          const r = ensureImportedTermSync(db, 'category', catName, lang, termCache);
          if (r) {
            boundTermIds.add(r.id);
            touchedTermIds.add(r.id);
            if (r.created) importedCategories += 1;
          }
        }
        for (const tagName of tags) {
          const r = ensureImportedTermSync(db, 'tag', tagName, lang, termCache);
          if (r) {
            boundTermIds.add(r.id);
            touchedTermIds.add(r.id);
            if (r.created) importedTags += 1;
          }
        }
        for (const tid of boundTermIds) {
          db.prepare('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)').run(cid, tid);
        }

        if (plannedRedirect) {
          const rIns = db
            .prepare(
              `INSERT OR IGNORE INTO redirects (from_path, to_path, status_code, group_name, match_type, source_type, enabled)
               VALUES (?, ?, 301, 'migration', 'exact', 'auto', 1)`
            )
            .run(plannedRedirect.from_path, plannedRedirect.to_path);
          if (Number(rIns?.changes || 0) > 0) redirectsCreated += 1;
        }

        if (Array.isArray(item._sqliteComments) && item._sqliteComments.length > 0) {
          for (const rawCm of item._sqliteComments) {
            const cm = SANITIZED_COMMENTS.has(rawCm) ? rawCm : sanitizeCommentForInsert(rawCm);
            if (!cm) continue;
            db.prepare(
              `INSERT INTO comments (content_id, author_name, author_email, author_url, body, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`
            ).run(cid, cm.author_name, cm.author_email, cm.author_url, cm.body, cm.status, cm.created_at);
            importedComments += 1;
          }
        }

        manifestItem.contentId = cid;
        manifest.push(manifestItem);
        if (item._staticBlogRelPath) {
          try {
            const tsRow = db.prepare('SELECT updated_at FROM content WHERE id = ?').get(cid);
            staticBlogSlugsMap[finalSlug] = {
              relPath: item._staticBlogRelPath,
              importedAt: String(tsRow?.updated_at || ''),
              contentId: cid,
              fingerprint: computeStaticBlogFingerprint({
                title,
                summary,
                body_html: bodyHtml,
                seo_title: seoTitle,
                seo_description: seoDescription,
                canonical_url: canonicalUrl,
                robots_index: robotsIndexInt,
                schema_data_json: schemaDataJson,
              }),
            };
          } catch {}
        }
        if (postType === 'page') importedPages += 1;
        else importedPosts += 1;
      } catch {
        skipped += 1;
      }
    }

    if (!dryRun && db && staticBlog && staticBlog.detected) {
      try {
        let prevImported = {};
        try {
          const prevRow = db.prepare("SELECT value_json FROM settings WHERE key = 'static_blog_config' LIMIT 1").get();
          const prevCfg = prevRow?.value_json ? JSON.parse(prevRow.value_json) : null;
          if (prevCfg && prevCfg.importedSlugs && typeof prevCfg.importedSlugs === 'object') {
            prevImported = prevCfg.importedSlugs;
          }
        } catch {}
        const sbPayload = {
          blogDir: staticBlog.blogDir,
          postUrlPattern: staticBlog.postUrlPattern || `/${staticBlog.blogDir}/{slug}/`,
          indexRelPath: staticBlog.indexRelPath || '',
          sitemapRelPath: staticBlog.sitemapRelPath || '',
          shellRelPath: staticBlog.shellRelPath || '',
          importedSlugs: { ...prevImported, ...staticBlogSlugsMap },
        };
        db.prepare(
          "INSERT INTO settings (key, value_json, updated_at) VALUES ('static_blog_config', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')"
        ).run(JSON.stringify(sbPayload));
      } catch {}
    }

    if (!dryRun && db && touchedTermIds.size > 0) {
      for (const tid of touchedTermIds) {
        try {
          db.prepare(
            `UPDATE terms SET post_count = (
               SELECT COUNT(*) FROM content_terms ctr JOIN content c ON c.id = ctr.content_id
               WHERE ctr.term_id = ? AND c.status = 'published' AND c.post_type = 'post'
             ) WHERE id = ?`
          ).run(tid, tid);
        } catch {}
      }
    }

    const collRes =
      collectionGroups.size > 0
        ? importCollectionGroupsSync(db, collectionGroups, {
            dryRun,
            skipExistingSlugs,
            authorId,
            importLocalImages,
            handleLocalImageSync,
          })
        : {
            importedCollections: 0,
            importedCollectionItems: 0,
            plannedCollections: 0,
            plannedCollectionItems: 0,
            collectionsSummary: [],
            skipped: 0,
            manifestEntries: [],
          };

    return {
      ok: true,
      dryRun: Boolean(dryRun),
      importedPosts,
      importedPages,
      plannedPosts,
      plannedPages,
      importedCollections: collRes.importedCollections,
      importedCollectionItems: collRes.importedCollectionItems,
      plannedCollections: collRes.plannedCollections,
      plannedCollectionItems: collRes.plannedCollectionItems,
      collectionsSummary: collRes.collectionsSummary,
      importedComments,
      commentsPlanned,
      importedCategories,
      importedTags,
      localImagesImported,
      localImagesPlanned,
      seoPreserved,
      schemasPreserved,
      redirectsPlanned,
      redirectsCreated,
      slugConflicts,
      skipped: skipped + collRes.skipped,
      manifest: [...manifest, ...collRes.manifestEntries],
      sources: discovered,
    };
  } finally {
    if (db) {
      try { db.close(); } catch {}
    }
  }
}

// ============================================================================
// 7. Read-Only Smart Frontend Data-Loader Locator & Guide Builder
// ============================================================================

const NITRO_FORM_API_PATH_RE = /^server\/api\/[^\r\n]*(?:contact|newsletter|form|lead|subscribe|signup)/i;
const SVELTEKIT_PAGE_SERVER_PATH_RE = /\+page\.server\.[tj]s$/i;
const ANGULAR_CONTENT_PATH_RE = /(?:^|\/)(?:content|blog|posts|articles|docs|pages|changelog|guides)\//i;
const ANGULAR_CONTENT_WORD_RE =
  /(?:^|[^A-Za-z])(?:posts?|articles?|blogs?|pages?|docs?|content|changelogs?|guides?|legals?)(?:$|[^A-Za-z])/i;
const ANGULAR_CONTENT_CAMEL_RE =
  /(?:Post|Posts|Article|Articles|Blog|Page|Pages|Doc|Docs|Content|Changelog|Guide|Guides|Legal)(?:[^a-z]|$)|(?:^|[^A-Za-z])(?:post|posts|article|articles|blog|page|pages|doc|docs|content|changelog|guide|guides|legal)(?=[A-Z])/;
const ANGULAR_HTTP_GET_RE =
  /\b(?:(?:this\.)?(?:http|httpClient)|inject\s*\(\s*HttpClient\s*\))\s*\.\s*get\s*(?:<[^(\r\n]{1,120}>)?\s*\(/i;
const ANGULAR_HTTP_RESOURCE_RE = /\bhttpResource(?:\.[a-z]{1,20})?\s*(?:<[^(\r\n]{1,120}>)?\s*\(/;
const ANGULAR_RESOLVE_FN_RE =
  /\b(?:(?:export\s+)?const\s+[A-Za-z0-9_]{1,80}|(?:export\s+)?function\s+[A-Za-z0-9_]{1,80}\s*\([^)\r\n]{0,120}\))\s*:\s*ResolveFn\s*</;
const EXPRESS_API_POST_RE = /\b(?:app|router|server)\s*\.\s*post\s*\(\s*['"`]\/api\/([^'"`\r\n]{1,120})['"`]/i;
const EXPRESS_FORM_ROUTE_HINT_RE =
  /(?:contact|newsletter|form|lead|subscribe|signup|sign-up|submit|quote|devis|inquiry|enquiry|feedback|waitlist|demo|callback|booking|message)/i;
const EXPRESS_FORM_HANDLER_HINT_RE =
  /\b(?:form|contact|newsletter|lead|quote|devis|inquiry|subscribe)[A-Za-z0-9_]{0,40}Handler\b|\bformHandlers?\b|\bhandleForm\b/i;
const EXPRESS_DYNAMIC_FORM_POST_RE = /\b(?:app|router|server)\s*\.\s*post\s*\([^)\r\n]{1,120}\bformHandlers?\b/i;
const SERVER_FORMS_EXPORT_RE =
  /\bexport\s+(?:(?:async\s+)?function\s+(?:create|handle|submit|send)?[A-Za-z0-9_]{0,40}(?:Form|Contact|Newsletter|Lead|Quote|Devis|Handler)[A-Za-z0-9_]{0,40}\s*\(|const\s+[A-Za-z0-9_]{0,40}(?:formHandler|handlers?)\b)/i;

function isAngularContentTerm(line) {
  return ANGULAR_CONTENT_WORD_RE.test(line) || ANGULAR_CONTENT_CAMEL_RE.test(line);
}

function isServerFormsFile(relPosix) {
  const lower = String(relPosix || '').toLowerCase();
  if (!lower.startsWith('server/') && !lower.startsWith('src/server/')) return false;
  return /^forms\.[cm]?[tj]s$/.test(path.posix.basename(lower));
}

function resolveContentLoaderKind(_line, fileCtx) {
  if (fileCtx.hasMarkdownHint && !fileCtx.hasDatabaseHint) return 'markdown';
  if (fileCtx.hasDatabaseHint && !fileCtx.hasMarkdownHint) return 'database';
  return 'json';
}

const LOADER_RULES = [
  // Markdown / MDX loaders
  {
    kind: 'markdown',
    pattern: 'gray-matter / front-matter',
    test: (line) => /\b(?:gray-matter|front-matter|next-mdx-remote|contentlayer)\b/.test(line),
  },
  {
    kind: 'markdown',
    pattern: 'fs Markdown/MDX loader',
    test: (line, fileCtx) =>
      /\b(?:readFileSync|readdirSync|readFile|readdir)\s*\(/.test(line) &&
      (/\b(?:posts|content|articles|blog|docs)\b|\.mdx?\b/i.test(line) ||
        (fileCtx.hasContentPathHint && /\b(?:readFileSync|readdirSync)\s*\(/.test(line))),
  },
  {
    kind: 'markdown',
    pattern: 'Vite import.meta.glob Markdown loader',
    test: (line, fileCtx) =>
      /\bimport\.meta\.glob\s*\(/.test(line) &&
      (/\.(?:mdx?|markdown)\b/i.test(line) || /\b(?:blog|posts|articles|content|docs)\b/i.test(line) || fileCtx.hasMarkdownHint),
  },
  {
    kind: 'markdown',
    pattern: 'astro:content getCollection()',
    test: (line) => /\bgetCollection\s*\(\s*['"](?:blog|posts|articles|docs|content)['"]/.test(line),
  },
  {
    kind: 'markdown',
    pattern: '@nuxt/content queryCollection() / queryContent()',
    test: (line) => /\b(?:queryCollection|queryContent)\s*\(/.test(line),
  },
  // Database loaders
  {
    kind: 'database',
    pattern: 'Prisma content query',
    test: (line) => /\bprisma\.(?:post|posts|article|articles|page|pages|blog|comment|comments)\b/i.test(line),
  },
  {
    kind: 'database',
    pattern: 'Drizzle ORM query',
    test: (line) => /\b(?:drizzle-orm|drizzle\s*\()/.test(line),
  },
  {
    kind: 'database',
    pattern: 'SQLite direct driver',
    test: (line) => /['"](?:better-sqlite3|node:sqlite|sqlite3)['"]|\bnew\s+DatabaseSync\s*\(/.test(line),
  },
  {
    kind: 'database',
    pattern: 'Supabase content query',
    test: (line) => /\bsupabase\.from\s*\(\s*['"](?:posts|articles|pages|blog|blogs)['"]\s*\)/i.test(line),
  },
  // Local JSON post imports & contextual loader helpers
  {
    kind: 'json',
    pattern: 'Local JSON posts import',
    test: (line) =>
      /(?:from\s+['"][^'"]*(?:posts|articles|pages|blog)\.json['"]|require\s*\(\s*['"][^'"]*(?:posts|articles|pages|blog)\.json['"]\s*\))/i.test(
        line
      ),
  },
  // Angular HttpClient / httpResource content data fetching (read-only pointer for Vyplo SDK)
  {
    kind: resolveContentLoaderKind,
    pattern: 'Angular HttpClient / httpResource content loader',
    test: (line, fileCtx) => {
      if (!fileCtx.hasAngularHttpHint) return false;
      if (ANGULAR_HTTP_RESOURCE_RE.test(line)) {
        return isAngularContentTerm(line) || ANGULAR_CONTENT_PATH_RE.test(fileCtx.relPosix);
      }
      if (ANGULAR_HTTP_GET_RE.test(line)) {
        return isAngularContentTerm(line) || /\.(?:mdx?|json)\b/i.test(line);
      }
      return false;
    },
  },
  // Angular Route ResolveFn content resolvers (read-only pointer for Vyplo SDK)
  {
    kind: resolveContentLoaderKind,
    pattern: 'Angular Route ResolveFn content resolver',
    test: (line, fileCtx) =>
      /\.m?[tj]s$/i.test(fileCtx.relPosix) &&
      ANGULAR_RESOLVE_FN_RE.test(line) &&
      (ANGULAR_CONTENT_PATH_RE.test(fileCtx.relPosix) || isAngularContentTerm(line)),
  },
  {
    kind: resolveContentLoaderKind,
    pattern: 'Local post loader helper',
    test: (line) =>
      /\b(?:getAllPosts|getPostBySlug|getAllArticles|getArticleBySlug|getAllDocs|getDocBySlug|getDoc|getChangelog|getAllLegal|getLegalPage)\s*(?:\(|=)/.test(
        line
      ),
  },
  // Next.js / React Server Actions handling form submissions (read-only pointer for submitForm)
  {
    kind: 'form',
    pattern: 'Next.js Server Action form handler',
    test: (line, fileCtx) =>
      fileCtx.hasUseServer &&
      /\bexport\s+async\s+function\s+(?:send|submit|subscribe|signup|create|handle)[A-Za-z0-9_]*\s*\([^)]*formData/i.test(line),
  },
  // Nitro / Nuxt server/api form handler (read-only pointer for submitForm)
  {
    kind: 'form',
    pattern: 'Nitro server/api form handler',
    test: (line, fileCtx) =>
      Boolean(fileCtx.relPosix) &&
      NITRO_FORM_API_PATH_RE.test(fileCtx.relPosix) &&
      /\bdefineEventHandler\s*\(/.test(line),
  },
  // SvelteKit Form Actions handler (read-only pointer for submitForm)
  {
    kind: 'form',
    pattern: 'SvelteKit Form Action handler',
    test: (line, fileCtx) =>
      Boolean(fileCtx.relPosix) &&
      SVELTEKIT_PAGE_SERVER_PATH_RE.test(fileCtx.relPosix) &&
      !/(?:^|\/)(?:login|connexion|signin|sign-in|logout|deconnexion|auth)\//i.test(fileCtx.relPosix) &&
      /\bexport\s+const\s+actions\b/.test(line),
  },
  // Laravel Eloquent content queries (read-only pointer for VyploClient)
  {
    kind: 'database',
    pattern: 'Laravel Eloquent content query',
    test: (line, fileCtx) => {
      const relLower = String(fileCtx.relPosix || '').toLowerCase();
      return (
        relLower.startsWith('app/') &&
        relLower.endsWith('.php') &&
        /\b(?:Post|Article|Page|Doc|LegalPage|ChangelogEntry)::(?:query|where|forListing|latest|latestFirst|orderBy|orderByDesc|ordered|select|max|all|get|find|findOrFail|first|paginate|count)\s*\(/.test(
          line
        )
      );
    },
  },
  // Laravel FormController / Lead persistence handler (read-only pointer for submitForm)
  {
    kind: 'form',
    pattern: 'Laravel FormController / Lead handler',
    test: (line, fileCtx) => {
      const relLower = String(fileCtx.relPosix || '').toLowerCase();
      if (!relLower.endsWith('.php')) return false;
      if (/\b(?:ContactMessage|NewsletterSubscriber|Lead)::(?:create|firstOrCreate|updateOrCreate)\s*\(/.test(line)) {
        return true;
      }
      return (
        relLower.includes('formcontroller.php') &&
        /\bpublic\s+function\s+(?:contact|newsletter|signup|submit|store)\s*\(/.test(line)
      );
    },
  },
  // Express / Angular SSR form endpoints & server/forms handlers (read-only pointer for submitForm)
  {
    kind: 'form',
    pattern: 'Express / Angular SSR form endpoint',
    test: (line, fileCtx) => {
      if (isServerFormsFile(fileCtx.relPosix) && SERVER_FORMS_EXPORT_RE.test(line)) {
        return true;
      }
      const apiPostMatch = line.match(EXPRESS_API_POST_RE);
      if (apiPostMatch) {
        return EXPRESS_FORM_ROUTE_HINT_RE.test(apiPostMatch[1]) || EXPRESS_FORM_HANDLER_HINT_RE.test(line);
      }
      return EXPRESS_DYNAMIC_FORM_POST_RE.test(line);
    },
  },
];

function isGeneratedVyploClientOrProxy(relPosix) {
  const lower = relPosix.toLowerCase();
  const base = path.posix.basename(lower);
  if (base.startsWith('vyplo.proxy.')) return true;
  if (base === 'vyplo-client.js' || base === 'vyplo.d.ts') return true;
  if (
    lower === 'lib/vyplo.ts' ||
    lower === 'lib/vyplo.js' ||
    lower === 'src/lib/vyplo.ts' ||
    lower === 'src/lib/vyplo.js' ||
    lower === 'app/lib/vyplo.ts' ||
    lower === 'app/lib/vyplo.js' ||
    lower === 'src/app/lib/vyplo.ts' ||
    lower === 'src/app/lib/vyplo.js' ||
    lower === 'app/services/vyploclient.php' ||
    lower === 'app/http/controllers/vyploproxycontroller.php' ||
    lower === 'routes/vyplo.php'
  ) {
    return true;
  }
  return false;
}

const LOADER_SKIPPED_DIRS = new Set([...SKIPPED_DIRS, 'scripts', 'test', 'tests', '__tests__', 'e2e']);

/**
 * Strictly READ-ONLY scan of frontend/backend source files (.ts/.tsx/.js/.jsx/.mjs/.cjs/.astro/.vue/.svelte/.php)
 * locating legacy Markdown, SQLite/Prisma/Drizzle/Supabase/Eloquent, JSON post data loaders,
 * and form handlers with exact relative file path and 1-based line number.
 */
export function scanFrontendDataLoaders(targetDir) {
  const resolvedRoot = path.resolve(String(targetDir || '.'));
  const hits = [];
  let scannedFiles = 0;

  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return hits;
  }

  function walk(currentDir, depth) {
    if (depth > MAX_LOADER_SCAN_DEPTH || scannedFiles >= MAX_LOADER_FILES || hits.length >= MAX_LOADER_HITS) return;
    let dirents;
    try {
      dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const dirent of dirents) {
      if (scannedFiles >= MAX_LOADER_FILES || hits.length >= MAX_LOADER_HITS) break;
      if (dirent.isSymbolicLink()) continue;

      const absPath = path.join(currentDir, dirent.name);
      const lowerName = dirent.name.toLowerCase();

      if (dirent.isDirectory()) {
        if (LOADER_SKIPPED_DIRS.has(lowerName)) continue;
        if (!isContainedRealPath(resolvedRoot, absPath)) continue;
        walk(absPath, depth + 1);
        continue;
      }

      if (!dirent.isFile()) continue;
      const ext = path.extname(lowerName);
      if (!LOADER_EXTENSIONS.has(ext)) continue;
      if (!isContainedRealPath(resolvedRoot, absPath)) continue;

      const relPosix = toPosixRel(resolvedRoot, absPath);
      if (isGeneratedVyploClientOrProxy(relPosix)) continue;

      const st = lstatOrNull(absPath);
      if (!st || st.size <= 0 || st.size > MAX_LOADER_FILE_BYTES) continue;

      scannedFiles += 1;
      let text = '';
      try {
        text = fs.readFileSync(absPath, 'utf8');
      } catch {
        continue;
      }

      const fileCtx = {
        relPosix,
        hasContentPathHint: /\b(?:posts|content|articles|blog)\b|\.mdx?\b/i.test(text),
        hasMarkdownHint: /\b(?:gray-matter|front-matter|readFileSync|readdirSync|next-mdx-remote|contentlayer|queryCollection|queryContent)\b|\.mdx?\b/i.test(text),
        hasDatabaseHint: /\b(?:prisma|drizzle-orm|drizzle|better-sqlite3|node:sqlite|sqlite3|sqlite|DatabaseSync)\b/i.test(text),
        hasUseServer: /^\s*['"]use server['"]\s*;?/m.test(text),
        hasAngularHttpHint: /['"]@angular\/common\/http['"]|\b(?:HttpClient|httpResource)\b/.test(text),
      };
      const lines = text.split(/\r?\n/);

      for (let i = 0; i < lines.length && hits.length < MAX_LOADER_HITS; i += 1) {
        const trimmed = lines[i].trim();
        if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;

        for (const rule of LOADER_RULES) {
          if (rule.test(trimmed, fileCtx)) {
            const resolvedKind = typeof rule.kind === 'function' ? rule.kind(trimmed, fileCtx) : rule.kind;
            hits.push({
              file: relPosix,
              line: i + 1,
              kind: resolvedKind,
              pattern: rule.pattern,
              snippet: trimmed.slice(0, 120),
            });
            break; // One primary hit per line
          }
        }
      }
    }
  }

  walk(resolvedRoot, 0);
  hits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return hits;
}

/**
 * Generates a crisp, surgical `VYPLO_CONNECT_GUIDE.md` pointing developers and AI agents
 * to exact legacy data-loader file/line locations and 3-line Vyplo SDK replacements,
 * without ever mutating user JSX/component files.
 */
export function buildConnectGuideMarkdown({
  stack = {},
  vyploUrl = 'http://localhost:8787',
  defaultLang = 'en',
  clientRelPath = 'src/lib/vyplo.ts',
  proxyResult = null,
  importSummary = null,
  manifestRelPath = '',
  loaderHits = [],
} = {}) {
  const importPath = `./${String(clientRelPath || 'src/lib/vyplo.ts').replace(/\.(?:ts|tsx)$/, '')}`;
  const isTs = String(clientRelPath || '').endsWith('.ts');
  const codeLang = isTs ? 'ts' : 'js';

  const lines = [
    '# Vyplo Connect Guide (Read-Only Smart Locator)',
    '',
    `Your **${stack.framework || 'frontend'}** project is connected to **Vyplo CMS** at \`${vyploUrl}\` (default language: \`${defaultLang}\`).`,
    '',
    '> **Zero-Breakage Guarantee:** Vyplo never rewrites your JSX, components, or custom data-fetching files automatically. Use the exact file & line pointers below to swap legacy loaders in 3 lines.',
    '',
  ];

  if (importSummary) {
    const postsCount = importSummary.dryRun ? importSummary.plannedPosts ?? 0 : importSummary.importedPosts ?? 0;
    const pagesCount = importSummary.dryRun ? importSummary.plannedPages ?? 0 : importSummary.importedPages ?? 0;
    const collItemsCount = importSummary.dryRun
      ? importSummary.plannedCollectionItems ?? 0
      : importSummary.importedCollectionItems ?? 0;
    const collSummary = Array.isArray(importSummary.collectionsSummary) ? importSummary.collectionsSummary : [];
    const commentsCount = importSummary.dryRun ? importSummary.commentsPlanned ?? 0 : importSummary.importedComments ?? 0;
    const imgsCount = importSummary.dryRun ? importSummary.localImagesPlanned ?? 0 : importSummary.localImagesImported ?? 0;
    const redirectsCount = importSummary.dryRun ? importSummary.redirectsPlanned ?? 0 : importSummary.redirectsCreated ?? 0;

    lines.push(
      '## Local Content Migration Summary',
      '',
      '| Metric | Count |',
      '| --- | ---: |',
      `| Posts | ${postsCount} |`,
      `| Pages | ${pagesCount} |`,
      ...(collItemsCount > 0
        ? [
            `| Collection Items (${collSummary.map((c) => `${c.slug}: ${c.count}`).join(', ')}) | ${collItemsCount} |`,
          ]
        : []),
      `| SEO Metadata Preserved | ${importSummary.seoPreserved ?? 0} |`,
      `| JSON-LD Schemas Preserved | ${importSummary.schemasPreserved ?? 0} |`,
      `| Comments | ${commentsCount} |`,
      `| Local Raster Images Imported | ${imgsCount} |`,
      `| 301 Redirects | ${redirectsCount} |`,
      `| Slug Conflicts Resolved | ${Array.isArray(importSummary.slugConflicts) ? importSummary.slugConflicts.length : 0} |`,
      ''
    );
    if (manifestRelPath) {
      lines.push(`- Full slug & redirect manifest: \`${manifestRelPath}\``, '');
    }
  }

  lines.push('## Detected Legacy Data Loaders', '');
  if (Array.isArray(loaderHits) && loaderHits.length > 0) {
    lines.push(
      '| File | Line | Source Type | Detected Pattern | Snippet |',
      '| --- | ---: | --- | --- | --- |'
    );
    for (const hit of loaderHits) {
      const sanitizeCell = (v) =>
        String(v || '')
          .replace(/[\r\n\0\u0000-\u001f\u007f]+/g, ' ')
          .replace(/\|/g, '\\|')
          .replace(/`/g, "'")
          .trim();
      const safeFile = sanitizeCell(hit.file);
      const safeKind = sanitizeCell(hit.kind);
      const safePattern = sanitizeCell(hit.pattern);
      const safeSnippet = sanitizeCell(hit.snippet);
      lines.push(`| \`${safeFile}\` | ${hit.line} | ${safeKind} | ${safePattern} | \`${safeSnippet}\` |`);
    }
    lines.push('');
  } else {
    lines.push('No legacy local Markdown, JSON, or SQLite data loaders were detected.', '');
  }

  const collList = Array.isArray(importSummary?.collectionsSummary) ? importSummary.collectionsSummary : [];
  const hasCollections = collList.length > 0;
  const isPhpClient = String(clientRelPath || '').toLowerCase().endsWith('.php');
  const sdkImports = hasCollections
    ? 'getPosts, getPost, getPages, getCollection, getMediaUrl'
    : 'getPosts, getPost, getMediaUrl';
  lines.push(
    '## 3-Line SDK Replacement',
    '',
    `Replace any legacy loader above with your generated zero-dependency Vyplo SDK (\`${clientRelPath}\`):`,
    '',
    ...(isPhpClient
      ? [
          '```php',
          'use App\\Services\\VyploClient;',
          '$vyplo = app(VyploClient::class);',
          `$posts = $vyplo->getPosts(['lang' => '${defaultLang}', 'limit' => 20]);`,
          `$post  = $vyplo->getPost($slug, '${defaultLang}');`,
          ...(hasCollections
            ? collList.map(
                (c) => `$${c.slug.replace(/[^a-zA-Z0-9_]/g, '_')} = $vyplo->getCollection('${c.slug}', ['lang' => '${defaultLang}']);`
              )
            : []),
          '```',
        ]
      : [
          `\`\`\`${codeLang}`,
          `import { ${sdkImports} } from '${importPath}';`,
          `const { data: posts } = await getPosts({ lang: '${defaultLang}', limit: 20 });`,
          `const post = await getPost(slug, { lang: '${defaultLang}' });`,
          ...(hasCollections
            ? collList.map((c) => `const { data: ${c.slug.replace(/[^a-zA-Z0-9_]/g, '_')} } = await getCollection('${c.slug}', { lang: '${defaultLang}' });`)
            : []),
          '```',
        ]),
    ''
  );

  if (proxyResult && proxyResult.status !== 'disabled') {
    lines.push(
      '## Admin & API Endpoints',
      '',
      `- **Admin Dashboard**: \`/admin\` (proxied to \`${vyploUrl}/admin\`)`,
      `- **Headless REST API v1**: \`${vyploUrl}/api/v1/posts?lang=${defaultLang}\``,
      `- **OpenAPI 3.1 Spec**: \`${vyploUrl}/api/v1/openapi.json\``,
      `- **Remote MCP Server**: \`${vyploUrl}/mcp\``,
      ''
    );
  }

  return lines.join('\n');
}

// ============================================================================
// 8. Direct CLI Importer: `npx vyplo import <source>`
// ============================================================================

function getFlagFromArgv(argv, name, fallback = '') {
  const idx = argv.indexOf(name);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('-')) {
    return String(argv[idx + 1]).trim();
  }
  const prefix = `${name}=`;
  const eqArg = argv.find((a) => a.startsWith(prefix));
  if (eqArg) return eqArg.slice(prefix.length).trim();
  return fallback;
}

function hasFlagInArgv(argv, ...names) {
  return names.some((n) => argv.includes(n));
}

function getImportPositionalSource(argv) {
  const valueFlags = new Set(['--lang', '--manifest', '--data-dir', '--storage-dir']);
  for (let i = 3; i < argv.length; i += 1) {
    const arg = argv[i];
    if (valueFlags.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) continue;
    return arg.trim();
  }
  return '';
}

function printImportHelp() {
  console.log(`Vyplo Import — Zero-SEO-Loss Local & Multi-CMS Importer (Zero Dependencies)

Usage:
  vyplo import <source> [options]

Supported Sources:
  <dir>                       Directory of Markdown / MDX files (+ local raster images)
  <file.md | file.mdx>        Single Markdown / MDX document
  <file.xml>                  WordPress WXR XML export (posts, pages, Yoast/Rank Math SEO, JSON-LD, comments)
  <file.json>                 Ghost, Payload, Strapi, Directus, Contentful, EmDash, or Generic JSON
  <file.ndjson | file.jsonl>  Sanity NDJSON (Portable Text + assets) or Generic NDJSON
  <file.csv>                  Substack CSV or Generic CSV
  <file.db | .sqlite | .sqlite3>  Read-only native node:sqlite database introspection (posts + comments)

Options:
  --lang <en|fr|ar|es|pt|zh|ja|de>  Target language (default: en)
  --dry-run                         Preview migration without writing to DB, storage, or manifest
  --yes, -y                         Run non-interactively
  --no-redirects                    Skip automatic 301 migration redirects
  --download-media                  Download remote http(s) featured/inline images safely
  --no-local-images                 Skip importing local project raster images into Vyplo storage
  --manifest <file>                 Write JSON manifest (default: migration-manifest.json on live import)
  --data-dir <dir>                  Custom Vyplo SQLite data directory (default: ./.local-data)
  --help, -h                        Show this help
`);
}

function validateDryRunBindParams(params) {
  if (!Array.isArray(params)) {
    throw new Error('SQL parameters must be an array');
  }
  if (params.length > 100) {
    throw new Error(`Too many SQL bind parameters (${params.length})`);
  }
  for (let i = 0; i < params.length; i += 1) {
    const val = params[i];
    if (val === null || typeof val === 'string') continue;
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid SQL bind parameter at index ${i}: non-finite number`);
      }
      continue;
    }
    if (val instanceof Uint8Array && Object.getPrototypeOf(val) === Uint8Array.prototype) {
      continue;
    }
    throw new Error(`Unsupported SQL bind parameter type at index ${i}`);
  }
}

function createDryRunContext(resolvedPkgRoot, dataDir) {
  const existingDbFile = path.join(dataDir, 'main.sqlite');
  let db;
  if (fs.existsSync(existingDbFile) && isSqliteFileMagic(existingDbFile)) {
    db = openSqliteReadOnlyNoMutate(existingDbFile);
  } else {
    const DatabaseSync = getDatabaseSync();
    db = new DatabaseSync(':memory:');
    const migrationPath = path.join(resolvedPkgRoot, 'migrations', '0001_core.sql');
    if (fs.existsSync(migrationPath)) {
      db.exec(fs.readFileSync(migrationPath, 'utf8'));
    }
    migrateNodeDatabase(db);
  }
  const wrappedDb = {
    async all(sql, params = []) {
      validateDryRunBindParams(params);
      return db.prepare(sql).all(...params);
    },
    async first(sql, params = []) {
      validateDryRunBindParams(params);
      return db.prepare(sql).get(...params) ?? null;
    },
    async run() {
      throw new Error('Dry-run context is read-only');
    },
    async batch() {
      throw new Error('Dry-run context is read-only');
    },
  };
  return {
    ctx: {
      platform: 'node',
      env: process.env,
      executionCtx: null,
      db: wrappedDb,
      storage: null,
      ai: null,
      assets: null,
      publicDir: path.join(resolvedPkgRoot, 'public'),
      siteUrl: 'http://localhost:8787',
      secrets: {},
    },
    close() {
      try { db.close(); } catch {}
    },
  };
}

export function printVibeCodingHandoff({
  siteUrl = 'http://localhost:8787',
  lang = 'en',
  urlMode = 'root',
  siteTitle = '',
  manifestFile = 'migration-manifest.json',
} = {}) {
  const cleanBase = String(siteUrl || 'http://localhost:8787').replace(/\/+$/, '');
  const cleanLang = ADMIN_LANGS.includes(String(lang || '').toLowerCase()) ? String(lang).toLowerCase() : 'en';
  const publicHome = urlMode === 'root' ? `${cleanBase}/` : `${cleanBase}/${cleanLang}/`;
  console.log(c.bold('  Next Steps — Preview & Vibe-Code Your Modern Frontend:'));
  console.log(`  ${c.emerald('▸')} 1. Start Vyplo CMS   : ${c.mint('npx vyplo start')}`);
  console.log(`  ${c.emerald('▸')} 2. Admin Dashboard   : ${c.mint(`${cleanBase}/admin`)} ${c.dim(`(first run: ${cleanBase}/admin/setup)`)}`);
  console.log(`  ${c.emerald('▸')} 3. Public Site       : ${c.mint(publicHome)}${siteTitle ? c.dim(`  (${siteTitle})`) : ''}`);
  if (manifestFile) {
    console.log(`  ${c.emerald('▸')} 4. Audit SEO & 301s  : ${c.mint(`npx vyplo verify --manifest ${manifestFile} --url ${cleanBase}`)}`);
  }
  console.log('');
  console.log(c.bold('  Ready to Replace Legacy WP Themes (Single-Folder Vibe-Coding Handoff):'));
  console.log(c.dim('  Open THIS SAME folder in Claude Code, Cursor, or Antigravity and write'));
  console.log(c.dim('  your custom HTML/CSS/JS inside ./frontend/ — Vyplo serves it automatically'));
  console.log(c.dim('  on the SAME port with 1:1 SEO URLs & server-side <head>/JSON-LD!'));
  console.log(`  ${c.emerald('•')} Public Site & Brand: ${c.mint(`${cleanBase}/api/v1/site`)}`);
  console.log(`  ${c.emerald('•')} Remote MCP Server  : ${c.mint(`${cleanBase}/mcp`)}`);
  console.log(`  ${c.emerald('•')} OpenAPI 3.1 / REST : ${c.mint(`${cleanBase}/api/v1/openapi.json`)}`);
  console.log(`  ${c.emerald('•')} AI Context Prompt  : ${c.mint(`${cleanBase}/vyplo-connect.md`)} ${c.dim('(and /llms.txt)')}`);
  console.log(`  ${c.emerald('•')} Drop-In Embed      : ${c.mint(`${cleanBase}/embed.js`)}`);
  console.log('');
}

function printImportSummary({ sourceLabel, formatLabel, dryRun, lang, summary, manifestFile, siteUrl = 'http://localhost:8787' }) {
  const heading = dryRun ? '  ◆ Vyplo Import Preview (--dry-run)' : '  ✓ Vyplo Import Complete';
  console.log('');
  console.log(c.title(heading));
  console.log(c.dim(`  Source   : ${sourceLabel} (${formatLabel})`));
  console.log(c.dim(`  Language : ${lang}${summary.isMultilingual ? ' (multilingual)' : ' (monolingual)'}`));
  console.log('');

  const posts = dryRun ? (summary.plannedPosts ?? summary.counts?.posts ?? summary.posts ?? 0) : (summary.importedPosts ?? 0);
  const pages = dryRun ? (summary.plannedPages ?? summary.counts?.pages ?? summary.pages ?? 0) : (summary.importedPages ?? 0);
  const comments = dryRun ? (summary.commentsPlanned ?? summary.counts?.comments ?? 0) : (summary.importedComments ?? 0);
  const images = dryRun
    ? (summary.localImagesPlanned ?? 0)
    : (summary.localImagesImported ?? 0) + (summary.mediaDownloaded ?? 0);
  const redirects = dryRun ? (summary.redirectsPlanned ?? 0) : (summary.redirectsCreated ?? 0);
  const conflicts = Array.isArray(summary.slugConflicts) ? summary.slugConflicts.length : 0;

  console.log(`  ${c.emerald('✓')} Posts              : ${c.bold(String(posts))}`);
  console.log(`  ${c.emerald('✓')} Pages              : ${c.bold(String(pages))}`);
  console.log(`  ${c.emerald('✓')} SEO Meta Preserved : ${c.bold(String(summary.seoPreserved ?? 0))}`);
  console.log(`  ${c.emerald('✓')} JSON-LD Schemas    : ${c.bold(String(summary.schemasPreserved ?? 0))}`);
  console.log(`  ${c.emerald('✓')} Comments           : ${c.bold(String(comments))}`);
  console.log(`  ${c.emerald('✓')} Images             : ${c.bold(String(images))}`);
  if (summary.formsImported > 0) {
    console.log(`  ${c.emerald('✓')} Forms Imported     : ${c.bold(String(summary.formsImported))}`);
  }
  console.log(`  ${c.emerald('✓')} 301 Redirects      : ${c.bold(String(redirects))}`);
  if (conflicts > 0) {
    console.log(`  ${c.amber('!')} Slug Conflicts     : ${c.bold(String(conflicts))} ${c.dim('(auto-suffixed)')}`);
  } else {
    console.log(`  ${c.emerald('✓')} Slug Conflicts     : ${c.bold('0')}`);
  }
  if (manifestFile) {
    console.log(`  ${c.mint('▸')} Manifest           : ${c.bold(manifestFile)}`);
  }
  console.log('');
  if (!dryRun && (formatLabel === 'wordpress-sql' || formatLabel === 'wordpress-wxr')) {
    printVibeCodingHandoff({
      siteUrl,
      lang,
      urlMode: summary.urlMode || (summary.isMultilingual ? 'prefixed' : 'root'),
      siteTitle: summary.wpSiteTitle || '',
      manifestFile: manifestFile || 'migration-manifest.json',
    });
  }
}

const MAX_WP_SQL_BYTES = 512 * 1024 * 1024;

export function findWordPressSqlAndUploads(sourcePath) {
  const candidatesSql = [];
  const uploadsCandidates = [];

  const rootStat = lstatOrNull(sourcePath);
  if (!rootStat || rootStat.isSymbolicLink()) return null;
  if (rootStat.isDirectory()) {
    for (const name of ['database.sql', 'db.sql', 'wordpress.sql', 'backup.sql']) {
      const p = path.join(sourcePath, name);
      const st = lstatOrNull(p);
      if (st && !st.isSymbolicLink() && st.isFile() && isContainedRealPath(sourcePath, p)) candidatesSql.push(p);
    }
    try {
      for (const e of fs.readdirSync(sourcePath, { withFileTypes: true })) {
        if (!e.isSymbolicLink() && e.isFile() && e.name.toLowerCase().endsWith('.sql')) {
          const p = path.join(sourcePath, e.name);
          if (!candidatesSql.includes(p) && isContainedRealPath(sourcePath, p)) candidatesSql.push(p);
        }
      }
    } catch {}
    for (const rel of ['wp-content/uploads', 'files/public_html/wp-content/uploads', 'public_html/wp-content/uploads', 'files/wp-content/uploads']) {
      const u = path.join(sourcePath, rel);
      const ust = lstatOrNull(u);
      if (ust && !ust.isSymbolicLink() && ust.isDirectory() && isContainedRealPath(sourcePath, u)) uploadsCandidates.push(u);
    }
  } else if (rootStat.isFile() && sourcePath.toLowerCase().endsWith('.sql')) {
    candidatesSql.push(sourcePath);
    const parent = path.dirname(sourcePath);
    for (const rel of ['wp-content/uploads', 'files/public_html/wp-content/uploads', 'public_html/wp-content/uploads', 'files/wp-content/uploads', '../wp-content/uploads']) {
      const u = path.resolve(parent, rel);
      const ust = lstatOrNull(u);
      if (ust && !ust.isSymbolicLink() && ust.isDirectory()) uploadsCandidates.push(u);
    }
  }

  for (const sqlFile of candidatesSql) {
    try {
      const st = lstatOrNull(sqlFile);
      if (!st || st.isSymbolicLink() || !st.isFile() || st.size > MAX_WP_SQL_BYTES) continue;
      const head = fs.readFileSync(sqlFile, { encoding: 'utf8' });
      if (isWordPressSqlDump(head)) {
        return { sqlFile, sqlText: head, uploadsDir: uploadsCandidates[0] || null };
      }
    } catch {}
  }
  return null;
}

/**
 * Fast universal WordPress backup / installation directory detector shared by `vyplo connect` & `vyplo import`.
 */
export function detectWordPressDirectory(targetDir) {
  const dir = path.resolve(String(targetDir || '.'));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;

  const wpSql = findWordPressSqlAndUploads(dir);
  const wpFileMarkers = [
    'wp-config.php',
    'wp-content',
    'wp-includes',
    'files/public_html/wp-config.php',
    'files/public_html/wp-content',
    'public_html/wp-config.php',
    'public_html/wp-content',
    'files/wp-content',
  ];
  const matchedMarkers = wpFileMarkers.filter((rel) => fs.existsSync(path.join(dir, rel)));

  if (!wpSql && matchedMarkers.length === 0) return null;
  return {
    isWordPress: true,
    hasSqlBackup: Boolean(wpSql),
    sqlFile: wpSql ? path.relative(dir, wpSql.sqlFile).replace(/\\/g, '/') : null,
    uploadsDir: wpSql?.uploadsDir ? path.relative(dir, wpSql.uploadsDir).replace(/\\/g, '/') : null,
    markers: matchedMarkers,
  };
}

function replaceBalancedRecipeCardDiv(html, rid, freshCard) {
  const needle = `<div class="vyplo-recipe-card" data-wp-recipe-id="${rid}"`;
  const start = html.indexOf(needle);
  if (start === -1) return html;
  const openEnd = html.indexOf('>', start);
  if (openEnd === -1) return html;
  let depth = 1;
  let pos = openEnd + 1;
  const divRe = /<\/?div\b/gi;
  divRe.lastIndex = pos;
  let m;
  while ((m = divRe.exec(html)) !== null) {
    if (m[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        const closeEnd = html.indexOf('>', m.index);
        const endIdx = closeEnd !== -1 ? closeEnd + 1 : m.index + 6;
        return html.slice(0, start) + freshCard + html.slice(endIdx);
      }
    } else {
      depth += 1;
    }
  }
  return html;
}

/**
 * Creates a lightweight TTY-aware terminal progress reporter for long-running local imports.
 * Updates cleanly in-place on TTYs (`\r\x1b[2K`) and falls back to milestone lines on non-TTY pipes.
 */
export function createCliProgressReporter({ stream = process.stderr } = {}) {
  const isTty = Boolean(stream && stream.isTTY);
  const startedAt = Date.now();
  let lastRender = 0;
  let lastKey = '';
  let printed = false;

  const fmtElapsed = () => `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
  const renderLine = (text, force = false) => {
    const now = Date.now();
    if (!force && now - lastRender < 120) return;
    lastRender = now;
    if (!stream || typeof stream.write !== 'function') return;
    if (isTty) {
      stream.write(`\r\x1b[2K  ${c.emerald('⏳')} ${text} ${c.dim(`(${fmtElapsed()})`)}`);
    } else if (force) {
      stream.write(`  [vyplo] ${text} (${fmtElapsed()})\n`);
    }
    printed = true;
  };

  return {
    update(stage, done = 0, total = 0, extra = '') {
      const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
      const key = `${stage}:${total > 0 ? Math.floor(pct / 25) : 0}`;
      const isEnd = total > 0 && done >= total;
      const isNewStage = !lastKey.startsWith(`${stage}:`);
      const force = isNewStage || isEnd || (!isTty && key !== lastKey);
      lastKey = key;

      if (stage === 'parse') {
        renderLine(`Parsing WordPress SQL${extra ? ` (${extra})` : ''}...`, true);
      } else if (stage === 'media') {
        renderLine(`Importing media ${done}/${total} (${pct}%)...`, force);
      } else if (stage === 'entries') {
        renderLine(`Importing posts & pages ${done}/${total} (${pct}%)...`, force);
      } else if (stage === 'relations') {
        renderLine(`Linking categories, tags, forms & comments${extra ? ` (${extra})` : ''}...`, true);
      }
    },
    done() {
      if (printed && isTty && stream && typeof stream.write === 'function') {
        stream.write('\r\x1b[2K');
      }
      printed = false;
    },
  };
}

export async function importWordPressSqlBackupIntoVyplo(ctx, wpInfo, options = {}) {
  const requestedLang = ADMIN_LANGS.includes(options.defaultLang) ? options.defaultLang : 'en';
  const explicitLang = Boolean(options.explicitLang);
  const dryRun = Boolean(options.dryRun);
  const createRedirects = options.createRedirects !== false;
  const importLocalImages = options.importLocalImages !== false;
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const runInBulkTx = async (fn) => {
    if (!dryRun && ctx?.db && typeof ctx.db.transaction === 'function') {
      return ctx.db.transaction(fn, { fastBulk: true });
    }
    return fn();
  };

  const sqlMb = wpInfo?.sqlText ? `${(Buffer.byteLength(wpInfo.sqlText, 'utf8') / (1024 * 1024)).toFixed(1)} MB` : '';
  if (onProgress) onProgress('parse', 0, 1, sqlMb);
  const parsed = parseWordPressSqlBackup(wpInfo.sqlText);
  const wpDefaultLang = ADMIN_LANGS.includes(parsed.site.defaultLang) ? parsed.site.defaultLang : 'en';
  const defaultLang = explicitLang ? requestedLang : wpDefaultLang;

  const localImageCache = new Map();
  const attIdToMedia = new Map();
  const relPathToMediaUrl = new Map();
  let localImagesImported = 0;
  let localImagesPlanned = 0;

  if (importLocalImages && wpInfo.uploadsDir && parsed.attachments.length > 0) {
    const totalAtts = parsed.attachments.length;
    await runInBulkTx(async () => {
      for (let ai = 0; ai < totalAtts; ai += 1) {
        const att = parsed.attachments[ai];
        if (onProgress && (ai === 0 || (ai + 1) % 25 === 0 || ai + 1 === totalAtts)) {
          onProgress('media', ai + 1, totalAtts);
        }
        if (!att.relPath) continue;
        const cleanRel = att.relPath.replace(/^\/+/, '').replace(/\\/g, '/');
        if (dryRun) {
          const v = resolveAndValidateLocalImage(wpInfo.uploadsDir, cleanRel, wpInfo.uploadsDir);
          if (v) localImagesPlanned += 1;
          continue;
        }
        const imgRes = await importLocalImageIntoVyplo(ctx, wpInfo.uploadsDir, cleanRel, {
          docDir: wpInfo.uploadsDir,
          alt: att.alt || att.title || '',
          folder: 'wp-uploads',
          cache: localImageCache,
        });
        if (imgRes?.id) {
          attIdToMedia.set(att.id, imgRes);
          relPathToMediaUrl.set(cleanRel.toLowerCase(), imgRes.url);
          if (!imgRes.cached) {
            localImagesImported += 1;
            localImagesPlanned += 1;
          }
        }
      }
    });
  }

  const rewriteUploadsUrls = (html) => {
    if (!html || relPathToMediaUrl.size === 0) return html;
    return String(html).replace(
      /(?:https?:\/\/[^"'\s<>)]+)?\/wp-content\/uploads\/([^"'\s<>)]+)/gi,
      (full, rel) => {
        const clean = decodeURIComponent(String(rel || '')).replace(/^\/+/, '').replace(/\\/g, '/').toLowerCase();
        const mapped = relPathToMediaUrl.get(clean);
        if (mapped) return mapped;
        const unsized = clean.replace(/-\d+x\d+(?=\.[a-z0-9]+$)/i, '');
        return relPathToMediaUrl.get(unsized) || full;
      }
    );
  };

  const resolveWpOldPath = (p) => {
    if (p.postType === 'page') return `/${p.slug}`;
    const struct = String(parsed.site?.permalinkStructure || '').trim();
    if (!struct || !struct.includes('%postname%')) return `/${p.slug}/`;
    const dt = String(p.publishedAt || '');
    const mDt = dt.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const year = mDt ? mDt[1] : '2024';
    const month = mDt ? mDt[2] : '01';
    const day = mDt ? mDt[3] : '01';
    const catSlug = Array.isArray(p.categorySlugs) && p.categorySlugs[0] ? p.categorySlugs[0] : 'uncategorized';
    const expanded = struct
      .replace(/%year%/g, year)
      .replace(/%monthnum%/g, month)
      .replace(/%day%/g, day)
      .replace(/%post_id%/g, String(p.wpId || ''))
      .replace(/%category%/g, catSlug)
      .replace(/%postname%/g, p.slug)
      .replace(/\/{2,}/g, '/');
    return expanded.startsWith('/') ? expanded : `/${expanded}`;
  };

  const langsUsed = new Set([defaultLang]);
  const normalizedEntries = [];
  for (const p of parsed.posts) {
    // Honor monolingual WordPress default unless WPML/Polylang/TranslatePress is genuinely present
    const lang = parsed.site.isMultilingual && ADMIN_LANGS.includes(p.detectedLang) ? p.detectedLang : defaultLang;
    langsUsed.add(lang);
    let bodyHtml = rewriteUploadsUrls(p.contentHtml || '');
    const featMedia = p.featuredImageId ? attIdToMedia.get(p.featuredImageId) : null;
    if (p.embeddedRecipeIds?.length && parsed.recipes) {
      for (const rid of p.embeddedRecipeIds) {
        const rec = parsed.recipes.get(rid);
        if (rec) {
          const recThumb = rec.thumbnailId ? attIdToMedia.get(rec.thumbnailId)?.url || '' : '';
          const freshCard = rewriteUploadsUrls(renderRecipeCardHtml(rec, recThumb, lang));
          bodyHtml = replaceBalancedRecipeCardDiv(bodyHtml, rid, freshCard);
        }
      }
    }

    normalizedEntries.push({
      post_type: p.postType === 'page' ? 'page' : 'post',
      status: p.status === 'published' ? 'published' : 'draft',
      lang,
      title: p.title,
      slug: p.slug,
      subtitle: '',
      summary: p.excerpt || '',
      body_html: bodyHtml,
      seo_title: p.seoTitle || p.title,
      seo_description: p.seoDescription || p.excerpt || '',
      focus_keyword: p.focusKeyword || '',
      canonical_url: p.canonicalUrl || '',
      robots_index: p.robotsIndex === 0 ? 0 : 1,
      robots_follow: p.robotsFollow === 0 ? 0 : 1,
      schema_type: p.schemaType || 'Article',
      schema_data_json: p.schemaDataJson || '{}',
      category_slugs: p.categorySlugs || [],
      tag_slugs: p.tagSlugs || [],
      old_path: resolveWpOldPath(p),
      published_at: p.publishedAt || '',
      _localFeaturedMediaId: featMedia?.id || null,
      _localFeaturedMediaUrl: featMedia?.url || '',
      _sourceId: p.wpId,
      _wpId: p.wpId,
    });
  }

  const urlMode = parsed.site.isMultilingual ? 'prefixed' : 'root';
  const siteLogoUrl = parsed.site.customLogoId ? attIdToMedia.get(parsed.site.customLogoId)?.url || '' : '';
  const siteIconUrl = parsed.site.siteIconId ? attIdToMedia.get(parsed.site.siteIconId)?.url || '' : '';
  const footerText = parsed.site.copyright || (parsed.site.title ? `© ${new Date().getFullYear()} ${parsed.site.title}` : '');

  const catSlugToTermId = new Map();
  const tagSlugToTermId = new Map();
  let categoriesImported = 0;
  let tagsImported = 0;
  let res = null;
  let formsImported = 0;
  let importedComments = 0;
  let rmRedirectsCreated = 0;
  let rmRedirectsPlanned = 0;
  if (createRedirects && Array.isArray(parsed.redirects)) {
    for (const rd of parsed.redirects) {
      const v = validateRedirectRule({
        from_path: rd.sourcePath,
        to_path: rd.targetUrl,
        status_code: rd.statusCode || 301,
        group_name: 'rankmath',
      });
      if (v.ok) rmRedirectsPlanned += 1;
    }
  }

  await runInBulkTx(async () => {
  if (!dryRun) {
    try {
      const scRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
      const sc = scRow ? JSON.parse(scRow.value_json) : {};
      const isStockCfg = !sc.site_name || sc.site_name === 'Vyplo';
      sc.languages = isStockCfg ? [...langsUsed] : [...new Set([...(Array.isArray(sc.languages) ? sc.languages : [defaultLang]), ...langsUsed])];
      if (isStockCfg) {
        sc.default_lang = defaultLang;
        sc.primary_author_lang = defaultLang;
        sc.admin_lang = defaultLang;
        sc.url_mode = urlMode;
      } else if (!sc.url_mode && urlMode === 'root') {
        sc.url_mode = 'root';
      }
      if (parsed.site.title && isStockCfg) {
        sc.site_name = parsed.site.title;
        if (sc.tagline && sc.tagline.includes('Zero-Dependency')) sc.tagline = parsed.site.tagline || '';
      }
      if (parsed.site.tagline) sc.tagline = parsed.site.tagline;
      if (siteLogoUrl) sc.site_logo = siteLogoUrl;
      if (siteIconUrl) sc.site_icon = siteIconUrl;
      if (footerText) sc.footer_text = footerText;
      await ctx.db.run(
        "INSERT INTO settings (key, value_json, updated_at) VALUES ('site_config', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')",
        [JSON.stringify(sc)]
      );

      // Replace hardcoded https://vyplo.app/sitemap.xml in seo_global with site's own robots.txt or origin sitemap
      try {
        const seoRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'seo_global'");
        const seo = seoRow?.value_json ? JSON.parse(seoRow.value_json) : {};
        const curRobots = typeof seo?.robots_txt === 'string' ? seo.robots_txt : '';
        if (seo && typeof seo === 'object' && (!curRobots || curRobots.includes('https://vyplo.app/sitemap.xml'))) {
          let wpRootRobots = '';
          const wpRootDir = wpInfo?.sqlFile ? path.dirname(wpInfo.sqlFile) : '';
          if (wpRootDir) wpRootRobots = readProjectRobotsTxtSafe(wpRootDir);
          if (!wpRootRobots && wpInfo?.uploadsDir) {
            wpRootRobots = readProjectRobotsTxtSafe(path.resolve(wpInfo.uploadsDir, '../..'));
          }
          if (wpRootRobots) {
            seo.robots_txt = wpRootRobots;
          } else {
            let wpOrigin = '';
            try {
              const u = new URL(String(parsed.site?.siteUrl || '').trim());
              if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.toLowerCase() !== 'vyplo.app') {
                wpOrigin = u.origin;
              }
            } catch {}
            seo.robots_txt = `User-agent: *\nAllow: /\nSitemap: ${wpOrigin ? `${wpOrigin}/sitemap.xml` : '/sitemap.xml'}`;
          }
          await ctx.db.run(
            "INSERT INTO settings (key, value_json, updated_at) VALUES ('seo_global', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')",
            [JSON.stringify(seo)]
          );
        }
      } catch {}

      const tc = parsed.site.themeColors || {};
      if (tc.navBg || tc.navText || tc.bg || tc.surface || tc.text || tc.accent) {
        const czRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'customizer_published'");
        const cz = czRow ? JSON.parse(czRow.value_json) : { colors: {}, texts: {}, icons: {} };
        cz.colors = {
          ...(cz.colors || {}),
          ...(tc.bg ? { bg: tc.bg } : {}),
          ...(tc.surface ? { surface: tc.surface } : {}),
          ...(tc.text ? { text: tc.text } : {}),
          ...(tc.accent ? { accent: tc.accent } : {}),
          ...(tc.navBg ? { navBg: tc.navBg } : {}),
          ...(tc.navText ? { navText: tc.navText } : {}),
        };
        await ctx.db.run(
          "INSERT INTO settings (key, value_json, updated_at) VALUES ('customizer_published', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')",
          [JSON.stringify(cz)]
        );
      }

      // Replace stock "Powered by Vyplo Edge CMS." footer widget with the imported site's own widgets
      const footerWidgetRow = await ctx.db.first("SELECT id, widgets_json FROM widget_areas WHERE slug = 'footer'");
      if (footerWidgetRow && String(footerWidgetRow.widgets_json || '').includes('Powered by Vyplo Edge CMS')) {
        const nextWidgets = [];
        if (parsed.site.tagline) {
          nextWidgets.push({
            id: 'w_about',
            type: 'content',
            title: parsed.site.title || 'About',
            content: `<p>${escapeHtml(parsed.site.tagline)}</p>`,
          });
        }
        const hasFooterMenu = parsed.menus.some((m) => m.location === 'footer' || /footer/i.test(m.name || ''));
        if (hasFooterMenu) {
          nextWidgets.push({ id: 'w_footer_links', type: 'menu', title: parsed.site.title || 'Links' });
        }
        await ctx.db.run(
          "UPDATE widget_areas SET widgets_json = ?, updated_at = datetime('now') WHERE id = ?",
          [JSON.stringify(nextWidgets), footerWidgetRow.id]
        );
      }
    } catch {}
  }

  if (!dryRun) {
    const ensureWpTerm = async (taxonomy, slugRaw, nameRaw, descRaw = '') => {
      const safeSlug = String(slugRaw || '').trim().toLowerCase().slice(0, 120);
      const safeName = String(nameRaw || safeSlug).trim().slice(0, 120);
      if (!safeSlug) return 0;
      const existing = await ctx.db.first(
        `SELECT t.id FROM terms t JOIN term_translations tt ON tt.term_id = t.id
         WHERE t.taxonomy = ? AND tt.slug = ? LIMIT 1`,
        [taxonomy, safeSlug]
      );
      let termId = Number(existing?.id || 0);
      let created = false;
      if (!termId) {
        const r = await ctx.db.run('INSERT INTO terms (taxonomy) VALUES (?)', [taxonomy]);
        termId = Number(r?.lastRowId || r?.meta?.last_row_id || r?.lastInsertRowid || 0);
        created = termId > 0;
      }
      if (termId) {
        for (const lg of langsUsed) {
          await ctx.db.run(
            'INSERT OR IGNORE INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)',
            [termId, lg, safeSlug, safeName, String(descRaw || '').slice(0, 500)]
          );
        }
      }
      return { id: termId, created };
    };

    for (const cat of parsed.categories) {
      try {
        const resTerm = await ensureWpTerm('category', cat.slug, cat.name, cat.description || '');
        if (resTerm?.id) {
          catSlugToTermId.set(String(cat.slug || '').toLowerCase(), resTerm.id);
          if (resTerm.created) categoriesImported += 1;
        }
      } catch {}
    }
    for (const tag of parsed.tags) {
      try {
        const resTerm = await ensureWpTerm('tag', tag.slug, tag.name, tag.description || '');
        if (resTerm?.id) {
          tagSlugToTermId.set(String(tag.slug || '').toLowerCase(), resTerm.id);
          if (resTerm.created) tagsImported += 1;
        }
      } catch {}
    }
  }

  res = await importNormalizedEntries(ctx, {
    entries: normalizedEntries,
    defaultLang,
    dryRun,
    createRedirects,
    sourceName: 'wordpress-sql',
    urlMode,
    maxItems: Math.max(500, normalizedEntries.length),
    onProgress,
  });

  if (onProgress) onProgress('relations', 0, 1);
  const entryByWpId = new Map(normalizedEntries.map((e) => [e._wpId, e]));
  const wpIdToContentId = new Map();
  const touchedTermIds = new Set();
  if (!dryRun && Array.isArray(res.manifest)) {
    for (let i = 0; i < res.manifest.length; i += 1) {
      const m = res.manifest[i];
      const e = m?.sourceId !== undefined ? entryByWpId.get(m.sourceId) : null;
      if (!e || !m) continue;
      if (m.contentId) wpIdToContentId.set(e._wpId, m.contentId);
      if (e._localFeaturedMediaId && m.contentId) {
        try {
          await ctx.db.run('UPDATE content SET featured_media_id = ? WHERE id = ?', [e._localFeaturedMediaId, m.contentId]);
          m.featuredMediaId = e._localFeaturedMediaId;
          m.featuredImageUrl = e._localFeaturedMediaUrl;
        } catch {}
      }
      if (m.contentId) {
        for (const cSlug of e.category_slugs || []) {
          const tid = catSlugToTermId.get(String(cSlug || '').toLowerCase());
          if (tid) {
            try {
              await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [m.contentId, tid]);
              touchedTermIds.add(tid);
            } catch {}
          }
        }
        for (const tSlug of e.tag_slugs || []) {
          const tid = tagSlugToTermId.get(String(tSlug || '').toLowerCase());
          if (tid) {
            try {
              await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [m.contentId, tid]);
              touchedTermIds.add(tid);
            } catch {}
          }
        }
      }
    }
    for (const tid of touchedTermIds) {
      try {
        await ctx.db.run(
          `UPDATE terms SET post_count = (
             SELECT COUNT(*) FROM content_terms ctr JOIN content c ON c.id = ctr.content_id
             WHERE ctr.term_id = ? AND c.status = 'published' AND c.post_type = 'post'
           ) WHERE id = ?`,
          [tid, tid]
        );
      } catch {}
    }
  }

  if (!dryRun) {
    for (const fm of parsed.forms) {
      try {
        const exists = await ctx.db.first('SELECT id FROM forms WHERE slug = ?', [fm.slug]);
        if (!exists) {
          const fieldsJson = JSON.stringify(normalizeFormFields(fm.fields));
          const submitLabel = String(fm.submitLabel || 'Submit').trim().slice(0, 80) || 'Submit';
          const confirmMsg =
            String(fm.confirmMessage || 'Thank you! Your message has been sent.').trim().slice(0, 500) ||
            'Thank you! Your message has been sent.';
          await ctx.db.run(
            "INSERT INTO forms (slug, title, fields_json, submit_label, confirmation_type, confirmation_message) VALUES (?, ?, ?, ?, 'message', ?)",
            [fm.slug, fm.title, fieldsJson, submitLabel, confirmMsg]
          );
          formsImported += 1;
        }
      } catch {}
    }
  }

  if (!dryRun) {
    for (const cm of parsed.comments.slice(0, MAX_TOTAL_SQLITE_COMMENTS)) {
      const contentId = wpIdToContentId.get(cm.postWpId);
      if (!contentId) continue;
      const sanitizedCm = sanitizeCommentForInsert({
        author_name: cm.authorName || 'Reader',
        author_email: cm.authorEmail || '',
        author_url: cm.authorUrl || '',
        body: cm.content || '',
        status: cm.status === 'approved' ? 'approved' : 'pending',
        created_at: cm.createdAt || null,
      });
      if (!sanitizedCm) continue;
      try {
        await ctx.db.run(
          "INSERT INTO comments (content_id, author_name, author_email, author_url, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))",
          [
            contentId,
            sanitizedCm.author_name,
            sanitizedCm.author_email,
            sanitizedCm.author_url,
            sanitizedCm.body,
            sanitizedCm.status,
            sanitizedCm.created_at,
          ]
        );
        importedComments += 1;
      } catch {}
    }
  }

  if (!dryRun && parsed.menus.length > 0) {
    let wpHostBare = '';
    try {
      if (parsed.site.siteUrl) {
        wpHostBare = new URL(parsed.site.siteUrl).hostname.toLowerCase().replace(/^www\./, '');
      }
    } catch {}

    const urlPrefix = urlMode === 'root' ? '' : `/${defaultLang}`;
    const mapWpMenuUrl = (item) => {
      let u = String(item?.url || '/').trim();
      if (wpHostBare && /^https?:\/\//i.test(u)) {
        try {
          const parsedU = new URL(u);
          if (parsedU.hostname.toLowerCase().replace(/^www\./, '') === wpHostBare) {
            u = `${parsedU.pathname || '/'}${parsedU.search || ''}${parsedU.hash || ''}`;
          }
        } catch {}
      }
      if (u === '/' || u === '') return urlPrefix ? `${urlPrefix}/` : '/';
      const catM = u.match(/^\/category\/([^/?#]+)\/?$/i);
      if (catM) return `${urlPrefix}/category/${catM[1].toLowerCase()}`;
      const tagM = u.match(/^\/tag\/([^/?#]+)\/?$/i);
      if (tagM) return `${urlPrefix}/tag/${tagM[1].toLowerCase()}`;
      if ((item?.targetType === 'page' || item?.targetType === 'post') && item?.targetSlug) {
        return `${urlPrefix}/${item.targetSlug}`;
      }
      if (u.startsWith('#') || (u.startsWith('/') && !u.startsWith('//') && !u.startsWith('/\\') && !CTRL_CHARS_RE.test(u))) {
        return u;
      }
      const safeExt = cleanHttpUrl(u, 500);
      return safeExt || '/';
    };
    const primary = parsed.menus.find((m) => m.location === 'primary') || parsed.menus[0];
    if (primary && primary.items.length > 0) {
      const itemsJson = JSON.stringify(
        primary.items.map((it) => ({
          label: cleanText(it.label || '', 120) || 'Link',
          url: mapWpMenuUrl(it),
          newTab: false,
        }))
      );
      for (const lg of langsUsed) {
        try {
          await ctx.db.run(
            "INSERT INTO menus (location, lang, items_json, updated_at) VALUES ('primary', ?, ?, datetime('now')) ON CONFLICT(location, lang) DO UPDATE SET items_json = excluded.items_json, updated_at = datetime('now')",
            [lg, itemsJson]
          );
        } catch {}
      }
    }
    const footerMn = parsed.menus.find((m) => m.location === 'footer' || /footer/i.test(m.name || ''));
    if (footerMn && footerMn.items.length > 0) {
      const fJson = JSON.stringify(
        footerMn.items.map((it) => ({
          label: cleanText(it.label || '', 120) || 'Link',
          url: mapWpMenuUrl(it),
          newTab: false,
        }))
      );
      for (const lg of langsUsed) {
        try {
          await ctx.db.run(
            "INSERT INTO menus (location, lang, items_json, updated_at) VALUES ('footer', ?, ?, datetime('now')) ON CONFLICT(location, lang) DO UPDATE SET items_json = excluded.items_json, updated_at = datetime('now')",
            [lg, fJson]
          );
        } catch {}
      }
    }
  }

  if (!dryRun && createRedirects) {
    for (const rd of parsed.redirects) {
      const v = validateRedirectRule({
        from_path: rd.sourcePath,
        to_path: rd.targetUrl,
        status_code: rd.statusCode || 301,
        group_name: 'rankmath',
      });
      if (!v.ok) continue;
      try {
        const rIns = await ctx.db.run(
          `INSERT OR IGNORE INTO redirects (from_path, to_path, status_code, group_name, match_type, source_type, enabled)
           VALUES (?, ?, ?, 'rankmath', ?, 'import', 1)`,
          [v.from_path, v.to_path, v.status_code, v.match_type || 'exact']
        );
        if (Number(rIns?.changes || 0) > 0) rmRedirectsCreated += 1;
      } catch {}
    }
  }
  });

  // Rewrite WordPress upload URLs inside Elementor Layout Blueprint sections to local /media/... URLs
  if (parsed.site.elementor) {
    const rewriteSectionImages = (sections) => {
      if (!Array.isArray(sections)) return;
      for (const sec of sections) {
        if (!Array.isArray(sec?.items)) continue;
        for (const it of sec.items) {
          if (it?.type === 'image' && it.url) {
            it.url = rewriteUploadsUrls(it.url);
          }
        }
      }
    };
    if (parsed.site.elementor.homeLayout?.sections) {
      rewriteSectionImages(parsed.site.elementor.homeLayout.sections);
    }
    if (Array.isArray(parsed.site.elementor.templates)) {
      for (const tpl of parsed.site.elementor.templates) {
        rewriteSectionImages(tpl?.sections);
      }
    }
    if (!dryRun && parsed.site.elementor.detected) {
      try {
        const bpPayload = {
          source: 'elementor',
          kitId: parsed.site.elementor.kitId || null,
          colors: parsed.site.elementor.colors || [],
          typography: parsed.site.elementor.typography || [],
          ...(parsed.site.elementor.homeLayout ? { homeLayout: parsed.site.elementor.homeLayout } : {}),
          templates: (parsed.site.elementor.templates || []).slice(0, 16),
        };
        await ctx.db.run(
          "INSERT INTO settings (key, value_json, updated_at) VALUES ('design_blueprint', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')",
          [JSON.stringify(bpPayload)]
        );
      } catch {}
    }
  }

  return {
    ok: true,
    ...res,
    defaultLang,
    urlMode,
    isMultilingual: parsed.site.isMultilingual,
    multilingualPlugin: parsed.site.multilingualPlugin,
    plannedPosts: res.posts,
    plannedPages: res.pages,
    importedCategories: categoriesImported || res.importedCategories || 0,
    importedTags: tagsImported || res.importedTags || 0,
    importedComments,
    commentsPlanned: parsed.comments.length,
    localImagesImported,
    localImagesPlanned,
    formsImported,
    formsSummary: parsed.forms.map((f) => ({ slug: f.slug, title: f.title, source: f.source || 'cf7' })),
    elementor: parsed.site.elementor || null,
    redirectsPlanned: (res.redirectsPlanned || 0) + rmRedirectsPlanned,
    redirectsCreated: (res.redirectsCreated || 0) + rmRedirectsCreated,
    wpSiteTitle: parsed.site.title,
    wpRecipesCount: parsed.recipes ? parsed.recipes.size : 0,
    wpMenusCount: parsed.menus.length,
    siteLogoUrl,
    siteIconUrl,
    footerText,
  };
}

/**
 * Runs a complete WordPress SQL backup import inside `targetDir` (shared between `vyplo import` and `vyplo connect`).
 */
export async function runWordPressSqlImportInDir(
  targetDir,
  {
    defaultLang = 'en',
    explicitLang = false,
    dryRun = false,
    createRedirects = true,
    importLocalImages = true,
    manifestPath = 'migration-manifest.json',
    pkgRoot = DEFAULT_PKG_ROOT,
    onProgress = null,
  } = {}
) {
  const resolvedDir = path.resolve(String(targetDir || '.'));
  const resolvedPkgRoot = pkgRoot ? path.resolve(pkgRoot) : DEFAULT_PKG_ROOT;
  const wpBackup = findWordPressSqlAndUploads(resolvedDir);
  if (!wpBackup) return null;

  const resolvedDataDir = path.join(resolvedDir, '.local-data');
  const resolvedStorageDir = path.join(resolvedDir, 'storage');
  const prevDataDir = process.env.VYPLO_DATA_DIR;
  const prevStorageDir = process.env.VYPLO_STORAGE_DIR;
  let ctx = null;
  let dryClose = null;

  try {
    if (dryRun) {
      const dryEnv = createDryRunContext(resolvedPkgRoot, resolvedDataDir);
      ctx = dryEnv.ctx;
      dryClose = dryEnv.close;
    } else {
      process.env.VYPLO_DATA_DIR = resolvedDataDir;
      process.env.VYPLO_STORAGE_DIR = resolvedStorageDir;
      ctx = createNodeContext(resolvedPkgRoot);
    }

    const summary = await importWordPressSqlBackupIntoVyplo(ctx, wpBackup, {
      defaultLang,
      explicitLang,
      dryRun,
      createRedirects,
      importLocalImages,
      onProgress,
    });

    let writtenManifestRel = '';
    if (!dryRun && Array.isArray(summary?.manifest)) {
      const targetManifestRel = String(manifestPath || 'migration-manifest.json').trim() || 'migration-manifest.json';
      const targetManifestAbs = path.resolve(resolvedDir, targetManifestRel);
      const manifestPayload = {
        generatedAt: new Date().toISOString(),
        source: path.relative(resolvedDir, wpBackup.sqlFile).replace(/\\/g, '/') || 'database.sql',
        format: 'wordpress-sql',
        dryRun: false,
        lang: summary.defaultLang || defaultLang,
        summary: {
          importedPosts: summary.importedPosts ?? 0,
          importedPages: summary.importedPages ?? 0,
          importedComments: summary.importedComments ?? 0,
          seoPreserved: summary.seoPreserved ?? 0,
          schemasPreserved: summary.schemasPreserved ?? 0,
          localImagesImported: summary.localImagesImported ?? 0,
          formsImported: summary.formsImported ?? 0,
          redirectsPlanned: summary.redirectsPlanned ?? 0,
          redirectsCreated: summary.redirectsCreated ?? 0,
          slugConflicts: Array.isArray(summary.slugConflicts) ? summary.slugConflicts.length : 0,
        },
        slugConflicts: summary.slugConflicts || [],
        entries: summary.manifest,
      };
      writeSafeOutputFile(resolvedDir, targetManifestAbs, JSON.stringify(manifestPayload, null, 2) + '\n', { dryRun: false });
      writtenManifestRel = path.relative(resolvedDir, targetManifestAbs).replace(/\\/g, '/') || targetManifestRel;
    }

    return { ...summary, format: 'wordpress-sql', manifestFile: writtenManifestRel || null };
  } finally {
    if (dryClose) dryClose();
    else if (ctx?.db && typeof ctx.db.close === 'function') {
      try { ctx.db.close(); } catch {}
    }
    if (prevDataDir !== undefined) process.env.VYPLO_DATA_DIR = prevDataDir;
    else delete process.env.VYPLO_DATA_DIR;
    if (prevStorageDir !== undefined) process.env.VYPLO_STORAGE_DIR = prevStorageDir;
    else delete process.env.VYPLO_STORAGE_DIR;
  }
}

/**
 * CLI handler for `npx vyplo import <source>`.
 */
export async function runImportCli(argv = process.argv, cwd = process.cwd(), pkgRoot = DEFAULT_PKG_ROOT) {
  if (hasFlagInArgv(argv, '--help', '-h')) {
    printImportHelp();
    return null;
  }

  const sourceArg = getImportPositionalSource(argv);
  if (!sourceArg) {
    printImportHelp();
    process.exitCode = 1;
    return { ok: false, error: 'Missing <source> path.' };
  }

  const rawLangFlag = getFlagFromArgv(argv, '--lang', '').toLowerCase();
  const explicitLang = Boolean(rawLangFlag);
  const rawLang = rawLangFlag || 'en';
  if (!ADMIN_LANGS.includes(rawLang)) {
    console.error(c.red(`Unsupported language "${rawLang}". Allowed: ${ADMIN_LANGS.join(', ')}`));
    process.exitCode = 1;
    return { ok: false, error: `Unsupported language "${rawLang}"` };
  }

  const dryRun = hasFlagInArgv(argv, '--dry-run');
  const createRedirects = !hasFlagInArgv(argv, '--no-redirects');
  const downloadMedia = hasFlagInArgv(argv, '--download-media');
  const importLocalImages = !hasFlagInArgv(argv, '--no-local-images');
  const explicitManifest = getFlagFromArgv(argv, '--manifest', '');
  const rawDataDir = getFlagFromArgv(argv, '--data-dir', '');
  const rawStorageDir = getFlagFromArgv(argv, '--storage-dir', '');

  const resolvedCwd = path.resolve(cwd);
  const resolvedPkgRoot = pkgRoot ? path.resolve(pkgRoot) : DEFAULT_PKG_ROOT;
  const sourcePath = path.resolve(resolvedCwd, sourceArg);

  if (!fs.existsSync(sourcePath)) {
    console.error(c.red(`Import source not found: ${sourcePath}`));
    process.exitCode = 1;
    return { ok: false, error: `Import source not found: ${sourcePath}` };
  }

  const resolvedDataDir = rawDataDir ? path.resolve(resolvedCwd, rawDataDir) : path.join(resolvedCwd, '.local-data');
  const resolvedStorageDir = rawStorageDir ? path.resolve(resolvedCwd, rawStorageDir) : path.join(resolvedCwd, 'storage');

  const prevDataDir = process.env.VYPLO_DATA_DIR;
  const prevStorageDir = process.env.VYPLO_STORAGE_DIR;

  let ctx = null;
  let dryClose = null;

  try {
    if (dryRun) {
      const dryEnv = createDryRunContext(resolvedPkgRoot, resolvedDataDir);
      ctx = dryEnv.ctx;
      dryClose = dryEnv.close;
    } else {
      process.env.VYPLO_DATA_DIR = resolvedDataDir;
      process.env.VYPLO_STORAGE_DIR = resolvedStorageDir;
      ctx = createNodeContext(resolvedPkgRoot);
    }

    const st = fs.statSync(sourcePath);
    let summary;
    let formatLabel = 'unknown';

    const wpBackup = findWordPressSqlAndUploads(sourcePath);
    if (wpBackup) {
      formatLabel = 'wordpress-sql';
      const progress = createCliProgressReporter();
      try {
        summary = await importWordPressSqlBackupIntoVyplo(ctx, wpBackup, {
          defaultLang: rawLang,
          explicitLang,
          dryRun,
          createRedirects,
          importLocalImages,
          onProgress: (stage, done, total, extra) => progress.update(stage, done, total, extra),
        });
      } finally {
        progress.done();
      }
    } else if (st.isDirectory()) {
      formatLabel = 'markdown-dir';
      const dirSources = scanExplicitMarkdownDirectory(sourcePath);
      const imageRoot = isContainedRealPath(resolvedCwd, sourcePath) ? resolvedCwd : sourcePath;
      summary = await importLocalSourcesIntoVyplo(ctx, imageRoot, {
        sources: dirSources,
        defaultLang: rawLang,
        dryRun,
        createRedirects,
        downloadMedia,
        importLocalImages,
        pkgRoot: resolvedPkgRoot,
      });
    } else {
      const ext = path.extname(sourcePath).toLowerCase();
      const baseName = path.basename(sourcePath);
      const imageRoot = isContainedRealPath(resolvedCwd, sourcePath) ? resolvedCwd : path.dirname(sourcePath);

      if (ext === '.xml') {
        formatLabel = 'wordpress-wxr';
        if (st.size > MAX_WXR_BYTES) {
          throw new Error('WXR XML file exceeds 10 MB limit.');
        }
        const xmlText = fs.readFileSync(sourcePath, 'utf8');
        const parsed = parseWxrXml(xmlText);
        if (!parsed.ok) {
          throw new Error(parsed.error || 'Invalid WordPress WXR XML file.');
        }
        summary = await importWxrIntoDb(ctx, parsed, {
          targetLang: rawLang,
          dryRun,
          createRedirects,
          downloadMedia,
        });
      } else if (ext === '.md' || ext === '.mdx') {
        formatLabel = 'markdown';
        const singleSources = {
          markdownDirs: [path.dirname(sourcePath)],
          markdownFiles: [{ path: sourcePath, relPath: toPosixRel(imageRoot, sourcePath), dir: path.dirname(sourcePath) }],
          jsonFiles: [],
          sqliteFiles: [],
          totalCandidates: 1,
        };
        summary = await importLocalSourcesIntoVyplo(ctx, imageRoot, {
          sources: singleSources,
          defaultLang: rawLang,
          dryRun,
          createRedirects,
          downloadMedia,
          importLocalImages,
          pkgRoot: resolvedPkgRoot,
        });
      } else if (SQLITE_EXTENSIONS.has(ext)) {
        formatLabel = 'sqlite';
        const sqliteInfo = introspectSqliteDatabase(sourcePath);
        if (!sqliteInfo.ok) {
          throw new Error(sqliteInfo.error || 'Unable to inspect SQLite database.');
        }
        const sqliteSources = {
          markdownDirs: [],
          markdownFiles: [],
          jsonFiles: [],
          sqliteFiles: [{ path: sourcePath, relPath: toPosixRel(imageRoot, sourcePath) }],
          totalCandidates: 1,
        };
        summary = await importLocalSourcesIntoVyplo(ctx, imageRoot, {
          sources: sqliteSources,
          defaultLang: rawLang,
          dryRun,
          createRedirects,
          downloadMedia,
          importLocalImages,
          pkgRoot: resolvedPkgRoot,
        });
      } else if (ext === '.json' || ext === '.ndjson' || ext === '.jsonl' || ext === '.csv') {
        if (st.size > MAX_IMPORT_TEXT_BYTES) {
          throw new Error('Import file exceeds 5 MB limit.');
        }
        const rawText = fs.readFileSync(sourcePath, 'utf8');
        const parsed = parseUniversalExport(rawText, { filename: baseName, defaultLang: rawLang });
        if (!parsed.ok) {
          throw new Error(parsed.error || `Unable to parse ${baseName}`);
        }
        formatLabel = parsed.detectedFormat || ext.slice(1);

        // Support local raster image imports for local JSON files too
        const localImageCache = new Map();
        const dryChecked = new Set();
        let localImagesImported = 0;
        let localImagesPlanned = 0;
        const docDir = path.dirname(sourcePath);
        const localFeatRefs = ext === '.json' ? extractRawJsonLocalFeaturedRefs(rawText) : [];

        if (importLocalImages) {
          for (let i = 0; i < parsed.entries.length; i += 1) {
            const entry = parsed.entries[i];
            const rawFeat = lookupJsonLocalFeaturedRef(localFeatRefs, entry, i);
            if (rawFeat && !entry.featured_image_url) {
              if (dryRun) {
                const v = resolveAndValidateLocalImage(imageRoot, rawFeat, docDir);
                if (v && !dryChecked.has(v.realPath)) {
                  dryChecked.add(v.realPath);
                  localImagesPlanned += 1;
                }
              } else {
                const imgRes = await importLocalImageIntoVyplo(ctx, imageRoot, rawFeat, {
                  docDir,
                  alt: entry.title,
                  folder: 'imported/local',
                  cache: localImageCache,
                });
                if (imgRes?.id) {
                  entry._localFeaturedMediaId = imgRes.id;
                  entry._localFeaturedMediaUrl = imgRes.url;
                  if (!imgRes.cached) {
                    localImagesImported += 1;
                    localImagesPlanned += 1;
                  }
                }
              }
            }

            const htmlRefs = extractLocalHtmlImgRefs(entry.body_html);
            if (htmlRefs.length > 0) {
              const htmlMap = new Map();
              const htmlRejected = new Set();
              for (const hr of htmlRefs) {
                if (htmlMap.has(hr.rawRef) || htmlRejected.has(hr.rawRef)) continue;
                if (dryRun) {
                  const v = resolveAndValidateLocalImage(imageRoot, hr.rawRef, docDir);
                  if (v) {
                    if (!dryChecked.has(v.realPath)) {
                      dryChecked.add(v.realPath);
                      localImagesPlanned += 1;
                    }
                  } else {
                    htmlRejected.add(hr.rawRef);
                  }
                } else {
                  const imgRes = await importLocalImageIntoVyplo(ctx, imageRoot, hr.rawRef, {
                    docDir,
                    alt: hr.alt || entry.title,
                    folder: 'imported/local',
                    cache: localImageCache,
                  });
                  if (imgRes?.url) {
                    htmlMap.set(hr.rawRef, imgRes.url);
                    if (!imgRes.cached) {
                      localImagesImported += 1;
                      localImagesPlanned += 1;
                    }
                  } else {
                    htmlRejected.add(hr.rawRef);
                  }
                }
              }
              entry.body_html = rewriteHtmlLocalImages(entry.body_html, htmlMap, htmlRejected);
            }
          }
        }

        const jsonEntryBySourceId = new Map();
        for (let i = 0; i < parsed.entries.length; i += 1) {
          const entry = parsed.entries[i];
          if (!entry || typeof entry !== 'object') continue;
          const sid = entry._sourceId !== undefined && entry._sourceId !== null ? entry._sourceId : `cli-json:${i}`;
          entry._sourceId = sid;
          if (!jsonEntryBySourceId.has(sid)) jsonEntryBySourceId.set(sid, entry);
        }

        const res = await importNormalizedEntries(ctx, {
          entries: parsed.entries,
          defaultLang: rawLang,
          dryRun,
          createRedirects,
          downloadMedia,
          sourceName: formatLabel,
        });

        if (!dryRun) {
          for (const m of res.manifest || []) {
            if (!m) continue;
            const e = m.sourceId !== undefined ? jsonEntryBySourceId.get(m.sourceId) : null;
            if (e && e._localFeaturedMediaId && m.contentId) {
              try {
                await ctx.db.run('UPDATE content SET featured_media_id = ? WHERE id = ?', [
                  e._localFeaturedMediaId,
                  m.contentId,
                ]);
              } catch {}
              m.featuredImageUrl = e._localFeaturedMediaUrl || m.featuredImageUrl;
              m.featuredMediaId = e._localFeaturedMediaId;
            }
          }
        }

        summary = {
          ok: true,
          ...res,
          plannedPosts: res.posts,
          plannedPages: res.pages,
          importedComments: 0,
          commentsPlanned: 0,
          localImagesImported,
          localImagesPlanned,
        };
      } else {
        throw new Error(
          `Unsupported import source extension "${ext}". Supported: directory, .md, .mdx, .xml, .json, .ndjson, .jsonl, .csv, .db, .sqlite, .sqlite3`
        );
      }
    }

    const resolvedSummaryLang = summary?.defaultLang || rawLang;
    // Write manifest on live import by default, or on --dry-run ONLY when --manifest was explicitly passed
    let writtenManifestRel = '';
    const shouldWriteManifest = Boolean(explicitManifest) || !dryRun;
    if (shouldWriteManifest && Array.isArray(summary?.manifest)) {
      const targetManifestRel = explicitManifest || 'migration-manifest.json';
      const targetManifestAbs = path.resolve(resolvedCwd, targetManifestRel);
      const manifestPayload = {
        generatedAt: new Date().toISOString(),
        source: path.relative(resolvedCwd, sourcePath).replace(/\\/g, '/') || '.',
        format: formatLabel,
        dryRun: Boolean(dryRun),
        lang: resolvedSummaryLang,
        summary: {
          importedPosts: summary.importedPosts ?? 0,
          importedPages: summary.importedPages ?? 0,
          importedComments: summary.importedComments ?? 0,
          seoPreserved: summary.seoPreserved ?? 0,
          schemasPreserved: summary.schemasPreserved ?? 0,
          localImagesImported: summary.localImagesImported ?? 0,
          mediaDownloaded: summary.mediaDownloaded ?? 0,
          redirectsPlanned: summary.redirectsPlanned ?? 0,
          redirectsCreated: summary.redirectsCreated ?? 0,
          slugConflicts: Array.isArray(summary.slugConflicts) ? summary.slugConflicts.length : 0,
        },
        slugConflicts: summary.slugConflicts || [],
        entries: summary.manifest,
      };
      // Enforce symlink safety on manifest target (including parent directory segments when outside cwd)
      assertSafeExternalOutputPath(resolvedCwd, targetManifestAbs);
      const relManifest = path.relative(resolvedCwd, targetManifestAbs);
      if (!relManifest.startsWith('..') && !path.isAbsolute(relManifest)) {
        writeSafeOutputFile(resolvedCwd, targetManifestAbs, JSON.stringify(manifestPayload, null, 2) + '\n', {
          dryRun: false,
        });
      } else {
        fs.mkdirSync(path.dirname(targetManifestAbs), { recursive: true });
        const leafPost = lstatOrNull(targetManifestAbs);
        if (leafPost && (leafPost.isSymbolicLink() || leafPost.isDirectory())) {
          throw new Error(`Refusing unsafe manifest target: ${targetManifestAbs}`);
        }
        fs.writeFileSync(targetManifestAbs, JSON.stringify(manifestPayload, null, 2) + '\n', { encoding: 'utf8', flag: 'w' });
      }
      writtenManifestRel = path.relative(resolvedCwd, targetManifestAbs).replace(/\\/g, '/') || targetManifestRel;
    }

    printImportSummary({
      sourceLabel: sourceArg,
      formatLabel,
      dryRun,
      lang: resolvedSummaryLang,
      summary,
      manifestFile: writtenManifestRel,
    });

    return {
      ...summary,
      format: formatLabel,
      manifestFile: writtenManifestRel || null,
    };
  } catch (err) {
    console.error(c.red(`Import failed: ${err?.message || err}`));
    process.exitCode = 1;
    return { ok: false, error: err?.message || String(err) };
  } finally {
    if (dryClose) dryClose();
    if (prevDataDir !== undefined) process.env.VYPLO_DATA_DIR = prevDataDir;
    else delete process.env.VYPLO_DATA_DIR;
    if (prevStorageDir !== undefined) process.env.VYPLO_STORAGE_DIR = prevStorageDir;
    else delete process.env.VYPLO_STORAGE_DIR;
  }
}

// ============================================================================
// 8. Smart HTML Form Auto-Detector, Forms Pro Auto-Creator & Safe .bak Binder
// ============================================================================

const MAX_HTML_FORM_DEPTH = 3;
const MAX_HTML_FORM_FILES = 60;
const MAX_HTML_FORM_FILE_BYTES = 512 * 1024;
const SKIPPED_HTML_FORM_DIRS = new Set([
  ...SKIPPED_DIRS,
  'old',
  'oldwebsite',
  'backup',
  'backups',
  'archive',
]);
const SKIPPED_HTML_FORM_FILES = new Set(['vyplo-embed-snippet.html']);
const EXTERNAL_HIDDEN_META_FIELDS = new Set([
  '_subject',
  '_captcha',
  '_template',
  '_next',
  '_gotcha',
  '_honey',
  '_ts',
  '_cc',
  '_replyto',
  '_autoresponse',
  '_webhook',
  'bot-field',
  'honeypot',
]);
const FORM_SLUG_VALID_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const RESERVED_FORM_SLUGS_SET = new Set([
  'submit',
  'new',
  'create',
  'edit',
  'delete',
  'update',
  'export',
  'api',
  'admin',
  'forms',
  'leads',
]);

function decodeBasicHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripTagsClean(raw) {
  const withoutTags = String(raw || '').replace(/<[^>]*>/g, ' ');
  return decodeBasicHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

function findTagEndLinear(html, startIdx) {
  let quote = '';
  for (let i = startIdx + 1; i < html.length; i += 1) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function parseTagAttributesLinear(openTag) {
  const attrs = Object.create(null);
  const len = openTag.length;
  let i = 1;
  // Skip tag name
  while (i < len && !/[\s>/]/.test(openTag[i])) i += 1;

  while (i < len) {
    while (i < len && /[\s/]/.test(openTag[i])) i += 1;
    if (i >= len || openTag[i] === '>') break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(openTag[i])) i += 1;
    const attrName = openTag.slice(nameStart, i).toLowerCase();
    if (!attrName || FORBIDDEN_KEYS.has(attrName)) {
      while (i < len && openTag[i] !== '>') i += 1;
      continue;
    }

    while (i < len && /\s/.test(openTag[i])) i += 1;
    let attrVal = '';
    if (i < len && openTag[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(openTag[i])) i += 1;
      if (i < len && (openTag[i] === '"' || openTag[i] === "'")) {
        const q = openTag[i];
        i += 1;
        const valStart = i;
        while (i < len && openTag[i] !== q) i += 1;
        attrVal = decodeBasicHtmlEntities(openTag.slice(valStart, i));
        if (i < len && openTag[i] === q) i += 1;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(openTag[i])) i += 1;
        attrVal = decodeBasicHtmlEntities(openTag.slice(valStart, i));
      }
    }
    attrs[attrName] = attrVal;
  }
  return attrs;
}

function stripHtmlCommentsLinear(html) {
  let out = '';
  let pos = 0;
  while (pos < html.length) {
    const start = html.indexOf('<!--', pos);
    if (start === -1) {
      out += html.slice(pos);
      break;
    }
    out += html.slice(pos, start);
    const end = html.indexOf('-->', start + 4);
    if (end === -1) break;
    pos = end + 3;
  }
  return out;
}

function normalizeDetectedFieldName(raw, fallbackIdx) {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/[_-]+$/, '')
    .slice(0, 49);
  if (!cleaned || FORBIDDEN_KEYS.has(cleaned) || !/^[a-z][a-z0-9_-]{0,48}$/.test(cleaned)) {
    return `field_${fallbackIdx}`;
  }
  return cleaned;
}

function humanizeFieldName(name) {
  return String(name || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function isPhpActionUrl(action) {
  const s = String(action || '').trim();
  if (!s) return false;
  const pathPart = s.split(/[?#]/)[0].trim().toLowerCase();
  return pathPart.endsWith('.php');
}

function isExternalFormHandlerAction(action) {
  const s = String(action || '').trim().toLowerCase();
  if (!s) return false;
  if (
    s.includes('formsubmit.co') ||
    s.includes('formspree.io') ||
    s.includes('getform.io') ||
    s.includes('web3forms.com') ||
    s.includes('usebasin.com') ||
    s.includes('basin.com')
  ) {
    return true;
  }
  return s.startsWith('https://') || s.startsWith('http://');
}

function extractSelectOptionsLinear(selectInnerHtml) {
  const cleanInner = stripHtmlCommentsLinear(selectInnerHtml);
  const lower = cleanInner.toLowerCase();
  const options = [];
  let placeholderHint = '';
  let pos = 0;

  while (pos < cleanInner.length) {
    const start = lower.indexOf('<option', pos);
    if (start === -1) break;
    const after = lower[start + 7] || '';
    if (after && !/[\s>]/.test(after)) {
      pos = start + 7;
      continue;
    }
    const openEnd = findTagEndLinear(cleanInner, start);
    if (openEnd === -1) break;
    const attrs = parseTagAttributesLinear(cleanInner.slice(start, openEnd + 1));
    const closeIdx = lower.indexOf('</option>', openEnd + 1);
    const nextOpt = lower.indexOf('<option', openEnd + 1);
    const endIdx =
      closeIdx !== -1 && (nextOpt === -1 || closeIdx < nextOpt)
        ? closeIdx
        : nextOpt !== -1
          ? nextOpt
          : cleanInner.length;
    const labelText = stripTagsClean(cleanInner.slice(openEnd + 1, endIdx));
    pos = closeIdx !== -1 && closeIdx === endIdx ? closeIdx + 9 : endIdx;

    if (!labelText) continue;
    if (Object.prototype.hasOwnProperty.call(attrs, 'value') && attrs.value === '') {
      if (!placeholderHint) placeholderHint = labelText;
      continue;
    }
    if (!options.includes(labelText)) options.push(labelText);
  }
  return { options, placeholderHint };
}

function parseFormInnerControls(innerHtml) {
  const cleanInner = stripHtmlCommentsLinear(innerHtml);
  const lower = cleanInner.toLowerCase();

  const labelsByFor = new Map();
  const labelsList = [];
  const rawControls = [];
  let submitLabel = '';
  let hasPassword = false;

  let pos = 0;
  while (pos < cleanInner.length) {
    const lt = cleanInner.indexOf('<', pos);
    if (lt === -1) break;
    if (cleanInner[lt + 1] === '/') {
      pos = lt + 2;
      continue;
    }

    // Read tag name
    let nameEnd = lt + 1;
    while (nameEnd < cleanInner.length && /[a-zA-Z0-9_-]/.test(cleanInner[nameEnd])) nameEnd += 1;
    const tagName = cleanInner.slice(lt + 1, nameEnd).toLowerCase();
    if (!tagName) {
      pos = lt + 1;
      continue;
    }

    const openEnd = findTagEndLinear(cleanInner, lt);
    if (openEnd === -1) break;
    const openTag = cleanInner.slice(lt, openEnd + 1);

    if (tagName === 'label') {
      const closeLabel = lower.indexOf('</label>', openEnd + 1);
      const labelEnd = closeLabel !== -1 ? closeLabel + 8 : openEnd + 1;
      const attrs = parseTagAttributesLinear(openTag);
      const innerLabel = closeLabel !== -1 ? cleanInner.slice(openEnd + 1, closeLabel) : '';
      // Remove any nested input/select/textarea when extracting label text
      const labelWithoutControls = innerLabel
        .replace(/<input\b[^>]*>/gi, ' ')
        .replace(/<select\b[\s\S]*?<\/select>/gi, ' ')
        .replace(/<textarea\b[\s\S]*?<\/textarea>/gi, ' ');
      const text = stripTagsClean(labelWithoutControls).replace(/\s*\*+\s*$/, '').trim();
      if (text) {
        if (attrs.for) labelsByFor.set(attrs.for, text);
        labelsList.push({ start: lt, end: labelEnd, text });
      }
      pos = openEnd + 1; // continue inside label so wrapped inputs are still visited
      continue;
    }

    if (tagName === 'input') {
      const attrs = parseTagAttributesLinear(openTag);
      const rawType = String(attrs.type || 'text').trim().toLowerCase();
      if (rawType === 'password') {
        hasPassword = true;
      } else if (rawType === 'submit') {
        if (!submitLabel && attrs.value) submitLabel = cleanText(attrs.value, 60);
      } else if (rawType !== 'button' && rawType !== 'reset' && rawType !== 'image' && rawType !== 'file') {
        rawControls.push({ kind: 'input', rawType, attrs, start: lt, end: openEnd + 1 });
      }
      pos = openEnd + 1;
      continue;
    }

    if (tagName === 'textarea') {
      const closeTa = lower.indexOf('</textarea>', openEnd + 1);
      const endTa = closeTa !== -1 ? closeTa + 11 : openEnd + 1;
      const attrs = parseTagAttributesLinear(openTag);
      rawControls.push({ kind: 'textarea', rawType: 'textarea', attrs, start: lt, end: endTa });
      pos = endTa;
      continue;
    }

    if (tagName === 'select') {
      const closeSel = lower.indexOf('</select>', openEnd + 1);
      const endSel = closeSel !== -1 ? closeSel + 9 : openEnd + 1;
      const attrs = parseTagAttributesLinear(openTag);
      const selectInner = closeSel !== -1 ? cleanInner.slice(openEnd + 1, closeSel) : '';
      rawControls.push({ kind: 'select', rawType: 'select', attrs, selectInner, start: lt, end: endSel });
      pos = endSel;
      continue;
    }

    if (tagName === 'button') {
      const closeBtn = lower.indexOf('</button>', openEnd + 1);
      const endBtn = closeBtn !== -1 ? closeBtn + 9 : openEnd + 1;
      const attrs = parseTagAttributesLinear(openTag);
      const btnType = String(attrs.type || 'submit').trim().toLowerCase();
      if (btnType === 'submit' && !submitLabel && closeBtn !== -1) {
        const btnText = stripTagsClean(cleanInner.slice(openEnd + 1, closeBtn));
        if (btnText) submitLabel = btnText.slice(0, 60);
      }
      pos = endBtn;
      continue;
    }

    pos = openEnd + 1;
  }

  if (hasPassword) {
    return { hasPassword: true, fields: [], submitLabel: 'Submit' };
  }

  const ALLOWED_INPUT_TYPES = new Set(['text', 'email', 'tel', 'url', 'number', 'date', 'checkbox', 'radio', 'hidden']);
  const fields = [];
  const fieldsByName = new Map();

  for (let idx = 0; idx < rawControls.length; idx += 1) {
    const ctrl = rawControls[idx];
    const attrs = ctrl.attrs;

    if (ctrl.kind === 'input' && !ALLOWED_INPUT_TYPES.has(ctrl.rawType)) {
      continue;
    }
    if (ctrl.kind === 'input') {
      const rawNameLower = String(attrs.name || '').trim().toLowerCase();
      const styleLower = String(attrs.style || '').replace(/\s+/g, '').toLowerCase();
      if (
        (rawNameLower && EXTERNAL_HIDDEN_META_FIELDS.has(rawNameLower)) ||
        (ctrl.rawType === 'hidden' && !rawNameLower) ||
        (styleLower.includes('display:none') && /^(?:_?honey|hp_|_?gotcha|bot)/i.test(rawNameLower))
      ) {
        continue;
      }
    }

    const mappedType = ctrl.rawType === 'tel' ? 'phone' : ctrl.rawType;
    const rawName = attrs.name || attrs.id || '';
    const fieldName = normalizeDetectedFieldName(rawName, fields.length + 1);
    const required = Object.prototype.hasOwnProperty.call(attrs, 'required');
    let placeholder = cleanText(attrs.placeholder || '', 160);

    // Resolve label: 1) matching for="id", 2) wrapping <label>, 3) nearest preceding <label> before previous control
    let label = '';
    if (attrs.id && labelsByFor.has(attrs.id)) {
      label = labelsByFor.get(attrs.id);
    }
    if (!label) {
      for (const lbl of labelsList) {
        if (lbl.start <= ctrl.start && lbl.end >= ctrl.end) {
          label = lbl.text;
          break;
        }
      }
    }
    if (!label) {
      const prevCtrlEnd = idx > 0 ? rawControls[idx - 1].end : 0;
      for (let li = labelsList.length - 1; li >= 0; li -= 1) {
        const lbl = labelsList[li];
        if (lbl.end <= ctrl.start && lbl.start >= prevCtrlEnd && ctrl.start - lbl.end <= 500) {
          label = lbl.text;
          break;
        }
      }
    }

    let options = [];
    if (mappedType === 'select') {
      const parsedSel = extractSelectOptionsLinear(ctrl.selectInner || '');
      options = parsedSel.options;
      if (!placeholder && parsedSel.placeholderHint) {
        placeholder = cleanText(parsedSel.placeholderHint, 160);
      }
    } else if (mappedType === 'radio') {
      const optLabel = label || cleanText(attrs.value || '', 120);
      if (fieldsByName.has(fieldName)) {
        const existingRadio = fieldsByName.get(fieldName);
        if (optLabel && !existingRadio.options.includes(optLabel)) {
          existingRadio.options.push(optLabel);
        }
        if (required) existingRadio.required = true;
        continue;
      }
      if (optLabel) options = [optLabel];
      label = humanizeFieldName(fieldName);
    }

    if (fieldsByName.has(fieldName)) continue;

    const finalLabel = cleanText(label || placeholder || humanizeFieldName(fieldName), 120) || fieldName;
    const fieldObj = {
      name: fieldName,
      label: finalLabel,
      type: mappedType,
      placeholder,
      required,
      width: 100,
      options,
    };
    fieldsByName.set(fieldName, fieldObj);
    fields.push(fieldObj);
  }

  return {
    hasPassword: false,
    fields,
    submitLabel: submitLabel || 'Submit',
  };
}

function extractPrecedingHeadingTitle(html, formStartIdx) {
  const windowStart = Math.max(0, formStartIdx - 2400);
  let snippet = html.slice(windowStart, formStartIdx);
  const lastSec = snippet.toLowerCase().lastIndexOf('<section');
  if (lastSec > 0) snippet = snippet.slice(lastSec);
  const matches = [...snippet.matchAll(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/gi)];
  if (matches.length > 0) {
    const last = stripTagsClean(matches[matches.length - 1][1]);
    if (last) return last.slice(0, 120);
  }
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    const t = stripTagsClean(titleMatch[1]);
    if (t) return t.slice(0, 120);
  }
  return '';
}

function deriveDetectedFormSlug({ relPath, attrs, title, fields }, usedSlugs) {
  const hintBlob = `${relPath} ${attrs.id || ''} ${attrs.class || ''} ${attrs['aria-label'] || ''} ${title} ${attrs.action || ''}`.toLowerCase();
  let baseSlug = '';

  if (/\b(?:contact|contact-us|contactus|message|inquiry|support)\b/.test(hintBlob)) {
    baseSlug = 'contact';
  } else if (/\b(?:order|checkout)\b/.test(hintBlob)) {
    baseSlug = 'order';
  } else if (/\b(?:quote|estimate)\b/.test(hintBlob)) {
    baseSlug = 'quote';
  } else if (/\b(?:booking|book|appointment|reserve|reservation)\b/.test(hintBlob)) {
    baseSlug = 'booking';
  } else if (/\b(?:newsletter|subscribe)\b/.test(hintBlob)) {
    baseSlug = 'newsletter';
  } else {
    const baseName = path.basename(relPath, path.extname(relPath));
    const slugFromFile = slugify(baseName === 'index' ? attrs.id || 'contact' : baseName, 'en');
    baseSlug = slugFromFile || 'contact';
    if (baseSlug === 'index' && fields.some((f) => f.type === 'email' || f.type === 'textarea')) {
      baseSlug = 'contact';
    }
  }

  baseSlug = baseSlug
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^a-z]+|[-_]+$/g, '')
    .slice(0, 58);

  if (!baseSlug || !FORM_SLUG_VALID_RE.test(baseSlug) || RESERVED_FORM_SLUGS_SET.has(baseSlug)) {
    baseSlug = 'contact';
  }

  let candidate = baseSlug;
  let counter = 2;
  while (usedSlugs.has(candidate) || RESERVED_FORM_SLUGS_SET.has(candidate)) {
    candidate = `${baseSlug.slice(0, 56)}-${counter}`;
    counter += 1;
  }
  usedSlugs.add(candidate);
  return candidate;
}

/**
 * Scans `.html` / `.htm` files in `targetDir` in O(n) linear time for user-facing
 * `<form>` blocks (skipping search, login/password, PHP-action, and already-bound forms).
 */
export function scanHtmlForms(targetDir) {
  const resolvedRoot = path.resolve(String(targetDir || '.'));
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return [];
  }

  const htmlFiles = [];
  const walk = (dir, depth) => {
    if (depth > MAX_HTML_FORM_DEPTH || htmlFiles.length >= MAX_HTML_FORM_FILES) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    // Skip any subdirectory that contains .php files (e.g. ContentFlow/, generatorarticles/)
    if (depth > 0) {
      const hasPhp = entries.some(
        (e) => e.isFile() && !e.isSymbolicLink() && e.name.toLowerCase().endsWith('.php')
      );
      if (hasPhp) return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (htmlFiles.length >= MAX_HTML_FORM_FILES) break;
      if (entry.isSymbolicLink()) continue;
      const lowerName = entry.name.toLowerCase();
      const absPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (lowerName.startsWith('.')) continue;
        if (SKIPPED_HTML_FORM_DIRS.has(lowerName)) continue;
        if (!isContainedRealPath(resolvedRoot, absPath)) continue;
        walk(absPath, depth + 1);
      } else if (entry.isFile()) {
        if (!lowerName.endsWith('.html') && !lowerName.endsWith('.htm')) continue;
        if (SKIPPED_HTML_FORM_FILES.has(lowerName)) continue;
        if (!isContainedRealPath(resolvedRoot, absPath)) continue;
        try {
          const st = fs.statSync(absPath);
          if (st.size > MAX_HTML_FORM_FILE_BYTES) continue;
        } catch {
          continue;
        }
        htmlFiles.push(absPath);
      }
    }
  };

  walk(resolvedRoot, 0);

  const detected = [];
  const usedSlugs = new Set();

  for (const filePath of htmlFiles) {
    let html;
    try {
      html = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }
    const lower = html.toLowerCase();
    if (!lower.includes('<form')) continue;

    const relPath = path.relative(resolvedRoot, filePath).replace(/\\/g, '/');
    let pos = 0;

    while (pos < html.length) {
      const commentIdx = lower.indexOf('<!--', pos);
      const formIdx = lower.indexOf('<form', pos);
      if (formIdx === -1) break;

      if (commentIdx !== -1 && commentIdx < formIdx) {
        const commentEnd = lower.indexOf('-->', commentIdx + 4);
        pos = commentEnd === -1 ? html.length : commentEnd + 3;
        continue;
      }

      const afterForm = lower[formIdx + 5] || '';
      if (afterForm && !/[\s>/]/.test(afterForm)) {
        pos = formIdx + 5;
        continue;
      }

      const openEnd = findTagEndLinear(html, formIdx);
      if (openEnd === -1) break;
      const closeIdx = lower.indexOf('</form>', openEnd + 1);
      if (closeIdx === -1) break;

      const openTag = html.slice(formIdx, openEnd + 1);
      const innerHtml = html.slice(openEnd + 1, closeIdx);
      pos = closeIdx + 7;

      const attrs = parseTagAttributesLinear(openTag);
      const method = String(attrs.method || '').trim().toLowerCase();
      const role = String(attrs.role || '').trim().toLowerCase();
      const action = String(attrs.action || '').trim();

      if (method === 'get' || role === 'search') continue;
      if (
        Object.prototype.hasOwnProperty.call(attrs, 'data-vyplo-bind') ||
        Object.prototype.hasOwnProperty.call(attrs, 'data-vyplo-form')
      ) {
        continue;
      }
      if (isPhpActionUrl(action)) continue;

      const parsed = parseFormInnerControls(innerHtml);
      if (parsed.hasPassword || parsed.fields.length === 0) continue;

      const rawTitle =
        cleanText(attrs['data-title'] || attrs['aria-label'] || '', 120) ||
        extractPrecedingHeadingTitle(html, formIdx);
      const slug = deriveDetectedFormSlug({ relPath, attrs, title: rawTitle, fields: parsed.fields }, usedSlugs);
      const title = rawTitle || humanizeFieldName(slug);

      detected.push({
        file: filePath,
        relPath,
        slug,
        title,
        submitLabel: parsed.submitLabel || 'Submit',
        action,
        startOffset: formIdx,
        openTagEndOffset: openEnd + 1,
        fields: parsed.fields,
      });
    }
  }

  return detected;
}

/**
 * Automatically creates Vyplo Forms Pro rows in `.local-data/main.sqlite`
 * for each detected HTML form (0 disk writes when `dryRun: true`).
 */
export function importDetectedHtmlFormsSync(
  targetDir,
  detectedForms,
  { defaultLang = 'en', siteMode = '', frontendUrl = '', dryRun = false, pkgRoot = DEFAULT_PKG_ROOT, dataDir = '', storageDir = '' } = {}
) {
  if (!Array.isArray(detectedForms) || detectedForms.length === 0) {
    return { status: 'no_forms', created: 0, skipped: 0, planned: 0, items: [] };
  }

  const resolvedRoot = path.resolve(String(targetDir || '.'));
  const resolvedPkgRoot = pkgRoot ? path.resolve(pkgRoot) : DEFAULT_PKG_ROOT;
  const resolvedDataDir = dataDir ? path.resolve(dataDir) : path.join(resolvedRoot, '.local-data');
  const resolvedStorageDir = storageDir ? path.resolve(storageDir) : path.join(resolvedRoot, 'storage');
  const safeLang = ADMIN_LANGS.includes(String(defaultLang || '').toLowerCase())
    ? String(defaultLang).toLowerCase()
    : 'en';
  const dbFilePath = path.join(resolvedDataDir, 'main.sqlite');

  const confirmationMessage =
    safeLang === 'ar'
      ? 'شكرًا {{name}}! تم استلام رسالتك بنجاح وسنتواصل معك قريبًا.'
      : 'Thank you! Your submission has been received.';

  let db = null;
  let created = 0;
  let skipped = 0;
  let planned = 0;
  const items = [];

  try {
    if (dryRun) {
      if (fs.existsSync(dbFilePath) && isSqliteFileMagic(dbFilePath)) {
        db = openSqliteReadOnlyNoMutate(dbFilePath);
      }
    } else {
      fs.mkdirSync(resolvedDataDir, { recursive: true });
      fs.mkdirSync(resolvedStorageDir, { recursive: true });
      const DatabaseSync = getDatabaseSync();
      db = new DatabaseSync(dbFilePath);
      const hasSettings = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'").get();
      if (!hasSettings) {
        const migrationPath = path.join(resolvedPkgRoot, 'migrations', '0001_core.sql');
        if (fs.existsSync(migrationPath)) {
          db.exec(fs.readFileSync(migrationPath, 'utf8'));
        }
      }
      migrateNodeDatabase(db);
      if (!hasSettings) {
        seedInitialSiteConfigSync(db, { defaultLang: safeLang, siteMode, frontendUrl, targetDir: resolvedRoot });
      }
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    }

    for (const form of detectedForms) {
      const slug = String(form?.slug || '').trim().toLowerCase();
      if (!slug || !FORM_SLUG_VALID_RE.test(slug) || RESERVED_FORM_SLUGS_SET.has(slug)) {
        continue;
      }

      const normalizedFields = normalizeFormFields(form.fields || []);
      if (normalizedFields.length === 0) continue;

      let exists = false;
      if (db) {
        try {
          const row = db.prepare('SELECT id FROM forms WHERE slug = ? LIMIT 1').get(slug);
          exists = Boolean(row);
        } catch {
          exists = false;
        }
      }

      if (exists) {
        skipped += 1;
        items.push({
          slug,
          title: form.title || slug,
          relPath: form.relPath || '',
          fieldCount: normalizedFields.length,
          status: 'already_exists',
        });
        continue;
      }

      if (dryRun) {
        planned += 1;
        items.push({
          slug,
          title: form.title || slug,
          relPath: form.relPath || '',
          fieldCount: normalizedFields.length,
          status: 'would_create',
        });
        continue;
      }

      db.prepare(
        `INSERT INTO forms
           (slug, title, fields_json, submit_label, confirmation_type, confirmation_message, confirmation_redirect, email_rules_json, is_active)
         VALUES (?, ?, ?, ?, 'message', ?, '', '[]', 1)`
      ).run(
        slug,
        cleanText(form.title || humanizeFieldName(slug), 120) || slug,
        JSON.stringify(normalizedFields),
        cleanText(form.submitLabel || 'Submit', 60) || 'Submit',
        confirmationMessage
      );
      created += 1;
      items.push({
        slug,
        title: form.title || slug,
        relPath: form.relPath || '',
        fieldCount: normalizedFields.length,
        status: 'created',
      });
    }

    const status = dryRun
      ? planned > 0
        ? 'would_create'
        : 'already_configured'
      : created > 0
        ? 'created'
        : 'already_configured';
    return { status, created, skipped, planned, items };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {}
    }
  }
}

function addBindAttributeToFormOpenTag(openTag, slug, removeExternalAction) {
  let updated = openTag;
  if (removeExternalAction) {
    updated = updated
      .replace(/\s+action\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+method\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }
  if (!/\bdata-vyplo-bind\s*=/i.test(updated)) {
    updated = updated.replace(/>$/, ` data-vyplo-bind="${escapeHtml(slug)}">`);
  }
  return updated;
}

/**
 * Safely binds detected HTML `<form>` tags with `data-vyplo-bind="<slug>"`
 * (creating `<file>.bak` once before modifying, preserving all classes/styles/inner HTML,
 * and injecting `embed.js` before `</body>` if not already present).
 */
export function bindDetectedHtmlForms(
  targetDir,
  detectedForms,
  { vyploUrl = 'http://localhost:8787', defaultLang = 'en', sameOrigin = false, dryRun = false } = {}
) {
  if (!Array.isArray(detectedForms) || detectedForms.length === 0) {
    return { status: 'no_forms', filesBound: 0, formsBound: 0, files: [] };
  }

  const resolvedRoot = path.resolve(String(targetDir || '.'));
  const cleanUrl = String(vyploUrl || 'http://localhost:8787').replace(/\/+$/, '');
  const safeLang = ADMIN_LANGS.includes(String(defaultLang || '').toLowerCase())
    ? String(defaultLang).toLowerCase()
    : 'en';

  const byFile = new Map();
  for (const form of detectedForms) {
    if (!form?.file) continue;
    if (!byFile.has(form.file)) byFile.set(form.file, []);
    byFile.get(form.file).push(form);
  }

  let filesBound = 0;
  let formsBound = 0;
  const files = [];

  for (const [filePath, forms] of byFile.entries()) {
    if (!isContainedRealPath(resolvedRoot, filePath)) {
      throw new Error(`Refusing to bind form outside project root: ${filePath}`);
    }
    assertSafeWritePath(resolvedRoot, filePath);

    const originalHtml = fs.readFileSync(filePath, 'utf8');
    const bakPath = `${filePath}.bak`;
    assertSafeWritePath(resolvedRoot, bakPath);

    if (!dryRun && !fs.existsSync(bakPath)) {
      writeSafeOutputFile(resolvedRoot, bakPath, originalHtml, { dryRun: false });
    }

    let updatedHtml = originalHtml;
    const sortedForms = [...forms].sort((a, b) => (b.startOffset ?? 0) - (a.startOffset ?? 0));
    let fileFormsBound = 0;

    for (const form of sortedForms) {
      if (
        typeof form.startOffset === 'number' &&
        typeof form.openTagEndOffset === 'number' &&
        form.startOffset >= 0 &&
        form.openTagEndOffset > form.startOffset &&
        form.openTagEndOffset <= updatedHtml.length
      ) {
        const currentOpenTag = updatedHtml.slice(form.startOffset, form.openTagEndOffset);
        if (currentOpenTag.toLowerCase().startsWith('<form')) {
          const removeExternal = isExternalFormHandlerAction(form.action);
          const nextOpenTag = addBindAttributeToFormOpenTag(currentOpenTag, form.slug, removeExternal);
          if (nextOpenTag !== currentOpenTag) {
            updatedHtml =
              updatedHtml.slice(0, form.startOffset) + nextOpenTag + updatedHtml.slice(form.openTagEndOffset);
            fileFormsBound += 1;
          }
        }
      }
    }

    if (!/embed\.js/i.test(updatedHtml)) {
      const scriptTag = sameOrigin
        ? `<script src="/embed.js" data-vyplo-lang="${escapeHtml(safeLang)}" defer></script>`
        : `<script src="${escapeHtml(cleanUrl)}/embed.js" data-vyplo-site="${escapeHtml(cleanUrl)}" data-vyplo-lang="${escapeHtml(safeLang)}" defer></script>`;
      const lowerUpdated = updatedHtml.toLowerCase();
      const bodyCloseIdx = lowerUpdated.lastIndexOf('</body>');
      if (bodyCloseIdx !== -1) {
        updatedHtml = `${updatedHtml.slice(0, bodyCloseIdx)}  ${scriptTag}\n${updatedHtml.slice(bodyCloseIdx)}`;
      } else {
        updatedHtml = `${updatedHtml}\n${scriptTag}\n`;
      }
    }

    if (updatedHtml !== originalHtml) {
      const writeRes = writeSafeOutputFile(resolvedRoot, filePath, updatedHtml, { dryRun });
      filesBound += 1;
      formsBound += fileFormsBound;
      files.push({
        file: path.relative(resolvedRoot, filePath).replace(/\\/g, '/'),
        backupFile: `${path.relative(resolvedRoot, filePath).replace(/\\/g, '/')}.bak`,
        status: writeRes.status,
        formsBound: fileFormsBound,
      });
    } else {
      files.push({
        file: path.relative(resolvedRoot, filePath).replace(/\\/g, '/'),
        backupFile: null,
        status: 'already_configured',
        formsBound: 0,
      });
    }
  }

  return {
    status: dryRun ? (filesBound > 0 ? 'would_bind' : 'already_configured') : filesBound > 0 ? 'bound' : 'already_configured',
    filesBound,
    formsBound,
    files,
  };
}

const STATIC_BLOG_DIR_CANDIDATES = ['blog', 'posts', 'articles'];
const STATIC_BLOG_IGNORED_FILES = new Set(['index.html', 'index.htm', '404.html', 'post.html', 'page.html', 'category.html']);

function extractStaticCardCategoryLinear(card) {
  const lower = card.toLowerCase();
  let pos = 0;
  while (pos < card.length) {
    let bestIdx = -1;
    let bestTag = '';
    for (const tagName of ['span', 'a', 'div']) {
      const candidate = lower.indexOf(`<${tagName}`, pos);
      if (candidate !== -1 && (bestIdx === -1 || candidate < bestIdx)) {
        const nextCh = lower[candidate + 1 + tagName.length] || '';
        if (nextCh === '>' || nextCh === ' ' || nextCh === '\t' || nextCh === '\n' || nextCh === '\r' || nextCh === '/') {
          bestIdx = candidate;
          bestTag = tagName;
        }
      }
    }
    if (bestIdx === -1) break;
    // Scan to tag close respecting quotes
    let quote = '';
    let gt = -1;
    for (let k = bestIdx + 1 + bestTag.length; k < card.length; k += 1) {
      const ch = card[k];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = k;
        break;
      }
    }
    if (gt === -1) break;
    const openTag = card.slice(bestIdx, gt + 1);
    const classM = openTag.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const classVal = classM ? (classM[1] ?? classM[2] ?? '') : '';
    if (/\b(?:card-category|article-category|category)\b/i.test(classVal)) {
      const closeIdx = lower.indexOf(`</${bestTag}`, gt + 1);
      if (closeIdx !== -1) {
        return stripHtmlToText(card.slice(gt + 1, closeIdx)).trim();
      }
    }
    pos = gt + 1;
  }
  const dataCat = card.match(/\bdata-category\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  return dataCat ? String(dataCat[1] ?? dataCat[2] ?? '').trim() : '';
}

function scanArticleCardsLinear(html, dirName, categoryHints) {
  const lower = html.toLowerCase();
  const hrefRe = new RegExp(`href\\s*=\\s*["']/?${dirName}/([a-z0-9][a-z0-9_-]*)/?["']`, 'i');
  let pos = 0;
  while (pos < html.length) {
    const start = lower.indexOf('<article', pos);
    if (start === -1) break;
    const nextCh = lower[start + 8] || '';
    if (nextCh !== '>' && nextCh !== ' ' && nextCh !== '\t' && nextCh !== '\n' && nextCh !== '\r') {
      pos = start + 8;
      continue;
    }
    const end = lower.indexOf('</article', start + 8);
    if (end === -1) break;
    const closeGt = lower.indexOf('>', end + 9);
    const endIdx = closeGt !== -1 ? closeGt + 1 : end + 10;
    const card = html.slice(start, endIdx);
    const hrefM = card.match(hrefRe);
    if (hrefM) {
      const cardSlug = hrefM[1].toLowerCase();
      const catVal = extractStaticCardCategoryLinear(card);
      if (catVal && !categoryHints.has(cardSlug)) categoryHints.set(cardSlug, catVal);
    }
    pos = endIdx;
  }
}

/**
 * Strictly read-only detector for hand-coded static HTML blogs (e.g. `blog/<slug>/index.html` or `blog/<slug>.html`).
 * Never touches disk; ignores symlinks escaping `targetDir`.
 */
export function discoverStaticHtmlBlog(targetDir, { maxArticles = 500, maxBytes = 512 * 1024 } = {}) {
  const empty = {
    detected: false,
    blogDir: '',
    postUrlPattern: '',
    indexRelPath: '',
    sitemapRelPath: '',
    shellRelPath: '',
    articles: [],
    articleRelPaths: new Set(),
  };
  const resolvedRoot = path.resolve(String(targetDir || '.'));
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) return empty;

  for (const dirName of STATIC_BLOG_DIR_CANDIDATES) {
    const blogAbs = path.join(resolvedRoot, dirName);
    if (!fs.existsSync(blogAbs)) continue;
    try {
      const lst = fs.lstatSync(blogAbs);
      if (lst.isSymbolicLink() || !lst.isDirectory()) continue;
      if (!isContainedRealPath(resolvedRoot, blogAbs)) continue;
    } catch {
      continue;
    }

    // Parse optional `<blogDir>/index.html` (or sibling root `<blogDir>.html`) for slug -> category hints
    const categoryHints = new Map();
    let indexRelPath = '';
    for (const idxName of ['index.html', 'index.htm']) {
      const idxAbs = path.join(blogAbs, idxName);
      if (fs.existsSync(idxAbs) && isContainedRealPath(resolvedRoot, idxAbs)) {
        indexRelPath = `${dirName}/${idxName}`;
        try {
          const idxStat = lstatOrNull(idxAbs);
          if (idxStat && !idxStat.isSymbolicLink() && idxStat.isFile() && idxStat.size <= maxBytes * 2) {
            const idxHtml = fs.readFileSync(idxAbs, 'utf8');
            scanArticleCardsLinear(idxHtml, dirName, categoryHints);
          }
        } catch {}
        break;
      }
    }
    if (!indexRelPath) {
      for (const sibName of [`${dirName}.html`, `${dirName}.htm`]) {
        const sibAbs = path.join(resolvedRoot, sibName);
        if (!fs.existsSync(sibAbs) || !isContainedRealPath(resolvedRoot, sibAbs)) continue;
        const sibStat = lstatOrNull(sibAbs);
        if (!sibStat || sibStat.isSymbolicLink() || !sibStat.isFile() || sibStat.size > maxBytes * 2) continue;
        indexRelPath = sibName;
        try {
          const idxHtml = fs.readFileSync(sibAbs, 'utf8');
          scanArticleCardsLinear(idxHtml, dirName, categoryHints);
        } catch {}
        break;
      }
    }

    let sitemapRelPath = '';
    const smAbs = path.join(blogAbs, 'sitemap.xml');
    if (fs.existsSync(smAbs) && isContainedRealPath(resolvedRoot, smAbs)) {
      sitemapRelPath = `${dirName}/sitemap.xml`;
    }

    const articles = [];
    const articleRelPaths = new Set();
    let usesDirectoryUrls = false;
    let entries;
    try {
      entries = fs.readdirSync(blogAbs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      continue;
    }

    for (const ent of entries) {
      if (articles.length >= maxArticles) break;
      if (ent.isSymbolicLink() || ent.name.startsWith('.')) continue;
      let slug = '';
      let absHtml = '';
      let isDirStyle = false;

      if (ent.isDirectory()) {
        const subDir = path.join(blogAbs, ent.name);
        if (!isContainedRealPath(resolvedRoot, subDir)) continue;
        const candIdx = path.join(subDir, 'index.html');
        if (!fs.existsSync(candIdx) || !isContainedRealPath(resolvedRoot, candIdx)) continue;
        slug = ent.name.trim().toLowerCase();
        absHtml = candIdx;
        isDirStyle = true;
      } else if (ent.isFile()) {
        const low = ent.name.toLowerCase();
        if (!low.endsWith('.html') && !low.endsWith('.htm')) continue;
        if (STATIC_BLOG_IGNORED_FILES.has(low)) continue;
        absHtml = path.join(blogAbs, ent.name);
        if (!isContainedRealPath(resolvedRoot, absHtml)) continue;
        slug = low.replace(/\.html?$/, '');
      }
      if (!slug || !absHtml) continue;

      try {
        const st = fs.statSync(absHtml);
        if (!st.isFile() || st.size > maxBytes || st.size < 200) continue;
        const rawHtml = fs.readFileSync(absHtml, 'utf8');
        const looksLikeArticle =
          /<article\b/i.test(rawHtml) ||
          /\b(?:article-body|post-content|entry-content)\b/i.test(rawHtml) ||
          /"@type"\s*:\s*"(?:Article|BlogPosting|NewsArticle|HowTo)"/i.test(rawHtml);
        if (!looksLikeArticle) continue;
        const relPath = path.relative(resolvedRoot, absHtml).replace(/\\/g, '/');
        if (isDirStyle) usesDirectoryUrls = true;
        articles.push({
          slug,
          relPath,
          absPath: absHtml,
          categoryHint: categoryHints.get(slug) || '',
        });
        articleRelPaths.add(relPath);
      } catch {}
    }

    if (articles.length > 0) {
      return {
        detected: true,
        blogDir: dirName,
        postUrlPattern: usesDirectoryUrls ? `/${dirName}/{slug}/` : `/${dirName}/{slug}`,
        indexRelPath,
        sitemapRelPath,
        shellRelPath: articles[0].relPath,
        articles,
        articleRelPaths,
      };
    }
  }

  return empty;
}

/**
 * Scans public `.html` / `.htm` pages in `targetDir` (skipping `old/`, PHP dirs, dotfiles & Vyplo snippets).
 */
export function scanStaticHtmlPages(targetDir, options = {}) {
  return scanStaticHtmlPagesSync(targetDir, options);
}

/**
 * Registers detected static HTML pages into Vyplo's `content` (`post_type = 'page'`,
 * `template = 'static-file:<relPath>'`) & `content_translations` tables idempotently
 * (0 disk writes when `dryRun: true`). Preserves title, SEO meta, canonical, robots, and JSON-LD.
 */
export function importStaticHtmlPagesSync(
  targetDir,
  detectedPages,
  { defaultLang = 'en', siteMode = 'static_host', frontendUrl = '', dryRun = false, pkgRoot = DEFAULT_PKG_ROOT, dataDir = '', storageDir = '' } = {}
) {
  if (!Array.isArray(detectedPages) || detectedPages.length === 0) {
    return { status: 'no_pages', created: 0, skipped: 0, planned: 0, items: [] };
  }

  const resolvedRoot = path.resolve(String(targetDir || '.'));
  const resolvedPkgRoot = pkgRoot ? path.resolve(pkgRoot) : DEFAULT_PKG_ROOT;
  const resolvedDataDir = dataDir ? path.resolve(dataDir) : path.join(resolvedRoot, '.local-data');
  const resolvedStorageDir = storageDir ? path.resolve(storageDir) : path.join(resolvedRoot, 'storage');
  const safeLang = ADMIN_LANGS.includes(String(defaultLang || '').toLowerCase())
    ? String(defaultLang).toLowerCase()
    : 'en';
  const dbFilePath = path.join(resolvedDataDir, 'main.sqlite');

  let db = null;
  let created = 0;
  let skipped = 0;
  let planned = 0;
  const items = [];

  try {
    if (dryRun) {
      if (fs.existsSync(dbFilePath) && isSqliteFileMagic(dbFilePath)) {
        db = openSqliteReadOnlyNoMutate(dbFilePath);
      }
    } else {
      fs.mkdirSync(resolvedDataDir, { recursive: true });
      fs.mkdirSync(resolvedStorageDir, { recursive: true });
      const DatabaseSync = getDatabaseSync();
      db = new DatabaseSync(dbFilePath);
      const hasSettings = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'").get();
      if (!hasSettings) {
        const migrationPath = path.join(resolvedPkgRoot, 'migrations', '0001_core.sql');
        if (fs.existsSync(migrationPath)) {
          db.exec(fs.readFileSync(migrationPath, 'utf8'));
        }
      }
      migrateNodeDatabase(db);
      if (!hasSettings) {
        seedInitialSiteConfigSync(db, { defaultLang: safeLang, siteMode, frontendUrl, targetDir: resolvedRoot });
      }
      db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    }

    for (let idx = 0; idx < detectedPages.length; idx += 1) {
      const pg = detectedPages[idx];
      if (!pg || !pg.relPath) continue;
      const tplKey = formatStaticPageTemplate(pg.relPath);

      let exists = false;
      if (db) {
        try {
          const row = db.prepare("SELECT id FROM content WHERE post_type = 'page' AND template = ? LIMIT 1").get(tplKey);
          exists = Boolean(row);
        } catch {
          exists = false;
        }
      }

      if (exists) {
        skipped += 1;
        items.push({
          relPath: pg.relPath,
          publicUrl: pg.publicUrl,
          slug: pg.slug,
          title: pg.title,
          status: 'already_exists',
        });
        continue;
      }

      if (dryRun) {
        planned += 1;
        items.push({
          relPath: pg.relPath,
          publicUrl: pg.publicUrl,
          slug: pg.slug,
          title: pg.title,
          status: 'would_create',
        });
        continue;
      }

      // Resolve unique slug in content_translations(lang, slug)
      let baseSlug = String(pg.slug || 'page').trim().toLowerCase() || 'page';
      let finalSlug = baseSlug;
      let suffix = 2;
      while (db.prepare('SELECT id FROM content_translations WHERE lang = ? AND slug = ? LIMIT 1').get(safeLang, finalSlug)) {
        finalSlug = `${baseSlug}-${suffix}`;
        suffix += 1;
      }

      const ins = db
        .prepare(
          `INSERT INTO content (post_type, status, menu_order, template, published_at, created_at, updated_at)
           VALUES ('page', 'published', ?, ?, datetime('now'), datetime('now'), datetime('now'))`
        )
        .run(idx, tplKey);
      const cid = Number(ins.lastInsertRowid);

      db.prepare(
        `INSERT INTO content_translations
           (content_id, lang, slug, title, subtitle, summary, body_html, body_text,
            seo_title, seo_description, canonical_url, robots_index, robots_follow,
            schema_type, schema_data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      ).run(
        cid,
        safeLang,
        finalSlug,
        pg.title || finalSlug,
        pg.subtitle || '',
        pg.summary || '',
        pg.bodyHtml || '',
        pg.bodyText || '',
        pg.seoTitle || '',
        pg.seoDescription || '',
        pg.canonicalUrl || '',
        pg.robotsIndex === 0 ? 0 : 1,
        pg.robotsFollow === 0 ? 0 : 1,
        pg.schemaType || 'Article',
        pg.schemaDataJson || '{}'
      );

      created += 1;
      items.push({
        id: cid,
        relPath: pg.relPath,
        publicUrl: pg.publicUrl,
        slug: finalSlug,
        title: pg.title,
        status: 'created',
      });
    }

    const status = dryRun
      ? planned > 0
        ? 'would_create'
        : 'already_configured'
      : created > 0
        ? 'created'
        : 'already_configured';
    return { status, created, skipped, planned, items };
  } finally {
    if (db) {
      try { db.close(); } catch {}
    }
  }
}
