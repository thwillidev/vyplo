/**
 * Custom Content Types (Dynamic Collections) Engine — Zero Dependencies
 * Strict schema validation, typed field sanitization, and slug disambiguation.
 */

import { sanitizeHtml } from './security.js';
import { slugify } from './translator.js';

export const COLLECTION_FIELD_TYPES = [
  'text',
  'textarea',
  'richtext',
  'number',
  'url',
  'email',
  'date',
  'boolean',
  'select',
  'relation',
  'repeater',
  'tags',
  'json',
];

const FIELD_TYPE_SET = new Set(COLLECTION_FIELD_TYPES);

export const RESERVED_COLLECTION_SLUGS = new Set([
  'post',
  'posts',
  'page',
  'pages',
  'media',
  'admin',
  'api',
  'mcp',
  'search',
  'category',
  'categories',
  'tag',
  'tags',
  'c',
  'collections',
  'comments',
  'sitemap',
  'robots',
  'health',
  'embed',
  'llms',
  'feed',
  'rss',
]);

const FORBIDDEN_FIELD_KEYS = new Set([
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

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_JSON_DEPTH = 16;
const MAX_EXPAND_TARGETS = 200;

function safePrimitiveStr(val, fallback = '') {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return fallback;
}

function sanitizeJsonValueDeep(val, depth = 0, { rejectOnMaxDepth = false } = {}) {
  if (depth > MAX_JSON_DEPTH) {
    if (rejectOnMaxDepth) {
      throw new Error(`JSON nesting exceeds maximum depth (${MAX_JSON_DEPTH})`);
    }
    return undefined;
  }
  if (val === null || typeof val === 'boolean') return val;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) {
    const out = [];
    const cap = Math.min(val.length, 500);
    for (let i = 0; i < cap; i++) {
      const cleaned = sanitizeJsonValueDeep(val[i], depth + 1, { rejectOnMaxDepth });
      out.push(cleaned === undefined ? null : cleaned);
    }
    return out;
  }
  if (typeof val === 'object') {
    const out = {};
    let count = 0;
    for (const key of Object.keys(val)) {
      if (FORBIDDEN_JSON_KEYS.has(key) || FORBIDDEN_JSON_KEYS.has(key.toLowerCase())) continue;
      if (count >= 250) break;
      const cleaned = sanitizeJsonValueDeep(val[key], depth + 1, { rejectOnMaxDepth });
      if (cleaned !== undefined) {
        Object.defineProperty(out, key, {
          value: cleaned,
          enumerable: true,
          writable: true,
          configurable: true,
        });
        count += 1;
      }
    }
    return out;
  }
  return undefined;
}

export const COLLECTION_PRESETS = {
  portfolio: {
    name: 'Portfolio',
    singular_name: 'Project',
    slug: 'portfolio',
    description: 'Showcase projects, case studies, and live demos.',
    public_archive: 1,
    fields: [
      { key: 'client', label: 'Client Name', type: 'text', required: true, options: [] },
      { key: 'project_url', label: 'Live URL', type: 'url', required: false, options: [] },
      { key: 'launch_date', label: 'Launch Date', type: 'date', required: false, options: [] },
      { key: 'featured', label: 'Featured Project', type: 'boolean', required: false, options: [] },
      { key: 'summary', label: 'Case Study', type: 'richtext', required: false, options: [] },
    ],
  },
  faq: {
    name: 'FAQ',
    singular_name: 'Question',
    slug: 'faq',
    description: 'Structured frequently asked questions grouped by topic.',
    public_archive: 1,
    fields: [
      { key: 'topic', label: 'Topic', type: 'select', required: true, options: ['General', 'Billing', 'Technical', 'Security'] },
      { key: 'sort_order', label: 'Sort Order', type: 'number', required: false, options: [] },
      { key: 'answer', label: 'Answer', type: 'richtext', required: true, options: [] },
    ],
  },
  directory: {
    name: 'Directory',
    singular_name: 'Listing',
    slug: 'directory',
    description: 'Curated directory of tools, partners, or resources.',
    public_archive: 1,
    fields: [
      { key: 'website', label: 'Website', type: 'url', required: true, options: [] },
      { key: 'contact_email', label: 'Contact Email', type: 'email', required: false, options: [] },
      { key: 'tier', label: 'Tier', type: 'select', required: false, options: ['Free', 'Pro', 'Enterprise'] },
      { key: 'notes', label: 'Description', type: 'textarea', required: false, options: [] },
    ],
  },
};

function isValidIsoDate(val) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validateCollectionUrl(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number' && raw !== undefined && raw !== null) {
    return { ok: false, error: 'Invalid URL' };
  }
  const s = safePrimitiveStr(raw).trim();
  if (!s) return { ok: true, value: '' };
  if (/[\u0000-\u001f\u007f]/.test(s) || s.length > 500) {
    return { ok: false, error: 'Invalid URL' };
  }
  if (s.startsWith('/')) {
    if (s.startsWith('//') || s.includes('\\') || s.includes('..')) {
      return { ok: false, error: 'Invalid relative URL' };
    }
    return { ok: true, value: s };
  }
  try {
    const u = new URL(s);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) {
      return { ok: false, error: 'URL must use http(s):// without embedded credentials' };
    }
    return { ok: true, value: u.toString() };
  } catch {
    return { ok: false, error: 'Invalid http(s):// or relative URL' };
  }
}

export function validateContentTypeSchema(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Collection schema must be an object' };
  }
  const name = safePrimitiveStr(input.name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
  if (!name) return { ok: false, error: 'Collection name is required' };

  const singularName =
    safePrimitiveStr(input.singular_name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) || name;
  const description = safePrimitiveStr(input.description).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);

  const rawSlug = safePrimitiveStr(input.slug).trim().toLowerCase() || slugify(name, 'en');
  const slug = rawSlug.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 49);
  if (!/^[a-z][a-z0-9-]{1,48}$/.test(slug)) {
    return { ok: false, error: 'Slug must be 2–49 lowercase letters, numbers, or hyphens starting with a letter' };
  }
  if (RESERVED_COLLECTION_SLUGS.has(slug)) {
    return { ok: false, error: `Slug "${slug}" is reserved by Vyplo core` };
  }

  const publicArchive = input.public_archive === false || input.public_archive === 0 || input.public_archive === '0' ? 0 : 1;

  let rawFields = input.fields;
  if (typeof rawFields === 'string') {
    try {
      rawFields = JSON.parse(rawFields);
    } catch {
      return { ok: false, error: 'Invalid fields JSON' };
    }
  }
  if (rawFields === undefined || rawFields === null) rawFields = [];
  if (!Array.isArray(rawFields)) return { ok: false, error: 'Fields must be an array' };
  if (rawFields.length > 30) return { ok: false, error: 'Maximum 30 custom fields per content type' };

  const fields = [];
  const seenKeys = new Set();

  for (let i = 0; i < rawFields.length; i++) {
    const f = rawFields[i];
    if (!f || typeof f !== 'object' || Array.isArray(f)) {
      return { ok: false, error: `Field #${i + 1} must be an object` };
    }
    const label = safePrimitiveStr(f.label).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    if (!label) return { ok: false, error: `Field #${i + 1} label is required` };

    const rawKey = safePrimitiveStr(f.key).trim().toLowerCase() || label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(rawKey) || FORBIDDEN_FIELD_KEYS.has(rawKey)) {
      return { ok: false, error: `Invalid field key "${rawKey}" (use lowercase letters, numbers, underscores starting with a letter)` };
    }
    if (seenKeys.has(rawKey)) {
      return { ok: false, error: `Duplicate field key "${rawKey}"` };
    }
    seenKeys.add(rawKey);

    const type = safePrimitiveStr(f.type, 'text').trim().toLowerCase() || 'text';
    if (!FIELD_TYPE_SET.has(type)) {
      return { ok: false, error: `Unsupported field type "${type}"` };
    }

    const required = Boolean(f.required);
    let options = [];
    if (type === 'select') {
      const rawOpts = Array.isArray(f.options)
        ? f.options.slice(0, 100)
        : safePrimitiveStr(f.options).split(',').slice(0, 100);
      options = [
        ...new Set(
          rawOpts
            .map((o) => safePrimitiveStr(o).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80))
            .filter(Boolean)
        ),
      ].slice(0, 40);
      if (!options.length) {
        return { ok: false, error: `Select field "${label}" must define at least one option` };
      }
    }

    const fieldDef = { key: rawKey, label, type, required, options };
    if (type === 'relation') {
      const target = safePrimitiveStr(f.relation_target ?? f.target, 'posts').trim().toLowerCase() || 'posts';
      if (!/^(?:posts|pages|users|[a-z][a-z0-9-]{1,48})$/.test(target)) {
        return { ok: false, error: `Invalid relation target "${target}" on field "${label}"` };
      }
      fieldDef.relation_target = target;
      fieldDef.multiple = Boolean(f.multiple);
    } else if (type === 'repeater') {
      const rawSub = Array.isArray(f.subfields)
        ? f.subfields.slice(0, 40)
        : safePrimitiveStr(f.subfields, 'label,value').split(',').slice(0, 40);
      const subfields = [
        ...new Set(
          rawSub
            .map((sf) => safePrimitiveStr(sf).trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 32))
            .filter((sf) => sf && !FORBIDDEN_FIELD_KEYS.has(sf))
        ),
      ].slice(0, 10);
      fieldDef.subfields = subfields.length ? subfields : ['label', 'value'];
    }
    fields.push(fieldDef);
  }

  return {
    ok: true,
    schema: {
      slug,
      name,
      singular_name: singularName,
      description,
      fields,
      public_archive: publicArchive,
    },
  };
}

export function parseFieldsJson(raw) {
  try {
    const arr = JSON.parse(raw || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (f) =>
        f &&
        typeof f === 'object' &&
        !Array.isArray(f) &&
        typeof f.key === 'string' &&
        !FORBIDDEN_FIELD_KEYS.has(f.key.toLowerCase()) &&
        FIELD_TYPE_SET.has(f.type)
    );
  } catch {
    return [];
  }
}

export function parseItemDataJson(raw) {
  try {
    const obj = JSON.parse(raw || '{}');
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const cleaned = sanitizeJsonValueDeep(obj, 0, { rejectOnMaxDepth: false });
    return cleaned && typeof cleaned === 'object' && !Array.isArray(cleaned) ? cleaned : {};
  } catch {
    return {};
  }
}

export function validateCollectionItemData(fields = [], rawData = {}) {
  const src = rawData && typeof rawData === 'object' && !Array.isArray(rawData) ? rawData : {};
  const out = {};

  for (const field of fields) {
    if (!field || !field.key || FORBIDDEN_FIELD_KEYS.has(String(field.key).toLowerCase())) continue;
    const rawVal = Object.hasOwn(src, field.key) ? src[field.key] : undefined;

    if (field.type === 'boolean') {
      const truthy = rawVal === true || rawVal === 1 || rawVal === '1' || rawVal === 'true' || rawVal === 'on';
      out[field.key] = truthy;
      continue;
    }

    if (field.type === 'number') {
      if (rawVal === undefined || rawVal === null || rawVal === '' || (typeof rawVal === 'string' && rawVal.trim() === '')) {
        if (field.required) return { ok: false, error: `Field "${field.label}" is required` };
        out[field.key] = null;
        continue;
      }
      if (typeof rawVal === 'boolean' || (typeof rawVal === 'object' && rawVal !== null)) {
        return { ok: false, error: `Field "${field.label}" must be a valid number` };
      }
      const num = Number(rawVal);
      if (!Number.isFinite(num)) {
        return { ok: false, error: `Field "${field.label}" must be a valid number` };
      }
      out[field.key] = num;
      continue;
    }

    if (field.type === 'date') {
      if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string' && typeof rawVal !== 'number') {
        return { ok: false, error: `Field "${field.label}" must be a valid YYYY-MM-DD date` };
      }
      const s = safePrimitiveStr(rawVal).trim();
      if (!s) {
        if (field.required) return { ok: false, error: `Field "${field.label}" is required` };
        out[field.key] = '';
        continue;
      }
      if (!isValidIsoDate(s)) {
        return { ok: false, error: `Field "${field.label}" must be a valid YYYY-MM-DD date` };
      }
      out[field.key] = s;
      continue;
    }

    if (field.type === 'email') {
      if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string') {
        return { ok: false, error: `Field "${field.label}" must be a valid email address` };
      }
      const s = safePrimitiveStr(rawVal).replace(/[\u0000-\u001f\u007f]/g, '').trim().toLowerCase().slice(0, 160);
      if (!s) {
        if (field.required) return { ok: false, error: `Field "${field.label}" is required` };
        out[field.key] = '';
        continue;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
        return { ok: false, error: `Field "${field.label}" must be a valid email address` };
      }
      out[field.key] = s;
      continue;
    }

    if (field.type === 'url') {
      if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string') {
        return { ok: false, error: `Field "${field.label}": Invalid URL` };
      }
      const s = safePrimitiveStr(rawVal).trim();
      if (!s) {
        if (field.required) return { ok: false, error: `Field "${field.label}" is required` };
        out[field.key] = '';
        continue;
      }
      const uRes = validateCollectionUrl(s);
      if (!uRes.ok) return { ok: false, error: `Field "${field.label}": ${uRes.error}` };
      out[field.key] = uRes.value;
      continue;
    }

    if (field.type === 'select') {
      if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string' && typeof rawVal !== 'number') {
        return { ok: false, error: `Field "${field.label}" value is not an allowed option` };
      }
      const s = safePrimitiveStr(rawVal).trim();
      if (!s) {
        if (field.required) return { ok: false, error: `Field "${field.label}" is required` };
        out[field.key] = '';
        continue;
      }
      const allowed = Array.isArray(field.options) ? field.options : [];
      if (!allowed.includes(s)) {
        return { ok: false, error: `Field "${field.label}" value is not an allowed option` };
      }
      out[field.key] = s;
      continue;
    }

    if (field.type === 'richtext') {
      if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string' && typeof rawVal !== 'number') {
        return { ok: false, error: `Field "${field.label}" must be a string` };
      }
      const clean = sanitizeHtml(safePrimitiveStr(rawVal).slice(0, 100000));
      const plainCheck = clean.replace(/<[^<>]*>/g, '').trim();
      if (field.required && !plainCheck) {
        return { ok: false, error: `Field "${field.label}" is required` };
      }
      out[field.key] = clean;
      continue;
    }

    if (field.type === 'tags') {
      let arr = [];
      if (Array.isArray(rawVal)) {
        arr = rawVal.slice(0, 100);
      } else if (typeof rawVal === 'string' && rawVal.trim()) {
        arr = rawVal.split(',').slice(0, 100);
      }
      const cleaned = [
        ...new Set(
          arr
            .map((v) => safePrimitiveStr(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60))
            .filter(Boolean)
        ),
      ].slice(0, 50);
      if (field.required && !cleaned.length) {
        return { ok: false, error: `Field "${field.label}" is required` };
      }
      out[field.key] = cleaned;
      continue;
    }

    if (field.type === 'relation') {
      const parseRef = (v) => {
        if (v === null || v === undefined || v === '' || typeof v === 'boolean' || typeof v === 'object') return null;
        if (typeof v === 'number') {
          return Number.isInteger(v) && v > 0 ? v : null;
        }
        if (typeof v === 'string') {
          const trimmed = v.trim();
          if (!trimmed) return null;
          if (/^\d+$/.test(trimmed)) {
            const n = Number(trimmed);
            return Number.isSafeInteger(n) && n > 0 ? n : null;
          }
          const s = trimmed.toLowerCase().slice(0, 120);
          return /^[a-z0-9][a-z0-9_-]*$/.test(s) ? s : null;
        }
        return null;
      };
      if (field.multiple) {
        let rawList = [];
        if (Array.isArray(rawVal)) rawList = rawVal.slice(0, 100);
        else if (typeof rawVal === 'string' && rawVal.trim()) {
          try {
            const p = JSON.parse(rawVal);
            rawList = (Array.isArray(p) ? p : rawVal.split(',')).slice(0, 100);
          } catch {
            rawList = rawVal.split(',').slice(0, 100);
          }
        }
        const refs = [...new Set(rawList.map(parseRef).filter((x) => x !== null))].slice(0, 50);
        if (field.required && !refs.length) {
          return { ok: false, error: `Field "${field.label}" is required` };
        }
        out[field.key] = refs;
      } else {
        const ref = parseRef(rawVal);
        if (field.required && ref === null) {
          return { ok: false, error: `Field "${field.label}" is required` };
        }
        out[field.key] = ref;
      }
      continue;
    }

    if (field.type === 'repeater') {
      let arr = [];
      if (Array.isArray(rawVal)) {
        arr = rawVal;
      } else if (typeof rawVal === 'string' && rawVal.trim()) {
        try {
          const parsed = JSON.parse(rawVal);
          if (!Array.isArray(parsed)) return { ok: false, error: `Field "${field.label}" must be a JSON array` };
          arr = parsed;
        } catch {
          return { ok: false, error: `Field "${field.label}" must be valid JSON array` };
        }
      } else if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
        return { ok: false, error: `Field "${field.label}" must be a JSON array` };
      }
      const subfields = Array.isArray(field.subfields) && field.subfields.length ? field.subfields : ['label', 'value'];
      const cleaned = [];
      for (const row of arr.slice(0, 100)) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const item = {};
        let hasAny = false;
        for (const sf of subfields) {
          if (FORBIDDEN_FIELD_KEYS.has(String(sf).toLowerCase())) continue;
          const v = Object.hasOwn(row, sf) ? safePrimitiveStr(row[sf]).replace(/\u0000/g, '').trim().slice(0, 500) : '';
          item[sf] = v;
          if (v) hasAny = true;
        }
        if (hasAny) cleaned.push(item);
      }
      if (field.required && !cleaned.length) {
        return { ok: false, error: `Field "${field.label}" requires at least one item` };
      }
      out[field.key] = cleaned;
      continue;
    }

    if (field.type === 'json') {
      let val = null;
      if (rawVal === undefined || rawVal === null || (typeof rawVal === 'string' && rawVal.trim() === '')) {
        if (field.required) return { ok: false, error: `Field "${field.label}" is required` };
        out[field.key] = null;
        continue;
      }
      if (typeof rawVal === 'string') {
        if (rawVal.length > 50000) return { ok: false, error: `Field "${field.label}" JSON is too large` };
        try {
          val = JSON.parse(rawVal);
        } catch {
          return { ok: false, error: `Field "${field.label}" must be valid JSON` };
        }
      } else if (typeof rawVal === 'object') {
        let serialized = '';
        try {
          serialized = JSON.stringify(rawVal);
        } catch {
          return { ok: false, error: `Field "${field.label}" must be valid JSON` };
        }
        if (!serialized || serialized.length > 50000) {
          return { ok: false, error: `Field "${field.label}" JSON is too large` };
        }
        try {
          val = JSON.parse(serialized);
        } catch {
          return { ok: false, error: `Field "${field.label}" must be valid JSON` };
        }
      } else {
        return { ok: false, error: `Field "${field.label}" must be a JSON object or array` };
      }
      try {
        val = sanitizeJsonValueDeep(val, 0, { rejectOnMaxDepth: true });
      } catch (err) {
        return { ok: false, error: `Field "${field.label}": ${err.message}` };
      }
      out[field.key] = val === undefined ? null : val;
      continue;
    }

    if (field.type === 'textarea') {
      if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string' && typeof rawVal !== 'number') {
        return { ok: false, error: `Field "${field.label}" must be a string` };
      }
      const s = safePrimitiveStr(rawVal).replace(/\u0000/g, '').trim().slice(0, 20000);
      if (field.required && !s) {
        return { ok: false, error: `Field "${field.label}" is required` };
      }
      out[field.key] = s;
      continue;
    }

    // Default: 'text'
    if (rawVal !== undefined && rawVal !== null && typeof rawVal !== 'string' && typeof rawVal !== 'number') {
      return { ok: false, error: `Field "${field.label}" must be a string` };
    }
    const s = safePrimitiveStr(rawVal).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 500);
    if (field.required && !s) {
      return { ok: false, error: `Field "${field.label}" is required` };
    }
    out[field.key] = s;
  }

  return { ok: true, data: out };
}

export async function resolveUniqueCollectionSlug(ctx, typeId, desired, excludeItemId = null) {
  const base = slugify(safePrimitiveStr(desired).trim(), 'en').slice(0, 100) || 'item';
  let candidate = base;
  for (let suffix = 2; suffix <= 51; suffix++) {
    const existing = excludeItemId
      ? await ctx.db.first('SELECT id FROM collection_items WHERE type_id = ? AND slug = ? AND id != ?', [
          typeId,
          candidate,
          excludeItemId,
        ])
      : await ctx.db.first('SELECT id FROM collection_items WHERE type_id = ? AND slug = ?', [typeId, candidate]);
    if (!existing) return candidate;
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`;
}

const EXPAND_BATCH_CHUNK_SIZE = 70;

export async function expandCollectionRelationsBatch(
  ctx,
  fields = [],
  itemDataList = [],
  { includeDrafts = false, allowUsers = includeDrafts, lang = 'en', maxTargets = MAX_EXPAND_TARGETS } = {}
) {
  const list = Array.isArray(itemDataList) ? itemDataList : [];
  if (!list.length) return [];

  const relFields = (fields || []).filter(
    (f) => f && f.type === 'relation' && typeof f.key === 'string' && !FORBIDDEN_FIELD_KEYS.has(f.key.toLowerCase())
  );
  if (!relFields.length) return list.map(() => ({}));

  const targetBuckets = new Map();
  const seenGlobalTargets = new Set();
  const perItemFieldRefs = list.map(() => new Map());
  const capTargets = Math.max(1, Math.min(MAX_EXPAND_TARGETS, Number(maxTargets) || MAX_EXPAND_TARGETS));

  for (let idx = 0; idx < list.length; idx++) {
    const itemData = list[idx] && typeof list[idx] === 'object' ? list[idx] : {};
    for (const field of relFields) {
      const raw = Object.hasOwn(itemData, field.key) ? itemData[field.key] : undefined;
      const rawRefs = Array.isArray(raw) ? raw : raw !== null && raw !== undefined && raw !== '' ? [raw] : [];
      const sliced = field.multiple ? rawRefs.slice(0, 30) : rawRefs.slice(0, 1);
      const cleanRefs = [];
      const target = String(field.relation_target || 'posts');

      if (target === 'users' && !allowUsers) {
        perItemFieldRefs[idx].set(field.key, []);
        continue;
      }

      let bucket = targetBuckets.get(target);
      if (!bucket) {
        bucket = { ids: new Set(), slugs: new Set() };
        targetBuckets.set(target, bucket);
      }

      for (const r of sliced) {
        if (typeof r === 'number' && Number.isInteger(r) && r > 0) {
          const gKey = `${target}:id:${r}`;
          if (!seenGlobalTargets.has(gKey)) {
            if (seenGlobalTargets.size >= capTargets) continue;
            seenGlobalTargets.add(gKey);
            bucket.ids.add(r);
          }
          cleanRefs.push(r);
        } else if (typeof r === 'string' && r.trim()) {
          const s = r.trim();
          const gKey = `${target}:slug:${s}`;
          if (!seenGlobalTargets.has(gKey)) {
            if (seenGlobalTargets.size >= capTargets) continue;
            seenGlobalTargets.add(gKey);
            bucket.slugs.add(s);
          }
          cleanRefs.push(s);
        }
      }
      perItemFieldRefs[idx].set(field.key, cleanRefs);
    }
  }

  const resolvedByTarget = new Map();
  const getTargetLookup = (target) => {
    let entry = resolvedByTarget.get(target);
    if (!entry) {
      entry = { byId: new Map(), bySlug: new Map() };
      resolvedByTarget.set(target, entry);
    }
    return entry;
  };

  // 1. Batch fetch posts & pages
  for (const target of ['posts', 'pages']) {
    const bucket = targetBuckets.get(target);
    if (!bucket || (!bucket.ids.size && !bucket.slugs.size)) continue;
    const postType = target === 'pages' ? 'page' : 'post';
    const statusClause = includeDrafts ? "c.status != 'trash'" : "c.status = 'published'";
    const lookup = getTargetLookup(target);

    const idArr = [...bucket.ids];
    for (let i = 0; i < idArr.length; i += EXPAND_BATCH_CHUNK_SIZE) {
      const chunk = idArr.slice(i, i + EXPAND_BATCH_CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const rows = await ctx.db.all(
        `SELECT c.id, c.post_type, c.status, ct.slug, ct.title, ct.lang, ct.summary
         FROM content c JOIN content_translations ct ON ct.content_id = c.id
         WHERE c.id IN (${ph}) AND c.post_type = ? AND ${statusClause}
         ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END, ct.id ASC`,
        [...chunk, postType, lang]
      );
      for (const r of rows || []) {
        if (!lookup.byId.has(r.id)) lookup.byId.set(r.id, r);
      }
    }

    const slugArr = [...bucket.slugs];
    for (let i = 0; i < slugArr.length; i += EXPAND_BATCH_CHUNK_SIZE) {
      const chunk = slugArr.slice(i, i + EXPAND_BATCH_CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const rows = await ctx.db.all(
        `SELECT c.id, c.post_type, c.status, ct.slug, ct.title, ct.lang, ct.summary
         FROM content c JOIN content_translations ct ON ct.content_id = c.id
         WHERE ct.slug IN (${ph}) AND c.post_type = ? AND ${statusClause}
         ORDER BY CASE WHEN ct.lang = ? THEN 0 ELSE 1 END, ct.id ASC`,
        [...chunk, postType, lang]
      );
      for (const r of rows || []) {
        if (!lookup.bySlug.has(r.slug)) lookup.bySlug.set(r.slug, r);
      }
    }
  }

  // 2. Batch fetch users (strictly gated by allowUsers; never expose email or unauthenticated username)
  if (allowUsers && targetBuckets.has('users')) {
    const bucket = targetBuckets.get('users');
    const lookup = getTargetLookup('users');
    const cols = includeDrafts ? 'id, username, display_name' : 'id, display_name';

    const idArr = [...bucket.ids];
    for (let i = 0; i < idArr.length; i += EXPAND_BATCH_CHUNK_SIZE) {
      const chunk = idArr.slice(i, i + EXPAND_BATCH_CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const rows = await ctx.db.all(
        `SELECT ${cols} FROM users WHERE id IN (${ph}) AND is_active = 1`,
        chunk
      );
      for (const r of rows || []) {
        lookup.byId.set(r.id, r);
      }
    }

    const slugArr = [...bucket.slugs];
    for (let i = 0; i < slugArr.length; i += EXPAND_BATCH_CHUNK_SIZE) {
      const chunk = slugArr.slice(i, i + EXPAND_BATCH_CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const rows = await ctx.db.all(
        `SELECT id, username, display_name FROM users WHERE username IN (${ph}) AND is_active = 1`,
        chunk
      );
      for (const r of rows || []) {
        const sanitized = includeDrafts ? r : { id: r.id, display_name: r.display_name };
        lookup.bySlug.set(r.username, sanitized);
      }
    }
  }

  // 3. Batch fetch custom collection relations (depth 1 strictly)
  const customTargets = [...targetBuckets.keys()].filter(
    (t) => t !== 'posts' && t !== 'pages' && t !== 'users'
  );
  if (customTargets.length) {
    const typeMap = new Map();
    for (let i = 0; i < customTargets.length; i += EXPAND_BATCH_CHUNK_SIZE) {
      const chunk = customTargets.slice(i, i + EXPAND_BATCH_CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const cts = await ctx.db.all(
        includeDrafts
          ? `SELECT id, slug FROM content_types WHERE slug IN (${ph})`
          : `SELECT id, slug FROM content_types WHERE slug IN (${ph}) AND public_archive = 1`,
        chunk
      );
      for (const ct of cts || []) {
        typeMap.set(ct.slug, ct.id);
      }
    }

    const stClause = includeDrafts ? "status != 'trash'" : "status = 'published'";
    for (const target of customTargets) {
      const typeId = typeMap.get(target);
      if (!typeId) continue;
      const bucket = targetBuckets.get(target);
      const lookup = getTargetLookup(target);

      const idArr = [...bucket.ids];
      for (let i = 0; i < idArr.length; i += EXPAND_BATCH_CHUNK_SIZE) {
        const chunk = idArr.slice(i, i + EXPAND_BATCH_CHUNK_SIZE);
        const ph = chunk.map(() => '?').join(',');
        const rows = await ctx.db.all(
          `SELECT id, slug, title, status, data_json FROM collection_items WHERE type_id = ? AND id IN (${ph}) AND ${stClause}`,
          [typeId, ...chunk]
        );
        for (const item of rows || []) {
          lookup.byId.set(item.id, {
            id: item.id,
            slug: item.slug,
            title: item.title,
            status: item.status,
            data: parseItemDataJson(item.data_json),
          });
        }
      }

      const slugArr = [...bucket.slugs];
      for (let i = 0; i < slugArr.length; i += EXPAND_BATCH_CHUNK_SIZE) {
        const chunk = slugArr.slice(i, i + EXPAND_BATCH_CHUNK_SIZE);
        const ph = chunk.map(() => '?').join(',');
        const rows = await ctx.db.all(
          `SELECT id, slug, title, status, data_json FROM collection_items WHERE type_id = ? AND slug IN (${ph}) AND ${stClause}`,
          [typeId, ...chunk]
        );
        for (const item of rows || []) {
          lookup.bySlug.set(item.slug, {
            id: item.id,
            slug: item.slug,
            title: item.title,
            status: item.status,
            data: parseItemDataJson(item.data_json),
          });
        }
      }
    }
  }

  return list.map((_, idx) => {
    const expanded = {};
    const fieldMap = perItemFieldRefs[idx];
    for (const field of relFields) {
      const refs = fieldMap.get(field.key) || [];
      const target = String(field.relation_target || 'posts');
      const lookup = resolvedByTarget.get(target);
      const resolved = [];
      if (lookup) {
        for (const ref of refs) {
          const hit = typeof ref === 'number' ? lookup.byId.get(ref) : lookup.bySlug.get(ref);
          if (hit) resolved.push(hit);
        }
      }
      expanded[field.key] = field.multiple ? resolved : resolved[0] || null;
    }
    return expanded;
  });
}

export async function expandCollectionRelations(ctx, fields = [], itemData = {}, opts = {}) {
  const results = await expandCollectionRelationsBatch(ctx, fields, [itemData], opts);
  return results[0] || {};
}

export async function exportCollectionsSchema(ctx) {
  const rows = await ctx.db.all('SELECT slug, name, singular_name, description, fields_json, public_archive FROM content_types ORDER BY slug ASC');
  return {
    schema_version: 'vyplo-schema/v1',
    exported_at: new Date().toISOString(),
    collections: (rows || []).map((r) => ({
      slug: r.slug,
      name: r.name,
      singular_name: r.singular_name,
      description: r.description || '',
      public_archive: r.public_archive === 1,
      fields: parseFieldsJson(r.fields_json),
    })),
  };
}

export async function importCollectionsSchema(ctx, payload) {
  const list = Array.isArray(payload?.collections) ? payload.collections : Array.isArray(payload) ? payload : null;
  if (!list) return { ok: false, error: 'Expected { collections: [...] } schema payload' };
  if (list.length > 50) return { ok: false, error: 'Maximum 50 collections per schema sync' };

  const validated = [];
  for (const raw of list) {
    const res = validateContentTypeSchema(raw);
    if (!res.ok) {
      const label = safePrimitiveStr(raw?.slug || raw?.name, '?').slice(0, 60) || '?';
      return { ok: false, error: `Collection "${label}": ${res.error}` };
    }
    validated.push(res.schema);
  }

  let created = 0;
  let updated = 0;
  for (const s of validated) {
    const existing = await ctx.db.first('SELECT id FROM content_types WHERE slug = ?', [s.slug]);
    if (existing) {
      await ctx.db.run(
        `UPDATE content_types SET name = ?, singular_name = ?, description = ?, fields_json = ?, public_archive = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [s.name, s.singular_name, s.description, JSON.stringify(s.fields), s.public_archive, existing.id]
      );
      updated += 1;
    } else {
      await ctx.db.run(
        `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [s.slug, s.name, s.singular_name, s.description, JSON.stringify(s.fields), s.public_archive]
      );
      created += 1;
    }
  }
  return { ok: true, created, updated, total: validated.length };
}
