/**
 * Vyplo 2027 Pro Admin UI Views (Lots 8B, 8C, 8E)
 * - renderSeoHubView: SEO & GEO Control Center (/admin/seo)
 * - renderFormsBuilderView: Visual Form Builder (/admin/forms)
 * - renderWhatsNewView: Release Feed & Environment Card (/admin/whats-new)
 *
 * Pure Vanilla ES Modules — zero runtime dependencies.
 * Strict Admin CSP compliant: no inline scripts, no inline event handlers.
 */

import { escapeHtml } from './security.js';
import { getAdminLang, t } from './admin-i18n.js';
import {
  SEO_PRO_DEFAULTS,
  VALID_TITLE_SEPARATORS,
  VALID_TWITTER_CARDS,
  VALID_MAX_IMAGE_PREVIEWS,
  VALID_LOCAL_ENTITY_TYPES,
  VALID_REFERRER_POLICIES,
} from './seo-pro.js';
import { VALID_FIELD_TYPES, VALID_CONDITION_OPERATORS, FORM_TEMPLATES, SMART_TAGS } from './forms.js';
import { VYPLO_VERSION } from './whats-new.js';

const ico = (body, cls = 'vp-ico') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const PRO_ICONS = {
  spark: ico('<path d="M12 3v4"/><path d="M12 17v4"/><path d="M3 12h4"/><path d="M17 12h4"/><path d="m5.6 5.6 2.8 2.8"/><path d="m15.6 15.6 2.8 2.8"/><path d="m18.4 5.6-2.8 2.8"/><path d="m8.4 15.6-2.8 2.8"/>'),
  zap: ico('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>'),
  code: ico('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'),
  redirect: ico('<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>'),
  alertTriangle: ico('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>'),
  sitemap: ico('<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4"/><path d="M6 16v-2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2"/>'),
  image: ico('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>'),
  link: ico('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  mapPin: ico('<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>'),
  shield: ico('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>'),
  grid: ico('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
  sliders: ico('<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>'),
  bot: ico('<rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><line x1="8" y1="16" x2="8.01" y2="16"/><line x1="16" y1="16" x2="16.01" y2="16"/>'),
  terminal: ico('<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>'),
  gauge: ico('<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>'),
  plus: ico('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>'),
  trash: ico('<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'),
  copy: ico('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  externalLink: ico('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>'),
  arrowRight: ico('<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>'),
  refresh: ico('<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>'),
  send: ico('<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>'),
  info: ico('<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'),
  checkCircle: ico('<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>'),
  xCircle: ico('<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>'),
  inbox: ico('<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>'),
  mail: ico('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>'),
  grip: ico('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>'),
  chevronUp: ico('<polyline points="18 15 12 9 6 15"/>'),
  chevronDown: ico('<polyline points="6 9 12 15 18 9"/>'),
  fileText: ico('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>'),
  book: ico('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>'),
  health: ico('<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>'),
  github: ico('<path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/>'),
  edit: ico('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>'),
  globe: ico('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'),
  search: ico('<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>'),
  eye: ico('<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>'),
  monitor: ico('<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>'),
  smartphone: ico('<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>'),
  x: ico('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'),
};

const PRO_UI_CSS = `
/* Vyplo 2027 Pro Admin Views (RTL-safe logical properties, Light/Dark contrast-safe) */
.vp-pro-subtabs { display: flex; flex-wrap: wrap; gap: 0.2rem; border-bottom: 1px solid var(--vp-border); margin-bottom: 1.2rem; }
.vp-pro-subtabs a { display: inline-flex; align-items: center; gap: 0.42rem; padding: 0.54rem 0.86rem; color: var(--vp-muted); font-size: 0.84rem; font-weight: 500; border-bottom: 2px solid transparent; margin-bottom: -1px; text-decoration: none; transition: color 0.14s, border-color 0.14s, background 0.14s; border-radius: 7px 7px 0 0; }
.vp-pro-subtabs a:hover { color: var(--vp-text); background: var(--vp-surface-2); text-decoration: none; }
.vp-pro-subtabs a.active { color: var(--vp-accent); border-bottom-color: var(--vp-accent); font-weight: 600; }
.vp-pro-subtabs .vp-ico { width: 16px; height: 16px; }

.vp-pro-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.75rem; margin-bottom: 1rem; }
.vp-pro-head h2 { margin: 0; font-size: 1.06rem; font-weight: 600; letter-spacing: -0.015em; display: inline-flex; align-items: center; gap: 0.48rem; }
.vp-pro-head p { margin: 0.18rem 0 0; font-size: 0.82rem; color: var(--vp-muted); }

/* Accessible CSS Toggle Switch */
.vp-switch { position: relative; display: inline-flex; align-items: center; gap: 0.5rem; cursor: pointer; user-select: none; }
.vp-switch input { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
.vp-switch-track { position: relative; width: 38px; height: 22px; border-radius: 999px; background: var(--vp-border); border: 1px solid transparent; transition: background 0.16s ease, border-color 0.16s ease; flex-shrink: 0; }
.vp-switch-track::after { content: ''; position: absolute; top: 2px; inset-inline-start: 2px; width: 16px; height: 16px; border-radius: 999px; background: #ffffff; box-shadow: 0 1px 3px rgba(0,0,0,0.22); transition: transform 0.16s ease; }
.vp-switch input:checked + .vp-switch-track { background: var(--vp-accent); }
.vp-switch input:checked + .vp-switch-track::after { transform: translateX(16px); }
[dir="rtl"] .vp-switch input:checked + .vp-switch-track::after { transform: translateX(-16px); }
.vp-switch input:focus-visible + .vp-switch-track { outline: 2px solid var(--vp-accent); outline-offset: 2px; }
.vp-switch-label { font-size: 0.84rem; font-weight: 500; color: var(--vp-text); }

/* SEO Modules Grid */
.vp-pro-mod-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(292px, 100%), 1fr)); gap: 0.9rem; }
.vp-pro-mod-card { display: flex; flex-direction: column; justify-content: space-between; gap: 0.78rem; padding: 1.05rem 1.1rem; border-radius: 12px; background: var(--vp-surface); border: 1px solid var(--vp-border); box-shadow: var(--vp-shadow); transition: border-color 0.15s ease, transform 0.14s ease, box-shadow 0.15s ease; }
.vp-pro-mod-card:hover { border-color: color-mix(in srgb, var(--vp-accent) 55%, var(--vp-border)); transform: translateY(-1px); }
.vp-pro-mod-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.65rem; }
.vp-pro-mod-id { display: flex; align-items: center; gap: 0.7rem; min-width: 0; }
.vp-pro-mod-ico { width: 38px; height: 38px; border-radius: 10px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; background: var(--vp-surface-2); border: 1px solid var(--vp-border); color: var(--vp-muted); transition: background 0.15s, color 0.15s, border-color 0.15s; }
.vp-pro-mod-card.is-enabled .vp-pro-mod-ico { background: var(--vp-accent-soft); color: var(--vp-accent); border-color: color-mix(in srgb, var(--vp-accent) 30%, transparent); }
.vp-pro-mod-title { font-size: 0.9rem; font-weight: 600; color: var(--vp-text); line-height: 1.28; }
.vp-pro-mod-desc { margin: 0; font-size: 0.8rem; color: var(--vp-muted); line-height: 1.5; }
.vp-pro-mod-foot { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding-top: 0.65rem; border-top: 1px solid var(--vp-border); font-size: 0.78rem; }
.vp-pro-mod-link { display: inline-flex; align-items: center; gap: 0.28rem; font-weight: 500; color: var(--vp-accent); text-decoration: none; }
.vp-pro-mod-link:hover { text-decoration: underline; }
.vp-pro-mod-link .vp-ico { width: 14px; height: 14px; }

/* Shared Pro Grids & Tiles */
.vp-pro-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.9rem; }
.vp-pro-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.9rem; }
.vp-pro-split-2 { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr); gap: 1.15rem; align-items: start; }
.vp-pro-check-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(175px, 100%), 1fr)); gap: 0.55rem; margin-bottom: 0.95rem; }
.vp-pro-check-tile { display: flex; align-items: center; gap: 0.52rem; padding: 0.56rem 0.75rem; border-radius: 9px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); font-size: 0.82rem; font-weight: 500; color: var(--vp-text); cursor: pointer; user-select: none; transition: border-color 0.14s, background 0.14s; }
.vp-pro-check-tile:hover { border-color: var(--vp-accent); }
.vp-pro-check-tile input { width: auto; margin: 0; accent-color: var(--vp-accent); }

/* Title Separator Visual Picker */
.vp-sep-grid { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.65rem; }
.vp-sep-tile { position: relative; cursor: pointer; }
.vp-sep-tile input { position: absolute; opacity: 0; width: 1px; height: 1px; }
.vp-sep-box { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; height: 40px; padding: 0 0.75rem; border-radius: 9px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); color: var(--vp-text); font-size: 1.05rem; font-weight: 600; transition: all 0.14s ease; }
.vp-sep-tile:hover .vp-sep-box { border-color: var(--vp-accent); }
.vp-sep-tile input:checked + .vp-sep-box { background: var(--vp-accent-soft); border-color: var(--vp-accent); color: var(--vp-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--vp-accent) 22%, transparent); }
.vp-sep-tile input:focus-visible + .vp-sep-box { outline: 2px solid var(--vp-accent); outline-offset: 2px; }

/* AI Crawler Cards */
.vp-bot-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(250px, 100%), 1fr)); gap: 0.75rem; }
.vp-bot-card { display: flex; flex-direction: column; justify-content: space-between; gap: 0.6rem; padding: 0.88rem 0.95rem; border-radius: 10px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); transition: border-color 0.14s; }
.vp-bot-card:hover { border-color: var(--vp-accent); }
.vp-bot-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
.vp-bot-name { font-size: 0.86rem; font-weight: 600; color: var(--vp-text); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.vp-bot-desc { margin: 0; font-size: 0.77rem; color: var(--vp-muted); line-height: 1.45; }

/* Code / Monospace Blocks */
.vp-code-pre { margin: 0; padding: 0.88rem 1rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); color: var(--vp-text); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.78rem; line-height: 1.58; overflow-x: auto; max-height: 280px; white-space: pre-wrap; word-break: break-word; direction: ltr; text-align: left; }
.vp-code-textarea { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important; font-size: 0.8rem !important; line-height: 1.55; direction: ltr; text-align: left; }
.vp-mono-input { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace !important; font-size: 0.82rem !important; direction: ltr; text-align: left; }

/* Info Callout & Robots Test Result */
.vp-callout-info { display: flex; align-items: flex-start; gap: 0.72rem; padding: 0.88rem 1rem; border-radius: 10px; background: var(--vp-accent-soft); border: 1px solid color-mix(in srgb, var(--vp-accent) 28%, transparent); border-inline-start: 3px solid var(--vp-accent); margin-bottom: 1.1rem; font-size: 0.83rem; line-height: 1.52; color: var(--vp-text); }
.vp-callout-info .vp-ico { color: var(--vp-accent); margin-top: 2px; flex-shrink: 0; }
.vp-robots-result { margin-top: 0.9rem; padding: 0.95rem 1rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); font-size: 0.82rem; line-height: 1.55; color: var(--vp-muted); }
.vp-robots-result.is-allowed { border-color: rgba(16,185,129,0.45); background: rgba(16,185,129,0.08); color: var(--vp-text); }
.vp-robots-result.is-disallowed { border-color: rgba(239,68,68,0.45); background: rgba(239,68,68,0.08); color: var(--vp-text); }

/* SEO Analyzer Summary */
.vp-analyzer-hero { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 1rem; align-items: stretch; margin-bottom: 1.15rem; }
.vp-analyzer-kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.65rem; }
.vp-analyzer-kpi { padding: 0.82rem 0.95rem; border-radius: 11px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); display: flex; flex-direction: column; justify-content: center; gap: 0.16rem; }
.vp-analyzer-kpi-label { font-size: 0.74rem; font-weight: 500; color: var(--vp-muted); }
.vp-analyzer-kpi-val { font-size: 1.35rem; font-weight: 600; color: var(--vp-text); font-variant-numeric: tabular-nums; line-height: 1.15; }
.vp-pro-savebar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.1rem; padding-top: 0.9rem; border-top: 1px solid var(--vp-border); }
.vp-pro-status { font-size: 0.82rem; font-weight: 500; color: var(--vp-muted); }

/* Visual Form Builder (Lot 8C) */
.vp-fb-layout { display: grid; grid-template-columns: 310px minmax(0, 1fr); gap: 1.15rem; align-items: start; }
.vp-fb-list { display: flex; flex-direction: column; gap: 0.55rem; }
.vp-fb-item { padding: 0.82rem 0.9rem; border-radius: 10px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); transition: border-color 0.14s, background 0.14s; }
.vp-fb-item:hover { border-color: color-mix(in srgb, var(--vp-accent) 55%, var(--vp-border)); }
.vp-fb-item.is-active { background: var(--vp-surface); border-color: var(--vp-accent); box-shadow: 0 0 0 2px var(--vp-accent-soft); }
.vp-fb-item-head { display: flex; align-items: center; justify-content: space-between; gap: 0.45rem; margin-bottom: 0.3rem; }
.vp-fb-item-title { font-size: 0.88rem; font-weight: 600; color: var(--vp-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vp-fb-item-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; font-size: 0.75rem; color: var(--vp-muted); margin-bottom: 0.55rem; font-variant-numeric: tabular-nums; }
.vp-fb-item-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; }

.vp-fb-section { padding-top: 1.05rem; margin-top: 1.05rem; border-top: 1px solid var(--vp-border); }
.vp-fb-section-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.6rem; margin-bottom: 0.8rem; }
.vp-fb-section-head h3 { margin: 0; font-size: 0.94rem; font-weight: 600; display: inline-flex; align-items: center; gap: 0.42rem; }
.vp-fb-fields-list { display: flex; flex-direction: column; gap: 0.65rem; }
.vp-fb-field-card { border: 1px solid var(--vp-border); border-radius: 11px; background: var(--vp-surface-2); overflow: hidden; transition: border-color 0.14s, box-shadow 0.14s, opacity 0.14s; }
.vp-fb-field-card.dragging { opacity: 0.5; }
.vp-fb-field-card.drag-over { border-color: var(--vp-accent); box-shadow: 0 0 0 2px var(--vp-accent-soft); }
.vp-fb-field-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.62rem 0.78rem; background: var(--vp-surface); border-bottom: 1px solid var(--vp-border); }
.vp-fb-field-card.is-collapsed .vp-fb-field-head { border-bottom-color: transparent; }
.vp-fb-field-card.is-collapsed .vp-fb-field-body { display: none; }
.vp-fb-field-left { display: flex; align-items: center; gap: 0.48rem; min-width: 0; flex: 1; cursor: pointer; user-select: none; }
.vp-fb-field-toggle-ico { transition: transform 0.16s ease; }
.vp-fb-field-card:not(.is-collapsed) .fb-field-toggle svg { transform: rotate(180deg); }
.vp-fb-drag-handle { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; color: var(--vp-muted); cursor: grab; border-radius: 6px; flex-shrink: 0; }
.vp-fb-drag-handle:hover { color: var(--vp-accent); background: var(--vp-surface-2); }
.vp-fb-field-summary-label { font-size: 0.85rem; font-weight: 600; color: var(--vp-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vp-fb-field-acts { display: inline-flex; align-items: center; gap: 0.22rem; flex-shrink: 0; }
.vp-fb-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border-radius: 7px; border: 1px solid var(--vp-border); background: var(--vp-surface); color: var(--vp-muted); cursor: pointer; transition: border-color 0.12s, color 0.12s, background 0.12s; }
.vp-fb-icon-btn:hover { border-color: var(--vp-accent); color: var(--vp-accent); background: var(--vp-surface-2); }
.vp-fb-icon-btn.danger:hover { border-color: var(--vp-danger); color: var(--vp-danger); }
.vp-fb-icon-btn .vp-ico { width: 15px; height: 15px; }
.vp-fb-field-body { padding: 0.85rem 0.9rem; display: flex; flex-direction: column; gap: 0.7rem; }

.vp-fb-radio-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.65rem; margin-bottom: 0.85rem; }
.vp-fb-radio-card { display: flex; align-items: flex-start; gap: 0.55rem; padding: 0.72rem 0.85rem; border-radius: 10px; border: 1px solid var(--vp-border); background: var(--vp-surface-2); cursor: pointer; transition: border-color 0.14s, background 0.14s; }
.vp-fb-radio-card:hover { border-color: var(--vp-accent); }
.vp-fb-radio-card input { width: auto; margin: 0.15rem 0 0; accent-color: var(--vp-accent); }
.vp-fb-radio-card strong { display: block; font-size: 0.84rem; font-weight: 600; color: var(--vp-text); }
.vp-fb-radio-card span { display: block; font-size: 0.75rem; color: var(--vp-muted); }

.vp-fb-email-card { border: 1px solid var(--vp-border); border-radius: 11px; background: var(--vp-surface-2); padding: 0.88rem 0.95rem; margin-bottom: 0.7rem; }
.vp-fb-email-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.7rem; padding-bottom: 0.52rem; border-bottom: 1px solid var(--vp-border); }

/* Forms Pro: Templates Bar, Subtabs, Conditional Logic, Smart Tags, Live Preview & Embed Modal */
.vp-fb-tpl-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.42rem; padding: 0.65rem 0.85rem; margin-bottom: 0.95rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.vp-fb-tpl-label { display: inline-flex; align-items: center; gap: 0.34rem; font-size: 0.76rem; font-weight: 600; color: var(--vp-muted); margin-inline-end: 0.25rem; }
.vp-fb-tpl-label .vp-ico { width: 14px; height: 14px; color: var(--vp-accent); }
.vp-fb-tpl-pill { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.28rem 0.68rem; border-radius: 999px; border: 1px solid var(--vp-border); background: var(--vp-surface); color: var(--vp-text); font-size: 0.76rem; font-weight: 500; cursor: pointer; transition: border-color 0.14s, background 0.14s, color 0.14s; }
.vp-fb-tpl-pill:hover, .vp-fb-tpl-pill.active { border-color: var(--vp-accent); background: var(--vp-accent-soft); color: var(--vp-accent); }

.vp-fb-subtabs { display: flex; flex-wrap: wrap; gap: 0.22rem; border-bottom: 1px solid var(--vp-border); margin-bottom: 1.05rem; }
.vp-fb-subtab { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.52rem 0.86rem; background: transparent; border: none; border-bottom: 2px solid transparent; margin-bottom: -1px; color: var(--vp-muted); font-size: 0.84rem; font-weight: 500; cursor: pointer; border-radius: 7px 7px 0 0; transition: color 0.14s, border-color 0.14s, background 0.14s; }
.vp-fb-subtab:hover { color: var(--vp-text); background: var(--vp-surface-2); }
.vp-fb-subtab.active { color: var(--vp-accent); border-bottom-color: var(--vp-accent); font-weight: 600; }
.vp-fb-subtab .vp-ico { width: 16px; height: 16px; }

.vp-fb-cond-box { padding-top: 0.65rem; border-top: 1px dashed var(--vp-border); }
.fb-c-row { display: grid; grid-template-columns: minmax(0, 1fr) 156px minmax(0, 1fr); gap: 0.6rem; margin-top: 0.6rem; }
.fb-c-row[hidden] { display: none !important; }

.fb-smart-tags-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem; margin-top: 0.36rem; }
.vp-fb-tags-label { font-size: 0.72rem; font-weight: 600; color: var(--vp-muted); margin-inline-end: 0.15rem; }
.vp-fb-tag-chip { display: inline-flex; align-items: center; padding: 0.14rem 0.44rem; border-radius: 6px; border: 1px solid var(--vp-border); background: var(--vp-surface); color: var(--vp-text); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.72rem; line-height: 1.4; cursor: pointer; transition: border-color 0.12s, background 0.12s, color 0.12s; direction: ltr; }
.vp-fb-tag-chip:hover { border-color: var(--vp-accent); background: var(--vp-accent-soft); color: var(--vp-accent); }

.vp-fb-preview-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.65rem; margin-bottom: 0.9rem; padding-bottom: 0.7rem; border-bottom: 1px solid var(--vp-border); }
.vp-fb-vp-group { display: inline-flex; gap: 0.3rem; }
.vp-fb-vp-btn.active { border-color: var(--vp-accent); background: var(--vp-accent-soft); color: var(--vp-accent); }
.vp-fb-preview-stage { padding: 1.25rem; border-radius: 12px; border: 1px dashed var(--vp-border); background: var(--vp-surface-2); transition: max-width 0.18s ease; }
.vp-fb-preview-stage.is-mobile { max-width: 390px; margin-inline: auto; }
.vp-fb-preview-stage .vp-dyn-form { background: var(--vp-surface); border: 1px solid var(--vp-border); border-radius: 12px; padding: 1.2rem; box-shadow: var(--vp-shadow); }
.vp-fb-preview-stage .vp-df-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.85rem; }
.vp-fb-preview-stage .vp-df-col-100 { grid-column: span 2; }
.vp-fb-preview-stage .vp-df-col-50 { grid-column: span 1; }
.vp-fb-preview-stage.is-mobile .vp-df-col-50 { grid-column: span 2; }
.vp-fb-preview-stage .vp-df-field[hidden] { display: none !important; }
.vp-fb-preview-stage .vp-df-label { display: block; font-size: 0.82rem; font-weight: 600; color: var(--vp-text); margin-bottom: 0.32rem; }
.vp-fb-preview-stage .vp-df-req { color: var(--vp-danger); }
.vp-fb-preview-stage .vp-df-fieldset { border: none; padding: 0; margin: 0; }
.vp-fb-preview-stage .vp-df-radio-group { display: flex; flex-wrap: wrap; gap: 0.55rem; }
.vp-fb-preview-stage .vp-df-radio-item, .vp-fb-preview-stage .vp-df-checkbox-label { display: inline-flex; align-items: center; gap: 0.42rem; font-size: 0.84rem; color: var(--vp-text); cursor: pointer; }
.vp-fb-preview-stage .vp-df-radio-item input, .vp-fb-preview-stage .vp-df-checkbox-label input { width: auto; margin: 0; accent-color: var(--vp-accent); }
.vp-fb-preview-stage .vp-df-actions { margin-top: 1rem; }
.vp-fb-preview-stage .vp-df-submit { display: inline-flex; align-items: center; justify-content: center; padding: 0.55rem 1.15rem; border-radius: 8px; border: none; background: var(--vp-accent); color: var(--vp-accent-fg, #fff); font-weight: 600; font-size: 0.86rem; cursor: pointer; }
.vp-fb-preview-stage .vp-df-status { margin-top: 0.65rem; font-size: 0.82rem; color: var(--vp-muted); }

.vp-fb-spam-badges { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.vp-fb-spam-badges .badge { display: inline-flex; align-items: center; gap: 0.32rem; padding: 0.28rem 0.62rem; font-size: 0.76rem; }
.vp-fb-spam-badges .vp-ico { width: 14px; height: 14px; }

.vp-fb-embed-opt { padding: 0.9rem 1rem; border-radius: 10px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
#fb-preview-link.is-disabled { opacity: 0.55; }

/* What's New Editorial Feed (Lot 8B) */
.vp-wn-layout { display: grid; grid-template-columns: minmax(0, 1fr) 310px; gap: 1.25rem; align-items: start; }
.vp-wn-timeline { display: flex; flex-direction: column; gap: 1rem; }
.vp-wn-card { margin-bottom: 0 !important; padding: 1.25rem 1.35rem !important; border-radius: 13px; transition: border-color 0.15s ease; }
.vp-wn-card:hover { border-color: color-mix(in srgb, var(--vp-accent) 45%, var(--vp-border)); }
.vp-wn-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; margin-bottom: 0.62rem; }
.vp-wn-date { font-size: 0.75rem; font-weight: 500; color: var(--vp-muted); font-variant-numeric: tabular-nums; padding: 0.14rem 0.52rem; border-radius: 999px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); }
.vp-wn-title { margin: 0 0 0.42rem; font-size: 1.05rem; font-weight: 600; letter-spacing: -0.016em; color: var(--vp-text); line-height: 1.35; }
.vp-wn-summary { margin: 0 0 0.82rem; font-size: 0.86rem; color: var(--vp-muted); line-height: 1.6; }
.vp-wn-highlights { margin: 0 0 0.9rem; padding-inline-start: 1.15rem; display: flex; flex-direction: column; gap: 0.38rem; font-size: 0.84rem; color: var(--vp-text); line-height: 1.52; }
.vp-wn-highlights li::marker { color: var(--vp-accent); }
.vp-wn-foot { display: flex; align-items: center; justify-content: space-between; padding-top: 0.72rem; border-top: 1px solid var(--vp-border); }
.vp-wn-docs-link { display: inline-flex; align-items: center; gap: 0.32rem; font-size: 0.82rem; font-weight: 500; color: var(--vp-accent); text-decoration: none; }
.vp-wn-docs-link:hover { text-decoration: underline; }
.vp-wn-docs-link .vp-ico { width: 15px; height: 15px; }

.vp-wn-env-card { position: sticky; top: calc(var(--vp-bar-h) + 1rem); padding: 1.1rem !important; margin-bottom: 0 !important; }
.vp-wn-brand-box { display: flex; align-items: center; justify-content: space-between; gap: 0.65rem; padding: 0.9rem 1rem; border-radius: 10px; background: linear-gradient(135deg, #061311 0%, #0b241f 100%); border: 1px solid rgba(16,185,129,0.28); margin-bottom: 0.85rem; }
.vp-wn-brand-box img { height: 26px; width: auto; display: block; }
.vp-wn-ver-pill { display: inline-flex; align-items: center; padding: 0.16rem 0.54rem; border-radius: 999px; font-size: 0.74rem; font-weight: 600; font-variant-numeric: tabular-nums; background: rgba(16,185,129,0.18); color: #34d399; border: 1px solid rgba(16,185,129,0.35); }
.vp-wn-status-row { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin-bottom: 0.85rem; padding: 0.55rem 0.75rem; border-radius: 9px; background: var(--vp-surface-2); border: 1px solid var(--vp-border); font-size: 0.8rem; }
.vp-wn-spec-list { display: flex; flex-direction: column; margin: 0 0 1rem; padding: 0; list-style: none; }
.vp-wn-spec-row { display: flex; align-items: center; justify-content: space-between; gap: 0.65rem; padding: 0.5rem 0; border-bottom: 1px solid var(--vp-border); font-size: 0.8rem; }
.vp-wn-spec-row:last-child { border-bottom: none; }
.vp-wn-spec-key { color: var(--vp-muted); font-weight: 500; flex-shrink: 0; }
.vp-wn-spec-val { color: var(--vp-text); font-weight: 500; text-align: end; word-break: break-word; }
.vp-wn-actions { display: flex; flex-direction: column; gap: 0.45rem; }
.vp-wn-actions .btn { width: 100%; justify-content: space-between; }

[dir="rtl"] .vp-pro-mod-link svg,
[dir="rtl"] .vp-wn-docs-link svg,
[dir="rtl"] .vp-wn-actions .btn > svg:last-child,
[dir="rtl"] .vp-dir-flip { transform: scaleX(-1); }

@media (max-width: 1024px) {
  .vp-fb-layout { grid-template-columns: 1fr; }
}
@media (max-width: 960px) {
  .vp-pro-split-2, .vp-analyzer-hero, .vp-wn-layout { grid-template-columns: 1fr; }
  .vp-wn-env-card { position: static; }
}
@media (max-width: 680px) {
  .vp-pro-grid-2, .vp-pro-grid-3, .vp-fb-radio-row, .fb-c-row { grid-template-columns: 1fr; }
}
@media (max-width: 520px) {
  .vp-analyzer-kpis { grid-template-columns: 1fr; }
  .vp-fb-preview-stage .vp-df-col-50 { grid-column: span 2; }
}
`;

function safeHref(url, fallback = '/admin') {
  const s = String(url || '').trim();
  if (!s) return fallback;
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) return s;
  if (/^https?:\/\//i.test(s)) return s;
  return fallback;
}

function mergeSeoPro(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    ...SEO_PRO_DEFAULTS,
    ...src,
    modules: { ...SEO_PRO_DEFAULTS.modules, ...(src.modules || {}) },
    global_robots: { ...SEO_PRO_DEFAULTS.global_robots, ...(src.global_robots || {}) },
    ai_crawlers: { ...SEO_PRO_DEFAULTS.ai_crawlers, ...(src.ai_crawlers || {}) },
    local_seo: { ...SEO_PRO_DEFAULTS.local_seo, ...(src.local_seo || {}) },
    edge_headers: { ...SEO_PRO_DEFAULTS.edge_headers, ...(src.edge_headers || {}) },
  };
}

// ============================================================================
// EXPORT 1: SEO & GEO Control Center (/admin/seo) — Lot 8E
// ============================================================================

export function renderSeoHubView({
  tab = 'modules',
  seoPro = {},
  seoGlobal = {},
  siteConfig = {},
  siteUrl = '',
  analyzerResult = null,
  indexNowLogs = [],
  robotsTxt = '',
  customLlmsPreview = '',
} = {}) {
  const lang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(lang, key, vars);
  const cfg = mergeSeoPro(seoPro);
  const cleanSiteUrl = String(siteUrl || '').trim().replace(/\/+$/, '');
  const siteName = String(siteConfig?.site_name || 'Vyplo').trim();

  const VALID_TABS = ['modules', 'titles', 'geo', 'robots', 'indexnow', 'headers', 'analyzer'];
  const activeTab = VALID_TABS.includes(tab) ? tab : 'modules';

  const SEO_MODULES = [
    {
      key: 'geo_llms',
      title: 'GEO & llms.txt',
      desc: 'Publish structured /llms.txt & /llms-full.txt feeds and control AI crawler permissions.',
      icon: PRO_ICONS.spark,
      settingsUrl: '/admin/seo?tab=geo',
      linkLabel: _('seo_mod_link_settings'),
    },
    {
      key: 'indexnow',
      title: 'Instant Indexing (IndexNow)',
      desc: 'Notify Bing, Yandex, Naver, and Seznam immediately when posts or pages change.',
      icon: PRO_ICONS.zap,
      settingsUrl: '/admin/seo?tab=indexnow',
      linkLabel: _('seo_mod_link_settings'),
    },
    {
      key: 'schema',
      title: 'Schema (Structured Data)',
      desc: 'Automatically emit JSON-LD Article, WebSite, FAQPage, and BreadcrumbList graphs.',
      icon: PRO_ICONS.code,
      settingsUrl: '/admin/seo?tab=titles',
      linkLabel: _('seo_mod_link_settings'),
    },
    {
      key: 'redirects',
      title: 'Redirections (301/410/451)',
      desc: 'Manage permanent redirects, pattern routes, and clean HTTP status rules.',
      icon: PRO_ICONS.redirect,
      settingsUrl: '/admin/redirects',
      linkLabel: _('seo_mod_link_rules'),
    },
    {
      key: 'monitor_404',
      title: '404 Monitor',
      desc: 'Track broken incoming links and promote frequent 404 hits into 301 redirects.',
      icon: PRO_ICONS.alertTriangle,
      settingsUrl: '/admin/redirects?tab=404',
      linkLabel: _('seo_mod_link_404'),
    },
    {
      key: 'sitemaps',
      title: 'XML Sitemaps',
      desc: 'Auto-generated multilingual XML sitemap with hreflang alternates and lastmod dates.',
      icon: PRO_ICONS.sitemap,
      settingsUrl: cleanSiteUrl ? `${cleanSiteUrl}/sitemap.xml` : '/sitemap.xml',
      linkLabel: _('seo_mod_link_sitemap'),
      external: true,
    },
    {
      key: 'image_seo',
      title: 'Image SEO',
      desc: 'Audit alt text coverage, intrinsic dimensions, and noimageindex media controls.',
      icon: PRO_ICONS.image,
      settingsUrl: '/admin/media',
      linkLabel: _('seo_mod_link_media'),
    },
    {
      key: 'link_counter',
      title: 'Link Counter',
      desc: 'Measure internal and outbound link ratios per entry to strengthen topical authority.',
      icon: PRO_ICONS.link,
      settingsUrl: '/admin/posts',
      linkLabel: _('seo_mod_link_posts'),
    },
    {
      key: 'local_seo',
      title: 'Local SEO & Knowledge Graph',
      desc: 'Declare Organization, Person, or LocalBusiness entity details for Search Knowledge Panels.',
      icon: PRO_ICONS.mapPin,
      settingsUrl: '/admin/seo?tab=titles#seo-local-card',
      linkLabel: _('seo_mod_link_entity'),
    },
    {
      key: 'edge_headers',
      title: 'Edge Rules & HTTP Headers',
      desc: 'Atomic Cache-Control, HSTS, Permissions-Policy, and path-level X-Robots-Tag headers.',
      icon: PRO_ICONS.shield,
      settingsUrl: '/admin/seo?tab=headers',
      linkLabel: _('seo_mod_link_config'),
    },
  ];

  const activeModCount = SEO_MODULES.filter((m) => cfg.modules[m.key] !== false).length;
  const analyzerScore = analyzerResult && Number.isFinite(Number(analyzerResult.score)) ? Number(analyzerResult.score) : null;

  const subtabsHtml = `
  <nav class="vp-pro-subtabs" aria-label="SEO & GEO sections">
    <a href="/admin/seo?tab=modules" class="${activeTab === 'modules' ? 'active' : ''}">${PRO_ICONS.grid}<span>${escapeHtml(_('seo_tab_modules'))}</span><span class="badge" style="font-size:0.68rem;font-variant-numeric:tabular-nums;">${activeModCount}/10</span></a>
    <a href="/admin/seo?tab=titles" class="${activeTab === 'titles' ? 'active' : ''}">${PRO_ICONS.sliders}<span>${escapeHtml(_('seo_tab_titles'))}</span></a>
    <a href="/admin/seo?tab=geo" class="${activeTab === 'geo' ? 'active' : ''}">${PRO_ICONS.spark}<span>${escapeHtml(_('seo_tab_geo'))}</span></a>
    <a href="/admin/seo?tab=robots" class="${activeTab === 'robots' ? 'active' : ''}">${PRO_ICONS.bot}<span>${escapeHtml(_('seo_tab_robots'))}</span></a>
    <a href="/admin/seo?tab=indexnow" class="${activeTab === 'indexnow' ? 'active' : ''}">${PRO_ICONS.zap}<span>${escapeHtml(_('seo_tab_indexnow'))}</span></a>
    <a href="/admin/seo?tab=headers" class="${activeTab === 'headers' ? 'active' : ''}">${PRO_ICONS.shield}<span>${escapeHtml(_('seo_tab_headers'))}</span></a>
    <a href="/admin/seo?tab=analyzer" class="${activeTab === 'analyzer' ? 'active' : ''}">${PRO_ICONS.gauge}<span>${escapeHtml(_('seo_tab_analyzer'))}</span>${analyzerScore !== null ? `<span class="badge ${analyzerScore >= 80 ? 'badge-ok' : analyzerScore >= 50 ? 'badge-warn' : 'badge-bad'}" style="font-size:0.68rem;font-variant-numeric:tabular-nums;">${analyzerScore}%</span>` : ''}</a>
  </nav>`;

  let panelHtml = '';

  if (activeTab === 'modules') {
    panelHtml = `
    <form id="seo-modules-form" method="POST" action="/api/admin/seo/pro" data-seo-section="modules">
      <div class="vp-pro-head">
        <div>
          <h2>${PRO_ICONS.grid}<span>${escapeHtml(_('seo_modules_title'))}</span></h2>
          <p>${escapeHtml(_('seo_modules_sub'))}</p>
        </div>
        <div style="display:flex;align-items:center;gap:0.65rem;flex-wrap:wrap;">
          <span class="badge badge-ok" id="seo-mod-active-count" data-lbl-active="${escapeHtml(_('status_active'))}" style="font-variant-numeric:tabular-nums;">${activeModCount} / ${SEO_MODULES.length} ${escapeHtml(_('status_active'))}</span>
          <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
        </div>
      </div>

      <div class="vp-pro-mod-grid">
        ${SEO_MODULES.map((m) => {
          const enabled = cfg.modules[m.key] !== false;
          return `
          <div class="vp-pro-mod-card ${enabled ? 'is-enabled' : ''}" data-module-card="${escapeHtml(m.key)}">
            <div>
              <div class="vp-pro-mod-top">
                <div class="vp-pro-mod-id">
                  <span class="vp-pro-mod-ico">${m.icon}</span>
                  <div>
                    <div class="vp-pro-mod-title">${escapeHtml(m.title)}</div>
                    <span class="badge ${enabled ? 'badge-ok' : ''}" data-mod-status="${escapeHtml(m.key)}" data-lbl-active="${escapeHtml(_('status_active'))}" data-lbl-inactive="${escapeHtml(_('status_inactive'))}" style="margin-top:0.22rem;font-size:0.68rem;">${escapeHtml(enabled ? _('status_active') : _('status_inactive'))}</span>
                  </div>
                </div>
                <label class="vp-switch" data-tip="Toggle ${escapeHtml(m.title)}">
                  <input type="checkbox" name="modules.${escapeHtml(m.key)}" data-module-key="${escapeHtml(m.key)}" value="1" ${enabled ? 'checked' : ''} aria-label="Enable ${escapeHtml(m.title)}">
                  <span class="vp-switch-track"></span>
                </label>
              </div>
              <p class="vp-pro-mod-desc" style="margin-top:0.65rem;">${escapeHtml(m.desc)}</p>
            </div>
            <div class="vp-pro-mod-foot">
              <span style="color:var(--vp-muted);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.72rem;">${escapeHtml(m.key)}</span>
              <a href="${escapeHtml(safeHref(m.settingsUrl, '/admin/seo'))}" class="vp-pro-mod-link"${m.external ? ' target="_blank" rel="noopener noreferrer"' : ''}>
                <span>${escapeHtml(m.linkLabel)}</span>
                ${m.external ? PRO_ICONS.externalLink : PRO_ICONS.arrowRight}
              </a>
            </div>
          </div>`;
        }).join('')}
      </div>

      <div class="vp-pro-savebar">
        <span class="vp-pro-status" id="seo-modules-status" role="status" aria-live="polite"></span>
        <button type="submit" class="btn btn-primary">${escapeHtml(_('save_changes'))}</button>
      </div>
    </form>`;
  } else if (activeTab === 'titles') {
    const gr = cfg.global_robots;
    const local = cfg.local_seo;
    const sameAsText = Array.isArray(local.same_as) ? local.same_as.join('\n') : '';
    const twitterLabels = {
      summary_large_image: 'Summary with Large Image (summary_large_image)',
      summary: 'Compact Summary Card (summary)',
    };
    const imgPrevLabels = {
      large: 'Large (Recommended)',
      standard: 'Standard',
      none: 'None',
    };

    panelHtml = `
    <form id="seo-titles-form" method="POST" action="/api/admin/seo/pro" data-seo-section="titles">
      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.sliders}<span>${escapeHtml(_('seo_robots_meta_head'))}</span></span>
          <span class="badge ${seoGlobal?.allow_indexing ? 'badge-ok' : 'badge-warn'}">${escapeHtml(seoGlobal?.allow_indexing ? _('seo_site_indexing_on') : _('seo_global_noindex_on'))}</span>
        </div>

        <label style="display:block;font-size:0.78rem;font-weight:500;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('seo_default_directives'))}</label>
        <div class="vp-pro-check-grid">
          <label class="vp-pro-check-tile" data-tip="Allow search engines to index pages by default">
            <input type="checkbox" name="global_robots.index" value="1" ${gr.index !== false ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_index_lbl'))}</span>
          </label>
          <label class="vp-pro-check-tile" data-tip="Instruct crawlers not to follow outbound links">
            <input type="checkbox" name="global_robots.nofollow" value="1" ${gr.nofollow ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_nofollow_lbl'))}</span>
          </label>
          <label class="vp-pro-check-tile" data-tip="Prevent cached copies in search engine results">
            <input type="checkbox" name="global_robots.noarchive" value="1" ${gr.noarchive ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_noarchive_lbl'))}</span>
          </label>
          <label class="vp-pro-check-tile" data-tip="Prevent images on pages from being indexed">
            <input type="checkbox" name="global_robots.noimageindex" value="1" ${gr.noimageindex ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_noimageindex_lbl'))}</span>
          </label>
          <label class="vp-pro-check-tile" data-tip="Hide text and video snippets in search results">
            <input type="checkbox" name="global_robots.nosnippet" value="1" ${gr.nosnippet ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_nosnippet_lbl'))}</span>
          </label>
        </div>

        <div class="vp-pro-grid-3" style="margin-bottom:1rem;">
          <div class="form-row" style="margin-bottom:0;">
            <label for="seo-max-snippet">${escapeHtml(_('seo_max_snippet'))}</label>
            <input type="number" id="seo-max-snippet" name="global_robots.max_snippet" min="-1" max="320" value="${escapeHtml(String(gr.max_snippet ?? -1))}">
          </div>
          <div class="form-row" style="margin-bottom:0;">
            <label for="seo-max-video">${escapeHtml(_('seo_max_video'))}</label>
            <input type="number" id="seo-max-video" name="global_robots.max_video_preview" min="-1" max="300" value="${escapeHtml(String(gr.max_video_preview ?? -1))}">
          </div>
          <div class="form-row" style="margin-bottom:0;">
            <label for="seo-max-image">${escapeHtml(_('seo_max_image'))}</label>
            <select id="seo-max-image" name="global_robots.max_image_preview">
              ${VALID_MAX_IMAGE_PREVIEWS.map(
                (v) => `<option value="${escapeHtml(v)}" ${gr.max_image_preview === v ? 'selected' : ''}>${escapeHtml(imgPrevLabels[v] || v)}</option>`
              ).join('')}
            </select>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.78rem 0.9rem;border-radius:10px;background:var(--vp-surface-2);border:1px solid var(--vp-border);margin-bottom:0.65rem;">
          <div>
            <div style="font-size:0.85rem;font-weight:600;">Noindex Empty Category &amp; Tag Archives</div>
            <div style="font-size:0.77rem;color:var(--vp-muted);">Prevents thin taxonomy pages with zero published posts from wasting crawl budget.</div>
          </div>
          <label class="vp-switch" data-tip="Noindex empty category and tag archives">
            <input type="checkbox" name="noindex_empty_archives" value="1" ${cfg.noindex_empty_archives ? 'checked' : ''} aria-label="Noindex Empty Category and Tag Archives">
            <span class="vp-switch-track"></span>
          </label>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.78rem 0.9rem;border-radius:10px;background:var(--vp-surface-2);border:1px solid var(--vp-border);">
          <div>
            <div style="font-size:0.85rem;font-weight:600;">Auto-Detect FAQPage Schema from Content</div>
            <div style="font-size:0.77rem;color:var(--vp-muted);">Automatically appends a <code>FAQPage</code> node inside <code>@graph</code> when an entry contains <code>/faq</code> accordions or an explicit FAQ Q&amp;A section (never duplicates existing FAQ schemas).</div>
          </div>
          <label class="vp-switch" data-tip="Auto-detect FAQPage JSON-LD from explicit FAQ sections and /faq blocks">
            <input type="checkbox" name="auto_detect_faq" value="1" ${cfg.auto_detect_faq !== false ? 'checked' : ''} aria-label="Auto-Detect FAQPage Schema from Content">
            <span class="vp-switch-track"></span>
          </label>
        </div>
      </section>

      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.globe}<span>${escapeHtml(_('seo_titles_social_head'))}</span></span>
        </div>

        <div class="form-row">
          <label>${escapeHtml(_('seo_title_sep'))}</label>
          <div class="vp-sep-grid" id="seo-title-sep-group" role="radiogroup" aria-label="${escapeHtml(_('seo_title_sep'))}">
            ${VALID_TITLE_SEPARATORS.map((sep) => `
              <label class="vp-sep-tile" data-tip="Use '${escapeHtml(sep)}' between title and site name">
                <input type="radio" name="title_separator" value="${escapeHtml(sep)}" ${cfg.title_separator === sep ? 'checked' : ''}>
                <span class="vp-sep-box">${escapeHtml(sep)}</span>
              </label>
            `).join('')}
          </div>
          <div style="font-size:0.78rem;color:var(--vp-muted);" id="seo-sep-preview" data-site-name="${escapeHtml(siteName)}">
            ${escapeHtml(_('preview_label'))}: <strong style="color:var(--vp-text);">Article Title ${escapeHtml(cfg.title_separator || '-')} ${escapeHtml(siteName)}</strong>
          </div>
        </div>

        <div class="vp-pro-grid-2">
          <div class="form-row" style="margin-bottom:0;">
            <label for="seo-default-og">${escapeHtml(_('seo_default_og'))}</label>
            <input type="text" inputmode="url" id="seo-default-og" name="default_og_image" value="${escapeHtml(cfg.default_og_image || '')}" placeholder="${escapeHtml((cleanSiteUrl || 'https://example.com') + '/media/og-default.webp')}">
          </div>
          <div class="form-row" style="margin-bottom:0;">
            <label for="seo-twitter-card">${escapeHtml(_('seo_twitter_card'))}</label>
            <select id="seo-twitter-card" name="twitter_card_type">
              ${VALID_TWITTER_CARDS.map(
                (card) => `<option value="${escapeHtml(card)}" ${cfg.twitter_card_type === card ? 'selected' : ''}>${escapeHtml(twitterLabels[card] || card)}</option>`
              ).join('')}
            </select>
          </div>
        </div>
      </section>

      <section class="vp-card" id="seo-local-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.mapPin}<span>${escapeHtml(_('seo_local_head'))}</span></span>
          <span class="badge ${cfg.modules.local_seo ? 'badge-ok' : ''}">${escapeHtml(cfg.modules.local_seo ? _('status_active') : _('status_inactive'))}</span>
        </div>

        <div class="vp-pro-grid-2">
          <div class="form-row">
            <label for="seo-local-type">${escapeHtml(_('seo_local_entity_type'))}</label>
            <select id="seo-local-type" name="local_seo.entity_type">
              ${VALID_LOCAL_ENTITY_TYPES.map(
                (et) => `<option value="${escapeHtml(et)}" ${local.entity_type === et ? 'selected' : ''}>${escapeHtml(et)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-row">
            <label for="seo-local-name">${escapeHtml(_('seo_local_name'))}</label>
            <input type="text" id="seo-local-name" name="local_seo.name" value="${escapeHtml(local.name || '')}" placeholder="${escapeHtml(siteName)}">
          </div>
        </div>

        <div class="vp-pro-grid-2">
          <div class="form-row">
            <label for="seo-local-logo">${escapeHtml(_('seo_local_logo'))}</label>
            <input type="text" inputmode="url" id="seo-local-logo" name="local_seo.logo_url" value="${escapeHtml(local.logo_url || '')}" placeholder="${escapeHtml((cleanSiteUrl || 'https://example.com') + '/assets/logo.svg')}">
          </div>
          <div class="form-row">
            <label for="seo-local-phone">${escapeHtml(_('seo_local_phone'))}</label>
            <input type="text" id="seo-local-phone" name="local_seo.phone" value="${escapeHtml(local.phone || '')}" placeholder="+1 (555) 010-2027">
          </div>
        </div>

        <div class="form-row">
          <label for="seo-local-address">${escapeHtml(_('seo_local_address'))}</label>
          <input type="text" id="seo-local-address" name="local_seo.address" value="${escapeHtml(local.address || '')}" placeholder="120 Market St, San Francisco, CA">
        </div>

        <div class="form-row" style="margin-bottom:0;">
          <label for="seo-local-sameas">${escapeHtml(_('seo_local_sameas'))}</label>
          <textarea id="seo-local-sameas" name="local_seo.same_as" rows="2" class="vp-code-textarea" placeholder="https://github.com/your-org&#10;https://x.com/your-handle">${escapeHtml(sameAsText)}</textarea>
        </div>

        <div class="vp-pro-savebar">
          <span class="vp-pro-status" id="seo-titles-status" role="status" aria-live="polite"></span>
          <button type="submit" class="btn btn-primary">${escapeHtml(_('seo_save_titles'))}</button>
        </div>
      </section>
    </form>`;
  } else if (activeTab === 'geo') {
    const AI_BOTS = [
      { key: 'GPTBot', desc: 'OpenAI crawler powering ChatGPT Search citations and model indexing.' },
      { key: 'ClaudeBot', desc: 'Anthropic crawler indexing public documentation and editorial content.' },
      { key: 'PerplexityBot', desc: 'Perplexity AI live answer engine and real-time source attribution crawler.' },
      { key: 'Google-Extended', desc: 'Controls grounding and training opt-in for Google Gemini & Vertex AI.' },
      { key: 'CCBot', desc: 'Common Crawl open web archive used across open-weight LLM ecosystems.' },
    ];
    const llmsUrl = cleanSiteUrl ? `${cleanSiteUrl}/llms.txt` : '/llms.txt';
    const llmsFullUrl = cleanSiteUrl ? `${cleanSiteUrl}/llms-full.txt` : '/llms-full.txt';
    const fallbackPreview = `# ${siteName}\n\n> ${siteConfig?.tagline || 'Zero-Dependency Edge & AI-Native CMS'}\n${cfg.llms_intro ? `\n${cfg.llms_intro}\n` : ''}\n## Content Feeds\n- Posts: ${cfg.llms_include_posts ? 'Included' : 'Excluded'}\n- Pages: ${cfg.llms_include_pages ? 'Included' : 'Excluded'}\n- Collections: ${cfg.llms_include_collections ? 'Included' : 'Excluded'}`;
    const previewBody = String(customLlmsPreview || '').trim() || fallbackPreview;

    panelHtml = `
    <form id="seo-geo-form" method="POST" action="/api/admin/seo/pro" data-seo-section="geo">
      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.spark}<span>${escapeHtml(_('seo_geo_feeds_head'))}</span></span>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            <a href="${escapeHtml(safeHref(llmsUrl, '/llms.txt'))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${PRO_ICONS.externalLink}<span>/llms.txt</span></a>
            <a href="${escapeHtml(safeHref(llmsFullUrl, '/llms-full.txt'))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${PRO_ICONS.externalLink}<span>/llms-full.txt</span></a>
          </div>
        </div>

        <div class="form-row">
          <label for="seo-llms-intro">${escapeHtml(_('seo_llms_intro_lbl'))}</label>
          <textarea id="seo-llms-intro" name="llms_intro" rows="4" class="vp-code-textarea" placeholder="Describe your site's core topics, authoritative guides, and citation guidance for AI agents...">${escapeHtml(cfg.llms_intro || '')}</textarea>
        </div>

        <label style="display:block;font-size:0.78rem;font-weight:500;color:var(--vp-muted);margin-bottom:0.45rem;">${escapeHtml(_('seo_included_types'))}</label>
        <div class="vp-pro-check-grid" style="margin-bottom:0;">
          <label class="vp-pro-check-tile">
            <input type="checkbox" name="llms_include_posts" value="1" ${cfg.llms_include_posts ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_inc_posts'))}</span>
          </label>
          <label class="vp-pro-check-tile">
            <input type="checkbox" name="llms_include_pages" value="1" ${cfg.llms_include_pages ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_inc_pages'))}</span>
          </label>
          <label class="vp-pro-check-tile">
            <input type="checkbox" name="llms_include_collections" value="1" ${cfg.llms_include_collections ? 'checked' : ''}>
            <span>${escapeHtml(_('seo_inc_cols'))}</span>
          </label>
        </div>
      </section>

      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.bot}<span>${escapeHtml(_('seo_ai_crawlers_head'))}</span></span>
          <span style="font-size:0.78rem;color:var(--vp-muted);">${escapeHtml(_('seo_ai_crawlers_sub'))}</span>
        </div>

        <div class="vp-bot-grid">
          ${AI_BOTS.map((bot) => {
            const isAllowed = String(cfg.ai_crawlers?.[bot.key] || 'allow').toLowerCase() !== 'disallow';
            return `
            <div class="vp-bot-card" data-bot-card="${escapeHtml(bot.key)}">
              <div>
                <div class="vp-bot-head">
                  <span class="vp-bot-name">${escapeHtml(bot.key)}</span>
                  <span class="badge ${isAllowed ? 'badge-ok' : 'badge-bad'}" data-bot-status="${escapeHtml(bot.key)}" data-lbl-allowed="${escapeHtml(_('status_allowed'))}" data-lbl-blocked="${escapeHtml(_('status_blocked'))}" style="font-size:0.7rem;">${escapeHtml(isAllowed ? _('status_allowed') : _('status_blocked'))}</span>
                </div>
                <p class="vp-bot-desc" style="margin-top:0.45rem;">${escapeHtml(bot.desc)}</p>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;padding-top:0.5rem;border-top:1px solid var(--vp-border);">
                <span style="font-size:0.76rem;color:var(--vp-muted);direction:ltr;">${isAllowed ? 'Allow: /' : 'Disallow: /'}</span>
                <label class="vp-switch" data-tip="Toggle ${escapeHtml(bot.key)} crawler access">
                  <input type="checkbox" name="ai_crawlers.${escapeHtml(bot.key)}" data-ai-bot="${escapeHtml(bot.key)}" value="allow" ${isAllowed ? 'checked' : ''} aria-label="Allow ${escapeHtml(bot.key)}">
                  <span class="vp-switch-track"></span>
                </label>
              </div>
            </div>`;
          }).join('')}
        </div>

        <div class="vp-pro-savebar">
          <span class="vp-pro-status" id="seo-geo-status" role="status" aria-live="polite"></span>
          <button type="submit" class="btn btn-primary">${escapeHtml(_('seo_save_geo'))}</button>
        </div>
      </section>
    </form>

    <div class="vp-pro-grid-2">
      <section class="vp-card" style="margin-bottom:0;">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.42rem;">${PRO_ICONS.fileText}<span>${escapeHtml(_('seo_llms_preview_head'))}</span></span>
          <div style="display:flex;gap:0.4rem;">
            <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="geo-llms-preview" data-tip="Copy /llms.txt preview">${PRO_ICONS.copy}<span>${escapeHtml(_('seo_copy_btn'))}</span></button>
            <a href="${escapeHtml(safeHref(llmsUrl, '/llms.txt'))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${PRO_ICONS.externalLink}<span>${escapeHtml(_('seo_open_btn'))}</span></a>
          </div>
        </div>
        <pre id="geo-llms-preview" class="vp-code-pre">${escapeHtml(previewBody)}</pre>
      </section>

      <section class="vp-card" style="margin-bottom:0;">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.42rem;">${PRO_ICONS.book}<span>${escapeHtml(_('seo_full_feed_head'))}</span></span>
          <a href="${escapeHtml(safeHref(llmsFullUrl, '/llms-full.txt'))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${PRO_ICONS.externalLink}<span>${escapeHtml(_('seo_open_full_feed'))}</span></a>
        </div>
        <p style="margin:0 0 0.75rem;font-size:0.83rem;color:var(--vp-muted);line-height:1.58;">
          ${escapeHtml(_('seo_full_feed_desc'))}
        </p>
        <div class="vp-code-pre" style="max-height:170px;">Endpoint: ${escapeHtml(llmsFullUrl)}
Format:   text/markdown; charset=utf-8
Status:   ${escapeHtml(cfg.modules.geo_llms !== false ? _('status_active') : _('status_paused'))}</div>
      </section>
    </div>`;
  } else if (activeTab === 'robots') {
    const robotsUrl = cleanSiteUrl ? `${cleanSiteUrl}/robots.txt` : '/robots.txt';
    const sampleTestUrl = cleanSiteUrl ? `${cleanSiteUrl}/en/` : '/en/';
    const USER_AGENTS = ['*', 'Googlebot', 'Bingbot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', 'DuckDuckBot'];

    panelHtml = `
    <div class="vp-pro-split-2">
      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.terminal}<span>${escapeHtml(_('seo_robots_editor_head'))}</span></span>
          <a href="${escapeHtml(safeHref(robotsUrl, '/robots.txt'))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">${PRO_ICONS.externalLink}<span>${escapeHtml(_('seo_view_live'))}</span></a>
        </div>
        <form id="seo-robots-form" method="POST" action="/api/admin/seo/robots">
          <div class="form-row">
            <label for="seo-robots-textarea">${escapeHtml(_('seo_robots_directives'))}</label>
            <textarea id="seo-robots-textarea" name="robots_txt" rows="16" class="vp-code-textarea" spellcheck="false" placeholder="User-agent: *&#10;Allow: /&#10;Disallow: /admin/&#10;Sitemap: ${escapeHtml((cleanSiteUrl || 'https://example.com') + '/sitemap.xml')}">${escapeHtml(robotsTxt || '')}</textarea>
          </div>
          <div class="vp-pro-savebar" style="margin-top:0.5rem;">
            <span class="vp-pro-status" id="seo-robots-status" role="status" aria-live="polite"></span>
            <button type="submit" class="btn btn-primary">${escapeHtml(_('seo_save_robots'))}</button>
          </div>
        </form>
      </section>

      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.search}<span>${escapeHtml(_('seo_robots_tester_head'))}</span></span>
          <span class="badge">RFC 9309</span>
        </div>
        <p style="margin:0 0 0.85rem;font-size:0.81rem;color:var(--vp-muted);line-height:1.5;">
          ${escapeHtml(_('seo_robots_tester_sub'))}
        </p>

        <div class="form-row">
          <label for="robots-test-url">${escapeHtml(_('seo_robots_url_lbl'))}</label>
          <input type="text" id="robots-test-url" name="url" class="vp-mono-input" value="${escapeHtml(sampleTestUrl)}" placeholder="${escapeHtml(sampleTestUrl)}">
        </div>

        <div class="form-row">
          <label for="robots-test-ua">${escapeHtml(_('seo_robots_ua_lbl'))}</label>
          <select id="robots-test-ua" name="user_agent">
            ${USER_AGENTS.map((ua) => `<option value="${escapeHtml(ua)}">${escapeHtml(ua === '*' ? '* (All Crawlers)' : ua)}</option>`).join('')}
          </select>
        </div>

        <button type="button" class="btn btn-primary" id="robots-test-btn" data-endpoint="/api/admin/seo/test-robots" style="width:100%;justify-content:center;">
          ${PRO_ICONS.search}<span>${escapeHtml(_('seo_test_rule_btn'))}</span>
        </button>

        <div id="robots-test-result" class="vp-robots-result" role="status" aria-live="polite">
          ${escapeHtml(_('seo_robots_test_hint'))}
        </div>
      </section>
    </div>`;
  } else if (activeTab === 'indexnow') {
    const key = String(cfg.indexnow_key || '').trim();
    const keyVerifyUrl = key ? (cleanSiteUrl ? `${cleanSiteUrl}/${key}.txt` : `/${key}.txt`) : '';
    const logs = Array.isArray(indexNowLogs) ? indexNowLogs : [];

    panelHtml = `
    <div class="vp-pro-split-2">
      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.zap}<span>${escapeHtml(_('seo_indexnow_cfg_head'))}</span></span>
          <span class="badge ${cfg.indexnow_enabled ? 'badge-ok' : ''}">${escapeHtml(cfg.indexnow_enabled ? _('status_enabled') : _('status_disabled'))}</span>
        </div>

        <form id="seo-indexnow-form" method="POST" action="/api/admin/seo/pro" data-seo-section="indexnow">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.78rem 0.9rem;border-radius:10px;background:var(--vp-surface-2);border:1px solid var(--vp-border);margin-bottom:0.95rem;">
            <div>
              <div style="font-size:0.86rem;font-weight:600;">${escapeHtml(_('seo_indexnow_enable'))}</div>
              <div style="font-size:0.77rem;color:var(--vp-muted);">${escapeHtml(_('seo_indexnow_enable_sub'))}</div>
            </div>
            <label class="vp-switch" data-tip="Toggle IndexNow instant indexing">
              <input type="checkbox" id="indexnow-enabled-toggle" name="indexnow_enabled" value="1" ${cfg.indexnow_enabled ? 'checked' : ''} aria-label="${escapeHtml(_('seo_indexnow_enable'))}">
              <span class="vp-switch-track"></span>
            </label>
          </div>

          <div class="form-row">
            <label for="indexnow-key-input">${escapeHtml(_('seo_indexnow_key_lbl'))}</label>
            <div style="display:flex;gap:0.45rem;align-items:center;flex-wrap:wrap;">
              <input type="text" id="indexnow-key-input" name="indexnow_key" class="vp-mono-input" style="flex:1;min-width:160px;" value="${escapeHtml(key)}" readonly>
              <button type="button" class="btn btn-sm" id="indexnow-regen-key-btn" data-tip="Generate a new 32-char hex key" style="white-space:nowrap;">${PRO_ICONS.refresh}<span>${escapeHtml(_('seo_indexnow_regen'))}</span></button>
            </div>
          </div>

          ${keyVerifyUrl ? `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;padding:0.65rem 0.85rem;border-radius:9px;background:var(--vp-surface-2);border:1px solid var(--vp-border);font-size:0.78rem;margin-bottom:0.85rem;">
            <span style="color:var(--vp-muted);">${escapeHtml(_('seo_indexnow_verify_lbl'))}</span>
            <a href="${escapeHtml(safeHref(keyVerifyUrl, '/'))}" target="_blank" rel="noopener noreferrer" id="indexnow-verify-link" style="display:inline-flex;align-items:center;gap:0.3rem;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all;">
              <span>/${escapeHtml(key)}.txt</span>${PRO_ICONS.externalLink}
            </a>
          </div>` : ''}

          <div class="vp-pro-savebar">
            <span class="vp-pro-status" id="seo-indexnow-status" role="status" aria-live="polite"></span>
            <button type="submit" class="btn btn-primary">${escapeHtml(_('seo_save_indexnow'))}</button>
          </div>
        </form>
      </section>

      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.send}<span>${escapeHtml(_('seo_indexnow_manual_head'))}</span></span>
          <span class="badge">${escapeHtml(_('seo_indexnow_max_urls'))}</span>
        </div>

        <div class="form-row">
          <label for="indexnow-urls">${escapeHtml(_('seo_indexnow_urls_lbl'))}</label>
          <textarea id="indexnow-urls" name="urls" rows="7" class="vp-code-textarea" placeholder="${escapeHtml((cleanSiteUrl || 'https://example.com') + '/en/hello-world')}\n${escapeHtml((cleanSiteUrl || 'https://example.com') + '/en/about')}"></textarea>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.65rem;flex-wrap:wrap;">
          <span class="vp-pro-status" id="indexnow-ping-status" role="status" aria-live="polite"></span>
          <button type="button" class="btn btn-primary" id="indexnow-ping-btn" data-endpoint="/api/admin/seo/indexnow/ping">
            ${PRO_ICONS.send}<span>${escapeHtml(_('seo_indexnow_ping_btn'))}</span>
          </button>
        </div>
      </section>
    </div>

    <section class="vp-card">
      <div class="widget-head">
        <span>${escapeHtml(_('seo_indexnow_logs_head'))}</span>
        <span class="badge" style="font-variant-numeric:tabular-nums;">${logs.length} ${escapeHtml(_('seo_entries_word'))}</span>
      </div>
      <div class="vp-table-scroll">
        <table class="vp-table">
          <thead>
            <tr>
              <th>URL</th>
              <th>${escapeHtml(_('seo_http_status'))}</th>
              <th>${escapeHtml(_('seo_response'))}</th>
              <th>${escapeHtml(_('seo_timestamp'))}</th>
            </tr>
          </thead>
          <tbody id="indexnow-logs-tbody">
            ${logs.length
              ? logs.map((row) => {
                  const code = Number(row.status_code || 0);
                  const ok = code >= 200 && code < 300;
                  return `
                  <tr>
                    <td style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.78rem;word-break:break-all;">${escapeHtml(row.url || '')}</td>
                    <td><span class="badge ${ok ? 'badge-ok' : 'badge-bad'}" style="font-variant-numeric:tabular-nums;">${code ? `HTTP ${code}` : 'Error'}</span></td>
                    <td style="color:var(--vp-muted);max-width:340px;word-break:break-word;">${escapeHtml(row.response_text || (ok ? 'Accepted' : '—'))}</td>
                    <td style="white-space:nowrap;color:var(--vp-muted);font-variant-numeric:tabular-nums;">${escapeHtml(row.created_at || '')}</td>
                  </tr>`;
                }).join('')
              : `<tr><td colspan="4" style="color:var(--vp-muted);text-align:center;padding:1.25rem;">${escapeHtml(_('seo_no_indexnow_logs'))}</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>`;
  } else if (activeTab === 'headers') {
    const eh = cfg.edge_headers;
    const xRobotsText = Array.isArray(eh.x_robots_rules)
      ? eh.x_robots_rules.map((r) => `${r.prefix} | ${r.value}`).join('\n')
      : '';

    panelHtml = `
    <div class="vp-callout-info">
      ${PRO_ICONS.info}
      <div>
        <strong>${escapeHtml(_('seo_htaccess_title'))}</strong>
        ${escapeHtml(_('seo_htaccess_desc'))}
      </div>
    </div>

    <form id="seo-headers-form" method="POST" action="/api/admin/seo/pro" data-seo-section="headers">
      <section class="vp-card">
        <div class="widget-head">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.shield}<span>${escapeHtml(_('seo_headers_head'))}</span></span>
          <span class="badge ${cfg.modules.edge_headers ? 'badge-ok' : 'badge-warn'}">${escapeHtml(cfg.modules.edge_headers ? _('seo_headers_active') : _('seo_module_paused'))}</span>
        </div>

        <div class="vp-pro-grid-2">
          <div class="form-row">
            <label for="seo-html-cc">${escapeHtml(_('seo_html_cc'))}</label>
            <input type="text" id="seo-html-cc" name="edge_headers.html_cache_control" class="vp-mono-input" value="${escapeHtml(eh.html_cache_control || '')}" placeholder="public, max-age=60, s-maxage=300">
          </div>
          <div class="form-row">
            <label for="seo-media-cc">${escapeHtml(_('seo_media_cc'))}</label>
            <input type="text" id="seo-media-cc" name="edge_headers.media_cache_control" class="vp-mono-input" value="${escapeHtml(eh.media_cache_control || '')}" placeholder="public, max-age=31536000, immutable">
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.78rem 0.9rem;border-radius:10px;background:var(--vp-surface-2);border:1px solid var(--vp-border);margin-bottom:0.95rem;">
          <div>
            <div style="font-size:0.85rem;font-weight:600;">${escapeHtml(_('seo_hsts_title'))}</div>
            <div style="font-size:0.77rem;color:var(--vp-muted);">${escapeHtml(_('seo_hsts_sub'))}</div>
          </div>
          <label class="vp-switch" data-tip="Toggle Strict-Transport-Security header">
            <input type="checkbox" name="edge_headers.hsts_enabled" value="1" ${eh.hsts_enabled ? 'checked' : ''} aria-label="${escapeHtml(_('seo_hsts_title'))}">
            <span class="vp-switch-track"></span>
          </label>
        </div>

        <div class="vp-pro-grid-2">
          <div class="form-row">
            <label for="seo-referrer-policy">${escapeHtml(_('seo_referrer_pol'))}</label>
            <select id="seo-referrer-policy" name="edge_headers.referrer_policy">
              ${VALID_REFERRER_POLICIES.map(
                (pol) => `<option value="${escapeHtml(pol)}" ${eh.referrer_policy === pol ? 'selected' : ''}>${escapeHtml(pol)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-row">
            <label for="seo-permissions-policy">${escapeHtml(_('seo_perm_pol'))}</label>
            <input type="text" id="seo-permissions-policy" name="edge_headers.permissions_policy" class="vp-mono-input" value="${escapeHtml(eh.permissions_policy || '')}" placeholder="camera=(), microphone=(), geolocation=(), payment=()">
          </div>
        </div>

        <div class="form-row" style="margin-bottom:0;">
          <label for="seo-xrobots-rules">${escapeHtml(_('seo_xrobots_lbl'))}</label>
          <textarea id="seo-xrobots-rules" name="edge_headers.x_robots_rules_text" rows="5" class="vp-code-textarea" placeholder="/drafts | noindex, nofollow&#10;/media/private | noindex, noimageindex">${escapeHtml(xRobotsText)}</textarea>
          <div style="font-size:0.75rem;color:var(--vp-muted);margin-top:0.32rem;">${escapeHtml(_('seo_xrobots_hint'))}</div>
        </div>

        <div class="vp-pro-savebar">
          <span class="vp-pro-status" id="seo-headers-status" role="status" aria-live="polite"></span>
          <button type="submit" class="btn btn-primary">${escapeHtml(_('seo_save_headers'))}</button>
        </div>
      </section>
    </form>`;
  } else {
    // Tab 7: Site SEO & GEO Analyzer (Interactive Multi-Segment SVG Donut)
    const checks = Array.isArray(analyzerResult?.checks) ? analyzerResult.checks : [];
    const total = Number(analyzerResult?.total ?? checks.length) || 0;
    const passedChecks = checks.filter((c) => c.ok);
    const errorChecks = checks.filter((c) => !c.ok && c.severity === 'critical');
    const warnChecks = checks.filter((c) => !c.ok && c.severity !== 'critical');
    const passedCount = passedChecks.length;
    const warnCount = warnChecks.length;
    const errCount = errorChecks.length;
    const score = total > 0 ? Math.round((passedCount / total) * 100) : 0;

    const pctPassed = total > 0 ? Math.round((passedCount / total) * 100) : 0;
    const pctWarn = total > 0 ? Math.round((warnCount / total) * 100) : 0;
    const pctErr = total > 0 ? Math.max(0, 100 - pctPassed - pctWarn) : 0;

    const analyzerSegments = [
      {
        label: _('seo_analyzer_legend_passed'),
        short: _('seo_passed'),
        count: passedCount,
        pct: pctPassed,
        active: passedCount > 0,
        color: '#10b981',
        status: `${passedCount} / ${total} (${pctPassed}%)`,
        desc: passedCount > 0
          ? 'Technical SEO, metadata, structured data, and GEO signals passing audit.'
          : 'No checks passing yet — resolve critical errors below.',
      },
      {
        label: _('seo_analyzer_legend_warn'),
        short: _('seo_sev_warn'),
        count: warnCount,
        pct: pctWarn,
        active: warnCount > 0,
        color: '#f59e0b',
        status: `${warnCount} (${pctWarn}%)`,
        desc: warnCount > 0
          ? 'Recommended improvements for higher organic click-through and AI citability.'
          : 'Zero warnings — all recommended optimizations are satisfied.',
      },
      {
        label: _('seo_analyzer_legend_err'),
        short: _('seo_sev_critical'),
        count: errCount,
        pct: pctErr,
        active: errCount > 0,
        color: '#ef4444',
        status: `${errCount} (${pctErr}%)`,
        desc: errCount > 0
          ? 'High-impact blockers affecting HTTPS, indexing, or live content availability.'
          : 'Zero critical errors detected across your site.',
      },
    ];

    const donutR = 44;
    const donutCirc = Number((2 * Math.PI * donutR).toFixed(2));
    const nonZeroCount = analyzerSegments.filter((s) => s.pct > 0).length;
    const donutGap = nonZeroCount > 1 ? 3.2 : 0;
    let cumSegLen = 0;
    const donutSvgSegs = analyzerSegments.map((seg, idx) => {
      const segLen = (seg.pct / 100) * donutCirc;
      const drawLen = seg.pct > 0 ? Math.max(2, Number((segLen - donutGap).toFixed(2))) : 0;
      const dashOffset = Number((-cumSegLen).toFixed(2));
      cumSegLen += segLen;
      return { ...seg, idx, drawLen, dashOffset };
    });

    const CATEGORY_MAP = {
      https_site_url: 'tech',
      search_indexing_enabled: 'tech',
      robots_txt_valid: 'tech',
      unresolved_404_errors: 'tech',
      site_identity_complete: 'content',
      published_content_exists: 'content',
      seo_title_lengths: 'content',
      meta_descriptions_complete: 'content',
      focus_keywords_assigned: 'content',
      no_keyword_cannibalization: 'content',
      media_alt_text_coverage: 'content',
      default_og_image: 'geo',
      rich_schema_enabled: 'geo',
      geo_llms_ai_ready: 'geo',
      sitemaps_and_indexnow: 'geo',
    };
    const CATEGORY_LABELS = {
      tech: _('seo_cat_tech'),
      content: _('seo_cat_content'),
      geo: _('seo_cat_geo'),
    };
    const groupedCategories = ['tech', 'content', 'geo'];

    panelHtml = `
    <div class="vp-pro-head">
      <div>
        <h2>${PRO_ICONS.gauge}<span>${escapeHtml(_('seo_analyzer_head'))}</span></h2>
        <p>${escapeHtml(_('seo_analyzer_sub'))}</p>
      </div>
      <a href="/admin/seo?tab=analyzer" class="btn btn-sm" data-tip="Run fresh 15-point audit">${PRO_ICONS.refresh}<span>${escapeHtml(_('seo_rerun_audit'))}</span></a>
    </div>

    <div class="vp-analyzer-hero">
      <div class="vp-donut-wrap" id="vp-seo-analyzer-donut" data-segments="${escapeHtml(JSON.stringify(analyzerSegments))}" style="margin-bottom:0;">
        <div class="vp-donut-box">
          <svg class="vp-donut-svg" viewBox="0 0 112 112" role="img" aria-label="Site SEO and GEO score ${score}%">
            <circle class="vp-donut-track" cx="56" cy="56" r="${donutR}"/>
            ${donutSvgSegs
              .filter((s) => s.drawLen > 0)
              .map(
                (s) =>
                  `<circle class="vp-donut-seg" data-seg-idx="${s.idx}" cx="56" cy="56" r="${donutR}" stroke="${s.color}" stroke-dasharray="${s.drawLen} ${donutCirc}" stroke-dashoffset="${s.dashOffset}" tabindex="0" role="button" aria-label="${escapeHtml(`${s.label}: ${s.status}`)}"/>`
              )
              .join('')}
          </svg>
          <div class="vp-donut-center" id="vp-seo-donut-center" data-default-val="${score}%" data-default-sub="${passedCount}/${total} ${escapeHtml(_('seo_checks_word'))}">
            <strong id="vp-seo-donut-val">${score}%</strong>
            <span id="vp-seo-donut-sub">${passedCount}/${total} ${escapeHtml(_('seo_checks_word'))}</span>
          </div>
        </div>
        <div class="vp-donut-legend">
          ${donutSvgSegs
            .map(
              (s) =>
                `<div class="vp-donut-legend-row" data-seg-idx="${s.idx}" tabindex="0"><span class="vp-donut-legend-left"><span class="vp-donut-dot" style="background:${s.color};"></span><span class="vp-donut-legend-name">${escapeHtml(s.label)}</span></span><span class="vp-donut-legend-val">${s.count} (${s.pct}%)</span></div>`
            )
            .join('')}
        </div>
        <div class="vp-donut-popover" id="vp-seo-donut-popover" role="status" aria-live="polite">
          <div class="vp-donut-popover-title" id="vp-seo-donut-pop-title"></div>
          <div class="vp-donut-popover-meta" id="vp-seo-donut-pop-meta"></div>
          <div class="vp-donut-popover-desc" id="vp-seo-donut-pop-desc"></div>
        </div>
      </div>

      <div class="vp-analyzer-kpis">
        <div class="vp-analyzer-kpi">
          <span class="vp-analyzer-kpi-label">${escapeHtml(_('seo_overall_score'))}</span>
          <span class="vp-analyzer-kpi-val" style="color:${score >= 80 ? 'var(--vp-ok)' : score >= 50 ? 'var(--vp-warn)' : 'var(--vp-danger)'};">${score}<span style="font-size:0.84rem;color:var(--vp-muted);font-weight:500;">/100</span></span>
        </div>
        <div class="vp-analyzer-kpi">
          <span class="vp-analyzer-kpi-label">${escapeHtml(_('seo_passed'))}</span>
          <span class="vp-analyzer-kpi-val" style="color:var(--vp-ok);">${passedCount}</span>
        </div>
        <div class="vp-analyzer-kpi">
          <span class="vp-analyzer-kpi-label">${escapeHtml(_('seo_warnings_tips'))}</span>
          <span class="vp-analyzer-kpi-val" style="color:var(--vp-warn);">${warnCount}</span>
        </div>
        <div class="vp-analyzer-kpi">
          <span class="vp-analyzer-kpi-label">${escapeHtml(_('seo_critical_errors'))}</span>
          <span class="vp-analyzer-kpi-val" style="color:${errCount > 0 ? 'var(--vp-danger)' : 'var(--vp-muted)'};">${errCount}</span>
        </div>
      </div>
    </div>

    ${groupedCategories.map((catKey) => {
      const catChecks = checks.filter((c) => (CATEGORY_MAP[c.id] || 'tech') === catKey);
      if (!catChecks.length) return '';
      const catPassed = catChecks.filter((c) => c.ok).length;
      return `
      <section class="vp-card">
        <div class="widget-head">
          <span>${escapeHtml(CATEGORY_LABELS[catKey] || catKey)}</span>
          <span class="badge ${catPassed === catChecks.length ? 'badge-ok' : ''}" style="font-variant-numeric:tabular-nums;">${catPassed} / ${catChecks.length} ${escapeHtml(_('seo_passed'))}</span>
        </div>
        <div class="vp-table-scroll">
          <table class="vp-table">
            <thead>
              <tr>
                <th style="width:120px;">${escapeHtml(_('status'))}</th>
                <th>${escapeHtml(_('seo_diag_check'))}</th>
                <th style="width:120px;text-align:end;">${escapeHtml(_('actions'))}</th>
              </tr>
            </thead>
            <tbody>
              ${catChecks.map((c) => {
                const statusBadge = c.ok
                  ? `<span class="badge badge-ok">${escapeHtml(_('seo_passed'))}</span>`
                  : c.severity === 'critical'
                  ? `<span class="badge badge-bad">${escapeHtml(_('seo_sev_critical'))}</span>`
                  : c.severity === 'info'
                  ? `<span class="badge">${escapeHtml(_('seo_sev_tip'))}</span>`
                  : `<span class="badge badge-warn">${escapeHtml(_('seo_sev_warn'))}</span>`;
                const actionUrl = safeHref(c.fixUrl, '/admin/seo');
                return `
                <tr>
                  <td>${statusBadge}</td>
                  <td>
                    <div style="font-weight:600;color:var(--vp-text);margin-bottom:0.12rem;">${escapeHtml(c.title || c.id)}</div>
                    <div style="font-size:0.79rem;color:var(--vp-muted);">${escapeHtml(c.detail || '')}</div>
                  </td>
                  <td style="text-align:end;white-space:nowrap;">
                    <a href="${escapeHtml(actionUrl)}" class="btn btn-sm"><span>${escapeHtml(c.ok ? _('seo_review_btn') : _('seo_fix_btn'))}</span> <span class="vp-dir-flip" style="display:inline-flex;vertical-align:middle;">${PRO_ICONS.arrowRight}</span></a>
                  </td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </section>`;
    }).join('')}
    ${!checks.length ? `<div class="vp-card" style="text-align:center;color:var(--vp-muted);padding:2rem;">${escapeHtml(_('seo_no_analyzer_res'))} <a href="/admin/seo?tab=analyzer">${escapeHtml(_('seo_run_site_audit'))}</a></div>` : ''}`;
  }

  return `
  <style>${PRO_UI_CSS}</style>
  <div class="vp-seo-hub" data-active-tab="${escapeHtml(activeTab)}">
    ${subtabsHtml}
    ${panelHtml}
  </div>`;
}

// ============================================================================
// EXPORT 2: Visual Form Builder (/admin/forms) — Lot 8C
// ============================================================================

const DEFAULT_CONTACT_FIELDS = [
  { name: 'name', label: 'Full Name', type: 'text', required: true, width: 50, placeholder: 'Jane Doe', default_value: '', options: [], condition: { enabled: false, field: '', operator: 'equals', value: '' } },
  { name: 'email', label: 'Email Address', type: 'email', required: true, width: 50, placeholder: 'jane@example.com', default_value: '', options: [], condition: { enabled: false, field: '', operator: 'equals', value: '' } },
  { name: 'message', label: 'Message', type: 'textarea', required: true, width: 100, placeholder: 'How can we help?', default_value: '', options: [], condition: { enabled: false, field: '', operator: 'equals', value: '' } },
];

const FIELD_TYPE_LABELS = {
  text: 'Text',
  email: 'Email',
  phone: 'Phone',
  url: 'URL',
  number: 'Number',
  date: 'Date',
  textarea: 'Textarea',
  select: 'Select Dropdown',
  radio: 'Radio Group',
  checkbox: 'Checkbox',
  hidden: 'Hidden',
};

const CONDITION_OP_LABELS = {
  equals: 'Equals',
  not_equals: 'Does not equal',
  contains: 'Contains',
  checked: 'Is checked',
  not_empty: 'Is not empty',
};

const TEMPLATE_SHORT_NAMES = {
  contact: 'Simple Contact',
  quote: 'Request a Quote',
  newsletter: 'Newsletter',
  support: 'Support Ticket',
  event: 'Event Registration',
  feedback: 'Feedback',
};

const CORE_SMART_TAGS = [
  '{{admin_email}}',
  '{{site_name}}',
  '{{form_title}}',
  '{{page_url}}',
  '{{date}}',
  '{{*table}}',
];

const SMART_TAG_DESC_MAP = Object.fromEntries(
  (Array.isArray(SMART_TAGS) ? SMART_TAGS : []).map((st) => [st.tag, st.description || st.label || st.tag])
);

function renderSmartTagsBar({ targetSel = '', targetClass = '' } = {}) {
  const targetAttr = targetSel
    ? ` data-target-sel="${escapeHtml(targetSel)}"`
    : targetClass
    ? ` data-target-class="${escapeHtml(targetClass)}"`
    : '';
  return `
    <div class="fb-smart-tags-bar"${targetAttr}>
      <span class="vp-fb-tags-label">Smart Tags:</span>
      ${CORE_SMART_TAGS.map(
        (tag) =>
          `<button type="button" class="vp-fb-tag-chip fb-smart-tag-btn" data-tag="${escapeHtml(tag)}" data-tip="${escapeHtml(SMART_TAG_DESC_MAP[tag] || tag)}">${escapeHtml(tag)}</button>`
      ).join('')}
    </div>`;
}

function renderFieldCard(field, idx, { collapsed = true, _ = (k) => k } = {}) {
  const f = field && typeof field === 'object' ? field : {};
  const type = VALID_FIELD_TYPES.includes(f.type) ? f.type : 'text';
  const name = String(f.name || '');
  const label = String(f.label || '');
  const width = Number(f.width) === 50 ? 50 : 100;
  const placeholder = String(f.placeholder || '');
  const defaultValue = String(f.default_value || '');
  const required = Boolean(f.required);
  const optionsText = Array.isArray(f.options) ? f.options.join('\n') : String(f.options || '');
  const cond = f.condition && typeof f.condition === 'object' ? f.condition : {};
  const condEnabled = Boolean(cond.enabled && cond.field);
  const condField = String(cond.field || '');
  const condOp = VALID_CONDITION_OPERATORS.includes(cond.operator) ? cond.operator : 'equals';
  const condVal = String(cond.value || '');
  const hasOptions = type === 'select' || type === 'radio';

  return `
  <div class="vp-fb-field-card${collapsed ? ' is-collapsed' : ''}" draggable="true" data-field-idx="${idx}">
    <div class="vp-fb-field-head">
      <div class="vp-fb-field-left" title="Click to expand or collapse">
        <span class="vp-fb-drag-handle" data-tip="Drag to reorder" aria-hidden="true">${PRO_ICONS.grip}</span>
        <span class="vp-fb-field-summary-label" data-lbl-untitled="${escapeHtml(_('fb_untitled_field'))}">${escapeHtml(label || name || _('fb_untitled_field'))}</span>
        <span class="badge vp-fb-field-summary-type" style="font-size:0.7rem;">${escapeHtml(FIELD_TYPE_LABELS[type] || type)}</span>
        <span class="badge vp-fb-field-summary-width" style="font-size:0.7rem;font-variant-numeric:tabular-nums;">${width}%</span>
        <span class="badge badge-warn vp-fb-field-summary-req" style="font-size:0.68rem;${required ? '' : 'display:none;'}">${escapeHtml(_('fb_required_badge'))}</span>
        <span class="badge vp-fb-field-summary-cond" style="font-size:0.68rem;${condEnabled ? '' : 'display:none;'}">${escapeHtml(_('fb_cond_badge'))}</span>
      </div>
      <div class="vp-fb-field-acts">
        <button type="button" class="vp-fb-icon-btn fb-field-up" data-tip="Move Up" aria-label="Move field up">${PRO_ICONS.chevronUp}</button>
        <button type="button" class="vp-fb-icon-btn fb-field-down" data-tip="Move Down" aria-label="Move field down">${PRO_ICONS.chevronDown}</button>
        <button type="button" class="vp-fb-icon-btn fb-field-dup" data-tip="Duplicate Field" aria-label="Duplicate field">${PRO_ICONS.copy}</button>
        <button type="button" class="vp-fb-icon-btn fb-field-toggle" data-tip="Expand / Collapse" aria-label="Toggle field details">${PRO_ICONS.chevronDown}</button>
        <button type="button" class="vp-fb-icon-btn danger fb-field-remove" data-tip="Remove Field" aria-label="Remove field">${PRO_ICONS.trash}</button>
      </div>
    </div>
    <div class="vp-fb-field-body">
      <div class="vp-pro-grid-3">
        <div class="form-row" style="margin-bottom:0;">
          <label>Field Type</label>
          <select class="fb-f-type">
            ${VALID_FIELD_TYPES.map(
              (ft) => `<option value="${escapeHtml(ft)}" ${type === ft ? 'selected' : ''}>${escapeHtml(FIELD_TYPE_LABELS[ft] || ft)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="form-row" style="margin-bottom:0;">
          <label>Label</label>
          <input type="text" class="fb-f-label" value="${escapeHtml(label)}" placeholder="e.g. Full Name">
        </div>
        <div class="form-row" style="margin-bottom:0;">
          <label>Name (machine key)</label>
          <input type="text" class="fb-f-name vp-mono-input" value="${escapeHtml(name)}" placeholder="e.g. full_name">
        </div>
      </div>
      <div class="vp-pro-grid-3" style="align-items:end;">
        <div class="form-row" style="margin-bottom:0;">
          <label>Width</label>
          <select class="fb-f-width">
            <option value="100" ${width === 100 ? 'selected' : ''}>100% (Full Width)</option>
            <option value="50" ${width === 50 ? 'selected' : ''}>50% (Half Width)</option>
          </select>
        </div>
        <div class="form-row" style="margin-bottom:0;">
          <label>Placeholder</label>
          <input type="text" class="fb-f-placeholder" value="${escapeHtml(placeholder)}" placeholder="Hint text inside input...">
        </div>
        <label class="vp-pro-check-tile" style="height:38px;margin-bottom:0;">
          <input type="checkbox" class="fb-f-required" ${required ? 'checked' : ''}>
          <span>Required field</span>
        </label>
      </div>
      <div class="form-row" style="margin-bottom:0;">
        <label>Default Value (optional — pre-fills input or sets hidden value)</label>
        <input type="text" class="fb-f-default" value="${escapeHtml(defaultValue)}" placeholder="Optional default value...">
      </div>
      <div class="form-row fb-f-options-wrap" style="margin-bottom:0;"${hasOptions ? '' : ' hidden'}>
        <label>Options (one option per line)</label>
        <textarea class="fb-f-options" rows="3" placeholder="Sales&#10;Support&#10;Partnership">${escapeHtml(optionsText)}</textarea>
      </div>
      <div class="vp-fb-cond-box">
        <label class="vp-pro-check-tile" style="margin-bottom:0;display:inline-flex;width:auto;">
          <input type="checkbox" class="fb-c-enabled" ${condEnabled ? 'checked' : ''}>
          <span>Enable conditional logic</span>
        </label>
        <div class="fb-c-row"${condEnabled ? '' : ' hidden'}>
          <div class="form-row" style="margin-bottom:0;">
            <label>Show When Field</label>
            <select class="fb-c-field" data-selected="${escapeHtml(condField)}">
              <option value="">Select field…</option>
              ${condField ? `<option value="${escapeHtml(condField)}" selected>${escapeHtml(condField)}</option>` : ''}
            </select>
          </div>
          <div class="form-row" style="margin-bottom:0;">
            <label>Operator</label>
            <select class="fb-c-op">
              ${VALID_CONDITION_OPERATORS.map(
                (op) => `<option value="${escapeHtml(op)}" ${condOp === op ? 'selected' : ''}>${escapeHtml(CONDITION_OP_LABELS[op] || op)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-row" style="margin-bottom:0;">
            <label>Match Value</label>
            <input type="text" class="fb-c-val" value="${escapeHtml(condVal)}" placeholder="Value to match">
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

function renderEmailRuleCard(rule, idx) {
  const r = rule && typeof rule === 'object' ? rule : {};
  return `
  <div class="vp-fb-email-card" data-email-idx="${idx}">
    <div class="vp-fb-email-head">
      <strong style="font-size:0.84rem;display:inline-flex;align-items:center;gap:0.4rem;">${PRO_ICONS.mail}<span>Notification Rule #<span class="fb-email-num">${idx + 1}</span></span></strong>
      <button type="button" class="vp-fb-icon-btn danger fb-email-remove" data-tip="Remove email rule" aria-label="Remove email rule">${PRO_ICONS.trash}</button>
    </div>
    <div class="vp-pro-grid-2">
      <div class="form-row">
        <label>To (supports <code>{{admin_email}}</code> or <code>{{email}}</code>)</label>
        <input type="text" class="fb-e-to" value="${escapeHtml(r.to || '')}" placeholder="{{admin_email}} or {{email}}">
      </div>
      <div class="form-row">
        <label>Reply-To (optional)</label>
        <input type="text" class="fb-e-reply-to" value="${escapeHtml(r.reply_to || '')}" placeholder="{{email}}">
      </div>
    </div>
    <div class="form-row">
      <label>Subject</label>
      <input type="text" class="fb-e-subject" value="${escapeHtml(r.subject || '')}" placeholder="[{{site_name}}] New {{form_title}} from {{name}}">
      ${renderSmartTagsBar({ targetClass: 'fb-e-subject' })}
    </div>
    <div class="form-row" style="margin-bottom:0;">
      <label>Message Template</label>
      <textarea class="fb-e-message" rows="3" placeholder="Hi team,&#10;&#10;You received a new submission:&#10;{{*table}}">${escapeHtml(r.message || '')}</textarea>
      ${renderSmartTagsBar({ targetClass: 'fb-e-message' })}
      <div style="font-size:0.74rem;color:var(--vp-muted);margin-top:0.28rem;">You can also use any form field key like <code>{{name}}</code>, <code>{{email}}</code>, or <code>{{*}}</code> (plain summary).</div>
    </div>
  </div>`;
}

export function renderFormsBuilderView({
  forms = [],
  editingForm = null,
  emailConfigured = false,
  pages = [],
  turnstile = {},
  siteUrl = '',
  siteConfig = {},
} = {}) {
  const lang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(lang, key, vars);
  const cleanSiteUrl = String(siteUrl || '').trim().replace(/\/+$/, '');
  const list = Array.isArray(forms) ? forms : [];
  const pageList = Array.isArray(pages) ? pages : [];
  const tsCfg = turnstile && typeof turnstile === 'object' ? turnstile : {};
  const tsEnabled = Boolean(tsCfg.enabled);
  const tsSiteKey = String(tsCfg.site_key || '');
  const tsHasSecret = Boolean(tsCfg.has_secret);

  const isEditing = Boolean(editingForm && editingForm.id);
  const currentTitle = isEditing ? String(editingForm.title || '') : '';
  const currentSlug = isEditing ? String(editingForm.slug || '') : 'contact';
  const currentSubmitLabel = isEditing ? String(editingForm.submit_label || 'Submit') : 'Send Message';
  const currentActive = isEditing ? Number(editingForm.is_active ?? 1) !== 0 : true;
  const currentConfirmType = editingForm?.confirmation_type === 'redirect' ? 'redirect' : 'message';
  const currentConfirmMsg = String(
    editingForm?.confirmation_message || 'Thank you! Your submission has been received.'
  );
  const currentConfirmRedirect = String(editingForm?.confirmation_redirect || '');
  const activeFields =
    Array.isArray(editingForm?.fields) && editingForm.fields.length
      ? editingForm.fields
      : DEFAULT_CONTACT_FIELDS;
  const activeEmailRules = Array.isArray(editingForm?.email_rules) ? editingForm.email_rules : [];

  const embedOrigin = cleanSiteUrl || 'https://YOUR_VYPLO_URL';
  const embedSnippet = `<div data-vyplo-form="${currentSlug}"></div>\n<script src="${embedOrigin}/embed.js" data-vyplo-site="${embedOrigin}" defer></script>`;
  const shortcodeSnippet = `[vyplo-form slug="${currentSlug}"]`;
  const directFormUrl = `${embedOrigin}/forms/${encodeURIComponent(currentSlug)}`;
  const leadsUrl = `/admin/leads${isEditing ? `?form=${encodeURIComponent(currentSlug)}` : ''}`;
  const previewUrl = `/forms/${encodeURIComponent(currentSlug)}?preview=1`;

  return `
  <style>${PRO_UI_CSS}</style>
  <div class="vp-toolbar">
    <div>
      <p style="margin:0;font-size:0.84rem;color:var(--vp-muted);">${escapeHtml(_('fb_subtitle'))}</p>
    </div>
    <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
      <a href="${escapeHtml(leadsUrl)}" class="btn" data-tip="Inspect captured form submissions">${PRO_ICONS.inbox}<span>${escapeHtml(_('fb_view_submissions'))}</span></a>
      <a href="${escapeHtml(previewUrl)}" target="_blank" rel="noopener noreferrer" class="btn${isEditing ? '' : ' is-disabled'}" id="fb-preview-link"${isEditing ? ' data-tip="Open live form preview in a new tab"' : ' aria-disabled="true" data-unsaved="1" data-tip="Save this form first to open a standalone preview"'}>${PRO_ICONS.eye}<span>${escapeHtml(_('preview_label'))}</span></a>
      <button type="button" class="btn" id="fb-open-embed-modal" data-tip="Embed in a Vyplo page, copy shortcode, or share link">${PRO_ICONS.code}<span>${escapeHtml(_('fb_embed_btn'))}</span></button>
      <a href="/admin/forms?new=1" class="btn btn-primary" id="fb-new-form-btn">${PRO_ICONS.plus}<span>${escapeHtml(_('fb_new_form_btn'))}</span></a>
    </div>
  </div>

  <div class="vp-fb-layout">
    <!-- Left Column: Existing Forms List -->
    <aside class="vp-card" style="padding:1rem;">
      <div class="widget-head" style="margin-bottom:0.75rem;">
        <span>${escapeHtml(_('fb_your_forms'))}</span>
        <span class="badge" style="font-variant-numeric:tabular-nums;">${list.length}</span>
      </div>
      <div class="vp-fb-list" id="fb-forms-list">
        ${list.length
          ? list.map((f) => {
              const selected = isEditing && Number(editingForm.id) === Number(f.id);
              const fCount = Array.isArray(f.fields) ? f.fields.length : 0;
              const subCount = Number(f.submission_count || 0);
              const isActive = Number(f.is_active ?? 1) !== 0;
              const shortTag = `[vyplo-form slug="${f.slug}"]`;
              return `
              <div class="vp-fb-item ${selected ? 'is-active' : ''}" data-form-card="${f.id}">
                <div class="vp-fb-item-head">
                  <a href="/admin/forms?id=${f.id}" class="vp-fb-item-title" style="text-decoration:none;"><span class="badge" style="font-family:monospace;font-size:0.68rem;margin-inline-end:0.35rem;">#${Number(f.id)}</span>${escapeHtml(f.title || f.slug)}</a>
                  <span class="badge ${isActive ? 'badge-ok' : ''}" style="font-size:0.68rem;">${escapeHtml(isActive ? _('status_active') : _('status_paused'))}</span>
                </div>
                <div class="vp-fb-item-meta">
                  <code>${escapeHtml(f.slug)}</code>
                  <span>&middot;</span>
                  <span>${fCount}</span>
                  <span>&middot;</span>
                  <a href="/admin/leads?form=${encodeURIComponent(f.slug)}" style="color:inherit;text-decoration:underline;">${subCount}</a>
                </div>
                <div class="vp-fb-item-actions">
                  <a href="/admin/forms?id=${f.id}" class="btn btn-sm">${PRO_ICONS.edit}<span>${escapeHtml(_('edit'))}</span></a>
                  <button type="button" class="btn btn-sm fb-copy-embed-btn" data-copy-embed="${escapeHtml(shortTag)}" data-tip="Copy Vyplo shortcode">${PRO_ICONS.copy}<span>${escapeHtml(_('fb_embed_btn'))}</span></button>
                  <button type="button" class="btn btn-sm fb-delete-form-btn" data-form-id="${f.id}" data-form-title="${escapeHtml(f.title || f.slug)}" data-endpoint="/api/admin/forms/delete" data-tip="${escapeHtml(_('delete'))}" aria-label="${escapeHtml(_('delete'))}" style="color:var(--vp-danger);">${PRO_ICONS.trash}</button>
                </div>
              </div>`;
            }).join('')
          : `<div style="padding:1.25rem 0.6rem;text-align:center;color:var(--vp-muted);font-size:0.82rem;">${escapeHtml(_('fb_no_forms'))}</div>`}
      </div>
    </aside>

    <!-- Right Column: Interactive Forms Pro Builder -->
    <section class="vp-card" style="padding:1.2rem 1.3rem;">
      <!-- 6 Starter Templates Bar -->
      <div class="vp-fb-tpl-bar" id="fb-templates-bar" data-templates="${escapeHtml(JSON.stringify(FORM_TEMPLATES))}">
        <span class="vp-fb-tpl-label">${PRO_ICONS.spark}<span>${escapeHtml(_('fb_starter_tpl'))}</span></span>
        ${FORM_TEMPLATES.map((tpl) => {
          const pillLabel = tpl.name || TEMPLATE_SHORT_NAMES[tpl.id] || tpl.title || tpl.id;
          return `<button type="button" class="vp-fb-tpl-pill" data-fb-template="${escapeHtml(tpl.id)}" data-tip="${escapeHtml(tpl.description || tpl.title || '')}">${escapeHtml(pillLabel)}</button>`;
        }).join('')}
      </div>

      <!-- 3 Builder Subtabs -->
      <div class="vp-fb-subtabs" role="tablist" aria-label="Form builder sections">
        <button type="button" class="vp-fb-subtab active" role="tab" aria-selected="true" data-fb-tab="builder">${PRO_ICONS.sliders}<span>${escapeHtml(_('fb_tab_builder'))}</span></button>
        <button type="button" class="vp-fb-subtab" role="tab" aria-selected="false" data-fb-tab="preview">${PRO_ICONS.eye}<span>${escapeHtml(_('fb_tab_preview'))}</span></button>
        <button type="button" class="vp-fb-subtab" role="tab" aria-selected="false" data-fb-tab="spam">${PRO_ICONS.shield}<span>${escapeHtml(_('fb_tab_spam'))}</span></button>
      </div>

      <!-- Panel 1: Builder -->
      <div data-fb-panel="builder">
        <form id="vp-form-builder" method="POST" action="/api/admin/forms/save" data-form-id="${isEditing ? editingForm.id : ''}" data-site-url="${escapeHtml(embedOrigin)}">
          <input type="hidden" name="id" id="fb-form-id" value="${isEditing ? editingForm.id : ''}">

          <div class="vp-pro-head" style="padding-bottom:0.85rem;border-bottom:1px solid var(--vp-border);">
            <div>
              <h2>${isEditing ? `${escapeHtml(_('fb_edit_form'))}: ${escapeHtml(currentTitle)}` : escapeHtml(_('fb_create_new_form'))}</h2>
              <p>${escapeHtml(_('fb_subtitle'))}</p>
            </div>
            <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;">
              <label class="vp-switch" data-tip="${escapeHtml(_('fb_active_tip'))}">
                <input type="checkbox" name="is_active" id="fb-is-active" value="1" ${currentActive ? 'checked' : ''}>
                <span class="vp-switch-track"></span>
                <span class="vp-switch-label">${escapeHtml(_('status_active'))}</span>
              </label>
              <button type="submit" class="btn btn-primary" id="fb-save-top-btn">${escapeHtml(_('fb_save_form'))}</button>
            </div>
          </div>

          <div class="vp-pro-grid-3">
            <div class="form-row">
              <label for="fb-title">${escapeHtml(_('fb_form_title_lbl'))}</label>
              <input type="text" id="fb-title" name="title" value="${escapeHtml(currentTitle)}" placeholder="e.g. Contact Us" required>
            </div>
            <div class="form-row">
              <label for="fb-slug">${escapeHtml(_('fb_form_slug_lbl'))}</label>
              <input type="text" id="fb-slug" name="slug" class="vp-mono-input" value="${escapeHtml(currentSlug)}" placeholder="contact-us" data-slug-locked="${isEditing ? '1' : '0'}" required>
            </div>
            <div class="form-row">
              <label for="fb-submit-label">${escapeHtml(_('fb_submit_lbl'))}</label>
              <input type="text" id="fb-submit-label" name="submit_label" value="${escapeHtml(currentSubmitLabel)}" placeholder="Send Message">
            </div>
          </div>

          <!-- Dynamic Fields Builder -->
          <div class="vp-fb-section">
            <div class="vp-fb-section-head">
              <h3>${PRO_ICONS.sliders}<span>${escapeHtml(_('fb_form_fields'))}</span><span class="badge" id="fb-fields-count" style="font-variant-numeric:tabular-nums;">${activeFields.length}</span></h3>
              <div style="display:flex;align-items:center;gap:0.45rem;">
                <button type="button" class="btn btn-sm" id="fb-toggle-all-btn" data-state="collapsed" data-lbl-expand="${escapeHtml(_('fb_expand_all'))}" data-lbl-collapse="${escapeHtml(_('fb_collapse_all'))}">${escapeHtml(_('fb_expand_all'))}</button>
                <button type="button" class="btn btn-sm" id="fb-add-field-btn">${PRO_ICONS.plus}<span>${escapeHtml(_('fb_add_field'))}</span></button>
              </div>
            </div>
            <div class="vp-fb-fields-list" id="fb-fields-list">
              ${activeFields.map((field, idx) => renderFieldCard(field, idx, { collapsed: true, _ })).join('')}
            </div>
          </div>

          <!-- Confirmation Settings -->
          <div class="vp-fb-section">
            <div class="vp-fb-section-head">
              <h3>${PRO_ICONS.checkCircle}<span>${escapeHtml(_('fb_confirm_head'))}</span></h3>
            </div>
            <div class="vp-fb-radio-row">
              <label class="vp-fb-radio-card">
                <input type="radio" name="confirmation_type" value="message" ${currentConfirmType === 'message' ? 'checked' : ''}>
                <div>
                  <strong>${escapeHtml(_('fb_confirm_msg_title'))}</strong>
                  <span>${escapeHtml(_('fb_confirm_msg_desc'))}</span>
                </div>
              </label>
              <label class="vp-fb-radio-card">
                <input type="radio" name="confirmation_type" value="redirect" ${currentConfirmType === 'redirect' ? 'checked' : ''}>
                <div>
                  <strong>${escapeHtml(_('fb_confirm_redir_title'))}</strong>
                  <span>${escapeHtml(_('fb_confirm_redir_desc'))}</span>
                </div>
              </label>
            </div>

            <div class="form-row" id="fb-confirm-msg-wrap"${currentConfirmType === 'redirect' ? ' hidden' : ''}>
              <label for="fb-confirm-msg">${escapeHtml(_('fb_confirm_msg_lbl'))}</label>
              <textarea id="fb-confirm-msg" name="confirmation_message" rows="3" placeholder="Thank you! Your submission has been received.">${escapeHtml(currentConfirmMsg)}</textarea>
              ${renderSmartTagsBar({ targetSel: '#fb-confirm-msg' })}
            </div>

            <div class="form-row" id="fb-confirm-redirect-wrap"${currentConfirmType === 'redirect' ? '' : ' hidden'}>
              <label for="fb-confirm-redirect">${escapeHtml(_('fb_confirm_redir_lbl'))}</label>
              <input type="text" id="fb-confirm-redirect" name="confirmation_redirect" class="vp-mono-input" value="${escapeHtml(currentConfirmRedirect)}" placeholder="/en/thank-you or https://example.com/thanks">
            </div>
          </div>

          <!-- Auto-Email Notifications -->
          <div class="vp-fb-section">
            <div class="vp-fb-section-head">
              <div style="display:flex;align-items:center;gap:0.55rem;flex-wrap:wrap;">
                <h3>${PRO_ICONS.mail}<span>${escapeHtml(_('fb_email_head'))}</span></h3>
                <span class="badge ${emailConfigured ? 'badge-ok' : 'badge-warn'}">${escapeHtml(emailConfigured ? _('fb_email_active') : _('fb_email_unconfigured'))}</span>
                <a href="/admin/connectors?tab=email" style="font-size:0.78rem;font-weight:500;">${escapeHtml(emailConfigured ? _('fb_email_settings') : _('fb_configure_email'))} <span class="vp-dir-flip" style="display:inline-flex;vertical-align:middle;">${PRO_ICONS.arrowRight}</span></a>
              </div>
              <button type="button" class="btn btn-sm" id="fb-add-email-btn">${PRO_ICONS.plus}<span>${escapeHtml(_('fb_add_email_rule'))}</span></button>
            </div>
            <div id="fb-emails-list">
              ${activeEmailRules.map((rule, idx) => renderEmailRuleCard(rule, idx)).join('')}
            </div>
            <div id="fb-emails-empty" style="font-size:0.8rem;color:var(--vp-muted);padding:0.65rem 0.85rem;border-radius:9px;border:1px dashed var(--vp-border);${activeEmailRules.length ? 'display:none;' : ''}">
              ${escapeHtml(_('fb_no_email_rules'))} <a href="${escapeHtml(leadsUrl)}">${escapeHtml(_('nav_leads'))}</a>
            </div>
          </div>

          <!-- Live Embed Snippet Box -->
          <div class="vp-fb-section">
            <div class="vp-fb-section-head">
              <h3>${PRO_ICONS.code}<span>${escapeHtml(_('fb_snippet_head'))}</span></h3>
              <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="fb-embed-code" data-tip="${escapeHtml(_('fb_copy_snippet'))}">${PRO_ICONS.copy}<span>${escapeHtml(_('fb_copy_snippet'))}</span></button>
            </div>
            <pre id="fb-embed-code" class="vp-code-pre">${escapeHtml(embedSnippet)}</pre>
          </div>

          <div class="vp-pro-savebar">
            <span class="vp-pro-status" id="fb-save-status" role="status" aria-live="polite"></span>
            <button type="submit" class="btn btn-primary" id="fb-save-btn">${escapeHtml(_('fb_save_form'))}</button>
          </div>
        </form>

        <template id="fb-field-template">${renderFieldCard({ name: '', label: _('fb_new_field_lbl'), type: 'text', required: false, width: 100, placeholder: '', default_value: '', options: [], condition: { enabled: false, field: '', operator: 'equals', value: '' } }, 0, { collapsed: false, _ })}</template>
        <template id="fb-email-template">${renderEmailRuleCard({ to: '{{admin_email}}', reply_to: '{{email}}', subject: '[{{site_name}}] New {{form_title}} submission', message: 'New submission received on {{date}}:\n\n{{*table}}' }, 0)}</template>
      </div>

      <!-- Panel 2: Live Preview -->
      <div data-fb-panel="preview" hidden>
        <div class="vp-fb-preview-bar">
          <p style="margin:0;font-size:0.82rem;color:var(--vp-muted);">${escapeHtml(_('fb_preview_bar_sub'))}</p>
          <div class="vp-fb-vp-group" role="group" aria-label="Preview viewport">
            <button type="button" class="btn btn-sm vp-fb-vp-btn active" data-fb-viewport="desktop">${PRO_ICONS.monitor}<span>${escapeHtml(_('ed_vp_desktop'))}</span></button>
            <button type="button" class="btn btn-sm vp-fb-vp-btn" data-fb-viewport="mobile">${PRO_ICONS.smartphone}<span>${escapeHtml(_('ed_vp_mobile'))}</span></button>
          </div>
        </div>
        <div id="fb-live-preview-stage" class="vp-fb-preview-stage"></div>
      </div>

      <!-- Panel 3: Anti-Spam & Turnstile -->
      <div data-fb-panel="spam" hidden>
        <div class="vp-pro-head" style="margin-bottom:0.85rem;">
          <div>
            <h2>${PRO_ICONS.shield}<span>${escapeHtml(_('fb_spam_head'))}</span></h2>
            <p>${escapeHtml(_('fb_spam_sub'))}</p>
          </div>
        </div>

        <div class="vp-fb-spam-badges" style="margin-bottom:1rem;">
          <span class="badge badge-ok">${PRO_ICONS.checkCircle}<span>Honeypot ${escapeHtml(_('status_active'))}</span></span>
          <span class="badge badge-ok">${PRO_ICONS.checkCircle}<span>Time-Trap (1.2s) ${escapeHtml(_('status_active'))}</span></span>
          <span class="badge badge-ok">${PRO_ICONS.checkCircle}<span>Rate Limit 5/10m ${escapeHtml(_('status_active'))}</span></span>
        </div>

        <form id="fb-turnstile-form" method="POST" action="/api/admin/forms/turnstile">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.82rem 0.95rem;border-radius:10px;background:var(--vp-surface-2);border:1px solid var(--vp-border);margin-bottom:1rem;">
            <div>
              <div style="font-size:0.86rem;font-weight:600;">${escapeHtml(_('fb_ts_enable'))}</div>
              <div style="font-size:0.77rem;color:var(--vp-muted);">${escapeHtml(_('fb_ts_enable_sub'))}</div>
            </div>
            <label class="vp-switch" data-tip="${escapeHtml(_('fb_ts_enable'))}">
              <input type="checkbox" id="fb-ts-enabled" name="enabled" value="1" ${tsEnabled ? 'checked' : ''} aria-label="${escapeHtml(_('fb_ts_enable'))}">
              <span class="vp-switch-track"></span>
            </label>
          </div>

          <div class="vp-pro-grid-2">
            <div class="form-row">
              <label for="fb-ts-site-key">${escapeHtml(_('fb_ts_site_key'))}</label>
              <input type="text" id="fb-ts-site-key" name="site_key" class="vp-mono-input" value="${escapeHtml(tsSiteKey)}" placeholder="0x4AAAAAAA..." autocomplete="off">
            </div>
            <div class="form-row">
              <label for="fb-ts-secret-key">${escapeHtml(_('fb_ts_secret_key'))}</label>
              <input type="password" id="fb-ts-secret-key" name="secret_key" class="vp-mono-input" value="" placeholder="${tsHasSecret ? '•••••••• (saved — leave blank to keep)' : '0x4AAA...'}" autocomplete="new-password">
            </div>
          </div>

          <div class="vp-pro-savebar">
            <span class="vp-pro-status" id="fb-ts-status" role="status" aria-live="polite"></span>
            <button type="submit" class="btn btn-primary" id="fb-ts-save-btn">${escapeHtml(_('fb_save_antispam'))}</button>
          </div>
        </form>
      </div>
    </section>
  </div>

  <!-- Embed Form Modal -->
  <div class="modal-backdrop" id="fb-embed-modal">
    <div class="modal-box" style="max-width:660px;">
      <div class="vp-toolbar" style="margin-bottom:0.7rem;">
        <h3 style="margin:0;font-weight:600;display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.code}<span>${escapeHtml(_('fb_embed_modal_title'))}</span></h3>
        <button type="button" class="btn btn-sm ed-icon-btn" id="fb-embed-close" aria-label="${escapeHtml(_('ed_close'))}">${PRO_ICONS.x}</button>
      </div>

      <div class="vp-fb-subtabs" role="tablist" aria-label="Embed methods" style="margin-bottom:0.95rem;">
        <button type="button" class="vp-fb-subtab active" role="tab" aria-selected="true" data-embed-tab="page">${PRO_ICONS.fileText}<span>${escapeHtml(_('fb_embed_tab_page'))}</span></button>
        <button type="button" class="vp-fb-subtab" role="tab" aria-selected="false" data-embed-tab="shortcode">${PRO_ICONS.code}<span>${escapeHtml(_('fb_embed_tab_shortcode'))}</span></button>
        <button type="button" class="vp-fb-subtab" role="tab" aria-selected="false" data-embed-tab="external">${PRO_ICONS.globe}<span>${escapeHtml(_('fb_embed_tab_external'))}</span></button>
      </div>

      <div data-embed-panel="page">
        <div class="vp-fb-embed-opt">
          <label for="fb-embed-page-select" style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:0.42rem;">${escapeHtml(_('fb_embed_existing_lbl'))}</label>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;">
            <select id="fb-embed-page-select" style="flex:1;min-width:200px;">
              <option value="">${escapeHtml(_('fb_embed_select_ph'))}</option>
              ${pageList
                .map(
                  (p) =>
                    `<option value="${Number(p.id)}">${escapeHtml(p.title || p.slug || `Page #${p.id}`)} (/${escapeHtml(p.slug || '')})</option>`
                )
                .join('')}
            </select>
            <button type="button" class="btn btn-primary btn-sm" id="fb-embed-insert-btn">${escapeHtml(_('fb_embed_insert_btn'))}</button>
          </div>
        </div>

        <div class="vp-fb-embed-opt" style="margin-top:0.78rem;">
          <label for="fb-embed-new-page-title" style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:0.42rem;">${escapeHtml(_('fb_embed_new_lbl'))}</label>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center;">
            <input type="text" id="fb-embed-new-page-title" value="${escapeHtml(currentTitle || 'Contact Us')}" placeholder="e.g. Contact Us" style="flex:1;min-width:200px;">
            <button type="button" class="btn btn-sm" id="fb-embed-create-page-btn">${escapeHtml(_('fb_embed_create_btn'))}</button>
          </div>
        </div>

        <div id="fb-embed-page-result" style="margin-top:0.85rem;font-size:0.83rem;"></div>
      </div>

      <div data-embed-panel="shortcode" hidden>
        <p style="margin:0 0 0.55rem;font-size:0.82rem;color:var(--vp-muted);">${escapeHtml(_('fb_embed_shortcode_sub'))}</p>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.4rem;">
          <strong style="font-size:0.8rem;">${escapeHtml(_('fb_embed_shortcode_lbl'))}</strong>
          <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="fb-embed-shortcode">${PRO_ICONS.copy}<span>${escapeHtml(_('seo_copy_btn'))}</span></button>
        </div>
        <pre id="fb-embed-shortcode" class="vp-code-pre">${escapeHtml(shortcodeSnippet)}</pre>
      </div>

      <div data-embed-panel="external" hidden>
        <div style="margin-bottom:0.9rem;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.4rem;">
            <strong style="font-size:0.8rem;">${escapeHtml(_('fb_embed_direct_lbl'))}</strong>
            <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="fb-embed-direct-url">${PRO_ICONS.copy}<span>${escapeHtml(_('fb_copy_link'))}</span></button>
          </div>
          <pre id="fb-embed-direct-url" class="vp-code-pre">${escapeHtml(directFormUrl)}</pre>
        </div>
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.4rem;">
            <strong style="font-size:0.8rem;">${escapeHtml(_('fb_embed_external_lbl'))}</strong>
            <button type="button" class="btn btn-sm vp-copy-btn" data-copy-target="fb-embed-modal-code">${PRO_ICONS.copy}<span>${escapeHtml(_('fb_copy_snippet'))}</span></button>
          </div>
          <pre id="fb-embed-modal-code" class="vp-code-pre">${escapeHtml(embedSnippet)}</pre>
        </div>
      </div>
    </div>
  </div>`;
}

// ============================================================================
// EXPORT 3: Release Feed & Environment Page (/admin/whats-new) — Lot 8B
// ============================================================================

export function renderWhatsNewView({ feed = {}, envCard = {}, siteConfig = {} } = {}) {
  const lang = getAdminLang(siteConfig);
  const _ = (key, vars) => t(lang, key, vars);
  const items = Array.isArray(feed?.items) ? feed.items : [];
  const version = String(envCard?.version || feed?.version || VYPLO_VERSION);
  const latestVersion = String(feed?.latestVersion || version);
  const hasUpdate = Boolean(feed?.hasUpdate);

  const categoryBadgeClass = (cat) => {
    const c = String(cat || '').toLowerCase();
    if (c === 'security') return 'badge-warn';
    if (c === 'release' || c === 'enterprise') return 'badge-ok';
    return '';
  };

  const specs = [
    { key: _('wn_runtime'), val: envCard?.runtime || 'Portable Edge / Node.js' },
    { key: _('wn_database'), val: envCard?.database || 'SQLite / D1' },
    { key: _('wn_storage'), val: envCard?.storage || 'R2 / Local' },
    { key: _('wn_ai_provider'), val: envCard?.aiProvider || _('wn_not_configured') },
    {
      key: _('wn_email_conn'),
      val: envCard?.emailConfigured ? _('wn_configured') : _('wn_not_configured'),
      badgeClass: envCard?.emailConfigured ? 'badge-ok' : '',
    },
    { key: _('wn_license'), val: envCard?.license || 'Fair Source (FSL-1.1-MIT)' },
  ];

  return `
  <style>${PRO_UI_CSS}</style>
  <div class="vp-wn-layout">
    <!-- Left Column: Editorial Release Timeline -->
    <div class="vp-wn-timeline">
      ${items.length
        ? items.map((item, idx) => {
            const highlights = Array.isArray(item.highlights) ? item.highlights : [];
            const docsHref = item.docsUrl && /^https:\/\//i.test(String(item.docsUrl)) ? item.docsUrl : '';
            return `
            <article class="vp-card vp-wn-card">
              <div class="vp-wn-meta">
                ${item.date ? `<span class="vp-wn-date">${escapeHtml(item.date)}</span>` : ''}
                <span class="badge ${idx === 0 ? 'badge-ok' : ''}" style="font-variant-numeric:tabular-nums;">v${escapeHtml(item.version || version)}</span>
                ${item.category ? `<span class="badge ${categoryBadgeClass(item.category)}">${escapeHtml(item.category)}</span>` : ''}
              </div>
              <h3 class="vp-wn-title">${escapeHtml(item.title || '')}</h3>
              ${item.summary ? `<p class="vp-wn-summary">${escapeHtml(item.summary)}</p>` : ''}
              ${highlights.length
                ? `<ul class="vp-wn-highlights">${highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
                : ''}
              ${docsHref
                ? `<div class="vp-wn-foot">
                    <span style="font-size:0.75rem;color:var(--vp-muted);">${escapeHtml(_('wn_changelog'))}</span>
                    <a href="${escapeHtml(docsHref)}" target="_blank" rel="noopener noreferrer" class="vp-wn-docs-link">
                      <span>${escapeHtml(_('wn_read_docs'))}</span>${PRO_ICONS.arrowRight}
                    </a>
                  </div>`
                : ''}
            </article>`;
          }).join('')
        : `<div class="vp-card" style="text-align:center;color:var(--vp-muted);padding:2rem;">${escapeHtml(_('wn_no_notes'))}</div>`}
    </div>

    <!-- Right Sticky Column: Product & Environment Card -->
    <aside class="vp-card vp-wn-env-card">
      <div class="vp-wn-brand-box">
        <img src="/_vyplo/assets/logo.svg" alt="Vyplo">
        <span class="vp-wn-ver-pill">v${escapeHtml(version)}</span>
      </div>

      <div class="vp-wn-status-row">
        <span style="color:var(--vp-muted);font-weight:500;">${escapeHtml(_('status'))}</span>
        ${hasUpdate
          ? `<span class="badge badge-warn">${escapeHtml(_('wn_update_avail'))} (v${escapeHtml(latestVersion)})</span>`
          : `<span class="badge badge-ok">${escapeHtml(_('wn_up_to_date'))}</span>`}
      </div>

      <ul class="vp-wn-spec-list">
        ${specs.map((row) => `
          <li class="vp-wn-spec-row">
            <span class="vp-wn-spec-key">${escapeHtml(row.key)}</span>
            <span class="vp-wn-spec-val">${row.badgeClass ? `<span class="badge ${row.badgeClass}">${escapeHtml(row.val)}</span>` : escapeHtml(row.val)}</span>
          </li>
        `).join('')}
      </ul>

      <div class="vp-wn-actions">
        <a href="https://vyplo.dev/docs" target="_blank" rel="noopener noreferrer" class="btn">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.book}<span>${escapeHtml(_('wn_documentation'))}</span></span>
          ${PRO_ICONS.externalLink}
        </a>
        <a href="/admin/health" class="btn">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.health}<span>${escapeHtml(_('nav_site_health'))}</span></span>
          ${PRO_ICONS.arrowRight}
        </a>
        <a href="https://github.com/vyplocms/vyplo" target="_blank" rel="noopener noreferrer" class="btn">
          <span style="display:inline-flex;align-items:center;gap:0.45rem;">${PRO_ICONS.github}<span>${escapeHtml(_('wn_github'))}</span></span>
          ${PRO_ICONS.externalLink}
        </a>
      </div>
    </aside>
  </div>`;
}
