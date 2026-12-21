/**
 * Vyplo SEO Pro & GEO Suite Engine (Lot 8E)
 * Pure Vanilla ES Modules — zero runtime dependencies.
 * Portable across Cloudflare Workers (D1/R2) and Node.js 22+ (node:sqlite).
 */

import { getSetting, setSetting } from './site-config.js';
import { safeFetchExternal, assertSafeExternalUrl } from './security.js';

export const VALID_TITLE_SEPARATORS = ['-', '|', '–', '—', '·', '»', '/'];
export const VALID_TWITTER_CARDS = ['summary_large_image', 'summary'];
export const VALID_MAX_IMAGE_PREVIEWS = ['none', 'standard', 'large'];
export const VALID_LOCAL_ENTITY_TYPES = ['Organization', 'Person', 'LocalBusiness'];
export const VALID_REFERRER_POLICIES = [
  'no-referrer',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
];

const DEFAULT_AI_CRAWLERS = {
  GPTBot: 'allow',
  ClaudeBot: 'allow',
  PerplexityBot: 'allow',
  'Google-Extended': 'allow',
  CCBot: 'allow',
};

export const SEO_PRO_DEFAULTS = {
  modules: {
    geo_llms: true,
    indexnow: false,
    schema: true,
    redirects: true,
    monitor_404: true,
    sitemaps: true,
    image_seo: true,
    link_counter: true,
    local_seo: false,
    edge_headers: true,
  },
  title_separator: '-',
  noindex_empty_archives: true,
  auto_detect_faq: true,
  default_og_image: '',
  twitter_card_type: 'summary_large_image',
  global_robots: {
    index: true,
    nofollow: false,
    noarchive: false,
    noimageindex: false,
    nosnippet: false,
    max_snippet: -1,
    max_video_preview: -1,
    max_image_preview: 'large',
  },
  llms_intro: '',
  llms_include_posts: true,
  llms_include_pages: true,
  llms_include_collections: true,
  ai_crawlers: { ...DEFAULT_AI_CRAWLERS },
  indexnow_enabled: false,
  indexnow_key: '',
  local_seo: {
    entity_type: 'Organization',
    name: '',
    logo_url: '',
    phone: '',
    address: '',
    same_as: [],
  },
  edge_headers: {
    html_cache_control: 'public, max-age=60, s-maxage=300',
    media_cache_control: 'public, max-age=31536000, immutable',
    hsts_enabled: true,
    referrer_policy: 'strict-origin-when-cross-origin',
    permissions_policy: 'camera=(), microphone=(), geolocation=(), payment=()',
    x_robots_rules: [],
  },
};

function stripControlChars(val, max = 500) {
  if (typeof val !== 'string' && typeof val !== 'number') return '';
  return String(val)
    .split(/[\r\n]/)[0]
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanMultilineText(val, max = 2000) {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

function cleanImageOrMediaUrl(val, max = 600) {
  const s = stripControlChars(val, max);
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) {
    return s;
  }
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    return '';
  }
  return '';
}

function cleanHttpsUrl(val, max = 600) {
  const s = stripControlChars(val, max);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    return '';
  }
  return '';
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function generateIndexNowKey() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function isValidIndexNowKey(key) {
  return typeof key === 'string' && /^[a-f0-9]{16,128}$/i.test(key.trim());
}

/**
 * Strict allowlist validator for Cache-Control header values (blocks CRLF/injection).
 */
function sanitizeCacheControl(raw, fallback) {
  const clean = stripControlChars(raw, 200).toLowerCase();
  if (!clean) return fallback;
  const parts = clean
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const safe = [];
  const SIMPLE = new Set([
    'public',
    'private',
    'no-cache',
    'no-store',
    'must-revalidate',
    'proxy-revalidate',
    'immutable',
    'no-transform',
  ]);
  for (const part of parts.slice(0, 8)) {
    if (SIMPLE.has(part)) {
      safe.push(part);
    } else {
      const m = part.match(/^(max-age|s-maxage|stale-while-revalidate|stale-if-error)=(\d{1,9})$/);
      if (m) safe.push(`${m[1]}=${m[2]}`);
    }
  }
  return safe.length ? [...new Set(safe)].join(', ') : fallback;
}

/**
 * Strict allowlist validator for Permissions-Policy header values.
 */
function sanitizePermissionsPolicy(raw, fallback) {
  const clean = stripControlChars(raw, 300);
  if (!clean) return fallback;
  const directives = clean
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);
  const safe = [];
  for (const d of directives.slice(0, 12)) {
    if (/^[a-z-]{2,32}=\((?:self|\*|"https:\/\/[a-z0-9.-]+")?(?:\s+(?:self|"https:\/\/[a-z0-9.-]+"))*\)$/.test(d)) {
      safe.push(d);
    }
  }
  return safe.length ? safe.join(', ') : fallback;
}

/**
 * Strict allowlist validator for X-Robots-Tag directive strings.
 */
function sanitizeXRobotsValue(raw) {
  const clean = stripControlChars(raw, 200).toLowerCase();
  if (!clean) return '';
  const SIMPLE = new Set([
    'all',
    'none',
    'index',
    'noindex',
    'follow',
    'nofollow',
    'noarchive',
    'nosnippet',
    'noimageindex',
    'notranslate',
    'indexifembedded',
  ]);
  const tokens = clean
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const safe = [];
  for (const tok of tokens.slice(0, 10)) {
    if (SIMPLE.has(tok)) {
      safe.push(tok);
    } else if (/^max-snippet:(-1|\d{1,4})$/.test(tok)) {
      safe.push(tok);
    } else if (/^max-video-preview:(-1|\d{1,4})$/.test(tok)) {
      safe.push(tok);
    } else if (/^max-image-preview:(none|standard|large)$/.test(tok)) {
      safe.push(tok);
    }
  }
  return safe.length ? [...new Set(safe)].join(', ') : '';
}

function sanitizeXRobotsRules(rawRules) {
  if (!Array.isArray(rawRules)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawRules.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const prefix = stripControlChars(item.prefix, 120).replace(/\s+/g, '');
    const value = sanitizeXRobotsValue(item.value);
    if (!prefix || !prefix.startsWith('/') || prefix.startsWith('//') || !value) continue;
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    out.push({ prefix, value });
  }
  return out;
}

function normalizeSeoProConfig(rawInput, existing = null) {
  const src = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput : {};
  const prev = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};

  // Modules
  const rawMods = src.modules && typeof src.modules === 'object' ? src.modules : {};
  const prevMods = prev.modules && typeof prev.modules === 'object' ? prev.modules : {};
  const modules = {};
  for (const [k, defVal] of Object.entries(SEO_PRO_DEFAULTS.modules)) {
    if (rawMods[k] !== undefined) modules[k] = Boolean(rawMods[k]);
    else if (prevMods[k] !== undefined) modules[k] = Boolean(prevMods[k]);
    else modules[k] = defVal;
  }

  // Title separator
  const sepCandidate = src.title_separator ?? prev.title_separator ?? SEO_PRO_DEFAULTS.title_separator;
  const title_separator = VALID_TITLE_SEPARATORS.includes(sepCandidate)
    ? sepCandidate
    : SEO_PRO_DEFAULTS.title_separator;

  // Archives & Social
  const noindex_empty_archives =
    src.noindex_empty_archives !== undefined
      ? Boolean(src.noindex_empty_archives)
      : prev.noindex_empty_archives !== undefined
      ? Boolean(prev.noindex_empty_archives)
      : SEO_PRO_DEFAULTS.noindex_empty_archives;

  const auto_detect_faq =
    src.auto_detect_faq !== undefined
      ? Boolean(src.auto_detect_faq)
      : prev.auto_detect_faq !== undefined
      ? Boolean(prev.auto_detect_faq)
      : SEO_PRO_DEFAULTS.auto_detect_faq;

  const default_og_image = cleanImageOrMediaUrl(
    src.default_og_image !== undefined ? src.default_og_image : prev.default_og_image ?? ''
  );

  const cardCandidate = src.twitter_card_type ?? prev.twitter_card_type ?? SEO_PRO_DEFAULTS.twitter_card_type;
  const twitter_card_type = VALID_TWITTER_CARDS.includes(cardCandidate)
    ? cardCandidate
    : SEO_PRO_DEFAULTS.twitter_card_type;

  // Global robots
  const rawRob = src.global_robots && typeof src.global_robots === 'object' ? src.global_robots : {};
  const prevRob = prev.global_robots && typeof prev.global_robots === 'object' ? prev.global_robots : {};
  const imgPrevCandidate =
    rawRob.max_image_preview ?? prevRob.max_image_preview ?? SEO_PRO_DEFAULTS.global_robots.max_image_preview;
  const global_robots = {
    index:
      rawRob.index !== undefined
        ? Boolean(rawRob.index)
        : prevRob.index !== undefined
        ? Boolean(prevRob.index)
        : SEO_PRO_DEFAULTS.global_robots.index,
    nofollow:
      rawRob.nofollow !== undefined
        ? Boolean(rawRob.nofollow)
        : prevRob.nofollow !== undefined
        ? Boolean(prevRob.nofollow)
        : SEO_PRO_DEFAULTS.global_robots.nofollow,
    noarchive:
      rawRob.noarchive !== undefined
        ? Boolean(rawRob.noarchive)
        : prevRob.noarchive !== undefined
        ? Boolean(prevRob.noarchive)
        : SEO_PRO_DEFAULTS.global_robots.noarchive,
    noimageindex:
      rawRob.noimageindex !== undefined
        ? Boolean(rawRob.noimageindex)
        : prevRob.noimageindex !== undefined
        ? Boolean(prevRob.noimageindex)
        : SEO_PRO_DEFAULTS.global_robots.noimageindex,
    nosnippet:
      rawRob.nosnippet !== undefined
        ? Boolean(rawRob.nosnippet)
        : prevRob.nosnippet !== undefined
        ? Boolean(prevRob.nosnippet)
        : SEO_PRO_DEFAULTS.global_robots.nosnippet,
    max_snippet: clampInt(
      rawRob.max_snippet ?? prevRob.max_snippet,
      -1,
      500,
      SEO_PRO_DEFAULTS.global_robots.max_snippet
    ),
    max_video_preview: clampInt(
      rawRob.max_video_preview ?? prevRob.max_video_preview,
      -1,
      600,
      SEO_PRO_DEFAULTS.global_robots.max_video_preview
    ),
    max_image_preview: VALID_MAX_IMAGE_PREVIEWS.includes(imgPrevCandidate)
      ? imgPrevCandidate
      : SEO_PRO_DEFAULTS.global_robots.max_image_preview,
  };

  // GEO / llms.txt
  const llms_intro = cleanMultilineText(
    src.llms_intro !== undefined ? src.llms_intro : prev.llms_intro ?? '',
    2000
  );
  const llms_include_posts =
    src.llms_include_posts !== undefined
      ? Boolean(src.llms_include_posts)
      : prev.llms_include_posts !== undefined
      ? Boolean(prev.llms_include_posts)
      : true;
  const llms_include_pages =
    src.llms_include_pages !== undefined
      ? Boolean(src.llms_include_pages)
      : prev.llms_include_pages !== undefined
      ? Boolean(prev.llms_include_pages)
      : true;
  const llms_include_collections =
    src.llms_include_collections !== undefined
      ? Boolean(src.llms_include_collections)
      : prev.llms_include_collections !== undefined
      ? Boolean(prev.llms_include_collections)
      : true;

  // AI Crawlers
  const rawBots = src.ai_crawlers && typeof src.ai_crawlers === 'object' ? src.ai_crawlers : {};
  const prevBots = prev.ai_crawlers && typeof prev.ai_crawlers === 'object' ? prev.ai_crawlers : {};
  const ai_crawlers = {};
  for (const bot of Object.keys(DEFAULT_AI_CRAWLERS)) {
    const val = String(rawBots[bot] ?? prevBots[bot] ?? DEFAULT_AI_CRAWLERS[bot]).toLowerCase();
    ai_crawlers[bot] = val === 'disallow' ? 'disallow' : 'allow';
  }

  // IndexNow
  const indexnow_enabled =
    src.indexnow_enabled !== undefined
      ? Boolean(src.indexnow_enabled)
      : prev.indexnow_enabled !== undefined
      ? Boolean(prev.indexnow_enabled)
      : false;
  const candidateKey = String(src.indexnow_key ?? prev.indexnow_key ?? '').trim();
  const indexnow_key = isValidIndexNowKey(candidateKey) ? candidateKey : generateIndexNowKey();

  // Local SEO / Knowledge Graph
  const rawLocal = src.local_seo && typeof src.local_seo === 'object' ? src.local_seo : {};
  const prevLocal = prev.local_seo && typeof prev.local_seo === 'object' ? prev.local_seo : {};
  const entityCandidate = rawLocal.entity_type ?? prevLocal.entity_type ?? 'Organization';
  const rawSameAs = rawLocal.same_as !== undefined ? rawLocal.same_as : prevLocal.same_as ?? [];
  const sameAsItems = Array.isArray(rawSameAs)
    ? rawSameAs
    : typeof rawSameAs === 'string'
    ? rawSameAs.split(/[\r\n,]+/)
    : [];
  const same_as = sameAsItems
    .map((u) => cleanHttpsUrl(u, 500))
    .filter(Boolean)
    .slice(0, 20);
  const local_seo = {
    entity_type: VALID_LOCAL_ENTITY_TYPES.includes(entityCandidate) ? entityCandidate : 'Organization',
    name: stripControlChars(rawLocal.name !== undefined ? rawLocal.name : prevLocal.name ?? '', 160),
    logo_url: cleanImageOrMediaUrl(
      rawLocal.logo_url !== undefined ? rawLocal.logo_url : prevLocal.logo_url ?? ''
    ),
    phone: stripControlChars(rawLocal.phone !== undefined ? rawLocal.phone : prevLocal.phone ?? '', 40),
    address: stripControlChars(rawLocal.address !== undefined ? rawLocal.address : prevLocal.address ?? '', 260),
    same_as,
  };

  // Edge Headers
  const rawEh = src.edge_headers && typeof src.edge_headers === 'object' ? src.edge_headers : {};
  const prevEh = prev.edge_headers && typeof prev.edge_headers === 'object' ? prev.edge_headers : {};
  const refCandidate = stripControlChars(
    rawEh.referrer_policy ?? prevEh.referrer_policy ?? SEO_PRO_DEFAULTS.edge_headers.referrer_policy,
    60
  );
  const edge_headers = {
    html_cache_control: sanitizeCacheControl(
      rawEh.html_cache_control ?? prevEh.html_cache_control,
      SEO_PRO_DEFAULTS.edge_headers.html_cache_control
    ),
    media_cache_control: sanitizeCacheControl(
      rawEh.media_cache_control ?? prevEh.media_cache_control,
      SEO_PRO_DEFAULTS.edge_headers.media_cache_control
    ),
    hsts_enabled:
      rawEh.hsts_enabled !== undefined
        ? Boolean(rawEh.hsts_enabled)
        : prevEh.hsts_enabled !== undefined
        ? Boolean(prevEh.hsts_enabled)
        : SEO_PRO_DEFAULTS.edge_headers.hsts_enabled,
    referrer_policy: VALID_REFERRER_POLICIES.includes(refCandidate)
      ? refCandidate
      : SEO_PRO_DEFAULTS.edge_headers.referrer_policy,
    permissions_policy: sanitizePermissionsPolicy(
      rawEh.permissions_policy ?? prevEh.permissions_policy,
      SEO_PRO_DEFAULTS.edge_headers.permissions_policy
    ),
    x_robots_rules: sanitizeXRobotsRules(
      rawEh.x_robots_rules !== undefined ? rawEh.x_robots_rules : prevEh.x_robots_rules ?? []
    ),
  };

  return {
    modules,
    title_separator,
    noindex_empty_archives,
    auto_detect_faq,
    default_og_image,
    twitter_card_type,
    global_robots,
    llms_intro,
    llms_include_posts,
    llms_include_pages,
    llms_include_collections,
    ai_crawlers,
    indexnow_enabled,
    indexnow_key,
    local_seo,
    edge_headers,
  };
}

export async function getSeoProConfig(ctx) {
  let stored = null;
  try {
    stored = await getSetting(ctx, 'seo_pro_config');
  } catch {
    stored = null;
  }
  return normalizeSeoProConfig(stored || {}, null);
}

export async function saveSeoProConfig(ctx, input = {}) {
  let existing = null;
  try {
    existing = await getSetting(ctx, 'seo_pro_config');
  } catch {
    existing = null;
  }
  const normalized = normalizeSeoProConfig(input, existing);
  await setSetting(ctx, 'seo_pro_config', normalized);
  return normalized;
}

/**
 * Build a clean `<meta name="robots" content="...">` directive string.
 */
export function buildRobotsMetaString(robotsObj, fallbackNoindex = false) {
  const r = robotsObj && typeof robotsObj === 'object' ? robotsObj : {};
  const shouldIndex = fallbackNoindex
    ? false
    : r.index !== false && r.robots_index !== 0;
  const shouldFollow = !(r.nofollow === true || r.robots_follow === 0);

  const parts = [shouldIndex ? 'index' : 'noindex', shouldFollow ? 'follow' : 'nofollow'];

  if (r.noarchive === true) parts.push('noarchive');
  if (r.noimageindex === true || r.robots_noimageindex === 1) parts.push('noimageindex');
  if (r.nosnippet === true) parts.push('nosnippet');

  if (shouldIndex && r.nosnippet !== true) {
    if (r.max_snippet !== undefined && r.max_snippet !== null && r.max_snippet !== '') {
      const ms = clampInt(r.max_snippet, -1, 500, -1);
      parts.push(`max-snippet:${ms}`);
    }
    if (r.max_video_preview !== undefined && r.max_video_preview !== null && r.max_video_preview !== '') {
      const mv = clampInt(r.max_video_preview, -1, 600, -1);
      parts.push(`max-video-preview:${mv}`);
    }
    if (r.max_image_preview && VALID_MAX_IMAGE_PREVIEWS.includes(String(r.max_image_preview))) {
      parts.push(`max-image-preview:${String(r.max_image_preview)}`);
    }
  }

  return parts.join(', ');
}

/**
 * Generate clean robots.txt User-agent blocks for AI crawlers (GPTBot, ClaudeBot, PerplexityBot, etc.).
 */
export function buildAiCrawlerRobotsBlock(aiCrawlers = {}) {
  const cfg = aiCrawlers && typeof aiCrawlers === 'object' ? aiCrawlers : DEFAULT_AI_CRAWLERS;
  const entries = Object.keys(cfg).length ? Object.entries(cfg) : Object.entries(DEFAULT_AI_CRAWLERS);
  const blocks = [];

  for (const [rawBot, rawAction] of entries) {
    const bot = stripControlChars(rawBot, 64);
    if (!bot || !/^[A-Za-z0-9._-]+$/.test(bot)) continue;
    const action = String(rawAction || 'allow').toLowerCase() === 'disallow' ? 'Disallow: /' : 'Allow: /';
    blocks.push(`User-agent: ${bot}\n${action}`);
  }

  return blocks.join('\n\n');
}

function collectDeclaredRobotsAgents(robotsText = '') {
  const declared = new Set();
  const lines = String(robotsText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf('#');
    const clean = (hashIdx === -1 ? rawLine : rawLine.slice(0, hashIdx)).trim();
    if (!clean) continue;
    const colonIdx = clean.indexOf(':');
    if (colonIdx === -1) continue;
    const directive = clean.slice(0, colonIdx).trim().toLowerCase();
    if (directive === 'user-agent') {
      const agent = clean.slice(colonIdx + 1).trim().toLowerCase();
      if (agent) declared.add(agent);
    }
  }
  return declared;
}

/**
 * Assemble effective robots.txt combining global indexing, site-mode-aware Sitemap URL,
 * and GEO AI crawler controls (shared by live `/robots.txt` and RFC 9309 Bot Tester).
 */
export function buildEffectiveRobotsTxt(
  robotsContent = '',
  {
    allowIndexing = true,
    aiCrawlers = null,
    geoEnabled = true,
    siteUrl = '',
    isBuiltInFrontendEnabled = true,
    frontendUrl = '',
    staticBlogDir = '',
  } = {}
) {
  if (!allowIndexing) {
    return 'User-agent: *\nDisallow: /\n';
  }
  let body = String(robotsContent || '');
  const cleanSiteUrl = String(siteUrl || '').trim().replace(/\/+$/, '');
  const cleanFrontendUrl = String(frontendUrl || '').trim().replace(/\/+$/, '');
  const cleanBlogDir = String(staticBlogDir || '').trim().replace(/^\/+|\/+$/g, '');

  const placeholderSitemapRe = /https:\/\/(?:example\.com|vyplo\.(?:dev|app))\/sitemap\.xml/gi;
  const placeholderSitemapLineRe = /^\s*sitemap:\s*https:\/\/(?:example\.com|vyplo\.(?:dev|app))\/sitemap\.xml\s*$/i;

  if (placeholderSitemapRe.test(body)) {
    placeholderSitemapRe.lastIndex = 0;
    let targetSitemap = '';
    if (isBuiltInFrontendEnabled) {
      targetSitemap = cleanSiteUrl ? `${cleanSiteUrl}/sitemap.xml` : 'https://example.com/sitemap.xml';
    } else if (cleanBlogDir && cleanSiteUrl) {
      targetSitemap = `${cleanSiteUrl}/${cleanBlogDir}/sitemap.xml`;
    } else if (cleanFrontendUrl) {
      targetSitemap = `${cleanFrontendUrl}/sitemap.xml`;
    }
    if (targetSitemap) {
      body = body.replace(placeholderSitemapRe, targetSitemap);
    } else {
      body = body
        .split(/\r?\n/)
        .filter((line) => !placeholderSitemapLineRe.test(line))
        .join('\n');
    }
  }

  if (geoEnabled !== false && aiCrawlers && typeof aiCrawlers === 'object') {
    const disallowedBots = Object.entries(aiCrawlers).filter(
      ([, action]) => String(action || '').toLowerCase() === 'disallow'
    );
    if (disallowedBots.length > 0) {
      const declaredAgents = collectDeclaredRobotsAgents(body);
      const unmentionedEntries = Object.entries(aiCrawlers).filter(
        ([bot]) => !declaredAgents.has(String(bot || '').trim().toLowerCase())
      );
      const hasUnmentionedDisallow = disallowedBots.some(
        ([bot]) => !declaredAgents.has(String(bot || '').trim().toLowerCase())
      );
      if (hasUnmentionedDisallow && unmentionedEntries.length > 0) {
        const aiBlock = buildAiCrawlerRobotsBlock(Object.fromEntries(unmentionedEntries));
        if (aiBlock) {
          body = `${body.trimEnd()}\n\n# AI Crawler Controls (GEO)\n${aiBlock}\n`;
        }
      }
    }
  }

  return body;
}

/**
 * Strictly O(n) linear-time RFC 9309 robots.txt path pattern matcher supporting `*` and trailing `$`.
 * Immune to ReDoS regardless of wildcard count.
 */
function matchRobotsPattern(path, rawPattern) {
  if (!rawPattern) return false;
  const anchoredEnd = rawPattern.endsWith('$');
  const pat = anchoredEnd ? rawPattern.slice(0, -1) : rawPattern;
  const sLen = path.length;
  const pLen = pat.length;

  let si = 0;
  let pi = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (si < sLen) {
    if (pi < pLen && pat[pi] === '*') {
      starIdx = pi;
      matchIdx = si;
      pi++;
    } else if (pi < pLen && pat[pi] === path[si]) {
      si++;
      pi++;
    } else if (!anchoredEnd && pi === pLen) {
      return true;
    } else if (starIdx !== -1) {
      pi = starIdx + 1;
      matchIdx++;
      si = matchIdx;
    } else {
      return false;
    }
  }

  while (pi < pLen && pat[pi] === '*') pi++;
  return pi === pLen;
}

function extractTargetPath(targetUrl) {
  const s = String(targetUrl || '/').trim();
  if (!s) return '/';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return (u.pathname || '/') + (u.search || '');
    } catch {
      return '/';
    }
  }
  return s.startsWith('/') ? s : `/${s}`;
}

/**
 * RFC 9309-compliant robots.txt tester with longest-prefix precedence and directive linting.
 * Returns { allowed, matchedRule, matchedGroup, warnings }.
 */
export function testRobotsTxt(robotsContent = '', targetUrl = '/', userAgent = '*', options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const text =
    opts.aiCrawlers || opts.allowIndexing === false
      ? buildEffectiveRobotsTxt(robotsContent, {
          allowIndexing: opts.allowIndexing !== false,
          aiCrawlers: opts.aiCrawlers || null,
          geoEnabled: opts.geoEnabled !== false,
        })
      : String(robotsContent || '');
  const targetPath = extractTargetPath(targetUrl);
  const ua = stripControlChars(userAgent || '*', 100) || '*';
  const uaLower = ua.toLowerCase();

  const KNOWN_DIRECTIVES = new Set([
    'user-agent',
    'allow',
    'disallow',
    'sitemap',
    'crawl-delay',
    'host',
  ]);

  const warnings = [];
  const groups = [];
  let currentGroup = null;
  let sawRuleInGroup = false;

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const hashIdx = rawLine.indexOf('#');
    const cleanLine = (hashIdx === -1 ? rawLine : rawLine.slice(0, hashIdx)).trim();
    if (!cleanLine) continue;

    const colonIdx = cleanLine.indexOf(':');
    if (colonIdx === -1) {
      warnings.push(`Line ${lineNum}: invalid syntax (missing ":")`);
      continue;
    }

    const directive = cleanLine.slice(0, colonIdx).trim().toLowerCase();
    const value = cleanLine.slice(colonIdx + 1).trim();

    if (!KNOWN_DIRECTIVES.has(directive)) {
      warnings.push(`Line ${lineNum}: unknown directive "${directive}"`);
      continue;
    }

    if (directive === 'user-agent') {
      if (!value) {
        warnings.push(`Line ${lineNum}: empty User-agent value`);
        continue;
      }
      if (!currentGroup || sawRuleInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        sawRuleInGroup = false;
      }
      currentGroup.agents.push(value);
      continue;
    }

    if (directive === 'allow' || directive === 'disallow') {
      if (!currentGroup) {
        warnings.push(`Line ${lineNum}: "${directive}" rule appears before any User-agent directive`);
        continue;
      }
      sawRuleInGroup = true;
      currentGroup.rules.push({
        type: directive,
        pattern: value,
        line: lineNum,
      });
    }
  }

  // Detect contradicting Allow/Disallow rules on the exact same pattern within a group
  for (const grp of groups) {
    const allowedPatterns = new Set();
    const disallowedPatterns = new Set();
    for (const rule of grp.rules) {
      if (!rule.pattern) continue;
      if (rule.type === 'allow') allowedPatterns.add(rule.pattern);
      else disallowedPatterns.add(rule.pattern);
    }
    for (const pat of allowedPatterns) {
      if (disallowedPatterns.has(pat)) {
        warnings.push(
          `Contradicting Allow and Disallow rules for "${pat}" in group "${grp.agents.join(', ')}"`
        );
      }
    }
  }

  // RFC 9309 group selection: most specific matching product token wins; fallback to '*'
  let bestSpecificity = -1;
  let winningGroups = [];
  let winningAgentName = null;

  for (const grp of groups) {
    let grpBest = -1;
    let grpAgent = null;
    for (const ag of grp.agents) {
      const agLower = ag.toLowerCase();
      if (agLower === '*') {
        if (grpBest < 0) {
          grpBest = 0;
          grpAgent = '*';
        }
      } else if (uaLower !== '*' && (uaLower === agLower || uaLower.startsWith(agLower))) {
        if (agLower.length > grpBest) {
          grpBest = agLower.length;
          grpAgent = ag;
        }
      }
    }
    if (grpBest >= 0) {
      if (grpBest > bestSpecificity) {
        bestSpecificity = grpBest;
        winningGroups = [grp];
        winningAgentName = grpAgent;
      } else if (grpBest === bestSpecificity) {
        winningGroups.push(grp);
      }
    }
  }

  if (!winningGroups.length) {
    return {
      allowed: true,
      matchedRule: null,
      matchedGroup: null,
      warnings,
    };
  }

  // RFC 9309 Section 2.2.2: Longest matching pattern wins; on tie, Allow wins over Disallow
  let bestRule = null;
  let bestLen = -1;

  for (const grp of winningGroups) {
    for (const rule of grp.rules) {
      if (!rule.pattern) {
        // Empty Disallow means allow all (lowest priority 0); empty Allow is ignored
        if (rule.type === 'disallow' && bestLen < 0) {
          bestLen = 0;
          bestRule = { type: 'allow', pattern: '', line: rule.line };
        }
        continue;
      }
      if (!matchRobotsPattern(targetPath, rule.pattern)) continue;
      const ruleLen = rule.pattern.length;
      if (
        ruleLen > bestLen ||
        (ruleLen === bestLen && rule.type === 'allow' && bestRule?.type === 'disallow')
      ) {
        bestLen = ruleLen;
        bestRule = { type: rule.type, pattern: rule.pattern, line: rule.line };
      }
    }
  }

  return {
    allowed: bestRule ? bestRule.type === 'allow' : true,
    matchedRule: bestRule,
    matchedGroup: winningAgentName,
    warnings,
  };
}

/**
 * Notify IndexNow API (Bing, Yandex, Naver, Seznam) of updated URLs.
 * Uses safeFetchExternal (SSRF-guarded, timeout 4s, HTTPS-only). Never throws.
 */
export async function pingIndexNow(ctx, urls = []) {
  try {
    const cfg = await getSeoProConfig(ctx);
    if (!cfg.indexnow_enabled) {
      return { ok: false, skipped: true, reason: 'IndexNow is disabled' };
    }
    const key = String(cfg.indexnow_key || '').trim();
    if (!isValidIndexNowKey(key)) {
      return { ok: false, skipped: true, reason: 'Invalid or missing IndexNow key' };
    }

    const rawList = Array.isArray(urls) ? urls : [urls];
    const baseSiteUrl = String(ctx?.siteUrl || '').trim().replace(/\/+$/, '');
    let host = '';
    let origin = '';

    if (baseSiteUrl) {
      try {
        const parsedBase = new URL(baseSiteUrl);
        host = parsedBase.host;
        origin = parsedBase.origin;
      } catch {
        host = '';
        origin = '';
      }
    }

    const urlList = [];
    const seen = new Set();
    for (const item of rawList) {
      const s = String(item || '').trim();
      if (!s) continue;
      let resolved = '';
      try {
        if (s.startsWith('/') && origin) {
          resolved = new URL(s, origin).toString();
        } else if (/^https?:\/\//i.test(s)) {
          const u = new URL(s);
          if (!host) {
            host = u.host;
            origin = u.origin;
          }
          if (u.host.toLowerCase() !== host.toLowerCase()) continue;
          resolved = u.toString();
        }
      } catch {
        continue;
      }
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        urlList.push(resolved);
        if (urlList.length >= 100) break;
      }
    }

    if (!urlList.length || !host || !origin) {
      return { ok: false, skipped: true, reason: 'No valid site URLs to submit' };
    }

    const endpoint = 'https://api.indexnow.org/indexnow';
    assertSafeExternalUrl(endpoint, { requireHttps: true });

    const payload = {
      host,
      key,
      keyLocation: `${origin}/${key}.txt`,
      urlList,
    };

    let statusCode = 0;
    let responseText = '';
    let errorMsg = '';

    try {
      const { response, bytes } = await safeFetchExternal(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
        timeoutMs: 4000,
        requireHttps: true,
        readBody: true,
        maxBytes: 16384,
      });
      statusCode = response?.status || 0;
      responseText = bytes ? new TextDecoder().decode(bytes).slice(0, 500) : '';
    } catch (err) {
      errorMsg = String(err?.message || 'IndexNow request failed').slice(0, 300);
      responseText = errorMsg;
    }

    const ok = statusCode >= 200 && statusCode < 300;
    // Best-effort log into indexnow_logs table (gracefully ignore if table does not exist)
    if (ctx?.db) {
      try {
        const loggedUrl = urlList.length === 1 ? urlList[0] : `${urlList[0]} (+${urlList.length - 1} more)`;
        await ctx.db.run(
          'INSERT INTO indexnow_logs (url, status_code, provider, ok, response_text) VALUES (?, ?, ?, ?, ?)',
          [loggedUrl.slice(0, 500), statusCode, 'indexnow', ok ? 1 : 0, responseText.slice(0, 500)]
        );
      } catch {
        // Ignore gracefully if indexnow_logs table is absent
      }
    }

    return {
      ok,
      status: statusCode,
      submitted: urlList.length,
      urls: urlList,
      error: ok ? '' : errorMsg || `HTTP ${statusCode}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      submitted: 0,
      urls: [],
      error: String(err?.message || 'IndexNow unexpected error').slice(0, 300),
    };
  }
}

/**
 * Safely apply configured Edge HTTP headers without ever overriding admin `no-store` headers.
 */
export function applyEdgeHeaders(headers, pathname = '/', cfg = null, options = {}) {
  if (!headers || typeof headers.set !== 'function') {
    return headers;
  }

  const isHttps = options === true || Boolean(options?.isHttps);
  const hasCfg = Boolean(cfg && typeof cfg === 'object');
  const edgeHeadersEnabled = hasCfg && (!cfg.modules || cfg.modules.edge_headers !== false);
  const eh = edgeHeadersEnabled && cfg.edge_headers && typeof cfg.edge_headers === 'object' ? cfg.edge_headers : {};
  const path = String(pathname || '/');
  const isAdminOrApi = path.startsWith('/admin') || path.startsWith('/api/');
  const existingCc = String(headers.get('Cache-Control') || '').toLowerCase();
  const isNoStoreOrPrivate = existingCc.includes('no-store') || existingCc.includes('private');

  // Mandatory baseline security headers (decoupled from optional SEO Pro / PlugoSPEED toggles)
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }

  const refPol = edgeHeadersEnabled ? stripControlChars(eh.referrer_policy || '', 60) : '';
  if (refPol && VALID_REFERRER_POLICIES.includes(refPol)) {
    headers.set('Referrer-Policy', refPol);
  } else if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', SEO_PRO_DEFAULTS.edge_headers.referrer_policy);
  }

  const permPol = edgeHeadersEnabled ? sanitizePermissionsPolicy(eh.permissions_policy || '', '') : '';
  if (permPol) {
    headers.set('Permissions-Policy', permPol);
  } else if (!headers.has('Permissions-Policy')) {
    headers.set('Permissions-Policy', SEO_PRO_DEFAULTS.edge_headers.permissions_policy);
  }

  // Emit HSTS strictly when served over HTTPS (never on plain HTTP / http://localhost)
  if (isHttps === true && (!edgeHeadersEnabled || eh.hsts_enabled !== false)) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  if (!edgeHeadersEnabled) {
    return headers;
  }

  if (!isAdminOrApi && !isNoStoreOrPrivate) {
    if (path.startsWith('/media/') || path.startsWith('/assets/') || path.startsWith('/_vyplo/assets/')) {
      const mediaCc = sanitizeCacheControl(eh.media_cache_control, '');
      if (mediaCc) headers.set('Cache-Control', mediaCc);
    } else {
      const htmlCc = sanitizeCacheControl(eh.html_cache_control, '');
      if (htmlCc && !existingCc) {
        headers.set('Cache-Control', htmlCc);
      }
    }
  }

  if (!isAdminOrApi && Array.isArray(eh.x_robots_rules) && eh.x_robots_rules.length) {
    const safeRules = sanitizeXRobotsRules(eh.x_robots_rules);
    let matched = null;
    for (const rule of safeRules) {
      const matches =
        rule.prefix === '/'
          ? true
          : path === rule.prefix ||
            path.startsWith(rule.prefix.endsWith('/') ? rule.prefix : `${rule.prefix}/`);
      if (matches && (!matched || rule.prefix.length > matched.prefix.length)) {
        matched = rule;
      }
    }
    const curRobots = String(headers.get('X-Robots-Tag') || '').toLowerCase();
    if (matched && matched.value && !curRobots.includes('noindex')) {
      headers.set('X-Robots-Tag', matched.value);
    }
  }

  return headers;
}

async function safeCountQuery(db, sql, params = []) {
  if (!db) return 0;
  try {
    const row = await db.first(sql, params);
    return Number(row?.c ?? row?.cnt ?? 0) || 0;
  } catch {
    return 0;
  }
}

/**
 * 15-point Site-Wide SEO & GEO Analyzer returning { score, passed, total, checks }.
 */
export async function runSiteSeoAnalyzer(ctx, siteConfig = {}, seoGlobal = {}) {
  const db = ctx?.db || null;
  const seoPro = await getSeoProConfig(ctx);
  const siteUrl = String(ctx?.siteUrl || '').trim();
  const robotsTxt = String(seoGlobal?.robots_txt || '');

  const [
    publishedEntries,
    missingTitleCount,
    missingDescCount,
    missingKwCount,
    dupKwRows,
    missingAltCount,
    unresolved404Count,
  ] = await Promise.all([
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS c FROM content WHERE status = 'published'"
    ),
    safeCountQuery(
      db,
      `SELECT COUNT(*) AS c
       FROM content_translations ct
       JOIN content c ON c.id = ct.content_id
       WHERE c.status = 'published'
         AND (
           length(trim(CASE WHEN trim(ct.seo_title) <> '' THEN ct.seo_title ELSE ct.title END)) < 15
           OR length(trim(CASE WHEN trim(ct.seo_title) <> '' THEN ct.seo_title ELSE ct.title END)) > 70
         )`
    ),
    safeCountQuery(
      db,
      `SELECT COUNT(*) AS c
       FROM content_translations ct
       JOIN content c ON c.id = ct.content_id
       WHERE c.status = 'published' AND length(trim(ct.seo_description)) < 50`
    ),
    safeCountQuery(
      db,
      `SELECT COUNT(*) AS c
       FROM content_translations ct
       JOIN content c ON c.id = ct.content_id
       WHERE c.status = 'published' AND length(trim(ct.focus_keyword)) < 2`
    ),
    (async () => {
      if (!db) return 0;
      try {
        const rows = await db.all(
          `SELECT lower(trim(ct.focus_keyword)) AS kw, ct.lang, COUNT(*) AS c
           FROM content_translations ct
           JOIN content c ON c.id = ct.content_id
           WHERE c.status = 'published' AND length(trim(ct.focus_keyword)) >= 2
           GROUP BY lower(trim(ct.focus_keyword)), ct.lang
           HAVING COUNT(*) > 1`
        );
        return Array.isArray(rows) ? rows.length : 0;
      } catch {
        return 0;
      }
    })(),
    safeCountQuery(
      db,
      "SELECT COUNT(*) AS c FROM media WHERE media_category = 'image' AND length(trim(alt_text)) = 0"
    ),
    safeCountQuery(
      db,
      'SELECT COUNT(*) AS c FROM not_found_logs WHERE hit_count >= 1'
    ),
  ]);

  const hasHttps = /^https:\/\//i.test(siteUrl);
  const indexingEnabled = Boolean(seoGlobal?.allow_indexing);
  const hasSiteIdentity =
    Boolean(String(siteConfig?.site_name || '').trim()) &&
    Boolean(String(siteConfig?.tagline || '').trim());
  const robotsTest = testRobotsTxt(robotsTxt, '/', '*');
  const robotsHasSitemap = /^sitemap:\s*https?:\/\//im.test(robotsTxt);
  const robotsValid =
    robotsTxt.trim().length > 0 &&
    robotsHasSitemap &&
    robotsTest.warnings.length === 0 &&
    (!indexingEnabled || robotsTest.allowed);
  const hasDefaultOg = Boolean(
    String(seoPro.default_og_image || seoGlobal?.default_og_image || '').trim()
  );
  const allowedAiBots = Object.values(seoPro.ai_crawlers || {}).filter((v) => v === 'allow').length;
  const geoReady = seoPro.modules.geo_llms !== false && allowedAiBots > 0;
  const sitemapsOrIndexNowOk = seoPro.modules.sitemaps !== false;

  const checks = [
    {
      id: 'https_site_url',
      ok: hasHttps,
      severity: 'critical',
      title: 'Site served over HTTPS',
      detail: hasHttps
        ? `Canonical origin uses HTTPS (${siteUrl})`
        : 'Configure an HTTPS site URL for SEO ranking and browser security',
      fixUrl: '/admin/settings',
    },
    {
      id: 'search_indexing_enabled',
      ok: indexingEnabled,
      severity: 'critical',
      title: 'Search engine indexing enabled',
      detail: indexingEnabled
        ? 'Site allows search engine indexing'
        : 'Global search indexing is currently disabled (noindex active)',
      fixUrl: '/admin/settings?tab=security',
    },
    {
      id: 'site_identity_complete',
      ok: hasSiteIdentity,
      severity: 'warning',
      title: 'Site title & tagline configured',
      detail: hasSiteIdentity
        ? `Configured as "${siteConfig.site_name}"`
        : 'Set both a Site Name and Tagline for homepage metadata & llms.txt',
      fixUrl: '/admin/settings?tab=general',
    },
    {
      id: 'robots_txt_valid',
      ok: robotsValid,
      severity: 'warning',
      title: 'Valid robots.txt with Sitemap directive',
      detail: robotsValid
        ? 'robots.txt passes RFC 9309 checks and references sitemap.xml'
        : !robotsHasSitemap
        ? 'Add a Sitemap: https://.../sitemap.xml line to robots.txt'
        : robotsTest.warnings.length
        ? `robots.txt has ${robotsTest.warnings.length} lint warning(s)`
        : 'robots.txt currently blocks crawling of "/"',
      fixUrl: '/admin/seo?tab=robots',
    },
    {
      id: 'default_og_image',
      ok: hasDefaultOg,
      severity: 'warning',
      title: 'Default Open Graph social image set',
      detail: hasDefaultOg
        ? 'Fallback social preview image is configured'
        : 'Set a default Open Graph image so shared links render rich cards',
      fixUrl: '/admin/seo?tab=titles',
    },
    {
      id: 'published_content_exists',
      ok: publishedEntries > 0,
      severity: 'critical',
      title: 'Published content available',
      detail:
        publishedEntries > 0
          ? `${publishedEntries} published post(s)/page(s) live`
          : 'Publish at least one post or page so search engines can index your site',
      fixUrl: '/admin/posts/new',
    },
    {
      id: 'seo_title_lengths',
      ok: publishedEntries > 0 && missingTitleCount === 0,
      severity: 'warning',
      title: 'SEO title lengths optimized (15–70 chars)',
      detail:
        publishedEntries === 0
          ? 'No published entries to audit yet'
          : missingTitleCount === 0
          ? 'All published translations have optimal SEO title lengths'
          : `${missingTitleCount} published translation(s) have titles shorter than 15 or longer than 70 chars`,
      fixUrl: '/admin/posts',
    },
    {
      id: 'meta_descriptions_complete',
      ok: publishedEntries > 0 && missingDescCount === 0,
      severity: 'warning',
      title: 'Meta descriptions filled (50+ chars)',
      detail:
        publishedEntries === 0
          ? 'No published entries to audit yet'
          : missingDescCount === 0
          ? 'All published translations include meta descriptions'
          : `${missingDescCount} published translation(s) are missing a meta description`,
      fixUrl: '/admin/posts',
    },
    {
      id: 'focus_keywords_assigned',
      ok: publishedEntries > 0 && missingKwCount === 0,
      severity: 'info',
      title: 'Focus keywords assigned to published content',
      detail:
        publishedEntries === 0
          ? 'No published entries to audit yet'
          : missingKwCount === 0
          ? 'Every published translation targets a focus keyword'
          : `${missingKwCount} published translation(s) do not have a focus keyword yet`,
      fixUrl: '/admin/posts',
    },
    {
      id: 'no_keyword_cannibalization',
      ok: dupKwRows === 0,
      severity: 'warning',
      title: 'No duplicate focus keywords (cannibalization)',
      detail:
        dupKwRows === 0
          ? 'All published focus keywords are unique per language'
          : `${dupKwRows} focus keyword(s) are duplicated across multiple published entries`,
      fixUrl: '/admin/posts',
    },
    {
      id: 'media_alt_text_coverage',
      ok: missingAltCount === 0,
      severity: 'warning',
      title: 'Image assets have alt text',
      detail:
        missingAltCount === 0
          ? 'All uploaded images in the Media Library have alt text'
          : `${missingAltCount} image(s) in the Media Library are missing alt text`,
      fixUrl: '/admin/media',
    },
    {
      id: 'unresolved_404_errors',
      ok: unresolved404Count === 0,
      severity: 'warning',
      title: '404 Monitor clean (no unresolved broken URLs)',
      detail:
        unresolved404Count === 0
          ? 'No unresolved 404 URLs logged'
          : `${unresolved404Count} 404 URL(s) logged — convert frequent hits to 301 redirects`,
      fixUrl: '/admin/redirects?tab=404',
    },
    {
      id: 'rich_schema_enabled',
      ok: seoPro.modules.schema !== false,
      severity: 'info',
      title: 'Structured JSON-LD Schema module active',
      detail:
        seoPro.modules.schema !== false
          ? 'Rich JSON-LD Schema markup is enabled for posts and pages'
          : 'Enable the Schema module to emit rich structured data',
      fixUrl: '/admin/seo?tab=modules',
    },
    {
      id: 'geo_llms_ai_ready',
      ok: geoReady,
      severity: 'info',
      title: 'GEO & AI Citability (/llms.txt + AI crawlers)',
      detail: geoReady
        ? `/llms.txt active with ${allowedAiBots} AI crawler(s) allowed`
        : 'Enable the GEO/llms.txt module and review AI crawler access rules',
      fixUrl: '/admin/seo?tab=geo',
    },
    {
      id: 'sitemaps_and_indexnow',
      ok: sitemapsOrIndexNowOk,
      severity: 'info',
      title: 'XML Sitemaps & Instant Indexing (IndexNow)',
      detail: sitemapsOrIndexNowOk
        ? seoPro.indexnow_enabled
          ? 'Multilingual XML Sitemaps active + IndexNow instant ping enabled'
          : 'Multilingual XML Sitemaps active (enable IndexNow for instant Bing/Yandex pings)'
        : 'Enable the XML Sitemaps module for faster search engine discovery',
      fixUrl: '/admin/seo?tab=indexnow',
    },
  ];

  const total = checks.length;
  const passed = checks.filter((c) => c.ok).length;
  const score = total > 0 ? Math.round((passed / total) * 100) : 0;

  return {
    score,
    passed,
    total,
    checks,
  };
}
