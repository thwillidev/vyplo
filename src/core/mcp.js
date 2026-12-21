/**
 * Vyplo Native Remote MCP Server (/mcp) — JSON-RPC 2.0
 * Exposes full CMS tools for Antigravity, Codex, VS Code, Claude Code, Cursor, Windsurf, and any MCP client.
 */

import { validateFeaturedMediaId } from './api-v1.js';
import { verifyRawApiToken } from './auth.js';
import { parseFieldsJson } from './collections.js';
import { isDemoMode } from './demo-mode.js';
import { applySecurityHeaders, checkRateLimit, encodeMediaUrlPath, escapeHtml, getClientIp, readBoundedJson, safeFetchExternal, sanitizeHtml, sniffSafeMedia, stripHtmlToText } from './security.js';
import { buildPublicPath, getSetting, isRootUrlMode, normalizeSiteMode, resolveEntryPublicUrl, setSetting } from './site-config.js';
import { slugify } from './translator.js';
import { dispatchWebhooks } from './webhooks.js';

const LANGS = ['ar', 'en', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];
const MCP_RESPONSE_BUDGET_BYTES = 80 * 1024;
const MCP_AUTH_MAX_FAILS = 30;
const MCP_AUTH_WINDOW_MS = 5 * 60 * 1000;
const BLOCKED_MCP_AUTH_IPS = new Map();
const MCP_AUTH_FAIL_WINDOWS = new Map();

const MCP_BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store, private',
  Vary: 'Authorization',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MCP_JSON_HEADERS = {
  ...MCP_BASE_HEADERS,
  'Content-Type': 'application/json; charset=utf-8',
};

function buildMcpHeaders(base, isHttps, extraHeaders = {}) {
  const headers = new Headers({ ...base, ...extraHeaders });
  applySecurityHeaders(headers, { isApi: true, isHttps: Boolean(isHttps) });
  return headers;
}

const SUPPORTED_STACKS = [
  { id: 'static-html', label: 'Static HTML / CSS / JS', config: 'index.html + embed.js', proxy_mode: 'same_port_static_host' },
  { id: 'wordpress', label: 'WordPress Migration', config: 'npx vyplo import database.sql', proxy_mode: 'fullstack_or_decoupled' },
  { id: 'astro', label: 'Astro (SSR / Static / Content Layer)', config: 'astro.config.*', proxy_mode: 'withVyploViteProxy' },
  { id: 'vite-react', label: 'React + Vite SPA', config: 'vite.config.*', proxy_mode: 'withVyploViteProxy' },
  { id: 'nextjs-app', label: 'Next.js App Router', config: 'next.config.*', proxy_mode: 'withVyploProxy (beforeFiles)' },
  { id: 'nextjs-pages', label: 'Next.js Pages Router', config: 'next.config.*', proxy_mode: 'withVyploProxy (beforeFiles)' },
  { id: 'nuxt', label: 'Nuxt 3 / Nuxt 4 (Vue)', config: 'nuxt.config.*', proxy_mode: 'withVyploNuxtProxy' },
  { id: 'laravel', label: 'Laravel / Blade (PHP)', config: 'routes/vyplo.php', proxy_mode: 'Laravel PSR-12 Proxy' },
  { id: 'sveltekit', label: 'SvelteKit', config: 'vite.config.*', proxy_mode: 'withVyploViteProxy + src/app.html' },
  { id: 'angular', label: 'Angular (SSR / SPA)', config: 'angular.json + vyplo.proxy.cjs', proxy_mode: 'proxyConfig' },
  { id: 'custom-rest', label: 'Any REST / GraphQL / Mobile Client', config: 'OpenAPI 3.1 + Bearer vy_...', proxy_mode: 'direct_cors_api_v1' },
];

const MCP_INSTRUCTIONS =
  'Vyplo is a zero-dependency Edge & AI-Native CMS. Call vyplo_get_integration_guide first to inspect active languages, site_mode, frontend_url, post_url_pattern, page_url_pattern, published slugs, collections, forms, and headless endpoints. Wire /api/v1/site (SEO, robots_meta/robots_txt, edge_headers, GSC, analytics, enable_internal_analytics), /api/v1/redirects, /api/comments (by content_id or slug), /api/v1/events/pageview, and /api/v1/events/not-found (404 Monitor) alongside posts and pages. Use small limit/offset pages for large sites; never overwrite existing frontend layouts when wiring data.';

function coerceStr(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

const MCP_PROMPTS = [
  {
    name: 'vyplo_wire_frontend',
    description: 'Wire an existing frontend (Next.js, Vite/React, Astro, Nuxt, SvelteKit, Angular, Laravel, or HTML) to Vyplo CMS without breaking its visual design or SEO URLs.',
    arguments: [
      { name: 'framework', description: 'Frontend framework (e.g. nextjs-app, vite-react, astro, nuxt, sveltekit, angular, laravel, static-html)', required: false },
      { name: 'lang', description: 'Primary content language (e.g. en, fr, ar)', required: false },
    ],
    build(args = {}) {
      const fw = coerceStr(args.framework).trim().slice(0, 60) || 'frontend';
      const lang = LANGS.includes(args.lang) ? args.lang : 'en';
      return [
        `Wire this ${fw} project to its live Vyplo CMS backend (primary language: ${lang}).`,
        '1. Call vyplo_get_integration_guide to inspect live URLs, site_mode, active languages, post_url_pattern, collections, forms, and headless endpoints.',
        '2. Read VYPLO_CONNECT_GUIDE.md in the project root for exact legacy data-loader file/line pointers.',
        '3. Swap only the data-fetching layer to use the generated Vyplo SDK (getSite, getPosts, getPost, getPages, getCollection, submitForm) and wire /api/v1/site (SEO, robots, GSC, analytics), /api/v1/redirects, /api/comments (or <div data-vyplo-comments="slug-or-id">), /api/v1/events/pageview, and /api/v1/events/not-found (404 Monitor) while keeping 100% of existing CSS, layout, and URL structure intact.',
        '4. Run the project typecheck/build and `npx vyplo doctor` to confirm zero regressions.',
      ].join('\n');
    },
  },
  {
    name: 'vyplo_audit_seo',
    description: 'Audit published posts and pages in Vyplo for missing SEO titles, meta descriptions, summaries, or broken metadata.',
    arguments: [
      { name: 'lang', description: 'Language to audit (default: en)', required: false },
      { name: 'limit', description: 'Max items to inspect (default: 20)', required: false },
    ],
    build(args = {}) {
      const lang = LANGS.includes(args.lang) ? args.lang : 'en';
      const rawLim = Number(coerceStr(args.limit) || 20);
      const limit = Number.isFinite(rawLim) ? Math.min(50, Math.max(1, Math.trunc(rawLim))) : 20;
      return [
        `Audit SEO metadata for up to ${limit} published entries in language "${lang}".`,
        `1. Call vyplo_list_posts(lang="${lang}", status="published", limit=${limit}) and vyplo_list_pages(lang="${lang}", status="published", limit=${limit}).`,
        '2. Inspect each candidate with vyplo_get_post or vyplo_get_page to flag missing/too-long seo_title (>60 chars), missing/too-long seo_description (>160 chars), or weak summaries.',
        '3. Propose concise improvements and apply approved updates with vyplo_update_post / vyplo_update_page.',
      ].join('\n');
    },
  },
  {
    name: 'vyplo_create_collection_page',
    description: 'Build or connect frontend pages for a Vyplo Custom Content Type (e.g. docs, changelog, portfolio).',
    arguments: [
      { name: 'collection', description: 'Collection slug (e.g. docs, changelog, portfolio)', required: true },
      { name: 'lang', description: 'Language code (default: en)', required: false },
    ],
    build(args = {}) {
      const col = coerceStr(args.collection).replace(/[^a-z0-9-]/gi, '').slice(0, 48) || 'docs';
      const lang = LANGS.includes(args.lang) ? args.lang : 'en';
      return [
        `Connect the frontend to Vyplo Custom Collection "${col}" (language: ${lang}).`,
        '1. Call vyplo_get_integration_guide to verify the live site URL and endpoints.',
        `2. Fetch collection items via getCollection('${col}', { lang: '${lang}' }) (GET /api/v1/collections/${col}).`,
        '3. Preserve the frontend design system and render both the archive view and individual item view cleanly.',
      ].join('\n');
    },
  },
  {
    name: 'vyplo_post_migration_check',
    description: 'Verify URLs, SEO metadata, JSON-LD schemas, media, and redirects after migrating an existing site into Vyplo.',
    arguments: [
      { name: 'lang', description: 'Primary language (default: en)', required: false },
    ],
    build(args = {}) {
      const lang = LANGS.includes(args.lang) ? args.lang : 'en';
      return [
        `Run a post-migration verification checklist for language "${lang}".`,
        '1. Call vyplo_get_integration_guide and vyplo_get_settings to confirm site_mode, url_mode, post_url_pattern, and active languages.',
        `2. Call vyplo_list_posts(lang="${lang}", limit=20) and vyplo_list_pages(lang="${lang}", limit=20) to verify counts and clean slugs.`,
        '3. Run `npx vyplo doctor` and `npx vyplo verify` to validate redirects, meta tags, JSON-LD, and same-origin media.',
      ].join('\n');
    },
  },
];

const MCP_TOOLS = [
  {
    name: 'vyplo_list_posts',
    description: 'List posts in Vyplo by language and status.',
    inputSchema: {
      type: 'object',
      properties: {
        lang: { type: 'string', enum: LANGS, default: 'en' },
        status: { type: 'string', enum: ['published', 'draft', 'trash'], default: 'published' },
        limit: { type: 'integer', default: 20 },
        offset: { type: 'integer', default: 0 },
      },
    },
  },
  {
    name: 'vyplo_get_post',
    description: 'Get a single post (or page when post_type="page") by numeric ID or slug.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        slug: { type: 'string' },
        lang: { type: 'string', enum: LANGS, default: 'en' },
        post_type: { type: 'string', enum: ['post', 'page'], default: 'post' },
      },
    },
  },
  {
    name: 'vyplo_get_page',
    description: 'Get a single page by numeric ID or slug.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        slug: { type: 'string' },
        lang: { type: 'string', enum: LANGS, default: 'en' },
      },
    },
  },
  {
    name: 'vyplo_create_post',
    description: 'Create a new post in Vyplo.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        lang: { type: 'string', enum: LANGS, default: 'en' },
        status: { type: 'string', enum: ['draft', 'published'], default: 'draft' },
        title: { type: 'string' },
        subtitle: { type: 'string' },
        summary: { type: 'string' },
        slug: { type: 'string' },
        body_html: { type: 'string' },
        seo_title: { type: 'string' },
        seo_description: { type: 'string' },
        featured_media_id: { type: ['integer', 'null'] },
      },
    },
  },
  {
    name: 'vyplo_update_post',
    description: 'Update an existing post by ID.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'integer' },
        lang: { type: 'string', enum: LANGS, default: 'en' },
        status: { type: 'string', enum: ['draft', 'published', 'trash'] },
        title: { type: 'string' },
        slug: { type: 'string' },
        subtitle: { type: 'string' },
        summary: { type: 'string' },
        body_html: { type: 'string' },
        seo_title: { type: 'string' },
        seo_description: { type: 'string' },
        featured_media_id: { type: ['integer', 'null'] },
      },
    },
  },
  {
    name: 'vyplo_delete_post',
    description: 'Permanently delete a post by ID.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'integer' } },
    },
  },
  {
    name: 'vyplo_list_pages',
    description: 'List pages in Vyplo by language and status.',
    inputSchema: {
      type: 'object',
      properties: {
        lang: { type: 'string', enum: LANGS, default: 'en' },
        status: { type: 'string', enum: ['published', 'draft', 'trash'], default: 'published' },
        limit: { type: 'integer', default: 20 },
        offset: { type: 'integer', default: 0 },
      },
    },
  },
  {
    name: 'vyplo_create_page',
    description: 'Create a new static page in Vyplo.',
    inputSchema: {
      type: 'object',
      required: ['title'],
      properties: {
        lang: { type: 'string', enum: LANGS, default: 'en' },
        status: { type: 'string', enum: ['draft', 'published'], default: 'published' },
        title: { type: 'string' },
        slug: { type: 'string' },
        body_html: { type: 'string' },
        seo_title: { type: 'string' },
        seo_description: { type: 'string' },
        featured_media_id: { type: ['integer', 'null'] },
      },
    },
  },
  {
    name: 'vyplo_update_page',
    description: 'Update an existing page by ID.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'integer' },
        lang: { type: 'string', enum: LANGS, default: 'en' },
        status: { type: 'string', enum: ['draft', 'published', 'trash'] },
        title: { type: 'string' },
        slug: { type: 'string' },
        body_html: { type: 'string' },
        seo_title: { type: 'string' },
        seo_description: { type: 'string' },
        featured_media_id: { type: ['integer', 'null'] },
      },
    },
  },
  {
    name: 'vyplo_list_media',
    description: 'List uploaded media assets with their public URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', default: 25 },
        offset: { type: 'integer', default: 0 },
      },
    },
  },
  {
    name: 'vyplo_upload_media_url',
    description: 'Download a remote image/file URL and store it in Vyplo Media Library.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string' },
        file_name: { type: 'string' },
        alt_text: { type: 'string' },
        title: { type: 'string' },
      },
    },
  },
  {
    name: 'vyplo_get_settings',
    description: 'Read Vyplo site_config and seo_global settings.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'vyplo_update_settings',
    description: 'Update Vyplo site settings (site_name, tagline, admin_lang, primary_author_lang, allow_indexing).',
    inputSchema: {
      type: 'object',
      properties: {
        site_name: { type: 'string' },
        tagline: { type: 'string' },
        admin_lang: { type: 'string', enum: LANGS },
        primary_author_lang: { type: 'string', enum: LANGS },
        default_lang: { type: 'string', enum: LANGS },
        allow_indexing: { type: 'boolean' },
      },
    },
  },
  {
    name: 'vyplo_get_integration_guide',
    description: 'Return live Vyplo integration context (site URL, site_mode, active languages, collections, published post slugs, embed.js snippets, REST API v1, redirects, comments, telemetry & OpenAPI URLs) to wire any frontend automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        lang: { type: 'string', enum: LANGS },
      },
    },
  },
];

function rememberAuthBucket(map, key, val) {
  if (map.size >= 4096 && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, val);
}

function recordMcpAuthFailure(rlKey) {
  const now = Date.now();
  const rl = checkRateLimit(rlKey, { maxRequests: MCP_AUTH_MAX_FAILS, windowMs: MCP_AUTH_WINDOW_MS });
  let win = MCP_AUTH_FAIL_WINDOWS.get(rlKey);
  if (!win || win.resetAt <= now) {
    win = { resetAt: now + MCP_AUTH_WINDOW_MS };
    rememberAuthBucket(MCP_AUTH_FAIL_WINDOWS, rlKey, win);
  }
  if (!rl.allowed) {
    const retryAfterSec = Math.max(1, rl.retryAfterSec || 60);
    rememberAuthBucket(BLOCKED_MCP_AUTH_IPS, rlKey, now + retryAfterSec * 1000);
    return { rateLimited: true, retryAfterSec };
  }
  if (rl.remaining <= 0) {
    rememberAuthBucket(BLOCKED_MCP_AUTH_IPS, rlKey, win.resetAt);
  }
  return { rateLimited: false, retryAfterSec: 0 };
}

async function resolveMcpAuth(request, ctx) {
  const ip = getClientIp(request, ctx);
  const rlKey = `mcp-auth:${ip}`;
  const now = Date.now();
  const blockedUntil = BLOCKED_MCP_AUTH_IPS.get(rlKey);
  if (blockedUntil && blockedUntil > now) {
    return {
      user: null,
      rateLimited: true,
      retryAfterSec: Math.max(1, Math.ceil((blockedUntil - now) / 1000)),
    };
  }
  if (blockedUntil) BLOCKED_MCP_AUTH_IPS.delete(rlKey);

  const auth = request.headers.get('Authorization') || '';
  const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
  if (!bearerMatch) {
    const rl = recordMcpAuthFailure(rlKey);
    return { user: null, ...rl };
  }
  const token = bearerMatch[1].trim();
  if (!/^vy_[0-9a-f]{48}$/.test(token)) {
    const rl = recordMcpAuthFailure(rlKey);
    return { user: null, ...rl };
  }
  const user = await verifyRawApiToken(token, ctx);
  if (!user) {
    const rl = recordMcpAuthFailure(rlKey);
    return { user: null, ...rl };
  }
  return { user, rateLimited: false, retryAfterSec: 0 };
}

function buildRpcResult(id, result, isHttps = false) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), {
    status: 200,
    headers: buildMcpHeaders(MCP_JSON_HEADERS, isHttps),
  });
}

function buildRpcError(id, code, message, status = 200, extraHeaders = {}, isHttps = false) {
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }), {
    status,
    headers: buildMcpHeaders(MCP_JSON_HEADERS, isHttps, extraHeaders),
  });
}

const textEncoder = new TextEncoder();
const utf8ByteLength = (str) => textEncoder.encode(String(str ?? '')).length;

function trimObjectToBudget(obj, budgetBytes) {
  const copy = { ...obj, truncated_for_context_budget: true, budget_bytes: budgetBytes };
  for (const arrKey of ['published_posts', 'categories', 'collections', 'forms']) {
    if (Array.isArray(copy[arrKey]) && copy[arrKey].length > 5 && utf8ByteLength(JSON.stringify(copy, null, 2)) > budgetBytes) {
      copy[arrKey] = copy[arrKey].slice(0, 5);
    }
  }
  if (utf8ByteLength(JSON.stringify(copy, null, 2)) <= budgetBytes) return copy;

  if (copy.design_blueprint !== undefined && utf8ByteLength(JSON.stringify(copy, null, 2)) > budgetBytes) {
    copy.design_blueprint = { truncated: true };
  }
  if (utf8ByteLength(JSON.stringify(copy, null, 2)) <= budgetBytes) return copy;

  const priorityKeys = ['body_text', 'body_html', 'schema_data_json', 'summary'];
  for (const k of priorityKeys) {
    if (typeof copy[k] === 'string' && copy[k].length > 128) {
      if (utf8ByteLength(JSON.stringify(copy, null, 2)) <= budgetBytes) break;
      const orig = copy[k];
      if (k === 'body_text' && typeof copy.body_html === 'string' && copy.body_html.length > 0) {
        copy[k] = orig.slice(0, 128) + '... [truncated]';
        continue;
      }
      let lo = 0;
      let hi = orig.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        copy[k] = orig.slice(0, mid) + (mid < orig.length ? '... [truncated]' : '');
        if (utf8ByteLength(JSON.stringify(copy, null, 2)) <= budgetBytes) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      copy[k] = orig.slice(0, lo) + (lo < orig.length ? '... [truncated]' : '');
    }
  }
  if (utf8ByteLength(JSON.stringify(copy, null, 2)) <= budgetBytes) return copy;

  for (let pass = 0; pass < 32 && utf8ByteLength(JSON.stringify(copy, null, 2)) > budgetBytes; pass++) {
    let longestKey = null;
    let longestLen = 0;
    for (const [k, v] of Object.entries(copy)) {
      if (k === 'truncated_for_context_budget' || k === 'budget_bytes') continue;
      const len = typeof v === 'string' ? utf8ByteLength(v) : v && typeof v === 'object' ? utf8ByteLength(JSON.stringify(v)) : 0;
      if (len > longestLen) {
        longestLen = len;
        longestKey = k;
      }
    }
    if (!longestKey || longestLen <= 32) break;
    if (typeof copy[longestKey] === 'string') {
      const nextLen = Math.floor(copy[longestKey].length / 2);
      copy[longestKey] = copy[longestKey].slice(0, nextLen) + (nextLen > 0 ? '... [truncated]' : '');
    } else if (Array.isArray(copy[longestKey])) {
      copy[longestKey] = copy[longestKey].slice(0, Math.floor(copy[longestKey].length / 2));
    } else {
      copy[longestKey] = '[truncated]';
    }
  }
  if (utf8ByteLength(JSON.stringify(copy, null, 2)) > budgetBytes) {
    for (const k of Object.keys(copy)) {
      if (k === 'truncated_for_context_budget' || k === 'budget_bytes') continue;
      delete copy[k];
      if (utf8ByteLength(JSON.stringify(copy, null, 2)) <= budgetBytes) break;
    }
  }
  return copy;
}

function buildRpcText(id, payload, isHttps = false) {
  let serialized = JSON.stringify(payload, null, 2);
  if (utf8ByteLength(serialized) > MCP_RESPONSE_BUDGET_BYTES) {
    if (Array.isArray(payload)) {
      const buildWrapper = (items, extra = {}) =>
        JSON.stringify(
          {
            items,
            truncated_for_context_budget: true,
            returned: items.length,
            total_in_batch: payload.length,
            budget_bytes: MCP_RESPONSE_BUDGET_BYTES,
            hint: 'Response trimmed to stay within 80 KB AI context budget. Pass a smaller limit or use offset pagination.',
            ...extra,
          },
          null,
          2
        );
      const kept = [];
      const wrapperOverhead = 400;
      let approxBytes = wrapperOverhead;
      let omittedOversized = false;
      for (const item of payload) {
        const prettyChunk = JSON.stringify(item === undefined ? null : item, null, 2);
        const chunkBytes = utf8ByteLength(prettyChunk) + 8 + prettyChunk.split('\n').length * 4;
        if (approxBytes + chunkBytes > MCP_RESPONSE_BUDGET_BYTES) {
          if (kept.length === 0 && item && typeof item === 'object' && !Array.isArray(item)) {
            const trimmedFirst = trimObjectToBudget(item, MCP_RESPONSE_BUDGET_BYTES - 1024);
            if (utf8ByteLength(buildWrapper([trimmedFirst])) <= MCP_RESPONSE_BUDGET_BYTES) {
              kept.push(trimmedFirst);
            } else {
              omittedOversized = true;
            }
          }
          break;
        }
        kept.push(item);
        approxBytes += chunkBytes;
      }
      serialized = buildWrapper(kept, omittedOversized ? { oversized_first_item_omitted: true } : {});
      while (kept.length > 0 && utf8ByteLength(serialized) > MCP_RESPONSE_BUDGET_BYTES) {
        kept.pop();
        serialized = buildWrapper(kept);
      }
    } else if (payload && typeof payload === 'object') {
      const trimmed = trimObjectToBudget(payload, MCP_RESPONSE_BUDGET_BYTES);
      serialized = JSON.stringify(trimmed, null, 2);
    } else {
      const str = String(payload ?? '');
      let lo = 0;
      let hi = str.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const cand = JSON.stringify({ value: str.slice(0, mid), truncated_for_context_budget: true, budget_bytes: MCP_RESPONSE_BUDGET_BYTES }, null, 2);
        if (utf8ByteLength(cand) <= MCP_RESPONSE_BUDGET_BYTES) lo = mid;
        else hi = mid - 1;
      }
      serialized = JSON.stringify({ value: str.slice(0, lo), truncated_for_context_budget: true, budget_bytes: MCP_RESPONSE_BUDGET_BYTES }, null, 2);
    }
  }
  return buildRpcResult(id, { content: [{ type: 'text', text: serialized }] }, isHttps);
}

async function resolveUniqueMcpSlug(ctx, lang, rawSlug, fallbackTitle, excludeContentId = null) {
  const cleanedRaw = rawSlug ? slugify(coerceStr(rawSlug).trim(), lang).slice(0, 120) : '';
  const base = cleanedRaw || slugify(fallbackTitle || 'entry', lang).slice(0, 120) || `entry-${Date.now().toString(36)}`;
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const conflict = excludeContentId
      ? await ctx.db.first(
          'SELECT content_id FROM content_translations WHERE lang = ? AND slug = ? AND content_id != ?',
          [lang, candidate, excludeContentId]
        )
      : await ctx.db.first(
          'SELECT content_id FROM content_translations WHERE lang = ? AND slug = ?',
          [lang, candidate]
        );
    if (!conflict) return candidate;
  }
  return `${base}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
}

async function createEntry(ctx, user, postType, args, defaultLang = 'en') {
  if (args.lang !== undefined && !LANGS.includes(args.lang)) {
    throw new Error(`Unsupported lang. Allowed: ${LANGS.join(', ')}`);
  }
  const postLang = LANGS.includes(args.lang) ? args.lang : defaultLang;
  const status =
    args.status !== undefined
      ? args.status === 'published'
        ? 'published'
        : 'draft'
      : postType === 'page'
      ? 'published'
      : 'draft';
  const title = coerceStr(args.title).trim().slice(0, 240);
  if (!title) throw new Error('title is required');

  const subtitle = coerceStr(args.subtitle).slice(0, 300);
  const summary = coerceStr(args.summary).slice(0, 500);
  const seoTitle = coerceStr(args.seo_title).slice(0, 200);
  const seoDesc = coerceStr(args.seo_description).slice(0, 320);
  const cleanHtml = sanitizeHtml(coerceStr(args.body_html));
  const plainText = stripHtmlToText(cleanHtml);
  const slug = await resolveUniqueMcpSlug(ctx, postLang, coerceStr(args.slug), title);
  const fm = await validateFeaturedMediaId(ctx, user, args.featured_media_id);
  if (fm.error) throw new Error(fm.error);

  const ins = await ctx.db.run(
    `INSERT INTO content (post_type, status, author_id, featured_media_id, published_at)
     VALUES (?, ?, ?, ?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END)`,
    [postType, status, user.id, fm.value, status]
  );
  const contentId = ins.lastRowId;

  try {
    await ctx.db.run(
      `INSERT INTO content_translations (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [contentId, postLang, slug, title, subtitle, summary, cleanHtml, plainText, seoTitle, seoDesc]
    );
  } catch (err) {
    try {
      await ctx.db.run('DELETE FROM content WHERE id = ?', [contentId]);
    } catch {}
    throw err;
  }

  if (status === 'published') {
    await dispatchWebhooks(ctx, 'post.published', { content_id: contentId, post_type: postType, lang: postLang, slug, title });
  }
  return { ok: true, id: contentId, post_type: postType, lang: postLang, slug, status, featured_media_id: fm.value };
}

async function updateEntry(ctx, postType, contentId, args, defaultLang = 'en', user = null) {
  const existingContent = await ctx.db.first(
    'SELECT id, status, featured_media_id FROM content WHERE id = ? AND post_type = ?',
    [contentId, postType]
  );
  if (!existingContent) throw new Error(`${postType} not found`);

  const fm = await validateFeaturedMediaId(ctx, user || { role: 'admin', id: 0 }, args.featured_media_id);
  if (fm.error) throw new Error(fm.error);

  const hasTr =
    args.title !== undefined ||
    args.slug !== undefined ||
    args.body_html !== undefined ||
    args.summary !== undefined ||
    args.subtitle !== undefined ||
    args.seo_title !== undefined ||
    args.seo_description !== undefined;

  if (args.lang !== undefined && !LANGS.includes(args.lang)) {
    throw new Error(`Unsupported lang. Allowed: ${LANGS.join(', ')}`);
  }
  const targetLang = LANGS.includes(args.lang) ? args.lang : defaultLang;
  let existingTr = null;
  let newTitle = '';
  if (hasTr) {
    existingTr = await ctx.db.first(
      'SELECT id, slug, title FROM content_translations WHERE content_id = ? AND lang = ?',
      [contentId, targetLang]
    );
    if (!existingTr) {
      newTitle = coerceStr(args.title).trim().slice(0, 240);
      if (!newTitle) throw new Error('title is required when adding a new language translation');
    }
  }

  const nextStatus = args.status && ['published', 'draft', 'trash'].includes(args.status) ? args.status : null;
  if (nextStatus) {
    await ctx.db.run(
      `UPDATE content SET status = ?, published_at = CASE WHEN ? = 'published' AND published_at IS NULL THEN datetime('now') ELSE published_at END, updated_at = datetime('now') WHERE id = ?`,
      [nextStatus, nextStatus, contentId]
    );
  }
  if (fm.provided) {
    await ctx.db.run(
      `UPDATE content SET featured_media_id = ?, updated_at = datetime('now') WHERE id = ?`,
      [fm.value, contentId]
    );
  }
  const cleanHtml = args.body_html !== undefined ? sanitizeHtml(coerceStr(args.body_html)) : null;
  if (hasTr) {
    if (existingTr) {
      let nextSlug = null;
      const rawSlug = args.slug !== undefined ? coerceStr(args.slug).trim() : '';
      if (rawSlug) {
        nextSlug = await resolveUniqueMcpSlug(ctx, targetLang, rawSlug, existingTr.title, contentId);
      }
      const nextTitle = args.title !== undefined && coerceStr(args.title).trim() ? coerceStr(args.title).trim().slice(0, 240) : null;
      await ctx.db.run(
        `UPDATE content_translations SET
           slug = COALESCE(?, slug),
           title = COALESCE(?, title),
           subtitle = COALESCE(?, subtitle),
           summary = COALESCE(?, summary),
           body_html = COALESCE(?, body_html),
           body_text = COALESCE(?, body_text),
           seo_title = COALESCE(?, seo_title),
           seo_description = COALESCE(?, seo_description),
           updated_at = datetime('now')
         WHERE content_id = ? AND lang = ?`,
        [
          nextSlug,
          nextTitle,
          args.subtitle !== undefined ? coerceStr(args.subtitle).slice(0, 300) : null,
          args.summary !== undefined ? coerceStr(args.summary).slice(0, 500) : null,
          cleanHtml,
          cleanHtml !== null ? stripHtmlToText(cleanHtml) : null,
          args.seo_title !== undefined ? coerceStr(args.seo_title).slice(0, 200) : null,
          args.seo_description !== undefined ? coerceStr(args.seo_description).slice(0, 320) : null,
          contentId,
          targetLang,
        ]
      );
    } else {
      const slug = await resolveUniqueMcpSlug(ctx, targetLang, coerceStr(args.slug), `${newTitle}-${contentId}`, contentId);
      const htmlStr = cleanHtml || '';
      await ctx.db.run(
        `INSERT INTO content_translations (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          contentId,
          targetLang,
          slug,
          newTitle,
          coerceStr(args.subtitle).slice(0, 300),
          coerceStr(args.summary).slice(0, 500),
          htmlStr,
          stripHtmlToText(htmlStr),
          coerceStr(args.seo_title).slice(0, 200),
          coerceStr(args.seo_description).slice(0, 320),
        ]
      );
    }
  }
  const transitionedToPublished = existingContent.status !== 'published' && nextStatus === 'published';
  await dispatchWebhooks(ctx, transitionedToPublished ? 'post.published' : 'post.updated', {
    content_id: contentId,
    post_type: postType,
    lang: targetLang,
  });
  return {
    ok: true,
    id: contentId,
    post_type: postType,
    lang: targetLang,
    ...(fm.provided ? { featured_media_id: fm.value } : {}),
  };
}

function buildWorkflowPattern(siteConfig, postType, lang) {
  const fu = String(siteConfig?.frontend_url || '').trim().replace(/\/+$/, '');
  const rawPat = postType === 'page' ? siteConfig?.page_url_pattern : siteConfig?.post_url_pattern;
  const relPat = rawPat
    ? String(rawPat).replace(/\{lang\}/g, lang)
    : buildPublicPath(siteConfig, lang, '{slug}');
  const mode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  return mode === 'headless' && fu ? `${fu}${relPat}` : relPat;
}

export async function handleMcpRequest(request, ctx) {
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';
  const rpcResult = (id, result) => buildRpcResult(id, result, isHttps);
  const rpcError = (id, code, message, status = 200, extraHeaders = {}) =>
    buildRpcError(id, code, message, status, extraHeaders, isHttps);
  const rpcText = (id, payload) => buildRpcText(id, payload, isHttps);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildMcpHeaders(MCP_BASE_HEADERS, isHttps) });
  }

  const authRes = await resolveMcpAuth(request, ctx);
  if (authRes.rateLimited) {
    return rpcError(null, -32029, 'Too many authentication failures', 429, {
      'Retry-After': String(authRes.retryAfterSec),
    });
  }
  const user = authRes.user;
  if (!user) {
    return rpcError(null, -32001, 'Unauthorized: provide Authorization: Bearer vy_...', 401, {
      'WWW-Authenticate': 'Bearer',
    });
  }

  if (request.method !== 'POST') {
    return rpcError(null, -32600, 'Method Not Allowed', 405, {
      Allow: 'POST, OPTIONS',
    });
  }

  const parsed = await readBoundedJson(request, 1024 * 1024);
  if (!parsed.ok) return rpcError(null, -32700, parsed.error, parsed.status);
  const req = parsed.data;
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    return rpcError(null, -32600, 'Invalid Request', 400);
  }

  const hasId = Object.hasOwn(req, 'id') && req.id !== undefined;
  const rawId = hasId ? req.id : null;
  if (
    hasId &&
    rawId !== null &&
    typeof rawId !== 'string' &&
    (typeof rawId !== 'number' || !Number.isFinite(rawId))
  ) {
    return rpcError(null, -32600, 'Invalid Request id', 400);
  }
  if (typeof rawId === 'string' && rawId.length > 128) {
    return rpcError(null, -32600, 'Request id too long', 400);
  }
  const id = hasId ? rawId : null;

  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string' || !req.method.trim() || req.method.length > 128) {
    return rpcError(id, -32600, 'Invalid Request', 400);
  }
  const method = req.method;

  // JSON-RPC 2.0 notifications (no id field or notifications/* method) MUST return 202 Accepted with empty body
  if (!hasId || method.startsWith('notifications/')) {
    return new Response(null, { status: 202, headers: buildMcpHeaders(MCP_BASE_HEADERS, isHttps) });
  }

  const params = req.params && typeof req.params === 'object' && !Array.isArray(req.params) ? req.params : {};

  if (method === 'ping') {
    return rpcResult(id, {});
  }

  if (method === 'initialize') {
    return rpcResult(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {}, prompts: { listChanged: false } },
      serverInfo: { name: 'Vyplo MCP', version: '1.0.0' },
      instructions: MCP_INSTRUCTIONS,
    });
  }
  if (method === 'tools/list') return rpcResult(id, { tools: MCP_TOOLS });
  if (method === 'prompts/list') {
    return rpcResult(id, {
      prompts: MCP_PROMPTS.map(({ name, description, arguments: argsDef }) => ({
        name,
        description,
        arguments: argsDef,
      })),
    });
  }
  if (method === 'prompts/get') {
    const promptName = typeof params.name === 'string' ? params.name.trim() : '';
    const def = MCP_PROMPTS.find((p) => p.name === promptName);
    if (!def) return rpcError(id, -32602, `Unknown prompt: ${promptName}`);
    const pArgs = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
    for (const argDef of def.arguments || []) {
      if (argDef.required) {
        const val = pArgs[argDef.name];
        if (typeof val !== 'string' || !val.trim()) {
          return rpcError(id, -32602, `Missing required prompt argument: ${argDef.name}`);
        }
      }
    }
    return rpcResult(id, {
      description: def.description,
      messages: [{ role: 'user', content: { type: 'text', text: def.build(pArgs) } }],
    });
  }

  if (method === 'tools/call') {
    const toolRl = checkRateLimit(`mcp:${user.id}`, { maxRequests: 120, windowMs: 60 * 1000 });
    if (!toolRl.allowed) {
      return rpcError(id, -32029, 'MCP rate limit exceeded for this token', 429, {
        'Retry-After': String(toolRl.retryAfterSec),
      });
    }

    const name = typeof params.name === 'string' ? params.name : '';
    const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
    const clampLimit = (v, def = 20, max = 50) => {
      if (v === undefined || v === null || v === '' || typeof v === 'boolean' || typeof v === 'object') return def;
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(1, Math.trunc(n))) : def;
    };
    const clampOffset = (v) => {
      if (v === undefined || v === null || v === '' || typeof v === 'boolean' || typeof v === 'object') return 0;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.min(100000, Math.trunc(n)) : 0;
    };
    const siteConfig = await getSetting(ctx, 'site_config').catch(() => ({}));
    const siteDefaultLang = LANGS.includes(siteConfig?.default_lang) ? siteConfig.default_lang : 'en';
    const safeLang = (v) => (typeof v === 'string' && LANGS.includes(v) ? v : siteDefaultLang);
    const safePosInt = (v) => {
      if (typeof v === 'boolean' || typeof v === 'object') return null;
      const n = Number(v);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    };

    try {
      if (name === 'vyplo_list_posts' || name === 'vyplo_list_pages') {
        const postType = name === 'vyplo_list_pages' ? 'page' : 'post';
        const reqStatus = ['published', 'draft', 'trash'].includes(args.status) ? args.status : 'published';
        const safeLimit = clampLimit(args.limit, 20, 50);
        const safeOffset = clampOffset(args.offset);
        const l = safeLang(args.lang);
        if (reqStatus !== 'published') {
          if (!['admin', 'editor', 'author'].includes(user.role)) {
            return rpcError(id, -32003, 'Insufficient role permissions to view non-published content');
          }
          if (user.role === 'author') {
            const rows = await ctx.db.all(
              `SELECT c.id, c.status, ct.lang, ct.slug, ct.title, ct.summary
               FROM content c
               JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
               WHERE c.post_type = ? AND c.status = ? AND c.author_id = ?
               ORDER BY c.id DESC LIMIT ? OFFSET ?`,
              [l, postType, reqStatus, user.id, safeLimit, safeOffset]
            );
            return rpcText(id, rows);
          }
        }
        const rows = await ctx.db.all(
          `SELECT c.id, c.status, ct.lang, ct.slug, ct.title, ct.summary
           FROM content c
           JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
           WHERE c.post_type = ? AND c.status = ?
           ORDER BY c.id DESC LIMIT ? OFFSET ?`,
          [l, postType, reqStatus, safeLimit, safeOffset]
        );
        return rpcText(id, rows);
      }

      if (name === 'vyplo_get_post' || name === 'vyplo_get_page') {
        const l = safeLang(args.lang);
        const targetType = name === 'vyplo_get_page' || args.post_type === 'page' ? 'page' : 'post';
        const postId = args.id !== undefined && args.id !== null ? safePosInt(args.id) : null;
        if (args.id !== undefined && args.id !== null && !postId) {
          return rpcError(id, -32602, `Invalid ${targetType} id`);
        }
        const slugStr = typeof args.slug === 'string' ? args.slug : '';
        if (!postId && !slugStr) {
          return rpcError(id, -32602, 'id or slug is required');
        }
        const selectCols = `c.id AS id, c.post_type, c.status, c.author_id, c.featured_media_id, c.published_at, c.created_at, c.updated_at,
          ct.content_id, ct.lang, ct.slug, ct.title, ct.subtitle, ct.summary, ct.body_html, ct.body_text,
          ct.seo_title, ct.seo_description, ct.focus_keyword, ct.canonical_url, ct.schema_type, ct.schema_data_json,
          ct.updated_at AS translation_updated_at`;
        const row = postId
          ? await ctx.db.first(
              `SELECT ${selectCols} FROM content c
               JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
               WHERE c.id = ? AND c.post_type = ?`,
              [l, postId, targetType]
            )
          : await ctx.db.first(
              `SELECT ${selectCols} FROM content c
               JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
               WHERE ct.slug = ? AND c.post_type = ?`,
              [l, slugStr, targetType]
            );
        if (!row) return rpcError(id, -32004, `${targetType === 'page' ? 'Page' : 'Post'} not found`);
        if (row.status !== 'published') {
          const allowed = user.role === 'admin' || user.role === 'editor' || (user.role === 'author' && row.author_id === user.id);
          if (!allowed) return rpcError(id, -32004, `${targetType === 'page' ? 'Page' : 'Post'} not found`);
        }
        const { author_id: _aid, ...cleanRow } = row;
        return rpcText(id, cleanRow);
      }

      const canWrite = ['admin', 'editor', 'author'].includes(user.role);
      const enforceWriteQuota = () => {
        const wRl = checkRateLimit(`mcp-write:${user.id}`, { maxRequests: 60, windowMs: 5 * 60 * 1000 });
        if (!wRl.allowed) {
          return rpcError(id, -32029, 'Write rate limit exceeded', 429, { 'Retry-After': String(wRl.retryAfterSec) });
        }
        return null;
      };

      if (name === 'vyplo_create_post') {
        if (!canWrite) return rpcError(id, -32003, 'Insufficient role permissions');
        const qErr = enforceWriteQuota();
        if (qErr) return qErr;
        return rpcText(id, await createEntry(ctx, user, 'post', args, siteDefaultLang));
      }
      if (name === 'vyplo_create_page') {
        if (!canWrite) return rpcError(id, -32003, 'Insufficient role permissions');
        const qErr = enforceWriteQuota();
        if (qErr) return qErr;
        return rpcText(id, await createEntry(ctx, user, 'page', args, siteDefaultLang));
      }
      if (name === 'vyplo_update_post' || name === 'vyplo_update_page') {
        if (!canWrite) return rpcError(id, -32003, 'Insufficient role permissions');
        const qErr = enforceWriteQuota();
        if (qErr) return qErr;
        const targetType = name === 'vyplo_update_page' ? 'page' : 'post';
        const contentId = safePosInt(args.id);
        if (!contentId) return rpcError(id, -32602, 'Invalid content id');
        if (user.role === 'author') {
          const own = await ctx.db.first('SELECT author_id FROM content WHERE id = ? AND post_type = ?', [contentId, targetType]);
          if (!own || own.author_id !== user.id) return rpcError(id, -32003, 'Forbidden: not the author of this entry');
        }
        return rpcText(id, await updateEntry(ctx, targetType, contentId, args, siteDefaultLang, user));
      }

      if (name === 'vyplo_delete_post') {
        if (!canWrite) return rpcError(id, -32003, 'Insufficient role permissions');
        const qErr = enforceWriteQuota();
        if (qErr) return qErr;
        const contentId = safePosInt(args.id);
        if (!contentId) return rpcError(id, -32602, 'Invalid post id');
        const own = await ctx.db.first("SELECT id, author_id FROM content WHERE id = ? AND post_type = 'post'", [contentId]);
        if (!own) return rpcError(id, -32004, 'Post not found');
        if (user.role === 'author' && own.author_id !== user.id) {
          return rpcError(id, -32003, 'Forbidden: not the author of this post');
        }
        await ctx.db.run("DELETE FROM content WHERE id = ? AND post_type = 'post'", [contentId]);
        await dispatchWebhooks(ctx, 'content.deleted', { id: contentId, content_id: contentId, post_type: 'post', source: 'mcp' });
        return rpcText(id, { ok: true, deleted: contentId });
      }

      if (name === 'vyplo_list_media') {
        if (!['admin', 'editor', 'author'].includes(user.role)) {
          return rpcError(id, -32003, 'Insufficient role permissions');
        }
        const safeLimit = clampLimit(args.limit, 25, 50);
        const safeOffset = clampOffset(args.offset);
        const rows =
          user.role === 'admin' || user.role === 'editor'
            ? await ctx.db.all(
                'SELECT id, storage_key, file_name, mime_type, media_category, alt_text, title FROM media ORDER BY id DESC LIMIT ? OFFSET ?',
                [safeLimit, safeOffset]
              )
            : await ctx.db.all(
                'SELECT id, storage_key, file_name, mime_type, media_category, alt_text, title FROM media WHERE uploaded_by = ? ORDER BY id DESC LIMIT ? OFFSET ?',
                [user.id, safeLimit, safeOffset]
              );
        return rpcText(
          id,
          (rows || []).map((m) => ({ ...m, url: `${ctx.siteUrl}/media/${encodeMediaUrlPath(m.storage_key)}` }))
        );
      }

      if (name === 'vyplo_upload_media_url') {
        if (!canWrite) return rpcError(id, -32003, 'Insufficient role permissions');
        if (isDemoMode(ctx)) {
          return rpcError(id, -32003, 'Importing media from remote URLs is disabled in Demo Sandbox mode');
        }
        const mediaRl = checkRateLimit(`mcp-media:${user.id}`, { maxRequests: 15, windowMs: 10 * 60 * 1000 });
        if (!mediaRl.allowed) {
          return rpcError(id, -32029, 'Media upload rate limit exceeded', 429, { 'Retry-After': String(mediaRl.retryAfterSec) });
        }
        if (!ctx.storage) return rpcError(id, -32000, 'Storage adapter unavailable');
        const remoteUrl = typeof args.url === 'string' ? args.url.trim() : '';
        let fetched;
        try {
          fetched = await safeFetchExternal(remoteUrl, { maxBytes: 15 * 1024 * 1024, timeoutMs: 10000 });
        } catch {
          return rpcError(id, -32602, 'Blocked or invalid remote URL');
        }
        if (!fetched.response.ok) return rpcError(id, -32000, 'Remote media fetch failed');
        const claimedMime = fetched.response.headers.get('content-type')?.split(';')[0]?.trim() || 'application/octet-stream';
        const rawName = typeof args.file_name === 'string' && args.file_name.trim()
          ? args.file_name.trim()
          : new URL(fetched.finalUrl).pathname.split('/').pop() || 'asset';
        const sniff = sniffSafeMedia(fetched.bytes, claimedMime, rawName);
        if (!sniff.ok) {
          return rpcError(id, -32602, sniff.error || 'Unsupported or unsafe file type');
        }
        const baseName = rawName.slice(0, 100).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.meta\.json$/i, '').replace(/\.[a-zA-Z0-9]+$/, '') || 'asset';
        const cleanName = `${baseName}.${sniff.ext}`;
        const randHex = crypto.randomUUID().slice(0, 8);
        const storageKey = `${Date.now()}-${randHex}-${cleanName}`;
        const buf = fetched.bytes;
        await ctx.storage.put(storageKey, buf, { contentType: sniff.mime });
        const ins = await ctx.db.run(
          `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, alt_text, title)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [storageKey, cleanName, sniff.ext, sniff.mime, sniff.category, buf.byteLength, user.id, coerceStr(args.alt_text).slice(0, 300), coerceStr(args.title).trim().slice(0, 200) || cleanName]
        );
        const mediaUrl = `${ctx.siteUrl}/media/${encodeMediaUrlPath(storageKey)}`;
        await dispatchWebhooks(ctx, 'media.uploaded', { id: ins.lastRowId, storage_key: storageKey, url: mediaUrl });
        return rpcText(id, { ok: true, id: ins.lastRowId, storage_key: storageKey, url: mediaUrl });
      }

      if (name === 'vyplo_get_settings') {
        if (user.role !== 'admin') return rpcError(id, -32003, 'Admin role required');
        const [seo_global, customizerPublished] = await Promise.all([
          getSetting(ctx, 'seo_global'),
          getSetting(ctx, 'customizer_published').catch(() => null),
        ]);
        const defLang = siteDefaultLang;
        const menuRows = await ctx.db
          .all("SELECT location, items_json FROM menus WHERE lang = ? AND location IN ('primary', 'footer')", [defLang])
          .catch(() => []);
        const menus = {};
        for (const r of menuRows || []) {
          try { menus[r.location] = JSON.parse(r.items_json || '[]'); } catch { menus[r.location] = []; }
        }
        const { admin_login_path: _redacted, ...safeSiteConfig } = siteConfig || {};
        return rpcText(id, {
          site_config: safeSiteConfig,
          seo_global,
          colors: customizerPublished?.colors || {},
          menus,
        });
      }

      if (name === 'vyplo_update_settings') {
        if (user.role !== 'admin') return rpcError(id, -32003, 'Admin role required');
        if (isDemoMode(ctx)) {
          return rpcError(id, -32003, 'Modifying site settings via MCP is disabled in Demo Sandbox mode');
        }
        const qErr = enforceWriteQuota();
        if (qErr) return qErr;
        const cur = await getSetting(ctx, 'site_config');
        const nextSiteName = typeof args.site_name === 'string' && args.site_name.trim() ? args.site_name.trim().slice(0, 120) : undefined;
        const nextTagline = typeof args.tagline === 'string' ? args.tagline.trim().slice(0, 240) : undefined;
        const next = {
          ...cur,
          ...(nextSiteName !== undefined ? { site_name: nextSiteName } : {}),
          ...(nextTagline !== undefined ? { tagline: nextTagline } : {}),
          ...(LANGS.includes(args.admin_lang) ? { admin_lang: args.admin_lang } : {}),
          ...(LANGS.includes(args.primary_author_lang) ? { primary_author_lang: args.primary_author_lang } : {}),
          ...(LANGS.includes(args.default_lang) ? { default_lang: args.default_lang } : {}),
        };
        await setSetting(ctx, 'site_config', next);
        if (args.allow_indexing !== undefined) {
          const seo = await getSetting(ctx, 'seo_global');
          await setSetting(ctx, 'seo_global', { ...seo, allow_indexing: Boolean(args.allow_indexing) });
        }
        const { admin_login_path: _redacted, ...safeNext } = next;
        return rpcText(id, { ok: true, site_config: safeNext });
      }

      if (name === 'vyplo_get_integration_guide') {
        if (!['admin', 'editor', 'author'].includes(user.role)) {
          return rpcError(id, -32003, 'Insufficient role permissions');
        }
        const [customizerPublished, designBlueprint] = await Promise.all([
          getSetting(ctx, 'customizer_published').catch(() => null),
          getSetting(ctx, 'design_blueprint').catch(() => null),
        ]);
        const filterLang = LANGS.includes(args.lang) ? args.lang : null;
        const effectiveLang = filterLang || siteDefaultLang;
        const canSeePrivateCollections = user.role === 'admin' || user.role === 'editor';
        const [posts, categories, menuRows, formRows, colRows] = await Promise.all([
          filterLang
            ? ctx.db.all(
                `SELECT ct.lang, ct.slug, ct.title,
                        (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' AND tt.lang = ct.lang ORDER BY t.id ASC LIMIT 1) AS primary_category_slug
                 FROM content_translations ct
                 JOIN content c ON c.id = ct.content_id
                 WHERE c.status = 'published' AND c.post_type = 'post' AND ct.lang = ?
                 ORDER BY c.id DESC LIMIT 12`,
                [filterLang]
              )
            : ctx.db.all(
                `SELECT ct.lang, ct.slug, ct.title,
                        (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' AND tt.lang = ct.lang ORDER BY t.id ASC LIMIT 1) AS primary_category_slug
                 FROM content_translations ct
                 JOIN content c ON c.id = ct.content_id
                 WHERE c.status = 'published' AND c.post_type = 'post'
                 ORDER BY c.id DESC LIMIT 12`
              ),
          ctx.db
            .all(
              `SELECT t.id,
                      (SELECT COUNT(DISTINCT c.id)
                       FROM content_terms ctr
                       JOIN content c ON c.id = ctr.content_id
                       JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = tt.lang
                       WHERE ctr.term_id = t.id AND c.status = 'published' AND c.post_type = 'post') AS post_count,
                      tt.slug, tt.name
               FROM terms t
               JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
               WHERE t.taxonomy = 'category' ORDER BY post_count DESC, t.id ASC LIMIT 30`,
              [effectiveLang]
            )
            .catch(() => []),
          ctx.db
            .all("SELECT location, items_json FROM menus WHERE lang = ? AND location IN ('primary', 'footer')", [effectiveLang])
            .catch(() => []),
          ctx.db
            .all('SELECT slug, title, submit_label FROM forms WHERE is_active = 1 ORDER BY id ASC LIMIT 30')
            .catch(() => []),
          (canSeePrivateCollections
            ? ctx.db.all('SELECT slug, name, singular_name, description, fields_json, public_archive FROM content_types ORDER BY slug ASC LIMIT 50')
            : ctx.db.all('SELECT slug, name, singular_name, description, fields_json, public_archive FROM content_types WHERE public_archive = 1 ORDER BY slug ASC LIMIT 50')
          ).catch(() => []),
        ]);
        const menus = {};
        for (const r of menuRows || []) {
          try { menus[r.location] = JSON.parse(r.items_json || '[]'); } catch { menus[r.location] = []; }
        }
        const sampleSlug = posts[0]?.slug || 'my-first-post';
        const safeSampleSlug = escapeHtml(sampleSlug);
        const base = ctx.siteUrl;
        const siteMode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
        const frontendUrl = String(siteConfig?.frontend_url || '').trim();
        const urlMode = isRootUrlMode(siteConfig) ? 'root' : 'prefixed';
        const postUrlPattern = buildWorkflowPattern(siteConfig, 'post', effectiveLang);
        const pageUrlPattern = buildWorkflowPattern(siteConfig, 'page', effectiveLang);
        const isCrossOriginEmbed = siteMode === 'headless' && Boolean(frontendUrl);
        const embedSrc = isCrossOriginEmbed ? `${base}/embed.js` : '/embed.js';
        const embedSiteAttr = isCrossOriginEmbed
          ? ` data-vyplo-site="${escapeHtml(base)}" data-vyplo-edit-btn="true"`
          : '';
        const apiBase = isCrossOriginEmbed ? base : '';

        const frontendWorkflow =
          siteMode === 'headless'
            ? {
                mode: 'headless',
                frontend_url: frontendUrl,
                same_port_auto_served: false,
                do_not_create_frontend_dir: true,
                url_pattern_post: postUrlPattern,
                url_pattern_page: pageUrlPattern,
                url_pattern_category: buildPublicPath(siteConfig, effectiveLang, 'category/{slug}'),
                supported_stacks: SUPPORTED_STACKS,
                notes:
                  'Site runs in headless mode with a decoupled frontend. Run `npx vyplo connect` in the frontend repo to configure transparent proxies (/admin, /api/v1, /api/forms, /api/comments, /media, /embed.js, /preview, /mcp) and typed SDK helpers without modifying your visual layout or CSS. Wire /api/v1/site (SEO, robots, GSC, analytics, enable_internal_analytics), /api/v1/redirects, /api/comments, /api/v1/events/pageview, and /api/v1/events/not-found (404 Monitor) alongside posts and pages.',
              }
            : siteMode === 'static_host'
            ? {
                mode: 'static_host',
                frontend_url: frontendUrl,
                same_port_auto_served: true,
                do_not_start_separate_server: true,
                url_pattern_post: postUrlPattern,
                url_pattern_page: pageUrlPattern,
                url_pattern_category: buildPublicPath(siteConfig, effectiveLang, 'category/{slug}'),
                supported_stacks: SUPPORTED_STACKS,
                notes:
                  'Site runs in unified single-port static_host mode. Vyplo serves your static HTML/CSS/JS directly, preserves clean URLs, binds forms via data-vyplo-bind and /embed.js, and dynamically injects SSR <head> SEO & JSON-LD without altering your existing design.',
              }
            : {
                mode: 'fullstack',
                recommended_dir: './frontend',
                same_port_auto_served: true,
                do_not_start_separate_server: true,
                url_pattern_post: postUrlPattern,
                url_pattern_page: pageUrlPattern,
                url_pattern_category: buildPublicPath(siteConfig, effectiveLang, 'category/{slug}'),
                files: ['frontend/index.html', 'frontend/post.html', 'frontend/page.html', 'frontend/category.html'],
                supported_stacks: SUPPORTED_STACKS,
                notes:
                  'Write standard HTML/CSS/JS directly into ./frontend/ inside this project folder (or switch to headless and run `npx vyplo connect` for Astro, Next.js, React+Vite, Nuxt, SvelteKit, Angular, or Laravel). Vyplo automatically serves ./frontend/ on the same port as /admin and /api/v1/* and injects server-side <head> SEO & JSON-LD.',
              };

        return rpcText(id, {
          site_name: siteConfig.site_name || 'Vyplo',
          tagline: siteConfig.tagline || '',
          site_url: base,
          site_mode: siteMode,
          frontend_url: frontendUrl,
          default_lang: siteDefaultLang,
          languages: siteConfig.languages || LANGS,
          url_mode: urlMode,
          ...(siteConfig.post_url_pattern ? { post_url_pattern: siteConfig.post_url_pattern } : {}),
          ...(siteConfig.page_url_pattern ? { page_url_pattern: siteConfig.page_url_pattern } : {}),
          site_logo: siteConfig.site_logo || '',
          site_icon: siteConfig.site_icon || '',
          footer_text: siteConfig.footer_text || '',
          colors: customizerPublished?.colors || {},
          ...(designBlueprint && typeof designBlueprint === 'object' ? { design_blueprint: designBlueprint } : {}),
          menus,
          categories: (categories || []).map((c) => ({
            ...c,
            post_count: Number(c.post_count || 0),
            url: buildPublicPath(siteConfig, effectiveLang, `category/${encodeURIComponent(c.slug)}`),
          })),
          collections: (colRows || []).map((ct) => ({
            slug: ct.slug,
            name: ct.name,
            singular_name: ct.singular_name,
            description: ct.description || '',
            public_archive: ct.public_archive === 1,
            fields: parseFieldsJson(ct.fields_json),
            endpoint: `${base}/api/v1/collections/${encodeURIComponent(ct.slug)}?lang=${effectiveLang}`,
          })),
          forms: (formRows || []).map((f) => ({
            slug: f.slug,
            title: f.title,
            submit_label: f.submit_label || 'Submit',
            spec_url: `${base}/api/forms/${encodeURIComponent(f.slug)}`,
            submit_url: `${base}/api/forms/${encodeURIComponent(f.slug)}/submit`,
            v1_spec_url: `${base}/api/v1/forms/${encodeURIComponent(f.slug)}`,
            v1_submit_url: `${base}/api/v1/forms/${encodeURIComponent(f.slug)}/submit`,
          })),
          endpoints: {
            site_public: `${base}/api/v1/site?lang=${effectiveLang}`,
            posts: `${base}/api/v1/posts?lang=${effectiveLang}`,
            posts_search: `${base}/api/v1/posts?lang=${effectiveLang}&q={query}`,
            pages: `${base}/api/v1/pages?lang=${effectiveLang}`,
            categories: `${base}/api/v1/categories?lang=${effectiveLang}`,
            tags: `${base}/api/v1/tags?lang=${effectiveLang}`,
            media: `${base}/api/v1/media`,
            collections: `${base}/api/v1/collections`,
            collection_items: `${base}/api/v1/collections/{slug}?lang=${effectiveLang}&expand=1`,
            types_dts: `${base}/api/v1/types.d.ts`,
            schema: `${base}/api/v1/schema`,
            forms: `${base}/api/forms/{slug}`,
            forms_v1: `${base}/api/v1/forms/{slug}`,
            redirects: `${base}/api/v1/redirects`,
            comments: `${base}/api/comments`,
            events_pageview: `${base}/api/v1/events/pageview`,
            events_not_found: `${base}/api/v1/events/not-found`,
            embed_js: `${base}/embed.js`,
            llms_txt: `${base}/llms.txt`,
            connect_md: `${base}/vyplo-connect.md`,
            rest_api_v1: `${base}/api/v1`,
            openapi_json: `${base}/api/v1/openapi.json`,
            mcp: `${base}/mcp`,
          },
          supported_stacks: SUPPORTED_STACKS,
          frontend_workflow: frontendWorkflow,
          published_posts: (posts || []).map(({ primary_category_slug, ...p }) => {
            const urlInfo = resolveEntryPublicUrl(siteConfig, {
              postType: 'post',
              lang: p.lang,
              slug: p.slug,
              categorySlug: primary_category_slug || '',
            });
            return {
              ...p,
              url: urlInfo.href || urlInfo.displayPath || buildPublicPath(siteConfig, p.lang, encodeURIComponent(p.slug)),
            };
          }),
          snippets: {
            embed_single: `<h1 data-vyplo="${safeSampleSlug}:title">Fallback</h1>\n<div data-vyplo="${safeSampleSlug}:body_html"></div>\n<script src="${embedSrc}"${embedSiteAttr} defer></script>`,
            embed_list: `<div data-vyplo-list="posts" data-vyplo-limit="6">\n  <template>\n    <article>\n      <h3 data-vyplo-field="title"></h3>\n      <p data-vyplo-field="summary"></p>\n      <a data-vyplo-field="url">Read more</a>\n    </article>\n  </template>\n</div>\n<script src="${embedSrc}"${embedSiteAttr} defer></script>`,
            embed_comments: `<div data-vyplo-comments="${safeSampleSlug}" data-vyplo-lang="${effectiveLang}"></div>\n<script src="${embedSrc}"${embedSiteAttr} defer></script>`,
            fetch_site_and_posts: [
              `// Wire /api/v1/site (SEO, robots_meta/robots_txt, edge_headers, GSC, analytics, enable_internal_analytics), /api/v1/redirects, posts & pages:`,
              `const [siteRes, postsRes, pagesRes, redirectsRes] = await Promise.all([`,
              `  fetch('${apiBase}/api/v1/site?lang=${effectiveLang}', { cache: 'no-store' }),`,
              `  fetch('${apiBase}/api/v1/posts?lang=${effectiveLang}&limit=20', { cache: 'no-store' }),`,
              `  fetch('${apiBase}/api/v1/pages?lang=${effectiveLang}&limit=20', { cache: 'no-store' }),`,
              `  fetch('${apiBase}/api/v1/redirects', { cache: 'no-store' }),`,
              `]);`,
              `// Comments: GET '${apiBase}/api/comments?slug=${safeSampleSlug}&lang=${effectiveLang}' (or ?content_id=<id>) | POST '${apiBase}/api/comments'`,
              `// Telemetry: POST '${apiBase}/api/v1/events/pageview' & POST '${apiBase}/api/v1/events/not-found' (404 Monitor)`,
            ].join('\n'),
          },
        });
      }

      return rpcError(id, -32601, `Unknown tool: ${name}`);
    } catch (err) {
      if (err && typeof err.message === 'string' && /required|not found|forbidden|invalid|unsupported/i.test(err.message) && !/sqlite|sql|syntax|constraint|bind/i.test(err.message)) {
        return rpcError(id, -32602, err.message);
      }
      console.error('[Vyplo MCP Error]', err);
      return rpcError(id, -32000, 'Tool execution error');
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}
