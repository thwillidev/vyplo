/**
 * Vyplo Lot 9A — Zero-SEO-Loss Multi-CMS Importers (Zero Runtime Dependencies)
 * Supports:
 * - Markdown / MDX + YAML Frontmatter (TinaCMS, Keystatic, Astro, Hugo, Jekyll, Notion)
 * - Ghost JSON Exports (tags, posts_meta, canonical, OG, Lexical/HTML, JSON-LD)
 * - Sanity NDJSON Exports (Portable Text, imageAssets, categories/tags, SEO, JSON-LD)
 * - Universal Smart JSON / NDJSON / CSV Importer (Payload Lexical/Slate, Strapi, Directus,
 *   Contentful Rich Text, Cloudflare EmDash, Substack CSV, Postgres/Supabase)
 *
 * Security & Performance Guarantees:
 * - Strict O(n) linear-time parsing (ReDoS-proof)
 * - Strict whitelist HTML sanitization via sanitizeHtml()
 * - Custom JSON-LD validated & escaped via normalizeSchemaPayload()
 * - Prototype-pollution defense on all parsed records & field paths
 * - SSRF-hardened raster-only media downloads via safeFetchExternal() + sniffSafeMedia()
 * - Safe 301 migration redirects validated via validateRedirectRule()
 * - 100% platform-portable (ctx.db, ctx.storage only — zero Cloudflare bindings)
 */

import { escapeHtml, safeFetchExternal, sanitizeHtml, sniffSafeMedia, stripHtmlToText } from './security.js';
import { cleanImportedSchemaNode, normalizeSchemaPayload, VALID_SCHEMA_TYPES } from './schema.js';
import { validateRedirectRule } from './redirects.js';
import { slugify } from './translator.js';
import { ADMIN_LANGS } from './admin-i18n.js';

export const MAX_IMPORT_TEXT_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ITEMS = 500;
const MAX_NDJSON_LINES = 20000;
const MAX_AST_DEPTH = 32;
const MAX_AST_NODES = 10000;
const MAX_MEDIA_DOWNLOADS = 40;
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RESERVED_LANG_SLUGS = new Set(['search', 'category', 'c', 'tag', 'tags', 'feed', 'rss']);
const CTRL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const CTRL_CHARS_GLOBAL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

// ============================================================================
// Core Sanitization, URL, Path, JSON-LD & Prototype-Pollution Helpers
// ============================================================================

function randomShortHex() {
  const arr = new Uint8Array(4);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function byteLengthOf(str) {
  return new TextEncoder().encode(String(str || '')).byteLength;
}

function cleanText(val, max = 500) {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') return '';
  return String(val).replace(CTRL_CHARS_GLOBAL_RE, ' ').trim().slice(0, max);
}

function normalizeImportedTimestamp(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : NaN;
    if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
    return null;
  }
  const s = cleanText(raw, 64);
  if (!s || s.startsWith('0000-00-00') || /^0{4}/.test(s)) return null;
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    const ms = s.length >= 13 ? n : n * 1000;
    if (Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const hh = Number(m[4] || '0');
    const mm = Number(m[5] || '0');
    const ss = Number(m[6] || '0');
    const dt = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
    if (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === mo - 1 &&
      dt.getUTCDate() === d &&
      hh <= 23 &&
      mm <= 59 &&
      ss <= 59
    ) {
      if (!m[4]) return `${m[1]}-${m[2]}-${m[3]}`;
      return dt.toISOString().replace('T', ' ').slice(0, 19);
    }
    return null;
  }
  const parsedMs = Date.parse(s);
  if (Number.isFinite(parsedMs) && parsedMs > 0) {
    return new Date(parsedMs).toISOString().replace('T', ' ').slice(0, 19);
  }
  return null;
}

function detectScriptSlugLang(str, defaultLang = 'en') {
  const s = String(str || '');
  if (/[\u0600-\u06FF]/.test(s)) return 'ar';
  if (/[\u3040-\u30FF]/.test(s)) return 'ja';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh';
  return defaultLang;
}

function cleanStaticArticleImageUrl(rawUrl) {
  const remote = cleanSafeMediaUrl(rawUrl);
  if (remote) return remote;
  const rel = cleanSafeHref(rawUrl);
  return rel && rel.startsWith('/') ? rel : '';
}

function isTrueBool(val) {
  if (val === true || val === 1) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

function isFalseBool(val) {
  if (val === false || val === 0) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'false' || s === '0' || s === 'no';
  }
  return false;
}

function cleanSafeHref(url) {
  const s = String(url || '').trim();
  if (!s || s.length > 2000 || CTRL_CHARS_RE.test(s) || /[\s\\]/.test(s)) return '';
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) {
    return s;
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
        return s;
      }
    } catch {
      return '';
    }
  }
  return '';
}

function cleanSafeMediaUrl(url) {
  let s = String(url || '').trim();
  if (!s || s.length > 2000 || CTRL_CHARS_RE.test(s)) return '';
  // Contentful often emits protocol-relative CDN URLs like //images.ctfassets.net/...
  if (s.startsWith('//') && /^\/\/[a-zA-Z0-9.-]+\//.test(s)) {
    s = `https:${s}`;
  }
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
      return u.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function cleanCanonicalUrl(url) {
  const s = String(url || '').trim();
  if (!s || s.length > 500 || CTRL_CHARS_RE.test(s)) return '';
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) {
    return s;
  }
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

function normalizeOldPath(raw) {
  let s = String(raw || '').trim();
  if (!s || s.length > 1000 || CTRL_CHARS_RE.test(s) || s.includes('\\')) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      s = u.pathname || '';
    } catch {
      return '';
    }
  }
  s = s.split('?')[0].split('#')[0].trim();
  if (!s) return '';
  try {
    s = decodeURIComponent(s);
  } catch {
    // Keep original if percent-encoding is malformed
  }
  if (!s || CTRL_CHARS_RE.test(s) || s.includes('\\')) return '';
  if (!s.startsWith('/')) s = `/${s}`;
  if (s.startsWith('//')) return '';
  s = s.replace(/\/{2,}/g, '/');
  if (s.length > 1 && s.endsWith('/')) s = s.replace(/\/+$/, '');
  if (!s || s === '/' || s.length > 260) return '';
  return s;
}

function stripForbiddenKeysDeep(val, depth = 0) {
  if (depth > MAX_AST_DEPTH) return undefined;
  if (val === null || val === undefined) return val;
  if (typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    const out = [];
    for (let i = 0; i < Math.min(val.length, 2000); i++) {
      const v = stripForbiddenKeysDeep(val[i], depth + 1);
      if (v !== undefined) out.push(v);
    }
    return out;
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
    const parsed = JSON.parse(String(raw || ''));
    return stripForbiddenKeysDeep(parsed, 0);
  } catch {
    return null;
  }
}

function safeGetPath(obj, dotPath) {
  if (!obj || typeof obj !== 'object' || !dotPath) return undefined;
  const parts = String(dotPath).split('.').filter(Boolean);
  if (!parts.length || parts.length > 6) return undefined;
  let cur = obj;
  for (const p of parts) {
    if (FORBIDDEN_KEYS.has(p)) return undefined;
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.hasOwn(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function findHtmlTagEndLinear(src, startAfterName) {
  let quote = '';
  for (let i = startAfterName; i < src.length; i++) {
    const ch = src[i];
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

/**
 * Linear-time O(n) HTML tag block stripper (used for <script> and <style>).
 */
function stripTagBlocksLinear(input, tagName) {
  const src = String(input || '');
  const lower = src.toLowerCase();
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}`;
  let out = '';
  let idx = 0;
  const len = src.length;

  while (idx < len) {
    const start = lower.indexOf(openToken, idx);
    if (start === -1) {
      out += src.slice(idx);
      break;
    }
    const after = lower[start + openToken.length];
    if (after && !/[\s/>]/.test(after)) {
      out += src.slice(idx, start + openToken.length);
      idx = start + openToken.length;
      continue;
    }
    out += src.slice(idx, start);
    const openEnd = findHtmlTagEndLinear(src, start + openToken.length);
    if (openEnd === -1) break;
    if (src[openEnd - 1] === '/') {
      idx = openEnd + 1;
      continue;
    }
    const closeStart = lower.indexOf(closeToken, openEnd + 1);
    if (closeStart === -1) break;
    const closeEnd = src.indexOf('>', closeStart + closeToken.length);
    if (closeEnd === -1) break;
    idx = closeEnd + 1;
  }
  return out;
}

/**
 * Linear-time O(n) extractor for <script type="application/ld+json">...</script> blocks.
 * Returns { jsonLdRaw, strippedText } without any catastrophic regex backtracking.
 */
function extractJsonLdScriptsLinear(rawText) {
  const src = String(rawText || '');
  const lower = src.toLowerCase();
  let out = '';
  let idx = 0;
  const len = src.length;
  const foundPayloads = [];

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

    const isJsonLd = /type\s*=\s*["']?\s*application\/ld\+json\b/i.test(openTagAttrs);
    if (isJsonLd) {
      const inner = src.slice(openEnd + 1, closeStart).trim();
      if (inner) foundPayloads.push(inner);
      out += src.slice(idx, start);
      idx = closeEnd + 1;
    } else {
      out += src.slice(idx, closeEnd + 1);
      idx = closeEnd + 1;
    }
  }

  return { payloads: foundPayloads, strippedText: out };
}

const STRUCTURAL_IMPORT_SCHEMA_TYPES = new Set(['website', 'organization', 'webpage', 'breadcrumblist']);

function collectJsonLdNodesFromCandidate(rawCandidate) {
  if (!rawCandidate) return [];
  let obj = null;
  if (typeof rawCandidate === 'string') {
    const trimmed = rawCandidate.trim();
    if (!trimmed) return [];
    obj = safeJsonParse(trimmed);
  } else if (typeof rawCandidate === 'object') {
    obj = stripForbiddenKeysDeep(rawCandidate, 0);
  }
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

/**
 * Validates and normalizes any imported JSON-LD (raw object, JSON string, or array of script bodies)
 * strictly through Vyplo's normalizeSchemaPayload() so XSS and prototype pollution are impossible.
 * Preserves ALL schemas (primary in `custom_json`, additional unique-type schemas in `extra_schemas`).
 */
function normalizeImportedSchema(rawSchema, explicitSchemaType = '') {
  const candidates = Array.isArray(rawSchema) ? rawSchema : rawSchema !== undefined && rawSchema !== null && rawSchema !== '' ? [rawSchema] : [];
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

    for (const node of [...collectJsonLdNodesFromCandidate(payload), ...preExtra.flatMap((x) => collectJsonLdNodesFromCandidate(x))]) {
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
      return !STRUCTURAL_IMPORT_SCHEMA_TYPES.has(rawT.trim().toLowerCase());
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

  return {
    hasSchema: false,
    schema_type: '',
    schema_data_json: '{}',
  };
}

function normalizeTermList(raw, termMap = null) {
  if (!raw) return [];
  const list = [];
  const seen = new Set();

  const pushName = (val) => {
    const name = cleanText(val, 100);
    if (!name || name.startsWith('#')) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(name);
  };

  const inspectItem = (item) => {
    if (!item) return;
    if (typeof item === 'string' || typeof item === 'number') {
      const s = String(item).trim();
      if (!s) return;
      if (termMap && termMap.has(s)) {
        pushName(termMap.get(s).name);
      } else {
        pushName(s);
      }
      return;
    }
    if (typeof item === 'object' && !Array.isArray(item)) {
      // Strapi v4 nested relation `{ attributes: { name/title } }`
      if (item.attributes && typeof item.attributes === 'object') {
        inspectItem(item.attributes);
        return;
      }
      // Sanity reference `{ _ref: '...' }`
      const ref = item._ref || item._id || item.sys?.id;
      if (ref && termMap && termMap.has(String(ref))) {
        pushName(termMap.get(String(ref)).name);
        return;
      }
      if (typeof item.name === 'string') pushName(item.name);
      else if (typeof item.title === 'string') pushName(item.title);
      else if (typeof item.label === 'string') pushName(item.label);
      else if (typeof item.slug === 'string') pushName(item.slug);
      else if (item.fields && typeof item.fields === 'object') {
        inspectItem(item.fields);
      }
    }
  };

  // Strapi v4 wrapper `{ data: [...] }`
  if (typeof raw === 'object' && !Array.isArray(raw) && Array.isArray(raw.data)) {
    for (const item of raw.data.slice(0, 50)) inspectItem(item);
    return list;
  }
  if (Array.isArray(raw)) {
    for (const item of raw.slice(0, 50)) inspectItem(item);
    return list;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const parsed = safeJsonParse(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(0, 50)) inspectItem(item);
        return list;
      }
    }
    for (const part of trimmed.split(',').slice(0, 50)) {
      pushName(part);
    }
    return list;
  }
  inspectItem(raw);
  return list;
}

function resolveAssetUrlFromMap(ref, assetMap) {
  if (!ref || !assetMap) return '';
  const key = String(ref);
  if (FORBIDDEN_KEYS.has(key)) return '';
  if (assetMap instanceof Map) {
    const v = assetMap.get(key);
    return typeof v === 'string' ? v : v?.url || '';
  }
  if (typeof assetMap === 'object' && Object.hasOwn(assetMap, key)) {
    const v = assetMap[key];
    return typeof v === 'string' ? v : v?.url || '';
  }
  return '';
}

function extractImageUrl(raw, assetMap = null) {
  if (!raw) return '';
  if (typeof raw === 'string') return cleanSafeMediaUrl(raw);
  if (typeof raw !== 'object' || Array.isArray(raw)) return '';

  // Strapi v4 `{ data: { attributes: { url } } }`
  if (raw.data && typeof raw.data === 'object') {
    const inner = Array.isArray(raw.data) ? raw.data[0] : raw.data;
    if (inner?.attributes?.url) return cleanSafeMediaUrl(inner.attributes.url);
    if (inner?.url) return cleanSafeMediaUrl(inner.url);
  }
  // Contentful asset `{ fields: { file: { url } } }` or `{ sys: { id } }`
  if (raw.fields?.file?.url) return cleanSafeMediaUrl(raw.fields.file.url);
  if (raw.sys?.id && assetMap) {
    const resolved = resolveAssetUrlFromMap(raw.sys.id, assetMap);
    if (resolved) return cleanSafeMediaUrl(resolved);
  }
  // Sanity `{ asset: { _ref, url } }`
  if (raw.asset && typeof raw.asset === 'object') {
    if (raw.asset.url) return cleanSafeMediaUrl(raw.asset.url);
    const ref = raw.asset._ref || raw.asset._id;
    if (ref && assetMap) {
      const resolved = resolveAssetUrlFromMap(ref, assetMap);
      if (resolved) return cleanSafeMediaUrl(resolved);
    }
  }
  // Payload / Directus / Generic `{ url / src / href / value.url }`
  if (typeof raw.url === 'string') return cleanSafeMediaUrl(raw.url);
  if (typeof raw.src === 'string') return cleanSafeMediaUrl(raw.src);
  if (typeof raw.value?.url === 'string') return cleanSafeMediaUrl(raw.value.url);
  if (raw._ref && assetMap) {
    const resolved = resolveAssetUrlFromMap(raw._ref, assetMap);
    if (resolved) return cleanSafeMediaUrl(resolved);
  }
  return '';
}

function normalizeStatus(raw, fallback = 'draft') {
  if (raw === true || raw === 1) return 'published';
  if (raw === false || raw === 0) return 'draft';
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'published' || s === 'publish' || s === 'live' || s === 'true' || s === '1') return 'published';
  if (s === 'scheduled' || s === 'future') return 'scheduled';
  if (s === 'draft' || s === 'false' || s === '0' || s === 'archived' || s === 'unpublished') return 'draft';
  return fallback;
}

function normalizePostType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'page' || s === 'pages' || s === 'static_page' || s === 'landing_page') return 'page';
  return 'post';
}

function parseRobotsDirectives(raw) {
  const out = { noindex: false, nofollow: false, noarchive: false, nosnippet: false };
  if (raw === null || raw === undefined || raw === false || raw === '') return out;
  if (raw === true || raw === 1) {
    out.noindex = true;
    return out;
  }
  if (Array.isArray(raw)) {
    for (const item of raw.slice(0, 30)) {
      const t = String(item || '').trim().toLowerCase();
      if (t === 'noindex' || t === 'none') out.noindex = true;
      if (t === 'nofollow' || t === 'none') out.nofollow = true;
      if (t === 'noarchive') out.noarchive = true;
      if (t === 'nosnippet') out.nosnippet = true;
    }
    return out;
  }
  if (typeof raw === 'object') {
    if (
      isTrueBool(raw.noindex) ||
      isTrueBool(raw.noIndex) ||
      isTrueBool(raw.robots_noindex) ||
      isTrueBool(raw.robotsNoindex) ||
      isFalseBool(raw.index) ||
      raw.robots_index === 0 ||
      raw.robots_index === '0'
    ) {
      out.noindex = true;
    }
    if (
      isTrueBool(raw.nofollow) ||
      isTrueBool(raw.noFollow) ||
      isTrueBool(raw.robots_nofollow) ||
      isTrueBool(raw.robotsNofollow) ||
      isFalseBool(raw.follow) ||
      raw.robots_follow === 0 ||
      raw.robots_follow === '0'
    ) {
      out.nofollow = true;
    }
    if (
      isTrueBool(raw.noarchive) ||
      isTrueBool(raw.noArchive) ||
      isTrueBool(raw.robots_noarchive) ||
      isTrueBool(raw.robotsNoarchive)
    ) {
      out.noarchive = true;
    }
    if (
      isTrueBool(raw.nosnippet) ||
      isTrueBool(raw.noSnippet) ||
      isTrueBool(raw.robots_nosnippet) ||
      isTrueBool(raw.robotsNosnippet)
    ) {
      out.nosnippet = true;
    }
    if (raw.robots !== undefined && raw.robots !== null && raw.robots !== '') {
      const sub = parseRobotsDirectives(raw.robots);
      out.noindex = out.noindex || sub.noindex;
      out.nofollow = out.nofollow || sub.nofollow;
      out.noarchive = out.noarchive || sub.noarchive;
      out.nosnippet = out.nosnippet || sub.nosnippet;
    }
    if (raw.meta_robots !== undefined && raw.meta_robots !== null && raw.meta_robots !== '') {
      const sub = parseRobotsDirectives(raw.meta_robots);
      out.noindex = out.noindex || sub.noindex;
      out.nofollow = out.nofollow || sub.nofollow;
      out.noarchive = out.noarchive || sub.noarchive;
      out.nosnippet = out.nosnippet || sub.nosnippet;
    }
    if (raw.metaRobots !== undefined && raw.metaRobots !== null && raw.metaRobots !== '') {
      const sub = parseRobotsDirectives(raw.metaRobots);
      out.noindex = out.noindex || sub.noindex;
      out.nofollow = out.nofollow || sub.nofollow;
      out.noarchive = out.noarchive || sub.noarchive;
      out.nosnippet = out.nosnippet || sub.nosnippet;
    }
    return out;
  }
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return out;
  if (s === 'true' || s === '1' || s === 'yes') {
    out.noindex = true;
    return out;
  }
  for (const t of s.split(/[\s,;|]+/)) {
    if (t === 'noindex' || t === 'none') out.noindex = true;
    if (t === 'nofollow' || t === 'none') out.nofollow = true;
    if (t === 'noarchive') out.noarchive = true;
    if (t === 'nosnippet') out.nosnippet = true;
  }
  return out;
}

function mergeRobotsDirectives(...sources) {
  const out = { noindex: false, nofollow: false, noarchive: false, nosnippet: false };
  for (const src of sources) {
    if (!src) continue;
    const d = parseRobotsDirectives(src);
    if (d.noindex) out.noindex = true;
    if (d.nofollow) out.nofollow = true;
    if (d.noarchive) out.noarchive = true;
    if (d.nosnippet) out.nosnippet = true;
  }
  return out;
}

function extractMetaRobotsFromHtmlLinear(rawHtml = '') {
  const html = String(rawHtml || '').slice(0, 16384);
  if (!html) return '';
  const lower = html.toLowerCase();
  let cursor = 0;
  while (cursor < html.length) {
    const start = lower.indexOf('<meta', cursor);
    if (start === -1) break;
    const after = lower[start + 5];
    if (after && !/[\s/>]/.test(after)) {
      cursor = start + 5;
      continue;
    }
    const end = html.indexOf('>', start + 5);
    if (end === -1) break;
    cursor = end + 1;
    const tag = html.slice(start + 5, end);
    if (!/\bname\s*=\s*(?:"robots"|'robots'|robots(?:\s|$))/i.test(tag)) continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]{1,300})"|'([^']{1,300})'|([^\s"'>]{1,300}))/i);
    if (contentMatch) {
      return contentMatch[1] ?? contentMatch[2] ?? contentMatch[3] ?? '';
    }
  }
  return '';
}

function extractConcreteSchemaType(schemaType, schemaDataJson) {
  if (!schemaType) return '';
  if (schemaType !== 'Custom') return schemaType;
  const wrapper = safeJsonParse(schemaDataJson);
  if (!wrapper || typeof wrapper !== 'object') return '';
  const inner = typeof wrapper.custom_json === 'string' ? safeJsonParse(wrapper.custom_json) : wrapper;
  if (!inner || typeof inner !== 'object') return '';
  const rawType = inner['@type'];
  if (typeof rawType === 'string' && rawType.trim()) return cleanText(rawType, 80);
  if (Array.isArray(rawType)) {
    const valid = rawType.filter((t) => typeof t === 'string' && t.trim()).map((t) => cleanText(t, 80));
    if (valid.length) return valid.find((t) => t !== 'Article' && t !== 'BlogPosting') || valid[0];
  }
  return '';
}

// ============================================================================
// 1. Markdown & Rich Text Converters (Pure JS, O(n), Sanitized via sanitizeHtml)
// ============================================================================

function replaceMarkdownLinksLinear(str, isImage = false) {
  const s = String(str || '');
  const len = s.length;
  let out = '';
  let i = 0;

  while (i < len) {
    const start = isImage ? s.indexOf('![', i) : s.indexOf('[', i);
    const codeStart = s.indexOf('<code>', i);
    if (codeStart !== -1 && (start === -1 || codeStart < start)) {
      const codeEnd = s.indexOf('</code>', codeStart + 6);
      if (codeEnd !== -1) {
        out += s.slice(i, codeEnd + 7);
        i = codeEnd + 7;
        continue;
      }
    }
    if (start === -1) {
      out += s.slice(i);
      break;
    }

    const labelStart = isImage ? start + 2 : start + 1;
    const maxLabelEnd = Math.min(len, labelStart + (isImage ? 200 : 300));
    let closeBracket = -1;
    for (let j = labelStart; j < maxLabelEnd; j++) {
      const ch = s[j];
      if (ch === ']') {
        closeBracket = j;
        break;
      }
      if (ch === '[' || ch === '\n') break;
    }

    if (
      closeBracket === -1 ||
      (!isImage && closeBracket === labelStart) ||
      closeBracket + 1 >= len ||
      s[closeBracket + 1] !== '('
    ) {
      out += s.slice(i, labelStart);
      i = labelStart;
      continue;
    }

    // Scan URL allowing balanced single-level parentheses (e.g. Wikipedia URLs or rejected javascript:alert(1))
    const urlStart = closeBracket + 2;
    const maxUrlEnd = Math.min(len, urlStart + 500);
    let urlEnd = -1;
    let parenDepth = 0;
    for (let j = urlStart; j < maxUrlEnd; j++) {
      const ch = s[j];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') break;
      if (ch === '(') {
        if (parenDepth >= 1) break;
        parenDepth += 1;
      } else if (ch === ')') {
        if (parenDepth === 0) {
          urlEnd = j;
          break;
        }
        parenDepth -= 1;
      }
    }

    if (urlEnd === -1 || urlEnd === urlStart) {
      out += s.slice(i, labelStart);
      i = labelStart;
      continue;
    }

    const label = s.slice(labelStart, closeBracket);
    const rawUrl = s.slice(urlStart, urlEnd).replace(/&amp;/g, '&');
    const safeUrl = isImage
      ? cleanSafeMediaUrl(rawUrl) || cleanSafeHref(rawUrl)
      : cleanSafeHref(rawUrl);

    out += s.slice(i, start);
    if (safeUrl) {
      out += isImage
        ? `<img src="${escapeHtml(safeUrl)}" alt="${label}">`
        : `<a href="${escapeHtml(safeUrl)}" rel="noopener noreferrer">${label}</a>`;
    } else {
      out += label;
    }
    i = urlEnd + 1;
  }

  return out;
}

function inlineMarkdownToHtml(text) {
  let s = escapeHtml(String(text || ''));
  // Inline code first
  s = s.replace(/`([^`\n]{1,300})`/g, '<code>$1</code>');
  // Images ![alt](url) & Links [label](url) with O(n) single-level balanced parentheses support
  s = replaceMarkdownLinksLinear(s, true);
  s = replaceMarkdownLinksLinear(s, false);
  // Strikethrough, Bold & Italic
  s = s.replace(/~~([^~\n]{1,400})~~/g, '<s>$1</s>');
  s = s.replace(/\*\*([^*\n]{1,400})\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_\n]{1,400})__/g, '<strong>$1</strong>');
  s = s.replace(/\*([^*\n]{1,400})\*/g, '<em>$1</em>');
  return s;
}

export function markdownToHtml(md = '') {
  const normalized = String(md || '').replace(/\r\n/g, '\n');
  const cleanedMd = stripTagBlocksLinear(stripTagBlocksLinear(normalized, 'script'), 'style');
  const lines = cleanedMd.split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    // Fenced code block
    if (/^```/.test(line.trim())) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }
    // Heading
    const hm = line.match(/^(#{1,6})\s+(.+)$/);
    if (hm) {
      const lvl = Math.min(6, Math.max(2, hm[1].length));
      out.push(`<h${lvl}>${inlineMarkdownToHtml(hm[2].trim())}</h${lvl}>`);
      i += 1;
      continue;
    }
    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)\s*$/.test(line.trim())) {
      out.push('<hr>');
      i += 1;
      continue;
    }
    // Blockquote
    if (/^>\s?/.test(line)) {
      const qLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote><p>${inlineMarkdownToHtml(qLines.join(' ').trim())}</p></blockquote>`);
      continue;
    }
    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(`<li>${inlineMarkdownToHtml(lines[i].replace(/^\s*[-*+]\s+/, '').trim())}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${inlineMarkdownToHtml(lines[i].replace(/^\s*\d+\.\s+/, '').trim())}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    // Paragraph
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(?:```|#{1,6}\s|>\s?|\s*[-*+]\s+|\s*\d+\.\s+|(?:---+|\*\*\*+|___+)\s*$)/.test(lines[i])
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    if (pLines.length) out.push(`<p>${inlineMarkdownToHtml(pLines.join(' '))}</p>`);
  }
  return sanitizeHtml(out.join('\n'));
}

/**
 * Sanity Portable Text -> Sanitized HTML (Pure JS, O(n))
 */
export function portableTextToHtml(blocks, assetMap = null) {
  let list = blocks;
  if (typeof list === 'string') {
    list = safeJsonParse(list);
  }
  if (list && !Array.isArray(list) && typeof list === 'object' && list._type) {
    list = [list];
  }
  if (!Array.isArray(list) || !list.length) return '';

  const out = [];
  const listStack = []; // [{ tag: 'ul' | 'ol', level: number, hasOpenLi: boolean }]
  let listHtml = '';
  const closeTopList = () => {
    const top = listStack.pop();
    if (!top) return;
    if (top.hasOpenLi) listHtml += '</li>';
    listHtml += `</${top.tag}>`;
    if (listStack.length === 0) {
      out.push(listHtml);
      listHtml = '';
    }
  };
  const closeList = () => {
    while (listStack.length > 0) closeTopList();
  };

  let visited = 0;
  for (const block of list) {
    if (++visited > MAX_AST_NODES) break;
    if (!block || typeof block !== 'object') continue;

    const bType = String(block._type || 'block');

    if (bType === 'code') {
      closeList();
      const code = escapeHtml(String(block.code ?? block.text ?? ''));
      const lang = String(block.language || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      out.push(`<pre><code${lang ? ` class="language-${lang}"` : ''}>${code}</code></pre>`);
      continue;
    }

    if (bType === 'image') {
      closeList();
      const imgUrl = extractImageUrl(block, assetMap);
      if (imgUrl) {
        const alt = escapeHtml(cleanText(block.alt || block.caption || '', 300));
        const caption = cleanText(block.caption || '', 500);
        if (caption) {
          out.push(`<figure><img src="${escapeHtml(imgUrl)}" alt="${alt}"><figcaption>${escapeHtml(caption)}</figcaption></figure>`);
        } else {
          out.push(`<figure><img src="${escapeHtml(imgUrl)}" alt="${alt}"></figure>`);
        }
      }
      continue;
    }

    if (bType === 'hr' || bType === 'horizontalRule' || bType === 'divider') {
      closeList();
      out.push('<hr>');
      continue;
    }

    if (bType !== 'block' && !Array.isArray(block.children)) continue;

    // Build markDefs map for this block
    const markDefMap = new Map();
    if (Array.isArray(block.markDefs)) {
      for (const def of block.markDefs) {
        if (def && typeof def === 'object' && typeof def._key === 'string') {
          markDefMap.set(def._key, def);
        }
      }
    }

    const spansHtml = [];
    const children = Array.isArray(block.children) ? block.children : [];
    for (const child of children) {
      if (++visited > MAX_AST_NODES) break;
      if (!child || typeof child !== 'object') continue;
      if (child._type && child._type !== 'span' && typeof child.text !== 'string') continue;

      let frag = escapeHtml(String(child.text || '')).replace(/\n/g, '<br>');
      const marks = Array.isArray(child.marks) ? child.marks : [];
      for (const m of marks) {
        const mk = String(m || '');
        if (mk === 'strong') frag = `<strong>${frag}</strong>`;
        else if (mk === 'em') frag = `<em>${frag}</em>`;
        else if (mk === 'code') frag = `<code>${frag}</code>`;
        else if (mk === 'underline') frag = `<u>${frag}</u>`;
        else if (mk === 'strike-through' || mk === 'strike') frag = `<s>${frag}</s>`;
        else if (markDefMap.has(mk)) {
          const def = markDefMap.get(mk);
          if (def && (def._type === 'link' || def.href || def.url)) {
            const href = cleanSafeHref(def.href || def.url || '');
            if (href) {
              frag = `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${frag}</a>`;
            }
          }
        }
      }
      spansHtml.push(frag);
    }

    const inner = spansHtml.join('');
    const listItem = block.listItem === 'bullet' ? 'ul' : block.listItem === 'number' ? 'ol' : null;
    if (listItem) {
      const level = Math.max(1, Math.min(10, Math.trunc(Number(block.level) || 1)));
      while (listStack.length > 0 && listStack[listStack.length - 1].level > level) {
        closeTopList();
      }
      if (listStack.length > 0 && listStack[listStack.length - 1].level === level) {
        const top = listStack[listStack.length - 1];
        if (top.tag !== listItem) {
          closeTopList();
        } else if (top.hasOpenLi) {
          listHtml += '</li>';
          top.hasOpenLi = false;
        }
      }
      if (listStack.length === 0 || listStack[listStack.length - 1].level < level) {
        if (listStack.length > 0 && !listStack[listStack.length - 1].hasOpenLi) {
          listHtml += '<li>';
          listStack[listStack.length - 1].hasOpenLi = true;
        }
        listStack.push({ tag: listItem, level, hasOpenLi: false });
        listHtml += `<${listItem}>`;
      }
      listHtml += `<li>${inner}`;
      listStack[listStack.length - 1].hasOpenLi = true;
      continue;
    }

    closeList();
    const style = String(block.style || 'normal').toLowerCase();
    if (/^h[1-6]$/.test(style)) {
      out.push(`<${style}>${inner}</${style}>`);
    } else if (style === 'blockquote') {
      out.push(`<blockquote><p>${inner}</p></blockquote>`);
    } else {
      out.push(`<p>${inner}</p>`);
    }
  }

  closeList();
  return sanitizeHtml(out.join('\n'));
}

/**
 * Payload CMS v3 / Lexical JSON -> Sanitized HTML (Pure JS, O(n))
 */
export function lexicalToHtml(doc) {
  let rootDoc = doc;
  if (typeof rootDoc === 'string') {
    rootDoc = safeJsonParse(rootDoc);
  }
  if (!rootDoc || typeof rootDoc !== 'object') return '';

  const rootChildren = Array.isArray(rootDoc)
    ? rootDoc
    : Array.isArray(rootDoc.root?.children)
      ? rootDoc.root.children
      : Array.isArray(rootDoc.children)
        ? rootDoc.children
        : [];
  if (!rootChildren.length) return '';

  const state = { nodes: 0 };

  const extractPlain = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_AST_DEPTH || ++state.nodes > MAX_AST_NODES) return '';
    if (node.type === 'linebreak') return '\n';
    if (node.type === 'tab') return '\t';
    if (typeof node.text === 'string') return node.text;
    if (Array.isArray(node.children)) {
      return node.children.map((c) => extractPlain(c, depth + 1)).join('');
    }
    return '';
  };

  const renderNode = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_AST_DEPTH || ++state.nodes > MAX_AST_NODES) return '';
    const t = String(node.type || '').toLowerCase();

    if (t === 'text' || (typeof node.text === 'string' && !Array.isArray(node.children))) {
      let html = escapeHtml(String(node.text || ''));
      const fmt = typeof node.format === 'number' ? node.format : 0;
      if (fmt & 16) html = `<code>${html}</code>`;
      if (fmt & 1) html = `<strong>${html}</strong>`;
      if (fmt & 2) html = `<em>${html}</em>`;
      if (fmt & 8) html = `<u>${html}</u>`;
      if (fmt & 4) html = `<s>${html}</s>`;
      if (fmt & 32) html = `<sub>${html}</sub>`;
      if (fmt & 64) html = `<sup>${html}</sup>`;
      return html;
    }

    if (t === 'linebreak') return '<br>';
    if (t === 'tab') return ' ';
    if (t === 'horizontalrule') return '<hr>';
    if (t === 'code-highlight') return escapeHtml(String(node.text || ''));

    if (t === 'code') {
      const codeStr = extractPlain(node, depth + 1);
      const lang = String(node.language || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      return `<pre><code${lang ? ` class="language-${lang}"` : ''}>${escapeHtml(codeStr)}</code></pre>`;
    }

    if (t === 'codeblock') {
      const codeStr = typeof node.code === 'string' ? node.code : extractPlain(node, depth + 1);
      const lang = String(node.language || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      return `<pre><code${lang ? ` class="language-${lang}"` : ''}>${escapeHtml(codeStr)}</code></pre>`;
    }

    if (t === 'html') {
      return typeof node.html === 'string' ? sanitizeHtml(node.html) : '';
    }

    if (t === 'markdown') {
      return typeof node.markdown === 'string' ? markdownToHtml(node.markdown) : '';
    }

    if (t === 'upload' || t === 'image') {
      const rawSrc = node.value?.url || node.fields?.url || node.src || node.url || '';
      const src = cleanSafeMediaUrl(rawSrc) || cleanSafeHref(rawSrc);
      if (!src) return '';
      const alt = escapeHtml(cleanText(node.value?.alt || node.fields?.alt || node.altText || node.alt || '', 300));
      return `<figure><img src="${escapeHtml(src)}" alt="${alt}"></figure>`;
    }

    const inner = Array.isArray(node.children)
      ? node.children.map((c) => renderNode(c, depth + 1)).join('')
      : '';

    if (t === 'heading' || t === 'extended-heading') {
      const tag = /^h[1-6]$/i.test(String(node.tag || '')) ? String(node.tag).toLowerCase() : 'h2';
      return `<${tag}>${inner}</${tag}>`;
    }
    if (t === 'paragraph') {
      return `<p>${inner}</p>`;
    }
    if (t === 'quote' || t === 'extended-quote') {
      return `<blockquote><p>${inner}</p></blockquote>`;
    }
    if (t === 'list') {
      const tag = node.listType === 'number' || String(node.tag || '').toLowerCase() === 'ol' ? 'ol' : 'ul';
      return `<${tag}>${inner}</${tag}>`;
    }
    if (t === 'listitem') {
      return `<li>${inner}</li>`;
    }
    if (t === 'link' || t === 'autolink') {
      const rawUrl = node.fields?.url || node.url || '';
      const href = cleanSafeHref(rawUrl);
      return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${inner}</a>` : inner;
    }

    return inner;
  };

  const parts = [];
  for (const child of rootChildren) {
    const rendered = renderNode(child, 0);
    if (rendered) parts.push(rendered);
  }
  return sanitizeHtml(parts.join('\n'));
}

/**
 * Ghost v4 Mobiledoc 0.3.x JSON -> Sanitized HTML (Pure JS, O(n))
 * Supports markup sections ([1, tagName, markers]), image sections ([2, src]),
 * list sections ([3, tagName, items]), and card sections ([10, cardIndex] for markdown, html, image, code, hr).
 */
export function mobiledocToHtml(rawMobiledoc) {
  let doc = rawMobiledoc;
  if (typeof doc === 'string') {
    doc = safeJsonParse(doc);
  }
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.sections)) return '';

  const markups = Array.isArray(doc.markups) ? doc.markups : [];
  const atoms = Array.isArray(doc.atoms) ? doc.atoms : [];
  const cards = Array.isArray(doc.cards) ? doc.cards : [];
  let visited = 0;

  const openMarkupTag = (markupIdx) => {
    const m = markups[markupIdx];
    if (!Array.isArray(m) || typeof m[0] !== 'string') return { open: '', close: '' };
    const tag = m[0].trim().toLowerCase();
    if (tag === 'strong' || tag === 'b') return { open: '<strong>', close: '</strong>' };
    if (tag === 'em' || tag === 'i') return { open: '<em>', close: '</em>' };
    if (tag === 'code') return { open: '<code>', close: '</code>' };
    if (tag === 'u') return { open: '<u>', close: '</u>' };
    if (tag === 's' || tag === 'del') return { open: '<s>', close: '</s>' };
    if (tag === 'sub') return { open: '<sub>', close: '</sub>' };
    if (tag === 'sup') return { open: '<sup>', close: '</sup>' };
    if (tag === 'a') {
      const attrs = Array.isArray(m[1]) ? m[1] : [];
      let rawHref = '';
      for (let k = 0; k + 1 < attrs.length; k += 2) {
        if (String(attrs[k] || '').toLowerCase() === 'href') {
          rawHref = String(attrs[k + 1] || '');
          break;
        }
      }
      const safeHref = cleanSafeHref(rawHref);
      if (safeHref) {
        return { open: `<a href="${escapeHtml(safeHref)}" rel="noopener noreferrer">`, close: '</a>' };
      }
    }
    return { open: '', close: '' };
  };

  const renderMarkers = (markers) => {
    if (!Array.isArray(markers)) return '';
    let html = '';
    const stack = [];
    for (const marker of markers) {
      if (++visited > MAX_AST_NODES) break;
      if (!Array.isArray(marker)) continue;
      const [mType, openIndexes, closeCount, val] = marker;

      if (Array.isArray(openIndexes)) {
        for (const mIdx of openIndexes) {
          const entry = openMarkupTag(Number(mIdx));
          stack.push(entry);
          if (entry.open) html += entry.open;
        }
      }

      if (mType === 0) {
        html += escapeHtml(String(val ?? ''));
      } else if (mType === 1) {
        const atom = atoms[Number(val)];
        if (Array.isArray(atom)) {
          const atomName = String(atom[0] || '').toLowerCase();
          if (atomName === 'soft-return') html += '<br>';
          else if (atom[1] !== undefined && atom[1] !== null) html += escapeHtml(String(atom[1]));
        }
      }

      const pops = Math.max(0, Math.min(stack.length, Math.trunc(Number(closeCount) || 0)));
      for (let p = 0; p < pops; p++) {
        const popped = stack.pop();
        if (popped?.close) html += popped.close;
      }
    }
    while (stack.length > 0) {
      const popped = stack.pop();
      if (popped?.close) html += popped.close;
    }
    return html;
  };

  const parts = [];
  for (const section of doc.sections) {
    if (++visited > MAX_AST_NODES) break;
    if (!Array.isArray(section) || !section.length) continue;
    const secType = Number(section[0]);

    // [1, tagName, markers] — Markup section
    if (secType === 1) {
      const rawTag = String(section[1] || 'p').trim().toLowerCase();
      const inner = renderMarkers(section[2]);
      if (/^h[1-6]$/.test(rawTag)) {
        parts.push(`<${rawTag}>${inner}</${rawTag}>`);
      } else if (rawTag === 'blockquote' || rawTag === 'pull-quote') {
        parts.push(`<blockquote><p>${inner}</p></blockquote>`);
      } else {
        parts.push(`<p>${inner}</p>`);
      }
      continue;
    }

    // [2, src] — Image section
    if (secType === 2) {
      const safeSrc = cleanSafeMediaUrl(section[1] || '') || cleanSafeHref(section[1] || '');
      if (safeSrc) {
        parts.push(`<figure><img src="${escapeHtml(safeSrc)}" alt=""></figure>`);
      }
      continue;
    }

    // [3, tagName, items] — List section
    if (secType === 3) {
      const listTag = String(section[1] || 'ul').trim().toLowerCase() === 'ol' ? 'ol' : 'ul';
      const items = Array.isArray(section[2]) ? section[2] : [];
      const renderedItems = [];
      for (const itemMarkers of items) {
        if (++visited > MAX_AST_NODES) break;
        renderedItems.push(`<li>${renderMarkers(itemMarkers)}</li>`);
      }
      if (renderedItems.length) {
        parts.push(`<${listTag}>${renderedItems.join('')}</${listTag}>`);
      }
      continue;
    }

    // [10, cardIndex] — Card section
    if (secType === 10) {
      const card = cards[Number(section[1])];
      if (!Array.isArray(card)) continue;
      const cardName = String(card[0] || '').trim().toLowerCase();
      const payload = card[1] && typeof card[1] === 'object' ? card[1] : {};

      if (cardName === 'markdown') {
        if (typeof payload.markdown === 'string' && payload.markdown.trim()) {
          parts.push(markdownToHtml(payload.markdown));
        }
      } else if (cardName === 'html') {
        if (typeof payload.html === 'string' && payload.html.trim()) {
          parts.push(sanitizeHtml(payload.html));
        }
      } else if (cardName === 'image') {
        const rawSrc = payload.src || payload.url || '';
        const safeSrc = cleanSafeMediaUrl(rawSrc) || cleanSafeHref(rawSrc);
        if (safeSrc) {
          const alt = escapeHtml(cleanText(payload.alt || '', 300));
          const caption = cleanText(payload.caption || '', 500);
          parts.push(
            caption
              ? `<figure><img src="${escapeHtml(safeSrc)}" alt="${alt}"><figcaption>${escapeHtml(caption)}</figcaption></figure>`
              : `<figure><img src="${escapeHtml(safeSrc)}" alt="${alt}"></figure>`
          );
        }
      } else if (cardName === 'code') {
        const codeStr = escapeHtml(String(payload.code || ''));
        const lang = String(payload.language || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        parts.push(`<pre><code${lang ? ` class="language-${lang}"` : ''}>${codeStr}</code></pre>`);
      } else if (cardName === 'hr') {
        parts.push('<hr>');
      }
    }
  }

  return sanitizeHtml(parts.join('\n'));
}

/**
 * Payload CMS v2 / Slate JSON -> Sanitized HTML (Pure JS, O(n))
 */
export function slateToHtml(nodes) {
  let list = nodes;
  if (typeof list === 'string') {
    list = safeJsonParse(list);
  }
  if (list && !Array.isArray(list) && typeof list === 'object') {
    list = Array.isArray(list.children) && !list.type ? list.children : [list];
  }
  if (!Array.isArray(list) || !list.length) return '';

  const state = { nodes: 0 };

  const extractPlain = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_AST_DEPTH || ++state.nodes > MAX_AST_NODES) return '';
    if (typeof node.text === 'string') return node.text;
    if (Array.isArray(node.children)) return node.children.map((c) => extractPlain(c, depth + 1)).join('');
    return '';
  };

  const renderNode = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_AST_DEPTH || ++state.nodes > MAX_AST_NODES) return '';

    if (typeof node.text === 'string' && !Array.isArray(node.children)) {
      let html = escapeHtml(node.text).replace(/\n/g, '<br>');
      if (node.code) html = `<code>${html}</code>`;
      if (node.bold) html = `<strong>${html}</strong>`;
      if (node.italic) html = `<em>${html}</em>`;
      if (node.underline) html = `<u>${html}</u>`;
      if (node.strikethrough || node.strike) html = `<s>${html}</s>`;
      return html;
    }

    const t = String(node.type || 'p').toLowerCase();
    if (t === 'hr' || t === 'divider') return '<hr>';
    if (t === 'code' || t === 'code-block') {
      return `<pre><code>${escapeHtml(extractPlain(node, depth + 1))}</code></pre>`;
    }
    if (t === 'upload' || t === 'image') {
      const src = cleanSafeHref(node.value?.url || node.url || node.src || '');
      if (!src) return '';
      const alt = escapeHtml(cleanText(node.value?.alt || node.alt || '', 300));
      return `<figure><img src="${escapeHtml(src)}" alt="${alt}"></figure>`;
    }

    const inner = Array.isArray(node.children)
      ? node.children.map((c) => renderNode(c, depth + 1)).join('')
      : '';

    if (/^h[1-6]$/.test(t)) return `<${t}>${inner}</${t}>`;
    if (t === 'ul' || t === 'ol' || t === 'li') return `<${t}>${inner}</${t}>`;
    if (t === 'blockquote') return `<blockquote>${inner}</blockquote>`;
    if (t === 'link') {
      const href = cleanSafeHref(node.url || node.fields?.url || node.href || '');
      return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${inner}</a>` : inner;
    }
    return `<p>${inner}</p>`;
  };

  const parts = [];
  for (const n of list) {
    const rendered = renderNode(n, 0);
    if (rendered) parts.push(rendered);
  }
  return sanitizeHtml(parts.join('\n'));
}

/**
 * Contentful Rich Text JSON -> Sanitized HTML (Pure JS, O(n))
 */
export function contentfulRichTextToHtml(doc, assetMap = null) {
  let rootDoc = doc;
  if (typeof rootDoc === 'string') {
    rootDoc = safeJsonParse(rootDoc);
  }
  if (!rootDoc || typeof rootDoc !== 'object') return '';

  const state = { nodes: 0 };

  const renderNode = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_AST_DEPTH || ++state.nodes > MAX_AST_NODES) return '';
    const nt = String(node.nodeType || '').toLowerCase();

    if (nt === 'text') {
      let html = escapeHtml(String(node.value || '')).replace(/\n/g, '<br>');
      const marks = Array.isArray(node.marks) ? node.marks : [];
      for (const m of marks) {
        const mt = String(m?.type || m || '').toLowerCase();
        if (mt === 'code') html = `<code>${html}</code>`;
        else if (mt === 'bold') html = `<strong>${html}</strong>`;
        else if (mt === 'italic') html = `<em>${html}</em>`;
        else if (mt === 'underline') html = `<u>${html}</u>`;
        else if (mt === 'strikethrough' || mt === 'strike') html = `<s>${html}</s>`;
        else if (mt === 'subscript') html = `<sub>${html}</sub>`;
        else if (mt === 'superscript') html = `<sup>${html}</sup>`;
      }
      return html;
    }

    if (nt === 'hr') return '<hr>';

    if (nt === 'embedded-asset-block') {
      const target = node.data?.target;
      let rawUrl = target?.fields?.file?.url || '';
      let rawAlt = target?.fields?.title || target?.fields?.description || '';
      if (!rawUrl && target?.sys?.id && assetMap) {
        const assetKey = String(target.sys.id);
        const mapped = assetMap instanceof Map
          ? assetMap.get(assetKey)
          : (typeof assetMap === 'object' && !FORBIDDEN_KEYS.has(assetKey) && Object.hasOwn(assetMap, assetKey)
            ? assetMap[assetKey]
            : null);
        if (typeof mapped === 'string') {
          rawUrl = mapped;
        } else if (mapped && typeof mapped === 'object') {
          rawUrl = mapped.url || '';
          if (!rawAlt && mapped.alt) rawAlt = mapped.alt;
        }
      }
      const src = cleanSafeMediaUrl(rawUrl) || cleanSafeHref(rawUrl);
      if (!src) return '';
      const alt = escapeHtml(cleanText(rawAlt, 300));
      return `<figure><img src="${escapeHtml(src)}" alt="${alt}"></figure>`;
    }

    const children = Array.isArray(node.content) ? node.content : [];
    const inner = children.map((c) => renderNode(c, depth + 1)).join(nt === 'document' ? '\n' : '');

    if (nt === 'document') return inner;
    if (nt === 'paragraph') return `<p>${inner}</p>`;
    const hm = nt.match(/^heading-([1-6])$/);
    if (hm) return `<h${hm[1]}>${inner}</h${hm[1]}>`;
    if (nt === 'unordered-list') return `<ul>${inner}</ul>`;
    if (nt === 'ordered-list') return `<ol>${inner}</ol>`;
    if (nt === 'list-item') return `<li>${inner}</li>`;
    if (nt === 'blockquote') return `<blockquote>${inner}</blockquote>`;
    if (nt === 'table') return `<table>${inner}</table>`;
    if (nt === 'table-row') return `<tr>${inner}</tr>`;
    if (nt === 'table-header-cell') return `<th>${inner}</th>`;
    if (nt === 'table-cell') return `<td>${inner}</td>`;
    if (nt === 'hyperlink' || nt === 'asset-hyperlink') {
      const href = cleanSafeHref(node.data?.uri || node.data?.url || '');
      return href ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${inner}</a>` : inner;
    }
    return inner;
  };

  const html = Array.isArray(rootDoc)
    ? rootDoc.map((n) => renderNode(n, 0)).join('\n')
    : renderNode(rootDoc, 0);
  return sanitizeHtml(html);
}

function inspectRichArrayFlavor(nodes) {
  let lexicalSignals = 0;
  let slateSignals = 0;
  let inspected = 0;

  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 4 || ++inspected > 40) return;
    const t = typeof node.type === 'string' ? node.type.toLowerCase() : '';

    // Strong Lexical-specific markers
    if (
      t === 'root' ||
      t === 'extended-heading' ||
      t === 'extended-quote' ||
      t === 'codeblock' ||
      t === 'autolink' ||
      t === 'horizontalrule' ||
      t === 'listitem' ||
      t === 'linebreak' ||
      typeof node.version === 'number' ||
      typeof node.format === 'number' ||
      (t === 'heading' && /^h[1-6]$/i.test(String(node.tag || ''))) ||
      (t === 'list' && (node.listType === 'bullet' || node.listType === 'number' || node.tag === 'ul' || node.tag === 'ol'))
    ) {
      lexicalSignals += 1;
    }

    // Strong Slate-specific markers
    if (
      typeof node.text === 'string' &&
      (typeof node.bold === 'boolean' ||
        typeof node.italic === 'boolean' ||
        typeof node.underline === 'boolean' ||
        typeof node.code === 'boolean' ||
        typeof node.strikethrough === 'boolean' ||
        typeof node.strike === 'boolean' ||
        !t)
    ) {
      slateSignals += 1;
    }
    if (
      /^h[1-6]$/.test(t) ||
      t === 'ul' ||
      t === 'ol' ||
      t === 'li' ||
      t === 'p' ||
      (t === 'link' && typeof node.url === 'string' && !node.fields)
    ) {
      slateSignals += 1;
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children.slice(0, 12)) {
        if (inspected > 40) break;
        visit(child, depth + 1);
      }
    }
  };

  for (const n of nodes.slice(0, 20)) {
    if (inspected > 40) break;
    visit(n, 0);
  }
  return { lexicalSignals, slateSignals };
}

/**
 * Smart Rich-Value Dispatcher -> Sanitized HTML
 * Handles HTML strings, Markdown strings, Sanity Portable Text, Payload Lexical, Slate, and Contentful Rich Text.
 */
export function richValueToHtml(val, assetMap = null) {
  if (val === null || val === undefined) return '';

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return '';
    // Detect stringified rich-text JSON AST (Lexical, Contentful, Portable Text, Slate)
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      const parsed = safeJsonParse(trimmed);
      if (parsed && typeof parsed === 'object') {
        const astHtml = richValueToHtml(parsed, assetMap);
        if (astHtml) return astHtml;
      }
    }
    // Detect HTML vs Markdown
    if (/<(?:p|div|h[1-6]|ul|ol|li|blockquote|pre|table|article|section|figure|img|a|br|strong|em|b|i|span|script|style)\b[^>]*>/i.test(trimmed)) {
      return sanitizeHtml(trimmed);
    }
    return markdownToHtml(trimmed);
  }

  if (Array.isArray(val)) {
    if (!val.length) return '';
    const firstObj = val.find((x) => x && typeof x === 'object');
    if (!firstObj) {
      const strs = val.filter((x) => typeof x === 'string');
      return strs.length ? markdownToHtml(strs.join('\n\n')) : '';
    }
    // Sanity Portable Text
    if (
      typeof firstObj._type === 'string' &&
      (firstObj._type === 'block' || firstObj._type === 'image' || firstObj._type === 'code' || typeof firstObj._key === 'string' || Array.isArray(firstObj.markDefs))
    ) {
      return portableTextToHtml(val, assetMap);
    }
    // Contentful nodes array
    if (typeof firstObj.nodeType === 'string') {
      return contentfulRichTextToHtml({ nodeType: 'document', content: val }, assetMap);
    }
    // Distinguish Lexical vs Slate arrays using format-specific markers
    const { lexicalSignals, slateSignals } = inspectRichArrayFlavor(val);
    if (lexicalSignals > 0 && slateSignals === 0) {
      return lexicalToHtml({ root: { children: val } });
    }
    if (slateSignals > 0) {
      return slateToHtml(val);
    }
    if (lexicalSignals > 0) {
      return lexicalToHtml({ root: { children: val } });
    }
    // Fallback Slate nodes array (Payload v2 / Slate)
    if (Array.isArray(firstObj.children) || typeof firstObj.text === 'string') {
      return slateToHtml(val);
    }
    return '';
  }

  if (typeof val === 'object') {
    // Payload v3 / Lexical `{ root: { children } }`
    if (val.root && Array.isArray(val.root.children)) {
      return lexicalToHtml(val);
    }
    // Contentful `{ nodeType: 'document', content: [...] }`
    if (val.nodeType === 'document' && Array.isArray(val.content)) {
      return contentfulRichTextToHtml(val, assetMap);
    }
    // Ghost Mobiledoc `{ sections: [...], markups?: [...], cards?: [...] }`
    if (Array.isArray(val.sections) && (val.version || val.markups || val.cards)) {
      return mobiledocToHtml(val);
    }
    // Single Portable Text block
    if (typeof val._type === 'string' && (val._type === 'block' || val._type === 'code' || val._type === 'image')) {
      return portableTextToHtml([val], assetMap);
    }
    // Slate object wrapper `{ children: [...] }` (no `.root`, not Contentful `document`)
    if (Array.isArray(val.children)) {
      const { lexicalSignals, slateSignals } = inspectRichArrayFlavor(val.type ? [val] : val.children);
      if (lexicalSignals > 0 && slateSignals === 0) {
        return lexicalToHtml(val.type ? { root: { children: [val] } } : { root: { children: val.children } });
      }
      return slateToHtml(val.children);
    }
    // Wrapped object forms
    if (typeof val.html === 'string') return sanitizeHtml(val.html);
    if (typeof val.markdown === 'string') return markdownToHtml(val.markdown);
    if (typeof val.content === 'string' || typeof val.content === 'object') return richValueToHtml(val.content, assetMap);
    if (Array.isArray(val.blocks)) return portableTextToHtml(val.blocks, assetMap);
  }

  return '';
}

// ============================================================================
// 2. Upgraded Markdown / MDX + YAML Frontmatter Parser (Zero-SEO-Loss)
// ============================================================================

function unquoteYamlScalar(raw) {
  const s = String(raw || '').trim();
  if (s.length >= 2) {
    if (s.startsWith('"') && s.endsWith('"')) {
      try {
        return JSON.parse(s);
      } catch {
        return s.slice(1, -1);
      }
    }
    if (s.startsWith("'") && s.endsWith("'")) {
      return s.slice(1, -1).replace(/''/g, "'");
    }
  }
  return s;
}

function parseYamlValue(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
    const parsed = safeJsonParse(trimmed);
    if (parsed !== null) return parsed;
    // Handle YAML inline flow list like [seo, cms, edge] without quotes
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      return trimmed
        .slice(1, -1)
        .split(',')
        .map((x) => unquoteYamlScalar(x))
        .filter(Boolean);
    }
  }
  return unquoteYamlScalar(trimmed);
}

export function parseYamlFrontmatter(fmBlock) {
  const meta = Object.create(null);
  const lines = String(fmBlock || '').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) {
      i += 1;
      continue;
    }
    const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!m) {
      i += 1;
      continue;
    }
    const key = m[1].toLowerCase();
    const rawVal = m[2].trim();
    i += 1;

    if (FORBIDDEN_KEYS.has(key)) continue;

    // Multiline block scalar (`|`, `|-`, `>`, `>-`)
    if (rawVal === '|' || rawVal === '|-' || rawVal === '>' || rawVal === '>-') {
      const blockLines = [];
      let baseIndent = null;
      while (i < lines.length) {
        const nextLine = lines[i];
        if (!nextLine.trim()) {
          blockLines.push('');
          i += 1;
          continue;
        }
        const indentMatch = nextLine.match(/^(\s+)/);
        if (!indentMatch) break;
        if (baseIndent === null) baseIndent = indentMatch[1].length;
        if (indentMatch[1].length < baseIndent) break;
        blockLines.push(nextLine.slice(baseIndent));
        i += 1;
      }
      meta[key] = rawVal.startsWith('>') ? blockLines.join(' ').trim() : blockLines.join('\n').trim();
      continue;
    }

    // Empty value: inspect indented multiline YAML list (`- item`) or 1-level nested map (`sub: val`)
    if (!rawVal) {
      const listItems = [];
      const nestedMap = Object.create(null);
      let isList = false;
      let isMap = false;

      while (i < lines.length) {
        const nextLine = lines[i];
        if (!nextLine.trim() || /^\s*#/.test(nextLine)) {
          i += 1;
          continue;
        }
        const liMatch = nextLine.match(/^(\s+)-\s+(.*)$/);
        if (liMatch && !isMap) {
          isList = true;
          const liBody = liMatch[2];
          const liKv = liBody.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
          if (liKv) {
            const obj = Object.create(null);
            const ok = liKv[1].toLowerCase();
            if (!FORBIDDEN_KEYS.has(ok)) {
              obj[ok] = parseYamlValue(liKv[2]);
            }
            listItems.push(obj);
          } else {
            const v = parseYamlValue(liBody);
            if (v !== '' && v !== null && v !== undefined) listItems.push(v);
          }
          i += 1;
          continue;
        }
        const subMatch = nextLine.match(/^(\s+)([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
        if (subMatch && isList && listItems.length > 0) {
          const lastItem = listItems[listItems.length - 1];
          if (lastItem && typeof lastItem === 'object' && !Array.isArray(lastItem)) {
            const sk = subMatch[2].toLowerCase();
            if (!FORBIDDEN_KEYS.has(sk)) {
              lastItem[sk] = parseYamlValue(subMatch[3]);
            }
            i += 1;
            continue;
          }
        }
        if (subMatch && !isList) {
          isMap = true;
          const sk = subMatch[2].toLowerCase();
          if (!FORBIDDEN_KEYS.has(sk)) {
            nestedMap[sk] = parseYamlValue(subMatch[3]);
          }
          i += 1;
          continue;
        }
        break;
      }

      if (isList) meta[key] = listItems;
      else if (isMap) meta[key] = nestedMap;
      else meta[key] = '';
      continue;
    }

    meta[key] = parseYamlValue(rawVal);
  }

  return meta;
}

export function parseMarkdownDocument(rawText = '', { fallbackSlug = '', defaultLang = 'en' } = {}) {
  const src = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let meta = Object.create(null);
  let bodyMd = src;

  if (src.startsWith('---\n')) {
    const endIdx = src.indexOf('\n---', 4);
    if (endIdx > 0) {
      const afterDash = src[endIdx + 4];
      if (afterDash === undefined || afterDash === '\n' || afterDash === ' ' || afterDash === '\t') {
        const fmBlock = src.slice(4, endIdx);
        bodyMd = src.slice(endIdx + 4).replace(/^[^\n]*\n?/, '').replace(/^\n+/, '');
        meta = parseYamlFrontmatter(fmBlock);
      }
    }
  }

  // Extract embedded <script type="application/ld+json"> BEFORE markdownToHtml strips <script>
  const { payloads: embeddedSchemas, strippedText: bodyWithoutJsonLd } = extractJsonLdScriptsLinear(bodyMd);
  bodyMd = bodyWithoutJsonLd;

  let title = cleanText(meta.title, 260);
  if (!title) {
    const h1 = bodyMd.match(/^#\s+(.+)$/m);
    if (h1) {
      title = cleanText(h1[1], 260);
      bodyMd = bodyMd.replace(/^#\s+.+\n?/, '');
    }
  }
  if (!title) title = cleanText(fallbackSlug, 260) || 'Imported Markdown Entry';

  const lang = ADMIN_LANGS.includes(String(meta.lang || '').toLowerCase()) ? String(meta.lang).toLowerCase() : defaultLang;
  const postType = normalizePostType(meta.type || meta.post_type);
  const rawStatus =
    meta.status !== undefined && meta.status !== ''
      ? meta.status
      : isTrueBool(meta.draft)
        ? 'draft'
        : 'published';
  const status = normalizeStatus(rawStatus, 'draft');
  const slug = slugify(meta.slug || fallbackSlug || title, lang) || `md-${Date.now()}`;
  const summary = cleanText(meta.summary || meta.description || meta.excerpt, 500);
  const publishedAt =
    meta.date ||
    meta.published_at ||
    meta.pubdate ||
    meta.publishedat ||
    meta.updated ||
    meta.updated_at ||
    meta.updatedat ||
    meta.last_updated ||
    meta.lastupdated ||
    meta.lastmod ||
    null;
  const bodyHtml = markdownToHtml(bodyMd);

  const nestedSeo = meta.seo && typeof meta.seo === 'object' && !Array.isArray(meta.seo) ? meta.seo : Object.create(null);
  const seoTitle = cleanText(
    meta.seo_title ||
      meta.seotitle ||
      meta.meta_title ||
      meta.metatitle ||
      meta.og_title ||
      meta.ogtitle ||
      nestedSeo.seo_title ||
      nestedSeo.seotitle ||
      nestedSeo.meta_title ||
      nestedSeo.title,
    260
  );
  const seoDescription = cleanText(
    meta.seo_description ||
      meta.seodescription ||
      meta.meta_description ||
      meta.metadescription ||
      meta.og_description ||
      meta.ogdescription ||
      nestedSeo.seo_description ||
      nestedSeo.seodescription ||
      nestedSeo.meta_description ||
      nestedSeo.description ||
      meta.description ||
      meta.summary ||
      summary,
    320
  );
  const canonicalUrl = cleanCanonicalUrl(
    meta.canonical_url ||
      meta.canonicalurl ||
      meta.canonical ||
      nestedSeo.canonical_url ||
      nestedSeo.canonicalurl ||
      nestedSeo.canonical ||
      ''
  );
  const focusKeyword = cleanText(
    meta.focus_keyword ||
      meta.focuskeyword ||
      meta.primary_keyword ||
      meta.primarykeyword ||
      meta.keyword ||
      nestedSeo.focus_keyword ||
      nestedSeo.focuskeyword ||
      nestedSeo.primary_keyword ||
      nestedSeo.keyword,
    120
  );
  const robotsFlags = mergeRobotsDirectives(meta, nestedSeo);
  const robotsNoindex = robotsFlags.noindex;
  const featuredImageUrl = extractImageUrl(
    meta.featured_image ||
      meta.featured_image_url ||
      meta.cover ||
      meta.coverimage ||
      meta.cover_image ||
      meta.heroimage ||
      meta.hero_image ||
      meta.image ||
      meta.og_image ||
      ''
  );
  const oldPath = normalizeOldPath(meta.old_path || meta.permalink || meta.url || meta.path || '');
  const categories = normalizeTermList(meta.categories ?? meta.category);
  const tags = normalizeTermList(meta.tags ?? meta.tag);

  // Schema resolution: frontmatter schema/json_ld/jsonld, structured YAML faq[] OR embedded <script type="application/ld+json">
  const schemaCandidates = [];
  if (meta.schema !== undefined && meta.schema !== '') schemaCandidates.push(meta.schema);
  if (meta.json_ld !== undefined && meta.json_ld !== '') schemaCandidates.push(meta.json_ld);
  if (meta.jsonld !== undefined && meta.jsonld !== '') schemaCandidates.push(meta.jsonld);
  if (meta.structured_data !== undefined && meta.structured_data !== '') schemaCandidates.push(meta.structured_data);
  if (nestedSeo.schema !== undefined && nestedSeo.schema !== '') schemaCandidates.push(nestedSeo.schema);
  const rawFaqList = Array.isArray(meta.faq) ? meta.faq : Array.isArray(meta.faqs) ? meta.faqs : [];
  const yamlFaqs = [];
  for (const item of rawFaqList.slice(0, 30)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const q = cleanText(item.question || item.q || item.name || '', 300);
    const a = cleanText(item.answer || item.a || item.text || '', 1000);
    if (q && a) yamlFaqs.push({ q, a });
  }
  for (const rawLd of embeddedSchemas) schemaCandidates.push(rawLd);
  let schemaRes;
  if (schemaCandidates.length === 0 && yamlFaqs.length > 0 && !meta.schema_type) {
    const normFaq = normalizeSchemaPayload('FAQPage', { faqs: yamlFaqs });
    schemaRes = { schema_type: normFaq.schema_type, schema_data_json: normFaq.schema_data_json };
  } else {
    if (yamlFaqs.length > 0) {
      schemaCandidates.push({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: yamlFaqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: { '@type': 'Answer', text: f.a },
        })),
      });
    }
    schemaRes = normalizeImportedSchema(schemaCandidates, meta.schema_type || '');
  }

  return {
    post_type: postType,
    status,
    lang,
    slug,
    title: title.slice(0, 260),
    summary,
    body_html: bodyHtml,
    seo_title: seoTitle,
    seo_description: seoDescription,
    canonical_url: canonicalUrl,
    focus_keyword: focusKeyword,
    robots_noindex: robotsNoindex,
    robots_nofollow: robotsFlags.nofollow,
    robots_noarchive: robotsFlags.noarchive,
    robots_nosnippet: robotsFlags.nosnippet,
    featured_image_url: featuredImageUrl,
    old_path: oldPath,
    categories,
    tags,
    schema_type: schemaRes.schema_type,
    schema_data_json: schemaRes.schema_data_json,
    published_at: normalizeImportedTimestamp(publishedAt),
  };
}

export function parseMultipleMarkdownDocuments(files = [], { defaultLang = 'en' } = {}) {
  if (!Array.isArray(files)) return [];
  const entries = [];
  for (const file of files.slice(0, MAX_IMPORT_ITEMS)) {
    if (typeof file === 'string') {
      if (!file.trim()) continue;
      entries.push(parseMarkdownDocument(file, { defaultLang }));
      continue;
    }
    if (!file || typeof file !== 'object') continue;
    const rawText = String(file.content ?? file.text ?? file.rawText ?? '');
    if (!rawText.trim()) continue;
    const rawPath = String(file.name || file.filename || file.path || '').replace(/\\/g, '/');
    const segs = rawPath.split('/').filter(Boolean);
    const leafNoExt = (segs.pop() || '').replace(/\.(?:md|mdx|markdown|txt)$/i, '');
    const rawName = leafNoExt.toLowerCase() === 'index' && segs.length ? segs[segs.length - 1] : leafNoExt;
    entries.push(parseMarkdownDocument(rawText, { fallbackSlug: rawName, defaultLang }));
  }
  return entries;
}

// ============================================================================
// 2B. Universal Static HTML Blog Article Parser (Zero-SEO-Loss, Strictly O(n))
// ============================================================================

function decodeBasicStaticHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d{1,7});/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function extractAttrFromTagStr(tagAttrStr, attrName) {
  const nameRe = new RegExp(`(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i');
  const m = String(tagAttrStr || '').match(nameRe);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
}

function findOpenTagAttrLinear(html, tagName, attrName) {
  const src = String(html || '');
  const lower = src.toLowerCase();
  const needle = `<${tagName.toLowerCase()}`;
  let pos = 0;
  while (pos < src.length) {
    const start = lower.indexOf(needle, pos);
    if (start === -1) return '';
    const nextCh = lower[start + needle.length] || '';
    if (nextCh && !/[\s/>]/.test(nextCh)) {
      pos = start + needle.length;
      continue;
    }
    const gt = findHtmlTagEndLinear(src, start + needle.length);
    if (gt === -1) return '';
    const attrVal = extractAttrFromTagStr(src.slice(start + needle.length, gt), attrName);
    if (attrVal) return decodeBasicStaticHtmlEntities(attrVal).trim();
    pos = gt + 1;
  }
  return '';
}

function extractFirstMatchingElementHtmlLinear(html, tagNames, classPattern = null) {
  const src = String(html || '');
  const lower = src.toLowerCase();
  const allowedTags = new Set(tagNames.map((t) => t.toLowerCase()));
  let pos = 0;
  while (pos < src.length) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) return '';
    if (lt + 1 >= src.length || src[lt + 1] === '/' || src[lt + 1] === '!') {
      pos = lt + 1;
      continue;
    }
    let nameEnd = lt + 1;
    while (nameEnd < src.length && /[a-zA-Z0-9-]/.test(src[nameEnd])) nameEnd++;
    const tag = lower.slice(lt + 1, nameEnd);
    const nextCh = lower[nameEnd] || '';
    if (!allowedTags.has(tag) || (nextCh && !/[\s/>]/.test(nextCh))) {
      pos = Math.max(lt + 1, nameEnd);
      continue;
    }
    const gt = findHtmlTagEndLinear(src, nameEnd);
    if (gt === -1) return '';
    if (src[gt - 1] === '/') {
      pos = gt + 1;
      continue;
    }
    if (classPattern) {
      const clsVal = extractAttrFromTagStr(src.slice(nameEnd, gt), 'class');
      if (!classPattern.test(clsVal)) {
        pos = gt + 1;
        continue;
      }
    }
    const closeNeedle = `</${tag}`;
    let closePos = gt + 1;
    let closeStart = -1;
    while (closePos < src.length) {
      const candidate = lower.indexOf(closeNeedle, closePos);
      if (candidate === -1) break;
      const afterClose = lower[candidate + closeNeedle.length] || '';
      if (!afterClose || /[\s>]/.test(afterClose)) {
        closeStart = candidate;
        break;
      }
      closePos = candidate + closeNeedle.length;
    }
    if (closeStart === -1) return '';
    return src.slice(gt + 1, closeStart);
  }
  return '';
}

/**
 * Extracts the inner HTML of the first balanced element matching `tagName` and optional class regex (O(n)).
 */
function extractBalancedHtmlElement(html, tagName, classPattern = null) {
  const src = String(html || '');
  const lower = src.toLowerCase();
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}`;
  let searchPos = 0;

  while (searchPos < src.length) {
    const start = lower.indexOf(openToken, searchPos);
    if (start === -1) return null;
    const nextCh = lower[start + openToken.length] || '';
    if (nextCh && !/[\s/>]/.test(nextCh)) {
      searchPos = start + openToken.length;
      continue;
    }
    const openEnd = findHtmlTagEndLinear(src, start + openToken.length);
    if (openEnd === -1) return null;
    const openTag = src.slice(start, openEnd + 1);

    if (classPattern) {
      const clsVal = extractAttrFromTagStr(src.slice(start + openToken.length, openEnd), 'class');
      if (!classPattern.test(clsVal)) {
        searchPos = openEnd + 1;
        continue;
      }
    }

    // Walk forward tracking nested <tagName> depth
    let depth = 1;
    let pos = openEnd + 1;
    while (pos < src.length && depth > 0) {
      const nextOpen = lower.indexOf(openToken, pos);
      const nextClose = lower.indexOf(closeToken, pos);
      if (nextClose === -1) return null;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const nc = lower[nextOpen + openToken.length] || '';
        const oe = findHtmlTagEndLinear(src, nextOpen + openToken.length);
        if (oe === -1) return null;
        if ((!nc || /[\s/>]/.test(nc)) && !src.slice(nextOpen, oe + 1).endsWith('/>')) {
          depth += 1;
        }
        pos = oe + 1;
      } else {
        const ce = src.indexOf('>', nextClose + closeToken.length);
        if (ce === -1) return null;
        depth -= 1;
        if (depth === 0) {
          return {
            start,
            end: ce + 1,
            innerHtml: src.slice(openEnd + 1, nextClose),
            outerHtml: src.slice(start, ce + 1),
          };
        }
        pos = ce + 1;
      }
    }
    return null;
  }
  return null;
}

function extractMetaContent(headHtml, attrName, attrValue) {
  const src = String(headHtml || '');
  const lower = src.toLowerCase();
  const targetName = String(attrName || '').toLowerCase();
  const targetVal = String(attrValue || '').toLowerCase();
  let pos = 0;
  while (pos < src.length) {
    const start = lower.indexOf('<meta', pos);
    if (start === -1) break;
    const after = lower[start + 5] || '';
    if (after && !/[\s/>]/.test(after)) {
      pos = start + 5;
      continue;
    }
    const gt = findHtmlTagEndLinear(src, start + 5);
    if (gt === -1) break;
    const tagAttrs = src.slice(start + 5, gt);
    pos = gt + 1;
    const val = extractAttrFromTagStr(tagAttrs, targetName).trim().toLowerCase();
    if (val !== targetVal) continue;
    const contentVal = extractAttrFromTagStr(tagAttrs, 'content');
    if (contentVal) return decodeBasicStaticHtmlEntities(contentVal).trim();
  }
  return '';
}

function extractCanonicalHref(headHtml) {
  const src = String(headHtml || '');
  const lower = src.toLowerCase();
  let pos = 0;
  while (pos < src.length) {
    const start = lower.indexOf('<link', pos);
    if (start === -1) break;
    const after = lower[start + 5] || '';
    if (after && !/[\s/>]/.test(after)) {
      pos = start + 5;
      continue;
    }
    const gt = findHtmlTagEndLinear(src, start + 5);
    if (gt === -1) break;
    const tagAttrs = src.slice(start + 5, gt);
    pos = gt + 1;
    const relVal = extractAttrFromTagStr(tagAttrs, 'rel').trim().toLowerCase();
    if (relVal !== 'canonical') continue;
    const hrefVal = extractAttrFromTagStr(tagAttrs, 'href');
    if (hrefVal) return decodeBasicStaticHtmlEntities(hrefVal).trim();
  }
  return '';
}

/**
 * Parses a standalone static HTML blog article (e.g. `blog/<slug>/index.html`) into a
 * normalized Vyplo post entry with 0 SEO / JSON-LD loss.
 */
export function parseStaticHtmlArticle(
  rawHtml,
  { slug = '', blogPrefix = 'blog', defaultLang = 'en', fallbackCategory = '' } = {}
) {
  const src = String(rawHtml || '');
  const safeDefaultLang = ADMIN_LANGS.includes(String(defaultLang || '').toLowerCase())
    ? String(defaultLang).toLowerCase()
    : 'en';
  const cleanPrefix = String(blogPrefix || 'blog').replace(/^\/+|\/+$/g, '') || 'blog';

  const rawHtmlLang = findOpenTagAttrLinear(src.slice(0, 4096), 'html', 'lang').split('-')[0].toLowerCase();
  const lang = ADMIN_LANGS.includes(rawHtmlLang) ? rawHtmlLang : safeDefaultLang;

  const headEnd = src.toLowerCase().indexOf('</head>');
  const headHtml = headEnd !== -1 ? src.slice(0, headEnd) : src.slice(0, 16384);

  const rawTitleInner = extractFirstMatchingElementHtmlLinear(headHtml, ['title']);
  const rawSeoTitle = rawTitleInner ? decodeBasicStaticHtmlEntities(rawTitleInner).replace(/\s+/g, ' ').trim() : '';
  const seoDescription = extractMetaContent(headHtml, 'name', 'description');
  const ogTitle = extractMetaContent(headHtml, 'property', 'og:title');
  const ogDesc = extractMetaContent(headHtml, 'property', 'og:description');
  const ogImage = extractMetaContent(headHtml, 'property', 'og:image');
  const metaKeywords = extractMetaContent(headHtml, 'name', 'keywords');
  const metaSection = extractMetaContent(headHtml, 'property', 'article:section');
  const metaRobots = extractMetaContent(headHtml, 'name', 'robots');
  const canonicalUrl = cleanCanonicalUrl(extractCanonicalHref(headHtml));

  // Extract ALL JSON-LD blocks (including @graph Article, HowTo, FAQPage, Recipe, etc.)
  const ldExtracted = extractJsonLdScriptsLinear(src);
  const ldNodes = [];
  for (const scriptText of ldExtracted.payloads || []) {
    for (const node of collectJsonLdNodesFromCandidate(scriptText)) {
      ldNodes.push(node);
    }
  }
  const articleNode = ldNodes.find((n) => {
    const t = Array.isArray(n['@type']) ? String(n['@type'][0] || '') : String(n['@type'] || '');
    return /^(?:article|blogposting|newsarticle|techarticle)$/i.test(t.trim());
  });
  const schemaRes = normalizeImportedSchema(ldExtracted.payloads || []);

  // Extract main <article> & body HTML
  const articleEl = extractBalancedHtmlElement(src, 'article', null);
  const articleHtml = articleEl ? articleEl.innerHtml : src;
  const bodyEl =
    extractBalancedHtmlElement(articleHtml, 'div', /\b(?:article-body|post-content|entry-content|post-body|article-content|prose)\b/i) ||
    extractBalancedHtmlElement(src, 'div', /\b(?:article-body|post-content|entry-content|post-body|article-content)\b/i);

  let rawBodyHtml = '';
  if (bodyEl) {
    rawBodyHtml = bodyEl.innerHtml;
  } else {
    rawBodyHtml = articleHtml;
    const hdr = extractBalancedHtmlElement(rawBodyHtml, 'header', null);
    if (hdr) rawBodyHtml = rawBodyHtml.slice(0, hdr.start) + rawBodyHtml.slice(hdr.end);
    const nav = extractBalancedHtmlElement(rawBodyHtml, 'nav', null);
    if (nav) rawBodyHtml = rawBodyHtml.slice(0, nav.start) + rawBodyHtml.slice(nav.end);
  }

  // Normalize sibling relative blog links (`../other-post/` -> `/blog/other-post/`)
  rawBodyHtml = rawBodyHtml.replace(
    /\bhref\s*=\s*(["'])\.\.\/([a-zA-Z0-9_-][^"']*)\1/gi,
    (_, q, target) => `href=${q}/${cleanPrefix}/${target.replace(/^\/+/, '')}${q}`
  );
  // Strip embedded <script> / <style> tags linearly before sanitizeHtml (O(n) ReDoS-proof)
  rawBodyHtml = stripTagBlocksLinear(
    stripTagBlocksLinear(extractJsonLdScriptsLinear(rawBodyHtml).strippedText, 'script'),
    'style'
  );

  const bodyHtml = sanitizeHtml(rawBodyHtml).trim() || '<p></p>';

  // Extract clean H1 title, excerpt, category, date, and author from <article> linearly (ReDoS-proof)
  const h1Inner = extractFirstMatchingElementHtmlLinear(articleHtml, ['h1']);
  const h1Title = h1Inner ? decodeBasicStaticHtmlEntities(stripHtmlToText(h1Inner)).trim() : '';
  const cleanTitle = cleanText(
    h1Title ||
      articleNode?.headline ||
      ogTitle ||
      rawSeoTitle.replace(/\s*[|\u2014\u2013-]\s*[^|\u2014\u2013-]+$/, '').trim() ||
      slug ||
      'Untitled',
    240
  );

  const excerptInner = extractFirstMatchingElementHtmlLinear(
    articleHtml,
    ['p'],
    /\b(?:article-excerpt|post-excerpt|excerpt|lead)\b/i
  );
  const summary = cleanText(
    (excerptInner ? decodeBasicStaticHtmlEntities(stripHtmlToText(excerptInner)) : '') ||
      seoDescription ||
      ogDesc ||
      articleNode?.description ||
      '',
    500
  );

  const catInner = extractFirstMatchingElementHtmlLinear(
    articleHtml,
    ['span', 'a', 'div'],
    /\b(?:article-category|post-category|category-badge|category)\b/i
  );
  const rawCategory = cleanText(
    (catInner ? decodeBasicStaticHtmlEntities(stripHtmlToText(catInner)) : '') ||
      metaSection ||
      (Array.isArray(articleNode?.articleSection) ? articleNode.articleSection[0] : articleNode?.articleSection) ||
      fallbackCategory ||
      '',
    100
  );
  const categories = rawCategory ? [rawCategory] : [];

  const rawDate =
    findOpenTagAttrLinear(articleHtml, 'time', 'datetime') ||
    (typeof articleNode?.datePublished === 'string' ? articleNode.datePublished : '') ||
    '';
  const publishedAt = normalizeImportedTimestamp(rawDate);

  const authorInner = extractFirstMatchingElementHtmlLinear(articleHtml, ['div', 'span', 'a', 'p'], /\bauthor-name\b/i);
  const authorName = cleanText(
    (typeof articleNode?.author?.name === 'string' ? articleNode.author.name : '') ||
      (authorInner ? decodeBasicStaticHtmlEntities(stripHtmlToText(authorInner)) : ''),
    120
  );

  const finalSlug = slugify(slug || cleanTitle, detectScriptSlugLang(slug || cleanTitle, lang)).slice(0, 120) || 'untitled';
  const robotsFlags = mergeRobotsDirectives(metaRobots);
  const rawKw = metaKeywords || (Array.isArray(articleNode?.keywords) ? articleNode.keywords[0] : typeof articleNode?.keywords === 'string' ? articleNode.keywords.split(',')[0] : '');

  return {
    post_type: 'post',
    status: 'published',
    lang,
    slug: finalSlug,
    title: cleanTitle,
    subtitle: '',
    summary,
    body_html: bodyHtml,
    seo_title: cleanText(rawSeoTitle || cleanTitle, 200),
    seo_description: cleanText(seoDescription || ogDesc || summary, 320),
    focus_keyword: cleanText(rawKw, 120),
    canonical_url: canonicalUrl,
    og_title: cleanText(ogTitle || rawSeoTitle || cleanTitle, 200),
    og_description: cleanText(ogDesc || seoDescription || summary, 320),
    robots_noindex: robotsFlags.noindex,
    robots_nofollow: robotsFlags.nofollow,
    robots_noarchive: robotsFlags.noarchive,
    robots_nosnippet: robotsFlags.nosnippet,
    featured_image_url: cleanStaticArticleImageUrl(ogImage),
    old_path: '',
    categories,
    tags: [],
    author_name: authorName,
    schema_type: schemaRes.schema_type,
    schema_data_json: schemaRes.schema_data_json,
    published_at: publishedAt,
  };
}

// ============================================================================
// 3. Upgraded Ghost JSON Exporter Parser (Tags, Canonical, OG, JSON-LD)
// ============================================================================

export function parseGhostExportJson(rawJson, { defaultLang = 'en' } = {}) {
  const parsed = typeof rawJson === 'string' ? safeJsonParse(rawJson) : stripForbiddenKeysDeep(rawJson, 0);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid Ghost JSON export');
  }
  const root = Array.isArray(parsed?.db) ? parsed.db[0]?.data : parsed?.data || parsed;
  const rawPosts = Array.isArray(root?.posts) ? root.posts : [];
  if (!rawPosts.length) {
    throw new Error('No posts found in Ghost JSON export (expected db[0].data.posts)');
  }

  // Build tag lookup from root.tags + root.posts_tags
  const tagById = new Map();
  if (Array.isArray(root?.tags)) {
    for (const t of root.tags) {
      if (!t || typeof t !== 'object' || t.id === undefined || t.id === null) continue;
      const name = cleanText(t.name, 100);
      if (!name || name.startsWith('#') || t.visibility === 'internal') continue;
      tagById.set(String(t.id), name);
    }
  }

  const postTagsMap = new Map();
  if (Array.isArray(root?.posts_tags)) {
    const sortedLinks = [...root.posts_tags].sort((a, b) => Number(a?.sort_order ?? 0) - Number(b?.sort_order ?? 0));
    for (const pt of sortedLinks) {
      if (!pt || typeof pt !== 'object') continue;
      const pid = String(pt.post_id ?? '');
      const tid = String(pt.tag_id ?? '');
      const tagName = tagById.get(tid);
      if (!pid || !tagName) continue;
      if (!postTagsMap.has(pid)) postTagsMap.set(pid, []);
      const arr = postTagsMap.get(pid);
      if (!arr.includes(tagName)) arr.push(tagName);
    }
  }

  // Ghost v3/v4/v5 stores extended SEO meta in root.posts_meta
  const postMetaMap = new Map();
  if (Array.isArray(root?.posts_meta)) {
    for (const pm of root.posts_meta) {
      if (pm && typeof pm === 'object' && pm.post_id !== undefined && pm.post_id !== null) {
        postMetaMap.set(String(pm.post_id), pm);
      }
    }
  }

  // Resolve site origin for Ghost 4/5 __GHOST_URL__ placeholder rewriting
  let ghostSiteOrigin = '';
  if (Array.isArray(root?.settings)) {
    const urlSetting = root.settings.find((s) => s && (s.key === 'url' || s.key === 'site_url') && typeof s.value === 'string');
    if (urlSetting?.value && /^https?:\/\//i.test(urlSetting.value)) {
      try { ghostSiteOrigin = new URL(urlSetting.value).origin; } catch {}
    }
  }
  if (!ghostSiteOrigin) {
    for (const rp of rawPosts) {
      if (typeof rp?.url === 'string' && /^https?:\/\//i.test(rp.url)) {
        try { ghostSiteOrigin = new URL(rp.url).origin; break; } catch {}
      }
    }
  }
  const rewriteGhostUrl = (val) => {
    const str = String(val || '');
    if (!str.includes('__GHOST_URL__')) return str;
    return ghostSiteOrigin
      ? str.replace(/__GHOST_URL__/g, ghostSiteOrigin)
      : str.replace(/__GHOST_URL__\//g, '/').replace(/__GHOST_URL__/g, '/');
  };

  const entries = [];
  for (const p of rawPosts.slice(0, MAX_IMPORT_ITEMS)) {
    if (!p || typeof p !== 'object') continue;
    const title = cleanText(p.title, 260);
    if (!title) continue;
    const pm = p.id !== undefined && p.id !== null ? postMetaMap.get(String(p.id)) : null;

    const postType = p.type === 'page' || p.page === 1 || p.page === true ? 'page' : 'post';
    const rawSt = String(p.status || 'draft').toLowerCase();
    const status = rawSt === 'published' ? 'published' : rawSt === 'scheduled' ? 'scheduled' : 'draft';

    // Extract JSON-LD from codeinjection_head, codeinjection_foot, raw html, and Mobiledoc/Lexical HTML cards BEFORE sanitizing
    const rawHeadInj = rewriteGhostUrl(p.codeinjection_head || pm?.codeinjection_head || '');
    const rawFootInj = rewriteGhostUrl(p.codeinjection_foot || pm?.codeinjection_foot || '');
    const headLd = extractJsonLdScriptsLinear(rawHeadInj);
    const footLd = extractJsonLdScriptsLinear(rawFootInj);
    const htmlLd = typeof p.html === 'string' ? extractJsonLdScriptsLinear(rewriteGhostUrl(p.html)) : { payloads: [], strippedText: '' };
    const extraCardPayloads = [];
    if (!p.html && p.mobiledoc) {
      const parsedMd = typeof p.mobiledoc === 'string' ? safeJsonParse(p.mobiledoc) : p.mobiledoc;
      if (parsedMd && Array.isArray(parsedMd.cards)) {
        for (const c of parsedMd.cards.slice(0, 100)) {
          if (Array.isArray(c) && String(c[0] || '').toLowerCase() === 'html' && typeof c[1]?.html === 'string') {
            extraCardPayloads.push(...extractJsonLdScriptsLinear(rewriteGhostUrl(c[1].html)).payloads);
          }
        }
      }
    }
    const schemaRes = normalizeImportedSchema([...headLd.payloads, ...footLd.payloads, ...htmlLd.payloads, ...extraCardPayloads]);

    let htmlSource = '<p></p>';
    if (typeof p.html === 'string' && p.html.trim()) {
      htmlSource = sanitizeHtml(rewriteGhostUrl(htmlLd.strippedText || p.html));
    } else if (p.lexical) {
      const lexRaw = typeof p.lexical === 'string' ? rewriteGhostUrl(p.lexical) : p.lexical;
      const lexHtml = lexicalToHtml(lexRaw);
      htmlSource = rewriteGhostUrl(lexHtml) || '<p></p>';
    } else if (p.mobiledoc) {
      const mdRaw = typeof p.mobiledoc === 'string' ? rewriteGhostUrl(p.mobiledoc) : p.mobiledoc;
      const mobiledocHtml = mobiledocToHtml(mdRaw);
      htmlSource = rewriteGhostUrl(mobiledocHtml) || '<p></p>';
    } else if (typeof p.plaintext === 'string' && p.plaintext.trim()) {
      htmlSource = markdownToHtml(rewriteGhostUrl(p.plaintext));
    }

    const slug = slugify(p.slug || title, detectScriptSlugLang(p.slug || title, defaultLang)) || `ghost-${entries.length + 1}`;
    const summary = cleanText(p.custom_excerpt || p.excerpt || p.meta_description || pm?.meta_description || '', 500);
    const ogTitle = cleanText(p.og_title || pm?.og_title || '', 260);
    const ogDescription = cleanText(p.og_description || pm?.og_description || '', 320);
    const seoTitle = cleanText(p.meta_title || pm?.meta_title || ogTitle || '', 260);
    const seoDescription = cleanText(p.meta_description || pm?.meta_description || ogDescription || summary || '', 320);
    const canonicalUrl = cleanCanonicalUrl(rewriteGhostUrl(p.canonical_url || pm?.canonical_url || ''));
    const rawFeatImg = rewriteGhostUrl(p.feature_image || p.featured_image || '');
    const featuredImageUrl = cleanSafeMediaUrl(rawFeatImg) || cleanStaticArticleImageUrl(rawFeatImg);
    const oldPath = normalizeOldPath(rewriteGhostUrl(p.url || `/${slug}/`));
    const headMetaRobots = extractMetaRobotsFromHtmlLinear(rawHeadInj);
    const robotsFlags = mergeRobotsDirectives(p, pm, headMetaRobots);

    // Combine posts_tags join table + inline p.tags / p.primary_tag
    const joinedTags = p.id !== undefined && p.id !== null ? postTagsMap.get(String(p.id)) || [] : [];
    const inlineTags = normalizeTermList(p.tags);
    const primaryTag = p.primary_tag ? normalizeTermList([p.primary_tag]) : [];
    const mergedTags = normalizeTermList([...primaryTag, ...joinedTags, ...inlineTags]);

    entries.push({
      post_type: postType,
      status,
      lang: defaultLang,
      slug,
      title,
      summary,
      body_html: htmlSource,
      seo_title: seoTitle,
      seo_description: seoDescription,
      og_title: ogTitle,
      og_description: ogDescription,
      canonical_url: canonicalUrl,
      focus_keyword: '',
      robots_noindex: robotsFlags.noindex,
      robots_nofollow: robotsFlags.nofollow,
      robots_noarchive: robotsFlags.noarchive,
      robots_nosnippet: robotsFlags.nosnippet,
      featured_image_url: featuredImageUrl,
      old_path: oldPath,
      categories: [],
      tags: mergedTags,
      schema_type: schemaRes.schema_type,
      schema_data_json: schemaRes.schema_data_json,
      published_at: normalizeImportedTimestamp(p.published_at),
    });
  }
  return entries;
}

// ============================================================================
// 4. Sanity NDJSON Importer (Portable Text, Image Assets, SEO, JSON-LD)
// ============================================================================

const SANITY_NON_CONTENT_TYPES = new Set([
  'category',
  'categories',
  'tag',
  'tags',
  'topic',
  'author',
  'person',
  'sitesettings',
  'settings',
  'navigation',
  'menu',
  'redirect',
  'redirects',
]);

const SANITY_CONTENT_TYPES = new Set([
  'post',
  'posts',
  'article',
  'articles',
  'blog',
  'blogpost',
  'page',
  'pages',
  'doc',
  'docs',
  'guide',
  'news',
  'story',
]);

function parseSanityNdjsonContext(rawText) {
  const src = String(rawText || '').replace(/^\uFEFF/, '');
  if (byteLengthOf(src) > MAX_IMPORT_TEXT_BYTES) {
    throw new Error('Sanity NDJSON export exceeds 5 MB limit');
  }
  const lines = src.split(/\r?\n/);
  const docs = [];
  const assetMap = new Map();
  const termMap = new Map();
  let validJsonLines = 0;

  for (let i = 0; i < Math.min(lines.length, MAX_NDJSON_LINES); i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const obj = safeJsonParse(line);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    validJsonLines += 1;

    const docType = String(obj._type || '');
    const docId = String(obj._id || '');

    if (docType === 'sanity.imageAsset' && docId && typeof obj.url === 'string') {
      const safeUrl = cleanSafeMediaUrl(obj.url);
      if (safeUrl) assetMap.set(docId, safeUrl);
      continue;
    }

    const lowerType = docType.toLowerCase();
    if (['category', 'categories', 'tag', 'tags', 'topic'].includes(lowerType) && docId) {
      const name = cleanText(obj.title || obj.name || obj.label, 100);
      if (name) termMap.set(docId, { name, taxonomy: lowerType.startsWith('tag') ? 'tag' : 'category' });
      continue;
    }

    docs.push(obj);
  }

  return { docs, assetMap, termMap, validJsonLines };
}

export function parseSanityNdjson(rawText = '', { defaultLang = 'en' } = {}) {
  const src = String(rawText || '').trim();
  if (!src) return [];

  const { docs, assetMap, termMap, validJsonLines } = parseSanityNdjsonContext(src);
  if (validJsonLines === 0) {
    throw new Error('Invalid Sanity NDJSON export: no valid JSON lines found');
  }

  const entries = [];
  for (const doc of docs) {
    if (entries.length >= MAX_IMPORT_ITEMS) break;
    const docType = String(doc._type || '');
    const lowerType = docType.toLowerCase();
    const docId = String(doc._id || '');

    if (docType.startsWith('sanity.') || docType.startsWith('system.') || docType.startsWith('_.') || docId.startsWith('_.')) continue;
    if (SANITY_NON_CONTENT_TYPES.has(lowerType)) continue;

    const isKnownContent = SANITY_CONTENT_TYPES.has(lowerType);
    const hasTitleAndBody = typeof doc.title === 'string' && doc.title.trim() && (doc.body !== undefined || doc.content !== undefined);
    if (!isKnownContent && !hasTitleAndBody) continue;

    const title = cleanText(doc.title || doc.name || doc.headline, 260);
    if (!title) continue;

    const postType = /^pages?$/i.test(docType) ? 'page' : 'post';
    const isDraftId = docId.startsWith('drafts.');
    const status = isDraftId
      ? 'draft'
      : doc.status !== undefined
        ? normalizeStatus(doc.status, 'published')
        : isTrueBool(doc.draft) || isTrueBool(doc.isDraft)
          ? 'draft'
          : 'published';

    const rawSlug =
      typeof doc.slug === 'string'
        ? doc.slug
        : typeof doc.slug?.current === 'string'
          ? doc.slug.current
          : '';
    const lang = ADMIN_LANGS.includes(String(doc.language || doc.lang || '').toLowerCase())
      ? String(doc.language || doc.lang).toLowerCase()
      : defaultLang;
    const slug = slugify(rawSlug || title, lang) || `sanity-${entries.length + 1}`;

    const rawBody = doc.body ?? doc.content ?? doc.richText ?? [];
    let bodyHtml = '';
    let embeddedSchemas = [];
    if (typeof rawBody === 'string') {
      const ld = extractJsonLdScriptsLinear(rawBody);
      embeddedSchemas = ld.payloads;
      bodyHtml = richValueToHtml(ld.strippedText, assetMap);
    } else if (Array.isArray(rawBody)) {
      bodyHtml = portableTextToHtml(rawBody, assetMap);
    } else {
      bodyHtml = richValueToHtml(rawBody, assetMap);
    }

    const summary = cleanText(doc.excerpt || doc.summary || doc.description, 500);
    const seo = doc.seo && typeof doc.seo === 'object' ? doc.seo : doc.metadata && typeof doc.metadata === 'object' ? doc.metadata : {};
    const seoTitle = cleanText(seo.metaTitle || seo.title || seo.seoTitle || doc.metaTitle || doc.seoTitle, 260);
    const seoDescription = cleanText(
      seo.metaDescription || seo.description || seo.seoDescription || doc.metaDescription || doc.seoDescription || summary,
      320
    );
    const canonicalUrl = cleanCanonicalUrl(seo.canonicalUrl || seo.canonical || doc.canonicalUrl || doc.canonical || '');
    const focusKeyword = cleanText(seo.focusKeyword || seo.keyword || doc.focusKeyword || '', 120);
    const robotsFlags = mergeRobotsDirectives(seo, doc);
    const robotsNoindex = robotsFlags.noindex;

    const featuredImageUrl = extractImageUrl(
      doc.mainImage || doc.coverImage || doc.featuredImage || doc.heroImage || doc.image || seo.ogImage || '',
      assetMap
    );
    const categories = normalizeTermList(doc.categories ?? doc.category, termMap);
    const tags = normalizeTermList(doc.tags ?? doc.tag, termMap);
    const oldPath = normalizeOldPath(doc.oldPath || doc.old_path || doc.permalink || doc.pathname || (rawSlug ? `/${rawSlug}` : ''));

    const schemaCandidates = [];
    if (doc.schema) schemaCandidates.push(doc.schema);
    if (doc.jsonLd || doc.json_ld) schemaCandidates.push(doc.jsonLd || doc.json_ld);
    if (seo.schema || seo.jsonLd) schemaCandidates.push(seo.schema || seo.jsonLd);
    for (const s of embeddedSchemas) schemaCandidates.push(s);
    const schemaRes = normalizeImportedSchema(schemaCandidates, doc.schemaType || doc.schema_type || '');

    const publishedAt = doc.publishedAt || doc.published_at || doc._createdAt || null;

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
      robots_nofollow: robotsFlags.nofollow,
      robots_noarchive: robotsFlags.noarchive,
      robots_nosnippet: robotsFlags.nosnippet,
      featured_image_url: featuredImageUrl,
      old_path: oldPath,
      categories,
      tags,
      schema_type: schemaRes.schema_type,
      schema_data_json: schemaRes.schema_data_json,
      published_at: normalizeImportedTimestamp(publishedAt),
    });
  }

  return entries;
}

// ============================================================================
// 5. Universal Smart JSON / NDJSON / CSV Importer
//    (Payload, Strapi, Directus, Contentful, EmDash, Substack, Postgres/Supabase)
// ============================================================================

/**
 * Strict O(n) RFC 4180 CSV parser: supports quoted fields, escaped `""`, multiline values, max 500 rows.
 */
export function parseCsvText(rawCsv = '') {
  const src = String(rawCsv || '').replace(/^\uFEFF/, '');
  if (!src.trim()) return [];
  if (byteLengthOf(src) > MAX_IMPORT_TEXT_BYTES) {
    throw new Error('CSV export exceeds 5 MB limit');
  }

  const rows = [];
  let curRow = [];
  let curField = '';
  let inQuotes = false;
  const len = src.length;
  let i = 0;

  // Detect delimiter from first unquoted line (',' default; ';' fallback if header has no comma)
  let delimiter = ',';
  const firstNl = src.indexOf('\n');
  const firstLine = firstNl === -1 ? src : src.slice(0, firstNl);
  if (!firstLine.includes(',') && firstLine.includes(';')) {
    delimiter = ';';
  }

  while (i < len) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && src[i + 1] === '"') {
          curField += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        curField += ch;
        i += 1;
      }
    } else {
      if (ch === '"' && curField.length === 0) {
        inQuotes = true;
        i += 1;
      } else if (ch === delimiter) {
        curRow.push(curField);
        curField = '';
        i += 1;
      } else if (ch === '\r' || ch === '\n') {
        curRow.push(curField);
        curField = '';
        if (ch === '\r' && i + 1 < len && src[i + 1] === '\n') i += 2;
        else i += 1;
        if (curRow.some((cell) => cell.trim() !== '')) {
          rows.push(curRow);
          if (rows.length >= MAX_IMPORT_ITEMS + 1) break;
        }
        curRow = [];
      } else {
        curField += ch;
        i += 1;
      }
    }
  }

  if (rows.length < MAX_IMPORT_ITEMS + 1 && (curField.length > 0 || curRow.length > 0)) {
    curRow.push(curField);
    if (curRow.some((cell) => cell.trim() !== '')) {
      rows.push(curRow);
    }
  }

  if (rows.length < 2) return [];

  const rawHeaders = rows[0].map((h, idx) => {
    const clean = cleanText(h, 80);
    if (!clean || FORBIDDEN_KEYS.has(clean)) return `col_${idx + 1}`;
    return clean;
  });

  // Deduplicate headers cleanly
  const headerCounts = new Map();
  const headers = rawHeaders.map((h) => {
    const count = headerCounts.get(h) || 0;
    headerCounts.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });

  const objects = [];
  for (let r = 1; r < rows.length && objects.length < MAX_IMPORT_ITEMS; r++) {
    const cells = rows[r];
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const k = headers[c];
      if (FORBIDDEN_KEYS.has(k)) continue;
      obj[k] = cells[c] !== undefined ? cells[c] : '';
    }
    objects.push(obj);
  }
  return objects;
}

function isRichTextAstObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  if (val.root && Array.isArray(val.root.children)) return true; // Lexical
  if (val.nodeType === 'document' && Array.isArray(val.content)) return true; // Contentful
  if (typeof val._type === 'string' && ['block', 'image', 'code'].includes(val._type)) return true; // Sanity
  if (Array.isArray(val.children) && val.children.length > 0 && typeof val.children[0] === 'object') return true; // Slate wrapper
  return false;
}

function unwrapContentfulLocaleValue(val, defaultLang = 'en') {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return val;
  if (isRichTextAstObject(val) || val.sys || val.fields) return val;
  const keys = Object.keys(val).filter((k) => !FORBIDDEN_KEYS.has(k));
  if (!keys.length) return val;
  const looksLikeLocaleMap = keys.every((k) => /^[a-z]{2}(?:-[A-Za-z0-9]{2,8})?$/i.test(k));
  if (!looksLikeLocaleMap) return val;

  const pref = String(defaultLang || 'en').toLowerCase();
  const exact = keys.find((k) => k.toLowerCase() === pref);
  if (exact) return val[exact];
  const prefix = keys.find((k) => k.toLowerCase().startsWith(`${pref}-`));
  if (prefix) return val[prefix];
  const enMatch = keys.find((k) => k.toLowerCase().startsWith('en'));
  if (enMatch) return val[enMatch];
  return val[keys[0]];
}

function flattenRecord(item, format, { defaultLang = 'en', assetMap = null } = {}) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const out = {};

  if (format === 'contentful' && item.fields && typeof item.fields === 'object' && !Array.isArray(item.fields)) {
    if (item.sys && typeof item.sys === 'object') {
      if (item.sys.id) out.id = item.sys.id;
      if (item.sys.contentType?.sys?.id) out.contentType = item.sys.contentType.sys.id;
      if (item.sys.publishedAt || item.sys.firstPublishedAt) {
        out.publishedAt = item.sys.publishedAt || item.sys.firstPublishedAt;
      } else if (item.sys.createdAt) {
        out.createdAt = item.sys.createdAt;
      }
      if (item.sys.publishedVersion !== undefined) {
        out.status = Number(item.sys.publishedVersion) > 0 ? 'published' : 'draft';
      }
    }
    for (const k of Object.keys(item.fields)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      const unwrapped = unwrapContentfulLocaleValue(item.fields[k], defaultLang);
      if (unwrapped && typeof unwrapped === 'object' && unwrapped.sys?.linkType === 'Asset' && unwrapped.sys?.id && assetMap) {
        const resolved = resolveAssetUrlFromMap(unwrapped.sys.id, assetMap);
        out[k] = resolved || unwrapped;
      } else {
        out[k] = unwrapped;
      }
    }
    return out;
  }

  // Unwrap Strapi v4 `.attributes` wrapper unconditionally (supports pure v4 AND mixed v4+v5 arrays)
  if (item.attributes && typeof item.attributes === 'object' && !Array.isArray(item.attributes)) {
    if (item.id !== undefined) out.id = item.id;
    if (item.documentId !== undefined) out.documentId = item.documentId;
    for (const k of Object.keys(item.attributes)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = item.attributes[k];
    }
    return out;
  }

  for (const k of Object.keys(item)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = item[k];
  }
  return out;
}

function detectAndExtractUniversalRecords(rawText, { filename = '', format = 'auto', defaultLang = 'en' } = {}) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  if (!text.trim()) {
    return { ok: false, error: 'Import content is empty' };
  }
  if (byteLengthOf(text) > MAX_IMPORT_TEXT_BYTES) {
    return { ok: false, error: 'Import payload exceeds 5 MB limit' };
  }

  const trimmed = text.trim();
  const lowerFile = String(filename || '').toLowerCase();
  const assetMap = new Map();
  let termMap = null;
  let detectedFormat = format && format !== 'auto' ? String(format) : '';
  let rawRecords = [];

  const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  let parsedJson = null;
  if (looksLikeJson && !['generic_csv', 'substack_csv', 'sanity_ndjson', 'generic_ndjson'].includes(detectedFormat)) {
    parsedJson = safeJsonParse(trimmed);
  }

  if (parsedJson !== null && typeof parsedJson === 'object') {
    // 1. Ghost JSON
    const ghostRoot = Array.isArray(parsedJson.db) ? parsedJson.db[0]?.data : parsedJson.meta?.exported_on ? parsedJson.data : null;
    if (ghostRoot && Array.isArray(ghostRoot.posts)) {
      detectedFormat = detectedFormat || 'ghost';
      rawRecords = ghostRoot.posts.slice(0, MAX_IMPORT_ITEMS);
    }
    // 2. Contentful JSON (full CMA/CDA with `sys` OR simplified `{ items: [{ fields: {...} }] }`)
    else if (
      (parsedJson.sys?.type === 'Array' && Array.isArray(parsedJson.items)) ||
      (Array.isArray(parsedJson.entries) &&
        parsedJson.entries.some((e) => e && typeof e === 'object' && e.fields && typeof e.fields === 'object' && !Array.isArray(e.fields))) ||
      (Array.isArray(parsedJson.items) &&
        parsedJson.items.some((e) => e && typeof e === 'object' && e.fields && typeof e.fields === 'object' && !Array.isArray(e.fields)))
    ) {
      detectedFormat = detectedFormat || 'contentful';
      const assets = parsedJson.includes?.Asset || parsedJson.assets || [];
      if (Array.isArray(assets)) {
        for (const a of assets) {
          const aid = a?.sys?.id;
          const fileField = unwrapContentfulLocaleValue(a?.fields?.file, defaultLang);
          const url = cleanSafeMediaUrl(fileField?.url || '');
          const titleVal = unwrapContentfulLocaleValue(a?.fields?.title, defaultLang);
          const descVal = unwrapContentfulLocaleValue(a?.fields?.description, defaultLang);
          const alt = cleanText(titleVal || descVal || '', 300);
          if (aid && url) assetMap.set(String(aid), alt ? { url, alt } : url);
        }
      }
      rawRecords = (parsedJson.items || parsedJson.entries || []).slice(0, MAX_IMPORT_ITEMS);
    }
    // 3. Payload JSON (`{ docs: [...] }` or array with Lexical/Payload `_status`)
    else if (
      Array.isArray(parsedJson.docs) &&
      (parsedJson.totalDocs !== undefined ||
        parsedJson.pagingCounter !== undefined ||
        parsedJson.hasNextPage !== undefined ||
        parsedJson.limit !== undefined ||
        parsedJson.docs.some((d) => d && (d._status !== undefined || Object.values(d).some((v) => v?.root?.children))))
    ) {
      detectedFormat = detectedFormat || 'payload';
      rawRecords = parsedJson.docs.slice(0, MAX_IMPORT_ITEMS);
    }
    // 4. Strapi JSON (v4 `{ data: [{ id, attributes }] }`, v5 `{ data: [{ documentId }] }`, or mixed v4+v5 arrays)
    else if (
      (Array.isArray(parsedJson.data) &&
        parsedJson.data.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            !Array.isArray(item) &&
            ((item.attributes && typeof item.attributes === 'object' && !Array.isArray(item.attributes)) ||
              typeof item.documentId === 'string')
        )) ||
      (Array.isArray(parsedJson) &&
        parsedJson.some(
          (item) =>
            item &&
            typeof item === 'object' &&
            !Array.isArray(item) &&
            ((item.attributes && typeof item.attributes === 'object' && !Array.isArray(item.attributes)) ||
              typeof item.documentId === 'string')
        ))
    ) {
      detectedFormat = detectedFormat || 'strapi';
      rawRecords = (Array.isArray(parsedJson) ? parsedJson : parsedJson.data).slice(0, MAX_IMPORT_ITEMS);
    }
    // 5. Directus JSON (`{ data: [...] }`)
    else if (Array.isArray(parsedJson.data)) {
      detectedFormat = detectedFormat || 'directus';
      rawRecords = parsedJson.data.slice(0, MAX_IMPORT_ITEMS);
    }
    // 5b. Wrangler D1 CLI JSON (`[{ results: [...], success: true }]`)
    else if (
      Array.isArray(parsedJson) &&
      parsedJson.length > 0 &&
      parsedJson.every(
        (stmt) =>
          stmt &&
          typeof stmt === 'object' &&
          !Array.isArray(stmt) &&
          Array.isArray(stmt.results) &&
          typeof stmt.success === 'boolean'
      )
    ) {
      detectedFormat = detectedFormat || 'generic_json';
      const mergedResults = [];
      for (const stmt of parsedJson) {
        for (const row of stmt.results) {
          if (mergedResults.length >= MAX_IMPORT_ITEMS) break;
          mergedResults.push(row);
        }
        if (mergedResults.length >= MAX_IMPORT_ITEMS) break;
      }
      rawRecords = mergedResults;
    }
    // 6. Generic JSON array or object wrapper (EmDash, Postgres, Supabase, Payload raw array, etc.)
    else if (Array.isArray(parsedJson)) {
      const hasPayloadSig = parsedJson.some(
        (d) => d && typeof d === 'object' && (d._status !== undefined || Object.values(d).some((v) => v && typeof v === 'object' && v.root && Array.isArray(v.root.children)))
      );
      detectedFormat = detectedFormat || (hasPayloadSig ? 'payload' : 'generic_json');
      rawRecords = parsedJson.slice(0, MAX_IMPORT_ITEMS);
    } else {
      const candidateArr =
        parsedJson.posts ||
        parsedJson.entries ||
        parsedJson.items ||
        parsedJson.records ||
        parsedJson.articles ||
        parsedJson.pages ||
        parsedJson.docs ||
        parsedJson.results;
      if (Array.isArray(candidateArr)) {
        detectedFormat = detectedFormat || 'generic_json';
        rawRecords = candidateArr.slice(0, MAX_IMPORT_ITEMS);
      } else {
        detectedFormat = detectedFormat || 'generic_json';
        rawRecords = [parsedJson];
      }
    }
  } else {
    // Check NDJSON (Sanity or Generic NDJSON) — tolerate corrupted leading/sparse lines by scanning up to 20 non-blank lines
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    const hasJsonLineInSample = lines.slice(0, 20).some((l) => l.trim().startsWith('{'));
    const looksLikeNdjson =
      ['sanity_ndjson', 'generic_ndjson'].includes(detectedFormat) ||
      lowerFile.endsWith('.ndjson') ||
      lowerFile.endsWith('.jsonl') ||
      hasJsonLineInSample;

    let parsedAsNdjson = false;
    if (looksLikeNdjson && !['generic_csv', 'substack_csv'].includes(detectedFormat)) {
      const parsedLines = [];
      let isSanity = detectedFormat === 'sanity_ndjson';
      let checked = 0;
      let validCount = 0;
      for (const line of lines.slice(0, MAX_NDJSON_LINES)) {
        checked += 1;
        const obj = safeJsonParse(line.trim());
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          validCount += 1;
          if (
            typeof obj._type === 'string' &&
            (obj._type.startsWith('sanity.') ||
              obj._type.startsWith('system.') ||
              (typeof obj._id === 'string' &&
                (typeof obj._rev === 'string' || obj._id.startsWith('drafts.') || obj._id.startsWith('_.'))) ||
              (Array.isArray(obj.body) && obj.body.some((b) => b && b._type === 'block')) ||
              (obj.slug && typeof obj.slug === 'object' && typeof obj.slug.current === 'string'))
          ) {
            isSanity = true;
          }
          parsedLines.push(obj);
        } else if (checked >= 20 && validCount === 0) {
          break;
        }
      }
      if (validCount >= 1 && parsedLines.length > 0) {
        parsedAsNdjson = true;
        if (isSanity) {
          detectedFormat = 'sanity_ndjson';
          const sanityCtx = parseSanityNdjsonContext(trimmed);
          for (const [k, v] of sanityCtx.assetMap.entries()) assetMap.set(k, v);
          termMap = sanityCtx.termMap;
          rawRecords = sanityCtx.docs
            .filter((d) => {
              const t = String(d._type || '');
              const lt = t.toLowerCase();
              const id = String(d._id || '');
              if (
                t.startsWith('sanity.') ||
                t.startsWith('system.') ||
                t.startsWith('_.') ||
                id.startsWith('_.') ||
                SANITY_NON_CONTENT_TYPES.has(lt)
              ) {
                return false;
              }
              return SANITY_CONTENT_TYPES.has(lt) || (typeof d.title === 'string' && (d.body !== undefined || d.content !== undefined));
            })
            .slice(0, MAX_IMPORT_ITEMS);
        } else {
          detectedFormat = detectedFormat || 'generic_ndjson';
          rawRecords = parsedLines.slice(0, MAX_IMPORT_ITEMS);
        }
      }
    }

    // Fallback to CSV (Substack or Generic CSV)
    if (!parsedAsNdjson) {
      const csvRows = parseCsvText(trimmed);
      if (!csvRows.length) {
        return { ok: false, error: 'Unsupported or empty import format (expected JSON, NDJSON, or CSV)' };
      }
      const headerSet = new Set(Object.keys(csvRows[0]).map((h) => h.toLowerCase()));
      const isSubstack =
        headerSet.has('post_id') &&
        (headerSet.has('is_published') || headerSet.has('post_date') || headerSet.has('email_sent_at') || headerSet.has('inbox_sent_at'));
      detectedFormat = detectedFormat || (isSubstack ? 'substack_csv' : 'generic_csv');
      rawRecords = csvRows;
    }
  }

  const records = [];
  for (const r of rawRecords) {
    const flat = flattenRecord(r, detectedFormat, { defaultLang, assetMap });
    if (flat) records.push(flat);
  }

  return { ok: true, detectedFormat, records, assetMap, termMap };
}

function discoverFieldPaths(records) {
  const fields = new Set();
  for (const rec of records.slice(0, 40)) {
    if (!rec || typeof rec !== 'object') continue;
    for (const key of Object.keys(rec)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      fields.add(key);
      const val = rec[key];
      if (
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        !isRichTextAstObject(val)
      ) {
        // Depth-2 paths for nested objects (e.g. seo.metaTitle, slug.current, meta.description)
        let subCount = 0;
        for (const subKey of Object.keys(val)) {
          if (FORBIDDEN_KEYS.has(subKey)) continue;
          if (++subCount > 25) break;
          if (subKey === 'data' && val.data && typeof val.data === 'object') continue;
          fields.add(`${key}.${subKey}`);
        }
      }
    }
  }
  return Array.from(fields);
}

const FIELD_MAPPING_CANDIDATES = {
  title: ['title', 'name', 'headline', 'post_title', 'subject', 'seo.title'],
  slug: ['slug.current', 'slug', 'url_slug', 'handle', 'post_name', 'permalink'],
  body: [
    'body_html',
    'html',
    'body',
    'content',
    'richText',
    'rich_text',
    'body_markdown',
    'markdown',
    'md',
    'articleBody',
    'article_body',
    'plaintext',
    'text',
  ],
  summary: ['summary', 'excerpt', 'custom_excerpt', 'subtitle', 'dek', 'teaser', 'short_description', 'lead', 'description'],
  post_type: ['post_type', 'postType', 'type', '_type', 'contentType', 'content_type', 'kind'],
  status: ['status', '_status', 'state', 'is_published', 'published', 'draft'],
  published_at: [
    'published_at',
    'publishedAt',
    'post_date',
    'date_published',
    'datePublished',
    'pubDate',
    'date',
    'created_at',
    'createdAt',
    'date_created',
    '_createdAt',
  ],
  seo_title: [
    'seo_title',
    'seoTitle',
    'meta_title',
    'metaTitle',
    'seo.metaTitle',
    'seo.meta_title',
    'seo.title',
    'meta.title',
    'metadata.title',
    'og_title',
    'ogTitle',
  ],
  seo_description: [
    'seo_description',
    'seoDescription',
    'meta_description',
    'metaDescription',
    'seo.metaDescription',
    'seo.meta_description',
    'seo.description',
    'meta.description',
    'metadata.description',
    'og_description',
    'ogDescription',
  ],
  canonical_url: [
    'canonical_url',
    'canonicalUrl',
    'canonical',
    'seo.canonicalUrl',
    'seo.canonical_url',
    'seo.canonical',
    'meta.canonical',
  ],
  focus_keyword: ['focus_keyword', 'focusKeyword', 'keyword', 'seo.focusKeyword', 'seo.focus_keyword', 'seo.keyword'],
  robots_noindex: [
    'robots_noindex',
    'robotsNoindex',
    'noindex',
    'noIndex',
    'seo.noIndex',
    'seo.noindex',
    'seo.robotsNoindex',
    'meta.noindex',
    'robots',
    'seo.robots',
    'meta.robots',
    'metadata.robots',
  ],
  schema: ['schema', 'json_ld', 'jsonLd', 'jsonld', 'structured_data', 'structuredData', 'schema_data', 'seo.schema', 'seo.jsonLd'],
  featured_image: [
    'featured_image_url',
    'featured_image',
    'featuredImage',
    'featuredImage.url',
    'feature_image',
    'mainImage',
    'mainImage.url',
    'cover',
    'cover.url',
    'coverImage',
    'cover_image',
    'coverImage.url',
    'heroImage',
    'hero_image',
    'image',
    'image.url',
    'thumbnail',
    'og_image',
    'ogImage',
  ],
  old_path: ['old_path', 'oldPath', 'permalink', 'url', 'path', 'pathname', 'original_url', 'legacy_url'],
  categories: ['categories', 'category', 'section', 'sections', 'topics', 'topic'],
  tags: ['tags', 'tag', 'labels', 'keywords'],
};

function buildSuggestedMapping(availableFields, detectedFormat = '') {
  const lowerLookup = new Map();
  for (const f of availableFields) {
    const lk = f.toLowerCase();
    if (!lowerLookup.has(lk)) lowerLookup.set(lk, f);
  }
  const suggested = {};
  for (const [target, candidates] of Object.entries(FIELD_MAPPING_CANDIDATES)) {
    let matched = '';
    for (const c of candidates) {
      const hit = lowerLookup.get(c.toLowerCase());
      if (hit) {
        matched = hit;
        break;
      }
    }
    suggested[target] = matched;
  }
  if (detectedFormat === 'substack_csv' && !suggested.slug && lowerLookup.has('post_id')) {
    suggested.slug = lowerLookup.get('post_id');
  }
  return suggested;
}

function summarizeSampleValue(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.slice(0, 140);
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    if (val[0]?._type === 'block') return `[Portable Text: ${val.length} blocks]`;
    if (val[0]?.children || typeof val[0]?.text === 'string') return `[Slate: ${val.length} nodes]`;
    return val
      .slice(0, 5)
      .map((x) => (typeof x === 'string' ? x : x?.name || x?.title || '[obj]'))
      .join(', ')
      .slice(0, 140);
  }
  if (typeof val === 'object') {
    if (val.root?.children) return `[Lexical: ${val.root.children.length} blocks]`;
    if (val.nodeType === 'document') return `[Contentful RichText: ${val.content?.length || 0} blocks]`;
    if (val.current) return String(val.current).slice(0, 140);
    if (val.url) return String(val.url).slice(0, 140);
    try {
      return JSON.stringify(val).slice(0, 140);
    } catch {
      return '[object]';
    }
  }
  return '';
}

export function inspectUniversalExport(rawText, { filename = '', defaultLang = 'en' } = {}) {
  const extracted = detectAndExtractUniversalRecords(rawText, { filename, format: 'auto', defaultLang });
  if (!extracted.ok) {
    return { ok: false, error: extracted.error };
  }
  const { detectedFormat, records } = extracted;
  const availableFields = discoverFieldPaths(records);
  const suggestedMapping = buildSuggestedMapping(availableFields, detectedFormat);
  const sampleRows = records.slice(0, 5).map((rec) => {
    const row = {};
    for (const field of availableFields.slice(0, 30)) {
      if (FORBIDDEN_KEYS.has(field)) continue;
      row[field] = summarizeSampleValue(safeGetPath(rec, field));
    }
    return row;
  });

  return {
    ok: true,
    detectedFormat,
    recordCount: records.length,
    availableFields,
    suggestedMapping,
    sampleRows,
  };
}

function summarizeEntries(entries) {
  let posts = 0;
  let pages = 0;
  let withSeo = 0;
  let withSchema = 0;
  let withFeaturedImage = 0;
  let withOldPath = 0;

  for (const e of entries) {
    if (e.post_type === 'page') pages += 1;
    else posts += 1;
    if (
      e.seo_title ||
      e.seo_description ||
      e.canonical_url ||
      e.focus_keyword ||
      e.robots_noindex ||
      e.robots_nofollow ||
      e.robots_noarchive ||
      e.robots_nosnippet
    ) {
      withSeo += 1;
    }
    if (e.schema_type && e.schema_type !== 'Article' && e.schema_type !== 'BlogPosting') withSchema += 1;
    if (e.featured_image_url) withFeaturedImage += 1;
    if (e.old_path) withOldPath += 1;
  }
  return {
    total: entries.length,
    posts,
    pages,
    withSeo,
    withSchema,
    withFeaturedImage,
    withOldPath,
  };
}

export function parseUniversalExport(rawText, { filename = '', format = 'auto', mapping = null, defaultLang = 'en' } = {}) {
  const extracted = detectAndExtractUniversalRecords(rawText, { filename, format, defaultLang });
  if (!extracted.ok) {
    return { ok: false, error: extracted.error };
  }

  const { detectedFormat, records, assetMap, termMap } = extracted;
  let hasCustomMapping = false;
  if (mapping && typeof mapping === 'object') {
    const suggestedMapping = buildSuggestedMapping(discoverFieldPaths(records), detectedFormat);
    for (const k of Object.keys(mapping)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      const provided = typeof mapping[k] === 'string' ? mapping[k].trim() : '';
      if (!provided) continue;
      const suggested = typeof suggestedMapping[k] === 'string' ? suggestedMapping[k].trim() : '';
      if (provided !== suggested) {
        hasCustomMapping = true;
        break;
      }
    }
  }

  // Delegate to dedicated rich parsers for Ghost & Sanity when no custom mapping override is given
  if (!hasCustomMapping && detectedFormat === 'ghost') {
    try {
      const entries = parseGhostExportJson(rawText, { defaultLang });
      return { ok: true, detectedFormat: 'ghost', entries, summary: summarizeEntries(entries) };
    } catch (err) {
      return { ok: false, error: err?.message || 'Invalid Ghost JSON export' };
    }
  }
  if (!hasCustomMapping && detectedFormat === 'sanity_ndjson') {
    try {
      const entries = parseSanityNdjson(rawText, { defaultLang });
      return { ok: true, detectedFormat: 'sanity_ndjson', entries, summary: summarizeEntries(entries) };
    } catch (err) {
      return { ok: false, error: err?.message || 'Invalid Sanity NDJSON export' };
    }
  }

  const availableFields = discoverFieldPaths(records);
  const effectiveMapping = { ...buildSuggestedMapping(availableFields, detectedFormat) };
  if (mapping && typeof mapping === 'object') {
    for (const target of Object.keys(FIELD_MAPPING_CANDIDATES)) {
      if (Object.hasOwn(mapping, target) && typeof mapping[target] === 'string') {
        effectiveMapping[target] = mapping[target].trim();
      }
    }
  }

  const getMapped = (rec, key) => {
    const fieldPath = effectiveMapping[key];
    return fieldPath ? safeGetPath(rec, fieldPath) : undefined;
  };

  const entries = [];
  for (const rec of records.slice(0, MAX_IMPORT_ITEMS)) {
    if (!rec || typeof rec !== 'object') continue;

    const rawTitle = getMapped(rec, 'title');
    let title = cleanText(rawTitle, 260);

    // Substack CSV slug fallback from `post_id` (format: "123456.my-post-slug")
    let substackSlug = '';
    if (detectedFormat === 'substack_csv' && typeof rec.post_id === 'string') {
      const strippedId = rec.post_id.trim().replace(/^\d+\./, '').trim();
      if (strippedId && strippedId !== rec.post_id.trim()) {
        substackSlug = strippedId;
      } else if (rec.post_id.includes('.')) {
        substackSlug = rec.post_id.slice(rec.post_id.indexOf('.') + 1).trim();
      }
    }

    const rawSlugVal = getMapped(rec, 'slug');
    let slugHint =
      typeof rawSlugVal === 'string'
        ? rawSlugVal
        : rawSlugVal && typeof rawSlugVal === 'object' && typeof rawSlugVal.current === 'string'
          ? rawSlugVal.current
          : substackSlug;
    if (detectedFormat === 'substack_csv' && typeof slugHint === 'string') {
      slugHint = slugHint.trim().replace(/^\d+\./, '').trim();
    }

    if (!title && slugHint) title = cleanText(slugHint.replace(/[-_]+/g, ' '), 260);
    if (!title) continue;

    const rawLang = cleanText(rec.lang || rec.language || rec.locale, 10).toLowerCase().split('-')[0];
    const lang = ADMIN_LANGS.includes(rawLang) ? rawLang : defaultLang;
    const slug = slugify(slugHint || title, lang) || `entry-${entries.length + 1}`;

    const rawType = getMapped(rec, 'post_type');
    const postType = normalizePostType(rawType);

    const rawStatus = getMapped(rec, 'status');
    let status = 'published';
    if (rawStatus !== undefined && rawStatus !== '') {
      if (effectiveMapping.status === 'draft') {
        status = isTrueBool(rawStatus) ? 'draft' : 'published';
      } else {
        status = normalizeStatus(rawStatus, 'draft');
      }
    } else if (typeof rec._id === 'string' && rec._id.startsWith('drafts.')) {
      status = 'draft';
    } else if (
      detectedFormat === 'strapi' &&
      ((Object.hasOwn(rec, 'publishedAt') && rec.publishedAt === null) ||
        (Object.hasOwn(rec, 'published_at') && rec.published_at === null))
    ) {
      status = 'draft';
    }

    const rawBody = getMapped(rec, 'body');
    let embeddedSchemas = [];
    let bodyHtml = '';
    if (typeof rawBody === 'string') {
      const ld = extractJsonLdScriptsLinear(rawBody);
      embeddedSchemas = ld.payloads;
      bodyHtml = richValueToHtml(ld.strippedText, assetMap);
    } else {
      bodyHtml = richValueToHtml(rawBody, assetMap);
    }
    if (!bodyHtml) {
      const fallbackSummary = cleanText(getMapped(rec, 'summary'), 500);
      bodyHtml = fallbackSummary ? `<p>${escapeHtml(fallbackSummary)}</p>` : '<p></p>';
    }

    const summary = cleanText(getMapped(rec, 'summary'), 500);
    const seoTitle = cleanText(getMapped(rec, 'seo_title'), 260);
    const seoDescription = cleanText(getMapped(rec, 'seo_description') || summary, 320);
    const canonicalUrl = cleanCanonicalUrl(getMapped(rec, 'canonical_url') || '');
    const focusKeyword = cleanText(getMapped(rec, 'focus_keyword'), 120);
    const rawNoindex = getMapped(rec, 'robots_noindex');
    const robotsFlags = mergeRobotsDirectives(
      rawNoindex,
      rec,
      rec.seo && typeof rec.seo === 'object' ? rec.seo : null,
      rec.meta && typeof rec.meta === 'object' ? rec.meta : null,
      rec.metadata && typeof rec.metadata === 'object' ? rec.metadata : null
    );
    const robotsNoindex = robotsFlags.noindex;
    const featuredImageUrl = extractImageUrl(getMapped(rec, 'featured_image'), assetMap);

    let oldPath = normalizeOldPath(getMapped(rec, 'old_path') || '');
    if (!oldPath && detectedFormat === 'substack_csv' && substackSlug) {
      oldPath = normalizeOldPath(`/p/${substackSlug}`);
    }

    const categories = normalizeTermList(getMapped(rec, 'categories'), termMap);
    const tags = normalizeTermList(getMapped(rec, 'tags'), termMap);

    const rawSchema = getMapped(rec, 'schema');
    const schemaCandidates = [];
    if (rawSchema !== undefined && rawSchema !== null && rawSchema !== '') schemaCandidates.push(rawSchema);
    for (const s of embeddedSchemas) schemaCandidates.push(s);
    const schemaRes = normalizeImportedSchema(schemaCandidates, rec.schema_type || rec.schemaType || '');

    const rawPubDate = getMapped(rec, 'published_at');
    const publishedAt = normalizeImportedTimestamp(rawPubDate);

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
      robots_nofollow: robotsFlags.nofollow,
      robots_noarchive: robotsFlags.noarchive,
      robots_nosnippet: robotsFlags.nosnippet,
      featured_image_url: featuredImageUrl,
      old_path: oldPath,
      categories,
      tags,
      schema_type: schemaRes.schema_type,
      schema_data_json: schemaRes.schema_data_json,
      published_at: publishedAt,
    });
  }

  return {
    ok: true,
    detectedFormat,
    entries,
    summary: summarizeEntries(entries),
  };
}

// ============================================================================
// 6. Upgraded Zero-SEO-Loss Normalized Entry Importer (Dry-Run + Live)
// ============================================================================

const TERM_ACRONYMS = new Set([
  'seo', 'ai', 'ui', 'ux', 'api', 'cms', 'css', 'html', 'js', 'ts', 'sql', 'mcp',
  'saas', 'b2b', 'b2c', 'faq', 'diy', 'url', 'pdf', 'cta', 'ctr', 'roi', 'rpm', 'cpc', 'cpm',
]);

function prettifySlugTermName(raw) {
  const clean = cleanText(raw, 100);
  if (!clean) return '';
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(clean)) return clean;
  if (!clean.includes('-') && !clean.includes('_') && !TERM_ACRONYMS.has(clean)) {
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }
  return clean
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (TERM_ACRONYMS.has(part) ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

async function ensureImportedTerm(ctx, taxonomy, rawName, targetLang, termCache) {
  const name = taxonomy === 'category' ? prettifySlugTermName(rawName) : cleanText(rawName, 100);
  if (!name) return null;
  const safeSlug = slugify(rawName || name, targetLang).slice(0, 80) || 'term';
  const cacheKey = `${taxonomy}:${safeSlug}`;
  if (termCache.has(cacheKey)) {
    return { id: termCache.get(cacheKey), created: false };
  }

  const existing = await ctx.db.first(
    `SELECT t.id FROM terms t JOIN term_translations tt ON tt.term_id = t.id
     WHERE t.taxonomy = ? AND tt.slug = ? LIMIT 1`,
    [taxonomy, safeSlug]
  );
  if (existing) {
    termCache.set(cacheKey, existing.id);
    return { id: existing.id, created: false };
  }

  const ins = await ctx.db.run('INSERT INTO terms (taxonomy) VALUES (?)', [taxonomy]);
  const termId = ins.lastRowId;
  for (const l of ADMIN_LANGS) {
    let candidate = safeSlug;
    let suffix = 2;
    while (await ctx.db.first('SELECT id FROM term_translations WHERE lang = ? AND slug = ?', [l, candidate])) {
      candidate = `${safeSlug}-${suffix++}`;
      if (suffix > 50) {
        candidate = `${safeSlug}-${Date.now()}`;
        break;
      }
    }
    await ctx.db.run(
      'INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)',
      [termId, l, candidate, name, '']
    );
  }
  termCache.set(cacheKey, termId);
  return { id: termId, created: true };
}

async function downloadAndStoreFeaturedMedia(ctx, imageUrl, { authorId = null, title = '', sourceName = 'import', cache }) {
  if (!imageUrl || !ctx.storage) return { ok: false };
  if (cache.has(imageUrl)) {
    return { ok: true, mediaId: cache.get(imageUrl), cached: true };
  }

  try {
    const fetched = await safeFetchExternal(imageUrl, {
      method: 'GET',
      maxBytes: MAX_MEDIA_BYTES,
      maxRedirects: 3,
      timeoutMs: 10000,
    });
    if (!fetched?.response?.ok || !fetched.bytes?.byteLength) {
      return { ok: false };
    }

    let urlFileName = 'imported';
    try {
      const parsedFinal = new URL(fetched.finalUrl || imageUrl);
      const seg = parsedFinal.pathname.split('/').filter(Boolean).pop() || 'imported';
      urlFileName = seg.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'imported';
    } catch {}

    const declaredMime = fetched.response.headers.get('content-type') || '';
    const sniff = sniffSafeMedia(fetched.bytes, declaredMime, urlFileName, { imageOnly: true });
    if (!sniff.ok) {
      return { ok: false };
    }

    const baseName = urlFileName.includes('.') ? urlFileName.replace(/\.[^.]+$/, '') : urlFileName;
    const safeName = `${baseName.slice(0, 80) || 'imported'}.${sniff.ext}`;
    const cleanSource = String(sourceName || 'import').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'import';
    const folder = `imported/${cleanSource}`;
    const storageKey = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${randomShortHex()}-${safeName}`;

    await ctx.storage.put(storageKey, fetched.bytes, { contentType: sniff.mime });
    const ins = await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by, alt_text, title, folder)
       VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?)`,
      [
        storageKey,
        safeName,
        sniff.ext,
        sniff.mime,
        fetched.bytes.byteLength,
        `/media/${storageKey}`,
        authorId || null,
        cleanText(title, 200),
        safeName,
        folder,
      ]
    );
    const mediaId = ins.lastRowId;
    cache.set(imageUrl, mediaId);
    return { ok: true, mediaId, cached: false };
  } catch {
    return { ok: false };
  }
}

export async function importNormalizedEntries(
  ctx,
  {
    entries = [],
    authorId = null,
    defaultLang = 'en',
    dryRun = false,
    createRedirects = true,
    downloadMedia = false,
    sourceName = 'import',
    urlMode = 'prefixed',
    onConflict = 'skip',
    maxItems = MAX_IMPORT_ITEMS,
    onProgress = null,
  } = {}
) {
  let importedPosts = 0;
  let importedPages = 0;
  let importedCategories = 0;
  let importedTags = 0;
  let posts = 0;
  let pages = 0;
  let skipped = 0;
  let seoPreserved = 0;
  let schemasPreserved = 0;
  let mediaCandidates = 0;
  let mediaDownloaded = 0;
  let mediaFailed = 0;
  let redirectsPlanned = 0;
  let redirectsCreated = 0;
  const createdIds = [];
  const slugConflicts = [];
  const manifest = [];
  const conflictMode = onConflict === 'rename' || onConflict === 'update' ? onConflict : 'skip';

  const usedSlugs = new Set();
  const plannedRedirectFroms = new Set();
  const termCache = new Map();
  const touchedTermIds = new Set();
  const downloadedMediaCache = new Map();
  let mediaDownloadAttempts = 0;

  // Load custom admin_login_path once so migration redirects never shadow secret login paths
  const reservedPaths = [];
  if (ctx?.db) {
    try {
      const cfgRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
      if (cfgRow?.value_json) {
        const cfg = JSON.parse(cfgRow.value_json);
        if (cfg && typeof cfg.admin_login_path === 'string' && cfg.admin_login_path.startsWith('/')) {
          reservedPaths.push(cfg.admin_login_path);
        }
      }
    } catch {}
  }

  // Published-first stable ordering so draft duplicates (e.g. Sanity `drafts.<id>`) never hijack canonical published slugs
  const effectiveLimit = Number.isFinite(Number(maxItems)) && Number(maxItems) > 0
    ? Math.min(50000, Math.trunc(Number(maxItems)))
    : MAX_IMPORT_ITEMS;
  const boundedEntries = Array.isArray(entries) ? entries.slice(0, effectiveLimit) : [];
  const orderedEntries = [
    ...boundedEntries.filter((e) => e && typeof e === 'object' && e.status === 'published'),
    ...boundedEntries.filter((e) => !e || typeof e !== 'object' || e.status !== 'published'),
  ];

  for (let entryIdx = 0; entryIdx < orderedEntries.length; entryIdx += 1) {
    const item = orderedEntries[entryIdx];
    if (typeof onProgress === 'function' && (entryIdx === 0 || (entryIdx + 1) % 50 === 0 || entryIdx + 1 === orderedEntries.length)) {
      try { onProgress('entries', entryIdx + 1, orderedEntries.length); } catch {}
    }
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }

    const lang = ADMIN_LANGS.includes(item.lang) ? item.lang : defaultLang;
    const slugInput = item.slug || item.title;
    let baseSlug = slugify(slugInput, detectScriptSlugLang(slugInput, lang)).slice(0, 140) || `import-${Date.now()}`;
    if (RESERVED_LANG_SLUGS.has(baseSlug.toLowerCase())) {
      baseSlug = `${baseSlug}-entry`;
    }

    let finalSlug = baseSlug;
    let suffix = 1;
    let hadConflict = false;
    let existingDbMatch = null;
    while (true) {
      const batchKey = `${lang}:${finalSlug}`;
      if (usedSlugs.has(batchKey)) {
        hadConflict = true;
      } else {
        existingDbMatch = await ctx.db.first(
          'SELECT id AS tr_id, content_id FROM content_translations WHERE lang = ? AND slug = ?',
          [lang, finalSlug]
        );
        if (!existingDbMatch) break;
        if (conflictMode === 'skip' || conflictMode === 'update') {
          break;
        }
        hadConflict = true;
      }
      suffix += 1;
      finalSlug = `${baseSlug}-${suffix}`;
      if (suffix > 50) {
        finalSlug = `${baseSlug}-${Date.now()}`;
        existingDbMatch = null;
        break;
      }
    }
    usedSlugs.add(`${lang}:${finalSlug}`);
    if (existingDbMatch && conflictMode === 'skip') {
      skipped += 1;
      continue;
    }

    const postType = item.post_type === 'page' ? 'page' : 'post';
    const status = ['published', 'draft', 'scheduled'].includes(item.status) ? item.status : 'draft';
    const title = cleanText(item.title || 'Untitled', 260) || 'Untitled';
    const summary = cleanText(item.summary || '', 500);
    const bodyHtml = sanitizeHtml(item.body_html || '');
    const bodyText = stripHtmlToText(bodyHtml);

    if (postType === 'page') pages += 1;
    else posts += 1;

    if (hadConflict) {
      slugConflicts.push({
        originalSlug: baseSlug,
        resolvedSlug: finalSlug,
        lang,
        title,
      });
    }

    // Zero-SEO-Loss fields (full robots directives: noindex, nofollow, noarchive, nosnippet)
    const seoTitle = cleanText(item.seo_title || '', 260);
    const seoDescription = cleanText(item.seo_description || '', 320);
    const focusKeyword = cleanText(item.focus_keyword || '', 120);
    const canonicalUrl = cleanCanonicalUrl(item.canonical_url || '');
    const parsedItemRobotsMeta =
      typeof item.robots_meta_json === 'string' && item.robots_meta_json.trim()
        ? safeJsonParse(item.robots_meta_json)
        : item.robots_meta && typeof item.robots_meta === 'object'
          ? item.robots_meta
          : null;
    const robotsFlags = mergeRobotsDirectives(item, parsedItemRobotsMeta);
    const robotsNoindex = robotsFlags.noindex;
    const robotsNofollow = robotsFlags.nofollow;
    const robotsNoarchive = robotsFlags.noarchive;
    const robotsNosnippet = robotsFlags.nosnippet;
    const robotsIndexInt = robotsNoindex ? 0 : 1;
    const robotsFollowInt = robotsNofollow ? 0 : 1;
    const hasRobotsDirective = Boolean(robotsNoindex || robotsNofollow || robotsNoarchive || robotsNosnippet);
    const robotsMetaJson = hasRobotsDirective
      ? JSON.stringify({
          noindex: robotsNoindex,
          nofollow: robotsNofollow,
          noarchive: robotsNoarchive,
          nosnippet: robotsNosnippet,
        })
      : '{}';

    // Always re-normalize schema via normalizeSchemaPayload() for strict XSS/proto defense
    let schemaType = 'Article';
    let schemaDataJson = '{}';
    let hasPreservedSchema = false;
    const rawSchemaInput = item.schema_data_json ?? item.schema_data ?? item.custom_json ?? item.schema ?? null;
    if (item.schema_type === 'Custom' || (rawSchemaInput && item.schema_type !== 'Article' && item.schema_type !== 'BlogPosting')) {
      const normRes = normalizeImportedSchema(rawSchemaInput, item.schema_type || '');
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

    const detectedSchemaType = hasPreservedSchema ? extractConcreteSchemaType(schemaType, schemaDataJson) : '';
    const hasSeo = Boolean(seoTitle || seoDescription || focusKeyword || canonicalUrl || hasRobotsDirective);
    if (hasSeo) seoPreserved += 1;
    if (hasPreservedSchema) schemasPreserved += 1;

    const remoteFeaturedImageUrl = cleanSafeMediaUrl(item.featured_image_url || item.featured_image || '');
    const featuredImageUrl = remoteFeaturedImageUrl || cleanStaticArticleImageUrl(item.featured_image_url || item.featured_image || '');
    if (remoteFeaturedImageUrl) mediaCandidates += 1;

    const categories = normalizeTermList(item.categories);
    const tags = normalizeTermList(item.tags);

    // Plan & validate 301 migration redirect ONLY for published entries when old_path differs from new Vyplo URL
    const targetPath = urlMode === 'root' ? `/${finalSlug}` : `/${lang}/${finalSlug}`;
    const oldPath = normalizeOldPath(item.old_path || '');
    let plannedRedirect = null;
    if (createRedirects && status === 'published' && oldPath && oldPath !== targetPath && !plannedRedirectFroms.has(oldPath)) {
      const rule = validateRedirectRule({
        from_path: oldPath,
        to_path: targetPath,
        status_code: 301,
        group_name: 'migration',
        reservedPaths,
      });
      if (rule.ok && rule.match_type === 'exact' && !plannedRedirectFroms.has(rule.from_path)) {
        const existingRule = await ctx.db.first('SELECT id FROM redirects WHERE from_path = ?', [rule.from_path]);
        if (!existingRule) {
          plannedRedirectFroms.add(rule.from_path);
          plannedRedirect = { from_path: rule.from_path, to_path: rule.to_path };
          redirectsPlanned += 1;
        }
      }
    }

    const manifestItem = {
      ...(item._sourceId !== undefined ? { sourceId: item._sourceId } : {}),
      title,
      post_type: postType,
      status,
      lang,
      slug: finalSlug,
      new_path: targetPath,
      old_path: plannedRedirect ? plannedRedirect.from_path : '',
      seo_title: seoTitle,
      seo_description: seoDescription,
      canonical_url: canonicalUrl,
      robots_index: robotsIndexInt,
      expects_noindex: robotsNoindex,
      slugConflict: hadConflict,
      hasSeo,
      hasSchema: hasPreservedSchema,
      schemaType: hasPreservedSchema ? schemaType : '',
      ...(detectedSchemaType ? { detectedSchemaType, expected_schema_type: detectedSchemaType } : {}),
      featuredImageUrl,
      redirectFrom: plannedRedirect ? plannedRedirect.from_path : '',
      redirectTo: plannedRedirect ? plannedRedirect.to_path : '',
      categories,
      tags,
      contentId: existingDbMatch ? existingDbMatch.content_id : null,
    };

    if (dryRun) {
      manifest.push(manifestItem);
      continue;
    }

    // Optional safe raster media download (bounded to MAX_MEDIA_DOWNLOADS = 40)
    let featuredMediaId = item._localFeaturedMediaId || null;
    if (!featuredMediaId && downloadMedia && remoteFeaturedImageUrl && ctx.storage) {
      if (downloadedMediaCache.has(remoteFeaturedImageUrl)) {
        featuredMediaId = downloadedMediaCache.get(remoteFeaturedImageUrl);
      } else if (mediaDownloadAttempts < MAX_MEDIA_DOWNLOADS) {
        mediaDownloadAttempts += 1;
        const mRes = await downloadAndStoreFeaturedMedia(ctx, remoteFeaturedImageUrl, {
          authorId,
          title,
          sourceName,
          cache: downloadedMediaCache,
        });
        if (mRes.ok) {
          featuredMediaId = mRes.mediaId;
          if (!mRes.cached) mediaDownloaded += 1;
        } else {
          mediaFailed += 1;
        }
      }
    }

    try {
      const publishedAtVal = normalizeImportedTimestamp(item.published_at);
      let cid;
      if (existingDbMatch && conflictMode === 'update') {
        cid = existingDbMatch.content_id;
        await ctx.db.run(
          `UPDATE content
             SET post_type = ?, status = ?, featured_media_id = COALESCE(?, featured_media_id),
                 published_at = COALESCE(?, published_at), robots_meta_json = ?, updated_at = datetime('now')
           WHERE id = ?`,
          [postType, status, featuredMediaId || null, publishedAtVal, robotsMetaJson, cid]
        );
        try {
          await ctx.db.run(
            `UPDATE content_translations
               SET title = ?, summary = ?, body_html = ?, body_text = ?,
                   seo_title = ?, seo_description = ?, focus_keyword = ?, canonical_url = ?,
                   robots_index = ?, robots_follow = ?, schema_type = ?, schema_data_json = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [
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
              schemaType,
              schemaDataJson,
              existingDbMatch.tr_id,
            ]
          );
        } catch (trErr) {
          if (!String(trErr?.message || '').includes('no such column')) throw trErr;
          await ctx.db.run(
            `UPDATE content_translations
               SET title = ?, summary = ?, body_html = ?, body_text = ?,
                   seo_title = ?, seo_description = ?, focus_keyword = ?, canonical_url = ?,
                   robots_index = ?, schema_type = ?, schema_data_json = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [
              title,
              summary,
              bodyHtml,
              bodyText,
              seoTitle,
              seoDescription,
              focusKeyword,
              canonicalUrl,
              robotsIndexInt,
              schemaType,
              schemaDataJson,
              existingDbMatch.tr_id,
            ]
          );
        }
      } else {
        const ins = await ctx.db.run(
          `INSERT INTO content (post_type, status, author_id, featured_media_id, published_at, robots_meta_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, COALESCE(?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END), ?, datetime('now'), datetime('now'))`,
          [postType, status, authorId || null, featuredMediaId || null, publishedAtVal, status, robotsMetaJson]
        );
        cid = ins.lastRowId;

        try {
          await ctx.db.run(
            `INSERT INTO content_translations (
               content_id, lang, slug, title, subtitle, summary, body_html, body_text,
               seo_title, seo_description, focus_keyword, canonical_url, robots_index, robots_follow,
               schema_type, schema_data_json, updated_at
             ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
            [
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
              schemaType,
              schemaDataJson,
            ]
          );
        } catch (trErr) {
          if (String(trErr?.message || '').includes('no such column')) {
            try {
              await ctx.db.run(
                `INSERT INTO content_translations (
                   content_id, lang, slug, title, subtitle, summary, body_html, body_text,
                   seo_title, seo_description, focus_keyword, canonical_url, robots_index,
                   schema_type, schema_data_json, updated_at
                 ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
                [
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
                  schemaType,
                  schemaDataJson,
                ]
              );
            } catch (trErr2) {
              try { await ctx.db.run('DELETE FROM content WHERE id = ?', [cid]); } catch {}
              throw trErr2;
            }
          } else {
            try { await ctx.db.run('DELETE FROM content WHERE id = ?', [cid]); } catch {}
            throw trErr;
          }
        }
      }

      // Create & link categories and tags cleanly without duplicates
      const boundTermIds = new Set();
      for (const catName of categories) {
        const res = await ensureImportedTerm(ctx, 'category', catName, lang, termCache);
        if (res) {
          boundTermIds.add(res.id);
          touchedTermIds.add(res.id);
          if (res.created) importedCategories += 1;
        }
      }
      for (const tagName of tags) {
        const res = await ensureImportedTerm(ctx, 'tag', tagName, lang, termCache);
        if (res) {
          boundTermIds.add(res.id);
          touchedTermIds.add(res.id);
          if (res.created) importedTags += 1;
        }
      }
      for (const tid of boundTermIds) {
        await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [cid, tid]);
      }

      // Insert validated 301 migration redirect
      if (plannedRedirect) {
        const rIns = await ctx.db.run(
          `INSERT OR IGNORE INTO redirects (from_path, to_path, status_code, group_name, match_type, source_type, enabled)
           VALUES (?, ?, 301, 'migration', 'exact', 'auto', 1)`,
          [plannedRedirect.from_path, plannedRedirect.to_path]
        );
        if (Number(rIns?.changes || 0) > 0) {
          redirectsCreated += 1;
        } else {
          manifestItem.old_path = '';
          manifestItem.redirectFrom = '';
          manifestItem.redirectTo = '';
        }
      }

      createdIds.push(cid);
      manifestItem.contentId = cid;
      manifest.push(manifestItem);
      if (postType === 'page') importedPages += 1;
      else importedPosts += 1;
    } catch {
      skipped += 1;
    }
  }

  // Refresh post_count on touched terms
  if (!dryRun && touchedTermIds.size > 0) {
    for (const tid of touchedTermIds) {
      try {
        await ctx.db.run(
          `UPDATE terms SET post_count = (
             SELECT COUNT(*) FROM content_terms ctr JOIN content c ON c.id = ctr.content_id
             WHERE ctr.term_id = ? AND c.status != 'trash'
           ) WHERE id = ?`,
          [tid, tid]
        );
      } catch {}
    }
  }

  return {
    importedPosts,
    importedPages,
    importedCategories,
    importedTags,
    posts,
    pages,
    skipped,
    createdIds,
    dryRun: Boolean(dryRun),
    seoPreserved,
    schemasPreserved,
    mediaCandidates,
    mediaDownloaded,
    mediaFailed,
    redirectsPlanned,
    redirectsCreated,
    slugConflicts,
    manifest,
  };
}
