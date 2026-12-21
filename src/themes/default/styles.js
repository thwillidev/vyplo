/**
 * Vyplo Default Theme Styles (Native CSS with :root variables & Dark/Light mode)
 */

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const safeHex = (val, fallback) => (typeof val === 'string' && HEX_COLOR_RE.test(val.trim()) ? val.trim() : fallback);

function hexLuminance(hex) {
  let h = String(hex || '').replace(/^#/, '');
  if (h.length === 3 || h.length === 4) {
    h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  }
  if (h.length < 6) return 1;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function renderDefaultStyles(customColors = {}) {
  const bg = safeHex(customColors.bg, '#f8fafc');
  const darkBase = hexLuminance(bg) < 0.22;
  const surface = safeHex(customColors.surface, darkBase ? '#111114' : '#ffffff');
  const surfaceAlt = darkBase ? '#18181b' : '#f1f5f9';
  const rawText = safeHex(customColors.text, darkBase ? '#fafafa' : '#09090b');
  const text = darkBase
    ? hexLuminance(rawText) < 0.45 ? '#fafafa' : rawText
    : hexLuminance(rawText) > 0.45 ? '#09090b' : rawText;
  const textMuted = darkBase ? '#a1a1aa' : '#475569';
  const border = darkBase ? '#27272a' : '#e2e8f0';
  const accent = safeHex(customColors.accent, darkBase ? '#10b981' : '#047857');
  const accentContrast = hexLuminance(accent) > 0.34 ? '#052e16' : '#ffffff';
  const gold = safeHex(customColors.gold, '#059669');
  const navBg = safeHex(customColors.navBg, '');
  const navText = safeHex(customColors.navText, '');

  const lightBg = darkBase ? '#f8fafc' : bg;
  const lightSurface = darkBase ? '#ffffff' : surface;
  const lightText = darkBase ? '#09090b' : text;
  const lightAccent = safeHex(customColors.accent, '#047857');
  const lightAccentContrast = hexLuminance(lightAccent) > 0.34 ? '#052e16' : '#ffffff';

  return `
:root {
  --bg: ${bg};
  --surface: ${surface};
  --surface-alt: ${surfaceAlt};
  --text: ${text};
  --text-muted: ${textMuted};
  --border: ${border};
  --accent: ${accent};
  --accent-contrast: ${accentContrast};
  --gold: ${gold};
  --radius: 10px;
  --max-w: 1100px;
}
[data-theme="light"] {
  --bg: ${lightBg};
  --surface: ${lightSurface};
  --surface-alt: #f1f5f9;
  --text: ${lightText};
  --text-muted: #475569;
  --border: #e2e8f0;
  --accent: ${lightAccent};
  --accent-contrast: ${lightAccentContrast};
  --gold: ${gold};
}
[data-theme="dark"] {
  --bg: #09090b;
  --surface: #111114;
  --surface-alt: #18181b;
  --text: #fafafa;
  --text-muted: #a1a1aa;
  --border: #27272a;
  --accent: #10b981;
  --accent-contrast: #052e16;
  --gold: #34d399;
}
html { font-size: 17px; }
html[data-vp-zoom="85"] { font-size: 14.5px; }
html[data-vp-zoom="90"] { font-size: 15.2px; }
html[data-vp-zoom="100"] { font-size: 17px; }
html[data-vp-zoom="112"] { font-size: 19px; }
html[data-vp-zoom="115"] { font-size: 19.5px; }
html[data-vp-zoom="125"] { font-size: 21.5px; }
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font-family: 'Inter', system-ui, -apple-system, sans-serif; line-height: 1.75; min-height: 100vh; display: flex; flex-direction: column; -webkit-font-smoothing: antialiased; }
[dir="rtl"] body { font-family: 'Cairo', 'Tajawal', 'Noto Sans Arabic', system-ui, sans-serif; }
main { flex: 1; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
h1, h2, h3, h4, #comments { scroll-margin-top: calc(84px + var(--vp-fe-bar-h, 0px)); }
.container { max-width: var(--max-w); margin: 0 auto; padding: 0 1.25rem; }
.site-header { background: color-mix(in srgb, var(--surface) 92%, transparent); backdrop-filter: blur(10px); border-bottom: 1px solid var(--border); padding: 0.75rem 0; position: sticky; top: 0; z-index: 40; }
[data-theme="dark"] .site-header .brand img { filter: drop-shadow(0 0 1px rgba(255, 255, 255, 0.22)); }
.header-inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.85rem; }
.brand { font-weight: 800; font-size: 1.2rem; letter-spacing: -0.02em; color: var(--text); display: flex; align-items: center; gap: 0.5rem; text-decoration: none; }
.brand:hover { text-decoration: none; }
.nav-links { display: flex; flex-wrap: wrap; align-items: center; gap: 1.1rem; }
.nav-links a { color: var(--text); font-weight: 500; font-size: 0.94rem; transition: color 0.14s; }
.nav-links a:hover { color: var(--accent); text-decoration: none; }
${navBg ? `.site-header { background: ${navBg}; }\n` : ''}${navText ? `.site-header a { color: ${navText}; }\n` : ''}.vp-header-tools { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
.vp-reader-tools { display: inline-flex; align-items: center; gap: 0.15rem; padding: 0.18rem; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-alt); }
.vp-tool-btn { display: inline-flex; align-items: center; justify-content: center; min-width: 28px; height: 26px; padding: 0 0.45rem; border: none; border-radius: 999px; background: transparent; color: var(--text); font: inherit; font-size: 0.78rem; font-weight: 700; cursor: pointer; transition: background 0.14s, color 0.14s; }
.vp-tool-btn:hover { background: var(--surface); color: var(--accent); }
.vp-tool-btn:disabled { opacity: 0.35; cursor: not-allowed; }
.vp-lang-bar { display: inline-flex; flex-wrap: wrap; max-width: 100%; align-items: center; gap: 0.25rem; padding: 0.2rem; border: 1px solid var(--border); border-radius: 999px; background: var(--surface-alt); }
.vp-lang-bar a { font-size: 0.75rem; font-weight: 700; padding: 0.22rem 0.52rem; border-radius: 999px; color: var(--text-muted); text-decoration: none; text-transform: uppercase; min-height: 24px; display: inline-flex; align-items: center; }
.vp-lang-bar a.active { background: var(--accent); color: var(--accent-contrast); }
.vp-preview-bar { background: #061311; color: #ecfdf5; border-bottom: 2px solid var(--accent); padding: 0.6rem 1.25rem; font-size: 0.86rem; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; position: relative; z-index: 60; }
.vp-preview-bar a { color: #34d399; font-weight: 700; text-decoration: none; }
.vp-preview-bar a:hover { text-decoration: underline; }
.hero { padding: 3.25rem 0 2.25rem; border-bottom: 1px solid var(--border); }
.hero h1 { font-size: clamp(1.9rem, 4vw, 2.75rem); letter-spacing: -0.03em; line-height: 1.15; margin: 0 0 0.75rem; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr)); gap: 1.35rem; margin: 2rem 0; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 1.25rem; display: flex; flex-direction: column; overflow: hidden; transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease; }
.card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); box-shadow: 0 12px 28px rgba(0,0,0,0.06); }
.card h3 { margin: 0 0 0.45rem; font-size: 1.12rem; line-height: 1.35; }
.card p { margin: 0; font-size: 0.94rem; }
.vp-card-thumb { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; background: var(--surface-alt); border-radius: 10px; margin-bottom: 0.9rem; display: block; }
.btn-primary { display: inline-flex; align-items: center; justify-content: center; background: var(--accent); color: var(--accent-contrast); border: none; border-radius: 9px; padding: 0.62rem 1.15rem; font: inherit; font-weight: 600; cursor: pointer; text-decoration: none; transition: opacity 0.14s, transform 0.12s; }
.btn-primary:hover, .vp-btn:hover { text-decoration: none; opacity: 0.93; }
img { max-width: 100%; height: auto; }
figure { margin: 1.5rem 0; max-width: 100%; }
figure img { display: block; border-radius: 12px; max-width: 100%; height: auto; margin-inline: auto; }
figcaption { font-size: 0.85rem; color: var(--text-muted); margin-top: 0.45rem; text-align: center; }
.vp-entry-body { overflow-wrap: break-word; max-width: 100%; font-size: 1.05rem; line-height: 1.82; }
.vp-entry-body h2 { font-size: 1.55rem; letter-spacing: -0.02em; margin: 2.1rem 0 0.8rem; line-height: 1.3; }
.vp-entry-body h3 { font-size: 1.25rem; letter-spacing: -0.015em; margin: 1.6rem 0 0.6rem; line-height: 1.35; }
.vp-entry-body p { margin: 0 0 1.15rem; }
.vp-entry-body img, .vp-entry-body iframe, .vp-entry-body video { max-width: 100%; height: auto; border-radius: 12px; }
.vp-entry-body blockquote { margin: 1.4rem 0; padding: 0.95rem 1.25rem; border-inline-start: 4px solid var(--accent); background: var(--surface-alt); border-radius: 0; border-start-end-radius: var(--radius); border-end-end-radius: var(--radius); color: var(--text); }
.vp-entry-body pre { background: #141418; color: #f4f4f5; border: 1px solid var(--border); padding: 1rem 1.2rem; border-radius: 12px; overflow-x: auto; font-size: 0.9rem; line-height: 1.58; direction: ltr; text-align: left; }
.vp-entry-body code { background: var(--surface-alt); padding: 0.14rem 0.38rem; border-radius: 5px; font-size: 0.88em; direction: ltr; unicode-bidi: isolate; }
.vp-entry-body pre code { background: transparent; padding: 0; }
.vp-entry-body table { display: block; width: 100%; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; border-collapse: collapse; margin: 1.4rem 0; font-size: 0.94rem; }
.vp-entry-body th, .vp-entry-body td { border: 1px solid var(--border); padding: 0.6rem 0.85rem; text-align: start; }
.vp-entry-body th { background: var(--surface-alt); font-weight: 700; }
.vp-entry-body details { border: 1px solid var(--border); border-radius: var(--radius); padding: 0.7rem 1rem; margin: 1rem 0; background: var(--surface); }
.vp-entry-body summary { font-weight: 600; cursor: pointer; }
.vp-entry-body hr { border: none; border-top: 1px solid var(--border); margin: 1.75rem 0; }
.vp-font-serif { font-family: Georgia, 'Times New Roman', serif; }
.vp-font-sans { font-family: system-ui, -apple-system, sans-serif; }
.vp-font-arabic { font-family: 'Noto Naskh Arabic', 'Amiri', Tahoma, serif; }
.vp-font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.vp-size-sm { font-size: 0.85rem; }
.vp-size-md { font-size: 1.15rem; }
.vp-size-lg { font-size: 1.4rem; }
.vp-size-xl { font-size: 1.85rem; }
.vp-img-sm { width: 35%; max-width: 100%; }
.vp-img-md { width: 65%; max-width: 100%; }
.vp-img-full { width: 100%; max-width: 100%; }
.vp-align-left { text-align: start; }
.vp-align-center { text-align: center; }
.vp-align-right { text-align: end; }
figure.vp-align-left img { margin-inline-start: 0; margin-inline-end: auto; }
figure.vp-align-right img { margin-inline-start: auto; margin-inline-end: 0; }
.vp-embed { position: relative; aspect-ratio: 16 / 9; width: 100%; margin: 1.25rem 0; border-radius: var(--radius); overflow: hidden; background: #000; }
.vp-embed iframe, .vp-embed video { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.vp-callout { padding: 1rem 1.2rem; border-inline-start: 4px solid var(--accent); background: var(--surface-alt); border-radius: var(--radius); margin: 1.2rem 0; }
.vp-cols-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 1.25rem; margin: 1.25rem 0; }
.vp-cols-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr)); gap: 1rem; margin: 1.25rem 0; }
.vp-media-text { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 1.5rem; align-items: center; margin: 1.5rem 0; }
.vp-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 0.75rem; margin: 1.25rem 0; }
.vp-gallery img { width: 100%; height: 180px; object-fit: cover; border-radius: 8px; }
.vp-cover { padding: 2.5rem 1.5rem; border-radius: var(--radius); background: var(--surface-alt); text-align: center; margin: 1.5rem 0; }
.vp-btn { display: inline-block; padding: 0.65rem 1.25rem; border-radius: 8px; background: var(--accent); color: var(--accent-contrast); font-weight: 600; text-decoration: none; }
.vp-spacer { height: 2rem; }
.vp-comments { margin-top: 3rem; padding-top: 2rem; border-top: 1px solid var(--border); }
.vp-comment-item { padding: 1rem 1.1rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); margin-bottom: 0.85rem; }
.vp-comment-meta { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.35rem; }
.vp-comment-form { display: grid; gap: 0.75rem; margin-top: 1.25rem; padding: 1.25rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); max-width: 100%; box-sizing: border-box; }
.vp-comment-form input, .vp-comment-form textarea { width: 100%; max-width: 100%; box-sizing: border-box; padding: 0.6rem 0.8rem; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--text); font: inherit; }
.vp-comment-form textarea { resize: vertical; min-height: 90px; }
input[type="search"] { background: var(--bg); color: var(--text); min-width: 0; max-width: 100%; }
.site-footer { border-top: 1px solid var(--border); padding: 2.25rem 0; color: var(--text-muted); font-size: 0.9rem; margin-top: 3rem; background: var(--surface); }
.vp-footer-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 1.5rem; margin-bottom: 1.5rem; }
.vp-footer-widget h4 { margin: 0 0 0.6rem; color: var(--text); font-size: 0.95rem; }
.vp-footer-widget ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.35rem; }
.vp-footer-bottom { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; padding-top: 1.25rem; border-top: 1px solid var(--border); }
.vp-social-links { display: flex; flex-wrap: wrap; gap: 0.85rem; }
.vp-toc { margin: 1.5rem 0; padding: 1rem 1.25rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
.vp-toc-title { font-size: 0.92rem; font-weight: 700; margin: 0 0 0.6rem; color: var(--text); }
.vp-toc ol { margin: 0; padding-inline-start: 1.25rem; display: grid; gap: 0.35rem; font-size: 0.92rem; }
.vp-toc li.vp-toc-h3 { margin-inline-start: 1rem; font-size: 0.88rem; }
.vp-share-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin: 1.75rem 0 0.5rem; padding-top: 1.25rem; border-top: 1px solid var(--border); }
.vp-share-label { font-size: 0.88rem; font-weight: 600; color: var(--text-muted); margin-inline-end: 0.25rem; }
.vp-share-btn { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.42rem 0.78rem; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--text); font-size: 0.84rem; font-weight: 500; text-decoration: none; cursor: pointer; }
.vp-share-btn:hover { border-color: var(--accent); color: var(--accent); text-decoration: none; }
.vp-share-btn.copied { border-color: var(--accent); background: var(--accent); color: var(--accent-contrast); }
.vp-share-btn svg { width: 15px; height: 15px; stroke: currentColor; fill: none; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.vp-form-standalone-wrap { max-width: 680px; margin: 2.5rem auto; padding: 0 1.25rem; width: 100%; }
.vp-form-standalone-card { max-width: 640px; margin-inline: auto; background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 2rem; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.06); }
[data-theme="dark"] .vp-form-standalone-card { box-shadow: 0 16px 36px rgba(0, 0, 0, 0.35); }
.vp-form-standalone-head { margin-bottom: 1.25rem; }
.vp-form-standalone-title { margin: 0; font-size: clamp(1.45rem, 3vw, 1.85rem); line-height: 1.25; letter-spacing: -0.02em; color: var(--text); }
.vp-form-embed-wrap { margin: 1.75rem 0; padding: 1.5rem; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; }
.vp-dyn-form { width: 100%; max-width: 100%; }
.vp-df-title { margin: 0 0 1.1rem; font-size: 1.3rem; font-weight: 700; line-height: 1.3; color: var(--text); }
.vp-df-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem 1.1rem; }
.vp-df-field { display: flex; flex-direction: column; gap: 0.4rem; min-width: 0; }
.vp-df-col-50 { grid-column: span 1; }
.vp-df-col-100 { grid-column: 1 / -1; }
.vp-df-field[hidden] { display: none; }
.vp-df-label { display: block; font-size: 0.9rem; font-weight: 600; line-height: 1.4; color: var(--text); margin: 0; padding: 0; text-align: start; }
.vp-df-req { color: #dc2626; font-weight: 700; margin-inline-start: 0.15rem; }
[data-theme="dark"] .vp-df-req { color: #f87171; }
.vp-df-input, .vp-df-textarea, .vp-df-select { width: 100%; max-width: 100%; padding: 0.65rem 0.85rem; border: 1px solid var(--border); border-radius: 9px; background: var(--bg); color: var(--text); font: inherit; font-size: 0.95rem; line-height: 1.45; transition: border-color 0.15s, box-shadow 0.15s; }
.vp-df-input::placeholder, .vp-df-textarea::placeholder { color: var(--text-muted); opacity: 0.85; }
.vp-df-input:focus, .vp-df-textarea:focus, .vp-df-select:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent); }
.vp-df-input[aria-invalid="true"], .vp-df-textarea[aria-invalid="true"], .vp-df-select[aria-invalid="true"] { border-color: #dc2626; box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.16); }
.vp-df-textarea { resize: vertical; min-height: 112px; }
.vp-df-fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
.vp-df-fieldset legend.vp-df-label { margin-bottom: 0.45rem; }
.vp-df-radio-group { display: flex; flex-wrap: wrap; gap: 0.55rem 0.75rem; }
.vp-df-radio-item, .vp-df-radio-opt { display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.45rem 0.78rem; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); color: var(--text); font-size: 0.92rem; line-height: 1.35; cursor: pointer; transition: border-color 0.14s, background 0.14s; }
.vp-df-radio-item:has(input:checked), .vp-df-radio-opt:has(input:checked) { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--surface)); }
.vp-df-radio, .vp-df-checkbox { width: 1rem; height: 1rem; margin: 0; accent-color: var(--accent); flex-shrink: 0; cursor: pointer; }
.vp-df-checkbox-label, .vp-df-check-wrap { display: inline-flex; align-items: flex-start; gap: 0.55rem; font-size: 0.93rem; line-height: 1.45; color: var(--text); cursor: pointer; }
.vp-df-checkbox-label .vp-df-checkbox, .vp-df-check-wrap input[type="checkbox"] { margin-top: 0.2rem; }
.vp-df-turnstile { margin-top: 1rem; }
.vp-df-actions { margin-top: 1.25rem; display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
.vp-df-submit { display: inline-flex; align-items: center; justify-content: center; padding: 0.7rem 1.4rem; border: none; border-radius: 9px; background: var(--accent); color: var(--accent-contrast); font: inherit; font-size: 0.96rem; font-weight: 600; cursor: pointer; transition: opacity 0.15s, transform 0.12s; }
.vp-df-submit:hover:not(:disabled) { opacity: 0.92; }
.vp-df-submit:disabled { opacity: 0.6; cursor: not-allowed; }
.vp-df-field-err { font-size: 0.82rem; color: #dc2626; line-height: 1.35; }
[data-theme="dark"] .vp-df-field-err { color: #f87171; }
.vp-df-status { margin-top: 1rem; padding: 0.75rem 1rem; border-radius: 9px; font-size: 0.92rem; line-height: 1.5; }
.vp-df-status:empty { display: none; }
.vp-df-status.is-ok { background: #ecfdf5; border: 1px solid #10b981; color: #065f46; }
[data-theme="dark"] .vp-df-status.is-ok { background: rgba(16, 185, 129, 0.14); border-color: #10b981; color: #a7f3d0; }
.vp-df-status.is-err { background: #fef2f2; border: 1px solid #ef4444; color: #991b1b; }
[data-theme="dark"] .vp-df-status.is-err { background: rgba(239, 68, 68, 0.14); border-color: #f87171; color: #fecaca; }
.vyplo-recipe-card { margin: 1.75rem 0; padding: 1.5rem; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); color: var(--text); }
.vyplo-recipe-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 0.75rem 1rem; padding-bottom: 1rem; margin-bottom: 1.1rem; border-bottom: 1px solid var(--border); }
.vyplo-recipe-head h2, .vyplo-recipe-head h3 { margin: 0; font-size: 1.35rem; line-height: 1.3; color: var(--text); }
.vyplo-recipe-badges { display: flex; flex-wrap: wrap; gap: 0.45rem; margin: 0.6rem 0 0.4rem; }
.vyplo-recipe-badge { display: inline-flex; align-items: center; padding: 0.2rem 0.65rem; border-radius: 999px; border: 1px solid var(--border); background: var(--surface-alt); color: var(--text-muted); font-size: 0.78rem; font-weight: 600; }
.vyplo-recipe-meta { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; margin-bottom: 1.25rem; padding: 0.75rem 1rem; background: var(--surface-alt); border-radius: calc(var(--radius) - 2px); font-size: 0.9rem; color: var(--text-muted); }
.vyplo-recipe-meta strong { color: var(--text); }
.vyplo-recipe-grid { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(0, 1.6fr); gap: 1.5rem; align-items: start; }
.vyplo-recipe-ingredients, .vyplo-recipe-instructions { min-width: 0; }
.vyplo-recipe-ingredients h3, .vyplo-recipe-instructions h3, .vyplo-recipe-notes h3 { margin: 0 0 0.65rem; font-size: 1.05rem; color: var(--text); }
.vyplo-recipe-ingredients ul { margin: 0; padding-inline-start: 1.25rem; display: grid; gap: 0.4rem; }
.vyplo-recipe-instructions ol { margin: 0; padding-inline-start: 1.35rem; display: grid; gap: 0.65rem; }
.vyplo-recipe-notes { margin-top: 1.25rem; padding: 0.95rem 1.1rem; background: var(--surface-alt); border-inline-start: 4px solid var(--accent); border-radius: calc(var(--radius) - 2px); font-size: 0.94rem; color: var(--text); }
.vyplo-recipe-notes p:last-child { margin-bottom: 0; }
.vyplo-recipe-print-btn { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.45rem 0.9rem; border: none; border-radius: 8px; background: var(--accent); color: var(--accent-contrast); font: inherit; font-size: 0.85rem; font-weight: 600; cursor: pointer; transition: opacity 0.14s; }
.vyplo-recipe-print-btn:hover { opacity: 0.92; }
@media (max-width: 640px) {
  .vp-df-grid { grid-template-columns: 1fr; }
  .vp-df-col-50 { grid-column: 1 / -1; }
  .vp-form-standalone-wrap { margin: 1.5rem auto; }
  .vp-form-standalone-card { padding: 1.35rem; }
  .vp-form-embed-wrap { padding: 1.1rem; }
}
@media (max-width: 720px) {
  .site-header { padding: 0.55rem 0; }
  .header-inner { gap: 0.55rem; }
  .nav-links { gap: 0.75rem; font-size: 0.9rem; }
  .vp-tool-btn { min-width: 34px; height: 34px; }
  .vp-lang-bar a { min-height: 32px; padding: 0.25rem 0.6rem; }
  .hero { padding: 2rem 0 1.5rem; }
  .vp-img-sm, .vp-img-md { width: 100%; }
  .vp-entry-body { font-size: 1rem; }
  .vyplo-recipe-card { padding: 1.15rem; }
  .vyplo-recipe-grid { grid-template-columns: 1fr; gap: 1.25rem; }
}
@media print {
  .site-header, .site-footer, .vp-share-bar, .vp-comments, .vp-preview-bar, .vyplo-recipe-print-btn { display: none !important; }
  .vyplo-recipe-card { border: 1px solid #ccc; background: #fff; color: #000; box-shadow: none; break-inside: avoid; }
  .vyplo-recipe-meta, .vyplo-recipe-notes { background: #f8f8f8; color: #111; }
}
`;
}
