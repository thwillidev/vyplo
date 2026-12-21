/**
 * Vyplo Lightweight Static HTML Pages Engine (Zero Dependencies, 100% Portable)
 *
 * Powers non-destructive static HTML page management for `site_mode === 'static_host'`:
 *  1. Template linking (`static-file:<relPath>`) + canonical public path/slug mapping
 *  2. Linear-time O(n) HTML metadata, SEO, JSON-LD & readable body extraction
 *  3. Lightweight Server-Side (SSR) `<head>` SEO/Meta/JSON-LD overlay + `/embed.js` page identity
 *     (leaves the user's `<body>` HTML 100% untouched on disk and at runtime - zero page-builder bloat)
 */

import { renderAnalyticsHeadTags } from './renderer.js';
import { escapeHtml, sanitizeHtml } from './security.js';

export const STATIC_TEMPLATE_PREFIX = 'static-file:';

const READABLE_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'blockquote']);
const SKIP_SUBTREE_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'iframe', 'textarea']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function parseStaticPageTemplate(template) {
  const raw = String(template || '').trim();
  if (!raw.startsWith(STATIC_TEMPLATE_PREFIX)) return null;
  const rel = raw.slice(STATIC_TEMPLATE_PREFIX.length).replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!rel || rel.includes('..') || /[\u0000-\u001f\u007f:]/.test(rel)) return null;
  return rel;
}

export function formatStaticPageTemplate(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  return `${STATIC_TEMPLATE_PREFIX}${clean}`;
}

export function relPathToPublicUrl(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean || clean.toLowerCase() === 'index.html' || clean.toLowerCase() === 'index.htm') return '/';
  const encodeSegs = (p) =>
    p
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  if (/\/index\.html?$/i.test(clean)) {
    const dir = clean.replace(/\/index\.html?$/i, '');
    const enc = encodeSegs(dir);
    return enc ? `/${enc}/` : '/';
  }
  return `/${encodeSegs(clean)}`;
}

export function relPathToSlug(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean || clean.toLowerCase() === 'index.html' || clean.toLowerCase() === 'index.htm') return 'home';
  const stripped = clean
    .replace(/\/index\.html?$/i, '')
    .replace(/\.html?$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9/-]+/g, '-')
    .replace(/\//g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return stripped.slice(0, 120) || 'page';
}

function decodeBasicEntities(str) {
  const s = String(str || '');
  if (!s || !s.includes('&')) return s;
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = parseInt(h, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const code = Number(d);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

function isHtmlSpace(c) {
  return (
    c === 32 ||
    (c >= 9 && c <= 13) ||
    (c >= 0xa0 &&
      (c === 0xa0 ||
        c === 0xfeff ||
        (c >= 0x2000 && c <= 0x200a) ||
        c === 0x1680 ||
        c === 0x2028 ||
        c === 0x2029 ||
        c === 0x202f ||
        c === 0x205f ||
        c === 0x3000))
  );
}

function stripTagsLinear(html) {
  const s = String(html || '');
  let out = '';
  let inTag = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '<') {
      inTag = true;
      out += ' ';
    } else if (ch === '>') {
      inTag = false;
    } else if (!inTag) {
      out += ch;
    }
  }
  return decodeBasicEntities(out).replace(/\s+/g, ' ').trim();
}

function findTagEndLinear(html, startIdx) {
  let quote = 0;
  for (let i = startIdx + 1, len = html.length; i < len; i += 1) {
    const c = html.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
      continue;
    }
    if (c === 34 || c === 39) {
      quote = c;
      continue;
    }
    if (c === 62) return i;
  }
  return -1;
}

function parseTagAttrsLinear(openTag) {
  const attrs = Object.create(null);
  const tagLen = openTag.length;
  const end = openTag.endsWith('/>') ? tagLen - 2 : tagLen - 1;
  let i = 1;
  while (i < end && !isHtmlSpace(openTag.charCodeAt(i))) i += 1;
  if (i >= end) return attrs;
  while (i < end) {
    const iterStart = i;
    while (i < end && isHtmlSpace(openTag.charCodeAt(i))) i += 1;
    if (i >= end) break;
    const c0 = openTag.charCodeAt(i);
    if (c0 === 47 || c0 === 62) {
      i += 1;
      continue;
    }
    const nameStart = i;
    while (i < end) {
      const c = openTag.charCodeAt(i);
      if (c === 61 || c === 47 || c === 62 || isHtmlSpace(c)) break;
      i += 1;
    }
    const name = openTag.slice(nameStart, i).toLowerCase();
    while (i < end && isHtmlSpace(openTag.charCodeAt(i))) i += 1;
    let val = '';
    if (i < end && openTag.charCodeAt(i) === 61) {
      i += 1;
      while (i < end && isHtmlSpace(openTag.charCodeAt(i))) i += 1;
      const qc = i < end ? openTag.charCodeAt(i) : 0;
      if (qc === 34 || qc === 39) {
        i += 1;
        const vStart = i;
        const closeIdx = openTag.indexOf(qc === 34 ? '"' : "'", i);
        if (closeIdx === -1 || closeIdx >= end) {
          val = openTag.slice(vStart, end);
          i = end;
        } else {
          val = openTag.slice(vStart, closeIdx);
          i = closeIdx + 1;
        }
      } else {
        const vStart = i;
        while (i < end) {
          const c = openTag.charCodeAt(i);
          if (c === 62 || isHtmlSpace(c)) break;
          i += 1;
        }
        val = openTag.slice(vStart, i);
      }
    }
    if (name && !FORBIDDEN_KEYS.has(name)) {
      attrs[name] = val ? decodeBasicEntities(val) : '';
    }
    if (i <= iterStart) i = iterStart + 1;
  }
  return attrs;
}

export function sanitizeSafeLinkUrl(raw) {
  const str = String(raw ?? '').trim();
  if (!str || str.length > 1000 || /[\u0000-\u001f\u007f\\]/.test(str)) return '';
  if (str.startsWith('#')) return str;
  if (str.startsWith('/') && !str.startsWith('//')) return str;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+/i.test(str)) return str;
  if (/^tel:[+0-9(). -]{3,30}$/i.test(str)) return str;
  try {
    const u = new URL(str);
    if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) {
      return u.toString();
    }
  } catch {}
  return '';
}

function escapeJsonLdScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function setOrReplaceTagAttr(openTag, attrName, newValue) {
  const s = String(openTag || '');
  const targetLower = String(attrName || '').toLowerCase();
  const escapedVal = escapeHtml(String(newValue ?? ''));
  const firstSpace = s.search(/\s/);
  if (firstSpace !== -1) {
    let i = firstSpace;
    const end = s.endsWith('/>') ? s.length - 2 : s.length - 1;
    while (i < end) {
      const iterStart = i;
      while (i < end && /\s/.test(s[i])) i += 1;
      if (i >= end) break;
      if (s[i] === '/' || s[i] === '>') {
        i += 1;
        continue;
      }
      const nameStart = i;
      while (i < end && !/[\s=/>]/.test(s[i])) i += 1;
      const name = s.slice(nameStart, i).toLowerCase();
      const nameEnd = i;
      while (i < end && /\s/.test(s[i])) i += 1;
      if (i < end && s[i] === '=') {
        i += 1;
        while (i < end && /\s/.test(s[i])) i += 1;
        const valStart = i;
        if (i < end && (s[i] === '"' || s[i] === "'")) {
          const q = s[i];
          i += 1;
          while (i < end && s[i] !== q) i += 1;
          if (i < end && s[i] === q) i += 1;
        } else {
          while (i < end && !/[\s>]/.test(s[i])) i += 1;
        }
        const valEnd = i;
        if (name === targetLower) {
          return `${s.slice(0, valStart)}"${escapedVal}"${s.slice(valEnd)}`;
        }
      } else if (name === targetLower) {
        return `${s.slice(0, nameEnd)}="${escapedVal}"${s.slice(nameEnd)}`;
      }
      if (i <= iterStart) i = iterStart + 1;
    }
  }
  if (s.endsWith('/>')) {
    return `${s.slice(0, -2)} ${attrName}="${escapedVal}" />`;
  }
  return `${s.slice(0, -1)} ${attrName}="${escapedVal}">`;
}

function removeTagAttrLinear(openTag, attrName) {
  const s = String(openTag || '');
  const targetLower = String(attrName || '').toLowerCase();
  const firstSpace = s.search(/\s/);
  if (firstSpace === -1) return s;
  let i = firstSpace;
  const end = s.endsWith('/>') ? s.length - 2 : s.length - 1;
  while (i < end) {
    const iterStart = i;
    const wsStart = i;
    while (i < end && /\s/.test(s[i])) i += 1;
    if (i >= end) break;
    if (s[i] === '/' || s[i] === '>') {
      i += 1;
      continue;
    }
    const nameStart = i;
    while (i < end && !/[\s=/>]/.test(s[i])) i += 1;
    const name = s.slice(nameStart, i).toLowerCase();
    while (i < end && /\s/.test(s[i])) i += 1;
    if (i < end && s[i] === '=') {
      i += 1;
      while (i < end && /\s/.test(s[i])) i += 1;
      if (i < end && (s[i] === '"' || s[i] === "'")) {
        const q = s[i];
        i += 1;
        while (i < end && s[i] !== q) i += 1;
        if (i < end && s[i] === q) i += 1;
      } else {
        while (i < end && !/[\s>]/.test(s[i])) i += 1;
      }
    }
    if (name === targetLower) {
      return `${s.slice(0, wsStart)}${s.slice(i)}`;
    }
    if (i <= iterStart) i = iterStart + 1;
  }
  return s;
}

function findTagSpanLinear(html, tagNamesSet, predicateFn) {
  const s = String(html || '');
  let pos = 0;
  while (pos < s.length) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) break;
    if (s.startsWith('<!--', lt)) {
      const cEnd = s.indexOf('-->', lt + 4);
      pos = cEnd === -1 ? s.length : cEnd + 3;
      continue;
    }
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) break;
    const nextCode = s.charCodeAt(lt + 1);
    if (nextCode !== 47 && nextCode !== 33 && nextCode !== 63) {
      let nameEnd = lt + 1;
      while (nameEnd < gt) {
        const c = s.charCodeAt(nameEnd);
        if (c === 47 || c === 62 || isHtmlSpace(c)) break;
        nameEnd += 1;
      }
      if (nameEnd > lt + 1) {
        const tagName = s.slice(lt + 1, nameEnd).toLowerCase();
        if (tagNamesSet.has(tagName)) {
          const openTag = s.slice(lt, gt + 1);
          const attrs = parseTagAttrsLinear(openTag);
          if (!predicateFn || predicateFn(attrs, tagName, openTag)) {
            return { start: lt, end: gt + 1, tagName, openTag, attrs };
          }
        }
      }
    }
    pos = gt + 1;
  }
  return null;
}

function hasClassToken(attrs, tokenOrSet) {
  const raw = String(attrs?.class || '').trim();
  if (!raw) return false;
  const parts = raw.toLowerCase().split(/\s+/);
  if (typeof tokenOrSet === 'string') return parts.includes(tokenOrSet.toLowerCase());
  return parts.some((p) => tokenOrSet.has(p));
}

function replaceOrAppendHeadTag(head, tagNamesSet, predicateFn, replacementHtml) {
  const hit = findTagSpanLinear(head, tagNamesSet, predicateFn);
  if (hit) {
    return `${head.slice(0, hit.start)}${replacementHtml}${head.slice(hit.end)}`;
  }
  const lead = head.endsWith('\n') ? '' : '\n';
  return `${head}${lead}  ${replacementHtml}\n`;
}

function removeHeadTagLinear(head, tagNamesSet, predicateFn) {
  let out = String(head || '');
  while (true) {
    const hit = findTagSpanLinear(out, tagNamesSet, predicateFn);
    if (!hit) break;
    out = `${out.slice(0, hit.start)}${out.slice(hit.end)}`;
  }
  return out;
}

function findMatchingCloseTagLinear(html, tagName, openEnd) {
  const s = String(html || '');
  const lower = s.toLowerCase();
  const openTok = `<${tagName}`;
  const closeTok = `</${tagName}`;
  let depth = 1;
  let pos = openEnd;
  while (pos < s.length) {
    const nextOpen = lower.indexOf(openTok, pos);
    const nextClose = lower.indexOf(closeTok, pos);
    if (nextClose === -1) return null;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      const nc = lower[nextOpen + openTok.length] || '';
      const oe = findTagEndLinear(s, nextOpen);
      if (oe === -1) return null;
      if ((!nc || /[\s/>]/.test(nc)) && !s.slice(nextOpen, oe + 1).endsWith('/>')) {
        depth += 1;
      }
      pos = oe + 1;
    } else {
      const nc = lower[nextClose + closeTok.length] || '';
      const ce = findTagEndLinear(s, nextClose);
      if (ce === -1) return null;
      if (!nc || /[\s>]/.test(nc)) {
        depth -= 1;
        if (depth === 0) {
          return { closeStart: nextClose, end: ce + 1 };
        }
      }
      pos = ce + 1;
    }
  }
  return null;
}

function replaceElementInnerLinear(html, tagNamesSet, predicateFn, buildReplacementFn) {
  const s = String(html || '');
  const hit = findTagSpanLinear(s, tagNamesSet, predicateFn);
  if (!hit || hit.openTag.endsWith('/>')) return s;
  const closeInfo = findMatchingCloseTagLinear(s, hit.tagName, hit.end);
  if (!closeInfo) return s;
  const inner = s.slice(hit.end, closeInfo.closeStart);
  const closeTag = s.slice(closeInfo.closeStart, closeInfo.end);
  const replacement = buildReplacementFn({ openTag: hit.openTag, attrs: hit.attrs, inner, closeTag });
  return `${s.slice(0, hit.start)}${replacement}${s.slice(closeInfo.end)}`;
}

function replaceAllElementsInnerLinear(html, tagNamesSet, predicateFn, buildReplacementFn) {
  const s = String(html || '');
  const out = [];
  const unclosedTags = new Set();
  let pos = 0;
  while (pos < s.length) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) {
      out.push(s.slice(pos));
      break;
    }
    if (s.startsWith('<!--', lt)) {
      const cEnd = s.indexOf('-->', lt + 4);
      const nextPos = cEnd === -1 ? s.length : cEnd + 3;
      out.push(s.slice(pos, nextPos));
      pos = nextPos;
      continue;
    }
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) {
      out.push(s.slice(pos));
      break;
    }
    const openTag = s.slice(lt, gt + 1);
    const m = openTag.match(/^<([a-zA-Z0-9-]+)(?=[\s/>])/);
    if (m) {
      const tagName = m[1].toLowerCase();
      if (tagNamesSet.has(tagName) && !unclosedTags.has(tagName) && !openTag.endsWith('/>')) {
        const attrs = parseTagAttrsLinear(openTag);
        if (!predicateFn || predicateFn(attrs, tagName, openTag)) {
          const closeInfo = findMatchingCloseTagLinear(s, tagName, gt + 1);
          if (closeInfo) {
            const inner = s.slice(gt + 1, closeInfo.closeStart);
            const closeTag = s.slice(closeInfo.closeStart, closeInfo.end);
            out.push(s.slice(pos, lt));
            out.push(buildReplacementFn({ openTag, attrs, inner, closeTag }));
            pos = closeInfo.end;
            continue;
          }
          unclosedTags.add(tagName);
        }
      }
    }
    out.push(s.slice(pos, gt + 1));
    pos = gt + 1;
  }
  return out.join('');
}

function stripScriptJsonLdLinear(head) {
  const s = String(head || '');
  const lower = s.toLowerCase();
  const out = [];
  let pos = 0;
  while (pos < s.length) {
    const idx = lower.indexOf('<script', pos);
    if (idx === -1) {
      out.push(s.slice(pos));
      break;
    }
    const nc = lower[idx + 7] || '';
    if (nc && !/[\s>]/.test(nc)) {
      out.push(s.slice(pos, idx + 7));
      pos = idx + 7;
      continue;
    }
    const gt = findTagEndLinear(s, idx);
    if (gt === -1) {
      out.push(s.slice(pos));
      break;
    }
    const openTag = s.slice(idx, gt + 1);
    const attrs = parseTagAttrsLinear(openTag);
    const closeIdx = lower.indexOf('</script', gt + 1);
    const closeGt = closeIdx !== -1 ? findTagEndLinear(s, closeIdx) : -1;
    if (closeIdx === -1 || closeGt === -1) {
      out.push(s.slice(pos));
      break;
    }
    if (String(attrs.type || '').toLowerCase().includes('ld+json')) {
      out.push(s.slice(pos, idx));
      pos = closeGt + 1;
    } else {
      out.push(s.slice(pos, closeGt + 1));
      pos = closeGt + 1;
    }
  }
  return out.join('');
}

function transformTagsBySpanLinear(src, tagName, transformFn) {
  const s = String(src || '');
  const lower = s.toLowerCase();
  const openTok = `<${tagName}`;
  const out = [];
  let pos = 0;
  while (pos < s.length) {
    const idx = lower.indexOf(openTok, pos);
    if (idx === -1) {
      out.push(s.slice(pos));
      break;
    }
    const nc = lower[idx + openTok.length] || '';
    if (nc && !/[\s/>]/.test(nc)) {
      out.push(s.slice(pos, idx + openTok.length));
      pos = idx + openTok.length;
      continue;
    }
    const gt = findTagEndLinear(s, idx);
    if (gt === -1) {
      out.push(s.slice(pos));
      break;
    }
    const closeInfo = findMatchingCloseTagLinear(s, tagName, gt + 1);
    if (!closeInfo) {
      out.push(s.slice(pos));
      break;
    }
    const block = s.slice(idx, closeInfo.end);
    out.push(s.slice(pos, idx));
    const replaced = transformFn(block);
    if (replaced === null) {
      let nextPos = closeInfo.end;
      while (nextPos < s.length && /\s/.test(s[nextPos])) nextPos += 1;
      pos = nextPos;
    } else {
      out.push(replaced);
      pos = closeInfo.end;
    }
  }
  return out.join('');
}

function stripTagsBySpanLinear(src, tagName, shouldRemoveFn) {
  return transformTagsBySpanLinear(src, tagName, (block) => (shouldRemoveFn(block) ? null : block));
}

function updateEmbedScriptLinear(html, { lang = 'en', pageId = null, slug = '' } = {}) {
  const out = String(html || '');
  const safeLang = /^[a-z]{2,5}$/i.test(String(lang || '')) ? String(lang).toLowerCase() : 'en';
  const hit = findTagSpanLinear(out, new Set(['script']), (attrs) =>
    /(?:^|\/)embed\.js(?:[?#]|$)/i.test(String(attrs.src || '').trim())
  );
  if (hit) {
    let updated = hit.openTag;
    if (pageId && hit.attrs['data-vyplo-page-id'] === undefined) {
      updated = setOrReplaceTagAttr(updated, 'data-vyplo-page-id', String(pageId));
    }
    if (slug && hit.attrs['data-vyplo-page-slug'] === undefined) {
      updated = setOrReplaceTagAttr(updated, 'data-vyplo-page-slug', String(slug));
    }
    return `${out.slice(0, hit.start)}${updated}${out.slice(hit.end)}`;
  }
  const pageIdAttr = pageId ? ` data-vyplo-page-id="${Number(pageId)}"` : '';
  const slugAttr = slug ? ` data-vyplo-page-slug="${escapeHtml(String(slug))}"` : '';
  const scriptTag = `<script src="/embed.js" data-vyplo-lang="${safeLang}"${pageIdAttr}${slugAttr} defer></script>`;
  const bodyCloseIdx = out.toLowerCase().lastIndexOf('</body>');
  if (bodyCloseIdx !== -1) {
    return `${out.slice(0, bodyCloseIdx)}  ${scriptTag}\n${out.slice(bodyCloseIdx)}`;
  }
  return `${out}\n${scriptTag}\n`;
}

/**
 * Linear-time O(n) readable block extractor (headings & paragraphs) for SEO Score, FTS5 search & `/llms.txt`.
 */
function extractReadableBlocksLinear(html) {
  const s = String(html || '');
  const lower = s.toLowerCase();
  const bodyOpenIdx = lower.indexOf('<body');
  let pos = 0;
  if (bodyOpenIdx !== -1) {
    const bodyOpenEnd = findTagEndLinear(s, bodyOpenIdx);
    if (bodyOpenEnd !== -1) pos = bodyOpenEnd + 1;
  }

  const blocks = [];
  const unclosedTags = new Set();
  const len = s.length;

  while (pos < len && blocks.length < 80) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) break;
    if (s.startsWith('<!--', lt)) {
      const endC = s.indexOf('-->', lt + 4);
      pos = endC === -1 ? len : endC + 3;
      continue;
    }
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) break;
    const rawTag = s.slice(lt, gt + 1);
    const m = rawTag.match(/^<\s*(\/?)\s*([a-zA-Z0-9-]+)/);
    if (!m || m[1] === '/') {
      pos = gt + 1;
      continue;
    }
    const tag = m[2].toLowerCase();

    if (SKIP_SUBTREE_TAGS.has(tag)) {
      if (rawTag.endsWith('/>')) {
        pos = gt + 1;
      } else {
        const closeIdx = lower.indexOf(`</${tag}`, gt + 1);
        if (closeIdx === -1) {
          pos = gt + 1;
        } else {
          const closeGt = findTagEndLinear(s, closeIdx);
          pos = closeGt === -1 ? len : closeGt + 1;
        }
      }
      continue;
    }

    if (!READABLE_TAGS.has(tag) || rawTag.endsWith('/>') || unclosedTags.has(tag)) {
      pos = gt + 1;
      continue;
    }

    let depth = 1;
    let cursor = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;
    while (cursor < len) {
      const nextLt = s.indexOf('<', cursor);
      if (nextLt === -1) break;
      if (s.startsWith('<!--', nextLt)) {
        const cEnd = s.indexOf('-->', nextLt + 4);
        cursor = cEnd === -1 ? len : cEnd + 3;
        continue;
      }
      const nextGt = findTagEndLinear(s, nextLt);
      if (nextGt === -1) break;
      const nRaw = s.slice(nextLt, nextGt + 1);
      const nm = nRaw.match(/^<\s*(\/?)\s*([a-zA-Z0-9-]+)/);
      if (nm && nm[2].toLowerCase() === tag) {
        if (nm[1] === '/') {
          depth -= 1;
          if (depth === 0) {
            closeStart = nextLt;
            closeEnd = nextGt + 1;
            break;
          }
        } else if (!nRaw.endsWith('/>')) {
          depth += 1;
        }
      }
      cursor = nextGt + 1;
    }

    if (closeStart === -1) {
      unclosedTags.add(tag);
      pos = gt + 1;
      continue;
    }

    const text = stripTagsLinear(s.slice(gt + 1, closeStart));
    if (text) blocks.push({ tag, text });
    pos = closeEnd;
  }

  return blocks;
}

/**
 * Extracts SEO metadata, JSON-LD, title, subtitle & clean readable body from a static HTML file.
 */
export function extractStaticPageMetadata(html, relPath = 'index.html') {
  const s = String(html || '');
  const lower = s.toLowerCase();

  let seoTitle = '';
  const tOpen = lower.indexOf('<title');
  if (tOpen !== -1) {
    const tGt = findTagEndLinear(s, tOpen);
    const tClose = tGt !== -1 ? lower.indexOf('</title>', tGt + 1) : -1;
    if (tClose !== -1) seoTitle = stripTagsLinear(s.slice(tGt + 1, tClose)).slice(0, 260);
  }

  let seoDescription = '';
  let canonicalUrl = '';
  let robotsIndex = 1;
  let robotsFollow = 1;
  let pos = 0;
  const headEnd = lower.indexOf('</head>');
  const scanLimit = headEnd !== -1 ? headEnd : Math.min(s.length, 32000);

  while (pos < scanLimit) {
    const lt = s.indexOf('<', pos);
    if (lt === -1 || lt >= scanLimit) break;
    if (s.startsWith('<!--', lt)) {
      const cEnd = s.indexOf('-->', lt + 4);
      pos = cEnd === -1 ? scanLimit : cEnd + 3;
      continue;
    }
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) break;
    const raw = s.slice(lt, gt + 1);
    const lowRaw = raw.toLowerCase();
    if (lowRaw.startsWith('<meta')) {
      const a = parseTagAttrsLinear(raw);
      const name = String(a.name || a.property || '').toLowerCase();
      if (name === 'description' && a.content && !seoDescription) {
        seoDescription = a.content.trim().slice(0, 320);
      } else if (name === 'robots' && a.content) {
        const rc = a.content.toLowerCase();
        if (rc.includes('noindex')) robotsIndex = 0;
        if (rc.includes('nofollow')) robotsFollow = 0;
      }
    } else if (lowRaw.startsWith('<link')) {
      const a = parseTagAttrsLinear(raw);
      if (String(a.rel || '').toLowerCase() === 'canonical' && a.href && !canonicalUrl) {
        canonicalUrl = a.href.trim().slice(0, 500);
      }
    }
    pos = gt + 1;
  }

  const jsonLdBlocks = [];
  let jPos = 0;
  while (jPos < s.length) {
    const sIdx = lower.indexOf('<script', jPos);
    if (sIdx === -1) break;
    const sGt = findTagEndLinear(s, sIdx);
    if (sGt === -1) break;
    const sClose = lower.indexOf('</script>', sGt + 1);
    if (sClose === -1) break;
    const openRaw = s.slice(sIdx, sGt + 1);
    const attrs = parseTagAttrsLinear(openRaw);
    if (String(attrs.type || '').toLowerCase().includes('ld+json')) {
      const rawJson = s.slice(sGt + 1, sClose).trim();
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          if (parsed && typeof parsed === 'object') jsonLdBlocks.push(parsed);
        } catch {}
      }
    }
    jPos = sClose + 9;
  }

  let schemaType = 'WebPage';
  let schemaDataJson = '{}';
  if (jsonLdBlocks.length === 1) {
    schemaType = 'Custom';
    schemaDataJson = JSON.stringify({ custom_json: JSON.stringify(jsonLdBlocks[0], null, 2) });
  } else if (jsonLdBlocks.length > 1) {
    schemaType = 'Custom';
    schemaDataJson = JSON.stringify({
      custom_json: JSON.stringify({ '@context': 'https://schema.org', '@graph': jsonLdBlocks }, null, 2),
    });
  }

  const blocks = extractReadableBlocksLinear(s);
  const firstH1 = blocks.find((b) => b.tag === 'h1');
  const firstP = blocks.find((b) => b.tag === 'p' && b.text.length >= 15);
  const cleanTitle = (firstH1?.text || seoTitle || relPathToSlug(relPath)).slice(0, 200);
  const subtitle = (firstP?.text || seoDescription || '').slice(0, 300);

  const bodyParts = [];
  for (const blk of blocks) {
    if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(blk.tag)) {
      bodyParts.push(`<${blk.tag}>${escapeHtml(blk.text)}</${blk.tag}>`);
    } else {
      bodyParts.push(`<p>${escapeHtml(blk.text)}</p>`);
    }
  }
  const bodyHtml = bodyParts.join('\n');
  const bodyText = stripTagsLinear(bodyHtml);

  return {
    relPath,
    publicUrl: relPathToPublicUrl(relPath),
    slug: relPathToSlug(relPath),
    title: cleanTitle,
    subtitle,
    summary: seoDescription || subtitle.slice(0, 240),
    seoTitle,
    seoDescription,
    canonicalUrl,
    robotsIndex,
    robotsFollow,
    schemaType,
    schemaDataJson,
    bodyHtml,
    bodyText,
  };
}

function filterAnalyticsForHtmlLower(analytics, htmlLower) {
  if (!analytics || typeof analytics !== 'object') return null;
  const filtered = {};
  if (
    analytics.consent_mode_v2 === true &&
    !htmlLower.includes('data-vyplo-analytics="consent-v2"') &&
    !htmlLower.includes('vyplo-consent')
  ) {
    filtered.consent_mode_v2 = true;
  }
  if (
    analytics.gtm_id &&
    !htmlLower.includes('data-vyplo-analytics="gtm"') &&
    !htmlLower.includes('googletagmanager.com/gtm.js') &&
    !htmlLower.includes('gtm.js?id=')
  ) {
    filtered.gtm_id = analytics.gtm_id;
  }
  if (
    analytics.ga4_id &&
    !htmlLower.includes('data-vyplo-analytics="ga4"') &&
    !htmlLower.includes('gtag/js?id=g-')
  ) {
    filtered.ga4_id = analytics.ga4_id;
  }
  if (
    analytics.plausible_domain &&
    !htmlLower.includes('data-vyplo-analytics="plausible"') &&
    !htmlLower.includes('plausible.io/js/')
  ) {
    filtered.plausible_domain = analytics.plausible_domain;
  }
  if (
    analytics.gsc_verification &&
    !htmlLower.includes('data-vyplo-analytics="gsc"') &&
    !htmlLower.includes('google-site-verification')
  ) {
    filtered.gsc_verification = analytics.gsc_verification;
  }
  if (
    analytics.meta_pixel_id &&
    !htmlLower.includes('data-vyplo-analytics="meta-pixel"') &&
    !htmlLower.includes('fbevents.js')
  ) {
    filtered.meta_pixel_id = analytics.meta_pixel_id;
  }
  if (
    analytics.tiktok_pixel_id &&
    !htmlLower.includes('data-vyplo-analytics="tiktok-pixel"') &&
    !htmlLower.includes('analytics.tiktok.com/i18n/pixel')
  ) {
    filtered.tiktok_pixel_id = analytics.tiktok_pixel_id;
  }
  if (
    analytics.snapchat_pixel_id &&
    !htmlLower.includes('data-vyplo-analytics="snapchat-pixel"') &&
    !htmlLower.includes('sc-static.net/scevent.min.js')
  ) {
    filtered.snapchat_pixel_id = analytics.snapchat_pixel_id;
  }
  return filtered;
}

function appendFilteredAnalyticsToHead(head, htmlLower, analytics) {
  if (!analytics || typeof analytics !== 'object') return head;
  const tags = renderAnalyticsHeadTags(filterAnalyticsForHtmlLower(analytics, htmlLower), false);
  if (!tags) return head;
  const lead = head.endsWith('\n') ? '' : '\n';
  return `${head}${lead}  ${tags}\n`;
}

function applyHeadSeoOverlay(html, { translationRow, defaultJsonLd = null, robotsDirective = '', analytics = null }) {
  let out = String(html || '');
  const lower = out.toLowerCase();
  const headCloseIdx = lower.indexOf('</head>');
  if (headCloseIdx === -1) return out;

  let head = out.slice(0, headCloseIdx);
  const tail = out.slice(headCloseIdx);

  const seoTitle = String(translationRow?.seo_title || '').trim();
  if (seoTitle) {
    const safeT = escapeHtml(seoTitle);
    const hLow = head.toLowerCase();
    const tOpen = hLow.indexOf('<title');
    if (tOpen !== -1) {
      const tGt = findTagEndLinear(head, tOpen);
      const tClose = tGt !== -1 ? hLow.indexOf('</title>', tGt + 1) : -1;
      if (tClose !== -1) {
        head = `${head.slice(0, tGt + 1)}${safeT}${head.slice(tClose)}`;
      }
    } else {
      head += `\n  <title>${safeT}</title>\n`;
    }
  }

  const seoDesc = String(translationRow?.seo_description || '').trim();
  if (seoDesc) {
    const safeDesc = escapeHtml(seoDesc);
    head = replaceOrAppendHeadTag(
      head,
      new Set(['meta']),
      (a) => String(a.name || '').toLowerCase() === 'description',
      `<meta name="description" content="${safeDesc}">`
    );
  }

  const rawCanon = String(translationRow?.canonical_url || '').trim();
  const safeCanon = rawCanon ? sanitizeSafeLinkUrl(rawCanon) : '';
  if (safeCanon && /^https?:\/\//i.test(safeCanon)) {
    head = replaceOrAppendHeadTag(
      head,
      new Set(['link']),
      (a) => String(a.rel || '').toLowerCase().split(/\s+/).includes('canonical'),
      `<link rel="canonical" href="${escapeHtml(safeCanon)}">`
    );
  }

  const explicitRobots = String(robotsDirective || '').trim().slice(0, 120);
  if (explicitRobots) {
    head = replaceOrAppendHeadTag(
      head,
      new Set(['meta']),
      (a) => String(a.name || '').toLowerCase() === 'robots',
      `<meta name="robots" content="${escapeHtml(explicitRobots)}">`
    );
  } else {
    const rIndex = translationRow?.robots_index;
    const rFollow = translationRow?.robots_follow;
    const rNoImage = translationRow?.robots_noimageindex;
    if (rIndex === 0 || rFollow === 0 || rNoImage === 1) {
      const directives = [
        rIndex === 0 ? 'noindex' : 'index',
        rFollow === 0 ? 'nofollow' : 'follow',
        ...(rNoImage === 1 ? ['noimageindex'] : []),
      ].join(', ');
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'robots',
        `<meta name="robots" content="${directives}">`
      );
    }
  }

  if (defaultJsonLd && typeof defaultJsonLd === 'object') {
    head = stripScriptJsonLdLinear(head);
    head += `\n  <script type="application/ld+json" data-vyplo-schema="ssr">${escapeJsonLdScript(defaultJsonLd)}</script>\n`;
  } else if (translationRow?.schema_type === 'Custom' && translationRow?.schema_data_json) {
    try {
      const sd = JSON.parse(translationRow.schema_data_json);
      if (sd && typeof sd.custom_json === 'string' && sd.custom_json.trim()) {
        const parsedCustom = JSON.parse(sd.custom_json);
        if (parsedCustom && typeof parsedCustom === 'object') {
          head = stripScriptJsonLdLinear(head);
          head += `\n  <script type="application/ld+json" data-vyplo-schema="custom">${escapeJsonLdScript(parsedCustom)}</script>\n`;
        }
      }
    } catch {}
  }

  head = appendFilteredAnalyticsToHead(head, lower, analytics);

  return head + tail;
}

/**
 * Applies lightweight SSR `<head>` SEO/JSON-LD overlay & `/embed.js` page identity to a static HTML file.
 * Never mutates the client's `<body>` layout or HTML files on disk.
 */
export function applyStaticPageOverlay(
  html,
  {
    pageRow = null,
    translationRow = null,
    lang = 'en',
    injectEmbed = true,
    defaultJsonLd = null,
    robotsDirective = '',
    analytics = null,
  } = {}
) {
  let out = applyHeadSeoOverlay(html, { translationRow, defaultJsonLd, robotsDirective, analytics });

  if (injectEmbed) {
    out = updateEmbedScriptLinear(out, {
      lang,
      pageId: pageRow?.id || null,
      slug: String(translationRow?.slug || '').trim(),
    });
  }

  return out;
}

/**
 * Injects full server-side SEO `<head>` metadata (`<title>`, meta description, canonical,
 * robots, Open Graph, favicon, JSON-LD) + route hints (`vyplo-route`, `vyplo-slug`, `vyplo-lang`)
 * + `/embed.js` into a user-owned `./frontend/*.html` shell without touching `<body>` markup.
 */
export function applyDynamicFrontendHeadOverlay(
  html,
  {
    title = '',
    description = '',
    canonicalUrl = '',
    ogImage = '',
    robots = '',
    jsonLd = null,
    routeType = 'home',
    slug = '',
    lang = 'en',
    pageId = null,
    siteIcon = '',
    injectEmbed = true,
    analytics = null,
  } = {}
) {
  let out = String(html || '');
  const lower = out.toLowerCase();
  const headCloseIdx = lower.indexOf('</head>');
  if (headCloseIdx !== -1) {
    let head = out.slice(0, headCloseIdx);
    const tail = out.slice(headCloseIdx);

    const safeTitle = String(title || '').trim().slice(0, 260);
    if (safeTitle) {
      const escT = escapeHtml(safeTitle);
      const hLow = head.toLowerCase();
      const tOpen = hLow.indexOf('<title');
      if (tOpen !== -1) {
        const tGt = findTagEndLinear(head, tOpen);
        const tClose = tGt !== -1 ? hLow.indexOf('</title>', tGt + 1) : -1;
        if (tClose !== -1) {
          head = `${head.slice(0, tGt + 1)}${escT}${head.slice(tClose)}`;
        }
      } else {
        head += `\n  <title>${escT}</title>\n`;
      }
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.property || '').toLowerCase() === 'og:title',
        `<meta property="og:title" content="${escT}">`
      );
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'twitter:title',
        `<meta name="twitter:title" content="${escT}">`
      );
    }

    const safeDesc = String(description || '').trim().slice(0, 320);
    if (safeDesc) {
      const escD = escapeHtml(safeDesc);
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'description',
        `<meta name="description" content="${escD}">`
      );
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.property || '').toLowerCase() === 'og:description',
        `<meta property="og:description" content="${escD}">`
      );
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'twitter:description',
        `<meta name="twitter:description" content="${escD}">`
      );
    }

    const rawCanon = String(canonicalUrl || '').trim();
    const safeCanon = rawCanon ? sanitizeSafeLinkUrl(rawCanon) : '';
    if (safeCanon && /^https?:\/\//i.test(safeCanon)) {
      const escC = escapeHtml(safeCanon);
      head = replaceOrAppendHeadTag(
        head,
        new Set(['link']),
        (a) => String(a.rel || '').toLowerCase().split(/\s+/).includes('canonical'),
        `<link rel="canonical" href="${escC}">`
      );
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.property || '').toLowerCase() === 'og:url',
        `<meta property="og:url" content="${escC}">`
      );
    }

    const ogTypeVal = routeType === 'post' ? 'article' : 'website';
    head = replaceOrAppendHeadTag(
      head,
      new Set(['meta']),
      (a) => String(a.property || '').toLowerCase() === 'og:type',
      `<meta property="og:type" content="${ogTypeVal}">`
    );

    const rawOg = String(ogImage || '').trim();
    const safeOg = rawOg ? sanitizeSafeLinkUrl(rawOg) : '';
    if (safeOg && (/^https?:\/\//i.test(safeOg) || safeOg.startsWith('/'))) {
      const escOg = escapeHtml(safeOg);
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.property || '').toLowerCase() === 'og:image',
        `<meta property="og:image" content="${escOg}">`
      );
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'twitter:image',
        `<meta name="twitter:image" content="${escOg}">`
      );
    } else if (routeType === 'post') {
      head = removeHeadTagLinear(
        head,
        new Set(['meta']),
        (a) => {
          const prop = String(a.property || '').toLowerCase();
          const nm = String(a.name || '').toLowerCase();
          return prop === 'og:image' || nm === 'twitter:image';
        }
      );
    }

    const safeRobots = String(robots || '').trim().slice(0, 120);
    if (safeRobots) {
      const escR = escapeHtml(safeRobots);
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'robots',
        `<meta name="robots" content="${escR}">`
      );
    }

    const rawIcon = String(siteIcon || '').trim();
    const safeIcon = rawIcon ? sanitizeSafeLinkUrl(rawIcon) : '';
    const isSafeIconHref = Boolean(safeIcon && (/^https?:\/\//i.test(safeIcon) || safeIcon.startsWith('/')));
    if (
      isSafeIconHref &&
      !findTagSpanLinear(head, new Set(['link']), (a) => String(a.rel || '').toLowerCase().includes('icon'))
    ) {
      head += `  <link rel="icon" href="${escapeHtml(safeIcon)}">\n`;
    }

    const safeLang = /^[a-z]{2,5}$/i.test(String(lang || '')) ? String(lang).toLowerCase() : 'en';
    const safeRoute = ['home', 'post', 'page', 'category', 'tag'].includes(routeType) ? routeType : 'home';
    const setMeta = (name, val) => {
      const escV = escapeHtml(String(val || ''));
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === name.toLowerCase(),
        `<meta name="${name}" content="${escV}">`
      );
    };
    setMeta('vyplo-route', safeRoute);
    if (slug) setMeta('vyplo-slug', slug);
    setMeta('vyplo-lang', safeLang);

    if (jsonLd && typeof jsonLd === 'object') {
      head = stripScriptJsonLdLinear(head);
      head += `  <script type="application/ld+json" data-vyplo-schema="ssr">${escapeJsonLdScript(jsonLd)}</script>\n`;
    }

    head = appendFilteredAnalyticsToHead(head, lower, analytics);

    out = head + tail;
  }

  if (injectEmbed) {
    out = updateEmbedScriptLinear(out, { lang, pageId, slug });
  }

  return out;
}

// ============================================================================
// Universal Static HTML Blog SSR Helpers (Shell Inheritance, Hub Cards, Sitemap)
// ============================================================================

function findBalancedTagSpan(html, tagName, classPattern = null) {
  const src = String(html || '');
  const lower = src.toLowerCase();
  const openTok = `<${tagName}`;
  const closeTok = `</${tagName}`;
  let searchPos = 0;

  while (searchPos < src.length) {
    const start = lower.indexOf(openTok, searchPos);
    if (start === -1) return null;
    const nextCh = lower[start + openTok.length] || '';
    if (nextCh && !/[\s/>]/.test(nextCh)) {
      searchPos = start + openTok.length;
      continue;
    }
    const openEnd = findTagEndLinear(src, start);
    if (openEnd === -1) return null;
    const openTag = src.slice(start, openEnd + 1);

    if (classPattern) {
      const attrs = parseTagAttrsLinear(openTag);
      if (!classPattern.test(String(attrs.class || ''))) {
        searchPos = openEnd + 1;
        continue;
      }
    }

    let depth = 1;
    let pos = openEnd + 1;
    while (pos < src.length && depth > 0) {
      const nextOpen = lower.indexOf(openTok, pos);
      const nextClose = lower.indexOf(closeTok, pos);
      if (nextClose === -1) return null;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const nc = lower[nextOpen + openTok.length] || '';
        const oe = findTagEndLinear(src, nextOpen);
        if (oe === -1) return null;
        if ((!nc || /[\s/>]/.test(nc)) && !src.slice(nextOpen, oe + 1).endsWith('/>')) depth += 1;
        pos = oe + 1;
      } else {
        const ce = findTagEndLinear(src, nextClose);
        if (ce === -1) return null;
        depth -= 1;
        if (depth === 0) {
          return { start, openEnd, closeStart: nextClose, end: ce + 1 };
        }
        pos = ce + 1;
      }
    }
    return null;
  }
  return null;
}

function buildStaticBlogTocAndBody(bodyHtml) {
  const s = String(bodyHtml || '');
  const lower = s.toLowerCase();
  const headings = [];
  const usedIds = new Set();
  const out = [];
  let pos = 0;

  while (pos < s.length) {
    const idx = lower.indexOf('<h2', pos);
    if (idx === -1) {
      out.push(s.slice(pos));
      break;
    }
    const nc = lower[idx + 3] || '';
    if (nc && !/[\s>]/.test(nc)) {
      out.push(s.slice(pos, idx + 3));
      pos = idx + 3;
      continue;
    }
    const gt = findTagEndLinear(s, idx);
    if (gt === -1) {
      out.push(s.slice(pos));
      break;
    }
    const closeIdx = lower.indexOf('</h2', gt + 1);
    const closeGt = closeIdx !== -1 ? findTagEndLinear(s, closeIdx) : -1;
    if (closeIdx === -1 || closeGt === -1) {
      out.push(s.slice(pos, gt + 1));
      pos = gt + 1;
      continue;
    }
    const openTag = s.slice(idx, gt + 1);
    const inner = s.slice(gt + 1, closeIdx);
    const closeTag = s.slice(closeIdx, closeGt + 1);
    const plain = stripTagsLinear(inner).trim();
    out.push(s.slice(pos, idx));
    if (!plain) {
      out.push(s.slice(idx, closeGt + 1));
      pos = closeGt + 1;
      continue;
    }
    const attrs = parseTagAttrsLinear(openTag);
    let hid = String(attrs.id || '').trim();
    if (!hid) {
      hid =
        plain
          .toLowerCase()
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 60) || `section-${headings.length + 1}`;
    }
    let uniq = hid;
    let n = 2;
    while (usedIds.has(uniq)) uniq = `${hid}-${n++}`;
    usedIds.add(uniq);
    headings.push({ id: uniq, text: plain });
    if (attrs.id) {
      out.push(s.slice(idx, closeGt + 1));
    } else {
      const updatedOpen = setOrReplaceTagAttr(openTag, 'id', uniq);
      out.push(`${updatedOpen}${inner}${closeTag}`);
    }
    pos = closeGt + 1;
  }

  return { headings, bodyHtml: out.join('') };
}

function formatStaticBlogDisplayDate(rawDate, lang = 'en') {
  const s = String(rawDate || '').trim();
  if (!s) return { iso: '', label: '' };
  const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + (s.length <= 10 ? 'T00:00:00Z' : 'Z'));
  if (Number.isNaN(d.getTime())) return { iso: s.slice(0, 10), label: s.slice(0, 10) };
  const iso = d.toISOString().slice(0, 10);
  try {
    const label = new Intl.DateTimeFormat(lang || 'en', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(d);
    return { iso, label };
  } catch {
    return { iso, label: iso };
  }
}

function computeAuthorInitials(name) {
  const parts = String(name || 'A')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'A';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Portable zero-dependency FNV-1a 32-bit hex fingerprint for detecting edits
 * to imported static HTML blog posts even within the same SQLite timestamp second.
 */
export function computeStaticBlogFingerprint({
  title = '',
  summary = '',
  body_html = '',
  seo_title = '',
  seo_description = '',
  canonical_url = '',
  robots_index = 1,
  schema_data_json = '',
} = {}) {
  const src = [
    String(title || ''),
    String(summary || ''),
    String(body_html || ''),
    String(seo_title || ''),
    String(seo_description || ''),
    String(canonical_url || ''),
    String(robots_index === 0 ? 0 : 1),
    String(schema_data_json || ''),
  ].join('\u0000');
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i += 1) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${src.length}`;
}

const STATIC_BLOG_I18N = {
  en: { untitled: 'Untitled', blog: 'Blog', editorial_team: 'Editorial Team', min_read: 'min read', read_more: 'Read \u2192' },
  fr: { untitled: 'Sans titre', blog: 'Blog', editorial_team: 'Équipe éditoriale', min_read: 'min de lecture', read_more: 'Lire \u2192' },
  ar: { untitled: 'بدون عنوان', blog: 'المدونة', editorial_team: 'فريق التحرير', min_read: 'دقيقة قراءة', read_more: 'اقرأ \u2190' },
  es: { untitled: 'Sin título', blog: 'Blog', editorial_team: 'Equipo editorial', min_read: 'min de lectura', read_more: 'Leer \u2192' },
  pt: { untitled: 'Sem título', blog: 'Blog', editorial_team: 'Equipe editorial', min_read: 'min de leitura', read_more: 'Ler \u2192' },
  zh: { untitled: '无标题', blog: '博客', editorial_team: '编辑团队', min_read: '分钟阅读', read_more: '阅读 \u2192' },
  ja: { untitled: '無題', blog: 'ブログ', editorial_team: '編集部', min_read: '分で読了', read_more: '読む \u2192' },
  de: { untitled: 'Ohne Titel', blog: 'Blog', editorial_team: 'Redaktion', min_read: 'Min. Lesezeit', read_more: 'Lesen \u2192' },
};

function getStaticBlogI18n(lang) {
  const code = String(lang || 'en').trim().toLowerCase().slice(0, 2);
  return Object.prototype.hasOwnProperty.call(STATIC_BLOG_I18N, code) ? STATIC_BLOG_I18N[code] : STATIC_BLOG_I18N.en;
}

/**
 * Renders a Vyplo blog post (newly created or edited) inside a static HTML site's own
 * article shell (inheriting 100% of its CSS, header, footer, dark/light toggle & TOC sidebar).
 */
export function renderStaticBlogPostFromShell(
  shellHtml,
  {
    post = {},
    translation = {},
    categoryName = '',
    authorName = '',
    siteName = '',
    canonicalUrl = '',
    lang = 'en',
    jsonLd = null,
    robots = '',
    analytics = null,
  } = {}
) {
  let out = String(shellHtml || '');
  const st = getStaticBlogI18n(lang);
  const title = String(translation.title || st.untitled).trim();
  const seoTitle = String(translation.seo_title || (siteName ? `${title} | ${siteName}` : title)).trim();
  const summary = String(translation.summary || translation.seo_description || '').trim();
  const seoDesc = String(translation.seo_description || summary).trim();
  const slug = String(translation.slug || '').trim();
  const cleanCat = String(categoryName || st.blog).trim();
  const cleanAuthor = String(authorName || siteName || st.editorial_team).trim();
  const dateInfo = formatStaticBlogDisplayDate(post.published_at || post.created_at || new Date().toISOString(), lang);
  const sanitizedBodyHtml = sanitizeHtml(translation.body_html || '<p></p>');
  const plainBody = stripTagsLinear(sanitizedBodyHtml);
  const cjkChars = (plainBody.match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length;
  const wordCount = plainBody.split(/\s+/).filter(Boolean).length;
  const readMins = Math.max(1, cjkChars > 40 ? Math.round(cjkChars / 400) : Math.round(wordCount / 200));

  const rawCanonInput = String(canonicalUrl || '').trim();
  const safeCanonCandidate = rawCanonInput ? sanitizeSafeLinkUrl(rawCanonInput) : '';
  const safeCanonicalUrl = safeCanonCandidate && /^https?:\/\//i.test(safeCanonCandidate) ? safeCanonCandidate : '';

  // 1. Clean stale JSON-LD & social meta tags in <head> before injecting fresh SSR metadata
  const headClose = out.toLowerCase().indexOf('</head>');
  if (headClose !== -1) {
    let head = stripScriptJsonLdLinear(out.slice(0, headClose));
    if (safeCanonicalUrl) {
      const escUrl = escapeHtml(safeCanonicalUrl);
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.property || '').toLowerCase() === 'og:url',
        `<meta property="og:url" content="${escUrl}">`
      );
    }
    if (seoTitle) {
      const escT = escapeHtml(seoTitle);
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'twitter:title',
        `<meta name="twitter:title" content="${escT}">`
      );
    }
    if (seoDesc) {
      const escD = escapeHtml(seoDesc);
      head = replaceOrAppendHeadTag(
        head,
        new Set(['meta']),
        (a) => String(a.name || '').toLowerCase() === 'twitter:description',
        `<meta name="twitter:description" content="${escD}">`
      );
    }
    out = head + out.slice(headClose);
  }

  // 2. Replace breadcrumb current title
  out = replaceElementInnerLinear(
    out,
    new Set(['span']),
    (a) => hasClassToken(a, 'current'),
    ({ openTag, closeTag }) => `${openTag}${escapeHtml(title)}${closeTag}`
  );

  // 3. Build TOC headings & replace TOC lists (desktop & mobile) if present in shell
  const { headings, bodyHtml: bodyWithIds } = buildStaticBlogTocAndBody(sanitizedBodyHtml);
  const tocClasses = new Set(['toc-list', 'blog-toc-list', 'blog-toc-mobile-list']);
  out = replaceAllElementsInnerLinear(
    out,
    new Set(['ul', 'ol']),
    (a) => hasClassToken(a, tocClasses),
    ({ openTag, closeTag }) => {
      if (headings.length === 0) return `${openTag}${closeTag}`;
      const tocItems = headings
        .map((h) => `          <li><a href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a></li>`)
        .join('\n');
      return `${openTag}\n${tocItems}\n        ${closeTag}`;
    }
  );

  // 4. Update article header metadata (category, date, read-time, h1, excerpt/standfirst, author)
  out = replaceElementInnerLinear(
    out,
    new Set(['span', 'a', 'div']),
    (a) => hasClassToken(a, new Set(['article-category', 'post-category', 'blog-cat-badge', 'category-badge'])),
    ({ openTag, closeTag }) => `${openTag}${escapeHtml(cleanCat)}${closeTag}`
  );
  if (dateInfo.iso) {
    const explicitTimeClasses = new Set(['article-date', 'post-date']);
    const explicitTimeHit = findTagSpanLinear(
      out,
      new Set(['time']),
      (a) => hasClassToken(a, explicitTimeClasses)
    );
    if (explicitTimeHit) {
      out = replaceElementInnerLinear(
        out,
        new Set(['time']),
        (a) => hasClassToken(a, explicitTimeClasses),
        ({ openTag, closeTag }) => {
          const updatedOpen = setOrReplaceTagAttr(openTag, 'datetime', dateInfo.iso);
          return `${updatedOpen}${escapeHtml(dateInfo.label)}${closeTag}`;
        }
      );
    } else {
      out = updateFirstTimeInsideHeaderLinear(out, dateInfo);
    }
  }
  out = replaceElementInnerLinear(
    out,
    new Set(['span']),
    (a) => hasClassToken(a, new Set(['article-read-time', 'read-time', 'post-read-time', 'blog-read-time'])),
    ({ openTag, closeTag }) => `${openTag}${readMins} ${escapeHtml(st.min_read)}${closeTag}`
  );
  out = replaceElementInnerLinear(
    out,
    new Set(['h1']),
    null,
    ({ openTag, closeTag }) => `${openTag}${escapeHtml(title)}${closeTag}`
  );
  out = replaceElementInnerLinear(
    out,
    new Set(['p']),
    (a) => hasClassToken(a, new Set(['article-excerpt', 'post-excerpt', 'article-standfirst', 'post-standfirst'])),
    ({ openTag, closeTag }) => `${openTag}${escapeHtml(summary)}${closeTag}`
  );
  out = replaceElementInnerLinear(
    out,
    new Set(['div', 'span', 'p']),
    (a) => hasClassToken(a, new Set(['author-name', 'article-author-name'])),
    ({ openTag, closeTag }) => `${openTag}${escapeHtml(cleanAuthor)}${closeTag}`
  );
  out = replaceElementInnerLinear(
    out,
    new Set(['div']),
    (a) => hasClassToken(a, 'author-avatar'),
    ({ openTag, closeTag }) => `${openTag}${escapeHtml(computeAuthorInitials(cleanAuthor))}${closeTag}`
  );

  // 5. Replace balanced semantic prose container (div or section), or safely preserve <header> inside <article>
  const bodyClassRe =
    /\b(?:article-body|article-prose|post-content|post-body|post-prose|entry-content|entry-prose|article-content|blog-content|blog-prose|prose)\b/i;
  const bodySpan =
    findBalancedTagSpan(out, 'div', bodyClassRe) ||
    findBalancedTagSpan(out, 'section', bodyClassRe);
  if (bodySpan) {
    out = `${out.slice(0, bodySpan.openEnd + 1)}\n${bodyWithIds}\n        ${out.slice(bodySpan.closeStart)}`;
  } else {
    const artSpan = findBalancedTagSpan(out, 'article', null);
    if (artSpan) {
      const artInner = out.slice(artSpan.openEnd + 1, artSpan.closeStart);
      const headerInArt = findBalancedTagSpan(artInner, 'header', null);
      if (headerInArt) {
        const keptPrefix = artInner.slice(0, headerInArt.end);
        out = `${out.slice(0, artSpan.openEnd + 1)}${keptPrefix}\n${bodyWithIds}\n${out.slice(artSpan.closeStart)}`;
      } else {
        out = `${out.slice(0, artSpan.openEnd + 1)}\n<h1>${escapeHtml(title)}</h1>\n${bodyWithIds}\n${out.slice(artSpan.closeStart)}`;
      }
    }
  }

  // 6. Inject fresh SSR <head> SEO, canonical, OG, JSON-LD @graph & Vyplo /embed.js
  let resolvedRobots = String(robots || '').trim();
  if (!resolvedRobots) {
    const robotsParts = [
      translation.robots_index === 0 ? 'noindex' : 'index',
      translation.robots_follow === 0 ? 'nofollow' : 'follow',
      ...(translation.robots_noimageindex === 1 ? ['noimageindex'] : []),
    ];
    resolvedRobots = robotsParts.join(', ');
  }
  return applyDynamicFrontendHeadOverlay(out, {
    title: seoTitle,
    description: seoDesc,
    canonicalUrl: safeCanonicalUrl,
    ogImage: String(translation.og_image_url || post.featured_image_url || '').trim(),
    robots: resolvedRobots,
    lang,
    routeType: 'post',
    slug,
    pageId: post.id || null,
    jsonLd,
    injectEmbed: true,
    analytics,
  });
}

function updateFirstTimeInsideHeaderLinear(html, dateInfo) {
  const s = String(html || '');
  const lower = s.toLowerCase();
  const openTok = '<header';
  let pos = 0;
  while (pos < s.length) {
    const idx = lower.indexOf(openTok, pos);
    if (idx === -1) break;
    const nc = lower[idx + openTok.length] || '';
    if (nc && !/[\s/>]/.test(nc)) {
      pos = idx + openTok.length;
      continue;
    }
    const gt = findTagEndLinear(s, idx);
    if (gt === -1) break;
    const closeInfo = findMatchingCloseTagLinear(s, 'header', gt + 1);
    if (!closeInfo) break;
    const headerInner = s.slice(gt + 1, closeInfo.closeStart);
    const timeHit = findTagSpanLinear(headerInner, new Set(['time']), null);
    if (timeHit && !timeHit.openTag.endsWith('/>')) {
      const updatedHeaderInner = replaceElementInnerLinear(
        headerInner,
        new Set(['time']),
        null,
        ({ openTag, closeTag }) => {
          const updatedOpen = setOrReplaceTagAttr(openTag, 'datetime', dateInfo.iso);
          return `${updatedOpen}${escapeHtml(dateInfo.label)}${closeTag}`;
        }
      );
      return `${s.slice(0, gt + 1)}${updatedHeaderInner}${s.slice(closeInfo.closeStart)}`;
    }
    pos = closeInfo.end;
  }
  return s;
}

function extractSlugFromHrefForBlog(href, cleanDir) {
  const raw = String(href || '').trim().split(/[?#]/)[0];
  if (!raw || raw.startsWith('#')) return '';
  let pathOnly = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      pathOnly = new URL(raw).pathname;
    } catch {
      return '';
    }
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    return '';
  }
  const cleanDirLower = cleanDir.toLowerCase();
  const trimmed = pathOnly.replace(/\/+$/, '');
  if (!trimmed) return '';
  let candidate = '';
  if (trimmed.startsWith('/')) {
    const segs = trimmed.slice(1).split('/').filter(Boolean);
    if (segs.length === 2 && segs[0].toLowerCase() === cleanDirLower) {
      candidate = segs[1];
    }
  } else {
    const segs = trimmed.split('/').filter(Boolean);
    if (segs.length === 1) candidate = segs[0];
    else if (segs.length === 2 && segs[0].toLowerCase() === cleanDirLower) candidate = segs[1];
  }
  if (!candidate) return '';
  try {
    return decodeURIComponent(candidate).replace(/\.html?$/i, '').toLowerCase();
  } catch {
    return candidate.replace(/\.html?$/i, '').toLowerCase();
  }
}

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function findFirstBlogSlugInCardLinear(card, cleanDir) {
  const s = String(card || '');
  let pos = 0;
  while (pos < s.length) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) break;
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) break;
    const tag = s.slice(lt, gt + 1);
    if (/^<a(?=[\s/>])/i.test(tag)) {
      const attrs = parseTagAttrsLinear(tag);
      const slug = extractSlugFromHrefForBlog(attrs.href, cleanDir);
      if (slug) return slug;
    }
    pos = gt + 1;
  }
  return '';
}

function findMatchingPostInCardLinear(card, cleanDir, postsBySlug) {
  const s = String(card || '');
  let pos = 0;
  let firstSlug = '';
  while (pos < s.length) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) break;
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) break;
    const tag = s.slice(lt, gt + 1);
    if (/^<a(?=[\s/>])/i.test(tag)) {
      const attrs = parseTagAttrsLinear(tag);
      const slug = extractSlugFromHrefForBlog(attrs.href, cleanDir);
      if (slug) {
        if (!firstSlug) firstSlug = slug;
        if (postsBySlug.has(slug)) return { slug, post: postsBySlug.get(slug) };
      }
    }
    pos = gt + 1;
  }
  return firstSlug ? { slug: firstSlug, post: null } : null;
}

function replaceCardTitleLinear(card, title) {
  const s = String(card || '');
  const escapedTitle = escapeHtml(title);
  const headingHit = findTagSpanLinear(s, new Set(['h1', 'h2', 'h3', 'h4']), null);
  if (headingHit && !headingHit.openTag.endsWith('/>')) {
    const closeInfo = findMatchingCloseTagLinear(s, headingHit.tagName, headingHit.end);
    if (closeInfo) {
      const inner = s.slice(headingHit.end, closeInfo.closeStart);
      const closeTag = s.slice(closeInfo.closeStart, closeInfo.end);
      const linkHit = findTagSpanLinear(inner, new Set(['a']), null);
      if (linkHit && !linkHit.openTag.endsWith('/>')) {
        const linkClose = findMatchingCloseTagLinear(inner, 'a', linkHit.end);
        if (linkClose) {
          const updatedInner = `${inner.slice(0, linkHit.end)}${escapedTitle}${inner.slice(linkClose.closeStart)}`;
          return `${s.slice(0, headingHit.start)}${headingHit.openTag}${updatedInner}${closeTag}${s.slice(closeInfo.end)}`;
        }
      }
      return `${s.slice(0, headingHit.start)}${headingHit.openTag}${escapedTitle}${closeTag}${s.slice(closeInfo.end)}`;
    }
  }
  return replaceElementInnerLinear(
    s,
    new Set(['a']),
    (a) => /(?:^|[\s_-])title(?:$|[\s_-])/i.test(String(a.class || '')),
    ({ openTag, closeTag }) => `${openTag}${escapedTitle}${closeTag}`
  );
}

function replaceCardExcerptLinear(card, excerpt) {
  return replaceElementInnerLinear(
    card,
    new Set(['p']),
    (a) => /(?:excerpt|standfirst|summary|desc)/i.test(String(a.class || '')),
    ({ openTag, closeTag }) => `${openTag}${escapeHtml(excerpt)}${closeTag}`
  );
}

function rewriteCardPostLinksLinear(card, cleanDir, oldSlug, newHref, title) {
  const s = String(card || '');
  const out = [];
  let pos = 0;
  while (pos < s.length) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) {
      out.push(s.slice(pos));
      break;
    }
    if (s.startsWith('<!--', lt)) {
      const cEnd = s.indexOf('-->', lt + 4);
      const nextPos = cEnd === -1 ? s.length : cEnd + 3;
      out.push(s.slice(pos, nextPos));
      pos = nextPos;
      continue;
    }
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) {
      out.push(s.slice(pos));
      break;
    }
    const tag = s.slice(lt, gt + 1);
    if (/^<a(?=[\s/>])/i.test(tag)) {
      const attrs = parseTagAttrsLinear(tag);
      const slug = extractSlugFromHrefForBlog(attrs.href, cleanDir);
      if (slug && (!oldSlug || slug === oldSlug)) {
        let updated = setOrReplaceTagAttr(tag, 'href', newHref);
        if (attrs['aria-label'] !== undefined) {
          updated = setOrReplaceTagAttr(updated, 'aria-label', title);
        }
        out.push(s.slice(pos, lt));
        out.push(updated);
        pos = gt + 1;
        continue;
      }
    }
    out.push(s.slice(pos, gt + 1));
    pos = gt + 1;
  }
  return out.join('');
}

function replaceCardFeaturedImgLinear(card, safeImg, title, newHref) {
  const s = String(card || '');
  let pos = 0;
  let inPostLinkDepth = 0;
  const authorDepthByTag = Object.create(null);
  let activeAuthorDepth = 0;
  let mediaLinkImgHit = null;
  let fallbackImgHit = null;

  while (pos < s.length) {
    const lt = s.indexOf('<', pos);
    if (lt === -1) break;
    if (s.startsWith('<!--', lt)) {
      const cEnd = s.indexOf('-->', lt + 4);
      pos = cEnd === -1 ? s.length : cEnd + 3;
      continue;
    }
    const gt = findTagEndLinear(s, lt);
    if (gt === -1) break;
    const tag = s.slice(lt, gt + 1);
    const closeMatch = tag.match(/^<\/([a-zA-Z0-9-]+)/);
    if (closeMatch) {
      const cn = closeMatch[1].toLowerCase();
      if (cn === 'a' && inPostLinkDepth > 0) inPostLinkDepth -= 1;
      if (authorDepthByTag[cn] && authorDepthByTag[cn].length > 0) {
        if (authorDepthByTag[cn].pop()) activeAuthorDepth -= 1;
      }
      pos = gt + 1;
      continue;
    }
    const openMatch = tag.match(/^<([a-zA-Z0-9-]+)(?=[\s/>])/);
    if (openMatch) {
      const tn = openMatch[1].toLowerCase();
      const selfClose = tag.endsWith('/>') || VOID_HTML_TAGS.has(tn);
      const attrs = parseTagAttrsLinear(tag);
      const cls = String(attrs.class || '');
      if (tn === 'img') {
        const w = Number.parseInt(String(attrs.width || ''), 10);
        const h = Number.parseInt(String(attrs.height || ''), 10);
        const srcAttr = String(attrs.src || '');
        const isTiny = (Number.isFinite(w) && w > 0 && w <= 80) || (Number.isFinite(h) && h > 0 && h <= 80);
        const isAvatar =
          isTiny ||
          /(?:avatar|author|icon|logo)/i.test(cls) ||
          /(?:^|[/._-])avatar(?:[/._-]|$)/i.test(srcAttr) ||
          activeAuthorDepth > 0;
        if (!isAvatar) {
          if (inPostLinkDepth > 0) {
            mediaLinkImgHit = { start: lt, end: gt + 1, openTag: tag };
            break;
          }
          if (!fallbackImgHit) {
            fallbackImgHit = { start: lt, end: gt + 1, openTag: tag };
          }
        }
      } else if (!selfClose) {
        if (tn === 'a' && (inPostLinkDepth > 0 || String(attrs.href || '').trim() === newHref)) {
          inPostLinkDepth += 1;
        }
        const isAuthorContainer = /(?:avatar|author)/i.test(cls);
        if (isAuthorContainer || (authorDepthByTag[tn] && authorDepthByTag[tn].length > 0)) {
          if (!authorDepthByTag[tn]) authorDepthByTag[tn] = [];
          authorDepthByTag[tn].push(isAuthorContainer);
          if (isAuthorContainer) activeAuthorDepth += 1;
        }
      }
    }
    pos = gt + 1;
  }

  const hit = mediaLinkImgHit || fallbackImgHit;
  if (!hit) return s;
  let updated = setOrReplaceTagAttr(hit.openTag, 'src', safeImg);
  updated = setOrReplaceTagAttr(updated, 'alt', title);
  updated = removeTagAttrLinear(updated, 'srcset');
  return `${s.slice(0, hit.start)}${updated}${s.slice(hit.end)}`;
}

function updateCardDataAttrsLinear(card, { catSlug = null, title = null, excerpt = null, catLabel = '' } = {}) {
  const s = String(card || '');
  const openEnd = findTagEndLinear(s, 0);
  if (openEnd === -1) return s;
  let openTag = s.slice(0, openEnd + 1);
  const attrs = parseTagAttrsLinear(openTag);
  if (catSlug !== null && attrs['data-category'] !== undefined) {
    openTag = setOrReplaceTagAttr(openTag, 'data-category', catSlug);
  }
  if (title !== null && attrs['data-title'] !== undefined) {
    openTag = setOrReplaceTagAttr(openTag, 'data-title', title);
  }
  if (excerpt !== null && attrs['data-excerpt'] !== undefined) {
    openTag = setOrReplaceTagAttr(openTag, 'data-excerpt', excerpt);
  }
  if (attrs['data-search'] !== undefined) {
    const searchParts = [
      title !== null ? title : attrs['data-title'] || '',
      excerpt !== null ? excerpt : attrs['data-excerpt'] || '',
      catLabel || '',
    ]
      .filter(Boolean)
      .join(' ')
      .trim()
      .toLowerCase();
    if (searchParts) openTag = setOrReplaceTagAttr(openTag, 'data-search', searchParts);
  }
  return openTag + s.slice(openEnd + 1);
}

function cloneStaticBlogCardTemplate(templateCard, p, { cleanDir, siteName = '' }) {
  const cardLang = String(p.lang || 'en').trim().toLowerCase().slice(0, 2);
  const ct = getStaticBlogI18n(cardLang);
  const newHref = `/${cleanDir}/${encodeURIComponent(p.slug)}/`;
  const catLabel = String(p.category_name || ct.blog).trim();
  const catSlug = String(p.category_slug || catLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')).trim();
  const title = String(p.title || p.slug).trim();
  const excerpt = String(p.summary || p.seo_description || '').trim();
  const author = String(p.author_name || siteName || ct.editorial_team).trim();
  const d = formatStaticBlogDisplayDate(p.published_at || p.created_at || new Date().toISOString(), cardLang);
  const shortDate = d.label ? d.label.replace(/^([A-Za-z]{3})[a-z]+/, '$1') : d.iso;

  const oldSlug = findFirstBlogSlugInCardLinear(templateCard, cleanDir);
  let card = updateCardDataAttrsLinear(templateCard, { catSlug, title, excerpt, catLabel });
  card = rewriteCardPostLinksLinear(card, cleanDir, oldSlug, newHref, title);
  card = replaceCardTitleLinear(card, title);
  card = replaceCardExcerptLinear(card, excerpt);

  // Swap category badge (prefer inline span/a over wrapper div)
  const catRe = /(?:^|[\s_-])(?:cat|category)(?:$|[\s_-])/i;
  const inlineCatHit = findTagSpanLinear(card, new Set(['span', 'a']), (a) => catRe.test(String(a.class || '')));
  if (inlineCatHit) {
    card = replaceElementInnerLinear(
      card,
      new Set(['span', 'a']),
      (a) => catRe.test(String(a.class || '')),
      ({ openTag, closeTag }) => `${openTag}${escapeHtml(catLabel)}${closeTag}`
    );
  } else {
    card = replaceElementInnerLinear(
      card,
      new Set(['div']),
      (a) => catRe.test(String(a.class || '')),
      ({ openTag, closeTag }) => `${openTag}${escapeHtml(catLabel)}${closeTag}`
    );
  }

  // Swap <time> datetime & text (or fallback to .card-date / .post-date span)
  const dateText = shortDate || d.label || d.iso;
  if (findTagSpanLinear(card, new Set(['time']), null)) {
    card = replaceElementInnerLinear(
      card,
      new Set(['time']),
      null,
      ({ openTag, closeTag }) => {
        const updatedOpen = d.iso ? setOrReplaceTagAttr(openTag, 'datetime', d.iso) : openTag;
        return `${updatedOpen}${escapeHtml(dateText)}${closeTag}`;
      }
    );
  } else if (dateText) {
    card = replaceElementInnerLinear(
      card,
      new Set(['span', 'div']),
      (a) => /(?:^|[\s_-])date(?:$|[\s_-])/i.test(String(a.class || '')),
      ({ openTag, closeTag }) => `${openTag}${escapeHtml(dateText)}${closeTag}`
    );
  }

  // Swap author name & initials when explicit classes exist
  if (author) {
    card = replaceElementInnerLinear(
      card,
      new Set(['span', 'div', 'p']),
      (a) => hasClassToken(a, new Set(['author-name', 'card-author-name', 'article-author-name'])),
      ({ openTag, closeTag }) => `${openTag}${escapeHtml(author)}${closeTag}`
    );
    card = replaceElementInnerLinear(
      card,
      new Set(['div', 'span']),
      (a) => hasClassToken(a, new Set(['author-avatar-sm', 'author-avatar'])),
      ({ openTag, closeTag }) => `${openTag}${escapeHtml(computeAuthorInitials(author))}${closeTag}`
    );
  }

  // Swap featured <img> inside card media link (skipping tiny author avatars)
  const rawImg = String(p.featured_image_url || '').trim();
  const safeImg = rawImg ? sanitizeSafeLinkUrl(rawImg) : '';
  if (safeImg && (/^https?:\/\//i.test(safeImg) || safeImg.startsWith('/'))) {
    card = replaceCardFeaturedImgLinear(card, safeImg, title, newHref);
  }

  return card;
}

function findBlogGridTemplateCardLinear(html) {
  const hit = findTagSpanLinear(
    html,
    new Set(['div', 'section']),
    (a) => hasClassToken(a, new Set(['blog-grid', 'posts-grid', 'articles-grid']))
  );
  if (!hit) return '';
  const closeInfo = findMatchingCloseTagLinear(html, hit.tagName, hit.end);
  const gridInner = html.slice(hit.end, closeInfo ? closeInfo.closeStart : html.length);
  const cardSpan = findBalancedTagSpan(gridInner, 'article', null);
  return cardSpan ? gridInner.slice(cardSpan.start, cardSpan.end) : '';
}

/**
 * Updates existing listed blog cards in place when edited in Vyplo, hides draft/trash posts,
 * and injects newly published Vyplo posts at the top of the static blog grid by cloning an
 * existing native `<article>` card template when available (zero disk mutation).
 */
export function injectDynamicCardsIntoStaticBlogIndex(
  indexHtml,
  { blogDir = 'blog', posts = [], hiddenSlugs = new Set(), siteName = '' } = {}
) {
  let src = String(indexHtml || '');
  const rawDir = String(blogDir || 'blog').replace(/^\/+|\/+$/g, '') || 'blog';
  const cleanDir = /^[a-z0-9_-]+$/i.test(rawDir) ? rawDir : 'blog';

  // Preserve a native <article> card template before stripping hidden slugs (in case all static cards are drafted)
  const preStripTemplateCard = findBlogGridTemplateCardLinear(src);

  // Remove cards whose slug is currently draft/trash in Vyplo
  if (hiddenSlugs && hiddenSlugs.size > 0) {
    src = stripTagsBySpanLinear(src, 'article', (card) => {
      let pos = 0;
      while (pos < card.length) {
        const lt = card.indexOf('<', pos);
        if (lt === -1) break;
        const gt = findTagEndLinear(card, lt);
        if (gt === -1) break;
        const tag = card.slice(lt, gt + 1);
        if (/^<a(?=[\s/>])/i.test(tag)) {
          const attrs = parseTagAttrsLinear(tag);
          const slug = extractSlugFromHrefForBlog(attrs.href, cleanDir);
          if (slug && hiddenSlugs.has(slug)) return true;
        }
        pos = gt + 1;
      }
      return false;
    });
  }

  if (!Array.isArray(posts) || posts.length === 0) return src;

  // Build map of published posts by lowercase slug and update existing listed cards in place
  const postsBySlug = new Map();
  for (const p of posts) {
    const sl = String(p?.slug || '').trim().toLowerCase();
    if (sl && !postsBySlug.has(sl)) postsBySlug.set(sl, p);
  }

  const existingCardSlugs = new Set();
  src = transformTagsBySpanLinear(src, 'article', (card) => {
    const match = findMatchingPostInCardLinear(card, cleanDir, postsBySlug);
    if (!match) return card;
    existingCardSlugs.add(match.slug);
    if (!match.post) return card;
    let updatedCard = card;
    const title = String(match.post.title || '').trim();
    const excerpt = String(match.post.summary || match.post.seo_description || '').trim();
    if (title) updatedCard = replaceCardTitleLinear(updatedCard, title);
    if (excerpt) updatedCard = replaceCardExcerptLinear(updatedCard, excerpt);
    updatedCard = updateCardDataAttrsLinear(updatedCard, {
      title: title || null,
      excerpt: excerpt || null,
      catLabel: String(match.post.category_name || '').trim(),
    });
    return updatedCard;
  });

  const lowerSrc = src.toLowerCase();
  const newPosts = posts.filter((p) => {
    const sl = String(p?.slug || '').trim().toLowerCase();
    if (!sl || existingCardSlugs.has(sl)) return false;
    const encSl = encodeURIComponent(sl).toLowerCase();
    return (
      !lowerSrc.includes(`/${cleanDir.toLowerCase()}/${sl}/`) &&
      !lowerSrc.includes(`/${cleanDir.toLowerCase()}/${sl}"`) &&
      !lowerSrc.includes(`/${cleanDir.toLowerCase()}/${sl}'`) &&
      !lowerSrc.includes(`/${cleanDir.toLowerCase()}/${encSl}/`) &&
      !lowerSrc.includes(`/${cleanDir.toLowerCase()}/${encSl}"`) &&
      !lowerSrc.includes(`/${cleanDir.toLowerCase()}/${encSl}'`)
    );
  });
  if (!newPosts.length) return src;

  const gridHit = findTagSpanLinear(
    src,
    new Set(['div', 'section']),
    (a) => hasClassToken(a, new Set(['blog-grid', 'posts-grid', 'articles-grid']))
  );
  if (!gridHit) return src;

  const gridClose = findMatchingCloseTagLinear(src, gridHit.tagName, gridHit.end);
  const gridInner = src.slice(gridHit.end, gridClose ? gridClose.closeStart : src.length);
  const liveCardSpan = findBalancedTagSpan(gridInner, 'article', null);
  const templateCard = liveCardSpan
    ? gridInner.slice(liveCardSpan.start, liveCardSpan.end)
    : preStripTemplateCard;

  const cardsHtml = newPosts
    .map((p) => {
      if (templateCard) {
        return cloneStaticBlogCardTemplate(templateCard, p, { cleanDir, siteName });
      }
      const cardLang = String(p.lang || 'en').trim().toLowerCase().slice(0, 2);
      const ct = getStaticBlogI18n(cardLang);
      const href = `/${cleanDir}/${encodeURIComponent(p.slug)}/`;
      const catLabel = String(p.category_name || ct.blog).trim();
      const catSlug = String(p.category_slug || catLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')).trim();
      const title = String(p.title || p.slug).trim();
      const excerpt = String(p.summary || p.seo_description || '').trim();
      const author = String(p.author_name || siteName || ct.editorial_team).trim();
      const d = formatStaticBlogDisplayDate(p.published_at || p.created_at || new Date().toISOString(), cardLang);
      const shortDate = d.label ? d.label.replace(/^([A-Za-z]{3})[a-z]+/, '$1') : d.iso;
      return [
        `          <article class="article-card" data-category="${escapeHtml(catSlug)}" data-title="${escapeHtml(title)}" data-excerpt="${escapeHtml(excerpt)}">`,
        '            <div class="card-meta">',
        `              <span class="card-date">${escapeHtml(shortDate)}</span>`,
        `              <span class="card-category">${escapeHtml(catLabel)}</span>`,
        '            </div>',
        `            <a href="${href}" class="card-title">${escapeHtml(title)}</a>`,
        `            <p class="card-excerpt">${escapeHtml(excerpt)}</p>`,
        '            <div class="card-footer">',
        '              <div class="card-author">',
        `                <div class="author-avatar-sm">${escapeHtml(computeAuthorInitials(author))}</div>`,
        `                <span>${escapeHtml(author)}</span>`,
        '              </div>',
        `              <a href="${href}" class="card-read-more">${escapeHtml(ct.read_more)}</a>`,
        '            </div>',
        '          </article>',
      ].join('\n');
    })
    .join('\n\n');

  const insertAt = gridHit.end;
  return `${src.slice(0, insertAt)}\n\n${cardsHtml}\n${src.slice(insertAt)}`;
}

/**
 * Dynamically merges newly published Vyplo blog posts into static `blog/sitemap.xml`
 * and omits any posts now marked draft/trash/noindex in Vyplo (zero disk mutation).
 */
export function mergeDynamicPostsIntoSitemapXml(
  xmlText,
  { siteOrigin = '', blogDir = 'blog', publishedPosts = [], hiddenSlugs = new Set() } = {}
) {
  let out = String(xmlText || '');
  const rawDir = String(blogDir || 'blog').replace(/^\/+|\/+$/g, '') || 'blog';
  const cleanDir = /^[a-z0-9_-]+$/i.test(rawDir) ? rawDir : 'blog';

  // Detect canonical origin from existing <loc> tags if present (preserves production domain!)
  const locOriginMatch = out.match(/<loc>\s*(https?:\/\/[^/<]+)/i);
  const baseOrigin = (locOriginMatch ? locOriginMatch[1] : String(siteOrigin || '')).replace(/\/+$/, '');
  if (!baseOrigin) return out;

  // Remove hidden (draft / trash / noindex) slugs from static sitemap
  if (hiddenSlugs && hiddenSlugs.size > 0) {
    out = stripTagsBySpanLinear(out, 'url', (block) => {
      const bLow = block.toLowerCase();
      const locOpen = bLow.indexOf('<loc>');
      const locClose = locOpen !== -1 ? bLow.indexOf('</loc>', locOpen + 5) : -1;
      if (locOpen === -1 || locClose === -1) return false;
      const locVal = block.slice(locOpen + 5, locClose).trim();
      const slug = extractSlugFromHrefForBlog(locVal, cleanDir);
      return Boolean(slug && hiddenSlugs.has(slug));
    });
  }

  // Append newly published posts not already present in XML
  const lowerOut = out.toLowerCase();
  const additions = [];
  for (const p of publishedPosts || []) {
    const sl = String(p?.slug || '').trim().toLowerCase();
    if (!sl || p.robots_index === 0) continue;
    const encSl = encodeURIComponent(sl).toLowerCase();
    if (
      lowerOut.includes(`/${cleanDir.toLowerCase()}/${sl}/`) ||
      lowerOut.includes(`/${cleanDir.toLowerCase()}/${sl}<`) ||
      lowerOut.includes(`/${cleanDir.toLowerCase()}/${encSl}/`) ||
      lowerOut.includes(`/${cleanDir.toLowerCase()}/${encSl}<`)
    ) {
      continue;
    }
    const d = formatStaticBlogDisplayDate(p.updated_at || p.published_at || new Date().toISOString(), 'en');
    const loc = `${baseOrigin}/${cleanDir}/${encodeURIComponent(sl)}/`;
    additions.push(
      `  <url>\n    <loc>${escapeHtml(loc)}</loc>\n${d.iso ? `    <lastmod>${escapeHtml(d.iso)}</lastmod>\n` : ''}  </url>`
    );
  }
  if (!additions.length) return out;

  const closeIdx = out.toLowerCase().lastIndexOf('</urlset>');
  if (closeIdx === -1) return out;
  return `${out.slice(0, closeIdx)}${additions.join('\n')}\n${out.slice(closeIdx)}`;
}
