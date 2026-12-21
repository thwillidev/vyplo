/**
 * Lightweight client-side interactions for Vyplo (Zero dependencies)
 */
(function () {
  const html = document.documentElement;

  // 1. Public Dark / Light Mode toggle (explicitly sets light or dark so contrast is always guaranteed)
  const themeBtn = document.getElementById('pub-theme-toggle');
  const syncThemeBtnIcon = (mode) => {
    if (!themeBtn) return;
    const isDark = mode === 'dark';
    themeBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    themeBtn.setAttribute('title', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    themeBtn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    const svg = themeBtn.querySelector('svg');
    if (svg) {
      svg.textContent = '';
      const ns = 'http://www.w3.org/2000/svg';
      if (isDark) {
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', '12'); c.setAttribute('cy', '12'); c.setAttribute('r', '4');
        const p = document.createElementNS(ns, 'path');
        p.setAttribute('d', 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41');
        svg.append(c, p);
      } else {
        const p = document.createElementNS(ns, 'path');
        p.setAttribute('d', 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z');
        svg.append(p);
      }
    }
  };
  const savedTheme = localStorage.getItem('vyplo_pub_theme');
  const initialTheme = savedTheme === 'dark' ? 'dark' : 'light';
  if (savedTheme === 'dark' || savedTheme === 'light') {
    html.setAttribute('data-theme', savedTheme);
  }
  syncThemeBtnIcon(initialTheme);
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const cur = html.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      const next = cur === 'dark' ? 'light' : 'dark';
      html.setAttribute('data-theme', next);
      syncThemeBtnIcon(next);
      try { localStorage.setItem('vyplo_pub_theme', next); } catch {}
    });
  }

  // 2. Public Reader Font-Size Zoom (A- / A+)
  const ZOOM_STEPS = [85, 100, 115, 125];
  const normalizeZoom = (v) => (v === 90 ? 85 : v === 112 ? 115 : ZOOM_STEPS.includes(v) ? v : 100);
  const zDec = document.getElementById('pub-zoom-dec');
  const zInc = document.getElementById('pub-zoom-inc');
  const applyPubZoom = (val) => {
    const clean = normalizeZoom(val);
    html.setAttribute('data-vp-zoom', String(clean));
    if (zDec) zDec.disabled = clean <= ZOOM_STEPS[0];
    if (zInc) zInc.disabled = clean >= ZOOM_STEPS[ZOOM_STEPS.length - 1];
    try { localStorage.setItem('vyplo_pub_zoom', String(clean)); } catch {}
  };
  const savedZoom = parseInt(localStorage.getItem('vyplo_pub_zoom') || '100', 10);
  applyPubZoom(savedZoom);
  if (zDec) {
    zDec.addEventListener('click', () => {
      const cur = parseInt(html.getAttribute('data-vp-zoom') || '100', 10);
      const idx = ZOOM_STEPS.indexOf(cur);
      if (idx > 0) applyPubZoom(ZOOM_STEPS[idx - 1]);
    });
  }
  if (zInc) {
    zInc.addEventListener('click', () => {
      const cur = parseInt(html.getAttribute('data-vp-zoom') || '100', 10);
      const idx = ZOOM_STEPS.indexOf(cur);
      if (idx >= 0 && idx < ZOOM_STEPS.length - 1) applyPubZoom(ZOOM_STEPS[idx + 1]);
    });
  }

  // 3. Copy URL button helper (Social Share bar) with HTTP fallback & visual check
  document.querySelectorAll('[data-copy-url]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.getAttribute('data-copy-url') || window.location.href;
      let ok = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(url);
          ok = true;
        }
      } catch {}
      if (!ok) {
        try {
          const ta = document.createElement('textarea');
          ta.value = url;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {}
      }
      if (ok) {
        const labelSpan = btn.querySelector('span');
        const origText = labelSpan ? labelSpan.textContent : '';
        btn.classList.add('copied');
        if (labelSpan) labelSpan.textContent = '✓';
        setTimeout(() => {
          btn.classList.remove('copied');
          if (labelSpan && origText) labelSpan.textContent = origText;
        }, 1600);
      }
    });
  });

  // 4. Public Comment Submission (POST /api/comments)
  const commentForm = document.getElementById('vp-public-comment-form');
  if (commentForm) {
    commentForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const statusEl = document.getElementById('vp-comment-status');
      const submitBtn = commentForm.querySelector('button[type="submit"]');
      const cid = Number(commentForm.getAttribute('data-content-id') || 0);
      const author_name = commentForm.querySelector('[name="author_name"]')?.value?.trim() || '';
      const author_email = commentForm.querySelector('[name="author_email"]')?.value?.trim() || '';
      const body = commentForm.querySelector('[name="body"]')?.value?.trim() || '';
      if (!cid || !author_name || !body) return;
      if (submitBtn) submitBtn.disabled = true;
      if (statusEl) statusEl.textContent = '...';
      try {
        const res = await fetch('/api/comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content_id: cid, author_name, author_email, body }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          commentForm.reset();
          if (statusEl) {
            statusEl.style.color = 'var(--accent)';
            statusEl.textContent = 'Thank you! Your comment has been submitted for moderation.';
          }
        } else if (statusEl) {
          statusEl.style.color = '#dc2626';
          statusEl.textContent = json.error || 'Could not post comment.';
        }
      } catch {
        if (statusEl) {
          statusEl.style.color = '#dc2626';
          statusEl.textContent = 'Network error. Please try again.';
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // 5. Forms Pro SSR Runtime (Conditional Logic + Time-Trap + Turnstile + AJAX Submit)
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

  const isTruthyCheckbox = (val) =>
    val === true ||
    val === 1 ||
    val === '1' ||
    (typeof val === 'string' && /^(true|on|yes)$/i.test(val.trim()));

  const evalFormCondition = (op, rawVal, expected) => {
    const normOp = String(op || 'equals').trim().toLowerCase();
    if (normOp === 'checked') return isTruthyCheckbox(rawVal);
    if (normOp === 'not_empty') {
      if (typeof rawVal === 'boolean') return rawVal;
      return String(rawVal == null ? '' : rawVal).trim().length > 0;
    }
    const actual =
      typeof rawVal === 'boolean'
        ? rawVal
          ? 'true'
          : 'false'
        : String(rawVal == null ? '' : rawVal).trim();
    const exp = String(expected == null ? '' : expected).trim();
    if (normOp === 'equals') return actual.toLowerCase() === exp.toLowerCase();
    if (normOp === 'not_equals') return actual.toLowerCase() !== exp.toLowerCase();
    if (normOp === 'contains') return actual.toLowerCase().includes(exp.toLowerCase());
    return true;
  };

  const readFormSnapshot = (form) => {
    const snap = Object.create(null);
    form.querySelectorAll('input, select, textarea').forEach((el) => {
      const name = el.name;
      if (!name || name === '_gotcha' || name === '_ts' || name === 'cf-turnstile-response') return;
      const wrap = el.closest('.vp-df-field');
      if (el.disabled || (wrap && wrap.hidden)) return;
      if (el.type === 'checkbox') {
        snap[name] = Boolean(el.checked);
      } else if (el.type === 'radio') {
        if (el.checked) snap[name] = String(el.value || '').trim();
        else if (!Object.prototype.hasOwnProperty.call(snap, name)) snap[name] = '';
      } else {
        snap[name] = String(el.value || '').trim();
      }
    });
    return snap;
  };

  const syncFormConditions = (form) => {
    const condWraps = form.querySelectorAll('.vp-df-field[data-cond-field]');
    if (!condWraps.length) return;
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      const snap = readFormSnapshot(form);
      condWraps.forEach((wrap) => {
        const target = (wrap.getAttribute('data-cond-field') || '').trim().toLowerCase();
        if (!target) return;
        const op = wrap.getAttribute('data-cond-op') || 'equals';
        const expected = wrap.getAttribute('data-cond-val') || '';
        const visible = evalFormCondition(op, snap[target], expected);
        if (wrap.hidden === visible) {
          wrap.hidden = !visible;
          changed = true;
        }
        wrap.querySelectorAll('input, select, textarea').forEach((ctrl) => {
          if (ctrl.disabled === visible) {
            ctrl.disabled = !visible;
            changed = true;
          }
        });
      });
      if (!changed) break;
    }
  };

  const clearDynFormErrors = (form, statusEl) => {
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.className = 'vp-df-status';
    }
    form.querySelectorAll('.vp-df-field-err').forEach((el) => el.remove());
    form.querySelectorAll('[aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
  };

  const resetFormTurnstile = (form) => {
    try {
      const widget = form.querySelector('.cf-turnstile');
      if (widget && window.turnstile && typeof window.turnstile.reset === 'function') {
        window.turnstile.reset(widget);
      }
    } catch {}
  };

  document.querySelectorAll('.vp-dyn-form[data-vyplo-form-ssr="1"]').forEach((form) => {
    const tsInput = form.querySelector('.vp-df-ts');
    if (tsInput) tsInput.value = String(Date.now());

    const submitBtn = form.querySelector('.vp-df-submit') || form.querySelector('button[type="submit"]');
    const origLabel = submitBtn ? submitBtn.textContent : 'Submit';
    const statusEl = form.querySelector('.vp-df-status');

    syncFormConditions(form);
    form.addEventListener('input', () => syncFormConditions(form));
    form.addEventListener('change', () => syncFormConditions(form));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncFormConditions(form);
      if (submitBtn && submitBtn.disabled) return;
      clearDynFormErrors(form, statusEl);

      if (typeof form.checkValidity === 'function' && !form.checkValidity()) {
        if (typeof form.reportValidity === 'function') form.reportValidity();
        return;
      }

      const payload = Object.create(null);
      form.querySelectorAll('input, select, textarea').forEach((el) => {
        const name = el.name;
        if (!name || el.disabled) return;
        if (name === '_gotcha' || name === '_ts' || name === 'cf-turnstile-response') return;
        const wrap = el.closest('.vp-df-field');
        if (wrap && wrap.hidden) return;
        if (el.type === 'checkbox') {
          payload[name] = Boolean(el.checked);
        } else if (el.type === 'radio') {
          if (el.checked) payload[name] = el.value;
          else if (!Object.prototype.hasOwnProperty.call(payload, name)) payload[name] = '';
        } else {
          payload[name] = el.tagName === 'TEXTAREA' ? el.value : el.value.trim();
        }
      });

      const hpInput = form.querySelector('input[name="_gotcha"]');
      payload._gotcha = hpInput ? String(hpInput.value || '') : '';
      payload._ts = tsInput ? String(tsInput.value || '') : String(Date.now());
      payload._page_url = window.location.href;
      payload.page_url = window.location.href;
      payload.lang = (html.lang || 'en').slice(0, 5);

      const tsResp = form.querySelector('input[name="cf-turnstile-response"]');
      if (tsResp && tsResp.value) {
        payload['cf-turnstile-response'] = tsResp.value;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.setAttribute('aria-busy', 'true');
        submitBtn.textContent = 'Sending...';
      }

      const slug = form.getAttribute('data-form-slug') || '';
      const actionUrl = form.getAttribute('action') || `/api/forms/${encodeURIComponent(slug)}/submit`;

      try {
        const res = await fetch(actionUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json && json.ok) {
          if (json.confirmation_type === 'redirect') {
            const redir = safeRedirectUrl(json.confirmation_redirect);
            if (redir) {
              window.location.assign(redir);
              return;
            }
          }
          if (statusEl) {
            statusEl.className = 'vp-df-status is-ok';
            statusEl.setAttribute('role', 'status');
            statusEl.textContent = json.confirmation_message || 'Thank you! Your submission has been received.';
          }
          form.reset();
          if (tsInput) tsInput.value = String(Date.now());
          syncFormConditions(form);
          resetFormTurnstile(form);
          return;
        }

        if (json && json.errors && typeof json.errors === 'object') {
          let firstBad = null;
          const allFieldWraps = Array.from(form.querySelectorAll('.vp-df-field'));
          Object.keys(json.errors).forEach((fname) => {
            const wrap = allFieldWraps.find((w) => w.getAttribute('data-field-name') === fname);
            if (!wrap || wrap.hidden) return;
            const ctrl = wrap.querySelector('input, select, textarea');
            if (ctrl) {
              ctrl.setAttribute('aria-invalid', 'true');
              if (!firstBad) firstBad = ctrl;
            }
            const errDiv = document.createElement('div');
            errDiv.className = 'vp-df-field-err';
            errDiv.setAttribute('role', 'alert');
            errDiv.textContent = String(json.errors[fname] || 'Invalid value');
            wrap.appendChild(errDiv);
          });
          if (firstBad) firstBad.focus();
        }
        if (statusEl) {
          statusEl.className = 'vp-df-status is-err';
          statusEl.setAttribute('role', 'alert');
          statusEl.textContent = (json && json.error) || 'Submission failed. Please check your entries and try again.';
        }
        resetFormTurnstile(form);
      } catch {
        if (statusEl) {
          statusEl.className = 'vp-df-status is-err';
          statusEl.setAttribute('role', 'alert');
          statusEl.textContent = 'Network error. Please try again.';
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.removeAttribute('aria-busy');
          submitBtn.textContent = origLabel;
        }
      }
    });
  });
})();
