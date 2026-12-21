/**
 * Vyplo Core SSR Renderer
 */

import { applySecurityHeaders, encodeMediaUrlPath, escapeHtml, escapeJsonLdScript, sanitizeHtml } from './security.js';
import { buildPublicPath } from './site-config.js';
import { renderDefaultStyles } from '../themes/default/styles.js';
import { buildRobotsMetaString, VALID_TITLE_SEPARATORS, VALID_TWITTER_CARDS } from './seo-pro.js';
import { renderDemoBannerHtml } from './demo-mode.js';
import { getPublicFormSpec, renderPublicFormHtml } from './forms.js';

const SUPPORTED_LANGS = ['en', 'ar', 'fr', 'es', 'pt', 'zh', 'ja', 'de'];
const RENDERER_I18N = {
  en: {
    nav_home: 'Home',
    nav_admin: 'Admin',
    languages_aria: 'Languages',
    search_placeholder: 'Search...',
    search_go: 'Go',
    display_prefs: 'Display preferences',
    decrease_text: 'Decrease text size',
    increase_text: 'Increase text size',
    toggle_dark_mode: 'Toggle dark mode',
    preview_mode: 'Preview Mode',
    back_to_editor: 'Back to Editor',
    back_to_forms: 'Back to Forms',
    dashboard: 'Dashboard',
    status_draft: 'Draft',
    status_published: 'Published',
    status_pending_review: 'Pending Review',
    status_scheduled: 'Scheduled',
    powered_by_prefix: 'Powered by',
    powered_by_tagline: 'Zero-Dependency Edge & AI-Native CMS',
  },
  fr: {
    nav_home: 'Accueil',
    nav_admin: 'Admin',
    languages_aria: 'Langues',
    search_placeholder: 'Rechercher...',
    search_go: 'OK',
    display_prefs: 'Préférences d’affichage',
    decrease_text: 'Réduire la taille du texte',
    increase_text: 'Augmenter la taille du texte',
    toggle_dark_mode: 'Basculer le mode sombre',
    preview_mode: 'Mode Aperçu',
    back_to_editor: 'Retour à l’éditeur',
    back_to_forms: 'Retour aux formulaires',
    dashboard: 'Tableau de bord',
    status_draft: 'Brouillon',
    status_published: 'Publié',
    status_pending_review: 'En relecture',
    status_scheduled: 'Planifié',
    powered_by_prefix: 'Propulsé par',
    powered_by_tagline: 'CMS Edge & AI-Native sans dépendance',
  },
  ar: {
    nav_home: 'الرئيسية',
    nav_admin: 'لوحة التحكم',
    languages_aria: 'اللغات',
    search_placeholder: 'بحث...',
    search_go: 'بحث',
    display_prefs: 'تفضيلات العرض',
    decrease_text: 'تصغير حجم النص',
    increase_text: 'تكبير حجم النص',
    toggle_dark_mode: 'تبديل الوضع الداكن',
    preview_mode: 'وضع المعاينة',
    back_to_editor: 'العودة إلى المحرر',
    back_to_forms: 'العودة إلى النماذج',
    dashboard: 'لوحة التحكم',
    status_draft: 'مسودة',
    status_published: 'منشور',
    status_pending_review: 'قيد المراجعة',
    status_scheduled: 'مجدول',
    powered_by_prefix: 'يعمل بواسطة',
    powered_by_tagline: 'نظام CMS للحافة والذكاء الاصطناعي بلا تبعيات',
  },
  es: {
    nav_home: 'Inicio',
    nav_admin: 'Admin',
    languages_aria: 'Idiomas',
    search_placeholder: 'Buscar...',
    search_go: 'Ir',
    display_prefs: 'Preferencias de visualización',
    decrease_text: 'Reducir tamaño del texto',
    increase_text: 'Aumentar tamaño del texto',
    toggle_dark_mode: 'Alternar modo oscuro',
    preview_mode: 'Modo de vista previa',
    back_to_editor: 'Volver al editor',
    back_to_forms: 'Volver a los formularios',
    dashboard: 'Panel',
    status_draft: 'Borrador',
    status_published: 'Publicado',
    status_pending_review: 'En revisión',
    status_scheduled: 'Programado',
    powered_by_prefix: 'Impulsado por',
    powered_by_tagline: 'CMS Edge e IA-Nativo sin dependencias',
  },
  pt: {
    nav_home: 'Início',
    nav_admin: 'Admin',
    languages_aria: 'Idiomas',
    search_placeholder: 'Pesquisar...',
    search_go: 'Ir',
    display_prefs: 'Preferências de exibição',
    decrease_text: 'Diminuir tamanho do texto',
    increase_text: 'Aumentar tamanho do texto',
    toggle_dark_mode: 'Alternar modo escuro',
    preview_mode: 'Modo de prévia',
    back_to_editor: 'Voltar ao editor',
    back_to_forms: 'Voltar aos formulários',
    dashboard: 'Painel',
    status_draft: 'Rascunho',
    status_published: 'Publicado',
    status_pending_review: 'Em revisão',
    status_scheduled: 'Agendado',
    powered_by_prefix: 'Desenvolvido com',
    powered_by_tagline: 'CMS Edge e IA-Nativo sem dependências',
  },
  zh: {
    nav_home: '首页',
    nav_admin: '管理',
    languages_aria: '语言',
    search_placeholder: '搜索...',
    search_go: '搜索',
    display_prefs: '显示偏好',
    decrease_text: '减小字号',
    increase_text: '增大字号',
    toggle_dark_mode: '切换深色模式',
    preview_mode: '预览模式',
    back_to_editor: '返回编辑器',
    back_to_forms: '返回表单',
    dashboard: '仪表盘',
    status_draft: '草稿',
    status_published: '已发布',
    status_pending_review: '待审核',
    status_scheduled: '已排期',
    powered_by_prefix: '技术支持',
    powered_by_tagline: '零依赖边缘与 AI 原生 CMS',
  },
  ja: {
    nav_home: 'ホーム',
    nav_admin: '管理',
    languages_aria: '言語',
    search_placeholder: '検索...',
    search_go: '検索',
    display_prefs: '表示設定',
    decrease_text: '文字を小さくする',
    increase_text: '文字を大きくする',
    toggle_dark_mode: 'ダークモード切替',
    preview_mode: 'プレビューモード',
    back_to_editor: 'エディターに戻る',
    back_to_forms: 'フォームに戻る',
    dashboard: 'ダッシュボード',
    status_draft: '下書き',
    status_published: '公開済み',
    status_pending_review: 'レビュー待ち',
    status_scheduled: '予約済み',
    powered_by_prefix: '提供:',
    powered_by_tagline: 'ゼロ依存エッジ & AI ネイティブ CMS',
  },
  de: {
    nav_home: 'Startseite',
    nav_admin: 'Admin',
    languages_aria: 'Sprachen',
    search_placeholder: 'Suchen...',
    search_go: 'Los',
    display_prefs: 'Anzeigeeinstellungen',
    decrease_text: 'Textgröße verringern',
    increase_text: 'Textgröße vergrößern',
    toggle_dark_mode: 'Dunkelmodus umschalten',
    preview_mode: 'Vorschaumodus',
    back_to_editor: 'Zurück zum Editor',
    back_to_forms: 'Zurück zu den Formularen',
    dashboard: 'Dashboard',
    status_draft: 'Entwurf',
    status_published: 'Veröffentlicht',
    status_pending_review: 'Zur Prüfung',
    status_scheduled: 'Geplant',
    powered_by_prefix: 'Betrieben mit',
    powered_by_tagline: 'Zero-Dependency Edge- & AI-Native CMS',
  },
};

function ri(lang, key) {
  const code = String(lang || 'en').trim().toLowerCase().slice(0, 2);
  const dict = Object.prototype.hasOwnProperty.call(RENDERER_I18N, code) ? RENDERER_I18N[code] : RENDERER_I18N.en;
  return dict[key] || RENDERER_I18N.en[key] || key;
}

function resolvePreviewStatusLabel(previewLang, rawStatus) {
  const raw = String(rawStatus || '').trim();
  if (previewLang === 'en') return raw || ri('en', 'status_draft');
  const norm = raw.toLowerCase().replace(/[\s-]+/g, '_');
  const mapKey = norm ? `status_${norm}` : 'status_draft';
  if (Object.prototype.hasOwnProperty.call(RENDERER_I18N.en, mapKey)) {
    return ri(previewLang, mapKey);
  }
  return raw || ri(previewLang, 'status_draft');
}

const MAX_EMBEDDED_FORMS = 5;
const FORM_REF_VALID_RE = /^(?:\d+|[a-z][a-z0-9_-]{0,63})$/;
const DIV_FORM_EMBED_RE =
  /<div\b[^<>]{0,400}\bdata-vyplo-form\s*=\s*(?:"([a-zA-Z0-9_-]{1,64})"|'([a-zA-Z0-9_-]{1,64})')[^<>]{0,400}>\s*<\/div>/gi;
const SHORTCODE_IN_TEXT_RE =
  /\[vyplo-form\s+(?:slug|id)\s*=\s*(?:"([a-zA-Z0-9_-]{1,64})"|'([a-zA-Z0-9_-]{1,64})'|&quot;([a-zA-Z0-9_-]{1,64})&quot;|&#39;([a-zA-Z0-9_-]{1,64})&#39;)\s*\/?\]/gi;

/**
 * Converts `<div data-vyplo-form="slug"></div>` placeholders into shortcode markers
 * before `sanitizeHtml()` strips unknown `data-*` attributes.
 */
export function preserveFormEmbedsForSanitize(rawHtml = '') {
  const html = String(rawHtml || '');
  if (!html || !html.includes('data-vyplo-form')) return html;
  return html.replace(DIV_FORM_EMBED_RE, (full, s1, s2) => {
    const ref = String(s1 || s2 || '').trim().toLowerCase();
    if (!FORM_REF_VALID_RE.test(ref)) return full;
    return /^\d+$/.test(ref) ? `[vyplo-form id="${ref}"]` : `[vyplo-form slug="${ref}"]`;
  });
}

function findHtmlTagEndLinear(src, lt) {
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
  const simple = src.indexOf('>', lt + 1);
  return simple !== -1 && simple < limit ? simple : -1;
}

function collectSafeFormMatchesLinear(raw) {
  const matches = [];
  const len = raw.length;
  const lower = raw.toLowerCase();
  let pos = 0;
  let lastOpenP = null;

  while (pos < len && matches.length < MAX_EMBEDDED_FORMS) {
    if (raw[pos] === '<') {
      if (lower.startsWith('<!--', pos)) {
        const endCom = raw.indexOf('-->', pos + 4);
        pos = endCom === -1 ? len : endCom + 3;
        lastOpenP = null;
        continue;
      }
      const gt = findHtmlTagEndLinear(raw, pos);
      if (gt === -1) {
        pos += 1;
        lastOpenP = null;
        continue;
      }
      const rawInside = raw.slice(pos + 1, gt).trim();
      const isClose = rawInside.startsWith('/');
      const namePart = isClose ? rawInside.slice(1).trimStart() : rawInside;
      let nameEnd = 0;
      while (nameEnd < namePart.length) {
        const c = namePart.charCodeAt(nameEnd);
        if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57))) break;
        nameEnd++;
      }
      const tag = nameEnd ? namePart.slice(0, nameEnd).toLowerCase() : '';
      const attrs = namePart.slice(nameEnd);

      if (!isClose && (tag === 'script' || tag === 'style' || tag === 'textarea') && !rawInside.endsWith('/')) {
        const closeIdx = lower.indexOf(`</${tag}`, gt + 1);
        if (closeIdx === -1) break;
        const closeGt = raw.indexOf('>', closeIdx + tag.length + 2);
        pos = closeGt === -1 ? len : closeGt + 1;
        lastOpenP = null;
        continue;
      }

      if (!isClose && tag === 'div' && !rawInside.endsWith('/')) {
        const attrMatch = attrs.match(/\bdata-vyplo-form\s*=\s*(?:"([a-zA-Z0-9_-]{1,64})"|'([a-zA-Z0-9_-]{1,64})')/i);
        if (attrMatch) {
          const ref = String(attrMatch[1] || attrMatch[2] || '').trim().toLowerCase();
          if (FORM_REF_VALID_RE.test(ref)) {
            let afterOpen = gt + 1;
            while (afterOpen < len && /\s/.test(raw[afterOpen])) afterOpen++;
            if (lower.startsWith('</div>', afterOpen)) {
              matches.push({ start: pos, end: afterOpen + 6, ref });
              pos = afterOpen + 6;
              lastOpenP = null;
              continue;
            }
          }
        }
      }

      if (!isClose && tag === 'p' && !rawInside.endsWith('/')) {
        lastOpenP = { start: pos, end: gt + 1 };
      } else {
        lastOpenP = null;
      }
      pos = gt + 1;
      continue;
    }

    const nextLt = raw.indexOf('<', pos);
    const textEnd = nextLt === -1 ? len : nextLt;
    const textSlice = raw.slice(pos, textEnd);
    let canUseOpenP = Boolean(lastOpenP && lastOpenP.end === pos);

    if (textSlice.includes('vyplo-form')) {
      SHORTCODE_IN_TEXT_RE.lastIndex = 0;
      let m;
      while ((m = SHORTCODE_IN_TEXT_RE.exec(textSlice)) !== null && matches.length < MAX_EMBEDDED_FORMS) {
        const rawRef = m[1] || m[2] || m[3] || m[4] || '';
        const ref = String(rawRef).trim().toLowerCase();
        if (!FORM_REF_VALID_RE.test(ref)) continue;

        let matchStart = pos + m.index;
        let matchEnd = matchStart + m[0].length;
        const onlyWsBefore = !textSlice.slice(0, m.index).trim();
        const onlyWsAfter = !textSlice.slice(m.index + m[0].length).trim();

        if (canUseOpenP && onlyWsBefore && onlyWsAfter && nextLt !== -1 && lower.startsWith('</p>', nextLt)) {
          matchStart = lastOpenP.start;
          matchEnd = nextLt + 4;
          pos = matchEnd;
          matches.push({ start: matchStart, end: matchEnd, ref });
          lastOpenP = null;
          canUseOpenP = false;
          break;
        }
        matches.push({ start: matchStart, end: matchEnd, ref });
      }
    }
    if (pos < textEnd) {
      pos = textEnd;
      lastOpenP = null;
    }
  }
  return matches;
}

/**
 * Expands up to 5 `[vyplo-form slug|id="..."]` shortcodes and `<div data-vyplo-form="..."></div>`
 * placeholders into native SSR form HTML (tag-aware O(n) scanner, zero inline scripts, strict CSP safe).
 */
export async function resolveEmbeddedFormsHtml(ctx, html = '', siteUrl = '') {
  const raw = String(html || '');
  if (!raw || (!raw.includes('vyplo-form') && !raw.includes('data-vyplo-form'))) {
    return { html: raw, hasTurnstile: false, count: 0 };
  }

  const matches = collectSafeFormMatchesLinear(raw);
  if (!matches.length) {
    return { html: raw, hasTurnstile: false, count: 0 };
  }

  const uniqueRefs = [...new Set(matches.map((item) => item.ref))];
  const specMap = new Map();
  await Promise.all(
    uniqueRefs.map(async (ref) => {
      try {
        const spec = await getPublicFormSpec(ctx, ref);
        if (spec) specMap.set(ref, spec);
      } catch {}
    })
  );

  let out = '';
  let cursor = 0;
  let hasTurnstile = false;
  let count = 0;

  for (let idx = 0; idx < matches.length; idx++) {
    const item = matches[idx];
    out += raw.slice(cursor, item.start);
    const spec = specMap.get(item.ref);
    if (spec) {
      if (spec.turnstile_site_key) hasTurnstile = true;
      const renderedForm = renderPublicFormHtml(spec, {
        siteUrl,
        turnstileSiteKey: spec.turnstile_site_key || '',
        compact: true,
        idPrefix: `vp-df-${spec.slug}-${idx + 1}`,
      });
      out += `<div class="vp-form-embed-wrap">${renderedForm}</div>`;
      count += 1;
    }
    cursor = item.end;
  }
  out += raw.slice(cursor);

  return { html: out, hasTurnstile, count };
}

export const expandEmbeddedFormsInHtml = resolveEmbeddedFormsHtml;

function safePublicHref(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (s.startsWith('#') && !/[\u0000-\u0020\u007f<>]/.test(s)) return s;
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) return s;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function safeOgImageUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || s.length > 600 || /[\r\n\u0000-\u0020\u007f"'<>]/.test(s)) return '';
  if (s.startsWith('/')) {
    if (s.startsWith('//') || s.startsWith('/\\')) return '';
    return s;
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function safeHttpsScriptUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || s.length > 300 || /[\r\n\u0000-\u0020\u007f"'<>]/.test(s)) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.username || u.password || u.hash) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function parseRobotsMetaJson(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return { ...raw };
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

export function buildFocalPointStyle(focalX, focalY) {
  const hasX = focalX !== null && focalX !== undefined && focalX !== '';
  const hasY = focalY !== null && focalY !== undefined && focalY !== '';
  if (!hasX && !hasY) return '';
  const fx = hasX ? Number(focalX) : 50;
  const fy = hasY ? Number(focalY) : 50;
  if (!Number.isFinite(fx) || !Number.isFinite(fy) || fx < 0 || fx > 100 || fy < 0 || fy > 100) {
    return '';
  }
  const cx = Math.round(fx * 100) / 100;
  const cy = Math.round(fy * 100) / 100;
  if (cx === 50 && cy === 50) return '';
  return `object-position:${cx}% ${cy}%;`;
}

export function buildFocalPointAttr(focalX, focalY) {
  const css = buildFocalPointStyle(focalX, focalY);
  return css ? ` style="${css}"` : '';
}

export function applyFocalPointsToHtml(html, items = []) {
  const rawHtml = String(html || '');
  if (!rawHtml) return rawHtml;
  const list = Array.isArray(items) ? items : items ? [items] : [];
  if (!list.length) return rawHtml;

  const focalMap = new Map();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const key = item.featured_key || item.storage_key;
    if (!key) continue;
    const fx = item.featured_focal_x ?? item.focal_x;
    const fy = item.featured_focal_y ?? item.focal_y;
    const css = buildFocalPointStyle(fx, fy);
    if (!css) continue;
    focalMap.set(`/media/${encodeMediaUrlPath(key)}`, css);
  }
  if (!focalMap.size) return rawHtml;

  return rawHtml.replace(/<img\b[^>]{1,2000}>/gi, (tag) => {
    const srcMatch = tag.match(/\bsrc\s*=\s*"([^"]{1,500})"/i);
    if (!srcMatch) return tag;
    const focalCss = focalMap.get(srcMatch[1]);
    if (!focalCss) return tag;
    if (/\bobject-position\s*:/i.test(tag)) return tag;
    if (/\bstyle\s*=\s*"/i.test(tag)) {
      return tag.replace(/\bstyle\s*=\s*"([^"]*)"/i, (_, existing) => {
        const trimmed = existing.trim();
        const sep = trimmed && !trimmed.endsWith(';') ? ';' : '';
        return `style="${trimmed}${sep}${focalCss}"`;
      });
    }
    return tag.replace(/(\s*\/?>)$/, ` style="${focalCss}"$1`);
  });
}

function renderPublicWidget(w, { lang, footerMenu = [], recentPosts = [] }) {
  if (!w || typeof w !== 'object') return '';
  const titleHtml = w.title ? `<h4>${escapeHtml(w.title)}</h4>` : '';
  if (w.type === 'content') {
    return `<div class="vp-footer-widget">${titleHtml}<div>${sanitizeHtml(String(w.content || ''))}</div></div>`;
  }
  if (w.type === 'menu') {
    const items = Array.isArray(w._resolvedItems) ? w._resolvedItems : footerMenu;
    if (!items.length) return '';
    return `<div class="vp-footer-widget">${titleHtml}<ul>${items
      .map((it) => {
        const href = safePublicHref(it.url);
        if (!href) return '';
        const target = it.target === '_blank' ? ' target="_blank" rel="noopener noreferrer"' : '';
        return `<li><a href="${escapeHtml(href)}"${target}>${escapeHtml(it.label || href)}</a></li>`;
      })
      .join('')}</ul></div>`;
  }
  if (w.type === 'recent_posts' && recentPosts.length) {
    const lim = Math.min(10, Math.max(1, Number(w.limit || 5)));
    return `<div class="vp-footer-widget">${titleHtml}<ul>${recentPosts
      .slice(0, lim)
      .map((p) => `<li><a href="/${escapeHtml(lang)}/${encodeURIComponent(p.slug)}">${escapeHtml(p.title)}</a></li>`)
      .join('')}</ul></div>`;
  }
  if (w.type === 'search') {
    return `<div class="vp-footer-widget">${titleHtml}<form action="/${escapeHtml(lang)}/search" method="GET" style="display:flex;flex-wrap:wrap;gap:0.4rem;"><input type="search" name="q" placeholder="${escapeHtml(ri(lang, 'search_placeholder'))}" style="flex:1;min-width:0;padding:0.45rem 0.65rem;border:1px solid var(--border);border-radius:8px;"><button type="submit" class="btn-primary" style="padding:0.45rem 0.85rem;">${escapeHtml(ri(lang, 'search_go'))}</button></form></div>`;
  }
  return '';
}

export function buildRobotsDirective(seoGlobal, itemSeo = {}, { seoPro = null, entry = null, forceNoindex = false } = {}) {
  if (!seoGlobal?.allow_indexing) {
    return buildRobotsMetaString({ index: false, nofollow: true, noimageindex: true }, true);
  }
  const globalRobots =
    seoPro && typeof seoPro.global_robots === 'object' && seoPro.global_robots
      ? seoPro.global_robots
      : {};
  const rawEntryRobots =
    entry?.robots_meta_json ??
    entry?.robots_meta ??
    itemSeo?.robots_meta_json ??
    itemSeo?.robots_meta;
  const entryRobots = parseRobotsMetaJson(rawEntryRobots);

  const merged = { ...globalRobots };
  if (itemSeo?.robots_index === 0) {
    merged.robots_index = 0;
    merged.index = false;
  }
  if (itemSeo?.robots_follow === 0) {
    merged.robots_follow = 0;
    merged.nofollow = true;
  }
  if (itemSeo?.robots_noimageindex === 1) {
    merged.robots_noimageindex = 1;
    merged.noimageindex = true;
  }

  for (const key of [
    'index',
    'nofollow',
    'noarchive',
    'noimageindex',
    'nosnippet',
    'max_snippet',
    'max_video_preview',
    'max_image_preview',
    'robots_index',
    'robots_follow',
    'robots_noimageindex',
  ]) {
    if (entryRobots[key] !== undefined && entryRobots[key] !== null && entryRobots[key] !== '') {
      merged[key] = entryRobots[key];
    }
  }
  if (entryRobots.noindex === true) merged.index = false;
  if (entryRobots.index === true && itemSeo?.robots_index !== 0) merged.robots_index = 1;
  if (entryRobots.nofollow === false && itemSeo?.robots_follow !== 0) merged.robots_follow = 1;
  if (entryRobots.noimageindex === false && itemSeo?.robots_noimageindex !== 1) merged.robots_noimageindex = 0;

  return buildRobotsMetaString(merged, Boolean(forceNoindex));
}

export function renderAnalyticsHeadTags(analytics, isPreview = false) {
  if (isPreview || !analytics || typeof analytics !== 'object') return '';
  const tags = [];
  const ga4 = String(analytics.ga4_id || '').trim();
  const hasGa4 = /^G-[A-Z0-9]{6,20}$/.test(ga4);
  const gtm = String(analytics.gtm_id || '').trim();
  const hasGtm = /^GTM-[A-Z0-9]{4,16}$/.test(gtm);
  if (analytics.consent_mode_v2 === true && (hasGa4 || hasGtm)) {
    tags.push(
      `<script data-vyplo-analytics="consent-v2">window.dataLayer=window.dataLayer||[];if(typeof window.gtag!=='function'){function gtag(){dataLayer.push(arguments);}window.gtag=gtag;}window.gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied',functionality_storage:'granted',security_storage:'granted',wait_for_update:500});</script>`
    );
  }
  if (hasGtm) {
    tags.push(
      `<script data-vyplo-analytics="gtm">(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${gtm}');</script>`
    );
  }
  if (hasGa4) {
    tags.push(
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}" data-vyplo-analytics="ga4"></script>` +
      `<script data-vyplo-analytics="ga4-config">window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${ga4}');</script>`
    );
  }
  const plausible = String(analytics.plausible_domain || '').trim();
  if (/^(?!.*\.\.)[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(plausible)) {
    tags.push(`<script defer data-domain="${escapeHtml(plausible)}" src="https://plausible.io/js/script.js" data-vyplo-analytics="plausible"></script>`);
  }
  const gsc = String(analytics.gsc_verification || '').trim();
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(gsc)) {
    tags.push(`<meta name="google-site-verification" content="${escapeHtml(gsc)}" data-vyplo-analytics="gsc">`);
  }
  const metaPx = String(analytics.meta_pixel_id || '').trim();
  if (/^\d{8,24}$/.test(metaPx)) {
    tags.push(
      `<script data-vyplo-analytics="meta-pixel">!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${metaPx}');fbq('track','PageView');</script>`
    );
  }
  const tiktokPx = String(analytics.tiktok_pixel_id || '').trim();
  if (/^[A-Z0-9]{8,30}$/.test(tiktokPx)) {
    tags.push(
      `<script data-vyplo-analytics="tiktok-pixel">!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.instance=function(t){for(var e=ttq._i[t]||[],n=0;n<ttq.methods.length;n++)ttq.setAndDefer(e,ttq.methods[n]);return e};ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{};ttq._i[e]=[];ttq._i[e]._u=i;ttq._t=ttq._t||{};ttq._t[e]=+new Date;ttq._o=ttq._o||{};ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript";o.async=!0;o.src=i+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};ttq.load('${tiktokPx}');ttq.page();}(window,document,'ttq');</script>`
    );
  }
  const snapPx = String(analytics.snapchat_pixel_id || '').trim();
  if (/^[a-fA-F0-9-]{16,40}$/.test(snapPx)) {
    tags.push(
      `<script data-vyplo-analytics="snapchat-pixel">(function(e,t,n){if(e.snaptr)return;var a=e.snaptr=function(){a.handleRequest?a.handleRequest.apply(a,arguments):a.queue.push(arguments)};a.queue=[];var s='script';var r=t.createElement(s);r.async=!0;r.src=n;var u=t.getElementsByTagName(s)[0];u.parentNode.insertBefore(r,u);})(window,document,'https://sc-static.net/scevent.min.js');snaptr('init','${snapPx}');snaptr('track','PAGE_VIEW');</script>`
    );
  }
  return tags.join('\n  ');
}

export function renderHtmlDocument({
  lang = 'en',
  title,
  description = '',
  canonicalUrl,
  alternates = [],
  seoGlobal = {},
  seoPro = null,
  itemSeo = {},
  entry = null,
  entries = null,
  forceNoindex = false,
  seoTitle = '',
  hasExplicitSeoTitle = false,
  ogImage = '',
  ogType = '',
  plugoSpeed = null,
  plugoSpeedDelayUrl = '',
  isDemoMode = false,
  siteConfig = {},
  customizer = {},
  jsonLd = null,
  primaryMenu = [],
  footerMenu = [],
  footerWidgets = [],
  recentPosts = [],
  previewBanner = null,
  includeTurnstile = false,
  isHttps = false,
  bodyHtml = '',
}) {
  const effSeoPro = seoPro || siteConfig?.seo_pro || siteConfig?.seoPro || null;
  const robots = previewBanner
    ? buildRobotsMetaString({ index: false, nofollow: true }, true)
    : buildRobotsDirective(seoGlobal, itemSeo, { seoPro: effSeoPro, entry, forceNoindex });
  const css = renderDefaultStyles(customizer.colors || {});
  const siteName = siteConfig.site_name || 'Vyplo';

  const titleSep = VALID_TITLE_SEPARATORS.includes(effSeoPro?.title_separator)
    ? effSeoPro.title_separator
    : '-';
  const explicitSeoTitle = String(seoTitle || itemSeo?.seo_title || entry?.seo_title || '').trim();
  const isExplicitTitle = Boolean(explicitSeoTitle || hasExplicitSeoTitle);
  const baseTitle = String(title || '').trim();
  const siteNameTrim = String(siteName).trim();
  const alreadyHasSiteSuffix =
    baseTitle &&
    siteNameTrim &&
    (baseTitle === siteNameTrim ||
      baseTitle.endsWith(` ${titleSep} ${siteNameTrim}`) ||
      baseTitle.endsWith(` \u2014 ${siteNameTrim}`));
  const docTitle = isExplicitTitle
    ? explicitSeoTitle || baseTitle || siteNameTrim
    : baseTitle && !alreadyHasSiteSuffix
    ? `${baseTitle} ${titleSep} ${siteNameTrim}`
    : baseTitle || siteNameTrim;

  const entryFeaturedUrl = entry?.featured_key
    ? `/media/${encodeMediaUrlPath(entry.featured_key)}`
    : '';
  const resolvedOgImage =
    safeOgImageUrl(ogImage) ||
    safeOgImageUrl(entry?.featured_image) ||
    entryFeaturedUrl ||
    safeOgImageUrl(effSeoPro?.default_og_image);
  const twitterCardType = VALID_TWITTER_CARDS.includes(effSeoPro?.twitter_card_type)
    ? effSeoPro.twitter_card_type
    : 'summary_large_image';
  const resolvedOgType = ogType || (entry && entry.post_type === 'post' ? 'article' : 'website');

  const isNoindexPage = Boolean(previewBanner || forceNoindex || /\bnoindex\b/i.test(robots));
  const validAlts = Array.isArray(alternates)
    ? alternates.filter((a) => a && SUPPORTED_LANGS.includes(a.lang) && a.url)
    : [];
  const altMap = new Map(validAlts.map((a) => [a.lang, a.url]));
  const explicitXDefault = Array.isArray(alternates)
    ? alternates.find((a) => a && a.lang === 'x-default' && a.url)?.url || ''
    : '';
  const showHreflang = !isNoindexPage && altMap.size >= 2;
  const hreflangTags = showHreflang
    ? SUPPORTED_LANGS.filter((l) => altMap.has(l))
        .map((l) => `<link rel="alternate" hreflang="${escapeHtml(l)}" href="${escapeHtml(altMap.get(l))}">`)
        .join('\n  ')
    : '';
  const xDefaultUrl = showHreflang
    ? explicitXDefault || altMap.get(siteConfig.default_lang) || altMap.get('en') || canonicalUrl
    : '';
  const xDefaultTag = showHreflang && xDefaultUrl
    ? `<link rel="alternate" hreflang="x-default" href="${escapeHtml(xDefaultUrl)}">`
    : '';

  const homeBrandHref = buildPublicPath(siteConfig, lang, '');
  const navAdminLabel = escapeHtml(ri(lang, 'nav_admin'));
  const navHomeLabel = escapeHtml(ri(lang, 'nav_home'));
  const navItemsHtml =
    Array.isArray(primaryMenu) && primaryMenu.length
      ? primaryMenu
          .map((it) => {
            const href = safePublicHref(it.url);
            if (!href) return '';
            const target = it.target === '_blank' ? ' target="_blank" rel="noopener noreferrer"' : '';
            return `<a href="${escapeHtml(href)}"${target}>${escapeHtml(it.label || href)}</a>`;
          })
          .join('') + `<a href="/admin">${navAdminLabel}</a>`
      : `<a href="${escapeHtml(homeBrandHref)}">${navHomeLabel}</a><a href="/admin">${navAdminLabel}</a>`;

  const enabledLangs = Array.isArray(siteConfig.languages) && siteConfig.languages.length ? siteConfig.languages.filter((l) => SUPPORTED_LANGS.includes(l)) : SUPPORTED_LANGS;
  const langSwitcherHtml =
    enabledLangs.length > 1
      ? `<div class="vp-lang-bar" aria-label="${escapeHtml(ri(lang, 'languages_aria'))}">${enabledLangs
          .map((l) => `<a href="/${escapeHtml(l)}/" class="${l === lang ? 'active' : ''}">${escapeHtml(l)}</a>`)
          .join('')}</div>`
      : '';

  const widgetsHtml =
    Array.isArray(footerWidgets) && footerWidgets.length
      ? `<div class="vp-footer-grid">${footerWidgets.map((w) => renderPublicWidget(w, { lang, footerMenu, recentPosts })).join('')}</div>`
      : Array.isArray(footerMenu) && footerMenu.length
      ? `<div class="vp-footer-grid"><div class="vp-footer-widget"><ul>${footerMenu
          .map((it) => {
            const href = safePublicHref(it.url);
            return href ? `<li><a href="${escapeHtml(href)}">${escapeHtml(it.label || href)}</a></li>` : '';
          })
          .join('')}</ul></div></div>`
      : '';

  const customSocial = Array.isArray(siteConfig.social_links_custom) ? siteConfig.social_links_custom : [];
  const socialCfg = siteConfig.social_links && typeof siteConfig.social_links === 'object' ? siteConfig.social_links : {};
  const socialPairs = (customSocial.length
    ? customSocial.map((item) => [String(item?.label || '').trim(), safePublicHref(item?.url)])
    : [
        ['GitHub', socialCfg.github],
        ['X', socialCfg.twitter],
        ['LinkedIn', socialCfg.linkedin],
        ['YouTube', socialCfg.youtube],
        ['Instagram', socialCfg.instagram],
        ['Website', socialCfg.website],
      ].map(([label, u]) => [label, safePublicHref(u)])
  ).filter(([label, u]) => Boolean(label) && Boolean(u));
  const socialHtml = socialPairs.length
    ? `<div class="vp-social-links">${socialPairs
        .map(([label, u]) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
        .join('')}</div>`
    : '';

  const demoBannerHtml =
    isDemoMode || siteConfig?.is_demo_mode || siteConfig?.isDemoMode
      ? renderDemoBannerHtml(lang)
      : '';

  const previewLang = SUPPORTED_LANGS.includes(siteConfig?.admin_lang) ? siteConfig.admin_lang : 'en';
  const previewDir = previewLang === 'ar' ? 'rtl' : 'ltr';
  const previewStatusText = previewBanner ? resolvePreviewStatusLabel(previewLang, previewBanner.statusLabel) : '';
  const previewBarHtml = previewBanner
    ? previewBanner.customText
      ? `<div class="vp-preview-bar" role="status" dir="${previewDir}">
          <span><strong>${escapeHtml(previewBanner.customText)}</strong></span>
          <span style="display:flex;gap:1rem;align-items:center;">
            ${previewBanner.editUrl ? `<a href="${escapeHtml(previewBanner.editUrl)}">${escapeHtml(previewBanner.editLabel || ri(previewLang, 'back_to_forms'))}</a>` : ''}
            <a href="/admin">${escapeHtml(ri(previewLang, 'dashboard'))}</a>
          </span>
        </div>`
      : `<div class="vp-preview-bar" role="status" dir="${previewDir}">
          <span><strong>${escapeHtml(ri(previewLang, 'preview_mode'))}</strong> · ${escapeHtml(previewStatusText)} #${Number(previewBanner.id)} (${escapeHtml(lang.toUpperCase())})</span>
          <span style="display:flex;gap:1rem;align-items:center;">
            <a href="${escapeHtml(previewBanner.editUrl)}" style="display:inline-flex;align-items:center;gap:0.35rem;"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="${previewLang === 'ar' ? 'transform:scaleX(-1);' : ''}" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg><span>${escapeHtml(ri(previewLang, 'back_to_editor'))}</span></a>
            <a href="/admin">${escapeHtml(ri(previewLang, 'dashboard'))}</a>
          </span>
        </div>`
    : '';

  const focalSources = [];
  if (entry && typeof entry === 'object') focalSources.push(entry);
  if (Array.isArray(entries) && entries.length) focalSources.push(...entries);
  const renderedBodyHtml = focalSources.length ? applyFocalPointsToHtml(bodyHtml, focalSources) : bodyHtml;

  const effPlugoSpeed = plugoSpeed || siteConfig?.plugo_speed || siteConfig?.plugoSpeed || null;
  let rawDelayUrl = '';
  if (effPlugoSpeed && typeof effPlugoSpeed === 'object') {
    if (effPlugoSpeed.enabled && effPlugoSpeed.delay_js_enabled && effPlugoSpeed.delay_script_url) {
      rawDelayUrl = effPlugoSpeed.delay_script_url;
    }
  } else {
    rawDelayUrl =
      plugoSpeedDelayUrl || siteConfig?.plugoSpeedDelayUrl || effSeoPro?.plugoSpeedDelayUrl || '';
  }
  const isAdminCanonical =
    typeof canonicalUrl === 'string' && /(?:^|\/)admin(?:\/|$|\?)/i.test(canonicalUrl);
  const safeDelayScriptUrl =
    !previewBanner && !isAdminCanonical ? safeHttpsScriptUrl(rawDelayUrl) : '';
  const plugoSpeedScriptHtml = safeDelayScriptUrl
    ? `\n  <script src="${escapeHtml(safeDelayScriptUrl)}" defer></script>`
    : '';

  const safeSiteLogo = safeOgImageUrl(siteConfig.site_logo || customizer.site_logo || '');
  const safeSiteIcon = safeOgImageUrl(siteConfig.site_icon || customizer.site_icon || '');
  const faviconHref = safeSiteIcon || '/assets/favicon.svg';
  const faviconTypeAttr = faviconHref.toLowerCase().endsWith('.svg') ? ' type="image/svg+xml"' : '';
  const isStockVyploBrand = siteName.trim().toLowerCase() === 'vyplo';
  const brandHtml = safeSiteLogo
    ? `<img src="${escapeHtml(safeSiteLogo)}" alt="${escapeHtml(siteName)}" style="max-height:38px;max-width:200px;width:auto;display:block;object-fit:contain;">`
    : isStockVyploBrand
    ? `<img src="/assets/mascot.svg" alt="${escapeHtml(siteName)}" style="height:30px;width:auto;display:block;"><span>${escapeHtml(siteName)}</span>`
    : `<span>${escapeHtml(siteName)}</span>`;
  const customFooterText = String(siteConfig.footer_text || customizer.footer_text || '').trim();
  const footerCreditHtml = customFooterText
    ? `<div>${escapeHtml(customFooterText)}</div>`
    : !isStockVyploBrand
    ? `<div>&copy; ${new Date().getFullYear()} ${escapeHtml(siteName)}</div>`
    : `<div>${escapeHtml(ri(lang, 'powered_by_prefix'))} <strong>Vyplo</strong> · ${escapeHtml(ri(lang, 'powered_by_tagline'))}</div>`;

  const html = `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon"${faviconTypeAttr} href="${escapeHtml(faviconHref)}">
  <title>${escapeHtml(docTitle)}</title>
  ${description ? `<meta name="description" content="${escapeHtml(description)}">` : ''}
  <meta name="robots" content="${escapeHtml(robots)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  ${hreflangTags}
  ${xDefaultTag}
  <meta property="og:title" content="${escapeHtml(docTitle)}">
  ${description ? `<meta property="og:description" content="${escapeHtml(description)}">` : ''}
  ${canonicalUrl ? `<meta property="og:url" content="${escapeHtml(canonicalUrl)}">` : ''}
  <meta property="og:site_name" content="${escapeHtml(siteName)}">
  <meta property="og:type" content="${escapeHtml(resolvedOgType)}">
  ${resolvedOgImage ? `<meta property="og:image" content="${escapeHtml(resolvedOgImage)}">` : ''}
  <meta name="twitter:card" content="${escapeHtml(twitterCardType)}">
  <meta name="twitter:title" content="${escapeHtml(docTitle)}">
  ${description ? `<meta name="twitter:description" content="${escapeHtml(description)}">` : ''}
  ${resolvedOgImage ? `<meta name="twitter:image" content="${escapeHtml(resolvedOgImage)}">` : ''}
  ${jsonLd ? `<script type="application/ld+json">${escapeJsonLdScript(jsonLd)}</script>` : ''}
  ${renderAnalyticsHeadTags(siteConfig?.analytics, Boolean(previewBanner))}
  ${includeTurnstile ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' : ''}
  <style>${css}</style>
</head>
<body>
  ${demoBannerHtml}
  ${previewBarHtml}
  <header class="site-header">
    <div class="container header-inner">
      <a href="${escapeHtml(homeBrandHref)}" class="brand">
        ${brandHtml}
      </a>
      <nav class="nav-links">
        ${navItemsHtml}
      </nav>
      <div class="vp-header-tools">
        ${langSwitcherHtml}
        <div class="vp-reader-tools" role="group" aria-label="${escapeHtml(ri(lang, 'display_prefs'))}">
          <button type="button" id="pub-zoom-dec" class="vp-tool-btn" title="${escapeHtml(ri(lang, 'decrease_text'))}" aria-label="${escapeHtml(ri(lang, 'decrease_text'))}">A-</button>
          <button type="button" id="pub-zoom-inc" class="vp-tool-btn" title="${escapeHtml(ri(lang, 'increase_text'))}" aria-label="${escapeHtml(ri(lang, 'increase_text'))}">A+</button>
          <button type="button" id="pub-theme-toggle" class="vp-tool-btn" title="${escapeHtml(ri(lang, 'toggle_dark_mode'))}" aria-label="${escapeHtml(ri(lang, 'toggle_dark_mode'))}">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
          </button>
        </div>
      </div>
    </div>
  </header>
  <main>${renderedBodyHtml}</main>
  <footer class="site-footer">
    <div class="container">
      ${widgetsHtml}
      <div class="vp-footer-bottom">
        ${footerCreditHtml}
        ${socialHtml}
      </div>
    </div>
  </footer>
  <script src="/assets/app.js?v=2027" defer></script>
  <script src="/embed.js" defer></script>${plugoSpeedScriptHtml}
</body>
</html>`;

  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
  });
  applySecurityHeaders(headers, { isHtml: true, isHttps: Boolean(isHttps) });
  if (!headers.has('Content-Security-Policy')) {
    headers.set('Content-Security-Policy', "base-uri 'self'; object-src 'none'; frame-ancestors 'self'");
  }
  if (robots.includes('noindex')) headers.set('X-Robots-Tag', robots);
  if (previewBanner) headers.set('Cache-Control', 'private, no-store');
  return new Response(html, { status: 200, headers });
}
