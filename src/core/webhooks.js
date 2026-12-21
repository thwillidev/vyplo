/**
 * Vyplo Outgoing Webhooks (on publish, update, media upload)
 * Uses Web Crypto HMAC-SHA256 for signed webhook payloads.
 */

import { getSetting } from './site-config.js';
import { safeFetchExternal } from './security.js';
import { decryptSecret } from './auth-security.js';

async function signPayload(secret, bodyStr) {
  if (!secret) return '';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(bodyStr));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const WEBHOOK_EVENTS = [
  'content.created',
  'content.updated',
  'content.published',
  'content.deleted',
  'comment.created',
  'form.submitted',
  'lead.created',
  'media.uploaded',
];

const EVENT_ALIAS_GROUPS = [
  ['content.created', 'post.created'],
  ['content.updated', 'post.updated', 'content.saved'],
  ['content.published', 'post.published'],
  ['content.deleted', 'post.deleted'],
  ['comment.created'],
  ['lead.created', 'form.submitted'],
  ['media.uploaded'],
];

const EVENT_ALIAS_MAP = new Map();
for (const group of EVENT_ALIAS_GROUPS) {
  const set = new Set(group);
  for (const name of group) EVENT_ALIAS_MAP.set(name, set);
}

function getEventEquivalents(name) {
  const clean = String(name || '').trim().toLowerCase();
  return EVENT_ALIAS_MAP.get(clean) || new Set(clean ? [clean] : []);
}

export const WEBHOOK_PRESETS = [
  { id: 'vercel-isr', name: 'Vercel On-Demand Revalidate / Deploy Hook', events: ['content.published', 'content.updated', 'content.deleted'], urlPlaceholder: 'https://api.vercel.com/v1/integrations/deploy/...' },
  { id: 'netlify-build', name: 'Netlify Build Hook', events: ['content.published', 'content.updated', 'content.deleted'], urlPlaceholder: 'https://api.netlify.com/build_hooks/...' },
  { id: 'cf-pages', name: 'Cloudflare Pages Deploy Hook', events: ['content.published', 'content.updated', 'content.deleted'], urlPlaceholder: 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/...' },
  { id: 'n8n-zapier', name: 'n8n / Zapier / Make Automation', events: ['content.published', 'lead.created', 'comment.created'], urlPlaceholder: 'https://hooks.zapier.com/hooks/catch/...' },
];

function matchesWebhookEvent(hook, eventName, data) {
  if (!hook?.enabled || !Array.isArray(hook.events)) return false;
  const incomingEquiv = getEventEquivalents(eventName);
  const evMatch = hook.events.some((rawEv) => {
    const ev = String(rawEv || '').trim().toLowerCase();
    if (!ev) return false;
    if (ev === '*') return true;
    if (incomingEquiv.has(ev)) return true;
    if (ev.endsWith('.*')) {
      const prefix = ev.slice(0, -1);
      for (const candidate of incomingEquiv) {
        if (candidate.startsWith(prefix)) return true;
      }
    }
    return false;
  });
  if (!evMatch) return false;
  if (hook.collection && hook.collection !== '*') {
    const dataCol = String(data?.collection || data?.post_type || '').trim().toLowerCase();
    if (!dataCol || dataCol !== String(hook.collection).trim().toLowerCase()) return false;
  }
  return true;
}

export async function dispatchWebhooks(ctx, eventName, data) {
  const hooks = (await getSetting(ctx, 'webhooks')) || [];
  if (!Array.isArray(hooks) || !hooks.length) return;
  const matching = hooks.filter((h) => matchesWebhookEvent(h, eventName, data));
  if (!matching.length) return;

  const tsSec = String(Math.floor(Date.now() / 1000));
  const bodyStr = JSON.stringify({
    event: eventName,
    timestamp: new Date().toISOString(),
    site_url: ctx.siteUrl,
    data,
  });

  const deliver = Promise.allSettled(
    matching.map(async (hook) => {
      let rawSecret = '';
      if (hook.secret_enc) {
        if (!ctx?.secrets?.sessionSecret) {
          console.error('[Vyplo webhook] Missing SESSION_SECRET for encrypted webhook secret; skipping delivery fail-closed.');
          return;
        }
        rawSecret =
          (await decryptSecret(hook.secret_enc, ctx.secrets.sessionSecret, {
            purpose: 'webhook',
            aad: `webhook:${hook.id || hook.url}`,
          })) || '';
        if (!rawSecret) {
          console.error('[Vyplo webhook] Failed to decrypt webhook secret; skipping unsigned delivery fail-closed.');
          return;
        }
      } else if (hook.secret) {
        rawSecret = String(hook.secret);
      }
      const sig = await signPayload(rawSecret, bodyStr);
      const headers = {
        'Content-Type': 'application/json',
        'X-Vyplo-Event': eventName,
        'X-Vyplo-Timestamp': tsSec,
      };
      if (sig) headers['X-Vyplo-Signature'] = `sha256=${sig}`;
      let res = null;
      try {
        res = await safeFetchExternal(hook.url, {
          method: 'POST',
          headers,
          body: bodyStr,
          timeoutMs: 8000,
          maxRedirects: 0,
          readBody: false,
          requireHttps: true,
        });
      } finally {
        try { await res?.response?.body?.cancel(); } catch {}
      }
    })
  );

  if (ctx.executionCtx && typeof ctx.executionCtx.waitUntil === 'function') {
    ctx.executionCtx.waitUntil(deliver);
  } else {
    await deliver;
  }
}
