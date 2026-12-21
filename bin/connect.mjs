/**
 * Vyplo Connect — Multi-Framework Stack Detection, Safe Transparent /admin Proxy
 * & Zero-Dependency Typed Client SDK Generator
 *
 * Pure Node.js 22+ built-ins only (zero runtime npm dependencies).
 * Hardened against symlink traversal/overwrite, code injection via URL/lang,
 * and destructive config patching (always creates original .bak before edits).
 */

import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import {
  bindDetectedHtmlForms,
  buildConnectGuideMarkdown,
  detectWordPressDirectory,
  discoverStaticHtmlBlog,
  importDetectedHtmlFormsSync,
  importLocalSourcesSync,
  importStaticHtmlPagesSync,
  printVibeCodingHandoff,
  runWordPressSqlImportInDir,
  scanFrontendDataLoaders,
  scanHtmlForms,
  scanLocalProjectSources,
  scanStaticHtmlPages,
} from './local-import.mjs';
import {
  c,
  createRailProgressReporter,
  createSpinner,
  err,
  getCliVersion,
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PKG_ROOT = path.resolve(__dirname, '..');

let cliPkgVersion = '1.0.0';
try {
  const pkgJson = JSON.parse(fs.readFileSync(path.join(DEFAULT_PKG_ROOT, 'package.json'), 'utf8'));
  if (pkgJson && typeof pkgJson.version === 'string' && pkgJson.version.trim()) {
    cliPkgVersion = pkgJson.version.trim();
  }
} catch {}
const vyploNpxSpec = /-/.test(cliPkgVersion) ? 'vyplo@next' : 'vyplo@latest';

export const SUPPORTED_LANGS = ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'];

const DEFAULT_VYPLO_URL = 'http://localhost:8787';

const NEXT_CONFIG_CANDIDATES = ['next.config.ts', 'next.config.mjs', 'next.config.js', 'next.config.cjs'];
const ASTRO_CONFIG_CANDIDATES = ['astro.config.mjs', 'astro.config.ts', 'astro.config.js', 'astro.config.cjs'];
const NUXT_CONFIG_CANDIDATES = ['nuxt.config.ts', 'nuxt.config.mjs', 'nuxt.config.js', 'nuxt.config.cjs'];
const SVELTE_CONFIG_CANDIDATES = ['svelte.config.js', 'svelte.config.ts', 'svelte.config.mjs', 'svelte.config.cjs'];
const ANGULAR_CONFIG_CANDIDATES = ['angular.json'];
const VITE_CONFIG_CANDIDATES = ['vite.config.ts', 'vite.config.mjs', 'vite.config.js', 'vite.config.cjs'];

export const VYPLO_NEXT_REWRITE_PATHS = [
  '/admin',
  '/admin/:path*',
  '/api/admin/:path*',
  '/api/v1/:path*',
  '/api/forms/:path*',
  '/api/comments',
  '/api/leads',
  '/media/:path*',
  '/_vyplo/:path*',
  '/preview/:path*',
  '/embed.js',
  '/mcp',
  '/llms.txt',
  '/llms-full.txt',
  '/vyplo-connect.md',
  '/forms/:path*',
];

export const VYPLO_VITE_PROXY_PATHS = [
  '/admin',
  '/api/admin',
  '/api/v1',
  '/api/forms',
  '/api/comments',
  '/api/leads',
  '/media',
  '/_vyplo',
  '/preview',
  '/embed.js',
  '/mcp',
  '/llms.txt',
  '/llms-full.txt',
  '/vyplo-connect.md',
  '/forms',
];

export const VYPLO_NUXT_PROXY_PATHS = [
  '/admin',
  '/admin/**',
  '/api/admin/**',
  '/api/v1/**',
  '/api/forms/**',
  '/api/comments',
  '/api/leads',
  '/media/**',
  '/_vyplo/**',
  '/preview/**',
  '/embed.js',
  '/mcp',
  '/llms.txt',
  '/llms-full.txt',
  '/vyplo-connect.md',
  '/forms/**',
];

const AGENT_ALIASES = {
  cursor: 'cursor',
  '1': 'cursor',
  claude: 'claude',
  'claude-code': 'claude',
  '2': 'claude',
  antigravity: 'antigravity',
  agy: 'antigravity',
  windsurf: 'windsurf',
  '3': 'antigravity',
  vscode: 'vscode',
  copilot: 'vscode',
  gemini: 'gemini',
  'gemini-cli': 'gemini',
  codex: 'codex',
  opencode: 'opencode',
  all: 'all',
  '4': 'all',
  none: 'none',
  '5': 'none',
};

// ============================================================================
// Strict Validation & Safe File I/O (Symlink-Hardened)
// ============================================================================

/**
 * Validates and normalizes a Vyplo CMS base URL.
 * Rejects non-http(s), credentials, query/hash, whitespace, quotes, backticks,
 * backslashes, control characters, and template/injection characters.
 */
export function validateVyploUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    throw new Error('Invalid Vyplo URL: expected a string.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) {
    throw new Error('Invalid Vyplo URL: URL must be between 1 and 500 characters.');
  }
  if (/[\s'"`\\;\r\n\u0000-\u001f\u007f<>$]/.test(trimmed)) {
    throw new Error('Invalid Vyplo URL: disallowed characters detected (quotes, backticks, whitespace, or control chars).');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid Vyplo URL: "${trimmed}" is not a valid URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid Vyplo URL: protocol must be http: or https: (got ${parsed.protocol}).`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Invalid Vyplo URL: embedded credentials are not allowed.');
  }
  if (!parsed.hostname) {
    throw new Error('Invalid Vyplo URL: missing hostname.');
  }
  if (!/^(?:[A-Za-z0-9.-]+|\[[0-9a-fA-F:.]+\])$/.test(parsed.hostname)) {
    throw new Error('Invalid Vyplo URL: hostname contains disallowed characters.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Invalid Vyplo URL: query strings and hash fragments are not allowed in the base URL.');
  }
  if (!/^[A-Za-z0-9._~/-]*$/.test(parsed.pathname)) {
    throw new Error('Invalid Vyplo URL: pathname contains disallowed characters.');
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  const cleanUrl = `${parsed.origin}${normalizedPath}`;
  if (/[\s'"`\\;\r\n\u0000-\u001f\u007f<>$]/.test(cleanUrl)) {
    throw new Error('Invalid Vyplo URL: normalized URL contains disallowed characters.');
  }
  return cleanUrl;
}

/**
 * Validates a Vyplo language code against the 8 supported languages.
 */
export function validateLang(rawLang) {
  const clean = String(rawLang ?? '').trim().toLowerCase();
  if (!SUPPORTED_LANGS.includes(clean)) {
    throw new Error(`Unsupported language "${rawLang}". Allowed: ${SUPPORTED_LANGS.join(', ')}`);
  }
  return clean;
}

function normalizeAgentChoice(rawAgent, fallback = 'none') {
  if (rawAgent === undefined || rawAgent === null || rawAgent === '') return fallback;
  const key = String(rawAgent).trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(AGENT_ALIASES, key)) {
    throw new Error(
      `Unsupported agent "${rawAgent}". Allowed: cursor, claude, antigravity, windsurf, vscode, copilot, gemini, codex, opencode, all, none`
    );
  }
  return AGENT_ALIASES[key];
}

function lstatOrNull(filePath) {
  try {
    return fs.lstatSync(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function isRegularFile(filePath) {
  const st = lstatOrNull(filePath);
  return Boolean(st && st.isFile());
}

function isRealDirectory(dirPath) {
  const st = lstatOrNull(dirPath);
  return Boolean(st && st.isDirectory());
}

/**
 * Ensures targetPath stays strictly within rootDir and NEVER traverses or
 * targets a symbolic link at any segment below rootDir.
 */
function assertSafeTargetPath(rootDir, targetPath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  if (resolvedTarget.includes('\0')) {
    throw new Error('Refusing path with NUL byte.');
  }
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing to access path outside project directory: ${targetPath}`);
  }
  if (!rel) return resolvedTarget;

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

function readSafeUtf8(rootDir, targetPath) {
  const safePath = assertSafeTargetPath(rootDir, targetPath);
  const st = lstatOrNull(safePath);
  if (!st || !st.isFile()) {
    throw new Error(`Expected regular file at ${safePath}`);
  }
  return fs.readFileSync(safePath, 'utf8');
}

function writeSafeFile(rootDir, targetPath, content, { force = false, dryRun = false, mode = undefined } = {}) {
  const safePath = assertSafeTargetPath(rootDir, targetPath);
  const st = lstatOrNull(safePath);
  if (st) {
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to overwrite symbolic link: ${safePath}`);
    }
    const existing = fs.readFileSync(safePath, 'utf8');
    if (existing === content) {
      return { status: 'already_configured', path: safePath };
    }
    if (!force) {
      return { status: 'skipped', path: safePath };
    }
    if (dryRun) {
      return { status: 'would_overwrite', path: safePath };
    }
    const writeOpts = { encoding: 'utf8', flag: 'w' };
    if (mode !== undefined) writeOpts.mode = mode;
    fs.writeFileSync(safePath, content, writeOpts);
    return { status: 'updated', path: safePath };
  }

  if (dryRun) {
    return { status: 'would_create', path: safePath };
  }
  fs.mkdirSync(path.dirname(safePath), { recursive: true });
  const writeOpts = { encoding: 'utf8', flag: 'wx' };
  if (mode !== undefined) writeOpts.mode = mode;
  fs.writeFileSync(safePath, content, writeOpts);
  if (mode !== undefined) {
    try { fs.chmodSync(safePath, mode); } catch { /* Windows chmod no-op */ }
  }
  return { status: 'created', path: safePath };
}

/**
 * Creates a .bak backup of an existing file ONLY if .bak does not already exist.
 * Never follows or overwrites symlinks, and never clobbers an existing original .bak.
 */
function ensureOriginalBackup(rootDir, filePath, originalContent, { dryRun = false } = {}) {
  const backupPath = `${filePath}.bak`;
  const safeBackup = assertSafeTargetPath(rootDir, backupPath);
  const st = lstatOrNull(safeBackup);
  if (st) {
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing to touch symbolic link backup: ${safeBackup}`);
    }
    return { status: 'existing', path: safeBackup };
  }
  if (dryRun) {
    return { status: 'would_create', path: safeBackup };
  }
  fs.writeFileSync(safeBackup, originalContent, { encoding: 'utf8', flag: 'wx' });
  return { status: 'created', path: safeBackup };
}

// ============================================================================
// 1. Multi-Framework Project Stack Detection
// ============================================================================

function findFirstExistingFile(dir, candidates) {
  for (const name of candidates) {
    if (isRegularFile(path.join(dir, name))) return name;
  }
  return null;
}

/**
 * Inspects targetDir to determine frontend framework, language, package manager,
 * source root, config file, env conventions, and ESM mode.
 */
export function detectProjectStack(targetDir) {
  const dir = path.resolve(targetDir);
  const pkgPath = path.join(dir, 'package.json');

  let pkg = null;
  let hasPackageJson = false;
  if (isRegularFile(pkgPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        pkg = parsed;
        hasPackageJson = true;
      }
    } catch {
      pkg = null;
      hasPackageJson = false;
    }
  }

  const composerPath = path.join(dir, 'composer.json');
  let composer = null;
  let hasComposerJson = false;
  if (isRegularFile(composerPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(composerPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        composer = parsed;
        hasComposerJson = true;
      }
    } catch {
      composer = null;
      hasComposerJson = false;
    }
  }

  const composerRequire =
    composer && typeof composer.require === 'object' && !Array.isArray(composer.require)
      ? composer.require
      : {};
  const composerHasLaravel = Object.prototype.hasOwnProperty.call(composerRequire, 'laravel/framework');
  const hasArtisan = isRegularFile(path.join(dir, 'artisan'));
  const hasLaravelWebRoutes = isRegularFile(path.join(dir, 'routes', 'web.php'));

  const allDeps = {
    ...(pkg && typeof pkg.peerDependencies === 'object' && !Array.isArray(pkg.peerDependencies) ? pkg.peerDependencies : {}),
    ...(pkg && typeof pkg.devDependencies === 'object' && !Array.isArray(pkg.devDependencies) ? pkg.devDependencies : {}),
    ...(pkg && typeof pkg.dependencies === 'object' && !Array.isArray(pkg.dependencies) ? pkg.dependencies : {}),
  };

  const hasDep = (name) => Object.prototype.hasOwnProperty.call(allDeps, name);

  const nextConfig = findFirstExistingFile(dir, NEXT_CONFIG_CANDIDATES);
  const astroConfig = findFirstExistingFile(dir, ASTRO_CONFIG_CANDIDATES);
  const nuxtConfig = findFirstExistingFile(dir, NUXT_CONFIG_CANDIDATES);
  const svelteConfig = findFirstExistingFile(dir, SVELTE_CONFIG_CANDIDATES);
  const angularConfig = findFirstExistingFile(dir, ANGULAR_CONFIG_CANDIDATES);
  const viteConfig = findFirstExistingFile(dir, VITE_CONFIG_CANDIDATES);

  const hasSrc = isRealDirectory(path.join(dir, 'src'));
  const hasNuxtAppDir = isRealDirectory(path.join(dir, 'app'));
  const hasAppDir = hasNuxtAppDir || isRealDirectory(path.join(dir, 'src', 'app'));
  const hasPagesDir = isRealDirectory(path.join(dir, 'pages')) || isRealDirectory(path.join(dir, 'src', 'pages'));

  let framework = 'static-html';
  let configFile = null;
  let wordpress = null;

  if (hasDep('next') || nextConfig !== null) {
    framework = hasPagesDir && !hasAppDir ? 'nextjs-pages' : 'nextjs-app';
    configFile = nextConfig;
  } else if (hasDep('astro') || astroConfig !== null) {
    framework = 'astro';
    configFile = astroConfig;
  } else if (hasDep('nuxt') || hasDep('nuxt3') || nuxtConfig !== null) {
    framework = 'nuxt';
    configFile = nuxtConfig;
  } else if (hasArtisan && (composerHasLaravel || hasLaravelWebRoutes)) {
    framework = 'laravel';
    configFile = hasLaravelWebRoutes ? 'routes/web.php' : hasComposerJson ? 'composer.json' : null;
  } else if (
    hasDep('@sveltejs/kit') ||
    (svelteConfig !== null &&
      (isRealDirectory(path.join(dir, 'src', 'routes')) || isRegularFile(path.join(dir, 'src', 'app.html'))))
  ) {
    framework = 'sveltekit';
    configFile = viteConfig || svelteConfig;
  } else if (hasDep('@angular/core') || hasDep('@angular/cli') || angularConfig !== null) {
    framework = 'angular';
    configFile = angularConfig;
  } else if (hasDep('vite') || hasDep('react') || viteConfig !== null) {
    framework = 'vite-react';
    configFile = viteConfig;
  } else {
    const wpDetected = detectWordPressDirectory(dir);
    if (wpDetected) {
      framework = 'wordpress';
      wordpress = wpDetected;
    }
  }

  const language =
    framework === 'laravel'
      ? 'php'
      : framework === 'angular' ||
          isRegularFile(path.join(dir, 'tsconfig.json')) ||
          hasDep('typescript') ||
          (typeof configFile === 'string' && configFile.endsWith('.ts'))
        ? 'ts'
        : 'js';

  let packageManager = 'npm';
  if (framework === 'laravel') {
    packageManager = 'composer';
  } else if (isRegularFile(path.join(dir, 'pnpm-lock.yaml'))) {
    packageManager = 'pnpm';
  } else if (isRegularFile(path.join(dir, 'yarn.lock'))) {
    packageManager = 'yarn';
  } else if (isRegularFile(path.join(dir, 'bun.lock')) || isRegularFile(path.join(dir, 'bun.lockb'))) {
    packageManager = 'bun';
  } else if (isRegularFile(path.join(dir, 'package-lock.json'))) {
    packageManager = 'npm';
  }

  const srcRoot =
    framework === 'laravel'
      ? 'app'
      : framework === 'nuxt'
        ? hasNuxtAppDir
          ? 'app'
          : hasSrc
            ? 'src'
            : '.'
        : hasSrc
          ? 'src'
          : '.';
  const isModule = Boolean(pkg && pkg.type === 'module');

  let envPrefix = '';
  let envFile = '.env';
  if (framework === 'nextjs-app' || framework === 'nextjs-pages') {
    envPrefix = 'NEXT_PUBLIC_';
    envFile = '.env.local';
  } else if (framework === 'vite-react') {
    envPrefix = 'VITE_';
    envFile = '.env.local';
  } else if (framework === 'astro' || framework === 'sveltekit') {
    envPrefix = 'PUBLIC_';
    envFile = '.env';
  } else if (framework === 'nuxt') {
    envPrefix = 'NUXT_PUBLIC_';
    envFile = '.env';
  }

  const pkgScripts = pkg && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts) ? pkg.scripts : {};
  const devScript =
    framework === 'angular'
      ? pkgScripts.dev
        ? 'dev'
        : pkgScripts.start
          ? 'start'
          : ''
      : pkgScripts.dev
        ? 'dev'
        : '';

  return {
    framework,
    language,
    packageManager,
    srcRoot,
    configFile,
    hasPackageJson,
    hasComposerJson,
    hasNuxtAppDir,
    envPrefix,
    envFile,
    isModule,
    ...(devScript ? { devScript } : {}),
    ...(wordpress ? { wordpress } : {}),
  };
}

// ============================================================================
// 2. Proxy Helper Code Builders & Safe Config Patching
// ============================================================================

export function buildNextProxyHelperCode({ vyploUrl = DEFAULT_VYPLO_URL, cjs = false } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const defaultLit = JSON.stringify(cleanUrl);
  const rulesLines = VYPLO_NEXT_REWRITE_PATHS.map(
    (p) => `    { source: ${JSON.stringify(p)}, destination: \`\${cleanBase}${p}\` },`
  ).join('\n');

  const core = [
    '/**',
    ' * Vyplo Transparent Proxy Helper for Next.js',
    ' * Routes /admin, /api/v1, /api/forms, /media, /embed.js, /mcp & /llms.txt',
    ' * seamlessly to your Vyplo CMS backend while preserving existing rewrites.',
    ' */',
    '',
    '/**',
    ' * @param {string} [vyploUrl]',
    ' * @returns {Array<{ source: string; destination: string }>} ',
    ' */',
    `function getVyploRewriteRules(vyploUrl = process.env.VYPLO_URL || ${defaultLit}) {`,
    `  const cleanBase = String(vyploUrl || ${defaultLit}).replace(/\\/+$/, '');`,
    '  return [',
    rulesLines,
    '  ];',
    '}',
    '',
    'function applyVyploRewrites(config, vyploRules) {',
    '  const cfg = config && typeof config === \'object\' ? config : {};',
    '  const existingRewrites = cfg.rewrites;',
    '  return {',
    '    ...cfg,',
    '    async rewrites() {',
    '      if (typeof existingRewrites === \'function\') {',
    '        const existing = await existingRewrites();',
    '        if (Array.isArray(existing)) {',
    '          return {',
    '            beforeFiles: vyploRules,',
    '            afterFiles: existing,',
    '            fallback: [],',
    '          };',
    '        }',
    '        if (existing && typeof existing === \'object\') {',
    '          return {',
    '            ...existing,',
    '            beforeFiles: [',
    '              ...vyploRules,',
    '              ...(Array.isArray(existing.beforeFiles) ? existing.beforeFiles : []),',
    '            ],',
    '          };',
    '        }',
    '      }',
    '      return {',
    '        beforeFiles: vyploRules,',
    '        afterFiles: [],',
    '        fallback: [],',
    '      };',
    '    },',
    '  };',
    '}',
    '',
    '/**',
    ' * Wraps a Next.js config object or function with Vyplo transparent proxy rewrites.',
    ' * @template T',
    ' * @param {T} [nextConfig]',
    ' * @param {string} [vyploUrl]',
    ' * @returns {T}',
    ' */',
    `function withVyploProxy(nextConfig = {}, vyploUrl = process.env.VYPLO_URL || ${defaultLit}) {`,
    '  const vyploRules = getVyploRewriteRules(vyploUrl);',
    '  if (typeof nextConfig === \'function\') {',
    '    return (phase, defaultConfig) => {',
    '      const resolved = nextConfig(phase, defaultConfig);',
    '      if (resolved && typeof resolved.then === \'function\') {',
    '        return resolved.then((cfg) => applyVyploRewrites(cfg, vyploRules));',
    '      }',
    '      return applyVyploRewrites(resolved, vyploRules);',
    '    };',
    '  }',
    '  return applyVyploRewrites(nextConfig, vyploRules);',
    '}',
  ];

  if (cjs) {
    core.push('', 'module.exports = { withVyploProxy, getVyploRewriteRules };', '');
  } else {
    core.push('', 'export { withVyploProxy, getVyploRewriteRules };', 'export default withVyploProxy;', '');
  }
  return core.join('\n');
}

export function buildViteProxyHelperCode({ vyploUrl = DEFAULT_VYPLO_URL, cjs = false, includeAstroUsage = false, adminBar = true, omitPaths = [] } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const defaultLit = JSON.stringify(cleanUrl);
  const injectAdminBarPlugin = !includeAstroUsage && adminBar !== false;
  const omitted = new Set(Array.isArray(omitPaths) ? omitPaths : []);
  const proxyPaths = VYPLO_VITE_PROXY_PATHS.filter((p) => !omitted.has(p));
  const proxyEntries = proxyPaths
    .map((p) => `    ${JSON.stringify(p)}: { target: cleanBase, changeOrigin: true, xfwd: true },`)
    .join('\n');

  const header = [
    '// @ts-nocheck',
    '/**',
    includeAstroUsage
      ? ' * Vyplo Transparent Proxy Helper for Astro / Vite'
      : ' * Vyplo Transparent Proxy Helper for Vite / React / SvelteKit',
    ' * Proxies /admin, /api/v1, /api/forms, /media, /embed.js, /mcp & /llms.txt',
    ' * to your Vyplo CMS backend while preserving existing server.proxy & preview.proxy entries.',
  ];
  if (includeAstroUsage) {
    header.push(
      ' *',
      ' * Astro usage (astro.config.mjs):',
      ' *   import { withVyploViteProxy } from \'./vyplo.proxy.mjs\';',
      ' *   export default defineConfig({ vite: withVyploViteProxy({}) });'
    );
  }
  header.push(' */');

  const core = [
    ...header,
    '',
    '/**',
    ' * @param {string} [vyploUrl]',
    ' * @returns {Record<string, { target: string; changeOrigin: boolean; xfwd: boolean }>}',
    ' */',
    `function getVyploViteProxyMap(vyploUrl = process.env.VYPLO_URL || ${defaultLit}) {`,
    `  const cleanBase = String(vyploUrl || ${defaultLit}).replace(/\\/+$/, '');`,
    '  return {',
    proxyEntries,
    '  };',
    '}',
    '',
    'function mergeVyploViteConfig(config, vyploProxy) {',
    '  const cfg = config && typeof config === \'object\' ? config : {};',
    '  const existingServer = cfg.server && typeof cfg.server === \'object\' ? cfg.server : {};',
    '  const existingProxy =',
    '    existingServer.proxy && typeof existingServer.proxy === \'object\' ? existingServer.proxy : {};',
    '  const existingPreview = cfg.preview && typeof cfg.preview === \'object\' ? cfg.preview : {};',
    '  const existingPreviewProxy =',
    '    existingPreview.proxy && typeof existingPreview.proxy === \'object\' ? existingPreview.proxy : {};',
    ...(!injectAdminBarPlugin
      ? [
          '  return {',
          '    ...cfg,',
          '    server: {',
          '      ...existingServer,',
          '      proxy: {',
          '        ...vyploProxy,',
          '        ...existingProxy,',
          '      },',
          '    },',
          '    preview: {',
          '      ...existingPreview,',
          '      proxy: {',
          '        ...vyploProxy,',
          '        ...existingPreviewProxy,',
          '      },',
          '    },',
          '  };',
        ]
      : [
          '  const existingPlugins = Array.isArray(cfg.plugins) ? cfg.plugins : cfg.plugins ? [cfg.plugins] : [];',
          '  const hasAdminBarPlugin = existingPlugins.some((p) => p && typeof p === \'object\' && p.name === \'vyplo-admin-bar\');',
          '  const vyploAdminBarPlugin = {',
          '    name: \'vyplo-admin-bar\',',
          '    transformIndexHtml(html) {',
          '      if (typeof html !== \'string\' || /\\/embed\\.js\\b/i.test(html)) return html;',
          '      const tag = \'<script src="/embed.js" defer></script>\';',
          '      const idx = html.toLowerCase().lastIndexOf(\'</body>\');',
          '      if (idx !== -1) return `${html.slice(0, idx)}  ${tag}\\n${html.slice(idx)}`;',
          '      return `${html}\\n${tag}`;',
          '    },',
          '  };',
          '  return {',
          '    ...cfg,',
          '    plugins: hasAdminBarPlugin ? existingPlugins : [...existingPlugins, vyploAdminBarPlugin],',
          '    server: {',
          '      ...existingServer,',
          '      proxy: {',
          '        ...vyploProxy,',
          '        ...existingProxy,',
          '      },',
          '    },',
          '    preview: {',
          '      ...existingPreview,',
          '      proxy: {',
          '        ...vyploProxy,',
          '        ...existingPreviewProxy,',
          '      },',
          '    },',
          '  };',
        ]),
    '}',
    '',
    '/**',
    ' * Wraps a Vite config object or function with Vyplo transparent dev proxy routes.',
    ' * @template T',
    ' * @param {T} [viteConfig]',
    ' * @param {string} [vyploUrl]',
    ' * @returns {T}',
    ' */',
    `function withVyploViteProxy(viteConfig = {}, vyploUrl = process.env.VYPLO_URL || ${defaultLit}) {`,
    '  const vyploProxy = getVyploViteProxyMap(vyploUrl);',
    '  if (typeof viteConfig === \'function\') {',
    '    return (env) => {',
    '      const resolved = viteConfig(env);',
    '      if (resolved && typeof resolved.then === \'function\') {',
    '        return resolved.then((cfg) => mergeVyploViteConfig(cfg, vyploProxy));',
    '      }',
    '      return mergeVyploViteConfig(resolved, vyploProxy);',
    '    };',
    '  }',
    '  return mergeVyploViteConfig(viteConfig, vyploProxy);',
    '}',
  ];

  if (cjs) {
    core.push('', 'module.exports = { withVyploViteProxy, getVyploViteProxyMap };', '');
  } else {
    core.push('', 'export { withVyploViteProxy, getVyploViteProxyMap };', 'export default withVyploViteProxy;', '');
  }
  return core.join('\n');
}

export function buildNuxtProxyHelperCode({ vyploUrl = DEFAULT_VYPLO_URL, cjs = false, adminBar = true } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const defaultLit = JSON.stringify(cleanUrl);
  const injectAdminBar = adminBar !== false;
  const routeRuleEntries = VYPLO_NUXT_PROXY_PATHS.map(
    (p) => `    ${JSON.stringify(p)}: { proxy: { to: \`\${cleanBase}${p}\`, fetchOptions: { redirect: 'manual' } } },`
  ).join('\n');

  const core = [
    '/**',
    ' * Vyplo Transparent Proxy Helper for Nuxt 3 / Nuxt 4 (Nitro routeRules)',
    ' * Proxies /admin, /api/v1, /api/forms, /media, /preview, /embed.js, /mcp & /llms.txt',
    ' * to your Vyplo CMS backend while preserving existing routeRules, hooks, Set-Cookie,',
    ' * 302 redirects, X-Forwarded-Host (same-origin CSRF), and server/api routes.',
    ' */',
    '',
    'const VYPLO_FORWARDED_HOST_PLUGIN = [',
    '  "const VYPLO_PROXY_PREFIXES = [\'/admin\', \'/api/admin\', \'/api/v1\', \'/api/forms\', \'/api/comments\', \'/api/leads\', \'/media\', \'/_vyplo\', \'/preview\', \'/forms\', \'/embed.js\', \'/mcp\', \'/llms.txt\', \'/llms-full.txt\', \'/vyplo-connect.md\'];",',
    '  "export default function (nitroApp) {",',
    '  "  nitroApp.hooks.hook(\'request\', (event) => {",',
    '  "    const reqUrl = String(event?.node?.req?.url || \'\').split(\'?\')[0];",',
    '  "    if (!VYPLO_PROXY_PREFIXES.some((p) => reqUrl === p || reqUrl.startsWith(p + \'/\') || reqUrl.startsWith(p + \'?\'))) return;",',
    '  "    const headers = event?.node?.req?.headers;",',
    '  "    if (!headers) return;",',
    '  "    const rawHost = typeof headers.host === \'string\' ? headers.host.trim() : \'\';",',
    '  "    if (/^[a-z0-9.:\\\\[\\\\]-]{1,253}$/i.test(rawHost)) {",',
    '  "      headers[\'x-forwarded-host\'] = rawHost;",',
    '  "    }",',
    '  "    const protoRaw = String(headers[\'x-forwarded-proto\'] || \'\').toLowerCase();",',
    '  "    if (protoRaw !== \'http\' && protoRaw !== \'https\') {",',
    '  "      const feHttps = /^https:\\\\/\\\\//i.test(String(process.env.VYPLO_FRONTEND_URL || \'\'));",',
    '  "      headers[\'x-forwarded-proto\'] = (event.node.req.socket?.encrypted || feHttps) ? \'https\' : \'http\';",',
    '  "    }",',
    '  "  });",',
    '  "}",',
    '].join("\\n");',
    '',
    '/**',
    ' * @param {string} [vyploUrl]',
    ' * @returns {Record<string, { proxy: { to: string; fetchOptions: { redirect: string } } }>}',
    ' */',
    `function getVyploNuxtRouteRules(vyploUrl = process.env.VYPLO_URL || ${defaultLit}) {`,
    `  const cleanBase = String(vyploUrl || ${defaultLit}).replace(/\\/+$/, '');`,
    '  return {',
    routeRuleEntries,
    '  };',
    '}',
    '',
    'function mergeVyploNuxtConfig(config, vyploRules) {',
    '  const cfg = config && typeof config === \'object\' ? config : {};',
    '  const existingRouteRules =',
    '    cfg.routeRules && typeof cfg.routeRules === \'object\' ? cfg.routeRules : {};',
    '  const existingHooks = cfg.hooks && typeof cfg.hooks === \'object\' ? cfg.hooks : {};',
    '  const prevNitroInit = existingHooks[\'nitro:init\'];',
    '  const mergedHooks = {',
    '    ...existingHooks,',
    '    \'nitro:init\': async (nitro) => {',
    '      if (typeof prevNitroInit === \'function\') await prevNitroInit(nitro);',
    '      const virtualId = \'#vyplo-forwarded-host\';',
    '      nitro.options.virtual = nitro.options.virtual || {};',
    '      nitro.options.virtual[virtualId] = VYPLO_FORWARDED_HOST_PLUGIN;',
    '      nitro.options.plugins = nitro.options.plugins || [];',
    '      if (!nitro.options.plugins.includes(virtualId)) {',
    '        nitro.options.plugins.push(virtualId);',
    '      }',
    '    },',
    '  };',
    ...(!injectAdminBar
      ? [
          '  return {',
          '    ...cfg,',
          '    hooks: mergedHooks,',
          '    routeRules: {',
          '      ...existingRouteRules,',
          '      ...vyploRules,',
          '    },',
          '  };',
        ]
      : [
          '  const existingApp = cfg.app && typeof cfg.app === \'object\' ? cfg.app : {};',
          '  const existingHead = existingApp.head && typeof existingApp.head === \'object\' ? existingApp.head : {};',
          '  const existingScripts = Array.isArray(existingHead.script) ? existingHead.script : [];',
          '  const hasAdminBarScript = existingScripts.some(',
          '    (s) =>',
          '      (typeof s === \'string\' && /\\/embed\\.js\\b/i.test(s)) ||',
          '      (s && typeof s === \'object\' && typeof s.src === \'string\' && /\\/embed\\.js\\b/i.test(s.src))',
          '  );',
          '  return {',
          '    ...cfg,',
          '    app: {',
          '      ...existingApp,',
          '      head: {',
          '        ...existingHead,',
          '        script: hasAdminBarScript',
          '          ? existingScripts',
          '          : [...existingScripts, { src: \'/embed.js\', defer: true }],',
          '      },',
          '    },',
          '    hooks: mergedHooks,',
          '    routeRules: {',
          '      ...existingRouteRules,',
          '      ...vyploRules,',
          '    },',
          '  };',
        ]),
    '}',
    '',
    '/**',
    ' * Wraps a Nuxt config object (or defineNuxtConfig(...) result) with Vyplo Nitro routeRules.',
    ' * @template T',
    ' * @param {T} [nuxtConfig]',
    ' * @param {string} [vyploUrl]',
    ' * @returns {T}',
    ' */',
    `function withVyploNuxtProxy(nuxtConfig = {}, vyploUrl = process.env.VYPLO_URL || ${defaultLit}) {`,
    '  const vyploRules = getVyploNuxtRouteRules(vyploUrl);',
    '  if (typeof nuxtConfig === \'function\') {',
    '    return (...args) => {',
    '      const resolved = nuxtConfig(...args);',
    '      if (resolved && typeof resolved.then === \'function\') {',
    '        return resolved.then((cfg) => mergeVyploNuxtConfig(cfg, vyploRules));',
    '      }',
    '      return mergeVyploNuxtConfig(resolved, vyploRules);',
    '    };',
    '  }',
    '  return mergeVyploNuxtConfig(nuxtConfig, vyploRules);',
    '}',
  ];

  if (cjs) {
    core.push('', 'module.exports = { withVyploNuxtProxy, getVyploNuxtRouteRules };', '');
  } else {
    core.push('', 'export { withVyploNuxtProxy, getVyploNuxtRouteRules };', 'export default withVyploNuxtProxy;', '');
  }
  return core.join('\n');
}

function buildProxyTypesDeclaration({ kind = 'vite' } = {}) {
  if (kind === 'next') {
    return [
      'export interface VyploRewriteRule {',
      '  source: string;',
      '  destination: string;',
      '}',
      'export declare function getVyploRewriteRules(vyploUrl?: string): VyploRewriteRule[];',
      'export declare function withVyploProxy<T = Record<string, unknown>>(nextConfig?: T, vyploUrl?: string): T;',
      'export default withVyploProxy;',
      '',
    ].join('\n');
  }
  if (kind === 'nuxt') {
    return [
      'export interface VyploNuxtRouteRule {',
      '  proxy: string | { to: string; fetchOptions?: { redirect?: string } };',
      '}',
      'export declare function getVyploNuxtRouteRules(vyploUrl?: string): Record<string, VyploNuxtRouteRule>;',
      'export declare function withVyploNuxtProxy<T = Record<string, unknown>>(nuxtConfig?: T, vyploUrl?: string): T;',
      'export default withVyploNuxtProxy;',
      '',
    ].join('\n');
  }
  return [
    'export interface VyploViteProxyEntry {',
    '  target: string;',
    '  changeOrigin: boolean;',
    '  xfwd: boolean;',
    '}',
    'export declare function getVyploViteProxyMap(vyploUrl?: string): Record<string, VyploViteProxyEntry>;',
    'export declare function withVyploViteProxy<T = Record<string, unknown>>(viteConfig?: T, vyploUrl?: string): T;',
    'export default withVyploViteProxy;',
    '',
  ].join('\n');
}

function writeProxyTypesIfNeeded(dir, stack, { kind = 'vite', cjs = false, force = false, dryRun = false } = {}) {
  const cfg = String(stack?.configFile || '').toLowerCase();
  const needsTypes = stack?.language === 'ts' || cfg.endsWith('.ts') || cfg.endsWith('.mts') || cfg.endsWith('.cts');
  if (!needsTypes) return null;
  const dtsFile = cjs ? 'vyplo.proxy.d.cts' : 'vyplo.proxy.d.mts';
  const dtsCode = buildProxyTypesDeclaration({ kind });
  const res = writeSafeFile(dir, path.join(dir, dtsFile), dtsCode, { force, dryRun });
  return { file: dtsFile, status: res.status };
}

export function buildStaticEmbedSnippet({ vyploUrl = DEFAULT_VYPLO_URL, defaultLang = 'en' } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const lang = validateLang(defaultLang);
  return [
    '<!-- Vyplo Drop-In Universal Embed Reference (Non-Destructive Snippet) -->',
    '<!-- Paste any of these blocks into your HTML pages to connect live Vyplo CMS content -->',
    '',
    '<!-- 1. Single CMS-Managed Content Block -->',
    '<section>',
    '  <h1 data-vyplo="hello-world:title">Fallback Title</h1>',
    '  <div data-vyplo="hello-world:body_html"></div>',
    '  <img data-vyplo="hello-world:featured_image" alt="">',
    '</section>',
    '',
    '<!-- 2. Dynamic Post List (native HTML <template>) -->',
    `<div data-vyplo-list="posts" data-vyplo-lang="${lang}" data-vyplo-limit="6">`,
    '  <template>',
    '    <article>',
    '      <h3 data-vyplo-field="title"></h3>',
    '      <p data-vyplo-field="summary"></p>',
    '      <a data-vyplo-field="url">Read more</a>',
    '    </article>',
    '  </template>',
    '</div>',
    '',
    '<!-- 3. Dynamic Vyplo Form -->',
    '<div data-vyplo-form="contact"></div>',
    '',
    '<!-- 4. Dynamic Post Comments Thread (replace "hello-world" with your post slug or numeric ID) -->',
    '<div data-vyplo-comments="hello-world"></div>',
    '',
    '<!-- 5. Vyplo Universal Embed Script (place before </body>; data-vyplo-edit-btn="true" enables cross-origin Admin Bar) -->',
    `<script src="${cleanUrl}/embed.js" data-vyplo-site="${cleanUrl}" data-vyplo-lang="${lang}" data-vyplo-edit-btn="true" defer></script>`,
    '',
  ].join('\n');
}

function buildAstroProxySnippet() {
  return [
    "import { withVyploViteProxy } from './vyplo.proxy.mjs';",
    '',
    'export default defineConfig({',
    '  vite: withVyploViteProxy({}),',
    '});',
  ].join('\n');
}

function buildReverseProxySnippet(vyploUrl) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  return [
    '# Caddyfile (Production Reverse Proxy)',
    'handle /admin* { reverse_proxy ' + cleanUrl + ' }',
    'handle /api/* { reverse_proxy ' + cleanUrl + ' }',
    'handle /media/* { reverse_proxy ' + cleanUrl + ' }',
    'handle /_vyplo/* { reverse_proxy ' + cleanUrl + ' }',
    'handle /preview/* { reverse_proxy ' + cleanUrl + ' }',
    'handle /forms/* { reverse_proxy ' + cleanUrl + ' }',
    'handle /embed.js { reverse_proxy ' + cleanUrl + ' }',
    'handle /mcp { reverse_proxy ' + cleanUrl + ' }',
    'handle /llms.txt { reverse_proxy ' + cleanUrl + ' }',
    'handle /llms-full.txt { reverse_proxy ' + cleanUrl + ' }',
    'handle /vyplo-connect.md { reverse_proxy ' + cleanUrl + ' }',
    '',
    '# Nginx (Production Reverse Proxy)',
    'location ~ ^/(admin|api/admin|api/v1|api/forms|api/comments|api/leads|media|_vyplo|preview|forms|embed\\.js|mcp|llms\\.txt|llms-full\\.txt|vyplo-connect\\.md) {',
    `  proxy_pass ${cleanUrl};`,
    '  proxy_set_header Host $host;',
    '  proxy_set_header X-Forwarded-Proto $scheme;',
    '}',
  ].join('\n');
}

// ============================================================================
// Lightweight Comment/String/Brace-Aware Config Patcher (Zero Dependencies)
// ============================================================================

function isIdentChar(ch) {
  return ch !== undefined && /[A-Za-z0-9_$]/.test(ch);
}

/**
 * Scans JS/TS source skipping comments and string/template literals, yielding
 * top-level (depth === 0) occurrences matching `predicate(src, idx)`.
 */
function scanTopLevelMatches(src, matcher) {
  const matches = [];
  let i = 0;
  const n = src.length;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  const templateStack = [];

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    // Single or double quoted string
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    // Template literal start
    if (ch === '`') {
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '`') {
          i += 1;
          break;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          templateStack.push(braceDepth);
          braceDepth += 1;
          i += 2;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      if (templateStack.length > 0 && braceDepth === templateStack[templateStack.length - 1]) {
        templateStack.pop();
        i += 1;
        while (i < n) {
          if (src[i] === '\\') {
            i += 2;
            continue;
          }
          if (src[i] === '`') {
            i += 1;
            break;
          }
          if (src[i] === '$' && src[i + 1] === '{') {
            templateStack.push(braceDepth);
            braceDepth += 1;
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      i += 1;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      i += 1;
      continue;
    }

    if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && templateStack.length === 0) {
      const m = matcher(src, i);
      if (m) {
        matches.push(m);
        i = m.exprStart;
        continue;
      }
    }

    i += 1;
  }

  return matches;
}

function skipWsAndComments(src, start) {
  let i = start;
  const n = src.length;
  while (i < n) {
    if (/\s/.test(src[i])) {
      i += 1;
      continue;
    }
    if (src[i] === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (src[i] === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

const CONTINUATION_AFTER_NL_KEYWORDS = new Set(['as', 'satisfies', 'instanceof', 'in']);
const CONTINUATION_BEFORE_NL_KEYWORDS = new Set([
  'async',
  'function',
  'new',
  'typeof',
  'void',
  'await',
  'delete',
  'yield',
  'as',
  'satisfies',
  'in',
  'instanceof',
]);
const HARD_STATEMENT_KEYWORDS = new Set([
  'export',
  'import',
  'const',
  'let',
  'var',
  'if',
  'for',
  'while',
  'do',
  'switch',
  'try',
  'return',
  'throw',
  'break',
  'continue',
  'debugger',
]);

/**
 * Checks whether `identifier` appears as an actual code identifier outside
 * line/block comments and string/template literal text (still scanning `${...}`).
 */
function hasIdentifierOutsideCommentsAndStrings(src, identifier) {
  const n = src.length;
  const idLen = identifier.length;
  let i = 0;
  let braceDepth = 0;
  const templateStack = [];

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i = Math.min(n, i + 2);
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '`') {
          i += 1;
          break;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          templateStack.push(braceDepth);
          braceDepth += 1;
          i += 2;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      if (templateStack.length > 0 && braceDepth === templateStack[templateStack.length - 1]) {
        templateStack.pop();
        i += 1;
        while (i < n) {
          if (src[i] === '\\') {
            i += 2;
            continue;
          }
          if (src[i] === '`') {
            i += 1;
            break;
          }
          if (src[i] === '$' && src[i + 1] === '{') {
            templateStack.push(braceDepth);
            braceDepth += 1;
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      i += 1;
      continue;
    }

    if (
      src.startsWith(identifier, i) &&
      (i === 0 || !isIdentChar(src[i - 1])) &&
      !isIdentChar(src[i + idLen])
    ) {
      return true;
    }
    i += 1;
  }

  return false;
}

/**
 * Finds the exact bounds of a top-level expression starting at `exprStart`.
 * Safely handles multi-line objects, function calls, arrow functions, block
 * callbacks without trailing semicolons, TS casts (`as`/`satisfies`), ASI
 * statement boundaries across top-level newlines, semicolons, and trailing comments.
 */
function locateTopLevelExpressionEnd(src, exprStart) {
  const n = src.length;
  let i = skipWsAndComments(src, exprStart);
  if (i >= n) return null;

  // Never wrap `export default class ...`
  if (src.startsWith('class', i) && !isIdentChar(src[i + 5])) {
    return null;
  }

  const realStart = i;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  const templateStack = [];
  let lastCodeEnd = i;
  let sawSemi = false;
  let semiIdx = -1;
  let crossedNewlineAtTop = false;
  let lastTokenWasContinuation = false;
  let expectingFunctionBody = false;

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    const atTopLevel =
      braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && templateStack.length === 0;

    if (/\s/.test(ch)) {
      if (atTopLevel && (ch === '\n' || ch === '\r') && lastCodeEnd > realStart) {
        crossedNewlineAtTop = true;
      }
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      const commentStart = i + 2;
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      if (atTopLevel && lastCodeEnd > realStart) {
        const body = src.slice(commentStart, i);
        if (body.includes('\n') || body.includes('\r')) {
          crossedNewlineAtTop = true;
        }
      }
      i = Math.min(n, i + 2);
      continue;
    }
    if (ch === '\'' || ch === '"') {
      if (atTopLevel && crossedNewlineAtTop && !lastTokenWasContinuation) {
        break;
      }
      const quote = ch;
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      lastCodeEnd = i;
      if (atTopLevel) {
        lastTokenWasContinuation = false;
        crossedNewlineAtTop = false;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < n) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '`') {
          i += 1;
          break;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          templateStack.push(braceDepth);
          braceDepth += 1;
          i += 2;
          break;
        }
        i += 1;
      }
      lastCodeEnd = i;
      if (atTopLevel && templateStack.length === 0) {
        lastTokenWasContinuation = false;
        crossedNewlineAtTop = false;
      }
      continue;
    }

    if (ch === ';' && atTopLevel) {
      sawSemi = true;
      semiIdx = i;
      break;
    }

    if (ch === '{') {
      if (atTopLevel) {
        if (crossedNewlineAtTop && !lastTokenWasContinuation && !expectingFunctionBody) {
          break;
        }
        expectingFunctionBody = false;
        crossedNewlineAtTop = false;
      }
      braceDepth += 1;
      i += 1;
      lastCodeEnd = i;
      continue;
    }
    if (ch === '}') {
      if (braceDepth === 0) return null;
      braceDepth -= 1;
      i += 1;
      if (templateStack.length > 0 && braceDepth === templateStack[templateStack.length - 1]) {
        templateStack.pop();
        while (i < n) {
          if (src[i] === '\\') {
            i += 2;
            continue;
          }
          if (src[i] === '`') {
            i += 1;
            break;
          }
          if (src[i] === '$' && src[i + 1] === '{') {
            templateStack.push(braceDepth);
            braceDepth += 1;
            i += 2;
            break;
          }
          i += 1;
        }
      }
      lastCodeEnd = i;
      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && templateStack.length === 0) {
        lastTokenWasContinuation = false;
        crossedNewlineAtTop = false;
      }
      continue;
    }
    if (ch === '(') {
      if (atTopLevel) crossedNewlineAtTop = false;
      parenDepth += 1;
      i += 1;
      lastCodeEnd = i;
      continue;
    }
    if (ch === ')') {
      if (parenDepth === 0) return null;
      parenDepth -= 1;
      i += 1;
      lastCodeEnd = i;
      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && templateStack.length === 0) {
        lastTokenWasContinuation = false;
        crossedNewlineAtTop = false;
      }
      continue;
    }
    if (ch === '[') {
      if (atTopLevel) crossedNewlineAtTop = false;
      bracketDepth += 1;
      i += 1;
      lastCodeEnd = i;
      continue;
    }
    if (ch === ']') {
      if (bracketDepth === 0) return null;
      bracketDepth -= 1;
      i += 1;
      lastCodeEnd = i;
      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && templateStack.length === 0) {
        lastTokenWasContinuation = false;
        crossedNewlineAtTop = false;
      }
      continue;
    }

    if (!atTopLevel) {
      i += 1;
      lastCodeEnd = i;
      continue;
    }

    // Top-level identifier / keyword token
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < n && isIdentChar(src[end])) end += 1;
      const ident = src.slice(i, end);

      if (crossedNewlineAtTop) {
        if (HARD_STATEMENT_KEYWORDS.has(ident)) {
          break;
        }
        if (!lastTokenWasContinuation && !CONTINUATION_AFTER_NL_KEYWORDS.has(ident)) {
          break;
        }
      }

      if (ident === 'function') {
        expectingFunctionBody = true;
      }
      lastTokenWasContinuation = CONTINUATION_BEFORE_NL_KEYWORDS.has(ident);
      crossedNewlineAtTop = false;
      i = end;
      lastCodeEnd = i;
      continue;
    }

    // Top-level numeric literal
    if (/[0-9]/.test(ch)) {
      if (crossedNewlineAtTop && !lastTokenWasContinuation) {
        break;
      }
      let end = i + 1;
      while (end < n && /[A-Za-z0-9_.]/.test(src[end])) end += 1;
      lastTokenWasContinuation = false;
      crossedNewlineAtTop = false;
      i = end;
      lastCodeEnd = i;
      continue;
    }

    // Top-level operators & punctuation
    if (crossedNewlineAtTop && !lastTokenWasContinuation) {
      if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
        break;
      }
      if ((ch === '!' && next !== '=') || ch === '~') {
        break;
      }
    }

    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      lastTokenWasContinuation = false;
      crossedNewlineAtTop = false;
      i += 2;
      lastCodeEnd = i;
      continue;
    }

    if (ch === '=' && next === '>') {
      lastTokenWasContinuation = true;
      crossedNewlineAtTop = false;
      i += 2;
      lastCodeEnd = i;
      continue;
    }

    if (ch === '>' && next !== '=' && next !== '>' && i > realStart && /[A-Za-z0-9_$>\]}]/.test(src[i - 1])) {
      // Closing TypeScript generic angle bracket (e.g. `as Partial<NextConfig>`)
      lastTokenWasContinuation = false;
      crossedNewlineAtTop = false;
      i += 1;
      lastCodeEnd = i;
      continue;
    }

    lastTokenWasContinuation = /[=+\-*/%&|^?:,.<>!~]/.test(ch);
    crossedNewlineAtTop = false;
    i += 1;
    lastCodeEnd = i;
  }

  if (braceDepth !== 0 || parenDepth !== 0 || bracketDepth !== 0 || templateStack.length !== 0) {
    return null;
  }
  if (lastCodeEnd <= realStart) {
    return null;
  }

  return {
    realStart,
    exprEnd: lastCodeEnd,
    replaceEnd: sawSemi ? semiIdx + 1 : lastCodeEnd,
    hadSemi: sawSemi,
  };
}

function insertStatementAtTop(source, statement) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  let insertPos = 0;

  // Preserve shebang if present
  if (source.startsWith('#!')) {
    const nl = source.indexOf('\n');
    insertPos = nl >= 0 ? nl + 1 : source.length;
  }

  // Preserve leading 'use strict'; directive if present
  const rest = source.slice(insertPos);
  const strictMatch = rest.match(/^[ \t]*(?:'use strict'|"use strict");?[ \t]*\r?\n/);
  if (strictMatch) {
    insertPos += strictMatch[0].length;
  }

  return `${source.slice(0, insertPos)}${statement}${eol}${source.slice(insertPos)}`;
}

function patchEsmDefaultExport(source, helperName, importStatement) {
  const matches = scanTopLevelMatches(source, (src, idx) => {
    if (!src.startsWith('export', idx)) return null;
    if (idx > 0 && isIdentChar(src[idx - 1])) return null;
    if (isIdentChar(src[idx + 6])) return null;
    const afterExport = skipWsAndComments(src, idx + 6);
    if (!src.startsWith('default', afterExport)) return null;
    if (isIdentChar(src[afterExport + 7])) return null;
    return { start: idx, exprStart: afterExport + 7 };
  });

  if (matches.length !== 1) return null;
  const match = matches[0];
  const bounds = locateTopLevelExpressionEnd(source, match.exprStart);
  if (!bounds) return null;

  const expr = source.slice(bounds.realStart, bounds.exprEnd);
  const trailingBeforeSemi = bounds.hadSemi
    ? source.slice(bounds.exprEnd, bounds.replaceEnd - 1)
    : '';
  const wrapped = `export default ${helperName}(${expr});${trailingBeforeSemi}`;
  const patched = `${source.slice(0, match.start)}${wrapped}${source.slice(bounds.replaceEnd)}`;
  return insertStatementAtTop(patched, importStatement);
}

function patchCjsModuleExports(source, helperName, requireStatement) {
  const matches = scanTopLevelMatches(source, (src, idx) => {
    if (!src.startsWith('module', idx)) return null;
    if (idx > 0 && isIdentChar(src[idx - 1])) return null;
    if (isIdentChar(src[idx + 6])) return null;
    const dotIdx = skipWsAndComments(src, idx + 6);
    if (src[dotIdx] !== '.') return null;
    const expIdx = skipWsAndComments(src, dotIdx + 1);
    if (!src.startsWith('exports', expIdx) || isIdentChar(src[expIdx + 7])) return null;
    const eqIdx = skipWsAndComments(src, expIdx + 7);
    if (src[eqIdx] !== '=' || src[eqIdx + 1] === '=') return null;
    return { start: idx, exprStart: eqIdx + 1 };
  });

  if (matches.length !== 1) return null;
  const match = matches[0];
  const bounds = locateTopLevelExpressionEnd(source, match.exprStart);
  if (!bounds) return null;

  const expr = source.slice(bounds.realStart, bounds.exprEnd);
  const trailingBeforeSemi = bounds.hadSemi
    ? source.slice(bounds.exprEnd, bounds.replaceEnd - 1)
    : '';
  const wrapped = `module.exports = ${helperName}(${expr});${trailingBeforeSemi}`;
  const patched = `${source.slice(0, match.start)}${wrapped}${source.slice(bounds.replaceEnd)}`;
  return insertStatementAtTop(patched, requireStatement);
}

function detectCjsConfig(configFile, content, isModule) {
  if (!configFile) return false;
  if (configFile.endsWith('.cjs')) return true;
  if (configFile.endsWith('.mjs') || configFile.endsWith('.ts')) return false;
  // .js file: check syntax and package.json "type": "module"
  const hasEsmExport = scanTopLevelMatches(content, (src, idx) => {
    if (!src.startsWith('export', idx) || (idx > 0 && isIdentChar(src[idx - 1])) || isIdentChar(src[idx + 6])) {
      return null;
    }
    const afterExport = skipWsAndComments(src, idx + 6);
    if (!src.startsWith('default', afterExport) || isIdentChar(src[afterExport + 7])) return null;
    return { start: idx, exprStart: afterExport + 7 };
  }).length > 0;
  if (hasEsmExport) return false;
  if (!isModule) return true;
  return /\bmodule\.exports\b/.test(content);
}

/**
 * Safely creates vyplo.proxy.mjs/.cjs and configures next.config.* with withVyploProxy.
 */
export function patchNextConfig(targetDir, stack, { vyploUrl = DEFAULT_VYPLO_URL, dryRun = false, force = false } = {}) {
  const dir = path.resolve(targetDir);
  const cleanUrl = validateVyploUrl(vyploUrl);
  const existingConfigFile = stack.configFile;

  if (!existingConfigFile) {
    const proxyFile = 'vyplo.proxy.mjs';
    const proxyCode = buildNextProxyHelperCode({ vyploUrl: cleanUrl, cjs: false });
    const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });

    const newConfigFile = 'next.config.mjs';
    const configCode = [
      "import { withVyploProxy } from './vyplo.proxy.mjs';",
      '',
      '/** @type {import(\'next\').NextConfig} */',
      'const nextConfig = {};',
      '',
      'export default withVyploProxy(nextConfig);',
      '',
    ].join('\n');
    const configRes = writeSafeFile(dir, path.join(dir, newConfigFile), configCode, { force, dryRun });

    return {
      status: configRes.status,
      file: newConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
    };
  }

  const configPath = path.join(dir, existingConfigFile);
  const originalContent = readSafeUtf8(dir, configPath);
  const useCjs = detectCjsConfig(existingConfigFile, originalContent, stack.isModule);
  const proxyFile = useCjs ? 'vyplo.proxy.cjs' : 'vyplo.proxy.mjs';
  const proxyCode = buildNextProxyHelperCode({ vyploUrl: cleanUrl, cjs: useCjs });
  const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });
  writeProxyTypesIfNeeded(dir, stack, { kind: 'next', cjs: useCjs, force, dryRun });

  if (hasIdentifierOutsideCommentsAndStrings(originalContent, 'withVyploProxy')) {
    return {
      status: 'already_configured',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
    };
  }

  const patched = useCjs
    ? patchCjsModuleExports(
        originalContent,
        'withVyploProxy',
        `const { withVyploProxy } = require('./${proxyFile}');`
      )
    : patchEsmDefaultExport(
        originalContent,
        'withVyploProxy',
        `import { withVyploProxy } from './${proxyFile}';`
      );

  if (!patched) {
    const snippet = useCjs
      ? [
          `const { withVyploProxy } = require('./${proxyFile}');`,
          'module.exports = withVyploProxy(yourExistingNextConfig);',
        ].join('\n')
      : [
          `import { withVyploProxy } from './${proxyFile}';`,
          'export default withVyploProxy(yourExistingNextConfig);',
        ].join('\n');
    return {
      status: 'manual_snippet',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet,
    };
  }

  const backupRes = ensureOriginalBackup(dir, configPath, originalContent, { dryRun });
  if (!dryRun) {
    assertSafeTargetPath(dir, configPath);
    fs.writeFileSync(configPath, patched, 'utf8');
  }

  return {
    status: dryRun ? 'would_patch' : 'patched',
    file: existingConfigFile,
    proxyFile,
    proxyStatus: proxyRes.status,
    backupFile: `${existingConfigFile}.bak`,
    backupStatus: backupRes.status,
  };
}

/**
 * Safely creates vyplo.proxy.mjs/.cjs and configures vite.config.* with withVyploViteProxy.
 */
export function patchViteConfig(targetDir, stack, { vyploUrl = DEFAULT_VYPLO_URL, dryRun = false, force = false, adminBar = true } = {}) {
  const dir = path.resolve(targetDir);
  const cleanUrl = validateVyploUrl(vyploUrl);
  const existingConfigFile = stack.configFile;

  if (!existingConfigFile) {
    const proxyFile = 'vyplo.proxy.mjs';
    const proxyCode = buildViteProxyHelperCode({ vyploUrl: cleanUrl, cjs: false, adminBar });
    const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });
    writeProxyTypesIfNeeded(dir, stack, { kind: 'vite', cjs: false, force, dryRun });

    const newConfigFile = 'vite.config.mjs';
    const configCode =
      stack.framework === 'sveltekit'
        ? [
            "import { sveltekit } from '@sveltejs/kit/vite';",
            "import { withVyploViteProxy } from './vyplo.proxy.mjs';",
            '',
            'export default withVyploViteProxy({ plugins: [sveltekit()] });',
            '',
          ].join('\n')
        : [
            "import { withVyploViteProxy } from './vyplo.proxy.mjs';",
            '',
            'export default withVyploViteProxy({});',
            '',
          ].join('\n');
    const configRes = writeSafeFile(dir, path.join(dir, newConfigFile), configCode, { force, dryRun });

    return {
      status: configRes.status,
      file: newConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
    };
  }

  if (stack.framework === 'sveltekit' && !/^vite\.config\./i.test(existingConfigFile)) {
    const proxyFile = 'vyplo.proxy.mjs';
    const proxyCode = buildViteProxyHelperCode({ vyploUrl: cleanUrl, cjs: false, adminBar });
    const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });
    writeProxyTypesIfNeeded(dir, stack, { kind: 'vite', cjs: false, force, dryRun });
    const snippet = [
      "import { sveltekit } from '@sveltejs/kit/vite';",
      `import { withVyploViteProxy } from './${proxyFile}';`,
      '',
      'export default withVyploViteProxy({ plugins: [sveltekit()] });',
    ].join('\n');
    return {
      status: 'manual_snippet',
      file: null,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet,
    };
  }

  const configPath = path.join(dir, existingConfigFile);
  const originalContent = readSafeUtf8(dir, configPath);
  const useCjs = detectCjsConfig(existingConfigFile, originalContent, stack.isModule);
  const proxyFile = useCjs ? 'vyplo.proxy.cjs' : 'vyplo.proxy.mjs';
  const proxyCode = buildViteProxyHelperCode({ vyploUrl: cleanUrl, cjs: useCjs, adminBar });
  const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });
  writeProxyTypesIfNeeded(dir, stack, { kind: 'vite', cjs: useCjs, force, dryRun });

  if (hasIdentifierOutsideCommentsAndStrings(originalContent, 'withVyploViteProxy')) {
    return {
      status: 'already_configured',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
    };
  }

  const patched = useCjs
    ? patchCjsModuleExports(
        originalContent,
        'withVyploViteProxy',
        `const { withVyploViteProxy } = require('./${proxyFile}');`
      )
    : patchEsmDefaultExport(
        originalContent,
        'withVyploViteProxy',
        `import { withVyploViteProxy } from './${proxyFile}';`
      );

  if (!patched) {
    const snippet = useCjs
      ? [
          `const { withVyploViteProxy } = require('./${proxyFile}');`,
          'module.exports = withVyploViteProxy(yourExistingViteConfig);',
        ].join('\n')
      : [
          `import { withVyploViteProxy } from './${proxyFile}';`,
          'export default withVyploViteProxy(yourExistingViteConfig);',
        ].join('\n');
    return {
      status: 'manual_snippet',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet,
    };
  }

  const backupRes = ensureOriginalBackup(dir, configPath, originalContent, { dryRun });
  if (!dryRun) {
    assertSafeTargetPath(dir, configPath);
    fs.writeFileSync(configPath, patched, 'utf8');
  }

  return {
    status: dryRun ? 'would_patch' : 'patched',
    file: existingConfigFile,
    proxyFile,
    proxyStatus: proxyRes.status,
    backupFile: `${existingConfigFile}.bak`,
    backupStatus: backupRes.status,
  };
}

/**
 * Safely creates vyplo.proxy.mjs/.cjs and configures nuxt.config.* with withVyploNuxtProxy.
 */
export function patchNuxtConfig(targetDir, stack, { vyploUrl = DEFAULT_VYPLO_URL, dryRun = false, force = false, adminBar = true } = {}) {
  const dir = path.resolve(targetDir);
  const cleanUrl = validateVyploUrl(vyploUrl);
  const existingConfigFile = stack.configFile;

  if (!existingConfigFile) {
    const proxyFile = 'vyplo.proxy.mjs';
    const proxyCode = buildNuxtProxyHelperCode({ vyploUrl: cleanUrl, cjs: false, adminBar });
    const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });
    writeProxyTypesIfNeeded(dir, { ...stack, configFile: 'nuxt.config.ts', language: 'ts' }, { kind: 'nuxt', cjs: false, force, dryRun });

    const newConfigFile = 'nuxt.config.ts';
    const configCode = [
      "import { withVyploNuxtProxy } from './vyplo.proxy.mjs';",
      '',
      'export default withVyploNuxtProxy(defineNuxtConfig({}));',
      '',
    ].join('\n');
    const configRes = writeSafeFile(dir, path.join(dir, newConfigFile), configCode, { force, dryRun });

    return {
      status: configRes.status,
      file: newConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
    };
  }

  const configPath = path.join(dir, existingConfigFile);
  const originalContent = readSafeUtf8(dir, configPath);
  const useCjs = detectCjsConfig(existingConfigFile, originalContent, stack.isModule);
  const proxyFile = useCjs ? 'vyplo.proxy.cjs' : 'vyplo.proxy.mjs';
  const proxyCode = buildNuxtProxyHelperCode({ vyploUrl: cleanUrl, cjs: useCjs, adminBar });
  const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });
  writeProxyTypesIfNeeded(dir, stack, { kind: 'nuxt', cjs: useCjs, force, dryRun });

  if (hasIdentifierOutsideCommentsAndStrings(originalContent, 'withVyploNuxtProxy')) {
    return {
      status: 'already_configured',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
    };
  }

  const patched = useCjs
    ? patchCjsModuleExports(
        originalContent,
        'withVyploNuxtProxy',
        `const { withVyploNuxtProxy } = require('./${proxyFile}');`
      )
    : patchEsmDefaultExport(
        originalContent,
        'withVyploNuxtProxy',
        `import { withVyploNuxtProxy } from './${proxyFile}';`
      );

  if (!patched) {
    const snippet = useCjs
      ? [
          `const { withVyploNuxtProxy } = require('./${proxyFile}');`,
          'module.exports = withVyploNuxtProxy(defineNuxtConfig({ /* your config */ }));',
        ].join('\n')
      : [
          `import { withVyploNuxtProxy } from './${proxyFile}';`,
          'export default withVyploNuxtProxy(defineNuxtConfig({ /* your config */ }));',
        ].join('\n');
    return {
      status: 'manual_snippet',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet,
    };
  }

  const backupRes = ensureOriginalBackup(dir, configPath, originalContent, { dryRun });
  if (!dryRun) {
    assertSafeTargetPath(dir, configPath);
    fs.writeFileSync(configPath, patched, 'utf8');
  }

  return {
    status: dryRun ? 'would_patch' : 'patched',
    file: existingConfigFile,
    proxyFile,
    proxyStatus: proxyRes.status,
    backupFile: `${existingConfigFile}.bak`,
    backupStatus: backupRes.status,
  };
}

/**
 * Finds the balanced `{ ... }` span starting at `openBraceIdx` while skipping JS strings & comments.
 */
function findBalancedBraceSpan(source, openBraceIdx) {
  if (openBraceIdx < 0 || source[openBraceIdx] !== '{') return -1;
  let depth = 0;
  let quote = '';
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openBraceIdx; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Safely creates vyplo.proxy.mjs/.cjs and non-destructively patches astro.config.*
 * (wrapping an existing `vite: { ... }` object or injecting `vite: withVyploViteProxy({})` into `defineConfig({ ... })`).
 */
export function patchAstroConfig(targetDir, stack, { vyploUrl = DEFAULT_VYPLO_URL, dryRun = false, force = false } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const existingConfigFile = stack.configFile;
  const isCjs = existingConfigFile ? existingConfigFile.endsWith('.cjs') : false;
  const proxyFile = isCjs ? 'vyplo.proxy.cjs' : 'vyplo.proxy.mjs';
  const astroOmitPaths = [];
  const pagesDir = path.join(targetDir, 'src', 'pages');
  if (isRealDirectory(pagesDir)) {
    if (
      isRealDirectory(path.join(pagesDir, 'admin')) ||
      ['admin.astro', 'admin.ts', 'admin.js'].some((f) => isRegularFile(path.join(pagesDir, f)))
    ) {
      astroOmitPaths.push('/admin');
    }
    if (['llms.txt.ts', 'llms.txt.js', 'llms.txt.astro'].some((f) => isRegularFile(path.join(pagesDir, f)))) {
      astroOmitPaths.push('/llms.txt');
    }
  }
  const proxyCode = buildViteProxyHelperCode({ vyploUrl: cleanUrl, cjs: isCjs, includeAstroUsage: true, omitPaths: astroOmitPaths });
  const proxyRes = writeSafeFile(targetDir, path.join(targetDir, proxyFile), proxyCode, { force, dryRun });
  writeProxyTypesIfNeeded(targetDir, stack, { kind: 'vite', cjs: isCjs, force, dryRun });

  if (!existingConfigFile) {
    return {
      status: proxyRes.status,
      proxyFile,
      snippet: buildAstroProxySnippet(),
      reverseProxySnippet: buildReverseProxySnippet(cleanUrl),
    };
  }

  const configAbs = assertSafeTargetPath(targetDir, path.join(targetDir, existingConfigFile));
  const originalContent = fs.readFileSync(configAbs, 'utf8');

  if (hasIdentifierOutsideCommentsAndStrings(originalContent, 'withVyploViteProxy')) {
    return {
      status: 'already_configured',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      reverseProxySnippet: buildReverseProxySnippet(cleanUrl),
    };
  }

  const eol = originalContent.includes('\r\n') ? '\r\n' : '\n';
  const importLine = isCjs
    ? `const { withVyploViteProxy } = require('./${proxyFile}');`
    : `import { withVyploViteProxy } from './${proxyFile}';`;

  // Find `export default defineConfig({ ... })` or `export default { ... }`
  const exportMatch =
    originalContent.match(/export\s+default\s+defineConfig\s*\(\s*\{/) ||
    originalContent.match(/export\s+default\s*\{/);

  let patchedContent = null;
  if (exportMatch && typeof exportMatch.index === 'number') {
    const cfgOpenBrace = exportMatch.index + exportMatch[0].length - 1;
    const cfgCloseBrace = findBalancedBraceSpan(originalContent, cfgOpenBrace);
    if (cfgCloseBrace > cfgOpenBrace) {
      const cfgBody = originalContent.slice(cfgOpenBrace + 1, cfgCloseBrace);
      // Look for an existing top-level `vite: { ... }` property inside the config object
      let viteKeyIdx = -1;
      let depth = 0;
      let quote = '';
      let inLine = false;
      let inBlock = false;
      for (let i = 0; i < cfgBody.length; i += 1) {
        const ch = cfgBody[i];
        const next = cfgBody[i + 1];
        if (inLine) { if (ch === '\n') inLine = false; continue; }
        if (inBlock) { if (ch === '*' && next === '/') { inBlock = false; i += 1; } continue; }
        if (quote) { if (ch === '\\') { i += 1; continue; } if (ch === quote) quote = ''; continue; }
        if (ch === '/' && next === '/') { inLine = true; i += 1; continue; }
        if (ch === '/' && next === '*') { inBlock = true; i += 1; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
        if (ch === '{' || ch === '[' || ch === '(') { depth += 1; continue; }
        if (ch === '}' || ch === ']' || ch === ')') { depth = Math.max(0, depth - 1); continue; }
        if (depth === 0 && cfgBody.slice(i).match(/^vite\s*:\s*\{/)) {
          const prevCh = i > 0 ? cfgBody[i - 1] : '\n';
          if (!/[A-Za-z0-9_$]/.test(prevCh)) {
            viteKeyIdx = cfgOpenBrace + 1 + i;
            break;
          }
        }
      }

      if (viteKeyIdx !== -1) {
        const viteBraceStart = originalContent.indexOf('{', viteKeyIdx);
        const viteBraceEnd = findBalancedBraceSpan(originalContent, viteBraceStart);
        if (viteBraceEnd > viteBraceStart) {
          const innerViteObj = originalContent.slice(viteBraceStart, viteBraceEnd + 1);
          const bodyReplaced =
            originalContent.slice(0, viteBraceStart) +
            `withVyploViteProxy(${innerViteObj})` +
            originalContent.slice(viteBraceEnd + 1);
          patchedContent = `${importLine}${eol}${bodyReplaced}`;
        }
      } else {
        // No existing `vite:` key: cleanly inject `vite: withVyploViteProxy({})` into the config object
        const trimmedBody = cfgBody.trim();
        const isMultiline = cfgBody.includes('\n');
        let nextObj;
        if (!trimmedBody) {
          nextObj = `{${eol}  vite: withVyploViteProxy({}),${eol}}`;
        } else if (isMultiline) {
          const needsComma = !trimmedBody.endsWith(',');
          const bodyWithComma = needsComma
            ? cfgBody.replace(/(\s*)$/, `,$1`)
            : cfgBody;
          nextObj = `{${bodyWithComma}  vite: withVyploViteProxy({}),${eol}}`;
        } else {
          const needsComma = !trimmedBody.endsWith(',');
          nextObj = `{ ${trimmedBody}${needsComma ? ',' : ''} vite: withVyploViteProxy({}) }`;
        }
        const bodyReplaced =
          originalContent.slice(0, cfgOpenBrace) + nextObj + originalContent.slice(cfgCloseBrace + 1);
        patchedContent = `${importLine}${eol}${bodyReplaced}`;
      }
    }
  }

  if (!patchedContent) {
    return {
      status: 'manual_snippet',
      file: existingConfigFile,
      proxyFile,
      proxyStatus: proxyRes.status,
      snippet: buildAstroProxySnippet(),
      reverseProxySnippet: buildReverseProxySnippet(cleanUrl),
    };
  }

  const backupRes = writeSafeFile(targetDir, path.join(targetDir, `${existingConfigFile}.bak`), originalContent, {
    force: false,
    dryRun,
  });
  writeSafeFile(targetDir, configAbs, patchedContent, { force: true, dryRun });
  return {
    status: dryRun ? 'would_patch' : 'patched',
    file: existingConfigFile,
    proxyFile,
    proxyStatus: proxyRes.status,
    backupFile: `${existingConfigFile}.bak`,
    backupStatus: backupRes.status,
    reverseProxySnippet: buildReverseProxySnippet(cleanUrl),
  };
}

/**
 * Generates an invokable Laravel Controller (`app/Http/Controllers/VyploProxyController.php`)
 * so `php artisan route:cache` succeeds cleanly, while isolating cookies/auth headers to
 * sensitive routes only and stripping Laravel session cookies from upstream calls.
 */
export function buildLaravelProxyControllerCode({ vyploUrl = DEFAULT_VYPLO_URL } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const phpEscapedUrl = cleanUrl.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  return [
    '<?php',
    '',
    'declare(strict_types=1);',
    '',
    'namespace App\\Http\\Controllers;',
    '',
    'use Illuminate\\Http\\Request;',
    'use Illuminate\\Http\\UploadedFile;',
    'use Illuminate\\Support\\Facades\\Http;',
    'use Symfony\\Component\\HttpFoundation\\Response;',
    '',
    'class VyploProxyController',
    '{',
    '    public function __invoke(Request $request): Response',
    '    {',
    "        $rawPath = ltrim($request->path(), '/');",
    "        $decodedPath = rawurldecode($rawPath);",
    '        if (',
    "            str_contains($decodedPath, '..') ||",
    "            str_contains($decodedPath, '\\\\') ||",
    '            preg_match(\'/[\\x00-\\x1f\\x7f]/\', $decodedPath) === 1 ||',
    "            stripos($rawPath, '%252e') !== false",
    '        ) {',
    "            return response('Bad Request', 400);",
    '        }',
    '',
    `        $cfgUrl = function_exists('config') ? (string) config('services.vyplo.url', '') : '';`,
    `        $envUrl = function_exists('env') ? (string) env('VYPLO_URL', '') : '';`,
    `        $base = rtrim($cfgUrl !== '' ? $cfgUrl : ($envUrl !== '' ? $envUrl : '${phpEscapedUrl}'), '/');`,
    "        if ($base === '' || preg_match('#^https?://#i', $base) !== 1) {",
    "            return response('Vyplo CMS backend misconfigured', 502);",
    '        }',
    '',
    '        $qs = $request->getQueryString();',
    "        $target = $base . '/' . $rawPath . ($qs !== null && $qs !== '' ? '?' . $qs : '');",
    '',
    "        $isSensitiveRoute = preg_match('#^(?:admin(?:/|$)|api/admin(?:/|$)|api/v1(?:/|$)|mcp(?:/|$)|wp-json(?:/|$)|preview(?:/|$)|forms(?:/|$)|api/forms(?:/|$)|api/comments(?:/|$)|api/leads(?:/|$))#i', $rawPath) === 1;",
    '',
    '        $forwardHeaderNames = [',
    "            'Accept',",
    "            'Accept-Language',",
    "            'Origin',",
    "            'Referer',",
    "            'User-Agent',",
    "            'X-Requested-With',",
    '        ];',
    '        if ($isSensitiveRoute) {',
    "            $forwardHeaderNames[] = 'Authorization';",
    "            $forwardHeaderNames[] = 'Cookie';",
    '        }',
    '',
    '        $headers = [',
    "            'X-Forwarded-Host' => $request->getHttpHost(),",
    "            'X-Forwarded-Proto' => $request->getScheme(),",
    '        ];',
    '',
    '        foreach ($forwardHeaderNames as $headerName) {',
    '            $value = $request->header($headerName);',
    "            if ($value !== null && $value !== '') {",
    "                $joined = is_array($value) ? implode(', ', $value) : (string) $value;",
    "                if ($headerName === 'Cookie') {",
    '                    $pairs = array_filter(',
    "                        array_map('trim', explode(';', $joined)),",
    "                        static fn (string $c): bool => $c !== '' && !preg_match('/^(?:laravel_session|XSRF-TOKEN)=/i', $c)",
    '                    );',
    "                    $joined = implode('; ', $pairs);",
    "                    if ($joined === '') {",
    '                        continue;',
    '                    }',
    '                }',
    '                $headers[$headerName] = $joined;',
    '            }',
    '        }',
    '',
    '        $method = strtoupper($request->method());',
    '        $pending = Http::withoutRedirecting()->timeout(30)->withHeaders($headers);',
    '',
    '        try {',
    "            if ($method !== 'GET' && $method !== 'HEAD') {",
    '                $raw = $request->getContent();',
    "                $ct = (string) ($request->header('Content-Type') ?? 'application/octet-stream');",
    "                $isMultipart = str_starts_with(strtolower($ct), 'multipart/form-data') || !empty($request->allFiles());",
    "                if ($isMultipart && $raw === '') {",
    '                    $mp = $pending->asMultipart();',
    '                    $appendFields = static function (array $items, string $prefix = \'\') use (&$appendFields, &$mp): void {',
    '                        foreach ($items as $k => $v) {',
    "                            $name = $prefix === '' ? (string) $k : $prefix . '[' . $k . ']';",
    "                            if (preg_match('/[\\r\\n\\0]/', $name) === 1) continue;",
    '                            if (is_array($v)) {',
    '                                $appendFields($v, $name);',
    '                            } elseif ($v !== null) {',
    '                                $mp = $mp->attach($name, (string) $v);',
    '                            }',
    '                        }',
    '                    };',
    '                    $appendFiles = static function (array $files, string $prefix = \'\') use (&$appendFiles, &$mp): void {',
    '                        foreach ($files as $k => $file) {',
    "                            $name = $prefix === '' ? (string) $k : $prefix . '[' . $k . ']';",
    "                            if (preg_match('/[\\r\\n\\0]/', $name) === 1) continue;",
    '                            if ($file instanceof UploadedFile && $file->isValid()) {',
    "                                $stream = @fopen($file->getRealPath(), 'rb');",
    "                                $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', basename((string) $file->getClientOriginalName())) ?: 'upload.bin';",
    '                                if ($stream !== false) {',
    '                                    $mp = $mp->attach($name, $stream, $safeName);',
    '                                }',
    '                            } elseif (is_array($file)) {',
    '                                $appendFiles($file, $name);',
    '                            }',
    '                        }',
    '                    };',
    '                    $appendFields($request->post());',
    '                    $appendFiles($request->allFiles());',
    '                    $upstream = $mp->send($method, $target);',
    "                } elseif ($raw !== '') {",
    '                    $upstream = $pending->withBody($raw, $ct)->send($method, $target);',
    '                } elseif (!empty($request->post())) {',
    "                    $upstream = $pending->asForm()->send($method, $target, ['form_params' => $request->post()]);",
    '                } else {',
    '                    $upstream = $pending->send($method, $target);',
    '                }',
    '            } else {',
    '                $upstream = $pending->send($method, $target);',
    '            }',
    '        } catch (\\Throwable $e) {',
    "            return response('Vyplo CMS backend unreachable', 502);",
    '        }',
    '',
    '        $resp = response($upstream->body(), $upstream->status());',
    '',
    '        $passHeaders = [',
    "            'Content-Type',",
    "            'Location',",
    "            'Cache-Control',",
    "            'Content-Disposition',",
    "            'Content-Security-Policy',",
    "            'X-Content-Type-Options',",
    "            'X-Frame-Options',",
    "            'Referrer-Policy',",
    "            'X-Robots-Tag',",
    "            'Vary',",
    "            'ETag',",
    "            'Retry-After',",
    "            'Access-Control-Allow-Origin',",
    "            'Access-Control-Allow-Methods',",
    "            'Access-Control-Allow-Headers',",
    '        ];',
    '',
    '        foreach ($passHeaders as $passName) {',
    '            $val = $upstream->header($passName);',
    "            if ($val !== null && $val !== '') {",
    '                $resp->header($passName, $val);',
    '            }',
    '        }',
    '',
    '        if ($isSensitiveRoute) {',
    '            foreach ($upstream->headers() as $headerKey => $headerValues) {',
    "                if (strtolower((string) $headerKey) === 'set-cookie') {",
    '                    foreach ((array) $headerValues as $cookie) {',
    "                        $resp->headers->set('Set-Cookie', $cookie, false);",
    '                    }',
    '                }',
    '            }',
    '        }',
    '',
    '        return $resp;',
    '    }',
    '}',
    '',
  ].join('\n');
}

/**
 * Generates a zero-dependency PSR-12 Laravel routes file (`routes/vyplo.php`)
 * backed by `App\Http\Controllers\VyploProxyController` (route:cache compatible)
 * that transparently proxies Vyplo CMS endpoints without `web` session/cookie/CSRF middleware pollution.
 */
export function buildLaravelProxyRoutesCode({ vyploUrl = DEFAULT_VYPLO_URL } = {}) {
  validateVyploUrl(vyploUrl);

  return [
    '<?php',
    '',
    '/**',
    ' * Vyplo CMS Transparent Reverse Proxy Routes for Laravel',
    ' *',
    ' * Generated by `npx vyplo connect`.',
    ' * Uses App\\Http\\Controllers\\VyploProxyController (route:cache compatible) with:',
    ' * - X-Forwarded-Host / X-Forwarded-Proto forwarding',
    ' * - Http::withoutRedirecting() 302 passthrough',
    ' * - Set-Cookie & Authorization isolation on sensitive routes only',
    ' * - Full web session/cookie/ValidateCsrfToken middleware excluded on proxied routes',
    ' */',
    '',
    'use App\\Http\\Controllers\\VyploProxyController;',
    'use Illuminate\\Support\\Facades\\Route;',
    '',
    '$vyploExcludedMiddleware = [',
    "    'App\\\\Http\\\\Middleware\\\\EncryptCookies',",
    "    'App\\\\Http\\\\Middleware\\\\VerifyCsrfToken',",
    '    \\Illuminate\\Cookie\\Middleware\\EncryptCookies::class,',
    '    \\Illuminate\\Cookie\\Middleware\\AddQueuedCookiesToResponse::class,',
    '    \\Illuminate\\Session\\Middleware\\StartSession::class,',
    '    \\Illuminate\\View\\Middleware\\ShareErrorsFromSession::class,',
    '    \\Illuminate\\Foundation\\Http\\Middleware\\VerifyCsrfToken::class,',
    '    \\Illuminate\\Foundation\\Http\\Middleware\\ValidateCsrfToken::class,',
    '];',
    '',
    'Route::withoutMiddleware($vyploExcludedMiddleware)->group(static function (): void {',
    '    // Public cacheable assets & LLM context (never polluted by StartSession / Set-Cookie)',
    "    Route::get('/embed.js', VyploProxyController::class);",
    "    Route::any('/media/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/_vyplo/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::get('/llms.txt', VyploProxyController::class);",
    "    Route::get('/llms-full.txt', VyploProxyController::class);",
    "    Route::get('/vyplo-connect.md', VyploProxyController::class);",
    '',
    '    // Admin, API, Forms, Preview & MCP',
    "    Route::any('/admin', VyploProxyController::class);",
    "    Route::any('/admin/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/api/admin/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/api/v1/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/api/forms', VyploProxyController::class);",
    "    Route::any('/api/forms/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/api/comments', VyploProxyController::class);",
    "    Route::any('/api/comments/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/api/leads', VyploProxyController::class);",
    "    Route::any('/api/leads/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/preview', VyploProxyController::class);",
    "    Route::any('/preview/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/mcp', VyploProxyController::class);",
    "    Route::any('/wp-json', VyploProxyController::class);",
    "    Route::any('/wp-json/{path}', VyploProxyController::class)->where('path', '.*');",
    "    Route::any('/forms', VyploProxyController::class);",
    "    Route::any('/forms/{path}', VyploProxyController::class)->where('path', '.*');",
    '});',
    '',
  ].join('\n');
}

function patchLaravelConfigServices(dir, { vyploUrl, defaultLang = 'en', dryRun = false } = {}) {
  const servicesRel = 'config/services.php';
  const servicesPath = path.join(dir, 'config', 'services.php');
  if (!isRegularFile(servicesPath)) return { status: 'not_found', file: null };
  const original = readSafeUtf8(dir, servicesPath);
  if (/['"]vyplo['"]\s*=>/.test(original)) {
    return { status: 'already_configured', file: servicesRel };
  }
  const closeIdx = original.lastIndexOf('];');
  if (closeIdx === -1) return { status: 'manual_snippet', file: servicesRel };

  const cleanUrl = validateVyploUrl(vyploUrl);
  const lang = validateLang(defaultLang);
  const phpEscapedUrl = cleanUrl.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const phpEscapedLang = lang.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const entry = [
    '',
    "    'vyplo' => [",
    `        'url' => env('VYPLO_URL', '${phpEscapedUrl}'),`,
    "        'token' => env('VYPLO_TOKEN', ''),",
    `        'default_lang' => env('VYPLO_DEFAULT_LANG', '${phpEscapedLang}'),`,
    '    ],',
    '',
  ].join(eol);

  ensureOriginalBackup(dir, servicesPath, original, { dryRun });
  const patched = `${original.slice(0, closeIdx)}${entry}${original.slice(closeIdx)}`;
  if (!dryRun) {
    assertSafeTargetPath(dir, servicesPath);
    fs.writeFileSync(servicesPath, patched, 'utf8');
  }
  return { status: dryRun ? 'would_patch' : 'patched', file: servicesRel };
}

/**
 * Safely writes `app/Http/Controllers/VyploProxyController.php` + `routes/vyplo.php`,
 * patches `config/services.php` (if present), and non-destructively requires `routes/vyplo.php`
 * from `routes/web.php` (creating `routes/web.php.bak` first). Never modifies `vite.config.js`.
 */
export function patchLaravelRoutes(targetDir, stack, { vyploUrl = DEFAULT_VYPLO_URL, defaultLang = 'en', dryRun = false, force = false } = {}) {
  const dir = path.resolve(targetDir);
  const cleanUrl = validateVyploUrl(vyploUrl);
  const ctrlFile = 'app/Http/Controllers/VyploProxyController.php';
  const ctrlCode = buildLaravelProxyControllerCode({ vyploUrl: cleanUrl });
  const ctrlRes = writeSafeFile(dir, path.join(dir, 'app', 'Http', 'Controllers', 'VyploProxyController.php'), ctrlCode, { force, dryRun });
  const proxyFile = 'routes/vyplo.php';
  const proxyCode = buildLaravelProxyRoutesCode({ vyploUrl: cleanUrl });
  const proxyRes = writeSafeFile(dir, path.join(dir, 'routes', 'vyplo.php'), proxyCode, { force, dryRun });
  const servicesRes = patchLaravelConfigServices(dir, { vyploUrl: cleanUrl, defaultLang, dryRun });
  const reverseProxySnippet = buildReverseProxySnippet(cleanUrl);

  const webRoutesRel = 'routes/web.php';
  const webRoutesPath = assertSafeTargetPath(dir, path.join(dir, 'routes', 'web.php'));
  if (!isRegularFile(webRoutesPath)) {
    return {
      status: 'manual_snippet',
      file: null,
      proxyFile,
      proxyStatus: proxyRes.status,
      controllerFile: ctrlFile,
      controllerStatus: ctrlRes.status,
      servicesStatus: servicesRes.status,
      backupFile: null,
      snippet: "require __DIR__ . '/vyplo.php';",
      reverseProxySnippet,
    };
  }

  const original = readSafeUtf8(dir, webRoutesPath);
  if (/vyplo\.php\b/i.test(original)) {
    return {
      status: 'already_configured',
      file: webRoutesRel,
      proxyFile,
      proxyStatus: proxyRes.status,
      controllerFile: ctrlFile,
      controllerStatus: ctrlRes.status,
      servicesStatus: servicesRes.status,
      backupFile: null,
      reverseProxySnippet,
    };
  }

  const backupRes = ensureOriginalBackup(dir, webRoutesPath, original, { dryRun });
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const requireSnippet =
    `// Vyplo CMS transparent proxy (/admin, /api/v1, /embed.js, /mcp)${eol}` +
    `require __DIR__ . '/vyplo.php';${eol}`;

  let patched;
  const closePhpMatch = original.match(/\?>\s*$/);
  if (closePhpMatch && typeof closePhpMatch.index === 'number') {
    const beforeClose = original.slice(0, closePhpMatch.index);
    const sep = beforeClose.endsWith('\n') ? eol : `${eol}${eol}`;
    patched = `${beforeClose}${sep}${requireSnippet}${eol}${original.slice(closePhpMatch.index)}`;
  } else {
    const sep = original.length === 0 ? '' : original.endsWith('\n') ? eol : `${eol}${eol}`;
    patched = `${original}${sep}${requireSnippet}`;
  }

  if (!dryRun) {
    assertSafeTargetPath(dir, webRoutesPath);
    fs.writeFileSync(webRoutesPath, patched, 'utf8');
  }

  return {
    status: dryRun ? 'would_patch' : 'patched',
    file: webRoutesRel,
    proxyFile,
    proxyStatus: proxyRes.status,
    controllerFile: ctrlFile,
    controllerStatus: ctrlRes.status,
    servicesStatus: servicesRes.status,
    backupFile: 'routes/web.php.bak',
    backupStatus: backupRes.status,
    reverseProxySnippet,
  };
}

/**
 * Generates zero-dependency CommonJS `vyplo.proxy.cjs` for `@angular/build:dev-server` (`ng serve`).
 * Works regardless of `"type": "module"` in `package.json`, runs before Angular SSR (`src/server.ts`),
 * forwards `X-Forwarded-Host` (`xfwd: true`), preserves `302` + `Set-Cookie`, and leaves Angular's own
 * `/api/*` routes (e.g. `/api/newsletter`, `/api/contact`) completely untouched.
 */
export function buildAngularProxyHelperCode({ vyploUrl = DEFAULT_VYPLO_URL } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const pathsJson = JSON.stringify(VYPLO_VITE_PROXY_PATHS, null, 2);

  return `// Generated by \`npx vyplo connect\` — Zero-dependency Angular Dev Server Proxy Helper
// Wired into angular.json -> architect.serve.options.proxyConfig
// Forwards Vyplo CMS routes to Vyplo while leaving your Angular SSR & custom /api/* endpoints untouched.

const VYPLO_TARGET = String(process.env.VYPLO_URL || ${JSON.stringify(cleanUrl)}).replace(/\\/+$/, '');
const VYPLO_VERIFY_TLS = !/^https:\\/\\/(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::|\\/|$)/i.test(VYPLO_TARGET);

const VYPLO_PROXY_PATHS = ${pathsJson};

/** @type {Record<string, { target: string; secure: boolean; changeOrigin: boolean; xfwd: boolean }>} */
const proxyConfig = {};
for (const route of VYPLO_PROXY_PATHS) {
  proxyConfig[route] = {
    target: VYPLO_TARGET,
    secure: VYPLO_VERIFY_TLS,
    changeOrigin: true,
    xfwd: true,
  };
}

module.exports = proxyConfig;
`;
}

/**
 * Safely generates `vyplo.proxy.cjs` and wires `proxyConfig: "vyplo.proxy.cjs"` into `angular.json`
 * (`projects.<app>.architect.serve.options.proxyConfig`, with `angular.json.bak` backup).
 * Never clobbers an existing custom `proxyConfig` unless `--force` is passed.
 */
export function patchAngularProxyConfig(targetDir, stack, { vyploUrl = DEFAULT_VYPLO_URL, dryRun = false, force = false } = {}) {
  const dir = path.resolve(targetDir);
  const cleanUrl = validateVyploUrl(vyploUrl);
  const proxyFile = 'vyplo.proxy.cjs';
  const proxyCode = buildAngularProxyHelperCode({ vyploUrl: cleanUrl });
  const proxyRes = writeSafeFile(dir, path.join(dir, proxyFile), proxyCode, { force, dryRun });
  const reverseProxySnippet = buildReverseProxySnippet(cleanUrl);

  const angularJsonRel = stack?.configFile || 'angular.json';
  const angularJsonAbs = path.join(dir, angularJsonRel);
  const manualSnippet = [
    '// In angular.json -> projects.<app>.architect.serve.options:',
    `"proxyConfig": "${proxyFile}"`,
    '',
    '// Or if you already have a JS/CJS proxy config, merge Vyplo routes:',
    `const vyploProxy = require('./${proxyFile}');`,
    'module.exports = { ...vyploProxy, /* your existing proxy rules */ };',
  ].join('\n');

  if (!isRegularFile(angularJsonAbs)) {
    return {
      status: 'manual_snippet',
      file: null,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet: manualSnippet,
      reverseProxySnippet,
    };
  }

  const original = readSafeUtf8(dir, angularJsonAbs);
  let parsed;
  try {
    parsed = JSON.parse(original);
  } catch {
    return {
      status: 'manual_snippet',
      file: angularJsonRel,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet: manualSnippet,
      reverseProxySnippet,
    };
  }

  const projects = parsed && typeof parsed.projects === 'object' && !Array.isArray(parsed.projects) ? parsed.projects : null;
  if (!projects) {
    return {
      status: 'manual_snippet',
      file: angularJsonRel,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet: manualSnippet,
      reverseProxySnippet,
    };
  }

  const serveTargets = [];
  for (const proj of Object.values(projects)) {
    if (!proj || typeof proj !== 'object' || Array.isArray(proj)) continue;
    const arch = (proj.architect && typeof proj.architect === 'object' && !Array.isArray(proj.architect))
      ? proj.architect
      : (proj.targets && typeof proj.targets === 'object' && !Array.isArray(proj.targets) ? proj.targets : null);
    if (arch && arch.serve && typeof arch.serve === 'object' && !Array.isArray(arch.serve)) {
      serveTargets.push(arch.serve);
    }
  }

  if (serveTargets.length === 0) {
    return {
      status: 'manual_snippet',
      file: angularJsonRel,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      snippet: manualSnippet,
      reverseProxySnippet,
    };
  }

  let patchedCount = 0;
  let alreadyCount = 0;
  for (const serve of serveTargets) {
    if (serve.options !== undefined && (typeof serve.options !== 'object' || serve.options === null || Array.isArray(serve.options))) {
      return {
        status: 'manual_snippet',
        file: angularJsonRel,
        proxyFile,
        proxyStatus: proxyRes.status,
        backupFile: null,
        snippet: manualSnippet,
        reverseProxySnippet,
      };
    }
    if (!serve.options) {
      serve.options = {};
    }
    const rawExisting = serve.options.proxyConfig;
    const existingProxy = typeof rawExisting === 'string' ? rawExisting.trim() : '';
    const normExisting = existingProxy.replace(/^\.\//, '');
    if (normExisting === proxyFile) {
      alreadyCount += 1;
      continue;
    }
    if ((existingProxy || (rawExisting !== undefined && rawExisting !== null && rawExisting !== '')) && !force) {
      return {
        status: 'manual_snippet',
        file: angularJsonRel,
        proxyFile,
        proxyStatus: proxyRes.status,
        backupFile: null,
        snippet: manualSnippet,
        reverseProxySnippet,
      };
    }
    serve.options.proxyConfig = proxyFile;
    patchedCount += 1;
  }

  if (patchedCount === 0 && alreadyCount > 0) {
    return {
      status: 'already_configured',
      file: angularJsonRel,
      proxyFile,
      proxyStatus: proxyRes.status,
      backupFile: null,
      reverseProxySnippet,
    };
  }

  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const formatted = JSON.stringify(parsed, null, 2).replace(/\n/g, eol) + eol;
  const backupRes = ensureOriginalBackup(dir, angularJsonAbs, original, { dryRun });
  if (!dryRun) {
    assertSafeTargetPath(dir, angularJsonAbs);
    fs.writeFileSync(angularJsonAbs, formatted, 'utf8');
  }

  return {
    status: dryRun ? 'would_patch' : 'patched',
    file: angularJsonRel,
    proxyFile,
    proxyStatus: proxyRes.status,
    backupFile: `${angularJsonRel}.bak`,
    backupStatus: backupRes.status,
    reverseProxySnippet,
  };
}

/**
 * Auto-detects a custom post URL route pattern (e.g. `/blog/{category}/{slug}/` or `/blog/{slug}`)
 * from Astro `src/pages/**`, SvelteKit `src/routes/**`, Next.js `app/**` / `pages/**`, Vite React Router, Angular Router, or Laravel `routes/web.php` (strictly read-only).
 */
export function detectPostUrlPattern(targetDir, framework) {
  const root = path.resolve(String(targetDir || '.'));

  // Laravel routes/web.php detection (flat Route::get('/blog/{slug}') and Route::prefix('blog')->group(...))
  if (framework === 'laravel') {
    const webRoutesAbs = path.join(root, 'routes', 'web.php');
    if (!fs.existsSync(webRoutesAbs)) return '';
    try {
      assertSafeTargetPath(root, webRoutesAbs);
      const st = fs.lstatSync(webRoutesAbs);
      if (st.isSymbolicLink() || !st.isFile() || st.size > 512 * 1024) return '';
      const rawSrc = fs.readFileSync(webRoutesAbs, 'utf8');
      // Strip block comments and full-line // or # comments so commented-out routes do not match
      const src = rawSrc
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^[ \t]*(?:\/\/|#).*$/gm, '');

      const normalizeLaravelRoute = (rawRoute) => {
        const trimmed = String(rawRoute || '').trim();
        if (!trimmed.includes('{') || /[\r\n\0$`#\\]|\s/.test(trimmed)) return '';
        const hasTrailing = trimmed.length > 1 && trimmed.endsWith('/');
        const segs = trimmed
          .replace(/^\/+|\/+$/g, '')
          .split('/')
          .filter(Boolean)
          .map((seg) => {
            const m = seg.match(/^\{([a-zA-Z0-9_]+)(?::([a-zA-Z0-9_]+))?\??\}$/);
            if (!m) {
              return /^[a-zA-Z0-9_-]+$/.test(seg) ? seg : '';
            }
            const param = m[1].toLowerCase();
            const binding = (m[2] || '').toLowerCase();
            if (param === 'category' || param === 'cat' || param === 'section') return '{category}';
            if (param === 'lang' || param === 'locale') return '{lang}';
            if (binding === 'slug' || param === 'slug' || param === 'post' || param === 'article' || param === 'id') {
              return '{slug}';
            }
            return '';
          });
        if (segs.some((s) => s === '') || !segs.includes('{slug}')) return '';
        if (segs.some((s) => /^(?:category|categorie|categories|author|auteur|authors|tag|tags|archive|page)$/i.test(s))) {
          return '';
        }
        const out = `/${segs.join('/')}${hasTrailing ? '/' : ''}`;
        return /^\/[a-zA-Z0-9/_\-{}]+$/.test(out) && !out.includes('..') ? out : '';
      };

      const laravelPatterns = [];
      const routeCallRe = /Route::(?:get|any)\s*\(\s*['"]([^'"]+)['"]/gi;

      // 1. Grouped prefix routes: Route::...->prefix('blog')->...->group(function () { ... })
      //    and Route::group(['prefix' => 'blog'], function () { ... })
      const groupRes = [
        /Route::(?:[^;]{0,400}?->)?prefix\s*\(\s*['"]([^'"]+)['"]\s*\)(?:[^;]{0,400}?)->group\s*\(\s*(?:static\s+)?function\s*\([^)]*\)\s*\{/gi,
        /Route::group\s*\(\s*\[[^\]]{0,400}['"]prefix['"]\s*=>\s*['"]([^'"]+)['"][^\]]{0,400}\]\s*,\s*(?:static\s+)?function\s*\([^)]*\)\s*\{/gi,
      ];
      for (const gre of groupRes) {
        let gm;
        while ((gm = gre.exec(src)) !== null) {
          const prefix = String(gm[1] || '').replace(/^\/+|\/+$/g, '');
          const openBraceIdx = gm.index + gm[0].length - 1;
          const closeBraceIdx = findBalancedBraceSpan(src, openBraceIdx);
          if (closeBraceIdx <= openBraceIdx) continue;
          const groupBody = src.slice(openBraceIdx + 1, closeBraceIdx);
          let im;
          routeCallRe.lastIndex = 0;
          while ((im = routeCallRe.exec(groupBody)) !== null) {
            const inner = String(im[1] || '').replace(/^\/+/, '');
            const combined = `/${[prefix, inner].filter(Boolean).join('/')}`;
            const normalized = normalizeLaravelRoute(combined);
            if (normalized) laravelPatterns.push(normalized);
          }
        }
      }

      // 2. Flat routes: Route::get('/blog/{slug}', ...) / Route::get('/articles/{post:slug}', ...)
      let fm;
      routeCallRe.lastIndex = 0;
      while ((fm = routeCallRe.exec(src)) !== null) {
        const normalized = normalizeLaravelRoute(fm[1]);
        if (normalized) laravelPatterns.push(normalized);
      }

      const scoredLaravel = [...new Set(laravelPatterns)]
        .map((pat) => {
          let score = 0;
          if (/^\/(?:blog|articles|posts|news)\//i.test(pat)) score += 20;
          if (pat.includes('{category}')) score += 10;
          if (pat.includes('{slug}')) score += 5;
          return { pat, score };
        })
        .sort((a, b) => b.score - a.score || a.pat.length - b.pat.length);

      return scoredLaravel[0]?.score >= 20 ? scoredLaravel[0].pat : '';
    } catch {
      return '';
    }
  }

  // React Router / Vite SPA route detection (e.g. <Route path="/blog/:slug" /> or path: "/blog/:category/:slug")
  if (framework === 'vite-react') {
    const routerCandidates = [
      'src/App.tsx',
      'src/App.jsx',
      'src/App.ts',
      'src/App.js',
      'src/router.tsx',
      'src/router.jsx',
      'src/router.ts',
      'src/router.js',
      'src/routes.tsx',
      'src/routes.jsx',
      'src/routes.ts',
      'src/routes.js',
      'src/main.tsx',
      'src/main.jsx',
    ];
    const reactPatterns = [];
    for (const rel of routerCandidates) {
      const abs = path.join(root, ...rel.split('/'));
      if (!fs.existsSync(abs)) continue;
      try {
        const st = fs.lstatSync(abs);
        if (st.isSymbolicLink() || !st.isFile() || st.size > 512 * 1024) continue;
        const src = fs.readFileSync(abs, 'utf8');
        const re = /\bpath\s*(?:=|:)\s*["'`](\/[^"'`\s?#]+)["'`]/g;
        let m;
        while ((m = re.exec(src)) !== null) {
          const rawRoute = String(m[1] || '').trim();
          if (!rawRoute.includes(':')) continue;
          const hasTrailing = rawRoute.length > 1 && rawRoute.endsWith('/');
          const cleanSegs = rawRoute
            .replace(/^\/+|\/+$/g, '')
            .split('/')
            .map((seg) => {
              if (!seg.startsWith(':')) return seg;
              const p = seg.slice(1).replace(/\?$/, '').toLowerCase();
              if (p === 'category' || p === 'cat' || p === 'section') return '{category}';
              if (p === 'lang' || p === 'locale') return '{lang}';
              if (p === 'slug' || p === 'post' || p === 'article' || p === 'id') return '{slug}';
              return '';
            });
          if (cleanSegs.some((s) => s === '') || !cleanSegs.includes('{slug}')) continue;
          // Exclude category/author/tag archives (e.g. /blog/categorie/:slug, /blog/auteur/:slug, /blog/category/:slug)
          if (cleanSegs.some((s) => /^(?:category|categorie|categories|author|auteur|authors|tag|tags|archive)$/i.test(s))) {
            continue;
          }
          reactPatterns.push(`/${cleanSegs.join('/')}${hasTrailing ? '/' : ''}`);
        }
      } catch {}
    }
    const scoredReact = reactPatterns
      .map((pat) => {
        let score = 0;
        if (/^\/(?:blog|articles|posts|news)\//i.test(pat)) score += 20;
        if (pat.includes('{category}')) score += 10;
        if (pat.includes('{slug}')) score += 5;
        return { pat, score };
      })
      .sort((a, b) => b.score - a.score);
    return scoredReact[0]?.score >= 20 ? scoredReact[0].pat : '';
  }

  // Angular Router detection (`src/app/app.routes.ts`, `app-routing.module.ts`, `*.routes.ts`)
  if (framework === 'angular') {
    const angularRouteFiles = [];
    const seenRouteFiles = new Set();
    const addAngularRouteFile = (abs) => {
      const norm = abs.toLowerCase();
      if (seenRouteFiles.has(norm)) return;
      try {
        assertSafeTargetPath(root, abs);
        const st = fs.lstatSync(abs);
        if (!st.isSymbolicLink() && st.isFile() && st.size <= 512 * 1024) {
          seenRouteFiles.add(norm);
          angularRouteFiles.push(abs);
        }
      } catch {}
    };

    for (const rel of ['src/app/app.routes.ts', 'src/app/app-routing.module.ts', 'src/app/routes.ts']) {
      addAngularRouteFile(path.join(root, ...rel.split('/')));
    }

    const appDir = path.join(root, 'src', 'app');
    if (isRealDirectory(path.join(root, 'src')) && isRealDirectory(appDir)) {
      const walkAngularRoutes = (curDir, depth) => {
        if (depth > 4 || angularRouteFiles.length >= 60) return;
        let dirents;
        try {
          dirents = fs.readdirSync(curDir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const d of dirents) {
          if (d.isSymbolicLink() || d.name.startsWith('.') || d.name === 'node_modules') continue;
          const abs = path.join(curDir, d.name);
          if (d.isDirectory()) {
            walkAngularRoutes(abs, depth + 1);
          } else if (d.isFile() && /(?:\.routes|-routing\.module)\.ts$/i.test(d.name) && !/\.spec\.ts$/i.test(d.name)) {
            addAngularRouteFile(abs);
          }
        }
      };
      walkAngularRoutes(appDir, 0);
    }

    const angularPatterns = new Set();
    const recordAngularPath = (rawPath) => {
      const cleaned = String(rawPath || '').trim().replace(/^\/+|\/+$/g, '');
      if (!cleaned || !cleaned.includes(':') || /[\r\n\0\s]/.test(cleaned)) return;
      const segs = cleaned.split('/').map((seg) => {
        const pm = seg.match(/^:([a-zA-Z0-9_-]+)$/);
        if (!pm) return seg;
        const p = pm[1].toLowerCase();
        if (p === 'category' || p === 'cat' || p === 'section') return '{category}';
        if (p === 'lang' || p === 'locale') return '{lang}';
        if (p === 'slug' || p === 'post' || p === 'article' || p === 'id') return '{slug}';
        return '';
      });
      if (segs.some((s) => s === '') || !segs.includes('{slug}')) return;
      if (segs.some((s) => /^(?:category|categorie|categories|author|auteur|authors|tag|tags|archive|page)$/i.test(s))) {
        return;
      }
      angularPatterns.add(`/${segs.join('/')}`);
    };

    for (const fileAbs of angularRouteFiles) {
      try {
        const rawSrc = fs.readFileSync(fileAbs, 'utf8');
        const src = rawSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
        // 1. Flat routes: { path: 'blog/:slug', ... }
        const flatRe = /\bpath\s*:\s*['"`]([^'"`\s?#]+)['"`]/g;
        let fm;
        while ((fm = flatRe.exec(src)) !== null) {
          recordAngularPath(fm[1]);
        }
        // 2. Nested children routes: { path: 'blog', children: [{ path: ':slug' }] }
        const parentRe = /\bpath\s*:\s*['"`]((?:[a-zA-Z0-9_-]+\/)?(?:blog|articles|posts|news))['"`]/gi;
        let pm;
        while ((pm = parentRe.exec(src)) !== null) {
          const parentPath = pm[1].replace(/^\/+|\/+$/g, '');
          const afterIdx = pm.index + pm[0].length;
          const tail = src.slice(afterIdx, afterIdx + 400);
          const childStart = tail.search(/\bchildren\s*:\s*\[/);
          if (childStart === -1) continue;
          const openBracket = src.indexOf('[', afterIdx + childStart);
          if (openBracket === -1) continue;
          let depth = 0;
          let closeBracket = -1;
          let inStr = '';
          for (let i = openBracket; i < src.length && i < openBracket + 8192; i++) {
            const ch = src[i];
            if (inStr) {
              if (ch === '\\') { i++; continue; }
              if (ch === inStr) inStr = '';
              continue;
            }
            if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
            if (ch === '[') depth++;
            else if (ch === ']') {
              depth--;
              if (depth === 0) { closeBracket = i; break; }
            }
          }
          if (closeBracket === -1) continue;
          const childSlice = src.slice(openBracket + 1, closeBracket);
          const childRe = /\bpath\s*:\s*['"`]([^'"`\s?#]+)['"`]/g;
          let cm;
          while ((cm = childRe.exec(childSlice)) !== null) {
            recordAngularPath(`${parentPath}/${cm[1]}`);
          }
        }
      } catch {}
    }

    const scoredAngular = [...angularPatterns]
      .map((pat) => {
        let score = 0;
        if (/^\/(?:\{lang\}\/)?(?:blog|articles|posts|news)\//i.test(pat)) score += 20;
        if (pat.includes('{category}')) score += 10;
        if (pat.includes('{slug}')) score += 5;
        return { pat, score };
      })
      .sort((a, b) => b.score - a.score || a.pat.length - b.pat.length);
    return scoredAngular[0]?.score >= 20 ? scoredAngular[0].pat : '';
  }

  if (!['astro', 'nextjs-app', 'nextjs-pages', 'nuxt', 'sveltekit'].includes(framework)) return '';
  const scanRoots =
    framework === 'astro'
      ? [{ dir: path.join(root, 'src', 'pages'), isAppRouter: false, isSvelteKit: false }]
      : framework === 'sveltekit'
        ? [{ dir: path.join(root, 'src', 'routes'), isAppRouter: false, isSvelteKit: true }]
        : framework === 'nuxt'
          ? [
              { dir: path.join(root, 'app', 'pages'), isAppRouter: false, isSvelteKit: false },
              { dir: path.join(root, 'src', 'pages'), isAppRouter: false, isSvelteKit: false },
              { dir: path.join(root, 'pages'), isAppRouter: false, isSvelteKit: false },
            ]
          : [
              { dir: path.join(root, 'src', 'app'), isAppRouter: true, isSvelteKit: false },
              { dir: path.join(root, 'app'), isAppRouter: true, isSvelteKit: false },
              { dir: path.join(root, 'src', 'pages'), isAppRouter: false, isSvelteKit: false },
              { dir: path.join(root, 'pages'), isAppRouter: false, isSvelteKit: false },
            ];

  const APP_ROUTER_PAGE_RE = /(?:^|\/)page\.(?:tsx|jsx|ts|js|mdx?)$/i;
  const SVELTEKIT_PAGE_RE = /(?:^|\/)\+page(?:@[^/]*)?\.svelte$/i;
  const NON_PAGE_FILE_RE =
    /(?:^|\/)(?:_app|_document|_error|404|500|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest|rss|feed|layout|loading|error|not-found|template|default|route)\.[^/]+$/i;

  const foundRoutes = [];
  const walk = (baseDir, curDir, depth, isAppRouter, isSvelteKit) => {
    if (depth > 5 || foundRoutes.length > 160) return;
    let dirents;
    try {
      dirents = fs.readdirSync(curDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of dirents) {
      if (d.isSymbolicLink() || d.name.startsWith('.') || d.name === 'api') continue;
      const abs = path.join(curDir, d.name);
      if (d.isDirectory()) {
        walk(baseDir, abs, depth + 1, isAppRouter, isSvelteKit);
      } else if (d.isFile()) {
        const rel = path.relative(baseDir, abs).replace(/\\/g, '/');
        if (isSvelteKit) {
          if (!SVELTEKIT_PAGE_RE.test(rel)) continue;
        } else if (isAppRouter) {
          if (!APP_ROUTER_PAGE_RE.test(rel)) continue;
        } else {
          if (NON_PAGE_FILE_RE.test(rel)) continue;
        }
        foundRoutes.push(rel);
      }
    }
  };

  for (const sr of scanRoots) {
    if (isRealDirectory(sr.dir)) {
      walk(sr.dir, sr.dir, 0, sr.isAppRouter, sr.isSvelteKit);
    }
  }

  const trailingSlash = framework === 'astro' ? '/' : '';
  const normalizeDynamicRoute = (rel) => {
    if (/[\r\n\0\s]/.test(rel)) return '';
    // Strip SvelteKit `/+page.svelte` (including layout-reset `+page@app.svelte`), Next.js App Router `/page.tsx`, or Astro/Nuxt/Pages extensions
    let route = rel
      .replace(/(?:^|\/)\+page(?:@[^/]*)?\.svelte$/i, '')
      .replace(/\/page\.(?:tsx|jsx|ts|js|mdx?)$/i, '')
      .replace(/\.(?:astro|vue|tsx|jsx|ts|js|mdx?)$/i, '')
      .replace(/\/index$/i, '');
    // Strip Next.js / SvelteKit route groups like `(marketing)/`
    route = route.replace(/(^|\/)\([^/]+\)(?=\/|$)/g, '$1').replace(/\/{2,}/g, '/').replace(/^\/+|\/+$/g, '');
    if (!route) return '';
    // Map dynamic segments `[category]` -> `{category}`, `[slug]` / `[...slug]` / `[id]` -> `{slug}`
    // Strip SvelteKit param matchers (e.g. `[slug=slug]` / `[legal=legal]`) and optional params (`[[lang]]`)
    const segs = route.split('/').map((seg) => {
      const normalizedSeg = seg.replace(/^\[\[([^\]]+)\]\]$/, '[$1]');
      const m = normalizedSeg.match(/^\[(?:\.\.\.)?([a-zA-Z0-9_-]+)(?:=[a-zA-Z0-9_-]+)?\]$/);
      if (!m) return seg;
      const param = m[1].toLowerCase();
      if (param === 'category' || param === 'cat' || param === 'section') return '{category}';
      if (param === 'lang' || param === 'locale') return '{lang}';
      if (param === 'slug' || param === 'post' || param === 'article' || param === 'id') return '{slug}';
      return '';
    });
    if (segs.some((s) => s === '') || !segs.includes('{slug}')) return '';
    // Exclude archive/pagination routes (e.g. /blog/categorie/[slug], /blog/auteur/[slug], /blog/page/[slug])
    if (segs.some((s) => /^(?:category|categorie|categories|author|auteur|authors|tag|tags|archive|page)$/i.test(s))) {
      return '';
    }
    const out = `/${segs.join('/')}${trailingSlash}`;
    return /^\/[a-zA-Z0-9/_\-{}]+$/.test(out) && !out.includes('..') ? out : '';
  };

  const candidates = foundRoutes
    .map(normalizeDynamicRoute)
    .filter((p) => Boolean(p) && /^\/[a-zA-Z0-9/_\-{}]+$/.test(p) && !p.includes('..'));

  // Prefer explicit blog/articles/posts routes with category+slug, then blog/posts/articles with slug; break ties by shortest canonical path
  const scored = candidates
    .map((pat) => {
      let score = 0;
      if (/^\/(?:\{lang\}\/)?(?:blog|articles|posts|news)\//i.test(pat)) score += 20;
      if (pat.includes('{category}')) score += 10;
      if (pat.includes('{slug}')) score += 5;
      return { pat, score };
    })
    .sort((a, b) => b.score - a.score || a.pat.length - b.pat.length);

  return scored[0]?.score >= 20 ? scored[0].pat : '';
}

// ============================================================================
// 3. Zero-Dependency Typed Client SDK Builder
// ============================================================================

function buildEnvBaseUrlExpr(framework, cleanUrl, isTs) {
  const fallbackLit = JSON.stringify(cleanUrl);
  if (framework === 'nextjs-app' || framework === 'nextjs-pages') {
    return `(typeof window !== 'undefined' ? ((typeof process !== 'undefined' ? process.env.NEXT_PUBLIC_VYPLO_URL : undefined) ?? '') : ((typeof process !== 'undefined' ? (process.env.VYPLO_URL ?? process.env.NEXT_PUBLIC_VYPLO_URL) : undefined) ?? ${fallbackLit}))`;
  }
  if (framework === 'vite-react') {
    const metaEnv = isTs
      ? `(import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.['VITE_VYPLO_URL']`
      : `import.meta.env?.['VITE_VYPLO_URL']`;
    return `((typeof import.meta !== 'undefined' ? ${metaEnv} : undefined) ?? (typeof window !== 'undefined' ? '' : ${fallbackLit}))`;
  }
  if (framework === 'astro') {
    const metaEnv = isTs
      ? `(import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env`
      : `import.meta.env`;
    return `(typeof window !== 'undefined' ? ((typeof import.meta !== 'undefined' ? ${metaEnv}?.['PUBLIC_VYPLO_URL'] : undefined) ?? '') : ((typeof import.meta !== 'undefined' ? (${metaEnv}?.['PUBLIC_VYPLO_URL'] ?? ${metaEnv}?.['VYPLO_URL']) : undefined) ?? ${fallbackLit}))`;
  }
  if (framework === 'nuxt') {
    const envExpr = isTs
      ? `(globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env`
      : `globalThis.process?.env`;
    const nuxtClient = isTs
      ? `(globalThis as unknown as { __NUXT__?: { config?: { public?: { vyploUrl?: string } } } }).__NUXT__?.config?.public?.['vyploUrl']`
      : `globalThis.__NUXT__?.config?.public?.vyploUrl`;
    return `(typeof window !== 'undefined' ? (${nuxtClient} ?? '') : (${envExpr}?.['VYPLO_URL'] ?? ${envExpr}?.['NUXT_PUBLIC_VYPLO_URL'] ?? ${fallbackLit}))`;
  }
  if (framework === 'sveltekit') {
    const procEnv = isTs
      ? `(globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env?.['VYPLO_URL']`
      : `globalThis.process?.env?.['VYPLO_URL']`;
    const metaEnv = isTs
      ? `(import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env`
      : `import.meta.env`;
    return `(typeof window !== 'undefined' ? ((typeof import.meta !== 'undefined' ? (${metaEnv}?.['VITE_VYPLO_URL'] ?? ${metaEnv}?.['PUBLIC_VYPLO_URL']) : undefined) ?? '') : (${procEnv} ?? (typeof import.meta !== 'undefined' ? (${metaEnv}?.['PUBLIC_VYPLO_URL'] ?? ${metaEnv}?.['VITE_VYPLO_URL']) : undefined) ?? ${fallbackLit}))`;
  }
  if (framework === 'angular') {
    const g = isTs
      ? `(globalThis as unknown as { process?: { env?: Record<string, string | undefined> }; VYPLO_URL?: string })`
      : `globalThis`;
    return `(typeof window !== 'undefined' ? (${g}['VYPLO_URL'] ?? '') : (${g}.process?.env?.['VYPLO_URL'] ?? ${g}['VYPLO_URL'] ?? ${fallbackLit}))`;
  }
  const winExpr = isTs
    ? `(window as Window & { VYPLO_URL?: string }).VYPLO_URL`
    : `window.VYPLO_URL`;
  return `(typeof window !== 'undefined' ? (${winExpr} ?? '') : ${fallbackLit})`;
}

/**
 * Generates a zero-dependency standard-fetch Vyplo Client SDK in TypeScript or JavaScript.
 */
export function buildVyploClientCode({
  language = 'ts',
  framework = 'nextjs-app',
  vyploUrl = DEFAULT_VYPLO_URL,
  defaultLang = 'en',
} = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const lang = validateLang(defaultLang);
  const isTs = language === 'ts';
  const baseUrlExpr = buildEnvBaseUrlExpr(framework, cleanUrl, isTs);
  const langLit = JSON.stringify(lang);

  if (isTs) {
    return `/**
 * Vyplo Headless CMS Client SDK (Zero Dependencies)
 * Generated by \`npx vyplo connect\` for ${framework}
 * Regenerate custom collection types anytime with: npx vyplo types
 */

export type VyploLang = 'en' | 'fr' | 'ar' | 'es' | 'pt' | 'zh' | 'ja' | 'de';

export type VyploBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; id?: string; text: string }
  | { type: 'paragraph'; text: string; html: string }
  | { type: 'quote'; text: string }
  | { type: 'code'; code: string }
  | { type: 'list'; style: 'ordered' | 'unordered'; items: string[] }
  | { type: 'image'; url: string; alt: string; caption?: string }
  | { type: 'table'; rows: string[][] }
  | { type: 'accordion'; summary: string; text: string }
  | { type: 'callout'; text: string; html: string }
  | { type: 'embed'; url: string }
  | { type: 'divider' }
  | { type: 'container'; className?: string; text: string; html: string };

export interface VyploRobotsMeta {
  index?: boolean;
  noindex?: boolean;
  follow?: boolean;
  nofollow?: boolean;
  noarchive?: boolean;
  noimageindex?: boolean;
  nosnippet?: boolean;
  max_snippet?: number;
  max_video_preview?: number;
  max_image_preview?: 'none' | 'standard' | 'large' | string;
  robots_index?: number | boolean;
  robots_follow?: number | boolean;
  robots_noimageindex?: number | boolean;
  [key: string]: unknown;
}

export interface VyploPost {
  id: number;
  post_type: 'post';
  status?: string;
  is_pillar?: boolean;
  robots_meta?: VyploRobotsMeta | null;
  featured_media_id: number | null;
  featured_image: string | null;
  lang: VyploLang | string;
  slug: string;
  title: string;
  subtitle: string;
  summary: string;
  body_html: string;
  blocks?: VyploBlock[];
  seo_title: string;
  seo_description: string;
  canonical_url?: string | null;
  schema_type?: string | null;
  json_ld?: Record<string, unknown> | null;
  categories?: Array<{ id?: number; slug: string; name: string }>;
  tags?: Array<{ id?: number; slug: string; name: string }>;
  author?: { id?: number; name?: string; slug?: string; avatar_url?: string } | null;
  reading_time?: number;
  published_at: string | null;
  updated_at?: string | null;
}

export interface VyploPage {
  id: number;
  post_type?: 'page';
  status?: string;
  is_pillar?: boolean;
  robots_meta?: VyploRobotsMeta | null;
  featured_media_id: number | null;
  featured_image: string | null;
  lang: VyploLang | string;
  slug: string;
  title: string;
  subtitle: string;
  summary: string;
  body_html: string;
  blocks?: VyploBlock[];
  seo_title: string;
  seo_description: string;
  canonical_url?: string | null;
  schema_type?: string | null;
  json_ld?: Record<string, unknown> | null;
  published_at: string | null;
  updated_at?: string | null;
}

export interface VyploCategory {
  id: number;
  parent_id: number | null;
  post_count: number;
  slug: string;
  name: string;
  description: string;
}

export interface VyploCollectionItem<T = Record<string, unknown>> {
  id: number;
  slug: string;
  title: string;
  status: string;
  data: T;
  expanded?: Record<string, unknown>;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface VyploListResponse<T> {
  ok: boolean;
  lang?: string;
  collection?: string;
  total: number;
  limit: number;
  offset: number;
  count: number;
  data: T[];
}

export interface VyploFormFieldCondition {
  enabled: boolean;
  field: string;
  operator: 'equals' | 'not_equals' | 'contains' | 'checked' | 'not_empty';
  value: string;
}

export interface VyploFormField {
  name: string;
  label: string;
  type: string;
  required: boolean;
  width: 50 | 100;
  placeholder: string;
  default_value: string;
  options?: string[];
  condition?: VyploFormFieldCondition;
}

export interface VyploFormSpec {
  slug: string;
  title: string;
  fields: VyploFormField[];
  submit_label: string;
  confirmation_type: 'message' | 'redirect';
  turnstile_site_key?: string;
}

export interface VyploFormSubmitResult {
  ok: boolean;
  status: number;
  id?: number;
  confirmation_type?: 'message' | 'redirect';
  confirmation_message?: string;
  confirmation_redirect?: string;
  error?: string;
  errors?: Record<string, string>;
}

export interface VyploMenuItem {
  label: string;
  url: string;
  target?: string;
  children?: VyploMenuItem[];
  [key: string]: unknown;
}

export interface VyploSeoRuntime {
  allow_indexing: boolean;
  robots_meta: string;
  global_robots: VyploRobotsMeta;
  robots_txt: string;
  default_og_image: string;
  title_separator: string;
  twitter_card_type: string;
  llms_intro: string;
  indexnow_enabled?: boolean;
  indexnow_key?: string;
  local_seo?: {
    entity_type?: string;
    name?: string;
    logo_url?: string;
    phone?: string;
    address?: string;
    same_as?: string[];
    [key: string]: unknown;
  };
  edge_headers?: {
    html_cache_control?: string;
    hsts_enabled?: boolean;
    referrer_policy?: string;
    permissions_policy?: string;
    x_robots_rules?: Array<{ prefix: string; value: string }>;
    [key: string]: unknown;
  };
  modules: {
    sitemaps: boolean;
    redirects: boolean;
    geo_llms: boolean;
    schema: boolean;
    monitor_404?: boolean;
    indexnow?: boolean;
  };
}

export interface VyploSite {
  site_name: string;
  tagline: string;
  site_url: string;
  default_lang: VyploLang | string;
  languages: Array<VyploLang | string>;
  site_mode: 'fullstack' | 'static_host' | 'headless' | string;
  frontend_url: string;
  url_mode: 'root' | 'prefixed' | string;
  post_url_pattern: string;
  page_url_pattern: string;
  site_logo: string;
  site_icon: string;
  footer_text: string;
  posts_per_page: number;
  enable_toc: boolean;
  enable_social_share: boolean;
  social_share_networks: string[];
  enable_internal_analytics?: boolean;
  social_links: Record<string, string>;
  social_links_custom: Array<{ label: string; url: string }>;
  analytics: {
    ga4_id?: string;
    plausible_domain?: string;
    gsc_verification?: string;
    meta_pixel_id?: string;
    tiktok_pixel_id?: string;
    snapchat_pixel_id?: string;
    [key: string]: string | undefined;
  };
  seo: VyploSeoRuntime;
  colors: Record<string, string>;
  menus: {
    primary: VyploMenuItem[];
    footer: VyploMenuItem[];
  };
  categories: VyploCategory[];
}

export interface VyploRedirectRule {
  from_path: string;
  to_path: string;
  status_code: number;
  match_type: 'exact' | 'pattern' | string;
}

export interface VyploRedirectMatch {
  to: string;
  status_code: number;
  rule: VyploRedirectRule;
}

export interface VyploComment {
  id: number;
  content_id: number;
  parent_id: number | null;
  author_name: string;
  author_url: string;
  body: string;
  created_at: string;
}

export interface VyploCommentInput {
  content_id?: number;
  slug?: string;
  lang?: VyploLang | string;
  parent_id?: number | null;
  author_name: string;
  author_email?: string;
  author_url?: string;
  body: string;
}

export interface VyploCommentSubmitResult {
  ok: boolean;
  status: number;
  id?: number;
  comment_status?: string;
  error?: string;
}

export interface VyploPageViewPayload {
  path?: string;
  lang?: VyploLang | string;
  referrer?: string;
}

export interface VyploNotFoundPayload {
  path?: string;
  referrer?: string;
}

export interface VyploSiteSettings {
  site_config: Record<string, unknown>;
  seo_global: Record<string, unknown>;
  site?: VyploSite;
}

export interface VyploFetchOptions {
  lang?: VyploLang | string;
  limit?: number;
  offset?: number;
  category?: string;
  tag?: string;
  q?: string;
  format?: 'html' | 'blocks';
  expand?: boolean;
  token?: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  headers?: Record<string, string>;
  cache?: RequestCache;
  signal?: AbortSignal;
  next?: {
    revalidate?: number | false;
    tags?: string[];
  };
}

type VyploRequestInit = RequestInit & {
  next?: {
    revalidate?: number | false;
    tags?: string[];
  };
};

const RAW_VYPLO_URL = ${baseUrlExpr};
export const VYPLO_URL: string = String(RAW_VYPLO_URL).replace(/\\/+$/, '');
const DEFAULT_LANG: VyploLang = ${langLit};

function resolveRequestBaseUrl(opts: VyploFetchOptions = {}): string {
  return opts.baseUrl !== undefined ? String(opts.baseUrl).replace(/\\/+$/, '') : VYPLO_URL;
}

function resolveAuthToken(opts: VyploFetchOptions = {}): string | undefined {
  const raw =
    opts.token ||
    (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env?.['VYPLO_TOKEN'];
  return raw && String(raw).trim() ? String(raw).trim() : undefined;
}

function hasAuthCredentials(opts: VyploFetchOptions = {}): boolean {
  if (resolveAuthToken(opts)) return true;
  const hdrs = opts.headers || {};
  return Boolean(hdrs['Authorization'] || hdrs['authorization']);
}

function buildRequestInit(opts: VyploFetchOptions = {}, method = 'GET', body?: string): VyploRequestInit {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(opts.headers || {}),
  };
  const token = resolveAuthToken(opts);
  if (token && !headers['Authorization'] && !headers['authorization']) {
    headers['Authorization'] = \`Bearer \${token}\`;
  }
  if (body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const init: VyploRequestInit = {
    method,
    headers,
    ...(opts.cache ? { cache: opts.cache } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.next ? { next: opts.next } : {}),
    ...(body !== undefined ? { body } : {}),
  };
  return init;
}

async function vyploFetchJson<T>(endpoint: string, opts: VyploFetchOptions = {}, allow404 = false): Promise<T | null> {
  const fetchFn = opts.fetch ?? fetch;
  const res = await fetchFn(\`\${resolveRequestBaseUrl(opts)}\${endpoint}\`, buildRequestInit(opts, 'GET'));
  if (allow404 && res.status === 404) return null;
  if (!res.ok) {
    let msg = \`Vyplo API request failed (\${res.status}) for \${endpoint}\`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody?.error) msg = \`\${msg}: \${errBody.error}\`;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export function getMediaUrl(pathOrUrl?: string | null): string {
  if (!pathOrUrl) return '';
  const raw = String(pathOrUrl).trim();
  if (!raw) return '';
  if (/^https?:\\/\\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return \`\${VYPLO_URL}\${raw}\`;
  const encoded = raw.split('/').map(encodeURIComponent).join('/');
  return \`\${VYPLO_URL}/media/\${encoded}\`;
}

export async function getPosts(opts: VyploFetchOptions = {}): Promise<VyploListResponse<VyploPost>> {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.category) params.set('category', String(opts.category));
  if (opts.tag) params.set('tag', String(opts.tag));
  if (opts.q) params.set('q', String(opts.q));
  if (opts.format === 'blocks') params.set('format', 'blocks');
  const data = await vyploFetchJson<VyploListResponse<VyploPost>>(\`/api/v1/posts?\${params.toString()}\`, opts);
  return data!;
}

export async function getPost(idOrSlug: string | number, opts: VyploFetchOptions = {}): Promise<VyploPost | null> {
  if (!String(idOrSlug || '').trim()) return null;
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.format === 'blocks') params.set('format', 'blocks');
  const key = encodeURIComponent(String(idOrSlug));
  const res = await vyploFetchJson<{ ok: boolean; data?: VyploPost }>(\`/api/v1/posts/\${key}?\${params.toString()}\`, opts, true);
  return res?.data ?? null;
}

export async function getPages(opts: VyploFetchOptions = {}): Promise<VyploListResponse<VyploPage>> {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.format === 'blocks') params.set('format', 'blocks');
  const data = await vyploFetchJson<VyploListResponse<VyploPage>>(\`/api/v1/pages?\${params.toString()}\`, opts);
  return data!;
}

export async function getPage(idOrSlug: string | number, opts: VyploFetchOptions = {}): Promise<VyploPage | null> {
  if (!String(idOrSlug || '').trim()) return null;
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.format === 'blocks') params.set('format', 'blocks');
  const key = encodeURIComponent(String(idOrSlug));
  const res = await vyploFetchJson<{ ok: boolean; data?: VyploPage }>(\`/api/v1/pages/\${key}?\${params.toString()}\`, opts, true);
  return res?.data ?? null;
}

export async function getCategories(opts: VyploFetchOptions = {}): Promise<VyploCategory[]> {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  const res = await vyploFetchJson<{ ok: boolean; data?: VyploCategory[] }>(\`/api/v1/categories?\${params.toString()}\`, opts);
  return Array.isArray(res?.data) ? res.data : [];
}

export async function getCollection<T = Record<string, unknown>>(
  typeSlug: string,
  opts: VyploFetchOptions = {}
): Promise<VyploListResponse<VyploCollectionItem<T>>> {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.expand) params.set('expand', '1');
  const slug = encodeURIComponent(String(typeSlug));
  const data = await vyploFetchJson<VyploListResponse<VyploCollectionItem<T>>>(
    \`/api/v1/collections/\${slug}?\${params.toString()}\`,
    opts
  );
  return data!;
}

export async function getCollectionItem<T = Record<string, unknown>>(
  typeSlug: string,
  idOrSlug: string | number,
  opts: VyploFetchOptions = {}
): Promise<VyploCollectionItem<T> | null> {
  if (!String(typeSlug || '').trim() || !String(idOrSlug || '').trim()) return null;
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.expand) params.set('expand', '1');
  const slug = encodeURIComponent(String(typeSlug));
  const key = encodeURIComponent(String(idOrSlug));
  const res = await vyploFetchJson<{ ok: boolean; data?: VyploCollectionItem<T> }>(
    \`/api/v1/collections/\${slug}/\${key}?\${params.toString()}\`,
    opts,
    true
  );
  return res?.data ?? null;
}

export async function getForm(slug: string, opts: VyploFetchOptions = {}): Promise<VyploFormSpec | null> {
  const key = encodeURIComponent(String(slug));
  const res = await vyploFetchJson<{ ok: boolean; form?: VyploFormSpec; data?: VyploFormSpec }>(
    \`/api/forms/\${key}\`,
    opts,
    true
  );
  return res?.form ?? res?.data ?? null;
}

export async function submitForm(
  slug: string,
  payload: Record<string, unknown>,
  opts: VyploFetchOptions = {}
): Promise<VyploFormSubmitResult> {
  const key = encodeURIComponent(String(slug));
  const fetchFn = opts.fetch ?? fetch;
  const res = await fetchFn(
    \`\${resolveRequestBaseUrl(opts)}/api/forms/\${key}/submit\`,
    buildRequestInit(opts, 'POST', JSON.stringify(payload ?? {}))
  );
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = { ok: false, error: \`Unexpected response (\${res.status})\` };
  }
  return {
    ok: Boolean(res.ok && body['ok'] !== false),
    status: res.status,
    ...(typeof body['id'] === 'number' ? { id: body['id'] } : {}),
    ...(body['confirmation_type'] ? { confirmation_type: body['confirmation_type'] as 'message' | 'redirect' } : {}),
    ...(typeof body['confirmation_message'] === 'string' ? { confirmation_message: body['confirmation_message'] } : {}),
    ...(typeof body['confirmation_redirect'] === 'string' ? { confirmation_redirect: body['confirmation_redirect'] } : {}),
    ...(typeof body['error'] === 'string' ? { error: body['error'] } : {}),
    ...(body['errors'] && typeof body['errors'] === 'object' ? { errors: body['errors'] as Record<string, string> } : {}),
  };
}

export async function getSite(opts: VyploFetchOptions = {}): Promise<VyploSite | null> {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  const res = await vyploFetchJson<{ ok: boolean; data?: VyploSite }>(\`/api/v1/site?\${params.toString()}\`, opts);
  return res?.data ?? null;
}

export async function getSiteSettings(opts: VyploFetchOptions = {}): Promise<VyploSiteSettings | null> {
  if (hasAuthCredentials(opts)) {
    const params = new URLSearchParams();
    if (opts.lang) params.set('lang', String(opts.lang));
    const qs = params.toString();
    const res = await vyploFetchJson<{ ok: boolean; data?: VyploSiteSettings }>(\`/api/v1/settings\${qs ? \`?\${qs}\` : ''}\`, opts);
    return res?.data ?? null;
  }
  const site = await getSite(opts);
  if (!site) return null;
  return {
    site_config: {
      site_name: site.site_name,
      tagline: site.tagline,
      site_url: site.site_url,
      default_lang: site.default_lang,
      languages: site.languages,
      site_mode: site.site_mode,
      frontend_url: site.frontend_url,
      url_mode: site.url_mode,
      post_url_pattern: site.post_url_pattern,
      page_url_pattern: site.page_url_pattern,
      site_logo: site.site_logo,
      site_icon: site.site_icon,
      footer_text: site.footer_text,
      posts_per_page: site.posts_per_page,
      enable_toc: site.enable_toc,
      enable_social_share: site.enable_social_share,
      social_share_networks: site.social_share_networks,
      enable_internal_analytics: Boolean(site.enable_internal_analytics),
      social_links: site.social_links,
      social_links_custom: site.social_links_custom,
      analytics: site.analytics,
    },
    seo_global: {
      allow_indexing: Boolean(site.seo?.allow_indexing),
      default_og_image: site.seo?.default_og_image || '',
      robots_txt: site.seo?.robots_txt || '',
      robots_meta: site.seo?.robots_meta || '',
      global_robots: site.seo?.global_robots || {},
    },
    site,
  };
}

export async function getRedirects(opts: VyploFetchOptions = {}): Promise<VyploRedirectRule[]> {
  const res = await vyploFetchJson<{ ok: boolean; count?: number; data?: VyploRedirectRule[] }>('/api/v1/redirects', opts);
  return Array.isArray(res?.data) ? res.data : [];
}

function normalizeRedirectPathname(rawPath: string): string {
  const clean = String(rawPath || '').trim().split(/[?#]/)[0] || '';
  if (!clean) return '';
  const withSlash = clean.startsWith('/') ? clean : \`/\${clean}\`;
  return withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
}

function sanitizeRedirectDestination(dest: string): string | null {
  const out = String(dest || '').trim();
  if (!out || /[\\u0000-\\u001f\\u007f]/.test(out)) return null;
  if (out.startsWith('/')) {
    if (out.startsWith('//') || out.startsWith('/\\\\')) return null;
    return out;
  }
  try {
    const u = new URL(out);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
      return u.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function matchRedirect(pathname: string, rules: VyploRedirectRule[] = []): VyploRedirectMatch | null {
  if (!Array.isArray(rules) || rules.length === 0) return null;
  const normReq = normalizeRedirectPathname(pathname);
  if (!normReq) return null;
  let decodedReq = normReq;
  try {
    decodedReq = normalizeRedirectPathname(decodeURIComponent(normReq));
  } catch {
    decodedReq = normReq;
  }
  const candidates = decodedReq && decodedReq !== normReq ? [normReq, decodedReq] : [normReq];
  const terminalCodes = new Set([410, 451]);
  const paramRe = /^\\[([a-zA-Z][a-zA-Z0-9_]{0,31})\\]$/;
  const restRe = /^\\[\\.\\.\\.([a-zA-Z][a-zA-Z0-9_]{0,31})\\]$/;
  const ctrlOrBsRe = /[\\u0000-\\u001f\\u007f\\\\]/;

  const exactRules: VyploRedirectRule[] = [];
  const patternRules: VyploRedirectRule[] = [];
  for (const rule of rules) {
    if (!rule || typeof rule.from_path !== 'string') continue;
    const isPattern = rule.match_type === 'pattern' || rule.from_path.includes('[');
    if (isPattern) patternRules.push(rule);
    else exactRules.push(rule);
  }

  for (const rule of exactRules) {
    const normFrom = normalizeRedirectPathname(rule.from_path);
    if (!normFrom || !candidates.includes(normFrom)) continue;
    const code = Number(rule.status_code || 301);
    if (terminalCodes.has(code)) {
      return { to: '', status_code: code, rule };
    }
    const safeTo = sanitizeRedirectDestination(rule.to_path);
    if (safeTo) return { to: safeTo, status_code: code, rule };
  }

  for (const rule of patternRules) {
    const pSegs = normalizeRedirectPathname(rule.from_path).split('/').filter(Boolean);
    if (pSegs.length === 0) continue;
    const code = Number(rule.status_code || 301);

    for (const reqCandidate of candidates) {
      const rSegs = reqCandidate.split('/').filter(Boolean);
      const params: Record<string, string> = Object.create(null);
      let matched = true;
      let consumedRest = false;

      for (let i = 0; i < pSegs.length; i++) {
        const ps = pSegs[i];
        const restMatch = ps.match(restRe);
        if (restMatch) {
          if (i >= rSegs.length) {
            matched = false;
            break;
          }
          const joined = rSegs.slice(i).join('/');
          if (joined.includes('..') || ctrlOrBsRe.test(joined)) {
            matched = false;
            break;
          }
          params[restMatch[1]] = joined;
          consumedRest = true;
          break;
        }
        if (i >= rSegs.length) {
          matched = false;
          break;
        }
        const paramMatch = ps.match(paramRe);
        if (paramMatch) {
          const val = rSegs[i];
          if (!val || val === '.' || val === '..' || ctrlOrBsRe.test(val)) {
            matched = false;
            break;
          }
          params[paramMatch[1]] = val;
        } else if (ps !== rSegs[i]) {
          matched = false;
          break;
        }
      }

      if (!matched || (!consumedRest && pSegs.length !== rSegs.length)) continue;
      if (terminalCodes.has(code)) {
        return { to: '', status_code: code, rule };
      }
      const substituted = String(rule.to_path || '').replace(
        /\\[(?:\\.\\.\\.)?([a-zA-Z][a-zA-Z0-9_]{0,31})\\]/g,
        (full, key: string) => (Object.prototype.hasOwnProperty.call(params, key) ? params[key].replace(/^\\/+/, '') : full)
      );
      const safeTo = sanitizeRedirectDestination(substituted);
      if (safeTo) return { to: safeTo, status_code: code, rule };
    }
  }

  return null;
}

export function resolveRobotsMeta(
  siteSeo?: Partial<VyploSeoRuntime> | null,
  entryRobotsMeta?: VyploRobotsMeta | string | null
): string {
  let entry: VyploRobotsMeta = {};
  if (typeof entryRobotsMeta === 'string') {
    const trimmed = entryRobotsMeta.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          entry = parsed as VyploRobotsMeta;
        }
      } catch {
        entry = {};
      }
    }
  } else if (entryRobotsMeta && typeof entryRobotsMeta === 'object' && !Array.isArray(entryRobotsMeta)) {
    entry = entryRobotsMeta;
  }

  if (siteSeo && siteSeo.allow_indexing === false) {
    const customNoindex = typeof siteSeo.robots_meta === 'string' ? siteSeo.robots_meta.trim() : '';
    return customNoindex && customNoindex.toLowerCase().includes('noindex')
      ? customNoindex
      : 'noindex, nofollow, noimageindex';
  }

  const entryForbidsIndex =
    entry.noindex === true ||
    entry.index === false ||
    entry.robots_index === 0 ||
    entry.robots_index === false;

  const hasCustomEntry =
    entryForbidsIndex ||
    entry.nofollow === true ||
    entry.follow === false ||
    entry.robots_follow === 0 ||
    entry.robots_follow === false ||
    entry.noarchive === true ||
    entry.noimageindex === true ||
    entry.robots_noimageindex === 1 ||
    entry.robots_noimageindex === true ||
    entry.nosnippet === true ||
    (entry.max_snippet !== undefined && entry.max_snippet !== null && String(entry.max_snippet) !== '') ||
    (entry.max_video_preview !== undefined && entry.max_video_preview !== null && String(entry.max_video_preview) !== '') ||
    Boolean(entry.max_image_preview);

  const hasGlobalRobots =
    Boolean(siteSeo && siteSeo.global_robots && typeof siteSeo.global_robots === 'object' && Object.keys(siteSeo.global_robots).length > 0);

  if (!hasCustomEntry && !hasGlobalRobots && typeof siteSeo?.robots_meta === 'string' && siteSeo.robots_meta.trim()) {
    return siteSeo.robots_meta.trim();
  }

  const globalRobots: VyploRobotsMeta = hasGlobalRobots
    ? (siteSeo!.global_robots as VyploRobotsMeta)
    : !siteSeo
      ? { index: true, max_snippet: -1, max_image_preview: 'large' }
      : {};

  const shouldIndex = entryForbidsIndex
    ? false
    : globalRobots.index !== false && globalRobots.noindex !== true && globalRobots.robots_index !== 0;

  const shouldFollow =
    entry.nofollow === true ||
    entry.follow === false ||
    entry.robots_follow === 0 ||
    entry.robots_follow === false
      ? false
      : entry.nofollow === false || entry.follow === true || entry.robots_follow === 1 || entry.robots_follow === true
        ? true
        : !(globalRobots.nofollow === true || globalRobots.follow === false || globalRobots.robots_follow === 0);

  const parts: string[] = [shouldIndex ? 'index' : 'noindex', shouldFollow ? 'follow' : 'nofollow'];

  const noarchive = entry.noarchive === true || (entry.noarchive !== false && globalRobots.noarchive === true);
  const noimageindex =
    entry.noimageindex === true ||
    entry.robots_noimageindex === 1 ||
    entry.robots_noimageindex === true ||
    (entry.noimageindex !== false &&
      entry.robots_noimageindex !== 0 &&
      entry.robots_noimageindex !== false &&
      (globalRobots.noimageindex === true ||
        globalRobots.robots_noimageindex === 1 ||
        globalRobots.robots_noimageindex === true));
  const nosnippet = entry.nosnippet === true || (entry.nosnippet !== false && globalRobots.nosnippet === true);

  if (noarchive) parts.push('noarchive');
  if (noimageindex) parts.push('noimageindex');
  if (nosnippet) parts.push('nosnippet');

  if (shouldIndex && !nosnippet) {
    const rawMaxSnippet =
      entry.max_snippet !== undefined && entry.max_snippet !== null && String(entry.max_snippet) !== ''
        ? entry.max_snippet
        : globalRobots.max_snippet;
    if (rawMaxSnippet !== undefined && rawMaxSnippet !== null && String(rawMaxSnippet) !== '') {
      const ms = Number(rawMaxSnippet);
      if (Number.isFinite(ms)) {
        parts.push(\`max-snippet:\${Math.max(-1, Math.min(500, Math.trunc(ms)))}\`);
      }
    }

    const rawMaxVideo =
      entry.max_video_preview !== undefined && entry.max_video_preview !== null && String(entry.max_video_preview) !== ''
        ? entry.max_video_preview
        : globalRobots.max_video_preview;
    if (rawMaxVideo !== undefined && rawMaxVideo !== null && String(rawMaxVideo) !== '') {
      const mv = Number(rawMaxVideo);
      if (Number.isFinite(mv)) {
        parts.push(\`max-video-preview:\${Math.max(-1, Math.min(600, Math.trunc(mv)))}\`);
      }
    }

    const rawMaxImg = String(entry.max_image_preview || globalRobots.max_image_preview || '').trim();
    if (rawMaxImg === 'none' || rawMaxImg === 'standard' || rawMaxImg === 'large') {
      parts.push(\`max-image-preview:\${rawMaxImg}\`);
    }
  }

  return parts.join(', ');
}

export async function getComments(idOrSlug: string | number, opts: VyploFetchOptions = {}): Promise<VyploComment[]> {
  const raw = String(idOrSlug ?? '').trim();
  if (!raw) return [];
  const params = new URLSearchParams();
  if ((typeof idOrSlug === 'number' && Number.isInteger(idOrSlug) && idOrSlug > 0) || (/^\\d+$/.test(raw) && Number(raw) > 0)) {
    params.set('content_id', String(Number(raw)));
  } else {
    params.set('slug', raw);
    params.set('lang', opts.lang || DEFAULT_LANG);
  }
  const res = await vyploFetchJson<{ ok: boolean; items?: VyploComment[]; data?: VyploComment[] }>(
    \`/api/comments?\${params.toString()}\`,
    opts,
    true
  );
  if (Array.isArray(res?.items)) return res.items;
  return Array.isArray(res?.data) ? res.data : [];
}

export async function submitComment(
  payload: VyploCommentInput,
  opts: VyploFetchOptions = {}
): Promise<VyploCommentSubmitResult> {
  const fetchFn = opts.fetch ?? fetch;
  const bodyPayload: Record<string, unknown> = { ...(payload || {}) };
  if (bodyPayload['slug'] && !bodyPayload['content_id'] && !bodyPayload['lang']) {
    bodyPayload['lang'] = opts.lang || DEFAULT_LANG;
  }
  const res = await fetchFn(
    \`\${resolveRequestBaseUrl(opts)}/api/comments\`,
    buildRequestInit(opts, 'POST', JSON.stringify(bodyPayload))
  );
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = { ok: false, error: \`Unexpected response (\${res.status})\` };
  }
  return {
    ok: Boolean(res.ok && body['ok'] !== false),
    status: res.status,
    ...(typeof body['id'] === 'number' ? { id: body['id'] } : {}),
    ...(typeof body['status'] === 'string' ? { comment_status: body['status'] } : {}),
    ...(typeof body['error'] === 'string' ? { error: body['error'] } : {}),
  };
}

export async function trackPageView(
  payload: VyploPageViewPayload | string = {},
  opts: VyploFetchOptions = {}
): Promise<boolean> {
  try {
    const fetchFn = opts.fetch ?? fetch;
    const isStr = typeof payload === 'string';
    const rawPath = isStr
      ? payload
      : payload?.path ?? (typeof window !== 'undefined' && window.location ? window.location.pathname : '/');
    const cleanPath = String(rawPath || '/').trim() || '/';
    const lang = (!isStr && payload?.lang) || opts.lang || DEFAULT_LANG;
    const referrer =
      !isStr && payload?.referrer !== undefined
        ? String(payload.referrer || '')
        : typeof document !== 'undefined'
          ? String(document.referrer || '')
          : '';
    const init = buildRequestInit(opts, 'POST', JSON.stringify({ path: cleanPath, lang, referrer }));
    const res = await fetchFn(\`\${resolveRequestBaseUrl(opts)}/api/v1/events/pageview\`, {
      ...init,
      ...(typeof window !== 'undefined' ? { keepalive: true } : {}),
    });
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export async function reportNotFound(
  payload: VyploNotFoundPayload | string = {},
  opts: VyploFetchOptions = {}
): Promise<boolean> {
  try {
    const fetchFn = opts.fetch ?? fetch;
    const isStr = typeof payload === 'string';
    const rawPath = isStr
      ? payload
      : payload?.path ?? (typeof window !== 'undefined' && window.location ? window.location.pathname : '');
    const cleanPath = String(rawPath || '').trim();
    if (!cleanPath) return false;
    const referrer =
      !isStr && payload?.referrer !== undefined
        ? String(payload.referrer || '')
        : typeof document !== 'undefined'
          ? String(document.referrer || '')
          : '';
    const init = buildRequestInit(opts, 'POST', JSON.stringify({ path: cleanPath, referrer }));
    const res = await fetchFn(\`\${resolveRequestBaseUrl(opts)}/api/v1/events/not-found\`, {
      ...init,
      ...(typeof window !== 'undefined' ? { keepalive: true } : {}),
    });
    return Boolean(res.ok);
  } catch {
    return false;
  }
}
${
  framework === 'astro'
    ? `
// ============================================================================
// Astro 5 Content Layer Loaders (Zero Dependencies — drop into src/content.config.ts)
// Example:
//   import { defineCollection } from 'astro:content';
//   import { vyploPostsLoader } from './lib/vyplo';
//   export const collections = { articles: defineCollection({ loader: vyploPostsLoader() }) };
// ============================================================================

export interface VyploAstroLoaderContext {
  store: {
    clear: () => void;
    set: (entry: { id: string; data: Record<string, unknown>; body?: string; rendered?: { html: string } }) => void;
  };
  logger?: { info: (msg: string) => void; warn: (msg: string) => void };
}

export function vyploPostsLoader(opts: VyploFetchOptions = {}) {
  return {
    name: 'vyplo-posts-loader',
    async load({ store, logger }: VyploAstroLoaderContext) {
      store.clear();
      const pageLimit = Math.min(100, Math.max(1, Number(opts.limit || 100)));
      let offset = 0;
      let total = Infinity;
      let loaded = 0;
      while (offset < total) {
        const res = await getPosts({ ...opts, limit: pageLimit, offset });
        const items = Array.isArray(res?.data) ? res.data : [];
        total = Number(res?.total ?? items.length);
        for (const item of items) {
          store.set({
            id: String(item.slug || item.id),
            data: item as unknown as Record<string, unknown>,
            body: item.body_html || '',
            rendered: { html: item.body_html || '' },
          });
          loaded += 1;
        }
        if (items.length < pageLimit) break;
        offset += items.length;
      }
      logger?.info(\`Loaded \${loaded} post(s) from Vyplo (\${VYPLO_URL})\`);
    },
  };
}

export function vyploPagesLoader(opts: VyploFetchOptions = {}) {
  return {
    name: 'vyplo-pages-loader',
    async load({ store, logger }: VyploAstroLoaderContext) {
      store.clear();
      const pageLimit = Math.min(100, Math.max(1, Number(opts.limit || 100)));
      let offset = 0;
      let total = Infinity;
      let loaded = 0;
      while (offset < total) {
        const res = await getPages({ ...opts, limit: pageLimit, offset });
        const items = Array.isArray(res?.data) ? res.data : [];
        total = Number(res?.total ?? items.length);
        for (const item of items) {
          store.set({
            id: String(item.slug || item.id),
            data: item as unknown as Record<string, unknown>,
            body: item.body_html || '',
            rendered: { html: item.body_html || '' },
          });
          loaded += 1;
        }
        if (items.length < pageLimit) break;
        offset += items.length;
      }
      logger?.info(\`Loaded \${loaded} page(s) from Vyplo (\${VYPLO_URL})\`);
    },
  };
}

export function vyploCollectionLoader(collectionSlug: string, opts: VyploFetchOptions = {}) {
  return {
    name: \`vyplo-collection-\${collectionSlug}-loader\`,
    async load({ store, logger }: VyploAstroLoaderContext) {
      store.clear();
      const pageLimit = Math.min(100, Math.max(1, Number(opts.limit || 100)));
      let offset = 0;
      let total = Infinity;
      let loaded = 0;
      while (offset < total) {
        const res = await getCollection(collectionSlug, { ...opts, limit: pageLimit, offset });
        const items = Array.isArray(res?.data) ? res.data : [];
        total = Number(res?.total ?? items.length);
        for (const item of items) {
          store.set({
            id: String(item.slug || item.id),
            data: item as unknown as Record<string, unknown>,
          });
          loaded += 1;
        }
        if (items.length < pageLimit) break;
        offset += items.length;
      }
      logger?.info(\`Loaded \${loaded} item(s) from Vyplo collection "\${collectionSlug}"\`);
    },
  };
}
`
    : ''
}`;
  }

  // Pure ES Module JavaScript SDK (zero TS syntax, passes `node --check`)
  return `/**
 * Vyplo Headless CMS Client SDK (Zero Dependencies)
 * Generated by \`npx vyplo connect\` for ${framework}
 */

const RAW_VYPLO_URL = ${baseUrlExpr};
export const VYPLO_URL = String(RAW_VYPLO_URL).replace(/\\/+$/, '');
const DEFAULT_LANG = ${langLit};

function resolveRequestBaseUrl(opts = {}) {
  return opts.baseUrl !== undefined ? String(opts.baseUrl).replace(/\\/+$/, '') : VYPLO_URL;
}

function resolveAuthToken(opts = {}) {
  const raw =
    opts.token ||
    (typeof process !== 'undefined' && process.env ? process.env.VYPLO_TOKEN : undefined);
  return raw && String(raw).trim() ? String(raw).trim() : undefined;
}

function hasAuthCredentials(opts = {}) {
  if (resolveAuthToken(opts)) return true;
  const hdrs = opts.headers || {};
  return Boolean(hdrs.Authorization || hdrs.authorization);
}

function buildRequestInit(opts = {}, method = 'GET', body = undefined) {
  const headers = {
    Accept: 'application/json',
    ...(opts.headers || {}),
  };
  const token = resolveAuthToken(opts);
  if (token && !headers.Authorization && !headers.authorization) {
    headers.Authorization = \`Bearer \${token}\`;
  }
  if (body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  return {
    method,
    headers,
    ...(opts.cache ? { cache: opts.cache } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.next ? { next: opts.next } : {}),
    ...(body !== undefined ? { body } : {}),
  };
}

async function vyploFetchJson(endpoint, opts = {}, allow404 = false) {
  const fetchFn = opts.fetch || fetch;
  const res = await fetchFn(\`\${resolveRequestBaseUrl(opts)}\${endpoint}\`, buildRequestInit(opts, 'GET'));
  if (allow404 && res.status === 404) return null;
  if (!res.ok) {
    let msg = \`Vyplo API request failed (\${res.status}) for \${endpoint}\`;
    try {
      const errBody = await res.json();
      if (errBody && errBody.error) msg = \`\${msg}: \${errBody.error}\`;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(msg);
  }
  return res.json();
}

export function getMediaUrl(pathOrUrl) {
  if (!pathOrUrl) return '';
  const raw = String(pathOrUrl).trim();
  if (!raw) return '';
  if (/^https?:\\/\\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return \`\${VYPLO_URL}\${raw}\`;
  const encoded = raw.split('/').map(encodeURIComponent).join('/');
  return \`\${VYPLO_URL}/media/\${encoded}\`;
}

export async function getPosts(opts = {}) {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.category) params.set('category', String(opts.category));
  if (opts.tag) params.set('tag', String(opts.tag));
  if (opts.q) params.set('q', String(opts.q));
  if (opts.format === 'blocks') params.set('format', 'blocks');
  return vyploFetchJson(\`/api/v1/posts?\${params.toString()}\`, opts);
}

export async function getPost(idOrSlug, opts = {}) {
  if (!String(idOrSlug || '').trim()) return null;
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.format === 'blocks') params.set('format', 'blocks');
  const key = encodeURIComponent(String(idOrSlug));
  const res = await vyploFetchJson(\`/api/v1/posts/\${key}?\${params.toString()}\`, opts, true);
  return res?.data ?? null;
}

export async function getPages(opts = {}) {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.format === 'blocks') params.set('format', 'blocks');
  return vyploFetchJson(\`/api/v1/pages?\${params.toString()}\`, opts);
}

export async function getPage(idOrSlug, opts = {}) {
  if (!String(idOrSlug || '').trim()) return null;
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.format === 'blocks') params.set('format', 'blocks');
  const key = encodeURIComponent(String(idOrSlug));
  const res = await vyploFetchJson(\`/api/v1/pages/\${key}?\${params.toString()}\`, opts, true);
  return res?.data ?? null;
}

export async function getCategories(opts = {}) {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  const res = await vyploFetchJson(\`/api/v1/categories?\${params.toString()}\`, opts);
  return Array.isArray(res?.data) ? res.data : [];
}

export async function getCollection(typeSlug, opts = {}) {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.offset !== undefined) params.set('offset', String(opts.offset));
  if (opts.expand) params.set('expand', '1');
  const slug = encodeURIComponent(String(typeSlug));
  return vyploFetchJson(\`/api/v1/collections/\${slug}?\${params.toString()}\`, opts);
}

export async function getCollectionItem(typeSlug, idOrSlug, opts = {}) {
  if (!String(typeSlug || '').trim() || !String(idOrSlug || '').trim()) return null;
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  if (opts.expand) params.set('expand', '1');
  const slug = encodeURIComponent(String(typeSlug));
  const key = encodeURIComponent(String(idOrSlug));
  const res = await vyploFetchJson(\`/api/v1/collections/\${slug}/\${key}?\${params.toString()}\`, opts, true);
  return res?.data ?? null;
}

export async function getForm(slug, opts = {}) {
  const key = encodeURIComponent(String(slug));
  const res = await vyploFetchJson(\`/api/forms/\${key}\`, opts, true);
  return res?.form ?? res?.data ?? null;
}

export async function submitForm(slug, payload, opts = {}) {
  const key = encodeURIComponent(String(slug));
  const fetchFn = opts.fetch || fetch;
  const res = await fetchFn(
    \`\${resolveRequestBaseUrl(opts)}/api/forms/\${key}/submit\`,
    buildRequestInit(opts, 'POST', JSON.stringify(payload ?? {}))
  );
  let body = {};
  try {
    body = await res.json();
  } catch {
    body = { ok: false, error: \`Unexpected response (\${res.status})\` };
  }
  return {
    ok: Boolean(res.ok && body.ok !== false),
    status: res.status,
    ...(typeof body.id === 'number' ? { id: body.id } : {}),
    ...(body.confirmation_type ? { confirmation_type: body.confirmation_type } : {}),
    ...(typeof body.confirmation_message === 'string' ? { confirmation_message: body.confirmation_message } : {}),
    ...(typeof body.confirmation_redirect === 'string' ? { confirmation_redirect: body.confirmation_redirect } : {}),
    ...(typeof body.error === 'string' ? { error: body.error } : {}),
    ...(body.errors && typeof body.errors === 'object' ? { errors: body.errors } : {}),
  };
}

export async function getSite(opts = {}) {
  const params = new URLSearchParams();
  params.set('lang', opts.lang || DEFAULT_LANG);
  const res = await vyploFetchJson(\`/api/v1/site?\${params.toString()}\`, opts);
  return res?.data ?? null;
}

export async function getSiteSettings(opts = {}) {
  if (hasAuthCredentials(opts)) {
    const params = new URLSearchParams();
    if (opts.lang) params.set('lang', String(opts.lang));
    const qs = params.toString();
    const res = await vyploFetchJson(\`/api/v1/settings\${qs ? \`?\${qs}\` : ''}\`, opts);
    return res?.data ?? null;
  }
  const site = await getSite(opts);
  if (!site) return null;
  return {
    site_config: {
      site_name: site.site_name,
      tagline: site.tagline,
      site_url: site.site_url,
      default_lang: site.default_lang,
      languages: site.languages,
      site_mode: site.site_mode,
      frontend_url: site.frontend_url,
      url_mode: site.url_mode,
      post_url_pattern: site.post_url_pattern,
      page_url_pattern: site.page_url_pattern,
      site_logo: site.site_logo,
      site_icon: site.site_icon,
      footer_text: site.footer_text,
      posts_per_page: site.posts_per_page,
      enable_toc: site.enable_toc,
      enable_social_share: site.enable_social_share,
      social_share_networks: site.social_share_networks,
      enable_internal_analytics: Boolean(site.enable_internal_analytics),
      social_links: site.social_links,
      social_links_custom: site.social_links_custom,
      analytics: site.analytics,
    },
    seo_global: {
      allow_indexing: Boolean(site.seo?.allow_indexing),
      default_og_image: site.seo?.default_og_image || '',
      robots_txt: site.seo?.robots_txt || '',
      robots_meta: site.seo?.robots_meta || '',
      global_robots: site.seo?.global_robots || {},
    },
    site,
  };
}

export async function getRedirects(opts = {}) {
  const res = await vyploFetchJson('/api/v1/redirects', opts);
  return Array.isArray(res?.data) ? res.data : [];
}

function normalizeRedirectPathname(rawPath) {
  const clean = String(rawPath || '').trim().split(/[?#]/)[0] || '';
  if (!clean) return '';
  const withSlash = clean.startsWith('/') ? clean : \`/\${clean}\`;
  return withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
}

function sanitizeRedirectDestination(dest) {
  const out = String(dest || '').trim();
  if (!out || /[\\u0000-\\u001f\\u007f]/.test(out)) return null;
  if (out.startsWith('/')) {
    if (out.startsWith('//') || out.startsWith('/\\\\')) return null;
    return out;
  }
  try {
    const u = new URL(out);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
      return u.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function matchRedirect(pathname, rules = []) {
  if (!Array.isArray(rules) || rules.length === 0) return null;
  const normReq = normalizeRedirectPathname(pathname);
  if (!normReq) return null;
  let decodedReq = normReq;
  try {
    decodedReq = normalizeRedirectPathname(decodeURIComponent(normReq));
  } catch {
    decodedReq = normReq;
  }
  const candidates = decodedReq && decodedReq !== normReq ? [normReq, decodedReq] : [normReq];
  const terminalCodes = new Set([410, 451]);
  const paramRe = /^\\[([a-zA-Z][a-zA-Z0-9_]{0,31})\\]$/;
  const restRe = /^\\[\\.\\.\\.([a-zA-Z][a-zA-Z0-9_]{0,31})\\]$/;
  const ctrlOrBsRe = /[\\u0000-\\u001f\\u007f\\\\]/;

  const exactRules = [];
  const patternRules = [];
  for (const rule of rules) {
    if (!rule || typeof rule.from_path !== 'string') continue;
    const isPattern = rule.match_type === 'pattern' || rule.from_path.includes('[');
    if (isPattern) patternRules.push(rule);
    else exactRules.push(rule);
  }

  for (const rule of exactRules) {
    const normFrom = normalizeRedirectPathname(rule.from_path);
    if (!normFrom || !candidates.includes(normFrom)) continue;
    const code = Number(rule.status_code || 301);
    if (terminalCodes.has(code)) {
      return { to: '', status_code: code, rule };
    }
    const safeTo = sanitizeRedirectDestination(rule.to_path);
    if (safeTo) return { to: safeTo, status_code: code, rule };
  }

  for (const rule of patternRules) {
    const pSegs = normalizeRedirectPathname(rule.from_path).split('/').filter(Boolean);
    if (pSegs.length === 0) continue;
    const code = Number(rule.status_code || 301);

    for (const reqCandidate of candidates) {
      const rSegs = reqCandidate.split('/').filter(Boolean);
      const params = Object.create(null);
      let matched = true;
      let consumedRest = false;

      for (let i = 0; i < pSegs.length; i++) {
        const ps = pSegs[i];
        const restMatch = ps.match(restRe);
        if (restMatch) {
          if (i >= rSegs.length) {
            matched = false;
            break;
          }
          const joined = rSegs.slice(i).join('/');
          if (joined.includes('..') || ctrlOrBsRe.test(joined)) {
            matched = false;
            break;
          }
          params[restMatch[1]] = joined;
          consumedRest = true;
          break;
        }
        if (i >= rSegs.length) {
          matched = false;
          break;
        }
        const paramMatch = ps.match(paramRe);
        if (paramMatch) {
          const val = rSegs[i];
          if (!val || val === '.' || val === '..' || ctrlOrBsRe.test(val)) {
            matched = false;
            break;
          }
          params[paramMatch[1]] = val;
        } else if (ps !== rSegs[i]) {
          matched = false;
          break;
        }
      }

      if (!matched || (!consumedRest && pSegs.length !== rSegs.length)) continue;
      if (terminalCodes.has(code)) {
        return { to: '', status_code: code, rule };
      }
      const substituted = String(rule.to_path || '').replace(
        /\\[(?:\\.\\.\\.)?([a-zA-Z][a-zA-Z0-9_]{0,31})\\]/g,
        (full, key) => (Object.prototype.hasOwnProperty.call(params, key) ? params[key].replace(/^\\/+/, '') : full)
      );
      const safeTo = sanitizeRedirectDestination(substituted);
      if (safeTo) return { to: safeTo, status_code: code, rule };
    }
  }

  return null;
}

export function resolveRobotsMeta(siteSeo = null, entryRobotsMeta = null) {
  let entry = {};
  if (typeof entryRobotsMeta === 'string') {
    const trimmed = entryRobotsMeta.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          entry = parsed;
        }
      } catch {
        entry = {};
      }
    }
  } else if (entryRobotsMeta && typeof entryRobotsMeta === 'object' && !Array.isArray(entryRobotsMeta)) {
    entry = entryRobotsMeta;
  }

  if (siteSeo && siteSeo.allow_indexing === false) {
    const customNoindex = typeof siteSeo.robots_meta === 'string' ? siteSeo.robots_meta.trim() : '';
    return customNoindex && customNoindex.toLowerCase().includes('noindex')
      ? customNoindex
      : 'noindex, nofollow, noimageindex';
  }

  const entryForbidsIndex =
    entry.noindex === true ||
    entry.index === false ||
    entry.robots_index === 0 ||
    entry.robots_index === false;

  const hasCustomEntry =
    entryForbidsIndex ||
    entry.nofollow === true ||
    entry.follow === false ||
    entry.robots_follow === 0 ||
    entry.robots_follow === false ||
    entry.noarchive === true ||
    entry.noimageindex === true ||
    entry.robots_noimageindex === 1 ||
    entry.robots_noimageindex === true ||
    entry.nosnippet === true ||
    (entry.max_snippet !== undefined && entry.max_snippet !== null && String(entry.max_snippet) !== '') ||
    (entry.max_video_preview !== undefined && entry.max_video_preview !== null && String(entry.max_video_preview) !== '') ||
    Boolean(entry.max_image_preview);

  const hasGlobalRobots =
    Boolean(siteSeo && siteSeo.global_robots && typeof siteSeo.global_robots === 'object' && Object.keys(siteSeo.global_robots).length > 0);

  if (!hasCustomEntry && !hasGlobalRobots && typeof siteSeo?.robots_meta === 'string' && siteSeo.robots_meta.trim()) {
    return siteSeo.robots_meta.trim();
  }

  const globalRobots = hasGlobalRobots
    ? siteSeo.global_robots
    : !siteSeo
      ? { index: true, max_snippet: -1, max_image_preview: 'large' }
      : {};

  const shouldIndex = entryForbidsIndex
    ? false
    : globalRobots.index !== false && globalRobots.noindex !== true && globalRobots.robots_index !== 0;

  const shouldFollow =
    entry.nofollow === true ||
    entry.follow === false ||
    entry.robots_follow === 0 ||
    entry.robots_follow === false
      ? false
      : entry.nofollow === false || entry.follow === true || entry.robots_follow === 1 || entry.robots_follow === true
        ? true
        : !(globalRobots.nofollow === true || globalRobots.follow === false || globalRobots.robots_follow === 0);

  const parts = [shouldIndex ? 'index' : 'noindex', shouldFollow ? 'follow' : 'nofollow'];

  const noarchive = entry.noarchive === true || (entry.noarchive !== false && globalRobots.noarchive === true);
  const noimageindex =
    entry.noimageindex === true ||
    entry.robots_noimageindex === 1 ||
    entry.robots_noimageindex === true ||
    (entry.noimageindex !== false &&
      entry.robots_noimageindex !== 0 &&
      entry.robots_noimageindex !== false &&
      (globalRobots.noimageindex === true ||
        globalRobots.robots_noimageindex === 1 ||
        globalRobots.robots_noimageindex === true));
  const nosnippet = entry.nosnippet === true || (entry.nosnippet !== false && globalRobots.nosnippet === true);

  if (noarchive) parts.push('noarchive');
  if (noimageindex) parts.push('noimageindex');
  if (nosnippet) parts.push('nosnippet');

  if (shouldIndex && !nosnippet) {
    const rawMaxSnippet =
      entry.max_snippet !== undefined && entry.max_snippet !== null && String(entry.max_snippet) !== ''
        ? entry.max_snippet
        : globalRobots.max_snippet;
    if (rawMaxSnippet !== undefined && rawMaxSnippet !== null && String(rawMaxSnippet) !== '') {
      const ms = Number(rawMaxSnippet);
      if (Number.isFinite(ms)) {
        parts.push(\`max-snippet:\${Math.max(-1, Math.min(500, Math.trunc(ms)))}\`);
      }
    }

    const rawMaxVideo =
      entry.max_video_preview !== undefined && entry.max_video_preview !== null && String(entry.max_video_preview) !== ''
        ? entry.max_video_preview
        : globalRobots.max_video_preview;
    if (rawMaxVideo !== undefined && rawMaxVideo !== null && String(rawMaxVideo) !== '') {
      const mv = Number(rawMaxVideo);
      if (Number.isFinite(mv)) {
        parts.push(\`max-video-preview:\${Math.max(-1, Math.min(600, Math.trunc(mv)))}\`);
      }
    }

    const rawMaxImg = String(entry.max_image_preview || globalRobots.max_image_preview || '').trim();
    if (rawMaxImg === 'none' || rawMaxImg === 'standard' || rawMaxImg === 'large') {
      parts.push(\`max-image-preview:\${rawMaxImg}\`);
    }
  }

  return parts.join(', ');
}

export async function getComments(idOrSlug, opts = {}) {
  const raw = String(idOrSlug ?? '').trim();
  if (!raw) return [];
  const params = new URLSearchParams();
  if ((typeof idOrSlug === 'number' && Number.isInteger(idOrSlug) && idOrSlug > 0) || (/^\\d+$/.test(raw) && Number(raw) > 0)) {
    params.set('content_id', String(Number(raw)));
  } else {
    params.set('slug', raw);
    params.set('lang', opts.lang || DEFAULT_LANG);
  }
  const res = await vyploFetchJson(\`/api/comments?\${params.toString()}\`, opts, true);
  if (Array.isArray(res?.items)) return res.items;
  return Array.isArray(res?.data) ? res.data : [];
}

export async function submitComment(payload, opts = {}) {
  const fetchFn = opts.fetch || fetch;
  const bodyPayload = { ...(payload || {}) };
  if (bodyPayload.slug && !bodyPayload.content_id && !bodyPayload.lang) {
    bodyPayload.lang = opts.lang || DEFAULT_LANG;
  }
  const res = await fetchFn(
    \`\${resolveRequestBaseUrl(opts)}/api/comments\`,
    buildRequestInit(opts, 'POST', JSON.stringify(bodyPayload))
  );
  let body = {};
  try {
    body = await res.json();
  } catch {
    body = { ok: false, error: \`Unexpected response (\${res.status})\` };
  }
  return {
    ok: Boolean(res.ok && body.ok !== false),
    status: res.status,
    ...(typeof body.id === 'number' ? { id: body.id } : {}),
    ...(typeof body.status === 'string' ? { comment_status: body.status } : {}),
    ...(typeof body.error === 'string' ? { error: body.error } : {}),
  };
}

export async function trackPageView(payload = {}, opts = {}) {
  try {
    const fetchFn = opts.fetch || fetch;
    const isStr = typeof payload === 'string';
    const rawPath = isStr
      ? payload
      : payload?.path ?? (typeof window !== 'undefined' && window.location ? window.location.pathname : '/');
    const cleanPath = String(rawPath || '/').trim() || '/';
    const lang = (!isStr && payload?.lang) || opts.lang || DEFAULT_LANG;
    const referrer =
      !isStr && payload?.referrer !== undefined
        ? String(payload.referrer || '')
        : typeof document !== 'undefined'
          ? String(document.referrer || '')
          : '';
    const init = buildRequestInit(opts, 'POST', JSON.stringify({ path: cleanPath, lang, referrer }));
    const res = await fetchFn(\`\${resolveRequestBaseUrl(opts)}/api/v1/events/pageview\`, {
      ...init,
      ...(typeof window !== 'undefined' ? { keepalive: true } : {}),
    });
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export async function reportNotFound(payload = {}, opts = {}) {
  try {
    const fetchFn = opts.fetch || fetch;
    const isStr = typeof payload === 'string';
    const rawPath = isStr
      ? payload
      : payload?.path ?? (typeof window !== 'undefined' && window.location ? window.location.pathname : '');
    const cleanPath = String(rawPath || '').trim();
    if (!cleanPath) return false;
    const referrer =
      !isStr && payload?.referrer !== undefined
        ? String(payload.referrer || '')
        : typeof document !== 'undefined'
          ? String(document.referrer || '')
          : '';
    const init = buildRequestInit(opts, 'POST', JSON.stringify({ path: cleanPath, referrer }));
    const res = await fetchFn(\`\${resolveRequestBaseUrl(opts)}/api/v1/events/not-found\`, {
      ...init,
      ...(typeof window !== 'undefined' ? { keepalive: true } : {}),
    });
    return Boolean(res.ok);
  } catch {
    return false;
  }
}
${
  framework === 'astro'
    ? `
// Astro 5 Content Layer Loaders (Zero Dependencies — drop into src/content.config.mjs)
export function vyploPostsLoader(opts = {}) {
  return {
    name: 'vyplo-posts-loader',
    async load({ store, logger }) {
      store.clear();
      const pageLimit = Math.min(100, Math.max(1, Number(opts.limit || 100)));
      let offset = 0;
      let total = Infinity;
      let loaded = 0;
      while (offset < total) {
        const res = await getPosts({ ...opts, limit: pageLimit, offset });
        const items = Array.isArray(res?.data) ? res.data : [];
        total = Number(res?.total ?? items.length);
        for (const item of items) {
          store.set({
            id: String(item.slug || item.id),
            data: item,
            body: item.body_html || '',
            rendered: { html: item.body_html || '' },
          });
          loaded += 1;
        }
        if (items.length < pageLimit) break;
        offset += items.length;
      }
      logger?.info(\`Loaded \${loaded} post(s) from Vyplo (\${VYPLO_URL})\`);
    },
  };
}

export function vyploPagesLoader(opts = {}) {
  return {
    name: 'vyplo-pages-loader',
    async load({ store, logger }) {
      store.clear();
      const pageLimit = Math.min(100, Math.max(1, Number(opts.limit || 100)));
      let offset = 0;
      let total = Infinity;
      let loaded = 0;
      while (offset < total) {
        const res = await getPages({ ...opts, limit: pageLimit, offset });
        const items = Array.isArray(res?.data) ? res.data : [];
        total = Number(res?.total ?? items.length);
        for (const item of items) {
          store.set({
            id: String(item.slug || item.id),
            data: item,
            body: item.body_html || '',
            rendered: { html: item.body_html || '' },
          });
          loaded += 1;
        }
        if (items.length < pageLimit) break;
        offset += items.length;
      }
      logger?.info(\`Loaded \${loaded} page(s) from Vyplo (\${VYPLO_URL})\`);
    },
  };
}

export function vyploCollectionLoader(collectionSlug, opts = {}) {
  return {
    name: \`vyplo-collection-\${collectionSlug}-loader\`,
    async load({ store, logger }) {
      store.clear();
      const pageLimit = Math.min(100, Math.max(1, Number(opts.limit || 100)));
      let offset = 0;
      let total = Infinity;
      let loaded = 0;
      while (offset < total) {
        const res = await getCollection(collectionSlug, { ...opts, limit: pageLimit, offset });
        const items = Array.isArray(res?.data) ? res.data : [];
        total = Number(res?.total ?? items.length);
        for (const item of items) {
          store.set({ id: String(item.slug || item.id), data: item });
          loaded += 1;
        }
        if (items.length < pageLimit) break;
        offset += items.length;
      }
      logger?.info(\`Loaded \${loaded} item(s) from Vyplo collection "\${collectionSlug}"\`);
    },
  };
}
`
    : ''
}`;
}

/**
 * Generates a zero-dependency native PHP Client SDK (`app/Services/VyploClient.php`)
 * for Laravel applications using Laravel's built-in `Illuminate\Support\Facades\Http`.
 */
export function buildLaravelClientPhpCode({ vyploUrl = DEFAULT_VYPLO_URL, defaultLang = 'en' } = {}) {
  const cleanUrl = validateVyploUrl(vyploUrl);
  const lang = validateLang(defaultLang);
  const phpEscapedUrl = cleanUrl.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const phpEscapedLang = lang.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  return [
    '<?php',
    '',
    'declare(strict_types=1);',
    '',
    '/**',
    ' * Vyplo Headless CMS Client SDK for Laravel (Zero Dependencies)',
    ' * Generated by `npx vyplo connect`.',
    ' */',
    '',
    'namespace App\\Services;',
    '',
    'use Illuminate\\Support\\Facades\\Http;',
    'use RuntimeException;',
    '',
    'class VyploClient',
    '{',
    '    private string $baseUrl;',
    '    private string $defaultLang;',
    '    private string $token;',
    '',
    '    public function __construct(',
    '        ?string $baseUrl = null,',
    '        ?string $defaultLang = null,',
    '        ?string $token = null',
    '    ) {',
    "        $cfgUrl = function_exists('config') ? (string) config('services.vyplo.url', '') : '';",
    "        $envUrl = function_exists('env') ? (string) env('VYPLO_URL', '') : '';",
    `        $resolvedUrl = $baseUrl ?? ($cfgUrl !== '' ? $cfgUrl : $envUrl);`,
    `        $this->baseUrl = rtrim($resolvedUrl !== '' ? $resolvedUrl : '${phpEscapedUrl}', '/');`,
    "        $cfgLang = function_exists('config') ? (string) config('services.vyplo.default_lang', '') : '';",
    "        $envLang = function_exists('env') ? (string) env('VYPLO_DEFAULT_LANG', '') : '';",
    `        $resolvedLang = $defaultLang ?? ($cfgLang !== '' ? $cfgLang : $envLang);`,
    `        $this->defaultLang = $resolvedLang !== '' ? $resolvedLang : '${phpEscapedLang}';`,
    "        $cfgToken = function_exists('config') ? (string) config('services.vyplo.token', '') : '';",
    "        $envToken = function_exists('env') ? (string) env('VYPLO_TOKEN', '') : '';",
    "        $this->token = $token ?? ($cfgToken !== '' ? $cfgToken : $envToken);",
    '    }',
    '',
    '    private function http()',
    '    {',
    '        $pending = Http::baseUrl($this->baseUrl)',
    '            ->acceptJson()',
    '            ->timeout(15);',
    '',
    "        if ($this->token !== '') {",
    '            $pending = $pending->withToken($this->token);',
    '        }',
    '',
    '        return $pending;',
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $query',
    '     * @return array<string, mixed>|null',
    '     */',
    '    private function getJson(string $endpoint, array $query = [], bool $allow404 = false): ?array',
    '    {',
    '        $response = $this->http()->get($endpoint, $query);',
    '',
    '        if ($allow404 && $response->status() === 404) {',
    '            return null;',
    '        }',
    '',
    '        if (!$response->successful()) {',
    '            $body = $response->json();',
    "            $detail = is_array($body) && isset($body['error']) ? ': ' . (string) $body['error'] : '';",
    '            throw new RuntimeException(',
    "                sprintf('Vyplo API request failed (%d) for %s%s', $response->status(), $endpoint, $detail)",
    '            );',
    '        }',
    '',
    '        $decoded = $response->json();',
    '        return is_array($decoded) ? $decoded : [];',
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $options',
    '     * @return array<string, mixed>',
    '     */',
    '    public function getPosts(array $options = []): array',
    '    {',
    '        $query = [',
    "            'lang' => (string) ($options['lang'] ?? $this->defaultLang),",
    '        ];',
    "        foreach (['limit', 'offset', 'category', 'tag', 'q'] as $key) {",
    "            if (isset($options[$key]) && $options[$key] !== '') {",
    '                $query[$key] = (string) $options[$key];',
    '            }',
    '        }',
    "        if (($options['format'] ?? null) === 'blocks') {",
    "            $query['format'] = 'blocks';",
    '        }',
    '',
    "        return $this->getJson('/api/v1/posts', $query) ?? [];",
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $options',
    '     * @return array<string, mixed>|null',
    '     */',
    '    public function getPost(string $slug, ?string $lang = null, array $options = []): ?array',
    '    {',
    "        if (trim($slug) === '') {",
    '            return null;',
    '        }',
    '',
    "        $query = ['lang' => $lang !== null && $lang !== '' ? $lang : $this->defaultLang];",
    "        if (($options['format'] ?? null) === 'blocks') {",
    "            $query['format'] = 'blocks';",
    '        }',
    '',
    '        $res = $this->getJson(',
    "            '/api/v1/posts/' . rawurlencode($slug),",
    '            $query,',
    '            true',
    '        );',
    '',
    "        return is_array($res['data'] ?? null) ? $res['data'] : null;",
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $options',
    '     * @return array<string, mixed>',
    '     */',
    '    public function getPages(array $options = []): array',
    '    {',
    '        $query = [',
    "            'lang' => (string) ($options['lang'] ?? $this->defaultLang),",
    '        ];',
    "        foreach (['limit', 'offset'] as $key) {",
    "            if (isset($options[$key]) && $options[$key] !== '') {",
    '                $query[$key] = (string) $options[$key];',
    '            }',
    '        }',
    "        if (($options['format'] ?? null) === 'blocks') {",
    "            $query['format'] = 'blocks';",
    '        }',
    '',
    "        return $this->getJson('/api/v1/pages', $query) ?? [];",
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $options',
    '     * @return array<string, mixed>|null',
    '     */',
    '    public function getPage(string $slug, ?string $lang = null, array $options = []): ?array',
    '    {',
    "        if (trim($slug) === '') {",
    '            return null;',
    '        }',
    '',
    "        $query = ['lang' => $lang !== null && $lang !== '' ? $lang : $this->defaultLang];",
    "        if (($options['format'] ?? null) === 'blocks') {",
    "            $query['format'] = 'blocks';",
    '        }',
    '',
    '        $res = $this->getJson(',
    "            '/api/v1/pages/' . rawurlencode($slug),",
    '            $query,',
    '            true',
    '        );',
    '',
    "        return is_array($res['data'] ?? null) ? $res['data'] : null;",
    '    }',
    '',
    '    /**',
    '     * @return array<int, array<string, mixed>>',
    '     */',
    '    public function getCategories(?string $lang = null): array',
    '    {',
    '        $res = $this->getJson(',
    "            '/api/v1/categories',",
    "            ['lang' => $lang !== null && $lang !== '' ? $lang : $this->defaultLang]",
    '        );',
    '',
    "        return is_array($res['data'] ?? null) ? $res['data'] : [];",
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $options',
    '     * @return array<string, mixed>',
    '     */',
    '    public function getCollection(string $slug, array $options = []): array',
    '    {',
    '        $query = [',
    "            'lang' => (string) ($options['lang'] ?? $this->defaultLang),",
    '        ];',
    "        foreach (['limit', 'offset'] as $key) {",
    "            if (isset($options[$key]) && $options[$key] !== '') {",
    '                $query[$key] = (string) $options[$key];',
    '            }',
    '        }',
    "        if (!empty($options['expand'])) {",
    "            $query['expand'] = '1';",
    '        }',
    '',
    "        return $this->getJson('/api/v1/collections/' . rawurlencode($slug), $query) ?? [];",
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $options',
    '     * @return array<string, mixed>|null',
    '     */',
    '    public function getCollectionItem(string $collectionSlug, string $itemSlug, ?string $lang = null, array $options = []): ?array',
    '    {',
    "        if (trim($collectionSlug) === '' || trim($itemSlug) === '') {",
    '            return null;',
    '        }',
    '',
    "        $query = ['lang' => $lang !== null && $lang !== '' ? $lang : $this->defaultLang];",
    "        if (!empty($options['expand'])) {",
    "            $query['expand'] = '1';",
    '        }',
    '',
    '        $res = $this->getJson(',
    "            '/api/v1/collections/' . rawurlencode($collectionSlug) . '/' . rawurlencode($itemSlug),",
    '            $query,',
    '            true',
    '        );',
    '',
    "        return is_array($res['data'] ?? null) ? $res['data'] : null;",
    '    }',
    '',
    '    /**',
    '     * @return array<string, mixed>|null',
    '     */',
    '    public function getForm(string $slug): ?array',
    '    {',
    "        if (trim($slug) === '') {",
    '            return null;',
    '        }',
    '',
    "        $res = $this->getJson('/api/forms/' . rawurlencode($slug), [], true);",
    "        $form = $res['form'] ?? ($res['data'] ?? null);",
    '        return is_array($form) ? $form : null;',
    '    }',
    '',
    '    /**',
    '     * Public site identity, SEO/robots, analytics, social links, colors, menus & categories (zero auth required).',
    '     * @return array<string, mixed>|null',
    '     */',
    '    public function getSite(?string $lang = null): ?array',
    '    {',
    "        $query = ['lang' => $lang !== null && $lang !== '' ? $lang : $this->defaultLang];",
    "        $res = $this->getJson('/api/v1/site', $query);",
    '',
    "        return is_array($res['data'] ?? null) ? $res['data'] : null;",
    '    }',
    '',
    '    /**',
    '     * @return array<string, mixed>',
    '     */',
    '    public function getSiteSettings(?string $lang = null): array',
    '    {',
    "        if ($this->token !== '') {",
    "            $query = $lang !== null && $lang !== '' ? ['lang' => $lang] : [];",
    "            $res = $this->getJson('/api/v1/settings', $query);",
    '',
    "            return is_array($res['data'] ?? null) ? $res['data'] : [];",
    '        }',
    '',
    '        $site = $this->getSite($lang);',
    '        if ($site === null) {',
    '            return [];',
    '        }',
    '',
    '        return [',
    "            'site_config' => $site,",
    "            'seo_global' => is_array($site['seo'] ?? null) ? $site['seo'] : [],",
    "            'site' => $site,",
    '        ];',
    '    }',
    '',
    '    /**',
    '     * @return array<int, array<string, mixed>>',
    '     */',
    '    public function getRedirects(): array',
    '    {',
    "        $res = $this->getJson('/api/v1/redirects');",
    '',
    "        return is_array($res['data'] ?? null) ? $res['data'] : [];",
    '    }',
    '',
    '    /**',
    '     * @return array<int, array<string, mixed>>',
    '     */',
    '    public function getComments(int|string $idOrSlug, ?string $lang = null): array',
    '    {',
    '        $raw = trim((string) $idOrSlug);',
    "        if ($raw === '') {",
    '            return [];',
    '        }',
    '',
    '        if ((is_int($idOrSlug) && $idOrSlug > 0) || (ctype_digit($raw) && (int) $raw > 0)) {',
    "            $query = ['content_id' => (string) (int) $raw];",
    '        } else {',
    '            $query = [',
    "                'slug' => $raw,",
    "                'lang' => $lang !== null && $lang !== '' ? $lang : $this->defaultLang,",
    '            ];',
    '        }',
    '',
    "        $res = $this->getJson('/api/comments', $query, true);",
    "        $items = $res['items'] ?? ($res['data'] ?? null);",
    '        return is_array($items) ? $items : [];',
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $data',
    '     * @return array<string, mixed>',
    '     */',
    '    public function submitComment(array $data): array',
    '    {',
    "        if (!isset($data['content_id']) && isset($data['slug']) && !isset($data['lang'])) {",
    "            $data['lang'] = $this->defaultLang;",
    '        }',
    '',
    "        $response = $this->http()->post('/api/comments', $data);",
    '        $decoded = $response->json();',
    '        $body = is_array($decoded) ? $decoded : [];',
    '',
    '        $result = [',
    "            'ok' => $response->successful() && (($body['ok'] ?? true) !== false),",
    "            'status' => $response->status(),",
    '        ];',
    '',
    "        if (array_key_exists('id', $body)) {",
    "            $result['id'] = $body['id'];",
    '        }',
    "        if (isset($body['status']) && is_string($body['status'])) {",
    "            $result['comment_status'] = $body['status'];",
    '        }',
    "        if (isset($body['error']) && is_string($body['error'])) {",
    "            $result['error'] = $body['error'];",
    '        }',
    '',
    '        return $result;',
    '    }',
    '',
    '    public function trackPageView(string $path, ?string $lang = null, string $referrer = \'\'): bool',
    '    {',
    '        $cleanPath = trim($path);',
    "        if ($cleanPath === '') {",
    "            $cleanPath = '/';",
    '        }',
    '',
    '        try {',
    "            $response = $this->http()->post('/api/v1/events/pageview', [",
    "                'path' => $cleanPath,",
    "                'lang' => $lang !== null && $lang !== '' ? $lang : $this->defaultLang,",
    "                'referrer' => $referrer,",
    '            ]);',
    '',
    '            return $response->successful();',
    '        } catch (\\Throwable $e) {',
    '            return false;',
    '        }',
    '    }',
    '',
    '    public function reportNotFound(string $path, string $referrer = \'\'): bool',
    '    {',
    '        $cleanPath = trim($path);',
    "        if ($cleanPath === '') {",
    '            return false;',
    '        }',
    '',
    '        try {',
    "            $response = $this->http()->post('/api/v1/events/not-found', [",
    "                'path' => $cleanPath,",
    "                'referrer' => $referrer,",
    '            ]);',
    '',
    '            return $response->successful();',
    '        } catch (\\Throwable $e) {',
    '            return false;',
    '        }',
    '    }',
    '',
    '    /**',
    '     * @param array<string, mixed> $data',
    '     * @return array<string, mixed>',
    '     */',
    '    public function submitForm(string $slug, array $data): array',
    '    {',
    "        $response = $this->http()->post('/api/forms/' . rawurlencode($slug) . '/submit', $data);",
    '        $decoded = $response->json();',
    '        $body = is_array($decoded) ? $decoded : [];',
    '',
    '        $result = [',
    "            'ok' => $response->successful() && (($body['ok'] ?? true) !== false),",
    "            'status' => $response->status(),",
    '        ];',
    '',
    "        foreach (['id', 'confirmation_type', 'confirmation_message', 'confirmation_redirect', 'error', 'errors'] as $field) {",
    '            if (array_key_exists($field, $body)) {',
    '                $result[$field] = $body[$field];',
    '            }',
    '        }',
    '',
    '        return $result;',
    '    }',
    '',
    '    public function getMediaUrl(?string $path): ?string',
    '    {',
    '        if ($path === null) {',
    '            return null;',
    '        }',
    '        $raw = trim($path);',
    "        if ($raw === '') {",
    '            return null;',
    '        }',
    "        if (preg_match('#^https?://#i', $raw) === 1) {",
    '            return $raw;',
    '        }',
    "        if (str_starts_with($raw, '/')) {",
    '            return $this->baseUrl . $raw;',
    '        }',
    "        $encoded = implode('/', array_map('rawurlencode', explode('/', $raw)));",
    "        return $this->baseUrl . '/media/' . $encoded;",
    '    }',
    '}',
    '',
  ].join('\n');
}

// ============================================================================
// 4. Safe .env, package.json & AI Agent MCP Config Updates
// ============================================================================

function resolveConnectSiteMode(framework) {
  if (framework === 'static-html') return 'static_host';
  if (framework === 'wordpress') return 'fullstack';
  return 'headless';
}

function detectDevServerPort(targetDir, stack) {
  if (!targetDir) return null;
  const root = path.resolve(String(targetDir));

  // 1. Check package.json scripts.dev (and scripts.start / scripts.serve for Angular)
  try {
    const pkgPath = path.join(root, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const candidateScripts =
        stack?.framework === 'angular'
          ? [pkg?.scripts?.dev, pkg?.scripts?.start, pkg?.scripts?.serve]
          : [pkg?.scripts?.dev];
      for (const rawScript of candidateScripts) {
        const scriptStr = String(rawScript || '');
        const cliPortMatch = scriptStr.match(/(?:--port(?:=|\s+)|-p(?:=|\s+)|PORT=)(\d{2,5})\b/);
        if (cliPortMatch) {
          const p = Number(cliPortMatch[1]);
          if (Number.isInteger(p) && p >= 1 && p <= 65535) return p;
        }
      }
    }
  } catch {}

  // 2. Check vite.config.* / astro.config.* for `server: { ... port: <N> }`,
  //    nuxt.config.* for `devServer: { ... port: <N> }`, and angular.json for `architect.serve.options.port`
  const cfgFile = stack?.configFile || '';
  if (cfgFile && /(?:vite|astro|nuxt)\.config\./i.test(cfgFile)) {
    try {
      const cfgAbs = path.join(root, cfgFile);
      if (fs.existsSync(cfgAbs) && !fs.lstatSync(cfgAbs).isSymbolicLink()) {
        const src = fs.readFileSync(cfgAbs, 'utf8');
        const blockRe = /^nuxt\.config\./i.test(cfgFile)
          ? /\bdevServer\s*:\s*\{([\s\S]{0,600}?)\}/
          : /\bserver\s*:\s*\{([\s\S]{0,600}?)\}/;
        const srvMatch = src.match(blockRe);
        if (srvMatch) {
          const portMatch = srvMatch[1].match(/\bport\s*:\s*(\d{2,5})\b/);
          if (portMatch) {
            const p = Number(portMatch[1]);
            if (Number.isInteger(p) && p >= 1 && p <= 65535) return p;
          }
        }
      }
    } catch {}
  } else if (stack?.framework === 'angular' || /^angular\.json$/i.test(cfgFile)) {
    try {
      const angAbs = path.join(root, cfgFile || 'angular.json');
      assertSafeTargetPath(root, angAbs);
      const st = lstatOrNull(angAbs);
      if (st && !st.isSymbolicLink() && st.isFile() && st.size <= 512 * 1024) {
        const parsed = JSON.parse(fs.readFileSync(angAbs, 'utf8'));
        const projects = parsed && typeof parsed.projects === 'object' && !Array.isArray(parsed.projects) ? parsed.projects : null;
        if (projects) {
          const ordered = [];
          if (typeof parsed.defaultProject === 'string' && Object.hasOwn(projects, parsed.defaultProject)) {
            ordered.push(projects[parsed.defaultProject]);
          }
          for (const proj of Object.values(projects)) {
            if (proj && !ordered.includes(proj)) ordered.push(proj);
          }
          for (const proj of ordered) {
            const serve = proj?.architect?.serve || proj?.targets?.serve;
            if (!serve || typeof serve !== 'object') continue;
            const defCfg = typeof serve.defaultConfiguration === 'string' ? serve.defaultConfiguration : 'development';
            const cfgObj = serve.configurations && typeof serve.configurations === 'object' && Object.hasOwn(serve.configurations, defCfg)
              ? serve.configurations[defCfg]
              : null;
            const rawPort = cfgObj?.port ?? serve?.options?.port;
            const p = Number(rawPort);
            if (Number.isInteger(p) && p >= 1 && p <= 65535) return p;
          }
        }
      }
    } catch {}
  }

  return null;
}

function resolveDefaultFrontendUrl(framework, targetDir = '', stack = null) {
  if (framework === 'laravel') {
    if (targetDir) {
      try {
        const envAbs = path.join(path.resolve(String(targetDir)), '.env');
        const st = lstatOrNull(envAbs);
        if (st && !st.isSymbolicLink() && st.isFile() && st.size <= 256 * 1024) {
          const rawEnv = fs.readFileSync(envAbs, 'utf8');
          const m = rawEnv.match(
            /^\s*(?:export\s+)?APP_URL\s*=\s*["']?(https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)(?:\/[^\s"'#]*)?["']?/m
          );
          if (m && m[1]) {
            return validateVyploUrl(m[1]);
          }
        }
      } catch {}
    }
    return 'http://localhost:8000';
  }
  const customPort = detectDevServerPort(targetDir, stack);
  if (framework === 'nextjs-app' || framework === 'nextjs-pages') {
    return `http://localhost:${customPort || 3000}`;
  }
  if (framework === 'vite-react' || framework === 'sveltekit') {
    return `http://localhost:${customPort || 5173}`;
  }
  if (framework === 'astro') {
    return `http://localhost:${customPort || 4321}`;
  }
  if (framework === 'nuxt') {
    return `http://localhost:${customPort || 3000}`;
  }
  if (framework === 'angular') {
    return `http://localhost:${customPort || 4200}`;
  }
  return '';
}

function mergeEnvFile(rootDir, stack, { vyploUrl, defaultLang, siteMode = 'headless', frontendUrl = '', postUrlPattern = '', dryRun = false }) {
  const envPath = assertSafeTargetPath(rootDir, path.join(rootDir, stack.envFile));
  const desiredEntries = [['VYPLO_URL', vyploUrl]];
  if (stack.envPrefix) {
    desiredEntries.push([`${stack.envPrefix}VYPLO_URL`, vyploUrl]);
  }
  desiredEntries.push(['VYPLO_DEFAULT_LANG', defaultLang]);
  desiredEntries.push(['DEFAULT_LANG', defaultLang]);
  desiredEntries.push(['VYPLO_SITE_MODE', siteMode]);

  if (siteMode === 'static_host') desiredEntries.push(['VYPLO_STATIC_DIR', '.']);
  if (stack.framework === 'laravel') {
    desiredEntries.push(['VYPLO_STORAGE_DIR', '.local-data/storage']);
  }
  if (frontendUrl && siteMode === 'headless') {
    desiredEntries.push(['VYPLO_FRONTEND_URL', frontendUrl]);
  }
  if (postUrlPattern && /^\/[a-zA-Z0-9/_\-{}]+$/.test(postUrlPattern) && !postUrlPattern.includes('..')) {
    desiredEntries.push(['VYPLO_POST_URL_PATTERN', postUrlPattern]);
  }
  try {
    const parsed = new URL(vyploUrl);
    const hostLow = parsed.hostname.toLowerCase();
    if ((hostLow === 'localhost' || hostLow === '127.0.0.1') && parsed.port) {
      // In headless mode, use VYPLO_PORT (never bare PORT) so frameworks like Nuxt/Next/Astro/Laravel
      // reading PORT from .env do not collide with Vyplo's backend port.
      desiredEntries.push([siteMode === 'headless' ? 'VYPLO_PORT' : 'PORT', parsed.port]);
      if (stack.framework !== 'laravel') {
        desiredEntries.push(['SITE_URL', vyploUrl]);
      }
    }
  } catch {}

  const st = lstatOrNull(envPath);
  if (st && st.isSymbolicLink()) {
    throw new Error(`Refusing to modify symbolic link: ${envPath}`);
  }

  let existingContent = '';
  const existingKeys = new Set();
  if (st && st.isFile()) {
    existingContent = fs.readFileSync(envPath, 'utf8');
    for (const line of existingContent.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (m) existingKeys.add(m[1]);
    }
  }

  const safeEntries = desiredEntries.filter(([, v]) => typeof v === 'string' && !/[\r\n\0]/.test(v));
  const missing = safeEntries.filter(([k]) => !existingKeys.has(k));
  if (missing.length === 0) {
    return {
      status: 'already_configured',
      file: stack.envFile,
      addedKeys: [],
    };
  }

  const eol = existingContent.includes('\r\n') ? '\r\n' : '\n';
  const blockLines = [
    '# Vyplo CMS Connection',
    ...missing.map(([k, v]) => `${k}=${v}`),
  ];
  const block = blockLines.join(eol) + eol;

  if (dryRun) {
    return {
      status: st ? 'would_update' : 'would_create',
      file: stack.envFile,
      addedKeys: missing.map(([k]) => k),
    };
  }

  if (st && st.isFile()) {
    const prefix =
      existingContent.length === 0
        ? ''
        : existingContent.endsWith('\n')
          ? eol
          : `${eol}${eol}`;
    fs.appendFileSync(envPath, `${prefix}${block}`, 'utf8');
    return {
      status: 'updated',
      file: stack.envFile,
      addedKeys: missing.map(([k]) => k),
    };
  }

  fs.writeFileSync(envPath, block, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  try { fs.chmodSync(envPath, 0o600); } catch { /* Windows chmod no-op */ }
  return {
    status: 'created',
    file: stack.envFile,
    addedKeys: missing.map(([k]) => k),
  };
}

function ensureGitignoreEntries(rootDir, stack, { dryRun = false } = {}) {
  const gitignorePath = assertSafeTargetPath(rootDir, path.join(rootDir, '.gitignore'));
  const st = lstatOrNull(gitignorePath);
  if (st && st.isSymbolicLink()) {
    throw new Error(`Refusing to modify symbolic link: ${gitignorePath}`);
  }
  if (st && st.isDirectory()) {
    throw new Error(`Expected regular file at ${gitignorePath}`);
  }

  const envEntry = stack?.envFile === '.env.local' ? '.env.local' : '.env';
  const desired = [
    '.local-data/',
    envEntry,
    '.mcp.json',
    '.cursor/mcp.json',
    '.vscode/mcp.json',
    'opencode.json',
    '*.bak',
    ...(stack?.framework === 'laravel' ? [] : ['storage/']),
  ];

  let existingContent = '';
  const existingLines = new Set();
  if (st && st.isFile()) {
    existingContent = fs.readFileSync(gitignorePath, 'utf8');
    for (const rawLine of existingContent.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      existingLines.add(trimmed);
      if (trimmed.startsWith('/')) existingLines.add(trimmed.slice(1));
    }
  }

  const missing = desired.filter((entry) => {
    const bare = entry.replace(/\/+$/, '');
    return !existingLines.has(entry) && !existingLines.has(bare) && !existingLines.has(`${bare}/`);
  });

  if (missing.length === 0) {
    return { status: 'already_configured', file: '.gitignore', addedEntries: [] };
  }

  if (dryRun) {
    return {
      status: st ? 'would_update' : 'would_create',
      file: '.gitignore',
      addedEntries: missing,
    };
  }

  const eol = existingContent.includes('\r\n') ? '\r\n' : '\n';
  const block = ['# Vyplo CMS (local runtime, secrets & backups)', ...missing].join(eol) + eol;
  if (st && st.isFile()) {
    const prefix =
      existingContent.length === 0
        ? ''
        : existingContent.endsWith('\n')
          ? eol
          : `${eol}${eol}`;
    fs.appendFileSync(gitignorePath, `${prefix}${block}`, 'utf8');
    return { status: 'updated', file: '.gitignore', addedEntries: missing };
  }

  fs.writeFileSync(gitignorePath, block, { encoding: 'utf8', flag: 'wx' });
  return { status: 'created', file: '.gitignore', addedEntries: missing };
}

function detectJsonIndent(rawText) {
  const m = rawText.match(/\r?\n([ \t]+)"/);
  return m ? m[1] : 2;
}

function mergePackageScripts(rootDir, stack, { vyploUrl, dryRun = false }) {
  if (!stack.hasPackageJson) {
    return { status: 'skipped', file: 'package.json', addedScripts: [], reason: 'no_package_json' };
  }

  const pkgPath = assertSafeTargetPath(rootDir, path.join(rootDir, 'package.json'));
  const raw = readSafeUtf8(rootDir, pkgPath);
  let pkg;
  try {
    pkg = JSON.parse(raw);
  } catch {
    return { status: 'skipped', file: 'package.json', addedScripts: [], reason: 'invalid_json' };
  }

  const typesOut =
    stack.framework === 'static-html'
      ? 'vyplo.d.ts'
      : stack.srcRoot === 'app'
        ? 'app/lib/vyplo.d.ts'
        : stack.srcRoot === 'src'
          ? 'src/lib/vyplo.d.ts'
          : 'lib/vyplo.d.ts';

  const safeUrl = validateVyploUrl(vyploUrl);
  const urlArg = /[^A-Za-z0-9:/.~_-]/.test(safeUrl) ? `"${safeUrl}"` : safeUrl;

  const desiredScripts = {
    vyplo: 'npx vyplo@latest start',
    ...(stack.framework === 'laravel' ? {} : { 'vyplo:types': `npx vyplo@latest types --url ${urlArg} --out ${typesOut}` }),
  };

  if (!pkg.scripts || typeof pkg.scripts !== 'object' || Array.isArray(pkg.scripts)) {
    pkg.scripts = {};
  }

  const addedScripts = [];
  for (const [k, v] of Object.entries(desiredScripts)) {
    if (!Object.prototype.hasOwnProperty.call(pkg.scripts, k)) {
      pkg.scripts[k] = v;
      addedScripts.push(k);
    }
  }

  if (addedScripts.length === 0) {
    return { status: 'already_configured', file: 'package.json', addedScripts: [] };
  }

  if (dryRun) {
    return { status: 'would_update', file: 'package.json', addedScripts };
  }

  const indent = detectJsonIndent(raw);
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const serialized = JSON.stringify(pkg, null, indent).replace(/\n/g, eol) + eol;
  fs.writeFileSync(pkgPath, serialized, 'utf8');

  return { status: 'updated', file: 'package.json', addedScripts };
}

function buildMcpJson(vyploUrl) {
  return (
    JSON.stringify(
      {
        mcpServers: {
          vyplo: {
            url: `${vyploUrl}/mcp`,
            headers: {
              Authorization: 'Bearer vy_REPLACE_WITH_YOUR_API_TOKEN',
            },
          },
        },
      },
      null,
      2
    ) + '\n'
  );
}

function sanitizeMdInline(val, max = 300) {
  return String(val ?? '')
    .replace(/[\r\n\0\u0000-\u001f\u007f]+/g, ' ')
    .replace(/`/g, "'")
    .trim()
    .slice(0, max);
}

function buildConnectedAgentsMd({ vyploUrl, defaultLang, framework, clientRelPath, hasPackageJson = true }) {
  const sdkLine =
    framework === 'wordpress'
      ? `- Migrated WordPress Content: preview at \`${vyploUrl}/${defaultLang}/\` and build your frontend inside \`./frontend/\` consuming Vyplo via REST API v1 (\`/api/v1/site\`, \`/api/v1/redirects\`, \`/api/v1/posts\`, \`/api/v1/pages\`, \`/api/comments\`, \`/api/v1/events/pageview\`, \`/api/v1/events/not-found\`), \`/embed.js\`, or MCP.`
      : framework === 'laravel'
        ? `- PHP Client SDK: \`${clientRelPath}\` (\`App\\Services\\VyploClient\`: \`getSite\`, \`getPosts\`, \`getPost\`, \`getPages\`, \`getPage\`, \`getCategories\`, \`getCollection\`, \`getCollectionItem\`, \`getForm\`, \`submitForm\`, \`getRedirects\`, \`getComments\`, \`submitComment\`, \`trackPageView\`, \`reportNotFound\`, \`getSiteSettings\`, \`getMediaUrl\`).`
        : `- Typed Client SDK: \`${clientRelPath}\` (exports \`getSite\`, \`getPosts\`, \`getPost\`, \`getPages\`, \`getPage\`, \`getCategories\`, \`getCollection\`, \`getCollectionItem\`, \`getForm\`, \`submitForm\`, \`getRedirects\`, \`matchRedirect\`, \`resolveRobotsMeta\`, \`getComments\`, \`submitComment\`, \`trackPageView\`, \`reportNotFound\`, \`getMediaUrl\`, \`getSiteSettings\`).`;
  const adminLine =
    framework === 'static-html'
      ? `- Unified Server Admin Panel: \`${vyploUrl}/admin\` (run \`npx vyplo start\` to serve static files + \`/admin\` + \`/api/v1/*\` on one port).`
      : `- Admin Panel: \`${vyploUrl}/admin\`.`;
  const typesLine =
    hasPackageJson && framework !== 'laravel' && framework !== 'wordpress' && framework !== 'static-html'
      ? ['- Run `npm run vyplo:types` whenever custom collections change in `/admin`.']
      : [];
  return [
    '# Vyplo AI Agent Guide',
    '',
    `This **${framework}** project is connected to **Vyplo CMS** at \`${vyploUrl}\` (default language: \`${defaultLang}\`).`,
    '',
    '## Local SDK & Admin',
    sdkLine,
    adminLine,
    '- If `VYPLO_CONNECT_GUIDE.md` exists in the project root, read it first for exact legacy data-loader file/line pointers.',
    ...typesLine,
    '',
    '## Full CMS Dashboard Parity (SEO, Redirects, Comments & Telemetry)',
    '- **Site Identity, Menus & Global SEO (`getSite()`)**: Fetch public `GET /api/v1/site` (zero auth required) to wire `seo.allow_indexing`, `seo.robots_meta`, `seo.robots_txt` (`/robots.txt`), `analytics.gsc_verification`, `analytics` IDs, `social_links`, and `menus` (`primary` / `footer`).',
    '- **Per-Page Robots (`resolveRobotsMeta(site?.seo, entry?.robots_meta)`)**: Always emit `<meta name="robots">` via `resolveRobotsMeta()` so global `allow_indexing: false`, `global_robots`, and per-entry `robots_meta` stay synchronized with `/admin/seo`.',
    '- **Redirects (`getRedirects()` + `matchRedirect(pathname, rules)`)**: Evaluate active exact and `[param]`/`[...rest]` redirect rules in middleware/router before returning 404.',
    '- **Comments (`getComments()` / `submitComment()` or `<div data-vyplo-comments="post-slug"></div>`)**: Render approved post comments and submit new comments to Vyplo moderation.',
    '- **404 Monitor & Pageviews (`reportNotFound()` & `trackPageView()`)**: Report 404 paths to `/api/v1/events/not-found` and record cookieless pageviews via `/api/v1/events/pageview` (when `enable_internal_analytics` is enabled).',
    '',
    '## Remote MCP Server (`POST /mcp`)',
    `- Endpoint: \`${vyploUrl}/mcp\``,
    '- Generate a Bearer token (`vy_...`) in `/admin/profile` and paste it into `.mcp.json` or `.cursor/mcp.json`.',
    '- Call `vyplo_get_integration_guide` to inspect live languages, collections, and published slugs.',
    '',
    '## Headless API & LLM Context',
    `- OpenAPI 3.1 Spec: \`${vyploUrl}/api/v1/openapi.json\``,
    `- Live LLM Context: \`${vyploUrl}/llms.txt\``,
    `- Public Site & SEO Runtime: \`GET ${vyploUrl}/api/v1/site?lang=${defaultLang}\``,
    `- Public Redirects: \`GET ${vyploUrl}/api/v1/redirects\``,
    `- Public Posts: \`GET ${vyploUrl}/api/v1/posts?lang=${defaultLang}\``,
    '',
  ].join('\n');
}

function buildConnectedClaudeMd({ vyploUrl, defaultLang, framework, clientRelPath, hasPackageJson = true }) {
  const sdkLine =
    framework === 'laravel'
      ? `- Use \`App\\Services\\VyploClient\` (\`${clientRelPath}\`: \`getSite\`, \`getPosts\`, \`getPost\`, \`getPages\`, \`getPage\`, \`getCategories\`, \`getCollection\`, \`getCollectionItem\`, \`getForm\`, \`submitForm\`, \`getRedirects\`, \`getComments\`, \`submitComment\`, \`trackPageView\`, \`reportNotFound\`, \`getSiteSettings\`, \`getMediaUrl\`) in controllers and Blade views.`
      : framework === 'wordpress'
        ? `- Consume Vyplo via same-origin \`GET /api/v1/site\`, \`GET /api/v1/redirects\`, \`GET /api/v1/posts\`, \`GET /api/v1/pages\`, \`GET /api/v1/collections/{slug}\`, \`GET/POST /api/comments\`, \`POST /api/v1/events/pageview\`, and \`POST /api/v1/events/not-found\` from \`./frontend/\`.`
        : `- Import helpers from \`${clientRelPath}\` (\`getSite\`, \`getPosts\`, \`getPost\`, \`getPages\`, \`getPage\`, \`getCategories\`, \`getCollection\`, \`getCollectionItem\`, \`getForm\`, \`submitForm\`, \`getRedirects\`, \`matchRedirect\`, \`resolveRobotsMeta\`, \`getComments\`, \`submitComment\`, \`trackPageView\`, \`reportNotFound\`, \`getSiteSettings\`, \`getMediaUrl\`).`;
  const supportsTypes = hasPackageJson && framework !== 'laravel' && framework !== 'wordpress' && framework !== 'static-html';
  return [
    '# CLAUDE.md — Connected Vyplo CMS Frontend',
    '',
    `This **${framework}** frontend connects to **Vyplo CMS** at \`${vyploUrl}\` (default language: \`${defaultLang}\`).`,
    '',
    '## How to Fetch Content in Code',
    sdkLine,
    '- Check `VYPLO_CONNECT_GUIDE.md` (if present) for exact legacy data-loader file/line pointers and imported collections.',
    ...(supportsTypes ? ['- Run `npm run vyplo:types` whenever custom collections change in `/admin`.'] : []),
    '',
    '## Dashboard Runtime Parity (Wire Automatically)',
    '- **Global SEO, Identity & Navigation (`getSite()`)**: Call `getSite()` (public `/api/v1/site`, no Bearer token required) to hydrate `seo.allow_indexing`, `seo.robots_meta`, `seo.robots_txt` (serve on `/robots.txt`), `analytics.gsc_verification`, `social_links`, and `menus` (`primary` / `footer`).',
    '- **Robots Meta (`resolveRobotsMeta(site?.seo, entry?.robots_meta)`)**: Always compute `<meta name="robots">` with `resolveRobotsMeta()` so global `allow_indexing: false`, `global_robots`, and per-post/page `robots_meta` are honored automatically.',
    '- **URL Redirects (`getRedirects()` + `matchRedirect(pathname, rules)`)**: Check active exact and `[param]`/`[...rest]` redirect rules in middleware/route handlers before returning 404.',
    '- **Comments (`getComments()` / `submitComment()` or `<div data-vyplo-comments="post-slug"></div>`)**: Load approved post comments and submit new reader comments into CMS moderation.',
    '- **404 Monitor & Pageviews (`reportNotFound()` & `trackPageView()`)**: Call `reportNotFound()` from your 404 handler and `trackPageView()` on route loads (cookieless Dashboard analytics).',
    '',
    '## MCP Configuration',
    '- `.mcp.json` is pre-configured for the Vyplo Remote MCP server (`POST /mcp`).',
    '- Replace `vy_REPLACE_WITH_YOUR_API_TOKEN` with a token generated in `/admin/profile`.',
    '',
  ].join('\n');
}

function buildVsCodeMcpJson(vyploUrl) {
  return (
    JSON.stringify(
      {
        servers: {
          vyplo: {
            type: 'http',
            url: `${vyploUrl}/mcp`,
            headers: {
              Authorization: 'Bearer vy_REPLACE_WITH_YOUR_API_TOKEN',
            },
          },
        },
      },
      null,
      2
    ) + '\n'
  );
}

function buildOpenCodeJson(vyploUrl) {
  return (
    JSON.stringify(
      {
        mcp: {
          vyplo: {
            type: 'remote',
            url: `${vyploUrl}/mcp`,
            enabled: true,
            headers: {
              Authorization: 'Bearer vy_REPLACE_WITH_YOUR_API_TOKEN',
            },
          },
        },
      },
      null,
      2
    ) + '\n'
  );
}

function buildCodexTomlSnippet(vyploUrl) {
  return [
    '# Vyplo Remote MCP Server configuration for OpenAI Codex (~/.codex/config.toml or .codex/config.toml)',
    '[mcp_servers.vyplo]',
    `url = ${JSON.stringify(`${vyploUrl}/mcp`)}`,
    'bearer_token_env_var = "VYPLO_TOKEN"',
    '',
  ].join('\n');
}

function buildVyploAgentSkillMd({ vyploUrl, defaultLang, framework, clientRelPath, postUrlPattern = '', hasPackageJson = true }) {
  const sdkHint =
    framework === 'wordpress'
      ? `Consume Vyplo via same-origin \`/api/v1/site\`, \`/api/v1/redirects\`, \`/api/v1/posts\`, \`/api/v1/pages\`, \`/api/v1/collections/{slug}\`, \`/api/comments\`, \`/api/v1/events/pageview\`, and \`/api/v1/events/not-found\` from \`./frontend/\`.`
      : framework === 'laravel'
        ? `Use \`App\\Services\\VyploClient\` (\`getSite\`, \`getPosts\`, \`getPost\`, \`getPages\`, \`getPage\`, \`getCategories\`, \`getCollection\`, \`getCollectionItem\`, \`getForm\`, \`submitForm\`, \`getRedirects\`, \`getComments\`, \`submitComment\`, \`trackPageView\`, \`reportNotFound\`, \`getSiteSettings\`, \`getMediaUrl\`) in your controllers/Blade views.`
        : `Import the zero-dependency Vyplo SDK from \`${clientRelPath}\` (\`getSite\`, \`getPosts\`, \`getPost\`, \`getPages\`, \`getPage\`, \`getCategories\`, \`getCollection\`, \`getCollectionItem\`, \`getForm\`, \`submitForm\`, \`getRedirects\`, \`matchRedirect\`, \`resolveRobotsMeta\`, \`getComments\`, \`submitComment\`, \`trackPageView\`, \`reportNotFound\`, \`getMediaUrl\`, \`getSiteSettings\`).`;
  const skillDesc = `Connect, query, and maintain this ${framework} frontend with its live Vyplo CMS backend (${vyploUrl}) without breaking existing design or SEO.`;
  const safePattern =
    typeof postUrlPattern === 'string' && /^\/[a-zA-Z0-9/_\-{}]+$/.test(postUrlPattern) && !postUrlPattern.includes('..')
      ? postUrlPattern
      : '';
  const supportsTypes = hasPackageJson && framework !== 'laravel' && framework !== 'wordpress' && framework !== 'static-html';
  const adminEndpointLine =
    framework === 'static-html'
      ? `- Admin Dashboard: \`${vyploUrl}/admin\` (unified server mode)`
      : `- Admin Dashboard: \`/admin\` (proxied to \`${vyploUrl}/admin\`)`;
  return [
    '---',
    'name: vyplo-cms',
    `description: ${JSON.stringify(skillDesc)}`,
    '---',
    '',
    '# Vyplo CMS Integration Skill',
    '',
    `- **Framework**: \`${framework}\``,
    `- **Vyplo Backend**: \`${vyploUrl}\` (default language: \`${defaultLang}\`)`,
    ...(safePattern ? [`- **Post URL Pattern**: \`${safePattern}\``] : []),
    '',
    '## Core Rules (Zero-Breakage)',
    `1. ${sdkHint}`,
    '2. **Preserve 100% of existing layout, CSS, and SEO URLs** — swap only the data-fetching layer.',
    '3. **Wire Full Dashboard Parity automatically**:',
    '   - Call `getSite()` (public `/api/v1/site`, zero auth) to hydrate global SEO (`seo.allow_indexing`, `seo.robots_meta`, `seo.robots_txt` for `/robots.txt`), `analytics.gsc_verification`, `social_links`, and `menus` (`primary` / `footer`).',
    '   - Compute `<meta name="robots">` with `resolveRobotsMeta(site?.seo, entry?.robots_meta)` so global `allow_indexing: false` and per-entry `robots_meta` stay synchronized.',
    '   - Enforce CMS redirects via `getRedirects()` + `matchRedirect(pathname, rules)` in middleware/routers before returning 404.',
    '   - Wire post comments with `getComments()` / `submitComment()` (or drop-in `<div data-vyplo-comments="slug"></div>`).',
    '   - Report 404 hits with `reportNotFound()` and record cookieless pageviews with `trackPageView()`.',
    '4. Inspect `VYPLO_CONNECT_GUIDE.md` first for exact legacy loader file/line pointers and imported collections.',
    '5. When using Remote MCP (`POST /mcp`), call `vyplo_get_integration_guide` first to verify live slugs, languages, collections, and forms.',
    '6. Run `npx vyplo doctor` to verify proxy routes, `/embed.js` Admin Bar, SQLite content counts, and MCP readiness.',
    '',
    '## Quick Reference',
    adminEndpointLine,
    `- Public Site & SEO Runtime: \`${vyploUrl}/api/v1/site?lang=${defaultLang}\``,
    `- Public Redirects: \`${vyploUrl}/api/v1/redirects\``,
    `- OpenAPI 3.1 Spec: \`${vyploUrl}/api/v1/openapi.json\``,
    `- Live LLM Context: \`${vyploUrl}/llms.txt\``,
    ...(supportsTypes ? [`- Regenerate TS Collection Types: \`npm run vyplo:types\``] : []),
    '',
  ].join('\n');
}

function patchFrameworkAdminBar(rootDir, stack, { adminBar = true, noProxy = false, dryRun = false } = {}) {
  if (!adminBar) return { status: 'disabled', file: null };
  const fw = stack?.framework;
  if (fw === 'static-html' || fw === 'wordpress') {
    return { status: 'builtin', file: null };
  }
  if (noProxy) {
    return { status: 'skipped', file: null, reason: 'no_proxy' };
  }
  if (fw === 'vite-react') {
    const useCjs =
      stack?.configFile?.endsWith('.cjs') || (stack?.configFile?.endsWith('.js') && !stack?.isModule);
    return { status: 'vite_plugin', file: useCjs ? 'vyplo.proxy.cjs' : 'vyplo.proxy.mjs' };
  }
  if (fw === 'nuxt') {
    let useCjs =
      stack?.configFile?.endsWith('.cjs') || (stack?.configFile?.endsWith('.js') && !stack?.isModule);
    if (stack?.configFile && stack.configFile.endsWith('.js')) {
      const cfgAbs = path.join(rootDir, stack.configFile);
      if (isRegularFile(cfgAbs)) {
        try {
          useCjs = detectCjsConfig(stack.configFile, readSafeUtf8(rootDir, cfgAbs), stack.isModule);
        } catch {}
      }
    }
    return { status: 'nuxt_head', file: useCjs ? 'vyplo.proxy.cjs' : 'vyplo.proxy.mjs' };
  }

  let candidates = [];
  let scriptTag = '<script src="/embed.js" defer />';
  if (fw === 'nextjs-app') {
    candidates = ['src/app/layout.tsx', 'src/app/layout.jsx', 'app/layout.tsx', 'app/layout.jsx'];
    scriptTag = '<script src="/embed.js" defer />';
  } else if (fw === 'nextjs-pages') {
    candidates = ['src/pages/_document.tsx', 'src/pages/_document.jsx', 'pages/_document.tsx', 'pages/_document.jsx'];
    scriptTag = '<script src="/embed.js" defer />';
  } else if (fw === 'astro') {
    scriptTag = '<script is:inline src="/embed.js" defer></script>';
    candidates = [
      'src/layouts/BaseLayout.astro',
      'src/layouts/Layout.astro',
      'src/layouts/MainLayout.astro',
      'src/layouts/DefaultLayout.astro',
    ];
    const layoutsDir = path.join(rootDir, 'src', 'layouts');
    if (isRealDirectory(layoutsDir)) {
      try {
        for (const f of fs.readdirSync(layoutsDir).sort()) {
          if (f.endsWith('.astro') && !candidates.includes(`src/layouts/${f}`)) {
            candidates.push(`src/layouts/${f}`);
          }
        }
      } catch {}
    }
  } else if (fw === 'sveltekit') {
    scriptTag = '<script src="/embed.js" defer></script>';
    candidates = ['src/app.html', 'app.html'];
  } else if (fw === 'angular') {
    scriptTag = '<script src="/embed.js" defer></script>';
    candidates = ['src/index.html', 'index.html'];
    const angAbs = path.join(rootDir, stack?.configFile || 'angular.json');
    if (isRegularFile(angAbs)) {
      try {
        const parsed = JSON.parse(readSafeUtf8(rootDir, angAbs));
        const projects = parsed && typeof parsed.projects === 'object' && !Array.isArray(parsed.projects) ? parsed.projects : null;
        if (projects) {
          for (const proj of Object.values(projects)) {
            const idxOpt = proj?.architect?.build?.options?.index ?? proj?.targets?.build?.options?.index;
            const rawIdx = typeof idxOpt === 'string' ? idxOpt : (idxOpt && typeof idxOpt.input === 'string' ? idxOpt.input : '');
            const cleanIdx = rawIdx.trim().replace(/\\/g, '/').replace(/^\.\//, '');
            if (cleanIdx && /\.html?$/i.test(cleanIdx) && !cleanIdx.includes('..') && !cleanIdx.startsWith('/') && !candidates.includes(cleanIdx)) {
              candidates.unshift(cleanIdx);
            }
          }
        }
      } catch {}
    }
  } else if (fw === 'laravel') {
    scriptTag = '<script src="/embed.js" defer></script>';
    candidates = [
      'resources/views/components/layouts/app.blade.php',
      'resources/views/layouts/app.blade.php',
      'resources/views/layouts/main.blade.php',
      'resources/views/layouts/master.blade.php',
      'resources/views/layouts/base.blade.php',
      'resources/views/app.blade.php',
    ];
    for (const relDir of ['resources/views/components/layouts', 'resources/views/layouts']) {
      const absDir = path.join(rootDir, ...relDir.split('/'));
      if (isRealDirectory(absDir)) {
        try {
          for (const f of fs.readdirSync(absDir).sort()) {
            const relFile = `${relDir}/${f}`;
            if (f.endsWith('.blade.php') && !candidates.includes(relFile)) {
              candidates.push(relFile);
            }
          }
        } catch {}
      }
    }
  } else {
    return { status: 'manual_snippet', file: null };
  }

  let targetRel = '';
  let targetAbs = '';
  let original = '';
  for (const rel of candidates) {
    const abs = path.join(rootDir, ...rel.split('/'));
    if (!isRegularFile(abs)) continue;
    try {
      const content = readSafeUtf8(rootDir, abs);
      if (/<\/body>/i.test(content)) {
        targetRel = rel;
        targetAbs = abs;
        original = content;
        break;
      }
    } catch {}
  }

  if (!targetRel) {
    return { status: 'manual_snippet', file: null, snippet: scriptTag };
  }
  if (/\/embed\.js\b/i.test(original)) {
    return { status: 'already_configured', file: targetRel };
  }

  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const closeIdx = original.toLowerCase().lastIndexOf('</body>');
  if (closeIdx === -1) {
    return { status: 'manual_snippet', file: null, snippet: scriptTag };
  }
  const lineStart = original.lastIndexOf('\n', closeIdx) + 1;
  const beforeCloseOnLine = original.slice(lineStart, closeIdx);
  const closeTag = original.slice(closeIdx, closeIdx + 7);
  let patched;
  if (/^[ \t]*$/.test(beforeCloseOnLine)) {
    const baseIndent = beforeCloseOnLine;
    patched =
      original.slice(0, lineStart) +
      `${baseIndent}  ${scriptTag}${eol}${baseIndent}${closeTag}` +
      original.slice(closeIdx + 7);
  } else {
    patched =
      original.slice(0, closeIdx) +
      `${scriptTag}${closeTag}` +
      original.slice(closeIdx + 7);
  }
  const backupRes = ensureOriginalBackup(rootDir, targetAbs, original, { dryRun });

  if (!dryRun) {
    assertSafeTargetPath(rootDir, targetAbs);
    fs.writeFileSync(targetAbs, patched, 'utf8');
  }
  return {
    status: dryRun ? 'would_patch' : 'patched',
    file: targetRel,
    backupFile: `${targetRel}.bak`,
    backupStatus: backupRes.status,
  };
}

const SECRET_AGENT_CONFIG_FILES = new Set([
  '.mcp.json',
  '.cursor/mcp.json',
  '.vscode/mcp.json',
  '.codex/config.toml',
  'opencode.json',
]);

function writeOrMergeAgentMarkdown(rootDir, absPath, vyploSection, { force = false, dryRun = false } = {}) {
  const safePath = assertSafeTargetPath(rootDir, absPath);
  const st = lstatOrNull(safePath);
  if (st && st.isSymbolicLink()) {
    throw new Error(`Refusing to overwrite symbolic link: ${safePath}`);
  }
  if (!st) {
    return writeSafeFile(rootDir, safePath, vyploSection, { force, dryRun });
  }
  const existing = fs.readFileSync(safePath, 'utf8');
  const startMarker = '<!-- vyplo:start -->';
  const endMarker = '<!-- vyplo:end -->';
  const markedBlock = `${startMarker}\n${vyploSection.trimEnd()}\n${endMarker}\n`;
  const sIdx = existing.indexOf(startMarker);
  const eIdx = existing.indexOf(endMarker);
  if (sIdx !== -1 && eIdx > sIdx) {
    const next = `${existing.slice(0, sIdx)}${markedBlock.trimEnd()}${existing.slice(eIdx + endMarker.length)}`;
    if (next === existing) return { status: 'already_configured', path: safePath };
    if (dryRun) return { status: 'would_update', path: safePath };
    fs.writeFileSync(safePath, next, 'utf8');
    return { status: 'updated', path: safePath };
  }
  const isVyploOwnedFile =
    existing.startsWith('# Vyplo AI Agent Guide') ||
    existing.startsWith('# CLAUDE.md — Connected Vyplo CMS Frontend');
  if (isVyploOwnedFile) {
    return writeSafeFile(rootDir, safePath, vyploSection, { force, dryRun });
  }
  if (existing.includes('Vyplo CMS')) {
    return { status: 'already_configured', path: safePath };
  }
  if (dryRun) return { status: 'would_update', path: safePath };
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const sep = existing.length === 0 ? '' : existing.endsWith('\n') ? eol : `${eol}${eol}`;
  fs.writeFileSync(safePath, `${existing}${sep}${markedBlock.replace(/\n/g, eol)}`, 'utf8');
  return { status: 'updated', path: safePath };
}

function writeAgentConfigs(
  rootDir,
  { agent, vyploUrl, defaultLang, framework, clientRelPath, postUrlPattern = '', hasPackageJson = true, dryRun, force }
) {
  if (agent === 'none') return [];

  const mcpJson = buildMcpJson(vyploUrl);
  const vscodeMcpJson = buildVsCodeMcpJson(vyploUrl);
  const openCodeJson = buildOpenCodeJson(vyploUrl);
  const codexToml = buildCodexTomlSnippet(vyploUrl);
  const agentsMd = buildConnectedAgentsMd({ vyploUrl, defaultLang, framework, clientRelPath, hasPackageJson });
  const claudeMd = buildConnectedClaudeMd({ vyploUrl, defaultLang, framework, clientRelPath, hasPackageJson });
  const skillMd = buildVyploAgentSkillMd({ vyploUrl, defaultLang, framework, clientRelPath, postUrlPattern, hasPackageJson });

  const plan = new Map();
  if (agent === 'cursor' || agent === 'all') {
    plan.set('.cursor/mcp.json', mcpJson);
    plan.set('AGENTS.md', agentsMd);
    plan.set('.agents/skills/vyplo/SKILL.md', skillMd);
  }
  if (agent === 'claude' || agent === 'all') {
    plan.set('.mcp.json', mcpJson);
    plan.set('CLAUDE.md', claudeMd);
    plan.set('.claude/skills/vyplo/SKILL.md', skillMd);
  }
  if (agent === 'antigravity' || agent === 'windsurf' || agent === 'gemini' || agent === 'all') {
    plan.set('.mcp.json', mcpJson);
    plan.set('AGENTS.md', agentsMd);
    plan.set('.agents/skills/vyplo/SKILL.md', skillMd);
  }
  if (agent === 'vscode' || agent === 'all') {
    plan.set('.vscode/mcp.json', vscodeMcpJson);
    plan.set('AGENTS.md', agentsMd);
  }
  if (agent === 'codex' || agent === 'all') {
    plan.set('.codex/config.toml', codexToml);
    plan.set('AGENTS.md', agentsMd);
    plan.set('.agents/skills/vyplo/SKILL.md', skillMd);
  }
  if (agent === 'opencode' || agent === 'all') {
    plan.set('opencode.json', openCodeJson);
    plan.set('AGENTS.md', agentsMd);
  }

  const results = [];
  for (const [rel, content] of plan.entries()) {
    const absPath = path.join(rootDir, ...rel.split('/'));
    if (rel === 'AGENTS.md' || rel === 'CLAUDE.md') {
      const res = writeOrMergeAgentMarkdown(rootDir, absPath, content, { force, dryRun });
      results.push({ file: rel, status: res.status });
      continue;
    }
    const mode = SECRET_AGENT_CONFIG_FILES.has(rel) ? 0o600 : undefined;
    const res = writeSafeFile(rootDir, absPath, content, { force, dryRun, mode });
    results.push({ file: rel, status: res.status });
  }
  return results;
}

// ============================================================================
// 5. Main Orchestrator: connectProject(targetDir, opts)
// ============================================================================

/**
 * Connects an existing frontend directory to a Vyplo CMS backend safely and idempotently.
 */
export function connectProject(targetDir, opts = {}) {
  const {
    dryRun = false,
    force = false,
    noProxy = false,
    adminBar = true,
    vyploUrl = DEFAULT_VYPLO_URL,
    defaultLang = 'en',
    agent = 'none',
    importContent = true,
    bindForms = true,
    writeGuide = true,
    createRedirects = true,
    importLocalImages = true,
    manifestPath = 'migration-manifest.json',
    pkgRoot = DEFAULT_PKG_ROOT,
  } = opts || {};

  if (typeof targetDir !== 'string' || !targetDir.trim() || targetDir.includes('\0')) {
    throw new Error('Invalid target directory path.');
  }

  const dir = path.resolve(targetDir);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`Target directory does not exist: ${dir}`);
  }

  const cleanUrl = validateVyploUrl(vyploUrl);
  const cleanLang = validateLang(defaultLang);
  const cleanAgent = normalizeAgentChoice(agent, 'none');

  const stack = detectProjectStack(dir);
  const siteMode = resolveConnectSiteMode(stack.framework);
  const frontendUrl = resolveDefaultFrontendUrl(stack.framework, dir, stack);
  const staticBlog =
    stack.framework === 'static-html'
      ? discoverStaticHtmlBlog(dir)
      : { detected: false, articles: [], articleRelPaths: new Set() };
  const postUrlPattern =
    detectPostUrlPattern(dir, stack.framework) || (staticBlog.detected ? staticBlog.postUrlPattern : '');

  // 1. Transparent proxy / embed snippet
  let proxyResult = { status: 'disabled' };
  if (!noProxy) {
    if (stack.framework === 'nextjs-app' || stack.framework === 'nextjs-pages') {
      proxyResult = patchNextConfig(dir, stack, { vyploUrl: cleanUrl, dryRun, force });
    } else if (stack.framework === 'vite-react') {
      proxyResult = patchViteConfig(dir, stack, { vyploUrl: cleanUrl, dryRun, force, adminBar });
    } else if (stack.framework === 'sveltekit') {
      proxyResult = patchViteConfig(dir, stack, { vyploUrl: cleanUrl, dryRun, force, adminBar: false });
    } else if (stack.framework === 'angular') {
      proxyResult = patchAngularProxyConfig(dir, stack, { vyploUrl: cleanUrl, dryRun, force });
    } else if (stack.framework === 'astro') {
      proxyResult = patchAstroConfig(dir, stack, { vyploUrl: cleanUrl, dryRun, force });
    } else if (stack.framework === 'nuxt') {
      proxyResult = patchNuxtConfig(dir, stack, { vyploUrl: cleanUrl, dryRun, force, adminBar });
    } else if (stack.framework === 'laravel') {
      proxyResult = patchLaravelRoutes(dir, stack, { vyploUrl: cleanUrl, defaultLang: cleanLang, dryRun, force });
    } else if (stack.framework === 'wordpress') {
      proxyResult = {
        status: 'skipped',
        reason: 'wordpress_migration',
      };
    } else {
      const snippetFile = 'vyplo-embed-snippet.html';
      const snippetHtml = buildStaticEmbedSnippet({ vyploUrl: cleanUrl, defaultLang: cleanLang });
      const res = writeSafeFile(dir, path.join(dir, snippetFile), snippetHtml, { force, dryRun });
      proxyResult = {
        status: res.status,
        file: snippetFile,
        reverseProxySnippet: buildReverseProxySnippet(cleanUrl),
      };
    }
  }

  // 1b. Frontend Admin Bar (/embed.js) — native Vite plugin or idempotent layout injection (opt-out: --no-admin-bar)
  const adminBarResult = patchFrameworkAdminBar(dir, stack, { adminBar, noProxy, dryRun });

  // 2. Zero-dependency typed client SDK (skipped for raw WordPress backup directories)
  let clientRelPath = 'vyplo-client.js';
  let clientResult = { status: 'skipped', file: null, language: 'js' };
  if (stack.framework !== 'wordpress') {
    if (stack.framework === 'laravel') {
      const clientLang = 'php';
      clientRelPath = 'app/Services/VyploClient.php';
      const clientCode = buildLaravelClientPhpCode({
        vyploUrl: cleanUrl,
        defaultLang: cleanLang,
      });
      const clientAbsPath = path.join(dir, ...clientRelPath.split('/'));
      const clientWrite = writeSafeFile(dir, clientAbsPath, clientCode, { force, dryRun });
      clientResult = {
        status: clientWrite.status,
        file: clientRelPath,
        language: clientLang,
      };
    } else {
      const clientLang = stack.framework === 'static-html' ? 'js' : stack.language;
      clientRelPath =
        stack.framework === 'static-html'
          ? 'vyplo-client.js'
          : stack.framework === 'nuxt'
            ? `${stack.srcRoot === 'app' ? 'app/lib' : stack.srcRoot === 'src' ? 'src/lib' : 'lib'}/vyplo.${clientLang}`
            : stack.srcRoot === 'src'
              ? `src/lib/vyplo.${clientLang}`
              : `lib/vyplo.${clientLang}`;
      const clientCode = buildVyploClientCode({
        language: clientLang,
        framework: stack.framework,
        vyploUrl: cleanUrl,
        defaultLang: cleanLang,
      });
      const clientAbsPath = path.join(dir, ...clientRelPath.split('/'));
      const clientWrite = writeSafeFile(dir, clientAbsPath, clientCode, { force, dryRun });
      clientResult = {
        status: clientWrite.status,
        file: clientRelPath,
        language: clientLang,
      };
    }
  }

  // 3. Safe .env.local / .env merge (never touches existing keys)
  const envResult = mergeEnvFile(dir, stack, {
    vyploUrl: cleanUrl,
    defaultLang: cleanLang,
    siteMode,
    frontendUrl,
    postUrlPattern,
    dryRun,
  });

  // 4. Safe package.json scripts merge (never overwrites existing scripts)
  const scriptsResult = mergePackageScripts(dir, stack, {
    vyploUrl: cleanUrl,
    dryRun,
  });

  // 5. Optional AI coding agent MCP configs & portable SKILL.md
  const agentsResult = writeAgentConfigs(dir, {
    agent: cleanAgent,
    vyploUrl: cleanUrl,
    defaultLang: cleanLang,
    framework: stack.framework,
    clientRelPath,
    postUrlPattern,
    hasPackageJson: stack.hasPackageJson,
    dryRun,
    force,
  });

  // 5b. Auto-protect local secrets, SQLite DB & backups in .gitignore
  const gitignoreResult = ensureGitignoreEntries(dir, stack, { dryRun });

  // 6. Local Content Auto-Discovery, Zero-SEO-Loss Import & Read-Only Smart Locator
  const isWordPressDir = stack.framework === 'wordpress';
  const discoveredSources = isWordPressDir
    ? { markdownDirs: [], markdownFiles: [], jsonFiles: [], sqliteFiles: [], totalCandidates: 0 }
    : scanLocalProjectSources(dir, { defaultLang: cleanLang });
  const loaderHits = isWordPressDir ? [] : scanFrontendDataLoaders(dir);

  let importResult = {
    status: 'no_sources',
    dryRun: Boolean(dryRun),
    discovered: discoveredSources,
  };
  let manifestResult = {
    status: 'skipped',
    file: null,
  };
  let guideResult = {
    status: 'skipped',
    file: null,
    loaderHits,
  };

  let isIdempotentAllSkipped = false;

  if (discoveredSources.totalCandidates > 0 || staticBlog.detected) {
    if (!importContent) {
      importResult = {
        status: 'disabled',
        dryRun: Boolean(dryRun),
        discovered: discoveredSources,
      };
    } else {
      const vyploStorageDir = stack.framework === 'laravel' ? path.join(dir, '.local-data', 'storage') : '';
      const imp = importLocalSourcesSync(dir, {
        sources: discoveredSources,
        staticBlog,
        defaultLang: cleanLang,
        siteMode,
        frontendUrl,
        postUrlPattern,
        dryRun,
        createRedirects,
        importLocalImages,
        skipExistingSlugs: true,
        ...(vyploStorageDir ? { storageDir: vyploStorageDir } : {}),
        pkgRoot,
      });
      importResult = {
        status: dryRun ? 'would_import' : 'imported',
        ...imp,
        discovered: discoveredSources,
      };

      const cleanManifestRel = String(manifestPath || 'migration-manifest.json').trim() || 'migration-manifest.json';
      const manifestAbsPath = path.join(dir, cleanManifestRel);
      const safeManifestAbs = assertSafeTargetPath(dir, manifestAbsPath);
      isIdempotentAllSkipped =
        !dryRun &&
        imp.importedPosts === 0 &&
        imp.importedPages === 0 &&
        (imp.importedCollectionItems ?? 0) === 0 &&
        imp.skipped > 0 &&
        isRegularFile(safeManifestAbs);

      if (isIdempotentAllSkipped) {
        manifestResult = {
          status: 'already_configured',
          file: cleanManifestRel.replace(/\\/g, '/'),
        };
      } else {
        const manifestPayload = {
          generatedAt: new Date().toISOString(),
          source: '.',
          dryRun: Boolean(dryRun),
          lang: cleanLang,
          summary: {
            importedPosts: imp.importedPosts,
            importedPages: imp.importedPages,
            plannedPosts: imp.plannedPosts,
            plannedPages: imp.plannedPages,
            importedCollections: imp.importedCollections ?? 0,
            importedCollectionItems: imp.importedCollectionItems ?? 0,
            plannedCollections: imp.plannedCollections ?? 0,
            plannedCollectionItems: imp.plannedCollectionItems ?? 0,
            collectionsSummary: Array.isArray(imp.collectionsSummary) ? imp.collectionsSummary : [],
            importedComments: imp.importedComments,
            commentsPlanned: imp.commentsPlanned,
            importedCategories: imp.importedCategories,
            importedTags: imp.importedTags,
            localImagesImported: imp.localImagesImported,
            localImagesPlanned: imp.localImagesPlanned,
            seoPreserved: imp.seoPreserved,
            schemasPreserved: imp.schemasPreserved,
            redirectsPlanned: imp.redirectsPlanned,
            redirectsCreated: imp.redirectsCreated,
            slugConflicts: imp.slugConflicts.length,
          },
          slugConflicts: imp.slugConflicts,
          entries: imp.manifest,
        };
        const manifestContent = JSON.stringify(manifestPayload, null, 2) + '\n';
        const manifestWrite = writeSafeFile(dir, manifestAbsPath, manifestContent, { force: true, dryRun });
        manifestResult = {
          status: manifestWrite.status,
          file: cleanManifestRel.replace(/\\/g, '/'),
        };
      }
    }
  }

  if (writeGuide && loaderHits.length > 0) {
    const guideRel = 'VYPLO_CONNECT_GUIDE.md';
    const guideAbs = assertSafeTargetPath(dir, path.join(dir, guideRel));
    if (isIdempotentAllSkipped && isRegularFile(guideAbs)) {
      guideResult = {
        status: 'already_configured',
        file: guideRel,
        loaderHits,
      };
    } else {
      const guideMd = buildConnectGuideMarkdown({
        stack,
        vyploUrl: cleanUrl,
        defaultLang: cleanLang,
        clientRelPath,
        proxyResult,
        importSummary:
          importResult.status === 'imported' || importResult.status === 'would_import' ? importResult : null,
        manifestRelPath: manifestResult.file || '',
        loaderHits,
      });
      const guideWrite = writeSafeFile(dir, guideAbs, guideMd, { force: true, dryRun });
      guideResult = {
        status: guideWrite.status,
        file: guideRel,
        loaderHits,
      };
    }
  }

  // 7. Smart HTML Form Auto-Detection, Forms Pro Auto-Creation & Safe .bak Binding
  const detectedForms = isWordPressDir ? [] : scanHtmlForms(dir);
  let formsResult = {
    status: 'none',
    count: 0,
    created: 0,
    skipped: 0,
    planned: 0,
    filesBound: 0,
    formsBound: 0,
    items: [],
    files: [],
  };

  if (detectedForms.length > 0) {
    if (!bindForms) {
      formsResult = {
        status: 'disabled',
        count: detectedForms.length,
        created: 0,
        skipped: 0,
        planned: 0,
        filesBound: 0,
        formsBound: 0,
        items: detectedForms.map((f) => ({
          slug: f.slug,
          title: f.title,
          relPath: f.relPath,
          fieldCount: f.fields.length,
          status: 'skipped',
        })),
        files: [],
      };
    } else {
      const dbFormsRes = importDetectedHtmlFormsSync(dir, detectedForms, {
        defaultLang: cleanLang,
        siteMode,
        frontendUrl,
        dryRun,
        pkgRoot,
      });
      const bindRes = bindDetectedHtmlForms(dir, detectedForms, {
        vyploUrl: cleanUrl,
        defaultLang: cleanLang,
        sameOrigin: siteMode === 'static_host' && !noProxy,
        dryRun,
      });
      formsResult = {
        status: dryRun
          ? bindRes.filesBound > 0 || dbFormsRes.planned > 0
            ? 'would_bind'
            : 'already_configured'
          : bindRes.filesBound > 0 || dbFormsRes.created > 0
            ? 'bound'
            : 'already_configured',
        count: detectedForms.length,
        created: dbFormsRes.created,
        skipped: dbFormsRes.skipped,
        planned: dbFormsRes.planned,
        filesBound: bindRes.filesBound,
        formsBound: bindRes.formsBound,
        items: dbFormsRes.items,
        files: bindRes.files,
      };
    }
  }

  // 8. Static HTML Pages Auto-Discovery & Registration into /admin/pages (Zero file mutation!)
  let staticPagesResult = {
    status: 'none',
    count: 0,
    created: 0,
    skipped: 0,
    planned: 0,
    items: [],
  };
  if (siteMode === 'static_host' && importContent) {
    const detectedPages = scanStaticHtmlPages(dir, {
      excludeRelPaths: staticBlog.detected ? staticBlog.articleRelPaths : null,
    });
    if (detectedPages.length > 0) {
      const pgRes = importStaticHtmlPagesSync(dir, detectedPages, {
        defaultLang: cleanLang,
        siteMode,
        frontendUrl,
        dryRun,
        pkgRoot,
      });
      staticPagesResult = {
        status: pgRes.status,
        count: detectedPages.length,
        created: pgRes.created,
        skipped: pgRes.skipped,
        planned: pgRes.planned,
        items: pgRes.items,
      };
    }
  }

  return {
    ok: true,
    dryRun: Boolean(dryRun),
    targetDir: dir,
    vyploUrl: cleanUrl,
    defaultLang: cleanLang,
    siteMode,
    frontendUrl,
    postUrlPattern,
    ...(staticBlog.detected
      ? {
          staticBlog: {
            blogDir: staticBlog.blogDir,
            postUrlPattern: staticBlog.postUrlPattern,
            articleCount: staticBlog.articles.length,
            indexRelPath: staticBlog.indexRelPath,
            sitemapRelPath: staticBlog.sitemapRelPath,
          },
        }
      : {}),
    agent: cleanAgent,
    stack,
    proxy: proxyResult,
    adminBar: adminBarResult,
    client: clientResult,
    env: envResult,
    gitignore: gitignoreResult,
    scripts: scriptsResult,
    agents: agentsResult,
    discoveredSources,
    import: importResult,
    manifest: manifestResult,
    guide: guideResult,
    loaderHits,
    forms: formsResult,
    staticPages: staticPagesResult,
    ...(stack.wordpress ? { wordpress: stack.wordpress } : {}),
  };
}

// ============================================================================
// 6. Interactive CLI Wizard & Flag Runner: runConnectCli(argv, cwd)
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

function getConnectPositionalDir(argv) {
  const valueFlags = new Set(['--url', '--port', '--lang', '--agent', '--manifest']);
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

function formatFrameworkLabel(framework) {
  switch (framework) {
    case 'nextjs-app': return 'Next.js (App Router)';
    case 'nextjs-pages': return 'Next.js (Pages Router)';
    case 'vite-react': return 'Vite / React';
    case 'sveltekit': return 'SvelteKit';
    case 'angular': return 'Angular';
    case 'astro': return 'Astro';
    case 'nuxt': return 'Nuxt (Vue)';
    case 'laravel': return 'Laravel (Blade / PHP)';
    case 'wordpress': return 'WordPress Backup / Site';
    default: return 'Static HTML';
  }
}

function formatRunCmd(pm, script) {
  if (pm === 'pnpm') return `pnpm ${script}`;
  if (pm === 'yarn') return `yarn ${script}`;
  if (pm === 'bun') return `bun run ${script}`;
  if (script === 'start') return 'npm start';
  return `npm run ${script}`;
}

function printConnectHelp() {
  printBanner(getCliVersion(DEFAULT_PKG_ROOT), 'Attach Vyplo CMS to Any Existing Frontend');
  intro('Usage: vyplo connect [dir] [options]', '11 validated stacks + WordPress SQL migration');
  noteBox('Connect Options', [
    `${c.mint('--yes, -y')}               Accept detected defaults without prompting`,
    `${c.mint('--url <URL>')}             Vyplo CMS backend URL (default: http://localhost:8787)`,
    `${c.mint('--port <PORT>')}           Shorthand for --url http://localhost:<PORT>`,
    `${c.mint('--lang <code...>')}        Default content language (en, fr, ar, es, pt, zh, ja, de)`,
    `${c.mint('--agent <name|all|none>')} Generate MCP configs + SKILL.md (cursor, claude,`,
    `                        antigravity, windsurf, vscode, gemini, codex, opencode)`,
    `${c.mint('--no-proxy')}              Skip /admin & /api proxy setup (SDK + env only)`,
    `${c.mint('--no-admin-bar')}          Skip automatic Frontend Admin Bar (/embed.js) injection`,
    `${c.mint('--no-import')}             Skip auto-importing discovered local content`,
    `${c.mint('--no-bind-forms')}         Skip auto-creating Forms Pro & binding HTML forms`,
    `${c.mint('--manifest <path>')}       Custom relative path for migration-manifest.json`,
    `${c.mint('--dry-run')}               Preview planned changes without touching disk`,
    `${c.mint('--force')}                 Overwrite existing generated Vyplo SDK / helpers`,
  ]);
  outro('Example: npx vyplo connect --yes --url http://localhost:8787 --agent all');
}

async function askChoice(rl, promptText, validMap, fallback) {
  while (true) {
    const answer = await rl.question(promptText);
    const trimmed = String(answer || '').trim().toLowerCase();
    if (!trimmed) return fallback;
    if (Object.prototype.hasOwnProperty.call(validMap, trimmed)) return validMap[trimmed];
    warn(`Please enter one of: ${Object.keys(validMap).join(', ')}`);
  }
}

function statusBadge(status) {
  switch (status) {
    case 'created':
    case 'patched':
    case 'updated':
    case 'imported':
    case 'bound':
      return c.emerald('✓');
    case 'would_create':
    case 'would_patch':
    case 'would_update':
    case 'would_overwrite':
    case 'would_import':
    case 'would_bind':
      return c.mint('▸');
    case 'already_configured':
      return c.dim('•');
    case 'manual_snippet':
      return c.amber('!');
    default:
      return c.amber('○');
  }
}

function formatDiscoveredSourcesSummary(sources) {
  const parts = [];
  if (sources.markdownFiles?.length) parts.push(`${sources.markdownFiles.length} Markdown/MDX`);
  if (sources.jsonFiles?.length) parts.push(`${sources.jsonFiles.length} JSON`);
  if (sources.sqliteFiles?.length) parts.push(`${sources.sqliteFiles.length} SQLite`);
  return parts.join(', ');
}

export async function runConnectCli(argv = process.argv, cwd = process.cwd()) {
  if (hasFlagInArgv(argv, '--help', '-h')) {
    printConnectHelp();
    return null;
  }

  const yesMode = hasFlagInArgv(argv, '--yes', '-y');
  const dryRun = hasFlagInArgv(argv, '--dry-run');
  const force = hasFlagInArgv(argv, '--force');
  let noProxy = hasFlagInArgv(argv, '--no-proxy');
  const adminBar = !hasFlagInArgv(argv, '--no-admin-bar');
  let importContent = !hasFlagInArgv(argv, '--no-import');
  let bindForms = !hasFlagInArgv(argv, '--no-bind-forms');
  const manifestPath = getFlagFromArgv(argv, '--manifest', 'migration-manifest.json');
  const interactive = !yesMode && Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY);

  const positionalDir = getConnectPositionalDir(argv);
  const targetDir = path.resolve(cwd, positionalDir || '.');

  if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
    console.error(c.red(`Directory not found: ${targetDir}`));
    process.exitCode = 1;
    return null;
  }

  const rawUrlFlag = getFlagFromArgv(argv, '--url', '');
  const rawPortFlag = getFlagFromArgv(argv, '--port', '');
  let vyploUrl = DEFAULT_VYPLO_URL;
  if (rawUrlFlag) {
    vyploUrl = rawUrlFlag;
  } else if (rawPortFlag) {
    const parsedPort = Number(rawPortFlag);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      console.error(c.red(`Invalid --port value: ${rawPortFlag} (expected integer 1-65535)`));
      process.exitCode = 1;
      return null;
    }
    vyploUrl = `http://localhost:${parsedPort}`;
  } else if (process.env.VYPLO_URL) {
    vyploUrl = process.env.VYPLO_URL;
  }

  const rawLangFlag = getFlagFromArgv(argv, '--lang', '').toLowerCase();
  const explicitLang = Boolean(rawLangFlag);
  let defaultLang = rawLangFlag || 'en';
  const rawAgentFlag = getFlagFromArgv(argv, '--agent', '');
  const explicitAgent = Boolean(rawAgentFlag);
  let agent = rawAgentFlag;

  try {
    vyploUrl = validateVyploUrl(vyploUrl);
    defaultLang = validateLang(defaultLang);
    agent = normalizeAgentChoice(agent, 'none');
  } catch (errObj) {
    console.error(c.red(errObj.message));
    process.exitCode = 1;
    return null;
  }

  const cliVersion = getCliVersion(DEFAULT_PKG_ROOT);
  const detected = detectProjectStack(targetDir);
  const isWordPress = detected.framework === 'wordpress';
  const hadClaudeMdBefore = isRegularFile(path.join(targetDir, 'CLAUDE.md'));
  const preScanSources = interactive && !isWordPress ? scanLocalProjectSources(targetDir, { defaultLang }) : null;
  const preScanForms = interactive && !isWordPress ? scanHtmlForms(targetDir) : [];
  const hasDiscoveredInteractive = Boolean(preScanSources && preScanSources.totalCandidates > 0 && importContent);
  const hasFormsInteractive = Boolean(preScanForms.length > 0 && bindForms);
  const totalWizardSteps = isWordPress ? 3 : 4 + (hasDiscoveredInteractive ? 1 : 0) + (hasFormsInteractive ? 1 : 0);

  printBanner(
    cliVersion,
    isWordPress
      ? 'Zero-Loss WordPress Backup Migration'
      : 'Attach Vyplo CMS to Your Existing Frontend'
  );

  if (interactive) {
    intro(
      isWordPress ? 'Vyplo WordPress Migration' : 'Vyplo Connect Wizard',
      formatFrameworkLabel(detected.framework)
    );
    const detectedMeta = isWordPress
      ? detected.wordpress?.hasSqlBackup
        ? `${detected.wordpress.sqlFile}${detected.wordpress.uploadsDir ? ` + ${detected.wordpress.uploadsDir}` : ''}`
        : detected.wordpress?.markers?.join(', ') || 'WordPress files'
      : detected.hasPackageJson || detected.hasComposerJson
      ? `${detected.language.toUpperCase()} · ${detected.packageManager} · root: ${detected.srcRoot}`
      : `${detected.language.toUpperCase()} · root: ${detected.srcRoot}`;

    const detectedLines = [
      `${c.dim('Directory :')} ${targetDir}`,
      `${c.dim('Detected  :')} ${c.bold(formatFrameworkLabel(detected.framework))} ${c.dim(`(${detectedMeta})`)}`,
    ];
    if (detected.configFile) {
      detectedLines.push(`${c.dim('Config    :')} ${detected.configFile}`);
    }
    if (preScanSources && preScanSources.totalCandidates > 0) {
      detectedLines.push(`${c.dim('Content   :')} ${c.emerald(formatDiscoveredSourcesSummary(preScanSources))}`);
    }
    if (preScanForms.length > 0) {
      detectedLines.push(
        `${c.dim('Forms     :')} ${c.emerald(`${preScanForms.length} HTML form(s) (${preScanForms.map((f) => f.slug).join(', ')})`)}`
      );
    }
    noteBox('Detected Workspace', detectedLines);

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      // Step 1: Vyplo backend URL
      step('Vyplo CMS backend URL', `Step 1 of ${totalWizardSteps}`);
      rail(renderProgressBar(1, totalWizardSteps, 'Backend target'));
      while (true) {
        const ans = await rl.question(promptLabel('URL', vyploUrl));
        const candidate = ans.trim() || vyploUrl;
        try {
          vyploUrl = validateVyploUrl(candidate);
          break;
        } catch (errObj) {
          warn(errObj.message);
        }
      }

      // Step 2: Default language
      step(
        isWordPress ? 'Fallback language (auto-uses WP WPLANG unless overridden)' : 'Default content language',
        `Step 2 of ${totalWizardSteps}`
      );
      rail(renderProgressBar(2, totalWizardSteps, 'Content locale'));
      rail(`${c.dim('Available:')} ${SUPPORTED_LANGS.join(', ')}`);
      const langMap = Object.fromEntries(SUPPORTED_LANGS.map((l) => [l, l]));
      defaultLang = await askChoice(rl, promptLabel('Language', defaultLang), langMap, defaultLang);

      // Step 3: Transparent /admin & /api proxy (skipped for WordPress backup migration)
      if (!isWordPress && !noProxy) {
        const proxyPromptTitle =
          detected.framework === 'static-html'
            ? 'Generate drop-in embed.js HTML reference snippet?'
            : 'Configure transparent /admin & /api proxy?';
        step(proxyPromptTitle, `Step 3 of ${totalWizardSteps}`);
        rail(renderProgressBar(3, totalWizardSteps, 'Proxy wiring'));
        const proxyAns = await askChoice(
          rl,
          promptLabel('Enable [Y/n]', 'Y'),
          { y: 'yes', yes: 'yes', n: 'no', no: 'no' },
          'yes'
        );
        if (proxyAns === 'no') noProxy = true;
      }

      // Step 3/4: AI Coding Agent Integration
      const agentStepNum = isWordPress ? 3 : 4;
      step('AI Coding Agent MCP Integration', `Step ${agentStepNum} of ${totalWizardSteps}`);
      rail(renderProgressBar(agentStepNum, totalWizardSteps, 'MCP & SKILL.md'));
      rail(`${c.emerald('1)')} Cursor ${c.dim('(.cursor/mcp.json + AGENTS.md)')}`);
      rail(`${c.emerald('2)')} Claude Code ${c.dim('(.mcp.json + CLAUDE.md)')}`);
      rail(`${c.emerald('3)')} Antigravity / Windsurf ${c.dim('(.mcp.json + AGENTS.md)')}`);
      rail(`${c.emerald('4)')} All agents ${c.dim('(Cursor + Claude Code + Antigravity/Windsurf)')}`);
      rail(`${c.emerald('5)')} None`);
      agent = await askChoice(
        rl,
        promptLabel('Choose [1-5]', isWordPress ? '4' : '5'),
        AGENT_ALIASES,
        explicitAgent ? agent : (isWordPress ? 'all' : 'none')
      );

      // Optional Step 5: Auto-import discovered local content
      let nextStepNum = 5;
      if (hasDiscoveredInteractive) {
        step('Import discovered local content into Vyplo (exact slugs & SEO)?', `Step ${nextStepNum} of ${totalWizardSteps}`);
        rail(renderProgressBar(nextStepNum, totalWizardSteps, 'Content import'));
        rail(`${c.dim('Sources:')} ${formatDiscoveredSourcesSummary(preScanSources)}`);
        const impAns = await askChoice(
          rl,
          promptLabel('Import [Y/n]', 'Y'),
          { y: 'yes', yes: 'yes', n: 'no', no: 'no' },
          'yes'
        );
        if (impAns === 'no') importContent = false;
        nextStepNum += 1;
      }

      // Optional Step 5/6: Auto-create Forms Pro & bind detected HTML <form> tags
      if (hasFormsInteractive) {
        step('Auto-create Vyplo Forms Pro & bind HTML <form> tags (zero design change)?', `Step ${nextStepNum} of ${totalWizardSteps}`);
        rail(renderProgressBar(nextStepNum, totalWizardSteps, 'Forms Pro binding'));
        rail(`${c.dim('Forms:')} ${preScanForms.map((f) => `${f.slug} (${f.relPath}, ${f.fields.length} fields)`).join(', ')}`);
        const formAns = await askChoice(
          rl,
          promptLabel('Bind [Y/n]', 'Y'),
          { y: 'yes', yes: 'yes', n: 'no', no: 'no' },
          'yes'
        );
        if (formAns === 'no') bindForms = false;
      }
    } catch (errObj) {
      if (errObj?.name === 'AbortError' || errObj?.code === 'ERR_USE_AFTER_CLOSE') {
        outroWarn('Connection setup cancelled.');
        process.exitCode = 130;
        return null;
      }
      throw errObj;
    } finally {
      rl.close();
    }
  } else {
    intro(
      dryRun
        ? 'Vyplo Connect Preview (--dry-run)'
        : isWordPress
        ? 'Vyplo WordPress Migration'
        : 'Vyplo Connect',
      formatFrameworkLabel(detected.framework)
    );
  }

  let wpImportSummary = null;
  if (isWordPress && detected.wordpress?.hasSqlBackup && importContent) {
    step('Migrating WordPress SQL Backup', detected.wordpress.sqlFile);
    const progress = createRailProgressReporter();
    try {
      wpImportSummary = await runWordPressSqlImportInDir(targetDir, {
        defaultLang,
        explicitLang,
        dryRun,
        manifestPath,
        onProgress: (stage, done, total, extra) => progress.update(stage, done, total, extra),
      });
      if (wpImportSummary?.defaultLang && SUPPORTED_LANGS.includes(wpImportSummary.defaultLang)) {
        defaultLang = wpImportSummary.defaultLang;
      }
    } catch (errObj) {
      progress.done();
      err(`WordPress backup import failed: ${errObj.message}`);
      outroFail('WordPress backup migration failed');
      process.exitCode = 1;
      return null;
    } finally {
      progress.done();
    }
  }

  let result;
  step('Wiring Proxy, Typed SDK & Workspace', dryRun ? 'preview only (--dry-run)' : 'applying safe edits');
  const connectSpinner = createSpinner(
    dryRun ? 'Computing planned changes...' : 'Scanning project, wiring proxy & generating typed SDK...'
  );
  try {
    result = connectProject(targetDir, {
      dryRun,
      force,
      noProxy,
      adminBar,
      vyploUrl,
      defaultLang,
      agent,
      importContent,
      bindForms,
      manifestPath,
    });
    if (wpImportSummary) {
      result.wpImport = wpImportSummary;
      result.manifest = { status: dryRun ? 'would_create' : 'created', file: wpImportSummary.manifestFile || manifestPath };
      if (!dryRun) {
        const cleanUrlBase = String(result.vyploUrl || 'http://localhost:8787').replace(/\/+$/, '');
        const wpLang = wpImportSummary.defaultLang || defaultLang || 'en';
        const wpUrlMode = wpImportSummary.urlMode || 'root';
        const postPattern = wpUrlMode === 'root' ? '/{slug}' : `/${wpLang}/{slug}`;
        const catPattern = wpUrlMode === 'root' ? '/category/{slug}' : `/${wpLang}/category/{slug}`;
        const safeSiteTitle = sanitizeMdInline(wpImportSummary.wpSiteTitle || 'Vyplo Site', 160) || 'Vyplo Site';
        const aiGuideMd = [
          `# ${safeSiteTitle} — AI Frontend Guide`,
          '',
          'This folder is a live **Vyplo CMS** project (single-folder, single-port).',
          '',
          '## Rules for Building / Redesigning the Frontend',
          '1. **Write all frontend files inside `./frontend/`** (`frontend/index.html`, `frontend/post.html`, `frontend/page.html`, `frontend/category.html`, `frontend/styles.css`, `frontend/app.js`).',
          '2. **Do NOT create a second project folder and do NOT launch a separate preview server** (`python -m http.server`, Vite, etc.). Vyplo automatically serves `./frontend/` on the exact same port as `/admin` and `/api/v1/*` the moment `frontend/index.html` exists.',
          `3. **Preserve 1:1 SEO URLs (NEVER use \`?post=slug\`):** link posts/pages to \`item.url\` (\`${postPattern}\`) and categories to \`cat.url\` (\`${catPattern}\`).`,
          '4. **SEO & JSON-LD are guaranteed server-side by Vyplo:** on every page request, Vyplo injects `<title>`, `<meta name="description">`, `<link rel="canonical">`, Open Graph, JSON-LD (`Recipe`, `Article`, `Product`, `Custom`), `/embed.js`, and route hints `<meta name="vyplo-route">`, `<meta name="vyplo-slug">`, `<meta name="vyplo-lang">` into `<head>`. Read `document.querySelector(\'meta[name="vyplo-slug"]\')?.content` (or `window.location.pathname`) in `frontend/app.js` to load the current post, page, or category.',
          '',
          '## Live Endpoints (Same Origin, Zero CORS)',
          `- Site identity, logo, accent colors, menus & categories: \`GET /api/v1/site?lang=${wpLang}\``,
          `- Published posts (includes \`categories\`, \`tags\`, \`url\`, \`featured_image\`): \`GET /api/v1/posts?lang=${wpLang}&limit=50\` (supports \`&category=<slug>\` and \`&q=<search>\`)`,
          `- Single post (includes \`body_html\`, \`json_ld\`, \`categories\`): \`GET /api/v1/posts/{slug}?lang=${wpLang}\``,
          `- Published pages: \`GET /api/v1/pages?lang=${wpLang}&limit=50\``,
          `- Categories (with \`post_count\` & \`url\`): \`GET /api/v1/categories?lang=${wpLang}\``,
          `- Remote MCP Server: \`${cleanUrlBase}/mcp\``,
          ...(wpImportSummary.elementor?.detected
            ? (() => {
                const el = wpImportSummary.elementor;
                const formatSectionLines = (sections) => {
                  if (!Array.isArray(sections) || !sections.length) return [];
                  return sections.map((sec, idx) => {
                    const metaBits = [sec.layout === 'row' ? `row${sec.columns > 1 ? ` (${sec.columns} cols)` : ''}` : 'column'];
                    if (sec.background) metaBits.push(`bg \`${sanitizeMdInline(sec.background, 40)}\``);
                    if (sec.boxedWidth) metaBits.push(`max-width ${Number(sec.boxedWidth) || 0}px`);
                    const parts = (sec.items || []).map((it) => {
                      if (it.type === 'heading' || it.type === 'section-heading') {
                        return `Heading "${sanitizeMdInline(it.text, 120)}"${it.color ? ` (${sanitizeMdInline(it.color, 32)})` : ''}`;
                      }
                      if (it.type === 'text') return `Text "${sanitizeMdInline(it.preview, 160)}"`;
                      if (it.type === 'button') return `Button "${sanitizeMdInline(it.text, 80)}"${it.href ? ` -> \`${sanitizeMdInline(it.href, 200)}\`` : ''}`;
                      if (it.type === 'image') return `Image \`${sanitizeMdInline(it.url, 240)}\``;
                      if (it.type === 'form') return `Form \`${sanitizeMdInline(it.slug || 'newsletter', 80)}\``;
                      if (it.type === 'loop-grid' || it.type === 'posts' || it.type === 'archive-posts') {
                        const qBits = [];
                        if (it.columns) qBits.push(`${Number(it.columns) || 1} cols`);
                        if (it.postsPerPage) qBits.push(`${Number(it.postsPerPage) || 6} posts`);
                        if (it.pagination) qBits.push(`pagination: ${sanitizeMdInline(it.pagination, 40)}`);
                        if (it.slugs?.length) qBits.push(`pinned slugs: [${it.slugs.map((s) => `\`${sanitizeMdInline(s, 80)}\``).join(', ')}]`);
                        if (it.categories?.length) qBits.push(`categories: [${it.categories.map((s) => `\`${sanitizeMdInline(s, 80)}\``).join(', ')}]`);
                        if (it.orderby) qBits.push(`order: ${sanitizeMdInline(it.orderby, 40)}`);
                        return `Grid \`${sanitizeMdInline(it.type, 40)}\`${qBits.length ? ` (${qBits.join('; ')})` : ''}`;
                      }
                      if (it.type === 'search') return `Search${it.placeholder ? ` ("${sanitizeMdInline(it.placeholder, 80)}")` : ''}`;
                      return `\`${sanitizeMdInline(it.type, 40)}\``;
                    });
                    return `  ${idx + 1}. **[${metaBits.join(' · ')}]** ${parts.join(' + ')}`;
                  });
                };
                const findTpl = (typeKey) =>
                  (el.templates || []).find((t) => String(t.type || '').toLowerCase() === typeKey && t.sections?.length);
                const headerTpl = findTpl('header');
                const singleTpl = findTpl('single-post') || findTpl('single');
                const archiveTpl = findTpl('archive');
                const footerTpl = findTpl('footer');
                const homeSections = el.homeLayout?.sections || [];
                const homeHasSidebar =
                  homeSections.length === 1 && homeSections[0].layout === 'row' && (homeSections[0].columns || 1) === 2;
                return [
                  '',
                  '## Original Elementor Design Reference (Read-Only)',
                  'This WordPress site used **Elementor**. Recreate a clean, lightweight HTML/CSS/JS design in `./frontend/` faithfully matching its brand tokens AND section-by-section layout blueprint below (never copy Elementor runtime CSS/PHP):',
                  ...(el.colors?.length
                    ? [`- **Global Colors:** ${el.colors.map((col) => `${sanitizeMdInline(col.title, 60)}: \`${sanitizeMdInline(col.color, 32)}\``).join(' · ')}`]
                    : []),
                  ...(el.typography?.length
                    ? [
                        `- **Typography:** ${el.typography
                          .map((tp) => `${sanitizeMdInline(tp.title, 60)}: \`${sanitizeMdInline(tp.fontFamily, 80)}\`${tp.fontWeight ? ` (${sanitizeMdInline(tp.fontWeight, 24)})` : ''}`)
                          .join(' · ')}`,
                      ]
                    : []),
                  ...(el.templates?.length
                    ? [`- **Theme Builder Templates:** ${el.templates.map((t) => `${sanitizeMdInline(t.type, 40)} ("${sanitizeMdInline(t.title, 80)}")`).join(', ')}`]
                    : []),
                  ...(headerTpl ? ['', '### Header Layout Blueprint', ...formatSectionLines(headerTpl.sections)] : []),
                  ...(homeSections.length
                    ? [
                        '',
                        `### Homepage Layout Blueprint (${homeHasSidebar ? '2-column with sidebar' : 'Full-width stacked bands — NO page sidebar'})`,
                        ...formatSectionLines(homeSections),
                      ]
                    : []),
                  ...(singleTpl
                    ? [
                        '',
                        `### Single Post Layout Blueprint${singleTpl.sections[0]?.columns === 2 ? ' (2-column: main article left + sidebar right)' : ''}`,
                        ...formatSectionLines(singleTpl.sections),
                      ]
                    : []),
                  ...(archiveTpl
                    ? [
                        '',
                        `### Category / Archive Layout Blueprint${archiveTpl.sections[0]?.columns === 2 ? ' (2-column: posts grid left + sidebar right)' : ''}`,
                        ...formatSectionLines(archiveTpl.sections),
                      ]
                    : []),
                  ...(footerTpl ? ['', '### Footer Layout Blueprint', ...formatSectionLines(footerTpl.sections)] : []),
                ];
              })()
            : []),
          ...(Array.isArray(wpImportSummary.formsSummary) && wpImportSummary.formsSummary.length
            ? [
                '',
                '## Imported Vyplo Forms Pro',
                ...wpImportSummary.formsSummary.map(
                  (f) =>
                    `- **${sanitizeMdInline(f.title, 100)}** (\`${sanitizeMdInline(f.slug, 80)}\`, migrated from ${sanitizeMdInline(f.source, 40)}): embed with \`<div data-vyplo-form="${sanitizeMdInline(f.slug, 80)}"></div>\` or submit to \`POST /api/forms/${sanitizeMdInline(f.slug, 80)}/submit\``
                ),
              ]
            : []),
          '',
        ].join('\n');
        const claudeMdPath = path.join(targetDir, 'CLAUDE.md');
        const existingClaude = isRegularFile(claudeMdPath) ? fs.readFileSync(claudeMdPath, 'utf8') : '';
        const isGenericVyploTemplate = existingClaude.startsWith('# CLAUDE.md — Connected Vyplo CMS Frontend');
        if (force || !hadClaudeMdBefore || isGenericVyploTemplate) {
          writeSafeFile(targetDir, claudeMdPath, aiGuideMd, { force: true, dryRun });
        } else {
          writeOrMergeAgentMarkdown(targetDir, claudeMdPath, aiGuideMd, { force: false, dryRun });
        }
      }
    }
    connectSpinner.stop();
  } catch (errObj) {
    connectSpinner.fail(`Connect failed: ${errObj.message}`);
    outroFail('Connection aborted');
    process.exitCode = 1;
    return null;
  } finally {
    connectSpinner.stop();
  }

  // Output crisp OpenClaw-style summary
  const heading = dryRun
    ? 'Vyplo Connect Preview (--dry-run)'
    : isWordPress
    ? 'WordPress Backup Migrated into Vyplo CMS'
    : 'Frontend Connected to Vyplo CMS';
  const stackMeta = isWordPress
    ? detected.wordpress?.hasSqlBackup
      ? `${detected.wordpress.sqlFile}${detected.wordpress.uploadsDir ? ` + ${detected.wordpress.uploadsDir}` : ''}`
      : 'no .sql dump found'
    : result.stack.hasPackageJson || result.stack.hasComposerJson
    ? `${result.stack.language.toUpperCase()} · ${result.stack.packageManager}`
    : result.stack.language.toUpperCase();

  noteBox(heading, [
    `${c.dim('Framework :')} ${c.bold(formatFrameworkLabel(result.stack.framework))} ${c.dim(`(${stackMeta})`)}`,
    `${c.dim('Vyplo URL :')} ${c.mint(result.vyploUrl)}  ${c.slate('|')}  ${c.dim('Lang:')} ${c.bold(result.defaultLang)}`,
    `${c.dim('Site Mode :')} ${
      result.siteMode === 'static_host'
        ? 'Static Site Host (single server: site at / + Admin at /admin)'
        : result.siteMode === 'fullstack'
        ? 'CMS + Fallback Reader (ready for any decoupled / vibe-coded frontend)'
        : 'Headless CMS (API & Admin only, built-in blog disabled)'
    }`,
  ]);

  step('Artifacts & Wiring', dryRun ? 'planned changes' : 'completed');

  if (wpImportSummary) {
    const wpPosts = dryRun ? (wpImportSummary.plannedPosts ?? 0) : (wpImportSummary.importedPosts ?? 0);
    const wpPages = dryRun ? (wpImportSummary.plannedPages ?? 0) : (wpImportSummary.importedPages ?? 0);
    const wpImgs = dryRun ? (wpImportSummary.localImagesPlanned ?? 0) : (wpImportSummary.localImagesImported ?? 0);
    const wpComments = dryRun ? (wpImportSummary.commentsPlanned ?? 0) : (wpImportSummary.importedComments ?? 0);
    const wpRedirects = dryRun ? (wpImportSummary.redirectsPlanned ?? 0) : (wpImportSummary.redirectsCreated ?? 0);
    rail(
      `${statusBadge(dryRun ? 'would_import' : 'imported')} WordPress SQL ${c.bold(`${wpPosts} posts, ${wpPages} pages`)} ` +
        c.dim(`(SEO: ${wpImportSummary.seoPreserved ?? 0}, schemas: ${wpImportSummary.schemasPreserved ?? 0}, images: ${wpImgs}, comments: ${wpComments}, forms: ${wpImportSummary.formsImported ?? 0}, 301s: ${wpRedirects})`)
    );
  } else if (isWordPress && !detected.wordpress?.hasSqlBackup) {
    warn(`WordPress detected without a .sql dump: run ${c.mint('npx vyplo import <export.xml|database.sql>')} or import via ${c.mint('/admin/import')}.`);
  }

  // Proxy report
  if (result.proxy.status !== 'disabled' && result.proxy.status !== 'skipped') {
    if (result.proxy.proxyFile) {
      rail(`${statusBadge(result.proxy.proxyStatus || result.proxy.status)} Proxy helper ${c.bold(result.proxy.proxyFile)} ${c.dim(`(${result.proxy.proxyStatus || result.proxy.status})`)}`);
    }
    if (result.proxy.file) {
      const extra = result.proxy.backupFile ? c.dim(` (backup: ${result.proxy.backupFile})`) : '';
      rail(`${statusBadge(result.proxy.status)} Config ${c.bold(result.proxy.file)} ${c.dim(`(${result.proxy.status})`)}${extra}`);
    }
  }

  // Frontend Admin Bar report
  if (result.adminBar && result.adminBar.status !== 'builtin' && result.adminBar.status !== 'disabled') {
    if (result.adminBar.status === 'vite_plugin') {
      ok(`Admin Bar ${c.bold(result.adminBar.file)} ${c.dim('(native Vite transformIndexHtml plugin, 0 user files modified)')}`);
    } else if (result.adminBar.status === 'nuxt_head') {
      ok(`Admin Bar ${c.bold(result.adminBar.file)} ${c.dim(`(native Nuxt app.head.script via ${result.adminBar.file}, 0 .vue files modified)`)}`);
    } else if (result.adminBar.file) {
      const bakInfo = result.adminBar.backupFile ? c.dim(` (backup: ${result.adminBar.backupFile})`) : '';
      rail(`${statusBadge(result.adminBar.status)} Admin Bar ${c.bold(result.adminBar.file)} ${c.dim(`(${result.adminBar.status})`)}${bakInfo}`);
    } else if (result.adminBar.status === 'manual_snippet') {
      warn(`Admin Bar ${c.dim('manual: add <script src="/embed.js" defer></script> before </body>')}`);
    }
  }

  // Client SDK report
  if (result.client?.file) {
    rail(`${statusBadge(result.client.status)} Client SDK ${c.bold(result.client.file)} ${c.dim(`(${result.client.status})`)}`);
  }

  // Env report
  const envExtra = result.env.addedKeys.length ? c.dim(` [+ ${result.env.addedKeys.join(', ')}]`) : '';
  rail(`${statusBadge(result.env.status)} Env file ${c.bold(result.env.file)} ${c.dim(`(${result.env.status})`)}${envExtra}`);

  // package.json scripts report
  if (result.stack.hasPackageJson) {
    const scExtra = result.scripts.addedScripts.length ? c.dim(` [+ ${result.scripts.addedScripts.join(', ')}]`) : '';
    rail(`${statusBadge(result.scripts.status)} Scripts ${c.bold('package.json')} ${c.dim(`(${result.scripts.status})`)}${scExtra}`);
  }

  // Agents report
  for (const ag of result.agents) {
    rail(`${statusBadge(ag.status)} AI Agent ${c.bold(ag.file)} ${c.dim(`(${ag.status})`)}`);
  }

  // Local content auto-import report
  if (result.import && (result.import.status === 'imported' || result.import.status === 'would_import')) {
    const postsCnt = dryRun ? result.import.plannedPosts : result.import.importedPosts;
    const pagesCnt = dryRun ? result.import.plannedPages : result.import.importedPages;
    const collItemsCnt = dryRun ? (result.import.plannedCollectionItems ?? 0) : (result.import.importedCollectionItems ?? 0);
    const collSummary = Array.isArray(result.import.collectionsSummary) ? result.import.collectionsSummary : [];
    const collLabel =
      collItemsCnt > 0
        ? `, ${collItemsCnt} collection items (${collSummary.map((x) => `${x.slug}:${x.count}`).join(', ')})`
        : '';
    const commentsCnt = dryRun ? result.import.commentsPlanned : result.import.importedComments;
    const imgCnt = dryRun ? result.import.localImagesPlanned : result.import.localImagesImported;
    const redirCnt = dryRun ? result.import.redirectsPlanned : result.import.redirectsCreated;
    rail(
      `${statusBadge(result.import.status)} Local Import ${c.bold(`${postsCnt} posts, ${pagesCnt} pages${collLabel}`)} ` +
        c.dim(`(SEO: ${result.import.seoPreserved}, schemas: ${result.import.schemasPreserved}, images: ${imgCnt}, comments: ${commentsCnt}, 301s: ${redirCnt})`)
    );
  } else if (result.import && result.import.status === 'disabled' && result.discoveredSources?.totalCandidates > 0) {
    rail(
      `${statusBadge('skipped')} Local Import ${c.dim(`skipped (--no-import; ${formatDiscoveredSourcesSummary(result.discoveredSources)} detected)`)}`
    );
  }

  if (result.manifest && result.manifest.file) {
    rail(`${statusBadge(result.manifest.status)} Manifest ${c.bold(result.manifest.file)} ${c.dim(`(${result.manifest.status})`)}`);
  }

  if (result.guide && result.guide.file) {
    rail(
      `${statusBadge(result.guide.status)} Smart Guide ${c.bold(result.guide.file)} ` +
        c.dim(`(${result.guide.status}; ${result.loaderHits.length} legacy loader hit${result.loaderHits.length === 1 ? '' : 's'})`)
    );
  }

  // Forms Pro auto-creation & HTML binding report
  if (result.forms && result.forms.count > 0) {
    if (result.forms.status === 'disabled') {
      rail(
        `${statusBadge('skipped')} Forms Pro ${c.dim(`skipped (--no-bind-forms; ${result.forms.count} HTML form(s) detected)`)}`
      );
    } else {
      const slugsLabel = result.forms.items.map((f) => f.slug).join(', ');
      const dbCount = dryRun ? result.forms.planned : result.forms.created;
      rail(
        `${statusBadge(result.forms.status)} Forms Pro ${c.bold(`${result.forms.count} form(s)`)} ` +
          c.dim(`(${slugsLabel}; ${dryRun ? 'planned' : 'created'}: ${dbCount}, files bound: ${result.forms.filesBound})`)
      );
    }
  }

  // Static HTML Pages auto-registration report
  if (result.staticPages && result.staticPages.count > 0) {
    const urlsPreview = result.staticPages.items
      .slice(0, 4)
      .map((p) => p.publicUrl)
      .join(', ');
    const more = result.staticPages.count > 4 ? `, +${result.staticPages.count - 4} more` : '';
    const pgCount = dryRun ? result.staticPages.planned : result.staticPages.created;
    rail(
      `${statusBadge(result.staticPages.status)} Static Pages ${c.bold(`${result.staticPages.count} page(s)`)} ` +
        c.dim(`(${urlsPreview}${more}; ${dryRun ? 'planned' : 'registered'}: ${pgCount})`)
    );
  }

  // Snippets (manual Next/Vite wrap or Astro / Nginx / Caddy)
  if (result.proxy.snippet) {
    noteBox(
      'Proxy Integration Snippet',
      result.proxy.snippet.split('\n').map((line) => c.mint(line))
    );
  }
  if (result.proxy.reverseProxySnippet && result.stack.framework === 'astro') {
    noteBox(
      'Production Reverse Proxy (Caddy / Nginx)',
      result.proxy.reverseProxySnippet.split('\n').map((line) => c.dim(line))
    );
  }

  // Next Steps
  if (isWordPress) {
    outro(dryRun ? 'Dry-run preview complete (0 files modified)' : 'WordPress Backup Migrated into Vyplo CMS');
    printVibeCodingHandoff({
      siteUrl: result.vyploUrl,
      lang: result.defaultLang,
      urlMode: wpImportSummary?.urlMode || 'root',
      siteTitle: wpImportSummary?.wpSiteTitle || '',
      manifestFile: result.manifest?.file || 'migration-manifest.json',
    });
    return result;
  }

  const nextSteps = [];
  if (result.siteMode === 'static_host') {
    nextSteps.push(`${c.emerald('▸')} Start unified server : ${c.mint(`npx ${vyploNpxSpec} start`)}`);
    nextSteps.push(`${c.emerald('▸')} Open your live site  : ${c.mint(`${result.vyploUrl}/`)}`);
    nextSteps.push(`${c.emerald('▸')} Open Vyplo Admin     : ${c.mint(`${result.vyploUrl}/admin`)}`);
  } else {
    if (result.stack.framework === 'laravel') {
      const startVyploCmd = result.stack.hasPackageJson ? 'npm run vyplo' : 'npx vyplo start';
      nextSteps.push(`${c.emerald('▸')} Terminal 1: ${c.mint(startVyploCmd)}  ${c.dim('# Start Vyplo CMS backend')}`);
      nextSteps.push(`${c.emerald('▸')} Terminal 2: ${c.mint('php artisan serve')}  ${c.dim('# Start your Laravel dev server')}`);
    } else if (result.stack.hasPackageJson) {
      nextSteps.push(`${c.emerald('▸')} Terminal 1: ${c.mint(formatRunCmd(result.stack.packageManager, 'vyplo'))}  ${c.dim('# Start Vyplo CMS backend')}`);
      const frontendDevCmd =
        result.stack.framework === 'angular'
          ? result.stack.devScript
            ? formatRunCmd(result.stack.packageManager, result.stack.devScript)
            : 'npx ng serve'
          : formatRunCmd(result.stack.packageManager, 'dev');
      nextSteps.push(`${c.emerald('▸')} Terminal 2: ${c.mint(frontendDevCmd)}  ${c.dim('# Start your frontend dev server')}`);
    } else {
      nextSteps.push(`${c.emerald('▸')} Start Vyplo CMS: ${c.mint(`npx ${vyploNpxSpec} start`)}`);
    }
    if (!noProxy) {
      if (result.stack.framework === 'astro' && result.proxy?.status === 'manual_snippet') {
        const astroConfigName = result.stack.configFile || 'astro.config.mjs';
        nextSteps.push(
          `${c.emerald('▸')} Paste ${c.mint('withVyploViteProxy({})')} into ${c.bold(astroConfigName)} before opening ${c.mint('/admin')}`
        );
      } else {
        nextSteps.push(`${c.emerald('▸')} Open ${c.mint('/admin')} directly on your frontend dev port (proxied to ${result.vyploUrl}/admin)`);
      }
    } else {
      nextSteps.push(`${c.emerald('▸')} Open Vyplo Admin: ${c.mint(`${result.vyploUrl}/admin`)}`);
    }
  }
  if (result.guide?.file) {
    nextSteps.push(`${c.emerald('▸')} Review ${c.mint(result.guide.file)} to replace detected legacy data loaders.`);
  }
  if (result.stack.framework === 'laravel') {
    nextSteps.push(`${c.emerald('▸')} Fetch content: ${c.mint('app(\\App\\Services\\VyploClient::class)->getPosts()')}`);
  } else if (result.client?.file) {
    nextSteps.push(`${c.emerald('▸')} Fetch content: ${c.mint(`import { getPosts, getForm } from './${result.client.file.replace(/\.ts$/, '')}'`)}`);
  }

  noteBox('Next Steps', nextSteps);
  outro(dryRun ? 'Dry-run preview complete (0 files modified)' : 'Frontend Connected to Vyplo CMS');

  return result;
}
