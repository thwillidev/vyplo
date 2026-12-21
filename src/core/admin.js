/**
 * Core Admin Panel Controller & REST API
 */

import {
  buildPending2FaCookie,
  clearPending2FaCookie,
  createSession,
  destroySession,
  DUMMY_PBKDF2_HASH,
  generateApiToken,
  getAuthenticatedUser,
  getPending2FaToken,
  hashPassword,
  hasAnyUsers,
  validatePasswordStrength,
  verifyPassword,
} from './auth.js';
import { normalizeSchemaPayload } from './schema.js';
import {
  fetchPlugoSpeedScore,
  getPlugoSpeedConfig,
  getPlugoSpeedSafeView,
  optimizeImageWithPlugoSpeed,
  preloadPlugoSpeedSitemap,
  purgePlugoSpeedCache,
  savePlugoSpeedConfig,
  validatePlugoSpeedLicense,
} from './plugo-speed.js';
import {
  buildOtpAuthUri,
  consumeAuthChallenge,
  consumeRecoveryCode,
  createAuthChallenge,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  peekAuthChallenge,
  randomBase64Url,
  toBase64Url,
  verifyTotpCode,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
} from './auth-security.js';
import {
  applySecurityHeaders,
  assertSafeExternalUrl,
  checkRateLimit,
  encodeMediaUrlPath,
  escapeHtml,
  getClientIp,
  readBoundedJson,
  resetRateLimit,
  safeFetchExternal,
  safeFormData,
  sanitizeHtml,
  sniffSafeMedia,
  stripHtmlToText,
} from './security.js';
import {
  adaptSiteConfigForRequestOrigin,
  buildPublicPath,
  getAllSiteSettings,
  getSetting,
  normalizeAdminLoginPath,
  normalizeFrontendUrl,
  normalizeSiteMode,
  normalizeUrlPattern,
  resolveEntryPreviewTarget,
  resolveEntryPublicUrl,
  setSetting,
  SITE_MODES,
  SOCIAL_SHARE_NETWORK_IDS,
} from './site-config.js';
import { getAiConfig, runAiPrompt, runEditorAiAssist } from './ai-connectors.js';
import { getEmailConfig, isEmailEnabled, saveEmailConfig, sendTransactionalEmail } from './email.js';
import { renderQrDataUri } from './qr.js';
import { dispatchWebhooks, WEBHOOK_PRESETS } from './webhooks.js';
import {
  acquireContentLock,
  formatAuditLogsCsv,
  getActiveContentLock,
  listAuditLogs,
  logAuditEvent,
  normalizeReviewStatus,
  releaseContentLock,
} from './governance.js';
import { getAnalyticsSummary } from './analytics.js';
import {
  GOOGLE_API_CONFIG_KEY,
  GOOGLE_API_CACHE_KEY,
  getGoogleApiPublicStatus,
  saveGoogleApiConfig,
  disconnectGoogleApi,
  getCachedGoogleReport,
  fetchGoogleDashboardReport,
  inspectGoogleUrl,
} from './google-analytics.js';
import {
  importNormalizedEntries,
  inspectUniversalExport,
  MAX_IMPORT_TEXT_BYTES,
  parseGhostExportJson,
  parseMarkdownDocument,
  parseMultipleMarkdownDocuments,
  parseSanityNdjson,
  parseUniversalExport,
} from './importers.js';
import {
  MAX_VERIFY_MANIFEST_BYTES,
  MAX_VERIFY_ENTRIES_WEB,
  auditMigrationManifest,
  buildAutoManifestFromDb,
  buildVerifyReportCsv,
  createExternalSafeFetcher,
  createInternalVyploFetcher,
  normalizeManifestInput,
} from './migration-verify.js';
import { slugify, translateContent } from './translator.js';
import { computeSeoScore } from './seo-score.js';
import { encodeLocationHeader, validateRedirectDestination, validateRedirectRule } from './redirects.js';
import {
  buildEffectiveRobotsTxt,
  generateIndexNowKey,
  getSeoProConfig,
  pingIndexNow,
  runSiteSeoAnalyzer,
  saveSeoProConfig,
  SEO_PRO_DEFAULTS,
  testRobotsTxt,
} from './seo-pro.js';
import {
  buildFormLeadsCsv,
  deleteForm,
  getFormById,
  getFormBySlug,
  getTurnstileConfig,
  listForms,
  saveForm,
  saveTurnstileConfig,
} from './forms.js';
import { getSystemEnvironmentCard, getWhatsNewFeed } from './whats-new.js';
import { isDemoBlockedRoute, isDemoMode } from './demo-mode.js';
import {
  extractStaticPageMetadata,
  formatStaticPageTemplate,
  parseStaticPageTemplate,
  relPathToPublicUrl,
  relPathToSlug,
} from './static-pages.js';
import {
  COLLECTION_PRESETS,
  parseFieldsJson,
  parseItemDataJson,
  resolveUniqueCollectionSlug,
  validateCollectionItemData,
  validateContentTypeSchema,
} from './collections.js';
import { fetchAndImportWordPressRest, importWxrIntoDb, MAX_WXR_BYTES, parseWxrXml } from './wxr-importer.js';
import { t, getAdminLang, ADMIN_LANGS } from './admin-i18n.js';
import { runPortableStarterSeed } from './starter-seed.js';
import {
  renderAdminShell as _renderAdminShell,
  renderAnalyticsView,
  renderAuditLogView,
  renderAuthPage,
  renderBylinesView,
  renderCalendarView,
  renderCollectionItemsView,
  renderCommentsView,
  renderLeadsView,
  renderConnectorsView,
  renderContentEditorView,
  renderContentListView,
  renderContentTypesView,
  renderDashboardView,
  renderImportTransferView,
  renderMediaLibraryView,
  renderMenusView,
  renderProfileView,
  renderRedirectsView,
  renderSectionsView,
  renderSettingsView,
  renderSiteHealthView,
  renderTermsView,
  renderUsersView,
  renderWidgetsView,
} from './admin-ui.js';
import {
  renderFormsBuilderView,
  renderSeoHubView,
  renderWhatsNewView,
} from './admin-ui-pro.js';

const LANGS = ['ar', 'en', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];

const SAFE_BACKUP_SETTING_KEYS = new Set([
  'site_config',
  'seo_global',
  'homepage_config',
  'seo_pro_config',
]);
const REDACTED_BACKUP_SETTING_KEYS = new Set([
  GOOGLE_API_CONFIG_KEY,
  GOOGLE_API_CACHE_KEY,
  'google_api_config',
  'google_api_cache',
]);
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

function maskEmailAddress(email = '') {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 0) return s ? '***' : '';
  const local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const vis = local.slice(0, Math.min(2, local.length));
  return `${vis}***@${domain}`;
}

function sanitizeHttpErrorMessage(err, fallback = 'Operation failed.') {
  const raw = String(err?.message || '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!raw || /sqlite|sql\b|syntax|constraint|bind|datatype|no such table|no such column|database|d1_/i.test(raw)) {
    return fallback;
  }
  return raw.slice(0, 240);
}

function resolveLoginLandingPath(role) {
  return ['admin', 'editor', 'author'].includes(String(role || '').toLowerCase()) ? '/admin' : '/admin/profile';
}

async function verifyStepUpPassword(ctx, userId, currentPw) {
  const fullUser = await ctx.db.first('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (!fullUser) return { ok: false, error: 'Account not found.' };
  // Preserve compatibility for passwordless / passkey-only accounts
  if (!fullUser.password_hash) return { ok: true, passwordless: true };
  if (!currentPw || !(await verifyPassword(String(currentPw), fullUser.password_hash))) {
    return { ok: false, error: 'Valid current password is required to perform this security action.' };
  }
  return { ok: true };
}

async function refreshTermPostCounts(ctx) {
  await ctx.db.run(
    `UPDATE terms SET post_count = (
       SELECT COUNT(*) FROM content_terms ct
       JOIN content c ON c.id = ct.content_id
       WHERE ct.term_id = terms.id AND c.status != 'trash'
     )`
  );
}

function resolveAuthUiLang(request, url, siteConfig, isHttps) {
  const qLang = String(url.searchParams.get('ui_lang') || '').trim().toLowerCase();
  if (ADMIN_LANGS.includes(qLang)) {
    const cookie = `vy_ui_lang=${qLang}; Path=/; SameSite=Lax; Max-Age=2592000${isHttps ? '; Secure' : ''}`;
    return { uiLang: qLang, setCookie: cookie };
  }
  const cookieHeader = request.headers.get('Cookie') || '';
  const match = cookieHeader.match(/(?:^|;\s*)vy_ui_lang=([a-z]{2})(?:;|$)/i);
  const cLang = match ? match[1].toLowerCase() : '';
  if (ADMIN_LANGS.includes(cLang)) {
    return { uiLang: cLang, setCookie: '' };
  }
  return { uiLang: getAdminLang(siteConfig), setCookie: '' };
}

function getSessionMeta(request, ctx) {
  return {
    userAgent: request.headers.get('User-Agent') || '',
    ip: getClientIp(request, ctx),
  };
}

function _redirectWithCookies(location, cookies = [], { isHttps = false } = {}) {
  const headers = new Headers({ Location: encodeLocationHeader(location), 'Cache-Control': 'no-store' });
  for (const c of cookies) {
    if (c) headers.append('Set-Cookie', c);
  }
  applySecurityHeaders(headers, { isAdmin: true, isHttps });
  return new Response(null, { status: 302, headers });
}

async function loadProfileSecurityData(ctx, userId) {
  const [passkeys, totpRow, sessions] = await Promise.all([
    ctx.db.all(
      'SELECT id, name, alg, last_used_at, created_at FROM user_passkeys WHERE user_id = ? ORDER BY id DESC',
      [userId]
    ),
    ctx.db.first('SELECT enabled, recovery_hashes_json, updated_at FROM user_totp WHERE user_id = ?', [userId]),
    ctx.db.all(
      'SELECT id, user_agent, created_at, expires_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 30',
      [userId]
    ),
  ]);
  let recoveryCount = 0;
  if (totpRow?.recovery_hashes_json) {
    try {
      const arr = JSON.parse(totpRow.recovery_hashes_json);
      if (Array.isArray(arr)) recoveryCount = arr.length;
    } catch {}
  }
  return {
    passkeys: passkeys || [],
    totpStatus: {
      enabled: Number(totpRow?.enabled || 0) === 1,
      recoveryCount,
    },
    sessions: sessions || [],
  };
}

async function importBackupPayload(ctx, parsed, { userId, siteConfig }) {
  const safeDateStr = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 32) : null);
  const imported = {
    settings: 0,
    terms: 0,
    content: 0,
    translations: 0,
    menus: 0,
    redirects: 0,
    sections: 0,
    widget_areas: 0,
    bylines: 0,
    content_types: 0,
    collection_items: 0,
  };

  for (const s of Array.isArray(parsed.settings) ? parsed.settings.slice(0, 10) : []) {
    if (
      !s ||
      typeof s.key !== 'string' ||
      REDACTED_BACKUP_SETTING_KEYS.has(s.key) ||
      !SAFE_BACKUP_SETTING_KEYS.has(s.key) ||
      typeof s.value_json !== 'string'
    ) {
      continue;
    }
    try {
      const valObj = JSON.parse(s.value_json);
      if (!valObj || typeof valObj !== 'object' || Array.isArray(valObj)) continue;
      let sanitizedObj = null;
      if (s.key === 'site_config') {
        const validSocialKeys = ['twitter', 'github', 'linkedin', 'youtube', 'instagram', 'website'];
        const cleanSocial = {};
        if (valObj.social_links && typeof valObj.social_links === 'object' && !Array.isArray(valObj.social_links)) {
          for (const sk of validSocialKeys) {
            const rawU = String(valObj.social_links[sk] || '').trim();
            if (!rawU || /[\u0000-\u001f\u007f]/.test(rawU) || rawU.length > 260) continue;
            try {
              const u = new URL(rawU);
              if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
                cleanSocial[sk] = u.toString();
              }
            } catch {}
          }
        }
        const isSafeBackupAssetUrl = (rawAsset) => {
          if (typeof rawAsset !== 'string') return false;
          const v = rawAsset.trim();
          if (!v || v.includes('..') || v.includes('\\') || /[\u0000-\u001f\u007f]/.test(v)) return false;
          return /^\/media\/[^\s"'<>]+$/.test(v) || /^https:\/\/[^\s"'<>]+$/i.test(v);
        };
        const backupPatCheck =
          typeof valObj.post_url_pattern === 'string'
            ? normalizeUrlPattern(valObj.post_url_pattern)
            : { ok: false };
        const cleanCustomSocial = [];
        if (Array.isArray(valObj.social_links_custom)) {
          for (const item of valObj.social_links_custom.slice(0, 30)) {
            if (!item || typeof item !== 'object') continue;
            const lbl = String(item.label || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60);
            const rawU = String(item.url || '').trim();
            if (!lbl || !rawU || /[\u0000-\u001f\u007f]/.test(rawU) || rawU.length > 260) continue;
            try {
              const u = new URL(rawU);
              if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
                cleanCustomSocial.push({ label: lbl, url: u.toString() });
              }
            } catch {}
          }
        }
        const validShareNets = Array.isArray(valObj.social_share_networks)
          ? [...new Set(valObj.social_share_networks.map((v) => String(v || '').trim()).filter((v) => SOCIAL_SHARE_NETWORK_IDS.includes(v)))]
          : null;
        const analyticsRules = [
          ['ga4_id', /^G-[A-Z0-9]{6,20}$/],
          ['gtm_id', /^GTM-[A-Z0-9]{4,16}$/],
          ['plausible_domain', /^(?!.*\.\.)[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/],
          ['gsc_verification', /^[a-zA-Z0-9_-]{8,128}$/],
          ['meta_pixel_id', /^\d{8,24}$/],
          ['tiktok_pixel_id', /^[A-Z0-9]{8,30}$/],
          ['snapchat_pixel_id', /^[a-fA-F0-9-]{16,40}$/],
        ];
        const cleanAnalytics = {};
        if (valObj.analytics && typeof valObj.analytics === 'object' && !Array.isArray(valObj.analytics)) {
          for (const [ak, rx] of analyticsRules) {
            const av = String(valObj.analytics[ak] || '').trim();
            cleanAnalytics[ak] = av && rx.test(av) ? av : '';
          }
          if (typeof valObj.analytics.consent_mode_v2 === 'boolean') {
            cleanAnalytics.consent_mode_v2 = valObj.analytics.consent_mode_v2;
          }
        }
        const validLangList = Array.isArray(valObj.languages)
          ? [...new Set(valObj.languages.filter((l) => LANGS.includes(l)))]
          : [];
        const backupFrontendCheck = normalizeFrontendUrl(valObj.frontend_url || '');
        sanitizedObj = {
          ...siteConfig,
          ...(typeof valObj.site_name === 'string' && valObj.site_name.trim() ? { site_name: valObj.site_name.trim().slice(0, 120) } : {}),
          ...(typeof valObj.tagline === 'string' ? { tagline: valObj.tagline.trim().slice(0, 240) } : {}),
          ...(isSafeBackupAssetUrl(valObj.site_logo)
            ? { site_logo: valObj.site_logo.trim().slice(0, 400) }
            : {}),
          ...(isSafeBackupAssetUrl(valObj.site_icon)
            ? { site_icon: valObj.site_icon.trim().slice(0, 400) }
            : {}),
          ...(typeof valObj.footer_text === 'string' ? { footer_text: valObj.footer_text.trim().slice(0, 260) } : {}),
          ...(SITE_MODES.includes(String(valObj.site_mode || '').trim().toLowerCase())
            ? { site_mode: normalizeSiteMode(valObj.site_mode, siteConfig.site_mode || 'fullstack') }
            : {}),
          ...(['prefixed', 'root'].includes(String(valObj.url_mode || '').trim().toLowerCase())
            ? { url_mode: String(valObj.url_mode).trim().toLowerCase() }
            : {}),
          ...(valObj.frontend_url !== undefined && backupFrontendCheck.ok ? { frontend_url: backupFrontendCheck.value } : {}),
          ...(backupPatCheck.ok ? { post_url_pattern: backupPatCheck.value } : {}),
          ...(ADMIN_LANGS.includes(valObj.admin_lang) ? { admin_lang: valObj.admin_lang } : {}),
          ...(LANGS.includes(valObj.primary_author_lang) ? { primary_author_lang: valObj.primary_author_lang } : {}),
          ...(LANGS.includes(valObj.default_lang) ? { default_lang: valObj.default_lang } : {}),
          ...(validLangList.length ? { languages: validLangList } : {}),
          ...(typeof valObj.timezone === 'string' && valObj.timezone.trim() ? { timezone: valObj.timezone.trim().slice(0, 40) } : {}),
          ...(Number.isFinite(Number(valObj.posts_per_page))
            ? { posts_per_page: Math.min(100, Math.max(1, Math.trunc(Number(valObj.posts_per_page)))) }
            : {}),
          ...(typeof valObj.enable_toc === 'boolean' ? { enable_toc: valObj.enable_toc } : {}),
          ...(typeof valObj.enable_social_share === 'boolean' ? { enable_social_share: valObj.enable_social_share } : {}),
          ...(validShareNets ? { social_share_networks: validShareNets } : {}),
          ...(Object.keys(cleanAnalytics).length ? { analytics: cleanAnalytics } : {}),
          ...(typeof valObj.enable_internal_analytics === 'boolean' ? { enable_internal_analytics: valObj.enable_internal_analytics } : {}),
          ...(Object.keys(cleanSocial).length ? { social_links: cleanSocial } : {}),
          ...(cleanCustomSocial.length ? { social_links_custom: cleanCustomSocial } : {}),
          // Always preserve the local instance's secret login path (never let a backup lock out admins)
          admin_login_path: siteConfig.admin_login_path || '/admin/login',
        };
      } else if (s.key === 'seo_global') {
        const ogRes = normalizeSafeCanonical(valObj.default_og_image || '');
        sanitizedObj = {
          allow_indexing: Boolean(valObj.allow_indexing),
          default_og_image: ogRes.ok ? ogRes.value : '',
          robots_txt: typeof valObj.robots_txt === 'string' ? valObj.robots_txt.slice(0, 16000) : '',
        };
      } else if (s.key === 'homepage_config') {
        const cleanHome = {};
        if (typeof valObj.hero_title === 'string') cleanHome.hero_title = valObj.hero_title.trim().slice(0, 200);
        if (typeof valObj.hero_subtitle === 'string') cleanHome.hero_subtitle = valObj.hero_subtitle.trim().slice(0, 400);
        if (typeof valObj.layout === 'string') cleanHome.layout = valObj.layout.trim().slice(0, 40);
        if (typeof valObj.show_featured === 'boolean') cleanHome.show_featured = valObj.show_featured;
        if (typeof valObj.featured_limit === 'number' && Number.isFinite(valObj.featured_limit)) {
          cleanHome.featured_limit = Math.min(20, Math.max(1, Math.trunc(valObj.featured_limit)));
        }
        sanitizedObj = cleanHome;
      } else if (s.key === 'seo_pro_config') {
        await saveSeoProConfig(ctx, { ...valObj, indexnow_key: generateIndexNowKey() });
        imported.settings++;
        continue;
      }
      if (!sanitizedObj) continue;
      await ctx.db.run(
        "INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')",
        [s.key, JSON.stringify(sanitizedObj)]
      );
      imported.settings++;
    } catch {}
  }

  const termIdMap = new Map();
  const pendingTermParents = [];
  for (const tm of Array.isArray(parsed.terms) ? parsed.terms.slice(0, 1000) : []) {
    if (!tm || !['category', 'tag'].includes(tm.taxonomy)) continue;
    const oldId = Number.isInteger(Number(tm.id)) && Number(tm.id) > 0 ? Number(tm.id) : null;
    const postCnt = Number.isInteger(Number(tm.post_count)) && Number(tm.post_count) >= 0 ? Number(tm.post_count) : 0;
    try {
      let actualId = null;
      if (oldId) {
        const existingTerm = await ctx.db.first('SELECT id, taxonomy FROM terms WHERE id = ?', [oldId]);
        if (!existingTerm) {
          await ctx.db.run('INSERT INTO terms (id, taxonomy, parent_id, post_count) VALUES (?, ?, NULL, ?)', [oldId, tm.taxonomy, postCnt]);
          actualId = oldId;
          imported.terms++;
        } else if (existingTerm.taxonomy === tm.taxonomy) {
          actualId = oldId;
        } else {
          const ins = await ctx.db.run('INSERT INTO terms (taxonomy, parent_id, post_count) VALUES (?, NULL, ?)', [tm.taxonomy, postCnt]);
          actualId = ins.lastRowId;
          imported.terms++;
        }
      } else {
        const ins = await ctx.db.run('INSERT INTO terms (taxonomy, parent_id, post_count) VALUES (?, NULL, ?)', [tm.taxonomy, postCnt]);
        actualId = ins.lastRowId;
        imported.terms++;
      }
      if (oldId && actualId) termIdMap.set(oldId, actualId);
      const oldParent = Number.isInteger(Number(tm.parent_id)) && Number(tm.parent_id) > 0 ? Number(tm.parent_id) : null;
      if (actualId && oldParent && tm.taxonomy === 'category') {
        pendingTermParents.push({ actualId, oldParent });
      }
    } catch {}
  }
  for (const { actualId, oldParent } of pendingTermParents) {
    const mappedParent = termIdMap.get(oldParent) || oldParent;
    if (!mappedParent || mappedParent === actualId) continue;
    try {
      const parentExists = await ctx.db.first("SELECT id FROM terms WHERE id = ? AND taxonomy = 'category'", [mappedParent]);
      if (parentExists && !(await wouldCreateTermCycle(ctx, actualId, mappedParent))) {
        await ctx.db.run('UPDATE terms SET parent_id = ? WHERE id = ?', [mappedParent, actualId]);
      }
    } catch {}
  }
  for (const tt of Array.isArray(parsed.term_translations) ? parsed.term_translations.slice(0, 8000) : []) {
    if (!tt || !LANGS.includes(tt.lang) || !tt.term_id || !tt.slug) continue;
    const rawTid = Number(tt.term_id);
    const targetTid = termIdMap.get(rawTid) || rawTid;
    if (!Number.isInteger(targetTid) || targetTid <= 0) continue;
    try {
      const termRow = await ctx.db.first('SELECT id FROM terms WHERE id = ?', [targetTid]);
      if (!termRow) continue;
      const safeSlug = await resolveUniqueTermSlug(ctx, tt.lang, String(tt.slug).slice(0, 120), targetTid, targetTid);
      await ctx.db.run(
        `INSERT INTO term_translations (term_id, lang, name, slug, description)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(term_id, lang) DO UPDATE SET name = excluded.name, description = excluded.description`,
        [targetTid, tt.lang, String(tt.name || '').slice(0, 160), safeSlug, String(tt.description || '').slice(0, 500)]
      );
    } catch {}
  }

  const incomingTransByContent = new Map();
  for (const ct of Array.isArray(parsed.translations) ? parsed.translations.slice(0, 16000) : []) {
    if (!ct || !LANGS.includes(ct.lang) || !ct.content_id || !ct.slug) continue;
    const cid = Number(ct.content_id);
    if (!Number.isInteger(cid) || cid <= 0) continue;
    if (!incomingTransByContent.has(cid)) incomingTransByContent.set(cid, []);
    incomingTransByContent.get(cid).push(ct);
  }

  const contentIdMap = new Map();
  const pendingContentParents = [];
  for (const c of Array.isArray(parsed.content) ? parsed.content.slice(0, 2000) : []) {
    if (!c) continue;
    const oldId = Number.isInteger(Number(c.id)) && Number(c.id) > 0 ? Number(c.id) : null;
    const pType = c.post_type === 'page' ? 'page' : 'post';
    const st = ['published', 'draft', 'trash', 'scheduled'].includes(c.status) ? c.status : 'draft';
    const tpl = VALID_TEMPLATES.has(String(c.template || 'default')) ? String(c.template || 'default') : 'default';
    const mo = Number.isInteger(Number(c.menu_order)) ? Number(c.menu_order) : 0;
    const pubAt = safeDateStr(c.published_at);
    const creAt = safeDateStr(c.created_at);
    const updAt = safeDateStr(c.updated_at);
    const incomingTrans = oldId ? incomingTransByContent.get(oldId) || [] : [];

    try {
      let actualId = null;
      if (oldId) {
        const existingRow = await ctx.db.first('SELECT id, post_type FROM content WHERE id = ?', [oldId]);
        if (!existingRow) {
          await ctx.db.run(
            `INSERT INTO content (id, post_type, status, is_pillar, author_id, parent_id, menu_order, template, published_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [oldId, pType, st, c.is_pillar ? 1 : 0, userId, mo, tpl, pubAt, creAt, updAt]
          );
          actualId = oldId;
          imported.content++;
        } else {
          let sameEntity = false;
          if (existingRow.post_type === pType && incomingTrans.length > 0) {
            const existingTrans = await ctx.db.all('SELECT lang, slug FROM content_translations WHERE content_id = ?', [oldId]);
            const existingPairs = new Set(existingTrans.map((et) => `${et.lang}:${et.slug}`));
            sameEntity = incomingTrans.some((it) => existingPairs.has(`${it.lang}:${String(it.slug).slice(0, 160)}`));
          }
          if (sameEntity) {
            actualId = oldId;
            await ctx.db.run(
              `UPDATE content SET status = ?, is_pillar = ?, menu_order = ?, template = ?, published_at = COALESCE(?, published_at), updated_at = datetime('now') WHERE id = ?`,
              [st, c.is_pillar ? 1 : 0, mo, tpl, pubAt, oldId]
            );
            imported.content++;
          } else {
            const ins = await ctx.db.run(
              `INSERT INTO content (post_type, status, is_pillar, author_id, parent_id, menu_order, template, published_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, NULL, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
              [pType, st, c.is_pillar ? 1 : 0, userId, mo, tpl, pubAt, creAt, updAt]
            );
            actualId = ins.lastRowId;
            imported.content++;
          }
        }
      } else {
        const ins = await ctx.db.run(
          `INSERT INTO content (post_type, status, is_pillar, author_id, parent_id, menu_order, template, published_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, NULL, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
          [pType, st, c.is_pillar ? 1 : 0, userId, mo, tpl, pubAt, creAt, updAt]
        );
        actualId = ins.lastRowId;
        imported.content++;
      }

      if (oldId && actualId) contentIdMap.set(oldId, actualId);
      const oldParent = Number.isInteger(Number(c.parent_id)) && Number(c.parent_id) > 0 ? Number(c.parent_id) : null;
      if (actualId && oldParent && pType === 'page') {
        pendingContentParents.push({ actualId, oldParent });
      }
    } catch {}
  }

  for (const ct of Array.isArray(parsed.translations) ? parsed.translations.slice(0, 16000) : []) {
    if (!ct || !LANGS.includes(ct.lang) || !ct.content_id || !ct.slug) continue;
    const rawCid = Number(ct.content_id);
    const targetCid = contentIdMap.get(rawCid) || rawCid;
    if (!Number.isInteger(targetCid) || targetCid <= 0) continue;
    const cleanBody = sanitizeHtml(String(ct.body_html || ''));
    const canon = normalizeSafeCanonical(ct.canonical_url || '');
    const safeCanon = canon.ok ? canon.value : '';
    try {
      const parentContent = await ctx.db.first('SELECT id FROM content WHERE id = ?', [targetCid]);
      if (!parentContent) continue;
      const uniqueSlug = await resolveUniqueContentSlug(ctx, ct.lang, String(ct.slug).slice(0, 160), targetCid, targetCid);
      await ctx.db.run(
        `INSERT INTO content_translations (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description, focus_keyword, robots_index, robots_follow, robots_noimageindex, canonical_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(content_id, lang) DO UPDATE SET
           title = excluded.title, subtitle = excluded.subtitle, summary = excluded.summary,
           body_html = excluded.body_html, body_text = excluded.body_text,
           seo_title = excluded.seo_title, seo_description = excluded.seo_description,
           focus_keyword = excluded.focus_keyword, robots_index = excluded.robots_index,
           robots_follow = excluded.robots_follow, robots_noimageindex = excluded.robots_noimageindex,
           canonical_url = excluded.canonical_url`,
        [
          targetCid,
          ct.lang,
          uniqueSlug,
          String(ct.title || '').slice(0, 300),
          String(ct.subtitle || '').slice(0, 300),
          String(ct.summary || '').slice(0, 600),
          cleanBody,
          stripHtmlToText(cleanBody),
          String(ct.seo_title || '').slice(0, 200),
          String(ct.seo_description || '').slice(0, 400),
          String(ct.focus_keyword || '').slice(0, 120),
          ct.robots_index === 0 ? 0 : 1,
          ct.robots_follow === 0 ? 0 : 1,
          ct.robots_noimageindex ? 1 : 0,
          safeCanon,
        ]
      );
      imported.translations++;
    } catch {}
  }

  for (const { actualId, oldParent } of pendingContentParents) {
    const mappedParent = contentIdMap.get(oldParent) || oldParent;
    if (!mappedParent || mappedParent === actualId) continue;
    try {
      const parentExists = await ctx.db.first("SELECT id FROM content WHERE id = ? AND post_type = 'page'", [mappedParent]);
      if (parentExists && !(await wouldCreateContentCycle(ctx, actualId, mappedParent))) {
        await ctx.db.run('UPDATE content SET parent_id = ? WHERE id = ?', [mappedParent, actualId]);
      }
    } catch {}
  }

  for (const rel of Array.isArray(parsed.content_terms) ? parsed.content_terms.slice(0, 10000) : []) {
    if (!rel || !rel.content_id || !rel.term_id) continue;
    const cid = contentIdMap.get(Number(rel.content_id)) || Number(rel.content_id);
    const tid = termIdMap.get(Number(rel.term_id)) || Number(rel.term_id);
    if (!Number.isInteger(cid) || !Number.isInteger(tid)) continue;
    try {
      await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [cid, tid]);
    } catch {}
  }

  const validMenuLocs = new Set(['primary', 'footer', 'social']);
  for (const mn of Array.isArray(parsed.menus) ? parsed.menus.slice(0, 50) : []) {
    if (!mn || !validMenuLocs.has(mn.location) || !LANGS.includes(mn.lang)) continue;
    let items = [];
    try {
      const raw = typeof mn.items_json === 'string' ? JSON.parse(mn.items_json) : mn.items;
      if (Array.isArray(raw)) {
        for (const it of raw.slice(0, 50)) {
          const label = String(it?.label || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
          const urlStr = String(it?.url || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);
          if (!label || !urlStr) continue;
          const safeRel = (urlStr.startsWith('/') && !urlStr.startsWith('//') && !urlStr.includes('\\')) || urlStr.startsWith('#');
          let safeAbs = false;
          if (!safeRel && /^https?:\/\//i.test(urlStr)) {
            try {
              const u = new URL(urlStr);
              if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) safeAbs = true;
            } catch {}
          }
          if (safeRel || safeAbs) items.push({ label, url: urlStr, target: it?.target === '_blank' ? '_blank' : '' });
        }
      }
    } catch {}
    await ctx.db.run(
      `INSERT INTO menus (location, lang, items_json, updated_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(location, lang) DO UPDATE SET items_json = excluded.items_json, updated_at = datetime('now')`,
      [mn.location, mn.lang, JSON.stringify(items)]
    );
    imported.menus++;
  }

  for (const rd of Array.isArray(parsed.redirects) ? parsed.redirects.slice(0, 1000) : []) {
    if (!rd) continue;
    const check = validateRedirectRule({
      from_path: rd.from_path,
      to_path: rd.to_path,
      status_code: rd.status_code || 301,
      group_name: rd.group_name || '',
      reservedPaths: [siteConfig.admin_login_path || '/admin/login'],
    });
    if (!check.ok) continue;
    const srcType = rd.source_type === 'auto' ? 'auto' : 'manual';
    const en = rd.enabled === 0 || rd.enabled === false ? 0 : 1;
    await ctx.db.run(
      `INSERT INTO redirects (from_path, to_path, status_code, group_name, match_type, source_type, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(from_path) DO UPDATE SET
         to_path = excluded.to_path, status_code = excluded.status_code, group_name = excluded.group_name,
         match_type = excluded.match_type, source_type = excluded.source_type, enabled = excluded.enabled`,
      [check.from_path, check.to_path, check.status_code, check.group_name, check.match_type, srcType, en]
    );
    imported.redirects++;
  }

  for (const sec of Array.isArray(parsed.sections) ? parsed.sections.slice(0, 200) : []) {
    if (!sec || !sec.slug || !sec.name) continue;
    const slug = slugify(String(sec.slug), 'en').slice(0, 80);
    if (!slug) continue;
    const src = sec.source === 'theme' ? 'theme' : 'custom';
    let tags = [];
    try {
      const parsedTags = typeof sec.tags_json === 'string' ? JSON.parse(sec.tags_json) : sec.tags;
      if (Array.isArray(parsedTags)) tags = parsedTags.map((x) => String(x || '').trim().slice(0, 30)).filter(Boolean).slice(0, 10);
    } catch {}
    await ctx.db.run(
      `INSERT INTO sections (slug, name, description, source, tags_json, body_html, author_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(slug) DO UPDATE SET
         name = excluded.name, description = excluded.description, tags_json = excluded.tags_json,
         body_html = excluded.body_html, updated_at = datetime('now')`,
      [slug, String(sec.name).slice(0, 120), String(sec.description || '').slice(0, 300), src, JSON.stringify(tags), sanitizeHtml(String(sec.body_html || '')), userId]
    );
    imported.sections++;
  }

  const validWidTypes = new Set(['content', 'menu', 'recent_posts', 'categories', 'tags', 'search', 'archives']);
  for (const wa of Array.isArray(parsed.widget_areas) ? parsed.widget_areas.slice(0, 50) : []) {
    if (!wa || !wa.slug || !wa.name) continue;
    const slug = slugify(String(wa.slug), 'en').slice(0, 60);
    if (!slug) continue;
    let cleanWids = [];
    try {
      const arr = typeof wa.widgets_json === 'string' ? JSON.parse(wa.widgets_json) : wa.widgets;
      if (Array.isArray(arr)) {
        for (const w of arr.slice(0, 30)) {
          if (!w || !validWidTypes.has(w.type)) continue;
          cleanWids.push({
            id: String(w.id || `w_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'w_item',
            type: w.type,
            title: String(w.title || '').trim().slice(0, 80),
            ...(w.type === 'content' ? { content: sanitizeHtml(String(w.content || '')) } : {}),
            ...(w.type === 'menu' ? { location: ['primary', 'footer', 'social'].includes(w.location) ? w.location : 'primary' } : {}),
            ...(w.type === 'recent_posts' ? { limit: Math.min(20, Math.max(1, Number(w.limit || 5))) } : {}),
          });
        }
      }
    } catch {}
    await ctx.db.run(
      `INSERT INTO widget_areas (slug, name, description, widgets_json, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(slug) DO UPDATE SET name = excluded.name, description = excluded.description, widgets_json = excluded.widgets_json, updated_at = datetime('now')`,
      [slug, String(wa.name).slice(0, 80), String(wa.description || '').slice(0, 240), JSON.stringify(cleanWids)]
    );
    imported.widget_areas++;
  }

  for (const bl of Array.isArray(parsed.bylines) ? parsed.bylines.slice(0, 200) : []) {
    if (!bl || !bl.slug || !bl.name) continue;
    const slug = slugify(String(bl.slug), 'en').slice(0, 80);
    if (!slug) continue;
    const bType = ['linked', 'guest', 'unlinked'].includes(bl.byline_type) ? bl.byline_type : 'guest';
    let safeWeb = '';
    if (bl.website) {
      try {
        const u = new URL(String(bl.website));
        if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) safeWeb = u.toString();
      } catch {}
    }
    let safeAv = '';
    if (bl.avatar_url) {
      const av = String(bl.avatar_url).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);
      if (av.startsWith('/media/') && !av.startsWith('//') && !av.includes('..') && !av.includes('\\')) {
        safeAv = av;
      } else if (/^https?:\/\//i.test(av)) {
        try {
          const u = new URL(av);
          if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) safeAv = u.toString();
        } catch {}
      }
    }
    await ctx.db.run(
      `INSERT INTO bylines (slug, name, byline_type, bio, website, avatar_url, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(slug) DO UPDATE SET name = excluded.name, byline_type = excluded.byline_type, bio = excluded.bio, website = excluded.website, avatar_url = excluded.avatar_url, updated_at = datetime('now')`,
      [slug, String(bl.name).slice(0, 100), bType, String(bl.bio || '').slice(0, 600), safeWeb, safeAv]
    );
    imported.bylines++;
  }

  const typeMapBySlug = new Map();
  for (const ct of Array.isArray(parsed.content_types) ? parsed.content_types.slice(0, 50) : []) {
    const check = validateContentTypeSchema({
      slug: ct?.slug,
      name: ct?.name,
      singular_name: ct?.singular_name,
      description: ct?.description,
      fields: ct?.fields_json ?? ct?.fields,
      public_archive: ct?.public_archive,
    });
    if (!check.ok) continue;
    const sc = check.schema;
    await ctx.db.run(
      `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(slug) DO UPDATE SET
         name = excluded.name, singular_name = excluded.singular_name, description = excluded.description,
         fields_json = excluded.fields_json, public_archive = excluded.public_archive, updated_at = datetime('now')`,
      [sc.slug, sc.name, sc.singular_name, sc.description, JSON.stringify(sc.fields), sc.public_archive]
    );
    const row = await ctx.db.first('SELECT * FROM content_types WHERE slug = ?', [sc.slug]);
    if (row) typeMapBySlug.set(sc.slug, { row, fields: sc.fields });
    imported.content_types++;
  }

  for (const ci of Array.isArray(parsed.collection_items) ? parsed.collection_items.slice(0, 2000) : []) {
    if (!ci || !ci.title) continue;
    let target = ci.type_slug ? typeMapBySlug.get(String(ci.type_slug)) : null;
    if (!target && ci.type_id) {
      const dbCt = await ctx.db.first('SELECT * FROM content_types WHERE id = ?', [Number(ci.type_id)]);
      if (dbCt) target = { row: dbCt, fields: parseFieldsJson(dbCt.fields_json) };
    }
    if (!target) continue;
    const rawData = typeof ci.data_json === 'string' ? parseItemDataJson(ci.data_json) : (ci.data || {});
    const dCheck = validateCollectionItemData(target.fields, rawData);
    if (!dCheck.ok) continue;
    const st = ['published', 'draft', 'trash'].includes(ci.status) ? ci.status : 'draft';
    const title = String(ci.title).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240);
    const slug = slugify(String(ci.slug || title), 'en').slice(0, 100) || 'item';
    try {
      await ctx.db.run(
        `INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(type_id, slug) DO UPDATE SET
           title = excluded.title, status = excluded.status, data_json = excluded.data_json, updated_at = datetime('now')`,
        [target.row.id, slug, title, st, JSON.stringify(dCheck.data), userId, safeDateStr(ci.published_at)]
      );
      imported.collection_items++;
    } catch {}
  }

  await refreshTermPostCounts(ctx).catch(() => {});
  return imported;
}

function utf8ByteLength(str) {
  return new TextEncoder().encode(String(str || '')).byteLength;
}

function resolveImportLang(rawLang, siteConfig) {
  const req = String(rawLang || '').trim().toLowerCase();
  if (LANGS.includes(req)) return req;
  const fallback = String(siteConfig?.primary_author_lang || '').trim().toLowerCase();
  return LANGS.includes(fallback) ? fallback : 'en';
}

function parseImportFlag(val, defaultVal = false) {
  if (val === undefined || val === null || val === '') return defaultVal;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const s = String(val).trim().toLowerCase();
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  return defaultVal;
}

function getFormFlag(form, snakeKey, camelKey, defaultVal = false) {
  const vals = form.getAll(snakeKey);
  if (vals.length > 0) return parseImportFlag(vals[vals.length - 1], defaultVal);
  if (camelKey) {
    const cVals = form.getAll(camelKey);
    if (cVals.length > 0) return parseImportFlag(cVals[cVals.length - 1], defaultVal);
  }
  return defaultVal;
}

function getJsonFlag(obj, camelKey, snakeKey, defaultVal = false) {
  if (obj && Object.hasOwn(obj, camelKey) && obj[camelKey] !== undefined) {
    return parseImportFlag(obj[camelKey], defaultVal);
  }
  if (obj && Object.hasOwn(obj, snakeKey) && obj[snakeKey] !== undefined) {
    return parseImportFlag(obj[snakeKey], defaultVal);
  }
  return defaultVal;
}

function parseUniversalMappingInput(raw) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, mapping: null };
  let obj = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, mapping: null };
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'Invalid mapping_json: must be a valid JSON object.' };
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'Invalid mapping: must be a JSON object mapping target fields to source keys.' };
  }
  const clean = {};
  for (const key of Object.keys(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const val = obj[key];
    if (val === undefined || val === null) continue;
    if (typeof val !== 'string') {
      return { ok: false, error: `Invalid mapping value for "${key}": expected string field path.` };
    }
    clean[key] = val.trim().slice(0, 120);
  }
  return { ok: true, mapping: clean };
}

function wantsBrowserRedirect(request) {
  const accept = (request.headers.get('Accept') || '').toLowerCase();
  const fetchMode = (request.headers.get('Sec-Fetch-Mode') || '').toLowerCase();
  return (accept.includes('text/html') || fetchMode === 'navigate') && !accept.includes('application/json');
}

function wantsJson(request) {
  const ct = (request.headers.get('Content-Type') || '').toLowerCase();
  const accept = (request.headers.get('Accept') || '').toLowerCase();
  return ct.includes('application/json') || accept.includes('application/json');
}

function _formErrorResp(request, redirectPath, errorMessage, status = 400, { isHttps = false } = {}) {
  if (wantsBrowserRedirect(request)) {
    const sep = redirectPath.includes('?') ? '&' : '?';
    return _redirect(`${redirectPath}${sep}error=${encodeURIComponent(String(errorMessage || 'Error').slice(0, 240))}`, {}, { isHttps });
  }
  return _jsonResp({ ok: false, error: errorMessage }, status, {}, { isHttps });
}

function withAdminFlashBanner(html, url) {
  if (typeof html !== 'string' || !html.includes('<main class="vp-content">')) return html;
  const err = (url?.searchParams?.get('error') || '').trim().slice(0, 260);
  if (!err) return html;
  const banner = `<div class="vp-card" role="alert" style="border-color:var(--vp-danger);background:rgba(220,38,38,0.08);color:var(--vp-danger);margin-bottom:1rem;padding:0.75rem 1rem;font-weight:600;">${escapeHtml(err)}</div>`;
  return html.replace('<main class="vp-content">', () => `<main class="vp-content">\n      ${banner}`);
}

function _htmlResp(html, status = 200, extraHeaders = {}, { isHttps = false, extraFrameSrc = [] } = {}) {
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': 'noindex, nofollow',
    'Cache-Control': 'no-store, private',
    ...extraHeaders,
  });
  applySecurityHeaders(headers, { isAdmin: true, isHttps, extraFrameSrc });
  return new Response(html, { status, headers });
}

function _jsonResp(data, status = 200, extraHeaders = {}, { isHttps = false } = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store, private',
    ...extraHeaders,
  });
  applySecurityHeaders(headers, { isApi: true, isHttps });
  return new Response(JSON.stringify(data), { status, headers });
}

function _forbiddenResp(isApi, { isHttps = false } = {}) {
  return isApi
    ? _jsonResp({ ok: false, error: 'Forbidden: insufficient role permissions' }, 403, {}, { isHttps })
    : _htmlResp('<h1>403 Forbidden</h1><p>Insufficient role permissions.</p><p><a href="/admin/profile">Back to Profile</a></p>', 403, {}, { isHttps });
}

function _redirect(destUrl, extraHeaders = {}, { isHttps = false } = {}) {
  const headers = new Headers({
    Location: encodeLocationHeader(destUrl),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  applySecurityHeaders(headers, { isAdmin: true, isHttps });
  return new Response(null, { status: 302, headers });
}

function randomShortHex() {
  const arr = new Uint8Array(4);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function detectMediaCategory(mime = '') {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (mime.includes('spreadsheet') || mime.includes('excel') || mime.includes('csv')) return 'spreadsheet';
  if (mime.includes('zip') || mime.includes('tar') || mime.includes('rar') || mime.includes('7z')) return 'archive';
  if (mime.includes('pdf') || mime.includes('word') || mime.includes('text/')) return 'document';
  return 'other';
}

const VALID_TEMPLATES = new Set(['default', 'full-width', 'landing']);

function normalizeSafeCanonical(raw) {
  const val = String(raw ?? '').trim();
  if (!val) return { ok: true, value: '' };
  if (val.length > 512 || /[\u0000-\u001f\u007f]/.test(val)) return { ok: false };
  if (val.startsWith('/')) {
    if (val.startsWith('//') || val.startsWith('/\\')) return { ok: false };
    return { ok: true, value: val };
  }
  if (!/^https?:\/\//i.test(val)) return { ok: false };
  try {
    const u = new URL(val);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return { ok: false };
    return { ok: true, value: u.toString() };
  } catch {
    return { ok: false };
  }
}

function sanitizeMediaFolder(raw) {
  const s = String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/[^a-zA-Z0-9/_-]/g, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  if (!s || s.includes('..')) return '';
  return s.slice(0, 80);
}

function clampFocalCoord(val, fallback = 50) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
}

async function loadIndexNowLogs(ctx, limit = 25) {
  try {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
    const rows = await ctx.db.all('SELECT * FROM indexnow_logs ORDER BY id DESC LIMIT ?', [safeLimit]);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function parseXRobotsRulesText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const sep = trimmed.indexOf('|');
    if (sep === -1) continue;
    const prefix = trimmed.slice(0, sep).trim();
    const value = trimmed.slice(sep + 1).trim();
    if (prefix && value) out.push({ prefix, value });
  }
  return out;
}

function parseBoolField(val) {
  return val === true || val === 1 || val === '1' || val === 'true' || val === 'on' || val === 'yes';
}

function buildSeoProPatch(rawInput, { isFormData = false, section = '' } = {}) {
  const src = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput : {};
  const hasKey = (k) => Object.prototype.hasOwnProperty.call(src, k);
  const patch = {};

  // Helper to read either nested obj[group][key] or dot-notation src['group.key']
  const getNested = (group, key) => {
    const dot = `${group}.${key}`;
    if (hasKey(dot)) return { present: true, value: src[dot] };
    if (src[group] && typeof src[group] === 'object' && Object.prototype.hasOwnProperty.call(src[group], key)) {
      return { present: true, value: src[group][key] };
    }
    return { present: false, value: undefined };
  };

  // Detect section implicitly when omitted
  let sec = String(section || src.section || '').trim().toLowerCase();
  if (!sec) {
    if (src.modules || Object.keys(src).some((k) => k.startsWith('modules.'))) sec = 'modules';
    else if (src.edge_headers || Object.keys(src).some((k) => k.startsWith('edge_headers.'))) sec = 'headers';
    else if (src.ai_crawlers || Object.keys(src).some((k) => k.startsWith('ai_crawlers.')) || hasKey('llms_intro')) sec = 'geo';
    else if (hasKey('indexnow_enabled') || hasKey('indexnow_key')) sec = 'indexnow';
    else if (src.global_robots || src.local_seo || hasKey('title_separator')) sec = 'titles';
  }

  // 1. Modules
  const modKeys = Object.keys(SEO_PRO_DEFAULTS.modules);
  const hasAnyMod = src.modules || modKeys.some((k) => hasKey(`modules.${k}`));
  if (sec === 'modules' || hasAnyMod) {
    const modules = {};
    for (const k of modKeys) {
      const f = getNested('modules', k);
      if (f.present) {
        modules[k] = parseBoolField(f.value);
      } else if (isFormData && sec === 'modules') {
        modules[k] = false;
      }
    }
    if (Object.keys(modules).length) patch.modules = modules;
  }

  // 2. Titles, Global Robots, Social & Local SEO
  const grKeys = ['index', 'nofollow', 'noarchive', 'noimageindex', 'nosnippet', 'max_snippet', 'max_video_preview', 'max_image_preview'];
  const grBoolKeys = new Set(['index', 'nofollow', 'noarchive', 'noimageindex', 'nosnippet']);
  const hasAnyGr = src.global_robots || grKeys.some((k) => hasKey(`global_robots.${k}`));
  if (sec === 'titles' || hasAnyGr) {
    const global_robots = {};
    for (const k of grKeys) {
      const f = getNested('global_robots', k);
      if (f.present) {
        global_robots[k] = grBoolKeys.has(k) ? parseBoolField(f.value) : f.value;
      } else if (isFormData && sec === 'titles' && grBoolKeys.has(k)) {
        global_robots[k] = false;
      }
    }
    if (Object.keys(global_robots).length) patch.global_robots = global_robots;
  }

  if (hasKey('title_separator')) patch.title_separator = src.title_separator;
  if (hasKey('default_og_image')) patch.default_og_image = src.default_og_image;
  if (hasKey('twitter_card_type')) patch.twitter_card_type = src.twitter_card_type;
  if (hasKey('noindex_empty_archives')) {
    patch.noindex_empty_archives = parseBoolField(src.noindex_empty_archives);
  } else if (isFormData && sec === 'titles') {
    patch.noindex_empty_archives = false;
  }
  if (hasKey('auto_detect_faq')) {
    patch.auto_detect_faq = parseBoolField(src.auto_detect_faq);
  } else if (isFormData && sec === 'titles') {
    patch.auto_detect_faq = false;
  }

  const localKeys = ['entity_type', 'name', 'logo_url', 'phone', 'address', 'same_as'];
  const hasAnyLocal = src.local_seo || localKeys.some((k) => hasKey(`local_seo.${k}`));
  if (sec === 'titles' || hasAnyLocal) {
    const local_seo = {};
    for (const k of localKeys) {
      const f = getNested('local_seo', k);
      if (f.present) local_seo[k] = f.value;
    }
    if (Object.keys(local_seo).length) patch.local_seo = local_seo;
  }

  // 3. GEO / llms.txt & AI Crawlers
  if (hasKey('llms_intro')) patch.llms_intro = src.llms_intro;
  for (const lk of ['llms_include_posts', 'llms_include_pages', 'llms_include_collections']) {
    if (hasKey(lk)) {
      patch[lk] = parseBoolField(src[lk]);
    } else if (isFormData && sec === 'geo') {
      patch[lk] = false;
    }
  }
  const botKeys = Object.keys(SEO_PRO_DEFAULTS.ai_crawlers);
  const hasAnyBot = src.ai_crawlers || botKeys.some((k) => hasKey(`ai_crawlers.${k}`));
  if (sec === 'geo' || hasAnyBot) {
    const ai_crawlers = {};
    for (const bot of botKeys) {
      const f = getNested('ai_crawlers', bot);
      if (f.present) {
        if (typeof f.value === 'boolean') {
          ai_crawlers[bot] = f.value ? 'allow' : 'disallow';
        } else {
          const low = String(f.value || '').trim().toLowerCase();
          ai_crawlers[bot] = low === 'disallow' || low === '0' || low === 'false' ? 'disallow' : 'allow';
        }
      } else if (isFormData && sec === 'geo') {
        ai_crawlers[bot] = 'disallow';
      }
    }
    if (Object.keys(ai_crawlers).length) patch.ai_crawlers = ai_crawlers;
  }

  // 4. IndexNow
  if (hasKey('indexnow_enabled')) {
    patch.indexnow_enabled = parseBoolField(src.indexnow_enabled);
  } else if (isFormData && sec === 'indexnow') {
    patch.indexnow_enabled = false;
  }
  if (hasKey('indexnow_key') && String(src.indexnow_key || '').trim()) {
    patch.indexnow_key = String(src.indexnow_key).trim();
  }

  // 5. Edge Headers
  const ehKeys = ['html_cache_control', 'media_cache_control', 'hsts_enabled', 'referrer_policy', 'permissions_policy', 'x_robots_rules', 'x_robots_rules_text'];
  const hasAnyEh = src.edge_headers || ehKeys.some((k) => hasKey(`edge_headers.${k}`)) || hasKey('x_robots_rules_text');
  if (sec === 'headers' || hasAnyEh) {
    const edge_headers = {};
    for (const k of ['html_cache_control', 'media_cache_control', 'referrer_policy', 'permissions_policy']) {
      const f = getNested('edge_headers', k);
      if (f.present) edge_headers[k] = f.value;
    }
    const hstsField = getNested('edge_headers', 'hsts_enabled');
    if (hstsField.present) {
      edge_headers.hsts_enabled = parseBoolField(hstsField.value);
    } else if (isFormData && sec === 'headers') {
      edge_headers.hsts_enabled = false;
    }
    const rulesTextField = getNested('edge_headers', 'x_robots_rules_text');
    const rulesArrField = getNested('edge_headers', 'x_robots_rules');
    if (rulesTextField.present) {
      edge_headers.x_robots_rules = parseXRobotsRulesText(rulesTextField.value);
    } else if (hasKey('x_robots_rules_text')) {
      edge_headers.x_robots_rules = parseXRobotsRulesText(src.x_robots_rules_text);
    } else if (rulesArrField.present && Array.isArray(rulesArrField.value)) {
      edge_headers.x_robots_rules = rulesArrField.value;
    }
    if (Object.keys(edge_headers).length) patch.edge_headers = edge_headers;
  }

  return { section: sec || 'modules', patch };
}

async function buildLlmsPreview(ctx, { siteConfig, seoPro, seoGlobal, siteUrl }) {
  const cleanUrl = String(siteUrl || '').replace(/\/+$/, '');
  const siteName = String(siteConfig?.site_name || 'Vyplo').trim();
  const langs = (Array.isArray(siteConfig?.languages) && siteConfig.languages.length ? siteConfig.languages : ['en']).join(', ');
  const defaultLang = siteConfig?.primary_author_lang || 'en';
  const includePosts = seoPro?.llms_include_posts !== false;
  const includePages = seoPro?.llms_include_pages !== false;
  const includeCollections = seoPro?.llms_include_collections !== false;

  const [posts, pages, collections] = await Promise.all([
    includePosts
      ? ctx.db
          .all(
            `SELECT c.id, ct.lang, ct.slug, ct.title,
                    (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug
             FROM content_translations ct
             JOIN content c ON c.id = ct.content_id
             WHERE c.status = 'published' AND c.post_type = 'post' AND ct.robots_index = 1
             ORDER BY c.id DESC LIMIT 6`,
            [defaultLang]
          )
          .catch(() => [])
      : Promise.resolve([]),
    includePages
      ? ctx.db
          .all(
            `SELECT c.id, c.template, ct.lang, ct.slug, ct.title FROM content_translations ct
             JOIN content c ON c.id = ct.content_id
             WHERE c.status = 'published' AND c.post_type = 'page' AND ct.robots_index = 1
             ORDER BY c.id DESC LIMIT 6`
          )
          .catch(() => [])
      : Promise.resolve([]),
    includeCollections
      ? ctx.db
          .all('SELECT slug, name, description FROM content_types WHERE public_archive = 1 ORDER BY id ASC LIMIT 6')
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const formatLlmsUrl = (row, postType) => {
    const stRel = postType === 'page' ? parseStaticPageTemplate(row.template) : null;
    const info = resolveEntryPublicUrl(siteConfig, {
      postType,
      lang: row.lang,
      slug: row.slug,
      categorySlug: row.primary_category_slug || '',
      staticPublicUrl: stRel ? relPathToPublicUrl(stRel) : '',
    });
    if (info.href && /^https?:\/\//i.test(info.href)) return info.href;
    return `${cleanUrl}${info.displayPath || buildPublicPath(siteConfig, row.lang, encodeURIComponent(row.slug))}`;
  };

  const lines = [
    `# ${siteName} — Universal AI & Vibe-Coding Integration Guide`,
    '',
    ...(seoPro?.llms_intro ? [seoPro.llms_intro, ''] : []),
    `> Live Vyplo CMS URL: ${cleanUrl}`,
    `> Full AI Digest: ${cleanUrl}/llms-full.txt`,
    `> Active Languages: ${langs} (default: ${defaultLang})`,
    `> Indexing Status: ${seoGlobal?.allow_indexing ? 'Indexable' : 'Global Noindex Active'}`,
    '',
  ];
  if (includePosts) {
    lines.push(
      '## Published Posts',
      ...(posts.length
        ? posts.map((r) => `- [${r.lang}] \`${r.slug}\` — ${r.title} (${formatLlmsUrl(r, 'post')})`)
        : ['- (No published posts yet)']),
      ''
    );
  }
  if (includePages && pages.length) {
    lines.push(
      '## Published Pages',
      ...pages.map((p) => `- [${p.lang}] \`${p.slug}\` — ${p.title} (${formatLlmsUrl(p, 'page')})`),
      ''
    );
  }
  if (includeCollections && collections.length) {
    lines.push(
      '## Public Collections',
      ...collections.map((col) => `- \`${col.slug}\` — ${col.name}${col.description ? `: ${col.description}` : ''}`),
      ''
    );
  }
  return lines.join('\n').trim();
}

function normalizeSqlDateTime(raw) {
  const val = String(raw ?? '').trim();
  if (!val) return { ok: true, value: null };
  const m = val.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return { ok: false };
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const hh = Number(m[4] || 0), mm = Number(m[5] || 0), ss = Number(m[6] || 0);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return { ok: false };
  const dt = new Date(Date.UTC(y, mo - 1, d, hh, mm, ss));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return { ok: false };
  return {
    ok: true,
    value: `${m[1]}-${m[2]}-${m[3]} ${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}`,
  };
}

async function resolveUniqueContentSlug(ctx, lang, rawInput, contentId, excludeContentId = null) {
  const base = slugify(rawInput || `entry-${contentId}`, lang) || `entry-${contentId}`;
  const isTaken = async (candidate) => {
    const row = excludeContentId
      ? await ctx.db.first(
          'SELECT content_id FROM content_translations WHERE lang = ? AND slug = ? AND content_id != ?',
          [lang, candidate, excludeContentId]
        )
      : await ctx.db.first('SELECT content_id FROM content_translations WHERE lang = ? AND slug = ?', [lang, candidate]);
    return Boolean(row);
  };
  if (!(await isTaken(base))) return base;
  const suffixed = `${base}-${contentId}`;
  if (!(await isTaken(suffixed))) return suffixed;
  return `${base}-${contentId}-${Date.now().toString(36)}`;
}

async function wouldCreateContentCycle(ctx, contentId, candidateParentId) {
  if (!candidateParentId) return false;
  if (candidateParentId === contentId) return true;
  let cur = candidateParentId;
  const visited = new Set([contentId]);
  for (let hop = 0; hop < 32 && cur; hop++) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    const row = await ctx.db.first('SELECT parent_id FROM content WHERE id = ?', [cur]);
    if (!row) return false;
    cur = row.parent_id ? Number(row.parent_id) : null;
  }
  return Boolean(cur);
}

function escapeLikePattern(str) {
  return String(str || '').replace(/[\\%_]/g, '\\$&');
}

function normalizeAdminRedirect(raw, fallback = '/admin/posts') {
  const s = String(raw || '');
  if (
    s.startsWith('/admin') &&
    !s.startsWith('//') &&
    !s.startsWith('/\\') &&
    s.length <= 512 &&
    !/[\u0000-\u001f\u007f]/.test(s)
  ) {
    return s;
  }
  return fallback;
}

function chunkArray(arr, size = 80) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function orderPagesHierarchically(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const children = new Map();
  const roots = [];
  for (const r of rows) {
    const pid = r.parent_id && byId.has(r.parent_id) && r.parent_id !== r.id ? r.parent_id : null;
    if (pid === null) {
      roots.push(r);
    } else {
      if (!children.has(pid)) children.set(pid, []);
      children.get(pid).push(r);
    }
  }
  const sortFn = (a, b) => (Number(a.menu_order || 0) - Number(b.menu_order || 0)) || (b.id - a.id);
  roots.sort(sortFn);
  for (const list of children.values()) list.sort(sortFn);

  const ordered = [];
  const visited = new Set();
  const walk = (node, depth) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    ordered.push({ ...node, depth: Math.min(depth, 8) });
    for (const child of children.get(node.id) || []) {
      walk(child, depth + 1);
    }
  };
  for (const root of roots) walk(root, 0);
  for (const r of rows) {
    if (!visited.has(r.id)) walk(r, 0);
  }
  return ordered;
}

async function resolveUniqueTermSlug(ctx, lang, rawInput, termId, excludeTermId = null) {
  const base = slugify(rawInput || `term-${termId}`, lang) || `term-${termId}`;
  const isTaken = async (candidate) => {
    const row = excludeTermId
      ? await ctx.db.first(
          'SELECT term_id FROM term_translations WHERE lang = ? AND slug = ? AND term_id != ?',
          [lang, candidate, excludeTermId]
        )
      : await ctx.db.first('SELECT term_id FROM term_translations WHERE lang = ? AND slug = ?', [lang, candidate]);
    return Boolean(row);
  };
  if (!(await isTaken(base))) return base;
  const suffixed = `${base}-${termId}`;
  if (!(await isTaken(suffixed))) return suffixed;
  return `${base}-${termId}-${Date.now().toString(36)}`;
}

async function wouldCreateTermCycle(ctx, termId, candidateParentId) {
  if (!candidateParentId) return false;
  if (candidateParentId === termId) return true;
  let cur = candidateParentId;
  const visited = new Set([termId]);
  for (let hop = 0; hop < 32 && cur; hop++) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    const row = await ctx.db.first('SELECT parent_id FROM terms WHERE id = ?', [cur]);
    if (!row) return false;
    cur = row.parent_id ? Number(row.parent_id) : null;
  }
  return Boolean(cur);
}

async function listTerms(ctx, taxonomy, lang = 'en') {
  const safeLang = LANGS.includes(lang) ? lang : 'en';
  const rows = await ctx.db.all(
    `SELECT t.id, t.taxonomy, t.parent_id, t.post_count,
            COALESCE(NULLIF(tt_cur.name, ''), NULLIF(tt_en.name, ''), '') AS name,
            COALESCE(NULLIF(tt_cur.slug, ''), NULLIF(tt_en.slug, ''), '') AS slug,
            COALESCE(NULLIF(tt_cur.description, ''), NULLIF(tt_en.description, ''), '') AS description,
            COALESCE(NULLIF(pt_cur.name, ''), NULLIF(pt_en.name, ''), '') AS parent_name
     FROM terms t
     LEFT JOIN term_translations tt_cur ON tt_cur.term_id = t.id AND tt_cur.lang = ?
     LEFT JOIN term_translations tt_en ON tt_en.term_id = t.id AND tt_en.lang = 'en'
     LEFT JOIN term_translations pt_cur ON pt_cur.term_id = t.parent_id AND pt_cur.lang = ?
     LEFT JOIN term_translations pt_en ON pt_en.term_id = t.parent_id AND pt_en.lang = 'en'
     WHERE t.taxonomy = ?
     ORDER BY t.id DESC`,
    [safeLang, safeLang, taxonomy]
  );
  if (rows.length) {
    const trRows = await ctx.db.all(
      `SELECT tt.term_id, tt.lang, tt.slug, tt.name, tt.description
       FROM term_translations tt
       JOIN terms t ON t.id = tt.term_id
       WHERE t.taxonomy = ?`,
      [taxonomy]
    );
    const byTerm = new Map();
    for (const tr of trRows) {
      if (!byTerm.has(tr.term_id)) byTerm.set(tr.term_id, {});
      byTerm.get(tr.term_id)[tr.lang] = tr;
    }
    for (const r of rows) {
      r.translations = byTerm.get(r.id) || {};
    }
  }
  return rows;
}

export async function handleAdminRequest(request, ctx) {
  const url = new URL(request.url);
  const res = await handleAdminRequestInner(request, ctx, url);
  if (request.method === 'GET' && url.searchParams.has('error') && (res.headers.get('Content-Type') || '').includes('text/html')) {
    const html = await res.text();
    const patched = withAdminFlashBanner(html, url);
    return new Response(patched, { status: res.status, headers: res.headers });
  }
  return res;
}

async function getPreimportedSetupStats(ctx) {
  const safeCount = async (sql) => {
    try {
      const row = await ctx.db.first(sql);
      return Number(row?.cnt || 0);
    } catch {
      return 0;
    }
  };
  const [contentCount, mediaCount, formsCount, collectionItemsCount] = await Promise.all([
    safeCount("SELECT COUNT(*) AS cnt FROM content WHERE status != 'trash'"),
    safeCount('SELECT COUNT(*) AS cnt FROM media'),
    safeCount('SELECT COUNT(*) AS cnt FROM forms'),
    safeCount('SELECT COUNT(*) AS cnt FROM collection_items'),
  ]);
  const itemsCount = contentCount + collectionItemsCount;
  const hasPreimported = itemsCount > 0 || mediaCount > 0 || formsCount > 0;
  return {
    hasPreimported,
    contentCount,
    mediaCount,
    formsCount,
    collectionItemsCount,
    itemsCount,
  };
}

async function handleAdminRequestInner(request, ctx, url) {
  const path = url.pathname;
  const isHttps = url.protocol === 'https:';
  let adminFrameSrc = [];
  const htmlResp = (html, status = 200, extraHeaders = {}) =>
    _htmlResp(html, status, extraHeaders, { isHttps, extraFrameSrc: adminFrameSrc });
  const jsonResp = (data, status = 200, extraHeaders = {}) => _jsonResp(data, status, extraHeaders, { isHttps });
  const redirect = (destUrl, extraHeaders = {}) => _redirect(destUrl, extraHeaders, { isHttps });
  const redirectWithCookies = (location, cookies = []) => _redirectWithCookies(location, cookies, { isHttps });
  const forbiddenResp = (isApiFlag) => _forbiddenResp(isApiFlag, { isHttps });
  const formErrorResp = (req, redirectPath, errorMessage, status = 400) =>
    _formErrorResp(req, redirectPath, errorMessage, status, { isHttps });

  // 1. Setup / Login / Logout (with configurable secret login path)
  const { siteConfig: rawSiteConfig, seoGlobal } = await getAllSiteSettings(ctx);
  const siteConfig = adaptSiteConfigForRequestOrigin(rawSiteConfig, url.origin);
  if (siteConfig?.frontend_url) adminFrameSrc = [siteConfig.frontend_url];
  const customLoginCheck = normalizeAdminLoginPath(siteConfig.admin_login_path || '/admin/login');
  const customLoginPath = customLoginCheck.ok ? customLoginCheck.value : '/admin/login';
  const authPath = (path.length > 1 ? path.replace(/\/+$/, '') : path).toLowerCase();

  function buildStealthNotFoundResponse() {
    const accept = String(request?.headers?.get?.('accept') || '').toLowerCase();
    const wantsHtml = /\btext\/html\b/.test(accept);
    if (wantsHtml) {
      const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><link rel="icon" href="/_vyplo/assets/favicon.svg"><title>404 — Page Not Found</title><style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#061311;color:#ecfdf5;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:1.5rem}main{max-width:480px;width:100%;text-align:center;border:1px solid rgba(16,185,129,0.28);border-radius:14px;padding:2.25rem 1.75rem;background:rgba(16,185,129,0.06)}p.code{margin:0 0 0.5rem;font-size:0.85rem;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#10b981}h1{margin:0 0 0.75rem;font-size:1.6rem;color:#ecfdf5}p.msg{margin:0 0 1.5rem;color:#a7f3d0;line-height:1.55;font-size:0.95rem}a{display:inline-flex;align-items:center;justify-content:center;padding:0.6rem 1.2rem;border-radius:8px;background:#10b981;color:#061311;text-decoration:none;font-weight:600;font-size:0.9rem}a:hover{background:#34d399}</style></head><body><main><p class="code">Error 404</p><h1>Page Not Found</h1><p class="msg">The page you are looking for does not exist or may have been moved.</p><a href="/">Back to Home</a></main></body></html>`;
      const headers = new Headers({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      });
      applySecurityHeaders(headers, { isHtml: true, isHttps });
      return new Response(html, { status: 404, headers });
    }
    const headers = new Headers({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    applySecurityHeaders(headers, { isApi: true, isHttps });
    return new Response('Not Found', { status: 404, headers });
  }

  function isSameOriginPost(req) {
    const sourceHdr = req.headers.get('Origin') || req.headers.get('Referer');
    if (!sourceHdr) return false;
    try {
      return new URL(sourceHdr).origin === url.origin;
    } catch {
      return false;
    }
  }

  function buildAdminSessionCorsHeaders(req) {
    const reqOrigin = req.headers.get('Origin');
    const cors = {
      Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers, Cookie',
    };
    if (reqOrigin && reqOrigin !== 'null') {
      let baseOrigin = url.origin;
      try {
        baseOrigin = new URL(ctx.siteUrl || url.origin).origin;
      } catch {
        baseOrigin = url.origin;
      }
      const allowedOrigins = new Set([baseOrigin]);
      if (siteConfig?.frontend_url) {
        try {
          const fu = new URL(siteConfig.frontend_url);
          if ((fu.protocol === 'https:' || fu.protocol === 'http:') && !fu.username && !fu.password) {
            allowedOrigins.add(fu.origin);
          }
        } catch {}
      }
      for (const rawO of String(ctx.env?.ALLOWED_CORS_ORIGINS || '').split(',')) {
        try {
          const u = new URL(rawO.trim());
          if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) {
            allowedOrigins.add(u.origin);
          }
        } catch {}
      }
      if (allowedOrigins.has(reqOrigin)) {
        cors['Access-Control-Allow-Origin'] = reqOrigin;
        cors['Access-Control-Allow-Credentials'] = 'true';
        cors['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
        cors['Access-Control-Allow-Headers'] = 'Content-Type';
        cors['Access-Control-Max-Age'] = '600';
      }
    }
    return cors;
  }

  if (path === '/api/admin/session' && request.method === 'OPTIONS') {
    const hdrs = new Headers({
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      ...buildAdminSessionCorsHeaders(request),
    });
    applySecurityHeaders(hdrs, { isApi: true, isHttps });
    return new Response(null, { status: 204, headers: hdrs });
  }

  const hasUsers = await hasAnyUsers(ctx);
  if (!hasUsers) {
    if (path === '/api/admin/session' && request.method === 'GET') {
      const hdrs = new Headers({
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, private',
        ...buildAdminSessionCorsHeaders(request),
      });
      applySecurityHeaders(hdrs, { isApi: true, isHttps });
      return new Response(JSON.stringify({ authenticated: false, user: null }), { status: 200, headers: hdrs });
    }
    if (path.startsWith('/api/admin/')) {
      if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'HEAD') {
        return jsonResp({ ok: false, error: 'Method Not Allowed' }, 405, { Allow: 'GET, POST' });
      }
      if (request.method === 'POST' && !isSameOriginPost(request)) {
        return jsonResp({ error: 'Forbidden: cross-origin or missing Origin/Referer on admin POST' }, 403);
      }
      return jsonResp({ error: 'Unauthorized: initial setup required' }, 401);
    }
    const { uiLang, setCookie: uiLangCookie } = resolveAuthUiLang(request, url, siteConfig, isHttps);
    const extraLangHeaders = uiLangCookie ? { 'Set-Cookie': uiLangCookie } : {};
    const preimportedStats = await getPreimportedSetupStats(ctx);
    const setupPrefill = await getSetting(ctx, 'setup_prefill').catch(() => null);
    if (path === '/admin/setup' && request.method === 'POST') {
      if (!isSameOriginPost(request)) {
        return htmlResp(
          renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Forbidden: cross-origin setup submission rejected.', siteConfig, uiLang, preimportedStats }),
          403
        );
      }
      const setupIp = getClientIp(request, ctx);
      const setupRl = checkRateLimit(`setup-ip:${setupIp}`, { maxRequests: 10, windowMs: 15 * 60 * 1000 });
      if (!setupRl.allowed) {
        return htmlResp(
          renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Too many setup attempts. Please try again later.', siteConfig, uiLang, preimportedStats }),
          429,
          { 'Retry-After': String(setupRl.retryAfterSec) }
        );
      }
      const parsedForm = await safeFormData(request, MAX_BACKUP_BYTES + 256 * 1024);
      if (!parsedForm.ok) return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Invalid form submission.', siteConfig, uiLang, preimportedStats }), 400);
      const form = parsedForm.form;
      const username = String(form.get('username') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64);
      const email = String(form.get('email') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase().slice(0, 160);
      const displayName = String(form.get('display_name') || username).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) || username;
      const password = String(form.get('password') || '');
      const pwCheck = validatePasswordStrength(password);
      if (!username || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !pwCheck.ok) {
        return htmlResp(
          renderAuthPage({
            isSetup: true,
            loginAction: '/admin/setup',
            error: !username ? 'Username is required.' : (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Valid email is required.' : pwCheck.error),
            siteConfig,
            uiLang,
            preimportedStats,
          }),
          400
        );
      }

      const rawMode = String(form.get('start_mode') || '').trim();
      const startMode = preimportedStats.hasPreimported
        ? 'existing'
        : (['demo', 'empty', 'import'].includes(rawMode) ? rawMode : 'empty');
      let parsedBackup = null;
      if (startMode === 'import') {
        const bFile = form.get('backup_file');
        if (!bFile || typeof bFile.text !== 'function') {
          return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Backup JSON file is required for import mode.', siteConfig, uiLang, preimportedStats }), 400);
        }
        if (typeof bFile.size === 'number' && bFile.size > MAX_BACKUP_BYTES) {
          return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Backup file exceeds 10 MB limit.', siteConfig, uiLang, preimportedStats }), 413);
        }
        const rawBackupText = await bFile.text();
        if (rawBackupText.length > MAX_BACKUP_BYTES) {
          return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Backup file exceeds 10 MB limit.', siteConfig, uiLang, preimportedStats }), 413);
        }
        try {
          parsedBackup = JSON.parse(rawBackupText);
        } catch {
          return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Invalid backup JSON file.', siteConfig, uiLang, preimportedStats }), 400);
        }
        if (!parsedBackup || typeof parsedBackup !== 'object' || Array.isArray(parsedBackup)) {
          return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Invalid backup structure.', siteConfig, uiLang, preimportedStats }), 400);
        }
      }

      const siteName = String(form.get('site_name') || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120);
      const tagline = String(form.get('tagline') || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240);
      const rawSiteLang = String(form.get('default_lang') || form.get('primary_author_lang') || '').trim().toLowerCase();
      const rawSetupMode = String(form.get('site_mode') || '').trim().toLowerCase();
      const nextSiteMode = SITE_MODES.includes(rawSetupMode)
        ? rawSetupMode
        : normalizeSiteMode(siteConfig.site_mode, 'fullstack');
      const setupFuCheck = form.has('frontend_url')
        ? normalizeFrontendUrl(form.get('frontend_url'))
        : { ok: true, value: rawSiteConfig.frontend_url || '' };
      if (!setupFuCheck.ok) {
        return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: setupFuCheck.error, siteConfig, uiLang, preimportedStats }), 400);
      }
      const existingSiteLangs = Array.isArray(rawSiteConfig.languages)
        ? rawSiteConfig.languages.filter((l) => LANGS.includes(l))
        : [];
      const nextSiteLangs = LANGS.includes(rawSiteLang)
        ? (preimportedStats.hasPreimported && existingSiteLangs.length > 0
          ? (existingSiteLangs.includes(rawSiteLang) ? existingSiteLangs : [rawSiteLang, ...existingSiteLangs])
          : [rawSiteLang])
        : null;
      const nextSiteConfig = {
        ...rawSiteConfig,
        ...(siteName ? { site_name: siteName } : {}),
        ...(form.has('tagline') ? { tagline } : {}),
        site_mode: nextSiteMode,
        frontend_url: setupFuCheck.value,
        ...(LANGS.includes(rawSiteLang)
          ? { default_lang: rawSiteLang, primary_author_lang: rawSiteLang, languages: nextSiteLangs }
          : {}),
        ...(ADMIN_LANGS.includes(uiLang) ? { admin_lang: uiLang } : {}),
      };

      const pwHash = await hashPassword(password);
      const res = await ctx.db.run(
        "INSERT INTO users (username, email, password_hash, role, display_name) SELECT ?, ?, ?, 'admin', ? WHERE NOT EXISTS (SELECT 1 FROM users)",
        [username, email, pwHash, displayName]
      );
      if (Number(res.changes || 0) !== 1 || !res.lastRowId) {
        return htmlResp(
          renderAuthPage({ isSetup: true, loginAction: '/admin/setup', error: 'Setup already completed.', siteConfig, uiLang, preimportedStats }),
          409
        );
      }
      // Persist site_config ONLY after the atomic first-user insert succeeds (prevents concurrent race overwrite)
      if (siteName || form.has('tagline') || form.has('site_mode') || form.has('frontend_url') || LANGS.includes(rawSiteLang) || ADMIN_LANGS.includes(uiLang)) {
        await setSetting(ctx, 'site_config', nextSiteConfig);
      }
      if (!preimportedStats.hasPreimported && startMode === 'demo') {
        await runPortableStarterSeed(ctx, { authorId: res.lastRowId });
      } else if (!preimportedStats.hasPreimported && startMode === 'import' && parsedBackup) {
        await importBackupPayload(ctx, parsedBackup, { userId: res.lastRowId, siteConfig: nextSiteConfig });
      }
      await ctx.db.run("DELETE FROM settings WHERE key = 'setup_prefill'").catch(() => {});
      const cookie = await createSession(ctx, res.lastRowId, isHttps, getSessionMeta(request, ctx));
      return redirect(`/admin?welcome=1&start=${encodeURIComponent(startMode)}`, { 'Set-Cookie': cookie });
    }
    return htmlResp(renderAuthPage({ isSetup: true, loginAction: '/admin/setup', siteConfig, uiLang, preimportedStats, setupPrefill }), 200, extraLangHeaders);
  }

  // Hide default /admin/login and its auth sub-routes if a custom secret login path is active
  if (
    customLoginPath !== '/admin/login' &&
    (authPath === '/admin/login' || authPath.startsWith('/admin/login/'))
  ) {
    return buildStealthNotFoundResponse();
  }

  if (authPath === `${customLoginPath}/passkey/options` && request.method === 'POST') {
    if (!isSameOriginPost(request)) {
      return jsonResp({ ok: false, error: 'Forbidden: cross-origin passkey request rejected' }, 403);
    }
    const ip = getClientIp(request, ctx);
    const ipRl = checkRateLimit(`login-ip:${ip}`, { maxRequests: 20, windowMs: 15 * 60 * 1000 });
    if (!ipRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many login attempts. Please try again later.' }, 429, { 'Retry-After': String(ipRl.retryAfterSec) });
    }
    const challenge = randomBase64Url(32);
    await createAuthChallenge(ctx, {
      purpose: 'webauthn_login',
      userId: null,
      rawToken: challenge,
      meta: { origin: url.origin, rpId: url.hostname },
      ttlSeconds: 300,
    });
    return jsonResp(
      {
        ok: true,
        options: {
          challenge,
          rpId: url.hostname,
          timeout: 60000,
          userVerification: 'required',
          allowCredentials: [],
        },
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (authPath === `${customLoginPath}/passkey/verify` && request.method === 'POST') {
    if (!isSameOriginPost(request)) {
      return jsonResp({ ok: false, error: 'Forbidden: cross-origin passkey verification rejected' }, 403);
    }
    const ip = getClientIp(request, ctx);
    const ipRl = checkRateLimit(`login-ip:${ip}`, { maxRequests: 20, windowMs: 15 * 60 * 1000 });
    if (!ipRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many login attempts. Please try again later.' }, 429, { 'Retry-After': String(ipRl.retryAfterSec) });
    }
    const parsed = await readBoundedJson(request, 32 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const body = parsed.data || {};
    const challenge = String(body.challenge || '').trim();
    const credentialId = String(body.credentialId || '').trim();
    if (!challenge || !credentialId) {
      return jsonResp({ ok: false, error: 'Missing passkey credentials.' }, 400);
    }
    const chRow = await consumeAuthChallenge(ctx, { purpose: 'webauthn_login', rawToken: challenge });
    if (!chRow || chRow.meta?.origin !== url.origin || chRow.meta?.rpId !== url.hostname) {
      return jsonResp({ ok: false, error: 'Passkey challenge expired or invalid.' }, 401);
    }
    const pkRow = await ctx.db.first(
      `SELECT pk.id, pk.user_id, pk.credential_id, pk.public_key_spki, pk.alg, pk.sign_count,
              u.is_active, u.role
       FROM user_passkeys pk
       JOIN users u ON u.id = pk.user_id
       WHERE pk.credential_id = ?`,
      [credentialId]
    );
    if (!pkRow || pkRow.is_active === 0) {
      return jsonResp({ ok: false, error: 'Passkey verification failed.' }, 401);
    }
    const verifyRes = await verifyWebAuthnAssertion({
      clientDataJSON: body.clientDataJSON,
      authenticatorData: body.authenticatorData,
      signature: body.signature,
      expectedChallenge: challenge,
      expectedOrigin: url.origin,
      expectedRpId: url.hostname,
      storedPublicKeySpki: pkRow.public_key_spki,
      storedAlg: pkRow.alg,
      storedSignCount: pkRow.sign_count,
    });
    if (!verifyRes.ok) {
      return jsonResp({ ok: false, error: verifyRes.error || 'Passkey verification failed.' }, 401);
    }
    if (!verifyRes.userVerified) {
      return jsonResp({ ok: false, error: 'User verification (biometric/PIN) is required for passkey sign-in.' }, 401);
    }
    if (Number(pkRow.sign_count || 0) > 0 || verifyRes.newSignCount > 0) {
      const updPk = await ctx.db.run(
        "UPDATE user_passkeys SET sign_count = ?, last_used_at = datetime('now') WHERE id = ? AND sign_count = ?",
        [verifyRes.newSignCount, pkRow.id, pkRow.sign_count]
      );
      if (!updPk || Number(updPk.changes || 0) !== 1) {
        return jsonResp({ ok: false, error: 'Passkey counter conflict detected.' }, 401);
      }
    } else {
      await ctx.db.run(
        "UPDATE user_passkeys SET last_used_at = datetime('now') WHERE id = ?",
        [pkRow.id]
      );
    }
    await ctx.db.run("UPDATE users SET last_login = datetime('now') WHERE id = ?", [pkRow.user_id]);
    const cookie = await createSession(ctx, pkRow.user_id, isHttps, getSessionMeta(request, ctx));
    return jsonResp(
      { ok: true, redirect: resolveLoginLandingPath(pkRow.role) },
      200,
      { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' }
    );
  }

  if (authPath === `${customLoginPath}/2fa`) {
    const { uiLang, setCookie: uiLangCookie } = resolveAuthUiLang(request, url, siteConfig, isHttps);
    const pendingToken = getPending2FaToken(request);
    if (!pendingToken) {
      return redirect(customLoginPath);
    }
    if (request.method === 'POST') {
      if (!isSameOriginPost(request)) {
        return htmlResp(
          renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, error: 'Forbidden: cross-origin 2FA submission rejected.', siteConfig, uiLang }),
          403,
          { 'Cache-Control': 'no-store' }
        );
      }
      const ip = getClientIp(request, ctx);
      const ipRl = checkRateLimit(`2fa-ip:${ip}`, { maxRequests: 15, windowMs: 15 * 60 * 1000 });
      if (!ipRl.allowed) {
        return htmlResp(
          renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, error: 'Too many verification attempts. Please try again later.', siteConfig, uiLang }),
          429,
          { 'Retry-After': String(ipRl.retryAfterSec || 60), 'Cache-Control': 'no-store' }
        );
      }
      const pending = await peekAuthChallenge(ctx, { purpose: 'totp_pending', rawToken: pendingToken });
      if (!pending || !pending.user_id) {
        return redirectWithCookies(customLoginPath, [clearPending2FaCookie(isHttps)]);
      }
      const uidRl = checkRateLimit(`2fa-uid:${pending.user_id}`, { maxRequests: 8, windowMs: 15 * 60 * 1000 });
      if (!uidRl.allowed) {
        return htmlResp(
          renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, error: 'Too many verification attempts. Please try again later.', siteConfig, uiLang }),
          429,
          { 'Retry-After': String(Math.max(ipRl.retryAfterSec || 0, uidRl.retryAfterSec || 0)), 'Cache-Control': 'no-store' }
        );
      }
      const pf = await safeFormData(request);
      if (!pf.ok) {
        return htmlResp(
          renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, error: 'Invalid verification form.', siteConfig, uiLang }),
          400,
          { 'Cache-Control': 'no-store' }
        );
      }
      const rawCode = String(pf.form.get('totp_code') || '').trim();
      const targetUser = await ctx.db.first('SELECT id, role, is_active FROM users WHERE id = ?', [pending.user_id]);
      const totpRow = await ctx.db.first('SELECT secret_enc, enabled, recovery_hashes_json, last_used_step FROM user_totp WHERE user_id = ?', [pending.user_id]);
      if (!targetUser || targetUser.is_active === 0 || !totpRow || Number(totpRow.enabled) !== 1) {
        await consumeAuthChallenge(ctx, { purpose: 'totp_pending', rawToken: pendingToken });
        return redirectWithCookies(customLoginPath, [clearPending2FaCookie(isHttps)]);
      }

      const secret = await decryptSecret(totpRow.secret_enc, ctx.secrets.sessionSecret, {
        purpose: 'totp',
        aad: `user_totp:${pending.user_id}`,
        allowLegacyV1: true,
      });
      let verifiedOk = false;
      let nextStep = null;
      let nextRecoveryHashes = null;

      if (secret && /^\s*\d{3}[\s-]?\d{3}\s*$/.test(rawCode)) {
        const v = await verifyTotpCode(secret, rawCode, { lastUsedStep: totpRow.last_used_step });
        if (v.ok) {
          verifiedOk = true;
          nextStep = v.step;
        }
      }
      if (!verifiedOk && rawCode.length >= 6) {
        let hashes = [];
        try { hashes = JSON.parse(totpRow.recovery_hashes_json || '[]'); } catch {}
        const rec = await consumeRecoveryCode(hashes, rawCode, ctx.secrets.sessionSecret, pending.user_id);
        if (rec.matched) {
          verifiedOk = true;
          nextRecoveryHashes = rec.remainingHashes;
        }
      }

      if (!verifiedOk) {
        return htmlResp(
          renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, error: 'Invalid or already used verification code.', siteConfig, uiLang }),
          401,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Transparently upgrade legacy v1: TOTP secrets to HKDF v2: bound to user_id
      let upgradedSecretEnc = null;
      if (secret && typeof totpRow.secret_enc === 'string' && totpRow.secret_enc.startsWith('v1:')) {
        upgradedSecretEnc = await encryptSecret(secret, ctx.secrets.sessionSecret, {
          purpose: 'totp',
          aad: `user_totp:${pending.user_id}`,
        });
      }

      // Atomic CAS update BEFORE consuming pending token or issuing session (prevents parallel TOCTOU replay)
      if (nextStep !== null) {
        const upd = upgradedSecretEnc
          ? await ctx.db.run(
              "UPDATE user_totp SET last_used_step = ?, secret_enc = ?, updated_at = datetime('now') WHERE user_id = ? AND enabled = 1 AND last_used_step < ?",
              [nextStep, upgradedSecretEnc, pending.user_id, nextStep]
            )
          : await ctx.db.run(
              "UPDATE user_totp SET last_used_step = ?, updated_at = datetime('now') WHERE user_id = ? AND enabled = 1 AND last_used_step < ?",
              [nextStep, pending.user_id, nextStep]
            );
        if (!upd || Number(upd.changes || 0) !== 1) {
          return htmlResp(
            renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, error: 'Invalid or already used verification code.', siteConfig, uiLang }),
            401,
            { 'Cache-Control': 'no-store' }
          );
        }
      } else if (nextRecoveryHashes !== null) {
        const upd = upgradedSecretEnc
          ? await ctx.db.run(
              "UPDATE user_totp SET recovery_hashes_json = ?, secret_enc = ?, updated_at = datetime('now') WHERE user_id = ? AND enabled = 1 AND recovery_hashes_json = ?",
              [JSON.stringify(nextRecoveryHashes), upgradedSecretEnc, pending.user_id, totpRow.recovery_hashes_json]
            )
          : await ctx.db.run(
              "UPDATE user_totp SET recovery_hashes_json = ?, updated_at = datetime('now') WHERE user_id = ? AND enabled = 1 AND recovery_hashes_json = ?",
              [JSON.stringify(nextRecoveryHashes), pending.user_id, totpRow.recovery_hashes_json]
            );
        if (!upd || Number(upd.changes || 0) !== 1) {
          return htmlResp(
            renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, error: 'Invalid or already used verification code.', siteConfig, uiLang }),
            401,
            { 'Cache-Control': 'no-store' }
          );
        }
      }
      const consumed = await consumeAuthChallenge(ctx, { purpose: 'totp_pending', rawToken: pendingToken });
      if (!consumed) {
        return redirectWithCookies(customLoginPath, [clearPending2FaCookie(isHttps)]);
      }
      resetRateLimit(`2fa-uid:${pending.user_id}`);
      await ctx.db.run("UPDATE users SET last_login = datetime('now') WHERE id = ?", [pending.user_id]);
      const sessionCookie = await createSession(ctx, pending.user_id, isHttps, getSessionMeta(request, ctx));
      return redirectWithCookies(resolveLoginLandingPath(targetUser.role), [sessionCookie, clearPending2FaCookie(isHttps)]);
    }
    const pending = await peekAuthChallenge(ctx, { purpose: 'totp_pending', rawToken: pendingToken });
    if (!pending || !pending.user_id) {
      return redirectWithCookies(customLoginPath, [clearPending2FaCookie(isHttps)]);
    }
    const headers = { 'Cache-Control': 'no-store', ...(uiLangCookie ? { 'Set-Cookie': uiLangCookie } : {}) };
    return htmlResp(
      renderAuthPage({ mode: 'totp', loginAction: `${customLoginPath}/2fa`, backLoginUrl: customLoginPath, siteConfig, uiLang }),
      200,
      headers
    );
  }

  if (authPath === `${customLoginPath}/forgot-password`) {
    const { uiLang, setCookie: uiLangCookie } = resolveAuthUiLang(request, url, siteConfig, isHttps);
    const emailCfg = await getEmailConfig(ctx);
    const emailReady = isEmailEnabled(emailCfg);
    const baseHeaders = { 'Cache-Control': 'no-store', ...(uiLangCookie ? { 'Set-Cookie': uiLangCookie } : {}) };

    if (request.method === 'POST') {
      if (!isSameOriginPost(request)) {
        return htmlResp(
          renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: 'Forbidden: cross-origin submission rejected.', siteConfig, uiLang }),
          403,
          { 'Cache-Control': 'no-store' }
        );
      }
      const ip = getClientIp(request, ctx);
      const ipRl = checkRateLimit(`forgot-ip:${ip}`, { maxRequests: 8, windowMs: 15 * 60 * 1000 });
      if (!ipRl.allowed) {
        return htmlResp(
          renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: 'Too many recovery attempts. Please try again later.', siteConfig, uiLang }),
          429,
          { 'Retry-After': String(ipRl.retryAfterSec), 'Cache-Control': 'no-store' }
        );
      }
      const pf = await safeFormData(request);
      if (!pf.ok) {
        return htmlResp(
          renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: 'Invalid form submission.', siteConfig, uiLang }),
          400,
          { 'Cache-Control': 'no-store' }
        );
      }
      const recoveryType = String(pf.form.get('recovery_type') || 'email');
      const identifier = String(pf.form.get('identifier') || '').trim();

      if (recoveryType === 'recovery_code') {
        if (emailReady) {
          return htmlResp(
            renderAuthPage({
              mode: 'forgot',
              loginAction: `${customLoginPath}/forgot-password`,
              backLoginUrl: customLoginPath,
              emailEnabled: emailReady,
              error: 'Password reset via 2FA recovery code is disabled while email recovery is enabled. Use Email Recovery above or CLI recovery.',
              siteConfig,
              uiLang,
            }),
            403,
            { 'Cache-Control': 'no-store' }
          );
        }
        const recCode = String(pf.form.get('recovery_code') || '').trim();
        const newPw = String(pf.form.get('new_password') || '');
        const pwCheck = validatePasswordStrength(newPw);
        if (!identifier || !recCode || !pwCheck.ok) {
          return htmlResp(
            renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: !identifier || !recCode ? 'Account and recovery code are required.' : pwCheck.error, siteConfig, uiLang }),
            400,
            { 'Cache-Control': 'no-store' }
          );
        }
        const recAcctKey = `forgot-rec-acct:${ip}:${identifier.toLowerCase().slice(0, 64)}`;
        const acctRl = checkRateLimit(recAcctKey, { maxRequests: 8, windowMs: 15 * 60 * 1000 });
        if (!acctRl.allowed) {
          return htmlResp(
            renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: 'Too many recovery attempts. Please try again later.', siteConfig, uiLang }),
            429,
            { 'Retry-After': String(acctRl.retryAfterSec), 'Cache-Control': 'no-store' }
          );
        }
        const target = await ctx.db.first('SELECT id, is_active FROM users WHERE username = ? OR email = ?', [identifier, identifier]);
        const uidRecKey = target ? `forgot-rec-uid:${target.id}` : null;
        const uidRecRl = uidRecKey
          ? checkRateLimit(uidRecKey, { maxRequests: 50, windowMs: 15 * 60 * 1000 })
          : { allowed: true, retryAfterSec: 0 };
        if (!uidRecRl.allowed) {
          return htmlResp(
            renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: 'Too many recovery attempts. Please try again later.', siteConfig, uiLang }),
            429,
            { 'Retry-After': String(uidRecRl.retryAfterSec), 'Cache-Control': 'no-store' }
          );
        }
        const totpRow = target && target.is_active !== 0
          ? await ctx.db.first('SELECT enabled, recovery_hashes_json FROM user_totp WHERE user_id = ? AND enabled = 1', [target.id])
          : null;
        let hashes = [];
        try { hashes = JSON.parse(totpRow?.recovery_hashes_json || '[]'); } catch {}
        const rec = target && totpRow ? await consumeRecoveryCode(hashes, recCode, ctx.secrets.sessionSecret, target.id) : { matched: false };
        if (!rec.matched) {
          return htmlResp(
            renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: 'Invalid account or recovery code.', siteConfig, uiLang }),
            401,
            { 'Cache-Control': 'no-store' }
          );
        }
        const upd = await ctx.db.run(
          "UPDATE user_totp SET recovery_hashes_json = ?, updated_at = datetime('now') WHERE user_id = ? AND enabled = 1 AND recovery_hashes_json = ?",
          [JSON.stringify(rec.remainingHashes), target.id, totpRow.recovery_hashes_json]
        );
        if (!upd || Number(upd.changes || 0) !== 1) {
          return htmlResp(
            renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, error: 'Invalid account or recovery code.', siteConfig, uiLang }),
            401,
            { 'Cache-Control': 'no-store' }
          );
        }
        resetRateLimit(recAcctKey);
        if (uidRecKey) resetRateLimit(uidRecKey);
        const pwHash = await hashPassword(newPw);
        await ctx.db.batch([
          { sql: 'UPDATE users SET password_hash = ? WHERE id = ? AND is_active = 1', params: [pwHash, target.id] },
          { sql: 'DELETE FROM sessions WHERE user_id = ?', params: [target.id] },
          { sql: 'DELETE FROM api_tokens WHERE user_id = ?', params: [target.id] },
          { sql: 'DELETE FROM auth_challenges WHERE user_id = ?', params: [target.id] },
        ]);
        return redirect(`${customLoginPath}?reset=1`);
      }

      // Email reset link flow (strict anti-enumeration: async dispatch + constant confirmation)
      if (emailReady && identifier) {
        const target = await ctx.db.first('SELECT id, username, email, is_active FROM users WHERE username = ? OR email = ?', [identifier, identifier]);
        if (target && target.is_active !== 0 && target.email) {
          const uidIpRl = checkRateLimit(`forgot-email-uid:${target.id}:${ip}`, { maxRequests: 5, windowMs: 15 * 60 * 1000 });
          const uidGlobalRl = checkRateLimit(`forgot-email-global:${target.id}`, { maxRequests: 50, windowMs: 15 * 60 * 1000 });
          if (uidIpRl.allowed && uidGlobalRl.allowed) {
            let canonicalOrigin = url.origin;
            try { if (ctx.siteUrl) canonicalOrigin = new URL(ctx.siteUrl).origin; } catch {}
            const ch = await createAuthChallenge(ctx, { purpose: 'pw_reset', userId: target.id, ttlSeconds: 900 });
            const resetUrl = `${canonicalOrigin}${customLoginPath}/reset-password?token=${encodeURIComponent(ch.token)}`;
            const siteName = siteConfig.site_name || 'Vyplo';
            const sendPromise = sendTransactionalEmail(ctx, {
              to: target.email,
              subject: `${siteName} — Password Reset`,
              text: `Reset your ${siteName} password (valid 15 minutes):\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
              html: `<p>Reset your <strong>${escapeHtml(siteName)}</strong> password (valid 15 minutes):</p><p><a href="${escapeHtml(resetUrl)}">${escapeHtml(resetUrl)}</a></p>`,
            }).catch(() => {});
            if (ctx.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
              ctx.executionCtx.waitUntil(sendPromise);
            }
          }
        }
      }
      return htmlResp(
        renderAuthPage({
          mode: 'forgot',
          loginAction: `${customLoginPath}/forgot-password`,
          backLoginUrl: customLoginPath,
          emailEnabled: emailReady,
          info: t(uiLang, 'sec_forgot_sent_generic'),
          siteConfig,
          uiLang,
        }),
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    return htmlResp(
      renderAuthPage({ mode: 'forgot', loginAction: `${customLoginPath}/forgot-password`, backLoginUrl: customLoginPath, emailEnabled: emailReady, siteConfig, uiLang }),
      200,
      baseHeaders
    );
  }

  if (authPath === `${customLoginPath}/reset-password`) {
    const { uiLang, setCookie: uiLangCookie } = resolveAuthUiLang(request, url, siteConfig, isHttps);
    const baseHeaders = { 'Cache-Control': 'no-store', ...(uiLangCookie ? { 'Set-Cookie': uiLangCookie } : {}) };
    if (request.method === 'POST') {
      if (!isSameOriginPost(request)) {
        return htmlResp(
          renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, error: 'Forbidden: cross-origin submission rejected.', siteConfig, uiLang }),
          403,
          { 'Cache-Control': 'no-store' }
        );
      }
      const ip = getClientIp(request, ctx);
      const ipRl = checkRateLimit(`reset-ip:${ip}`, { maxRequests: 10, windowMs: 15 * 60 * 1000 });
      if (!ipRl.allowed) {
        return htmlResp(
          renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, error: 'Too many attempts. Please try again later.', siteConfig, uiLang }),
          429,
          { 'Retry-After': String(ipRl.retryAfterSec), 'Cache-Control': 'no-store' }
        );
      }
      const pf = await safeFormData(request);
      if (!pf.ok) {
        return htmlResp(renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, error: 'Invalid form submission.', siteConfig, uiLang }), 400, { 'Cache-Control': 'no-store' });
      }
      const token = String(pf.form.get('token') || '').trim();
      const newPw = String(pf.form.get('new_password') || '');
      const pwCheck = validatePasswordStrength(newPw);
      if (!token || !pwCheck.ok) {
        return htmlResp(renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, resetToken: token, error: !token ? 'Invalid reset token.' : pwCheck.error, siteConfig, uiLang }), 400, { 'Cache-Control': 'no-store' });
      }
      const ch = await consumeAuthChallenge(ctx, { purpose: 'pw_reset', rawToken: token });
      if (!ch || !ch.user_id) {
        return htmlResp(renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, error: 'Reset link expired or already used.', siteConfig, uiLang }), 400, { 'Cache-Control': 'no-store' });
      }
      const target = await ctx.db.first('SELECT id, is_active FROM users WHERE id = ?', [ch.user_id]);
      if (!target || target.is_active === 0) {
        return htmlResp(renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, error: 'Account unavailable.', siteConfig, uiLang }), 401, { 'Cache-Control': 'no-store' });
      }
      const pwHash = await hashPassword(newPw);
      await ctx.db.batch([
        { sql: 'UPDATE users SET password_hash = ? WHERE id = ? AND is_active = 1', params: [pwHash, ch.user_id] },
        { sql: 'DELETE FROM sessions WHERE user_id = ?', params: [ch.user_id] },
        { sql: 'DELETE FROM api_tokens WHERE user_id = ?', params: [ch.user_id] },
        { sql: 'DELETE FROM auth_challenges WHERE user_id = ?', params: [ch.user_id] },
      ]);
      return redirect(`${customLoginPath}?reset=1`);
    }
    const token = String(url.searchParams.get('token') || '').trim();
    const peek = token ? await peekAuthChallenge(ctx, { purpose: 'pw_reset', rawToken: token }) : null;
    const peekUser = peek?.user_id ? await ctx.db.first('SELECT id, is_active FROM users WHERE id = ?', [peek.user_id]) : null;
    if (!peek || !peekUser || peekUser.is_active === 0) {
      return htmlResp(renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, error: 'Reset link is invalid or expired.', siteConfig, uiLang }), 400, baseHeaders);
    }
    return htmlResp(renderAuthPage({ mode: 'reset', loginAction: `${customLoginPath}/reset-password`, backLoginUrl: customLoginPath, resetToken: token, siteConfig, uiLang }), 200, baseHeaders);
  }

  if (authPath === `${customLoginPath}/magic-link`) {
    const { uiLang, setCookie: uiLangCookie } = resolveAuthUiLang(request, url, siteConfig, isHttps);
    const emailCfg = await getEmailConfig(ctx);
    const emailReady = isEmailEnabled(emailCfg);
    const loginDemoMode = isDemoMode(ctx);
    const baseHeaders = { 'Cache-Control': 'no-store', ...(uiLangCookie ? { 'Set-Cookie': uiLangCookie } : {}) };

    if (request.method === 'POST') {
      if (!isSameOriginPost(request)) {
        return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Forbidden: cross-origin submission rejected.', siteConfig, uiLang }), 403, { 'Cache-Control': 'no-store' });
      }
      const ip = getClientIp(request, ctx);
      const ipRl = checkRateLimit(`magic-ip:${ip}`, { maxRequests: 8, windowMs: 15 * 60 * 1000 });
      if (!ipRl.allowed) {
        return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Too many sign-in link requests. Please try again later.', siteConfig, uiLang }), 429, { 'Retry-After': String(ipRl.retryAfterSec), 'Cache-Control': 'no-store' });
      }
      const pf = await safeFormData(request);
      if (!pf.ok) {
        return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Invalid form submission.', siteConfig, uiLang }), 400, { 'Cache-Control': 'no-store' });
      }
      const confirmToken = String(pf.form.get('confirm_token') || '').trim();
      if (confirmToken) {
        const ch = await consumeAuthChallenge(ctx, { purpose: 'magic_login', rawToken: confirmToken });
        if (!ch || !ch.user_id) {
          return htmlResp(renderAuthPage({ mode: 'magic-confirm', loginAction: `${customLoginPath}/magic-link`, backLoginUrl: customLoginPath, error: 'Sign-in link expired or already used.', siteConfig, uiLang }), 401, { 'Cache-Control': 'no-store' });
        }
        const target = await ctx.db.first('SELECT id, role, is_active FROM users WHERE id = ?', [ch.user_id]);
        if (!target || target.is_active === 0) {
          return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Account unavailable.', siteConfig, uiLang }), 401, { 'Cache-Control': 'no-store' });
        }
        const totpRow = await ctx.db.first('SELECT enabled FROM user_totp WHERE user_id = ? AND enabled = 1', [target.id]);
        if (totpRow && Number(totpRow.enabled) === 1) {
          const ch2 = await createAuthChallenge(ctx, { purpose: 'totp_pending', userId: target.id, ttlSeconds: 300 });
          const pendingCookie = buildPending2FaCookie(ch2.token, isHttps);
          return redirectWithCookies(`${customLoginPath}/2fa`, [pendingCookie]);
        }
        await ctx.db.run("UPDATE users SET last_login = datetime('now') WHERE id = ?", [target.id]);
        const cookie = await createSession(ctx, target.id, isHttps, getSessionMeta(request, ctx));
        return redirect(resolveLoginLandingPath(target.role), { 'Set-Cookie': cookie });
      }

      const identifier = String(pf.form.get('identifier') || '').trim();
      if (emailReady && identifier) {
        const target = await ctx.db.first('SELECT id, email, is_active FROM users WHERE username = ? OR email = ?', [identifier, identifier]);
        if (target && target.is_active !== 0 && target.email) {
          const uidIpRl = checkRateLimit(`magic-email-uid:${target.id}:${ip}`, { maxRequests: 5, windowMs: 15 * 60 * 1000 });
          const uidGlobalRl = checkRateLimit(`magic-email-global:${target.id}`, { maxRequests: 50, windowMs: 15 * 60 * 1000 });
          if (uidIpRl.allowed && uidGlobalRl.allowed) {
            let canonicalOrigin = url.origin;
            try { if (ctx.siteUrl) canonicalOrigin = new URL(ctx.siteUrl).origin; } catch {}
            const ch = await createAuthChallenge(ctx, { purpose: 'magic_login', userId: target.id, ttlSeconds: 900 });
            const magicUrl = `${canonicalOrigin}${customLoginPath}/magic-link?token=${encodeURIComponent(ch.token)}`;
            const siteName = siteConfig.site_name || 'Vyplo';
            const sendPromise = sendTransactionalEmail(ctx, {
              to: target.email,
              subject: `${siteName}: Sign-In Link`,
              text: `Sign in to ${siteName} (valid 15 minutes):\n${magicUrl}`,
              html: `<p>Click below to sign in to <strong>${escapeHtml(siteName)}</strong> (valid 15 minutes):</p><p><a href="${escapeHtml(magicUrl)}">${escapeHtml(magicUrl)}</a></p>`,
            }).catch(() => {});
            if (ctx.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
              ctx.executionCtx.waitUntil(sendPromise);
            }
          }
        }
      }
      return htmlResp(
        renderAuthPage({
          isSetup: false,
          loginAction: customLoginPath,
          emailEnabled: emailReady,
          demoMode: loginDemoMode,
          info: t(uiLang, 'sec_magic_sent_generic'),
          siteConfig,
          uiLang,
        }),
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    const token = String(url.searchParams.get('token') || '').trim();
    const peek = token ? await peekAuthChallenge(ctx, { purpose: 'magic_login', rawToken: token }) : null;
    if (!peek) {
      return htmlResp(renderAuthPage({ mode: 'magic-confirm', loginAction: `${customLoginPath}/magic-link`, backLoginUrl: customLoginPath, error: 'Sign-in link is invalid or expired.', siteConfig, uiLang }), 400, baseHeaders);
    }
    return htmlResp(renderAuthPage({ mode: 'magic-confirm', loginAction: `${customLoginPath}/magic-link`, backLoginUrl: customLoginPath, resetToken: token, siteConfig, uiLang }), 200, baseHeaders);
  }

  if (authPath === customLoginPath) {
    const { uiLang, setCookie: uiLangCookie } = resolveAuthUiLang(request, url, siteConfig, isHttps);
    const emailCfg = await getEmailConfig(ctx);
    const emailReady = isEmailEnabled(emailCfg);
    const loginDemoMode = isDemoMode(ctx);
    const extraLangHeaders = uiLangCookie ? { 'Set-Cookie': uiLangCookie } : {};
    const resetNotice = url.searchParams.get('reset') === '1' ? t(uiLang, 'sec_reset_success') : '';
    if (request.method === 'POST') {
      if (!isSameOriginPost(request)) {
        return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Forbidden: cross-origin login submission rejected.', siteConfig, uiLang }), 403);
      }
      const ip = getClientIp(request, ctx);
      const ipRl = checkRateLimit(`login-ip:${ip}`, { maxRequests: 20, windowMs: 15 * 60 * 1000 });
      if (!ipRl.allowed) {
        return htmlResp(
          renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Too many login attempts. Please try again later.', siteConfig, uiLang }),
          429,
          { 'Retry-After': String(ipRl.retryAfterSec) }
        );
      }
      const parsedForm = await safeFormData(request, 64 * 1024);
      if (!parsedForm.ok) {
        return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Invalid login request.', siteConfig, uiLang }), 400);
      }
      const form = parsedForm.form;
      const username = String(form.get('username') || '').trim();
      const password = String(form.get('password') || '');

      const user = await ctx.db.first('SELECT * FROM users WHERE username = ? OR email = ?', [username, username]);
      const acctKey = user ? `login-uid:${user.id}:${ip}` : `login-acct:${ip}:${username.toLowerCase().slice(0, 64)}`;
      const acctRl = checkRateLimit(acctKey, { maxRequests: 10, windowMs: 15 * 60 * 1000 });
      const globalUidKey = user ? `login-global-uid:${user.id}` : null;
      const globalUidRl = globalUidKey
        ? checkRateLimit(globalUidKey, { maxRequests: 50, windowMs: 15 * 60 * 1000 })
        : { allowed: true, retryAfterSec: 0 };
      if (!acctRl.allowed || !globalUidRl.allowed) {
        return htmlResp(
          renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Too many login attempts. Please try again later.', siteConfig, uiLang }),
          429,
          { 'Retry-After': String(Math.max(acctRl.retryAfterSec || 0, globalUidRl.retryAfterSec || 0)) }
        );
      }
      const pwValid = await verifyPassword(password, user?.password_hash || DUMMY_PBKDF2_HASH);
      if (!user || user.is_active === 0 || !pwValid) {
        return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, error: 'Invalid credentials.', siteConfig, uiLang }), 401);
      }
      resetRateLimit(acctKey);
      if (globalUidKey) resetRateLimit(globalUidKey);

      // If 2FA TOTP is enabled on this account, issue pending challenge cookie instead of session
      const totpRow = await ctx.db.first('SELECT enabled FROM user_totp WHERE user_id = ? AND enabled = 1', [user.id]);
      if (totpRow && Number(totpRow.enabled) === 1) {
        const ch = await createAuthChallenge(ctx, { purpose: 'totp_pending', userId: user.id, ttlSeconds: 300 });
        const pendingCookie = buildPending2FaCookie(ch.token, isHttps);
        return redirectWithCookies(`${customLoginPath}/2fa`, [pendingCookie]);
      }

      await ctx.db.run("UPDATE users SET last_login = datetime('now') WHERE id = ?", [user.id]);
      const cookie = await createSession(ctx, user.id, isHttps, getSessionMeta(request, ctx));
      return redirect(resolveLoginLandingPath(user.role), { 'Set-Cookie': cookie });
    }
    return htmlResp(renderAuthPage({ isSetup: false, loginAction: customLoginPath, emailEnabled: emailReady, demoMode: loginDemoMode, info: resetNotice, siteConfig, uiLang }), 200, extraLangHeaders);
  }

  if (path === '/api/admin/logout' && request.method === 'POST') {
    if (!isSameOriginPost(request)) {
      return jsonResp({ error: 'Forbidden: cross-origin logout rejected' }, 403);
    }
    const authUser = await getAuthenticatedUser(request, ctx);
    const clearCookie = await destroySession(request, ctx, isHttps);
    // Never disclose customLoginPath to unauthenticated callers
    return redirect(authUser ? customLoginPath : '/', { 'Set-Cookie': clearCookie });
  }

  if (path === '/api/admin/session' && request.method === 'GET') {
    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store, private',
      ...buildAdminSessionCorsHeaders(request),
    });
    applySecurityHeaders(headers, { isApi: true, isHttps });
    const authUser = await getAuthenticatedUser(request, ctx);
    if (!authUser) {
      return new Response(
        JSON.stringify({
          authenticated: false,
          user: null,
        }),
        { status: 200, headers }
      );
    }

    const sessIsEditorOrAdmin = authUser.role === 'admin' || authUser.role === 'editor';
    const sessAdmLang = getAdminLang(siteConfig);
    const sessPrimaryLang = LANGS.includes(siteConfig.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';

    const [pRow, cRow, lRow] = await Promise.all([
      ctx.db.first("SELECT COUNT(*) AS n FROM content WHERE post_type = 'post' AND status = 'published'").catch(() => null),
      sessIsEditorOrAdmin
        ? ctx.db.first("SELECT COUNT(*) AS n FROM comments WHERE status = 'pending'").catch(() => null)
        : Promise.resolve(null),
      sessIsEditorOrAdmin
        ? ctx.db.first("SELECT COUNT(*) AS n FROM leads WHERE status = 'new'").catch(() => null)
        : Promise.resolve(null),
    ]);

    let currentEntry = null;
    try {
      const reqPageId = Number(url.searchParams.get('page_id') || 0);
      const reqPathRaw = String(url.searchParams.get('path') || '').trim().slice(0, 300);
      let matchedRow = null;

      if (Number.isInteger(reqPageId) && reqPageId > 0) {
        matchedRow = await ctx.db.first(
          `SELECT c.id, c.post_type, c.status, c.template, c.author_id,
                  COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title,
                  COALESCE(ct.slug, ct_en.slug, (SELECT ct2.slug FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS slug
           FROM content c
           LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
           LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
           WHERE c.id = ? AND c.status != 'trash'`,
          [sessPrimaryLang, reqPageId]
        );
      } else if (reqPathRaw) {
        const cleanPath = reqPathRaw.split('?')[0].split('#')[0] || '/';
        const normalizedPath = cleanPath === '/' ? '/' : cleanPath.replace(/\/+$/, '');
        // 1. Check static-file:* pages first
        const candidateTemplates = [];
        if (normalizedPath === '/' || normalizedPath === '/index.html' || normalizedPath === '/index.htm') {
          candidateTemplates.push('static-file:index.html', 'static-file:index.htm');
        } else {
          const stripped = normalizedPath.replace(/^\/+/, '');
          if (/\.html?$/i.test(stripped)) {
            candidateTemplates.push(`static-file:${stripped}`);
          } else {
            candidateTemplates.push(
              `static-file:${stripped}/index.html`,
              `static-file:${stripped}/index.htm`,
              `static-file:${stripped}.html`,
              `static-file:${stripped}.htm`
            );
          }
        }
        if (candidateTemplates.length) {
          const ph = candidateTemplates.map(() => '?').join(',');
          matchedRow = await ctx.db.first(
            `SELECT c.id, c.post_type, c.status, c.template, c.author_id,
                    COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title,
                    COALESCE(ct.slug, ct_en.slug, (SELECT ct2.slug FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS slug
             FROM content c
             LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
             LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
             WHERE c.post_type = 'page' AND c.status != 'trash' AND c.template IN (${ph})
             LIMIT 1`,
            [sessPrimaryLang, ...candidateTemplates]
          );
        }
        // 2. Fallback to standard /{lang}/{slug} post/page match
        if (!matchedRow) {
          const mStd = normalizedPath.match(/^\/([a-z]{2})\/([^/]+)$/);
          if (mStd && LANGS.includes(mStd[1])) {
            let decodedSlug = mStd[2];
            try { decodedSlug = decodeURIComponent(mStd[2]); } catch {}
            matchedRow = await ctx.db.first(
              `SELECT c.id, c.post_type, c.status, c.template, c.author_id, ct.title, ct.slug
               FROM content c
               JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ? AND ct.slug = ?
               WHERE c.status != 'trash'
               LIMIT 1`,
              [mStd[1], decodedSlug]
            );
          }
        }
        // 3. Match configured post_url_pattern / page_url_pattern (e.g. /blog/{slug}, /blog/{category}/{slug}/)
        const matchPatternSlug = (rawPat, normPath) => {
          const cleanPat = String(rawPat || '').trim().replace(/\/+$/, '');
          if (!cleanPat || !cleanPat.includes('{slug}')) return null;
          const parts = cleanPat.split('/').filter(Boolean);
          const pathParts = normPath.split('/').filter(Boolean);
          if (parts.length !== pathParts.length) return null;
          let foundSlug = '';
          let foundLang = '';
          for (let i = 0; i < parts.length; i += 1) {
            const pSeg = parts[i];
            const uSeg = pathParts[i];
            if (pSeg === '{slug}') {
              try { foundSlug = decodeURIComponent(uSeg); } catch { foundSlug = uSeg; }
            } else if (pSeg === '{lang}') {
              foundLang = uSeg.toLowerCase();
            } else if (pSeg === '{category}') {
              continue;
            } else if (pSeg.toLowerCase() !== uSeg.toLowerCase()) {
              return null;
            }
          }
          return foundSlug ? { slug: foundSlug, lang: LANGS.includes(foundLang) ? foundLang : '' } : null;
        };
        if (!matchedRow && normalizedPath !== '/') {
          const patMatches = [
            { pat: siteConfig.post_url_pattern, pType: 'post' },
            { pat: siteConfig.page_url_pattern, pType: 'page' },
          ];
          for (const { pat, pType } of patMatches) {
            const hit = matchPatternSlug(pat, normalizedPath);
            if (!hit) continue;
            const lookupLang = hit.lang || sessPrimaryLang;
            matchedRow = await ctx.db.first(
              `SELECT c.id, c.post_type, c.status, c.template, c.author_id, ct.title, ct.slug
               FROM content c
               JOIN content_translations ct ON ct.content_id = c.id AND ct.slug = ?
               WHERE c.post_type = ? AND c.status != 'trash'
               ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END, c.id DESC
               LIMIT 1`,
              [hit.slug, pType, lookupLang]
            );
            if (matchedRow) break;
          }
        }
        // 4. Match single-segment root /{slug} (pages first, then posts — e.g. /mentions-legales, /about, root posts)
        if (!matchedRow && normalizedPath !== '/') {
          const mRoot = normalizedPath.match(/^\/([^/]+)$/);
          if (mRoot) {
            let decodedSlug = mRoot[1];
            try { decodedSlug = decodeURIComponent(mRoot[1]); } catch {}
            matchedRow = await ctx.db.first(
              `SELECT c.id, c.post_type, c.status, c.template, c.author_id, ct.title, ct.slug
               FROM content c
               JOIN content_translations ct ON ct.content_id = c.id AND ct.slug = ?
               WHERE c.status != 'trash'
               ORDER BY CASE WHEN c.post_type = 'page' THEN 0 ELSE 1 END,
                        CASE WHEN ct.lang = ? THEN 0 ELSE 1 END,
                        c.id DESC
               LIMIT 1`,
              [decodedSlug, sessPrimaryLang]
            );
          }
        }
        // 5. Match Custom Content Types / Collections (e.g. /docs, /docs/demarrer/creer-son-compte, /changelog)
        if (!matchedRow && normalizedPath !== '/') {
          const segs = normalizedPath.split('/').filter(Boolean);
          const firstSeg = (segs[0] || '').toLowerCase();
          if (/^[a-z][a-z0-9-]{1,48}$/.test(firstSeg)) {
            const colType = await ctx.db
              .first('SELECT id, slug, name FROM content_types WHERE slug = ? LIMIT 1', [firstSeg])
              .catch(() => null);
            if (colType && sessIsEditorOrAdmin) {
              currentEntry = {
                id: Number(colType.id),
                post_type: 'collection',
                collectionSlug: String(colType.slug),
                title: String(colType.name || colType.slug),
                slug: String(colType.slug),
                status: 'published',
                editUrl: `/admin/collections/${encodeURIComponent(colType.slug)}`,
                isStaticPage: false,
                staticPath: null,
                publicUrl: null,
              };
            }
          }
        }
      }

      if (matchedRow) {
        const canEditMatched =
          sessIsEditorOrAdmin || (authUser.role === 'author' && Number(matchedRow.author_id) === Number(authUser.id));
        if (canEditMatched) {
          const staticRel = parseStaticPageTemplate(matchedRow.template);
          currentEntry = {
            id: Number(matchedRow.id),
            post_type: matchedRow.post_type,
            title: String(matchedRow.title || ''),
            slug: String(matchedRow.slug || ''),
            status: String(matchedRow.status || 'draft'),
            editUrl: `/admin/${matchedRow.post_type === 'page' ? 'pages' : 'posts'}/edit/${matchedRow.id}`,
            isStaticPage: Boolean(staticRel),
            staticPath: staticRel || null,
            publicUrl: staticRel ? relPathToPublicUrl(staticRel) : null,
          };
        }
      }
    } catch {}

    return new Response(
      JSON.stringify({
        authenticated: true,
        user: { id: authUser.id, display_name: authUser.display_name, role: authUser.role },
        siteName: String(siteConfig.site_name || 'Vyplo'),
        siteMode: normalizeSiteMode(siteConfig.site_mode),
        adminLang: sessAdmLang,
        dir: sessAdmLang === 'ar' ? 'rtl' : 'ltr',
        counts: {
          newLeads: Number(lRow?.n || 0),
          pendingComments: Number(cRow?.n || 0),
          publishedPosts: Number(pRow?.n || 0),
        },
        currentEntry,
      }),
      { status: 200, headers }
    );
  }

  // 2. Require authenticated Admin session + Strict Same-Origin CSRF & RBAC
  const user = await getAuthenticatedUser(request, ctx);
  if (!user) {
    if (path.startsWith('/api/admin/')) return jsonResp({ error: 'Unauthorized' }, 401);
    if (customLoginPath !== '/admin/login') {
      return buildStealthNotFoundResponse();
    }
    return redirect(customLoginPath);
  }
  const isApi = path.startsWith('/api/admin/');
  if (isApi && !['GET', 'POST', 'HEAD'].includes(request.method)) {
    return jsonResp({ ok: false, error: 'Method Not Allowed' }, 405, { Allow: 'GET, POST' });
  }
  const demoMode = isDemoMode(ctx);
  if (request.method === 'POST' && isApi) {
    if (!isSameOriginPost(request)) {
      return jsonResp({ error: 'Forbidden: cross-origin or missing Origin/Referer on admin POST' }, 403);
    }
  }
  if (demoMode && !(path === '/api/admin/import/verify' && request.method === 'POST')) {
    const demoCheck = isDemoBlockedRoute(`${path}${url.search || ''}`, request.method);
    if (demoCheck.blocked) {
      const msg = demoCheck.reason || 'Action disabled in live Demo Mode (sandbox resets hourly).';
      if (path.startsWith('/api/')) {
        return jsonResp({ ok: false, error: msg }, 403);
      }
      return formErrorResp(request, '/admin', msg, 403);
    }
  }

  const isAdmin = user.role === 'admin';
  const isEditorOrAdmin = user.role === 'admin' || user.role === 'editor';
  const canWriteContent = ['admin', 'editor', 'author'].includes(user.role);

  let _navCounts = { publishedPosts: 0, pendingComments: 0, newLeads: 0 };
  if (!isApi && request.method === 'GET') {
    try {
      const [pRow, cRow, lRow] = await Promise.all([
        ctx.db.first("SELECT COUNT(*) AS n FROM content WHERE post_type = 'post' AND status = 'published'").catch(() => null),
        isEditorOrAdmin
          ? ctx.db.first("SELECT COUNT(*) AS n FROM comments WHERE status = 'pending'").catch(() => null)
          : Promise.resolve(null),
        isEditorOrAdmin
          ? ctx.db.first("SELECT COUNT(*) AS n FROM leads WHERE status = 'new'").catch(() => null)
          : Promise.resolve(null),
      ]);
      _navCounts = {
        publishedPosts: Number(pRow?.n || 0),
        pendingComments: Number(cRow?.n || 0),
        newLeads: Number(lRow?.n || 0),
      };
    } catch {}
  }
  const renderAdminShell = (opts) => _renderAdminShell({ navCounts: _navCounts, ...opts });

  async function maybeCreateAutoSlugRedirect(lang, oldSlug, newSlug, { postType = 'post', categorySlug = '' } = {}) {
    if (!isEditorOrAdmin) return;
    if (!oldSlug || !newSlug || oldSlug === newSlug) return;
    if (/[\/\[\]\u0000-\u001f\u007f\\]/.test(oldSlug) || /[\/\[\]\u0000-\u001f\u007f\\]/.test(newSlug)) return;
    const fromPath =
      resolveEntryPublicUrl(siteConfig, { postType, lang, slug: oldSlug, categorySlug }).displayPath ||
      `/${lang}/${encodeURIComponent(oldSlug)}`;
    const toPath =
      resolveEntryPublicUrl(siteConfig, { postType, lang, slug: newSlug, categorySlug }).displayPath ||
      `/${lang}/${encodeURIComponent(newSlug)}`;
    const check = validateRedirectRule({
      from_path: fromPath,
      to_path: toPath,
      status_code: 301,
      group_name: 'auto-slug',
      reservedPaths: [siteConfig.admin_login_path || '/admin/login'],
    });
    if (!check.ok) return;
    // Never allow auto-slug redirects to overwrite Admin-managed manual redirects
    const existingFrom = await ctx.db.first('SELECT source_type FROM redirects WHERE from_path = ?', [check.from_path]);
    if (existingFrom?.source_type === 'manual') return;
    // Remove only auto-created reverse redirects to prevent ping-pong loops without touching Admin manual redirects
    await ctx.db.run("DELETE FROM redirects WHERE from_path = ? AND source_type = 'auto'", [check.to_path]);
    await ctx.db.run(
      `INSERT INTO redirects (from_path, to_path, status_code, group_name, match_type, source_type, enabled)
       VALUES (?, ?, 301, 'auto-slug', 'exact', 'auto', 1)
       ON CONFLICT(from_path) DO UPDATE SET
         to_path = excluded.to_path, status_code = 301, group_name = 'auto-slug',
         match_type = 'exact', source_type = 'auto', enabled = 1
       WHERE redirects.source_type = 'auto'`,
      [check.from_path, check.to_path]
    );
  }

  // Strict RBAC route gate
  const adminOnlyPaths = [
    '/admin/users',
    '/admin/settings',
    '/admin/redirects',
    '/admin/connectors',
    '/admin/health',
    '/admin/audit-log',
    '/admin/content-types',
    '/admin/import',
    '/api/admin/users/',
    '/api/admin/settings/',
    '/api/admin/redirects/',
    '/api/admin/connectors/',
    '/api/admin/webhooks/',
    '/api/admin/content-types/',
    '/api/admin/audit-log/',
    '/api/admin/export',
    '/api/admin/import',
    '/api/admin/lang',
    '/api/admin/seo/pro',
    '/api/admin/seo/robots',
    '/api/admin/forms/delete',
    '/api/admin/forms/turnstile',
    '/api/admin/plugospeed/validate',
    '/api/admin/plugospeed/preload',
    '/api/admin/google/save',
    '/api/admin/google/disconnect',
  ];
  if (!isAdmin && adminOnlyPaths.some((p) => path === p || path.startsWith(p))) {
    return forbiddenResp(isApi);
  }
  const editorOnlyPaths = [
    '/admin/seo',
    '/admin/forms',
    '/admin/analytics',
    '/admin/categories',
    '/admin/tags',
    '/admin/sections',
    '/admin/menus',
    '/admin/widgets',
    '/admin/bylines',
    '/admin/comments',
    '/admin/leads',
    '/api/admin/seo/test-robots',
    '/api/admin/seo/indexnow/ping',
    '/api/admin/seo/check-keyword',
    '/api/admin/forms/save',
    '/api/admin/forms/list-json',
    '/api/admin/forms/embed-page',
    '/api/admin/plugospeed/score',
    '/api/admin/google/refresh',
    '/api/admin/google/inspect',
    '/api/admin/terms/',
    '/api/admin/sections/save',
    '/api/admin/sections/delete',
    '/api/admin/menus/',
    '/api/admin/widgets/',
    '/api/admin/bylines/',
    '/api/admin/comments/',
    '/api/admin/leads/',
    '/api/admin/pages/',
  ];
  if (!isEditorOrAdmin && editorOnlyPaths.some((p) => path === p || path.startsWith(p))) {
    return forbiddenResp(isApi);
  }
  const profileOnlyPaths = ['/admin/profile', '/admin/whats-new', '/api/admin/profile'];
  if (!canWriteContent && !profileOnlyPaths.some((p) => path === p || path.startsWith(p))) {
    return forbiddenResp(isApi);
  }

  // 3. API Endpoints
  if (path === '/api/admin/translate' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Outbound AI and translation connector actions are disabled in Demo Sandbox mode.' }, 403);
    }
    const transRl = checkRateLimit(`ai-trans:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!transRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many translation requests. Please try again later.' }, 429, {
        'Retry-After': String(transRl.retryAfterSec || 60),
      });
    }
    const parsed = await readBoundedJson(request, 512 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    try {
      const body = parsed.data;
      const sourceLang = LANGS.includes(body.sourceLang) ? body.sourceLang : (siteConfig.default_lang || siteConfig.primary_author_lang || 'en');
      const activeList = Array.isArray(siteConfig.languages)
        ? siteConfig.languages.filter((l) => LANGS.includes(l))
        : LANGS;
      const targets = body.targetLang && LANGS.includes(body.targetLang)
        ? [body.targetLang]
        : Array.isArray(body.targetLangs)
        ? [...new Set(body.targetLangs.filter((l) => LANGS.includes(l) && l !== sourceLang))]
        : activeList.filter((l) => l !== sourceLang);
      const results = {};
      const settled = await Promise.allSettled(
        targets.map(async (targetLang) => {
          const tr = await translateContent(ctx, body.source || {}, targetLang);
          if (tr && typeof tr.body_html === 'string') tr.body_html = sanitizeHtml(tr.body_html);
          return [targetLang, tr];
        })
      );
      for (const item of settled) {
        if (item.status === 'fulfilled') {
          results[item.value[0]] = item.value[1];
        }
      }
      if (!Object.keys(results).length && settled[0]?.status === 'rejected') {
        throw settled[0].reason;
      }
      return jsonResp({ ok: true, translations: results });
    } catch (err) {
      return jsonResp({ ok: false, error: sanitizeHttpErrorMessage(err, 'Translation failed.') }, 500);
    }
  }

  if (path === '/api/admin/ai/assist' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Outbound AI and translation connector actions are disabled in Demo Sandbox mode.' }, 403);
    }
    const aiRl = checkRateLimit(`ai-assist:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!aiRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many AI assist requests. Please try again later.' }, 429, {
        'Retry-After': String(aiRl.retryAfterSec || 60),
      });
    }
    const parsed = await readBoundedJson(request, 512 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    try {
      const body = parsed.data;
      const result = await runEditorAiAssist(ctx, {
        action: body.action,
        lang: body.lang || 'en',
        title: body.title || '',
        bodyText: body.bodyText || '',
      });
      if (result && typeof result.body_html === 'string') {
        result.body_html = sanitizeHtml(result.body_html);
      }
      return jsonResp({ ok: true, result });
    } catch (err) {
      return jsonResp({ ok: false, error: sanitizeHttpErrorMessage(err, 'AI assist failed.') }, 500);
    }
  }

  if (path === '/api/admin/connectors/save' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/connectors?tab=llms', pf.error, 400);
    const form = pf.form;
    const customUrl = String(form.get('custom_url') || '').trim();
    const ollamaUrl = String(form.get('ollama_url') || 'http://localhost:11434').trim();
    if (customUrl) {
      try { assertSafeExternalUrl(customUrl, { requireHttps: true }); } catch (err) {
        return formErrorResp(request, '/admin/connectors?tab=llms', `Invalid custom_url: ${err.message}`, 400);
      }
    }
    const allowLocalOllama =
      ctx.allowLocalOllama === true || (ctx.platform === 'node' && ctx.env?.ALLOW_LOCAL_OLLAMA === '1');
    const isOllamaLoopback = (raw) => {
      try {
        const p = new URL(raw);
        return (p.protocol === 'http:' || p.protocol === 'https:') && !p.username && !p.password && !p.search && !p.hash && ['localhost', '127.0.0.1', '[::1]'].includes(p.hostname.toLowerCase());
      } catch {
        return false;
      }
    };
    if (ollamaUrl) {
      const allowLoopbackNow = allowLocalOllama && isOllamaLoopback(ollamaUrl);
      const isDefaultUnselected = ollamaUrl === 'http://localhost:11434' && String(form.get('active_provider') || '') !== 'ollama';
      if (!allowLoopbackNow && !isDefaultUnselected) {
        try { assertSafeExternalUrl(ollamaUrl, { requireHttps: true }); } catch (err) {
          return formErrorResp(request, '/admin/connectors?tab=llms', `Invalid ollama_url (set ALLOW_LOCAL_OLLAMA=1 on self-hosted Node for localhost): ${err.message}`, 400);
        }
      }
    }
    const existing = (await getSetting(ctx, 'ai_connectors')) || {};
    const encryptAiField = async (field) => {
      if (form.get(`clear_${field}`) === '1' || form.get(`clear_${field}`) === 'true') {
        return '';
      }
      const submitted = String(form.get(field) || '').trim();
      const encKey = `${field}_enc`;
      if (submitted) {
        return await encryptSecret(submitted, ctx.secrets.sessionSecret, { purpose: 'ai', aad: `setting:ai_connectors:${field}` });
      }
      if (existing[encKey]) return existing[encKey];
      if (existing[field]) {
        return await encryptSecret(String(existing[field]), ctx.secrets.sessionSecret, { purpose: 'ai', aad: `setting:ai_connectors:${field}` });
      }
      return '';
    };
    const nextAiConfig = {
      active_provider: String(form.get('active_provider') || 'workers-ai'),
      gemini_key_enc: await encryptAiField('gemini_key'),
      gemini_model: String(form.get('gemini_model') || 'gemini-2.5-flash').trim(),
      openai_key_enc: await encryptAiField('openai_key'),
      openai_model: String(form.get('openai_model') || 'gpt-4o-mini').trim(),
      anthropic_key_enc: await encryptAiField('anthropic_key'),
      anthropic_model: String(form.get('anthropic_model') || 'claude-3-5-sonnet-latest').trim(),
      groq_key_enc: await encryptAiField('groq_key'),
      groq_model: String(form.get('groq_model') || 'llama-3.3-70b-versatile').trim(),
      openrouter_key_enc: await encryptAiField('openrouter_key'),
      openrouter_model: String(form.get('openrouter_model') || 'google/gemini-2.5-flash').trim(),
      deepseek_key_enc: await encryptAiField('deepseek_key'),
      deepseek_model: String(form.get('deepseek_model') || 'deepseek-chat').trim(),
      qwen_key_enc: await encryptAiField('qwen_key'),
      qwen_model: String(form.get('qwen_model') || 'qwen-plus').trim(),
      kimi_key_enc: await encryptAiField('kimi_key'),
      kimi_model: String(form.get('kimi_model') || 'moonshot-v1-8k').trim(),
      glm_key_enc: await encryptAiField('glm_key'),
      glm_model: String(form.get('glm_model') || 'glm-4-plus').trim(),
      custom_url: customUrl,
      custom_key_enc: await encryptAiField('custom_key'),
      custom_model: String(form.get('custom_model') || '').trim(),
      ollama_url: ollamaUrl,
      ollama_model: String(form.get('ollama_model') || 'llama3.2').trim(),
    };
    await setSetting(ctx, 'ai_connectors', nextAiConfig);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'connectors.ai.updated',
      resourceType: 'setting',
      resourceId: 'ai_connectors',
      details: { active_provider: nextAiConfig.active_provider },
    });
    return redirect('/admin/connectors?tab=llms');
  }

  if (path === '/api/admin/connectors/test' && request.method === 'POST') {
    try {
      const reply = await runAiPrompt(ctx, {
        systemPrompt: 'Reply with exactly: OK',
        userPrompt: 'Ping',
      });
      return jsonResp({ ok: true, reply: reply.slice(0, 80) });
    } catch (err) {
      return jsonResp({ ok: false, error: sanitizeHttpErrorMessage(err, 'Connector test failed.') }, 500);
    }
  }

  if (path === '/api/admin/connectors/email/save' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/connectors?tab=email', pf.error, 400);
    const form = pf.form;
    const provider = String(form.get('provider') || 'none');
    try {
      await saveEmailConfig(ctx, {
        provider,
        from_email: String(form.get('from_email') || ''),
        from_name: String(form.get('from_name') || 'Vyplo'),
        api_key: String(form.get('api_key') || ''),
        clear_api_key: form.get('clear_api_key') === '1',
        webhook_url: String(form.get('webhook_url') || ''),
      });
    } catch (err) {
      return formErrorResp(request, '/admin/connectors?tab=email', err.message || 'Invalid email connector settings', 400);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'connectors.email.updated',
      resourceType: 'setting',
      resourceId: 'email_config',
      details: { provider },
    });
    return redirect('/admin/connectors?tab=email&saved=1');
  }

  if (path === '/api/admin/connectors/email/test' && request.method === 'POST') {
    const siteName = siteConfig.site_name || 'Vyplo';
    const res = await sendTransactionalEmail(ctx, {
      to: user.email,
      subject: `${siteName} — Email Connector Test`,
      text: `Your ${siteName} email connector is working properly.`,
      html: `<p>Your <strong>${escapeHtml(siteName)}</strong> email connector is working properly.</p>`,
    });
    return jsonResp(res, res.ok ? 200 : 400, { 'Cache-Control': 'no-store' });
  }

  if (path === '/api/admin/connectors/plugospeed/save' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/connectors?tab=plugospeed', pf.error, 400);
    const form = pf.form;
    try {
      await savePlugoSpeedConfig(ctx, {
        enabled: form.get('enabled') === '1',
        api_url: String(form.get('api_url') || ''),
        license_key: String(form.get('license_key') || ''),
        clear_license_key: form.get('clear_license_key') === '1',
        webp_on_upload: form.get('webp_on_upload') === '1',
        purge_on_publish: form.get('purge_on_publish') === '1',
        target_format: String(form.get('target_format') || 'webp'),
        delay_js_enabled: form.get('delay_js_enabled') === '1',
        ...(form.has('delay_script_url') ? { delay_script_url: String(form.get('delay_script_url') || '') } : {}),
      });
    } catch (err) {
      return formErrorResp(request, '/admin/connectors?tab=plugospeed', err.message || 'Invalid PlugoSPEED settings', 400);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'connectors.plugospeed.updated',
      resourceType: 'setting',
      resourceId: 'plugospeed_config',
      details: { enabled: form.get('enabled') === '1' },
    });
    return redirect('/admin/connectors?tab=plugospeed&saved=1');
  }

  // ---------- Lot 8F: PlugoSPEED v2 Cloud License, Sitemap Preload & PageSpeed Score ----------

  if (path === '/api/admin/plugospeed/validate' && request.method === 'POST') {
    const res = await validatePlugoSpeedLicense(ctx);
    return jsonResp(res, res.ok ? 200 : 400);
  }

  if (path === '/api/admin/plugospeed/preload' && request.method === 'POST') {
    const siteBase = String(ctx.siteUrl || url.origin).replace(/\/+$/, '');
    let sitemapUrl = `${siteBase}/sitemap.xml`;
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 8 * 1024);
      if (parsed.ok && parsed.data?.sitemap_url) {
        sitemapUrl = String(parsed.data.sitemap_url).trim();
      }
    } else if (ct.includes('multipart/form-data') || ct.includes('application/x-www-form-urlencoded')) {
      const pf = await safeFormData(request, 8 * 1024);
      if (pf.ok && pf.form.get('sitemap_url')) {
        sitemapUrl = String(pf.form.get('sitemap_url')).trim();
      }
    }
    const res = await preloadPlugoSpeedSitemap(ctx, sitemapUrl);
    return jsonResp(res, res.ok ? 200 : 400);
  }

  if (path === '/api/admin/plugospeed/score' && request.method === 'GET') {
    const strategy = String(url.searchParams.get('strategy') || 'mobile').toLowerCase() === 'desktop' ? 'desktop' : 'mobile';
    const rawTarget = String(url.searchParams.get('url') || '').trim();
    let scoreCtx = ctx;
    if (rawTarget) {
      try {
        const parsedTarget = new URL(rawTarget);
        const expectedOrigin = new URL(ctx.siteUrl || url.origin).origin;
        if ((parsedTarget.protocol === 'http:' || parsedTarget.protocol === 'https:') && parsedTarget.origin === expectedOrigin) {
          scoreCtx = { ...ctx, siteUrl: parsedTarget.toString() };
        }
      } catch {}
    }
    const res = await fetchPlugoSpeedScore(scoreCtx, strategy);
    return jsonResp(res, res.ok ? 200 : 400);
  }

  // ---------- Google Search Console & GA4 API Connector ----------

  if (path === '/api/admin/google/save' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Google API connector actions are disabled in Demo Sandbox mode.' }, 403);
    }
    const backUrl = '/admin/settings?tab=analytics';
    const asJson = wantsJson(request);
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let saJsonRaw = '';
    let gscProperty = '';
    let ga4PropertyId = '';
    let gscAccountIndex;
    let clearCredentials = false;

    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 64 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status || 400);
      const data = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : {};
      saJsonRaw =
        typeof data.sa_json === 'string'
          ? data.sa_json
          : data.sa_json && typeof data.sa_json === 'object'
          ? JSON.stringify(data.sa_json)
          : '';
      gscProperty = String(data.gsc_property ?? '');
      ga4PropertyId = String(data.ga4_property_id ?? '');
      if (data.gsc_account_index !== undefined) gscAccountIndex = data.gsc_account_index;
      clearCredentials = data.clear_credentials === true || data.clear_credentials === 1 || data.clear_credentials === '1';
    } else {
      const pf = await safeFormData(request, 64 * 1024);
      if (!pf.ok) {
        return asJson
          ? jsonResp({ ok: false, error: pf.error }, pf.status || 400)
          : formErrorResp(request, backUrl, pf.error, pf.status || 400);
      }
      const form = pf.form;
      const saFile = form.get('sa_json_file');
      if (saFile && typeof saFile === 'object' && typeof saFile.text === 'function' && Number(saFile.size || 0) > 0) {
        if (Number(saFile.size) > 16384) {
          const msg = 'Service Account JSON file exceeds 16 KB limit.';
          return asJson ? jsonResp({ ok: false, error: msg }, 400) : formErrorResp(request, backUrl, msg, 400);
        }
        saJsonRaw = await saFile.text();
      } else {
        saJsonRaw = String(form.get('sa_json') || '');
      }
      gscProperty = String(form.get('gsc_property') || '');
      ga4PropertyId = String(form.get('ga4_property_id') || '');
      if (form.has('gsc_account_index')) gscAccountIndex = String(form.get('gsc_account_index') || '');
      clearCredentials = form.get('clear_credentials') === '1';
    }

    try {
      const res = await saveGoogleApiConfig(ctx, {
        saJsonRaw,
        gscProperty,
        ga4PropertyId,
        ...(gscAccountIndex !== undefined ? { gscAccountIndex } : {}),
        clearCredentials,
      });
      if (!res || res.ok === false) {
        const errMsg = sanitizeHttpErrorMessage({ message: res?.error }, 'Invalid Google API configuration.');
        const statusCode = Number.isInteger(res?.status) && res.status >= 400 && res.status < 600 ? res.status : 400;
        return asJson ? jsonResp({ ok: false, error: errMsg }, statusCode) : formErrorResp(request, backUrl, errMsg, statusCode);
      }
      await logAuditEvent(ctx, {
        actor: user,
        action: 'google_api.updated',
        resourceType: 'setting',
        resourceId: GOOGLE_API_CONFIG_KEY,
        details: {
          has_sa_json: Boolean(saJsonRaw && saJsonRaw.trim()),
          clear_credentials: Boolean(clearCredentials),
          has_gsc_property: Boolean(gscProperty.trim()),
          has_ga4_property_id: Boolean(ga4PropertyId.trim()),
        },
      });
      if (asJson) {
        return jsonResp({ ok: true, status: res.status || (await getGoogleApiPublicStatus(ctx)) });
      }
      return redirect(`${backUrl}&saved=1`);
    } catch (err) {
      const errMsg = sanitizeHttpErrorMessage(err, 'Invalid Google API configuration.');
      return asJson ? jsonResp({ ok: false, error: errMsg }, 400) : formErrorResp(request, backUrl, errMsg, 400);
    }
  }

  if (path === '/api/admin/google/disconnect' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Google API connector actions are disabled in Demo Sandbox mode.' }, 403);
    }
    const backUrl = '/admin/settings?tab=analytics';
    const asJson = wantsJson(request);
    try {
      const res = await disconnectGoogleApi(ctx);
      if (res && res.ok === false) {
        const errMsg = sanitizeHttpErrorMessage({ message: res.error }, 'Failed to disconnect Google API.');
        const statusCode = Number.isInteger(res.status) && res.status >= 400 && res.status < 600 ? res.status : 400;
        return asJson ? jsonResp({ ok: false, error: errMsg }, statusCode) : formErrorResp(request, backUrl, errMsg, statusCode);
      }
      await logAuditEvent(ctx, {
        actor: user,
        action: 'google_api.disconnected',
        resourceType: 'setting',
        resourceId: GOOGLE_API_CONFIG_KEY,
      });
      if (asJson) return jsonResp({ ok: true });
      return redirect(`${backUrl}&saved=1`);
    } catch (err) {
      const errMsg = sanitizeHttpErrorMessage(err, 'Failed to disconnect Google API.');
      return asJson ? jsonResp({ ok: false, error: errMsg }, 500) : formErrorResp(request, backUrl, errMsg, 500);
    }
  }

  if (path === '/api/admin/google/refresh' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Google API connector actions are disabled in Demo Sandbox mode.' }, 403);
    }
    const gRefRl = checkRateLimit(`google-refresh:${user.id}`, { maxRequests: 30, windowMs: 10 * 60 * 1000 });
    if (!gRefRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many Google refresh requests. Please try again later.' }, 429, {
        'Retry-After': String(gRefRl.retryAfterSec || 60),
      });
    }
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    const asJson = wantsJson(request);
    let rawDays = url.searchParams.get('days');
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 8 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status || 400);
      if (parsed.data && typeof parsed.data === 'object' && parsed.data.days !== undefined) {
        rawDays = parsed.data.days;
      }
    } else if (ct.includes('multipart/form-data') || ct.includes('application/x-www-form-urlencoded')) {
      const pf = await safeFormData(request, 8 * 1024);
      if (pf.ok && pf.form.has('days')) {
        rawDays = pf.form.get('days');
      }
    }
    const parsedDays = Number(rawDays);
    const days = [7, 28, 90].includes(parsedDays) ? parsedDays : 7;
    try {
      const res = await fetchGoogleDashboardReport(ctx, { days, forceRefresh: true });
      const isOk = Boolean(res && res.ok !== false);
      if (asJson) {
        const statusCode = isOk
          ? 200
          : Number.isInteger(res?.status) && res.status >= 400 && res.status < 600
          ? res.status
          : 400;
        return jsonResp(res && typeof res === 'object' ? res : { ok: isOk }, statusCode);
      }
      if (!isOk && wantsBrowserRedirect(request)) {
        const errMsg = sanitizeHttpErrorMessage({ message: res?.error }, 'Failed to refresh Google Analytics report.');
        return formErrorResp(request, `/admin/analytics?days=${days}`, errMsg, res?.status || 400);
      }
      return redirect(`/admin/analytics?days=${days}`);
    } catch (err) {
      const errMsg = sanitizeHttpErrorMessage(err, 'Failed to refresh Google Analytics report.');
      if (asJson) return jsonResp({ ok: false, error: errMsg }, 400);
      return wantsBrowserRedirect(request)
        ? formErrorResp(request, `/admin/analytics?days=${days}`, errMsg, 400)
        : redirect(`/admin/analytics?days=${days}`);
    }
  }

  if (path === '/api/admin/google/inspect' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Google API connector actions are disabled in Demo Sandbox mode.' }, 403);
    }
    const gInspRl = checkRateLimit(`google-inspect:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!gInspRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many URL inspection requests. Please try again later.' }, 429, {
        'Retry-After': String(gInspRl.retryAfterSec || 60),
      });
    }
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let targetUrl = '';
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 8 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status || 400);
      targetUrl = String(parsed.data?.url ?? '').trim();
    } else if (ct.includes('multipart/form-data') || ct.includes('application/x-www-form-urlencoded')) {
      const pf = await safeFormData(request, 8 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      targetUrl = String(pf.form.get('url') ?? '').trim();
    } else {
      targetUrl = String(url.searchParams.get('url') ?? '').trim();
    }
    if (!targetUrl) {
      return jsonResp({ ok: false, error: 'URL is required.' }, 400);
    }
    try {
      const res = await inspectGoogleUrl(ctx, targetUrl);
      const isOk = Boolean(res && res.ok !== false);
      const statusCode = isOk
        ? 200
        : Number.isInteger(res?.status) && res.status >= 400 && res.status < 600
        ? res.status
        : 400;
      return jsonResp(res && typeof res === 'object' ? res : { ok: isOk }, statusCode);
    } catch (err) {
      return jsonResp({ ok: false, error: sanitizeHttpErrorMessage(err, 'Failed to inspect URL.') }, 400);
    }
  }

  // ---------- Lot 8E: SEO & GEO Pro Hub APIs ----------

  if (path === '/api/admin/seo/pro' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    const isJson = ct.includes('application/json');
    let rawBody = {};
    if (isJson) {
      const parsed = await readBoundedJson(request, 128 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      rawBody = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    } else {
      const pf = await safeFormData(request, 128 * 1024);
      if (!pf.ok) return formErrorResp(request, '/admin/seo', pf.error, 400);
      for (const [k, v] of pf.form.entries()) {
        if (typeof v === 'string') rawBody[k] = v;
      }
    }

    const action = String(rawBody.action || '').trim().toLowerCase();
    if (action === 'regenerate_key') {
      const newKey = generateIndexNowKey();
      const config = await saveSeoProConfig(ctx, { indexnow_key: newKey });
      await logAuditEvent(ctx, {
        actor: user,
        action: 'seo_pro.indexnow_key_regenerated',
        resourceType: 'settings',
        resourceId: 'seo_pro_config',
      });
      if (!isJson && wantsBrowserRedirect(request)) {
        return redirect('/admin/seo?tab=indexnow&saved=1');
      }
      return jsonResp({ ok: true, config, indexnow_key: config.indexnow_key });
    }

    const { section, patch } = buildSeoProPatch(rawBody, {
      isFormData: !isJson,
      section: String(rawBody.section || url.searchParams.get('section') || ''),
    });
    const config = await saveSeoProConfig(ctx, patch);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'seo_pro.updated',
      resourceType: 'settings',
      resourceId: section,
    });
    if (!isJson && wantsBrowserRedirect(request)) {
      return redirect(`/admin/seo?tab=${encodeURIComponent(section)}&saved=1`);
    }
    let llmsPreview;
    if (section === 'geo') {
      const effectiveSiteUrl = String(ctx.siteUrl || url.origin).replace(/\/+$/, '');
      llmsPreview = await buildLlmsPreview(ctx, { siteConfig, seoPro: config, seoGlobal, siteUrl: effectiveSiteUrl });
    }
    return jsonResp(llmsPreview !== undefined ? { ok: true, config, llmsPreview } : { ok: true, config });
  }

  if (path === '/api/admin/seo/robots' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    const isJson = ct.includes('application/json');
    let robotsTxt = '';
    if (isJson) {
      const parsed = await readBoundedJson(request, 64 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      robotsTxt = String(parsed.data?.robots_txt ?? parsed.data?.robotsTxt ?? '').slice(0, 16000);
    } else {
      const pf = await safeFormData(request, 64 * 1024);
      if (!pf.ok) return formErrorResp(request, '/admin/seo?tab=robots', pf.error, 400);
      robotsTxt = String(pf.form.get('robots_txt') ?? '').slice(0, 16000);
    }
    await setSetting(ctx, 'seo_global', {
      ...seoGlobal,
      robots_txt: robotsTxt,
    });
    await logAuditEvent(ctx, {
      actor: user,
      action: 'seo_pro.robots_updated',
      resourceType: 'settings',
      resourceId: 'seo_global',
    });
    if (!isJson && wantsBrowserRedirect(request)) {
      return redirect('/admin/seo?tab=robots&saved=1');
    }
    return jsonResp({ ok: true, robots_txt: robotsTxt });
  }

  if (path === '/api/admin/seo/test-robots' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let targetUrl = '/';
    let userAgent = '*';
    let robotsTxt = null;
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 64 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      targetUrl = String(parsed.data?.url || '/').trim() || '/';
      userAgent = String(parsed.data?.userAgent ?? parsed.data?.user_agent ?? '*').trim() || '*';
      if (parsed.data?.robotsTxt !== undefined || parsed.data?.robots_txt !== undefined) {
        robotsTxt = String(parsed.data?.robotsTxt ?? parsed.data?.robots_txt ?? '');
      }
    } else {
      const pf = await safeFormData(request, 64 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      targetUrl = String(pf.form.get('url') || '/').trim() || '/';
      userAgent = String(pf.form.get('userAgent') ?? pf.form.get('user_agent') ?? '*').trim() || '*';
      if (pf.form.has('robotsTxt') || pf.form.has('robots_txt')) {
        robotsTxt = String(pf.form.get('robotsTxt') ?? pf.form.get('robots_txt') ?? '');
      }
    }
    let effectiveTxt = robotsTxt;
    if (effectiveTxt === null) {
      const [seoProCfg, staticBlogCfg] = await Promise.all([
        getSeoProConfig(ctx).catch(() => null),
        getSetting(ctx, 'static_blog_config').catch(() => null),
      ]);
      effectiveTxt = buildEffectiveRobotsTxt(String(seoGlobal?.robots_txt || ''), {
        allowIndexing: seoGlobal?.allow_indexing !== false,
        aiCrawlers: seoProCfg?.ai_crawlers,
        geoEnabled: seoProCfg?.modules?.geo !== false,
        siteUrl: String(ctx.siteUrl || url.origin).replace(/\/+$/, ''),
        isBuiltInFrontendEnabled: normalizeSiteMode(siteConfig?.site_mode, 'fullstack') === 'fullstack',
        frontendUrl: siteConfig?.frontend_url || '',
        staticBlogDir: staticBlogCfg?.blogDir || '',
      });
    }
    const result = testRobotsTxt(effectiveTxt, targetUrl, userAgent);
    return jsonResp({ ok: true, ...result });
  }

  if (path === '/api/admin/seo/indexnow/ping' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Outbound IndexNow search engine pings are disabled in Demo Sandbox mode.' }, 403);
    }
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let rawUrls = [];
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 32 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      rawUrls = parsed.data?.urls ?? [];
    } else {
      const pf = await safeFormData(request, 32 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      rawUrls = pf.form.get('urls') || '';
    }
    const urlList = (Array.isArray(rawUrls) ? rawUrls : String(rawUrls || '').split(/[\r\n]+/))
      .map((u) => String(u || '').trim())
      .filter(Boolean)
      .slice(0, 100);
    if (!urlList.length) {
      return jsonResp({ ok: false, error: 'At least one URL is required' }, 400);
    }
    const pingRes = await pingIndexNow(ctx, urlList);
    const logs = await loadIndexNowLogs(ctx, 25);
    return jsonResp({
      ok: Boolean(pingRes.ok),
      submitted: Number(pingRes.submitted || 0),
      status: Number(pingRes.status || 0),
      error: String(pingRes.error || ''),
      reason: String(pingRes.reason || ''),
      results: pingRes,
      result: pingRes,
      logs,
    });
  }

  if (path === '/api/admin/seo/check-keyword' && request.method === 'GET') {
    const keyword = String(url.searchParams.get('keyword') || url.searchParams.get('q') || '').trim();
    const excludeIdRaw = Number(url.searchParams.get('exclude_id') || 0);
    const excludeId = Number.isInteger(excludeIdRaw) && excludeIdRaw > 0 ? excludeIdRaw : 0;
    const reqLang = String(url.searchParams.get('lang') || '').trim().toLowerCase();
    if (keyword.length < 2) {
      return jsonResp({ ok: true, duplicate: false, matches: [] });
    }
    const where = ["LOWER(TRIM(ct.focus_keyword)) = LOWER(TRIM(?))", "c.status != 'trash'"];
    const params = [keyword];
    if (excludeId > 0) {
      where.push('c.id != ?');
      params.push(excludeId);
    }
    if (reqLang && LANGS.includes(reqLang)) {
      where.push('ct.lang = ?');
      params.push(reqLang);
    }
    const rows = await ctx.db.all(
      `SELECT c.id, c.post_type, c.status, ct.lang, ct.title, ct.slug, ct.focus_keyword
       FROM content_translations ct
       JOIN content c ON c.id = ct.content_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.id DESC LIMIT 10`,
      params
    );
    return jsonResp({ ok: true, duplicate: rows.length > 0, matches: rows });
  }

  // ---------- Lot 8C: Visual Form Builder APIs ----------

  if (path === '/api/admin/forms/save' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    const isJson = ct.includes('application/json');
    let payload = {};
    if (isJson) {
      const parsed = await readBoundedJson(request, 256 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    } else {
      const pf = await safeFormData(request, 256 * 1024);
      if (!pf.ok) return formErrorResp(request, '/admin/forms', pf.error, 400);
      const form = pf.form;
      payload = {
        id: form.get('id') || undefined,
        title: String(form.get('title') || ''),
        slug: String(form.get('slug') || ''),
        submit_label: String(form.get('submit_label') || 'Submit'),
        confirmation_type: String(form.get('confirmation_type') || 'message'),
        confirmation_message: String(form.get('confirmation_message') || ''),
        confirmation_redirect: String(form.get('confirmation_redirect') || ''),
        fields_json: form.get('fields_json') ?? form.get('fields') ?? '[]',
        email_rules_json: form.get('email_rules_json') ?? form.get('email_rules') ?? '[]',
        is_active: form.get('is_active') === '1' || form.get('is_active') === 'true',
      };
    }
    if (demoMode) {
      const hasRulesInput =
        Object.hasOwn(payload, 'email_rules') || Object.hasOwn(payload, 'email_rules_json');
      if (hasRulesInput) {
        let rawRules = payload.email_rules !== undefined ? payload.email_rules : payload.email_rules_json;
        let parsedRules = [];
        let malformed = false;
        if (Array.isArray(rawRules)) {
          parsedRules = rawRules;
        } else if (typeof rawRules === 'string' && rawRules.trim()) {
          try {
            const p = JSON.parse(rawRules);
            if (Array.isArray(p)) parsedRules = p;
            else malformed = true;
          } catch {
            malformed = true;
          }
        }
        let changed = malformed || parsedRules.length > 0;
        if (payload.id && !malformed) {
          const existingForm = await ctx.db
            .first('SELECT email_rules_json FROM forms WHERE id = ?', [Number(payload.id)])
            .catch(() => null);
          if (existingForm) {
            changed = existingForm.email_rules_json !== JSON.stringify(parsedRules);
          }
        }
        if (changed) {
          const msg = 'Email rules cannot be added or modified in Demo Sandbox mode.';
          if (!isJson && wantsBrowserRedirect(request)) {
            return formErrorResp(request, '/admin/forms', msg, 403);
          }
          return jsonResp({ ok: false, error: msg }, 403);
        }
      }
    }
    const saved = await saveForm(ctx, payload);
    if (!saved.ok) {
      if (!isJson && wantsBrowserRedirect(request)) {
        return formErrorResp(request, '/admin/forms', saved.error || 'Failed to save form', 400);
      }
      return jsonResp({ ok: false, error: saved.error || 'Failed to save form' }, 400);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: payload.id ? 'form.updated' : 'form.created',
      resourceType: 'form',
      resourceId: String(saved.form?.id || ''),
      details: { slug: saved.form?.slug || '', title: saved.form?.title || '' },
    });
    if (!isJson && wantsBrowserRedirect(request)) {
      return redirect(`/admin/forms?id=${saved.form.id}&saved=1`);
    }
    return jsonResp({ ok: true, form: saved.form });
  }

  if (path === '/api/admin/forms/delete' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    const isJson = ct.includes('application/json');
    let formId = 0;
    if (isJson) {
      const parsed = await readBoundedJson(request, 16 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      formId = Number(parsed.data?.id || 0);
    } else {
      const pf = await safeFormData(request, 16 * 1024);
      if (!pf.ok) return formErrorResp(request, '/admin/forms', pf.error, 400);
      formId = Number(pf.form.get('id') || 0);
    }
    const del = await deleteForm(ctx, formId);
    if (!del.ok) {
      if (!isJson && wantsBrowserRedirect(request)) {
        return formErrorResp(request, '/admin/forms', del.error || 'Form not found', del.error ? 400 : 404);
      }
      return jsonResp({ ok: false, error: del.error || 'Form not found' }, del.error ? 400 : 404);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'form.deleted',
      resourceType: 'form',
      resourceId: String(formId),
    });
    if (!isJson && wantsBrowserRedirect(request)) {
      return redirect('/admin/forms');
    }
    return jsonResp({ ok: true, deleted_id: formId });
  }

  if (path === '/api/admin/forms/list-json' && request.method === 'GET') {
    const forms = await listForms(ctx);
    return jsonResp({
      ok: true,
      forms: forms.map((f) => ({
        id: f.id,
        slug: f.slug,
        title: f.title,
        is_active: f.is_active,
        field_count: Array.isArray(f.fields) ? f.fields.length : 0,
        fields: Array.isArray(f.fields)
          ? f.fields.slice(0, 12).map((fld) => ({
              name: String(fld.name || ''),
              label: String(fld.label || fld.name || ''),
              type: String(fld.type || 'text'),
              required: Boolean(fld.required),
            }))
          : [],
      })),
    });
  }

  if (path === '/api/admin/forms/turnstile' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Turnstile configuration is disabled in Demo Mode.' }, 403);
    }
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let payload = {};
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 16 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    } else {
      const pf = await safeFormData(request, 16 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      payload = {
        enabled: pf.form.get('enabled') === '1' || pf.form.get('enabled') === 'true',
        site_key: String(pf.form.get('site_key') || ''),
        secret_key: String(pf.form.get('secret_key') || ''),
        clear_secret: pf.form.get('clear_secret') === '1' || pf.form.get('clear_secret') === 'true',
      };
    }
    const wantsEnable =
      payload.enabled === true || payload.enabled === 1 || payload.enabled === '1' || payload.enabled === 'true';
    const wantsClear =
      payload.clear_secret === true ||
      payload.clear_secret === 1 ||
      payload.clear_secret === '1' ||
      payload.clear_secret === 'true';
    const submittedSiteKey = String(payload.site_key || '').trim();
    const submittedSecretKey = String(payload.secret_key || '').trim();
    if (wantsEnable) {
      if (wantsClear && !submittedSecretKey) {
        return jsonResp(
          { ok: false, error: 'Cannot enable Turnstile while clearing the secret key without providing a new secret.' },
          400
        );
      }
      const curTs = await getTurnstileConfig(ctx);
      const effSiteKey = submittedSiteKey || curTs.site_key || '';
      const effSecretKey = submittedSecretKey || (curTs.has_corrupt_secret ? '' : curTs.secret_key) || '';
      if (!effSiteKey || !effSecretKey) {
        return jsonResp({ ok: false, error: 'Both Site Key and a valid Secret Key are required to enable Turnstile.' }, 400);
      }
    }
    const saved = await saveTurnstileConfig(ctx, {
      enabled: wantsEnable,
      site_key: submittedSiteKey,
      secret_key: submittedSecretKey,
      clear_secret: wantsClear,
    });
    await logAuditEvent(ctx, {
      actor: user,
      action: 'forms.turnstile.updated',
      resourceType: 'setting',
      resourceId: 'turnstile_config',
      details: { enabled: saved.enabled, has_secret: saved.has_secret },
    });
    return jsonResp({
      ok: true,
      enabled: saved.enabled,
      site_key: saved.site_key,
      has_secret: saved.has_secret,
    });
  }

  if (path === '/api/admin/forms/embed-page' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let payload = {};
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 32 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    } else {
      const pf = await safeFormData(request, 32 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      payload = {
        slug: String(pf.form.get('slug') || ''),
        mode: String(pf.form.get('mode') || ''),
        page_id: pf.form.get('page_id'),
        new_title: String(pf.form.get('new_title') || ''),
      };
    }
    const form = await getFormBySlug(ctx, String(payload.slug || ''));
    if (!form) {
      return jsonResp({ ok: false, error: 'Form not found' }, 404);
    }
    const mode = String(payload.mode || '').trim().toLowerCase();
    const primaryLang = LANGS.includes(siteConfig.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';
    const shortcodeTag = `[vyplo-form slug="${form.slug}"]`;
    const shortcodeBlock = `<p>${shortcodeTag}</p>`;

    if (mode === 'existing') {
      const pageId = Number(payload.page_id || 0);
      if (!Number.isInteger(pageId) || pageId <= 0) {
        return jsonResp({ ok: false, error: 'Please select a valid page' }, 400);
      }
      const pageRow = await ctx.db.first(
        `SELECT c.id, c.template, t.slug, t.body_html
         FROM content c
         JOIN content_translations t ON t.content_id = c.id AND t.lang = ?
         WHERE c.id = ? AND c.post_type = 'page' AND c.status != 'trash' AND c.template NOT LIKE 'static-file:%'
         LIMIT 1`,
        [primaryLang, pageId]
      );
      if (!pageRow) {
        return jsonResp({ ok: false, error: 'Selected page not found' }, 404);
      }
      const existingBody = String(pageRow.body_html || '');
      const alreadyEmbedded = existingBody.includes(shortcodeTag);
      const nextBody = alreadyEmbedded
        ? existingBody
        : existingBody.trim()
        ? `${existingBody.trimEnd()}\n${shortcodeBlock}`
        : shortcodeBlock;
      if (!alreadyEmbedded) {
        await ctx.db.run(
          'UPDATE content_translations SET body_html = ?, body_text = ? WHERE content_id = ? AND lang = ?',
          [nextBody, stripHtmlToText(nextBody), pageId, primaryLang]
        );
        await ctx.db.run("UPDATE content SET updated_at = datetime('now') WHERE id = ?", [pageId]);
        await logAuditEvent(ctx, {
          actor: user,
          action: 'form.embedded_in_page',
          resourceType: 'content',
          resourceId: String(pageId),
          details: { form_slug: form.slug, page_slug: pageRow.slug },
        });
      }
      const embedPageRel = parseStaticPageTemplate(pageRow.template);
      const embedViewUrl =
        resolveEntryPublicUrl(siteConfig, {
          postType: 'page',
          lang: primaryLang,
          slug: pageRow.slug,
          staticPublicUrl: embedPageRel ? relPathToPublicUrl(embedPageRel) : '',
        }).href || `/${primaryLang}/${pageRow.slug}`;
      return jsonResp({
        ok: true,
        already_embedded: alreadyEmbedded,
        page_id: pageId,
        edit_url: `/admin/pages/edit/${pageId}`,
        view_url: embedViewUrl,
      });
    }

    if (mode === 'create') {
      const rawTitle = String(payload.new_title || form.title || 'Contact').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);
      const pageTitle = rawTitle || form.title || 'Form Page';
      const ins = await ctx.db.run(
        `INSERT INTO content (post_type, status, is_pillar, author_id, parent_id, menu_order, template, published_at, created_at, updated_at)
         VALUES ('page', 'published', 0, ?, NULL, 0, 'default', datetime('now'), datetime('now'), datetime('now'))`,
        [user.id]
      );
      const newPageId = Number(ins.lastRowId);
      const uniqueSlug = await resolveUniqueContentSlug(ctx, primaryLang, pageTitle, newPageId);
      await ctx.db.run(
        `INSERT INTO content_translations
           (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description, focus_keyword, robots_index, robots_follow, robots_noimageindex, canonical_url)
         VALUES (?, ?, ?, ?, '', '', ?, ?, ?, '', '', 1, 1, 0, '')`,
        [newPageId, primaryLang, uniqueSlug, pageTitle, shortcodeBlock, stripHtmlToText(shortcodeBlock), pageTitle]
      );
      await logAuditEvent(ctx, {
        actor: user,
        action: 'form.created_page',
        resourceType: 'content',
        resourceId: String(newPageId),
        details: { form_slug: form.slug, page_slug: uniqueSlug, title: pageTitle },
      });
      const createdViewUrl =
        resolveEntryPublicUrl(siteConfig, {
          postType: 'page',
          lang: primaryLang,
          slug: uniqueSlug,
        }).href || `/${primaryLang}/${uniqueSlug}`;
      return jsonResp({
        ok: true,
        page_id: newPageId,
        edit_url: `/admin/pages/edit/${newPageId}`,
        view_url: createdViewUrl,
      });
    }

    return jsonResp({ ok: false, error: 'Invalid mode: expected "existing" or "create"' }, 400);
  }

  if (path === '/api/admin/webhooks/create' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/connectors?tab=webhooks', pf.error, 400);
    const form = pf.form;
    const targetUrl = String(form.get('url') || '').trim();
    try {
      assertSafeExternalUrl(targetUrl, { requireHttps: true });
    } catch (err) {
      return formErrorResp(request, '/admin/connectors?tab=webhooks', `Invalid webhook URL: ${err.message}`, 400);
    }
    const hooks = (await getSetting(ctx, 'webhooks')) || [];
    const hookId = 'wh_' + randomBase64Url(12);
    const rawSecret = String(form.get('secret') || '').trim();
    const secretEnc = rawSecret
      ? await encryptSecret(rawSecret, ctx.secrets.sessionSecret, { purpose: 'webhook', aad: `webhook:${hookId}` })
      : '';
    const rawCollection = String(form.get('collection') || '').trim().toLowerCase().replace(/[^a-z0-9-_*]/g, '').slice(0, 50);
    hooks.push({
      id: hookId,
      name: String(form.get('name') || 'Webhook').trim().slice(0, 100),
      url: targetUrl,
      secret_enc: secretEnc,
      collection: rawCollection && rawCollection !== '*' ? rawCollection : '*',
      events: form.getAll('events').map(String),
      enabled: true,
    });
    await setSetting(ctx, 'webhooks', hooks);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'webhook.created',
      resourceType: 'webhook',
      resourceId: hookId,
      details: { name: String(form.get('name') || 'Webhook').slice(0, 80), collection: rawCollection || '*' },
    });
    return redirect('/admin/connectors?tab=webhooks');
  }

  if (path === '/api/admin/webhooks/delete' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/connectors?tab=webhooks', pf.error, 400);
    const form = pf.form;
    const id = String(form.get('id') || '');
    const hooks = ((await getSetting(ctx, 'webhooks')) || []).filter((h) => h.id !== id);
    await setSetting(ctx, 'webhooks', hooks);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'webhook.deleted',
      resourceType: 'webhook',
      resourceId: id.slice(0, 80),
    });
    return redirect('/admin/connectors?tab=webhooks');
  }

  if (path === '/api/admin/export' && request.method === 'GET') {
    const expRl = checkRateLimit(`admin-export:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!expRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many export requests. Please try again later.' }, 429, {
        'Retry-After': String(expRl.retryAfterSec || 60),
      });
    }
    const [
      content,
      translations,
      terms,
      termTranslations,
      contentTerms,
      menus,
      redirects,
      sections,
      widgetAreas,
      bylines,
      contentTypes,
      collectionItems,
      settings,
    ] = await Promise.all([
      ctx.db.all('SELECT * FROM content'),
      ctx.db.all('SELECT * FROM content_translations'),
      ctx.db.all('SELECT * FROM terms'),
      ctx.db.all('SELECT * FROM term_translations'),
      ctx.db.all('SELECT * FROM content_terms'),
      ctx.db.all('SELECT * FROM menus'),
      ctx.db.all('SELECT * FROM redirects'),
      ctx.db.all('SELECT * FROM sections'),
      ctx.db.all('SELECT * FROM widget_areas'),
      ctx.db.all('SELECT * FROM bylines'),
      ctx.db.all('SELECT * FROM content_types'),
      ctx.db.all('SELECT * FROM collection_items'),
      ctx.db.all(
        "SELECT key, value_json, updated_at FROM settings WHERE key IN ('site_config', 'seo_global', 'seo_pro_config', 'homepage_config', 'customizer_published', 'customizer_draft')"
      ),
    ]);
    const safeSettings = settings
      .filter((s) => s && typeof s.key === 'string' && !REDACTED_BACKUP_SETTING_KEYS.has(s.key))
      .map((s) => {
        if (s.key !== 'site_config' && s.key !== 'seo_pro_config') return s;
        try {
          const obj = JSON.parse(s.value_json || '{}');
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            if (s.key === 'site_config') {
              const {
                admin_login_path: _redactedLoginPath,
                google_api_config: _redactedGoogleCfg,
                google_api_cache: _redactedGoogleCache,
                ...cleanCfg
              } = obj;
              return { ...s, value_json: JSON.stringify(cleanCfg) };
            }
            const { indexnow_key: _redactedIndexNowKey, ...cleanSeoPro } = obj;
            return { ...s, value_json: JSON.stringify(cleanSeoPro) };
          }
        } catch {}
        return s;
      });
    const typeSlugById = new Map(contentTypes.map((ct) => [ct.id, ct.slug]));
    const portableItems = collectionItems.map((ci) => ({
      ...ci,
      type_slug: typeSlugById.get(ci.type_id) || '',
    }));
    await logAuditEvent(ctx, {
      actor: user,
      action: 'backup.exported',
      resourceType: 'backup',
      resourceId: 'full',
    });
    return new Response(
      JSON.stringify(
        {
          schema_version: 2,
          cms: 'vyplo',
          exported_at: new Date().toISOString(),
          secrets_excluded: true,
          content,
          translations,
          terms,
          term_translations: termTranslations,
          content_terms: contentTerms,
          menus,
          redirects,
          sections,
          widget_areas: widgetAreas,
          bylines,
          content_types: contentTypes,
          collection_items: portableItems,
          settings: safeSettings,
        },
        null,
        2
      ),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="vyplo-backup.json"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      }
    );
  }

  if (path === '/api/admin/import' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    const wantsJson = ctHeader.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json');
    let parsed = null;

    if (ctHeader.includes('application/json')) {
      const rJson = await readBoundedJson(request, MAX_BACKUP_BYTES);
      if (!rJson.ok) return jsonResp({ ok: false, error: rJson.error }, rJson.status);
      parsed = rJson.data;
    } else {
      const pf = await safeFormData(request, MAX_BACKUP_BYTES + 256 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      const file = pf.form.get('backup');
      if (!file || typeof file.text !== 'function') {
        return jsonResp({ ok: false, error: 'Backup JSON file is required' }, 400);
      }
      if (typeof file.size === 'number' && file.size > MAX_BACKUP_BYTES) {
        return jsonResp({ ok: false, error: 'Backup file exceeds 10 MB limit' }, 413);
      }
      const rawText = await file.text();
      if (rawText.length > MAX_BACKUP_BYTES) {
        return jsonResp({ ok: false, error: 'Backup file exceeds 10 MB limit' }, 413);
      }
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return jsonResp({ ok: false, error: 'Invalid backup JSON file' }, 400);
      }
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResp({ ok: false, error: 'Invalid backup structure' }, 400);
    }

    const imported = await importBackupPayload(ctx, parsed, { userId: user.id, siteConfig });
    await logAuditEvent(ctx, {
      actor: user,
      action: 'import.backup',
      resourceType: 'backup',
      resourceId: 'full',
      details: imported,
    });

    if (wantsJson) return jsonResp({ ok: true, imported });
    return redirect('/admin/import?tab=backup&imported=1');
  }

  if (path === '/api/admin/import/wxr' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    let xmlText = '';
    let targetLang = resolveImportLang('', siteConfig);
    let dryRun = false;
    let createRedirects = true;
    let downloadMedia = false;

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, MAX_WXR_BYTES + 256 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      xmlText = String(parsed.data.xml || '');
      if (utf8ByteLength(xmlText) > MAX_WXR_BYTES) {
        return jsonResp({ ok: false, error: 'WXR file exceeds 10 MB limit' }, 413);
      }
      targetLang = resolveImportLang(parsed.data.lang, siteConfig);
      dryRun = getJsonFlag(parsed.data, 'dryRun', 'dry_run', false);
      createRedirects = getJsonFlag(parsed.data, 'createRedirects', 'create_redirects', true);
      downloadMedia = getJsonFlag(parsed.data, 'downloadMedia', 'download_media', false);
    } else {
      const pf = await safeFormData(request, MAX_WXR_BYTES + 256 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      const file = pf.form.get('wxr');
      if (!file || typeof file.text !== 'function') {
        return jsonResp({ ok: false, error: 'WordPress WXR .xml file is required' }, 400);
      }
      if (typeof file.size === 'number' && file.size > MAX_WXR_BYTES) {
        return jsonResp({ ok: false, error: 'WXR file exceeds 10 MB limit' }, 413);
      }
      xmlText = await file.text();
      if (utf8ByteLength(xmlText) > MAX_WXR_BYTES) {
        return jsonResp({ ok: false, error: 'WXR file exceeds 10 MB limit' }, 413);
      }
      targetLang = resolveImportLang(pf.form.get('lang'), siteConfig);
      dryRun = getFormFlag(pf.form, 'dry_run', 'dryRun', false);
      createRedirects = getFormFlag(pf.form, 'create_redirects', 'createRedirects', true);
      downloadMedia = getFormFlag(pf.form, 'download_media', 'downloadMedia', false);
    }

    const parsedWxr = parseWxrXml(xmlText);
    if (!parsedWxr.ok) return jsonResp({ ok: false, error: parsedWxr.error }, 400);

    const result = await importWxrIntoDb(ctx, parsedWxr, {
      lang: targetLang,
      authorId: user.id,
      dryRun,
      createRedirects,
      downloadMedia,
    });
    if (!result.ok) return jsonResp(result, 400);

    if (!dryRun) {
      await logAuditEvent(ctx, {
        actor: user,
        action: 'import.wxr',
        resourceType: 'content',
        resourceId: 'bulk',
        details: {
          lang: targetLang,
          posts: result.importedPosts || 0,
          pages: result.importedPages || 0,
          seoPreserved: result.seoPreserved || 0,
          schemasPreserved: result.schemasPreserved || 0,
          mediaDownloaded: result.mediaDownloaded || 0,
          redirectsCreated: result.redirectsCreated || 0,
        },
      });
    }

    return jsonResp(
      {
        ...result,
        ok: true,
        dryRun: Boolean(result.dryRun ?? dryRun),
        dry_run: Boolean(result.dry_run ?? dryRun),
        counts: result.counts || parsedWxr.counts,
        imported: result.imported || {
          posts: result.importedPosts || 0,
          pages: result.importedPages || 0,
          categories: result.importedCategories || 0,
          tags: result.importedTags || 0,
          comments: result.importedComments || 0,
          seo: result.seoPreserved || 0,
          schemas: result.schemasPreserved || 0,
          media: result.mediaDownloaded || 0,
          redirects: result.redirectsCreated || 0,
        },
        preview: result.preview || (Array.isArray(result.manifest) ? result.manifest.slice(0, 10) : []),
        seoPreserved: result.seoPreserved || 0,
        schemasPreserved: result.schemasPreserved || 0,
        mediaDownloaded: result.mediaDownloaded || 0,
        mediaFailed: result.mediaFailed || 0,
        redirectsPlanned: result.redirectsPlanned || 0,
        redirectsCreated: result.redirectsCreated || 0,
        slugConflicts: Array.isArray(result.slugConflicts) ? result.slugConflicts : [],
        manifest: Array.isArray(result.manifest) ? result.manifest : [],
      },
      200
    );
  }

  // Lot 9A: Owner-Authenticated WordPress REST API v2 Migration (Admin only, CSRF, DEMO_MODE blocked)
  if (path === '/api/admin/import/wp-rest' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    let siteUrl = '';
    let username = '';
    let appPassword = '';
    let targetLang = resolveImportLang('', siteConfig);
    let limit = 50;
    let dryRun = false;
    let createRedirects = true;
    let downloadMedia = false;

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, 64 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      const d = parsed.data;
      siteUrl = String(d.siteUrl ?? d.site_url ?? '').trim();
      username = String(d.username ?? '').trim();
      appPassword = String(d.appPassword ?? d.app_password ?? '').trim();
      targetLang = resolveImportLang(d.lang, siteConfig);
      if (d.limit !== undefined && d.limit !== null && d.limit !== '') {
        const num = Number(d.limit);
        if (Number.isFinite(num)) limit = Math.max(1, Math.min(100, Math.trunc(num)));
      }
      dryRun = getJsonFlag(d, 'dryRun', 'dry_run', false);
      createRedirects = getJsonFlag(d, 'createRedirects', 'create_redirects', true);
      downloadMedia = getJsonFlag(d, 'downloadMedia', 'download_media', false);
    } else {
      const pf = await safeFormData(request, 64 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      siteUrl = String(pf.form.get('siteUrl') ?? pf.form.get('site_url') ?? '').trim();
      username = String(pf.form.get('username') ?? '').trim();
      appPassword = String(pf.form.get('appPassword') ?? pf.form.get('app_password') ?? '').trim();
      targetLang = resolveImportLang(pf.form.get('lang'), siteConfig);
      const rawLimit = pf.form.get('limit');
      if (rawLimit !== null && rawLimit !== '') {
        const num = Number(rawLimit);
        if (Number.isFinite(num)) limit = Math.max(1, Math.min(100, Math.trunc(num)));
      }
      dryRun = getFormFlag(pf.form, 'dry_run', 'dryRun', false);
      createRedirects = getFormFlag(pf.form, 'create_redirects', 'createRedirects', true);
      downloadMedia = getFormFlag(pf.form, 'download_media', 'downloadMedia', false);
    }

    const res = await fetchAndImportWordPressRest(ctx, {
      siteUrl,
      username,
      appPassword,
      lang: targetLang,
      limit,
      dryRun,
      downloadMedia,
      createRedirects,
      authorId: user.id,
    });

    if (!dryRun && res.ok) {
      await logAuditEvent(ctx, {
        actor: user,
        action: 'import.wp_rest',
        resourceType: 'content',
        resourceId: 'bulk',
        details: {
          siteUrl: res.siteUrl || '',
          posts: res.importedPosts || 0,
          pages: res.importedPages || 0,
        },
      });
    }

    return jsonResp(res, res.ok ? 200 : 400);
  }

  if (path === '/api/admin/content-types/save' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 128 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const rawId = data.id ? Number(data.id) : null;
    if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
      return jsonResp({ ok: false, error: 'Invalid content type id' }, 400);
    }
    const check = validateContentTypeSchema(data);
    if (!check.ok) return jsonResp({ ok: false, error: check.error }, 400);
    const sc = check.schema;

    if (rawId) {
      const existing = await ctx.db.first('SELECT id FROM content_types WHERE id = ?', [rawId]);
      if (!existing) return jsonResp({ ok: false, error: 'Content type not found' }, 404);
      const clash = await ctx.db.first('SELECT id FROM content_types WHERE slug = ? AND id != ?', [sc.slug, rawId]);
      if (clash) return jsonResp({ ok: false, error: `Slug "${sc.slug}" is already used by another collection` }, 409);
      await ctx.db.run(
        `UPDATE content_types SET slug = ?, name = ?, singular_name = ?, description = ?, fields_json = ?, public_archive = ?, updated_at = datetime('now') WHERE id = ?`,
        [sc.slug, sc.name, sc.singular_name, sc.description, JSON.stringify(sc.fields), sc.public_archive, rawId]
      );
      const updated = await ctx.db.first('SELECT * FROM content_types WHERE id = ?', [rawId]);
      await logAuditEvent(ctx, {
        actor: user,
        action: 'content_type.updated',
        resourceType: 'content_type',
        resourceId: String(rawId),
        details: { slug: sc.slug, public_archive: sc.public_archive },
      });
      return jsonResp({ ok: true, content_type: { ...updated, fields: sc.fields } }, 200);
    }

    const clash = await ctx.db.first('SELECT id FROM content_types WHERE slug = ?', [sc.slug]);
    if (clash) return jsonResp({ ok: false, error: `Collection slug "${sc.slug}" already exists` }, 409);
    const ins = await ctx.db.run(
      `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [sc.slug, sc.name, sc.singular_name, sc.description, JSON.stringify(sc.fields), sc.public_archive]
    );
    const created = await ctx.db.first('SELECT * FROM content_types WHERE id = ?', [ins.lastRowId]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'content_type.created',
      resourceType: 'content_type',
      resourceId: String(ins.lastRowId),
      details: { slug: sc.slug, public_archive: sc.public_archive },
    });
    return jsonResp({ ok: true, content_type: { ...created, fields: sc.fields } }, 201);
  }

  if (path === '/api/admin/content-types/delete' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const id = Number(parsed.data.id);
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid content type id' }, 400);
    const existing = await ctx.db.first('SELECT id, slug FROM content_types WHERE id = ?', [id]);
    if (!existing) return jsonResp({ ok: false, error: 'Content type not found' }, 404);
    await ctx.db.run('DELETE FROM content_types WHERE id = ?', [id]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'content_type.deleted',
      resourceType: 'content_type',
      resourceId: String(id),
      details: { slug: existing.slug || '' },
    });
    return jsonResp({ ok: true, deleted_id: id });
  }

  if (path === '/api/admin/collections/item/save' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 512 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const body = parsed.data;
    const typeId = Number(body.type_id);
    if (!Number.isInteger(typeId) || typeId <= 0) {
      return jsonResp({ ok: false, error: 'Valid type_id is required' }, 400);
    }
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE id = ?', [typeId]);
    if (!ct) return jsonResp({ ok: false, error: 'Collection not found' }, 404);

    const rawId = body.id ? Number(body.id) : null;
    if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
      return jsonResp({ ok: false, error: 'Invalid item id' }, 400);
    }
    const title = String(body.title || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 240);
    if (!title) return jsonResp({ ok: false, error: 'Title is required' }, 400);
    const status = ['published', 'draft', 'trash'].includes(body.status) ? body.status : 'draft';
    const fields = parseFieldsJson(ct.fields_json);
    const dataCheck = validateCollectionItemData(fields, body.data || {});
    if (!dataCheck.ok) return jsonResp({ ok: false, error: dataCheck.error }, 400);

    if (rawId) {
      const existing = await ctx.db.first('SELECT * FROM collection_items WHERE id = ? AND type_id = ?', [rawId, ct.id]);
      if (user.role === 'author' && (!existing || existing.author_id !== user.id)) {
        return forbiddenResp(true);
      }
      if (!existing) return jsonResp({ ok: false, error: 'Collection item not found' }, 404);
      const uniqueSlug = await resolveUniqueCollectionSlug(ctx, ct.id, body.slug || title, rawId);
      const publishedAt =
        status === 'published' && !existing.published_at
          ? new Date().toISOString().replace('T', ' ').slice(0, 19)
          : existing.published_at;
      await ctx.db.run(
        `UPDATE collection_items SET slug = ?, title = ?, status = ?, data_json = ?, published_at = ?, updated_at = datetime('now') WHERE id = ?`,
        [uniqueSlug, title, status, JSON.stringify(dataCheck.data), publishedAt, rawId]
      );
      const updated = await ctx.db.first('SELECT * FROM collection_items WHERE id = ?', [rawId]);
      await logAuditEvent(ctx, {
        actor: user,
        action: 'collection_item.updated',
        resourceType: ct.slug,
        resourceId: String(rawId),
        details: { slug: uniqueSlug, status },
      });
      await dispatchWebhooks(ctx, status === 'published' ? 'content.published' : 'content.updated', {
        id: rawId,
        collection: ct.slug,
        post_type: ct.slug,
        slug: uniqueSlug,
        status,
      });
      return jsonResp({ ok: true, item: { ...updated, data: dataCheck.data } }, 200);
    }

    const uniqueSlug = await resolveUniqueCollectionSlug(ctx, ct.id, body.slug || title);
    const publishedAt = status === 'published' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null;
    const ins = await ctx.db.run(
      `INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [ct.id, uniqueSlug, title, status, JSON.stringify(dataCheck.data), user.id, publishedAt]
    );
    const created = await ctx.db.first('SELECT * FROM collection_items WHERE id = ?', [ins.lastRowId]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'collection_item.created',
      resourceType: ct.slug,
      resourceId: String(ins.lastRowId),
      details: { slug: uniqueSlug, status },
    });
    await dispatchWebhooks(ctx, status === 'published' ? 'content.published' : 'content.created', {
      id: ins.lastRowId,
      collection: ct.slug,
      post_type: ct.slug,
      slug: uniqueSlug,
      status,
    });
    return jsonResp({ ok: true, item: { ...created, data: dataCheck.data } }, 201);
  }

  if (path === '/api/admin/collections/item/delete' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const id = Number(parsed.data.id);
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid item id' }, 400);
    const existing = await ctx.db.first(
      `SELECT ci.id, ci.author_id, ci.slug, ci.type_id, ct.slug AS collection_slug
       FROM collection_items ci
       JOIN content_types ct ON ct.id = ci.type_id
       WHERE ci.id = ?`,
      [id]
    );
    if (user.role === 'author' && (!existing || existing.author_id !== user.id)) {
      return forbiddenResp(true);
    }
    if (!existing) return jsonResp({ ok: false, error: 'Collection item not found' }, 404);
    await ctx.db.run('DELETE FROM collection_items WHERE id = ?', [id]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'collection_item.deleted',
      resourceType: existing.collection_slug || 'collection_item',
      resourceId: String(id),
      details: { slug: existing.slug || '' },
    });
    await dispatchWebhooks(ctx, 'content.deleted', {
      id,
      collection: existing.collection_slug || '',
      post_type: existing.collection_slug || '',
      slug: existing.slug || '',
    });
    return jsonResp({ ok: true, deleted_id: id });
  }

  // Static HTML Pages APIs (Editor/Admin only, CSRF-protected)
  if (path === '/api/admin/pages/static-list' && request.method === 'GET') {
    const primaryLang = LANGS.includes(siteConfig.default_lang) ? siteConfig.default_lang : 'en';
    const rows = await ctx.db.all(
      `SELECT c.id, c.status, c.template,
              COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title
       FROM content c
       LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
       WHERE c.post_type = 'page' AND c.status != 'trash' AND c.template LIKE 'static-file:%'
       ORDER BY c.id ASC`,
      [primaryLang]
    );
    const pages = [];
    for (const r of rows || []) {
      const relPath = parseStaticPageTemplate(r.template);
      if (!relPath) continue;
      const publicUrl = relPathToPublicUrl(relPath);
      pages.push({
        id: Number(r.id),
        title: String(r.title || publicUrl),
        status: String(r.status || 'draft'),
        staticPath: relPath,
        publicUrl,
        editUrl: `/admin/pages/edit/${Number(r.id)}`,
      });
    }
    pages.sort((a, b) => {
      if (a.publicUrl === '/') return -1;
      if (b.publicUrl === '/') return 1;
      return a.publicUrl.localeCompare(b.publicUrl);
    });
    return jsonResp({ ok: true, pages });
  }

  const staticPageSeoMatch = path.match(/^\/api\/admin\/pages\/(\d+)\/seo$/);
  if (staticPageSeoMatch && request.method === 'GET') {
    const pageId = Number(staticPageSeoMatch[1]);
    if (!Number.isInteger(pageId) || pageId <= 0) return jsonResp({ ok: false, error: 'Invalid page id' }, 400);
    const primaryLang = LANGS.includes(siteConfig.default_lang) ? siteConfig.default_lang : 'en';
    const row = await ctx.db.first(
      `SELECT c.id, c.post_type, c.status, c.template,
              ct.id AS tr_id, ct.lang AS tr_lang, ct.title, ct.slug, ct.seo_title, ct.seo_description,
              ct.focus_keyword, ct.canonical_url, ct.robots_index, ct.robots_follow
       FROM content c
       LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = (
         SELECT ct2.lang FROM content_translations ct2
         WHERE ct2.content_id = c.id
         ORDER BY CASE WHEN ct2.lang = ? THEN 0 WHEN ct2.lang = 'en' THEN 1 ELSE 2 END
         LIMIT 1
       )
       WHERE c.id = ? AND c.post_type = 'page' AND c.status != 'trash'`,
      [primaryLang, pageId]
    );
    if (!row) return jsonResp({ ok: false, error: 'Page not found' }, 404);
    const relPath = parseStaticPageTemplate(row.template);
    const publicUrl =
      resolveEntryPublicUrl(siteConfig, {
        postType: 'page',
        lang: row.tr_lang || primaryLang,
        slug: row.slug || '',
        staticPublicUrl: relPath ? relPathToPublicUrl(relPath) : '',
      }).displayPath || `/${row.tr_lang || primaryLang}/${row.slug || ''}`;
    let pageHtmlForScore = '';
    if (relPath && ctx.staticFiles && typeof ctx.staticFiles.readPageHtml === 'function') {
      try {
        pageHtmlForScore = (await ctx.staticFiles.readPageHtml(relPath)) || '';
      } catch {}
    }
    const score = computeSeoScore({
      title: row.title || '',
      seoTitle: row.seo_title || row.title || '',
      seoDescription: row.seo_description || '',
      focusKeyword: row.focus_keyword || '',
      slug: row.slug || '',
      bodyHtml: pageHtmlForScore,
      canonicalUrl: row.canonical_url || '',
    });
    return jsonResp({
      ok: true,
      id: Number(row.id),
      lang: row.tr_lang || primaryLang,
      status: String(row.status || 'published'),
      publicUrl,
      title: String(row.title || ''),
      slug: String(row.slug || ''),
      seo_title: String(row.seo_title || ''),
      seo_description: String(row.seo_description || ''),
      focus_keyword: String(row.focus_keyword || ''),
      canonical_url: String(row.canonical_url || ''),
      robots_index: row.robots_index !== 0 ? 1 : 0,
      robots_follow: row.robots_follow !== 0 ? 1 : 0,
      seoScore: score,
    });
  }

  if (staticPageSeoMatch && request.method === 'POST') {
    const pageId = Number(staticPageSeoMatch[1]);
    if (!Number.isInteger(pageId) || pageId <= 0) return jsonResp({ ok: false, error: 'Invalid page id' }, 400);
    const parsed = await readBoundedJson(request, 64 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const d = parsed.data || {};
    const primaryLang = LANGS.includes(siteConfig.default_lang) ? siteConfig.default_lang : 'en';
    const row = await ctx.db.first(
      "SELECT id, post_type, status, template FROM content WHERE id = ? AND post_type = 'page' AND status != 'trash'",
      [pageId]
    );
    if (!row) return jsonResp({ ok: false, error: 'Page not found' }, 404);
    const nextStatus = ['published', 'draft'].includes(d.status) ? d.status : row.status;
    await ctx.db.run("UPDATE content SET status = ?, updated_at = datetime('now') WHERE id = ?", [nextStatus, pageId]);

    const existingTr = await ctx.db.first(
      `SELECT id, lang, title, slug FROM content_translations
       WHERE content_id = ?
       ORDER BY CASE WHEN lang = ? THEN 0 WHEN lang = 'en' THEN 1 ELSE 2 END
       LIMIT 1`,
      [pageId, primaryLang]
    );
    const targetLang = existingTr?.lang || primaryLang;
    const seoTitle = String(d.seo_title ?? '').trim().slice(0, 160);
    const seoDesc = String(d.seo_description ?? '').trim().slice(0, 320);
    const focusKw = String(d.focus_keyword ?? '').trim().slice(0, 120);
    let canonUrl = String(d.canonical_url ?? '').trim().slice(0, 400);
    if (canonUrl && !/^https?:\/\/[^\s"'<>]+$/i.test(canonUrl)) canonUrl = '';
    const rIndex = d.robots_index === false || d.robots_index === 0 || d.robots_index === '0' ? 0 : 1;
    const rFollow = d.robots_follow === false || d.robots_follow === 0 || d.robots_follow === '0' ? 0 : 1;

    if (existingTr) {
      await ctx.db.run(
        `UPDATE content_translations
         SET seo_title = ?, seo_description = ?, focus_keyword = ?, canonical_url = ?, robots_index = ?, robots_follow = ?
         WHERE id = ?`,
        [seoTitle, seoDesc, focusKw, canonUrl, rIndex, rFollow, existingTr.id]
      );
    } else {
      const slugBase = slugify(seoTitle || `page-${pageId}`, `page-${pageId}`);
      await ctx.db.run(
        `INSERT INTO content_translations (content_id, lang, title, slug, body_html, summary, seo_title, seo_description, focus_keyword, canonical_url, robots_index, robots_follow)
         VALUES (?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?)`,
        [pageId, targetLang, seoTitle || `Page ${pageId}`, slugBase, seoTitle, seoDesc, focusKw, canonUrl, rIndex, rFollow]
      );
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'page.seo_updated',
      resourceType: 'page',
      resourceId: String(pageId),
      details: { status: nextStatus, robots_index: rIndex },
    });
    return jsonResp({
      ok: true,
      id: pageId,
      status: nextStatus,
      seo_title: seoTitle,
      seo_description: seoDesc,
      focus_keyword: focusKw,
      canonical_url: canonUrl,
      robots_index: rIndex,
      robots_follow: rFollow,
    });
  }

  if (path === '/api/admin/pages/scan-static' && request.method === 'POST') {
    const wantsJson =
      (request.headers.get('Content-Type') || '').toLowerCase().includes('application/json') ||
      (request.headers.get('Accept') || '').toLowerCase().includes('application/json');
    if (!ctx.staticFiles || typeof ctx.staticFiles.scanPages !== 'function') {
      const msg = 'Static Site Host is not active on this server.';
      return wantsJson ? jsonResp({ ok: false, error: msg }, 400) : formErrorResp(request, '/admin/pages', msg, 400);
    }
    const targetLang = LANGS.includes(siteConfig.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';
    const discovered = (await ctx.staticFiles.scanPages()) || [];
    let created = 0;
    let existing = 0;
    for (const fileInfo of discovered) {
      const relPath = String(fileInfo?.relPath || '').trim();
      if (!relPath) continue;
      const tpl = formatStaticPageTemplate(relPath);
      const found = await ctx.db.first(
        "SELECT id FROM content WHERE post_type = 'page' AND template = ? AND status != 'trash' LIMIT 1",
        [tpl]
      );
      if (found) {
        existing += 1;
        continue;
      }
      const meta =
        typeof fileInfo.title === 'string'
          ? fileInfo
          : extractStaticPageMetadata(fileInfo.html || (await ctx.staticFiles.readPageHtml(relPath)) || '', relPath);
      const baseSlug = relPathToSlug(relPath);
      let finalSlug = baseSlug;
      let suffix = 2;
      while (await ctx.db.first('SELECT content_id FROM content_translations WHERE lang = ? AND slug = ?', [targetLang, finalSlug])) {
        finalSlug = `${baseSlug}-${suffix++}`;
      }
      const ins = await ctx.db.run(
        `INSERT INTO content (post_type, status, is_pillar, author_id, template, published_at)
         VALUES ('page', 'published', 0, ?, ?, datetime('now'))`,
        [user.id, tpl]
      );
      const newId = Number(ins.lastRowId);
      await ctx.db.run(
        `INSERT INTO content_translations
         (content_id, lang, slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description, robots_index, robots_follow, canonical_url, schema_type, schema_data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId,
          targetLang,
          finalSlug,
          meta.title || finalSlug,
          meta.subtitle || '',
          meta.seoDescription || '',
          meta.bodyHtml || '',
          meta.bodyText || '',
          meta.seoTitle || meta.title || finalSlug,
          meta.seoDescription || '',
          meta.robotsIndex === 0 ? 0 : 1,
          meta.robotsFollow === 0 ? 0 : 1,
          meta.canonicalUrl || '',
          meta.schemaType || 'WebPage',
          meta.schemaDataJson || '{}',
        ]
      );
      created += 1;
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'pages.static_scanned',
      resourceType: 'page',
      resourceId: 'static-scan',
      details: { total: discovered.length, created, existing },
    });
    if (wantsJson) {
      return jsonResp({ ok: true, total: discovered.length, created, existing });
    }
    return redirect('/admin/pages');
  }

  if (path === '/api/admin/content/save' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 2 * 1024 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const isAutosave = Boolean(data.autosave);
    const postType = data.post_type === 'page' ? 'page' : 'post';
    let status = ['published', 'draft', 'trash', 'scheduled'].includes(data.status) ? data.status : 'draft';
    const isPillar = data.is_pillar ? 1 : 0;
    let contentId = data.content_id ? Number(data.content_id) : null;
    if (contentId !== null && (!Number.isInteger(contentId) || contentId <= 0)) {
      return jsonResp({ ok: false, error: 'Invalid content_id' }, 400);
    }
    if (!contentId && isAutosave) {
      status = 'draft';
    }

    // Validate published_at if provided
    const dtRes = normalizeSqlDateTime(data.published_at);
    if (!dtRes.ok) return jsonResp({ ok: false, error: 'Invalid published_at datetime format' }, 400);

    // Validate canonical_url across all submitted translations upfront (atomic 400 before DB write)
    const validatedCanonicals = {};
    for (const l of LANGS) {
      const tr = data.translations?.[l];
      if (!tr || typeof tr !== 'object') continue;
      if (tr.canonical_url !== undefined) {
        const cRes = normalizeSafeCanonical(tr.canonical_url);
        if (!cRes.ok) return jsonResp({ ok: false, error: `Invalid canonical_url for ${l} (must be relative / or http(s)://)` }, 400);
        validatedCanonicals[l] = cRes.value;
      }
    }

    // Validate featured_media_id (null/empty clears; integer must exist and be accessible to user)
    let featuredMediaId = null;
    if (data.featured_media_id !== undefined && data.featured_media_id !== null && data.featured_media_id !== '') {
      const rawFm = data.featured_media_id;
      const validType =
        (typeof rawFm === 'number' && Number.isInteger(rawFm) && rawFm > 0) ||
        (typeof rawFm === 'string' && /^\d+$/.test(rawFm.trim()));
      const fmid = validType ? Number(rawFm) : NaN;
      if (!Number.isInteger(fmid) || fmid <= 0) {
        return jsonResp({ ok: false, error: 'Invalid featured_media_id' }, 400);
      }
      const mRow = await ctx.db.first('SELECT id, uploaded_by FROM media WHERE id = ?', [fmid]);
      if (user.role === 'author') {
        if (!mRow || mRow.uploaded_by !== user.id) {
          return jsonResp({ ok: false, error: 'Featured media unavailable or forbidden' }, 403);
        }
      } else if (!mRow) {
        return jsonResp({ ok: false, error: 'Featured media not found' }, 400);
      }
      featuredMediaId = mRow.id;
    }

    // Validate page hierarchy / attributes when postType === 'page'
    let existingContent = null;
    if (contentId) {
      existingContent = await ctx.db.first(
        'SELECT id, post_type, status, author_id, featured_media_id, parent_id, menu_order, template, published_at, robots_meta_json, inline_redirect_json FROM content WHERE id = ?',
        [contentId]
      );
      if (!existingContent) return jsonResp({ ok: false, error: 'Content not found' }, 404);
      if (user.role === 'author' && existingContent.author_id !== user.id) return forbiddenResp(true);
    }

    // Build & validate Lot 8E robots_meta_json (preserves existing on partial updates)
    let nextRobotsMetaJson = existingContent?.robots_meta_json || '{}';
    const hasRobotsMetaInput =
      data.robots_meta !== undefined ||
      data.robots_meta_json !== undefined ||
      data.adv_noarchive !== undefined ||
      data.adv_nosnippet !== undefined ||
      data.adv_max_snippet !== undefined ||
      data.adv_max_video_preview !== undefined ||
      data.adv_max_image_preview !== undefined ||
      data.noindex !== undefined ||
      data.nofollow !== undefined ||
      data.noimageindex !== undefined;
    if (hasRobotsMetaInput) {
      let rmObj = {};
      if (data.robots_meta && typeof data.robots_meta === 'object' && !Array.isArray(data.robots_meta)) {
        rmObj = data.robots_meta;
      } else if (typeof data.robots_meta_json === 'string' && data.robots_meta_json.trim()) {
        try {
          const parsedRm = JSON.parse(data.robots_meta_json);
          if (parsedRm && typeof parsedRm === 'object' && !Array.isArray(parsedRm)) rmObj = parsedRm;
        } catch {}
      }
      const rawMaxSnip = data.adv_max_snippet !== undefined ? data.adv_max_snippet : rmObj.max_snippet;
      const rawMaxVid = data.adv_max_video_preview !== undefined ? data.adv_max_video_preview : rmObj.max_video_preview;
      const rawMaxImg = String(data.adv_max_image_preview ?? rmObj.max_image_preview ?? 'large').trim().toLowerCase();
      const clampedSnip = Number.isFinite(Number(rawMaxSnip)) ? Math.min(500, Math.max(-1, Math.trunc(Number(rawMaxSnip)))) : -1;
      const clampedVid = Number.isFinite(Number(rawMaxVid)) ? Math.min(600, Math.max(-1, Math.trunc(Number(rawMaxVid)))) : -1;
      const cleanRm = {
        noarchive: parseBoolField(data.adv_noarchive !== undefined ? data.adv_noarchive : rmObj.noarchive),
        nosnippet: parseBoolField(data.adv_nosnippet !== undefined ? data.adv_nosnippet : rmObj.nosnippet),
        max_snippet: clampedSnip,
        max_video_preview: clampedVid,
        max_image_preview: ['none', 'standard', 'large'].includes(rawMaxImg) ? rawMaxImg : 'large',
        ...(data.noindex !== undefined || rmObj.noindex !== undefined
          ? { noindex: parseBoolField(data.noindex !== undefined ? data.noindex : rmObj.noindex) }
          : {}),
        ...(data.nofollow !== undefined || rmObj.nofollow !== undefined
          ? { nofollow: parseBoolField(data.nofollow !== undefined ? data.nofollow : rmObj.nofollow) }
          : {}),
        ...(data.noimageindex !== undefined || rmObj.noimageindex !== undefined
          ? { noimageindex: parseBoolField(data.noimageindex !== undefined ? data.noimageindex : rmObj.noimageindex) }
          : {}),
      };
      nextRobotsMetaJson = JSON.stringify(cleanRm);
    }

    // Build & validate Lot 8E inline_redirect_json (301/302/307/308/410/451)
    let nextInlineRedirectJson = existingContent?.inline_redirect_json || '{}';
    const hasInlineRedirInput =
      data.inline_redirect !== undefined ||
      data.inline_redirect_json !== undefined ||
      data.inline_redirect_enabled !== undefined ||
      data.inline_redirect_code !== undefined ||
      data.inline_redirect_url !== undefined;
    if (hasInlineRedirInput) {
      let irObj = {};
      if (data.inline_redirect && typeof data.inline_redirect === 'object' && !Array.isArray(data.inline_redirect)) {
        irObj = data.inline_redirect;
      } else if (typeof data.inline_redirect_json === 'string' && data.inline_redirect_json.trim()) {
        try {
          const parsedIr = JSON.parse(data.inline_redirect_json);
          if (parsedIr && typeof parsedIr === 'object' && !Array.isArray(parsedIr)) irObj = parsedIr;
        } catch {}
      }
      const irEnabled = parseBoolField(
        data.inline_redirect_enabled !== undefined ? data.inline_redirect_enabled : irObj.enabled
      );
      const rawCode = Number(data.inline_redirect_code ?? irObj.status_code ?? irObj.code ?? 301);
      const irCode = [301, 302, 307, 308, 410, 451].includes(rawCode) ? rawCode : 301;
      const rawDest = String(data.inline_redirect_url ?? irObj.to_path ?? irObj.url ?? '').trim();
      if (!isEditorOrAdmin) {
        let existingIr = { enabled: false, status_code: 301, to_path: '' };
        try {
          const parsedEx = existingContent?.inline_redirect_json ? JSON.parse(existingContent.inline_redirect_json) : null;
          if (parsedEx && typeof parsedEx === 'object') {
            existingIr = {
              enabled: Boolean(parsedEx.enabled),
              status_code: Number(parsedEx.status_code || 301),
              to_path: String(parsedEx.to_path || ''),
            };
          }
        } catch {}
        const matchesExisting =
          irEnabled === existingIr.enabled && irCode === existingIr.status_code && rawDest === existingIr.to_path;
        const isEmptyDefault = !irEnabled && !rawDest && irCode === 301;
        if (!matchesExisting && !isEmptyDefault) {
          return forbiddenResp(true);
        }
      } else {
        let cleanDest = '';
        if (irCode !== 410 && irCode !== 451) {
          if (rawDest) {
            const destCheck = validateRedirectDestination(rawDest);
            if (!destCheck.ok) {
              return jsonResp({ ok: false, error: `Invalid inline redirect URL: ${destCheck.error}` }, 400);
            }
            cleanDest = destCheck.value;
          } else if (irEnabled) {
            return jsonResp({ ok: false, error: 'Inline redirect destination URL is required for 301/302/307/308 redirects' }, 400);
          }
        }
        nextInlineRedirectJson = JSON.stringify({
          enabled: irEnabled,
          status_code: irCode,
          to_path: cleanDest,
        });
      }
    }

    // Autosave MUST NEVER change live publication status (neither unpublish a live post nor auto-publish a draft)
    if (isAutosave) {
      status = existingContent ? existingContent.status : 'draft';
    }

    const effectivePostType = existingContent ? existingContent.post_type : postType;
    let nextParentId = existingContent?.parent_id ?? null;
    let nextMenuOrder = Number(existingContent?.menu_order || 0);
    let nextTemplate = existingContent?.template || 'default';

    const isExistingStaticPage = Boolean(existingContent && parseStaticPageTemplate(existingContent.template));

    if (effectivePostType === 'page') {
      if (data.parent_id !== undefined) {
        if (data.parent_id === null || data.parent_id === '' || data.parent_id === 0 || data.parent_id === '0') {
          nextParentId = null;
        } else {
          const pid = Number(data.parent_id);
          if (!Number.isInteger(pid) || pid <= 0) return jsonResp({ ok: false, error: 'Invalid parent_id' }, 400);
          const pRow =
            user.role === 'author'
              ? await ctx.db.first(
                  "SELECT id FROM content WHERE id = ? AND post_type = 'page' AND status != 'trash' AND author_id = ?",
                  [pid, user.id]
                )
              : await ctx.db.first("SELECT id FROM content WHERE id = ? AND post_type = 'page' AND status != 'trash'", [pid]);
          if (!pRow) return jsonResp({ ok: false, error: 'Parent page not found' }, 400);
          if (contentId && (await wouldCreateContentCycle(ctx, contentId, pid))) {
            return jsonResp({ ok: false, error: 'Invalid parent_id: circular page hierarchy is not allowed' }, 400);
          }
          nextParentId = pid;
        }
      }
      if (data.menu_order !== undefined && data.menu_order !== '') {
        const mo = Number(data.menu_order);
        if (!Number.isInteger(mo) || mo < -9999 || mo > 9999) {
          return jsonResp({ ok: false, error: 'Invalid menu_order' }, 400);
        }
        nextMenuOrder = mo;
      }
      if (!isExistingStaticPage && data.template !== undefined && data.template !== '') {
        if (!VALID_TEMPLATES.has(String(data.template))) {
          return jsonResp({ ok: false, error: 'Invalid page template' }, 400);
        }
        nextTemplate = String(data.template);
      }
    }

    let nextPublishedAt;
    if (data.published_at === undefined) {
      nextPublishedAt =
        existingContent?.published_at ?? (status === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null);
    } else if (dtRes.value !== null) {
      nextPublishedAt = dtRes.value;
    } else {
      nextPublishedAt =
        status === 'published'
          ? (existingContent?.published_at || new Date().toISOString().slice(0, 19).replace('T', ' '))
          : null;
    }

    const hasAnyNonEmptyTranslation = LANGS.some((l) => {
      const tr = data.translations?.[l];
      if (!tr || typeof tr !== 'object') return false;
      const cleanHtml = sanitizeHtml(tr.body_html || '');
      const plainText = stripHtmlToText(cleanHtml);
      const hasTitle = Boolean(String(tr.title || '').trim());
      const hasBody = Boolean(plainText.trim()) || /<(img|video|audio|iframe|table|hr|pre)\b/i.test(cleanHtml);
      return hasTitle || hasBody;
    });
    if (!contentId && !hasAnyNonEmptyTranslation) {
      return jsonResp({ ok: false, error: 'Title or content is required' }, 400);
    }

    if (!contentId) {
      const ins = await ctx.db.run(
        `INSERT INTO content (post_type, status, is_pillar, author_id, featured_media_id, parent_id, menu_order, template, published_at, robots_meta_json, inline_redirect_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          effectivePostType,
          status,
          isPillar,
          user.id,
          featuredMediaId,
          nextParentId,
          nextMenuOrder,
          nextTemplate,
          nextPublishedAt,
          nextRobotsMetaJson,
          nextInlineRedirectJson,
        ]
      );
      contentId = ins.lastRowId;
    } else {
      const nextFeaturedId = data.featured_media_id !== undefined ? featuredMediaId : existingContent.featured_media_id;
      await ctx.db.run(
        `UPDATE content
         SET status = ?, is_pillar = ?, featured_media_id = ?, parent_id = ?, menu_order = ?, template = ?,
             published_at = ?, robots_meta_json = ?, inline_redirect_json = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [
          status,
          isPillar,
          nextFeaturedId,
          nextParentId,
          nextMenuOrder,
          nextTemplate,
          nextPublishedAt,
          nextRobotsMetaJson,
          nextInlineRedirectJson,
          contentId,
        ]
      );
    }

    const savedSlugs = {};
    for (const l of LANGS) {
      const tr = data.translations?.[l];
      if (!tr || typeof tr !== 'object') continue;
      const cleanHtml = sanitizeHtml(tr.body_html || '');
      const plainText = stripHtmlToText(cleanHtml);
      const hasTitle = Boolean(String(tr.title || '').trim());
      const hasBody = Boolean(plainText.trim()) || /<(img|video|audio|iframe|table|hr|pre)\b/i.test(cleanHtml);
      if (!hasTitle && !hasBody) continue;

      const RESERVED_LANG_SLUGS = new Set(['search', 'category', 'c', 'tag', 'tags', 'feed', 'rss']);
      const rawSlugInput = String(tr.slug || '').trim();
      let slug = slugify(rawSlugInput || tr.title || `${effectivePostType}-${contentId}`, l).slice(0, 140) || `${effectivePostType}-${contentId}`;
      if (RESERVED_LANG_SLUGS.has(slug.toLowerCase())) {
        slug = `${slug}-${contentId}`;
      }
      const conflict = await ctx.db.first(
        'SELECT content_id FROM content_translations WHERE lang = ? AND slug = ? AND content_id != ?',
        [l, slug, contentId]
      );
      if (conflict) {
        slug = `${slug}-${contentId}`;
        const conflict2 = await ctx.db.first(
          'SELECT content_id FROM content_translations WHERE lang = ? AND slug = ? AND content_id != ?',
          [l, slug, contentId]
        );
        if (conflict2) slug = `${slug}-${Date.now().toString(36)}`;
      }
      savedSlugs[l] = slug;

      const prevTrRow = existingContent
        ? await ctx.db.first(
            'SELECT slug, canonical_url FROM content_translations WHERE content_id = ? AND lang = ?',
            [contentId, l]
          )
        : null;
      let canonUrl = validatedCanonicals[l];
      if (canonUrl === undefined) {
        canonUrl = prevTrRow?.canonical_url || '';
      }

      let mergedSchemaData = {};
      if (tr.schema_extra_json !== undefined && tr.schema_extra_json !== null && tr.schema_extra_json !== '') {
        if (typeof tr.schema_extra_json === 'string') {
          if (tr.schema_extra_json.length <= 48 * 1024) {
            try {
              const parsedExtra = JSON.parse(tr.schema_extra_json);
              if (parsedExtra && typeof parsedExtra === 'object' && !Array.isArray(parsedExtra)) {
                mergedSchemaData = { ...parsedExtra };
              }
            } catch {}
          }
        } else if (typeof tr.schema_extra_json === 'object' && !Array.isArray(tr.schema_extra_json)) {
          mergedSchemaData = { ...tr.schema_extra_json };
        }
      }
      const rawSchemaData = tr.schema_data ?? tr.schema_data_json;
      if (typeof rawSchemaData === 'string' && rawSchemaData.trim()) {
        if (rawSchemaData.length <= 48 * 1024) {
          try {
            const parsedSd = JSON.parse(rawSchemaData);
            if (parsedSd && typeof parsedSd === 'object' && !Array.isArray(parsedSd)) {
              mergedSchemaData = { ...mergedSchemaData, ...parsedSd };
            }
          } catch {}
        }
      } else if (rawSchemaData && typeof rawSchemaData === 'object' && !Array.isArray(rawSchemaData)) {
        mergedSchemaData = { ...mergedSchemaData, ...rawSchemaData };
      }
      if (tr.schema_custom_json !== undefined && String(tr.schema_custom_json || '').trim()) {
        mergedSchemaData.custom_json = String(tr.schema_custom_json).slice(0, 32 * 1024);
      }
      const schemaNorm = normalizeSchemaPayload(tr.schema_type, mergedSchemaData);

      await ctx.db.run(
        `INSERT INTO content_translations (
           content_id, lang, slug, title, subtitle, summary, body_html, body_text,
           seo_title, seo_description, focus_keyword, canonical_url, robots_index, robots_follow, robots_noimageindex,
           schema_type, schema_data_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(content_id, lang) DO UPDATE SET
           slug = excluded.slug, title = excluded.title, subtitle = excluded.subtitle,
           summary = excluded.summary, body_html = excluded.body_html, body_text = excluded.body_text,
           seo_title = excluded.seo_title, seo_description = excluded.seo_description,
           focus_keyword = excluded.focus_keyword, canonical_url = excluded.canonical_url,
           robots_index = excluded.robots_index, robots_follow = excluded.robots_follow,
           robots_noimageindex = excluded.robots_noimageindex,
           schema_type = excluded.schema_type, schema_data_json = excluded.schema_data_json,
           updated_at = datetime('now')`,
        [
          contentId,
          l,
          slug,
          String(tr.title || '').trim(),
          String(tr.subtitle || ''),
          String(tr.summary || ''),
          cleanHtml,
          plainText,
          String(tr.seo_title || ''),
          String(tr.seo_description || ''),
          String(tr.focus_keyword || ''),
          canonUrl,
          tr.robots_index === false ? 0 : 1,
          tr.robots_follow === false ? 0 : 1,
          tr.robots_noimageindex ? 1 : 0,
          schemaNorm.schema_type,
          schemaNorm.schema_data_json,
        ]
      );

      if (!isAutosave && existingContent && existingContent.status === 'published' && prevTrRow?.slug && prevTrRow.slug !== slug) {
        let catSlugForRedir = '';
        if (effectivePostType === 'post') {
          const catR = await ctx.db
            .first(
              `SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id
               WHERE ctr.content_id = ? AND t.taxonomy = 'category'
               ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1`,
              [contentId, l]
            )
            .catch(() => null);
          catSlugForRedir = catR?.slug || '';
        }
        await maybeCreateAutoSlugRedirect(l, prevTrRow.slug, slug, {
          postType: effectivePostType,
          categorySlug: catSlugForRedir,
        });
      }

      if (!isAutosave) {
        await ctx.db.run(
          'INSERT INTO revisions (content_id, lang, title, body_html, editor_id) VALUES (?, ?, ?, ?, ?)',
          [contentId, l, String(tr.title || '').trim(), cleanHtml, user.id]
        );
      }
    }

    const savePrimaryLang = LANGS.includes(siteConfig?.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig?.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';
    let primarySavedCatSlug = '';
    if (effectivePostType === 'post') {
      const termIds = Array.isArray(data.term_ids)
        ? [...new Set(data.term_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 80)
        : [];
      await ctx.db.run('DELETE FROM content_terms WHERE content_id = ?', [contentId]);
      if (termIds.length) {
        const tPh = termIds.map(() => '?').join(',');
        const validTerms = await ctx.db.all(`SELECT id FROM terms WHERE id IN (${tPh})`, termIds);
        for (const vt of validTerms) {
          await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [contentId, vt.id]);
        }
      }
      await refreshTermPostCounts(ctx);
      const savedCatRow = await ctx.db
        .first(
          `SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id
           WHERE ctr.content_id = ? AND t.taxonomy = 'category'
           ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1`,
          [contentId, savePrimaryLang]
        )
        .catch(() => null);
      primarySavedCatSlug = savedCatRow?.slug || '';
    }

    const savedStaticRel =
      effectivePostType === 'page' ? parseStaticPageTemplate(existingContent?.template || '') : null;
    const savedStaticPublicUrl = savedStaticRel ? relPathToPublicUrl(savedStaticRel) : '';
    const hasStaticBlogForSave =
      normalizeSiteMode(siteConfig?.site_mode, 'fullstack') === 'static_host'
        ? Boolean((await getSetting(ctx, 'static_blog_config').catch(() => null))?.blogDir)
        : false;

    if (!isAutosave) {
      const saveEvent =
        status === 'trash' && existingContent?.status !== 'trash'
          ? 'content.deleted'
          : status === 'published'
          ? 'content.published'
          : existingContent
          ? 'content.updated'
          : 'content.created';
      await dispatchWebhooks(ctx, saveEvent, {
        id: contentId,
        content_id: contentId,
        post_type: effectivePostType,
        collection: effectivePostType,
        status,
      });
      if (status === 'published') {
        const urls = Object.entries(savedSlugs)
          .map(([l, s]) => {
            const info = resolveEntryPublicUrl(siteConfig, {
              postType: effectivePostType,
              lang: l,
              slug: s,
              categorySlug: primarySavedCatSlug,
              staticPublicUrl: savedStaticPublicUrl,
            });
            if (info.href && /^https?:\/\//i.test(info.href)) return info.href;
            return info.displayPath ? `${ctx.siteUrl}${info.displayPath}` : `${ctx.siteUrl}/${l}/${encodeURIComponent(s)}`;
          })
          .filter(Boolean);
        await purgePlugoSpeedCache(ctx, urls);
        if (!demoMode && urls.length) {
          try {
            const seoProCfg = await getSeoProConfig(ctx);
            if ((seoProCfg.indexnow_enabled || seoProCfg.indexnow?.enabled) && seoProCfg.modules?.indexnow !== false) {
              const pingPromise = pingIndexNow(ctx, urls).catch(() => {});
              if (typeof ctx.executionCtx?.waitUntil === 'function') {
                ctx.executionCtx.waitUntil(pingPromise);
              }
            }
          } catch {}
        }
      }
    }

    const firstSavedLang = savedSlugs[savePrimaryLang] ? savePrimaryLang : Object.keys(savedSlugs)[0] || savePrimaryLang;
    const firstSavedSlug = savedSlugs[firstSavedLang] || '';
    const savedPreviewInfo = resolveEntryPreviewTarget(siteConfig, {
      contentId,
      postType: effectivePostType,
      status,
      lang: firstSavedLang,
      slug: firstSavedSlug,
      categorySlug: primarySavedCatSlug,
      staticPublicUrl: savedStaticPublicUrl,
      hasStaticBlog: hasStaticBlogForSave,
    });
    const savedViewInfo = resolveEntryPublicUrl(siteConfig, {
      postType: effectivePostType,
      lang: firstSavedLang,
      slug: firstSavedSlug,
      categorySlug: primarySavedCatSlug,
      staticPublicUrl: savedStaticPublicUrl,
    });

    return jsonResp({
      ok: true,
      content_id: contentId,
      post_type: effectivePostType,
      status,
      slugs: savedSlugs,
      primary_category_slug: primarySavedCatSlug,
      view_url: savedViewInfo.href || '',
      preview_url: savedPreviewInfo.usesNativeTheme ? `/preview/${contentId}` : (savedPreviewInfo.href || `/preview/${contentId}`),
      autosave: isAutosave,
      saved_at: new Date().toISOString(),
    });
  }

  if (path === '/api/admin/content/bulk' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/posts', pf.error, 400);
    const form = pf.form;
    const action = String(form.get('bulk_action') || '');
    const rawIds = [...new Set(form.getAll('ids').map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
    const redirectTo = normalizeAdminRedirect(form.get('redirect_to'), '/admin/posts');

    if (rawIds.length && action) {
      const ownedRows = [];
      for (const batch of chunkArray(rawIds, 80)) {
        const ph = batch.map(() => '?').join(',');
        const part =
          user.role === 'author'
            ? await ctx.db.all(`SELECT id, post_type, status, template FROM content WHERE id IN (${ph}) AND author_id = ?`, [...batch, user.id])
            : await ctx.db.all(`SELECT id, post_type, status, template FROM content WHERE id IN (${ph})`, batch);
        ownedRows.push(...part);
      }
      const ids = ownedRows.map((r) => r.id);

      if (ids.length) {
        if (action === 'delete') {
          for (const batch of chunkArray(ids, 80)) {
            const ph = batch.map(() => '?').join(',');
            await ctx.db.run(`DELETE FROM content WHERE id IN (${ph})`, batch);
          }
          await refreshTermPostCounts(ctx);
          await dispatchWebhooks(ctx, 'content.deleted', {
            ids,
            post_type: ownedRows[0]?.post_type || 'post',
            collection: ownedRows[0]?.post_type || 'post',
            count: ids.length,
          });
          await logAuditEvent(ctx, {
            actor: user,
            action: 'content.bulk_deleted',
            resourceType: ownedRows[0]?.post_type || 'content',
            resourceId: ids.slice(0, 10).join(','),
            details: { count: ids.length },
          });
        } else if (action === 'restore') {
          for (const batch of chunkArray(ids, 80)) {
            const ph = batch.map(() => '?').join(',');
            await ctx.db.run(`UPDATE content SET status = 'draft', updated_at = datetime('now') WHERE id IN (${ph})`, batch);
          }
          await refreshTermPostCounts(ctx);
          await dispatchWebhooks(ctx, 'content.updated', {
            ids,
            post_type: ownedRows[0]?.post_type || 'post',
            collection: ownedRows[0]?.post_type || 'post',
            status: 'draft',
            count: ids.length,
          });
        } else if (['published', 'draft', 'scheduled', 'trash'].includes(action)) {
          for (const batch of chunkArray(ids, 80)) {
            const ph = batch.map(() => '?').join(',');
            await ctx.db.run(
              `UPDATE content
               SET status = ?, updated_at = datetime('now'),
                   published_at = COALESCE(published_at, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END)
               WHERE id IN (${ph})`,
              [action, action, ...batch]
            );
          }
          await refreshTermPostCounts(ctx);
          await dispatchWebhooks(
            ctx,
            action === 'trash' ? 'content.deleted' : action === 'published' ? 'content.published' : 'content.updated',
            {
              ids,
              post_type: ownedRows[0]?.post_type || 'post',
              collection: ownedRows[0]?.post_type || 'post',
              status: action,
              count: ids.length,
            }
          );
        } else if (action === 'bulk_edit') {
          const bulkStatus = String(form.get('bulk_status') || '').trim();
          const bulkAuthor = String(form.get('bulk_author_id') || '').trim();
          const bulkParent = String(form.get('bulk_parent_id') || '').trim();
          const bulkTemplate = String(form.get('bulk_template') || '').trim();
          const bulkRobotsIndex = String(form.get('bulk_robots_index') || '').trim();
          const bulkTermIds = [
            ...new Set(form.getAll('bulk_term_ids').map(Number).filter((n) => Number.isInteger(n) && n > 0)),
          ].slice(0, 80);

          if (['published', 'draft', 'scheduled', 'trash'].includes(bulkStatus)) {
            for (const batch of chunkArray(ids, 80)) {
              const ph = batch.map(() => '?').join(',');
              await ctx.db.run(
                `UPDATE content
                 SET status = ?, updated_at = datetime('now'),
                     published_at = COALESCE(published_at, CASE WHEN ? = 'published' THEN datetime('now') ELSE NULL END)
                 WHERE id IN (${ph})`,
                [bulkStatus, bulkStatus, ...batch]
              );
            }
            await refreshTermPostCounts(ctx);
          }

          if (bulkAuthor && isEditorOrAdmin) {
            const aid = Number(bulkAuthor);
            if (Number.isInteger(aid) && aid > 0) {
              const uRow = await ctx.db.first('SELECT id FROM users WHERE id = ?', [aid]);
              if (uRow) {
                for (const batch of chunkArray(ids, 80)) {
                  const ph = batch.map(() => '?').join(',');
                  await ctx.db.run(
                    `UPDATE content SET author_id = ?, updated_at = datetime('now') WHERE id IN (${ph})`,
                    [aid, ...batch]
                  );
                }
              }
            }
          }

          if (bulkTemplate && VALID_TEMPLATES.has(bulkTemplate)) {
            const pageIds = ownedRows
              .filter((r) => r.post_type === 'page' && !parseStaticPageTemplate(r.template))
              .map((r) => r.id);
            for (const batch of chunkArray(pageIds, 80)) {
              const pPh = batch.map(() => '?').join(',');
              await ctx.db.run(
                `UPDATE content SET template = ?, updated_at = datetime('now') WHERE id IN (${pPh}) AND template NOT LIKE 'static-file:%'`,
                [bulkTemplate, ...batch]
              );
            }
          }

          if (bulkParent !== '') {
            const pageIds = ownedRows.filter((r) => r.post_type === 'page').map((r) => r.id);
            if (pageIds.length) {
              const nextPid = bulkParent === '0' ? null : Number(bulkParent);
              let parentValid = nextPid === null;
              if (nextPid !== null && Number.isInteger(nextPid) && nextPid > 0) {
                const pRow =
                  user.role === 'author'
                    ? await ctx.db.first(
                        "SELECT id FROM content WHERE id = ? AND post_type = 'page' AND status != 'trash' AND author_id = ?",
                        [nextPid, user.id]
                      )
                    : await ctx.db.first("SELECT id FROM content WHERE id = ? AND post_type = 'page' AND status != 'trash'", [
                        nextPid,
                      ]);
                parentValid = Boolean(pRow);
              }
              if (parentValid) {
                for (const pidTarget of pageIds) {
                  if (nextPid === null || !(await wouldCreateContentCycle(ctx, pidTarget, nextPid))) {
                    await ctx.db.run("UPDATE content SET parent_id = ?, updated_at = datetime('now') WHERE id = ?", [
                      nextPid,
                      pidTarget,
                    ]);
                  }
                }
              }
            }
          }

          if (bulkRobotsIndex === '1' || bulkRobotsIndex === '0') {
            for (const batch of chunkArray(ids, 80)) {
              const ph = batch.map(() => '?').join(',');
              await ctx.db.run(
                `UPDATE content_translations SET robots_index = ?, updated_at = datetime('now') WHERE content_id IN (${ph})`,
                [Number(bulkRobotsIndex), ...batch]
              );
            }
          }

          if (bulkTermIds.length) {
            const postIds = ownedRows.filter((r) => r.post_type === 'post').map((r) => r.id);
            if (postIds.length) {
              const tPh = bulkTermIds.map(() => '?').join(',');
              const validTerms = await ctx.db.all(`SELECT id FROM terms WHERE id IN (${tPh})`, bulkTermIds);
              for (const cid of postIds) {
                for (const vt of validTerms) {
                  await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [cid, vt.id]);
                }
              }
              await refreshTermPostCounts(ctx);
            }
          }
        }
      }
    }
    return redirect(redirectTo);
  }

  if (path === '/api/admin/content/quick-edit' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 256 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const contentId = Number(data.content_id);
    if (!Number.isInteger(contentId) || contentId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid content_id' }, 400);
    }

    const existing = await ctx.db.first(
      'SELECT id, post_type, status, is_pillar, author_id, parent_id, menu_order, template, published_at FROM content WHERE id = ?',
      [contentId]
    );
    if (!existing) return jsonResp({ ok: false, error: 'Content not found' }, 404);
    if (user.role === 'author' && existing.author_id !== user.id) return forbiddenResp(true);

    const lang = LANGS.includes(data.lang)
      ? data.lang
      : (LANGS.includes(siteConfig.primary_author_lang) ? siteConfig.primary_author_lang : 'en');

    const title = String(data.title ?? '').trim();
    if (!title) return jsonResp({ ok: false, error: 'Title is required' }, 400);

    const status = ['published', 'draft', 'scheduled', 'trash'].includes(data.status) ? data.status : existing.status;

    let nextAuthorId = existing.author_id;
    if (data.author_id !== undefined && data.author_id !== null && data.author_id !== '') {
      const aid = Number(data.author_id);
      if (!Number.isInteger(aid) || aid <= 0) return jsonResp({ ok: false, error: 'Invalid author_id' }, 400);
      if (aid !== existing.author_id) {
        if (!isEditorOrAdmin) return forbiddenResp(true);
        const uRow = await ctx.db.first('SELECT id FROM users WHERE id = ?', [aid]);
        if (!uRow) return jsonResp({ ok: false, error: 'Author not found' }, 400);
        nextAuthorId = aid;
      }
    }

    const dtRes = normalizeSqlDateTime(data.published_at);
    if (!dtRes.ok) return jsonResp({ ok: false, error: 'Invalid published_at datetime format' }, 400);
    const nextPublishedAt =
      dtRes.value !== null
        ? dtRes.value
        : (existing.published_at || (status === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null));

    const prevTr = await ctx.db.first(
      'SELECT slug, title, subtitle, summary, body_html, body_text, seo_title, seo_description, focus_keyword, canonical_url, robots_index, robots_follow, robots_noimageindex FROM content_translations WHERE content_id = ? AND lang = ?',
      [contentId, lang]
    );

    let canonValue = prevTr?.canonical_url || '';
    if (data.canonical_url !== undefined) {
      const canonRes = normalizeSafeCanonical(data.canonical_url);
      if (!canonRes.ok) return jsonResp({ ok: false, error: 'Invalid canonical_url (must be relative / or http(s)://)' }, 400);
      canonValue = canonRes.value;
    }

    let nextParentId = existing.parent_id ?? null;
    let nextMenuOrder = Number(existing.menu_order || 0);
    let nextTemplate = existing.template || 'default';
    let nextIsPillar = existing.is_pillar ? 1 : 0;

    if (existing.post_type === 'page') {
      if (data.parent_id !== undefined) {
        if (data.parent_id === null || data.parent_id === '' || data.parent_id === 0 || data.parent_id === '0') {
          nextParentId = null;
        } else {
          const pid = Number(data.parent_id);
          if (!Number.isInteger(pid) || pid <= 0) return jsonResp({ ok: false, error: 'Invalid parent_id' }, 400);
          const pRow =
            user.role === 'author'
              ? await ctx.db.first(
                  "SELECT id FROM content WHERE id = ? AND post_type = 'page' AND status != 'trash' AND author_id = ?",
                  [pid, user.id]
                )
              : await ctx.db.first("SELECT id FROM content WHERE id = ? AND post_type = 'page' AND status != 'trash'", [pid]);
          if (!pRow) return jsonResp({ ok: false, error: 'Parent page not found' }, 400);
          if (await wouldCreateContentCycle(ctx, contentId, pid)) {
            return jsonResp({ ok: false, error: 'Invalid parent_id: circular page hierarchy is not allowed' }, 400);
          }
          nextParentId = pid;
        }
      }
      if (data.menu_order !== undefined && data.menu_order !== '') {
        const mo = Number(data.menu_order);
        if (!Number.isInteger(mo) || mo < -9999 || mo > 9999) {
          return jsonResp({ ok: false, error: 'Invalid menu_order' }, 400);
        }
        nextMenuOrder = mo;
      }
      if (!parseStaticPageTemplate(existing.template) && data.template !== undefined && data.template !== '') {
        if (!VALID_TEMPLATES.has(String(data.template))) {
          return jsonResp({ ok: false, error: 'Invalid page template' }, 400);
        }
        nextTemplate = String(data.template);
      }
    } else {
      if (data.is_pillar !== undefined) nextIsPillar = data.is_pillar ? 1 : 0;
    }

    const rawSlug = String(data.slug ?? '').trim();
    const desiredSlug = rawSlug || prevTr?.slug || title;
    const slug = await resolveUniqueContentSlug(ctx, lang, desiredSlug, contentId, contentId);

    const seoTitle = data.seo_title !== undefined ? String(data.seo_title ?? '').trim() : (prevTr?.seo_title || '');
    const seoDesc = data.seo_description !== undefined ? String(data.seo_description ?? '').trim() : (prevTr?.seo_description || '');
    const focusKw = data.focus_keyword !== undefined ? String(data.focus_keyword ?? '').trim() : (prevTr?.focus_keyword || '');
    const robotsIndex =
      data.robots_index !== undefined
        ? (data.robots_index === false || data.robots_index === 0 ? 0 : 1)
        : (prevTr?.robots_index ?? 1);
    const robotsFollow =
      data.robots_follow !== undefined
        ? (data.robots_follow === false || data.robots_follow === 0 ? 0 : 1)
        : (prevTr?.robots_follow ?? 1);
    const robotsNoImage =
      data.robots_noimageindex !== undefined
        ? (data.robots_noimageindex ? 1 : 0)
        : (prevTr?.robots_noimageindex ?? 0);

    let validatedTermIds = null;
    if (existing.post_type === 'post' && Array.isArray(data.term_ids)) {
      const requested = [...new Set(data.term_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
      if (requested.length > 80) {
        return jsonResp({ ok: false, error: 'Too many term_ids (max 80)' }, 400);
      }
      validatedTermIds = requested;
    }

    await ctx.db.run(
      `UPDATE content
       SET status = ?, is_pillar = ?, author_id = ?, parent_id = ?, menu_order = ?, template = ?, published_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [status, nextIsPillar, nextAuthorId, nextParentId, nextMenuOrder, nextTemplate, nextPublishedAt, contentId]
    );

    await ctx.db.run(
      `INSERT INTO content_translations (
         content_id, lang, slug, title, subtitle, summary, body_html, body_text,
         seo_title, seo_description, focus_keyword, canonical_url, robots_index, robots_follow, robots_noimageindex
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(content_id, lang) DO UPDATE SET
         slug = excluded.slug, title = excluded.title,
         seo_title = excluded.seo_title, seo_description = excluded.seo_description,
         focus_keyword = excluded.focus_keyword, canonical_url = excluded.canonical_url,
         robots_index = excluded.robots_index, robots_follow = excluded.robots_follow,
         robots_noimageindex = excluded.robots_noimageindex, updated_at = datetime('now')`,
      [
        contentId,
        lang,
        slug,
        title,
        prevTr?.subtitle || '',
        prevTr?.summary || '',
        prevTr?.body_html || '',
        prevTr?.body_text || '',
        seoTitle,
        seoDesc,
        focusKw,
        canonValue,
        robotsIndex,
        robotsFollow,
        robotsNoImage,
      ]
    );

    if ((existing.status === 'published' || status === 'published') && prevTr?.slug && prevTr.slug !== slug) {
      let qeCatSlug = '';
      if (existing.post_type === 'post') {
        const catR = await ctx.db
          .first(
            `SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id
             WHERE ctr.content_id = ? AND t.taxonomy = 'category'
             ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1`,
            [contentId, lang]
          )
          .catch(() => null);
        qeCatSlug = catR?.slug || '';
      }
      await maybeCreateAutoSlugRedirect(lang, prevTr.slug, slug, {
        postType: existing.post_type || 'post',
        categorySlug: qeCatSlug,
      });
    }

    if (validatedTermIds !== null) {
      await ctx.db.run('DELETE FROM content_terms WHERE content_id = ?', [contentId]);
      if (validatedTermIds.length) {
        const tPh = validatedTermIds.map(() => '?').join(',');
        const validTerms = await ctx.db.all(`SELECT id FROM terms WHERE id IN (${tPh})`, validatedTermIds);
        for (const vt of validTerms) {
          await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [contentId, vt.id]);
        }
      }
      await refreshTermPostCounts(ctx);
    } else if (existing.post_type === 'post' && status !== existing.status) {
      await refreshTermPostCounts(ctx);
    }

    const qeEvent = status === 'trash' && existing.status !== 'trash'
      ? 'content.deleted'
      : status === 'published'
      ? 'content.published'
      : 'content.updated';
    await dispatchWebhooks(ctx, qeEvent, {
      id: contentId,
      content_id: contentId,
      post_type: existing.post_type,
      collection: existing.post_type,
      status,
    });

    return jsonResp({ ok: true, id: contentId, slug });
  }

  if (path === '/api/admin/content/duplicate' && request.method === 'POST') {
    let contentId = 0;
    let redirectTo = '/admin/posts';
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 16 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      contentId = Number(parsed.data.id || parsed.data.content_id);
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      contentId = Number(pf.form.get('id') || pf.form.get('content_id'));
      redirectTo = normalizeAdminRedirect(pf.form.get('redirect_to'), '/admin/posts');
    }
    if (!Number.isInteger(contentId) || contentId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid content id' }, 400);
    }

    const src = await ctx.db.first('SELECT * FROM content WHERE id = ?', [contentId]);
    if (!src) return jsonResp({ ok: false, error: 'Content not found' }, 404);
    if (user.role === 'author' && src.author_id !== user.id) return forbiddenResp(true);

    const dupTemplate = parseStaticPageTemplate(src.template) ? 'default' : (src.template || 'default');
    const ins = await ctx.db.run(
      `INSERT INTO content (post_type, status, is_pillar, author_id, featured_media_id, parent_id, menu_order, template, published_at)
       VALUES (?, 'draft', ?, ?, ?, ?, ?, ?, NULL)`,
      [
        src.post_type,
        src.is_pillar ? 1 : 0,
        user.id,
        src.featured_media_id ?? null,
        src.parent_id ?? null,
        Number(src.menu_order || 0),
        dupTemplate,
      ]
    );
    const newId = ins.lastRowId;

    const srcTrans = await ctx.db.all('SELECT * FROM content_translations WHERE content_id = ?', [contentId]);
    for (const tr of srcTrans) {
      const copySlug = await resolveUniqueContentSlug(ctx, tr.lang, `${tr.slug}-copy`, newId);
      const copyTitle = `${tr.title || 'Untitled'} (Copy)`;
      await ctx.db.run(
        `INSERT INTO content_translations (
           content_id, lang, slug, title, subtitle, summary, body_html, body_text,
           seo_title, seo_description, focus_keyword, canonical_url, robots_index, robots_follow, robots_noimageindex,
           schema_type, schema_data_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId,
          tr.lang,
          copySlug,
          copyTitle,
          tr.subtitle || '',
          tr.summary || '',
          tr.body_html || '',
          tr.body_text || '',
          tr.seo_title || '',
          tr.seo_description || '',
          tr.focus_keyword || '',
          '',
          tr.robots_index ?? 1,
          tr.robots_follow ?? 1,
          tr.robots_noimageindex ?? 0,
          tr.schema_type || '',
          tr.schema_data_json || '{}',
        ]
      );
    }

    if (src.post_type === 'post') {
      const srcTerms = await ctx.db.all('SELECT term_id FROM content_terms WHERE content_id = ?', [contentId]);
      for (const st of srcTerms) {
        await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [newId, st.term_id]);
      }
      await refreshTermPostCounts(ctx);
    }

    if (ct.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json')) {
      return jsonResp({ ok: true, id: newId }, 201);
    }
    return redirect(redirectTo);
  }

  if (path === '/api/admin/content/revisions' && request.method === 'GET') {
    const contentId = Number(url.searchParams.get('id'));
    const lang = url.searchParams.get('lang') || '';
    if (!Number.isInteger(contentId) || contentId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid content id' }, 400);
    }
    const existing = await ctx.db.first('SELECT id, author_id FROM content WHERE id = ?', [contentId]);
    if (!existing) return jsonResp({ ok: false, error: 'Content not found' }, 404);
    if (user.role === 'author' && existing.author_id !== user.id) return forbiddenResp(true);

    const revRows =
      lang && LANGS.includes(lang)
        ? await ctx.db.all(
            `SELECT r.id, r.content_id, r.lang, r.title, r.body_html, r.created_at,
                    COALESCE(u.display_name, u.username, 'System') AS editor_name
             FROM revisions r
             LEFT JOIN users u ON u.id = r.editor_id
             WHERE r.content_id = ? AND r.lang = ?
             ORDER BY r.id DESC LIMIT 30`,
            [contentId, lang]
          )
        : await ctx.db.all(
            `SELECT r.id, r.content_id, r.lang, r.title, r.body_html, r.created_at,
                    COALESCE(u.display_name, u.username, 'System') AS editor_name
             FROM revisions r
             LEFT JOIN users u ON u.id = r.editor_id
             WHERE r.content_id = ?
             ORDER BY r.id DESC LIMIT 30`,
            [contentId]
          );
    return jsonResp({ ok: true, revisions: revRows });
  }

  if (path === '/api/admin/content/revisions/restore' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 32 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const contentId = Number(parsed.data.content_id);
    const revisionId = Number(parsed.data.revision_id);
    if (!Number.isInteger(contentId) || contentId <= 0 || !Number.isInteger(revisionId) || revisionId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid content_id or revision_id' }, 400);
    }

    const existing = await ctx.db.first('SELECT id, post_type, author_id FROM content WHERE id = ?', [contentId]);
    if (!existing) return jsonResp({ ok: false, error: 'Content not found' }, 404);
    if (user.role === 'author' && existing.author_id !== user.id) return forbiddenResp(true);

    const rev = await ctx.db.first('SELECT id, content_id, lang, title, body_html FROM revisions WHERE id = ? AND content_id = ?', [
      revisionId,
      contentId,
    ]);
    if (!rev) return jsonResp({ ok: false, error: 'Revision not found' }, 404);

    // Snapshot current live version first so restore is always undoable
    const current = await ctx.db.first(
      'SELECT title, body_html, slug FROM content_translations WHERE content_id = ? AND lang = ?',
      [contentId, rev.lang]
    );
    if (current) {
      await ctx.db.run(
        'INSERT INTO revisions (content_id, lang, title, body_html, editor_id) VALUES (?, ?, ?, ?, ?)',
        [contentId, rev.lang, current.title || '', current.body_html || '', user.id]
      );
    }

    const cleanHtml = sanitizeHtml(rev.body_html || '');
    const plainText = stripHtmlToText(cleanHtml);
    const safeTitle = String(rev.title || '').trim() || current?.title || 'Restored Entry';
    const safeSlug = current?.slug || (await resolveUniqueContentSlug(ctx, rev.lang, safeTitle, contentId, contentId));

    await ctx.db.run(
      `INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(content_id, lang) DO UPDATE SET
         title = excluded.title, body_html = excluded.body_html, body_text = excluded.body_text, updated_at = datetime('now')`,
      [contentId, rev.lang, safeSlug, safeTitle, cleanHtml, plainText]
    );
    await ctx.db.run("UPDATE content SET updated_at = datetime('now') WHERE id = ?", [contentId]);

    return jsonResp({ ok: true, content_id: contentId, lang: rev.lang, title: safeTitle, body_html: cleanHtml });
  }

  if (path === '/api/admin/terms/create' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/categories', pf.error, 400);
    const form = pf.form;
    const taxonomy = form.get('taxonomy') === 'tag' ? 'tag' : 'category';
    const termRedirectBack = taxonomy === 'tag' ? '/admin/tags' : '/admin/categories';
    let parentId = null;
    if (taxonomy === 'category' && form.get('parent_id')) {
      const pid = Number(form.get('parent_id'));
      if (Number.isInteger(pid) && pid > 0) {
        const parentRow = await ctx.db.first("SELECT id FROM terms WHERE id = ? AND taxonomy = 'category'", [pid]);
        if (parentRow) parentId = parentRow.id;
      }
    }
    const primaryLang = LANGS.includes(siteConfig.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';
    const baseName = String(form.get(`name_${primaryLang}`) || form.get('name_en') || form.get('name_ar') || '').trim()
      || LANGS.map((l) => String(form.get(`name_${l}`) || '').trim()).find(Boolean) || '';
    const baseDesc = String(form.get(`description_${primaryLang}`) || form.get('description_en') || form.get('description_ar') || '').trim();
    const slugEnInput = String(form.get('slug_en') || '').trim();

    if (!baseName) {
      return formErrorResp(request, termRedirectBack, 'Term name is required', 400);
    }
    const ins = await ctx.db.run('INSERT INTO terms (taxonomy, parent_id) VALUES (?, ?)', [taxonomy, parentId]);
    const termId = ins.lastRowId;
    for (const l of LANGS) {
      const name = String(form.get(`name_${l}`) || '').trim() || baseName;
      const desiredSlug = (l === 'en' && slugEnInput) ? slugEnInput : (String(form.get(`slug_${l}`) || '').trim() || name);
      const slug = await resolveUniqueTermSlug(ctx, l, desiredSlug, termId);
      const langDesc = String(form.get(`description_${l}`) ?? '').trim();
      const descVal = langDesc || (l === primaryLang ? baseDesc : '');
      await ctx.db.run(
        'INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)',
        [termId, l, slug, name, descVal]
      );
    }
    return redirect(termRedirectBack);
  }

  if (path === '/api/admin/terms/update' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/categories', pf.error, 400);
    const form = pf.form;
    let termBack = form.get('taxonomy') === 'tag' ? '/admin/tags' : '/admin/categories';
    const termId = Number(form.get('id'));
    if (!Number.isInteger(termId) || termId <= 0) {
      return formErrorResp(request, termBack, 'Invalid term id', 400);
    }
    const existingTerm = await ctx.db.first('SELECT id, taxonomy, parent_id FROM terms WHERE id = ?', [termId]);
    if (!existingTerm) {
      return formErrorResp(request, termBack, 'Term not found', 404);
    }
    const taxonomy = existingTerm.taxonomy === 'tag' ? 'tag' : 'category';
    termBack = taxonomy === 'tag' ? '/admin/tags' : '/admin/categories';
    let parentId = null;
    if (taxonomy === 'category' && form.get('parent_id')) {
      const pid = Number(form.get('parent_id'));
      if (!Number.isInteger(pid) || pid <= 0) {
        return formErrorResp(request, termBack, 'Invalid parent_id', 400);
      }
      const parentRow = await ctx.db.first("SELECT id FROM terms WHERE id = ? AND taxonomy = 'category'", [pid]);
      if (!parentRow) {
        return formErrorResp(request, termBack, 'Parent category not found', 400);
      }
      if (await wouldCreateTermCycle(ctx, termId, pid)) {
        return formErrorResp(request, termBack, 'Invalid parent_id: circular hierarchy is not allowed', 400);
      }
      parentId = pid;
    }

    const primaryLang = LANGS.includes(siteConfig.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';
    const baseName = String(form.get(`name_${primaryLang}`) || form.get('name_en') || form.get('name_ar') || '').trim()
      || LANGS.map((l) => String(form.get(`name_${l}`) || '').trim()).find(Boolean) || '';
    if (!baseName) {
      return formErrorResp(request, termBack, 'Term name is required', 400);
    }
    const hasPrimaryDesc = form.has(`description_${primaryLang}`);
    const baseDesc = hasPrimaryDesc ? String(form.get(`description_${primaryLang}`) ?? '').trim() : null;

    await ctx.db.run('UPDATE terms SET parent_id = ? WHERE id = ?', [parentId, termId]);

    const existingTrans = await ctx.db.all('SELECT lang, slug, name, description FROM term_translations WHERE term_id = ?', [termId]);
    const existingByLang = Object.fromEntries(existingTrans.map((tr) => [tr.lang, tr]));

    for (const l of LANGS) {
      const prev = existingByLang[l];
      const submittedName = String(form.get(`name_${l}`) || '').trim();
      const name = submittedName || (l === primaryLang ? baseName : prev?.name || baseName);
      const submittedSlug = String(form.get(`slug_${l}`) || '').trim();
      let desiredSlug;
      if (submittedSlug) {
        desiredSlug = submittedSlug;
      } else if (prev?.slug && (!submittedName || submittedName === prev.name)) {
        desiredSlug = prev.slug;
      } else {
        desiredSlug = name;
      }
      const slug = await resolveUniqueTermSlug(ctx, l, desiredSlug, termId, termId);
      const hasLangDesc = form.has(`description_${l}`);
      const desc = hasLangDesc
        ? String(form.get(`description_${l}`) ?? '').trim()
        : (l === primaryLang && hasPrimaryDesc ? baseDesc : (prev?.description || ''));
      await ctx.db.run(
        `INSERT INTO term_translations (term_id, lang, slug, name, description)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(term_id, lang) DO UPDATE SET
           slug = excluded.slug, name = excluded.name, description = excluded.description`,
        [termId, l, slug, name, desc]
      );
    }

    return redirect(termBack);
  }

  if (path === '/api/admin/terms/delete' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/categories', pf.error, 400);
    const form = pf.form;
    const id = Number(form.get('id'));
    const taxonomy = form.get('taxonomy') === 'tag' ? 'tag' : 'category';
    const termBack = taxonomy === 'tag' ? '/admin/tags' : '/admin/categories';
    if (!Number.isInteger(id) || id <= 0) {
      return formErrorResp(request, termBack, 'Invalid term id', 400);
    }
    await ctx.db.run('DELETE FROM terms WHERE id = ?', [id]);
    return redirect(termBack);
  }

  async function resolveValidatedUploadedToId(rawId) {
    const num = Number(rawId);
    if (!Number.isInteger(num) || num <= 0) return null;
    const row =
      user.role === 'author'
        ? await ctx.db.first('SELECT id FROM content WHERE id = ? AND author_id = ?', [num, user.id])
        : await ctx.db.first('SELECT id FROM content WHERE id = ?', [num]);
    return row ? row.id : null;
  }

  if (path === '/api/admin/media/list' && request.method === 'GET') {
    const typeFilter = String(url.searchParams.get('type') || '').trim();
    const monthFilter = String(url.searchParams.get('month') || '').trim();
    const rawFolder = String(url.searchParams.get('folder') || '').trim();
    const q = String(url.searchParams.get('q') || '').trim();
    const rawLimit = Number(url.searchParams.get('limit') || 120);
    const limit = Math.min(200, Math.max(1, Number.isInteger(rawLimit) ? rawLimit : 120));

    const where = ['1=1'];
    const params = [];
    if (user.role === 'author') {
      where.push('m.uploaded_by = ?');
      params.push(user.id);
    }
    if (['image', 'audio', 'video', 'document', 'spreadsheet', 'archive', 'other'].includes(typeFilter)) {
      where.push('m.media_category = ?');
      params.push(typeFilter);
    }
    if (monthFilter && /^\d{4}-\d{2}$/.test(monthFilter)) {
      where.push("m.created_at LIKE ? ESCAPE '\\'");
      params.push(`${escapeLikePattern(monthFilter)}%`);
    }
    if (rawFolder === '__unfiled__') {
      where.push("COALESCE(m.folder, '') = ''");
    } else if (rawFolder) {
      const cleanFolder = sanitizeMediaFolder(rawFolder);
      if (cleanFolder) {
        where.push('m.folder = ?');
        params.push(cleanFolder);
      }
    }
    if (q) {
      const pat = `%${escapeLikePattern(q)}%`;
      where.push("(m.file_name LIKE ? ESCAPE '\\' OR m.title LIKE ? ESCAPE '\\' OR m.alt_text LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }
    const [items, folderRows] = await Promise.all([
      ctx.db.all(
        `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.media_category, m.file_size, m.dimensions,
                m.alt_text, m.title, m.caption, m.description, m.robots_noimageindex, m.uploaded_to_id,
                m.focal_x, m.focal_y, m.folder, m.created_at,
                COALESCE(u.display_name, u.username, 'Admin') AS author_name
         FROM media m
         LEFT JOIN users u ON u.id = m.uploaded_by
         WHERE ${where.join(' AND ')}
         ORDER BY m.id DESC LIMIT ?`,
        [...params, limit]
      ),
      (user.role === 'author'
        ? ctx.db.all("SELECT DISTINCT folder FROM media WHERE folder != '' AND uploaded_by = ? ORDER BY folder ASC", [user.id])
        : ctx.db.all("SELECT DISTINCT folder FROM media WHERE folder != '' ORDER BY folder ASC")
      ).catch(() => []),
    ]);
    const folders = (folderRows || []).map((r) => r.folder).filter(Boolean);
    return jsonResp({ ok: true, items, folders });
  }

  if (path === '/api/admin/media/usage' && request.method === 'GET') {
    const mediaId = Number(url.searchParams.get('id'));
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid media id' }, 400);
    }
    const mediaRow = await ctx.db.first('SELECT id, storage_key, uploaded_by FROM media WHERE id = ?', [mediaId]);
    if (!mediaRow) return jsonResp({ ok: false, error: 'Media not found' }, 404);
    if (user.role === 'author' && mediaRow.uploaded_by !== user.id) return forbiddenResp(true);

    const pLang = LANGS.includes(siteConfig.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';
    const ownerSql = user.role === 'author' ? ' AND c.author_id = ?' : '';
    const ownerArgs = user.role === 'author' ? [user.id] : [];

    const featuredRows = await ctx.db.all(
      `SELECT c.id, c.post_type, c.status,
              COALESCE(ct.lang, ct_en.lang, ?) AS lang,
              COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title
       FROM content c
       LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
       WHERE c.featured_media_id = ? AND c.status != 'trash'${ownerSql}
       ORDER BY c.id DESC LIMIT 100`,
      [pLang, pLang, mediaId, ...ownerArgs]
    );

    const rawKey = String(mediaRow.storage_key || '');
    const segEncodedKey = encodeMediaUrlPath(rawKey);
    const fullEncodedKey = encodeURIComponent(rawKey);
    const keyRawPat = `%/media/${escapeLikePattern(rawKey)}%`;
    const keySegPat = `%/media/${escapeLikePattern(segEncodedKey)}%`;
    const keyFullPat = `%/media/${escapeLikePattern(fullEncodedKey)}%`;
    const bodyRows = await ctx.db.all(
      `SELECT DISTINCT c.id, c.post_type, c.status, ct.lang, ct.title
       FROM content_translations ct
       JOIN content c ON c.id = ct.content_id
       WHERE c.status != 'trash'
         AND (ct.body_html LIKE ? ESCAPE '\\' OR ct.body_html LIKE ? ESCAPE '\\' OR ct.body_html LIKE ? ESCAPE '\\')${ownerSql}
       ORDER BY c.id DESC LIMIT 100`,
      [keyRawPat, keySegPat, keyFullPat, ...ownerArgs]
    );

    const merged = new Map();
    for (const r of featuredRows) {
      merged.set(`content:${r.id}`, { id: r.id, post_type: r.post_type, status: r.status, lang: r.lang, title: r.title, usage_type: 'featured' });
    }
    for (const r of bodyRows) {
      const mKey = `content:${r.id}`;
      if (merged.has(mKey)) {
        if (merged.get(mKey).usage_type === 'featured') {
          merged.get(mKey).usage_type = 'featured+body';
        }
      } else {
        merged.set(mKey, { id: r.id, post_type: r.post_type, status: r.status, lang: r.lang, title: r.title, usage_type: 'body' });
      }
    }

    const colItems = await ctx.db
      .all(
        `SELECT ci.id, ci.title, ci.status, ct.slug AS collection_slug
         FROM collection_items ci
         JOIN content_types ct ON ct.id = ci.type_id
         WHERE ci.status != 'trash'${user.role === 'author' ? ' AND ci.author_id = ?' : ''}
           AND (ci.data_json LIKE ? ESCAPE '\\' OR ci.data_json LIKE ? ESCAPE '\\' OR ci.data_json LIKE ? ESCAPE '\\')
         LIMIT 40`,
        [...(user.role === 'author' ? [user.id] : []), keyRawPat, keySegPat, keyFullPat]
      )
      .catch(() => []);
    for (const ci of colItems) {
      merged.set(`collection:${ci.id}`, {
        id: ci.id,
        post_type: `collection:${ci.collection_slug}`,
        status: ci.status,
        lang: pLang,
        title: ci.title || `#${ci.id}`,
        usage_type: 'collection',
      });
    }

    if (isEditorOrAdmin) {
      const [secRows, bylineRows, settingRows] = await Promise.all([
        ctx.db
          .all(
            `SELECT id, name, slug FROM sections
             WHERE body_html LIKE ? ESCAPE '\\' OR body_html LIKE ? ESCAPE '\\' OR body_html LIKE ? ESCAPE '\\'
             LIMIT 40`,
            [keyRawPat, keySegPat, keyFullPat]
          )
          .catch(() => []),
        ctx.db
          .all(
            `SELECT id, name, slug FROM bylines
             WHERE avatar_url LIKE ? ESCAPE '\\' OR avatar_url LIKE ? ESCAPE '\\' OR avatar_url LIKE ? ESCAPE '\\'
             LIMIT 40`,
            [keyRawPat, keySegPat, keyFullPat]
          )
          .catch(() => []),
        ctx.db
          .all(
            `SELECT key FROM settings
             WHERE key IN ('site_config', 'seo_global', 'seo_pro_config', 'homepage_config')
               AND (value_json LIKE ? ESCAPE '\\' OR value_json LIKE ? ESCAPE '\\' OR value_json LIKE ? ESCAPE '\\')
             LIMIT 10`,
            [keyRawPat, keySegPat, keyFullPat]
          )
          .catch(() => []),
      ]);
      for (const s of secRows) {
        merged.set(`section:${s.id}`, { id: s.id, post_type: 'section', status: 'published', lang: pLang, title: s.name || s.slug, usage_type: 'section' });
      }
      for (const b of bylineRows) {
        merged.set(`byline:${b.id}`, { id: b.id, post_type: 'byline', status: 'published', lang: pLang, title: b.name || b.slug, usage_type: 'avatar' });
      }
      for (const st of settingRows) {
        merged.set(`setting:${st.key}`, { id: 0, post_type: 'setting', status: 'published', lang: pLang, title: `Settings (${st.key})`, usage_type: 'setting' });
      }
    }

    const items = Array.from(merged.values());
    return jsonResp({ ok: true, id: mediaId, usage_count: items.length, items });
  }

  if (path === '/api/admin/media/upload' && request.method === 'POST') {
    if (!ctx.storage) return jsonResp({ ok: false, error: 'Storage adapter unavailable' }, 500);
    const medRl = checkRateLimit(`media-write:${user.id}`, {
      maxRequests: demoMode ? 15 : 120,
      windowMs: 10 * 60 * 1000,
    });
    if (!medRl.allowed) {
      return jsonResp({ ok: false, error: 'Media upload rate limit exceeded. Please try again later.' }, 429, {
        'Retry-After': String(medRl.retryAfterSec || 60),
      });
    }
    if (demoMode) {
      const stats = await ctx.db.first('SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS bytes FROM media');
      if (Number(stats?.cnt || 0) >= 30 || Number(stats?.bytes || 0) >= 25 * 1024 * 1024) {
        return jsonResp({ ok: false, error: 'Demo Sandbox media storage quota reached.' }, 403);
      }
    }
    const MAX_UPLOAD_BYTES = demoMode ? 5 * 1024 * 1024 : 25 * 1024 * 1024;
    const contentLen = Number(request.headers.get('Content-Length') || 0);
    if (Number.isFinite(contentLen) && contentLen > MAX_UPLOAD_BYTES + 65536) {
      return jsonResp({ ok: false, error: `File exceeds ${demoMode ? '5' : '25'} MB limit` }, 413);
    }
    const pf = await safeFormData(request, MAX_UPLOAD_BYTES + 65536);
    if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
    const form = pf.form;
    const file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') {
      return jsonResp({ ok: false, error: 'No file provided' }, 400);
    }
    if (typeof file.size === 'number' && file.size > MAX_UPLOAD_BYTES) {
      return jsonResp({ ok: false, error: `File exceeds ${demoMode ? '5' : '25'} MB limit` }, 413);
    }
    const buf = await file.arrayBuffer();
    if (buf.byteLength > MAX_UPLOAD_BYTES) {
      return jsonResp({ ok: false, error: `File exceeds ${demoMode ? '5' : '25'} MB limit` }, 413);
    }
    const uploadedToId = await resolveValidatedUploadedToId(form.get('uploaded_to_id'));
    const rawName = String(file.name || 'upload.bin').slice(0, 120);
    const rawMime = file.type || 'application/octet-stream';
    const sniff = sniffSafeMedia(buf, rawMime, rawName);
    if (!sniff.ok) {
      return jsonResp({ ok: false, error: sniff.error || 'Unsupported or unsafe file type' }, 400);
    }
    const baseStem = rawName.slice(0, 100).replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.meta\.json$/i, '').replace(/\.[a-zA-Z0-9]+$/, '') || 'upload';
    const canonicalInput = `${baseStem}.${sniff.ext}`;
    const focalX = clampFocalCoord(form.get('focal_x'), 50);
    const focalY = clampFocalCoord(form.get('focal_y'), 50);
    const folder = sanitizeMediaFolder(form.get('folder') || '');
    const opt = await optimizeImageWithPlugoSpeed(ctx, {
      bytes: buf,
      fileName: canonicalInput,
      mimeType: sniff.mime,
      focalX,
      focalY,
    });
    const finalBuf = opt.bytes;
    const mime = opt.mimeType || sniff.mime;
    const finalExt = mime === 'image/avif' ? 'avif' : mime === 'image/webp' ? 'webp' : sniff.ext;
    const safeName = `${baseStem}.${finalExt}`;
    const storageKey = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${randomShortHex()}-${safeName}`;
    const mediaCat = detectMediaCategory(mime);
    const mediaUrlPath = `/media/${encodeMediaUrlPath(storageKey)}`;

    await ctx.storage.put(storageKey, finalBuf, { contentType: mime });
    const ins = await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by, uploaded_to_id, title, focal_x, focal_y, folder)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [storageKey, safeName, finalExt, mime, mediaCat, finalBuf.byteLength, mediaUrlPath, user.id, uploadedToId, safeName, focalX, focalY, folder]
    );
    const created = await ctx.db.first(
      `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.media_category, m.file_size, m.dimensions,
              m.alt_text, m.title, m.caption, m.description, m.robots_noimageindex, m.uploaded_to_id,
              m.focal_x, m.focal_y, m.folder, m.created_at,
              COALESCE(u.display_name, u.username, 'Admin') AS author_name
       FROM media m LEFT JOIN users u ON u.id = m.uploaded_by WHERE m.id = ?`,
      [ins.lastRowId]
    );
    await dispatchWebhooks(ctx, 'media.uploaded', {
      id: ins.lastRowId,
      storage_key: storageKey,
      mime_type: mime,
      file_name: safeName,
    });
    return jsonResp({ ok: true, id: ins.lastRowId, url: mediaUrlPath, storage_key: storageKey, item: created });
  }

  if (path === '/api/admin/media/import-url' && request.method === 'POST') {
    if (!ctx.storage) return jsonResp({ ok: false, error: 'Storage adapter unavailable' }, 500);
    const medRl = checkRateLimit(`media-write:${user.id}`, {
      maxRequests: demoMode ? 15 : 60,
      windowMs: 10 * 60 * 1000,
    });
    if (!medRl.allowed) {
      return jsonResp({ ok: false, error: 'Media import rate limit exceeded. Please try again later.' }, 429, {
        'Retry-After': String(medRl.retryAfterSec || 60),
      });
    }
    const parsed = await readBoundedJson(request, 32 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const rawUrl = String(data.url || '').trim();
    if (!rawUrl) return jsonResp({ ok: false, error: 'URL is required' }, 400);

    const imageOnly = Boolean(data.image_only);
    let fetched;
    try {
      fetched = await safeFetchExternal(rawUrl, {
        method: 'GET',
        maxBytes: 15 * 1024 * 1024,
        maxRedirects: 3,
        timeoutMs: 12000,
      });
    } catch (err) {
      return jsonResp({ ok: false, error: `Blocked or unreachable URL: ${err.message}` }, 400);
    }

    if (!fetched.response || !fetched.response.ok) {
      return jsonResp({ ok: false, error: `Remote server returned HTTP ${fetched.response?.status || 502}` }, 400);
    }

    let urlFileName = 'imported';
    try {
      const parsedFinal = new URL(fetched.finalUrl || rawUrl);
      const seg = parsedFinal.pathname.split('/').filter(Boolean).pop() || 'imported';
      urlFileName = seg.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'imported';
    } catch {}

    const declaredMime = fetched.response.headers.get('content-type') || '';
    const check = sniffSafeMedia(fetched.bytes, declaredMime, urlFileName, { imageOnly });
    if (!check.ok) {
      return jsonResp({ ok: false, error: check.error }, 400);
    }

    const baseName = urlFileName.includes('.') ? urlFileName.replace(/\.[^.]+$/, '') : urlFileName;
    const safeName = `${baseName.slice(0, 100) || 'imported'}.${check.ext}`;
    const storageKey = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${randomShortHex()}-${safeName}`;
    const mediaUrlPath = `/media/${encodeMediaUrlPath(storageKey)}`;
    const uploadedToId = await resolveValidatedUploadedToId(data.uploaded_to_id);
    const altText = String(data.alt_text || '').trim().slice(0, 300);
    const titleText = String(data.title || safeName).trim().slice(0, 200) || safeName;
    const captionText = String(data.caption || '').trim().slice(0, 500);

    await ctx.storage.put(storageKey, fetched.bytes, { contentType: check.mime });
    const ins = await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, original_url, uploaded_by, uploaded_to_id, alt_text, title, caption)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        storageKey,
        safeName,
        check.ext,
        check.mime,
        check.category,
        fetched.bytes.byteLength,
        mediaUrlPath,
        user.id,
        uploadedToId,
        altText,
        titleText,
        captionText,
      ]
    );
    const created = await ctx.db.first(
      `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.media_category, m.file_size, m.dimensions,
              m.alt_text, m.title, m.caption, m.description, m.robots_noimageindex, m.uploaded_to_id,
              m.focal_x, m.focal_y, m.folder, m.created_at,
              COALESCE(u.display_name, u.username, 'Admin') AS author_name
       FROM media m LEFT JOIN users u ON u.id = m.uploaded_by WHERE m.id = ?`,
      [ins.lastRowId]
    );
    await dispatchWebhooks(ctx, 'media.uploaded', {
      id: ins.lastRowId,
      storage_key: storageKey,
      mime_type: check.mime,
      file_name: safeName,
    });
    return jsonResp({ ok: true, id: ins.lastRowId, storage_key: storageKey, item: created }, 201);
  }

  if (path === '/api/admin/media/focal' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let rawId = 0;
    let rawX;
    let rawY;
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 16 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      rawId = Number(parsed.data?.id);
      rawX = parsed.data?.focal_x;
      rawY = parsed.data?.focal_y;
    } else {
      const pf = await safeFormData(request, 16 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      rawId = Number(pf.form.get('id'));
      rawX = pf.form.get('focal_x');
      rawY = pf.form.get('focal_y');
    }
    if (!Number.isInteger(rawId) || rawId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid media id' }, 400);
    }
    if (!Number.isFinite(Number(rawX)) || !Number.isFinite(Number(rawY))) {
      return jsonResp({ ok: false, error: 'Valid numeric focal_x and focal_y coordinates (0-100) are required' }, 400);
    }
    const existingMedia = await ctx.db.first('SELECT id, uploaded_by FROM media WHERE id = ?', [rawId]);
    if (!existingMedia) return jsonResp({ ok: false, error: 'Media not found' }, 404);
    if (user.role === 'author' && existingMedia.uploaded_by !== user.id) return forbiddenResp(true);
    const focal_x = clampFocalCoord(rawX, 50);
    const focal_y = clampFocalCoord(rawY, 50);
    await ctx.db.run('UPDATE media SET focal_x = ?, focal_y = ? WHERE id = ?', [focal_x, focal_y, rawId]);
    return jsonResp({ ok: true, id: rawId, focal_x, focal_y });
  }

  if ((path === '/api/admin/media/update' || path === '/api/admin/media/meta') && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let data = {};
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 64 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      data = parsed.data || {};
    } else {
      const pf = await safeFormData(request, 64 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      data = {
        id: pf.form.get('id'),
        alt_text: pf.form.get('alt_text'),
        title: pf.form.get('title'),
        caption: pf.form.get('caption'),
        description: pf.form.get('description'),
        robots_noimageindex: pf.form.get('robots_noimageindex') === '1' || pf.form.get('robots_noimageindex') === 'true',
        ...(pf.form.has('folder') ? { folder: pf.form.get('folder') } : {}),
        ...(pf.form.has('focal_x') ? { focal_x: pf.form.get('focal_x') } : {}),
        ...(pf.form.has('focal_y') ? { focal_y: pf.form.get('focal_y') } : {}),
      };
    }
    const mediaId = Number(data.id);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid media id' }, 400);
    }
    const existingMedia = await ctx.db.first('SELECT id, uploaded_by, folder, focal_x, focal_y FROM media WHERE id = ?', [mediaId]);
    if (!existingMedia) return jsonResp({ ok: false, error: 'Media not found' }, 404);
    if (user.role === 'author' && existingMedia.uploaded_by !== user.id) return forbiddenResp(true);
    const nextFolder = data.folder !== undefined ? sanitizeMediaFolder(data.folder) : String(existingMedia.folder || '');
    const nextFocalX = data.focal_x !== undefined ? clampFocalCoord(data.focal_x, existingMedia.focal_x ?? 50) : (existingMedia.focal_x ?? 50);
    const nextFocalY = data.focal_y !== undefined ? clampFocalCoord(data.focal_y, existingMedia.focal_y ?? 50) : (existingMedia.focal_y ?? 50);
    await ctx.db.run(
      `UPDATE media SET alt_text = ?, title = ?, caption = ?, description = ?, robots_noimageindex = ?, folder = ?, focal_x = ?, focal_y = ? WHERE id = ?`,
      [
        String(data.alt_text ?? ''),
        String(data.title ?? ''),
        String(data.caption ?? ''),
        String(data.description ?? ''),
        data.robots_noimageindex ? 1 : 0,
        nextFolder,
        nextFocalX,
        nextFocalY,
        mediaId,
      ]
    );
    return jsonResp({ ok: true, id: mediaId, folder: nextFolder, focal_x: nextFocalX, focal_y: nextFocalY });
  }

  if (path === '/api/admin/media/edit-image' && request.method === 'POST') {
    if (!ctx.storage) return jsonResp({ ok: false, error: 'Storage adapter unavailable' }, 500);
    const medRl = checkRateLimit(`media-write:${user.id}`, {
      maxRequests: demoMode ? 15 : 120,
      windowMs: 10 * 60 * 1000,
    });
    if (!medRl.allowed) {
      return jsonResp({ ok: false, error: 'Media edit rate limit exceeded. Please try again later.' }, 429, {
        'Retry-After': String(medRl.retryAfterSec || 60),
      });
    }
    const pf = await safeFormData(request, 10 * 1024 * 1024 + 65536);
    if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
    const form = pf.form;
    const mediaId = Number(form.get('id'));
    const mode = String(form.get('mode') || 'copy').toLowerCase() === 'replace' ? 'replace' : 'copy';
    const file = form.get('file');
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid media id' }, 400);
    }
    if (!file || typeof file.arrayBuffer !== 'function') {
      return jsonResp({ ok: false, error: 'Edited image file is required' }, 400);
    }
    const existingMedia = await ctx.db.first('SELECT * FROM media WHERE id = ?', [mediaId]);
    if (!existingMedia) return jsonResp({ ok: false, error: 'Media not found' }, 404);
    if (user.role === 'author' && existingMedia.uploaded_by !== user.id) return forbiddenResp(true);
    if (
      existingMedia.media_category !== 'image' ||
      !['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(
        String(existingMedia.mime_type || '').toLowerCase()
      )
    ) {
      return jsonResp({ ok: false, error: 'Only raster images (PNG, JPEG, WebP, GIF, AVIF) can be edited' }, 400);
    }

    if (demoMode && mode === 'copy') {
      const stats = await ctx.db.first('SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS bytes FROM media');
      if (Number(stats?.cnt || 0) >= 30 || Number(stats?.bytes || 0) >= 25 * 1024 * 1024) {
        return jsonResp({ ok: false, error: 'Demo Sandbox media storage quota reached.' }, 403);
      }
    }

    const MAX_EDIT_BYTES = demoMode ? 5 * 1024 * 1024 : 10 * 1024 * 1024;
    if (typeof file.size === 'number' && file.size > MAX_EDIT_BYTES) {
      return jsonResp({ ok: false, error: `Edited image exceeds ${demoMode ? '5' : '10'} MB limit` }, 413);
    }
    const buf = await file.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_EDIT_BYTES) {
      return jsonResp(
        { ok: false, error: buf.byteLength > MAX_EDIT_BYTES ? `Edited image exceeds ${demoMode ? '5' : '10'} MB limit` : 'Invalid edited image size' },
        buf.byteLength > MAX_EDIT_BYTES ? 413 : 400
      );
    }
    const bytes = new Uint8Array(buf);
    const check = sniffSafeMedia(bytes, String(file.type || ''), String(file.name || 'edited.png'), { imageOnly: true });
    if (!check.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(check.mime)) {
      return jsonResp({ ok: false, error: 'Only valid PNG, JPEG, or WebP images are allowed' }, 400);
    }
    const rawDim = String(form.get('dimensions') || '').trim();
    const dimensions = /^\d{1,5}x\d{1,5}$/.test(rawDim) ? rawDim : (existingMedia.dimensions || '');
    const focalX = clampFocalCoord(existingMedia.focal_x, 50);
    const focalY = clampFocalCoord(existingMedia.focal_y, 50);
    const optEdit = await optimizeImageWithPlugoSpeed(ctx, {
      bytes: buf,
      fileName: existingMedia.file_name || `edited.${check.ext}`,
      mimeType: check.mime,
      focalX,
      focalY,
    });
    const finalEditBuf = optEdit.bytes;
    const finalEditMime = optEdit.mimeType || check.mime;
    const finalEditExt = finalEditMime === 'image/avif' ? 'avif' : finalEditMime === 'image/webp' ? 'webp' : check.ext;

    const baseName =
      String(existingMedia.file_name || 'image')
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '_')
        .slice(0, 80) || 'image';

    if (mode === 'replace') {
      const safeReplaceName = `${baseName}.${finalEditExt}`;
      const newStorageKey = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${randomShortHex()}-${safeReplaceName}`;
      const newMediaUrl = `/media/${encodeMediaUrlPath(newStorageKey)}`;
      await ctx.storage.put(newStorageKey, finalEditBuf, { contentType: finalEditMime });
      await ctx.db.run(
        `UPDATE media SET storage_key = ?, file_name = ?, mime_type = ?, file_type = ?, file_size = ?, dimensions = ?, original_url = ? WHERE id = ?`,
        [newStorageKey, safeReplaceName, finalEditMime, finalEditExt, finalEditBuf.byteLength, dimensions, newMediaUrl, mediaId]
      );
      if (existingMedia.storage_key && existingMedia.storage_key !== newStorageKey) {
        await ctx.storage.delete(existingMedia.storage_key).catch(() => {});
      }
      const updated = await ctx.db.first(
        `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.media_category, m.file_size, m.dimensions,
                m.alt_text, m.title, m.caption, m.description, m.robots_noimageindex, m.uploaded_to_id,
                m.focal_x, m.focal_y, m.folder, m.created_at,
                COALESCE(u.display_name, u.username, 'Admin') AS author_name
         FROM media m LEFT JOIN users u ON u.id = m.uploaded_by WHERE m.id = ?`,
        [mediaId]
      );
      return jsonResp({ ok: true, mode: 'replace', id: mediaId, storage_key: newStorageKey, item: updated });
    }

    const safeName = `${baseName}-edited.${finalEditExt}`;
    const storageKey = `${new Date().toISOString().slice(0, 7)}/${Date.now()}-${randomShortHex()}-${safeName}`;
    const mediaUrlPath = `/media/${encodeMediaUrlPath(storageKey)}`;
    await ctx.storage.put(storageKey, finalEditBuf, { contentType: finalEditMime });
    const ins = await ctx.db.run(
      `INSERT INTO media (storage_key, file_name, file_type, mime_type, media_category, file_size, dimensions, original_url, uploaded_by, uploaded_to_id, alt_text, title, caption, description, focal_x, focal_y, folder)
       VALUES (?, ?, ?, ?, 'image', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        storageKey,
        safeName,
        finalEditExt,
        finalEditMime,
        finalEditBuf.byteLength,
        dimensions,
        mediaUrlPath,
        user.id,
        existingMedia.uploaded_to_id ?? null,
        existingMedia.alt_text || '',
        existingMedia.title ? `${existingMedia.title} (Edited)` : safeName,
        existingMedia.caption || '',
        existingMedia.description || '',
        focalX,
        focalY,
        String(existingMedia.folder || ''),
      ]
    );
    const created = await ctx.db.first(
      `SELECT m.id, m.storage_key, m.file_name, m.mime_type, m.media_category, m.file_size, m.dimensions,
              m.alt_text, m.title, m.caption, m.description, m.robots_noimageindex, m.uploaded_to_id,
              m.focal_x, m.focal_y, m.folder, m.created_at,
              COALESCE(u.display_name, u.username, 'Admin') AS author_name
       FROM media m LEFT JOIN users u ON u.id = m.uploaded_by WHERE m.id = ?`,
      [ins.lastRowId]
    );
    await dispatchWebhooks(ctx, 'media.uploaded', {
      id: ins.lastRowId,
      storage_key: storageKey,
      mime_type: finalEditMime,
      file_name: safeName,
    });
    return jsonResp({ ok: true, mode: 'copy', id: ins.lastRowId, storage_key: storageKey, item: created }, 201);
  }

  if (path === '/api/admin/media/delete' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const mediaId = Number(data.id);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid media id' }, 400);
    }
    const row = await ctx.db.first('SELECT storage_key, uploaded_by FROM media WHERE id = ?', [mediaId]);
    if (!row) return jsonResp({ ok: false, error: 'Media not found' }, 404);
    if (user.role === 'author' && row.uploaded_by !== user.id) return forbiddenResp(true);
    await ctx.db.run('UPDATE content SET featured_media_id = NULL WHERE featured_media_id = ?', [mediaId]);
    if (ctx.storage) {
      await ctx.storage.delete(row.storage_key).catch(() => {});
    }
    await ctx.db.run('DELETE FROM media WHERE id = ?', [mediaId]);
    return jsonResp({ ok: true, deleted_id: mediaId });
  }

  if (path === '/api/admin/settings/save' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/settings', pf.error, 400);
    const form = pf.form;
    const tab = String(form.get('tab') || 'general');
    const errBack = `/admin/settings?tab=${encodeURIComponent(tab)}`;

    if (tab === 'security') {
      if (demoMode) {
        return formErrorResp(request, errBack, 'Action disabled in live Demo Mode (sandbox resets hourly).', 403);
      }
      const rawLoginInput = String(form.get('admin_login_path') || '/admin/login').trim() || '/admin/login';
      const loginPathCheck = normalizeAdminLoginPath(rawLoginInput);
      if (!loginPathCheck.ok) {
        return formErrorResp(request, errBack, 'Invalid admin login path (use /admin/login or a clean /custom-path that does not collide with system or language routes).', 400);
      }

      await setSetting(ctx, 'seo_global', {
        ...seoGlobal,
        allow_indexing: form.get('allow_indexing') === '1',
        robots_txt: String(form.get('robots_txt') || ''),
      });
      await setSetting(ctx, 'site_config', {
        ...rawSiteConfig,
        admin_login_path: loginPathCheck.value,
      });
    } else if (tab === 'reading') {
      const hasShareGrid = form.get('social_share_networks_submitted') === '1' || form.has('social_share_networks[]');
      const selectedNetworks = hasShareGrid
        ? [...new Set(form.getAll('social_share_networks[]').map((v) => String(v || '').trim()).filter((v) => SOCIAL_SHARE_NETWORK_IDS.includes(v)))]
        : Array.isArray(rawSiteConfig.social_share_networks)
          ? rawSiteConfig.social_share_networks.filter((v) => SOCIAL_SHARE_NETWORK_IDS.includes(v))
          : undefined;
      await setSetting(ctx, 'site_config', {
        ...rawSiteConfig,
        posts_per_page: Math.min(100, Math.max(1, Number(form.get('posts_per_page') || 12))),
        enable_toc: form.get('enable_toc') === '1',
        enable_social_share: form.get('enable_social_share') === '1',
        ...(selectedNetworks !== undefined ? { social_share_networks: selectedNetworks } : {}),
      });
    } else if (tab === 'social') {
      const socialKeys = ['twitter', 'github', 'linkedin', 'youtube', 'instagram', 'website'];
      const hasCustomArrays = form.has('social_label[]') || form.has('social_url[]');
      if (hasCustomArrays) {
        const labels = form.getAll('social_label[]').map((v) => String(v || '').trim());
        const urls = form.getAll('social_url[]').map((v) => String(v || '').trim());
        const customLinks = [];
        const socialLinks = { twitter: '', github: '', linkedin: '', youtube: '', instagram: '', website: '' };
        const maxRows = Math.min(30, Math.max(labels.length, urls.length));
        for (let i = 0; i < maxRows; i++) {
          const label = (labels[i] || '').slice(0, 60);
          const val = urls[i] || '';
          if (!label && !val) continue;
          if (!label || !val) {
            return formErrorResp(request, errBack, 'Each social link needs both a network name and a URL', 400);
          }
          if (/[\u0000-\u001f\u007f]/.test(val) || val.length > 260) {
            return formErrorResp(request, errBack, `Invalid social URL for ${label}`, 400);
          }
          try {
            const u = new URL(val);
            if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) {
              return formErrorResp(request, errBack, `Social URL for ${label} must be a valid http(s):// link`, 400);
            }
            const cleanUrl = u.toString();
            customLinks.push({ label, url: cleanUrl });
            const low = label.toLowerCase();
            if (low.includes('twitter') || low === 'x') socialLinks.twitter = socialLinks.twitter || cleanUrl;
            else if (low.includes('github')) socialLinks.github = socialLinks.github || cleanUrl;
            else if (low.includes('linkedin')) socialLinks.linkedin = socialLinks.linkedin || cleanUrl;
            else if (low.includes('youtube')) socialLinks.youtube = socialLinks.youtube || cleanUrl;
            else if (low.includes('instagram')) socialLinks.instagram = socialLinks.instagram || cleanUrl;
            else if (low.includes('website') || low === 'site') socialLinks.website = socialLinks.website || cleanUrl;
          } catch {
            return formErrorResp(request, errBack, `Social URL for ${label} must be a valid http(s):// link`, 400);
          }
        }
        await setSetting(ctx, 'site_config', {
          ...rawSiteConfig,
          social_links: socialLinks,
          social_links_custom: customLinks,
        });
      } else {
        const socialLinks = {};
        for (const sk of socialKeys) {
          const val = String(form.get(`social_${sk}`) || '').trim();
          if (!val) {
            socialLinks[sk] = '';
            continue;
          }
          if (/[\u0000-\u001f\u007f]/.test(val) || val.length > 260) {
            return formErrorResp(request, errBack, `Invalid social URL for ${sk}`, 400);
          }
          try {
            const u = new URL(val);
            if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) {
              return formErrorResp(request, errBack, `Social URL for ${sk} must be a valid http(s):// link`, 400);
            }
            socialLinks[sk] = u.toString();
          } catch {
            return formErrorResp(request, errBack, `Social URL for ${sk} must be a valid http(s):// link`, 400);
          }
        }
        const labelMap = { twitter: 'X / Twitter', github: 'GitHub', linkedin: 'LinkedIn', youtube: 'YouTube', instagram: 'Instagram', website: 'Official Website' };
        const customLinks = socialKeys.filter((k) => socialLinks[k]).map((k) => ({ label: labelMap[k], url: socialLinks[k] }));
        await setSetting(ctx, 'site_config', {
          ...rawSiteConfig,
          social_links: socialLinks,
          social_links_custom: customLinks,
        });
      }
    } else if (tab === 'analytics') {
      if (demoMode) {
        return formErrorResp(request, errBack, 'Changing analytics settings is disabled in Demo Sandbox mode.', 403);
      }
      const rules = [
        ['ga4_id', /^G-[A-Z0-9]{6,20}$/, 'GA4 Measurement ID (e.g. G-XXXXXXXXXX)'],
        ['gtm_id', /^GTM-[A-Z0-9]{4,16}$/, 'Google Tag Manager ID (e.g. GTM-XXXXXXX)'],
        ['plausible_domain', /^(?!.*\.\.)[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/, 'Plausible domain (e.g. blog.example.com)'],
        ['gsc_verification', /^[a-zA-Z0-9_-]{8,128}$/, 'Google Search Console verification token'],
        ['meta_pixel_id', /^\d{8,24}$/, 'Meta Pixel ID (digits only)'],
        ['tiktok_pixel_id', /^[A-Z0-9]{8,30}$/, 'TikTok Pixel ID (alphanumeric)'],
        ['snapchat_pixel_id', /^[a-fA-F0-9-]{16,40}$/, 'Snapchat Pixel ID (UUID/hex)'],
      ];
      const analytics = {};
      for (const [key, rx, desc] of rules) {
        const val = String(form.get(key) || '').trim();
        if (!val) {
          analytics[key] = '';
          continue;
        }
        if (!rx.test(val)) {
          return formErrorResp(request, errBack, `Invalid ${desc}`, 400);
        }
        analytics[key] = val;
      }
      analytics.consent_mode_v2 = form.get('consent_mode_v2') === '1';
      await setSetting(ctx, 'site_config', {
        ...rawSiteConfig,
        analytics,
        enable_internal_analytics: form.get('enable_internal_analytics') === '1',
      });
    } else {
      const nextDefaultLang = LANGS.includes(form.get('default_lang'))
        ? form.get('default_lang')
        : LANGS.includes(form.get('primary_author_lang'))
        ? form.get('primary_author_lang')
        : rawSiteConfig.default_lang || rawSiteConfig.primary_author_lang || siteConfig.default_lang || 'en';
      const checkedLangs = form
        .getAll('languages')
        .map((x) => String(x || '').trim().toLowerCase())
        .filter((l) => LANGS.includes(l));
      const enableMulti = form.get('multilingual_mode') === '1';
      const nextLanguages = checkedLangs.length
        ? [nextDefaultLang, ...new Set(checkedLangs.filter((l) => l !== nextDefaultLang))]
        : enableMulti
        ? [nextDefaultLang, ...LANGS.filter((l) => l !== nextDefaultLang)]
        : [nextDefaultLang];
      const rawSiteMode = String(form.get('site_mode') || '').trim().toLowerCase();
      if (form.has('site_mode') && rawSiteMode && !SITE_MODES.includes(rawSiteMode)) {
        return formErrorResp(request, errBack, `Invalid site mode. Allowed: ${SITE_MODES.join(', ')}`, 400);
      }
      const nextSiteMode = SITE_MODES.includes(rawSiteMode)
        ? rawSiteMode
        : normalizeSiteMode(rawSiteConfig.site_mode ?? siteConfig.site_mode, 'fullstack');
      let nextFrontendUrl = rawSiteConfig.frontend_url || '';
      if (form.has('frontend_url')) {
        const fuCheck = normalizeFrontendUrl(form.get('frontend_url'));
        if (!fuCheck.ok) {
          return formErrorResp(request, errBack, fuCheck.error, 400);
        }
        nextFrontendUrl = fuCheck.value;
      }
      let nextPostUrlPattern = rawSiteConfig.post_url_pattern || '';
      if (form.has('post_url_pattern')) {
        const patCheck = normalizeUrlPattern(form.get('post_url_pattern'));
        if (!patCheck.ok) {
          return formErrorResp(request, errBack, patCheck.error, 400);
        }
        nextPostUrlPattern = patCheck.value;
      }
      await setSetting(ctx, 'site_config', {
        ...rawSiteConfig,
        site_name: form.has('site_name')
          ? String(form.get('site_name') || '').trim().slice(0, 120) || rawSiteConfig.site_name || siteConfig.site_name
          : rawSiteConfig.site_name || siteConfig.site_name,
        tagline: form.has('tagline')
          ? String(form.get('tagline') || '').trim().slice(0, 240)
          : (rawSiteConfig.tagline ?? siteConfig.tagline ?? ''),
        site_mode: nextSiteMode,
        frontend_url: nextFrontendUrl,
        post_url_pattern: nextPostUrlPattern,
        admin_lang: ADMIN_LANGS.includes(form.get('admin_lang'))
          ? form.get('admin_lang')
          : rawSiteConfig.admin_lang || siteConfig.admin_lang || 'en',
        default_lang: nextDefaultLang,
        primary_author_lang: nextDefaultLang,
        languages: nextLanguages,
        translation_provider: String(form.get('translation_provider') || 'workers-ai'),
        timezone: String(form.get('timezone') || 'UTC+0'),
      });
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'settings.updated',
      resourceType: 'settings',
      resourceId: tab,
    });
    return redirect(`/admin/settings?tab=${encodeURIComponent(tab)}`);
  }

  if (path === '/api/admin/lang' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin', pf.error, 400);
    const form = pf.form;
    const nextLang = String(form.get('lang') || 'en');
    if (ADMIN_LANGS.includes(nextLang)) {
      await setSetting(ctx, 'site_config', {
        ...rawSiteConfig,
        admin_lang: nextLang,
      });
    }
    const referer = request.headers.get('Referer');
    let backTo = '/admin';
    if (referer) {
      try {
        const refUrl = new URL(referer);
        if (refUrl.origin === url.origin && refUrl.pathname.startsWith('/admin') && !refUrl.pathname.startsWith('//')) {
          backTo = refUrl.pathname + refUrl.search;
        }
      } catch {}
    }
    return redirect(backTo);
  }

  if (path === '/api/admin/users/create' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/users', pf.error, 400);
    const form = pf.form;
    const username = String(form.get('username') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    const email = String(form.get('email') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase().slice(0, 160);
    const displayName = String(form.get('display_name') || username).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
    const role = ['admin', 'editor', 'author', 'contributor', 'subscriber'].includes(form.get('role'))
      ? form.get('role')
      : 'editor';
    const password = String(form.get('password') || '');
    const pwCheck = validatePasswordStrength(password);
    if (!username || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !pwCheck.ok) {
      return formErrorResp(
        request,
        '/admin/users',
        !username || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
          ? 'Valid username and email are required.'
          : pwCheck.error,
        400
      );
    }
    const pwHash = await hashPassword(password);
    let createdId = 0;
    try {
      const ins = await ctx.db.run(
        'INSERT INTO users (username, email, password_hash, role, display_name) VALUES (?, ?, ?, ?, ?)',
        [username, email, pwHash, role, displayName || username]
      );
      createdId = Number(ins?.lastRowId || 0);
    } catch {
      return formErrorResp(request, '/admin/users', 'Username or email already exists', 409);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'user.created',
      resourceType: 'user',
      resourceId: String(createdId || ''),
      details: { username, role },
    });
    return redirect('/admin/users');
  }

  if (path === '/api/admin/users/update' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 32 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const targetId = Number(data.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid user id' }, 400);
    }
    const existing = await ctx.db.first(
      'SELECT id, username, email, role, display_name, is_active, bio, website, location FROM users WHERE id = ?',
      [targetId]
    );
    if (!existing) return jsonResp({ ok: false, error: 'User not found' }, 404);

    const displayName = String(data.display_name ?? existing.display_name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
    const email = String(data.email ?? existing.email).replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase().slice(0, 160);
    if (!displayName) return jsonResp({ ok: false, error: 'Display name is required' }, 400);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResp({ ok: false, error: 'Valid email is required' }, 400);
    }
    const bio =
      data.bio !== undefined
        ? String(data.bio || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 200)
        : String(existing.bio || '');
    const location =
      data.location !== undefined
        ? String(data.location || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100)
        : String(existing.location || '');
    let website = String(existing.website || '');
    if (data.website !== undefined) {
      const rawWeb = String(data.website || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!rawWeb) {
        website = '';
      } else {
        if (rawWeb.length > 255) {
          return jsonResp({ ok: false, error: 'Website URL must be at most 255 characters.' }, 400);
        }
        try {
          const parsedWeb = new URL(rawWeb);
          if ((parsedWeb.protocol !== 'http:' && parsedWeb.protocol !== 'https:') || parsedWeb.username || parsedWeb.password) {
            return jsonResp({ ok: false, error: 'Website must be a valid http:// or https:// URL.' }, 400);
          }
          website = parsedWeb.toString().slice(0, 255);
        } catch {
          return jsonResp({ ok: false, error: 'Website must be a valid http:// or https:// URL.' }, 400);
        }
      }
    }
    const validRoles = ['admin', 'editor', 'author', 'contributor', 'subscriber'];
    const nextRole = data.role !== undefined ? String(data.role) : existing.role;
    if (!validRoles.includes(nextRole)) {
      return jsonResp({ ok: false, error: 'Invalid role' }, 400);
    }
    if (existing.role === 'admin' && nextRole !== 'admin') {
      if (existing.id === user.id) {
        return jsonResp({ ok: false, error: 'You cannot demote your own administrator account' }, 400);
      }
      if (existing.is_active !== 0) {
        const otherActiveAdmins = await ctx.db.first(
          "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?",
          [targetId]
        );
        if (Number(otherActiveAdmins?.n || 0) < 1) {
          return jsonResp({ ok: false, error: 'Cannot demote the last active administrator' }, 400);
        }
      }
    }
    const newPassword = String(data.new_password || '');
    if (newPassword) {
      const pwCheck = validatePasswordStrength(newPassword);
      if (!pwCheck.ok) {
        return jsonResp({ ok: false, error: pwCheck.error }, 400);
      }
    }

    const demotingActiveAdmin = existing.role === 'admin' && nextRole !== 'admin' && existing.is_active !== 0;
    const roleChanged = nextRole !== existing.role;
    const emailChanged = email !== existing.email;
    try {
      const guardClause = demotingActiveAdmin
        ? " AND (SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?) >= 1"
        : '';
      const guardParams = demotingActiveAdmin ? [targetId] : [];
      if (newPassword) {
        const pwHash = await hashPassword(newPassword);
        const upd = await ctx.db.run(
          `UPDATE users SET display_name = ?, email = ?, role = ?, bio = ?, website = ?, location = ?, password_hash = ? WHERE id = ?${guardClause}`,
          [displayName, email, nextRole, bio, website, location, pwHash, targetId, ...guardParams]
        );
        if (demotingActiveAdmin && Number(upd.changes || 0) !== 1) {
          return jsonResp({ ok: false, error: 'Cannot demote the last active administrator' }, 400);
        }
        await ctx.db.batch([
          { sql: 'DELETE FROM sessions WHERE user_id = ?', params: [targetId] },
          { sql: 'DELETE FROM api_tokens WHERE user_id = ?', params: [targetId] },
          { sql: 'DELETE FROM auth_challenges WHERE user_id = ?', params: [targetId] },
        ]);
      } else {
        const upd = await ctx.db.run(
          `UPDATE users SET display_name = ?, email = ?, role = ?, bio = ?, website = ?, location = ? WHERE id = ?${guardClause}`,
          [displayName, email, nextRole, bio, website, location, targetId, ...guardParams]
        );
        if (demotingActiveAdmin && Number(upd.changes || 0) !== 1) {
          return jsonResp({ ok: false, error: 'Cannot demote the last active administrator' }, 400);
        }
        if (roleChanged) {
          await ctx.db.batch([
            { sql: 'DELETE FROM sessions WHERE user_id = ?', params: [targetId] },
            { sql: 'DELETE FROM api_tokens WHERE user_id = ?', params: [targetId] },
            { sql: 'DELETE FROM auth_challenges WHERE user_id = ?', params: [targetId] },
          ]);
        } else if (emailChanged) {
          await ctx.db.run('DELETE FROM auth_challenges WHERE user_id = ?', [targetId]);
        }
      }
    } catch {
      return jsonResp({ ok: false, error: 'Email already in use by another account' }, 409);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'user.updated',
      resourceType: 'user',
      resourceId: String(targetId),
      details: { role: nextRole, role_changed: roleChanged, password_reset: Boolean(newPassword) },
    });
    return jsonResp({ ok: true, id: targetId });
  }

  if (path === '/api/admin/users/toggle' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const targetId = Number(parsed.data.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid user id' }, 400);
    }
    const existing = await ctx.db.first('SELECT id, role, is_active FROM users WHERE id = ?', [targetId]);
    if (!existing) return jsonResp({ ok: false, error: 'User not found' }, 404);
    const nextActive = existing.is_active === 0 ? 1 : 0;
    if (nextActive === 0) {
      if (existing.id === user.id) {
        return jsonResp({ ok: false, error: 'You cannot disable your own account' }, 400);
      }
      const upd = await ctx.db.run(
        "UPDATE users SET is_active = 0 WHERE id = ? AND is_active = 1 AND (role != 'admin' OR (SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?) >= 1)",
        [targetId, targetId]
      );
      if (Number(upd.changes || 0) !== 1) {
        return jsonResp({ ok: false, error: 'Cannot disable the last active administrator' }, 400);
      }
      await ctx.db.batch([
        { sql: 'DELETE FROM sessions WHERE user_id = ?', params: [targetId] },
        { sql: 'DELETE FROM api_tokens WHERE user_id = ?', params: [targetId] },
        { sql: 'DELETE FROM auth_challenges WHERE user_id = ?', params: [targetId] },
      ]);
    } else {
      await ctx.db.run('UPDATE users SET is_active = 1 WHERE id = ?', [targetId]);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: nextActive === 0 ? 'user.disabled' : 'user.enabled',
      resourceType: 'user',
      resourceId: String(targetId),
      details: { is_active: nextActive },
    });
    return jsonResp({ ok: true, id: targetId, is_active: nextActive });
  }

  if (path === '/api/admin/menus/save' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 128 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const validLocs = new Set(['primary', 'footer', 'social']);
    const location = validLocs.has(String(data.location || '')) ? String(data.location) : 'primary';
    const defaultPrimary = LANGS.includes(siteConfig.primary_author_lang) ? siteConfig.primary_author_lang : 'en';
    const lang = LANGS.includes(String(data.lang || '')) ? String(data.lang) : defaultPrimary;
    if (!Array.isArray(data.items) || data.items.length > 50) {
      return jsonResp({ ok: false, error: 'Menu items must be an array of at most 50 items' }, 400);
    }
    const cleanItems = [];
    for (const rawIt of data.items) {
      if (!rawIt || typeof rawIt !== 'object') continue;
      const label = String(rawIt.label || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
      const itemUrl = String(rawIt.url || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);
      if (!label || !itemUrl) return jsonResp({ ok: false, error: 'Every menu item requires label and url' }, 400);
      let validUrl = false;
      if (itemUrl.startsWith('/') && !itemUrl.startsWith('//') && !itemUrl.startsWith('/\\')) {
        validUrl = true;
      } else if (itemUrl.startsWith('#') && itemUrl.length <= 80) {
        validUrl = true;
      } else if (/^https?:\/\//i.test(itemUrl)) {
        try {
          const u = new URL(itemUrl);
          if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) validUrl = true;
        } catch {}
      }
      if (!validUrl) {
        return jsonResp({ ok: false, error: `Invalid menu item URL: ${itemUrl}` }, 400);
      }
      const target = rawIt.target === '_blank' ? '_blank' : '';
      const rawLinkType = String(rawIt.link_type || '').trim().toLowerCase();
      const validLinkTypes = new Set(['custom', 'page', 'post', 'category', 'tag', 'collection', 'anchor', 'external', 'internal']);
      const linkType = validLinkTypes.has(rawLinkType) ? rawLinkType : '';
      cleanItems.push({ label, url: itemUrl, target, ...(linkType ? { link_type: linkType } : {}) });
    }
    await ctx.db.run(
      `INSERT INTO menus (location, lang, items_json, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(location, lang) DO UPDATE SET items_json = excluded.items_json, updated_at = datetime('now')`,
      [location, lang, JSON.stringify(cleanItems)]
    );
    return jsonResp({ ok: true, location, lang, count: cleanItems.length });
  }

  const VALID_WIDGET_TYPES = new Set(['content', 'menu', 'recent_posts', 'categories', 'tags', 'search', 'archives']);

  if (path === '/api/admin/widgets/save' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 256 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const areaId = Number(data.area_id);
    if (!Number.isInteger(areaId) || areaId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid area_id' }, 400);
    }
    const existing = await ctx.db.first('SELECT id FROM widget_areas WHERE id = ?', [areaId]);
    if (!existing) return jsonResp({ ok: false, error: 'Widget area not found' }, 404);
    if (!Array.isArray(data.widgets) || data.widgets.length > 30) {
      return jsonResp({ ok: false, error: 'Widgets must be an array of at most 30 items' }, 400);
    }
    const cleanWidgets = [];
    for (let i = 0; i < data.widgets.length; i++) {
      const w = data.widgets[i];
      if (!w || typeof w !== 'object') continue;
      const wType = String(w.type || '');
      if (!VALID_WIDGET_TYPES.has(wType)) {
        return jsonResp({ ok: false, error: `Unsupported widget type: ${wType}` }, 400);
      }
      const wId = String(w.id || `w_${Date.now()}_${i}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `w_${i}`;
      const title = String(w.title || wType).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
      const out = { id: wId, type: wType, title };
      if (wType === 'content') {
        out.content = sanitizeHtml(String(w.content || ''));
      } else if (wType === 'menu') {
        const loc = ['primary', 'footer', 'social'].includes(String(w.location || '')) ? String(w.location) : 'primary';
        out.location = loc;
      } else if (wType === 'recent_posts') {
        const lim = Number(w.limit || 5);
        out.limit = Number.isInteger(lim) ? Math.min(20, Math.max(1, lim)) : 5;
      }
      cleanWidgets.push(out);
    }
    await ctx.db.run("UPDATE widget_areas SET widgets_json = ?, updated_at = datetime('now') WHERE id = ?", [
      JSON.stringify(cleanWidgets),
      areaId,
    ]);
    return jsonResp({ ok: true, area_id: areaId, widgets: cleanWidgets });
  }

  if (path === '/api/admin/widgets/area/create' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 32 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const name = String(parsed.data.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    if (!name) return jsonResp({ ok: false, error: 'Widget area name is required' }, 400);
    const description = String(parsed.data.description || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
    const baseSlug = slugify(String(parsed.data.slug || '').trim() || name, 'en').slice(0, 60) || 'area';
    let finalSlug = baseSlug;
    let suffix = 2;
    while (await ctx.db.first('SELECT id FROM widget_areas WHERE slug = ?', [finalSlug])) {
      finalSlug = `${baseSlug}-${suffix++}`;
    }
    const ins = await ctx.db.run(
      'INSERT INTO widget_areas (slug, name, description, widgets_json) VALUES (?, ?, ?, ?)',
      [finalSlug, name, description, '[]']
    );
    const created = await ctx.db.first('SELECT * FROM widget_areas WHERE id = ?', [ins.lastRowId]);
    return jsonResp({ ok: true, area: { ...created, widgets: [] } }, 201);
  }

  if (path === '/api/admin/widgets/area/delete' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const id = Number(parsed.data.id);
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid area id' }, 400);
    const row = await ctx.db.first('SELECT id FROM widget_areas WHERE id = ?', [id]);
    if (!row) return jsonResp({ ok: false, error: 'Widget area not found' }, 404);
    await ctx.db.run('DELETE FROM widget_areas WHERE id = ?', [id]);
    return jsonResp({ ok: true, deleted_id: id });
  }

  if (path === '/api/admin/bylines/save' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 64 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const rawId = data.id ? Number(data.id) : null;
    if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
      return jsonResp({ ok: false, error: 'Invalid byline id' }, 400);
    }
    const name = String(data.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
    if (!name) return jsonResp({ ok: false, error: 'Byline name is required' }, 400);
    const bylineType = ['linked', 'guest', 'unlinked'].includes(String(data.byline_type || ''))
      ? String(data.byline_type)
      : 'guest';
    let userId = null;
    if (bylineType === 'linked' && data.user_id) {
      const uid = Number(data.user_id);
      if (!Number.isInteger(uid) || uid <= 0) return jsonResp({ ok: false, error: 'Invalid user_id' }, 400);
      const uRow = await ctx.db.first('SELECT id FROM users WHERE id = ?', [uid]);
      if (!uRow) return jsonResp({ ok: false, error: 'Linked user not found' }, 400);
      userId = uRow.id;
    }
    const bio = String(data.bio || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 600);
    let website = String(data.website || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 260);
    if (website) {
      try {
        const u = new URL(website);
        if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) {
          return jsonResp({ ok: false, error: 'Website must be a valid http(s):// URL' }, 400);
        }
        website = u.toString();
      } catch {
        return jsonResp({ ok: false, error: 'Website must be a valid http(s):// URL' }, 400);
      }
    }
    let avatarUrl = String(data.avatar_url || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);
    if (avatarUrl) {
      const safeRel =
        avatarUrl.startsWith('/media/') &&
        !avatarUrl.startsWith('//') &&
        !avatarUrl.includes('..') &&
        !avatarUrl.includes('\\');
      let safeHttp = false;
      if (!safeRel && /^https?:\/\//i.test(avatarUrl)) {
        try {
          const u = new URL(avatarUrl);
          if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
            safeHttp = true;
            avatarUrl = u.toString();
          }
        } catch {}
      }
      if (!safeRel && !safeHttp) {
        return jsonResp({ ok: false, error: 'Avatar URL must be /media/... or https://...' }, 400);
      }
    }

    const baseSlug = slugify(String(data.slug || '').trim() || name, 'en').slice(0, 80) || 'byline';
    if (rawId) {
      const existing = await ctx.db.first('SELECT id FROM bylines WHERE id = ?', [rawId]);
      if (!existing) return jsonResp({ ok: false, error: 'Byline not found' }, 404);
      let finalSlug = baseSlug;
      let suffix = 2;
      while (await ctx.db.first('SELECT id FROM bylines WHERE slug = ? AND id != ?', [finalSlug, rawId])) {
        finalSlug = `${baseSlug}-${suffix++}`;
      }
      await ctx.db.run(
        `UPDATE bylines SET slug = ?, name = ?, byline_type = ?, user_id = ?, bio = ?, website = ?, avatar_url = ?, updated_at = datetime('now') WHERE id = ?`,
        [finalSlug, name, bylineType, userId, bio, website, avatarUrl, rawId]
      );
      const updated = await ctx.db.first('SELECT * FROM bylines WHERE id = ?', [rawId]);
      return jsonResp({ ok: true, byline: updated }, 200);
    }

    let finalSlug = baseSlug;
    let suffix = 2;
    while (await ctx.db.first('SELECT id FROM bylines WHERE slug = ?', [finalSlug])) {
      finalSlug = `${baseSlug}-${suffix++}`;
    }
    const ins = await ctx.db.run(
      `INSERT INTO bylines (slug, name, byline_type, user_id, bio, website, avatar_url) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [finalSlug, name, bylineType, userId, bio, website, avatarUrl]
    );
    const created = await ctx.db.first('SELECT * FROM bylines WHERE id = ?', [ins.lastRowId]);
    return jsonResp({ ok: true, byline: created }, 201);
  }

  if (path === '/api/admin/bylines/delete' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const id = Number(parsed.data.id);
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid byline id' }, 400);
    const row = await ctx.db.first('SELECT id FROM bylines WHERE id = ?', [id]);
    if (!row) return jsonResp({ ok: false, error: 'Byline not found' }, 404);
    await ctx.db.run('DELETE FROM bylines WHERE id = ?', [id]);
    return jsonResp({ ok: true, deleted_id: id });
  }

  if (path === '/api/admin/comments/moderate' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const id = Number(parsed.data.id);
    const action = String(parsed.data.action || '');
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid comment id' }, 400);
    const row = await ctx.db.first('SELECT id FROM comments WHERE id = ?', [id]);
    if (!row) return jsonResp({ ok: false, error: 'Comment not found' }, 404);
    const statusMap = { approve: 'approved', pending: 'pending', spam: 'spam', trash: 'trash' };
    if (action === 'delete') {
      await ctx.db.run('DELETE FROM comments WHERE id = ?', [id]);
      return jsonResp({ ok: true, deleted_id: id });
    }
    if (!Object.hasOwn(statusMap, action)) return jsonResp({ ok: false, error: 'Invalid moderation action' }, 400);
    await ctx.db.run('UPDATE comments SET status = ? WHERE id = ?', [statusMap[action], id]);
    return jsonResp({ ok: true, id, status: statusMap[action] });
  }

  if (path === '/api/admin/leads/status' && request.method === 'POST') {
    const ct = request.headers.get('Content-Type') || '';
    const wantsJson = ct.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json');
    let id = 0;
    let nextStatus = '';
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 8192);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error || 'Invalid JSON' }, parsed.status || 400);
      id = Number(parsed.data?.id);
      nextStatus = String(parsed.data?.status || '');
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return formErrorResp(request, '/admin/leads', pf.error, 400);
      id = Number(pf.form.get('id'));
      nextStatus = String(pf.form.get('status') || '');
    }
    if (!Number.isInteger(id) || id <= 0) {
      return wantsJson ? jsonResp({ ok: false, error: 'Invalid lead id' }, 400) : formErrorResp(request, '/admin/leads', 'Invalid lead id', 400);
    }
    if (!['new', 'read', 'archived'].includes(nextStatus)) {
      return wantsJson ? jsonResp({ ok: false, error: 'Invalid status' }, 400) : formErrorResp(request, '/admin/leads', 'Invalid status', 400);
    }
    await ctx.db.run('UPDATE leads SET status = ? WHERE id = ?', [nextStatus, id]);
    return wantsJson ? jsonResp({ ok: true, id, status: nextStatus }) : redirect('/admin/leads');
  }

  if (path === '/api/admin/leads/reply' && request.method === 'POST') {
    if (demoMode) {
      return jsonResp({ ok: false, error: 'Action disabled in live Demo Mode.' }, 403);
    }
    const parsed = await readBoundedJson(request, 32 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error || 'Invalid JSON' }, parsed.status || 400);
    const id = Number(parsed.data?.id);
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid lead id' }, 400);
    const lead = await ctx.db.first('SELECT id, name, email, subject, message, status FROM leads WHERE id = ?', [id]);
    if (!lead) return jsonResp({ ok: false, error: 'Lead not found' }, 404);
    const toEmail = String(lead.email || '').trim();
    if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
      return jsonResp({ ok: false, error: 'Lead does not have a valid email address' }, 400);
    }
    const subject = String(parsed.data?.subject || '').replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
    const replyBody = String(parsed.data?.message || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 5000);
    if (!subject || replyBody.length < 2) {
      return jsonResp({ ok: false, error: 'Subject and reply message are required' }, 400);
    }
    const emailCfg = await getEmailConfig(ctx);
    if (!isEmailEnabled(emailCfg)) {
      return jsonResp({ ok: false, error: 'Email connector is not configured. Configure it in AI & Integrations → Email.' }, 400);
    }
    const htmlReply = `<div style="font-family:system-ui,-apple-system,sans-serif;line-height:1.6;color:#111827;">${escapeHtml(replyBody).replace(/\n/g, '<br>')}</div>`;
    const sendRes = await sendTransactionalEmail(ctx, {
      to: toEmail,
      subject,
      text: replyBody,
      html: htmlReply,
    });
    if (!sendRes.ok) {
      return jsonResp({ ok: false, error: sendRes.error || 'Failed to send reply' }, 502);
    }
    await ctx.db.run("UPDATE leads SET status = 'read' WHERE id = ? AND status = 'new'", [id]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'lead.replied',
      resourceType: 'leads',
      resourceId: String(id),
      details: { to: maskEmailAddress(toEmail), subject },
    });
    return jsonResp({ ok: true, id, status: 'read' });
  }

  if (path === '/api/admin/leads/delete' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/leads', pf.error, 400);
    const id = Number(pf.form.get('id'));
    if (!Number.isInteger(id) || id <= 0) return formErrorResp(request, '/admin/leads', 'Invalid lead id', 400);
    await ctx.db.run('DELETE FROM leads WHERE id = ?', [id]);
    return redirect('/admin/leads');
  }

  if (path === '/api/admin/leads/export.csv' && request.method === 'GET') {
    const rawForm = String(url.searchParams.get('form') || '').trim().toLowerCase();
    const formFilter = /^[a-z0-9_-]{1,64}$/.test(rawForm) ? rawForm : '';
    const [rows, formObj] = await Promise.all([
      formFilter
        ? ctx.db.all(
            'SELECT id, form_name, name, email, subject, message, page_url, lang, status, payload_json, created_at FROM leads WHERE form_name = ? ORDER BY id DESC LIMIT 2000',
            [formFilter]
          )
        : ctx.db.all(
            'SELECT id, form_name, name, email, subject, message, page_url, lang, status, payload_json, created_at FROM leads ORDER BY id DESC LIMIT 2000'
          ),
      formFilter ? getFormBySlug(ctx, formFilter) : Promise.resolve(null),
    ]);
    const csvText = buildFormLeadsCsv(rows, formObj);
    const filename = formFilter ? `vyplo-leads-${formFilter}.csv` : 'vyplo-leads.csv';
    return new Response(csvText, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  }

  // Lot 7A: Audit Log CSV Export (Admin only — gated by adminOnlyPaths)
  if (path === '/api/admin/audit-log/export.csv' && request.method === 'GET') {
    const actionFilter = String(url.searchParams.get('action') || 'all');
    const search = String(url.searchParams.get('q') || '').trim();
    const allRows = [];
    let offset = 0;
    while (allRows.length < 5000) {
      const { rows, total } = await listAuditLogs(ctx, { action: actionFilter, search, limit: 200, offset });
      if (!rows.length) break;
      allRows.push(...rows);
      offset += rows.length;
      if (offset >= total || rows.length < 200) break;
    }
    return new Response(formatAuditLogsCsv(allRows.slice(0, 5000)), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="vyplo-audit-log.csv"',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  }

  // Lot 7A: Editorial Lock Heartbeat / Takeover / Unlock
  if (path === '/api/admin/content/lock' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 8 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const contentId = Number(parsed.data?.content_id || 0);
    const force = Boolean(parsed.data?.force);
    if (!Number.isInteger(contentId) || contentId <= 0) return jsonResp({ ok: false, error: 'Invalid content_id' }, 400);
    const row = await ctx.db.first('SELECT id, author_id FROM content WHERE id = ?', [contentId]);
    if (!row) return jsonResp({ ok: false, error: 'Not found' }, 404);
    if (user.role === 'author' && row.author_id !== user.id) return forbiddenResp(true);
    const res = await acquireContentLock(ctx, { contentId, user, force });
    return jsonResp(res, res.ok ? 200 : 400);
  }

  if (path === '/api/admin/content/unlock' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 8 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const contentId = Number(parsed.data?.content_id || 0);
    if (!Number.isInteger(contentId) || contentId <= 0) return jsonResp({ ok: false, error: 'Invalid content_id' }, 400);
    await releaseContentLock(ctx, { contentId, userId: user.id, force: false });
    return jsonResp({ ok: true });
  }

  // Lot 7A: Editorial Review Workflow (in_review | approved | changes_requested | approve_publish)
  if (path === '/api/admin/content/review' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 8 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const contentId = Number(parsed.data?.content_id || 0);
    const action = String(parsed.data?.action || '').trim().toLowerCase();
    if (!Number.isInteger(contentId) || contentId <= 0) return jsonResp({ ok: false, error: 'Invalid content_id' }, 400);
    const row = await ctx.db.first('SELECT id, post_type, status, author_id FROM content WHERE id = ?', [contentId]);
    if (!row) return jsonResp({ ok: false, error: 'Not found' }, 404);
    if (user.role === 'author' && row.author_id !== user.id) return forbiddenResp(true);

    if (action === 'approve_publish') {
      if (!isEditorOrAdmin) return forbiddenResp(true);
      await ctx.db.run(
        "UPDATE content SET status = 'published', review_status = 'approved', published_at = COALESCE(published_at, datetime('now')), updated_at = datetime('now') WHERE id = ?",
        [contentId]
      );
      await logAuditEvent(ctx, {
        actor: user,
        action: 'content.review_approved_published',
        resourceType: row.post_type,
        resourceId: String(contentId),
      });
      await dispatchWebhooks(ctx, 'content.published', {
        id: contentId,
        content_id: contentId,
        post_type: row.post_type,
        collection: row.post_type,
        status: 'published',
      });
      return jsonResp({ ok: true, status: 'published', review_status: 'approved' });
    }

    const nextReview = normalizeReviewStatus(action);
    if ((nextReview === 'approved' || nextReview === 'changes_requested') && !isEditorOrAdmin) {
      return forbiddenResp(true);
    }
    await ctx.db.run("UPDATE content SET review_status = ?, updated_at = datetime('now') WHERE id = ?", [nextReview, contentId]);
    await logAuditEvent(ctx, {
      actor: user,
      action: `content.review_${nextReview}`,
      resourceType: row.post_type,
      resourceId: String(contentId),
    });
    return jsonResp({ ok: true, status: row.status, review_status: nextReview });
  }

  // Lot 7D / 9A: Ghost JSON Importer (Admin only, Zero-SEO-Loss, FormData & JSON)
  if (path === '/api/admin/import/ghost' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    const wantsJson = ctHeader.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json');
    let rawGhost = null;
    let targetLang = resolveImportLang('', siteConfig);
    let dryRun = false;
    let createRedirects = true;
    let downloadMedia = false;

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      const d = parsed.data;
      targetLang = resolveImportLang(d.lang, siteConfig);
      dryRun = getJsonFlag(d, 'dryRun', 'dry_run', false);
      createRedirects = getJsonFlag(d, 'createRedirects', 'create_redirects', true);
      downloadMedia = getJsonFlag(d, 'downloadMedia', 'download_media', false);
      if (d.ghost !== undefined && d.ghost !== null && d.ghost !== '') {
        rawGhost = d.ghost;
      } else if (Array.isArray(d.db) || Array.isArray(d.posts) || Array.isArray(d.data?.posts)) {
        rawGhost = d;
      } else {
        return jsonResp({ ok: false, error: 'Please provide a Ghost JSON export.' }, 400);
      }
      if (typeof rawGhost === 'string' && utf8ByteLength(rawGhost) > MAX_IMPORT_TEXT_BYTES) {
        return jsonResp({ ok: false, error: 'Ghost export exceeds 5 MB limit.' }, 413);
      }
    } else {
      const pf = await safeFormData(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!pf.ok) return formErrorResp(request, '/admin/import?tab=ghost', pf.error, pf.status || 400);
      targetLang = resolveImportLang(pf.form.get('lang'), siteConfig);
      dryRun = getFormFlag(pf.form, 'dry_run', 'dryRun', false);
      createRedirects = getFormFlag(pf.form, 'create_redirects', 'createRedirects', true);
      downloadMedia = getFormFlag(pf.form, 'download_media', 'downloadMedia', false);
      const ghostErr = (msg, status = 400) =>
        wantsJson || dryRun
          ? jsonResp({ ok: false, error: msg }, status)
          : formErrorResp(request, '/admin/import?tab=ghost', msg, status);
      const file = pf.form.get('ghost');
      if (file && typeof file.text === 'function') {
        if (typeof file.size === 'number' && file.size > MAX_IMPORT_TEXT_BYTES) {
          return ghostErr('Ghost export exceeds 5 MB limit.', 413);
        }
        rawGhost = await file.text();
        if (utf8ByteLength(rawGhost) > MAX_IMPORT_TEXT_BYTES) {
          return ghostErr('Ghost export exceeds 5 MB limit.', 413);
        }
      } else if (typeof file === 'string' && file.trim()) {
        if (utf8ByteLength(file) > MAX_IMPORT_TEXT_BYTES) {
          return ghostErr('Ghost export exceeds 5 MB limit.', 413);
        }
        rawGhost = file;
      } else {
        return ghostErr('Please select a Ghost .json export file.', 400);
      }
    }

    try {
      const entries = parseGhostExportJson(rawGhost, { defaultLang: targetLang });
      const res = await importNormalizedEntries(ctx, {
        entries,
        authorId: user.id,
        defaultLang: targetLang,
        dryRun,
        createRedirects,
        downloadMedia,
        sourceName: 'ghost',
      });
      if (!dryRun) {
        await logAuditEvent(ctx, {
          actor: user,
          action: 'import.ghost',
          resourceType: 'content',
          resourceId: 'bulk',
          details: {
            importedPosts: res.importedPosts,
            importedPages: res.importedPages,
            skipped: res.skipped,
            seoPreserved: res.seoPreserved,
            schemasPreserved: res.schemasPreserved,
            redirectsCreated: res.redirectsCreated,
          },
        });
      }
      if (wantsJson || dryRun) {
        return jsonResp({ ok: true, ...res });
      }
      return redirect('/admin/import?tab=ghost&imported=1');
    } catch (e) {
      const msg = sanitizeHttpErrorMessage(e, 'Invalid Ghost JSON export.');
      if (wantsJson || dryRun) return jsonResp({ ok: false, error: msg }, 400);
      return formErrorResp(request, '/admin/import?tab=ghost', msg, 400);
    }
  }

  // Lot 9A: Sanity NDJSON Importer (Admin only, CSRF, Zero-SEO-Loss)
  if (path === '/api/admin/import/sanity' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    let rawText = '';
    let targetLang = resolveImportLang('', siteConfig);
    let dryRun = false;
    let createRedirects = true;
    let downloadMedia = false;

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      const d = parsed.data;
      targetLang = resolveImportLang(d.lang, siteConfig);
      dryRun = getJsonFlag(d, 'dryRun', 'dry_run', false);
      createRedirects = getJsonFlag(d, 'createRedirects', 'create_redirects', true);
      downloadMedia = getJsonFlag(d, 'downloadMedia', 'download_media', false);
      rawText = String(d.ndjson ?? d.sanity ?? d.text ?? '');
      if (utf8ByteLength(rawText) > MAX_IMPORT_TEXT_BYTES) {
        return jsonResp({ ok: false, error: 'Sanity NDJSON export exceeds 5 MB limit.' }, 413);
      }
    } else {
      const pf = await safeFormData(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      targetLang = resolveImportLang(pf.form.get('lang'), siteConfig);
      dryRun = getFormFlag(pf.form, 'dry_run', 'dryRun', false);
      createRedirects = getFormFlag(pf.form, 'create_redirects', 'createRedirects', true);
      downloadMedia = getFormFlag(pf.form, 'download_media', 'downloadMedia', false);
      const file = pf.form.get('sanity') || pf.form.get('file');
      if (file && typeof file.text === 'function') {
        if (typeof file.size === 'number' && file.size > MAX_IMPORT_TEXT_BYTES) {
          return jsonResp({ ok: false, error: 'Sanity NDJSON export exceeds 5 MB limit.' }, 413);
        }
        rawText = await file.text();
      } else {
        rawText = String(pf.form.get('ndjson') || (typeof file === 'string' ? file : '') || '');
      }
      if (utf8ByteLength(rawText) > MAX_IMPORT_TEXT_BYTES) {
        return jsonResp({ ok: false, error: 'Sanity NDJSON export exceeds 5 MB limit.' }, 413);
      }
    }

    if (!rawText.trim()) {
      return jsonResp({ ok: false, error: 'Please select a Sanity .ndjson export file or paste NDJSON content.' }, 400);
    }

    try {
      const entries = parseSanityNdjson(rawText, { defaultLang: targetLang });
      const res = await importNormalizedEntries(ctx, {
        entries,
        authorId: user.id,
        defaultLang: targetLang,
        dryRun,
        createRedirects,
        downloadMedia,
        sourceName: 'sanity',
      });
      if (!dryRun) {
        await logAuditEvent(ctx, {
          actor: user,
          action: 'import.sanity',
          resourceType: 'content',
          resourceId: 'bulk',
          details: {
            importedPosts: res.importedPosts,
            importedPages: res.importedPages,
            importedCategories: res.importedCategories,
            importedTags: res.importedTags,
            seoPreserved: res.seoPreserved,
            schemasPreserved: res.schemasPreserved,
            redirectsCreated: res.redirectsCreated,
          },
        });
      }
      return jsonResp({ ok: true, ...res });
    } catch (e) {
      return jsonResp({ ok: false, error: sanitizeHttpErrorMessage(e, 'Invalid Sanity NDJSON export.') }, 400);
    }
  }

  // Lot 7D / 9A: Markdown / MDX + YAML Frontmatter Importer (Admin only, Multi-File, FormData & JSON)
  if (path === '/api/admin/import/markdown' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    const wantsJson = ctHeader.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json');
    let targetLang = resolveImportLang('', siteConfig);
    let dryRun = false;
    let createRedirects = true;
    let downloadMedia = false;
    let entries = [];
    let cumulativeBytes = 0;

    const mdErr = (msg, status = 400) =>
      wantsJson || dryRun
        ? jsonResp({ ok: false, error: msg }, status)
        : formErrorResp(request, '/admin/import?tab=markdown', msg, status);

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, MAX_IMPORT_TEXT_BYTES + 256 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      const d = parsed.data;
      targetLang = resolveImportLang(d.lang, siteConfig);
      dryRun = getJsonFlag(d, 'dryRun', 'dry_run', false);
      createRedirects = getJsonFlag(d, 'createRedirects', 'create_redirects', true);
      downloadMedia = getJsonFlag(d, 'downloadMedia', 'download_media', false);

      if (Array.isArray(d.files) && d.files.length > 0) {
        const normalizedFiles = [];
        for (const item of d.files) {
          if (typeof item === 'string') {
            cumulativeBytes += utf8ByteLength(item);
            if (cumulativeBytes > MAX_IMPORT_TEXT_BYTES) {
              return jsonResp({ ok: false, error: 'Markdown import exceeds 5 MB limit.' }, 413);
            }
            if (item.trim()) normalizedFiles.push(item);
          } else if (item && typeof item === 'object') {
            const txt = String(item.content ?? item.text ?? item.rawText ?? '');
            cumulativeBytes += utf8ByteLength(txt);
            if (cumulativeBytes > MAX_IMPORT_TEXT_BYTES) {
              return jsonResp({ ok: false, error: 'Markdown import exceeds 5 MB limit.' }, 413);
            }
            if (txt.trim()) {
              normalizedFiles.push({
                name: String(item.name || item.filename || item.path || ''),
                content: txt,
              });
            }
          }
        }
        if (normalizedFiles.length > 1) {
          entries = parseMultipleMarkdownDocuments(normalizedFiles, { defaultLang: targetLang });
        } else if (normalizedFiles.length === 1) {
          const single = normalizedFiles[0];
          if (typeof single === 'string') {
            entries = [parseMarkdownDocument(single, { defaultLang: targetLang })];
          } else {
            const fallbackSlug = single.name.replace(/^.*[\\/]/, '').replace(/\.(?:md|mdx|markdown|txt)$/i, '');
            entries = [parseMarkdownDocument(single.content, { fallbackSlug, defaultLang: targetLang })];
          }
        }
      }

      if (!entries.length) {
        const rawMd = String(d.markdown_text ?? d.markdownText ?? d.markdown ?? '');
        cumulativeBytes += utf8ByteLength(rawMd);
        if (cumulativeBytes > MAX_IMPORT_TEXT_BYTES) {
          return jsonResp({ ok: false, error: 'Markdown import exceeds 5 MB limit.' }, 413);
        }
        if (rawMd.trim()) {
          const fallbackSlug = String(d.filename || d.fallbackSlug || '')
            .replace(/^.*[\\/]/, '')
            .replace(/\.(?:md|mdx|markdown|txt)$/i, '');
          entries = [parseMarkdownDocument(rawMd, { fallbackSlug, defaultLang: targetLang })];
        }
      }
    } else {
      const pf = await safeFormData(request, MAX_IMPORT_TEXT_BYTES + 256 * 1024);
      if (!pf.ok) return formErrorResp(request, '/admin/import?tab=markdown', pf.error, pf.status || 400);
      targetLang = resolveImportLang(pf.form.get('lang'), siteConfig);
      dryRun = getFormFlag(pf.form, 'dry_run', 'dryRun', false);
      createRedirects = getFormFlag(pf.form, 'create_redirects', 'createRedirects', true);
      downloadMedia = getFormFlag(pf.form, 'download_media', 'downloadMedia', false);

      const rawFileList = [
        ...pf.form.getAll('markdown_file'),
        ...pf.form.getAll('files'),
      ].filter((f) => f && typeof f.text === 'function' && (typeof f.size !== 'number' || f.size > 0));

      const uploadedDocs = [];
      for (const file of rawFileList) {
        if (typeof file.size === 'number' && (file.size > MAX_IMPORT_TEXT_BYTES || cumulativeBytes + file.size > MAX_IMPORT_TEXT_BYTES)) {
          return mdErr('Markdown import exceeds 5 MB limit.', 413);
        }
        const txt = await file.text();
        cumulativeBytes += utf8ByteLength(txt);
        if (cumulativeBytes > MAX_IMPORT_TEXT_BYTES) {
          return mdErr('Markdown import exceeds 5 MB limit.', 413);
        }
        if (txt.trim()) {
          uploadedDocs.push({ name: String(file.name || ''), content: txt });
        }
      }

      if (uploadedDocs.length > 1) {
        entries = parseMultipleMarkdownDocuments(uploadedDocs, { defaultLang: targetLang });
      } else if (uploadedDocs.length === 1) {
        const fallbackSlug = uploadedDocs[0].name.replace(/^.*[\\/]/, '').replace(/\.(?:md|mdx|markdown|txt)$/i, '');
        entries = [parseMarkdownDocument(uploadedDocs[0].content, { fallbackSlug, defaultLang: targetLang })];
      } else {
        const rawMd = String(pf.form.get('markdown_text') || '');
        if (utf8ByteLength(rawMd) > MAX_IMPORT_TEXT_BYTES) {
          return mdErr('Markdown content exceeds 5 MB limit.', 413);
        }
        if (rawMd.trim()) {
          entries = [parseMarkdownDocument(rawMd, { fallbackSlug: '', defaultLang: targetLang })];
        }
      }
    }

    if (!entries.length) {
      return mdErr('Upload a .md/.mdx file or paste Markdown content.', 400);
    }

    const res = await importNormalizedEntries(ctx, {
      entries,
      authorId: user.id,
      defaultLang: targetLang,
      dryRun,
      createRedirects,
      downloadMedia,
      sourceName: 'markdown',
    });

    if (!dryRun) {
      await logAuditEvent(ctx, {
        actor: user,
        action: 'import.markdown',
        resourceType: entries.length === 1 ? entries[0].post_type : 'content',
        resourceId: entries.length === 1 ? String(res.createdIds[0] || '') : 'bulk',
        details:
          entries.length === 1
            ? {
                title: entries[0].title,
                slug: entries[0].slug,
                seoPreserved: res.seoPreserved,
                redirectsCreated: res.redirectsCreated,
              }
            : {
                count: entries.length,
                importedPosts: res.importedPosts,
                importedPages: res.importedPages,
                seoPreserved: res.seoPreserved,
                redirectsCreated: res.redirectsCreated,
              },
      });
    }

    if (wantsJson || dryRun) {
      return jsonResp({ ok: true, ...res, ...(entries.length === 1 ? { title: entries[0].title } : {}) });
    }
    return redirect('/admin/import?tab=markdown&imported=1');
  }

  // Lot 9A: Universal Smart Importer — Inspect & Field Auto-Detection (Admin only, CSRF)
  if (path === '/api/admin/import/universal/inspect' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    let rawText = '';
    let filename = '';
    let targetLang = resolveImportLang('', siteConfig);

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      const d = parsed.data;
      targetLang = resolveImportLang(d.lang, siteConfig);
      filename = String(d.filename || d.name || '').slice(0, 200);
      if (typeof d.text === 'string') {
        rawText = d.text;
      } else if (d.text && typeof d.text === 'object') {
        rawText = JSON.stringify(d.text);
      } else if (typeof d.content === 'string') {
        rawText = d.content;
      }
      if (utf8ByteLength(rawText) > MAX_IMPORT_TEXT_BYTES) {
        return jsonResp({ ok: false, error: 'Import payload exceeds 5 MB limit.' }, 413);
      }
    } else {
      const pf = await safeFormData(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      targetLang = resolveImportLang(pf.form.get('lang'), siteConfig);
      const file = pf.form.get('file');
      if (file && typeof file.text === 'function') {
        if (typeof file.size === 'number' && file.size > MAX_IMPORT_TEXT_BYTES) {
          return jsonResp({ ok: false, error: 'Import payload exceeds 5 MB limit.' }, 413);
        }
        filename = String(file.name || '').slice(0, 200);
        rawText = await file.text();
      } else {
        filename = String(pf.form.get('filename') || '').slice(0, 200);
        rawText = String(pf.form.get('text') || (typeof file === 'string' ? file : '') || '');
      }
      if (utf8ByteLength(rawText) > MAX_IMPORT_TEXT_BYTES) {
        return jsonResp({ ok: false, error: 'Import payload exceeds 5 MB limit.' }, 413);
      }
    }

    try {
      const result = inspectUniversalExport(rawText, { filename, defaultLang: targetLang });
      return jsonResp(result, result.ok ? 200 : 400);
    } catch (e) {
      return jsonResp({ ok: false, error: sanitizeHttpErrorMessage(e, 'Failed to inspect import payload.') }, 400);
    }
  }

  // Lot 9A: Universal Smart Importer — JSON / NDJSON / CSV Execution (Admin only, CSRF)
  if (path === '/api/admin/import/universal' && request.method === 'POST') {
    const impRl = checkRateLimit(`admin-import:${user.id}`, { maxRequests: 60, windowMs: 10 * 60 * 1000 });
    if (!impRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many import requests. Please try again later.' }, 429, {
        'Retry-After': String(impRl.retryAfterSec || 60),
      });
    }
    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    let rawText = '';
    let filename = '';
    let targetLang = resolveImportLang('', siteConfig);
    let format = 'auto';
    let mapping = null;
    let dryRun = false;
    let createRedirects = true;
    let downloadMedia = false;

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      const d = parsed.data;
      targetLang = resolveImportLang(d.lang, siteConfig);
      filename = String(d.filename || d.name || '').slice(0, 200);
      const rawFmt = String(d.format || 'auto').trim().toLowerCase();
      format = /^[a-z0-9_-]{1,40}$/.test(rawFmt) ? rawFmt : 'auto';
      dryRun = getJsonFlag(d, 'dryRun', 'dry_run', false);
      createRedirects = getJsonFlag(d, 'createRedirects', 'create_redirects', true);
      downloadMedia = getJsonFlag(d, 'downloadMedia', 'download_media', false);
      if (typeof d.text === 'string') {
        rawText = d.text;
      } else if (d.text && typeof d.text === 'object') {
        rawText = JSON.stringify(d.text);
      } else if (typeof d.content === 'string') {
        rawText = d.content;
      }
      if (utf8ByteLength(rawText) > MAX_IMPORT_TEXT_BYTES) {
        return jsonResp({ ok: false, error: 'Import payload exceeds 5 MB limit.' }, 413);
      }
      const mapRes = parseUniversalMappingInput(d.mapping ?? d.mapping_json);
      if (!mapRes.ok) return jsonResp({ ok: false, error: mapRes.error }, 400);
      mapping = mapRes.mapping;
    } else {
      const pf = await safeFormData(request, MAX_IMPORT_TEXT_BYTES + 128 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      targetLang = resolveImportLang(pf.form.get('lang'), siteConfig);
      const rawFmt = String(pf.form.get('format') || 'auto').trim().toLowerCase();
      format = /^[a-z0-9_-]{1,40}$/.test(rawFmt) ? rawFmt : 'auto';
      dryRun = getFormFlag(pf.form, 'dry_run', 'dryRun', false);
      createRedirects = getFormFlag(pf.form, 'create_redirects', 'createRedirects', true);
      downloadMedia = getFormFlag(pf.form, 'download_media', 'downloadMedia', false);
      const file = pf.form.get('file');
      if (file && typeof file.text === 'function') {
        if (typeof file.size === 'number' && file.size > MAX_IMPORT_TEXT_BYTES) {
          return jsonResp({ ok: false, error: 'Import payload exceeds 5 MB limit.' }, 413);
        }
        filename = String(file.name || '').slice(0, 200);
        rawText = await file.text();
      } else {
        filename = String(pf.form.get('filename') || '').slice(0, 200);
        rawText = String(pf.form.get('text') || (typeof file === 'string' ? file : '') || '');
      }
      if (utf8ByteLength(rawText) > MAX_IMPORT_TEXT_BYTES) {
        return jsonResp({ ok: false, error: 'Import payload exceeds 5 MB limit.' }, 413);
      }
      const mapRes = parseUniversalMappingInput(pf.form.get('mapping_json') ?? pf.form.get('mapping'));
      if (!mapRes.ok) return jsonResp({ ok: false, error: mapRes.error }, 400);
      mapping = mapRes.mapping;
    }

    if (!rawText.trim()) {
      return jsonResp({ ok: false, error: 'Please provide a JSON, NDJSON, or CSV export file or content.' }, 400);
    }

    try {
      const parsedExport = parseUniversalExport(rawText, {
        filename,
        format,
        mapping,
        defaultLang: targetLang,
      });
      if (!parsedExport.ok) {
        return jsonResp({ ok: false, error: parsedExport.error || 'Invalid universal import export.' }, 400);
      }
      const res = await importNormalizedEntries(ctx, {
        entries: parsedExport.entries,
        authorId: user.id,
        defaultLang: targetLang,
        dryRun,
        createRedirects,
        downloadMedia,
        sourceName: parsedExport.detectedFormat || 'universal',
      });
      if (!dryRun) {
        await logAuditEvent(ctx, {
          actor: user,
          action: 'import.universal',
          resourceType: 'content',
          resourceId: 'bulk',
          details: {
            detectedFormat: parsedExport.detectedFormat,
            importedPosts: res.importedPosts,
            importedPages: res.importedPages,
            importedCategories: res.importedCategories,
            importedTags: res.importedTags,
            seoPreserved: res.seoPreserved,
            schemasPreserved: res.schemasPreserved,
            redirectsCreated: res.redirectsCreated,
          },
        });
      }
      return jsonResp({
        ok: true,
        detectedFormat: parsedExport.detectedFormat,
        summary: parsedExport.summary,
        ...res,
      });
    } catch (e) {
      return jsonResp({ ok: false, error: sanitizeHttpErrorMessage(e, 'Universal import failed.') }, 400);
    }
  }

  // Lot 9D: Post-Migration SEO & Diff Verifier — Auto-Manifest Generator (Admin only)
  if (path === '/api/admin/import/verify/auto-manifest' && request.method === 'GET') {
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.max(1, Math.min(MAX_VERIFY_ENTRIES_WEB, Math.trunc(rawLimit)))
        : MAX_VERIFY_ENTRIES_WEB;
    const rawLang = String(url.searchParams.get('lang') || '').trim().toLowerCase();
    const lang = LANGS.includes(rawLang) ? rawLang : '';
    const manifest = await buildAutoManifestFromDb(ctx, { limit, lang });
    return jsonResp({ ok: true, manifest });
  }

  // Lot 9D: Post-Migration SEO & Diff Verifier — Audit Execution (Admin only, CSRF, Rate-Limited, SSRF-Hardened)
  if (path === '/api/admin/import/verify' && request.method === 'POST') {
    const rl = checkRateLimit(`admin-verify:${user.id}`, {
      maxRequests: 30,
      windowMs: 10 * 60 * 1000,
    });
    if (!rl.allowed) {
      return jsonResp(
        { ok: false, error: 'Too many verification audits. Please try again later.' },
        429,
        { 'Retry-After': String(rl.retryAfterSec) }
      );
    }

    const ctHeader = (request.headers.get('Content-Type') || '').toLowerCase();
    let rawSourceMode = '';
    let rawMode = 'local';
    let targetUrl = '';
    let manifestRaw = null;
    let checkImages = true;
    let includeDrafts = false;
    let maxEntries = MAX_VERIFY_ENTRIES_WEB;
    let lang = '';
    let format = 'json';

    if (ctHeader.includes('application/json')) {
      const parsed = await readBoundedJson(request, MAX_VERIFY_MANIFEST_BYTES + 128 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      const d = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : {};

      rawSourceMode = String(d.source_mode ?? d.sourceMode ?? '').trim().toLowerCase();
      rawMode = String(d.target_mode ?? d.targetMode ?? d.mode ?? 'local').trim().toLowerCase() || 'local';
      targetUrl = String(d.target_url ?? d.targetUrl ?? '').trim();
      checkImages = getJsonFlag(d, 'checkImages', 'check_images', true);
      includeDrafts = getJsonFlag(d, 'includeDrafts', 'include_drafts', false);

      const rawMax = Number(d.max_entries ?? d.maxEntries);
      if (Number.isFinite(rawMax) && rawMax > 0) {
        maxEntries = Math.max(1, Math.min(MAX_VERIFY_ENTRIES_WEB, Math.trunc(rawMax)));
      }

      const rawLang = String(d.lang || '').trim().toLowerCase();
      if (LANGS.includes(rawLang)) lang = rawLang;

      const rawFmt = String(d.format || 'json').trim().toLowerCase();
      format = rawFmt === 'csv' ? 'csv' : 'json';

      const candidate =
        d.manifest !== undefined && d.manifest !== null && d.manifest !== ''
          ? d.manifest
          : d.manifest_json !== undefined && d.manifest_json !== null && d.manifest_json !== ''
          ? d.manifest_json
          : d.manifestJson !== undefined && d.manifestJson !== null && d.manifestJson !== ''
          ? d.manifestJson
          : d.file !== undefined && d.file !== null && d.file !== ''
          ? d.file
          : null;
      if (candidate !== null) {
        manifestRaw = candidate;
      }
    } else {
      const pf = await safeFormData(request, MAX_VERIFY_MANIFEST_BYTES + 128 * 1024);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      const form = pf.form;

      rawSourceMode = String(form.get('source_mode') ?? form.get('sourceMode') ?? '').trim().toLowerCase();
      rawMode = String(form.get('target_mode') ?? form.get('targetMode') ?? form.get('mode') ?? 'local').trim().toLowerCase() || 'local';
      targetUrl = String(form.get('target_url') ?? form.get('targetUrl') ?? '').trim();
      checkImages = getFormFlag(form, 'check_images', 'checkImages', true);
      includeDrafts = getFormFlag(form, 'include_drafts', 'includeDrafts', false);

      const rawMax = Number(form.get('max_entries') ?? form.get('maxEntries'));
      if (Number.isFinite(rawMax) && rawMax > 0) {
        maxEntries = Math.max(1, Math.min(MAX_VERIFY_ENTRIES_WEB, Math.trunc(rawMax)));
      }

      const rawLang = String(form.get('lang') || '').trim().toLowerCase();
      if (LANGS.includes(rawLang)) lang = rawLang;

      const rawFmt = String(form.get('format') || 'json').trim().toLowerCase();
      format = rawFmt === 'csv' ? 'csv' : 'json';

      const fileObj = form.get('manifest_file') || form.get('file');
      if (fileObj && typeof fileObj.text === 'function' && (fileObj.size > 0 || fileObj.name)) {
        if (typeof fileObj.size === 'number' && fileObj.size > MAX_VERIFY_MANIFEST_BYTES) {
          return jsonResp({ ok: false, error: 'Manifest file exceeds 2 MB limit.' }, 413);
        }
        const fileText = await fileObj.text();
        if (fileText.trim()) {
          manifestRaw = fileText;
        }
      } else if (typeof fileObj === 'string' && fileObj.trim()) {
        manifestRaw = fileObj;
      }

      if (manifestRaw === null) {
        const textField = form.get('manifest_json') ?? form.get('manifestJson') ?? form.get('manifest');
        if (typeof textField === 'string' && textField.trim()) {
          manifestRaw = textField;
        }
      }
    }

    if (rawMode !== 'local' && rawMode !== 'external') {
      return jsonResp({ ok: false, error: 'Invalid target mode. Expected "local" or "external".' }, 400);
    }
    const mode = rawMode;

    if (demoMode && mode === 'external') {
      return jsonResp(
        { ok: false, error: 'External URL auditing is disabled in Demo Sandbox mode. Use local in-process verification instead.' },
        403
      );
    }

    const hasManifestInput =
      manifestRaw !== null &&
      manifestRaw !== undefined &&
      (typeof manifestRaw === 'string' ? manifestRaw.trim().length > 0 : typeof manifestRaw === 'object');

    let sourceMode;
    if (rawSourceMode === 'auto' || rawSourceMode === 'manifest') {
      sourceMode = rawSourceMode;
    } else if (!rawSourceMode) {
      sourceMode = hasManifestInput ? 'manifest' : 'auto';
    } else {
      return jsonResp({ ok: false, error: 'Invalid source mode. Expected "auto" or "manifest".' }, 400);
    }

    let manifestObj;
    if (sourceMode === 'auto') {
      manifestObj = await buildAutoManifestFromDb(ctx, { limit: maxEntries, lang });
    } else {
      if (!hasManifestInput) {
        return jsonResp({ ok: false, error: 'Please upload or paste a migration-manifest.json payload.' }, 400);
      }
      if (typeof manifestRaw === 'string') {
        if (utf8ByteLength(manifestRaw) > MAX_VERIFY_MANIFEST_BYTES) {
          return jsonResp({ ok: false, error: 'Manifest payload exceeds 2 MB limit.' }, 413);
        }
      } else if (typeof manifestRaw === 'object') {
        let serialized = '';
        try {
          serialized = JSON.stringify(manifestRaw);
        } catch {
          return jsonResp({ ok: false, error: 'Invalid manifest payload.' }, 400);
        }
        if (utf8ByteLength(serialized) > MAX_VERIFY_MANIFEST_BYTES) {
          return jsonResp({ ok: false, error: 'Manifest payload exceeds 2 MB limit.' }, 413);
        }
      }
      const norm = normalizeManifestInput(manifestRaw);
      if (!norm.ok) {
        return jsonResp({ ok: false, error: norm.error || 'Invalid manifest JSON.' }, 400);
      }
      if (!norm.entries.length) {
        return jsonResp({ ok: false, error: 'Manifest contains no valid entries with old_path or new_path.' }, 400);
      }
      manifestObj = { source: norm.source, entries: norm.entries };
    }

    let baseUrl;
    let fetcher;
    if (mode === 'external') {
      if (!targetUrl) {
        return jsonResp({ ok: false, error: 'External target URL is required when mode is "external".' }, 400);
      }
      try {
        fetcher = createExternalSafeFetcher(targetUrl);
        baseUrl = new URL(targetUrl).origin;
      } catch (err) {
        return jsonResp({ ok: false, error: err?.message || 'Blocked unsafe external URL.' }, 400);
      }
    } else {
      baseUrl = url.origin && url.origin !== 'null' ? url.origin : (ctx.siteUrl || 'http://localhost:8787');
      try {
        fetcher = createInternalVyploFetcher(ctx, baseUrl);
      } catch (err) {
        return jsonResp({ ok: false, error: err?.message || 'Invalid local audit origin.' }, 400);
      }
    }

    const report = await auditMigrationManifest({
      manifest: manifestObj,
      baseUrl,
      fetcher,
      checkImages,
      maxEntries,
      includeDrafts,
      timeoutMs: 8000,
    });
    if (!report.ok) {
      return jsonResp({ ok: false, error: report.error || 'Verification failed' }, 400);
    }

    if (format === 'csv') {
      return new Response(buildVerifyReportCsv(report), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="vyplo-seo-verify-report.csv"',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    }

    return jsonResp({ ok: true, mode, sourceMode, report });
  }

  if ((path === '/api/admin/profile/save' || path === '/api/admin/profile') && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/profile', pf.error, 400);
    const form = pf.form;
    const displayName = String(form.get('display_name') || user.display_name).trim();
    const rawScheme = String(form.get('color_scheme') || 'emerald');
    const colorScheme = ['obsidian', 'emerald', 'midnight', 'gold', 'rose', 'slate'].includes(rawScheme) ? rawScheme : 'emerald';
    const bio = form.has('bio')
      ? String(form.get('bio') || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 200)
      : String(user.bio || '');
    const location = form.has('location')
      ? String(form.get('location') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100)
      : String(user.location || '');
    let website = String(user.website || '');
    if (form.has('website')) {
      const rawWeb = String(form.get('website') || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!rawWeb) {
        website = '';
      } else {
        if (rawWeb.length > 255) {
          return formErrorResp(request, '/admin/profile', 'Website URL must be at most 255 characters.', 400);
        }
        try {
          const parsedWeb = new URL(rawWeb);
          if ((parsedWeb.protocol !== 'http:' && parsedWeb.protocol !== 'https:') || parsedWeb.username || parsedWeb.password) {
            return formErrorResp(request, '/admin/profile', 'Website must be a valid http:// or https:// URL.', 400);
          }
          website = parsedWeb.toString().slice(0, 255);
        } catch {
          return formErrorResp(request, '/admin/profile', 'Website must be a valid http:// or https:// URL.', 400);
        }
      }
    }
    const currentPw = String(form.get('current_password') || '');
    const newPw = String(form.get('new_password') || '');
    if (newPw.length > 0) {
      if (demoMode) {
        return formErrorResp(request, '/admin/profile', 'Changing passwords is disabled in live Demo Mode (sandbox resets hourly).', 403);
      }
      const rl = checkRateLimit(`pw-change:${user.id}`, { maxRequests: 10, windowMs: 15 * 60 * 1000 });
      if (!rl.allowed) {
        return formErrorResp(request, '/admin/profile', 'Too many password change attempts. Please try again later.', 429);
      }
      const pwCheck = validatePasswordStrength(newPw);
      if (!pwCheck.ok) {
        return formErrorResp(request, '/admin/profile', pwCheck.error, 400);
      }
      const fullUser = await ctx.db.first('SELECT password_hash FROM users WHERE id = ?', [user.id]);
      if (!currentPw || !fullUser || !(await verifyPassword(currentPw, fullUser.password_hash))) {
        return formErrorResp(request, '/admin/profile', 'Current password is required and must be valid to change password.', 400);
      }
      resetRateLimit(`pw-change:${user.id}`);
      const pwHash = await hashPassword(newPw);
      await ctx.db.batch([
        {
          sql: 'UPDATE users SET display_name = ?, color_scheme = ?, bio = ?, website = ?, location = ?, password_hash = ? WHERE id = ?',
          params: [displayName, colorScheme, bio, website, location, pwHash, user.id],
        },
        { sql: 'DELETE FROM sessions WHERE user_id = ?', params: [user.id] },
        { sql: 'DELETE FROM auth_challenges WHERE user_id = ?', params: [user.id] },
        { sql: 'DELETE FROM api_tokens WHERE user_id = ?', params: [user.id] },
      ]);
      const freshCookie = await createSession(ctx, user.id, isHttps, getSessionMeta(request, ctx));
      await logAuditEvent(ctx, {
        actor: user,
        action: 'profile.password_changed',
        resourceType: 'user',
        resourceId: String(user.id),
      });
      return redirect('/admin/profile', { 'Set-Cookie': freshCookie });
    }
    await ctx.db.run('UPDATE users SET display_name = ?, color_scheme = ?, bio = ?, website = ?, location = ? WHERE id = ?', [
      displayName,
      colorScheme,
      bio,
      website,
      location,
      user.id,
    ]);
    return redirect('/admin/profile');
  }

  // ---------- Lot 5B: Profile Security (Passkeys WebAuthn, 2FA TOTP & Active Sessions) ----------

  if (path === '/api/admin/profile/passkeys/options' && request.method === 'POST') {
    const pkRl = checkRateLimit(`passkey-reg:${user.id}`, { maxRequests: 15, windowMs: 15 * 60 * 1000 });
    if (!pkRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many passkey registration attempts. Please try again later.' }, 429, { 'Retry-After': String(pkRl.retryAfterSec) });
    }
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let currentPw = '';
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 8192);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      currentPw = String(parsed.data?.current_password || '');
    } else if (ct.includes('multipart/form-data') || ct.includes('application/x-www-form-urlencoded')) {
      const pf = await safeFormData(request, 8192);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, pf.status || 400);
      currentPw = String(pf.form.get('current_password') || '');
    }
    const stepUp = await verifyStepUpPassword(ctx, user.id, currentPw);
    if (!stepUp.ok) {
      return jsonResp({ ok: false, error: stepUp.error }, 400);
    }
    const existing = await ctx.db.all('SELECT credential_id FROM user_passkeys WHERE user_id = ?', [user.id]);
    if (existing.length >= 20) {
      return jsonResp({ ok: false, error: 'Maximum passkeys limit (20) reached for this account.' }, 400);
    }
    const challenge = randomBase64Url(32);
    await createAuthChallenge(ctx, {
      purpose: 'webauthn_reg',
      userId: user.id,
      rawToken: challenge,
      meta: { origin: url.origin, rpId: url.hostname, stepUpVerified: true },
      ttlSeconds: 300,
    });
    const userHandle = toBase64Url(new TextEncoder().encode(`vyplo-user-${user.id}`));
    return jsonResp(
      {
        ok: true,
        options: {
          challenge,
          rp: { id: url.hostname, name: siteConfig.site_name || 'Vyplo' },
          user: {
            id: userHandle,
            name: user.email || user.username,
            displayName: user.display_name || user.username,
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          timeout: 60000,
          attestation: 'none',
          excludeCredentials: existing.map((r) => ({ id: r.credential_id, type: 'public-key' })),
          authenticatorSelection: {
            residentKey: 'preferred',
            userVerification: 'required',
          },
        },
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (path === '/api/admin/profile/passkeys/verify' && request.method === 'POST') {
    const pkVerRl = checkRateLimit(`passkey-reg:${user.id}`, { maxRequests: 15, windowMs: 15 * 60 * 1000 });
    if (!pkVerRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many passkey registration attempts. Please try again later.' }, 429, {
        'Retry-After': String(pkVerRl.retryAfterSec),
      });
    }
    const parsed = await readBoundedJson(request, 64 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const body = parsed.data || {};
    const challenge = String(body.challenge || '').trim();
    if (!challenge) return jsonResp({ ok: false, error: 'Missing registration challenge' }, 400);
    const chRow = await consumeAuthChallenge(ctx, { purpose: 'webauthn_reg', rawToken: challenge });
    if (
      !chRow ||
      Number(chRow.user_id) !== Number(user.id) ||
      chRow.meta?.origin !== url.origin ||
      chRow.meta?.rpId !== url.hostname ||
      chRow.meta?.stepUpVerified !== true
    ) {
      return jsonResp({ ok: false, error: 'Passkey registration challenge expired or invalid' }, 400);
    }
    const verifyRes = await verifyWebAuthnRegistration({
      credentialId: body.credentialId || '',
      clientDataJSON: body.clientDataJSON,
      attestationObject: body.attestationObject,
      expectedChallenge: challenge,
      expectedOrigin: url.origin,
      expectedRpId: url.hostname,
    });
    if (!verifyRes.ok) {
      return jsonResp({ ok: false, error: verifyRes.error || 'Passkey verification failed' }, 400);
    }
    const dup = await ctx.db.first('SELECT id FROM user_passkeys WHERE credential_id = ?', [verifyRes.credentialId]);
    if (dup) {
      return jsonResp({ ok: false, error: 'This passkey is already registered.' }, 409);
    }
    const pkName = String(body.name || 'Passkey').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || 'Passkey';
    const transports = Array.isArray(body.transports)
      ? body.transports.filter((x) => typeof x === 'string' && /^[a-z-]{2,20}$/.test(x)).slice(0, 8)
      : [];
    let ins;
    try {
      ins = await ctx.db.run(
        'INSERT INTO user_passkeys (user_id, credential_id, public_key_spki, alg, sign_count, transports_json, name) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [user.id, verifyRes.credentialId, verifyRes.publicKeySpki, verifyRes.alg, verifyRes.signCount, JSON.stringify(transports), pkName]
      );
    } catch {
      return jsonResp({ ok: false, error: 'This passkey is already registered.' }, 409);
    }
    await logAuditEvent(ctx, {
      actor: user,
      action: 'profile.passkey_enrolled',
      resourceType: 'user_passkey',
      resourceId: String(ins.lastRowId || ''),
      details: { name: pkName },
    });
    return jsonResp({ ok: true, id: ins.lastRowId, name: pkName }, 201, { 'Cache-Control': 'no-store' });
  }

  if (path === '/api/admin/profile/passkeys/delete' && request.method === 'POST') {
    const pkDelRl = checkRateLimit(`passkey-del:${user.id}`, { maxRequests: 15, windowMs: 15 * 60 * 1000 });
    if (!pkDelRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many passkey deletion attempts. Try again later.' }, 429, {
        'Retry-After': String(pkDelRl.retryAfterSec),
      });
    }
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let pkId = 0;
    let currentPw = '';
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 8192);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      pkId = Number(parsed.data?.id || 0);
      currentPw = String(parsed.data?.current_password || '');
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return formErrorResp(request, '/admin/profile', pf.error, 400);
      pkId = Number(pf.form.get('id') || 0);
      currentPw = String(pf.form.get('current_password') || '');
    }
    const stepUp = await verifyStepUpPassword(ctx, user.id, currentPw);
    if (!stepUp.ok) {
      return ct.includes('application/json')
        ? jsonResp({ ok: false, error: stepUp.error }, 400)
        : formErrorResp(request, '/admin/profile', stepUp.error, 400);
    }
    if (!Number.isInteger(pkId) || pkId <= 0) {
      return ct.includes('application/json') ? jsonResp({ ok: false, error: 'Invalid passkey id' }, 400) : formErrorResp(request, '/admin/profile', 'Invalid passkey id', 400);
    }
    const del = await ctx.db.run('DELETE FROM user_passkeys WHERE id = ? AND user_id = ?', [pkId, user.id]);
    const deleted = Number(del.changes || 0) > 0;
    if (deleted) {
      await logAuditEvent(ctx, {
        actor: user,
        action: 'profile.passkey_deleted',
        resourceType: 'user_passkey',
        resourceId: String(pkId),
      });
    }
    if (ct.includes('application/json')) {
      return jsonResp({ ok: true, deleted });
    }
    return redirect('/admin/profile');
  }

  if (path === '/api/admin/profile/totp/setup' && request.method === 'POST') {
    const setupRl = checkRateLimit(`totp-mgmt:${user.id}`, { maxRequests: 15, windowMs: 15 * 60 * 1000 });
    if (!setupRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many 2FA setup attempts. Try again later.' }, 429, {
        'Retry-After': String(setupRl.retryAfterSec),
      });
    }
    if (ctx?.secrets?.isEphemeral) {
      return jsonResp({ ok: false, error: 'Persistent SESSION_SECRET must be configured before enabling 2FA.' }, 503);
    }
    const existing = await ctx.db.first('SELECT enabled FROM user_totp WHERE user_id = ?', [user.id]);
    if (existing && Number(existing.enabled) === 1) {
      return jsonResp({ ok: false, error: '2FA is already enabled. Disable it first to re-enroll.' }, 400);
    }
    const secret = generateTotpSecret();
    const secretEnc = await encryptSecret(secret, ctx.secrets.sessionSecret, {
      purpose: 'totp',
      aad: `user_totp:${user.id}`,
    });
    await ctx.db.run(
      `INSERT INTO user_totp (user_id, secret_enc, enabled, recovery_hashes_json, last_used_step, updated_at)
       VALUES (?, ?, 0, '[]', 0, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc, enabled = 0, recovery_hashes_json = '[]', last_used_step = 0, updated_at = datetime('now')`,
      [user.id, secretEnc]
    );
    const otpauthUri = buildOtpAuthUri({
      issuer: siteConfig.site_name || 'Vyplo',
      accountName: user.email || user.username,
      secret,
    });
    const formattedSecret = secret.replace(/(.{4})/g, '$1 ').trim();
    let qrDataUri = '';
    try { qrDataUri = renderQrDataUri(otpauthUri); } catch {}
    return jsonResp({ ok: true, secret, formattedSecret, qrDataUri, otpauthUri }, 200, { 'Cache-Control': 'no-store' });
  }

  if (path === '/api/admin/profile/totp/enable' && request.method === 'POST') {
    const mgmtRl = checkRateLimit(`totp-mgmt:${user.id}`, { maxRequests: 10, windowMs: 15 * 60 * 1000 });
    if (!mgmtRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many verification attempts. Try again later.' }, 429, { 'Retry-After': String(mgmtRl.retryAfterSec) });
    }
    const parsed = await readBoundedJson(request, 8192);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const currentPw = String(parsed.data?.current_password || '');
    const stepUp = await verifyStepUpPassword(ctx, user.id, currentPw);
    if (!stepUp.ok) {
      return jsonResp({ ok: false, error: stepUp.error }, 400);
    }
    const code = String(parsed.data?.code || '').trim();
    const row = await ctx.db.first('SELECT secret_enc, enabled, last_used_step FROM user_totp WHERE user_id = ?', [user.id]);
    if (!row || Number(row.enabled) === 1) {
      return jsonResp({ ok: false, error: 'No pending 2FA setup found.' }, 400);
    }
    const secret = await decryptSecret(row.secret_enc, ctx.secrets.sessionSecret, {
      purpose: 'totp',
      aad: `user_totp:${user.id}`,
      allowLegacyV1: true,
    });
    if (!secret) return jsonResp({ ok: false, error: 'Invalid pending 2FA secret.' }, 400);
    const v = await verifyTotpCode(secret, code, { lastUsedStep: row.last_used_step });
    if (!v.ok) {
      return jsonResp({ ok: false, error: 'Invalid 6-digit authenticator code.' }, 400);
    }
    resetRateLimit(`totp-mgmt:${user.id}`);
    const recoveryCodes = generateRecoveryCodes(8);
    const hashes = [];
    for (const rc of recoveryCodes) {
      hashes.push(await hashRecoveryCode(rc, ctx.secrets.sessionSecret, user.id));
    }
    const upgradedSecretEnc = String(row.secret_enc).startsWith('v2:')
      ? row.secret_enc
      : await encryptSecret(secret, ctx.secrets.sessionSecret, { purpose: 'totp', aad: `user_totp:${user.id}` });
    const upd = await ctx.db.run(
      `UPDATE user_totp
       SET enabled = 1, secret_enc = ?, last_used_step = ?, recovery_hashes_json = ?, updated_at = datetime('now')
       WHERE user_id = ? AND enabled = 0 AND secret_enc = ? AND last_used_step < ?`,
      [upgradedSecretEnc, v.step, JSON.stringify(hashes), user.id, row.secret_enc, v.step]
    );
    if (Number(upd.changes || 0) !== 1) {
      return jsonResp({ ok: false, error: '2FA enrollment state changed. Please restart setup.' }, 409);
    }
    await ctx.db.batch([
      { sql: 'DELETE FROM sessions WHERE user_id = ? AND id != ?', params: [user.id, user.session_id || ''] },
      { sql: "DELETE FROM auth_challenges WHERE user_id = ? AND purpose = 'totp_pending'", params: [user.id] },
    ]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'profile.totp_enabled',
      resourceType: 'user',
      resourceId: String(user.id),
    });
    return jsonResp({ ok: true, recoveryCodes }, 200, { 'Cache-Control': 'no-store' });
  }

  if (path === '/api/admin/profile/totp/disable' && request.method === 'POST') {
    const mgmtRl = checkRateLimit(`totp-mgmt:${user.id}`, { maxRequests: 10, windowMs: 15 * 60 * 1000 });
    if (!mgmtRl.allowed) {
      if (wantsBrowserRedirect(request)) return formErrorResp(request, '/admin/profile', 'Too many security verification attempts. Try again later.', 429);
      return jsonResp({ ok: false, error: 'Too many security verification attempts. Try again later.' }, 429, { 'Retry-After': String(mgmtRl.retryAfterSec) });
    }
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let currentPw = '';
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 8192);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      currentPw = String(parsed.data?.current_password || '');
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return formErrorResp(request, '/admin/profile', pf.error, 400);
      currentPw = String(pf.form.get('current_password') || '');
    }
    const stepUp = await verifyStepUpPassword(ctx, user.id, currentPw);
    if (!stepUp.ok) {
      return ct.includes('application/json')
        ? jsonResp({ ok: false, error: 'Valid current password is required to disable 2FA.' }, 400)
        : formErrorResp(request, '/admin/profile', 'Valid current password is required to disable 2FA.', 400);
    }
    resetRateLimit(`totp-mgmt:${user.id}`);
    await ctx.db.run('DELETE FROM user_totp WHERE user_id = ?', [user.id]);
    await ctx.db.run("DELETE FROM auth_challenges WHERE user_id = ? AND purpose = 'totp_pending'", [user.id]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'profile.totp_disabled',
      resourceType: 'user',
      resourceId: String(user.id),
    });
    if (ct.includes('application/json')) return jsonResp({ ok: true }, 200, { 'Cache-Control': 'no-store' });
    return redirect('/admin/profile');
  }

  if (path === '/api/admin/profile/totp/regenerate-recovery' && request.method === 'POST') {
    const mgmtRl = checkRateLimit(`totp-mgmt:${user.id}`, { maxRequests: 10, windowMs: 15 * 60 * 1000 });
    if (!mgmtRl.allowed) {
      return jsonResp({ ok: false, error: 'Too many security verification attempts. Try again later.' }, 429, { 'Retry-After': String(mgmtRl.retryAfterSec) });
    }
    const parsed = await readBoundedJson(request, 8192);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const currentPw = String(parsed.data?.current_password || '');
    const stepUp = await verifyStepUpPassword(ctx, user.id, currentPw);
    if (!stepUp.ok) {
      return jsonResp({ ok: false, error: 'Valid current password is required.' }, 400);
    }
    const totpRow = await ctx.db.first('SELECT enabled FROM user_totp WHERE user_id = ?', [user.id]);
    if (!totpRow || Number(totpRow.enabled) !== 1) {
      return jsonResp({ ok: false, error: '2FA is not enabled.' }, 400);
    }
    resetRateLimit(`totp-mgmt:${user.id}`);
    const recoveryCodes = generateRecoveryCodes(8);
    const hashes = [];
    for (const rc of recoveryCodes) {
      hashes.push(await hashRecoveryCode(rc, ctx.secrets.sessionSecret, user.id));
    }
    await ctx.db.run(
      "UPDATE user_totp SET recovery_hashes_json = ?, updated_at = datetime('now') WHERE user_id = ?",
      [JSON.stringify(hashes), user.id]
    );
    await logAuditEvent(ctx, {
      actor: user,
      action: 'profile.totp_recovery_regenerated',
      resourceType: 'user',
      resourceId: String(user.id),
    });
    return jsonResp({ ok: true, recoveryCodes }, 200, { 'Cache-Control': 'no-store' });
  }

  if (path === '/api/admin/profile/sessions/revoke' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/profile', pf.error, 400);
    const sessId = String(pf.form.get('id') || '').trim();
    if (!sessId) return formErrorResp(request, '/admin/profile', 'Invalid session id', 400);
    const del = await ctx.db.run('DELETE FROM sessions WHERE id = ? AND user_id = ?', [sessId, user.id]);
    if (Number(del.changes || 0) > 0) {
      await logAuditEvent(ctx, {
        actor: user,
        action: 'profile.session_revoked',
        resourceType: 'session',
        resourceId: sessId.slice(0, 64),
      });
    }
    if (sessId === user.session_id) {
      const clearCookie = await destroySession(request, ctx, isHttps);
      return redirect(customLoginPath, { 'Set-Cookie': clearCookie });
    }
    return redirect('/admin/profile');
  }

  if (path === '/api/admin/profile/sessions/revoke-others' && request.method === 'POST') {
    await ctx.db.run('DELETE FROM sessions WHERE user_id = ? AND id != ?', [user.id, user.session_id]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'profile.sessions_revoked_others',
      resourceType: 'user',
      resourceId: String(user.id),
    });
    return redirect('/admin/profile');
  }

  if (path === '/api/admin/tokens/create' && request.method === 'POST') {
    const tokRl = checkRateLimit(`token-mgmt:${user.id}`, { maxRequests: 20, windowMs: 15 * 60 * 1000 });
    if (!tokRl.allowed) {
      return formErrorResp(request, '/admin/profile', 'Too many API token requests. Please try again later.', 429);
    }
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/profile', pf.error, 400);
    const currentPw = String(pf.form.get('current_password') || '');
    const stepUp = await verifyStepUpPassword(ctx, user.id, currentPw);
    if (!stepUp.ok) {
      return formErrorResp(request, '/admin/profile', stepUp.error, 400);
    }
    const name = String(pf.form.get('name') || 'API Token').trim().slice(0, 60);
    const rawToken = await generateApiToken(ctx, user.id, name);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'api_token.created',
      resourceType: 'api_token',
      resourceId: String(user.id),
      details: { name },
    });
    const [tokens, secData] = await Promise.all([
      ctx.db.all('SELECT id, name, token_prefix, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC', [user.id]),
      loadProfileSecurityData(ctx, user.id),
    ]);
    const admLangLocal = getAdminLang(siteConfig);
    return htmlResp(
      renderAdminShell({
        title: t(admLangLocal, 'title_profile'),
        activeNav: 'profile',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderProfileView({ user, tokens, newToken: rawToken, siteConfig, ...secData }),
      }),
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (path === '/api/admin/tokens/delete' && request.method === 'POST') {
    const pf = await safeFormData(request);
    if (!pf.ok) return formErrorResp(request, '/admin/profile', pf.error, 400);
    const tokId = Number(pf.form.get('id'));
    if (!Number.isInteger(tokId) || tokId <= 0) {
      return formErrorResp(request, '/admin/profile', 'Invalid token id', 400);
    }
    const del = await ctx.db.run('DELETE FROM api_tokens WHERE id = ? AND user_id = ?', [tokId, user.id]);
    if (Number(del.changes || 0) > 0) {
      await logAuditEvent(ctx, {
        actor: user,
        action: 'api_token.deleted',
        resourceType: 'api_token',
        resourceId: String(tokId),
      });
    }
    return redirect('/admin/profile');
  }

  if (path === '/api/admin/redirects/create' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    const wantsJson = ct.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json');
    let raw = {};
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 32 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      raw = parsed.data;
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return formErrorResp(request, '/admin/redirects', pf.error, 400);
      raw = {
        from_path: pf.form.get('from_path') ?? pf.form.get('source_path'),
        to_path: pf.form.get('to_path') ?? pf.form.get('target_path') ?? '',
        status_code: pf.form.get('status_code') || 301,
        group_name: pf.form.get('group_name') || '',
        enabled: pf.form.has('enabled') ? pf.form.get('enabled') !== '0' && pf.form.get('enabled') !== 'false' : true,
        redirect_to: pf.form.get('redirect_to') || '/admin/redirects',
      };
    }

    const rule = validateRedirectRule({
      from_path: raw.from_path ?? raw.source_path,
      to_path: raw.to_path ?? raw.target_path ?? '',
      status_code: raw.status_code || 301,
      group_name: raw.group_name || '',
      reservedPaths: [siteConfig.admin_login_path || '/admin/login'],
    });
    if (!rule.ok) {
      if (wantsJson) return jsonResp({ ok: false, error: rule.error }, 400);
      return formErrorResp(request, normalizeAdminRedirect(raw.redirect_to, '/admin/redirects'), rule.error, 400);
    }
    const enabledInt = raw.enabled === false || raw.enabled === 0 || raw.enabled === '0' ? 0 : 1;

    await ctx.db.run(
      `INSERT INTO redirects (from_path, to_path, status_code, group_name, match_type, source_type, enabled)
       VALUES (?, ?, ?, ?, ?, 'manual', ?)
       ON CONFLICT(from_path) DO UPDATE SET
         to_path = excluded.to_path, status_code = excluded.status_code,
         group_name = excluded.group_name, match_type = excluded.match_type,
         source_type = 'manual', enabled = excluded.enabled`,
      [rule.from_path, rule.to_path, rule.status_code, rule.group_name, rule.match_type, enabledInt]
    );
    // Clear matching 404 entry if this redirect resolves a logged 404 path
    if (rule.match_type === 'exact') {
      await ctx.db.run('DELETE FROM not_found_logs WHERE path = ?', [rule.from_path]);
    }
    const saved = await ctx.db.first('SELECT * FROM redirects WHERE from_path = ?', [rule.from_path]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'redirect.saved',
      resourceType: 'redirect',
      resourceId: String(saved?.id || ''),
      details: { from_path: rule.from_path, status_code: rule.status_code, enabled: enabledInt },
    });
    if (wantsJson) return jsonResp({ ok: true, redirect: saved }, 201);
    return redirect(normalizeAdminRedirect(raw.redirect_to, '/admin/redirects'));
  }

  if (path === '/api/admin/redirects/toggle' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let id = 0;
    let explicitEnabled = null;
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 16 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      id = Number(parsed.data.id);
      if (parsed.data.enabled !== undefined) explicitEnabled = parsed.data.enabled ? 1 : 0;
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      id = Number(pf.form.get('id'));
    }
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid redirect id' }, 400);
    const row = await ctx.db.first('SELECT id, enabled FROM redirects WHERE id = ?', [id]);
    if (!row) return jsonResp({ ok: false, error: 'Redirect not found' }, 404);
    const nextEnabled = explicitEnabled !== null ? explicitEnabled : (row.enabled ? 0 : 1);
    await ctx.db.run('UPDATE redirects SET enabled = ? WHERE id = ?', [nextEnabled, id]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'redirect.toggled',
      resourceType: 'redirect',
      resourceId: String(id),
      details: { enabled: nextEnabled },
    });
    if (ct.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json')) {
      return jsonResp({ ok: true, id, enabled: nextEnabled });
    }
    return redirect('/admin/redirects');
  }

  if (path === '/api/admin/redirects/delete' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let id = 0;
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 16 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      id = Number(parsed.data.id);
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      id = Number(pf.form.get('id'));
    }
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid redirect id' }, 400);
    const row = await ctx.db.first('SELECT id, from_path FROM redirects WHERE id = ?', [id]);
    if (!row) return jsonResp({ ok: false, error: 'Redirect not found' }, 404);
    await ctx.db.run('DELETE FROM redirects WHERE id = ?', [id]);
    await logAuditEvent(ctx, {
      actor: user,
      action: 'redirect.deleted',
      resourceType: 'redirect',
      resourceId: String(id),
      details: { from_path: row.from_path || '' },
    });
    if (ct.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json')) {
      return jsonResp({ ok: true, deleted_id: id });
    }
    return redirect('/admin/redirects');
  }

  if (path === '/api/admin/redirects/404/dismiss' && request.method === 'POST') {
    const ct = (request.headers.get('Content-Type') || '').toLowerCase();
    let id = 0;
    let clearAll = false;
    if (ct.includes('application/json')) {
      const parsed = await readBoundedJson(request, 16 * 1024);
      if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
      id = Number(parsed.data.id || 0);
      clearAll = Boolean(parsed.data.clear_all);
    } else {
      const pf = await safeFormData(request);
      if (!pf.ok) return jsonResp({ ok: false, error: pf.error }, 400);
      id = Number(pf.form.get('id') || 0);
      clearAll = pf.form.get('clear_all') === '1';
    }
    if (clearAll) {
      await ctx.db.run('DELETE FROM not_found_logs');
      await logAuditEvent(ctx, {
        actor: user,
        action: 'not_found_logs.cleared',
        resourceType: 'not_found_log',
        resourceId: 'all',
      });
    } else {
      if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid 404 log id' }, 400);
      const row = await ctx.db.first('SELECT id, path FROM not_found_logs WHERE id = ?', [id]);
      if (!row) return jsonResp({ ok: false, error: '404 entry not found' }, 404);
      await ctx.db.run('DELETE FROM not_found_logs WHERE id = ?', [id]);
      await logAuditEvent(ctx, {
        actor: user,
        action: 'not_found_log.dismissed',
        resourceType: 'not_found_log',
        resourceId: String(id),
        details: { path: row.path || '' },
      });
    }
    if (ct.includes('application/json') || (request.headers.get('Accept') || '').includes('application/json')) {
      return jsonResp({ ok: true });
    }
    return redirect('/admin/redirects?tab=404');
  }

  if (path === '/api/admin/sections/list' && request.method === 'GET') {
    const rows = await ctx.db.all(
      'SELECT id, slug, name, description, source, tags_json, body_html, updated_at FROM sections ORDER BY id DESC LIMIT 200'
    );
    const items = rows.map((r) => {
      let tags = [];
      try { tags = JSON.parse(r.tags_json || '[]'); } catch { tags = []; }
      return { ...r, tags: Array.isArray(tags) ? tags : [] };
    });
    return jsonResp({ ok: true, items });
  }

  if (path === '/api/admin/sections/save' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 512 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const data = parsed.data;
    const rawId = data.id ? Number(data.id) : null;
    if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
      return jsonResp({ ok: false, error: 'Invalid section id' }, 400);
    }
    const name = String(data.name || '').trim().slice(0, 120);
    if (!name) return jsonResp({ ok: false, error: 'Section name is required' }, 400);
    const description = String(data.description || '').trim().slice(0, 300);
    const cleanHtml = sanitizeHtml(String(data.body_html || ''));
    const rawTags = Array.isArray(data.tags)
      ? data.tags
      : String(data.tags || '').split(',');
    const tags = [...new Set(rawTags.map((tg) => String(tg || '').trim().toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, 10);
    const tagsJson = JSON.stringify(tags);

    let desiredSlug = slugify(String(data.slug || '').trim() || name, 'en').slice(0, 80) || 'section';
    if (rawId) {
      const existing = await ctx.db.first('SELECT id, slug, source FROM sections WHERE id = ?', [rawId]);
      if (!existing) return jsonResp({ ok: false, error: 'Section not found' }, 404);
      let finalSlug = desiredSlug;
      let suffix = 2;
      while (await ctx.db.first('SELECT id FROM sections WHERE slug = ? AND id != ?', [finalSlug, rawId])) {
        finalSlug = `${desiredSlug}-${suffix++}`;
      }
      await ctx.db.run(
        `UPDATE sections SET slug = ?, name = ?, description = ?, tags_json = ?, body_html = ?, updated_at = datetime('now') WHERE id = ?`,
        [finalSlug, name, description, tagsJson, cleanHtml, rawId]
      );
      const updated = await ctx.db.first('SELECT * FROM sections WHERE id = ?', [rawId]);
      return jsonResp({ ok: true, section: { ...updated, tags } }, 200);
    }

    let finalSlug = desiredSlug;
    let suffix = 2;
    while (await ctx.db.first('SELECT id FROM sections WHERE slug = ?', [finalSlug])) {
      finalSlug = `${desiredSlug}-${suffix++}`;
    }
    const ins = await ctx.db.run(
      `INSERT INTO sections (slug, name, description, source, tags_json, body_html, author_id)
       VALUES (?, ?, ?, 'custom', ?, ?, ?)`,
      [finalSlug, name, description, tagsJson, cleanHtml, user.id]
    );
    const created = await ctx.db.first('SELECT * FROM sections WHERE id = ?', [ins.lastRowId]);
    return jsonResp({ ok: true, section: { ...created, tags } }, 201);
  }

  if (path === '/api/admin/sections/delete' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const id = Number(parsed.data.id);
    if (!Number.isInteger(id) || id <= 0) return jsonResp({ ok: false, error: 'Invalid section id' }, 400);
    const row = await ctx.db.first('SELECT id FROM sections WHERE id = ?', [id]);
    if (!row) return jsonResp({ ok: false, error: 'Section not found' }, 404);
    await ctx.db.run('DELETE FROM sections WHERE id = ?', [id]);
    return jsonResp({ ok: true, deleted_id: id });
  }

  if (path === '/api/admin/calendar/reschedule' && request.method === 'POST') {
    const parsed = await readBoundedJson(request, 16 * 1024);
    if (!parsed.ok) return jsonResp({ ok: false, error: parsed.error }, parsed.status);
    const contentId = Number(parsed.data.content_id);
    if (!Number.isInteger(contentId) || contentId <= 0) {
      return jsonResp({ ok: false, error: 'Invalid content_id' }, 400);
    }
    const existing = await ctx.db.first('SELECT id, author_id, status FROM content WHERE id = ?', [contentId]);
    if (!existing) return jsonResp({ ok: false, error: 'Content not found' }, 404);
    if (user.role === 'author' && existing.author_id !== user.id) return forbiddenResp(true);

    const dtRes = normalizeSqlDateTime(parsed.data.published_at);
    if (!dtRes.ok || !dtRes.value) {
      return jsonResp({ ok: false, error: 'Valid published_at datetime is required' }, 400);
    }
    const nextStatus = ['draft', 'scheduled', 'published'].includes(parsed.data.status)
      ? parsed.data.status
      : existing.status;
    await ctx.db.run(
      "UPDATE content SET published_at = ?, status = ?, updated_at = datetime('now') WHERE id = ?",
      [dtRes.value, nextStatus, contentId]
    );
    return jsonResp({ ok: true, content_id: contentId, published_at: dtRes.value, status: nextStatus });
  }

  // 4. Admin HTML Pages
  const admLang = getAdminLang(siteConfig);
  const primaryLang = LANGS.includes(siteConfig.default_lang)
    ? siteConfig.default_lang
    : LANGS.includes(siteConfig.primary_author_lang)
    ? siteConfig.primary_author_lang
    : 'en';
  const effectiveSiteUrl = String(ctx.siteUrl || url.origin).replace(/\/+$/, '');

  if (path === '/admin/seo') {
    const validTabs = ['modules', 'titles', 'geo', 'robots', 'indexnow', 'headers', 'analyzer'];
    const rawTab = String(url.searchParams.get('tab') || 'modules').trim().toLowerCase();
    const tab = validTabs.includes(rawTab) ? rawTab : 'modules';
    const seoPro = await getSeoProConfig(ctx);
    const robotsTxt = String(seoGlobal?.robots_txt || '');
    const [indexNowLogs, analyzerResult, customLlmsPreview] = await Promise.all([
      tab === 'indexnow' ? loadIndexNowLogs(ctx, 25) : Promise.resolve([]),
      tab === 'analyzer' ? runSiteSeoAnalyzer(ctx, siteConfig, seoGlobal) : Promise.resolve(null),
      tab === 'geo'
        ? buildLlmsPreview(ctx, { siteConfig, seoPro, seoGlobal, siteUrl: effectiveSiteUrl })
        : Promise.resolve(''),
    ]);
    return htmlResp(
      renderAdminShell({
        title: 'SEO & GEO Hub',
        activeNav: 'seo',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderSeoHubView({
          tab,
          seoPro,
          seoGlobal,
          siteConfig,
          siteUrl: effectiveSiteUrl,
          analyzerResult,
          indexNowLogs,
          robotsTxt,
          customLlmsPreview,
        }),
      })
    );
  }

  if (path === '/admin/forms') {
    const isNew = url.searchParams.get('new') === '1';
    const rawEditId = Number(url.searchParams.get('id') || 0);
    const primaryLang = LANGS.includes(siteConfig.default_lang)
      ? siteConfig.default_lang
      : LANGS.includes(siteConfig.primary_author_lang)
      ? siteConfig.primary_author_lang
      : 'en';
    const [forms, editingForm, emailCfg, pages, turnstileCfg] = await Promise.all([
      listForms(ctx),
      !isNew && Number.isInteger(rawEditId) && rawEditId > 0 ? getFormById(ctx, rawEditId) : Promise.resolve(null),
      getEmailConfig(ctx).catch(() => null),
      ctx.db
        .all(
          `SELECT c.id, t.title, t.slug
           FROM content c
           JOIN content_translations t ON t.content_id = c.id AND t.lang = ?
           WHERE c.post_type = 'page' AND c.status != 'trash' AND c.template NOT LIKE 'static-file:%'
           ORDER BY c.updated_at DESC
           LIMIT 80`,
          [primaryLang]
        )
        .catch(() => []),
      getTurnstileConfig(ctx).catch(() => ({ enabled: false, site_key: '', has_secret: false })),
    ]);
    const emailConfigured = Boolean(emailCfg && isEmailEnabled(emailCfg));
    const safeTurnstile = {
      enabled: Boolean(turnstileCfg?.enabled),
      site_key: String(turnstileCfg?.site_key || ''),
      has_secret: Boolean(turnstileCfg?.has_secret),
    };
    return htmlResp(
      renderAdminShell({
        title: 'Forms Builder',
        activeNav: 'forms',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderFormsBuilderView({
          forms,
          editingForm,
          emailConfigured,
          pages,
          turnstile: safeTurnstile,
          siteUrl: effectiveSiteUrl,
          siteConfig,
        }),
      })
    );
  }

  if (path === '/admin/whats-new') {
    const [feed, emailCfg] = await Promise.all([
      getWhatsNewFeed(ctx, { siteConfig }),
      getEmailConfig(ctx).catch(() => null),
    ]);
    const envCard = getSystemEnvironmentCard(ctx, {
      ...siteConfig,
      email_configured: Boolean(emailCfg && isEmailEnabled(emailCfg)),
      demo_mode: demoMode,
    });
    return htmlResp(
      renderAdminShell({
        title: "What's New",
        activeNav: 'whats-new',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderWhatsNewView({ feed, envCard, siteConfig }),
      })
    );
  }

  if (path === '/admin/calendar') {
    const viewMode = url.searchParams.get('view') === 'agenda' ? 'agenda' : 'month';
    const rawMonth = String(url.searchParams.get('month') || '').trim();
    const nowUtc = new Date();
    let year = nowUtc.getUTCFullYear();
    let monthIdx = nowUtc.getUTCMonth(); // 0..11
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
      year = Number(rawMonth.slice(0, 4));
      monthIdx = Number(rawMonth.slice(5, 7)) - 1;
    }
    const monthStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
    const startDate = `${monthStr}-01 00:00:00`;
    const nextMonthDate = new Date(Date.UTC(year, monthIdx + 1, 1));
    const endDate = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, '0')}-01 00:00:00`;

    const typeFilter = ['post', 'page'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : '';
    const statusFilter = ['published', 'scheduled', 'draft'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status')
      : '';

    const where = ["c.status != 'trash'", 'COALESCE(c.published_at, c.created_at) >= ?', 'COALESCE(c.published_at, c.created_at) < ?'];
    const params = [primaryLang, startDate, endDate];
    if (user.role === 'author') {
      where.push('c.author_id = ?');
      params.push(user.id);
    }
    if (typeFilter) {
      where.push('c.post_type = ?');
      params.push(typeFilter);
    }
    if (statusFilter) {
      where.push('c.status = ?');
      params.push(statusFilter);
    }

    const items = await ctx.db.all(
      `SELECT c.id, c.post_type, c.status, c.published_at, c.created_at,
              COALESCE(c.published_at, c.created_at) AS cal_date,
              COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title
       FROM content c
       LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
       LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
       WHERE ${where.join(' AND ')}
       ORDER BY cal_date ASC, c.id ASC LIMIT 500`,
      params
    );

    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_calendar'),
        activeNav: 'calendar',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderCalendarView({
          viewMode,
          year,
          monthIdx,
          monthStr,
          typeFilter,
          statusFilter,
          items,
          siteConfig,
        }),
      })
    );
  }

  if (path === '/admin/redirects') {
    const tab = url.searchParams.get('tab') === '404' ? '404' : 'redirects';
    const q = String(url.searchParams.get('q') || '').trim();
    const groupFilter = String(url.searchParams.get('group') || '').trim();
    const statusFilter = ['enabled', 'disabled'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status')
      : '';
    const codeFilter = ['301', '302', '307', '308', '410', '451'].includes(url.searchParams.get('code'))
      ? Number(url.searchParams.get('code'))
      : 0;

    const rWhere = ['1=1'];
    const rParams = [];
    if (q) {
      const pat = `%${escapeLikePattern(q)}%`;
      rWhere.push("(from_path LIKE ? ESCAPE '\\' OR to_path LIKE ? ESCAPE '\\')");
      rParams.push(pat, pat);
    }
    if (groupFilter) {
      rWhere.push('group_name = ?');
      rParams.push(groupFilter);
    }
    if (statusFilter === 'enabled') rWhere.push('enabled = 1');
    else if (statusFilter === 'disabled') rWhere.push('enabled = 0');
    if (codeFilter) {
      rWhere.push('status_code = ?');
      rParams.push(codeFilter);
    }

    const eWhere = ['1=1'];
    const eParams = [];
    if (q) {
      eWhere.push("path LIKE ? ESCAPE '\\'");
      eParams.push(`%${escapeLikePattern(q)}%`);
    }

    const [redirects, notFoundLogs, totalRedirectsRow, total404Row] = await Promise.all([
      ctx.db.all(`SELECT * FROM redirects WHERE ${rWhere.join(' AND ')} ORDER BY id DESC LIMIT 300`, rParams),
      ctx.db.all(`SELECT * FROM not_found_logs WHERE ${eWhere.join(' AND ')} ORDER BY hit_count DESC, last_seen_at DESC LIMIT 300`, eParams),
      ctx.db.first('SELECT COUNT(*) AS n FROM redirects'),
      ctx.db.first('SELECT COUNT(*) AS n FROM not_found_logs'),
    ]);

    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_redirects'),
        activeNav: 'redirects',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderRedirectsView({
          tab,
          redirects,
          notFoundLogs,
          totalRedirects: Number(totalRedirectsRow?.n || 0),
          total404s: Number(total404Row?.n || 0),
          q,
          groupFilter,
          statusFilter,
          codeFilter,
          siteConfig,
        }),
      })
    );
  }

  if (path === '/admin/sections') {
    const q = String(url.searchParams.get('q') || '').trim();
    const sourceFilter = ['custom', 'theme'].includes(url.searchParams.get('source'))
      ? url.searchParams.get('source')
      : '';
    const where = ['1=1'];
    const params = [];
    if (q) {
      const pat = `%${escapeLikePattern(q)}%`;
      where.push("(name LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR tags_json LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat, pat);
    }
    if (sourceFilter) {
      where.push('source = ?');
      params.push(sourceFilter);
    }
    const rows = await ctx.db.all(`SELECT * FROM sections WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 200`, params);
    const items = rows.map((r) => {
      let tags = [];
      try { tags = JSON.parse(r.tags_json || '[]'); } catch { tags = []; }
      return { ...r, tags: Array.isArray(tags) ? tags : [] };
    });

    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_sections'),
        activeNav: 'sections',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderSectionsView({ items, q, sourceFilter, siteConfig }),
      })
    );
  }

  if (path === '/admin') {
    const isWelcome = url.searchParams.get('welcome') === '1';
    const rawStart = url.searchParams.get('start') || 'empty';
    const welcomeInfo = isWelcome
      ? {
          show: true,
          displayName: user.display_name || user.username || 'Admin',
          startMode: ['demo', 'empty', 'import', 'existing'].includes(rawStart) ? rawStart : 'empty',
        }
      : null;
    const authorFilter = user.role === 'author' ? ' AND c.author_id = ?' : '';
    const authorArgs = user.role === 'author' ? [user.id] : [];
    const [
      pub,
      drf,
      pagesPub,
      termsCnt,
      med,
      redir,
      recent,
      pendingCommentsRow,
      recentComments,
      newLeadsRow,
      recentLeads,
      scheduledPosts,
      nf404Row,
      totpRow,
      passkeysRow,
      sessionsRow,
      analyticsSummary,
    ] = await Promise.all([
      ctx.db.first(`SELECT COUNT(*) AS c FROM content c WHERE c.post_type='post' AND c.status='published'${authorFilter}`, authorArgs),
      ctx.db.first(`SELECT COUNT(*) AS c FROM content c WHERE c.post_type='post' AND c.status='draft'${authorFilter}`, authorArgs),
      ctx.db.first(`SELECT COUNT(*) AS c FROM content c WHERE c.post_type='page' AND c.status='published'${authorFilter}`, authorArgs),
      ctx.db.first('SELECT COUNT(*) AS c FROM terms'),
      user.role === 'author' ? ctx.db.first('SELECT COUNT(*) AS c FROM media WHERE uploaded_by = ?', [user.id]) : ctx.db.first('SELECT COUNT(*) AS c FROM media'),
      isAdmin ? ctx.db.first('SELECT COUNT(*) AS c FROM redirects') : Promise.resolve({ c: 0 }),
      ctx.db.all(
        `SELECT c.id, c.post_type, c.status, c.updated_at,
                COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1)) AS title
         FROM content c
         LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
         WHERE c.status != 'trash'${authorFilter}
         ORDER BY c.updated_at DESC LIMIT 8`,
        [primaryLang, ...authorArgs]
      ),
      isEditorOrAdmin
        ? ctx.db.first("SELECT COUNT(*) AS c FROM comments WHERE status = 'pending'").catch(() => ({ c: 0 }))
        : Promise.resolve({ c: 0 }),
      isEditorOrAdmin
        ? ctx.db.all('SELECT id, author_name, body, status, created_at FROM comments ORDER BY id DESC LIMIT 4').catch(() => [])
        : Promise.resolve([]),
      isEditorOrAdmin
        ? ctx.db.first("SELECT COUNT(*) AS c FROM leads WHERE status = 'new'").catch(() => ({ c: 0 }))
        : Promise.resolve({ c: 0 }),
      isEditorOrAdmin
        ? ctx.db.all('SELECT id, form_name, name, email, status, created_at FROM leads ORDER BY id DESC LIMIT 4').catch(() => [])
        : Promise.resolve([]),
      ctx.db.all(
        `SELECT c.id, c.post_type, c.published_at,
                COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1)) AS title
         FROM content c
         LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
         WHERE c.status = 'scheduled'${authorFilter}
         ORDER BY c.published_at ASC LIMIT 5`,
        [primaryLang, ...authorArgs]
      ).catch(() => []),
      isAdmin ? ctx.db.first('SELECT COUNT(*) AS c FROM not_found_logs').catch(() => ({ c: 0 })) : Promise.resolve({ c: 0 }),
      ctx.db.first('SELECT enabled FROM user_totp WHERE user_id = ? AND enabled = 1', [user.id]).catch(() => null),
      ctx.db.first('SELECT COUNT(*) AS c FROM user_passkeys WHERE user_id = ?', [user.id]).catch(() => ({ c: 0 })),
      ctx.db.first("SELECT COUNT(*) AS c FROM sessions WHERE user_id = ? AND expires_at > datetime('now')", [user.id]).catch(() => ({ c: 1 })),
      isEditorOrAdmin ? getAnalyticsSummary(ctx, 14).catch(() => null) : Promise.resolve(null),
    ]);
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_dashboard'),
        activeNav: 'dashboard',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderDashboardView({
          user,
          stats: {
            publishedPosts: pub?.c || 0,
            draftPosts: drf?.c || 0,
            mediaCount: med?.c || 0,
            publishedPages: pagesPub?.c || 0,
            termsCount: termsCnt?.c || 0,
            redirectsCount: redir?.c || 0,
            pendingComments: pendingCommentsRow?.c || 0,
            newLeads: newLeadsRow?.c || 0,
            notFoundCount: nf404Row?.c || 0,
            hasTotp: Boolean(totpRow && Number(totpRow.enabled) === 1),
            passkeysCount: Number(passkeysRow?.c || 0),
            activeSessions: Number(sessionsRow?.c || 1),
          },
          recentPosts: recent,
          recentComments,
          recentLeads,
          scheduledPosts,
          analyticsSummary,
          siteConfig,
          seoGlobal,
          welcomeInfo,
        }),
      })
    );
  }

  if (path === '/admin/posts' || path === '/admin/pages') {
    const postType = path === '/admin/pages' ? 'page' : 'post';
    const statusFilter = url.searchParams.get('status') || '';
    const search = (url.searchParams.get('q') || '').trim();
    const catFilter = url.searchParams.get('cat') || '';
    const dateFilter = url.searchParams.get('month') || '';
    const seoFilter = url.searchParams.get('seo') || '';
    const rawPerPage = Number(url.searchParams.get('per_page') || 20);
    const perPage = rawPerPage === 50 ? 50 : 20;
    const rawPage = Number(url.searchParams.get('page') || 1);
    const currentPage = Number.isInteger(rawPage) && rawPage > 0 ? Math.min(1000, rawPage) : 1;

    const ownerScopeSql = user.role === 'author' ? ' AND author_id = ?' : '';
    const ownerScopeArgs = user.role === 'author' ? [user.id] : [];

    // Tab counts (scoped to author when role === 'author')
    const countRows = await ctx.db.all(
      `SELECT status, is_pillar, author_id, COUNT(*) AS cnt
       FROM content
       WHERE post_type = ?${ownerScopeSql}
       GROUP BY status, is_pillar, author_id`,
      [postType, ...ownerScopeArgs]
    );
    const counts = { all: 0, mine: 0, published: 0, scheduled: 0, draft: 0, pillar: 0, trash: 0 };
    for (const cr of countRows) {
      const n = Number(cr.cnt || 0);
      if (cr.status === 'trash') {
        counts.trash += n;
      } else {
        counts.all += n;
        if (cr.author_id === user.id) counts.mine += n;
        if (cr.status === 'published') counts.published += n;
        if (cr.status === 'scheduled') counts.scheduled += n;
        if (cr.status === 'draft') counts.draft += n;
        if (cr.is_pillar === 1) counts.pillar += n;
      }
    }

    const where = ['c.post_type = ?'];
    const params = [postType];
    if (user.role === 'author') {
      where.push('c.author_id = ?');
      params.push(user.id);
    }
    if (statusFilter === 'mine') {
      where.push("c.status != 'trash' AND c.author_id = ?");
      params.push(user.id);
    } else if (statusFilter === 'pillar') {
      where.push("c.status != 'trash' AND c.is_pillar = 1");
    } else if (['published', 'scheduled', 'draft', 'trash'].includes(statusFilter)) {
      where.push('c.status = ?');
      params.push(statusFilter);
    } else {
      where.push("c.status != 'trash'");
    }
    if (search) {
      const pat = `%${escapeLikePattern(search)}%`;
      if (/^\d+$/.test(search)) {
        where.push(
          "(c.id = ? OR EXISTS (SELECT 1 FROM content_translations cts WHERE cts.content_id = c.id AND (cts.title LIKE ? ESCAPE '\\' OR cts.slug LIKE ? ESCAPE '\\' OR cts.focus_keyword LIKE ? ESCAPE '\\')))"
        );
        params.push(Number(search), pat, pat, pat);
      } else {
        where.push(
          "EXISTS (SELECT 1 FROM content_translations cts WHERE cts.content_id = c.id AND (cts.title LIKE ? ESCAPE '\\' OR cts.slug LIKE ? ESCAPE '\\' OR cts.focus_keyword LIKE ? ESCAPE '\\'))"
        );
        params.push(pat, pat, pat);
      }
    }
    if (dateFilter && /^\d{4}-\d{2}$/.test(dateFilter)) {
      where.push("COALESCE(c.published_at, c.created_at) LIKE ? ESCAPE '\\'");
      params.push(`${escapeLikePattern(dateFilter)}%`);
    }
    if (catFilter && /^\d+$/.test(catFilter)) {
      where.push('EXISTS (SELECT 1 FROM content_terms ctr WHERE ctr.content_id = c.id AND ctr.term_id = ?)');
      params.push(Number(catFilter));
    }

    const [rawRows, categories, tags, authors, allPages] = await Promise.all([
      ctx.db.all(
        `SELECT c.id, c.post_type, c.status, c.is_pillar, c.author_id, c.featured_media_id,
                c.parent_id, c.menu_order, c.template, c.published_at, c.created_at,
                COALESCE(u.display_name, u.username, 'Admin') AS author_name,
                COALESCE(ct.lang, ct_en.lang, ct_any.lang, ?) AS lang,
                COALESCE(ct.slug, ct_en.slug, ct_any.slug, '') AS slug,
                COALESCE(ct.title, ct_en.title, ct_any.title, '') AS title,
                COALESCE(ct.body_html, ct_en.body_html, ct_any.body_html, '') AS body_html,
                COALESCE(ct.body_text, ct_en.body_text, ct_any.body_text, '') AS body_text,
                COALESCE(ct.seo_title, ct_en.seo_title, ct_any.seo_title, '') AS seo_title,
                COALESCE(ct.seo_description, ct_en.seo_description, ct_any.seo_description, '') AS seo_description,
                COALESCE(ct.focus_keyword, ct_en.focus_keyword, ct_any.focus_keyword, '') AS focus_keyword,
                COALESCE(ct.canonical_url, ct_en.canonical_url, ct_any.canonical_url, '') AS canonical_url,
                COALESCE(ct.robots_index, ct_en.robots_index, ct_any.robots_index, 1) AS robots_index,
                COALESCE(ct.robots_follow, ct_en.robots_follow, ct_any.robots_follow, 1) AS robots_follow,
                COALESCE(ct.robots_noimageindex, ct_en.robots_noimageindex, ct_any.robots_noimageindex, 0) AS robots_noimageindex,
                COALESCE(ct.schema_type, ct_en.schema_type, ct_any.schema_type, '') AS schema_type
         FROM content c
         LEFT JOIN users u ON u.id = c.author_id
         LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
         LEFT JOIN content_translations ct_any ON ct_any.id = (
           SELECT MIN(id) FROM content_translations WHERE content_id = c.id
         )
         WHERE ${where.join(' AND ')}
         ORDER BY c.id DESC LIMIT 500`,
        [primaryLang, primaryLang, ...params]
      ),
      postType === 'post' ? listTerms(ctx, 'category', primaryLang) : Promise.resolve([]),
      postType === 'post' ? listTerms(ctx, 'tag', primaryLang) : Promise.resolve([]),
      isEditorOrAdmin ? ctx.db.all('SELECT id, display_name, username FROM users ORDER BY id ASC') : Promise.resolve([]),
      postType === 'page'
        ? ctx.db.all(
            `SELECT c.id, c.parent_id, c.menu_order,
                    COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title
             FROM content c
             LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
             LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
             WHERE c.post_type = 'page' AND c.status != 'trash'${user.role === 'author' ? ' AND c.author_id = ?' : ''}
             ORDER BY c.menu_order ASC, c.id DESC LIMIT 300`,
            user.role === 'author' ? [primaryLang, user.id] : [primaryLang]
          )
        : Promise.resolve([]),
    ]);

    // Batch-fetch real Categories & Tags per post (chunked <= 80 for Cloudflare D1 100-bind limit)
    const termsByContent = new Map();
    if (postType === 'post' && rawRows.length) {
      const cIds = rawRows.map((r) => r.id);
      for (const batch of chunkArray(cIds, 80)) {
        const cPh = batch.map(() => '?').join(',');
        const ctRows = await ctx.db.all(
          `SELECT ctr.content_id, t.id AS term_id, t.taxonomy,
                  COALESCE(NULLIF(tt_cur.name, ''), NULLIF(tt_en.name, ''), '') AS name,
                  COALESCE(NULLIF(tt_cur.slug, ''), NULLIF(tt_en.slug, ''), '') AS slug
           FROM content_terms ctr
           JOIN terms t ON t.id = ctr.term_id
           LEFT JOIN term_translations tt_cur ON tt_cur.term_id = t.id AND tt_cur.lang = ?
           LEFT JOIN term_translations tt_en ON tt_en.term_id = t.id AND tt_en.lang = 'en'
           WHERE ctr.content_id IN (${cPh})`,
          [primaryLang, ...batch]
        );
        for (const tr of ctRows) {
          if (!termsByContent.has(tr.content_id)) {
            termsByContent.set(tr.content_id, { cats: [], catSlugs: [], tags: [], termIds: [] });
          }
          const bucket = termsByContent.get(tr.content_id);
          bucket.termIds.push(tr.term_id);
          if (tr.taxonomy === 'category') {
            if (tr.name) bucket.cats.push(tr.name);
            if (tr.slug) bucket.catSlugs.push(tr.slug);
          }
          if (tr.taxonomy === 'tag' && tr.name) bucket.tags.push(tr.name);
        }
      }
    }

    const effectiveSiteUrl = siteConfig?.frontend_url || ctx.siteUrl || '';
    let siteHost = '';
    try { siteHost = new URL(effectiveSiteUrl).host; } catch {}

    // O(n) focus-keyword cannibalization lookup across loaded entries (1:1 parity with Editor)
    const kwUsageMap = new Map();
    for (const r of rawRows) {
      const k = String(r.focus_keyword || '').trim().toLowerCase();
      if (k.length < 2) continue;
      const key = `${r.lang || primaryLang}::${k}`;
      if (!kwUsageMap.has(key)) kwUsageMap.set(key, new Set());
      kwUsageMap.get(key).add(r.id);
    }

    let enriched = rawRows.map((r) => {
      const entryLang = r.lang || primaryLang;
      const kwNorm = String(r.focus_keyword || '').trim().toLowerCase();
      const kwSet = kwNorm.length >= 2 ? kwUsageMap.get(`${entryLang}::${kwNorm}`) : null;
      const seo = computeSeoScore({
        title: r.title,
        slug: r.slug,
        bodyHtml: r.body_html,
        bodyText: r.body_text,
        seoTitle: r.seo_title,
        seoDescription: r.seo_description,
        focusKeyword: r.focus_keyword,
        hasFeaturedMedia: Boolean(r.featured_media_id),
        lang: entryLang,
        siteHost,
        siteUrl: effectiveSiteUrl,
        hasToC: Boolean(siteConfig?.enable_toc),
        isPillar: Boolean(r.is_pillar),
        schemaType: r.schema_type || '',
        keywordUsedElsewhere: Boolean(kwSet && kwSet.size > 1),
      });
      const tb = termsByContent.get(r.id) || { cats: [], catSlugs: [], tags: [], termIds: [] };
      return {
        ...r,
        categories: tb.cats.join(', '),
        primary_category_slug: tb.catSlugs[0] || '',
        tags: tb.tags.join(', '),
        termIds: tb.termIds,
        seo,
        depth: 0,
      };
    });

    if (seoFilter === 'bad') enriched = enriched.filter((r) => r.seo.grade === 'bad');
    else if (seoFilter === 'warn') enriched = enriched.filter((r) => r.seo.grade === 'warn');
    else if (seoFilter === 'good') enriched = enriched.filter((r) => r.seo.grade === 'good');
    else if (seoFilter === 'noindex') enriched = enriched.filter((r) => r.robots_index === 0);
    else if (seoFilter === 'no_keyword') enriched = enriched.filter((r) => !String(r.focus_keyword || '').trim());

    if (postType === 'page' && !search && !dateFilter && !seoFilter) {
      enriched = orderPagesHierarchically(enriched);
    }

    const totalItems = enriched.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
    const safePage = Math.min(currentPage, totalPages);
    const pagedRows = enriched.slice((safePage - 1) * perPage, safePage * perPage);

    const listStaticBlogCfg =
      normalizeSiteMode(siteConfig?.site_mode, 'fullstack') === 'static_host'
        ? await getSetting(ctx, 'static_blog_config').catch(() => null)
        : null;

    return htmlResp(
      renderAdminShell({
        title: postType === 'page' ? t(admLang, 'title_pages') : t(admLang, 'title_posts'),
        activeNav: postType === 'page' ? 'pages' : 'posts',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderContentListView({
          postType,
          rows: pagedRows,
          counts,
          statusFilter,
          categories,
          tags,
          authors,
          allPages,
          isEditorOrAdmin,
          canScanStatic: postType === 'page' && Boolean(ctx.staticFiles) && isEditorOrAdmin,
          search,
          catFilter,
          dateFilter,
          seoFilter,
          pagination: { page: safePage, perPage, totalItems, totalPages },
          siteConfig,
          hasStaticBlog: Boolean(listStaticBlogCfg?.blogDir),
        }),
      })
    );
  }

  const editMatch = path.match(/^\/admin\/(posts|pages)\/(new|edit\/(\d+))$/);
  if (editMatch) {
    const postType = editMatch[1] === 'pages' ? 'page' : 'post';
    const contentId = editMatch[3] ? Number(editMatch[3]) : null;
    let entry = null;
    let translations = [];
    if (contentId) {
      entry = await ctx.db.first('SELECT * FROM content WHERE id = ?', [contentId]);
      if (user.role === 'author' && (!entry || entry.author_id !== user.id)) {
        return forbiddenResp(false);
      }
      if (!entry) return new Response('Content not found', { status: 404 });
      if (entry.post_type !== postType) {
        return redirect(`/admin/${entry.post_type === 'page' ? 'pages' : 'posts'}/edit/${entry.id}`);
      }
      translations = await ctx.db.all('SELECT * FROM content_translations WHERE content_id = ?', [contentId]);
      const termRows = await ctx.db.all('SELECT term_id FROM content_terms WHERE content_id = ?', [contentId]);
      entry.termIds = termRows.map((r) => r.term_id);
      if (entry.featured_media_id) {
        entry.featuredMedia = await ctx.db.first(
          'SELECT id, storage_key, file_name, alt_text FROM media WHERE id = ?',
          [entry.featured_media_id]
        );
      }
    }
    let staticPageInfo = null;
    if (entry && postType === 'page') {
      const staticRel = parseStaticPageTemplate(entry.template);
      if (staticRel) {
        staticPageInfo = {
          relPath: staticRel,
          publicUrl: relPathToPublicUrl(staticRel),
        };
      }
    }
    const activeLock = contentId ? await getActiveContentLock(ctx, contentId) : null;
    const [categories, tags, allPages, staticBlogCfgForEditor, primaryCatRowForEditor] = await Promise.all([
      listTerms(ctx, 'category', primaryLang),
      listTerms(ctx, 'tag', primaryLang),
      postType === 'page'
        ? (user.role === 'author'
            ? ctx.db.all(
                `SELECT c.id, c.parent_id,
                        COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title
                 FROM content c
                 LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
                 LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
                 WHERE c.post_type = 'page' AND c.status != 'trash' AND c.author_id = ?
                 ORDER BY c.menu_order ASC, c.id ASC LIMIT 300`,
                [primaryLang, user.id]
              )
            : ctx.db.all(
                `SELECT c.id, c.parent_id,
                        COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title
                 FROM content c
                 LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
                 LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
                 WHERE c.post_type = 'page' AND c.status != 'trash'
                 ORDER BY c.menu_order ASC, c.id ASC LIMIT 300`,
                [primaryLang]
              ))
        : Promise.resolve([]),
      normalizeSiteMode(siteConfig?.site_mode, 'fullstack') === 'static_host'
        ? getSetting(ctx, 'static_blog_config').catch(() => null)
        : Promise.resolve(null),
      contentId && postType === 'post'
        ? ctx.db
            .first(
              `SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id
               WHERE ctr.content_id = ? AND t.taxonomy = 'category'
               ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1`,
              [contentId, primaryLang]
            )
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    return htmlResp(
      renderAdminShell({
        title: contentId
          ? `${t(admLang, postType === 'page' ? 'title_edit_page' : 'title_edit_post')} #${contentId}`
          : t(admLang, postType === 'page' ? 'title_new_page' : 'title_new_post'),
        activeNav: contentId
          ? (postType === 'page' ? 'pages' : 'posts')
          : (postType === 'page' ? 'pages-new' : 'posts-new'),
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderContentEditorView({
          postType,
          entry,
          translations,
          categories,
          tags,
          allPages,
          siteUrl: ctx.siteUrl || '',
          siteConfig,
          user,
          activeLock,
          staticPageInfo,
          primaryCategorySlug: primaryCatRowForEditor?.slug || '',
          hasStaticBlog: Boolean(staticBlogCfgForEditor?.blogDir),
        }),
      })
    );
  }

  if (path === '/admin/categories' || path === '/admin/tags') {
    const taxonomy = path === '/admin/tags' ? 'tag' : 'category';
    const rows = await listTerms(ctx, taxonomy, primaryLang);
    return htmlResp(
      renderAdminShell({
        title: taxonomy === 'tag' ? t(admLang, 'title_tags') : t(admLang, 'title_categories'),
        activeNav: taxonomy === 'tag' ? 'tags' : 'categories',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderTermsView({ taxonomy, rows, parentCandidates: rows, siteConfig }),
      })
    );
  }

  if (path === '/admin/media') {
    const viewMode = url.searchParams.get('view') === 'list' ? 'list' : 'grid';
    const typeFilter = url.searchParams.get('type') || '';
    const dateFilter = url.searchParams.get('month') || '';
    const rawFolder = String(url.searchParams.get('folder') || '').trim();
    const folderFilter = rawFolder === '__unfiled__' ? '__unfiled__' : sanitizeMediaFolder(rawFolder);
    const search = (url.searchParams.get('q') || '').trim();
    const where = ['1=1'];
    const params = [];
    if (user.role === 'author') {
      where.push('m.uploaded_by = ?');
      params.push(user.id);
    }
    if (typeFilter) {
      where.push('m.media_category = ?');
      params.push(typeFilter);
    }
    if (dateFilter && /^\d{4}-\d{2}$/.test(dateFilter)) {
      where.push("m.created_at LIKE ? ESCAPE '\\'");
      params.push(`${escapeLikePattern(dateFilter)}%`);
    }
    if (folderFilter === '__unfiled__') {
      where.push("COALESCE(m.folder, '') = ''");
    } else if (folderFilter) {
      where.push('m.folder = ?');
      params.push(folderFilter);
    }
    if (search) {
      const pat = `%${escapeLikePattern(search)}%`;
      where.push("(m.file_name LIKE ? ESCAPE '\\' OR m.title LIKE ? ESCAPE '\\' OR m.alt_text LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }
    const [items, folderRows] = await Promise.all([
      ctx.db.all(
        `SELECT m.*, u.display_name AS author_name
         FROM media m
         LEFT JOIN users u ON u.id = m.uploaded_by
         WHERE ${where.join(' AND ')}
         ORDER BY m.id DESC LIMIT 120`,
        params
      ),
      (user.role === 'author'
        ? ctx.db.all("SELECT DISTINCT folder FROM media WHERE folder != '' AND uploaded_by = ? ORDER BY folder ASC", [user.id])
        : ctx.db.all("SELECT DISTINCT folder FROM media WHERE folder != '' ORDER BY folder ASC")
      ).catch(() => []),
    ]);
    const folders = (folderRows || []).map((r) => r.folder).filter(Boolean);
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_media'),
        activeNav: 'media',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderMediaLibraryView({ items, viewMode, typeFilter, dateFilter, search, folderFilter, folders, siteConfig }),
      })
    );
  }

  if (path === '/admin/menus') {
    const validLocs = ['primary', 'footer', 'social'];
    const location = validLocs.includes(url.searchParams.get('location')) ? url.searchParams.get('location') : 'primary';
    const activeMenuLangs = Array.isArray(siteConfig.languages)
      ? siteConfig.languages.filter((l) => LANGS.includes(l))
      : [];
    const allowedMenuLangs = activeMenuLangs.length ? activeMenuLangs : [primaryLang];
    const reqMenuLang = url.searchParams.get('lang');
    const menuLang = allowedMenuLangs.includes(reqMenuLang) ? reqMenuLang : allowedMenuLangs[0];
    const [menuRow, pages, posts, categories] = await Promise.all([
      ctx.db.first('SELECT items_json FROM menus WHERE location = ? AND lang = ?', [location, menuLang]),
      ctx.db.all(
        `SELECT c.id, c.template, ct.slug, ct.title FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         WHERE c.post_type = 'page' AND c.status = 'published' ORDER BY c.menu_order ASC, c.id ASC LIMIT 50`,
        [menuLang]
      ),
      ctx.db.all(
        `SELECT c.id, ct.slug, ct.title,
                (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug
         FROM content c
         JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
         WHERE c.post_type = 'post' AND c.status = 'published' ORDER BY c.updated_at DESC, c.id DESC LIMIT 60`,
        [menuLang, menuLang]
      ),
      listTerms(ctx, 'category', menuLang),
    ]);
    let items = [];
    try { items = JSON.parse(menuRow?.items_json || '[]'); } catch { items = []; }
    if (!Array.isArray(items)) items = [];
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_menus'),
        activeNav: 'menus',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderMenusView({ location, menuLang, items, pages, posts, categories, siteConfig }),
      })
    );
  }

  if (path === '/admin/widgets') {
    const rows = await ctx.db.all('SELECT * FROM widget_areas ORDER BY id ASC LIMIT 50');
    const areas = rows.map((a) => {
      let widgets = [];
      try { widgets = JSON.parse(a.widgets_json || '[]'); } catch { widgets = []; }
      return { ...a, widgets: Array.isArray(widgets) ? widgets : [] };
    });
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_widgets'),
        activeNav: 'widgets',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderWidgetsView({ areas, siteConfig }),
      })
    );
  }

  if (path === '/admin/bylines') {
    const q = String(url.searchParams.get('q') || '').trim();
    const typeFilter = ['linked', 'guest', 'unlinked'].includes(url.searchParams.get('type'))
      ? url.searchParams.get('type')
      : '';
    const where = ['1=1'];
    const params = [];
    if (q) {
      const pat = `%${escapeLikePattern(q)}%`;
      where.push("(b.name LIKE ? ESCAPE '\\' OR b.slug LIKE ? ESCAPE '\\' OR b.bio LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }
    if (typeFilter) {
      where.push('b.byline_type = ?');
      params.push(typeFilter);
    }
    const [bylines, usersList] = await Promise.all([
      ctx.db.all(
        `SELECT b.*, u.display_name AS linked_user_name
         FROM bylines b LEFT JOIN users u ON u.id = b.user_id
         WHERE ${where.join(' AND ')} ORDER BY b.id DESC LIMIT 200`,
        params
      ),
      ctx.db.all('SELECT id, username, display_name FROM users ORDER BY id ASC LIMIT 200'),
    ]);
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_bylines'),
        activeNav: 'bylines',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderBylinesView({ bylines, users: usersList, q, typeFilter, siteConfig }),
      })
    );
  }

  if (path === '/admin/comments') {
    const statusFilter = ['pending', 'approved', 'spam', 'trash'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status')
      : 'all';
    const q = String(url.searchParams.get('q') || '').trim();
    const where = ['1=1'];
    const params = [primaryLang];
    if (statusFilter !== 'all') {
      where.push('cm.status = ?');
      params.push(statusFilter);
    }
    if (q) {
      const pat = `%${escapeLikePattern(q)}%`;
      where.push("(cm.author_name LIKE ? ESCAPE '\\' OR cm.author_email LIKE ? ESCAPE '\\' OR cm.body LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }
    const [comments, countRows] = await Promise.all([
      ctx.db.all(
        `SELECT cm.*,
                COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = cm.content_id LIMIT 1), '') AS content_title,
                c.post_type
         FROM comments cm
         JOIN content c ON c.id = cm.content_id
         LEFT JOIN content_translations ct ON ct.content_id = cm.content_id AND ct.lang = ?
         LEFT JOIN content_translations ct_en ON ct_en.content_id = cm.content_id AND ct_en.lang = 'en'
         WHERE ${where.join(' AND ')}
         ORDER BY cm.id DESC LIMIT 200`,
        params
      ),
      ctx.db.all('SELECT status, COUNT(*) AS n FROM comments GROUP BY status'),
    ]);
    const counts = { all: 0, pending: 0, approved: 0, spam: 0, trash: 0 };
    for (const r of countRows) {
      if (Object.hasOwn(counts, r.status)) counts[r.status] = Number(r.n || 0);
      counts.all += Number(r.n || 0);
    }
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_comments'),
        activeNav: 'comments',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderCommentsView({ comments, counts, statusFilter, q, siteConfig }),
      })
    );
  }

  if (path === '/admin/leads') {
    const statusFilter = ['new', 'read', 'archived'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status')
      : 'all';
    const rawForm = String(url.searchParams.get('form') || '').trim().toLowerCase();
    const formFilter = /^[a-z0-9_-]{1,64}$/.test(rawForm) ? rawForm : '';
    const where = [];
    const params = [];
    if (statusFilter !== 'all') {
      where.push('status = ?');
      params.push(statusFilter);
    }
    if (formFilter) {
      where.push('form_name = ?');
      params.push(formFilter);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [leads, countRows, forms, emailEnabled] = await Promise.all([
      ctx.db.all(
        `SELECT id, form_name, name, email, subject, message, page_url, lang, status, payload_json, created_at
         FROM leads ${whereSql} ORDER BY id DESC LIMIT 200`,
        params
      ),
      formFilter
        ? ctx.db.all('SELECT status, COUNT(*) AS n FROM leads WHERE form_name = ? GROUP BY status', [formFilter])
        : ctx.db.all('SELECT status, COUNT(*) AS n FROM leads GROUP BY status'),
      listForms(ctx).catch(() => []),
      getEmailConfig(ctx).then((c) => isEmailEnabled(c)).catch(() => false),
    ]);
    const counts = { all: 0, new: 0, read: 0, archived: 0 };
    for (const r of countRows) {
      if (Object.hasOwn(counts, r.status)) counts[r.status] = Number(r.n || 0);
      counts.all += Number(r.n || 0);
    }
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_leads'),
        activeNav: 'leads',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderLeadsView({ leads, counts, statusFilter, forms, formFilter, emailEnabled, siteConfig }),
      })
    );
  }

  if (path === '/admin/users') {
    const q = String(url.searchParams.get('q') || '').trim();
    const roleFilter = ['admin', 'editor', 'author', 'contributor', 'subscriber'].includes(url.searchParams.get('role'))
      ? url.searchParams.get('role')
      : '';
    const where = ['1=1'];
    const params = [];
    if (q) {
      const pat = `%${escapeLikePattern(q)}%`;
      where.push("(u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }
    if (roleFilter) {
      where.push('u.role = ?');
      params.push(roleFilter);
    }
    const users = await ctx.db.all(
      `SELECT u.id, u.username, u.email, u.role, u.display_name, u.color_scheme, u.is_active, u.last_login, u.created_at,
              u.bio, u.website, u.location,
              (SELECT COUNT(*) FROM api_tokens t WHERE t.user_id = u.id) AS token_count
       FROM users u WHERE ${where.join(' AND ')} ORDER BY u.id ASC LIMIT 300`,
      params
    );
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_users'),
        activeNav: 'users',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderUsersView({ users, currentUserId: user.id, q, roleFilter, siteConfig }),
      })
    );
  }

  if (path === '/admin/profile') {
    const [tokens, secData] = await Promise.all([
      ctx.db.all('SELECT id, name, token_prefix, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC', [user.id]),
      loadProfileSecurityData(ctx, user.id),
    ]);
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_profile'),
        activeNav: 'profile',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderProfileView({ user, tokens, newToken: '', siteConfig, ...secData }),
      }),
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  if (path === '/admin/health') {
    const tab = url.searchParams.get('tab') === 'info' ? 'info' : 'status';
    const isCustomLogin = (siteConfig.admin_login_path || '/admin/login') !== '/admin/login';
    const [secData, aiCfg, ftsProbe] = await Promise.all([
      loadProfileSecurityData(ctx, user.id),
      getAiConfig(ctx).catch(() => ({ active_provider: siteConfig.translation_provider || 'workers-ai' })),
      ctx.db.first("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'content_fts'").catch(() => null),
    ]);
    const dbHealthy = Boolean(ftsProbe && Number(ftsProbe.n || 0) >= 1);
    const hasStrongAuth = secData.passkeys.length > 0 || secData.totpStatus.enabled;
    const checks = [
      { title: 'Secret Admin Login URL', detail: isCustomLogin ? `Custom login active: ${siteConfig.admin_login_path}` : 'Still using default /admin/login. Change it in Settings -> SEO & Security.', ok: isCustomLogin, category: 'Security' },
      { title: 'Account MFA (Passkeys & 2FA TOTP)', detail: hasStrongAuth ? `Active: ${secData.passkeys.length} Passkey(s), 2FA TOTP ${secData.totpStatus.enabled ? 'Enabled' : 'Off'}.` : 'No Passkey or 2FA TOTP enrolled on your account yet. Configure them in Profile -> Account Security.', ok: hasStrongAuth, category: 'Security' },
      { title: 'Search Engine Visibility', detail: seoGlobal.allow_indexing ? 'Site is indexable with per-language sitemaps.' : 'Site is currently hidden (noindex, nofollow).', ok: Boolean(seoGlobal.allow_indexing), category: 'SEO' },
      {
        title: 'Database & FTS5 Full-Text Search',
        detail: dbHealthy ? 'SQLite/D1 connected and FTS5 triggers active.' : 'Database or FTS5 full-text index check failed.',
        ok: dbHealthy,
        category: 'Performance',
      },
      { title: 'Strict Whitelist HTML Sanitizer', detail: 'Zero-dependency tag & attribute whitelist active against XSS.', ok: true, category: 'Security' },
    ];
    const info = {
      CMS: 'Vyplo (Zero-Dependency ES Modules)',
      Platform: ctx.platform,
      Site_URL: ctx.siteUrl,
      Languages: (siteConfig.languages || []).join(', '),
      Translation_Provider: aiCfg?.active_provider || siteConfig.translation_provider || 'workers-ai',
    };
    return htmlResp(renderAdminShell({ title: t(admLang, 'title_health'), activeNav: 'health', user, siteConfig, seoGlobal, demoMode, bodyHtml: renderSiteHealthView({ tab, checks, info, siteConfig }) }));
  }

  if (path === '/admin/connectors') {
    const tab = url.searchParams.get('tab') || 'llms';
    const [aiConfig, webhooks, emailRaw, plugoSpeedRaw, recentPosts] = await Promise.all([
      getAiConfig(ctx),
      getSetting(ctx, 'webhooks'),
      getEmailConfig(ctx),
      getPlugoSpeedConfig(ctx),
      ctx.db.all(
        `SELECT ct.lang, ct.slug, ct.title
         FROM content_translations ct
         JOIN content c ON c.id = ct.content_id
         WHERE c.status = 'published' AND c.post_type = 'post'
         ORDER BY c.id DESC LIMIT 10`
      ),
    ]);
    const aiSafe = {
      active_provider: aiConfig.active_provider,
      gemini_key: Boolean(aiConfig.gemini_key),
      gemini_model: aiConfig.gemini_model,
      openai_key: Boolean(aiConfig.openai_key),
      openai_model: aiConfig.openai_model,
      anthropic_key: Boolean(aiConfig.anthropic_key),
      anthropic_model: aiConfig.anthropic_model,
      groq_key: Boolean(aiConfig.groq_key),
      groq_model: aiConfig.groq_model,
      openrouter_key: Boolean(aiConfig.openrouter_key),
      openrouter_model: aiConfig.openrouter_model,
      deepseek_key: Boolean(aiConfig.deepseek_key),
      deepseek_model: aiConfig.deepseek_model,
      qwen_key: Boolean(aiConfig.qwen_key),
      qwen_model: aiConfig.qwen_model,
      kimi_key: Boolean(aiConfig.kimi_key),
      kimi_model: aiConfig.kimi_model,
      glm_key: Boolean(aiConfig.glm_key),
      glm_model: aiConfig.glm_model,
      ollama_url: aiConfig.ollama_url,
      ollama_model: aiConfig.ollama_model,
      custom_url: aiConfig.custom_url,
      custom_key: Boolean(aiConfig.custom_key),
      custom_model: aiConfig.custom_model,
    };
    const emailSafe = {
      provider: emailRaw.provider || 'none',
      from_email: emailRaw.from_email || '',
      from_name: emailRaw.from_name || 'Vyplo',
      webhook_url: emailRaw.webhook_url || '',
      has_api_key: Boolean(emailRaw.api_key),
      enabled: isEmailEnabled(emailRaw),
    };
    const plugoSpeedSafe = getPlugoSpeedSafeView(plugoSpeedRaw);
    const navMap = { llms: 'connectors', email: 'connectors', plugospeed: 'plugospeed', webhooks: 'webhooks', snippets: 'snippets', export: 'export' };
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_connectors'),
        activeNav: navMap[tab] || 'connectors',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderConnectorsView({ tab, aiConfig: aiSafe, emailConfig: emailSafe, plugoSpeed: plugoSpeedSafe, webhooks: webhooks || [], recentPosts: recentPosts || [], siteUrl: ctx.siteUrl, siteConfig }),
      })
    );
  }

  if (path === '/admin/content-types') {
    const types = await ctx.db.all(
      `SELECT ct.*, (SELECT COUNT(*) FROM collection_items ci WHERE ci.type_id = ct.id AND ci.status != 'trash') AS item_count
       FROM content_types ct ORDER BY ct.id DESC LIMIT 100`
    );
    const enriched = types.map((ct) => ({
      ...ct,
      fields: parseFieldsJson(ct.fields_json),
    }));
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_content_types'),
        activeNav: 'content-types',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderContentTypesView({ types: enriched, presets: COLLECTION_PRESETS, siteConfig }),
      })
    );
  }

  const colPageMatch = path.match(/^\/admin\/collections\/([a-z0-9-]+)$/);
  if (colPageMatch) {
    const typeSlug = colPageMatch[1];
    const ct = await ctx.db.first('SELECT * FROM content_types WHERE slug = ?', [typeSlug]);
    if (!ct) return htmlResp('<h1>404 Collection Not Found</h1><p><a href="/admin/content-types">Back to Content Types</a></p>', 404);
    const statusFilter = ['published', 'draft', 'trash'].includes(url.searchParams.get('status'))
      ? url.searchParams.get('status')
      : '';
    const q = String(url.searchParams.get('q') || '').trim();
    const where = ['ci.type_id = ?'];
    const params = [ct.id];
    if (user.role === 'author') {
      where.push('ci.author_id = ?');
      params.push(user.id);
    }
    if (statusFilter) {
      where.push('ci.status = ?');
      params.push(statusFilter);
    } else {
      where.push("ci.status != 'trash'");
    }
    if (q) {
      const pat = `%${escapeLikePattern(q)}%`;
      where.push("(ci.title LIKE ? ESCAPE '\\' OR ci.slug LIKE ? ESCAPE '\\')");
      params.push(pat, pat);
    }
    const items = await ctx.db.all(
      `SELECT ci.*, COALESCE(u.display_name, u.username, 'Admin') AS author_name
       FROM collection_items ci LEFT JOIN users u ON u.id = ci.author_id
       WHERE ${where.join(' AND ')} ORDER BY ci.id DESC LIMIT 200`,
      params
    );
    const parsedItems = items.map((it) => ({ ...it, data: parseItemDataJson(it.data_json) }));
    const fields = parseFieldsJson(ct.fields_json);
    return htmlResp(
      renderAdminShell({
        title: ct.name,
        activeNav: 'content-types',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderCollectionItemsView({
          contentType: { ...ct, fields },
          items: parsedItems,
          statusFilter,
          q,
          primaryLang,
          siteConfig,
        }),
      })
    );
  }

  if (path === '/admin/audit-log') {
    const actionFilter = String(url.searchParams.get('action') || 'all');
    const search = String(url.searchParams.get('q') || '').trim();
    const rawPage = Number(url.searchParams.get('page') || 1);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? Math.min(100, rawPage) : 1;
    const offset = (page - 1) * 100;
    const { rows, total, actions } = await listAuditLogs(ctx, { action: actionFilter, search, limit: 100, offset });
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'audit_log_title'),
        activeNav: 'audit-log',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderAuditLogView({ rows, total, actions, actionFilter, search, siteConfig }),
      })
    );
  }

  if (path === '/admin/analytics') {
    const rawDays = Number(url.searchParams.get('days') || 30);
    const days = [7, 30, 90].includes(rawDays) ? rawDays : 30;
    const [summary, commentCountsRows, topDiscussedPosts, googleStatus] = await Promise.all([
      getAnalyticsSummary(ctx, days),
      ctx.db.all('SELECT status, COUNT(*) AS n FROM comments GROUP BY status').catch(() => []),
      ctx.db
        .all(
          `SELECT c.id, c.post_type, c.template,
                  COALESCE(ct.title, ct_en.title, (SELECT ct2.title FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS title,
                  COALESCE(ct.slug, ct_en.slug, (SELECT ct2.slug FROM content_translations ct2 WHERE ct2.content_id = c.id LIMIT 1), '') AS slug,
                  COALESCE(ct.lang, ct_en.lang, ?) AS lang,
                  (SELECT tt.slug FROM content_terms ctr JOIN terms t ON t.id = ctr.term_id JOIN term_translations tt ON tt.term_id = t.id WHERE ctr.content_id = c.id AND t.taxonomy = 'category' ORDER BY CASE WHEN tt.lang = ? THEN 0 ELSE 1 END, t.id ASC LIMIT 1) AS primary_category_slug,
                  COUNT(cm.id) AS comment_count
           FROM comments cm
           JOIN content c ON c.id = cm.content_id
           LEFT JOIN content_translations ct ON ct.content_id = c.id AND ct.lang = ?
           LEFT JOIN content_translations ct_en ON ct_en.content_id = c.id AND ct_en.lang = 'en'
           WHERE cm.status = 'approved'
           GROUP BY c.id
           ORDER BY comment_count DESC, c.id DESC
           LIMIT 5`,
          [primaryLang, primaryLang, primaryLang]
        )
        .catch(() => []),
      getGoogleApiPublicStatus(ctx),
    ]);
    const googleReport = googleStatus.configured ? await getCachedGoogleReport(ctx) : null;
    const commentStats = { total: 0, approved: 0, pending: 0, spam: 0, topPosts: topDiscussedPosts || [] };
    for (const r of commentCountsRows || []) {
      const n = Number(r.n || 0);
      commentStats.total += n;
      if (r.status === 'approved') commentStats.approved = n;
      else if (r.status === 'pending') commentStats.pending = n;
      else if (r.status === 'spam') commentStats.spam = n;
    }
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'analytics_internal_title'),
        activeNav: 'analytics',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderAnalyticsView({
          summary,
          days,
          enabled: Boolean(siteConfig?.enable_internal_analytics),
          commentStats,
          siteConfig,
          googleStatus,
          googleReport,
        }),
      })
    );
  }

  if (path === '/admin/import') {
    const rawTab = url.searchParams.get('tab') || 'wxr';
    const tab = ['wxr', 'ghost', 'sanity', 'markdown', 'universal', 'verify', 'backup'].includes(rawTab) ? rawTab : 'wxr';
    const importedFlag = url.searchParams.get('imported') === '1';
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_import'),
        activeNav: 'import',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderImportTransferView({ tab, importedFlag, primaryLang, siteConfig }),
      })
    );
  }

  if (path === '/admin/settings') {
    const tab = url.searchParams.get('tab') || 'hub';
    const redirects = await ctx.db.all('SELECT * FROM redirects ORDER BY id DESC LIMIT 50');
    const googleStatus = tab === 'analytics' ? await getGoogleApiPublicStatus(ctx) : null;
    return htmlResp(
      renderAdminShell({
        title: t(admLang, 'title_settings'),
        activeNav: 'settings',
        user,
        siteConfig,
        seoGlobal,
        demoMode,
        bodyHtml: renderSettingsView({ tab, siteConfig: rawSiteConfig, seoGlobal, redirects, googleStatus }),
      })
    );
  }

  return redirect('/admin');
}
