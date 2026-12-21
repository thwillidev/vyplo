/**
 * PlugoSPEED Edge Performance, WebP/AVIF Optimization & Cloud Connector (Lot 6A + Lot 8F)
 * Connects Vyplo sites to an external PlugoSPEED API server via a license key
 * for automatic WebP/AVIF image compression, cache purging, license validation,
 * sitemap preloading, PageSpeed telemetry, and optional Delay JS script injection.
 */

import { decryptSecret, encryptSecret } from './auth-security.js';
import { assertSafeExternalUrl, safeFetchExternal } from './security.js';
import { getSetting, setSetting } from './site-config.js';

export const DEFAULT_PLUGO_SPEED_DELAY_SCRIPT_URL = 'https://cdn.plugopress.com/plugospeed-client.min.js';

const PLUGO_SPEED_CLIENT_HEADER = 'vyplo/1.0';
const VALID_TARGET_FORMATS = new Set(['webp', 'avif']);
const AVIF_BRANDS = new Set(['avif', 'avis', 'mif1']);

const DEFAULT_PLUGO_SPEED = {
  enabled: false,
  api_url: '',
  license_key_enc: '',
  webp_on_upload: true,
  purge_on_publish: true,
  target_format: 'webp',
  delay_js_enabled: false,
  delay_script_url: DEFAULT_PLUGO_SPEED_DELAY_SCRIPT_URL,
  last_validated_at: '',
  last_plan: '',
  last_status: '',
};

function sanitizeHeaderValue(value, maxLen = 256) {
  return String(value || '')
    .replace(/[\r\n\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function normalizeTargetFormat(raw) {
  const f = String(raw || '').toLowerCase().trim();
  return VALID_TARGET_FORMATS.has(f) ? f : 'webp';
}

function clampFocalCoord(val, fallback = 50) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(100, n)));
}

function isValidWebpMagic(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return (
    u8.length >= 12 &&
    u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 &&
    u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50
  );
}

function isValidAvifMagic(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length < 16) return false;
  // ISO BMFF 'ftyp' box at bytes 4..7
  if (u8[4] !== 0x66 || u8[5] !== 0x74 || u8[6] !== 0x79 || u8[7] !== 0x70) return false;
  const boxSize = ((u8[0] << 24) >>> 0) + (u8[1] << 16) + (u8[2] << 8) + u8[3];
  if (boxSize < 16 || boxSize > u8.length) return false;
  const majorBrand = String.fromCharCode(u8[8], u8[9], u8[10], u8[11]).toLowerCase();
  if (AVIF_BRANDS.has(majorBrand)) return true;
  // Inspect compatible brands starting at offset 16 (4 bytes each)
  const limit = Math.min(boxSize, u8.length, 64);
  for (let offset = 16; offset + 4 <= limit; offset += 4) {
    const compat = String.fromCharCode(u8[offset], u8[offset + 1], u8[offset + 2], u8[offset + 3]).toLowerCase();
    if (AVIF_BRANDS.has(compat)) return true;
  }
  return false;
}

function swapFileExt(fileName, ext) {
  const clean = String(fileName || 'image').replace(/\.[a-zA-Z0-9]+$/, '');
  return `${clean || 'image'}.${ext}`;
}

function buildPlugoSpeedHeaders(ctx, cfg, extra = {}) {
  return {
    Authorization: `Bearer ${cfg.license_key}`,
    'X-PlugoSPEED-Site': sanitizeHeaderValue(ctx?.siteUrl || '', 256),
    'X-PlugoSPEED-Client': PLUGO_SPEED_CLIENT_HEADER,
    ...extra,
  };
}

function parseJsonBytes(bytes) {
  if (!bytes || !bytes.byteLength) return null;
  try {
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function parseOptionalScore(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export async function getPlugoSpeedConfig(ctx) {
  const raw = await getSetting(ctx, 'plugo_speed_config');
  const cfg = raw && typeof raw === 'object' ? { ...DEFAULT_PLUGO_SPEED, ...raw } : { ...DEFAULT_PLUGO_SPEED };
  const secret = ctx?.secrets?.sessionSecret || '';
  const licenseKey = cfg.license_key_enc && secret
    ? (await decryptSecret(cfg.license_key_enc, secret, { purpose: 'plugo-speed', aad: 'setting:plugo_speed:license_key' })) || ''
    : '';
  return {
    enabled: Boolean(cfg.enabled),
    api_url: String(cfg.api_url || ''),
    license_key: licenseKey,
    has_license_key: Boolean(licenseKey),
    webp_on_upload: cfg.webp_on_upload !== false,
    purge_on_publish: cfg.purge_on_publish !== false,
    target_format: normalizeTargetFormat(cfg.target_format),
    delay_js_enabled: Boolean(cfg.delay_js_enabled),
    delay_script_url: String(cfg.delay_script_url || DEFAULT_PLUGO_SPEED_DELAY_SCRIPT_URL),
    last_validated_at: String(cfg.last_validated_at || ''),
    last_plan: String(cfg.last_plan || ''),
    last_status: String(cfg.last_status || ''),
  };
}

export function getPlugoSpeedSafeView(cfg) {
  return {
    enabled: Boolean(cfg?.enabled),
    api_url: String(cfg?.api_url || ''),
    has_license_key: Boolean(cfg?.has_license_key),
    webp_on_upload: cfg?.webp_on_upload !== false,
    purge_on_publish: cfg?.purge_on_publish !== false,
    target_format: normalizeTargetFormat(cfg?.target_format),
    delay_js_enabled: Boolean(cfg?.delay_js_enabled),
    delay_script_url: String(cfg?.delay_script_url || DEFAULT_PLUGO_SPEED_DELAY_SCRIPT_URL),
    last_validated_at: String(cfg?.last_validated_at || ''),
    last_plan: String(cfg?.last_plan || ''),
    last_status: String(cfg?.last_status || ''),
  };
}

export async function savePlugoSpeedConfig(ctx, input = {}) {
  const existing = await getSetting(ctx, 'plugo_speed_config');
  const enabled = Boolean(input.enabled);
  const rawUrl = String(input.api_url || '').trim().replace(/\/+$/, '');
  let cleanApiUrl = '';
  if (rawUrl) {
    const parsed = assertSafeExternalUrl(rawUrl, { requireHttps: true });
    if (parsed.search || parsed.hash) throw new Error('PlugoSPEED API URL must not contain query or fragment');
    cleanApiUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } else if (enabled) {
    throw new Error('PlugoSPEED API URL is required when enabled');
  }

  let licenseKeyEnc = existing?.license_key_enc || '';
  const newKey = String(input.license_key || '').trim();
  const keyChanged = Boolean(input.clear_license_key || newKey);
  if (input.clear_license_key) {
    licenseKeyEnc = '';
  } else if (newKey) {
    if (/[\u0000-\u001f\u007f]/.test(newKey) || newKey.length > 256) {
      throw new Error('Invalid PlugoSPEED license key');
    }
    licenseKeyEnc = await encryptSecret(newKey, ctx.secrets.sessionSecret, { purpose: 'plugo-speed', aad: 'setting:plugo_speed:license_key' });
  }

  const targetFormat = input.target_format !== undefined
    ? normalizeTargetFormat(input.target_format)
    : normalizeTargetFormat(existing?.target_format);

  const delayJsEnabled = input.delay_js_enabled !== undefined
    ? Boolean(input.delay_js_enabled)
    : Boolean(existing?.delay_js_enabled);

  let cleanDelayScriptUrl = String(existing?.delay_script_url || DEFAULT_PLUGO_SPEED_DELAY_SCRIPT_URL);
  if (input.delay_script_url !== undefined) {
    const rawDelayUrl = String(input.delay_script_url || '').trim();
    if (!rawDelayUrl) {
      cleanDelayScriptUrl = DEFAULT_PLUGO_SPEED_DELAY_SCRIPT_URL;
    } else {
      if (rawDelayUrl.length > 300) {
        throw new Error('PlugoSPEED Delay JS script URL exceeds 300 characters');
      }
      const parsedDelay = assertSafeExternalUrl(rawDelayUrl, { requireHttps: true });
      if (parsedDelay.hash) {
        throw new Error('PlugoSPEED Delay JS script URL must not contain a URL fragment');
      }
      cleanDelayScriptUrl = parsedDelay.toString();
    }
  }

  const endpointChanged = cleanApiUrl !== String(existing?.api_url || '');
  const resetTelemetry = endpointChanged || keyChanged;

  const next = {
    enabled,
    api_url: cleanApiUrl,
    license_key_enc: licenseKeyEnc,
    webp_on_upload: Boolean(input.webp_on_upload),
    purge_on_publish: Boolean(input.purge_on_publish),
    target_format: targetFormat,
    delay_js_enabled: delayJsEnabled,
    delay_script_url: cleanDelayScriptUrl,
    last_validated_at: resetTelemetry ? '' : String(existing?.last_validated_at || ''),
    last_plan: resetTelemetry ? '' : String(existing?.last_plan || ''),
    last_status: resetTelemetry ? '' : String(existing?.last_status || ''),
  };
  await setSetting(ctx, 'plugo_speed_config', next);
  return next;
}

export async function optimizeImageWithPlugoSpeed(ctx, { bytes, fileName, mimeType, focalX = 50, focalY = 50 }) {
  const fallback = { optimized: false, bytes, mimeType, fileName };
  const m = String(mimeType || '').toLowerCase().split(';')[0].trim();
  if (!['image/jpeg', 'image/png', 'image/bmp', 'image/tiff'].includes(m)) {
    return fallback;
  }
  try {
    const cfg = await getPlugoSpeedConfig(ctx);
    if (!cfg.enabled || !cfg.webp_on_upload || !cfg.api_url || !cfg.license_key) {
      return fallback;
    }
    const safeHeaderName = String(fileName || 'image').replace(/[\r\n\u0000-\u001f\u007f]/g, '_').slice(0, 120);
    const targetFormat = normalizeTargetFormat(cfg.target_format);
    const fx = clampFocalCoord(focalX, 50);
    const fy = clampFocalCoord(focalY, 50);

    const { response: res, bytes: outBytes } = await safeFetchExternal(`${cfg.api_url}/v1/optimize`, {
      method: 'POST',
      headers: buildPlugoSpeedHeaders(ctx, cfg, {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': safeHeaderName,
        'X-Target-Format': targetFormat,
        'X-Focal-Point': `${fx},${fy}`,
      }),
      body: bytes,
      maxRedirects: 0,
      timeoutMs: 8000,
      maxBytes: 25 * 1024 * 1024,
      readBody: true,
      requireHttps: true,
    });
    if (!res.ok) return fallback;
    const outMime = (res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    if (!outBytes || outBytes.byteLength === 0 || outBytes.byteLength > 25 * 1024 * 1024) {
      return fallback;
    }
    if (outMime === 'image/avif' && isValidAvifMagic(outBytes)) {
      return {
        optimized: true,
        bytes: outBytes.buffer.slice(outBytes.byteOffset, outBytes.byteOffset + outBytes.byteLength),
        mimeType: 'image/avif',
        fileName: swapFileExt(fileName, 'avif'),
      };
    }
    if (outMime === 'image/webp' && isValidWebpMagic(outBytes)) {
      return {
        optimized: true,
        bytes: outBytes.buffer.slice(outBytes.byteOffset, outBytes.byteOffset + outBytes.byteLength),
        mimeType: 'image/webp',
        fileName: swapFileExt(fileName, 'webp'),
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export async function purgePlugoSpeedCache(ctx, urls = []) {
  try {
    const cfg = await getPlugoSpeedConfig(ctx);
    if (!cfg.enabled || !cfg.purge_on_publish || !cfg.api_url || !cfg.license_key) return false;
    const { response: res } = await safeFetchExternal(`${cfg.api_url}/v1/purge`, {
      method: 'POST',
      headers: buildPlugoSpeedHeaders(ctx, cfg, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ site_url: ctx?.siteUrl || '', urls: Array.isArray(urls) ? urls.slice(0, 50) : [] }),
      maxRedirects: 0,
      timeoutMs: 4000,
      maxBytes: 64 * 1024,
      readBody: false,
      requireHttps: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function validatePlugoSpeedLicense(ctx) {
  try {
    const cfg = await getPlugoSpeedConfig(ctx);
    if (!cfg.api_url || !cfg.license_key) {
      return {
        ok: false,
        brand: 'PlugoSPEED',
        status: 'unconfigured',
        plan: '',
        features: [],
        quota: null,
        error: 'PlugoSPEED API URL and license key are required',
      };
    }

    const { response: res, bytes } = await safeFetchExternal(`${cfg.api_url}/v1/cloud/validate`, {
      method: 'POST',
      headers: buildPlugoSpeedHeaders(ctx, cfg, {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({
        site_url: ctx?.siteUrl || '',
        platform: 'vyplo',
      }),
      maxRedirects: 0,
      timeoutMs: 6000,
      maxBytes: 128 * 1024,
      readBody: true,
      requireHttps: true,
    });

    const data = parseJsonBytes(bytes);
    const features = Array.isArray(data?.features) ? data.features.map((f) => String(f)).slice(0, 32) : [];
    const quota = data?.quota && typeof data.quota === 'object' && !Array.isArray(data.quota) ? data.quota : null;

    if (!res.ok || data?.valid === false || data?.ok === false) {
      return {
        ok: false,
        brand: 'PlugoSPEED',
        status: String(data?.status || `http_${res.status}`),
        plan: String(data?.plan || ''),
        features,
        quota,
        error: String(data?.error || data?.message || `PlugoSPEED license validation failed (HTTP ${res.status})`),
      };
    }

    const status = String(data?.status || 'active').slice(0, 64);
    const plan = String(data?.plan || data?.tier || 'pro').slice(0, 64);
    const validatedAt = new Date().toISOString();

    try {
      const existing = await getSetting(ctx, 'plugo_speed_config');
      if (existing && typeof existing === 'object') {
        await setSetting(ctx, 'plugo_speed_config', {
          ...DEFAULT_PLUGO_SPEED,
          ...existing,
          last_validated_at: validatedAt,
          last_plan: plan,
          last_status: status,
        });
      }
    } catch {
      // Non-fatal telemetry cache write failure
    }

    return {
      ok: true,
      brand: 'PlugoSPEED',
      status,
      plan,
      features,
      quota,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      brand: 'PlugoSPEED',
      status: 'error',
      plan: '',
      features: [],
      quota: null,
      error: err?.message || 'PlugoSPEED license validation request failed',
    };
  }
}

export async function preloadPlugoSpeedSitemap(ctx, sitemapUrl = '') {
  try {
    const cfg = await getPlugoSpeedConfig(ctx);
    if (!cfg.api_url || !cfg.license_key) {
      return {
        ok: false,
        job_id: '',
        queued_urls: 0,
        status: 'unconfigured',
        error: 'PlugoSPEED API URL and license key are required',
      };
    }

    const siteBase = String(ctx?.siteUrl || '').replace(/\/+$/, '');
    const rawSitemap = String(sitemapUrl || '').trim() || (siteBase ? `${siteBase}/sitemap.xml` : '');
    let cleanSitemapUrl = rawSitemap;
    try {
      const parsedSitemap = new URL(rawSitemap);
      if (parsedSitemap.protocol !== 'https:' && parsedSitemap.protocol !== 'http:') {
        throw new Error('Sitemap URL must use http:// or https://');
      }
      cleanSitemapUrl = parsedSitemap.toString();
    } catch {
      return {
        ok: false,
        job_id: '',
        queued_urls: 0,
        status: 'invalid_sitemap',
        error: 'Invalid sitemap URL for PlugoSPEED preload',
      };
    }

    const { response: res, bytes } = await safeFetchExternal(`${cfg.api_url}/v1/preload`, {
      method: 'POST',
      headers: buildPlugoSpeedHeaders(ctx, cfg, {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({
        site_url: ctx?.siteUrl || '',
        sitemap_url: cleanSitemapUrl,
      }),
      maxRedirects: 0,
      timeoutMs: 8000,
      maxBytes: 128 * 1024,
      readBody: true,
      requireHttps: true,
    });

    const data = parseJsonBytes(bytes);
    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        job_id: String(data?.job_id || ''),
        queued_urls: 0,
        status: String(data?.status || `http_${res.status}`),
        error: String(data?.error || data?.message || `PlugoSPEED sitemap preload failed (HTTP ${res.status})`),
      };
    }

    const rawQueued = Number(data?.queued_urls ?? data?.urls_queued ?? data?.count ?? 0);
    return {
      ok: true,
      job_id: String(data?.job_id || data?.id || ''),
      queued_urls: Number.isFinite(rawQueued) && rawQueued >= 0 ? Math.floor(rawQueued) : 0,
      status: String(data?.status || 'queued'),
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      job_id: '',
      queued_urls: 0,
      status: 'error',
      error: err?.message || 'PlugoSPEED sitemap preload request failed',
    };
  }
}

export async function fetchPlugoSpeedScore(ctx, strategy = 'mobile') {
  try {
    const cfg = await getPlugoSpeedConfig(ctx);
    if (!cfg.api_url || !cfg.license_key) {
      return {
        ok: false,
        mobile_score: null,
        desktop_score: null,
        metrics: null,
        history: [],
        error: 'PlugoSPEED API URL and license key are required',
      };
    }

    const strat = String(strategy || '').toLowerCase().trim() === 'desktop' ? 'desktop' : 'mobile';
    const qs = new URLSearchParams({
      site_url: ctx?.siteUrl || '',
      strategy: strat,
    });

    const { response: res, bytes } = await safeFetchExternal(`${cfg.api_url}/v1/pagespeed/score?${qs.toString()}`, {
      method: 'GET',
      headers: buildPlugoSpeedHeaders(ctx, cfg, {
        Accept: 'application/json',
      }),
      maxRedirects: 0,
      timeoutMs: 8000,
      maxBytes: 256 * 1024,
      readBody: true,
      requireHttps: true,
    });

    const data = parseJsonBytes(bytes);
    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        mobile_score: null,
        desktop_score: null,
        metrics: null,
        history: [],
        error: String(data?.error || data?.message || `PlugoSPEED PageSpeed score fetch failed (HTTP ${res.status})`),
      };
    }

    const mobileScore = parseOptionalScore(data?.mobile_score ?? (strat === 'mobile' ? data?.score : null));
    const desktopScore = parseOptionalScore(data?.desktop_score ?? (strat === 'desktop' ? data?.score : null));
    const metrics = data?.metrics && typeof data.metrics === 'object' && !Array.isArray(data.metrics)
      ? data.metrics
      : null;
    const history = Array.isArray(data?.history) ? data.history.slice(0, 90) : [];

    return {
      ok: true,
      mobile_score: mobileScore,
      desktop_score: desktopScore,
      metrics,
      history,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      mobile_score: null,
      desktop_score: null,
      metrics: null,
      history: [],
      error: err?.message || 'PlugoSPEED PageSpeed score request failed',
    };
  }
}
