/**
 * Dynamic Site & Homepage Configuration (backed by D1/SQLite `settings` table)
 */

export const SOCIAL_SHARE_NETWORKS = [
  { id: 'x', label: 'Twitter / X' },
  { id: 'facebook', label: 'Facebook' },
  { id: 'linkedin', label: 'LinkedIn' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'pinterest', label: 'Pinterest' },
  { id: 'reddit', label: 'Reddit' },
  { id: 'threads', label: 'Threads' },
  { id: 'bluesky', label: 'Bluesky' },
  { id: 'hackernews', label: 'Hacker News' },
  { id: 'email', label: 'Email' },
  { id: 'copy', label: 'Copy link' },
];

export const DEFAULT_SOCIAL_SHARE_NETWORKS = ['x', 'linkedin', 'facebook', 'whatsapp', 'copy'];
export const SOCIAL_SHARE_NETWORK_IDS = SOCIAL_SHARE_NETWORKS.map((n) => n.id);
export const SUPPORTED_LANGS = ['en', 'ar', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];
export const SITE_MODES = ['fullstack', 'static_host', 'headless'];
export const URL_MODES = ['prefixed', 'root'];

export function normalizeSiteMode(raw, fallback = 'fullstack') {
  const clean = String(raw ?? '').trim().toLowerCase();
  return SITE_MODES.includes(clean) ? clean : fallback;
}

export function normalizeUrlMode(raw, fallback = 'prefixed') {
  const clean = String(raw ?? '').trim().toLowerCase();
  return URL_MODES.includes(clean) ? clean : fallback;
}

export function isRootUrlMode(siteConfig = {}) {
  if (normalizeUrlMode(siteConfig?.url_mode, 'prefixed') !== 'root') return false;
  const active = Array.isArray(siteConfig?.languages)
    ? siteConfig.languages.filter((l) => SUPPORTED_LANGS.includes(l))
    : [];
  return active.length <= 1;
}

export function buildPublicPath(siteConfig = {}, lang = 'en', subPath = '') {
  const cleanSub = String(subPath || '').replace(/^\/+/, '');
  if (isRootUrlMode(siteConfig)) {
    return cleanSub ? `/${cleanSub}` : '/';
  }
  const safeLang = SUPPORTED_LANGS.includes(lang)
    ? lang
    : SUPPORTED_LANGS.includes(siteConfig?.default_lang)
    ? siteConfig.default_lang
    : 'en';
  return cleanSub ? `/${safeLang}/${cleanSub}` : `/${safeLang}/`;
}

export function normalizeFrontendUrl(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return { ok: true, value: '' };
  if (str.length > 500 || /[\s'"`\\<>^\u0000-\u001f\u007f]/.test(str)) {
    return { ok: false, error: 'Frontend Site URL must be a valid http(s):// URL without spaces or special characters.' };
  }
  try {
    const u = new URL(str);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || !u.hostname) {
      return { ok: false, error: 'Frontend Site URL must use http:// or https:// without embedded credentials.' };
    }
    const clean =
      u.pathname === '/' && !u.search && !u.hash
        ? u.origin
        : u.toString().replace(/\/+$/, '');
    return { ok: true, value: clean };
  } catch {
    return { ok: false, error: 'Frontend Site URL must be a valid http(s):// URL.' };
  }
}

export function normalizeUrlPattern(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return { ok: true, value: '' };
  if (str.length > 160 || /[\s'"`\\<>^\u0000-\u001f\u007f?#]/.test(str)) {
    return { ok: false, error: 'URL pattern must be a clean path like /blog/{category}/{slug}/ without spaces or query strings.' };
  }
  if (!str.startsWith('/') || str.startsWith('//') || str.includes('..')) {
    return { ok: false, error: 'URL pattern must start with / and must not contain .. or //.' };
  }
  if (!/^\/[a-zA-Z0-9/_\-{}]+$/.test(str)) {
    return { ok: false, error: 'URL pattern contains unsupported characters.' };
  }
  return { ok: true, value: str };
}

const RESERVED_ADMIN_LOGIN_PREFIXES = [
  '/api',
  '/mcp',
  '/media',
  '/assets',
  '/_vyplo',
  '/wp-json',
  '/wp-content',
  '/wp-admin',
  '/embed.js',
  '/robots.txt',
  '/sitemap',
  '/rss',
  '/llms',
  '/preview',
  '/health',
  '/demo',
  '/forms',
  '/feed',
  '/vyplo-connect.md',
  ...SUPPORTED_LANGS.map((l) => `/${l}`),
];

export function normalizeAdminLoginPath(raw) {
  const str = String(raw ?? '').trim();
  if (!str || !str.startsWith('/')) {
    return { ok: false, error: 'Admin login path must start with /.' };
  }
  const stripped = str.length > 1 ? str.replace(/\/+$/, '') : str;
  const lower = stripped.toLowerCase();
  if (!lower || lower === '/' || lower.length > 80 || lower.includes('..') || lower.includes('//')) {
    return { ok: false, error: 'Admin login path must be a clean /path (max 80 chars, no .. or //).' };
  }
  if (!/^\/[a-z0-9/_-]+$/.test(lower)) {
    return { ok: false, error: 'Admin login path may only contain lowercase letters, digits, /, _, and -.' };
  }
  if (lower === '/admin/login') {
    return { ok: true, value: '/admin/login' };
  }
  if (
    lower === '/admin' ||
    lower.startsWith('/admin/') ||
    RESERVED_ADMIN_LOGIN_PREFIXES.some(
      (p) =>
        lower === p ||
        lower.startsWith(`${p}/`) ||
        ((p === '/sitemap' || p === '/llms' || p === '/rss') && lower.startsWith(`${p}-`))
    )
  ) {
    return { ok: false, error: 'Admin login path cannot collide with reserved system or language routes.' };
  }
  return { ok: true, value: lower };
}

export function resolveEntryPublicUrl(
  siteConfig = {},
  { postType = 'post', lang = 'en', slug = '', categorySlug = '', staticPublicUrl = '' } = {}
) {
  const mode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  const fuCheck = normalizeFrontendUrl(siteConfig?.frontend_url || '');
  const safeFrontendUrl = fuCheck.ok ? fuCheck.value : '';
  const safeLang = SUPPORTED_LANGS.includes(lang)
    ? lang
    : SUPPORTED_LANGS.includes(siteConfig?.default_lang)
    ? siteConfig.default_lang
    : 'en';

  if (staticPublicUrl) {
    const href = mode === 'headless' && safeFrontendUrl ? `${safeFrontendUrl}${staticPublicUrl}` : staticPublicUrl;
    return { href, displayPath: staticPublicUrl };
  }

  const cleanSlug = String(slug || '').trim();
  if (!cleanSlug) return { href: '', displayPath: '' };

  const rawPattern = postType === 'page' ? siteConfig?.page_url_pattern : siteConfig?.post_url_pattern;
  const patCheck = normalizeUrlPattern(rawPattern || '');
  let relPath = '';
  if (patCheck.ok && patCheck.value) {
    const cleanCat = String(categorySlug || '').trim();
    relPath = patCheck.value
      .replace(/\{lang\}/g, encodeURIComponent(safeLang))
      .replace(/\{slug\}/g, encodeURIComponent(cleanSlug))
      .replace(/\{category\}/g, cleanCat ? encodeURIComponent(cleanCat) : '')
      .replace(/\/{2,}/g, '/');
    if (!relPath.startsWith('/')) relPath = `/${relPath}`;
  } else {
    relPath = buildPublicPath(siteConfig, safeLang, encodeURIComponent(cleanSlug));
  }

  if (mode === 'headless') {
    if (safeFrontendUrl) {
      return { href: `${safeFrontendUrl}${relPath}`, displayPath: relPath };
    }
    return { href: '', displayPath: relPath };
  }
  return { href: relPath, displayPath: relPath };
}

/**
 * Single source of truth for resolving an entry's live preview target across all 3 site modes
 * (`fullstack`, `static_host`, `headless`) without ever leaking the fallback Vyplo theme on
 * external or static-hosted sites.
 */
export function resolveEntryPreviewTarget(
  siteConfig = {},
  {
    contentId = 0,
    postType = 'post',
    status = 'draft',
    lang = 'en',
    slug = '',
    categorySlug = '',
    staticPublicUrl = '',
    hasStaticBlog = false,
  } = {}
) {
  const mode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  const safeLang = SUPPORTED_LANGS.includes(lang)
    ? lang
    : SUPPORTED_LANGS.includes(siteConfig?.default_lang)
    ? siteConfig.default_lang
    : 'en';
  const pub = resolveEntryPublicUrl(siteConfig, {
    postType,
    lang: safeLang,
    slug,
    categorySlug,
    staticPublicUrl,
  });
  const nativePreviewHref = contentId ? `/preview/${Number(contentId)}?lang=${encodeURIComponent(safeLang)}` : '';

  if (staticPublicUrl) {
    return {
      mode,
      href: pub.href || staticPublicUrl,
      displayPath: pub.displayPath || staticPublicUrl,
      usesNativeTheme: false,
      externalSiteNotice: false,
    };
  }

  if (mode === 'static_host') {
    const rawPattern = postType === 'page' ? siteConfig?.page_url_pattern : siteConfig?.post_url_pattern;
    const patOk = Boolean(normalizeUrlPattern(rawPattern || '').value);
    if ((postType === 'post' && (hasStaticBlog || patOk) && pub.href) || (postType === 'page' && patOk && pub.href)) {
      return {
        mode,
        href: pub.href,
        displayPath: pub.displayPath,
        usesNativeTheme: false,
        externalSiteNotice: false,
      };
    }
    return {
      mode,
      href: '',
      displayPath: pub.displayPath,
      usesNativeTheme: false,
      externalSiteNotice: true,
    };
  }

  if (mode === 'headless') {
    if (pub.href) {
      return {
        mode,
        href: pub.href,
        displayPath: pub.displayPath,
        usesNativeTheme: false,
        externalSiteNotice: false,
      };
    }
    return {
      mode,
      href: '',
      displayPath: pub.displayPath,
      usesNativeTheme: false,
      externalSiteNotice: true,
    };
  }

  // fullstack mode: published entries link directly to their public URL; drafts use Vyplo's native /preview/:id
  if (status === 'published' && pub.href) {
    return {
      mode: 'fullstack',
      href: pub.href,
      displayPath: pub.displayPath,
      usesNativeTheme: true,
      externalSiteNotice: false,
    };
  }
  return {
    mode: 'fullstack',
    href: nativePreviewHref,
    displayPath: pub.displayPath || nativePreviewHref,
    usesNativeTheme: true,
    externalSiteNotice: false,
  };
}

const DEC_OCTET_RE = /^(?:0|[1-9]\d{0,2})$/;
const STRICT_LOCAL_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+local$/;

function isPrivateLanHostname(hostname) {
  const raw = String(hostname || '').trim();
  if (!raw || raw.startsWith('[')) return false;
  let canonical;
  try {
    canonical = new URL(`http://${raw}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!canonical || canonical.startsWith('[')) return false;
  if (canonical.endsWith('.local')) {
    return canonical.length <= 253 && STRICT_LOCAL_HOST_RE.test(canonical);
  }
  const rawLower = raw.toLowerCase();
  const rawMatch = rawLower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!rawMatch || !rawMatch.slice(1).every((o) => DEC_OCTET_RE.test(o))) {
    return false;
  }
  const m = canonical.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m || canonical !== rawLower || !m.slice(1).every((o) => DEC_OCTET_RE.test(o))) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function adaptFrontendUrlForRequestOrigin(frontendUrl, requestOrigin) {
  const rawFu = String(frontendUrl || '').trim();
  const rawOrigin = String(requestOrigin || '').trim();
  if (!rawFu || !rawOrigin) return rawFu;
  const authMatch = rawOrigin.match(/^https?:\/\/([^/?#]+)/i);
  const authHost = authMatch ? authMatch[1].replace(/:\d+$/, '') : '';
  if (!authHost || !isPrivateLanHostname(authHost)) return rawFu;
  try {
    const fu = new URL(rawFu);
    const req = new URL(rawOrigin);
    const fuHost = fu.hostname.toLowerCase();
    const reqHost = req.hostname.toLowerCase();
    if ((fuHost === 'localhost' || fuHost === '127.0.0.1') && isPrivateLanHostname(reqHost)) {
      fu.hostname = reqHost;
      return fu.toString().replace(/\/+$/, '');
    }
  } catch {}
  return rawFu;
}

export function adaptSiteConfigForRequestOrigin(siteConfig, requestOrigin) {
  if (!siteConfig || !siteConfig.frontend_url) return siteConfig;
  const adapted = adaptFrontendUrlForRequestOrigin(siteConfig.frontend_url, requestOrigin);
  if (adapted === siteConfig.frontend_url) return siteConfig;
  return { ...siteConfig, frontend_url: adapted };
}

export function resolveLiveSiteLink(siteConfig = {}) {
  const mode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  const primaryLang = SUPPORTED_LANGS.includes(siteConfig?.default_lang)
    ? siteConfig.default_lang
    : SUPPORTED_LANGS.includes(siteConfig?.primary_author_lang)
    ? siteConfig.primary_author_lang
    : 'en';
  const fuCheck = normalizeFrontendUrl(siteConfig?.frontend_url || '');
  const safeFrontendUrl = fuCheck.ok ? fuCheck.value : '';

  if (mode === 'static_host') {
    return { mode, href: safeFrontendUrl || '/', external: true, configured: true };
  }
  if (mode === 'headless') {
    if (safeFrontendUrl) {
      return { mode, href: safeFrontendUrl, external: true, configured: true };
    }
    return { mode, href: '/admin/settings?tab=general#frontend-url', external: false, configured: false };
  }
  return { mode: 'fullstack', href: buildPublicPath(siteConfig, primaryLang, ''), external: true, configured: true };
}

const STOCK_SITE_CONFIG_SEED_JSON =
  '{"site_name":"Vyplo","tagline":"The Zero-Dependency Edge & AI-Native CMS","default_lang":"en","admin_lang":"en","primary_author_lang":"en","languages":["en","fr","ar","es","pt","zh","ja","de"],"active_theme":"default","translation_provider":"workers-ai","admin_login_path":"/admin/login","posts_per_page":12,"timezone":"UTC+0"}';

function resolveEnvDefaultLang(ctx) {
  const raw = String(ctx?.env?.DEFAULT_LANG || '').trim().toLowerCase();
  return SUPPORTED_LANGS.includes(raw) ? raw : null;
}

function resolveEnvSiteMode(ctx) {
  const explicit = normalizeSiteMode(ctx?.env?.VYPLO_SITE_MODE, '');
  if (explicit) return explicit;
  if (String(ctx?.env?.VYPLO_STATIC_DIR || '').trim()) return 'static_host';
  return null;
}

function resolveEnvFrontendUrl(ctx) {
  const check = normalizeFrontendUrl(ctx?.env?.VYPLO_FRONTEND_URL || '');
  return check.ok ? check.value : '';
}

function resolveEnvUrlPattern(ctx, envKey) {
  const check = normalizeUrlPattern(ctx?.env?.[envKey] || '');
  return check.ok ? check.value : '';
}

function resolveEnvAdminLoginPath(ctx) {
  const raw = String(ctx?.env?.ADMIN_PATH || ctx?.env?.VYPLO_ADMIN_LOGIN_PATH || '').trim();
  if (!raw) return '';
  const check = normalizeAdminLoginPath(raw);
  return check.ok ? check.value : '';
}

const DEFAULTS = {
  site_config: {
    site_name: 'Vyplo',
    tagline: 'The Zero-Dependency Edge & AI-Native CMS',
    site_mode: 'fullstack',
    url_mode: 'prefixed',
    frontend_url: '',
    post_url_pattern: '',
    page_url_pattern: '',
    default_lang: 'en',
    admin_lang: 'en',
    primary_author_lang: 'en',
    languages: ['en'],
    active_theme: 'default',
    translation_provider: 'workers-ai',
    posts_per_page: 12,
    timezone: 'UTC+0',
    admin_login_path: '/admin/login',
    social_share_networks: DEFAULT_SOCIAL_SHARE_NETWORKS,
  },
  seo_global: {
    allow_indexing: false,
    default_og_image: '',
    robots_txt: 'User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml',
  },
  homepage_config: {
    sections: [
      { id: 'hero', type: 'hero', enabled: true },
      { id: 'featured', type: 'featured_entries', enabled: true },
    ],
  },
  customizer_published: {
    colors: {
      bg: '#f8fafc',
      surface: '#ffffff',
      text: '#09090b',
      accent: '#10b981',
      gold: '#059669',
    },
    texts: {},
    icons: {},
  },
};

export async function getSetting(ctx, key) {
  const row = await ctx.db.first('SELECT value_json FROM settings WHERE key = ?', [key]);
  const envDefaultLang = key === 'site_config' ? resolveEnvDefaultLang(ctx) : null;
  const envSiteMode = key === 'site_config' ? resolveEnvSiteMode(ctx) : null;
  const envFrontendUrl = key === 'site_config' ? resolveEnvFrontendUrl(ctx) : '';
  const envPostPattern = key === 'site_config' ? resolveEnvUrlPattern(ctx, 'VYPLO_POST_URL_PATTERN') : '';
  const envPagePattern = key === 'site_config' ? resolveEnvUrlPattern(ctx, 'VYPLO_PAGE_URL_PATTERN') : '';
  const envAdminLoginPath = key === 'site_config' ? resolveEnvAdminLoginPath(ctx) : '';
  let fallback = DEFAULTS[key] ?? null;
  if (key === 'site_config' && fallback) {
    fallback = {
      ...fallback,
      ...(envDefaultLang
        ? { default_lang: envDefaultLang, primary_author_lang: envDefaultLang, languages: [envDefaultLang] }
        : {}),
      ...(envSiteMode ? { site_mode: envSiteMode } : {}),
      ...(envFrontendUrl ? { frontend_url: envFrontendUrl } : {}),
      ...(envPostPattern ? { post_url_pattern: envPostPattern } : {}),
      ...(envPagePattern ? { page_url_pattern: envPagePattern } : {}),
      ...(envAdminLoginPath ? { admin_login_path: envAdminLoginPath } : {}),
    };
  }
  if (!row) return fallback;
  try {
    const parsed = JSON.parse(row.value_json);
    if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
      const merged = { ...fallback, ...parsed };
      if (key === 'site_config') {
        const isStockSeed = String(row.value_json || '').trim() === STOCK_SITE_CONFIG_SEED_JSON;
        if (envDefaultLang && isStockSeed) {
          merged.default_lang = envDefaultLang;
          merged.primary_author_lang = envDefaultLang;
          if (!Array.isArray(merged.languages) || !merged.languages.includes(envDefaultLang)) {
            merged.languages = [envDefaultLang, ...(Array.isArray(merged.languages) ? merged.languages : [])];
          }
        }
        merged.site_mode = normalizeSiteMode(merged.site_mode, envSiteMode || 'fullstack');
        const fuCheck = normalizeFrontendUrl(merged.frontend_url || '');
        merged.frontend_url = fuCheck.ok ? fuCheck.value : '';
        if (!merged.post_url_pattern && envPostPattern) merged.post_url_pattern = envPostPattern;
        if (!merged.page_url_pattern && envPagePattern) merged.page_url_pattern = envPagePattern;
        const postPatCheck = normalizeUrlPattern(merged.post_url_pattern || '');
        merged.post_url_pattern = postPatCheck.ok ? postPatCheck.value : '';
        const pagePatCheck = normalizeUrlPattern(merged.page_url_pattern || '');
        merged.page_url_pattern = pagePatCheck.ok ? pagePatCheck.value : '';
        const dbLoginCheck = normalizeAdminLoginPath(merged.admin_login_path || '/admin/login');
        merged.admin_login_path = envAdminLoginPath || (dbLoginCheck.ok ? dbLoginCheck.value : '/admin/login');
      }
      return merged;
    }
    return parsed;
  } catch {
    return fallback;
  }
}

export async function setSetting(ctx, key, value) {
  const json = JSON.stringify(value);
  await ctx.db.run(
    `INSERT INTO settings (key, value_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`,
    [key, json]
  );
}

export async function getAllSiteSettings(ctx) {
  const [siteConfig, seoGlobal, homepageConfig, customizerPublished] = await Promise.all([
    getSetting(ctx, 'site_config'),
    getSetting(ctx, 'seo_global'),
    getSetting(ctx, 'homepage_config'),
    getSetting(ctx, 'customizer_published'),
  ]);
  return { siteConfig, seoGlobal, homepageConfig, customizerPublished };
}
