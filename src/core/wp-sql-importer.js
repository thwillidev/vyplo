/**
 * Universal WordPress MySQL Dump (.sql) Parser & Extractor (Vyplo)
 * 100% platform-portable, zero runtime dependencies, no `node:*` imports.
 * Linear-time state-machine MySQL parser, safe zero-eval PHP unserializer,
 * Gutenberg/CF7/WP-Tasty expansion, RankMath/Yoast SEO + Recipe JSON-LD extraction.
 */

import { escapeHtml, sanitizeHtml, stripHtmlToText } from './security.js';
import { slugify } from './translator.js';
import { unserializePhpSafe as unserializePhpSafeCore } from './wxr-importer.js';
import {
  cleanImportedSchemaNode,
  extractAllJsonLdFromHtml,
  extractGutenbergSchemaBlocks,
  normalizeSchemaPayload,
  toIso8601Duration,
  VALID_SCHEMA_TYPES,
} from './schema.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PHP_UNSERIALIZE_DEPTH = 32;
const MAX_PHP_ARRAY_ELEMENTS = 10000;
const MAX_PHP_UNSERIALIZE_BYTES = 256 * 1024;
const MAX_WP_SQL_PARSE_BYTES = 512 * 1024 * 1024;

const WP_DEFAULT_COLUMNS = {
  posts: [
    'ID', 'post_author', 'post_date', 'post_date_gmt', 'post_content',
    'post_title', 'post_excerpt', 'post_status', 'comment_status', 'ping_status',
    'post_password', 'post_name', 'to_ping', 'pinged', 'post_modified',
    'post_modified_gmt', 'post_content_filtered', 'post_parent', 'guid',
    'menu_order', 'post_type', 'post_mime_type', 'comment_count',
  ],
  postmeta: ['meta_id', 'post_id', 'meta_key', 'meta_value'],
  options: ['option_id', 'option_name', 'option_value', 'autoload'],
  terms: ['term_id', 'name', 'slug', 'term_group'],
  term_taxonomy: ['term_taxonomy_id', 'term_id', 'taxonomy', 'description', 'parent', 'count'],
  term_relationships: ['object_id', 'term_taxonomy_id', 'term_order'],
  comments: [
    'comment_ID', 'comment_post_ID', 'comment_author', 'comment_author_email',
    'comment_author_url', 'comment_author_IP', 'comment_date', 'comment_date_gmt',
    'comment_content', 'comment_karma', 'comment_approved', 'comment_agent',
    'comment_type', 'comment_parent', 'user_id',
  ],
  users: [
    'ID', 'user_login', 'user_pass', 'user_nicename', 'user_email',
    'user_url', 'user_registered', 'user_activation_key', 'user_status', 'display_name',
  ],
  rank_math_redirections: [
    'id', 'sources', 'url_to', 'header_code', 'hits', 'status',
    'created', 'updated', 'last_accessed',
  ],
};

function safeObj() {
  return Object.create(null);
}

function setSafeProp(obj, key, value) {
  const k = String(key);
  if (!FORBIDDEN_KEYS.has(k)) {
    obj[k] = value;
  }
}

const HTML_ENTITY_MAP = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
});

/**
 * Single-pass O(n) HTML entity decoder (immune to double-decoding XSS).
 */
export function decodeHtmlEntities(raw = '') {
  const s = String(raw ?? '');
  if (!s.includes('&')) return s;
  return s.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|([a-zA-Z]{2,12}));/g, (full, hex, dec, named) => {
    if (hex) {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
        ? String.fromCodePoint(cp)
        : '';
    }
    if (dec) {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
        ? String.fromCodePoint(cp)
        : '';
    }
    const low = named.toLowerCase();
    return Object.hasOwn(HTML_ENTITY_MAP, low) ? HTML_ENTITY_MAP[low] : full;
  });
}

function collapsePlainText(raw = '', maxLen = 500) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanPlainText(raw = '', maxLen = 500) {
  return collapsePlainText(decodeHtmlEntities(String(raw || '')), maxLen);
}

function formatWpCopyright(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  const year = String(new Date().getFullYear());
  const expanded = s
    .replace(/%current_year%|\[current_year\]|\{current_year\}|\[year\]/gi, year)
    .replace(/%copy%|\[copyright\]/gi, '©');
  return collapsePlainText(stripHtmlToText(expanded), 260);
}

function safeWpUrl(rawUrl, { allowRelative = true, allowHash = false, maxLen = 500 } = {}) {
  const s = String(rawUrl || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!s || s.length > maxLen) return '';
  if (allowHash && s.startsWith('#')) return s;
  if (allowRelative && s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) {
    return s;
  }
  try {
    const u = new URL(s);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function parseSingleWpDate(raw = '') {
  const s = String(raw || '').trim();
  if (!s || s.startsWith('0000-00-00') || /^0{4}/.test(s)) return '';
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const hh = Number(m[4]);
    const mm = Number(m[5]);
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
      return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] || '00'}`;
    }
    return '';
  }
  const ms = Date.parse(s);
  if (Number.isFinite(ms) && ms > 0) {
    return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
  }
  return '';
}

function normalizeWpDateStr(primaryGmt = '', fallbackLocal = '', fallbackCurrentOnInvalid = false) {
  const first = parseSingleWpDate(primaryGmt);
  if (first) return first;
  const second = parseSingleWpDate(fallbackLocal);
  if (second) return second;
  if (fallbackCurrentOnInvalid) {
    return new Date().toISOString().replace('T', ' ').slice(0, 19);
  }
  return '';
}

function detectScriptSlugLang(str, defaultLang = 'en') {
  if (/[\u0600-\u06FF]/.test(str)) return 'ar';
  if (/[\u3040-\u30FF]/.test(str)) return 'ja';
  if (/[\u4E00-\u9FFF]/.test(str)) return 'zh';
  return defaultLang;
}

function decodeWpSlug(rawSlug = '', fallbackTitle = '', fallbackLang = 'en') {
  let s = String(rawSlug || '').trim();
  const hadPercent = s.includes('%');
  if (hadPercent) {
    try {
      const dec = decodeURIComponent(s);
      if (!/[\u0000-\u001f\u007f]/.test(dec)) s = dec;
    } catch {
      // Preserve raw slug when percent-encoding is malformed
    }
  }
  s = s.replace(/[\u0000-\u001f\u007f/\\?#]/g, '').trim();
  if (!s) {
    const t = String(fallbackTitle || '').trim();
    return slugify(t, detectScriptSlugLang(t, fallbackLang));
  }
  if (hadPercent || /[^\x20-\x7e]/.test(s)) {
    const normalized = slugify(s, detectScriptSlugLang(s, fallbackLang));
    if (normalized) return normalized;
  }
  return s;
}

function expandWpSeoVariables(raw = '', ctxVals = {}, maxLen = 260) {
  const s = String(raw || '').slice(0, 1000);
  if (!s.trim()) return '';
  let text = s;
  if (text.includes('%')) {
    const map = {
      title: String(ctxVals.title || '').trim(),
      sitename: String(ctxVals.siteName || '').trim(),
      sitedesc: String(ctxVals.siteDescription || '').trim(),
      sep: '|',
      excerpt: String(ctxVals.excerpt || '').trim(),
      category: String(ctxVals.primaryCategory || '').trim(),
      primary_category: String(ctxVals.primaryCategory || '').trim(),
      currentyear: String(new Date().getUTCFullYear()),
      page: '',
    };
    text = text.replace(/%{1,2}([a-zA-Z_]{1,24})%{1,2}/g, (full, key) => {
      const lk = key.toLowerCase();
      return Object.hasOwn(map, lk) ? map[lk] : full;
    });
  }
  return cleanPlainText(text, maxLen)
    .replace(/(?:\s*\|\s*){2,}/g, ' | ')
    .replace(/^\s*[\|\-–—]\s*/, '')
    .replace(/\s*[\|\-–—]\s*$/, '')
    .trim()
    .slice(0, maxLen);
}

function toIntOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ============================================================================
// 1 & 2. Linear-Time Top-Level MySQL State-Machine Parser & Prefix Detection
// ============================================================================

function isSqlWhitespace(ch) {
  return (
    ch === ' ' ||
    ch === '\t' ||
    ch === '\n' ||
    ch === '\r' ||
    ch === '\v' ||
    ch === '\f' ||
    ch === '\u00a0' ||
    ch === '\ufeff'
  );
}

function isSqlIdentChar(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function findSqlLineEnd(sql, fromPos) {
  const len = sql.length;
  for (let j = fromPos; j < len; j++) {
    const c = sql[j];
    if (c === '\n' || c === '\r') return j + 1;
  }
  return len;
}

function matchesSqlKeywordAt(sql, pos, upperKeyword) {
  const kLen = upperKeyword.length;
  if (pos + kLen > sql.length) return false;
  for (let k = 0; k < kLen; k++) {
    const c = sql[pos + k];
    const uc = c >= 'a' && c <= 'z' ? String.fromCharCode(c.charCodeAt(0) - 32) : c;
    if (uc !== upperKeyword[k]) return false;
  }
  const after = sql[pos + kLen];
  return !isSqlIdentChar(after);
}

function skipSqlWhitespaceAndComments(sql, pos) {
  const len = sql.length;
  let i = pos;
  while (i < len) {
    const prevI = i;
    const ch = sql[i];
    if (isSqlWhitespace(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-' && (i + 2 >= len || isSqlWhitespace(sql[i + 2]))) {
      i = findSqlLineEnd(sql, i + 2);
      continue;
    }
    if (ch === '#') {
      i = findSqlLineEnd(sql, i + 1);
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (i === prevI) break;
  }
  return i;
}

/**
 * Reads a MySQL single-quoted string starting at the opening `'`.
 * Returns { value, nextPos }.
 */
function readMySqlQuotedString(sql, startQuotePos) {
  const len = sql.length;
  let i = startQuotePos + 1;
  let out = '';
  let chunkStart = i;

  while (i < len) {
    const ch = sql[i];
    if (ch === '\\') {
      if (i > chunkStart) out += sql.slice(chunkStart, i);
      const next = sql[i + 1];
      if (next === undefined) {
        i++;
        chunkStart = i;
        break;
      }
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (next === '0') out += '\0';
      else if (next === 'Z') out += '\x1a';
      else if (next === 'b') out += '\b';
      else out += next; // \', \", \\, \% etc.
      i += 2;
      chunkStart = i;
      continue;
    }
    if (ch === "'") {
      if (sql[i + 1] === "'") {
        // SQL doubled single-quote escape ''
        if (i > chunkStart) out += sql.slice(chunkStart, i);
        out += "'";
        i += 2;
        chunkStart = i;
        continue;
      }
      if (i > chunkStart) out += sql.slice(chunkStart, i);
      return { value: out, nextPos: i + 1 };
    }
    i++;
  }
  if (i > chunkStart) out += sql.slice(chunkStart, i);
  return { value: out, nextPos: i };
}

/**
 * Skips over a quoted string ('...', "...", `...`) respecting backslash and doubled-quote escapes.
 */
function skipQuotedToken(sql, startPos) {
  const quote = sql[startPos];
  const len = sql.length;
  let i = startPos + 1;
  while (i < len) {
    const ch = sql[i];
    if (ch === '\\' && quote !== '`') {
      i = i + 2 <= len ? i + 2 : len;
      continue;
    }
    if (ch === quote) {
      if (sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return len;
}

function readSqlIdentifier(sql, startPos) {
  let i = skipSqlWhitespaceAndComments(sql, startPos);
  if (i >= sql.length) return null;
  if (sql[i] === '`') {
    i++;
    let out = '';
    let chunkStart = i;
    while (i < sql.length) {
      if (sql[i] === '`') {
        if (sql[i + 1] === '`') {
          if (i > chunkStart) out += sql.slice(chunkStart, i);
          out += '`';
          i += 2;
          chunkStart = i;
          continue;
        }
        if (i > chunkStart) out += sql.slice(chunkStart, i);
        return { name: out, nextPos: i + 1 };
      }
      i++;
    }
    return null;
  }
  const start = i;
  while (i < sql.length && isSqlIdentChar(sql[i])) i++;
  if (i === start) return null;
  return { name: sql.slice(start, i), nextPos: i };
}

function readQualifiedSqlTableName(sql, startPos) {
  const first = readSqlIdentifier(sql, startPos);
  if (!first) return null;
  let tableName = first.name;
  let nextPos = skipSqlWhitespaceAndComments(sql, first.nextPos);
  if (sql[nextPos] === '.') {
    const second = readSqlIdentifier(sql, nextPos + 1);
    if (!second) return null;
    tableName = second.name;
    nextPos = second.nextPos;
  }
  return { tableName, nextPos };
}

function parseCreateTableHeader(sql, createPos) {
  let pos = skipSqlWhitespaceAndComments(sql, createPos + 6);
  if (matchesSqlKeywordAt(sql, pos, 'TEMPORARY')) {
    pos = skipSqlWhitespaceAndComments(sql, pos + 9);
  }
  if (!matchesSqlKeywordAt(sql, pos, 'TABLE')) return null;
  pos = skipSqlWhitespaceAndComments(sql, pos + 5);
  if (matchesSqlKeywordAt(sql, pos, 'IF')) {
    pos = skipSqlWhitespaceAndComments(sql, pos + 2);
    if (!matchesSqlKeywordAt(sql, pos, 'NOT')) return null;
    pos = skipSqlWhitespaceAndComments(sql, pos + 3);
    if (!matchesSqlKeywordAt(sql, pos, 'EXISTS')) return null;
    pos = skipSqlWhitespaceAndComments(sql, pos + 6);
  }
  const tbl = readQualifiedSqlTableName(sql, pos);
  if (!tbl) return null;
  const openPos = skipSqlWhitespaceAndComments(sql, tbl.nextPos);
  if (sql[openPos] !== '(') return null;
  return { tableName: tbl.tableName, openParenPos: openPos };
}

function parseInsertStatementHeader(sql, insertPos) {
  let pos = skipSqlWhitespaceAndComments(sql, insertPos + 6);
  while (
    matchesSqlKeywordAt(sql, pos, 'LOW_PRIORITY') ||
    matchesSqlKeywordAt(sql, pos, 'DELAYED') ||
    matchesSqlKeywordAt(sql, pos, 'HIGH_PRIORITY') ||
    matchesSqlKeywordAt(sql, pos, 'IGNORE')
  ) {
    if (matchesSqlKeywordAt(sql, pos, 'LOW_PRIORITY')) pos += 12;
    else if (matchesSqlKeywordAt(sql, pos, 'DELAYED')) pos += 7;
    else if (matchesSqlKeywordAt(sql, pos, 'HIGH_PRIORITY')) pos += 13;
    else pos += 6;
    pos = skipSqlWhitespaceAndComments(sql, pos);
  }
  if (matchesSqlKeywordAt(sql, pos, 'INTO')) {
    pos = skipSqlWhitespaceAndComments(sql, pos + 4);
  }
  const tbl = readQualifiedSqlTableName(sql, pos);
  if (!tbl) return null;
  const afterPos = skipSqlWhitespaceAndComments(sql, tbl.nextPos);
  const nextCh = sql[afterPos];
  if (nextCh !== '(' && !matchesSqlKeywordAt(sql, afterPos, 'VALUES') && !matchesSqlKeywordAt(sql, afterPos, 'VALUE')) {
    return null;
  }
  return { tableName: tbl.tableName, afterTablePos: tbl.nextPos };
}

function parseCreateTableColumnsAt(sqlText, openParenPos) {
  const len = sqlText.length;
  let depth = 0;
  let i = openParenPos;
  const bodyStart = openParenPos + 1;
  let bodyEnd = -1;

  while (i < len) {
    const prevI = i;
    const ch = sqlText[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuotedToken(sqlText, i);
      continue;
    }
    if (ch === '-' && sqlText[i + 1] === '-' && (i + 2 >= len || isSqlWhitespace(sqlText[i + 2]))) {
      i = findSqlLineEnd(sqlText, i + 2);
      continue;
    }
    if (ch === '#') {
      i = findSqlLineEnd(sqlText, i + 1);
      continue;
    }
    if (ch === '/' && sqlText[i + 1] === '*') {
      const end = sqlText.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        bodyEnd = i;
        break;
      }
    }
    i++;
    if (i === prevI) break;
  }

  if (bodyEnd === -1) return { columns: null, nextPos: openParenPos + 1 };
  const body = sqlText.slice(bodyStart, bodyEnd);

  // Split top-level comma-separated column/constraint definitions
  const defs = [];
  let partStart = 0;
  let pDepth = 0;
  for (let j = 0; j < body.length; j++) {
    const ch = body[j];
    if (ch === "'" || ch === '"' || ch === '`') {
      j = skipQuotedToken(body, j) - 1;
      continue;
    }
    if (ch === '(') pDepth++;
    else if (ch === ')' && pDepth > 0) pDepth--;
    else if (ch === ',' && pDepth === 0) {
      defs.push(body.slice(partStart, j).trim());
      partStart = j + 1;
    }
  }
  const tail = body.slice(partStart).trim();
  if (tail) defs.push(tail);

  const columns = [];
  const constraintRe = /^(?:PRIMARY\s+KEY|UNIQUE(?:\s+KEY|\s+INDEX)?|KEY|INDEX|CONSTRAINT|FULLTEXT(?:\s+KEY|\s+INDEX)?|SPATIAL(?:\s+KEY|\s+INDEX)?|FOREIGN\s+KEY|CHECK)\b/i;

  for (const def of defs) {
    if (!def || constraintRe.test(def)) continue;
    if (def.startsWith('`')) {
      const endTick = def.indexOf('`', 1);
      if (endTick > 1) {
        columns.push(def.slice(1, endTick).replace(/``/g, '`'));
      }
    } else {
      const colMatch = def.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s+/);
      if (colMatch) {
        columns.push(colMatch[1]);
      }
    }
  }

  return { columns: columns.length ? columns : null, nextPos: bodyEnd + 1 };
}

/**
 * Fast top-level check if string looks like a WordPress MySQL dump (ignores strings & SQL comments).
 */
export function isWordPressSqlDump(sqlText) {
  if (typeof sqlText !== 'string' || sqlText.length < 20) return false;
  let hasPosts = false;
  let hasMetaOrOptions = false;
  const len = sqlText.length;
  let i = 0;
  let atBoundary = true;

  while (i < len) {
    const prevI = i;
    const ch = sqlText[i];
    if (isSqlWhitespace(ch)) {
      i++;
      atBoundary = true;
      continue;
    }
    if (ch === '-' && sqlText[i + 1] === '-' && (i + 2 >= len || isSqlWhitespace(sqlText[i + 2]))) {
      i = findSqlLineEnd(sqlText, i + 2);
      atBoundary = true;
      continue;
    }
    if (ch === '#') {
      i = findSqlLineEnd(sqlText, i + 1);
      atBoundary = true;
      continue;
    }
    if (ch === '/' && sqlText[i + 1] === '*') {
      const end = sqlText.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      atBoundary = true;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuotedToken(sqlText, i);
      atBoundary = true;
      continue;
    }

    if (atBoundary && (ch === 'C' || ch === 'c') && matchesSqlKeywordAt(sqlText, i, 'CREATE')) {
      const hdr = parseCreateTableHeader(sqlText, i);
      if (hdr) {
        const low = hdr.tableName.toLowerCase();
        if (/^[a-z0-9_]+posts$/.test(low)) hasPosts = true;
        else if (/^[a-z0-9_]+(?:options|postmeta)$/.test(low)) hasMetaOrOptions = true;
        if (hasPosts && hasMetaOrOptions) return true;
        i = hdr.openParenPos;
        atBoundary = true;
        continue;
      }
    } else if (atBoundary && (ch === 'I' || ch === 'i') && matchesSqlKeywordAt(sqlText, i, 'INSERT')) {
      const hdr = parseInsertStatementHeader(sqlText, i);
      if (hdr) {
        const low = hdr.tableName.toLowerCase();
        if (/^[a-z0-9_]+posts$/.test(low)) hasPosts = true;
        else if (/^[a-z0-9_]+(?:options|postmeta)$/.test(low)) hasMetaOrOptions = true;
        if (hasPosts && hasMetaOrOptions) return true;
        i = hdr.afterTablePos;
        atBoundary = true;
        continue;
      }
    }

    if (isSqlIdentChar(ch)) {
      while (i < len && isSqlIdentChar(sqlText[i])) i++;
      atBoundary = false;
    } else {
      i++;
      atBoundary = true;
    }
    if (i === prevI) break;
  }

  return hasPosts && hasMetaOrOptions;
}

/**
 * Dynamically detects the WordPress table prefix (e.g. `wp_`, `wpxx_`) from top-level `<prefix>posts` statements.
 * Defaults to `'wp_'`.
 */
export function detectWpTablePrefix(sqlText) {
  if (typeof sqlText !== 'string' || !sqlText) return 'wp_';
  const len = sqlText.length;
  let i = 0;
  let atBoundary = true;

  while (i < len) {
    const prevI = i;
    const ch = sqlText[i];
    if (isSqlWhitespace(ch)) {
      i++;
      atBoundary = true;
      continue;
    }
    if (ch === '-' && sqlText[i + 1] === '-' && (i + 2 >= len || isSqlWhitespace(sqlText[i + 2]))) {
      i = findSqlLineEnd(sqlText, i + 2);
      atBoundary = true;
      continue;
    }
    if (ch === '#') {
      i = findSqlLineEnd(sqlText, i + 1);
      atBoundary = true;
      continue;
    }
    if (ch === '/' && sqlText[i + 1] === '*') {
      const end = sqlText.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      atBoundary = true;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuotedToken(sqlText, i);
      atBoundary = true;
      continue;
    }

    if (atBoundary && (ch === 'C' || ch === 'c') && matchesSqlKeywordAt(sqlText, i, 'CREATE')) {
      const hdr = parseCreateTableHeader(sqlText, i);
      if (hdr) {
        const m = hdr.tableName.match(/^([a-zA-Z0-9_]+?)posts$/i);
        if (m && m[1]) return m[1];
        i = hdr.openParenPos;
        atBoundary = true;
        continue;
      }
    } else if (atBoundary && (ch === 'I' || ch === 'i') && matchesSqlKeywordAt(sqlText, i, 'INSERT')) {
      const hdr = parseInsertStatementHeader(sqlText, i);
      if (hdr) {
        const m = hdr.tableName.match(/^([a-zA-Z0-9_]+?)posts$/i);
        if (m && m[1]) return m[1];
        i = hdr.afterTablePos;
        atBoundary = true;
        continue;
      }
    }

    if (isSqlIdentChar(ch)) {
      while (i < len && isSqlIdentChar(sqlText[i])) i++;
      atBoundary = false;
    } else {
      i++;
      atBoundary = true;
    }
    if (i === prevI) break;
  }

  return 'wp_';
}

function getDefaultColumnsForTable(tableName) {
  const lower = String(tableName || '').toLowerCase();
  for (const [suffix, cols] of Object.entries(WP_DEFAULT_COLUMNS)) {
    if (lower === suffix || lower.endsWith('_' + suffix) || lower.endsWith(suffix)) {
      return cols;
    }
  }
  return null;
}

/**
 * Parses an optional `(\`col1\`, \`col2\`)` list after `INSERT INTO \`table\``.
 * Returns { columns: string[] | null, nextPos: number }.
 */
function parseInsertColumnList(sql, startPos) {
  let i = skipSqlWhitespaceAndComments(sql, startPos);
  if (sql[i] !== '(') {
    return { columns: null, nextPos: i };
  }
  i++;
  const columns = [];
  const len = sql.length;
  while (i < len) {
    const prevI = i;
    i = skipSqlWhitespaceAndComments(sql, i);
    if (sql[i] === ')') {
      return { columns, nextPos: i + 1 };
    }
    if (sql[i] === '`') {
      const end = sql.indexOf('`', i + 1);
      if (end === -1) break;
      columns.push(sql.slice(i + 1, end));
      i = end + 1;
    } else {
      let end = i;
      while (end < len && sql[end] !== ',' && sql[end] !== ')' && !isSqlWhitespace(sql[end])) end++;
      const name = sql.slice(i, end).trim();
      if (name) columns.push(name);
      i = end;
    }
    i = skipSqlWhitespaceAndComments(sql, i);
    if (sql[i] === ',') i++;
    if (i === prevI) break;
  }
  return { columns: columns.length ? columns : null, nextPos: i };
}

function parseInsertValuesTuples(sqlText, startPos, activeCols, outRows) {
  let pos = skipSqlWhitespaceAndComments(sqlText, startPos);
  const isValues = matchesSqlKeywordAt(sqlText, pos, 'VALUES');
  const isValue = !isValues && matchesSqlKeywordAt(sqlText, pos, 'VALUE');
  if (!isValues && !isValue) {
    return pos;
  }
  const kwLen = isValues ? 6 : 5;
  pos = skipSqlWhitespaceAndComments(sqlText, pos + kwLen);
  const len = sqlText.length;

  // Parse comma-separated tuples: (...), (...);
  while (pos < len) {
    const prevTuplePos = pos;
    pos = skipSqlWhitespaceAndComments(sqlText, pos);
    if (sqlText[pos] !== '(') break;
    pos++; // skip '('

    const tupleValues = [];
    while (pos < len) {
      const prevFieldPos = pos;
      pos = skipSqlWhitespaceAndComments(sqlText, pos);
      if (sqlText[pos] === ')') {
        pos++;
        break;
      }

      let val;
      const ch = sqlText[pos];
      if (ch === "'") {
        const res = readMySqlQuotedString(sqlText, pos);
        val = res.value;
        pos = res.nextPos;
      } else if (ch === '"') {
        // Rare ANSI_QUOTES string literal
        const end = skipQuotedToken(sqlText, pos);
        val = sqlText.slice(pos + 1, end - 1);
        pos = end;
      } else {
        // Paren-depth and quote-aware scanner for NULL, numbers, charset introducers (_utf8mb4'...'), or SQL calls like NOW()
        let tokenEnd = pos;
        let parenDepth = 0;
        while (tokenEnd < len) {
          const prevTok = tokenEnd;
          const tc = sqlText[tokenEnd];
          if (tc === "'" || tc === '"') {
            if (parenDepth === 0 && tc === "'") break;
            tokenEnd = skipQuotedToken(sqlText, tokenEnd);
            continue;
          }
          if (tc === '/' && sqlText[tokenEnd + 1] === '*') {
            const cEnd = sqlText.indexOf('*/', tokenEnd + 2);
            tokenEnd = cEnd === -1 ? len : cEnd + 2;
            continue;
          }
          if (tc === '(') {
            parenDepth++;
          } else if (tc === ')') {
            if (parenDepth === 0) break;
            parenDepth--;
          } else if (tc === ',' && parenDepth === 0) {
            break;
          }
          tokenEnd++;
          if (tokenEnd === prevTok) break;
        }
        const prefixSlice = sqlText.slice(pos, tokenEnd).trim();
        if (sqlText[tokenEnd] === "'" && /^(?:_[a-zA-Z0-9]+|N)?$/i.test(prefixSlice)) {
          const res = readMySqlQuotedString(sqlText, tokenEnd);
          val = res.value;
          pos = res.nextPos;
        } else {
          pos = tokenEnd;
          const upper = prefixSlice.toUpperCase();
          if (upper === 'NULL') {
            val = null;
          } else if (/^-?\d+(?:\.\d+)?$/.test(prefixSlice)) {
            const num = Number(prefixSlice);
            if (prefixSlice.includes('.')) {
              val = Number.isFinite(num) ? num : prefixSlice;
            } else {
              val = Number.isSafeInteger(num) ? num : prefixSlice;
            }
          } else {
            val = prefixSlice;
          }
        }
      }

      tupleValues.push(val);
      pos = skipSqlWhitespaceAndComments(sqlText, pos);
      if (sqlText[pos] === ',') {
        pos++;
        continue;
      }
      if (sqlText[pos] === ')') {
        pos++;
        break;
      }
      if (pos === prevFieldPos) {
        pos++;
        break;
      }
      break;
    }

    const rowObj = safeObj();
    for (let c = 0; c < tupleValues.length; c++) {
      const colName = activeCols && c < activeCols.length ? activeCols[c] : `col_${c}`;
      setSafeProp(rowObj, colName, tupleValues[c]);
    }
    outRows.push(rowObj);

    pos = skipSqlWhitespaceAndComments(sqlText, pos);
    if (sqlText[pos] === ',') {
      pos++;
      continue;
    }
    if (pos === prevTuplePos) break;
    break;
  }

  return pos;
}

/**
 * Single-pass top-level MySQL lexer: parses `CREATE TABLE` schemas and `INSERT INTO` rows
 * for multiple target tables in ONE pass while ignoring strings and comments.
 */
function parseMySqlTablesMulti(sqlText, tableNames) {
  const result = new Map();
  if (typeof sqlText !== 'string' || !sqlText || !Array.isArray(tableNames) || !tableNames.length) {
    return result;
  }

  const targetKeys = new Map();
  const createColsByTable = new Map();
  for (const name of tableNames) {
    const raw = String(name || '');
    if (!raw) continue;
    const low = raw.toLowerCase();
    targetKeys.set(low, raw);
    if (!result.has(raw)) result.set(raw, []);
  }

  const len = sqlText.length;
  let i = 0;
  let atBoundary = true;

  while (i < len) {
    const prevI = i;
    const ch = sqlText[i];
    if (isSqlWhitespace(ch)) {
      i++;
      atBoundary = true;
      continue;
    }
    if (ch === '-' && sqlText[i + 1] === '-' && (i + 2 >= len || isSqlWhitespace(sqlText[i + 2]))) {
      i = findSqlLineEnd(sqlText, i + 2);
      atBoundary = true;
      continue;
    }
    if (ch === '#') {
      i = findSqlLineEnd(sqlText, i + 1);
      atBoundary = true;
      continue;
    }
    if (ch === '/' && sqlText[i + 1] === '*') {
      const end = sqlText.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      atBoundary = true;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipQuotedToken(sqlText, i);
      atBoundary = true;
      continue;
    }

    if (atBoundary && (ch === 'C' || ch === 'c') && matchesSqlKeywordAt(sqlText, i, 'CREATE')) {
      const hdr = parseCreateTableHeader(sqlText, i);
      if (hdr) {
        const parsed = parseCreateTableColumnsAt(sqlText, hdr.openParenPos);
        const low = hdr.tableName.toLowerCase();
        if (targetKeys.has(low) && parsed.columns) {
          createColsByTable.set(low, parsed.columns);
        }
        i = parsed.nextPos;
        atBoundary = true;
        continue;
      }
    } else if (atBoundary && (ch === 'I' || ch === 'i') && matchesSqlKeywordAt(sqlText, i, 'INSERT')) {
      const hdr = parseInsertStatementHeader(sqlText, i);
      if (hdr) {
        const low = hdr.tableName.toLowerCase();
        const canonicalName = targetKeys.get(low);
        if (canonicalName) {
          const { columns: explicitCols, nextPos } = parseInsertColumnList(sqlText, hdr.afterTablePos);
          const activeCols = explicitCols || createColsByTable.get(low) || getDefaultColumnsForTable(canonicalName);
          i = parseInsertValuesTuples(sqlText, nextPos, activeCols, result.get(canonicalName));
          atBoundary = true;
          continue;
        }
        i = hdr.afterTablePos;
        atBoundary = true;
        continue;
      }
    }

    if (isSqlIdentChar(ch)) {
      while (i < len && isSqlIdentChar(sqlText[i])) i++;
      atBoundary = false;
    } else {
      i++;
      atBoundary = true;
    }
    if (i === prevI) break;
  }

  return result;
}

/**
 * Linear-time state-machine parser for MySQL `CREATE TABLE` + `INSERT INTO` rows.
 * Ignores statements inside strings/comments, handles single-quoted escapes, NULL, numbers, and SQL expressions.
 */
export function parseMySqlTableRows(sqlText, tableName) {
  if (typeof sqlText !== 'string' || !sqlText || !tableName) return [];
  const multi = parseMySqlTablesMulti(sqlText, [tableName]);
  return multi.get(String(tableName)) || [];
}

// ============================================================================
// 3. Safe Zero-Eval PHP Unserializer (Delegates to Hardened WXR Parser)
// ============================================================================

function unserializePhpSafe(raw) {
  return unserializePhpSafeCore(raw, {
    maxDepth: MAX_PHP_UNSERIALIZE_DEPTH,
    maxItems: MAX_PHP_ARRAY_ELEMENTS,
    maxBytes: MAX_PHP_UNSERIALIZE_BYTES,
  });
}

// ============================================================================
// 4. Theme Colors, Language Detection & CF7 Form Parsing
// ============================================================================

function normalizeCssColor(val) {
  if (typeof val !== 'string') return '';
  const s = val.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return '#' + s.toLowerCase();
  if (/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(s)) {
    return s;
  }
  return '';
}

function extractThemeColors(optionsMap, themeModsObj) {
  const genRaw = optionsMap.get('generate_settings');
  const gen = typeof genRaw === 'string' ? unserializePhpSafe(genRaw) : null;
  const mods = themeModsObj || safeObj();

  const pick = (...candidates) => {
    for (const c of candidates) {
      const norm = normalizeCssColor(c);
      if (norm) return norm;
    }
    return '';
  };

  return {
    bg: pick(gen?.background_color, mods.background_color, mods.body_background_color),
    surface: pick(gen?.content_background_color, mods.content_background_color, mods.surface_color),
    text: pick(gen?.text_color, mods.text_color, mods.body_text_color),
    accent: pick(
      gen?.link_color,
      gen?.form_button_background_color,
      mods.accent_color,
      mods.link_color,
      mods.theme_color,
      mods.button_background_color
    ),
    navBg: pick(gen?.navigation_background_color, mods.navigation_background_color, mods.header_background_color),
    navText: pick(gen?.navigation_text_color, mods.navigation_text_color, mods.header_text_color),
  };
}

function normalizeWpLangCode(wpLang = '') {
  const s = String(wpLang || '').trim().toLowerCase();
  if (!s) return 'en';
  const base = s.split(/[_-]/)[0];
  if (['ar', 'en', 'fr', 'es', 'de', 'pt', 'zh', 'ja'].includes(base)) return base;
  return 'en';
}

const LANG_STOPWORDS = {
  fr: new Set(['le', 'la', 'les', 'des', 'une', 'est', 'dans', 'pour', 'avec', 'sur', 'pas', 'plus', 'vous', 'nous', 'cette', 'sont', 'mais', 'tout', 'fait', 'bien', 'recette', 'aux']),
  en: new Set(['the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'have', 'not', 'but', 'you', 'your', 'all', 'can', 'will', 'about', 'more']),
  es: new Set(['los', 'las', 'una', 'para', 'con', 'por', 'como', 'pero', 'más', 'este', 'esta', 'son', 'del', 'que', 'todo', 'bien', 'sobre', 'entre']),
  pt: new Set(['os', 'as', 'uma', 'para', 'com', 'por', 'como', 'mas', 'mais', 'este', 'esta', 'são', 'dos', 'das', 'que', 'tudo', 'bem', 'sobre', 'entre', 'receita']),
  de: new Set(['der', 'die', 'das', 'und', 'für', 'mit', 'auf', 'ist', 'ein', 'eine', 'nicht', 'sich', 'von', 'auch', 'als', 'noch', 'nach', 'über']),
};

function detectContentLanguage(title = '', html = '', fallbackLang = 'en') {
  const text = `${title} ${stripHtmlToText(html)}`.trim();
  if (!text) return fallbackLang;

  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';

  const words = text.toLowerCase().slice(0, 4000).split(/[^a-zàâäéèêëïîôöùûüçñáíóúãõüöß]+/).filter(Boolean);
  if (words.length < 5) return fallbackLang;

  const scores = { fr: 0, en: 0, es: 0, pt: 0, de: 0 };
  for (const w of words) {
    if (LANG_STOPWORDS.fr.has(w)) scores.fr++;
    if (LANG_STOPWORDS.en.has(w)) scores.en++;
    if (LANG_STOPWORDS.es.has(w)) scores.es++;
    if (LANG_STOPWORDS.pt.has(w)) scores.pt++;
    if (LANG_STOPWORDS.de.has(w)) scores.de++;
  }

  let bestLang = fallbackLang;
  let bestScore = 1; // Require at least 2 stopword hits to override fallback
  for (const [lang, score] of Object.entries(scores)) {
    if (score > bestScore) {
      bestScore = score;
      bestLang = lang;
    }
  }
  return bestLang;
}

function detectDominantMonolingualLang(siteTitle, siteTagline, rawPosts, fallbackLang = 'en') {
  const published = (rawPosts || []).filter((p) => String(p.post_status) === 'publish' && String(p.post_type) === 'post');
  const sample = (published.length ? published : rawPosts || []).slice(0, 20);
  if (!sample.length) {
    return detectContentLanguage(siteTitle, siteTagline, fallbackLang);
  }
  const counts = new Map();
  for (const row of sample) {
    const det = detectContentLanguage(
      cleanPlainText(row.post_title || '', 240),
      String(row.post_content || '').slice(0, 2000),
      fallbackLang
    );
    counts.set(det, (counts.get(det) || 0) + 1);
  }
  let topLang = fallbackLang;
  let topCount = 0;
  for (const [lg, cnt] of counts.entries()) {
    if (cnt > topCount) {
      topLang = lg;
      topCount = cnt;
    }
  }
  const ratio = topCount / sample.length;
  // Strict >= 75% majority avoids false flips on bilingual/mixed sites when WPLANG is blank
  if (topLang !== fallbackLang && ratio >= 0.75) {
    return topLang;
  }
  return fallbackLang;
}

function parseWpFormsJson(rawContent, wpId, postTitle, fallbackLang = 'en') {
  const trimmed = String(rawContent || '').trim();
  if (!trimmed.startsWith('{')) return null;
  let cfg = null;
  try {
    cfg = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!cfg || typeof cfg !== 'object') return null;

  const typeMap = {
    name: 'text',
    text: 'text',
    email: 'email',
    textarea: 'textarea',
    phone: 'phone',
    tel: 'phone',
    url: 'url',
    number: 'number',
    'date-time': 'date',
    date: 'date',
    select: 'select',
    checkbox: 'checkbox',
    radio: 'radio',
    hidden: 'hidden',
  };
  const rawFields = cfg.fields && typeof cfg.fields === 'object' ? Object.values(cfg.fields) : [];
  const fields = [];
  for (const f of rawFields.slice(0, 30)) {
    if (!f || typeof f !== 'object') continue;
    const mappedType = typeMap[String(f.type || 'text').toLowerCase()];
    if (!mappedType) continue;
    const label = cleanPlainText(f.label || f.type || `Field ${f.id || fields.length + 1}`, 120);
    const name = slugify(label || `field_${f.id || fields.length + 1}`, 'en').replace(/-/g, '_') || `field_${fields.length + 1}`;
    const options = Array.isArray(f.choices) || (f.choices && typeof f.choices === 'object')
      ? Object.values(f.choices).map((ch) => cleanPlainText(ch?.label || ch?.value || '', 120)).filter(Boolean)
      : [];
    fields.push({
      name,
      label,
      type: mappedType,
      required: f.required === '1' || f.required === 1 || f.required === true,
      placeholder: cleanPlainText(f.placeholder || f.simple_placeholder || '', 160),
      ...(options.length ? { options } : {}),
    });
  }
  if (!fields.length) return null;

  const title = cleanPlainText(cfg.settings?.form_title || postTitle || `Form ${wpId}`, 200);
  const slug = slugify(title || `wpform-${wpId}`, fallbackLang) || `wpform-${wpId}`;
  const submitLabel = cleanPlainText(cfg.settings?.submit_text || '', 80);
  const confObj = cfg.settings?.confirmations && typeof cfg.settings.confirmations === 'object'
    ? Object.values(cfg.settings.confirmations)[0]
    : null;
  const confirmMessage = confObj?.message ? collapsePlainText(stripHtmlToText(confObj.message), 500) : '';
  return {
    wpId,
    source: 'wpforms',
    slug,
    title,
    fields,
    ...(submitLabel ? { submitLabel } : {}),
    ...(confirmMessage ? { confirmMessage } : {}),
  };
}

function parseElementorFormWidget(settings, contextTitle = '', fallbackLang = 'en') {
  if (!settings || typeof settings !== 'object' || !Array.isArray(settings.form_fields)) return null;
  const typeMap = {
    text: 'text',
    email: 'email',
    textarea: 'textarea',
    tel: 'phone',
    url: 'url',
    number: 'number',
    date: 'date',
    select: 'select',
    checkbox: 'checkbox',
    radio: 'radio',
    hidden: 'hidden',
    acceptance: 'checkbox',
  };
  const fields = [];
  for (const f of settings.form_fields.slice(0, 30)) {
    if (!f || typeof f !== 'object') continue;
    const rawType = String(f.field_type || 'text').toLowerCase();
    const mappedType = typeMap[rawType] || 'text';
    const rawId = String(f.custom_id || f._id || `field_${fields.length + 1}`).trim();
    const name = slugify(rawId, 'en').replace(/-/g, '_') || `field_${fields.length + 1}`;
    const placeholder = cleanPlainText(f.placeholder || '', 160);
    const rawLabel = cleanPlainText(f.field_label || '', 120);
    const label = rawLabel || placeholder || humanizeFieldName(name);
    const options = typeof f.field_options === 'string' && f.field_options.trim()
      ? f.field_options.split(/\r?\n/).map((l) => cleanPlainText(l.split('|')[0], 120)).filter(Boolean)
      : [];
    fields.push({
      name,
      label,
      type: mappedType,
      required: f.required === 'true' || f.required === true || f.required === '1',
      placeholder,
      ...(options.length ? { options } : {}),
    });
  }
  if (!fields.length) return null;

  const rawName = cleanPlainText(settings.form_name || '', 120);
  const isGenericName = !rawName || /^new form$/i.test(rawName);
  const hasOnlyEmailOrName = fields.every((f) => f.type === 'email' || f.name === 'name' || f.name === 'nom');
  const title = !isGenericName
    ? rawName
    : hasOnlyEmailOrName
    ? 'Newsletter Subscribe'
    : cleanPlainText(contextTitle || 'Contact Form', 140);
  const slug = slugify(title, fallbackLang) || 'elementor-form';
  const submitLabel = cleanPlainText(settings.button_text || '', 80);
  const signature = fields.map((f) => `${f.type}:${f.required ? 1 : 0}`).sort().join('|') + `::${hasOnlyEmailOrName ? 'sub' : slug}`;
  return {
    source: 'elementor',
    slug,
    title,
    fields,
    signature,
    ...(submitLabel ? { submitLabel } : {}),
  };
}

function extractElementorKitDesign(optionsMap, postmetaByPostId) {
  const kitId = toIntOrNull(optionsMap.get('elementor_active_kit'));
  if (!kitId) return null;
  const kitMeta = postmetaByPostId.get(kitId);
  if (!kitMeta) return null;
  const rawSettings = kitMeta.get('_elementor_page_settings');
  const ks = typeof rawSettings === 'string' && /^a:\d+:\{/.test(rawSettings.trim())
    ? unserializePhpSafe(rawSettings)
    : null;
  if (!ks || typeof ks !== 'object') return null;

  const colors = [];
  const colorById = new Map();
  const collectColors = (list) => {
    const arr = Array.isArray(list) ? list : list && typeof list === 'object' ? Object.values(list) : [];
    for (const item of arr.slice(0, 30)) {
      if (!item || typeof item !== 'object') continue;
      const hex = normalizeCssColor(item.color || '');
      if (!hex) continue;
      const id = String(item._id || '').toLowerCase();
      const title = cleanPlainText(item.title || id || hex, 60);
      colors.push({ id, title, color: hex });
      if (id) colorById.set(id, hex);
    }
  };
  collectColors(ks.system_colors);
  collectColors(ks.custom_colors);

  const typography = [];
  const rawTypo = Array.isArray(ks.system_typography)
    ? ks.system_typography
    : ks.system_typography && typeof ks.system_typography === 'object'
    ? Object.values(ks.system_typography)
    : [];
  for (const t of rawTypo.slice(0, 12)) {
    if (!t || typeof t !== 'object') continue;
    const family = cleanPlainText(t.typography_font_family || '', 80);
    if (!family) continue;
    typography.push({
      id: String(t._id || ''),
      title: cleanPlainText(t.title || t._id || '', 60),
      fontFamily: family,
      fontWeight: cleanPlainText(t.typography_font_weight || '', 16),
    });
  }

  return {
    kitId,
    colors,
    colorById: Object.fromEntries(colorById.entries()),
    typography,
    themeColors: {
      bg: normalizeCssColor(ks.body_background_color || ''),
      surface: '',
      text: colorById.get('text') || colorById.get('primary') || '',
      accent: colorById.get('accent') || '',
      navBg: '',
      navText: '',
    },
  };
}

function isElementorDesktopHidden(settings) {
  if (!settings || typeof settings !== 'object') return false;
  return (
    String(settings.hide_desktop || '').trim().toLowerCase() === 'hidden-desktop' ||
    String(settings._element_hide_desktop || '').trim().toLowerCase() === 'hidden-desktop'
  );
}

function resolveElementorSettingColor(settings, key, kitColorById = {}) {
  if (!settings || typeof settings !== 'object') return '';
  const direct = normalizeCssColor(settings[key] || '');
  if (direct) return direct;
  const gRef = String(settings.__globals__?.[key] || '');
  const m = gRef.match(/globals\/colors\?id=([a-z0-9_-]+)/i);
  if (m) {
    const looked = kitColorById[m[1].toLowerCase()] || '';
    if (looked) return looked;
  }
  return '';
}

const BLUEPRINT_STRUCTURAL_WIDGETS = new Set([
  'theme-site-logo',
  'nav-menu',
  'mega-menu',
  'search',
  'social-icons',
  'theme-post-title',
  'post-info',
  'share-buttons',
  'theme-post-content',
  'post-navigation',
  'theme-archive-title',
  'post-comments',
]);

/**
 * Extracts a compact, read-only visual layout blueprint (desktop-visible sections, backgrounds,
 * columns, headings, images, forms, and resolved post/category query grids) from Elementor `_elementor_data`
 * so decoupled / vibe-coded frontends (Claude Code, Cursor, etc.) can recreate the original layout faithfully.
 */
function extractElementorLayoutBlueprint(
  rawJson,
  {
    kitColorById = {},
    attachmentsById = null,
    postsById = null,
    termsById = null,
    registerElementorForm = null,
    siteHostBare = '',
    contextTitle = '',
    fallbackLang = 'en',
  } = {}
) {
  const trimmed = String(rawJson || '').trim();
  if (!trimmed || (!trimmed.startsWith('[') && !trimmed.startsWith('{'))) return [];
  let root;
  try {
    root = JSON.parse(trimmed);
  } catch {
    return [];
  }
  const topNodes = Array.isArray(root) ? root : [root];
  const sections = [];
  let visited = 0;

  const normalizeHref = (rawUrl) => {
    const safe = safeElementorHref(rawUrl);
    if (!safe) return '';
    if (siteHostBare && /^https?:\/\//i.test(safe)) {
      try {
        const u = new URL(safe);
        if (u.hostname.toLowerCase().replace(/^www\./, '') === siteHostBare) {
          return `${u.pathname || '/'}${u.search || ''}${u.hash || ''}`;
        }
      } catch {}
    }
    return safe;
  };

  const resolveIds = (rawIds, map, getter, maxN = 8) => {
    if (!map) return [];
    const arr = Array.isArray(rawIds) ? rawIds : rawIds && typeof rawIds === 'object' ? Object.values(rawIds) : [];
    const out = [];
    for (const v of arr) {
      const id = toIntOrNull(v);
      if (!id) continue;
      const obj = map.get(id);
      const val = obj ? getter(obj) : '';
      if (val && !out.includes(val)) out.push(val);
      if (out.length >= maxN) break;
    }
    return out;
  };

  for (const sec of topNodes) {
    if (!sec || typeof sec !== 'object' || sections.length >= 16 || visited > 2500) continue;
    visited += 1;
    const s = sec.settings && typeof sec.settings === 'object' ? sec.settings : {};
    if (isElementorDesktopHidden(s)) continue;

    const directChildren = Array.isArray(sec.elements)
      ? sec.elements.filter((ch) => ch && typeof ch === 'object' && !isElementorDesktopHidden(ch.settings))
      : [];
    const isRow =
      String(s.flex_direction || '').toLowerCase() === 'row' ||
      (sec.elType === 'section' && directChildren.filter((c) => c.elType === 'column').length >= 2);
    const colCount = isRow && directChildren.length >= 2 ? directChildren.length : 1;

    const bgKind = String(s.background_background || '').toLowerCase();
    let background = '';
    if (!bgKind || bgKind === 'classic' || bgKind === 'gradient') {
      background = resolveElementorSettingColor(s, 'background_color', kitColorById);
    }
    const boxedWidth = Number(s.boxed_width?.size || 0) || null;

    const items = [];
    const walkWidgets = (els, depth) => {
      if (!Array.isArray(els) || depth > 12 || visited > 2500 || items.length >= 24) return;
      for (const el of els) {
        if (!el || typeof el !== 'object' || visited > 2500 || items.length >= 24) continue;
        visited += 1;
        const ws = el.settings && typeof el.settings === 'object' ? el.settings : {};
        if (isElementorDesktopHidden(ws)) continue;

        if (el.elType === 'widget' && el.widgetType) {
          const wt = String(el.widgetType).toLowerCase();
          if (wt === 'heading') {
            const txt = collapsePlainText(stripHtmlToText(String(ws.title || '').replace(/<br\s*\/?>/gi, ' ')), 160);
            if (txt && txt.toLowerCase() !== 'add your heading text here') {
              const color = resolveElementorSettingColor(ws, 'title_color', kitColorById);
              items.push({ type: 'heading', text: txt, ...(color ? { color } : {}) });
            }
          } else if (wt === 'divider') {
            const txt = collapsePlainText(stripHtmlToText(String(ws.text || '')), 160);
            if (txt && txt.length > 2 && !/^[>,•·\-_/|]+$/.test(txt)) {
              items.push({ type: 'section-heading', text: txt });
            }
          } else if (wt === 'text-editor') {
            const preview = collapsePlainText(stripHtmlToText(String(ws.editor || '')), 140);
            if (preview) items.push({ type: 'text', preview });
          } else if (wt === 'button') {
            const txt = cleanPlainText(ws.text || '', 80);
            const href = normalizeHref(ws.link?.url);
            if (txt) items.push({ type: 'button', text: txt, ...(href ? { href } : {}) });
          } else if (wt === 'image') {
            const imgId = toIntOrNull(ws.image?.id);
            const att = imgId && attachmentsById ? attachmentsById.get(imgId) : null;
            const url = safeElementorHref(ws.image?.url) || safeElementorHref(att?.url);
            const alt = cleanPlainText(ws.image?.alt || att?.alt || '', 100);
            if (url && !url.includes('placeholder.png')) {
              items.push({ type: 'image', url, ...(alt ? { alt } : {}) });
            }
          } else if (wt === 'form' && typeof registerElementorForm === 'function') {
            const parsedForm = parseElementorFormWidget(ws, contextTitle, fallbackLang);
            const formSlug = parsedForm ? registerElementorForm(parsedForm) : '';
            items.push({ type: 'form', ...(formSlug ? { slug: formSlug } : {}) });
          } else if (wt === 'loop-grid' || wt === 'posts' || wt === 'archive-posts') {
            const columns = Number(ws.columns || ws.classic_columns || ws.cards_columns || 0) || null;
            const postsPerPage =
              Number(ws.posts_per_page || ws.classic_posts_per_page || ws.cards_posts_per_page || 0) || null;
            const pagination = cleanPlainText(ws.pagination_type || '', 30);
            const slugs = resolveIds(
              ws.post_query_posts_ids || ws.posts_posts_ids,
              postsById,
              (r) => String(r.post_name || '').trim(),
              8
            );
            const cats = resolveIds(
              ws.post_query_include_term_ids || ws.posts_include_term_ids || ws.posts_category_ids,
              termsById,
              (t) => String(t.slug || '').trim(),
              6
            );
            const orderby = cleanPlainText(ws.post_query_orderby || ws.posts_orderby || '', 30);
            items.push({
              type: wt,
              ...(columns ? { columns } : {}),
              ...(postsPerPage ? { postsPerPage } : {}),
              ...(pagination ? { pagination } : {}),
              ...(slugs.length ? { slugs } : {}),
              ...(cats.length ? { categories: cats } : {}),
              ...(orderby ? { orderby } : {}),
            });
          } else if (BLUEPRINT_STRUCTURAL_WIDGETS.has(wt)) {
            const placeholder = wt === 'search' ? cleanPlainText(ws.search_input_placeholder_text || '', 60) : '';
            items.push({ type: wt, ...(placeholder ? { placeholder } : {}) });
          }
        }
        if (Array.isArray(el.elements) && el.elements.length) {
          walkWidgets(el.elements, depth + 1);
        }
      }
    };
    walkWidgets(sec.elements, 0);

    if (items.length > 0) {
      sections.push({
        layout: isRow ? 'row' : 'column',
        ...(colCount > 1 ? { columns: colCount } : {}),
        ...(background ? { background } : {}),
        ...(boxedWidth ? { boxedWidth } : {}),
        items,
      });
    }
  }

  return sections;
}

function safeElementorHref(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || s.length > 1000 || /[\u0000-\u001f\u007f]/.test(s)) return '';
  if (s.startsWith('#') || (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\'))) return s;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function renderElementorDataToHtml(rawJson, { attachmentsById, registerElementorForm, contextTitle = '', fallbackLang = 'en' } = {}) {
  const trimmed = String(rawJson || '').trim();
  if (!trimmed || (!trimmed.startsWith('[') && !trimmed.startsWith('{'))) return { html: '', widgetTypes: [] };
  let root;
  try {
    root = JSON.parse(trimmed);
  } catch {
    return { html: '', widgetTypes: [] };
  }
  const nodes = Array.isArray(root) ? root : [root];
  const parts = [];
  const widgetTypes = new Set();
  let visited = 0;

  const walk = (list, depth) => {
    if (!Array.isArray(list) || depth > 16 || visited > 2000) return;
    for (const node of list) {
      if (!node || typeof node !== 'object' || visited > 2000) continue;
      visited++;
      if (node.elType === 'widget' && node.widgetType) {
        const wt = String(node.widgetType).toLowerCase();
        widgetTypes.add(wt);
        const s = node.settings && typeof node.settings === 'object' ? node.settings : {};

        if (wt === 'heading') {
          const txt = collapsePlainText(stripHtmlToText(String(s.title || '').replace(/<br\s*\/?>/gi, ' ')), 300);
          if (txt) {
            const tag = /^h[1-6]$/.test(String(s.header_size || '').toLowerCase()) ? String(s.header_size).toLowerCase() : 'h2';
            const href = safeElementorHref(s.link?.url);
            parts.push(href ? `<${tag}><a href="${escapeHtml(href)}">${escapeHtml(txt)}</a></${tag}>` : `<${tag}>${escapeHtml(txt)}</${tag}>`);
          }
        } else if (wt === 'text-editor') {
          if (s.editor) parts.push(String(s.editor));
        } else if (wt === 'html') {
          if (s.html) parts.push(String(s.html));
        } else if (wt === 'image') {
          const imgId = toIntOrNull(s.image?.id);
          const att = imgId && attachmentsById ? attachmentsById.get(imgId) : null;
          const imgUrl = safeElementorHref(s.image?.url) || safeElementorHref(att?.url);
          const alt = cleanPlainText(s.image?.alt || att?.alt || s.caption || '', 240);
          if (imgUrl && !imgUrl.includes('placeholder.png')) {
            parts.push(`<figure><img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(alt)}" loading="lazy" /></figure>`);
          }
        } else if (wt === 'image-box' || wt === 'icon-box') {
          const t = collapsePlainText(stripHtmlToText(String(s.title_text || '').replace(/<br\s*\/?>/gi, ' ')), 240);
          const d = collapsePlainText(stripHtmlToText(String(s.description_text || '').replace(/<br\s*\/?>/gi, ' ')), 800);
          const imgId = wt === 'image-box' ? toIntOrNull(s.image?.id) : null;
          const att = imgId && attachmentsById ? attachmentsById.get(imgId) : null;
          const imgUrl = wt === 'image-box' ? (safeElementorHref(s.image?.url) || safeElementorHref(att?.url)) : '';
          const boxParts = [];
          if (imgUrl && !imgUrl.includes('placeholder.png')) boxParts.push(`<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(t)}" loading="lazy" />`);
          if (t) boxParts.push(`<h3>${escapeHtml(t)}</h3>`);
          if (d) boxParts.push(`<p>${escapeHtml(d)}</p>`);
          if (boxParts.length) parts.push(boxParts.join('\n'));
        } else if (wt === 'accordion' || wt === 'toggle' || wt === 'tabs') {
          const tabs = Array.isArray(s.tabs) ? s.tabs : [];
          for (const tab of tabs.slice(0, 30)) {
            const q = cleanPlainText(tab?.tab_title || '', 300);
            const a = String(tab?.tab_content || '').trim();
            if (q && a) {
              parts.push(`<details><summary>${escapeHtml(q)}</summary>${a}</details>`);
            }
          }
        } else if (wt === 'icon-list') {
          const items = Array.isArray(s.icon_list) ? s.icon_list : [];
          const lis = items.slice(0, 40).map((it) => {
            const txt = cleanPlainText(it?.text || '', 240);
            if (!txt) return '';
            const href = safeElementorHref(it?.link?.url);
            return href ? `<li><a href="${escapeHtml(href)}">${escapeHtml(txt)}</a></li>` : `<li>${escapeHtml(txt)}</li>`;
          }).filter(Boolean);
          if (lis.length) parts.push(`<ul>${lis.join('')}</ul>`);
        } else if (wt === 'button') {
          const txt = cleanPlainText(s.text || '', 120);
          const href = safeElementorHref(s.link?.url);
          if (txt && href) parts.push(`<p><a href="${escapeHtml(href)}">${escapeHtml(txt)}</a></p>`);
        } else if (wt === 'shortcode') {
          if (typeof s.shortcode === 'string' && s.shortcode.trim()) parts.push(s.shortcode.trim());
        } else if (wt === 'form' && typeof registerElementorForm === 'function') {
          const parsedForm = parseElementorFormWidget(s, contextTitle, fallbackLang);
          if (parsedForm) {
            const formSlug = registerElementorForm(parsedForm);
            if (formSlug) parts.push(`[vyplo-form slug="${escapeHtml(formSlug)}"]`);
          }
        }
      }
      if (Array.isArray(node.elements)) walk(node.elements, depth + 1);
    }
  };

  walk(nodes, 0);
  return { html: parts.join('\n').trim(), widgetTypes: [...widgetTypes] };
}

function humanizeFieldName(name = '') {
  return String(name || '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function parseCf7Fields(formSource = '') {
  const fields = [];
  const tagRe = /\[(text|email|tel|url|number|date|textarea|select|checkbox|radio)(\*?)\s+([^\]]+)\]/gi;
  let m;
  while ((m = tagRe.exec(formSource)) !== null) {
    const rawType = m[1].toLowerCase();
    const required = m[2] === '*';
    const body = m[3].trim();

    // First token is field name
    const nameMatch = body.match(/^([a-zA-Z0-9_-]+)/);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const rest = body.slice(name.length);

    let placeholder = '';
    const phMatch = rest.match(/placeholder\s+"([^"]*)"/i);
    if (phMatch) {
      placeholder = phMatch[1];
    }

    const typeMap = {
      text: 'text',
      email: 'email',
      tel: 'tel',
      url: 'url',
      number: 'number',
      date: 'date',
      textarea: 'textarea',
      select: 'select',
      checkbox: 'checkbox',
      radio: 'radio',
    };

    fields.push({
      name,
      label: humanizeFieldName(name),
      type: typeMap[rawType] || 'text',
      required,
      placeholder,
    });
  }
  return fields;
}

// ============================================================================
// 5. WP Tasty Recipe Card Renderer & Recipe Schema Helper
// ============================================================================

const RECIPE_CARD_LABELS = Object.freeze({
  en: { by: 'By', prep: 'Prep', cook: 'Cook', total: 'Total', yield: 'Servings', ingredients: 'Ingredients', instructions: 'Instructions', notes: 'Notes' },
  fr: { by: 'Par', prep: 'Préparation', cook: 'Cuisson', total: 'Total', yield: 'Portions', ingredients: 'Ingrédients', instructions: 'Préparation', notes: 'Notes' },
  ar: { by: 'بقلم', prep: 'التحضير', cook: 'الطهي', total: 'الإجمالي', yield: 'الحصص', ingredients: 'المكونات', instructions: 'طريقة التحضير', notes: 'ملاحظات' },
  es: { by: 'Por', prep: 'Prep', cook: 'Cocción', total: 'Total', yield: 'Porciones', ingredients: 'Ingredientes', instructions: 'Instrucciones', notes: 'Notas' },
  pt: { by: 'Por', prep: 'Preparo', cook: 'Cozimento', total: 'Total', yield: 'Porções', ingredients: 'Ingredientes', instructions: 'Modo de preparo', notes: 'Notas' },
  de: { by: 'Von', prep: 'Vorbereitung', cook: 'Kochzeit', total: 'Gesamt', yield: 'Portionen', ingredients: 'Zutaten', instructions: 'Zubereitung', notes: 'Hinweise' },
  zh: { by: '作者', prep: '准备', cook: '烹饪', total: '总计', yield: '份量', ingredients: '食材', instructions: '步骤', notes: '备注' },
  ja: { by: '作成', prep: '下準備', cook: '調理', total: '合計', yield: '分量', ingredients: '材料', instructions: '作り方', notes: 'メモ' },
});

/**
 * Renders a clean, accessible, theme-inheriting recipe card HTML block.
 */
export function renderRecipeCardHtml(recipe, imageUrl = '', lang = 'en') {
  if (!recipe || typeof recipe !== 'object') return '';
  const lbl = RECIPE_CARD_LABELS[lang] || RECIPE_CARD_LABELS.en;

  const title = escapeHtml(cleanPlainText(recipe.title || 'Recipe', 200));
  const author = escapeHtml(cleanPlainText(recipe.authorName || '', 120));
  const cuisine = escapeHtml(cleanPlainText(recipe.cuisine || '', 80));
  const diet = escapeHtml(cleanPlainText(recipe.diet || '', 80));
  const category = escapeHtml(cleanPlainText(recipe.category || '', 80));
  const method = escapeHtml(cleanPlainText(recipe.method || '', 80));

  const prepTime = escapeHtml(cleanPlainText(recipe.prepTime || '', 60));
  const cookTime = escapeHtml(cleanPlainText(recipe.cookTime || '', 60));
  const totalTime = escapeHtml(cleanPlainText(recipe.totalTime || '', 60));
  const yieldText = escapeHtml(cleanPlainText(recipe.yieldText || '', 80));

  const descriptionHtml = recipe.description ? sanitizeHtml(recipe.description) : '';
  const ingredientsHtml = recipe.ingredientsHtml ? sanitizeHtml(recipe.ingredientsHtml) : '';
  const instructionsHtml = recipe.instructionsHtml ? sanitizeHtml(recipe.instructionsHtml) : '';
  const notesHtml = recipe.notesHtml ? sanitizeHtml(recipe.notesHtml) : '';

  const badges = [
    author ? `<span class="vyplo-recipe-badge">${escapeHtml(lbl.by)} ${author}</span>` : '',
    category ? `<span class="vyplo-recipe-badge">${category}</span>` : '',
    cuisine ? `<span class="vyplo-recipe-badge">${cuisine}</span>` : '',
    method ? `<span class="vyplo-recipe-badge">${method}</span>` : '',
    diet ? `<span class="vyplo-recipe-badge">${diet}</span>` : '',
  ].filter(Boolean).join('');

  const metaItems = [
    prepTime ? `<div class="vyplo-recipe-meta-item"><strong class="vyplo-recipe-meta-label">${escapeHtml(lbl.prep)}:</strong> <span class="vyplo-recipe-meta-value">${prepTime}</span></div>` : '',
    cookTime ? `<div class="vyplo-recipe-meta-item"><strong class="vyplo-recipe-meta-label">${escapeHtml(lbl.cook)}:</strong> <span class="vyplo-recipe-meta-value">${cookTime}</span></div>` : '',
    totalTime ? `<div class="vyplo-recipe-meta-item"><strong class="vyplo-recipe-meta-label">${escapeHtml(lbl.total)}:</strong> <span class="vyplo-recipe-meta-value">${totalTime}</span></div>` : '',
    yieldText ? `<div class="vyplo-recipe-meta-item"><strong class="vyplo-recipe-meta-label">${escapeHtml(lbl.yield)}:</strong> <span class="vyplo-recipe-meta-value">${yieldText}</span></div>` : '',
  ].filter(Boolean).join('');

  const imgHtml = imageUrl
    ? `<div class="vyplo-recipe-media"><img src="${escapeHtml(imageUrl)}" alt="${title}" loading="lazy" /></div>`
    : '';

  const ridAttr = recipe.id ? ` data-wp-recipe-id="${escapeHtml(String(recipe.id))}"` : '';
  return [
    `<div class="vyplo-recipe-card"${ridAttr}>`,
    `<div class="vyplo-recipe-head">`,
    `<div class="vyplo-recipe-heading">`,
    `<h2 class="vyplo-recipe-title">${title}</h2>`,
    badges ? `<div class="vyplo-recipe-badges">${badges}</div>` : '',
    descriptionHtml ? `<div class="vyplo-recipe-description">${descriptionHtml}</div>` : '',
    `</div>`,
    imgHtml,
    `</div>`,
    metaItems ? `<div class="vyplo-recipe-meta">${metaItems}</div>` : '',
    (ingredientsHtml || instructionsHtml)
      ? `<div class="vyplo-recipe-grid">${ingredientsHtml ? `<div class="vyplo-recipe-section vyplo-recipe-ingredients"><h3>${escapeHtml(lbl.ingredients)}</h3>${ingredientsHtml}</div>` : ''}${instructionsHtml ? `<div class="vyplo-recipe-section vyplo-recipe-instructions"><h3>${escapeHtml(lbl.instructions)}</h3>${instructionsHtml}</div>` : ''}</div>`
      : '',
    notesHtml
      ? `<div class="vyplo-recipe-section vyplo-recipe-notes"><h3>${escapeHtml(lbl.notes)}</h3>${notesHtml}</div>`
      : '',
    `</div>`,
  ].filter(Boolean).join('\n');
}

function htmlListToLines(html = '') {
  if (!html) return '';
  const segments = String(html)
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(?:li|p|div|h[1-6]|tr)>/gi, '\n')
    .split(/\r?\n/);
  return segments
    .map((seg) => collapsePlainText(stripHtmlToText(seg), 600))
    .filter(Boolean)
    .join('\n');
}

function buildRecipeSchemaJson(recipe, { authorName = '', categoryName = '', keywords = '', extraSchemas = [] } = {}) {
  if (!recipe) return '';
  const payload = normalizeSchemaPayload('Recipe', {
    prep_time: toIso8601Duration(cleanPlainText(recipe.prepTime || '', 40)),
    cook_time: toIso8601Duration(cleanPlainText(recipe.cookTime || '', 40)),
    total_time: toIso8601Duration(cleanPlainText(recipe.totalTime || '', 40)),
    recipe_yield: cleanPlainText(recipe.yieldText || '', 80),
    author_name: cleanPlainText(recipe.authorName || authorName || '', 120),
    recipe_category: cleanPlainText(recipe.category || categoryName || '', 120),
    recipe_cuisine: cleanPlainText(recipe.cuisine || '', 80),
    keywords: cleanPlainText(recipe.keywords || keywords || '', 300),
    ingredients_text: htmlListToLines(recipe.ingredientsHtml),
    steps_text: htmlListToLines(recipe.instructionsHtml),
    ...(recipe.nutrition && Object.keys(recipe.nutrition).length ? { nutrition: recipe.nutrition } : {}),
    ...(Array.isArray(extraSchemas) && extraSchemas.length ? { extra_schemas: extraSchemas } : {}),
  });
  return payload.schema_data_json;
}

function wprmGroupsToListHtml(rawPhp, mode = 'ingredients') {
  if (!rawPhp) return '';
  const parsed = typeof rawPhp === 'string' && /^a:\d+:\{/.test(rawPhp.trim())
    ? unserializePhpSafe(rawPhp)
    : null;
  const groups = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
    ? Object.values(parsed)
    : [];
  if (!groups.length) return '';
  const parts = [];
  for (const grp of groups.slice(0, 20)) {
    if (!grp || typeof grp !== 'object') continue;
    const grpName = cleanPlainText(grp.name || '', 160);
    if (grpName) parts.push(`<h4>${escapeHtml(grpName)}</h4>`);
    const rawItems = mode === 'ingredients' ? grp.ingredients : grp.instructions;
    const items = Array.isArray(rawItems)
      ? rawItems
      : rawItems && typeof rawItems === 'object'
      ? Object.values(rawItems)
      : [];
    const liList = [];
    for (const item of items.slice(0, 60)) {
      if (!item || typeof item !== 'object') continue;
      if (mode === 'ingredients') {
        const line = [item.amount, item.unit, item.name, item.notes]
          .map((x) => cleanPlainText(x || '', 120))
          .filter(Boolean)
          .join(' ');
        if (line) liList.push(`<li>${escapeHtml(line)}</li>`);
      } else {
        const text = cleanPlainText(item.text || item.name || '', 800);
        if (text) liList.push(`<li>${escapeHtml(text)}</li>`);
      }
    }
    if (liList.length) {
      const tag = mode === 'ingredients' ? 'ul' : 'ol';
      parts.push(`<${tag}>${liList.join('')}</${tag}>`);
    }
  }
  return parts.join('\n');
}

function formatWprmMinutes(raw) {
  const n = Number(String(raw || '').trim());
  if (!Number.isFinite(n) || n <= 0) return cleanPlainText(raw || '', 60);
  return `${Math.round(n)} minutes`;
}

// ============================================================================
// 6. SEO Meta & Content Transformation Helpers
// ============================================================================

function parseRobotsFlags(meta) {
  let index = true;
  let follow = true;
  let noarchive = false;
  let nosnippet = false;
  let noimageindex = false;

  const rmRaw = meta.get('rank_math_robots');
  if (rmRaw) {
    let tokens = [];
    if (typeof rmRaw === 'string' && /^a:\d+:\{/.test(rmRaw.trim())) {
      const parsed = unserializePhpSafe(rmRaw);
      if (Array.isArray(parsed)) tokens = parsed.map((v) => String(v).toLowerCase());
      else if (parsed && typeof parsed === 'object') tokens = Object.values(parsed).map((v) => String(v).toLowerCase());
    } else {
      tokens = String(rmRaw).toLowerCase().split(/[\s,;]+/);
    }
    if (tokens.includes('noindex')) index = false;
    if (tokens.includes('nofollow')) follow = false;
    if (tokens.includes('noarchive')) noarchive = true;
    if (tokens.includes('nosnippet')) nosnippet = true;
    if (tokens.includes('noimageindex')) noimageindex = true;
  }

  if (String(meta.get('_yoast_wpseo_meta-robots-noindex') || '').trim() === '1') index = false;
  if (String(meta.get('_yoast_wpseo_meta-robots-nofollow') || '').trim() === '1') follow = false;

  const yoastAdv = String(meta.get('_yoast_wpseo_meta-robots-adv') || '').toLowerCase();
  if (yoastAdv.includes('noindex')) index = false;
  if (yoastAdv.includes('nofollow')) follow = false;
  if (yoastAdv.includes('noarchive')) noarchive = true;
  if (yoastAdv.includes('nosnippet')) nosnippet = true;
  if (yoastAdv.includes('noimageindex')) noimageindex = true;

  return {
    robotsIndex: index,
    robotsFollow: follow,
    ...(noarchive ? { robotsNoarchive: true } : {}),
    ...(nosnippet ? { robotsNosnippet: true } : {}),
    ...(noimageindex ? { robotsNoimageindex: true } : {}),
  };
}

const STRUCTURAL_SCHEMA_TYPES_LOWER = new Set(['organization', 'website', 'webpage', 'breadcrumblist']);

function getNodeTypeKey(node) {
  if (!node || typeof node !== 'object') return '';
  const t = node['@type'];
  if (typeof t === 'string') return t.trim().toLowerCase();
  if (Array.isArray(t) && t.length) return String(t[0] || '').trim().toLowerCase();
  return '';
}

function extractAllCustomSchemasFromMeta(meta, cleanCtx = {}) {
  const results = [];
  for (const [key, rawVal] of meta.entries()) {
    if (!key.startsWith('rank_math_schema_') || !rawVal) continue;
    const trimmed = String(rawVal).trim();
    let obj = null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        obj = JSON.parse(trimmed);
      } catch {
        obj = null;
      }
    } else if (/^a:\d+:\{/.test(trimmed)) {
      obj = unserializePhpSafe(trimmed);
    }
    if (!obj || typeof obj !== 'object') continue;
    const fallbackType = key.replace('rank_math_schema_', '').trim();
    const candidates = Array.isArray(obj) ? obj : Array.isArray(obj['@graph']) ? obj['@graph'] : [obj];
    for (const cand of candidates) {
      if (!cand || typeof cand !== 'object' || Array.isArray(cand)) continue;
      const withType = cand['@type'] ? cand : { '@type': fallbackType, ...cand };
      const cleaned = cleanImportedSchemaNode(withType, cleanCtx, 0);
      if (cleaned && cleaned['@type']) {
        results.push(cleaned);
      }
    }
  }
  return results;
}

function combinePostSchemas({ embeddedRecipe, collectedNodes, authorName = '', categoryName = '', keywords = '', postType = 'post' }) {
  const deduped = [];
  const seenTypes = new Set();
  for (const node of collectedNodes || []) {
    const tk = getNodeTypeKey(node);
    if (!tk || STRUCTURAL_SCHEMA_TYPES_LOWER.has(tk)) continue;
    if (seenTypes.has(tk)) continue;
    seenTypes.add(tk);
    deduped.push(node);
  }

  if (embeddedRecipe) {
    const extras = deduped.filter((n) => {
      const tk = getNodeTypeKey(n);
      return tk !== 'recipe' && tk !== 'article' && tk !== 'blogposting';
    });
    return {
      schemaType: 'Recipe',
      schemaDataJson: buildRecipeSchemaJson(embeddedRecipe, {
        authorName,
        categoryName,
        keywords,
        extraSchemas: extras,
      }),
    };
  }

  if (deduped.length > 0) {
    const primary = deduped[0];
    const extras = deduped.slice(1);
    const withCtx = primary['@context'] ? primary : { '@context': 'https://schema.org', ...primary };
    const norm = normalizeSchemaPayload('Custom', {
      custom_json: withCtx,
      ...(extras.length ? { extra_schemas: extras } : {}),
    });
    if (norm?.schema_data?.custom_json) {
      return {
        schemaType: 'Custom',
        schemaDataJson: norm.schema_data_json,
      };
    }
  }

  if (authorName) {
    const baseType = postType === 'page' ? 'Article' : 'BlogPosting';
    const norm = normalizeSchemaPayload(baseType, {
      author_name: authorName,
      ...(categoryName ? { article_section: categoryName } : {}),
    });
    return {
      schemaType: norm.schema_type,
      schemaDataJson: norm.schema_data_json,
    };
  }

  return null;
}

/**
 * Strict O(n) bracket shortcode replacer for `[tag ... id="N" ...]` (immune to cubic ReDoS).
 */
function replaceShortcodeWithIdLinear(input, tagNames, replacer) {
  if (!input || typeof input !== 'string' || !input.includes('[')) return input;
  const lower = input.toLowerCase();
  const tags = tagNames.map((t) => t.toLowerCase());
  const len = input.length;
  let out = '';
  let cursor = 0;
  let pos = 0;

  while (pos < len) {
    const open = input.indexOf('[', pos);
    if (open === -1) break;

    let matchedTag = '';
    for (const t of tags) {
      if (lower.startsWith(t, open + 1)) {
        const nextCh = input[open + 1 + t.length];
        if (nextCh === undefined || nextCh === ']' || /\s/.test(nextCh)) {
          matchedTag = t;
          break;
        }
      }
    }
    if (!matchedTag) {
      pos = open + 1;
      continue;
    }

    let j = open + 1 + matchedTag.length;
    let quote = '';
    let close = -1;
    let nestedOpen = -1;
    while (j < len) {
      const ch = input[j];
      if (quote) {
        if (ch === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (ch === quote) quote = '';
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ']') {
          close = j;
          break;
        } else if (ch === '[') {
          nestedOpen = j;
          break;
        }
      }
      j++;
    }

    if (close === -1) {
      if (nestedOpen !== -1) {
        pos = nestedOpen;
        continue;
      }
      // No closing ']' anywhere left in input
      break;
    }

    const inner = input.slice(open + 1 + matchedTag.length, close);
    const idMatch = inner.match(/(?:^|\s)id\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))(?=\s|\/|$)/i);
    if (!idMatch) {
      pos = close + 1;
      continue;
    }
    const idStr = idMatch[1] || idMatch[2] || idMatch[3];
    out += input.slice(cursor, open) + String(replacer(idStr) || '');
    cursor = close + 1;
    pos = close + 1;
  }

  return cursor === 0 ? input : out + input.slice(cursor);
}

/**
 * Strict O(n) Gutenberg comment stripper for `<!-- wp:... -->` and `<!-- /wp:... -->`.
 */
function stripGutenbergCommentsLinear(input) {
  if (!input || typeof input !== 'string' || !input.includes('<!--')) return input;
  const len = input.length;
  let out = '';
  let cursor = 0;
  let pos = 0;

  while (pos < len) {
    const start = input.indexOf('<!--', pos);
    if (start === -1) break;
    let k = start + 4;
    while (k < len && (input[k] === ' ' || input[k] === '\t' || input[k] === '\r' || input[k] === '\n')) k++;
    if (input[k] === '/') k++;
    if (input.startsWith('wp:', k)) {
      const end = input.indexOf('-->', k + 3);
      if (end === -1) break;
      let tail = end + 3;
      while (tail < len && (input[tail] === ' ' || input[tail] === '\t' || input[tail] === '\r' || input[tail] === '\n')) tail++;
      out += input.slice(cursor, start);
      cursor = tail;
      pos = tail;
      continue;
    }
    pos = start + 4;
  }

  return cursor === 0 ? input : out + input.slice(cursor);
}

function transformPostContent(rawHtml, recipesMap, attachmentsById, formsById, lang = 'en') {
  let html = String(rawHtml || '');
  let embeddedRecipe = null;
  const embeddedRecipeIds = [];

  // 0. Extract Gutenberg FAQ/HowTo blocks & inline JSON-LD scripts BEFORE comment/tag stripping
  const gutenbergSchemas = extractGutenbergSchemaBlocks(html);
  const inlineLdRes = extractAllJsonLdFromHtml(html);
  html = inlineLdRes.strippedHtml;

  const expandRecipe = (idStr) => {
    const id = Number(idStr);
    const recipe = recipesMap.get(id);
    if (!recipe) return '';
    if (!embeddedRecipe) embeddedRecipe = recipe;
    if (!embeddedRecipeIds.includes(id)) embeddedRecipeIds.push(id);
    const imgAtt = recipe.thumbnailId ? attachmentsById.get(recipe.thumbnailId) : null;
    return renderRecipeCardHtml(recipe, imgAtt?.url || '', lang);
  };

  // Linear-time Gutenberg block replacer supporting nested JSON attributes (e.g. WPForms copyPasteJsonValue)
  // and both self-closing (/-->) and paired (<!-- /wp:name -->) blocks with zero backtracking.
  const replaceGutenbergBlock = (input, blockNames, replacer) => {
    const escaped = blockNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const openRe = new RegExp(`<!--\\s*wp:(${escaped})\\s+`, 'gi');
    let out = '';
    let cursor = 0;
    let lowerInput = null;
    let m;
    while ((m = openRe.exec(input)) !== null) {
      if (m.index < cursor) continue;
      const closeIdx = input.indexOf('-->', openRe.lastIndex);
      if (closeIdx === -1) break;
      const blockName = m[1];
      const rawInside = input.slice(openRe.lastIndex, closeIdx).trim();
      const isSelfClosing = rawInside.endsWith('/');
      const jsonCandidate = (isSelfClosing ? rawInside.slice(0, -1) : rawInside).trim();
      let endIdx = closeIdx + 3;
      if (!isSelfClosing) {
        if (lowerInput === null) lowerInput = input.toLowerCase();
        const closeTagNeedle = `/wp:${blockName.toLowerCase()}`;
        let searchPos = endIdx;
        while (searchPos < input.length) {
          const cStart = lowerInput.indexOf('<!--', searchPos);
          if (cStart === -1) break;
          const cEnd = input.indexOf('-->', cStart + 4);
          if (cEnd === -1) break;
          const inner = lowerInput.slice(cStart + 4, cEnd).trim();
          if (inner === closeTagNeedle) {
            endIdx = cEnd + 3;
            break;
          }
          searchPos = cEnd + 3;
        }
      }
      let cfg = null;
      if (jsonCandidate.startsWith('{') && jsonCandidate.endsWith('}')) {
        try {
          cfg = JSON.parse(jsonCandidate);
        } catch {
          const idMatch = jsonCandidate.match(/"(?:formId|id)"\s*:\s*"?(\d+)"?/);
          if (idMatch) cfg = { id: idMatch[1], formId: idMatch[1] };
        }
      }
      out += input.slice(cursor, m.index) + String(replacer(cfg) || '');
      cursor = endIdx;
      openRe.lastIndex = endIdx;
    }
    return cursor === 0 ? input : out + input.slice(cursor);
  };

  // 1. Expand Gutenberg wp-tasty/tasty-recipe & wp-recipe-maker/recipe blocks (self-closing or paired)
  html = replaceGutenbergBlock(html, ['wp-tasty/tasty-recipe', 'wp-recipe-maker/recipe'], (cfg) =>
    cfg && cfg.id ? expandRecipe(cfg.id) : ''
  );

  // 2. Expand [tasty-recipe id="N"] & [wprm-recipe id="N"] shortcodes (strict O(n) linear)
  html = replaceShortcodeWithIdLinear(html, ['tasty-recipe', 'wprm-recipe'], (idStr) => expandRecipe(idStr));

  // 3. Rewrite Contact Form 7 & WPForms blocks/shortcodes to [vyplo-form slug="..."]
  const rewriteFormRef = (idStr) => {
    const form = formsById.get(Number(idStr));
    if (!form) return '';
    return `[vyplo-form slug="${escapeHtml(form.slug)}"]`;
  };

  html = replaceGutenbergBlock(html, ['contact-form-7/contact-form-selector'], (cfg) =>
    cfg && cfg.id ? rewriteFormRef(cfg.id) : ''
  );
  html = replaceShortcodeWithIdLinear(html, ['contact-form-7'], (idStr) => rewriteFormRef(idStr));
  html = replaceGutenbergBlock(html, ['wpforms/form-selector'], (cfg) =>
    cfg && (cfg.formId || cfg.id) ? rewriteFormRef(cfg.formId || cfg.id) : ''
  );
  html = replaceShortcodeWithIdLinear(html, ['wpforms'], (idStr) => rewriteFormRef(idStr));

  // 4. Strip remaining Gutenberg block comment markers (strict O(n) linear)
  html = stripGutenbergCommentsLinear(html);

  return {
    contentHtml: html.trim(),
    embeddedRecipe,
    embeddedRecipeIds,
    embeddedSchemas: [...inlineLdRes.nodes, ...gutenbergSchemas],
  };
}

// ============================================================================
// 7. Main Backup Extractor: parseWordPressSqlBackup(sqlText)
// ============================================================================

export function parseWordPressSqlBackup(sqlText, { maxBytes = MAX_WP_SQL_PARSE_BYTES } = {}) {
  if (typeof sqlText !== 'string') throw new Error('Invalid WordPress SQL input');
  if (sqlText.length > maxBytes) {
    throw new Error(`WordPress SQL dump exceeds maximum parse size (${maxBytes} chars)`);
  }
  const prefix = detectWpTablePrefix(sqlText);

  const tablesMap = parseMySqlTablesMulti(sqlText, [
    `${prefix}options`,
    `${prefix}users`,
    `${prefix}posts`,
    `${prefix}postmeta`,
    `${prefix}terms`,
    `${prefix}term_taxonomy`,
    `${prefix}term_relationships`,
    `${prefix}comments`,
    `${prefix}rank_math_redirections`,
    `${prefix}icl_translations`,
  ]);
  const optionsRows = tablesMap.get(`${prefix}options`) || [];
  const usersRows = tablesMap.get(`${prefix}users`) || [];
  const postsRows = tablesMap.get(`${prefix}posts`) || [];
  const postmetaRows = tablesMap.get(`${prefix}postmeta`) || [];
  const termsRows = tablesMap.get(`${prefix}terms`) || [];
  const taxRows = tablesMap.get(`${prefix}term_taxonomy`) || [];
  const relRows = tablesMap.get(`${prefix}term_relationships`) || [];
  const commentsRows = tablesMap.get(`${prefix}comments`) || [];
  const redirectsRows = tablesMap.get(`${prefix}rank_math_redirections`) || [];
  const iclTransRows = tablesMap.get(`${prefix}icl_translations`) || [];

  const usersById = new Map();
  for (const u of usersRows) {
    const uid = Number(u.ID);
    if (!Number.isFinite(uid)) continue;
    const name = cleanPlainText(u.display_name || u.user_nicename || u.user_login || '', 120);
    if (name) usersById.set(uid, name);
  }

  // --- Options ---
  const optionsMap = new Map();
  let themeModsObj = null;
  let themeModsName = '';
  for (const row of optionsRows) {
    const name = String(row.option_name || '');
    const val = row.option_value;
    if (!name) continue;
    optionsMap.set(name, val);
    if (name.startsWith('theme_mods_') && typeof val === 'string') {
      const parsed = unserializePhpSafe(val);
      if (parsed && typeof parsed === 'object') {
        // Prefer the active stylesheet's theme_mods if available, otherwise keep last non-empty
        if (!themeModsObj || name === `theme_mods_${optionsMap.get('stylesheet') || ''}`) {
          themeModsObj = parsed;
          themeModsName = name;
        }
      }
    }
  }
  const activeStylesheet = String(optionsMap.get('stylesheet') || '');
  if (activeStylesheet && optionsMap.has(`theme_mods_${activeStylesheet}`) && themeModsName !== `theme_mods_${activeStylesheet}`) {
    const parsed = unserializePhpSafe(String(optionsMap.get(`theme_mods_${activeStylesheet}`) || ''));
    if (parsed && typeof parsed === 'object') themeModsObj = parsed;
  }

  const genSettingsRaw = optionsMap.get('generate_settings');
  const genSettings = typeof genSettingsRaw === 'string' ? unserializePhpSafe(genSettingsRaw) : null;

  const rawWpLangOpt = String(optionsMap.get('WPLANG') ?? '').trim();
  const wpLang = rawWpLangOpt || 'en_US';
  let fallbackLang = normalizeWpLangCode(wpLang);

  // Detect genuine WordPress multilingual plugins (WPML, Polylang, TranslatePress)
  const activePluginsRaw = optionsMap.get('active_plugins');
  const activePluginsParsed = typeof activePluginsRaw === 'string' ? unserializePhpSafe(activePluginsRaw) : null;
  const activePluginsList = Array.isArray(activePluginsParsed)
    ? activePluginsParsed.map((x) => String(x || '').toLowerCase())
    : [];
  const hasWpml =
    optionsMap.has('icl_sitepress_settings') ||
    iclTransRows.length > 0 ||
    activePluginsList.some((p) => p.includes('sitepress-multilingual-cms') || p.includes('wpml'));
  const hasPolylangOption =
    optionsMap.has('polylang') ||
    activePluginsList.some((p) => p.includes('polylang'));
  const hasTranslatePress =
    optionsMap.has('trp_settings') ||
    activePluginsList.some((p) => p.includes('translatepress'));

  const wpmlLangByPostId = new Map();
  if (iclTransRows.length > 0) {
    for (const r of iclTransRows) {
      const elType = String(r.element_type || '');
      const elId = Number(r.element_id);
      const lc = String(r.language_code || '').trim();
      if (elType.startsWith('post_') && Number.isFinite(elId) && lc) {
        wpmlLangByPostId.set(elId, normalizeWpLangCode(lc));
      }
    }
  }

  const rawCopyright =
    themeModsObj?.generate_copyright ||
    genSettings?.copyright ||
    themeModsObj?.copyright ||
    themeModsObj?.footer_copyright ||
    themeModsObj?.copyright_text ||
    themeModsObj?.site_copyright ||
    optionsMap.get('footer_copyright') ||
    '';

  const site = {
    title: cleanPlainText(optionsMap.get('blogname') || '', 200),
    tagline: cleanPlainText(optionsMap.get('blogdescription') || '', 300),
    siteUrl: String(optionsMap.get('siteurl') || optionsMap.get('home') || '').trim(),
    wpLang,
    defaultLang: fallbackLang,
    isMultilingual: false,
    multilingualPlugin: null,
    permalinkStructure: String(optionsMap.get('permalink_structure') || '').trim(),
    showOnFront: String(optionsMap.get('show_on_front') || 'posts').trim(),
    customLogoId: toIntOrNull(themeModsObj?.custom_logo) || toIntOrNull(optionsMap.get('site_logo')),
    siteIconId: toIntOrNull(optionsMap.get('site_icon')),
    copyright: formatWpCopyright(rawCopyright),
    themeColors: extractThemeColors(optionsMap, themeModsObj),
  };

  // --- Postmeta indexed by post_id ---
  const postmetaByPostId = new Map();
  for (const row of postmetaRows) {
    const pid = Number(row.post_id);
    if (!Number.isFinite(pid)) continue;
    let map = postmetaByPostId.get(pid);
    if (!map) {
      map = new Map();
      postmetaByPostId.set(pid, map);
    }
    const key = String(row.meta_key || '');
    if (key) {
      map.set(key, row.meta_value ?? '');
    }
  }

  // --- Terms & Taxonomy ---
  const termsById = new Map();
  for (const row of termsRows) {
    const tid = Number(row.term_id);
    if (Number.isFinite(tid)) {
      const decodedName = cleanPlainText(row.name || '', 200);
      termsById.set(tid, {
        termId: tid,
        name: decodedName,
        slug: decodeWpSlug(row.slug || '', decodedName, fallbackLang),
      });
    }
  }

  const categories = [];
  const tags = [];
  const taxByTaxId = new Map();
  const navMenusByTermId = new Map();
  const polylangLangSlugs = new Set();

  for (const row of taxRows) {
    const taxId = Number(row.term_taxonomy_id);
    const termId = Number(row.term_id);
    const taxonomy = String(row.taxonomy || '');
    const term = termsById.get(termId);
    if (!Number.isFinite(taxId) || !term) continue;

    taxByTaxId.set(taxId, {
      taxId,
      termId,
      taxonomy,
      slug: term.slug,
      name: term.name,
    });

    if (taxonomy === 'language') {
      polylangLangSlugs.add(normalizeWpLangCode(term.slug));
    } else if (taxonomy === 'category') {
      categories.push({
        termId,
        taxId,
        name: term.name,
        slug: term.slug,
        description: cleanPlainText(row.description || '', 500),
        parentTermId: Number(row.parent) || 0,
      });
    } else if (taxonomy === 'post_tag') {
      tags.push({
        termId,
        taxId,
        name: term.name,
        slug: term.slug,
      });
    } else if (taxonomy === 'nav_menu') {
      navMenusByTermId.set(termId, {
        termId,
        taxId,
        name: term.name,
        slug: term.slug,
      });
    }
  }

  const hasPolylang = hasPolylangOption || polylangLangSlugs.size >= 2;
  site.isMultilingual = Boolean(hasWpml || hasPolylang || hasTranslatePress);
  site.multilingualPlugin = hasWpml ? 'wpml' : hasPolylang ? 'polylang' : hasTranslatePress ? 'translatepress' : null;

  const taxIdsByObjectId = new Map();
  for (const row of relRows) {
    const oid = Number(row.object_id);
    const tid = Number(row.term_taxonomy_id);
    if (!Number.isFinite(oid) || !Number.isFinite(tid)) continue;
    let list = taxIdsByObjectId.get(oid);
    if (!list) {
      list = [];
      taxIdsByObjectId.set(oid, list);
    }
    list.push(tid);
  }

  // --- Partition Posts by post_type ---
  const attachments = [];
  const attachmentsById = new Map();
  const forms = [];
  const formsById = new Map();
  const elementorFormsBySig = new Map();
  const usedFormSlugs = new Set();
  const registerFormObj = (fm) => {
    if (!fm || !fm.slug) return '';
    if (fm.signature && elementorFormsBySig.has(fm.signature)) {
      return elementorFormsBySig.get(fm.signature).slug;
    }
    let finalSlug = fm.slug;
    let sfx = 2;
    while (usedFormSlugs.has(finalSlug)) {
      finalSlug = `${fm.slug}-${sfx++}`;
    }
    usedFormSlugs.add(finalSlug);
    const saved = { ...fm, slug: finalSlug };
    forms.push(saved);
    if (saved.wpId) formsById.set(saved.wpId, saved);
    if (saved.signature) elementorFormsBySig.set(saved.signature, saved);
    return finalSlug;
  };
  const recipes = new Map();
  const recipesByParentPostId = new Map();
  const rawContentPosts = [];
  const rawMenuItems = [];
  const rawElementorTemplates = [];
  const postsById = new Map();

  for (const row of postsRows) {
    const wpId = Number(row.ID);
    if (!Number.isFinite(wpId)) continue;
    const postType = String(row.post_type || '');
    const postStatus = String(row.post_status || '');
    const meta = postmetaByPostId.get(wpId) || new Map();

    if (postType === 'attachment') {
      const guid = String(row.guid || '');
      let relPath = String(meta.get('_wp_attached_file') || '').trim();
      if (!relPath && guid.includes('/wp-content/uploads/')) {
        relPath = guid.split('/wp-content/uploads/')[1] || '';
      }
      const att = {
        id: wpId,
        url: guid,
        relPath,
        title: cleanPlainText(row.post_title || '', 240),
        alt: cleanPlainText(meta.get('_wp_attachment_image_alt') || '', 240),
        mimeType: String(row.post_mime_type || ''),
      };
      attachments.push(att);
      attachmentsById.set(wpId, att);
    } else if (postType === 'wpcf7_contact_form' && postStatus !== 'trash') {
      const rawForm = String(meta.get('_form') || row.post_content || '');
      const decodedFormTitle = cleanPlainText(row.post_title || '', 200);
      const slug = String(row.post_name || '').trim() || slugify(decodedFormTitle || `form-${wpId}`, fallbackLang);
      registerFormObj({
        wpId,
        source: 'cf7',
        slug,
        title: decodedFormTitle,
        fields: parseCf7Fields(rawForm),
      });
    } else if (postType === 'wpforms' && postStatus !== 'trash') {
      const parsedWpf = parseWpFormsJson(row.post_content || '', wpId, row.post_title || '', fallbackLang);
      if (parsedWpf) registerFormObj(parsedWpf);
    } else if (postType === 'elementor_library' && postStatus === 'publish') {
      rawElementorTemplates.push(row);
    } else if (postType === 'tasty_recipe' && postStatus !== 'trash') {
      const nutrition = {};
      for (const nk of ['serving_size', 'calories', 'fat', 'saturated_fat', 'carbohydrates', 'fiber', 'sugar', 'protein', 'sodium', 'cholesterol']) {
        const nv = cleanPlainText(meta.get(nk) || '', 40);
        if (nv) nutrition[nk] = nv;
      }
      const recipeObj = {
        id: wpId,
        title: cleanPlainText(row.post_title || '', 200),
        authorName: cleanPlainText(meta.get('author_name') || '', 120),
        thumbnailId: toIntOrNull(meta.get('_thumbnail_id')),
        description: String(meta.get('description') || ''),
        ingredientsHtml: String(meta.get('ingredients') || ''),
        instructionsHtml: String(meta.get('instructions') || ''),
        notesHtml: String(meta.get('notes') || ''),
        prepTime: cleanPlainText(meta.get('prep_time') || '', 60),
        cookTime: cleanPlainText(meta.get('cook_time') || '', 60),
        totalTime: cleanPlainText(meta.get('total_time') || '', 60),
        yieldText: cleanPlainText(meta.get('yield') || '', 80),
        category: cleanPlainText(meta.get('category') || '', 80),
        method: cleanPlainText(meta.get('method') || '', 80),
        cuisine: cleanPlainText(meta.get('cuisine') || '', 80),
        diet: cleanPlainText(meta.get('diet') || '', 80),
        videoUrl: String(meta.get('video_url') || ''),
        keywords: cleanPlainText(meta.get('keywords') || '', 300),
        ...(Object.keys(nutrition).length ? { nutrition } : {}),
      };
      recipes.set(wpId, recipeObj);

      const rawParents = meta.get('_tasty_recipe_parents');
      if (rawParents !== undefined && rawParents !== null && String(rawParents).trim() !== '') {
        const rpStr = String(rawParents).trim();
        let parentIds = [];
        if (/^a:\d+:\{/.test(rpStr)) {
          const parsedP = unserializePhpSafe(rpStr);
          if (Array.isArray(parsedP)) parentIds = parsedP.map(Number);
          else if (parsedP && typeof parsedP === 'object') parentIds = Object.values(parsedP).map(Number);
        } else {
          parentIds = rpStr.split(/[\s,;]+/).map(Number);
        }
        for (const pid of parentIds) {
          if (Number.isFinite(pid) && pid > 0 && !recipesByParentPostId.has(pid)) {
            recipesByParentPostId.set(pid, recipeObj);
          }
        }
      }
    } else if (postType === 'wprm_recipe' && postStatus !== 'trash') {
      const servings = cleanPlainText(meta.get('wprm_servings') || '', 40);
      const servingsUnit = cleanPlainText(meta.get('wprm_servings_unit') || '', 40);
      const wprmTaxIds = taxIdsByObjectId.get(wpId) || [];
      let wprmCourse = '';
      let wprmCuisine = '';
      const wprmKeywords = [];
      for (const tid of wprmTaxIds) {
        const tx = taxByTaxId.get(tid);
        if (!tx) continue;
        if (tx.taxonomy === 'wprm_course' && !wprmCourse) wprmCourse = tx.name;
        else if (tx.taxonomy === 'wprm_cuisine' && !wprmCuisine) wprmCuisine = tx.name;
        else if (tx.taxonomy === 'wprm_keyword') wprmKeywords.push(tx.name);
      }
      const recipeObj = {
        id: wpId,
        title: cleanPlainText(row.post_title || '', 200),
        authorName: cleanPlainText(meta.get('wprm_author_name') || usersById.get(Number(row.post_author)) || '', 120),
        thumbnailId: toIntOrNull(meta.get('_thumbnail_id')),
        description: String(meta.get('wprm_summary') || row.post_content || ''),
        ingredientsHtml: wprmGroupsToListHtml(meta.get('wprm_ingredients'), 'ingredients'),
        instructionsHtml: wprmGroupsToListHtml(meta.get('wprm_instructions'), 'instructions'),
        notesHtml: String(meta.get('wprm_notes') || ''),
        prepTime: formatWprmMinutes(meta.get('wprm_prep_time')),
        cookTime: formatWprmMinutes(meta.get('wprm_cook_time')),
        totalTime: formatWprmMinutes(meta.get('wprm_total_time')),
        yieldText: [servings, servingsUnit].filter(Boolean).join(' '),
        category: cleanPlainText(wprmCourse, 80),
        method: '',
        cuisine: cleanPlainText(wprmCuisine, 80),
        diet: '',
        videoUrl: String(meta.get('wprm_video_embed') || ''),
        keywords: cleanPlainText(wprmKeywords.join(', '), 300),
      };
      recipes.set(wpId, recipeObj);
    } else if (
      (postType === 'post' || postType === 'page') &&
      (postStatus === 'publish' || postStatus === 'draft' || postStatus === 'future' || postStatus === 'pending' || postStatus === 'private')
    ) {
      rawContentPosts.push(row);
      postsById.set(wpId, row);
    } else if (postType === 'nav_menu_item' && postStatus === 'publish') {
      rawMenuItems.push(row);
    }
  }

  // --- Dominant Monolingual Language Detection when WPLANG is blank ("") ---
  if (!rawWpLangOpt && !site.isMultilingual) {
    const dominant = detectDominantMonolingualLang(site.title, site.tagline, rawContentPosts, fallbackLang);
    if (dominant && dominant !== fallbackLang) {
      fallbackLang = dominant;
      site.defaultLang = dominant;
    }
  }

  // --- Front Page Detection (WordPress Reading settings: show_on_front / page_on_front) ---
  site.showOnFront = String(optionsMap.get('show_on_front') || '').trim().toLowerCase();
  site.frontPageId = toIntOrNull(optionsMap.get('page_on_front'));
  let siteHostBare = '';
  try {
    if (site.siteUrl) siteHostBare = new URL(site.siteUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {}

  // --- Elementor Site Kit (Global Colors, Typography), Theme Builder Templates & Visual Layout Blueprint ---
  const elementorKit = extractElementorKitDesign(optionsMap, postmetaByPostId);
  const kitColorById = elementorKit?.colorById || {};
  if (elementorKit?.themeColors) {
    for (const ck of ['bg', 'surface', 'text', 'accent', 'navBg', 'navText']) {
      if (!site.themeColors[ck] && elementorKit.themeColors[ck]) {
        site.themeColors[ck] = elementorKit.themeColors[ck];
      }
    }
  }
  const elementorTemplates = [];
  for (const tplRow of rawElementorTemplates) {
    const tid = Number(tplRow.ID);
    const tMeta = postmetaByPostId.get(tid) || new Map();
    const tplType = cleanPlainText(tMeta.get('_elementor_template_type') || 'template', 40);
    if (tplType === 'kit') continue;
    const rawCond = tMeta.get('_elementor_conditions');
    let conditions = [];
    if (typeof rawCond === 'string' && /^a:\d+:\{/.test(rawCond.trim())) {
      const parsedC = unserializePhpSafe(rawCond);
      if (Array.isArray(parsedC)) conditions = parsedC.map((x) => cleanPlainText(x, 80)).filter(Boolean);
      else if (parsedC && typeof parsedC === 'object') conditions = Object.values(parsedC).map((x) => cleanPlainText(x, 80)).filter(Boolean);
    }
    const rawElData = String(tMeta.get('_elementor_data') || '');
    const tplTitle = cleanPlainText(tplRow.post_title || tplType, 160);
    const tplParsed = renderElementorDataToHtml(rawElData, {
      attachmentsById,
      registerElementorForm: registerFormObj,
      contextTitle: tplTitle,
      fallbackLang,
    });
    const sections = extractElementorLayoutBlueprint(rawElData, {
      kitColorById,
      attachmentsById,
      postsById,
      termsById,
      registerElementorForm: registerFormObj,
      siteHostBare,
      contextTitle: tplTitle,
      fallbackLang,
    });
    elementorTemplates.push({
      id: tid,
      type: tplType,
      title: tplTitle,
      conditions,
      widgets: tplParsed.widgetTypes,
      ...(sections.length ? { sections } : {}),
    });
  }
  const frontPageRow =
    (site.frontPageId && postsById.get(site.frontPageId)) ||
    rawContentPosts.find(
      (r) =>
        String(r.post_type) === 'page' &&
        String(r.post_status) === 'publish' &&
        /^(home|accueil|inicio|startseite|homepage)$/i.test(String(r.post_name || '').trim())
    ) ||
    null;
  let homeLayout = null;
  if (frontPageRow) {
    const fId = Number(frontPageRow.ID);
    const fMeta = postmetaByPostId.get(fId) || new Map();
    if (String(fMeta.get('_elementor_edit_mode') || '').trim() === 'builder') {
      const rawHomeEl = String(fMeta.get('_elementor_data') || '');
      const homeTitle = cleanPlainText(frontPageRow.post_title || 'Home', 160);
      const homeSections = extractElementorLayoutBlueprint(rawHomeEl, {
        kitColorById,
        attachmentsById,
        postsById,
        termsById,
        registerElementorForm: registerFormObj,
        siteHostBare,
        contextTitle: homeTitle,
        fallbackLang,
      });
      if (homeSections.length) {
        homeLayout = {
          id: fId,
          slug: String(frontPageRow.post_name || 'home'),
          title: homeTitle,
          sections: homeSections,
        };
      }
    }
  }
  const hasElementor =
    Boolean(elementorKit) ||
    Boolean(homeLayout) ||
    elementorTemplates.length > 0 ||
    activePluginsList.some((p) => p.includes('elementor'));
  if (hasElementor) {
    site.elementor = {
      detected: true,
      kitId: elementorKit?.kitId || null,
      colors: elementorKit?.colors || [],
      typography: elementorKit?.typography || [],
      templates: elementorTemplates,
      ...(homeLayout ? { homeLayout } : {}),
    };
  }

  // --- Transform Posts & Pages ---
  const posts = [];
  for (const row of rawContentPosts) {
    const wpId = Number(row.ID);
    const meta = postmetaByPostId.get(wpId) || new Map();
    const title = cleanPlainText(row.post_title || '', 300);

    const taxIds = taxIdsByObjectId.get(wpId) || [];
    const categorySlugs = [];
    const tagSlugs = [];
    let polylangTermLang = '';
    for (const tid of taxIds) {
      const tax = taxByTaxId.get(tid);
      if (!tax) continue;
      if (tax.taxonomy === 'category') categorySlugs.push(tax.slug);
      else if (tax.taxonomy === 'post_tag') tagSlugs.push(tax.slug);
      else if (tax.taxonomy === 'language' && !polylangTermLang) polylangTermLang = normalizeWpLangCode(tax.slug);
    }

    // Honor Rank Math / Yoast Primary Category at index 0 for BreadcrumbList & API consistency
    const primaryCatId = toIntOrNull(meta.get('rank_math_primary_category') || meta.get('_yoast_wpseo_primary_category'));
    if (primaryCatId && termsById.has(primaryCatId)) {
      const primarySlug = termsById.get(primaryCatId).slug;
      const idx = categorySlugs.indexOf(primarySlug);
      if (idx > 0) {
        categorySlugs.splice(idx, 1);
        categorySlugs.unshift(primarySlug);
      } else if (idx === -1 && primarySlug && categories.some((c) => c.slug === primarySlug)) {
        categorySlugs.unshift(primarySlug);
      }
    }

    // Monolingual WordPress default: NEVER split posts into phantom languages unless WPML/Polylang/TranslatePress is detected!
    let resolvedLang = fallbackLang;
    if (site.isMultilingual) {
      resolvedLang =
        polylangTermLang ||
        wpmlLangByPostId.get(wpId) ||
        detectContentLanguage(title, row.post_content || '', fallbackLang);
    }

    const slug = decodeWpSlug(row.post_name || '', title || `post-${wpId}`, resolvedLang) || `post-${wpId}`;

    // If built with Elementor, extract clean semantic HTML from _elementor_data (accordions -> <details>, forms -> [vyplo-form])
    let sourceBodyHtml = String(row.post_content || '');
    const isElementorBuilt = String(meta.get('_elementor_edit_mode') || '').trim() === 'builder';
    const rawElementorData = isElementorBuilt ? String(meta.get('_elementor_data') || '').trim() : '';
    if (rawElementorData) {
      const elParsed = renderElementorDataToHtml(rawElementorData, {
        attachmentsById,
        registerElementorForm: registerFormObj,
        contextTitle: title,
        fallbackLang: resolvedLang,
      });
      const isCachedElementorSoup =
        !sourceBodyHtml.trim() ||
        sourceBodyHtml.includes('elementor-widget-') ||
        sourceBodyHtml.includes('elementor-section') ||
        (elParsed.html.length > 0 && sourceBodyHtml.length > Math.max(12000, elParsed.html.length * 4));
      if (elParsed.html && isCachedElementorSoup) {
        sourceBodyHtml = elParsed.html;
      }
    }

    const transformed = transformPostContent(
      sourceBodyHtml,
      recipes,
      attachmentsById,
      formsById,
      resolvedLang
    );
    let contentHtml = transformed.contentHtml;
    let embeddedRecipe = transformed.embeddedRecipe;
    const embeddedRecipeIds = [...transformed.embeddedRecipeIds];
    const embeddedSchemas = transformed.embeddedSchemas;

    // Fallback: link Tasty Recipes attached via _tasty_recipe_parents even without inline shortcode
    if (!embeddedRecipe && recipesByParentPostId.has(wpId)) {
      const parentRec = recipesByParentPostId.get(wpId);
      embeddedRecipe = parentRec;
      if (!embeddedRecipeIds.includes(parentRec.id)) embeddedRecipeIds.push(parentRec.id);
      const imgAtt = parentRec.thumbnailId ? attachmentsById.get(parentRec.thumbnailId) : null;
      const cardHtml = renderRecipeCardHtml(parentRec, imgAtt?.url || '', resolvedLang);
      if (cardHtml) {
        contentHtml = contentHtml ? `${contentHtml}\n${cardHtml}` : cardHtml;
      }
    }

    const robotsFlags = parseRobotsFlags(meta);
    const { robotsIndex, robotsFollow } = robotsFlags;
    const postAuthorName = usersById.get(Number(row.post_author)) || '';
    const excerptVal = cleanPlainText(row.post_excerpt || '', 500);
    const rawPostStatus = String(row.post_status || '').toLowerCase();
    const mappedStatus = rawPostStatus === 'publish' ? 'published' : rawPostStatus === 'future' ? 'scheduled' : 'draft';
    const publishedAtVal = normalizeWpDateStr(row.post_date_gmt, row.post_date, mappedStatus === 'published');
    const updatedAtVal = normalizeWpDateStr(row.post_modified_gmt, row.post_modified, false) || publishedAtVal;
    const catNames = categorySlugs
      .map((s) => categories.find((c) => c.slug === s)?.name || '')
      .filter(Boolean);
    const tagNames = tagSlugs
      .map((s) => tags.find((t) => t.slug === s)?.name || '')
      .filter(Boolean);
    const seoTitleVal = expandWpSeoVariables(
      meta.get('rank_math_title') || meta.get('_yoast_wpseo_title') || '',
      { title, siteName: site.title, siteDescription: site.tagline, excerpt: excerptVal, primaryCategory: catNames[0] || '' },
      260
    );
    const seoDescVal = expandWpSeoVariables(
      meta.get('rank_math_description') || meta.get('_yoast_wpseo_metadesc') || '',
      { title, siteName: site.title, siteDescription: site.tagline, excerpt: excerptVal, primaryCategory: catNames[0] || '' },
      320
    );

    const cleanCtx = {
      title,
      seoTitle: seoTitleVal || title,
      description: seoDescVal || excerptVal,
      excerpt: excerptVal,
      authorName: postAuthorName,
      siteName: site.title,
      siteDescription: site.tagline,
      datePublished: publishedAtVal,
      dateModified: updatedAtVal,
    };
    const metaSchemas = extractAllCustomSchemasFromMeta(meta, cleanCtx);
    const allCollectedSchemas = [...embeddedSchemas, ...metaSchemas];
    const customSchema = combinePostSchemas({
      embeddedRecipe,
      collectedNodes: allCollectedSchemas,
      authorName: postAuthorName,
      categoryName: catNames.join(', '),
      keywords: tagNames.join(', '),
      postType: String(row.post_type) === 'page' ? 'page' : 'post',
    });

    posts.push({
      wpId,
      postType: String(row.post_type) === 'page' ? 'page' : 'post',
      status: mappedStatus,
      title,
      slug,
      authorName: postAuthorName,
      publishedAt: publishedAtVal,
      updatedAt: updatedAtVal,
      excerpt: excerptVal,
      contentHtml,
      embeddedRecipeIds,
      featuredImageId: toIntOrNull(meta.get('_thumbnail_id')),
      categorySlugs,
      tagSlugs,
      seoTitle: seoTitleVal,
      seoDescription: seoDescVal,
      focusKeyword: cleanPlainText(meta.get('rank_math_focus_keyword') || meta.get('_yoast_wpseo_focuskw') || '', 120),
      canonicalUrl: safeWpUrl(meta.get('rank_math_canonical_url') || meta.get('_yoast_wpseo_canonical') || '', { allowRelative: true, allowHash: false, maxLen: 500 }),
      robotsIndex,
      robotsFollow,
      ...(robotsFlags.robotsNoarchive ? { robotsNoarchive: true } : {}),
      ...(robotsFlags.robotsNosnippet ? { robotsNosnippet: true } : {}),
      ...(robotsFlags.robotsNoimageindex ? { robotsNoimageindex: true } : {}),
      schemaType: customSchema ? customSchema.schemaType : '',
      schemaDataJson: customSchema ? customSchema.schemaDataJson : '',
      detectedLang: resolvedLang,
    });
  }

  // --- Comments (filter spam/trash/pingbacks & sanitize plain text + URLs) ---
  const comments = [];
  for (const row of commentsRows) {
    const approved = String(row.comment_approved ?? '').toLowerCase();
    if (approved === 'spam' || approved === 'trash' || approved === 'post-trashed') {
      continue;
    }
    const commentType = String(row.comment_type || '').trim().toLowerCase();
    if (commentType === 'pingback' || commentType === 'trackback' || commentType === 'order_note' || commentType === 'action_log') {
      continue;
    }
    const cleanCommentBody = collapsePlainText(stripHtmlToText(String(row.comment_content || '')).replace(/[<>]/g, ''), 4000);
    if (!cleanCommentBody) continue;
    const rawAuthorEmail = cleanPlainText(row.comment_author_email || '', 160);
    const authorEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawAuthorEmail) ? rawAuthorEmail : '';
    comments.push({
      postWpId: Number(row.comment_post_ID),
      wpCommentId: Number(row.comment_ID),
      parentWpId: Number(row.comment_parent) || 0,
      authorName: collapsePlainText(stripHtmlToText(String(row.comment_author || '')).replace(/[<>]/g, ''), 120) || 'Anonymous',
      authorEmail,
      authorUrl: safeWpUrl(row.comment_author_url || '', { allowRelative: false, allowHash: false, maxLen: 260 }),
      content: cleanCommentBody,
      createdAt: normalizeWpDateStr(row.comment_date_gmt, row.comment_date, true),
      status: approved === '1' ? 'approved' : 'pending',
    });
  }

  // --- Menus ---
  const locationByMenuTermId = new Map();
  if (themeModsObj?.nav_menu_locations && typeof themeModsObj.nav_menu_locations === 'object') {
    for (const [loc, termIdVal] of Object.entries(themeModsObj.nav_menu_locations)) {
      const tid = Number(termIdVal);
      if (Number.isFinite(tid) && tid > 0) {
        locationByMenuTermId.set(tid, loc);
      }
    }
  }

  const menuItemsByTaxId = new Map();
  for (const row of rawMenuItems) {
    const wpId = Number(row.ID);
    const meta = postmetaByPostId.get(wpId) || new Map();
    const itemType = String(meta.get('_menu_item_type') || 'custom');
    const itemObject = String(meta.get('_menu_item_object') || '');
    const objectId = Number(meta.get('_menu_item_object_id')) || 0;
    const customUrl = String(meta.get('_menu_item_url') || '');

    let label = cleanPlainText(row.post_title || '', 160);
    let targetType = itemType === 'custom' ? 'custom' : (itemObject || itemType);
    let targetSlug = '';
    let url = customUrl;

    if (itemType === 'post_type' && objectId) {
      const targetPost = postsById.get(objectId);
      if (targetPost) {
        if (!label) label = cleanPlainText(targetPost.post_title || '', 160);
        targetSlug = decodeWpSlug(targetPost.post_name || '', label, fallbackLang);
        targetType = String(targetPost.post_type || itemObject || 'post');
        if (site.showOnFront === 'page' && site.frontPageId && objectId === site.frontPageId) {
          targetType = 'home';
          url = '/';
        } else if (!url) {
          url = `/${targetSlug}`;
        }
      }
    } else if (itemType === 'taxonomy' && objectId) {
      const term = termsById.get(objectId);
      if (term) {
        if (!label) label = term.name;
        targetSlug = term.slug;
        targetType = itemObject || 'category';
        if (!url) url = `/${targetType}/${term.slug}`;
      }
    }

    url = safeWpUrl(url, { allowRelative: true, allowHash: true, maxLen: 500 });

    const itemObj = {
      label,
      url,
      targetType,
      targetSlug,
      order: Number(row.menu_order) || 0,
    };

    const taxIds = taxIdsByObjectId.get(wpId) || [];
    for (const tid of taxIds) {
      const tax = taxByTaxId.get(tid);
      if (tax && tax.taxonomy === 'nav_menu') {
        let list = menuItemsByTaxId.get(tid);
        if (!list) {
          list = [];
          menuItemsByTaxId.set(tid, list);
        }
        list.push(itemObj);
      }
    }
  }

  const menus = [];
  for (const menuMeta of navMenusByTermId.values()) {
    const items = (menuItemsByTaxId.get(menuMeta.taxId) || []).slice().sort((a, b) => a.order - b.order);
    menus.push({
      location: locationByMenuTermId.get(menuMeta.termId) || menuMeta.slug,
      name: menuMeta.name,
      items,
    });
  }

  // --- RankMath Redirections ---
  const redirects = [];
  for (const row of redirectsRows) {
    const status = String(row.status || 'active').toLowerCase();
    if (status && status !== 'active') continue;
    const targetUrl = safeWpUrl(row.url_to || '', { allowRelative: true, allowHash: false, maxLen: 500 });
    if (!targetUrl) continue;
    const statusCode = Number(row.header_code) || 301;
    const sourcesRaw = String(row.sources || '');
    const sources = unserializePhpSafe(sourcesRaw);
    const sourceList = Array.isArray(sources)
      ? sources
      : (sources && typeof sources === 'object' ? Object.values(sources) : []);

    for (const src of sourceList) {
      const comparison = String(src?.comparison || 'exact').trim().toLowerCase();
      if (comparison && comparison !== 'exact' && comparison !== 'start') continue;
      let pattern = String(src?.pattern || '').trim();
      if (!pattern || /[\u0000-\u001f\u007f\\]/.test(pattern)) continue;
      let sourcePath = pattern.startsWith('/') ? pattern : `/${pattern}`;
      if (comparison === 'start') {
        sourcePath = sourcePath.replace(/\/+$/, '') + '/[...rest]';
      }
      redirects.push({
        sourcePath,
        targetUrl,
        statusCode,
      });
    }
  }

  return {
    site,
    attachments,
    categories,
    tags,
    forms,
    recipes,
    posts,
    comments,
    menus,
    redirects,
  };
}
