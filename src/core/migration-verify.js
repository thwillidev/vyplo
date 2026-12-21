/**
 * Vyplo Post-Migration SEO & Diff Auditor Core Engine (Lot 9D)
 *
 * Zero runtime npm dependencies — pure Web Standards ES Modules.
 * 100% Platform Portable between Cloudflare Workers and Node.js 22+:
 * - No node:fs, node:path, or Cloudflare-specific bindings.
 * - Strictly linear-time O(n) HTML/meta/JSON-LD/image scanning (zero ReDoS).
 * - Prototype-pollution hardened manifest parsing & RFC 4180 formula-safe CSV export.
 * - Dual fetch modes: cookie-less in-process Vyplo fetcher (zero network/SSRF) &
 *   same-origin SSRF-hardened external fetcher via safeFetchExternal().
 */

import { assertSafeExternalUrl, encodeMediaUrlPath, escapeCsvCell, safeFetchExternal } from './security.js';
import { resolveEntryPublicUrl } from './site-config.js';

export const MAX_VERIFY_MANIFEST_BYTES = 2 * 1024 * 1024;
export const MAX_VERIFY_ENTRIES_WEB = 50;
export const MAX_VERIFY_ENTRIES_CLI = 500;
export const MAX_VERIFY_HTML_BYTES = 512 * 1024;
export const MAX_VERIFY_IMAGES_PER_PAGE = 25;
export const MAX_VERIFY_TOTAL_IMAGES = 150;
export const MAX_REDIRECT_HOPS = 5;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CTRL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const CTRL_CHARS_GLOBAL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const AUDIT_CONCURRENCY = 4;

// Built-in static theme image assets shipped under public/assets/ (used when
// internal in-process verification runs on Node.js where ctx.assets is absent).
const BUILTIN_STATIC_ASSETS = new Map([
  ['/assets/mascot.svg', 'image/svg+xml'],
  ['/assets/mascot.png', 'image/png'],
  ['/assets/logo.svg', 'image/svg+xml'],
  ['/assets/logo-light.svg', 'image/svg+xml'],
  ['/assets/favicon.svg', 'image/svg+xml'],
  ['/assets/brand/favicon.svg', 'image/svg+xml'],
  ['/assets/brand/logo.svg', 'image/svg+xml'],
  ['/assets/brand/logo-light.svg', 'image/svg+xml'],
  ['/assets/brand/mascot.svg', 'image/svg+xml'],
  ['/assets/vylolo/vylolo-404.webp', 'image/webp'],
  ['/assets/vylolo/vylolo-celebrate.webp', 'image/webp'],
  ['/assets/vylolo/vylolo-coder.webp', 'image/webp'],
  ['/assets/vylolo/vylolo-explorer.webp', 'image/webp'],
  ['/assets/vylolo/vylolo-wave.webp', 'image/webp'],
]);

const NAMED_HTML_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['mdash', '\u2014'],
  ['ndash', '\u2013'],
  ['hellip', '\u2026'],
  ['copy', '\u00a9'],
  ['reg', '\u00ae'],
  ['trade', '\u2122'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['ldquo', '\u201c'],
  ['rdquo', '\u201d'],
  ['laquo', '\u00ab'],
  ['raquo', '\u00bb'],
  ['middot', '\u00b7'],
  ['bull', '\u2022'],
]);

// ============================================================================
// 1. Security, JSON & URL/Path Helpers
// ============================================================================

function stripForbiddenKeysDeep(val, depth = 0) {
  if (depth > 32) return undefined;
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    const out = [];
    for (let i = 0; i < val.length; i++) {
      const cleaned = stripForbiddenKeysDeep(val[i], depth + 1);
      if (cleaned !== undefined) out.push(cleaned);
    }
    return out;
  }
  const plain = {};
  for (const key of Object.keys(val)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const cleaned = stripForbiddenKeysDeep(val[key], depth + 1);
    if (cleaned !== undefined) {
      plain[key] = cleaned;
    }
  }
  return plain;
}

function cleanStr(val, max = 500) {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') return '';
  return String(val).replace(CTRL_CHARS_GLOBAL_RE, ' ').trim().slice(0, max);
}

function validateAuditBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, error: 'Base URL must be a string' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) {
    return { ok: false, error: 'Base URL is required (max 500 chars)' };
  }
  if (CTRL_CHARS_RE.test(trimmed) || /\s/.test(trimmed)) {
    return { ok: false, error: 'Base URL contains disallowed whitespace or control characters' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid base URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Base URL must use http:// or https://' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Base URL must not contain embedded credentials' };
  }
  if (!parsed.hostname) {
    return { ok: false, error: 'Base URL must include a valid hostname' };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return {
    ok: true,
    parsed,
    origin: parsed.origin,
    baseUrl: `${parsed.origin}${cleanPath}`,
  };
}

function normalizeManifestPathname(raw) {
  const s = cleanStr(raw, 600);
  if (!s) return '';
  if (s.includes('\\') || CTRL_CHARS_RE.test(s)) return '';

  let pathname = '';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      pathname = u.pathname || '/';
    } catch {
      return '';
    }
  } else {
    if (s.startsWith('//')) return '';
    // Reject non-http schemes like javascript:, data:, mailto:
    const colonIdx = s.indexOf(':');
    const slashIdx = s.indexOf('/');
    if (colonIdx !== -1 && (slashIdx === -1 || colonIdx < slashIdx)) return '';
    const noQuery = s.split('?')[0].split('#')[0].trim();
    if (!noQuery) return '';
    pathname = noQuery.startsWith('/') ? noQuery : `/${noQuery}`;
  }

  if (pathname.startsWith('//')) return '';
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.replace(/\/+$/, '') || '/';
  }
  return pathname;
}

function normalizeComparePath(raw) {
  const p = normalizeManifestPathname(raw);
  if (!p) return '';
  let decoded = p;
  try {
    decoded = decodeURIComponent(p);
  } catch {
    decoded = p;
  }
  if (decoded.length > 1 && decoded.endsWith('/')) {
    decoded = decoded.replace(/\/+$/, '') || '/';
  }
  return decoded;
}

function normalizeTextForDiff(str) {
  const s = String(str || '');
  let out = '';
  let inSpace = false;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code <= 32) {
      if (!inSpace && out.length > 0) {
        out += ' ';
        inSpace = true;
      }
    } else {
      out += s[i];
      inSpace = false;
    }
  }
  return out.trim().toLowerCase();
}

function isValidCanonicalHref(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 1000 || CTRL_CHARS_RE.test(s) || /\s/.test(s)) return false;
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) return true;
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
    } catch {
      return false;
    }
  }
  return false;
}

function canonicalsMatch(expectedRaw, actualRaw, baseUrl) {
  const exp = String(expectedRaw || '').trim();
  const act = String(actualRaw || '').trim();
  if (!exp || !act) return false;
  if (exp === act) return true;

  const expIsPathOnly = exp.startsWith('/') && !exp.startsWith('//');
  try {
    const actUrl = new URL(act, baseUrl);
    if (expIsPathOnly) {
      return normalizeComparePath(exp) === normalizeComparePath(actUrl.pathname);
    }
    const expUrl = new URL(exp, baseUrl);
    return (
      expUrl.origin.toLowerCase() === actUrl.origin.toLowerCase() &&
      normalizeComparePath(expUrl.pathname) === normalizeComparePath(actUrl.pathname)
    );
  } catch {
    return normalizeComparePath(exp) === normalizeComparePath(act);
  }
}

function hasNoindexDirective(robotsRaw) {
  const lower = String(robotsRaw || '').toLowerCase();
  if (!lower) return false;
  const parts = lower.split(/[,\s]+/);
  return parts.includes('noindex') || parts.includes('none');
}

function buildTargetUrl(baseUrl, pathname) {
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const baseParsed = new URL(baseUrl);
  const basePrefix = baseParsed.pathname.replace(/\/+$/, '');
  const fullPath = basePrefix && !cleanPath.startsWith(`${basePrefix}/`) && cleanPath !== basePrefix
    ? `${basePrefix}${cleanPath}`
    : cleanPath;
  return new URL(fullPath, baseParsed.origin).toString();
}

async function readResponseTextBounded(res, maxBytes = MAX_VERIFY_HTML_BYTES) {
  if (!res) return { text: '', truncated: false };
  if (!res.body || typeof res.body.getReader !== 'function') {
    const rawBuf = new Uint8Array(await res.arrayBuffer());
    if (rawBuf.byteLength > maxBytes) {
      return {
        text: new TextDecoder('utf-8', { fatal: false }).decode(rawBuf.subarray(0, maxBytes)),
        truncated: true,
      };
    }
    return { text: new TextDecoder('utf-8', { fatal: false }).decode(rawBuf), truncated: false };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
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
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder('utf-8', { fatal: false }).decode(merged), truncated };
}

function isRestrictedAdminPath(pathname) {
  const candidates = [String(pathname || '')];
  try {
    candidates.push(decodeURIComponent(String(pathname || '')));
  } catch {
    return true;
  }
  for (const raw of candidates) {
    const lower = raw.toLowerCase();
    if (
      lower === '/admin' ||
      lower.startsWith('/admin/') ||
      lower === '/api/admin' ||
      lower.startsWith('/api/admin/')
    ) {
      return true;
    }
  }
  return false;
}

// ============================================================================
// 2. Manifest Input Normalizer (Supports All Vyplo & External Manifest Shapes)
// ============================================================================

export function normalizeManifestInput(rawInput) {
  let parsed = rawInput;

  if (typeof rawInput === 'string') {
    if (!rawInput.trim()) {
      return { ok: false, error: 'Manifest payload is empty' };
    }
    if (rawInput.length > MAX_VERIFY_MANIFEST_BYTES) {
      return { ok: false, error: `Manifest exceeds maximum size (${MAX_VERIFY_MANIFEST_BYTES} bytes)` };
    }
    const byteLen = new TextEncoder().encode(rawInput).byteLength;
    if (byteLen > MAX_VERIFY_MANIFEST_BYTES) {
      return { ok: false, error: `Manifest exceeds maximum size (${MAX_VERIFY_MANIFEST_BYTES} bytes)` };
    }
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      return { ok: false, error: 'Invalid manifest JSON syntax' };
    }
  }

  if (parsed === null || parsed === undefined || typeof parsed !== 'object') {
    return { ok: false, error: 'Manifest must be a JSON array or object' };
  }

  const safeParsed = stripForbiddenKeysDeep(parsed, 0);

  let rawEntries = null;
  let source = 'manifest';
  let topLang = 'en';

  if (Array.isArray(safeParsed)) {
    rawEntries = safeParsed;
    source = 'array';
  } else if (Array.isArray(safeParsed.entries)) {
    rawEntries = safeParsed.entries;
    source = cleanStr(safeParsed.source || safeParsed.format || 'manifest', 120) || 'manifest';
    if (safeParsed.lang) topLang = cleanStr(safeParsed.lang, 10).toLowerCase() || 'en';
  } else if (Array.isArray(safeParsed.manifest)) {
    rawEntries = safeParsed.manifest;
    source = cleanStr(safeParsed.source || safeParsed.format || 'manifest', 120) || 'manifest';
    if (safeParsed.lang) topLang = cleanStr(safeParsed.lang, 10).toLowerCase() || 'en';
  } else if (
    safeParsed.manifest &&
    typeof safeParsed.manifest === 'object' &&
    !Array.isArray(safeParsed.manifest) &&
    Array.isArray(safeParsed.manifest.entries)
  ) {
    rawEntries = safeParsed.manifest.entries;
    source =
      cleanStr(
        safeParsed.manifest.source ||
          safeParsed.manifest.format ||
          safeParsed.source ||
          safeParsed.format ||
          'manifest',
        120
      ) || 'manifest';
    const nestedLang = safeParsed.manifest.lang || safeParsed.lang;
    if (nestedLang) topLang = cleanStr(nestedLang, 10).toLowerCase() || 'en';
  } else {
    return {
      ok: false,
      error: 'Manifest must be an array or an object containing an "entries" or "manifest" array',
    };
  }

  const entries = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const item = rawEntries[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;

    const rawLang = cleanStr(item.lang || topLang || 'en', 10).toLowerCase();
    const lang = /^[a-z]{2,3}(?:-[a-z0-9]{2,6})?$/.test(rawLang) ? rawLang : 'en';

    const slug = cleanStr(item.slug || '', 240);
    const oldPath = normalizeManifestPathname(item.old_path || item.redirectFrom || item.old_url || '');
    const rawNewCandidate =
      item.new_path ||
      item.redirectTo ||
      item.new_url ||
      (slug ? `/${lang}/${slug}` : '');
    const newPath = normalizeManifestPathname(rawNewCandidate);

    if (!newPath && !oldPath) continue;

    const rawType = cleanStr(item.post_type || item.type || 'post', 20).toLowerCase();
    const post_type = rawType === 'page' ? 'page' : 'post';

    const rawStatus = cleanStr(item.status || 'published', 24).toLowerCase();
    const status = rawStatus || 'published';

    const title = cleanStr(item.title || '', 300);
    const expected_seo_title = cleanStr(
      item.expected_seo_title || item.seo_title || item.meta_title || '',
      300
    );
    const expected_seo_description = cleanStr(
      item.expected_seo_description || item.seo_description || item.meta_description || '',
      600
    );
    const expected_canonical = cleanStr(
      item.expected_canonical || item.canonical_url || item.canonical || '',
      600
    );
    const expects_seo = Boolean(
      item.expects_seo ||
        item.hasSeo ||
        item.has_seo ||
        expected_seo_title ||
        expected_seo_description ||
        expected_canonical
    );
    const rawSchemaType = cleanStr(
      item.expected_schema_type || item.schemaType || item.schema_type || '',
      80
    );
    const explicitHasSchema =
      item.expects_schema !== undefined
        ? Boolean(item.expects_schema)
        : item.has_schema !== undefined
        ? Boolean(item.has_schema)
        : item.hasSchema !== undefined
        ? Boolean(item.hasSchema)
        : null;
    const expected_schema_type =
      explicitHasSchema === false || rawSchemaType.toLowerCase() === 'none'
        ? ''
        : rawSchemaType;
    const expects_schema =
      explicitHasSchema !== null ? explicitHasSchema : Boolean(expected_schema_type);
    const featured_image_url = cleanStr(
      item.featured_image_url || item.featuredImageUrl || item.featured_image || '',
      600
    );
    const expects_noindex = Boolean(
      item.expects_noindex ||
        item.noindex === true ||
        item.robots_index === 0 ||
        item.robots_index === '0'
    );

    entries.push({
      old_path: oldPath,
      new_path: newPath,
      slug,
      lang,
      post_type,
      status,
      title,
      expected_seo_title,
      expected_seo_description,
      expected_canonical,
      expects_seo,
      expects_schema,
      expected_schema_type,
      featured_image_url,
      expects_noindex,
    });
  }

  return {
    ok: true,
    entries,
    totalRaw: rawEntries.length,
    source,
  };
}

// ============================================================================
// 3. Strictly Linear-Time O(n) HTML SEO Signal Scanner (Zero ReDoS)
// ============================================================================

function decodeHtmlEntitiesLinear(str) {
  const input = String(str || '');
  if (input.indexOf('&') === -1) return input;
  const len = input.length;
  let out = '';
  let pos = 0;

  while (pos < len) {
    const amp = input.indexOf('&', pos);
    if (amp === -1) {
      out += input.slice(pos);
      break;
    }
    if (amp > pos) {
      out += input.slice(pos, amp);
    }
    const maxSemi = Math.min(len, amp + 14);
    let semi = -1;
    for (let j = amp + 1; j < maxSemi; j++) {
      const ch = input[j];
      if (ch === ';') {
        semi = j;
        break;
      }
      if (ch === '&' || ch === '<' || ch === ' ') break;
    }

    if (semi === -1) {
      out += '&';
      pos = amp + 1;
      continue;
    }

    const token = input.slice(amp + 1, semi);
    let decoded = null;

    if (token.startsWith('#x') || token.startsWith('#X')) {
      const hex = token.slice(2);
      if (hex.length > 0 && hex.length <= 6 && isAllHex(hex)) {
        const cp = parseInt(hex, 16);
        if (cp >= 0x20 && cp !== 0x7f && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
          decoded = String.fromCodePoint(cp);
        }
      }
    } else if (token.startsWith('#')) {
      const dec = token.slice(1);
      if (dec.length > 0 && dec.length <= 7 && isAllDigits(dec)) {
        const cp = parseInt(dec, 10);
        if (cp >= 0x20 && cp !== 0x7f && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
          decoded = String.fromCodePoint(cp);
        }
      }
    } else {
      const lowerTok = token.toLowerCase();
      if (NAMED_HTML_ENTITIES.has(lowerTok)) {
        decoded = NAMED_HTML_ENTITIES.get(lowerTok);
      }
    }

    if (decoded !== null) {
      out += decoded;
      pos = semi + 1;
    } else {
      out += '&';
      pos = amp + 1;
    }
  }
  return out;
}

function isAllDigits(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

function isAllHex(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ok = (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);
    if (!ok) return false;
  }
  return true;
}

function isAsciiSpace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isTagNameChar(code) {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 48 && code <= 57) ||
    code === 45 ||
    code === 58
  );
}

function parseTagAttributesLinear(str, start, end) {
  const attrs = new Map();
  let i = start;

  while (i < end) {
    while (i < end && (isAsciiSpace(str.charCodeAt(i)) || str.charCodeAt(i) === 47)) i++;
    if (i >= end) break;

    const nameStart = i;
    while (i < end) {
      const c = str.charCodeAt(i);
      if (isAsciiSpace(c) || c === 61 || c === 47 || c === 62 || c === 34 || c === 39) break;
      i++;
    }
    const name = str.slice(nameStart, i).toLowerCase();
    if (!name) {
      i++;
      continue;
    }

    while (i < end && isAsciiSpace(str.charCodeAt(i))) i++;

    let value = '';
    if (i < end && str.charCodeAt(i) === 61) {
      i++;
      while (i < end && isAsciiSpace(str.charCodeAt(i))) i++;
      if (i < end && (str.charCodeAt(i) === 34 || str.charCodeAt(i) === 39)) {
        const quote = str.charCodeAt(i++);
        const valStart = i;
        while (i < end && str.charCodeAt(i) !== quote) i++;
        value = str.slice(valStart, i);
        if (i < end && str.charCodeAt(i) === quote) i++;
      } else {
        const valStart = i;
        while (i < end) {
          const c = str.charCodeAt(i);
          if (isAsciiSpace(c) || c === 62) break;
          i++;
        }
        value = str.slice(valStart, i);
      }
    }

    if (!attrs.has(name)) {
      attrs.set(name, value);
    }
  }
  return attrs;
}

function findClosingTagLinear(lowerHtml, tagName, fromIdx) {
  const needle = `</${tagName}`;
  const nLen = needle.length;
  const hLen = lowerHtml.length;
  let searchPos = fromIdx;

  while (searchPos < hLen) {
    const idx = lowerHtml.indexOf(needle, searchPos);
    if (idx === -1) return { closeStart: -1, afterClose: hLen };
    const afterName = idx + nLen;
    if (afterName >= hLen) return { closeStart: idx, afterClose: hLen };
    const nextCode = lowerHtml.charCodeAt(afterName);
    if (nextCode === 62 || isAsciiSpace(nextCode) || nextCode === 47) {
      const closeGt = lowerHtml.indexOf('>', afterName);
      return {
        closeStart: idx,
        afterClose: closeGt === -1 ? hLen : closeGt + 1,
      };
    }
    searchPos = afterName;
  }
  return { closeStart: -1, afterClose: hLen };
}

function collapseWhitespaceLinear(str) {
  const s = String(str || '');
  let out = '';
  let pendingSpace = false;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (isAsciiSpace(code)) {
      if (out.length > 0) pendingSpace = true;
    } else if (code < 0x20 || code === 0x7f) {
      continue;
    } else {
      if (pendingSpace) {
        out += ' ';
        pendingSpace = false;
      }
      out += s[i];
    }
  }
  return out;
}

function collectJsonLdTypes(node, outSet, depth = 0) {
  if (depth > 16 || node === null || node === undefined) return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      collectJsonLdTypes(node[i], outSet, depth + 1);
    }
    return;
  }
  if (typeof node !== 'object') return;

  const rawType = node['@type'];
  if (typeof rawType === 'string') {
    const t = rawType.trim();
    if (t) outSet.add(t);
  } else if (Array.isArray(rawType)) {
    for (let i = 0; i < rawType.length; i++) {
      if (typeof rawType[i] === 'string' && rawType[i].trim()) {
        outSet.add(rawType[i].trim());
      }
    }
  }

  if (node['@graph'] !== undefined) {
    collectJsonLdTypes(node['@graph'], outSet, depth + 1);
  }
}

export function parseHtmlSeoSignals(html = '') {
  const raw = typeof html === 'string' ? html : String(html || '');
  const input = raw.length > MAX_VERIFY_HTML_BYTES ? raw.slice(0, MAX_VERIFY_HTML_BYTES) : raw;
  const lower = input.toLowerCase();
  const len = input.length;

  let title = '';
  let metaDescription = '';
  let robots = '';
  let googlebot = '';
  let canonical = '';
  let ogTitle = '';
  let ogDescription = '';
  let ogImage = '';
  const jsonLdBlocks = [];
  const images = [];
  const seenImgSrcs = new Set();

  let pos = 0;
  while (pos < len) {
    const lt = input.indexOf('<', pos);
    if (lt === -1) break;

    if (lt + 1 >= len) break;

    // HTML comment: <!-- ... -->
    if (input.startsWith('<!--', lt)) {
      const endComment = input.indexOf('-->', lt + 4);
      pos = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Declaration / DOCTYPE / Processing Instruction: <! ... > or <? ... >
    const second = input.charCodeAt(lt + 1);
    if (second === 33 || second === 63) {
      const endDecl = input.indexOf('>', lt + 2);
      pos = endDecl === -1 ? len : endDecl + 1;
      continue;
    }

    // Closing tag: </...>
    if (second === 47) {
      const endClose = input.indexOf('>', lt + 2);
      pos = endClose === -1 ? len : endClose + 1;
      continue;
    }

    // Parse opening tag name linearly
    let nameEnd = lt + 1;
    while (nameEnd < len && isTagNameChar(input.charCodeAt(nameEnd))) nameEnd++;
    if (nameEnd === lt + 1) {
      pos = lt + 1;
      continue;
    }

    const boundaryCode = nameEnd < len ? input.charCodeAt(nameEnd) : 62;
    if (boundaryCode !== 62 && boundaryCode !== 47 && !isAsciiSpace(boundaryCode)) {
      pos = nameEnd;
      continue;
    }

    const tagName = lower.slice(lt + 1, nameEnd);

    // Find closing '>' of this opening tag respecting quoted attribute values.
    // On unclosed quote/tag at EOF we terminate immediately -> strictly O(n).
    let gt = -1;
    let quoteChar = 0;
    for (let j = nameEnd; j < len; j++) {
      const ch = input.charCodeAt(j);
      if (quoteChar !== 0) {
        if (ch === quoteChar) quoteChar = 0;
      } else if (ch === 34 || ch === 39) {
        quoteChar = ch;
      } else if (ch === 62) {
        gt = j;
        break;
      }
    }

    if (gt === -1) break;

    const attrEnd = gt > nameEnd && input.charCodeAt(gt - 1) === 47 ? gt - 1 : gt;
    pos = gt + 1;

    if (tagName === 'title') {
      const { closeStart, afterClose } = findClosingTagLinear(lower, 'title', pos);
      if (closeStart !== -1 && !title) {
        const inner = input.slice(pos, closeStart);
        title = collapseWhitespaceLinear(decodeHtmlEntitiesLinear(inner));
      }
      pos = afterClose;
      continue;
    }

    if (tagName === 'style' || tagName === 'textarea' || tagName === 'template' || tagName === 'noscript' || tagName === 'svg') {
      const { afterClose } = findClosingTagLinear(lower, tagName, pos);
      pos = afterClose;
      continue;
    }

    if (tagName === 'script') {
      const attrs = parseTagAttributesLinear(input, nameEnd, attrEnd);
      const { closeStart, afterClose } = findClosingTagLinear(lower, 'script', pos);
      const typeAttr = decodeHtmlEntitiesLinear(attrs.get('type') || '')
        .trim()
        .toLowerCase()
        .split(';')[0]
        .trim();

      if (typeAttr === 'application/ld+json') {
        const rawBlock = closeStart !== -1 ? input.slice(pos, closeStart).trim() : '';
        const blockIdx = jsonLdBlocks.length;
        if (!rawBlock) {
          jsonLdBlocks.push({
            index: blockIdx,
            valid: false,
            error: 'Empty JSON-LD script block',
            types: [],
            rawLength: 0,
          });
        } else {
          try {
            const parsedJson = stripForbiddenKeysDeep(JSON.parse(rawBlock), 0);
            if (!parsedJson || typeof parsedJson !== 'object') {
              jsonLdBlocks.push({
                index: blockIdx,
                valid: false,
                error: 'JSON-LD payload must be a JSON object or array',
                types: [],
                rawLength: rawBlock.length,
              });
            } else {
              const typeSet = new Set();
              collectJsonLdTypes(parsedJson, typeSet, 0);
              jsonLdBlocks.push({
                index: blockIdx,
                valid: true,
                error: null,
                types: [...typeSet],
                rawLength: rawBlock.length,
              });
            }
          } catch (err) {
            jsonLdBlocks.push({
              index: blockIdx,
              valid: false,
              error: err?.message ? `JSON syntax error: ${err.message}` : 'Invalid JSON-LD syntax',
              types: [],
              rawLength: rawBlock.length,
            });
          }
        }
      }
      pos = afterClose;
      continue;
    }

    if (tagName === 'meta') {
      const attrs = parseTagAttributesLinear(input, nameEnd, attrEnd);
      const nameAttr = decodeHtmlEntitiesLinear(attrs.get('name') || '').trim().toLowerCase();
      const propAttr = decodeHtmlEntitiesLinear(attrs.get('property') || '').trim().toLowerCase();
      const contentAttr = collapseWhitespaceLinear(decodeHtmlEntitiesLinear(attrs.get('content') || ''));

      if (nameAttr === 'description' && !metaDescription && contentAttr) {
        metaDescription = contentAttr;
      } else if (nameAttr === 'robots' && !robots && contentAttr) {
        robots = contentAttr;
      } else if (nameAttr === 'googlebot' && !googlebot && contentAttr) {
        googlebot = contentAttr;
      } else if ((propAttr === 'og:title' || nameAttr === 'og:title') && !ogTitle && contentAttr) {
        ogTitle = contentAttr;
      } else if ((propAttr === 'og:description' || nameAttr === 'og:description') && !ogDescription && contentAttr) {
        ogDescription = contentAttr;
      } else if ((propAttr === 'og:image' || nameAttr === 'og:image') && !ogImage && contentAttr) {
        ogImage = contentAttr;
      }
      continue;
    }

    if (tagName === 'link') {
      const attrs = parseTagAttributesLinear(input, nameEnd, attrEnd);
      const relAttr = decodeHtmlEntitiesLinear(attrs.get('rel') || '').trim().toLowerCase();
      if (relAttr) {
        const tokens = relAttr.split(/\s+/);
        if (tokens.includes('canonical') && !canonical) {
          const hrefAttr = decodeHtmlEntitiesLinear(attrs.get('href') || '').trim();
          if (hrefAttr) canonical = hrefAttr;
        }
      }
      continue;
    }

    if (tagName === 'img' && images.length < MAX_VERIFY_IMAGES_PER_PAGE) {
      const attrs = parseTagAttributesLinear(input, nameEnd, attrEnd);
      const src = decodeHtmlEntitiesLinear(attrs.get('src') || '').trim();
      if (!src) continue;
      const lowerSrc = src.toLowerCase();
      if (
        lowerSrc.startsWith('data:') ||
        lowerSrc.startsWith('blob:') ||
        lowerSrc.startsWith('javascript:') ||
        lowerSrc.startsWith('vbscript:')
      ) {
        continue;
      }
      if (seenImgSrcs.has(src)) continue;
      seenImgSrcs.add(src);
      const alt = collapseWhitespaceLinear(decodeHtmlEntitiesLinear(attrs.get('alt') || ''));
      images.push({ src, alt });
    }
  }

  return {
    title,
    metaDescription,
    robots,
    googlebot,
    canonical,
    ogTitle,
    ogDescription,
    ogImage,
    jsonLdBlocks,
    images,
  };
}

// ============================================================================
// 4. Auto-Manifest Builder From Vyplo DB (100% Portable ctx.db)
// ============================================================================

function extractConcreteSchemaTypeFromRow(schemaType, schemaDataJson) {
  const st = cleanStr(schemaType || '', 80);
  if (!st || st.toLowerCase() === 'none') return '';
  if (st !== 'Custom') return st;
  try {
    const parsed = JSON.parse(String(schemaDataJson || '{}'));
    const inner = typeof parsed?.custom_json === 'string'
      ? JSON.parse(parsed.custom_json)
      : (parsed?.custom_json && typeof parsed.custom_json === 'object' ? parsed.custom_json : parsed);
    if (inner && typeof inner === 'object') {
      const rawType = inner['@type'];
      if (typeof rawType === 'string' && rawType.trim()) return cleanStr(rawType, 80);
      if (Array.isArray(rawType)) {
        const hit = rawType.find((t) => typeof t === 'string' && t.trim());
        if (hit) return cleanStr(hit, 80);
      }
    }
  } catch {}
  return 'Custom';
}

function rowHasValidSchema(schemaType, schemaDataJson) {
  const st = cleanStr(schemaType || '', 80);
  if (!st || st.toLowerCase() === 'none') return false;
  if (st === 'Custom') {
    try {
      const parsed = JSON.parse(String(schemaDataJson || '{}'));
      if (parsed && typeof parsed.custom_json === 'string' && parsed.custom_json.trim()) {
        const inner = JSON.parse(parsed.custom_json);
        return Boolean(inner && typeof inner === 'object');
      }
      if (parsed && typeof parsed === 'object' && parsed.custom_json && typeof parsed.custom_json === 'object') {
        return true;
      }
      if (parsed && typeof parsed === 'object' && parsed['@type']) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
  return true;
}

function rowExpectsNoindex(robotsIndex, robotsMetaJson) {
  if (Number(robotsIndex) === 0) return true;
  if (!robotsMetaJson) return false;
  try {
    const parsed = typeof robotsMetaJson === 'string' ? JSON.parse(robotsMetaJson) : robotsMetaJson;
    if (parsed && typeof parsed === 'object') {
      if (parsed.noindex === true || parsed.index === false || Number(parsed.robots_index) === 0) {
        return true;
      }
    }
  } catch {}
  return false;
}

export async function buildAutoManifestFromDb(ctx, { limit = 50, lang = '', includeDrafts = false } = {}) {
  const safeLimit = Math.max(1, Math.min(MAX_VERIFY_ENTRIES_CLI, Number(limit) || 50));
  const safeLang = cleanStr(lang || '', 10).toLowerCase();

  let siteConfig = { default_lang: 'en', languages: ['en'], url_mode: 'prefixed' };
  try {
    const scRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
    if (scRow?.value_json) {
      const parsedCfg = JSON.parse(scRow.value_json);
      if (parsedCfg && typeof parsedCfg === 'object') siteConfig = parsedCfg;
    }
  } catch {}

  const whereParts = includeDrafts
    ? ["c.status IN ('published', 'draft', 'scheduled')"]
    : ["c.status = 'published'"];
  const params = [];
  if (safeLang && /^[a-z]{2,3}(?:-[a-z0-9]{2,6})?$/.test(safeLang)) {
    whereParts.push('ct.lang = ?');
    params.push(safeLang);
  }
  params.push(safeLimit);

  const rows = await ctx.db.all(
    `SELECT c.id, c.post_type, c.status, c.robots_meta_json,
            ct.lang, ct.slug, ct.title, ct.seo_title, ct.seo_description,
            ct.canonical_url, ct.robots_index, ct.schema_type, ct.schema_data_json,
            m.storage_key AS featured_key
     FROM content c
     JOIN content_translations ct ON ct.content_id = c.id
     LEFT JOIN media m ON m.id = c.featured_media_id
     WHERE ${whereParts.join(' AND ')}
     ORDER BY c.id DESC, ct.id ASC
     LIMIT ?`,
    params
  );

  let redirectRows = [];
  try {
    redirectRows = await ctx.db.all(
      `SELECT from_path, to_path, status_code, group_name, source_type
       FROM redirects
       WHERE enabled = 1 AND match_type = 'exact' AND status_code IN (301, 302, 307, 308)
       ORDER BY CASE WHEN group_name = 'migration' THEN 0 WHEN source_type = 'auto' THEN 1 ELSE 2 END, id DESC
       LIMIT 2000`
    );
  } catch {
    redirectRows = [];
  }

  const redirectByTarget = new Map();
  for (const r of redirectRows || []) {
    const normTo = normalizeComparePath(r.to_path);
    const normFrom = normalizeManifestPathname(r.from_path);
    if (!normTo || !normFrom || normTo === normalizeComparePath(normFrom)) continue;
    if (!redirectByTarget.has(normTo)) {
      redirectByTarget.set(normTo, normFrom);
    }
  }

  // Load primary category slug per content_id if post_url_pattern uses {category}
  const needsCategoryPattern = String(siteConfig?.post_url_pattern || '').includes('{category}');
  const primaryCatSlugByCid = new Map();
  if (needsCategoryPattern && rows?.length) {
    try {
      const termRows = await ctx.db.all(
        `SELECT ctr.content_id, tt.lang, tt.slug
         FROM content_terms ctr
         JOIN terms t ON t.id = ctr.term_id AND t.taxonomy = 'category'
         JOIN term_translations tt ON tt.term_id = t.id
         ORDER BY ctr.id ASC`
      );
      for (const tr of termRows || []) {
        const key = `${tr.content_id}:${tr.lang}`;
        if (!primaryCatSlugByCid.has(key) && tr.slug) {
          primaryCatSlugByCid.set(key, String(tr.slug));
        }
      }
    } catch {}
  }

  const entries = [];
  for (const row of rows || []) {
    const rowLang = cleanStr(row.lang || 'en', 10).toLowerCase() || 'en';
    const rowSlug = cleanStr(row.slug || '', 240);
    if (!rowSlug) continue;
    const catSlug = primaryCatSlugByCid.get(`${row.id}:${rowLang}`) || '';
    const pubUrl = resolveEntryPublicUrl(siteConfig, {
      postType: row.post_type === 'page' ? 'page' : 'post',
      lang: rowLang,
      slug: rowSlug,
      categorySlug: catSlug,
    });
    let newPath = pubUrl.displayPath || `/${rowLang}/${rowSlug}`;
    try {
      newPath = decodeURIComponent(newPath);
    } catch {}
    const oldPath = redirectByTarget.get(normalizeComparePath(newPath)) || '';
    const schemaType = cleanStr(row.schema_type || '', 80);
    const hasSchema = rowHasValidSchema(schemaType, row.schema_data_json);
    const concreteSchemaType = hasSchema ? extractConcreteSchemaTypeFromRow(schemaType, row.schema_data_json) : '';
    const featuredImageUrl = row.featured_key ? `/media/${encodeMediaUrlPath(row.featured_key)}` : '';
    const expectsNoindex = rowExpectsNoindex(row.robots_index, row.robots_meta_json);

    entries.push({
      old_path: oldPath,
      new_path: newPath,
      slug: rowSlug,
      lang: rowLang,
      post_type: row.post_type === 'page' ? 'page' : 'post',
      status: row.status || 'published',
      title: cleanStr(row.title || '', 300),
      seo_title: cleanStr(row.seo_title || '', 300),
      seo_description: cleanStr(row.seo_description || '', 600),
      canonical_url: cleanStr(row.canonical_url || '', 600),
      has_schema: hasSchema,
      schema_type: hasSchema ? schemaType : '',
      ...(concreteSchemaType ? { expected_schema_type: concreteSchemaType } : {}),
      featured_image_url: featuredImageUrl,
      ...(expectsNoindex ? { expects_noindex: true } : {}),
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    source: 'vyplo-db-auto',
    entries,
  };
}

// ============================================================================
// 5. Portable Fetchers (In-Process Cookie-Less & External SSRF-Safe)
// ============================================================================

export function createInternalVyploFetcher(ctx, baseUrl) {
  const baseCheck = validateAuditBaseUrl(baseUrl);
  if (!baseCheck.ok) {
    throw new Error(baseCheck.error);
  }
  const baseOrigin = baseCheck.origin;

  return async function internalVyploFetcher(rawUrl, options = {}) {
    const method = String(options.method || 'GET').toUpperCase() === 'HEAD' ? 'HEAD' : 'GET';
    const maxBytes = Math.max(0, Math.min(MAX_VERIFY_HTML_BYTES, Number(options.maxBytes ?? MAX_VERIFY_HTML_BYTES)));

    let targetParsed;
    try {
      targetParsed = new URL(String(rawUrl || ''), baseOrigin);
    } catch {
      return { ok: false, status: 0, headers: new Headers(), location: '', contentType: '', text: '', finalUrl: String(rawUrl || ''), error: 'Invalid target URL' };
    }

    if (targetParsed.origin !== baseOrigin) {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: targetParsed.toString(),
        error: `Blocked cross-origin internal fetch (${targetParsed.origin})`,
      };
    }

    if (isRestrictedAdminPath(targetParsed.pathname)) {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: targetParsed.toString(),
        error: 'Blocked internal fetch to restricted /admin route',
      };
    }

    // Handle built-in theme assets when running in-process on Node.js (no ctx.assets binding)
    if (!ctx?.assets && BUILTIN_STATIC_ASSETS.has(targetParsed.pathname)) {
      const mime = BUILTIN_STATIC_ASSETS.get(targetParsed.pathname);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': mime }),
        location: '',
        contentType: mime,
        text: '',
        finalUrl: targetParsed.toString(),
        error: null,
      };
    }

    if (typeof ctx?._internalFetch !== 'function') {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: targetParsed.toString(),
        error: 'Internal Vyplo request handler (_internalFetch) is unavailable',
      };
    }

    // Fresh cookie-less, credential-less Request to prevent privilege escalation
    const req = new Request(targetParsed.toString(), {
      method,
      headers: {
        Accept: method === 'HEAD' ? '*/*' : 'text/html,application/xhtml+xml,*/*;q=0.8',
        'User-Agent': 'Vyplo-SEO-Auditor/1.0',
      },
    });

    try {
      const res = await ctx._internalFetch(req);
      const status = Number(res?.status || 0);
      const headers = res?.headers instanceof Headers ? res.headers : new Headers(res?.headers || {});
      const location = headers.get('location') || '';
      const contentType = headers.get('content-type') || '';
      const shouldRead =
        options.readBody !== undefined
          ? Boolean(options.readBody)
          : method !== 'HEAD' && status >= 200 && status < 300;

      let text = '';
      if (shouldRead && maxBytes > 0) {
        const readRes = await readResponseTextBounded(res, maxBytes);
        text = readRes.text;
      } else {
        try { await res?.body?.cancel(); } catch {}
      }

      return {
        ok: true,
        status,
        headers,
        location,
        contentType,
        text,
        finalUrl: targetParsed.toString(),
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: targetParsed.toString(),
        error: err?.message || 'Internal fetch failed',
      };
    }
  };
}

export function createExternalSafeFetcher(baseUrl, { allowNonStandardPorts = false } = {}) {
  const baseCheck = validateAuditBaseUrl(baseUrl);
  if (!baseCheck.ok) {
    throw new Error(baseCheck.error);
  }
  // Upfront SSRF check on the baseUrl itself (blocks loopback, RFC1918, IPv6 ULA/link-local, metadata IPs)
  const safeBaseParsed = assertSafeExternalUrl(baseCheck.baseUrl, { allowNonStandardPorts });
  const baseOrigin = safeBaseParsed.origin;

  return async function externalSafeFetcher(rawUrl, options = {}) {
    const method = String(options.method || 'GET').toUpperCase() === 'HEAD' ? 'HEAD' : 'GET';
    const maxBytes = Math.max(0, Math.min(MAX_VERIFY_HTML_BYTES, Number(options.maxBytes ?? MAX_VERIFY_HTML_BYTES)));
    const timeoutMs = Math.max(500, Math.min(30000, Number(options.timeoutMs ?? 8000)));
    const wantReadBody = options.readBody !== undefined ? Boolean(options.readBody) : method !== 'HEAD';

    let targetParsed;
    try {
      targetParsed = assertSafeExternalUrl(new URL(String(rawUrl || ''), baseOrigin).toString(), {
        allowNonStandardPorts,
      });
    } catch (err) {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: String(rawUrl || ''),
        error: err?.message || 'Blocked unsafe external URL',
      };
    }

    // Strict same-origin containment so a manifest cannot make Vyplo probe third-party hosts
    if (targetParsed.origin !== baseOrigin) {
      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: targetParsed.toString(),
        error: `Blocked cross-origin external fetch (${targetParsed.origin})`,
      };
    }

    const reqHeaders = {
      Accept: method === 'HEAD' ? '*/*' : 'text/html,application/xhtml+xml,*/*;q=0.8',
      'User-Agent': 'Vyplo-SEO-Auditor/1.0',
    };

    try {
      const fetched = await safeFetchExternal(targetParsed.toString(), {
        method,
        headers: reqHeaders,
        maxRedirects: 0,
        sameOriginOnly: true,
        readBody: wantReadBody && maxBytes > 0,
        maxBytes: Math.max(1, maxBytes),
        timeoutMs,
        allowNonStandardPorts,
      });

      const res = fetched.response;
      const status = Number(res?.status || 0);
      const headers = res?.headers instanceof Headers ? res.headers : new Headers(res?.headers || {});
      const location = headers.get('location') || '';
      const contentType = headers.get('content-type') || '';
      let text = '';
      if (fetched.bytes) {
        text = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
      } else {
        try { await res?.body?.cancel(); } catch {}
      }

      return {
        ok: true,
        status,
        headers,
        location,
        contentType,
        text,
        finalUrl: fetched.finalUrl || targetParsed.toString(),
        error: null,
      };
    } catch (err) {
      const msg = String(err?.message || 'External fetch failed');

      if (msg === 'Redirect blocked: cross-origin redirect not allowed') {
        return {
          ok: false,
          status: 0,
          headers: new Headers(),
          location: '',
          contentType: '',
          text: '',
          finalUrl: targetParsed.toString(),
          error: 'Blocked cross-origin redirect target',
        };
      }

      // safeFetchExternal(..., { maxRedirects: 0 }) throws 'Redirect blocked or too many redirects'
      // when the server responds with a 3xx + Location header. Probe with sameOriginOnly: true
      // so off-origin Location headers are rejected BEFORE any outbound hop occurs.
      if (msg === 'Redirect blocked or too many redirects') {
        try {
          const hop1 = await safeFetchExternal(targetParsed.toString(), {
            method: 'GET',
            headers: reqHeaders,
            maxRedirects: 1,
            sameOriginOnly: true,
            readBody: false,
            maxBytes: Math.max(1, maxBytes),
            timeoutMs,
            allowNonStandardPorts,
          });
          try { await hop1.response?.body?.cancel(); } catch {}
          const hopFinalUrl = hop1.finalUrl || '';
          let hopOriginOk = false;
          try {
            hopOriginOk = new URL(hopFinalUrl).origin === baseOrigin;
          } catch {}
          if (!hopOriginOk) {
            return {
              ok: false,
              status: 0,
              headers: new Headers(),
              location: hopFinalUrl,
              contentType: '',
              text: '',
              finalUrl: targetParsed.toString(),
              error: 'Blocked cross-origin redirect target',
            };
          }
          const rawHopStatus = Number(hop1.response?.status || 0);
          const isExplicit3xx = rawHopStatus >= 300 && rawHopStatus < 400;
          return {
            ok: true,
            status: isExplicit3xx ? rawHopStatus : 300,
            statusUnverified: !isExplicit3xx,
            headers: new Headers({ location: hopFinalUrl }),
            location: hopFinalUrl,
            contentType: hop1.response?.headers?.get('content-type') || '',
            text: '',
            finalUrl: targetParsed.toString(),
            error: null,
          };
        } catch (hop1Err) {
          const h1Msg = String(hop1Err?.message || '');
          if (h1Msg === 'Redirect blocked: cross-origin redirect not allowed') {
            return {
              ok: false,
              status: 0,
              headers: new Headers(),
              location: '',
              contentType: '',
              text: '',
              finalUrl: targetParsed.toString(),
              error: 'Blocked cross-origin redirect target',
            };
          }
          if (h1Msg === 'Redirect blocked or too many redirects') {
            try {
              const chainRes = await safeFetchExternal(targetParsed.toString(), {
                method: 'GET',
                headers: reqHeaders,
                maxRedirects: MAX_REDIRECT_HOPS,
                sameOriginOnly: true,
                readBody: false,
                maxBytes: Math.max(1, maxBytes),
                timeoutMs,
                allowNonStandardPorts,
              });
              try { await chainRes.response?.body?.cancel(); } catch {}
              const chainFinalUrl = chainRes.finalUrl || '';
              let chainOriginOk = false;
              try {
                chainOriginOk = new URL(chainFinalUrl).origin === baseOrigin;
              } catch {}
              if (!chainOriginOk) {
                return {
                  ok: false,
                  status: 0,
                  headers: new Headers(),
                  location: chainFinalUrl,
                  contentType: '',
                  text: '',
                  finalUrl: targetParsed.toString(),
                  error: 'Blocked cross-origin redirect chain target',
                };
              }
              return {
                ok: true,
                status: 300,
                statusUnverified: true,
                headers: new Headers({ location: chainFinalUrl }),
                location: chainFinalUrl,
                contentType: chainRes.response?.headers?.get('content-type') || '',
                text: '',
                finalUrl: chainFinalUrl,
                resolvedChain: true,
                chainFinalStatus: Number(chainRes.response?.status || 0),
                error: null,
              };
            } catch (chainErr) {
              const cMsg = String(chainErr?.message || '');
              if (cMsg === 'Redirect blocked: cross-origin redirect not allowed') {
                return {
                  ok: false,
                  status: 0,
                  headers: new Headers(),
                  location: '',
                  contentType: '',
                  text: '',
                  finalUrl: targetParsed.toString(),
                  error: 'Blocked cross-origin redirect chain target',
                };
              }
              return {
                ok: false,
                status: 0,
                headers: new Headers(),
                location: '',
                contentType: '',
                text: '',
                finalUrl: targetParsed.toString(),
                error:
                  cMsg === 'Redirect blocked or too many redirects'
                    ? `Too many redirects or redirect loop (> ${MAX_REDIRECT_HOPS} hops)`
                    : cMsg || 'External redirect probe failed',
              };
            }
          }
          return {
            ok: false,
            status: 0,
            headers: new Headers(),
            location: '',
            contentType: '',
            text: '',
            finalUrl: targetParsed.toString(),
            error: h1Msg || 'External redirect probe failed',
          };
        }
      }

      return {
        ok: false,
        status: 0,
        headers: new Headers(),
        location: '',
        contentType: '',
        text: '',
        finalUrl: targetParsed.toString(),
        error: msg,
      };
    }
  };
}

// ============================================================================
// 6. Core Audit Orchestrator (Redirects, Target HTTP, SEO Diff, JSON-LD, Images)
// ============================================================================

async function invokeFetcher(fetcher, url, opts = {}) {
  try {
    const raw = await fetcher(url, opts);
    if (!raw) {
      return { ok: false, status: 0, headers: new Headers(), location: '', contentType: '', text: '', finalUrl: url, error: 'Empty fetcher response' };
    }

    // Normalize standard Web Response objects (e.g. from custom test fetchers)
    if (typeof Response !== 'undefined' && raw instanceof Response) {
      const status = Number(raw.status || 0);
      const headers = raw.headers instanceof Headers ? raw.headers : new Headers();
      const location = headers.get('location') || '';
      const contentType = headers.get('content-type') || '';
      const method = String(opts.method || 'GET').toUpperCase();
      const shouldRead =
        opts.readBody !== undefined
          ? Boolean(opts.readBody)
          : method !== 'HEAD' && status >= 200 && status < 300;
      const maxBytes = Number(opts.maxBytes ?? MAX_VERIFY_HTML_BYTES);
      let text = '';
      if (shouldRead && maxBytes > 0) {
        const readRes = await readResponseTextBounded(raw, maxBytes);
        text = readRes.text;
      } else {
        try { await raw.body?.cancel(); } catch {}
      }
      return {
        ok: true,
        status,
        headers,
        location,
        contentType,
        text,
        finalUrl: raw.url || url,
        error: null,
      };
    }

    const headers = raw.headers instanceof Headers ? raw.headers : new Headers(raw.headers || {});
    const location = raw.location !== undefined ? String(raw.location || '') : headers.get('location') || '';
    const contentType = raw.contentType !== undefined ? String(raw.contentType || '') : headers.get('content-type') || '';
    return {
      ok: raw.ok !== false && !raw.error,
      status: Number(raw.status || 0),
      headers,
      location,
      contentType,
      text: typeof raw.text === 'string' ? raw.text : '',
      finalUrl: raw.finalUrl || url,
      statusUnverified: Boolean(raw.statusUnverified),
      resolvedChain: Boolean(raw.resolvedChain),
      chainFinalStatus: raw.chainFinalStatus !== undefined ? Number(raw.chainFinalStatus) : undefined,
      error: raw.error ? String(raw.error) : null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      headers: new Headers(),
      location: '',
      contentType: '',
      text: '',
      finalUrl: url,
      error: err?.message || 'Fetch error',
    };
  }
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function loop() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const count = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  const workers = [];
  for (let i = 0; i < count; i++) workers.push(loop());
  await Promise.all(workers);
  return results;
}

async function stepRedirectCheck({ startUrl, expectedNewPath, baseOrigin, fetcher, timeoutMs }) {
  const hops = [];
  const visited = new Set([startUrl]);
  let curUrl = startUrl;
  const compareExpected = normalizeComparePath(expectedNewPath);

  for (let step = 0; step <= MAX_REDIRECT_HOPS; step++) {
    const res = await invokeFetcher(fetcher, curUrl, {
      method: 'GET',
      redirect: 'manual',
      timeoutMs,
      maxBytes: MAX_VERIFY_HTML_BYTES,
      readBody: false,
    });

    if (!res.ok) {
      return {
        status: 'fail',
        httpStatus: 0,
        hops,
        isChain: false,
        message: res.error || 'Redirect check request failed',
      };
    }

    if (res.resolvedChain) {
      const chainDest = res.location || res.finalUrl || '';
      hops.push({ url: curUrl, status: res.status || 301, location: chainDest });
      let finalPath = '';
      try {
        finalPath = normalizeComparePath(new URL(chainDest, curUrl).pathname);
      } catch {}
      const chainStatus = Number(res.chainFinalStatus || 0);
      if (chainStatus < 200 || chainStatus >= 300) {
        return {
          status: 'fail',
          httpStatus: chainStatus,
          hops,
          isChain: true,
          message: `Redirect chain ended with HTTP ${chainStatus}`,
        };
      }
      if (compareExpected && finalPath !== compareExpected) {
        return {
          status: 'fail',
          httpStatus: chainStatus,
          hops,
          isChain: true,
          message: `Redirect chain landed on ${finalPath || chainDest} instead of ${expectedNewPath}`,
        };
      }
      return {
        status: 'warn',
        httpStatus: chainStatus,
        hops,
        isChain: true,
        message: 'Redirect chain detected (multiple hops)',
      };
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.location || '';
      hops.push({ url: curUrl, status: res.status, location: loc, ...(res.statusUnverified ? { statusUnverified: true } : {}) });

      if (!loc) {
        return {
          status: 'fail',
          httpStatus: res.status,
          hops,
          isChain: hops.length > 1,
          message: `HTTP ${res.status} redirect missing Location header`,
        };
      }

      let nextParsed;
      try {
        nextParsed = new URL(loc, curUrl);
      } catch {
        return {
          status: 'fail',
          httpStatus: res.status,
          hops,
          isChain: hops.length > 1,
          message: `Invalid redirect Location header: ${loc}`,
        };
      }

      if (nextParsed.origin !== baseOrigin) {
        return {
          status: 'fail',
          httpStatus: res.status,
          hops,
          isChain: hops.length > 1,
          message: `Redirect points to external origin (${nextParsed.origin})`,
        };
      }

      const nextUrl = nextParsed.toString();
      if (visited.has(nextUrl)) {
        return {
          status: 'fail',
          httpStatus: res.status,
          hops,
          isChain: false,
          isLoop: true,
          message: 'Redirect loop detected',
        };
      }

      if (hops.length > MAX_REDIRECT_HOPS) {
        return {
          status: 'fail',
          httpStatus: res.status,
          hops,
          isChain: true,
          message: `Too many redirects (exceeded ${MAX_REDIRECT_HOPS} hops)`,
        };
      }

      visited.add(nextUrl);
      curUrl = nextUrl;
      continue;
    }

    // Reached non-3xx terminal response
    if (hops.length === 0) {
      return {
        status: 'fail',
        httpStatus: res.status,
        hops,
        isChain: false,
        message:
          res.status === 404
            ? 'Old path returned 404 (missing 301 redirect)'
            : `Old path returned HTTP ${res.status} instead of 301/308 redirect`,
      };
    }

    const finalPath = normalizeComparePath(new URL(curUrl).pathname);
    if (res.status < 200 || res.status >= 300) {
      return {
        status: 'fail',
        httpStatus: res.status,
        hops,
        isChain: hops.length > 1,
        message: `Redirect destination returned HTTP ${res.status}`,
      };
    }

    if (compareExpected && finalPath !== compareExpected) {
      return {
        status: 'fail',
        httpStatus: res.status,
        hops,
        isChain: hops.length > 1,
        message: `Redirect landed on ${new URL(curUrl).pathname} instead of expected ${expectedNewPath}`,
      };
    }

    if (hops.length > 1) {
      return {
        status: 'warn',
        httpStatus: res.status,
        hops,
        isChain: true,
        message: `Redirect chain detected (${hops.length} hops)`,
      };
    }

    const firstHop = hops[0];
    const firstCode = firstHop.status;
    if (firstHop.statusUnverified) {
      return {
        status: 'warn',
        httpStatus: firstCode,
        hops,
        isChain: false,
        message: 'Redirect followed to target, but exact 3xx status (301 vs 302/307) requires direct HTTP verification',
      };
    }
    if (firstCode === 301 || firstCode === 308) {
      return {
        status: 'pass',
        httpStatus: firstCode,
        hops,
        isChain: false,
        message: `${firstCode} -> ${new URL(curUrl).pathname}`,
      };
    }

    if (firstCode === 302 || firstCode === 307) {
      return {
        status: 'warn',
        httpStatus: firstCode,
        hops,
        isChain: false,
        message: `Temporary redirect (${firstCode}) instead of permanent 301/308`,
      };
    }

    return {
      status: 'warn',
      httpStatus: firstCode,
      hops,
      isChain: false,
      message: `Non-permanent redirect status (${firstCode})`,
    };
  }

  return {
    status: 'fail',
    httpStatus: 0,
    hops,
    isChain: true,
    message: `Too many redirects (exceeded ${MAX_REDIRECT_HOPS} hops)`,
  };
}

async function fetchTargetPage({ startUrl, baseOrigin, fetcher, timeoutMs }) {
  const hops = [];
  const visited = new Set([startUrl]);
  let curUrl = startUrl;

  for (let step = 0; step <= MAX_REDIRECT_HOPS; step++) {
    const res = await invokeFetcher(fetcher, curUrl, {
      method: 'GET',
      redirect: 'manual',
      timeoutMs,
      maxBytes: MAX_VERIFY_HTML_BYTES,
      readBody: true,
    });

    if (!res.ok) {
      return {
        status: 'fail',
        httpStatus: 0,
        finalUrl: curUrl,
        hops,
        html: '',
        message: res.error || 'Failed to fetch target URL',
      };
    }

    if (res.resolvedChain) {
      const chainDest = res.location || res.finalUrl || curUrl;
      hops.push({ url: curUrl, status: res.status || 301, location: chainDest });
      const finalRes = await invokeFetcher(fetcher, chainDest, {
        method: 'GET',
        redirect: 'manual',
        timeoutMs,
        maxBytes: MAX_VERIFY_HTML_BYTES,
        readBody: true,
      });
      if (!finalRes.ok || finalRes.status !== 200) {
        return {
          status: 'fail',
          httpStatus: finalRes.status || 0,
          finalUrl: chainDest,
          hops,
          html: '',
          message: finalRes.error || `Target redirect chain ended with HTTP ${finalRes.status}`,
        };
      }
      return {
        status: 'warn',
        httpStatus: 200,
        finalUrl: chainDest,
        hops,
        html: finalRes.text,
        headers: finalRes.headers,
        message: 'Target URL resolved via redirect chain',
      };
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.location || '';
      hops.push({ url: curUrl, status: res.status, location: loc, ...(res.statusUnverified ? { statusUnverified: true } : {}) });
      if (!loc) {
        return {
          status: 'fail',
          httpStatus: res.status,
          finalUrl: curUrl,
          hops,
          html: '',
          message: `Target returned HTTP ${res.status} without Location header`,
        };
      }
      let nextParsed;
      try {
        nextParsed = new URL(loc, curUrl);
      } catch {
        return {
          status: 'fail',
          httpStatus: res.status,
          finalUrl: curUrl,
          hops,
          html: '',
          message: `Invalid redirect Location on target URL: ${loc}`,
        };
      }
      if (nextParsed.origin !== baseOrigin) {
        return {
          status: 'fail',
          httpStatus: res.status,
          finalUrl: nextParsed.toString(),
          hops,
          html: '',
          message: `Target redirected to external origin (${nextParsed.origin})`,
        };
      }
      const nextUrl = nextParsed.toString();
      if (visited.has(nextUrl)) {
        return {
          status: 'fail',
          httpStatus: res.status,
          finalUrl: curUrl,
          hops,
          html: '',
          message: 'Redirect loop detected on target URL',
        };
      }
      if (hops.length > MAX_REDIRECT_HOPS) {
        return {
          status: 'fail',
          httpStatus: res.status,
          finalUrl: curUrl,
          hops,
          html: '',
          message: `Target URL exceeded ${MAX_REDIRECT_HOPS} redirect hops`,
        };
      }
      visited.add(nextUrl);
      curUrl = nextUrl;
      continue;
    }

    if (res.status === 200) {
      if (hops.length === 0) {
        return {
          status: 'pass',
          httpStatus: 200,
          finalUrl: curUrl,
          hops,
          html: res.text,
          headers: res.headers,
          message: 'HTTP 200 OK',
        };
      }
      if (hops.length === 1) {
        const startNorm = normalizeComparePath(new URL(startUrl).pathname);
        const endNorm = normalizeComparePath(new URL(curUrl).pathname);
        if (startNorm === endNorm) {
          return {
            status: 'pass',
            httpStatus: 200,
            finalUrl: curUrl,
            hops,
            html: res.text,
            headers: res.headers,
            message: 'HTTP 200 OK (trailing-slash canonicalized)',
          };
        }
        return {
          status: 'warn',
          httpStatus: 200,
          finalUrl: curUrl,
          hops,
          html: res.text,
          headers: res.headers,
          message: `Target URL redirected to ${new URL(curUrl).pathname}`,
        };
      }
      return {
        status: 'warn',
        httpStatus: 200,
        finalUrl: curUrl,
        hops,
        html: res.text,
        headers: res.headers,
        message: `Target URL has redirect chain (${hops.length} hops)`,
      };
    }

    return {
      status: 'fail',
      httpStatus: res.status,
      finalUrl: curUrl,
      hops,
      html: '',
      message: `Target URL returned HTTP ${res.status}`,
    };
  }

  return {
    status: 'fail',
    httpStatus: 0,
    finalUrl: curUrl,
    hops,
    html: '',
    message: `Target URL exceeded ${MAX_REDIRECT_HOPS} redirect hops`,
  };
}

export async function auditMigrationManifest({
  manifest,
  baseUrl,
  fetcher,
  checkImages = true,
  maxEntries = MAX_VERIFY_ENTRIES_WEB,
  includeDrafts = false,
  timeoutMs = 8000,
} = {}) {
  const startedAt = Date.now();

  const baseCheck = validateAuditBaseUrl(baseUrl);
  if (!baseCheck.ok) {
    return { ok: false, error: baseCheck.error };
  }
  const cleanBaseUrl = baseCheck.baseUrl;
  const baseOrigin = baseCheck.origin;

  if (typeof fetcher !== 'function') {
    return { ok: false, error: 'A valid fetcher function is required' };
  }

  const norm = normalizeManifestInput(manifest);
  if (!norm.ok) {
    return { ok: false, error: norm.error };
  }

  const effectiveLimit = Math.max(
    1,
    Math.min(MAX_VERIFY_ENTRIES_CLI, Number(maxEntries) || MAX_VERIFY_ENTRIES_WEB)
  );
  const effectiveTimeout = Math.max(500, Math.min(30000, Number(timeoutMs) || 8000));

  const totalManifestEntries = norm.entries.length;
  const truncated = totalManifestEntries > effectiveLimit;
  const entriesToAudit = truncated ? norm.entries.slice(0, effectiveLimit) : norm.entries;

  // Shared image check cache across all audited entries (bounded to MAX_VERIFY_TOTAL_IMAGES)
  const imagePromiseCache = new Map();
  const imageOutcomeMap = new Map();

  function checkSameOriginImageCached(resolvedUrl) {
    if (imagePromiseCache.has(resolvedUrl)) {
      return imagePromiseCache.get(resolvedUrl);
    }
    if (imagePromiseCache.size >= MAX_VERIFY_TOTAL_IMAGES) {
      return Promise.resolve({ skippedCap: true, ok: true, status: 0, error: null });
    }

    const p = (async () => {
      let curUrl = resolvedUrl;
      for (let hop = 0; hop <= 1; hop++) {
        let res = await invokeFetcher(fetcher, curUrl, {
          method: 'HEAD',
          redirect: 'manual',
          timeoutMs: effectiveTimeout,
          maxBytes: 0,
          readBody: false,
        });

        if (res.ok && (res.status === 405 || res.status === 501)) {
          res = await invokeFetcher(fetcher, curUrl, {
            method: 'GET',
            redirect: 'manual',
            timeoutMs: effectiveTimeout,
            maxBytes: 1024,
            readBody: false,
          });
        }

        if (!res.ok) {
          const out = { ok: false, status: 0, error: res.error || 'Image request failed' };
          imageOutcomeMap.set(resolvedUrl, out);
          return out;
        }

        if (res.status >= 300 && res.status < 400 && res.location && hop === 0) {
          try {
            const next = new URL(res.location, curUrl);
            if (next.origin === baseOrigin) {
              curUrl = next.toString();
              continue;
            }
          } catch {}
        }

        const isOk = res.status === 200 || res.status === 206 || res.status === 304;
        const out = {
          ok: isOk,
          status: res.status,
          error: isOk ? null : `HTTP ${res.status}`,
        };
        imageOutcomeMap.set(resolvedUrl, out);
        return out;
      }

      const fallback = { ok: false, status: 0, error: 'Image redirect failed' };
      imageOutcomeMap.set(resolvedUrl, fallback);
      return fallback;
    })();

    imagePromiseCache.set(resolvedUrl, p);
    return p;
  }

  const results = await runWithConcurrency(entriesToAudit, AUDIT_CONCURRENCY, async (entry, idx) => {
    const baseItem = {
      index: idx,
      title: entry.title || entry.slug || entry.new_path || entry.old_path || `Entry #${idx + 1}`,
      slug: entry.slug,
      lang: entry.lang,
      post_type: entry.post_type,
      entryStatus: entry.status,
      old_path: entry.old_path,
      new_path: entry.new_path,
    };

    if (!includeDrafts && entry.status && entry.status !== 'published') {
      return {
        ...baseItem,
        status: 'skipped',
        skipReason: entry.status,
        httpStatus: null,
        checks: {
          redirect: { status: 'skipped', hops: [], message: `Skipped (${entry.status})` },
          target: { status: 'skipped', httpStatus: null, message: `Skipped (${entry.status})` },
          title: { status: 'skipped' },
          metaDescription: { status: 'skipped' },
          canonical: { status: 'skipped' },
          robots: { status: 'skipped' },
          jsonLd: { status: 'skipped' },
          images: { status: 'skipped', checked: 0, ok: 0, broken: [] },
        },
        issues: [],
      };
    }

    const issues = [];
    const oldNorm = normalizeComparePath(entry.old_path);
    const newNorm = normalizeComparePath(entry.new_path);

    // 1. Redirect verification (only when old_path differs from new_path)
    let redirectCheck;
    if (entry.old_path && oldNorm && oldNorm !== newNorm) {
      redirectCheck = await stepRedirectCheck({
        startUrl: buildTargetUrl(cleanBaseUrl, entry.old_path),
        expectedNewPath: entry.new_path,
        baseOrigin,
        fetcher,
        timeoutMs: effectiveTimeout,
      });
      if (redirectCheck.status === 'fail' || redirectCheck.status === 'warn') {
        issues.push(`Redirect: ${redirectCheck.message}`);
      }
    } else {
      redirectCheck = { status: 'skipped', httpStatus: null, hops: [], isChain: false, message: 'No redirect expected' };
    }

    // 2. Target URL check
    let targetCheck;
    let html = '';
    let finalTargetUrl = '';
    let targetHeaders = null;
    if (!entry.new_path) {
      targetCheck = {
        status: 'fail',
        httpStatus: 0,
        finalUrl: '',
        hops: [],
        message: 'Missing target new_path',
      };
      issues.push('Target: Missing target new_path');
    } else {
      const targetRes = await fetchTargetPage({
        startUrl: buildTargetUrl(cleanBaseUrl, entry.new_path),
        baseOrigin,
        fetcher,
        timeoutMs: effectiveTimeout,
      });
      html = targetRes.html || '';
      finalTargetUrl = targetRes.finalUrl || buildTargetUrl(cleanBaseUrl, entry.new_path);
      targetHeaders = targetRes.headers || null;
      targetCheck = {
        status: targetRes.status,
        httpStatus: targetRes.httpStatus,
        finalUrl: finalTargetUrl,
        hops: targetRes.hops,
        message: targetRes.message,
      };
      if (targetCheck.status === 'fail' || targetCheck.status === 'warn') {
        issues.push(`Target: ${targetCheck.message}`);
      }
    }

    // 3. SEO, JSON-LD & Images checks when target returned HTTP 200
    let titleCheck = { status: 'skipped' };
    let metaDescriptionCheck = { status: 'skipped' };
    let canonicalCheck = { status: 'skipped' };
    let robotsCheck = { status: 'skipped' };
    let jsonLdCheck = { status: 'skipped', blockCount: 0, validCount: 0, invalidCount: 0, types: [] };
    let imagesCheck = { status: 'skipped', checked: 0, ok: 0, broken: [], skippedExternal: 0 };

    if (targetCheck.httpStatus === 200) {
      const signals = parseHtmlSeoSignals(html);

      // 3a. <title> check
      if (!signals.title) {
        titleCheck = {
          status: 'fail',
          expected: entry.expected_seo_title,
          actual: '',
          message: 'Missing or empty <title> tag',
        };
        issues.push('Title: Missing or empty <title> tag');
      } else if (entry.expected_seo_title) {
        const normAct = normalizeTextForDiff(signals.title);
        const normExp = normalizeTextForDiff(entry.expected_seo_title);
        const matchesWithBrandSuffix =
          normExp.length >= 6 &&
          (normAct.startsWith(`${normExp} `) ||
            normAct.startsWith(`${normExp}|`) ||
            normAct.startsWith(`${normExp}-`) ||
            normAct.startsWith(`${normExp}\u2014`) ||
            normAct.startsWith(`${normExp}\u2013`));
        if (normAct === normExp || matchesWithBrandSuffix) {
          titleCheck = {
            status: 'pass',
            expected: entry.expected_seo_title,
            actual: signals.title,
            message: 'Matches expected SEO title',
          };
        } else {
          titleCheck = {
            status: 'warn',
            expected: entry.expected_seo_title,
            actual: signals.title,
            message: `Title differs (expected "${entry.expected_seo_title}", got "${signals.title}")`,
          };
          issues.push(`Title: Differs from expected "${entry.expected_seo_title}"`);
        }
      } else {
        titleCheck = {
          status: 'pass',
          expected: '',
          actual: signals.title,
          message: 'Present',
        };
      }

      // 3b. <meta name="description"> check
      if (entry.expected_seo_description) {
        if (!signals.metaDescription) {
          metaDescriptionCheck = {
            status: 'warn',
            expected: entry.expected_seo_description,
            actual: '',
            message: 'Missing meta description (expected from manifest)',
          };
          issues.push('Meta Description: Missing (expected from manifest)');
        } else {
          const normAct = normalizeTextForDiff(signals.metaDescription);
          const normExp = normalizeTextForDiff(entry.expected_seo_description);
          const descMatchesPrefix =
            normExp.length >= 10 &&
            (normAct.startsWith(`${normExp} `) || normAct.startsWith(`${normExp}.`));
          if (normAct === normExp || descMatchesPrefix) {
            metaDescriptionCheck = {
              status: 'pass',
              expected: entry.expected_seo_description,
              actual: signals.metaDescription,
              message: 'Matches expected meta description',
            };
          } else {
            metaDescriptionCheck = {
              status: 'warn',
              expected: entry.expected_seo_description,
              actual: signals.metaDescription,
              message: 'Meta description differs from expected value',
            };
            issues.push('Meta Description: Differs from expected value');
          }
        }
      } else if (signals.metaDescription) {
        metaDescriptionCheck = {
          status: 'pass',
          expected: '',
          actual: signals.metaDescription,
          message: 'Present',
        };
      } else {
        metaDescriptionCheck = {
          status: 'warn',
          expected: '',
          actual: '',
          message: entry.expects_seo ? 'Missing expected meta description' : 'Empty or missing meta description',
        };
        issues.push(`Meta Description: ${metaDescriptionCheck.message}`);
      }

      // 3c. <link rel="canonical"> check
      if (entry.expected_canonical) {
        if (!signals.canonical) {
          canonicalCheck = {
            status: 'warn',
            expected: entry.expected_canonical,
            actual: '',
            message: 'Missing canonical link tag',
          };
          issues.push('Canonical: Missing <link rel="canonical">');
        } else if (canonicalsMatch(entry.expected_canonical, signals.canonical, cleanBaseUrl)) {
          canonicalCheck = {
            status: 'pass',
            expected: entry.expected_canonical,
            actual: signals.canonical,
            message: 'Matches expected canonical URL',
          };
        } else {
          canonicalCheck = {
            status: 'warn',
            expected: entry.expected_canonical,
            actual: signals.canonical,
            message: `Canonical differs (expected "${entry.expected_canonical}", got "${signals.canonical}")`,
          };
          issues.push(`Canonical: Differs from expected "${entry.expected_canonical}"`);
        }
      } else if (!signals.canonical) {
        canonicalCheck = {
          status: 'warn',
          expected: '',
          actual: '',
          message: 'Missing canonical link tag',
        };
        issues.push('Canonical: Missing <link rel="canonical">');
      } else if (!isValidCanonicalHref(signals.canonical)) {
        canonicalCheck = {
          status: 'warn',
          expected: '',
          actual: signals.canonical,
          message: `Invalid canonical URL: ${signals.canonical}`,
        };
        issues.push('Canonical: Invalid URL format');
      } else {
        canonicalCheck = {
          status: 'pass',
          expected: '',
          actual: signals.canonical,
          message: 'Valid canonical URL',
        };
      }

      // 3d. <meta name="robots"> / <meta name="googlebot"> / HTTP X-Robots-Tag check
      const xRobotsTag = cleanStr(targetHeaders?.get?.('x-robots-tag') || '', 240);
      const effectiveRobotsActual = [signals.robots, signals.googlebot ? `googlebot:${signals.googlebot}` : '', xRobotsTag ? `x-robots-tag:${xRobotsTag}` : '']
        .filter(Boolean)
        .join(' ; ');
      const foundNoindex =
        hasNoindexDirective(signals.robots) ||
        hasNoindexDirective(signals.googlebot) ||
        hasNoindexDirective(xRobotsTag);
      if (foundNoindex && !entry.expects_noindex && entry.status === 'published') {
        robotsCheck = {
          status: 'warn',
          actual: effectiveRobotsActual,
          message: `Unexpected noindex directive on published page (${effectiveRobotsActual})`,
        };
        issues.push(`Robots: Unexpected noindex (${effectiveRobotsActual})`);
      } else {
        robotsCheck = {
          status: 'pass',
          actual: effectiveRobotsActual,
          message: effectiveRobotsActual || 'Indexable',
        };
      }

      // 3e. JSON-LD Schema check
      const invalidBlocks = signals.jsonLdBlocks.filter((b) => !b.valid);
      const validBlocks = signals.jsonLdBlocks.filter((b) => b.valid);
      const detectedTypes = [...new Set(validBlocks.flatMap((b) => b.types))];

      if (invalidBlocks.length > 0) {
        const errDetails = invalidBlocks.map((b) => b.error || 'Invalid JSON').join('; ');
        jsonLdCheck = {
          status: 'fail',
          blockCount: signals.jsonLdBlocks.length,
          validCount: validBlocks.length,
          invalidCount: invalidBlocks.length,
          types: detectedTypes,
          expectedType: entry.expected_schema_type,
          message: `Invalid JSON-LD block(s): ${errDetails}`,
        };
        issues.push(`JSON-LD: ${jsonLdCheck.message}`);
      } else if (entry.expects_schema && validBlocks.length === 0) {
        jsonLdCheck = {
          status: 'fail',
          blockCount: 0,
          validCount: 0,
          invalidCount: 0,
          types: [],
          expectedType: entry.expected_schema_type,
          message: 'Expected JSON-LD schema is missing from page',
        };
        issues.push('JSON-LD: Expected schema missing');
      } else if (
        entry.expected_schema_type &&
        entry.expected_schema_type !== 'Custom' &&
        entry.expected_schema_type !== 'Article' &&
        entry.expected_schema_type !== 'BlogPosting' &&
        !detectedTypes.some((t) => t.toLowerCase() === entry.expected_schema_type.toLowerCase())
      ) {
        jsonLdCheck = {
          status: 'warn',
          blockCount: signals.jsonLdBlocks.length,
          validCount: validBlocks.length,
          invalidCount: 0,
          types: detectedTypes,
          expectedType: entry.expected_schema_type,
          message: `Expected schema type "${entry.expected_schema_type}" not found (detected: ${detectedTypes.join(', ') || 'none'})`,
        };
        issues.push(`JSON-LD: ${jsonLdCheck.message}`);
      } else {
        jsonLdCheck = {
          status: 'pass',
          blockCount: signals.jsonLdBlocks.length,
          validCount: validBlocks.length,
          invalidCount: 0,
          types: detectedTypes,
          expectedType: entry.expected_schema_type,
          message: detectedTypes.length ? detectedTypes.join(', ') : validBlocks.length ? 'Valid JSON-LD' : 'None required',
        };
      }

      // 3f. Same-Origin Image Verification
      if (checkImages) {
        const rawCandidates = [];
        if (entry.featured_image_url) rawCandidates.push(entry.featured_image_url);
        for (const img of signals.images) rawCandidates.push(img.src);

        const localImageUrls = [];
        const seenLocal = new Set();
        let skippedExternal = 0;

        for (const rawSrc of rawCandidates) {
          const s = String(rawSrc || '').trim();
          if (!s) continue;
          const lowerS = s.toLowerCase();
          if (lowerS.startsWith('data:') || lowerS.startsWith('blob:') || lowerS.startsWith('javascript:')) continue;
          let resolved;
          try {
            resolved = new URL(s, finalTargetUrl || cleanBaseUrl);
          } catch {
            continue;
          }
          if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
          // Strict same-origin containment — skip external third-party CDN images
          if (resolved.origin !== baseOrigin) {
            skippedExternal += 1;
            continue;
          }
          const href = resolved.toString();
          if (seenLocal.has(href)) continue;
          seenLocal.add(href);
          localImageUrls.push(href);
          if (localImageUrls.length >= MAX_VERIFY_IMAGES_PER_PAGE) break;
        }

        const broken = [];
        let okCount = 0;
        let checkedCount = 0;
        let skippedCap = 0;

        for (const imgUrl of localImageUrls) {
          const outcome = await checkSameOriginImageCached(imgUrl);
          if (outcome.skippedCap) {
            skippedCap += 1;
            continue;
          }
          checkedCount += 1;
          if (outcome.ok) {
            okCount += 1;
          } else {
            broken.push({
              url: new URL(imgUrl).pathname,
              fullUrl: imgUrl,
              status: outcome.status,
              error: outcome.error || `HTTP ${outcome.status}`,
            });
          }
        }

        if (broken.length > 0) {
          imagesCheck = {
            status: 'fail',
            checked: checkedCount,
            ok: okCount,
            broken,
            skippedExternal,
            skippedCap,
            message: `Broken image(s): ${broken.map((b) => `${b.url} (${b.status || b.error})`).join(', ')}`,
          };
          issues.push(`Images: ${imagesCheck.message}`);
        } else {
          imagesCheck = {
            status: 'pass',
            checked: checkedCount,
            ok: okCount,
            broken: [],
            skippedExternal,
            skippedCap,
            message: checkedCount > 0 ? `${okCount}/${checkedCount} OK` : 'No local images',
          };
        }
      }
    }

    const allChecks = [
      redirectCheck,
      targetCheck,
      titleCheck,
      metaDescriptionCheck,
      canonicalCheck,
      robotsCheck,
      jsonLdCheck,
      imagesCheck,
    ];
    let overallStatus = 'pass';
    if (allChecks.some((c) => c.status === 'fail')) overallStatus = 'fail';
    else if (allChecks.some((c) => c.status === 'warn')) overallStatus = 'warn';

    return {
      ...baseItem,
      status: overallStatus,
      httpStatus: targetCheck.httpStatus ?? null,
      checks: {
        redirect: redirectCheck,
        target: targetCheck,
        title: titleCheck,
        metaDescription: metaDescriptionCheck,
        canonical: canonicalCheck,
        robots: robotsCheck,
        jsonLd: jsonLdCheck,
        images: imagesCheck,
      },
      issues,
    };
  });

  // Aggregate summary metrics
  let audited = 0;
  let passed = 0;
  let warned = 0;
  let failed = 0;
  let skipped = 0;
  let redirectsChecked = 0;
  let redirectsOk = 0;
  let redirectChains = 0;
  let redirectsFailed = 0;
  let seoOk = 0;
  let seoWarnings = 0;
  let seoFailed = 0;
  let schemasValid = 0;
  let schemasInvalid = 0;
  let schemasMissing = 0;
  let scoreAccumulator = 0;

  for (const r of results) {
    if (r.status === 'skipped') {
      skipped += 1;
      continue;
    }
    audited += 1;
    if (r.status === 'pass') {
      passed += 1;
      scoreAccumulator += 100;
    } else if (r.status === 'warn') {
      warned += 1;
      const warnCount = Object.values(r.checks).filter((c) => c.status === 'warn').length;
      scoreAccumulator += Math.max(60, 100 - Math.max(1, warnCount) * 10);
    } else {
      failed += 1;
      scoreAccumulator += 0;
    }

    const rc = r.checks.redirect;
    if (rc && rc.status !== 'skipped') {
      redirectsChecked += 1;
      if (rc.status === 'pass') redirectsOk += 1;
      if (rc.isChain) redirectChains += 1;
      if (rc.status === 'fail') redirectsFailed += 1;
    }

    if (r.httpStatus === 200) {
      const seoGroup = [r.checks.title, r.checks.metaDescription, r.checks.canonical, r.checks.robots];
      if (seoGroup.some((c) => c.status === 'fail')) seoFailed += 1;
      else if (seoGroup.some((c) => c.status === 'warn')) seoWarnings += 1;
      else seoOk += 1;

      const jc = r.checks.jsonLd;
      if (jc) {
        if (jc.invalidCount > 0) schemasInvalid += 1;
        else if (jc.status === 'fail') schemasMissing += 1;
        else if (jc.status === 'pass' && jc.validCount > 0) schemasValid += 1;
      }
    }
  }

  let imagesChecked = 0;
  let imagesOk = 0;
  let imagesBroken = 0;
  for (const outcome of imageOutcomeMap.values()) {
    imagesChecked += 1;
    if (outcome.ok) imagesOk += 1;
    else imagesBroken += 1;
  }

  let score = 100;
  if (audited > 0) {
    if (failed === 0 && warned === 0) {
      score = 100;
    } else {
      score = Math.min(99, Math.max(0, Math.round(scoreAccumulator / audited)));
    }
  }

  const durationMs = Math.max(0, Date.now() - startedAt);

  return {
    ok: true,
    baseUrl: cleanBaseUrl,
    source: norm.source,
    auditedAt: new Date().toISOString(),
    summary: {
      score,
      totalManifestEntries,
      audited,
      passed,
      warned,
      failed,
      skipped,
      truncated,
      redirectsChecked,
      redirectsOk,
      redirectChains,
      redirectsFailed,
      seoOk,
      seoWarnings,
      seoFailed,
      schemasValid,
      schemasInvalid,
      schemasMissing,
      imagesChecked,
      imagesOk,
      imagesBroken,
      durationMs,
    },
    results,
  };
}

// ============================================================================
// 7. Formula-Hardened RFC 4180 CSV Exporter (Uses Shared security.js escapeCsvCell)
// ============================================================================

function formatCheckLabel(check) {
  if (!check || !check.status) return 'skipped';
  if (check.status === 'pass') return 'pass';
  if (check.status === 'skipped') return 'skipped';
  return check.message ? `${check.status}: ${check.message}` : check.status;
}

export function buildVerifyReportCsv(report) {
  const headers = [
    'Status',
    'Title',
    'Old Path',
    'New Path',
    'HTTP Status',
    'Redirect Status',
    'Target Check',
    'Title Check',
    'Meta Description Check',
    'Canonical Check',
    'Robots Check',
    'JSON-LD Check',
    'Images Check',
    'Issues',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  const rows = Array.isArray(report?.results) ? report.results : [];

  for (const r of rows) {
    const ch = r.checks || {};
    const cols = [
      r.status || '',
      r.title || '',
      r.old_path || '',
      r.new_path || '',
      r.httpStatus ?? '',
      formatCheckLabel(ch.redirect),
      formatCheckLabel(ch.target),
      formatCheckLabel(ch.title),
      formatCheckLabel(ch.metaDescription),
      formatCheckLabel(ch.canonical),
      formatCheckLabel(ch.robots),
      formatCheckLabel(ch.jsonLd),
      formatCheckLabel(ch.images),
      Array.isArray(r.issues) ? r.issues.join(' | ') : '',
    ];
    lines.push(cols.map(escapeCsvCell).join(','));
  }

  return `${lines.join('\r\n')}\r\n`;
}
