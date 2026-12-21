/**
 * Vyplo Headless REST API v1 (/api/v1/*) + OpenAPI 3.1 Schema (/api/v1/openapi.json)
 * Enables any AI Agent, ChatGPT Action, Gemini Gem, Dify/Coze, or Vibe-Coded frontend
 * to read and manage the entire CMS via Bearer API Tokens (vy_...).
 */

import { verifyRawApiToken } from './auth.js';
import { getAnalyticsSummary, recordPageView } from './analytics.js';
import { generateTypeScriptDefinitions, htmlToStructuredBlocks } from './blocks-parser.js';
import {
  expandCollectionRelationsBatch,
  exportCollectionsSchema,
  importCollectionsSchema,
  parseFieldsJson,
  parseItemDataJson,
  resolveUniqueCollectionSlug,
  validateCollectionItemData,
} from './collections.js';
import { isDemoMode } from './demo-mode.js';
import { getPublicFormSpec, submitDynamicForm } from './forms.js';
import { logAuditEvent } from './governance.js';
import { optimizeImageWithPlugoSpeed } from './plugo-speed.js';
import { normalizeRedirectPath, shouldTrackNotFoundPath } from './redirects.js';
import { buildEntryJsonLd, normalizeSchemaPayload } from './schema.js';
import {
  applySecurityHeaders,
  checkRateLimit,
  encodeMediaUrlPath,
  getClientIp,
  readBoundedJson,
  safeFormData,
  sanitizeHtml,
  sniffSafeMedia,
  stripHtmlToText,
} from './security.js';
import { buildEffectiveRobotsTxt, buildRobotsMetaString, getSeoProConfig } from './seo-pro.js';
import {
  buildPublicPath,
  getSetting,
  isRootUrlMode,
  normalizeFrontendUrl,
  normalizeSiteMode,
  normalizeUrlMode,
  normalizeUrlPattern,
  resolveEntryPublicUrl,
  setSetting,
  SITE_MODES,
  URL_MODES,
} from './site-config.js';
import { parseStaticPageTemplate, relPathToPublicUrl } from './static-pages.js';
import { slugify, translateContent } from './translator.js';
import { dispatchWebhooks } from './webhooks.js';

const LANGS = ['ar', 'en', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];

const BASE_CORS_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

const AUTH_SENSITIVE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Vary: 'Authorization',
};

const PUBLIC_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=60, s-maxage=300',
  Vary: 'Authorization',
};

const SITE_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=15, s-maxage=30',
  Vary: 'Authorization',
};

const VARY_AUTH_HEADERS = {
  Vary: 'Authorization',
};

const API_AUTH_MAX_FAILS = 30;
const API_AUTH_WINDOW_MS = 5 * 60 * 1000;
const BLOCKED_API_AUTH_IPS = new Map();
const API_AUTH_FAIL_WINDOWS = new Map();

function rememberAuthBucket(map, key, val) {
  if (map.size >= 4096 && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, val);
}

function recordApiAuthFailure(rlKey) {
  const now = Date.now();
  const rl = checkRateLimit(rlKey, { maxRequests: API_AUTH_MAX_FAILS, windowMs: API_AUTH_WINDOW_MS });
  let win = API_AUTH_FAIL_WINDOWS.get(rlKey);
  if (!win || win.resetAt <= now) {
    win = { resetAt: now + API_AUTH_WINDOW_MS };
    rememberAuthBucket(API_AUTH_FAIL_WINDOWS, rlKey, win);
  }
  if (!rl.allowed) {
    const retryAfterSec = Math.max(1, rl.retryAfterSec || 60);
    rememberAuthBucket(BLOCKED_API_AUTH_IPS, rlKey, now + retryAfterSec * 1000);
    return { rateLimited: true, retryAfterSec };
  }
  if (rl.remaining <= 0) {
    rememberAuthBucket(BLOCKED_API_AUTH_IPS, rlKey, win.resetAt);
  }
  return { rateLimited: false, retryAfterSec: 0 };
}

async function resolveApiAuth(request, ctx) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth) return { user: null, rateLimited: false, retryAfterSec: 0, hasAuthHeader: false };

  const ip = getClientIp(request, ctx);
  const rlKey = `api-auth:${ip}`;
  const now = Date.now();
  const blockedUntil = BLOCKED_API_AUTH_IPS.get(rlKey);
  if (blockedUntil && blockedUntil > now) {
    return {
      user: null,
      rateLimited: true,
      retryAfterSec: Math.max(1, Math.ceil((blockedUntil - now) / 1000)),
      hasAuthHeader: true,
    };
  }
  if (blockedUntil) BLOCKED_API_AUTH_IPS.delete(rlKey);

  const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
  if (!bearerMatch) {
    const rl = recordApiAuthFailure(rlKey);
    return { user: null, ...rl, hasAuthHeader: true };
  }
  const token = bearerMatch[1].trim();
  if (!/^vy_[0-9a-f]{48}$/.test(token)) {
    const rl = recordApiAuthFailure(rlKey);
    return { user: null, ...rl, hasAuthHeader: true };
  }
  const user = await verifyRawApiToken(token, ctx);
  if (!user) {
    const rl = recordApiAuthFailure(rlKey);
    return { user: null, ...rl, hasAuthHeader: true };
  }
  return { user, rateLimited: false, retryAfterSec: 0, hasAuthHeader: true };
}

function buildApiJson(data, status = 200, extraHeaders = {}, isHttps = false) {
  const secHeaders =
    status === 401 || status === 403 || status === 429
      ? AUTH_SENSITIVE_HEADERS
      : {};
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    ...BASE_CORS_HEADERS,
    ...secHeaders,
    ...extraHeaders,
  });
  applySecurityHeaders(headers, { isApi: true, isHttps: Boolean(isHttps) });
  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

function buildOpenApiSpec(siteUrl) {
  const langSchema = { type: 'string', enum: LANGS, default: 'en' };
  const contentBodySchema = {
    type: 'object',
    required: ['title'],
    properties: {
      lang: langSchema,
      status: { type: 'string', enum: ['draft', 'published'], default: 'draft' },
      title: { type: 'string' },
      subtitle: { type: 'string' },
      summary: { type: 'string' },
      slug: { type: 'string' },
      body_html: { type: 'string' },
      seo_title: { type: 'string' },
      seo_description: { type: 'string' },
      featured_media_id: { type: ['integer', 'null'] },
      schema_type: { type: 'string' },
      schema_data: { type: 'object', additionalProperties: true },
      schema_data_json: { type: 'string' },
      auto_translate: { type: 'boolean', default: false },
    },
  };
  const contentPatchSchema = {
    type: 'object',
    properties: {
      ...contentBodySchema.properties,
      status: { type: 'string', enum: ['draft', 'published', 'trash'] },
    },
  };
  const termCreateSchema = {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string' },
      description: { type: 'string' },
      parent_id: { type: ['integer', 'null'] },
    },
  };
  const collectionItemBodySchema = {
    type: 'object',
    required: ['title'],
    properties: {
      title: { type: 'string' },
      slug: { type: 'string' },
      status: { type: 'string', enum: ['draft', 'published', 'trash'], default: 'draft' },
      data: { type: 'object', additionalProperties: true },
    },
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'Vyplo Headless & AI Agent API',
      version: '1.0.0',
      description: 'Manage posts, pages, categories, tags, collections, forms, media, translations, and site settings from any LLM, MCP client, or Vibe-Coded app.',
    },
    servers: [{ url: siteUrl }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'vy_token' },
      },
    },
    paths: {
      '/api/v1/me': {
        get: {
          summary: 'Get authenticated API token user identity',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Authenticated user info' }, '401': { description: 'Unauthorized' } },
        },
      },
      '/api/v1/site': {
        get: {
          summary: 'Public site brand identity, active languages, URL mode, SEO/robots, analytics, social links, palette colors, and navigation menus (no secrets)',
          parameters: [{ name: 'lang', in: 'query', schema: langSchema }],
          responses: { '200': { description: 'Public site metadata, SEO config, analytics IDs, colors, and menus' } },
        },
      },
      '/api/v1/redirects': {
        get: {
          summary: 'List active public URL redirect rules (when redirects module is enabled)',
          responses: { '200': { description: 'Active redirect rules' } },
        },
      },
      '/api/v1/events/pageview': {
        post: {
          summary: 'Record a cookieless internal page view from a decoupled/headless frontend (when internal analytics is enabled)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    path: { type: 'string', description: 'Visited pathname starting with / (max 240 chars)' },
                    lang: langSchema,
                    referrer: { type: 'string', description: 'Optional referring URL (max 300 chars)' },
                  },
                },
              },
            },
          },
          responses: {
            '202': { description: 'Event accepted ({ ok: true, recorded: boolean })' },
            '400': { description: 'Invalid JSON payload' },
            '405': { description: 'Method Not Allowed' },
            '429': { description: 'Rate limit exceeded' },
          },
        },
      },
      '/api/v1/events/not-found': {
        post: {
          summary: 'Report a frontend 404 Not Found hit for the SEO 404 Monitor (when monitor_404 module is enabled)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['path'],
                  properties: {
                    path: { type: 'string', description: 'Missing pathname starting with / (max 260 chars)' },
                    referrer: { type: 'string', description: 'Optional referring URL (max 250 chars)' },
                  },
                },
              },
            },
          },
          responses: {
            '202': { description: 'Report accepted ({ ok: true, recorded: boolean })' },
            '400': { description: 'Invalid JSON payload' },
            '405': { description: 'Method Not Allowed' },
            '429': { description: 'Rate limit exceeded' },
          },
        },
      },
      '/api/v1/posts': {
        get: {
          summary: 'List published posts',
          parameters: [
            { name: 'lang', in: 'query', schema: langSchema },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 } },
            { name: 'category', in: 'query', schema: { type: 'string' } },
            { name: 'tag', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string', minLength: 2 } },
            { name: 'search', in: 'query', schema: { type: 'string', minLength: 2 } },
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['html', 'blocks'] } },
          ],
          responses: { '200': { description: 'Paginated array of posts' } },
        },
        post: {
          summary: 'Create a post',
          security: [{ BearerAuth: [] }],
          requestBody: { required: true, content: { 'application/json': { schema: contentBodySchema } } },
          responses: { '201': { description: 'Created post' } },
        },
      },
      '/api/v1/posts/{idOrSlug}': {
        get: {
          summary: 'Get a single post by ID or slug',
          parameters: [
            { name: 'idOrSlug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'lang', in: 'query', schema: langSchema },
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['html', 'blocks'] } },
          ],
          responses: { '200': { description: 'Post details' }, '404': { description: 'Not Found' } },
        },
        patch: {
          summary: 'Update a post by ID (supports upserting new language translations & featured_media_id)',
          security: [{ BearerAuth: [] }],
          parameters: [{ name: 'idOrSlug', in: 'path', required: true, schema: { type: 'integer' } }],
          requestBody: { required: true, content: { 'application/json': { schema: contentPatchSchema } } },
          responses: { '200': { description: 'Updated or translation upserted' }, '404': { description: 'Not Found' } },
        },
        delete: {
          summary: 'Delete a post by ID',
          security: [{ BearerAuth: [] }],
          parameters: [{ name: 'idOrSlug', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'Deleted' }, '404': { description: 'Not Found' } },
        },
      },
      '/api/v1/pages': {
        get: {
          summary: 'List published pages',
          parameters: [
            { name: 'lang', in: 'query', schema: langSchema },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 } },
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['html', 'blocks'] } },
          ],
          responses: { '200': { description: 'Paginated array of pages' } },
        },
        post: {
          summary: 'Create a page',
          security: [{ BearerAuth: [] }],
          requestBody: { required: true, content: { 'application/json': { schema: contentBodySchema } } },
          responses: { '201': { description: 'Created page' } },
        },
      },
      '/api/v1/pages/{idOrSlug}': {
        get: {
          summary: 'Get a single page by ID or slug',
          parameters: [
            { name: 'idOrSlug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'lang', in: 'query', schema: langSchema },
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['html', 'blocks'] } },
          ],
          responses: { '200': { description: 'Page details' }, '404': { description: 'Not Found' } },
        },
        patch: {
          summary: 'Update a page by ID (supports upserting new language translations & featured_media_id)',
          security: [{ BearerAuth: [] }],
          parameters: [{ name: 'idOrSlug', in: 'path', required: true, schema: { type: 'integer' } }],
          requestBody: { required: true, content: { 'application/json': { schema: contentPatchSchema } } },
          responses: { '200': { description: 'Updated or translation upserted' }, '404': { description: 'Not Found' } },
        },
        delete: {
          summary: 'Delete a page by ID',
          security: [{ BearerAuth: [] }],
          parameters: [{ name: 'idOrSlug', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { '200': { description: 'Deleted' }, '404': { description: 'Not Found' } },
        },
      },
      '/api/v1/categories': {
        get: {
          summary: 'List categories with live published post counts',
          parameters: [{ name: 'lang', in: 'query', schema: langSchema }],
          responses: { '200': { description: 'Categories list' } },
        },
        post: {
          summary: 'Create category',
          security: [{ BearerAuth: [] }],
          requestBody: { required: true, content: { 'application/json': { schema: termCreateSchema } } },
          responses: { '201': { description: 'Created' } },
        },
      },
      '/api/v1/tags': {
        get: {
          summary: 'List tags with live published post counts',
          parameters: [{ name: 'lang', in: 'query', schema: langSchema }],
          responses: { '200': { description: 'Tags list' } },
        },
        post: {
          summary: 'Create tag',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, description: { type: 'string' } } },
              },
            },
          },
          responses: { '201': { description: 'Created' } },
        },
      },
      '/api/v1/media': {
        get: {
          summary: 'List media assets (scoped by caller authorization)',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 } },
          ],
          responses: { '200': { description: 'Media assets list with pagination metadata' } },
        },
        post: {
          summary: 'Upload media via multipart file or remote URL',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['file'],
                  properties: {
                    file: { type: 'string', format: 'binary' },
                    alt_text: { type: 'string' },
                    title: { type: 'string' },
                    focal_x: { type: 'number' },
                    focal_y: { type: 'number' },
                    folder: { type: 'string' },
                  },
                },
              },
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['url'],
                  properties: {
                    url: { type: 'string', format: 'uri' },
                    file_name: { type: 'string' },
                    alt_text: { type: 'string' },
                    title: { type: 'string' },
                    folder: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': { description: 'Uploaded media asset' } },
        },
      },
      '/api/v1/collections': {
        get: { summary: 'List custom content types (dynamic collections) and their field schemas', responses: { '200': { description: 'Collection schemas' } } },
      },
      '/api/v1/collections/{typeSlug}': {
        get: {
          summary: 'List published items in a custom collection',
          parameters: [
            { name: 'typeSlug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'lang', in: 'query', schema: langSchema },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 } },
            { name: 'expand', in: 'query', schema: { type: 'string', enum: ['0', '1', 'true', 'false'] } },
          ],
          responses: { '200': { description: 'Collection items' }, '404': { description: 'Collection not found' } },
        },
        post: {
          summary: 'Create an item in a custom collection',
          security: [{ BearerAuth: [] }],
          parameters: [{ name: 'typeSlug', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: { required: true, content: { 'application/json': { schema: collectionItemBodySchema } } },
          responses: { '201': { description: 'Created item' } },
        },
      },
      '/api/v1/collections/{typeSlug}/{idOrSlug}': {
        get: {
          summary: 'Get a single collection item by ID or slug',
          parameters: [
            { name: 'typeSlug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'idOrSlug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'lang', in: 'query', schema: langSchema },
            { name: 'expand', in: 'query', schema: { type: 'string', enum: ['0', '1', 'true', 'false'] } },
          ],
          responses: { '200': { description: 'Collection item' }, '404': { description: 'Not Found' } },
        },
        patch: {
          summary: 'Update a collection item by ID',
          security: [{ BearerAuth: [] }],
          parameters: [
            { name: 'typeSlug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'idOrSlug', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', properties: collectionItemBodySchema.properties },
              },
            },
          },
          responses: { '200': { description: 'Updated item' }, '404': { description: 'Not Found' } },
        },
        delete: {
          summary: 'Delete a collection item by ID',
          security: [{ BearerAuth: [] }],
          parameters: [
            { name: 'typeSlug', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'idOrSlug', in: 'path', required: true, schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'Deleted item' }, '404': { description: 'Not Found' } },
        },
      },
      '/api/v1/schema': {
        get: {
          summary: 'Export custom collection schemas',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Schema export' }, '403': { description: 'Forbidden' } },
        },
        put: {
          summary: 'Sync/upsert custom collection schemas',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', properties: { collections: { type: 'array', items: { type: 'object' } } } },
              },
            },
          },
          responses: { '200': { description: 'Schema synced' }, '403': { description: 'Forbidden' } },
        },
        post: {
          summary: 'Sync/upsert custom collection schemas',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', properties: { collections: { type: 'array', items: { type: 'object' } } } },
              },
            },
          },
          responses: { '200': { description: 'Schema synced' }, '403': { description: 'Forbidden' } },
        },
      },
      '/api/v1/types.d.ts': {
        get: {
          summary: 'Auto-generated TypeScript definitions for Vyplo entries and custom collections',
          responses: { '200': { description: 'TypeScript declarations (text/plain)' } },
        },
      },
      '/api/v1/analytics': {
        get: {
          summary: 'Get privacy-safe analytics summary',
          security: [{ BearerAuth: [] }],
          parameters: [{ name: 'days', in: 'query', schema: { type: 'integer', default: 30, minimum: 1, maximum: 365 } }],
          responses: { '200': { description: 'Analytics summary' }, '403': { description: 'Forbidden' } },
        },
      },
      '/api/v1/leads': {
        get: {
          summary: 'List submitted form leads',
          security: [{ BearerAuth: [] }],
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['new', 'read', 'archived'] } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, minimum: 1, maximum: 100 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0, minimum: 0 } },
          ],
          responses: { '200': { description: 'Paginated leads list' }, '403': { description: 'Forbidden' } },
        },
      },
      '/api/v1/settings': {
        get: {
          summary: 'Get site settings (redacting admin_login_path, google_api_config, and google_api_cache)',
          security: [{ BearerAuth: [] }],
          responses: { '200': { description: 'Site config & SEO settings' } },
        },
        patch: {
          summary: 'Update site settings',
          security: [{ BearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    site_name: { type: 'string' },
                    tagline: { type: 'string' },
                    site_mode: { type: 'string', enum: SITE_MODES },
                    frontend_url: { type: 'string' },
                    url_mode: { type: 'string', enum: URL_MODES },
                    post_url_pattern: { type: 'string' },
                    page_url_pattern: { type: 'string' },
                    admin_lang: langSchema,
                    primary_author_lang: langSchema,
                    default_lang: langSchema,
                    languages: { type: 'array', items: langSchema },
                    timezone: { type: 'string' },
                    allow_indexing: { type: 'boolean' },
                    robots_txt: { type: 'string' },
                    enable_internal_analytics: { type: 'boolean' },
                    analytics: {
                      type: 'object',
                      properties: {
                        ga4_id: { type: 'string' },
                        gtm_id: { type: 'string' },
                        plausible_domain: { type: 'string' },
                        gsc_verification: { type: 'string' },
                        meta_pixel_id: { type: 'string' },
                        tiktok_pixel_id: { type: 'string' },
                        snapchat_pixel_id: { type: 'string' },
                        consent_mode_v2: { type: 'boolean' },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Updated settings' } },
        },
      },
      '/api/v1/forms/{slug}': {
        get: {
          summary: 'Get a published dynamic form schema by slug (REST v1 alias)',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Form definition' }, '404': { description: 'Form not found or inactive' } },
        },
      },
      '/api/v1/forms/{slug}/submit': {
        post: {
          summary: 'Submit a dynamic form payload by slug (REST v1 alias)',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', additionalProperties: true },
              },
            },
          },
          responses: {
            '201': { description: 'Submission accepted' },
            '400': { description: 'Validation error' },
            '404': { description: 'Form not found or inactive' },
            '429': { description: 'Rate limit exceeded' },
          },
        },
      },
      '/api/forms/{slug}': {
        get: {
          summary: 'Get a published dynamic form schema by slug',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Form definition (title, slug, fields, submit_label, confirmation settings)' },
            '404': { description: 'Form not found or inactive' },
          },
        },
      },
      '/api/forms/{slug}/submit': {
        post: {
          summary: 'Submit a dynamic form payload by slug',
          parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  description: 'Field values keyed by form field name, plus optional lang and page_url',
                  additionalProperties: true,
                },
              },
            },
          },
          responses: {
            '201': { description: 'Submission accepted with confirmation message or redirect URL' },
            '400': { description: 'Validation error' },
            '404': { description: 'Form not found or inactive' },
            '429': { description: 'Rate limit exceeded' },
          },
        },
      },
    },
  };
}

function parseRobotsMetaJson(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

function mergeEntryRobotsMeta(robotsMetaJson, row) {
  return {
    ...parseRobotsMetaJson(robotsMetaJson),
    robots_index: row?.robots_index !== 0,
    robots_follow: row?.robots_follow !== 0,
    robots_noimageindex: row?.robots_noimageindex === 1,
  };
}

function buildGlobalRobotsMeta(seoGlobal, seoPro) {
  if (!seoGlobal?.allow_indexing) {
    return buildRobotsMetaString(
      { ...(seoPro?.global_robots || {}), index: false, nofollow: true, noimageindex: true },
      true
    );
  }
  return buildRobotsMetaString(seoPro?.global_robots || {}, false);
}

const PUBLIC_ANALYTICS_KEYS = [
  'ga4_id',
  'gtm_id',
  'plausible_domain',
  'gsc_verification',
  'meta_pixel_id',
  'tiktok_pixel_id',
  'snapchat_pixel_id',
];

const ANALYTICS_FIELD_RULES = [
  ['ga4_id', /^G-[A-Z0-9]{6,20}$/, 'GA4 Measurement ID (e.g. G-XXXXXXXXXX)'],
  ['gtm_id', /^GTM-[A-Z0-9]{4,16}$/, 'GTM Container ID (e.g. GTM-XXXXXXX)'],
  ['plausible_domain', /^(?!.*\.\.)[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/, 'Plausible domain (e.g. blog.example.com)'],
  ['gsc_verification', /^[a-zA-Z0-9_-]{8,128}$/, 'Google Search Console verification token'],
  ['meta_pixel_id', /^\d{8,24}$/, 'Meta Pixel ID (digits only)'],
  ['tiktok_pixel_id', /^[A-Z0-9]{8,30}$/, 'TikTok Pixel ID (alphanumeric)'],
  ['snapchat_pixel_id', /^[a-fA-F0-9-]{16,40}$/, 'Snapchat Pixel ID (UUID/hex)'],
];

function extractPublicAnalytics(rawAnalytics) {
  const src = rawAnalytics && typeof rawAnalytics === 'object' && !Array.isArray(rawAnalytics) ? rawAnalytics : {};
  const out = {};
  for (const key of PUBLIC_ANALYTICS_KEYS) {
    if (typeof src[key] !== 'string') continue;
    const val = src[key].trim();
    if (val && !/[\u0000-\u001f\u007f<>]/.test(val)) {
      out[key] = val;
    }
  }
  if (Object.prototype.hasOwnProperty.call(src, 'consent_mode_v2') && src.consent_mode_v2 !== undefined) {
    out.consent_mode_v2 =
      typeof src.consent_mode_v2 === 'string'
        ? src.consent_mode_v2.trim().toLowerCase() === 'true' || src.consent_mode_v2.trim() === '1'
        : Boolean(src.consent_mode_v2);
  }
  return out;
}

function redactSensitiveSiteConfig(siteConfig) {
  const src = isPlainObject(siteConfig) ? siteConfig : {};
  const {
    admin_login_path: _redactedLogin,
    google_api_config: _redactedGoogleApiConfig,
    google_api_cache: _redactedGoogleApiCache,
    ...safe
  } = src;
  if (isPlainObject(safe.analytics)) {
    const {
      google_api_config: _redactedAnalyticsGoogleApiConfig,
      google_api_cache: _redactedAnalyticsGoogleApiCache,
      ...safeAnalytics
    } = safe.analytics;
    safe.analytics = safeAnalytics;
  }
  return safe;
}

function extractPublicSocialLinks(siteConfig) {
  const safeSocialLinks = {};
  const rawLinks = siteConfig?.social_links;
  if (rawLinks && typeof rawLinks === 'object' && !Array.isArray(rawLinks)) {
    for (const [rawKey, rawVal] of Object.entries(rawLinks)) {
      if (!/^[a-z0-9_-]{1,32}$/i.test(rawKey) || typeof rawVal !== 'string') continue;
      const rawU = rawVal.trim();
      if (!rawU || /[\u0000-\u001f\u007f]/.test(rawU) || rawU.length > 260) continue;
      try {
        const u = new URL(rawU);
        if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
          safeSocialLinks[rawKey] = u.toString();
        }
      } catch {}
    }
  }
  const safeCustomSocial = [];
  if (Array.isArray(siteConfig?.social_links_custom)) {
    for (const item of siteConfig.social_links_custom.slice(0, 30)) {
      if (!item || typeof item !== 'object') continue;
      const label = String(item.label || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60);
      const rawU = String(item.url || '').trim();
      if (!label || !rawU || /[\u0000-\u001f\u007f]/.test(rawU) || rawU.length > 260) continue;
      try {
        const u = new URL(rawU);
        if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
          safeCustomSocial.push({ label, url: u.toString() });
        }
      } catch {}
    }
  }
  return { social_links: safeSocialLinks, social_links_custom: safeCustomSocial };
}

const VALID_PUBLIC_LOCAL_ENTITY_TYPES = new Set(['Organization', 'Person', 'LocalBusiness']);

function extractPublicLocalSeo(rawLocal) {
  const src = isPlainObject(rawLocal) ? rawLocal : {};
  const cleanStr = (val, max) =>
    typeof val === 'string'
      ? val.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
      : '';
  const entityCandidate = cleanStr(src.entity_type, 40);
  let logoUrl = cleanStr(src.logo_url, 600);
  if (logoUrl && !(logoUrl.startsWith('/') && !logoUrl.startsWith('//') && !logoUrl.startsWith('/\\'))) {
    try {
      const u = new URL(logoUrl);
      logoUrl = (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password ? u.toString() : '';
    } catch {
      logoUrl = '';
    }
  }
  const sameAs = [];
  if (Array.isArray(src.same_as)) {
    for (const item of src.same_as.slice(0, 20)) {
      if (typeof item !== 'string') continue;
      const rawU = item.replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!rawU || rawU.length > 500) continue;
      try {
        const u = new URL(rawU);
        if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
          sameAs.push(u.toString());
        }
      } catch {}
    }
  }
  return {
    entity_type: VALID_PUBLIC_LOCAL_ENTITY_TYPES.has(entityCandidate) ? entityCandidate : 'Organization',
    name: cleanStr(src.name, 160),
    logo_url: logoUrl,
    phone: cleanStr(src.phone, 40),
    address: cleanStr(src.address, 260),
    same_as: sameAs,
  };
}

function extractPublicEdgeHeaders(rawEh) {
  const src = isPlainObject(rawEh) ? rawEh : {};
  const cleanStr = (val, max) =>
    typeof val === 'string'
      ? val.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
      : '';
  const xRobotsRules = [];
  if (Array.isArray(src.x_robots_rules)) {
    for (const item of src.x_robots_rules.slice(0, 30)) {
      if (!isPlainObject(item)) continue;
      const prefix = cleanStr(item.prefix, 120).replace(/\s+/g, '');
      const value = cleanStr(item.value, 200);
      if (prefix && prefix.startsWith('/') && !prefix.startsWith('//') && value) {
        xRobotsRules.push({ prefix, value });
      }
    }
  }
  return {
    html_cache_control: cleanStr(src.html_cache_control, 200),
    hsts_enabled: src.hsts_enabled === undefined ? true : Boolean(src.hsts_enabled),
    referrer_policy: cleanStr(src.referrer_policy, 80),
    permissions_policy: cleanStr(src.permissions_policy, 300),
    x_robots_rules: xRobotsRules,
  };
}

function normalizeFocalCoord(val, fallback = 50) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
}

function coerceStr(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

function sanitizeMediaFolder(raw) {
  return coerceStr(raw)
    .replace(/[\r\n\u0000-\u001f\u007f\\]/g, '')
    .replace(/\.\.+/g, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/')
    .trim()
    .slice(0, 80);
}

function classifyMediaCategory(mime = '') {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.includes('pdf') || mime.includes('word') || mime.startsWith('text/')) return 'document';
  return 'other';
}

function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

async function resolveUniqueSlug(ctx, lang, rawSlug, fallbackTitle, contentId) {
  const cleanedRaw = rawSlug ? slugify(coerceStr(rawSlug).trim(), lang).slice(0, 120) : '';
  const base = cleanedRaw || slugify(coerceStr(fallbackTitle) || `entry-${contentId}`, lang).slice(0, 120) || `entry-${contentId}`;
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base}-${i === 1 ? contentId : `${contentId}-${i}`}`;
    const conflict = await ctx.db.first(
      'SELECT content_id FROM content_translations WHERE lang = ? AND slug = ? AND content_id != ?',
      [lang, candidate, contentId]
    );
    if (!conflict) return candidate;
  }
  return `${base}-${contentId}-${Date.now().toString(36)}`;
}

export async function validateFeaturedMediaId(ctx, user, rawVal) {
  if (rawVal === undefined) return { provided: false, value: null };
  if (rawVal === null || rawVal === '') return { provided: true, value: null };
  if (typeof rawVal === 'boolean') return { error: 'Invalid featured_media_id', status: 400 };
  const validType =
    (typeof rawVal === 'number' && Number.isInteger(rawVal) && rawVal > 0) ||
    (typeof rawVal === 'string' && /^\d+$/.test(rawVal.trim()));
  const id = validType ? Number(rawVal) : NaN;
  if (!Number.isInteger(id) || id <= 0) return { error: 'Invalid featured_media_id', status: 400 };
  const row = await ctx.db.first('SELECT id, uploaded_by FROM media WHERE id = ?', [id]);
  if (user.role === 'author') {
    if (!row || row.uploaded_by !== user.id) {
      return { error: 'Forbidden', status: 403 };
    }
    return { provided: true, value: row.id };
  }
  if (!row) return { error: 'Featured media not found', status: 400 };
  return { provided: true, value: row.id };
}

async function createContentItem(ctx, user, postType, body) {
  if (!isPlainObject(body)) return { error: 'JSON object body required', status: 400 };
  const status = ['published', 'draft'].includes(body.status) ? body.status : 'draft';
  if (body.lang !== undefined && !LANGS.includes(body.lang)) {
    return { error: `Unsupported lang. Allowed: ${LANGS.join(', ')}`, status: 400 };
  }
  const postLang = LANGS.includes(body.lang) ? body.lang : 'en';
  const title = coerceStr(body.title).trim().slice(0, 240);
  if (!title) return { error: 'Title is required', status: 400 };

  if (body.auto_translate) {
    const trRl = checkRateLimit(`api-translate:${user.id}`, { maxRequests: 20, windowMs: 10 * 60 * 1000 });
    if (!trRl.allowed) {
      return { error: 'Auto-translate rate limit exceeded. Try again later.', status: 429, retryAfterSec: trRl.retryAfterSec };
    }
  }

  const fm = await validateFeaturedMediaId(ctx, user, body.featured_media_id);
  if (fm.error) return fm;

  const cleanHtml = sanitizeHtml(coerceStr(body.body_html));
  const plainText = stripHtmlToText(cleanHtml);
  const subtitle = coerceStr(body.subtitle).slice(0, 300);
  const summary = coerceStr(body.summary).slice(0, 500);
  const seoTitle = coerceStr(body.seo_title).slice(0, 200);
  const seoDesc = coerceStr(body.seo_description).slice(0, 320);
  const schemaNorm = normalizeSchemaPayload(body.schema_type, body.schema_data ?? body.schema_data_json);

  const ins = await ctx.db.run(
    `INSERT INTO content (post_type, status, author_id, featured_media_id, published_at)
     VALUES (?, ?, ?, ?, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END)`,
    [postType, status, user.id, fm.value, status]
  );
  const contentId = ins.lastRowId;
  const slug = await resolveUniqueSlug(ctx, postLang, coerceStr(body.slug), `${title}-${contentId}`, contentId);

  try {
    await ctx.db.run(
      `INSERT INTO content_translations (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description, schema_type, schema_data_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [contentId, postLang, slug, title, subtitle, summary, cleanHtml, plainText, seoTitle, seoDesc, schemaNorm.schema_type, schemaNorm.schema_data_json]
    );
  } catch (err) {
    try {
      await ctx.db.run('DELETE FROM content WHERE id = ?', [contentId]);
    } catch {}
    throw err;
  }

  if (body.auto_translate) {
    for (const target of LANGS.filter((l) => l !== postLang)) {
      try {
        const tr = await translateContent(ctx, { title, subtitle, summary, body_html: cleanHtml }, target);
        const trSlug = await resolveUniqueSlug(ctx, target, `${tr.slug}-${contentId}`, `${tr.title}-${contentId}`, contentId);
        await ctx.db.run(
          `INSERT OR IGNORE INTO content_translations (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description, is_auto_translated)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [contentId, target, trSlug, coerceStr(tr.title).slice(0, 240), coerceStr(tr.subtitle).slice(0, 300), coerceStr(tr.summary).slice(0, 500), sanitizeHtml(tr.body_html), stripHtmlToText(tr.body_html), coerceStr(tr.seo_title).slice(0, 200), coerceStr(tr.seo_description).slice(0, 320)]
        );
      } catch { /* ignore individual translation errors */ }
    }
  }

  if (status === 'published') {
    await dispatchWebhooks(ctx, 'post.published', { content_id: contentId, post_type: postType, lang: postLang, slug, title });
  }
  return { ok: true, id: contentId, post_type: postType, lang: postLang, slug, status, featured_media_id: fm.value };
}

async function updateContentItem(ctx, user, postType, contentId, body) {
  if (!isPlainObject(body)) return { error: 'JSON object body required', status: 400 };
  const existingContent = await ctx.db.first(
    'SELECT id, status, author_id, featured_media_id FROM content WHERE id = ? AND post_type = ?',
    [contentId, postType]
  );
  if (!existingContent) return { error: 'Not Found', status: 404 };
  if (user.role === 'author' && existingContent.author_id !== user.id) {
    return { error: 'Forbidden', status: 403 };
  }

  // Validate ALL inputs atomically BEFORE any DB mutation
  const fm = await validateFeaturedMediaId(ctx, user, body.featured_media_id);
  if (fm.error) return fm;

  const hasTranslationFields =
    body.title !== undefined ||
    body.body_html !== undefined ||
    body.summary !== undefined ||
    body.subtitle !== undefined ||
    body.slug !== undefined ||
    body.seo_title !== undefined ||
    body.seo_description !== undefined ||
    body.schema_type !== undefined ||
    body.schema_data !== undefined ||
    body.schema_data_json !== undefined;

  let targetLang = 'en';
  let existingTr = null;
  let newTitleForInsert = '';

  if (hasTranslationFields) {
    if (body.lang !== undefined && !LANGS.includes(body.lang)) {
      return { error: `Unsupported lang. Allowed: ${LANGS.join(', ')}`, status: 400 };
    }
    targetLang = LANGS.includes(body.lang) ? body.lang : 'en';
    existingTr = await ctx.db.first(
      'SELECT id, slug, title, schema_type, schema_data_json FROM content_translations WHERE content_id = ? AND lang = ?',
      [contentId, targetLang]
    );
    if (!existingTr) {
      newTitleForInsert = coerceStr(body.title).trim().slice(0, 240);
      if (!newTitleForInsert) {
        return { error: 'Title is required when creating a new language translation', status: 400 };
      }
    }
  }

  // All validations passed -> perform mutations
  const nextStatus = body.status && ['published', 'draft', 'trash'].includes(body.status) ? body.status : null;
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

  let upsertedLang = null;
  let upsertedSlug = null;

  if (hasTranslationFields) {
    const cleanHtml = body.body_html !== undefined ? sanitizeHtml(coerceStr(body.body_html)) : null;

    if (existingTr) {
      let nextSlug = null;
      const rawSlug = body.slug !== undefined ? coerceStr(body.slug).trim() : '';
      if (rawSlug) {
        nextSlug = await resolveUniqueSlug(ctx, targetLang, rawSlug, coerceStr(body.title) || existingTr.title, contentId);
      }
      const hasSchemaPatch = body.schema_type !== undefined || body.schema_data !== undefined || body.schema_data_json !== undefined;
      const schemaNorm = hasSchemaPatch
        ? normalizeSchemaPayload(body.schema_type ?? existingTr.schema_type, body.schema_data ?? body.schema_data_json ?? existingTr.schema_data_json)
        : null;
      const nextTitle = body.title !== undefined && coerceStr(body.title).trim() ? coerceStr(body.title).trim().slice(0, 240) : null;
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
           schema_type = COALESCE(?, schema_type),
           schema_data_json = COALESCE(?, schema_data_json),
           updated_at = datetime('now')
         WHERE content_id = ? AND lang = ?`,
        [
          nextSlug,
          nextTitle,
          body.subtitle !== undefined ? coerceStr(body.subtitle).slice(0, 300) : null,
          body.summary !== undefined ? coerceStr(body.summary).slice(0, 500) : null,
          cleanHtml,
          cleanHtml !== null ? stripHtmlToText(cleanHtml) : null,
          body.seo_title !== undefined ? coerceStr(body.seo_title).slice(0, 200) : null,
          body.seo_description !== undefined ? coerceStr(body.seo_description).slice(0, 320) : null,
          schemaNorm ? schemaNorm.schema_type : null,
          schemaNorm ? schemaNorm.schema_data_json : null,
          contentId,
          targetLang,
        ]
      );
      upsertedLang = targetLang;
      upsertedSlug = nextSlug || existingTr.slug;
    } else {
      const newSlug = await resolveUniqueSlug(ctx, targetLang, coerceStr(body.slug), `${newTitleForInsert}-${contentId}`, contentId);
      const htmlStr = cleanHtml || '';
      const schemaNorm = normalizeSchemaPayload(body.schema_type, body.schema_data ?? body.schema_data_json);
      await ctx.db.run(
        `INSERT INTO content_translations (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description, schema_type, schema_data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          contentId,
          targetLang,
          newSlug,
          newTitleForInsert,
          coerceStr(body.subtitle).slice(0, 300),
          coerceStr(body.summary).slice(0, 500),
          htmlStr,
          stripHtmlToText(htmlStr),
          coerceStr(body.seo_title).slice(0, 200),
          coerceStr(body.seo_description).slice(0, 320),
          schemaNorm.schema_type,
          schemaNorm.schema_data_json,
        ]
      );
      upsertedLang = targetLang;
      upsertedSlug = newSlug;
    }
  }
  const transitionedToPublished = existingContent.status !== 'published' && nextStatus === 'published';
  await dispatchWebhooks(ctx, transitionedToPublished ? 'post.published' : 'post.updated', {
    content_id: contentId,
    post_type: postType,
    lang: upsertedLang || targetLang,
    ...(upsertedSlug ? { slug: upsertedSlug } : {}),
  });
  return {
    ok: true,
    id: contentId,
    ...(upsertedLang ? { lang: upsertedLang, slug: upsertedSlug } : {}),
    ...(fm.provided ? { featured_media_id: fm.value } : {}),
  };
}

const PUBLIC_API_MEDIA_FILTER = `m.robots_noimageindex = 0
  AND (
    EXISTS (SELECT 1 FROM content cp WHERE cp.status = 'published' AND (cp.featured_media_id = m.id OR cp.id = m.uploaded_to_id))
    OR EXISTS (
      SELECT 1 FROM content_translations ct
      JOIN content c2 ON c2.id = ct.content_id
      WHERE c2.status = 'published'
        AND instr(ct.body_html, '/media/' || m.storage_key) > 0
    )
  )
  AND NOT EXISTS (
    SELECT 1 FROM content cd
    WHERE (cd.featured_media_id = m.id OR cd.id = m.uploaded_to_id) AND cd.status != 'published'
  )`;

export async function handleHeadlessApi(request, ctx) {
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';
  const hasAuthHeader = Boolean(request.headers.get('Authorization'));
  const publicReadHeaders = hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS;
  const json = (data, status = 200, extraHeaders = {}) =>
    buildApiJson(
      data,
      status,
      hasAuthHeader ? { ...extraHeaders, ...AUTH_SENSITIVE_HEADERS } : extraHeaders,
      isHttps
    );

  if (request.method === 'OPTIONS') {
    const headers = new Headers(BASE_CORS_HEADERS);
    applySecurityHeaders(headers, { isApi: true, isHttps });
    return new Response(null, { status: 204, headers });
  }

  const path = url.pathname;
  let _siteConfigPromise = null;
  const getSiteConfig = () => {
    if (!_siteConfigPromise) {
      _siteConfigPromise = getSetting(ctx, 'site_config').catch(() => null);
    }
    return _siteConfigPromise;
  };
  const rawLangParam = url.searchParams.get('lang');
  let lang = rawLangParam && LANGS.includes(rawLangParam) ? rawLangParam : 'en';
  if (!rawLangParam || !LANGS.includes(rawLangParam)) {
    if (path !== '/api/v1/openapi.json' && path !== '/api/v1/types.d.ts') {
      const sc = await getSiteConfig();
      if (sc && LANGS.includes(sc.default_lang)) lang = sc.default_lang;
    }
  }
  const rawLimitParam = url.searchParams.get('limit');
  const rawLimit = rawLimitParam !== null && rawLimitParam.trim() !== '' ? Number(rawLimitParam) : NaN;
  const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 20;

  const rawOffsetParam = url.searchParams.get('offset');
  const rawOffset = rawOffsetParam !== null && rawOffsetParam.trim() !== '' ? Number(rawOffsetParam) : NaN;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.min(100000, Math.trunc(rawOffset)) : 0;

  const formatBlocks = url.searchParams.get('format') === 'blocks';
  const expandRel = url.searchParams.get('expand') === '1' || url.searchParams.get('expand') === 'true';

  if (path === '/api/v1/openapi.json' && request.method === 'GET') {
    return json(buildOpenApiSpec(ctx.siteUrl), 200, publicReadHeaders);
  }

  // Lot 7B: Auto-generated TypeScript definitions
  if (path === '/api/v1/types.d.ts' && request.method === 'GET') {
    const authRes = await resolveApiAuth(request, ctx);
    if (authRes.rateLimited) {
      return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
        'Retry-After': String(authRes.retryAfterSec),
      });
    }
    const authUser = authRes.user;
    const canSeePrivate = Boolean(authUser && ['admin', 'editor'].includes(authUser.role));
    const types = canSeePrivate
      ? await ctx.db.all('SELECT slug, name, fields_json FROM content_types ORDER BY slug ASC')
      : await ctx.db.all('SELECT slug, name, fields_json FROM content_types WHERE public_archive = 1 ORDER BY slug ASC');
    const dts = generateTypeScriptDefinitions(types, ctx.siteUrl);
    const headers = new Headers({
      'Content-Type': 'text/plain; charset=utf-8',
      ...BASE_CORS_HEADERS,
      ...(authUser || hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS),
    });
    applySecurityHeaders(headers, { isApi: true, isHttps });
    return new Response(dts, {
      status: 200,
      headers,
    });
  }

  const loadTermsForContentIds = async (ids, targetLang) => {
    const map = new Map();
    const cleanIds = [...new Set((ids || []).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
    if (!cleanIds.length) return map;
    for (let i = 0; i < cleanIds.length; i += 70) {
      const chunk = cleanIds.slice(i, i + 70);
      const ph = chunk.map(() => '?').join(',');
      const rows = await ctx.db.all(
        `SELECT ctr.content_id, t.id, t.taxonomy, tt.slug, tt.name
         FROM content_terms ctr
         JOIN terms t ON t.id = ctr.term_id
         JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
         WHERE ctr.content_id IN (${ph})
         ORDER BY t.id ASC`,
        [targetLang, ...chunk]
      );
      for (const r of rows || []) {
        if (!map.has(r.content_id)) map.set(r.content_id, { categories: [], tags: [] });
        const bucket = map.get(r.content_id);
        const entry = { id: r.id, slug: r.slug, name: r.name };
        if (r.taxonomy === 'tag') bucket.tags.push(entry);
        else bucket.categories.push(entry);
      }
    }
    return map;
  };

  async function listTermsWithCounts(siteCfg, taxonomy, targetLang) {
    const rows = await ctx.db
      .all(
        `SELECT t.id, t.parent_id,
                COUNT(DISTINCT CASE WHEN c.status = 'published' AND c.post_type = 'post' AND ct.id IS NOT NULL THEN c.id END) AS post_count,
                tt.slug, tt.name, tt.description
         FROM terms t
         JOIN term_translations tt ON tt.term_id = t.id AND tt.lang = ?
         LEFT JOIN content_terms ctr ON ctr.term_id = t.id
         LEFT JOIN content c ON c.id = ctr.content_id
         LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = tt.lang
         WHERE t.taxonomy = ?
         GROUP BY t.id, t.parent_id, tt.slug, tt.name, tt.description
         ORDER BY t.id DESC
         LIMIT 500`,
        [targetLang, taxonomy]
      )
      .catch(() => []);
    const segment = taxonomy === 'tag' ? 'tag' : 'category';
    return (rows || []).map((c) => ({
      ...c,
      post_count: Number(c.post_count || 0),
      url: buildPublicPath(siteCfg, targetLang, `${segment}/${encodeURIComponent(c.slug)}`),
    }));
  }

  // Public read-only site identity, SEO/robots, analytics, palette, menus & categories (zero secrets)
  if (path === '/api/v1/site' && request.method === 'GET') {
    const [siteConfig, seoGlobal, seoPro, customizerPublished, menuRows] = await Promise.all([
      getSiteConfig(),
      getSetting(ctx, 'seo_global').catch(() => null),
      getSeoProConfig(ctx).catch(() => null),
      getSetting(ctx, 'customizer_published').catch(() => null),
      ctx.db
        .all("SELECT location, items_json FROM menus WHERE lang = ? AND location IN ('primary', 'footer')", [lang])
        .catch(() => []),
    ]);
    const categories = await listTermsWithCounts(siteConfig, 'category', lang);
    const parseMenu = (loc) => {
      const row = (menuRows || []).find((m) => m.location === loc);
      if (!row?.items_json) return [];
      try {
        const arr = JSON.parse(row.items_json);
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    };
    const rawColors =
      customizerPublished && typeof customizerPublished === 'object' && customizerPublished.colors && typeof customizerPublished.colors === 'object'
        ? customizerPublished.colors
        : {};
    const safeColors = {};
    for (const k of ['bg', 'surface', 'text', 'accent', 'accent_text', 'navBg', 'navText']) {
      if (typeof rawColors[k] === 'string' && rawColors[k].trim()) safeColors[k] = rawColors[k].trim();
    }
    const siteMode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
    const frontendUrl = String(siteConfig?.frontend_url || '');
    const allowIndexing = Boolean(seoGlobal?.allow_indexing);
    const robotsMeta = buildGlobalRobotsMeta(seoGlobal, seoPro);
    const robotsTxt = buildEffectiveRobotsTxt(seoGlobal?.robots_txt || '', {
      allowIndexing,
      aiCrawlers: seoPro?.ai_crawlers,
      geoEnabled: seoPro?.modules?.geo_llms !== false,
      siteUrl: ctx.siteUrl,
      isBuiltInFrontendEnabled: siteMode === 'fullstack',
      frontendUrl,
    });
    const safeAnalytics = extractPublicAnalytics(siteConfig?.analytics);
    const { social_links: safeSocialLinks, social_links_custom: safeCustomSocial } = extractPublicSocialLinks(siteConfig);
    const safeLocalSeo = extractPublicLocalSeo(seoPro?.local_seo);
    const safeEdgeHeaders = extractPublicEdgeHeaders(seoPro?.edge_headers);
    const indexNowEnabled = Boolean(seoPro?.indexnow_enabled);
    const indexNowKey = indexNowEnabled
      ? String(seoPro?.indexnow_key || '').replace(/[\u0000-\u001f\u007f]/g, '').trim()
      : '';
    return json({
      ok: true,
      lang,
      data: {
        site_name: String(siteConfig?.site_name || 'Vyplo'),
        tagline: String(siteConfig?.tagline || ''),
        site_url: ctx.siteUrl,
        default_lang: String(siteConfig?.default_lang || 'en'),
        languages: Array.isArray(siteConfig?.languages) ? siteConfig.languages : ['en'],
        site_mode: siteMode,
        frontend_url: frontendUrl,
        url_mode: isRootUrlMode(siteConfig) ? 'root' : 'prefixed',
        post_url_pattern: String(siteConfig?.post_url_pattern || ''),
        page_url_pattern: String(siteConfig?.page_url_pattern || ''),
        site_logo: String(siteConfig?.site_logo || ''),
        site_icon: String(siteConfig?.site_icon || ''),
        footer_text: String(siteConfig?.footer_text || ''),
        posts_per_page: Number(siteConfig?.posts_per_page || 12),
        enable_toc: siteConfig?.enable_toc !== false,
        enable_social_share: siteConfig?.enable_social_share !== false,
        social_share_networks: Array.isArray(siteConfig?.social_share_networks) ? siteConfig.social_share_networks : [],
        enable_internal_analytics: Boolean(siteConfig?.enable_internal_analytics),
        social_links: safeSocialLinks,
        social_links_custom: safeCustomSocial,
        analytics: safeAnalytics,
        seo: {
          allow_indexing: allowIndexing,
          robots_meta: robotsMeta,
          global_robots: seoPro?.global_robots || {},
          robots_txt: robotsTxt,
          default_og_image: String(seoGlobal?.default_og_image || seoPro?.default_og_image || ''),
          title_separator: String(seoPro?.title_separator || '-'),
          twitter_card_type: String(seoPro?.twitter_card_type || 'summary_large_image'),
          llms_intro: String(seoPro?.llms_intro || ''),
          indexnow_enabled: indexNowEnabled,
          indexnow_key: indexNowKey,
          local_seo: safeLocalSeo,
          edge_headers: safeEdgeHeaders,
          modules: {
            sitemaps: seoPro?.modules?.sitemaps !== false,
            redirects: seoPro?.modules?.redirects !== false,
            geo_llms: seoPro?.modules?.geo_llms !== false,
            schema: seoPro?.modules?.schema !== false,
            monitor_404: seoPro?.modules?.monitor_404 !== false,
            indexnow: seoPro?.modules?.indexnow !== false,
          },
        },
        colors: safeColors,
        menus: {
          primary: parseMenu('primary'),
          footer: parseMenu('footer'),
        },
        categories,
      },
    }, 200, SITE_CACHE_HEADERS);
  }

  // Public read-only active redirect rules for headless frontends
  if (path === '/api/v1/redirects' && request.method === 'GET') {
    const seoPro = await getSeoProConfig(ctx).catch(() => null);
    if (seoPro?.modules?.redirects === false) {
      return json({ ok: true, count: 0, data: [] }, 200, publicReadHeaders);
    }
    const rows = await ctx.db
      .all(
        'SELECT from_path, to_path, status_code, match_type FROM redirects WHERE enabled = 1 ORDER BY match_type ASC, id ASC LIMIT 500'
      )
      .catch(() => []);
    return json({ ok: true, count: rows.length, data: rows }, 200, publicReadHeaders);
  }

  // Public cookieless internal analytics pageview beacon for decoupled/headless frontends
  if (path === '/api/v1/events/pageview') {
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Method Not Allowed' }, 405, {
        Allow: 'POST, OPTIONS',
        'Cache-Control': 'no-store',
      });
    }
    const evPvRl = checkRateLimit(`ev-pv:${getClientIp(request, ctx)}`, { maxRequests: 60, windowMs: 60 * 1000 });
    if (!evPvRl.allowed) {
      return json({ ok: false, error: 'Too many analytics events. Please try again later.' }, 429, {
        'Retry-After': String(evPvRl.retryAfterSec),
      });
    }
    const parsed = await readBoundedJson(request, 4096);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status || 400, { 'Cache-Control': 'no-store' });
    const body = parsed.data;
    if (!isPlainObject(body)) {
      return json({ ok: false, error: 'JSON object body required' }, 400, { 'Cache-Control': 'no-store' });
    }
    const siteConfig = await getSiteConfig();
    if (!siteConfig?.enable_internal_analytics) {
      return json({ ok: true, recorded: false }, 202, { 'Cache-Control': 'no-store' });
    }
    const rawPath = coerceStr(body.path).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    const strippedPath = rawPath.split('?')[0].split('#')[0].slice(0, 240);
    const cleanPath = strippedPath.startsWith('/') && !strippedPath.startsWith('//') ? strippedPath : '/';
    const rawLang = coerceStr(body.lang).trim().toLowerCase();
    const fallbackLang = LANGS.includes(siteConfig.default_lang) ? siteConfig.default_lang : 'en';
    const cleanLang = LANGS.includes(rawLang) ? rawLang : fallbackLang;
    const rawRef = coerceStr(body.referrer).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);
    let safeRefHeader = '';
    const refCandidate = rawRef || request.headers.get('Referer') || '';
    if (refCandidate) {
      try {
        const refUrl = new URL(refCandidate);
        if (refUrl.protocol === 'http:' || refUrl.protocol === 'https:') {
          safeRefHeader = refUrl.toString();
        }
      } catch {
        safeRefHeader = '';
      }
    }
    const synthReq = {
      headers: new Headers({
        'User-Agent': request.headers.get('User-Agent') || '',
        ...(safeRefHeader ? { Referer: safeRefHeader } : {}),
      }),
    };
    await recordPageView({ ...ctx, siteUrl: siteConfig.frontend_url || ctx.siteUrl }, synthReq, {
      path: cleanPath,
      lang: cleanLang,
    });
    return json({ ok: true, recorded: true }, 202, { 'Cache-Control': 'no-store' });
  }

  // Public 404 Monitor event beacon for decoupled/headless frontends
  if (path === '/api/v1/events/not-found') {
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Method Not Allowed' }, 405, {
        Allow: 'POST, OPTIONS',
        'Cache-Control': 'no-store',
      });
    }
    const ev404Rl = checkRateLimit(`ev-404:${getClientIp(request, ctx)}`, { maxRequests: 20, windowMs: 60 * 1000 });
    if (!ev404Rl.allowed) {
      return json({ ok: false, error: 'Too many 404 reports. Please try again later.' }, 429, {
        'Retry-After': String(ev404Rl.retryAfterSec),
      });
    }
    const parsed = await readBoundedJson(request, 4096);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status || 400, { 'Cache-Control': 'no-store' });
    const body = parsed.data;
    if (!isPlainObject(body)) {
      return json({ ok: false, error: 'JSON object body required' }, 400, { 'Cache-Control': 'no-store' });
    }
    const seoPro = await getSeoProConfig(ctx).catch(() => null);
    if (seoPro?.modules?.monitor_404 === false) {
      return json({ ok: true, recorded: false }, 202, { 'Cache-Control': 'no-store' });
    }
    const rawPath = coerceStr(body.path).trim();
    const norm = normalizeRedirectPath(rawPath);
    if (!norm || !shouldTrackNotFoundPath(rawPath) || !shouldTrackNotFoundPath(norm)) {
      return json({ ok: true, recorded: false }, 202, { 'Cache-Control': 'no-store' });
    }
    const rawRef = coerceStr(body.referrer).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 250);
    try {
      const existing = await ctx.db.first('SELECT id FROM not_found_logs WHERE path = ?', [norm]);
      if (existing) {
        await ctx.db.run(
          "UPDATE not_found_logs SET hit_count = hit_count + 1, last_referrer = CASE WHEN ? != '' THEN ? ELSE last_referrer END, last_seen_at = datetime('now') WHERE id = ?",
          [rawRef, rawRef, existing.id]
        );
      } else {
        const cnt = await ctx.db.first('SELECT COUNT(*) AS n FROM not_found_logs');
        if (Number(cnt?.n || 0) < 2000) {
          await ctx.db.run(
            'INSERT OR IGNORE INTO not_found_logs (path, hit_count, last_referrer) VALUES (?, 1, ?)',
            [norm, rawRef]
          );
        }
      }
    } catch {}
    return json({ ok: true, recorded: true }, 202, { 'Cache-Control': 'no-store' });
  }

  // Public Dynamic Forms v1 alias: GET /api/v1/forms/:slug & POST /api/v1/forms/:slug/submit
  const v1FormSubmitMatch = path.match(/^\/api\/v1\/forms\/([^/]+)\/submit$/);
  if (v1FormSubmitMatch) {
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Method Not Allowed' }, 405);
    }
    let formSlug;
    try {
      formSlug = decodeURIComponent(v1FormSubmitMatch[1]);
    } catch {
      return json({ ok: false, error: 'Invalid form slug' }, 400);
    }
    const clientIp = getClientIp(request, ctx);
    const rl = checkRateLimit(`forms:${clientIp}`, { maxRequests: 5, windowMs: 10 * 60 * 1000 });
    if (!rl.allowed) {
      return json({ ok: false, error: 'Too many submissions. Please try again later.' }, 429, {
        'Retry-After': String(rl.retryAfterSec),
      });
    }
    const parsed = await readBoundedJson(request, 64 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status || 400);
    const payload = parsed.data;
    if (!isPlainObject(payload)) {
      return json({ ok: false, error: 'JSON object body required' }, 400);
    }
    const refererHeader = request.headers.get('Referer') || '';
    const originHeader = request.headers.get('Origin') || refererHeader;
    const explicitPageUrl =
      (Object.hasOwn(payload, '_page_url') ? coerceStr(payload._page_url).trim() : '') ||
      (Object.hasOwn(payload, 'page_url') ? coerceStr(payload.page_url).trim() : '') ||
      refererHeader;
    const res = await submitDynamicForm(ctx, {
      slug: formSlug,
      payload: { ...payload, page_url: explicitPageUrl },
      ip: clientIp,
      userAgent: request.headers.get('User-Agent') || '',
      origin: originHeader,
      dispatchEmails: !isDemoMode(ctx),
    });
    if (!res.ok) {
      return json({ ok: false, error: res.error || 'Submission failed', ...(res.errors ? { errors: res.errors } : {}) }, res.status || 400);
    }
    return json(
      {
        ok: true,
        id: res.id,
        confirmation_type: res.confirmation_type,
        confirmation_message: res.confirmation_message,
        confirmation_redirect: res.confirmation_redirect,
      },
      201
    );
  }

  const v1FormSpecMatch = path.match(/^\/api\/v1\/forms\/([^/]+)$/);
  if (v1FormSpecMatch && request.method === 'GET') {
    let formSlug;
    try {
      formSlug = decodeURIComponent(v1FormSpecMatch[1]);
    } catch {
      return json({ ok: false, error: 'Invalid form slug' }, 400);
    }
    const form = await getPublicFormSpec(ctx, formSlug);
    if (!form) return json({ ok: false, error: 'Form not found' }, 404);
    return json({ ok: true, form }, 200, publicReadHeaders);
  }

  // Public Reads: Posts (supports ?category=, ?tag=, ?q= / ?search=, ?format=blocks)
  if (path === '/api/v1/posts' && request.method === 'GET') {
    const categoryFilter = String(url.searchParams.get('category') || '').trim().toLowerCase();
    const tagFilter = String(url.searchParams.get('tag') || '').trim().toLowerCase();
    const searchQuery = String(url.searchParams.get('q') ?? url.searchParams.get('search') ?? '').trim().slice(0, 120);
    if (searchQuery && searchQuery.length < 2) {
      return json({ ok: false, error: 'Search query must be at least 2 characters' }, 400);
    }
    if (searchQuery) {
      const ip = getClientIp(request, ctx);
      const sRl = checkRateLimit(`api-search:${ip}`, { maxRequests: 60, windowMs: 60 * 1000 });
      if (!sRl.allowed) {
        return json({ ok: false, error: 'Too many search requests. Please try again later.' }, 429, {
          'Retry-After': String(sRl.retryAfterSec),
        });
      }
    }
    const siteConfig = await getSiteConfig();
    let extraJoin = '';
    const extraWhere = [];
    const filterArgs = [];
    if (categoryFilter) {
      extraJoin +=
        " JOIN content_terms ctr_c ON ctr_c.content_id = c.id JOIN terms t_c ON t_c.id = ctr_c.term_id AND t_c.taxonomy = 'category' JOIN term_translations tt_c ON tt_c.term_id = t_c.id AND tt_c.lang = ? AND tt_c.slug = ?";
      filterArgs.push(lang, categoryFilter);
    }
    if (tagFilter) {
      extraJoin +=
        " JOIN content_terms ctr_t ON ctr_t.content_id = c.id JOIN terms t_t ON t_t.id = ctr_t.term_id AND t_t.taxonomy = 'tag' JOIN term_translations tt_t ON tt_t.term_id = t_t.id AND tt_t.lang = ? AND tt_t.slug = ?";
      filterArgs.push(lang, tagFilter);
    }
    if (searchQuery) {
      const escapedLike = searchQuery.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      const likePat = `%${escapedLike}%`;
      extraWhere.push("(ct.title LIKE ? ESCAPE '\\' OR ct.subtitle LIKE ? ESCAPE '\\' OR ct.summary LIKE ? ESCAPE '\\' OR ct.body_text LIKE ? ESCAPE '\\')");
      filterArgs.push(likePat, likePat, likePat, likePat);
    }
    const whereClause = `WHERE c.post_type = 'post' AND c.status = 'published'${extraWhere.length ? ' AND ' + extraWhere.join(' AND ') : ''}`;
    const [countRow, posts] = await Promise.all([
      ctx.db.first(
        `SELECT COUNT(DISTINCT c.id) AS n
         FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         ${extraJoin}
         ${whereClause}`,
        [lang, ...filterArgs]
      ),
      ctx.db.all(
        `SELECT DISTINCT c.id, c.post_type, c.is_pillar, c.robots_meta_json, c.featured_media_id, c.published_at, ct.lang, ct.slug,
                ct.title, ct.subtitle, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.canonical_url,
                ct.robots_index, ct.robots_follow, ct.robots_noimageindex,
                m.storage_key AS featured_key
         FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         ${extraJoin}
         LEFT JOIN media m ON m.id = c.featured_media_id
         ${whereClause}
         ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`,
        [lang, ...filterArgs, limit, offset]
      ),
    ]);
    const termsByContent = await loadTermsForContentIds(posts.map((p) => p.id), lang);
    const data = posts.map(({ featured_key, is_pillar, robots_meta_json, robots_index, robots_follow, robots_noimageindex, ...p }) => {
      const bound = termsByContent.get(p.id) || { categories: [], tags: [] };
      const postUrlInfo = resolveEntryPublicUrl(siteConfig, {
        postType: 'post',
        lang: p.lang,
        slug: p.slug,
        categorySlug: bound.categories[0]?.slug || '',
      });
      return {
        ...p,
        url: postUrlInfo.displayPath || buildPublicPath(siteConfig, p.lang, encodeURIComponent(p.slug)),
        is_pillar: Boolean(is_pillar),
        robots_meta: mergeEntryRobotsMeta(robots_meta_json, { robots_index, robots_follow, robots_noimageindex }),
        categories: bound.categories,
        tags: bound.tags,
        ...(formatBlocks ? { blocks: htmlToStructuredBlocks(p.body_html) } : {}),
        featured_image: featured_key ? `${ctx.siteUrl}/media/${encodeMediaUrlPath(featured_key)}` : null,
      };
    });
    return json({ ok: true, lang, total: Number(countRow?.n || 0), limit, offset, count: data.length, data }, 200, publicReadHeaders);
  }

  const singlePostMatch = path.match(/^\/api\/v1\/posts\/([^/]+)$/);
  if (singlePostMatch && request.method === 'GET') {
    let key;
    try { key = decodeURIComponent(singlePostMatch[1]); } catch { return json({ ok: false, error: 'Bad Request' }, 400); }
    const authRes = await resolveApiAuth(request, ctx);
    if (authRes.rateLimited) {
      return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
        'Retry-After': String(authRes.retryAfterSec),
      });
    }
    const authUser = authRes.user;
    const byId = /^\d+$/.test(key);
    const canSeeNonPublished = authUser && ['admin', 'editor', 'author'].includes(authUser.role);
    const selectSql = `SELECT c.id, c.post_type, c.status, c.author_id, c.is_pillar, c.robots_meta_json, c.featured_media_id, c.published_at, c.updated_at, ct.lang, ct.slug,
              ct.title, ct.subtitle, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.focus_keyword, ct.canonical_url,
              ct.robots_index, ct.robots_follow, ct.robots_noimageindex,
              ct.schema_type, ct.schema_data_json,
              m.storage_key AS featured_key, m.alt_text AS featured_alt, m.caption AS featured_caption
       FROM content c
       JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN media m ON m.id = c.featured_media_id`;
    let row = byId
      ? await ctx.db.first(`${selectSql} WHERE c.post_type = 'post' AND c.id = ?`, [lang, Number(key)])
      : null;
    if (!row) {
      row = await ctx.db.first(`${selectSql} WHERE c.post_type = 'post' AND ct.slug = ?`, [lang, key]);
    }
    if (!row) return json({ ok: false, error: 'Not Found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
    if (row.status !== 'published') {
      if (!canSeeNonPublished || (authUser.role === 'author' && row.author_id !== authUser.id)) {
        return json({ ok: false, error: 'Not Found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
      }
    }
    const [siteConfig, termsByContent] = await Promise.all([
      getSiteConfig(),
      loadTermsForContentIds([row.id], row.lang),
    ]);
    const bound = termsByContent.get(row.id) || { categories: [], tags: [] };
    const {
      featured_key,
      featured_alt,
      featured_caption,
      author_id: _aid,
      schema_data_json: _sdj,
      is_pillar,
      robots_meta_json,
      robots_index,
      robots_follow,
      robots_noimageindex,
      ...post
    } = row;
    const urlInfo = resolveEntryPublicUrl(siteConfig, {
      postType: 'post',
      lang: row.lang,
      slug: row.slug,
      categorySlug: bound.categories[0]?.slug || '',
    });
    const publicPath = urlInfo.displayPath || buildPublicPath(siteConfig, row.lang, encodeURIComponent(row.slug));
    const canonicalUrl =
      (row.canonical_url && /^https?:\/\//i.test(row.canonical_url) ? row.canonical_url : '') ||
      (urlInfo.href && /^https?:\/\//i.test(urlInfo.href) ? urlInfo.href : `${ctx.siteUrl}${publicPath}`);
    post.url = publicPath;
    post.is_pillar = Boolean(is_pillar);
    post.robots_meta = mergeEntryRobotsMeta(robots_meta_json, { robots_index, robots_follow, robots_noimageindex });
    post.categories = bound.categories;
    post.tags = bound.tags;
    post.featured_image = featured_key ? `${ctx.siteUrl}/media/${encodeMediaUrlPath(featured_key)}` : null;
    post.featured_media = featured_key
      ? {
          url: post.featured_image,
          alt: String(featured_alt || ''),
          caption: String(featured_caption || ''),
        }
      : null;
    post.json_ld = buildEntryJsonLd(row, {
      siteUrl: ctx.siteUrl,
      siteName: siteConfig?.site_name || 'Vyplo',
      lang: row.lang,
      canonicalUrl,
    });
    if (formatBlocks) post.blocks = htmlToStructuredBlocks(row.body_html);
    return json({ ok: true, data: post }, 200, authUser || hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS);
  }

  // Public Reads: Pages
  if (path === '/api/v1/pages' && request.method === 'GET') {
    const [siteConfig, countRow, pages] = await Promise.all([
      getSiteConfig(),
      ctx.db.first(
        `SELECT COUNT(*) AS n
         FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         WHERE c.post_type = 'page' AND c.status = 'published'`,
        [lang]
      ),
      ctx.db.all(
        `SELECT c.id, c.post_type, c.template, c.is_pillar, c.robots_meta_json, c.featured_media_id, c.published_at, ct.lang, ct.slug, ct.title, ct.subtitle, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.canonical_url,
                ct.robots_index, ct.robots_follow, ct.robots_noimageindex,
                m.storage_key AS featured_key
         FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         LEFT JOIN media m ON m.id = c.featured_media_id
         WHERE c.post_type = 'page' AND c.status = 'published'
         ORDER BY c.id DESC LIMIT ? OFFSET ?`,
        [lang, limit, offset]
      ),
    ]);
    const data = pages.map(({ featured_key, is_pillar, robots_meta_json, robots_index, robots_follow, robots_noimageindex, template, ...p }) => {
      const staticRel = parseStaticPageTemplate(template);
      const pageUrlInfo = resolveEntryPublicUrl(siteConfig, {
        postType: 'page',
        lang: p.lang,
        slug: p.slug,
        staticPublicUrl: staticRel ? relPathToPublicUrl(staticRel) : '',
      });
      return {
        ...p,
        url: pageUrlInfo.displayPath || buildPublicPath(siteConfig, p.lang, encodeURIComponent(p.slug)),
        is_pillar: Boolean(is_pillar),
        robots_meta: mergeEntryRobotsMeta(robots_meta_json, { robots_index, robots_follow, robots_noimageindex }),
        ...(formatBlocks ? { blocks: htmlToStructuredBlocks(p.body_html) } : {}),
        featured_image: featured_key ? `${ctx.siteUrl}/media/${encodeMediaUrlPath(featured_key)}` : null,
      };
    });
    return json({ ok: true, lang, total: Number(countRow?.n || 0), limit, offset, count: data.length, data }, 200, publicReadHeaders);
  }

  const singlePageMatch = path.match(/^\/api\/v1\/pages\/([^/]+)$/);
  if (singlePageMatch && request.method === 'GET') {
    let key;
    try { key = decodeURIComponent(singlePageMatch[1]); } catch { return json({ ok: false, error: 'Bad Request' }, 400); }
    const authRes = await resolveApiAuth(request, ctx);
    if (authRes.rateLimited) {
      return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
        'Retry-After': String(authRes.retryAfterSec),
      });
    }
    const authUser = authRes.user;
    const byId = /^\d+$/.test(key);
    const canSeeNonPublished = authUser && ['admin', 'editor', 'author'].includes(authUser.role);
    const selectSql = `SELECT c.id, c.post_type, c.status, c.template, c.author_id, c.is_pillar, c.robots_meta_json, c.featured_media_id, c.published_at, c.updated_at, ct.lang, ct.slug,
              ct.title, ct.subtitle, ct.summary, ct.body_html, ct.seo_title, ct.seo_description, ct.canonical_url,
              ct.robots_index, ct.robots_follow, ct.robots_noimageindex,
              ct.schema_type, ct.schema_data_json,
              m.storage_key AS featured_key
       FROM content c
       JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN media m ON m.id = c.featured_media_id`;
    let row = byId
      ? await ctx.db.first(`${selectSql} WHERE c.post_type = 'page' AND c.id = ?`, [lang, Number(key)])
      : null;
    if (!row) {
      row = await ctx.db.first(`${selectSql} WHERE c.post_type = 'page' AND ct.slug = ?`, [lang, key]);
    }
    if (!row) return json({ ok: false, error: 'Not Found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
    if (row.status !== 'published') {
      if (!canSeeNonPublished || (authUser.role === 'author' && row.author_id !== authUser.id)) {
        return json({ ok: false, error: 'Not Found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
      }
    }
    const siteConfig = await getSiteConfig();
    const {
      featured_key,
      author_id: _aid,
      schema_data_json: _sdj,
      is_pillar,
      robots_meta_json,
      robots_index,
      robots_follow,
      robots_noimageindex,
      template,
      ...page
    } = row;
    const singleStaticRel = parseStaticPageTemplate(template);
    const urlInfo = resolveEntryPublicUrl(siteConfig, {
      postType: 'page',
      lang: row.lang,
      slug: row.slug,
      staticPublicUrl: singleStaticRel ? relPathToPublicUrl(singleStaticRel) : '',
    });
    const publicPath = urlInfo.displayPath || buildPublicPath(siteConfig, row.lang, encodeURIComponent(row.slug));
    const canonicalUrl =
      (row.canonical_url && /^https?:\/\//i.test(row.canonical_url) ? row.canonical_url : '') ||
      (urlInfo.href && /^https?:\/\//i.test(urlInfo.href) ? urlInfo.href : `${ctx.siteUrl}${publicPath}`);
    page.url = publicPath;
    page.is_pillar = Boolean(is_pillar);
    page.robots_meta = mergeEntryRobotsMeta(robots_meta_json, { robots_index, robots_follow, robots_noimageindex });
    page.featured_image = featured_key ? `${ctx.siteUrl}/media/${encodeMediaUrlPath(featured_key)}` : null;
    page.json_ld = buildEntryJsonLd(row, {
      siteUrl: ctx.siteUrl,
      siteName: siteConfig?.site_name || 'Vyplo',
      lang: row.lang,
      canonicalUrl,
    });
    if (formatBlocks) page.blocks = htmlToStructuredBlocks(row.body_html);
    return json({ ok: true, data: page }, 200, authUser || hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS);
  }

  if (path === '/api/v1/categories' && request.method === 'GET') {
    const siteConfig = await getSiteConfig();
    const categories = await listTermsWithCounts(siteConfig, 'category', lang);
    return json({ ok: true, lang, data: categories }, 200, publicReadHeaders);
  }

  if (path === '/api/v1/tags' && request.method === 'GET') {
    const siteConfig = await getSiteConfig();
    const tags = await listTermsWithCounts(siteConfig, 'tag', lang);
    return json({ ok: true, lang, data: tags }, 200, publicReadHeaders);
  }

  if (path === '/api/v1/media' && request.method === 'GET') {
    const authRes = await resolveApiAuth(request, ctx);
    if (authRes.rateLimited) {
      return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
        'Retry-After': String(authRes.retryAfterSec),
      });
    }
    const authUser = authRes.user;
    const isPrivileged = Boolean(authUser && ['admin', 'editor'].includes(authUser.role));
    const isAuthor = Boolean(authUser && authUser.role === 'author');

    const [countRow, items] = isPrivileged
      ? await Promise.all([
          ctx.db.first('SELECT COUNT(*) AS n FROM media'),
          ctx.db.all(
            `SELECT id, storage_key, file_name, mime_type, media_category, file_size, alt_text, title, caption, focal_x, focal_y, folder
             FROM media ORDER BY id DESC LIMIT ? OFFSET ?`,
            [limit, offset]
          ),
        ])
      : isAuthor
      ? await Promise.all([
          ctx.db.first(`SELECT COUNT(*) AS n FROM media m WHERE m.uploaded_by = ? OR (${PUBLIC_API_MEDIA_FILTER})`, [authUser.id]),
          ctx.db.all(
            `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.media_category, m.file_size, m.alt_text, m.title, m.caption, m.focal_x, m.focal_y, m.folder
             FROM media m
             WHERE m.uploaded_by = ? OR (${PUBLIC_API_MEDIA_FILTER})
             ORDER BY m.id DESC LIMIT ? OFFSET ?`,
            [authUser.id, limit, offset]
          ),
        ])
      : await Promise.all([
          ctx.db.first(`SELECT COUNT(*) AS n FROM media m WHERE ${PUBLIC_API_MEDIA_FILTER}`),
          ctx.db.all(
            `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.media_category, m.file_size, m.alt_text, m.title, m.caption, m.focal_x, m.focal_y, m.folder
             FROM media m
             WHERE ${PUBLIC_API_MEDIA_FILTER}
             ORDER BY m.id DESC LIMIT ? OFFSET ?`,
            [limit, offset]
          ),
        ]);
    return json(
      {
        ok: true,
        total: Number(countRow?.n || 0),
        limit,
        offset,
        count: items.length,
        data: items.map(({ focal_x, focal_y, folder, ...m }) => ({
          ...m,
          focal_point: { x: normalizeFocalCoord(focal_x, 50), y: normalizeFocalCoord(focal_y, 50) },
          folder: String(folder || ''),
          url: `${ctx.siteUrl}/media/${encodeMediaUrlPath(m.storage_key)}`,
        })),
      },
      200,
      authUser || hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS
    );
  }

  // Public Reads: Custom Content Types (Dynamic Collections)
  if (path === '/api/v1/collections' && request.method === 'GET') {
    const authRes = await resolveApiAuth(request, ctx);
    if (authRes.rateLimited) {
      return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
        'Retry-After': String(authRes.retryAfterSec),
      });
    }
    const authUser = authRes.user;
    const canSeePrivate = Boolean(authUser && ['admin', 'editor'].includes(authUser.role));
    const types = canSeePrivate
      ? await ctx.db.all('SELECT id, slug, name, singular_name, description, fields_json, public_archive FROM content_types ORDER BY id ASC')
      : await ctx.db.all('SELECT id, slug, name, singular_name, description, fields_json, public_archive FROM content_types WHERE public_archive = 1 ORDER BY id ASC');
    return json(
      {
        ok: true,
        data: types.map((ct) => ({
          id: ct.id,
          slug: ct.slug,
          name: ct.name,
          singular_name: ct.singular_name,
          description: ct.description,
          public_archive: ct.public_archive === 1,
          fields: parseFieldsJson(ct.fields_json),
        })),
      },
      200,
      authUser || hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS
    );
  }

  const colListMatch = path.match(/^\/api\/v1\/collections\/([a-z0-9-]+)$/);
  if (colListMatch && request.method === 'GET') {
    const authRes = await resolveApiAuth(request, ctx);
    if (authRes.rateLimited) {
      return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
        'Retry-After': String(authRes.retryAfterSec),
      });
    }
    const authUser = authRes.user;
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ?', [colListMatch[1]]);
    if (!ct) return json({ ok: false, error: 'Collection not found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
    const isAdminOrEditor = Boolean(authUser && ['admin', 'editor'].includes(authUser.role));
    if (ct.public_archive !== 1 && !isAdminOrEditor) {
      return json({ ok: false, error: 'Collection not found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
    }

    let effectiveLimit = limit;
    if (expandRel) {
      const expRl = checkRateLimit(`api-expand:${getClientIp(request, ctx)}`, { maxRequests: 60, windowMs: 60 * 1000 });
      if (!expRl.allowed) {
        return json({ ok: false, error: 'Too many expand requests. Please try again later.' }, 429, {
          'Retry-After': String(expRl.retryAfterSec),
        });
      }
      effectiveLimit = Math.min(limit, 50);
    }

    const [countRow, rows] = await Promise.all([
      ctx.db.first("SELECT COUNT(*) AS n FROM collection_items WHERE type_id = ? AND status = 'published'", [ct.id]),
      ctx.db.all(
        `SELECT id, slug, title, status, data_json, published_at, created_at, updated_at
         FROM collection_items WHERE type_id = ? AND status = 'published'
         ORDER BY id DESC LIMIT ? OFFSET ?`,
        [ct.id, effectiveLimit, offset]
      ),
    ]);
    const fields = parseFieldsJson(ct.fields_json);
    const parsedList = rows.map((r) => parseItemDataJson(r.data_json));
    const expandedList = expandRel
      ? await expandCollectionRelationsBatch(ctx, fields, parsedList, {
          includeDrafts: ct.public_archive !== 1 && isAdminOrEditor,
          allowUsers: isAdminOrEditor,
          lang,
        })
      : null;

    const items = rows.map((r, i) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      status: r.status,
      data: parsedList[i],
      ...(expandedList ? { expanded: expandedList[i] } : {}),
      published_at: r.published_at,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
    return json(
      {
        ok: true,
        collection: ct.slug,
        total: Number(countRow?.n || 0),
        limit: effectiveLimit,
        offset,
        count: items.length,
        data: items,
      },
      200,
      authUser || hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS
    );
  }

  const colItemGetMatch = path.match(/^\/api\/v1\/collections\/([a-z0-9-]+)\/([^/]+)$/);
  if (colItemGetMatch && request.method === 'GET') {
    const authRes = await resolveApiAuth(request, ctx);
    if (authRes.rateLimited) {
      return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
        'Retry-After': String(authRes.retryAfterSec),
      });
    }
    const authUser = authRes.user;
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ?', [colItemGetMatch[1]]);
    if (!ct) return json({ ok: false, error: 'Collection not found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
    const isAdminOrEditor = Boolean(authUser && ['admin', 'editor'].includes(authUser.role));
    const canSeeDraft = Boolean(authUser && ['admin', 'editor', 'author'].includes(authUser.role));
    if (ct.public_archive !== 1 && !isAdminOrEditor) {
      return json({ ok: false, error: 'Collection not found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
    }
    let key;
    try { key = decodeURIComponent(colItemGetMatch[2]); } catch { return json({ ok: false, error: 'Bad Request' }, 400); }
    const byId = /^\d+$/.test(key);
    let row = byId
      ? await ctx.db.first(
          `SELECT id, slug, title, status, data_json, author_id, published_at, created_at, updated_at
           FROM collection_items WHERE type_id = ? AND id = ?`,
          [ct.id, Number(key)]
        )
      : null;
    if (!row) {
      row = await ctx.db.first(
        `SELECT id, slug, title, status, data_json, author_id, published_at, created_at, updated_at
         FROM collection_items WHERE type_id = ? AND slug = ?`,
        [ct.id, key]
      );
    }
    if (!row) return json({ ok: false, error: 'Not Found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
    if (row.status !== 'published') {
      if (!canSeeDraft || (authUser.role === 'author' && row.author_id !== authUser.id)) {
        return json({ ok: false, error: 'Not Found' }, 404, authUser ? AUTH_SENSITIVE_HEADERS : VARY_AUTH_HEADERS);
      }
    }
    const parsedData = parseItemDataJson(row.data_json);
    const itemOut = {
      id: row.id,
      slug: row.slug,
      title: row.title,
      status: row.status,
      data: parsedData,
      published_at: row.published_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    if (expandRel) {
      const expRl = checkRateLimit(`api-expand:${getClientIp(request, ctx)}`, { maxRequests: 60, windowMs: 60 * 1000 });
      if (!expRl.allowed) {
        return json({ ok: false, error: 'Too many expand requests. Please try again later.' }, 429, {
          'Retry-After': String(expRl.retryAfterSec),
        });
      }
      const [expanded] = await expandCollectionRelationsBatch(ctx, parseFieldsJson(ct.fields_json), [parsedData], {
        includeDrafts: isAdminOrEditor,
        allowUsers: isAdminOrEditor,
        lang,
      });
      itemOut.expanded = expanded;
    }
    return json({ ok: true, collection: ct.slug, data: itemOut }, 200, authUser || hasAuthHeader ? AUTH_SENSITIVE_HEADERS : PUBLIC_CACHE_HEADERS);
  }

  // Known authenticated routes vs unknown 404
  const isKnownAuthRoute =
    path === '/api/v1/me' ||
    path === '/api/v1/schema' ||
    path === '/api/v1/analytics' ||
    path === '/api/v1/leads' ||
    path === '/api/v1/settings' ||
    (path === '/api/v1/posts' && request.method === 'POST') ||
    (/^\/api\/v1\/posts\/\d+$/.test(path) && (request.method === 'PATCH' || request.method === 'DELETE')) ||
    (path === '/api/v1/pages' && request.method === 'POST') ||
    (/^\/api\/v1\/pages\/\d+$/.test(path) && (request.method === 'PATCH' || request.method === 'DELETE')) ||
    (path === '/api/v1/categories' && request.method === 'POST') ||
    (path === '/api/v1/tags' && request.method === 'POST') ||
    (path === '/api/v1/media' && request.method === 'POST') ||
    (/^\/api\/v1\/collections\/[a-z0-9-]+$/.test(path) && request.method === 'POST') ||
    (/^\/api\/v1\/collections\/[a-z0-9-]+\/\d+$/.test(path) && (request.method === 'PATCH' || request.method === 'DELETE'));

  if (!isKnownAuthRoute) {
    return json({ ok: false, error: 'Unknown API v1 endpoint' }, 404);
  }

  // Authenticated Endpoints (Bearer vy_...)
  const authRes = await resolveApiAuth(request, ctx);
  if (authRes.rateLimited) {
    return json({ ok: false, error: 'Too many authentication failures. Please try again later.' }, 429, {
      'Retry-After': String(authRes.retryAfterSec),
    });
  }
  const user = authRes.user;
  if (!user) {
    return json({ ok: false, error: 'Invalid or missing Bearer token (expected Bearer vy_...)' }, 401);
  }

  if (path === '/api/v1/me' && request.method === 'GET') {
    return json({ ok: true, user }, 200, AUTH_SENSITIVE_HEADERS);
  }

  // Lot 7C: Git-versionable Schema Pull / Push
  if (path === '/api/v1/schema' && request.method === 'GET') {
    if (user.role !== 'admin' && user.role !== 'editor') return json({ ok: false, error: 'Forbidden' }, 403);
    const schema = await exportCollectionsSchema(ctx);
    return json({ ok: true, schema }, 200, AUTH_SENSITIVE_HEADERS);
  }

  if (path === '/api/v1/schema' && (request.method === 'PUT' || request.method === 'POST')) {
    if (user.role !== 'admin') return json({ ok: false, error: 'Admin role required to sync schemas' }, 403);
    const parsed = await readBoundedJson(request, 256 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error || 'Invalid JSON body' }, parsed.status || 400, AUTH_SENSITIVE_HEADERS);
    if (!isPlainObject(parsed.data) && !Array.isArray(parsed.data)) {
      return json({ ok: false, error: 'Invalid JSON schema payload' }, 400, AUTH_SENSITIVE_HEADERS);
    }
    const res = await importCollectionsSchema(ctx, parsed.data);
    if (!res.ok) return json({ ok: false, error: res.error }, 400, AUTH_SENSITIVE_HEADERS);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'schema.sync',
      resourceType: 'content_types',
      resourceId: 'bulk',
      details: { created: res.created, updated: res.updated, total: res.total },
    });
    return json(res, 200, AUTH_SENSITIVE_HEADERS);
  }

  // Lot 7D: Cookie-Free Analytics Summary API
  if (path === '/api/v1/analytics' && request.method === 'GET') {
    if (user.role !== 'admin' && user.role !== 'editor') return json({ ok: false, error: 'Forbidden' }, 403);
    const rawDays = Number(url.searchParams.get('days') || 30);
    const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(1, Math.trunc(rawDays))) : 30;
    const summary = await getAnalyticsSummary(ctx, days);
    return json({ ok: true, data: summary }, 200, AUTH_SENSITIVE_HEADERS);
  }

  if (!['admin', 'editor', 'author'].includes(user.role)) {
    return json({ ok: false, error: 'Insufficient role permissions' }, 403);
  }

  const enforceWriteQuota = () => {
    const wRl = checkRateLimit(`api-write:${user.id}`, { maxRequests: 120, windowMs: 5 * 60 * 1000 });
    if (!wRl.allowed) {
      return json({ ok: false, error: 'API write rate limit exceeded. Please try again later.' }, 429, {
        'Retry-After': String(wRl.retryAfterSec),
      });
    }
    return null;
  };

  // Posts CRUD
  if (path === '/api/v1/posts' && request.method === 'POST') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const parsed = await readBoundedJson(request, 2 * 1024 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const res = await createContentItem(ctx, user, 'post', parsed.data);
    const extra = res.retryAfterSec ? { 'Retry-After': String(res.retryAfterSec) } : {};
    return json(res.error ? { ok: false, error: res.error } : res, res.error ? (res.status || 400) : 201, {
      ...AUTH_SENSITIVE_HEADERS,
      ...extra,
    });
  }

  const postIdMatch = path.match(/^\/api\/v1\/posts\/(\d+)$/);
  if (postIdMatch && request.method === 'PATCH') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const contentId = Number(postIdMatch[1]);
    const parsed = await readBoundedJson(request, 2 * 1024 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const res = await updateContentItem(ctx, user, 'post', contentId, parsed.data);
    return json(res.error ? { ok: false, error: res.error } : res, res.error ? (res.status || 400) : 200, AUTH_SENSITIVE_HEADERS);
  }
  if (postIdMatch && request.method === 'DELETE') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const contentId = Number(postIdMatch[1]);
    const own = await ctx.db.first("SELECT id, author_id FROM content WHERE id = ? AND post_type = 'post'", [contentId]);
    if (!own) return json({ ok: false, error: 'Not Found' }, 404, AUTH_SENSITIVE_HEADERS);
    if (user.role === 'author' && own.author_id !== user.id) return json({ ok: false, error: 'Forbidden' }, 403);
    await ctx.db.run("DELETE FROM content WHERE id = ? AND post_type = 'post'", [contentId]);
    await dispatchWebhooks(ctx, 'content.deleted', { id: contentId, content_id: contentId, post_type: 'post', source: 'api-v1' });
    return json({ ok: true, deleted: contentId }, 200, AUTH_SENSITIVE_HEADERS);
  }

  // Pages CRUD
  if (path === '/api/v1/pages' && request.method === 'POST') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const parsed = await readBoundedJson(request, 2 * 1024 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const res = await createContentItem(ctx, user, 'page', parsed.data);
    const extra = res.retryAfterSec ? { 'Retry-After': String(res.retryAfterSec) } : {};
    return json(res.error ? { ok: false, error: res.error } : res, res.error ? (res.status || 400) : 201, {
      ...AUTH_SENSITIVE_HEADERS,
      ...extra,
    });
  }

  const pageIdMatch = path.match(/^\/api\/v1\/pages\/(\d+)$/);
  if (pageIdMatch && request.method === 'PATCH') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const contentId = Number(pageIdMatch[1]);
    const parsed = await readBoundedJson(request, 2 * 1024 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const res = await updateContentItem(ctx, user, 'page', contentId, parsed.data);
    return json(res.error ? { ok: false, error: res.error } : res, res.error ? (res.status || 400) : 200, AUTH_SENSITIVE_HEADERS);
  }
  if (pageIdMatch && request.method === 'DELETE') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const contentId = Number(pageIdMatch[1]);
    const own = await ctx.db.first("SELECT id, author_id FROM content WHERE id = ? AND post_type = 'page'", [contentId]);
    if (!own) return json({ ok: false, error: 'Not Found' }, 404, AUTH_SENSITIVE_HEADERS);
    if (user.role === 'author' && own.author_id !== user.id) return json({ ok: false, error: 'Forbidden' }, 403);
    await ctx.db.run("DELETE FROM content WHERE id = ? AND post_type = 'page'", [contentId]);
    await dispatchWebhooks(ctx, 'content.deleted', { id: contentId, content_id: contentId, post_type: 'page', source: 'api-v1' });
    return json({ ok: true, deleted: contentId }, 200, AUTH_SENSITIVE_HEADERS);
  }

  // Categories & Tags Create (admin & editor only)
  if ((path === '/api/v1/categories' || path === '/api/v1/tags') && request.method === 'POST') {
    if (!['admin', 'editor'].includes(user.role)) return json({ ok: false, error: 'Editor or admin role required' }, 403);
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const taxonomy = path === '/api/v1/tags' ? 'tag' : 'category';
    const parsed = await readBoundedJson(request, 64 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const body = parsed.data;
    if (!isPlainObject(body)) return json({ ok: false, error: 'JSON object body required' }, 400, AUTH_SENSITIVE_HEADERS);
    const name = coerceStr(body.name).trim().slice(0, 120);
    if (!name) return json({ ok: false, error: `${taxonomy === 'tag' ? 'Tag' : 'Category'} name required` }, 400, AUTH_SENSITIVE_HEADERS);
    let parentId = null;
    if (taxonomy === 'category' && body.parent_id !== undefined && body.parent_id !== null && body.parent_id !== '' && body.parent_id !== 0 && body.parent_id !== '0') {
      if (typeof body.parent_id === 'boolean') return json({ ok: false, error: 'Invalid parent_id' }, 400, AUTH_SENSITIVE_HEADERS);
      const pid = Number(body.parent_id);
      if (!Number.isInteger(pid) || pid <= 0) return json({ ok: false, error: 'Invalid parent_id' }, 400, AUTH_SENSITIVE_HEADERS);
      const pRow = await ctx.db.first("SELECT id FROM terms WHERE id = ? AND taxonomy = 'category'", [pid]);
      if (!pRow) return json({ ok: false, error: 'Parent category not found' }, 400, AUTH_SENSITIVE_HEADERS);
      parentId = pRow.id;
    }
    const desc = coerceStr(body.description).slice(0, 500);
    const ins = await ctx.db.run('INSERT INTO terms (taxonomy, parent_id) VALUES (?, ?)', [taxonomy, parentId]);
    const termId = ins.lastRowId;
    for (const l of LANGS) {
      await ctx.db.run(
        'INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)',
        [termId, l, `${slugify(name, l) || taxonomy}-${termId}`, name, desc]
      );
    }
    return json({ ok: true, id: termId }, 201, AUTH_SENSITIVE_HEADERS);
  }

  // Media Upload (multipart or JSON URL)
  if (path === '/api/v1/media' && request.method === 'POST') {
    if (!ctx.storage) return json({ ok: false, error: 'Storage adapter unavailable' }, 500, AUTH_SENSITIVE_HEADERS);
    const demo = isDemoMode(ctx);
    const mediaRl = checkRateLimit(
      `api-media:${user.id}`,
      demo ? { maxRequests: 5, windowMs: 10 * 60 * 1000 } : { maxRequests: 30, windowMs: 10 * 60 * 1000 }
    );
    if (!mediaRl.allowed) {
      return json({ ok: false, error: 'Media upload rate limit exceeded. Please try again later.' }, 429, {
        'Retry-After': String(mediaRl.retryAfterSec),
      });
    }

    const ct = request.headers.get('Content-Type') || '';
    let fileName = 'upload.bin';
    let mimeType = 'application/octet-stream';
    let bytes;
    let altText = '';
    let title = '';
    let focalX = 50;
    let focalY = 50;
    let folder = '';

    const MAX_DIRECT_BYTES = demo ? 5 * 1024 * 1024 : 25 * 1024 * 1024;
    if (ct.includes('multipart/form-data')) {
      if (demo) {
        const stats = await ctx.db.first('SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS bytes FROM media');
        if (Number(stats?.cnt || 0) >= 30 || Number(stats?.bytes || 0) >= 25 * 1024 * 1024) {
          return json({ ok: false, error: 'Demo Sandbox media storage quota reached.' }, 403);
        }
      }
      const contentLen = Number(request.headers.get('Content-Length') || 0);
      if (Number.isFinite(contentLen) && contentLen > MAX_DIRECT_BYTES + 65536) {
        return json({ ok: false, error: `File exceeds ${demo ? '5' : '25'} MB limit` }, 413, AUTH_SENSITIVE_HEADERS);
      }
      const pf = await safeFormData(request, MAX_DIRECT_BYTES + 65536);
      if (!pf.ok) return json({ ok: false, error: pf.error }, pf.status || 400, AUTH_SENSITIVE_HEADERS);
      const form = pf.form;
      const file = form.get('file');
      if (!file || typeof file === 'string') return json({ ok: false, error: 'Missing file field' }, 400, AUTH_SENSITIVE_HEADERS);
      if (typeof file.size === 'number' && file.size > MAX_DIRECT_BYTES) {
        return json({ ok: false, error: `File exceeds ${demo ? '5' : '25'} MB limit` }, 413, AUTH_SENSITIVE_HEADERS);
      }
      fileName = file.name || fileName;
      mimeType = file.type || mimeType;
      bytes = await file.arrayBuffer();
      if (bytes.byteLength > MAX_DIRECT_BYTES) {
        return json({ ok: false, error: `File exceeds ${demo ? '5' : '25'} MB limit` }, 413, AUTH_SENSITIVE_HEADERS);
      }
      altText = coerceStr(form.get('alt_text')).slice(0, 300);
      title = coerceStr(form.get('title')).slice(0, 200);
      focalX = normalizeFocalCoord(form.get('focal_x'), 50);
      focalY = normalizeFocalCoord(form.get('focal_y'), 50);
      folder = sanitizeMediaFolder(form.get('folder'));
    } else {
      if (demo) {
        return json({ ok: false, error: 'Importing media from remote URLs is disabled in Demo Sandbox mode.' }, 403);
      }
      const parsed = await readBoundedJson(request, 64 * 1024);
      if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
      const body = parsed.data;
      if (!isPlainObject(body)) return json({ ok: false, error: 'JSON object body required' }, 400, AUTH_SENSITIVE_HEADERS);
      const remoteUrl = coerceStr(body.url).trim();
      let fetched;
      try {
        fetched = await safeFetchExternal(remoteUrl, { maxBytes: 15 * 1024 * 1024, timeoutMs: 10000 });
      } catch {
        return json({ ok: false, error: 'Blocked or unreachable remote URL' }, 400, AUTH_SENSITIVE_HEADERS);
      }
      if (!fetched.response.ok) return json({ ok: false, error: 'Failed to fetch remote media' }, 400, AUTH_SENSITIVE_HEADERS);
      mimeType = fetched.response.headers.get('content-type')?.split(';')[0]?.trim() || mimeType;
      fileName = coerceStr(body.file_name) || new URL(fetched.finalUrl).pathname.split('/').pop() || 'remote-asset';
      bytes = fetched.bytes;
      altText = coerceStr(body.alt_text).slice(0, 300);
      title = coerceStr(body.title).slice(0, 200);
      focalX = normalizeFocalCoord(body.focal_x ?? body.focal_point?.x, 50);
      focalY = normalizeFocalCoord(body.focal_y ?? body.focal_point?.y, 50);
      folder = sanitizeMediaFolder(body.folder);
    }

    const sniff = sniffSafeMedia(bytes, mimeType, fileName);
    if (!sniff.ok) {
      return json({ ok: false, error: sniff.error || 'Unsupported or unsafe file type' }, 400, AUTH_SENSITIVE_HEADERS);
    }
    const baseStem = String(fileName || 'upload').slice(0, 100).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.meta\.json$/i, '').replace(/\.[a-zA-Z0-9]+$/, '') || 'upload';
    const safeInputName = `${baseStem}.${sniff.ext}`;
    mimeType = sniff.mime;

    const opt = await optimizeImageWithPlugoSpeed(ctx, { bytes, fileName: safeInputName, mimeType, focalX, focalY });
    bytes = opt.bytes;
    mimeType = opt.mimeType || sniff.mime;
    const finalExt = mimeType === 'image/webp' ? 'webp' : mimeType === 'image/avif' ? 'avif' : sniff.ext;
    const cleanName = `${baseStem}.${finalExt}`;
    const finalTitle = title || cleanName;
    const randHex = crypto.randomUUID().slice(0, 8);
    const storageKey = `${Date.now()}-${randHex}-${cleanName}`;
    await ctx.storage.put(storageKey, bytes, { contentType: mimeType });
    const mediaCat = classifyMediaCategory(mimeType);
    const ins = await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, uploaded_by, alt_text, title, focal_x, focal_y, folder)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [storageKey, cleanName, finalExt, mimeType, mediaCat, bytes.byteLength, user.id, altText, finalTitle, focalX, focalY, folder]
    );
    const mediaUrl = `${ctx.siteUrl}/media/${encodeMediaUrlPath(storageKey)}`;
    await dispatchWebhooks(ctx, 'media.uploaded', { id: ins.lastRowId, storage_key: storageKey, url: mediaUrl });
    return json(
      {
        ok: true,
        id: ins.lastRowId,
        storage_key: storageKey,
        url: mediaUrl,
        mime_type: mimeType,
        focal_point: { x: focalX, y: focalY },
        folder,
      },
      201,
      AUTH_SENSITIVE_HEADERS
    );
  }

  // Authenticated Custom Content Type (Collections) Write CRUD
  const colPostMatch = path.match(/^\/api\/v1\/collections\/([a-z0-9-]+)$/);
  if (colPostMatch && request.method === 'POST') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ?', [colPostMatch[1]]);
    if (!ct) return json({ ok: false, error: 'Collection not found' }, 404, AUTH_SENSITIVE_HEADERS);
    if (ct.public_archive !== 1 && !['admin', 'editor'].includes(user.role)) {
      return json({ ok: false, error: 'Collection not found' }, 404, AUTH_SENSITIVE_HEADERS);
    }
    const parsed = await readBoundedJson(request, 512 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const body = parsed.data;
    if (!isPlainObject(body)) return json({ ok: false, error: 'JSON object body required' }, 400, AUTH_SENSITIVE_HEADERS);
    if (body.data !== undefined && !isPlainObject(body.data)) {
      return json({ ok: false, error: 'data must be an object' }, 400, AUTH_SENSITIVE_HEADERS);
    }
    const title = coerceStr(body.title).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240);
    if (!title) return json({ ok: false, error: 'title is required' }, 400, AUTH_SENSITIVE_HEADERS);
    const status = ['published', 'draft', 'trash'].includes(body.status) ? body.status : 'draft';
    const fields = parseFieldsJson(ct.fields_json);
    const dataCheck = validateCollectionItemData(fields, body.data || {});
    if (!dataCheck.ok) return json({ ok: false, error: dataCheck.error }, 400, AUTH_SENSITIVE_HEADERS);
    const uniqueSlug = await resolveUniqueCollectionSlug(ctx, ct.id, coerceStr(body.slug) || title);
    const publishedAt = status === 'published' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;
    const ins = await ctx.db.run(
      `INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [ct.id, uniqueSlug, title, status, JSON.stringify(dataCheck.data), user.id, publishedAt]
    );
    await dispatchWebhooks(ctx, status === 'published' ? 'post.published' : 'post.updated', {
      id: ins.lastRowId,
      collection: ct.slug,
      post_type: ct.slug,
      slug: uniqueSlug,
      status,
    });
    return json({ ok: true, id: ins.lastRowId, collection: ct.slug, slug: uniqueSlug, status, data: dataCheck.data }, 201, AUTH_SENSITIVE_HEADERS);
  }

  const colMutMatch = path.match(/^\/api\/v1\/collections\/([a-z0-9-]+)\/(\d+)$/);
  if (colMutMatch && request.method === 'PATCH') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ?', [colMutMatch[1]]);
    if (!ct) return json({ ok: false, error: 'Collection not found' }, 404, AUTH_SENSITIVE_HEADERS);
    if (ct.public_archive !== 1 && !['admin', 'editor'].includes(user.role)) {
      return json({ ok: false, error: 'Collection not found' }, 404, AUTH_SENSITIVE_HEADERS);
    }
    const itemId = Number(colMutMatch[2]);
    const existing = await ctx.db.first('SELECT * FROM collection_items WHERE id = ? AND type_id = ?', [itemId, ct.id]);
    if (!existing) return json({ ok: false, error: 'Not Found' }, 404, AUTH_SENSITIVE_HEADERS);
    if (user.role === 'author' && existing.author_id !== user.id) return json({ ok: false, error: 'Forbidden' }, 403);
    const parsed = await readBoundedJson(request, 512 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const body = parsed.data;
    if (!isPlainObject(body)) return json({ ok: false, error: 'JSON object body required' }, 400, AUTH_SENSITIVE_HEADERS);
    if (body.data !== undefined && !isPlainObject(body.data)) {
      return json({ ok: false, error: 'data must be an object' }, 400, AUTH_SENSITIVE_HEADERS);
    }
    const title = body.title !== undefined
      ? coerceStr(body.title).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240)
      : existing.title;
    if (!title) return json({ ok: false, error: 'title cannot be empty' }, 400, AUTH_SENSITIVE_HEADERS);
    const status = body.status !== undefined
      ? (['published', 'draft', 'trash'].includes(body.status) ? body.status : null)
      : existing.status;
    if (!status) return json({ ok: false, error: 'Invalid status' }, 400, AUTH_SENSITIVE_HEADERS);
    const fields = parseFieldsJson(ct.fields_json);
    const existingData = parseItemDataJson(existing.data_json);
    const mergedRaw = body.data !== undefined ? { ...existingData, ...body.data } : existingData;
    const dataCheck = validateCollectionItemData(fields, mergedRaw);
    if (!dataCheck.ok) return json({ ok: false, error: dataCheck.error }, 400, AUTH_SENSITIVE_HEADERS);
    const uniqueSlug = body.slug !== undefined
      ? await resolveUniqueCollectionSlug(ctx, ct.id, coerceStr(body.slug) || title, itemId)
      : existing.slug;
    const publishedAt =
      status === 'published' && !existing.published_at
        ? new Date().toISOString().replace('T', ' ').slice(0, 19)
        : existing.published_at;
    await ctx.db.run(
      `UPDATE collection_items SET slug = ?, title = ?, status = ?, data_json = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?`,
      [uniqueSlug, title, status, JSON.stringify(dataCheck.data), publishedAt, itemId]
    );
    const transitionedToPublished = existing.status !== 'published' && status === 'published';
    await dispatchWebhooks(ctx, transitionedToPublished ? 'post.published' : 'post.updated', {
      id: itemId,
      collection: ct.slug,
      post_type: ct.slug,
      slug: uniqueSlug,
      status,
    });
    return json({ ok: true, id: itemId, collection: ct.slug, slug: uniqueSlug, status, data: dataCheck.data }, 200, AUTH_SENSITIVE_HEADERS);
  }

  if (colMutMatch && request.method === 'DELETE') {
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ?', [colMutMatch[1]]);
    if (!ct) return json({ ok: false, error: 'Collection not found' }, 404, AUTH_SENSITIVE_HEADERS);
    if (ct.public_archive !== 1 && !['admin', 'editor'].includes(user.role)) {
      return json({ ok: false, error: 'Collection not found' }, 404, AUTH_SENSITIVE_HEADERS);
    }
    const itemId = Number(colMutMatch[2]);
    const existing = await ctx.db.first('SELECT id, author_id, slug FROM collection_items WHERE id = ? AND type_id = ?', [itemId, ct.id]);
    if (!existing) return json({ ok: false, error: 'Not Found' }, 404, AUTH_SENSITIVE_HEADERS);
    if (user.role === 'author' && existing.author_id !== user.id) return json({ ok: false, error: 'Forbidden' }, 403);
    await ctx.db.run('DELETE FROM collection_items WHERE id = ?', [itemId]);
    await dispatchWebhooks(ctx, 'content.deleted', { id: itemId, collection: ct.slug, post_type: ct.slug, slug: existing.slug });
    return json({ ok: true, deleted_id: itemId }, 200, AUTH_SENSITIVE_HEADERS);
  }

  // Leads Read (admin & editor only)
  if (path === '/api/v1/leads' && request.method === 'GET') {
    if (!['admin', 'editor'].includes(user.role)) return json({ ok: false, error: 'Editor or admin role required' }, 403);
    const status = ['new', 'read', 'archived'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : null;
    const rawLeadsLimitParam = url.searchParams.get('limit');
    const rawLeadsLim = rawLeadsLimitParam !== null && rawLeadsLimitParam.trim() !== '' ? Number(rawLeadsLimitParam) : NaN;
    const leadsLimit = Number.isFinite(rawLeadsLim) ? Math.min(100, Math.max(1, Math.trunc(rawLeadsLim))) : 50;
    const leadsOffset = offset;
    const [countRow, rows] = status
      ? await Promise.all([
          ctx.db.first('SELECT COUNT(*) AS n FROM leads WHERE status = ?', [status]),
          ctx.db.all('SELECT id, form_name, name, email, subject, message, page_url, lang, status, created_at FROM leads WHERE status = ? ORDER BY id DESC LIMIT ? OFFSET ?', [status, leadsLimit, leadsOffset]),
        ])
      : await Promise.all([
          ctx.db.first('SELECT COUNT(*) AS n FROM leads'),
          ctx.db.all('SELECT id, form_name, name, email, subject, message, page_url, lang, status, created_at FROM leads ORDER BY id DESC LIMIT ? OFFSET ?', [leadsLimit, leadsOffset]),
        ]);
    return json(
      { ok: true, total: Number(countRow?.n || 0), limit: leadsLimit, offset: leadsOffset, count: rows.length, data: rows },
      200,
      AUTH_SENSITIVE_HEADERS
    );
  }

  // Settings Read & Update (admin only, never exposes or allows mutating admin_login_path or Google API credentials/cache)
  if (path === '/api/v1/settings' && request.method === 'GET') {
    if (user.role !== 'admin') return json({ ok: false, error: 'Admin role required' }, 403);
    const [siteConfig, seoGlobal] = await Promise.all([
      getSetting(ctx, 'site_config'),
      getSetting(ctx, 'seo_global'),
    ]);
    const safeSiteConfig = redactSensitiveSiteConfig(siteConfig);
    return json({ ok: true, data: { site_config: safeSiteConfig, seo_global: seoGlobal } }, 200, AUTH_SENSITIVE_HEADERS);
  }

  if (path === '/api/v1/settings' && request.method === 'PATCH') {
    if (user.role !== 'admin') return json({ ok: false, error: 'Admin role required' }, 403);
    if (isDemoMode(ctx)) {
      return json({ ok: false, error: 'Modifying site settings is disabled in Demo Sandbox mode.' }, 403);
    }
    const qErr = enforceWriteQuota();
    if (qErr) return qErr;
    const parsed = await readBoundedJson(request, 64 * 1024);
    if (!parsed.ok) return json({ ok: false, error: parsed.error }, parsed.status, AUTH_SENSITIVE_HEADERS);
    const body = parsed.data;
    if (!isPlainObject(body)) return json({ ok: false, error: 'JSON object body required' }, 400, AUTH_SENSITIVE_HEADERS);

    if (body.site_mode !== undefined) {
      if (typeof body.site_mode !== 'string' || !SITE_MODES.includes(body.site_mode.trim().toLowerCase())) {
        return json({ ok: false, error: `Invalid site_mode. Allowed: ${SITE_MODES.join(', ')}` }, 400, AUTH_SENSITIVE_HEADERS);
      }
    }
    if (body.url_mode !== undefined) {
      if (typeof body.url_mode !== 'string' || !URL_MODES.includes(body.url_mode.trim().toLowerCase())) {
        return json({ ok: false, error: `Invalid url_mode. Allowed: ${URL_MODES.join(', ')}` }, 400, AUTH_SENSITIVE_HEADERS);
      }
    }
    let nextFrontendUrl;
    if (body.frontend_url !== undefined) {
      if (typeof body.frontend_url !== 'string') {
        return json({ ok: false, error: 'frontend_url must be a string' }, 400, AUTH_SENSITIVE_HEADERS);
      }
      const fuCheck = normalizeFrontendUrl(body.frontend_url);
      if (!fuCheck.ok) return json({ ok: false, error: fuCheck.error }, 400, AUTH_SENSITIVE_HEADERS);
      nextFrontendUrl = fuCheck.value;
    }
    let nextPostUrlPattern;
    if (body.post_url_pattern !== undefined) {
      if (typeof body.post_url_pattern !== 'string') {
        return json({ ok: false, error: 'post_url_pattern must be a string' }, 400, AUTH_SENSITIVE_HEADERS);
      }
      const pCheck = normalizeUrlPattern(body.post_url_pattern);
      if (!pCheck.ok) return json({ ok: false, error: pCheck.error }, 400, AUTH_SENSITIVE_HEADERS);
      nextPostUrlPattern = pCheck.value;
    }
    let nextPageUrlPattern;
    if (body.page_url_pattern !== undefined) {
      if (typeof body.page_url_pattern !== 'string') {
        return json({ ok: false, error: 'page_url_pattern must be a string' }, 400, AUTH_SENSITIVE_HEADERS);
      }
      const pCheck = normalizeUrlPattern(body.page_url_pattern);
      if (!pCheck.ok) return json({ ok: false, error: pCheck.error }, 400, AUTH_SENSITIVE_HEADERS);
      nextPageUrlPattern = pCheck.value;
    }
    let nextLanguages;
    if (body.languages !== undefined) {
      if (!Array.isArray(body.languages)) {
        return json({ ok: false, error: 'languages must be an array' }, 400, AUTH_SENSITIVE_HEADERS);
      }
      const cleanLangs = [...new Set(body.languages.filter((l) => typeof l === 'string' && LANGS.includes(l)))];
      if (!cleanLangs.length) {
        return json({ ok: false, error: 'languages must contain at least one supported language' }, 400, AUTH_SENSITIVE_HEADERS);
      }
      nextLanguages = cleanLangs;
    }
    if (body.robots_txt !== undefined && typeof body.robots_txt !== 'string') {
      return json({ ok: false, error: 'robots_txt must be a string' }, 400, AUTH_SENSITIVE_HEADERS);
    }
    if (body.enable_internal_analytics !== undefined && typeof body.enable_internal_analytics !== 'boolean') {
      return json({ ok: false, error: 'enable_internal_analytics must be a boolean' }, 400, AUTH_SENSITIVE_HEADERS);
    }
    let nextAnalyticsPatch;
    if (body.analytics !== undefined) {
      if (!isPlainObject(body.analytics)) {
        return json({ ok: false, error: 'analytics must be an object' }, 400, AUTH_SENSITIVE_HEADERS);
      }
      nextAnalyticsPatch = {};
      for (const [key, rx, desc] of ANALYTICS_FIELD_RULES) {
        if (!Object.prototype.hasOwnProperty.call(body.analytics, key) || body.analytics[key] === undefined) continue;
        const raw = body.analytics[key];
        if (typeof raw !== 'string') {
          return json({ ok: false, error: `Invalid ${desc}: must be a string` }, 400, AUTH_SENSITIVE_HEADERS);
        }
        const val = raw.trim();
        if (val && ((key === 'plausible_domain' && val.length > 253) || !rx.test(val))) {
          return json({ ok: false, error: `Invalid ${desc}` }, 400, AUTH_SENSITIVE_HEADERS);
        }
        nextAnalyticsPatch[key] = val;
      }
      if (
        Object.prototype.hasOwnProperty.call(body.analytics, 'consent_mode_v2') &&
        body.analytics.consent_mode_v2 !== undefined
      ) {
        if (typeof body.analytics.consent_mode_v2 !== 'boolean') {
          return json({ ok: false, error: 'analytics.consent_mode_v2 must be a boolean' }, 400, AUTH_SENSITIVE_HEADERS);
        }
        nextAnalyticsPatch.consent_mode_v2 = body.analytics.consent_mode_v2;
      }
    }

    const current = await getSetting(ctx, 'site_config');
    const updated = {
      ...current,
      ...(body.site_name !== undefined ? { site_name: coerceStr(body.site_name).trim().slice(0, 120) } : {}),
      ...(body.tagline !== undefined ? { tagline: coerceStr(body.tagline).trim().slice(0, 240) } : {}),
      ...(body.site_mode !== undefined ? { site_mode: normalizeSiteMode(body.site_mode, current.site_mode || 'fullstack') } : {}),
      ...(body.url_mode !== undefined ? { url_mode: normalizeUrlMode(body.url_mode, current.url_mode || 'prefixed') } : {}),
      ...(nextFrontendUrl !== undefined ? { frontend_url: nextFrontendUrl } : {}),
      ...(nextPostUrlPattern !== undefined ? { post_url_pattern: nextPostUrlPattern } : {}),
      ...(nextPageUrlPattern !== undefined ? { page_url_pattern: nextPageUrlPattern } : {}),
      ...(nextLanguages !== undefined ? { languages: nextLanguages } : {}),
      ...(LANGS.includes(body.admin_lang) ? { admin_lang: body.admin_lang } : {}),
      ...(LANGS.includes(body.primary_author_lang) ? { primary_author_lang: body.primary_author_lang } : {}),
      ...(LANGS.includes(body.default_lang) ? { default_lang: body.default_lang } : {}),
      ...(body.timezone !== undefined ? { timezone: coerceStr(body.timezone).trim().slice(0, 64) } : {}),
      ...(body.enable_internal_analytics !== undefined
        ? { enable_internal_analytics: body.enable_internal_analytics }
        : {}),
      ...(nextAnalyticsPatch !== undefined
        ? {
            analytics: {
              ...(isPlainObject(current?.analytics) ? current.analytics : {}),
              ...nextAnalyticsPatch,
            },
          }
        : {}),
      // Preserve admin_login_path strictly (never allow mutation via API v1)
      admin_login_path: current?.admin_login_path || '/admin/login',
    };
    await setSetting(ctx, 'site_config', updated);
    if (body.allow_indexing !== undefined || body.robots_txt !== undefined) {
      const curSeo = await getSetting(ctx, 'seo_global');
      await setSetting(ctx, 'seo_global', {
        ...curSeo,
        ...(body.allow_indexing !== undefined ? { allow_indexing: Boolean(body.allow_indexing) } : {}),
        ...(body.robots_txt !== undefined
          ? { robots_txt: body.robots_txt.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, 16384) }
          : {}),
      });
    }
    const safeUpdated = redactSensitiveSiteConfig(updated);
    return json({ ok: true, data: safeUpdated }, 200, AUTH_SENSITIVE_HEADERS);
  }

  return json({ ok: false, error: 'Unknown API v1 endpoint' }, 404);
}
