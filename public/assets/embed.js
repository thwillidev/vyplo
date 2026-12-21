/* Vyplo Universal Embed v3 (Zero Dependencies — Posts, Pages, Collections, Dynamic Forms, Comments, Analytics & Click-to-Edit) */
(() => {
  'use strict';
  const doc = document;
  const s = doc.currentScript || doc.querySelector('script[src*="/embed.js"][data-vyplo-site],script[src*="/embed.js"]');
  const parseOrigin = (raw) => {
    try {
      const u = new URL(String(raw || '').trim(), location.href);
      if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) return u.origin;
    } catch {}
    return '';
  };
  let origin = parseOrigin(s && s.getAttribute('data-vyplo-site'));
  if (!origin && s && s.src) origin = parseOrigin(s.src);
  origin = (origin || location.origin).replace(/\/+$/, '');
  const defLang = ((s && s.getAttribute('data-vyplo-lang')) || (doc.documentElement.lang || 'en').slice(0, 2)).toLowerCase() || 'en';
  const scriptPageId = s ? Number(s.getAttribute('data-vyplo-page-id') || 0) : 0;
  const analyticsDisabled = !!(s && (s.getAttribute('data-vyplo-analytics') || '').trim().toLowerCase() === 'false');
  const seoSyncDisabled = !!(s && (s.getAttribute('data-vyplo-sync-seo') || '').trim().toLowerCase() === 'false');
  const cache = Object.create(null);
  const editTargets = new Map();
  let formInstanceSeq = 0;
  let siteRuntimePromise = null;
  let pageviewSent = false;

  const safeUrl = (raw) => {
    const str = String(raw || '').trim();
    if (!str || /[\u0000-\u001f\u007f\\]/.test(str)) return '';
    if (str.startsWith('/') && !str.startsWith('//')) return origin + str;
    try {
      const u = new URL(str);
      if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) return u.toString();
    } catch {}
    return '';
  };

  const safeRedirectUrl = (raw) => {
    const str = String(raw || '').trim();
    if (!str || str.length > 500 || /[\r\n\u0000-\u001f\u007f\\]/.test(str)) return '';
    if (str.startsWith('/')) {
      if (str.startsWith('//') || str.includes('..')) return '';
      return str;
    }
    try {
      const u = new URL(str);
      if (u.protocol === 'https:' && !u.username && !u.password) return u.toString();
    } catch {}
    return '';
  };

  const SAFE_TAGS = new Set(['p','br','hr','div','span','h1','h2','h3','h4','h5','h6','strong','b','em','i','u','s','code','pre','blockquote','ul','ol','li','a','img','figure','figcaption','table','thead','tbody','tr','th','td']);
  const BAD_TARGETS = new Set(['script','style','svg','math','iframe','object','embed','template']);
  const sanitizeFragment = (html) => {
    const parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const frag = doc.createDocumentFragment();
    const walk = (src, dst) => {
      src.childNodes.forEach((n) => {
        if (n.nodeType === 3) { dst.appendChild(doc.createTextNode(n.nodeValue || '')); return; }
        if (n.nodeType !== 1) return;
        const tag = n.tagName.toLowerCase();
        if (!SAFE_TAGS.has(tag)) {
          if (!BAD_TARGETS.has(tag)) walk(n, dst);
          return;
        }
        const el = doc.createElement(tag);
        if (tag === 'a') {
          const href = safeUrl(n.getAttribute('href'));
          if (href) el.setAttribute('href', href);
          if (n.getAttribute('target') === '_blank') { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
        } else if (tag === 'img') {
          const srcUrl = safeUrl(n.getAttribute('src'));
          if (!srcUrl) return;
          el.setAttribute('src', srcUrl);
          el.setAttribute('alt', n.getAttribute('alt') || '');
          el.setAttribute('loading', 'lazy');
        }
        walk(n, el);
        dst.appendChild(el);
      });
    };
    walk(parsed.body, frag);
    return frag;
  };

  const getJson = (u, opts) => fetch(u, opts).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  const fetchOne = (slug, lang) => {
    const k = `1:${lang}:${slug}`;
    if (cache[k]) return cache[k];
    const q = `${encodeURIComponent(slug)}?lang=${encodeURIComponent(lang)}`;
    return (cache[k] = getJson(`${origin}/api/v1/posts/${q}`, { mode: 'cors' }).then((j) =>
      j && j.ok && j.data ? j.data : getJson(`${origin}/api/v1/pages/${q}`, { mode: 'cors' }).then((j2) => (j2 && j2.ok ? j2.data : null))
    ));
  };

  const fetchList = (type, lang, limit) => {
    const ep = type === 'pages' ? 'pages' : 'posts';
    const k = `l:${ep}:${lang}:${limit}`;
    if (cache[k]) return cache[k];
    return (cache[k] = getJson(`${origin}/api/v1/${ep}?lang=${encodeURIComponent(lang)}&limit=${limit}`, { mode: 'cors' }).then((j) =>
      j && j.ok && Array.isArray(j.data) ? j.data : []
    ));
  };

  const fetchCollection = (colSlug, limit, expand) => {
    const clean = String(colSlug || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]{1,48}$/.test(clean)) return Promise.resolve([]);
    const k = `c:${clean}:${limit}:${expand ? 1 : 0}`;
    if (cache[k]) return cache[k];
    const qs = `limit=${limit}${expand ? '&expand=1' : ''}`;
    return (cache[k] = getJson(`${origin}/api/v1/collections/${encodeURIComponent(clean)}?${qs}`, { mode: 'cors' }).then((j) =>
      j && j.ok && Array.isArray(j.data) ? j.data : []
    ));
  };

  const fetchForm = (slug) => {
    const clean = String(slug || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,63}$/.test(clean)) return Promise.resolve(null);
    const k = `f:${clean}`;
    if (cache[k]) return cache[k];
    return (cache[k] = getJson(`${origin}/api/forms/${encodeURIComponent(clean)}`, { mode: 'cors' }).then((j) => {
      if (!j || typeof j !== 'object') return null;
      if (j.ok && j.data && typeof j.data === 'object') return j.data;
      if (j.ok && j.form && typeof j.form === 'object') return j.form;
      if (Array.isArray(j.fields)) return j;
      return null;
    }));
  };

  const getSiteRuntime = () => {
    if (siteRuntimePromise) return siteRuntimePromise;
    siteRuntimePromise = getJson(`${origin}/api/v1/site?lang=${encodeURIComponent(defLang)}`, { mode: 'cors' })
      .then((j) => (j && j.ok && j.data && typeof j.data === 'object' ? j.data : null))
      .catch(() => null);
    return siteRuntimePromise;
  };

  const isAdminPreview = () => {
    try {
      if (window.self !== window.top) return true;
      const p = (location && location.pathname) || '/';
      if (p === '/admin' || p.startsWith('/admin/')) return true;
      const qs = new URLSearchParams((location && location.search) || '');
      if (qs.get('vyplo_noadminbar') === '1' || qs.get('preview') === '1' || qs.get('preview') === 'true') return true;
    } catch {
      return true;
    }
    return false;
  };

  const applySpaSeoSafeguard = (site) => {
    if (seoSyncDisabled || !site || !doc.head) return;
    const metas = Array.from(doc.head.querySelectorAll('meta[name]'));
    if (site.seo && site.seo.allow_indexing === false) {
      const targetContent = (typeof site.seo.robots_meta === 'string' && site.seo.robots_meta.trim()) || 'noindex, nofollow';
      const robotMetas = metas.filter((m) => (m.getAttribute('name') || '').trim().toLowerCase() === 'robots');
      if (robotMetas.length) {
        robotMetas.forEach((m) => {
          const cur = String(m.getAttribute('content') || '');
          if (!/\bnoindex\b/i.test(cur) || /\bindex\b/i.test(cur)) {
            m.setAttribute('content', targetContent);
          }
        });
      } else {
        const m = doc.createElement('meta');
        m.setAttribute('name', 'robots');
        m.setAttribute('content', targetContent);
        doc.head.appendChild(m);
      }
    }
    const gsc = site.analytics && typeof site.analytics.gsc_verification === 'string' ? site.analytics.gsc_verification.trim() : '';
    if (/^[a-zA-Z0-9_-]{8,128}$/.test(gsc)) {
      const hasGsc = metas.some((m) => (m.getAttribute('name') || '').trim().toLowerCase() === 'google-site-verification');
      if (!hasGsc) {
        const m = doc.createElement('meta');
        m.setAttribute('name', 'google-site-verification');
        m.setAttribute('content', gsc);
        doc.head.appendChild(m);
      }
    }
  };

  const sendPageviewBeacon = (site) => {
    if (pageviewSent || analyticsDisabled || isAdminPreview()) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.webdriver) return;
    } catch {}
    if (!site || site.enable_internal_analytics !== true) return;
    pageviewSent = true;
    try {
      fetch(`${origin}/api/v1/events/pageview`, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: (window.location && window.location.pathname) || '/',
          lang: defLang,
          referrer: doc.referrer || '',
        }),
      }).catch(() => {});
    } catch {}
  };

  const runSiteRuntime = () => {
    let isBot = false;
    try { isBot = typeof navigator !== 'undefined' && Boolean(navigator.webdriver); } catch {}
    if ((analyticsDisabled || isBot || isAdminPreview()) && seoSyncDisabled) return;
    getSiteRuntime().then((site) => {
      if (!site) return;
      applySpaSeoSafeguard(site);
      sendPageviewBeacon(site);
    });
  };

  const fetchComments = (target, lang) => {
    const raw = String(target || '').trim();
    if (!raw || raw.length > 200 || /[\u0000-\u001f\u007f]/.test(raw)) return Promise.resolve(null);
    const isId = /^\d+$/.test(raw);
    let qs;
    if (isId) {
      const cid = Number(raw);
      if (!Number.isSafeInteger(cid) || cid <= 0) return Promise.resolve(null);
      qs = `content_id=${cid}`;
    } else {
      qs = `slug=${encodeURIComponent(raw)}&lang=${encodeURIComponent(lang || defLang)}`;
    }
    const k = `cm:${qs}`;
    if (cache[k]) return cache[k];
    return (cache[k] = getJson(`${origin}/api/comments?${qs}`, { mode: 'cors' }).then((j) => {
      if (!j || typeof j !== 'object' || !j.ok) return null;
      const items = Array.isArray(j.items) ? j.items : (Array.isArray(j.data) ? j.data : []);
      return { items, comments_enabled: j.comments_enabled !== false };
    }));
  };

  const ensureFormStyles = () => {
    if (doc.getElementById('vyplo-form-styles')) return;
    const style = doc.createElement('style');
    style.id = 'vyplo-form-styles';
    style.textContent = [
      '.vyplo-form{box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:680px;width:100%;}',
      '.vyplo-form *,.vyplo-form *::before,.vyplo-form *::after{box-sizing:border-box;}',
      '.vyplo-form-title{margin:0 0 14px;font-size:1.25rem;font-weight:600;line-height:1.3;}',
      '.vyplo-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;}',
      '.vyplo-field{display:flex;flex-direction:column;gap:6px;min-width:0;}',
      '.vyplo-field[hidden]{display:none;}',
      '.vyplo-field-w50{grid-column:span 1;}',
      '.vyplo-field-w100{grid-column:1 / -1;}',
      '@media (max-width:560px){.vyplo-form-grid{grid-template-columns:1fr;}.vyplo-field-w50{grid-column:1 / -1;}}',
      '.vyplo-label{font-size:.9rem;font-weight:500;line-height:1.35;}',
      '.vyplo-req{color:#dc2626;margin-inline-start:3px;}',
      '.vyplo-input{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;font-size:.95rem;line-height:1.4;background:#fff;color:#0f172a;transition:border-color .15s,box-shadow .15s;}',
      '.vyplo-input:focus{outline:none;border-color:#10b981;box-shadow:0 0 0 3px rgba(16,185,129,.18);}',
      '.vyplo-input[aria-invalid="true"]{border-color:#dc2626;box-shadow:0 0 0 3px rgba(220,38,38,.14);}',
      'textarea.vyplo-input{resize:vertical;min-height:104px;}',
      '.vyplo-fieldset{border:0;margin:0;padding:0;min-width:0;}',
      '.vyplo-radio-group{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;}',
      '.vyplo-radio-opt{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:.92rem;line-height:1.35;cursor:pointer;}',
      '.vyplo-radio-opt input{accent-color:#10b981;margin:0;width:15px;height:15px;}',
      '.vyplo-check{display:inline-flex;align-items:flex-start;gap:8px;font-size:.92rem;line-height:1.4;cursor:pointer;}',
      '.vyplo-check input{margin-top:3px;width:16px;height:16px;accent-color:#10b981;flex-shrink:0;}',
      '.vyplo-turnstile{margin-top:14px;}',
      '.vyplo-field-err{font-size:.82rem;color:#dc2626;line-height:1.35;}',
      '.vyplo-form-status{margin-bottom:14px;padding:11px 14px;border-radius:8px;font-size:.92rem;line-height:1.45;}',
      '.vyplo-form-status-ok{background:#ecfdf5;border:1px solid #10b981;color:#065f46;}',
      '.vyplo-form-status-err{background:#fef2f2;border:1px solid #ef4444;color:#991b1b;}',
      '.vyplo-actions{margin-top:16px;display:flex;align-items:center;gap:10px;}',
      '.vyplo-submit{padding:10px 20px;border:none;border-radius:8px;background:#10b981;color:#052e16;font:inherit;font-size:.95rem;font-weight:600;cursor:pointer;transition:opacity .15s,filter .15s;}',
      '.vyplo-submit:hover:not(:disabled){filter:brightness(.95);}',
      '.vyplo-submit:disabled{opacity:.65;cursor:not-allowed;}',
      '.vyplo-hp{position:absolute!important;left:-9999px!important;width:1px!important;height:1px!important;overflow:hidden!important;opacity:0!important;pointer-events:none!important;}',
    ].join('');
    (doc.head || doc.documentElement).appendChild(style);
  };

  const ensureEmbedStyles = () => {
    if (doc.getElementById('vyplo-comment-styles')) return;
    const style = doc.createElement('style');
    style.id = 'vyplo-comment-styles';
    style.textContent = [
      '.vyplo-comments{box-sizing:border-box;font-family:inherit;color:var(--text, #0f172a);max-width:760px;width:100%;}',
      '.vyplo-comments *,.vyplo-comments *::before,.vyplo-comments *::after{box-sizing:border-box;}',
      '.vyplo-comments-title{margin:0 0 16px;font-size:1.2rem;font-weight:600;line-height:1.3;color:var(--text, #0f172a);}',
      '.vyplo-comments-list{display:flex;flex-direction:column;gap:12px;margin:0 0 20px;padding:0;list-style:none;}',
      '.vyplo-comments-empty{margin:0 0 18px;font-size:.92rem;opacity:.72;line-height:1.5;}',
      '.vyplo-comment-item{padding:14px 16px;border-radius:10px;background:var(--surface-2, #f8fafc);border:1px solid var(--border, rgba(148,163,184,0.28));}',
      '.vyplo-comment-reply{margin-inline-start:22px;border-inline-start:2px solid var(--emerald, #10b981);}',
      '.vyplo-comment-meta{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:6px;}',
      '.vyplo-comment-author{font-size:.94rem;font-weight:600;color:var(--text, #0f172a);}',
      '.vyplo-comment-date{font-size:.8rem;opacity:.68;}',
      '.vyplo-comment-body{margin:0;font-size:.95rem;line-height:1.55;white-space:pre-wrap;word-break:break-word;color:var(--text, #0f172a);}',
      '.vyplo-comment-form{padding:16px;border-radius:10px;background:var(--surface-2, #f8fafc);border:1px solid var(--border, rgba(148,163,184,0.28));display:flex;flex-direction:column;gap:12px;}',
      '.vyplo-comment-form-title{margin:0;font-size:1rem;font-weight:600;color:var(--text, #0f172a);}',
      '.vyplo-comment-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}',
      '@media (max-width:560px){.vyplo-comment-row{grid-template-columns:1fr;}.vyplo-comment-reply{margin-inline-start:12px;}}',
      '.vyplo-comment-field{display:flex;flex-direction:column;gap:5px;min-width:0;}',
      '.vyplo-comment-label{font-size:.86rem;font-weight:500;color:var(--text, #0f172a);}',
      '.vyplo-comment-req{color:#ef4444;margin-inline-start:3px;}',
      '.vyplo-comment-input{width:100%;padding:9px 12px;border-radius:8px;border:1px solid var(--border, rgba(148,163,184,0.28));background:var(--bg, var(--surface, rgba(127,127,127,0.06)));color:var(--text, #0f172a);font:inherit;font-size:.94rem;line-height:1.45;transition:border-color .15s,box-shadow .15s;}',
      '.vyplo-comment-input:focus{outline:none;border-color:var(--emerald, #10b981);box-shadow:0 0 0 3px rgba(16,185,129,0.2);}',
      'textarea.vyplo-comment-input{resize:vertical;min-height:96px;}',
      '.vyplo-comment-status{padding:10px 13px;border-radius:8px;font-size:.9rem;line-height:1.45;}',
      '.vyplo-comment-status[hidden]{display:none;}',
      '.vyplo-comment-status-ok{background:rgba(16,185,129,0.14);border:1px solid var(--emerald, #10b981);color:var(--text, #065f46);}',
      '.vyplo-comment-status-err{background:rgba(239,68,68,0.14);border:1px solid #ef4444;color:var(--text, #991b1b);}',
      '.vyplo-comment-actions{display:flex;align-items:center;gap:10px;}',
      '.vyplo-comment-btn{padding:9px 18px;border:none;border-radius:8px;background:var(--emerald, #10b981);color:#052e16;font:inherit;font-size:.92rem;font-weight:600;cursor:pointer;transition:opacity .15s,filter .15s;}',
      '.vyplo-comment-btn:hover:not(:disabled){filter:brightness(.95);}',
      '.vyplo-comment-btn:disabled{opacity:.65;cursor:not-allowed;}',
    ].join('');
    (doc.head || doc.documentElement).appendChild(style);
  };

  const pendingTurnstileMounts = [];
  const renderPendingTurnstile = () => {
    if (!window.turnstile || typeof window.turnstile.render !== 'function') return;
    while (pendingTurnstileMounts.length) {
      const item = pendingTurnstileMounts.shift();
      if (!item || !item.el || !doc.contains(item.el)) continue;
      if (item.el.dataset.vpTsRendered === '1' || item.el.querySelector('iframe, input[name="cf-turnstile-response"]')) continue;
      try {
        const wid = window.turnstile.render(item.el, { sitekey: item.siteKey });
        item.el.dataset.vpTsRendered = '1';
        if (wid !== undefined && wid !== null) item.el.dataset.vpTsWidgetId = String(wid);
      } catch {}
    }
  };
  const ensureTurnstileScript = () => {
    const src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    if (window.turnstile && typeof window.turnstile.render === 'function') {
      renderPendingTurnstile();
      return;
    }
    let sc = doc.querySelector(`script[src^="${src}"]`);
    if (sc) {
      if (!sc.dataset.vpTsHooked) {
        sc.dataset.vpTsHooked = '1';
        sc.addEventListener('load', renderPendingTurnstile, { once: true });
      }
      return;
    }
    sc = doc.createElement('script');
    sc.src = src;
    sc.async = true;
    sc.defer = true;
    sc.dataset.vpTsHooked = '1';
    sc.addEventListener('load', renderPendingTurnstile, { once: true });
    (doc.head || doc.documentElement).appendChild(sc);
  };
  const mountTurnstileWidget = (el, siteKey) => {
    if (!el || !siteKey) return;
    if (el.dataset.vpTsRendered === '1' || el.querySelector('iframe, input[name="cf-turnstile-response"]')) return;
    if (window.turnstile && typeof window.turnstile.render === 'function') {
      try {
        const wid = window.turnstile.render(el, { sitekey: siteKey });
        el.dataset.vpTsRendered = '1';
        if (wid !== undefined && wid !== null) el.dataset.vpTsWidgetId = String(wid);
      } catch {}
      return;
    }
    pendingTurnstileMounts.push({ el, siteKey });
    ensureTurnstileScript();
  };
  const resetTurnstileWidget = (el) => {
    try {
      if (!el || !window.turnstile || typeof window.turnstile.reset !== 'function') return;
      const wid = el.dataset.vpTsWidgetId;
      window.turnstile.reset(wid !== undefined && wid !== '' ? wid : el);
    } catch {}
  };

  const EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  const PHONE_RE = /^[+\d(][\d\s().\-/]{4,39}$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const SAFE_FIELD_RE = /^[a-z][a-z0-9_-]{0,48}$/;
  const ALLOWED_FORM_TYPES = new Set(['text', 'email', 'phone', 'url', 'number', 'date', 'textarea', 'select', 'radio', 'checkbox', 'hidden']);

  const isTruthyCheck = (v) =>
    v === true || v === 1 || v === '1' || (typeof v === 'string' && /^(true|on|yes)$/i.test(v.trim()));

  const evalCondition = (cond, snap) => {
    if (!cond || typeof cond !== 'object' || !cond.enabled || !cond.field) return true;
    const target = String(cond.field || '').trim().toLowerCase();
    if (!SAFE_FIELD_RE.test(target)) return true;
    const rawVal = Object.prototype.hasOwnProperty.call(snap, target) ? snap[target] : undefined;
    const op = String(cond.operator || 'equals').trim().toLowerCase();
    if (op === 'checked') return isTruthyCheck(rawVal);
    if (op === 'not_empty') {
      if (typeof rawVal === 'boolean') return rawVal;
      return String(rawVal == null ? '' : rawVal).trim().length > 0;
    }
    const actual = typeof rawVal === 'boolean' ? (rawVal ? 'true' : 'false') : String(rawVal == null ? '' : rawVal).trim();
    const expected = String(cond.value == null ? '' : cond.value).trim();
    if (op === 'equals') return actual.toLowerCase() === expected.toLowerCase();
    if (op === 'not_equals') return actual.toLowerCase() !== expected.toLowerCase();
    if (op === 'contains') return actual.toLowerCase().includes(expected.toLowerCase());
    return true;
  };

  const FORM_I18N = {
    en: { select: 'Select...', submit: 'Submit', sending: 'Sending...', required: 'is required', invalid_email: 'must be a valid email address', invalid_url: 'must be a valid URL', network_error: 'Network error. Please try again.', sent: 'Thank you! Your message has been sent.', submit_error: 'Could not submit form.' },
    fr: { select: 'Sélectionner...', submit: 'Envoyer', sending: 'Envoi...', required: 'est requis', invalid_email: 'doit être une adresse e-mail valide', invalid_url: 'doit être une URL valide', network_error: 'Erreur réseau. Veuillez réessayer.', sent: 'Merci ! Votre message a été envoyé.', submit_error: 'Impossible d’envoyer le formulaire.' },
    ar: { select: 'اختر...', submit: 'إرسال', sending: 'جارٍ الإرسال...', required: 'مطلوب', invalid_email: 'يجب أن يكون بريداً إلكترونياً صالحاً', invalid_url: 'يجب أن يكون رابطاً صالحاً', network_error: 'خطأ في الشبكة. يرجى المحاولة مرة أخرى.', sent: 'شكراً لك! تم إرسال رسالتك بنجاح.', submit_error: 'تعذّر إرسال النموذج.' },
    es: { select: 'Seleccionar...', submit: 'Enviar', sending: 'Enviando...', required: 'es obligatorio', invalid_email: 'debe ser un correo electrónico válido', invalid_url: 'debe ser una URL válida', network_error: 'Error de red. Inténtalo de nuevo.', sent: '¡Gracias! Tu mensaje ha sido enviado.', submit_error: 'No se pudo enviar el formulario.' },
    pt: { select: 'Selecionar...', submit: 'Enviar', sending: 'Enviando...', required: 'é obrigatório', invalid_email: 'deve ser um e-mail válido', invalid_url: 'deve ser uma URL válida', network_error: 'Erro de rede. Tente novamente.', sent: 'Obrigado! Sua mensagem foi enviada.', submit_error: 'Não foi possível enviar o formulário.' },
    zh: { select: '请选择...', submit: '提交', sending: '正在发送...', required: '为必填项', invalid_email: '须为有效的电子邮箱', invalid_url: '须为有效的网址', network_error: '网络错误，请重试。', sent: '感谢！您的消息已发送。', submit_error: '无法提交表单。' },
    ja: { select: '選択してください...', submit: '送信', sending: '送信中...', required: 'は必須です', invalid_email: 'は有効なメールアドレスにしてください', invalid_url: 'は有効な URL にしてください', network_error: 'ネットワークエラーです。もう一度お試しください。', sent: 'ありがとうございます。メッセージを送信しました。', submit_error: 'フォームを送信できませんでした。' },
    de: { select: 'Auswählen...', submit: 'Senden', sending: 'Wird gesendet...', required: 'ist erforderlich', invalid_email: 'muss eine gültige E-Mail-Adresse sein', invalid_url: 'muss eine gültige URL sein', network_error: 'Netzwerkfehler. Bitte erneut versuchen.', sent: 'Vielen Dank! Ihre Nachricht wurde gesendet.', submit_error: 'Formular konnte nicht gesendet werden.' },
  };
  const getFormI18n = (el) => {
    const raw = (el && el.getAttribute && el.getAttribute('data-vyplo-lang')) || doc.documentElement.lang || 'en';
    const code = String(raw).trim().slice(0, 2).toLowerCase();
    return Object.prototype.hasOwnProperty.call(FORM_I18N, code) ? FORM_I18N[code] : FORM_I18N.en;
  };

  const renderDynamicForm = (box, slug, spec) => {
    ensureFormStyles();
    const ft = getFormI18n(box);
    const seq = ++formInstanceSeq;
    const form = doc.createElement('form');
    form.className = 'vyplo-form';
    form.setAttribute('novalidate', '');
    form.setAttribute('data-vyplo-form-rendered', slug);

    if (spec.title && box.getAttribute('data-vyplo-hide-title') !== '1') {
      const heading = doc.createElement('h3');
      heading.className = 'vyplo-form-title';
      heading.textContent = String(spec.title);
      form.appendChild(heading);
    }

    const statusEl = doc.createElement('div');
    statusEl.className = 'vyplo-form-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    statusEl.hidden = true;
    form.appendChild(statusEl);

    const grid = doc.createElement('div');
    grid.className = 'vyplo-form-grid';

    const fields = Array.isArray(spec.fields) ? spec.fields : [];
    const controls = [];

    fields.forEach((rawField, idx) => {
      if (!rawField || typeof rawField !== 'object') return;
      const name = String(rawField.name || '').trim().toLowerCase();
      if (!SAFE_FIELD_RE.test(name)) return;
      const type = ALLOWED_FORM_TYPES.has(String(rawField.type || '').toLowerCase()) ? String(rawField.type).toLowerCase() : 'text';
      const labelText = String(rawField.label || name);
      const required = Boolean(rawField.required);
      const width = Number(rawField.width) === 50 ? 50 : 100;
      const placeholder = String(rawField.placeholder || '');
      const defaultVal = String(rawField.default_value || '');
      const options = (type === 'select' || type === 'radio') && Array.isArray(rawField.options) ? rawField.options.map((o) => String(o)) : [];
      const condition = rawField.condition && typeof rawField.condition === 'object' ? rawField.condition : null;

      if (type === 'hidden') {
        const hInput = doc.createElement('input');
        hInput.type = 'hidden';
        hInput.name = name;
        hInput.value = defaultVal;
        form.appendChild(hInput);
        controls.push({ name, type, label: labelText, required, options, condition, wrap: null, el: hInput, inputs: [hInput], errEl: null, errId: '' });
        return;
      }

      const fieldId = `vyf-${seq}-${idx}-${name}`;
      const errId = `${fieldId}-err`;

      const wrap = doc.createElement('div');
      wrap.className = `vyplo-field ${width === 50 ? 'vyplo-field-w50' : 'vyplo-field-w100'}`;

      let control;
      let inputs = [];
      if (type === 'checkbox') {
        const lbl = doc.createElement('label');
        lbl.className = 'vyplo-check';
        lbl.setAttribute('for', fieldId);

        control = doc.createElement('input');
        control.type = 'checkbox';
        control.id = fieldId;
        control.name = name;
        if (required) {
          control.required = true;
          control.setAttribute('aria-required', 'true');
        }
        if (/^(true|1|yes|on)$/i.test(defaultVal.trim())) control.checked = true;
        inputs = [control];

        const txt = doc.createElement('span');
        txt.textContent = labelText;
        if (required) {
          const reqStar = doc.createElement('span');
          reqStar.className = 'vyplo-req';
          reqStar.setAttribute('aria-hidden', 'true');
          reqStar.textContent = '*';
          txt.appendChild(reqStar);
        }
        lbl.append(control, txt);
        wrap.appendChild(lbl);
      } else if (type === 'radio') {
        const fs = doc.createElement('fieldset');
        fs.className = 'vyplo-fieldset';
        const lg = doc.createElement('legend');
        lg.className = 'vyplo-label';
        lg.textContent = labelText;
        if (required) {
          const reqStar = doc.createElement('span');
          reqStar.className = 'vyplo-req';
          reqStar.setAttribute('aria-hidden', 'true');
          reqStar.textContent = '*';
          lg.appendChild(reqStar);
        }
        const grp = doc.createElement('div');
        grp.className = 'vyplo-radio-group';
        options.forEach((optText, oIdx) => {
          const rLbl = doc.createElement('label');
          rLbl.className = 'vyplo-radio-opt';
          const rid = `${fieldId}-${oIdx}`;
          rLbl.setAttribute('for', rid);
          const rInp = doc.createElement('input');
          rInp.type = 'radio';
          rInp.id = rid;
          rInp.name = name;
          rInp.value = optText;
          if (required) rInp.required = true;
          if (defaultVal && defaultVal === optText) rInp.checked = true;
          const rSpan = doc.createElement('span');
          rSpan.textContent = optText;
          rLbl.append(rInp, rSpan);
          grp.appendChild(rLbl);
          inputs.push(rInp);
        });
        control = inputs[0] || fs;
        fs.append(lg, grp);
        wrap.appendChild(fs);
      } else {
        const lbl = doc.createElement('label');
        lbl.className = 'vyplo-label';
        lbl.setAttribute('for', fieldId);
        lbl.textContent = labelText;
        if (required) {
          const reqStar = doc.createElement('span');
          reqStar.className = 'vyplo-req';
          reqStar.setAttribute('aria-hidden', 'true');
          reqStar.textContent = '*';
          lbl.appendChild(reqStar);
        }
        wrap.appendChild(lbl);

        if (type === 'textarea') {
          control = doc.createElement('textarea');
          control.className = 'vyplo-input';
          control.id = fieldId;
          control.name = name;
          control.rows = 4;
          control.setAttribute('maxlength', '5000');
          if (placeholder) control.placeholder = placeholder;
          if (defaultVal) control.value = defaultVal;
        } else if (type === 'select') {
          control = doc.createElement('select');
          control.className = 'vyplo-input';
          control.id = fieldId;
          control.name = name;
          if (placeholder || !defaultVal) {
            const phOpt = doc.createElement('option');
            phOpt.value = '';
            phOpt.textContent = placeholder || ft.select;
            control.appendChild(phOpt);
          }
          options.forEach((optText) => {
            const opt = doc.createElement('option');
            opt.value = optText;
            opt.textContent = optText;
            if (defaultVal && defaultVal === optText) opt.selected = true;
            control.appendChild(opt);
          });
        } else {
          control = doc.createElement('input');
          control.className = 'vyplo-input';
          control.type = type === 'phone' ? 'tel' : type;
          control.id = fieldId;
          control.name = name;
          if (type === 'email') control.autocomplete = 'email';
          if (type === 'phone') control.autocomplete = 'tel';
          if (type !== 'date') control.setAttribute('maxlength', '5000');
          if (type === 'number') control.setAttribute('step', 'any');
          if (placeholder && type !== 'date') control.placeholder = placeholder;
          if (defaultVal) control.value = defaultVal;
        }

        if (required) {
          control.required = true;
          control.setAttribute('aria-required', 'true');
        }
        inputs = [control];
        wrap.appendChild(control);
      }

      const errEl = doc.createElement('div');
      errEl.className = 'vyplo-field-err';
      errEl.id = errId;
      errEl.setAttribute('role', 'alert');
      errEl.hidden = true;
      wrap.appendChild(errEl);

      grid.appendChild(wrap);
      controls.push({ name, type, label: labelText, required, options, condition, wrap, el: control, inputs, errEl, errId });
    });

    form.appendChild(grid);

    // Hidden anti-bot honeypot & time-trap fields
    const hpWrap = doc.createElement('div');
    hpWrap.className = 'vyplo-hp';
    hpWrap.setAttribute('aria-hidden', 'true');
    const hpInput = doc.createElement('input');
    hpInput.type = 'text';
    hpInput.name = '_gotcha';
    hpInput.tabIndex = -1;
    hpInput.autocomplete = 'off';
    hpInput.value = '';
    hpWrap.appendChild(hpInput);
    form.appendChild(hpWrap);

    const tsInput = doc.createElement('input');
    tsInput.type = 'hidden';
    tsInput.name = '_ts';
    tsInput.value = String(Date.now());
    form.appendChild(tsInput);

    // Optional Cloudflare Turnstile widget (only when server enables it)
    let tsWidgetEl = null;
    const tsSiteKey = typeof spec.turnstile_site_key === 'string' ? spec.turnstile_site_key.trim() : '';
    if (tsSiteKey) {
      const tsWrap = doc.createElement('div');
      tsWrap.className = 'vyplo-turnstile';
      tsWidgetEl = doc.createElement('div');
      tsWidgetEl.className = 'cf-turnstile';
      tsWidgetEl.setAttribute('data-sitekey', tsSiteKey);
      tsWrap.appendChild(tsWidgetEl);
      form.appendChild(tsWrap);
    }

    const actions = doc.createElement('div');
    actions.className = 'vyplo-actions';
    const submitBtn = doc.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'vyplo-submit';
    const submitText = String(spec.submit_label || ft.submit);
    submitBtn.textContent = submitText;
    actions.appendChild(submitBtn);
    form.appendChild(actions);

    const getControlValue = (c) => {
      if (c.type === 'checkbox') return Boolean(c.el.checked);
      if (c.type === 'radio') {
        const chk = c.inputs.find((r) => r.checked);
        return chk ? String(chk.value || '') : '';
      }
      return String(c.el.value || '');
    };

    const syncConditions = () => {
      for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        const snap = Object.create(null);
        controls.forEach((c) => {
          if (c.wrap && c.wrap.hidden) return;
          const v = getControlValue(c);
          snap[c.name] = typeof v === 'boolean' ? v : String(v).trim();
        });
        controls.forEach((c) => {
          if (!c.wrap || !c.condition || !c.condition.enabled || !c.condition.field) return;
          const visible = evalCondition(c.condition, snap);
          if (c.wrap.hidden === visible) {
            c.wrap.hidden = !visible;
            changed = true;
          }
          c.inputs.forEach((inp) => {
            if (inp.disabled === visible) {
              inp.disabled = !visible;
              changed = true;
            }
          });
        });
        if (!changed) break;
      }
    };

    syncConditions();
    form.addEventListener('input', syncConditions);
    form.addEventListener('change', syncConditions);

    const clearErrors = () => {
      statusEl.hidden = true;
      statusEl.textContent = '';
      statusEl.className = 'vyplo-form-status';
      controls.forEach((c) => {
        if (c.errEl) {
          c.errEl.hidden = true;
          c.errEl.textContent = '';
        }
        c.inputs.forEach((inp) => {
          inp.removeAttribute('aria-invalid');
          inp.removeAttribute('aria-describedby');
        });
      });
    };

    const setFieldError = (ctrl, msg) => {
      if (ctrl.errEl) {
        ctrl.errEl.textContent = String(msg || 'Invalid value');
        ctrl.errEl.hidden = false;
      }
      ctrl.inputs.forEach((inp) => {
        inp.setAttribute('aria-invalid', 'true');
        if (ctrl.errId) inp.setAttribute('aria-describedby', ctrl.errId);
      });
    };

    const setStatus = (msg, isError) => {
      statusEl.textContent = String(msg || '');
      statusEl.className = `vyplo-form-status ${isError ? 'vyplo-form-status-err' : 'vyplo-form-status-ok'}`;
      statusEl.setAttribute('role', isError ? 'alert' : 'status');
      statusEl.hidden = !msg;
    };

    const resetTurnstile = () => resetTurnstileWidget(tsWidgetEl);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      syncConditions();
      if (submitBtn.disabled) return;
      clearErrors();

      const payload = Object.create(null);
      let firstInvalid = null;

      controls.forEach((c) => {
        if (c.wrap && c.wrap.hidden) return;
        if (c.type === 'hidden') {
          payload[c.name] = String(c.el.value || '').trim();
          return;
        }
        if (c.type === 'checkbox') {
          const checked = Boolean(c.el.checked);
          if (c.required && !checked) {
            setFieldError(c, `${c.label} ${ft.required}`);
            if (!firstInvalid) firstInvalid = c.el;
          }
          payload[c.name] = checked;
          return;
        }
        const raw = String(getControlValue(c) || '');
        const trimmed = raw.trim();
        if (raw.length > 5000) {
          setFieldError(c, `${c.label} must be 5000 characters or fewer`);
          if (!firstInvalid) firstInvalid = c.el;
          return;
        }
        if (c.required && !trimmed) {
          setFieldError(c, `${c.label} ${ft.required}`);
          if (!firstInvalid) firstInvalid = c.el;
          return;
        }
        if (trimmed && c.type === 'email' && (trimmed.length > 254 || !EMAIL_RE.test(trimmed))) {
          setFieldError(c, `${c.label} ${ft.invalid_email}`);
          if (!firstInvalid) firstInvalid = c.el;
          return;
        }
        if (trimmed && c.type === 'phone') {
          const digits = (trimmed.match(/\d/g) || []).length;
          if (!PHONE_RE.test(trimmed) || digits < 5 || digits > 20) {
            setFieldError(c, `${c.label} must be a valid phone number`);
            if (!firstInvalid) firstInvalid = c.el;
            return;
          }
        }
        if (trimmed && c.type === 'url') {
          let okUrl = false;
          try {
            const u = new URL(trimmed);
            okUrl = (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && Boolean(u.hostname);
          } catch {}
          if (!okUrl) {
            setFieldError(c, `${c.label} ${ft.invalid_url}`);
            if (!firstInvalid) firstInvalid = c.el;
            return;
          }
        }
        if (trimmed && c.type === 'date' && !DATE_RE.test(trimmed)) {
          setFieldError(c, `${c.label} must be a valid date (YYYY-MM-DD)`);
          if (!firstInvalid) firstInvalid = c.el;
          return;
        }
        if (trimmed && c.type === 'number' && (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed) || !Number.isFinite(Number(trimmed)))) {
          setFieldError(c, `${c.label} must be a valid number`);
          if (!firstInvalid) firstInvalid = c.el;
          return;
        }
        if (trimmed && (c.type === 'select' || c.type === 'radio') && !c.options.includes(trimmed)) {
          setFieldError(c, `${c.label} contains an invalid selection`);
          if (!firstInvalid) firstInvalid = c.el;
          return;
        }
        payload[c.name] = c.type === 'textarea' ? raw : trimmed;
      });

      if (firstInvalid) {
        if (typeof firstInvalid.focus === 'function') firstInvalid.focus();
        return;
      }

      payload._gotcha = String(hpInput.value || '');
      payload._ts = String(tsInput.value || Date.now());
      payload._page_url = location.href;
      payload.page_url = location.href;
      payload.lang = (box.getAttribute('data-vyplo-lang') || defLang).trim();

      const tsResp = form.querySelector('input[name="cf-turnstile-response"]');
      if (tsResp && tsResp.value) {
        payload['cf-turnstile-response'] = tsResp.value;
      }

      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.textContent = ft.sending;

      fetch(`${origin}/api/forms/${encodeURIComponent(slug)}/submit`, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then((res) => res.json().catch(() => null).then((json) => ({ ok: res.ok, json })))
        .then(({ ok, json }) => {
          if (ok && json && json.ok) {
            const cType = json.confirmation_type || spec.confirmation_type;
            const redir = safeRedirectUrl(json.confirmation_redirect);
            if (cType === 'redirect' && redir) {
              window.location.assign(redir);
              return;
            }
            setStatus(json.confirmation_message || ft.sent, false);
            form.reset();
            tsInput.value = String(Date.now());
            syncConditions();
            resetTurnstile();
            return;
          }
          if (json && json.errors && typeof json.errors === 'object') {
            let focusTarget = null;
            controls.forEach((c) => {
              if ((!c.wrap || !c.wrap.hidden) && Object.prototype.hasOwnProperty.call(json.errors, c.name)) {
                setFieldError(c, json.errors[c.name]);
                if (!focusTarget) focusTarget = c.el;
              }
            });
            if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
          }
          setStatus((json && json.error) || ft.submit_error, true);
          resetTurnstile();
        })
        .catch(() => {
          setStatus(ft.network_error, true);
        })
        .finally(() => {
          submitBtn.disabled = false;
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent = submitText;
        });
    });

    box.replaceChildren(form);
    box.setAttribute('data-vyplo-hydrated', '1');
    if (tsWidgetEl && tsSiteKey) {
      mountTurnstileWidget(tsWidgetEl, tsSiteKey);
    }
  };

  const COMMENT_I18N = {
    en: ['Comments', 'No comments yet.', 'Leave a comment', 'Name', 'Email (optional)', 'Comment', 'Post Comment', 'Comment submitted and awaiting moderation.', 'Could not submit comment.', 'Please enter your name and comment.', 'Anonymous'],
    fr: ['Commentaires', 'Aucun commentaire.', 'Laisser un commentaire', 'Nom', 'E-mail (facultatif)', 'Commentaire', 'Publier', 'Commentaire envoyé et en attente de modération.', 'Impossible d’envoyer le commentaire.', 'Veuillez saisir votre nom et votre commentaire.', 'Anonyme'],
    ar: ['التعليقات', 'لا توجد تعليقات بعد.', 'أضف تعليقاً', 'الاسم', 'البريد الإلكتروني (اختياري)', 'التعليق', 'إرسال التعليق', 'تم إرسال تعليقك وهو بانتظار المراجعة.', 'تعذّر إرسال التعليق.', 'يرجى إدخال الاسم والتعليق.', 'زائر'],
    es: ['Comentarios', 'Aún no hay comentarios.', 'Dejar un comentario', 'Nombre', 'Correo (opcional)', 'Comentario', 'Publicar', 'Comentario enviado y pendiente de moderación.', 'No se pudo enviar el comentario.', 'Introduce tu nombre y comentario.', 'Anónimo'],
    pt: ['Comentários', 'Ainda não há comentários.', 'Deixar um comentário', 'Nome', 'E-mail (opcional)', 'Comentário', 'Publicar', 'Comentário enviado e aguardando moderação.', 'Não foi possível enviar o comentário.', 'Informe seu nome e comentário.', 'Anônimo'],
    zh: ['评论', '暂无评论。', '发表评论', '昵称', '邮箱（可选）', '评论内容', '提交评论', '评论已提交，等待审核。', '无法提交评论。', '请填写昵称和评论内容。', '匿名'],
    ja: ['コメント', 'まだコメントはありません。', 'コメントを投稿', 'お名前', 'メール（任意）', 'コメント', '送信', 'コメントを送信しました。承認後に公開されます。', 'コメントを送信できませんでした。', 'お名前とコメントを入力してください。', '匿名'],
    de: ['Kommentare', 'Noch keine Kommentare.', 'Kommentar schreiben', 'Name', 'E-Mail (optional)', 'Kommentar', 'Absenden', 'Kommentar eingereicht und wartet auf Freigabe.', 'Kommentar konnte nicht gesendet werden.', 'Bitte Name und Kommentar eingeben.', 'Anonym'],
  };

  const getCommentI18n = (el, lang) => {
    const raw = lang || (el && el.getAttribute && el.getAttribute('data-vyplo-lang')) || doc.documentElement.lang || 'en';
    const code = String(raw).trim().slice(0, 2).toLowerCase();
    const a = Object.prototype.hasOwnProperty.call(COMMENT_I18N, code) ? COMMENT_I18N[code] : COMMENT_I18N.en;
    const f = Object.prototype.hasOwnProperty.call(FORM_I18N, code) ? FORM_I18N[code] : FORM_I18N.en;
    return {
      heading: a[0], empty: a[1], leave: a[2], name: a[3], email: a[4], body: a[5], post: a[6],
      submitted: a[7], submit_error: a[8], required: a[9], anonymous: a[10],
      posting: f.sending, network_error: f.network_error, invalid_email: `${a[4].split(' ')[0]} ${f.invalid_email}`,
    };
  };

  const formatCommentDate = (raw, lang) => {
    const str = String(raw || '').trim();
    if (!str) return { text: '', iso: '' };
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(str) ? `${str.replace(' ', 'T')}Z` : str;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return { text: str.slice(0, 10), iso: '' };
    const iso = d.toISOString();
    try {
      return { text: new Intl.DateTimeFormat(lang || 'en', { year: 'numeric', month: 'short', day: 'numeric' }).format(d), iso };
    } catch {
      return { text: iso.slice(0, 10), iso };
    }
  };

  const renderCommentsWidget = (box, rawTarget, lang, data) => {
    ensureEmbedStyles();
    const ct = getCommentI18n(box, lang);
    const isId = /^\d+$/.test(rawTarget);
    const items = Array.isArray(data && data.items) ? data.items : [];
    const seq = ++formInstanceSeq;
    const mk = (tag, cls, txt) => {
      const n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (txt !== undefined) n.textContent = txt;
      return n;
    };

    const wrap = mk('section', 'vyplo-comments');
    wrap.setAttribute('data-vyplo-comments-rendered', rawTarget);
    if (String(lang || '').slice(0, 2).toLowerCase() === 'ar') wrap.setAttribute('dir', 'rtl');
    wrap.appendChild(mk('h3', 'vyplo-comments-title', `${ct.heading} (${items.length})`));

    if (items.length) {
      const list = mk('div', 'vyplo-comments-list');
      const byId = new Map();
      const childrenMap = new Map();
      const roots = [];
      items.forEach((c) => { if (c && typeof c === 'object' && c.id != null) byId.set(Number(c.id), c); });
      items.forEach((c) => {
        if (!c || typeof c !== 'object') return;
        const pid = c.parent_id != null ? Number(c.parent_id) : 0;
        const cid = c.id != null ? Number(c.id) : 0;
        if (pid > 0 && byId.has(pid) && pid !== cid) {
          if (!childrenMap.has(pid)) childrenMap.set(pid, []);
          childrenMap.get(pid).push(c);
        } else {
          roots.push(c);
        }
      });

      const seen = new Set();
      const appendComment = (c, depth) => {
        if (!c || typeof c !== 'object') return;
        const cid = c.id != null ? Number(c.id) : null;
        if (cid !== null) {
          if (seen.has(cid)) return;
          seen.add(cid);
        }
        const art = mk('article', depth > 0 ? 'vyplo-comment-item vyplo-comment-reply' : 'vyplo-comment-item');
        const meta = mk('header', 'vyplo-comment-meta');
        meta.appendChild(mk('strong', 'vyplo-comment-author', String(c.author_name || '').trim() || ct.anonymous));
        const formatted = formatCommentDate(c.created_at, lang);
        if (formatted.text) {
          const timeEl = mk('time', 'vyplo-comment-date', formatted.text);
          if (formatted.iso) timeEl.setAttribute('datetime', formatted.iso);
          meta.appendChild(timeEl);
        }
        art.append(meta, mk('p', 'vyplo-comment-body', String(c.body || '')));
        list.appendChild(art);
        if (cid !== null && childrenMap.has(cid)) {
          childrenMap.get(cid).forEach((child) => appendComment(child, Math.min(depth + 1, 2)));
        }
      };

      roots.forEach((c) => appendComment(c, 0));
      items.forEach((c) => appendComment(c, 0));
      wrap.appendChild(list);
    } else {
      wrap.appendChild(mk('p', 'vyplo-comments-empty', ct.empty));
    }

    const form = mk('form', 'vyplo-comment-form');
    form.setAttribute('novalidate', '');
    form.appendChild(mk('h4', 'vyplo-comment-form-title', ct.leave));

    const statusEl = mk('div', 'vyplo-comment-status');
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    statusEl.hidden = true;
    form.appendChild(statusEl);

    const mkField = (id, label, input) => {
      const f = mk('div', 'vyplo-comment-field');
      const lbl = mk('label', 'vyplo-comment-label', label);
      lbl.setAttribute('for', id);
      if (input.required) {
        const star = mk('span', 'vyplo-comment-req', '*');
        star.setAttribute('aria-hidden', 'true');
        lbl.appendChild(star);
      }
      f.append(lbl, input);
      return f;
    };

    const nameId = `vyc-${seq}-name`;
    const nameInput = mk('input', 'vyplo-comment-input');
    nameInput.type = 'text';
    nameInput.name = 'author_name';
    nameInput.id = nameId;
    nameInput.required = true;
    nameInput.setAttribute('aria-required', 'true');
    nameInput.setAttribute('maxlength', '80');
    nameInput.autocomplete = 'name';

    const emailId = `vyc-${seq}-email`;
    const emailInput = mk('input', 'vyplo-comment-input');
    emailInput.type = 'email';
    emailInput.name = 'author_email';
    emailInput.id = emailId;
    emailInput.setAttribute('maxlength', '160');
    emailInput.autocomplete = 'email';

    const row = mk('div', 'vyplo-comment-row');
    row.append(mkField(nameId, ct.name, nameInput), mkField(emailId, ct.email, emailInput));

    const bodyId = `vyc-${seq}-body`;
    const bodyInput = mk('textarea', 'vyplo-comment-input');
    bodyInput.name = 'body';
    bodyInput.id = bodyId;
    bodyInput.required = true;
    bodyInput.setAttribute('aria-required', 'true');
    bodyInput.setAttribute('maxlength', '2000');
    bodyInput.rows = 4;

    const actions = mk('div', 'vyplo-comment-actions');
    const submitBtn = mk('button', 'vyplo-comment-btn', ct.post);
    submitBtn.type = 'submit';
    actions.appendChild(submitBtn);

    form.append(row, mkField(bodyId, ct.body, bodyInput), actions);

    const setStatus = (msg, isError) => {
      statusEl.textContent = String(msg || '');
      statusEl.className = `vyplo-comment-status ${isError ? 'vyplo-comment-status-err' : 'vyplo-comment-status-ok'}`;
      statusEl.setAttribute('role', isError ? 'alert' : 'status');
      statusEl.hidden = !msg;
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (submitBtn.disabled) return;
      statusEl.hidden = true;
      statusEl.textContent = '';

      const authorName = String(nameInput.value || '').trim();
      const authorEmail = String(emailInput.value || '').trim();
      const bodyText = String(bodyInput.value || '').trim();

      if (!authorName || !bodyText) {
        setStatus(ct.required, true);
        (!authorName ? nameInput : bodyInput).focus();
        return;
      }
      if (authorEmail && (authorEmail.length > 160 || !EMAIL_RE.test(authorEmail))) {
        setStatus(ct.invalid_email, true);
        emailInput.focus();
        return;
      }

      const payload = { lang, author_name: authorName, author_email: authorEmail, body: bodyText };
      if (isId) payload.content_id = Number(rawTarget);
      else payload.slug = rawTarget;

      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.textContent = ct.posting;

      fetch(`${origin}/api/comments`, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then((res) => res.json().catch(() => null).then((json) => ({ status: res.status, ok: res.ok, json })))
        .then(({ status, ok, json }) => {
          if (status === 201 || (ok && json && json.ok)) {
            setStatus((json && typeof json.message === 'string' && json.message.trim()) || ct.submitted, false);
            form.reset();
            return;
          }
          setStatus((json && typeof json.error === 'string' && json.error.trim()) || ct.submit_error, true);
        })
        .catch(() => { setStatus(ct.network_error, true); })
        .finally(() => {
          submitBtn.disabled = false;
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent = ct.post;
        });
    });

    wrap.appendChild(form);
    box.replaceChildren(wrap);
    box.setAttribute('data-vyplo-hydrated', '1');
  };

  const bindExistingForms = (baseOrigin, defaultLang) => {
    const SKIP_TYPES = new Set(['submit', 'button', 'reset', 'file']);
    const SKIP_NAMES = new Set(['_gotcha', '_ts', '_subject', '_captcha', '_template', '_next']);

    doc.querySelectorAll('form[data-vyplo-bind]').forEach((form) => {
      if (form.dataset.vyploBound === '1') return;
      form.dataset.vyploBound = '1';

      const slug = (form.getAttribute('data-vyplo-bind') || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
      if (!slug) return;

      let mountTs = Date.now();
      let hpInput = form.querySelector('[name="_gotcha"]');
      if (!hpInput) {
        hpInput = doc.createElement('input');
        hpInput.type = 'text';
        hpInput.name = '_gotcha';
        hpInput.tabIndex = -1;
        hpInput.setAttribute('autocomplete', 'off');
        hpInput.setAttribute('aria-hidden', 'true');
        hpInput.setAttribute('style', 'position:absolute;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;');
        form.appendChild(hpInput);
      }

      const tsEl = form.querySelector('.cf-turnstile[data-sitekey]');
      const tsSiteKeyAttr = (tsEl?.getAttribute('data-sitekey') || '').trim();
      if (tsEl && tsSiteKeyAttr) {
        mountTurnstileWidget(tsEl, tsSiteKeyAttr);
      }

      const statusEl = doc.createElement('div');
      statusEl.className = 'vyplo-form-status vyplo-bind-status';
      statusEl.setAttribute('role', 'status');
      statusEl.setAttribute('aria-live', 'polite');
      statusEl.hidden = true;
      statusEl.setAttribute('style', 'margin-top:12px;padding:10px 14px;border-radius:8px;font-size:0.9rem;display:none;');
      form.appendChild(statusEl);

      registerEditTarget(form, `${baseOrigin}/admin/forms`, `Edit form: ${slug}`);

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const ft = getFormI18n(form);
        if (!form.hasAttribute('novalidate') && typeof form.reportValidity === 'function' && !form.reportValidity()) {
          return;
        }
        const submitBtn = form.querySelector('button:not([type]), button[type="submit"], input[type="submit"]');
        if (submitBtn && submitBtn.disabled) return;

        const controls = form.querySelectorAll('input, textarea, select');
        const checkboxCounts = Object.create(null);
        controls.forEach((el) => {
          if (!el.name || el.disabled) return;
          if ((el.type || '').toLowerCase() === 'checkbox' && !SKIP_NAMES.has(el.name)) {
            checkboxCounts[el.name] = (checkboxCounts[el.name] || 0) + 1;
          }
        });

        const data = Object.create(null);
        controls.forEach((el) => {
          const name = el.name;
          if (!name || el.disabled || SKIP_NAMES.has(name)) return;
          const type = (el.type || '').toLowerCase();
          if (SKIP_TYPES.has(type)) return;

          if (type === 'checkbox') {
            if (checkboxCounts[name] > 1) {
              if (!Array.isArray(data[name])) data[name] = [];
              if (el.checked) data[name].push(el.value || 'on');
            } else {
              data[name] = Boolean(el.checked);
            }
            return;
          }

          if (type === 'radio') {
            if (el.checked) data[name] = el.value;
            return;
          }

          if (el.tagName === 'SELECT' && el.multiple) {
            data[name] = Array.from(el.selectedOptions).map((opt) => opt.value);
            return;
          }

          data[name] = el.value;
        });

        const gotchaVal = String(hpInput.value || '');
        if (submitBtn) submitBtn.disabled = true;

        try {
          const payload = Object.create(null);
          Object.keys(data).forEach((k) => {
            payload[k] = Array.isArray(data[k]) ? data[k].join(', ') : data[k];
          });
          payload._gotcha = gotchaVal;
          payload._ts = mountTs;
          payload.page_url = window.location.href;
          payload.lang = (form.getAttribute('data-vyplo-lang') || defaultLang || 'en').trim();
          const tsResp = form.querySelector('input[name="cf-turnstile-response"]');
          if (tsResp && tsResp.value) {
            payload['cf-turnstile-response'] = tsResp.value;
          }

          const res = await fetch(`${baseOrigin}/api/forms/${encodeURIComponent(slug)}/submit`, {
            method: 'POST',
            mode: 'cors',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const json = await res.json().catch(() => null);
          if (res.ok && json && json.ok) {
            const cType = json.confirmation_type;
            const redir = safeRedirectUrl(json.confirmation_redirect);
            if (cType === 'redirect' && redir) {
              window.location.assign(redir);
              return;
            }
            statusEl.style.display = 'block';
            statusEl.hidden = false;
            statusEl.style.background = '#ecfdf5';
            statusEl.style.color = '#065f46';
            statusEl.style.border = '1px solid #10b981';
            statusEl.setAttribute('role', 'status');
            statusEl.textContent = json.confirmation_message || ft.sent;
            form.reset();
            mountTs = Date.now();
            resetTurnstileWidget(tsEl);
          } else {
            statusEl.style.display = 'block';
            statusEl.hidden = false;
            statusEl.style.background = '#fef2f2';
            statusEl.style.color = '#991b1b';
            statusEl.style.border = '1px solid #ef4444';
            statusEl.setAttribute('role', 'alert');
            statusEl.textContent = (json && json.error) || ft.submit_error;
            resetTurnstileWidget(tsEl);
          }
        } catch {
          statusEl.style.display = 'block';
          statusEl.hidden = false;
          statusEl.style.background = '#fef2f2';
          statusEl.style.color = '#991b1b';
          statusEl.style.border = '1px solid #ef4444';
          statusEl.setAttribute('role', 'alert');
          statusEl.textContent = ft.network_error;
          resetTurnstileWidget(tsEl);
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    });
  };

  const resolveField = (data, field, lang, colSlug) => {
    if (!data || !field) return undefined;
    if (field === 'url') {
      if (colSlug) return `${origin}/${encodeURIComponent(lang || defLang)}/c/${encodeURIComponent(colSlug)}/${encodeURIComponent(data.slug || '')}`;
      return data.url || `${origin}/${encodeURIComponent(lang || defLang)}/${encodeURIComponent(data.slug || '')}`;
    }
    if (field.startsWith('data.') && data.data && typeof data.data === 'object') {
      const sub = field.slice(5);
      return Object.prototype.hasOwnProperty.call(data.data, sub) ? data.data[sub] : undefined;
    }
    return Object.prototype.hasOwnProperty.call(data, field) ? data[field] : undefined;
  };

  const apply = (el, data, field, lang, colSlug) => {
    const val = resolveField(data, field, lang, colSlug);
    const tag = el.tagName.toLowerCase();
    if (val == null || val === '') { if (tag === 'img') el.style.display = 'none'; return; }
    const str = Array.isArray(val) ? val.join(', ') : String(val);
    if (tag === 'img') {
      const u = safeUrl(str);
      if (!u) { el.style.display = 'none'; return; }
      el.src = u;
      if (!el.alt && data.title) el.alt = String(data.title);
    } else if (field === 'body_html' || el.getAttribute('data-vyplo-html') === '1') {
      if (BAD_TARGETS.has(tag)) return;
      el.replaceChildren(sanitizeFragment(str));
    } else if (tag === 'a' && (field === 'url' || /^https?:\/\//i.test(str))) {
      const u = safeUrl(str);
      if (u) el.href = u;
    } else {
      el.textContent = field === 'published_at' ? str.slice(0, 10) : str;
    }
  };

  let firstEditUrl = null;
  let onFirstEditUrlChanged = null;
  let syncBarEditTargets = null;

  const pruneDisconnectedEditTargets = () => {
    editTargets.forEach((_, el) => {
      if (!doc.contains(el)) editTargets.delete(el);
    });
  };

  const registerEditTarget = (el, editHref, label) => {
    if (!el || !editHref) return;
    editTargets.set(el, { href: editHref, label: label || 'Edit block' });
    if (typeof syncBarEditTargets === 'function') syncBarEditTargets();
  };

  const hydrateBlocks = () => {
    pruneDisconnectedEditTargets();

    doc.querySelectorAll('[data-vyplo]').forEach((el) => {
      if (el.getAttribute('data-vyplo-hydrated') === '1' || el.getAttribute('data-vyplo-loading') === '1') return;
      const spec = (el.getAttribute('data-vyplo') || '').trim();
      const i = spec.indexOf(':');
      if (i <= 0) return;
      el.setAttribute('data-vyplo-loading', '1');
      const lang = (el.getAttribute('data-vyplo-lang') || defLang).trim();
      fetchOne(spec.slice(0, i).trim(), lang).then((data) => {
        el.removeAttribute('data-vyplo-loading');
        if (!data || !doc.contains(el)) return;
        const pid = Number(data.id);
        const editPath = data.post_type === 'page' ? `/admin/pages/edit/${pid}` : `/admin/posts/edit/${pid}`;
        if (Number.isInteger(pid) && pid > 0) {
          const href = `${origin}${editPath}`;
          if (!firstEditUrl) {
            firstEditUrl = href;
            if (typeof onFirstEditUrlChanged === 'function') onFirstEditUrlChanged(firstEditUrl);
          }
          registerEditTarget(el, href, `Edit: ${data.title || spec}`);
        }
        apply(el, data, spec.slice(i + 1).trim(), lang);
        el.setAttribute('data-vyplo-hydrated', '1');
      });
    });

    doc.querySelectorAll('[data-vyplo-list]').forEach((box) => {
      if (box.getAttribute('data-vyplo-hydrated') === '1' || box.getAttribute('data-vyplo-loading') === '1') return;
      const type = (box.getAttribute('data-vyplo-list') || 'posts').trim().toLowerCase();
      const lang = (box.getAttribute('data-vyplo-lang') || defLang).trim();
      const limit = Math.min(50, Math.max(1, parseInt(box.getAttribute('data-vyplo-limit') || '6', 10) || 6));
      const tpl = box.querySelector('template');
      box.setAttribute('data-vyplo-loading', '1');
      registerEditTarget(box, `${origin}/admin/${type === 'pages' ? 'pages' : 'posts'}`, `Manage ${type}`);
      fetchList(type, lang, limit).then((items) => {
        box.removeAttribute('data-vyplo-loading');
        if (!items.length || !doc.contains(box)) return;
        const frag = doc.createDocumentFragment();
        items.forEach((item) => {
          let node;
          if (tpl && tpl.content) {
            node = tpl.content.cloneNode(true);
            node.querySelectorAll('[data-vyplo-field]').forEach((el) => apply(el, item, el.getAttribute('data-vyplo-field'), lang));
          } else {
            node = doc.createElement('article');
            const a = doc.createElement('a');
            apply(a, item, 'url', lang);
            a.textContent = item.title || '';
            const p = doc.createElement('p');
            p.textContent = item.summary || item.subtitle || '';
            node.append(a, p);
          }
          frag.appendChild(node);
        });
        box.appendChild(frag);
        box.setAttribute('data-vyplo-hydrated', '1');
      });
    });

    doc.querySelectorAll('[data-vyplo-collection]').forEach((box) => {
      if (box.getAttribute('data-vyplo-hydrated') === '1' || box.getAttribute('data-vyplo-loading') === '1') return;
      const colSlug = (box.getAttribute('data-vyplo-collection') || '').trim().toLowerCase();
      const lang = (box.getAttribute('data-vyplo-lang') || defLang).trim();
      const limit = Math.min(50, Math.max(1, parseInt(box.getAttribute('data-vyplo-limit') || '12', 10) || 12));
      const expand = box.getAttribute('data-vyplo-expand') === '1';
      const tpl = box.querySelector('template');
      box.setAttribute('data-vyplo-loading', '1');
      registerEditTarget(box, `${origin}/admin/collections/${encodeURIComponent(colSlug)}`, `Edit ${colSlug}`);
      fetchCollection(colSlug, limit, expand).then((items) => {
        box.removeAttribute('data-vyplo-loading');
        if (!items.length || !doc.contains(box)) return;
        const frag = doc.createDocumentFragment();
        items.forEach((item) => {
          let node;
          if (tpl && tpl.content) {
            node = tpl.content.cloneNode(true);
            node.querySelectorAll('[data-vyplo-field]').forEach((el) => apply(el, item, el.getAttribute('data-vyplo-field'), lang, colSlug));
          } else {
            node = doc.createElement('article');
            const a = doc.createElement('a');
            apply(a, item, 'url', lang, colSlug);
            a.textContent = item.title || item.slug || '';
            node.appendChild(a);
          }
          frag.appendChild(node);
        });
        box.appendChild(frag);
        box.setAttribute('data-vyplo-hydrated', '1');
      });
    });

    doc.querySelectorAll('[data-vyplo-form]').forEach((box) => {
      if (box.getAttribute('data-vyplo-hydrated') === '1' || box.getAttribute('data-vyplo-loading') === '1') return;
      const slug = (box.getAttribute('data-vyplo-form') || '').trim().toLowerCase();
      if (!/^[a-z][a-z0-9_-]{0,63}$/.test(slug)) return;
      box.setAttribute('data-vyplo-loading', '1');
      registerEditTarget(box, `${origin}/admin/forms`, `Edit form: ${slug}`);
      fetchForm(slug).then((spec) => {
        box.removeAttribute('data-vyplo-loading');
        if (!spec || !Array.isArray(spec.fields) || !doc.contains(box)) return;
        renderDynamicForm(box, slug, spec);
      });
    });

    doc.querySelectorAll('[data-vyplo-comments]').forEach((box) => {
      if (box.getAttribute('data-vyplo-hydrated') === '1' || box.getAttribute('data-vyplo-loading') === '1') return;
      const rawTarget = (box.getAttribute('data-vyplo-comments') || '').trim();
      if (!rawTarget || rawTarget.length > 200 || /[\u0000-\u001f\u007f]/.test(rawTarget)) return;
      if (/^\d+$/.test(rawTarget) && (!Number.isSafeInteger(Number(rawTarget)) || Number(rawTarget) <= 0)) return;
      const lang = (box.getAttribute('data-vyplo-lang') || defLang).trim() || defLang;
      box.setAttribute('data-vyplo-loading', '1');
      registerEditTarget(box, `${origin}/admin/comments`, 'Manage comments');
      fetchComments(rawTarget, lang).then((resData) => {
        box.removeAttribute('data-vyplo-loading');
        if (!resData || !resData.comments_enabled || !doc.contains(box)) return;
        renderCommentsWidget(box, rawTarget, lang, resData);
      });
    });

    bindExistingForms(origin, defLang);
  };

  const UNHYDRATED_SEL = '[data-vyplo]:not([data-vyplo-hydrated]):not([data-vyplo-loading]),[data-vyplo-list]:not([data-vyplo-hydrated]):not([data-vyplo-loading]),[data-vyplo-collection]:not([data-vyplo-hydrated]):not([data-vyplo-loading]),[data-vyplo-form]:not([data-vyplo-hydrated]):not([data-vyplo-loading]),[data-vyplo-comments]:not([data-vyplo-hydrated]):not([data-vyplo-loading]),form[data-vyplo-bind]:not([data-vyplo-bound])';
  let observerTimer = null;
  const startObserver = () => {
    if (typeof MutationObserver !== 'function' || !doc.body || window.__vyploEmbedObserver) return;
    const hasCandidate = (node) => {
      if (!node || node.nodeType !== 1) return false;
      if (node.id === 'vyplo-fe-adminbar-host' || node.getAttribute('data-vyplo-ui') === '1') return false;
      try {
        return node.matches(UNHYDRATED_SEL) || Boolean(node.querySelector(UNHYDRATED_SEL));
      } catch {
        return false;
      }
    };
    const mo = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {
          if (hasCandidate(added[j])) {
            if (!observerTimer) {
              observerTimer = setTimeout(() => {
                observerTimer = null;
                hydrateBlocks();
              }, 60);
            }
            return;
          }
        }
      }
    });
    mo.observe(doc.body, { childList: true, subtree: true });
    window.__vyploEmbedObserver = mo;
  };

  const hydrate = () => {
    hydrateBlocks();
    startObserver();
    runSiteRuntime();

    const editBtnAttr = s ? (s.getAttribute('data-vyplo-edit-btn') || '').trim().toLowerCase() : '';
    if (editBtnAttr === 'false') return;
    // Never mount the Frontend Admin Bar inside iframe previews (Split Live Preview / Static Page Cockpit)
    try {
      if (window.self !== window.top) return;
      if (new URLSearchParams(location.search).get('vyplo_noadminbar') === '1') return;
    } catch {}

    const isSameOrigin = typeof window !== 'undefined' && window.location && window.location.origin === origin;
    if (!isSameOrigin && editBtnAttr !== 'true') return;

    const sessParams = new URLSearchParams();
    sessParams.set('path', location.pathname || '/');
    if (Number.isInteger(scriptPageId) && scriptPageId > 0) sessParams.set('page_id', String(scriptPageId));

    getJson(`${origin}/api/admin/session?${sessParams.toString()}`, { credentials: 'include', mode: 'cors' }).then((sess) => {
      if (!sess || !sess.authenticated || !doc.body || doc.getElementById('vyplo-fe-adminbar-host')) return;

      let activeCurEntry = sess.currentEntry || null;
      const counts = sess.counts || { newLeads: 0, pendingComments: 0, publishedPosts: 0 };
      const isRtlBar = sess.dir === 'rtl';

      const host = doc.createElement('div');
      host.id = 'vyplo-fe-adminbar-host';
      host.setAttribute('data-vyplo-ui', '1');
      host.setAttribute('dir', isRtlBar ? 'rtl' : 'ltr');
      const shadow = host.attachShadow({ mode: 'open' });

      const styleEl = doc.createElement('style');
      styleEl.textContent = `
        :host { all: initial; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #f8fafc; direction: ${isRtlBar ? 'rtl' : 'ltr'}; }
        * { box-sizing: border-box; }
        .vp-bar {
          position: fixed; top: 0; left: 0; right: 0; height: 42px; z-index: 2147483645;
          background: rgba(6, 17, 15, 0.92); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
          border-bottom: 1px solid rgba(16, 185, 129, 0.24);
          display: flex; align-items: center; justify-content: space-between;
          padding: 0 12px; gap: 10px; font-size: 12.5px; color: #e2e8f0;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.28); overflow: hidden; max-width: 100vw;
        }
        .vp-bar.hidden { display: none; }
        .vp-grp { display: flex; align-items: center; gap: 5px; min-width: 0; flex-shrink: 1; }
        .vp-grp-end { flex-shrink: 0; }
        .vp-sep { width: 1px; height: 18px; background: rgba(255,255,255,0.12); margin: 0 2px; flex-shrink: 0; }
        .vp-item {
          display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px;
          border-radius: 7px; border: 1px solid transparent; background: transparent;
          color: #cbd5e1; text-decoration: none; font: 500 12px/1 inherit; cursor: pointer;
          white-space: nowrap; flex-shrink: 0; min-width: 0;
          transition: background .15s, border-color .15s, color .15s, transform .12s;
        }
        .vp-item:hover { background: rgba(255,255,255,0.08); color: #ffffff; }
        .vp-edit-link { flex-shrink: 1; }
        .vp-edit-label { max-width: 165px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .vp-brand {
          font-weight: 700; color: #ffffff; padding-inline: 6px 10px;
          letter-spacing: -0.01em; flex-shrink: 0;
        }
        .vp-brand-dot {
          width: 20px; height: 20px; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center;
          background: linear-gradient(135deg, #10b981, #059669); color: #052e16; flex-shrink: 0;
        }
        .vp-studio-btn {
          background: linear-gradient(135deg, #10b981, #059669);
          border: 1px solid rgba(110, 231, 183, 0.5); color: #032219; font-weight: 700;
          box-shadow: 0 2px 10px rgba(16, 185, 129, 0.28);
        }
        .vp-studio-btn:hover { background: linear-gradient(135deg, #34d399, #10b981); color: #021a13; transform: translateY(-0.5px); }
        .vp-studio-btn.active { background: #ecfdf5; color: #047857; border-color: #10b981; }
        .vp-pill {
          display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px;
          border-radius: 999px; font: 600 11.5px/1 inherit; text-decoration: none;
          border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.05); color: #cbd5e1;
          transition: background .15s, border-color .15s, color .15s;
        }
        .vp-pill:hover { background: rgba(255,255,255,0.12); color: #fff; }
        .vp-pill.leads { background: rgba(16,185,129,0.16); border-color: rgba(16,185,129,0.45); color: #6ee7b7; }
        .vp-pill.comments { background: rgba(245,158,11,0.16); border-color: rgba(245,158,11,0.45); color: #fcd34d; }
        .vp-pulse { position: relative; width: 7px; height: 7px; border-radius: 999px; background: #10b981; display: inline-block; flex-shrink: 0; }
        .vp-pulse::before, .vp-pulse::after { content: ""; position: absolute; inset: 0; border-radius: 999px; border: 1.5px solid #34d399; animation: vpWave 2s cubic-bezier(0.22,1,0.36,1) infinite; }
        .vp-pulse::after { animation-delay: 0.9s; }
        @keyframes vpWave { 0% { transform: scale(1); opacity: 0.9; } 100% { transform: scale(3); opacity: 0; } }
        .vp-drop { position: relative; }
        .vp-menu {
          display: none; position: absolute; top: 34px; inset-inline-start: 0; min-width: 164px;
          background: rgba(7, 22, 19, 0.98); backdrop-filter: blur(14px);
          border: 1px solid rgba(16,185,129,0.28); border-radius: 10px; padding: 5px;
          box-shadow: 0 16px 36px rgba(0,0,0,0.48); flex-direction: column; gap: 2px; z-index: 2147483647;
        }
        .vp-drop.open .vp-menu { display: flex; }
        .vp-menu a { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-radius: 6px; color: #e2e8f0; text-decoration: none; font-size: 12px; font-weight: 500; }
        .vp-menu a:hover { background: rgba(16,185,129,0.16); color: #ffffff; }
        .vp-reopen {
          display: none; position: fixed; top: 8px; inset-inline-end: 12px; z-index: 2147483645;
          height: 28px; padding: 0 12px; border-radius: 999px;
          border: 1px solid rgba(16,185,129,0.55); background: rgba(6,17,15,0.94); backdrop-filter: blur(10px);
          color: #6ee7b7; font: 600 11.5px/1 inherit; cursor: pointer;
          box-shadow: 0 6px 18px rgba(0,0,0,0.38);
        }
        .vp-reopen.show { display: inline-flex; align-items: center; gap: 6px; }
        .vp-user-chip {
          display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px;
          border-radius: 999px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.08);
          font-size: 11.5px; color: #cbd5e1;
        }
        .vp-avatar {
          width: 17px; height: 17px; border-radius: 999px; background: rgba(16,185,129,0.22); color: #6ee7b7;
          display: inline-flex; align-items: center; justify-content: center; font-weight: 700; font-size: 10px;
        }
        @media (max-width: 820px) { .vp-hide-sm { display: none !important; } }
        @media (max-width: 560px) {
          .vp-bar { padding: 0 6px; gap: 4px; }
          .vp-grp { gap: 3px; }
          .vp-item { padding: 0 7px; gap: 4px; font-size: 11.5px; }
          .vp-brand { padding-inline: 4px 6px; }
          .vp-edit-label { max-width: 108px; }
          .vp-btn-lbl-sm { display: none; }
        }
      `;
      shadow.appendChild(styleEl);

      const mkSvg = (paths, size = 14) => {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = doc.createElementNS(ns, 'svg');
        svg.setAttribute('width', String(size));
        svg.setAttribute('height', String(size));
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.style.flexShrink = '0';
        (Array.isArray(paths) ? paths : [paths]).forEach((d) => {
          const p = doc.createElementNS(ns, 'path');
          p.setAttribute('d', d);
          svg.appendChild(p);
        });
        return svg;
      };

      // Clean top offset helper (offsets fixed & sticky top navbars cleanly and restores on collapse/studio)
      const baseInlinePadTop = doc.documentElement.style.paddingTop || '';
      const baseComputedPadTop = parseFloat(window.getComputedStyle(doc.documentElement).paddingTop) || 0;
      const shiftedNavMap = new Map();
      const applyTopOffset = (px) => {
        doc.documentElement.style.setProperty('--vp-fe-bar-h', px > 0 ? `${px}px` : '0px');
        if (px > 0) {
          doc.documentElement.style.paddingTop = `${Math.round(baseComputedPadTop + px)}px`;
        } else {
          doc.documentElement.style.paddingTop = baseInlinePadTop;
        }
        const candidates = new Set(doc.querySelectorAll('header, nav, .navbar, .site-header, [data-sticky], .sticky-top, .fixed-top'));
        try {
          if (doc.body) {
            Array.from(doc.body.children).forEach((child) => {
              if (!child || child === host || child.id === 'vyplo-fe-adminbar-host') return;
              const cs = window.getComputedStyle(child);
              if (cs && (cs.position === 'fixed' || cs.position === 'sticky')) candidates.add(child);
            });
          }
        } catch {}
        candidates.forEach((el) => {
          if (!el || el === host || el.id === 'vyplo-fe-adminbar-host') return;
          try {
            if (!shiftedNavMap.has(el)) {
              const cs = window.getComputedStyle(el);
              const pos = cs.position;
              const topVal = parseFloat(cs.top);
              const rect = el.getBoundingClientRect();
              if ((pos === 'fixed' || pos === 'sticky') && Number.isFinite(topVal) && topVal >= -1 && topVal <= 8 && rect.height <= 240) {
                shiftedNavMap.set(el, {
                  origTop: el.style.getPropertyValue('top'),
                  origPriority: el.style.getPropertyPriority('top'),
                  baseTop: topVal,
                });
              }
            }
          } catch {}
        });
        shiftedNavMap.forEach((meta, el) => {
          if (!doc.contains(el)) {
            shiftedNavMap.delete(el);
            return;
          }
          if (px > 0) {
            el.style.setProperty('top', `${Math.round(meta.baseTop + px)}px`, 'important');
          } else if (meta.origTop) {
            el.style.setProperty('top', meta.origTop, meta.origPriority || '');
          } else {
            el.style.removeProperty('top');
          }
        });
      };

      const BAR_I18N = {
        en: { editPage: 'Edit Page', editPost: 'Edit Post', editCollection: 'Edit Collection', admin: 'Admin', newBtn: 'New', newPost: 'New Post', newPage: 'New Page', uploadMedia: 'Upload Media', newForm: 'New Form', clickEdit: 'Click-to-Edit', dash: 'Dashboard', hideBar: 'Hide Admin Bar', leads: 'Leads', comments: 'Pending Comments', posts: 'Published Posts' },
        fr: { editPage: 'Modifier la page', editPost: 'Modifier l’article', editCollection: 'Modifier la collection', admin: 'Admin', newBtn: 'Nouveau', newPost: 'Nouvel article', newPage: 'Nouvelle page', uploadMedia: 'Médias', newForm: 'Nouveau formulaire', clickEdit: 'Modifier au clic', dash: 'Tableau de bord', hideBar: 'Masquer la barre', leads: 'Messages', comments: 'Commentaires en attente', posts: 'Articles publiés' },
        ar: { editPage: 'تعديل الصفحة', editPost: 'تعديل المقال', editCollection: 'تعديل المجموعة', admin: 'لوحة التحكم', newBtn: 'جديد', newPost: 'مقال جديد', newPage: 'صفحة جديدة', uploadMedia: 'رفع وسائط', newForm: 'نموذج جديد', clickEdit: 'تعديل بالنقر', dash: 'لوحة التحكم', hideBar: 'إخفاء الشريط', leads: 'رسائل', comments: 'تعليقات معلقة', posts: 'مقالات منشورة' },
        es: { editPage: 'Editar página', editPost: 'Editar artículo', editCollection: 'Editar colección', admin: 'Admin', newBtn: 'Nuevo', newPost: 'Nuevo artículo', newPage: 'Nueva página', uploadMedia: 'Subir medios', newForm: 'Nuevo formulario', clickEdit: 'Editar al clic', dash: 'Panel', hideBar: 'Ocultar barra', leads: 'Mensajes', comments: 'Comentarios pendientes', posts: 'Artículos publicados' },
        pt: { editPage: 'Editar página', editPost: 'Editar artigo', editCollection: 'Editar coleção', admin: 'Admin', newBtn: 'Novo', newPost: 'Novo artigo', newPage: 'Nova página', uploadMedia: 'Enviar mídia', newForm: 'Novo formulário', clickEdit: 'Editar ao clicar', dash: 'Painel', hideBar: 'Ocultar barra', leads: 'Leads', comments: 'Comentários pendentes', posts: 'Artigos publicados' },
        zh: { editPage: '编辑页面', editPost: '编辑文章', editCollection: '编辑集合', admin: '管理', newBtn: '新建', newPost: '新文章', newPage: '新页面', uploadMedia: '上传媒体', newForm: '新表单', clickEdit: '点击编辑', dash: '仪表盘', hideBar: '隐藏管理栏', leads: '线索', comments: '待审评论', posts: '已发布文章' },
        ja: { editPage: 'ページ編集', editPost: '記事編集', editCollection: 'コレクション編集', admin: '管理', newBtn: '新規', newPost: '新規記事', newPage: '新規ページ', uploadMedia: 'メディア', newForm: '新規フォーム', clickEdit: 'クリック編集', dash: 'ダッシュボード', hideBar: 'バーを隠す', leads: 'リード', comments: '保留コメント', posts: '公開記事' },
        de: { editPage: 'Seite bearbeiten', editPost: 'Beitrag bearbeiten', editCollection: 'Sammlung bearbeiten', admin: 'Admin', newBtn: 'Neu', newPost: 'Neuer Beitrag', newPage: 'Neue Seite', uploadMedia: 'Medien', newForm: 'Neues Formular', clickEdit: 'Klick-Bearbeitung', dash: 'Dashboard', hideBar: 'Leiste ausblenden', leads: 'Anfragen', comments: 'Offene Kommentare', posts: 'Beiträge' },
      };
      const bt = Object.prototype.hasOwnProperty.call(BAR_I18N, sess.adminLang) ? BAR_I18N[sess.adminLang] : BAR_I18N.en;

      const bar = doc.createElement('div');
      bar.className = 'vp-bar';
      bar.setAttribute('dir', isRtlBar ? 'rtl' : 'ltr');

      const leftGrp = doc.createElement('div');
      leftGrp.className = 'vp-grp';

      const dashLink = doc.createElement('a');
      dashLink.className = 'vp-item vp-brand';
      dashLink.href = `${origin}/admin`;
      dashLink.setAttribute('aria-label', bt.dash);
      const brandImg = doc.createElement('img');
      brandImg.src = `${origin}/_vyplo/assets/logo.svg`;
      brandImg.alt = 'Vyplo';
      brandImg.style.cssText = 'height:22px;width:auto;display:block;';
      dashLink.append(brandImg);

      const sep1 = doc.createElement('span');
      sep1.className = 'vp-sep vp-hide-sm';

      const editLink = doc.createElement('a');
      editLink.className = 'vp-item vp-edit-link';
      const editLinkSpan = doc.createElement('span');
      editLinkSpan.className = 'vp-edit-label';
      editLink.append(
        mkSvg(['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z'], 13),
        editLinkSpan
      );
      const applyEntryToEditLink = (entry) => {
        const href = (entry && entry.editUrl ? `${origin}${entry.editUrl}` : firstEditUrl) || `${origin}/admin`;
        editLink.href = href;
        let lbl = bt.admin;
        if (entry && entry.post_type === 'page') lbl = bt.editPage;
        else if (entry && entry.post_type === 'collection') lbl = entry.title ? `${bt.editCollection}: ${entry.title}` : bt.editCollection;
        else if (entry) lbl = bt.editPost;
        else if (firstEditUrl) lbl = bt.editPost;
        editLinkSpan.textContent = lbl;
        editLink.title = lbl;
      };
      onFirstEditUrlChanged = () => {
        if (!activeCurEntry) applyEntryToEditLink(null);
      };
      applyEntryToEditLink(activeCurEntry);

      // + New dropdown
      const newDrop = doc.createElement('div');
      newDrop.className = 'vp-drop vp-hide-sm';
      const newTrigger = doc.createElement('button');
      newTrigger.type = 'button';
      newTrigger.className = 'vp-item';
      newTrigger.append(mkSvg(['M12 5v14', 'M5 12h14'], 13), doc.createTextNode(bt.newBtn));
      const newMenu = doc.createElement('div');
      newMenu.className = 'vp-menu';
      [
        [bt.newPost, `${origin}/admin/posts/new`],
        [bt.newPage, `${origin}/admin/pages/new`],
        [bt.uploadMedia, `${origin}/admin/media`],
        [bt.newForm, `${origin}/admin/forms?new=1`],
      ].forEach(([label, href]) => {
        const a = doc.createElement('a');
        a.href = href;
        a.textContent = label;
        newMenu.appendChild(a);
      });
      newTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        newDrop.classList.toggle('open');
      });
      doc.addEventListener('click', () => newDrop.classList.remove('open'));
      newDrop.append(newTrigger, newMenu);

      const clickEditBtn = doc.createElement('button');
      clickEditBtn.type = 'button';
      clickEditBtn.className = 'vp-item vp-studio-btn';
      clickEditBtn.title = bt.clickEdit;
      clickEditBtn.setAttribute('aria-label', bt.clickEdit);
      const clickEditLbl = doc.createElement('span');
      clickEditLbl.className = 'vp-btn-lbl-sm';
      clickEditLbl.textContent = bt.clickEdit;
      clickEditBtn.append(
        mkSvg(['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M14 14h7v7h-7z', 'M3 14h7v7H3z'], 13),
        clickEditLbl
      );
      syncBarEditTargets = () => {
        pruneDisconnectedEditTargets();
        clickEditBtn.style.display = editTargets.size > 0 ? 'inline-flex' : 'none';
      };
      syncBarEditTargets();

      leftGrp.append(dashLink, sep1, clickEditBtn, editLink, newDrop);

      // Center live notification pills
      const centerGrp = doc.createElement('div');
      centerGrp.className = 'vp-grp vp-hide-sm';
      if (Number(counts.newLeads) > 0) {
        const leadsPill = doc.createElement('a');
        leadsPill.className = 'vp-pill leads';
        leadsPill.href = `${origin}/admin/leads`;
        leadsPill.title = bt.leads;
        const dot = doc.createElement('span');
        dot.className = 'vp-pulse';
        leadsPill.append(
          dot,
          mkSvg(['M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z', 'M22 6l-10 7L2 6'], 12),
          doc.createTextNode(`${counts.newLeads} ${bt.leads}`)
        );
        centerGrp.appendChild(leadsPill);
      }
      if (Number(counts.pendingComments) > 0) {
        const comPill = doc.createElement('a');
        comPill.className = 'vp-pill comments';
        comPill.href = `${origin}/admin/comments`;
        comPill.title = bt.comments;
        comPill.append(
          mkSvg('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 12),
          doc.createTextNode(String(counts.pendingComments))
        );
        centerGrp.appendChild(comPill);
      }
      const postsPill = doc.createElement('a');
      postsPill.className = 'vp-pill';
      postsPill.href = `${origin}/admin/posts`;
      postsPill.title = bt.posts;
      postsPill.append(
        mkSvg(['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6'], 12),
        doc.createTextNode(String(counts.publishedPosts || 0))
      );
      centerGrp.appendChild(postsPill);

      // Right section: User chip + Dashboard + Collapse
      const rightGrp = doc.createElement('div');
      rightGrp.className = 'vp-grp vp-grp-end';
      const uName = sess.user?.display_name || 'Admin';
      const userChip = doc.createElement('span');
      userChip.className = 'vp-user-chip vp-hide-sm';
      const av = doc.createElement('span');
      av.className = 'vp-avatar';
      av.textContent = uName.slice(0, 1).toUpperCase();
      userChip.append(av, doc.createTextNode(uName));

      const adminLink = doc.createElement('a');
      adminLink.className = 'vp-item';
      adminLink.href = `${origin}/admin`;
      adminLink.title = bt.dash;
      adminLink.setAttribute('aria-label', bt.dash);
      const adminLbl = doc.createElement('span');
      adminLbl.className = 'vp-btn-lbl-sm';
      adminLbl.textContent = bt.dash;
      adminLink.append(adminLbl, mkSvg(['M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6', 'M15 3h6v6', 'M10 14L21 3'], 12));

      const collapseBtn = doc.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'vp-item';
      collapseBtn.title = bt.hideBar;
      collapseBtn.setAttribute('aria-label', bt.hideBar);
      collapseBtn.appendChild(mkSvg('M18 15l-6-6-6 6', 14));

      const reopenBtn = doc.createElement('button');
      reopenBtn.type = 'button';
      reopenBtn.className = 'vp-reopen';
      reopenBtn.setAttribute('aria-label', 'Vyplo');
      const reopenLogo = doc.createElement('img');
      reopenLogo.src = `${origin}/_vyplo/assets/mascot.svg`;
      reopenLogo.alt = 'Vyplo';
      reopenLogo.style.cssText = 'height:16px;width:16px;display:block;';
      reopenBtn.append(reopenLogo, doc.createTextNode('Vyplo'));

      let barCollapsed = false;

      const syncBarVisibility = () => {
        bar.classList.toggle('hidden', barCollapsed);
        reopenBtn.classList.toggle('show', barCollapsed);
        applyTopOffset(barCollapsed ? 0 : 42);
      };

      collapseBtn.addEventListener('click', () => {
        barCollapsed = true;
        syncBarVisibility();
      });
      reopenBtn.addEventListener('click', () => {
        barCollapsed = false;
        syncBarVisibility();
      });

      rightGrp.append(userChip, adminLink, collapseBtn);
      bar.append(leftGrp, centerGrp, rightGrp);
      shadow.append(bar, reopenBtn);
      doc.body.appendChild(host);
      // Defer initial header style mutation until SSR hydration completes (prevents React/Next/Nuxt hydration warnings)
      if (doc.readyState === 'complete') {
        setTimeout(() => { if (!barCollapsed) syncBarVisibility(); }, 80);
      } else {
        window.addEventListener('load', () => {
          setTimeout(() => { if (!barCollapsed) syncBarVisibility(); }, 80);
        }, { once: true });
      }
      let resizeOffsetTimer = null;
      window.addEventListener('resize', () => {
        if (barCollapsed || !doc.contains(host)) return;
        clearTimeout(resizeOffsetTimer);
        resizeOffsetTimer = setTimeout(() => applyTopOffset(42), 80);
      });

      // SPA route change observer (React Router, Next.js App Router, Nuxt, Astro ViewTransitions)
      let lastObservedPath = location.pathname || '/';
      let routeSeq = 0;
      const syncRouteSession = () => {
        const nextPath = location.pathname || '/';
        if (nextPath === lastObservedPath) return;
        lastObservedPath = nextPath;
        const seq = ++routeSeq;
        firstEditUrl = null;
        activeCurEntry = null;
        applyEntryToEditLink(null);
        setTimeout(() => {
          hydrateBlocks();
          if (!barCollapsed && doc.contains(host)) applyTopOffset(42);
        }, 60);
        const rp = new URLSearchParams();
        rp.set('path', nextPath);
        getJson(`${origin}/api/admin/session?${rp.toString()}`, { credentials: 'include', mode: 'cors' }).then((nextSess) => {
          if (seq !== routeSeq) return;
          if (!nextSess || !nextSess.authenticated) {
            barCollapsed = true;
            applyTopOffset(0);
            host.remove();
            return;
          }
          activeCurEntry = nextSess.currentEntry || null;
          applyEntryToEditLink(activeCurEntry);
        });
      };
      try {
        if (!window.__vyploSpaHooked) {
          window.__vyploSpaHooked = true;
          const origPush = history.pushState.bind(history);
          const origReplace = history.replaceState.bind(history);
          history.pushState = function (...a) {
            const r = origPush(...a);
            window.dispatchEvent(new Event('vyplo:routechange'));
            return r;
          };
          history.replaceState = function (...a) {
            const r = origReplace(...a);
            window.dispatchEvent(new Event('vyplo:routechange'));
            return r;
          };
        }
        window.addEventListener('popstate', syncRouteSession);
        window.addEventListener('vyplo:routechange', syncRouteSession);
      } catch {}

      // Click-to-Edit highlighter for `data-vyplo*` hydrated blocks
      let clickEditOn = false;
      const onBlockClick = (e) => {
        if (!clickEditOn) return;
        let node = e.target;
        while (node && node !== doc.body) {
          if (editTargets.has(node)) {
            e.preventDefault();
            e.stopPropagation();
            window.open(editTargets.get(node).href, '_blank', 'noopener,noreferrer');
            return;
          }
          node = node.parentElement;
        }
      };
      doc.addEventListener('click', onBlockClick, true);
      clickEditBtn.addEventListener('click', () => {
        pruneDisconnectedEditTargets();
        clickEditOn = !clickEditOn;
        clickEditBtn.classList.toggle('active', clickEditOn);
        editTargets.forEach((info, el) => {
          el.style.outline = clickEditOn ? '2px dashed #10b981' : '';
          el.style.outlineOffset = clickEditOn ? '4px' : '';
          el.style.cursor = clickEditOn ? 'pointer' : '';
          if (clickEditOn) el.setAttribute('title', info.label);
        });
      });
    });
  };

  window.__vyploRenderDynamicForm = renderDynamicForm;
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', hydrate);
  else hydrate();
})();
