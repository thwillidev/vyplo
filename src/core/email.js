/**
 * Vyplo Lot 5B-bis — Optional Transactional Email Connector (Zero Dependencies)
 * Supports: none (disabled), resend, brevo, webhook (SSRF-guarded HTTPS).
 * Used optionally for Forgot Password reset links & Magic-Link sign-in.
 */

import { getSetting, setSetting } from './site-config.js';
import { assertSafeExternalUrl, safeFetchExternal } from './security.js';
import { decryptSecret, encryptSecret } from './auth-security.js';

export const EMAIL_PROVIDERS = ['none', 'resend', 'brevo', 'webhook'];

const DEFAULT_EMAIL_CONFIG = {
  provider: 'none',
  from_email: '',
  from_name: 'Vyplo',
  api_key: '',
  webhook_url: '',
};

export async function getEmailConfig(ctx) {
  const stored = await getSetting(ctx, 'email_config');
  const merged = { ...DEFAULT_EMAIL_CONFIG, ...(stored && typeof stored === 'object' ? stored : {}) };
  let apiKey = '';
  let hasCorruptKey = false;
  if (merged.api_key_enc) {
    if (ctx?.secrets?.sessionSecret) {
      apiKey =
        (await decryptSecret(merged.api_key_enc, ctx.secrets.sessionSecret, {
          purpose: 'email',
          aad: 'setting:email_config:api_key',
        })) || '';
    }
    if (!apiKey) hasCorruptKey = true;
  } else if (merged.api_key) {
    apiKey = String(merged.api_key);
  }
  return {
    provider: merged.provider,
    from_email: merged.from_email,
    from_name: merged.from_name,
    api_key: apiKey,
    has_corrupt_key: hasCorruptKey,
    webhook_url: merged.webhook_url,
  };
}

export function isEmailEnabled(cfg) {
  if (!cfg || cfg.provider === 'none' || cfg.has_corrupt_key) return false;
  if (!cfg.from_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cfg.from_email)) return false;
  if (cfg.provider === 'resend' || cfg.provider === 'brevo') return Boolean(cfg.api_key);
  if (cfg.provider === 'webhook') return Boolean(cfg.webhook_url);
  return false;
}

export async function saveEmailConfig(ctx, incoming = {}) {
  const rawExisting = await getSetting(ctx, 'email_config');
  const existing = rawExisting && typeof rawExisting === 'object' ? rawExisting : {};
  const provider = EMAIL_PROVIDERS.includes(incoming.provider) ? incoming.provider : 'none';
  const fromEmail = String(incoming.from_email || '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim().slice(0, 160);
  const fromName = String(incoming.from_name || 'Vyplo').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) || 'Vyplo';
  const rawKey = String(incoming.api_key || '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();
  const clearKey =
    incoming.clear_api_key === true ||
    incoming.clear_api_key === 1 ||
    incoming.clear_api_key === '1' ||
    incoming.clear_api_key === 'true';

  let webhookUrl = '';
  if (provider === 'webhook') {
    const rawUrl = String(incoming.webhook_url || '').trim();
    if (rawUrl) {
      if (rawUrl.length > 300) throw new Error('Webhook URL exceeds 300 characters');
      assertSafeExternalUrl(rawUrl, { requireHttps: true });
      webhookUrl = rawUrl;
    }
  } else {
    webhookUrl = typeof existing.webhook_url === 'string' ? existing.webhook_url : '';
  }

  let apiKeyEnc = '';
  let resolvedApiKey = '';
  if (clearKey) {
    apiKeyEnc = '';
    resolvedApiKey = '';
  } else if (rawKey) {
    if (!ctx?.secrets?.sessionSecret) {
      throw new Error('SESSION_SECRET is required to encrypt email API keys');
    }
    resolvedApiKey = rawKey.slice(0, 300);
    apiKeyEnc = await encryptSecret(resolvedApiKey, ctx.secrets.sessionSecret, {
      purpose: 'email',
      aad: 'setting:email_config:api_key',
    });
  } else if (existing.api_key_enc) {
    // Preserve existing encrypted ciphertext untouched so transient secret/key-rotation errors never wipe it
    apiKeyEnc = String(existing.api_key_enc);
    if (ctx?.secrets?.sessionSecret) {
      resolvedApiKey =
        (await decryptSecret(apiKeyEnc, ctx.secrets.sessionSecret, {
          purpose: 'email',
          aad: 'setting:email_config:api_key',
        })) || '';
    }
  } else if (existing.api_key) {
    if (!ctx?.secrets?.sessionSecret) {
      throw new Error('SESSION_SECRET is required to encrypt email API keys');
    }
    resolvedApiKey = String(existing.api_key).slice(0, 300);
    apiKeyEnc = await encryptSecret(resolvedApiKey, ctx.secrets.sessionSecret, {
      purpose: 'email',
      aad: 'setting:email_config:api_key',
    });
  }

  const stored = { provider, from_email: fromEmail, from_name: fromName, api_key_enc: apiKeyEnc, webhook_url: webhookUrl };
  await setSetting(ctx, 'email_config', stored);
  return {
    provider,
    from_email: fromEmail,
    from_name: fromName,
    api_key: resolvedApiKey,
    has_corrupt_key: Boolean(apiKeyEnc && !resolvedApiKey),
    webhook_url: webhookUrl,
  };
}

export async function sendTransactionalEmail(ctx, { to, subject, text, html, replyTo, reply_to }) {
  const cfg = await getEmailConfig(ctx);
  if (!isEmailEnabled(cfg)) {
    return { ok: false, error: 'Email connector is not configured.' };
  }
  const cleanTo = String(to || '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
    return { ok: false, error: 'Invalid recipient email.' };
  }
  const rawReply = String(replyTo ?? reply_to ?? '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim().slice(0, 160);
  const cleanReplyTo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawReply) ? rawReply : '';
  const cleanSubject = String(subject || '').replace(/[\r\n]/g, ' ').trim().slice(0, 180);

  const cleanKey = String(cfg.api_key || '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();

  try {
    if (cfg.provider === 'resend') {
      const payload = {
        from: `${cfg.from_name} <${cfg.from_email}>`,
        to: [cleanTo],
        subject: cleanSubject,
        text: String(text || ''),
        html: String(html || ''),
        ...(cleanReplyTo ? { reply_to: cleanReplyTo } : {}),
      };
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${cleanKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      try { await res.body?.cancel(); } catch {}
      if (!res.ok) return { ok: false, error: `Resend API error (${res.status})` };
      return { ok: true };
    }

    if (cfg.provider === 'brevo') {
      const textVal = String(text || '');
      const htmlVal = String(html || '');
      const hasText = textVal.trim().length > 0;
      const hasHtml = htmlVal.trim().length > 0;
      const payload = {
        sender: { name: cfg.from_name, email: cfg.from_email },
        to: [{ email: cleanTo }],
        subject: cleanSubject,
        ...(hasText ? { textContent: textVal } : {}),
        ...(hasHtml ? { htmlContent: htmlVal } : {}),
        ...(!hasText && !hasHtml ? { textContent: ' ' } : {}),
        ...(cleanReplyTo ? { replyTo: { email: cleanReplyTo } } : {}),
      };
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: {
          'api-key': cleanKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        try { await res.body?.cancel(); } catch {}
        return { ok: false, error: `Brevo API error (${res.status})` };
      }
      try { await res.body?.cancel(); } catch {}
      return { ok: true };
    }

    if (cfg.provider === 'webhook') {
      assertSafeExternalUrl(cfg.webhook_url, { requireHttps: true });
      const headers = { 'Content-Type': 'application/json' };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;
      const { response } = await safeFetchExternal(cfg.webhook_url, {
        method: 'POST',
        headers,
        readBody: false,
        maxRedirects: 0,
        timeoutMs: 10000,
        requireHttps: true,
        body: JSON.stringify({
          from: { name: cfg.from_name, email: cfg.from_email },
          to: cleanTo,
          ...(cleanReplyTo ? { reply_to: cleanReplyTo } : {}),
          subject: cleanSubject,
          text: String(text || ''),
          html: String(html || ''),
        }),
      });
      try { await response?.body?.cancel(); } catch {}
      if (!response || !response.ok) return { ok: false, error: `Email webhook error (${response?.status || 'network'})` };
      return { ok: true };
    }
  } catch (err) {
    console.error('[Vyplo email] delivery error:', err?.message || err);
    return { ok: false, error: 'Email delivery failed' };
  }

  return { ok: false, error: 'Unsupported email provider.' };
}
