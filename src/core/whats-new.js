/**
 * Vyplo Release Feed ("What's New") & System Environment Inspector (Lot 8B)
 * Curated offline-first release notes and portable runtime diagnostics (Workers & Node.js).
 */

export const VYPLO_VERSION = '1.0.0';

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;

export const EMBEDDED_RELEASES = Object.freeze([
  Object.freeze({
    id: 'v1-0-0-pro-suite',
    version: '1.0.0',
    date: '2026-12-04',
    category: 'Release',
    title: 'v1.0.0: Lot 8 Pro Suite (SEO & GEO Hub, Live Preview, Form Builder)',
    summary: 'Complete flagship 1.0 milestone combining AI-ready GEO & SEO optimization, real-time live preview, visual form builder, and portable runtime diagnostics.',
    highlights: Object.freeze([
      'SEO & GEO Hub with llms.txt visibility, structured JSON-LD schema presets, and real-time readability/keyword scoring.',
      'Live Preview split-pane editing for posts, pages, and customizer changes before publishing.',
      'No-code Form Builder with lead capture, spam protection, and webhook notifications.',
      'Offline-first release notes and portable runtime diagnostics across Cloudflare Workers and Node.js 22+.',
    ]),
    docsUrl: 'https://github.com/vyplocms/vyplo/releases',
  }),
  Object.freeze({
    id: 'v0-9-0-design-2027',
    version: '0.9.0',
    date: '2026-11-18',
    category: 'Design',
    title: 'v0.9.0: Design & UX 2027 (Interactive Charts, Gap-Free Dashboard, Unified 18px Icons)',
    summary: 'Modernized Emerald administration workspace built for clarity, zero visual clutter, and crisp zero-dependency vector telemetry.',
    highlights: Object.freeze([
      'Interactive zero-dependency SVG analytics charts with hover tooltips and period toggles.',
      'Gap-free responsive dashboard grid with unified card density across desktop and mobile.',
      '100% uniform 18px thin-stroke SVG icon system across all navigation, editor, and settings panels.',
    ]),
    docsUrl: 'https://vyplo.dev/docs',
  }),
  Object.freeze({
    id: 'v0-8-0-enterprise-suite',
    version: '0.8.0',
    date: '2026-10-29',
    category: 'Enterprise',
    title: 'v0.8.0: Enterprise Suite (Audit Log, Edit Lock, TypeScript types.d.ts, Collections Pro, Privacy Analytics)',
    summary: 'Governance, editorial concurrency, typed headless SDK ergonomics, and cookieless first-party analytics for production teams.',
    highlights: Object.freeze([
      'Immutable Audit Log tracking authentication, content publication, user role updates, and configuration changes.',
      'Collaborative Edit Lock preventing simultaneous overwrite conflicts across editors.',
      'Auto-generated TypeScript types.d.ts endpoint synced with custom Collections Pro schemas.',
      'Privacy-first cookieless daily analytics stored directly in D1/SQLite.',
    ]),
    docsUrl: 'https://vyplo.dev/docs',
  }),
  Object.freeze({
    id: 'v0-7-0-account-security',
    version: '0.7.0',
    date: '2026-10-12',
    category: 'Security',
    title: 'v0.7.0: Account Security (WebAuthn Passkeys, Local 2FA QR, Adaptive Login)',
    summary: 'Phishing-resistant multi-factor authentication and hardened session controls implemented with zero external libraries.',
    highlights: Object.freeze([
      'Native WebAuthn Passkeys registration and passwordless sign-in.',
      'TOTP 2FA enrollment with local zero-dependency SVG QR code generation and single-use recovery codes.',
      'Adaptive login flows with custom secret admin URL, optional magic links, and active session revocation.',
    ]),
    docsUrl: 'https://vyplo.dev/docs',
  }),
  Object.freeze({
    id: 'v0-6-0-multilingual-mcp',
    version: '0.6.0',
    date: '2026-09-24',
    category: 'Core',
    title: 'v0.6.0: 8-Language Core, Gutenberg Pro & Remote MCP',
    summary: 'AI-native multilingual publishing foundation with block-first editing and native Model Context Protocol integration.',
    highlights: Object.freeze([
      'Full 8-language internationalization (EN, FR, AR RTL, ES, PT, ZH, JA, DE) with pluggable AI translation.',
      'Gutenberg Pro block editor with reusable sections, drag-and-drop media, and strict whitelist HTML sanitization.',
      'Native Remote MCP Server (/mcp) exposing 14 structured tools for AI agents and IDE workflows.',
    ]),
    docsUrl: 'https://vyplo.dev/docs',
  }),
]);

const AI_PROVIDER_LABELS = {
  'workers-ai': 'Cloudflare Workers AI',
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic Claude',
  deepseek: 'DeepSeek',
  groq: 'Groq',
  ollama: 'Ollama (Local)',
  openrouter: 'OpenRouter',
  mistral: 'Mistral AI',
};

function normalizeSemver(raw) {
  if (typeof raw !== 'string') return '';
  const m = raw.trim().match(SEMVER_RE);
  if (!m) return '';
  return `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`;
}

function compareSemver(a, b) {
  const na = normalizeSemver(a);
  const nb = normalizeSemver(b);
  if (!na && !nb) return 0;
  if (!na) return -1;
  if (!nb) return 1;
  const pa = na.split('.').map(Number);
  const pb = nb.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

function cloneEmbeddedReleases() {
  return EMBEDDED_RELEASES.map((item) => ({
    ...item,
    highlights: [...item.highlights],
  }));
}

export async function getWhatsNewFeed(_ctx, _opts = {}) {
  const embedded = cloneEmbeddedReleases();
  let latestVersion = VYPLO_VERSION;

  for (const item of embedded) {
    if (compareSemver(item.version, latestVersion) > 0) {
      latestVersion = item.version;
    }
  }

  return {
    version: VYPLO_VERSION,
    latestVersion,
    hasUpdate: compareSemver(latestVersion, VYPLO_VERSION) > 0,
    items: embedded,
    source: 'embedded',
  };
}

export function getSystemEnvironmentCard(ctx, siteConfig = {}) {
  const safeCfg = siteConfig && typeof siteConfig === 'object' ? siteConfig : {};
  const isNodeRuntime = typeof process !== 'undefined' && Boolean(process?.versions?.node);
  const isCloudflare = ctx?.platform === 'cloudflare' || (ctx?.platform !== 'node' && !isNodeRuntime);

  let aiProvider = 'None configured';
  const configuredProvider = typeof safeCfg.translation_provider === 'string'
    ? safeCfg.translation_provider.trim().toLowerCase()
    : '';
  if (configuredProvider) {
    aiProvider = AI_PROVIDER_LABELS[configuredProvider] || safeCfg.translation_provider.trim();
  } else if (ctx?.ai) {
    aiProvider = 'Cloudflare Workers AI';
  } else if (ctx?.secrets?.geminiApiKey) {
    aiProvider = 'Google Gemini';
  } else if (ctx?.secrets?.openaiApiKey) {
    aiProvider = 'OpenAI';
  } else if (ctx?.secrets?.anthropicApiKey) {
    aiProvider = 'Anthropic Claude';
  }

  const emailConfigured = Boolean(
    safeCfg.email_configured ||
    safeCfg.email_enabled ||
    (typeof safeCfg.email_provider === 'string' && safeCfg.email_provider !== 'none' && safeCfg.email_provider.trim() !== '') ||
    ctx?.emailConfigured ||
    ctx?.env?.RESEND_API_KEY ||
    ctx?.env?.BREVO_API_KEY ||
    ctx?.env?.EMAIL_WEBHOOK_URL
  );

  const rawDemoEnv = String(ctx?.env?.DEMO_MODE ?? ctx?.env?.VYPLO_DEMO_MODE ?? '').trim().toLowerCase();
  const demoMode = Boolean(
    safeCfg.demo_mode === true ||
    ctx?.demoMode === true ||
    rawDemoEnv === '1' ||
    rawDemoEnv === 'true'
  );

  return {
    version: VYPLO_VERSION,
    runtime: isCloudflare ? 'Cloudflare Workers (Edge)' : 'Node.js 22+ (Portable)',
    database: isCloudflare ? 'Cloudflare D1' : 'Node SQLite (node:sqlite)',
    storage: isCloudflare ? 'Cloudflare R2' : 'Local Filesystem',
    aiProvider,
    emailConfigured,
    demoMode,
    license: 'Fair Source (FSL-1.1-MIT) + MIT SDKs',
  };
}
