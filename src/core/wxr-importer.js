/**
 * WordPress Zero-SEO-Loss Migration Engine (WXR .xml Pro + Authenticated WP REST API)
 * Zero runtime dependencies, 100% portable (ctx.db / ctx.storage), strictly linear-time O(n)
 * XML/HTML scanners (ReDoS-proof, XXE-proof, SSRF-proof, magic-byte media verified).
 */

import {
  assertSafeExternalUrl,
  encodeMediaUrlPath,
  escapeHtml,
  safeFetchExternal,
  sanitizeHtml,
  sniffSafeMedia,
  stripHtmlToText,
} from './security.js';
import {
  cleanImportedSchemaNode,
  extractAllJsonLdFromHtml,
  extractGutenbergSchemaBlocks,
  normalizeSchemaPayload,
  VALID_SCHEMA_TYPES,
} from './schema.js';
import { normalizeRedirectPath, validateRedirectRule } from './redirects.js';
import { isRootUrlMode, resolveEntryPublicUrl } from './site-config.js';
import { slugify } from './translator.js';

const SUPPORTED_LANGS = ['ar', 'en', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];
const RESERVED_WXR_LANG_SLUGS = new Set(SUPPORTED_LANGS);

export const MAX_WXR_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_WXR_ITEMS = 500;
export const MAX_WXR_COMMENTS_PER_ITEM = 50;

const MAX_WXR_RAW_ITEMS = MAX_WXR_ITEMS * 4; // Allow attachments/menus alongside up to 500 posts/pages
const MAX_POSTMETA_PER_ITEM = 200;
const MAX_IMPORT_MEDIA_IMAGES = 40;
const MAX_IMPORT_MEDIA_BYTES = 5 * 1024 * 1024; // 5 MB per image
const MEDIA_FETCH_TIMEOUT_MS = 5000;
const WP_REST_TIMEOUT_MS = 8000;
const WP_REST_MAX_BYTES = 5 * 1024 * 1024;

const RICH_SCHEMA_PREFERENCE = new Set([
  'FAQPage',
  'HowTo',
  'Recipe',
  'Product',
  'Event',
  'Course',
  'JobPosting',
  'LocalBusiness',
  'Book',
  'Dataset',
  'ClaimReview',
  'SoftwareApplication',
  'VideoObject',
  'Review',
  'BlogPosting',
  'NewsArticle',
  'Article',
  'Person',
]);

function decodeXmlEntities(str = '') {
  return String(str).replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (m, code) => {
    if (code === 'lt') return '<';
    if (code === 'gt') return '>';
    if (code === 'amp') return '&';
    if (code === 'quot') return '"';
    if (code === 'apos') return "'";
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const cp = parseInt(code.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    if (code.startsWith('#')) {
      const cp = parseInt(code.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return m;
  });
}

function decodeHtmlEntitiesText(str = '') {
  return String(str).replace(
    /&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos|nbsp|ndash|mdash|rsquo|lsquo|rdquo|ldquo|hellip|bull|middot|copy|reg|trade);/gi,
    (m, code) => {
      const lc = code.toLowerCase();
      if (lc === 'lt') return '<';
      if (lc === 'gt') return '>';
      if (lc === 'amp') return '&';
      if (lc === 'quot') return '"';
      if (lc === 'apos') return "'";
      if (lc === 'nbsp') return ' ';
      if (lc === 'ndash') return '–';
      if (lc === 'mdash') return '—';
      if (lc === 'rsquo') return '’';
      if (lc === 'lsquo') return '‘';
      if (lc === 'rdquo') return '”';
      if (lc === 'ldquo') return '“';
      if (lc === 'hellip') return '…';
      if (lc === 'bull') return '•';
      if (lc === 'middot') return '·';
      if (lc === 'copy') return '©';
      if (lc === 'reg') return '®';
      if (lc === 'trade') return '™';
      if (lc.startsWith('#x')) {
        const cp = parseInt(code.slice(2), 16);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
          ? String.fromCodePoint(cp)
          : '';
      }
      if (lc.startsWith('#')) {
        const cp = parseInt(code.slice(1), 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
          ? String.fromCodePoint(cp)
          : '';
      }
      return m;
    }
  );
}

function cleanPlainText(raw = '', maxLen = 260) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function unwrapCdataAndDecode(raw = '') {
  const s = String(raw || '').trim();
  // Always use the linear scanner when CDATA is present so concatenated CDATA (]]]]><![CDATA[>) joins cleanly
  if (s.includes('<![CDATA[')) {
    let out = '';
    let idx = 0;
    while (idx < s.length) {
      const start = s.indexOf('<![CDATA[', idx);
      if (start === -1) {
        out += decodeXmlEntities(s.slice(idx));
        break;
      }
      if (start > idx) out += decodeXmlEntities(s.slice(idx, start));
      const end = s.indexOf(']]>', start + 9);
      if (end === -1) {
        out += decodeXmlEntities(s.slice(start + 9));
        break;
      }
      out += s.slice(start + 9, end);
      idx = end + 3;
    }
    return out;
  }
  return decodeXmlEntities(s);
}

/**
 * Finds the end `>` of an XML opening tag while respecting single/double-quoted attributes.
 */
function findXmlTagEndLinear(xml, startPos) {
  const len = xml.length;
  let quote = '';
  for (let i = startPos; i < len; i++) {
    const ch = xml[i];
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
 * Finds the matching `</tagName>` closing tag linearly while skipping `<![CDATA[...]]>` and `<!--...-->` spans
 * so literal closing tags embedded inside post CDATA never truncate XML blocks.
 */
function findClosingXmlTagLinear(xml, fromPos, tagName) {
  const needle = `</${tagName}`;
  const len = xml.length;
  let pos = fromPos;
  while (pos < len) {
    const closeIdx = xml.indexOf(needle, pos);
    if (closeIdx === -1) return null;
    const cdataStart = xml.indexOf('<![CDATA[', pos);
    const commentStart = xml.indexOf('<!--', pos);
    if (cdataStart !== -1 && cdataStart < closeIdx && (commentStart === -1 || cdataStart < commentStart)) {
      const cdataEnd = xml.indexOf(']]>', cdataStart + 9);
      if (cdataEnd === -1) return null;
      pos = cdataEnd + 3;
      continue;
    }
    if (commentStart !== -1 && commentStart < closeIdx) {
      const commentEnd = xml.indexOf('-->', commentStart + 4);
      if (commentEnd === -1) return null;
      pos = commentEnd + 3;
      continue;
    }
    let j = closeIdx + needle.length;
    while (j < len && (xml[j] === ' ' || xml[j] === '\t' || xml[j] === '\r' || xml[j] === '\n')) j++;
    if (xml[j] === '>') {
      return { closeStart: closeIdx, closeEnd: j + 1 };
    }
    pos = closeIdx + needle.length;
  }
  return null;
}

/**
 * Linear-time O(n) CDATA/quote/comment-aware extractor for non-nested XML blocks like <item>...</item>.
 */
function extractTagBlocks(xml, tagName, maxBlocks = 1000) {
  const blocks = [];
  const openPrefix = `<${tagName}`;
  let cursor = 0;
  const len = xml.length;

  while (cursor < len && blocks.length < maxBlocks) {
    const start = xml.indexOf(openPrefix, cursor);
    if (start === -1) break;
    const cdataIdx = xml.indexOf('<![CDATA[', cursor);
    const commentIdx = xml.indexOf('<!--', cursor);
    if (cdataIdx !== -1 && cdataIdx < start && (commentIdx === -1 || cdataIdx < commentIdx)) {
      const cEnd = xml.indexOf(']]>', cdataIdx + 9);
      if (cEnd === -1) break;
      cursor = cEnd + 3;
      continue;
    }
    if (commentIdx !== -1 && commentIdx < start) {
      const mEnd = xml.indexOf('-->', commentIdx + 4);
      if (mEnd === -1) break;
      cursor = mEnd + 3;
      continue;
    }
    const afterName = xml[start + openPrefix.length];
    if (afterName !== '>' && afterName !== ' ' && afterName !== '\t' && afterName !== '\r' && afterName !== '\n' && afterName !== '/') {
      cursor = start + openPrefix.length;
      continue;
    }
    const openEnd = findXmlTagEndLinear(xml, start + openPrefix.length);
    if (openEnd === -1) break;
    if (xml[openEnd - 1] === '/') {
      cursor = openEnd + 1;
      continue;
    }
    const closed = findClosingXmlTagLinear(xml, openEnd + 1, tagName);
    if (!closed) break;
    blocks.push(xml.slice(openEnd + 1, closed.closeStart));
    cursor = closed.closeEnd;
  }
  return blocks;
}

function extractFirstTagValue(block, tagName) {
  const openPrefix = `<${tagName}`;
  let cursor = 0;
  const len = block.length;

  while (cursor < len) {
    const start = block.indexOf(openPrefix, cursor);
    if (start === -1) return '';
    const cdataIdx = block.indexOf('<![CDATA[', cursor);
    const commentIdx = block.indexOf('<!--', cursor);
    if (cdataIdx !== -1 && cdataIdx < start && (commentIdx === -1 || cdataIdx < commentIdx)) {
      const cEnd = block.indexOf(']]>', cdataIdx + 9);
      if (cEnd === -1) return '';
      cursor = cEnd + 3;
      continue;
    }
    if (commentIdx !== -1 && commentIdx < start) {
      const mEnd = block.indexOf('-->', commentIdx + 4);
      if (mEnd === -1) return '';
      cursor = mEnd + 3;
      continue;
    }
    const afterName = block[start + openPrefix.length];
    if (afterName !== '>' && afterName !== ' ' && afterName !== '\t' && afterName !== '\r' && afterName !== '\n' && afterName !== '/') {
      cursor = start + openPrefix.length;
      continue;
    }
    const openEnd = findXmlTagEndLinear(block, start + openPrefix.length);
    if (openEnd === -1) return '';
    if (block[openEnd - 1] === '/') {
      cursor = openEnd + 1;
      continue;
    }
    const closed = findClosingXmlTagLinear(block, openEnd + 1, tagName);
    if (!closed) return '';
    return unwrapCdataAndDecode(block.slice(openEnd + 1, closed.closeStart));
  }
  return '';
}

function extractItemCategories(itemBlock) {
  const categories = [];
  const tags = [];
  const openPrefix = '<category';
  let cursor = 0;
  const len = itemBlock.length;

  while (cursor < len && categories.length + tags.length < 100) {
    const start = itemBlock.indexOf(openPrefix, cursor);
    if (start === -1) break;
    const cdataIdx = itemBlock.indexOf('<![CDATA[', cursor);
    const commentIdx = itemBlock.indexOf('<!--', cursor);
    if (cdataIdx !== -1 && cdataIdx < start && (commentIdx === -1 || cdataIdx < commentIdx)) {
      const cEnd = itemBlock.indexOf(']]>', cdataIdx + 9);
      if (cEnd === -1) break;
      cursor = cEnd + 3;
      continue;
    }
    if (commentIdx !== -1 && commentIdx < start) {
      const mEnd = itemBlock.indexOf('-->', commentIdx + 4);
      if (mEnd === -1) break;
      cursor = mEnd + 3;
      continue;
    }
    const after = itemBlock[start + openPrefix.length];
    if (after !== '>' && after !== ' ' && after !== '\t' && after !== '\n' && after !== '\r') {
      cursor = start + openPrefix.length;
      continue;
    }
    const openEnd = findXmlTagEndLinear(itemBlock, start + openPrefix.length);
    if (openEnd === -1) break;
    if (itemBlock[openEnd - 1] === '/') {
      cursor = openEnd + 1;
      continue;
    }
    const closed = findClosingXmlTagLinear(itemBlock, openEnd + 1, 'category');
    if (!closed) break;

    const attrStr = itemBlock.slice(start + openPrefix.length, openEnd);
    const domainMatch = attrStr.match(/domain\s*=\s*["']([^"']+)["']/i);
    const niceMatch = attrStr.match(/nicename\s*=\s*["']([^"']+)["']/i);
    const domain = domainMatch ? domainMatch[1].toLowerCase() : '';
    const name = unwrapCdataAndDecode(itemBlock.slice(openEnd + 1, closed.closeStart)).trim().slice(0, 120);
    const slug = (niceMatch ? decodeXmlEntities(niceMatch[1]).trim() : '').slice(0, 100);

    if (name) {
      if (domain === 'category') categories.push({ name, slug });
      else if (domain === 'post_tag' || domain === 'tag') tags.push({ name, slug });
    }
    cursor = closed.closeEnd;
  }
  return { categories, tags };
}

/**
 * Linear-time O(n) extractor for <wp:postmeta> key/value pairs (capped at 200 per item).
 */
function extractPostMeta(itemBlock, maxMeta = MAX_POSTMETA_PER_ITEM) {
  const meta = new Map();
  const blocks = extractTagBlocks(itemBlock, 'wp:postmeta', maxMeta);
  for (const mb of blocks) {
    const key = extractFirstTagValue(mb, 'wp:meta_key').trim().slice(0, 160);
    if (!key) continue;
    const val = extractFirstTagValue(mb, 'wp:meta_value');
    if (!meta.has(key) || !meta.get(key)) {
      meta.set(key, val);
    }
  }
  return meta;
}

function stripWpGutenbergComments(html = '') {
  // Linear-time comment stripper for <!-- wp:... --> / <!-- /wp:... -->
  let out = '';
  let idx = 0;
  while (idx < html.length) {
    const start = html.indexOf('<!--', idx);
    if (start === -1) {
      out += html.slice(idx);
      break;
    }
    out += html.slice(idx, start);
    const end = html.indexOf('-->', start + 4);
    if (end === -1) break;
    idx = end + 3;
  }
  return out;
}

function stripToPlainText(html = '') {
  return stripHtmlToText(String(html || ''))
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeWpDate(raw = '') {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('0000-00-00')) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = Number(m[4]);
  const mm = Number(m[5]);
  const ss = Number(m[6] || '0');
  const dt = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d ||
    hh > 23 ||
    mm > 59 ||
    ss > 59
  ) {
    return null;
  }
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] || '00'}`;
}

function mapWpStatus(raw = '') {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'publish') return 'published';
  if (s === 'future') return 'scheduled';
  if (s === 'trash') return 'trash';
  return 'draft';
}

function sanitizeHttpUrl(raw = '', maxLen = 500) {
  const s = String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
  if (!s) return '';
  try {
    const u = new URL(s);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function sanitizeOptionalCommentUrl(raw = '') {
  return sanitizeHttpUrl(raw, 260);
}

/**
 * Extract normalized pathname (e.g. "/2024/05/my-post/") from an item's <link> URL.
 * Strips query strings & fragments, blocks protocol-relative/control chars, and never returns "/".
 */
function extractOldPath(rawLink = '', siteUrl = '') {
  const s = String(rawLink || '').replace(/[\u0000-\u001f\u007f\\]/g, '').trim();
  if (!s || s.length > 1000) return '';
  let pathname = '';
  try {
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(s);
      if (u.username || u.password) return '';
      pathname = u.pathname || '';
    } else if (s.startsWith('/') && !s.startsWith('//')) {
      pathname = s.split('?')[0].split('#')[0];
    } else if (siteUrl && /^https?:\/\//i.test(siteUrl)) {
      const u = new URL(s, siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`);
      pathname = u.pathname || '';
    }
  } catch {
    return '';
  }
  if (!pathname) return '';
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // Keep original pathname when percent-encoding is malformed
  }
  if (/[\u0000-\u001f\u007f\\]/.test(pathname)) return '';
  if (!pathname.startsWith('/') || pathname.startsWith('//')) return '';
  // Collapse accidental repeated slashes while preserving structure
  const clean = pathname.replace(/\/{2,}/g, '/');
  if (clean === '/' || clean.length > 260) return '';
  return clean;
}

/**
 * Resolve common Yoast (%%var%%) and Rank Math (%var%) SEO template placeholders in linear time.
 */
function resolveWpSeoPlaceholders(raw = '', ctxVals = {}, maxLen = 260) {
  const s = String(raw || '').slice(0, 1000);
  if (!s.trim()) return '';
  const map = {
    title: String(ctxVals.title || '').trim(),
    sitename: String(ctxVals.siteTitle || '').trim(),
    sep: '|',
    excerpt: String(ctxVals.summary || '').trim(),
    category: String(ctxVals.primaryCategory || '').trim(),
    primary_category: String(ctxVals.primaryCategory || '').trim(),
    page: '',
    currentyear: String(new Date().getUTCFullYear()),
  };
  let replaced = s.replace(/%{1,2}([a-zA-Z_]{1,24})%{1,2}/g, (full, key) => {
    const lk = key.toLowerCase();
    return Object.hasOwn(map, lk) ? map[lk] : full;
  });
  replaced = decodeHtmlEntitiesText(replaced)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*\|\s*){2,}/g, ' | ')
    .replace(/^\s*[\|\-–—]\s*/, '')
    .replace(/\s*[\|\-–—]\s*$/, '')
    .trim();
  return replaced.slice(0, maxLen);
}

const PHP_FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: false });

/**
 * Strictly bounded linear-cursor PHP unserializer supporting ONLY safe scalar & array types:
 * N;, b:0|1;, i:<int>;, d:<float>;, s:<utf8ByteLen>:"...";, a:<count>:{...}.
 * Strictly refuses PHP object injection & references (O:, C:, r:, R:) and prototype-pollution keys.
 */
export function unserializePhpSafe(
  raw,
  { maxDepth = 16, maxItems = 500, maxBytes = 256 * 1024 } = {}
) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxBytes) return null;
  const bytes = UTF8_ENCODER.encode(trimmed);
  if (bytes.byteLength > maxBytes) return null;

  const len = bytes.byteLength;
  let pos = 0;
  let items = 0;

  const readUntilByte = (stopByte, maxSpan = 64) => {
    const start = pos;
    const limit = Math.min(len, pos + maxSpan);
    while (pos < limit && bytes[pos] !== stopByte) pos++;
    if (pos >= len || bytes[pos] !== stopByte) return null;
    const slice = UTF8_DECODER.decode(bytes.subarray(start, pos));
    pos++;
    return slice;
  };

  const readIntBody = () => {
    const token = readUntilByte(59, 32); // ';'
    if (token === null || !/^-?\d+$/.test(token)) throw new Error('Invalid PHP integer');
    const num = Number(token);
    if (!Number.isSafeInteger(num)) throw new Error('PHP integer out of safe range');
    return num;
  };

  const readStringBody = () => {
    const lenStr = readUntilByte(58, 16); // ':'
    if (lenStr === null || !/^\d+$/.test(lenStr)) throw new Error('Invalid PHP string length');
    const byteLen = Number(lenStr);
    if (!Number.isSafeInteger(byteLen) || byteLen < 0 || byteLen > maxBytes) {
      throw new Error('PHP string length out of bounds');
    }
    if (pos >= len || bytes[pos++] !== 34) throw new Error('Expected opening quote'); // '"'
    if (pos + byteLen + 2 > len) throw new Error('PHP string truncated');
    const strVal = UTF8_DECODER.decode(bytes.subarray(pos, pos + byteLen));
    pos += byteLen;
    if (bytes[pos++] !== 34 || bytes[pos++] !== 59) {
      throw new Error('Expected closing quote and semicolon');
    }
    return strVal;
  };

  const parseArrayKey = () => {
    if (pos >= len) throw new Error('Unexpected end of PHP array key');
    const typeByte = bytes[pos++];
    // PHP array keys may only be i: (105) or s: (115)
    if (typeByte !== 105 && typeByte !== 115) {
      throw new Error('Invalid PHP array key type');
    }
    if (pos >= len || bytes[pos++] !== 58) throw new Error('Expected colon after key type');
    return typeByte === 105 ? readIntBody() : readStringBody();
  };

  const parseValue = (depth) => {
    if (depth > maxDepth) throw new Error('Max depth exceeded');
    if (++items > maxItems) throw new Error('Max items exceeded');
    if (pos >= len) throw new Error('Unexpected end of PHP payload');

    const typeByte = bytes[pos++];

    // Strictly refuse object injection & references: O (79), C (67), r (114), R (82)
    if (typeByte === 79 || typeByte === 67 || typeByte === 114 || typeByte === 82) {
      throw new Error('Unsafe PHP serialized type refused');
    }

    // N; -> null
    if (typeByte === 78) {
      if (pos >= len || bytes[pos++] !== 59) throw new Error('Invalid PHP null');
      return null;
    }

    // Remaining types require ':' (58)
    if (pos >= len || bytes[pos++] !== 58) {
      throw new Error('Expected colon after PHP type marker');
    }

    // b:0; / b:1; -> boolean
    if (typeByte === 98) {
      if (pos + 1 >= len) throw new Error('Invalid PHP boolean');
      const v = bytes[pos++];
      if ((v !== 48 && v !== 49) || bytes[pos++] !== 59) throw new Error('Invalid PHP boolean');
      return v === 49;
    }

    // i:<int>; -> integer
    if (typeByte === 105) {
      return readIntBody();
    }

    // d:<float>; -> double/float
    if (typeByte === 100) {
      const token = readUntilByte(59, 64);
      if (token === null || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)) {
        throw new Error('Invalid PHP float');
      }
      const num = Number(token);
      if (!Number.isFinite(num)) throw new Error('Non-finite PHP float');
      return num;
    }

    // s:<byteLen>:"..."; -> UTF-8 string
    if (typeByte === 115) {
      return readStringBody();
    }

    // a:<count>:{...} -> JS Array (if sequential 0..n-1 int keys) or plain Object
    if (typeByte === 97) {
      const countStr = readUntilByte(58, 16);
      if (countStr === null || !/^\d+$/.test(countStr)) throw new Error('Invalid PHP array length');
      const count = Number(countStr);
      if (!Number.isSafeInteger(count) || count < 0 || count > maxItems || items + count > maxItems) {
        throw new Error('PHP array length out of bounds');
      }
      if (pos >= len || bytes[pos++] !== 123) throw new Error('Expected opening brace'); // '{'

      const pairs = [];
      let isSequentialIntList = true;
      for (let idx = 0; idx < count; idx++) {
        const k = parseArrayKey();
        const v = parseValue(depth + 1);
        if (typeof k !== 'number' || k !== idx) {
          isSequentialIntList = false;
        }
        pairs.push([k, v]);
      }

      if (pos >= len || bytes[pos++] !== 125) throw new Error('Expected closing brace'); // '}'

      if (isSequentialIntList) {
        const arr = new Array(pairs.length);
        for (let idx = 0; idx < pairs.length; idx++) arr[idx] = pairs[idx][1];
        return arr;
      }

      const obj = Object.create(null);
      for (let idx = 0; idx < pairs.length; idx++) {
        const keyStr = String(pairs[idx][0]);
        if (PHP_FORBIDDEN_KEYS.has(keyStr)) continue;
        obj[keyStr] = pairs[idx][1];
      }
      return obj;
    }

    throw new Error('Unsupported PHP serialized type');
  };

  try {
    const result = parseValue(0);
    if (pos !== len) return null;
    return result;
  } catch {
    return null;
  }
}

/**
 * Linear-time parser for Rank Math robots meta (supports PHP serialized arrays, JSON arrays, or plain text).
 */
function parseRankMathRobots(raw = '') {
  const s = String(raw || '').trim().slice(0, 1024);
  if (!s) return [];
  if (/^a:\d+:\{/.test(s)) {
    const unserialized = unserializePhpSafe(s);
    if (unserialized && typeof unserialized === 'object') {
      const vals = Array.isArray(unserialized) ? unserialized : Object.values(unserialized);
      return vals
        .filter((x) => typeof x === 'string' && x.trim())
        .map((x) => x.trim().toLowerCase())
        .slice(0, 20);
    }
    return [];
  }
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) {
        return arr.slice(0, 20).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
      }
    } catch {}
  }
  return s
    .toLowerCase()
    .split(/[\s,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function buildRobotsFromFlags({ noindex = false, nofollow = false, noarchive = false, nosnippet = false, noimageindex = false, hasDirective = false }) {
  const anyActive = Boolean(hasDirective || noindex || nofollow || noarchive || nosnippet || noimageindex);
  const robotsObj = anyActive
    ? {
        noindex: Boolean(noindex),
        nofollow: Boolean(nofollow),
        noarchive: Boolean(noarchive),
        nosnippet: Boolean(nosnippet),
        noimageindex: Boolean(noimageindex),
      }
    : {};
  return {
    robots_noindex: noindex ? 1 : 0,
    robots_index: noindex ? 0 : 1,
    robots_follow: nofollow ? 0 : 1,
    robots_noimageindex: noimageindex ? 1 : 0,
    robots_meta_json: anyActive ? JSON.stringify(robotsObj) : '{}',
    has_robots_directive: anyActive,
  };
}

function pickPrimaryJsonLdObject(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;

  if (Array.isArray(parsed)) {
    let fallback = null;
    for (let i = 0; i < Math.min(parsed.length, 30); i++) {
      const item = parsed[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      if (item['@type']) {
        const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
        if (types.some((t) => RICH_SCHEMA_PREFERENCE.has(String(t)))) return item;
        if (!fallback) fallback = item;
      }
    }
    return fallback;
  }

  if (parsed['@type']) {
    return parsed;
  }

  if (Array.isArray(parsed['@graph'])) {
    const context = typeof parsed['@context'] === 'string' && parsed['@context'].trim()
      ? parsed['@context'].trim()
      : 'https://schema.org';
    let fallback = null;
    for (let i = 0; i < Math.min(parsed['@graph'].length, 30); i++) {
      const node = parsed['@graph'][i];
      if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
      if (!node['@type']) continue;
      const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      if (types.some((t) => RICH_SCHEMA_PREFERENCE.has(String(t)))) {
        return { '@context': context, ...node };
      }
      if (!fallback && !types.every((t) => t === 'WebSite' || t === 'BreadcrumbList')) {
        fallback = { '@context': context, ...node };
      }
    }
    if (fallback) return fallback;
    const firstWithType = parsed['@graph'].find((n) => n && typeof n === 'object' && !Array.isArray(n) && n['@type']);
    return firstWithType ? { '@context': context, ...firstWithType } : null;
  }

  return null;
}

const STRUCTURAL_TYPES_WXR = new Set(['WebSite', 'Organization', 'WebPage', 'BreadcrumbList']);

function collectNodesFromJsonLdValue(parsed, cleanCtx = {}) {
  if (!parsed || typeof parsed !== 'object') return [];
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed['@graph'])
    ? parsed['@graph']
    : [parsed];
  const out = [];
  for (const item of rawList.slice(0, 30)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const cleaned = cleanImportedSchemaNode(item, cleanCtx, 0);
    if (cleaned && cleaned['@type']) out.push(cleaned);
  }
  return out;
}

function packMultiJsonLdNodes(nodes = []) {
  if (!Array.isArray(nodes) || !nodes.length) return null;
  const deduped = [];
  const seen = new Set();
  for (const n of nodes) {
    if (!n || typeof n !== 'object' || !n['@type']) continue;
    const types = Array.isArray(n['@type']) ? n['@type'].map(String) : [String(n['@type'])];
    const key = types[0].trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(n);
  }
  if (!deduped.length) return null;

  const nonStructural = deduped.filter((n) => {
    const types = Array.isArray(n['@type']) ? n['@type'].map(String) : [String(n['@type'])];
    return !types.every((t) => STRUCTURAL_TYPES_WXR.has(t));
  });
  const pool = nonStructural.length ? nonStructural : deduped;
  const preferredIdx = pool.findIndex((n) => {
    const types = Array.isArray(n['@type']) ? n['@type'].map(String) : [String(n['@type'])];
    return types.some((t) => RICH_SCHEMA_PREFERENCE.has(t));
  });
  const primaryIdx = preferredIdx !== -1 ? preferredIdx : 0;
  const primary = pool[primaryIdx];
  const extras = pool.filter((_, idx) => idx !== primaryIdx);

  const withContext = primary['@context']
    ? primary
    : { '@context': 'https://schema.org', ...primary };
  let serialized;
  try {
    serialized = JSON.stringify(withContext);
  } catch {
    return null;
  }
  const norm = normalizeSchemaPayload('Custom', {
    custom_json: serialized,
    ...(extras.length ? { extra_schemas: extras } : {}),
  });
  if (!norm?.schema_data?.custom_json) return null;
  return {
    schema_type: 'Custom',
    schema_data_json: norm.schema_data_json,
  };
}

function detectConcreteSchemaTypeFromPayload(schemaType, schemaDataJson) {
  if (!schemaType) return '';
  if (schemaType !== 'Custom') return schemaType;
  try {
    const parsed = typeof schemaDataJson === 'string' ? JSON.parse(schemaDataJson) : schemaDataJson;
    const cj = parsed?.custom_json;
    const rawType = Array.isArray(cj?.['@type']) ? cj['@type'][0] : cj?.['@type'];
    return typeof rawType === 'string' && rawType.trim() ? rawType.trim() : 'Custom';
  } catch {
    return 'Custom';
  }
}

function safeDecodeWxrSlug(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.includes('%')) {
    try {
      const dec = decodeURIComponent(s);
      if (!/[\u0000-\u001f\u007f]/.test(dec)) return dec;
    } catch {
      // Keep original when percent-encoding is malformed
    }
  }
  return s;
}

function slugifyWxr(raw = '', fallbackLang = 'en') {
  const s = String(raw || '').trim();
  if (!s) return '';
  const scriptLang = /[\u0600-\u06FF]/.test(s)
    ? 'ar'
    : /[\u3040-\u30FF]/.test(s)
    ? 'ja'
    : /[\u4E00-\u9FFF]/.test(s)
    ? 'zh'
    : fallbackLang;
  let base = slugify(s, scriptLang).slice(0, 100);
  if (base && RESERVED_WXR_LANG_SLUGS.has(base.toLowerCase())) {
    base = `${base}-entry`;
  }
  return base;
}

/**
 * Validate and normalize an arbitrary JSON-LD object/array/graph via Vyplo's Custom schema sanitizer.
 */
function normalizeImportedJsonLd(parsedVal, cleanCtx = {}) {
  const nodes = collectNodesFromJsonLdValue(parsedVal, cleanCtx);
  if (nodes.length) return packMultiJsonLdNodes(nodes);
  const primary = pickPrimaryJsonLdObject(parsedVal);
  if (!primary) return null;
  return packMultiJsonLdNodes([primary]);
}

/**
 * Collects ALL embedded `<script type="application/ld+json">` and Gutenberg FAQ/HowTo schema nodes.
 */
function extractJsonLdNodesFromHtml(rawHtml = '', cleanCtx = {}) {
  const embedded = extractAllJsonLdFromHtml(rawHtml).nodes;
  const gutenberg = extractGutenbergSchemaBlocks(rawHtml);
  const all = [];
  for (const n of [...embedded, ...gutenberg]) {
    const cleaned = cleanImportedSchemaNode(n, cleanCtx, 0);
    if (cleaned && cleaned['@type']) all.push(cleaned);
  }
  return all;
}

function extractJsonLdNodesFromPostMeta(meta, cleanCtx = {}) {
  const nodes = [];
  for (const [key, rawVal] of meta.entries()) {
    if (!key.startsWith('rank_math_schema_') || !rawVal) continue;
    const trimmed = String(rawVal).trim();
    if (!trimmed || trimmed.length > 256 * 1024) continue;
    let parsed = null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      if (trimmed.length > 64 * 1024) continue;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = null;
      }
    } else if (/^a:\d+:\{/.test(trimmed)) {
      parsed = unserializePhpSafe(trimmed);
    }
    if (parsed && typeof parsed === 'object') {
      const fallbackType = key.replace('rank_math_schema_', '').trim();
      const rawArr = Array.isArray(parsed) ? parsed : Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
      for (const item of rawArr) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const withType = item['@type'] ? item : { '@type': fallbackType, ...item };
        const cleaned = cleanImportedSchemaNode(withType, cleanCtx, 0);
        if (cleaned && cleaned['@type']) nodes.push(cleaned);
      }
    }
  }
  return nodes;
}

/**
 * Linear-time O(n) extractor for external <img src="..."> URLs inside sanitized HTML.
 */
function extractInlineImageUrls(cleanHtml = '', siteUrl = '') {
  const html = String(cleanHtml || '');
  if (!html) return [];
  const lower = html.toLowerCase();
  const seen = new Set();
  const results = [];
  let cursor = 0;

  while (cursor < html.length && results.length < 50) {
    const start = lower.indexOf('<img', cursor);
    if (start === -1) break;
    const after = lower[start + 4];
    if (after !== '>' && after !== ' ' && after !== '\t' && after !== '\r' && after !== '\n' && after !== '/') {
      cursor = start + 4;
      continue;
    }
    let gt = -1;
    let inQuote = null;
    for (let j = start + 4; j < html.length; j++) {
      const ch = html[j];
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

    const tagStr = html.slice(start + 4, gt);
    const srcMatch = tagStr.match(/(?:^|[\s])src\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (!srcMatch) continue;
    const rawSrc = (srcMatch[1] ?? srcMatch[2] ?? '').trim();
    if (!rawSrc || rawSrc.startsWith('/media/')) continue;

    const decodedSrc = decodeXmlEntities(rawSrc).trim();
    let resolvedUrl = '';
    if (/^https?:\/\//i.test(decodedSrc)) {
      resolvedUrl = sanitizeHttpUrl(decodedSrc, 1000);
    } else if (decodedSrc.startsWith('/') && !decodedSrc.startsWith('//') && siteUrl) {
      try {
        resolvedUrl = sanitizeHttpUrl(new URL(decodedSrc, siteUrl).toString(), 1000);
      } catch {
        resolvedUrl = '';
      }
    }
    if (!resolvedUrl || seen.has(resolvedUrl)) continue;
    seen.add(resolvedUrl);
    results.push({ rawSrc, url: resolvedUrl });
  }
  return results;
}

/**
 * Linear-time O(n) rewriter replacing matching <img src="..."> attributes with local /media/<key> paths.
 */
function rewriteInlineImageUrls(cleanHtml = '', urlRewriteMap) {
  if (!cleanHtml || !urlRewriteMap || urlRewriteMap.size === 0) return cleanHtml;
  const html = String(cleanHtml);
  const lower = html.toLowerCase();
  const parts = [];
  let cursor = 0;

  while (cursor < html.length) {
    const start = lower.indexOf('<img', cursor);
    if (start === -1) {
      parts.push(html.slice(cursor));
      break;
    }
    const after = lower[start + 4];
    if (after !== '>' && after !== ' ' && after !== '\t' && after !== '\r' && after !== '\n' && after !== '/') {
      parts.push(html.slice(cursor, start + 4));
      cursor = start + 4;
      continue;
    }
    let gt = -1;
    let inQuote = null;
    for (let j = start + 4; j < html.length; j++) {
      const ch = html[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }
    if (gt === -1) {
      parts.push(html.slice(cursor));
      break;
    }

    parts.push(html.slice(cursor, start));
    const fullTag = html.slice(start, gt + 1);
    const rewrittenTag = fullTag.replace(
      /(\bsrc\s*=\s*)(?:"([^"]+)"|'([^']+)')/i,
      (match, prefix, dVal, sVal) => {
        const rawVal = dVal ?? sVal ?? '';
        const decodedVal = decodeXmlEntities(rawVal).trim();
        const mapped = urlRewriteMap.get(rawVal) || urlRewriteMap.get(decodedVal);
        if (!mapped) return match;
        return `${prefix}"${escapeHtml(mapped)}"`;
      }
    );
    parts.push(rewrittenTag);
    cursor = gt + 1;
  }

  return parts.join('');
}

function randomShortHex() {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function extractSafeImageFileName(rawUrl, fallbackExt = 'jpg') {
  try {
    const u = new URL(rawUrl);
    const seg = u.pathname.split('/').filter(Boolean).pop() || 'image';
    const base = decodeURIComponent(seg)
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.{2,}/g, '_')
      .slice(0, 64) || 'image';
    return `${base}.${fallbackExt}`;
  } catch {
    return `image.${fallbackExt}`;
  }
}

function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(String(str));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

/**
 * Strictly linear-time O(n) CDATA/comment-aware stripper used before XXE DOCTYPE/ENTITY inspection
 * so legitimate posts mentioning `<!DOCTYPE html>` inside `<![CDATA[...]]>` import cleanly
 * while any XML prolog or outside-CDATA DOCTYPE/ENTITY (including tricks with XML comments) is strictly rejected.
 */
function stripCdataSpansLinear(xml = '') {
  const s = String(xml || '');
  if (!s.includes('<![CDATA[')) return s;
  const parts = [];
  let idx = 0;
  while (idx < s.length) {
    const cdataStart = s.indexOf('<![CDATA[', idx);
    if (cdataStart === -1) {
      parts.push(s.slice(idx));
      break;
    }
    const commentStart = s.indexOf('<!--', idx);
    if (commentStart !== -1 && commentStart < cdataStart) {
      const commentEnd = s.indexOf('-->', commentStart + 4);
      if (commentEnd === -1) {
        parts.push(s.slice(idx));
        break;
      }
      parts.push(s.slice(idx, commentEnd + 3));
      idx = commentEnd + 3;
      continue;
    }
    if (cdataStart > idx) parts.push(s.slice(idx, cdataStart));
    const end = s.indexOf(']]>', cdataStart + 9);
    if (end === -1) {
      // Never mask unclosed CDATA tails
      parts.push(s.slice(cdataStart));
      break;
    }
    parts.push(' ');
    idx = end + 3;
  }
  return parts.join('');
}

export function parseWxrXml(xmlText = '') {
  const text = String(xmlText || '');
  if (!text.trim()) return { ok: false, error: 'Empty XML file' };
  if (text.length > MAX_WXR_BYTES || UTF8_ENCODER.encode(text).byteLength > MAX_WXR_BYTES) {
    return { ok: false, error: 'WXR XML exceeds 10 MB limit' };
  }

  // Strict XXE / Billion-Laughs defense: reject any outside-CDATA DOCTYPE or ENTITY declarations upfront
  const xmlOutsideCdata = stripCdataSpansLinear(text);
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xmlOutsideCdata)) {
    return { ok: false, error: 'XML DOCTYPE/ENTITY declarations are forbidden for security' };
  }
  if (!text.includes('<rss') && !text.includes('<channel')) {
    return { ok: false, error: 'Not a valid WordPress WXR/RSS XML export file' };
  }

  const channelBlocks = extractTagBlocks(text, 'channel', 1);
  const channel = channelBlocks[0] || text;

  const firstItemIdx = channel.indexOf('<item');
  const channelHeader = firstItemIdx === -1 ? channel : channel.slice(0, firstItemIdx);
  const siteTitle = cleanPlainText(extractFirstTagValue(channelHeader, 'title'), 120);
  const rawSiteUrl =
    extractFirstTagValue(channelHeader, 'link') ||
    extractFirstTagValue(channelHeader, 'wp:base_blog_url') ||
    extractFirstTagValue(channelHeader, 'wp:base_site_url');
  const siteUrl = sanitizeHttpUrl(rawSiteUrl, 300).replace(/\/+$/, '');

  // Extract channel-level categories & tags (defer slugify until targetLang is known)
  const catMap = new Map();
  for (const cb of extractTagBlocks(channelHeader, 'wp:category', 500)) {
    const name = extractFirstTagValue(cb, 'wp:cat_name').trim().slice(0, 120);
    const slug = safeDecodeWxrSlug(extractFirstTagValue(cb, 'wp:category_nicename')).slice(0, 100);
    const mapKey = (slug || name).toLowerCase();
    if (name && mapKey) catMap.set(mapKey, { key: mapKey, name, slug });
  }

  const tagMap = new Map();
  for (const tb of extractTagBlocks(channelHeader, 'wp:tag', 500)) {
    const name = extractFirstTagValue(tb, 'wp:tag_name').trim().slice(0, 120);
    const slug = safeDecodeWxrSlug(extractFirstTagValue(tb, 'wp:tag_slug')).slice(0, 100);
    const mapKey = (slug || name).toLowerCase();
    if (name && mapKey) tagMap.set(mapKey, { key: mapKey, name, slug });
  }

  const MAX_WXR_SCAN_ITEMS = Math.max(MAX_WXR_RAW_ITEMS, 10000);
  const itemBlocks = extractTagBlocks(channel, 'item', MAX_WXR_SCAN_ITEMS + 1);
  let truncated = itemBlocks.length > MAX_WXR_SCAN_ITEMS;
  const boundedRawItems = truncated ? itemBlocks.slice(0, MAX_WXR_SCAN_ITEMS) : itemBlocks;

  // Pass 1: Build full attachment map (wp:post_id -> { url, alt }) across all items, skipping trash/auto-draft
  const attachmentMap = new Map();
  const contentItems = [];

  for (const ib of boundedRawItems) {
    const rawType = extractFirstTagValue(ib, 'wp:post_type').trim().toLowerCase() || 'post';
    const rawStatus = extractFirstTagValue(ib, 'wp:status').trim().toLowerCase();
    if (rawType === 'attachment') {
      const postId = extractFirstTagValue(ib, 'wp:post_id').trim();
      const attUrl = sanitizeHttpUrl(
        extractFirstTagValue(ib, 'wp:attachment_url') || extractFirstTagValue(ib, 'guid'),
        1000
      );
      if (postId && attUrl) {
        const attMeta = extractPostMeta(ib, 40);
        const alt = cleanPlainText(
          attMeta.get('_wp_attachment_image_alt') || extractFirstTagValue(ib, 'title'),
          240
        );
        attachmentMap.set(postId, { url: attUrl, alt });
      }
      continue;
    }
    if (rawStatus === 'trash' || rawStatus === 'auto-draft') {
      continue;
    }
    if (rawType === 'post' || rawType === 'page') {
      if (contentItems.length < MAX_WXR_ITEMS) {
        contentItems.push({ block: ib, rawType });
      } else {
        truncated = true;
      }
    }
  }

  // Pass 2: Extract posts & pages with full Rank Math / Yoast SEO, Schema JSON-LD, Featured Image & Old Paths
  const entries = [];
  let postCount = 0;
  let pageCount = 0;
  let totalComments = 0;
  let seoFieldsCount = 0;
  let schemasCount = 0;
  const uniqueMediaCandidates = new Set();

  for (const { block: ib, rawType } of contentItems) {
    const title = decodeHtmlEntitiesText(extractFirstTagValue(ib, 'title')).trim().slice(0, 300) || 'Untitled Import';
    const rawSlug = safeDecodeWxrSlug(extractFirstTagValue(ib, 'wp:post_name'));
    const rawLink = extractFirstTagValue(ib, 'link').trim();
    const oldPath = extractOldPath(rawLink, siteUrl);

    const rawBody = extractFirstTagValue(ib, 'content:encoded');
    const cleanHtml = sanitizeHtml(stripWpGutenbergComments(rawBody));
    const bodyText = stripToPlainText(cleanHtml);
    const rawExcerpt = extractFirstTagValue(ib, 'excerpt:encoded');
    const summary = stripToPlainText(rawExcerpt).slice(0, 500) || bodyText.slice(0, 220);
    const status = mapWpStatus(extractFirstTagValue(ib, 'wp:status'));
    const publishedAt =
      normalizeWpDate(extractFirstTagValue(ib, 'wp:post_date_gmt')) ||
      normalizeWpDate(extractFirstTagValue(ib, 'wp:post_date'));

    const itemTerms = extractItemCategories(ib);
    const entryCats = [];
    for (const c of itemTerms.categories) {
      const mapKey = (c.slug || c.name).toLowerCase();
      if (!mapKey) continue;
      const item = { key: mapKey, name: c.name, slug: c.slug };
      entryCats.push(item);
      if (!catMap.has(mapKey)) catMap.set(mapKey, item);
    }
    const entryTags = [];
    for (const tg of itemTerms.tags) {
      const mapKey = (tg.slug || tg.name).toLowerCase();
      if (!mapKey) continue;
      const item = { key: mapKey, name: tg.name, slug: tg.slug };
      entryTags.push(item);
      if (!tagMap.has(mapKey)) tagMap.set(mapKey, item);
    }

    const meta = extractPostMeta(ib, MAX_POSTMETA_PER_ITEM);
    const placeholderCtx = {
      title,
      siteTitle,
      summary,
      primaryCategory: entryCats[0]?.name || '',
    };

    // Rank Math prioritized, Yoast SEO fallback
    const rawSeoTitle = meta.get('rank_math_title') || meta.get('_yoast_wpseo_title') || '';
    const seoTitle = resolveWpSeoPlaceholders(rawSeoTitle, placeholderCtx, 260);

    const rawSeoDesc = meta.get('rank_math_description') || meta.get('_yoast_wpseo_metadesc') || '';
    const seoDescription = resolveWpSeoPlaceholders(rawSeoDesc, placeholderCtx, 320);

    const rawRmFocus = String(meta.get('rank_math_focus_keyword') || '').trim();
    const rawFocus = rawRmFocus
      ? rawRmFocus.split(',')[0].trim()
      : String(meta.get('_yoast_wpseo_focuskw') || '').trim();
    const focusKeyword = cleanPlainText(rawFocus, 120);

    const canonicalUrl = sanitizeHttpUrl(
      meta.get('rank_math_canonical_url') || meta.get('_yoast_wpseo_canonical') || '',
      500
    );

    // Robots directives: Rank Math prioritized, fallback Yoast
    const rmRobotsRaw = meta.get('rank_math_robots') || '';
    const rmTokens = parseRankMathRobots(rmRobotsRaw);
    const yoastAdvTokens = String(meta.get('_yoast_wpseo_meta-robots-adv') || '')
      .toLowerCase()
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const yoastNoindex = String(meta.get('_yoast_wpseo_meta-robots-noindex') || '').trim() === '1';
    const yoastNofollow = String(meta.get('_yoast_wpseo_meta-robots-nofollow') || '').trim() === '1';

    const hasRmRobots = rmTokens.length > 0;
    const noindex = hasRmRobots ? rmTokens.includes('noindex') : yoastNoindex;
    const nofollow = hasRmRobots ? rmTokens.includes('nofollow') : yoastNofollow;
    const noarchive = hasRmRobots
      ? rmTokens.includes('noarchive')
      : yoastAdvTokens.includes('noarchive');
    const nosnippet = hasRmRobots
      ? rmTokens.includes('nosnippet')
      : yoastAdvTokens.includes('nosnippet');
    const noimageindex = hasRmRobots
      ? rmTokens.includes('noimageindex')
      : yoastAdvTokens.includes('noimageindex');
    const hasRobotsDirective = Boolean(
      noindex || nofollow || noarchive || nosnippet || noimageindex
    );

    const robots = buildRobotsFromFlags({
      noindex,
      nofollow,
      noarchive,
      nosnippet,
      noimageindex,
      hasDirective: hasRobotsDirective,
    });

    // Featured image resolution: _thumbnail_id -> attachmentMap, fallback social/OG image meta
    const thumbId = String(meta.get('_thumbnail_id') || '').trim();
    const matchedAtt = thumbId ? attachmentMap.get(thumbId) : null;
    const fallbackSocialImg = sanitizeHttpUrl(
      meta.get('rank_math_facebook_image') || meta.get('_yoast_wpseo_opengraph-image') || '',
      1000
    );
    const featuredImageUrl = matchedAtt?.url || fallbackSocialImg || '';
    const featuredImageAlt = matchedAtt?.alt || '';

    // Schema JSON-LD: collect ALL embedded <script> + Gutenberg FAQ/HowTo + ALL rank_math_schema_* meta
    const schemaCleanCtx = {
      title,
      seoTitle: seoTitle || title,
      description: seoDescription || summary,
      excerpt: summary,
      siteName: siteTitle,
      datePublished: publishedAt || '',
    };
    const combinedSchemaNodes = [
      ...extractJsonLdNodesFromHtml(rawBody, schemaCleanCtx),
      ...extractJsonLdNodesFromPostMeta(meta, schemaCleanCtx),
    ];
    const schemaExtracted = packMultiJsonLdNodes(combinedSchemaNodes);
    const hasSchema = Boolean(schemaExtracted);
    const schemaType = schemaExtracted ? schemaExtracted.schema_type : '';
    const schemaDataJson = schemaExtracted ? schemaExtracted.schema_data_json : '{}';

    // Inline external images inside cleanHtml
    const inlineImages = extractInlineImageUrls(cleanHtml, siteUrl);
    if (featuredImageUrl) uniqueMediaCandidates.add(featuredImageUrl);
    for (const img of inlineImages) uniqueMediaCandidates.add(img.url);

    const hasSeoMeta = Boolean(
      seoTitle || seoDescription || focusKeyword || canonicalUrl || robots.has_robots_directive
    );
    if (hasSeoMeta) seoFieldsCount++;
    if (hasSchema) schemasCount++;

    const comments = [];
    for (const cmBlock of extractTagBlocks(ib, 'wp:comment', MAX_WXR_COMMENTS_PER_ITEM)) {
      const cType = extractFirstTagValue(cmBlock, 'wp:comment_type').trim().toLowerCase();
      if (cType === 'pingback' || cType === 'trackback' || cType === 'order_note' || cType === 'action_log') continue;
      const authorName =
        extractFirstTagValue(cmBlock, 'wp:comment_author')
          .replace(/[\u0000-\u001f\u007f]/g, '')
          .trim()
          .slice(0, 80) || 'Anonymous';
      const rawAuthorEmail = extractFirstTagValue(cmBlock, 'wp:comment_author_email')
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .toLowerCase()
        .slice(0, 160);
      const authorEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawAuthorEmail) ? rawAuthorEmail : '';
      const authorUrl = sanitizeOptionalCommentUrl(extractFirstTagValue(cmBlock, 'wp:comment_author_url'));
      const cBody = stripToPlainText(extractFirstTagValue(cmBlock, 'wp:comment_content')).slice(0, 2000);
      if (!cBody) continue;
      const approvedRaw = extractFirstTagValue(cmBlock, 'wp:comment_approved').trim().toLowerCase();
      const cStatus =
        approvedRaw === '1' || approvedRaw === 'approve'
          ? 'approved'
          : approvedRaw === 'spam'
          ? 'spam'
          : approvedRaw === 'trash'
          ? 'trash'
          : 'pending';
      const createdAt =
        normalizeWpDate(extractFirstTagValue(cmBlock, 'wp:comment_date_gmt')) ||
        normalizeWpDate(extractFirstTagValue(cmBlock, 'wp:comment_date')) ||
        null;
      comments.push({
        author_name: authorName,
        author_email: authorEmail,
        author_url: authorUrl,
        body: cBody,
        status: cStatus,
        created_at: createdAt,
      });
    }

    if (rawType === 'post') postCount++;
    else pageCount++;
    totalComments += comments.length;

    entries.push({
      post_type: rawType,
      title,
      slug: rawSlug,
      old_path: oldPath,
      summary,
      body_html: cleanHtml,
      body_text: bodyText,
      status,
      published_at: publishedAt,
      seo_title: seoTitle,
      seo_description: seoDescription,
      focus_keyword: focusKeyword,
      canonical_url: canonicalUrl,
      robots_noindex: robots.robots_noindex,
      robots_index: robots.robots_index,
      robots_follow: robots.robots_follow,
      robots_noimageindex: robots.robots_noimageindex,
      robots_meta_json: robots.robots_meta_json,
      featured_image_url: featuredImageUrl,
      featured_image_alt: featuredImageAlt,
      schema_type: schemaType,
      schema_data_json: schemaDataJson,
      has_schema: hasSchema,
      has_seo_meta: hasSeoMeta,
      inline_images: inlineImages,
      inline_image_count: inlineImages.length,
      categories: entryCats,
      tags: entryTags,
      comments,
    });
  }

  const summary = {
    posts: postCount,
    pages: pageCount,
    categories: catMap.size,
    tags: tagMap.size,
    comments: totalComments,
    attachments: attachmentMap.size,
    seoFields: seoFieldsCount,
    schemas: schemasCount,
    mediaCandidates: uniqueMediaCandidates.size,
  };

  return {
    ok: true,
    site_title: siteTitle,
    siteTitle,
    site_url: siteUrl,
    siteUrl,
    truncated,
    counts: { ...summary },
    summary,
    categories: Array.from(catMap.values()),
    tags: Array.from(tagMap.values()),
    entries,
  };
}

async function loadSiteConfigForWxr(ctx, finalLang) {
  try {
    const row = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
    if (row?.value_json) {
      const parsed = JSON.parse(row.value_json);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {}
  return { default_lang: finalLang, languages: [finalLang], url_mode: 'prefixed' };
}

function buildWxrPublicPaths(siteConfig, finalLang, entry, slug) {
  const categorySlug = entry?.categories?.[0]?.slug || '';
  const resolved = resolveEntryPublicUrl(siteConfig, {
    postType: entry?.post_type === 'page' ? 'page' : 'post',
    lang: finalLang,
    slug,
    categorySlug,
  });
  const encodedNewPath = resolved.displayPath || (isRootUrlMode(siteConfig) ? `/${encodeURIComponent(slug)}` : `/${finalLang}/${encodeURIComponent(slug)}`);
  let decodedNewPath = encodedNewPath;
  try {
    decodedNewPath = decodeURIComponent(encodedNewPath);
  } catch {}
  return { newPath: decodedNewPath, encodedNewPath };
}

async function resolveUniqueImportSlug(ctx, lang, desired, fallbackPrefix = 'import', usedInBatch = new Set(), onConflict = 'skip') {
  const base = slugifyWxr(desired, lang) || fallbackPrefix;
  let candidate = base;
  let suffix = 2;
  let hadConflict = false;
  let skippedExisting = false;

  while (true) {
    const inBatch = usedInBatch.has(candidate);
    const inDb = await ctx.db.first('SELECT id FROM content_translations WHERE lang = ? AND slug = ?', [lang, candidate]);
    if (!inBatch && !inDb) break;
    if (!inBatch && inDb && onConflict === 'skip') {
      skippedExisting = true;
      break;
    }
    hadConflict = true;
    candidate = `${base}-${suffix++}`;
  }
  usedInBatch.add(candidate);
  return { base, slug: candidate, hadConflict, skippedExisting };
}

async function ensureImportedTerm(ctx, taxonomy, name, slugHint, targetLang = 'en') {
  const safeSlug = slugify(slugHint || name, targetLang).slice(0, 80) || 'term';
  const existing = await ctx.db.first(
    `SELECT t.id FROM terms t JOIN term_translations tt ON tt.term_id = t.id
     WHERE t.taxonomy = ? AND tt.slug = ? LIMIT 1`,
    [taxonomy, safeSlug]
  );
  if (existing) return { id: existing.id, created: false };

  const ins = await ctx.db.run('INSERT INTO terms (taxonomy) VALUES (?)', [taxonomy]);
  const termId = ins.lastRowId;
  for (const l of SUPPORTED_LANGS) {
    let candidate = safeSlug;
    let suffix = 2;
    while (await ctx.db.first('SELECT id FROM term_translations WHERE lang = ? AND slug = ?', [l, candidate])) {
      candidate = `${safeSlug}-${suffix++}`;
    }
    await ctx.db.run(
      'INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)',
      [termId, l, candidate, name, '']
    );
  }
  return { id: termId, created: true };
}

async function loadReservedRedirectPaths(ctx) {
  try {
    const row = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
    if (row?.value_json) {
      const cfg = JSON.parse(row.value_json);
      if (cfg?.admin_login_path) return [String(cfg.admin_login_path)];
    }
  } catch {}
  return ['/admin/login'];
}

function resolveEntrySchemaForDb(entry) {
  const rawType = String(entry.schema_type || '').trim();
  if (rawType && rawType !== 'None') {
    if (rawType === 'Custom') {
      const norm = normalizeSchemaPayload('Custom', entry.schema_data_json);
      if (norm?.schema_data?.custom_json) {
        return {
          schemaType: 'Custom',
          schemaDataJson: norm.schema_data_json,
          hasCustomSchema: true,
        };
      }
    } else if (VALID_SCHEMA_TYPES.includes(rawType)) {
      const norm = normalizeSchemaPayload(rawType, entry.schema_data_json);
      const hasData = Boolean(
        entry.has_schema ||
          (norm.schema_data_json && norm.schema_data_json !== '{}')
      );
      return {
        schemaType: norm.schema_type,
        schemaDataJson: norm.schema_data_json,
        hasCustomSchema: hasData,
      };
    }
  }
  return {
    schemaType: entry.post_type === 'post' ? 'BlogPosting' : 'Article',
    schemaDataJson: '{}',
    hasCustomSchema: false,
  };
}

function resolveEntryRobotsFlags(entry) {
  let metaNoindex = false;
  if (
    entry?.robots_meta &&
    typeof entry.robots_meta === 'object' &&
    (entry.robots_meta.noindex === true || entry.robots_meta.index === false)
  ) {
    metaNoindex = true;
  } else if (typeof entry?.robots_meta_json === 'string' && entry.robots_meta_json.includes('noindex')) {
    try {
      const rm = JSON.parse(entry.robots_meta_json);
      if (rm && typeof rm === 'object' && (rm.noindex === true || rm.index === false)) {
        metaNoindex = true;
      }
    } catch {}
  }
  const expectsNoindex = Boolean(
    entry?.robots_noindex === 1 ||
      entry?.robots_noindex === true ||
      entry?.robots_index === 0 ||
      metaNoindex
  );
  return {
    robotsIndexVal: expectsNoindex ? 0 : (entry?.robots_index ?? 1),
    expectsNoindex,
  };
}

function hasEntrySeoMetadata(entry) {
  if (entry.has_seo_meta !== undefined) return Boolean(entry.has_seo_meta);
  return Boolean(
    entry.seo_title ||
      entry.seo_description ||
      entry.focus_keyword ||
      entry.canonical_url ||
      entry.robots_noindex === 1 ||
      entry.robots_index === 0 ||
      entry.robots_follow === 0 ||
      entry.robots_noimageindex === 1 ||
      (entry.robots_meta_json && entry.robots_meta_json !== '{}')
  );
}

async function downloadAndStoreRasterImage(ctx, rawUrl, { altText = '', title = '', authorId = null, uploadedToId = null, cache, state }) {
  const cleanUrl = sanitizeHttpUrl(rawUrl, 1000);
  if (!cleanUrl || !ctx.storage) return null;
  if (cache.has(cleanUrl)) return cache.get(cleanUrl);
  if (state.attempts >= MAX_IMPORT_MEDIA_IMAGES) return null;
  state.attempts++;

  try {
    const { response, bytes } = await safeFetchExternal(cleanUrl, {
      timeoutMs: MEDIA_FETCH_TIMEOUT_MS,
      maxBytes: MAX_IMPORT_MEDIA_BYTES,
      readBody: true,
    });
    if (!response.ok || !bytes || !bytes.byteLength) {
      state.failed++;
      cache.set(cleanUrl, null);
      return null;
    }
    const declaredCt = response.headers.get('content-type') || '';
    const rawName = extractSafeImageFileName(cleanUrl, 'bin');
    const sniff = sniffSafeMedia(bytes, declaredCt, rawName, { imageOnly: true });
    if (!sniff.ok) {
      state.failed++;
      cache.set(cleanUrl, null);
      return null;
    }

    const fileName = extractSafeImageFileName(cleanUrl, sniff.ext);
    const monthPrefix = new Date().toISOString().slice(0, 7);
    const storageKey = `imported/wordpress/${monthPrefix}/${Date.now()}-${randomShortHex()}-${fileName}`;

    await ctx.storage.put(storageKey, bytes, { contentType: sniff.mime });

    const safeAlt = cleanPlainText(altText, 240);
    const safeTitle = cleanPlainText(title || fileName, 180);
    const mediaUrl = `/media/${encodeMediaUrlPath(storageKey)}`;

    let ins;
    try {
      ins = await ctx.db.run(
        `INSERT INTO media (
           storage_key, file_name, file_type, mime_type, media_category,
           file_size, original_url, uploaded_by, uploaded_to_id, alt_text, title, folder
         ) VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?, 'imported/wordpress')`,
        [
          storageKey,
          fileName,
          sniff.ext,
          sniff.mime,
          bytes.byteLength,
          mediaUrl,
          authorId,
          uploadedToId,
          safeAlt,
          safeTitle,
        ]
      );
    } catch (err) {
      if (!String(err?.message || '').includes('no such column')) throw err;
      ins = await ctx.db.run(
        `INSERT INTO media (
           storage_key, file_name, file_type, mime_type, media_category,
           file_size, original_url, uploaded_by, uploaded_to_id, alt_text, title
         ) VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?)`,
        [
          storageKey,
          fileName,
          sniff.ext,
          sniff.mime,
          bytes.byteLength,
          mediaUrl,
          authorId,
          uploadedToId,
          safeAlt,
          safeTitle,
        ]
      );
    }

    const saved = { id: ins.lastRowId, storage_key: storageKey, media_url: mediaUrl };
    state.downloaded++;
    cache.set(cleanUrl, saved);
    return saved;
  } catch {
    state.failed++;
    cache.set(cleanUrl, null);
    return null;
  }
}

export async function importWxrIntoDb(
  ctx,
  parsedWxr,
  {
    lang = 'en',
    targetLang = undefined,
    authorId = null,
    dryRun = false,
    createRedirects = true,
    downloadMedia = false,
    onConflict = 'skip',
  } = {}
) {
  if (!parsedWxr || !parsedWxr.ok) {
    return { ok: false, error: parsedWxr?.error || 'Invalid parsed WXR data' };
  }

  const reqLang = targetLang || lang || 'en';
  const finalLang = SUPPORTED_LANGS.includes(reqLang) ? reqLang : 'en';
  const rawEntries = Array.isArray(parsedWxr.entries) ? parsedWxr.entries : [];
  // Filter out trashed items and process published entries first so slugs go to live URLs cleanly
  const validEntries = rawEntries.filter((e) => e && typeof e === 'object' && e.status !== 'trash' && (e.post_type === 'post' || e.post_type === 'page'));
  const entries = [
    ...validEntries.filter((e) => e.status === 'published'),
    ...validEntries.filter((e) => e.status !== 'published'),
  ];
  const categories = Array.isArray(parsedWxr.categories) ? parsedWxr.categories : [];
  const tags = Array.isArray(parsedWxr.tags) ? parsedWxr.tags : [];
  const reservedPaths = await loadReservedRedirectPaths(ctx);
  const siteConfig = await loadSiteConfigForWxr(ctx, finalLang);
  const conflictMode = onConflict === 'rename' || onConflict === 'update' ? onConflict : 'skip';

  if (dryRun) {
    const plannedSlugs = new Set();
    const plannedRedirects = new Set();
    const slugConflicts = [];
    const manifest = [];
    const previewCommentCounts = [];
    let seoPreserved = 0;
    let schemasPreserved = 0;
    let redirectsPlanned = 0;
    let skipped = 0;

    for (let idx = 0; idx < entries.length; idx++) {
      const entry = entries[idx];
      const baseSlug = slugifyWxr(entry.slug || entry.title || '', finalLang) || `${entry.post_type || 'post'}-${idx + 1}`;
      let candidate = baseSlug;
      let suffix = 2;
      let conflict = false;
      let skippedExisting = false;

      while (true) {
        const inBatch = plannedSlugs.has(candidate);
        const inDb = await ctx.db.first('SELECT id FROM content_translations WHERE lang = ? AND slug = ?', [finalLang, candidate]);
        if (!inBatch && !inDb) break;
        if (!inBatch && inDb && conflictMode === 'skip') {
          skippedExisting = true;
          break;
        }
        conflict = true;
        candidate = `${baseSlug}-${suffix++}`;
      }
      plannedSlugs.add(candidate);
      if (skippedExisting) {
        skipped++;
        continue;
      }
      if (conflict) {
        slugConflicts.push({
          slug: baseSlug,
          resolved_slug: candidate,
          title: entry.title,
          post_type: entry.post_type,
        });
      }

      const { newPath, encodedNewPath } = buildWxrPublicPaths(siteConfig, finalLang, entry, candidate);
      const schemaInfo = resolveEntrySchemaForDb(entry);
      const concreteSchemaType = schemaInfo.hasCustomSchema
        ? detectConcreteSchemaTypeFromPayload(schemaInfo.schemaType, schemaInfo.schemaDataJson)
        : '';
      const { robotsIndexVal, expectsNoindex } = resolveEntryRobotsFlags(entry);
      if (hasEntrySeoMetadata(entry)) seoPreserved++;
      if (schemaInfo.hasCustomSchema) schemasPreserved++;

      let manifestOldPath = '';
      if (createRedirects && entry.old_path && entry.status === 'published') {
        const normOld = normalizeRedirectPath(entry.old_path);
        const normNew = normalizeRedirectPath(newPath);
        if (normOld && normOld !== '/' && normOld !== normNew && !plannedRedirects.has(normOld)) {
          const check = validateRedirectRule({
            from_path: normOld,
            to_path: encodedNewPath,
            status_code: 301,
            group_name: 'migration',
            reservedPaths,
          });
          if (check.ok && check.match_type === 'exact' && check.from_path !== '/') {
            const existingRule = await ctx.db.first('SELECT id FROM redirects WHERE from_path = ?', [check.from_path]);
            plannedRedirects.add(check.from_path);
            if (!existingRule) {
              redirectsPlanned++;
              manifestOldPath = check.from_path;
            }
          }
        }
      }

      manifest.push({
        old_path: manifestOldPath,
        new_path: newPath,
        slug: candidate,
        lang: finalLang,
        post_type: entry.post_type,
        title: entry.title,
        seo_title: entry.seo_title || '',
        seo_description: entry.seo_description || '',
        canonical_url: entry.canonical_url || '',
        has_schema: schemaInfo.hasCustomSchema,
        schema_type: schemaInfo.hasCustomSchema ? schemaInfo.schemaType : '',
        ...(concreteSchemaType ? { expected_schema_type: concreteSchemaType } : {}),
        robots_index: robotsIndexVal,
        expects_noindex: expectsNoindex,
        status: entry.status,
      });
      previewCommentCounts.push(entry.comments?.length || 0);
    }

    const baseCounts = parsedWxr.counts || parsedWxr.summary || {
      posts: entries.filter((e) => e.post_type === 'post').length,
      pages: entries.filter((e) => e.post_type === 'page').length,
      categories: categories.length,
      tags: tags.length,
      comments: entries.reduce((acc, e) => acc + (e.comments?.length || 0), 0),
    };
    const mergedCounts = {
      ...baseCounts,
      seoFields: seoPreserved,
      schemas: schemasPreserved,
      redirectsPlanned,
      slugConflicts: slugConflicts.length,
    };

    const siteTitleVal = parsedWxr.site_title || parsedWxr.siteTitle || '';

    return {
      ok: true,
      dry_run: true,
      dryRun: true,
      lang: finalLang,
      site_title: siteTitleVal,
      siteTitle: siteTitleVal,
      truncated: Boolean(parsedWxr.truncated),
      counts: mergedCounts,
      summary: { ...mergedCounts },
      importedPosts: 0,
      importedPages: 0,
      importedCategories: 0,
      importedTags: 0,
      importedComments: 0,
      skipped,
      seoPreserved,
      schemasPreserved,
      mediaDownloaded: 0,
      mediaFailed: 0,
      redirectsPlanned,
      redirectsCreated: 0,
      slugConflicts,
      manifest,
      preview: manifest.slice(0, 10).map((m, idx) => ({
        post_type: m.post_type,
        title: m.title,
        slug: m.slug,
        old_path: m.old_path,
        new_path: m.new_path,
        status: m.status,
        seo_title: m.seo_title,
        has_schema: m.has_schema,
        comments: previewCommentCounts[idx] || 0,
      })),
    };
  }

  // Live import execution
  const catIdByKey = new Map();
  let createdCategories = 0;
  for (const c of categories) {
    const res = await ensureImportedTerm(ctx, 'category', c.name, c.slug, finalLang);
    catIdByKey.set(c.key, res.id);
    if (res.created) createdCategories++;
  }

  const tagIdByKey = new Map();
  let createdTags = 0;
  for (const tg of tags) {
    const res = await ensureImportedTerm(ctx, 'tag', tg.name, tg.slug, finalLang);
    tagIdByKey.set(tg.key, res.id);
    if (res.created) createdTags++;
  }

  let importedPosts = 0;
  let importedPages = 0;
  let importedComments = 0;
  let skipped = 0;
  let seoPreserved = 0;
  let schemasPreserved = 0;
  let redirectsPlanned = 0;
  let redirectsCreated = 0;
  const slugConflicts = [];
  const manifest = [];
  const usedInBatch = new Set();
  const plannedRedirects = new Set();

  const mediaCache = new Map();
  const mediaState = { attempts: 0, downloaded: 0, failed: 0 };

  for (let idx = 0; idx < entries.length; idx++) {
    const entry = entries[idx];
    if (!entry || (entry.post_type !== 'post' && entry.post_type !== 'page') || entry.status === 'trash') {
      skipped++;
      continue;
    }

    const slugRes = await resolveUniqueImportSlug(
      ctx,
      finalLang,
      entry.slug || entry.title,
      `${entry.post_type}-${idx + 1}`,
      usedInBatch,
      conflictMode
    );
    if (slugRes.skippedExisting) {
      skipped++;
      continue;
    }
    const uniqueSlug = slugRes.slug;
    if (slugRes.hadConflict) {
      slugConflicts.push({
        slug: slugRes.base,
        resolved_slug: uniqueSlug,
        title: entry.title,
        post_type: entry.post_type,
      });
    }

    const robotsMetaJson = typeof entry.robots_meta_json === 'string' && entry.robots_meta_json.trim()
      ? entry.robots_meta_json
      : '{}';

    let cIns;
    try {
      cIns = await ctx.db.run(
        `INSERT INTO content (post_type, status, author_id, published_at, robots_meta_json)
         VALUES (?, ?, ?, ?, ?)`,
        [entry.post_type, entry.status, authorId, entry.published_at || null, robotsMetaJson]
      );
    } catch (err) {
      if (!String(err?.message || '').includes('no such column')) throw err;
      cIns = await ctx.db.run(
        `INSERT INTO content (post_type, status, author_id, published_at)
         VALUES (?, ?, ?, ?)`,
        [entry.post_type, entry.status, authorId, entry.published_at || null]
      );
    }
    const contentId = cIns.lastRowId;

    // Optional SSRF-safe & magic-byte-verified media download + body_html URL rewriting
    let finalBodyHtml = entry.body_html || '';
    if (downloadMedia && ctx.storage) {
      if (entry.featured_image_url) {
        const savedFeat = await downloadAndStoreRasterImage(ctx, entry.featured_image_url, {
          altText: entry.featured_image_alt || entry.title,
          title: entry.title,
          authorId,
          uploadedToId: contentId,
          cache: mediaCache,
          state: mediaState,
        });
        if (savedFeat?.id) {
          await ctx.db.run('UPDATE content SET featured_media_id = ? WHERE id = ?', [savedFeat.id, contentId]);
        }
      }

      const inlineImgs = Array.isArray(entry.inline_images)
        ? entry.inline_images
        : extractInlineImageUrls(finalBodyHtml, parsedWxr.site_url || parsedWxr.siteUrl || '');
      if (inlineImgs.length > 0) {
        const rewriteMap = new Map();
        for (const img of inlineImgs) {
          const savedInline = await downloadAndStoreRasterImage(ctx, img.url, {
            altText: entry.title,
            title: entry.title,
            authorId,
            uploadedToId: contentId,
            cache: mediaCache,
            state: mediaState,
          });
          if (savedInline?.media_url) {
            rewriteMap.set(img.url, savedInline.media_url);
            if (img.rawSrc) rewriteMap.set(img.rawSrc, savedInline.media_url);
          }
        }
        if (rewriteMap.size > 0) {
          finalBodyHtml = rewriteInlineImageUrls(finalBodyHtml, rewriteMap);
        }
      }
    }

    const { robotsIndexVal, expectsNoindex } = resolveEntryRobotsFlags(entry);
    const robotsFollowVal = entry.robots_follow === 0 ? 0 : 1;
    const robotsNoimageVal = entry.robots_noimageindex ? 1 : 0;
    const safeSeoTitle = cleanPlainText(entry.seo_title || '', 260);
    const safeSeoDesc = cleanPlainText(entry.seo_description || '', 320);
    const safeFocusKw = cleanPlainText(entry.focus_keyword || '', 120);
    const safeCanonical = sanitizeHttpUrl(entry.canonical_url || '', 500);
    const schemaInfo = resolveEntrySchemaForDb(entry);
    const concreteSchemaType = schemaInfo.hasCustomSchema
      ? detectConcreteSchemaTypeFromPayload(schemaInfo.schemaType, schemaInfo.schemaDataJson)
      : '';

    if (hasEntrySeoMetadata(entry)) seoPreserved++;
    if (schemaInfo.hasCustomSchema) schemasPreserved++;

    try {
      await ctx.db.run(
        `INSERT INTO content_translations (
           content_id, lang, slug, title, summary, body_html, body_text,
           seo_title, seo_description, focus_keyword, canonical_url,
           robots_index, robots_follow, robots_noimageindex,
           schema_type, schema_data_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          contentId,
          finalLang,
          uniqueSlug,
          entry.title,
          entry.summary || '',
          finalBodyHtml,
          entry.body_text || '',
          safeSeoTitle,
          safeSeoDesc,
          safeFocusKw,
          safeCanonical,
          robotsIndexVal,
          robotsFollowVal,
          robotsNoimageVal,
          schemaInfo.schemaType,
          schemaInfo.schemaDataJson,
        ]
      );
    } catch (err) {
      if (String(err?.message || '').includes('no such column')) {
        try {
          await ctx.db.run(
            `INSERT INTO content_translations (
               content_id, lang, slug, title, summary, body_html, body_text,
               seo_title, seo_description, focus_keyword, canonical_url,
               robots_index, robots_follow, robots_noimageindex
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              contentId,
              finalLang,
              uniqueSlug,
              entry.title,
              entry.summary || '',
              finalBodyHtml,
              entry.body_text || '',
              safeSeoTitle,
              safeSeoDesc,
              safeFocusKw,
              safeCanonical,
              robotsIndexVal,
              robotsFollowVal,
              robotsNoimageVal,
            ]
          );
        } catch (err2) {
          try { await ctx.db.run('DELETE FROM content WHERE id = ?', [contentId]); } catch {}
          throw err2;
        }
      } else {
        try { await ctx.db.run('DELETE FROM content WHERE id = ?', [contentId]); } catch {}
        throw err;
      }
    }

    // Automatic 301 Redirect creation (published entries only; INSERT OR IGNORE never overwrites manual rules)
    const { newPath, encodedNewPath } = buildWxrPublicPaths(siteConfig, finalLang, entry, uniqueSlug);
    let manifestOldPath = '';
    if (createRedirects && entry.old_path && entry.status === 'published') {
      const normOld = normalizeRedirectPath(entry.old_path);
      const normNew = normalizeRedirectPath(newPath);
      if (normOld && normOld !== '/' && normOld !== normNew && !plannedRedirects.has(normOld)) {
        const check = validateRedirectRule({
          from_path: normOld,
          to_path: encodedNewPath,
          status_code: 301,
          group_name: 'migration',
          reservedPaths,
        });
        if (check.ok && check.match_type === 'exact' && check.from_path !== '/') {
          plannedRedirects.add(check.from_path);
          const rIns = await ctx.db.run(
            `INSERT OR IGNORE INTO redirects (from_path, to_path, status_code, group_name, match_type, source_type, enabled)
             VALUES (?, ?, 301, 'migration', 'exact', 'auto', 1)`,
            [check.from_path, check.to_path]
          );
          if (rIns?.changes > 0) {
            redirectsPlanned++;
            redirectsCreated++;
            manifestOldPath = check.from_path;
          }
        }
      }
    }

    const boundTermIds = new Set();
    for (const c of entry.categories || []) {
      const tid = catIdByKey.get(c.key);
      if (tid) boundTermIds.add(tid);
    }
    for (const tg of entry.tags || []) {
      const tid = tagIdByKey.get(tg.key);
      if (tid) boundTermIds.add(tid);
    }
    for (const tid of boundTermIds) {
      await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [contentId, tid]);
    }

    for (const cm of entry.comments || []) {
      await ctx.db.run(
        `INSERT INTO comments (content_id, author_name, author_email, author_url, body, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
        [contentId, cm.author_name, cm.author_email, cm.author_url, cm.body, cm.status, cm.created_at]
      );
      importedComments++;
    }

    manifest.push({
      old_path: manifestOldPath,
      new_path: newPath,
      slug: uniqueSlug,
      lang: finalLang,
      post_type: entry.post_type,
      title: entry.title,
      seo_title: safeSeoTitle,
      seo_description: safeSeoDesc,
      canonical_url: safeCanonical,
      has_schema: schemaInfo.hasCustomSchema,
      schema_type: schemaInfo.hasCustomSchema ? schemaInfo.schemaType : '',
      ...(concreteSchemaType ? { expected_schema_type: concreteSchemaType } : {}),
      robots_index: robotsIndexVal,
      expects_noindex: expectsNoindex,
      status: entry.status,
    });

    if (entry.post_type === 'post') importedPosts++;
    else importedPages++;
  }

  // Refresh term post_counts
  const touchedTerms = [...new Set([...catIdByKey.values(), ...tagIdByKey.values()])];
  for (const tid of touchedTerms) {
    await ctx.db.run(
      `UPDATE terms SET post_count = (
        SELECT COUNT(*) FROM content_terms ctr JOIN content c ON c.id = ctr.content_id
        WHERE ctr.term_id = ? AND c.status != 'trash'
      ) WHERE id = ?`,
      [tid, tid]
    );
  }

  return {
    ok: true,
    dry_run: false,
    dryRun: false,
    lang: finalLang,
    imported: {
      posts: importedPosts,
      pages: importedPages,
      categories: createdCategories,
      tags: createdTags,
      comments: importedComments,
      seo: seoPreserved,
      schemas: schemasPreserved,
      media: mediaState.downloaded,
      redirects: redirectsCreated,
    },
    importedPosts,
    importedPages,
    importedCategories: createdCategories,
    importedTags: createdTags,
    importedComments,
    skipped,
    seoPreserved,
    schemasPreserved,
    mediaDownloaded: mediaState.downloaded,
    mediaFailed: mediaState.failed,
    redirectsPlanned,
    redirectsCreated,
    slugConflicts,
    manifest,
  };
}

function normalizeWpRestItem(item, postType, baseUrl, catMap, tagMap, uniqueMediaCandidates) {
  const rawTitle = item?.title?.rendered ?? item?.title ?? '';
  const title = cleanPlainText(stripToPlainText(rawTitle), 300) || 'Untitled Import';
  let rawSlug = String(item?.slug || '').trim();
  try {
    rawSlug = decodeURIComponent(rawSlug);
  } catch {}

  const oldPath = extractOldPath(item?.link || '', baseUrl);
  const rawBody = String(item?.content?.rendered ?? item?.content ?? '');
  const cleanHtml = sanitizeHtml(stripWpGutenbergComments(rawBody));
  const bodyText = stripToPlainText(cleanHtml);
  const rawExcerpt = String(item?.excerpt?.rendered ?? item?.excerpt ?? '');
  const summary =
    cleanPlainText(stripToPlainText(rawExcerpt), 500) ||
    bodyText.slice(0, 220);
  const status = mapWpStatus(item?.status || 'publish');
  const publishedAt = normalizeWpDate(item?.date_gmt || item?.date || '');

  // Embedded categories & tags (_embedded['wp:term'])
  const entryCats = [];
  const entryTags = [];
  const termGroups = item?._embedded?.['wp:term'];
  if (Array.isArray(termGroups)) {
    for (const group of termGroups) {
      if (!Array.isArray(group)) continue;
      for (const term of group) {
        if (!term || typeof term !== 'object') continue;
        const name = cleanPlainText(decodeHtmlEntitiesText(term.name || ''), 120);
        const slug = String(term.slug || '').trim().slice(0, 100);
        const mapKey = (slug || name).toLowerCase();
        if (!name || !mapKey) continue;
        const tObj = { key: mapKey, name, slug };
        if (term.taxonomy === 'category') {
          entryCats.push(tObj);
          if (!catMap.has(mapKey)) catMap.set(mapKey, tObj);
        } else if (term.taxonomy === 'post_tag' || term.taxonomy === 'tag') {
          entryTags.push(tObj);
          if (!tagMap.has(mapKey)) tagMap.set(mapKey, tObj);
        }
      }
    }
  }

  // Yoast SEO REST head JSON (yoast_head_json)
  const yh = item?.yoast_head_json && typeof item.yoast_head_json === 'object' ? item.yoast_head_json : null;
  const seoTitle = yh?.title ? cleanPlainText(decodeHtmlEntitiesText(yh.title), 260) : '';
  const seoDescription = yh?.description ? cleanPlainText(decodeHtmlEntitiesText(yh.description), 320) : '';
  const canonicalUrl = yh?.canonical ? sanitizeHttpUrl(yh.canonical, 500) : '';
  const focusKeyword = cleanPlainText(item?.meta?._yoast_wpseo_focuskw || item?.meta?.rank_math_focus_keyword || '', 120);

  let noindex = false;
  let nofollow = false;
  let noarchive = false;
  let nosnippet = false;
  let noimageindex = false;
  if (yh?.robots && typeof yh.robots === 'object') {
    const vals = Object.values(yh.robots).map((v) => String(v || '').trim().toLowerCase());
    noindex = String(yh.robots.index || '').trim().toLowerCase() === 'noindex' || vals.includes('noindex');
    nofollow = String(yh.robots.follow || '').trim().toLowerCase() === 'nofollow' || vals.includes('nofollow');
    noarchive = vals.includes('noarchive');
    nosnippet = vals.includes('nosnippet');
    noimageindex = vals.includes('noimageindex');
  }
  const robots = buildRobotsFromFlags({
    noindex,
    nofollow,
    noarchive,
    nosnippet,
    noimageindex,
    hasDirective: Boolean(noindex || nofollow || noarchive || nosnippet || noimageindex),
  });

  // Featured media from _embedded['wp:featuredmedia'][0], fallback yoast_head_json.og_image
  const fm = Array.isArray(item?._embedded?.['wp:featuredmedia']) ? item._embedded['wp:featuredmedia'][0] : null;
  const fmUrl = fm?.source_url ? sanitizeHttpUrl(fm.source_url, 1000) : '';
  const fmAlt = fm
    ? cleanPlainText(decodeHtmlEntitiesText(fm.alt_text || fm.title?.rendered || ''), 240)
    : '';
  const ogImg =
    Array.isArray(yh?.og_image) && yh.og_image[0]?.url
      ? sanitizeHttpUrl(yh.og_image[0].url, 1000)
      : '';
  const featuredImageUrl = fmUrl || ogImg || '';
  const featuredImageAlt = fmUrl ? fmAlt : '';

  // Schema JSON-LD: collect ALL embedded <script> + Gutenberg blocks + yoast_head_json.schema
  const wpRestCleanCtx = {
    title,
    seoTitle: seoTitle || title,
    description: seoDescription || summary,
    excerpt: summary,
    datePublished: publishedAt || '',
  };
  const wpRestNodes = [
    ...extractJsonLdNodesFromHtml(rawBody, wpRestCleanCtx),
    ...(yh?.schema ? collectNodesFromJsonLdValue(yh.schema, wpRestCleanCtx) : []),
  ];
  const schemaExtracted = packMultiJsonLdNodes(wpRestNodes);
  const hasSchema = Boolean(schemaExtracted);
  const schemaType = schemaExtracted ? schemaExtracted.schema_type : '';
  const schemaDataJson = schemaExtracted ? schemaExtracted.schema_data_json : '{}';

  const inlineImages = extractInlineImageUrls(cleanHtml, baseUrl);
  if (featuredImageUrl) uniqueMediaCandidates.add(featuredImageUrl);
  for (const img of inlineImages) uniqueMediaCandidates.add(img.url);

  const hasSeoMeta = Boolean(
    seoTitle || seoDescription || focusKeyword || canonicalUrl || robots.has_robots_directive
  );

  return {
    post_type: postType,
    title,
    slug: rawSlug,
    old_path: oldPath,
    summary,
    body_html: cleanHtml,
    body_text: bodyText,
    status,
    published_at: publishedAt,
    seo_title: seoTitle,
    seo_description: seoDescription,
    focus_keyword: focusKeyword,
    canonical_url: canonicalUrl,
    robots_noindex: robots.robots_noindex,
    robots_index: robots.robots_index,
    robots_follow: robots.robots_follow,
    robots_noimageindex: robots.robots_noimageindex,
    robots_meta_json: robots.robots_meta_json,
    featured_image_url: featuredImageUrl,
    featured_image_alt: featuredImageAlt,
    schema_type: schemaType,
    schema_data_json: schemaDataJson,
    has_schema: hasSchema,
    has_seo_meta: hasSeoMeta,
    inline_images: inlineImages,
    inline_image_count: inlineImages.length,
    categories: entryCats,
    tags: entryTags,
    comments: [],
  };
}

/**
 * Owner-authenticated WordPress REST API v2 Migration (HTTPS-only, SSRF-proof, Basic Application Password Auth).
 */
export async function fetchAndImportWordPressRest(
  ctx,
  {
    siteUrl = '',
    username = '',
    appPassword = '',
    lang = 'en',
    limit = 50,
    dryRun = true,
    downloadMedia = false,
    createRedirects = true,
    authorId = null,
  } = {}
) {
  const rawUrl = String(siteUrl || '').trim();
  if (!rawUrl) {
    return { ok: false, error: 'WordPress siteUrl is required (must use https://)' };
  }

  let parsedSiteUrl;
  try {
    parsedSiteUrl = assertSafeExternalUrl(rawUrl, { requireHttps: true });
  } catch (err) {
    return { ok: false, error: err?.message || 'Invalid or unsafe WordPress siteUrl (https:// required)' };
  }

  const userStr = String(username || '').trim();
  const passStr = String(appPassword || '').trim();
  if (!userStr || !passStr) {
    return { ok: false, error: 'WordPress username and Application Password are required' };
  }
  if (/[\u0000-\u001f\u007f]/.test(userStr) || /[\u0000-\u001f\u007f]/.test(passStr)) {
    return { ok: false, error: 'Invalid control characters in WordPress credentials' };
  }

  const baseUrl = `${parsedSiteUrl.origin}${parsedSiteUrl.pathname.replace(/\/+$/, '')}`;
  const requestedLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 50)));
  const perPage = Math.min(100, requestedLimit);
  const authHeaders = {
    Authorization: `Basic ${encodeBase64Utf8(`${userStr}:${passStr}`)}`,
    Accept: 'application/json',
    'User-Agent': 'Vyplo-WP-Migration/1.0',
  };
  const fetchOpts = {
    method: 'GET',
    headers: authHeaders,
    requireHttps: true,
    maxRedirects: 0,
    timeoutMs: WP_REST_TIMEOUT_MS,
    readBody: true,
    maxBytes: WP_REST_MAX_BYTES,
  };

  const fetchPaginatedWpEndpoint = async (endpointPath, tryDraftFirst = true) => {
    const collected = [];
    let statusParam = tryDraftFirst ? 'publish,draft' : 'publish';
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages && collected.length < requestedLimit && page <= 10) {
      const qs = `per_page=${perPage}&page=${page}&_embed=1&status=${statusParam}`;
      let res = await safeFetchExternal(`${baseUrl}${endpointPath}?${qs}`, fetchOpts);
      if (page === 1 && statusParam !== 'publish' && (res.response.status === 401 || res.response.status === 403)) {
        statusParam = 'publish';
        res = await safeFetchExternal(`${baseUrl}${endpointPath}?per_page=${perPage}&page=1&_embed=1&status=publish`, fetchOpts);
      }
      if (!res.response.ok) {
        return { ok: false, status: res.response.status, items: collected };
      }
      const parsedJson = JSON.parse(new TextDecoder().decode(res.bytes || new Uint8Array()));
      if (!Array.isArray(parsedJson)) {
        return { ok: false, status: 502, nonArray: true, items: collected };
      }
      collected.push(...parsedJson);
      const hdrTotal = Number(res.response.headers.get('x-wp-totalpages') || 1);
      totalPages = Number.isFinite(hdrTotal) && hdrTotal >= 1 ? Math.min(10, Math.trunc(hdrTotal)) : 1;
      if (parsedJson.length < perPage) break;
      page++;
    }
    return { ok: true, status: 200, items: collected.slice(0, requestedLimit) };
  };

  // Fetch Posts (try publish,draft first; fall back to status=publish on 401/403)
  let postsPayload = [];
  try {
    const postsRes = await fetchPaginatedWpEndpoint('/wp-json/wp/v2/posts', true);
    if (!postsRes.ok) {
      return {
        ok: false,
        error: postsRes.nonArray
          ? 'Unexpected non-array response from WordPress REST API posts endpoint'
          : `WordPress REST API posts request failed with HTTP ${postsRes.status}`,
      };
    }
    postsPayload = postsRes.items;
  } catch (err) {
    return { ok: false, error: `Failed to fetch WordPress posts: ${err?.message || 'Network error'}` };
  }

  // Fetch Pages (try publish,draft first; fall back to status=publish on 401/403; ignore 404)
  let pagesPayload = [];
  try {
    const pagesRes = await fetchPaginatedWpEndpoint('/wp-json/wp/v2/pages', true);
    if (pagesRes.ok) {
      pagesPayload = pagesRes.items;
    } else if (pagesRes.status !== 404) {
      return {
        ok: false,
        error: `WordPress REST API pages request failed with HTTP ${pagesRes.status}`,
      };
    }
  } catch (err) {
    return { ok: false, error: `Failed to fetch WordPress pages: ${err?.message || 'Network error'}` };
  }

  const catMap = new Map();
  const tagMap = new Map();
  const uniqueMediaCandidates = new Set();
  const entries = [];
  let seoFieldsCount = 0;
  let schemasCount = 0;

  for (const item of postsPayload) {
    const entry = normalizeWpRestItem(item, 'post', baseUrl, catMap, tagMap, uniqueMediaCandidates);
    if (entry.has_seo_meta) seoFieldsCount++;
    if (entry.has_schema) schemasCount++;
    entries.push(entry);
  }
  for (const item of pagesPayload) {
    const entry = normalizeWpRestItem(item, 'page', baseUrl, catMap, tagMap, uniqueMediaCandidates);
    if (entry.has_seo_meta) seoFieldsCount++;
    if (entry.has_schema) schemasCount++;
    entries.push(entry);
  }

  const summary = {
    posts: postsPayload.length,
    pages: pagesPayload.length,
    categories: catMap.size,
    tags: tagMap.size,
    comments: 0,
    attachments: 0,
    seoFields: seoFieldsCount,
    schemas: schemasCount,
    mediaCandidates: uniqueMediaCandidates.size,
  };

  const parsed = {
    ok: true,
    site_title: parsedSiteUrl.hostname,
    siteTitle: parsedSiteUrl.hostname,
    site_url: baseUrl,
    siteUrl: baseUrl,
    truncated: false,
    counts: { ...summary },
    summary,
    categories: Array.from(catMap.values()),
    tags: Array.from(tagMap.values()),
    entries,
  };

  const result = await importWxrIntoDb(ctx, parsed, {
    targetLang: lang,
    authorId,
    dryRun,
    downloadMedia,
    createRedirects,
  });

  return {
    ...result,
    source: 'wp-rest',
    siteUrl: baseUrl,
  };
}
