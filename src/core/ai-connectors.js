/**
 * Vyplo AI & LLM Connectors + In-Editor AI Assistant
 * Supports Cloudflare Workers AI, Gemini, OpenAI, Anthropic, Groq, OpenRouter, DeepSeek, Qwen, Kimi, GLM, and Ollama.
 */

import { getSetting } from './site-config.js';
import { safeFetchExternal } from './security.js';
import { decryptSecret } from './auth-security.js';

const MAX_AI_RESPONSE_BYTES = 2 * 1024 * 1024;

async function readBoundedAiJson(res, maxBytes = MAX_AI_RESPONSE_BYTES) {
  const declaredLen = Number(res.headers?.get?.('content-length') || 0);
  if (declaredLen > maxBytes) {
    try { await res.body?.cancel(); } catch {}
    throw new Error(`AI provider response exceeds ${maxBytes} bytes limit`);
  }
  let rawBytes;
  if (!res.body || typeof res.body.getReader !== 'function') {
    rawBytes = new Uint8Array(await res.arrayBuffer());
    if (rawBytes.byteLength > maxBytes) {
      throw new Error(`AI provider response exceeds ${maxBytes} bytes limit`);
    }
  } else {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new Error(`AI provider response exceeds ${maxBytes} bytes limit`);
      }
      chunks.push(value);
    }
    rawBytes = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      rawBytes.set(c, offset);
      offset += c.byteLength;
    }
  }
  const text = new TextDecoder().decode(rawBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`AI provider returned non-JSON response (${res.status})`);
  }
}

async function resolveStoredAiKey(saved, field, secret, envFallback = '') {
  const encField = `${field}_enc`;
  if (saved[encField]) {
    if (!secret) return '';
    const dec = await decryptSecret(saved[encField], secret, { purpose: 'ai', aad: `setting:ai_connectors:${field}` });
    return dec || '';
  }
  return saved[field] || envFallback || '';
}

export async function getAiConfig(ctx) {
  const saved = (await getSetting(ctx, 'ai_connectors')) || {};
  const secret = ctx?.secrets?.sessionSecret || '';
  return {
    active_provider: saved.active_provider || 'workers-ai',
    gemini_key: await resolveStoredAiKey(saved, 'gemini_key', secret, ctx.secrets.geminiApiKey),
    gemini_model: saved.gemini_model || 'gemini-2.5-flash',
    openai_key: await resolveStoredAiKey(saved, 'openai_key', secret, ctx.secrets.openaiApiKey),
    openai_model: saved.openai_model || 'gpt-4o-mini',
    anthropic_key: await resolveStoredAiKey(saved, 'anthropic_key', secret, ctx.secrets.anthropicApiKey),
    anthropic_model: saved.anthropic_model || 'claude-3-5-sonnet-latest',
    groq_key: await resolveStoredAiKey(saved, 'groq_key', secret),
    groq_model: saved.groq_model || 'llama-3.3-70b-versatile',
    openrouter_key: await resolveStoredAiKey(saved, 'openrouter_key', secret),
    openrouter_model: saved.openrouter_model || 'google/gemini-2.5-flash',
    deepseek_key: await resolveStoredAiKey(saved, 'deepseek_key', secret),
    deepseek_model: saved.deepseek_model || 'deepseek-chat',
    qwen_key: await resolveStoredAiKey(saved, 'qwen_key', secret),
    qwen_model: saved.qwen_model || 'qwen-plus',
    kimi_key: await resolveStoredAiKey(saved, 'kimi_key', secret),
    kimi_model: saved.kimi_model || 'moonshot-v1-8k',
    glm_key: await resolveStoredAiKey(saved, 'glm_key', secret),
    glm_model: saved.glm_model || 'glm-4-plus',
    custom_url: saved.custom_url || '',
    custom_key: await resolveStoredAiKey(saved, 'custom_key', secret),
    custom_model: saved.custom_model || '',
    ollama_url: saved.ollama_url || 'http://localhost:11434',
    ollama_model: saved.ollama_model || 'llama3.2',
  };
}

export async function runAiPrompt(ctx, { systemPrompt, userPrompt, providerOverride = null, jsonMode = false }) {
  const cfg = await getAiConfig(ctx);
  let provider = providerOverride || cfg.active_provider || 'workers-ai';

  if (provider === 'workers-ai' && !ctx.ai) {
    const fallbackOrder = [
      ['gemini', cfg.gemini_key],
      ['openai', cfg.openai_key],
      ['anthropic', cfg.anthropic_key],
      ['groq', cfg.groq_key],
      ['openrouter', cfg.openrouter_key],
      ['deepseek', cfg.deepseek_key],
      ['qwen', cfg.qwen_key],
      ['kimi', cfg.kimi_key],
      ['glm', cfg.glm_key],
      ['custom', cfg.custom_url && cfg.custom_key],
    ];
    const hit = fallbackOrder.find(([, key]) => Boolean(key));
    if (hit) {
      provider = hit[0];
    } else {
      throw new Error('No AI provider configured for local/Node.js mode. Add an API key (Gemini, OpenAI, DeepSeek, etc.) in AI & Connectors -> LLMs & AI Keys.');
    }
  }

  if (provider === 'workers-ai') {
    if (!ctx.ai) throw new Error('Cloudflare Workers AI binding (env.AI) is not available in this environment.');
    const res = await ctx.ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 4096,
    });
    return res?.response || JSON.stringify(res);
  }

  if (provider === 'gemini') {
    if (!cfg.gemini_key) throw new Error('Gemini API key is not configured.');
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.gemini_model)}:generateContent`,
      {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.gemini_key,
        },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: jsonMode ? { responseMimeType: 'application/json' } : undefined,
        }),
      }
    );
    const data = await readBoundedAiJson(res);
    if (!res.ok || data.error) throw new Error(`Gemini request failed (${res.status})`);
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  const openaiCompatible = {
    openai: { url: 'https://api.openai.com/v1/chat/completions', key: cfg.openai_key, model: cfg.openai_model },
    groq: { url: 'https://api.groq.com/openai/v1/chat/completions', key: cfg.groq_key, model: cfg.groq_model },
    openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', key: cfg.openrouter_key, model: cfg.openrouter_model },
    deepseek: { url: 'https://api.deepseek.com/chat/completions', key: cfg.deepseek_key, model: cfg.deepseek_model },
    qwen: { url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions', key: cfg.qwen_key, model: cfg.qwen_model },
    kimi: { url: 'https://api.moonshot.cn/v1/chat/completions', key: cfg.kimi_key, model: cfg.kimi_model },
    glm: { url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', key: cfg.glm_key, model: cfg.glm_model },
    custom: { url: cfg.custom_url, key: cfg.custom_key, model: cfg.custom_model },
  };

  if (openaiCompatible[provider]) {
    const ep = openaiCompatible[provider];
    if (!ep.url || !ep.key) throw new Error(`${provider} endpoint/API key is not configured.`);
    const reqInit = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.key}`,
      },
      body: JSON.stringify({
        model: ep.model,
        response_format: jsonMode ? { type: 'json_object' } : undefined,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    };
    let data;
    let statusCode = 200;
    if (provider === 'custom') {
      const { response, bytes } = await safeFetchExternal(ep.url, { ...reqInit, maxBytes: MAX_AI_RESPONSE_BYTES, timeoutMs: 30000, maxRedirects: 0, requireHttps: true });
      statusCode = response?.status || 502;
      data = JSON.parse(new TextDecoder().decode(bytes));
    } else {
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(30000) : undefined;
      const res = await fetch(ep.url, { ...reqInit, redirect: 'manual', signal });
      statusCode = res.status;
      data = await readBoundedAiJson(res);
    }
    if (statusCode >= 400 || data.error) throw new Error(`${provider} request failed (${statusCode})`);
    return data?.choices?.[0]?.message?.content || '';
  }

  if (provider === 'anthropic') {
    if (!cfg.anthropic_key) throw new Error('Anthropic API key is not configured.');
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(30000) : undefined;
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      redirect: 'manual',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.anthropic_key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: cfg.anthropic_model,
        max_tokens: 4096,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });
    const data = await readBoundedAiJson(res);
    if (!res.ok || data.error) throw new Error(`Anthropic request failed (${res.status})`);
    return data?.content?.[0]?.text || '';
  }

  if (provider === 'ollama') {
    let baseParsed;
    try {
      baseParsed = new URL(String(cfg.ollama_url || '').trim());
    } catch {
      throw new Error('Invalid Ollama URL');
    }
    if (baseParsed.username || baseParsed.password || baseParsed.search || baseParsed.hash) {
      throw new Error('Invalid Ollama URL: credentials, query, and fragments are not allowed');
    }
    const baseClean = `${baseParsed.origin}${baseParsed.pathname.replace(/\/+$/, '')}`;
    const targetUrl = `${baseClean}/api/chat`;
    const bodyStr = JSON.stringify({
      model: cfg.ollama_model,
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(baseParsed.hostname.toLowerCase());
    const allowLocal =
      (ctx.allowLocalOllama === true || (ctx.platform === 'node' && ctx.env?.ALLOW_LOCAL_OLLAMA === '1')) &&
      isLoopback;
    let data;
    if (allowLocal) {
      if (baseParsed.protocol !== 'http:' && baseParsed.protocol !== 'https:') throw new Error('Invalid Ollama URL');
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(30000) : undefined;
      const res = await fetch(targetUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr, redirect: 'manual', signal });
      data = await readBoundedAiJson(res);
      if (!res.ok || data.error) throw new Error(`Ollama request failed (${res.status})`);
    } else {
      const { response, bytes } = await safeFetchExternal(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
        maxBytes: MAX_AI_RESPONSE_BYTES,
        timeoutMs: 30000,
        maxRedirects: 0,
        requireHttps: true,
      });
      data = JSON.parse(new TextDecoder().decode(bytes));
      if (!response?.ok || data.error) throw new Error(`Ollama request failed (${response?.status || 502})`);
    }
    return data?.message?.content || '';
  }

  throw new Error(`Unsupported AI provider: ${provider}`);
}

export async function runEditorAiAssist(ctx, { action, lang, title, bodyText }) {
  const sys = `You are an expert editorial and SEO assistant for Vyplo. Respond in language "${lang}".`;
  if (action === 'seo') {
    const raw = await runAiPrompt(ctx, {
      systemPrompt: sys + ' Return ONLY valid JSON with keys: "seo_title" (<=65 chars), "seo_description" (120-155 chars), "focus_keyword".',
      userPrompt: `Title: ${title}\nContent: ${bodyText.slice(0, 3000)}`,
      jsonMode: true,
    });
    const clean = raw.replace(/^```json\s*|```$/g, '').trim();
    return JSON.parse(clean.slice(clean.indexOf('{'), clean.lastIndexOf('}') + 1));
  }
  if (action === 'summary') {
    const summary = await runAiPrompt(ctx, {
      systemPrompt: sys + ' Write a clear, concise 2-3 sentence encyclopedic summary.',
      userPrompt: `Title: ${title}\nContent: ${bodyText.slice(0, 3000)}`,
    });
    return { summary: summary.trim() };
  }
  if (action === 'outline') {
    const html = await runAiPrompt(ctx, {
      systemPrompt: sys + ' Generate a well-structured HTML article outline using <h2>, <h3>, and <p> tags only.',
      userPrompt: `Topic: ${title}`,
    });
    return { body_html: html.replace(/^```html\s*|```$/g, '').trim() };
  }
  if (action === 'improve') {
    const html = await runAiPrompt(ctx, {
      systemPrompt: sys + ' Polish and improve clarity, flow, and academic tone while preserving HTML tags and [1] citations. Return HTML only.',
      userPrompt: bodyText.slice(0, 5000),
    });
    return { body_html: html.replace(/^```html\s*|```$/g, '').trim() };
  }
  throw new Error('Unknown AI assist action');
}
