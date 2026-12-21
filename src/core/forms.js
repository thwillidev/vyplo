/**
 * Vyplo Forms Pro — Visual Form Builder & Universal Dynamic Forms Engine (Zero Dependencies)
 * Portable across Cloudflare Workers (D1) and Node.js 22+ (node:sqlite).
 * Hardened against Stored XSS, prototype pollution, email/CSV header injection,
 * open redirects, SSRF, bot spam (Honeypot + Time-Trap + Cloudflare Turnstile),
 * and oversized payloads.
 */

import {
  escapeCsvCell,
  escapeHtml,
  hashClientIp,
  safeFetchExternal,
  sha256Hex,
  timingSafeEqualStr,
} from './security.js';
import { decryptSecret, encryptSecret } from './auth-security.js';
import { getSetting, setSetting } from './site-config.js';
import { isDemoMode } from './demo-mode.js';
import { slugify } from './translator.js';
import { getEmailConfig, isEmailEnabled, sendTransactionalEmail } from './email.js';
import { dispatchWebhooks } from './webhooks.js';

export const VALID_FIELD_TYPES = [
  'text',
  'email',
  'phone',
  'url',
  'number',
  'date',
  'textarea',
  'select',
  'radio',
  'checkbox',
  'hidden',
];

export const VALID_CONDITION_OPERATORS = ['equals', 'not_equals', 'contains', 'checked', 'not_empty'];

export const SMART_TAGS = [
  { tag: '{{admin_email}}', label: 'Admin Email', description: 'Configured site or admin email address' },
  { tag: '{{site_name}}', label: 'Site Name', description: 'Current site name from site settings' },
  { tag: '{{form_title}}', label: 'Form Title', description: 'Title of the submitted form' },
  { tag: '{{form_slug}}', label: 'Form Slug', description: 'Machine slug of the submitted form' },
  { tag: '{{page_url}}', label: 'Page URL', description: 'URL of the page where the form was submitted' },
  { tag: '{{date}}', label: 'Submission Date', description: 'Submission UTC date (YYYY-MM-DD)' },
  { tag: '{{time}}', label: 'Submission Time', description: 'Submission UTC time (HH:MM:SS UTC)' },
  { tag: '{{*}}', label: 'All Fields (Text)', description: 'All submitted field key/value pairs as plain text' },
  { tag: '{{*table}}', label: 'All Fields (HTML Table)', description: 'All submitted fields rendered as a safe HTML table' },
];

const VALID_FIELD_TYPE_SET = new Set(VALID_FIELD_TYPES);
const VALID_CONDITION_OPERATOR_SET = new Set(VALID_CONDITION_OPERATORS);
const MAX_FIELDS = 30;
const MAX_OPTIONS = 50;
const MAX_EMAIL_RULES = 5;
const MAX_FIELD_VALUE_LEN = 5000;
const MAX_TOTAL_SUBMISSION_CHARS = 60000;
const MAX_RECIPIENTS_PER_RULE = 5;
const MAX_EMAILS_PER_SUBMISSION = 10;
const TIME_TRAP_MIN_MS = 1200;
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_SETTING_KEY = 'turnstile_config';
const TURNSTILE_AAD = 'turnstile_secret';

const FIELD_NAME_RE = /^[a-z][a-z0-9_-]{0,48}$/;
const FORM_SLUG_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const STRICT_EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const SMART_META_KEYS = ['admin_email', 'site_name', 'form_title', 'form_slug', 'page_url', 'date', 'time'];

const FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'hasownproperty',
  'isprototypeof',
  'propertyisenumerable',
  'tolocalestring',
]);

const RESERVED_FORM_SLUGS = new Set([
  'submit',
  'new',
  'create',
  'edit',
  'delete',
  'update',
  'export',
  'api',
  'admin',
  'forms',
  'leads',
]);

function isForbiddenKey(key) {
  return FORBIDDEN_KEYS.has(String(key || '').toLowerCase());
}

function stripHeaderControls(val, maxLen = 200) {
  if (typeof val !== 'string' && typeof val !== 'number') return '';
  return String(val)
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, '')
    .trim()
    .slice(0, maxLen);
}

function cleanSingleLine(val, maxLen = 200) {
  if (typeof val !== 'string' && typeof val !== 'number') return '';
  return String(val)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim()
    .slice(0, maxLen);
}

function cleanMultiline(val, maxLen = 5000) {
  if (typeof val !== 'string' && typeof val !== 'number') return '';
  return String(val)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLen);
}

function isTruthyCheckbox(val) {
  return (
    val === true ||
    val === 1 ||
    val === '1' ||
    (typeof val === 'string' && /^(true|on|yes)$/i.test(val.trim()))
  );
}

function isValidPhone(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length < 5 || s.length > 40) return false;
  if (!/^[+\d(][\d\s().\-/]{4,39}$/.test(s)) return false;
  const digits = (s.match(/\d/g) || []).length;
  return digits >= 5 && digits <= 20;
}

function isValidHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 500) return false;
  if (/[\r\n\u0000-\u001f\u007f\\]/.test(s)) return false;
  try {
    const u = new URL(s);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return false;
    return Boolean(u.hostname);
  } catch {
    return false;
  }
}

function isValidIsoDate(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isValidEmail(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 254) return false;
  if (/[\r\n\u0000-\u001f\u007f]/.test(s)) return false;
  const at = s.indexOf('@');
  if (at <= 0 || at > 64) return false;
  return STRICT_EMAIL_RE.test(s);
}

/**
 * Validates confirmation redirect URLs: allows only relative paths starting with '/'
 * (blocking '//' protocol-relative URLs and backslashes) or strict 'https://' URLs
 * without embedded credentials. Blocks javascript:, data:, vbscript:, etc.
 */
export function sanitizeRedirectUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 500) return '';
  if (/[\r\n\u0000-\u001f\u007f\\]/.test(s)) return '';
  if (s.startsWith('/')) {
    if (s.startsWith('//') || s.includes('..')) return '';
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

export { escapeCsvCell };

async function generateSignedTimestampToken(ctx, slug) {
  const ts = String(Date.now());
  const secret = ctx?.secrets?.sessionSecret;
  if (!secret || String(secret).trim().length < 16) return ts;
  const sig = (await sha256Hex(`vy-form-ts:${secret}:${String(slug || '')}:${ts}`)).slice(0, 16);
  return `${ts}.${sig}`;
}

function normalizeFieldCondition(rawCond, selfName = '') {
  if (!rawCond || typeof rawCond !== 'object' || Array.isArray(rawCond)) {
    return { enabled: false, field: '', operator: 'equals', value: '' };
  }
  const enabledFlag =
    rawCond.enabled === true ||
    rawCond.enabled === 1 ||
    rawCond.enabled === '1' ||
    rawCond.enabled === 'true';
  const rawTarget = String(rawCond.field ?? '').trim().toLowerCase();
  const field =
    rawTarget && !isForbiddenKey(rawTarget) && FIELD_NAME_RE.test(rawTarget) && rawTarget !== selfName
      ? rawTarget
      : '';
  const rawOp = String(rawCond.operator ?? 'equals').trim().toLowerCase();
  const operator = VALID_CONDITION_OPERATOR_SET.has(rawOp) ? rawOp : 'equals';
  const value = cleanSingleLine(rawCond.value ?? '', 200);
  return {
    enabled: Boolean(enabledFlag && field),
    field,
    operator,
    value,
  };
}

/**
 * Pure O(1) conditional logic evaluator.
 * Returns `true` when the field should be shown (always `true` when disabled or unconfigured).
 */
export function evaluateFieldCondition(condition, data) {
  if (!condition || typeof condition !== 'object' || !condition.enabled || !condition.field) {
    return true;
  }
  const targetKey = String(condition.field).trim().toLowerCase();
  if (!targetKey || isForbiddenKey(targetKey) || !FIELD_NAME_RE.test(targetKey)) {
    return true;
  }

  let rawVal;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    if (Object.prototype.hasOwnProperty.call(data, targetKey)) {
      rawVal = data[targetKey];
    } else if (Object.prototype.hasOwnProperty.call(data, condition.field)) {
      rawVal = data[condition.field];
    }
  }

  const op = String(condition.operator || 'equals').trim().toLowerCase();
  if (op === 'checked') {
    return isTruthyCheckbox(rawVal);
  }
  if (op === 'not_empty') {
    if (typeof rawVal === 'boolean') return rawVal;
    return String(rawVal ?? '').trim().length > 0;
  }

  const actual =
    typeof rawVal === 'boolean'
      ? rawVal
        ? 'true'
        : 'false'
      : String(rawVal ?? '').trim();
  const expected = String(condition.value ?? '').trim();

  if (op === 'equals') {
    return actual.toLowerCase() === expected.toLowerCase();
  }
  if (op === 'not_equals') {
    return actual.toLowerCase() !== expected.toLowerCase();
  }
  if (op === 'contains') {
    return actual.toLowerCase().includes(expected.toLowerCase());
  }
  return true;
}

/**
 * Validates and normalizes up to 30 form field definitions.
 * Strictly rejects prototype-polluting keys and invalid field names.
 */
export function normalizeFormFields(rawFields) {
  let list = rawFields;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  const out = [];
  const seenNames = new Set();

  for (const raw of list) {
    if (out.length >= MAX_FIELDS) break;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;

    const hasExplicitName =
      Object.prototype.hasOwnProperty.call(raw, 'name') &&
      raw.name !== undefined &&
      raw.name !== null &&
      String(raw.name).trim() !== '';
    let candidateName = '';

    if (hasExplicitName) {
      const rawNameStr = String(raw.name).trim();
      if (isForbiddenKey(rawNameStr)) continue;
      candidateName = rawNameStr.toLowerCase();
    } else if (typeof raw.label === 'string' && raw.label.trim()) {
      const derived = slugify(raw.label, 'en')
        .replace(/-/g, '_')
        .replace(/^[^a-z]+/, '')
        .slice(0, 49);
      if (isForbiddenKey(derived)) continue;
      candidateName = derived;
    }

    if (!candidateName || isForbiddenKey(candidateName) || !FIELD_NAME_RE.test(candidateName)) {
      continue;
    }
    if (seenNames.has(candidateName)) continue;

    const rawType = String(raw.type || 'text').trim().toLowerCase();
    const type = VALID_FIELD_TYPE_SET.has(rawType) ? rawType : 'text';

    const label = cleanSingleLine(raw.label ?? candidateName, 120) || candidateName;
    const required = raw.required === true || raw.required === 1 || raw.required === '1' || raw.required === 'true';
    const width = Number(raw.width) === 50 || String(raw.width).trim() === '50' ? 50 : 100;
    const placeholder = cleanSingleLine(raw.placeholder ?? '', 160);
    const default_value = cleanSingleLine(raw.default_value ?? '', 200);

    let options = [];
    if (type === 'select' || type === 'radio') {
      let rawOpts = raw.options;
      if (typeof rawOpts === 'string') {
        rawOpts = rawOpts.split(/\r?\n|,/);
      }
      if (Array.isArray(rawOpts)) {
        const seenOpts = new Set();
        for (const opt of rawOpts) {
          if (options.length >= MAX_OPTIONS) break;
          const cleaned = cleanSingleLine(opt, 120);
          if (!cleaned || seenOpts.has(cleaned)) continue;
          seenOpts.add(cleaned);
          options.push(cleaned);
        }
      }
    }

    const condition = normalizeFieldCondition(raw.condition, candidateName);

    seenNames.add(candidateName);
    out.push({
      name: candidateName,
      label,
      type,
      required,
      width,
      placeholder,
      default_value,
      options,
      condition,
    });
  }

  return out;
}

/**
 * 6 curated starter templates ready for 1-click creation in the Forms Pro builder.
 */
export const FORM_TEMPLATES = [
  {
    id: 'contact',
    slug: 'contact',
    title: 'Simple Contact',
    description: 'Clean contact form with name, email, and message.',
    submit_label: 'Send Message',
    confirmation_message: 'Thanks {{name}}, we received your message and will reply shortly!',
    fields: normalizeFormFields([
      { name: 'name', label: 'Full Name', type: 'text', required: true, width: 50, placeholder: 'Ada Lovelace' },
      { name: 'email', label: 'Email Address', type: 'email', required: true, width: 50, placeholder: 'ada@example.com' },
      { name: 'message', label: 'Message', type: 'textarea', required: true, width: 100, placeholder: 'How can we help?' },
    ]),
    email_rules: [
      {
        to: '{{admin_email}}',
        reply_to: '{{email}}',
        subject: '[{{site_name}}] New {{form_title}} from {{name}}',
        message: 'New contact submission on {{date}} at {{time}}:\n\n{{*table}}',
      },
    ],
  },
  {
    id: 'quote',
    slug: 'request-quote',
    title: 'Request a Quote',
    description: 'Project inquiry with conditional follow-up and budget tiers.',
    submit_label: 'Request Quote',
    confirmation_message: 'Thanks {{name}}! We received your quote request for {{service}}.',
    fields: normalizeFormFields([
      { name: 'name', label: 'Your Name', type: 'text', required: true, width: 50, placeholder: 'Jane Doe' },
      { name: 'email', label: 'Work Email', type: 'email', required: true, width: 50, placeholder: 'jane@company.com' },
      { name: 'phone', label: 'Phone Number', type: 'phone', required: false, width: 50, placeholder: '+1 (555) 123-4567' },
      {
        name: 'service',
        label: 'Service Needed',
        type: 'select',
        required: true,
        width: 50,
        options: ['Website', 'Edge CMS', 'Consulting', 'Other'],
      },
      {
        name: 'other_details',
        label: 'Tell us about your custom service',
        type: 'text',
        required: true,
        width: 100,
        placeholder: 'Describe the service you need',
        condition: { enabled: true, field: 'service', operator: 'equals', value: 'Other' },
      },
      {
        name: 'budget',
        label: 'Estimated Budget',
        type: 'radio',
        required: true,
        width: 100,
        options: ['< $2k', '$2k–$10k', '$10k+'],
      },
      { name: 'details', label: 'Project Details', type: 'textarea', required: true, width: 100, placeholder: 'Goals, timeline, and links...' },
    ]),
    email_rules: [
      {
        to: '{{admin_email}}',
        reply_to: '{{email}}',
        subject: '[{{site_name}}] Quote Request: {{service}} ({{budget}})',
        message: 'Quote request received on {{date}} from {{page_url}}:\n\n{{*table}}',
      },
    ],
  },
  {
    id: 'newsletter',
    slug: 'newsletter',
    title: 'Newsletter Signup',
    description: 'Compact opt-in subscription form with GDPR consent checkbox.',
    submit_label: 'Subscribe',
    confirmation_message: 'Welcome aboard, {{name}}! You are now subscribed to {{site_name}}.',
    fields: normalizeFormFields([
      { name: 'name', label: 'First Name', type: 'text', required: false, width: 50, placeholder: 'Optional' },
      { name: 'email', label: 'Email Address', type: 'email', required: true, width: 50, placeholder: 'you@example.com' },
      { name: 'consent', label: 'I agree to receive email updates and newsletters', type: 'checkbox', required: true, width: 100 },
    ]),
    email_rules: [],
  },
  {
    id: 'support',
    slug: 'support-ticket',
    title: 'Support Ticket',
    description: 'Structured customer support form with priority levels and issue URL.',
    submit_label: 'Submit Ticket',
    confirmation_message: 'Thanks {{name}}, your {{priority}} priority support ticket has been logged.',
    fields: normalizeFormFields([
      { name: 'name', label: 'Full Name', type: 'text', required: true, width: 50, placeholder: 'Your name' },
      { name: 'email', label: 'Email Address', type: 'email', required: true, width: 50, placeholder: 'you@example.com' },
      {
        name: 'priority',
        label: 'Priority',
        type: 'radio',
        required: true,
        width: 100,
        options: ['Low', 'Normal', 'Urgent'],
      },
      { name: 'issue_url', label: 'Affected Page URL', type: 'url', required: false, width: 100, placeholder: 'https://example.com/page' },
      { name: 'description', label: 'Issue Description', type: 'textarea', required: true, width: 100, placeholder: 'Steps to reproduce and expected behavior...' },
    ]),
    email_rules: [
      {
        to: '{{admin_email}}',
        reply_to: '{{email}}',
        subject: '[{{site_name}}] [{{priority}}] Support Ticket from {{name}}',
        message: 'Support ticket submitted on {{date}} at {{time}}:\n\n{{*table}}',
      },
    ],
  },
  {
    id: 'event',
    slug: 'event-registration',
    title: 'Event Registration',
    description: 'RSVP form with attendee count, preferred date, and contact phone.',
    submit_label: 'Register Now',
    confirmation_message: 'You are registered, {{name}}! We look forward to seeing you on {{event_date}}.',
    fields: normalizeFormFields([
      { name: 'name', label: 'Attendee Name', type: 'text', required: true, width: 50, placeholder: 'Full name' },
      { name: 'email', label: 'Email Address', type: 'email', required: true, width: 50, placeholder: 'you@example.com' },
      { name: 'phone', label: 'Phone Number', type: 'phone', required: false, width: 50, placeholder: '+1 (555) 123-4567' },
      { name: 'attendees', label: 'Number of Attendees', type: 'number', required: true, width: 50, placeholder: '1', default_value: '1' },
      { name: 'event_date', label: 'Event Date', type: 'date', required: true, width: 100 },
      { name: 'notes', label: 'Dietary or Accessibility Notes', type: 'textarea', required: false, width: 100, placeholder: 'Any special requests?' },
    ]),
    email_rules: [
      {
        to: '{{admin_email}}',
        reply_to: '{{email}}',
        subject: '[{{site_name}}] Event RSVP: {{name}} ({{attendees}})',
        message: 'New event registration on {{date}}:\n\n{{*table}}',
      },
    ],
  },
  {
    id: 'feedback',
    slug: 'customer-feedback',
    title: 'Customer Feedback',
    description: '5-point satisfaction rating survey with open comments.',
    submit_label: 'Send Feedback',
    confirmation_message: 'Thank you for your feedback! We appreciate you rating us "{{rating}}".',
    fields: normalizeFormFields([
      { name: 'name', label: 'Name', type: 'text', required: false, width: 50, placeholder: 'Optional' },
      { name: 'email', label: 'Email', type: 'email', required: false, width: 50, placeholder: 'Optional' },
      {
        name: 'rating',
        label: 'Overall Experience',
        type: 'radio',
        required: true,
        width: 100,
        options: ['5 - Excellent', '4 - Good', '3 - Average', '2 - Fair', '1 - Poor'],
      },
      { name: 'comments', label: 'Comments & Suggestions', type: 'textarea', required: true, width: 100, placeholder: 'What did you love or what can we improve?' },
    ]),
    email_rules: [
      {
        to: '{{admin_email}}',
        reply_to: '{{email}}',
        subject: '[{{site_name}}] Feedback Received: {{rating}}',
        message: 'Customer feedback received on {{date}} from {{page_url}}:\n\n{{*table}}',
      },
    ],
  },
];

/**
 * Validates and normalizes up to 5 auto-email notification rules.
 * Strips CR/LF and control characters from header fields (to, reply_to, subject)
 * to prevent SMTP/API email header injection.
 */
export function normalizeEmailRules(rawRules) {
  let list = rawRules;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  const out = [];
  for (const raw of list) {
    if (out.length >= MAX_EMAIL_RULES) break;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;

    const to = stripHeaderControls(raw.to ?? '', 250);
    const reply_to = stripHeaderControls(raw.reply_to ?? '', 160);
    const subject = cleanSingleLine(raw.subject ?? '', 160);
    const message = cleanMultiline(raw.message ?? '', 6000);

    if (!to) continue;

    out.push({
      to,
      reply_to,
      subject,
      message,
    });
  }

  return out;
}

function buildSafeDataMap(dataObj) {
  const map = Object.create(null);
  if (!dataObj || typeof dataObj !== 'object' || Array.isArray(dataObj)) return map;
  for (const key of Object.keys(dataObj)) {
    if (!key || isForbiddenKey(key)) continue;
    const raw = dataObj[key];
    if (raw === undefined || raw === null) {
      map[key] = '';
    } else if (typeof raw === 'boolean') {
      map[key] = raw ? 'Yes' : 'No';
    } else if (typeof raw === 'string' || typeof raw === 'number') {
      map[key] = cleanMultiline(String(raw), MAX_FIELD_VALUE_LEN);
    }
  }
  return map;
}

function buildSafeMetaMap(options = {}) {
  const map = Object.create(null);
  const metaSrc = options && typeof options.meta === 'object' && options.meta !== null && !Array.isArray(options.meta)
    ? options.meta
    : null;
  const nowIso = new Date().toISOString();
  for (const key of SMART_META_KEYS) {
    let raw;
    if (metaSrc && Object.prototype.hasOwnProperty.call(metaSrc, key) && metaSrc[key] !== undefined && metaSrc[key] !== null) {
      raw = metaSrc[key];
    } else if (options && Object.prototype.hasOwnProperty.call(options, key) && options[key] !== undefined && options[key] !== null) {
      raw = options[key];
    }
    if (raw !== undefined) {
      map[key] = cleanSingleLine(String(raw), 500);
    } else if (key === 'date') {
      map[key] = nowIso.slice(0, 10);
    } else if (key === 'time') {
      map[key] = `${nowIso.slice(11, 19)} UTC`;
    }
  }
  return map;
}

function formatAllPlain(safeMap) {
  const keys = Object.keys(safeMap);
  if (!keys.length) return '';
  return keys.map((k) => `${k}: ${safeMap[k]}`).join('\n');
}

function formatAllHtmlTable(safeMap) {
  const keys = Object.keys(safeMap);
  if (!keys.length) return '';
  const rows = keys
    .map((k) => {
      const safeKey = escapeHtml(k);
      const safeVal = escapeHtml(safeMap[k]).replace(/\n/g, '<br>');
      return `<tr><th style="text-align:left;vertical-align:top;padding:8px 12px;border:1px solid #e2e8f0;background:#f8fafc;color:#334155;font-weight:600;width:32%;">${safeKey}</th><td style="padding:8px 12px;border:1px solid #e2e8f0;color:#0f172a;word-break:break-word;">${safeVal}</td></tr>`;
    })
    .join('');
  return `<table style="border-collapse:collapse;width:100%;max-width:640px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;line-height:1.5;"><tbody>${rows}</tbody></table>`;
}

/**
 * Renders form email templates & confirmation messages safely with {{field_name}},
 * Smart Tags ({{admin_email}}, {{site_name}}, {{form_title}}, {{form_slug}}, {{page_url}}, {{date}}, {{time}}),
 * {{*}}, and {{*table}}.
 * Always escapes keys, values, and literal template text with escapeHtml() when html: true.
 * Strips CR/LF when stripCrlf/singleLine is true (for header fields like to, reply_to, subject).
 */
export function renderFormEmailTemplate(template, dataObj, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const html = Boolean(opts.html);
  const noCrlf = Boolean(opts.stripCrlf || opts.singleLine);
  const src = typeof template === 'string' ? template : String(template ?? '');
  const safeMap = buildSafeDataMap(dataObj);
  const safeMetaMap = buildSafeMetaMap(opts);

  const tokenRe = /\{\{\s*(\*table|\*|[a-zA-Z0-9_-]{1,64})\s*\}\}/g;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > lastIndex) {
      const literal = src.slice(lastIndex, match.index);
      parts.push(html ? escapeHtml(literal).replace(/\r?\n/g, '<br>\n') : literal);
    }
    const token = match[1];
    if (token === '*table') {
      if (html) {
        parts.push(formatAllHtmlTable(safeMap));
      } else {
        parts.push(formatAllPlain(safeMap));
      }
    } else if (token === '*') {
      if (html) {
        const lines = Object.keys(safeMap).map((k) => `${escapeHtml(k)}: ${escapeHtml(safeMap[k]).replace(/\n/g, '<br>')}`);
        parts.push(lines.join('<br>\n'));
      } else {
        parts.push(formatAllPlain(safeMap));
      }
    } else {
      const lookupKey = isForbiddenKey(token) ? '' : token;
      const lowerKey = lookupKey ? lookupKey.toLowerCase() : '';
      let val = '';
      if (lookupKey && Object.prototype.hasOwnProperty.call(safeMap, lookupKey)) {
        val = safeMap[lookupKey];
      } else if (lowerKey && Object.prototype.hasOwnProperty.call(safeMap, lowerKey)) {
        val = safeMap[lowerKey];
      } else if (lowerKey && Object.prototype.hasOwnProperty.call(safeMetaMap, lowerKey)) {
        val = safeMetaMap[lowerKey];
      }
      if (noCrlf) {
        parts.push(stripHeaderControls(val, 500));
      } else if (html) {
        parts.push(escapeHtml(val).replace(/\n/g, '<br>'));
      } else {
        parts.push(val);
      }
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < src.length) {
    const tail = src.slice(lastIndex);
    parts.push(html ? escapeHtml(tail).replace(/\r?\n/g, '<br>\n') : tail);
  }

  const joined = parts.join('');
  if (noCrlf) {
    return joined.replace(/[\r\n\u0000-\u001f\u007f]+/g, '').trim();
  }
  return joined.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
}

// ============================================================================
// Anti-Spam 2027 — Cloudflare Turnstile Configuration & Verification
// ============================================================================

export async function getTurnstileConfig(ctx) {
  let stored = null;
  try {
    if (ctx?.db) {
      stored = await getSetting(ctx, TURNSTILE_SETTING_KEY);
    }
  } catch {
    stored = null;
  }
  const obj = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const enabled = obj.enabled === true || obj.enabled === 1 || obj.enabled === '1' || obj.enabled === 'true';
  const site_key = stripHeaderControls(obj.site_key ?? '', 200);

  let secret_key = '';
  if (obj.secret_key_enc) {
    if (ctx?.secrets?.sessionSecret) {
      secret_key =
        (await decryptSecret(obj.secret_key_enc, ctx.secrets.sessionSecret, {
          purpose: 'turnstile',
          aad: TURNSTILE_AAD,
        })) || '';
    }
  } else if (obj.secret_key) {
    secret_key = stripHeaderControls(obj.secret_key, 200);
  }
  const has_corrupt_secret = Boolean(obj.secret_key_enc && !secret_key);

  return {
    enabled,
    site_key,
    secret_key,
    has_secret: Boolean(secret_key),
    has_corrupt_secret,
  };
}

export async function getTurnstilePublicConfig(ctx) {
  const cfg = await getTurnstileConfig(ctx);
  const active = Boolean(cfg.enabled && cfg.site_key && cfg.has_secret && !cfg.has_corrupt_secret);
  return {
    enabled: active,
    site_key: active ? cfg.site_key : '',
  };
}

export async function saveTurnstileConfig(ctx, { enabled = false, site_key = '', secret_key = '', clear_secret = false } = {}) {
  let existing = null;
  try {
    if (ctx?.db) {
      existing = await getSetting(ctx, TURNSTILE_SETTING_KEY);
    }
  } catch {
    existing = null;
  }
  const prev = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};

  const enabledBool = enabled === true || enabled === 1 || enabled === '1' || enabled === 'true';
  const cleanSiteKey = stripHeaderControls(site_key ?? '', 200);
  const cleanSecret = stripHeaderControls(secret_key ?? '', 200);
  const shouldClear = clear_secret === true || clear_secret === 1 || clear_secret === '1';

  let secretKeyEnc = '';
  let resolvedSecret = '';
  if (shouldClear) {
    secretKeyEnc = '';
  } else if (cleanSecret) {
    if (!ctx?.secrets?.sessionSecret) {
      throw new Error('SESSION_SECRET is required to encrypt Turnstile secret key');
    }
    resolvedSecret = cleanSecret;
    secretKeyEnc = await encryptSecret(cleanSecret, ctx.secrets.sessionSecret, {
      purpose: 'turnstile',
      aad: TURNSTILE_AAD,
    });
  } else if (prev.secret_key_enc) {
    secretKeyEnc = String(prev.secret_key_enc);
    if (ctx?.secrets?.sessionSecret) {
      resolvedSecret =
        (await decryptSecret(secretKeyEnc, ctx.secrets.sessionSecret, {
          purpose: 'turnstile',
          aad: TURNSTILE_AAD,
        })) || '';
    }
  } else if (prev.secret_key) {
    if (!ctx?.secrets?.sessionSecret) {
      throw new Error('SESSION_SECRET is required to encrypt Turnstile secret key');
    }
    resolvedSecret = String(prev.secret_key);
    secretKeyEnc = await encryptSecret(resolvedSecret, ctx.secrets.sessionSecret, {
      purpose: 'turnstile',
      aad: TURNSTILE_AAD,
    });
  }

  const stored = {
    enabled: enabledBool,
    site_key: cleanSiteKey,
    secret_key_enc: secretKeyEnc,
  };
  await setSetting(ctx, TURNSTILE_SETTING_KEY, stored);
  return {
    ok: true,
    enabled: enabledBool,
    site_key: cleanSiteKey,
    has_secret: Boolean(resolvedSecret),
    has_corrupt_secret: Boolean(secretKeyEnc && !resolvedSecret),
  };
}

export async function verifyTurnstileToken(ctx, token, ip = '') {
  const cfg = await getTurnstileConfig(ctx);
  if (!cfg.enabled) {
    return { ok: true, skipped: true };
  }
  if (!cfg.site_key || !cfg.secret_key || cfg.has_corrupt_secret) {
    return { ok: false, error: 'Anti-spam verification misconfigured' };
  }

  const cleanToken = stripHeaderControls(token ?? '', 4096);
  if (!cleanToken) {
    return { ok: false, error: 'Missing Turnstile verification token' };
  }

  const params = new URLSearchParams();
  params.set('secret', cfg.secret_key);
  params.set('response', cleanToken);
  const cleanIp = stripHeaderControls(ip ?? '', 64);
  if (cleanIp) {
    params.set('remoteip', cleanIp);
  }

  try {
    const { response, bytes } = await safeFetchExternal(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      requireHttps: true,
      timeoutMs: 4000,
      maxBytes: 64 * 1024,
    });
    if (!response || !response.ok) {
      return { ok: false, error: `Turnstile verification HTTP ${response?.status || 'error'}` };
    }
    const text = bytes ? new TextDecoder().decode(bytes) : '';
    const parsed = text ? JSON.parse(text) : null;
    if (parsed && parsed.success === true) {
      if (ctx?.siteUrl) {
        let expectedHost = '';
        try {
          expectedHost = new URL(String(ctx.siteUrl)).hostname.toLowerCase();
        } catch {}
        if (expectedHost && !['localhost', '127.0.0.1', '[::1]'].includes(expectedHost)) {
          const gotHost = String(parsed.hostname || '').trim().toLowerCase();
          if (!gotHost || gotHost !== expectedHost) {
            return { ok: false, error: 'Anti-spam verification hostname mismatch' };
          }
        }
      }
      return { ok: true };
    }
    const codes = Array.isArray(parsed?.['error-codes']) ? parsed['error-codes'] : [];
    return { ok: false, error: 'Anti-spam verification failed', codes };
  } catch {
    return { ok: false, error: 'Anti-spam verification failed' };
  }
}

// ============================================================================
// Form CRUD & Public Specification
// ============================================================================

function hydrateFormRow(row) {
  if (!row) return null;
  const fields = normalizeFormFields(row.fields_json);
  const email_rules = normalizeEmailRules(row.email_rules_json);
  const confirmation_type = row.confirmation_type === 'redirect' ? 'redirect' : 'message';
  return {
    id: Number(row.id),
    slug: String(row.slug || ''),
    title: String(row.title || ''),
    fields,
    fields_json: JSON.stringify(fields),
    submit_label: String(row.submit_label || 'Submit'),
    confirmation_type,
    confirmation_message: String(row.confirmation_message || 'Thank you! Your submission has been received.'),
    confirmation_redirect: sanitizeRedirectUrl(row.confirmation_redirect || ''),
    email_rules,
    email_rules_json: JSON.stringify(email_rules),
    is_active: Number(row.is_active ?? 1) ? 1 : 0,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
    ...(row.submission_count !== undefined ? { submission_count: Number(row.submission_count || 0) } : {}),
  };
}

export async function listForms(ctx) {
  try {
    const rows = await ctx.db.all(
      `SELECT f.*, (SELECT COUNT(*) FROM leads l WHERE l.form_name = f.slug) AS submission_count
       FROM forms f
       ORDER BY f.updated_at DESC, f.id DESC`
    );
    return rows.map(hydrateFormRow).filter(Boolean);
  } catch {
    const rows = await ctx.db.all('SELECT * FROM forms ORDER BY updated_at DESC, id DESC');
    return rows.map(hydrateFormRow).filter(Boolean);
  }
}

export async function getFormBySlug(ctx, slug) {
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean || !FORM_SLUG_RE.test(clean) || isForbiddenKey(clean)) return null;
  const row = await ctx.db.first('SELECT * FROM forms WHERE slug = ? LIMIT 1', [clean]);
  return hydrateFormRow(row);
}

export async function getFormById(ctx, id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  const row = await ctx.db.first('SELECT * FROM forms WHERE id = ? LIMIT 1', [numId]);
  return hydrateFormRow(row);
}

export async function saveForm(ctx, input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Invalid form input' };
  }

  const rawId = input.id !== undefined && input.id !== null && String(input.id).trim() !== '' ? Number(input.id) : null;
  if (rawId !== null && (!Number.isInteger(rawId) || rawId <= 0)) {
    return { ok: false, error: 'Invalid form ID' };
  }

  const title = cleanSingleLine(input.title ?? '', 120);
  if (!title) {
    return { ok: false, error: 'Form title is required' };
  }

  const rawSlugInput = String(input.slug || '').trim().toLowerCase();
  const slugSource = rawSlugInput || slugify(title, 'en');
  const slug = slugSource
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64);

  if (!slug || !FORM_SLUG_RE.test(slug) || isForbiddenKey(slug)) {
    return { ok: false, error: 'Form slug must start with a letter and contain only lowercase letters, numbers, hyphens, or underscores' };
  }
  if (RESERVED_FORM_SLUGS.has(slug)) {
    return { ok: false, error: `Form slug "${slug}" is reserved` };
  }

  const existingBySlug = await ctx.db.first('SELECT id FROM forms WHERE slug = ? LIMIT 1', [slug]);
  if (existingBySlug && Number(existingBySlug.id) !== rawId) {
    return { ok: false, error: `A form with slug "${slug}" already exists` };
  }

  const rawFieldsInput = input.fields !== undefined ? input.fields : input.fields_json;
  if (typeof rawFieldsInput === 'string' && rawFieldsInput.trim()) {
    try {
      const parsed = JSON.parse(rawFieldsInput);
      if (!Array.isArray(parsed)) return { ok: false, error: 'Fields must be a JSON array' };
    } catch {
      return { ok: false, error: 'Invalid fields JSON' };
    }
  }
  const fields = normalizeFormFields(rawFieldsInput ?? []);

  const rawEmailInput = input.email_rules !== undefined ? input.email_rules : input.email_rules_json;
  if (typeof rawEmailInput === 'string' && rawEmailInput.trim()) {
    try {
      const parsed = JSON.parse(rawEmailInput);
      if (!Array.isArray(parsed)) return { ok: false, error: 'Email rules must be a JSON array' };
    } catch {
      return { ok: false, error: 'Invalid email rules JSON' };
    }
  }
  const email_rules = normalizeEmailRules(rawEmailInput ?? []);

  const submit_label = cleanSingleLine(input.submit_label ?? 'Submit', 60) || 'Submit';
  const confirmation_type = input.confirmation_type === 'redirect' ? 'redirect' : 'message';
  const confirmation_message =
    cleanMultiline(input.confirmation_message ?? 'Thank you! Your submission has been received.', 1000) ||
    'Thank you! Your submission has been received.';

  const rawRedirect = String(input.confirmation_redirect ?? '').trim();
  const confirmation_redirect = rawRedirect ? sanitizeRedirectUrl(rawRedirect) : '';
  if (confirmation_type === 'redirect') {
    if (!rawRedirect) {
      return { ok: false, error: 'Confirmation redirect URL is required when confirmation type is redirect' };
    }
    if (!confirmation_redirect) {
      return { ok: false, error: 'Confirmation redirect URL must be a relative path (/) or an https:// URL' };
    }
  }

  const is_active = input.is_active === false || input.is_active === 0 || input.is_active === '0' ? 0 : 1;
  const fields_json = JSON.stringify(fields);
  const email_rules_json = JSON.stringify(email_rules);

  if (rawId) {
    const existing = await ctx.db.first('SELECT id FROM forms WHERE id = ? LIMIT 1', [rawId]);
    if (!existing) {
      return { ok: false, error: 'Form not found' };
    }
    await ctx.db.run(
      `UPDATE forms
       SET slug = ?, title = ?, fields_json = ?, submit_label = ?,
           confirmation_type = ?, confirmation_message = ?, confirmation_redirect = ?,
           email_rules_json = ?, is_active = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [
        slug,
        title,
        fields_json,
        submit_label,
        confirmation_type,
        confirmation_message,
        confirmation_redirect,
        email_rules_json,
        is_active,
        rawId,
      ]
    );
    const updated = await getFormById(ctx, rawId);
    return { ok: true, form: updated };
  }

  const ins = await ctx.db.run(
    `INSERT INTO forms
       (slug, title, fields_json, submit_label, confirmation_type, confirmation_message, confirmation_redirect, email_rules_json, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      slug,
      title,
      fields_json,
      submit_label,
      confirmation_type,
      confirmation_message,
      confirmation_redirect,
      email_rules_json,
      is_active,
    ]
  );
  const created = await getFormById(ctx, ins.lastRowId);
  return { ok: true, form: created };
}

export async function deleteForm(ctx, id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) {
    return { ok: false, error: 'Invalid form ID' };
  }
  const res = await ctx.db.run('DELETE FROM forms WHERE id = ?', [numId]);
  return { ok: res.changes > 0, changes: res.changes };
}

/**
 * Returns strictly public form specification for rendering in embed.js or public pages.
 * NEVER exposes email_rules_json, confirmation_redirect, or internal admin metadata.
 */
export async function getPublicFormSpec(ctx, slugOrId) {
  const raw = String(slugOrId || '').trim();
  const form = /^\d+$/.test(raw) ? await getFormById(ctx, Number(raw)) : await getFormBySlug(ctx, raw);
  if (!form || !form.is_active) return null;
  const tsPublic = await getTurnstilePublicConfig(ctx).catch(() => ({ enabled: false, site_key: '' }));
  const tsToken = await generateSignedTimestampToken(ctx, form.slug);
  return {
    id: Number(form.id),
    slug: form.slug,
    title: form.title,
    fields: form.fields.map((f) => {
      const cond = normalizeFieldCondition(f.condition, f.name);
      return {
        name: f.name,
        label: f.label,
        type: f.type,
        required: Boolean(f.required),
        width: f.width === 50 ? 50 : 100,
        placeholder: f.placeholder || '',
        default_value: f.default_value || '',
        ...(f.type === 'select' || f.type === 'radio' ? { options: Array.isArray(f.options) ? f.options : [] } : {}),
        condition: cond,
      };
    }),
    submit_label: form.submit_label,
    confirmation_type: form.confirmation_type,
    ts_token: tsToken,
    ...(tsPublic.enabled && tsPublic.site_key ? { turnstile_site_key: tsPublic.site_key } : {}),
  };
}

// ============================================================================
// Native SSR HTML Renderer (Zero Inline Scripts / Strict CSP Safe)
// ============================================================================

export function renderPublicFormHtml(formSpec, opts = {}) {
  if (!formSpec || typeof formSpec !== 'object' || !formSpec.slug) return '';
  const options = opts && typeof opts === 'object' ? opts : {};
  const slug = String(formSpec.slug).trim().toLowerCase();
  if (!slug || !FORM_SLUG_RE.test(slug)) return '';

  const fields = Array.isArray(formSpec.fields) ? formSpec.fields : [];
  const safeSlug = escapeHtml(slug);
  const actionBase = typeof options.actionBase === 'string' ? options.actionBase.replace(/\/+$/, '') : '';
  const actionUrl = escapeHtml(`${actionBase}/api/forms/${encodeURIComponent(slug)}/submit`);
  const submitLabel = escapeHtml(formSpec.submit_label || 'Submit');
  const idPrefix = String(options.idPrefix || `vp-df-${slug}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'vp-df';
  const tsVal =
    options.timestamp !== undefined && options.timestamp !== null
      ? escapeHtml(String(options.timestamp))
      : formSpec.ts_token
      ? escapeHtml(String(formSpec.ts_token))
      : String(Date.now());
  const turnstileSiteKey = stripHeaderControls(options.turnstileSiteKey ?? formSpec.turnstile_site_key ?? '', 200);

  const hiddenInputs = [];
  const visibleBlocks = [];

  for (const field of fields) {
    if (!field || typeof field !== 'object' || !field.name || isForbiddenKey(field.name)) continue;
    const rawType = String(field.type || 'text').toLowerCase();
    const type = VALID_FIELD_TYPE_SET.has(rawType) ? rawType : 'text';
    const fname = escapeHtml(field.name);
    const flabel = escapeHtml(field.label || field.name);
    const fph = escapeHtml(field.placeholder || '');
    const fdef = escapeHtml(field.default_value || '');
    const fid = escapeHtml(`${idPrefix}-${field.name}`);
    const reqAttr = field.required ? ' required' : '';
    const reqMark = field.required ? ' <span class="vp-df-req" aria-hidden="true">*</span>' : '';

    if (type === 'hidden') {
      hiddenInputs.push(`<input type="hidden" name="${fname}" value="${fdef}">`);
      continue;
    }

    const colClass = Number(field.width) === 50 ? 'vp-df-col-50' : 'vp-df-col-100';
    const cond = normalizeFieldCondition(field.condition, field.name);
    const condAttrs = cond.enabled
      ? ` data-cond-field="${escapeHtml(cond.field)}" data-cond-op="${escapeHtml(cond.operator)}" data-cond-val="${escapeHtml(cond.value)}"`
      : '';

    let controlHtml = '';
    if (type === 'textarea') {
      controlHtml =
        `<label class="vp-df-label" for="${fid}">${flabel}${reqMark}</label>` +
        `<textarea id="${fid}" name="${fname}" class="vp-df-textarea" rows="4" placeholder="${fph}"${reqAttr}>${fdef}</textarea>`;
    } else if (type === 'select') {
      const optsArr = Array.isArray(field.options) ? field.options : [];
      const placeholderOpt = `<option value="">${fph || 'Select an option...'}</option>`;
      const optHtml = optsArr
        .map((opt) => {
          const sOpt = String(opt ?? '');
          const eOpt = escapeHtml(sOpt);
          const sel = sOpt === (field.default_value || '') ? ' selected' : '';
          return `<option value="${eOpt}"${sel}>${eOpt}</option>`;
        })
        .join('');
      controlHtml =
        `<label class="vp-df-label" for="${fid}">${flabel}${reqMark}</label>` +
        `<select id="${fid}" name="${fname}" class="vp-df-select"${reqAttr}>${placeholderOpt}${optHtml}</select>`;
    } else if (type === 'radio') {
      const optsArr = Array.isArray(field.options) ? field.options : [];
      const radiosHtml = optsArr
        .map((opt, idx) => {
          const sOpt = String(opt ?? '');
          const eOpt = escapeHtml(sOpt);
          const rid = escapeHtml(`${idPrefix}-${field.name}-${idx}`);
          const chk = sOpt === (field.default_value || '') ? ' checked' : '';
          return (
            `<label class="vp-df-radio-item" for="${rid}">` +
            `<input type="radio" id="${rid}" name="${fname}" value="${eOpt}" class="vp-df-radio"${chk}${reqAttr}>` +
            `<span>${eOpt}</span>` +
            `</label>`
          );
        })
        .join('');
      controlHtml =
        `<fieldset class="vp-df-fieldset">` +
        `<legend class="vp-df-label">${flabel}${reqMark}</legend>` +
        `<div class="vp-df-radio-group">${radiosHtml}</div>` +
        `</fieldset>`;
    } else if (type === 'checkbox') {
      const chk = isTruthyCheckbox(field.default_value) ? ' checked' : '';
      controlHtml =
        `<label class="vp-df-checkbox-label" for="${fid}">` +
        `<input type="checkbox" id="${fid}" name="${fname}" value="1" class="vp-df-checkbox"${chk}${reqAttr}>` +
        `<span>${flabel}${reqMark}</span>` +
        `</label>`;
    } else {
      const htmlType = type === 'phone' ? 'tel' : type;
      const autoAttr = type === 'email' ? ' autocomplete="email"' : type === 'phone' ? ' autocomplete="tel"' : '';
      const stepAttr = type === 'number' ? ' step="any"' : '';
      controlHtml =
        `<label class="vp-df-label" for="${fid}">${flabel}${reqMark}</label>` +
        `<input type="${htmlType}" id="${fid}" name="${fname}" class="vp-df-input" value="${fdef}" placeholder="${fph}"${autoAttr}${stepAttr}${reqAttr}>`;
    }

    visibleBlocks.push(`<div class="vp-df-field ${colClass}" data-field-name="${fname}"${condAttrs}>${controlHtml}</div>`);
  }

  const titleHtml =
    options.showTitle && formSpec.title
      ? `<h3 class="vp-df-title">${escapeHtml(formSpec.title)}</h3>`
      : '';

  const turnstileHtml = turnstileSiteKey
    ? `<div class="vp-df-turnstile"><div class="cf-turnstile" data-sitekey="${escapeHtml(turnstileSiteKey)}"></div></div>`
    : '';

  return (
    `<form class="vp-dyn-form" data-vyplo-form-ssr="1" data-form-slug="${safeSlug}" action="${actionUrl}" method="POST" novalidate>` +
    titleHtml +
    `<input type="text" name="_gotcha" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0;">` +
    `<input type="hidden" name="_ts" class="vp-df-ts" value="${tsVal}">` +
    hiddenInputs.join('') +
    `<div class="vp-df-grid">${visibleBlocks.join('')}</div>` +
    turnstileHtml +
    `<div class="vp-df-actions"><button type="submit" class="vp-df-submit">${submitLabel}</button></div>` +
    `<div class="vp-df-status" role="status" aria-live="polite"></div>` +
    `</form>`
  );
}

// ============================================================================
// Leads CSV Export per Form (Formula-Injection Hardened)
// ============================================================================

function parseLeadPayloadFields(lead) {
  if (!lead || !lead.payload_json) return Object.create(null);
  try {
    const parsed = typeof lead.payload_json === 'string' ? JSON.parse(lead.payload_json) : lead.payload_json;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return Object.create(null);
    const src = parsed.fields && typeof parsed.fields === 'object' && !Array.isArray(parsed.fields) ? parsed.fields : parsed;
    const out = Object.create(null);
    for (const k of Object.keys(src)) {
      if (!isForbiddenKey(k)) out[k] = src[k];
    }
    return out;
  } catch {
    return Object.create(null);
  }
}

function formatLeadFieldCell(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  return String(val);
}

export function buildFormLeadsCsv(leads, form = null) {
  const rows = Array.isArray(leads) ? leads : [];
  const formFields = form && Array.isArray(form.fields) && form.fields.length > 0 ? form.fields : null;

  if (formFields) {
    const headers = ['ID', 'Created At', 'Status', ...formFields.map((f) => f.label || f.name), 'Page URL'];
    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const lead of rows) {
      if (!lead || typeof lead !== 'object') continue;
      const payloadFields = parseLeadPayloadFields(lead);
      const dynamicCells = formFields.map((f) => {
        if (Object.prototype.hasOwnProperty.call(payloadFields, f.name)) {
          return formatLeadFieldCell(payloadFields[f.name]);
        }
        if (f.name === 'name' || f.name === 'full_name' || f.name === 'fullname') {
          return formatLeadFieldCell(lead.name);
        }
        if (f.name === 'email' || f.type === 'email') {
          return formatLeadFieldCell(lead.email);
        }
        if (f.name === 'message' || f.type === 'textarea') {
          return formatLeadFieldCell(lead.message);
        }
        return '';
      });

      const line = [
        lead.id ?? '',
        lead.created_at ?? '',
        lead.status ?? 'new',
        ...dynamicCells,
        lead.page_url ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
      lines.push(line);
    }

    return lines.join('\r\n');
  }

  const baseKeys = new Set(['name', 'email', 'subject', 'message']);
  const customKeys = [];
  const seenCustom = new Set();
  const parsedPayloads = [];
  for (const lead of rows) {
    if (!lead || typeof lead !== 'object') continue;
    const pf = parseLeadPayloadFields(lead);
    parsedPayloads.push({ lead, pf });
    for (const k of Object.keys(pf)) {
      if (baseKeys.has(k) || seenCustom.has(k) || isForbiddenKey(k)) continue;
      seenCustom.add(k);
      customKeys.push(k);
      if (customKeys.length >= 50) break;
    }
  }

  const headers = ['ID', 'Form', 'Name', 'Email', 'Subject', 'Message', ...customKeys, 'Page URL', 'Lang', 'Status', 'Created At'];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const { lead, pf } of parsedPayloads) {
    lines.push(
      [
        lead.id ?? '',
        lead.form_name ?? '',
        lead.name ?? '',
        lead.email ?? '',
        lead.subject ?? '',
        lead.message ?? '',
        ...customKeys.map((k) => (Object.prototype.hasOwnProperty.call(pf, k) ? formatLeadFieldCell(pf[k]) : '')),
        lead.page_url ?? '',
        lead.lang ?? '',
        lead.status ?? 'new',
        lead.created_at ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

// ============================================================================
// Submission Processing & Email Dispatch
// ============================================================================

function isHoneypotTriggeredValue(val) {
  if (val === undefined || val === null || val === false || val === '') return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val !== 0 : true;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val).length > 0;
  return Boolean(val);
}

function isHoneypotTripped(payload, formFields) {
  const hasOwn = (k) => Object.prototype.hasOwnProperty.call(payload, k);
  const nonEmpty = (k) => hasOwn(k) && isHoneypotTriggeredValue(payload[k]);
  if (nonEmpty('_gotcha') || nonEmpty('_hp')) return true;
  const hasWebsiteField = formFields.some((f) => f.name === 'website');
  if (!hasWebsiteField && nonEmpty('website')) return true;
  return false;
}

async function isTimeTrapTripped(ctx, payload, formSlug) {
  if (!payload || typeof payload !== 'object') return false;
  if (Object.prototype.hasOwnProperty.call(payload, '_elapsed_ms') && payload._elapsed_ms !== undefined && payload._elapsed_ms !== null && payload._elapsed_ms !== '') {
    const el = Number(payload._elapsed_ms);
    if (!Number.isFinite(el) || el < TIME_TRAP_MIN_MS) return true;
  }
  if (!Object.prototype.hasOwnProperty.call(payload, '_ts')) return false;
  const raw = payload._ts;
  if (raw === undefined || raw === null || raw === '') return false;
  if (typeof raw !== 'string' && typeof raw !== 'number') return true;
  const rawStr = String(raw).trim();
  if (!rawStr) return false;

  const signedMatch = rawStr.match(/^(\d{10,16})\.([0-9a-f]{16})$/i);
  const now = Date.now();
  if (signedMatch) {
    const [, tsStr, sigStr] = signedMatch;
    const secret = ctx?.secrets?.sessionSecret;
    if (!secret || String(secret).trim().length < 16) return true;
    const expectedSig = (await sha256Hex(`vy-form-ts:${secret}:${String(formSlug || '')}:${tsStr}`)).slice(0, 16);
    if (!timingSafeEqualStr(sigStr.toLowerCase(), expectedSig)) return true;
    const tsNum = Number(tsStr);
    if (!Number.isFinite(tsNum) || now - tsNum < TIME_TRAP_MIN_MS || now - tsNum > 7 * 24 * 60 * 60 * 1000) {
      return true;
    }
    return false;
  }

  if (/^\d{10,16}$/.test(rawStr)) {
    const ts = Number(rawStr);
    if (!Number.isFinite(ts)) return true;
    const elapsed = now - ts;
    // Note: if elapsed < 0 (client clock slightly ahead of UTC), do not silent-drop legitimate submissions
    return elapsed >= 0 && elapsed < TIME_TRAP_MIN_MS;
  }

  return true;
}

function pickSummaryFields(form, submittedFields) {
  const getStr = (k) =>
    Object.prototype.hasOwnProperty.call(submittedFields, k) && submittedFields[k] != null
      ? String(submittedFields[k])
      : '';

  const first = getStr('first_name') || getStr('firstname') || getStr('vorname') || getStr('prenom');
  const last = getStr('last_name') || getStr('lastname') || getStr('nachname');
  const nom = getStr('nom');
  let name =
    getStr('name') ||
    getStr('full_name') ||
    getStr('fullname') ||
    getStr('nombre') ||
    (first && nom ? `${first} ${nom}` : nom) ||
    getStr('nome') ||
    getStr('الاسم') ||
    getStr('氏名') ||
    getStr('姓名');
  if (!name) {
    name = [first, last].filter(Boolean).join(' ');
  }
  if (!name && Array.isArray(form?.fields)) {
    const NAME_LABEL_RE = /^(?:full\s*name|name|nombre|nom|pr[eé]nom|vorname|nachname|nome|الاسم|氏名|姓名)$/i;
    const nameField = form.fields.find((f) => f?.type === 'text' && NAME_LABEL_RE.test(String(f.label || '').trim()));
    if (nameField) name = getStr(nameField.name);
  }
  name = cleanSingleLine(name, 120);

  let email = getStr('email');
  if (!email) {
    const emailField = form.fields.find((f) => f.type === 'email');
    if (emailField) email = getStr(emailField.name);
  }
  email = stripHeaderControls(email, 160).toLowerCase();

  const subject = cleanSingleLine(getStr('subject') || getStr('topic') || form.title || form.slug, 200);

  let message = getStr('message');
  if (!message) {
    const textareaField = form.fields.find((f) => f.type === 'textarea');
    if (textareaField) message = getStr(textareaField.name);
  }

  const allLines = form.fields
    .map((f) => {
      if (!Object.prototype.hasOwnProperty.call(submittedFields, f.name)) return '';
      const raw = submittedFields[f.name];
      const display = typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : String(raw ?? '');
      if (!display) return '';
      return `${f.label}: ${display}`;
    })
    .filter(Boolean)
    .join('\n');

  const finalMessage = cleanMultiline(message || allLines || '(empty submission)', MAX_FIELD_VALUE_LEN);
  const fallbackMessage = cleanMultiline(
    message && allLines && allLines !== `${form.fields.find((f) => f.name === 'message')?.label || 'Message'}: ${message}`
      ? `${message}\n\n---\n${allLines}`
      : finalMessage,
    MAX_FIELD_VALUE_LEN
  );

  return { name, email, subject, message: finalMessage, fallbackMessage };
}

/**
 * Validates and persists a dynamic form submission into the `leads` table.
 * Supports both calling conventions:
 *   - submitDynamicForm(ctx, { slug, payload, ip, userAgent, origin, dispatchEmails, skipTurnstile })
 *   - submitDynamicForm(ctx, slug, body, meta)
 */
export async function submitDynamicForm(ctx, arg2 = {}, arg3 = undefined, arg4 = {}) {
  let slug;
  let payload;
  let ip = '';
  let userAgent = '';
  let origin = '';
  let dispatchEmails = false;
  let skipTurnstile = false;

  if (typeof arg2 === 'string') {
    slug = arg2;
    payload = arg3;
    const meta = arg4 && typeof arg4 === 'object' ? arg4 : {};
    ip = meta.ip || '';
    userAgent = meta.userAgent || '';
    origin = meta.origin || '';
    dispatchEmails = Boolean(meta.dispatchEmails);
    skipTurnstile = Boolean(meta.skipTurnstile);
  } else {
    const opts = arg2 && typeof arg2 === 'object' ? arg2 : {};
    slug = opts.slug;
    payload = opts.payload !== undefined ? opts.payload : opts.body;
    ip = opts.ip || '';
    userAgent = opts.userAgent || '';
    origin = opts.origin || '';
    dispatchEmails = Boolean(opts.dispatchEmails);
    skipTurnstile = Boolean(opts.skipTurnstile);
  }

  const form = await getFormBySlug(ctx, slug);
  if (!form || !form.is_active) {
    return { ok: false, status: 404, error: 'Form not found' };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, status: 400, error: 'Invalid submission payload' };
  }

  const safeRedirect = form.confirmation_type === 'redirect' ? sanitizeRedirectUrl(form.confirmation_redirect) : '';

  const renderSilentDropConfirmation = () => {
    const pageUrl = cleanSingleLine(
      (Object.prototype.hasOwnProperty.call(payload, 'page_url') ? payload.page_url : '') || origin || '',
      300
    );
    const nowIso = new Date().toISOString();
    const smartMeta = {
      site_name: 'Vyplo',
      form_title: form.title,
      form_slug: form.slug,
      page_url: pageUrl,
      date: nowIso.slice(0, 10),
      time: `${nowIso.slice(11, 19)} UTC`,
    };
    const safeFields = Object.create(null);
    for (const field of form.fields) {
      if (!field?.name || isForbiddenKey(field.name)) continue;
      if (Object.prototype.hasOwnProperty.call(payload, field.name)) {
        const v = payload[field.name];
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          safeFields[field.name] = v;
        }
      }
    }
    return renderFormEmailTemplate(form.confirmation_message, safeFields, {
      html: false,
      meta: smartMeta,
    });
  };

  if (isHoneypotTripped(payload, form.fields)) {
    const renderedMsg = renderSilentDropConfirmation();
    return {
      ok: true,
      id: 0,
      honeypot: true,
      confirmation_type: form.confirmation_type,
      confirmation_message: renderedMsg,
      confirmation_redirect: safeRedirect,
      submittedFields: {},
    };
  }

  if (await isTimeTrapTripped(ctx, payload, form.slug)) {
    const renderedMsg = renderSilentDropConfirmation();
    return {
      ok: true,
      id: 0,
      timetrap: true,
      confirmation_type: form.confirmation_type,
      confirmation_message: renderedMsg,
      confirmation_redirect: safeRedirect,
      submittedFields: {},
    };
  }

  if (!skipTurnstile) {
    const tsToken =
      (Object.prototype.hasOwnProperty.call(payload, 'cf-turnstile-response') ? payload['cf-turnstile-response'] : '') ||
      (Object.prototype.hasOwnProperty.call(payload, 'turnstile_token') ? payload.turnstile_token : '') ||
      '';
    const tsCheck = await verifyTurnstileToken(ctx, tsToken, ip);
    if (!tsCheck.ok) {
      return { ok: false, status: 400, error: 'Anti-spam verification failed. Please retry.' };
    }
  }

  // Pre-build raw field snapshot for order-independent conditional logic evaluation
  const evalSnapshot = Object.create(null);
  for (const field of form.fields) {
    if (isForbiddenKey(field.name) || !FIELD_NAME_RE.test(field.name)) continue;
    const hasVal = Object.prototype.hasOwnProperty.call(payload, field.name);
    const rv = hasVal ? payload[field.name] : undefined;
    if (field.type === 'checkbox') {
      evalSnapshot[field.name] = isTruthyCheckbox(rv);
    } else if (field.type === 'hidden') {
      evalSnapshot[field.name] = rv === undefined || rv === null ? field.default_value || '' : String(rv).trim();
    } else if (typeof rv === 'string' || typeof rv === 'number') {
      evalSnapshot[field.name] = String(rv).trim();
    } else {
      evalSnapshot[field.name] = '';
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const field of form.fields) {
      if (isForbiddenKey(field.name) || !FIELD_NAME_RE.test(field.name)) continue;
      if (!evaluateFieldCondition(field.condition, evalSnapshot)) {
        const blank = field.type === 'checkbox' ? false : '';
        if (evalSnapshot[field.name] !== blank) {
          evalSnapshot[field.name] = blank;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  const submittedMap = Object.create(null);
  const errorsMap = Object.create(null);
  let errorCount = 0;
  let firstError = '';
  let totalChars = 0;

  const setErr = (fieldName, msg) => {
    if (!Object.prototype.hasOwnProperty.call(errorsMap, fieldName)) {
      errorsMap[fieldName] = msg;
      errorCount++;
      if (!firstError) firstError = msg;
    }
  };

  for (const field of form.fields) {
    const key = field.name;
    if (isForbiddenKey(key) || !FIELD_NAME_RE.test(key)) continue;

    const isVisible = evaluateFieldCondition(field.condition, evalSnapshot);
    const effectiveRequired = Boolean(field.required) && isVisible;

    const hasVal = Object.prototype.hasOwnProperty.call(payload, key);
    const rawVal = hasVal ? payload[key] : undefined;

    if (field.type === 'checkbox') {
      const checked = isTruthyCheckbox(rawVal);
      if (effectiveRequired && !checked) {
        setErr(key, `${field.label} is required`);
      }
      submittedMap[key] = checked;
      continue;
    }

    if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string' && typeof rawVal !== 'number') {
      setErr(key, `${field.label} must be a valid text value`);
      continue;
    }

    const rawStr =
      field.type === 'hidden' && (rawVal === undefined || rawVal === null)
        ? String(field.default_value || '')
        : rawVal === undefined || rawVal === null
        ? ''
        : String(rawVal);

    if (rawStr.length > MAX_FIELD_VALUE_LEN) {
      setErr(key, `${field.label} exceeds maximum length of ${MAX_FIELD_VALUE_LEN} characters`);
      continue;
    }

    if (field.type === 'number') {
      const trimmed = rawStr.trim();
      if (!trimmed) {
        if (effectiveRequired) setErr(key, `${field.label} is required`);
        submittedMap[key] = '';
        continue;
      }
      if (trimmed.length > 64 || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed) || !Number.isFinite(Number(trimmed))) {
        setErr(key, `${field.label} must be a valid number`);
        continue;
      }
      submittedMap[key] = Number(trimmed);
      totalChars += trimmed.length;
      continue;
    }

    if (field.type === 'email') {
      const cleaned = stripHeaderControls(rawStr, 254).toLowerCase();
      if (!cleaned) {
        if (effectiveRequired) setErr(key, `${field.label} is required`);
        submittedMap[key] = '';
        continue;
      }
      if (!isValidEmail(cleaned)) {
        setErr(key, `${field.label} must be a valid email address`);
        continue;
      }
      submittedMap[key] = cleaned;
      totalChars += cleaned.length;
      continue;
    }

    if (field.type === 'phone') {
      const cleaned = cleanSingleLine(rawStr, 40);
      if (!cleaned) {
        if (effectiveRequired) setErr(key, `${field.label} is required`);
        submittedMap[key] = '';
        continue;
      }
      if (!isValidPhone(cleaned)) {
        setErr(key, `${field.label} must be a valid phone number`);
        continue;
      }
      submittedMap[key] = cleaned;
      totalChars += cleaned.length;
      continue;
    }

    if (field.type === 'url') {
      const cleaned = stripHeaderControls(rawStr, 500);
      if (!cleaned) {
        if (effectiveRequired) setErr(key, `${field.label} is required`);
        submittedMap[key] = '';
        continue;
      }
      if (!isValidHttpUrl(cleaned)) {
        setErr(key, `${field.label} must be a valid http:// or https:// URL`);
        continue;
      }
      submittedMap[key] = cleaned;
      totalChars += cleaned.length;
      continue;
    }

    if (field.type === 'date') {
      const cleaned = cleanSingleLine(rawStr, 32);
      if (!cleaned) {
        if (effectiveRequired) setErr(key, `${field.label} is required`);
        submittedMap[key] = '';
        continue;
      }
      if (!isValidIsoDate(cleaned)) {
        setErr(key, `${field.label} must be a valid date (YYYY-MM-DD)`);
        continue;
      }
      submittedMap[key] = cleaned;
      totalChars += cleaned.length;
      continue;
    }

    if (field.type === 'select' || field.type === 'radio') {
      const cleaned = cleanSingleLine(rawStr, 120);
      if (!cleaned) {
        if (effectiveRequired) setErr(key, `${field.label} is required`);
        submittedMap[key] = '';
        continue;
      }
      if (!Array.isArray(field.options) || !field.options.includes(cleaned)) {
        setErr(key, `${field.label} contains an invalid selection`);
        continue;
      }
      submittedMap[key] = cleaned;
      totalChars += cleaned.length;
      continue;
    }

    if (field.type === 'hidden') {
      const cleaned = cleanSingleLine(rawStr, 500);
      if (effectiveRequired && !cleaned) {
        setErr(key, `${field.label} is required`);
        continue;
      }
      submittedMap[key] = cleaned;
      totalChars += cleaned.length;
      continue;
    }

    if (field.type === 'textarea') {
      const cleaned = cleanMultiline(rawStr, MAX_FIELD_VALUE_LEN);
      if (effectiveRequired && !cleaned) {
        setErr(key, `${field.label} is required`);
        continue;
      }
      submittedMap[key] = cleaned;
      totalChars += cleaned.length;
      continue;
    }

    // Default: text (strip CR/LF and control chars to keep non-body fields header-safe)
    const cleaned = cleanSingleLine(rawStr, MAX_FIELD_VALUE_LEN);
    if (effectiveRequired && !cleaned) {
      setErr(key, `${field.label} is required`);
      continue;
    }
    submittedMap[key] = cleaned;
    totalChars += cleaned.length;
  }

  if (totalChars > MAX_TOTAL_SUBMISSION_CHARS) {
    return { ok: false, status: 413, error: 'Submission payload exceeds maximum allowed size' };
  }

  if (errorCount > 0) {
    return {
      ok: false,
      status: 400,
      error: firstError || 'Validation failed',
      errors: Object.assign({}, errorsMap),
    };
  }

  const submittedFields = Object.assign({}, submittedMap);
  const summary = pickSummaryFields(form, submittedFields);
  const pageUrl = cleanSingleLine(
    (Object.prototype.hasOwnProperty.call(payload, 'page_url') ? payload.page_url : '') || origin || '',
    300
  );
  const rawLang = Object.prototype.hasOwnProperty.call(payload, 'lang') ? String(payload.lang || '').trim().toLowerCase() : '';
  const leadLang = /^[a-z]{2}(?:-[a-z]{2})?$/.test(rawLang) ? rawLang.slice(0, 5) : 'en';
  const ipHash = ip ? (await hashClientIp(ctx, ip)).slice(0, 16) : '';
  const payloadJson = JSON.stringify({
    fields: submittedFields,
    ...(userAgent ? { user_agent: cleanSingleLine(userAgent, 200) } : {}),
    ...(origin ? { origin: cleanSingleLine(origin, 200) } : {}),
  });

  let ins;
  try {
    ins = await ctx.db.run(
      `INSERT INTO leads (form_name, name, email, subject, message, payload_json, page_url, lang, status, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`,
      [form.slug, summary.name, summary.email, summary.subject, summary.message, payloadJson, pageUrl, leadLang, ipHash]
    );
  } catch (err) {
    const errMsg = String(err?.message || '');
    if (!/no column named payload_json|has no column/i.test(errMsg)) {
      throw err;
    }
    ins = await ctx.db.run(
      `INSERT INTO leads (form_name, name, email, subject, message, page_url, lang, status, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?)`,
      [form.slug, summary.name, summary.email, summary.subject, summary.fallbackMessage, pageUrl, leadLang, ipHash]
    );
  }

  const leadId = ins?.lastRowId ?? 0;

  let siteName = 'Vyplo';
  try {
    const siteCfg = await getSetting(ctx, 'site_config');
    if (siteCfg?.site_name) siteName = cleanSingleLine(siteCfg.site_name, 120) || 'Vyplo';
  } catch {}

  const nowIso = new Date().toISOString();
  const smartMeta = {
    site_name: siteName,
    form_title: form.title,
    form_slug: form.slug,
    page_url: pageUrl,
    date: nowIso.slice(0, 10),
    time: `${nowIso.slice(11, 19)} UTC`,
  };

  const renderedConfirmation = renderFormEmailTemplate(form.confirmation_message, submittedFields, {
    html: false,
    meta: smartMeta,
  });

  // Fire lead.created webhooks non-fatally if settings/webhooks are present
  try {
    await dispatchWebhooks(ctx, 'lead.created', {
      id: leadId,
      form_name: form.slug,
      email: summary.email,
      lang: leadLang,
      fields: submittedFields,
    });
  } catch {}

  if (dispatchEmails && !isDemoMode(ctx) && form.email_rules.length > 0) {
    dispatchFormEmails(ctx, form, submittedFields, smartMeta);
  }

  return {
    ok: true,
    id: leadId,
    confirmation_type: form.confirmation_type,
    confirmation_message: renderedConfirmation,
    confirmation_redirect: safeRedirect,
    submittedFields,
  };
}

/**
 * Dispatches configured auto-email rules for a form submission using the optional
 * transactional email connector (./email.js).
 * Runs non-blocking via ctx.executionCtx.waitUntil() on Cloudflare Workers,
 * resolves Smart Tags, validates every resolved recipient address against STRICT_EMAIL_RE,
 * and caps total deliveries.
 */
export function dispatchFormEmails(ctx, form, submittedFields = {}, extraMeta = {}) {
  if (isDemoMode(ctx)) {
    return Promise.resolve({ ok: true, skipped: true, demo_mode: true, sent: 0, results: [] });
  }
  const rules = Array.isArray(form)
    ? normalizeEmailRules(form)
    : normalizeEmailRules(form?.email_rules ?? form?.email_rules_json ?? []);

  if (!rules.length) {
    return Promise.resolve({ ok: true, skipped: true, sent: 0, results: [] });
  }

  const formTitle = cleanSingleLine(form?.title || form?.slug || 'Form', 120);
  const formSlug = cleanSingleLine(form?.slug || '', 64);

  const run = async () => {
    const cfg = await getEmailConfig(ctx);
    if (!isEmailEnabled(cfg)) {
      return { ok: false, skipped: true, sent: 0, results: [] };
    }

    let siteName = cleanSingleLine(extraMeta?.site_name || '', 120);
    if (!siteName) {
      try {
        const siteCfg = await getSetting(ctx, 'site_config');
        siteName = cleanSingleLine(siteCfg?.site_name || '', 120);
      } catch {}
    }

    let adminEmail = stripHeaderControls(extraMeta?.admin_email || '', 254).toLowerCase();
    if (!adminEmail) {
      try {
        const adminRow = await ctx.db.first("SELECT email FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1");
        if (adminRow?.email && isValidEmail(adminRow.email)) {
          adminEmail = stripHeaderControls(adminRow.email, 254).toLowerCase();
        }
      } catch {}
    }
    if (!adminEmail && cfg.from_email && isValidEmail(cfg.from_email)) {
      adminEmail = stripHeaderControls(cfg.from_email, 254).toLowerCase();
    }

    const nowIso = new Date().toISOString();
    const meta = {
      admin_email: adminEmail,
      site_name: siteName || 'Vyplo',
      form_title: formTitle,
      form_slug: formSlug,
      page_url: cleanSingleLine(extraMeta?.page_url || '', 300),
      date: cleanSingleLine(extraMeta?.date || nowIso.slice(0, 10), 32),
      time: cleanSingleLine(extraMeta?.time || `${nowIso.slice(11, 19)} UTC`, 32),
    };

    const jobs = [];
    for (const rule of rules) {
      if (jobs.length >= MAX_EMAILS_PER_SUBMISSION) break;

      const resolvedToStr = renderFormEmailTemplate(rule.to, submittedFields, {
        html: false,
        stripCrlf: true,
        meta,
      });
      const recipients = [];
      const seenRecipients = new Set();

      for (const part of resolvedToStr.split(/[,;]+/)) {
        if (recipients.length >= MAX_RECIPIENTS_PER_RULE) break;
        const addr = stripHeaderControls(part, 254).toLowerCase();
        if (!addr || seenRecipients.has(addr) || !isValidEmail(addr)) continue;
        seenRecipients.add(addr);
        recipients.push(addr);
      }

      if (!recipients.length) continue;

      const rawReplyTo = rule.reply_to
        ? renderFormEmailTemplate(rule.reply_to, submittedFields, { html: false, stripCrlf: true, meta }).toLowerCase()
        : '';
      const reply_to = isValidEmail(rawReplyTo) ? rawReplyTo : '';

      const subject =
        cleanSingleLine(
          renderFormEmailTemplate(rule.subject || `New submission: ${formTitle}`, submittedFields, {
            html: false,
            stripCrlf: true,
            meta,
          }),
          160
        ) || `New submission: ${formTitle}`;

      const rawMessage = rule.message || '{{*}}';
      const text = renderFormEmailTemplate(rawMessage, submittedFields, { html: false, meta });
      const htmlMessage = rule.message || '{{*table}}';
      const html = renderFormEmailTemplate(htmlMessage, submittedFields, { html: true, meta });

      for (const to of recipients) {
        if (jobs.length >= MAX_EMAILS_PER_SUBMISSION) break;
        jobs.push({ to, ...(reply_to ? { reply_to } : {}), subject, text, html });
      }
    }

    if (!jobs.length) {
      return { ok: true, skipped: true, sent: 0, results: [] };
    }

    const settled = await Promise.allSettled(jobs.map((job) => sendTransactionalEmail(ctx, job)));
    const results = settled.map((s, idx) =>
      s.status === 'fulfilled'
        ? { to: jobs[idx].to, ...s.value }
        : { to: jobs[idx].to, ok: false, error: s.reason?.message || 'Email delivery failed' }
    );
    const sent = results.filter((r) => r.ok).length;
    return { ok: sent > 0, sent, total: jobs.length, results };
  };

  const promise = run().catch((err) => ({
    ok: false,
    sent: 0,
    error: err?.message || 'Email dispatch failed',
    results: [],
  }));

  if (ctx?.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
    ctx.executionCtx.waitUntil(promise);
  }

  return promise;
}
