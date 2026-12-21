/**
 * Vyplo Lot 7B — Structured JSON Blocks Parser & TypeScript Definitions Generator (Zero Dependencies)
 * - htmlToStructuredBlocks(html): linear-time HTML -> typed JSON blocks for mobile/native/React frontends
 * - generateTypeScriptDefinitions(collections): outputs ready-to-use .d.ts interfaces for any TS frontend
 */

import { stripHtmlToText } from './security.js';

function decodeBasicEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function attrOf(attrs, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = String(attrs || '').match(re);
  return m ? decodeBasicEntities(m[1] ?? m[2] ?? '') : '';
}

function extractEmbedUrlFromHtml(inner, attrs = '') {
  const ifr = inner.match(/<iframe(\s[^<>]{0,400})?\/?>/i);
  if (ifr) {
    const src = attrOf(ifr[1], 'src');
    if (src) return src;
  }
  const directAttr = attrs ? attrOf(attrs, 'src') : '';
  if (directAttr) return directAttr;
  const vid = inner.match(/<video(\s[^<>]{0,400})?\/?>/i);
  if (vid) {
    const vSrc = attrOf(vid[1], 'src');
    if (vSrc) return vSrc;
  }
  const srcTag = inner.match(/<source(\s[^<>]{0,400})?\/?>/i);
  return srcTag ? attrOf(srcTag[1], 'src') : '';
}

function findTagEndLinear(src, lt) {
  const limit = Math.min(src.length, lt + 2048);
  let quote = '';
  for (let j = lt + 1; j < limit; j++) {
    const ch = src[j];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return j;
    } else if (ch === '<') {
      return -1;
    }
  }
  // Fallback if unclosed quote spans past tag boundary
  const simple = src.indexOf('>', lt + 1);
  return simple !== -1 && simple < limit ? simple : -1;
}

function scanTagPairsLinear(src, targetTagSet, voidTagSet = null, maxNodes = 50000) {
  const len = src.length;
  const lower = src.toLowerCase();
  const nodes = [];
  const stacks = Object.create(null);
  let pos = 0;

  while (pos < len && nodes.length < maxNodes) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) break;
    if (lower.startsWith('<!--', lt)) {
      const endCom = src.indexOf('-->', lt + 4);
      pos = endCom === -1 ? len : endCom + 3;
      continue;
    }
    const gt = findTagEndLinear(src, lt);
    if (gt === -1) {
      pos = lt + 1;
      continue;
    }
    pos = gt + 1;

    const rawBody = src.slice(lt + 1, gt);
    const trimmed = rawBody.trim();
    if (!trimmed || trimmed[0] === '!' || trimmed[0] === '?') continue;

    const isClose = trimmed[0] === '/';
    const namePart = isClose ? trimmed.slice(1).trimStart() : trimmed;
    let nameEnd = 0;
    while (nameEnd < namePart.length) {
      const c = namePart.charCodeAt(nameEnd);
      const ok =
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57);
      if (!ok) break;
      nameEnd++;
    }
    if (!nameEnd) continue;
    const tag = namePart.slice(0, nameEnd).toLowerCase();

    if (!isClose && (tag === 'script' || tag === 'style') && !trimmed.endsWith('/')) {
      const closeIdx = lower.indexOf(`</${tag}`, pos);
      if (closeIdx === -1) break;
      const closeGt = src.indexOf('>', closeIdx + tag.length + 2);
      pos = closeGt === -1 ? len : closeGt + 1;
      continue;
    }

    if (voidTagSet && voidTagSet.has(tag)) {
      if (!isClose) {
        const attrs = namePart.slice(nameEnd).replace(/\/$/, '');
        nodes.push({ tag, attrs, openStart: lt, contentStart: gt + 1, closeStart: gt + 1, closeEnd: gt + 1, isVoid: true });
      }
      continue;
    }

    if (!targetTagSet.has(tag)) continue;

    if (isClose) {
      const st = stacks[tag];
      if (st && st.length > 0) {
        const nodeIdx = st.pop();
        nodes[nodeIdx].closeStart = lt;
        nodes[nodeIdx].closeEnd = gt + 1;
      }
    } else if (!trimmed.endsWith('/')) {
      const attrs = namePart.slice(nameEnd);
      const nodeIdx = nodes.length;
      nodes.push({ tag, attrs, openStart: lt, contentStart: gt + 1, closeStart: -1, closeEnd: -1, isVoid: false });
      if (!stacks[tag]) stacks[tag] = [];
      stacks[tag].push(nodeIdx);
    }
  }
  return nodes;
}

function extractLinearInners(html, tagSet, limit = 200) {
  const nodes = scanTagPairsLinear(html, tagSet, null, limit * 8);
  const out = [];
  let cursor = 0;
  for (const n of nodes) {
    if (out.length >= limit) break;
    if (n.closeStart === -1 || n.openStart < cursor) continue;
    out.push({ tag: n.tag, attrs: n.attrs, inner: html.slice(n.contentStart, n.closeStart) });
    cursor = n.closeEnd;
  }
  return out;
}

const TOP_BLOCK_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'blockquote', 'pre', 'ul', 'ol',
  'figure', 'table', 'details', 'div', 'video',
]);
const TOP_VOID_TAGS = new Set(['hr', 'img']);
const LI_TAG_SET = new Set(['li']);
const TR_TAG_SET = new Set(['tr']);
const CELL_TAG_SET = new Set(['th', 'td']);
const FIGCAP_TAG_SET = new Set(['figcaption']);
const SUMMARY_TAG_SET = new Set(['summary']);

export function htmlToStructuredBlocks(html = '') {
  const src = String(html || '').trim();
  if (!src) return [];
  const blocks = [];
  const nodes = scanTagPairsLinear(src, TOP_BLOCK_TAGS, TOP_VOID_TAGS);
  let cursor = 0;

  for (const node of nodes) {
    if (blocks.length >= 500) break;
    if (node.openStart < cursor) continue;
    if (!node.isVoid && node.closeStart === -1) continue;

    if (node.tag === 'hr') {
      blocks.push({ type: 'divider' });
      cursor = node.closeEnd;
      continue;
    }
    if (node.tag === 'img') {
      const url = attrOf(node.attrs, 'src');
      if (url) blocks.push({ type: 'image', url, alt: attrOf(node.attrs, 'alt') });
      cursor = node.closeEnd;
      continue;
    }

    const tag = node.tag;
    const attrs = node.attrs;
    const inner = src.slice(node.contentStart, node.closeStart);
    cursor = node.closeEnd;

    if (tag === 'video') {
      const srcUrl = extractEmbedUrlFromHtml(inner, attrs);
      if (srcUrl) blocks.push({ type: 'embed', url: srcUrl });
      continue;
    }

    const text = decodeBasicEntities(stripHtmlToText(inner)).trim();

    if (/^h[1-6]$/.test(tag)) {
      if (text) blocks.push({ type: 'heading', level: Number(tag[1]), id: attrOf(attrs, 'id') || undefined, text });
    } else if (tag === 'p') {
      const imgMatch = inner.match(/<img(\s[^<>]{0,400})?\/?>/i);
      if (imgMatch && !text) {
        const url = attrOf(imgMatch[1], 'src');
        if (url) blocks.push({ type: 'image', url, alt: attrOf(imgMatch[1], 'alt') });
      } else if (text) {
        blocks.push({ type: 'paragraph', text, html: inner.trim() });
      }
    } else if (tag === 'blockquote') {
      if (text) blocks.push({ type: 'quote', text });
    } else if (tag === 'pre') {
      const codeInner = inner.replace(/^<code(?:\s[^<>]{0,120})?>/i, '').replace(/<\/code>$/i, '');
      blocks.push({ type: 'code', code: decodeBasicEntities(codeInner) });
    } else if (tag === 'ul' || tag === 'ol') {
      const liNodes = extractLinearInners(inner, LI_TAG_SET, 200);
      const items = [];
      for (const li of liNodes) {
        const liText = decodeBasicEntities(stripHtmlToText(li.inner)).trim();
        if (liText) items.push(liText);
      }
      if (items.length) blocks.push({ type: 'list', style: tag === 'ol' ? 'ordered' : 'unordered', items });
    } else if (tag === 'figure') {
      const imgMatch = inner.match(/<img(\s[^<>]{0,400})?\/?>/i);
      const capNodes = extractLinearInners(inner, FIGCAP_TAG_SET, 1);
      const caption = capNodes.length ? decodeBasicEntities(stripHtmlToText(capNodes[0].inner)).trim() : '';
      if (imgMatch) {
        const url = attrOf(imgMatch[1], 'src');
        if (url) {
          blocks.push({
            type: 'image',
            url,
            alt: attrOf(imgMatch[1], 'alt'),
            caption,
          });
        }
      } else {
        const embedUrl = extractEmbedUrlFromHtml(inner);
        if (embedUrl) {
          blocks.push(caption ? { type: 'embed', url: embedUrl, caption } : { type: 'embed', url: embedUrl });
        }
      }
    } else if (tag === 'table') {
      const rows = [];
      const trNodes = extractLinearInners(inner, TR_TAG_SET, 100);
      for (const tr of trNodes) {
        const cells = [];
        const cellNodes = extractLinearInners(tr.inner, CELL_TAG_SET, 30);
        for (const c of cellNodes) {
          cells.push(decodeBasicEntities(stripHtmlToText(c.inner)).trim());
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length) blocks.push({ type: 'table', rows });
    } else if (tag === 'details') {
      const sumNodes = scanTagPairsLinear(inner, SUMMARY_TAG_SET, null, 10);
      const firstSum = sumNodes.find((s) => s.closeStart !== -1);
      const summary = firstSum
        ? decodeBasicEntities(stripHtmlToText(inner.slice(firstSum.contentStart, firstSum.closeStart))).trim()
        : '';
      const restHtml = firstSum
        ? inner.slice(0, firstSum.openStart) + inner.slice(firstSum.closeEnd)
        : inner;
      const body = decodeBasicEntities(stripHtmlToText(restHtml)).trim();
      blocks.push({ type: 'accordion', summary, text: body });
    } else if (tag === 'div') {
      const cls = attrOf(attrs, 'class');
      if (/\bvp-callout\b/.test(cls)) {
        blocks.push({ type: 'callout', text, html: inner.trim() });
      } else if (/\bvp-embed\b/.test(cls)) {
        const srcUrl = extractEmbedUrlFromHtml(inner);
        if (srcUrl) blocks.push({ type: 'embed', url: srcUrl });
      } else if (text) {
        blocks.push({ type: 'container', className: cls || undefined, text, html: inner.trim() });
      }
    }
  }
  return blocks;
}

function toPascalCase(slug) {
  const clean = String(slug || 'Item')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('');
  return /^[A-Za-z]/.test(clean) ? clean : `Collection${clean}`;
}

function fieldTypeToTs(field) {
  const t = String(field?.type || 'text');
  if (t === 'number') return field?.required ? 'number' : 'number | null';
  if (t === 'boolean') return 'boolean';
  if (t === 'select' && Array.isArray(field.options) && field.options.length) {
    return field.options.map((o) => JSON.stringify(String(o))).join(' | ');
  }
  if (t === 'relation') return field.multiple ? 'Array<number | string>' : 'number | string | null';
  if (t === 'repeater') return 'Array<Record<string, string | number | boolean>>';
  if (t === 'tags') return 'string[]';
  if (t === 'json') {
    return field?.required ? 'Record<string, unknown> | unknown[]' : 'Record<string, unknown> | unknown[] | null';
  }
  return 'string';
}

export function generateTypeScriptDefinitions(contentTypes = [], siteUrl = '') {
  const lines = [
    '/**',
    ' * Auto-generated Vyplo CMS TypeScript Definitions',
    ` * Source: ${siteUrl || 'Vyplo Headless API v1'}`,
    ' * Regenerate anytime via GET /api/v1/types.d.ts or `npx vyplo types`',
    ' */',
    '',
    'export type VyploLang = "en" | "fr" | "ar" | "es" | "pt" | "zh" | "ja" | "de";',
    'export type VyploContentStatus = "published" | "draft" | "scheduled" | "trash";',
    'export type VyploReviewStatus = "none" | "in_review" | "approved" | "changes_requested";',
    '',
    'export type VyploBlock =',
    '  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; id?: string; text: string }',
    '  | { type: "paragraph"; text: string; html: string }',
    '  | { type: "quote"; text: string }',
    '  | { type: "code"; code: string }',
    '  | { type: "list"; style: "ordered" | "unordered"; items: string[] }',
    '  | { type: "image"; url: string; alt: string; caption?: string }',
    '  | { type: "table"; rows: string[][] }',
    '  | { type: "accordion"; summary: string; text: string }',
    '  | { type: "callout"; text: string; html: string }',
    '  | { type: "embed"; url: string }',
    '  | { type: "divider" }',
    '  | { type: "container"; className?: string; text: string; html: string };',
    '',
    'export interface VyploEntry {',
    '  id: number;',
    '  post_type: "post" | "page";',
    '  status?: VyploContentStatus;',
    '  review_status?: VyploReviewStatus;',
    '  lang: VyploLang;',
    '  slug: string;',
    '  title: string;',
    '  subtitle: string;',
    '  summary: string;',
    '  body_html: string;',
    '  blocks?: VyploBlock[];',
    '  featured_image: string | null;',
    '  featured_media_id: number | null;',
    '  seo_title: string;',
    '  seo_description: string;',
    '  focus_keyword?: string;',
    '  canonical_url?: string;',
    '  published_at: string | null;',
    '  created_at?: string;',
    '  updated_at?: string;',
    '}',
    '',
    'export interface VyploPaginatedResponse<T> {',
    '  ok: boolean;',
    '  total: number;',
    '  limit: number;',
    '  offset: number;',
    '  count: number;',
    '  data: T[];',
    '}',
    '',
  ];

  const mapEntries = [];
  for (const ct of contentTypes || []) {
    const slug = String(ct.slug || '').trim();
    if (!slug) continue;
    const iface = `VyploCollection${toPascalCase(slug)}`;
    let fields = [];
    try {
      fields = Array.isArray(ct.fields) ? ct.fields : JSON.parse(ct.fields_json || '[]');
    } catch {
      fields = [];
    }
    lines.push(`export interface ${iface}Data {`);
    for (const f of fields) {
      const key = String(f?.key || '').trim();
      if (!/^[a-z][a-z0-9_]*$/.test(key)) continue;
      const opt = f.required ? '' : '?';
      lines.push(`  ${key}${opt}: ${fieldTypeToTs(f)};`);
    }
    lines.push('}');
    lines.push('');
    lines.push(`export interface ${iface}Item {`);
    lines.push('  id: number;');
    lines.push('  slug: string;');
    lines.push('  title: string;');
    lines.push('  status: "published" | "draft" | "trash";');
    lines.push(`  data: ${iface}Data;`);
    lines.push('  expanded?: Record<string, unknown>;');
    lines.push('  published_at: string | null;');
    lines.push('  created_at: string;');
    lines.push('  updated_at: string;');
    lines.push('}');
    lines.push('');
    mapEntries.push(`  ${JSON.stringify(slug)}: ${iface}Item;`);
  }

  lines.push('export interface VyploCollectionsMap {');
  if (mapEntries.length) lines.push(...mapEntries);
  else lines.push('  [slug: string]: { id: number; slug: string; title: string; data: Record<string, unknown> };');
  lines.push('}');
  lines.push('');
  return lines.join('\n');
}
