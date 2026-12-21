/**
 * Node.js Platform Adapter for Vyplo (v22+/v24+ built-in node:sqlite + local filesystem storage)
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import * as securityCore from '../core/security.js';

const _require = createRequire(import.meta.url);
let _DatabaseSync = null;
function getDatabaseSync() {
  if (!_DatabaseSync) {
    ({ DatabaseSync: _DatabaseSync } = _require('node:sqlite'));
  }
  return _DatabaseSync;
}

const realpathNative = fs.realpath.native || fs.realpath;
const dbTxStorage = new AsyncLocalStorage();
const dbTxQueues = new WeakMap();

function fallbackParseIpv4Octets(host) {
  const parts = String(host || '').split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^(?:0|[1-9]\d{0,2})$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function fallbackIsBlockedIpv4(octets) {
  const [a, b, c, d] = octets;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 168 && b === 63 && c === 129 && d === 16) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function fallbackExpandIpv6(rawHost) {
  let h = String(rawHost || '').replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!h.includes(':')) return null;
  const lastColon = h.lastIndexOf(':');
  const tail = h.slice(lastColon + 1);
  if (tail.includes('.')) {
    const oct = fallbackParseIpv4Octets(tail);
    if (!oct) return null;
    h = `${h.slice(0, lastColon + 1)}${((oct[0] << 8) | oct[1]).toString(16)}:${((oct[2] << 8) | oct[3]).toString(16)}`;
  }
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const full = [...left, ...Array(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  const groups = full.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.some((n) => Number.isNaN(n)) ? null : groups;
}

function fallbackIsPrivateOrReservedIp(ip) {
  const clean = String(ip || '').trim().replace(/^\[|\]$/g, '').split('%')[0];
  const fam = net.isIP(clean);
  if (fam === 4) {
    const oct = fallbackParseIpv4Octets(clean);
    return !oct || fallbackIsBlockedIpv4(oct);
  }
  if (fam === 6) {
    const g = fallbackExpandIpv6(clean);
    if (!g) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return fallbackIsBlockedIpv4([(g6 >>> 8) & 255, g6 & 255, (g7 >>> 8) & 255, g7 & 255]);
    }
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
      return fallbackIsBlockedIpv4([(g6 >>> 8) & 255, g6 & 255, (g7 >>> 8) & 255, g7 & 255]);
    }
    if (g0 === 0x0064 && g1 === 0xff9b) return true;
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
    if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8)) return true;
    if (g0 === 0x2002) return true;
    if ((g0 & 0xfe00) === 0xfc00) return true;
    if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return true;
    if ((g0 & 0xff00) === 0xff00) return true;
    if ((g0 & 0xe000) !== 0x2000) return true;
    return false;
  }
  return true;
}

function isBlockedExternalIp(addr) {
  if (typeof securityCore.isPrivateOrReservedIp === 'function') {
    return securityCore.isPrivateOrReservedIp(addr);
  }
  return fallbackIsPrivateOrReservedIp(addr);
}

export async function nodePinnedFetch(arg1, arg2) {
  const opts =
    typeof arg1 === 'string' || arg1 instanceof URL
      ? { ...(arg2 || {}), url: arg1 }
      : arg1 && typeof arg1 === 'object'
      ? arg1
      : {};
  const {
    url,
    method = 'GET',
    headers = {},
    body = undefined,
    timeoutMs = 10000,
    maxBytes = 15 * 1024 * 1024,
    allowPrivate = false,
  } = opts;

  const parsedUrl = url instanceof URL ? new URL(url.toString()) : new URL(String(url));
  const isHttps = parsedUrl.protocol === 'https:';
  if (!isHttps && parsedUrl.protocol !== 'http:') {
    throw new Error('Only http:// and https:// URLs are allowed');
  }

  const rawHost = parsedUrl.hostname || '';
  const cleanHost = rawHost.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!cleanHost) throw new Error('Invalid URL hostname');

  const reqUrl = new URL(parsedUrl.toString());
  if (reqUrl.hostname.endsWith('.')) {
    reqUrl.hostname = reqUrl.hostname.replace(/\.+$/, '');
  }

  const ipFamily = net.isIP(cleanHost);
  let verifiedRecords = [];
  if (ipFamily === 4 || ipFamily === 6) {
    if (!allowPrivate && isBlockedExternalIp(cleanHost)) {
      throw new Error('Blocked private or loopback external IP address');
    }
    verifiedRecords = [{ address: cleanHost, family: ipFamily }];
  } else {
    let records;
    try {
      records = await dns.lookup(cleanHost, { all: true, verbatim: true });
    } catch {
      throw new Error('DNS resolution failed for external host');
    }
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('DNS returned no records for external host');
    }
    for (const rec of records) {
      const addr = String(rec?.address || '').trim();
      const fam = rec?.family === 4 || rec?.family === 6 ? rec.family : net.isIP(addr);
      if (!addr || (fam !== 4 && fam !== 6) || !net.isIP(addr)) {
        throw new Error('Unsupported DNS address family');
      }
      if (!allowPrivate && isBlockedExternalIp(addr)) {
        throw new Error('Blocked private or loopback external IP address');
      }
      verifiedRecords.push({ address: addr, family: fam });
    }
  }

  const pinnedRecord = verifiedRecords[0];
  const normHeaders = {};
  if (headers instanceof Headers) {
    headers.forEach((v, k) => {
      normHeaders[k] = v;
    });
  } else if (Array.isArray(headers)) {
    for (const item of headers) {
      if (Array.isArray(item) && item.length >= 2 && item[0] != null && item[1] !== undefined) {
        normHeaders[String(item[0])] = String(item[1]);
      }
    }
  } else if (headers && typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined && v !== null) normHeaders[k] = String(v);
    }
  }

  const effectiveTimeoutMs = Math.max(100, Number(timeoutMs) || 10000);
  const limitBytes = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Number(maxBytes) : 0;
  const upperMethod = String(method || 'GET').toUpperCase();
  const mod = isHttps ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let req = null;
    let activeRes = null;

    let deadlineTimer = setTimeout(() => {
      timedOut = true;
      const err = new Error('External request timed out');
      if (activeRes && !activeRes.destroyed) activeRes.destroy(err);
      if (req && !req.destroyed) req.destroy(err);
      if (!settled) {
        settled = true;
        reject(err);
      }
    }, effectiveTimeoutMs);
    if (typeof deadlineTimer.unref === 'function') deadlineTimer.unref();

    const clearDeadline = () => {
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
    };

    const reqOpts = {
      method: upperMethod,
      headers: normHeaders,
      timeout: effectiveTimeoutMs,
      lookup: (_host, lOpts, cb) => {
        if (typeof lOpts === 'function') {
          cb = lOpts;
          lOpts = {};
        }
        if (lOpts && lOpts.all) {
          cb(null, [{ address: pinnedRecord.address, family: pinnedRecord.family }]);
        } else {
          cb(null, pinnedRecord.address, pinnedRecord.family);
        }
      },
    };
    if (isHttps && ipFamily === 0) {
      reqOpts.servername = cleanHost;
    }

    req = mod.request(reqUrl, reqOpts, (res) => {
      activeRes = res;
      if (timedOut) {
        res.destroy();
        return;
      }

      const respHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers || {})) {
        if (Array.isArray(v)) {
          for (const item of v) respHeaders.append(k, String(item));
        } else if (v !== undefined) {
          respHeaders.set(k, String(v));
        }
      }

      const status = res.statusCode || 502;
      const noBodyStatus = status === 204 || status === 205 || status === 304 || upperMethod === 'HEAD';
      if (noBodyStatus) {
        clearDeadline();
        res.resume();
        if (!settled) {
          settled = true;
          resolve(new Response(null, { status, headers: respHeaders }));
        }
        return;
      }

      let closed = false;
      let paused = true;
      let totalBytes = 0;

      const cleanupStream = () => {
        clearDeadline();
        res.removeAllListeners('data');
        res.removeAllListeners('end');
        res.removeAllListeners('error');
        res.removeAllListeners('close');
        res.on('error', () => {});
      };

      const webStream = new ReadableStream({
        start(controller) {
          res.on('data', (chunk) => {
            if (closed) return;
            const copy = new Uint8Array(chunk.byteLength);
            copy.set(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
            totalBytes += copy.byteLength;
            if (limitBytes && totalBytes > limitBytes) {
              closed = true;
              cleanupStream();
              const sizeErr = new Error(`Remote payload exceeds maximum allowed size (${limitBytes} bytes)`);
              try { controller.error(sizeErr); } catch {}
              res.destroy();
              if (req && !req.destroyed) req.destroy();
              return;
            }
            try {
              controller.enqueue(copy);
            } catch {
              closed = true;
              cleanupStream();
              res.destroy();
              if (req && !req.destroyed) req.destroy();
              return;
            }
            if (!paused && controller.desiredSize !== null && controller.desiredSize <= 0) {
              paused = true;
              res.pause();
            }
          });
          res.on('end', () => {
            if (closed) return;
            closed = true;
            cleanupStream();
            try { controller.close(); } catch {}
          });
          res.on('error', (err) => {
            if (closed) return;
            closed = true;
            cleanupStream();
            try { controller.error(err); } catch {}
            if (req && !req.destroyed) req.destroy();
          });
          res.on('close', () => {
            if (!closed && !res.complete) {
              closed = true;
              cleanupStream();
              try { controller.error(new Error('External response stream closed prematurely')); } catch {}
              if (req && !req.destroyed) req.destroy();
            }
          });
          res.pause();
        },
        pull() {
          if (closed) return;
          if (paused) {
            paused = false;
            res.resume();
          }
        },
        cancel() {
          if (closed) return;
          closed = true;
          cleanupStream();
          res.destroy();
          if (req && !req.destroyed) req.destroy();
        },
      });

      if (!settled) {
        settled = true;
        resolve(new Response(webStream, { status, headers: respHeaders }));
      }
    });

    req.on('timeout', () => {
      const err = new Error('External request timed out');
      req.destroy(err);
    });

    req.on('error', (err) => {
      clearDeadline();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    if (body !== undefined && body !== null) {
      if (typeof body.getReader === 'function') {
        const reader = body.getReader();
        (async () => {
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (req.destroyed) {
                try { await reader.cancel(); } catch {}
                return;
              }
              if (value && value.byteLength) {
                const ok = req.write(value instanceof Uint8Array ? value : new Uint8Array(value));
                if (!ok && !req.destroyed) {
                  await new Promise((r) => {
                    const onDone = () => {
                      req.removeListener('drain', onDone);
                      req.removeListener('error', onDone);
                      req.removeListener('close', onDone);
                      r();
                    };
                    req.once('drain', onDone);
                    req.once('error', onDone);
                    req.once('close', onDone);
                  });
                }
              }
            }
            if (!req.destroyed) req.end();
          } catch (err) {
            try { await reader.cancel(); } catch {}
            if (!req.destroyed) req.destroy(err);
          }
        })();
      } else {
        if (typeof body === 'string') req.write(body);
        else if (body instanceof Uint8Array || Buffer.isBuffer(body)) req.write(body);
        else if (ArrayBuffer.isView(body)) req.write(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
        else if (body instanceof ArrayBuffer) req.write(new Uint8Array(body));
        else req.write(String(body));
        req.end();
      }
    } else {
      req.end();
    }
  });
}

if (typeof securityCore.registerPinnedFetchTransport === 'function') {
  securityCore.registerPinnedFetchTransport(nodePinnedFetch);
}

export function resolveContainedPath(baseDir, untrustedRel) {
  const raw = String(untrustedRel ?? '');
  if (!raw || raw.includes('\0') || raw.includes(':')) return null;
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (segments.some((s) => /^\.+$/.test(s))) return null;
  const baseAbs = path.resolve(baseDir);
  const basePrefix = baseAbs.endsWith(path.sep) ? baseAbs : baseAbs + path.sep;
  const candidate = path.resolve(baseAbs, normalized);
  if (candidate === baseAbs || !candidate.startsWith(basePrefix)) {
    return null;
  }
  return candidate;
}

function validateBindParams(params) {
  if (!Array.isArray(params)) throw new TypeError('SQL bind parameters must be an array');
  for (let i = 0; i < params.length; i++) {
    const v = params[i];
    if (
      v === null ||
      typeof v === 'string' ||
      (typeof v === 'number' && Number.isFinite(v)) ||
      v instanceof Uint8Array
    ) {
      continue;
    }
    throw new TypeError(`Invalid SQL bind parameter at index ${i}`);
  }
  return params;
}

function getOrCreateNodeSecret(dataDir) {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    const envSecret = process.env.SESSION_SECRET.trim();
    if (envSecret.length < 32) {
      console.warn('[Vyplo Security] SESSION_SECRET env var is shorter than 32 characters; recommend >= 32 characters.');
    }
    return envSecret;
  }
  const secretFile = path.join(dataDir, '.session_secret');
  let lst = null;
  try {
    lst = fsSync.lstatSync(secretFile);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
  if (lst) {
    if (lst.isSymbolicLink() || !lst.isFile()) {
      throw new Error('Refusing to read symlink or non-regular .session_secret file');
    }
    if (process.platform !== 'win32' && (lst.mode & 0o077) !== 0) {
      const modeOct = (lst.mode & 0o777).toString(8).padStart(3, '0');
      console.warn(`[Vyplo Security] Existing .session_secret has permissive mode ${modeOct}; enforcing 0600.`);
      try {
        fsSync.chmodSync(secretFile, 0o600);
      } catch (chmodErr) {
        console.warn(`[Vyplo Security] Could not chmod .session_secret to 0600: ${chmodErr?.message || chmodErr}`);
      }
    }
    const existing = fsSync.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fsSync.writeFileSync(secretFile, generated + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return generated;
  } catch (err) {
    if (err && err.code === 'EEXIST') {
      const racedLst = fsSync.lstatSync(secretFile);
      if (racedLst.isSymbolicLink() || !racedLst.isFile()) {
        throw new Error('Refusing to read symlink or non-regular .session_secret file');
      }
      if (process.platform !== 'win32' && (racedLst.mode & 0o077) !== 0) {
        try { fsSync.chmodSync(secretFile, 0o600); } catch {}
      }
      const raced = fsSync.readFileSync(secretFile, 'utf8').trim();
      if (raced.length >= 32) return raced;
    }
    console.error(`[Vyplo Security] Failed to persist .session_secret at ${secretFile}:`, err?.message || err);
    throw err;
  }
}

function loadEnvFile(envPath) {
  if (!fsSync.existsSync(envPath)) return;
  const lines = fsSync.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function loadDotEnv(rootDir) {
  // Match Next.js / Vite precedence: shell env > .env.local > .env
  loadEnvFile(path.join(rootDir, '.env.local'));
  loadEnvFile(path.join(rootDir, '.env'));
}

function enqueueDbTx(db, task) {
  const prev = dbTxQueues.get(db) || Promise.resolve();
  const next = prev.then(task, task);
  dbTxQueues.set(db, next.catch(() => {}));
  return next;
}

function wrapSqlite(db) {
  let savepointSeq = 0;

  const runBatchStatements = (statements) => {
    const results = [];
    for (let i = 0; i < statements.length; i++) {
      const stmt = statements[i];
      if (!stmt || typeof stmt.sql !== 'string') {
        throw new TypeError(`Invalid SQL batch statement at index ${i}`);
      }
      const res = db.prepare(stmt.sql).run(...validateBindParams(stmt.params ?? []));
      results.push({
        success: true,
        changes: Number(res.changes ?? 0),
        lastRowId: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : null,
      });
    }
    return results;
  };

  return {
    async all(sql, params = []) {
      return db.prepare(sql).all(...validateBindParams(params));
    },
    async first(sql, params = []) {
      const row = db.prepare(sql).get(...validateBindParams(params));
      return row ?? null;
    },
    async run(sql, params = []) {
      const res = db.prepare(sql).run(...validateBindParams(params));
      return {
        success: true,
        changes: Number(res.changes ?? 0),
        lastRowId: res.lastInsertRowid != null ? Number(res.lastInsertRowid) : null,
      };
    },
    async batch(statements) {
      if (!Array.isArray(statements)) {
        throw new TypeError('SQL batch statements must be an array');
      }
      for (let i = 0; i < statements.length; i++) {
        const stmt = statements[i];
        if (!stmt || typeof stmt.sql !== 'string') {
          throw new TypeError(`Invalid SQL batch statement at index ${i}`);
        }
        validateBindParams(stmt.params ?? []);
      }
      const activeDbs = dbTxStorage.getStore();
      if (activeDbs && activeDbs.has(db)) {
        const sp = `vp_sp_${++savepointSeq}`;
        db.exec(`SAVEPOINT ${sp}`);
        try {
          const results = runBatchStatements(statements);
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          return results;
        } catch (err) {
          try { db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch {}
          try { db.exec(`RELEASE SAVEPOINT ${sp}`); } catch {}
          throw err;
        }
      }
      return enqueueDbTx(db, async () => {
        db.exec('BEGIN IMMEDIATE');
        try {
          const results = runBatchStatements(statements);
          db.exec('COMMIT');
          return results;
        } catch (err) {
          try { db.exec('ROLLBACK'); } catch {}
          throw err;
        }
      });
    },
    async transaction(fn, { fastBulk = false } = {}) {
      if (typeof fn !== 'function') {
        throw new TypeError('Transaction callback must be a function');
      }
      const activeDbs = dbTxStorage.getStore();
      if (activeDbs && activeDbs.has(db)) {
        const sp = `vp_sp_${++savepointSeq}`;
        db.exec(`SAVEPOINT ${sp}`);
        try {
          const result = await fn();
          db.exec(`RELEASE SAVEPOINT ${sp}`);
          return result;
        } catch (err) {
          try { db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); } catch {}
          try { db.exec(`RELEASE SAVEPOINT ${sp}`); } catch {}
          throw err;
        }
      }
      return enqueueDbTx(db, async () => {
        const nextSet = new Set(activeDbs || []);
        nextSet.add(db);
        return dbTxStorage.run(nextSet, async () => {
          if (fastBulk) {
            try { db.exec('PRAGMA synchronous = NORMAL;'); } catch {}
          }
          db.exec('BEGIN IMMEDIATE');
          try {
            const result = await fn();
            db.exec('COMMIT');
            return result;
          } catch (err) {
            try { db.exec('ROLLBACK'); } catch {}
            throw err;
          } finally {
            if (fastBulk) {
              try { db.exec('PRAGMA synchronous = FULL;'); } catch {}
            }
          }
        });
      });
    },
    close() {
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
      try { db.close(); } catch {}
    },
  };
}

function isUnsafeStorageSegment(seg) {
  if (!seg || /^\.+$/.test(seg)) return true;
  if (/[.\s]+$/.test(seg) || /^\s+/.test(seg)) return true;
  if (/~\d+(?:\.|$)/.test(seg)) return true;
  if (seg.toLowerCase().endsWith('.meta.json')) return true;
  return false;
}

function wrapLocalStorage(baseDir) {
  const baseAbs = path.resolve(baseDir);
  fsSync.mkdirSync(baseAbs, { recursive: true, mode: 0o700 });

  function resolveSafe(key) {
    const rawKey = String(key || '');
    if (
      !rawKey ||
      rawKey.startsWith('/') ||
      rawKey.endsWith('/') ||
      rawKey.includes('\\') ||
      rawKey.includes('//') ||
      rawKey.includes('\0') ||
      rawKey.includes(':')
    ) {
      throw new Error('Invalid storage key');
    }
    const segs = rawKey.split('/');
    for (const seg of segs) {
      if (isUnsafeStorageSegment(seg)) {
        throw new Error('Invalid storage key');
      }
    }
    const safe = resolveContainedPath(baseAbs, rawKey);
    if (!safe || safe === baseAbs || safe.toLowerCase().endsWith('.meta.json')) {
      throw new Error('Invalid storage key');
    }
    return safe;
  }

  async function verifyChainAndRealpath(targetAbs, { allowMissingLeaf = false } = {}) {
    let rootReal;
    try {
      rootReal = await realpathNative(baseAbs);
    } catch {
      return { ok: false, reason: 'missing_root' };
    }
    const rootPrefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;

    const rel = path.relative(baseAbs, targetAbs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      return { ok: false, reason: 'escape' };
    }
    const parts = rel.split(path.sep).filter(Boolean);
    let cursor = baseAbs;
    let deepestExisting = baseAbs;
    for (const part of parts) {
      cursor = path.join(cursor, part);
      try {
        const lst = await fs.lstat(cursor);
        if (lst.isSymbolicLink()) return { ok: false, reason: 'symlink' };
        deepestExisting = cursor;
      } catch (err) {
        if (allowMissingLeaf && err && err.code === 'ENOENT') {
          break;
        }
        return { ok: false, reason: 'missing' };
      }
    }

    try {
      const existingReal = await realpathNative(deepestExisting);
      if (existingReal !== rootReal && !existingReal.startsWith(rootPrefix)) {
        return { ok: false, reason: 'escape' };
      }
      if (!allowMissingLeaf) {
        const realTarget = await realpathNative(targetAbs);
        if (!realTarget.startsWith(rootPrefix)) {
          return { ok: false, reason: 'escape' };
        }
        const realRel = path.relative(rootReal, realTarget);
        const realSegs = realRel.split(path.sep).filter(Boolean);
        if (realSegs.length === 0 || realSegs.some((s) => isUnsafeStorageSegment(s))) {
          return { ok: false, reason: 'unsafe_real_segment' };
        }
        return { ok: true, realTarget, rootReal, rootPrefix };
      }
      return { ok: true, rootReal, rootPrefix };
    } catch {
      return { ok: false, reason: 'realpath_failed' };
    }
  }

  async function readSafeMetaContentType(filePath, rootPrefix) {
    const metaPath = `${filePath}.meta.json`;
    try {
      const lst = await fs.lstat(metaPath);
      if (lst.isSymbolicLink() || !lst.isFile()) return 'application/octet-stream';
      const realMeta = await realpathNative(metaPath);
      if (!realMeta.startsWith(rootPrefix)) return 'application/octet-stream';
      const meta = JSON.parse(await fs.readFile(realMeta, 'utf8'));
      if (meta && typeof meta.contentType === 'string' && meta.contentType) {
        return meta.contentType;
      }
    } catch {}
    return 'application/octet-stream';
  }

  return {
    async put(key, body, options = {}) {
      const filePath = resolveSafe(key);
      const checkBefore = await verifyChainAndRealpath(filePath, { allowMissingLeaf: true });
      if (!checkBefore.ok) {
        throw new Error('Invalid storage path: symlink or containment check failed');
      }
      // Also guard existing .meta.json target against symlink overwrite
      try {
        const metaLst = await fs.lstat(`${filePath}.meta.json`);
        if (metaLst.isSymbolicLink()) {
          throw new Error('Invalid storage path: symlink metadata target');
        }
      } catch (err) {
        if (err && err.code !== 'ENOENT') throw err;
      }

      const parentDir = path.dirname(filePath);
      await fs.mkdir(parentDir, { recursive: true, mode: 0o700 });
      if (path.resolve(parentDir) !== baseAbs) {
        const dirCheck = await verifyChainAndRealpath(parentDir, { allowMissingLeaf: false });
        if (!dirCheck.ok) {
          throw new Error('Invalid storage directory containment');
        }
      }

      let buffer;
      if (body instanceof ArrayBuffer) buffer = Buffer.from(body);
      else if (ArrayBuffer.isView(body)) buffer = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
      else if (typeof body === 'string') buffer = Buffer.from(body, 'utf8');
      else buffer = Buffer.from(body);

      await fs.writeFile(filePath, buffer);
      await fs.writeFile(
        `${filePath}.meta.json`,
        JSON.stringify({ contentType: options.contentType || 'application/octet-stream' }),
        'utf8'
      );
      return { key, size: buffer.length };
    },
    async get(key, options = {}) {
      const filePath = resolveSafe(key);
      const check = await verifyChainAndRealpath(filePath, { allowMissingLeaf: false });
      if (!check.ok) {
        if (check.reason === 'symlink' || check.reason === 'escape' || check.reason === 'unsafe_real_segment') {
          throw new Error('Invalid storage path');
        }
        return null;
      }
      let stat;
      try { stat = await fs.stat(check.realTarget); } catch { return null; }
      if (!stat.isFile()) return null;
      const contentType = await readSafeMetaContentType(check.realTarget, check.rootPrefix);
      const totalSize = stat.size;
      let start = 0;
      let end = totalSize - 1;
      let rangeObj = null;
      if (options.range && typeof options.range.offset === 'number') {
        start = Math.max(0, Math.floor(options.range.offset));
        if (start >= totalSize) {
          return null;
        }
        const rawLen = options.range.length != null ? Math.floor(options.range.length) : totalSize - start;
        const length = Math.max(0, rawLen);
        end = Math.min(totalSize - 1, start + length - 1);
        const clampedLen = Math.max(0, end - start + 1);
        rangeObj = { offset: start, length: clampedLen };
      }
      const fh = await fs.open(check.realTarget, 'r');
      try {
        const len = Math.max(0, end - start + 1);
        const buf = Buffer.alloc(len);
        const { bytesRead } = len > 0 ? await fh.read(buf, 0, len, start) : { bytesRead: 0 };
        const outBuf = bytesRead < len ? buf.subarray(0, bytesRead) : buf;
        if (rangeObj) {
          rangeObj.length = bytesRead;
        }
        return {
          body: outBuf,
          size: totalSize,
          etag: `"${stat.size}-${Math.floor(stat.mtimeMs)}"`,
          contentType,
          range: rangeObj,
        };
      } finally {
        await fh.close();
      }
    },
    async head(key) {
      const filePath = resolveSafe(key);
      const check = await verifyChainAndRealpath(filePath, { allowMissingLeaf: false });
      if (!check.ok) {
        if (check.reason === 'symlink' || check.reason === 'escape' || check.reason === 'unsafe_real_segment') {
          throw new Error('Invalid storage path');
        }
        return null;
      }
      try {
        const stat = await fs.stat(check.realTarget);
        if (!stat.isFile()) return null;
        const contentType = await readSafeMetaContentType(check.realTarget, check.rootPrefix);
        return { size: stat.size, etag: `"${stat.size}-${Math.floor(stat.mtimeMs)}"`, contentType };
      } catch {
        return null;
      }
    },
    async delete(key) {
      const filePath = resolveSafe(key);
      const check = await verifyChainAndRealpath(filePath, { allowMissingLeaf: true });
      if (!check.ok) {
        throw new Error('Invalid storage path');
      }
      try {
        const metaLst = await fs.lstat(`${filePath}.meta.json`);
        if (metaLst.isSymbolicLink()) {
          throw new Error('Invalid storage path');
        }
      } catch (err) {
        if (err && err.code !== 'ENOENT') throw err;
      }
      await fs.rm(filePath, { force: true });
      await fs.rm(`${filePath}.meta.json`, { force: true });
    },
  };
}

export function migrateNodeDatabase(mainDb) {
  const tableRows = mainDb
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type='table' AND name IN ('term_translations', 'content_translations', 'revisions', 'menus', 'content')"
    )
    .all();
  const tableSql = Object.fromEntries(tableRows.map((r) => [r.name, String(r.sql || '')]));

  const needsTermLang = /CHECK\s*\(\s*lang\s+IN\s*\(/i.test(tableSql.term_translations || '');
  const needsContentLang = /CHECK\s*\(\s*lang\s+IN\s*\(/i.test(tableSql.content_translations || '');
  const needsRevLang = /CHECK\s*\(\s*lang\s+IN\s*\(/i.test(tableSql.revisions || '');
  const needsMenusLang = /CHECK\s*\(\s*lang\s+IN\s*\(/i.test(tableSql.menus || '');

  if (needsTermLang || needsContentLang || needsRevLang || needsMenusLang) {
    mainDb.exec('PRAGMA foreign_keys = OFF;');
    mainDb.exec('BEGIN IMMEDIATE;');
    try {
      if (needsTermLang) {
        const ttCols = mainDb
          .prepare('PRAGMA table_info(term_translations)')
          .all()
          .map((c) => c.name);
        const ttCol = (col, fallback) => (ttCols.includes(col) ? col : fallback);
        mainDb.exec(`
          CREATE TABLE term_translations_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            term_id INTEGER NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
            lang TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 10),
            slug TEXT NOT NULL,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            UNIQUE (term_id, lang),
            UNIQUE (lang, slug)
          );
          INSERT INTO term_translations_v2 (id, term_id, lang, slug, name, description)
          SELECT id, term_id, lang, slug, name, COALESCE(${ttCol('description', "''")}, '') FROM term_translations;
          DROP TABLE term_translations;
          ALTER TABLE term_translations_v2 RENAME TO term_translations;
          CREATE INDEX IF NOT EXISTS idx_term_trans_lookup ON term_translations(lang, slug);
        `);
      }

      if (needsContentLang) {
        const ctCols = mainDb
          .prepare('PRAGMA table_info(content_translations)')
          .all()
          .map((c) => c.name);
        const colExpr = (col, fallback) => (ctCols.includes(col) ? col : fallback);
        mainDb.exec(`
          DROP TRIGGER IF EXISTS trg_content_fts_insert;
          DROP TRIGGER IF EXISTS trg_content_fts_delete;
          DROP TRIGGER IF EXISTS trg_content_fts_update;
          CREATE TABLE content_translations_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
            lang TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 10),
            slug TEXT NOT NULL,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            summary TEXT NOT NULL DEFAULT '',
            body_html TEXT NOT NULL DEFAULT '',
            body_text TEXT NOT NULL DEFAULT '',
            seo_title TEXT NOT NULL DEFAULT '',
            seo_description TEXT NOT NULL DEFAULT '',
            focus_keyword TEXT NOT NULL DEFAULT '',
            robots_index INTEGER NOT NULL DEFAULT 1 CHECK (robots_index IN (0, 1)),
            robots_follow INTEGER NOT NULL DEFAULT 1 CHECK (robots_follow IN (0, 1)),
            robots_noimageindex INTEGER NOT NULL DEFAULT 0 CHECK (robots_noimageindex IN (0, 1)),
            canonical_url TEXT NOT NULL DEFAULT '',
            is_auto_translated INTEGER NOT NULL DEFAULT 0 CHECK (is_auto_translated IN (0, 1)),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (content_id, lang),
            UNIQUE (lang, slug)
          );
          INSERT INTO content_translations_v2 (
            id, content_id, lang, slug, title, subtitle, summary, body_html, body_text,
            seo_title, seo_description, focus_keyword, robots_index, robots_follow,
            robots_noimageindex, canonical_url, is_auto_translated, updated_at
          )
          SELECT
            id, content_id, lang, slug, title,
            COALESCE(${colExpr('subtitle', "''")}, ''),
            COALESCE(${colExpr('summary', "''")}, ''),
            COALESCE(${colExpr('body_html', "''")}, ''),
            COALESCE(${colExpr('body_text', "''")}, ''),
            COALESCE(${colExpr('seo_title', "''")}, ''),
            COALESCE(${colExpr('seo_description', "''")}, ''),
            COALESCE(${colExpr('focus_keyword', "''")}, ''),
            COALESCE(${colExpr('robots_index', '1')}, 1),
            COALESCE(${colExpr('robots_follow', '1')}, 1),
            COALESCE(${colExpr('robots_noimageindex', '0')}, 0),
            COALESCE(${colExpr('canonical_url', "''")}, ''),
            COALESCE(${colExpr('is_auto_translated', '0')}, 0),
            COALESCE(${colExpr('updated_at', "datetime('now')")}, datetime('now'))
          FROM content_translations;
          DROP TABLE content_translations;
          ALTER TABLE content_translations_v2 RENAME TO content_translations;
          CREATE INDEX IF NOT EXISTS idx_content_trans_lookup ON content_translations(lang, slug);
          CREATE VIRTUAL TABLE IF NOT EXISTS content_fts USING fts5(
            title, subtitle, summary, body_text,
            content='content_translations', content_rowid='id', tokenize='unicode61'
          );
          CREATE TRIGGER IF NOT EXISTS trg_content_fts_insert AFTER INSERT ON content_translations BEGIN
            INSERT INTO content_fts(rowid, title, subtitle, summary, body_text)
            VALUES (new.id, new.title, new.subtitle, new.summary, new.body_text);
          END;
          CREATE TRIGGER IF NOT EXISTS trg_content_fts_delete AFTER DELETE ON content_translations BEGIN
            INSERT INTO content_fts(content_fts, rowid, title, subtitle, summary, body_text)
            VALUES ('delete', old.id, old.title, old.subtitle, old.summary, old.body_text);
          END;
          CREATE TRIGGER IF NOT EXISTS trg_content_fts_update AFTER UPDATE ON content_translations BEGIN
            INSERT INTO content_fts(content_fts, rowid, title, subtitle, summary, body_text)
            VALUES ('delete', old.id, old.title, old.subtitle, old.summary, old.body_text);
            INSERT INTO content_fts(rowid, title, subtitle, summary, body_text)
            VALUES (new.id, new.title, new.subtitle, new.summary, new.body_text);
          END;
          INSERT INTO content_fts(content_fts) VALUES('rebuild');
        `);
      }

      if (needsRevLang) {
        const revCols = mainDb
          .prepare('PRAGMA table_info(revisions)')
          .all()
          .map((c) => c.name);
        const revCol = (col, fallback) => (revCols.includes(col) ? col : fallback);
        mainDb.exec(`
          CREATE TABLE revisions_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
            lang TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 10),
            title TEXT NOT NULL,
            body_html TEXT NOT NULL,
            editor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO revisions_v2 (id, content_id, lang, title, body_html, editor_id, created_at)
          SELECT id, content_id, lang, title, body_html, ${revCol('editor_id', 'NULL')}, COALESCE(${revCol('created_at', "datetime('now')")}, datetime('now')) FROM revisions;
          DROP TABLE revisions;
          ALTER TABLE revisions_v2 RENAME TO revisions;
          CREATE INDEX IF NOT EXISTS idx_revisions_lookup ON revisions(content_id, lang, created_at DESC);
        `);
      }

      if (needsMenusLang) {
        const mnCols = mainDb
          .prepare('PRAGMA table_info(menus)')
          .all()
          .map((c) => c.name);
        const mnCol = (col, fallback) => (mnCols.includes(col) ? col : fallback);
        mainDb.exec(`
          CREATE TABLE menus_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            location TEXT NOT NULL,
            lang TEXT NOT NULL CHECK (length(lang) BETWEEN 2 AND 10),
            items_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (location, lang)
          );
          INSERT INTO menus_v2 (id, location, lang, items_json, updated_at)
          SELECT id, location, lang, COALESCE(${mnCol('items_json', "'[]'")}, '[]'), COALESCE(${mnCol('updated_at', "datetime('now')")}, datetime('now')) FROM menus;
          DROP TABLE menus;
          ALTER TABLE menus_v2 RENAME TO menus;
        `);
      }

      mainDb.exec('COMMIT;');
    } catch (err) {
      try { mainDb.exec('ROLLBACK;'); } catch {}
      throw err;
    } finally {
      mainDb.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Idempotent Page Hierarchy columns on content (parent_id, menu_order, template)
  if (tableSql.content) {
    const contentCols = new Set(mainDb.prepare('PRAGMA table_info(content)').all().map((c) => c.name));
    if (!contentCols.has('parent_id')) {
      mainDb.exec('ALTER TABLE content ADD COLUMN parent_id INTEGER REFERENCES content(id) ON DELETE SET NULL;');
    }
    if (!contentCols.has('menu_order')) {
      mainDb.exec('ALTER TABLE content ADD COLUMN menu_order INTEGER NOT NULL DEFAULT 0;');
    }
    if (!contentCols.has('template')) {
      mainDb.exec("ALTER TABLE content ADD COLUMN template TEXT NOT NULL DEFAULT 'default';");
    }
    mainDb.exec('CREATE INDEX IF NOT EXISTS idx_content_parent ON content(post_type, parent_id, menu_order);');
  }

  // Idempotent Lot 4E migration: Redirects Pro (307/308, pattern matching, groups, enabled, hit_count), 404 Tracker & Reusable Sections
  const redirSqlRow = mainDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='redirects'").get();
  if (redirSqlRow) {
    const redirCols = new Set(mainDb.prepare('PRAGMA table_info(redirects)').all().map((c) => c.name));
    const redirSqlText = String(redirSqlRow.sql || '');
    const needsRedirUpgrade =
      !redirCols.has('enabled') ||
      !redirCols.has('group_name') ||
      !redirCols.has('match_type') ||
      !redirCols.has('hit_count') ||
      !/\b410\b/.test(redirSqlText) ||
      !/\b451\b/.test(redirSqlText);
    if (needsRedirUpgrade) {
      mainDb.exec('PRAGMA foreign_keys = OFF;');
      mainDb.exec('BEGIN IMMEDIATE;');
      try {
        const rCol = (c, fb) => (redirCols.has(c) ? c : fb);
        mainDb.exec(`
          CREATE TABLE redirects_v4 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            from_path TEXT NOT NULL UNIQUE,
            to_path TEXT NOT NULL DEFAULT '',
            status_code INTEGER NOT NULL DEFAULT 301 CHECK (status_code IN (301, 302, 307, 308, 410, 451)),
            group_name TEXT NOT NULL DEFAULT '',
            match_type TEXT NOT NULL DEFAULT 'exact' CHECK (match_type IN ('exact', 'pattern')),
            source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'auto')),
            enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
            hit_count INTEGER NOT NULL DEFAULT 0,
            last_hit_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO redirects_v4 (id, from_path, to_path, status_code, group_name, match_type, source_type, enabled, hit_count, last_hit_at, created_at)
          SELECT id, from_path, to_path, status_code,
                 COALESCE(${rCol('group_name', "''")}, ''),
                 COALESCE(${rCol('match_type', "'exact'")}, 'exact'),
                 COALESCE(${rCol('source_type', "'manual'")}, 'manual'),
                 COALESCE(${rCol('enabled', '1')}, 1),
                 COALESCE(${rCol('hit_count', '0')}, 0),
                 ${rCol('last_hit_at', 'NULL')},
                 COALESCE(${rCol('created_at', "datetime('now')")}, datetime('now'))
          FROM redirects;
          DROP TABLE redirects;
          ALTER TABLE redirects_v4 RENAME TO redirects;
          CREATE INDEX IF NOT EXISTS idx_redirects_lookup ON redirects(enabled, match_type, from_path);
        `);
        mainDb.exec('COMMIT;');
      } catch (err) {
        try { mainDb.exec('ROLLBACK;'); } catch {}
        throw err;
      } finally {
        mainDb.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }

  mainDb.exec(`
    CREATE TABLE IF NOT EXISTS not_found_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL UNIQUE,
      hit_count INTEGER NOT NULL DEFAULT 1,
      last_referrer TEXT NOT NULL DEFAULT '',
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_404_hits ON not_found_logs(hit_count DESC, last_seen_at DESC);
  `);

  const hadSections = mainDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sections'").get();
  if (!hadSections) {
    mainDb.exec('PRAGMA foreign_keys = OFF;');
    try {
      mainDb.exec(`
        CREATE TABLE IF NOT EXISTS sections (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          source TEXT NOT NULL DEFAULT 'custom' CHECK (source IN ('custom', 'theme')),
          tags_json TEXT NOT NULL DEFAULT '[]',
          body_html TEXT NOT NULL DEFAULT '',
          author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_sections_slug ON sections(slug);
        INSERT OR IGNORE INTO sections (slug, name, description, source, tags_json, body_html) VALUES
          ('about-author', 'About the Author', 'Brief author bio block for use at the end of posts or pages', 'theme', '["author","bio","about"]', '<div class="vp-callout"><h3>About the Author</h3><p>Editorial team member sharing engineering insights and practical guides.</p></div>'),
          ('newsletter-signup', 'Newsletter Signup', 'Call-to-action block encouraging readers to subscribe', 'theme', '["newsletter","subscribe","cta"]', '<div class="vp-cover"><h3>Stay in the Loop</h3><p>Get our best guides delivered straight to your inbox — zero spam.</p><p><a class="vp-btn" href="/en/" rel="noopener noreferrer">Explore Articles</a></p></div>');
      `);
    } finally {
      mainDb.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Idempotent Lot 4F migration: users.is_active, widget_areas, bylines, comments
  const hasUsersTbl = mainDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
  if (hasUsersTbl) {
    const uCols = new Set(mainDb.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
    if (!uCols.has('is_active')) {
      mainDb.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1));');
    }
  }

  const hadWidgetAreas = mainDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='widget_areas'").get();
  if (!hadWidgetAreas) {
    mainDb.exec(`
      CREATE TABLE IF NOT EXISTS widget_areas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        widgets_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT OR IGNORE INTO widget_areas (slug, name, description, widgets_json) VALUES
        ('footer', 'Footer', 'Widget area displayed in the site footer', '[{"id":"w_about","type":"content","title":"About","content":"<p>Powered by Vyplo Edge CMS.</p>"}]'),
        ('sidebar', 'Sidebar', 'Widget area displayed on single post pages', '[{"id":"w_search","type":"search","title":"Search"},{"id":"w_cats","type":"categories","title":"Categories"},{"id":"w_tags","type":"tags","title":"Tags"},{"id":"w_recent","type":"recent_posts","title":"Recent Posts","limit":5}]');
    `);
  }

  const hadBylines = mainDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bylines'").get();
  if (!hadBylines) {
    mainDb.exec('PRAGMA foreign_keys = OFF;');
    try {
      mainDb.exec(`
        CREATE TABLE IF NOT EXISTS bylines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          byline_type TEXT NOT NULL DEFAULT 'guest' CHECK (byline_type IN ('linked', 'guest', 'unlinked')),
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          bio TEXT NOT NULL DEFAULT '',
          website TEXT NOT NULL DEFAULT '',
          avatar_url TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_bylines_slug ON bylines(slug);
        INSERT OR IGNORE INTO bylines (slug, name, byline_type, bio) VALUES
          ('guest-contributor', 'Guest Contributor', 'guest', 'External guest writer contributing specialized articles.'),
          ('vyplo-editorial', 'Vyplo Editorial', 'unlinked', 'Official editorial team credit.');
      `);
    } finally {
      mainDb.exec('PRAGMA foreign_keys = ON;');
    }
  }

  mainDb.exec(`
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
      author_name TEXT NOT NULL,
      author_email TEXT NOT NULL DEFAULT '',
      author_url TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'spam', 'trash')),
      ip_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_comments_lookup ON comments(status, content_id, created_at DESC);
  `);

  // Idempotent Lot 4G migration: Custom Content Types & Collection Items
  mainDb.exec(`
    CREATE TABLE IF NOT EXISTS content_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      singular_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      fields_json TEXT NOT NULL DEFAULT '[]',
      public_archive INTEGER NOT NULL DEFAULT 1 CHECK (public_archive IN (0, 1)),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_content_types_slug ON content_types(slug);

    CREATE TABLE IF NOT EXISTS collection_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type_id INTEGER NOT NULL REFERENCES content_types(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('published', 'draft', 'trash')),
      data_json TEXT NOT NULL DEFAULT '{}',
      author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      published_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (type_id, slug)
    );
    CREATE INDEX IF NOT EXISTS idx_collection_items_lookup ON collection_items(type_id, status, id DESC);
  `);

  // Idempotent Lot 5B migration: Passkeys (WebAuthn), TOTP 2FA, Auth Challenges & Session Metadata
  mainDb.exec(`
    CREATE TABLE IF NOT EXISTS user_passkeys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL UNIQUE,
      public_key_spki TEXT NOT NULL,
      alg INTEGER NOT NULL DEFAULT -7,
      sign_count INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
      name TEXT NOT NULL DEFAULT 'Passkey',
      last_used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_user_passkeys_user ON user_passkeys(user_id);

    CREATE TABLE IF NOT EXISTS user_totp (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret_enc TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
      recovery_hashes_json TEXT NOT NULL DEFAULT '[]',
      last_used_step INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auth_challenges (
      id TEXT PRIMARY KEY,
      purpose TEXT NOT NULL CHECK (purpose IN ('webauthn_reg', 'webauthn_login', 'totp_pending', 'pw_reset', 'magic_login')),
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      meta_json TEXT NOT NULL DEFAULT '{}',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_auth_challenges_exp ON auth_challenges(expires_at);
    CREATE INDEX IF NOT EXISTS idx_auth_challenges_user ON auth_challenges(user_id, purpose);
  `);

  // Upgrade older 3-purpose auth_challenges table cleanly if present
  const chSqlRow = mainDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='auth_challenges'").get();
  if (chSqlRow?.sql && !chSqlRow.sql.includes('pw_reset')) {
    mainDb.exec(`
      DROP TABLE IF EXISTS auth_challenges;
      CREATE TABLE auth_challenges (
        id TEXT PRIMARY KEY,
        purpose TEXT NOT NULL CHECK (purpose IN ('webauthn_reg', 'webauthn_login', 'totp_pending', 'pw_reset', 'magic_login')),
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        meta_json TEXT NOT NULL DEFAULT '{}',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_auth_challenges_exp ON auth_challenges(expires_at);
      CREATE INDEX IF NOT EXISTS idx_auth_challenges_user ON auth_challenges(user_id, purpose);
    `);
  }

  const sessCols = mainDb.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  if (sessCols.length > 0) {
    if (!sessCols.includes('user_agent')) {
      mainDb.exec("ALTER TABLE sessions ADD COLUMN user_agent TEXT NOT NULL DEFAULT '';");
    }
    if (!sessCols.includes('ip_hash')) {
      mainDb.exec("ALTER TABLE sessions ADD COLUMN ip_hash TEXT NOT NULL DEFAULT '';");
    }
    if (!sessCols.includes('last_seen_at')) {
      mainDb.exec('ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;');
    }
  }

  const ctCols = mainDb.prepare('PRAGMA table_info(content_translations)').all().map((c) => c.name);
  if (ctCols.length > 0) {
    if (!ctCols.includes('schema_type')) {
      mainDb.exec("ALTER TABLE content_translations ADD COLUMN schema_type TEXT NOT NULL DEFAULT 'Article';");
    }
    if (!ctCols.includes('schema_data_json')) {
      mainDb.exec("ALTER TABLE content_translations ADD COLUMN schema_data_json TEXT NOT NULL DEFAULT '{}';");
    }
  }

  mainDb.exec(`
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      form_name TEXT NOT NULL DEFAULT 'contact',
      name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      page_url TEXT NOT NULL DEFAULT '',
      lang TEXT NOT NULL DEFAULT 'en',
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'archived')),
      ip_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_leads_status_created ON leads(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL DEFAULT '',
      resource_id TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at DESC);

    CREATE TABLE IF NOT EXISTS content_locks (
      content_id INTEGER PRIMARY KEY REFERENCES content(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL DEFAULT '',
      locked_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_content_locks_exp ON content_locks(expires_at);

    CREATE TABLE IF NOT EXISTS page_views_daily (
      day TEXT NOT NULL,
      path TEXT NOT NULL,
      lang TEXT NOT NULL DEFAULT 'en',
      referrer_host TEXT NOT NULL DEFAULT '',
      views INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (day, path, lang, referrer_host)
    );
    CREATE INDEX IF NOT EXISTS idx_page_views_day ON page_views_daily(day DESC);

    CREATE TABLE IF NOT EXISTS forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      fields_json TEXT NOT NULL DEFAULT '[]',
      submit_label TEXT NOT NULL DEFAULT 'Submit',
      confirmation_type TEXT NOT NULL DEFAULT 'message' CHECK (confirmation_type IN ('message', 'redirect')),
      confirmation_message TEXT NOT NULL DEFAULT 'Thank you! Your submission has been received.',
      confirmation_redirect TEXT NOT NULL DEFAULT '',
      email_rules_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_forms_slug ON forms(slug);

    CREATE TABLE IF NOT EXISTS indexnow_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      status_code INTEGER NOT NULL DEFAULT 0,
      provider TEXT NOT NULL DEFAULT 'indexnow',
      ok INTEGER NOT NULL DEFAULT 0,
      response_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_indexnow_logs_created ON indexnow_logs(created_at DESC, id DESC);
  `);

  const inLogsCols = mainDb.prepare('PRAGMA table_info(indexnow_logs)').all().map((c) => c.name);
  if (inLogsCols.length > 0 && !inLogsCols.includes('response_text')) {
    mainDb.exec("ALTER TABLE indexnow_logs ADD COLUMN response_text TEXT NOT NULL DEFAULT '';");
  }

  const contentCols = mainDb.prepare('PRAGMA table_info(content)').all().map((c) => c.name);
  if (contentCols.length > 0 && !contentCols.includes('review_status')) {
    mainDb.exec("ALTER TABLE content ADD COLUMN review_status TEXT NOT NULL DEFAULT 'none';");
  }
  if (contentCols.length > 0 && !contentCols.includes('is_pillar')) {
    mainDb.exec('ALTER TABLE content ADD COLUMN is_pillar INTEGER NOT NULL DEFAULT 0;');
  }
  if (contentCols.length > 0 && !contentCols.includes('robots_meta_json')) {
    mainDb.exec("ALTER TABLE content ADD COLUMN robots_meta_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (contentCols.length > 0 && !contentCols.includes('inline_redirect_json')) {
    mainDb.exec("ALTER TABLE content ADD COLUMN inline_redirect_json TEXT NOT NULL DEFAULT '{}';");
  }
  if (contentCols.length > 0 && !contentCols.includes('static_overrides_json')) {
    mainDb.exec("ALTER TABLE content ADD COLUMN static_overrides_json TEXT NOT NULL DEFAULT '{}';");
  }

  const mediaCols = mainDb.prepare('PRAGMA table_info(media)').all().map((c) => c.name);
  if (mediaCols.length > 0 && !mediaCols.includes('focal_x')) {
    mainDb.exec('ALTER TABLE media ADD COLUMN focal_x REAL NOT NULL DEFAULT 50;');
  }
  if (mediaCols.length > 0 && !mediaCols.includes('focal_y')) {
    mainDb.exec('ALTER TABLE media ADD COLUMN focal_y REAL NOT NULL DEFAULT 50;');
  }
  if (mediaCols.length > 0 && !mediaCols.includes('folder')) {
    mainDb.exec("ALTER TABLE media ADD COLUMN folder TEXT NOT NULL DEFAULT '';");
  }

  const userCols = mainDb.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (userCols.length > 0 && !userCols.includes('bio')) {
    mainDb.exec("ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';");
  }
  if (userCols.length > 0 && !userCols.includes('website')) {
    mainDb.exec("ALTER TABLE users ADD COLUMN website TEXT NOT NULL DEFAULT '';");
  }
  if (userCols.length > 0 && !userCols.includes('location')) {
    mainDb.exec("ALTER TABLE users ADD COLUMN location TEXT NOT NULL DEFAULT '';");
  }

  const leadCols = mainDb.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
  if (leadCols.length > 0 && !leadCols.includes('payload_json')) {
    mainDb.exec("ALTER TABLE leads ADD COLUMN payload_json TEXT NOT NULL DEFAULT '{}';");
  }
}

export function createNodeContext(rootDir = process.cwd()) {
  const hasShellSiteUrl = Boolean(process.env.SITE_URL);
  if (path.resolve(process.cwd()) !== path.resolve(rootDir)) {
    loadDotEnv(process.cwd());
  }
  loadDotEnv(rootDir);
  const dataDir = process.env.VYPLO_DATA_DIR
    ? path.resolve(process.env.VYPLO_DATA_DIR)
    : path.join(rootDir, '.local-data');
  fsSync.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const DatabaseSync = getDatabaseSync();
  const mainDb = new DatabaseSync(path.join(dataDir, 'main.sqlite'));
  mainDb.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const hasSettings = mainDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'").get();
  if (!hasSettings) {
    const migrationPath = path.join(rootDir, 'migrations', '0001_core.sql');
    if (fsSync.existsSync(migrationPath)) {
      mainDb.exec(fsSync.readFileSync(migrationPath, 'utf8'));
    }
  }
  migrateNodeDatabase(mainDb);
  const storageDir = process.env.VYPLO_STORAGE_DIR
    ? path.resolve(process.env.VYPLO_STORAGE_DIR)
    : path.join(rootDir, 'storage');
  const rawStaticDir = String(process.env.VYPLO_STATIC_DIR || '').trim();
  const staticHostDir = rawStaticDir ? path.resolve(process.cwd(), rawStaticDir) : '';
  const sessionSecret = getOrCreateNodeSecret(dataDir);
  const derivedIpSalt = crypto.createHash('sha256').update(`vyplo:ip-salt:v2:${sessionSecret}`).digest('hex').slice(0, 32);
  const resolvedSiteUrl = hasShellSiteUrl
    ? process.env.SITE_URL
    : process.env.VYPLO_URL || process.env.SITE_URL || `http://localhost:${process.env.VYPLO_PORT || process.env.PORT || 8787}`;
  return {
    platform: 'node',
    env: process.env,
    executionCtx: null,
    db: wrapSqlite(mainDb),
    storage: wrapLocalStorage(storageDir),
    staticHostDir,
    staticFiles: null,
    ai: null,
    assets: null,
    publicDir: path.join(rootDir, 'public'),
    siteUrl: String(resolvedSiteUrl).replace(/\/+$/, ''),
    secrets: {
      sessionSecret,
      turnstileSecret: process.env.TURNSTILE_SECRET || '',
      turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || '',
      geminiApiKey: process.env.GEMINI_API_KEY || '',
      openaiApiKey: process.env.OPENAI_API_KEY || '',
      anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
      ipSalt: process.env.IP_SALT || derivedIpSalt,
    },
  };
}
