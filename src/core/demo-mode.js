/**
 * Vyplo DEMO_MODE Sandbox Engine (Lot 8D)
 * 100% Portable Vanilla ES Modules: zero node:* imports, zero Cloudflare bindings.
 * Works identically on Cloudflare Workers (D1 + R2 + Cron) and Node.js 22+ (node:sqlite + local disk).
 */

import { hashPassword } from './auth.js';
import { runPortableStarterSeed } from './starter-seed.js';
import { setSetting } from './site-config.js';
import { escapeHtml } from './security.js';

export const DEMO_CREDENTIALS = Object.freeze({
  username: 'demo',
  email: 'demo@vyplo.dev',
  displayName: 'Vyplo Demo Admin',
});

const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DEMO_BLOCKED_SETTINGS_TABS = new Set(['security', 'general', 'analytics']);
const DEMO_BLOCKED_MCP_TOOLS = new Set(['vyplo_update_settings', 'vyplo_upload_media_url']);

const DEMO_DEFAULT_SITE_CONFIG = Object.freeze({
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
  languages: ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'],
  active_theme: 'default',
  translation_provider: 'workers-ai',
  posts_per_page: 12,
  timezone: 'UTC+0',
  admin_login_path: '/admin/login',
  social_share_networks: ['x', 'linkedin', 'facebook', 'whatsapp', 'copy'],
});

const DEMO_DEFAULT_SEO_GLOBAL = Object.freeze({
  allow_indexing: false,
  default_og_image: '',
  robots_txt: 'User-agent: *\nAllow: /\nSitemap: https://vyplo.dev/sitemap.xml',
});

const DEMO_DEFAULT_HOMEPAGE_CONFIG = Object.freeze({
  sections: [
    { id: 'hero', type: 'hero', enabled: true },
    { id: 'featured', type: 'featured_entries', enabled: true },
  ],
});

const DEMO_DEFAULT_CUSTOMIZER = Object.freeze({
  colors: {
    bg: '#f8fafc',
    surface: '#ffffff',
    text: '#09090b',
    accent: '#10b981',
    gold: '#059669',
  },
  texts: {},
  icons: {},
});

const BLOCKED_RULES = [
  {
    match: (p) => p === '/api/admin/users' || p.startsWith('/api/admin/users/'),
    reason: 'User management (creating, editing, toggling, or deleting accounts) is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/profile/password' || p.startsWith('/api/admin/profile/password/'),
    reason: 'Changing passwords is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/profile/totp' || p.startsWith('/api/admin/profile/totp/'),
    reason: 'Two-factor authentication (TOTP) changes are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/profile/passkeys' || p.startsWith('/api/admin/profile/passkeys/'),
    reason: 'Passkey (WebAuthn) management is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/profile/sessions' || p.startsWith('/api/admin/profile/sessions/'),
    reason: 'Session revocation is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/tokens' || p.startsWith('/api/admin/tokens/'),
    reason: 'API token creation and revocation are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/ai' || p.startsWith('/api/admin/ai/') || p === '/api/admin/translate' || p.startsWith('/api/admin/translate/'),
    reason: 'Outbound AI and translation connector actions are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/email' || p.startsWith('/api/admin/email/'),
    reason: 'Outbound email / SMTP configuration and test sends are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/connectors' || p.startsWith('/api/admin/connectors/'),
    reason: 'External connector configuration and outbound network tests are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/webhooks' || p.startsWith('/api/admin/webhooks/'),
    reason: 'Outbound webhook management is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) =>
      p === '/api/admin/plugo-speed' ||
      p.startsWith('/api/admin/plugo-speed/') ||
      p.startsWith('/api/admin/plugo-speed') ||
      p === '/api/admin/plugospeed' ||
      p.startsWith('/api/admin/plugospeed/') ||
      p.startsWith('/api/admin/plugospeed'),
    reason: 'PlugoSpeed external CDN connector changes are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/seo/indexnow' || p.startsWith('/api/admin/seo/indexnow/'),
    reason: 'Outbound IndexNow search engine pings are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/forms/turnstile' || p.startsWith('/api/admin/forms/turnstile/'),
    reason: 'Cloudflare Turnstile anti-spam configuration is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/leads/reply' || p.startsWith('/api/admin/leads/reply/'),
    reason: 'Outbound email replies from Leads Inbox are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/admin/media/import-url' || p.startsWith('/api/admin/media/import-url/'),
    reason: 'Importing media from remote URLs is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p !== '/api/admin/import/verify' && (p === '/api/admin/import' || p.startsWith('/api/admin/import')),
    reason: 'Full database restore and bulk import actions are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) =>
      p === '/api/admin/settings/security' ||
      p.startsWith('/api/admin/settings/security/') ||
      p === '/api/admin/settings/login-path' ||
      p.startsWith('/api/admin/settings/login-path/'),
    reason: 'Changing security settings or the custom admin login path is disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/v1/settings' || p.startsWith('/api/v1/settings/') || p === '/wp-json/wp/v2/settings' || p.startsWith('/wp-json/wp/v2/settings/'),
    reason: 'Settings mutations via API are disabled in Demo Sandbox mode.',
  },
  {
    match: (p) => p === '/api/v1/media' || p.startsWith('/api/v1/media/') || p === '/wp-json/wp/v2/media' || p.startsWith('/wp-json/wp/v2/media/'),
    reason: 'Remote media imports and API media uploads are disabled in Demo Sandbox mode.',
  },
];

const BANNER_COPY = {
  en: {
    badge: 'DEMO SANDBOX',
    text: 'Live Sandbox Demo: resets every 6 hours · Destructive security actions disabled',
  },
  fr: {
    badge: 'BAC À SABLE',
    text: 'Démo Sandbox en direct : réinitialisée toutes les 6 heures · Actions de sécurité destructives désactivées',
  },
  ar: {
    badge: 'بيئة تجريبية',
    text: 'عرض تجريبي مباشر: يُعاد ضبطه كل 6 ساعات · تم تعطيل إجراءات الأمان الحساسة',
  },
  es: {
    badge: 'DEMO SANDBOX',
    text: 'Demo Sandbox en vivo: se reinicia cada 6 horas · Acciones de seguridad destructivas desactivadas',
  },
  pt: {
    badge: 'DEMO SANDBOX',
    text: 'Demo Sandbox ao vivo: reinicia a cada 6 horas · Ações de segurança destrutivas desativadas',
  },
  zh: {
    badge: '演示沙盒',
    text: '实时沙盒演示：每 6 小时自动重置 · 已禁用高危安全操作',
  },
  ja: {
    badge: 'デモ環境',
    text: 'ライブサンドボックスデモ：6時間ごとにリセット · 破壊的なセキュリティ操作は無効です',
  },
  de: {
    badge: 'DEMO-SANDBOX',
    text: 'Live-Sandbox-Demo: Reset alle 6 Stunden · Destruktive Sicherheitsaktionen deaktiviert',
  },
};

function randomStrongPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `VyDemo!9A${hex}`;
}

async function safeExec(ctx, sql, params = []) {
  try {
    return await ctx.db.run(sql, params);
  } catch (err) {
    const msg = String(err?.message || err || '').toLowerCase();
    if (msg.includes('no such table') || msg.includes('no such column')) {
      return { success: false, changes: 0, lastRowId: null };
    }
    throw err;
  }
}

/**
 * Returns true when DEMO_MODE is enabled via environment variable ("1" or "true").
 */
export function isDemoMode(ctx) {
  const raw = String(ctx?.env?.DEMO_MODE ?? '').trim();
  return raw === '1' || raw.toLowerCase() === 'true';
}

/**
 * Checks whether an admin API route + HTTP method should be blocked in DEMO_MODE.
 * Safe content exploration (posts, pages, categories, forms, menus, customizer, SEO, analytics) stays enabled.
 */
export function isDemoBlockedRoute(path, method = 'GET', opts = {}) {
  const normalizedMethod = String(method || 'GET').trim().toUpperCase();
  if (READ_ONLY_METHODS.has(normalizedMethod)) {
    return { blocked: false, reason: '' };
  }

  const raw = String(path || '').trim();
  const qIdx = raw.indexOf('?');
  const rawPathname = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  const query = qIdx >= 0 ? raw.slice(qIdx + 1) : '';
  const pathname = (rawPathname.replace(/\/+$/, '') || '/').toLowerCase();

  // Block sensitive settings-tab mutations (security, general site_mode/frontend_url, analytics pixels)
  if (pathname === '/api/admin/settings/save') {
    let tab = String(opts?.tab || '').trim().toLowerCase();
    if (!tab && query) {
      try {
        tab = String(new URLSearchParams(query).get('tab') || '').trim().toLowerCase();
      } catch {}
    }
    if (DEMO_BLOCKED_SETTINGS_TABS.has(tab)) {
      return {
        blocked: true,
        reason: `Changing ${tab} settings is disabled in Demo Sandbox mode.`,
      };
    }
  }

  if (pathname === '/mcp' && opts?.toolName && DEMO_BLOCKED_MCP_TOOLS.has(String(opts.toolName).trim())) {
    return {
      blocked: true,
      reason: `MCP tool ${opts.toolName} is disabled in Demo Sandbox mode.`,
    };
  }

  for (const rule of BLOCKED_RULES) {
    if (rule.match(pathname)) {
      return { blocked: true, reason: rule.reason };
    }
  }

  return { blocked: false, reason: '' };
}

export function isDemoBlockedMutation(path, method = 'GET', opts = {}) {
  return isDemoBlockedRoute(path, method, opts);
}

/**
 * Idempotently ensures the demo admin account exists and seeds Vylolo starter content
 * when the workspace has zero non-trash posts.
 */
export async function ensureDemoReady(ctx) {
  let user = await ctx.db.first(
    'SELECT id, username, email, role, display_name, color_scheme, is_active FROM users WHERE username = ? OR email = ? LIMIT 1',
    [DEMO_CREDENTIALS.username, DEMO_CREDENTIALS.email]
  );

  if (!user) {
    const pwHash = await hashPassword(randomStrongPassword());
    try {
      await ctx.db.run(
        `INSERT INTO users (username, email, password_hash, role, display_name, color_scheme, is_active)
         VALUES (?, ?, ?, 'admin', ?, 'emerald', 1)`,
        [DEMO_CREDENTIALS.username, DEMO_CREDENTIALS.email, pwHash, DEMO_CREDENTIALS.displayName]
      );
    } catch {
      // Handle concurrent first-request race cleanly
    }
    user = await ctx.db.first(
      'SELECT id, username, email, role, display_name, color_scheme, is_active FROM users WHERE username = ? OR email = ? LIMIT 1',
      [DEMO_CREDENTIALS.username, DEMO_CREDENTIALS.email]
    );
  } else if (user.is_active === 0 || user.role !== 'admin') {
    await ctx.db.run("UPDATE users SET is_active = 1, role = 'admin' WHERE id = ?", [user.id]);
    user = { ...user, is_active: 1, role: 'admin' };
  }

  let seeded = false;
  const countRow = await ctx.db.first(
    "SELECT COUNT(*) AS c FROM content WHERE post_type = 'post' AND status != 'trash'"
  );
  if (Number(countRow?.c || 0) === 0) {
    await runPortableStarterSeed(ctx, { authorId: user?.id ?? null });
    seeded = true;
  }

  return { user, seeded };
}

/**
 * Safely clears sandbox content, comments, forms, collections, settings, and transient auth/log records,
 * then restores clean defaults and re-seeds Vylolo starter content. Designed for periodic Cron triggers
 * (every 6 hours via Cloudflare Workers `scheduled()`) or manual sandbox resets.
 */
export async function resetDemoSandbox(ctx) {
  // Best-effort cleanup of uploaded media blobs from R2 / local disk
  if (ctx?.storage && typeof ctx.storage.delete === 'function') {
    const keysToDelete = new Set();
    try {
      const mediaRows = await ctx.db.all('SELECT storage_key FROM media');
      for (const row of mediaRows || []) {
        if (row?.storage_key) keysToDelete.add(String(row.storage_key));
      }
    } catch {}
    if (typeof ctx.storage.list === 'function') {
      try {
        const listed = await ctx.storage.list();
        for (const item of listed || []) {
          const k = typeof item === 'string' ? item : item?.key;
          if (k) keysToDelete.add(String(k));
        }
      } catch {}
    }
    for (const key of keysToDelete) {
      try {
        await ctx.storage.delete(key);
      } catch {}
    }
  }

  // Delete in foreign-key-safe order (children before parents)
  const cleanupStatements = [
    'DELETE FROM comments',
    'DELETE FROM content_locks',
    'DELETE FROM revisions',
    'DELETE FROM content_terms',
    'DELETE FROM content_translations',
    'DELETE FROM content',
    'DELETE FROM collection_items',
    'DELETE FROM content_types',
    'DELETE FROM term_translations',
    'DELETE FROM terms',
    'DELETE FROM media',
    'DELETE FROM form_submissions',
    'DELETE FROM leads',
    'DELETE FROM forms',
    'DELETE FROM not_found_logs',
    'DELETE FROM redirects',
    'DELETE FROM page_views_daily',
    'DELETE FROM menus',
    'DELETE FROM sections',
    'DELETE FROM widgets',
    'DELETE FROM widget_areas',
    'DELETE FROM bylines',
    'DELETE FROM webhooks',
    'DELETE FROM indexnow_logs',
    'DELETE FROM audit_logs',
    'DELETE FROM auth_challenges',
    'DELETE FROM api_tokens',
    'DELETE FROM user_passkeys',
    'DELETE FROM user_totp',
    'DELETE FROM sessions',
    'DELETE FROM settings',
  ];

  for (const sql of cleanupStatements) {
    await safeExec(ctx, sql);
  }

  // Restore clean baseline sections, widget areas, and bylines (D1 + SQLite compatible)
  const restoreBaselineStatements = [
    `INSERT OR IGNORE INTO sections (slug, name, description, source, tags_json, body_html) VALUES
      ('about-author', 'About the Author', 'Brief author bio block for use at the end of posts or pages', 'theme', '["author","bio","about"]', '<div class="vp-callout"><h3>About the Author</h3><p>Editorial team member sharing engineering insights and practical guides.</p></div>')`,
    `INSERT OR IGNORE INTO sections (slug, name, description, source, tags_json, body_html) VALUES
      ('newsletter-signup', 'Newsletter Signup', 'Call-to-action block encouraging readers to subscribe', 'theme', '["newsletter","subscribe","cta"]', '<div class="vp-cover"><h3>Stay in the Loop</h3><p>Get our best guides delivered straight to your inbox, zero spam.</p><p><a class="vp-btn" href="/en/" rel="noopener noreferrer">Explore Articles</a></p></div>')`,
    `INSERT OR IGNORE INTO widget_areas (slug, name, description, widgets_json) VALUES
      ('footer', 'Footer', 'Widget area displayed in the site footer', '[{"id":"w_about","type":"content","title":"About","content":"<p>Powered by Vyplo Edge CMS.</p>"}]')`,
    `INSERT OR IGNORE INTO widget_areas (slug, name, description, widgets_json) VALUES
      ('sidebar', 'Sidebar', 'Widget area displayed on single post pages', '[{"id":"w_search","type":"search","title":"Search"},{"id":"w_cats","type":"categories","title":"Categories"},{"id":"w_tags","type":"tags","title":"Tags"},{"id":"w_recent","type":"recent_posts","title":"Recent Posts","limit":5}]')`,
    `INSERT OR IGNORE INTO bylines (slug, name, byline_type, bio) VALUES
      ('guest-contributor', 'Guest Contributor', 'guest', 'External guest writer contributing specialized articles.')`,
    `INSERT OR IGNORE INTO bylines (slug, name, byline_type, bio) VALUES
      ('vyplo-editorial', 'Vyplo Editorial', 'unlinked', 'Official editorial team credit.')`,
  ];

  for (const sql of restoreBaselineStatements) {
    await safeExec(ctx, sql);
  }

  // Reset demo user profile fields so profile defacements do not persist across resets
  await safeExec(
    ctx,
    "UPDATE users SET role = 'admin', is_active = 1, display_name = ?, color_scheme = 'emerald', bio = '', website = '', location = '' WHERE username = ? OR email = ?",
    [DEMO_CREDENTIALS.displayName, DEMO_CREDENTIALS.username, DEMO_CREDENTIALS.email]
  );

  // Restore clean baseline settings (site_mode, admin_login_path, robots, homepage, customizer)
  try {
    await setSetting(ctx, 'site_config', { ...DEMO_DEFAULT_SITE_CONFIG });
    await setSetting(ctx, 'seo_global', { ...DEMO_DEFAULT_SEO_GLOBAL });
    await setSetting(ctx, 'homepage_config', {
      sections: DEMO_DEFAULT_HOMEPAGE_CONFIG.sections.map((s) => ({ ...s })),
    });
    await setSetting(ctx, 'customizer_published', {
      colors: { ...DEMO_DEFAULT_CUSTOMIZER.colors },
      texts: {},
      icons: {},
    });
  } catch {}

  const { user } = await ensureDemoReady(ctx);
  return {
    ok: true,
    userId: user?.id ?? null,
    resetAt: new Date().toISOString(),
  };
}

/**
 * Renders a compact, accessible emerald sandbox status banner (zero emojis, uniform thin-stroke SVG).
 */
export function renderDemoBannerHtml(lang = 'en') {
  const code = String(lang || 'en').trim().toLowerCase().slice(0, 2);
  const copy = BANNER_COPY[code] || BANNER_COPY.en;
  const dirAttr = code === 'ar' ? ' dir="rtl"' : '';

  const iconSvg =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:0 0 auto;color:#10b981;">' +
    '<path d="M9 3h6"/>' +
    '<path d="M10 3v6.5L5.2 18.2A2 2 0 0 0 6.9 21h10.2a2 2 0 0 0 1.7-2.8L14 9.5V3"/>' +
    '<path d="M8.5 14h7"/>' +
    '</svg>';

  return (
    `<div role="status" aria-live="polite" data-vyplo-demo-banner="1"${dirAttr} ` +
    `style="display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:0.5rem;` +
    `padding:0.42rem 0.9rem;background:#061311;color:#ecfdf5;border-bottom:1px solid rgba(16,185,129,0.35);` +
    `font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:0.78rem;line-height:1.35;">` +
    `<span style="display:inline-flex;align-items:center;gap:0.35rem;padding:0.12rem 0.5rem;` +
    `border-radius:999px;background:rgba(16,185,129,0.16);border:1px solid rgba(16,185,129,0.45);` +
    `color:#6ee7b7;font-weight:600;font-size:0.68rem;letter-spacing:0.05em;">` +
    `${iconSvg}${escapeHtml(copy.badge)}</span>` +
    `<span style="color:#d1fae5;">${escapeHtml(copy.text)}</span>` +
    `</div>`
  );
}
