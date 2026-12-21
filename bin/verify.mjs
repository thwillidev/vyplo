#!/usr/bin/env node
/**
 * Vyplo CLI — Post-Migration SEO & Diff Auditor (`vyplo verify`)
 *
 * Pure Node.js 22+ built-ins only (zero runtime npm dependencies).
 * Audits migration manifests against any local, staging, or production Vyplo URL:
 * - Verifies 301/308 redirects, catches 302/307 temporary redirects, redirect chains & loops
 * - Checks target HTTP status, <title>, <meta name="description">, <link rel="canonical">, robots
 * - Parses and validates all JSON-LD <script type="application/ld+json"> blocks
 * - Checks same-origin featured & body images via HEAD (GET fallback on 405/501)
 * - Exports JSON or formula-hardened RFC 4180 CSV reports (symlink-safe)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  auditMigrationManifest,
  buildVerifyReportCsv,
  MAX_VERIFY_ENTRIES_CLI,
  MAX_VERIFY_HTML_BYTES,
  MAX_VERIFY_MANIFEST_BYTES,
  normalizeManifestInput,
} from '../src/core/migration-verify.js';
import {
  c,
  createSpinner,
  err,
  getCliVersion,
  intro,
  noteBox,
  ok,
  outro,
  outroFail,
  printBanner,
  rail,
  renderProgressBar,
  step,
} from './cli-ui.mjs';

const DEFAULT_BASE_URL = 'http://localhost:8787';
const DEFAULT_MANIFEST_FILE = 'migration-manifest.json';
const DEFAULT_TIMEOUT_MS = 8000;

// ============================================================================
// 1. CLI HTTP Fetcher (Native Fetch, Redirect Manual, Bounded 512 KB Streaming)
// ============================================================================

async function readStreamTextBounded(res, maxBytes = MAX_VERIFY_HTML_BYTES) {
  if (!res) return '';
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    const slice = buf.byteLength > maxBytes ? buf.subarray(0, maxBytes) : buf;
    return new TextDecoder('utf-8', { fatal: false }).decode(slice);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      if (total + value.byteLength > maxBytes) {
        const rem = maxBytes - total;
        if (rem > 0) {
          chunks.push(value.subarray(0, rem));
          total += rem;
        }
        try { await reader.cancel(); } catch {}
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    try { await reader.cancel(); } catch {}
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const ch of chunks) {
    merged.set(ch, offset);
    offset += ch.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

/**
 * Creates a CLI HTTP fetcher supporting localhost, 127.0.0.1, LAN, and public HTTPS
 * with manual redirect inspection, AbortSignal.timeout, and a strict 512 KB streaming cap.
 */
export function createCliHttpFetcher({ timeoutMs = DEFAULT_TIMEOUT_MS, baseUrl = '' } = {}) {
  const defaultTimeout = Math.max(500, Math.min(30000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  let allowedOrigin = '';
  if (baseUrl) {
    try {
      allowedOrigin = new URL(baseUrl).origin;
    } catch {
      allowedOrigin = '';
    }
  }

  return async function cliHttpFetcher(rawUrl, options = {}) {
    const method = String(options.method || 'GET').toUpperCase() === 'HEAD' ? 'HEAD' : 'GET';
    const effectiveTimeout = Math.max(500, Math.min(30000, Number(options.timeoutMs ?? defaultTimeout)));
    const maxBytes = Math.max(0, Math.min(MAX_VERIFY_HTML_BYTES, Number(options.maxBytes ?? MAX_VERIFY_HTML_BYTES)));

    let parsed;
    try {
      parsed = new URL(String(rawUrl || ''));
    } catch {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: String(rawUrl || ''),
        error: 'Invalid URL',
      };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: parsed.toString(),
        error: `Unsupported URL protocol: ${parsed.protocol}`,
      };
    }

    if (parsed.username || parsed.password) {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: `${parsed.origin}${parsed.pathname}`,
        error: 'URLs with embedded credentials are not allowed',
      };
    }

    if (allowedOrigin && parsed.origin !== allowedOrigin) {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: parsed.toString(),
        error: `Blocked cross-origin request (${parsed.origin})`,
      };
    }

    try {
      const signal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(effectiveTimeout)
          : undefined;

      const res = await fetch(parsed.toString(), {
        method,
        redirect: 'manual',
        signal,
        headers: {
          Accept: method === 'HEAD' ? '*/*' : 'text/html,application/xhtml+xml,*/*;q=0.8',
          'User-Agent': 'Vyplo-CLI-Auditor/1.0',
        },
      });

      const status = Number(res.status || 0);
      const headers = res.headers;
      const location = headers.get('location') || '';
      const contentType = headers.get('content-type') || '';
      const shouldRead =
        options.readBody !== undefined
          ? Boolean(options.readBody)
          : method !== 'HEAD' && status >= 200 && status < 300;

      let text = '';
      if (shouldRead && maxBytes > 0) {
        text = await readStreamTextBounded(res, maxBytes);
      } else {
        try { await res.body?.cancel(); } catch {}
      }

      return {
        ok: true,
        status,
        headers,
        location,
        contentType,
        text,
        finalUrl: parsed.toString(),
        error: null,
      };
    } catch (err) {
      const msg =
        err?.name === 'TimeoutError' || err?.name === 'AbortError'
          ? `Request timed out after ${effectiveTimeout}ms`
          : err?.cause?.code
          ? `${err.message || 'Fetch failed'} (${err.cause.code})`
          : err?.message || 'HTTP request failed';
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: parsed.toString(),
        error: msg,
      };
    }
  };
}

// ============================================================================
// 2. Environment Lookup, Safe File I/O (Symlink-Hardened) & Argument Parsing
// ============================================================================

function lstatOrNull(filePath) {
  try {
    return fs.lstatSync(filePath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function readEnvFileForVyploUrl(filePath) {
  const st = lstatOrNull(filePath);
  if (!st || st.isSymbolicLink() || !st.isFile() || st.size > 128 * 1024) return '';
  let content = '';
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
  const found = {};
  const lines = content.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).trim();
    }
    if (key && val) found[key] = val;
  }
  return (
    found.VYPLO_URL ||
    found.NEXT_PUBLIC_VYPLO_URL ||
    found.NUXT_PUBLIC_VYPLO_URL ||
    found.VITE_VYPLO_URL ||
    found.PUBLIC_VYPLO_URL ||
    found.SITE_URL ||
    ''
  );
}

function resolveDefaultBaseUrl(resolvedCwd) {
  const fromEnv = String(process.env.VYPLO_URL || '').trim();
  if (fromEnv) return fromEnv;
  const fromLocal = readEnvFileForVyploUrl(path.join(resolvedCwd, '.env.local'));
  if (fromLocal) return fromLocal;
  const fromDotEnv = readEnvFileForVyploUrl(path.join(resolvedCwd, '.env'));
  if (fromDotEnv) return fromDotEnv;
  return DEFAULT_BASE_URL;
}

/**
 * Symlink-hardened report writer. Refuses NUL bytes, symbolic links at leaf or
 * traversed segments, and directory overwrites.
 */
function writeReportSafe(resolvedCwd, rawReportPath, content) {
  if (typeof rawReportPath !== 'string' || !rawReportPath.trim()) {
    throw new Error('Report path cannot be empty.');
  }
  if (rawReportPath.includes('\0')) {
    throw new Error('Refusing report path containing NUL byte.');
  }

  const targetAbs = path.resolve(resolvedCwd, rawReportPath);
  const relFromCwd = path.relative(resolvedCwd, targetAbs);
  const isInsideCwd = !relFromCwd.startsWith('..') && !path.isAbsolute(relFromCwd);

  if (isInsideCwd) {
    const segments = relFromCwd.split(path.sep).filter(Boolean);
    let cursor = resolvedCwd;
    for (let i = 0; i < segments.length; i++) {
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
        throw new Error(`Refusing to overwrite directory as report file: ${cursor}`);
      }
    }
  } else {
    // Check leaf and immediate parent directory (accounting for OS tmpdir symlink on macOS)
    const leafStat = lstatOrNull(targetAbs);
    if (leafStat) {
      if (leafStat.isSymbolicLink()) {
        throw new Error(`Refusing to overwrite symbolic link: ${targetAbs}`);
      }
      if (leafStat.isDirectory()) {
        throw new Error(`Refusing to overwrite directory as report file: ${targetAbs}`);
      }
    }
    const normPathCompare = (p) => (process.platform === 'win32' ? String(p).toLowerCase() : String(p));
    const sysTmp = path.resolve(os.tmpdir());
    let sysTmpReal = sysTmp;
    try { sysTmpReal = fs.realpathSync(sysTmp); } catch {}
    const allowedOsSymlinks = new Set([normPathCompare(sysTmp), normPathCompare(sysTmpReal), '/tmp', '/var']);
    let cursor = path.dirname(targetAbs);
    while (cursor && !allowedOsSymlinks.has(normPathCompare(cursor))) {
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
  }

  fs.mkdirSync(path.dirname(targetAbs), { recursive: true });

  // Final leaf re-check right before writing
  const preWriteStat = lstatOrNull(targetAbs);
  if (preWriteStat && preWriteStat.isSymbolicLink()) {
    throw new Error(`Refusing to overwrite symbolic link: ${targetAbs}`);
  }
  if (preWriteStat && preWriteStat.isDirectory()) {
    throw new Error(`Refusing to overwrite directory as report file: ${targetAbs}`);
  }

  fs.writeFileSync(targetAbs, content, { encoding: 'utf8', flag: 'w' });
  return targetAbs;
}

function parseVerifyArgs(argv) {
  const args = Array.isArray(argv) ? argv : [];
  const startIdx = args[2] === 'verify' ? 3 : 2;
  const opts = {
    manifest: '',
    url: '',
    maxUrls: MAX_VERIFY_ENTRIES_CLI,
    timeout: DEFAULT_TIMEOUT_MS,
    skipImages: false,
    includeDrafts: false,
    json: false,
    report: '',
    strict: false,
    help: false,
  };

  const valueFlags = new Set(['--manifest', '--url', '--max-urls', '--timeout', '--report']);

  for (let i = startIdx; i < args.length; i++) {
    const arg = String(args[i] || '');
    if (!arg) continue;

    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }
    if (arg === '--skip-images') {
      opts.skipImages = true;
      continue;
    }
    if (arg === '--include-drafts') {
      opts.includeDrafts = true;
      continue;
    }
    if (arg === '--json') {
      opts.json = true;
      continue;
    }
    if (arg === '--strict') {
      opts.strict = true;
      continue;
    }

    let flagName = '';
    let flagVal = '';
    const eqIdx = arg.indexOf('=');
    if (arg.startsWith('--') && eqIdx > 2) {
      flagName = arg.slice(0, eqIdx);
      flagVal = arg.slice(eqIdx + 1).trim();
      if (!valueFlags.has(flagName)) {
        return { ok: false, error: `Unknown option: ${flagName}` };
      }
    } else if (valueFlags.has(arg)) {
      flagName = arg;
      const next = args[i + 1];
      if (next === undefined || String(next).startsWith('-')) {
        return { ok: false, error: `Missing value for option: ${flagName}` };
      }
      flagVal = String(next).trim();
      i += 1;
    } else if (arg.startsWith('-')) {
      return { ok: false, error: `Unknown option: ${arg}` };
    } else {
      if (!opts.manifest) {
        opts.manifest = arg.trim();
        continue;
      }
      return { ok: false, error: `Unexpected positional argument: ${arg}` };
    }

    if (flagName === '--manifest') {
      opts.manifest = flagVal;
    } else if (flagName === '--url') {
      opts.url = flagVal;
    } else if (flagName === '--report') {
      opts.report = flagVal;
    } else if (flagName === '--max-urls') {
      const n = Number(flagVal);
      if (!Number.isInteger(n) || n < 1 || n > MAX_VERIFY_ENTRIES_CLI) {
        return { ok: false, error: `Invalid --max-urls value "${flagVal}" (expected integer 1-${MAX_VERIFY_ENTRIES_CLI})` };
      }
      opts.maxUrls = n;
    } else if (flagName === '--timeout') {
      const n = Number(flagVal);
      if (!Number.isInteger(n) || n < 500 || n > 30000) {
        return { ok: false, error: `Invalid --timeout value "${flagVal}" (expected integer 500-30000 ms)` };
      }
      opts.timeout = n;
    }
  }

  return { ok: true, opts };
}

function printVerifyHelp() {
  printBanner(getCliVersion(), 'Post-Migration SEO & Diff Auditor');
  intro('Usage: vyplo verify [manifest.json] [options]', '301s · Meta · JSON-LD · Images');
  noteBox('Verify Options', [
    `${c.mint('--manifest <file>')}   Migration manifest JSON (default: migration-manifest.json)`,
    `${c.mint('--url <URL>')}         Target site base URL (default: VYPLO_URL or localhost:8787)`,
    `${c.mint('--max-urls <n>')}      Max manifest entries to audit (1-${MAX_VERIFY_ENTRIES_CLI}, default: ${MAX_VERIFY_ENTRIES_CLI})`,
    `${c.mint('--timeout <ms>')}      Per-request timeout in ms (500-30000, default: ${DEFAULT_TIMEOUT_MS})`,
    `${c.mint('--skip-images')}       Skip checking same-origin featured & inline images`,
    `${c.mint('--include-drafts')}    Audit draft/scheduled entries instead of skipping them`,
    `${c.mint('--json')}              Print pure raw JSON report to stdout`,
    `${c.mint('--report <file>')}     Save report to .json or .csv file (symlink-safe)`,
    `${c.mint('--strict')}            Exit with code 1 on warnings as well as failures`,
    `${c.mint('--help, -h')}          Show this help message`,
  ]);
  noteBox('Examples', [
    `${c.emerald('▸')} vyplo verify`,
    `${c.emerald('▸')} vyplo verify migration-manifest.json --url https://blog.example.com --strict`,
    `${c.emerald('▸')} vyplo verify --manifest export.json --url http://localhost:8787 --report audit.csv`,
  ]);
  outro('Use --strict in CI pipelines to fail on warnings too');
}

// ============================================================================
// 3. Emerald ANSI Scorecard & Diagnostics Renderer
// ============================================================================

function padCell(str, width) {
  const s = String(str ?? '');
  if (s.length >= width) return s.slice(0, Math.max(1, width - 1)) + (width > 1 ? '…' : '');
  return s + ' '.repeat(width - s.length);
}

function formatStatusBadge(status) {
  if (status === 'pass') return c.emerald('PASS');
  if (status === 'warn') return c.amber('WARN');
  if (status === 'fail') return c.red('FAIL');
  return c.dim('SKIP');
}

function formatMiniCheck(check) {
  if (!check || check.status === 'skipped') return c.dim('  -  ');
  if (check.status === 'pass') return c.emerald('  ✓  ');
  if (check.status === 'warn') return c.amber('  !  ');
  return c.red('  ×  ');
}

function formatSeoGroupMini(r) {
  if (r.status === 'skipped' || r.httpStatus !== 200) return c.dim('  -  ');
  const group = [r.checks.title, r.checks.metaDescription, r.checks.canonical, r.checks.robots];
  if (group.some((ch) => ch && ch.status === 'fail')) return c.red('  ×  ');
  if (group.some((ch) => ch && ch.status === 'warn')) return c.amber('  !  ');
  return c.emerald('  ✓  ');
}

function printScorecard(report, { reportWrittenPath = '', strict = false } = {}) {
  const s = report.summary;
  const scoreColor = s.score >= 90 && s.failed === 0 ? c.emerald : s.score >= 70 && s.failed === 0 ? c.amber : c.red;

  noteBox('SEO & 301 Audit Summary', [
    renderProgressBar(s.score, 100, `SEO Score ${s.score}/100`),
    `${c.dim('Target URL :')} ${c.mint(report.baseUrl)}`,
    `${c.dim('Source     :')} ${c.bold(report.source || 'manifest')}  ${c.slate('|')}  ${c.dim('Duration:')} ${s.durationMs}ms`,
    `${c.dim('Score      :')} ${c.bold(scoreColor(`${s.score}/100`))}${s.truncated ? c.amber(`  (truncated to ${s.audited + s.skipped}/${s.totalManifestEntries} entries)`) : ''}`,
    `${c.emerald(`✓ Passed: ${s.passed}`)}   ` +
      `${s.warned > 0 ? c.amber(`! Warned: ${s.warned}`) : c.dim(`! Warned: ${s.warned}`)}   ` +
      `${s.failed > 0 ? c.red(`× Failed: ${s.failed}`) : c.dim(`× Failed: ${s.failed}`)}   ` +
      `${c.dim(`○ Skipped: ${s.skipped}`)}`,
    `${c.dim('Redirects  :')} ${s.redirectsOk}/${s.redirectsChecked} OK` +
      (s.redirectChains > 0 ? c.amber(` (${s.redirectChains} chains)`) : '') +
      (s.redirectsFailed > 0 ? c.red(` (${s.redirectsFailed} failed)`) : ''),
    `${c.dim('SEO Tags   :')} ${s.seoOk} OK` +
      (s.seoWarnings > 0 ? c.amber(`, ${s.seoWarnings} warnings`) : '') +
      (s.seoFailed > 0 ? c.red(`, ${s.seoFailed} failed`) : ''),
    `${c.dim('JSON-LD    :')} ${s.schemasValid} valid` +
      (s.schemasInvalid > 0 ? c.red(`, ${s.schemasInvalid} invalid`) : '') +
      (s.schemasMissing > 0 ? c.red(`, ${s.schemasMissing} missing`) : ''),
    `${c.dim('Images     :')} ${s.imagesOk}/${s.imagesChecked} OK` +
      (s.imagesBroken > 0 ? c.red(` (${s.imagesBroken} broken)`) : ''),
  ]);

  if (report.results.length > 0) {
    step('URL Audit Breakdown', `${report.results.length} entry/entries`);
    rail(
      `${c.bold('STAT')}  ${c.bold('HTTP')}  ${c.bold('REDIR')} ${c.bold(' SEO ')} ${c.bold('LD+JN')} ${c.bold(' IMG ')}  ${c.bold('PATH')}`
    );
    rail(c.slate('────────────────────────────────────────────────────────────────────'));
    for (const r of report.results) {
      const httpStr = r.httpStatus ? String(r.httpStatus).padStart(4, ' ') : '   -';
      const httpColored =
        r.httpStatus === 200
          ? c.emerald(httpStr)
          : r.httpStatus >= 400
          ? c.red(httpStr)
          : r.httpStatus >= 300
          ? c.amber(httpStr)
          : c.dim(httpStr);
      const displayPath = r.old_path && r.old_path !== r.new_path
        ? `${r.old_path} -> ${r.new_path || '?'}`
        : r.new_path || r.old_path || '-';
      rail(
        `${formatStatusBadge(r.status)}  ${httpColored}  ` +
          `${formatMiniCheck(r.checks.redirect)} ` +
          `${formatSeoGroupMini(r)} ` +
          `${formatMiniCheck(r.checks.jsonLd)} ` +
          `${formatMiniCheck(r.checks.images)}  ` +
          `${padCell(displayPath, 42)}`
      );
    }
  }

  const problematic = report.results.filter((r) => r.status === 'fail' || r.status === 'warn');
  if (problematic.length > 0) {
    const diagLines = [];
    for (const r of problematic) {
      const prefix = r.status === 'fail' ? c.red('×') : c.amber('!');
      diagLines.push(`${prefix} ${c.bold(r.new_path || r.old_path || r.title)}`);
      for (const issue of r.issues || []) {
        diagLines.push(`  ${c.dim('▸')} ${issue}`);
      }
    }
    noteBox('Diagnostics', diagLines);
  }

  if (reportWrittenPath) {
    step('Report Export');
    ok(`Report saved: ${c.bold(reportWrittenPath)}`);
  }

  const failedExit = s.failed > 0 || (strict && s.warned > 0);
  if (failedExit) {
    outroFail(
      `Audit failed${strict && s.failed === 0 ? ' (--strict mode rejects warnings)' : ''}`
    );
  } else {
    outro('Migration SEO verification passed');
  }
}

// ============================================================================
// 4. Main CLI Entrypoint
// ============================================================================

export async function runVerifyCli(argv = process.argv, cwd = process.cwd(), _pkgRoot = '') {
  const parsedArgs = parseVerifyArgs(argv);
  if (!parsedArgs.ok) {
    console.error(c.red(`Error: ${parsedArgs.error}`));
    console.error(c.dim('Run `vyplo verify --help` for usage.'));
    process.exitCode = 1;
    return { ok: false, error: parsedArgs.error };
  }

  const { opts } = parsedArgs;
  if (opts.help) {
    printVerifyHelp();
    process.exitCode = 0;
    return { ok: true, help: true };
  }

  const resolvedCwd = path.resolve(cwd || process.cwd());
  const manifestRel = opts.manifest || DEFAULT_MANIFEST_FILE;
  if (manifestRel.includes('\0')) {
    const errMsg = 'Invalid manifest file path.';
    console.error(c.red(errMsg));
    process.exitCode = 1;
    return { ok: false, error: errMsg };
  }

  const manifestAbs = path.resolve(resolvedCwd, manifestRel);
  const manifestStat = lstatOrNull(manifestAbs);
  if (!manifestStat) {
    const errMsg = `Manifest file not found: ${manifestAbs}`;
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: errMsg }, null, 2));
    } else {
      console.error(c.red(errMsg));
    }
    process.exitCode = 1;
    return { ok: false, error: errMsg };
  }
  if (!manifestStat.isFile()) {
    const errMsg = `Manifest path is not a regular file: ${manifestAbs}`;
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: errMsg }, null, 2));
    } else {
      console.error(c.red(errMsg));
    }
    process.exitCode = 1;
    return { ok: false, error: errMsg };
  }
  if (manifestStat.size > MAX_VERIFY_MANIFEST_BYTES) {
    const errMsg = `Manifest file exceeds maximum size (${MAX_VERIFY_MANIFEST_BYTES} bytes): ${manifestAbs}`;
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: errMsg }, null, 2));
    } else {
      console.error(c.red(errMsg));
    }
    process.exitCode = 1;
    return { ok: false, error: errMsg };
  }

  let rawManifest = '';
  try {
    rawManifest = fs.readFileSync(manifestAbs, 'utf8');
  } catch (errObj) {
    const errMsg = `Failed to read manifest file: ${errObj?.message || errObj}`;
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: errMsg }, null, 2));
    } else {
      console.error(c.red(errMsg));
    }
    process.exitCode = 1;
    return { ok: false, error: errMsg };
  }

  const normalizedCheck = normalizeManifestInput(rawManifest);
  if (!normalizedCheck.ok) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: normalizedCheck.error }, null, 2));
    } else {
      console.error(c.red(`Invalid manifest: ${normalizedCheck.error}`));
    }
    process.exitCode = 1;
    return { ok: false, error: normalizedCheck.error };
  }

  const targetBaseUrl = (opts.url || resolveDefaultBaseUrl(resolvedCwd)).replace(/\/+$/, '');
  const baseFetcher = createCliHttpFetcher({ timeoutMs: opts.timeout, baseUrl: targetBaseUrl });

  let report;
  if (opts.json) {
    // Pure JSON stdout mode: zero banner, zero rail, zero spinner
    report = await auditMigrationManifest({
      manifest: rawManifest,
      baseUrl: targetBaseUrl,
      fetcher: baseFetcher,
      checkImages: !opts.skipImages,
      maxEntries: opts.maxUrls,
      includeDrafts: opts.includeDrafts,
      timeoutMs: opts.timeout,
    });
  } else {
    const totalPlanned = Math.max(1, Math.min(normalizedCheck.entries.length, opts.maxUrls));
    const expectedPaths = new Set();
    for (const entry of normalizedCheck.entries.slice(0, opts.maxUrls)) {
      if (entry.new_path) expectedPaths.add(entry.new_path);
      else if (entry.old_path) expectedPaths.add(entry.old_path);
    }
    const auditedPaths = new Set();

    printBanner(getCliVersion(), 'Post-Migration SEO & Diff Auditor');
    intro('Post-Migration SEO & Diff Audit', `${targetBaseUrl} · ${totalPlanned} URL(s)`);
    step('Auditing Redirects, Meta, JSON-LD & Images', manifestRel);

    const spinner = createSpinner(`Auditing 0/${totalPlanned} URLs...`);
    spinner.setProgress(0, `Auditing 0/${totalPlanned} URLs...`);

    const progressFetcher = async (rawUrl, options = {}) => {
      const res = await baseFetcher(rawUrl, options);
      try {
        const p = new URL(String(rawUrl || '')).pathname.replace(/\/+$/, '') || '/';
        if (options.method !== 'HEAD' && (expectedPaths.size === 0 || expectedPaths.has(p))) {
          auditedPaths.add(p);
          const count = Math.min(totalPlanned, auditedPaths.size);
          const pct = Math.round((count / totalPlanned) * 100);
          spinner.setProgress(pct, `Auditing ${count}/${totalPlanned} URLs...`);
        }
      } catch {}
      return res;
    };

    try {
      report = await auditMigrationManifest({
        manifest: rawManifest,
        baseUrl: targetBaseUrl,
        fetcher: progressFetcher,
        checkImages: !opts.skipImages,
        maxEntries: opts.maxUrls,
        includeDrafts: opts.includeDrafts,
        timeoutMs: opts.timeout,
      });
    } finally {
      spinner.stop();
    }
  }

  if (!report.ok) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: report.error }, null, 2));
    } else {
      err(`Audit failed: ${report.error}`);
      outroFail('Audit failed');
    }
    process.exitCode = 1;
    return report;
  }

  let reportWrittenPath = '';
  if (opts.report) {
    try {
      const isCsv = opts.report.toLowerCase().endsWith('.csv');
      const payload = isCsv ? buildVerifyReportCsv(report) : `${JSON.stringify(report, null, 2)}\n`;
      reportWrittenPath = writeReportSafe(resolvedCwd, opts.report, payload);
    } catch (errObj) {
      const errMsg = errObj?.message || String(errObj);
      if (opts.json) {
        console.log(JSON.stringify({ ok: false, error: errMsg }, null, 2));
      } else {
        console.error(c.red(`Failed to write report: ${errMsg}`));
        outroFail('Report export failed');
      }
      process.exitCode = 1;
      return { ok: false, error: errMsg };
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printScorecard(report, { reportWrittenPath, strict: opts.strict });
  }

  const failedExit = report.summary.failed > 0 || (opts.strict && report.summary.warned > 0);
  process.exitCode = failedExit ? 1 : 0;
  return report;
}
