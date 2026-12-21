/**
 * Vyplo Shared SEO & GEO Score Engine (0–100)
 * Pure Vanilla ES Modules — zero runtime dependencies.
 * Strictly O(n) linear-time HTML scanning (ReDoS-proof on Cloudflare Workers & Node.js).
 */

import { resolveEntryPublicUrl } from './site-config.js';

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

// Compact multilingual power/sentiment words (EN, FR, ES, DE, PT, AR)
const POWER_WORDS_LATIN = new Set([
  // English
  'best', 'ultimate', 'complete', 'proven', 'guide', 'secret', 'secrets', 'essential',
  'fast', 'free', 'top', 'powerful', 'easy', 'simple', 'expert', 'review', 'checklist',
  'tips', 'tricks', 'hacks', 'boost', 'instant', 'modern', 'new', 'brilliant', 'amazing',
  'smart', 'definitive', 'practical', 'master', 'effortless', 'critical', 'surprising',
  'honest', 'epic', 'quick', 'fresh', 'classic', 'effective', 'step-by-step', 'blueprint',
  'tested', 'verified', 'actionable', 'premium', 'pro', 'advanced', 'revolutionary',
  // French
  'meilleur', 'meilleure', 'meilleurs', 'ultime', 'complet', 'complete', 'essentiel',
  'rapide', 'gratuit', 'gratuite', 'facile', 'astuces', 'conseils', 'efficace', 'puissant',
  'nouveau', 'nouvelle', 'moderne', 'comparatif', 'avis', 'pratique', 'indispensable',
  'incontournable', 'methode', 'strategie', 'reussi', 'optimise',
  // Spanish
  'mejor', 'mejores', 'definitivo', 'definitiva', 'completo', 'completa', 'guia',
  'secreto', 'secretos', 'esencial', 'rapido', 'rapida', 'gratis', 'facil', 'trucos',
  'consejos', 'poderoso', 'nuevo', 'nueva', 'practico', 'imprescindible', 'experto',
  // German
  'beste', 'besten', 'ultimativ', 'ultimative', 'komplett', 'komplette', 'leitfaden',
  'anleitung', 'geheimnis', 'einfach', 'schnell', 'kostenlos', 'tipps', 'stark', 'neu',
  'neue', 'praktisch', 'experte', 'vergleich', 'test', 'checkliste', 'effektiv',
  // Portuguese
  'melhor', 'melhores', 'segredo', 'segredos', 'dicas', 'truques', 'novo', 'nova',
  'pratico', 'pratica', 'indispensavel', 'especialista', 'eficiente', 'passo',
]);

const POWER_WORDS_ARABIC = [
  'أفضل', 'شامل', 'دليل', 'سريع', 'مجاني', 'سهل', 'أسرار', 'نصائح',
  'احترافي', 'جديد', 'قوي', 'عملي', 'كامل', 'أهم', 'خطوات', 'مراجعة',
  'أقوى', 'أحدث', 'متكامل', 'مبسط', 'فعّال', 'فعال',
];

const NARROW_CHARS = new Set([
  'i', 'l', 'j', 't', 'f', 'r', 'I', '.', ',', ':', ';', '!', '|', "'", '`', '1',
]);
const SPACE_PUNCT_CHARS = new Set([
  ' ', '-', '(', ')', '[', ']', '{', '}', '/', '\\', '"',
]);
const WIDE_CHARS = new Set([
  'm', 'w', 'M', 'W', 'G', 'O', 'Q', 'D', 'H', 'N', 'U', '@', '%', '&', '—',
]);

/**
 * Linear-time stripper for <script>...</script> and <style>...</style> blocks (immune to ReDoS).
 */
function stripTagBlocksLinear(html, tagName) {
  if (!html) return '';
  const openNeedle = `<${tagName}`;
  const closeNeedle = `</${tagName}`;
  if (!html.includes(openNeedle) && !html.includes(`<${tagName.toUpperCase()}`)) {
    // Fast case-insensitive check via small regex before full-string toLowerCase()
    const quickRe = tagName === 'script' ? /<script[\s/>]/i : /<style[\s/>]/i;
    if (!quickRe.test(html)) return html;
  }
  const lower = html.toLowerCase();
  let out = '';
  let pos = 0;
  const len = html.length;

  while (pos < len) {
    const start = lower.indexOf(openNeedle, pos);
    if (start === -1) {
      out += html.slice(pos);
      break;
    }
    const nextCh = lower[start + openNeedle.length] || '';
    if (nextCh && !/[\s/>]/.test(nextCh)) {
      out += html.slice(pos, start + openNeedle.length);
      pos = start + openNeedle.length;
      continue;
    }
    out += html.slice(pos, start) + ' ';
    const closeStart = lower.indexOf(closeNeedle, start + openNeedle.length);
    if (closeStart === -1) break;
    const closeEnd = lower.indexOf('>', closeStart + closeNeedle.length);
    pos = closeEnd === -1 ? len : closeEnd + 1;
  }
  return out;
}

/**
 * Strip HTML tags to plain text in strictly O(n) linear time.
 */
export function extractPlainText(html = '') {
  let s = String(html || '');
  if (!s) return '';
  s = stripTagBlocksLinear(s, 'script');
  s = stripTagBlocksLinear(s, 'style');
  return s
    .replace(/<[^<>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Count words accurately across Latin/Arabic/Cyrillic AND CJK (ZH/JA) scripts.
 */
export function countEditorialWords(text = '', lang = 'en') {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  const cjkMatches = clean.match(CJK_RE) || [];
  const nonCjk = clean.replace(CJK_RE, ' ').trim();
  const spaceWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  if (lang === 'zh' || lang === 'ja' || cjkMatches.length > spaceWords * 2) {
    return spaceWords + Math.ceil(cjkMatches.length / 2);
  }
  return spaceWords + cjkMatches.length;
}

/**
 * Strictly O(n) linear-time extractor for heading (h2-h4) and paragraph (p) inner texts.
 * Resilient to malformed or unclosed tags (never backtracks).
 */
function extractHeadingAndParagraphTextsLinear(html) {
  const raw = String(html || '');
  if (!raw || !/<(?:p|h[2-4])(?:\s|>)/i.test(raw)) {
    return { headingTexts: [], paragraphTexts: [] };
  }
  const cleaned = stripTagBlocksLinear(stripTagBlocksLinear(raw, 'script'), 'style');
  const len = cleaned.length;
  const headingTexts = [];
  const paragraphTexts = [];
  const headingTags = new Set(['h2', 'h3', 'h4']);

  let pos = 0;
  let activeTag = null;
  let buf = '';

  while (pos < len) {
    const lt = cleaned.indexOf('<', pos);
    if (lt === -1) {
      if (activeTag) buf += cleaned.slice(pos);
      break;
    }
    if (lt > pos && activeTag) {
      buf += cleaned.slice(pos, lt);
    }

    // Find closing '>' without crossing another '<'
    let gt = -1;
    let inQuote = null;
    for (let j = lt + 1; j < len; j++) {
      const ch = cleaned[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      } else if (ch === '<') {
        gt = -2;
        pos = j;
        break;
      }
    }
    if (gt === -2) continue;
    if (gt === -1) break;

    const rawTag = cleaned.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!rawTag || rawTag.startsWith('!') || rawTag.startsWith('?')) continue;

    const isClose = rawTag.startsWith('/');
    const body = isClose ? rawTag.slice(1).trim() : rawTag;
    let endName = 0;
    while (endName < body.length) {
      const c = body.charCodeAt(endName);
      const isAlphaNum =
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57);
      if (!isAlphaNum) break;
      endName++;
    }
    if (!endName) continue;
    const tag = body.slice(0, endName).toLowerCase();

    if (isClose) {
      if (activeTag && tag === activeTag) {
        const text = buf
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/\s+/g, ' ')
          .trim();
        if (text) {
          if (activeTag === 'p') paragraphTexts.push(text);
          else headingTexts.push(text);
        }
        activeTag = null;
        buf = '';
      }
    } else if (!rawTag.endsWith('/')) {
      if (tag === 'p' || headingTags.has(tag)) {
        // Flush any unclosed previous block
        if (activeTag && buf.trim()) {
          const text = buf.replace(/\s+/g, ' ').trim();
          if (text) {
            if (activeTag === 'p') paragraphTexts.push(text);
            else headingTexts.push(text);
          }
        }
        activeTag = tag;
        buf = '';
      } else if (activeTag && (tag === 'br' || tag === 'div' || tag === 'li')) {
        buf += ' ';
      }
    }
  }

  if (activeTag && buf.trim()) {
    const text = buf.replace(/\s+/g, ' ').trim();
    if (text) {
      if (activeTag === 'p') paragraphTexts.push(text);
      else headingTexts.push(text);
    }
  }

  return { headingTexts, paragraphTexts };
}

/**
 * Count non-overlapping keyword occurrences in strictly O(n) time (no RegExp from user input).
 */
function countKeywordOccurrencesLinear(haystackLower, needleLower) {
  if (!haystackLower || !needleLower) return 0;
  let count = 0;
  let pos = 0;
  const step = needleLower.length;
  while (pos <= haystackLower.length - step) {
    const idx = haystackLower.indexOf(needleLower, pos);
    if (idx === -1) break;
    count++;
    pos = idx + step;
  }
  return count;
}

// Yoast-style multilingual grammatical function words (ignored during smart keyphrase matching)
const SEO_FUNCTION_WORDS = new Set([
  // English
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'to', 'of', 'in', 'on', 'for', 'with', 'at', 'by', 'from', 'as', 'or', 'and', 'but', 'if',
  'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'may', 'might',
  'how', 'what', 'why', 'when', 'where', 'who', 'which', 'that', 'this', 'these', 'those',
  'your', 'you', 'my', 'our', 'their', 'it', 'its', 'into', 'about', 'vs', 'versus', 'than',
  // French
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'l', 'en', 'au', 'aux',
  'et', 'ou', 'pour', 'par', 'sur', 'dans', 'avec', 'sans', 'est', 'sont', 'que', 'qui',
  'ce', 'cette', 'ces', 'votre', 'vos', 'mon', 'ma', 'mes', 'comment', 'quoi',
  // Spanish
  'el', 'los', 'las', 'unos', 'unas', 'del', 'y', 'o', 'para', 'por', 'con', 'sin',
  'es', 'son', 'como', 'su', 'sus', 'tu', 'tus', 'que',
  // German
  'der', 'die', 'das', 'ein', 'eine', 'einer', 'einem', 'einen', 'und', 'oder',
  'fur', 'mit', 'von', 'zu', 'im', 'auf', 'ist', 'sind', 'wie', 'was', 'ihr', 'dein',
  // Portuguese
  'os', 'as', 'um', 'uma', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'e', 'com', 'sem', 'seu', 'sua',
]);

function stemSeoWord(rawWord) {
  let w = String(rawWord || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!w) return '';
  if (w.length >= 5 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length >= 5 && /(?:ches|shes|xes|zes|ses)$/.test(w)) return w.slice(0, -2);
  if (w.length >= 4 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

function tokenizeLatinWords(text) {
  const norm = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  return norm.split(/[^a-z0-9\u0600-\u06ff]+/).filter(Boolean);
}

function extractContentStems(kw) {
  const rawTokens = tokenizeLatinWords(kw);
  if (!rawTokens.length) return [];
  const filtered = rawTokens.filter((t) => !SEO_FUNCTION_WORDS.has(t));
  const active = filtered.length ? filtered : rawTokens;
  const out = [];
  const seen = new Set();
  for (const t of active) {
    const s = stemSeoWord(t);
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

/**
 * Yoast-style smart keyphrase match (O(n)):
 * 1) Fast exact substring check (handles CJK, Arabic, exact phrases).
 * 2) Function-word-filtered + singular/plural stem matching.
 */
export function matchesKeyphraseSmart(haystack, kw, { isSlug = false, kwStems = null } = {}) {
  const hay = String(haystack || '').toLowerCase();
  const needle = String(kw || '').trim().toLowerCase();
  if (!hay || needle.length < 2) return false;
  if (hay.includes(needle)) return true;

  const stems = Array.isArray(kwStems) ? kwStems : extractContentStems(needle);
  if (!stems.length) return false;
  // For single-token non-Latin/CJK keywords without spaces, exact check above is authoritative
  if (stems.length === 1 && stems[0].length <= 2) return false;

  const hayTokens = tokenizeLatinWords(hay);
  if (!hayTokens.length) return false;
  const hayStemSet = new Set();
  for (const t of hayTokens) hayStemSet.add(stemSeoWord(t));

  let matched = 0;
  for (const st of stems) {
    if (hayStemSet.has(st)) {
      matched++;
    } else if (st.length >= 4) {
      // Allow prefix match for compound words/slugs (e.g. "blogging" vs "blogger" or compound slug)
      for (const ht of hayStemSet) {
        if (ht.startsWith(st) || (ht.length >= 4 && st.startsWith(ht))) {
          matched++;
          break;
        }
      }
    }
  }

  const required = isSlug
    ? Math.max(1, Math.ceil(stems.length * 0.66))
    : stems.length >= 4
    ? Math.ceil(stems.length * 0.75)
    : stems.length;
  return matched >= required;
}

function countKeyphraseOccurrencesSmart(plainLower, kw, kwStems) {
  const exact = countKeywordOccurrencesLinear(plainLower, kw);
  if (exact > 0) return exact;
  if (!kwStems || kwStems.length === 0) return 0;
  // Scan sentence/line chunks in O(n) for natural co-occurrence (Yoast-style word forms & function words)
  const chunks = plainLower.split(/[.!?\n]+/);
  let count = 0;
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    if (ch.length < 4) continue;
    if (matchesKeyphraseSmart(ch, kw, { kwStems })) count++;
  }
  return count;
}

function findKeyphraseStartPos(titleLower, kw, kwStems) {
  if (!titleLower || !kw) return -1;
  const exactPos = titleLower.indexOf(kw);
  if (exactPos !== -1) return exactPos;
  if (!kwStems || !kwStems.length) return -1;
  const normTitle = titleLower.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  let earliest = -1;
  for (const st of kwStems) {
    if (st.length < 2) continue;
    const p = normTitle.indexOf(st);
    if (p !== -1 && (earliest === -1 || p < earliest)) earliest = p;
  }
  return earliest;
}

/**
 * Proportional SERP pixel width estimator (no canvas required, strictly O(n)).
 * Calibrated for Google SERP Arial (~20px Title max 580px, ~14px Description max 920px).
 */
export function estimateTextPixelWidth(text = '', fontSizePx = 20) {
  const s = String(text || '');
  if (!s) return 0;
  let emSum = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const code = s.charCodeAt(i);
    if (NARROW_CHARS.has(ch)) {
      emSum += 0.27;
    } else if (SPACE_PUNCT_CHARS.has(ch)) {
      emSum += 0.31;
    } else if (WIDE_CHARS.has(ch)) {
      emSum += 0.84;
    } else if (code >= 65 && code <= 90) {
      emSum += 0.66;
    } else if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57)) {
      emSum += 0.51;
    } else if (
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      emSum += 0.96;
    } else if (code >= 0x0600 && code <= 0x06ff) {
      emSum += 0.48;
    } else {
      emSum += 0.54;
    }
  }
  return Math.round(emSum * fontSizePx);
}

function hasPowerWordInTitle(title = '') {
  const raw = String(title || '').trim();
  if (!raw) return false;
  for (const arWord of POWER_WORDS_ARABIC) {
    if (raw.includes(arWord)) return true;
  }
  const normalized = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  const tokens = normalized.split(/[^a-z0-9-]+/).filter(Boolean);
  for (const tok of tokens) {
    if (POWER_WORDS_LATIN.has(tok)) return true;
  }
  return false;
}

function extractHostFromUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) return s.replace(/^\/+|\/+$/g, '');
  try {
    return new URL(s).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Inspect internal/external links, DoFollow links, subheadings, images, paragraphs,
 * video/ToC markers, and GEO structures in strictly O(n) linear time.
 */
export function analyzeHtmlStructure(bodyHtml = '', siteHost = '') {
  const html = String(bodyHtml || '');
  const cleanHost = extractHostFromUrl(siteHost);
  let internalLinks = 0;
  let externalLinks = 0;
  let doFollowExternalLinks = 0;
  let noFollowExternalLinks = 0;

  const anchorTags = html.match(/<a\b[^<>]*>/gi) || [];
  for (const tag of anchorTags) {
    const hm = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!hm) continue;
    const href = (hm[1] || hm[2] || '').trim();
    if (!href || href.startsWith('#')) continue;

    let isInternal = false;
    let isExternal = false;
    if (href.startsWith('/') && !href.startsWith('//')) {
      isInternal = true;
    } else if (/^https?:\/\//i.test(href)) {
      try {
        const u = new URL(href);
        if (cleanHost && u.host.toLowerCase() === cleanHost) {
          isInternal = true;
        } else {
          isExternal = true;
        }
      } catch {
        isExternal = true;
      }
    }

    if (isInternal) {
      internalLinks++;
    } else if (isExternal) {
      externalLinks++;
      const rm = tag.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const relTokens = rm
        ? String(rm[1] || rm[2] || rm[3] || '')
            .toLowerCase()
            .split(/\s+/)
            .filter(Boolean)
        : [];
      if (relTokens.includes('nofollow')) {
        noFollowExternalLinks++;
      } else {
        doFollowExternalLinks++;
      }
    }
  }

  const headingCount = (html.match(/<h[2-4]\b/gi) || []).length;
  const imgTags = html.match(/<img\b[^<>]*>/gi) || [];
  const imageCount = imgTags.length;
  const imageAlts = [];
  for (const tag of imgTags) {
    const am = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const altVal = am ? String(am[1] || am[2] || '').trim() : '';
    if (altVal) imageAlts.push(altVal);
  }
  const hasImageWithAlt = imageAlts.length > 0;

  const listCount = (html.match(/<(?:ul|ol|dl)\b/gi) || []).length;
  const tableCount = (html.match(/<table\b/gi) || []).length;
  const detailsCount = (html.match(/<details\b/gi) || []).length;

  let hasVideo = /<video\b/i.test(html);
  if (!hasVideo) {
    const iframes = html.match(/<iframe\b[^<>]*>/gi) || [];
    hasVideo = iframes.some((tag) => /youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com/i.test(tag));
  }

  let hasToC = false;
  const anyTocTags = html.match(/<[a-z][a-z0-9]*\b[^<>]*>/gi) || [];
  for (const tag of anyTocTags) {
    if (
      /\bclass\s*=\s*(?:"[^"]*\b(?:vp-toc|toc|table-of-contents)\b[^"]*"|'[^']*\b(?:vp-toc|toc|table-of-contents)\b[^']*')/i.test(tag) ||
      /\bid\s*=\s*(?:"(?:vp-toc|toc|table-of-contents)"|'(?:vp-toc|toc|table-of-contents)')/i.test(tag) ||
      /\baria-label\s*=\s*(?:"[^"]*table of contents[^"]*"|'[^']*table of contents[^']*')/i.test(tag)
    ) {
      hasToC = true;
      break;
    }
  }

  const { headingTexts, paragraphTexts } = extractHeadingAndParagraphTextsLinear(html);

  return {
    internalLinks,
    externalLinks,
    doFollowExternalLinks,
    noFollowExternalLinks,
    headingCount,
    imageCount,
    hasImageWithAlt,
    imageAlts,
    headingTexts,
    paragraphTexts,
    listCount,
    tableCount,
    detailsCount,
    hasVideo,
    hasToC,
  };
}

function normalizeKeywordSlug(kw) {
  return String(kw || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff\u3040-\u30ff\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function makeCategory(id, checks) {
  const passed = checks.filter((c) => c.ok).length;
  const total = checks.length;
  return {
    id,
    passed,
    total,
    errors: total - passed,
    checks,
  };
}

/**
 * Compute comprehensive 0–100 SEO score + Rank Math 4-category breakdown + GEO Citability + SERP pixel widths.
 */
export function computeSeoScore({
  title = '',
  slug = '',
  bodyHtml = '',
  bodyText = '',
  seoTitle = '',
  seoDescription = '',
  focusKeyword = '',
  hasFeaturedMedia = false,
  lang = 'en',
  siteHost = '',
  siteUrl = '',
  entryUrl = '',
  siteConfig = null,
  postType = 'post',
  categorySlug = '',
  staticPublicUrl = '',
  enableToC = undefined,
  hasToC = false,
  hasVideo = false,
  keywordUsedElsewhere = false,
  isPillar = false,
  schemaType = '',
} = {}) {
  const cleanTitle = String(title || '').trim();
  const effectiveSeoTitle = String(seoTitle || cleanTitle).trim();
  const cleanDesc = String(seoDescription || '').trim();
  const rawSlugTrimmed = String(slug || '').trim();
  const cleanSlug = rawSlugTrimmed.toLowerCase();
  const kw = String(focusKeyword || '').trim().toLowerCase();
  const plain = String(bodyText || '').trim() || extractPlainText(bodyHtml);
  const plainLower = plain.toLowerCase();

  const effectiveSiteHost = extractHostFromUrl(siteHost || siteUrl || entryUrl);
  const wordCount = countEditorialWords(plain, lang);
  const readingMinutes = wordCount > 0 ? Math.max(1, Math.round(wordCount / 200)) : 0;
  const struct = analyzeHtmlStructure(bodyHtml, effectiveSiteHost);

  const kwSlug = normalizeKeywordSlug(kw);
  const hasKeyword = kw.length >= 2;
  const kwStems = hasKeyword ? extractContentStems(kw) : [];
  const effectiveTitleLower = effectiveSeoTitle.toLowerCase();
  const kwInTitle =
    hasKeyword &&
    (matchesKeyphraseSmart(cleanTitle, kw, { kwStems }) ||
      matchesKeyphraseSmart(effectiveSeoTitle, kw, { kwStems }));
  const kwInDesc = hasKeyword && matchesKeyphraseSmart(cleanDesc, kw, { kwStems });
  const kwInBody = hasKeyword && matchesKeyphraseSmart(plainLower, kw, { kwStems });
  const kwInSlug =
    hasKeyword &&
    Boolean(cleanSlug) &&
    (cleanSlug.includes(kw) ||
      (kwSlug.length >= 2 && cleanSlug.includes(kwSlug)) ||
      matchesKeyphraseSmart(cleanSlug, kw, { isSlug: true, kwStems }));

  const introLen = Math.max(160, Math.ceil(plainLower.length * 0.1));
  const kwInIntro = hasKeyword && matchesKeyphraseSmart(plainLower.slice(0, introLen), kw, { kwStems });

  const kwInHeadings =
    hasKeyword && struct.headingTexts.some((h) => matchesKeyphraseSmart(h, kw, { kwStems }));
  const kwInImgAlt =
    hasKeyword && struct.imageAlts.some((alt) => matchesKeyphraseSmart(alt, kw, { kwStems }));

  const keywordCount = hasKeyword ? countKeyphraseOccurrencesSmart(plainLower, kw, kwStems) : 0;
  const kwWordLen = hasKeyword ? Math.max(1, countEditorialWords(kw, lang)) : 1;
  const keywordDensity =
    hasKeyword && wordCount > 0
      ? Number((((keywordCount * kwWordLen) / wordCount) * 100).toFixed(2))
      : 0;
  const kwDensityOk =
    hasKeyword &&
    keywordDensity <= 2.8 &&
    (keywordDensity >= 0.3 || (kwWordLen >= 3 && keywordCount >= 2));

  const cleanBaseUrl = String(siteUrl || '').trim().replace(/\/+$/, '');
  const cleanEntryUrl = String(entryUrl || '').trim();
  let fullUrlForLen = '';
  if (cleanEntryUrl) {
    if (/^https?:\/\//i.test(cleanEntryUrl)) {
      fullUrlForLen = cleanEntryUrl;
    } else if (cleanEntryUrl.startsWith('/') && cleanBaseUrl) {
      fullUrlForLen = `${cleanBaseUrl}${cleanEntryUrl}`;
    } else {
      fullUrlForLen = cleanEntryUrl;
    }
  } else if (cleanSlug && siteConfig && typeof siteConfig === 'object') {
    const pub = resolveEntryPublicUrl(siteConfig, {
      postType,
      lang,
      slug: rawSlugTrimmed,
      categorySlug,
      staticPublicUrl,
    });
    if (pub.href && /^https?:\/\//i.test(pub.href)) {
      fullUrlForLen = pub.href;
    } else if (pub.displayPath) {
      fullUrlForLen = cleanBaseUrl ? `${cleanBaseUrl}${pub.displayPath}` : pub.displayPath;
    }
  } else if (cleanSlug) {
    const encSlug = encodeURIComponent(cleanSlug);
    fullUrlForLen = cleanBaseUrl ? `${cleanBaseUrl}/${lang}/${encSlug}` : encSlug;
  }
  const urlLength = fullUrlForLen.length;
  const shortUrlOk = Boolean(cleanSlug) && urlLength <= 75;

  const kwTitlePos = hasKeyword ? findKeyphraseStartPos(effectiveTitleLower, kw, kwStems) : -1;
  const kwNearStart =
    kwTitlePos !== -1 &&
    kwTitlePos <= Math.floor(effectiveTitleLower.length * 0.55);
  const titleHasPowerWord = hasPowerWordInTitle(effectiveSeoTitle);
  const titleHasNumber = /[\d\u0660-\u0669]/.test(effectiveSeoTitle);

  const autoToCActive =
    enableToC !== undefined
      ? Boolean(enableToC) && postType !== 'page' && (String(bodyHtml || '').match(/<h[23]\b/gi) || []).length >= 2
      : false;
  const effectiveHasToC = Boolean(hasToC) || autoToCActive || struct.hasToC;
  const effectiveHasVideo = Boolean(hasVideo) || struct.hasVideo;
  const hasMultimedia = Boolean(hasFeaturedMedia) || effectiveHasVideo || struct.imageCount >= 1;

  // Paragraph readability metrics
  let paraWordCounts = struct.paragraphTexts
    .map((p) => countEditorialWords(p, lang))
    .filter((n) => n > 0);
  if (!paraWordCounts.length && plain) {
    paraWordCounts = plain
      .split(/\n{2,}/)
      .map((p) => countEditorialWords(p, lang))
      .filter((n) => n > 0);
  }
  const paragraphCount = paraWordCounts.length;
  const maxParagraphWords = paragraphCount ? Math.max(...paraWordCounts) : 0;
  const avgParagraphWords = paragraphCount
    ? Math.round(paraWordCounts.reduce((a, b) => a + b, 0) / paragraphCount)
    : 0;
  const shortParagraphsOk =
    paragraphCount > 0 && avgParagraphWords <= 120 && maxParagraphWords <= 180;

  // Core 8 weighted checks (100% backwards-compatible with existing tests & admin list scores)
  const checks = [
    {
      id: 'seo_title',
      ok: effectiveSeoTitle.length >= 15 && effectiveSeoTitle.length <= 70,
      pts: 15,
      value: effectiveSeoTitle.length,
    },
    {
      id: 'seo_desc',
      ok: cleanDesc.length >= 50 && cleanDesc.length <= 165,
      pts: 15,
      value: cleanDesc.length,
    },
    {
      id: 'content_len',
      ok: wordCount >= 150,
      pts: 15,
      value: wordCount,
    },
    {
      id: 'kw_title',
      ok: kwInTitle,
      pts: 15,
    },
    {
      id: 'kw_body',
      ok: kwInBody,
      pts: 15,
    },
    {
      id: 'kw_slug',
      ok: kwInSlug,
      pts: 10,
    },
    {
      id: 'headings',
      ok: struct.headingCount >= 1,
      pts: 5,
      value: struct.headingCount,
    },
    {
      id: 'media_alt',
      ok: Boolean(hasFeaturedMedia) || struct.hasImageWithAlt,
      pts: 10,
    },
  ];

  const isEmpty = !cleanTitle && wordCount === 0 && !cleanDesc && !hasKeyword;

  // Rank Math-style 4 categories (single unified scoring model shared 1:1 with Editor)
  const idealWordTarget = isPillar ? 1000 : 600;
  const basicCategory = makeCategory('basic', [
    {
      id: 'kw_in_title',
      ok: kwInTitle,
      label: 'Focus keyword in SEO title',
      detail: !hasKeyword
        ? 'Add a focus keyword to evaluate title relevance'
        : kwInTitle
        ? 'Focus keyword appears in the SEO title'
        : 'Add the focus keyword to your SEO title',
    },
    {
      id: 'kw_in_desc',
      ok: kwInDesc,
      label: 'Focus keyword in meta description',
      detail: !hasKeyword
        ? 'Add a focus keyword first'
        : kwInDesc
        ? 'Focus keyword appears in the meta description'
        : 'Include the focus keyword in your meta description',
    },
    {
      id: 'kw_in_slug',
      ok: kwInSlug,
      label: 'Focus keyword in URL slug',
      detail: !hasKeyword
        ? 'Add a focus keyword first'
        : kwInSlug
        ? `Found in slug (${cleanSlug})`
        : 'Include the focus keyword in the URL slug',
    },
    {
      id: 'kw_in_intro',
      ok: kwInIntro,
      label: 'Focus keyword in first 10% of content',
      detail: !hasKeyword
        ? 'Add a focus keyword first'
        : kwInIntro
        ? 'Focus keyword appears near the beginning of your content'
        : 'Mention the focus keyword in the opening paragraph',
    },
    {
      id: 'kw_in_body',
      ok: kwInBody,
      label: 'Focus keyword in content body',
      detail: !hasKeyword
        ? 'Add a focus keyword first'
        : kwInBody
        ? `Found ${keywordCount} time(s) in content`
        : 'Use the focus keyword naturally in the body copy',
    },
    {
      id: 'content_length',
      ok: wordCount >= idealWordTarget,
      label: isPillar ? 'Pillar content length (1000+ words)' : 'Content length (600+ words ideal)',
      detail:
        wordCount >= idealWordTarget
          ? `${wordCount} words (meets ${idealWordTarget}+ ideal target)`
          : wordCount >= 150
          ? `${wordCount} words (passes basic 150+, aim for ${idealWordTarget}+ words)`
          : `${wordCount} words (minimum 150 basic, ${idealWordTarget}+ ideal)`,
    },
  ]);

  const additionalCategory = makeCategory('additional', [
    {
      id: 'kw_in_headings',
      ok: kwInHeadings,
      label: 'Focus keyword in H2/H3/H4 subheadings',
      detail: !hasKeyword
        ? 'Add a focus keyword first'
        : kwInHeadings
        ? 'Focus keyword found in subheadings'
        : 'Add the focus keyword to at least one H2, H3, or H4 subheading',
    },
    {
      id: 'kw_in_img_alt',
      ok: kwInImgAlt,
      label: 'Focus keyword in image alt text',
      detail: !hasKeyword
        ? 'Add a focus keyword first'
        : kwInImgAlt
        ? 'Focus keyword found in image alt attribute'
        : 'Add an image with alt text containing the focus keyword',
    },
    {
      id: 'kw_density',
      ok: kwDensityOk,
      label: 'Keyword density (0.5%–2.5%)',
      detail: !hasKeyword
        ? 'Set a focus keyword to measure density'
        : `${keywordDensity}% (${keywordCount} occurrences; optimal 0.5%–2.5%)`,
    },
    {
      id: 'short_url',
      ok: shortUrlOk,
      label: 'Short URL (<= 75 characters)',
      detail: !cleanSlug
        ? 'No slug set yet'
        : shortUrlOk
        ? `URL length is ${urlLength} chars (<= 75)`
        : `URL is ${urlLength} chars; shorten to 75 chars or fewer`,
    },
    {
      id: 'external_links',
      ok: struct.externalLinks >= 1,
      label: 'External links present',
      detail:
        struct.externalLinks >= 1
          ? `${struct.externalLinks} external link(s) found`
          : 'Link out to at least one authoritative external source',
    },
    {
      id: 'dofollow_external',
      ok: struct.doFollowExternalLinks >= 1,
      label: 'DoFollow external link present',
      detail:
        struct.doFollowExternalLinks >= 1
          ? `${struct.doFollowExternalLinks} DoFollow external link(s) found`
          : 'At least one external link should not have rel="nofollow"',
    },
    {
      id: 'internal_links',
      ok: struct.internalLinks >= 1,
      label: 'Internal links present',
      detail:
        struct.internalLinks >= 1
          ? `${struct.internalLinks} internal link(s) found`
          : 'Add internal links to related pages on your site',
    },
    {
      id: 'no_cannibalization',
      ok: !keywordUsedElsewhere,
      label: 'No focus keyword cannibalization',
      detail: keywordUsedElsewhere
        ? 'This focus keyword is already targeted by another entry'
        : 'Focus keyword is not duplicated on other entries',
    },
  ]);

  const titleReadabilityCategory = makeCategory('title_readability', [
    {
      id: 'kw_title_start',
      ok: kwNearStart,
      label: 'Focus keyword near start of SEO title',
      detail: !hasKeyword
        ? 'Set a focus keyword first'
        : kwNearStart
        ? 'Focus keyword appears in the first half of the SEO title'
        : 'Move the focus keyword closer to the start of the SEO title',
    },
    {
      id: 'power_word',
      ok: titleHasPowerWord,
      label: 'Power or sentiment word in title',
      detail: titleHasPowerWord
        ? 'Title includes a compelling power/sentiment word'
        : 'Add a compelling power word (e.g. Guide, Best, Proven, Complete) to improve CTR',
    },
    {
      id: 'title_number',
      ok: titleHasNumber,
      label: 'Number in SEO title',
      detail: titleHasNumber
        ? 'Title contains a number'
        : 'Including a number (e.g. 7 Tips, 2026) often boosts click-through rate',
    },
  ]);

  const contentReadabilityCategory = makeCategory('content_readability', [
    {
      id: 'has_toc',
      ok: effectiveHasToC,
      label: 'Table of Contents present',
      detail: effectiveHasToC
        ? 'Table of Contents detected for easy navigation'
        : 'Add a Table of Contents block for long-form readability',
    },
    {
      id: 'short_paragraphs',
      ok: shortParagraphsOk,
      label: 'Short, scannable paragraphs',
      detail:
        paragraphCount === 0
          ? 'No paragraphs found yet'
          : shortParagraphsOk
          ? `Avg ${avgParagraphWords} words/paragraph (max ${maxParagraphWords})`
          : `Avg ${avgParagraphWords} words/paragraph, max ${maxParagraphWords} (keep avg <= 120 and max <= 180)`,
    },
    {
      id: 'has_multimedia',
      ok: hasMultimedia,
      label: 'Visual multimedia (images or videos)',
      detail: hasMultimedia
        ? `Visual media detected (${struct.imageCount} inline image(s)${effectiveHasVideo ? ', video' : ''}${hasFeaturedMedia ? ', featured image' : ''})`
        : 'Add a featured image, inline image, or video to enrich content',
    },
  ]);

  // Unified 0–100 Hybrid Score (Rank Math 20-check 4-pillar rubric + Yoast smart keyphrase matching)
  // Guaranteed 1:1 identical between Admin Posts/Pages list and Editor live donut:
  // Basic SEO 50% + Additional SEO 30% + Title & Content Readability 20%
  const readPassed = titleReadabilityCategory.passed + contentReadabilityCategory.passed;
  const readTotal = titleReadabilityCategory.total + contentReadabilityCategory.total;
  const score = isEmpty
    ? 0
    : Math.round(
        (basicCategory.passed / basicCategory.total) * 50 +
        (additionalCategory.passed / additionalCategory.total) * 30 +
        (readPassed / readTotal) * 20
      );
  const grade = isEmpty ? 'na' : score >= 80 ? 'good' : score >= 50 ? 'warn' : 'bad';

  // GEO Citability Score (0–100) for AI Answer Engines
  const firstParaWords = paraWordCounts.length ? paraWordCounts[0] : wordCount;
  const directIntroOk = firstParaWords >= 8 && firstParaWords <= 60;
  const structuredListsTablesOk = struct.listCount >= 1 || struct.tableCount >= 1;
  const geoHeadingsOk = struct.headingCount >= 2;
  const hasQuestionHeading = struct.headingTexts.some((h) =>
    /\?$|^(?:what|how|why|when|where|who|which|can|does|is|are|comment|pourquoi|qu'est|cómo|wie|como|كيف|ما|هل)\b/i.test(
      h.trim()
    )
  );
  const hasQaOrHowTo =
    struct.detailsCount >= 1 ||
    hasQuestionHeading ||
    schemaType === 'FAQPage' ||
    schemaType === 'HowTo' ||
    /\b(?:faq|q&a|frequently asked|how to|step\s+1)\b/i.test(plain);
  const statTokens =
    plain.match(
      /(?:\b\d+(?:[.,]\d+)?\s*(?:%|ms|s|kb|mb|gb|tb|x|k|m|b|million|billion|users|days|hours|minutes|years|px|usd|eur)\b|\b(?:19|20)\d{2}\b|\$\d+)/gi
    ) || [];
  const plainNumbers = plain.match(/\b\d+(?:[.,]\d+)?\b/g) || [];
  const hasFactualStats = statTokens.length >= 1 || new Set(plainNumbers).size >= 2;

  const geoChecks = [
    {
      id: 'geo_direct_intro',
      ok: directIntroOk,
      pts: 20,
      label: 'Direct answer intro (<= 60 words)',
      detail: directIntroOk
        ? `Opening summary is ${firstParaWords} words (concise for AI snippets)`
        : firstParaWords === 0
        ? 'Write a concise 15–60 word opening answer paragraph'
        : `Opening paragraph is ${firstParaWords} words (target 8–60 words)`,
    },
    {
      id: 'geo_structured_lists',
      ok: structuredListsTablesOk,
      pts: 20,
      label: 'Structured lists or tables',
      detail: structuredListsTablesOk
        ? `${struct.listCount} list(s) and ${struct.tableCount} table(s) found`
        : 'Add bullet lists, numbered steps, or comparison tables for LLM extraction',
    },
    {
      id: 'geo_headings',
      ok: geoHeadingsOk,
      pts: 20,
      label: 'Clear heading hierarchy (2+ subheadings)',
      detail: geoHeadingsOk
        ? `${struct.headingCount} subheadings structure the document`
        : `Found ${struct.headingCount} subheading(s); use 2+ H2/H3 sections`,
    },
    {
      id: 'geo_qa_howto',
      ok: hasQaOrHowTo,
      pts: 20,
      label: 'Q&A / FAQ or HowTo structure',
      detail: hasQaOrHowTo
        ? 'Question-based or step-by-step structure detected'
        : 'Add question headings, FAQ blocks, or numbered HowTo steps',
    },
    {
      id: 'geo_factual_stats',
      ok: hasFactualStats,
      pts: 20,
      label: 'Factual numbers & verifiable metrics',
      detail: hasFactualStats
        ? 'Concrete numbers, benchmarks, or dates detected'
        : 'Include concrete stats, dates, or measurable figures to boost AI citations',
    },
  ];
  const geoScore = isEmpty ? 0 : geoChecks.reduce((acc, c) => acc + (c.ok ? c.pts : 0), 0);

  // SERP Pixel Width Estimator
  const pixelWidths = {
    titlePx: estimateTextPixelWidth(effectiveSeoTitle, 20),
    titleMaxPx: 580,
    descPx: estimateTextPixelWidth(cleanDesc, 14),
    descMaxPx: 920,
  };

  return {
    score,
    grade,
    wordCount,
    readingMinutes,
    internalLinks: struct.internalLinks,
    externalLinks: struct.externalLinks,
    doFollowExternalLinks: struct.doFollowExternalLinks,
    noFollowExternalLinks: struct.noFollowExternalLinks,
    headingCount: struct.headingCount,
    imageCount: struct.imageCount,
    keywordDensity,
    keywordCount,
    hasToC: effectiveHasToC,
    hasVideo: effectiveHasVideo,
    paragraphCount,
    avgParagraphWords,
    maxParagraphWords,
    isPillar: Boolean(isPillar),
    keywordUsedElsewhere: Boolean(keywordUsedElsewhere),
    checks,
    categories: {
      basic: basicCategory,
      additional: additionalCategory,
      title_readability: titleReadabilityCategory,
      content_readability: contentReadabilityCategory,
    },
    geoScore,
    geoChecks,
    pixelWidths,
  };
}
