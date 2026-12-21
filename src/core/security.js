/**
 * Vyplo Security Helpers:
 * - Strict Whitelist HTML Tokenizer & Sanitizer (Zero dependencies, anti-XSS)
 * - Web Crypto SHA-256, IP Hashing, Turnstile Verification, Rate Limiting, Payload Caps
 */

const INITIAL_GLOBAL_FETCH = typeof globalThis.fetch === 'function' ? globalThis.fetch : null;
let _pinnedTransport = null;

export function registerPinnedFetchTransport(fn) {
  _pinnedTransport = typeof fn === 'function' ? fn : null;
}

export async function sha256Hex(input) {
  const data = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashClientIp(ctx, rawIp) {
  const ip = String(rawIp || '').trim();
  if (!ip) return '';
  let salt = String(ctx?.secrets?.ipSalt || '').trim();
  if (!salt) {
    const secret = String(ctx?.secrets?.sessionSecret || '').trim();
    if (!secret) return '';
    salt = (await sha256Hex(`vyplo:ip-salt:v2:${secret}`)).slice(0, 32);
  }
  return sha256Hex(`${salt}:${ip}`);
}

function normalizeClientIp(raw) {
  let s = String(raw || '').trim();
  if (!s || s.length > 64) return '';
  if (s.startsWith('[') && s.includes(']')) {
    s = s.slice(1, s.indexOf(']'));
  }
  const lower = s.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const v4 = lower.slice(7);
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) {
      const parts = v4.split('.').map(Number);
      if (parts.every((n) => n >= 0 && n <= 255)) return v4;
      return '';
    }
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts.every((n) => n >= 0 && n <= 255)) return lower;
    return '';
  }
  if (lower.includes(':') && /^[0-9a-f:.]{2,45}$/.test(lower)) {
    // Normalize IPv6 to /64 prefix for rate-limit stability; fail closed on invalid IPv6 literals
    const expanded = expandIpv6(lower);
    if (!expanded) return '';
    return `${expanded.slice(0, 4).map((g) => g.toString(16)).join(':')}::/64`;
  }
  return '';
}

export function getClientIp(request, ctx = null) {
  if (ctx?.platform === 'cloudflare') {
    const cfIp = normalizeClientIp(request.headers.get('CF-Connecting-IP'));
    return cfIp || 'unknown';
  }
  const peerIp = normalizeClientIp(ctx?.clientIp || request.headers.get('X-Vyplo-Remote-Addr'));
  const trustProxy = ctx?.env?.TRUST_PROXY === '1';
  if (trustProxy) {
    if (ctx?.env?.TRUST_CLOUDFLARE_HEADER === '1') {
      const cfRaw = request.headers.get('CF-Connecting-IP');
      if (cfRaw) {
        const cfIp = normalizeClientIp(cfRaw);
        return cfIp || peerIp || 'unknown';
      }
    }
    const xff = request.headers.get('X-Forwarded-For');
    if (xff) {
      const parts = xff.split(',').map((p) => p.trim()).filter(Boolean);
      const hops = Math.max(1, Math.min(10, parseInt(ctx?.env?.TRUST_PROXY_HOPS || '1', 10) || 1));
      const candidate = parts.length ? parts[Math.max(0, parts.length - hops)] : '';
      const norm = normalizeClientIp(candidate);
      return norm || peerIp || 'unknown';
    }
  }
  return peerIp || 'unknown';
}

export async function readBoundedBytes(request, maxBytes = 1024 * 1024) {
  const rawCl = request.headers.get('Content-Length');
  if (rawCl !== null && rawCl !== '') {
    const trimmedCl = rawCl.trim();
    const cl = /^\d+$/.test(trimmedCl) ? Number(trimmedCl) : NaN;
    if (!Number.isFinite(cl) || cl < 0) {
      try { if (request.body && !request.bodyUsed) await request.body.cancel?.(); } catch {}
      return { ok: false, status: 400, error: 'Invalid Content-Length header' };
    }
    if (cl > maxBytes) {
      try { if (request.body && !request.bodyUsed) await request.body.cancel?.(); } catch {}
      return { ok: false, status: 413, error: 'Payload too large' };
    }
  }
  try {
    if (!request.body || typeof request.body.getReader !== 'function') {
      const buf = new Uint8Array(await request.arrayBuffer());
      if (buf.byteLength > maxBytes) {
        return { ok: false, status: 413, error: 'Payload too large' };
      }
      return { ok: true, bytes: buf };
    }
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
      total += chunk.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        return { ok: false, status: 413, error: 'Payload too large' };
      }
      chunks.push(chunk);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return { ok: true, bytes: merged };
  } catch {
    return { ok: false, status: 400, error: 'Invalid request body' };
  }
}

export async function readBoundedJson(request, maxBytes = 1024 * 1024) {
  const bounded = await readBoundedText(request, maxBytes);
  if (!bounded.ok) return { ok: false, status: bounded.status || 413, error: bounded.error };
  try {
    const data = JSON.parse(bounded.text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, status: 400, error: 'JSON object body required' };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }
}

export async function safeFormData(request, maxBytes = 2 * 1024 * 1024) {
  const bounded = await readBoundedBytes(request, maxBytes);
  if (!bounded.ok) return { ok: false, status: bounded.status || 413, error: bounded.error };
  try {
    const ct = request.headers.get('Content-Type') || 'application/x-www-form-urlencoded';
    const synthetic = new Request('https://vyplo.internal/form', {
      method: 'POST',
      headers: { 'Content-Type': ct },
      body: bounded.bytes,
    });
    return { ok: true, form: await synthetic.formData() };
  } catch {
    return { ok: false, status: 400, error: 'Invalid form body' };
  }
}

export async function readBoundedText(request, maxBytes = 4096) {
  const bounded = await readBoundedBytes(request, maxBytes);
  if (!bounded.ok) return { ok: false, status: bounded.status || 413, error: bounded.error };
  return { ok: true, text: new TextDecoder().decode(bounded.bytes) };
}

export function escapeHtml(str = '') {
  const s = String(str);
  if (!/[&<>"']/.test(s)) return s;
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeCsvCell(val) {
  let raw = '';
  try {
    raw = String(val ?? '');
  } catch {
    raw = '';
  }
  let s = raw
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n|\r|\n/g, ' ');
  if (/^[\s\u00a0\u200b-\u200f\ufeff]*[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

export function escapeJsonLdScript(input = '') {
  const str = typeof input === 'string'
    ? input
    : input !== null && input !== undefined && typeof input === 'object'
      ? JSON.stringify(input)
      : String(input ?? '');
  return str
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// ============================================================================
// Strict Whitelist HTML Sanitizer (Zero Dependencies, Tokenizer-Based)
// ============================================================================

const ALLOWED_TAGS = new Set([
  'p', 'br', 'hr', 'div', 'span',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'sub', 'sup', 'small',
  'code', 'pre', 'blockquote', 'q', 'cite', 'abbr', 'time',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'a', 'img', 'figure', 'figcaption',
  'video', 'audio', 'source',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  'details', 'summary',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'source']);

const RAWTEXT_DROP_TAGS = new Set(['script', 'style', 'noscript', 'title', 'textarea']);
const RAWTEXT_CLOSE_RES = {
  script: /<\/script(?=[\s/>])/gi,
  style: /<\/style(?=[\s/>])/gi,
  noscript: /<\/noscript(?=[\s/>])/gi,
  title: /<\/title(?=[\s/>])/gi,
  textarea: /<\/textarea(?=[\s/>])/gi,
};

const DROP_CONTENT_TAGS = new Set([
  'object', 'embed', 'svg', 'math',
  'template', 'applet', 'frameset', 'frame', 'form',
  'input', 'button', 'select', 'option', 'head',
  'meta', 'link', 'base',
]);

const GLOBAL_ATTRS = new Set(['id', 'class', 'title', 'lang', 'dir']);

const TAG_ATTRS = {
  a: new Set(['href', 'target', 'rel']),
  img: new Set(['src', 'alt', 'width', 'height', 'loading']),
  video: new Set(['src', 'poster', 'controls', 'preload', 'width', 'height', 'playsinline', 'muted', 'loop']),
  audio: new Set(['src', 'controls', 'preload', 'loop']),
  source: new Set(['src', 'type']),
  th: new Set(['colspan', 'rowspan', 'scope']),
  td: new Set(['colspan', 'rowspan', 'scope']),
  ol: new Set(['start', 'type']),
  time: new Set(['datetime']),
  details: new Set(['open']),
};

/**
 * Convert a YouTube or Vimeo watch/share/embed URL into a strictly canonical HTTPS embed URL.
 * Returns null for any non-allowlisted host or malformed video ID.
 */
export function parseVideoEmbedUrl(rawValue) {
  const decoded = decodeEntitiesForValidation(rawValue).trim();
  if (!decoded || !/^https?:\/\//i.test(decoded)) return null;
  let u;
  try {
    u = new URL(decoded);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.port) return null;

  const host = u.hostname.toLowerCase();
  // YouTube (youtube.com/watch?v=..., youtube.com/embed/..., youtube-nocookie.com/embed/..., youtu.be/...)
  if (host === 'youtu.be') {
    const m = u.pathname.match(/^\/([A-Za-z0-9_-]{11})\/?$/);
    if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
    return null;
  }
  if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com' || host === 'www.youtube-nocookie.com' || host === 'youtube-nocookie.com') {
    let id = '';
    const emb = u.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})\/?$/);
    const sht = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})\/?$/);
    if (emb) id = emb[1];
    else if (sht) id = sht[1];
    else if (u.pathname === '/watch' || u.pathname === '/watch/') id = u.searchParams.get('v') || '';
    if (/^[A-Za-z0-9_-]{11}$/.test(id)) {
      return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    return null;
  }

  // Vimeo (vimeo.com/<digits> or player.vimeo.com/video/<digits>)
  if (host === 'vimeo.com' || host === 'www.vimeo.com') {
    const m = u.pathname.match(/^\/(\d{1,15})\/?$/);
    if (m) return `https://player.vimeo.com/video/${m[1]}`;
    return null;
  }
  if (host === 'player.vimeo.com') {
    const m = u.pathname.match(/^\/video\/(\d{1,15})\/?$/);
    if (m) return `https://player.vimeo.com/video/${m[1]}`;
    return null;
  }

  return null;
}

/**
 * Strict allowlist for <iframe> src attributes inside sanitizeHtml().
 * Only canonical HTTPS YouTube / Vimeo embed URLs pass.
 */
export function isAllowedEmbedIframeUrl(rawValue) {
  const decoded = decodeEntitiesForValidation(rawValue).trim();
  if (!decoded || !/^https:\/\//i.test(decoded)) return null;
  let u;
  try {
    u = new URL(decoded);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (host === 'www.youtube-nocookie.com' || host === 'youtube-nocookie.com' || host === 'www.youtube.com' || host === 'youtube.com') {
    const m = u.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})\/?$/);
    if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  }
  if (host === 'player.vimeo.com') {
    const m = u.pathname.match(/^\/video\/(\d{1,15})\/?$/);
    if (m) return `https://player.vimeo.com/video/${m[1]}`;
  }
  return null;
}

function decodeEntitiesForValidation(str) {
  const s = String(str || '');
  if (!s || !s.includes('&')) return s;
  return s
    .replace(/&#x([0-9a-fA-F]+);?/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&colon;?/gi, ':')
    .replace(/&tab;?/gi, '\t')
    .replace(/&newline;?/gi, '\n')
    .replace(/&amp;?/gi, '&')
    .replace(/&quot;?/gi, '"')
    .replace(/&apos;?/gi, "'");
}

function isSafeUrl(rawValue) {
  const decoded = decodeEntitiesForValidation(rawValue);
  // Strip all ASCII control chars and whitespace before scheme inspection
  const normalized = decoded.replace(/[\u0000-\u0020\u007f-\u009f]+/g, '').trim();
  if (!normalized) return false;
  // Block protocol-relative / backslash-prefixed URLs (//evil, /\evil, \/evil, \evil)
  if (normalized.startsWith('\\') || /^\/[\\/]/.test(normalized)) return false;
  // Allow relative paths (/foo, ./foo, ../foo, #anchor, ?query)
  if (normalized.startsWith('#') || normalized.startsWith('?')) return true;
  if (normalized.startsWith('/')) return true;
  if (normalized.startsWith('./') || normalized.startsWith('../')) return true;
  // Check explicit safe schemes only
  const schemeMatch = normalized.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (!schemeMatch) {
    // No scheme and no colon -> relative filename/path
    return !normalized.includes(':');
  }
  const scheme = schemeMatch[1].toLowerCase();
  return scheme === 'https' || scheme === 'http' || scheme === 'mailto' || scheme === 'tel';
}

function isAttrSpace(c) {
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

function parseAttributes(attrStr) {
  const attrs = [];
  let i = 0;
  const len = attrStr.length;

  while (i < len) {
    while (i < len) {
      const c = attrStr.charCodeAt(i);
      if (c !== 47 && !isAttrSpace(c)) break;
      i++;
    }
    if (i >= len) break;

    const nameStart = i;
    while (i < len) {
      const c = attrStr.charCodeAt(i);
      if (c === 61 || c === 47 || c === 62 || c === 34 || c === 39 || isAttrSpace(c)) break;
      i++;
    }
    const name = attrStr.slice(nameStart, i).toLowerCase();
    if (!name) {
      i++;
      continue;
    }

    while (i < len && isAttrSpace(attrStr.charCodeAt(i))) i++;
    let value = '';
    if (i < len && attrStr.charCodeAt(i) === 61) {
      i++;
      while (i < len && isAttrSpace(attrStr.charCodeAt(i))) i++;
      const qc = i < len ? attrStr.charCodeAt(i) : 0;
      if (qc === 34 || qc === 39) {
        i++;
        const valStart = i;
        const closeIdx = attrStr.indexOf(qc === 34 ? '"' : "'", i);
        if (closeIdx === -1) {
          value = attrStr.slice(valStart);
          i = len;
        } else {
          value = attrStr.slice(valStart, closeIdx);
          i = closeIdx + 1;
        }
      } else {
        const valStart = i;
        while (i < len) {
          const c = attrStr.charCodeAt(i);
          if (c === 62 || isAttrSpace(c)) break;
          i++;
        }
        value = attrStr.slice(valStart, i);
      }
    }
    attrs.push([name, value]);
  }
  return attrs;
}

export function encodeMediaUrlPath(storageKey = '') {
  return String(storageKey || '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const SAFE_RGB_COLOR_RE = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const SAFE_TEXT_ALIGN_SET = new Set(['left', 'center', 'right', 'justify', 'start', 'end']);

function isSafeCssColor(val) {
  const v = String(val || '').trim();
  if (SAFE_HEX_COLOR_RE.test(v)) return v.toLowerCase();
  const m = v.match(SAFE_RGB_COLOR_RE);
  if (m) {
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (r <= 255 && g <= 255 && b <= 255) return `rgb(${r}, ${g}, ${b})`;
  }
  return null;
}

function sanitizeSafeInlineStyle(tag, rawStyle) {
  const decoded = decodeEntitiesForValidation(rawStyle);
  if (!decoded || /url\s*\(|expression\s*\(|javascript:|vbscript:|@import|behavior|binding/i.test(decoded)) {
    return '';
  }
  const declMap = new Map();
  for (const decl of decoded.split(';')) {
    const idx = decl.indexOf(':');
    if (idx <= 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (!prop || !val) continue;
    if (prop === 'color' || prop === 'background-color') {
      const c = isSafeCssColor(val);
      if (c) declMap.set(prop, `${prop}:${c}`);
    } else if (prop === 'text-align') {
      const al = val.toLowerCase();
      if (SAFE_TEXT_ALIGN_SET.has(al)) declMap.set(prop, `text-align:${al}`);
    } else if ((prop === 'width' || prop === 'max-width') && (tag === 'img' || tag === 'figure')) {
      const pct = val.match(/^(\d{1,3})%$/);
      if (pct) {
        const n = Number(pct[1]);
        if (n >= 10 && n <= 100) declMap.set(prop, `${prop}:${n}%`);
      } else {
        const px = val.match(/^(\d{2,4})px$/i);
        if (px) {
          const n = Number(px[1]);
          if (n >= 40 && n <= 1600) declMap.set(prop, `${prop}:${n}px`);
        }
      }
    }
  }
  return Array.from(declMap.values()).slice(0, 5).join(';');
}

const BASIC_ATTR_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  '#x27': "'",
};

function decodeHtmlAttrEntities(str) {
  const s = String(str || '');
  if (!s || !s.includes('&')) return s;
  return s.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]{1,6}|#[0-9]{1,7});/gi, (full, ent) => {
    const lower = ent.toLowerCase();
    if (Object.hasOwn(BASIC_ATTR_ENTITY_MAP, lower)) return BASIC_ATTR_ENTITY_MAP[lower];
    let code = NaN;
    if (lower.startsWith('#x')) code = parseInt(lower.slice(2), 16);
    else if (lower.startsWith('#')) code = parseInt(lower.slice(1), 10);
    if (
      Number.isFinite(code) &&
      ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0x10ffff)) &&
      !(code >= 0xd800 && code <= 0xdfff)
    ) {
      return String.fromCodePoint(code);
    }
    return full;
  });
}

function serializeSafeAttrs(tag, rawAttrs) {
  const allowedForTag = TAG_ATTRS[tag];
  const out = [];
  const seen = new Set();
  let hasTargetBlank = false;
  let hasRel = false;

  for (const [name, rawVal] of rawAttrs) {
    if (seen.has(name)) continue;
    if (name.startsWith('on') || name === 'srcdoc') continue;
    if (name === 'style') {
      const safeStyle = sanitizeSafeInlineStyle(tag, rawVal);
      if (safeStyle) {
        out.push(`style="${escapeHtml(safeStyle)}"`);
        seen.add('style');
      }
      continue;
    }
    if (!GLOBAL_ATTRS.has(name) && !(allowedForTag && allowedForTag.has(name))) continue;

    const val = decodeHtmlAttrEntities(rawVal);

    if (name === 'href' || name === 'src' || name === 'poster') {
      if (!isSafeUrl(val)) continue;
      out.push(`${name}="${escapeHtml(val.trim())}"`);
      seen.add(name);
      continue;
    }

    if (name === 'preload') {
      const pVal = val.trim().toLowerCase();
      if (pVal === 'none' || pVal === 'metadata' || pVal === 'auto') {
        out.push(`preload="${pVal}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'controls' || name === 'playsinline' || name === 'muted' || name === 'loop') {
      out.push(name);
      seen.add(name);
      continue;
    }

    if (name === 'type' && tag === 'source') {
      const mVal = val.trim().toLowerCase();
      if (/^(?:video|audio)\/[a-z0-9.+-]{1,40}$/.test(mVal)) {
        out.push(`type="${mVal}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'class') {
      const safeClasses = val
        .split(/\s+/)
        .map((c) => c.trim())
        .filter((c) => /^[a-zA-Z0-9_-]{1,64}$/.test(c));
      if (safeClasses.length) {
        out.push(`class="${safeClasses.join(' ')}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'target') {
      const tVal = val.trim().toLowerCase();
      if (tVal === '_blank' || tVal === '_self') {
        if (tVal === '_blank') hasTargetBlank = true;
        out.push(`target="${tVal}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'id') {
      const idVal = val.trim();
      if (
        /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(idVal) &&
        !/^(vp-|vyplo-|pub-|ed-|g-|wiz-|admin-|comment-|login-|auth-|sec-|ud-|sm-|media-|editor-|sidebar-|welcome-)/i.test(idVal)
      ) {
        out.push(`id="${escapeHtml(idVal)}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'rel') {
      const SAFE_REL = new Set(['noopener', 'noreferrer', 'nofollow', 'ugc', 'sponsored', 'external']);
      const tokens = val
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => SAFE_REL.has(t));
      if (tokens.length) {
        hasRel = true;
        out.push(`rel="${[...new Set(tokens)].join(' ')}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'dir') {
      const dVal = val.trim().toLowerCase();
      if (dVal === 'ltr' || dVal === 'rtl' || dVal === 'auto') {
        out.push(`dir="${dVal}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'loading') {
      const lVal = val.trim().toLowerCase();
      if (lVal === 'lazy' || lVal === 'eager') {
        out.push(`loading="${lVal}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'width' || name === 'height' || name === 'colspan' || name === 'rowspan' || name === 'start') {
      const nVal = val.trim();
      if (/^\d{1,5}$/.test(nVal)) {
        out.push(`${name}="${nVal}"`);
        seen.add(name);
      }
      continue;
    }

    if (name === 'open') {
      out.push('open');
      seen.add(name);
      continue;
    }

    // Safe text-like attributes (title, alt, lang, scope, type, datetime)
    out.push(`${name}="${escapeHtml(val)}"`);
    seen.add(name);
  }

  if (tag === 'a' && hasTargetBlank) {
    const relIdx = out.findIndex((a) => a.startsWith('rel="'));
    if (relIdx === -1) {
      out.push('rel="noopener noreferrer"');
    } else {
      const curTokens = new Set(out[relIdx].slice(5, -1).split(/\s+/).filter(Boolean));
      curTokens.add('noopener');
      curTokens.add('noreferrer');
      out[relIdx] = `rel="${[...curTokens].join(' ')}"`;
    }
  }

  return out.length ? ' ' + out.join(' ') : '';
}

/**
 * Strict whitelist HTML sanitizer (tokenizer-based, zero external dependencies).
 * Blocks malformed tags, entity-encoded javascript: URIs, SVG/MathML payloads,
 * event handlers, comments, and all non-whitelisted tags/attributes.
 */
export function sanitizeHtml(html = '') {
  if (!html) return '';
  const input = String(html);
  const len = input.length;
  const out = [];
  const openStack = [];
  const openTagCounts = new Map();
  let dropTag = null;
  let dropDepth = 0;
  let lastIframeCloseIdx = null;
  const lastDropCloseIdx = new Map();
  let i = 0;

  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      if (!dropTag) out.push(input.slice(i).replace(/>/g, '&gt;'));
      break;
    }

    if (lt > i && !dropTag) {
      out.push(input.slice(i, lt).replace(/>/g, '&gt;'));
    }

    // HTML comment <!-- ... -->
    if (input.startsWith('<!--', lt)) {
      const endComment = input.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Declarations / Processing instructions <! ... > or <? ... >
    if (input[lt + 1] === '!' || input[lt + 1] === '?') {
      const endDecl = input.indexOf('>', lt + 2);
      i = endDecl === -1 ? len : endDecl + 1;
      continue;
    }

    // Find tag closing '>' respecting quotes
    let gt = -1;
    let inQuote = 0;
    for (let j = lt + 1; j < len; j++) {
      const c = input.charCodeAt(j);
      if (inQuote) {
        if (c === inQuote) inQuote = 0;
      } else if (c === 34 || c === 39) {
        inQuote = c;
      } else if (c === 62) {
        gt = j;
        break;
      } else if (c === 60) {
        // Malformed nested '<' before '>' — treat previous fragment as escaped text
        gt = -2;
        if (!dropTag) out.push('&lt;' + escapeHtml(input.slice(lt + 1, j)));
        i = j;
        break;
      }
    }

    if (gt === -2) continue;
    if (gt === -1) {
      // Unclosed '<' at end of string
      if (!dropTag) out.push('&lt;' + escapeHtml(input.slice(lt + 1)));
      break;
    }

    const rawTag = input.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!rawTag) continue;

    const isClosing = rawTag.startsWith('/');
    const body = isClosing ? rawTag.slice(1).trim() : rawTag;
    const nameMatch = body.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
    if (!nameMatch) continue;

    const rawTagName = nameMatch[1].toLowerCase();
    const tagName = rawTagName === 'strike' ? 's' : rawTagName;

    // Handle dropped foreign/dangerous subtrees (<svg>, <math>, <object>, etc.)
    if (dropTag) {
      if (!isClosing && tagName === dropTag && !rawTag.endsWith('/')) {
        dropDepth++;
      } else if (isClosing && tagName === dropTag) {
        dropDepth--;
        if (dropDepth <= 0) {
          dropTag = null;
          dropDepth = 0;
        }
      }
      continue;
    }

    // HTML5 RAWTEXT / RCDATA elements: jump directly to first matching </tagName> without quote tracking or nesting
    if (!isClosing && RAWTEXT_DROP_TAGS.has(tagName)) {
      if (!rawTag.endsWith('/')) {
        const reClose = RAWTEXT_CLOSE_RES[tagName];
        reClose.lastIndex = i;
        const m = reClose.exec(input);
        const closeGt = m ? input.indexOf('>', m.index + tagName.length + 2) : -1;
        i = closeGt === -1 ? len : closeGt + 1;
      }
      continue;
    }

    if (!isClosing && DROP_CONTENT_TAGS.has(tagName)) {
      if (!rawTag.endsWith('/')) {
        let closeIdx = lastDropCloseIdx.get(tagName);
        if (closeIdx === undefined) {
          closeIdx = -1;
          const reClose = new RegExp(`<\\s*/\\s*${tagName}(?=[\\s/>])`, 'gi');
          let cm;
          while ((cm = reClose.exec(input)) !== null) {
            if (input.indexOf('>', cm.index) !== -1) closeIdx = cm.index;
          }
          lastDropCloseIdx.set(tagName, closeIdx);
        }
        if (i <= closeIdx) {
          dropTag = tagName;
          dropDepth = 1;
        }
      }
      continue;
    }

    // Strictly allowlisted video <iframe> (YouTube / Vimeo HTTPS embed ONLY; inner subtree always dropped)
    if (tagName === 'iframe') {
      if (!isClosing) {
        const attrPart = body.slice(nameMatch[0].length).replace(/\/\s*$/, '');
        const parsedAttrs = parseAttributes(attrPart);
        const srcEntry = parsedAttrs.find(([k]) => k === 'src');
        const canonicalSrc = srcEntry ? isAllowedEmbedIframeUrl(srcEntry[1]) : null;
        if (canonicalSrc) {
          const titleEntry = parsedAttrs.find(([k]) => k === 'title');
          const widthEntry = parsedAttrs.find(([k]) => k === 'width');
          const heightEntry = parsedAttrs.find(([k]) => k === 'height');
          const safeTitle = escapeHtml(decodeHtmlAttrEntities(titleEntry?.[1] || 'Embedded video').slice(0, 140));
          const safeW = widthEntry && /^\d{1,4}$/.test(widthEntry[1].trim()) ? ` width="${widthEntry[1].trim()}"` : '';
          const safeH = heightEntry && /^\d{1,4}$/.test(heightEntry[1].trim()) ? ` height="${heightEntry[1].trim()}"` : '';
          out.push(
            `<iframe src="${escapeHtml(canonicalSrc)}"${safeW}${safeH} title="${safeTitle}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`
          );
        }
        if (!rawTag.endsWith('/')) {
          if (lastIframeCloseIdx === null) {
            lastIframeCloseIdx = -1;
            const reCloseIframe = /<\s*\/\s*iframe\b/gi;
            let cm;
            while ((cm = reCloseIframe.exec(input)) !== null) lastIframeCloseIdx = cm.index;
          }
          if (i <= lastIframeCloseIdx) {
            dropTag = 'iframe';
            dropDepth = 1;
          }
        }
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tagName)) {
      // Strip unknown tag itself (keep inner text for benign unknown wrappers)
      continue;
    }

    if (isClosing) {
      if (VOID_TAGS.has(tagName)) continue;
      if (!openTagCounts.get(tagName)) continue;
      const idx = openStack.lastIndexOf(tagName);
      if (idx !== -1) {
        while (openStack.length > idx) {
          const popped = openStack.pop();
          openTagCounts.set(popped, Math.max(0, (openTagCounts.get(popped) || 1) - 1));
          out.push(`</${popped}>`);
        }
      }
      continue;
    }

    const attrPart = body.slice(nameMatch[0].length).replace(/\/\s*$/, '');
    const parsedAttrs = parseAttributes(attrPart);
    const safeAttrs = serializeSafeAttrs(tagName, parsedAttrs);

    if (VOID_TAGS.has(tagName)) {
      out.push(`<${tagName}${safeAttrs}>`);
    } else if (openStack.length < 128) {
      out.push(`<${tagName}${safeAttrs}>`);
      openStack.push(tagName);
      openTagCounts.set(tagName, (openTagCounts.get(tagName) || 0) + 1);
    }
  }

  // Close any remaining unclosed whitelisted tags
  while (openStack.length) {
    out.push(`</${openStack.pop()}>`);
  }

  return out.join('').trim();
}

const STRIP_TEXT_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  '#x27': "'",
  nbsp: ' ',
};

export function stripHtmlToText(html = '') {
  if (!html) return '';
  const input = String(html);
  const lower = input.toLowerCase();
  const len = input.length;
  const out = [];
  let svgDepth = 0;
  let i = 0;

  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      if (svgDepth === 0) out.push(input.slice(i));
      break;
    }
    if (lt > i && svgDepth === 0) {
      out.push(input.slice(i, lt));
    }

    // HTML comment <!-- ... -->
    if (input.startsWith('<!--', lt)) {
      const endComment = input.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      if (svgDepth === 0) out.push(' ');
      continue;
    }

    // Find closing '>' respecting quoted attributes
    let gt = -1;
    let inQuote = null;
    for (let j = lt + 1; j < len; j++) {
      const ch = input[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      } else if (ch === '<') {
        gt = -2;
        i = j;
        break;
      }
    }

    if (gt === -2) {
      if (svgDepth === 0) out.push(' ');
      continue;
    }
    if (gt === -1) {
      // Unclosed trailing '<...' tag — drop remainder cleanly
      break;
    }

    const rawTag = input.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!rawTag) {
      if (svgDepth === 0) out.push(' ');
      continue;
    }

    const isClosing = rawTag.startsWith('/');
    const body = isClosing ? rawTag.slice(1).trim() : rawTag;
    const nameMatch = body.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
    const tagName = nameMatch ? nameMatch[1].toLowerCase() : '';
    const isSelfClosing = rawTag.endsWith('/');

    if (svgDepth > 0) {
      if (tagName === 'svg') {
        if (isClosing) svgDepth = Math.max(0, svgDepth - 1);
        else if (!isSelfClosing) svgDepth++;
      }
      continue;
    }

    if (!isClosing && !isSelfClosing && (tagName === 'script' || tagName === 'style')) {
      // Linear-time RAWTEXT block skip to matching </script> or </style>
      const needle = `</${tagName}`;
      let searchFrom = i;
      let closedAt = -1;
      while (searchFrom < len) {
        const idx = lower.indexOf(needle, searchFrom);
        if (idx === -1) break;
        const after = lower[idx + needle.length];
        if (after === '>' || after === '/' || (after && /\s/.test(after))) {
          const closeGt = input.indexOf('>', idx + needle.length);
          closedAt = closeGt === -1 ? len : closeGt + 1;
          break;
        }
        searchFrom = idx + needle.length;
      }
      i = closedAt === -1 ? len : closedAt;
      out.push(' ');
      continue;
    }

    if (!isClosing && !isSelfClosing && tagName === 'svg') {
      svgDepth = 1;
      out.push(' ');
      continue;
    }

    out.push(' ');
  }

  // Single non-cascading entity decode pass (prevents &amp;lt;script&amp;gt; -> <script>)
  return out
    .join('')
    .replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/gi, (_, ent) => STRIP_TEXT_ENTITY_MAP[ent.toLowerCase()] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ============================================================================
// Constant-Time Comparison, SSRF Guard, Rate Limiting & Security Headers
// ============================================================================

export function timingSafeEqualStr(a, b) {
  const s1 = String(a ?? '');
  const s2 = String(b ?? '');
  const enc = new TextEncoder();
  const b1 = enc.encode(s1);
  const b2 = enc.encode(s2);
  const maxLen = Math.max(b1.length, b2.length);
  let diff = b1.length ^ b2.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (b1[i] ?? 0) ^ (b2[i] ?? 0);
  }
  return diff === 0;
}

function parseIpv4Octets(host) {
  // Reject integer / hex / octal IPv4 obfuscations (e.g., 2130706433, 0x7f000001, 017700000001, 0177.0.0.1)
  if (/^0x[0-9a-f]+$/i.test(host) || /^0[0-7]+$/.test(host) || (/^\d+$/.test(host) && !(host.length > 1 && host.startsWith('0')))) {
    const n = /^0x/i.test(host)
      ? parseInt(host, 16)
      : (host.length > 1 && host.startsWith('0') ? parseInt(host, 8) : Number(host));
    if (Number.isFinite(n) && n >= 0 && n <= 0xffffffff) {
      return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    }
  }
  const parts = host.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(0x[0-9a-f]+|0[0-7]*|[1-9]\d*|0)$/i.test(p))) {
    const nums = parts.map((p) =>
      /^0x/i.test(p) ? parseInt(p, 16) : (p.length > 1 && p.startsWith('0') ? parseInt(p, 8) : parseInt(p, 10))
    );
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (nums.length === 4 && nums.every((n) => n <= 255)) return nums;
    // Shorthand IPv4 like 127.1 or 10.1
    const last = nums[nums.length - 1];
    if (nums.length === 2 && nums[0] <= 255 && last <= 0xffffff) {
      return [nums[0], (last >>> 16) & 255, (last >>> 8) & 255, last & 255];
    }
    if (nums.length === 3 && nums[0] <= 255 && nums[1] <= 255 && last <= 0xffff) {
      return [nums[0], nums[1], (last >>> 8) & 255, last & 255];
    }
  }
  return null;
}

function isCloudMetadataIpv4(octets) {
  const [a, b, c, d] = octets;
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud IMDS)
  if (a === 168 && b === 63 && c === 129 && d === 16) return true; // Azure WireServer
  return false;
}

function isBlockedIpv4(octets) {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (isCloudMetadataIpv4(octets)) return true;
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 relay anycast)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function expandIpv6(rawHost) {
  let h = rawHost.replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!h.includes(':')) return null;
  // Convert trailing embedded dotted IPv4 (e.g. ::ffff:127.0.0.1 or ::127.0.0.1) into 2 hex groups
  const lastColon = h.lastIndexOf(':');
  const tail = h.slice(lastColon + 1);
  if (tail.includes('.')) {
    const oct = parseIpv4Octets(tail);
    if (!oct) return null;
    const g1 = ((oct[0] << 8) | oct[1]).toString(16);
    const g2 = ((oct[2] << 8) | oct[3]).toString(16);
    h = `${h.slice(0, lastColon + 1)}${g1}:${g2}`;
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
  if (groups.some((n) => Number.isNaN(n))) return null;
  return groups;
}

function isBlockedIpv6(rawHost) {
  const g = expandIpv6(rawHost);
  if (!g) return true; // Fail closed on unparseable IPv6 literal
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  // ::ffff:0:0/96 (IPv4-mapped) -> check embedded IPv4
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isBlockedIpv4([(g6 >>> 8) & 255, g6 & 255, (g7 >>> 8) & 255, g7 & 255]);
  }
  // ::ffff:0:0:0/96 (RFC 2765 SIIT IPv4-translated) -> check embedded IPv4
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isBlockedIpv4([(g6 >>> 8) & 255, g6 & 255, (g7 >>> 8) & 255, g7 & 255]);
  }
  // ::/96 (Unspecified ::, Loopback ::1, IPv4-compatible ::w.x.y.z)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
  // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64)
  if (g0 === 0x0064 && g1 === 0xff9b) return true;
  // 100::/64 (Discard-Only)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // 2001:0::/32 (Teredo), 2001:db8::/32 (Documentation) & 2002::/16 (6to4)
  if ((g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8)) || g0 === 0x2002) return true;
  // fc00::/7 (Unique Local), fe80::/10 (Link-Local), fec0::/10 (Site-Local), ff00::/8 (Multicast), and non-2000::/3 unassigned ranges
  if ((g0 & 0xe000) !== 0x2000) return true;
  return false;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

export function isBlockedHostname(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host || host.includes('..')) return true;
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (!host.includes(':') && !host.startsWith('[') && !parseIpv4Octets(host) && !host.includes('.')) {
    return true;
  }
  return false;
}

export function isPrivateOrReservedIp(rawIp) {
  const s = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!s) return true;
  if (s.includes(':')) {
    return isBlockedIpv6(s);
  }
  const oct = parseIpv4Octets(s);
  if (!oct) return true;
  return isBlockedIpv4(oct);
}

function isLoopbackIpv6(rawHost) {
  const g = expandIpv6(rawHost);
  if (!g) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) return true;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return ((g6 >>> 8) & 255) === 127;
  }
  return false;
}

function isCloudMetadataIpv6(rawHost) {
  const g = expandIpv6(rawHost);
  if (!g) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    return isCloudMetadataIpv4([(g6 >>> 8) & 255, g6 & 255, (g7 >>> 8) & 255, g7 & 255]);
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isCloudMetadataIpv4([(g6 >>> 8) & 255, g6 & 255, (g7 >>> 8) & 255, g7 & 255]);
  }
  // AWS IMDSv6 fd00:ec2::254
  if (g0 === 0xfd00 && g1 === 0x0ec2 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 0x0254) {
    return true;
  }
  return false;
}

export function assertSafeExternalUrl(
  rawUrl,
  { requireHttps = false, allowNonStandardPorts = false, allowPrivate = false, allowLocalhost = false } = {}
) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Invalid URL');
  }
  if (requireHttps) {
    if (parsed.protocol !== 'https:') {
      throw new Error('Only https:// URLs are allowed');
    }
  } else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are allowed');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed');
  }
  if (!allowNonStandardPorts && parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Only standard HTTP/HTTPS ports (80, 443) are allowed');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host.includes('..')) throw new Error('Invalid URL hostname');

  if (host === 'metadata.google.internal' || host === 'metadata.goog' || host === 'metadata' || host.endsWith('.metadata.google.internal')) {
    throw new Error('Blocked internal or loopback hostname');
  }

  const isLoopbackName = host === 'localhost' || host === 'localhost.localdomain' || host === 'ip6-localhost' || host === 'ip6-loopback' || host.endsWith('.localhost');
  if (isBlockedHostname(host)) {
    if (!(allowPrivate || (allowLocalhost && isLoopbackName))) {
      throw new Error(host.includes('.') || BLOCKED_HOSTNAMES.has(host) ? 'Blocked internal or loopback hostname' : 'Single-label internal hostnames are not allowed');
    }
  }

  if (host.includes(':') || host.startsWith('[')) {
    if (isBlockedIpv6(host)) {
      if (isCloudMetadataIpv6(host) || !(allowPrivate || (allowLocalhost && isLoopbackIpv6(host)))) {
        throw new Error('Blocked private or loopback IPv6 address');
      }
    }
  } else {
    const octets = parseIpv4Octets(host);
    if (octets) {
      if (isBlockedIpv4(octets)) {
        if (isCloudMetadataIpv4(octets) || !(allowPrivate || (allowLocalhost && octets[0] === 127))) {
          throw new Error('Blocked private, loopback, or metadata IPv4 address');
        }
      }
    }
  }
  return parsed;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CROSS_ORIGIN_STRIP_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'x-vyplo-signature',
  'x-goog-api-key',
  'x-api-key',
  'api-key',
]);

function normalizeRequestHeaders(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const pair of headers) {
      if (Array.isArray(pair) && pair.length >= 2) {
        out[String(pair[0])] = String(pair[1]);
      }
    }
    return out;
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
  }
  return out;
}

async function cancelResponseBodySafely(res) {
  try {
    if (res?.body && !res.bodyUsed && typeof res.body.cancel === 'function') {
      await res.body.cancel();
    }
  } catch {}
}

export async function safeFetchExternal(rawUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body = undefined,
    maxBytes = 15 * 1024 * 1024,
    timeoutMs = 10000,
    maxRedirects = 3,
    readBody = true,
    requireHttps = false,
    allowNonStandardPorts = false,
    allowPrivate = false,
    allowLocalhost = false,
    sameOriginOnly = false,
    fetchImpl = null,
  } = options;

  const upperMethod = String(method || 'GET').toUpperCase();
  const effectiveMaxRedirects = upperMethod === 'GET' || upperMethod === 'HEAD' ? Math.max(0, Number(maxRedirects) || 0) : 0;
  const allowPriv = Boolean(allowPrivate || allowLocalhost);
  const urlGuardOpts = {
    requireHttps,
    allowNonStandardPorts,
    allowPrivate: Boolean(allowPrivate),
    allowLocalhost: Boolean(allowLocalhost),
  };

  let parsedCur = assertSafeExternalUrl(rawUrl, urlGuardOpts);
  const initialOrigin = parsedCur.origin;
  let currentUrl = parsedCur.toString();
  let reqHeaders = normalizeRequestHeaders(headers);
  let res;

  const totalTimeoutMs = Math.max(100, Number(timeoutMs) || 10000);
  const deadline = Date.now() + totalTimeoutMs;
  const usePinned = Boolean(_pinnedTransport && !fetchImpl && globalThis.fetch === INITIAL_GLOBAL_FETCH);
  const activeFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;

  for (let hop = 0; hop <= effectiveMaxRedirects; hop++) {
    const hopTimeoutMs = hop === 0 ? totalTimeoutMs : deadline - Date.now();
    if (hopTimeoutMs <= 0) {
      throw new Error('External request timed out');
    }
    if (usePinned) {
      res = await _pinnedTransport({
        url: currentUrl,
        method: upperMethod,
        headers: reqHeaders,
        body,
        timeoutMs: hopTimeoutMs,
        maxBytes,
        allowPrivate: allowPriv,
      });
    } else {
      if (typeof activeFetch !== 'function') {
        throw new Error('Fetch implementation unavailable');
      }
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(hopTimeoutMs)
        : undefined;
      res = await activeFetch(currentUrl, { method: upperMethod, headers: reqHeaders, body, redirect: 'manual', signal });
    }
    if (REDIRECT_STATUSES.has(res.status)) {
      const loc = res.headers.get('location');
      await cancelResponseBodySafely(res);
      if (!loc) break;
      if (hop === effectiveMaxRedirects) throw new Error('Redirect blocked or too many redirects');
      const nextParsed = assertSafeExternalUrl(new URL(loc, currentUrl).toString(), urlGuardOpts);
      if (sameOriginOnly && nextParsed.origin !== initialOrigin) {
        throw new Error('Redirect blocked: cross-origin redirect not allowed');
      }
      if (parsedCur.protocol === 'https:' && nextParsed.protocol !== 'https:') {
        throw new Error('Blocked HTTPS-to-HTTP redirect downgrade');
      }
      if (nextParsed.origin !== parsedCur.origin) {
        const cleaned = {};
        for (const [k, v] of Object.entries(reqHeaders)) {
          if (CROSS_ORIGIN_STRIP_HEADERS.has(k.toLowerCase())) continue;
          cleaned[k] = v;
        }
        reqHeaders = cleaned;
      }
      parsedCur = nextParsed;
      currentUrl = nextParsed.toString();
      continue;
    }
    break;
  }

  if (!readBody) {
    await cancelResponseBodySafely(res);
    return { response: res, bytes: null, finalUrl: currentUrl };
  }

  const rawCl = res.headers?.get?.('content-length');
  if (rawCl !== null && rawCl !== undefined && rawCl !== '') {
    const declaredLen = Number(String(rawCl).trim());
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      await cancelResponseBodySafely(res);
      throw new Error(`Remote payload exceeds maximum allowed size (${maxBytes} bytes)`);
    }
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`Remote payload exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    return { response: res, bytes: buf, finalUrl: currentUrl };
  }

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value || 0);
    total += chunk.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch {}
      throw new Error(`Remote payload exceeds maximum allowed size (${maxBytes} bytes)`);
    }
    chunks.push(chunk);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return { response: res, bytes: merged, finalUrl: currentUrl };
}

const AUTH_RATE_BUCKETS = new Map();
const PUBLIC_RATE_BUCKETS = new Map();
const MAX_RATE_KEYS = 10000;

function pickRateBucket(key) {
  const k = String(key || '');
  if (/^(login|2fa|forgot|magic|totp|pw-change|api-auth|wp-auth|mcp-auth|passkey|email-auth|demo-login|setup)/.test(k)) {
    return { map: AUTH_RATE_BUCKETS, isAuth: true };
  }
  return { map: PUBLIC_RATE_BUCKETS, isAuth: false };
}

function normalizeRateOpts(optsOrMax, maybeWindowMs) {
  if (typeof optsOrMax === 'number') {
    return {
      maxRequests: optsOrMax,
      windowMs: typeof maybeWindowMs === 'number' && maybeWindowMs > 0 ? maybeWindowMs : 15 * 60 * 1000,
    };
  }
  return {
    maxRequests: optsOrMax?.maxRequests ?? 10,
    windowMs: optsOrMax?.windowMs ?? 15 * 60 * 1000,
  };
}

export function isRateLimited(rawKey, optsOrMax = {}, maybeWindowMs = undefined) {
  const { maxRequests } = normalizeRateOpts(optsOrMax, maybeWindowMs);
  const key = String(rawKey || '').slice(0, 128);
  const { map } = pickRateBucket(key);
  const now = Date.now();
  const cur = map.get(key);
  if (cur && cur.resetAt > now) {
    if (cur.count >= maxRequests) {
      return { limited: true, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((cur.resetAt - now) / 1000)) };
    }
    return { limited: false, remaining: maxRequests - cur.count, retryAfterSec: 0 };
  }
  return { limited: false, remaining: maxRequests, retryAfterSec: 0 };
}

export function checkRateLimit(rawKey, optsOrMax = {}, maybeWindowMs = undefined) {
  const { maxRequests, windowMs } = normalizeRateOpts(optsOrMax, maybeWindowMs);
  const key = String(rawKey || '').slice(0, 128);
  const { map } = pickRateBucket(key);
  const now = Date.now();
  const cur = map.get(key);
  if (cur && cur.resetAt > now) {
    // Refresh Map LRU order even on blocked hits so blocked keys are not evicted first
    map.delete(key);
    map.set(key, cur);
    if (cur.count >= maxRequests) {
      return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((cur.resetAt - now) / 1000)) };
    }
    cur.count += 1;
    return { allowed: true, remaining: maxRequests - cur.count, retryAfterSec: 0 };
  }

  if (cur) map.delete(key);

  if (map.size >= MAX_RATE_KEYS) {
    // 1. Evict all expired entries first
    for (const [k, rec] of map) {
      if (rec.resetAt <= now) map.delete(k);
    }
    if (map.size >= MAX_RATE_KEYS) {
      // 2. Evict oldest non-blocked entries
      let evicted = 0;
      const targetEvict = Math.max(1, Math.floor(MAX_RATE_KEYS * 0.1));
      for (const [k, rec] of map) {
        if (rec.count < (rec.maxRequests || 1)) {
          map.delete(k);
          if (++evicted >= targetEvict) break;
        }
      }
      // 3. Fallback to oldest-LRU eviction for both public & auth buckets (never globally fail-closed)
      if (map.size >= MAX_RATE_KEYS) {
        for (const k of map.keys()) {
          map.delete(k);
          if (++evicted >= targetEvict) break;
        }
      }
    }
  }

  map.set(key, { count: 1, maxRequests, resetAt: now + windowMs });
  return { allowed: true, remaining: maxRequests - 1, retryAfterSec: 0 };
}

export function resetRateLimit(rawKey) {
  const key = String(rawKey || '').slice(0, 128);
  AUTH_RATE_BUCKETS.delete(key);
  PUBLIC_RATE_BUCKETS.delete(key);
}

const SAFE_RASTER_MEDIA_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);
export const SAFE_INLINE_MEDIA_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'video/mp4',
  'video/webm',
  'video/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/webm',
  'audio/wav',
]);

export function sniffSafeMedia(bytes, declaredMime = '', fileName = '', { imageOnly = false } = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (!u8.length) return { ok: false, error: 'Empty media file' };
  const rawMime = String(declaredMime || '').toLowerCase().split(';')[0].trim();
  if (isDangerousMediaMime(rawMime, fileName)) {
    return { ok: false, error: 'Dangerous file type blocked (SVG, HTML, XML, JS, and active formats are prohibited)' };
  }

  let sniffed = null;
  if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47 && u8[4] === 0x0d && u8[5] === 0x0a && u8[6] === 0x1a && u8[7] === 0x0a) {
    sniffed = { mime: 'image/png', ext: 'png', category: 'image' };
  } else if (u8.length >= 3 && u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) {
    sniffed = { mime: 'image/jpeg', ext: 'jpg', category: 'image' };
  } else if (u8.length >= 6 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38 && (u8[4] === 0x37 || u8[4] === 0x39) && u8[5] === 0x61) {
    sniffed = { mime: 'image/gif', ext: 'gif', category: 'image' };
  } else if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) {
    sniffed = { mime: 'image/webp', ext: 'webp', category: 'image' };
  } else if (u8.length >= 16 && u8[4] === 0x66 && u8[5] === 0x74 && u8[6] === 0x79 && u8[7] === 0x70) {
    const boxSize = ((u8[0] << 24) >>> 0) + (u8[1] << 16) + (u8[2] << 8) + u8[3];
    const brand = String.fromCharCode(u8[8], u8[9], u8[10], u8[11]).toLowerCase();
    const validMp4Brands = new Set(['isom', 'iso2', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'qt  ', 'dash', 'm4v ', 'f4v ', '3gp4', '3gp5']);
    if (boxSize >= 16 && boxSize <= u8.length) {
      if (brand === 'avif' || brand === 'avis') {
        sniffed = { mime: 'image/avif', ext: 'avif', category: 'image' };
      } else if (rawMime === 'audio/mp4' || brand === 'm4a ' || brand === 'm4b ') {
        sniffed = { mime: 'audio/mp4', ext: 'm4a', category: 'audio' };
      } else if (validMp4Brands.has(brand)) {
        sniffed = { mime: 'video/mp4', ext: 'mp4', category: 'video' };
      }
    }
  } else if (u8.length >= 5 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46 && u8[4] === 0x2d) {
    sniffed = { mime: 'application/pdf', ext: 'pdf', category: 'document' };
  } else if (u8.length >= 4 && u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) {
    sniffed = rawMime === 'audio/webm'
      ? { mime: 'audio/webm', ext: 'weba', category: 'audio' }
      : { mime: 'video/webm', ext: 'webm', category: 'video' };
  } else if (u8.length >= 4 && u8[0] === 0x4f && u8[1] === 0x67 && u8[2] === 0x67 && u8[3] === 0x53) {
    sniffed = rawMime === 'video/ogg' || /\.ogv$/i.test(String(fileName || ''))
      ? { mime: 'video/ogg', ext: 'ogv', category: 'video' }
      : { mime: 'audio/ogg', ext: 'ogg', category: 'audio' };
  } else if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x41 && u8[10] === 0x56 && u8[11] === 0x45) {
    sniffed = { mime: 'audio/wav', ext: 'wav', category: 'audio' };
  } else if (
    (u8.length >= 3 && u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) ||
    (u8.length >= 4 && u8[0] === 0xff && (u8[1] & 0xe6) === 0xe2 && u8[1] !== 0xfe && (u8[2] & 0xf0) !== 0xf0 && (u8[2] & 0x0c) !== 0x0c)
  ) {
    sniffed = { mime: 'audio/mpeg', ext: 'mp3', category: 'audio' };
  }

  if (sniffed && SAFE_RASTER_MEDIA_MIMES.has(sniffed.mime)) {
    return { ok: true, ...sniffed };
  }
  if (imageOnly) {
    return { ok: false, error: 'Unsupported or invalid raster image (allowed: PNG, JPEG, WebP, GIF, AVIF)' };
  }
  if (sniffed) {
    return { ok: true, ...sniffed };
  }
  return { ok: false, error: 'Unsupported or invalid media file format' };
}

export function isDangerousMediaMime(mime = '', fileName = '') {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  const ext = String(fileName || '').trim().replace(/[./\\]+$/, '').toLowerCase().split('.').pop() || '';
  const dangerousExts = new Set([
    'svg', 'svgz', 'html', 'htm', 'xhtml', 'xml', 'xsl', 'xslt',
    'js', 'mjs', 'cjs', 'jsx', 'ts', 'css', 'wasm',
    'swf', 'mht', 'mhtml', 'php', 'phtml', 'jsp', 'asp', 'aspx', 'exe', 'dll', 'sh', 'bat', 'cmd', 'ps1',
  ]);
  if (dangerousExts.has(ext)) return true;
  if (!m) return false;
  return /svg|html|xml|xsl|javascript|ecmascript|jscript|livescript|shockwave|x-mixed-replace|multipart\/related|message\/rfc822|text\/css|wasm/i.test(m);
}

export function applySecurityHeaders(
  headers,
  { isAdmin = false, isMedia = false, isDangerousMedia = false, isHttps = false, isHtml = false, isApi = false, extraFrameSrc = [] } = {}
) {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', isApi && !isAdmin ? 'no-referrer' : 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (isHttps === true) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (isAdmin) {
    headers.set('X-Frame-Options', 'DENY');
    const safeFrameOrigins = [];
    if (Array.isArray(extraFrameSrc)) {
      for (const candidate of extraFrameSrc) {
        try {
          const parsed = new URL(String(candidate || '').trim());
          if (
            (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
            parsed.origin &&
            parsed.origin !== 'null' &&
            !/[\s;'"]/.test(parsed.origin) &&
            !safeFrameOrigins.includes(parsed.origin)
          ) {
            safeFrameOrigins.push(parsed.origin);
          }
        } catch {}
      }
    }
    const frameSrcDirective = [
      'https://www.youtube-nocookie.com',
      'https://www.youtube.com',
      'https://player.vimeo.com',
      ...safeFrameOrigins,
      "'self'",
    ].join(' ');
    headers.set(
      'Content-Security-Policy',
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https:; frame-src ${frameSrcDirective}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`
    );
  } else if (isApi) {
    headers.set('X-Frame-Options', 'DENY');
    if (!headers.has('Content-Security-Policy')) {
      headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    }
  } else if (isHtml) {
    headers.set('X-Frame-Options', 'SAMEORIGIN');
    if (!headers.has('Content-Security-Policy')) {
      headers.set('Content-Security-Policy', "base-uri 'self'; object-src 'none'; frame-ancestors 'self'");
    }
  }
  if (isMedia) {
    if (isDangerousMedia) {
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      headers.set('Content-Type', 'application/octet-stream');
      headers.set('Content-Disposition', 'attachment');
    } else {
      headers.set(
        'Content-Security-Policy',
        "default-src 'none'; media-src 'self'; img-src 'self'; style-src 'unsafe-inline'; object-src 'none'; script-src 'none'; base-uri 'none'"
      );
    }
  }
  return headers;
}
