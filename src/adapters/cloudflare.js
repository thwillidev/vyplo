/**
 * Cloudflare Platform Adapter
 * Wraps D1, R2, Workers AI, and Assets behind a portable context interface.
 */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256HexSync(input) {
  const bytes = new TextEncoder().encode(String(input ?? ''));
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h7] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (h7 + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h7 = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + h7) >>> 0;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('');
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

function wrapD1(d1) {
  if (!d1) return null;
  return {
    async all(sql, params = []) {
      const safe = validateBindParams(params);
      const res = await d1.prepare(sql).bind(...safe).all();
      return res.results || [];
    },
    async first(sql, params = []) {
      const safe = validateBindParams(params);
      const row = await d1.prepare(sql).bind(...safe).first();
      return row ?? null;
    },
    async run(sql, params = []) {
      const safe = validateBindParams(params);
      const res = await d1.prepare(sql).bind(...safe).run();
      return {
        success: Boolean(res?.success ?? true),
        changes: Number(res?.meta?.changes ?? 0),
        lastRowId: res?.meta?.last_row_id != null ? Number(res.meta.last_row_id) : null,
      };
    },
    async batch(statements) {
      if (!Array.isArray(statements)) {
        throw new TypeError('SQL batch statements must be an array');
      }
      if (statements.length === 0) return [];
      const prepared = statements.map((stmt, idx) => {
        if (!stmt || typeof stmt.sql !== 'string') {
          throw new TypeError(`Invalid SQL batch statement at index ${idx}`);
        }
        return d1.prepare(stmt.sql).bind(...validateBindParams(stmt.params ?? []));
      });
      const rawResults = await d1.batch(prepared);
      return (Array.isArray(rawResults) ? rawResults : []).map((r) => ({
        success: Boolean(r?.success ?? true),
        changes: Number(r?.meta?.changes ?? 0),
        lastRowId: r?.meta?.last_row_id != null ? Number(r.meta.last_row_id) : null,
      }));
    },
  };
}

function wrapR2(bucket) {
  if (!bucket) return null;
  return {
    async put(key, body, options = {}) {
      const putOpts = {};
      if (options.httpMetadata && typeof options.httpMetadata === 'object') {
        putOpts.httpMetadata = { ...options.httpMetadata };
      }
      if (options.contentType) {
        putOpts.httpMetadata = { ...(putOpts.httpMetadata || {}), contentType: options.contentType };
      }
      if (options.customMetadata && typeof options.customMetadata === 'object') {
        putOpts.customMetadata = options.customMetadata;
      }
      return await bucket.put(key, body, Object.keys(putOpts).length ? putOpts : undefined);
    },
    async get(key, options = {}) {
      const obj = await bucket.get(key, options.range ? { range: options.range } : undefined);
      if (!obj) return null;
      return {
        body: obj.body,
        size: obj.size,
        etag: obj.httpEtag,
        contentType: obj.httpMetadata?.contentType || 'application/octet-stream',
        range: obj.range || null,
      };
    },
    async head(key) {
      const obj = await bucket.head(key);
      if (!obj) return null;
      return {
        size: obj.size,
        etag: obj.httpEtag,
        contentType: obj.httpMetadata?.contentType || 'application/octet-stream',
      };
    },
    async list(options = {}) {
      if (typeof bucket.list !== 'function') return [];
      const items = [];
      const maxItems =
        Number.isFinite(Number(options.limit)) && Number(options.limit) > 0
          ? Math.floor(Number(options.limit))
          : 10000;
      const prefix = typeof options.prefix === 'string' && options.prefix ? options.prefix : undefined;
      let cursor = typeof options.cursor === 'string' && options.cursor ? options.cursor : undefined;
      let pages = 0;
      while (pages < 20 && items.length < maxItems) {
        pages += 1;
        const pageLimit = Math.min(1000, maxItems - items.length);
        const listOpts = { limit: pageLimit };
        if (prefix) listOpts.prefix = prefix;
        if (cursor) listOpts.cursor = cursor;
        const res = await bucket.list(listOpts);
        for (const obj of res?.objects || []) {
          items.push({
            key: obj.key,
            size: obj.size,
            etag: obj.httpEtag,
            uploaded: obj.uploaded || null,
          });
        }
        if (!res?.truncated || !res?.cursor) break;
        cursor = res.cursor;
      }
      return items;
    },
    async delete(key) {
      await bucket.delete(key);
    },
  };
}

let ephemeralIsolateSecret = null;
function getIsolateFallbackSecret() {
  if (!ephemeralIsolateSecret) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    ephemeralIsolateSecret = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return ephemeralIsolateSecret;
}

function normalizeConfiguredSiteUrl(raw) {
  const trimmed = raw ? String(raw).trim().replace(/\/+$/, '') : '';
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {}
  console.warn('[Vyplo Config] Ignoring invalid SITE_URL env var (must be a valid http:// or https:// URL); falling back to request origin.');
  return '';
}

export function createCloudflareContext(env, executionCtx) {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const configuredSecret = safeEnv.SESSION_SECRET ? String(safeEnv.SESSION_SECRET).trim() : '';
  const isEphemeral = configuredSecret.length < 16;
  const rawDemo = String(safeEnv.DEMO_MODE ?? '').trim().toLowerCase();
  const isDemo = rawDemo === '1' || rawDemo === 'true';
  if (isEphemeral) {
    const msg =
      '[Vyplo CRITICAL Security] SESSION_SECRET is missing or shorter than 16 characters; falling back to an ephemeral per-isolate secret. Sessions, API tokens, and encrypted secrets WILL NOT persist across isolates! Run `wrangler secret put SESSION_SECRET` with >= 32 random characters.';
    if (isDemo) console.warn(msg);
    else console.error(msg);
  } else if (configuredSecret.length < 32) {
    console.warn('[Vyplo Security] SESSION_SECRET is shorter than 32 characters; recommend >= 32 characters for production Workers.');
  }
  const sessionSecret = !isEphemeral ? configuredSecret : getIsolateFallbackSecret();
  const derivedIpSalt = sha256HexSync(`vyplo:ip-salt:v2:${sessionSecret}`).slice(0, 32);
  const configuredIpSalt = safeEnv.IP_SALT ? String(safeEnv.IP_SALT).trim() : '';
  return {
    platform: 'cloudflare',
    env: safeEnv,
    executionCtx,
    waitUntil: (promise) => {
      if (executionCtx && typeof executionCtx.waitUntil === 'function') {
        executionCtx.waitUntil(promise);
      }
    },
    isEphemeralSecret: isEphemeral,
    db: wrapD1(safeEnv.DB),
    storage: wrapR2(safeEnv.MEDIA_BUCKET),
    ai: safeEnv.AI || null,
    assets: safeEnv.ASSETS || null,
    siteUrl: normalizeConfiguredSiteUrl(safeEnv.SITE_URL),
    secrets: {
      sessionSecret,
      isEphemeral,
      turnstileSecret: safeEnv.TURNSTILE_SECRET || '',
      turnstileSiteKey: safeEnv.TURNSTILE_SITE_KEY || '',
      geminiApiKey: safeEnv.GEMINI_API_KEY || '',
      openaiApiKey: safeEnv.OPENAI_API_KEY || '',
      anthropicApiKey: safeEnv.ANTHROPIC_API_KEY || '',
      ipSalt: configuredIpSalt || derivedIpSalt,
    },
  };
}
