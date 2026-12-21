/**
 * Vyplo 2026 Admin UI Shell & Views
 * Obsidian & Indigo design system, 6 user-selectable color schemes, 100% thin-stroke SVG icons,
 * persistent top admin bar, collapsible accordion sidebar with flyouts, mobile drawer,
 * Gutenberg-style full-canvas editor with live 0-100 SEO scoring, Users/API Tokens, and Site Health.
 */

import { encodeMediaUrlPath, escapeHtml, sanitizeHtml } from './security.js';
import { t, getAdminLang, getEditorClientI18n, isRtlLang, ADMIN_LANGS, ADMIN_LANG_LABELS } from './admin-i18n.js';
import {
  buildPublicPath,
  DEFAULT_SOCIAL_SHARE_NETWORKS,
  isRootUrlMode,
  normalizeFrontendUrl,
  normalizeSiteMode,
  resolveEntryPreviewTarget,
  resolveEntryPublicUrl,
  resolveLiveSiteLink,
  SOCIAL_SHARE_NETWORKS,
} from './site-config.js';
import { SCHEMA_CATALOG, VALID_SCHEMA_TYPES } from './schema.js';
import { renderDemoBannerHtml } from './demo-mode.js';
import { parseStaticPageTemplate, relPathToPublicUrl } from './static-pages.js';

export function getActiveContentLangs(siteConfig = {}) {
  const defaultLang = ADMIN_LANGS.includes(siteConfig?.default_lang)
    ? siteConfig.default_lang
    : ADMIN_LANGS.includes(siteConfig?.primary_author_lang)
    ? siteConfig.primary_author_lang
    : 'en';
  const rawList = Array.isArray(siteConfig?.languages) ? siteConfig.languages.filter((l) => ADMIN_LANGS.includes(l)) : [];
  if (!rawList.length) return [defaultLang];
  const unique = [...new Set(rawList)];
  return unique.includes(defaultLang) ? [defaultLang, ...unique.filter((l) => l !== defaultLang)] : [defaultLang, ...unique];
}

const ADMIN_CSS = `
:root, [data-scheme="emerald"] {
  --vp-bar-h: 44px;
  --vp-bg: #f6f8fa;
  --vp-surface: #ffffff;
  --vp-surface-2: #f1f5f9;
  --vp-sidebar: #061311;
  --vp-topbar: #061311;
  --vp-accent: #047857;
  --vp-accent-fg: #ffffff;
  --vp-accent-bright: #10b981;
  --vp-accent-soft: rgba(16, 185, 129, 0.12);
  --vp-border: #e2e8f0;
  --vp-text: #09090b;
  --vp-muted: #475569;
  --vp-danger: #dc2626;
  --vp-ok: #047857;
  --vp-warn: #b45309;
  --vp-shadow: 0 1px 2px rgba(15,23,42,0.04), 0 6px 20px rgba(15,23,42,0.035);
}
[data-scheme="obsidian"] { --vp-accent: #4f46e5; --vp-accent-bright: #6366f1; --vp-accent-soft: rgba(99,102,241,0.12); --vp-sidebar: #09090b; --vp-topbar: #09090b; }
[data-scheme="midnight"] { --vp-accent: #2563eb; --vp-accent-bright: #3b82f6; --vp-accent-soft: rgba(59,130,246,0.12); --vp-sidebar: #0b1120; --vp-topbar: #0b1120; }
[data-scheme="gold"] { --vp-accent: #b45309; --vp-accent-bright: #d97706; --vp-accent-soft: rgba(180,83,9,0.12); --vp-sidebar: #14110f; --vp-topbar: #14110f; }
[data-scheme="rose"] { --vp-accent: #be123c; --vp-accent-bright: #f43f5e; --vp-accent-soft: rgba(225,29,72,0.12); --vp-sidebar: #160b10; --vp-topbar: #160b10; }
[data-scheme="slate"] { --vp-accent: #0f172a; --vp-accent-bright: #475569; --vp-accent-soft: rgba(15,23,42,0.1); --vp-sidebar: #1e293b; --vp-topbar: #1e293b; }

[data-adm-theme="dark"] {
  --vp-bg: #09090b;
  --vp-surface: #111114;
  --vp-surface-2: #18181b;
  --vp-border: #27272a;
  --vp-text: #fafafa;
  --vp-muted: #a1a1aa;
  --vp-accent: #10b981;
  --vp-accent-fg: #052e16;
  --vp-ok: #34d399;
  --vp-warn: #fbbf24;
  --vp-danger: #f87171;
  --vp-shadow: 0 4px 24px rgba(0,0,0,0.5);
}
[data-scheme="obsidian"][data-adm-theme="dark"] { --vp-accent: #818cf8; --vp-accent-fg: #09090b; }
[data-scheme="midnight"][data-adm-theme="dark"] { --vp-accent: #60a5fa; --vp-accent-fg: #09090b; }
[data-scheme="gold"][data-adm-theme="dark"] { --vp-accent: #f59e0b; --vp-accent-fg: #09090b; }
[data-scheme="rose"][data-adm-theme="dark"] { --vp-accent: #fb7185; --vp-accent-fg: #09090b; }
[data-scheme="slate"][data-adm-theme="dark"] { --vp-accent: #94a3b8; --vp-accent-fg: #09090b; --vp-accent-soft: rgba(148,163,184,0.18); }

html { font-size: 17px; }
html[data-vp-zoom="85"] { font-size: 14.5px; }
html[data-vp-zoom="90"] { font-size: 15.2px; }
html[data-vp-zoom="100"] { font-size: 17px; }
html[data-vp-zoom="112"] { font-size: 19px; }
html[data-vp-zoom="115"] { font-size: 19.5px; }
html[data-vp-zoom="125"] { font-size: 21.5px; }

* { box-sizing: border-box; }
body { margin: 0; font-family: 'Inter', system-ui, -apple-system, sans-serif; background: var(--vp-bg); color: var(--vp-text); font-size: 0.9rem; font-weight: 400; line-height: 1.58; -webkit-font-smoothing: antialiased; }
[dir="rtl"] body { font-family: 'Cairo', 'Tajawal', 'Noto Sans Arabic', 'Inter', system-ui, -apple-system, sans-serif; line-height: 1.68; }
a { color: var(--vp-accent); text-decoration: none; }
a:hover { text-decoration: underline; }
:focus-visible { outline: 2px solid var(--vp-accent); outline-offset: 2px; border-radius: 5px; }

/* Top Admin Bar */
.vp-adminbar {
  height: var(--vp-bar-h); background: var(--vp-topbar); color: #e4e4e7; display: flex; align-items: center;
  justify-content: space-between; padding: 0 0.85rem; position: sticky; top: 0; z-index: 95;
  border-bottom: 1px solid rgba(255,255,255,0.08); font-size: 0.82rem;
}
.vp-ab-left, .vp-ab-right { display: flex; align-items: center; gap: 0.35rem; min-width: 0; }
.vp-ab-mid { display: flex; align-items: center; gap: 0.42rem; min-width: 0; }
.vp-ab-pill {
  display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.24rem 0.62rem;
  border-radius: 999px; font-size: 0.76rem; font-weight: 500; color: #d4d4d8;
  background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1);
  white-space: nowrap; text-decoration: none; transition: background 0.14s, color 0.14s, border-color 0.14s;
  font-variant-numeric: tabular-nums;
}
.vp-ab-pill:hover { background: rgba(255,255,255,0.13); color: #fff; text-decoration: none; }
.vp-ab-pill.vp-ab-pill-alert {
  background: rgba(16,185,129,0.14); border-color: rgba(16,185,129,0.38); color: #6ee7b7; font-weight: 600;
}
.vp-ab-pill.vp-ab-pill-alert:hover { background: rgba(16,185,129,0.24); color: #ecfdf5; }
.vp-ab-pill .vp-ico { width: 14px; height: 14px; }
@media (max-width: 860px) { .vp-ab-mid { display: none; } }
.vp-ab-item { position: relative; display: inline-flex; align-items: center; gap: 0.38rem; padding: 0.32rem 0.6rem; border-radius: 7px; color: #d4d4d8; cursor: pointer; background: none; border: none; font-family: inherit; font-size: 0.82rem; font-weight: 500; white-space: nowrap; transition: background 0.14s, color 0.14s; }
.vp-ab-item:hover { background: rgba(255,255,255,0.11); color: #fff; text-decoration: none; }
.vp-ab-zoom { display: inline-flex; align-items: center; gap: 0.1rem; padding: 0.14rem; border-radius: 999px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.1); }
.vp-ab-zoom button { border: none; background: transparent; color: #e4e4e7; font-family: inherit; font-size: 0.72rem; font-weight: 600; min-width: 24px; height: 22px; padding: 0 0.38rem; border-radius: 999px; cursor: pointer; transition: background 0.12s, color 0.12s; }
.vp-ab-zoom button:hover:not(:disabled) { background: rgba(255,255,255,0.16); color: #fff; }
.vp-ab-zoom button:disabled { opacity: 0.35; cursor: not-allowed; }
.vp-ab-drop { position: relative; }
.vp-ab-menu { display: none; position: absolute; top: 100%; inset-inline-start: 0; min-width: 184px; background: #18181b; border: 1px solid #27272a; border-radius: 9px; padding: 0.35rem; box-shadow: 0 14px 36px rgba(0,0,0,0.48); z-index: 120; }
.vp-ab-drop.right .vp-ab-menu { inset-inline-start: auto; inset-inline-end: 0; }
.vp-ab-drop.open .vp-ab-menu { display: block; }
.vp-ab-menu a, .vp-ab-menu button { display: flex; align-items: center; gap: 0.5rem; width: 100%; padding: 0.44rem 0.65rem; color: #e4e4e7; border-radius: 6px; background: none; border: none; text-align: start; cursor: pointer; font-size: 0.82rem; font-weight: 500; font-family: inherit; }
.vp-ab-menu button.is-active { font-weight: 600; color: #34d399; }
[data-scheme="slate"] .vp-ab-menu button.is-active { color: #e2e8f0; text-decoration: underline; text-underline-offset: 3px; }
.vp-ab-menu a:hover, .vp-ab-menu button:hover { background: var(--vp-accent); color: var(--vp-accent-fg); text-decoration: none; }

/* Layout Shell (Sticky Desktop Sidebar + Clean Mobile Drawer) */
.vp-wrap { display: flex; min-height: calc(100vh - var(--vp-bar-h)); align-items: stretch; }
.vp-sidebar-backdrop { display: none; position: fixed; inset: var(--vp-bar-h) 0 0 0; background: rgba(9,9,11,0.52); backdrop-filter: blur(2px); z-index: 65; }
.vp-sidebar-backdrop.open { display: block; }
.vp-sidebar {
  width: 248px; background: var(--vp-sidebar); color: #a1a1aa; padding: 0.65rem 0; flex-shrink: 0;
  display: flex; flex-direction: column; transition: width 0.2s ease, transform 0.22s ease;
  border-inline-end: 1px solid rgba(255,255,255,0.07); z-index: 70;
  position: sticky; top: var(--vp-bar-h); align-self: flex-start;
  height: calc(100vh - var(--vp-bar-h)); height: calc(100dvh - var(--vp-bar-h));
  overflow: visible;
}
.vp-sidebar.collapsed { width: 60px; }
.vp-sidebar.collapsed .vp-label, .vp-sidebar.collapsed .vp-caret { display: none; }
.vp-sidebar.collapsed .vp-nav { padding: 0 0.38rem; overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.16) transparent; }
.vp-sidebar.collapsed .vp-nav-link, .vp-sidebar.collapsed .vp-acc-btn { justify-content: center; padding: 0.56rem 0; }
.vp-sidebar.collapsed .vp-acc-group { position: relative; }
.vp-sidebar.collapsed .vp-acc-panel { display: none !important; }
.vp-nav { list-style: none; margin: 0; padding: 0 0.55rem; flex: 1; min-height: 0; }
.vp-sidebar:not(.collapsed) .vp-nav { overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.16) transparent; }
.vp-nav-link { display: flex; align-items: center; gap: 0.68rem; padding: 0.54rem 0.74rem; color: #d4d4d8; border-radius: 8px; font-weight: 500; font-size: 0.87rem; white-space: nowrap; transition: background 0.14s, color 0.14s; }
.vp-nav-link:hover { background: rgba(255,255,255,0.08); color: #fff; text-decoration: none; }
.vp-nav-link.active { background: var(--vp-accent); color: var(--vp-accent-fg); box-shadow: 0 2px 10px rgba(16,185,129,0.24); }
.vp-acc-btn { width: 100%; background: none; border: none; color: #d4d4d8; display: flex; align-items: center; justify-content: space-between; padding: 0.54rem 0.74rem; border-radius: 8px; cursor: pointer; font-weight: 500; font-family: inherit; font-size: 0.87rem; white-space: nowrap; transition: background 0.14s, color 0.14s; }
.vp-acc-btn:hover { background: rgba(255,255,255,0.08); color: #fff; }
.vp-acc-left { display: flex; align-items: center; gap: 0.68rem; }
.vp-acc-panel { list-style: none; margin: 0.14rem 0 0.35rem; padding: 0; padding-inline-start: 1.95rem; display: none; }
.vp-acc-group.open > .vp-acc-panel { display: block; }
.vp-acc-group.open > .vp-acc-btn .vp-caret { transform: rotate(90deg); }
[dir="rtl"] .vp-caret { transform: rotate(180deg); }
[dir="rtl"] .vp-acc-group.open > .vp-acc-btn .vp-caret { transform: rotate(90deg); }
[dir="rtl"] #sidebar-collapse-btn svg { transform: rotate(180deg); }
[dir="rtl"] .vp-sidebar.collapsed #sidebar-collapse-btn svg { transform: rotate(0deg); }
.vp-sidebar.collapsed #sidebar-collapse-btn svg { transform: rotate(180deg); }
.vp-caret { transition: transform 0.15s ease; opacity: 0.6; flex-shrink: 0; }
.vp-acc-panel a { display: flex; align-items: center; justify-content: space-between; gap: 0.45rem; padding: 0.38rem 0.64rem; color: #a1a1aa; border-radius: 7px; font-size: 0.84rem; font-weight: 400; white-space: nowrap; transition: background 0.12s, color 0.12s; }
.vp-acc-panel a:hover, .vp-acc-panel a.active { color: #fff; background: rgba(255,255,255,0.1); text-decoration: none; }
.vp-nav-badge {
  margin-inline-start: auto; min-width: 19px; height: 19px; padding: 0 5px;
  border-radius: 999px; font-size: 0.68rem; font-weight: 600; line-height: 1;
  display: inline-flex; align-items: center; justify-content: center;
  background: rgba(16,185,129,0.18); color: #34d399; border: 1px solid rgba(16,185,129,0.38);
  font-variant-numeric: tabular-nums;
}
.vp-acc-panel a.active .vp-nav-badge {
  background: rgba(255,255,255,0.22); color: #fff; border-color: rgba(255,255,255,0.38);
}
.vp-pulse-dot {
  position: relative; display: inline-block; width: 8px; height: 8px; border-radius: 50%;
  background: #10b981; flex-shrink: 0; box-shadow: 0 0 8px rgba(16,185,129,0.75);
}
.vp-pulse-dot::before, .vp-pulse-dot::after {
  content: ''; position: absolute; inset: -1px; border-radius: 50%;
  border: 1.5px solid #10b981; opacity: 0; pointer-events: none;
  animation: vp-electric-wave 1.9s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}
.vp-pulse-dot::after { animation-delay: 0.95s; }
@keyframes vp-electric-wave {
  0% { transform: scale(1); opacity: 0.85; }
  100% { transform: scale(2.8); opacity: 0; }
}
.vp-acc-btn { position: relative; }
.vp-acc-right { display: inline-flex; align-items: center; gap: 0.45rem; flex-shrink: 0; }
.vp-sidebar.collapsed .vp-acc-right .vp-pulse-dot {
  position: absolute; top: 8px; inset-inline-end: 10px;
}
.vp-lead-row { cursor: pointer; transition: background 0.12s; }
.vp-lead-row:hover { background: var(--vp-surface-2); }
.vp-lead-row.is-unread td:first-child strong { color: var(--vp-accent); }
.vp-lead-preview {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden; max-width: 420px; line-height: 1.45; color: var(--vp-muted); font-size: 0.83rem;
}
.vp-sidebar-foot { padding: 0.5rem 0.65rem; border-top: 1px solid rgba(255,255,255,0.07); flex-shrink: 0; }
.vp-ico { width: 18px; height: 18px; flex-shrink: 0; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; vertical-align: middle; }

/* Global Styled Tooltip & Hybrid Sidebar Hover Flyout */
.vp-tooltip {
  position: fixed; z-index: 9999; pointer-events: none;
  display: inline-flex; align-items: center; gap: 0.45rem;
  max-width: min(290px, calc(100vw - 24px));
  padding: 0.38rem 0.68rem; border-radius: 7px;
  background: #18181b; color: #fafafa; border: 1px solid #2e2e34;
  font-size: 0.74rem; font-weight: 500; line-height: 1.38;
  white-space: normal; text-align: start; word-break: break-word;
  box-shadow: 0 10px 26px rgba(0,0,0,0.34);
  opacity: 0; transform: translateY(3px); transition: opacity 0.12s ease, transform 0.12s ease;
}
.vp-tooltip.open { opacity: 1; transform: translateY(0); }
.vp-tooltip kbd {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.68rem; font-weight: 500; padding: 0.08rem 0.34rem;
  border-radius: 4px; background: rgba(255,255,255,0.12); color: #d4d4d8;
  border: 1px solid rgba(255,255,255,0.14);
}
@media (hover: none) { .vp-tooltip { display: none !important; } }
.vp-sidebar-flyout {
  position: fixed; z-index: 165; min-width: 210px; max-width: 256px;
  background: #141417; color: #e4e4e7; border: 1px solid #27272a;
  border-radius: 10px; padding: 0.42rem;
  box-shadow: 0 16px 38px rgba(0,0,0,0.48);
  opacity: 0; pointer-events: none; transform: translateX(-4px);
  transition: opacity 0.13s ease, transform 0.13s ease;
}
[dir="rtl"] .vp-sidebar-flyout { transform: translateX(4px); }
.vp-sidebar-flyout.open { opacity: 1; pointer-events: auto; transform: translateX(0); }
.vp-sidebar-flyout-title {
  font-size: 0.7rem; font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.05em; color: #71717a; padding: 0.3rem 0.64rem 0.38rem;
  border-bottom: 1px solid rgba(255,255,255,0.08); margin-bottom: 0.28rem;
}
.vp-sidebar-flyout a {
  display: flex; align-items: center; justify-content: space-between; gap: 0.5rem;
  padding: 0.42rem 0.68rem; color: #d4d4d8; border-radius: 7px;
  font-size: 0.84rem; font-weight: 500; text-decoration: none; white-space: nowrap;
  transition: background 0.12s, color 0.12s;
}
.vp-sidebar-flyout a:hover, .vp-sidebar-flyout a.active {
  background: var(--vp-accent); color: var(--vp-accent-fg); text-decoration: none;
}

.vp-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.vp-page-head { padding: 1.05rem 1.5rem 0; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.75rem; }
.vp-page-head h1 { margin: 0; font-size: 1.38rem; font-weight: 600; letter-spacing: -0.02em; }
.vp-content { padding: 1.15rem 1.5rem 2.5rem; max-width: 1480px; width: 100%; overflow-x: clip; }

/* Customizable Modern Dashboard */
.vp-dash-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.85rem; margin-bottom: 1.15rem; padding: 1.15rem 1.35rem; border-radius: 14px; background: linear-gradient(135deg, var(--vp-surface) 0%, var(--vp-surface-2) 100%); border: 1px solid var(--vp-border); box-shadow: var(--vp-shadow); }
.vp-dash-greeting h2 { margin: 0 0 0.2rem; font-size: 1.16rem; font-weight: 600; letter-spacing: -0.018em; }
.vp-dash-greeting p { margin: 0; font-size: 0.86rem; color: var(--vp-muted); }
.vp-dash-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.vp-dash-customizer { display: none; padding: 1rem 1.2rem; margin-bottom: 1.15rem; border-radius: 12px; background: var(--vp-surface); border: 1px dashed var(--vp-accent); box-shadow: var(--vp-shadow); }
.vp-dash-customizer.open { display: block; }
.vp-dash-toggles { display: flex; flex-wrap: wrap; gap: 0.55rem; margin: 0.75rem 0; }
.vp-dash-toggle-chip { display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.42rem 0.78rem; border-radius: 999px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); font-size: 0.82rem; font-weight: 500; cursor: pointer; user-select: none; }
.vp-dash-toggle-chip input { width: auto; margin: 0; accent-color: var(--vp-accent); }
.vp-dash-board { display: flex; flex-direction: column; gap: 1.15rem; }
.vp-dash-zone { display: flex; flex-direction: column; gap: 1.15rem; min-width: 0; border-radius: 14px; transition: background 0.15s ease, outline-color 0.15s ease, min-height 0.15s ease, padding 0.15s ease; }
.vp-dash-zone[data-zone="top"]:empty { display: none; }
.vp-dash-board.vp-dash-dragging .vp-dash-zone { display: flex; min-height: 78px; padding: 0.4rem; background: color-mix(in srgb, var(--vp-surface-2) 60%, transparent); outline: 1.5px dashed var(--vp-border); }
.vp-dash-board.vp-dash-dragging .vp-dash-zone.zone-over { background: var(--vp-accent-soft); outline: 2px dashed var(--vp-accent); }
.vp-dash-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.15rem; align-items: start; }
.vp-dash-widget { position: relative; margin-bottom: 0 !important; transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease; overflow: visible !important; }
.vp-dash-widget > .widget-head { cursor: grab; user-select: none; }
.vp-dash-widget > .widget-head:active { cursor: grabbing; }
.vp-dash-title-wrap { display: inline-flex; align-items: center; gap: 0.42rem; min-width: 0; }
.vp-dash-drag-cue { display: inline-flex; align-items: center; color: var(--vp-muted); opacity: 0.35; transition: opacity 0.14s, color 0.14s; }
.vp-dash-widget:hover .vp-dash-drag-cue, .vp-dash-editing .vp-dash-drag-cue { opacity: 0.85; }
.vp-dash-widget > .widget-head:hover .vp-dash-drag-cue { color: var(--vp-accent); opacity: 1; }
.vp-dash-drag-cue .vp-ico { width: 15px; height: 15px; }
.vp-dash-widget.vp-dash-hidden { display: none; }
.vp-dash-widget.dragging { opacity: 0.48; transform: scale(0.985); }
.vp-dash-widget.drag-over-top { border-color: var(--vp-accent); box-shadow: 0 -4px 0 0 var(--vp-accent), var(--vp-shadow); }
.vp-dash-widget.drag-over-bottom { border-color: var(--vp-accent); box-shadow: 0 4px 0 0 var(--vp-accent), var(--vp-shadow); }
.vp-dash-head-right { display: inline-flex; align-items: center; gap: 0.3rem; flex-shrink: 0; }
.vp-dash-ctl { display: none; align-items: center; gap: 0.22rem; }
.vp-dash-editing .vp-dash-ctl { display: inline-flex; }
.vp-dash-handle { cursor: grab; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border-radius: 7px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); color: var(--vp-muted); user-select: none; }
.vp-dash-handle:hover { border-color: var(--vp-accent); color: var(--vp-accent); }
.vp-dash-mini-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border-radius: 7px; border: 1px solid var(--vp-border); background: var(--vp-surface); color: var(--vp-text); cursor: pointer; font-family: inherit; transition: border-color 0.12s, color 0.12s, background 0.12s; }
.vp-dash-mini-btn:hover { border-color: var(--vp-accent); color: var(--vp-accent); background: var(--vp-surface-2); }
.vp-dash-collapse-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border-radius: 7px; border: 1px solid transparent; background: transparent; color: var(--vp-muted); cursor: pointer; transition: background 0.12s, color 0.12s, border-color 0.12s; }
.vp-dash-collapse-btn:hover { background: var(--vp-surface-2); border-color: var(--vp-border); color: var(--vp-text); }
.vp-dash-collapse-btn svg { transition: transform 0.18s ease; }
.vp-dash-widget.vp-dash-collapsed > :not(.widget-head) { display: none !important; }
.vp-dash-widget.vp-dash-collapsed .widget-head { margin-bottom: 0; padding-bottom: 0; border-bottom-color: transparent; }
.vp-dash-widget.vp-dash-collapsed .vp-dash-collapse-btn svg { transform: rotate(180deg); }
.vp-dash-mini-btn .vp-ico, .vp-dash-handle .vp-ico, .vp-dash-collapse-btn .vp-ico { width: 16px; height: 16px; }
.vp-kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 0.85rem; }
.vp-kpi-card { display: flex; flex-direction: column; gap: 0.25rem; padding: 0.95rem 1.05rem; border-radius: 12px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); color: var(--vp-text); text-decoration: none; transition: transform 0.14s, border-color 0.14s, background 0.14s; }
.vp-kpi-card:hover { transform: translateY(-2px); border-color: var(--vp-accent); background: var(--vp-surface); text-decoration: none; }
.vp-kpi-top { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; color: var(--vp-muted); font-size: 0.8rem; font-weight: 500; }
.vp-kpi-top .vp-ico { color: var(--vp-muted); opacity: 0.85; }
.vp-kpi-card:hover .vp-kpi-top .vp-ico { color: var(--vp-accent); opacity: 1; }
.vp-kpi-val { font-size: 1.65rem; font-weight: 600; color: var(--vp-accent); letter-spacing: -0.025em; line-height: 1.15; font-variant-numeric: tabular-nums; }

/* Interactive Multi-Segment Security Donut (Hover Highlight + Dim Others + Popover) */
.vp-donut-wrap { position: relative; display: flex; align-items: center; gap: 1.1rem; flex-wrap: wrap; margin-bottom: 0.85rem; padding: 0.95rem 1rem; border-radius: 12px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.vp-donut-box { position: relative; width: 112px; height: 112px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; }
.vp-donut-svg { width: 112px; height: 112px; transform: rotate(-90deg); overflow: visible; }
.vp-donut-track { fill: none; stroke: var(--vp-border); stroke-width: 14; opacity: 0.55; }
.vp-donut-seg { fill: none; stroke-width: 14; cursor: pointer; transition: opacity 0.18s ease, stroke-width 0.18s ease, filter 0.18s ease; }
.vp-donut-wrap.is-hovering .vp-donut-seg:not(.is-active) { opacity: 0.22; filter: grayscale(0.9); }
.vp-donut-wrap.is-hovering .vp-donut-seg.is-active { opacity: 1; stroke-width: 17; filter: drop-shadow(0 2px 8px rgba(0,0,0,0.22)); }
.vp-donut-center { position: absolute; text-align: center; pointer-events: none; line-height: 1.15; max-width: 68px; }
.vp-donut-center strong { display: block; font-size: 1.12rem; font-weight: 600; color: var(--vp-text); font-variant-numeric: tabular-nums; }
.vp-donut-center span { display: block; font-size: 0.66rem; color: var(--vp-muted); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vp-donut-legend { flex: 1; min-width: 185px; display: flex; flex-direction: column; gap: 0.28rem; }
.vp-donut-legend-row { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.34rem 0.55rem; border-radius: 8px; border: 1px solid transparent; font-size: 0.8rem; cursor: pointer; transition: opacity 0.16s ease, background 0.14s ease, border-color 0.14s ease; }
.vp-donut-legend-left { display: inline-flex; align-items: center; gap: 0.5rem; min-width: 0; }
.vp-donut-dot { width: 10px; height: 10px; border-radius: 3px; flex-shrink: 0; }
.vp-donut-legend-name { font-weight: 500; color: var(--vp-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vp-donut-legend-val { font-size: 0.76rem; font-weight: 600; color: var(--vp-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.vp-donut-wrap.is-hovering .vp-donut-legend-row:not(.is-active) { opacity: 0.4; }
.vp-donut-wrap.is-hovering .vp-donut-legend-row.is-active { background: var(--vp-surface); border-color: var(--vp-border); box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
.vp-donut-wrap.is-hovering .vp-donut-legend-row.is-active .vp-donut-legend-val { color: var(--vp-text); }
.vp-donut-popover { position: absolute; z-index: 45; pointer-events: none; max-width: 256px; background: var(--vp-surface); color: var(--vp-text); border: 1px solid var(--vp-border); border-radius: 10px; padding: 0.62rem 0.78rem; box-shadow: 0 14px 32px rgba(0,0,0,0.18); opacity: 0; transform: translateY(4px); transition: opacity 0.14s ease, transform 0.14s ease; }
.vp-donut-popover.open { opacity: 1; transform: translateY(0); }
.vp-donut-popover-title { font-size: 0.82rem; font-weight: 600; color: var(--vp-text); margin-bottom: 0.12rem; }
.vp-donut-popover-meta { font-size: 0.75rem; font-weight: 500; color: var(--vp-accent); margin-bottom: 0.28rem; font-variant-numeric: tabular-nums; }
.vp-donut-popover-desc { font-size: 0.74rem; color: var(--vp-muted); line-height: 1.45; }

/* Interactive Area Sparkline Chart (Crisp HTML Axes + Crosshair + 1:1 Circle Dot + Floating Callout) */
.vp-spark-card { margin-top: 0.9rem; padding: 0.95rem 1.05rem 0.8rem; border-radius: 12px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); position: relative; }
.vp-spark-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; margin-bottom: 0.7rem; font-size: 0.82rem; color: var(--vp-muted); }
.vp-spark-head strong { color: var(--vp-text); font-weight: 600; font-variant-numeric: tabular-nums; }
.vp-spark-layout { display: grid; grid-template-columns: 30px 1fr; gap: 0.45rem; align-items: stretch; direction: ltr; }
.vp-spark-yaxis { display: flex; flex-direction: column; justify-content: space-between; text-align: right; font-size: 0.7rem; color: var(--vp-muted); font-variant-numeric: tabular-nums; padding-bottom: 22px; line-height: 1; user-select: none; }
.vp-spark-plot-col { min-width: 0; }
.vp-spark-stage { position: relative; width: 100%; height: 118px; user-select: none; touch-action: pan-y; cursor: crosshair; }
.vp-spark-svg { width: 100%; height: 100%; display: block; overflow: visible; }
.vp-spark-grid { stroke: var(--vp-border); stroke-width: 1; stroke-dasharray: 3 3; opacity: 0.75; vector-effect: non-scaling-stroke; }
.vp-spark-crosshair { position: absolute; top: 0; bottom: 0; width: 1.5px; background: var(--vp-muted); opacity: 0; pointer-events: none; transition: opacity 0.1s ease, left 0.06s ease-out; }
.vp-spark-active-dot { position: absolute; width: 11px; height: 11px; border-radius: 999px; background: var(--vp-accent); border: 2.5px solid var(--vp-surface); box-shadow: 0 2px 8px rgba(16,185,129,0.5); transform: translate(-50%, -50%); opacity: 0; pointer-events: none; transition: opacity 0.1s ease, left 0.06s ease-out, top 0.06s ease-out; }
.vp-spark-xaxis { display: flex; justify-content: space-between; margin-top: 0.38rem; font-size: 0.7rem; color: var(--vp-muted); font-variant-numeric: tabular-nums; user-select: none; }
.vp-chart-popover { position: absolute; z-index: 45; pointer-events: none; background: var(--vp-surface); color: var(--vp-text); border: 1px solid var(--vp-border); border-radius: 10px; padding: 0.48rem 0.72rem; box-shadow: 0 12px 28px rgba(0,0,0,0.16); opacity: 0; transform: translate(-50%, -100%); transition: opacity 0.12s ease, left 0.06s ease-out, top 0.06s ease-out; white-space: nowrap; }
.vp-chart-popover.open { opacity: 1; }
.vp-chart-pop-main { font-size: 0.8rem; font-weight: 600; color: var(--vp-text); font-variant-numeric: tabular-nums; }
.vp-chart-pop-delta { font-size: 0.72rem; font-weight: 500; margin-top: 0.1rem; font-variant-numeric: tabular-nums; }
.vp-chart-pop-delta.up { color: #059669; }
.vp-chart-pop-delta.down { color: #dc2626; }
.vp-chart-pop-delta.flat { color: var(--vp-muted); }
[data-adm-theme="dark"] .vp-chart-pop-delta.up { color: #34d399; }
[data-adm-theme="dark"] .vp-chart-pop-delta.down { color: #f87171; }
.vp-shortcut-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 0.65rem; }
.vp-shortcut-tile { display: flex; align-items: center; gap: 0.6rem; padding: 0.74rem 0.88rem; border-radius: 10px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); color: var(--vp-text); font-weight: 500; font-size: 0.84rem; text-decoration: none; transition: border-color 0.14s, background 0.14s, transform 0.12s; }
.vp-shortcut-tile:hover { border-color: var(--vp-accent); background: var(--vp-accent-soft); color: var(--vp-accent); text-decoration: none; transform: translateY(-1px); }
.vp-dash-feed { display: flex; flex-direction: column; gap: 0.55rem; }
.vp-dash-feed-item { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.65rem; padding: 0.62rem 0.78rem; border-radius: 9px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); font-size: 0.84rem; }
@media (max-width: 960px) { .vp-dash-cols { grid-template-columns: 1fr; } }

/* Cards, Widgets & Tables */
.vp-card, .adm-card { background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 12px; padding: 1.15rem; margin-bottom: 1.15rem; box-shadow: var(--vp-shadow); overflow-x: auto; }
.vp-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr)); gap: 0.9rem; margin-bottom: 1.15rem; }
.vp-stat { background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 12px; padding: 1rem 1.15rem; box-shadow: var(--vp-shadow); }
.vp-stat-num { font-size: 1.65rem; font-weight: 600; color: var(--vp-accent); letter-spacing: -0.025em; font-variant-numeric: tabular-nums; }
.vp-stat-label { font-size: 0.78rem; color: var(--vp-muted); margin-top: 0.2rem; }
.dash-widgets { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: 1.15rem; }
.widget-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; padding-bottom: 0.62rem; margin-bottom: 0.85rem; border-bottom: 1px solid var(--vp-border); font-weight: 600; font-size: 0.94rem; }

.vp-toolbar, .adm-toolbar { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; justify-content: space-between; margin-bottom: 0.9rem; }
.vp-subtabs { display: flex; flex-wrap: wrap; gap: 0.25rem; border-bottom: 1px solid var(--vp-border); margin-bottom: 1.15rem; }
.vp-subtabs a { padding: 0.5rem 0.9rem; color: var(--vp-muted); font-weight: 500; border-bottom: 2px solid transparent; margin-bottom: -1px; }
.vp-subtabs a.active { color: var(--vp-accent); border-bottom-color: var(--vp-accent); font-weight: 600; }

.vp-table-scroll { width: 100%; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; border: 1px solid var(--vp-border); border-radius: 10px; background: var(--vp-surface); box-shadow: var(--vp-shadow); }
.vp-table-scroll > table.vp-table, .vp-table-scroll > table.adm-table { border: none; border-radius: 0; box-shadow: none; }
.vp-card .vp-table-scroll { border: none; border-radius: 0; box-shadow: none; background: transparent; }
table.vp-table, table.adm-table { width: 100%; border-collapse: collapse; background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 10px; overflow: hidden; box-shadow: var(--vp-shadow); }
.vp-table th, .vp-table td, .adm-table th, .adm-table td { padding: 0.65rem 0.85rem; border-bottom: 1px solid var(--vp-border); text-align: start; font-size: 0.84rem; vertical-align: top; }
.vp-table th, .adm-table th { background: var(--vp-surface-2); font-weight: 600; color: var(--vp-muted); font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.04em; }
.vp-table tbody tr:hover { background: rgba(16,185,129,0.03); }
.row-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; margin-top: 0.32rem; font-size: 0.76rem; opacity: 0.3; transition: opacity 0.12s; }
.vp-table tbody tr:hover .row-actions, .vp-table tbody tr:focus-within .row-actions { opacity: 1; }
@media (hover: none) { .row-actions { opacity: 1; } }
.row-act-link, .row-act-btn { background: none; border: none; padding: 0; color: var(--vp-accent); font: inherit; font-size: 0.76rem; font-weight: 500; cursor: pointer; text-decoration: none; }
.row-act-link:hover, .row-act-btn:hover { text-decoration: underline; }
.row-act-btn.danger { color: var(--vp-danger); }
.row-act-sep { color: var(--vp-border); user-select: none; }
.seo-cell { min-width: 170px; font-size: 0.78rem; line-height: 1.5; }
.seo-score-pill { display: inline-flex; align-items: center; font-weight: 600; font-size: 0.76rem; padding: 0.14rem 0.52rem; border-radius: 6px; margin-bottom: 0.25rem; }
.seo-meta-line { color: var(--vp-muted); font-size: 0.74rem; }
.qe-panel-row td { background: var(--vp-surface-2); padding: 1rem 1.15rem !important; border-bottom: 2px solid var(--vp-accent); }
.qe-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1rem; margin-top: 0.65rem; }
.qe-check-box { max-height: 130px; overflow-y: auto; border: 1px solid var(--vp-border); border-radius: 7px; padding: 0.45rem 0.6rem; background: var(--vp-surface); }
.qe-check-box label { display: flex; align-items: center; gap: 0.4rem; font-weight: 400; color: var(--vp-text); margin-bottom: 0.28rem; font-size: 0.8rem; }
.bulk-edit-panel { display: none; background: var(--vp-surface-2); border: 1px solid var(--vp-accent); border-radius: 10px; padding: 1rem; margin-bottom: 0.9rem; }
.bulk-edit-panel.open { display: block; }
.vp-pager { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.85rem; font-size: 0.8rem; color: var(--vp-muted); }

.btn { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.46rem 0.88rem; border-radius: 8px; border: 1px solid var(--vp-border); background: var(--vp-surface); color: var(--vp-text); cursor: pointer; font-size: 0.84rem; font-weight: 500; font-family: inherit; transition: all 0.12s; }
.btn:hover { border-color: var(--vp-accent); text-decoration: none; }
.btn-primary { background: var(--vp-accent); color: var(--vp-accent-fg); border-color: var(--vp-accent); font-weight: 600; }
.btn-primary:hover { filter: brightness(1.08); }
.btn-danger { background: var(--vp-danger); color: #fff; border-color: var(--vp-danger); }
.btn-sm { padding: 0.3rem 0.62rem; font-size: 0.78rem; border-radius: 7px; }
.badge { display: inline-flex; align-items: center; gap: 0.25rem; padding: 0.16rem 0.54rem; border-radius: 999px; font-size: 0.74rem; font-weight: 500; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.badge-ok { background: rgba(16,185,129,0.14); color: #047857; border-color: rgba(16,185,129,0.3); }
.badge-warn { background: rgba(245,158,11,0.14); color: #b45309; border-color: rgba(245,158,11,0.3); }
.badge-bad { background: rgba(239,68,68,0.14); color: #dc2626; border-color: rgba(239,68,68,0.3); }
[data-adm-theme="dark"] .badge-ok { color: #34d399; }
[data-adm-theme="dark"] .badge-warn { color: #fbbf24; }
[data-adm-theme="dark"] .badge-bad { color: #f87171; }

input[type="text"], input[type="email"], input[type="password"], input[type="url"], input[type="search"], input[type="number"], input[type="datetime-local"], select, textarea {
  width: 100%; max-width: 100%; box-sizing: border-box; padding: 0.5rem 0.72rem; border: 1px solid var(--vp-border); border-radius: 8px; font-family: inherit; font-size: 0.86rem; background: var(--vp-surface); color: var(--vp-text);
}
input[type="file"] { max-width: 100%; }
textarea { resize: vertical; }
.form-row { margin-bottom: 0.85rem; min-width: 0; }
.form-row label { display: block; font-size: 0.78rem; font-weight: 500; margin-bottom: 0.32rem; color: var(--vp-muted); }
.split-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 1.15rem; align-items: start; }
.split-2 > *, .dash-widgets > .vp-card { min-width: 0; }
.vp-grid-2-sm { display: grid; grid-template-columns: 1fr 1fr; gap: 0.65rem; }
.vp-grid-2-sm.gap-sm { gap: 0.5rem; }
.vp-grid-2-sm.gap-xs { gap: 0.3rem; }
.vp-grid-2-sm > div, .vp-grid-2-sm > label { min-width: 0; }
.vp-scheme-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; }
.vp-social-row { display: grid; grid-template-columns: 1fr 2fr auto; gap: 0.5rem; align-items: center; }
.vp-social-row > input { min-width: 0; }
@media (max-width: 768px) {
  .vp-grid-2-sm { grid-template-columns: 1fr; }
  .split-2, .split-2-even { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 640px) {
  .vp-adminbar { padding: 0 0.45rem; gap: 0.2rem; max-width: 100%; }
  .vp-ab-left, .vp-ab-right { gap: 0.15rem; }
  .vp-ab-item { padding: 0.28rem 0.4rem; gap: 0.25rem; font-size: 0.78rem; }
  .vp-ab-zoom { display: none; }
  .vp-ab-right > .vp-ab-drop:last-child > .vp-ab-item { display: inline-flex; max-width: 112px; }
  .vp-ab-right > .vp-ab-drop:last-child > .vp-ab-item > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .vp-page-head { padding: 0.85rem 0.75rem 0; }
  .vp-content { padding: 0.9rem 0.75rem 2rem; }
  .vp-social-row { grid-template-columns: 1fr; }
  .vp-social-row .social-remove-btn { justify-self: start; }
}
@media (max-width: 520px) {
  .vp-scheme-grid { grid-template-columns: 1fr; }
}
@media (max-width: 440px) {
  .vp-ab-left .vp-ab-drop > .vp-ab-item span { display: none; }
}

/* Modern Viewport-Locked Gutenberg-Style Editor (Sticky Topbar, Left Inserter, Format Bar & Right Inspector) */
.g-shell {
  display: flex; flex-direction: column;
  height: calc(100vh - var(--vp-bar-h) - 5.1rem);
  height: calc(100dvh - var(--vp-bar-h) - 5.1rem);
  min-height: 600px;
  border: 1px solid var(--vp-border); border-radius: 14px;
  background: var(--vp-surface); overflow: hidden;
  box-shadow: 0 10px 32px rgba(15,23,42,0.06);
}
.g-shell.vp-fullscreen { position: fixed; inset: 0; z-index: 220; border-radius: 0; border: none; height: 100vh; height: 100dvh; }
.g-topbar {
  flex-shrink: 0; z-index: 25;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 0.55rem; padding: 0.62rem 1rem;
  background: var(--vp-surface); border-bottom: 1px solid var(--vp-border);
}
.g-topbar-group { display: flex; align-items: center; gap: 0.42rem; flex-wrap: wrap; min-width: 0; }
.g-lang-tabs { display: flex; align-items: center; gap: 0.25rem; flex-wrap: wrap; margin-inline-start: 0.35rem; }
.vp-vp-group { display: inline-flex; border: 1px solid var(--vp-border); border-radius: 8px; overflow: hidden; background: var(--vp-surface-2); padding: 2px; gap: 2px; }
.vp-vp-group button { border: none; border-radius: 6px; width: 32px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center; background: transparent; color: var(--vp-muted); cursor: pointer; font-weight: 500; font-family: inherit; transition: background 0.14s, color 0.14s; }
.vp-vp-group button:hover { color: var(--vp-text); background: var(--vp-surface); }
.vp-vp-group button.active { background: var(--vp-accent); color: var(--vp-accent-fg); }
.g-topbar .ed-icon-btn { width: 32px; height: 32px; padding: 0; justify-content: center; }
.featured-img-box { border: 1px dashed var(--vp-border); border-radius: 10px; padding: 0.65rem; background: var(--vp-surface-2); text-align: center; }
.featured-img-box img { width: 100%; max-height: 155px; object-fit: cover; border-radius: 8px; display: block; margin-bottom: 0.55rem; }
.g-workspace { flex: 1; min-height: 0; display: flex; overflow: hidden; position: relative; }
.g-inserter, .g-outline {
  width: 276px; height: 100%;
  border-inline-end: 1px solid var(--vp-border); background: var(--vp-surface);
  padding: 0.9rem; overflow-y: auto; scrollbar-width: thin;
  display: none; flex-shrink: 0;
}
.g-inserter.open, .g-outline.open { display: block; }
.g-inserter-tabs { display: flex; gap: 0.25rem; margin: 0.55rem 0 0.8rem; padding: 3px; border-radius: 9px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.g-inserter-tabs button { flex: 1; background: transparent; border: none; border-radius: 6px; padding: 0.38rem 0.25rem; font-size: 0.78rem; font-weight: 600; color: var(--vp-muted); cursor: pointer; font-family: inherit; transition: background 0.14s, color 0.14s; }
.g-inserter-tabs button.active { background: var(--vp-surface); color: var(--vp-accent); box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
.g-block-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-bottom: 0.95rem; }
.g-block-btn { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.35rem; padding: 0.68rem 0.45rem; border: 1px solid var(--vp-border); border-radius: 10px; background: var(--vp-surface-2); color: var(--vp-text); cursor: grab; font-size: 0.76rem; font-weight: 600; font-family: inherit; text-align: center; transition: transform 0.12s, border-color 0.14s, background 0.14s, color 0.14s; }
.g-block-btn:hover { border-color: var(--vp-accent); background: var(--vp-accent-soft); color: var(--vp-accent); transform: translateY(-1px); }
.g-pattern-card { width: 100%; text-align: start; padding: 0.7rem 0.8rem; margin-bottom: 0.55rem; border: 1px solid var(--vp-border); border-radius: 10px; background: var(--vp-surface-2); color: var(--vp-text); cursor: grab; font-family: inherit; display: block; transition: border-color 0.14s, background 0.14s; }
.g-pattern-card:hover { border-color: var(--vp-accent); background: var(--vp-accent-soft); }
.g-pattern-card strong { display: block; font-size: 0.82rem; margin-bottom: 0.18rem; }
.g-pattern-card span { display: block; font-size: 0.74rem; color: var(--vp-muted); }
.g-inserter-media-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.48rem; margin-bottom: 0.7rem; }
.g-inserter-media-grid img { width: 100%; height: 76px; object-fit: cover; border-radius: 8px; border: 1px solid var(--vp-border); cursor: pointer; display: block; transition: border-color 0.14s, transform 0.12s; }
.g-inserter-media-grid img:hover { border-color: var(--vp-accent); transform: scale(1.02); }
.g-outline-item { display: flex; align-items: center; justify-content: space-between; gap: 0.35rem; padding: 0.44rem 0.55rem; border-radius: 8px; border: 1px solid transparent; font-size: 0.8rem; cursor: pointer; margin-bottom: 0.28rem; background: var(--vp-surface-2); }
.g-outline-item:hover, .g-outline-item.active { border-color: var(--vp-accent); background: var(--vp-accent-soft); }
.g-outline-tag { font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 0.12rem 0.38rem; border-radius: 5px; background: var(--vp-surface); border: 1px solid var(--vp-border); color: var(--vp-accent); flex-shrink: 0; }
.g-outline-label { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.g-outline-acts { display: flex; gap: 0.18rem; flex-shrink: 0; }
.g-outline-acts button { background: var(--vp-surface); border: 1px solid var(--vp-border); color: var(--vp-text); border-radius: 5px; padding: 0.12rem 0.35rem; font-size: 11px; cursor: pointer; }
.g-outline-acts button:hover { border-color: var(--vp-accent); color: var(--vp-accent); }
.g-canvas-wrap { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; overflow: hidden; background: var(--vp-bg); position: relative; }
.g-formatbar {
  flex-shrink: 0; z-index: 20;
  display: flex; flex-wrap: wrap; gap: 0.28rem;
  padding: 0.48rem 0.9rem;
  background: var(--vp-surface); border-bottom: 1px solid var(--vp-border);
  align-items: center;
}
.g-canvas {
  flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: thin;
  padding: 1.75rem 2.25rem 4.5rem; width: 100%;
  transition: max-width 0.18s ease; position: relative;
}
.g-canvas .lang-panel, .g-canvas .g-block-toolbar, .g-canvas .vp-popover-bar { max-width: 780px; margin-inline: auto; }
.g-canvas.vp-vp-tablet .lang-panel { max-width: 680px; padding: 1.25rem; border: 1px dashed var(--vp-border); background: var(--vp-surface); border-radius: 14px; }
.g-canvas.vp-vp-mobile .lang-panel { max-width: 390px; padding: 1rem; border: 2px solid var(--vp-border); background: var(--vp-surface); border-radius: 20px; }
.g-block-toolbar { display: none; position: sticky; top: 0; z-index: 18; align-items: center; gap: 0.28rem; flex-wrap: wrap; padding: 0.34rem 0.55rem; background: var(--vp-surface); border: 1px solid var(--vp-accent); border-radius: 10px; box-shadow: 0 8px 22px rgba(0,0,0,0.12); margin-bottom: 0.65rem; font-size: 0.78rem; }
.g-block-toolbar.open { display: flex; }
.g-slash-menu { display: none; position: fixed; z-index: 240; min-width: 248px; max-height: 270px; overflow-y: auto; background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 12px; box-shadow: 0 16px 36px rgba(0,0,0,0.22); padding: 0.38rem; }
.g-slash-menu.open { display: block; }
.g-slash-item { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 0.48rem 0.65rem; border: none; background: transparent; color: var(--vp-text); font-family: inherit; font-size: 0.82rem; font-weight: 600; border-radius: 7px; cursor: pointer; text-align: start; }
.g-slash-item span { font-size: 0.74rem; color: var(--vp-muted); font-weight: 400; }
.g-slash-item:hover, .g-slash-item.active { background: var(--vp-accent-soft); color: var(--vp-accent); }
.g-surface.vp-canvas-dragover { border-color: var(--vp-accent); box-shadow: 0 0 0 3px var(--vp-accent-soft); }
.vp-serp-box { min-width: 0; max-width: 100%; overflow: hidden; padding: 0.7rem 0.8rem; border: 1px solid var(--vp-border); border-radius: 8px; background: var(--vp-surface-2); margin-bottom: 0.85rem; }
.vp-serp-url { font-size: 11px; color: var(--vp-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vp-serp-title { font-size: 14px; font-weight: 700; color: #1a56db; margin: 0.15rem 0; line-height: 1.3; overflow-wrap: anywhere; word-break: break-word; }
[data-adm-theme="dark"] .vp-serp-title { color: #60a5fa; }
.vp-serp-desc { font-size: 11.8px; color: var(--vp-muted); line-height: 1.45; overflow-wrap: anywhere; word-break: break-word; }
.vp-rev-card { border: 1px solid var(--vp-border); border-radius: 8px; padding: 0.65rem; background: var(--vp-surface-2); margin-bottom: 0.55rem; font-size: 12px; }
.vp-rev-card-title { font-weight: 700; margin-bottom: 0.2rem; }
.vp-rev-card-meta { font-size: 11px; color: var(--vp-muted); margin-bottom: 0.4rem; }
.vp-rev-card-snip { font-size: 11.5px; color: var(--vp-muted); background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 5px; padding: 0.4rem; margin-bottom: 0.45rem; max-height: 70px; overflow: hidden; }

/* Editorial Calendar (Month & Agenda) */
.cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); min-width: 620px; border: 1px solid var(--vp-border); border-radius: 10px; overflow: hidden; background: var(--vp-surface); }
.vp-table-scroll > .cal-grid { border: none; border-radius: 0; }
.cal-dow { padding: 0.5rem 0.65rem; font-size: 11.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--vp-muted); background: var(--vp-surface-2); border-bottom: 1px solid var(--vp-border); text-align: center; }
.cal-cell { min-height: 118px; padding: 0.45rem 0.5rem; border-inline-end: 1px solid var(--vp-border); border-bottom: 1px solid var(--vp-border); background: var(--vp-surface); display: flex; flex-direction: column; gap: 0.25rem; }
.cal-cell.cal-out { background: var(--vp-bg); opacity: 0.55; }
.cal-day-num { display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: var(--vp-muted); align-self: flex-end; width: 24px; height: 24px; border-radius: 999px; }
.cal-day-num.today { background: var(--vp-danger); color: #fff; }
.cal-evt { display: flex; align-items: center; justify-content: space-between; gap: 0.3rem; font-size: 11.5px; padding: 0.22rem 0.4rem; border-radius: 5px; background: var(--vp-surface-2); border-inline-start: 3px solid var(--vp-accent); color: var(--vp-text); text-decoration: none; }
.cal-evt:hover { background: var(--vp-accent-soft); text-decoration: none; }
.cal-evt.draft { border-inline-start-color: var(--vp-muted); }
.cal-evt.scheduled { border-inline-start-color: #f59e0b; }
.cal-evt-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
.cal-evt-time { font-size: 10.5px; color: var(--vp-muted); flex-shrink: 0; }
.agenda-day { margin-bottom: 1.15rem; }
.agenda-day-head { display: flex; align-items: center; gap: 0.5rem; font-size: 13px; font-weight: 700; padding-bottom: 0.4rem; border-bottom: 1px solid var(--vp-border); margin-bottom: 0.45rem; }
.agenda-row { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.5rem 0.65rem; border-radius: 7px; border: 1px solid var(--vp-border); background: var(--vp-surface); margin-bottom: 0.35rem; font-size: 13px; }
.agenda-row:hover { border-color: var(--vp-accent); }
.section-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(290px, 100%), 1fr)); gap: 1rem; }
.section-card { background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 10px; padding: 1rem 1.1rem; display: flex; flex-direction: column; gap: 0.55rem; box-shadow: var(--vp-shadow); }
.section-card:hover { border-color: var(--vp-accent); }
.section-tags { display: flex; flex-wrap: wrap; gap: 0.3rem; }

/* Slide-Over Drawer (Users Pro), Widgets Drag-Drop & Settings Hub */
.vp-drawer-backdrop { position: fixed; inset: 0; background: rgba(9,9,11,0.58); display: none; justify-content: flex-end; z-index: 260; backdrop-filter: blur(3px); }
.vp-drawer-backdrop.open { display: flex; }
.vp-drawer { width: 100%; max-width: 440px; height: 100vh; background: var(--vp-surface); color: var(--vp-text); border-inline-start: 1px solid var(--vp-border); display: flex; flex-direction: column; box-shadow: -12px 0 40px rgba(0,0,0,0.35); }
[dir="rtl"] .vp-drawer { box-shadow: 12px 0 40px rgba(0,0,0,0.35); }
.vp-drawer-head { display: flex; align-items: center; justify-content: space-between; padding: 1rem 1.25rem; border-bottom: 1px solid var(--vp-border); }
.vp-drawer-body { flex: 1; overflow-y: auto; padding: 1.2rem 1.25rem; }
.vp-drawer-foot { display: flex; align-items: center; justify-content: space-between; gap: 0.6rem; padding: 0.9rem 1.25rem; border-top: 1px solid var(--vp-border); background: var(--vp-surface-2); }
.vp-avatar { width: 34px; height: 34px; border-radius: 999px; background: var(--vp-accent-soft); color: var(--vp-accent); border: 1px solid var(--vp-border); display: inline-flex; align-items: center; justify-content: center; font-weight: 600; font-size: 12px; flex-shrink: 0; }
.widget-palette-item { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.65rem 0.75rem; border: 1px solid var(--vp-border); border-radius: 8px; background: var(--vp-surface-2); margin-bottom: 0.45rem; cursor: grab; }
.widget-palette-item:hover { border-color: var(--vp-accent); }
.widget-area-card { background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 10px; padding: 1rem; margin-bottom: 1rem; box-shadow: var(--vp-shadow); transition: border-color 0.15s, box-shadow 0.15s; }
.widget-area-card.dragover { border-color: var(--vp-accent); box-shadow: 0 0 0 3px var(--vp-accent-soft); }
.widget-slot { display: flex; flex-direction: column; gap: 0.45rem; border: 1px solid var(--vp-border); border-radius: 9px; background: var(--vp-surface-2); padding: 0.7rem 0.8rem; margin-bottom: 0.55rem; }
.settings-hub-group { margin-bottom: 1.4rem; }
.settings-hub-group h4 { margin: 0 0 0.55rem; font-size: 0.76rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--vp-muted); }
.settings-hub-card { display: flex; align-items: center; justify-content: space-between; gap: 0.85rem; padding: 0.88rem 1.05rem; border: 1px solid var(--vp-border); border-radius: 11px; background: var(--vp-surface); color: var(--vp-text); text-decoration: none; margin-bottom: 0.5rem; transition: border-color 0.14s, background 0.14s, transform 0.12s; }
.settings-hub-card:hover { border-color: var(--vp-accent); background: var(--vp-surface-2); text-decoration: none; transform: translateY(-1px); }
.settings-hub-card strong { display: block; font-size: 0.88rem; margin-bottom: 0.12rem; }
.settings-hub-card span { display: block; font-size: 0.78rem; color: var(--vp-muted); }
@media (max-width: 780px) { .cal-cell { min-height: 76px; padding: 0.3rem; } .cal-evt-time { display: none; } }
.g-surface { min-height: 440px; padding: 1.75rem 2rem; background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 14px; outline: none; line-height: 1.82; font-size: 1.02rem; overflow-wrap: break-word; overflow-x: hidden; max-width: 100%; box-shadow: 0 2px 14px rgba(15,23,42,0.03); transition: border-color 0.15s, box-shadow 0.15s; }
.g-surface:focus { border-color: color-mix(in srgb, var(--vp-accent) 55%, var(--vp-border)); box-shadow: 0 0 0 3px var(--vp-accent-soft); }
.g-surface table { display: block; width: 100%; max-width: 100%; overflow-x: auto; border-collapse: collapse; margin: 1rem 0; }
.g-surface img, .ed-preview img { max-width: 100%; height: auto; display: block; border-radius: 10px; cursor: pointer; }
.g-surface img.vp-img-selected { outline: 3px solid var(--vp-accent); outline-offset: 2px; }
.g-surface figure, .ed-preview figure { margin: 1.25rem 0; max-width: 100%; overflow: hidden; }
.g-surface figure img, .ed-preview figure img { margin-inline: auto; }
.g-surface figure.vp-align-left img, .ed-preview figure.vp-align-left img { margin-inline: 0 auto; }
.g-surface figure.vp-align-right img, .ed-preview figure.vp-align-right img { margin-inline: auto 0; }
.g-surface figcaption, .ed-preview figcaption { font-size: 0.8rem; color: var(--vp-muted); text-align: center; margin-top: 0.4rem; }
.g-surface .vp-font-serif { font-family: Georgia, 'Times New Roman', serif; }
.g-surface .vp-font-sans { font-family: system-ui, -apple-system, sans-serif; }
.g-surface .vp-font-arabic { font-family: 'Noto Naskh Arabic', 'Amiri', Tahoma, serif; }
.g-surface .vp-font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.g-surface .vp-size-sm { font-size: 0.85rem; }
.g-surface .vp-size-md { font-size: 1.15rem; }
.g-surface .vp-size-lg { font-size: 1.4rem; }
.g-surface .vp-size-xl { font-size: 1.85rem; }
.g-surface .vp-img-sm { width: 35%; max-width: 100%; }
.g-surface .vp-img-md { width: 65%; max-width: 100%; }
.g-surface .vp-img-full { width: 100%; max-width: 100%; }
.vp-ed-title-input { width: 100%; font-size: 1.9rem; font-weight: 600; letter-spacing: -0.025em; line-height: 1.25; border: none; background: transparent; padding: 0.45rem 0; margin-bottom: 0.35rem; outline: none; resize: none; overflow: hidden; color: var(--vp-text); font-family: inherit; }
.vp-popover-bar { display: none; position: sticky; top: 8px; z-index: 35; background: var(--vp-surface); border: 1px solid var(--vp-accent); border-radius: 10px; padding: 0.55rem 0.72rem; box-shadow: 0 12px 28px rgba(0,0,0,0.16); gap: 0.45rem; align-items: center; flex-wrap: wrap; margin-bottom: 0.65rem; }
.vp-popover-bar.open { display: flex; }
.vp-img-crop-stage { position: relative; display: inline-block; max-width: 100%; user-select: none; touch-action: none; background: repeating-conic-gradient(#e5e7eb 0% 25%, #f8fafc 0% 50%) 50% / 16px 16px; border-radius: 8px; overflow: hidden; border: 1px solid var(--vp-border); }
[data-adm-theme="dark"] .vp-img-crop-stage { background: repeating-conic-gradient(#1f2937 0% 25%, #111827 0% 50%) 50% / 16px 16px; }
.vp-img-crop-stage canvas { display: block; max-width: 100%; max-height: 440px; }
.vp-crop-rect { position: absolute; border: 2px solid #10b981; box-shadow: 0 0 0 9999px rgba(9, 9, 11, 0.52); cursor: move; box-sizing: border-box; }
.vp-crop-handle { position: absolute; width: 12px; height: 12px; background: #10b981; border: 2px solid #fff; border-radius: 2px; right: -6px; bottom: -6px; cursor: nwse-resize; }
.vp-save-banner { display: none; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; padding: 0.65rem 1rem; margin: 0 0.85rem 0.65rem; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 9px; font-size: 0.84rem; color: var(--vp-text); }
.vp-save-banner.open { display: flex; }
.vp-save-banner a { color: var(--vp-accent); font-weight: 700; text-decoration: none; }
.vp-save-banner a:hover { text-decoration: underline; }
.g-surface blockquote { border-inline-start: 3px solid var(--vp-accent); padding: 0.65rem 1rem; background: var(--vp-surface-2); margin: 1rem 0; border-start-end-radius: 8px; border-end-end-radius: 8px; }
.g-surface pre { background: #141418; color: #e4e4e7; border: 1px solid var(--vp-border); padding: 0.9rem; border-radius: 10px; overflow-x: auto; font-family: monospace; direction: ltr; text-align: left; }
.g-surface table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
.g-surface td, .g-surface th { border: 1px solid var(--vp-border); padding: 0.55rem 0.7rem; }
.g-surface .vp-align-left { text-align: start; }
.g-surface .vp-align-center { text-align: center; }
.g-surface .vp-align-right { text-align: end; }
.g-surface .vp-embed { position: relative; aspect-ratio: 16 / 9; width: 100%; margin: 1rem 0; border-radius: 10px; overflow: hidden; background: #000; }
.g-surface .vp-embed iframe, .g-surface .vp-embed video { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
.g-surface .vp-callout { padding: 0.9rem 1.05rem; border-inline-start: 4px solid var(--vp-accent); background: var(--vp-surface-2); border-radius: 9px; margin: 1rem 0; }
.g-surface .vp-cols-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 1rem; margin: 1rem 0; }
.g-surface .vp-cols-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.85rem; margin: 1rem 0; }
.g-surface .vp-media-text { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; align-items: center; margin: 1rem 0; }
.g-surface .vp-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 0.6rem; margin: 1rem 0; }
.g-surface .vp-gallery img { width: 100%; height: 130px; object-fit: cover; border-radius: 8px; }
.g-surface .vp-cover { padding: 2rem 1.25rem; border-radius: 12px; background: var(--vp-surface-2); text-align: center; margin: 1rem 0; }
.g-surface .vp-btn { display: inline-block; padding: 0.55rem 1rem; border-radius: 8px; background: var(--vp-accent); color: var(--vp-accent-fg); font-weight: 600; text-decoration: none; }
.g-surface .vp-spacer { height: 2rem; border: 1px dashed var(--vp-border); border-radius: 6px; margin: 0.5rem 0; }
.g-inspector { width: 320px; height: 100%; border-inline-start: 1px solid var(--vp-border); background: var(--vp-surface); padding: 0.95rem 1rem; overflow-y: auto; scrollbar-width: thin; flex-shrink: 0; }
.g-inspector.hidden { display: none; }
.ed-sep { width: 1px; height: 20px; background: var(--vp-border); margin: 0 0.22rem; flex-shrink: 0; }
.ed-btn {
  background: transparent; border: 1px solid transparent; color: var(--vp-text);
  border-radius: 7px; min-width: 34px; height: 34px; padding: 0 0.42rem;
  cursor: pointer; font-size: 0.82rem; font-weight: 500;
  display: inline-flex; align-items: center; justify-content: center; gap: 0.35rem;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
}
.ed-btn:hover { background: var(--vp-surface-2); border-color: var(--vp-border); color: var(--vp-accent); }
.ed-btn.active { background: var(--vp-accent-soft); color: var(--vp-accent); border-color: color-mix(in srgb, var(--vp-accent) 45%, transparent); }
.ed-select { width: auto !important; height: 34px; padding: 0.24rem 0.52rem !important; font-size: 0.8rem !important; border-radius: 7px !important; }
.ed-color { width: 28px; height: 28px; padding: 2px; border: 1px solid var(--vp-border); border-radius: 7px; cursor: pointer; background: var(--vp-surface); }
.g-bubble-menu {
  position: fixed; z-index: 235; display: none; align-items: center; gap: 0.16rem;
  padding: 0.28rem 0.34rem; border-radius: 10px;
  background: #18181b; color: #fafafa; border: 1px solid #2e2e34;
  box-shadow: 0 14px 34px rgba(0,0,0,0.42);
}
.g-bubble-menu.open { display: inline-flex; }
.g-bubble-menu .ed-btn { color: #e4e4e7; min-width: 30px; height: 30px; padding: 0 0.34rem; border-radius: 6px; font-size: 0.76rem; font-weight: 600; }
.g-bubble-menu .ed-btn:hover { background: rgba(255,255,255,0.14); border-color: transparent; color: #fff; }
.g-bubble-menu .ed-sep { background: rgba(255,255,255,0.16); height: 18px; }

.media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 0.85rem; }
.media-tile { background: var(--vp-surface); border: 2px solid var(--vp-border); border-radius: 9px; padding: 0.45rem; cursor: pointer; text-align: center; transition: border-color 0.12s, box-shadow 0.12s; }
.media-tile:hover { border-color: var(--vp-accent); }
.media-tile.selected { border-color: var(--vp-accent); box-shadow: 0 0 0 3px var(--vp-accent-soft); }
.media-tile img { width: 100%; height: 108px; object-fit: cover; border-radius: 6px; }
.media-tile-name { font-size: 12px; margin-top: 0.3rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vp-dropzone { border: 2px dashed var(--vp-border); border-radius: 12px; padding: 2.2rem 1.25rem; text-align: center; background: var(--vp-surface-2); transition: border-color 0.15s, background 0.15s; cursor: pointer; }
.vp-dropzone.dragover { border-color: var(--vp-accent); background: var(--vp-accent-soft); }
.media-modal-box { max-width: 1060px; padding: 0; overflow: hidden; display: flex; flex-direction: column; max-height: 90vh; }
.media-modal-head { display: flex; flex-direction: column; padding: 0.9rem 1.25rem 0; border-bottom: 1px solid var(--vp-border); gap: 0.35rem; }
.media-modal-body { flex: 1; overflow-y: auto; padding: 1.15rem 1.25rem; min-height: 360px; }
.media-lib-split { display: grid; grid-template-columns: 1fr 290px; gap: 1.1rem; align-items: start; }
.media-side-pane { background: var(--vp-surface-2); border: 1px solid var(--vp-border); border-radius: 10px; padding: 0.9rem; font-size: 12.5px; }
.media-side-pane img { width: 100%; max-width: 100%; max-height: 170px; height: auto; object-fit: contain; border-radius: 7px; background: var(--vp-surface); border: 1px solid var(--vp-border); margin-bottom: 0.65rem; display: block; }
#mm-preview { width: 100%; overflow: hidden; border-radius: 8px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); display: flex; align-items: center; justify-content: center; }
#mm-preview:empty { display: none; }
#mm-preview img, #mm-preview video { display: block; width: 100%; max-width: 100%; max-height: 240px; height: auto; object-fit: contain; border-radius: 7px; }
#mm-file-name { overflow-wrap: anywhere; }
.media-modal-foot { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.8rem 1.25rem; border-top: 1px solid var(--vp-border); background: var(--vp-surface-2); }
.usage-list { list-style: none; margin: 0.35rem 0 0; padding: 0; font-size: 12px; }
.usage-list li { display: flex; align-items: center; justify-content: space-between; gap: 0.4rem; padding: 0.25rem 0; border-bottom: 1px solid var(--vp-border); }
@media (max-width: 780px) { .media-lib-split { grid-template-columns: 1fr; } }

.modal-backdrop { position: fixed; inset: 0; background: rgba(9,9,11,0.72); display: none; align-items: center; justify-content: center; z-index: 250; padding: 1rem; backdrop-filter: blur(4px); }
.modal-backdrop.open { display: flex; }
.modal-box { background: var(--vp-surface); color: var(--vp-text); border: 1px solid var(--vp-border); border-radius: 12px; max-width: 880px; width: 100%; max-height: 90vh; overflow-y: auto; padding: 1.4rem; }
#adm-toast { position: fixed; bottom: 20px; inset-inline-end: 20px; background: #09090b; color: #fff; border: 1px solid #27272a; padding: 0.7rem 1.05rem; border-radius: 9px; font-size: 13px; font-weight: 600; box-shadow: 0 10px 30px rgba(0,0,0,0.35); display: none; z-index: 300; align-items: center; gap: 0.75rem; max-width: min(460px, calc(100vw - 32px)); }
#adm-toast a { color: #34d399; text-decoration: underline; font-weight: 700; white-space: nowrap; }

.mobile-menu-btn { display: none; }
.split-2-even { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
@media (max-width: 1180px) {
  .g-inserter, .g-outline { width: 236px; }
  .g-inspector { width: 268px; }
  .g-canvas { padding: 1.25rem 1.25rem 3.5rem; }
}
@media (max-width: 960px) {
  .split-2, .split-2-even, .dash-widgets { grid-template-columns: minmax(0, 1fr); }
  .mobile-menu-btn { display: inline-flex; }
  .vp-sidebar { position: fixed; inset-inline-start: 0; top: var(--vp-bar-h); bottom: 0; height: auto; width: 256px !important; transform: translateX(-100%); }
  .vp-sidebar:not(.mobile-open) { visibility: hidden; }
  #sidebar-collapse-btn { display: none; }
  [dir="rtl"] .vp-sidebar { transform: translateX(100%); }
  .vp-sidebar.mobile-open, [dir="rtl"] .vp-sidebar.mobile-open { transform: translateX(0); box-shadow: 0 0 40px rgba(0,0,0,0.6); visibility: visible; }
  .vp-sidebar.mobile-open .vp-label, .vp-sidebar.mobile-open .vp-caret { display: inline !important; }
  .vp-sidebar.collapsed.mobile-open .vp-nav { overflow-y: auto !important; padding: 0 0.55rem; }
  .vp-sidebar.collapsed.mobile-open .vp-nav-link, .vp-sidebar.collapsed.mobile-open .vp-acc-btn { justify-content: space-between; padding: 0.52rem 0.72rem; }
  .vp-sidebar.collapsed.mobile-open .vp-acc-group.open > .vp-acc-panel { display: block !important; position: static; width: auto; background: transparent; border: none; box-shadow: none; padding: 0; padding-inline-start: 1.85rem; }
  .g-shell { height: auto; min-height: 0; overflow: visible; }
  .g-workspace { flex-direction: column; overflow: visible; }
  .g-inserter, .g-outline, .g-inspector { width: 100%; height: auto; max-height: 460px; border: none; border-bottom: 1px solid var(--vp-border); }
  .g-canvas-wrap, .g-canvas { height: auto; overflow: visible; }
  .g-canvas { padding: 1rem; }
  .hide-mobile { display: none !important; }
}
@media (max-width: 640px) {
  .modal-backdrop { padding: 0.5rem; }
  .modal-box { padding: 1rem; }
  .g-insp-tabs { flex-wrap: wrap !important; }
  .vp-spark-head { flex-direction: column; align-items: flex-start; gap: 0.35rem; }
}

/* Lot 5A: Auth, Setup Wizard & Welcome Modal */
.vp-auth-body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 1.5rem 1rem; background: radial-gradient(circle at 20% 10%, rgba(16,185,129,0.16), transparent 45%), radial-gradient(circle at 85% 90%, rgba(16,185,129,0.12), transparent 40%), #061311; color: #f4f4f5; }
.vp-auth-topbar { width: 100%; max-width: 540px; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin-bottom: 1rem; }
.vp-auth-brand { display: inline-flex; align-items: center; gap: 0.5rem; font-weight: 800; font-size: 16px; color: #fff; letter-spacing: -0.02em; }
.vp-auth-brand .vp-ico { color: #10b981; width: 20px; height: 20px; }
.vp-auth-lang { display: inline-flex; align-items: center; gap: 0.4rem; }
.vp-auth-lang select { width: auto; min-width: 132px; background: #0c1f1c; color: #e4e4e7; border: 1px solid #1e3a34; border-radius: 8px; padding: 0.35rem 0.6rem; font-size: 12.5px; }
.vp-auth-card { width: 100%; max-width: 540px; background: #0b1b18; border: 1px solid #1b3832; border-radius: 14px; padding: 1.65rem; box-shadow: 0 24px 60px rgba(0,0,0,0.55); color: #f4f4f5; }
.vp-auth-card.login-only { max-width: 420px; }
.vp-auth-card label { color: #a1b5b0; }
.vp-auth-card input, .vp-auth-card select { background: #061311; color: #f4f4f5; border-color: #1e3a34; }
.vp-auth-card input:focus, .vp-auth-card select:focus { outline: none; border-color: #10b981; box-shadow: 0 0 0 3px rgba(16,185,129,0.18); }
.vp-auth-hero { display: flex; align-items: center; gap: 0.9rem; margin-bottom: 1.15rem; }
.vp-auth-hero img { width: 64px; height: 64px; object-fit: contain; flex-shrink: 0; filter: drop-shadow(0 8px 18px rgba(16,185,129,0.28)); }
.vp-auth-hero h1 { margin: 0 0 0.2rem; font-size: 1.25rem; font-weight: 800; color: #fff; }
.vp-auth-hero p { margin: 0; font-size: 12.5px; color: #9ca3af; }
.vp-stepper { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 1.25rem; padding-bottom: 0.9rem; border-bottom: 1px solid #17302b; }
.vp-step-pill { display: inline-flex; align-items: center; gap: 0.42rem; font-size: 12px; font-weight: 700; color: #718580; }
.vp-step-pill .vp-step-num { width: 22px; height: 22px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid #264840; background: #061311; font-size: 11px; }
.vp-step-pill.active { color: #fff; }
.vp-step-pill.active .vp-step-num { background: #10b981; border-color: #10b981; color: #052e16; }
.vp-step-pill.done { color: #34d399; }
.vp-step-pill.done .vp-step-num { background: rgba(16,185,129,0.2); border-color: #10b981; color: #34d399; }
.vp-step-line { flex: 1; height: 1px; background: #17302b; }
.vp-wiz-panel { display: none; }
.vp-wiz-panel.active { display: block; }
.vp-mode-cards { display: grid; gap: 0.55rem; margin-top: 0.35rem; }
.vp-mode-card { display: flex; align-items: flex-start; gap: 0.7rem; padding: 0.72rem 0.85rem; border: 1px solid #1e3a34; border-radius: 10px; background: #061311; cursor: pointer; transition: border-color 0.14s, background 0.14s; }
.vp-mode-card:hover { border-color: #10b981; }
.vp-mode-card.selected { border-color: #10b981; background: rgba(16,185,129,0.09); }
.vp-mode-card.vp-mode-card-locked { cursor: default; pointer-events: none; border-color: rgba(16,185,129,0.55); background: rgba(16,185,129,0.11); }
.vp-mode-card-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
.vp-mode-lock-badge { display: inline-flex; align-items: center; gap: 0.28rem; font-size: 11px; font-weight: 500; color: #34d399; background: rgba(16,185,129,0.16); border: 1px solid rgba(16,185,129,0.35); border-radius: 999px; padding: 0.12rem 0.5rem; line-height: 1.3; }
.vp-mode-stats { display: inline-block; font-size: 11.5px; font-weight: 500; color: #a7f3d0; margin-top: 0.25rem; font-variant-numeric: tabular-nums; }
.vp-mode-card input[type="radio"] { width: auto; margin-top: 0.2rem; accent-color: #10b981; }
.vp-mode-card strong { display: block; font-size: 13px; color: #f4f4f5; }
.vp-mode-card span { display: block; font-size: 11.8px; color: #94a3b8; margin-top: 0.12rem; line-height: 1.4; }
.vp-pw-meter { height: 5px; border-radius: 999px; background: #17302b; overflow: hidden; margin-top: 0.4rem; }
.vp-pw-meter > span { display: block; height: 100%; width: 0%; transition: width 0.18s, background 0.18s; }
.vp-pw-hint { font-size: 11.5px; color: #94a3b8; margin-top: 0.25rem; }
.vp-wiz-actions { display: flex; align-items: center; justify-content: space-between; gap: 0.65rem; margin-top: 1.15rem; }
.vp-wiz-summary { background: #061311; border: 1px solid #1e3a34; border-radius: 10px; padding: 0.85rem 1rem; margin-bottom: 1rem; font-size: 12.5px; }
.vp-wiz-summary-row { display: flex; justify-content: space-between; gap: 0.75rem; padding: 0.32rem 0; border-bottom: 1px solid #132824; }
.vp-wiz-summary-row:last-child { border-bottom: none; }
.vp-welcome-box { max-width: 480px; text-align: center; padding: 1.8rem 1.5rem; }
.vp-welcome-box img { width: 96px; height: 96px; object-fit: contain; margin: 0 auto 0.75rem; display: block; }
.vp-auth-divider { display: flex; align-items: center; gap: 0.75rem; margin: 1rem 0; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; }
.vp-auth-divider::before, .vp-auth-divider::after { content: ''; flex: 1; height: 1px; background: #1e3a34; }
.vp-passkey-btn { width: 100%; justify-content: center; background: #0f2924; border: 1px solid #10b981; color: #ecfdf5; padding: 0.58rem 0.9rem; }
.vp-passkey-btn:hover { background: rgba(16,185,129,0.2); border-color: #34d399; }
.vp-recovery-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.45rem; margin: 0.65rem 0; }
.vp-recovery-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; padding: 0.38rem 0.55rem; background: var(--vp-surface-2); border: 1px solid var(--vp-border); border-radius: 6px; text-align: center; letter-spacing: 0.06em; direction: ltr; }

/* Lot 8A-8F 2027 Pro UI Components (Split Live Preview, SEO/GEO Pro, Schema Modal, Form Builder, What's New, Focal Point, Columns) */
.g-live-preview { display: none; width: 46%; min-width: 340px; max-width: 55%; height: 100%; border-inline-start: 1px solid var(--vp-border); background: var(--vp-surface-2); flex-direction: column; flex-shrink: 0; }
.g-live-preview.open { display: flex; }
.g-lp-bar { display: flex; align-items: center; justify-content: space-between; gap: 0.45rem; padding: 0.46rem 0.75rem; background: var(--vp-surface); border-bottom: 1px solid var(--vp-border); flex-wrap: wrap; }
.g-lp-stage { flex: 1; min-height: 0; display: flex; align-items: stretch; justify-content: flex-start; padding: 0.75rem; overflow: auto; }
.g-lp-frame { flex: 0 0 auto; margin-inline: auto; width: 100%; max-width: 100%; height: 100%; border: 1px solid var(--vp-border); border-radius: 10px; background: #fff; box-shadow: 0 8px 24px rgba(0,0,0,0.08); transition: width 0.2s ease; }
.g-lp-frame.lp-mobile { width: 375px; max-width: none; }
.g-lp-frame.lp-tablet { width: 768px; max-width: none; }
.g-lp-frame.lp-desktop { width: 1280px; max-width: none; }
.vp-ed-inline-feat { display: inline-flex; align-items: center; gap: 0.38rem; padding: 0.26rem 0.62rem; margin-bottom: 0.35rem; border-radius: 8px; border: 1px dashed var(--vp-border); background: transparent; color: var(--vp-muted); font-size: 0.78rem; font-weight: 500; cursor: pointer; font-family: inherit; transition: color 0.14s, border-color 0.14s, background 0.14s; }
.vp-ed-inline-feat:hover { color: var(--vp-accent); border-color: var(--vp-accent); background: var(--vp-accent-soft); }
.vp-slug-lock-row { display: flex; align-items: center; gap: 0.38rem; }
.vp-slug-lock-row input[readonly] { background: var(--vp-surface-2); color: var(--vp-muted); cursor: not-allowed; }
.vp-api-pre { margin: 0; padding: 0.8rem; border-radius: 10px; background: #111114; color: #e4e4e7; border: 1px solid var(--vp-border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; line-height: 1.55; max-height: 420px; overflow: auto; direction: ltr; text-align: left; white-space: pre-wrap; word-break: break-word; }

/* Rank Math-Beating SEO & GEO Accordion + Segmented Pixel Bars + Schema Catalog */
.vp-seo-acc { border: 1px solid var(--vp-border); border-radius: 10px; background: var(--vp-surface); margin-bottom: 0.55rem; overflow: hidden; }
.vp-seo-acc-head { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.58rem 0.75rem; background: var(--vp-surface-2); border: none; color: var(--vp-text); font-family: inherit; font-size: 0.82rem; font-weight: 600; cursor: pointer; text-align: start; }
.vp-seo-acc-head:hover { background: color-mix(in srgb, var(--vp-accent-soft) 50%, var(--vp-surface-2)); }
.vp-seo-acc-body { padding: 0.55rem 0.75rem; display: flex; flex-direction: column; gap: 0.42rem; font-size: 0.78rem; }
.vp-seo-acc.collapsed .vp-seo-acc-body { display: none; }
.vp-seo-check { display: flex; align-items: flex-start; gap: 0.48rem; line-height: 1.45; }
.vp-seo-dot { width: 16px; height: 16px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 10px; font-weight: 700; margin-top: 2px; }
.vp-seo-dot.ok { background: rgba(16,185,129,0.16); color: #059669; }
.vp-seo-dot.bad { background: rgba(239,68,68,0.16); color: #dc2626; }
[data-adm-theme="dark"] .vp-seo-dot.ok { color: #34d399; }
[data-adm-theme="dark"] .vp-seo-dot.bad { color: #f87171; }
.vp-seg-bar { display: grid; grid-template-columns: repeat(5, 1fr); gap: 3px; height: 6px; margin-top: 0.3rem; }
.vp-seg-bar span { border-radius: 999px; background: var(--vp-border); transition: background 0.16s; }
.vp-seg-bar.good span.lit { background: #10b981; }
.vp-seg-bar.warn span.lit { background: #f59e0b; }
.vp-seg-bar.bad span.lit { background: #ef4444; }
.vp-schema-catalog { display: grid; grid-template-columns: repeat(auto-fill, minmax(195px, 1fr)); gap: 0.65rem; margin-top: 0.75rem; }
.vp-schema-tile { display: flex; flex-direction: column; gap: 0.25rem; padding: 0.75rem 0.85rem; border-radius: 10px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); color: var(--vp-text); cursor: pointer; text-align: start; font-family: inherit; transition: border-color 0.14s, background 0.14s, transform 0.12s; }
.vp-schema-tile:hover, .vp-schema-tile.active { border-color: var(--vp-accent); background: var(--vp-accent-soft); transform: translateY(-1px); }
.vp-schema-tile strong { font-size: 0.84rem; font-weight: 600; }
.vp-schema-tile span { font-size: 0.74rem; color: var(--vp-muted); line-height: 1.4; }
.vp-serp-mobile { max-width: 360px; }
.vp-social-card-preview { border: 1px solid var(--vp-border); border-radius: 12px; overflow: hidden; background: var(--vp-surface); max-width: 500px; }
.vp-social-card-img { width: 100%; height: 220px; background: var(--vp-surface-2); object-fit: cover; display: block; }
.vp-social-card-body { padding: 0.85rem 1rem; }

/* Media Focal Point Crosshair */
.vp-focal-dot { position: absolute; width: 22px; height: 22px; border-radius: 999px; border: 2px solid #fff; background: rgba(16,185,129,0.88); box-shadow: 0 2px 10px rgba(0,0,0,0.45); transform: translate(-50%, -50%); cursor: grab; z-index: 6; display: flex; align-items: center; justify-content: center; color: #fff; font-size: 12px; font-weight: 700; }
.vp-focal-dot:active { cursor: grabbing; }

/* Table Column Picker & Sortable Headers */
.vp-col-picker { display: none; flex-wrap: wrap; gap: 0.4rem; padding: 0.7rem 0.85rem; margin-bottom: 0.75rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.vp-col-picker.open { display: flex; }
.vp-col-chip { display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.28rem 0.62rem; border-radius: 999px; border: 1px solid var(--vp-border); background: var(--vp-surface); font-size: 0.76rem; font-weight: 500; cursor: pointer; user-select: none; }
.vp-col-chip input { width: auto; margin: 0; accent-color: var(--vp-accent); }
.vp-table th.vp-sortable, .vp-table th.vp-sortable-th { cursor: pointer; user-select: none; white-space: nowrap; transition: color 0.14s; }
.vp-table th.vp-sortable:hover, .vp-table th.vp-sortable-th:hover { color: var(--vp-accent); }
.vp-table th.vp-sortable-th::after { content: ' ⇅'; opacity: 0.38; font-size: 0.72rem; margin-inline-start: 0.22rem; }
.vp-table th.vp-sortable-th[data-sort-dir="asc"]::after { content: ' ↑'; opacity: 0.9; color: var(--vp-accent); }
.vp-table th.vp-sortable-th[data-sort-dir="desc"]::after { content: ' ↓'; opacity: 0.9; color: var(--vp-accent); }
.vp-col-picker-wrap { position: relative; display: inline-flex; align-items: center; }
.vp-col-picker-menu { display: none; position: absolute; inset-inline-end: 0; top: calc(100% + 6px); min-width: 192px; padding: 0.5rem 0.65rem; border-radius: 10px; background: var(--vp-surface); border: 1px solid var(--vp-border); box-shadow: 0 12px 28px rgba(0,0,0,0.16); z-index: 45; flex-direction: column; gap: 0.28rem; }
.vp-col-picker-wrap.open .vp-col-picker-menu, .vp-col-picker-menu.open { display: flex; }
.vp-col-picker-menu label { display: flex; align-items: center; gap: 0.45rem; font-size: 0.8rem; font-weight: 500; color: var(--vp-text); cursor: pointer; user-select: none; padding: 0.22rem 0.3rem; border-radius: 6px; margin: 0; }
.vp-col-picker-menu label:hover { background: var(--vp-surface-2); }
.vp-col-picker-menu input { width: auto; margin: 0; accent-color: var(--vp-accent); }

/* Collapsible Menu Builder Cards & Folder Badges */
.vp-menu-row { border: 1px solid var(--vp-border); border-radius: 10px; background: var(--vp-surface-2); overflow: hidden; transition: border-color 0.14s, background 0.14s; }
.vp-menu-row:hover { border-color: color-mix(in srgb, var(--vp-accent) 45%, var(--vp-border)); }
.vp-menu-row-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.55rem 0.75rem; background: var(--vp-surface); border-bottom: 1px solid var(--vp-border); }
.vp-menu-row.collapsed .vp-menu-row-head { border-bottom: none; }
.vp-menu-row-title { display: flex; align-items: center; gap: 0.45rem; min-width: 0; flex: 1; font-size: 0.86rem; font-weight: 600; color: var(--vp-text); }
.vp-menu-row-title-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.vp-menu-row-url-preview { font-size: 0.74rem; font-weight: 400; color: var(--vp-muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 210px; direction: ltr; }
.vp-menu-row-actions { display: inline-flex; align-items: center; gap: 0.25rem; flex-shrink: 0; }
.vp-menu-row-actions .btn { padding: 0.26rem 0.4rem; min-height: 28px; }
.vp-menu-row-body { padding: 0.75rem; display: flex; flex-direction: column; gap: 0.6rem; }
.vp-menu-row.collapsed .vp-menu-row-body { display: none; }
.vp-menu-row-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
.vp-folder-badge { display: inline-flex; align-items: center; gap: 0.26rem; font-size: 0.7rem; font-weight: 500; padding: 0.14rem 0.46rem; border-radius: 999px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); color: var(--vp-muted); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 0.22rem; }
.vp-folder-badge svg { width: 12px; height: 12px; flex-shrink: 0; }
.g-insp-tabs { flex-wrap: nowrap !important; gap: 0.1rem !important; margin-bottom: 0.85rem; }
.g-insp-tabs a { padding: 0.44rem 0.48rem !important; font-size: 0.77rem !important; white-space: nowrap; flex: 1 1 auto; text-align: center; }
@media (max-width: 640px) { .vp-menu-row-grid { grid-template-columns: 1fr; } }

/* SEO Hub Modules Grid, Form Builder & What's New 2-Col */
.vp-seo-mod-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(265px, 100%), 1fr)); gap: 0.9rem; }
.vp-seo-mod-card { display: flex; flex-direction: column; justify-content: space-between; gap: 0.65rem; padding: 1rem 1.05rem; border-radius: 12px; border: 1px solid var(--vp-border); background: var(--vp-surface); box-shadow: var(--vp-shadow); transition: border-color 0.14s, transform 0.12s; }
.vp-seo-mod-card:hover { border-color: var(--vp-accent); transform: translateY(-1px); }
.vp-wn-layout { display: grid; grid-template-columns: minmax(0, 1fr) 310px; gap: 1.25rem; align-items: start; }
.vp-wn-sticky { position: sticky; top: calc(var(--vp-bar-h) + 1rem); }
.vp-switch { position: relative; display: inline-flex; align-items: center; gap: 0.5rem; width: auto; height: auto; flex-shrink: 0; cursor: pointer; user-select: none; }
.vp-switch input { opacity: 0; width: 1px; height: 1px; position: absolute; pointer-events: none; }
.vp-switch-track { position: relative; display: inline-block; width: 38px; height: 22px; flex-shrink: 0; border-radius: 999px; background: var(--vp-border); transition: background 0.16s; }
.vp-switch-track::after { content: ''; position: absolute; top: 3px; inset-inline-start: 3px; width: 16px; height: 16px; border-radius: 999px; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.25); transition: transform 0.16s; }
.vp-switch input:checked + .vp-switch-track { background: var(--vp-accent); }
.vp-switch input:checked + .vp-switch-track::after { transform: translateX(16px); }
[dir="rtl"] .vp-switch input:checked + .vp-switch-track::after { transform: translateX(-16px); }
.vp-switch-label { font-size: 0.84rem; font-weight: 500; color: var(--vp-text); white-space: nowrap; }
@media (max-width: 960px) {
  .g-live-preview { order: -1; width: 100%; max-width: 100%; min-width: 0; height: 55vh; min-height: 340px; max-height: 480px; border-inline-start: none; border-top: none; border-bottom: 1px solid var(--vp-border); }
  .vp-wn-layout { grid-template-columns: 1fr; }
  .vp-wn-sticky { position: static; }
}

/* Lot 9A: Zero-SEO-Loss Multi-CMS Migration Hub */
.vp-imp-steps { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.65rem 1rem; padding: 0.72rem 1rem; margin-bottom: 1.1rem; border-radius: 12px; background: var(--vp-surface); border: 1px solid var(--vp-border); box-shadow: var(--vp-shadow); }
.vp-imp-steps-track { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; }
.vp-imp-step-pill { display: inline-flex; align-items: center; gap: 0.38rem; padding: 0.24rem 0.68rem; border-radius: 999px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); font-size: 0.78rem; font-weight: 600; color: var(--vp-text); max-width: 100%; }
.vp-imp-step-pill.active { background: var(--vp-accent-soft); border-color: var(--vp-accent); color: var(--vp-accent); }
.vp-imp-step-arrow { color: var(--vp-muted); font-size: 0.82rem; user-select: none; display: inline-block; }
[dir="rtl"] .vp-imp-step-arrow,
[dir="rtl"] .vp-dir-flip,
[dir="rtl"] button[data-cmd="undo"] svg,
[dir="rtl"] button[data-cmd="redo"] svg { transform: scaleX(-1); }
.vp-imp-steps-note { display: inline-flex; align-items: center; gap: 0.4rem; font-size: 0.76rem; color: var(--vp-muted); line-height: 1.4; min-width: 0; max-width: 100%; }
.vp-imp-steps-note .vp-ico { color: var(--vp-accent); width: 16px; height: 16px; }
.vp-imp-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 0.6rem; margin: 0.75rem 0; }
.vp-imp-kpi { display: flex; flex-direction: column; gap: 0.14rem; padding: 0.65rem 0.78rem; border-radius: 10px; background: var(--vp-surface); border: 1px solid var(--vp-border); text-align: start; min-width: 0; }
.vp-imp-kpi strong, .vp-imp-kpi b { font-size: 1.15rem; font-weight: 700; color: var(--vp-accent); font-variant-numeric: tabular-nums; line-height: 1.2; }
.vp-imp-kpi span, .vp-imp-kpi small { font-size: 0.72rem; color: var(--vp-muted); font-weight: 500; }
.vp-imp-map-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 0.65rem 0.85rem; margin: 0.65rem 0 0.9rem; padding: 0.85rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.vp-imp-map-grid label { display: flex; flex-direction: column; gap: 0.25rem; margin: 0; font-size: 0.75rem; font-weight: 600; color: var(--vp-muted); }
.vp-imp-check-group { display: flex; flex-direction: column; gap: 0.45rem; margin: 0.75rem 0 0.95rem; padding: 0.72rem 0.85rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.vp-imp-check { display: flex; align-items: flex-start; gap: 0.5rem; margin: 0; font-size: 0.8rem; font-weight: 500; color: var(--vp-text); cursor: pointer; line-height: 1.45; }
.vp-imp-check input[type="checkbox"] { width: auto; margin-top: 0.2rem; accent-color: var(--vp-accent); flex-shrink: 0; }
.vp-imp-banner { margin: 0.75rem 0; padding: 0.68rem 0.85rem; border-radius: 10px; background: var(--vp-accent-soft); border: 1px solid var(--vp-accent); color: var(--vp-text); font-size: 0.82rem; line-height: 1.5; }
.vp-imp-inline-row { display: grid; grid-template-columns: 1fr 140px; gap: 0.75rem; align-items: end; }
@media (max-width: 640px) { .vp-imp-inline-row { grid-template-columns: 1fr; } }

/* Lot 9D: Post-Migration SEO Verify & Diff Auditor */
.vp-ver-card { min-width: 0; max-width: 100%; width: 100%; }
.vp-ver-card .widget-head .badge { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.vp-ver-options-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem 1.25rem; margin: 0.75rem 0 0.95rem; padding: 0.72rem 0.85rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); min-width: 0; max-width: 100%; }
.vp-ver-options-checks { display: flex; flex-wrap: wrap; gap: 0.55rem 1.15rem; align-items: center; min-width: 0; max-width: 100%; }
.vp-ver-max-wrap { display: inline-flex; align-items: center; gap: 0.45rem; margin: 0; font-size: 0.8rem; font-weight: 500; color: var(--vp-muted); white-space: nowrap; }
.vp-ver-max-wrap input { width: 76px; padding: 0.34rem 0.5rem; }
.vp-ver-cli-box { margin-top: 1rem; padding: 0.72rem 0.9rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); font-size: 0.8rem; line-height: 1.5; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.65rem; min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.vp-ver-cli-box code { display: inline-block; max-width: 100%; padding: 0.16rem 0.45rem; border-radius: 6px; background: var(--vp-surface); border: 1px solid var(--vp-border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; color: var(--vp-text); white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
.vp-ver-pill-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; margin: 0.85rem 0 0.75rem; min-width: 0; max-width: 100%; }
.vp-ver-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; min-width: 0; max-width: 100%; }
.vp-ver-filter-btn { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.28rem 0.72rem; border-radius: 999px; border: 1px solid var(--vp-border); background: var(--vp-surface); color: var(--vp-muted); font-family: inherit; font-size: 0.78rem; font-weight: 500; cursor: pointer; transition: all 0.12s; }
.vp-ver-filter-btn:hover { border-color: var(--vp-accent); color: var(--vp-text); }
.vp-ver-filter-btn.active { background: var(--vp-accent-soft); border-color: var(--vp-accent); color: var(--vp-accent); font-weight: 600; }
.vp-ver-score-badge { display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.28rem 0.78rem; border-radius: 999px; font-size: 0.9rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.vp-ver-detail { margin-top: 0.48rem; padding: 0.58rem 0.72rem; border-radius: 8px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); font-size: 0.76rem; line-height: 1.5; min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.vp-ver-detail ul { margin: 0.2rem 0 0; padding-inline-start: 1.1rem; }
.vp-ver-detail li { margin-bottom: 0.22rem; overflow-wrap: anywhere; word-break: break-word; }
.vp-ver-diff-row { display: flex; flex-wrap: wrap; gap: 0.3rem 0.65rem; margin-top: 0.28rem; padding: 0.32rem 0.48rem; border-radius: 6px; background: var(--vp-surface); border: 1px solid var(--vp-border); font-size: 0.74rem; min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.vp-ver-diff-lbl { font-weight: 600; color: var(--vp-text); }
.vp-ver-diff-exp { color: var(--vp-muted); min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.vp-ver-diff-act { color: var(--vp-warn); min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
.vp-ver-path-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; min-width: 0; max-width: 100%; overflow-wrap: anywhere; word-break: break-word; }
#verify-result { min-width: 0; max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
#verify-result .vp-imp-report { min-width: 0; max-width: 100%; }
#verify-result .vp-imp-report > div { min-width: 0; max-width: 100%; }
#verify-result .vp-imp-report > div:has(> table.vp-table) { overflow-x: auto; max-width: 100%; -webkit-overflow-scrolling: touch; }
#verify-result .badge { max-width: 100%; white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
.vp-headless-banner { display: flex; align-items: flex-start; gap: 0.65rem; padding: 0.72rem 0.9rem; margin-bottom: 0.9rem; border-radius: 10px; background: var(--vp-surface); border: 1px solid var(--vp-border); border-inline-start: 3px solid var(--vp-accent); color: var(--vp-text); font-size: 0.82rem; line-height: 1.5; }
.vp-headless-banner .vp-ico { color: var(--vp-accent); width: 17px; height: 17px; margin-top: 0.12rem; flex-shrink: 0; }
.vp-headless-banner-body { min-width: 0; color: var(--vp-muted); }
.vp-headless-banner-body strong { color: var(--vp-text); font-weight: 600; }
.vp-headless-banner-body code { padding: 0.08rem 0.34rem; border-radius: 5px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.78rem; color: var(--vp-text); }
`;

const ico = (body, cls = 'vp-ico') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const ICONS = {
  logo: ico('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>'),
  dash: ico('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  posts: ico('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>'),
  edit: ico('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>'),
  media: ico('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>'),
  pages: ico('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>'),
  heritage: ico('<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/>'),
  users: ico('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  health: ico('<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>'),
  settings: ico('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  caret: '<svg class="vp-caret" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>',
  plus: ico('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>'),
  chevronLeft: ico('<polyline points="15 18 9 12 15 6"/>'),
  chevronUp: ico('<polyline points="18 15 12 9 6 15"/>'),
  chevronDown: ico('<polyline points="6 9 12 15 18 9"/>'),
  menu: ico('<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>'),
  spark: ico('<path d="M12 3v4"/><path d="M12 17v4"/><path d="M3 12h4"/><path d="M17 12h4"/><path d="M5.6 5.6l2.8 2.8"/><path d="M15.6 15.6l2.8 2.8"/><path d="M18.4 5.6l-2.8 2.8"/><path d="M8.4 15.6l-2.8 2.8"/>'),
  plug: ico('<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a6 6 0 0 1-12 0V8Z"/>'),
  inbox: ico('<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>'),
  link: ico('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  table: ico('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/>'),
  code: ico('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'),
  quote: ico('<path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/>'),
  globe: ico('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'),
  calendar: ico('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>'),
  redirect: ico('<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>'),
  layers: ico('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>'),
  comments: ico('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'),
  widgets: ico('<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/>'),
  bylines: ico('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
  database: ico('<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>'),
  upload: ico('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>'),
  moon: ico('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'),
  sun: ico('<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>'),
  shield: ico('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>'),
  chart: ico('<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>'),
  grip: ico('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>'),
  x: ico('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'),
  copy: ico('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  trash: ico('<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'),
  crop: ico('<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>'),
  externalLink: ico('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>'),
  eye: ico('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'),
  video: ico('<rect x="2" y="6" width="14" height="12" rx="2"/><polygon points="22 8 16 12 22 16 22 8"/>'),
  // Editor 2027 Uniform Icon Set
  undo: ico('<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>'),
  redo: ico('<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13"/>'),
  desktop: ico('<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>'),
  tablet: ico('<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>'),
  mobile: ico('<rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>'),
  fullscreen: ico('<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>'),
  panelRight: ico('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="15" y1="3" x2="15" y2="21"/>'),
  bold: ico('<path d="M6 4h8a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/><path d="M6 12h9a4 4 0 0 1 4 4 4 4 0 0 1-4 4H6z"/>'),
  italic: ico('<line x1="19" y1="4" x2="10" y2="4"/><line x1="14" y1="20" x2="5" y2="20"/><line x1="15" y1="4" x2="9" y2="20"/>'),
  underline: ico('<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" y1="20" x2="20" y2="20"/>'),
  strike: ico('<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" y1="12" x2="20" y2="12"/>'),
  alignLeft: ico('<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/>'),
  alignCenter: ico('<line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>'),
  alignRight: ico('<line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/>'),
  listUl: ico('<line x1="9" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="18" x2="20" y2="18"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'),
  listOl: ico('<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>'),
  clearFormat: ico('<path d="M4 7V4h16v3"/><path d="M12 4v16"/><path d="M8 20h8"/><line x1="4" y1="20" x2="20" y2="4"/>'),
  sub: ico('<path d="m4 5 8 8"/><path d="m12 5-8 8"/><path d="M20 19h-4c0-1.5.44-2 1.5-2.5S20 15.33 20 14c0-.47-.17-.93-.48-1.29a2.11 2.11 0 0 0-2.62-.44c-.42.24-.74.62-.9 1.07"/>'),
  sup: ico('<path d="m4 19 8-8"/><path d="m12 19-8-8"/><path d="M20 12h-4c0-1.5.442-2 1.5-2.5S20 8.334 20 7.002c0-.472-.17-.93-.484-1.29a2.105 2.105 0 0 0-2.617-.436c-.42.239-.738.614-.899 1.06"/>'),
  sliders: ico('<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>'),
  zap: ico('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>'),
  lock: ico('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
  unlock: ico('<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>'),
  refresh: ico('<path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>'),
  gift: ico('<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>'),
  folder: ico('<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>'),
  columns: ico('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/>'),
  search: ico('<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>'),
  crosshair: ico('<circle cx="12" cy="12" r="10"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/>'),
  form: ico('<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="14" y2="13"/><line x1="7" y1="17" x2="11" y2="17"/>'),
  mail: ico('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>'),
  send: ico('<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>'),
  info: ico('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'),
};

function renderHeadlessInfoBanner(bodyHtml) {
  return `<div class="vp-headless-banner" role="note" data-headless-notice="1">${ICONS.info}<div class="vp-headless-banner-body">${bodyHtml}</div></div>`;
}

function renderColumnPicker(tableId, columns = [], label = 'Columns') {
  const safeId = escapeHtml(tableId);
  return `<div class="vp-col-picker-wrap" data-table-id="${safeId}"><button type="button" class="btn btn-sm vp-col-picker-btn">${ICONS.sliders || ICONS.columns || ''} ${escapeHtml(label)} ▾</button><div class="vp-col-picker-menu">${columns
    .map(
      (col) =>
        `<label><input type="checkbox" data-col-key="${escapeHtml(col.key)}"${col.hidden ? '' : ' checked'}> ${escapeHtml(col.label)}</label>`
    )
    .join('')}</div></div>`;
}

export function renderAdminShell({
  title,
  activeNav = '',
  user,
  siteConfig,
  seoGlobal,
  pendingCount = 0,
  navCounts = null,
  demoMode = false,
  bodyHtml,
}) {
  const newLeadsCount = Math.max(0, Number(navCounts?.newLeads || 0));
  const pendingCommentsCount = Math.max(0, Number(navCounts?.pendingComments ?? pendingCount ?? 0));
  const publishedPostsCount = Math.max(0, Number(navCounts?.publishedPosts || 0));
  const communityUnreadTotal = newLeadsCount + pendingCommentsCount;
  const isAdmin = user?.role === 'admin';
  const isEditorOrAdmin = isAdmin || user?.role === 'editor';
  const scheme = user?.color_scheme || 'emerald';
  const lang = getAdminLang(siteConfig);
  const dir = isRtlLang(lang) ? 'rtl' : 'ltr';
  const _ = (key, vars) => t(lang, key, vars);
  const idxBadge = seoGlobal?.allow_indexing
    ? `<span class="badge badge-ok">${escapeHtml(_('indexable'))}</span>`
    : `<span class="badge badge-warn">${escapeHtml(_('hidden_noindex'))}</span>`;

  const isContentOpen = ['posts', 'posts-new', 'pages', 'pages-new', 'content-types', 'categories', 'tags'].includes(activeNav);
  const isDesignOpen = ['media', 'menus', 'widgets', 'sections'].includes(activeNav);
  const isCommunityOpen = ['seo', 'forms', 'comments', 'bylines', 'redirects', 'leads', 'analytics'].includes(activeNav);
  const isAiOpen = ['connectors', 'webhooks', 'snippets', 'export', 'import'].includes(activeNav);
  const isSysOpen = ['users', 'profile', 'settings', 'health', 'audit-log', 'whats-new'].includes(activeNav);
  const topLiveLink = resolveLiveSiteLink(siteConfig);
  const topLiveAnchor = topLiveLink.configured
    ? `<a href="${escapeHtml(topLiveLink.href)}" target="_blank" rel="noopener noreferrer" class="vp-ab-item hide-mobile">${escapeHtml(siteConfig?.site_name || 'Site')} ↗</a>`
    : `<a href="${escapeHtml(topLiveLink.href)}" class="vp-ab-item hide-mobile" title="${escapeHtml(_('dash_set_frontend_url'))}">${escapeHtml(siteConfig?.site_name || 'Site')} · ${escapeHtml(_('topbar_headless_badge'))}</a>`;

  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" dir="${dir}" data-scheme="${escapeHtml(scheme)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <link rel="icon" type="image/svg+xml" href="/_vyplo/assets/favicon.svg">
  <title>${escapeHtml(title)} — Vyplo · ${escapeHtml(siteConfig?.site_name || 'CMS')}</title>
  <style>${ADMIN_CSS}</style>
</head>
<body>
<!-- Persistent Top Admin Bar -->
<header class="vp-adminbar">
  <div class="vp-ab-left">
    <button type="button" id="mobile-menu-btn" class="vp-ab-item mobile-menu-btn" aria-label="${escapeHtml(_('menu'))}" aria-expanded="false">${ICONS.menu}</button>
    <a href="/admin" class="vp-ab-item" style="font-weight:700;color:#fff;padding:0.2rem 0.5rem;"><img src="/_vyplo/assets/logo.svg" alt="Vyplo" style="height:24px;width:auto;display:block;"></a>
    ${topLiveAnchor}
    <div class="vp-ab-drop">
      <button type="button" class="vp-ab-item">${ICONS.plus} <span>${escapeHtml(_('new_btn'))}</span></button>
      <div class="vp-ab-menu">
        <a href="/admin/posts/new">${escapeHtml(_('post_dossier'))}</a>
        <a href="/admin/pages/new">${escapeHtml(_('page'))}</a>
        <a href="/admin/media">${escapeHtml(_('media_upload'))}</a>
        ${isAdmin ? `<a href="/admin/users">${escapeHtml(_('user'))}</a>` : ''}
      </div>
    </div>
    <button type="button" id="cmd-palette-btn" class="vp-ab-item hide-mobile" data-tip="Command Palette" data-kbd="Ctrl+K">Ctrl+K</button>
  </div>
  <div class="vp-ab-mid">
    ${
      isEditorOrAdmin && newLeadsCount > 0
        ? `<a href="/admin/leads?status=new" class="vp-ab-pill vp-ab-pill-alert" id="topbar-leads-pill" data-tip="${escapeHtml(_('topbar_new_leads'))}"><span class="vp-pulse-dot" aria-hidden="true"></span>${ICONS.mail}<span id="topbar-leads-count">${newLeadsCount}</span></a>`
        : ''
    }
    ${
      isEditorOrAdmin && pendingCommentsCount > 0
        ? `<a href="/admin/comments?status=pending" class="vp-ab-pill vp-ab-pill-alert" id="topbar-comments-pill" data-tip="${escapeHtml(_('topbar_pending_comments'))}">${ICONS.comments}<span id="topbar-comments-count">${pendingCommentsCount}</span></a>`
        : ''
    }
    <a href="/admin/posts" class="vp-ab-pill" id="topbar-posts-pill" data-tip="${escapeHtml(_('topbar_published_posts'))}">${ICONS.posts}<span>${publishedPostsCount}</span></a>
  </div>
  <div class="vp-ab-right">
    ${isAdmin ? `<div class="vp-ab-drop right">
      <button type="button" class="vp-ab-item" data-tip="${escapeHtml(_('dashboard_lang'))}" aria-label="${escapeHtml(_('dashboard_lang'))}">${ICONS.globe} <span>${escapeHtml(lang.toUpperCase())}</span> ▾</button>
      <div class="vp-ab-menu">
        ${ADMIN_LANGS.map(
          (l) => `<form method="POST" action="/api/admin/lang" style="margin:0;">
            <input type="hidden" name="lang" value="${escapeHtml(l)}">
            <button type="submit" class="${l === lang ? 'is-active' : ''}">${escapeHtml(ADMIN_LANG_LABELS[l])} (${escapeHtml(l.toUpperCase())})</button>
          </form>`
        ).join('')}
      </div>
    </div>` : ''}
    <div class="vp-ab-zoom" role="group" aria-label="Text size">
      <button type="button" id="adm-zoom-dec" data-tip="${escapeHtml(_('zoom_dec'))}" aria-label="${escapeHtml(_('zoom_dec'))}">A-</button>
      <button type="button" id="adm-zoom-reset" data-tip="${escapeHtml(_('zoom_reset'))}" aria-label="${escapeHtml(_('zoom_reset'))}">100%</button>
      <button type="button" id="adm-zoom-inc" data-tip="${escapeHtml(_('zoom_inc'))}" aria-label="${escapeHtml(_('zoom_inc'))}">A+</button>
    </div>
    <button type="button" id="adm-theme-btn" class="vp-ab-item" data-tip="${escapeHtml(_('dark_light_mode'))}" aria-label="${escapeHtml(_('dark_light_mode'))}">${ICONS.moon}</button>
    <div class="vp-ab-drop right">
      <button type="button" class="vp-ab-item"><span>${escapeHtml(user?.display_name || 'Admin')}</span> ▾</button>
      <div class="vp-ab-menu">
        <a href="/admin/whats-new">${ICONS.gift} <span>${escapeHtml(_('nav_whats_new'))}</span></a>
        <a href="/admin/profile">${ICONS.bylines} <span>${escapeHtml(_('edit_profile_colors'))}</span></a>
        ${isAdmin ? `<a href="/admin/users">${ICONS.users} <span>${escapeHtml(_('manage_users_keys'))}</span></a>` : ''}
        <a href="https://vyplo.dev/docs" target="_blank" rel="noopener noreferrer">${ICONS.pages} <span>${escapeHtml(_('wn_documentation'))}</span></a>
        <a href="https://github.com/vyplocms/vyplo" target="_blank" rel="noopener noreferrer">${ICONS.externalLink} <span>GitHub</span></a>
        <form method="POST" action="/api/admin/logout" style="margin:0;">
          <button type="submit">${escapeHtml(_('log_out'))}</button>
        </form>
      </div>
    </div>
  </div>
</header>

<div class="vp-wrap">
  <div class="vp-sidebar-backdrop" id="sidebar-backdrop"></div>
  <aside class="vp-sidebar" id="adm-sidebar">
    <ul class="vp-nav">
      <li><a href="/admin" class="vp-nav-link ${activeNav === 'dashboard' ? 'active' : ''}">${ICONS.dash}<span class="vp-label">${escapeHtml(_('nav_dashboard'))}</span></a></li>
      <li><a href="/admin/calendar" class="vp-nav-link ${activeNav === 'calendar' ? 'active' : ''}">${ICONS.calendar}<span class="vp-label">${escapeHtml(_('nav_calendar'))}</span></a></li>

      <li class="vp-acc-group ${isContentOpen ? 'open' : ''}" data-acc-key="content">
        <button type="button" class="vp-acc-btn" aria-expanded="${isContentOpen ? 'true' : 'false'}"><span class="vp-acc-left">${ICONS.posts}<span class="vp-label">${escapeHtml(_('nav_grp_content'))}</span></span>${ICONS.caret}</button>
        <ul class="vp-acc-panel">
          <li><a href="/admin/posts" class="${activeNav === 'posts' ? 'active' : ''}">${escapeHtml(_('nav_all_posts'))}</a></li>
          <li><a href="/admin/posts/new" class="${activeNav === 'posts-new' ? 'active' : ''}">${escapeHtml(_('nav_add_post'))}</a></li>
          <li><a href="/admin/pages" class="${activeNav === 'pages' ? 'active' : ''}">${escapeHtml(_('nav_all_pages'))}</a></li>
          <li><a href="/admin/pages/new" class="${activeNav === 'pages-new' ? 'active' : ''}">${escapeHtml(_('nav_add_page'))}</a></li>
          ${isAdmin ? `<li><a href="/admin/content-types" class="${activeNav === 'content-types' ? 'active' : ''}">${escapeHtml(_('nav_content_types'))}</a></li>` : ''}
          ${isEditorOrAdmin ? `<li><a href="/admin/categories" class="${activeNav === 'categories' ? 'active' : ''}">${escapeHtml(_('nav_categories'))}</a></li>` : ''}
          ${isEditorOrAdmin ? `<li><a href="/admin/tags" class="${activeNav === 'tags' ? 'active' : ''}">${escapeHtml(_('nav_tags'))}</a></li>` : ''}
        </ul>
      </li>

      <li class="vp-acc-group ${isDesignOpen ? 'open' : ''}" data-acc-key="design">
        <button type="button" class="vp-acc-btn" aria-expanded="${isDesignOpen ? 'true' : 'false'}"><span class="vp-acc-left">${ICONS.media}<span class="vp-label">${escapeHtml(_('nav_grp_design'))}</span></span>${ICONS.caret}</button>
        <ul class="vp-acc-panel">
          <li><a href="/admin/media" class="${activeNav === 'media' ? 'active' : ''}">${escapeHtml(_('nav_media_library'))}</a></li>
          ${isEditorOrAdmin ? `<li><a href="/admin/menus" class="${activeNav === 'menus' ? 'active' : ''}">${escapeHtml(_('nav_menus'))}</a></li>` : ''}
          ${isEditorOrAdmin ? `<li><a href="/admin/widgets" class="${activeNav === 'widgets' ? 'active' : ''}">${escapeHtml(_('nav_widgets'))}</a></li>` : ''}
          ${isEditorOrAdmin ? `<li><a href="/admin/sections" class="${activeNav === 'sections' ? 'active' : ''}">${escapeHtml(_('nav_sections'))}</a></li>` : ''}
        </ul>
      </li>

      ${isEditorOrAdmin ? `<li class="vp-acc-group ${isCommunityOpen ? 'open' : ''}" data-acc-key="community">
        <button type="button" class="vp-acc-btn" aria-expanded="${isCommunityOpen ? 'true' : 'false'}"><span class="vp-acc-left">${ICONS.comments}<span class="vp-label">${escapeHtml(_('nav_grp_community'))}</span></span><span class="vp-acc-right">${communityUnreadTotal > 0 ? `<span class="vp-pulse-dot" id="nav-community-pulse" title="${escapeHtml(`${communityUnreadTotal}`)}"></span>` : ''}${ICONS.caret}</span></button>
        <ul class="vp-acc-panel">
          <li><a href="/admin/seo" class="${activeNav === 'seo' ? 'active' : ''}">${escapeHtml(_('nav_seo_hub'))}</a></li>
          <li><a href="/admin/analytics" class="${activeNav === 'analytics' ? 'active' : ''}">${escapeHtml(_('nav_analytics'))}</a></li>
          <li><a href="/admin/forms" class="${activeNav === 'forms' ? 'active' : ''}">${escapeHtml(_('nav_forms_builder'))}</a></li>
          <li><a href="/admin/leads" class="${activeNav === 'leads' ? 'active' : ''}"><span>${escapeHtml(_('nav_leads'))}</span>${newLeadsCount > 0 ? `<span class="vp-nav-badge" id="nav-leads-badge">${newLeadsCount}</span>` : ''}</a></li>
          <li><a href="/admin/comments" class="${activeNav === 'comments' ? 'active' : ''}"><span>${escapeHtml(_('nav_comments'))}</span>${pendingCommentsCount > 0 ? `<span class="vp-nav-badge" id="nav-comments-badge">${pendingCommentsCount}</span>` : ''}</a></li>
          <li><a href="/admin/bylines" class="${activeNav === 'bylines' ? 'active' : ''}">${escapeHtml(_('nav_bylines'))}</a></li>
          ${isAdmin ? `<li><a href="/admin/redirects" class="${activeNav === 'redirects' ? 'active' : ''}">${escapeHtml(_('nav_redirects'))}</a></li>` : ''}
        </ul>
      </li>` : ''}

      ${isAdmin ? `<li class="vp-acc-group ${isAiOpen ? 'open' : ''}" data-acc-key="ai">
        <button type="button" class="vp-acc-btn" aria-expanded="${isAiOpen ? 'true' : 'false'}"><span class="vp-acc-left">${ICONS.plug}<span class="vp-label">${escapeHtml(_('nav_grp_ai'))}</span></span>${ICONS.caret}</button>
        <ul class="vp-acc-panel">
          <li><a href="/admin/connectors?tab=llms" class="${activeNav === 'connectors' ? 'active' : ''}">${escapeHtml(_('nav_llms_keys'))}</a></li>
          <li><a href="/admin/connectors?tab=plugospeed" class="${activeNav === 'plugospeed' ? 'active' : ''}">PlugoSPEED</a></li>
          <li><a href="/admin/connectors?tab=webhooks" class="${activeNav === 'webhooks' ? 'active' : ''}">${escapeHtml(_('nav_webhooks'))}</a></li>
          <li><a href="/admin/connectors?tab=snippets" class="${activeNav === 'snippets' ? 'active' : ''}">${escapeHtml(_('nav_vibe_snippets'))}</a></li>
          <li><a href="/admin/connectors?tab=export" class="${activeNav === 'export' ? 'active' : ''}">${escapeHtml(_('nav_export_import'))}</a></li>
          <li><a href="/admin/import" class="${activeNav === 'import' ? 'active' : ''}">${escapeHtml(_('nav_import'))}</a></li>
        </ul>
      </li>` : ''}

      <li class="vp-acc-group ${isSysOpen ? 'open' : ''}" data-acc-key="system">
        <button type="button" class="vp-acc-btn" aria-expanded="${isSysOpen ? 'true' : 'false'}"><span class="vp-acc-left">${ICONS.settings}<span class="vp-label">${escapeHtml(_('nav_grp_system'))}</span></span>${ICONS.caret}</button>
        <ul class="vp-acc-panel">
          ${isAdmin ? `<li><a href="/admin/users" class="${activeNav === 'users' ? 'active' : ''}">${escapeHtml(_('nav_all_users'))}</a></li>` : ''}
          <li><a href="/admin/profile" class="${activeNav === 'profile' ? 'active' : ''}">${escapeHtml(_('nav_profile_keys'))}</a></li>
          ${isAdmin ? `<li><a href="/admin/audit-log" class="${activeNav === 'audit-log' ? 'active' : ''}">${escapeHtml(_('nav_audit_log'))}</a></li>` : ''}
          ${isAdmin ? `<li><a href="/admin/health" class="${activeNav === 'health' ? 'active' : ''}">${escapeHtml(_('nav_site_health'))}</a></li>` : ''}
          <li><a href="/admin/whats-new" class="${activeNav === 'whats-new' ? 'active' : ''}">${escapeHtml(_('nav_whats_new'))}</a></li>
          ${isAdmin ? `<li><a href="/admin/settings" class="${activeNav === 'settings' ? 'active' : ''}">${escapeHtml(_('nav_settings_seo'))}</a></li>` : ''}
        </ul>
      </li>
    </ul>
    <div class="vp-sidebar-foot">
      <button type="button" id="sidebar-collapse-btn" class="vp-acc-btn" style="padding:0.45rem 0.6rem;">
        <span class="vp-acc-left">${ICONS.chevronLeft}<span class="vp-label">${escapeHtml(_('collapse_menu'))}</span></span>
      </button>
    </div>
  </aside>

  <div class="vp-main">
    ${demoMode ? renderDemoBannerHtml(lang) : ''}
    <div class="vp-page-head">
      <div style="display:flex;align-items:center;gap:0.75rem;">
        <h1>${escapeHtml(title)}</h1>
        ${idxBadge}
      </div>
    </div>
    <main class="vp-content">
      ${bodyHtml}
    </main>
  </div>
</div>

<!-- Quick Command Palette (Ctrl+K) -->
<div class="modal-backdrop" id="cmd-modal">
  <div class="modal-box" style="max-width:480px;">
    <input type="search" id="cmd-search" placeholder="${escapeHtml(_('cmd_placeholder'))}" autofocus>
    <div id="cmd-list" style="margin-top:0.75rem;display:flex;flex-direction:column;gap:0.35rem;">
      <a href="/admin" class="btn">${escapeHtml(_('nav_dashboard'))}</a>
      ${isEditorOrAdmin ? `<a href="/admin/seo" class="btn">${escapeHtml(_('nav_seo_hub'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/analytics" class="btn">${escapeHtml(_('nav_analytics'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/forms" class="btn">${escapeHtml(_('nav_forms_builder'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/leads" class="btn">${escapeHtml(_('nav_leads'))}</a>` : ''}
      <a href="/admin/whats-new" class="btn">${escapeHtml(_('nav_whats_new'))}</a>
      <a href="/admin/calendar" class="btn">${escapeHtml(_('nav_calendar'))}</a>
      <a href="/admin/posts/new" class="btn">${escapeHtml(_('nav_add_post'))}</a>
      <a href="/admin/posts" class="btn">${escapeHtml(_('nav_all_posts'))}</a>
      ${isEditorOrAdmin ? `<a href="/admin/categories" class="btn">${escapeHtml(_('nav_categories'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/tags" class="btn">${escapeHtml(_('nav_tags'))}</a>` : ''}
      <a href="/admin/media" class="btn">${escapeHtml(_('nav_media_library'))}</a>
      <a href="/admin/pages/new" class="btn">${escapeHtml(_('nav_add_page'))}</a>
      <a href="/admin/pages" class="btn">${escapeHtml(_('nav_all_pages'))}</a>
      ${isEditorOrAdmin ? `<a href="/admin/comments" class="btn">${escapeHtml(_('nav_comments'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/menus" class="btn">${escapeHtml(_('nav_menus'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/widgets" class="btn">${escapeHtml(_('nav_widgets'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/sections" class="btn">${escapeHtml(_('nav_sections'))}</a>` : ''}
      ${isEditorOrAdmin ? `<a href="/admin/bylines" class="btn">${escapeHtml(_('nav_bylines'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/redirects" class="btn">${escapeHtml(_('nav_redirects'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/content-types" class="btn">${escapeHtml(_('nav_content_types'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/import" class="btn">${escapeHtml(_('nav_import'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/connectors?tab=llms" class="btn">${escapeHtml(_('nav_ai_connectors'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/connectors?tab=plugospeed" class="btn">PlugoSPEED</a>` : ''}
      ${isAdmin ? `<a href="/admin/connectors?tab=webhooks" class="btn">${escapeHtml(_('nav_webhooks'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/connectors?tab=snippets" class="btn">${escapeHtml(_('nav_vibe_snippets'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/users" class="btn">${escapeHtml(_('title_users'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/audit-log" class="btn">${escapeHtml(_('nav_audit_log'))}</a>` : ''}
      <a href="/admin/profile" class="btn">${escapeHtml(_('nav_profile_keys'))}</a>
      ${isAdmin ? `<a href="/admin/health" class="btn">${escapeHtml(_('nav_site_health'))}</a>` : ''}
      ${isAdmin ? `<a href="/admin/settings" class="btn">${escapeHtml(_('nav_settings_seo'))}</a>` : ''}
    </div>
  </div>
</div>

<!-- Native HTML5 Canvas Image Editor Modal (Crop / Rotate / Flip / Resize / Focal Point) -->
<div class="modal-backdrop" id="media-image-editor-modal">
  <div class="modal-box" style="max-width:980px;">
    <div class="vp-toolbar" style="margin-bottom:0.85rem;">
      <h3 style="margin:0;" id="ie-modal-title">${escapeHtml(_('ie_modal_title'))}</h3>
      <button type="button" class="btn btn-sm" id="ie-close-btn">${escapeHtml(_('ed_close'))}</button>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:0.45rem;align-items:center;margin-bottom:0.85rem;padding:0.55rem 0.7rem;background:var(--vp-surface-2);border:1px solid var(--vp-border);border-radius:8px;">
      <span style="font-size:12px;font-weight:600;color:var(--vp-muted);">${escapeHtml(_('ie_aspect'))}</span>
      <button type="button" class="btn btn-sm btn-primary ie-aspect-btn" data-aspect="free">${escapeHtml(_('ie_aspect_free'))}</button>
      <button type="button" class="btn btn-sm ie-aspect-btn" data-aspect="16:9">16:9</button>
      <button type="button" class="btn btn-sm ie-aspect-btn" data-aspect="4:3">4:3</button>
      <button type="button" class="btn btn-sm ie-aspect-btn" data-aspect="3:2">3:2</button>
      <button type="button" class="btn btn-sm ie-aspect-btn" data-aspect="1:1">1:1</button>
      <span class="ed-sep"></span>
      <button type="button" class="btn btn-sm" id="ie-rot-left">↺ -90°</button>
      <button type="button" class="btn btn-sm" id="ie-rot-right">↻ +90°</button>
      <button type="button" class="btn btn-sm" id="ie-flip-h">⇄ ${escapeHtml(_('ie_flip_h'))}</button>
      <button type="button" class="btn btn-sm" id="ie-flip-v">⇅ ${escapeHtml(_('ie_flip_v'))}</button>
      <button type="button" class="btn btn-sm" id="ie-reset-btn">${escapeHtml(_('ie_reset'))}</button>
      <span class="ed-sep"></span>
      <span style="display:inline-flex;align-items:center;gap:0.3rem;font-size:12px;color:var(--vp-muted);" data-tip="Drag the green crosshair to set image focal point">${ICONS.crosshair} <span>Focal:</span>
        <input type="number" id="ie-focal-x" min="0" max="100" value="50" style="width:54px;padding:0.2rem 0.35rem;">%
        <input type="number" id="ie-focal-y" min="0" max="100" value="50" style="width:54px;padding:0.2rem 0.35rem;">%
      </span>
    </div>
    <div style="text-align:center;margin-bottom:0.85rem;min-height:240px;display:flex;align-items:center;justify-content:center;">
      <div class="vp-img-crop-stage" id="ie-crop-stage">
        <canvas id="ie-canvas"></canvas>
        <div class="vp-crop-rect" id="ie-crop-rect"><div class="vp-crop-handle" id="ie-crop-handle"></div></div>
        <div class="vp-focal-dot" id="ie-focal-dot" style="left:50%;top:50%;" data-tip="Focal Point (drag to move)">+</div>
      </div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:0.75rem;align-items:center;justify-content:space-between;padding-top:0.75rem;border-top:1px solid var(--vp-border);">
      <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;font-size:12.5px;">
        <label style="display:inline-flex;align-items:center;gap:0.3rem;margin:0;">W: <input type="number" id="ie-out-w" min="32" max="4096" style="width:78px;padding:0.25rem 0.4rem;"></label>
        <label style="display:inline-flex;align-items:center;gap:0.3rem;margin:0;">H: <input type="number" id="ie-out-h" min="32" max="4096" style="width:78px;padding:0.25rem 0.4rem;"></label>
        <select id="ie-out-format" class="ed-select" style="width:auto;">
          <option value="image/webp">WebP (90%)</option>
          <option value="image/jpeg">JPEG (92%)</option>
          <option value="image/png">PNG (Lossless)</option>
        </select>
        <span id="ie-status" style="color:var(--vp-muted);font-weight:600;"></span>
      </div>
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm" id="ie-save-focal-btn" data-tip="Save focal point without modifying pixels">${ICONS.crosshair} <span>Save Focal Point</span></button>
        <button type="button" class="btn btn-sm" id="ie-save-replace-btn">${escapeHtml(_('ie_save_replace'))}</button>
        <button type="button" class="btn btn-primary btn-sm" id="ie-save-copy-btn">${escapeHtml(_('ie_save_copy'))}</button>
      </div>
    </div>
  </div>
</div>

<div id="vp-sidebar-flyout" class="vp-sidebar-flyout" role="menu"></div>
<div id="vp-tooltip" class="vp-tooltip" role="tooltip"></div>
<div id="adm-toast"></div>
<script src="/_vyplo/assets/admin-editor.js?v=2027j" defer></script>
</body>
</html>`;
}

export function renderAuthPage({
  isSetup = false,
  mode = '',
  loginAction = '/admin/login',
  backLoginUrl = '/admin/login',
  emailEnabled = false,
  demoMode = false,
  resetToken = '',
  info = '',
  error = '',
  siteConfig = {},
  uiLang = '',
  preimportedStats = null,
  setupPrefill = null,
}) {
  const lang = ADMIN_LANGS.includes(uiLang) ? uiLang : getAdminLang(siteConfig);
  const dir = isRtlLang(lang) ? 'rtl' : 'ltr';
  const arrFwd = dir === 'rtl' ? '←' : '→';
  const arrBack = dir === 'rtl' ? '→' : '←';
  const _ = (key, vars) => t(lang, key, vars);
  const hasPreimported = Boolean(preimportedStats && preimportedStats.hasPreimported);
  const langOpts = ADMIN_LANGS.map(
    (code) => `<option value="${code}" ${code === lang ? 'selected' : ''}>${escapeHtml(ADMIN_LANG_LABELS[code] || code.toUpperCase())}</option>`
  ).join('');
  const siteLangCode = hasPreimported && ADMIN_LANGS.includes(siteConfig?.default_lang)
    ? siteConfig.default_lang
    : lang;
  const siteLangOpts = ADMIN_LANGS.map(
    (code) => `<option value="${code}" ${code === siteLangCode ? 'selected' : ''}>${escapeHtml(ADMIN_LANG_LABELS[code] || code.toUpperCase())}</option>`
  ).join('');
  const lockIconSvg = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  const preimportedStatParts = hasPreimported
    ? [
        preimportedStats.itemsCount > 0 ? _('wiz_mode_existing_items', { n: preimportedStats.itemsCount }) : '',
        preimportedStats.mediaCount > 0 ? _('wiz_mode_existing_media', { n: preimportedStats.mediaCount }) : '',
        preimportedStats.formsCount > 0 ? _('wiz_mode_existing_forms', { n: preimportedStats.formsCount }) : '',
      ].filter(Boolean)
    : [];
  const defaultTaglineVal = hasPreimported
    ? String(siteConfig.tagline ?? '')
    : String(siteConfig.tagline || 'Zero-Dependency Edge & AI-Native CMS');

  const topbar = `
  <div class="vp-auth-topbar">
    <a href="/" class="vp-auth-brand" style="text-decoration:none;">
      <img src="/_vyplo/assets/logo.svg" alt="Vyplo" style="height:30px;width:auto;display:block;">
    </a>
    <div class="vp-auth-lang">
      <label for="auth-lang-select" class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);">${escapeHtml(_('auth_lang_label'))}</label>
      <select id="auth-lang-select" aria-label="${escapeHtml(_('auth_lang_label'))}">${langOpts}</select>
    </div>
  </div>`;

  const cardBody = isSetup
    ? `
    <div class="vp-auth-hero">
      <img src="/_vyplo/assets/vylolo/vylolo-explorer.webp" alt="Vylolo">
      <div>
        <h1>${escapeHtml(_('wiz_site_heading'))}</h1>
        <p>${escapeHtml(_('wiz_site_sub'))}</p>
      </div>
    </div>
    <div class="vp-stepper" id="wiz-stepper">
      <div class="vp-step-pill active" data-step-ind="1"><span class="vp-step-num">1</span><span>${escapeHtml(_('wiz_step_site'))}</span></div>
      <div class="vp-step-line"></div>
      <div class="vp-step-pill" data-step-ind="2"><span class="vp-step-num">2</span><span>${escapeHtml(_('wiz_step_account'))}</span></div>
      <div class="vp-step-line"></div>
      <div class="vp-step-pill" data-step-ind="3"><span class="vp-step-num">3</span><span>${escapeHtml(_('wiz_step_launch'))}</span></div>
    </div>
    ${error ? `<p style="color:#f87171;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:8px;">${escapeHtml(error)}</p>` : ''}
    <form id="setup-wizard-form" method="POST" action="${escapeHtml(loginAction)}" enctype="multipart/form-data">
      <div class="vp-wiz-panel active" data-wiz-step="1">
        <div class="form-row">
          <label for="wiz-site-name">${escapeHtml(_('wiz_site_title'))}</label>
          <input id="wiz-site-name" type="text" name="site_name" value="${escapeHtml(siteConfig.site_name || 'Vyplo')}" maxlength="120" required>
        </div>
        <div class="form-row">
          <label for="wiz-tagline">${escapeHtml(_('wiz_site_tagline'))}</label>
          <input id="wiz-tagline" type="text" name="tagline" value="${escapeHtml(defaultTaglineVal)}" maxlength="240">
        </div>
        <div class="form-row">
          <label for="wiz-primary-lang">${escapeHtml(_('wiz_site_lang'))}</label>
          <select id="wiz-primary-lang" name="default_lang">${siteLangOpts}</select>
        </div>
        ${(() => {
          const curSiteMode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
          const defaultEmpty = curSiteMode !== 'fullstack';
          const startModeCards = hasPreimported
            ? `<label class="vp-mode-card selected vp-mode-card-locked" aria-readonly="true">
              <input type="radio" name="start_mode" value="existing" checked tabindex="-1">
              <div style="flex:1;min-width:0;">
                <div class="vp-mode-card-head">
                  <strong>${escapeHtml(_('wiz_mode_existing_title'))}</strong>
                  <span class="vp-mode-lock-badge">${lockIconSvg}${escapeHtml(_('wiz_mode_existing_locked'))}</span>
                </div>
                ${preimportedStatParts.length > 0 ? `<div class="vp-mode-stats">${escapeHtml(preimportedStatParts.join(' · '))}</div>` : ''}
                <span>${escapeHtml(_('wiz_mode_existing_desc'))}</span>
              </div>
            </label>`
            : `<label class="vp-mode-card${defaultEmpty ? '' : ' selected'}">
              <input type="radio" name="start_mode" value="demo"${defaultEmpty ? '' : ' checked'}>
              <div><strong>${escapeHtml(_('wiz_mode_demo_title'))}</strong><span>${escapeHtml(_('wiz_mode_demo_desc'))}</span></div>
            </label>
            <label class="vp-mode-card${defaultEmpty ? ' selected' : ''}">
              <input type="radio" name="start_mode" value="empty"${defaultEmpty ? ' checked' : ''}>
              <div><strong>${escapeHtml(_('wiz_mode_empty_title'))}</strong><span>${escapeHtml(_('wiz_mode_empty_desc'))}</span></div>
            </label>
            <label class="vp-mode-card">
              <input type="radio" name="start_mode" value="import">
              <div><strong>${escapeHtml(_('wiz_mode_import_title'))}</strong><span>${escapeHtml(_('wiz_mode_import_desc'))}</span></div>
            </label>`;
          return `<div class="form-row">
          <label for="wiz-site-mode">${escapeHtml(_('site_mode_label'))}</label>
          <select id="wiz-site-mode" name="site_mode">
            <option value="fullstack" ${curSiteMode === 'fullstack' ? 'selected' : ''}>${escapeHtml(_('site_mode_fullstack'))}</option>
            <option value="static_host" ${curSiteMode === 'static_host' ? 'selected' : ''}>${escapeHtml(_('site_mode_static_host'))}</option>
            <option value="headless" ${curSiteMode === 'headless' ? 'selected' : ''}>${escapeHtml(_('site_mode_headless'))}</option>
          </select>
        </div>
        <div class="form-row">
          <label>${escapeHtml(_('wiz_start_mode'))}</label>
          <div class="vp-mode-cards">${startModeCards}</div>
        </div>`;
        })()}
        ${hasPreimported ? '' : `<div class="form-row" id="wiz-backup-wrap" style="display:none;">
          <label for="wiz-backup-file">${escapeHtml(_('wiz_backup_file'))}</label>
          <input id="wiz-backup-file" type="file" name="backup_file" accept=".json,application/json">
        </div>`}
        <div class="vp-wiz-actions" style="justify-content:flex-end;">
          <button type="button" id="wiz-next-1" class="btn btn-primary">${escapeHtml(_('wiz_continue'))} ${arrFwd}</button>
        </div>
      </div>

      <div class="vp-wiz-panel" data-wiz-step="2">
        <p style="margin:0 0 0.9rem;font-size:12.5px;color:#94a3b8;">${escapeHtml(_('wiz_account_sub'))}</p>
        <div class="form-row">
          <label for="wiz-username">${escapeHtml(_('username'))}</label>
          <input id="wiz-username" type="text" name="username" value="${escapeHtml(setupPrefill?.username || '')}" required autocomplete="username">
        </div>
        <div class="form-row">
          <label for="wiz-email">${escapeHtml(_('email'))}</label>
          <input id="wiz-email" type="email" name="email" value="${escapeHtml(setupPrefill?.email || '')}" required autocomplete="email">
        </div>
        <div class="form-row">
          <label for="wiz-display-name">${escapeHtml(_('display_name'))}</label>
          <input id="wiz-display-name" type="text" name="display_name" value="${escapeHtml(setupPrefill?.display_name || '')}" required>
        </div>
        <div class="form-row">
          <label for="wiz-password">${escapeHtml(_('password'))}</label>
          <input id="wiz-password" type="password" name="password" required minlength="8" maxlength="128" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9 ]).{8,128}" title="8–128 chars: uppercase, lowercase, number, and symbol (e.g. . @ ! #)" autocomplete="new-password"
            data-lbl-weak="${escapeHtml(_('wiz_pw_weak'))}" data-lbl-fair="${escapeHtml(_('wiz_pw_fair'))}"
            data-lbl-good="${escapeHtml(_('wiz_pw_good'))}" data-lbl-strong="${escapeHtml(_('wiz_pw_strong'))}"
            data-lbl-min="${escapeHtml(_('wiz_pw_min'))}">
          <div class="vp-pw-meter"><span id="wiz-pw-bar"></span></div>
          <div class="vp-pw-hint" id="wiz-pw-hint">${escapeHtml(_('wiz_pw_min'))}</div>
        </div>
        <div class="vp-wiz-actions">
          <button type="button" id="wiz-prev-2" class="btn">${arrBack} ${escapeHtml(_('wiz_back'))}</button>
          <button type="button" id="wiz-next-2" class="btn btn-primary">${escapeHtml(_('wiz_continue'))} ${arrFwd}</button>
        </div>
      </div>

      <div class="vp-wiz-panel" data-wiz-step="3">
        <div class="vp-auth-hero" style="margin-bottom:0.85rem;">
          <img src="/_vyplo/assets/vylolo/vylolo-wave.webp" alt="Vylolo">
          <div>
            <h2 style="margin:0 0 0.2rem;font-size:1.1rem;color:#fff;">${escapeHtml(_('wiz_launch_heading'))}</h2>
            <p style="margin:0;font-size:12.5px;color:#94a3b8;">${escapeHtml(_('wiz_launch_sub'))}</p>
          </div>
        </div>
        <div class="vp-wiz-summary">
          <div class="vp-wiz-summary-row"><span style="color:#94a3b8;">${escapeHtml(_('wiz_summary_site'))}</span><strong id="wiz-sum-site">${escapeHtml(siteConfig.site_name || 'Vyplo')}</strong></div>
          <div class="vp-wiz-summary-row"><span style="color:#94a3b8;">${escapeHtml(_('wiz_summary_mode'))}</span><strong id="wiz-sum-mode" data-lbl-demo="${escapeHtml(_('wiz_mode_demo_title'))}" data-lbl-empty="${escapeHtml(_('wiz_mode_empty_title'))}" data-lbl-import="${escapeHtml(_('wiz_mode_import_title'))}" data-lbl-existing="${escapeHtml(_('wiz_mode_existing_title'))}">${escapeHtml(hasPreimported ? _('wiz_mode_existing_title') : _('wiz_mode_demo_title'))}</strong></div>
          <div class="vp-wiz-summary-row"><span style="color:#94a3b8;">${escapeHtml(_('wiz_summary_admin'))}</span><strong id="wiz-sum-admin">—</strong></div>
        </div>
        <div class="vp-wiz-actions">
          <button type="button" id="wiz-prev-3" class="btn">${arrBack} ${escapeHtml(_('wiz_back'))}</button>
          <button type="submit" id="wiz-submit-btn" class="btn btn-primary">${escapeHtml(_('wiz_launch_btn'))} ${arrFwd}</button>
        </div>
      </div>
    </form>`
    : mode === 'totp'
      ? `
    <div class="vp-auth-hero">
      <img src="/_vyplo/assets/vylolo/vylolo-coder.webp" alt="Vylolo">
      <div>
        <h1>${escapeHtml(_('sec_2fa_verify_heading'))}</h1>
        <p>${escapeHtml(_('sec_2fa_verify_sub'))}</p>
      </div>
    </div>
    ${error ? `<p style="color:#f87171;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:8px;">${escapeHtml(error)}</p>` : ''}
    <form method="POST" action="${escapeHtml(loginAction)}">
      <div class="form-row">
        <label for="totp-code-input">${escapeHtml(_('sec_2fa_code_label'))}</label>
        <input id="totp-code-input" type="text" name="totp_code" required autocomplete="one-time-code" inputmode="text" placeholder="123456 / XXXX-XXXX" style="text-align:center;font-size:1.1rem;letter-spacing:0.14em;direction:ltr;">
      </div>
      <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;margin-top:0.35rem;">${escapeHtml(_('sec_2fa_verify_btn'))}</button>
      <div style="text-align:center;margin-top:0.85rem;">
        <a href="${escapeHtml(backLoginUrl)}" style="font-size:12.5px;color:#94a3b8;">${arrBack} ${escapeHtml(_('sec_2fa_back_login'))}</a>
      </div>
    </form>`
      : mode === 'forgot'
        ? `
    <div class="vp-auth-hero">
      <img src="/_vyplo/assets/vylolo/vylolo-explorer.webp" alt="Vylolo">
      <div>
        <h1>${escapeHtml(_('sec_forgot_heading'))}</h1>
        <p>${escapeHtml(_('sec_forgot_sub'))}</p>
      </div>
    </div>
    ${error ? `<p style="color:#f87171;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:8px;">${escapeHtml(error)}</p>` : ''}
    ${info ? `<p style="color:#34d399;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);border-radius:8px;">${escapeHtml(info)}</p>` : ''}
    ${
      emailEnabled
        ? `<form method="POST" action="${escapeHtml(loginAction)}" style="margin-bottom:1.1rem;">
            <input type="hidden" name="recovery_type" value="email">
            <div class="form-row">
              <label for="forgot-email-id">${escapeHtml(_('sec_forgot_email_label'))}</label>
              <input id="forgot-email-id" type="text" name="identifier" required autocomplete="username">
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;">${escapeHtml(_('sec_forgot_send_btn'))}</button>
          </form>
          <div class="vp-auth-divider"><span>${escapeHtml(_('sec_forgot_or_recovery'))}</span></div>`
        : ''
    }
    <form method="POST" action="${escapeHtml(loginAction)}">
      <input type="hidden" name="recovery_type" value="recovery_code">
      <div class="form-row"><label for="rec-ident">${escapeHtml(_('username'))} / ${escapeHtml(_('email'))}</label><input id="rec-ident" type="text" name="identifier" required autocomplete="username"></div>
      <div class="form-row"><label for="rec-code">${escapeHtml(_('sec_forgot_rec_code_label'))}</label><input id="rec-code" type="text" name="recovery_code" required placeholder="XXXX-XXXX" style="direction:ltr;"></div>
      <div class="form-row"><label for="rec-new-pw">${escapeHtml(_('sec_new_password'))}</label><input id="rec-new-pw" type="password" name="new_password" required minlength="8" maxlength="128" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9 ]).{8,128}" title="8–128 chars: uppercase, lowercase, number, and symbol (e.g. . @ ! #)" autocomplete="new-password"></div>
      <button type="submit" class="btn ${emailEnabled ? '' : 'btn-primary'}" style="width:100%;justify-content:center;">${escapeHtml(_('sec_forgot_rec_btn'))}</button>
    </form>
    <p style="font-size:11.5px;color:#94a3b8;margin:0.85rem 0 0;line-height:1.5;">${escapeHtml(_('sec_forgot_cli_hint'))} <code>vyplo reset-password &lt;user&gt; &lt;pass&gt;</code></p>
    <div style="text-align:center;margin-top:0.85rem;">
      <a href="${escapeHtml(backLoginUrl)}" style="font-size:12.5px;color:#94a3b8;">${arrBack} ${escapeHtml(_('sec_2fa_back_login'))}</a>
    </div>`
        : mode === 'reset'
          ? `
    <div class="vp-auth-hero">
      <img src="/_vyplo/assets/vylolo/vylolo-coder.webp" alt="Vylolo">
      <div>
        <h1>${escapeHtml(_('sec_reset_heading'))}</h1>
        <p>${escapeHtml(_('sec_reset_sub'))}</p>
      </div>
    </div>
    ${error ? `<p style="color:#f87171;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:8px;">${escapeHtml(error)}</p>` : ''}
    ${
      resetToken
        ? `<form method="POST" action="${escapeHtml(loginAction)}">
            <input type="hidden" name="token" value="${escapeHtml(resetToken)}">
            <div class="form-row"><label for="reset-new-pw">${escapeHtml(_('sec_new_password'))}</label><input id="reset-new-pw" type="password" name="new_password" required minlength="8" maxlength="128" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9 ]).{8,128}" title="8–128 chars: uppercase, lowercase, number, and symbol (e.g. . @ ! #)" autocomplete="new-password"></div>
            <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;">${escapeHtml(_('sec_reset_btn'))}</button>
          </form>`
        : ''
    }
    <div style="text-align:center;margin-top:0.85rem;">
      <a href="${escapeHtml(backLoginUrl)}" style="font-size:12.5px;color:#94a3b8;">${arrBack} ${escapeHtml(_('sec_2fa_back_login'))}</a>
    </div>`
          : mode === 'magic-confirm'
            ? `
    <div class="vp-auth-hero">
      <img src="/_vyplo/assets/vylolo/vylolo-wave.webp" alt="Vylolo">
      <div>
        <h1>${escapeHtml(_('sec_magic_confirm_heading'))}</h1>
        <p>${escapeHtml(_('sec_magic_confirm_sub'))}</p>
      </div>
    </div>
    ${error ? `<p style="color:#f87171;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:8px;">${escapeHtml(error)}</p>` : ''}
    ${
      resetToken
        ? `<form method="POST" action="${escapeHtml(loginAction)}">
            <input type="hidden" name="confirm_token" value="${escapeHtml(resetToken)}">
            <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;">${escapeHtml(_('sec_magic_confirm_btn'))}</button>
          </form>`
        : ''
    }
    <div style="text-align:center;margin-top:0.85rem;">
      <a href="${escapeHtml(backLoginUrl)}" style="font-size:12.5px;color:#94a3b8;">${arrBack} ${escapeHtml(_('sec_2fa_back_login'))}</a>
    </div>`
            : `
    <div class="vp-auth-hero">
      <img src="/_vyplo/assets/vylolo/vylolo-coder.webp" alt="Vylolo">
      <div>
        <h1>${escapeHtml(_('signin_heading'))}</h1>
        <p>${escapeHtml(_('signin_sub'))}</p>
      </div>
    </div>
    ${error ? `<p style="color:#f87171;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);border-radius:8px;">${escapeHtml(error)}</p>` : ''}
    ${info ? `<p style="color:#34d399;font-size:0.88rem;margin:0 0 0.85rem;padding:0.55rem 0.75rem;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.3);border-radius:8px;">${escapeHtml(info)}</p>` : ''}
    ${
      demoMode
        ? `<div data-vyplo-demo-login="1" style="margin:0 0 1rem;padding:0.85rem 0.95rem;background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.38);border-radius:10px;text-align:center;">
            <div style="display:inline-flex;align-items:center;gap:0.35rem;padding:0.12rem 0.55rem;border-radius:999px;background:rgba(16,185,129,0.18);border:1px solid rgba(16,185,129,0.42);color:#6ee7b7;font-size:0.68rem;font-weight:700;letter-spacing:0.05em;margin-bottom:0.55rem;">DEMO SANDBOX</div>
            <a href="/demo" class="btn btn-primary vp-btn vp-btn-primary" style="width:100%;justify-content:center;text-decoration:none;color:var(--vp-accent-fg);box-sizing:border-box;">${escapeHtml(_('demo_enter_btn'))}</a>
          </div>`
        : ''
    }

    <div id="auth-panel-password" data-auth-panel="password">
      <form method="POST" action="${escapeHtml(loginAction)}">
        <div class="form-row"><label for="login-username">${escapeHtml(_('username'))} / ${escapeHtml(_('email'))}</label><input id="login-username" type="text" name="username" required autocomplete="username"></div>
        <div class="form-row">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.3rem;">
            <label for="login-password" style="margin:0;">${escapeHtml(_('password'))}</label>
            <a href="${escapeHtml(loginAction)}/forgot-password" style="font-size:12px;color:#34d399;">${escapeHtml(_('sec_forgot_link'))}</a>
          </div>
          <input id="login-password" type="password" name="password" required minlength="8" autocomplete="current-password">
        </div>
        <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;margin-top:0.35rem;">${escapeHtml(_('signin_btn'))}</button>
      </form>
    </div>

    <div id="auth-panel-passkey" data-auth-panel="passkey" style="display:none;">
      <p style="margin:0 0 0.85rem;font-size:12.5px;color:#94a3b8;">${escapeHtml(_('sec_passkeys_desc'))}</p>
      <button type="button" id="passkey-login-btn" class="btn btn-primary" style="width:100%;justify-content:center;padding:0.62rem 1rem;"
        data-options-url="${escapeHtml(loginAction)}/passkey/options"
        data-verify-url="${escapeHtml(loginAction)}/passkey/verify">
        <svg class="vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>
        <span>${escapeHtml(_('sec_passkey_signin'))}</span>
      </button>
      <p id="passkey-login-status" style="display:none;color:#f87171;font-size:12px;margin:0.55rem 0 0;text-align:center;"></p>
    </div>

    ${
      emailEnabled
        ? `<div id="auth-panel-magic" data-auth-panel="magic" style="display:none;">
            <p style="margin:0 0 0.85rem;font-size:12.5px;color:#94a3b8;">${escapeHtml(_('sec_magic_sub'))}</p>
            <form method="POST" action="${escapeHtml(loginAction)}/magic-link">
              <div class="form-row"><label for="magic-ident">${escapeHtml(_('username'))} / ${escapeHtml(_('email'))}</label><input id="magic-ident" type="text" name="identifier" required autocomplete="email"></div>
              <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center;">${escapeHtml(_('sec_magic_send_btn'))}</button>
            </form>
          </div>`
        : ''
    }

    <div style="margin-top:1.1rem;padding-top:0.9rem;border-top:1px solid #17302b;text-align:center;">
      <button type="button" id="auth-switch-method-btn" style="background:none;border:none;color:#34d399;font-size:12.5px;font-weight:600;cursor:pointer;padding:0.2rem 0.4rem;">
        ${escapeHtml(_('sec_try_another_way'))}
      </button>
      <div id="auth-method-chooser" style="display:none;margin-top:0.65rem;gap:0.45rem;flex-direction:column;">
        <button type="button" class="btn vp-passkey-btn" data-auth-method="passkey">${escapeHtml(_('sec_method_passkey'))}</button>
        <button type="button" class="btn" style="width:100%;justify-content:center;background:#061311;color:#e4e4e7;border-color:#1e3a34;" data-auth-method="password">${escapeHtml(_('sec_method_password'))}</button>
        ${emailEnabled ? `<button type="button" class="btn" style="width:100%;justify-content:center;background:#061311;color:#e4e4e7;border-color:#1e3a34;" data-auth-method="magic">${escapeHtml(_('sec_method_magic'))}</button>` : ''}
        <a href="${escapeHtml(loginAction)}/forgot-password" style="font-size:12px;color:#94a3b8;margin-top:0.2rem;">${escapeHtml(_('sec_forgot_link'))}</a>
      </div>
    </div>`;

  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" dir="${dir}" data-scheme="emerald">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <link rel="icon" type="image/svg+xml" href="/_vyplo/assets/favicon.svg">
  <title>${escapeHtml(isSetup ? _('setup_title') : _('signin_title'))}</title>
  <style>${ADMIN_CSS}</style>
</head>
<body class="vp-auth-body">
  ${topbar}
  <div class="vp-auth-card ${isSetup ? '' : 'login-only'}">
    ${cardBody}
  </div>
  <script src="/_vyplo/assets/admin-editor.js?v=2027j" defer></script>
</body>
</html>`;
}

export function renderDashboardView({
  user = null,
  stats = {},
  recentPosts = [],
  recentComments = [],
  recentLeads = [],
  scheduledPosts = [],
  analyticsSummary = null,
  siteConfig = {},
  seoGlobal = {},
  welcomeInfo = null,
}) {
  const lang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(lang, key, vars);
  const isAdmin = user?.role === 'admin';
  const isEditorOrAdmin = isAdmin || user?.role === 'editor';
  const loginPath = siteConfig.admin_login_path || '/admin/login';
  const isCustomLogin = loginPath !== '/admin/login';
  const primaryLang = siteConfig.default_lang || siteConfig.primary_author_lang || 'en';
  const primaryLangCode = primaryLang.toUpperCase();
  const modeKey = welcomeInfo?.startMode === 'demo'
    ? 'welcome_mode_demo'
    : welcomeInfo?.startMode === 'import'
      ? 'welcome_mode_import'
      : welcomeInfo?.startMode === 'existing'
        ? 'welcome_mode_existing'
        : 'welcome_mode_empty';
  const welcomeModal = welcomeInfo?.show
    ? `<div id="welcome-modal" class="modal-backdrop open" role="dialog" aria-modal="true" aria-labelledby="welcome-modal-title">
        <div class="modal-box vp-welcome-box">
          <img src="/_vyplo/assets/vylolo/vylolo-celebrate.webp" alt="Vylolo Celebrate">
          <h2 id="welcome-modal-title" style="margin:0 0 0.35rem;font-size:1.35rem;">${escapeHtml(_('welcome_title', { name: welcomeInfo.displayName || 'Admin' }))}</h2>
          <p style="margin:0 0 0.9rem;font-size:0.84rem;color:var(--vp-muted);">${escapeHtml(_('welcome_subtitle'))}</p>
          <div style="display:inline-flex;align-items:center;gap:0.45rem;margin-bottom:0.85rem;">
            <span style="font-size:0.78rem;color:var(--vp-muted);">${escapeHtml(_('welcome_role_label'))}:</span>
            <span class="badge badge-ok">${escapeHtml(_('welcome_role_admin'))}</span>
          </div>
          <p style="margin:0 0 0.65rem;font-size:0.82rem;color:var(--vp-muted);line-height:1.55;">${escapeHtml(_('welcome_role_desc'))}</p>
          <p style="margin:0 0 1.25rem;font-size:0.82rem;padding:0.55rem 0.75rem;border-radius:8px;background:var(--vp-surface-2);border:1px solid var(--vp-border);">${escapeHtml(_(modeKey))}</p>
          <div style="display:flex;align-items:center;justify-content:center;gap:0.65rem;flex-wrap:wrap;">
            <button type="button" id="welcome-close-btn" class="btn btn-primary">${escapeHtml(_('welcome_cta_start'))}</button>
            <a href="/admin/posts/new" class="btn">${escapeHtml(_('welcome_cta_new_post'))}</a>
          </div>
        </div>
      </div>`
    : '';

  const widgetDefs = [
    { id: 'stats', label: _('dash_widget_stats') },
    { id: 'quick_draft', label: _('dash_widget_quick_draft') },
    { id: 'recent_activity', label: _('dash_widget_recent') },
    ...(isEditorOrAdmin ? [{ id: 'community_leads', label: _('dash_widget_community') }] : []),
    { id: 'upcoming_schedule', label: _('dash_widget_schedule') },
    ...(isAdmin ? [{ id: 'seo_api', label: _('dash_widget_seo') }] : []),
    { id: 'security_shield', label: _('dash_widget_security') },
    { id: 'quick_shortcuts', label: _('dash_widget_shortcuts') },
  ];

  const widgetControls = (id) => `<span class="vp-dash-head-right">
    <span class="vp-dash-ctl">
      <button type="button" class="vp-dash-mini-btn dash-move-up" data-widget="${id}" data-tip="Move up" aria-label="Move up">${ICONS.chevronUp}</button>
      <button type="button" class="vp-dash-mini-btn dash-move-down" data-widget="${id}" data-tip="Move down" aria-label="Move down">${ICONS.chevronDown}</button>
      <button type="button" class="vp-dash-mini-btn dash-hide-btn" data-widget="${id}" data-tip="Hide widget" aria-label="Hide">${ICONS.x}</button>
    </span>
    <button type="button" class="vp-dash-collapse-btn dash-collapse-btn" data-widget="${id}" data-tip="Collapse / Expand" aria-label="Collapse or expand panel" aria-expanded="true">${ICONS.chevronUp}</button>
  </span>`;

  const displayName = user?.display_name || user?.username || 'Admin';
  const hasTotp = Boolean(stats.hasTotp);
  const passkeysCnt = Number(stats.passkeysCount || 0);
  const securityScore = 40 + (hasTotp ? 30 : 0) + (passkeysCnt > 0 ? 20 : 0) + (isCustomLogin ? 10 : 0);

  // Multi-segment interactive security donut pillars (100% total)
  const donutR = 42;
  const donutCirc = Number((2 * Math.PI * donutR).toFixed(2));
  const secSegments = [
    {
      id: 'core',
      label: _('dash_sec_core'),
      short: _('dash_sec_core'),
      pct: 40,
      active: true,
      color: '#10b981',
      status: _('dash_core_active'),
      desc: _('dash_core_desc'),
    },
    {
      id: 'totp',
      label: _('dash_sec_2fa'),
      short: '2FA',
      pct: 30,
      active: hasTotp,
      color: hasTotp ? '#2563eb' : '#94a3b8',
      status: hasTotp ? _('dash_2fa_pts_on') : _('dash_2fa_pts_off'),
      desc: hasTotp ? _('dash_2fa_desc_on') : _('dash_2fa_desc_off'),
    },
    {
      id: 'passkey',
      label: _('dash_sec_passkeys'),
      short: _('dash_sec_passkeys'),
      pct: 20,
      active: passkeysCnt > 0,
      color: passkeysCnt > 0 ? '#8b5cf6' : '#cbd5e1',
      status: passkeysCnt > 0 ? _('dash_passkey_pts_on', { n: passkeysCnt }) : _('dash_passkey_pts_off'),
      desc: passkeysCnt > 0
        ? `${passkeysCnt} WebAuthn`
        : _('dash_passkey_desc_off'),
    },
    {
      id: 'login',
      label: _('dash_sec_login_url'),
      short: _('dash_sec_login_url'),
      pct: 10,
      active: isCustomLogin,
      color: isCustomLogin ? '#f59e0b' : '#cbd5e1',
      status: isCustomLogin ? _('dash_login_pts_on') : _('dash_login_pts_off'),
      desc: isCustomLogin
        ? `${loginPath}`
        : _('dash_login_desc_off'),
    },
  ];
  let cumSegLen = 0;
  const donutGap = 3.2;
  const donutSvgSegs = secSegments.map((seg, idx) => {
    const segLen = (seg.pct / 100) * donutCirc;
    const drawLen = Math.max(2, Number((segLen - donutGap).toFixed(2)));
    const dashOffset = Number((-cumSegLen).toFixed(2));
    cumSegLen += segLen;
    return { ...seg, idx, drawLen, dashOffset };
  });

  // Build interactive 14-day Area Chart (cookie-free analytics views, fallback to 14-day content activity)
  const sparkDays = [];
  const viewsByDay = new Map((analyticsSummary?.dailySeries || []).map((r) => [String(r.day), Number(r.views || 0)]));
  const hasViews = Number(analyticsSummary?.totalViews || 0) > 0;
  const updatesByDay = new Map();
  if (!hasViews) {
    for (const p of recentPosts) {
      const d = String(p.updated_at || '').slice(0, 10);
      if (d) updatesByDay.set(d, (updatesByDay.get(d) || 0) + 1);
    }
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtShortDate = (iso) => {
    const m = Number(iso.slice(5, 7)) - 1;
    const d = Number(iso.slice(8, 10));
    return `${MONTHS[m] || ''} ${String(d).padStart(2, '0')}`;
  };
  const nowMs = Date.now();
  for (let i = 13; i >= 0; i--) {
    const dayStr = new Date(nowMs - i * 86400_000).toISOString().slice(0, 10);
    const val = hasViews ? (viewsByDay.get(dayStr) || 0) : (updatesByDay.get(dayStr) || 0);
    sparkDays.push({ day: dayStr, label: fmtShortDate(dayStr), val });
  }
  const rawMax = Math.max(0, ...sparkDays.map((d) => d.val));
  const sparkMax = rawMax <= 1 ? 2 : Math.ceil(rawMax * 1.15);
  const sparkMid = Math.round(sparkMax / 2);
  const sparkW = 600;
  const sparkH = 100;
  const padT = 8;
  const padB = 6;
  const plotH = sparkH - padT - padB;
  const sparkPts = sparkDays.map((d, idx) => {
    const xPct = Number(((idx / Math.max(1, sparkDays.length - 1)) * 100).toFixed(2));
    const x = Number(((xPct / 100) * sparkW).toFixed(1));
    const y = Number((padT + plotH - (d.val / sparkMax) * plotH).toFixed(1));
    const yPct = Number(((y / sparkH) * 100).toFixed(2));
    const prev = idx > 0 ? sparkDays[idx - 1] : null;
    return { x, y, xPct, yPct, day: d.day, label: d.label, val: d.val, prevVal: prev ? prev.val : null, prevLabel: prev ? prev.label : '' };
  });
  const sparkLinePath = sparkPts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x},${pt.y}`).join(' ');
  const sparkAreaPath = `${sparkLinePath} L${sparkPts[sparkPts.length - 1].x},${padT + plotH} L${sparkPts[0].x},${padT + plotH} Z`;
  const bestDay = sparkPts.reduce((best, pt) => (pt.val > best.val ? pt : best), sparkPts[0]);
  const sparkMetricTotal = hasViews ? Number(analyticsSummary.totalViews || 0) : recentPosts.length;
  const sparkUnit = hasViews ? _('dash_views_unit') : _('dash_updates_unit');
  const sparkMetricLabel = hasViews
    ? `${sparkMetricTotal} ${_('dash_views_unit')} · ${Number(analyticsSummary.todayViews || 0)} ${_('dash_today_lbl')} (14d)`
    : _('dash_recent_updates_14d', { n: sparkMetricTotal });
  const xTickIndices = [0, 3, 6, 9, 13];

  const dashLiveLink = resolveLiveSiteLink(siteConfig);
  const dashLiveBtn = dashLiveLink.configured
    ? `<a href="${escapeHtml(dashLiveLink.href)}" target="_blank" rel="noopener noreferrer" class="btn">${ICONS.externalLink} <span>${escapeHtml(_('dash_view_site'))}</span></a>`
    : isAdmin
    ? `<a href="${escapeHtml(dashLiveLink.href)}" class="btn">${ICONS.settings} <span>${escapeHtml(_('dash_set_frontend_url'))}</span></a>`
    : '';

  return `
${welcomeModal}
<div class="vp-dash-head">
  <div class="vp-dash-greeting">
    <h2>${escapeHtml(siteConfig.site_name || 'Vyplo')} · ${escapeHtml(displayName)}</h2>
    <p>${escapeHtml(siteConfig.tagline || 'Zero-Dependency Edge & AI-Native CMS')}</p>
  </div>
  <div class="vp-dash-actions">
    <a href="/admin/posts/new" class="btn btn-primary">${ICONS.plus} <span>${escapeHtml(_('nav_add_post'))}</span></a>
    ${dashLiveBtn}
    <button type="button" id="dash-customize-btn" class="btn" aria-expanded="false">${ICONS.sliders} <span>${escapeHtml(_('dash_customize'))}</span></button>
  </div>
</div>

<div class="vp-dash-customizer" id="dash-customizer-panel" aria-label="${escapeHtml(_('dash_customize'))}">
  <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;">
    <div>
      <strong style="font-size:0.92rem;font-weight:600;">${escapeHtml(_('dash_customize'))}</strong>
      <div style="font-size:0.82rem;color:var(--vp-muted);">${escapeHtml(_('dash_customize_hint'))}</div>
    </div>
    <div style="display:flex;gap:0.45rem;">
      <button type="button" id="dash-reset-btn" class="btn btn-sm">${escapeHtml(_('dash_reset_layout'))}</button>
      <button type="button" id="dash-done-btn" class="btn btn-sm btn-primary">${escapeHtml(_('dash_done'))}</button>
    </div>
  </div>
  <div class="vp-dash-toggles">
    ${widgetDefs.map((w) => `<label class="vp-dash-toggle-chip"><input type="checkbox" class="dash-widget-toggle" data-widget="${w.id}" checked><span>${escapeHtml(w.label)}</span></label>`).join('')}
  </div>
</div>

<div class="vp-dash-board" id="vp-dash-board" data-user-id="${Number(user?.id || 0)}">
  <!-- Full-Width Top Drop Zone -->
  <div class="vp-dash-zone" data-zone="top">
    <!-- 1. Key Metrics -->
    <section class="vp-card vp-dash-widget" data-dash-widget="stats" draggable="true">
      <div class="widget-head">
        <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span><span>${escapeHtml(_('dash_widget_stats'))}</span></span>
        ${widgetControls('stats')}
      </div>
      <div class="vp-kpi-grid">
        <a href="/admin/posts?status=published" class="vp-kpi-card"><div class="vp-kpi-top"><span>${escapeHtml(_('published_dossiers'))}</span>${ICONS.posts}</div><div class="vp-kpi-val">${stats.publishedPosts || 0}</div></a>
        <a href="/admin/posts?status=draft" class="vp-kpi-card"><div class="vp-kpi-top"><span>${escapeHtml(_('drafts'))}</span>${ICONS.edit}</div><div class="vp-kpi-val">${stats.draftPosts || 0}</div></a>
        <a href="/admin/pages" class="vp-kpi-card"><div class="vp-kpi-top"><span>${escapeHtml(_('historical_books'))}</span>${ICONS.pages}</div><div class="vp-kpi-val">${stats.publishedPages || 0}</div></a>
        <a href="/admin/media" class="vp-kpi-card"><div class="vp-kpi-top"><span>${escapeHtml(_('media_assets'))}</span>${ICONS.media}</div><div class="vp-kpi-val">${stats.mediaCount || 0}</div></a>
        ${isEditorOrAdmin ? `<a href="/admin/comments?status=pending" class="vp-kpi-card"><div class="vp-kpi-top"><span>${escapeHtml(_('dash_pending_comments'))}</span>${ICONS.comments}</div><div class="vp-kpi-val">${stats.pendingComments || 0}</div></a>` : ''}
        ${isEditorOrAdmin ? `<a href="/admin/leads?status=new" class="vp-kpi-card"><div class="vp-kpi-top"><span>${escapeHtml(_('dash_new_leads'))}</span>${ICONS.inbox}</div><div class="vp-kpi-val">${stats.newLeads || 0}</div></a>` : ''}
      </div>
      <div class="vp-spark-card" id="vp-dash-sparkline" data-points="${escapeHtml(JSON.stringify(sparkPts))}" data-unit="${escapeHtml(sparkUnit)}">
        <div class="vp-spark-head">
          <span style="display:inline-flex;align-items:center;gap:0.4rem;">${ICONS.chart} <strong>${escapeHtml(sparkMetricLabel)}</strong></span>
          <span style="display:inline-flex;align-items:center;gap:0.85rem;flex-wrap:wrap;">
            <span style="font-size:0.78rem;color:var(--vp-muted);">${escapeHtml(_('dash_best_day'))}: <strong style="color:var(--vp-text);">${escapeHtml(bestDay.label)} · ${bestDay.val}</strong></span>
            ${isEditorOrAdmin ? `<a href="/admin/analytics" style="font-size:0.78rem;font-weight:500;">${escapeHtml(_('nav_analytics'))} ${isRtlLang(lang) ? '←' : '→'}</a>` : ''}
          </span>
        </div>
        <div class="vp-spark-layout">
          <div class="vp-spark-yaxis" aria-hidden="true"><span>${sparkMax}</span><span>${sparkMid}</span><span>0</span></div>
          <div class="vp-spark-plot-col">
            <div class="vp-spark-stage" id="vp-spark-stage">
              <svg class="vp-spark-svg" id="vp-spark-svg" viewBox="0 0 ${sparkW} ${sparkH}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(sparkMetricLabel)}">
                <defs>
                  <linearGradient id="vpSparkFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="var(--vp-accent)" stop-opacity="0.24"/>
                    <stop offset="100%" stop-color="var(--vp-accent)" stop-opacity="0.02"/>
                  </linearGradient>
                </defs>
                <line class="vp-spark-grid" x1="0" y1="${padT}" x2="${sparkW}" y2="${padT}"/>
                <line class="vp-spark-grid" x1="0" y1="${Number((padT + plotH / 2).toFixed(1))}" x2="${sparkW}" y2="${Number((padT + plotH / 2).toFixed(1))}"/>
                <line class="vp-spark-grid" x1="0" y1="${padT + plotH}" x2="${sparkW}" y2="${padT + plotH}"/>
                <path d="${sparkAreaPath}" fill="url(#vpSparkFill)"/>
                <path d="${sparkLinePath}" fill="none" stroke="var(--vp-accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
              </svg>
              <div class="vp-spark-crosshair" id="vp-spark-crosshair"></div>
              <div class="vp-spark-active-dot" id="vp-spark-dot"></div>
              <div class="vp-chart-popover" id="vp-spark-popover" role="status" aria-live="polite">
                <div class="vp-chart-pop-main" id="vp-spark-pop-main"></div>
                <div class="vp-chart-pop-delta" id="vp-spark-pop-delta"></div>
              </div>
            </div>
            <div class="vp-spark-xaxis" aria-hidden="true">
              ${xTickIndices.map((idx) => `<span>${escapeHtml(sparkPts[idx].label)}</span>`).join('')}
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>

  <!-- Gap-Free Independent 2-Column Masonry Zones -->
  <div class="vp-dash-cols">
    <div class="vp-dash-zone vp-dash-col" data-zone="col1">
      <!-- 3. Recent Activity -->
      <section class="vp-card vp-dash-widget" data-dash-widget="recent_activity" draggable="true">
        <div class="widget-head">
          <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span><span>${escapeHtml(_('recent_activity'))}</span></span>
          <div style="display:flex;align-items:center;gap:0.5rem;">
            <a href="/admin/posts" style="font-size:0.78rem;">${escapeHtml(_('nav_all_posts'))}</a>
            ${widgetControls('recent_activity')}
          </div>
        </div>
        <div class="vp-table-scroll">
          <table class="vp-table" style="box-shadow:none;">
            <thead><tr><th>ID</th><th>${escapeHtml(_('title_label'))}</th><th>${escapeHtml(_('status'))}</th></tr></thead>
            <tbody>
              ${recentPosts.length
                ? recentPosts.map((p) => {
                    const editUrl = p.post_type === 'page' ? `/admin/pages/edit/${p.id}` : `/admin/posts/edit/${p.id}`;
                    const typeTag = p.post_type === 'page' ? _('page') : _('post_dossier');
                    const stClass = p.status === 'published' ? 'badge-ok' : p.status === 'scheduled' ? 'badge-warn' : '';
                    return `<tr><td>#${p.id}</td><td><a href="${editUrl}" style="font-weight:600;">${escapeHtml(p.title || _('untitled'))}</a> <span class="badge" style="font-size:10.5px;">${escapeHtml(typeTag)}</span></td><td><span class="badge ${stClass}">${escapeHtml(p.status)}</span></td></tr>`;
                  }).join('')
                : `<tr><td colspan="3" style="color:var(--vp-muted);">${escapeHtml(_('no_dossiers'))}</td></tr>`}
            </tbody>
          </table>
        </div>
      </section>

      <!-- 2. Quick Draft -->
      <section class="vp-card vp-dash-widget" data-dash-widget="quick_draft" draggable="true">
        <div class="widget-head">
          <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span><span>${escapeHtml(_('quick_draft'))}</span></span>
          <div style="display:flex;align-items:center;gap:0.4rem;">
            <span class="badge">${escapeHtml(_('primary_badge', { lang: primaryLangCode }))}</span>
            ${widgetControls('quick_draft')}
          </div>
        </div>
        <form id="quick-draft-form" data-default-lang="${escapeHtml(primaryLang)}">
          <div class="form-row"><label>${escapeHtml(_('title_label'))}</label><input type="text" name="title" placeholder="${escapeHtml(_('title_placeholder'))}" required></div>
          <div class="form-row"><label>${escapeHtml(_('notes_content'))}</label><textarea name="body" rows="4" placeholder="${escapeHtml(_('notes_placeholder'))}"></textarea></div>
          <button type="submit" class="btn btn-primary">${escapeHtml(_('save_draft'))}</button>
          <span id="qd-status" style="margin-inline-start:0.5rem;font-size:0.8rem;"></span>
        </form>
      </section>

      ${isAdmin ? `<!-- 6. SEO & API Overview -->
      <section class="vp-card vp-dash-widget" data-dash-widget="seo_api" draggable="true">
        <div class="widget-head">
          <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span><span>${escapeHtml(_('seo_api_overview'))}</span></span>
          <div style="display:flex;align-items:center;gap:0.5rem;">
            <a href="/admin/settings" style="font-size:0.78rem;">${escapeHtml(_('configure'))}</a>
            ${widgetControls('seo_api')}
          </div>
        </div>
        <div class="vp-grid-2-sm" style="margin-bottom:0.85rem;">
          <div style="padding:0.72rem;background:var(--vp-surface-2);border-radius:9px;border:1px solid var(--vp-border);">
            <div style="font-size:0.76rem;color:var(--vp-muted);">${escapeHtml(_('search_indexing'))}</div>
            <div style="font-weight:600;">${escapeHtml(seoGlobal.allow_indexing ? _('indexable') : _('hidden_noindex'))}</div>
          </div>
          <div style="padding:0.72rem;background:var(--vp-surface-2);border-radius:9px;border:1px solid var(--vp-border);">
            <div style="font-size:0.76rem;color:var(--vp-muted);">${escapeHtml(_('redirects_301'))}</div>
            <div style="font-weight:600;font-variant-numeric:tabular-nums;">${escapeHtml(_('active_count', { n: stats.redirectsCount || 0 }))} · ${stats.notFoundCount || 0} 404s</div>
          </div>
          <div style="padding:0.72rem;background:var(--vp-surface-2);border-radius:9px;border:1px solid var(--vp-border);">
            <div style="font-size:0.76rem;color:var(--vp-muted);">${escapeHtml(_('headless_api'))}</div>
            <div style="font-weight:600;"><code>/api/v1</code> · <code>/mcp</code></div>
          </div>
          <div style="padding:0.72rem;background:var(--vp-surface-2);border-radius:9px;border:1px solid var(--vp-border);">
            <div style="font-size:0.76rem;color:var(--vp-muted);">${escapeHtml(_('ai_translator'))}</div>
            <div style="font-weight:600;">${escapeHtml(siteConfig.translation_provider || 'workers-ai')}</div>
          </div>
        </div>
        <a href="/admin/health" class="btn btn-sm">${escapeHtml(_('run_health_check'))}</a>
      </section>` : ''}
    </div>

    <div class="vp-dash-zone vp-dash-col" data-zone="col2">
      ${isEditorOrAdmin ? `<!-- 4. Comments & Leads -->
      <section class="vp-card vp-dash-widget" data-dash-widget="community_leads" draggable="true">
        <div class="widget-head">
          <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span><span>${escapeHtml(_('dash_widget_community'))}</span></span>
          <div style="display:flex;align-items:center;gap:0.5rem;">
            <a href="/admin/comments" style="font-size:0.78rem;">${escapeHtml(_('nav_comments'))}</a>
            <a href="/admin/leads" style="font-size:0.78rem;">${escapeHtml(_('nav_leads'))}</a>
            ${widgetControls('community_leads')}
          </div>
        </div>
        <div class="vp-dash-feed">
          ${recentLeads.map((ld) => `<div class="vp-dash-feed-item"><div><strong>${escapeHtml(ld.name || ld.email || 'Lead')}</strong> <span class="badge badge-ok">${escapeHtml(ld.form_name || 'contact')}</span><div style="color:var(--vp-muted);font-size:0.78rem;">${escapeHtml(ld.email || '')}</div></div><span class="badge">${escapeHtml(ld.status || 'new')}</span></div>`).join('')}
          ${recentComments.map((cm) => `<div class="vp-dash-feed-item"><div><strong>${escapeHtml(cm.author_name || 'Visitor')}</strong><div style="color:var(--vp-muted);font-size:0.78rem;">${escapeHtml(String(cm.body || '').slice(0, 90))}</div></div><span class="badge ${cm.status === 'pending' ? 'badge-warn' : ''}">${escapeHtml(cm.status || 'pending')}</span></div>`).join('')}
          ${!recentLeads.length && !recentComments.length ? `<div style="color:var(--vp-muted);font-size:0.84rem;padding:0.5rem 0;">${escapeHtml(_('dash_no_community'))}</div>` : ''}
        </div>
      </section>` : ''}

      <!-- 7. Security & 2FA Shield (Interactive Multi-Segment Donut) -->
      <section class="vp-card vp-dash-widget" data-dash-widget="security_shield" draggable="true">
        <div class="widget-head">
          <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span>${ICONS.shield}<span>${escapeHtml(_('dash_widget_security'))}</span></span>
          <div style="display:flex;align-items:center;gap:0.4rem;">
            <span class="badge ${hasTotp ? 'badge-ok' : 'badge-warn'}">${escapeHtml(hasTotp ? _('dash_2fa_enabled') : _('dash_2fa_off'))}</span>
            ${widgetControls('security_shield')}
          </div>
        </div>
        <div class="vp-donut-wrap" id="vp-security-ring" data-segments="${escapeHtml(JSON.stringify(secSegments))}">
          <div class="vp-donut-box">
            <svg class="vp-donut-svg" viewBox="0 0 112 112" role="img" aria-label="Security score ${securityScore}%">
              <circle class="vp-donut-track" cx="56" cy="56" r="${donutR}"/>
              ${donutSvgSegs.map((s) => `<circle class="vp-donut-seg" data-seg-idx="${s.idx}" cx="56" cy="56" r="${donutR}" stroke="${s.color}" stroke-dasharray="${s.drawLen} ${donutCirc}" stroke-dashoffset="${s.dashOffset}" tabindex="0" role="button" aria-label="${escapeHtml(`${s.label}: ${s.status}`)}"/>`).join('')}
            </svg>
            <div class="vp-donut-center" id="vp-donut-center" data-default-val="${securityScore}%" data-default-sub="${escapeHtml(_('dash_score_lbl'))}">
              <strong id="vp-donut-val">${securityScore}%</strong>
              <span id="vp-donut-sub">${escapeHtml(_('dash_score_lbl'))}</span>
            </div>
          </div>
          <div class="vp-donut-legend">
            ${donutSvgSegs.map((s) => `<div class="vp-donut-legend-row" data-seg-idx="${s.idx}" tabindex="0"><span class="vp-donut-legend-left"><span class="vp-donut-dot" style="background:${s.color};"></span><span class="vp-donut-legend-name">${escapeHtml(s.label)}</span></span><span class="vp-donut-legend-val">${s.active ? `${s.pct}%` : `+${s.pct}%`}</span></div>`).join('')}
          </div>
          <div class="vp-donut-popover" id="vp-donut-popover" role="status" aria-live="polite">
            <div class="vp-donut-popover-title" id="vp-donut-pop-title"></div>
            <div class="vp-donut-popover-meta" id="vp-donut-pop-meta"></div>
            <div class="vp-donut-popover-desc" id="vp-donut-pop-desc"></div>
          </div>
        </div>
        <div class="vp-grid-2-sm" style="margin-bottom:0.85rem;font-size:0.84rem;">
          <div style="padding:0.72rem;background:var(--vp-surface-2);border-radius:9px;border:1px solid var(--vp-border);">
            <div style="font-size:0.76rem;color:var(--vp-muted);">${escapeHtml(_('login_path'))}</div>
            <div style="font-weight:600;word-break:break-all;"><code>${escapeHtml(loginPath)}</code></div>
          </div>
          <div style="padding:0.72rem;background:var(--vp-surface-2);border-radius:9px;border:1px solid var(--vp-border);">
            <div style="font-size:0.76rem;color:var(--vp-muted);">${escapeHtml(_('dash_active_sessions'))}</div>
            <div style="font-weight:600;font-variant-numeric:tabular-nums;">${escapeHtml(_('dash_active_passkeys_fmt', { sessions: stats.activeSessions || 1, passkeys: passkeysCnt }))}</div>
          </div>
        </div>
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
          <a href="/admin/profile" class="btn btn-sm">${escapeHtml(_('nav_profile_keys'))}</a>
          ${isAdmin ? `<a href="/admin/settings?tab=security" class="btn btn-sm">${escapeHtml(_('security_settings'))}</a>` : ''}
        </div>
      </section>

      <!-- 5. Upcoming Schedule -->
      <section class="vp-card vp-dash-widget" data-dash-widget="upcoming_schedule" draggable="true">
        <div class="widget-head">
          <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span><span>${escapeHtml(_('dash_widget_schedule'))}</span></span>
          <div style="display:flex;align-items:center;gap:0.5rem;">
            <a href="/admin/calendar" style="font-size:0.78rem;">${escapeHtml(_('nav_calendar'))}</a>
            ${widgetControls('upcoming_schedule')}
          </div>
        </div>
        <div class="vp-dash-feed">
          ${scheduledPosts.length
            ? scheduledPosts.map((sp) => {
                const editUrl = sp.post_type === 'page' ? `/admin/pages/edit/${sp.id}` : `/admin/posts/edit/${sp.id}`;
                return `<div class="vp-dash-feed-item"><a href="${editUrl}" style="font-weight:600;">${escapeHtml(sp.title || _('untitled'))}</a><span class="badge badge-warn">${escapeHtml(String(sp.published_at || '').slice(0, 16))}</span></div>`;
              }).join('')
            : `<div style="color:var(--vp-muted);font-size:0.84rem;padding:0.5rem 0;">${escapeHtml(_('dash_no_scheduled'))}</div>`}
        </div>
      </section>

      <!-- 8. Quick Shortcuts -->
      <section class="vp-card vp-dash-widget" data-dash-widget="quick_shortcuts" draggable="true">
        <div class="widget-head">
          <span class="vp-dash-title-wrap"><span class="vp-dash-drag-cue" aria-hidden="true">${ICONS.grip}</span><span>${escapeHtml(_('dash_widget_shortcuts'))}</span></span>
          ${widgetControls('quick_shortcuts')}
        </div>
        <div class="vp-shortcut-grid">
          <a href="/admin/posts/new" class="vp-shortcut-tile">${ICONS.posts}<span>${escapeHtml(_('nav_add_post'))}</span></a>
          <a href="/admin/pages/new" class="vp-shortcut-tile">${ICONS.pages}<span>${escapeHtml(_('nav_add_page'))}</span></a>
          <a href="/admin/media" class="vp-shortcut-tile">${ICONS.media}<span>${escapeHtml(_('nav_media_library'))}</span></a>
          <a href="/admin/calendar" class="vp-shortcut-tile">${ICONS.calendar}<span>${escapeHtml(_('nav_calendar'))}</span></a>
          ${isAdmin ? `<a href="/admin/connectors?tab=llms" class="vp-shortcut-tile">${ICONS.plug}<span>${escapeHtml(_('nav_llms_keys'))}</span></a>` : ''}
          ${isAdmin ? `<a href="/admin/connectors?tab=plugospeed" class="vp-shortcut-tile">${ICONS.zap}<span>PlugoSPEED</span></a>` : ''}
          ${isAdmin ? `<a href="/admin/settings" class="vp-shortcut-tile">${ICONS.settings}<span>${escapeHtml(_('nav_settings_seo'))}</span></a>` : `<a href="/admin/profile" class="vp-shortcut-tile">${ICONS.bylines}<span>${escapeHtml(_('nav_profile_keys'))}</span></a>`}
        </div>
      </section>
    </div>
  </div>
</div>`;
}

export function renderContentListView({
  postType,
  rows,
  counts = {},
  statusFilter,
  categories = [],
  tags = [],
  authors = [],
  allPages = [],
  isEditorOrAdmin = false,
  canScanStatic = false,
  search,
  catFilter,
  dateFilter,
  seoFilter = '',
  pagination = { page: 1, perPage: 20, totalItems: rows.length, totalPages: 1 },
  siteConfig = {},
  hasStaticBlog = false,
}) {
  const lang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(lang, key, vars);
  const isPost = postType === 'post';
  const base = isPost ? '/admin/posts' : '/admin/pages';
  const isTrash = statusFilter === 'trash';
  const colSpan = isPost ? 8 : 7;
  const tableId = `content-${postType}`;
  const contentCols = [
    { key: 'title', label: _('title_label') },
    { key: 'author', label: _('author') },
    ...(isPost
      ? [
          { key: 'categories', label: _('nav_categories') },
          { key: 'tags', label: _('nav_tags') },
        ]
      : [{ key: 'template', label: _('page_template') }]),
    { key: 'date', label: _('date') },
    { key: 'id', label: 'ID' },
    { key: 'seo', label: _('seo_details') },
  ];

  const buildPageUrl = (nextPage) => {
    const p = new URLSearchParams();
    if (statusFilter) p.set('status', statusFilter);
    if (search) p.set('q', search);
    if (catFilter) p.set('cat', catFilter);
    if (dateFilter) p.set('month', dateFilter);
    if (seoFilter) p.set('seo', seoFilter);
    if (pagination.perPage && pagination.perPage !== 20) p.set('per_page', String(pagination.perPage));
    if (nextPage > 1) p.set('page', String(nextPage));
    const qs = p.toString();
    return qs ? `${base}?${qs}` : base;
  };
  const currentUrl = buildPageUrl(pagination.page);

  return `
<div class="vp-toolbar">
  <div class="vp-subtabs" style="margin:0;border:none;">
    <a href="${base}" class="${!statusFilter ? 'active' : ''}">${escapeHtml(_('all'))} <span style="opacity:0.65;">(${counts.all ?? rows.length})</span></a>
    <a href="${base}?status=mine" class="${statusFilter === 'mine' ? 'active' : ''}">${escapeHtml(_('mine'))} <span style="opacity:0.65;">(${counts.mine ?? 0})</span></a>
    <a href="${base}?status=published" class="${statusFilter === 'published' ? 'active' : ''}">${escapeHtml(_('published'))} <span style="opacity:0.65;">(${counts.published ?? 0})</span></a>
    <a href="${base}?status=scheduled" class="${statusFilter === 'scheduled' ? 'active' : ''}">${escapeHtml(_('scheduled'))} <span style="opacity:0.65;">(${counts.scheduled ?? 0})</span></a>
    <a href="${base}?status=draft" class="${statusFilter === 'draft' ? 'active' : ''}">${escapeHtml(_('drafts'))} <span style="opacity:0.65;">(${counts.draft ?? 0})</span></a>
    ${isPost ? `<a href="${base}?status=pillar" class="${statusFilter === 'pillar' ? 'active' : ''}">Pillar <span style="opacity:0.65;">(${counts.pillar ?? 0})</span></a>` : ''}
    <a href="${base}?status=trash" class="${isTrash ? 'active' : ''}">${escapeHtml(_('trash'))} <span style="opacity:0.65;">(${counts.trash ?? 0})</span></a>
  </div>
  <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
    ${
      !isPost && canScanStatic
        ? `<form method="POST" action="/api/admin/pages/scan-static" style="margin:0;">
      <button type="submit" class="btn">${ICONS.refresh} ${escapeHtml(_('scan_static_pages'))}</button>
    </form>`
        : ''
    }
    <a href="${base}/new" class="btn btn-primary">${ICONS.plus} ${escapeHtml(isPost ? _('nav_add_post') : _('nav_add_page'))}</a>
  </div>
</div>

<form method="GET" action="${base}" class="vp-toolbar vp-card" style="padding:0.7rem;">
  ${statusFilter ? `<input type="hidden" name="status" value="${escapeHtml(statusFilter)}">` : ''}
  <div style="display:flex;flex-wrap:wrap;gap:0.5rem;flex:1;align-items:center;">
    <input type="search" name="q" value="${escapeHtml(search || '')}" placeholder="${escapeHtml(_('search_placeholder'))}" style="max-width:230px;">
    ${
      isPost
        ? `<select name="cat" style="max-width:175px;">
        <option value="">${escapeHtml(_('all_categories'))}</option>
        ${categories.map((c) => `<option value="${c.id}" ${String(catFilter) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
      </select>`
        : ''
    }
    <select name="seo" style="max-width:185px;">
      <option value="">${escapeHtml(_('all_seo_scores'))}</option>
      <option value="good" ${seoFilter === 'good' ? 'selected' : ''}>${escapeHtml(_('seo_score_good'))}</option>
      <option value="warn" ${seoFilter === 'warn' ? 'selected' : ''}>${escapeHtml(_('seo_score_warn'))}</option>
      <option value="bad" ${seoFilter === 'bad' ? 'selected' : ''}>${escapeHtml(_('seo_score_bad'))}</option>
      <option value="noindex" ${seoFilter === 'noindex' ? 'selected' : ''}>${escapeHtml(_('seo_noindex_only'))}</option>
      <option value="no_keyword" ${seoFilter === 'no_keyword' ? 'selected' : ''}>${escapeHtml(_('seo_no_keyword'))}</option>
    </select>
    <input type="text" name="month" value="${escapeHtml(dateFilter || '')}" placeholder="YYYY-MM" style="max-width:110px;">
    <select name="per_page" style="max-width:85px;">
      <option value="20" ${pagination.perPage === 20 ? 'selected' : ''}>20 / p</option>
      <option value="50" ${pagination.perPage === 50 ? 'selected' : ''}>50 / p</option>
    </select>
    <button type="submit" class="btn">${escapeHtml(_('filter'))}</button>
  </div>
</form>

<form method="POST" action="/api/admin/content/bulk" data-lbl-confirm-delete="${escapeHtml(_('confirm_bulk_delete'))}" data-lbl-select-rows="${escapeHtml(_('bulk_select_rows_err'))}">
  <input type="hidden" name="redirect_to" value="${escapeHtml(currentUrl)}">
  <div class="vp-toolbar">
    <div style="display:flex;gap:0.5rem;align-items:center;">
      <select name="bulk_action" id="bulk-action-select" style="width:auto;">
        <option value="">${escapeHtml(_('bulk_actions'))}</option>
        <option value="bulk_edit">${escapeHtml(_('bulk_edit'))}</option>
        ${
          isTrash
            ? `<option value="restore">${escapeHtml(_('restore'))}</option>
               <option value="delete">${escapeHtml(_('delete_permanently'))}</option>`
            : `<option value="published">${escapeHtml(_('publish'))}</option>
               <option value="draft">${escapeHtml(_('move_to_draft'))}</option>
               <option value="trash">${escapeHtml(_('trash'))}</option>
               <option value="delete">${escapeHtml(_('delete_permanently'))}</option>`
        }
      </select>
      <button type="submit" class="btn">${escapeHtml(_('apply'))}</button>
    </div>
    <div style="display:flex;align-items:center;gap:0.65rem;">
      <div style="font-size:12.5px;color:var(--vp-muted);">${escapeHtml(_('items_count', { n: pagination.totalItems }))}</div>
      ${renderColumnPicker(tableId, contentCols, _('columns_btn'))}
    </div>
  </div>

  <!-- Collapsible Bulk Edit Panel -->
  <div class="bulk-edit-panel" id="bulk-edit-panel">
    <div style="font-weight:700;font-size:12.5px;text-transform:uppercase;letter-spacing:0.04em;color:var(--vp-accent);">${escapeHtml(_('bulk_edit'))}</div>
    <div class="qe-grid">
      <div>
        <div class="form-row">
          <label>${escapeHtml(_('status'))}</label>
          <select name="bulk_status">
            <option value="">${escapeHtml(_('no_change'))}</option>
            <option value="published">${escapeHtml(_('published'))}</option>
            <option value="draft">${escapeHtml(_('draft'))}</option>
            <option value="scheduled">${escapeHtml(_('scheduled'))}</option>
            <option value="trash">${escapeHtml(_('trash'))}</option>
          </select>
        </div>
        ${
          isEditorOrAdmin && authors.length
            ? `<div class="form-row">
          <label>${escapeHtml(_('author'))}</label>
          <select name="bulk_author_id">
            <option value="">${escapeHtml(_('no_change'))}</option>
            ${authors.map((a) => `<option value="${a.id}">${escapeHtml(a.display_name || a.username)}</option>`).join('')}
          </select>
        </div>`
            : ''
        }
      </div>
      <div>
        <div class="form-row">
          <label>${escapeHtml(_('robots_meta'))}</label>
          <select name="bulk_robots_index">
            <option value="">${escapeHtml(_('no_change'))}</option>
            <option value="1">Index</option>
            <option value="0">${escapeHtml(_('no_index_badge'))}</option>
          </select>
        </div>
        ${
          !isPost
            ? `<div class="form-row">
          <label>${escapeHtml(_('page_parent'))}</label>
          <select name="bulk_parent_id">
            <option value="">${escapeHtml(_('no_change'))}</option>
            <option value="0">${escapeHtml(_('none'))}</option>
            ${allPages.map((pg) => `<option value="${pg.id}">${escapeHtml(pg.title || `#${pg.id}`)}</option>`).join('')}
          </select>
        </div>
        <div class="form-row">
          <label>${escapeHtml(_('page_template'))}</label>
          <select name="bulk_template">
            <option value="">${escapeHtml(_('no_change'))}</option>
            <option value="default">${escapeHtml(_('template_default'))}</option>
            <option value="full-width">${escapeHtml(_('template_full_width'))}</option>
            <option value="landing">${escapeHtml(_('template_landing'))}</option>
          </select>
        </div>`
            : ''
        }
      </div>
      ${
        isPost && categories.length
          ? `<div>
        <div class="form-row">
          <label>${escapeHtml(_('nav_categories'))}</label>
          <div class="qe-check-box">
            ${categories.map((c) => `<label><input type="checkbox" name="bulk_term_ids" value="${c.id}" style="width:auto;"> ${escapeHtml(c.name)}</label>`).join('')}
          </div>
        </div>
      </div>`
          : ''
      }
    </div>
    <div style="display:flex;gap:0.5rem;margin-top:0.5rem;">
      <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(_('update_btn'))}</button>
      <button type="button" class="btn btn-sm" id="bulk-edit-cancel">${escapeHtml(_('cancel_btn'))}</button>
    </div>
  </div>

  <div class="vp-table-scroll">
    <table class="vp-table" data-table-id="${escapeHtml(tableId)}">
      <thead>
        <tr>
          <th style="width:32px;"><input type="checkbox" id="select-all-rows"></th>
          <th class="vp-sortable-th" data-col-key="title" data-sort-key="title">${escapeHtml(_('title_label'))}</th>
          <th class="vp-sortable-th" data-col-key="author" data-sort-key="author">${escapeHtml(_('author'))}</th>
          ${
            isPost
              ? `<th data-col-key="categories">${escapeHtml(_('nav_categories'))}</th><th data-col-key="tags">${escapeHtml(_('nav_tags'))}</th>`
              : `<th class="vp-sortable-th" data-col-key="template" data-sort-key="template">${escapeHtml(_('page_template'))}</th>`
          }
          <th class="vp-sortable-th" data-col-key="date" data-sort-key="date">${escapeHtml(_('date'))}</th>
          <th class="vp-sortable-th" data-col-key="id" data-sort-key="id">ID</th>
          <th class="vp-sortable-th" data-col-key="seo" data-sort-key="seo">${escapeHtml(_('seo_details'))}</th>
        </tr>
      </thead>
      <tbody>
        ${
          rows.length
            ? rows
                .map((r) => {
                  const seo = r.seo || { score: 0, grade: 'na', internalLinks: 0, externalLinks: 0 };
                  const scoreCls =
                    seo.grade === 'good'
                      ? 'badge-ok'
                      : seo.grade === 'warn'
                        ? 'badge-warn'
                        : seo.grade === 'bad'
                          ? 'badge-bad'
                          : '';
                  const scoreLabel = seo.grade === 'na' ? 'N/A' : `${seo.score} / 100`;
                  const indent = !isPost && r.depth > 0 ? `${'— '.repeat(r.depth)}` : '';
                  const schemaName =
                    r.schema_type && r.schema_type !== 'Article'
                      ? r.schema_type
                      : isPost
                        ? 'Article (BlogPosting)'
                        : 'WebPage';
                  const staticRel = !isPost ? parseStaticPageTemplate(r.template) : null;
                  const staticPublicUrl = staticRel ? relPathToPublicUrl(staticRel) : '';
                  const entryUrlInfo = resolveEntryPublicUrl(siteConfig, {
                    postType: isPost ? 'post' : 'page',
                    lang: r.lang || siteConfig.default_lang || 'en',
                    slug: r.slug || '',
                    categorySlug: r.primary_category_slug || '',
                    staticPublicUrl,
                  });
                  const viewUrl = entryUrlInfo.href;
                  const displayPathLabel = entryUrlInfo.displayPath || `/${r.lang || 'en'}/${r.slug || ''}`;
                  const qeData = escapeHtml(
                    JSON.stringify({
                      id: r.id,
                      lang: r.lang || 'en',
                      title: r.title || '',
                      slug: r.slug || '',
                      status: r.status || 'draft',
                      is_pillar: r.is_pillar ? 1 : 0,
                      author_id: r.author_id || '',
                      parent_id: r.parent_id || '',
                      menu_order: Number(r.menu_order || 0),
                      template: r.template || 'default',
                      published_at: r.published_at || '',
                      created_at: r.created_at || '',
                      termIds: r.termIds || [],
                      seo_title: r.seo_title || '',
                      seo_description: r.seo_description || '',
                      focus_keyword: r.focus_keyword || '',
                      canonical_url: r.canonical_url || '',
                      robots_index: r.robots_index === 0 ? 0 : 1,
                      robots_follow: r.robots_follow === 0 ? 0 : 1,
                      robots_noimageindex: r.robots_noimageindex === 1 ? 1 : 0,
                    })
                  );

                  const fallbackLang = siteConfig.default_lang || siteConfig.primary_author_lang || 'en';
                  const previewInfo = resolveEntryPreviewTarget(siteConfig, {
                    contentId: r.id,
                    postType: isPost ? 'post' : 'page',
                    status: r.status || 'draft',
                    lang: r.lang || fallbackLang,
                    slug: r.slug || '',
                    categorySlug: r.primary_category_slug || '',
                    staticPublicUrl,
                    hasStaticBlog,
                  });
                  const previewUrl = previewInfo.href || (previewInfo.usesNativeTheme ? `/preview/${r.id}?lang=${encodeURIComponent(r.lang || fallbackLang)}` : '');
                  const rowActions = isTrash
                    ? `<div class="row-actions">
                         <button type="button" class="row-act-btn" data-row-action="restore" data-id="${r.id}" data-redirect="${escapeHtml(currentUrl)}">${escapeHtml(_('restore'))}</button>
                         <span class="row-act-sep">|</span>
                         <button type="button" class="row-act-btn danger" data-row-action="delete" data-id="${r.id}" data-redirect="${escapeHtml(currentUrl)}">${escapeHtml(_('delete_permanently'))}</button>
                       </div>`
                    : `<div class="row-actions">
                         <a class="row-act-link" href="${base}/edit/${r.id}">${escapeHtml(_('edit'))}</a>
                         <span class="row-act-sep">|</span>
                         <button type="button" class="row-act-btn qe-open-btn">${escapeHtml(_('quick_edit'))}</button>
                         <span class="row-act-sep">|</span>
                         <button type="button" class="row-act-btn" data-row-action="duplicate" data-id="${r.id}" data-redirect="${escapeHtml(currentUrl)}">${escapeHtml(_('duplicate'))}</button>
                         <span class="row-act-sep">|</span>
                         <button type="button" class="row-act-btn danger" data-row-action="trash" data-id="${r.id}" data-redirect="${escapeHtml(currentUrl)}">${escapeHtml(_('trash'))}</button>
                         ${
                           viewUrl && r.status === 'published'
                             ? `<span class="row-act-sep">|</span><a class="row-act-link" href="${escapeHtml(viewUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(_('view'))} ↗</a>`
                             : previewUrl
                               ? `<span class="row-act-sep">|</span><a class="row-act-link" href="${escapeHtml(previewUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(_('preview_label'))} ↗</a>`
                               : ''
                         }
                       </div>`;

                  const statusTag =
                    r.status === 'draft'
                      ? ` <span class="badge badge-warn">${escapeHtml(_('draft'))}</span>`
                      : r.status === 'scheduled'
                        ? ` <span class="badge">${escapeHtml(_('scheduled'))}</span>`
                        : r.status === 'trash'
                          ? ` <span class="badge badge-bad">${escapeHtml(_('trash'))}</span>`
                          : '';

                  return `<tr data-qe="${qeData}">
              <td><input type="checkbox" name="ids" value="${r.id}" class="row-check"></td>
              <td data-col-key="title">
                <div>
                  <strong><a href="${base}/edit/${r.id}">${indent}${escapeHtml(r.title || _('untitled'))}</a></strong>${statusTag}
                  ${staticRel ? ` <span class="badge badge-ok" title="${escapeHtml(staticRel)}">${escapeHtml(_('static_html_badge'))}</span>` : ''}
                  ${r.is_pillar ? ` <span class="badge badge-ok">${escapeHtml(_('seo_badge_pillar'))}</span>` : ''}
                </div>
                <div style="font-size:11.5px;color:var(--vp-muted);">${escapeHtml(displayPathLabel)}</div>
                ${rowActions}
              </td>
              <td data-col-key="author">${escapeHtml(r.author_name || 'Admin')}</td>
              ${
                isPost
                  ? `<td data-col-key="categories">${escapeHtml(r.categories || '—')}</td><td data-col-key="tags">${escapeHtml(r.tags || '—')}</td>`
                  : `<td data-col-key="template">${
                      staticRel
                        ? `<span class="badge badge-ok" title="${escapeHtml(staticRel)}">${escapeHtml(_('static_html_badge'))}</span><div style="font-size:11px;color:var(--vp-muted);margin-top:0.2rem;font-family:monospace;">${escapeHtml(staticRel)}</div>`
                        : `<span class="badge">${escapeHtml(r.template || 'default')}</span>`
                    }${r.menu_order ? ` <span style="font-size:11px;color:var(--vp-muted);">#${Number(r.menu_order)}</span>` : ''}</td>`
              }
              <td data-col-key="date" data-sort-val="${escapeHtml((r.published_at || r.created_at || '').slice(0, 19))}" style="white-space:nowrap;">
                <div style="font-weight:600;font-size:12px;">${escapeHtml(r.status)}</div>
                <div style="font-size:11.5px;color:var(--vp-muted);">${escapeHtml((r.published_at || r.created_at || '').slice(0, 16))}</div>
              </td>
              <td data-col-key="id" style="color:var(--vp-muted);">${r.id}</td>
              <td data-col-key="seo" data-sort-val="${seo.grade === 'na' ? -1 : Number(seo.score || 0)}" class="seo-cell">
                <div><span class="badge seo-score-pill ${scoreCls}">${escapeHtml(scoreLabel)}</span>${r.robots_index === 0 ? ` <span class="badge badge-bad">${escapeHtml(_('no_index_badge'))}</span>` : ''}</div>
                ${r.focus_keyword ? `<div class="seo-meta-line"><strong>${escapeHtml(_('keyword_label'))}:</strong> ${escapeHtml(r.focus_keyword)}</div>` : ''}
                <div class="seo-meta-line"><strong>${escapeHtml(_('schema_label'))}:</strong> ${escapeHtml(schemaName)}</div>
                <div class="seo-meta-line"><strong>${escapeHtml(_('links_label'))}:</strong> ${seo.internalLinks} int · ${seo.externalLinks} ext</div>
              </td>
            </tr>`;
                })
                .join('')
            : `<tr><td colspan="${colSpan}" style="text-align:center;color:var(--vp-muted);padding:2rem;">${escapeHtml(_('no_items'))}</td></tr>`
        }

        <!-- Reusable Inline Quick Edit Row (relocated dynamically via DOM — zero nested <form>) -->
        <tr id="qe-row" class="qe-panel-row" style="display:none;">
          <td colspan="${colSpan}">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:12.5px;text-transform:uppercase;letter-spacing:0.04em;color:var(--vp-accent);">${escapeHtml(_('quick_edit'))}</strong>
              <span id="qe-status-msg" style="font-size:12px;color:var(--vp-muted);"></span>
            </div>
            <input type="hidden" id="qe-id">
            <input type="hidden" id="qe-lang">
            <div class="qe-grid">
              <div>
                <div class="form-row"><label>${escapeHtml(_('title_label'))}</label><input type="text" id="qe-title"></div>
                <div class="form-row"><label>${escapeHtml(_('slug'))}</label><input type="text" id="qe-slug"></div>
                <div class="form-row"><label>${escapeHtml(_('publish_date'))}</label><input type="datetime-local" id="qe-date" style="width:100%;padding:0.44rem 0.65rem;border:1px solid var(--vp-border);border-radius:7px;background:var(--vp-surface);color:var(--vp-text);font-family:inherit;font-size:13px;"></div>
                <div class="vp-grid-2-sm gap-sm">
                  <div class="form-row">
                    <label>${escapeHtml(_('status'))}</label>
                    <select id="qe-status">
                      <option value="published">${escapeHtml(_('published'))}</option>
                      <option value="draft">${escapeHtml(_('draft'))}</option>
                      <option value="scheduled">${escapeHtml(_('scheduled'))}</option>
                      <option value="trash">${escapeHtml(_('trash'))}</option>
                    </select>
                  </div>
                  ${
                    isEditorOrAdmin && authors.length
                      ? `<div class="form-row">
                    <label>${escapeHtml(_('author'))}</label>
                    <select id="qe-author">
                      <option value="">${escapeHtml(_('no_change'))}</option>
                      ${authors.map((a) => `<option value="${a.id}">${escapeHtml(a.display_name || a.username)}</option>`).join('')}
                    </select>
                  </div>`
                      : ''
                  }
                </div>
                ${isPost ? `<label style="display:flex;align-items:center;gap:0.4rem;font-size:12.5px;"><input type="checkbox" id="qe-pillar" style="width:auto;"> ${escapeHtml(_('ed_pillar'))}</label>` : ''}
              </div>

              <div>
                ${
                  isPost
                    ? `<div class="form-row">
                  <label>${escapeHtml(_('nav_categories'))}</label>
                  <div class="qe-check-box">
                    ${categories.length ? categories.map((c) => `<label><input type="checkbox" class="qe-term-cb" value="${c.id}" style="width:auto;"> ${escapeHtml(c.name)}</label>`).join('') : `<span style="font-size:12px;color:var(--vp-muted);">${escapeHtml(_('none'))}</span>`}
                  </div>
                </div>
                <div class="form-row">
                  <label>${escapeHtml(_('nav_tags'))}</label>
                  <div class="qe-check-box" style="max-height:95px;">
                    ${tags.length ? tags.map((tg) => `<label><input type="checkbox" class="qe-term-cb" value="${tg.id}" style="width:auto;"> ${escapeHtml(tg.name)}</label>`).join('') : `<span style="font-size:12px;color:var(--vp-muted);">${escapeHtml(_('none'))}</span>`}
                  </div>
                </div>`
                    : `<div class="form-row">
                  <label>${escapeHtml(_('page_parent'))}</label>
                  <select id="qe-parent">
                    <option value="">${escapeHtml(_('none'))}</option>
                    ${allPages.map((pg) => `<option value="${pg.id}">${escapeHtml(pg.title || `#${pg.id}`)}</option>`).join('')}
                  </select>
                </div>
                <div class="vp-grid-2-sm gap-sm">
                  <div class="form-row">
                    <label>${escapeHtml(_('page_template'))}</label>
                    <select id="qe-template">
                      <option value="default">${escapeHtml(_('template_default'))}</option>
                      <option value="full-width">${escapeHtml(_('template_full_width'))}</option>
                      <option value="landing">${escapeHtml(_('template_landing'))}</option>
                    </select>
                  </div>
                  <div class="form-row">
                    <label>${escapeHtml(_('page_order'))}</label>
                    <input type="number" id="qe-order" min="-9999" max="9999" value="0">
                  </div>
                </div>`
                }
              </div>

              <div>
                <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('seo_settings'))}</div>
                <div class="form-row"><label>${escapeHtml(_('ed_focus_keyword'))}</label><input type="text" id="qe-focus-kw"></div>
                <div class="form-row"><label>${escapeHtml(_('meta_title'))}</label><input type="text" id="qe-seo-title"></div>
                <div class="form-row"><label>${escapeHtml(_('meta_description'))}</label><textarea id="qe-seo-desc" rows="2"></textarea></div>
                <div class="form-row"><label>${escapeHtml(_('canonical_url'))}</label><input type="text" id="qe-canonical" placeholder="/en/... or https://..."></div>
                <div style="display:flex;flex-wrap:wrap;gap:0.85rem;font-size:12.5px;">
                  <label style="display:flex;align-items:center;gap:0.35rem;"><input type="checkbox" id="qe-robots-noindex" style="width:auto;"> ${escapeHtml(_('no_index_badge'))}</label>
                  <label style="display:flex;align-items:center;gap:0.35rem;"><input type="checkbox" id="qe-robots-nofollow" style="width:auto;"> No Follow</label>
                  <label style="display:flex;align-items:center;gap:0.35rem;"><input type="checkbox" id="qe-robots-noimage" style="width:auto;"> No Image Index</label>
                </div>
              </div>
            </div>
            <div style="display:flex;gap:0.5rem;margin-top:0.85rem;">
              <button type="button" class="btn btn-primary btn-sm" id="qe-save-btn">${escapeHtml(_('update_btn'))}</button>
              <button type="button" class="btn btn-sm" id="qe-cancel-btn">${escapeHtml(_('cancel_btn'))}</button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</form>

<div class="vp-pager">
  <div>${escapeHtml(_('items_count', { n: pagination.totalItems }))} · ${escapeHtml(_('page_of', { page: pagination.page, total: pagination.totalPages }))}</div>
  <div style="display:flex;gap:0.4rem;">
    ${pagination.page > 1 ? `<a href="${escapeHtml(buildPageUrl(pagination.page - 1))}" class="btn btn-sm">${isRtlLang(lang) ? '→' : '←'} ${escapeHtml(_('prev_page'))}</a>` : ''}
    ${pagination.page < pagination.totalPages ? `<a href="${escapeHtml(buildPageUrl(pagination.page + 1))}" class="btn btn-sm">${escapeHtml(_('next_page'))} ${isRtlLang(lang) ? '←' : '→'}</a>` : ''}
  </div>
</div>`;
}

export function renderTermsView({ taxonomy, rows, parentCandidates, siteConfig = {} }) {
  const lang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(lang, key, vars);
  const isCat = taxonomy === 'category';
  const label = isCat ? _('nav_categories') : _('nav_tags');
  const activeLangs = getActiveContentLangs(siteConfig);
  const primaryLang = activeLangs[0];
  const otherLangs = activeLangs.slice(1);
  const isMulti = activeLangs.length > 1;
  const tableId = `terms-${taxonomy}`;
  const termCols = [
    { key: 'name', label: _('name') },
    { key: 'description', label: _('description') },
    { key: 'slug', label: _('slug') },
    ...(isCat ? [{ key: 'parent', label: _('parent_term') }] : []),
    { key: 'count', label: _('count') },
  ];
  return `
<div class="split-2">
  <div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('add_term', { tax: label }))}</h3>
    <form method="POST" action="/api/admin/terms/create">
      <input type="hidden" name="taxonomy" value="${taxonomy}">
      <div class="form-row"><label>${escapeHtml(isMulti ? `${_('ed_primary_name')} (${ADMIN_LANG_LABELS[primaryLang] || primaryLang.toUpperCase()})` : _('name'))} *</label><input type="text" name="name_${escapeHtml(primaryLang)}" required></div>
      ${
        isMulti
          ? `<details style="margin-bottom:0.85rem;">
        <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--vp-muted);margin-bottom:0.5rem;">${escapeHtml(_('ed_optional_lang_names'))}</summary>
        ${otherLangs.map((l) => `<div class="form-row"><label>${escapeHtml(_('name'))} (${escapeHtml(ADMIN_LANG_LABELS[l] || l.toUpperCase())})</label><input type="text" name="name_${l}"></div>`).join('')}
      </details>`
          : ''
      }
      <div class="form-row"><label>${escapeHtml(_('slug'))}${isMulti ? ` (${escapeHtml(primaryLang.toUpperCase())})` : ''}</label><input type="text" name="slug_${escapeHtml(primaryLang)}"></div>
      ${isMulti && primaryLang !== 'en' && activeLangs.includes('en') ? `<div class="form-row"><label>${escapeHtml(_('slug'))} (EN)</label><input type="text" name="slug_en"></div>` : ''}
      ${
        isCat
          ? `<div class="form-row">
        <label>${escapeHtml(_('parent_term'))}</label>
        <select name="parent_id">
          <option value="">${escapeHtml(_('none'))}</option>
          ${parentCandidates.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>`
          : ''
      }
      <div class="form-row"><label>${escapeHtml(_('description'))}</label><textarea name="description_${escapeHtml(primaryLang)}" rows="3"></textarea></div>
      <button type="submit" class="btn btn-primary">${escapeHtml(_('add_term', { tax: label }))}</button>
    </form>
  </div>
  <div>
    <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem;">
      ${renderColumnPicker(tableId, termCols, _('columns_btn'))}
    </div>
    <div class="vp-table-scroll">
      <table class="vp-table" data-table-id="${escapeHtml(tableId)}">
        <thead><tr><th class="vp-sortable-th" data-col-key="name" data-sort-key="name">${escapeHtml(_('name'))}</th><th data-col-key="description">${escapeHtml(_('description'))}</th><th class="vp-sortable-th" data-col-key="slug" data-sort-key="slug">${escapeHtml(_('slug'))}</th>${isCat ? `<th class="vp-sortable-th" data-col-key="parent" data-sort-key="parent">${escapeHtml(_('parent_term'))}</th>` : ''}<th class="vp-sortable-th" data-col-key="count" data-sort-key="count">${escapeHtml(_('count'))}</th><th>${escapeHtml(_('actions'))}</th></tr></thead>
        <tbody>
          ${rows
            .map(
              (r) => {
                const trMap = r.translations || {};
                const curPrimary = trMap[primaryLang] || {};
                const curEn = trMap.en || {};
                return `<tr>
            <td data-col-key="name"><strong>${escapeHtml(r.name)}</strong></td>
            <td data-col-key="description">${escapeHtml(r.description || '')}</td>
            <td data-col-key="slug"><code>${escapeHtml(r.slug)}</code></td>
            ${isCat ? `<td data-col-key="parent">${escapeHtml(r.parent_name || _('none'))}</td>` : ''}
            <td data-col-key="count"><span class="badge">${r.post_count}</span></td>
            <td>
              <div style="display:flex;gap:0.35rem;flex-wrap:wrap;align-items:flex-start;">
                <details style="display:inline-block;">
                  <summary class="btn btn-sm" style="list-style:none;cursor:pointer;">${escapeHtml(_('edit'))}</summary>
                  <form method="POST" action="/api/admin/terms/update" class="vp-card" style="margin-top:0.5rem;min-width:260px;padding:0.75rem;">
                    <input type="hidden" name="id" value="${r.id}">
                    <input type="hidden" name="taxonomy" value="${taxonomy}">
                    <div class="form-row"><label>${escapeHtml(isMulti ? `${_('ed_primary_name')} (${primaryLang.toUpperCase()})` : _('name'))} *</label><input type="text" name="name_${escapeHtml(primaryLang)}" value="${escapeHtml(curPrimary.name || r.name || '')}" required></div>
                    <div class="form-row"><label>${escapeHtml(_('slug'))}${isMulti ? ` (${escapeHtml(primaryLang.toUpperCase())})` : ''}</label><input type="text" name="slug_${escapeHtml(primaryLang)}" value="${escapeHtml(curPrimary.slug || r.slug || '')}"></div>
                    ${isMulti && primaryLang !== 'en' && activeLangs.includes('en') ? `<div class="form-row"><label>${escapeHtml(_('slug'))} (EN)</label><input type="text" name="slug_en" value="${escapeHtml(curEn.slug || '')}"></div>` : ''}
                    ${isCat ? `<div class="form-row"><label>${escapeHtml(_('parent_term'))}</label><select name="parent_id"><option value="">${escapeHtml(_('none'))}</option>${parentCandidates.filter((c) => c.id !== r.id).map((c) => `<option value="${c.id}" ${r.parent_id === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}</select></div>` : ''}
                    <div class="form-row"><label>${escapeHtml(_('description'))}</label><textarea name="description_${escapeHtml(primaryLang)}" rows="2">${escapeHtml(curPrimary.description ?? r.description ?? '')}</textarea></div>
                    ${
                      isMulti
                        ? `<details style="margin-bottom:0.6rem;">
                      <summary style="cursor:pointer;font-size:11.5px;color:var(--vp-muted);margin-bottom:0.35rem;">${escapeHtml(_('ed_optional_lang_names'))}</summary>
                      ${otherLangs.map((l) => `<div class="form-row" style="margin-bottom:0.4rem;"><label>${escapeHtml(ADMIN_LANG_LABELS[l] || l.toUpperCase())}</label><input type="text" name="name_${l}" value="${escapeHtml(trMap[l]?.name || '')}"></div>`).join('')}
                    </details>`
                        : ''
                    }
                    <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(_('save_changes'))}</button>
                  </form>
                </details>
                <form method="POST" action="/api/admin/terms/delete" style="margin:0;">
                  <input type="hidden" name="id" value="${r.id}">
                  <input type="hidden" name="taxonomy" value="${taxonomy}">
                  <button type="submit" class="btn btn-sm btn-danger">${escapeHtml(_('delete'))}</button>
                </form>
              </div>
            </td>
          </tr>`;
              }
            )
            .join('')}
        </tbody>
      </table>
    </div>
  </div>
</div>`;
}

export function renderMediaLibraryView({ items, viewMode, typeFilter, dateFilter, search, folderFilter = '', folders = [], siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const filterParams = new URLSearchParams();
  if (typeFilter) filterParams.set('type', typeFilter);
  if (folderFilter) filterParams.set('folder', folderFilter);
  if (dateFilter) filterParams.set('month', dateFilter);
  if (search) filterParams.set('q', search);
  const viewHref = (mode) => {
    const p = new URLSearchParams(filterParams);
    p.set('view', mode);
    return `/admin/media?${p.toString()}`;
  };
  const mediaCols = [
    { key: 'preview', label: _('preview_label') },
    { key: 'file_name', label: _('file_name') },
    { key: 'file_type', label: _('file_type') },
    { key: 'file_size', label: _('file_size') },
    { key: 'uploaded_on', label: _('uploaded_on') },
    { key: 'author', label: _('author') },
    { key: 'uploaded_to', label: _('uploaded_to') },
  ];

  return `
<div class="vp-card">
  <div class="vp-dropzone" id="media-dropzone">
    <div style="font-size:15px;font-weight:700;margin-bottom:0.3rem;">${escapeHtml(_('drop_files_here'))}</div>
    <div style="font-size:12px;color:var(--vp-muted);margin-bottom:0.65rem;">${escapeHtml(_('or_text'))}</div>
    <form id="media-upload-form" enctype="multipart/form-data" style="display:flex;flex-wrap:wrap;gap:0.6rem;justify-content:center;align-items:center;">
      <input type="file" name="file" id="media-file-input" multiple style="max-width:290px;">
      <button type="submit" class="btn btn-primary">${ICONS.media} ${escapeHtml(_('upload_btn'))}</button>
    </form>
    <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.55rem;">${escapeHtml(_('max_upload_hint'))}</div>
    <div id="upload-status" style="font-size:12.5px;margin-top:0.45rem;font-weight:600;"></div>
  </div>
  <form id="media-import-url-form" style="display:flex;flex-wrap:wrap;gap:0.55rem;align-items:center;margin-top:0.85rem;padding-top:0.85rem;border-top:1px solid var(--vp-border);">
    <strong style="font-size:12.5px;">${escapeHtml(_('import_from_url'))}:</strong>
    <input type="url" id="media-import-url-input" placeholder="${escapeHtml(_('import_url_placeholder'))}" required style="flex:1;min-width:240px;">
    <button type="submit" class="btn btn-sm">${ICONS.link} ${escapeHtml(_('import_from_url'))}</button>
    <span id="media-import-url-status" style="font-size:12.5px;"></span>
  </form>
</div>

<form method="GET" action="/admin/media" class="vp-toolbar vp-card" style="padding:0.7rem;">
  <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
    <select name="type" style="width:auto;">
      <option value="">${escapeHtml(_('all_media_items'))}</option>
      <option value="image" ${typeFilter === 'image' ? 'selected' : ''}>${escapeHtml(_('images'))}</option>
      <option value="audio" ${typeFilter === 'audio' ? 'selected' : ''}>${escapeHtml(_('audio_type'))}</option>
      <option value="video" ${typeFilter === 'video' ? 'selected' : ''}>${escapeHtml(_('video_type'))}</option>
      <option value="document" ${typeFilter === 'document' ? 'selected' : ''}>${escapeHtml(_('documents'))}</option>
      <option value="spreadsheet" ${typeFilter === 'spreadsheet' ? 'selected' : ''}>${escapeHtml(_('spreadsheets_type'))}</option>
      <option value="archive" ${typeFilter === 'archive' ? 'selected' : ''}>${escapeHtml(_('archives_type'))}</option>
    </select>
    <select name="folder" style="width:auto;">
      <option value="">All Folders</option>
      <option value="__unfiled__" ${folderFilter === '__unfiled__' ? 'selected' : ''}>Unfiled</option>
      ${folders.map((f) => `<option value="${escapeHtml(f)}" ${folderFilter === f ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('')}
    </select>
    <input type="text" name="month" value="${escapeHtml(dateFilter || '')}" placeholder="YYYY-MM" style="max-width:130px;">
    <input type="search" name="q" value="${escapeHtml(search || '')}" placeholder="${escapeHtml(_('search_media'))}" style="max-width:220px;">
    <input type="hidden" name="view" value="${escapeHtml(viewMode)}">
    <button type="submit" class="btn">${escapeHtml(_('filter'))}</button>
  </div>
  <div style="display:flex;gap:0.35rem;align-items:center;">
    ${viewMode === 'list' ? renderColumnPicker('media-list', mediaCols, _('columns_btn')) : ''}
    <a href="${escapeHtml(viewHref('grid'))}" class="btn btn-sm ${viewMode === 'grid' ? 'btn-primary' : ''}">${escapeHtml(_('grid_view'))}</a>
    <a href="${escapeHtml(viewHref('list'))}" class="btn btn-sm ${viewMode === 'list' ? 'btn-primary' : ''}">${escapeHtml(_('list_view'))}</a>
  </div>
</form>

${
  viewMode === 'list'
    ? `<div class="vp-table-scroll"><table class="vp-table" data-table-id="media-list">
  <thead><tr><th data-col-key="preview">${escapeHtml(_('preview_label'))}</th><th class="vp-sortable-th" data-col-key="file_name" data-sort-key="file_name">${escapeHtml(_('file_name'))}</th><th class="vp-sortable-th" data-col-key="file_type" data-sort-key="file_type">${escapeHtml(_('file_type'))}</th><th class="vp-sortable-th" data-col-key="file_size" data-sort-key="file_size">${escapeHtml(_('file_size'))}</th><th class="vp-sortable-th" data-col-key="uploaded_on" data-sort-key="uploaded_on">${escapeHtml(_('uploaded_on'))}</th><th class="vp-sortable-th" data-col-key="author" data-sort-key="author">${escapeHtml(_('author'))}</th><th class="vp-sortable-th" data-col-key="uploaded_to" data-sort-key="uploaded_to">${escapeHtml(_('uploaded_to'))}</th></tr></thead>
  <tbody>
    ${items
      .map(
        (m) => `<tr class="media-item-trigger" data-media='${escapeHtml(JSON.stringify(m))}' data-folder="${escapeHtml(m.folder || '')}" data-focal-x="${Number(m.focal_x ?? 50)}" data-focal-y="${Number(m.focal_y ?? 50)}" style="cursor:pointer;">
      <td data-col-key="preview">${m.media_category === 'image' ? `<img src="/media/${encodeMediaUrlPath(m.storage_key)}" style="width:46px;height:46px;object-fit:cover;border-radius:6px;">` : `<span class="badge">${escapeHtml(m.media_category)}</span>`}</td>
      <td data-col-key="file_name"><strong>${escapeHtml(m.file_name)}</strong>${m.folder ? `<div><span class="vp-folder-badge">${ICONS.folder}<span>${escapeHtml(m.folder)}</span></span></div>` : ''}</td>
      <td data-col-key="file_type">${escapeHtml(m.mime_type)}</td>
      <td data-col-key="file_size">${Math.round((m.file_size || 0) / 1024)} KB</td>
      <td data-col-key="uploaded_on">${escapeHtml(m.created_at)}</td>
      <td data-col-key="author">${escapeHtml(m.author_name || 'Admin')}</td>
      <td data-col-key="uploaded_to">${m.uploaded_to_id ? `#${m.uploaded_to_id}` : '—'}</td>
    </tr>`
      )
      .join('')}
  </tbody>
</table></div>`
    : `<div class="media-grid">
  ${items
    .map(
      (m) => `<div class="media-tile media-item-trigger" data-media='${escapeHtml(JSON.stringify(m))}' data-folder="${escapeHtml(m.folder || '')}" data-focal-x="${Number(m.focal_x ?? 50)}" data-focal-y="${Number(m.focal_y ?? 50)}">
    ${
      m.media_category === 'image'
        ? `<img src="/media/${encodeMediaUrlPath(m.storage_key)}" alt="${escapeHtml(m.alt_text || m.file_name)}">`
        : `<div style="height:108px;display:flex;align-items:center;justify-content:center;background:var(--vp-surface-2);border-radius:6px;font-weight:700;">${escapeHtml(m.media_category.toUpperCase())}</div>`
    }
    <div class="media-tile-name">${escapeHtml(m.file_name)}</div>
    ${m.folder ? `<div class="vp-folder-badge">${ICONS.folder}<span>${escapeHtml(m.folder)}</span></div>` : ''}
  </div>`
    )
    .join('')}
</div>`
}

<div class="modal-backdrop" id="media-modal">
  <div class="modal-box">
    <div class="vp-toolbar">
      <h3 style="margin:0;">${escapeHtml(_('attachment_details'))}</h3>
      <button type="button" class="btn btn-sm" id="close-media-modal">${escapeHtml(_('ed_close'))}</button>
    </div>
    <div class="split-2">
      <div>
        <div id="mm-preview" style="margin-bottom:0.75rem;"></div>
        <div style="font-size:12.5px;line-height:1.65;color:var(--vp-muted);">
          <div><strong>${escapeHtml(_('uploaded_on'))}:</strong> <span id="mm-uploaded-on"></span></div>
          <div><strong>${escapeHtml(_('uploaded_by'))}:</strong> <span id="mm-uploaded-by"></span></div>
          <div><strong>${escapeHtml(_('uploaded_to'))}:</strong> <span id="mm-uploaded-to"></span></div>
          <div><strong>${escapeHtml(_('file_name'))}:</strong> <span id="mm-file-name"></span></div>
          <div><strong>${escapeHtml(_('file_type'))}:</strong> <span id="mm-file-type"></span></div>
          <div><strong>${escapeHtml(_('file_size'))}:</strong> <span id="mm-file-size"></span></div>
          <div><strong>${escapeHtml(_('dimensions'))}:</strong> <span id="mm-dimensions"></span></div>
          <div style="display:flex;gap:0.45rem;align-items:center;margin-top:0.45rem;flex-wrap:wrap;">
            <a id="mm-original-url" href="#" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${escapeHtml(_('open_original'))} ↗</a>
            <button type="button" class="btn btn-sm" id="mm-copy-url-btn">${escapeHtml(_('copy_url'))}</button>
            <button type="button" class="btn btn-primary btn-sm" id="mm-edit-image-btn" style="display:none;">${escapeHtml(_('ie_crop_btn'))}</button>
          </div>
        </div>
        <div id="mm-usage-box" style="margin-top:0.9rem;padding-top:0.75rem;border-top:1px solid var(--vp-border);">
          <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--vp-muted);margin-bottom:0.4rem;">${escapeHtml(_('media_usage_heading'))}</div>
          <div id="mm-usage-list" class="usage-list" style="font-size:12.5px;color:var(--vp-muted);">${escapeHtml(_('ed_loading'))}</div>
        </div>
      </div>
      <form id="media-meta-form">
        <input type="hidden" name="id" id="mm-id">
        <div class="form-row"><label>Folder</label><input type="text" name="folder" id="mm-folder" placeholder="e.g. blog/2027" maxlength="80"></div>
        <div class="form-row"><label>${escapeHtml(_('alt_text'))}</label><input type="text" name="alt_text" id="mm-alt"></div>
        <div class="form-row"><label>${escapeHtml(_('title_label'))}</label><input type="text" name="title" id="mm-title"></div>
        <div class="form-row"><label>${escapeHtml(_('caption'))}</label><textarea name="caption" id="mm-caption" rows="2"></textarea></div>
        <div class="form-row"><label>${escapeHtml(_('description'))}</label><textarea name="description" id="mm-desc" rows="3"></textarea></div>
        <div class="form-row"><label><input type="checkbox" name="robots_noimageindex" id="mm-noimageindex" value="1" style="width:auto;"> ${escapeHtml(_('discourage_image_index'))}</label></div>
        <div style="display:flex;gap:0.5rem;justify-content:space-between;">
          <button type="submit" class="btn btn-primary">${escapeHtml(_('save_post'))}</button>
          <button type="button" class="btn btn-danger" id="mm-delete-btn">${escapeHtml(_('delete_permanently'))}</button>
        </div>
        <div id="mm-save-status" style="margin-top:0.5rem;font-size:12.5px;"></div>
      </form>
    </div>
  </div>
</div>`;
}

const EDITOR_PLACEHOLDERS = {
  en: { title: 'Add title...', subtitle: 'Subtitle (optional)...', summary: 'Summary / Excerpt' },
  ar: { title: 'أضف العنوان هنا...', subtitle: 'العنوان الفرعي (اختياري)...', summary: 'ملخص المقال' },
  fr: { title: 'Ajouter un titre...', subtitle: 'Sous-titre (optionnel)...', summary: 'Résumé / Extrait' },
  es: { title: 'Añadir título...', subtitle: 'Subtítulo (opcional)...', summary: 'Resumen / Extracto' },
  pt: { title: 'Adicionar título...', subtitle: 'Subtítulo (opcional)...', summary: 'Resumo / Extrato' },
  zh: { title: '输入文章标题...', subtitle: '副标题（可选）...', summary: '摘要 / 简介' },
  ja: { title: 'タイトルを入力...', subtitle: 'サブタイトル（任意）...', summary: '抜粋 / 要約' },
  de: { title: 'Titel hinzufügen...', subtitle: 'Untertitel (optional)...', summary: 'Kurzfassung / Auszug' },
};

export function renderContentEditorView({
  postType,
  entry,
  translations,
  categories,
  tags,
  allPages = [],
  siteUrl = '',
  siteConfig = {},
  user = null,
  activeLock = null,
  staticPageInfo = null,
  primaryCategorySlug = '',
  hasStaticBlog = false,
}) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(admLang, key, vars);
  const isPost = postType === 'post';
  const transByLang = Object.fromEntries((translations || []).map((tr) => [tr.lang, tr]));
  const langs = getActiveContentLangs(siteConfig);
  const primaryLang = langs[0];
  const hasTranslationContent = (l) => Boolean(
    transByLang[l] && (
      String(transByLang[l].title || '').trim() ||
      String(transByLang[l].body_html || '').trim() ||
      String(transByLang[l].summary || '').trim() ||
      String(transByLang[l].slug || '').trim()
    )
  );
  const initialLang = (entry?.id && !hasTranslationContent(primaryLang))
    ? (langs.find((l) => hasTranslationContent(l)) || primaryLang)
    : primaryLang;
  const isMulti = langs.length > 1;
  const clientI18n = escapeHtml(JSON.stringify(getEditorClientI18n(admLang)));
  const featured = entry?.featuredMedia || null;
  const rawPub = entry?.published_at ? String(entry.published_at).trim() : '';
  const pubVal = /^\d{4}-\d{2}-\d{2}$/.test(rawPub)
    ? `${rawPub}T00:00`
    : rawPub
    ? rawPub.slice(0, 16).replace(' ', 'T')
    : '';
  const lockedByOther = Boolean(activeLock && user && Number(activeLock.user_id) !== Number(user.id));
  const reviewSt = entry?.review_status || 'none';
  const isEditorOrAdmin = Boolean(user && (user.role === 'admin' || user.role === 'editor'));
  const isPublishedSlugLocked = Boolean(entry?.id && entry?.status === 'published');
  let advRobots = {};
  try { advRobots = entry?.robots_meta_json ? JSON.parse(entry.robots_meta_json) : {}; } catch {}
  let inlineRedir = {};
  try { inlineRedir = entry?.inline_redirect_json ? JSON.parse(entry.inline_redirect_json) : {}; } catch {}
  const editorSiteMode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  const editorUrlMode = isRootUrlMode(siteConfig) ? 'root' : 'prefixed';
  const primarySlug = transByLang[initialLang]?.slug || '';
  const initialPublicInfo = resolveEntryPublicUrl(siteConfig, {
    postType,
    lang: initialLang,
    slug: primarySlug,
    categorySlug: primaryCategorySlug,
    staticPublicUrl: staticPageInfo?.publicUrl || '',
  });
  const initialPreviewInfo = entry?.id
    ? resolveEntryPreviewTarget(siteConfig, {
        contentId: entry.id,
        postType,
        status: entry.status || 'draft',
        lang: initialLang,
        slug: primarySlug,
        categorySlug: primaryCategorySlug,
        staticPublicUrl: staticPageInfo?.publicUrl || '',
        hasStaticBlog,
      })
    : { href: '', displayPath: '', usesNativeTheme: editorSiteMode === 'fullstack', externalSiteNotice: false };
  const previewFrameSrc = initialPreviewInfo.href || '';
  const topbarViewHref =
    entry?.status === 'published'
      ? initialPublicInfo.href || ''
      : initialPreviewInfo.href || '';

  return `
<form id="content-editor-form" data-content-id="${entry?.id || ''}" data-post-type="${postType}" data-default-lang="${escapeHtml(primaryLang)}" data-initial-lang="${escapeHtml(initialLang)}" data-langs="${escapeHtml(langs.join(','))}" data-site-url="${escapeHtml(siteConfig?.frontend_url || siteUrl)}" data-site-mode="${escapeHtml(editorSiteMode)}" data-url-mode="${escapeHtml(editorUrlMode)}" data-post-url-pattern="${escapeHtml(siteConfig?.post_url_pattern || '')}" data-page-url-pattern="${escapeHtml(siteConfig?.page_url_pattern || '')}" data-frontend-url="${escapeHtml(siteConfig?.frontend_url || '')}" data-primary-category-slug="${escapeHtml(primaryCategorySlug || '')}" data-static-public-url="${escapeHtml(staticPageInfo?.publicUrl || '')}" data-has-static-blog="${hasStaticBlog ? '1' : '0'}" data-enable-toc="${siteConfig?.enable_toc ? '1' : '0'}" data-i18n="${clientI18n}">
  <div class="g-shell" id="g-editor-shell">
    <!-- Gutenberg Pro Top Bar -->
    <div class="g-topbar">
      <div class="g-topbar-group">
        <button type="button" class="btn btn-primary btn-sm" id="g-toggle-inserter" data-tip="${escapeHtml(_('blocks_btn'))}" aria-label="${escapeHtml(_('blocks_btn'))}">${ICONS.plus} <span>${escapeHtml(_('blocks_btn').replace(/^\+\s*/, ''))}</span></button>
        <button type="button" class="btn btn-sm ed-icon-btn" id="g-toggle-outline" data-tip="${escapeHtml(_('ed_list_view'))}" aria-label="${escapeHtml(_('ed_list_view'))}">${ICONS.menu}</button>
        <button type="button" class="btn btn-sm ed-icon-btn" data-cmd="undo" data-tip="${escapeHtml(_('ed_undo'))}" data-kbd="Ctrl+Z" aria-label="${escapeHtml(_('ed_undo'))}">${ICONS.undo}</button>
        <button type="button" class="btn btn-sm ed-icon-btn" data-cmd="redo" data-tip="${escapeHtml(_('ed_redo'))}" data-kbd="Ctrl+Y" aria-label="${escapeHtml(_('ed_redo'))}">${ICONS.redo}</button>
        ${
          isMulti
            ? `<div class="g-lang-tabs">
          ${langs.map((l) => `<button type="button" class="btn btn-sm ${l === initialLang ? 'btn-primary' : ''}" data-lang-tab="${l}">${l.toUpperCase()}</button>`).join('')}
        </div>`
            : ''
        }
      </div>
      <div class="g-topbar-group">
        <span class="badge" id="ed-autosave-pill" style="display:none;"></span>
        <div class="vp-vp-group" role="group" aria-label="Viewport">
          <button type="button" class="active" data-viewport="desktop" data-tip="${escapeHtml(_('ed_vp_desktop'))}" aria-label="${escapeHtml(_('ed_vp_desktop'))}">${ICONS.desktop}</button>
          <button type="button" data-viewport="tablet" data-tip="${escapeHtml(_('ed_vp_tablet'))}" aria-label="${escapeHtml(_('ed_vp_tablet'))}">${ICONS.tablet}</button>
          <button type="button" data-viewport="mobile" data-tip="${escapeHtml(_('ed_vp_mobile'))}" aria-label="${escapeHtml(_('ed_vp_mobile'))}">${ICONS.mobile}</button>
        </div>
        <button type="button" class="btn btn-sm ed-icon-btn" id="g-toggle-live-preview" data-tip="${escapeHtml(_('ed_split_preview'))}" aria-label="${escapeHtml(_('ed_split_preview'))}">${ICONS.eye}</button>
        <button type="button" class="btn btn-sm ed-icon-btn" id="g-toggle-fullscreen" data-tip="${escapeHtml(_('ed_fullscreen'))}" aria-label="${escapeHtml(_('ed_fullscreen'))}">${ICONS.fullscreen}</button>
        <button type="button" class="badge" id="seo-score-pill" data-tip="Click to inspect SEO & GEO score" style="cursor:pointer;">${escapeHtml(_('seo_score'))}: 0/100</button>
        <button type="button" class="badge" id="geo-score-pill" data-tip="GEO AI Citability Score" style="cursor:pointer;">GEO: 0/100</button>
        <span class="badge" id="read-time-pill">0 ${escapeHtml(_('words'))} · 0 ${escapeHtml(_('min_read'))}</span>
        <select id="ai-assist-select" class="ed-select" data-tip="${escapeHtml(_('ai_assist_btn'))}" aria-label="${escapeHtml(_('ai_assist_btn'))}">
          <option value="">${escapeHtml(_('ai_assist_btn'))}...</option>
          <option value="seo">${escapeHtml(_('ed_ai_seo'))}</option>
          <option value="summary">${escapeHtml(_('ed_ai_summary'))}</option>
          <option value="outline">${escapeHtml(_('ed_ai_outline'))}</option>
          <option value="improve">${escapeHtml(_('ed_ai_improve'))}</option>
        </select>
        ${isMulti ? `<button type="button" class="btn btn-sm" id="auto-translate-btn" data-tip="${escapeHtml(_('auto_translate_btn'))}">${ICONS.globe} <span>${escapeHtml(_('auto_translate_btn'))}</span></button>` : ''}
        ${
          entry?.id && topbarViewHref
            ? `<a class="btn btn-sm" id="ed-preview-live-btn" href="${escapeHtml(topbarViewHref)}" target="_blank" rel="noopener noreferrer" data-tip="${escapeHtml(entry.status === 'published' ? _('view') : _('preview_label'))}">${ICONS.externalLink} <span>${escapeHtml(entry.status === 'published' ? _('view') : _('preview_label'))}</span></a>`
            : `<a class="btn btn-sm" id="ed-preview-live-btn" href="#" target="_blank" rel="noopener noreferrer" style="display:none;">${ICONS.externalLink} <span>${escapeHtml(_('preview_label'))}</span></a>`
        }
        <button type="submit" class="btn btn-primary btn-sm" id="ed-primary-save-btn">${escapeHtml(isPost ? _('ed_save_post') : _('ed_save_page'))}</button>
        <button type="button" class="btn btn-sm ed-icon-btn" id="g-toggle-inspector" data-tip="${escapeHtml(_('inspector_btn'))}" aria-label="${escapeHtml(_('inspector_btn'))}">${ICONS.panelRight}</button>
      </div>
    </div>
    <div id="ed-save-banner" class="vp-save-banner" role="status"></div>
    <div id="ed-lock-banner" role="alert" style="display:${lockedByOther ? 'flex' : 'none'};align-items:center;justify-content:space-between;gap:0.75rem;padding:0.55rem 0.95rem;background:rgba(245,158,11,0.14);border-bottom:1px solid rgba(245,158,11,0.4);color:var(--vp-text);font-size:12.5px;">
      <span id="ed-lock-text">${lockedByOther ? escapeHtml(_('edit_lock_banner', { name: activeLock.user_name || 'Another editor' })) : ''}</span>
      <button type="button" id="ed-lock-takeover-btn" class="btn btn-sm">${escapeHtml(_('edit_lock_takeover'))}</button>
    </div>
    <div id="translate-status" style="padding:0 0.85rem;font-size:12px;"></div>

    <div class="g-workspace">
      <!-- Left Block / Pattern / Media Inserter Drawer -->
      <aside class="g-inserter" id="g-inserter">
        <input type="search" id="g-block-search" placeholder="${escapeHtml(_('ed_search_blocks'))}">
        <div class="g-inserter-tabs">
          <button type="button" class="active" data-inserter-tab="blocks">${escapeHtml(_('ed_tab_blocks'))}</button>
          <button type="button" data-inserter-tab="patterns">${escapeHtml(_('ed_tab_patterns'))}</button>
          <button type="button" data-inserter-tab="media">${escapeHtml(_('ed_tab_media'))}</button>
        </div>

        <div data-inserter-panel="blocks">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('ed_text_blocks'))}</div>
          <div class="g-block-grid">
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="p">${escapeHtml(_('ed_paragraph'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="h2">${escapeHtml(_('ed_h2'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="h3">${escapeHtml(_('ed_h3'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="ul">${ICONS.listUl} ${escapeHtml(_('ed_bullet_list'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="ol">${ICONS.listOl} ${escapeHtml(_('ed_ol_list'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="quote">${ICONS.quote} ${escapeHtml(_('ed_quote'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="code">${ICONS.code} ${escapeHtml(_('ed_code'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="table">${ICONS.table} ${escapeHtml(_('ed_table'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="details">${escapeHtml(_('ed_accordion'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="callout">${escapeHtml(_('ed_callout'))}</button>
            <button type="button" class="g-block-btn" data-insert-cite="1">${escapeHtml(_('ed_citation'))}</button>
          </div>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('ed_media_layout'))}</div>
          <div class="g-block-grid">
            <button type="button" class="g-block-btn" data-insert-media="1">${ICONS.media} ${escapeHtml(_('ed_media'))}</button>
            <button type="button" class="g-block-btn" data-insert-video-url="1">${ICONS.video} ${escapeHtml(_('ed_video_embed'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="gallery">${escapeHtml(_('ed_gallery_block'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="cover">${escapeHtml(_('ed_cover_block'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="media_text">${escapeHtml(_('ed_media_text_block'))}</button>
          </div>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('ed_design_blocks'))}</div>
          <div class="g-block-grid">
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="cols2">${escapeHtml(_('ed_cols_2'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="cols3">${escapeHtml(_('ed_cols_3'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="button">${escapeHtml(_('ed_button_block'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="spacer">${escapeHtml(_('ed_spacer_block'))}</button>
            <button type="button" class="g-block-btn" draggable="true" data-insert-block="hr">${escapeHtml(_('ed_divider'))}</button>
            <button type="button" class="g-block-btn" data-insert-block="vyplo-form">${ICONS.form} ${escapeHtml(_('ed_block_form'))}</button>
          </div>
        </div>

        <div data-inserter-panel="patterns" style="display:none;">
          <button type="button" class="g-pattern-card" draggable="true" data-insert-pattern="hero"><strong>${escapeHtml(_('ed_pat_hero'))}</strong><span>${escapeHtml(_('ed_pat_hero_desc'))}</span></button>
          <button type="button" class="g-pattern-card" draggable="true" data-insert-pattern="features2"><strong>${escapeHtml(_('ed_pat_features'))}</strong><span>${escapeHtml(_('ed_pat_features_desc'))}</span></button>
          <button type="button" class="g-pattern-card" draggable="true" data-insert-pattern="cta_box"><strong>${escapeHtml(_('ed_pat_cta'))}</strong><span>${escapeHtml(_('ed_pat_cta_desc'))}</span></button>
          <button type="button" class="g-pattern-card" draggable="true" data-insert-pattern="faq"><strong>${escapeHtml(_('ed_pat_faq'))}</strong><span>${escapeHtml(_('ed_pat_faq_desc'))}</span></button>
          <button type="button" class="g-pattern-card" draggable="true" data-insert-pattern="comparison"><strong>${escapeHtml(_('ed_pat_compare'))}</strong><span>${escapeHtml(_('ed_pat_compare_desc'))}</span></button>
          <button type="button" class="g-pattern-card" draggable="true" data-insert-pattern="media_split"><strong>${escapeHtml(_('ed_pat_media_split'))}</strong><span>${escapeHtml(_('ed_pat_media_split_desc'))}</span></button>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin:0.85rem 0 0.45rem;">${escapeHtml(_('sec_insert_heading'))}</div>
          <div id="g-inserter-sections-list" style="font-size:12px;color:var(--vp-muted);">${escapeHtml(_('ed_loading'))}</div>
        </div>

        <div data-inserter-panel="media" style="display:none;">
          <div id="g-inserter-media-grid" class="g-inserter-media-grid">${escapeHtml(_('ed_loading'))}</div>
          <button type="button" class="btn btn-sm" data-insert-media="1" style="width:100%;justify-content:center;">${ICONS.media} ${escapeHtml(_('media_tab_library'))}</button>
        </div>
      </aside>

      <!-- Left Document List View / Outline Drawer -->
      <aside class="g-outline" id="g-outline-drawer">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.65rem;">
          <strong style="font-size:12px;text-transform:uppercase;letter-spacing:0.04em;color:var(--vp-muted);">${escapeHtml(_('ed_list_view'))}</strong>
          <button type="button" class="btn btn-sm ed-icon-btn" id="g-outline-close" data-tip="${escapeHtml(_('ed_close'))}" aria-label="${escapeHtml(_('ed_close'))}">${ICONS.x}</button>
        </div>
        <div id="g-outline-list" style="font-size:12px;color:var(--vp-muted);">${escapeHtml(_('ed_no_blocks_outline'))}</div>
      </aside>

      <!-- Center Distraction-Free Canvas -->
      <div class="g-canvas-wrap">
        <div class="g-formatbar" role="toolbar" aria-label="Formatting"${staticPageInfo ? ' style="display:none;"' : ''}>
          <select class="ed-select" data-cmd-select="formatBlock" data-tip="Block style" aria-label="Block style">
            <option value="p">${escapeHtml(_('ed_paragraph'))}</option>
            <option value="h1">H1</option>
            <option value="h2">H2</option>
            <option value="h3">H3</option>
            <option value="h4">H4</option>
            <option value="blockquote">${escapeHtml(_('ed_quote'))}</option>
            <option value="pre">${escapeHtml(_('ed_code'))}</option>
          </select>
          <select class="ed-select" data-cmd-select="fontName" data-tip="${escapeHtml(_('ed_font'))}" aria-label="${escapeHtml(_('ed_font'))}">
            <option value="">${escapeHtml(_('ed_font'))}</option>
            <option value="Georgia, serif">Georgia Serif</option>
            <option value="system-ui, sans-serif">Modern Sans</option>
            <option value="'Noto Naskh Arabic', serif">Naskh Arabic</option>
            <option value="monospace">Monospace</option>
          </select>
          <select class="ed-select" data-cmd-select="fontSize" data-tip="${escapeHtml(_('ed_size'))}" aria-label="${escapeHtml(_('ed_size'))}">
            <option value="">${escapeHtml(_('ed_size'))}</option>
            <option value="2">${escapeHtml(_('ed_small'))}</option>
            <option value="3">${escapeHtml(_('ed_normal'))}</option>
            <option value="4">${escapeHtml(_('ed_medium'))}</option>
            <option value="5">${escapeHtml(_('ed_large'))}</option>
            <option value="6">${escapeHtml(_('ed_xl'))}</option>
          </select>
          <span class="ed-sep"></span>
          <button type="button" class="ed-btn" data-cmd="bold" data-tip="Bold" data-kbd="Ctrl+B" aria-label="Bold">${ICONS.bold}</button>
          <button type="button" class="ed-btn" data-cmd="italic" data-tip="Italic" data-kbd="Ctrl+I" aria-label="Italic">${ICONS.italic}</button>
          <button type="button" class="ed-btn" data-cmd="underline" data-tip="Underline" data-kbd="Ctrl+U" aria-label="Underline">${ICONS.underline}</button>
          <button type="button" class="ed-btn" data-cmd="strikeThrough" data-tip="Strikethrough" aria-label="Strikethrough">${ICONS.strike}</button>
          <button type="button" class="ed-btn" data-wrap-code="1" data-tip="Inline code" aria-label="Inline code">${ICONS.code}</button>
          <button type="button" class="ed-btn" data-cmd="subscript" data-tip="Subscript" aria-label="Subscript">${ICONS.sub}</button>
          <button type="button" class="ed-btn" data-cmd="superscript" data-tip="Superscript" aria-label="Superscript">${ICONS.sup}</button>
          <input type="color" class="ed-color" data-cmd-color="foreColor" value="#09090b" data-tip="${escapeHtml(_('ed_text_color'))}" aria-label="${escapeHtml(_('ed_text_color'))}">
          <input type="color" class="ed-color" data-cmd-color="hiliteColor" value="#fef08a" data-tip="${escapeHtml(_('ed_highlight'))}" aria-label="${escapeHtml(_('ed_highlight'))}">
          <span class="ed-sep"></span>
          <button type="button" class="ed-btn" data-cmd="insertUnorderedList" data-tip="${escapeHtml(_('ed_bullet_list'))}" aria-label="${escapeHtml(_('ed_bullet_list'))}">${ICONS.listUl}</button>
          <button type="button" class="ed-btn" data-cmd="insertOrderedList" data-tip="${escapeHtml(_('ed_ol_list'))}" aria-label="${escapeHtml(_('ed_ol_list'))}">${ICONS.listOl}</button>
          <button type="button" class="ed-btn" data-cmd="justifyLeft" data-tip="${escapeHtml(_('ed_left'))}" aria-label="${escapeHtml(_('ed_left'))}">${ICONS.alignLeft}</button>
          <button type="button" class="ed-btn" data-cmd="justifyCenter" data-tip="${escapeHtml(_('ed_center'))}" aria-label="${escapeHtml(_('ed_center'))}">${ICONS.alignCenter}</button>
          <button type="button" class="ed-btn" data-cmd="justifyRight" data-tip="${escapeHtml(_('ed_right'))}" aria-label="${escapeHtml(_('ed_right'))}">${ICONS.alignRight}</button>
          <span class="ed-sep"></span>
          <button type="button" class="ed-btn" data-insert-link="1" data-tip="${escapeHtml(_('ed_link'))}" data-kbd="Ctrl+K" aria-label="${escapeHtml(_('ed_link'))}">${ICONS.link}</button>
          <button type="button" class="ed-btn" id="ed-add-media-btn" data-insert-media="1" data-tip="${escapeHtml(_('add_media'))}" data-kbd="Shift+Alt+M" aria-label="${escapeHtml(_('add_media'))}">${ICONS.media}</button>
          <button type="button" class="ed-btn" data-cmd="removeFormat" data-tip="${escapeHtml(_('ed_clear'))}" aria-label="${escapeHtml(_('ed_clear'))}">${ICONS.clearFormat}</button>
          <span style="flex:1;"></span>
          <button type="button" class="btn btn-sm ed-mode-btn btn-primary" data-mode="visual">${escapeHtml(_('ed_visual'))}</button>
          <button type="button" class="btn btn-sm ed-mode-btn" data-mode="html">HTML</button>
          <button type="button" class="btn btn-sm ed-mode-btn" data-mode="preview">${escapeHtml(_('view'))}</button>
        </div>

        <div class="g-canvas" id="g-canvas">
          <!-- Floating Text Selection Bubble Menu -->
          <div class="g-bubble-menu" id="g-bubble-menu" role="toolbar" aria-label="Selection formatting">
            <button type="button" class="ed-btn" data-cmd="bold" data-tip="Bold" data-kbd="Ctrl+B" aria-label="Bold">${ICONS.bold}</button>
            <button type="button" class="ed-btn" data-cmd="italic" data-tip="Italic" data-kbd="Ctrl+I" aria-label="Italic">${ICONS.italic}</button>
            <button type="button" class="ed-btn" data-cmd="underline" data-tip="Underline" data-kbd="Ctrl+U" aria-label="Underline">${ICONS.underline}</button>
            <button type="button" class="ed-btn" data-cmd="strikeThrough" data-tip="Strikethrough" aria-label="Strikethrough">${ICONS.strike}</button>
            <button type="button" class="ed-btn" data-wrap-code="1" data-tip="Inline code" aria-label="Inline code">${ICONS.code}</button>
            <span class="ed-sep"></span>
            <button type="button" class="ed-btn" data-bubble-block="h2" data-tip="Heading 2" aria-label="Heading 2">H2</button>
            <button type="button" class="ed-btn" data-bubble-block="h3" data-tip="Heading 3" aria-label="Heading 3">H3</button>
            <button type="button" class="ed-btn" data-bubble-block="blockquote" data-tip="${escapeHtml(_('ed_quote'))}" aria-label="${escapeHtml(_('ed_quote'))}">${ICONS.quote}</button>
            <span class="ed-sep"></span>
            <button type="button" class="ed-btn" data-insert-link="1" data-tip="${escapeHtml(_('ed_link'))}" aria-label="${escapeHtml(_('ed_link'))}">${ICONS.link}</button>
          </div>

          <!-- Contextual Active Block Toolbar -->
          <div class="g-block-toolbar" id="g-block-toolbar">
            <span class="badge" id="g-bt-tag">P</span>
            <button type="button" class="ed-btn" data-bt-act="up" data-tip="${escapeHtml(_('ed_move_up'))}" aria-label="${escapeHtml(_('ed_move_up'))}">${ICONS.chevronUp}</button>
            <button type="button" class="ed-btn" data-bt-act="down" data-tip="${escapeHtml(_('ed_move_down'))}" aria-label="${escapeHtml(_('ed_move_down'))}">${ICONS.chevronDown}</button>
            <span class="ed-sep"></span>
            <button type="button" class="ed-btn" data-bt-act="align-left" data-tip="${escapeHtml(_('align_left'))}" aria-label="${escapeHtml(_('align_left'))}">${ICONS.alignLeft}</button>
            <button type="button" class="ed-btn" data-bt-act="align-center" data-tip="${escapeHtml(_('align_center'))}" aria-label="${escapeHtml(_('align_center'))}">${ICONS.alignCenter}</button>
            <button type="button" class="ed-btn" data-bt-act="align-right" data-tip="${escapeHtml(_('align_right'))}" aria-label="${escapeHtml(_('align_right'))}">${ICONS.alignRight}</button>
            <span class="ed-sep"></span>
            <button type="button" class="ed-btn" data-bt-act="dup" data-tip="${escapeHtml(_('ed_duplicate_block'))}" aria-label="${escapeHtml(_('ed_duplicate_block'))}">${ICONS.copy}</button>
            <button type="button" class="ed-btn" data-bt-act="del" data-tip="${escapeHtml(_('ed_remove_block'))}" aria-label="${escapeHtml(_('ed_remove_block'))}" style="color:var(--vp-danger);">${ICONS.trash}</button>
          </div>

          <!-- Slash Command Popover -->
          <div class="g-slash-menu" id="g-slash-menu" role="listbox"></div>

          <!-- Inline Link Editor Popover -->
          <div class="vp-popover-bar" id="g-link-popover">
            <strong style="font-size:12px;">${escapeHtml(_('ed_link_title'))}</strong>
            <input type="text" id="g-link-url" placeholder="https://example.com or /en/slug" style="flex:1;min-width:210px;padding:0.32rem 0.55rem;font-size:12.5px;">
            <label style="display:inline-flex;align-items:center;gap:0.25rem;font-size:12px;margin:0;white-space:nowrap;"><input type="checkbox" id="g-link-blank" style="width:auto;"> ${escapeHtml(_('ed_link_new_tab'))}</label>
            <button type="button" class="btn btn-primary btn-sm" id="g-link-apply">${escapeHtml(_('ed_link_apply'))}</button>
            <button type="button" class="btn btn-sm" id="g-link-unlink">${escapeHtml(_('ed_link_unlink'))}</button>
            <button type="button" class="btn btn-sm ed-icon-btn" id="g-link-close" data-tip="${escapeHtml(_('ed_close'))}" aria-label="${escapeHtml(_('ed_close'))}">${ICONS.x}</button>
          </div>

          <!-- Inline Image Resize / Align / Crop Toolbar -->
          <div class="vp-popover-bar" id="g-img-toolbar">
            <span class="badge">IMG</span>
            <button type="button" class="btn btn-sm" data-img-size="sm">35%</button>
            <button type="button" class="btn btn-sm" data-img-size="md">65%</button>
            <button type="button" class="btn btn-sm" data-img-size="full">100%</button>
            <span class="ed-sep"></span>
            <button type="button" class="ed-btn" data-img-align="left" data-tip="${escapeHtml(_('align_left'))}" aria-label="${escapeHtml(_('align_left'))}">${ICONS.alignLeft}</button>
            <button type="button" class="ed-btn" data-img-align="center" data-tip="${escapeHtml(_('align_center'))}" aria-label="${escapeHtml(_('align_center'))}">${ICONS.alignCenter}</button>
            <button type="button" class="ed-btn" data-img-align="right" data-tip="${escapeHtml(_('align_right'))}" aria-label="${escapeHtml(_('align_right'))}">${ICONS.alignRight}</button>
            <span class="ed-sep"></span>
            <button type="button" class="btn btn-primary btn-sm" id="g-img-crop-btn" data-tip="${escapeHtml(_('ie_crop_short'))}">${ICONS.crop} <span>${escapeHtml(_('ie_crop_short'))}</span></button>
            <button type="button" class="btn btn-sm btn-danger ed-icon-btn" id="g-img-remove-btn" data-tip="${escapeHtml(_('ed_remove_block'))}" aria-label="${escapeHtml(_('ed_remove_block'))}">${ICONS.trash}</button>
          </div>

          ${
            staticPageInfo
              ? `<section id="vp-static-page-panel" class="vp-card" data-page-id="${Number(entry?.id || 0)}" data-public-url="${escapeHtml(staticPageInfo.publicUrl)}" style="margin-bottom:1.25rem;border:1px solid rgba(16,185,129,0.35);background:linear-gradient(135deg,rgba(16,185,129,0.06),transparent);">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.75rem;margin-bottom:0.85rem;">
              <div>
                <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                  <span class="badge badge-ok">${escapeHtml(_('static_html_badge'))}</span>
                  <strong style="font-size:15px;">${escapeHtml(_('static_page_banner_title'))}</strong>
                  <code style="font-size:12px;color:var(--vp-muted);">${escapeHtml(staticPageInfo.relPath)}</code>
                </div>
                <p style="margin:0.35rem 0 0;font-size:12.5px;color:var(--vp-muted);">${escapeHtml(_('static_page_banner_desc'))}</p>
              </div>
              <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                <a class="btn btn-primary btn-sm" href="${escapeHtml(staticPageInfo.publicUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.externalLink} ${escapeHtml(_('view'))} ↗</a>
              </div>
            </div>

            <!-- Live Real Static Page Preview Frame -->
            <div style="border:1px solid var(--vp-border);border-radius:10px;overflow:hidden;background:#061311;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;padding:0.45rem 0.75rem;background:var(--vp-surface-2);border-bottom:1px solid var(--vp-border);font-size:12px;">
                <span style="font-weight:600;color:var(--vp-muted);">Live Page Preview · <code>${escapeHtml(staticPageInfo.publicUrl)}</code></span>
                <a href="${escapeHtml(staticPageInfo.publicUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--vp-accent);font-weight:600;text-decoration:none;">${escapeHtml(_('view'))} ↗</a>
              </div>
              <iframe src="${escapeHtml(staticPageInfo.publicUrl)}" title="Live Static Page Preview" style="width:100%;height:420px;border:0;display:block;background:#09090b;"></iframe>
            </div>
          </section>`
              : ''
          }
          ${staticPageInfo ? `<details class="vp-card" style="padding:0.75rem 1rem;"><summary style="cursor:pointer;font-size:12.5px;font-weight:700;color:var(--vp-muted);">Page Title &amp; SEO Text Mirror (Synced for SEO Score &amp; Search)</summary><div style="margin-top:0.85rem;">` : ''}
          ${langs
            .map((l, idx) => {
              const tr = transByLang[l] || {};
              const ph = EDITOR_PLACEHOLDERS[l] || EDITOR_PLACEHOLDERS.en;
              return `
            <div class="lang-panel" data-lang-panel="${l}" style="display:${l === initialLang ? 'block' : 'none'};" dir="${l === 'ar' ? 'rtl' : 'ltr'}">
              ${l === initialLang ? `<button type="button" class="vp-ed-inline-feat" id="ed-inline-feature-btn" data-tip="${escapeHtml(_('featured_image'))}">${ICONS.media} <span>${escapeHtml(featured ? _('choose_image') : '+ ' + _('featured_image'))}</span></button>` : ''}
              <textarea rows="1" class="vp-ed-title-input" name="title_${l}" placeholder="${escapeHtml(ph.title)}">${escapeHtml(tr.title || '')}</textarea>
              <input type="text" name="subtitle_${l}" value="${escapeHtml(tr.subtitle || '')}" placeholder="${escapeHtml(ph.subtitle)}" style="font-size:1rem;border:none;background:transparent;padding:0.2rem 0;margin-bottom:0.75rem;color:var(--vp-muted);outline:none;">
              <div class="g-surface" contenteditable="true" data-visual="${l}">${sanitizeHtml(tr.body_html || '<p></p>')}</div>
              <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.35rem;">${escapeHtml(_('ed_slash_hint'))}</div>
              <textarea class="ed-html" name="body_html_${l}" data-html="${l}" rows="16" style="display:none;font-family:monospace;direction:ltr;text-align:left;">${escapeHtml(sanitizeHtml(tr.body_html || ''))}</textarea>
              <div class="g-surface ed-preview" data-preview="${l}" style="display:none;"></div>
              <div class="form-row" style="margin-top:1rem;"><label>${escapeHtml(ph.summary)}${isMulti ? ` (${l.toUpperCase()})` : ''}</label><textarea name="summary_${l}" rows="2">${escapeHtml(tr.summary || '')}</textarea></div>
            </div>`;
            })
            .join('')}
          ${staticPageInfo ? `</div></details>` : ''}
        </div>
      </div>

      <!-- Split-Screen Live Preview Pane (Payload-Inspired) -->
      <section class="g-live-preview" id="g-live-preview" aria-label="${escapeHtml(_('ed_split_preview'))}">
        <div class="g-lp-bar">
          <div style="display:flex;align-items:center;gap:0.4rem;">
            <select id="g-lp-mode" class="ed-select" style="height:28px;font-size:0.76rem !important;">
              <option value="responsive">${escapeHtml(_('ed_lp_responsive'))}</option>
              <option value="desktop">${escapeHtml(_('ed_vp_desktop'))} (1280px)</option>
              <option value="tablet">${escapeHtml(_('ed_vp_tablet'))} (768px)</option>
              <option value="mobile">${escapeHtml(_('ed_vp_mobile'))} (375px)</option>
            </select>
            <span class="badge" id="g-lp-dims" style="font-variant-numeric:tabular-nums;">100%</span>
          </div>
          <div style="display:flex;align-items:center;gap:0.3rem;">
            <button type="button" class="btn btn-sm ed-icon-btn" id="g-lp-refresh" data-tip="${escapeHtml(_('ed_lp_refresh'))}" aria-label="${escapeHtml(_('ed_lp_refresh'))}">${ICONS.refresh}</button>
            <a class="btn btn-sm ed-icon-btn" id="g-lp-open-tab" href="${escapeHtml(previewFrameSrc || '#')}" target="_blank" rel="noopener noreferrer" data-tip="${escapeHtml(_('ed_lp_open_tab'))}" aria-label="${escapeHtml(_('ed_lp_open_tab'))}"${previewFrameSrc ? '' : ' style="display:none;"'}>${ICONS.externalLink}</a>
            <button type="button" class="btn btn-sm ed-icon-btn" id="g-lp-close" data-tip="${escapeHtml(_('ed_lp_close'))}" aria-label="${escapeHtml(_('ed_lp_close'))}">${ICONS.x}</button>
          </div>
        </div>
        <div class="g-lp-stage" id="g-lp-stage">
          ${
            previewFrameSrc
              ? `<iframe id="g-lp-iframe" class="g-lp-frame" data-base-src="${escapeHtml(previewFrameSrc)}" src="about:blank" title="Live preview"></iframe>`
              : `<div id="g-lp-empty" style="align-self:center;text-align:center;color:var(--vp-muted);font-size:0.86rem;padding:2rem;max-width:360px;">${
                  initialPreviewInfo.externalSiteNotice
                    ? 'Configure Frontend Site URL or Post URL Pattern in Settings → General to preview directly on your site.'
                    : 'Save your draft once to enable Split-Screen Live Preview.'
                }</div>`
          }
        </div>
      </section>

      <!-- Right Inspector (Post/Page | SEO & GEO | Revisions | API) -->
      <aside class="g-inspector" id="g-inspector">
        <div class="vp-subtabs g-insp-tabs">
          <a href="#" class="active" data-insp-tab="post">${escapeHtml(isPost ? _('post_dossier') : _('page'))}</a>
          <a href="#" data-insp-tab="seo">SEO &amp; GEO</a>
          <a href="#" data-insp-tab="revisions">${escapeHtml(_('ed_revisions_tab'))}</a>
          <a href="#" data-insp-tab="api">API</a>
        </div>

        <div data-insp-panel="post">
          <div id="editor-save-status" style="font-size:12px;margin-bottom:0.5rem;"></div>
          <div class="form-row">
            <label>${escapeHtml(_('status'))}</label>
            <select name="status">
              <option value="draft" ${entry?.status === 'draft' ? 'selected' : ''}>${escapeHtml(_('draft'))}</option>
              <option value="published" ${entry?.status === 'published' ? 'selected' : ''}>${escapeHtml(_('published'))}</option>
              <option value="scheduled" ${entry?.status === 'scheduled' ? 'selected' : ''}>${escapeHtml(_('scheduled'))}</option>
              <option value="trash" ${entry?.status === 'trash' ? 'selected' : ''}>${escapeHtml(_('ed_trash'))}</option>
            </select>
          </div>
          ${
            entry?.id
              ? `<div class="form-row" style="padding:0.65rem 0.75rem;border:1px solid var(--vp-border);border-radius:8px;background:var(--vp-surface-2);">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;margin-bottom:0.45rem;">
              <strong style="font-size:12px;">${escapeHtml(_('review_workflow'))}</strong>
              <span id="ed-review-badge" class="badge ${reviewSt === 'in_review' ? 'badge-warn' : reviewSt === 'approved' ? 'badge-ok' : reviewSt === 'changes_requested' ? 'badge-bad' : ''}">${escapeHtml(_(`review_${reviewSt}`))}</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:0.35rem;">
              <button type="button" class="btn btn-sm ed-review-btn" data-review-action="in_review">${escapeHtml(_('review_submit_btn'))}</button>
              ${
                isEditorOrAdmin
                  ? `<button type="button" class="btn btn-sm btn-primary ed-review-btn" data-review-action="approve_publish">${escapeHtml(_('review_approve_publish'))}</button>
                     <button type="button" class="btn btn-sm ed-review-btn" data-review-action="changes_requested">${escapeHtml(_('review_request_changes'))}</button>`
                  : ''
              }
            </div>
          </div>`
              : ''
          }
          <div class="form-row">
            <label>${escapeHtml(_('ed_publish_date'))}</label>
            <input type="datetime-local" name="published_at" value="${escapeHtml(pubVal)}">
          </div>
          ${langs.map((l) => `<div class="form-row insp-slug" data-insp-lang="${l}" style="display:${l === initialLang ? 'block' : 'none'};"><label>${escapeHtml(_('slug'))}${isMulti ? ` (${l.toUpperCase()})` : ''}</label><div class="vp-slug-lock-row"><input type="text" name="slug_${l}" value="${escapeHtml(transByLang[l]?.slug || '')}" ${isPublishedSlugLocked ? 'readonly data-slug-locked="1"' : ''}>${isPublishedSlugLocked ? `<button type="button" class="btn btn-sm ed-slug-unlock-btn" data-tip="Unlock slug (Auto-301 will protect old URL)">${ICONS.lock} <span>${escapeHtml(_('ed_unlock'))}</span></button>` : ''}</div></div>`).join('')}

          <div class="form-row">
            <label>${escapeHtml(_('featured_image'))}</label>
            <input type="hidden" name="featured_media_id" id="featured-media-id" value="${entry?.featured_media_id ? Number(entry.featured_media_id) : ''}">
            <div class="featured-img-box">
              <div id="featured-media-preview">
                ${featured ? `<img src="/media/${encodeMediaUrlPath(featured.storage_key)}" alt="${escapeHtml(featured.alt_text || featured.file_name || '')}"><div style="font-size:11.5px;color:var(--vp-muted);margin-bottom:0.4rem;">${escapeHtml(featured.file_name || '')}</div>` : ''}
              </div>
              <div style="display:flex;gap:0.4rem;justify-content:center;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" id="pick-featured-media-btn">${ICONS.media} ${escapeHtml(_('choose_image'))}</button>
                <button type="button" class="btn btn-sm btn-danger" id="clear-featured-media-btn" style="display:${featured ? 'inline-flex' : 'none'};">${escapeHtml(_('ed_remove_image'))}</button>
              </div>
            </div>
          </div>

          ${isPost ? `<div class="form-row"><label><input type="checkbox" name="is_pillar" value="1" ${entry?.is_pillar ? 'checked' : ''} style="width:auto;"> ${escapeHtml(_('ed_pillar'))}</label></div>` : ''}
          ${
            !isPost
              ? `<hr style="border:none;border-top:1px solid var(--vp-border);margin:0.85rem 0;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.55rem;">${escapeHtml(_('ed_page_attributes'))}</div>
          <div class="form-row">
            <label>${escapeHtml(_('parent_page'))}</label>
            <select name="parent_id">
              <option value="">${escapeHtml(_('no_parent'))}</option>
              ${(allPages || [])
                .filter((pg) => !entry?.id || Number(pg.id) !== Number(entry.id))
                .map((pg) => `<option value="${pg.id}" ${Number(entry?.parent_id) === Number(pg.id) ? 'selected' : ''}>${escapeHtml(pg.title || `#${pg.id}`)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="form-row">
            <label>${escapeHtml(_('menu_order'))}</label>
            <input type="number" name="menu_order" value="${Number(entry?.menu_order || 0)}" min="-9999" max="9999">
          </div>
          <div class="form-row">
            <label>${escapeHtml(staticPageInfo ? _('static_source_file') : _('page_template'))}</label>
            ${
              staticPageInfo
                ? `<div style="padding:0.45rem 0.65rem;border:1px solid var(--vp-border);border-radius:7px;background:var(--vp-surface-2);font-size:12px;">
              <span class="badge badge-ok">${escapeHtml(_('static_html_badge'))}</span>
              <code style="margin-inline-start:0.35rem;">${escapeHtml(staticPageInfo.relPath)}</code>
            </div>`
                : `<select name="template">
              <option value="default" ${(!entry?.template || entry?.template === 'default') ? 'selected' : ''}>${escapeHtml(_('template_default'))}</option>
              <option value="full-width" ${entry?.template === 'full-width' ? 'selected' : ''}>${escapeHtml(_('template_full_width'))}</option>
              <option value="landing" ${entry?.template === 'landing' ? 'selected' : ''}>${escapeHtml(_('template_landing'))}</option>
            </select>`
            }
          </div>`
              : `<hr style="border:none;border-top:1px solid var(--vp-border);margin:0.85rem 0;">
          <div class="form-row">
            <label>${escapeHtml(_('nav_categories'))}</label>
            <input type="search" id="insp-cat-filter" placeholder="${escapeHtml(_('search_placeholder'))}" style="margin-bottom:0.4rem;">
            <div id="insp-cat-list" style="max-height:140px;overflow-y:auto;">
              ${(categories || []).map((c) => `<label style="font-weight:400;"><input type="checkbox" name="term_ids" value="${c.id}" data-cat-slug="${escapeHtml(c.slug || '')}" ${entry?.termIds?.includes(c.id) ? 'checked' : ''} style="width:auto;"> ${escapeHtml(c.name)}</label>`).join('')}
            </div>
          </div>
          <div class="form-row">
            <label>${escapeHtml(_('nav_tags'))}</label>
            ${(tags || []).map((tg) => `<label style="font-weight:400;"><input type="checkbox" name="term_ids" value="${tg.id}" ${entry?.termIds?.includes(tg.id) ? 'checked' : ''} style="width:auto;"> ${escapeHtml(tg.name)}</label>`).join('')}
          </div>`
          }
        </div>

        <div data-insp-panel="seo" style="display:none;">
          <!-- Interactive 2027 4-Pillar SEO & GEO Score Donut -->
          <div class="vp-donut-wrap" id="ed-seo-donut" style="padding:0.75rem;margin-bottom:0.75rem;gap:0.75rem;">
            <div class="vp-donut-box" style="width:94px;height:94px;">
              <svg class="vp-donut-svg" viewBox="0 0 112 112" style="width:94px;height:94px;" role="img" aria-label="Live SEO & GEO Score">
                <circle class="vp-donut-track" cx="56" cy="56" r="42"/>
                <circle class="vp-donut-seg" data-seo-seg="0" cx="56" cy="56" r="42" stroke="#10b981" stroke-dasharray="62 264" stroke-dashoffset="0" tabindex="0"/>
                <circle class="vp-donut-seg" data-seo-seg="1" cx="56" cy="56" r="42" stroke="#2563eb" stroke-dasharray="62 264" stroke-dashoffset="-66" tabindex="0"/>
                <circle class="vp-donut-seg" data-seo-seg="2" cx="56" cy="56" r="42" stroke="#8b5cf6" stroke-dasharray="62 264" stroke-dashoffset="-132" tabindex="0"/>
                <circle class="vp-donut-seg" data-seo-seg="3" cx="56" cy="56" r="42" stroke="#f59e0b" stroke-dasharray="62 264" stroke-dashoffset="-198" tabindex="0"/>
              </svg>
              <div class="vp-donut-center" id="ed-seo-donut-center">
                <strong id="ed-seo-donut-val">0</strong>
                <span id="ed-seo-donut-sub">/ 100</span>
              </div>
            </div>
            <div class="vp-donut-legend" style="min-width:125px;gap:0.18rem;">
              <div class="vp-donut-legend-row" data-seo-seg="0" style="padding:0.2rem 0.4rem;font-size:0.74rem;"><span class="vp-donut-legend-left"><span class="vp-donut-dot" style="background:#10b981;"></span><span>Basic SEO</span></span><span class="vp-donut-legend-val" data-seo-cat-val="basic">0/6</span></div>
              <div class="vp-donut-legend-row" data-seo-seg="1" style="padding:0.2rem 0.4rem;font-size:0.74rem;"><span class="vp-donut-legend-left"><span class="vp-donut-dot" style="background:#2563eb;"></span><span>Additional</span></span><span class="vp-donut-legend-val" data-seo-cat-val="additional">0/7</span></div>
              <div class="vp-donut-legend-row" data-seo-seg="2" style="padding:0.2rem 0.4rem;font-size:0.74rem;"><span class="vp-donut-legend-left"><span class="vp-donut-dot" style="background:#8b5cf6;"></span><span>Readability</span></span><span class="vp-donut-legend-val" data-seo-cat-val="readability">0/6</span></div>
              <div class="vp-donut-legend-row" data-seo-seg="3" style="padding:0.2rem 0.4rem;font-size:0.74rem;"><span class="vp-donut-legend-left"><span class="vp-donut-dot" style="background:#f59e0b;"></span><span>GEO (AI)</span></span><span class="vp-donut-legend-val" data-seo-cat-val="geo">0%</span></div>
            </div>
            <div class="vp-donut-popover" id="ed-seo-donut-pop" role="status" aria-live="polite">
              <div class="vp-donut-popover-title" id="ed-seo-pop-title"></div>
              <div class="vp-donut-popover-meta" id="ed-seo-pop-meta"></div>
              <div class="vp-donut-popover-desc" id="ed-seo-pop-desc"></div>
            </div>
          </div>

          <div class="vp-serp-box" id="seo-serp-preview">
            <div class="vp-serp-url" id="serp-url"></div>
            <div class="vp-serp-title" id="serp-title"></div>
            <div class="vp-serp-desc" id="serp-desc"></div>
          </div>
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.75rem;">
            <button type="button" class="btn btn-primary btn-sm" id="ed-open-snippet-modal" style="flex:1;justify-content:center;">${ICONS.edit} <span>${escapeHtml(_('ed_edit_snippet'))}</span></button>
            <button type="button" class="btn btn-sm" id="ed-open-schema-modal" style="flex:1;justify-content:center;">${ICONS.code} <span>${escapeHtml(_('ed_schema_btn'))}</span></button>
          </div>

          <div class="g-inserter-tabs" style="margin-top:0;">
            <button type="button" class="active" data-seo-subtab="general">Checklist &amp; Meta</button>
            <button type="button" data-seo-subtab="advanced">Advanced &amp; Redirect</button>
          </div>

          <div data-seo-subpanel="general">
            ${langs
              .map((l) => {
                const tr = transByLang[l] || {};
                return `<div class="insp-seo" data-insp-lang="${l}" style="display:${l === initialLang ? 'block' : 'none'};">
                  <div class="form-row">
                    <label style="display:flex;justify-content:space-between;align-items:center;"><span>${escapeHtml(_('ed_focus_keyword'))}${isMulti ? ` (${l.toUpperCase()})` : ''}</span><button type="button" class="row-act-btn ed-seo-autogen-btn" data-lang="${l}" data-tip="Auto-generate SEO title & description">Auto-generate</button></label>
                    <input type="text" name="focus_keyword_${l}" value="${escapeHtml(tr.focus_keyword || '')}" placeholder="e.g. edge cms">
                  </div>
                  <div class="form-row">
                    <label style="display:flex;justify-content:space-between;align-items:center;"><span>${escapeHtml(_('meta_title'))}${isMulti ? ` (${l.toUpperCase()})` : ''}</span><span class="badge" data-seo-title-len="${l}">0/60</span></label>
                    <input type="text" name="seo_title_${l}" value="${escapeHtml(tr.seo_title || '')}">
                    <div class="vp-seg-bar" data-seo-title-bar="${l}"><span></span><span></span><span></span><span></span><span></span></div>
                  </div>
                  <div class="form-row">
                    <label style="display:flex;justify-content:space-between;align-items:center;"><span>${escapeHtml(_('meta_description'))}${isMulti ? ` (${l.toUpperCase()})` : ''}</span><span class="badge" data-seo-desc-len="${l}">0/160</span></label>
                    <textarea name="seo_description_${l}" rows="3">${escapeHtml(tr.seo_description || '')}</textarea>
                    <div class="vp-seg-bar" data-seo-desc-bar="${l}"><span></span><span></span><span></span><span></span><span></span></div>
                  </div>
                  ${(() => {
                    const st = VALID_SCHEMA_TYPES.includes(tr.schema_type) ? tr.schema_type : 'Article';
                    let sd = {};
                    try { sd = tr.schema_data_json ? JSON.parse(tr.schema_data_json) : {}; } catch {}
                    const faqVal = sd.faq_text || (Array.isArray(sd.faqs) ? sd.faqs.map((f) => `${f.q} | ${f.a}`).join('\n') : '');
                    return `
                  <div class="form-row">
                    <label>${escapeHtml(_('schema_type_label'))}${isMulti ? ` (${l.toUpperCase()})` : ''}</label>
                    <select name="schema_type_${l}" class="vp-schema-type-select" data-lang="${l}">
                      ${VALID_SCHEMA_TYPES.map((tp) => `<option value="${escapeHtml(tp)}" ${st === tp ? 'selected' : ''}>${escapeHtml(tp)}</option>`).join('')}
                    </select>
                  </div>
                  <div class="vp-schema-fields" data-schema-panel="${l}" data-schema-for="FAQPage" style="display:${st === 'FAQPage' ? 'block' : 'none'};">
                    <div class="form-row"><label>${escapeHtml(_('schema_faq_label'))}</label><textarea name="schema_faq_text_${l}" rows="3" placeholder="What is Vyplo? | A zero-dependency Edge CMS.">${escapeHtml(faqVal)}</textarea></div>
                  </div>
                  <div class="vp-schema-fields" data-schema-panel="${l}" data-schema-for="Recipe" style="display:${st === 'Recipe' ? 'block' : 'none'};">
                    <div class="form-row"><label>${escapeHtml(_('schema_recipe_prep'))}</label><input type="text" name="schema_prep_time_${l}" value="${escapeHtml(sd.prep_time || '')}" placeholder="PT15M"></div>
                    <div class="form-row"><label>Cook Time (ISO 8601)</label><input type="text" name="schema_cook_time_${l}" value="${escapeHtml(sd.cook_time || '')}" placeholder="PT30M"></div>
                    <div class="form-row"><label>Yield</label><input type="text" name="schema_recipe_yield_${l}" value="${escapeHtml(sd.recipe_yield || '')}" placeholder="4 servings"></div>
                    <div class="form-row"><label>Ingredients (1 per line)</label><textarea name="schema_ingredients_text_${l}" rows="3">${escapeHtml(sd.ingredients_text || '')}</textarea></div>
                    <div class="form-row"><label>${escapeHtml(_('schema_steps_label'))}</label><textarea name="schema_recipe_steps_text_${l}" rows="3">${escapeHtml(sd.steps_text || '')}</textarea></div>
                  </div>
                  <div class="vp-schema-fields" data-schema-panel="${l}" data-schema-for="HowTo" style="display:${st === 'HowTo' ? 'block' : 'none'};">
                    <div class="form-row"><label>Total Time (ISO 8601)</label><input type="text" name="schema_total_time_${l}" value="${escapeHtml(sd.total_time || '')}" placeholder="PT20M"></div>
                    <div class="form-row"><label>${escapeHtml(_('schema_steps_label'))}</label><textarea name="schema_howto_steps_text_${l}" rows="3">${escapeHtml(sd.steps_text || '')}</textarea></div>
                  </div>
                  <div class="vp-schema-fields" data-schema-panel="${l}" data-schema-for="Custom" style="display:${st === 'Custom' ? 'block' : 'none'};">
                    <div class="form-row">
                      <label>Custom JSON-LD</label>
                      <textarea name="schema_custom_json_${l}" rows="4" style="font-family:monospace;font-size:12px;" placeholder='{"@context":"https://schema.org","@type":"Product","name":"..."}'>${escapeHtml(sd.custom_json || '')}</textarea>
                      <div class="vp-schema-err" data-schema-err="${escapeHtml(l)}" style="display:none;color:var(--vp-danger);font-size:0.76rem;margin-top:0.25rem;" role="alert"></div>
                    </div>
                  </div>
                  ${Array.isArray(sd.extra_schemas) && sd.extra_schemas.length ? `<div style="font-size:11.5px;color:var(--vp-accent);margin-bottom:0.45rem;">+${sd.extra_schemas.length} preserved multi-schema node${sd.extra_schemas.length > 1 ? 's' : ''} (${escapeHtml(sd.extra_schemas.map((n) => (Array.isArray(n?.['@type']) ? n['@type'][0] : n?.['@type']) || 'Schema').join(', '))})</div>` : ''}
                  <div class="form-row" style="margin-bottom:0.55rem;">
                    <label style="display:inline-flex;align-items:center;gap:0.4rem;font-weight:400;font-size:0.78rem;cursor:pointer;">
                      <input type="checkbox" name="schema_disable_auto_faq_${l}" value="1" ${sd.disable_auto_faq ? 'checked' : ''} style="width:auto;">
                      <span>Disable auto-FAQ detection on this entry</span>
                    </label>
                  </div>
                  <input type="hidden" name="schema_extra_json_${l}" value="${escapeHtml(JSON.stringify(sd))}">`;
                  })()}
                </div>`;
              })
              .join('')}
            <div id="seo-links-summary" style="font-size:11.5px;color:var(--vp-muted);margin-bottom:0.5rem;"></div>
            <div id="seo-checklist"></div>
          </div>

          <div data-seo-subpanel="advanced" style="display:none;">
            ${langs
              .map((l) => {
                const tr = transByLang[l] || {};
                return `<div class="insp-seo-adv" data-insp-lang="${l}" style="display:${l === initialLang ? 'block' : 'none'};">
                  <div class="form-row"><label>${escapeHtml(_('canonical_url'))}${isMulti ? ` (${l.toUpperCase()})` : ''}</label><input type="text" name="canonical_url_${l}" value="${escapeHtml(tr.canonical_url || '')}" placeholder="/${l}/..."></div>
                  <div class="form-row">
                    <label>Robots Meta</label>
                    <div class="vp-grid-2-sm gap-xs" style="font-size:0.78rem;">
                      <label style="font-weight:400;"><input type="checkbox" name="robots_index_${l}" value="1" ${tr.robots_index !== 0 ? 'checked' : ''} style="width:auto;"> Index</label>
                      <label style="font-weight:400;"><input type="checkbox" name="robots_follow_${l}" value="1" ${tr.robots_follow !== 0 ? 'checked' : ''} style="width:auto;"> Follow</label>
                      <label style="font-weight:400;"><input type="checkbox" name="robots_noimageindex_${l}" value="1" ${tr.robots_noimageindex === 1 ? 'checked' : ''} style="width:auto;"> No Image Index</label>
                    </div>
                  </div>
                </div>`;
              })
              .join('')}
            <div class="form-row vp-grid-2-sm gap-xs" style="font-size:0.78rem;">
              <label style="font-weight:400;"><input type="checkbox" name="adv_noarchive" value="1" ${advRobots.noarchive ? 'checked' : ''} style="width:auto;"> No Archive</label>
              <label style="font-weight:400;"><input type="checkbox" name="adv_nosnippet" value="1" ${advRobots.nosnippet ? 'checked' : ''} style="width:auto;"> No Snippet</label>
            </div>
            <div class="vp-grid-2-sm gap-sm">
              <div class="form-row"><label>Max Snippet</label><input type="number" name="adv_max_snippet" value="${Number.isFinite(Number(advRobots.max_snippet)) ? Number(advRobots.max_snippet) : -1}" min="-1" max="500"></div>
              <div class="form-row"><label>Max Video Preview</label><input type="number" name="adv_max_video_preview" value="${Number.isFinite(Number(advRobots.max_video_preview)) ? Number(advRobots.max_video_preview) : -1}" min="-1" max="600"></div>
            </div>
            <div class="form-row">
              <label>Max Image Preview</label>
              <select name="adv_max_image_preview">
                <option value="large" ${(!advRobots.max_image_preview || advRobots.max_image_preview === 'large') ? 'selected' : ''}>Large</option>
                <option value="standard" ${advRobots.max_image_preview === 'standard' ? 'selected' : ''}>Standard</option>
                <option value="none" ${advRobots.max_image_preview === 'none' ? 'selected' : ''}>None</option>
              </select>
            </div>
            ${isEditorOrAdmin ? `<hr style="border:none;border-top:1px solid var(--vp-border);margin:0.8rem 0;">
            <div class="form-row">
              <label style="display:flex;align-items:center;justify-content:space-between;font-weight:600;color:var(--vp-text);">
                <span>Inline Redirect</span>
                <span class="vp-switch"><input type="checkbox" name="inline_redirect_enabled" id="ed-inline-redir-toggle" value="1" ${inlineRedir.enabled ? 'checked' : ''}><span class="vp-switch-track"></span></span>
              </label>
            </div>
            <div id="ed-inline-redir-fields" style="display:${inlineRedir.enabled ? 'block' : 'none'};">
              <div class="form-row">
                <label>Redirection Type</label>
                <select name="inline_redirect_code" id="ed-inline-redir-code">
                  <option value="301" ${Number(inlineRedir.status_code || 301) === 301 ? 'selected' : ''}>301 Permanent Move</option>
                  <option value="302" ${Number(inlineRedir.status_code) === 302 ? 'selected' : ''}>302 Temporary Move</option>
                  <option value="307" ${Number(inlineRedir.status_code) === 307 ? 'selected' : ''}>307 Temporary Redirect</option>
                  <option value="410" ${Number(inlineRedir.status_code) === 410 ? 'selected' : ''}>410 Content Deleted</option>
                  <option value="451" ${Number(inlineRedir.status_code) === 451 ? 'selected' : ''}>451 Unavailable For Legal Reasons</option>
                </select>
              </div>
              <div class="form-row">
                <label>Destination URL (for 301/302/307)</label>
                <input type="text" name="inline_redirect_url" value="${escapeHtml(inlineRedir.to_path || '')}" placeholder="/en/new-url or https://...">
              </div>
            </div>` : ''}
          </div>
        </div>

        <div data-insp-panel="revisions" style="display:none;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.65rem;">
            <strong style="font-size:12px;">${escapeHtml(_('ed_revisions_tab'))}</strong>
            <button type="button" class="btn btn-sm ed-icon-btn" id="ed-revisions-refresh" data-tip="Refresh revisions">${ICONS.refresh}</button>
          </div>
          <div id="ed-revisions-list" style="font-size:12px;color:var(--vp-muted);">${escapeHtml(entry?.id ? _('ed_loading') : _('ed_save_first_revisions'))}</div>
        </div>

        <div data-insp-panel="api" style="display:none;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.65rem;">
            <label style="display:inline-flex;align-items:center;gap:0.35rem;font-size:0.78rem;margin:0;cursor:pointer;">
              <input type="checkbox" id="ed-api-blocks-toggle" style="width:auto;"> <span>?format=blocks</span>
            </label>
            <div style="display:flex;gap:0.3rem;">
              <button type="button" class="btn btn-sm" id="ed-api-copy-json" data-tip="Copy JSON">${ICONS.copy} <span>JSON</span></button>
              <button type="button" class="btn btn-sm" id="ed-api-copy-curl" data-tip="Copy cURL command">cURL</button>
              <button type="button" class="btn btn-sm ed-icon-btn" id="ed-api-refresh" data-tip="Refresh">${ICONS.refresh}</button>
            </div>
          </div>
          <div id="ed-api-endpoint-url" style="font-size:0.74rem;color:var(--vp-muted);margin-bottom:0.45rem;word-break:break-all;"></div>
          <pre class="vp-api-pre" id="ed-api-json-pre">${escapeHtml(entry?.id ? 'Click API tab or Refresh to inspect live JSON response...' : 'Save this entry first to inspect its live REST API v1 JSON payload.')}</pre>
        </div>
      </aside>
    </div>
  </div>
</form>

<!-- Rank Math-Style Preview Snippet & Social Editor Modal -->
<div class="modal-backdrop" id="ed-snippet-modal">
  <div class="modal-box" style="max-width:720px;">
    <div class="vp-toolbar" style="margin-bottom:0.65rem;">
      <h3 style="margin:0;font-weight:600;">Preview Snippet &amp; Social Editor</h3>
      <button type="button" class="btn btn-sm ed-icon-btn" id="ed-snippet-close" aria-label="Close">${ICONS.x}</button>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.85rem;">
      <div class="vp-subtabs" style="margin:0;border:none;">
        <a href="#" class="active" data-snip-tab="general">General SERP</a>
        <a href="#" data-snip-tab="social">Social (OG &amp; X)</a>
      </div>
      <div style="display:flex;align-items:center;gap:0.4rem;">
        <button type="button" class="btn btn-sm" id="ed-snip-autogen-btn">Auto-generate</button>
        <div class="vp-vp-group" role="group" aria-label="SERP device">
          <button type="button" class="active" data-snip-dev="desktop" data-tip="Desktop SERP">${ICONS.desktop}</button>
          <button type="button" data-snip-dev="mobile" data-tip="Mobile SERP">${ICONS.mobile}</button>
        </div>
      </div>
    </div>
    <div data-snip-panel="general">
      <div class="vp-serp-box" id="ed-snip-serp-box" style="padding:0.9rem 1.05rem;">
        <div class="vp-serp-url" id="ed-snip-url"></div>
        <div class="vp-serp-title" id="ed-snip-title" style="font-size:1.05rem;"></div>
        <div class="vp-serp-desc" id="ed-snip-desc" style="font-size:0.82rem;"></div>
      </div>
      <div class="form-row">
        <label style="display:flex;justify-content:space-between;"><span>SEO Title</span><span id="ed-snip-title-metrics" style="font-variant-numeric:tabular-nums;">0 / 60 (0px / 580px)</span></label>
        <input type="text" id="ed-snip-title-in">
        <div class="vp-seg-bar" id="ed-snip-title-bar"><span></span><span></span><span></span><span></span><span></span></div>
      </div>
      <div class="form-row">
        <label style="display:flex;justify-content:space-between;"><span>Permalink / Slug</span><span id="ed-snip-slug-metrics" style="font-variant-numeric:tabular-nums;">0 / 75</span></label>
        <input type="text" id="ed-snip-slug-in">
        <div class="vp-seg-bar" id="ed-snip-slug-bar"><span></span><span></span><span></span><span></span><span></span></div>
      </div>
      <div class="form-row">
        <label style="display:flex;justify-content:space-between;"><span>Meta Description</span><span id="ed-snip-desc-metrics" style="font-variant-numeric:tabular-nums;">0 / 160 (0px / 920px)</span></label>
        <textarea id="ed-snip-desc-in" rows="3"></textarea>
        <div class="vp-seg-bar" id="ed-snip-desc-bar"><span></span><span></span><span></span><span></span><span></span></div>
      </div>
    </div>
    <div data-snip-panel="social" style="display:none;">
      <div class="vp-social-card-preview" style="margin:0 auto 0.85rem;">
        <img id="ed-soc-img" class="vp-social-card-img" src="${featured ? `/media/${encodeMediaUrlPath(featured.storage_key)}` : ''}" alt="" style="display:${featured ? 'block' : 'none'};">
        <div class="vp-social-card-body">
          <div style="font-size:0.72rem;text-transform:uppercase;color:var(--vp-muted);" id="ed-soc-host">${escapeHtml(siteUrl.replace(/^https?:\/\//, ''))}</div>
          <div style="font-weight:600;font-size:0.95rem;margin:0.18rem 0;" id="ed-soc-title"></div>
          <div style="font-size:0.8rem;color:var(--vp-muted);" id="ed-soc-desc"></div>
        </div>
      </div>
      <div style="font-size:0.78rem;color:var(--vp-muted);text-align:center;">OpenGraph &amp; X/Twitter Card automatically mirror your SEO Title, Meta Description, and Featured Image (or Global OG Fallback in SEO &amp; GEO Hub).</div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.85rem;">
      <button type="button" class="btn btn-primary btn-sm" id="ed-snippet-done">Apply &amp; Close</button>
    </div>
  </div>
</div>

<!-- Rank Math-Style 16-Type Schema Generator Modal -->
<div class="modal-backdrop" id="ed-schema-modal">
  <div class="modal-box" style="max-width:780px;">
    <div class="vp-toolbar" style="margin-bottom:0.65rem;">
      <h3 style="margin:0;font-weight:600;">Schema Generator (JSON-LD)</h3>
      <button type="button" class="btn btn-sm ed-icon-btn" id="ed-schema-close" aria-label="Close">${ICONS.x}</button>
    </div>
    <div style="display:flex;gap:0.5rem;align-items:center;margin-bottom:0.65rem;flex-wrap:wrap;">
      <input type="search" id="ed-schema-search" placeholder="Search 16+ schema types (Product, Event, FAQ, Recipe, JobPosting...)" style="flex:1;min-width:220px;">
      <button type="button" class="btn btn-sm" id="ed-schema-detect-btn" title="Scan article body for FAQ Q&amp;A or HowTo steps and pre-fill schema">Detect from Content</button>
      <button type="button" class="btn btn-sm" id="ed-schema-preview-toggle">Preview @graph</button>
    </div>
    <div id="ed-schema-preview-box" style="display:none;margin-bottom:0.75rem;">
      <pre class="vp-api-pre" id="ed-schema-preview-pre" style="max-height:220px;"></pre>
    </div>
    <div class="vp-schema-catalog" id="ed-schema-catalog">
      ${SCHEMA_CATALOG.map((item) => `<button type="button" class="vp-schema-tile" data-pick-schema="${escapeHtml(item.type)}"><strong>${escapeHtml(item.label)}</strong><span>${escapeHtml(item.description)}</span></button>`).join('')}
    </div>
  </div>
</div>

<div class="modal-backdrop" id="editor-media-modal">
  <div class="modal-box media-modal-box">
    <div class="media-modal-head">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;">
        <h3 id="ed-media-modal-title" style="margin:0;">${escapeHtml(_('ed_insert_media_title'))}</h3>
        <button type="button" class="btn btn-sm" id="close-ed-media">${escapeHtml(_('ed_close'))}</button>
      </div>
      <div class="vp-subtabs" style="margin:0.65rem 0 0;border-bottom:none;">
        <a href="#" class="active" data-media-tab="library">${escapeHtml(_('media_tab_library'))}</a>
        <a href="#" data-media-tab="upload">${escapeHtml(_('media_tab_upload'))}</a>
        <a href="#" data-media-tab="url">${escapeHtml(_('media_tab_url'))}</a>
      </div>
    </div>

    <div class="media-modal-body">
      <!-- Tab 1: Upload Files -->
      <div data-media-panel="upload" style="display:none;padding:1.5rem;overflow-y:auto;">
        <div class="vp-dropzone" id="ed-media-dropzone">
          <div style="font-size:15.5px;font-weight:700;margin-bottom:0.3rem;">${escapeHtml(_('drop_files_here'))}</div>
          <div style="font-size:12px;color:var(--vp-muted);margin-bottom:0.75rem;">${escapeHtml(_('or_text'))}</div>
          <button type="button" class="btn btn-primary" id="ed-media-select-btn">${ICONS.media} ${escapeHtml(_('select_files'))}</button>
          <input type="file" id="ed-media-file-input" multiple style="display:none;">
          <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.75rem;">${escapeHtml(_('max_upload_hint'))}</div>
          <div id="ed-media-upload-status" style="font-size:12.5px;margin-top:0.65rem;font-weight:600;"></div>
        </div>
      </div>

      <!-- Tab 2: Media Library -->
      <div data-media-panel="library" style="display:flex;flex-direction:column;flex:1;min-height:0;">
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;padding:0.65rem 1rem;border-bottom:1px solid var(--vp-border);background:var(--vp-surface-2);">
          <select id="ed-media-type-filter" style="width:auto;">
            <option value="">${escapeHtml(_('all_media_items'))}</option>
            <option value="image">${escapeHtml(_('images'))}</option>
            <option value="video">${escapeHtml(_('video_type'))}</option>
            <option value="audio">${escapeHtml(_('audio_type'))}</option>
            <option value="document">${escapeHtml(_('documents'))}</option>
          </select>
          <input type="text" id="ed-media-month-filter" placeholder="YYYY-MM" style="max-width:120px;">
          <input type="search" id="ed-media-search" placeholder="${escapeHtml(_('search_media'))}" style="flex:1;min-width:170px;max-width:280px;">
          <button type="button" class="btn btn-sm" id="ed-media-filter-btn">${escapeHtml(_('filter'))}</button>
        </div>
        <div class="media-lib-split">
          <div style="overflow-y:auto;padding:0.85rem;">
            <div id="ed-media-grid" class="media-grid">${escapeHtml(_('ed_loading'))}</div>
          </div>
          <div class="media-side-pane" id="ed-media-detail">
            <div id="ed-media-detail-empty" style="font-size:12.5px;color:var(--vp-muted);padding:1rem 0;">${escapeHtml(_('select_item_hint'))}</div>
            <div id="ed-media-detail-body" style="display:none;">
              <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--vp-muted);margin-bottom:0.5rem;">${escapeHtml(_('attachment_details'))}</div>
              <div id="ed-md-preview" style="margin-bottom:0.65rem;"></div>
              <div id="ed-md-meta" style="font-size:11.5px;color:var(--vp-muted);line-height:1.55;margin-bottom:0.55rem;"></div>
              <div style="display:flex;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.75rem;">
                <button type="button" class="btn btn-sm" id="ed-md-copy-url">${escapeHtml(_('copy_url'))}</button>
                <a id="ed-md-open-url" href="#" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${escapeHtml(_('open_original'))} ↗</a>
                <button type="button" class="btn btn-primary btn-sm" id="ed-md-edit-image-btn" style="display:none;">${escapeHtml(_('ie_crop_short'))}</button>
              </div>
              <div class="form-row"><label>${escapeHtml(_('alt_text'))}</label><input type="text" id="ed-md-alt"></div>
              <div class="form-row"><label>${escapeHtml(_('title_label'))}</label><input type="text" id="ed-md-title"></div>
              <div class="form-row"><label>${escapeHtml(_('caption'))}</label><textarea id="ed-md-caption" rows="2"></textarea></div>
              <div class="form-row" id="ed-md-align-wrap">
                <label>${escapeHtml(_('alignment_label'))}</label>
                <select id="ed-md-align">
                  <option value="none">${escapeHtml(_('align_none'))}</option>
                  <option value="center">${escapeHtml(_('align_center'))}</option>
                  <option value="left">${escapeHtml(_('align_left'))}</option>
                  <option value="right">${escapeHtml(_('align_right'))}</option>
                </select>
              </div>
              <div style="display:flex;gap:0.45rem;align-items:center;margin-bottom:0.75rem;">
                <button type="button" class="btn btn-sm" id="ed-md-save-meta">${escapeHtml(_('save_changes'))}</button>
                <span id="ed-md-save-status" style="font-size:11.5px;color:var(--vp-muted);"></span>
              </div>
              <div style="padding-top:0.65rem;border-top:1px solid var(--vp-border);">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--vp-muted);margin-bottom:0.35rem;">${escapeHtml(_('media_usage_heading'))}</div>
                <div id="ed-md-usage" class="usage-list" style="font-size:12px;color:var(--vp-muted);">—</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 3: Insert from URL -->
      <div data-media-panel="url" style="display:none;padding:1.25rem;overflow-y:auto;">
        <div class="split-2">
          <div>
            <div class="form-row" id="ed-url-kind-wrap">
              <label>${escapeHtml(_('url_media_kind'))}</label>
              <select id="ed-url-kind">
                <option value="image">${escapeHtml(_('url_kind_image'))}</option>
                <option value="video">${escapeHtml(_('url_kind_video'))}</option>
              </select>
            </div>
            <div class="form-row">
              <label>URL</label>
              <input type="url" id="ed-url-input" placeholder="${escapeHtml(_('import_url_placeholder'))}">
            </div>
            <div class="form-row">
              <label>${escapeHtml(_('alt_text'))}</label>
              <input type="text" id="ed-url-alt">
            </div>
            <div class="form-row">
              <label>${escapeHtml(_('caption'))}</label>
              <input type="text" id="ed-url-caption">
            </div>
            <div class="form-row" id="ed-url-align-wrap">
              <label>${escapeHtml(_('alignment_label'))}</label>
              <select id="ed-url-align">
                <option value="none">${escapeHtml(_('align_none'))}</option>
                <option value="center">${escapeHtml(_('align_center'))}</option>
                <option value="left">${escapeHtml(_('align_left'))}</option>
                <option value="right">${escapeHtml(_('align_right'))}</option>
              </select>
            </div>
            <div class="form-row" id="ed-url-import-wrap">
              <label style="font-weight:500;"><input type="checkbox" id="ed-url-import-local" value="1" style="width:auto;"> ${escapeHtml(_('import_into_library'))}</label>
            </div>
            <div id="ed-url-status" style="font-size:12.5px;margin-top:0.35rem;font-weight:600;"></div>
          </div>
          <div>
            <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('preview_label'))}</div>
            <div id="ed-url-preview" style="min-height:180px;border:1px dashed var(--vp-border);border-radius:10px;display:flex;align-items:center;justify-content:center;padding:0.75rem;background:var(--vp-surface-2);color:var(--vp-muted);font-size:12.5px;">—</div>
          </div>
        </div>
      </div>
    </div>

    <div class="media-modal-foot">
      <div id="ed-media-foot-info" style="font-size:12.5px;color:var(--vp-muted);"></div>
      <button type="button" class="btn btn-primary" id="ed-media-confirm-btn" disabled>${escapeHtml(_('insert_into_post'))}</button>
    </div>
  </div>
</div>

<!-- Vyplo Forms Picker Modal -->
<div class="modal-backdrop" id="ed-form-picker-modal">
  <div class="modal-box" style="max-width:560px;">
    <div class="vp-toolbar" style="margin-bottom:0.65rem;">
      <h3 style="margin:0;font-weight:600;display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.form}<span>Insert Vyplo Form</span></h3>
      <button type="button" class="btn btn-sm ed-icon-btn" id="ed-form-picker-close" aria-label="Close">${ICONS.x}</button>
    </div>
    <p style="margin:0 0 0.75rem;font-size:0.82rem;color:var(--vp-muted);">Select a form to embed natively via <code>[vyplo-form]</code>. <a href="/admin/forms" target="_blank" rel="noopener noreferrer">${escapeHtml(_('fb_your_forms'))} <span class="vp-dir-flip" style="display:inline-block;">&rarr;</span></a></p>
    <div id="ed-form-picker-list" style="display:flex;flex-direction:column;gap:0.5rem;max-height:55vh;overflow-y:auto;">
      <div style="font-size:0.82rem;color:var(--vp-muted);padding:0.75rem;text-align:center;">Loading forms…</div>
    </div>
  </div>
</div>`;
}

function userInitials(name) {
  const parts = String(name || 'U').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || 'U') + (parts[1]?.[0] || parts[0]?.[1] || '')).toUpperCase();
}

export function renderUsersView({ users, currentUserId = 0, q = '', roleFilter = '', siteConfig = {} }) {
  const lang = getAdminLang(siteConfig);
  const _ = (key) => t(lang, key);
  const roleBadge = (r) => (r === 'admin' ? 'badge-bad' : r === 'editor' ? 'badge-ok' : r === 'author' ? 'badge-warn' : '');
  return `
<div class="vp-toolbar" style="margin-bottom:0.85rem;">
  <form method="GET" action="/admin/users" style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;margin:0;">
    <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(_('usr_search'))}" style="min-width:220px;">
    <select name="role" style="width:auto;">
      <option value="">${escapeHtml(_('usr_all_roles'))}</option>
      <option value="admin" ${roleFilter === 'admin' ? 'selected' : ''}>Administrator</option>
      <option value="editor" ${roleFilter === 'editor' ? 'selected' : ''}>Editor</option>
      <option value="author" ${roleFilter === 'author' ? 'selected' : ''}>Author</option>
      <option value="contributor" ${roleFilter === 'contributor' ? 'selected' : ''}>Contributor</option>
      <option value="subscriber" ${roleFilter === 'subscriber' ? 'selected' : ''}>Subscriber</option>
    </select>
    <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
  </form>
  <button type="button" class="btn btn-primary" id="open-invite-user-btn">${escapeHtml(_('usr_invite_btn'))}</button>
</div>

<div class="vp-table-scroll">
<table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('user'))}</th>
      <th>${escapeHtml(_('role'))}</th>
      <th>${escapeHtml(_('status'))}</th>
      <th>${escapeHtml(_('last_login'))}</th>
      <th>${escapeHtml(_('usr_tokens'))}</th>
    </tr>
  </thead>
  <tbody>
    ${users
      .map((u) => {
        const isActive = u.is_active !== 0;
        const payload = escapeHtml(
          JSON.stringify({
            id: u.id,
            username: u.username,
            display_name: u.display_name,
            email: u.email,
            role: u.role,
            is_active: isActive ? 1 : 0,
            last_login: u.last_login || '',
            created_at: u.created_at || '',
            token_count: Number(u.token_count || 0),
            bio: u.bio || '',
            website: u.website || '',
            location: u.location || '',
            is_self: Number(u.id) === Number(currentUserId),
          })
        );
        const subMeta = [u.location, u.bio].filter(Boolean).join(' · ');
        return `<tr class="user-row-trigger" data-user='${payload}' style="cursor:pointer;">
      <td>
        <div style="display:flex;align-items:center;gap:0.65rem;">
          <span class="vp-avatar">${escapeHtml(userInitials(u.display_name || u.username))}</span>
          <div>
            <strong>${escapeHtml(u.display_name || u.username)}</strong>
            <div style="font-size:12px;color:var(--vp-muted);">${escapeHtml(u.email)} · @${escapeHtml(u.username)}</div>
            ${subMeta ? `<div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.15rem;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(subMeta)}</div>` : ''}
          </div>
        </div>
      </td>
      <td><span class="badge ${roleBadge(u.role)}">${escapeHtml(u.role)}</span></td>
      <td><span class="badge ${isActive ? 'badge-ok' : 'badge-warn'}">${escapeHtml(isActive ? _('usr_status_active') : _('usr_status_disabled'))}</span></td>
      <td style="font-size:12.5px;color:var(--vp-muted);">${escapeHtml(u.last_login || _('never'))}</td>
      <td>${Number(u.token_count || 0)}</td>
    </tr>`;
      })
      .join('')}
  </tbody>
</table>
</div>

<!-- Invite / Create User Modal -->
<div class="modal-backdrop" id="invite-user-modal">
  <div class="modal-box" style="max-width:460px;">
    <div class="vp-toolbar">
      <h3 style="margin:0;">${escapeHtml(_('create_user'))}</h3>
      <button type="button" class="btn btn-sm" id="close-invite-user-modal">${escapeHtml(_('ed_close'))}</button>
    </div>
    <form method="POST" action="/api/admin/users/create">
      <div class="form-row"><label>${escapeHtml(_('username'))} *</label><input type="text" name="username" required></div>
      <div class="form-row"><label>${escapeHtml(_('email'))} *</label><input type="email" name="email" required></div>
      <div class="form-row"><label>${escapeHtml(_('display_name'))} *</label><input type="text" name="display_name" required></div>
      <div class="form-row"><label>${escapeHtml(_('role'))}</label>
        <select name="role">
          <option value="editor">Editor</option>
          <option value="author">Author</option>
          <option value="contributor">Contributor</option>
          <option value="subscriber">Subscriber</option>
          <option value="admin">Administrator</option>
        </select>
      </div>
      <div class="form-row"><label>${escapeHtml(_('password'))} *</label><input type="password" name="password" required minlength="8" maxlength="128" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9 ]).{8,128}" title="8–128 chars: uppercase, lowercase, number, and symbol (e.g. . @ ! #)" autocomplete="new-password"><div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">8+ chars · A-Z · a-z · 0-9 · @ . ! #</div></div>
      <div style="display:flex;justify-content:flex-end;">
        <button type="submit" class="btn btn-primary">${escapeHtml(_('create_user'))}</button>
      </div>
    </form>
  </div>
</div>

<!-- Right Slide-Over Drawer: User Details Pro -->
<div class="vp-drawer-backdrop" id="user-drawer-backdrop">
  <div class="vp-drawer" role="dialog" aria-label="${escapeHtml(_('usr_details'))}">
    <div class="vp-drawer-head">
      <div style="display:flex;align-items:center;gap:0.6rem;">
        <span class="vp-avatar" id="ud-avatar">U</span>
        <div>
          <strong id="ud-head-name" style="font-size:15px;"></strong>
          <div id="ud-head-sub" style="font-size:11.5px;color:var(--vp-muted);"></div>
        </div>
      </div>
      <button type="button" class="btn btn-sm" id="close-user-drawer">✕</button>
    </div>
    <form id="user-drawer-form" style="display:flex;flex-direction:column;flex:1;min-height:0;">
      <div class="vp-drawer-body">
        <input type="hidden" id="ud-id">
        <div class="form-row"><label>${escapeHtml(_('display_name'))}</label><input type="text" id="ud-display-name" required></div>
        <div class="form-row"><label>${escapeHtml(_('email'))}</label><input type="email" id="ud-email" required></div>
        <div class="form-row">
          <label>${escapeHtml(_('role'))}</label>
          <select id="ud-role">
            <option value="admin">Administrator</option>
            <option value="editor">Editor</option>
            <option value="author">Author</option>
            <option value="contributor">Contributor</option>
            <option value="subscriber">Subscriber</option>
          </select>
        </div>
        <div class="form-row"><label>${escapeHtml(_('usr_reset_pw'))}</label><input type="password" id="ud-new-pw" minlength="8" maxlength="128" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9 ]).{8,128}" title="8–128 chars: uppercase, lowercase, number, and symbol (e.g. . @ ! #)" autocomplete="new-password"><div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">8+ chars · A-Z · a-z · 0-9 · @ . ! #</div></div>
        <div style="padding:0.75rem;border:1px solid var(--vp-border);border-radius:8px;background:var(--vp-surface-2);font-size:12px;line-height:1.7;color:var(--vp-muted);">
          <div style="font-weight:700;color:var(--vp-text);margin-bottom:0.25rem;">${escapeHtml(_('usr_account_info'))}</div>
          <div>Status: <span id="ud-status-badge" class="badge"></span></div>
          <div>Created: <span id="ud-created"></span></div>
          <div>Last Login: <span id="ud-last-login"></span></div>
          <div>API Tokens: <span id="ud-tokens"></span></div>
        </div>
        <div id="ud-status-msg" style="font-size:12px;margin-top:0.65rem;"></div>
      </div>
      <div class="vp-drawer-foot">
        <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
        <button type="button" class="btn btn-danger" id="ud-toggle-btn">${escapeHtml(_('usr_disable'))}</button>
      </div>
    </form>
  </div>
</div>`;
}

export function renderProfileView({
  user,
  tokens,
  newToken = '',
  siteConfig = {},
  passkeys = [],
  totpStatus = { enabled: false, recoveryCount: 0 },
  sessions = [],
}) {
  const lang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(lang, key, vars);
  const schemes = [
    { id: 'obsidian', name: 'Obsidian Indigo', colors: ['#09090b', '#6366f1', '#f8fafc'] },
    { id: 'emerald', name: 'Emerald Forest', colors: ['#061311', '#10b981', '#ecfdf5'] },
    { id: 'midnight', name: 'Midnight Blue', colors: ['#0b1120', '#3b82f6', '#eff6ff'] },
    { id: 'gold', name: 'Amber Gold', colors: ['#14110f', '#b45309', '#fffbeb'] },
    { id: 'rose', name: 'Crimson Rose', colors: ['#160b10', '#e11d48', '#fff1f2'] },
    { id: 'slate', name: 'Classic Slate', colors: ['#1e293b', '#0f172a', '#f1f5f9'] },
  ];
  const describeUa = (ua) => {
    const s = String(ua || '');
    if (!s) return _('sec_unknown_device');
    const browser = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'Browser';
    const os = /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iOS' : /Linux/.test(s) ? 'Linux' : '';
    return os ? `${browser} · ${os}` : browser;
  };
  return `
<div class="split-2">
  <div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('profile_settings'))}</h3>
    <form method="POST" action="/api/admin/profile/save">
      <div class="form-row"><label>${escapeHtml(_('display_name'))}</label><input type="text" name="display_name" value="${escapeHtml(user.display_name)}" required></div>
      <div class="form-row">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
          <label for="profile-bio" style="margin:0;">Author Bio</label>
          <span id="profile-bio-count" style="font-size:0.74rem;color:var(--vp-muted);">${(user.bio || '').length}/200</span>
        </div>
        <textarea name="bio" id="profile-bio" rows="3" maxlength="200" placeholder="Short author bio shown on posts...">${escapeHtml(user.bio || '')}</textarea>
      </div>
      <div class="split-2-even">
        <div class="form-row"><label for="profile-website">Website</label><input type="url" id="profile-website" name="website" value="${escapeHtml(user.website || '')}" placeholder="https://..."></div>
        <div class="form-row"><label for="profile-location">Location</label><input type="text" id="profile-location" name="location" value="${escapeHtml(user.location || '')}" placeholder="e.g. Paris, France" maxlength="100"></div>
      </div>
      <div class="form-row">
        <label>${escapeHtml(_('color_scheme'))}</label>
        <div class="vp-scheme-grid">
          ${schemes
            .map(
              (s) => `<label style="display:flex;align-items:center;gap:0.5rem;padding:0.5rem;border:1px solid var(--vp-border);border-radius:8px;cursor:pointer;">
            <input type="radio" name="color_scheme" value="${s.id}" ${(user.color_scheme || 'emerald') === s.id ? 'checked' : ''} style="width:auto;">
            <span>${s.name}</span>
            <span style="display:inline-flex;margin-inline-start:auto;">${s.colors.map((c) => `<span style="width:12px;height:12px;background:${c};display:inline-block;"></span>`).join('')}</span>
          </label>`
            )
            .join('')}
        </div>
      </div>
      <div class="form-row"><label>${escapeHtml(_('sec_current_pw_label'))}</label><input type="password" name="current_password" autocomplete="current-password"></div>
      <div class="form-row"><label>${escapeHtml(_('new_password_opt'))}</label><input type="password" name="new_password" minlength="8" maxlength="128" pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9 ]).{8,128}" title="8–128 chars: uppercase, lowercase, number, and symbol (e.g. . @ ! #)" autocomplete="new-password"><div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">8+ chars · A-Z · a-z · 0-9 · @ . ! #</div></div>
      <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
    </form>
  </div>

  ${['admin', 'editor', 'author'].includes(user?.role) ? `<div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('api_tokens'))}</h3>
    <p style="font-size:12.5px;color:var(--vp-muted);"><code>/api/v1/</code> · <code>/mcp</code></p>
    ${newToken ? `<div class="vp-card" style="background:var(--vp-accent-soft);border-color:var(--vp-accent);margin-bottom:1rem;">
      <div style="font-weight:600;margin-bottom:0.55rem;">${escapeHtml(_('copy_token_warn'))}</div>
      <div style="display:flex;align-items:center;gap:0.65rem;padding:0.6rem 0.8rem;border-radius:8px;background:var(--vp-surface);border:1px solid var(--vp-border);direction:ltr;">
        <code id="vp-new-api-token" style="flex:1;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13.5px;word-break:break-all;user-select:all;background:transparent;padding:0;color:var(--vp-text);">${escapeHtml(newToken)}</code>
        <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="vp-new-api-token" data-tip="${escapeHtml(_('sec_copy_secret'))}" aria-label="${escapeHtml(_('sec_copy_secret'))}" style="display:inline-flex;align-items:center;gap:0.35rem;flex-shrink:0;white-space:nowrap;">${ICONS.copy}<span class="vp-copy-lbl">${escapeHtml(_('sec_copy_secret'))}</span></button>
      </div>
    </div>` : ''}
    <form method="POST" action="/api/admin/tokens/create" style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:1rem;">
      <input type="text" name="name" placeholder="${escapeHtml(_('token_name'))}" style="flex:1;min-width:150px;" required>
      <input type="password" name="current_password" placeholder="${escapeHtml(_('sec_current_pw_ph'))}" autocomplete="current-password" required style="flex:1;min-width:150px;">
      <button type="submit" class="btn btn-primary">${escapeHtml(_('generate_token'))}</button>
    </form>
    <div class="vp-table-scroll">
    <table class="vp-table" style="box-shadow:none;">
      <thead><tr><th>${escapeHtml(_('name'))}</th><th>${escapeHtml(_('token_prefix'))}</th><th>${escapeHtml(_('last_used'))}</th><th>${escapeHtml(_('actions'))}</th></tr></thead>
      <tbody>
        ${tokens
          .map(
            (tok) => `<tr>
          <td><strong>${escapeHtml(tok.name)}</strong></td>
          <td><code>${escapeHtml(tok.token_prefix)}</code></td>
          <td>${escapeHtml(tok.last_used_at || _('never'))}</td>
          <td>
            <form method="POST" action="/api/admin/tokens/delete" style="margin:0;">
              <input type="hidden" name="id" value="${tok.id}">
              <button type="submit" class="btn btn-sm btn-danger">${escapeHtml(_('revoke'))}</button>
            </form>
          </td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table>
    </div>
  </div>` : ''}
</div>

<div class="split-2" style="margin-top:0.25rem;">
  <div class="vp-card" id="sec-passkeys-card">
    <div class="widget-head">
      <span>${escapeHtml(_('sec_passkeys_title'))}</span>
      <span class="badge ${passkeys.length ? 'badge-ok' : ''}">${passkeys.length}</span>
    </div>
    <p style="font-size:12.5px;color:var(--vp-muted);margin-top:0;">${escapeHtml(_('sec_passkeys_desc'))}</p>
    <div style="display:flex;gap:0.5rem;margin-bottom:0.85rem;flex-wrap:wrap;">
      <input type="text" id="passkey-name-input" placeholder="${escapeHtml(_('sec_passkey_name_ph'))}" maxlength="80" style="flex:1;min-width:150px;">
      <input type="password" id="passkey-current-pw" placeholder="${escapeHtml(_('sec_current_pw_ph'))}" autocomplete="current-password" required style="flex:1;min-width:150px;">
      <button type="button" id="passkey-register-btn" class="btn btn-primary">${escapeHtml(_('sec_passkey_add'))}</button>
    </div>
    <p id="passkey-reg-status" style="display:none;font-size:12px;margin:0 0 0.75rem;"></p>
    ${
      passkeys.length
        ? `<div class="vp-table-scroll"><table class="vp-table" style="box-shadow:none;">
            <thead><tr><th>${escapeHtml(_('name'))}</th><th>${escapeHtml(_('last_used'))}</th><th>${escapeHtml(_('actions'))}</th></tr></thead>
            <tbody>
              ${passkeys
                .map(
                  (pk) => `<tr>
                <td><strong>${escapeHtml(pk.name)}</strong><div style="font-size:11px;color:var(--vp-muted);">${pk.alg === -257 ? 'RS256' : 'ES256'} · ${escapeHtml(String(pk.created_at || '').slice(0, 10))}</div></td>
                <td>${escapeHtml(pk.last_used_at || _('never'))}</td>
                <td>
                  <form method="POST" action="/api/admin/profile/passkeys/delete" style="display:flex;gap:0.35rem;flex-wrap:wrap;align-items:center;margin:0;">
                    <input type="hidden" name="id" value="${pk.id}">
                    <input type="password" name="current_password" placeholder="${escapeHtml(_('sec_current_pw_ph'))}" autocomplete="current-password" required style="width:140px;min-width:110px;font-size:12px;padding:0.25rem 0.5rem;">
                    <button type="submit" class="btn btn-sm btn-danger">${escapeHtml(_('revoke'))}</button>
                  </form>
                </td>
              </tr>`
                )
                .join('')}
            </tbody>
          </table></div>`
        : `<p style="font-size:12.5px;color:var(--vp-muted);margin:0;">${escapeHtml(_('sec_passkeys_empty'))}</p>`
    }
  </div>

  <div class="vp-card" id="sec-totp-card" data-site-name="${escapeHtml(siteConfig?.site_name || 'Vyplo')}">
    <div class="widget-head">
      <span>${escapeHtml(_('sec_2fa_title'))}</span>
      <span id="totp-status-badge" data-lbl-enabled="${escapeHtml(_('sec_2fa_enabled'))}" class="badge ${totpStatus.enabled ? 'badge-ok' : 'badge-warn'}">${escapeHtml(totpStatus.enabled ? _('sec_2fa_enabled') : _('sec_2fa_disabled'))}</span>
    </div>
    <p style="font-size:12.5px;color:var(--vp-muted);margin-top:0;">${escapeHtml(_('sec_2fa_desc'))}</p>
    ${
      !totpStatus.enabled
        ? `
      <button type="button" id="totp-setup-btn" class="btn btn-primary">${escapeHtml(_('sec_2fa_setup_btn'))}</button>
      <div id="totp-setup-panel" style="display:none;margin-top:0.9rem;padding:1rem;background:var(--vp-surface-2);border:1px solid var(--vp-border);border-radius:10px;">
        <p style="margin:0 0 0.65rem;font-size:12.5px;font-weight:700;">${escapeHtml(_('sec_2fa_step1_qr'))}</p>
        <div style="display:flex;align-items:center;gap:1.1rem;flex-wrap:wrap;margin-bottom:0.85rem;">
          <img id="totp-qr-img" src="" alt="2FA QR Code" width="184" height="184" style="display:none;border-radius:10px;border:1px solid var(--vp-border);background:#fff;padding:6px;flex-shrink:0;">
          <div style="flex:1;min-width:190px;">
            <p style="margin:0 0 0.35rem;font-size:12px;color:var(--vp-muted);">${escapeHtml(_('sec_2fa_manual_key'))}</p>
            <code id="totp-secret-code" style="display:inline-block;font-size:13px;padding:0.42rem 0.65rem;background:var(--vp-surface);border:1px solid var(--vp-border);border-radius:6px;letter-spacing:0.08em;direction:ltr;word-break:break-all;margin-bottom:0.5rem;"></code>
            <div>
              <button type="button" id="totp-copy-secret" class="btn btn-sm" data-lbl-copied="${escapeHtml(_('ed_copied'))}">${escapeHtml(_('sec_copy_secret'))}</button>
            </div>
          </div>
        </div>
        <p style="margin:0 0 0.45rem;font-size:12.5px;font-weight:700;">${escapeHtml(_('sec_2fa_step2'))}</p>
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
          <input type="text" id="totp-enable-code" placeholder="123456" inputmode="numeric" maxlength="8" style="max-width:140px;direction:ltr;text-align:center;letter-spacing:0.15em;">
          <input type="password" id="totp-enable-pw" placeholder="${escapeHtml(_('sec_current_pw_ph'))}" autocomplete="current-password" required style="flex:1;min-width:150px;">
          <button type="button" id="totp-enable-btn" class="btn btn-primary">${escapeHtml(_('sec_2fa_confirm_btn'))}</button>
        </div>
      </div>`
        : `
      <p style="font-size:12.5px;margin:0 0 0.85rem;"><strong>${escapeHtml(_('sec_2fa_recovery_left', { n: totpStatus.recoveryCount }))}</strong></p>
      <div style="display:grid;gap:0.75rem;">
        <form id="totp-regen-form" style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;">
          <input type="password" id="totp-regen-pw" placeholder="${escapeHtml(_('sec_current_pw_ph'))}" autocomplete="current-password" required style="flex:1;min-width:160px;">
          <button type="submit" class="btn btn-sm">${escapeHtml(_('sec_2fa_regen_btn'))}</button>
        </form>
        <form method="POST" action="/api/admin/profile/totp/disable" style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;">
          <input type="password" name="current_password" placeholder="${escapeHtml(_('sec_current_pw_ph'))}" autocomplete="current-password" required style="flex:1;min-width:160px;">
          <button type="submit" class="btn btn-sm btn-danger">${escapeHtml(_('sec_2fa_disable_btn'))}</button>
        </form>
      </div>`
    }
    <p id="totp-status-msg" style="display:none;font-size:12px;margin:0.65rem 0 0;"></p>
    <div id="totp-recovery-box" style="display:none;margin-top:0.9rem;padding:0.9rem;background:var(--vp-accent-soft);border:1px solid var(--vp-accent);border-radius:9px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.65rem;flex-wrap:wrap;margin-bottom:0.55rem;">
        <strong>${escapeHtml(_('sec_2fa_recovery_warn'))}</strong>
        <div style="display:inline-flex;gap:0.4rem;flex-wrap:wrap;">
          <button type="button" id="totp-copy-codes-btn" class="btn btn-sm" data-lbl-copied="${escapeHtml(_('ed_copied'))}">
            <svg class="vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>${escapeHtml(_('sec_2fa_copy_codes'))}</span>
          </button>
          <button type="button" id="totp-download-codes-btn" class="btn btn-sm btn-primary">
            <svg class="vp-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>${escapeHtml(_('sec_2fa_download_codes'))}</span>
          </button>
        </div>
      </div>
      <div id="totp-recovery-grid" class="vp-recovery-grid"></div>
    </div>
  </div>
</div>

<div class="vp-card" id="sec-sessions-card">
  <div class="widget-head">
    <span>${escapeHtml(_('sec_sessions_title'))} (${sessions.length})</span>
    ${
      sessions.length > 1
        ? `<form method="POST" action="/api/admin/profile/sessions/revoke-others" style="margin:0;">
            <button type="submit" class="btn btn-sm btn-danger">${escapeHtml(_('sec_sessions_revoke_others'))}</button>
          </form>`
        : ''
    }
  </div>
  <div class="vp-table-scroll">
  <table class="vp-table" style="box-shadow:none;">
    <thead>
      <tr>
        <th>${escapeHtml(_('sec_session_device'))}</th>
        <th>${escapeHtml(_('sec_session_started'))}</th>
        <th>${escapeHtml(_('sec_session_expires'))}</th>
        <th>${escapeHtml(_('actions'))}</th>
      </tr>
    </thead>
    <tbody>
      ${sessions
        .map((sess) => {
          const isCurrent = sess.id === user.session_id;
          return `<tr>
            <td>
              <strong>${escapeHtml(describeUa(sess.user_agent))}</strong>
              ${isCurrent ? `<span class="badge badge-ok" style="margin-inline-start:0.4rem;">${escapeHtml(_('sec_session_current'))}</span>` : ''}
            </td>
            <td>${escapeHtml(String(sess.created_at || '').slice(0, 19))}</td>
            <td>${escapeHtml(String(sess.expires_at || '').slice(0, 19).replace('T', ' '))}</td>
            <td>
              <form method="POST" action="/api/admin/profile/sessions/revoke" style="margin:0;">
                <input type="hidden" name="id" value="${escapeHtml(sess.id)}">
                <button type="submit" class="btn btn-sm ${isCurrent ? '' : 'btn-danger'}">${escapeHtml(_('revoke'))}</button>
              </form>
            </td>
          </tr>`;
        })
        .join('')}
    </tbody>
  </table>
  </div>
</div>`;
}

export function renderSiteHealthView({ tab = 'status', checks = [], info = {}, siteConfig = {} }) {
  const lang = getAdminLang(siteConfig);
  const _ = (key) => t(lang, key);
  return `
<div class="vp-subtabs">
  <a href="/admin/health?tab=status" class="${tab === 'status' ? 'active' : ''}">${escapeHtml(_('health_status'))}</a>
  <a href="/admin/health?tab=info" class="${tab === 'info' ? 'active' : ''}">${escapeHtml(_('health_info'))}</a>
</div>
${
  tab === 'info'
    ? `<div class="vp-card"><div class="vp-table-scroll"><table class="vp-table" style="box-shadow:none;">
    <tbody>
      ${Object.entries(info).map(([k, v]) => `<tr><th style="width:220px;">${escapeHtml(k)}</th><td><code>${escapeHtml(String(v))}</code></td></tr>`).join('')}
    </tbody>
  </table></div></div>`
    : `<div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('title_health'))}</h3>
    ${checks
      .map(
        (c) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:0.75rem 0;border-bottom:1px solid var(--vp-border);">
      <div><strong>${escapeHtml(c.title)}</strong><div style="font-size:12.5px;color:var(--vp-muted);">${escapeHtml(c.detail)}</div></div>
      <span class="badge ${c.ok ? 'badge-ok' : 'badge-warn'}">${escapeHtml(c.category)}</span>
    </div>`
      )
      .join('')}
  </div>`
}`;
}

function renderGoogleApiSettingsCard({ googleStatus = null, _ }) {
  const isConnected = Boolean(googleStatus?.configured);
  const source = googleStatus?.source ? String(googleStatus.source).trim() : '';
  const clientEmail = googleStatus?.client_email ? String(googleStatus.client_email).trim() : '';
  const gscProperty = googleStatus?.gsc_property ? String(googleStatus.gsc_property).trim() : '';
  const ga4PropertyId = googleStatus?.ga4_property_id ? String(googleStatus.ga4_property_id).trim() : '';
  const rawIdx = Number(googleStatus?.gsc_account_index);
  const gscAccountIndex = Number.isFinite(rawIdx) ? Math.min(10, Math.max(0, Math.trunc(rawIdx))) : 0;
  const saPlaceholder = isConnected
    ? 'Leave blank to keep existing encrypted key'
    : 'Paste Service Account JSON...';
  return `<div class="vp-card" id="vp-google-api-card" style="max-width:740px;">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.chart} ${escapeHtml(_('google_api_title'))}</span>
    <span style="display:inline-flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
      <span class="badge ${isConnected ? 'badge-ok' : ''}">${escapeHtml(isConnected ? _('google_api_status_connected') : _('google_api_status_disconnected'))}</span>
      ${isConnected && source ? `<span class="badge" style="text-transform:uppercase;font-size:0.7rem;">${escapeHtml(source)}</span>` : ''}
    </span>
  </div>
  <p style="font-size:0.84rem;color:var(--vp-muted);margin:0 0 1rem;line-height:1.5;">${escapeHtml(_('google_api_desc'))}</p>
  ${
    clientEmail
      ? `<div style="background:var(--vp-accent-soft);border:1px solid var(--vp-border);border-radius:10px;padding:0.8rem 0.95rem;margin-bottom:1rem;">
    <div style="font-size:0.76rem;font-weight:600;color:var(--vp-text);margin-bottom:0.4rem;">${escapeHtml(_('google_api_sa_email'))}</div>
    <div style="display:flex;align-items:center;gap:0.6rem;padding:0.48rem 0.72rem;border-radius:8px;background:var(--vp-surface);border:1px solid var(--vp-border);direction:ltr;">
      <code style="flex:1;min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.82rem;word-break:break-all;user-select:all;background:transparent;padding:0;color:var(--vp-text);">${escapeHtml(clientEmail)}</code>
      <button type="button" class="btn btn-sm vp-btn vp-btn-sm" data-copy-text="${escapeHtml(clientEmail)}" data-lbl-copied="${escapeHtml(_('ed_copied'))}" style="flex-shrink:0;white-space:nowrap;">${ICONS.copy}<span class="vp-copy-lbl">Copy</span></button>
    </div>
    <div style="font-size:0.78rem;color:var(--vp-muted);margin-top:0.45rem;line-height:1.45;">${escapeHtml(_('google_api_setup_steps'))}</div>
  </div>`
      : ''
  }
  <form method="POST" action="/api/admin/google/save" enctype="multipart/form-data">
    <div class="form-row">
      <label for="vp-google-sa-file">${escapeHtml(_('google_api_sa_json'))}</label>
      <input id="vp-google-sa-file" type="file" name="sa_json_file" accept=".json,application/json">
    </div>
    <div class="form-row">
      <textarea id="vp-google-sa-json" name="sa_json" rows="4" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(saPlaceholder)}" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.8rem;direction:ltr;text-align:left;"></textarea>
    </div>
    <div class="form-row">
      <label for="vp-google-gsc-prop">${escapeHtml(_('google_api_gsc_prop'))}</label>
      <input id="vp-google-gsc-prop" type="text" name="gsc_property" value="${escapeHtml(gscProperty)}" placeholder="sc-domain:example.com or https://example.com/" style="direction:ltr;text-align:left;">
    </div>
    <div class="split-2-even">
      <div class="form-row">
        <label for="vp-google-ga4-prop">${escapeHtml(_('google_api_ga4_prop'))}</label>
        <input id="vp-google-ga4-prop" type="text" name="ga4_property_id" inputmode="numeric" value="${escapeHtml(ga4PropertyId)}" placeholder="123456789" style="direction:ltr;text-align:left;">
      </div>
      <div class="form-row">
        <label for="vp-google-gsc-idx">${escapeHtml(_('google_api_gsc_idx'))}</label>
        <input id="vp-google-gsc-idx" type="number" name="gsc_account_index" min="0" max="10" value="${gscAccountIndex}" style="direction:ltr;text-align:left;">
      </div>
    </div>
    <button type="submit" class="btn btn-primary">${escapeHtml(_('google_api_save'))}</button>
  </form>
  ${
    isConnected && source === 'db'
      ? `<div style="margin-top:0.9rem;padding-top:0.85rem;border-top:1px solid var(--vp-border);display:flex;justify-content:flex-end;">
    <form method="POST" action="/api/admin/google/disconnect" style="margin:0;">
      <button type="submit" class="btn btn-sm btn-danger">${escapeHtml(_('google_api_disconnect'))}</button>
    </form>
  </div>`
      : ''
  }
</div>`;
}

export function renderSettingsView({ tab = 'hub', siteConfig, seoGlobal, redirects, googleStatus = null }) {
  const lang = getAdminLang(siteConfig);
  const _ = (key) => t(lang, key);
  const adminLang = getAdminLang(siteConfig);
  const social = siteConfig?.social_links || {};
  return `
<div class="vp-subtabs">
  <a href="/admin/settings?tab=hub" class="${tab === 'hub' ? 'active' : ''}">${escapeHtml(_('tab_hub'))}</a>
  <a href="/admin/settings?tab=general" class="${tab === 'general' ? 'active' : ''}">${escapeHtml(_('tab_general'))}</a>
  <a href="/admin/settings?tab=social" class="${tab === 'social' ? 'active' : ''}">${escapeHtml(_('tab_social'))}</a>
  <a href="/admin/settings?tab=analytics" class="${tab === 'analytics' ? 'active' : ''}">${escapeHtml(_('tab_analytics'))}</a>
  <a href="/admin/settings?tab=reading" class="${tab === 'reading' ? 'active' : ''}">${escapeHtml(_('tab_reading'))}</a>
  <a href="/admin/settings?tab=security" class="${tab === 'security' ? 'active' : ''}">${escapeHtml(_('tab_security'))}</a>
  <a href="/admin/settings?tab=redirects" class="${tab === 'redirects' ? 'active' : ''}">${escapeHtml(_('tab_redirects'))}</a>
</div>

${
  tab === 'hub'
    ? `<div style="max-width:780px;">
  <div class="settings-hub-group">
    <h4>${escapeHtml(_('hub_site'))}</h4>
    <a href="/admin/settings?tab=general" class="settings-hub-card">
      <div><strong>${escapeHtml(_('tab_general'))}</strong><span>Site identity, tagline, languages, AI provider, and timezone</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/settings?tab=social" class="settings-hub-card">
      <div><strong>${escapeHtml(_('tab_social'))}</strong><span>Custom social media profile links &amp; icons</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/settings?tab=analytics" class="settings-hub-card">
      <div><strong>${escapeHtml(_('tab_analytics'))}</strong><span>GA4, Plausible, Google Search Console, Meta, TikTok &amp; Snapchat Pixels</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/settings?tab=reading" class="settings-hub-card">
      <div><strong>${escapeHtml(_('tab_reading'))}</strong><span>Posts per page and public feed reading preferences</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
  </div>
  <div class="settings-hub-group">
    <h4>${escapeHtml(_('hub_media_ops'))}</h4>
    <a href="/admin/media" class="settings-hub-card">
      <div><strong>${escapeHtml(_('nav_media_library'))}</strong><span>Manage uploaded files, remote imports, and media usage tracking</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/redirects" class="settings-hub-card">
      <div><strong>${escapeHtml(_('title_redirects'))}</strong><span>Manage 301/302/307/308 pattern rules, auto-redirects, and 404 errors</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/menus" class="settings-hub-card">
      <div><strong>${escapeHtml(_('title_menus'))} &amp; ${escapeHtml(_('title_widgets'))}</strong><span>Configure site navigation menus and drag-and-drop widget areas</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
  </div>
  <div class="settings-hub-group">
    <h4>${escapeHtml(_('hub_security_access'))}</h4>
    <a href="/admin/settings?tab=security" class="settings-hub-card">
      <div><strong>${escapeHtml(_('tab_security'))}</strong><span>Search indexing, robots.txt, and secret admin login URL</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/users" class="settings-hub-card">
      <div><strong>${escapeHtml(_('title_users'))}</strong><span>Manage team roles, account status, and password resets</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/profile" class="settings-hub-card">
      <div><strong>${escapeHtml(_('api_tokens'))}</strong><span>Create and revoke personal Bearer tokens for REST API v1 &amp; MCP</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
  </div>
  <div class="settings-hub-group">
    <h4>${escapeHtml(_('hub_integrations'))}</h4>
    <a href="/admin/content-types" class="settings-hub-card">
      <div><strong>${escapeHtml(_('title_content_types'))}</strong><span>Create custom dynamic collections with typed fields and REST API v1</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/connectors?tab=llms" class="settings-hub-card">
      <div><strong>${escapeHtml(_('nav_ai_connectors'))}</strong><span>Configure Gemini, OpenAI, Anthropic, Groq, Ollama &amp; signed Webhooks</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
    <a href="/admin/import?tab=backup" class="settings-hub-card">
      <div><strong>${escapeHtml(_('title_import'))}</strong><span>Import WordPress WXR (.xml) or export/restore secret-free JSON backups</span></div>
      <span class="vp-dir-flip">›</span>
    </a>
  </div>
</div>`
    : tab === 'redirects'
    ? `<div class="vp-card">
  <div class="vp-toolbar" style="margin-bottom:0.75rem;">
    <h3 style="margin:0;">${escapeHtml(_('redirects_title'))}</h3>
    <a href="/admin/redirects" class="btn btn-sm">${escapeHtml(_('title_redirects'))} ↗</a>
  </div>
  <form method="POST" action="/api/admin/redirects/create" style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-bottom:1rem;max-width:680px;">
    <input type="text" name="from_path" placeholder="/old-slug" required style="flex:1;min-width:140px;">
    <input type="text" name="to_path" placeholder="/en/new-slug" required style="flex:1;min-width:140px;">
    <button type="submit" class="btn btn-primary">${escapeHtml(_('add_301'))}</button>
  </form>
  <div class="vp-table-scroll">
  <table class="vp-table">
    <thead><tr><th>${escapeHtml(_('from_path'))}</th><th>${escapeHtml(_('to_path'))}</th><th>${escapeHtml(_('code'))}</th></tr></thead>
    <tbody>${redirects.map((r) => `<tr><td><code>${escapeHtml(r.from_path)}</code></td><td><code>${escapeHtml(r.to_path)}</code></td><td>${r.status_code}</td></tr>`).join('')}</tbody>
  </table>
  </div>
</div>`
    : `<div class="vp-card" style="max-width:740px;">
  <form method="POST" action="/api/admin/settings/save">
    <input type="hidden" name="tab" value="${escapeHtml(tab)}">
    ${
      tab === 'general'
        ? (() => {
            const defaultLang = ADMIN_LANGS.includes(siteConfig.default_lang)
              ? siteConfig.default_lang
              : ADMIN_LANGS.includes(siteConfig.primary_author_lang)
              ? siteConfig.primary_author_lang
              : 'en';
            const activeLangs = getActiveContentLangs(siteConfig);
            const curSiteMode = normalizeSiteMode(siteConfig.site_mode, 'fullstack');
            return `<div class="form-row"><label>${escapeHtml(_('site_name'))}</label><input type="text" name="site_name" value="${escapeHtml(siteConfig.site_name || '')}"></div>
      <div class="form-row"><label>${escapeHtml(_('tagline'))}</label><input type="text" name="tagline" value="${escapeHtml(siteConfig.tagline || '')}"></div>
      <div class="form-row" id="site-mode-row">
        <label for="site-mode">${escapeHtml(_('site_mode_label'))}</label>
        <select id="site-mode" name="site_mode">
          <option value="fullstack" ${curSiteMode === 'fullstack' ? 'selected' : ''}>${escapeHtml(_('site_mode_fullstack'))}</option>
          <option value="static_host" ${curSiteMode === 'static_host' ? 'selected' : ''}>${escapeHtml(_('site_mode_static_host'))}</option>
          <option value="headless" ${curSiteMode === 'headless' ? 'selected' : ''}>${escapeHtml(_('site_mode_headless'))}</option>
        </select>
        <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">${escapeHtml(_('site_mode_hint'))}</div>
      </div>
      <div class="form-row" id="frontend-url-row">
        <label for="frontend-url">${escapeHtml(_('frontend_url_label'))}</label>
        <input id="frontend-url" type="url" name="frontend_url" value="${escapeHtml(siteConfig.frontend_url || '')}" placeholder="https://yoursite.com" maxlength="500" style="direction:ltr;text-align:left;">
        <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">${escapeHtml(_('frontend_url_hint'))}</div>
      </div>
      <div class="form-row" id="post-url-pattern-row">
        <label for="post-url-pattern">Post URL Pattern <span style="font-weight:400;color:var(--vp-muted);">(Headless / Custom Route)</span></label>
        <input id="post-url-pattern" type="text" name="post_url_pattern" value="${escapeHtml(siteConfig.post_url_pattern || '')}" placeholder="/blog/{category}/{slug}/" maxlength="160" style="direction:ltr;text-align:left;font-family:monospace;">
        <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">Optional. Placeholders: <code>{slug}</code>, <code>{category}</code>, <code>{lang}</code>. Used for Dashboard "View ↗" links and API <code>url</code>.</div>
      </div>
      <div class="form-row"><label>${escapeHtml(_('dashboard_lang_label'))}</label>
        <select name="admin_lang">
          ${ADMIN_LANGS.map((code) => `<option value="${code}" ${adminLang === code ? 'selected' : ''}>${escapeHtml(ADMIN_LANG_LABELS[code])} (${code} · ${isRtlLang(code) ? 'RTL' : 'LTR'})</option>`).join('')}
        </select>
      </div>
      <div class="form-row"><label>${escapeHtml(_('site_content_lang_label'))}</label>
        <select name="default_lang">
          ${ADMIN_LANGS.map((code) => `<option value="${code}" ${defaultLang === code ? 'selected' : ''}>${escapeHtml(ADMIN_LANG_LABELS[code])} (${code})</option>`).join('')}
        </select>
      </div>
      <div class="form-row">
        <label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;font-weight:600;">
          <input type="checkbox" name="multilingual_mode" value="1" ${activeLangs.length > 1 ? 'checked' : ''} style="width:auto;">
          <span>${escapeHtml(_('active_content_langs_label'))}</span>
        </label>
        <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">${escapeHtml(_('active_content_langs_hint'))}</div>
      </div>
      <div class="form-row"><label>${escapeHtml(_('ai_translation_provider'))}</label>
        <select name="translation_provider">
          <option value="workers-ai" ${siteConfig.translation_provider === 'workers-ai' ? 'selected' : ''}>Cloudflare Workers AI</option>
          <option value="gemini" ${siteConfig.translation_provider === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
          <option value="openai" ${siteConfig.translation_provider === 'openai' ? 'selected' : ''}>OpenAI API</option>
          <option value="anthropic" ${siteConfig.translation_provider === 'anthropic' ? 'selected' : ''}>Anthropic Claude API</option>
        </select>
      </div>
      <div class="form-row"><label>${escapeHtml(_('timezone'))}</label><input type="text" name="timezone" value="${escapeHtml(siteConfig.timezone || 'UTC+0')}"></div>`;
          })()
        : ''
    }
    ${
      tab === 'social'
        ? (() => {
            const customRows = Array.isArray(siteConfig?.social_links_custom) && siteConfig.social_links_custom.length
              ? siteConfig.social_links_custom
              : [
                  ['X / Twitter', social.twitter],
                  ['GitHub', social.github],
                  ['LinkedIn', social.linkedin],
                  ['YouTube', social.youtube],
                  ['Instagram', social.instagram],
                  ['Official Website', social.website],
                ]
                  .filter(([, u]) => Boolean(u))
                  .map(([label, url]) => ({ label, url }));
            const rowsToRender = customRows.length ? customRows : [{ label: '', url: '' }];
            return `<div class="form-row">
              <label>${escapeHtml(_('tab_social'))}</label>
              <div id="social-links-list" data-ph-platform="${escapeHtml(_('social_platform_ph'))}" data-ph-url="${escapeHtml(_('social_url_ph'))}" data-remove-label="${escapeHtml(_('social_remove'))}" style="display:flex;flex-direction:column;gap:0.5rem;">
                ${rowsToRender
                  .map(
                    (r) => `<div class="vp-social-row">
                  <input type="text" name="social_label[]" maxlength="60" value="${escapeHtml(r.label || '')}" placeholder="${escapeHtml(_('social_platform_ph'))}">
                  <input type="url" name="social_url[]" maxlength="260" value="${escapeHtml(r.url || '')}" placeholder="${escapeHtml(_('social_url_ph'))}">
                  <button type="button" class="btn btn-sm btn-danger social-remove-btn">${escapeHtml(_('social_remove'))}</button>
                </div>`
                  )
                  .join('')}
              </div>
              <div style="margin-top:0.65rem;">
                <button type="button" id="add-social-link-btn" class="btn btn-sm">${escapeHtml(_('social_add_btn'))}</button>
              </div>
            </div>`;
          })()
        : ''
    }
    ${
      tab === 'analytics'
        ? (() => {
            const an = siteConfig?.analytics && typeof siteConfig.analytics === 'object' ? siteConfig.analytics : {};
            return `<div class="form-row" style="padding:0.85rem 1rem;border:1px solid var(--vp-border);border-radius:10px;background:var(--vp-surface-2);margin-bottom:1rem;">
              <label style="display:flex;align-items:center;gap:0.5rem;margin:0;color:var(--vp-text);">
                <input type="checkbox" name="enable_internal_analytics" value="1" ${siteConfig?.enable_internal_analytics ? 'checked' : ''} style="width:auto;">
                <strong>${escapeHtml(_('analytics_internal_enable'))}</strong>
              </label>
              <div style="margin-top:0.35rem;font-size:12px;"><a href="/admin/analytics">${escapeHtml(_('nav_analytics'))} ${isRtlLang(lang) ? '←' : '→'}</a></div>
            </div>
            <div class="form-row"><label>${escapeHtml(_('analytics_ga4'))}</label><input type="text" name="ga4_id" value="${escapeHtml(an.ga4_id || '')}" placeholder="G-XXXXXXXXXX" style="direction:ltr;text-align:left;"></div>
            <div class="form-row"><label>${escapeHtml(_('analytics_gtm'))}</label><input type="text" name="gtm_id" value="${escapeHtml(an.gtm_id || '')}" placeholder="GTM-XXXXXXX" style="direction:ltr;text-align:left;"></div>
            <div class="form-row">
              <label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;color:var(--vp-text);margin:0;">
                <input type="checkbox" name="consent_mode_v2" value="1" ${an.consent_mode_v2 ? 'checked' : ''} style="width:auto;">
                <span>${escapeHtml(_('analytics_consent_v2'))}</span>
              </label>
            </div>
            <div class="form-row"><label>${escapeHtml(_('analytics_plausible'))}</label><input type="text" name="plausible_domain" value="${escapeHtml(an.plausible_domain || '')}" placeholder="blog.example.com" style="direction:ltr;text-align:left;"></div>
            <div class="form-row"><label>${escapeHtml(_('analytics_gsc'))}</label><input type="text" name="gsc_verification" value="${escapeHtml(an.gsc_verification || '')}" placeholder="google-site-verification token" style="direction:ltr;text-align:left;"></div>
            <div class="form-row"><label>${escapeHtml(_('analytics_meta_pixel'))}</label><input type="text" name="meta_pixel_id" value="${escapeHtml(an.meta_pixel_id || '')}" placeholder="123456789012345" style="direction:ltr;text-align:left;"></div>
            <div class="form-row"><label>${escapeHtml(_('analytics_tiktok_pixel'))}</label><input type="text" name="tiktok_pixel_id" value="${escapeHtml(an.tiktok_pixel_id || '')}" placeholder="CXXXXXXXXXXXXXXX" style="direction:ltr;text-align:left;"></div>
            <div class="form-row"><label>${escapeHtml(_('analytics_snap_pixel'))}</label><input type="text" name="snapchat_pixel_id" value="${escapeHtml(an.snapchat_pixel_id || '')}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" style="direction:ltr;text-align:left;"></div>
            <p style="font-size:0.82rem;color:var(--vp-muted);margin:0 0 0.75rem;">${escapeHtml(_('analytics_hint'))}</p>`;
          })()
        : ''
    }
    ${
      tab === 'reading'
        ? (() => {
            const activeShare = Array.isArray(siteConfig.social_share_networks)
              ? siteConfig.social_share_networks
              : DEFAULT_SOCIAL_SHARE_NETWORKS;
            return `<div class="form-row"><label>${escapeHtml(_('posts_per_page'))}</label><input type="number" name="posts_per_page" value="${Number(siteConfig.posts_per_page || 12)}" min="1" max="100"></div>
      <div class="form-row"><label style="display:flex;align-items:center;gap:0.5rem;">
        <input type="checkbox" name="enable_toc" value="1" ${siteConfig.enable_toc ? 'checked' : ''} style="width:auto;">
        <strong>${escapeHtml(_('reading_enable_toc'))}</strong>
      </label></div>
      <div class="form-row"><label style="display:flex;align-items:center;gap:0.5rem;">
        <input type="checkbox" name="enable_social_share" value="1" ${siteConfig.enable_social_share ? 'checked' : ''} style="width:auto;">
        <strong>${escapeHtml(_('reading_enable_share'))}</strong>
      </label></div>
      <div class="form-row" style="padding:0.9rem 1rem;border:1px solid var(--vp-border);border-radius:10px;background:var(--vp-surface-2);">
        <input type="hidden" name="social_share_networks_submitted" value="1">
        <label style="margin-bottom:0.2rem;color:var(--vp-text);">${escapeHtml(_('reading_share_networks'))}</label>
        <p style="font-size:0.8rem;color:var(--vp-muted);margin:0 0 0.7rem;">${escapeHtml(_('reading_share_networks_hint'))}</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:0.5rem;">
          ${SOCIAL_SHARE_NETWORKS.map((net) => `<label class="vp-dash-toggle-chip" style="justify-content:flex-start;background:var(--vp-surface);">
            <input type="checkbox" name="social_share_networks[]" value="${escapeHtml(net.id)}" ${activeShare.includes(net.id) ? 'checked' : ''}>
            <span>${escapeHtml(net.label)}</span>
          </label>`).join('')}
        </div>
      </div>`;
          })()
        : ''
    }
    ${
      tab === 'security'
        ? `<div class="form-row"><label style="display:flex;align-items:center;gap:0.5rem;">
        <input type="checkbox" name="allow_indexing" value="1" ${seoGlobal.allow_indexing ? 'checked' : ''} style="width:auto;">
        <strong>${escapeHtml(_('allow_indexing_label'))}</strong> ${escapeHtml(_('allow_indexing_hint'))}
      </label></div>
      <div class="form-row"><label>robots.txt</label><textarea name="robots_txt" rows="4" style="font-family:monospace;direction:ltr;text-align:left;">${escapeHtml(seoGlobal.robots_txt || '')}</textarea></div>
      <div class="form-row"><label>${escapeHtml(_('secret_login_path'))}</label>
        <input type="text" name="admin_login_path" value="${escapeHtml(siteConfig.admin_login_path || '/admin/login')}" style="direction:ltr;text-align:left;" required>
        <small style="color:var(--vp-muted);">${escapeHtml(_('secret_login_hint'))}</small>
      </div>`
        : ''
    }
    <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
  </form>
</div>${tab === 'analytics' ? renderGoogleApiSettingsCard({ googleStatus, _ }) : ''}`
}`;
}

export function renderConnectorsView({ tab = 'llms', aiConfig = {}, emailConfig = {}, plugoSpeed = {}, webhooks = [], recentPosts = [], siteUrl = '', siteConfig = {} }) {
  const lang = getAdminLang(siteConfig);
  const _ = (key) => t(lang, key);
  const apiBase = `${siteUrl}/api/v1`;
  const activeLangs = Array.isArray(siteConfig.languages) && siteConfig.languages.length ? siteConfig.languages : ADMIN_LANGS;
  const defaultLang = siteConfig.default_lang || 'en';
  const sampleSlug = recentPosts[0]?.slug || 'my-first-post';
  const slugListText = recentPosts.length
    ? recentPosts.slice(0, 6).map((p) => `- [${p.lang}] ${p.slug} — "${p.title}"`).join('\n')
    : '- (no published posts yet — create one in /admin/posts)';
  const aiChatPrompt = `Connect this frontend to my Vyplo CMS at ${siteUrl}.
Site Name: ${siteConfig.site_name || 'Vyplo'} | Default Language: ${defaultLang} | Languages: ${activeLangs.join(', ')}

Live published slugs:
${slugListText}

Integration rules:
1. All /api/v1/* endpoints return { ok: true, data: ... } — ALWAYS unwrap json.data (never run Array.isArray(json) on the outer response).
2. For static HTML / landing blocks, include:
   <script src="${siteUrl}/embed.js" data-vyplo-site="${siteUrl}" defer></script>
   Use data-vyplo="${sampleSlug}:title" for single fields, or data-vyplo-list="posts" with <template> + data-vyplo-field="title|summary|url|featured_image".
3. For React / Next.js / Astro / Svelte / Lovable / Bolt / ChanTan apps, fetch public JSON (CORS *) with cache: "no-store" (and export const dynamic = "force-dynamic" in Next.js App Router) — never mask CMS data with hardcoded fallback posts:
   - GET ${apiBase}/posts?lang=${defaultLang}&limit=20
   - GET ${apiBase}/posts/{slug}?lang=${defaultLang}
   - GET ${apiBase}/pages?lang=${defaultLang}
   - GET ${apiBase}/categories?lang=${defaultLang}
   - Read featured_image (NOT featured_image_url); for POST /api/v1/media uploads prefer multipart/form-data (field "file").
   - Add a /admin redirect route to ${siteUrl}/admin.
4. Full AI context spec: ${siteUrl}/vyplo-connect.md
5. OpenAPI 3.1 spec: ${apiBase}/openapi.json`;
  return `
<div class="vp-subtabs">
  <a href="/admin/connectors?tab=llms" class="${tab === 'llms' ? 'active' : ''}">${escapeHtml(_('tab_llms'))}</a>
  <a href="/admin/connectors?tab=email" class="${tab === 'email' ? 'active' : ''}">${escapeHtml(_('tab_email'))}</a>
  <a href="/admin/connectors?tab=plugospeed" class="${tab === 'plugospeed' ? 'active' : ''}">${escapeHtml(_('tab_plugospeed'))}</a>
  <a href="/admin/connectors?tab=webhooks" class="${tab === 'webhooks' ? 'active' : ''}">${escapeHtml(_('tab_webhooks'))}</a>
  <a href="/admin/connectors?tab=snippets" class="${tab === 'snippets' ? 'active' : ''}">${escapeHtml(_('tab_snippets'))}</a>
  <a href="/admin/connectors?tab=export" class="${tab === 'export' ? 'active' : ''}">${escapeHtml(_('tab_export'))}</a>
</div>

${
  tab === 'email'
    ? `<div class="vp-card" style="max-width:720px;">
        <div class="widget-head">
          <span>${escapeHtml(_('sec_email_heading'))}</span>
          <span class="badge ${emailConfig.enabled ? 'badge-ok' : ''}">${escapeHtml(emailConfig.enabled ? _('sec_2fa_enabled') : _('sec_2fa_disabled'))}</span>
        </div>
        <p style="font-size:12.5px;color:var(--vp-muted);margin-top:0;">${escapeHtml(_('sec_email_desc'))}</p>
        <form method="POST" action="/api/admin/connectors/email/save">
          <div class="form-row">
            <label for="em-provider">${escapeHtml(_('sec_email_provider'))}</label>
            <select id="em-provider" name="provider">
              <option value="none" ${(emailConfig.provider || 'none') === 'none' ? 'selected' : ''}>${escapeHtml(_('sec_email_none'))}</option>
              <option value="resend" ${emailConfig.provider === 'resend' ? 'selected' : ''}>Resend (api.resend.com)</option>
              <option value="brevo" ${emailConfig.provider === 'brevo' ? 'selected' : ''}>Brevo (api.brevo.com)</option>
              <option value="webhook" ${emailConfig.provider === 'webhook' ? 'selected' : ''}>Custom HTTPS Webhook</option>
            </select>
          </div>
          <div class="split-2">
            <div class="form-row"><label for="em-from-name">${escapeHtml(_('sec_email_from_name'))}</label><input id="em-from-name" type="text" name="from_name" value="${escapeHtml(emailConfig.from_name || 'Vyplo')}"></div>
            <div class="form-row"><label for="em-from-addr">${escapeHtml(_('sec_email_from_addr'))}</label><input id="em-from-addr" type="email" name="from_email" placeholder="no-reply@yourdomain.com" value="${escapeHtml(emailConfig.from_email || '')}"></div>
          </div>
          <div class="form-row">
            <label for="em-api-key">${escapeHtml(_('sec_email_api_key'))}</label>
            <input id="em-api-key" type="password" name="api_key" autocomplete="new-password" placeholder="${escapeHtml(emailConfig.has_api_key ? '•••••••• (saved — leave blank to keep)' : 're_... / xkeysib-...')}">
          </div>
          <div class="form-row">
            <label for="em-webhook-url">${escapeHtml(_('sec_email_webhook_url'))}</label>
            <input id="em-webhook-url" type="url" name="webhook_url" placeholder="https://mail-worker.example.com/send" value="${escapeHtml(emailConfig.webhook_url || '')}">
          </div>
          <div style="display:flex;gap:0.65rem;flex-wrap:wrap;align-items:center;">
            <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
            <button type="button" id="email-test-btn" class="btn">${escapeHtml(_('sec_email_test_btn'))}</button>
            <span id="email-test-status" style="font-size:12px;"></span>
          </div>
        </form>
      </div>`
    : tab === 'llms'
    ? `<div class="vp-card" style="max-width:820px;">
  <div class="vp-toolbar">
    <h3 style="margin:0;">${escapeHtml(_('ai_providers_title'))}</h3>
    <button type="button" id="test-ai-btn" class="btn btn-sm">${ICONS.spark} ${escapeHtml(_('test_ai_btn'))}</button>
  </div>
  <div id="ai-test-result" style="margin-bottom:0.85rem;font-size:12.5px;"></div>
  <form method="POST" action="/api/admin/connectors/save">
    <div class="form-row">
      <label>Active Default Provider (used for Translation &amp; Editor AI Assist)</label>
      <select name="active_provider">
        <option value="workers-ai" ${aiConfig.active_provider === 'workers-ai' ? 'selected' : ''}>Cloudflare Workers AI (Built-in)</option>
        <option value="gemini" ${aiConfig.active_provider === 'gemini' ? 'selected' : ''}>Google Gemini</option>
        <option value="openai" ${aiConfig.active_provider === 'openai' ? 'selected' : ''}>OpenAI</option>
        <option value="anthropic" ${aiConfig.active_provider === 'anthropic' ? 'selected' : ''}>Anthropic Claude</option>
        <option value="groq" ${aiConfig.active_provider === 'groq' ? 'selected' : ''}>Groq (Ultra-Fast Llama)</option>
        <option value="openrouter" ${aiConfig.active_provider === 'openrouter' ? 'selected' : ''}>OpenRouter (Any Model)</option>
        <option value="deepseek" ${aiConfig.active_provider === 'deepseek' ? 'selected' : ''}>DeepSeek (China)</option>
        <option value="qwen" ${aiConfig.active_provider === 'qwen' ? 'selected' : ''}>Qwen / Alibaba DashScope (China)</option>
        <option value="kimi" ${aiConfig.active_provider === 'kimi' ? 'selected' : ''}>Kimi / Moonshot AI (China)</option>
        <option value="glm" ${aiConfig.active_provider === 'glm' ? 'selected' : ''}>Zhipu GLM (China)</option>
        <option value="ollama" ${aiConfig.active_provider === 'ollama' ? 'selected' : ''}>Ollama (Local / Self-Hosted)</option>
        <option value="custom" ${aiConfig.active_provider === 'custom' ? 'selected' : ''}>Custom OpenAI-Compatible Endpoint</option>
      </select>
    </div>
    <div class="split-2 split-2-even">
      <div class="form-row"><label>Gemini API Key</label><input type="password" name="gemini_key" value="" autocomplete="new-password" placeholder="${aiConfig.gemini_key ? '•••••••• (configured — leave blank to keep)' : 'AIza...'}"></div>
      <div class="form-row"><label>Gemini Model</label><input type="text" name="gemini_model" value="${escapeHtml(aiConfig.gemini_model || 'gemini-2.5-flash')}"></div>
      <div class="form-row"><label>OpenAI API Key</label><input type="password" name="openai_key" value="" autocomplete="new-password" placeholder="${aiConfig.openai_key ? '•••••••• (configured — leave blank to keep)' : 'sk-...'}"></div>
      <div class="form-row"><label>OpenAI Model</label><input type="text" name="openai_model" value="${escapeHtml(aiConfig.openai_model || 'gpt-4o-mini')}"></div>
      <div class="form-row"><label>Anthropic API Key</label><input type="password" name="anthropic_key" value="" autocomplete="new-password" placeholder="${aiConfig.anthropic_key ? '•••••••• (configured — leave blank to keep)' : 'sk-ant-...'}"></div>
      <div class="form-row"><label>Anthropic Model</label><input type="text" name="anthropic_model" value="${escapeHtml(aiConfig.anthropic_model || 'claude-3-5-sonnet-latest')}"></div>
      <div class="form-row"><label>Groq API Key</label><input type="password" name="groq_key" value="" autocomplete="new-password" placeholder="${aiConfig.groq_key ? '•••••••• (configured — leave blank to keep)' : 'gsk_...'}"></div>
      <div class="form-row"><label>Groq Model</label><input type="text" name="groq_model" value="${escapeHtml(aiConfig.groq_model || 'llama-3.3-70b-versatile')}"></div>
      <div class="form-row"><label>OpenRouter API Key</label><input type="password" name="openrouter_key" value="" autocomplete="new-password" placeholder="${aiConfig.openrouter_key ? '•••••••• (configured — leave blank to keep)' : 'sk-or-...'}"></div>
      <div class="form-row"><label>OpenRouter Model</label><input type="text" name="openrouter_model" value="${escapeHtml(aiConfig.openrouter_model || 'google/gemini-2.5-flash')}"></div>
      <div class="form-row"><label>DeepSeek API Key</label><input type="password" name="deepseek_key" value="" autocomplete="new-password" placeholder="${aiConfig.deepseek_key ? '•••••••• (configured — leave blank to keep)' : 'sk-...'}"></div>
      <div class="form-row"><label>DeepSeek Model</label><input type="text" name="deepseek_model" value="${escapeHtml(aiConfig.deepseek_model || 'deepseek-chat')}"></div>
      <div class="form-row"><label>Qwen API Key</label><input type="password" name="qwen_key" value="" autocomplete="new-password" placeholder="${aiConfig.qwen_key ? '•••••••• (configured — leave blank to keep)' : 'API Key'}"></div>
      <div class="form-row"><label>Qwen Model</label><input type="text" name="qwen_model" value="${escapeHtml(aiConfig.qwen_model || 'qwen-plus')}"></div>
      <div class="form-row"><label>Kimi (Moonshot) Key</label><input type="password" name="kimi_key" value="" autocomplete="new-password" placeholder="${aiConfig.kimi_key ? '•••••••• (configured — leave blank to keep)' : 'API Key'}"></div>
      <div class="form-row"><label>Kimi Model</label><input type="text" name="kimi_model" value="${escapeHtml(aiConfig.kimi_model || 'moonshot-v1-8k')}"></div>
      <div class="form-row"><label>Zhipu GLM Key</label><input type="password" name="glm_key" value="" autocomplete="new-password" placeholder="${aiConfig.glm_key ? '•••••••• (configured — leave blank to keep)' : 'API Key'}"></div>
      <div class="form-row"><label>GLM Model</label><input type="text" name="glm_model" value="${escapeHtml(aiConfig.glm_model || 'glm-4-plus')}"></div>
      <div class="form-row"><label>Ollama Base URL</label><input type="url" name="ollama_url" value="${escapeHtml(aiConfig.ollama_url || 'http://localhost:11434')}"></div>
      <div class="form-row"><label>Ollama Model</label><input type="text" name="ollama_model" value="${escapeHtml(aiConfig.ollama_model || 'llama3.2')}"></div>
      <div class="form-row"><label>Custom Endpoint URL</label><input type="url" name="custom_url" value="${escapeHtml(aiConfig.custom_url || '')}" placeholder="https://.../v1/chat/completions"></div>
      <div class="form-row"><label>Custom Key / Model</label><div style="display:flex;gap:0.35rem;flex-wrap:wrap;"><input type="password" name="custom_key" value="" autocomplete="new-password" placeholder="${aiConfig.custom_key ? '•••••••• (configured)' : 'API Key'}" style="flex:1;min-width:130px;"><input type="text" name="custom_model" value="${escapeHtml(aiConfig.custom_model || '')}" placeholder="Model ID" style="flex:1;min-width:130px;"></div></div>
    </div>
    <button type="submit" class="btn btn-primary">Save AI Connectors</button>
  </form>
</div>`
    : ''
}

${
  tab === 'plugospeed'
    ? `<div style="position:relative;max-width:720px;min-height:420px;">
        <div style="filter:blur(10px);opacity:0.22;pointer-events:none;user-select:none;" aria-hidden="true" inert>
        <div class="vp-card" style="max-width:720px;">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.zap} ${escapeHtml(_('ps_heading'))}</span>
          <span class="badge ${plugoSpeed.enabled ? 'badge-ok' : ''}">${escapeHtml(plugoSpeed.enabled ? _('sec_2fa_enabled') : _('sec_2fa_disabled'))}</span>
        </div>
        <p style="font-size:12.5px;color:var(--vp-muted);margin-top:0;">${escapeHtml(_('ps_desc'))}</p>
        <form method="POST" action="/api/admin/connectors/plugospeed/save">
          <div class="form-row">
            <label style="display:flex;align-items:center;gap:0.5rem;">
              <input type="checkbox" name="enabled" value="1" ${plugoSpeed.enabled ? 'checked' : ''} style="width:auto;">
              <strong>${escapeHtml(_('ps_enable'))}</strong>
            </label>
          </div>
          <div class="form-row">
            <label for="ps-api-url">${escapeHtml(_('ps_api_url'))}</label>
            <input id="ps-api-url" type="url" name="api_url" value="${escapeHtml(plugoSpeed.api_url || '')}" placeholder="https://api.plugospeed.com" style="direction:ltr;text-align:left;">
          </div>
          <div class="form-row">
            <label for="ps-license">${escapeHtml(_('ps_license'))}</label>
            <input id="ps-license" type="password" name="license_key" value="" autocomplete="new-password" placeholder="${plugoSpeed.has_license_key ? '•••••••• (configured)' : 'ps_live_...'}" style="direction:ltr;text-align:left;">
            ${plugoSpeed.has_license_key ? `<label style="display:flex;align-items:center;gap:0.4rem;font-size:12px;margin-top:0.35rem;font-weight:400;"><input type="checkbox" name="clear_license_key" value="1" style="width:auto;"> Clear saved license key</label>` : ''}
          </div>
          <div class="form-row">
            <label for="ps-target-format">PlugoSPEED Target Image Format</label>
            <select id="ps-target-format" name="target_format">
              <option value="webp" ${(plugoSpeed.target_format || 'webp') === 'webp' ? 'selected' : ''}>WebP (Universal)</option>
              <option value="avif" ${plugoSpeed.target_format === 'avif' ? 'selected' : ''}>AVIF (Next-Gen, smaller)</option>
            </select>
          </div>
          <div class="form-row">
            <label style="display:flex;align-items:center;gap:0.5rem;">
              <input type="checkbox" name="webp_on_upload" value="1" ${plugoSpeed.webp_on_upload !== false ? 'checked' : ''} style="width:auto;">
              <span>${escapeHtml(_('ps_webp'))}</span>
            </label>
          </div>
          <div class="form-row">
            <label style="display:flex;align-items:center;gap:0.5rem;">
              <input type="checkbox" name="purge_on_publish" value="1" ${plugoSpeed.purge_on_publish !== false ? 'checked' : ''} style="width:auto;">
              <span>${escapeHtml(_('ps_purge'))}</span>
            </label>
          </div>
          <div class="form-row" style="padding-top:0.4rem;border-top:1px solid var(--vp-border);">
            <label style="display:flex;align-items:center;gap:0.5rem;">
              <input type="checkbox" id="ps-delay-js" name="delay_js_enabled" value="1" ${plugoSpeed.delay_js_enabled ? 'checked' : ''} style="width:auto;">
              <span>Enable PlugoSPEED Delay JS Execution (faster LCP / INP)</span>
            </label>
          </div>
          <div class="form-row">
            <label for="ps-delay-script-url">Custom Delay JS Script URL (optional)</label>
            <input id="ps-delay-script-url" type="url" name="delay_script_url" value="${escapeHtml(plugoSpeed.delay_script_url || '')}" placeholder="https://cdn.plugopress.com/plugospeed-client.min.js" style="direction:ltr;text-align:left;">
          </div>
          <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
        </form>
      </div>
      <div class="vp-card" style="max-width:720px;margin-top:1rem;">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.chart} PlugoSPEED Edge Actions &amp; Core Web Vitals</span>
          ${plugoSpeed.last_plan ? `<span class="badge badge-ok">${escapeHtml(plugoSpeed.last_plan)}</span>` : ''}
        </div>
        <p style="font-size:12.5px;color:var(--vp-muted);margin-top:0;">Verify your PlugoSPEED license, warm your Edge cache by preloading your sitemap, or run a live PageSpeed Core Web Vitals check.${plugoSpeed.last_validated_at ? ` Last checked: ${escapeHtml(String(plugoSpeed.last_validated_at).slice(0, 19).replace('T', ' '))}.` : ''}</p>
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
          <button type="button" class="btn btn-sm" id="ps-validate-btn">${ICONS.shield} Validate License</button>
          <button type="button" class="btn btn-sm" id="ps-preload-btn">${ICONS.refresh} Preload Sitemap</button>
          <button type="button" class="btn btn-primary btn-sm" id="ps-score-btn">${ICONS.chart} Check PageSpeed Score</button>
        </div>
        <div id="ps-action-status" style="margin-top:0.65rem;font-size:0.84rem;"></div>
        <div id="ps-score-result" style="margin-top:0.75rem;"></div>
      </div>
        </div>
        <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:1.5rem;z-index:5;background:rgba(9,9,11,0.38);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);border-radius:12px;">
          <div class="vp-card" style="max-width:400px;width:100%;text-align:center;padding:1.75rem 1.5rem;box-shadow:0 20px 50px rgba(0,0,0,0.22);border:1px solid var(--vp-border);">
            <div style="width:48px;height:48px;border-radius:999px;background:rgba(16,185,129,0.12);color:var(--vp-primary);display:inline-flex;align-items:center;justify-content:center;margin-bottom:0.75rem;">${ICONS.lock}</div>
            <div style="margin-bottom:0.5rem;"><span class="badge badge-warn">${escapeHtml(_('plugo_coming_soon_badge'))}</span></div>
            <h3 style="margin:0 0 0.45rem;font-size:1.05rem;">${escapeHtml(_('plugo_coming_soon_title'))}</h3>
            <p style="margin:0;font-size:12.5px;color:var(--vp-muted);line-height:1.55;">${escapeHtml(_('plugo_coming_soon_desc'))}</p>
          </div>
        </div>
      </div>`
    : ''
}

${
  tab === 'webhooks'
    ? `<div class="split-2">
  <div class="vp-card">
    <h3 style="margin-top:0;">Add Outgoing Webhook</h3>
    <p style="font-size:12.5px;color:var(--vp-muted);">Trigger rebuilds (Cloudflare/Vercel/Netlify), n8n/Make workflows, or notifications automatically.</p>
    <div style="margin-bottom:0.85rem;padding:0.65rem 0.75rem;border:1px solid var(--vp-border);border-radius:8px;background:var(--vp-surface-2);">
      <div style="font-size:11.5px;font-weight:700;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('wh_presets_label'))}</div>
      <div style="display:flex;flex-wrap:wrap;gap:0.35rem;">
        <button type="button" class="btn btn-sm wh-preset-btn" data-wh-name="Vercel ISR / Deploy" data-wh-url="https://api.vercel.com/v1/integrations/deploy/" data-wh-events="post.published,post.updated,content.deleted">Vercel ISR</button>
        <button type="button" class="btn btn-sm wh-preset-btn" data-wh-name="Netlify Build Hook" data-wh-url="https://api.netlify.com/build_hooks/" data-wh-events="post.published,post.updated,content.deleted">Netlify</button>
        <button type="button" class="btn btn-sm wh-preset-btn" data-wh-name="Cloudflare Pages Deploy" data-wh-url="https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/" data-wh-events="post.published,post.updated,content.deleted">Cloudflare Pages</button>
        <button type="button" class="btn btn-sm wh-preset-btn" data-wh-name="n8n / Zapier Automation" data-wh-url="https://hooks.zapier.com/hooks/catch/" data-wh-events="post.published,lead.created,comment.created">n8n / Zapier</button>
      </div>
    </div>
    <form method="POST" action="/api/admin/webhooks/create" id="wh-create-form">
      <div class="form-row"><label>Name *</label><input type="text" name="name" id="wh-name-in" placeholder="Rebuild Frontend" required></div>
      <div class="form-row"><label>Target URL *</label><input type="url" name="url" id="wh-url-in" placeholder="https://api.example.com/hook" required></div>
      <div class="form-row"><label>Signing Secret (HMAC-SHA256)</label><input type="password" name="secret" autocomplete="new-password" placeholder="optional-secret"></div>
      <div class="form-row"><label>Collection / Post-Type Filter (optional, e.g. portfolio or *)</label><input type="text" name="collection" placeholder="* (all)"></div>
      <div class="form-row">
        <label>Events</label>
        <label style="font-weight:400;"><input type="checkbox" name="events" value="post.published" checked style="width:auto;"> post.published</label>
        <label style="font-weight:400;"><input type="checkbox" name="events" value="post.updated" checked style="width:auto;"> post.updated</label>
        <label style="font-weight:400;"><input type="checkbox" name="events" value="content.deleted" style="width:auto;"> content.deleted</label>
        <label style="font-weight:400;"><input type="checkbox" name="events" value="media.uploaded" style="width:auto;"> media.uploaded</label>
        <label style="font-weight:400;"><input type="checkbox" name="events" value="lead.created" style="width:auto;"> lead.created</label>
        <label style="font-weight:400;"><input type="checkbox" name="events" value="comment.created" style="width:auto;"> comment.created</label>
      </div>
      <button type="submit" class="btn btn-primary">Add Webhook</button>
    </form>
  </div>
  <div>
    <div class="vp-table-scroll">
    <table class="vp-table">
      <thead><tr><th>Name</th><th>URL</th><th>Events</th><th>Action</th></tr></thead>
      <tbody>
        ${webhooks.length
          ? webhooks
              .map(
                (h) => `<tr>
              <td><strong>${escapeHtml(h.name)}</strong></td>
              <td><code>${escapeHtml(h.url)}</code></td>
              <td>${(h.events || []).map((ev) => `<span class="badge">${escapeHtml(ev)}</span>`).join(' ')}</td>
              <td>
                <form method="POST" action="/api/admin/webhooks/delete" style="margin:0;">
                  <input type="hidden" name="id" value="${escapeHtml(h.id)}">
                  <button type="submit" class="btn btn-sm btn-danger">Delete</button>
                </form>
              </td>
            </tr>`
              )
              .join('')
          : '<tr><td colspan="4" style="color:var(--vp-muted);">No webhooks configured yet.</td></tr>'}
      </tbody>
    </table>
    </div>
  </div>
</div>`
    : ''
}

${
  tab === 'snippets'
    ? `<div class="vp-card" style="max-width:920px;">
  <div class="vp-toolbar" style="margin-bottom:0.75rem;">
    <div>
      <h3 style="margin:0;">Universal AI &amp; Vibe-Coding Integration Kit</h3>
      <p style="margin:0.25rem 0 0;color:var(--vp-muted);font-size:13px;">Works with ChatGPT, Gemini, Claude, DeepSeek, Lovable, Bolt.new, ChanTan Studio, v0, Replit, Base44, Antigravity, Codex, VS Code, Cursor &amp; Claude Code.</p>
    </div>
    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
      <a href="/vyplo-connect.md?download=1" class="btn btn-primary btn-sm">Download vyplo-connect.md</a>
      <a href="/llms.txt" target="_blank" class="btn btn-sm">Open /llms.txt</a>
    </div>
  </div>

  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-top:1.1rem;">
    <h4 style="margin:0;">1. Universal AI Chat Prompt (ChatGPT, Gemini, Claude, DeepSeek, Lovable, Bolt, ChanTan)</h4>
    <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="snip-ai-prompt" data-lbl-copied="${escapeHtml(_('ed_copied'))}"><span>Copy Prompt</span></button>
  </div>
  <p style="color:var(--vp-muted);font-size:12.5px;margin:0.35rem 0 0.5rem;">Paste this directly into any LLM chat or vibe-coding prompt box — includes your live URL, languages, and real published slugs:</p>
  <pre id="snip-ai-prompt" style="background:#09090b;color:#e4e4e7;padding:0.9rem;border-radius:8px;overflow-x:auto;font-size:12px;"><code>${escapeHtml(aiChatPrompt)}</code></pre>

  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-top:1.25rem;">
    <h4 style="margin:0;">2. Zero-Dependency Universal Embed (<code>embed.js</code> — Single Blocks &amp; Dynamic Lists)</h4>
    <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="snip-embed" data-lbl-copied="${escapeHtml(_('ed_copied'))}"><span>Copy HTML</span></button>
  </div>
  <pre id="snip-embed" style="background:#09090b;color:#e4e4e7;padding:0.9rem;border-radius:8px;overflow-x:auto;font-size:12px;"><code>&lt;!-- Single block binding --&gt;
&lt;h1 data-vyplo="${escapeHtml(sampleSlug)}:title"&gt;Fallback Title&lt;/h1&gt;
&lt;div data-vyplo="${escapeHtml(sampleSlug)}:body_html"&gt;&lt;/div&gt;

&lt;!-- Dynamic post list using native HTML &lt;template&gt; --&gt;
&lt;div data-vyplo-list="posts" data-vyplo-limit="6" data-vyplo-lang="${escapeHtml(defaultLang)}"&gt;
  &lt;template&gt;
    &lt;article&gt;
      &lt;img data-vyplo-field="featured_image" alt=""&gt;
      &lt;h3 data-vyplo-field="title"&gt;&lt;/h3&gt;
      &lt;p data-vyplo-field="summary"&gt;&lt;/p&gt;
      &lt;a data-vyplo-field="url"&gt;Read more&lt;/a&gt;
    &lt;/article&gt;
  &lt;/template&gt;
&lt;/div&gt;

&lt;script src="${escapeHtml(siteUrl)}/embed.js" data-vyplo-site="${escapeHtml(siteUrl)}" defer&gt;&lt;/script&gt;</code></pre>

  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-top:1.25rem;">
    <h4 style="margin:0;">3. Native MCP Server (14 Tools): Antigravity, Cursor, Claude Code, Windsurf</h4>
    <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="snip-mcp-json" data-lbl-copied="${escapeHtml(_('ed_copied'))}"><span>Copy JSON</span></button>
  </div>
  <p style="color:var(--vp-muted);font-size:12.5px;margin:0.35rem 0 0.5rem;">Generate a Bearer token in <a href="/admin/profile">Profile &amp; API Tokens</a> and paste into your MCP config:</p>
  <pre id="snip-mcp-json" style="background:#09090b;color:#e4e4e7;padding:0.9rem;border-radius:8px;overflow-x:auto;font-size:12px;"><code>{
  "mcpServers": {
    "vyplo": {
      "url": "${escapeHtml(siteUrl)}/mcp",
      "headers": {
        "Authorization": "Bearer vy_YOUR_API_TOKEN"
      }
    }
  }
}</code></pre>

  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-top:1.25rem;">
    <h4 style="margin:0;">4. VS Code &amp; Visual Studio (<code>.vscode/mcp.json</code>)</h4>
    <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="snip-vscode" data-lbl-copied="${escapeHtml(_('ed_copied'))}"><span>Copy JSON</span></button>
  </div>
  <pre id="snip-vscode" style="background:#09090b;color:#e4e4e7;padding:0.9rem;border-radius:8px;overflow-x:auto;font-size:12px;"><code>{
  "servers": {
    "vyplo": {
      "type": "http",
      "url": "${escapeHtml(siteUrl)}/mcp",
      "headers": {
        "Authorization": "Bearer vy_YOUR_API_TOKEN"
      }
    }
  }
}</code></pre>

  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-top:1.25rem;">
    <h4 style="margin:0;">5. OpenAI Codex CLI (<code>~/.codex/config.toml</code>)</h4>
    <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="snip-codex" data-lbl-copied="${escapeHtml(_('ed_copied'))}"><span>Copy TOML</span></button>
  </div>
  <pre id="snip-codex" style="background:#09090b;color:#e4e4e7;padding:0.9rem;border-radius:8px;overflow-x:auto;font-size:12px;"><code>[mcp_servers.vyplo]
url = "${escapeHtml(siteUrl)}/mcp"
bearer_token_env_var = "VYPLO_API_TOKEN"</code></pre>

  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-top:1.25rem;">
    <h4 style="margin:0;">6. Headless REST API v1 &amp; OpenAPI 3.1 (Base44, ChatGPT Actions, n8n, Dify)</h4>
    <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="snip-rest" data-lbl-copied="${escapeHtml(_('ed_copied'))}"><span>Copy JS</span></button>
  </div>
  <pre id="snip-rest" style="background:#09090b;color:#e4e4e7;padding:0.9rem;border-radius:8px;overflow-x:auto;font-size:12px;"><code>// OpenAPI 3.1 Schema: ${escapeHtml(apiBase)}/openapi.json
const res = await fetch('${escapeHtml(apiBase)}/posts?lang=${escapeHtml(defaultLang)}&amp;limit=10');
const { data } = await res.json();

// Publish via Bearer Token (vy_...):
await fetch('${escapeHtml(apiBase)}/posts', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer vy_YOUR_API_TOKEN' },
  body: JSON.stringify({ lang: '${escapeHtml(defaultLang)}', status: 'published', title: 'Hello Vyplo', body_html: '&lt;p&gt;Edge-ready content&lt;/p&gt;' })
});</code></pre>
</div>`
    : ''
}

${
  tab === 'export'
    ? `<div class="split-2">
  <div class="vp-card">
    <h3 style="margin-top:0;">1-Click Full JSON Backup</h3>
    <p style="font-size:12.5px;color:var(--vp-muted);">Download all posts, pages, translations, categories, tags, sources, and settings as a portable JSON file.</p>
    <a href="/api/admin/export" class="btn btn-primary">Download Backup (.json)</a>
  </div>
  <div class="vp-card">
    <h3 style="margin-top:0;">Import Settings / Content JSON</h3>
    <form method="POST" action="/api/admin/import" enctype="multipart/form-data">
      <div class="form-row"><label>Select Vyplo JSON Backup</label><input type="file" name="backup" accept=".json,application/json" required></div>
      <button type="submit" class="btn">Restore Settings from JSON</button>
    </form>
  </div>
</div>`
    : ''
}`;
}


const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DOW_NAMES_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function renderCalendarView({ viewMode, year, monthIdx, monthStr, typeFilter, statusFilter, items = [], siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const prevDate = new Date(Date.UTC(year, monthIdx - 1, 1));
  const nextDate = new Date(Date.UTC(year, monthIdx + 1, 1));
  const nowDate = new Date();
  const todayIso = nowDate.toISOString().slice(0, 10);
  const todayMonthStr = todayIso.slice(0, 7);
  const fmtMonth = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

  const calHref = (overrides = {}) => {
    const p = new URLSearchParams();
    p.set('view', overrides.view ?? viewMode);
    p.set('month', overrides.month ?? monthStr);
    const tf = overrides.type !== undefined ? overrides.type : typeFilter;
    const sf = overrides.status !== undefined ? overrides.status : statusFilter;
    if (tf) p.set('type', tf);
    if (sf) p.set('status', sf);
    return `/admin/calendar?${p.toString()}`;
  };

  const byDay = new Map();
  for (const it of items) {
    const dayKey = String(it.cal_date || '').slice(0, 10);
    if (!dayKey) continue;
    if (!byDay.has(dayKey)) byDay.set(dayKey, []);
    byDay.get(dayKey).push(it);
  }

  // Build Month Grid cells (Sun..Sat)
  const firstDow = new Date(Date.UTC(year, monthIdx, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const prevMonthDays = new Date(Date.UTC(year, monthIdx, 0)).getUTCDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
  const cells = [];
  for (let i = 0; i < totalCells; i++) {
    const dayOffset = i - firstDow + 1;
    let cellDate = '';
    let label = '';
    let inMonth = true;
    if (dayOffset <= 0) {
      inMonth = false;
      const d = prevMonthDays + dayOffset;
      label = String(d);
    } else if (dayOffset > daysInMonth) {
      inMonth = false;
      const d = dayOffset - daysInMonth;
      label = d === 1 ? `${MONTH_NAMES_EN[nextDate.getUTCMonth()].slice(0, 3)} 1` : String(d);
    } else {
      cellDate = `${monthStr}-${String(dayOffset).padStart(2, '0')}`;
      label = dayOffset === 1 ? `${MONTH_NAMES_EN[monthIdx].slice(0, 3)} 1` : String(dayOffset);
    }
    const dayItems = cellDate ? (byDay.get(cellDate) || []) : [];
    cells.push({ inMonth, cellDate, label, dayItems, isToday: cellDate === todayIso });
  }

  const agendaDays = Array.from(byDay.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  return `
<div class="vp-toolbar vp-card" style="padding:0.75rem 1rem;">
  <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
    <a href="${escapeHtml(calHref({ view: 'month' }))}" class="btn btn-sm ${viewMode === 'month' ? 'btn-primary' : ''}">${escapeHtml(_('cal_month'))}</a>
    <a href="${escapeHtml(calHref({ view: 'agenda' }))}" class="btn btn-sm ${viewMode === 'agenda' ? 'btn-primary' : ''}">${escapeHtml(_('cal_agenda'))}</a>
    <span style="margin-inline:0.5rem;font-size:16px;font-weight:800;">${escapeHtml(MONTH_NAMES_EN[monthIdx])} ${year}</span>
    <span class="badge">UTC</span>
  </div>
  <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
    <form method="GET" action="/admin/calendar" style="display:flex;gap:0.4rem;align-items:center;margin:0;flex-wrap:wrap;">
      <input type="hidden" name="view" value="${escapeHtml(viewMode)}">
      <input type="hidden" name="month" value="${escapeHtml(monthStr)}">
      <select name="type" style="width:auto;">
        <option value="">${escapeHtml(_('cal_all_types'))}</option>
        <option value="post" ${typeFilter === 'post' ? 'selected' : ''}>${escapeHtml(_('nav_posts'))}</option>
        <option value="page" ${typeFilter === 'page' ? 'selected' : ''}>${escapeHtml(_('nav_pages'))}</option>
      </select>
      <select name="status" style="width:auto;">
        <option value="">${escapeHtml(_('cal_all_statuses'))}</option>
        <option value="published" ${statusFilter === 'published' ? 'selected' : ''}>${escapeHtml(_('published'))}</option>
        <option value="scheduled" ${statusFilter === 'scheduled' ? 'selected' : ''}>${escapeHtml(_('scheduled'))}</option>
        <option value="draft" ${statusFilter === 'draft' ? 'selected' : ''}>${escapeHtml(_('draft'))}</option>
      </select>
      <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
    </form>
    <a href="${escapeHtml(calHref({ month: fmtMonth(prevDate) }))}" class="btn btn-sm" aria-label="Previous Month"><span class="vp-dir-flip" style="display:inline-block;">‹</span></a>
    <a href="${escapeHtml(calHref({ month: todayMonthStr }))}" class="btn btn-sm">${escapeHtml(_('cal_today'))}</a>
    <a href="${escapeHtml(calHref({ month: fmtMonth(nextDate) }))}" class="btn btn-sm" aria-label="Next Month"><span class="vp-dir-flip" style="display:inline-block;">›</span></a>
  </div>
</div>

${
  viewMode === 'month'
    ? `<div class="vp-table-scroll"><div class="cal-grid">
  ${DOW_NAMES_EN.map((d) => `<div class="cal-dow">${d}</div>`).join('')}
  ${cells
    .map(
      (c) => `<div class="cal-cell ${c.inMonth ? '' : 'cal-out'}">
    <div class="cal-day-num ${c.isToday ? 'today' : ''}">${escapeHtml(c.label)}</div>
    ${c.dayItems
      .slice(0, 4)
      .map((it) => {
        const href = it.post_type === 'page' ? `/admin/pages/edit/${it.id}` : `/admin/posts/edit/${it.id}`;
        const tm = String(it.cal_date || '').slice(11, 16);
        return `<a href="${href}" class="cal-evt ${escapeHtml(it.status)}" title="${escapeHtml(it.title || `#${it.id}`)} (${escapeHtml(it.status)})">
          <span class="cal-evt-title">${escapeHtml(it.title || `#${it.id}`)}</span>
          ${tm ? `<span class="cal-evt-time">${escapeHtml(tm)}</span>` : ''}
        </a>`;
      })
      .join('')}
    ${c.dayItems.length > 4 ? `<a href="${escapeHtml(calHref({ view: 'agenda' }))}" style="font-size:11px;color:var(--vp-muted);padding-inline:0.3rem;">+${c.dayItems.length - 4} more</a>` : ''}
  </div>`
    )
    .join('')}
</div></div>`
    : `<div class="vp-card">
  ${
    agendaDays.length === 0
      ? `<p style="color:var(--vp-muted);margin:0;">${escapeHtml(_('cal_nothing_scheduled'))}</p>`
      : agendaDays
          .map(
            ([dayKey, dayItems]) => `<div class="agenda-day">
        <div class="agenda-day-head">
          <span>${escapeHtml(dayKey)}</span>
          ${dayKey === todayIso ? `<span class="badge badge-bad">${escapeHtml(_('cal_today'))}</span>` : ''}
        </div>
        ${dayItems
          .map((it) => {
            const href = it.post_type === 'page' ? `/admin/pages/edit/${it.id}` : `/admin/posts/edit/${it.id}`;
            const tm = String(it.cal_date || '').slice(11, 16) || '00:00';
            const badgeCls = it.status === 'published' ? 'badge-ok' : it.status === 'scheduled' ? 'badge-warn' : '';
            return `<div class="agenda-row">
              <div style="display:flex;align-items:center;gap:0.65rem;min-width:0;flex:1;">
                <span style="font-family:monospace;font-size:12px;color:var(--vp-muted);">${escapeHtml(tm)}</span>
                <span class="badge ${badgeCls}">${escapeHtml(it.status)}</span>
                <a href="${href}" style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(it.title || `#${it.id}`)}</a>
              </div>
              <div style="display:flex;align-items:center;gap:0.45rem;flex-shrink:0;">
                <span class="badge">${escapeHtml(it.post_type === 'page' ? _('nav_pages') : _('nav_posts'))}</span>
                <button type="button" class="btn btn-sm cal-reschedule-btn" data-id="${it.id}" data-date="${escapeHtml(String(it.cal_date || '').slice(0, 16).replace(' ', 'T'))}" data-status="${escapeHtml(it.status)}">${escapeHtml(_('cal_reschedule'))}</button>
              </div>
            </div>`;
          })
          .join('')}
      </div>`
          )
          .join('')
  }
</div>`
}

<div class="modal-backdrop" id="cal-reschedule-modal">
  <div class="modal-box" style="max-width:420px;">
    <div class="vp-toolbar"><h3 style="margin:0;">${escapeHtml(_('cal_reschedule'))}</h3><button type="button" class="btn btn-sm" id="close-cal-reschedule">${escapeHtml(_('ed_close'))}</button></div>
    <form id="cal-reschedule-form">
      <input type="hidden" id="cal-resched-id">
      <div class="form-row"><label>${escapeHtml(_('ed_publish_date'))}</label><input type="datetime-local" id="cal-resched-date" required></div>
      <div class="form-row">
        <label>${escapeHtml(_('status'))}</label>
        <select id="cal-resched-status">
          <option value="scheduled">${escapeHtml(_('scheduled'))}</option>
          <option value="published">${escapeHtml(_('published'))}</option>
          <option value="draft">${escapeHtml(_('draft'))}</option>
        </select>
      </div>
      <div style="display:flex;gap:0.5rem;justify-content:flex-end;">
        <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
      </div>
      <div id="cal-resched-status-msg" style="font-size:12px;margin-top:0.5rem;"></div>
    </form>
  </div>
</div>`;
}

export function renderRedirectsView({
  tab = 'redirects',
  redirects = [],
  notFoundLogs = [],
  totalRedirects = 0,
  total404s = 0,
  q = '',
  groupFilter = '',
  statusFilter = '',
  codeFilter = 0,
  siteConfig = {},
}) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  return `
<div class="vp-toolbar" style="margin-bottom:0.75rem;">
  <p style="margin:0;font-size:13px;color:var(--vp-muted);">${escapeHtml(_('redir_subtitle'))}</p>
  <button type="button" class="btn btn-primary" id="open-new-redirect-btn">${escapeHtml(_('redir_new_btn'))}</button>
</div>

<div class="vp-subtabs">
  <a href="/admin/redirects?tab=redirects" class="${tab === 'redirects' ? 'active' : ''}">${escapeHtml(_('redir_tab_rules'))} <span class="badge">${totalRedirects}</span></a>
  <a href="/admin/redirects?tab=404" class="${tab === '404' ? 'active' : ''}">${escapeHtml(_('redir_tab_404'))} <span class="badge ${total404s > 0 ? 'badge-warn' : ''}">${total404s}</span></a>
</div>

<form method="GET" action="/admin/redirects" class="vp-toolbar vp-card" style="padding:0.7rem;">
  <input type="hidden" name="tab" value="${escapeHtml(tab)}">
  <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;flex:1;">
    <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(_('redir_search_placeholder'))}" style="max-width:250px;">
    ${
      tab === 'redirects'
        ? `<input type="text" name="group" value="${escapeHtml(groupFilter)}" placeholder="${escapeHtml(_('redir_group_placeholder'))}" style="max-width:170px;">
    <select name="status" style="width:auto;">
      <option value="">${escapeHtml(_('redir_all_statuses'))}</option>
      <option value="enabled" ${statusFilter === 'enabled' ? 'selected' : ''}>${escapeHtml(_('redir_enabled'))}</option>
      <option value="disabled" ${statusFilter === 'disabled' ? 'selected' : ''}>${escapeHtml(_('redir_disabled'))}</option>
    </select>
    <select name="code" style="width:auto;">
      <option value="">${escapeHtml(_('redir_all_codes'))}</option>
      <option value="301" ${codeFilter === 301 ? 'selected' : ''}>301</option>
      <option value="302" ${codeFilter === 302 ? 'selected' : ''}>302</option>
      <option value="307" ${codeFilter === 307 ? 'selected' : ''}>307</option>
      <option value="308" ${codeFilter === 308 ? 'selected' : ''}>308</option>
      <option value="410" ${codeFilter === 410 ? 'selected' : ''}>410</option>
      <option value="451" ${codeFilter === 451 ? 'selected' : ''}>451</option>
    </select>`
        : ''
    }
    <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
  </div>
  ${
    tab === '404' && notFoundLogs.length > 0
      ? `<button type="button" class="btn btn-sm btn-danger" id="clear-all-404-btn">${escapeHtml(_('redir_clear_404s'))}</button>`
      : ''
  }
</form>

${
  tab === 'redirects'
    ? `<div class="vp-table-scroll"><table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('redir_source_path'))}</th>
      <th>${escapeHtml(_('redir_dest_path'))}</th>
      <th>${escapeHtml(_('redir_status_code'))}</th>
      <th>${escapeHtml(_('redir_group_col'))}</th>
      <th>${escapeHtml(_('redir_hits'))}</th>
      <th>${escapeHtml(_('status'))}</th>
      <th>${escapeHtml(_('actions'))}</th>
    </tr>
  </thead>
  <tbody>
    ${
      redirects.length === 0
        ? `<tr><td colspan="7" style="color:var(--vp-muted);">${escapeHtml(_('redir_no_rules'))}</td></tr>`
        : redirects
            .map(
              (r) => `<tr>
      <td><code>${escapeHtml(r.from_path)}</code> ${r.match_type === 'pattern' ? '<span class="badge">pattern</span>' : ''} ${r.source_type === 'auto' ? '<span class="badge badge-ok">auto</span>' : ''}</td>
      <td>${r.to_path ? `<code>${escapeHtml(r.to_path)}</code>` : '<span style="color:var(--vp-muted);">—</span>'}</td>
      <td><span class="badge ${[410, 451].includes(Number(r.status_code)) ? 'badge-bad' : ''}">${Number(r.status_code || 301)}</span></td>
      <td>${r.group_name ? `<span class="badge">${escapeHtml(r.group_name)}</span>` : '—'}</td>
      <td>${Number(r.hit_count || 0)}</td>
      <td><span class="badge ${r.enabled ? 'badge-ok' : 'badge-warn'}">${escapeHtml(r.enabled ? _('redir_enabled') : _('redir_disabled'))}</span></td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn btn-sm redir-toggle-btn" data-id="${r.id}">${escapeHtml(r.enabled ? _('redir_disabled') : _('redir_enabled'))}</button>
        <button type="button" class="btn btn-sm btn-danger redir-del-btn" data-id="${r.id}">${escapeHtml(_('delete'))}</button>
      </td>
    </tr>`
            )
            .join('')
    }
  </tbody>
</table></div>`
    : `<div class="vp-table-scroll"><table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('col_path'))}</th>
      <th>${escapeHtml(_('redir_hits'))}</th>
      <th>${escapeHtml(_('redir_referrer'))}</th>
      <th>${escapeHtml(_('redir_last_seen'))}</th>
      <th>${escapeHtml(_('actions'))}</th>
    </tr>
  </thead>
  <tbody>
    ${
      notFoundLogs.length === 0
        ? `<tr><td colspan="5" style="color:var(--vp-muted);">${escapeHtml(_('redir_no_404s'))}</td></tr>`
        : notFoundLogs
            .map(
              (e) => `<tr>
      <td><code>${escapeHtml(e.path)}</code></td>
      <td><span class="badge badge-warn">${Number(e.hit_count || 1)}</span></td>
      <td style="font-size:12px;color:var(--vp-muted);max-width:260px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(e.last_referrer || '—')}</td>
      <td style="font-size:12px;color:var(--vp-muted);">${escapeHtml(e.last_seen_at || '')}</td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn btn-sm btn-primary redir-from-404-btn" data-path="${escapeHtml(e.path)}">${escapeHtml(_('redir_create_from_404'))}</button>
        <button type="button" class="btn btn-sm redir-dismiss-404-btn" data-id="${e.id}">${escapeHtml(_('redir_dismiss'))}</button>
      </td>
    </tr>`
            )
            .join('')
    }
  </tbody>
</table></div>`
}

<div class="modal-backdrop" id="redirect-modal">
  <div class="modal-box" style="max-width:520px;">
    <div class="vp-toolbar">
      <h3 style="margin:0;">${escapeHtml(_('redir_new_btn').replace(/^\+\s*/, ''))}</h3>
      <button type="button" class="btn btn-sm" id="close-redirect-modal">${escapeHtml(_('ed_close'))}</button>
    </div>
    <p style="font-size:12px;color:var(--vp-muted);margin-top:0;">${escapeHtml(_('redir_pattern_hint'))}</p>
    <form id="redirect-create-form">
      <div class="form-row"><label for="rm-from">${escapeHtml(_('redir_source_path'))} *</label><input type="text" id="rm-from" name="from_path" placeholder="/old-page or /blog/[slug]" required></div>
      <div class="form-row">
        <label for="rm-to">${escapeHtml(_('redir_dest_path'))}</label>
        <input type="text" id="rm-to" name="to_path" placeholder="/en/new-page or /en/[slug]">
        <div style="font-size:11.5px;color:var(--vp-muted);margin-top:0.25rem;">Optional for 410 / 451</div>
      </div>
      <div class="split-2 split-2-even">
        <div class="form-row">
          <label for="rm-code">${escapeHtml(_('redir_status_code'))}</label>
          <select id="rm-code" name="status_code">
            <option value="301">301 Permanent</option>
            <option value="302">302 Temporary</option>
            <option value="307">307 Temporary (Strict)</option>
            <option value="308">308 Permanent (Strict)</option>
            <option value="410">410 Gone (Deleted)</option>
            <option value="451">451 Unavailable For Legal Reasons</option>
          </select>
        </div>
        <div class="form-row"><label for="rm-group">${escapeHtml(_('redir_group_opt'))}</label><input type="text" id="rm-group" name="group_name" placeholder="e.g. import, blog"></div>
      </div>
      <div class="form-row"><label><input type="checkbox" id="rm-enabled" checked style="width:auto;"> ${escapeHtml(_('redir_enabled'))}</label></div>
      <div style="display:flex;gap:0.5rem;justify-content:flex-end;">
        <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
      </div>
      <div id="rm-status" style="font-size:12px;margin-top:0.5rem;"></div>
    </form>
  </div>
</div>`;
}

export function renderSectionsView({ items = [], q = '', sourceFilter = '', siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const isHeadless = String(siteConfig?.site_mode || '').toLowerCase() === 'headless';
  const headlessBanner = isHeadless
    ? renderHeadlessInfoBanner(
        '<strong>Headless mode:</strong> Reusable Sections apply to the built-in theme and shortcodes. They do not change a decoupled frontend unless your frontend explicitly consumes rendered <code>body_html</code>.'
      )
    : '';
  return `${headlessBanner}
<div class="vp-toolbar" style="margin-bottom:0.85rem;">
  <p style="margin:0;font-size:13px;color:var(--vp-muted);">${escapeHtml(_('sec_subtitle'))}</p>
  <button type="button" class="btn btn-primary" id="open-new-section-btn">${escapeHtml(_('sec_new_btn'))}</button>
</div>

<form method="GET" action="/admin/sections" class="vp-toolbar vp-card" style="padding:0.7rem;">
  <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
    <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(_('sec_search_placeholder'))}" style="min-width:220px;">
    <select name="source" style="width:auto;">
      <option value="">${escapeHtml(_('sec_all_sources'))}</option>
      <option value="custom" ${sourceFilter === 'custom' ? 'selected' : ''}>${escapeHtml(_('sec_source_custom'))}</option>
      <option value="theme" ${sourceFilter === 'theme' ? 'selected' : ''}>${escapeHtml(_('sec_source_theme'))}</option>
    </select>
    <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
  </div>
</form>

${
  items.length === 0
    ? `<div class="vp-card" style="color:var(--vp-muted);">${escapeHtml(_('sec_no_items'))}</div>`
    : `<div class="section-cards">
  ${items
    .map(
      (s) => `<div class="section-card">
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.5rem;">
      <div>
        <strong style="font-size:14.5px;">${escapeHtml(s.name)}</strong>
        <div style="font-size:11.5px;color:var(--vp-muted);font-family:monospace;">/${escapeHtml(s.slug)}</div>
      </div>
      <span class="badge ${s.source === 'theme' ? 'badge-ok' : ''}">${escapeHtml(s.source === 'theme' ? _('sec_source_theme') : _('sec_source_custom'))}</span>
    </div>
    <p style="margin:0;font-size:12.5px;color:var(--vp-muted);line-height:1.5;">${escapeHtml(s.description || '—')}</p>
    <div class="section-tags">
      ${(s.tags || []).map((tg) => `<span class="badge">${escapeHtml(tg)}</span>`).join('')}
    </div>
    <div style="display:flex;gap:0.45rem;margin-top:auto;padding-top:0.5rem;border-top:1px solid var(--vp-border);">
      <button type="button" class="btn btn-sm sec-edit-btn" data-section='${escapeHtml(JSON.stringify({ id: s.id, slug: s.slug, name: s.name, description: s.description, tags: s.tags, body_html: s.body_html }))}'>${escapeHtml(_('edit'))}</button>
      <button type="button" class="btn btn-sm btn-danger sec-del-btn" data-id="${s.id}">${escapeHtml(_('delete'))}</button>
    </div>
  </div>`
    )
    .join('')}
</div>`
}

<div class="modal-backdrop" id="section-modal">
  <div class="modal-box" style="max-width:640px;">
    <div class="vp-toolbar">
      <h3 id="sec-modal-title" style="margin:0;">${escapeHtml(_('sec_new_btn').replace(/^\+\s*/, ''))}</h3>
      <button type="button" class="btn btn-sm" id="close-section-modal">${escapeHtml(_('ed_close'))}</button>
    </div>
    <form id="section-save-form">
      <input type="hidden" id="sm-id">
      <div class="split-2 split-2-even">
        <div class="form-row"><label>${escapeHtml(_('sec_name'))} *</label><input type="text" id="sm-name" required></div>
        <div class="form-row"><label>${escapeHtml(_('slug'))}</label><input type="text" id="sm-slug" placeholder="auto-generated"></div>
      </div>
      <div class="form-row"><label>${escapeHtml(_('description'))}</label><input type="text" id="sm-desc"></div>
      <div class="form-row"><label>${escapeHtml(_('sec_tags_label'))}</label><input type="text" id="sm-tags" placeholder="cta, author, promo"></div>
      <div class="form-row"><label>${escapeHtml(_('sec_html_label'))}</label><textarea id="sm-html" rows="8" style="font-family:monospace;direction:ltr;text-align:left;"></textarea></div>
      <div style="display:flex;gap:0.5rem;justify-content:flex-end;">
        <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
      </div>
      <div id="sm-status" style="font-size:12px;margin-top:0.5rem;"></div>
    </form>
  </div>
</div>`;
}


export function renderMenusView({ location = 'primary', menuLang = 'en', items = [], pages = [], posts = [], categories = [], siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const activeLangs = getActiveContentLangs(siteConfig);
  const safeLangPath = encodeURIComponent(menuLang || 'en');
  const pageOptions = pages.filter((pg) => pg && pg.slug).map((pg) => {
    const stRel = parseStaticPageTemplate(pg.template);
    const info = resolveEntryPublicUrl(siteConfig, {
      postType: 'page',
      lang: menuLang || 'en',
      slug: pg.slug,
      staticPublicUrl: stRel ? relPathToPublicUrl(stRel) : '',
    });
    return {
      label: pg.title || pg.slug,
      url: info.displayPath || buildPublicPath(siteConfig, menuLang || 'en', encodeURIComponent(pg.slug)),
    };
  });
  const postOptions = posts.filter((p) => p && p.slug).map((p) => {
    const info = resolveEntryPublicUrl(siteConfig, {
      postType: 'post',
      lang: menuLang || 'en',
      slug: p.slug,
      categorySlug: p.primary_category_slug || '',
    });
    return {
      label: p.title || p.slug,
      url: info.displayPath || buildPublicPath(siteConfig, menuLang || 'en', encodeURIComponent(p.slug)),
    };
  });
  const catOptions = categories.filter((c) => c && c.slug).map((c) => ({
    label: c.name || c.slug,
    url: buildPublicPath(siteConfig, menuLang || 'en', `category/${encodeURIComponent(c.slug)}`),
  }));
  const internalUrlSet = new Set([...pageOptions, ...postOptions, ...catOptions].map((o) => o.url));

  const renderInternalOptions = (selectedUrl = '') => {
    const renderGroup = (groupLabel, list) =>
      list.length
        ? `<optgroup label="${escapeHtml(groupLabel)}">${list
            .map(
              (o) =>
                `<option value="${escapeHtml(o.url)}" data-label="${escapeHtml(o.label)}"${selectedUrl === o.url ? ' selected' : ''}>${escapeHtml(o.label)}</option>`
            )
            .join('')}</optgroup>`
        : '';
    return `<option value="">— Select internal content —</option>${renderGroup('Pages', pageOptions)}${renderGroup('Posts', postOptions)}${renderGroup('Categories', catOptions)}`;
  };

  const renderMenuRowHtml = (item = {}) => {
    const lbl = String(item.label || '');
    const href = String(item.url || '');
    const isInternal = Boolean(href && internalUrlSet.has(href));
    const isBlank = item.target === '_blank';
    return `<div class="vp-menu-row">
      <div class="vp-menu-row-head">
        <div class="vp-menu-row-title">
          <span style="color:var(--vp-muted);display:inline-flex;flex-shrink:0;">${ICONS.grip}</span>
          <span class="vp-menu-row-title-text">${escapeHtml(lbl || _('menu_label'))}</span>
          <span class="vp-menu-row-url-preview">${escapeHtml(href)}</span>
        </div>
        <div class="vp-menu-row-actions">
          <button type="button" class="btn btn-sm menu-row-up" data-tip="Move Up" aria-label="Move Up">${ICONS.chevronUp}</button>
          <button type="button" class="btn btn-sm menu-row-down" data-tip="Move Down" aria-label="Move Down">${ICONS.chevronDown}</button>
          <button type="button" class="btn btn-sm menu-row-dup" data-tip="Duplicate" aria-label="Duplicate">${ICONS.copy}</button>
          <button type="button" class="btn btn-sm menu-row-toggle" data-tip="Collapse / Expand" aria-label="Collapse / Expand">${ICONS.sliders}</button>
          <button type="button" class="btn btn-sm btn-danger menu-row-remove" data-tip="Remove" aria-label="Remove">${ICONS.trash}</button>
        </div>
      </div>
      <div class="vp-menu-row-body">
        <div class="vp-menu-row-grid">
          <div class="form-row" style="margin-bottom:0;">
            <label>Link Type</label>
            <select class="menu-link-type" name="item_link_type">
              <option value="custom"${isInternal ? '' : ' selected'}>Custom URL</option>
              <option value="internal"${isInternal ? ' selected' : ''}>Internal Content</option>
            </select>
          </div>
          <div class="form-row" style="margin-bottom:0;">
            <label>Internal Content</label>
            <select class="menu-internal-select" name="item_internal">${renderInternalOptions(isInternal ? href : '')}</select>
          </div>
        </div>
        <div class="vp-menu-row-grid">
          <div class="form-row" style="margin-bottom:0;">
            <label>${escapeHtml(_('menu_label'))}</label>
            <input type="text" name="item_label" class="menu-label-input" value="${escapeHtml(lbl)}" placeholder="e.g. Blog">
          </div>
          <div class="form-row" style="margin-bottom:0;">
            <label>${escapeHtml(_('menu_url'))}</label>
            <input type="text" name="item_url" class="menu-url-input" value="${escapeHtml(href)}" placeholder="/${escapeHtml(menuLang)}/page or https://..." style="direction:ltr;text-align:left;">
          </div>
        </div>
        <label style="display:inline-flex;align-items:center;gap:0.4rem;font-size:0.8rem;color:var(--vp-muted);cursor:pointer;margin:0;">
          <input type="checkbox" name="item_target" value="_blank" class="menu-target-cb" style="width:auto;" ${isBlank ? 'checked' : ''}>
          <span>${escapeHtml(_('menu_new_tab'))}</span>
        </label>
      </div>
    </div>`;
  };

  const isHeadless = String(siteConfig?.site_mode || '').toLowerCase() === 'headless';
  const headlessBanner = isHeadless
    ? renderHeadlessInfoBanner(
        '<strong>Headless mode:</strong> Saved menus are served via <code>GET /api/v1/site</code> (<code>data.menus.primary</code> / <code>data.menus.footer</code>) and appear on the frontend only when your frontend renders them from <code>/api/v1/site</code>.'
      )
    : '';

  return `${headlessBanner}
<form method="GET" action="/admin/menus" class="vp-toolbar vp-card" style="padding:0.7rem;">
  <div style="display:flex;flex-wrap:wrap;gap:0.55rem;align-items:center;">
    <strong style="font-size:12.5px;">${escapeHtml(_('menu_location'))}:</strong>
    <select name="location" style="width:auto;">
      <option value="primary" ${location === 'primary' ? 'selected' : ''}>${escapeHtml(_('menu_primary'))}</option>
      <option value="footer" ${location === 'footer' ? 'selected' : ''}>${escapeHtml(_('menu_footer'))}</option>
      <option value="social" ${location === 'social' ? 'selected' : ''}>${escapeHtml(_('menu_social'))}</option>
    </select>
    ${
      activeLangs.length > 1
        ? `<select name="lang" style="width:auto;">
      ${activeLangs.map((l) => `<option value="${l}" ${menuLang === l ? 'selected' : ''}>${l.toUpperCase()} — ${escapeHtml(ADMIN_LANG_LABELS[l])}</option>`).join('')}
    </select>`
        : `<input type="hidden" name="lang" value="${escapeHtml(activeLangs[0])}">`
    }
    <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
  </div>
  <button type="button" class="btn btn-primary" id="menu-save-btn">${escapeHtml(_('menu_save'))}</button>
</form>

<div class="split-2" id="menu-builder-root" data-location="${escapeHtml(location)}" data-lang="${escapeHtml(menuLang)}" data-items='${escapeHtml(JSON.stringify(items))}'>
  <div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('menu_add_item'))}</h3>
    <form id="menu-add-form">
      <div class="form-row"><label>${escapeHtml(_('menu_label'))} *</label><input type="text" id="mi-label" placeholder="e.g. Blog" required></div>
      <div class="form-row"><label>${escapeHtml(_('menu_url'))} *</label><input type="text" id="mi-url" placeholder="/${escapeHtml(menuLang)}/blog or https://..." required></div>
      <div class="form-row"><label><input type="checkbox" id="mi-blank" style="width:auto;"> ${escapeHtml(_('menu_new_tab'))}</label></div>
      <button type="submit" class="btn btn-sm btn-primary">${ICONS.plus} ${escapeHtml(_('menu_add_item'))}</button>
    </form>
    ${
      pageOptions.length
        ? `<hr style="border:none;border-top:1px solid var(--vp-border);margin:0.9rem 0;">
    <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('menu_quick_pages'))}</div>
    <div style="display:flex;flex-direction:column;gap:0.3rem;max-height:150px;overflow-y:auto;">
      ${pageOptions
        .map(
          (pg) => `<button type="button" class="btn btn-sm menu-quick-add" data-label="${escapeHtml(pg.label)}" data-url="${escapeHtml(pg.url)}" style="justify-content:space-between;"><span>${escapeHtml(pg.label)}</span><span>+</span></button>`
        )
        .join('')}
    </div>`
        : ''
    }
    ${
      postOptions.length
        ? `<hr style="border:none;border-top:1px solid var(--vp-border);margin:0.9rem 0;">
    <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.45rem;">Quick-Add Posts</div>
    <div style="display:flex;flex-direction:column;gap:0.3rem;max-height:150px;overflow-y:auto;">
      ${postOptions
        .map(
          (p) => `<button type="button" class="btn btn-sm menu-quick-add" data-label="${escapeHtml(p.label)}" data-url="${escapeHtml(p.url)}" style="justify-content:space-between;"><span>${escapeHtml(p.label)}</span><span>+</span></button>`
        )
        .join('')}
    </div>`
        : ''
    }
    ${
      catOptions.length
        ? `<hr style="border:none;border-top:1px solid var(--vp-border);margin:0.9rem 0;">
    <div style="font-size:11.5px;font-weight:700;text-transform:uppercase;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('menu_quick_cats'))}</div>
    <div style="display:flex;flex-direction:column;gap:0.3rem;max-height:150px;overflow-y:auto;">
      ${catOptions
        .map(
          (c) => `<button type="button" class="btn btn-sm menu-quick-add" data-label="${escapeHtml(c.label)}" data-url="${escapeHtml(c.url)}" style="justify-content:space-between;"><span>${escapeHtml(c.label)}</span><span>+</span></button>`
        )
        .join('')}
    </div>`
        : ''
    }
  </div>

  <div class="vp-card">
    <div class="vp-toolbar" style="margin-bottom:0.7rem;">
      <div style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;">
        <h3 style="margin:0;">${escapeHtml(location.toUpperCase())} (${escapeHtml(menuLang.toUpperCase())})</h3>
        <span id="menu-save-status" style="font-size:12px;color:var(--vp-muted);"></span>
      </div>
      <button type="button" class="btn btn-sm" id="menu-collapse-all-btn" data-collapsed="0">Collapse All</button>
    </div>
    <div id="menu-items-list" style="display:flex;flex-direction:column;gap:0.55rem;">
      ${
        items.length
          ? items.map((it) => renderMenuRowHtml(it)).join('')
          : `<div class="menu-empty-hint" style="color:var(--vp-muted);font-size:13px;">${escapeHtml(_('menu_empty'))}</div>`
      }
    </div>
    <template id="menu-row-template">${renderMenuRowHtml({})}</template>
  </div>
</div>`;
}

const AVAILABLE_WIDGETS = [
  { type: 'content', label: 'Content Block', desc: 'Rich text HTML content' },
  { type: 'menu', label: 'Menu', desc: 'Display a navigation menu' },
  { type: 'recent_posts', label: 'Recent Posts', desc: 'Display a list of recent posts' },
  { type: 'categories', label: 'Categories', desc: 'Display category list' },
  { type: 'tags', label: 'Tags', desc: 'Display tag cloud' },
  { type: 'search', label: 'Search', desc: 'Search form' },
  { type: 'archives', label: 'Archives', desc: 'Monthly/yearly archives' },
];

export function renderWidgetsView({ areas = [], siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const isHeadless = String(siteConfig?.site_mode || '').toLowerCase() === 'headless';
  const headlessBanner = isHeadless
    ? renderHeadlessInfoBanner(
        '<strong>Headless mode:</strong> Sidebar and footer Widgets belong to the built-in Fullstack theme. Decoupled frontends own their layout and fetch dynamic data via <code>/api/v1/*</code> or <code>/embed.js</code>.'
      )
    : '';
  return `${headlessBanner}
<div class="vp-toolbar" style="margin-bottom:0.85rem;">
  <p style="margin:0;font-size:13px;color:var(--vp-muted);">${escapeHtml(_('wid_subtitle'))}</p>
  <button type="button" class="btn btn-primary" id="open-add-area-btn">${escapeHtml(_('wid_add_area'))}</button>
</div>

<div class="split-2" id="widgets-board">
  <div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('wid_available'))}</h3>
    ${AVAILABLE_WIDGETS.map(
      (w) => `<div class="widget-palette-item" draggable="true" data-widget-type="${escapeHtml(w.type)}" data-widget-label="${escapeHtml(w.label)}">
      <div>
        <strong style="display:block;font-size:13px;">${escapeHtml(w.label)}</strong>
        <span style="font-size:11.5px;color:var(--vp-muted);">${escapeHtml(w.desc)}</span>
      </div>
      <span class="badge">⋮⋮</span>
    </div>`
    ).join('')}
  </div>

  <div>
    ${areas
      .map(
        (a) => `<div class="widget-area-card" data-area-id="${a.id}" data-widgets='${escapeHtml(JSON.stringify(a.widgets || []))}'>
      <div class="vp-toolbar" style="margin-bottom:0.65rem;">
        <div>
          <strong style="font-size:15px;">${escapeHtml(a.name)}</strong> <code style="font-size:11.5px;color:var(--vp-muted);">/${escapeHtml(a.slug)}</code>
          <div style="font-size:12px;color:var(--vp-muted);">${escapeHtml(a.description || '')}</div>
        </div>
        <div style="display:flex;gap:0.4rem;align-items:center;flex-wrap:wrap;">
          <select class="wid-quick-add-sel" style="width:auto;padding:0.25rem 0.45rem;font-size:12px;">
            <option value="">+ Add Widget...</option>
            ${AVAILABLE_WIDGETS.map((w) => `<option value="${escapeHtml(w.type)}">${escapeHtml(w.label)}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-sm btn-primary wid-area-save-btn">${escapeHtml(_('wid_save_area'))}</button>
          <button type="button" class="btn btn-sm btn-danger wid-area-del-btn" data-id="${a.id}">${escapeHtml(_('delete'))}</button>
        </div>
      </div>
      <div class="wid-slots-list"></div>
      <div class="wid-area-status" style="font-size:12px;color:var(--vp-muted);margin-top:0.35rem;"></div>
    </div>`
      )
      .join('')}
  </div>
</div>

<div class="modal-backdrop" id="widget-area-modal">
  <div class="modal-box" style="max-width:440px;">
    <div class="vp-toolbar"><h3 style="margin:0;">${escapeHtml(_('wid_add_area').replace(/^\+\s*/, ''))}</h3><button type="button" class="btn btn-sm" id="close-widget-area-modal">${escapeHtml(_('ed_close'))}</button></div>
    <form id="widget-area-create-form">
      <div class="form-row"><label>${escapeHtml(_('wid_area_name'))} *</label><input type="text" id="wa-name" placeholder="e.g. Post Footer" required></div>
      <div class="form-row"><label>${escapeHtml(_('slug'))}</label><input type="text" id="wa-slug" placeholder="post-footer"></div>
      <div class="form-row"><label>${escapeHtml(_('description'))}</label><input type="text" id="wa-desc" placeholder="Displayed below single articles"></div>
      <div style="display:flex;justify-content:flex-end;"><button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button></div>
      <div id="wa-status" style="font-size:12px;margin-top:0.5rem;"></div>
    </form>
  </div>
</div>`;
}

export function renderBylinesView({ bylines = [], users = [], q = '', typeFilter = '', siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  return `
<div class="vp-toolbar" style="margin-bottom:0.85rem;">
  <p style="margin:0;font-size:13px;color:var(--vp-muted);">${escapeHtml(_('byl_subtitle'))}</p>
  <button type="button" class="btn btn-primary" id="open-new-byline-btn">${escapeHtml(_('byl_new_btn'))}</button>
</div>

<form method="GET" action="/admin/bylines" class="vp-toolbar vp-card" style="padding:0.7rem;">
  <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
    <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(_('byl_search'))}" style="min-width:220px;">
    <select name="type" style="width:auto;">
      <option value="">${escapeHtml(_('byl_all_types'))}</option>
      <option value="linked" ${typeFilter === 'linked' ? 'selected' : ''}>${escapeHtml(_('byl_type_linked'))}</option>
      <option value="guest" ${typeFilter === 'guest' ? 'selected' : ''}>${escapeHtml(_('byl_type_guest'))}</option>
      <option value="unlinked" ${typeFilter === 'unlinked' ? 'selected' : ''}>${escapeHtml(_('byl_type_unlinked'))}</option>
    </select>
    <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
  </div>
</form>

<div class="vp-table-scroll">
<table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('byl_col_byline'))}</th>
      <th>${escapeHtml(_('col_type'))}</th>
      <th>${escapeHtml(_('byl_website'))}</th>
      <th>${escapeHtml(_('actions'))}</th>
    </tr>
  </thead>
  <tbody>
    ${
      bylines.length === 0
        ? `<tr><td colspan="4" style="color:var(--vp-muted);">${escapeHtml(_('byl_no_items'))}</td></tr>`
        : bylines
            .map((b) => {
              const payload = escapeHtml(
                JSON.stringify({
                  id: b.id,
                  slug: b.slug,
                  name: b.name,
                  byline_type: b.byline_type,
                  user_id: b.user_id || '',
                  bio: b.bio || '',
                  website: b.website || '',
                  avatar_url: b.avatar_url || '',
                })
              );
              return `<tr>
        <td>
          <div style="display:flex;align-items:center;gap:0.65rem;">
            <span class="vp-avatar">${escapeHtml(userInitials(b.name))}</span>
            <div>
              <strong>${escapeHtml(b.name)}</strong>
              <div style="font-size:12px;color:var(--vp-muted);font-family:monospace;">/${escapeHtml(b.slug)}${b.linked_user_name ? ` · ${escapeHtml(b.linked_user_name)}` : ''}</div>
            </div>
          </div>
        </td>
        <td><span class="badge">${escapeHtml(b.byline_type)}</span></td>
        <td style="font-size:12.5px;">${b.website ? `<a href="${escapeHtml(b.website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.website)} ↗</a>` : '—'}</td>
        <td style="white-space:nowrap;">
          <button type="button" class="btn btn-sm byl-edit-btn" data-byline='${payload}'>${escapeHtml(_('edit'))}</button>
          <button type="button" class="btn btn-sm btn-danger byl-del-btn" data-id="${b.id}">${escapeHtml(_('delete'))}</button>
        </td>
      </tr>`;
            })
            .join('')
    }
  </tbody>
</table>
</div>

<div class="modal-backdrop" id="byline-modal">
  <div class="modal-box" style="max-width:540px;">
    <div class="vp-toolbar"><h3 id="byl-modal-title" style="margin:0;">${escapeHtml(_('byl_new_btn').replace(/^\+\s*/, ''))}</h3><button type="button" class="btn btn-sm" id="close-byline-modal">${escapeHtml(_('ed_close'))}</button></div>
    <form id="byline-save-form">
      <input type="hidden" id="bm-id">
      <div class="split-2 split-2-even">
        <div class="form-row"><label>${escapeHtml(_('name'))} *</label><input type="text" id="bm-name" required></div>
        <div class="form-row"><label>${escapeHtml(_('slug'))}</label><input type="text" id="bm-slug" placeholder="auto-generated"></div>
      </div>
      <div class="split-2 split-2-even">
        <div class="form-row">
          <label>${escapeHtml(_('col_type'))}</label>
          <select id="bm-type">
            <option value="guest">${escapeHtml(_('byl_type_guest'))}</option>
            <option value="linked">${escapeHtml(_('byl_type_linked'))}</option>
            <option value="unlinked">${escapeHtml(_('byl_type_unlinked'))}</option>
          </select>
        </div>
        <div class="form-row">
          <label>${escapeHtml(_('byl_linked_user'))}</label>
          <select id="bm-user">
            <option value="">—</option>
            ${users.map((u) => `<option value="${u.id}">${escapeHtml(u.display_name || u.username)} (@${escapeHtml(u.username)})</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row"><label>${escapeHtml(_('byl_website'))}</label><input type="url" id="bm-website" placeholder="https://example.com"></div>
      <div class="form-row"><label>${escapeHtml(_('byl_avatar'))}</label><input type="text" id="bm-avatar" placeholder="/media/... or https://..."></div>
      <div class="form-row"><label>${escapeHtml(_('byl_bio'))}</label><textarea id="bm-bio" rows="3"></textarea></div>
      <div style="display:flex;justify-content:flex-end;"><button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button></div>
      <div id="bm-status" style="font-size:12px;margin-top:0.5rem;"></div>
    </form>
  </div>
</div>`;
}

export function renderCommentsView({ comments = [], counts = {}, statusFilter = 'all', q = '', siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  return `
<div class="vp-subtabs">
  <a href="/admin/comments?status=all" class="${statusFilter === 'all' ? 'active' : ''}">${escapeHtml(_('com_all'))} <span class="badge">${Number(counts.all || 0)}</span></a>
  <a href="/admin/comments?status=pending" class="${statusFilter === 'pending' ? 'active' : ''}">${escapeHtml(_('com_pending'))} <span class="badge ${counts.pending ? 'badge-warn' : ''}">${Number(counts.pending || 0)}</span></a>
  <a href="/admin/comments?status=approved" class="${statusFilter === 'approved' ? 'active' : ''}">${escapeHtml(_('com_approved'))} <span class="badge badge-ok">${Number(counts.approved || 0)}</span></a>
  <a href="/admin/comments?status=spam" class="${statusFilter === 'spam' ? 'active' : ''}">${escapeHtml(_('com_spam'))} <span class="badge">${Number(counts.spam || 0)}</span></a>
  <a href="/admin/comments?status=trash" class="${statusFilter === 'trash' ? 'active' : ''}">${escapeHtml(_('com_trash'))} <span class="badge">${Number(counts.trash || 0)}</span></a>
</div>

<form method="GET" action="/admin/comments" class="vp-toolbar vp-card" style="padding:0.7rem;">
  <input type="hidden" name="status" value="${escapeHtml(statusFilter)}">
  <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;">
    <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(_('search_placeholder'))}" style="min-width:220px;">
    <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
  </div>
</form>

<div class="vp-table-scroll">
<table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('author'))}</th>
      <th>${escapeHtml(_('com_col_comment'))}</th>
      <th>${escapeHtml(_('com_col_in_response'))}</th>
      <th>${escapeHtml(_('status'))}</th>
      <th>${escapeHtml(_('actions'))}</th>
    </tr>
  </thead>
  <tbody>
    ${
      comments.length === 0
        ? `<tr><td colspan="5" style="color:var(--vp-muted);">${escapeHtml(_('com_no_items'))}</td></tr>`
        : comments
            .map((cm) => {
              const editHref = (cm.post_type === 'page' ? '/admin/pages/edit/' : '/admin/posts/edit/') + cm.content_id;
              const badgeCls = cm.status === 'approved' ? 'badge-ok' : cm.status === 'pending' ? 'badge-warn' : 'badge-bad';
              return `<tr>
        <td>
          <strong>${escapeHtml(cm.author_name)}</strong>
          ${cm.author_email ? `<div style="font-size:11.5px;color:var(--vp-muted);">${escapeHtml(cm.author_email)}</div>` : ''}
          <div style="font-size:11px;color:var(--vp-muted);">${escapeHtml(cm.created_at || '')}</div>
        </td>
        <td style="max-width:380px;line-height:1.5;">${escapeHtml(cm.body)}</td>
        <td><a href="${editHref}">${escapeHtml(cm.content_title || `#${cm.content_id}`)}</a></td>
        <td><span class="badge ${badgeCls}">${escapeHtml(cm.status)}</span></td>
        <td style="white-space:nowrap;">
          ${cm.status !== 'approved' ? `<button type="button" class="btn btn-sm btn-primary com-mod-btn" data-id="${cm.id}" data-act="approve">${escapeHtml(_('com_approve'))}</button>` : `<button type="button" class="btn btn-sm com-mod-btn" data-id="${cm.id}" data-act="pending">${escapeHtml(_('com_unapprove'))}</button>`}
          ${cm.status !== 'spam' ? `<button type="button" class="btn btn-sm com-mod-btn" data-id="${cm.id}" data-act="spam">${escapeHtml(_('com_mark_spam'))}</button>` : ''}
          ${cm.status !== 'trash' ? `<button type="button" class="btn btn-sm com-mod-btn" data-id="${cm.id}" data-act="trash">${escapeHtml(_('ed_trash'))}</button>` : `<button type="button" class="btn btn-sm btn-danger com-mod-btn" data-id="${cm.id}" data-act="delete">${escapeHtml(_('delete'))}</button>`}
        </td>
      </tr>`;
            })
            .join('')
    }
  </tbody>
</table>
</div>`;
}

export function renderLeadsView({ leads = [], counts = {}, statusFilter = 'all', forms = [], formFilter = '', emailEnabled = false, siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const formList = Array.isArray(forms) ? forms : [];
  const activeForm = String(formFilter || '').trim();
  const formQs = activeForm ? `&form=${encodeURIComponent(activeForm)}` : '';
  const hasSelectedInList = !activeForm || formList.some((f) => String(f.slug || '') === activeForm);
  const exportHref = `/api/admin/leads/export.csv${activeForm ? `?form=${encodeURIComponent(activeForm)}` : ''}`;
  const exportLabel = `${_('leads_export_csv')}${activeForm ? ` (${activeForm})` : ''}`;

  const CORE_PAYLOAD_KEYS = new Set(['name', 'full_name', 'fullname', 'email', 'message', 'subject', '__proto__', 'constructor', 'prototype']);
  const extractExtraFields = (payloadJson) => {
    if (!payloadJson) return [];
    try {
      const parsed = typeof payloadJson === 'string' ? JSON.parse(payloadJson) : payloadJson;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
      const src = parsed.fields && typeof parsed.fields === 'object' && !Array.isArray(parsed.fields) ? parsed.fields : parsed;
      const out = [];
      for (const k of Object.keys(src)) {
        const lower = String(k || '').toLowerCase();
        if (!lower || CORE_PAYLOAD_KEYS.has(lower)) continue;
        const val = src[k];
        if (val === undefined || val === null || val === '') continue;
        if (typeof val === 'object') continue;
        out.push([k, typeof val === 'boolean' ? (val ? 'Yes' : 'No') : String(val)]);
      }
      return out.slice(0, 20);
    } catch {
      return [];
    }
  };

  return `
<div class="vp-toolbar" style="margin-bottom:0.85rem;gap:0.65rem;flex-wrap:wrap;">
  <div class="vp-subtabs" style="margin:0;border-bottom:none;">
    <a href="/admin/leads?status=all${formQs}" class="${statusFilter === 'all' ? 'active' : ''}">${escapeHtml(_('com_all'))} <span class="badge" id="leads-tab-all">${Number(counts.all || 0)}</span></a>
    <a href="/admin/leads?status=new${formQs}" class="${statusFilter === 'new' ? 'active' : ''}">${escapeHtml(_('leads_new'))} <span class="badge ${counts.new ? 'badge-warn' : ''}" id="leads-tab-new">${Number(counts.new || 0)}</span></a>
    <a href="/admin/leads?status=read${formQs}" class="${statusFilter === 'read' ? 'active' : ''}">${escapeHtml(_('leads_read'))} <span class="badge badge-ok" id="leads-tab-read">${Number(counts.read || 0)}</span></a>
    <a href="/admin/leads?status=archived${formQs}" class="${statusFilter === 'archived' ? 'active' : ''}">${escapeHtml(_('leads_archived'))} <span class="badge" id="leads-tab-archived">${Number(counts.archived || 0)}</span></a>
  </div>
  <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
    <form method="GET" action="/admin/leads" style="display:inline-flex;align-items:center;gap:0.4rem;margin:0;">
      <input type="hidden" name="status" value="${escapeHtml(statusFilter)}">
      <select name="form" aria-label="Filter by form" style="width:auto;min-width:165px;">
        <option value="">${escapeHtml(_('leads_all_forms'))}</option>
        ${formList
          .map(
            (f) =>
              `<option value="${escapeHtml(f.slug || '')}" ${activeForm === String(f.slug || '') ? 'selected' : ''}>${escapeHtml(f.title || f.slug || '')}</option>`
          )
          .join('')}
        ${!hasSelectedInList ? `<option value="${escapeHtml(activeForm)}" selected>${escapeHtml(activeForm)}</option>` : ''}
      </select>
      <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
    </form>
    <a href="${escapeHtml(exportHref)}" class="btn btn-sm">${escapeHtml(exportLabel)}</a>
  </div>
</div>

<div class="vp-card" style="padding:0.75rem 1rem;margin-bottom:1rem;font-size:12.5px;color:var(--vp-muted);">
  ${escapeHtml(_('leads_endpoint_hint'))} <code>POST /api/leads</code> &middot; <code>POST /api/forms/:slug/submit</code>
</div>

<div class="vp-table-scroll">
<table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('leads_sender'))}</th>
      <th>${escapeHtml(_('leads_form'))}</th>
      <th>${escapeHtml(_('leads_message'))}</th>
      <th>${escapeHtml(_('status'))}</th>
      <th>${escapeHtml(_('actions'))}</th>
    </tr>
  </thead>
  <tbody>
    ${
      leads.length === 0
        ? `<tr><td colspan="5" style="color:var(--vp-muted);">${escapeHtml(_('leads_empty'))}</td></tr>`
        : leads
            .map((ld) => {
              const badgeCls = ld.status === 'new' ? 'badge-warn' : ld.status === 'read' ? 'badge-ok' : '';
              const extraFields = extractExtraFields(ld.payload_json);
              const leadPayload = escapeHtml(
                JSON.stringify({
                  id: Number(ld.id),
                  form_name: ld.form_name || 'contact',
                  name: ld.name || '',
                  email: ld.email || '',
                  subject: ld.subject || '',
                  message: ld.message || '',
                  page_url: ld.page_url || '',
                  lang: ld.lang || 'en',
                  status: ld.status || 'new',
                  created_at: ld.created_at || '',
                  extra_fields: extraFields,
                })
              );
              const rawMsg = String(ld.message || '').replace(/\s+/g, ' ').trim();
              const snippet = rawMsg.length > 160 ? `${rawMsg.slice(0, 157)}…` : rawMsg;
              return `<tr class="vp-lead-row ${ld.status === 'new' ? 'is-unread' : ''}" data-lead-id="${Number(ld.id)}" data-lead-status="${escapeHtml(ld.status || 'new')}" data-lead-json="${leadPayload}">
        <td>
          <strong>${escapeHtml(ld.name || ld.email)}</strong>
          <div style="font-size:11.5px;"><a href="mailto:${escapeHtml(ld.email)}">${escapeHtml(ld.email)}</a></div>
          <div style="font-size:11px;color:var(--vp-muted);">${escapeHtml(ld.created_at || '')}</div>
        </td>
        <td>
          <a href="/admin/leads?form=${encodeURIComponent(ld.form_name || 'contact')}" class="badge" style="text-decoration:none;">${escapeHtml(ld.form_name || 'contact')}</a>
          ${ld.page_url ? `<div style="font-size:11px;color:var(--vp-muted);margin-top:0.2rem;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(ld.page_url)}">${escapeHtml(ld.page_url)}</div>` : ''}
        </td>
        <td style="max-width:420px;">
          ${ld.subject ? `<div style="font-weight:600;margin-bottom:0.15rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ld.subject)}</div>` : ''}
          <div class="vp-lead-preview">${escapeHtml(snippet || '—')}</div>
          ${extraFields.length ? `<span class="badge" style="margin-top:0.3rem;font-size:0.7rem;">+${extraFields.length} ${escapeHtml(_('leads_custom_fields'))}</span>` : ''}
        </td>
        <td><span class="badge vp-lead-status-badge ${badgeCls}">${escapeHtml(ld.status)}</span></td>
        <td style="white-space:nowrap;">
          <div style="display:inline-flex;gap:0.35rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm vp-lead-open-btn">${ICONS.eye} <span>${escapeHtml(_('leads_open_btn'))}</span></button>
            ${ld.status !== 'archived' ? `<form method="POST" action="/api/admin/leads/status" style="margin:0;"><input type="hidden" name="id" value="${ld.id}"><input type="hidden" name="status" value="archived"><button type="submit" class="btn btn-sm">${escapeHtml(_('leads_archive'))}</button></form>` : ''}
            <form method="POST" action="/api/admin/leads/delete" style="margin:0;"><input type="hidden" name="id" value="${ld.id}"><button type="submit" class="btn btn-sm btn-danger">${escapeHtml(_('delete'))}</button></form>
          </div>
        </td>
      </tr>`;
            })
            .join('')
    }
  </tbody>
</table>
</div>

<div class="modal-backdrop" id="lead-reader-modal" role="dialog" aria-modal="true" aria-labelledby="lead-reader-title">
  <div class="modal-box" style="max-width:680px;max-height:88vh;overflow-y:auto;">
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;margin-bottom:0.85rem;padding-bottom:0.75rem;border-bottom:1px solid var(--vp-border);">
      <div style="min-width:0;">
        <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.25rem;">
          <h2 id="lead-reader-title" style="margin:0;font-size:1.15rem;">—</h2>
          <span class="badge" id="lead-reader-status">new</span>
          <span class="badge" id="lead-reader-form">contact</span>
        </div>
        <div style="font-size:0.84rem;color:var(--vp-muted);display:flex;flex-wrap:wrap;gap:0.65rem;">
          <a id="lead-reader-email" href="mailto:">—</a>
          <span id="lead-reader-date">—</span>
        </div>
        <div id="lead-reader-page-wrap" style="font-size:0.78rem;color:var(--vp-muted);margin-top:0.2rem;word-break:break-all;display:none;">
          <strong>${escapeHtml(_('leads_source_page'))}:</strong> <span id="lead-reader-page"></span>
        </div>
      </div>
      <button type="button" id="lead-reader-close" class="btn btn-sm" aria-label="Close">✕</button>
    </div>

    <div id="lead-reader-subject" style="font-weight:600;font-size:0.96rem;margin-bottom:0.5rem;display:none;"></div>
    <div id="lead-reader-body" style="padding:0.9rem 1rem;border-radius:10px;background:var(--vp-surface-2);border:1px solid var(--vp-border);white-space:pre-wrap;word-break:break-word;line-height:1.65;max-height:320px;overflow-y:auto;"></div>
    <div id="lead-reader-extra" style="display:none;margin-top:0.85rem;"></div>

    <div style="margin-top:1.1rem;padding-top:0.9rem;border-top:1px solid var(--vp-border);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem;">
        <strong style="font-size:0.9rem;">${escapeHtml(_('leads_reply_heading'))}</strong>
        <a id="lead-reader-mailto" href="mailto:" class="btn btn-sm">${ICONS.mail} <span>${escapeHtml(_('leads_reply_mailto'))}</span></a>
      </div>
      ${
        emailEnabled
          ? `<form id="lead-reply-form" data-sending="${escapeHtml(_('leads_reply_sending'))}" data-send="${escapeHtml(_('leads_reply_send'))}" data-sent="${escapeHtml(_('leads_reply_sent'))}">
        <input type="hidden" id="lead-reply-id" value="">
        <div class="form-row" style="margin-bottom:0.6rem;">
          <label for="lead-reply-subject" style="font-size:0.8rem;">${escapeHtml(_('leads_reply_subject'))}</label>
          <input id="lead-reply-subject" type="text" required maxlength="200" value="">
        </div>
        <div class="form-row" style="margin-bottom:0.75rem;">
          <label for="lead-reply-message" style="font-size:0.8rem;">${escapeHtml(_('leads_reply_message'))}</label>
          <textarea id="lead-reply-message" rows="4" required maxlength="5000"></textarea>
        </div>
        <div id="lead-reply-feedback" style="display:none;margin-bottom:0.65rem;padding:0.5rem 0.75rem;border-radius:8px;font-size:0.83rem;"></div>
        <div style="display:flex;align-items:center;justify-content:flex-end;gap:0.5rem;">
          <button type="submit" id="lead-reply-submit" class="btn btn-primary btn-sm">${ICONS.send} <span>${escapeHtml(_('leads_reply_send'))}</span></button>
        </div>
      </form>`
          : `<p style="margin:0;font-size:0.82rem;color:var(--vp-muted);">${escapeHtml(_('leads_reply_setup_hint'))} <a href="/admin/connectors?tab=email">${escapeHtml(_('leads_configure_email'))} ${isRtlLang(admLang) ? '←' : '→'}</a></p>`
      }
    </div>
  </div>
</div>`;
}

export function renderContentTypesView({ types = [], presets = {}, siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const presetEntries = Object.entries(presets);
  return `
<div class="vp-toolbar" style="margin-bottom:0.85rem;">
  <p style="margin:0;font-size:13px;color:var(--vp-muted);">${escapeHtml(_('ct_subtitle'))}</p>
  <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
    <a href="/api/v1/types.d.ts" download="vyplo.d.ts" class="btn btn-sm">${ICONS.code} ${escapeHtml(_('ct_download_dts'))}</a>
    <button type="button" class="btn btn-primary" id="open-new-ct-btn">${escapeHtml(_('ct_new_btn'))}</button>
  </div>
</div>

${
  types.length === 0
    ? `<div class="vp-card" style="color:var(--vp-muted);">${escapeHtml(_('ct_no_items'))}</div>`
    : `<div class="section-cards">
  ${types
    .map((ct) => {
      const payload = escapeHtml(
        JSON.stringify({
          id: ct.id,
          slug: ct.slug,
          name: ct.name,
          singular_name: ct.singular_name,
          description: ct.description,
          public_archive: ct.public_archive === 1,
          fields: ct.fields || [],
        })
      );
      return `<div class="section-card">
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.5rem;">
      <div>
        <strong style="font-size:15px;">${escapeHtml(ct.name)}</strong>
        <div style="font-size:11.5px;color:var(--vp-muted);font-family:monospace;">/api/v1/collections/${escapeHtml(ct.slug)}</div>
      </div>
      <span class="badge badge-ok">${Number(ct.item_count || 0)} items</span>
    </div>
    <p style="margin:0;font-size:12.5px;color:var(--vp-muted);line-height:1.5;">${escapeHtml(ct.description || '—')}</p>
    <div class="section-tags">
      ${(ct.fields || []).map((f) => `<span class="badge">${escapeHtml(f.key)}: ${escapeHtml(f.type)}</span>`).join('')}
    </div>
    <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:auto;padding-top:0.5rem;border-top:1px solid var(--vp-border);">
      <a href="/admin/collections/${encodeURIComponent(ct.slug)}" class="btn btn-sm btn-primary">${escapeHtml(_('ct_manage_items'))} ${isRtlLang(admLang) ? '←' : '→'}</a>
      <button type="button" class="btn btn-sm ct-edit-btn" data-ct='${payload}'>${escapeHtml(_('edit'))}</button>
      <button type="button" class="btn btn-sm btn-danger ct-del-btn" data-id="${ct.id}">${escapeHtml(_('delete'))}</button>
    </div>
  </div>`;
    })
    .join('')}
</div>`
}

<div class="modal-backdrop" id="content-type-modal">
  <div class="modal-box" style="max-width:680px;max-height:88vh;overflow-y:auto;">
    <div class="vp-toolbar">
      <h3 id="ct-modal-title" style="margin:0;">${escapeHtml(_('ct_new_btn').replace(/^\+\s*/, ''))}</h3>
      <button type="button" class="btn btn-sm" id="close-ct-modal">${escapeHtml(_('ed_close'))}</button>
    </div>
    ${
      presetEntries.length
        ? `<div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;margin-bottom:0.85rem;padding:0.55rem 0.75rem;background:var(--vp-surface-2);border-radius:8px;">
      <span style="font-size:11.5px;font-weight:700;color:var(--vp-muted);">${escapeHtml(_('ct_presets'))}:</span>
      ${presetEntries
        .map(
          ([k, p]) => `<button type="button" class="btn btn-sm ct-preset-btn" data-preset='${escapeHtml(JSON.stringify(p))}'>${escapeHtml(p.name)}</button>`
        )
        .join('')}
    </div>`
        : ''
    }
    <form id="ct-save-form">
      <input type="hidden" id="ctm-id">
      <div class="split-2 split-2-even">
        <div class="form-row"><label>${escapeHtml(_('name'))} *</label><input type="text" id="ctm-name" placeholder="e.g. Portfolio" required></div>
        <div class="form-row"><label>${escapeHtml(_('ct_singular'))}</label><input type="text" id="ctm-singular" placeholder="e.g. Project"></div>
      </div>
      <div class="split-2 split-2-even">
        <div class="form-row"><label>${escapeHtml(_('slug'))} *</label><input type="text" id="ctm-slug" placeholder="portfolio" required></div>
        <div class="form-row" style="display:flex;align-items:flex-end;padding-bottom:0.35rem;">
          <label style="display:flex;align-items:center;gap:0.45rem;margin:0;"><input type="checkbox" id="ctm-public" checked style="width:auto;"> ${escapeHtml(_('ct_public_archive'))}</label>
        </div>
      </div>
      <div class="form-row"><label>${escapeHtml(_('description'))}</label><input type="text" id="ctm-desc"></div>
      <div style="margin:0.85rem 0;">
        <div class="vp-toolbar" style="margin-bottom:0.5rem;">
          <strong style="font-size:13px;">${escapeHtml(_('ct_fields_label'))}</strong>
          <button type="button" class="btn btn-sm" id="ct-add-field-btn">${escapeHtml(_('ct_add_field'))}</button>
        </div>
        <div id="ct-fields-list" style="display:flex;flex-direction:column;gap:0.5rem;"></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:0.5rem;">
        <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
      </div>
      <div id="ctm-status" style="font-size:12px;margin-top:0.5rem;"></div>
    </form>
  </div>
</div>`;
}

export function renderCollectionItemsView({ contentType, items = [], statusFilter = '', q = '', primaryLang = 'en', siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const fields = contentType.fields || [];
  const colMode = normalizeSiteMode(siteConfig?.site_mode, 'fullstack');
  const colFront = normalizeFrontendUrl(siteConfig?.frontend_url || '');
  const colPublicHref =
    contentType.public_archive !== 1
      ? ''
      : colMode === 'fullstack'
      ? buildPublicPath(siteConfig, primaryLang, `c/${encodeURIComponent(contentType.slug)}`)
      : colMode === 'headless' && colFront.ok && colFront.value
      ? `${colFront.value}/${encodeURIComponent(contentType.slug)}`
      : '';
  return `
<div class="vp-toolbar" style="margin-bottom:0.85rem;">
  <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;">
    <a href="/admin/content-types" class="btn btn-sm">${isRtlLang(admLang) ? '→' : '←'} ${escapeHtml(_('col_back_types'))}</a>
    <code>/api/v1/collections/${escapeHtml(contentType.slug)}</code>
    ${colPublicHref ? `<a href="${escapeHtml(colPublicHref)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${escapeHtml(_('col_public_link'))} ↗</a>` : ''}
  </div>
  <button type="button" class="btn btn-primary" id="open-new-col-item-btn">${escapeHtml(_('col_new_item'))}</button>
</div>

<form method="GET" action="/admin/collections/${encodeURIComponent(contentType.slug)}" class="vp-toolbar vp-card" style="padding:0.7rem;">
  <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;">
    <input type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(_('search_placeholder'))}" style="min-width:220px;">
    <select name="status" style="width:auto;">
      <option value="">${escapeHtml(_('all'))}</option>
      <option value="published" ${statusFilter === 'published' ? 'selected' : ''}>${escapeHtml(_('published'))}</option>
      <option value="draft" ${statusFilter === 'draft' ? 'selected' : ''}>${escapeHtml(_('draft'))}</option>
      <option value="trash" ${statusFilter === 'trash' ? 'selected' : ''}>${escapeHtml(_('trash'))}</option>
    </select>
    <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
  </div>
</form>

<div class="vp-table-scroll">
<table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('title_label'))}</th>
      <th>${escapeHtml(_('slug'))}</th>
      <th>${escapeHtml(_('status'))}</th>
      <th>${escapeHtml(_('author'))}</th>
      <th>${escapeHtml(_('actions'))}</th>
    </tr>
  </thead>
  <tbody>
    ${
      items.length === 0
        ? `<tr><td colspan="5" style="color:var(--vp-muted);">${escapeHtml(_('col_no_items'))}</td></tr>`
        : items
            .map((it) => {
              const payload = escapeHtml(
                JSON.stringify({
                  id: it.id,
                  title: it.title,
                  slug: it.slug,
                  status: it.status,
                  data: it.data || {},
                })
              );
              const badgeCls = it.status === 'published' ? 'badge-ok' : it.status === 'draft' ? 'badge-warn' : 'badge-bad';
              return `<tr>
        <td><strong>${escapeHtml(it.title)}</strong></td>
        <td><code>${escapeHtml(it.slug)}</code></td>
        <td><span class="badge ${badgeCls}">${escapeHtml(it.status)}</span></td>
        <td style="font-size:12.5px;color:var(--vp-muted);">${escapeHtml(it.author_name || 'Admin')}</td>
        <td style="white-space:nowrap;">
          <button type="button" class="btn btn-sm col-item-edit-btn" data-item='${payload}'>${escapeHtml(_('edit'))}</button>
          <button type="button" class="btn btn-sm btn-danger col-item-del-btn" data-id="${it.id}">${escapeHtml(_('delete'))}</button>
        </td>
      </tr>`;
            })
            .join('')
    }
  </tbody>
</table>
</div>

<div class="modal-backdrop" id="col-item-modal" data-type-id="${contentType.id}" data-fields='${escapeHtml(JSON.stringify(fields))}'>
  <div class="modal-box" style="max-width:640px;max-height:88vh;overflow-y:auto;">
    <div class="vp-toolbar">
      <h3 id="ci-modal-title" style="margin:0;">${escapeHtml(contentType.singular_name || contentType.name)}</h3>
      <button type="button" class="btn btn-sm" id="close-col-item-modal">${escapeHtml(_('ed_close'))}</button>
    </div>
    <form id="col-item-save-form">
      <input type="hidden" id="cim-id">
      <div class="split-2 split-2-even">
        <div class="form-row"><label>${escapeHtml(_('title_label'))} *</label><input type="text" id="cim-title" required></div>
        <div class="form-row"><label>${escapeHtml(_('slug'))}</label><input type="text" id="cim-slug" placeholder="auto-generated"></div>
      </div>
      <div class="form-row">
        <label>${escapeHtml(_('status'))}</label>
        <select id="cim-status">
          <option value="draft">${escapeHtml(_('draft'))}</option>
          <option value="published">${escapeHtml(_('published'))}</option>
          <option value="trash">${escapeHtml(_('trash'))}</option>
        </select>
      </div>
      <div id="cim-dynamic-fields"></div>
      <div style="display:flex;justify-content:flex-end;margin-top:0.85rem;">
        <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
      </div>
      <div id="cim-status-msg" style="font-size:12px;margin-top:0.5rem;"></div>
    </form>
  </div>
</div>`;
}

export function renderImportTransferView({ tab = 'wxr', importedFlag = false, primaryLang = 'en', siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const langOptions = ADMIN_LANGS.map(
    (l) => `<option value="${escapeHtml(l)}" ${primaryLang === l ? 'selected' : ''}>${escapeHtml(l.toUpperCase())} — ${escapeHtml(ADMIN_LANG_LABELS[l])}</option>`
  ).join('');

  const renderImportOptions = (redirId, mediaId) => `
    <div class="vp-imp-check-group">
      <label class="vp-imp-check" for="${escapeHtml(redirId)}">
        <input type="checkbox" id="${escapeHtml(redirId)}" name="create_redirects" value="1" checked>
        <span>${escapeHtml('Create automatic 301 redirects for changed permalinks')}</span>
      </label>
      <label class="vp-imp-check" for="${escapeHtml(mediaId)}">
        <input type="checkbox" id="${escapeHtml(mediaId)}" name="download_media" value="1">
        <span>${escapeHtml('Download & host images locally in Vyplo Media — SSRF-safe raster only')}</span>
      </label>
    </div>`;

  const stepBanner = `
<div class="vp-imp-steps" role="region" aria-label="${escapeHtml('Zero-SEO-Loss Migration Steps')}">
  <div class="vp-imp-steps-track">
    <span class="vp-imp-step-pill active">${escapeHtml('1. Choose Source')}</span>
    <span class="vp-imp-step-arrow vp-dir-flip" aria-hidden="true">→</span>
    <span class="vp-imp-step-pill">${escapeHtml('2. Dry-Run SEO Audit')}</span>
    <span class="vp-imp-step-arrow vp-dir-flip" aria-hidden="true">→</span>
    <span class="vp-imp-step-pill">${escapeHtml('3. Import & Download Manifest')}</span>
  </div>
  <div class="vp-imp-steps-note">
    ${ICONS.shield}
    <span>${escapeHtml('Zero-SEO-Loss: preserves exact slugs, Rank Math/Yoast meta, Custom JSON-LD schemas & auto-301 redirects')}</span>
  </div>
</div>`;

  const verifyBanner = `
<div class="vp-imp-steps" role="region" aria-label="${escapeHtml('Post-Migration SEO Audit Steps')}">
  <div class="vp-imp-steps-track">
    <span class="vp-imp-step-pill active">${escapeHtml('1. Select Manifest or Auto-Audit')}</span>
    <span class="vp-imp-step-arrow vp-dir-flip" aria-hidden="true">→</span>
    <span class="vp-imp-step-pill">${escapeHtml('2. Verify 301s, Meta, JSON-LD & Images')}</span>
    <span class="vp-imp-step-arrow vp-dir-flip" aria-hidden="true">→</span>
    <span class="vp-imp-step-pill">${escapeHtml('3. Export JSON / CSV Diff Report')}</span>
  </div>
  <div class="vp-imp-steps-note">
    ${ICONS.shield}
    <span>${escapeHtml('Zero-SSRF local in-process audit + SSRF-hardened external HTTPS verifier')}</span>
  </div>
</div>`;

  const universalMapFields = [
    { key: 'title', label: 'Title' },
    { key: 'slug', label: 'Slug' },
    { key: 'body', label: 'Body / Content' },
    { key: 'summary', label: 'Summary / Excerpt' },
    { key: 'post_type', label: 'Post Type' },
    { key: 'status', label: 'Status' },
    { key: 'published_at', label: 'Published Date' },
    { key: 'seo_title', label: 'SEO Title' },
    { key: 'seo_description', label: 'SEO Meta Description' },
    { key: 'canonical_url', label: 'Canonical URL' },
    { key: 'focus_keyword', label: 'Focus Keyword' },
    { key: 'robots_noindex', label: 'Robots Noindex' },
    { key: 'schema', label: 'Custom JSON-LD Schema' },
    { key: 'featured_image', label: 'Featured Image URL' },
    { key: 'old_path', label: 'Old Path / URL (301)' },
    { key: 'categories', label: 'Categories' },
    { key: 'tags', label: 'Tags' },
  ];

  return `
<div class="vp-subtabs">
  <a href="/admin/import?tab=wxr" class="${tab === 'wxr' ? 'active' : ''}">${escapeHtml('WordPress (XML & API)')}</a>
  <a href="/admin/import?tab=ghost" class="${tab === 'ghost' ? 'active' : ''}">${escapeHtml('Ghost (.json)')}</a>
  <a href="/admin/import?tab=sanity" class="${tab === 'sanity' ? 'active' : ''}">${escapeHtml('Sanity (.ndjson)')}</a>
  <a href="/admin/import?tab=markdown" class="${tab === 'markdown' ? 'active' : ''}">${escapeHtml('Markdown / MDX')}</a>
  <a href="/admin/import?tab=universal" class="${tab === 'universal' ? 'active' : ''}">${escapeHtml('Universal (Payload, Strapi, Directus…)')}</a>
  <a href="/admin/import?tab=verify" class="${tab === 'verify' ? 'active' : ''}">${escapeHtml('SEO Verify & Diff')}</a>
  <a href="/admin/import?tab=backup" class="${tab === 'backup' ? 'active' : ''}">${escapeHtml('Vyplo Backup')}</a>
</div>

${tab === 'verify' ? verifyBanner : tab !== 'backup' ? stepBanner : ''}

${
  tab === 'wxr'
    ? `<div class="split-2 split-2-even">
  <div class="vp-card">
    <div class="widget-head">
      <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.upload} ${escapeHtml(_('imp_wxr_title'))}</span>
      <span class="badge">${escapeHtml('WXR .xml')}</span>
    </div>
    <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;margin-top:0;">${escapeHtml(_('imp_wxr_desc'))}</p>
    <form id="wxr-import-form" method="POST" action="/api/admin/import/wxr" enctype="multipart/form-data">
      <div class="form-row">
        <label for="wxr-lang">${escapeHtml(_('imp_target_lang'))}</label>
        <select id="wxr-lang" name="lang">${langOptions}</select>
      </div>
      <div class="form-row">
        <label for="wxr-file">${escapeHtml(_('imp_wxr_file'))}</label>
        <input type="file" id="wxr-file" name="wxr" accept=".xml,application/xml,text/xml" required>
      </div>
      ${renderImportOptions('wxr-create-redirects', 'wxr-download-media')}
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
        <button type="button" class="btn" id="wxr-preview-btn">${ICONS.eye} ${escapeHtml('Dry-Run SEO Audit')}</button>
        <button type="submit" class="btn btn-primary" id="wxr-import-btn">${ICONS.upload} ${escapeHtml('Import Now')}</button>
      </div>
    </form>
    <div id="wxr-result" style="margin-top:1rem;font-size:13px;"></div>
  </div>

  <div class="vp-card">
    <div class="widget-head">
      <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.globe} ${escapeHtml('Authenticated WordPress REST API')}</span>
      <span class="badge badge-ok">${ICONS.lock} ${escapeHtml('HTTPS Owner Auth · Application Password')}</span>
    </div>
    <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;margin-top:0;">${escapeHtml('Connect directly to your WordPress site over HTTPS using an owner Application Password (Users → Profile → Application Passwords). Credentials are never stored.')}</p>
    <form id="wp-api-import-form" autocomplete="off">
      <div class="form-row">
        <label for="wp-api-url">${escapeHtml('WordPress Site URL (HTTPS)')}</label>
        <input type="url" id="wp-api-url" name="site_url" placeholder="https://your-wordpress-site.com" style="direction:ltr;text-align:left;" required>
      </div>
      <div class="form-row">
        <label for="wp-api-user">${escapeHtml('WordPress Username')}</label>
        <input type="text" id="wp-api-user" name="username" placeholder="WordPress username" autocomplete="username" required>
      </div>
      <div class="form-row">
        <label for="wp-api-pass">${escapeHtml('Application Password')}</label>
        <input type="password" id="wp-api-pass" name="app_password" placeholder="xxxx xxxx xxxx xxxx" autocomplete="new-password" style="direction:ltr;text-align:left;" required>
      </div>
      <div class="vp-imp-inline-row">
        <div class="form-row">
          <label for="wp-api-lang">${escapeHtml(_('imp_target_lang'))}</label>
          <select id="wp-api-lang" name="lang">${langOptions}</select>
        </div>
        <div class="form-row">
          <label for="wp-api-limit">${escapeHtml('Max Items')}</label>
          <input type="number" id="wp-api-limit" name="limit" value="50" min="1" max="100">
        </div>
      </div>
      ${renderImportOptions('wp-api-redirects', 'wp-api-media')}
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
        <button type="button" class="btn" id="wp-api-preview-btn">${ICONS.eye} ${escapeHtml('Dry-Run Audit')}</button>
        <button type="submit" class="btn btn-primary" id="wp-api-import-btn">${ICONS.globe} ${escapeHtml('Import via WP API')}</button>
      </div>
    </form>
    <div id="wp-api-result" style="margin-top:1rem;font-size:13px;"></div>
  </div>
</div>`
    : tab === 'ghost'
    ? `<div class="vp-card" style="max-width:780px;">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.posts} ${escapeHtml(_('imp_ghost_title'))}</span>
    <span class="badge">${escapeHtml('Ghost .json')}</span>
  </div>
  <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;margin-top:0;">${escapeHtml(_('imp_ghost_desc'))}</p>
  <form id="ghost-import-form" method="POST" action="/api/admin/import/ghost" enctype="multipart/form-data">
    <div class="form-row">
      <label for="ghost-lang">${escapeHtml(_('imp_target_lang'))}</label>
      <select id="ghost-lang" name="lang">${langOptions}</select>
    </div>
    <div class="form-row">
      <label for="ghost-file">${escapeHtml('Ghost Export (.json)')}</label>
      <input type="file" id="ghost-file" name="ghost" accept=".json,application/json" required>
    </div>
    ${renderImportOptions('ghost-create-redirects', 'ghost-download-media')}
    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
      <button type="button" class="btn" id="ghost-preview-btn">${ICONS.eye} ${escapeHtml('Dry-Run SEO Audit')}</button>
      <button type="submit" class="btn btn-primary" id="ghost-import-btn">${ICONS.upload} ${escapeHtml('Import Now')}</button>
    </div>
  </form>
  <div id="ghost-result" style="margin-top:1rem;font-size:13px;"></div>
</div>`
    : tab === 'sanity'
    ? `<div class="vp-card" style="max-width:780px;">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.layers} ${escapeHtml('Sanity (.ndjson) + Portable Text')}</span>
    <span class="badge">${escapeHtml('NDJSON · Portable Text')}</span>
  </div>
  <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;margin-top:0;">${escapeHtml('Upload a Sanity dataset export (.ndjson, .jsonl, or .json). Converts Portable Text blocks cleanly to Vyplo HTML, preserves slugs, SEO metadata, categories, and generates automatic 301 redirects.')}</p>
  <form id="sanity-import-form" method="POST" action="/api/admin/import/sanity" enctype="multipart/form-data">
    <div class="form-row">
      <label for="sanity-lang">${escapeHtml(_('imp_target_lang'))}</label>
      <select id="sanity-lang" name="lang">${langOptions}</select>
    </div>
    <div class="form-row">
      <label for="sanity-file">${escapeHtml('Sanity Export File (.ndjson / .jsonl / .json)')}</label>
      <input type="file" id="sanity-file" name="sanity" accept=".ndjson,.jsonl,.json,text/plain" required>
    </div>
    ${renderImportOptions('sanity-create-redirects', 'sanity-download-media')}
    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
      <button type="button" class="btn" id="sanity-preview-btn">${ICONS.eye} ${escapeHtml('Dry-Run SEO Audit')}</button>
      <button type="submit" class="btn btn-primary" id="sanity-import-btn">${ICONS.upload} ${escapeHtml('Import Sanity Export')}</button>
    </div>
  </form>
  <div id="sanity-result" style="margin-top:1rem;font-size:13px;"></div>
</div>`
    : tab === 'markdown'
    ? `<div class="vp-card" style="max-width:780px;">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.code} ${escapeHtml(_('imp_md_title'))}</span>
    <span class="badge">${escapeHtml('Multi-File .md / .mdx')}</span>
  </div>
  <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;margin-top:0;">${escapeHtml('Import TinaCMS, Keystatic, Astro, Hugo, Jekyll & Notion Markdown/MDX files with YAML/TOML frontmatter, SEO tags, canonicals, and alias redirects.')}</p>
  <form id="md-import-form" method="POST" action="/api/admin/import/markdown" enctype="multipart/form-data">
    <div class="form-row">
      <label for="md-lang">${escapeHtml(_('imp_target_lang'))}</label>
      <select id="md-lang" name="lang">${langOptions}</select>
    </div>
    <div class="form-row">
      <label for="md-file">${escapeHtml('Markdown / MDX Files (.md / .mdx — select one or multiple)')}</label>
      <input type="file" id="md-file" name="markdown_file" multiple accept=".md,.mdx,text/markdown,text/plain">
    </div>
    <div class="form-row">
      <label for="md-text">${escapeHtml('Or Paste Frontmatter + Markdown')}</label>
      <textarea id="md-text" name="markdown_text" rows="10" style="font-family:monospace;direction:ltr;text-align:left;" placeholder="---&#10;title: My Imported Post&#10;slug: my-imported-post&#10;status: published&#10;---&#10;&#10;## Heading&#10;Hello from **Markdown**!"></textarea>
    </div>
    ${renderImportOptions('md-create-redirects', 'md-download-media')}
    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
      <button type="button" class="btn" id="md-preview-btn">${ICONS.eye} ${escapeHtml('Dry-Run SEO Audit')}</button>
      <button type="submit" class="btn btn-primary" id="md-import-btn">${ICONS.upload} ${escapeHtml('Import Now')}</button>
    </div>
  </form>
  <div id="md-result" style="margin-top:1rem;font-size:13px;"></div>
</div>`
    : tab === 'universal'
    ? `<div class="vp-card" style="max-width:980px;">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.database} ${escapeHtml('Universal CMS & Custom Export Importer')}</span>
    <span class="badge">${escapeHtml('JSON · NDJSON · CSV')}</span>
  </div>
  <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;margin-top:0;">${escapeHtml('Auto-detect and map exports from Payload CMS, Strapi, Directus, Contentful, Cloudflare EmDash, Substack & Custom SQL JSON/CSV datasets with zero SEO loss.')}</p>
  <form id="univ-import-form" method="POST" action="/api/admin/import/universal" enctype="multipart/form-data">
    <div class="split-2 split-2-even">
      <div class="form-row">
        <label for="univ-lang">${escapeHtml(_('imp_target_lang'))}</label>
        <select id="univ-lang" name="lang">${langOptions}</select>
      </div>
      <div class="form-row">
        <label for="univ-file">${escapeHtml('Export File (.json, .ndjson, .jsonl, .csv)')}</label>
        <input type="file" id="univ-file" name="file" accept=".json,.ndjson,.jsonl,.csv,application/json,text/csv,text/plain" required>
      </div>
    </div>
    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.5rem;">
      <button type="button" class="btn" id="univ-inspect-btn">${ICONS.search} ${escapeHtml('1. Inspect & Auto-Detect Fields')}</button>
    </div>

    <div id="univ-detect-banner" class="vp-imp-banner" hidden></div>

    <div id="univ-mapping-box" hidden>
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.4rem;margin-top:0.75rem;">
        <strong style="font-size:0.86rem;">${escapeHtml('Field Mapping (Auto-Detected)')}</strong>
        <span style="font-size:0.76rem;color:var(--vp-muted);">${escapeHtml('Adjust any column or nested path before running Dry-Run SEO Audit')}</span>
      </div>
      <div class="vp-imp-map-grid">
        ${universalMapFields
          .map(
            (f) => `<label for="univ-map-${escapeHtml(f.key)}">
          <span>${escapeHtml(f.label)}</span>
          <select class="univ-map-sel" id="univ-map-${escapeHtml(f.key)}" data-map-key="${escapeHtml(f.key)}" name="map_${escapeHtml(f.key)}">
            <option value="">${escapeHtml('— Auto / Skip —')}</option>
          </select>
        </label>`
          )
          .join('')}
      </div>
    </div>

    ${renderImportOptions('univ-create-redirects', 'univ-download-media')}
    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
      <button type="button" class="btn" id="univ-preview-btn">${ICONS.eye} ${escapeHtml('2. Dry-Run SEO Audit')}</button>
      <button type="submit" class="btn btn-primary" id="univ-import-btn">${ICONS.upload} ${escapeHtml('3. Import Now')}</button>
    </div>
  </form>
  <div id="univ-result" style="margin-top:1rem;font-size:13px;"></div>
</div>`
    : tab === 'verify'
    ? `<div class="vp-card vp-ver-card" style="width:100%;min-width:0;max-width:min(1080px, 100%);">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.shield} ${escapeHtml('Post-Migration SEO & Diff Auditor')}</span>
    <span class="badge badge-ok">${escapeHtml('301s · Meta · Canonical · JSON-LD · Images')}</span>
  </div>
  <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;margin-top:0;">${escapeHtml('Verify that every migrated URL returns HTTP 200, old permalinks issue single-hop 301 redirects, SEO title/description/canonical tags match your migration manifest, JSON-LD schemas are valid, and local images load cleanly.')}</p>
  <form id="verify-audit-form" method="POST" action="/api/admin/import/verify" enctype="multipart/form-data">
    <div class="split-2 split-2-even">
      <div class="form-row">
        <label for="verify-source-mode">${escapeHtml('Audit Source')}</label>
        <select id="verify-source-mode" name="source_mode">
          <option value="auto" selected>${escapeHtml('Current Vyplo Site (Auto-Manifest from Published Content & 301 Redirects)')}</option>
          <option value="manifest">${escapeHtml('Upload or Paste migration-manifest.json')}</option>
        </select>
      </div>
      <div class="form-row">
        <label for="verify-target-mode">${escapeHtml('Target Environment')}</label>
        <select id="verify-target-mode" name="target_mode">
          <option value="local" selected>${escapeHtml('This Vyplo Instance (In-Process · Zero SSRF · Works on Workers & Localhost)')}</option>
          <option value="external">${escapeHtml('External Live / Decoupled Frontend URL (HTTPS · SSRF-Guarded)')}</option>
        </select>
      </div>
    </div>

    <div id="verify-manifest-group" hidden>
      <div class="form-row">
        <label for="verify-manifest-file">${escapeHtml('Upload migration-manifest.json')}</label>
        <input type="file" id="verify-manifest-file" name="manifest_file" accept=".json,application/json">
      </div>
      <div class="form-row">
        <label for="verify-manifest-json">${escapeHtml('Or Paste Manifest JSON')}</label>
        <textarea id="verify-manifest-json" name="manifest_json" rows="7" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;direction:ltr;text-align:left;" placeholder='{"entries":[{"old_path":"/2024/old-post","new_path":"/en/old-post","seo_title":"..."}]}'></textarea>
      </div>
    </div>

    <div id="verify-external-url-group" class="form-row" hidden>
      <label for="verify-target-url">${escapeHtml('External Live / Decoupled Frontend URL (HTTPS)')}</label>
      <input type="url" id="verify-target-url" name="target_url" placeholder="https://your-live-site.com" style="direction:ltr;text-align:left;">
      <div style="font-size:0.75rem;color:var(--vp-muted);margin-top:0.32rem;">${escapeHtml('SSRF-hardened: blocks localhost, private RFC1918 networks, link-local, and cloud metadata IPs. Use the CLI command below for local dev servers.')}</div>
    </div>

    <div class="vp-ver-options-row">
      <div class="vp-ver-options-checks">
        <label class="vp-imp-check" for="verify-check-images">
          <input type="checkbox" id="verify-check-images" name="check_images" value="1" checked>
          <span>${escapeHtml('Verify local/same-origin images (HTTP 200)')}</span>
        </label>
        <label class="vp-imp-check" for="verify-include-drafts">
          <input type="checkbox" id="verify-include-drafts" name="include_drafts" value="1">
          <span>${escapeHtml('Audit drafts & scheduled posts')}</span>
        </label>
      </div>
      <label class="vp-ver-max-wrap" for="verify-max-entries">
        <span>${escapeHtml('Max URLs')}</span>
        <input type="number" id="verify-max-entries" name="max_entries" min="1" max="50" value="50">
      </label>
    </div>

    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
      <button type="submit" class="btn btn-primary" id="verify-run-btn">${ICONS.shield} ${escapeHtml('Run Post-Migration SEO Audit')}</button>
      <button type="button" class="btn" id="verify-preview-manifest-btn">${ICONS.eye} ${escapeHtml('Load Auto-Manifest JSON')}</button>
    </div>
  </form>

  <div class="vp-ver-cli-box" role="note">
    <div style="display:flex;align-items:flex-start;gap:0.5rem;min-width:0;max-width:100%;flex:1 1 220px;">
      <span style="color:var(--vp-accent);margin-top:0.1rem;flex-shrink:0;">${ICONS.code}</span>
      <div style="min-width:0;max-width:100%;flex:1;">
        <div style="font-weight:600;color:var(--vp-text);margin-bottom:0.2rem;">${escapeHtml('Auditing a local Next.js / Astro / Vite dev server or 50+ URLs?')}</div>
        <code id="verify-cli-cmd">npx vyplo verify --manifest migration-manifest.json --url http://localhost:3000</code>
      </div>
    </div>
    <button type="button" class="btn btn-sm" id="verify-copy-cli-btn">${ICONS.copy} ${escapeHtml('Copy CLI')}</button>
  </div>

  <div id="verify-result" style="margin-top:1.15rem;min-width:0;max-width:100%;overflow-x:auto;"></div>
</div>`
    : `<div class="split-2">
  <div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('backup_title'))}</h3>
    <p style="font-size:13px;color:var(--vp-muted);line-height:1.55;">${escapeHtml(_('backup_desc'))}</p>
    <p style="font-size:12px;color:var(--vp-accent);background:var(--vp-accent-soft);padding:0.65rem 0.75rem;border-radius:8px;line-height:1.5;">${escapeHtml(_('imp_backup_safe_note'))}</p>
    <a href="/api/admin/export" class="btn btn-primary">${escapeHtml(_('download_backup'))}</a>
  </div>
  <div class="vp-card">
    <h3 style="margin-top:0;">${escapeHtml(_('import_title'))}</h3>
    ${importedFlag ? `<div class="badge badge-ok" style="margin-bottom:0.75rem;">Backup imported ✓</div>` : ''}
    <form id="vyplo-backup-import-form" method="POST" action="/api/admin/import" enctype="multipart/form-data">
      <div class="form-row">
        <label>${escapeHtml(_('select_backup_file'))}</label>
        <input type="file" id="backup-json-file" name="backup" accept=".json,application/json" required>
      </div>
      <button type="submit" class="btn btn-primary">${escapeHtml(_('imp_restore_btn'))}</button>
    </form>
    <div id="backup-import-result" style="margin-top:0.85rem;font-size:12.5px;"></div>
  </div>
</div>`
}`;
}

export function renderAuditLogView({ rows = [], total = 0, actions = [], actionFilter = 'all', search = '', siteConfig = {} }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  return `
<div class="vp-toolbar" style="margin-bottom:1rem;">
  <div>
    <p style="margin:0;font-size:13px;color:var(--vp-muted);">${escapeHtml(_('audit_log_sub'))} (${Number(total || 0)})</p>
  </div>
  <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;">
    <form method="GET" action="/admin/audit-log" style="display:flex;gap:0.4rem;flex-wrap:wrap;margin:0;">
      <select name="action" style="width:auto;min-width:160px;">
        <option value="all">${escapeHtml(_('all'))}</option>
        ${actions.map((a) => `<option value="${escapeHtml(a)}" ${actionFilter === a ? 'selected' : ''}>${escapeHtml(a)}</option>`).join('')}
      </select>
      <input type="search" name="q" value="${escapeHtml(search)}" placeholder="${escapeHtml(_('search_placeholder'))}" style="width:200px;">
      <button type="submit" class="btn btn-sm">${escapeHtml(_('filter'))}</button>
    </form>
    <a href="/api/admin/audit-log/export.csv" class="btn btn-sm btn-primary">${escapeHtml(_('audit_export_csv'))}</a>
  </div>
</div>

<div class="vp-table-scroll">
<table class="vp-table">
  <thead>
    <tr>
      <th>${escapeHtml(_('date'))}</th>
      <th>${escapeHtml(_('audit_actor'))}</th>
      <th>${escapeHtml(_('audit_action'))}</th>
      <th>${escapeHtml(_('audit_resource'))}</th>
      <th>${escapeHtml(_('audit_details'))}</th>
    </tr>
  </thead>
  <tbody>
    ${
      rows.length
        ? rows
            .map(
              (r) => `<tr>
      <td style="white-space:nowrap;font-size:12px;color:var(--vp-muted);">${escapeHtml(r.created_at || '')}</td>
      <td><strong>${escapeHtml(r.actor_name || 'System')}</strong></td>
      <td><span class="badge">${escapeHtml(r.action || '')}</span></td>
      <td style="font-family:monospace;font-size:12px;">${escapeHtml(r.resource_type || '')}${r.resource_id ? ` #${escapeHtml(r.resource_id)}` : ''}</td>
      <td style="font-size:12px;color:var(--vp-muted);max-width:360px;word-break:break-word;">${escapeHtml(r.details_json || '{}')}</td>
    </tr>`
            )
            .join('')
        : `<tr><td colspan="5" style="color:var(--vp-muted);text-align:center;padding:1.5rem;">${escapeHtml(_('audit_empty'))}</td></tr>`
    }
  </tbody>
</table>
</div>`;
}

function renderGoogleAnalyticsSection({ googleStatus = null, googleReport = null, days = 30, siteConfig = {}, _ }) {
  const isConnected = Boolean(googleStatus?.configured);
  if (!isConnected) {
    return `<div class="vp-card" id="vp-google-analytics-section" style="margin-top:1rem;">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.chart} ${escapeHtml(_('google_api_title'))}</span>
    <span class="badge">${escapeHtml(_('google_api_status_disconnected'))}</span>
  </div>
  <p style="font-size:0.84rem;color:var(--vp-muted);margin:0 0 0.85rem;line-height:1.5;">${escapeHtml(_('google_api_desc'))} Connect a free read-only Service Account JSON in <strong>Settings &amp; SEO &gt; ${escapeHtml(_('tab_analytics'))}</strong>.</p>
  <a href="/admin/settings?tab=analytics" class="btn btn-sm btn-primary">${escapeHtml(_('configure'))}</a>
</div>`;
  }

  const fmtInt = (v) => Math.round(Number(v) || 0).toLocaleString('en-US');
  const fmtCtr = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return '0.00%';
    return `${(n <= 1 ? n * 100 : n).toFixed(2)}%`;
  };
  const fmtPos = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n.toFixed(1) : '0.0';
  };
  const fmtTs = (v) => {
    const raw = String(v || '').trim();
    if (!raw) return '';
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(raw)
      ? `${raw.slice(0, 19).replace('T', ' ')} UTC`
      : raw;
  };

  const rawIdx = Number(googleStatus.gsc_account_index);
  const authIdx = Number.isFinite(rawIdx) ? Math.min(10, Math.max(0, Math.trunc(rawIdx))) : 0;
  const gscProp = googleStatus.gsc_property ? String(googleStatus.gsc_property).trim() : '';
  const ga4Id = googleStatus.ga4_property_id ? String(googleStatus.ga4_property_id).trim().replace(/^properties\//, '') : '';
  const gscUrl = gscProp
    ? `https://search.google.com/search-console?resource_id=${encodeURIComponent(gscProp)}&authuser=${authIdx}`
    : '';
  const ga4Url = /^\d+$/.test(ga4Id)
    ? `https://analytics.google.com/analytics/web/#/p${ga4Id}/reports/intelligenthome`
    : '';

  const fetchedAt = fmtTs(
    googleReport?.fetched_at ||
      googleReport?.fetchedAt ||
      googleReport?.cached_at ||
      googleReport?.cachedAt ||
      googleReport?.updated_at ||
      googleReport?.updatedAt ||
      ''
  );
  const gscErr = googleReport?.errors?.gsc ? String(googleReport.errors.gsc) : '';
  const ga4Err = googleReport?.errors?.ga4 ? String(googleReport.errors.ga4) : '';
  const gsc = googleReport?.gsc && typeof googleReport.gsc === 'object' ? googleReport.gsc : null;
  const ga4 = googleReport?.ga4 && typeof googleReport.ga4 === 'object' ? googleReport.ga4 : null;
  const googleDays = Number(days) === 7 ? 7 : Number(days) === 90 ? 90 : 28;
  const reportDays = Number(googleReport?.days) || googleDays;

  let gscHtml = '';
  if (gsc) {
    const totals = gsc.totals && typeof gsc.totals === 'object' ? gsc.totals : gsc.summary && typeof gsc.summary === 'object' ? gsc.summary : gsc;
    const queries = Array.isArray(gsc.topQueries) ? gsc.topQueries : Array.isArray(gsc.top_queries) ? gsc.top_queries : Array.isArray(gsc.queries) ? gsc.queries : [];
    const pages = Array.isArray(gsc.topPages) ? gsc.topPages : Array.isArray(gsc.top_pages) ? gsc.top_pages : Array.isArray(gsc.pages) ? gsc.pages : [];
    gscHtml = `<div style="margin-top:0.25rem;margin-bottom:1.15rem;">
    <div style="font-size:0.78rem;font-weight:600;color:var(--vp-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:0.55rem;">Google Search Console (${reportDays}d)</div>
    <div class="vp-grid" style="margin-bottom:0.9rem;">
      <div class="vp-stat"><div class="vp-stat-num">${fmtInt(totals.clicks)}</div><div class="vp-stat-label">${escapeHtml(_('google_api_clicks'))}</div></div>
      <div class="vp-stat"><div class="vp-stat-num">${fmtInt(totals.impressions)}</div><div class="vp-stat-label">${escapeHtml(_('google_api_impressions'))}</div></div>
      <div class="vp-stat"><div class="vp-stat-num">${fmtCtr(totals.ctr)}</div><div class="vp-stat-label">${escapeHtml(_('google_api_ctr'))}</div></div>
      <div class="vp-stat"><div class="vp-stat-num">${fmtPos(totals.position ?? totals.avg_position ?? totals.avgPosition)}</div><div class="vp-stat-label">${escapeHtml(_('google_api_position'))}</div></div>
    </div>
    <div class="dash-widgets">
      <div class="vp-card" style="margin-bottom:0;background:var(--vp-surface-2);">
        <div class="widget-head"><span>${escapeHtml(_('google_api_top_queries'))}</span></div>
        <div class="vp-table-scroll">
          <table class="vp-table" style="box-shadow:none;">
            <thead><tr><th>Query</th><th>${escapeHtml(_('google_api_clicks'))}</th><th>${escapeHtml(_('google_api_impressions'))}</th><th>${escapeHtml(_('google_api_ctr'))}</th><th>${escapeHtml(_('google_api_position'))}</th></tr></thead>
            <tbody>${
              queries.length
                ? queries
                    .map((q) => {
                      const label = q?.query ?? (Array.isArray(q?.keys) ? q.keys[0] : '');
                      return `<tr><td>${escapeHtml(String(label || ''))}</td><td><strong>${fmtInt(q?.clicks)}</strong></td><td>${fmtInt(q?.impressions)}</td><td>${fmtCtr(q?.ctr)}</td><td>${fmtPos(q?.position)}</td></tr>`;
                    })
                    .join('')
                : `<tr><td colspan="5" style="color:var(--vp-muted);">No data</td></tr>`
            }</tbody>
          </table>
        </div>
      </div>
      <div class="vp-card" style="margin-bottom:0;background:var(--vp-surface-2);">
        <div class="widget-head"><span>${escapeHtml(_('analytics_top_pages'))}</span></div>
        <div class="vp-table-scroll">
          <table class="vp-table" style="box-shadow:none;">
            <thead><tr><th>Page</th><th>${escapeHtml(_('google_api_clicks'))}</th><th>${escapeHtml(_('google_api_impressions'))}</th><th>${escapeHtml(_('google_api_ctr'))}</th><th>${escapeHtml(_('google_api_position'))}</th></tr></thead>
            <tbody>${
              pages.length
                ? pages
                    .map((p) => {
                      const label = p?.page ?? p?.url ?? (Array.isArray(p?.keys) ? p.keys[0] : '');
                      return `<tr><td style="font-family:monospace;font-size:12px;word-break:break-all;">${escapeHtml(String(label || ''))}</td><td><strong>${fmtInt(p?.clicks)}</strong></td><td>${fmtInt(p?.impressions)}</td><td>${fmtCtr(p?.ctr)}</td><td>${fmtPos(p?.position)}</td></tr>`;
                    })
                    .join('')
                : `<tr><td colspan="5" style="color:var(--vp-muted);">No data</td></tr>`
            }</tbody>
          </table>
        </div>
      </div>
    </div>
  </div>`;
  }

  let ga4Html = '';
  if (ga4) {
    const totals = ga4.totals && typeof ga4.totals === 'object' ? ga4.totals : ga4.summary && typeof ga4.summary === 'object' ? ga4.summary : ga4;
    const engagedVal = totals.engagedSessions ?? totals.engaged_sessions;
    const viewsVal = totals.screenPageViews ?? totals.pageViews ?? totals.page_views ?? totals.views;
    const landingPages = Array.isArray(ga4.topLandingPages)
      ? ga4.topLandingPages
      : Array.isArray(ga4.top_landing_pages)
      ? ga4.top_landing_pages
      : Array.isArray(ga4.landingPages)
      ? ga4.landingPages
      : Array.isArray(ga4.landing_pages)
      ? ga4.landing_pages
      : Array.isArray(ga4.topPages)
      ? ga4.topPages
      : Array.isArray(ga4.top_pages)
      ? ga4.top_pages
      : Array.isArray(ga4.pages)
      ? ga4.pages
      : [];
    const sources = Array.isArray(ga4.topSources)
      ? ga4.topSources
      : Array.isArray(ga4.top_sources)
      ? ga4.top_sources
      : Array.isArray(ga4.sources)
      ? ga4.sources
      : [];
    ga4Html = `<div style="margin-bottom:1.15rem;">
    <div style="font-size:0.78rem;font-weight:600;color:var(--vp-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:0.55rem;">Google Analytics 4 (${reportDays}d)</div>
    <div class="vp-grid" style="margin-bottom:0.9rem;">
      <div class="vp-stat"><div class="vp-stat-num">${fmtInt(totals.sessions)}</div><div class="vp-stat-label">${escapeHtml(_('google_api_sessions'))}</div></div>
      <div class="vp-stat"><div class="vp-stat-num">${fmtInt(totals.activeUsers ?? totals.active_users ?? totals.users ?? totals.totalUsers)}</div><div class="vp-stat-label">${escapeHtml(_('google_api_users'))}</div></div>
      ${engagedVal !== undefined && engagedVal !== null ? `<div class="vp-stat"><div class="vp-stat-num">${fmtInt(engagedVal)}</div><div class="vp-stat-label">Engaged Sessions</div></div>` : ''}
      ${viewsVal !== undefined && viewsVal !== null ? `<div class="vp-stat"><div class="vp-stat-num">${fmtInt(viewsVal)}</div><div class="vp-stat-label">Page Views</div></div>` : ''}
    </div>
    <div class="dash-widgets">
      <div class="vp-card" style="margin-bottom:0;background:var(--vp-surface-2);">
        <div class="widget-head"><span>Top Landing Pages</span></div>
        <div class="vp-table-scroll">
          <table class="vp-table" style="box-shadow:none;">
            <thead><tr><th>Page</th><th>${escapeHtml(_('google_api_sessions'))}</th><th>Views</th></tr></thead>
            <tbody>${
              landingPages.length
                ? landingPages
                    .map((p) => {
                      const label = p?.landingPage ?? p?.landing_page ?? p?.pagePath ?? p?.page_path ?? p?.page ?? p?.path ?? '';
                      const pViews = p?.screenPageViews ?? p?.pageViews ?? p?.page_views ?? p?.views;
                      return `<tr><td style="font-family:monospace;font-size:12px;word-break:break-all;">${escapeHtml(String(label || ''))}</td><td><strong>${fmtInt(p?.sessions)}</strong></td><td>${pViews !== undefined && pViews !== null ? fmtInt(pViews) : '-'}</td></tr>`;
                    })
                    .join('')
                : `<tr><td colspan="3" style="color:var(--vp-muted);">No data</td></tr>`
            }</tbody>
          </table>
        </div>
      </div>
      <div class="vp-card" style="margin-bottom:0;background:var(--vp-surface-2);">
        <div class="widget-head"><span>${escapeHtml(_('google_api_top_sources'))}</span></div>
        <div class="vp-table-scroll">
          <table class="vp-table" style="box-shadow:none;">
            <thead><tr><th>Source</th><th>${escapeHtml(_('google_api_sessions'))}</th><th>${escapeHtml(_('google_api_users'))}</th></tr></thead>
            <tbody>${
              sources.length
                ? sources
                    .map((s) => {
                      const base = s?.sourceMedium ?? s?.source_medium ?? s?.source ?? s?.sessionSource ?? s?.channel ?? s?.sessionDefaultChannelGroup ?? s?.name ?? '(direct)';
                      const med = !s?.sourceMedium && !s?.source_medium && s?.medium ? ` / ${s.medium}` : '';
                      const sUsers = s?.activeUsers ?? s?.active_users ?? s?.users ?? s?.totalUsers;
                      return `<tr><td>${escapeHtml(`${String(base || '(direct)')}${String(med)}`)}</td><td><strong>${fmtInt(s?.sessions)}</strong></td><td>${sUsers !== undefined && sUsers !== null ? fmtInt(sUsers) : '-'}</td></tr>`;
                    })
                    .join('')
                : `<tr><td colspan="3" style="color:var(--vp-muted);">No data</td></tr>`
            }</tbody>
          </table>
        </div>
      </div>
    </div>
  </div>`;
  }

  const baseFrontend = normalizeFrontendUrl(siteConfig?.frontend_url || '');
  const inspectPlaceholder = baseFrontend ? `${baseFrontend}/` : 'https://example.com/';

  return `<div class="vp-card" id="vp-google-analytics-section" style="margin-top:1rem;">
  <div class="widget-head">
    <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
      <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.chart} ${escapeHtml(_('google_api_title'))}</span>
      <span class="badge badge-ok">${escapeHtml(_('google_api_status_connected'))}</span>
      ${fetchedAt ? `<span style="font-size:0.76rem;font-weight:400;color:var(--vp-muted);">${escapeHtml(fetchedAt)}</span>` : ''}
    </div>
    <div style="display:flex;align-items:center;gap:0.4rem;flex-wrap:wrap;">
      ${gscUrl ? `<a href="${escapeHtml(gscUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${ICONS.externalLink} <span>GSC</span></a>` : ''}
      ${ga4Url ? `<a href="${escapeHtml(ga4Url)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${ICONS.externalLink} <span>GA4</span></a>` : ''}
      <form method="POST" action="/api/admin/google/refresh" style="margin:0;display:inline-flex;">
        <input type="hidden" name="days" value="${googleDays}">
        <button type="submit" class="btn btn-sm btn-primary">${ICONS.refresh} <span>${escapeHtml(_('google_api_refresh'))}</span></button>
      </form>
    </div>
  </div>
  ${
    gscErr || ga4Err
      ? `<div role="alert" style="background:rgba(245,158,11,0.14);border:1px solid rgba(245,158,11,0.4);border-radius:8px;padding:0.65rem 0.85rem;margin-bottom:0.9rem;font-size:0.82rem;color:var(--vp-text);line-height:1.45;">
    ${gscErr ? `<div><strong>GSC:</strong> ${escapeHtml(gscErr)}</div>` : ''}
    ${ga4Err ? `<div><strong>GA4:</strong> ${escapeHtml(ga4Err)}</div>` : ''}
  </div>`
      : ''
  }
  ${!googleReport || (!gsc && !ga4 && !gscErr && !ga4Err) ? `<div style="font-size:0.84rem;color:var(--vp-muted);padding:0.25rem 0 0.5rem;">${escapeHtml(_('google_api_no_cache'))}</div>` : `${gscHtml}${ga4Html}`}
  ${
    gscProp
      ? `<div style="margin-top:0.85rem;padding-top:0.9rem;border-top:1px solid var(--vp-border);">
    <div style="display:flex;align-items:center;gap:0.4rem;font-weight:600;font-size:0.88rem;margin-bottom:0.55rem;">${ICONS.search} <span>${escapeHtml(_('google_api_inspect_title'))}</span></div>
    <form id="vp-gsc-inspect-form" style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;max-width:760px;">
      <input id="vp-gsc-inspect-url" type="url" name="url" required placeholder="${escapeHtml(inspectPlaceholder)}" style="flex:1;min-width:220px;direction:ltr;text-align:left;">
      <button type="submit" class="btn btn-sm btn-primary">${escapeHtml(_('google_api_inspect_btn'))}</button>
    </form>
    <div id="vp-gsc-inspect-result" style="margin-top:0.75rem;" aria-live="polite"></div>
  </div>`
      : ''
  }
</div>`;
}

export function renderAnalyticsView({ summary = {}, commentStats = {}, days = 30, enabled = false, siteConfig = {}, googleStatus = null, googleReport = null }) {
  const admLang = getAdminLang(siteConfig);
  const _ = (key) => t(admLang, key);
  const topPaths = summary.topPaths || [];
  const topReferrers = summary.topReferrers || [];
  const byLang = summary.byLang || [];
  const topDiscussed = Array.isArray(commentStats.topPosts) ? commentStats.topPosts : [];
  const defaultLang = siteConfig.default_lang || siteConfig.primary_author_lang || 'en';
  return `
<div class="vp-toolbar" style="margin-bottom:1rem;">
  <div style="display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;">
    <span class="badge ${enabled ? 'badge-ok' : 'badge-warn'}">${escapeHtml(enabled ? _('sec_2fa_enabled') : _('sec_2fa_disabled'))}</span>
    <a href="/admin/settings?tab=analytics" class="btn btn-sm">${escapeHtml(_('configure'))}</a>
  </div>
  <div style="display:flex;gap:0.35rem;">
    ${[7, 30, 90]
      .map((d) => `<a href="/admin/analytics?days=${d}" class="btn btn-sm ${Number(days) === d ? 'btn-primary' : ''}">${d}d</a>`)
      .join('')}
  </div>
</div>

<div class="vp-grid">
  <div class="vp-stat"><div class="vp-stat-num">${Number(summary.totalViews || 0)}</div><div class="vp-stat-label">${escapeHtml(_('analytics_views_30d'))} (${Number(days)}d)</div></div>
  <div class="vp-stat"><div class="vp-stat-num">${Number(summary.todayViews || 0)}</div><div class="vp-stat-label">${escapeHtml(_('analytics_views_today'))}</div></div>
  <div class="vp-stat"><div class="vp-stat-num">${topPaths.length}</div><div class="vp-stat-label">${escapeHtml(_('analytics_top_pages'))}</div></div>
  <div class="vp-stat"><div class="vp-stat-num">${topReferrers.length}</div><div class="vp-stat-label">${escapeHtml(_('analytics_top_referrers'))}</div></div>
</div>

${
  !summary.totalViews
    ? `<div class="vp-card" style="color:var(--vp-muted);">${escapeHtml(_('analytics_no_data'))}</div>`
    : `<div class="dash-widgets">
  <div class="vp-card">
    <div class="widget-head"><span>${escapeHtml(_('analytics_top_pages'))}</span></div>
    <div class="vp-table-scroll">
    <table class="vp-table" style="box-shadow:none;">
      <thead><tr><th>${escapeHtml(_('col_path'))}</th><th>Views</th></tr></thead>
      <tbody>${topPaths.map((p) => `<tr><td style="font-family:monospace;font-size:12.5px;">${escapeHtml(p.path)}</td><td><strong>${Number(p.views)}</strong></td></tr>`).join('')}</tbody>
    </table>
    </div>
  </div>
  <div class="vp-card">
    <div class="widget-head"><span>${escapeHtml(_('analytics_top_referrers'))}</span></div>
    <div class="vp-table-scroll">
    <table class="vp-table" style="box-shadow:none;">
      <thead><tr><th>Host</th><th>Views</th></tr></thead>
      <tbody>${
        topReferrers.length
          ? topReferrers.map((r) => `<tr><td>${escapeHtml(r.referrer_host)}</td><td><strong>${Number(r.views)}</strong></td></tr>`).join('')
          : `<tr><td colspan="2" style="color:var(--vp-muted);">Direct traffic</td></tr>`
      }</tbody>
    </table>
    </div>
    <div class="widget-head" style="margin-top:1.1rem;"><span>${escapeHtml(_('analytics_by_lang'))}</span></div>
    <div style="display:flex;flex-wrap:wrap;gap:0.45rem;">
      ${byLang.map((l) => `<span class="badge">${escapeHtml(String(l.lang || '').toUpperCase())}: <strong>${Number(l.views)}</strong></span>`).join('')}
    </div>
  </div>
</div>`
}

<div class="vp-card" style="margin-top:1rem;">
  <div class="widget-head">
    <span style="display:inline-flex;align-items:center;gap:0.45rem;">${ICONS.comments} Comment Analytics</span>
    <a href="/admin/comments" class="btn btn-sm">${escapeHtml(_('nav_comments'))}</a>
  </div>
  <div style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.9rem;">
    <span class="badge" style="padding:0.32rem 0.68rem;font-size:0.8rem;">Total Comments: <strong>${Number(commentStats.total || 0)}</strong></span>
    <span class="badge badge-ok" style="padding:0.32rem 0.68rem;font-size:0.8rem;">${escapeHtml(_('com_approved'))}: <strong>${Number(commentStats.approved || 0)}</strong></span>
    <span class="badge badge-warn" style="padding:0.32rem 0.68rem;font-size:0.8rem;">${escapeHtml(_('com_pending'))}: <strong>${Number(commentStats.pending || 0)}</strong></span>
    <span class="badge badge-bad" style="padding:0.32rem 0.68rem;font-size:0.8rem;">${escapeHtml(_('com_spam'))}: <strong>${Number(commentStats.spam || 0)}</strong></span>
  </div>
  <div style="font-size:0.78rem;font-weight:600;color:var(--vp-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:0.45rem;">Top Discussed Posts</div>
  ${
    topDiscussed.length
      ? `<div class="vp-table-scroll"><table class="vp-table" style="box-shadow:none;">
    <thead><tr><th>${escapeHtml(_('title_label'))}</th><th>${escapeHtml(_('nav_comments'))}</th><th>${escapeHtml(_('actions'))}</th></tr></thead>
    <tbody>
      ${topDiscussed
        .map((p) => {
          const cid = Number(p.content_id || p.id || 0);
          const pLang = p.lang || defaultLang;
          const cnt = Number(p.comment_count ?? p.count ?? p.comments ?? 0);
          const pType = p.post_type === 'page' ? 'page' : 'post';
          const stRel = pType === 'page' ? parseStaticPageTemplate(p.template) : null;
          const urlInfo = p.slug
            ? resolveEntryPublicUrl(siteConfig, {
                postType: pType,
                lang: pLang,
                slug: p.slug,
                categorySlug: p.primary_category_slug || '',
                staticPublicUrl: stRel ? relPathToPublicUrl(stRel) : '',
              })
            : { href: '', displayPath: '' };
          const viewHref = urlInfo.href || '';
          const displayPath = urlInfo.displayPath || (p.slug ? `/${pLang}/${p.slug}` : '');
          const editPath = pType === 'page' ? `/admin/pages/edit/${cid}` : `/admin/posts/edit/${cid}`;
          return `<tr>
        <td><strong>${escapeHtml(p.title || p.slug || (cid ? `Post #${cid}` : _('untitled')))}</strong>${displayPath ? `<div style="font-size:11.5px;color:var(--vp-muted);font-family:monospace;">${escapeHtml(displayPath)}</div>` : ''}</td>
        <td><span class="badge badge-ok">${cnt}</span></td>
        <td style="white-space:nowrap;">
          ${cid ? `<a href="${editPath}" class="btn btn-sm">${escapeHtml(_('edit'))}</a>` : ''}
          ${viewHref ? `<a href="${escapeHtml(viewHref)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm" style="margin-inline-start:0.25rem;">${escapeHtml(_('view'))} ↗</a>` : ''}
        </td>
      </tr>`;
        })
        .join('')}
    </tbody>
  </table></div>`
      : `<div style="font-size:0.84rem;color:var(--vp-muted);">${escapeHtml(_('com_no_items'))}</div>`
  }
</div>
${renderGoogleAnalyticsSection({ googleStatus, googleReport, days, siteConfig, _ })}`;
}
