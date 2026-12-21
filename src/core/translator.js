/**
 * Pluggable AI Translation Engine (Vyplo)
 * Defaults to Cloudflare Workers AI; supports Gemini, OpenAI, Anthropic, DeepSeek, Groq, Ollama, etc.
 */

import { runAiPrompt } from './ai-connectors.js';

const LANG_NAMES = {
  ar: 'Arabic',
  en: 'English',
  fr: 'French',
  es: 'Spanish',
  pt: 'Brazilian Portuguese',
  zh: 'Simplified Chinese',
  ja: 'Japanese',
  de: 'German',
};

const TRANSLATION_RULES = `
Translation rules:
- Produce natural, publication-ready prose in the target language.
- Preserve all HTML tags (<p>, <h2>, <h3>, <blockquote>, <a>, <ul>, <ol>, <li>, etc.) intact.
- Preserve proper nouns, code snippets, and URLs.
- Return ONLY valid JSON with keys: "title", "subtitle", "summary", "slug", "body_html", "seo_title", "seo_description".
`.trim();

function buildPrompt(sourcePayload, targetLang) {
  const targetName = LANG_NAMES[targetLang] || targetLang;
  return `Translate the following CMS content into ${targetName}.
${TRANSLATION_RULES}

Source JSON:
${JSON.stringify({
  title: sourcePayload.title || '',
  subtitle: sourcePayload.subtitle || '',
  summary: sourcePayload.summary || '',
  body_html: sourcePayload.body_html || '',
  seo_title: sourcePayload.seo_title || '',
  seo_description: sourcePayload.seo_description || '',
})}`;
}

function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('Translator did not return JSON');
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

export function slugify(text, lang = 'en') {
  const s = String(text || '').trim().toLowerCase();
  if (lang === 'ar') {
    return s
      .replace(/[^\u0600-\u06FFa-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'entry-' + Date.now();
  }
  if (lang === 'zh' || lang === 'ja') {
    return s
      .replace(/[^\u4E00-\u9FFF\u3040-\u30FFa-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'entry-' + Date.now();
  }
  return s
    .replace(/[ßẞ]/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[œŒ]/g, 'oe')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'entry-' + Date.now();
}

export async function translateContent(ctx, sourcePayload, targetLang, provider = null) {
  const prompt = buildPrompt(sourcePayload, targetLang);
  const rawOutput = await runAiPrompt(ctx, {
    systemPrompt: 'You are a professional editorial translator. Output strict JSON only.',
    userPrompt: prompt,
    providerOverride: provider,
    jsonMode: true,
  });

  const parsed = parseJsonResponse(rawOutput);
  return {
    title: String(parsed.title || sourcePayload.title || ''),
    subtitle: String(parsed.subtitle || ''),
    summary: String(parsed.summary || ''),
    slug: slugify(parsed.slug || parsed.title || sourcePayload.title, targetLang),
    body_html: String(parsed.body_html || sourcePayload.body_html || ''),
    seo_title: String(parsed.seo_title || parsed.title || ''),
    seo_description: String(parsed.seo_description || parsed.summary || ''),
  };
}
