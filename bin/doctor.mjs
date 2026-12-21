/**
 * Vyplo CLI `doctor` — Read-Only Project, Proxy, Database, Admin Bar & AI Agent Health Diagnostics
 * Zero runtime npm dependencies (pure Node.js 22+ built-ins).
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { detectProjectStack } from './connect.mjs';

const _require = createRequire(import.meta.url);
let _DatabaseSync = null;
function getDatabaseSync() {
  if (!_DatabaseSync) {
    ({ DatabaseSync: _DatabaseSync } = _require('node:sqlite'));
  }
  return _DatabaseSync;
}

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

function lstatOrNull(absPath) {
  try {
    return fs.lstatSync(absPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function isRegularFile(absPath) {
  const st = lstatOrNull(absPath);
  return Boolean(st && !st.isSymbolicLink() && st.isFile());
}

function isSafeDirectory(rootDir, absPath) {
  if (!resolveSafeInsideDir(rootDir, path.relative(path.resolve(rootDir), path.resolve(absPath)))) {
    return false;
  }
  const st = lstatOrNull(absPath);
  return Boolean(st && !st.isSymbolicLink() && st.isDirectory());
}

function resolveSafeInsideDir(rootDir, relPath) {
  if (typeof relPath !== 'string' || !relPath.trim() || relPath.includes('\0')) return null;
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relPath.trim());
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const segments = rel.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    try {
      const st = fs.lstatSync(cursor);
      if (st.isSymbolicLink()) return null;
    } catch {
      break;
    }
  }
  return resolvedTarget;
}

function readSmallUtf8(absPath, maxBytes = 512 * 1024) {
  if (!isRegularFile(absPath)) return '';
  try {
    const st = fs.statSync(absPath);
    if (st.size > maxBytes) return '';
    return fs.readFileSync(absPath, 'utf8');
  } catch {
    return '';
  }
}

function parseEnvFile(absPath) {
  const out = {};
  const raw = readSmallUtf8(absPath);
  if (!raw) return out;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

function makeCheck(id, status, message, fix = '') {
  return {
    id,
    status,
    message,
    ...(fix ? { fix } : {}),
  };
}

function checkNodeVersion() {
  const raw = process.versions.node || '0.0.0';
  const [maj, min] = raw.split('.').map((n) => Number(n) || 0);
  if (maj > 22 || (maj === 22 && min >= 5)) {
    return makeCheck('runtime:node', 'ok', `Node.js v${raw} (built-in node:sqlite ready)`);
  }
  return makeCheck(
    'runtime:node',
    'fail',
    `Node.js v${raw} detected — Vyplo requires Node.js >= 22.5.0 for built-in node:sqlite.`,
    'Upgrade to Node.js 22.5+ or 24 LTS.'
  );
}

function isBlockedMetadataHost(rawHost) {
  const host = String(rawHost || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.endsWith('.localdomain') ||
    host === '168.63.129.16' ||
    host === '100.100.100.200' ||
    host === 'fd00:ec2::254'
  ) {
    return true;
  }
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^::ffff:169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^::ffff:a9fe:[0-9a-f]{1,4}$/i.test(host)) return true;
  if (/^fe80:/i.test(host)) return true;
  return false;
}

function sanitizeProbeBase(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password) return null;
    if (isBlockedMetadataHost(u.hostname)) return null;
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function redactDisplayUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.username || u.password) {
      u.username = '';
      u.password = '';
    }
    return u.toString().replace(/\/+$/, '');
  } catch {
    return '[invalid-url]';
  }
}

async function probeUrl(url, timeoutMs = 1500) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    const status = res.status;
    const contentType = res.headers.get('content-type') || '';
    try { await res.body?.cancel?.(); } catch {}
    return { reachable: true, status, contentType };
  } catch (err) {
    return { reachable: false, error: err?.name === 'TimeoutError' ? 'timeout' : 'unreachable' };
  }
}

/**
 * Runs read-only health diagnostics on a Vyplo workspace or connected frontend project.
 */
export async function runDoctor(targetDir = '.', { live = true, timeoutMs = 1500 } = {}) {
  const rawTarget = String(targetDir || '.');
  if (rawTarget.includes('\0')) {
    return {
      ok: false,
      healthy: false,
      targetDir: rawTarget,
      checks: [checkNodeVersion(), makeCheck('project:dir', 'fail', 'Invalid directory path (contains NUL byte).')],
    };
  }
  const dir = path.resolve(rawTarget);
  const checks = [];

  checks.push(checkNodeVersion());

  const dirStat = lstatOrNull(dir);
  if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    checks.push(makeCheck('project:dir', 'fail', `Directory does not exist or is invalid: ${dir}`));
    return { ok: false, healthy: false, targetDir: dir, checks };
  }

  const stack = detectProjectStack(dir);
  checks.push(
    makeCheck(
      'project:stack',
      'ok',
      `Detected ${stack.framework} (${stack.language.toUpperCase()}${stack.configFile ? ` · ${stack.configFile}` : ''})`
    )
  );

  // 1. Environment files (.env.local takes precedence over .env)
  const envLocalPath = path.join(dir, '.env.local');
  const envPath = path.join(dir, '.env');
  const hasEnvLocal = isRegularFile(envLocalPath);
  const hasEnv = isRegularFile(envPath);
  const mergedEnv = {
    ...(hasEnv ? parseEnvFile(envPath) : {}),
    ...(hasEnvLocal ? parseEnvFile(envLocalPath) : {}),
  };

  if (!hasEnvLocal && !hasEnv) {
    checks.push(
      makeCheck(
        'config:env',
        'warn',
        'No .env.local or .env file found in this directory.',
        'Run `npx vyplo connect` (for an existing frontend) or `npx vyplo init` (for a standalone workspace).'
      )
    );
  } else {
    const filesLabel = [hasEnvLocal ? '.env.local' : '', hasEnv ? '.env' : ''].filter(Boolean).join(' + ');
    const vyploUrl = mergedEnv.VYPLO_URL || mergedEnv.SITE_URL || '';
    const displayVyploUrl = redactDisplayUrl(vyploUrl);
    const port = mergedEnv.VYPLO_PORT || mergedEnv.PORT || '';
    const portKey = mergedEnv.VYPLO_PORT ? 'VYPLO_PORT' : 'PORT';
    let portMismatch = false;
    if (vyploUrl && port) {
      try {
        const u = new URL(vyploUrl);
        if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.port && u.port !== String(port)) {
          portMismatch = true;
        }
      } catch {}
    }
    if (portMismatch) {
      checks.push(
        makeCheck(
          'config:env',
          'warn',
          `${filesLabel} has ${portKey}=${port} but VYPLO_URL=${displayVyploUrl}.`,
          `Align ${portKey} and VYPLO_URL in your env file so \`vyplo start\` matches your frontend proxy.`
        )
      );
    } else {
      checks.push(
        makeCheck(
          'config:env',
          'ok',
          `${filesLabel} loaded (${mergedEnv.VYPLO_SITE_MODE || 'default'} mode${displayVyploUrl ? ` · ${displayVyploUrl}` : ''})`
        )
      );
    }
  }

  // 2. Proxy helper & TypeScript declarations (Next.js / Vite / Astro / Nuxt / SvelteKit / Laravel / Angular)
  const needsProxy = ['nextjs-app', 'nextjs-pages', 'vite-react', 'astro', 'nuxt', 'sveltekit'].includes(stack.framework);
  const hasCjsProxy = isRegularFile(path.join(dir, 'vyplo.proxy.cjs'));
  const hasMjsProxy = isRegularFile(path.join(dir, 'vyplo.proxy.mjs'));
  const proxyFileName =
    hasCjsProxy && !hasMjsProxy
      ? 'vyplo.proxy.cjs'
      : hasMjsProxy
      ? 'vyplo.proxy.mjs'
      : stack.configFile?.endsWith('.cjs') || (stack.configFile?.endsWith('.js') && !stack.isModule)
      ? 'vyplo.proxy.cjs'
      : 'vyplo.proxy.mjs';
  const proxyAbs = path.join(dir, proxyFileName);
  const proxySrc = readSmallUtf8(proxyAbs);
  const cfgSrc = stack.configFile ? readSmallUtf8(path.join(dir, stack.configFile)) : '';
  if (stack.framework === 'laravel') {
    const vyploRoutesSrc = readSmallUtf8(path.join(dir, 'routes', 'vyplo.php'));
    const webRoutesPath = path.join(dir, 'routes', 'web.php');
    const hasWebRoutes = isRegularFile(webRoutesPath);
    const webRoutesSrc =
      stack.configFile === 'routes/web.php' ? cfgSrc : readSmallUtf8(webRoutesPath);
    const hasPhpClient = isRegularFile(path.join(dir, 'app', 'Services', 'VyploClient.php'));

    if (!vyploRoutesSrc) {
      checks.push(
        makeCheck(
          'config:proxy',
          'warn',
          'Missing routes/vyplo.php proxy routes for Laravel.',
          'Run `npx vyplo connect --yes` to wire /admin, /api/v1, /preview & /embed.js proxy routes.'
        )
      );
    } else if (hasWebRoutes && !/vyplo\.php\b/i.test(webRoutesSrc)) {
      checks.push(
        makeCheck(
          'config:proxy',
          'warn',
          'routes/vyplo.php exists, but routes/web.php does not require it.',
          "Add `require __DIR__ . '/vyplo.php';` to routes/web.php or re-run `npx vyplo connect --force`."
        )
      );
    } else {
      checks.push(
        makeCheck(
          'config:proxy',
          'ok',
          `routes/vyplo.php wired cleanly into routes/web.php${hasPhpClient ? ' + app/Services/VyploClient.php' : ''}`
        )
      );
    }
  } else if (stack.framework === 'angular') {
    const angularJsonPath = path.join(dir, 'angular.json');
    const angularJsonSrc =
      stack.configFile === 'angular.json' ? cfgSrc : readSmallUtf8(angularJsonPath);
    const existingAngularProxy =
      ['vyplo.proxy.cjs', 'vyplo.proxy.mjs', 'vyplo.proxy.json'].find((f) =>
        isRegularFile(path.join(dir, f))
      ) || '';

    const angularProxyRefs = [];
    if (angularJsonSrc) {
      try {
        const parsedAngular = JSON.parse(angularJsonSrc);
        const projects =
          parsedAngular && typeof parsedAngular.projects === 'object' && parsedAngular.projects !== null
            ? Object.values(parsedAngular.projects)
            : [];
        for (const proj of projects) {
          if (!proj || typeof proj !== 'object') continue;
          const serve = proj.architect?.serve || proj.targets?.serve;
          if (!serve || typeof serve !== 'object') continue;
          const rawRefs = [];
          if (serve.options && serve.options.proxyConfig) {
            rawRefs.push(serve.options.proxyConfig);
          }
          if (serve.configurations && typeof serve.configurations === 'object') {
            for (const cfg of Object.values(serve.configurations)) {
              if (cfg && typeof cfg === 'object' && cfg.proxyConfig) {
                rawRefs.push(cfg.proxyConfig);
              }
            }
          }
          for (const rawRef of rawRefs) {
            const list = Array.isArray(rawRef) ? rawRef : [rawRef];
            for (const item of list) {
              if (typeof item === 'string' && /vyplo\.proxy\./i.test(item.trim())) {
                angularProxyRefs.push(item.trim());
              }
            }
          }
        }
      } catch {
        const fallbackMatches = angularJsonSrc.matchAll(
          /"proxyConfig"\s*:\s*"([^"\r\n]{1,500})"/gi
        );
        for (const m of fallbackMatches) {
          const val = m[1] ? m[1].trim() : '';
          if (val && /vyplo\.proxy\./i.test(val)) angularProxyRefs.push(val);
        }
      }
    }

    const uniqueRefs = [...new Set(angularProxyRefs)];

    if (!angularJsonSrc) {
      if (existingAngularProxy) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `${existingAngularProxy} exists, but angular.json was not found.`,
            `Add \`"proxyConfig": "${existingAngularProxy}"\` under \`projects.<app>.architect.serve.options\` in angular.json or re-run \`npx vyplo connect --force\`.`
          )
        );
      } else {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            'Missing angular.json and Vyplo proxy config (vyplo.proxy.cjs / vyplo.proxy.mjs / vyplo.proxy.json) for Angular.',
            'Run `npx vyplo connect --yes` to wire /admin, /api/*, /preview/* & /embed.js proxying in angular.json.'
          )
        );
      }
    } else if (uniqueRefs.length === 0) {
      if (existingAngularProxy) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `${existingAngularProxy} exists, but angular.json does not wire serve.options.proxyConfig to it.`,
            `Set \`projects.<app>.architect.serve.options.proxyConfig\` to "${existingAngularProxy}" in angular.json or re-run \`npx vyplo connect --force\`.`
          )
        );
      } else {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            'Missing Angular proxyConfig in angular.json (no vyplo.proxy.* file referenced).',
            'Run `npx vyplo connect --yes` to generate vyplo.proxy.cjs (or vyplo.proxy.json) and wire proxyConfig in angular.json.'
          )
        );
      }
    } else {
      let invalidRef = '';
      let missingRef = '';
      let outdatedRef = '';
      for (const ref of uniqueRefs) {
        const refAbs = resolveSafeInsideDir(dir, ref);
        if (!refAbs) {
          invalidRef = ref;
          break;
        }
        if (!isRegularFile(refAbs)) {
          missingRef = ref;
          break;
        }
        const refSrc = readSmallUtf8(refAbs);
        if (!refSrc.includes('/preview')) {
          outdatedRef = ref;
          break;
        }
      }

      if (invalidRef) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `angular.json proxyConfig "${invalidRef}" resolves outside the project directory or through a symlink.`,
            'Point `architect.serve.options.proxyConfig` in angular.json to a local file such as "vyplo.proxy.cjs" and re-run `npx vyplo connect --force`.'
          )
        );
      } else if (missingRef) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `angular.json references proxyConfig "${missingRef}", but the file does not exist on disk.`,
            'Run `npx vyplo connect --force` to regenerate your Angular Vyplo proxy file.'
          )
        );
      } else if (outdatedRef) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `${outdatedRef} is outdated (missing /preview proxy rule).`,
            'Run `npx vyplo connect --force` to update your Angular proxy config.'
          )
        );
      } else {
        checks.push(
          makeCheck(
            'config:proxy',
            'ok',
            `${uniqueRefs.join(', ')} wired cleanly via angular.json proxyConfig`
          )
        );
      }
    }
  } else if (needsProxy) {
    if (!proxySrc) {
      checks.push(
        makeCheck(
          'config:proxy',
          'warn',
          `Missing ${proxyFileName} proxy helper for ${stack.framework}.`,
          'Run `npx vyplo connect --yes` to wire transparent /admin, /api/*, /preview/* & /embed.js proxying.'
        )
      );
    } else {
      const hasPreview = proxySrc.includes('/preview');
      const dtsFile = proxyFileName.endsWith('.cjs') ? 'vyplo.proxy.d.cts' : 'vyplo.proxy.d.mts';
      const needsDts = stack.language === 'ts' || /\.(?:ts|mts|cts)$/i.test(stack.configFile || '');
      const hasDts = isRegularFile(path.join(dir, dtsFile));
      const svelteMissingViteConfig =
        stack.framework === 'sveltekit' && Boolean(stack.configFile) && !/^vite\.config\./i.test(stack.configFile);
      const cfgWired = !stack.configFile || (!svelteMissingViteConfig && /withVyplo(?:Vite|Nuxt)?Proxy/.test(cfgSrc));

      if (svelteMissingViteConfig) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `${proxyFileName} exists, but no vite.config.{ts,js,mjs} was found (SvelteKit proxy must be wired in Vite config, not ${stack.configFile}).`,
            'Create or update vite.config.ts / vite.config.js to wrap `{ plugins: [sveltekit()] }` with `withVyploViteProxy(...)`.'
          )
        );
      } else if (!cfgWired) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `${proxyFileName} exists, but ${stack.configFile} does not call withVyploProxy / withVyploViteProxy / withVyploNuxtProxy.`,
            `Wrap your exported config in ${stack.configFile} or re-run \`npx vyplo connect --force\`.`
          )
        );
      } else if (!hasPreview) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `${proxyFileName} is outdated (missing /preview proxy rule).`,
            'Run `npx vyplo connect --force` to update your proxy helper.'
          )
        );
      } else if (needsDts && !hasDts) {
        checks.push(
          makeCheck(
            'config:proxy',
            'warn',
            `TypeScript project is missing ${dtsFile} declaration beside ${proxyFileName}.`,
            'Run `npx vyplo connect --force` to generate strict TypeScript declarations.'
          )
        );
      } else {
        checks.push(
          makeCheck(
            'config:proxy',
            'ok',
            `${proxyFileName}${needsDts ? ` + ${dtsFile}` : ''} wired cleanly into ${stack.configFile || 'config'}`
          )
        );
      }
    }
  }

  // 3. Frontend Admin Bar (/embed.js) check
  if (stack.framework === 'static-html' || stack.framework === 'wordpress') {
    checks.push(makeCheck('config:admin-bar', 'ok', 'Frontend Admin Bar injected automatically by Vyplo server'));
  } else if (stack.framework === 'vite-react') {
    const idxHtml = readSmallUtf8(path.join(dir, 'index.html'));
    const hasPlugin = proxySrc.includes('vyplo-admin-bar');
    if (hasPlugin || /\/embed\.js\b/i.test(idxHtml)) {
      checks.push(
        makeCheck(
          'config:admin-bar',
          'ok',
          hasPlugin
            ? `Frontend Admin Bar enabled via native Vite plugin (${proxyFileName})`
            : 'Frontend Admin Bar script found in index.html'
        )
      );
    } else {
      checks.push(
        makeCheck(
          'config:admin-bar',
          'warn',
          'Frontend Admin Bar (/embed.js) is not injected in Vite yet.',
          'Run `npx vyplo connect --force` to enable the zero-touch Vite transformIndexHtml Admin Bar plugin.'
        )
      );
    }
  } else if (stack.framework === 'nuxt') {
    const hasNuxtHeadEmbed = proxySrc.includes('hasAdminBarScript') || proxySrc.includes("src: '/embed.js'");
    if (hasNuxtHeadEmbed) {
      checks.push(
        makeCheck(
          'config:admin-bar',
          'ok',
          `Frontend Admin Bar enabled via Nuxt app.head.script (${proxyFileName})`
        )
      );
    } else {
      const nuxtCandidates = [
        ...(stack.configFile ? [stack.configFile] : ['nuxt.config.ts', 'nuxt.config.mjs', 'nuxt.config.js', 'nuxt.config.cjs']),
        'app/app.vue',
        'app.vue',
        'app/layouts/default.vue',
        'layouts/default.vue',
      ];
      let foundFile = '';
      for (const rel of nuxtCandidates) {
        const src = rel === stack.configFile ? cfgSrc : readSmallUtf8(path.join(dir, ...rel.split('/')));
        if (src && /\/embed\.js\b/i.test(src)) {
          foundFile = rel;
          break;
        }
      }
      if (foundFile) {
        checks.push(makeCheck('config:admin-bar', 'ok', `Frontend Admin Bar (/embed.js) wired in ${foundFile}`));
      } else {
        checks.push(
          makeCheck(
            'config:admin-bar',
            'warn',
            'Frontend Admin Bar (/embed.js) is not injected in Nuxt yet.',
            'Run `npx vyplo connect --force` to enable Nuxt app.head.script Admin Bar injection.'
          )
        );
      }
    }
  } else if (stack.framework === 'laravel') {
    const bladeCandidates = [
      'resources/views/components/layouts/app.blade.php',
      'resources/views/layouts/app.blade.php',
      'resources/views/layouts/main.blade.php',
      'resources/views/layouts/master.blade.php',
      'resources/views/layouts/base.blade.php',
      'resources/views/app.blade.php',
    ];
    for (const relDir of ['resources/views/components/layouts', 'resources/views/layouts']) {
      const absDir = path.join(dir, ...relDir.split('/'));
      try {
        if (isSafeDirectory(dir, absDir)) {
          for (const f of fs.readdirSync(absDir).sort()) {
            const rel = `${relDir}/${f}`;
            if (f.endsWith('.blade.php') && !bladeCandidates.includes(rel)) bladeCandidates.push(rel);
          }
        }
      } catch {}
    }
    let foundLayout = '';
    let hasEmbed = false;
    for (const rel of bladeCandidates) {
      const src = readSmallUtf8(path.join(dir, ...rel.split('/')));
      if (!src) continue;
      if (!foundLayout) foundLayout = rel;
      if (/\/embed\.js\b/i.test(src)) {
        foundLayout = rel;
        hasEmbed = true;
        break;
      }
    }
    if (hasEmbed) {
      checks.push(makeCheck('config:admin-bar', 'ok', `Frontend Admin Bar (/embed.js) wired in ${foundLayout}`));
    } else {
      checks.push(
        makeCheck(
          'config:admin-bar',
          'warn',
          `Frontend Admin Bar (/embed.js) not found${foundLayout ? ` in ${foundLayout}` : ''}.`,
          'Run `npx vyplo connect --yes` or add `<script src="/embed.js" defer></script>` before `</body>` in your Blade layout.'
        )
      );
    }
  } else if (needsProxy || stack.framework === 'angular') {
    let layoutCandidates =
      stack.framework === 'nextjs-app'
        ? ['src/app/layout.tsx', 'src/app/layout.jsx', 'app/layout.tsx', 'app/layout.jsx']
        : stack.framework === 'nextjs-pages'
        ? ['src/pages/_document.tsx', 'src/pages/_document.jsx', 'pages/_document.tsx', 'pages/_document.jsx']
        : stack.framework === 'sveltekit'
        ? ['src/app.html', 'app.html']
        : stack.framework === 'angular'
        ? ['src/index.html', 'index.html']
        : ['src/layouts/BaseLayout.astro', 'src/layouts/Layout.astro', 'src/layouts/MainLayout.astro', 'src/layouts/DefaultLayout.astro'];
    if (stack.framework === 'astro') {
      const layoutsDir = path.join(dir, 'src', 'layouts');
      try {
        if (isSafeDirectory(dir, layoutsDir)) {
          for (const f of fs.readdirSync(layoutsDir).sort()) {
            const rel = `src/layouts/${f}`;
            if (f.endsWith('.astro') && !layoutCandidates.includes(rel)) layoutCandidates.push(rel);
          }
        }
      } catch {}
    } else if (stack.framework === 'angular') {
      const angularJsonSrc =
        stack.configFile === 'angular.json' ? cfgSrc : readSmallUtf8(path.join(dir, 'angular.json'));
      if (angularJsonSrc) {
        try {
          const parsedAngular = JSON.parse(angularJsonSrc);
          const projects =
            parsedAngular && typeof parsedAngular.projects === 'object' && parsedAngular.projects !== null
              ? Object.values(parsedAngular.projects)
              : [];
          for (const proj of projects) {
            const idx = proj?.architect?.build?.options?.index || proj?.targets?.build?.options?.index;
            const idxPath =
              typeof idx === 'string'
                ? idx.trim()
                : typeof idx?.input === 'string'
                ? idx.input.trim()
                : '';
            if (idxPath && /\.html?$/i.test(idxPath) && resolveSafeInsideDir(dir, idxPath)) {
              const norm = idxPath.replace(/\\/g, '/').replace(/^\.\//, '');
              if (!layoutCandidates.includes(norm)) layoutCandidates.push(norm);
            }
          }
        } catch {}
      }
    }
    let foundLayout = '';
    let hasEmbed = false;
    for (const rel of layoutCandidates) {
      const src = readSmallUtf8(path.join(dir, ...rel.split('/')));
      if (!src) continue;
      if (!foundLayout) foundLayout = rel;
      if (/\/embed\.js\b/i.test(src)) {
        foundLayout = rel;
        hasEmbed = true;
        break;
      }
    }
    if (hasEmbed) {
      checks.push(makeCheck('config:admin-bar', 'ok', `Frontend Admin Bar (/embed.js) wired in ${foundLayout}`));
    } else {
      checks.push(
        makeCheck(
          'config:admin-bar',
          'warn',
          `Frontend Admin Bar (/embed.js) not found${foundLayout ? ` in ${foundLayout}` : ''}.`,
          stack.framework === 'sveltekit'
            ? 'Run `npx vyplo connect --yes` or add `<script src="/embed.js" defer></script>` before `</body>` in src/app.html.'
            : stack.framework === 'angular'
            ? 'Run `npx vyplo connect --yes` or add `<script src="/embed.js" defer></script>` before `</body>` in src/index.html.'
            : 'Run `npx vyplo connect --yes` or add `<script src="/embed.js" defer />` before `</body>` in your root layout.'
        )
      );
    }
  }

  // 4. SQLite Database inspection (strictly read-only!)
  const shellDataDir = String(process.env.VYPLO_DATA_DIR || '').trim();
  const envDataDir = String(mergedEnv.VYPLO_DATA_DIR || '').trim();
  let dataDirAbs = path.join(dir, '.local-data');
  let unsafeDataDirError = '';
  if (shellDataDir && !shellDataDir.includes('\0')) {
    const resolvedShell = path.resolve(dir, shellDataDir);
    const stShell = lstatOrNull(resolvedShell);
    if (stShell && stShell.isSymbolicLink()) {
      unsafeDataDirError = 'Refusing symbolic link VYPLO_DATA_DIR.';
    } else {
      dataDirAbs = resolvedShell;
    }
  } else if (envDataDir) {
    const safeInside = resolveSafeInsideDir(dir, envDataDir);
    if (!safeInside) {
      unsafeDataDirError = 'Unsafe VYPLO_DATA_DIR in .env (must stay inside project directory without symlinks).';
    } else {
      dataDirAbs = safeInside;
    }
  }
  const dbPath = path.join(dataDirAbs, 'main.sqlite');
  const displayDbPath =
    !path.relative(dir, dbPath).startsWith('..') && !path.isAbsolute(path.relative(dir, dbPath))
      ? path.relative(dir, dbPath).replace(/\\/g, '/')
      : dbPath;
  let dbSiteConfig = null;
  if (unsafeDataDirError) {
    checks.push(makeCheck('database:sqlite', 'fail', unsafeDataDirError));
  } else if (!isRegularFile(dbPath)) {
    checks.push(
      makeCheck(
        'database:sqlite',
        'info',
        `No local SQLite database yet (${displayDbPath} will be created on first \`vyplo start\` or \`vyplo connect\`).`
      )
    );
  } else {
    let db = null;
    try {
      const DatabaseSync = getDatabaseSync();
      db = new DatabaseSync(dbPath, { readOnly: true });
      // Verify file is a valid readable SQLite database before running per-table counts
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' LIMIT 1").get();
      const countOf = (sql) => {
        try {
          return Number(db.prepare(sql).get()?.n || 0);
        } catch {
          return 0;
        }
      };
      const posts = countOf("SELECT COUNT(*) AS n FROM content WHERE post_type = 'post' AND status != 'trash'");
      const pages = countOf("SELECT COUNT(*) AS n FROM content WHERE post_type = 'page' AND status != 'trash'");
      const collections = countOf('SELECT COUNT(*) AS n FROM content_types');
      const colItems = countOf("SELECT COUNT(*) AS n FROM collection_items WHERE status != 'trash'");
      const media = countOf('SELECT COUNT(*) AS n FROM media');
      const forms = countOf('SELECT COUNT(*) AS n FROM forms');
      const users = countOf('SELECT COUNT(*) AS n FROM users');

      try {
        const row = db.prepare("SELECT value_json FROM settings WHERE key = 'site_config' LIMIT 1").get();
        if (row?.value_json) dbSiteConfig = JSON.parse(row.value_json);
      } catch {}

      const modeLabel = dbSiteConfig?.site_mode || 'fullstack';
      const patLabel = dbSiteConfig?.post_url_pattern ? ` · pattern: ${dbSiteConfig.post_url_pattern}` : '';
      checks.push(
        makeCheck(
          'database:sqlite',
          'ok',
          `SQLite healthy (${posts} posts, ${pages} pages, ${collections} collections/${colItems} items, ${media} media, ${forms} forms, ${users} user${users === 1 ? '' : 's'} · mode: ${modeLabel}${patLabel})`
        )
      );
      if (users === 0) {
        const adminHintUrl = redactDisplayUrl(
          mergedEnv.VYPLO_FRONTEND_URL || mergedEnv.VYPLO_URL || 'http://localhost:8787'
        );
        checks.push(
          makeCheck(
            'database:setup',
            'info',
            'Initial admin setup has not been completed yet.',
            `Open ${adminHintUrl}/admin to complete the 3-step Setup Wizard.`
          )
        );
      }
    } catch (err) {
      checks.push(
        makeCheck(
          'database:sqlite',
          'fail',
          `Could not open ${displayDbPath}: ${err?.message || 'unknown error'}`,
          'Check file permissions or restore from a backup.'
        )
      );
    } finally {
      try { db?.close(); } catch {}
    }
  }

  // 5. AI Agents & MCP configs
  const mcpFiles = [
    '.mcp.json',
    '.cursor/mcp.json',
    '.vscode/mcp.json',
    '.codex/config.toml',
    'opencode.json',
  ].filter((rel) => isRegularFile(path.join(dir, ...rel.split('/'))));
  const skillFiles = [
    '.agents/skills/vyplo/SKILL.md',
    '.claude/skills/vyplo/SKILL.md',
  ].filter((rel) => isRegularFile(path.join(dir, ...rel.split('/'))));

  if (mcpFiles.length === 0) {
    checks.push(
      makeCheck(
        'agents:mcp',
        'info',
        'No AI agent MCP config files found in this project.',
        'Run `npx vyplo connect --agent claude` (or cursor, antigravity, vscode, codex, opencode, all).'
      )
    );
  } else {
    const placeholderFiles = mcpFiles.filter((rel) =>
      readSmallUtf8(path.join(dir, ...rel.split('/'))).includes('vy_REPLACE_WITH_YOUR_API_TOKEN')
    );
    if (placeholderFiles.length > 0) {
      checks.push(
        makeCheck(
          'agents:mcp',
          'warn',
          `MCP config present (${mcpFiles.join(', ')}), but placeholder token still set in ${placeholderFiles.join(', ')}.`,
          'Generate an API token in /admin/profile and replace `vy_REPLACE_WITH_YOUR_API_TOKEN`.'
        )
      );
    } else {
      checks.push(
        makeCheck(
          'agents:mcp',
          'ok',
          `MCP configured (${mcpFiles.join(', ')})${skillFiles.length ? ` + Skill (${skillFiles.join(', ')})` : ''}`
        )
      );
    }
  }

  // 6. Optional Live HTTP Probes (Vyplo + Frontend Proxy)
  if (live) {
    const rawVyploBase = mergedEnv.VYPLO_URL || mergedEnv.SITE_URL || `http://localhost:${mergedEnv.VYPLO_PORT || mergedEnv.PORT || 8787}`;
    const vyploBase = sanitizeProbeBase(rawVyploBase);
    if (!vyploBase) {
      checks.push(
        makeCheck(
          'live:vyplo',
          'warn',
          'Skipped live Vyplo probe because VYPLO_URL/SITE_URL is invalid or contains embedded credentials.',
          'Set a clean http:// or https:// URL without embedded credentials in .env.local.'
        )
      );
    } else {
      const vyProbe = await probeUrl(`${vyploBase}/health`, timeoutMs);
      if (vyProbe.reachable && vyProbe.status === 200) {
        checks.push(makeCheck('live:vyplo', 'ok', `Vyplo server is live at ${vyploBase} (HTTP 200)`));
      } else {
        checks.push(
          makeCheck(
            'live:vyplo',
            'info',
            `Vyplo server is not running at ${vyploBase} (${vyProbe.reachable ? `HTTP ${vyProbe.status}` : vyProbe.error}).`,
            'Start it with `npx vyplo start` (or `npm run vyplo`).'
          )
        );
      }
    }

    const rawFeBase = mergedEnv.VYPLO_FRONTEND_URL || dbSiteConfig?.frontend_url || '';
    const feBase = sanitizeProbeBase(rawFeBase);
    if (feBase && feBase !== vyploBase) {
      const feProbe = await probeUrl(`${feBase}/`, timeoutMs);
      if (feProbe.reachable && feProbe.status < 500) {
        const embProbe = await probeUrl(`${feBase}/embed.js`, timeoutMs);
        if (embProbe.reachable && embProbe.status === 200) {
          checks.push(makeCheck('live:frontend', 'ok', `Frontend is live at ${feBase} and proxying /embed.js cleanly (HTTP 200)`));
        } else {
          checks.push(
            makeCheck(
              'live:frontend',
              'warn',
              `Frontend is live at ${feBase}, but ${feBase}/embed.js returned ${embProbe.reachable ? `HTTP ${embProbe.status}` : embProbe.error}.`,
              'Verify Vyplo is running and your proxy helper is active.'
            )
          );
        }
      } else {
        checks.push(
          makeCheck(
            'live:frontend',
            'info',
            `Frontend dev server is not running at ${feBase}.`,
            stack.framework === 'laravel'
              ? 'Start Laravel with `php artisan serve`.'
              : stack.framework === 'angular'
              ? 'Start Angular with `npm start` (or `npx ng serve`).'
              : 'Start your frontend with `npm run dev`.'
          )
        );
      }
    }
  }

  const healthy = !checks.some((ch) => ch.status === 'fail');
  return { ok: true, healthy, targetDir: dir, stack, checks };
}

function printDoctorHelp() {
  console.log(`Vyplo Doctor — Workspace, Proxy, Database & MCP Health Diagnostics

Usage:
  vyplo doctor [dir] [options]

Options:
  --offline          Skip live HTTP health probes against Vyplo and frontend proxy
  --timeout <ms>     Per-probe HTTP timeout in ms (200-30000, default: 1500)
  --json             Output structured JSON diagnostics report
  --help, -h         Show this help message
`);
}

function parseDoctorArgs(argv) {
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

export async function runDoctorCli(argv = process.argv, cwd = process.cwd()) {
  const parsed = parseDoctorArgs(argv);
  if (!parsed.ok) {
    console.error(c.red(`Error: ${parsed.error}`));
    console.error(c.dim('Run `vyplo doctor --help` for usage.'));
    process.exitCode = 1;
    return { ok: false, healthy: false, error: parsed.error };
  }
  const { opts } = parsed;
  if (opts.help) {
    printDoctorHelp();
    process.exitCode = 0;
    return { ok: true, healthy: true, help: true };
  }

  const asJson = opts.json;
  const offline = opts.offline;
  const targetDir = path.resolve(cwd, opts.dir);

  const report = await runDoctor(targetDir, { live: !offline, timeoutMs: opts.timeout });
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    if (!report.healthy) process.exitCode = 1;
    return report;
  }

  console.log('');
  console.log(`${c.title('  ◆ VYPLO DOCTOR')} ${c.dim('— Workspace & Connection Health Check')}`);
  console.log(c.dim(`  Directory: ${report.targetDir}`));
  console.log('');

  const badge = (st) => {
    if (st === 'ok') return c.emerald('✓');
    if (st === 'warn') return c.amber('!');
    if (st === 'fail') return c.red('✗');
    return c.dim('i');
  };

  for (const ch of report.checks) {
    console.log(`  ${badge(ch.status)} ${c.bold(ch.id.padEnd(18))} ${ch.message}`);
    if (ch.fix) {
      console.log(`    ${c.dim('→ Fix:')} ${c.mint(ch.fix)}`);
    }
  }

  const warns = report.checks.filter((x) => x.status === 'warn').length;
  const fails = report.checks.filter((x) => x.status === 'fail').length;
  console.log('');
  if (fails > 0) {
    console.log(`  ${c.red(`✗ ${fails} failure(s), ${warns} warning(s)`)}`);
    process.exitCode = 1;
  } else if (warns > 0) {
    console.log(`  ${c.amber(`! Healthy with ${warns} warning(s)`)}`);
  } else {
    console.log(`  ${c.emerald('✓ All checks passed — Vyplo workspace is healthy!')}`);
  }
  console.log('');
  return report;
}
