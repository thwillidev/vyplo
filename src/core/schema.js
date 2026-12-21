/**
 * Vyplo Rich JSON-LD Schema Builder, Catalog & Validator (Lot 6A + Lot 8E)
 * Supports 16 Schema.org rich types + validated Custom JSON-LD.
 * Pure Vanilla ES Modules — zero runtime dependencies.
 */

import { encodeMediaUrlPath } from './security.js';

export const VALID_SCHEMA_TYPES = [
  'Article',
  'BlogPosting',
  'Book',
  'Course',
  'Dataset',
  'Event',
  'FAQPage',
  'FactCheck',
  'HowTo',
  'JobPosting',
  'LocalBusiness',
  'Person',
  'Product',
  'Recipe',
  'Review',
  'SoftwareApplication',
  'VideoObject',
  'Custom',
];

const CUSTOM_JSON_MAX_BYTES = 32 * 1024;
const EXTRA_SCHEMAS_MAX_ITEMS = 10;
const EXTRA_SCHEMAS_MAX_BYTES = 32 * 1024;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_AVAILABILITY_MAP = {
  InStock: 'https://schema.org/InStock',
  OutOfStock: 'https://schema.org/OutOfStock',
  PreOrder: 'https://schema.org/PreOrder',
  Discontinued: 'https://schema.org/Discontinued',
  LimitedAvailability: 'https://schema.org/LimitedAvailability',
  OnlineOnly: 'https://schema.org/OnlineOnly',
};

const VALID_EVENT_STATUS_MAP = {
  EventScheduled: 'https://schema.org/EventScheduled',
  EventCancelled: 'https://schema.org/EventCancelled',
  EventPostponed: 'https://schema.org/EventPostponed',
  EventRescheduled: 'https://schema.org/EventRescheduled',
  EventMovedOnline: 'https://schema.org/EventMovedOnline',
};

const VALID_ATTENDANCE_MODE_MAP = {
  OfflineEventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
  OnlineEventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
  MixedEventAttendanceMode: 'https://schema.org/MixedEventAttendanceMode',
};

export const SCHEMA_CATALOG = [
  {
    type: 'Article',
    label: 'Article',
    description: 'Standard editorial article, news story, or documentation page.',
    fields: [
      { key: 'author_name', label: 'Author Name', type: 'text', placeholder: 'Editorial Team' },
      { key: 'article_section', label: 'Section / Topic', type: 'text', placeholder: 'Engineering' },
    ],
  },
  {
    type: 'BlogPosting',
    label: 'Blog Post',
    description: 'Blog article with headline, author, dates, and featured image.',
    fields: [
      { key: 'author_name', label: 'Author Name', type: 'text', placeholder: 'Jane Doe' },
      { key: 'article_section', label: 'Category / Section', type: 'text', placeholder: 'Tutorials' },
    ],
  },
  {
    type: 'Book',
    label: 'Book',
    description: 'Published book with author, ISBN, format, and publisher details.',
    fields: [
      { key: 'author_name', label: 'Author Name', type: 'text', placeholder: 'Author Name' },
      { key: 'isbn', label: 'ISBN', type: 'text', placeholder: '978-3-16-148410-0' },
      { key: 'publisher_name', label: 'Publisher', type: 'text', placeholder: 'Publisher Name' },
      { key: 'book_format', label: 'Format', type: 'select', options: ['Hardcover', 'Paperback', 'EBook', 'AudiobookFormat'] },
      { key: 'published_year', label: 'Published Year', type: 'text', placeholder: '2026' },
    ],
  },
  {
    type: 'Course',
    label: 'Course',
    description: 'Educational course or training program with provider and pricing.',
    fields: [
      { key: 'provider', label: 'Provider / Organization', type: 'text', placeholder: 'Vyplo Academy' },
      { key: 'course_mode', label: 'Mode', type: 'select', options: ['online', 'onsite', 'blended'] },
      { key: 'duration', label: 'Duration (ISO 8601)', type: 'text', placeholder: 'PT6H' },
      { key: 'price', label: 'Price', type: 'text', placeholder: '0' },
      { key: 'currency', label: 'Currency (ISO 4217)', type: 'text', placeholder: 'USD' },
    ],
  },
  {
    type: 'Dataset',
    label: 'Dataset',
    description: 'Structured dataset or open data release for Google Dataset Search.',
    fields: [
      { key: 'creator', label: 'Creator / Organization', type: 'text', placeholder: 'Research Lab' },
      { key: 'version', label: 'Version', type: 'text', placeholder: '1.0.0' },
      { key: 'license', label: 'License URL', type: 'url', placeholder: 'https://creativecommons.org/licenses/by/4.0/' },
      { key: 'distribution_url', label: 'Download / API URL', type: 'url', placeholder: 'https://example.com/data.csv' },
      { key: 'keywords', label: 'Keywords (comma-separated)', type: 'text', placeholder: 'climate, open-data, telemetry' },
    ],
  },
  {
    type: 'Event',
    label: 'Event',
    description: 'Conference, webinar, workshop, or live gathering with dates and venue.',
    fields: [
      { key: 'start_date', label: 'Start Date (ISO 8601)', type: 'text', placeholder: '2026-06-15T09:00:00Z' },
      { key: 'end_date', label: 'End Date (ISO 8601)', type: 'text', placeholder: '2026-06-15T17:00:00Z' },
      { key: 'location_name', label: 'Venue / Platform Name', type: 'text', placeholder: 'Grand Hall or Online' },
      { key: 'location_address', label: 'Venue Address', type: 'text', placeholder: '123 Main St, Paris' },
      { key: 'attendance_mode', label: 'Attendance Mode', type: 'select', options: ['OfflineEventAttendanceMode', 'OnlineEventAttendanceMode', 'MixedEventAttendanceMode'] },
      { key: 'event_status', label: 'Status', type: 'select', options: ['EventScheduled', 'EventMovedOnline', 'EventPostponed', 'EventRescheduled', 'EventCancelled'] },
      { key: 'price', label: 'Ticket Price', type: 'text', placeholder: '49.00' },
      { key: 'currency', label: 'Currency', type: 'text', placeholder: 'USD' },
      { key: 'offer_url', label: 'Ticket / Registration URL', type: 'url', placeholder: 'https://example.com/tickets' },
    ],
  },
  {
    type: 'FAQPage',
    label: 'FAQ Page',
    description: 'Frequently Asked Questions list eligible for Q&A rich results and GEO citations.',
    fields: [
      { key: 'faq_text', label: 'Questions & Answers (one per line: Question | Answer)', type: 'textarea', placeholder: 'What is Vyplo? | A zero-dependency edge CMS.' },
    ],
  },
  {
    type: 'FactCheck',
    label: 'Fact Check (ClaimReview)',
    description: 'ClaimReview structured verification with rating scale and claim attribution.',
    fields: [
      { key: 'claim_reviewed', label: 'Claim Reviewed', type: 'textarea', placeholder: 'Exact statement being fact-checked' },
      { key: 'claim_author', label: 'Claim Author / Source', type: 'text', placeholder: 'Source Name' },
      { key: 'rating_value', label: 'Rating (1–5)', type: 'number', placeholder: '5' },
      { key: 'rating_label', label: 'Verdict Label', type: 'text', placeholder: 'True / False / Partly False' },
      { key: 'review_url', label: 'Original Claim URL', type: 'url', placeholder: 'https://example.com/claim' },
    ],
  },
  {
    type: 'HowTo',
    label: 'How-To Guide',
    description: 'Step-by-step instructional guide with estimated total time.',
    fields: [
      { key: 'total_time', label: 'Total Time (ISO 8601)', type: 'text', placeholder: 'PT15M' },
      { key: 'steps_text', label: 'Steps (one per line)', type: 'textarea', placeholder: 'Install dependencies\nConfigure settings\nDeploy to edge' },
    ],
  },
  {
    type: 'JobPosting',
    label: 'Job Posting',
    description: 'Open job role with hiring organization, location, salary, and deadline.',
    fields: [
      { key: 'company', label: 'Hiring Organization', type: 'text', placeholder: 'Acme Corp' },
      { key: 'location', label: 'Location', type: 'text', placeholder: 'Remote / New York, NY' },
      { key: 'employment_type', label: 'Employment Type', type: 'select', options: ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'TEMPORARY', 'INTERN', 'VOLUNTEER'] },
      { key: 'salary', label: 'Base Salary', type: 'text', placeholder: '120000' },
      { key: 'salary_currency', label: 'Currency', type: 'text', placeholder: 'USD' },
      { key: 'salary_unit', label: 'Unit', type: 'select', options: ['YEAR', 'MONTH', 'WEEK', 'DAY', 'HOUR'] },
      { key: 'valid_through', label: 'Valid Through (YYYY-MM-DD)', type: 'text', placeholder: '2026-12-31' },
      { key: 'remote', label: 'Remote Allowed', type: 'select', options: ['no', 'yes'] },
    ],
  },
  {
    type: 'LocalBusiness',
    label: 'Local Business',
    description: 'Physical business location with address, phone, opening hours, and geo coordinates.',
    fields: [
      { key: 'business_name', label: 'Business Name', type: 'text', placeholder: 'Vyplo Coffee Roasters' },
      { key: 'address', label: 'Street Address', type: 'text', placeholder: '42 Rue de Rivoli, Paris, France' },
      { key: 'phone', label: 'Phone Number', type: 'text', placeholder: '+33 1 42 68 55 00' },
      { key: 'price_range', label: 'Price Range', type: 'text', placeholder: '$$' },
      { key: 'opening_hours', label: 'Opening Hours', type: 'text', placeholder: 'Mo-Fr 09:00-18:00' },
      { key: 'geo_lat', label: 'Latitude', type: 'text', placeholder: '48.8566' },
      { key: 'geo_lng', label: 'Longitude', type: 'text', placeholder: '2.3522' },
    ],
  },
  {
    type: 'Person',
    label: 'Person / Profile',
    description: 'Author, founder, speaker, or public figure profile entity.',
    fields: [
      { key: 'person_name', label: 'Full Name', type: 'text', placeholder: 'Ada Lovelace' },
      { key: 'job_title', label: 'Job Title', type: 'text', placeholder: 'Principal Engineer' },
      { key: 'works_for', label: 'Organization', type: 'text', placeholder: 'Vyplo Labs' },
      { key: 'same_as', label: 'Profile URLs (one per line)', type: 'textarea', placeholder: 'https://github.com/username\nhttps://linkedin.com/in/username' },
      { key: 'email', label: 'Public Contact Email', type: 'text', placeholder: 'hello@example.com' },
    ],
  },
  {
    type: 'Product',
    label: 'Product',
    description: 'Product listing or review with price, currency, availability, and ratings.',
    fields: [
      { key: 'brand', label: 'Brand', type: 'text', placeholder: 'Vyplo' },
      { key: 'sku', label: 'SKU', type: 'text', placeholder: 'VYP-001' },
      { key: 'price', label: 'Price', type: 'text', placeholder: '29.00' },
      { key: 'currency', label: 'Currency (ISO 4217)', type: 'text', placeholder: 'USD' },
      { key: 'availability', label: 'Availability', type: 'select', options: ['InStock', 'OutOfStock', 'PreOrder', 'LimitedAvailability', 'OnlineOnly', 'Discontinued'] },
      { key: 'rating', label: 'Rating Value (1–5)', type: 'text', placeholder: '4.9' },
      { key: 'review_count', label: 'Review Count', type: 'number', placeholder: '128' },
    ],
  },
  {
    type: 'Recipe',
    label: 'Recipe',
    description: 'Culinary recipe with prep/cook/total times, author, category, yield, ingredients, and numbered steps.',
    fields: [
      { key: 'prep_time', label: 'Prep Time (ISO 8601)', type: 'text', placeholder: 'PT15M' },
      { key: 'cook_time', label: 'Cook Time (ISO 8601)', type: 'text', placeholder: 'PT30M' },
      { key: 'total_time', label: 'Total Time (ISO 8601)', type: 'text', placeholder: 'PT45M' },
      { key: 'recipe_yield', label: 'Yield / Servings', type: 'text', placeholder: '4 servings' },
      { key: 'author_name', label: 'Author Name', type: 'text', placeholder: 'Chef Name' },
      { key: 'recipe_category', label: 'Recipe Category', type: 'text', placeholder: 'Dessert' },
      { key: 'recipe_cuisine', label: 'Cuisine', type: 'text', placeholder: 'American' },
      { key: 'keywords', label: 'Keywords (comma-separated)', type: 'text', placeholder: 'chocolate, dessert, easy' },
      { key: 'ingredients_text', label: 'Ingredients (one per line)', type: 'textarea', placeholder: '2 cups flour\n1 tsp salt' },
      { key: 'steps_text', label: 'Instructions (one per line)', type: 'textarea', placeholder: 'Mix dry ingredients\nBake at 180C for 30 minutes' },
    ],
  },
  {
    type: 'Review',
    label: 'Review',
    description: 'Editorial or product review with reviewed item, star rating, author, and verdict.',
    fields: [
      { key: 'item_name', label: 'Reviewed Item Name', type: 'text', placeholder: 'Product, Book, or Service Name' },
      { key: 'item_type', label: 'Reviewed Item Type', type: 'select', options: ['Product', 'Book', 'Movie', 'SoftwareApplication', 'LocalBusiness', 'Course', 'Organization', 'Thing'] },
      { key: 'rating_value', label: 'Rating (1–5)', type: 'number', placeholder: '4.5' },
      { key: 'author_name', label: 'Reviewer Name', type: 'text', placeholder: 'Jane Reviewer' },
      { key: 'review_body', label: 'Review Summary / Verdict', type: 'textarea', placeholder: 'Detailed verdict and key takeaways...' },
    ],
  },
  {
    type: 'SoftwareApplication',
    label: 'Software Application',
    description: 'Web, desktop, or mobile software with OS, category, pricing, and rating.',
    fields: [
      { key: 'os', label: 'Operating System', type: 'text', placeholder: 'Web, Linux, macOS, Windows' },
      { key: 'category', label: 'Application Category', type: 'text', placeholder: 'DeveloperApplication' },
      { key: 'software_version', label: 'Version', type: 'text', placeholder: '2.0.0' },
      { key: 'price', label: 'Price', type: 'text', placeholder: '0' },
      { key: 'currency', label: 'Currency', type: 'text', placeholder: 'USD' },
      { key: 'rating', label: 'Rating Value (1–5)', type: 'text', placeholder: '4.8' },
      { key: 'review_count', label: 'Review Count', type: 'number', placeholder: '64' },
    ],
  },
  {
    type: 'VideoObject',
    label: 'Video',
    description: 'Video content with direct/embed URL, duration, upload date, and thumbnail.',
    fields: [
      { key: 'video_url', label: 'Video Content URL', type: 'url', placeholder: 'https://example.com/video.mp4' },
      { key: 'embed_url', label: 'Embed URL', type: 'url', placeholder: 'https://www.youtube-nocookie.com/embed/...' },
      { key: 'duration', label: 'Duration (ISO 8601)', type: 'text', placeholder: 'PT5M30S' },
      { key: 'upload_date', label: 'Upload Date (ISO 8601)', type: 'text', placeholder: '2026-04-01' },
      { key: 'thumbnail_url', label: 'Thumbnail URL', type: 'url', placeholder: 'https://example.com/thumb.jpg' },
    ],
  },
  {
    type: 'Custom',
    label: 'Custom JSON-LD',
    description: 'Advanced raw JSON-LD object (validated, sanitized, max 16 KB, requires @type).',
    fields: [
      { key: 'custom_json', label: 'Custom JSON-LD Object', type: 'textarea', placeholder: '{"@context":"https://schema.org","@type":"Organization","name":"Vyplo"}' },
    ],
  },
];

function cleanStr(val, max = 500) {
  if (typeof val !== 'string' && typeof val !== 'number') return '';
  return String(val)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanUrl(val, max = 1000) {
  const s = cleanStr(val, max);
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\')) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    return '';
  }
  return '';
}

function cleanCurrency(val) {
  const s = cleanStr(val, 10).toUpperCase();
  return /^[A-Z]{3}$/.test(s) ? s : '';
}

function cleanNumericStr(val, max = 32) {
  const s = cleanStr(val, max);
  if (!s) return '';
  return /^-?\d+(?:\.\d+)?$/.test(s) ? s : '';
}

function parseLines(raw, maxItems = 40, maxLen = 400) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return [];
  return String(raw)
    .split(/\r?\n/)
    .map((l) => cleanStr(l, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function sanitizeJsonLdValue(val, depth = 0) {
  if (depth > 16) return undefined;
  if (val === null || typeof val === 'boolean') return val;
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
  if (typeof val === 'string') {
    return val.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, 8000);
  }
  if (Array.isArray(val)) {
    const out = [];
    for (let i = 0; i < Math.min(val.length, 200); i++) {
      const cleaned = sanitizeJsonLdValue(val[i], depth + 1);
      if (cleaned !== undefined) out.push(cleaned);
    }
    return out;
  }
  if (typeof val === 'object') {
    const out = {};
    let count = 0;
    for (const key of Object.keys(val)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      if (count >= 100) break;
      const cleanKey = cleanStr(key, 120);
      if (!cleanKey || FORBIDDEN_KEYS.has(cleanKey)) continue;
      const cleaned = sanitizeJsonLdValue(val[key], depth + 1);
      if (cleaned !== undefined) {
        out[cleanKey] = cleaned;
        count++;
      }
    }
    return out;
  }
  return undefined;
}

function hasValidSchemaTypeField(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const t = obj['@type'];
  if (typeof t === 'string' && t.trim().length > 0 && t.trim().length <= 120) return true;
  if (Array.isArray(t) && t.length > 0 && t.length <= 10) {
    if (t.every((item) => typeof item === 'string' && item.trim().length > 0 && item.trim().length <= 120)) {
      return true;
    }
  }
  if (Array.isArray(obj['@graph']) && obj['@graph'].length > 0) {
    return obj['@graph'].some((item) => item && typeof item === 'object' && !Array.isArray(item) && hasValidSchemaTypeField(item));
  }
  return false;
}

export function toIso8601Date(raw) {
  const s = cleanStr(raw, 64);
  if (!s || s.startsWith('0000-00-00')) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    return s;
  }
  const mysqlMatch = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/);
  if (mysqlMatch) {
    const timePart = mysqlMatch[2].length === 5 ? `${mysqlMatch[2]}:00` : mysqlMatch[2];
    return `${mysqlMatch[1]}T${timePart}Z`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) {
    try {
      return new Date(parsed).toISOString().replace(/\.\d{3}Z$/, 'Z');
    } catch {
      return '';
    }
  }
  return '';
}

const RANK_MATH_VAR_RE = /^%[a-z0-9_()-]+%$|^%%[a-z0-9_()-]+%%$/i;

function resolveRankMathVars(str, ctx = {}) {
  if (typeof str !== 'string' || !str.includes('%')) return str;
  const map = {
    '%seo_title%': ctx.seoTitle || ctx.title || '',
    '%title%': ctx.title || ctx.seoTitle || '',
    '%%title%%': ctx.title || ctx.seoTitle || '',
    '%seo_description%': ctx.description || ctx.excerpt || '',
    '%excerpt%': ctx.excerpt || ctx.description || '',
    '%%excerpt%%': ctx.excerpt || ctx.description || '',
    '%name%': ctx.authorName || ctx.siteName || '',
    '%sitename%': ctx.siteName || '',
    '%%sitename%%': ctx.siteName || '',
    '%sitedesc%': ctx.siteDescription || '',
    '%url%': ctx.url || '',
    '%date(y-m-dt h:i:s+p)%': ctx.datePublished || '',
    '%modified(y-m-dt h:i:s+p)%': ctx.dateModified || '',
  };
  let out = str
    .replace(/%date\([^)]*\)%/gi, ctx.datePublished || '')
    .replace(/%modified\([^)]*\)%/gi, ctx.dateModified || '');
  out = out.replace(/%%?[a-z0-9_]+%%?/gi, (tok) => {
    const low = tok.toLowerCase();
    return Object.prototype.hasOwnProperty.call(map, low) ? map[low] : tok;
  });
  out = out.trim();
  if (!out || RANK_MATH_VAR_RE.test(out)) return '';
  return out;
}

/**
 * Cleans an imported JSON-LD node (e.g. Rank Math / Yoast / plugin schema):
 * strips forbidden keys & Rank Math internal `metadata`, resolves dynamic `%...%` variables,
 * and drops unresolved placeholder-only properties.
 */
export function cleanImportedSchemaNode(node, ctx = {}, depth = 0) {
  if (depth > 16 || node === null || node === undefined) return undefined;
  if (typeof node === 'boolean') return node;
  if (typeof node === 'number') return Number.isFinite(node) ? node : undefined;
  if (typeof node === 'string') {
    const cleaned = resolveRankMathVars(
      node.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, 8000),
      ctx
    );
    return cleaned === '' ? undefined : cleaned;
  }
  if (Array.isArray(node)) {
    const arr = [];
    for (let i = 0; i < Math.min(node.length, 200); i++) {
      const v = cleanImportedSchemaNode(node[i], ctx, depth + 1);
      if (v !== undefined) arr.push(v);
    }
    return arr.length ? arr : undefined;
  }
  if (typeof node === 'object') {
    const out = {};
    let count = 0;
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      if (depth === 0 && key === 'metadata') continue; // Rank Math internal admin metadata
      if (count >= 100) break;
      const cleanKey = cleanStr(key, 120);
      if (!cleanKey || FORBIDDEN_KEYS.has(cleanKey)) continue;
      const v = cleanImportedSchemaNode(node[key], ctx, depth + 1);
      if (v !== undefined) {
        out[cleanKey] = v;
        count++;
      }
    }
    if (!Object.keys(out).length) return undefined;
    return out;
  }
  return undefined;
}

function stripHtmlTagsSimple(raw) {
  const s = String(raw || '');
  let out = '';
  let inTag = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '<') {
      inTag = true;
      out += ' ';
    } else if (ch === '>') {
      inTag = false;
    } else if (!inTag) {
      out += ch;
    }
  }
  return out
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const c = parseInt(h, 16);
      return Number.isFinite(c) && c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '';
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const c = Number(d);
      return Number.isFinite(c) && c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strictly linear-time O(n) extractor collecting ALL valid `<script type="application/ld+json">`
 * blocks from raw HTML. Flattens top-level arrays & `@graph` containers into clean individual nodes.
 */
export function extractAllJsonLdFromHtml(rawHtml = '') {
  const src = String(rawHtml || '');
  if (!src || !src.includes('<')) return { nodes: [], strippedHtml: src };
  const lower = src.toLowerCase();
  const nodes = [];
  let stripped = '';
  let cursor = 0;
  let checked = 0;

  const pushCandidate = (parsed) => {
    if (!parsed || typeof parsed !== 'object') return;
    if (Array.isArray(parsed)) {
      for (const item of parsed.slice(0, 20)) pushCandidate(item);
      return;
    }
    if (Array.isArray(parsed['@graph'])) {
      for (const item of parsed['@graph'].slice(0, 20)) pushCandidate(item);
      return;
    }
    const cleaned = sanitizeJsonLdValue(parsed, 0);
    if (cleaned && hasValidSchemaTypeField(cleaned) && nodes.length < 20) {
      nodes.push(cleaned);
    }
  };

  while (cursor < src.length) {
    const start = lower.indexOf('<script', cursor);
    if (start === -1) {
      stripped += src.slice(cursor);
      break;
    }
    const after = lower[start + 7];
    if (after && after !== '>' && after !== ' ' && after !== '\t' && after !== '\r' && after !== '\n') {
      stripped += src.slice(cursor, start + 7);
      cursor = start + 7;
      continue;
    }
    const openEnd = src.indexOf('>', start + 7);
    if (openEnd === -1) {
      stripped += src.slice(cursor);
      break;
    }
    const closeIdx = lower.indexOf('</script', openEnd + 1);
    if (closeIdx === -1) {
      stripped += src.slice(cursor);
      break;
    }
    const closeEnd = src.indexOf('>', closeIdx + 8);
    if (closeEnd === -1) {
      stripped += src.slice(cursor);
      break;
    }
    const openAttrs = lower.slice(start + 7, openEnd);
    const isJsonLd = openAttrs.includes('application/ld+json');
    if (isJsonLd) {
      stripped += src.slice(cursor, start);
      cursor = closeEnd + 1;
      if (checked < 20) {
        checked++;
        let body = src.slice(openEnd + 1, closeIdx).trim();
        if (body.startsWith('/*<![CDATA[*/')) body = body.slice(13);
        if (body.endsWith('/*]]>*/')) body = body.slice(0, -7);
        if (body.startsWith('//<![CDATA[')) body = body.slice(11);
        if (body.endsWith('//]]>')) body = body.slice(0, -5);
        body = body.trim();
        if (body && body.length <= 64 * 1024 && (body.startsWith('{') || body.startsWith('['))) {
          try {
            pushCandidate(JSON.parse(body));
          } catch {
            // Skip malformed JSON-LD block
          }
        }
      }
    } else {
      stripped += src.slice(cursor, closeEnd + 1);
      cursor = closeEnd + 1;
    }
  }
  return { nodes, strippedHtml: stripped };
}

/**
 * Strictly linear-time O(n) extractor for WordPress Gutenberg FAQ & HowTo blocks
 * (Rank Math & Yoast) before `<!-- wp:... -->` markers are stripped.
 */
export function extractGutenbergSchemaBlocks(rawHtml = '') {
  const src = String(rawHtml || '');
  if (!src || !src.includes('<!--')) return [];
  const results = [];
  const faqItems = [];
  const howToSteps = [];
  let howToName = '';

  let pos = 0;
  while (pos < src.length) {
    const start = src.indexOf('<!--', pos);
    if (start === -1) break;
    const end = src.indexOf('-->', start + 4);
    if (end === -1) break;
    const comment = src.slice(start + 4, end).trim();
    pos = end + 3;

    const isRmFaq = comment.startsWith('wp:rank-math/faq-block');
    const isYoastFaq = comment.startsWith('wp:yoast/faq-block');
    const isRmHowTo = comment.startsWith('wp:rank-math/howto-block');
    const isYoastHowTo = comment.startsWith('wp:yoast/how-to-block');
    if (!isRmFaq && !isYoastFaq && !isRmHowTo && !isYoastHowTo) continue;

    const jsonStart = comment.indexOf('{');
    const jsonEnd = comment.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd <= jsonStart) continue;
    let cfg = null;
    try {
      cfg = JSON.parse(comment.slice(jsonStart, jsonEnd + 1));
    } catch {
      continue;
    }
    if (!cfg || typeof cfg !== 'object') continue;

    if ((isRmFaq || isYoastFaq) && Array.isArray(cfg.questions)) {
      for (const item of cfg.questions.slice(0, 30)) {
        if (!item || typeof item !== 'object') continue;
        if (item.visible === false) continue;
        const q = stripHtmlTagsSimple(item.title ?? item.jsonQuestion ?? '').slice(0, 300);
        const a = stripHtmlTagsSimple(item.content ?? item.jsonAnswer ?? '').slice(0, 1500);
        if (q.length >= 4 && a.length >= 4) faqItems.push({ q, a });
      }
    } else if ((isRmHowTo || isYoastHowTo) && Array.isArray(cfg.steps)) {
      if (!howToName && typeof cfg.description === 'string') {
        howToName = stripHtmlTagsSimple(cfg.description).slice(0, 240);
      }
      for (const st of cfg.steps.slice(0, 40)) {
        if (!st || typeof st !== 'object') continue;
        if (st.visible === false) continue;
        const stepTitle = stripHtmlTagsSimple(st.title ?? st.jsonName ?? '').slice(0, 200);
        const stepText = stripHtmlTagsSimple(st.content ?? st.jsonText ?? '').slice(0, 800);
        const combined = stepTitle && stepText ? `${stepTitle}: ${stepText}` : stepTitle || stepText;
        if (combined.length >= 4) howToSteps.push(combined);
      }
    }
  }

  if (faqItems.length) {
    results.push({
      '@type': 'FAQPage',
      mainEntity: faqItems.slice(0, 25).map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    });
  }
  if (howToSteps.length) {
    results.push({
      '@type': 'HowTo',
      ...(howToName ? { description: howToName } : {}),
      step: howToSteps.slice(0, 40).map((text, idx) => ({
        '@type': 'HowToStep',
        position: idx + 1,
        text,
      })),
    });
  }
  return results;
}

const FAQ_HEADING_RE =
  /\b(?:faqs?|f\.a\.q\.?|frequently\s+asked\s+questions?|questions?\s+fr[eé]quentes?|foire\s+aux\s+questions|q\s*&\s*a|preguntas\s+frecuentes|perguntas\s+frequentes|h[aä]ufig\s+gestellte\s+fragen)\b|よくある質問|常见问题|الأسئلة\s+الشائعة/i;

function splitQuestionAnswerInline(rawBlockHtml) {
  const html = String(rawBlockHtml || '');
  // Case 1: <strong>Question?</strong> Answer (or <b>) — bounded tag attributes prevent ReDoS
  const strongM = html.match(/^\s*(?:<span\b[^<>]{0,160}>)?\s*<(?:strong|b)\b[^<>]{0,160}>([\s\S]{4,400}?)<\/(?:strong|b)>\s*(?:<\/span>)?\s*(?:<br\s*\/?>\s*)*([\s\S]*)$/i);
  if (strongM) {
    const q = stripHtmlTagsSimple(strongM[1]).replace(/^\d+[.)]\s*/, '').replace(/^Q:\s*/i, '').trim();
    const a = stripHtmlTagsSimple(strongM[2]).replace(/^A:\s*/i, '').trim();
    if (q.length >= 6 && q.length <= 300) {
      return { q, a };
    }
  }
  // Case 2: Question?<br>Answer
  const brIdx = html.search(/<br\s*\/?>/i);
  if (brIdx !== -1) {
    const q = stripHtmlTagsSimple(html.slice(0, brIdx)).replace(/^\d+[.)]\s*/, '').replace(/^Q:\s*/i, '').trim();
    const a = stripHtmlTagsSimple(html.slice(brIdx)).replace(/^A:\s*/i, '').trim();
    if (q.length >= 6 && q.length <= 300 && (q.endsWith('?') || q.endsWith('؟') || q.endsWith('？')) && a.length >= 6) {
      return { q, a };
    }
  }
  // Case 3: Plain text "1. Question? Answer"
  const plain = stripHtmlTagsSimple(html);
  const qMark = plain.search(/[?؟？](?:\s+|$)/);
  if (qMark >= 6 && qMark <= 280) {
    const q = plain.slice(0, qMark + 1).replace(/^\d+[.)]\s*/, '').replace(/^Q:\s*/i, '').trim();
    const a = plain.slice(qMark + 1).replace(/^A:\s*/i, '').trim();
    if (q.length >= 6 && a.length >= 8) {
      return { q, a };
    }
  }
  return null;
}

function findTagEndLinearFaq(src, lt) {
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

function scanTagPairsLinearFaq(src, tagSet, maxNodes = 40000) {
  const len = src.length;
  const lower = src.toLowerCase();
  const nodes = [];
  const stacks = Object.create(null);
  let pos = 0;

  while (pos < len && nodes.length < maxNodes) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) break;
    if (lower.startsWith('<!--', lt)) {
      const endCom = src.indexOf('-->', lt + 4);
      pos = endCom === -1 ? len : endCom + 3;
      continue;
    }
    const gt = findTagEndLinearFaq(src, lt);
    if (gt === -1) {
      pos = lt + 1;
      continue;
    }
    pos = gt + 1;

    const trimmed = src.slice(lt + 1, gt).trim();
    if (!trimmed || trimmed[0] === '!' || trimmed[0] === '?') continue;
    const isClose = trimmed[0] === '/';
    const namePart = isClose ? trimmed.slice(1).trimStart() : trimmed;
    let nameEnd = 0;
    while (nameEnd < namePart.length) {
      const c = namePart.charCodeAt(nameEnd);
      if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57))) break;
      nameEnd++;
    }
    if (!nameEnd) continue;
    const tag = namePart.slice(0, nameEnd).toLowerCase();

    if (!isClose && (tag === 'script' || tag === 'style') && !trimmed.endsWith('/')) {
      const closeIdx = lower.indexOf(`</${tag}`, pos);
      if (closeIdx === -1) break;
      const closeGt = src.indexOf('>', closeIdx + tag.length + 2);
      pos = closeGt === -1 ? len : closeGt + 1;
      continue;
    }
    if (!tagSet.has(tag)) continue;

    if (isClose) {
      const st = stacks[tag];
      if (st && st.length > 0) {
        const nodeIdx = st.pop();
        nodes[nodeIdx].closeStart = lt;
        nodes[nodeIdx].closeEnd = gt + 1;
      }
    } else if (!trimmed.endsWith('/')) {
      const nodeIdx = nodes.length;
      nodes.push({ tag, openStart: lt, contentStart: gt + 1, closeStart: -1, closeEnd: -1 });
      if (!stacks[tag]) stacks[tag] = [];
      stacks[tag].push(nodeIdx);
    }
  }
  return nodes;
}

const FAQ_HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4']);
const FAQ_BLOCK_TAGS = new Set(['h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'dt', 'dd']);

/**
 * Strictly linear-time O(n), zero-false-positive FAQ extractor from rendered body HTML.
 * Path A: Explicit `<details><summary>Question</summary>Answer</details>` accordions.
 * Path B: Explicit FAQ heading section (`<h2>FAQ...</h2>`) with subheadings, `<p><strong>Q?</strong></p>`,
 *         numbered Q&A paragraphs, `<li>` Q&A items, or `<dl><dt>/<dd>`.
 */
export function extractFaqFromHtml(bodyHtml = '') {
  const html = String(bodyHtml || '');
  if (!html || html.length < 24 || !html.includes('<')) return [];

  const pairs = [];
  const seen = new Set();
  const pushPair = (qRaw, aRaw) => {
    if (pairs.length >= 25) return;
    const q = cleanStr(String(qRaw || '').replace(/^\d+[.)]\s*/, '').replace(/^Q:\s*/i, ''), 300);
    const a = cleanStr(String(aRaw || '').replace(/^A:\s*/i, ''), 1500);
    if (q.length < 6 || a.length < 8) return;
    const key = q.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ q, a });
  };

  // Path A: Native <details><summary>...</summary>...</details>
  const lower = html.toLowerCase();
  const detailsPairs = [];
  let dPos = 0;
  while (dPos < html.length && detailsPairs.length < 25) {
    const dStart = lower.indexOf('<details', dPos);
    if (dStart === -1) break;
    const dOpenEnd = html.indexOf('>', dStart + 8);
    if (dOpenEnd === -1) break;
    const dClose = lower.indexOf('</details>', dOpenEnd + 1);
    if (dClose === -1) break;
    dPos = dClose + 10;

    const inner = html.slice(dOpenEnd + 1, dClose);
    const innerLow = inner.toLowerCase();
    const sStart = innerLow.indexOf('<summary');
    if (sStart === -1) continue;
    const sOpenEnd = inner.indexOf('>', sStart + 8);
    if (sOpenEnd === -1) continue;
    const sClose = innerLow.indexOf('</summary>', sOpenEnd + 1);
    if (sClose === -1) continue;

    const q = stripHtmlTagsSimple(inner.slice(sOpenEnd + 1, sClose));
    const a = stripHtmlTagsSimple(inner.slice(sClose + 10));
    if (q.length >= 6 && a.length >= 8) {
      detailsPairs.push({ q, a });
    }
  }
  const hasFaqHeadingAnywhere = FAQ_HEADING_RE.test(stripHtmlTagsSimple(html));
  if (
    detailsPairs.length >= 2 ||
    (detailsPairs.length === 1 && (hasFaqHeadingAnywhere || /[?؟？]$/.test(detailsPairs[0].q)))
  ) {
    for (const dp of detailsPairs) pushPair(dp.q, dp.a);
    if (pairs.length) return pairs;
  }

  // Path B: Explicit FAQ heading section (linear O(n) scan — ReDoS-proof)
  const headingNodes = scanTagPairsLinearFaq(html, FAQ_HEADING_TAGS);
  let faqStartIdx = -1;
  let faqLevel = 2;
  let faqEndIdx = html.length;
  for (const hn of headingNodes) {
    if (hn.closeStart === -1) continue;
    const lvl = Number(hn.tag[1]);
    const txt = stripHtmlTagsSimple(html.slice(hn.contentStart, hn.closeStart));
    if (faqStartIdx === -1) {
      if (FAQ_HEADING_RE.test(txt)) {
        faqStartIdx = hn.closeEnd;
        faqLevel = lvl;
      }
    } else if (lvl <= faqLevel) {
      faqEndIdx = hn.openStart;
      break;
    }
  }

  if (faqStartIdx === -1) return pairs;
  let section = html.slice(faqStartIdx, faqEndIdx);
  // Stop before embedded recipe cards or comment sections if they appear after FAQ
  const recipeCardIdx = section.toLowerCase().indexOf('vyplo-recipe-card');
  if (recipeCardIdx !== -1) {
    const divStart = section.lastIndexOf('<div', recipeCardIdx);
    if (divStart !== -1) section = section.slice(0, divStart);
  }

  // Tokenize top-level blocks inside FAQ section in strictly O(n) linear time
  const blockNodes = scanTagPairsLinearFaq(section, FAQ_BLOCK_TAGS);
  const blocks = [];
  let blkCursor = 0;
  for (const bn of blockNodes) {
    if (blocks.length >= 120) break;
    if (bn.closeStart === -1 || bn.openStart < blkCursor) continue;
    const innerHtml = section.slice(bn.contentStart, bn.closeStart);
    blocks.push({ tag: bn.tag, html: innerHtml, text: stripHtmlTagsSimple(innerHtml) });
    blkCursor = bn.closeEnd;
  }

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b.text) continue;

    // B1: Sub-heading (h3/h4/h5/h6) + following p/li blocks
    if (b.tag.startsWith('h') && Number(b.tag[1]) > faqLevel) {
      const ansParts = [];
      let j = i + 1;
      while (j < blocks.length && !blocks[j].tag.startsWith('h') && blocks[j].tag !== 'dt') {
        if (blocks[j].text) ansParts.push(blocks[j].text);
        j++;
      }
      if (ansParts.length) {
        pushPair(b.text, ansParts.join(' '));
        i = j - 1;
      }
      continue;
    }

    // B4: <dt>Question</dt><dd>Answer</dd>
    if (b.tag === 'dt') {
      const ansParts = [];
      let j = i + 1;
      while (j < blocks.length && blocks[j].tag === 'dd') {
        if (blocks[j].text) ansParts.push(blocks[j].text);
        j++;
      }
      if (ansParts.length) {
        pushPair(b.text, ansParts.join(' '));
        i = j - 1;
      }
      continue;
    }

    // B2 & B3: <p> or <li> containing inline Q&A or question-only <p> followed by answer <p>
    if (b.tag === 'p' || b.tag === 'li') {
      const split = splitQuestionAnswerInline(b.html);
      if (split) {
        if (split.a.length >= 8) {
          pushPair(split.q, split.a);
        } else if (i + 1 < blocks.length && blocks[i + 1].tag === 'p') {
          const nextSplit = splitQuestionAnswerInline(blocks[i + 1].html);
          if (!nextSplit && blocks[i + 1].text.length >= 8) {
            pushPair(split.q, blocks[i + 1].text);
            i++;
          }
        }
      } else if (
        b.tag === 'p' &&
        b.text.length >= 8 &&
        b.text.length <= 260 &&
        /[?؟？]$/.test(b.text) &&
        i + 1 < blocks.length &&
        blocks[i + 1].tag === 'p' &&
        !/[?؟？]$/.test(blocks[i + 1].text)
      ) {
        pushPair(b.text, blocks[i + 1].text);
        i++;
      }
    }
  }

  return pairs;
}

function parseAndValidateCustomJson(raw) {
  if (!raw) return null;
  let parsed = null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const byteLen = new TextEncoder().encode(trimmed).byteLength;
    if (byteLen > CUSTOM_JSON_MAX_BYTES) return null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return null;
    }
  } else if (typeof raw === 'object' && !Array.isArray(raw)) {
    try {
      const serialized = JSON.stringify(raw);
      if (new TextEncoder().encode(serialized).byteLength > CUSTOM_JSON_MAX_BYTES) return null;
      parsed = JSON.parse(serialized);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const cleaned = sanitizeJsonLdValue(parsed, 0);
  if (!cleaned || !hasValidSchemaTypeField(cleaned)) return null;
  return cleaned;
}

function normalizeExtraSchemas(rawList) {
  if (!Array.isArray(rawList) || !rawList.length) return [];
  const out = [];
  let totalBytes = 0;
  for (const item of rawList.slice(0, EXTRA_SCHEMAS_MAX_ITEMS)) {
    const validated = parseAndValidateCustomJson(item);
    if (!validated) continue;
    const { ['@context']: _dropCtx, metadata: _dropMeta, ...rest } = validated;
    if (!hasValidSchemaTypeField(rest)) continue;
    const bytes = new TextEncoder().encode(JSON.stringify(rest)).byteLength;
    if (totalBytes + bytes > EXTRA_SCHEMAS_MAX_BYTES) break;
    totalBytes += bytes;
    out.push(rest);
  }
  return out;
}

/**
 * Safely serialize JSON-LD escaping `<`, U+2028, and U+2029 so it can never break out of <script>.
 */
export function safeSerializeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function parseFaqPairs(rawText) {
  const lines = parseLines(rawText, 30, 1200);
  const pairs = [];
  for (const line of lines) {
    const sep = line.indexOf('|');
    if (sep === -1) continue;
    const q = cleanStr(line.slice(0, sep), 300);
    const a = cleanStr(line.slice(sep + 1), 1000);
    if (q && a) pairs.push({ q, a });
  }
  return pairs;
}

export function normalizeSchemaPayload(schemaType, rawData) {
  const type = VALID_SCHEMA_TYPES.includes(schemaType) ? schemaType : 'Article';
  let data = {};
  if (typeof rawData === 'string') {
    try {
      const parsed = JSON.parse(rawData);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
    } catch {
      data = {};
    }
  } else if (rawData && typeof rawData === 'object' && !Array.isArray(rawData)) {
    data = rawData;
  }

  const normalized = {};
  if (type === 'Article' || type === 'BlogPosting') {
    if (data.author_name) normalized.author_name = cleanStr(data.author_name, 140);
    if (data.article_section) normalized.article_section = cleanStr(data.article_section, 120);
  } else if (type === 'FAQPage') {
    if (Array.isArray(data.faqs)) {
      const faqs = data.faqs
        .map((item) => ({ q: cleanStr(item?.q, 300), a: cleanStr(item?.a, 1000) }))
        .filter((item) => item.q && item.a)
        .slice(0, 30);
      normalized.faqs = faqs;
      normalized.faq_text = faqs.map((f) => `${f.q} | ${f.a}`).join('\n');
    } else {
      const faqText = cleanStr(data.faq_text, 15000);
      normalized.faq_text = faqText;
      normalized.faqs = parseFaqPairs(faqText);
    }
  } else if (type === 'Recipe') {
    normalized.prep_time = cleanStr(data.prep_time, 40);
    normalized.cook_time = cleanStr(data.cook_time, 40);
    normalized.total_time = cleanStr(data.total_time, 40);
    normalized.recipe_yield = cleanStr(data.recipe_yield, 80);
    normalized.author_name = cleanStr(data.author_name, 120);
    normalized.recipe_category = cleanStr(data.recipe_category, 120);
    normalized.recipe_cuisine = cleanStr(data.recipe_cuisine, 80);
    normalized.keywords = cleanStr(data.keywords, 300);
    normalized.ingredients_text = cleanStr(data.ingredients_text, 8000);
    normalized.steps_text = cleanStr(data.steps_text, 12000);
    const rawNut = data.nutrition && typeof data.nutrition === 'object' && !Array.isArray(data.nutrition) ? data.nutrition : null;
    const nut = {};
    for (const nk of ['serving_size', 'calories', 'fat', 'saturated_fat', 'carbohydrates', 'fiber', 'sugar', 'protein', 'sodium', 'cholesterol']) {
      const val = cleanStr(rawNut?.[nk] ?? data[`nutrition_${nk}`] ?? '', 40);
      if (val) nut[nk] = val;
    }
    if (Object.keys(nut).length) normalized.nutrition = nut;
  } else if (type === 'HowTo') {
    normalized.total_time = cleanStr(data.total_time, 40);
    normalized.steps_text = cleanStr(data.steps_text, 12000);
  } else if (type === 'Product') {
    normalized.brand = cleanStr(data.brand, 120);
    normalized.sku = cleanStr(data.sku, 80);
    normalized.price = cleanNumericStr(data.price, 24);
    normalized.currency = cleanCurrency(data.currency) || (normalized.price ? 'USD' : '');
    const availKey = cleanStr(data.availability, 40);
    normalized.availability = VALID_AVAILABILITY_MAP[availKey] ? availKey : 'InStock';
    normalized.rating = cleanNumericStr(data.rating, 10);
    normalized.review_count = cleanNumericStr(data.review_count, 12);
  } else if (type === 'Event') {
    normalized.start_date = cleanStr(data.start_date, 40);
    normalized.end_date = cleanStr(data.end_date, 40);
    normalized.location_name = cleanStr(data.location_name, 160);
    normalized.location_address = cleanStr(data.location_address, 260);
    const statusKey = cleanStr(data.event_status, 40);
    normalized.event_status = VALID_EVENT_STATUS_MAP[statusKey] ? statusKey : 'EventScheduled';
    const modeKey = cleanStr(data.attendance_mode, 40);
    normalized.attendance_mode = VALID_ATTENDANCE_MODE_MAP[modeKey] ? modeKey : 'OfflineEventAttendanceMode';
    normalized.price = cleanNumericStr(data.price, 24);
    normalized.currency = cleanCurrency(data.currency) || (normalized.price ? 'USD' : '');
    normalized.offer_url = cleanUrl(data.offer_url, 500);
  } else if (type === 'Course') {
    normalized.provider = cleanStr(data.provider, 160);
    const mode = cleanStr(data.course_mode, 20).toLowerCase();
    normalized.course_mode = ['online', 'onsite', 'blended'].includes(mode) ? mode : 'online';
    normalized.duration = cleanStr(data.duration, 40);
    normalized.price = cleanNumericStr(data.price, 24);
    normalized.currency = cleanCurrency(data.currency) || (normalized.price ? 'USD' : '');
  } else if (type === 'Book') {
    normalized.author_name = cleanStr(data.author_name, 140);
    normalized.isbn = cleanStr(data.isbn, 32);
    normalized.publisher_name = cleanStr(data.publisher_name, 140);
    const fmt = cleanStr(data.book_format, 32);
    normalized.book_format = ['Hardcover', 'Paperback', 'EBook', 'AudiobookFormat'].includes(fmt) ? fmt : '';
    normalized.published_year = cleanStr(data.published_year, 12);
  } else if (type === 'Dataset') {
    normalized.creator = cleanStr(data.creator, 160);
    normalized.version = cleanStr(data.version, 40);
    normalized.license = cleanUrl(data.license, 500);
    normalized.distribution_url = cleanUrl(data.distribution_url, 500);
    normalized.keywords = cleanStr(data.keywords, 400);
  } else if (type === 'FactCheck') {
    normalized.claim_reviewed = cleanStr(data.claim_reviewed, 600);
    normalized.claim_author = cleanStr(data.claim_author, 160);
    normalized.rating_value = cleanNumericStr(data.rating_value, 10);
    normalized.rating_label = cleanStr(data.rating_label, 80);
    normalized.review_url = cleanUrl(data.review_url, 500);
  } else if (type === 'JobPosting') {
    normalized.company = cleanStr(data.company, 160);
    normalized.location = cleanStr(data.location, 160);
    const emp = cleanStr(data.employment_type, 32).toUpperCase();
    normalized.employment_type = ['FULL_TIME', 'PART_TIME', 'CONTRACTOR', 'TEMPORARY', 'INTERN', 'VOLUNTEER'].includes(emp)
      ? emp
      : 'FULL_TIME';
    normalized.salary = cleanNumericStr(data.salary, 24);
    normalized.salary_currency = cleanCurrency(data.salary_currency) || (normalized.salary ? 'USD' : '');
    const unit = cleanStr(data.salary_unit, 16).toUpperCase();
    normalized.salary_unit = ['YEAR', 'MONTH', 'WEEK', 'DAY', 'HOUR'].includes(unit) ? unit : 'YEAR';
    normalized.valid_through = cleanStr(data.valid_through, 40);
    normalized.remote = data.remote === true || cleanStr(data.remote, 10).toLowerCase() === 'yes' ? 'yes' : 'no';
  } else if (type === 'LocalBusiness') {
    normalized.business_name = cleanStr(data.business_name, 160);
    normalized.address = cleanStr(data.address, 260);
    normalized.phone = cleanStr(data.phone, 40);
    normalized.price_range = cleanStr(data.price_range, 20);
    normalized.opening_hours = cleanStr(data.opening_hours, 120);
    normalized.geo_lat = cleanNumericStr(data.geo_lat, 20);
    normalized.geo_lng = cleanNumericStr(data.geo_lng, 20);
  } else if (type === 'Person') {
    normalized.person_name = cleanStr(data.person_name, 140);
    normalized.job_title = cleanStr(data.job_title, 140);
    normalized.works_for = cleanStr(data.works_for, 160);
    const sameAsRaw = Array.isArray(data.same_as) ? data.same_as.join('\n') : data.same_as;
    const sameAsUrls = parseLines(sameAsRaw, 15, 500)
      .map((u) => cleanUrl(u, 500))
      .filter((u) => /^https?:\/\//i.test(u));
    normalized.same_as = sameAsUrls.join('\n');
    normalized.email = cleanStr(data.email, 160);
  } else if (type === 'Review') {
    const validItemTypes = ['Product', 'Book', 'Movie', 'SoftwareApplication', 'LocalBusiness', 'Course', 'Organization', 'Thing'];
    const rawItemType = cleanStr(data.item_type ?? data.item_reviewed_type, 40);
    normalized.item_name = cleanStr(data.item_name ?? data.item_reviewed_name, 200);
    normalized.item_type = validItemTypes.includes(rawItemType) ? rawItemType : 'Product';
    normalized.rating_value = cleanNumericStr(data.rating_value ?? data.rating, 10);
    normalized.author_name = cleanStr(data.author_name, 140);
    normalized.review_body = cleanStr(data.review_body, 4000);
  } else if (type === 'SoftwareApplication') {
    normalized.os = cleanStr(data.os, 120);
    normalized.category = cleanStr(data.category, 100);
    normalized.software_version = cleanStr(data.software_version, 40);
    normalized.price = cleanNumericStr(data.price, 24);
    normalized.currency = cleanCurrency(data.currency) || (normalized.price ? 'USD' : '');
    normalized.rating = cleanNumericStr(data.rating, 10);
    normalized.review_count = cleanNumericStr(data.review_count, 12);
  } else if (type === 'VideoObject') {
    normalized.video_url = cleanUrl(data.video_url, 800);
    normalized.embed_url = cleanUrl(data.embed_url, 800);
    normalized.duration = cleanStr(data.duration, 40);
    normalized.upload_date = cleanStr(data.upload_date, 40);
    normalized.thumbnail_url = cleanUrl(data.thumbnail_url, 800);
  } else if (type === 'Custom') {
    const validated = parseAndValidateCustomJson(data.custom_json);
    normalized.custom_json = validated ? safeSerializeJsonLd(validated) : '';
  }

  if (Array.isArray(data.extra_schemas) && data.extra_schemas.length) {
    const extras = normalizeExtraSchemas(data.extra_schemas);
    if (extras.length) normalized.extra_schemas = extras;
  }
  if (data.disable_auto_faq === true || data.disable_auto_faq === '1' || data.disable_auto_faq === 'true') {
    normalized.disable_auto_faq = true;
  }

  return {
    schema_type: type,
    schema_data: normalized,
    schema_data_json: safeSerializeJsonLd(normalized),
  };
}

export function parseSchemaDataJson(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return sanitizeJsonLdValue(raw, 0) || {};
  }
  try {
    const parsed = JSON.parse(String(raw));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return sanitizeJsonLdValue(parsed, 0) || {};
    }
    return {};
  } catch {
    return {};
  }
}

function buildAggregateRating(ratingStr, reviewCountStr) {
  const rv = Number(ratingStr);
  if (!ratingStr || !Number.isFinite(rv) || rv <= 0) return null;
  const rc = Number(reviewCountStr);
  return {
    '@type': 'AggregateRating',
    ratingValue: rv,
    bestRating: 5,
    worstRating: 1,
    reviewCount: Number.isFinite(rc) && rc >= 1 ? Math.round(rc) : 1,
  };
}

export function toIso8601Duration(raw) {
  const s = cleanStr(raw, 60);
  if (!s) return '';
  if (
    /^P(?:\d+Y)?(?:\d+M)?(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+S)?)?$/i.test(s) &&
    /\d/.test(s) &&
    !/T$/i.test(s)
  ) {
    return s.toUpperCase();
  }
  let hours = 0;
  let mins = 0;
  let secs = 0;
  const hrMatch = s.match(/(\d+)\s*(?:h|hr|hrs|hour|hours|heure|heures)\b/i);
  const minMatch = s.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/i);
  const secMatch = s.match(/(\d+)\s*(?:s|sec|secs|second|seconds|seconde|secondes)\b/i);
  if (hrMatch) hours = Number(hrMatch[1]);
  if (minMatch) mins = Number(minMatch[1]);
  if (secMatch) secs = Number(secMatch[1]);
  const isBareNum = !hrMatch && !minMatch && !secMatch && /^\d+$/.test(s);
  if (isBareNum) mins = Number(s);
  if (!hrMatch && !minMatch && !secMatch && !isBareNum) return '';
  if (hours <= 0 && mins <= 0 && secs <= 0) return 'PT0M';
  return `PT${hours > 0 ? `${hours}H` : ''}${mins > 0 ? `${mins}M` : ''}${secs > 0 ? `${secs}S` : ''}`;
}

function parseIsoSeconds(iso) {
  const m = String(iso || '').match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return 0;
  return (
    Number(m[1] || 0) * 86400 +
    Number(m[2] || 0) * 3600 +
    Number(m[3] || 0) * 60 +
    Number(m[4] || 0)
  );
}

function sumIsoDurations(a, b) {
  const totalSec = parseIsoSeconds(a) + parseIsoSeconds(b);
  if (totalSec <= 0) return '';
  const d = Math.floor(totalSec / 86400);
  const remAfterDays = totalSec % 86400;
  const h = Math.floor(remAfterDays / 3600);
  const m = Math.floor((remAfterDays % 3600) / 60);
  const s = remAfterDays % 60;
  const datePart = d > 0 ? `${d}D` : '';
  const timePart = h > 0 || m > 0 || s > 0 ? `T${h > 0 ? `${h}H` : ''}${m > 0 ? `${m}M` : ''}${s > 0 ? `${s}S` : ''}` : '';
  return `P${datePart}${timePart}`;
}

function resolveAbsoluteUrl(rawUrl, cleanSiteUrl) {
  const s = cleanUrl(rawUrl, 1000);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (cleanSiteUrl && s.startsWith('/')) return `${cleanSiteUrl}${s}`;
  return s;
}

function collectSiteSameAs(seoPro = null, siteConfig = null) {
  const urls = [];
  const seen = new Set();
  const push = (raw) => {
    const u = cleanUrl(raw, 500);
    if (!u || !/^https?:\/\//i.test(u)) return;
    const key = u.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    urls.push(u);
  };
  const localSameAs = seoPro?.local_seo?.same_as;
  if (Array.isArray(localSameAs)) {
    for (const u of localSameAs.slice(0, 15)) push(u);
  }
  const customSocial = siteConfig?.social_links_custom;
  if (Array.isArray(customSocial)) {
    for (const item of customSocial.slice(0, 15)) push(item?.url);
  }
  const socialObj = siteConfig?.social_links;
  if (socialObj && typeof socialObj === 'object') {
    for (const val of Object.values(socialObj)) push(val);
  }
  return urls.slice(0, 15);
}

function buildOrganizationNode({ siteUrl = '', siteName = 'Vyplo', siteLogo = '', homeUrl = '', seoPro = null, siteConfig = null } = {}) {
  const cleanSiteUrl = String(siteUrl || '').replace(/\/+$/, '');
  const cleanHomeUrl = String(homeUrl || '').trim() || `${cleanSiteUrl}/`;
  const orgId = `${cleanSiteUrl}/#organization`;
  const local = seoPro?.local_seo && typeof seoPro.local_seo === 'object' ? seoPro.local_seo : null;
  const localEnabled = Boolean(seoPro?.modules?.local_seo && local);
  const rawType = localEnabled && ['Organization', 'Person', 'LocalBusiness'].includes(local.entity_type)
    ? local.entity_type
    : 'Organization';
  const resolvedName = cleanStr((localEnabled && local.name) || siteName || siteConfig?.site_name || 'Vyplo', 140);
  const rawLogo = (localEnabled && local.logo_url) || siteLogo || siteConfig?.site_logo || '';
  const absLogo = resolveAbsoluteUrl(rawLogo, cleanSiteUrl);

  const node = {
    '@type': rawType,
    '@id': orgId,
    name: resolvedName,
    url: cleanHomeUrl,
  };
  if (absLogo) {
    node.logo = {
      '@type': 'ImageObject',
      '@id': `${cleanSiteUrl}/#logo`,
      url: absLogo,
      contentUrl: absLogo,
      caption: resolvedName,
    };
    node.image = { '@id': `${cleanSiteUrl}/#logo` };
  }
  if (localEnabled && local.phone) node.telephone = cleanStr(local.phone, 40);
  if (localEnabled && local.address) node.address = cleanStr(local.address, 260);
  const sameAs = collectSiteSameAs(seoPro, siteConfig);
  if (sameAs.length) node.sameAs = sameAs;
  return node;
}

const CREATIVE_WORK_TYPES_LOWER = new Set([
  'article',
  'blogposting',
  'newsarticle',
  'techarticle',
  'faqpage',
  'recipe',
  'howto',
  'course',
  'book',
  'dataset',
  'claimreview',
  'softwareapplication',
  'videoobject',
  'review',
  'creativework',
  'webpage',
  'itempage',
  'collectionpage',
]);

function buildWebSiteNode({
  siteUrl = '',
  siteName = 'Vyplo',
  homeUrl = '',
  lang = 'en',
  searchUrl = '',
  orgId = '',
  websiteId = '',
  includeSearchAction = true,
} = {}) {
  const cleanSiteUrl = String(siteUrl || '').replace(/\/+$/, '');
  const cleanHomeUrl = String(homeUrl || '').trim() || `${cleanSiteUrl}/`;
  const resolvedOrgId = orgId || `${cleanSiteUrl}/#organization`;
  const resolvedWebsiteId = websiteId || `${cleanSiteUrl}/#website`;
  const cleanSearch = String(searchUrl || '').trim() || (includeSearchAction ? `${cleanHomeUrl.replace(/\/+$/, '')}/search` : '');
  const node = {
    '@type': 'WebSite',
    '@id': resolvedWebsiteId,
    url: cleanHomeUrl,
    name: cleanStr(siteName, 140),
    inLanguage: lang,
    publisher: { '@id': resolvedOrgId },
  };
  if (includeSearchAction && cleanSearch) {
    node.potentialAction = {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${cleanSearch}?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    };
  }
  return node;
}

function buildBreadcrumbNode(pageUrl, items = [], cleanSiteUrl = '') {
  const list = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || !it.name) continue;
    const absItem = resolveAbsoluteUrl(it.item || '', cleanSiteUrl) || pageUrl;
    list.push({
      '@type': 'ListItem',
      position: list.length + 1,
      name: cleanStr(it.name, 160),
      item: absItem,
    });
  }
  return {
    '@type': 'BreadcrumbList',
    '@id': `${pageUrl}#breadcrumb`,
    itemListElement: list,
  };
}

function getNodeTypesLower(node) {
  if (!node || typeof node !== 'object') return [];
  const t = node['@type'];
  if (typeof t === 'string') return [t.trim().toLowerCase()];
  if (Array.isArray(t)) return t.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  return [];
}

function countWords(text = '') {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  const parts = clean.split(/\s+/).filter(Boolean);
  return parts.length;
}

/**
 * Universal `@graph` JSON-LD builder for ALL non-entry public routes:
 * Home, Category/Tag Archive, Collection Archive/Item, Standalone Form, Search, and Static Pages.
 */
export function buildPageGraphJsonLd({
  pageType = 'WebPage',
  siteUrl = '',
  siteName = 'Vyplo',
  siteLogo = '',
  homeUrl = '',
  lang = 'en',
  url = '',
  title = '',
  description = '',
  breadcrumbs = null,
  searchUrl = '',
  seoPro = null,
  siteConfig = null,
  image = '',
} = {}) {
  const cleanSiteUrl = String(siteUrl || '').replace(/\/+$/, '');
  const cleanHomeUrl = String(homeUrl || '').trim() || `${cleanSiteUrl}/`;
  const pageUrl = String(url || '').trim() || cleanHomeUrl;
  const orgId = `${cleanSiteUrl}/#organization`;
  const websiteId = `${cleanSiteUrl}/#website`;
  const pageId = `${pageUrl}#webpage`;
  const breadcrumbId = `${pageUrl}#breadcrumb`;
  const validPageTypes = ['WebPage', 'CollectionPage', 'SearchResultsPage', 'ContactPage', 'AboutPage', 'ItemPage'];
  const resolvedPageType = validPageTypes.includes(pageType) ? pageType : 'WebPage';
  const resolvedTitle = cleanStr(title || siteName, 240);
  const resolvedDesc = cleanStr(description || '', 500);
  const absImg = resolveAbsoluteUrl(image, cleanSiteUrl);

  const orgNode = buildOrganizationNode({ siteUrl: cleanSiteUrl, siteName, siteLogo, homeUrl: cleanHomeUrl, seoPro, siteConfig });
  const siteMode = String(siteConfig?.site_mode || 'fullstack').toLowerCase();
  const includeSearchAction = siteMode === 'fullstack' || Boolean(String(searchUrl || '').trim());
  const webSiteNode = buildWebSiteNode({
    siteUrl: cleanSiteUrl,
    siteName,
    homeUrl: cleanHomeUrl,
    lang,
    searchUrl,
    includeSearchAction,
  });

  const crumbItems =
    Array.isArray(breadcrumbs) && breadcrumbs.length
      ? breadcrumbs
      : pageUrl.replace(/\/+$/, '') === cleanHomeUrl.replace(/\/+$/, '')
      ? [{ name: siteName, item: cleanHomeUrl }]
      : [
          { name: siteName, item: cleanHomeUrl },
          { name: resolvedTitle, item: pageUrl },
        ];
  const breadcrumbNode = buildBreadcrumbNode(pageUrl, crumbItems, cleanSiteUrl);

  const webPageNode = {
    '@type': resolvedPageType,
    '@id': pageId,
    url: pageUrl,
    name: resolvedTitle,
    inLanguage: lang,
    isPartOf: { '@id': websiteId },
    about: { '@id': orgId },
    breadcrumb: { '@id': breadcrumbId },
    ...(resolvedDesc ? { description: resolvedDesc } : {}),
    ...(absImg ? { primaryImageOfPage: { '@type': 'ImageObject', url: absImg } } : {}),
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [orgNode, webSiteNode, webPageNode, breadcrumbNode],
  };
}

export function buildEntryJsonLd(
  entry,
  {
    siteUrl = '',
    siteName = 'Vyplo',
    siteLogo = '',
    lang = 'en',
    canonicalUrl = '',
    homeUrl = '',
    searchUrl = '',
    authorName = '',
    authorUrl = '',
    categoryName = '',
    categoryUrl = '',
    keywords = '',
    includeGraph = false,
    seoPro = null,
    siteConfig = null,
    autoDetectFaq,
  } = {}
) {
  if (!entry) return null;
  const type = VALID_SCHEMA_TYPES.includes(entry.schema_type)
    ? entry.schema_type
    : entry.post_type === 'post'
    ? 'BlogPosting'
    : 'Article';
  const data = parseSchemaDataJson(entry.schema_data_json);
  const cleanSiteUrl = String(siteUrl || '').replace(/\/+$/, '');
  const url = String(canonicalUrl || '').trim() || `${cleanSiteUrl}/${lang}/${encodeURIComponent(entry.slug || '')}`;
  const headline = cleanStr(entry.seo_title || entry.title, 240);
  const description = cleanStr(entry.seo_description || entry.summary, 500);
  const image = entry.featured_key ? `${cleanSiteUrl}/media/${encodeMediaUrlPath(entry.featured_key)}` : undefined;
  const resolvedAuthor = cleanStr(data.author_name || authorName || entry.author_name || '', 120);
  const resolvedAuthorUrl = resolveAbsoluteUrl(authorUrl || '', cleanSiteUrl);
  const authorObj = resolvedAuthor
    ? { '@type': 'Person', name: resolvedAuthor, ...(resolvedAuthorUrl ? { url: resolvedAuthorUrl } : {}) }
    : undefined;
  const cleanHomeUrl = String(homeUrl || '').trim() || `${cleanSiteUrl}/`;
  const orgId = `${cleanSiteUrl}/#organization`;
  const websiteId = `${cleanSiteUrl}/#website`;
  const pageId = `${url}#webpage`;
  const breadcrumbId = `${url}#breadcrumb`;
  const datePublished = toIso8601Date(entry.published_at) || undefined;
  const dateModified = toIso8601Date(entry.updated_at) || datePublished || undefined;
  const plainBody = entry.body_text ? String(entry.body_text) : stripHtmlTagsSimple(entry.body_html || '');
  const wordCount = countWords(plainBody);
  const allowAutoFaq =
    autoDetectFaq !== undefined
      ? Boolean(autoDetectFaq)
      : seoPro?.auto_detect_faq !== false;
  const extraSchemas = Array.isArray(data.extra_schemas) ? normalizeExtraSchemas(data.extra_schemas) : [];

  const appendExtrasAndAutoFaq = (graph, existingTypesSet) => {
    const cleanCtx = {
      title: entry.title || headline,
      seoTitle: headline,
      description,
      excerpt: cleanStr(entry.summary || '', 400),
      authorName: resolvedAuthor,
      siteName: cleanStr(siteName, 140),
      siteDescription: cleanStr(siteConfig?.tagline || '', 300),
      url,
      datePublished: datePublished || '',
      dateModified: dateModified || '',
    };

    for (let idx = 0; idx < extraSchemas.length; idx++) {
      const cleaned = cleanImportedSchemaNode(extraSchemas[idx], cleanCtx, 0);
      if (!cleaned || !hasValidSchemaTypeField(cleaned)) continue;
      const types = getNodeTypesLower(cleaned);
      if (types.some((t) => ['organization', 'website', 'webpage', 'breadcrumblist'].includes(t))) continue;
      if (types.some((t) => existingTypesSet.has(t))) continue;
      const primaryTypeSlug = (types[0] || `extra-${idx + 1}`).replace(/[^a-z0-9_-]/g, '');
      const isCwExtra = types.some((t) => CREATIVE_WORK_TYPES_LOWER.has(t));
      const node = {
        ...cleaned,
        '@id': cleaned['@id'] || `${url}#${primaryTypeSlug}${idx ? `-${idx + 1}` : ''}`,
        ...(isCwExtra ? { isPartOf: cleaned.isPartOf || { '@id': pageId } } : {}),
      };
      graph.push(node);
      for (const t of types) existingTypesSet.add(t);
    }

    if (allowAutoFaq && !data.disable_auto_faq && !existingTypesSet.has('faqpage') && entry.body_html) {
      const detectedFaqs = extractFaqFromHtml(entry.body_html);
      if (detectedFaqs.length) {
        graph.push({
          '@type': 'FAQPage',
          '@id': `${url}#faq`,
          isPartOf: { '@id': pageId },
          mainEntity: detectedFaqs.map((f) => ({
            '@type': 'Question',
            name: f.q,
            acceptedAnswer: {
              '@type': 'Answer',
              text: f.a,
            },
          })),
        });
        existingTypesSet.add('faqpage');
      }
    }
  };

  const wrapGraph = (primaryNode, preExistingGraphNodes = null) => {
    if (!includeGraph || (!primaryNode && !preExistingGraphNodes)) return primaryNode;

    const siteMode = String(siteConfig?.site_mode || 'fullstack').toLowerCase();
    const includeSearchAction = siteMode === 'fullstack' || Boolean(String(searchUrl || '').trim());
    const orgNode = buildOrganizationNode({ siteUrl: cleanSiteUrl, siteName, siteLogo, homeUrl: cleanHomeUrl, seoPro, siteConfig });
    const crumbItems = [{ name: siteName, item: cleanHomeUrl }];
    if (categoryName && categoryUrl) {
      crumbItems.push({ name: categoryName, item: categoryUrl });
    }
    crumbItems.push({ name: headline, item: url });
    const breadcrumbNode = buildBreadcrumbNode(url, crumbItems, cleanSiteUrl);

    if (Array.isArray(preExistingGraphNodes)) {
      const cleanCtx = {
        title: entry.title || headline,
        seoTitle: headline,
        description,
        excerpt: cleanStr(entry.summary || '', 400),
        authorName: resolvedAuthor,
        siteName: cleanStr(siteName, 140),
        url,
        datePublished: datePublished || '',
        dateModified: dateModified || '',
      };
      const cleanedNodes = preExistingGraphNodes
        .map((n) => cleanImportedSchemaNode(n, cleanCtx, 0))
        .filter((n) => n && hasValidSchemaTypeField(n));
      const existingTypes = new Set();
      let resolvedOrgId = orgId;
      let resolvedWebsiteId = websiteId;
      let resolvedPageId = pageId;
      let resolvedBreadcrumbId = breadcrumbId;
      for (const n of cleanedNodes) {
        const ts = getNodeTypesLower(n);
        for (const t of ts) existingTypes.add(t);
        if (ts.includes('organization') || ts.includes('localbusiness')) {
          if (n['@id']) resolvedOrgId = n['@id'];
          else n['@id'] = resolvedOrgId;
        }
        if (ts.includes('website')) {
          if (n['@id']) resolvedWebsiteId = n['@id'];
          else n['@id'] = resolvedWebsiteId;
        }
        if (ts.includes('webpage')) {
          if (n['@id']) resolvedPageId = n['@id'];
          else n['@id'] = resolvedPageId;
        }
        if (ts.includes('breadcrumblist')) {
          if (n['@id']) resolvedBreadcrumbId = n['@id'];
          else n['@id'] = resolvedBreadcrumbId;
        }
      }
      const webSiteNode = buildWebSiteNode({
        siteUrl: cleanSiteUrl,
        siteName,
        homeUrl: cleanHomeUrl,
        lang,
        searchUrl,
        orgId: resolvedOrgId,
        websiteId: resolvedWebsiteId,
        includeSearchAction,
      });
      const webPageNode = {
        '@type': 'WebPage',
        '@id': resolvedPageId,
        url,
        name: headline,
        inLanguage: lang,
        isPartOf: { '@id': resolvedWebsiteId },
        about: { '@id': resolvedOrgId },
        breadcrumb: { '@id': resolvedBreadcrumbId },
        ...(description ? { description } : {}),
        ...(datePublished ? { datePublished } : {}),
        ...(dateModified ? { dateModified } : {}),
        ...(image ? { primaryImageOfPage: { '@type': 'ImageObject', url: image } } : {}),
      };
      const graph = [];
      if (!existingTypes.has('organization') && !existingTypes.has('localbusiness')) {
        graph.push(orgNode);
        existingTypes.add('organization');
      }
      if (!existingTypes.has('website')) {
        graph.push(webSiteNode);
        existingTypes.add('website');
      }
      if (!existingTypes.has('webpage')) {
        graph.push(webPageNode);
        existingTypes.add('webpage');
      }
      if (!existingTypes.has('breadcrumblist')) {
        graph.push(breadcrumbNode);
        existingTypes.add('breadcrumblist');
      }
      for (const n of cleanedNodes) graph.push(n);
      appendExtrasAndAutoFaq(graph, existingTypes);
      return { '@context': 'https://schema.org', '@graph': graph };
    }

    const webSiteNode = buildWebSiteNode({
      siteUrl: cleanSiteUrl,
      siteName,
      homeUrl: cleanHomeUrl,
      lang,
      searchUrl,
      orgId,
      websiteId,
      includeSearchAction,
    });
    const webPageNode = {
      '@type': 'WebPage',
      '@id': pageId,
      url,
      name: headline,
      inLanguage: lang,
      isPartOf: { '@id': websiteId },
      about: { '@id': orgId },
      breadcrumb: { '@id': breadcrumbId },
      ...(description ? { description } : {}),
      ...(datePublished ? { datePublished } : {}),
      ...(dateModified ? { dateModified } : {}),
      ...(image ? { primaryImageOfPage: { '@type': 'ImageObject', url: image } } : {}),
    };

    const { ['@context']: _dropCtx, ...primaryClean } = primaryNode;
    const primaryTypes = getNodeTypesLower(primaryClean);
    const isAlreadyArticle = primaryTypes.some((t) => ['article', 'blogposting', 'newsarticle', 'techarticle'].includes(t));
    const isPrimaryCreativeWork = primaryTypes.some((t) => CREATIVE_WORK_TYPES_LOWER.has(t));
    const graph = [orgNode, webSiteNode, webPageNode, breadcrumbNode];
    const existingTypes = new Set(['organization', 'website', 'webpage', 'breadcrumblist']);

    let articleNodeId = '';
    if (entry.post_type === 'post' && !isAlreadyArticle) {
      articleNodeId = `${url}#article`;
      const companionArticle = {
        '@type': 'Article',
        '@id': articleNodeId,
        isPartOf: { '@id': pageId },
        mainEntityOfPage: { '@id': pageId },
        headline,
        ...(description ? { description } : {}),
        ...(datePublished ? { datePublished } : {}),
        ...(dateModified ? { dateModified } : {}),
        ...(image ? { image: [image] } : {}),
        ...(authorObj ? { author: authorObj } : {}),
        ...(wordCount > 0 ? { wordCount } : {}),
        ...(categoryName ? { articleSection: cleanStr(categoryName, 120) } : {}),
        ...(keywords ? { keywords: cleanStr(keywords, 300) } : {}),
        publisher: { '@id': orgId },
        inLanguage: lang,
      };
      graph.push(companionArticle);
      existingTypes.add('article');
    }

    const typeSlug = (primaryTypes[0] || type.toLowerCase()).replace(/[^a-z0-9_-]/g, '');
    primaryClean['@id'] = primaryClean['@id'] || `${url}#${typeSlug}`;
    if (isPrimaryCreativeWork) {
      primaryClean.isPartOf = primaryClean.isPartOf || { '@id': articleNodeId || pageId };
      primaryClean.mainEntityOfPage = primaryClean.mainEntityOfPage?.['@id'] === pageId
        ? primaryClean.mainEntityOfPage
        : { '@id': pageId };
      const hasExplicitBookPub = type === 'Book' && Boolean(data.publisher_name);
      const hasExplicitCustomPub = type === 'Custom' && Boolean(primaryClean.publisher);
      if (!hasExplicitBookPub && !hasExplicitCustomPub) {
        primaryClean.publisher = { '@id': orgId };
      }
    } else if (!webPageNode.mainEntity) {
      webPageNode.mainEntity = { '@id': primaryClean['@id'] };
    }
    if (isAlreadyArticle && wordCount > 0 && !primaryClean.wordCount) {
      primaryClean.wordCount = wordCount;
    }
    graph.push(primaryClean);
    for (const t of primaryTypes) existingTypes.add(t);

    appendExtrasAndAutoFaq(graph, existingTypes);

    return {
      '@context': 'https://schema.org',
      '@graph': graph,
    };
  };

  if (type === 'Custom') {
    const validated = parseAndValidateCustomJson(data.custom_json);
    if (!validated) return null;
    if (Array.isArray(validated['@graph'])) {
      if (includeGraph) {
        return wrapGraph(null, validated['@graph']);
      }
      return {
        '@context': typeof validated['@context'] === 'string' && validated['@context'].trim()
          ? validated['@context'].trim()
          : 'https://schema.org',
        ...validated,
      };
    }
    const cleanCtx = {
      title: entry.title || headline,
      seoTitle: headline,
      description,
      excerpt: cleanStr(entry.summary || '', 400),
      authorName: resolvedAuthor,
      siteName: cleanStr(siteName, 140),
      url,
      datePublished: datePublished || '',
      dateModified: dateModified || '',
    };
    const cleanedCustom = cleanImportedSchemaNode(validated, cleanCtx, 0) || validated;
    return wrapGraph({
      '@context': typeof cleanedCustom['@context'] === 'string' && cleanedCustom['@context'].trim()
        ? cleanedCustom['@context'].trim()
        : 'https://schema.org',
      ...cleanedCustom,
    });
  }

  const thingBase = {
    '@context': 'https://schema.org',
    '@type': type,
    url,
  };
  if (image) thingBase.image = [image];

  const cwBase = {
    ...thingBase,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    inLanguage: lang,
    publisher: { '@type': 'Organization', name: cleanStr(siteName, 120) },
  };
  if (datePublished) cwBase.datePublished = datePublished;
  if (dateModified) cwBase.dateModified = dateModified;

  if (type === 'FAQPage') {
    let faqs = Array.isArray(data.faqs) && data.faqs.length ? data.faqs : parseFaqPairs(data.faq_text);
    if (!faqs.length && allowAutoFaq && !data.disable_auto_faq && entry.body_html) {
      faqs = extractFaqFromHtml(entry.body_html);
    }
    if (!faqs.length && includeGraph) {
      const fallbackArticle = {
        ...cwBase,
        '@type': entry.post_type === 'post' ? 'BlogPosting' : 'Article',
        headline,
        description,
      };
      if (authorObj) fallbackArticle.author = authorObj;
      if (wordCount > 0) fallbackArticle.wordCount = wordCount;
      if (categoryName) fallbackArticle.articleSection = cleanStr(categoryName, 120);
      if (keywords) fallbackArticle.keywords = cleanStr(keywords, 300);
      return wrapGraph(fallbackArticle);
    }
    const faqNode = {
      ...cwBase,
      name: headline,
      description,
    };
    if (faqs.length) {
      faqNode.mainEntity = faqs.map((f) => ({
        '@type': 'Question',
        name: cleanStr(f.q, 300),
        acceptedAnswer: {
          '@type': 'Answer',
          text: cleanStr(f.a, 1000),
        },
      }));
    }
    return wrapGraph(faqNode);
  }

  if (type === 'Recipe') {
    const ingredients = parseLines(data.ingredients_text, 40, 240);
    const steps = parseLines(data.steps_text, 40, 600);
    const prepIso = toIso8601Duration(data.prep_time);
    const cookIso = toIso8601Duration(data.cook_time);
    const totalIso = toIso8601Duration(data.total_time) || sumIsoDurations(prepIso, cookIso);
    const recipeCat = cleanStr(data.recipe_category || categoryName || '', 120);
    const recipeKeywords = cleanStr(data.keywords || keywords || '', 300);
    const recipe = {
      ...cwBase,
      name: headline,
      description,
    };
    if (authorObj) recipe.author = authorObj;
    if (prepIso) recipe.prepTime = prepIso;
    if (cookIso) recipe.cookTime = cookIso;
    if (totalIso) recipe.totalTime = totalIso;
    if (data.recipe_yield) recipe.recipeYield = cleanStr(data.recipe_yield, 80);
    if (recipeCat) recipe.recipeCategory = recipeCat;
    if (data.recipe_cuisine) recipe.recipeCuisine = cleanStr(data.recipe_cuisine, 80);
    if (recipeKeywords) recipe.keywords = recipeKeywords;
    if (ingredients.length) recipe.recipeIngredient = ingredients;
    if (steps.length) {
      recipe.recipeInstructions = steps.map((text, idx) => ({
        '@type': 'HowToStep',
        position: idx + 1,
        text,
      }));
    }
    if (data.nutrition && typeof data.nutrition === 'object' && !Array.isArray(data.nutrition)) {
      const fmtUnit = (val, unit) => {
        const s = cleanStr(val, 40);
        if (!s) return '';
        return /^\d+(?:[.,]\d+)?$/.test(s) ? `${s} ${unit}` : s;
      };
      const nutNode = { '@type': 'NutritionInformation' };
      const ss = cleanStr(data.nutrition.serving_size, 40);
      const cal = fmtUnit(data.nutrition.calories, 'calories');
      const fat = fmtUnit(data.nutrition.fat, 'g');
      const sfat = fmtUnit(data.nutrition.saturated_fat, 'g');
      const carb = fmtUnit(data.nutrition.carbohydrates, 'g');
      const fib = fmtUnit(data.nutrition.fiber, 'g');
      const sug = fmtUnit(data.nutrition.sugar, 'g');
      const prot = fmtUnit(data.nutrition.protein, 'g');
      const sod = fmtUnit(data.nutrition.sodium, 'mg');
      const chol = fmtUnit(data.nutrition.cholesterol, 'mg');
      if (ss) nutNode.servingSize = ss;
      if (cal) nutNode.calories = cal;
      if (fat) nutNode.fatContent = fat;
      if (sfat) nutNode.saturatedFatContent = sfat;
      if (carb) nutNode.carbohydrateContent = carb;
      if (fib) nutNode.fiberContent = fib;
      if (sug) nutNode.sugarContent = sug;
      if (prot) nutNode.proteinContent = prot;
      if (sod) nutNode.sodiumContent = sod;
      if (chol) nutNode.cholesterolContent = chol;
      if (Object.keys(nutNode).length > 1) recipe.nutrition = nutNode;
    }
    return wrapGraph(recipe);
  }

  if (type === 'HowTo') {
    const steps = parseLines(data.steps_text, 40, 600);
    const howTo = {
      ...cwBase,
      name: headline,
      description,
    };
    const totalIso = toIso8601Duration(data.total_time);
    if (totalIso) howTo.totalTime = totalIso;
    if (steps.length) {
      howTo.step = steps.map((text, idx) => ({
        '@type': 'HowToStep',
        position: idx + 1,
        text,
      }));
    }
    return wrapGraph(howTo);
  }

  if (type === 'Product') {
    const product = {
      ...thingBase,
      name: headline,
      description,
    };
    if (data.brand) product.brand = { '@type': 'Brand', name: cleanStr(data.brand, 120) };
    if (data.sku) product.sku = cleanStr(data.sku, 80);
    const price = cleanNumericStr(data.price, 24);
    if (price) {
      const availKey = cleanStr(data.availability, 40);
      product.offers = {
        '@type': 'Offer',
        url,
        price,
        priceCurrency: cleanCurrency(data.currency) || 'USD',
        availability: VALID_AVAILABILITY_MAP[availKey] || 'https://schema.org/InStock',
      };
    }
    const agg = buildAggregateRating(data.rating, data.review_count);
    if (agg) product.aggregateRating = agg;
    return wrapGraph(product);
  }

  if (type === 'Event') {
    const ev = {
      ...thingBase,
      inLanguage: lang,
      name: headline,
      description,
    };
    const startIso = toIso8601Date(data.start_date);
    const endIso = toIso8601Date(data.end_date);
    if (startIso) ev.startDate = startIso;
    if (endIso) ev.endDate = endIso;
    if (data.event_status && VALID_EVENT_STATUS_MAP[data.event_status]) {
      ev.eventStatus = VALID_EVENT_STATUS_MAP[data.event_status];
    }
    if (data.attendance_mode && VALID_ATTENDANCE_MODE_MAP[data.attendance_mode]) {
      ev.eventAttendanceMode = VALID_ATTENDANCE_MODE_MAP[data.attendance_mode];
    }
    if (data.location_name || data.location_address) {
      ev.location = {
        '@type': 'Place',
        name: cleanStr(data.location_name || data.location_address, 160),
        ...(data.location_address ? { address: cleanStr(data.location_address, 260) } : {}),
      };
    }
    const price = cleanNumericStr(data.price, 24);
    const offerUrl = cleanUrl(data.offer_url, 500) || url;
    if (price) {
      ev.offers = {
        '@type': 'Offer',
        url: offerUrl,
        price,
        priceCurrency: cleanCurrency(data.currency) || 'USD',
        availability: 'https://schema.org/InStock',
      };
    }
    return wrapGraph(ev);
  }

  if (type === 'Course') {
    const course = {
      ...cwBase,
      name: headline,
      description,
    };
    if (data.provider) {
      course.provider = { '@type': 'Organization', name: cleanStr(data.provider, 160) };
    }
    const workloadIso = toIso8601Duration(data.duration);
    if (data.course_mode || workloadIso) {
      course.hasCourseInstance = {
        '@type': 'CourseInstance',
        courseMode: cleanStr(data.course_mode || 'online', 20),
        ...(workloadIso ? { courseWorkload: workloadIso } : {}),
      };
    }
    const price = cleanNumericStr(data.price, 24);
    if (price) {
      course.offers = {
        '@type': 'Offer',
        category: Number(price) === 0 ? 'Free' : 'Paid',
        price,
        priceCurrency: cleanCurrency(data.currency) || 'USD',
      };
    }
    return wrapGraph(course);
  }

  if (type === 'Book') {
    const book = {
      ...cwBase,
      name: headline,
      description,
    };
    if (data.author_name) book.author = { '@type': 'Person', name: cleanStr(data.author_name, 140) };
    if (data.isbn) book.isbn = cleanStr(data.isbn, 32);
    if (data.publisher_name) book.publisher = { '@type': 'Organization', name: cleanStr(data.publisher_name, 140) };
    if (data.book_format) book.bookFormat = `https://schema.org/${cleanStr(data.book_format, 32)}`;
    const pubYear = cleanStr(data.published_year, 12);
    if (pubYear) {
      const yearIso = /^\d{4}$/.test(pubYear) ? pubYear : toIso8601Date(pubYear);
      if (yearIso) book.datePublished = yearIso;
    }
    return wrapGraph(book);
  }

  if (type === 'Dataset') {
    const ds = {
      ...cwBase,
      name: headline,
      description,
    };
    if (data.creator) ds.creator = { '@type': 'Organization', name: cleanStr(data.creator, 160) };
    if (data.version) ds.version = cleanStr(data.version, 40);
    const lic = cleanUrl(data.license, 500);
    if (lic) ds.license = lic;
    const distUrl = cleanUrl(data.distribution_url, 500);
    if (distUrl) {
      ds.distribution = { '@type': 'DataDownload', contentUrl: distUrl };
    }
    if (data.keywords) {
      const kws = String(data.keywords).split(',').map((k) => cleanStr(k, 60)).filter(Boolean).slice(0, 20);
      if (kws.length) ds.keywords = kws;
    }
    return wrapGraph(ds);
  }

  if (type === 'FactCheck') {
    const claimReview = {
      ...cwBase,
      '@type': 'ClaimReview',
      claimReviewed: cleanStr(data.claim_reviewed || headline, 600),
      author: { '@type': 'Organization', name: cleanStr(siteName, 120) },
    };
    const claimReviewUrl = cleanUrl(data.review_url, 500);
    if (data.claim_author || claimReviewUrl) {
      claimReview.itemReviewed = {
        '@type': 'Claim',
        ...(data.claim_author ? { author: { '@type': 'Organization', name: cleanStr(data.claim_author, 160) } } : {}),
        ...(claimReviewUrl ? { appearance: { '@type': 'CreativeWork', url: claimReviewUrl } } : {}),
      };
    }
    if (data.rating_value || data.rating_label) {
      const rv = Number(data.rating_value);
      claimReview.reviewRating = {
        '@type': 'Rating',
        ...(Number.isFinite(rv) && rv >= 1 && rv <= 5 ? { ratingValue: rv, bestRating: 5, worstRating: 1 } : {}),
        alternateName: cleanStr(data.rating_label || 'Reviewed', 80),
      };
    }
    return wrapGraph(claimReview);
  }

  if (type === 'JobPosting') {
    const job = {
      ...thingBase,
      title: headline,
      description,
    };
    if (datePublished) job.datePosted = datePublished;
    if (data.company) {
      job.hiringOrganization = { '@type': 'Organization', name: cleanStr(data.company, 160) };
    }
    if (data.employment_type) job.employmentType = cleanStr(data.employment_type, 32);
    const validThroughIso = toIso8601Date(data.valid_through);
    if (validThroughIso) job.validThrough = validThroughIso;
    if (data.remote === 'yes') {
      job.jobLocationType = 'TELECOMMUTE';
    }
    if (data.location) {
      job.jobLocation = {
        '@type': 'Place',
        address: { '@type': 'PostalAddress', addressLocality: cleanStr(data.location, 160) },
      };
    }
    const salary = cleanNumericStr(data.salary, 24);
    if (salary) {
      job.baseSalary = {
        '@type': 'MonetaryAmount',
        currency: cleanCurrency(data.salary_currency) || 'USD',
        value: {
          '@type': 'QuantitativeValue',
          value: Number(salary),
          unitText: cleanStr(data.salary_unit || 'YEAR', 16),
        },
      };
    }
    return wrapGraph(job);
  }

  if (type === 'LocalBusiness') {
    const biz = {
      ...thingBase,
      name: cleanStr(data.business_name || headline, 160),
      description,
    };
    if (data.address) biz.address = cleanStr(data.address, 260);
    if (data.phone) biz.telephone = cleanStr(data.phone, 40);
    if (data.price_range) biz.priceRange = cleanStr(data.price_range, 20);
    if (data.opening_hours) biz.openingHours = cleanStr(data.opening_hours, 120);
    const lat = cleanNumericStr(data.geo_lat, 20);
    const lng = cleanNumericStr(data.geo_lng, 20);
    if (lat && lng) {
      biz.geo = { '@type': 'GeoCoordinates', latitude: Number(lat), longitude: Number(lng) };
    }
    return wrapGraph(biz);
  }

  if (type === 'Person') {
    const person = {
      ...thingBase,
      name: cleanStr(data.person_name || headline, 140),
      description,
    };
    if (data.job_title) person.jobTitle = cleanStr(data.job_title, 140);
    if (data.works_for) person.worksFor = { '@type': 'Organization', name: cleanStr(data.works_for, 160) };
    if (data.email) person.email = cleanStr(data.email, 160);
    const sameAsUrls = parseLines(data.same_as, 15, 500)
      .map((u) => cleanUrl(u, 500))
      .filter((u) => /^https?:\/\//i.test(u));
    if (sameAsUrls.length) person.sameAs = sameAsUrls;
    return wrapGraph(person);
  }

  if (type === 'Review') {
    const validItemTypes = ['Product', 'Book', 'Movie', 'SoftwareApplication', 'LocalBusiness', 'Course', 'Organization', 'Thing'];
    const rawItemType = cleanStr(data.item_type ?? data.item_reviewed_type, 40);
    const rev = {
      ...cwBase,
      name: headline,
      description,
      itemReviewed: {
        '@type': validItemTypes.includes(rawItemType) ? rawItemType : 'Product',
        name: cleanStr(data.item_name || data.item_reviewed_name || headline, 200),
      },
    };
    const rv = Number(data.rating_value ?? data.rating);
    if (Number.isFinite(rv) && rv >= 1 && rv <= 5) {
      rev.reviewRating = {
        '@type': 'Rating',
        ratingValue: rv,
        bestRating: 5,
        worstRating: 1,
      };
    }
    const revAuthor = cleanStr(data.author_name || '', 140)
      ? { '@type': 'Person', name: cleanStr(data.author_name, 140) }
      : authorObj;
    if (revAuthor) rev.author = revAuthor;
    const revBody = cleanStr(data.review_body || description, 4000);
    if (revBody) rev.reviewBody = revBody;
    return wrapGraph(rev);
  }

  if (type === 'SoftwareApplication') {
    const app = {
      ...cwBase,
      name: headline,
      description,
    };
    if (data.os) app.operatingSystem = cleanStr(data.os, 120);
    if (data.category) app.applicationCategory = cleanStr(data.category, 100);
    if (data.software_version) app.softwareVersion = cleanStr(data.software_version, 40);
    const price = cleanNumericStr(data.price, 24);
    if (price) {
      app.offers = {
        '@type': 'Offer',
        price,
        priceCurrency: cleanCurrency(data.currency) || 'USD',
      };
    }
    const agg = buildAggregateRating(data.rating, data.review_count);
    if (agg) app.aggregateRating = agg;
    return wrapGraph(app);
  }

  if (type === 'VideoObject') {
    const vid = {
      ...cwBase,
      name: headline,
      description,
    };
    const contentUrl = cleanUrl(data.video_url, 800);
    const embedUrl = cleanUrl(data.embed_url, 800);
    const thumbUrl = cleanUrl(data.thumbnail_url, 800) || image;
    if (contentUrl) vid.contentUrl = contentUrl;
    if (embedUrl) vid.embedUrl = embedUrl;
    const vidDurationIso = toIso8601Duration(data.duration);
    if (vidDurationIso) vid.duration = vidDurationIso;
    const uploadIso = toIso8601Date(data.upload_date) || datePublished;
    if (uploadIso) vid.uploadDate = uploadIso;
    if (thumbUrl) vid.thumbnailUrl = [thumbUrl];
    return wrapGraph(vid);
  }

  const article = {
    ...cwBase,
    headline,
    description,
  };
  if (authorObj) article.author = authorObj;
  if (wordCount > 0) article.wordCount = wordCount;
  if (data.article_section || categoryName) article.articleSection = cleanStr(data.article_section || categoryName, 120);
  if (keywords) article.keywords = cleanStr(keywords, 300);
  return wrapGraph(article);
}
