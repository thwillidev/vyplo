#!/usr/bin/env node
/**
 * Vyplo CLI — Zero-Dependency Command Line Interface
 * Commands:
 *   vyplo init       Interactive setup wizard (.env + AI coding agent MCP configs)
 *   vyplo connect    Attach Vyplo CMS to an existing frontend (Next.js, Vite/React, Astro, HTML)
 *   vyplo doctor     Run read-only health diagnostics (Node, env, proxy, Admin Bar, SQLite, MCP)
 *   vyplo import     Zero-SEO-Loss local & multi-CMS importer (MD/MDX, WXR XML, JSON, NDJSON, CSV, SQLite)
 *   vyplo verify     Post-migration SEO & diff auditor (301 redirects, meta tags, JSON-LD, images)
 *   vyplo start      Start the local Node.js server (node:sqlite + ./storage)
 *   vyplo demo       Launch instant local sandbox with DEMO_MODE=1
 *   vyplo deploy:cf  Guide and run Cloudflare D1, R2, and Wrangler Workers deployment
 *   vyplo types      Generate TypeScript definitions from a live Vyplo instance
 *   vyplo schema     Pull or push collections schema JSON for Git versioning
 *   vyplo reset-password  Emergency local admin password reset
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  c,
  createSpinner,
  err,
  getCliVersion,
  info,
  intro,
  noteBox,
  ok,
  outro,
  outroFail,
  outroWarn,
  printBanner,
  promptLabel,
  rail,
  renderProgressBar,
  step,
  warn,
} from './cli-ui.mjs';

const _require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const cliVersion = getCliVersion(pkgRoot);
const cwd = process.cwd();
const invokedBin = path.basename(process.argv[1] || '').toLowerCase();
const isCreateVyplo = invokedBin.includes('create-vyplo');
const rawCmd = process.argv[2] || '';
const isHelpFlag = rawCmd === 'help' || rawCmd === '--help' || rawCmd === '-h';
const isVersionFlag = rawCmd === '--version' || rawCmd === '-v' || rawCmd === 'version';
const cmd = isCreateVyplo && !isHelpFlag && !isVersionFlag ? 'init' : (rawCmd || 'help');

const SUPPORTED_LANGS = ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'];

function run(bin, args, opts = {}) {
  const res = spawnSync(bin, args, { stdio: 'inherit', shell: false, ...opts });
  if (res.signal === 'SIGINT') return 130;
  if (res.signal === 'SIGTERM') return 143;
  if (res.error) return 1;
  return res.status ?? 1;
}

function parseNodeVersion(raw = process.versions.node) {
  const match = String(raw || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return { major: 0, minor: 0, patch: 0, raw: String(raw || 'unknown') };
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    raw: `${match[1]}.${match[2]}.${match[3]}`,
  };
}

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

/**
 * Verifies built-in `node:sqlite` support before running local SQLite commands.
 * - Node < 22.5.0: exits 1 with a clear error directing users to Node.js 22.13+.
 * - Node 22.5.0..22.12.x: returns `['--experimental-sqlite']` for spawned child processes,
 *   or checks in-process availability and prints a clear hint if the flag is missing.
 * - Node >= 22.13.0: returns `[]` (unflagged built-in `node:sqlite`).
 */
function assertNodeSqliteSupport({ context = 'this command', inProcess = false } = {}) {
  const ver = parseNodeVersion(process.versions.node);
  const minExperimental = { major: 22, minor: 5, patch: 0 };
  const minUnflagged = { major: 22, minor: 13, patch: 0 };

  if (compareSemver(ver, minExperimental) < 0) {
    console.error(c.red(`Node.js v${ver.raw} is not supported for ${context}.`));
    console.error(
      c.dim('Vyplo requires Node.js 22.13+ for built-in node:sqlite (zero native addons). Upgrade at https://nodejs.org')
    );
    process.exit(1);
  }

  if (compareSemver(ver, minUnflagged) < 0) {
    if (inProcess) {
      let hasSqlite = false;
      try {
        _require('node:sqlite');
        hasSqlite = true;
      } catch {}
      if (!hasSqlite) {
        const quotedArgs = process.argv
          .slice(1)
          .map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg))
          .join(' ');
        console.error(
          c.amber(`Node.js v${ver.raw} requires --experimental-sqlite for built-in node:sqlite (Node.js 22.13+ enables it by default).`)
        );
        console.error(
          c.dim(`Re-run with: node --experimental-sqlite ${quotedArgs}  (or upgrade to Node.js 22.13+ at https://nodejs.org)`)
        );
        process.exit(1);
      }
      return [];
    }
    return ['--experimental-sqlite'];
  }

  return [];
}

function lstatOrNull(filePath) {
  try {
    return fs.lstatSync(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function readCwdDotEnv(dir) {
  const merged = {};
  for (const name of ['.env', '.env.local']) {
    const abs = path.join(dir, name);
    const st = lstatOrNull(abs);
    if (!st || st.isSymbolicLink() || !st.isFile() || st.size > 256 * 1024) continue;
    let raw = '';
    try {
      raw = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const clean = trimmed.startsWith('export ') ? trimmed.slice(7).trim() : trimmed;
      const eq = clean.indexOf('=');
      if (eq <= 0) continue;
      const key = clean.slice(0, eq).trim();
      let val = clean.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key) merged[key] = val;
    }
  }
  return merged;
}

function validateCliUrl(rawUrl, fallback = '') {
  const s = String(rawUrl || fallback || '').trim();
  if (!s || /[\u0000-\u001f\u007f]/.test(s)) {
    throw new Error('Invalid URL.');
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`Invalid URL: ${s}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${u.protocol}`);
  }
  if (u.username || u.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    host === '169.254.169.254' ||
    /^169\.254\.\d+\.\d+$/.test(host) ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === '168.63.129.16' ||
    host === '100.100.100.200'
  ) {
    throw new Error('Metadata hostnames are not allowed.');
  }
  return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
}

function assertSafeCliWritePath(baseDir, filePath) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) {
    throw new Error('Refusing invalid output path.');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, filePath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  const isInsideBase = !rel.startsWith('..') && !path.isAbsolute(rel);

  if (isInsideBase) {
    const segments = rel.split(path.sep).filter(Boolean);
    let cursor = resolvedBase;
    for (let i = 0; i < segments.length; i += 1) {
      cursor = path.join(cursor, segments[i]);
      const st = lstatOrNull(cursor);
      if (!st) break;
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing to write through symbolic link: ${cursor}`);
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

  const leafStat = lstatOrNull(resolvedTarget);
  if (leafStat) {
    if (leafStat.isSymbolicLink()) {
      throw new Error(`Refusing to write ${resolvedTarget} through a symbolic link.`);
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

function getArgFlag(name, fallback = '') {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('-')) {
    return String(process.argv[idx + 1]).trim();
  }
  const prefix = `${name}=`;
  const eqArg = process.argv.find((a) => a.startsWith(prefix));
  if (eqArg) return eqArg.slice(prefix.length).trim();
  return fallback;
}

function hasFlag(...names) {
  return names.some((n) => process.argv.includes(n));
}

function getInitPositionalDir() {
  const valueFlags = new Set(['--runtime', '--lang', '--starter', '--agent', '--port', '--url']);
  const startIdx = isCreateVyplo && rawCmd !== 'init' ? 2 : 3;
  for (let i = startIdx; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (valueFlags.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) continue;
    return arg.trim();
  }
  return '';
}

function safeWriteFile(filePath, content, { force = false, mode = undefined, baseDir = cwd } = {}) {
  let safeTarget;
  try {
    safeTarget = assertSafeCliWritePath(baseDir, filePath);
  } catch (err) {
    return { status: 'error', error: err.message };
  }
  const preStat = lstatOrNull(safeTarget);
  if (preStat) {
    if (preStat.isSymbolicLink()) {
      return { status: 'error', error: `Refusing to write ${safeTarget} through a symbolic link.` };
    }
    if (preStat.isDirectory()) {
      return { status: 'error', error: `Refusing to overwrite directory: ${safeTarget}` };
    }
    if (!force) {
      return { status: 'skipped' };
    }
  }
  fs.mkdirSync(path.dirname(safeTarget), { recursive: true });
  const leafRecheck = lstatOrNull(safeTarget);
  if (leafRecheck && leafRecheck.isSymbolicLink()) {
    return { status: 'error', error: `Refusing to write ${safeTarget} through a symbolic link.` };
  }
  const writeOpts = { encoding: 'utf8', flag: force ? 'w' : 'wx' };
  if (mode !== undefined) writeOpts.mode = mode;
  fs.writeFileSync(safeTarget, content, writeOpts);
  if (mode !== undefined) {
    try { fs.chmodSync(safeTarget, mode); } catch {}
  }
  return { status: 'created' };
}

function buildEnvContent({ port, siteUrl, defaultLang, runtime, starter, sessionSecret, ipSalt }) {
  return [
    '# Vyplo Environment Configuration',
    `PORT=${port}`,
    `SITE_URL=${siteUrl}`,
    `DEFAULT_LANG=${defaultLang}`,
    `VYPLO_RUNTIME=${runtime}`,
    `VYPLO_STARTER=${starter}`,
    `SESSION_SECRET=${sessionSecret}`,
    `IP_SALT=${ipSalt}`,
    '',
    '# Optional AI Provider Keys (can also be configured in /admin/connectors)',
    'GEMINI_API_KEY=',
    'OPENAI_API_KEY=',
    'ANTHROPIC_API_KEY=',
    '',
  ].join('\n');
}

function buildMcpJson(siteUrl) {
  return JSON.stringify(
    {
      mcpServers: {
        vyplo: {
          url: `${siteUrl}/mcp`,
          headers: {
            Authorization: 'Bearer vy_REPLACE_WITH_YOUR_API_TOKEN',
          },
        },
      },
    },
    null,
    2
  ) + '\n';
}

function buildAgentsMd({ siteUrl, defaultLang, runtime }) {
  return [
    '# Vyplo AI Agent Guide',
    '',
    `This project connects to **Vyplo** (Zero-Dependency Edge & AI-Native CMS) at \`${siteUrl}\` (default language: \`${defaultLang}\`, runtime: \`${runtime}\`).`,
    '',
    '## Quick Integration Paths',
    '',
    '1. **Native Remote MCP Server (`POST /mcp`)**',
    `   - Endpoint: \`${siteUrl}/mcp\``,
    '   - Generate a Bearer token (`vy_...`) in `/admin/profile` and place it in `.mcp.json` or `.cursor/mcp.json`.',
    '   - Core tools (14): `vyplo_list_posts`, `vyplo_get_post`, `vyplo_create_post`, `vyplo_update_post`, `vyplo_delete_post`, `vyplo_list_pages`, `vyplo_get_page`, `vyplo_create_page`, `vyplo_update_page`, `vyplo_list_media`, `vyplo_upload_media_url`, `vyplo_get_settings`, `vyplo_update_settings`, `vyplo_get_integration_guide`.',
    '',
    '2. **Headless REST API v1 & OpenAPI 3.1**',
    `   - OpenAPI Spec: \`${siteUrl}/api/v1/openapi.json\``,
    `   - Live AI Context: \`${siteUrl}/llms.txt\``,
    `   - Public reads: \`GET ${siteUrl}/api/v1/posts?lang=${defaultLang}\`, \`GET ${siteUrl}/api/v1/pages?lang=${defaultLang}\``,
    '',
    '3. **Universal Drop-In Embed (`/embed.js`)**',
    '```html',
    `<div data-vyplo="my-post-slug:body_html"></div>`,
    `<script src="${siteUrl}/embed.js" data-vyplo-site="${siteUrl}" defer></script>`,
    '```',
    '',
  ].join('\n');
}

function buildClaudeMd({ siteUrl, defaultLang, runtime }) {
  return [
    '# CLAUDE.md — Vyplo CMS Workspace',
    '',
    `You are working with a **Vyplo** CMS instance at \`${siteUrl}\` (default language: \`${defaultLang}\`, target runtime: \`${runtime}\`).`,
    '',
    '## MCP Configuration',
    '- `.mcp.json` is pre-configured for the Vyplo Remote MCP server (`POST /mcp`).',
    '- Replace `vy_REPLACE_WITH_YOUR_API_TOKEN` with a token generated in `/admin/profile`.',
    '- Call `vyplo_get_integration_guide` first to inspect live site URL, languages, and published slugs.',
    '',
    '## Key Endpoints',
    `- Admin Panel: \`${siteUrl}/admin\``,
    `- OpenAPI 3.1 Spec: \`${siteUrl}/api/v1/openapi.json\``,
    `- LLM Context: \`${siteUrl}/llms.txt\``,
    `- Universal Embed: \`${siteUrl}/embed.js\``,
    '',
  ].join('\n');
}

function normalizeChoice(raw, map, fallback) {
  const key = String(raw || '').trim().toLowerCase();
  if (!key) return fallback;
  return map[key] || fallback;
}

async function askChoice(rl, promptText, validMap, fallback) {
  while (true) {
    const answer = await rl.question(promptText);
    const trimmed = String(answer || '').trim().toLowerCase();
    if (!trimmed) return fallback;
    if (validMap[trimmed]) return validMap[trimmed];
    warn(`Please enter one of: ${Object.keys(validMap).join(', ')}`);
  }
}

async function cmdInit() {
  if (hasFlag('--help', '-h')) {
    printBanner(cliVersion, 'Interactive Setup Wizard (.env + AI Agent MCP)');
    intro('Usage: vyplo init [dir] [options]', 'Non-interactive & CI ready');
    noteBox('Init Options', [
      `${c.mint('--yes, -y')}                               Accept defaults without prompting`,
      `${c.mint('--force')}                                 Overwrite existing .env or agent files`,
      `${c.mint('--runtime <node|cloudflare>')}             Target deployment runtime (default: node)`,
      `${c.mint('--lang <en|fr|ar|es|pt|zh|ja|de>')}        Default site language (default: en)`,
      `${c.mint('--starter <demo|clean>')}                  Starter content preset (default: demo)`,
      `${c.mint('--port <PORT>')}                           Local HTTP server port (default: 8787)`,
      `${c.mint('--url <URL>')}                             Explicit SITE_URL override`,
      `${c.mint('--agent <cursor|claude|antigravity|all|none>')}  Generate MCP configs`,
    ]);
    outro('Example: npx vyplo init my-site --yes --agent all');
    return;
  }
  const force = hasFlag('--force');
  const yesMode = hasFlag('--yes', '-y');
  const interactive = !yesMode && Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY);

  const positionalDir = getInitPositionalDir();
  const flagRuntime = normalizeChoice(
    getArgFlag('--runtime', ''),
    { node: 'node', nodejs: 'node', '1': 'node', cf: 'cloudflare', cloudflare: 'cloudflare', workers: 'cloudflare', '2': 'cloudflare' },
    'node'
  );
  const rawFlagLang = getArgFlag('--lang', 'en').toLowerCase();
  const flagLang = SUPPORTED_LANGS.includes(rawFlagLang) ? rawFlagLang : 'en';
  const flagStarter = normalizeChoice(
    getArgFlag('--starter', ''),
    { demo: 'demo', vylolo: 'demo', '1': 'demo', clean: 'clean', empty: 'clean', '2': 'clean' },
    'demo'
  );
  const flagAgent = normalizeChoice(
    getArgFlag('--agent', ''),
    {
      cursor: 'cursor', '1': 'cursor',
      claude: 'claude', 'claude-code': 'claude', '2': 'claude',
      antigravity: 'antigravity', windsurf: 'antigravity', '3': 'antigravity',
      all: 'all', '4': 'all',
      none: 'none', '5': 'none',
    },
    'none'
  );
  const rawFlagUrl = getArgFlag('--url', '');
  const rawPortArg = getArgFlag('--port', '');
  let initUrlOverride = '';
  let parsedUrlPort = '';
  if (rawFlagUrl) {
    try {
      initUrlOverride = validateCliUrl(rawFlagUrl);
      const u = new URL(initUrlOverride);
      if (u.port) parsedUrlPort = u.port;
    } catch (errObj) {
      console.error(c.red(errObj.message));
      process.exit(1);
    }
  }
  const rawPort = Number(rawPortArg || parsedUrlPort || process.env.PORT || '8787');
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 8787;

  let targetDirInput = positionalDir || '.';
  let runtime = flagRuntime;
  let defaultLang = flagLang;
  let starter = flagStarter;
  let agent = flagAgent;

  if (interactive) {
    printBanner(cliVersion, 'Zero-Dependency Edge & AI-Native CMS Setup');
    intro('Vyplo Workspace Setup Wizard', '5 quick steps');
    noteBox('Security & Portability', [
      'Generates cryptographic SESSION_SECRET & IP_SALT in .env (mode 0600).',
      'Runs identically on Node.js 22+ (SQLite) or Cloudflare Workers (D1 + R2).',
    ]);

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      // Step 1: Target directory
      step('Target directory / project name', 'Step 1 of 5');
      rail(renderProgressBar(1, 5, 'Workspace location'));
      const dirAns = await rl.question(promptLabel('Directory', targetDirInput));
      if (dirAns.trim()) targetDirInput = dirAns.trim();

      // Step 2: Target runtime
      step('Target runtime', 'Step 2 of 5');
      rail(renderProgressBar(2, 5, 'Execution target'));
      rail(`${c.emerald('1)')} Node.js 22+ ${c.dim('(Built-in SQLite + Local Disk, instant)')}`);
      rail(`${c.emerald('2)')} Cloudflare Workers ${c.dim('(Edge D1 + R2 + Workers AI)')}`);
      runtime = await askChoice(
        rl,
        promptLabel('Choose [1-2]', '1'),
        { '1': 'node', node: 'node', nodejs: 'node', '2': 'cloudflare', cf: 'cloudflare', cloudflare: 'cloudflare', workers: 'cloudflare' },
        'node'
      );

      // Step 3: Default language
      step('Default language', 'Step 3 of 5');
      rail(renderProgressBar(3, 5, 'Content locale'));
      rail(`${c.dim('Available:')} ${SUPPORTED_LANGS.join(', ')}`);
      const langMap = Object.fromEntries(SUPPORTED_LANGS.map((l) => [l, l]));
      defaultLang = await askChoice(rl, promptLabel('Language', defaultLang), langMap, defaultLang);

      // Step 4: Starter mode
      step('Starter mode', 'Step 4 of 5');
      rail(renderProgressBar(4, 5, 'Initial content'));
      rail(`${c.emerald('1)')} Demo content ${c.dim('(Vylolo starter: 8 languages, portfolio & menus)')}`);
      rail(`${c.emerald('2)')} Clean empty site ${c.dim('(Blank workspace)')}`);
      starter = await askChoice(
        rl,
        promptLabel('Choose [1-2]', '1'),
        { '1': 'demo', demo: 'demo', vylolo: 'demo', '2': 'clean', clean: 'clean', empty: 'clean' },
        'demo'
      );

      // Step 5: AI Coding Agent Integration
      step('AI Coding Agent Integration', 'Step 5 of 5 · Native MCP + Guides');
      rail(renderProgressBar(5, 5, 'AI developer tools'));
      rail(`${c.emerald('1)')} Cursor ${c.dim('(.cursor/mcp.json + AGENTS.md)')}`);
      rail(`${c.emerald('2)')} Claude Code ${c.dim('(.mcp.json + CLAUDE.md)')}`);
      rail(`${c.emerald('3)')} Antigravity / Windsurf ${c.dim('(.mcp.json + AGENTS.md)')}`);
      rail(`${c.emerald('4)')} All agents ${c.dim('(Cursor + Claude Code + Antigravity/Windsurf)')}`);
      rail(`${c.emerald('5)')} None`);
      agent = await askChoice(
        rl,
        promptLabel('Choose [1-5]', '4'),
        {
          '1': 'cursor', cursor: 'cursor',
          '2': 'claude', claude: 'claude', 'claude-code': 'claude',
          '3': 'antigravity', antigravity: 'antigravity', windsurf: 'antigravity',
          '4': 'all', all: 'all',
          '5': 'none', none: 'none',
        },
        'all'
      );
    } catch (errObj) {
      if (errObj?.name === 'AbortError' || errObj?.code === 'ERR_USE_AFTER_CLOSE') {
        outroWarn('Setup cancelled.');
        process.exit(130);
      }
      throw errObj;
    } finally {
      rl.close();
    }
  }

  if (targetDirInput.includes('\0')) {
    console.error(c.red('Invalid target directory path.'));
    process.exit(1);
  }

  const targetDir = path.resolve(cwd, targetDirInput);
  const targetDirStat = lstatOrNull(targetDir);
  if (targetDirStat && targetDirStat.isSymbolicLink()) {
    console.error(c.red(`Refusing to initialize inside symbolic link directory: ${targetDir}`));
    process.exit(1);
  }
  fs.mkdirSync(targetDir, { recursive: true });

  const siteUrl = initUrlOverride || `http://localhost:${port}`;
  const sessionSecret = crypto.randomBytes(32).toString('hex');
  const ipSalt = crypto.randomBytes(16).toString('hex');

  const filesToWrite = [
    {
      rel: '.env',
      content: buildEnvContent({ port, siteUrl, defaultLang, runtime, starter, sessionSecret, ipSalt }),
      mode: 0o600,
    },
  ];

  const mcpJson = buildMcpJson(siteUrl);
  const agentsMd = buildAgentsMd({ siteUrl, defaultLang, runtime });
  const claudeMd = buildClaudeMd({ siteUrl, defaultLang, runtime });

  if (agent === 'cursor' || agent === 'all') {
    filesToWrite.push({ rel: path.join('.cursor', 'mcp.json'), content: mcpJson, mode: 0o600 });
  }
  if (agent === 'claude' || agent === 'antigravity' || agent === 'all') {
    filesToWrite.push({ rel: '.mcp.json', content: mcpJson, mode: 0o600 });
  }
  if (agent === 'cursor' || agent === 'antigravity' || agent === 'all') {
    filesToWrite.push({ rel: 'AGENTS.md', content: agentsMd });
  }
  if (agent === 'claude' || agent === 'all') {
    filesToWrite.push({ rel: 'CLAUDE.md', content: claudeMd });
  }

  const results = [];
  for (const item of filesToWrite) {
    const absPath = path.join(targetDir, item.rel);
    const res = safeWriteFile(absPath, item.content, { force, mode: item.mode, baseDir: targetDir });
    if (res.status === 'error') {
      console.error(c.red(res.error));
      process.exit(1);
    }
    results.push({ rel: item.rel.replace(/\\/g, '/'), status: res.status });
  }

  // Output summary
  if (!interactive && results.length === 1 && results[0].rel === '.env' && results[0].status === 'skipped') {
    console.log('.env already exists. Pass --force to overwrite.');
    return;
  }

  if (!interactive) {
    printBanner(cliVersion, 'Zero-Dependency Edge & AI-Native CMS Setup');
    intro('Vyplo Workspace Setup', targetDir);
  }

  step('Generated Workspace Files', `${results.length} item(s)`);
  rail(renderProgressBar(results.length, results.length, 'Workspace initialized'));

  for (const r of results) {
    if (r.status === 'created') {
      const extra = r.rel === '.env' ? c.dim(' (mode 0600, cryptographic SESSION_SECRET & IP_SALT)') : '';
      ok(`Created ${c.bold(r.rel)}${extra}`);
    } else {
      warn(`Skipped ${c.bold(r.rel)} ${c.dim('(already exists; pass --force to overwrite)')}`);
    }
  }

  noteBox('Workspace Summary', [
    `${c.dim('Directory :')} ${targetDir}`,
    `${c.dim('Runtime   :')} ${runtime === 'cloudflare' ? 'Cloudflare Workers (D1 + R2 + Workers AI)' : 'Node.js 22+ (Built-in SQLite + Local Disk)'}`,
    `${c.dim('Language  :')} ${defaultLang}  ${c.slate('|')}  ${c.dim('Starter:')} ${starter === 'demo' ? 'Vylolo Demo' : 'Clean Empty'}`,
    `${c.dim('Site URL  :')} ${c.mint(siteUrl)}`,
  ]);

  let hasPkgStartScript = false;
  const targetPkgPath = path.join(targetDir, 'package.json');
  const targetPkgStat = lstatOrNull(targetPkgPath);
  if (targetPkgStat && !targetPkgStat.isSymbolicLink() && targetPkgStat.isFile()) {
    try {
      const parsedPkg = JSON.parse(fs.readFileSync(targetPkgPath, 'utf8'));
      if (
        parsedPkg &&
        typeof parsedPkg === 'object' &&
        typeof parsedPkg.scripts?.start === 'string' &&
        parsedPkg.scripts.start.trim()
      ) {
        hasPkgStartScript = true;
      }
    } catch {}
  }

  const hasWranglerConfig = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'].some((f) => {
    const st = lstatOrNull(path.join(targetDir, f));
    return Boolean(st && !st.isSymbolicLink() && st.isFile());
  });

  const nextSteps = [];
  const relDir = path.relative(cwd, targetDir);
  if (relDir && relDir !== '.') {
    nextSteps.push(`${c.emerald('▸')} cd ${relDir}`);
  }
  if (runtime === 'cloudflare') {
    if (hasWranglerConfig) {
      nextSteps.push(`${c.emerald('▸')} npx wrangler dev          ${c.dim('# Start local Cloudflare Workers preview')}`);
      nextSteps.push(`${c.emerald('▸')} npm run deploy:cf         ${c.dim('# Provision D1 + R2 and deploy to Edge (or: node bin/cli.js deploy:cf)')}`);
    } else {
      nextSteps.push(
        `${c.amber('!')} Cloudflare Workers deployment requires the Vyplo repository source (wrangler.jsonc + migrations/).`
      );
      nextSteps.push(
        `${c.emerald('▸')} git clone https://github.com/vyplocms/vyplo.git  ${c.dim('# Or use the 1-click Cloudflare Deploy button on GitHub')}`
      );
      nextSteps.push(
        `${c.emerald('▸')} npx vyplo start           ${c.dim('# Or start locally right now with Node.js 22.13+ SQLite')}`
      );
    }
  } else if (hasPkgStartScript) {
    nextSteps.push(`${c.emerald('▸')} npm start                 ${c.dim('# Or run: npx vyplo start')}`);
    if (starter === 'demo') {
      nextSteps.push(`${c.emerald('▸')} npx vyplo demo            ${c.dim('# Or launch instant DEMO_MODE sandbox')}`);
    }
  } else {
    nextSteps.push(`${c.emerald('▸')} npx vyplo start           ${c.dim('# Start standalone Node.js CMS server')}`);
    if (starter === 'demo') {
      nextSteps.push(`${c.emerald('▸')} npx vyplo demo            ${c.dim('# Or launch instant DEMO_MODE sandbox')}`);
    }
  }
  nextSteps.push(`${c.emerald('▸')} Open ${c.mint(`${siteUrl}/admin/setup`)}`);
  if (agent !== 'none') {
    nextSteps.push(`${c.emerald('▸')} Create an API token in ${c.mint('/admin/profile')} for your MCP config.`);
  }

  noteBox('Next Steps', nextSteps);
  outro('Vyplo Workspace Ready');
}

function cmdVersion() {
  console.log(`vyplo v${cliVersion}`);
}

function cmdStart() {
  if (hasFlag('--help', '-h')) {
    printBanner(cliVersion, 'Standalone Node.js Server');
    intro('Usage: vyplo start');
    noteBox('About', [
      'Starts the standalone Node.js Vyplo server using .env / .env.local',
      'in the current directory (built-in node:sqlite + local storage).',
    ]);
    outro('Example: npx vyplo start');
    return;
  }
  const sqliteNodeArgs = assertNodeSqliteSupport({ context: 'vyplo start' });
  const serverFile = path.join(pkgRoot, 'src', 'node-server.mjs');
  const dotEnv = readCwdDotEnv(cwd);
  const env = { ...process.env, VYPLO_CWD: cwd };
  // Never clobber VYPLO_DATA_DIR or VYPLO_STORAGE_DIR configured in .env / .env.local (e.g., Laravel .local-data/storage)
  if (!process.env.VYPLO_DATA_DIR && !dotEnv.VYPLO_DATA_DIR) {
    env.VYPLO_DATA_DIR = path.join(cwd, '.local-data');
  } else if (!process.env.VYPLO_DATA_DIR && dotEnv.VYPLO_DATA_DIR) {
    env.VYPLO_DATA_DIR = path.resolve(cwd, dotEnv.VYPLO_DATA_DIR);
  }
  if (!process.env.VYPLO_STORAGE_DIR && !dotEnv.VYPLO_STORAGE_DIR) {
    env.VYPLO_STORAGE_DIR = path.join(cwd, 'storage');
  } else if (!process.env.VYPLO_STORAGE_DIR && dotEnv.VYPLO_STORAGE_DIR) {
    env.VYPLO_STORAGE_DIR = path.resolve(cwd, dotEnv.VYPLO_STORAGE_DIR);
  }

  const effectivePort = env.VYPLO_PORT || env.PORT || dotEnv.VYPLO_PORT || dotEnv.PORT || '8787';
  const effectiveUrl = (env.SITE_URL || dotEnv.SITE_URL || `http://localhost:${effectivePort}`).replace(/\/+$/, '');
  printBanner(cliVersion, 'Standalone Node.js Server (node:sqlite + local disk)');
  intro('Starting Vyplo Server', cwd);
  noteBox('Local Runtime', [
    `${c.dim('Site URL    :')} ${c.mint(effectiveUrl)}`,
    `${c.dim('Admin Panel :')} ${c.mint(`${effectiveUrl}/admin`)}`,
    `${c.dim('Data Dir    :')} ${env.VYPLO_DATA_DIR}`,
    `${c.dim('Storage Dir :')} ${env.VYPLO_STORAGE_DIR}`,
    `${c.dim('Tip         :')} Press Ctrl+C to shut down gracefully`,
  ]);
  rail(c.dim('Booting HTTP server...'));
  console.log('');

  const code = run(process.execPath, [...sqliteNodeArgs, serverFile], { cwd, shell: false, env });
  process.exit(code);
}

function cmdDemo() {
  if (hasFlag('--help', '-h')) {
    printBanner(cliVersion, 'Instant Local Sandbox (DEMO_MODE=1)');
    intro('Usage: vyplo demo [--port 8787]');
    noteBox('About', [
      'Starts an isolated local DEMO_MODE=1 sandbox server.',
      'Stores demo data in .vyplo-demo-data & .vyplo-demo-storage.',
    ]);
    outro('Example: npx vyplo demo --port 8787');
    return;
  }
  const sqliteNodeArgs = assertNodeSqliteSupport({ context: 'vyplo demo' });
  const rawPort = Number(getArgFlag('--port', process.env.PORT || '8787'));
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 8787;
  const siteUrl = (process.env.SITE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const serverFile = path.join(pkgRoot, 'src', 'node-server.mjs');

  printBanner(cliVersion, 'Instant Local Sandbox (DEMO_MODE=1)');
  intro('Vyplo Demo Sandbox', `Port ${port}`);
  noteBox('Live Sandbox URLs', [
    `${c.emerald('▸')} ${c.dim('1-Click Login :')} ${c.mint(`${siteUrl}/demo`)}`,
    `${c.emerald('▸')} ${c.dim('Site URL      :')} ${c.mint(siteUrl)}`,
    `${c.emerald('▸')} ${c.dim('Admin URL     :')} ${c.mint(`${siteUrl}/admin`)}`,
    `${c.dim('Destructive security actions are disabled in Demo Sandbox mode.')}`,
  ]);
  rail(c.dim('Launching isolated sandbox server...'));
  console.log('');

  const code = run(process.execPath, [...sqliteNodeArgs, serverFile], {
    cwd,
    shell: false,
    env: {
      ...process.env,
      DEMO_MODE: '1',
      PORT: String(port),
      SITE_URL: siteUrl,
      VYPLO_CWD: cwd,
      VYPLO_DATA_DIR: process.env.VYPLO_DATA_DIR || path.join(cwd, '.vyplo-demo-data'),
      VYPLO_STORAGE_DIR: process.env.VYPLO_STORAGE_DIR || path.join(cwd, '.vyplo-demo-storage'),
    },
  });
  process.exit(code);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveWranglerCommand(args) {
  try {
    const wranglerEntry = _require.resolve('wrangler/bin/wrangler.js', { paths: [cwd, pkgRoot] });
    return { bin: process.execPath, argv: [wranglerEntry, ...args] };
  } catch {
    if (process.platform === 'win32') {
      return {
        bin: process.env.ComSpec || 'cmd.exe',
        argv: ['/d', '/s', '/c', 'npx.cmd', '-y', 'wrangler', ...args],
      };
    }
    return { bin: 'npx', argv: ['-y', 'wrangler', ...args] };
  }
}

function runWranglerArgs(args, opts = {}) {
  const { bin, argv } = resolveWranglerCommand(args);
  return run(bin, argv, { cwd, ...opts });
}

function runWranglerCapture(args, { input = undefined, hideBanner = true, env: extraEnv = {} } = {}) {
  const { bin, argv } = resolveWranglerCommand(args);
  const env = { ...process.env, ...extraEnv };
  if (hideBanner) env.WRANGLER_HIDE_BANNER = 'true';
  const res = spawnSync(bin, argv, {
    cwd,
    shell: false,
    encoding: 'utf8',
    input,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stdout = String(res.stdout || '');
  const stderr = String(res.stderr || '');
  if (res.signal === 'SIGINT') return { status: 130, stdout, stderr, output: `${stdout}\n${stderr}` };
  if (res.signal === 'SIGTERM') return { status: 143, stdout, stderr, output: `${stdout}\n${stderr}` };
  if (res.error) return { status: 1, stdout, stderr: `${stderr}\n${res.error.message}`.trim(), output: `${stdout}\n${stderr}\n${res.error.message}` };
  return { status: res.status ?? 1, stdout, stderr, output: `${stdout}\n${stderr}` };
}

function stripAnsi(str) {
  return String(str || '').replace(/\u001b\[[0-9;]*m/g, '');
}

function stripJsoncComments(raw) {
  const s = String(raw || '');
  let out = '';
  let inString = false;
  let escape = false;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    const next = s[i + 1];
    if (inString) {
      out += ch;
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < s.length && s[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isPlaceholderD1Id(id) {
  const clean = String(id || '').trim();
  if (!clean) return true;
  if (/REPLACE_WITH_/i.test(clean)) return true;
  return !UUID_PATTERN.test(clean);
}

function extractD1DatabaseId(rawOutput) {
  const text = stripAnsi(rawOutput);
  const patterns = [
    /"database_id"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i,
    /\bdatabase_id\s*=\s*["']([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})["']/i,
    /"uuid"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i,
  ];
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m?.[1]) return m[1];
  }
  const allUuids = [...new Set(text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [])];
  if (allUuids.length === 1) return allUuids[0];
  return '';
}

function extractJsonArrayFromWrangler(rawOutput) {
  const text = stripAnsi(rawOutput).trim();
  if (!text) return null;
  try {
    const direct = JSON.parse(text);
    if (Array.isArray(direct)) return direct;
  } catch {}
  const opens = [];
  const closes = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '[' && (i === 0 || text[i - 1] === '\n' || text[i - 1] === '\r')) {
      opens.push(i);
    } else if (ch === ']' && (i === text.length - 1 || text[i + 1] === '\n' || text[i + 1] === '\r')) {
      closes.push(i);
    }
  }
  for (let oi = 0; oi < opens.length; oi += 1) {
    for (let ci = closes.length - 1; ci >= 0; ci -= 1) {
      if (closes[ci] <= opens[oi]) break;
      try {
        const parsed = JSON.parse(text.slice(opens[oi], closes[ci] + 1));
        if (Array.isArray(parsed)) return parsed;
      } catch {}
    }
  }
  return null;
}

function readWranglerDeployConfig(configPath, envName = '') {
  const raw = fs.readFileSync(configPath, 'utf8');
  const ext = path.extname(configPath).toLowerCase();

  if (ext === '.toml') {
    const pick = (sectionText, key) => {
      const m = sectionText.match(new RegExp(`^\\s*${escapeRegExp(key)}\\s*=\\s*["']([^"']+)["']`, 'm'));
      return m ? m[1].trim() : '';
    };
    let scope = raw;
    let hasEnvs = /^\[env\.[^\]]+\]/m.test(raw);
    if (envName) {
      const envHeader = new RegExp(`^\\[env\\.${escapeRegExp(envName)}(?:\\.|\\])`, 'm');
      if (!envHeader.test(raw)) {
        return { ok: false, error: `Environment "${envName}" was not found in ${path.basename(configPath)}.` };
      }
      const idx = raw.search(envHeader);
      scope = raw.slice(idx);
    }
    return {
      ok: true,
      format: 'toml',
      hasEnvs,
      availableEnvs: [...new Set([...raw.matchAll(/^\[env\.([a-zA-Z0-9_-]+)/gm)].map((m) => m[1]))],
      workerName: pick(scope, 'name') || pick(raw, 'name') || 'vyplo',
      dbName: pick(scope, 'database_name') || 'vyplo-db',
      dbId: pick(scope, 'database_id') || '',
      migrationsDir: pick(scope, 'migrations_dir') || 'migrations',
      bucketName: pick(scope, 'bucket_name') || 'vyplo-media',
      siteUrl: pick(scope, 'SITE_URL') || '',
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(stripJsoncComments(raw));
  } catch (errObj) {
    return { ok: false, error: `Failed to parse ${path.basename(configPath)}: ${errObj?.message || errObj}` };
  }
  const availableEnvs =
    parsed?.env && typeof parsed.env === 'object' ? Object.keys(parsed.env) : [];
  const hasEnvs = availableEnvs.length > 0;
  let target = parsed;
  if (envName) {
    if (!parsed?.env || !Object.prototype.hasOwnProperty.call(parsed.env, envName)) {
      const envHint = availableEnvs.length ? ` Available: ${availableEnvs.join(', ')}` : '';
      return {
        ok: false,
        error: `Environment "${envName}" is not defined in ${path.basename(configPath)}.${envHint}`,
      };
    }
    target = parsed.env[envName] || {};
  }
  const d1List = Array.isArray(target?.d1_databases)
    ? target.d1_databases
    : Array.isArray(parsed?.d1_databases)
    ? parsed.d1_databases
    : [];
  const d1Entry = d1List.find((d) => d?.binding === 'DB') || d1List[0] || {};
  const r2List = Array.isArray(target?.r2_buckets)
    ? target.r2_buckets
    : Array.isArray(parsed?.r2_buckets)
    ? parsed.r2_buckets
    : [];
  const r2Entry = r2List.find((b) => b?.binding === 'MEDIA_BUCKET') || r2List[0] || {};

  return {
    ok: true,
    format: ext === '.json' ? 'json' : 'jsonc',
    hasEnvs,
    availableEnvs,
    workerName: String(target?.name || parsed?.name || 'vyplo').trim(),
    dbName: String(d1Entry.database_name || 'vyplo-db').trim(),
    dbId: String(d1Entry.database_id || '').trim(),
    migrationsDir: String(d1Entry.migrations_dir || 'migrations').trim(),
    bucketName: String(r2Entry.bucket_name || 'vyplo-media').trim(),
    siteUrl: String(target?.vars?.SITE_URL || parsed?.vars?.SITE_URL || '').trim(),
  };
}

function updateWranglerD1Id(configPath, { dbName, oldId, newUuid }) {
  if (!UUID_PATTERN.test(String(newUuid || '').trim())) {
    return { updated: false, error: 'Invalid D1 database UUID.' };
  }
  let safeTarget;
  try {
    safeTarget = assertSafeCliWritePath(cwd, configPath);
  } catch (errObj) {
    return { updated: false, error: errObj.message };
  }
  const raw = fs.readFileSync(safeTarget, 'utf8');
  const escapedDb = escapeRegExp(dbName);
  const ext = path.extname(safeTarget).toLowerCase();
  let updated = raw;

  if (ext === '.toml') {
    const forward = new RegExp(
      `(database_name\\s*=\\s*["']${escapedDb}["'][\\s\\S]{0,400}?database_id\\s*=\\s*["'])([^"']*)(["'])`
    );
    const backward = new RegExp(
      `(database_id\\s*=\\s*["'])([^"']*)(["'][\\s\\S]{0,400}?database_name\\s*=\\s*["']${escapedDb}["'])`
    );
    if (forward.test(updated)) {
      updated = updated.replace(forward, `$1${newUuid}$3`);
    } else if (backward.test(updated)) {
      updated = updated.replace(backward, `$1${newUuid}$3`);
    }
  } else {
    const forward = new RegExp(
      `("database_name"\\s*:\\s*"${escapedDb}"[\\s\\S]{0,400}?"database_id"\\s*:\\s*")([^"]*)(")`
    );
    const backward = new RegExp(
      `("database_id"\\s*:\\s*")([^"]*)("[\\s\\S]{0,400}?"database_name"\\s*:\\s*"${escapedDb}")`
    );
    if (forward.test(updated)) {
      updated = updated.replace(forward, `$1${newUuid}$3`);
    } else if (backward.test(updated)) {
      updated = updated.replace(backward, `$1${newUuid}$3`);
    }
  }

  if (updated === raw && oldId && /REPLACE_WITH_/i.test(oldId)) {
    const exactPlaceholder = new RegExp(escapeRegExp(oldId), 'g');
    const matches = raw.match(exactPlaceholder) || [];
    if (matches.length === 1) {
      updated = raw.replace(oldId, newUuid);
    }
  }

  if (updated === raw) {
    return { updated: false, error: 'Could not locate matching database_id entry to update.' };
  }
  fs.writeFileSync(safeTarget, updated, 'utf8');
  return { updated: true };
}

function cmdDeployCf() {
  if (hasFlag('--help', '-h')) {
    printBanner(cliVersion, 'Cloudflare Workers Edge Deployment');
    intro('Usage: npm run deploy:cf -- [options]', 'or: node bin/cli.js deploy:cf [options]');
    noteBox('Deployment Steps', [
      '1. Ensures Cloudflare D1 database exists and syncs database_id into wrangler.jsonc',
      '2. Ensures Cloudflare R2 media bucket exists',
      '3. Applies all SQL migrations from migrations/ to remote D1',
      '4. Deploys Vyplo Worker to the global Edge via Wrangler',
      '5. Verifies or auto-provisions cryptographic SESSION_SECRET on the Worker',
    ]);
    noteBox('Options', [
      `${c.mint('--env <name>, -e <name>')}  Deploy a named Wrangler environment (e.g. staging)`,
      `${c.mint('--dry-run')}                Validate config, migrations & Worker bundle locally only`,
      `${c.mint('--yes, -y')}                Skip interactive D1 migration confirmation prompt`,
      `${c.mint('--skip-secret')}            Skip automatic SESSION_SECRET provisioning check`,
      `${c.mint('--help, -h')}               Show this help message`,
    ]);
    outro('Example: npm run deploy:cf  (requires wrangler.jsonc in cloned Vyplo repo)');
    return;
  }

  const envName = getArgFlag('--env', '') || getArgFlag('-e', '');
  if (envName && !/^[a-zA-Z0-9_-]{1,64}$/.test(envName)) {
    console.error(c.red(`Invalid --env name: "${envName}" (expected letters, digits, hyphens, underscores).`));
    process.exit(1);
  }
  const dryRun = hasFlag('--dry-run');
  const yesMode = hasFlag('--yes', '-y');
  const skipSecret = hasFlag('--skip-secret');

  const wranglerConfig = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml']
    .map((f) => path.join(cwd, f))
    .find((p) => {
      const st = lstatOrNull(p);
      return Boolean(st && !st.isSymbolicLink() && st.isFile());
    });
  if (!wranglerConfig) {
    console.error(c.red('Missing wrangler.jsonc (or wrangler.toml) in current directory.'));
    console.error(c.dim('Cloudflare Workers deployment requires the Vyplo repository source (wrangler.jsonc + migrations/).'));
    console.error(c.dim('Run: git clone https://github.com/vyplocms/vyplo.git (or use the 1-click Cloudflare Deploy button).'));
    process.exit(1);
  }

  const cfg = readWranglerDeployConfig(wranglerConfig, envName);
  if (!cfg.ok) {
    console.error(c.red(cfg.error));
    process.exit(1);
  }

  const migrationsPath = path.resolve(cwd, cfg.migrationsDir);
  const migStat = lstatOrNull(migrationsPath);
  const migrationFiles =
    migStat && !migStat.isSymbolicLink() && migStat.isDirectory()
      ? fs.readdirSync(migrationsPath).filter((f) => f.endsWith('.sql')).sort()
      : [];
  if (migrationFiles.length === 0) {
    console.error(c.red(`No SQL migration files found in ${migrationsPath}.`));
    console.error(c.dim('Ensure the Vyplo migrations/ directory is present before deploying to Cloudflare D1.'));
    process.exit(1);
  }

  const wranglerEnvArgs = envName ? ['--env', envName] : cfg.hasEnvs ? ['--env='] : [];
  const envLabel = envName || 'production (default)';

  printBanner(cliVersion, 'Cloudflare Workers Edge Deployment (D1 + R2)');
  intro(
    dryRun ? 'Cloudflare Workers Dry-Run Verification' : 'Cloudflare Workers Deployment',
    `${path.basename(wranglerConfig)} · ${envLabel}`
  );

  noteBox('Deployment Target', [
    `${c.dim('Worker      :')} ${c.bold(cfg.workerName)} ${c.dim(`(${envLabel})`)}`,
    `${c.dim('D1 Database :')} ${cfg.dbName} ${isPlaceholderD1Id(cfg.dbId) ? c.amber('(pending creation)') : c.emerald(`(${cfg.dbId})`)}`,
    `${c.dim('R2 Bucket   :')} ${cfg.bucketName}`,
    `${c.dim('Migrations  :')} ${migrationFiles.length} SQL file(s) in ${cfg.migrationsDir}/`,
    `${c.dim('Site URL    :')} ${cfg.siteUrl || 'auto-derived from incoming request origin'}`,
  ]);

  if (dryRun) {
    step('Running local Wrangler bundle dry-run', '1/1');
    rail(renderProgressBar(1, 1, 'Validating Worker bundle & bindings'));
    const dryCode = runWranglerArgs(['deploy', '--dry-run', ...wranglerEnvArgs]);
    if (dryCode !== 0) {
      outroFail(`Wrangler dry-run failed (exit code ${dryCode})`);
      process.exit(dryCode);
    }
    if (isPlaceholderD1Id(cfg.dbId)) {
      warn(`D1 database_id for "${cfg.dbName}" is still a placeholder; running \`npm run deploy:cf\` (or \`node bin/cli.js deploy:cf\`) without --dry-run will provision it automatically.`);
    }
    outro('Cloudflare Workers dry-run passed (no remote resources modified)');
    process.exit(0);
  }

  step(`Ensuring D1 database (${cfg.dbName})`, '1/5');
  rail(renderProgressBar(1, 5, 'Provisioning D1 database'));
  let resolvedDbId = isPlaceholderD1Id(cfg.dbId) ? '' : cfg.dbId;

  if (resolvedDbId) {
    ok(`D1 database "${cfg.dbName}" already configured (${resolvedDbId})`);
  } else {
    const d1Create = runWranglerCapture(['d1', 'create', cfg.dbName, '--update-config=false']);
    if (d1Create.stdout.trim()) process.stdout.write(d1Create.stdout.endsWith('\n') ? d1Create.stdout : `${d1Create.stdout}\n`);
    if (d1Create.stderr.trim() && d1Create.status !== 0) {
      process.stderr.write(d1Create.stderr.endsWith('\n') ? d1Create.stderr : `${d1Create.stderr}\n`);
    }
    resolvedDbId = extractD1DatabaseId(d1Create.output);

    if (!resolvedDbId) {
      // Database may already exist on the Cloudflare account; look it up via `wrangler d1 list --json`
      const d1List = runWranglerCapture(['d1', 'list', '--json']);
      const listArr = extractJsonArrayFromWrangler(d1List.stdout);
      const found = Array.isArray(listArr)
        ? listArr.find((entry) => String(entry?.name || '').trim() === cfg.dbName && UUID_PATTERN.test(String(entry?.uuid || '')))
        : null;
      if (found?.uuid) {
        resolvedDbId = String(found.uuid).trim();
        ok(`Found existing D1 database "${cfg.dbName}" (${resolvedDbId})`);
      }
    } else {
      ok(`Created D1 database "${cfg.dbName}" (${resolvedDbId})`);
    }

    if (!resolvedDbId) {
      noteBox('Action Required', [
        `Could not determine the D1 database_id for "${cfg.dbName}".`,
        '1. Authenticate with Cloudflare first: npx wrangler login',
        `2. Or create/inspect it manually and paste its UUID into ${path.basename(wranglerConfig)}.`,
        '3. Then re-run `npm run deploy:cf` (or `node bin/cli.js deploy:cf`).',
      ]);
      outroFail('D1 database provisioning did not yield a database_id');
      process.exit(1);
    }

    const patchRes = updateWranglerD1Id(wranglerConfig, {
      dbName: cfg.dbName,
      oldId: cfg.dbId,
      newUuid: resolvedDbId,
    });
    if (patchRes.updated) {
      ok(`Updated ${path.basename(wranglerConfig)} with database_id ${resolvedDbId}`);
    } else {
      noteBox('Action Required', [
        `Database "${cfg.dbName}" has ID: ${resolvedDbId}`,
        `Could not auto-patch ${path.basename(wranglerConfig)} (${patchRes.error || 'format mismatch'}).`,
        `Paste "${resolvedDbId}" into ${path.basename(wranglerConfig)}, then re-run \`npm run deploy:cf\` (or \`node bin/cli.js deploy:cf\`).`,
      ]);
      outroWarn(`Paused awaiting manual database_id update in ${path.basename(wranglerConfig)}`);
      return;
    }
  }

  step(`Ensuring R2 media bucket (${cfg.bucketName})`, '2/5');
  rail(renderProgressBar(2, 5, 'Provisioning R2 bucket'));
  const r2Create = runWranglerCapture(['r2', 'bucket', 'create', cfg.bucketName, '--update-config=false']);
  if (r2Create.status === 0) {
    ok(`R2 media bucket "${cfg.bucketName}" ready`);
  } else if (/already exists/i.test(r2Create.output)) {
    ok(`R2 media bucket "${cfg.bucketName}" already exists`);
  } else {
    if (r2Create.stderr.trim()) {
      process.stderr.write(r2Create.stderr.endsWith('\n') ? r2Create.stderr : `${r2Create.stderr}\n`);
    }
    warn(`\`wrangler r2 bucket create ${cfg.bucketName}\` returned exit code ${r2Create.status} (ensure R2 is enabled on your Cloudflare account).`);
  }

  step(`Applying ${migrationFiles.length} remote D1 migrations`, '3/5');
  rail(renderProgressBar(3, 5, 'Migrating D1 schema'));
  const migArgs = ['d1', 'migrations', 'apply', cfg.dbName, '--remote', ...wranglerEnvArgs];
  if (yesMode) migArgs.push('-y');
  const migCode = runWranglerArgs(migArgs);
  if (migCode !== 0) {
    outroFail(`D1 migration failed (exit code ${migCode})`);
    process.exit(migCode);
  }
  ok(`Applied remote D1 migrations (${migrationFiles.length} files tracked)`);

  step(`Deploying Vyplo Worker (${cfg.workerName})`, '4/5');
  rail(renderProgressBar(4, 5, 'Publishing Worker to Edge'));
  const depCode = runWranglerArgs(['deploy', ...wranglerEnvArgs]);
  if (depCode !== 0) {
    outroFail(`Wrangler deploy failed (exit code ${depCode})`);
    process.exit(depCode);
  }
  ok(`Worker "${cfg.workerName}" deployed to Cloudflare Edge`);

  step('Verifying production SESSION_SECRET', '5/5');
  rail(renderProgressBar(5, 5, 'Securing Worker sessions'));
  if (skipSecret) {
    warn('Skipped SESSION_SECRET check (--skip-secret). Ensure SESSION_SECRET (>= 32 chars) is set on your Worker.');
  } else {
    const secretListRes = runWranglerCapture(['secret', 'list', '--format', 'json', ...wranglerEnvArgs]);
    const secretsArr = secretListRes.status === 0 ? extractJsonArrayFromWrangler(secretListRes.stdout) : null;
    const hasSessionSecret =
      Array.isArray(secretsArr) &&
      secretsArr.some((s) => String(s?.name || '').trim() === 'SESSION_SECRET');

    if (hasSessionSecret) {
      ok('SESSION_SECRET is already configured on Cloudflare Worker');
    } else {
      const generatedSecret = crypto.randomBytes(32).toString('hex');
      const putRes = runWranglerCapture(['secret', 'put', 'SESSION_SECRET', ...wranglerEnvArgs], {
        input: `${generatedSecret}\n`,
      });
      if (putRes.status === 0) {
        ok('Provisioned cryptographic SESSION_SECRET (64-char CSPRNG) on Cloudflare Worker');
      } else {
        warn('Could not auto-provision SESSION_SECRET. Run manually: npx wrangler secret put SESSION_SECRET');
      }
    }
  }

  noteBox('Next Steps', [
    `${c.emerald('▸')} Open ${c.mint('/admin/setup')} on your deployed *.workers.dev URL to create your admin account.`,
    `${c.emerald('▸')} Custom domain? Add a route/domain in Cloudflare Dashboard and set SITE_URL in ${path.basename(wranglerConfig)} vars.`,
  ]);
  outro('Vyplo deployed to Cloudflare Edge');
  process.exit(0);
}

function cmdHelp() {
  printBanner(cliVersion, '0 deps · <5ms edge boot · Total frontend freedom');
  intro('Vyplo CLI Command Reference', 'https://vyplo.dev');

  const boxOpts = { minWidth: 75 };

  noteBox('Quick Start & Local Runtime', [
    `${c.mint('vyplo init [dir]')}          Setup wizard (.env + AI agent MCP configs)`,
    `${c.mint('vyplo connect [dir]')}       Connect any frontend (11 stacks) or WP SQL`,
    `${c.mint('vyplo start')}               Start standalone Node server (node:sqlite)`,
    `${c.mint('vyplo demo [--port 8787]')}  Launch instant sandbox (DEMO_MODE=1)`,
  ], boxOpts);

  noteBox('Migration, SEO & Diagnostics', [
    `${c.mint('vyplo doctor [dir]')}        Read-only stack, proxy, SQLite & MCP check`,
    `${c.mint('vyplo import <source>')}     Zero-SEO-Loss import (WP SQL, WXR, MD, JSON)`,
    `${c.mint('vyplo verify [manifest]')}   Post-migration SEO, 301, JSON-LD & img audit`,
  ], boxOpts);

  noteBox('Types, Schema & Cloud Edge', [
    `${c.mint('vyplo types [--out ...]')}   Generate TypeScript types from live Vyplo`,
    `${c.mint('vyplo schema pull|push')}    Export or sync collections schema for Git`,
    `${c.mint('vyplo deploy:cf')}           Provision D1 + R2 and deploy (npm run deploy:cf)`,
    `${c.mint('vyplo reset-password')}      Emergency local admin password reset`,
    `${c.mint('vyplo --version, -v')}       Print CLI version`,
  ], boxOpts);

  noteBox('Popular Examples', [
    `${c.emerald('▸')} npx vyplo init --yes --agent all`,
    `${c.emerald('▸')} npx vyplo connect --yes --url http://localhost:8787`,
    `${c.emerald('▸')} npx vyplo doctor --offline`,
    `${c.emerald('▸')} npx vyplo verify migration-manifest.json --strict`,
  ], boxOpts);

  outro('Run `vyplo <command> --help` for full flags on any command');
}

async function readBoundedResponseText(res, maxBytes = 5 * 1024 * 1024) {
  const txt = await res.text();
  if (Buffer.byteLength(txt, 'utf8') > maxBytes) {
    throw new Error(`Response exceeded ${maxBytes} byte limit.`);
  }
  return txt;
}

function parseDoctorCliArgs(argv) {
  const args = Array.isArray(argv) ? argv.slice(3) : [];
  const opts = {
    dir: '.',
    json: false,
    offline: false,
    timeout: 1500,
    help: false,
  };
  let hasDir = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] || '');
    if (!arg) continue;
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    if (arg === '--json') {
      opts.json = true;
      continue;
    }
    if (arg === '--offline') {
      opts.offline = true;
      continue;
    }
    if (arg === '--timeout' || arg.startsWith('--timeout=')) {
      let rawVal = '';
      if (arg.startsWith('--timeout=')) {
        rawVal = arg.slice('--timeout='.length).trim();
      } else {
        const next = args[i + 1];
        if (next === undefined || String(next).startsWith('-')) {
          return { ok: false, error: 'Missing value for option: --timeout' };
        }
        rawVal = String(next).trim();
        i += 1;
      }
      const n = Number(rawVal);
      if (!Number.isInteger(n) || n < 200 || n > 30000) {
        return { ok: false, error: `Invalid --timeout value "${rawVal}" (expected integer 200-30000 ms)` };
      }
      opts.timeout = n;
      continue;
    }
    if (arg.startsWith('-')) {
      return { ok: false, error: `Unknown option: ${arg}` };
    }
    if (hasDir) {
      return { ok: false, error: `Unexpected positional argument: ${arg}` };
    }
    opts.dir = arg;
    hasDir = true;
  }
  return { ok: true, opts };
}

async function cmdDoctor() {
  const parsed = parseDoctorCliArgs(process.argv);
  if (!parsed.ok) {
    console.error(c.red(`Error: ${parsed.error}`));
    console.error(c.dim('Run `vyplo doctor --help` for usage.'));
    process.exitCode = 1;
    return;
  }
  const { opts } = parsed;

  if (opts.json) {
    const { runDoctorCli } = await import('./doctor.mjs');
    await runDoctorCli(process.argv, cwd);
    return;
  }

  if (opts.help) {
    printBanner(cliVersion, 'Workspace, Proxy, SQLite & MCP Diagnostics');
    intro('Usage: vyplo doctor [dir] [options]', '100% Read-Only');
    noteBox('Doctor Options', [
      `${c.mint('--offline')}         Skip live HTTP health probes`,
      `${c.mint('--timeout <ms>')}    Per-probe HTTP timeout (200-30000, default: 1500)`,
      `${c.mint('--json')}            Output pure structured JSON report to stdout`,
      `${c.mint('--help, -h')}        Show this help message`,
    ]);
    outro('Example: npx vyplo doctor --offline');
    return;
  }

  const targetDir = path.resolve(cwd, opts.dir);
  printBanner(cliVersion, 'Workspace, Proxy, SQLite & MCP Diagnostics');
  intro('Vyplo Doctor', targetDir);
  step('Running Diagnostics', opts.offline ? 'offline mode' : `live probes (${opts.timeout}ms timeout)`);

  const { runDoctor } = await import('./doctor.mjs');
  const spinner = createSpinner('Checking runtime, stack, proxy, SQLite & MCP configs...');
  let report;
  try {
    report = await runDoctor(targetDir, { live: !opts.offline, timeoutMs: opts.timeout });
  } finally {
    spinner.stop();
  }

  for (const ch of report.checks) {
    const label = `${c.bold(ch.id.padEnd(18))} ${ch.message}`;
    if (ch.status === 'ok') ok(label);
    else if (ch.status === 'warn') warn(label);
    else if (ch.status === 'fail') err(label);
    else info(label);
    if (ch.fix) {
      rail(`  ${c.dim('-> Fix:')} ${c.mint(ch.fix)}`);
    }
  }

  const passed = report.checks.filter((x) => x.status === 'ok').length;
  const warns = report.checks.filter((x) => x.status === 'warn').length;
  const fails = report.checks.filter((x) => x.status === 'fail').length;
  const infos = report.checks.filter((x) => x.status === 'info').length;
  const healthScore = Math.max(0, report.checks.length - fails - warns);

  noteBox('Diagnostics Summary', [
    renderProgressBar(healthScore, Math.max(1, report.checks.length), 'Workspace health'),
    `${c.emerald(`✓ Passed: ${passed}`)}   ${warns > 0 ? c.amber(`! Warnings: ${warns}`) : c.dim(`! Warnings: ${warns}`)}   ${fails > 0 ? c.red(`× Failures: ${fails}`) : c.dim(`× Failures: ${fails}`)}   ${c.dim(`· Info: ${infos}`)}`,
  ]);

  if (fails > 0) {
    outroFail(`${fails} failure(s), ${warns} warning(s) detected`);
    process.exitCode = 1;
  } else if (warns > 0) {
    outroWarn(`Healthy with ${warns} warning(s)`);
  } else {
    outro('All checks passed · Vyplo workspace is healthy');
  }
}

async function cmdTypes() {
  if (hasFlag('--help', '-h')) {
    printBanner(cliVersion, 'TypeScript Definitions Generator');
    intro('Usage: vyplo types [options]');
    noteBox('Options', [
      `${c.mint('--url <URL>')}       Vyplo CMS URL (default: VYPLO_URL or http://localhost:8787)`,
      `${c.mint('--token <vy_...>')}  Optional Bearer API token (or VYPLO_TOKEN)`,
      `${c.mint('--out <file>')}      Output path (default: vyplo.d.ts)`,
    ]);
    outro('Example: npx vyplo types --url http://localhost:8787 --out src/lib/vyplo.d.ts');
    return;
  }
  let baseUrl;
  try {
    baseUrl = validateCliUrl(getArgFlag('--url', process.env.VYPLO_URL || 'http://localhost:8787'));
  } catch (errObj) {
    console.error(c.red(errObj.message));
    process.exit(1);
  }
  const outArg = getArgFlag('--out', 'vyplo.d.ts');
  const token = getArgFlag('--token', process.env.VYPLO_TOKEN || '');
  const headers = token ? { Authorization: `Bearer ${token}` } : {};

  printBanner(cliVersion, 'TypeScript Definitions Generator');
  intro('Generate Live TypeScript Types', baseUrl);
  step('Fetching OpenAPI / Collection Types', `${baseUrl}/api/v1/types.d.ts`);

  const spinner = createSpinner('Downloading type definitions...');
  let res;
  let dts = '';
  try {
    res = await fetch(`${baseUrl}/api/v1/types.d.ts`, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      spinner.fail(`Failed to fetch types from ${baseUrl}/api/v1/types.d.ts (HTTP ${res.status})`);
      outroFail(`HTTP ${res.status}`);
      process.exit(1);
    }
    dts = await readBoundedResponseText(res);
    spinner.succeed(`Received ${Buffer.byteLength(dts, 'utf8')} bytes of TypeScript declarations`);
  } catch (errObj) {
    spinner.fail(`Failed to fetch types: ${errObj?.message || errObj}`);
    outroFail('Type sync failed');
    process.exit(1);
  } finally {
    spinner.stop();
  }

  const writeRes = safeWriteFile(outArg, dts, { force: true, baseDir: cwd });
  if (writeRes.status === 'error') {
    err(writeRes.error);
    outroFail('Could not write output file');
    process.exit(1);
  }
  const resolvedOut = path.resolve(cwd, outArg);
  ok(`Generated TypeScript definitions -> ${c.bold(resolvedOut)}`);
  outro('TypeScript types synced');
}

async function cmdSchema() {
  if (hasFlag('--help', '-h')) {
    printBanner(cliVersion, 'Collections Schema Git Versioning');
    intro('Usage: vyplo schema <pull|push> [options]');
    noteBox('Options', [
      `${c.mint('pull')}              Export live collections schema to JSON`,
      `${c.mint('push')}              Sync local schema JSON to live Vyplo CMS`,
      `${c.mint('--url <URL>')}       Vyplo CMS URL (default: http://localhost:8787)`,
      `${c.mint('--token <vy_...>')}  Admin API Bearer token (or VYPLO_TOKEN)`,
      `${c.mint('--out / --file')}    Schema JSON path (default: vyplo.schema.json)`,
    ]);
    outro('Example: npx vyplo schema pull --url http://localhost:8787 --token vy_...');
    return;
  }
  const sub = String(process.argv[3] || '').toLowerCase();
  if (sub !== 'pull' && sub !== 'push') {
    console.error('Usage: vyplo schema <pull|push> --url <URL> --token <vy_...>');
    process.exit(1);
  }
  let baseUrl;
  try {
    baseUrl = validateCliUrl(getArgFlag('--url', process.env.VYPLO_URL || 'http://localhost:8787'));
  } catch (errObj) {
    console.error(c.red(errObj.message));
    process.exit(1);
  }
  const token = getArgFlag('--token', process.env.VYPLO_TOKEN || '');
  if (!token) {
    console.error('Missing API token. Pass --token vy_... or set VYPLO_TOKEN.');
    process.exit(1);
  }

  printBanner(cliVersion, 'Collections Schema Sync (Git Versioning)');
  intro(`Schema ${sub.toUpperCase()}`, baseUrl);

  if (sub === 'pull') {
    const outArg = getArgFlag('--out', 'vyplo.schema.json');
    step('Pulling Collections Schema', `${baseUrl}/api/v1/schema`);
    const spinner = createSpinner('Fetching live collection definitions...');
    let data;
    try {
      const res = await fetch(`${baseUrl}/api/v1/schema`, {
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });
      const rawText = await readBoundedResponseText(res);
      data = JSON.parse(rawText);
      if (!res.ok || !data?.ok) {
        spinner.fail(`Schema pull failed: ${data?.error || res.status}`);
        outroFail('Schema pull failed');
        process.exit(1);
      }
      spinner.succeed(`Fetched ${data.schema?.collections?.length || 0} collection schema(s)`);
    } catch (errObj) {
      spinner.fail(`Schema pull failed: ${errObj?.message || errObj}`);
      outroFail('Schema pull failed');
      process.exit(1);
    } finally {
      spinner.stop();
    }
    const writeRes = safeWriteFile(outArg, JSON.stringify(data.schema, null, 2) + '\n', { force: true, baseDir: cwd });
    if (writeRes.status === 'error') {
      err(writeRes.error);
      outroFail('Write failed');
      process.exit(1);
    }
    const resolvedOut = path.resolve(cwd, outArg);
    ok(`Pulled ${data.schema?.collections?.length || 0} collection schemas -> ${c.bold(resolvedOut)}`);
    outro('Schema pull complete');
    return;
  }

  const inArg = getArgFlag('--file', 'vyplo.schema.json');
  if (!inArg || inArg.includes('\0')) {
    console.error('Invalid schema file path.');
    process.exit(1);
  }
  const inFile = path.resolve(cwd, inArg);
  const inStat = lstatOrNull(inFile);
  if (!inStat || inStat.isSymbolicLink() || !inStat.isFile()) {
    console.error(`Schema file not found or invalid: ${inFile}`);
    process.exit(1);
  }
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  } catch (errObj) {
    console.error(c.red(`Invalid JSON in ${inFile}: ${errObj?.message || errObj}`));
    process.exit(1);
  }

  step('Pushing Collections Schema', inFile);
  const spinner = createSpinner('Syncing collection schemas to Vyplo...');
  try {
    const res = await fetch(`${baseUrl}/api/v1/schema`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    const rawText = await readBoundedResponseText(res);
    const data = JSON.parse(rawText);
    if (!res.ok || !data?.ok) {
      spinner.fail(`Schema push failed: ${data?.error || res.status}`);
      outroFail('Schema push failed');
      process.exit(1);
    }
    spinner.succeed(`Schema synced: ${data.created} created, ${data.updated} updated (${data.total} total).`);
    outro('Schema push complete');
  } catch (errObj) {
    spinner.fail(`Schema push failed: ${errObj?.message || errObj}`);
    outroFail('Schema push failed');
    process.exit(1);
  } finally {
    spinner.stop();
  }
}

async function cmdResetPassword() {
  if (hasFlag('--help', '-h')) {
    printBanner(cliVersion, 'Emergency Local Admin Password Reset');
    intro('Usage: vyplo reset-password <username-or-email> <strong-password>');
    noteBox('Password Policy', [
      'Minimum 8 characters with uppercase, lowercase, digit, and symbol.',
      'Revokes all active sessions, API tokens, and auth challenges for the user.',
    ]);
    outro('Operates directly on local SQLite (.local-data/main.sqlite)');
    return;
  }
  assertNodeSqliteSupport({ context: 'vyplo reset-password', inProcess: true });
  const target = String(process.argv[3] || '').trim();
  const newPass = String(process.argv[4] || '');
  const { hashPassword, validatePasswordStrength } = await import(new URL('../src/core/auth.js', import.meta.url));
  const pwCheck = validatePasswordStrength(newPass);
  if (!target || !pwCheck.ok) {
    console.error(`Usage: vyplo reset-password <username-or-email> <strong-password>\n${pwCheck.error || ''}`);
    process.exit(1);
  }

  printBanner(cliVersion, 'Emergency Local Admin Password Reset');
  intro('Local Admin Password Reset', target);

  const { createNodeContext } = await import(new URL('../src/adapters/node.js', import.meta.url));
  const dotEnv = readCwdDotEnv(cwd);
  if (!process.env.VYPLO_DATA_DIR && !dotEnv.VYPLO_DATA_DIR) {
    process.env.VYPLO_DATA_DIR = path.join(cwd, '.local-data');
  } else if (!process.env.VYPLO_DATA_DIR && dotEnv.VYPLO_DATA_DIR) {
    process.env.VYPLO_DATA_DIR = path.resolve(cwd, dotEnv.VYPLO_DATA_DIR);
  }
  const ctx = createNodeContext(pkgRoot);
  try {
    step('Updating User Credentials & Revoking Sessions');
    const user = await ctx.db.first('SELECT id, username, email FROM users WHERE username = ? OR email = ?', [target, target]);
    if (!user) {
      err(`User not found: ${target}`);
      outroFail('Password reset aborted');
      process.exitCode = 1;
      return;
    }
    const pwHash = await hashPassword(newPass);
    await ctx.db.run('UPDATE users SET password_hash = ?, is_active = 1 WHERE id = ?', [pwHash, user.id]);
    await ctx.db.run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    await ctx.db.run('DELETE FROM api_tokens WHERE user_id = ?', [user.id]);
    await ctx.db.run('DELETE FROM auth_challenges WHERE user_id = ?', [user.id]);
    ok(`Password updated and all active sessions revoked for user "${user.username}" (${user.email}).`);
    noteBox('Security Confirmation', [
      `Account   : ${user.username} (${user.email})`,
      'Revoked   : Active sessions, API tokens & pending auth challenges',
    ]);
    outro('Admin password reset complete');
  } finally {
    if (ctx?.db && typeof ctx.db.close === 'function') {
      try { await ctx.db.close(); } catch {}
    }
  }
}

async function cmdImport() {
  if (!hasFlag('--help', '-h')) {
    assertNodeSqliteSupport({ context: 'vyplo import', inProcess: true });
  }
  printBanner(cliVersion, 'Zero-SEO-Loss Content & Media Importer');
  const { runImportCli } = await import('./local-import.mjs');
  await runImportCli(process.argv, cwd, pkgRoot);
}

if (isVersionFlag) cmdVersion();
else if (!rawCmd || isHelpFlag) cmdHelp();
else if (cmd === 'init' || cmd === 'create') await cmdInit();
else if (cmd === 'connect') {
  const { runConnectCli } = await import('./connect.mjs');
  await runConnectCli(process.argv, cwd);
}
else if (cmd === 'doctor') {
  await cmdDoctor();
}
else if (cmd === 'import') {
  await cmdImport();
}
else if (cmd === 'verify') {
  const { runVerifyCli } = await import('./verify.mjs');
  await runVerifyCli(process.argv, cwd, pkgRoot);
}
else if (cmd === 'start') cmdStart();
else if (cmd === 'demo') cmdDemo();
else if (cmd === 'types') await cmdTypes();
else if (cmd === 'schema') await cmdSchema();
else if (cmd === 'reset-password') await cmdResetPassword();
else if (cmd === 'deploy:cf') cmdDeployCf();
else {
  console.error(c.red(`Unknown command: ${cmd}`));
  console.error(c.dim('Run `vyplo --help` for usage.'));
  process.exit(1);
}
