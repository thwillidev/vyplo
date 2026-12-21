/**
 * Vyplo Client JS (Zero Dependencies)
 * - Top Admin Bar, Collapsible Accordion Sidebar + Hover Flyouts + Mobile Drawer
 * - Ctrl+K Command Palette & Dark/Light Admin Theme
 * - Gutenberg-Style Editor: + Block Inserter, Right Inspector, Live 0-100 SEO Score,
 *   Word Count & Reading Time, Media Picker Modal, Auto-Translate
 * - Media Library Grid/List + Detailed SEO Modal
 */
(function () {
  function encodeMediaPath(storageKey) {
    return String(storageKey || '')
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  let toastTimer = null;
  function toast(msg, opts = {}) {
    const el = document.getElementById('adm-toast');
    if (!el) return;
    if (toastTimer) clearTimeout(toastTimer);
    el.textContent = '';
    const span = document.createElement('span');
    span.textContent = String(msg || '');
    el.appendChild(span);
    if (opts && opts.href) {
      const a = document.createElement('a');
      a.href = String(opts.href);
      a.textContent = String(opts.linkText || 'View ↗');
      if (opts.target !== '_self') {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      el.appendChild(a);
    }
    el.style.display = 'inline-flex';
    const dur = Number(opts?.duration) || (opts?.href ? 6500 : 3000);
    toastTimer = setTimeout(() => { el.style.display = 'none'; }, dur);
  }

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    if (meta && meta.getAttribute('content')) return meta.getAttribute('content');
    const inp = document.querySelector('input[name="csrf_token"], input[name="_csrf"]');
    return inp ? String(inp.value || '') : '';
  }

  function apiHeaders(extra = {}) {
    const h = { Accept: 'application/json', ...extra };
    const tok = getCsrfToken();
    if (tok) h['X-CSRF-Token'] = tok;
    return h;
  }

  // 0. Top Admin Bar Click-Toggle Dropdowns (+ New, Language, Profile — works on click + touch)
  document.querySelectorAll('.vp-ab-drop > .vp-ab-item').forEach((trigger) => {
    trigger.setAttribute('aria-expanded', 'false');
    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const wrap = trigger.closest('.vp-ab-drop');
      if (!wrap) return;
      const willOpen = !wrap.classList.contains('open');
      document.querySelectorAll('.vp-ab-drop.open').forEach((other) => {
        other.classList.remove('open');
        other.querySelector(':scope > .vp-ab-item')?.setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        wrap.classList.add('open');
        trigger.setAttribute('aria-expanded', 'true');
      }
    });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('.vp-ab-drop')) {
      document.querySelectorAll('.vp-ab-drop.open').forEach((d) => {
        d.classList.remove('open');
        d.querySelector(':scope > .vp-ab-item')?.setAttribute('aria-expanded', 'false');
      });
    }
  });

  // 1. Admin Dark/Light Theme & Accessibility Text-Size Zoom (A- / 100% / A+)
  const admThemeBtn = document.getElementById('adm-theme-btn');
  function syncAdmThemeIcon(mode) {
    const svg = admThemeBtn?.querySelector('svg');
    if (!svg) return;
    svg.textContent = '';
    const ns = 'http://www.w3.org/2000/svg';
    if (mode === 'dark') {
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
  if (localStorage.getItem('vy_adm_theme') === 'dark') {
    document.documentElement.setAttribute('data-adm-theme', 'dark');
    syncAdmThemeIcon('dark');
  } else {
    syncAdmThemeIcon('light');
  }
  admThemeBtn?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-adm-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-adm-theme', next);
    localStorage.setItem('vy_adm_theme', next);
    syncAdmThemeIcon(next);
  });

  const ZOOM_LEVELS = [85, 100, 115, 125];
  const normalizeAdminZoom = (v) => {
    const n = Number(v);
    if (n === 90) return 85;
    if (n === 112) return 115;
    return ZOOM_LEVELS.includes(n) ? n : 100;
  };
  const zoomDecBtn = document.getElementById('adm-zoom-dec');
  const zoomIncBtn = document.getElementById('adm-zoom-inc');
  const zoomResetBtn = document.getElementById('adm-zoom-reset');
  function applyAdminZoom(level) {
    const z = normalizeAdminZoom(level);
    document.documentElement.setAttribute('data-vp-zoom', String(z));
    try { localStorage.setItem('vyplo_adm_zoom', String(z)); } catch {}
    if (zoomResetBtn) zoomResetBtn.textContent = z + '%';
    if (zoomDecBtn) {
      const atMin = z <= ZOOM_LEVELS[0];
      zoomDecBtn.disabled = atMin;
      zoomDecBtn.setAttribute('aria-disabled', atMin ? 'true' : 'false');
    }
    if (zoomIncBtn) {
      const atMax = z >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
      zoomIncBtn.disabled = atMax;
      zoomIncBtn.setAttribute('aria-disabled', atMax ? 'true' : 'false');
    }
  }
  try {
    const savedZoom = localStorage.getItem('vyplo_adm_zoom');
    if (savedZoom) applyAdminZoom(savedZoom);
    else applyAdminZoom(100);
  } catch { applyAdminZoom(100); }
  zoomDecBtn?.addEventListener('click', () => {
    const cur = normalizeAdminZoom(document.documentElement.getAttribute('data-vp-zoom') || 100);
    const idx = Math.max(0, ZOOM_LEVELS.indexOf(cur) - 1);
    applyAdminZoom(ZOOM_LEVELS[idx]);
  });
  zoomIncBtn?.addEventListener('click', () => {
    const cur = normalizeAdminZoom(document.documentElement.getAttribute('data-vp-zoom') || 100);
    const found = ZOOM_LEVELS.indexOf(cur);
    const idx = Math.min(ZOOM_LEVELS.length - 1, (found < 0 ? 1 : found) + 1);
    applyAdminZoom(ZOOM_LEVELS[idx]);
  });
  zoomResetBtn?.addEventListener('click', () => applyAdminZoom(100));

  // 1B. Global Styled Tooltip Engine ([data-tip] + optional [data-kbd])
  const tooltipEl = document.getElementById('vp-tooltip');
  if (tooltipEl) {
    let tipTimer = null;
    let activeTipTarget = null;
    let lastPointerType = 'mouse';
    const isTouchEnv = () => {
      try {
        return lastPointerType === 'touch' || window.matchMedia?.('(hover: none)')?.matches;
      } catch {
        return lastPointerType === 'touch';
      }
    };
    const hideTip = () => {
      if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
      activeTipTarget = null;
      tooltipEl.classList.remove('open');
    };
    const showTipFor = (el) => {
      if (!el || isTouchEnv()) return;
      const text = el.getAttribute('data-tip');
      if (!text) return;
      const kbdText = el.getAttribute('data-kbd') || '';
      tooltipEl.textContent = '';
      const span = document.createElement('span');
      span.textContent = text;
      tooltipEl.appendChild(span);
      if (kbdText) {
        const kbd = document.createElement('kbd');
        kbd.textContent = kbdText;
        tooltipEl.appendChild(kbd);
      }
      tooltipEl.style.left = '-9999px';
      tooltipEl.style.top = '-9999px';
      tooltipEl.classList.add('open');
      const r = el.getBoundingClientRect();
      const tw = Math.min(tooltipEl.offsetWidth || 120, window.innerWidth - 16);
      const th = tooltipEl.offsetHeight || 28;
      let left = r.left + r.width / 2 - tw / 2;
      left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
      let top = r.top - th - 10;
      if (top < 8) top = r.bottom + 10;
      if (top + th > window.innerHeight - 8) top = Math.max(8, window.innerHeight - th - 8);
      tooltipEl.style.left = Math.round(left) + 'px';
      tooltipEl.style.top = Math.round(top) + 'px';
    };
    document.addEventListener('pointerdown', (e) => {
      lastPointerType = e.pointerType || 'mouse';
      hideTip();
    }, true);
    document.addEventListener('pointermove', (e) => {
      if (e.pointerType) lastPointerType = e.pointerType;
    }, { passive: true });
    document.addEventListener('touchend', hideTip, { passive: true });
    document.addEventListener('mouseover', (e) => {
      if (isTouchEnv()) return;
      const target = e.target?.closest?.('[data-tip]');
      if (!target || target === activeTipTarget) return;
      activeTipTarget = target;
      if (tipTimer) clearTimeout(tipTimer);
      tipTimer = setTimeout(() => showTipFor(target), 120);
    });
    document.addEventListener('mouseout', (e) => {
      if (!activeTipTarget) return;
      const rel = e.relatedTarget;
      if (!rel || !activeTipTarget.contains(rel)) hideTip();
    });
    document.addEventListener('focusin', (e) => {
      const target = e.target?.closest?.('[data-tip]');
      if (!target) return;
      let isKeyboardFocus = lastPointerType !== 'touch';
      try { isKeyboardFocus = target.matches(':focus-visible'); } catch {}
      if (!isKeyboardFocus) return;
      activeTipTarget = target;
      if (tipTimer) clearTimeout(tipTimer);
      showTipFor(target);
    });
    document.addEventListener('focusout', hideTip);
    window.addEventListener('scroll', hideTip, true);
    document.addEventListener('keydown', (e) => {
      lastPointerType = 'keyboard';
      if (e.key === 'Escape') hideTip();
    });
  }

  // 2. Collapsible Sidebar, Hover Flyout & Mobile Drawer + Backdrop
  const sidebar = document.getElementById('adm-sidebar');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const mobileMenuBtn = document.getElementById('mobile-menu-btn');
  const collapseSidebarBtn = document.getElementById('sidebar-collapse-btn');
  function syncSidebarInert() {
    if (!sidebar) return;
    if (window.innerWidth <= 960) {
      const isOpen = sidebar.classList.contains('mobile-open');
      sidebar.inert = !isOpen;
    } else {
      sidebar.inert = false;
    }
  }
  function setMobileSidebar(open) {
    if (!sidebar) return;
    const isOpen = Boolean(open);
    sidebar.classList.toggle('mobile-open', isOpen);
    sidebarBackdrop?.classList.toggle('open', isOpen);
    mobileMenuBtn?.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    syncSidebarInert();
  }
  if (sidebar && window.innerWidth > 960 && localStorage.getItem('vy_adm_collapsed') === '1') {
    sidebar.classList.add('collapsed');
  }
  if (collapseSidebarBtn && sidebar) {
    collapseSidebarBtn.setAttribute('aria-expanded', sidebar.classList.contains('collapsed') ? 'false' : 'true');
  }
  if (mobileMenuBtn) mobileMenuBtn.setAttribute('aria-expanded', 'false');
  syncSidebarInert();
  collapseSidebarBtn?.addEventListener('click', () => {
    sidebar?.classList.toggle('collapsed');
    const isCollapsed = Boolean(sidebar?.classList.contains('collapsed'));
    collapseSidebarBtn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    localStorage.setItem('vy_adm_collapsed', isCollapsed ? '1' : '0');
  });

  mobileMenuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setMobileSidebar(!sidebar?.classList.contains('mobile-open'));
  });
  sidebarBackdrop?.addEventListener('click', () => setMobileSidebar(false));
  window.addEventListener('resize', () => {
    if (window.innerWidth > 960 && sidebar?.classList.contains('mobile-open')) {
      setMobileSidebar(false);
    } else {
      syncSidebarInert();
    }
  });
  document.addEventListener('click', (e) => {
    if (window.innerWidth <= 960 && sidebar?.classList.contains('mobile-open')) {
      if (!sidebar.contains(e.target) && !e.target?.closest?.('#mobile-menu-btn')) setMobileSidebar(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar?.classList.contains('mobile-open')) {
      setMobileSidebar(false);
    }
  });

  // Sidebar accordion persistence (keeps active group open)
  const accGroups = Array.from(document.querySelectorAll('.vp-acc-group[data-acc-key]'));
  if (accGroups.length) {
    let savedAcc = {};
    try {
      savedAcc = JSON.parse(localStorage.getItem('vy_adm_acc') || '{}') || {};
    } catch {}
    accGroups.forEach((grp) => {
      const key = grp.getAttribute('data-acc-key');
      const hasActive = Boolean(grp.querySelector('a.active'));
      if (hasActive) {
        grp.classList.add('open');
      } else if (key && typeof savedAcc[key] === 'boolean') {
        grp.classList.toggle('open', savedAcc[key]);
      }
      const btn = grp.querySelector(':scope > .vp-acc-btn');
      if (btn) btn.setAttribute('aria-expanded', grp.classList.contains('open') ? 'true' : 'false');
    });
  }
  // Hybrid Sidebar Hover Flyout (shows submenu on hover for closed groups even when sidebar is expanded — LTR & RTL safe)
  const flyoutEl = document.getElementById('vp-sidebar-flyout');
  let flyoutHideTimer = null;
  let flyoutGroup = null;
  const hideSidebarFlyout = () => {
    if (flyoutHideTimer) { clearTimeout(flyoutHideTimer); flyoutHideTimer = null; }
    flyoutGroup = null;
    flyoutEl?.classList.remove('open');
  };
  const scheduleHideFlyout = () => {
    if (flyoutHideTimer) clearTimeout(flyoutHideTimer);
    flyoutHideTimer = setTimeout(hideSidebarFlyout, 140);
  };
  const openSidebarFlyout = (grp) => {
    if (!flyoutEl || !sidebar || window.innerWidth <= 960) return;
    const isCollapsed = sidebar.classList.contains('collapsed');
    if (!isCollapsed && grp.classList.contains('open')) {
      hideSidebarFlyout();
      return;
    }
    const links = Array.from(grp.querySelectorAll('.vp-acc-panel a'));
    if (!links.length) return;
    if (flyoutHideTimer) { clearTimeout(flyoutHideTimer); flyoutHideTimer = null; }
    flyoutGroup = grp;
    flyoutEl.textContent = '';
    const grpTitle = grp.querySelector(':scope > .vp-acc-btn .vp-label')?.textContent?.trim();
    if (grpTitle) {
      const head = document.createElement('div');
      head.className = 'vp-sidebar-flyout-title';
      head.textContent = grpTitle;
      flyoutEl.appendChild(head);
    }
    links.forEach((orig) => {
      const a = document.createElement('a');
      a.href = orig.getAttribute('href') || '#';
      const labelSpan = orig.querySelector('span:not(.vp-nav-badge)');
      const textSpan = document.createElement('span');
      textSpan.textContent = labelSpan ? labelSpan.textContent : (orig.textContent || '');
      a.appendChild(textSpan);
      const badge = orig.querySelector('.vp-nav-badge');
      if (badge) {
        const bClone = document.createElement('span');
        bClone.className = 'vp-nav-badge';
        bClone.textContent = badge.textContent || '';
        a.appendChild(bClone);
      }
      if (orig.classList.contains('active')) a.className = 'active';
      flyoutEl.appendChild(a);
    });
    flyoutEl.classList.add('open');
    const sRect = sidebar.getBoundingClientRect();
    const gRect = grp.getBoundingClientRect();
    const fw = flyoutEl.offsetWidth || 214;
    const fh = flyoutEl.offsetHeight || 180;
    const isRtl = document.documentElement.getAttribute('dir') === 'rtl';
    let left = isRtl ? sRect.left - fw - 6 : sRect.right + 6;
    left = Math.max(8, Math.min(window.innerWidth - fw - 8, left));
    let top = gRect.top;
    if (top + fh > window.innerHeight - 10) top = Math.max(52, window.innerHeight - fh - 10);
    flyoutEl.style.left = Math.round(left) + 'px';
    flyoutEl.style.top = Math.round(top) + 'px';
  };
  if (flyoutEl && accGroups.length) {
    accGroups.forEach((grp) => {
      grp.addEventListener('mouseenter', () => openSidebarFlyout(grp));
      grp.addEventListener('mouseleave', scheduleHideFlyout);
      grp.addEventListener('focusin', () => openSidebarFlyout(grp));
      grp.addEventListener('focusout', (e) => {
        if (!grp.contains(e.relatedTarget) && !flyoutEl.contains(e.relatedTarget)) scheduleHideFlyout();
      });
    });
    flyoutEl.addEventListener('mouseenter', () => {
      if (flyoutHideTimer) { clearTimeout(flyoutHideTimer); flyoutHideTimer = null; }
    });
    flyoutEl.addEventListener('mouseleave', scheduleHideFlyout);
    flyoutEl.addEventListener('focusout', (e) => {
      if (!flyoutEl.contains(e.relatedTarget) && !flyoutGroup?.contains(e.relatedTarget)) scheduleHideFlyout();
    });
    window.addEventListener('scroll', hideSidebarFlyout, true);
    window.addEventListener('resize', hideSidebarFlyout);
  }

  document.querySelectorAll('.vp-acc-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const grp = btn.closest('.vp-acc-group');
      if (!grp) return;
      hideSidebarFlyout();
      const isOpen = grp.classList.toggle('open');
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      const key = grp.getAttribute('data-acc-key');
      if (key) {
        try {
          const cur = JSON.parse(localStorage.getItem('vy_adm_acc') || '{}') || {};
          cur[key] = isOpen;
          localStorage.setItem('vy_adm_acc', JSON.stringify(cur));
        } catch {}
      }
    });
  });

  // Lot 5A: Auth Language Selector, 3-Step Setup Wizard & Welcome Modal
  const authLangSel = document.getElementById('auth-lang-select');
  if (authLangSel) {
    authLangSel.addEventListener('change', () => {
      const u = new URL(window.location.href);
      u.searchParams.set('ui_lang', authLangSel.value);
      window.location.assign(u.toString());
    });
  }

  const setupForm = document.getElementById('setup-wizard-form');
  if (setupForm) {
    const panels = Array.from(setupForm.querySelectorAll('.vp-wiz-panel[data-wiz-step]'));
    const pills = Array.from(document.querySelectorAll('#wiz-stepper .vp-step-pill[data-step-ind]'));
    const backupWrap = document.getElementById('wiz-backup-wrap');
    const backupInput = document.getElementById('wiz-backup-file');

    let currentWizStep = 1;
    const setWizStep = (step) => {
      currentWizStep = step;
      panels.forEach((p) => p.classList.toggle('active', Number(p.getAttribute('data-wiz-step')) === step));
      pills.forEach((pill) => {
        const idx = Number(pill.getAttribute('data-step-ind'));
        pill.classList.toggle('active', idx === step);
        pill.classList.toggle('done', idx < step);
      });
    };
    const checkTrimmedField = (el) => {
      if (!el) return true;
      if (el.hasAttribute('required') && !String(el.value || '').trim()) {
        el.setCustomValidity('This field cannot be blank.');
        el.reportValidity();
        el.setCustomValidity('');
        return false;
      }
      el.setCustomValidity('');
      return el.reportValidity();
    };
    setupForm.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const t = e.target;
      if (!t || t.tagName === 'BUTTON' || t.tagName === 'TEXTAREA') return;
      if (currentWizStep === 1) {
        e.preventDefault();
        document.getElementById('wiz-next-1')?.click();
      } else if (currentWizStep === 2) {
        e.preventDefault();
        document.getElementById('wiz-next-2')?.click();
      }
    });

    const syncModeCards = () => {
      const checked = setupForm.querySelector('input[name="start_mode"]:checked');
      const val = checked ? checked.value : 'demo';
      setupForm.querySelectorAll('.vp-mode-card').forEach((card) => {
        const radio = card.querySelector('input[name="start_mode"]');
        card.classList.toggle('selected', Boolean(radio && radio.checked));
      });
      if (backupWrap) backupWrap.style.display = val === 'import' ? 'block' : 'none';
      if (backupInput) backupInput.required = val === 'import';
    };
    setupForm.querySelectorAll('input[name="start_mode"]').forEach((r) => r.addEventListener('change', syncModeCards));
    syncModeCards();

    const pwInput = document.getElementById('wiz-password');
    const pwBar = document.getElementById('wiz-pw-bar');
    const pwHint = document.getElementById('wiz-pw-hint');
    if (pwInput && pwBar && pwHint) {
      pwInput.addEventListener('input', () => {
        const v = pwInput.value || '';
        let score = 0;
        if (v.length >= 8) score++;
        if (v.length >= 12) score++;
        if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++;
        if (/\d/.test(v) && /[^A-Za-z0-9]/.test(v)) score++;
        const widths = ['0%', '28%', '52%', '78%', '100%'];
        const colors = ['#ef4444', '#ef4444', '#f59e0b', '#10b981', '#059669'];
        const keys = [
          pwInput.dataset.lblMin || 'Minimum 8 characters',
          pwInput.dataset.lblWeak || 'Weak',
          pwInput.dataset.lblFair || 'Fair',
          pwInput.dataset.lblGood || 'Good',
          pwInput.dataset.lblStrong || 'Strong',
        ];
        const idx = v.length === 0 ? 0 : Math.max(1, score);
        pwBar.style.width = widths[idx];
        pwBar.style.background = colors[idx];
        pwHint.textContent = keys[idx];
      });
    }

    document.getElementById('wiz-next-1')?.addEventListener('click', () => {
      const siteEl = document.getElementById('wiz-site-name');
      if (siteEl && !checkTrimmedField(siteEl)) return;
      const checked = setupForm.querySelector('input[name="start_mode"]:checked');
      if (checked?.value === 'import' && backupInput && !backupInput.reportValidity()) return;
      setWizStep(2);
    });
    document.getElementById('wiz-prev-2')?.addEventListener('click', () => setWizStep(1));
    document.getElementById('wiz-next-2')?.addEventListener('click', () => {
      const ids = ['wiz-username', 'wiz-email', 'wiz-display-name', 'wiz-password'];
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && !(id === 'wiz-password' ? el.reportValidity() : checkTrimmedField(el))) return;
      }
      const sumSite = document.getElementById('wiz-sum-site');
      const sumMode = document.getElementById('wiz-sum-mode');
      const sumAdmin = document.getElementById('wiz-sum-admin');
      if (sumSite) sumSite.textContent = (document.getElementById('wiz-site-name')?.value || '').trim() || 'Vyplo';
      if (sumMode) {
        const m = setupForm.querySelector('input[name="start_mode"]:checked')?.value || 'demo';
        sumMode.textContent = sumMode.dataset[`lbl${m.charAt(0).toUpperCase()}${m.slice(1)}`] || m;
      }
      if (sumAdmin) {
        const dn = (document.getElementById('wiz-display-name')?.value || '').trim();
        const un = (document.getElementById('wiz-username')?.value || '').trim();
        sumAdmin.textContent = dn && un ? `${dn} (@${un})` : (dn || un);
      }
      setWizStep(3);
    });
    document.getElementById('wiz-prev-3')?.addEventListener('click', () => setWizStep(2));
  }

  const welcomeModal = document.getElementById('welcome-modal');
  if (welcomeModal) {
    const closeWelcome = () => {
      welcomeModal.classList.remove('open');
      try {
        const u = new URL(window.location.href);
        if (u.searchParams.has('welcome') || u.searchParams.has('start')) {
          u.searchParams.delete('welcome');
          u.searchParams.delete('start');
          window.history.replaceState({}, '', u.pathname + (u.search ? u.search : ''));
        }
      } catch {}
    };
    document.getElementById('welcome-close-btn')?.addEventListener('click', closeWelcome);
    welcomeModal.addEventListener('click', (e) => {
      if (e.target === welcomeModal) closeWelcome();
    });
  }

  // Lot 5B: WebAuthn Passkeys & 2FA TOTP Client Handlers
  const b64uToBuf = (b64u) => {
    const clean = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  };
  const bufToB64u = (buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  };

  // Lot 5B-bis: Google-Style Adaptive Login Switcher
  const switchMethodBtn = document.getElementById('auth-switch-method-btn');
  const methodChooser = document.getElementById('auth-method-chooser');
  const authPanels = Array.from(document.querySelectorAll('[data-auth-panel]'));
  if (authPanels.length) {
    const showAuthPanel = (name) => {
      const hasTarget = authPanels.some((p) => p.getAttribute('data-auth-panel') === name);
      const active = hasTarget ? name : 'password';
      authPanels.forEach((p) => {
        p.style.display = p.getAttribute('data-auth-panel') === active ? 'block' : 'none';
      });
      if (methodChooser) methodChooser.style.display = 'none';
    };
    let prefAuth = 'password';
    try {
      if (localStorage.getItem('vy_pref_auth') === 'passkey') prefAuth = 'passkey';
    } catch {}
    showAuthPanel(prefAuth);

    switchMethodBtn?.addEventListener('click', () => {
      if (!methodChooser) return;
      methodChooser.style.display = methodChooser.style.display === 'flex' ? 'none' : 'flex';
    });
    methodChooser?.querySelectorAll('[data-auth-method]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = btn.getAttribute('data-auth-method') || 'password';
        if (m === 'password' || m === 'passkey') {
          try { localStorage.setItem('vy_pref_auth', m); } catch {}
        }
        showAuthPanel(m);
      });
    });
  }

  const pkLoginBtn = document.getElementById('passkey-login-btn');
  if (pkLoginBtn) {
    const pkLoginStatus = document.getElementById('passkey-login-status');
    const showPkErr = (msg) => {
      if (!pkLoginStatus) return;
      pkLoginStatus.textContent = msg;
      pkLoginStatus.style.display = 'block';
    };
    pkLoginBtn.addEventListener('click', async () => {
      if (!window.PublicKeyCredential || !navigator.credentials) {
        showPkErr('WebAuthn Passkeys are not supported in this browser or non-HTTPS context.');
        return;
      }
      pkLoginBtn.disabled = true;
      if (pkLoginStatus) pkLoginStatus.style.display = 'none';
      try {
        const optUrl = pkLoginBtn.dataset.optionsUrl || '/admin/login/passkey/options';
        const verUrl = pkLoginBtn.dataset.verifyUrl || '/admin/login/passkey/verify';
        const optRes = await fetch(optUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const optData = await optRes.json();
        if (!optRes.ok || !optData.ok) throw new Error(optData.error || 'Could not start passkey sign-in');
        const opts = optData.options;
        const cred = await navigator.credentials.get({
          publicKey: {
            challenge: b64uToBuf(opts.challenge),
            rpId: opts.rpId,
            timeout: opts.timeout || 60000,
            userVerification: opts.userVerification || 'required',
            allowCredentials: (opts.allowCredentials || []).map((c) => ({ id: b64uToBuf(c.id), type: 'public-key' })),
          },
        });
        if (!cred || !cred.response) throw new Error('Passkey sign-in cancelled');
        const verRes = await fetch(verUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            challenge: opts.challenge,
            credentialId: bufToB64u(cred.rawId),
            clientDataJSON: bufToB64u(cred.response.clientDataJSON),
            authenticatorData: bufToB64u(cred.response.authenticatorData),
            signature: bufToB64u(cred.response.signature),
          }),
        });
        const verData = await verRes.json();
        if (!verRes.ok || !verData.ok) throw new Error(verData.error || 'Passkey verification failed');
        try { localStorage.setItem('vy_pref_auth', 'passkey'); } catch {}
        window.location.assign(verData.redirect || '/admin');
      } catch (err) {
        showPkErr(err?.message || 'Passkey sign-in failed');
        pkLoginBtn.disabled = false;
      }
    });
  }

  const pkRegBtn = document.getElementById('passkey-register-btn');
  if (pkRegBtn) {
    const pkRegStatus = document.getElementById('passkey-reg-status');
    const pkNameInput = document.getElementById('passkey-name-input');
    const pkPwInput = document.getElementById('passkey-current-pw');
    const setPkRegMsg = (msg, ok = false) => {
      if (!pkRegStatus) return;
      pkRegStatus.textContent = msg;
      pkRegStatus.style.color = ok ? 'var(--vp-ok)' : 'var(--vp-danger)';
      pkRegStatus.style.display = 'block';
    };
    pkRegBtn.addEventListener('click', async () => {
      if (!window.PublicKeyCredential || !navigator.credentials) {
        setPkRegMsg('WebAuthn Passkeys are not supported in this browser or context.');
        return;
      }
      const current_password = pkPwInput ? String(pkPwInput.value || '') : '';
      if (pkPwInput && !current_password) {
        setPkRegMsg(pkPwInput.placeholder || 'Current password required.');
        pkPwInput.focus();
        return;
      }
      pkRegBtn.disabled = true;
      try {
        const optRes = await fetch('/api/admin/profile/passkeys/options', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ current_password }),
        });
        const optData = await optRes.json();
        if (!optRes.ok || !optData.ok) throw new Error(optData.error || 'Could not initialize passkey registration');
        const opts = optData.options;
        const cred = await navigator.credentials.create({
          publicKey: {
            challenge: b64uToBuf(opts.challenge),
            rp: opts.rp,
            user: {
              id: b64uToBuf(opts.user.id),
              name: opts.user.name,
              displayName: opts.user.displayName,
            },
            pubKeyCredParams: opts.pubKeyCredParams,
            timeout: opts.timeout || 60000,
            attestation: opts.attestation || 'none',
            authenticatorSelection: opts.authenticatorSelection,
            excludeCredentials: (opts.excludeCredentials || []).map((c) => ({ id: b64uToBuf(c.id), type: 'public-key' })),
          },
        });
        if (!cred || !cred.response) throw new Error('Passkey registration cancelled');
        const transports = typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : [];
        const verRes = await fetch('/api/admin/profile/passkeys/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: (pkNameInput?.value || '').trim() || 'Passkey',
            challenge: opts.challenge,
            credentialId: bufToB64u(cred.rawId),
            clientDataJSON: bufToB64u(cred.response.clientDataJSON),
            attestationObject: bufToB64u(cred.response.attestationObject),
            transports,
          }),
        });
        const verData = await verRes.json();
        if (!verRes.ok || !verData.ok) throw new Error(verData.error || 'Passkey registration failed');
        try { localStorage.setItem('vy_pref_auth', 'passkey'); } catch {}
        setPkRegMsg('Passkey registered!', true);
        window.location.reload();
      } catch (err) {
        setPkRegMsg(err?.message || 'Passkey registration failed', false);
        pkRegBtn.disabled = false;
      }
    });
  }

  const totpCard = document.getElementById('sec-totp-card');
  if (totpCard) {
    const statusEl = document.getElementById('totp-status-msg');
    const recBox = document.getElementById('totp-recovery-box');
    const recGrid = document.getElementById('totp-recovery-grid');
    let rawTotpSecret = '';
    let latestRecoveryCodes = [];
    const setTotpMsg = (msg, ok = false) => {
      if (!statusEl) return;
      statusEl.textContent = msg;
      statusEl.style.color = ok ? '#10b981' : '#ef4444';
      statusEl.style.display = 'block';
    };
    const renderRecoveryCodes = (codes) => {
      if (!recBox || !recGrid || !Array.isArray(codes)) return;
      latestRecoveryCodes = codes.map((c) => String(c).trim()).filter(Boolean);
      recGrid.textContent = '';
      latestRecoveryCodes.forEach((c) => {
        const div = document.createElement('div');
        div.className = 'vp-recovery-code';
        div.textContent = c;
        recGrid.appendChild(div);
      });
      recBox.style.display = 'block';
    };

    const copyCodesBtn = document.getElementById('totp-copy-codes-btn');
    copyCodesBtn?.addEventListener('click', async () => {
      if (!latestRecoveryCodes.length) return;
      const text = latestRecoveryCodes.join('\n');
      let copied = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {}
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {}
      }
      if (copied) {
        const lbl = copyCodesBtn.querySelector('span');
        const orig = lbl ? lbl.textContent : '';
        if (lbl) lbl.textContent = copyCodesBtn.dataset.lblCopied || 'Copied ✓';
        toast(copyCodesBtn.dataset.lblCopied || 'Copied ✓');
        setTimeout(() => { if (lbl && orig) lbl.textContent = orig; }, 1800);
      }
    });

    const downloadCodesBtn = document.getElementById('totp-download-codes-btn');
    downloadCodesBtn?.addEventListener('click', () => {
      if (!latestRecoveryCodes.length) return;
      const siteName = totpCard.getAttribute('data-site-name') || 'Vyplo';
      const content = [
        `${siteName} — 2FA One-Time Recovery Codes`,
        `Generated: ${new Date().toISOString()}`,
        'Keep these codes in a safe place. Each code can only be used once.',
        '',
        ...latestRecoveryCodes,
        '',
      ].join('\n');
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'vyplo-2fa-recovery-codes.txt';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    });

    document.getElementById('totp-setup-btn')?.addEventListener('click', async () => {
      try {
        const r = await fetch('/api/admin/profile/totp/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || 'Could not start 2FA setup');
        rawTotpSecret = String(d.secret || '');
        const secretEl = document.getElementById('totp-secret-code');
        const qrImg = document.getElementById('totp-qr-img');
        const panel = document.getElementById('totp-setup-panel');
        if (secretEl) secretEl.textContent = d.formattedSecret || d.secret || '';
        if (qrImg && typeof d.qrDataUri === 'string' && d.qrDataUri.startsWith('data:image/svg+xml;base64,')) {
          qrImg.src = d.qrDataUri;
          qrImg.style.display = 'block';
        }
        if (panel) panel.style.display = 'block';
        if (statusEl) statusEl.style.display = 'none';
      } catch (err) {
        setTotpMsg(err?.message || '2FA setup failed', false);
      }
    });

    const copyBtn = document.getElementById('totp-copy-secret');
    copyBtn?.addEventListener('click', async () => {
      const secret = rawTotpSecret || (document.getElementById('totp-secret-code')?.textContent || '').replace(/\s+/g, '');
      if (secret && navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(secret);
          const orig = copyBtn.textContent;
          copyBtn.textContent = copyBtn.dataset.lblCopied || 'Copied ✓';
          setTimeout(() => { copyBtn.textContent = orig; }, 1800);
        } catch {}
      }
    });

    document.getElementById('totp-enable-btn')?.addEventListener('click', async () => {
      const code = document.getElementById('totp-enable-code')?.value || '';
      const pwEl = document.getElementById('totp-enable-pw');
      const current_password = pwEl ? String(pwEl.value || '') : '';
      if (pwEl && !current_password) {
        setTotpMsg(pwEl.placeholder || 'Current password required.', false);
        pwEl.focus();
        return;
      }
      try {
        const r = await fetch('/api/admin/profile/totp/enable', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ code, current_password }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || 'Invalid 6-digit code');
        setTotpMsg('2FA enabled! Save your recovery codes below before leaving this page.', true);
        renderRecoveryCodes(d.recoveryCodes);
        const badgeEl = document.getElementById('totp-status-badge');
        if (badgeEl) {
          badgeEl.className = 'badge badge-ok';
          badgeEl.textContent = badgeEl.dataset.lblEnabled || 'Enabled';
        }
        const panel = document.getElementById('totp-setup-panel');
        if (panel) panel.style.display = 'none';
        const setupBtn = document.getElementById('totp-setup-btn');
        if (setupBtn) setupBtn.style.display = 'none';
      } catch (err) {
        setTotpMsg(err?.message || '2FA activation failed', false);
      }
    });

    document.getElementById('totp-regen-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pw = document.getElementById('totp-regen-pw')?.value || '';
      try {
        const r = await fetch('/api/admin/profile/totp/regenerate-recovery', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ current_password: pw }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error(d.error || 'Failed to regenerate recovery codes');
        setTotpMsg('New recovery codes generated. Previous codes are invalidated.', true);
        renderRecoveryCodes(d.recoveryCodes);
        const pwEl = document.getElementById('totp-regen-pw');
        if (pwEl) pwEl.value = '';
      } catch (err) {
        setTotpMsg(err?.message || 'Could not regenerate recovery codes', false);
      }
    });
  }

  document.getElementById('email-test-btn')?.addEventListener('click', async () => {
    const st = document.getElementById('email-test-status');
    if (st) { st.style.color = 'var(--vp-muted)'; st.textContent = 'Sending...'; }
    try {
      const r = await fetch('/api/admin/connectors/email/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const d = await r.json();
      if (st) {
        st.style.color = r.ok && d.ok ? 'var(--vp-ok)' : 'var(--vp-danger)';
        st.textContent = r.ok && d.ok ? 'Test email sent ✓' : (d.error || 'Failed');
      }
    } catch {
      if (st) { st.style.color = 'var(--vp-danger)'; st.textContent = 'Network error'; }
    }
  });

  // 3. Ctrl+K Command Palette
  const cmdModal = document.getElementById('cmd-modal');
  const cmdSearch = document.getElementById('cmd-search');
  function openCmd() {
    cmdModal?.classList.add('open');
    cmdSearch?.focus();
  }
  document.getElementById('cmd-palette-btn')?.addEventListener('click', openCmd);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      const activeNode = document.activeElement;
      const inEditorCanvas = Boolean(
        document.getElementById('content-editor-form') &&
        (e.target?.closest?.('.g-surface, #g-canvas, #g-bubble-menu, #g-link-popover') ||
          activeNode?.closest?.('.g-surface, #g-canvas, #g-bubble-menu, #g-link-popover'))
      );
      if (inEditorCanvas && typeof window.__vpOpenLinkPopover === 'function') {
        e.preventDefault();
        window.__vpOpenLinkPopover();
        return;
      }
      e.preventDefault();
      openCmd();
    }
    if (e.shiftKey && e.altKey && e.key.toLowerCase() === 'm' && document.getElementById('content-editor-form')) {
      e.preventDefault();
      if (typeof window.__vpOpenInsertMedia === 'function') window.__vpOpenInsertMedia();
    }
    if (e.key === 'Escape') {
      document.querySelectorAll('.vp-ab-drop.open').forEach((d) => {
        d.classList.remove('open');
        d.querySelector(':scope > .vp-ab-item')?.setAttribute('aria-expanded', 'false');
      });
      document.getElementById('g-link-popover')?.classList.remove('open');
      document.getElementById('g-img-toolbar')?.classList.remove('open');
      document.getElementById('g-bubble-menu')?.classList.remove('open');
      const welM = document.getElementById('welcome-modal');
      if (welM?.classList.contains('open')) {
        document.getElementById('welcome-close-btn')?.click();
        return;
      }
      const ieModal = document.getElementById('media-image-editor-modal');
      if (ieModal?.classList.contains('open')) {
        ieModal.classList.remove('open');
        return;
      }
      const slashMenu = document.getElementById('g-slash-menu');
      if (slashMenu?.classList.contains('open')) {
        if (typeof window.__vpCloseSlashMenu === 'function') window.__vpCloseSlashMenu();
        else slashMenu.classList.remove('open');
        return;
      }
      const edM = document.getElementById('editor-media-modal');
      const medM = document.getElementById('media-modal');
      const snipM = document.getElementById('ed-snippet-modal');
      const schM = document.getElementById('ed-schema-modal');
      const calM = document.getElementById('cal-reschedule-modal');
      const redM = document.getElementById('redirect-modal');
      const secM = document.getElementById('section-modal');
      const invM = document.getElementById('invite-user-modal');
      const usrD = document.getElementById('user-drawer-backdrop');
      const widM = document.getElementById('widget-area-modal');
      const bylM = document.getElementById('byline-modal');
      const ctM = document.getElementById('content-type-modal');
      const ciM = document.getElementById('col-item-modal');
      const fbEmbM = document.getElementById('fb-embed-modal');
      const edFpM = document.getElementById('ed-form-picker-modal');
      if (
        cmdModal?.classList.contains('open') ||
        edM?.classList.contains('open') ||
        medM?.classList.contains('open') ||
        snipM?.classList.contains('open') ||
        schM?.classList.contains('open') ||
        calM?.classList.contains('open') ||
        redM?.classList.contains('open') ||
        secM?.classList.contains('open') ||
        invM?.classList.contains('open') ||
        usrD?.classList.contains('open') ||
        widM?.classList.contains('open') ||
        bylM?.classList.contains('open') ||
        ctM?.classList.contains('open') ||
        ciM?.classList.contains('open') ||
        fbEmbM?.classList.contains('open') ||
        edFpM?.classList.contains('open')
      ) {
        cmdModal?.classList.remove('open');
        edM?.classList.remove('open');
        medM?.classList.remove('open');
        snipM?.classList.remove('open');
        schM?.classList.remove('open');
        calM?.classList.remove('open');
        redM?.classList.remove('open');
        secM?.classList.remove('open');
        invM?.classList.remove('open');
        usrD?.classList.remove('open');
        widM?.classList.remove('open');
        bylM?.classList.remove('open');
        ctM?.classList.remove('open');
        ciM?.classList.remove('open');
        if (fbEmbM) {
          fbEmbM.classList.remove('open');
          if (fbEmbM.dataset.vpUsesHidden === '1') fbEmbM.hidden = true;
        }
        if (edFpM) {
          edFpM.classList.remove('open');
          if (edFpM.dataset.vpUsesHidden === '1') edFpM.hidden = true;
        }
        return;
      }
      document.getElementById('g-editor-shell')?.classList.remove('vp-fullscreen');
    }
  });
  cmdModal?.addEventListener('click', (e) => {
    if (e.target === cmdModal) cmdModal.classList.remove('open');
  });
  cmdSearch?.addEventListener('input', () => {
    const q = cmdSearch.value.toLowerCase();
    document.querySelectorAll('#cmd-list a').forEach((a) => {
      a.style.display = a.textContent.toLowerCase().includes(q) ? 'inline-flex' : 'none';
    });
  });

  // 4. Dashboard Quick Draft Widget
  const qdForm = document.getElementById('quick-draft-form');
  if (qdForm) {
    qdForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const st = document.getElementById('qd-status');
      const title = (qdForm.querySelector('[name="title"]')?.value || '').trim();
      const body = (qdForm.querySelector('[name="body"]')?.value || '').trim();
      if (!title && !body) {
        if (st) st.textContent = 'Enter a title or note first.';
        return;
      }
      if (st) st.textContent = 'Saving...';
      const defaultLang = qdForm.getAttribute('data-default-lang') || 'en';
      const translations = {};
      translations[defaultLang] = { title: title || body.slice(0, 60), body_html: `<p>${body.replace(/</g, '&lt;')}</p>` };
      try {
        const res = await fetch('/api/admin/content/save', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            post_type: 'post',
            status: 'draft',
            translations,
          }),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json && json.ok) {
          if (st) st.textContent = 'Saved ✓';
          toast('Quick draft saved ✓');
          qdForm.reset();
          setTimeout(() => window.location.reload(), 600);
        } else if (st) {
          st.textContent = json?.error || `Error (HTTP ${res.status})`;
        }
      } catch {
        if (st) st.textContent = 'Network error';
      }
    });
  }

  // 5. Bulk select all, Bulk Edit toggle, Row Hover Actions & Inline Quick Edit
  const selectAll = document.getElementById('select-all-rows');
  if (selectAll) {
    selectAll.addEventListener('change', () => {
      document.querySelectorAll('.row-check').forEach((cb) => { cb.checked = selectAll.checked; });
    });
  }

  const bulkActionSelect = document.getElementById('bulk-action-select');
  const bulkEditPanel = document.getElementById('bulk-edit-panel');
  const bulkCancelBtn = document.getElementById('bulk-edit-cancel');
  const bulkForm = document.querySelector('form[action="/api/admin/content/bulk"]');
  if (bulkActionSelect && bulkEditPanel) {
    bulkActionSelect.addEventListener('change', () => {
      bulkEditPanel.classList.toggle('open', bulkActionSelect.value === 'bulk_edit');
    });
    bulkCancelBtn?.addEventListener('click', () => {
      bulkActionSelect.value = '';
      bulkEditPanel.classList.remove('open');
    });
  }
  bulkForm?.addEventListener('submit', (e) => {
    const act = (bulkActionSelect?.value || bulkForm.querySelector('[name="bulk_action"]')?.value || '').trim();
    const checkedCount = bulkForm.querySelectorAll('.row-check:checked').length;
    if (!act) {
      e.preventDefault();
      return;
    }
    if (checkedCount === 0) {
      e.preventDefault();
      toast(bulkForm.dataset.lblSelectRows || L('bulk_select_rows_err', 'Select at least one item first.'));
      return;
    }
    if (act === 'delete') {
      const msg = bulkForm.dataset.lblConfirmDelete || L('confirm_bulk_delete', 'Delete selected items permanently? This cannot be undone.');
      if (!confirm(msg)) {
        e.preventDefault();
      }
    }
  });

  // Row quick actions (Duplicate, Trash, Restore, Delete Permanently) — zero nested forms
  document.querySelectorAll('.row-act-btn[data-row-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.getAttribute('data-row-action');
      const id = btn.getAttribute('data-id');
      const redirectTo = btn.getAttribute('data-redirect') || '/admin/posts';
      if (!id || !action) return;
      if (action === 'delete') {
        const msg = bulkForm?.dataset?.lblConfirmDelete || L('confirm_bulk_delete', 'Delete this item permanently?');
        if (!confirm(msg)) return;
      }

      try {
        if (action === 'duplicate') {
          const res = await fetch('/api/admin/content/duplicate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ id: Number(id) }),
          });
          const json = await res.json();
          if (json.ok) {
            toast('Duplicated ✓');
            window.location.reload();
          } else {
            toast(json.error || 'Duplicate failed');
          }
          return;
        }
        const fd = new FormData();
        fd.set('bulk_action', action);
        fd.append('ids', String(id));
        fd.set('redirect_to', redirectTo);
        const res = await fetch('/api/admin/content/bulk', { method: 'POST', body: fd });
        if (res.ok) window.location.reload();
        else toast('Action failed');
      } catch {
        toast('Network error');
      }
    });
  });

  // Inline WordPress-style Quick Edit Row
  const qeRow = document.getElementById('qe-row');
  if (qeRow) {
    const qeSaveBtn = document.getElementById('qe-save-btn');
    const qeCancelBtn = document.getElementById('qe-cancel-btn');
    const qeStatusEl = document.getElementById('qe-status-msg');
    let currentQe = null;

    const setField = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val ?? '';
    };
    const setCheck = (id, checked) => {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(checked);
    };

    document.querySelectorAll('.qe-open-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tr = btn.closest('tr[data-qe]');
        if (!tr) return;
        try {
          currentQe = JSON.parse(tr.getAttribute('data-qe') || '{}');
        } catch {
          return;
        }
        tr.insertAdjacentElement('afterend', qeRow);
        qeRow.style.display = 'table-row';
        if (qeStatusEl) qeStatusEl.textContent = '';

        setField('qe-id', currentQe.id);
        setField('qe-lang', currentQe.lang || 'en');
        setField('qe-title', currentQe.title || '');
        setField('qe-slug', currentQe.slug || '');
        const dt = String(currentQe.published_at || currentQe.created_at || '').trim();
        setField('qe-date', /^\d{4}-\d{2}-\d{2}$/.test(dt) ? `${dt}T00:00` : dt ? dt.slice(0, 16).replace(' ', 'T') : '');
        setField('qe-status', currentQe.status || 'draft');
        setField('qe-author', currentQe.author_id || '');
        setCheck('qe-pillar', currentQe.is_pillar === 1);
        setField('qe-parent', currentQe.parent_id ? String(currentQe.parent_id) : '');
        setField('qe-order', String(currentQe.menu_order ?? 0));
        setField('qe-template', currentQe.template || 'default');

        // Hide self from Parent Page dropdown
        const parentSel = document.getElementById('qe-parent');
        if (parentSel) {
          Array.from(parentSel.options).forEach((opt) => {
            opt.disabled = opt.value !== '' && Number(opt.value) === Number(currentQe.id);
          });
        }

        const termSet = new Set((currentQe.termIds || []).map(Number));
        qeRow.querySelectorAll('.qe-term-cb').forEach((cb) => {
          cb.checked = termSet.has(Number(cb.value));
        });

        setField('qe-focus-kw', currentQe.focus_keyword || '');
        setField('qe-seo-title', currentQe.seo_title || '');
        setField('qe-seo-desc', currentQe.seo_description || '');
        setField('qe-canonical', currentQe.canonical_url || '');
        setCheck('qe-robots-noindex', currentQe.robots_index === 0);
        setCheck('qe-robots-nofollow', currentQe.robots_follow === 0);
        setCheck('qe-robots-noimage', currentQe.robots_noimageindex === 1);

        document.getElementById('qe-title')?.focus();
      });
    });

    qeCancelBtn?.addEventListener('click', () => {
      qeRow.style.display = 'none';
      currentQe = null;
    });

    qeRow.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        qeRow.style.display = 'none';
        currentQe = null;
      } else if (e.key === 'Enter' && e.target && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') {
        e.preventDefault();
        qeSaveBtn?.click();
      }
    });

    qeSaveBtn?.addEventListener('click', async () => {
      if (!currentQe) return;
      if (qeStatusEl) qeStatusEl.textContent = 'Saving...';
      const termIds = Array.from(qeRow.querySelectorAll('.qe-term-cb:checked')).map((cb) => Number(cb.value));
      const payload = {
        content_id: Number(document.getElementById('qe-id')?.value || currentQe.id),
        lang: document.getElementById('qe-lang')?.value || currentQe.lang || 'en',
        title: document.getElementById('qe-title')?.value || '',
        slug: document.getElementById('qe-slug')?.value || '',
        published_at: document.getElementById('qe-date')?.value || '',
        status: document.getElementById('qe-status')?.value || 'draft',
        seo_title: document.getElementById('qe-seo-title')?.value || '',
        seo_description: document.getElementById('qe-seo-desc')?.value || '',
        focus_keyword: document.getElementById('qe-focus-kw')?.value || '',
        canonical_url: document.getElementById('qe-canonical')?.value || '',
        robots_index: !(document.getElementById('qe-robots-noindex')?.checked),
        robots_follow: !(document.getElementById('qe-robots-nofollow')?.checked),
        robots_noimageindex: Boolean(document.getElementById('qe-robots-noimage')?.checked),
      };
      const authorEl = document.getElementById('qe-author');
      if (authorEl && authorEl.value) payload.author_id = Number(authorEl.value);
      const pillarEl = document.getElementById('qe-pillar');
      if (pillarEl) payload.is_pillar = pillarEl.checked;
      if (qeRow.querySelector('.qe-term-cb')) payload.term_ids = termIds;
      const parentEl = document.getElementById('qe-parent');
      if (parentEl) payload.parent_id = parentEl.value ? Number(parentEl.value) : null;
      const orderEl = document.getElementById('qe-order');
      if (orderEl) payload.menu_order = Number(orderEl.value || 0);
      const tmplEl = document.getElementById('qe-template');
      if (tmplEl) payload.template = tmplEl.value || 'default';

      try {
        const res = await fetch('/api/admin/content/quick-edit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (json.ok) {
          toast('Updated ✓');
          window.location.reload();
        } else if (qeStatusEl) {
          qeStatusEl.textContent = json.error || 'Error';
        }
      } catch {
        if (qeStatusEl) qeStatusEl.textContent = 'Network error';
      }
    });
  }

  // 6. Gutenberg Editor: Language Tabs, Inserter, Inspector & Live SEO Score
  const editorForm = document.getElementById('content-editor-form');
  const ALL_LANGS = (editorForm?.getAttribute('data-langs') || 'en,fr,ar,es,pt,zh,ja,de')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let edI18n = {};
  try {
    edI18n = JSON.parse(editorForm?.getAttribute('data-i18n') || '{}');
  } catch {
    edI18n = {};
  }
  const L = (k, fb) => edI18n[k] || fb;
  let activeLang = editorForm?.getAttribute('data-initial-lang') || editorForm?.getAttribute('data-default-lang') || ALL_LANGS[0] || 'en';
  let activeBlockEl = null;
  let editorIsDirty = false;
  let editorIsSaving = false;
  let refreshOutline = () => {};
  let loadRevisionsPanel = () => {};
  let loadApiInspectorPanel = () => {};
  let reloadSplitLivePreview = () => {};
  let syncSnippetModalFromEditor = () => {};

  function markEditorDirty() {
    if (!editorForm) return;
    editorIsDirty = true;
    const pill = document.getElementById('ed-autosave-pill');
    if (pill) {
      pill.style.display = 'inline-flex';
      pill.className = 'badge badge-warn';
      pill.textContent = L('unsaved_changes', 'Unsaved changes');
    }
  }

  function countWordsClient(text) {
    const clean = String(text || '').trim();
    if (!clean) return 0;
    const cjk = (clean.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g) || []).length;
    const nonCjk = clean.replace(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g, ' ').trim();
    const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
    return latinWords + Math.round(cjk / 2);
  }

  // Lot 8E: Client-Side Rank Math-Beating SEO & GEO Engine (mirrors src/core/seo-score.js, O(n))
  const SEO_POWER_WORDS_LATIN = new Set([
    'best', 'ultimate', 'complete', 'proven', 'guide', 'secret', 'secrets', 'essential',
    'fast', 'free', 'top', 'powerful', 'easy', 'simple', 'expert', 'review', 'checklist',
    'tips', 'tricks', 'hacks', 'boost', 'instant', 'modern', 'new', 'brilliant', 'amazing',
    'smart', 'definitive', 'practical', 'master', 'effortless', 'critical', 'surprising',
    'honest', 'epic', 'quick', 'fresh', 'classic', 'effective', 'step-by-step', 'blueprint',
    'tested', 'verified', 'actionable', 'premium', 'pro', 'advanced', 'revolutionary',
    'meilleur', 'meilleure', 'meilleurs', 'ultime', 'complet', 'complete', 'essentiel',
    'rapide', 'gratuit', 'gratuite', 'facile', 'astuces', 'conseils', 'efficace', 'puissant',
    'nouveau', 'nouvelle', 'moderne', 'comparatif', 'avis', 'pratique', 'indispensable',
    'incontournable', 'methode', 'strategie', 'reussi', 'optimise',
    'mejor', 'mejores', 'definitivo', 'definitiva', 'completo', 'completa', 'guia',
    'secreto', 'secretos', 'esencial', 'rapido', 'rapida', 'gratis', 'facil', 'trucos',
    'consejos', 'poderoso', 'nuevo', 'nueva', 'practico', 'imprescindible', 'experto',
    'beste', 'besten', 'ultimativ', 'ultimative', 'komplett', 'komplette', 'leitfaden',
    'anleitung', 'geheimnis', 'einfach', 'schnell', 'kostenlos', 'tipps', 'stark', 'neu',
    'neue', 'praktisch', 'experte', 'vergleich', 'test', 'checkliste', 'effektiv',
    'melhor', 'melhores', 'segredo', 'segredos', 'dicas', 'truques', 'novo', 'nova',
    'pratico', 'pratica', 'indispensavel', 'especialista', 'eficiente', 'passo',
  ]);
  const SEO_POWER_WORDS_AR = [
    'أفضل', 'شامل', 'دليل', 'سريع', 'مجاني', 'سهل', 'أسرار', 'نصائح',
    'احترافي', 'جديد', 'قوي', 'عملي', 'كامل', 'أهم', 'خطوات', 'مراجعة',
    'أقوى', 'أحدث', 'متكامل', 'مبسط', 'فعّال', 'فعال',
  ];
  const SEO_NARROW_CH = new Set(['i', 'l', 'j', 't', 'f', 'r', 'I', '.', ',', ':', ';', '!', '|', "'", '`', '1']);
  const SEO_SPACE_CH = new Set([' ', '-', '(', ')', '[', ']', '{', '}', '/', '\\', '"']);
  const SEO_WIDE_CH = new Set(['m', 'w', 'M', 'W', 'G', 'O', 'Q', 'D', 'H', 'N', 'U', '@', '%', '&', '—']);

  function estimateSerpPx(text, fontSizePx) {
    const s = String(text || '');
    if (!s) return 0;
    let em = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const code = s.charCodeAt(i);
      if (SEO_NARROW_CH.has(ch)) em += 0.27;
      else if (SEO_SPACE_CH.has(ch)) em += 0.31;
      else if (SEO_WIDE_CH.has(ch)) em += 0.84;
      else if (code >= 65 && code <= 90) em += 0.66;
      else if ((code >= 97 && code <= 122) || (code >= 48 && code <= 57)) em += 0.51;
      else if ((code >= 0x3000 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xff00 && code <= 0xffef)) em += 0.96;
      else if (code >= 0x0600 && code <= 0x06ff) em += 0.48;
      else em += 0.54;
    }
    return Math.round(em * fontSizePx);
  }

  function clientHasPowerWord(title) {
    const raw = String(title || '').trim();
    if (!raw) return false;
    for (const ar of SEO_POWER_WORDS_AR) {
      if (raw.includes(ar)) return true;
    }
    const norm = raw.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    const tokens = norm.split(/[^a-z0-9-]+/).filter(Boolean);
    return tokens.some((tok) => SEO_POWER_WORDS_LATIN.has(tok));
  }

  function clientCountOccurrences(haystackLower, needleLower) {
    if (!haystackLower || !needleLower) return 0;
    let count = 0;
    let pos = 0;
    const step = needleLower.length;
    while (pos <= haystackLower.length - step) {
      const idx = haystackLower.indexOf(needleLower, pos);
      if (idx === -1) break;
      count++;
      pos = idx + step;
    }
    return count;
  }

  // Mirror of src/core/seo-score.js Yoast-style smart keyphrase matching (1:1 parity with Admin list)
  const CLIENT_SEO_FUNCTION_WORDS = new Set([
    'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'to', 'of', 'in', 'on', 'for', 'with', 'at', 'by', 'from', 'as', 'or', 'and', 'but', 'if',
    'do', 'does', 'did', 'can', 'could', 'will', 'would', 'should', 'may', 'might',
    'how', 'what', 'why', 'when', 'where', 'who', 'which', 'that', 'this', 'these', 'those',
    'your', 'you', 'my', 'our', 'their', 'it', 'its', 'into', 'about', 'vs', 'versus', 'than',
    'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'd', 'l', 'en', 'au', 'aux',
    'et', 'ou', 'pour', 'par', 'sur', 'dans', 'avec', 'sans', 'est', 'sont', 'que', 'qui',
    'ce', 'cette', 'ces', 'votre', 'vos', 'mon', 'ma', 'mes', 'comment', 'quoi',
    'el', 'los', 'las', 'unos', 'unas', 'del', 'y', 'o', 'para', 'por', 'con', 'sin',
    'es', 'son', 'como', 'su', 'sus', 'tu', 'tus',
    'der', 'die', 'das', 'ein', 'eine', 'einer', 'einem', 'einen', 'und', 'oder',
    'fur', 'mit', 'von', 'zu', 'im', 'auf', 'ist', 'sind', 'wie', 'was', 'ihr', 'dein',
    'os', 'as', 'um', 'uma', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'e', 'com', 'sem', 'seu', 'sua',
  ]);

  function clientStemSeoWord(rawWord) {
    const w = String(rawWord || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    if (!w) return '';
    if (w.length >= 5 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
    if (w.length >= 5 && /(?:ches|shes|xes|zes|ses)$/.test(w)) return w.slice(0, -2);
    if (w.length >= 4 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
  }

  function clientTokenizeSeoWords(text) {
    return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9\u0600-\u06ff]+/).filter(Boolean);
  }

  function clientExtractContentStems(kw) {
    const rawTokens = clientTokenizeSeoWords(kw);
    if (!rawTokens.length) return [];
    const filtered = rawTokens.filter((t) => !CLIENT_SEO_FUNCTION_WORDS.has(t));
    const active = filtered.length ? filtered : rawTokens;
    const out = [];
    const seen = new Set();
    for (const t of active) {
      const s = clientStemSeoWord(t);
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
    return out;
  }

  function clientMatchesKeyphraseSmart(haystack, kw, isSlug, kwStems) {
    const hay = String(haystack || '').toLowerCase();
    const needle = String(kw || '').trim().toLowerCase();
    if (!hay || needle.length < 2) return false;
    if (hay.includes(needle)) return true;
    const stems = Array.isArray(kwStems) ? kwStems : clientExtractContentStems(needle);
    if (!stems.length || (stems.length === 1 && stems[0].length <= 2)) return false;
    const hayTokens = clientTokenizeSeoWords(hay);
    if (!hayTokens.length) return false;
    const hayStemSet = new Set();
    for (const t of hayTokens) hayStemSet.add(clientStemSeoWord(t));
    let matched = 0;
    for (const st of stems) {
      if (hayStemSet.has(st)) {
        matched++;
      } else if (st.length >= 4) {
        for (const ht of hayStemSet) {
          if (ht.startsWith(st) || (ht.length >= 4 && st.startsWith(ht))) {
            matched++;
            break;
          }
        }
      }
    }
    const required = isSlug
      ? Math.max(1, Math.ceil(stems.length * 0.66))
      : stems.length >= 4
      ? Math.ceil(stems.length * 0.75)
      : stems.length;
    return matched >= required;
  }

  function clientCountOccurrencesSmart(plainLower, kw, kwStems) {
    const exact = clientCountOccurrences(plainLower, kw);
    if (exact > 0) return exact;
    if (!kwStems || !kwStems.length) return 0;
    const chunks = plainLower.split(/[.!?\n]+/);
    let count = 0;
    for (let i = 0; i < chunks.length; i++) {
      if (chunks[i].length >= 4 && clientMatchesKeyphraseSmart(chunks[i], kw, false, kwStems)) count++;
    }
    return count;
  }

  function clientFindKeyphraseStartPos(titleLower, kw, kwStems) {
    if (!titleLower || !kw) return -1;
    const exactPos = titleLower.indexOf(kw);
    if (exactPos !== -1) return exactPos;
    if (!kwStems || !kwStems.length) return -1;
    const normTitle = titleLower.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    let earliest = -1;
    for (const st of kwStems) {
      if (st.length < 2) continue;
      const p = normTitle.indexOf(st);
      if (p !== -1 && (earliest === -1 || p < earliest)) earliest = p;
    }
    return earliest;
  }

  function clientNormKwSlug(kw) {
    return String(kw || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\u0600-\u06ff\u3040-\u30ff\u4e00-\u9fff]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function updateSegBar(barEl, ratio, status) {
    if (!barEl) return;
    barEl.classList.remove('good', 'warn', 'bad');
    if (status) barEl.classList.add(status);
    const litCount = ratio <= 0 ? 0 : Math.min(5, Math.max(1, Math.ceil(Math.min(1, ratio) * 5)));
    const spans = barEl.querySelectorAll('span');
    spans.forEach((sp, i) => sp.classList.toggle('lit', i < litCount));
  }

  const seoAccOpenState = { basic: true, additional: false, title_readability: false, content_readability: false, geo: false };
  const kwCannibalCache = new Map();
  let kwCannibalTimer = null;

  function scheduleKeywordCannibalizationCheck(lang, kw) {
    if (!editorForm || !kw || kw.length < 2) return;
    const cacheKey = `${lang}::${kw}`;
    if (kwCannibalCache.has(cacheKey)) return;
    if (kwCannibalTimer) clearTimeout(kwCannibalTimer);
    kwCannibalTimer = setTimeout(async () => {
      const cid = editorForm.getAttribute('data-content-id') || '';
      try {
        const qs = new URLSearchParams({ keyword: kw, lang });
        if (cid) qs.set('exclude_id', cid);
        const res = await fetch('/api/admin/seo/check-keyword?' + qs.toString(), { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const json = await res.json();
        const matches = Array.isArray(json.matches) ? json.matches : (Array.isArray(json.entries) ? json.entries : []);
        const used = Boolean(json.used || json.cannibalized || matches.length > 0);
        kwCannibalCache.set(cacheKey, { used, matches });
        updateSeoAndStats();
      } catch {}
    }, 520);
  }

  function triggerEditorAiAction(action) {
    const sel = document.getElementById('ai-assist-select');
    if (!sel) return;
    sel.value = action;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function autoGenerateSeoFields(lang) {
    if (!editorForm) return;
    const l = lang || activeLang;
    const title = (editorForm.querySelector(`[name="title_${l}"]`)?.value || '').trim();
    const summary = (editorForm.querySelector(`[name="summary_${l}"]`)?.value || '').trim();
    const surf = document.querySelector(`[data-visual="${l}"]`);
    const plain = (surf?.innerText || '').replace(/\s+/g, ' ').trim();
    const siteName = (document.querySelector('.vp-ab-brand, .vp-brand-title')?.textContent || '').trim();

    const seoTitleEl = editorForm.querySelector(`[name="seo_title_${l}"]`);
    const seoDescEl = editorForm.querySelector(`[name="seo_description_${l}"]`);
    if (seoTitleEl && title) {
      let genTitle = title;
      if (siteName && (title.length + siteName.length + 3) <= 60) {
        genTitle = `${title} | ${siteName}`;
      } else if (genTitle.length > 60) {
        genTitle = genTitle.slice(0, 57).replace(/\s+\S*$/, '') + '…';
      }
      seoTitleEl.value = genTitle;
    }
    if (seoDescEl) {
      const src = summary || plain || title;
      if (src) {
        let genDesc = src.replace(/\s+/g, ' ').trim();
        if (genDesc.length > 155) {
          genDesc = genDesc.slice(0, 152).replace(/\s+\S*$/, '') + '…';
        }
        seoDescEl.value = genDesc;
      }
    }
    markEditorDirty();
    updateSeoAndStats();
    syncSnippetModalFromEditor();
    toast('SEO Title & Meta Description generated ✓');
  }

  function getEditorPrimaryCategorySlug() {
    if (!editorForm) return '';
    const checkedCat = editorForm.querySelector('#insp-cat-list input[name="term_ids"]:checked[data-cat-slug]');
    if (checkedCat) {
      const sl = (checkedCat.getAttribute('data-cat-slug') || '').trim();
      if (sl) return sl;
    }
    return (editorForm.getAttribute('data-primary-category-slug') || '').trim();
  }

  function getClientSiteOrigin() {
    return (editorForm?.getAttribute('data-site-url') || window.location.origin || '').replace(/\/+$/, '');
  }

  function isSafeClientContentUrl(raw, allowMailTel = false) {
    const cleaned = String(raw || '').replace(/[\u0000-\u0020\u007f-\u009f]+/g, '').trim();
    if (!cleaned || cleaned.startsWith('\\') || /^\/[\\/]/.test(cleaned)) return false;
    if (cleaned.startsWith('#') || cleaned.startsWith('?') || cleaned.startsWith('/') || cleaned.startsWith('./') || cleaned.startsWith('../')) {
      return true;
    }
    const m = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (!m) return !cleaned.includes(':');
    const sc = m[1].toLowerCase();
    if (sc === 'https' || sc === 'http') return true;
    return Boolean(allowMailTel && (sc === 'mailto' || sc === 'tel'));
  }

  function sanitizeEditorHtmlClient(html) {
    const raw = String(html || '');
    if (!raw) return '';
    const ALLOWED_TAGS = new Set([
      'p', 'br', 'hr', 'div', 'span',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'sub', 'sup', 'small',
      'code', 'pre', 'blockquote', 'q', 'cite', 'abbr', 'time',
      'ul', 'ol', 'li', 'dl', 'dt', 'dd',
      'a', 'img', 'figure', 'figcaption', 'picture',
      'video', 'audio', 'source', 'iframe',
      'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
      'details', 'summary',
    ]);
    const DROP_TAGS = new Set([
      'script', 'style', 'noscript', 'title', 'textarea', 'object', 'embed',
      'svg', 'math', 'template', 'applet', 'frameset', 'frame', 'form',
      'input', 'button', 'select', 'option', 'head', 'meta', 'link', 'base',
    ]);
    const TAG_ATTRS = {
      a: new Set(['href', 'target', 'rel']),
      img: new Set(['src', 'alt', 'width', 'height', 'loading']),
      video: new Set(['src', 'poster', 'controls', 'preload', 'width', 'height', 'playsinline', 'muted', 'loop']),
      audio: new Set(['src', 'controls', 'preload', 'loop']),
      source: new Set(['src', 'type']),
      iframe: new Set(['src', 'title', 'width', 'height', 'allowfullscreen', 'loading']),
      th: new Set(['colspan', 'rowspan', 'scope']),
      td: new Set(['colspan', 'rowspan', 'scope']),
      ol: new Set(['start', 'type']),
      time: new Set(['datetime']),
      details: new Set(['open']),
    };
    const GLOBAL_ATTRS = new Set(['id', 'class', 'title', 'lang', 'dir']);
    const SAFE_CSS_COLOR = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]{3,20})$/i;

    const doc = new DOMParser().parseFromString(raw, 'text/html');
    const cleanRoot = document.createElement('div');

    const copySafeNode = (srcNode, dstParent) => {
      if (srcNode.nodeType === 3) {
        dstParent.appendChild(document.createTextNode(srcNode.nodeValue || ''));
        return;
      }
      if (srcNode.nodeType !== 1) return;
      const tag = srcNode.tagName.toLowerCase();
      if (DROP_TAGS.has(tag)) return;
      if (!ALLOWED_TAGS.has(tag)) {
        srcNode.childNodes.forEach((ch) => copySafeNode(ch, dstParent));
        return;
      }
      if (tag === 'iframe') {
        const parsedVid = parseClientVideoEmbedUrl(srcNode.getAttribute('src') || '');
        if (!parsedVid || parsedVid.kind !== 'iframe') return;
        const ifr = document.createElement('iframe');
        ifr.setAttribute('src', parsedVid.src);
        ifr.setAttribute('allowfullscreen', '');
        ifr.setAttribute('loading', 'lazy');
        const t = srcNode.getAttribute('title');
        if (t) ifr.setAttribute('title', t);
        dstParent.appendChild(ifr);
        return;
      }

      const out = document.createElement(tag);
      const allowedTagAttrs = TAG_ATTRS[tag];
      Array.from(srcNode.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'srcdoc') return;
        if (name === 'style' && (tag === 'span' || tag === 'mark')) {
          const c = srcNode.style?.color || '';
          const bg = srcNode.style?.backgroundColor || '';
          if (c && SAFE_CSS_COLOR.test(c.trim())) out.style.color = c.trim();
          if (bg && SAFE_CSS_COLOR.test(bg.trim())) out.style.backgroundColor = bg.trim();
          return;
        }
        if (!GLOBAL_ATTRS.has(name) && !(allowedTagAttrs && allowedTagAttrs.has(name))) return;
        if (name === 'href') {
          if (!isSafeClientContentUrl(attr.value, true)) return;
          out.setAttribute('href', attr.value.trim());
          return;
        }
        if (name === 'src' || name === 'poster') {
          if (!isSafeClientContentUrl(attr.value, false)) return;
          out.setAttribute(name, attr.value.trim());
          return;
        }
        out.setAttribute(name, attr.value);
      });
      if (tag === 'img' && !out.getAttribute('src')) return;
      if (tag === 'a' && out.getAttribute('target') === '_blank') {
        out.setAttribute('rel', 'noopener noreferrer');
      }
      srcNode.childNodes.forEach((ch) => copySafeNode(ch, out));
      dstParent.appendChild(out);
    };

    doc.body.childNodes.forEach((ch) => copySafeNode(ch, cleanRoot));
    return cleanRoot.innerHTML;
  }

  function resolveClientEntryUrl({ lang = '', slug = '', status = '', contentId = '', forPreview = false } = {}) {
    if (!editorForm) return { href: '', displayPath: '', fullUrl: '', usesNativeTheme: true };
    const safeLang = (lang || activeLang || editorForm.getAttribute('data-default-lang') || 'en').trim().toLowerCase();
    const postType = (editorForm.getAttribute('data-post-type') || 'post').trim().toLowerCase();
    const siteMode = (editorForm.getAttribute('data-site-mode') || 'fullstack').trim().toLowerCase();
    const urlMode = (editorForm.getAttribute('data-url-mode') || 'prefixed').trim().toLowerCase();
    const rawFrontendUrl = (editorForm.getAttribute('data-frontend-url') || '').trim().replace(/\/+$/, '');
    let frontendUrl = rawFrontendUrl;
    if (frontendUrl && typeof window !== 'undefined' && window.location && window.location.hostname) {
      try {
        const fu = new URL(frontendUrl);
        const h = String(fu.hostname || '').toLowerCase();
        const winH = String(window.location.hostname || '').toLowerCase();
        if ((h === 'localhost' || h === '127.0.0.1') && (/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(winH) || winH.endsWith('.local'))) {
          fu.hostname = winH;
          frontendUrl = fu.toString().replace(/\/+$/, '');
        }
      } catch {}
    }
    const siteUrl = (frontendUrl || editorForm.getAttribute('data-site-url') || window.location.origin || '').replace(/\/+$/, '');
    const staticPublicUrl = (editorForm.getAttribute('data-static-public-url') || '').trim();
    const hasStaticBlog = editorForm.getAttribute('data-has-static-blog') === '1';
    const rawPattern = (
      postType === 'page'
        ? editorForm.getAttribute('data-page-url-pattern')
        : editorForm.getAttribute('data-post-url-pattern')
    ) || '';
    const cleanPattern = rawPattern.trim();
    const cleanSlug = String(slug || '').trim();
    const catSlug = postType === 'post' ? getEditorPrimaryCategorySlug() : '';
    const cid = String(contentId || editorForm.getAttribute('data-content-id') || '').trim();
    const effStatus = String(status || editorForm.querySelector('[name="status"]')?.value || 'draft').trim().toLowerCase();

    if (staticPublicUrl) {
      const href = siteMode === 'headless' && frontendUrl ? `${frontendUrl}${staticPublicUrl}` : staticPublicUrl;
      return {
        href,
        displayPath: staticPublicUrl,
        fullUrl: `${siteUrl}${staticPublicUrl}`,
        usesNativeTheme: false,
      };
    }

    let relPath = '';
    if (cleanSlug) {
      if (cleanPattern && cleanPattern.startsWith('/')) {
        relPath = cleanPattern
          .replace(/\{lang\}/g, encodeURIComponent(safeLang))
          .replace(/\{slug\}/g, encodeURIComponent(cleanSlug))
          .replace(/\{category\}/g, catSlug ? encodeURIComponent(catSlug) : '')
          .replace(/\/{2,}/g, '/');
        if (!relPath.startsWith('/')) relPath = `/${relPath}`;
      } else if (urlMode === 'root') {
        relPath = `/${encodeURIComponent(cleanSlug)}`;
      } else {
        relPath = `/${encodeURIComponent(safeLang)}/${encodeURIComponent(cleanSlug)}`;
      }
    }

    const publicHref =
      !relPath
        ? ''
        : siteMode === 'headless'
          ? (frontendUrl ? `${frontendUrl}${relPath}` : '')
          : relPath;
    const fullUrl = relPath ? `${siteUrl}${relPath}` : `${siteUrl}/`;

    if (forPreview) {
      if (siteMode === 'static_host') {
        if ((postType === 'post' && (hasStaticBlog || cleanPattern) && publicHref) || (postType === 'page' && cleanPattern && publicHref)) {
          return { href: publicHref, displayPath: relPath, fullUrl, usesNativeTheme: false };
        }
        return { href: '', displayPath: relPath, fullUrl, usesNativeTheme: false };
      }
      if (siteMode === 'headless') {
        return { href: publicHref, displayPath: relPath, fullUrl, usesNativeTheme: false };
      }
      if (effStatus === 'published' && publicHref) {
        return { href: publicHref, displayPath: relPath, fullUrl, usesNativeTheme: true };
      }
      const nativeHref = cid ? `/preview/${encodeURIComponent(cid)}?lang=${encodeURIComponent(safeLang)}` : '';
      return { href: nativeHref, displayPath: relPath || nativeHref, fullUrl, usesNativeTheme: true };
    }

    return { href: publicHref, displayPath: relPath, fullUrl, usesNativeTheme: siteMode === 'fullstack' };
  }

  function updateSeoAndStats() {
    if (!editorForm) return;
    const surf = document.querySelector(`[data-visual="${activeLang}"]`);
    const title = (editorForm.querySelector(`[name="title_${activeLang}"]`)?.value || '').trim();
    const slug = (editorForm.querySelector(`[name="slug_${activeLang}"]`)?.value || '').trim().toLowerCase();
    const seoTitleRaw = (editorForm.querySelector(`[name="seo_title_${activeLang}"]`)?.value || '').trim();
    const seoTitle = seoTitleRaw || title;
    const seoDesc = (editorForm.querySelector(`[name="seo_description_${activeLang}"]`)?.value || '').trim();
    const summary = (editorForm.querySelector(`[name="summary_${activeLang}"]`)?.value || '').trim();
    const kw = (editorForm.querySelector(`[name="focus_keyword_${activeLang}"]`)?.value || '').trim().toLowerCase();
    const isPillar = Boolean(editorForm.querySelector('[name="is_pillar"]')?.checked);
    const schemaType = editorForm.querySelector(`[name="schema_type_${activeLang}"]`)?.value || 'Article';
    const text = (surf?.innerText || '').replace(/\s+/g, ' ').trim();
    const plainLower = text.toLowerCase();
    const words = countWordsClient(text);
    const mins = words > 0 ? Math.max(1, Math.round(words / 200)) : 0;

    // SERP Pixel Width Estimates (Google Arial: Title 20px / 580px, Desc 14px / 920px)
    const titlePx = estimateSerpPx(seoTitle, 20);
    const descPx = estimateSerpPx(seoDesc, 14);
    const titleStatus = !seoTitle.length ? '' : (seoTitle.length >= 15 && seoTitle.length <= 60 && titlePx <= 580) ? 'good' : (seoTitle.length <= 70 && titlePx <= 620) ? 'warn' : 'bad';
    const descStatus = !seoDesc.length ? '' : (seoDesc.length >= 50 && seoDesc.length <= 160 && descPx <= 920) ? 'good' : (seoDesc.length <= 170 && descPx <= 980) ? 'warn' : 'bad';

    const titleLenBadge = editorForm.querySelector(`[data-seo-title-len="${activeLang}"]`);
    if (titleLenBadge) {
      titleLenBadge.textContent = `${seoTitle.length}/60 · ${titlePx}px`;
      titleLenBadge.className = 'badge ' + (titleStatus === 'good' ? 'badge-ok' : titleStatus === 'warn' ? 'badge-warn' : titleStatus === 'bad' ? 'badge-bad' : '');
    }
    const descLenBadge = editorForm.querySelector(`[data-seo-desc-len="${activeLang}"]`);
    if (descLenBadge) {
      descLenBadge.textContent = `${seoDesc.length}/160 · ${descPx}px`;
      descLenBadge.className = 'badge ' + (descStatus === 'good' ? 'badge-ok' : descStatus === 'warn' ? 'badge-warn' : descStatus === 'bad' ? 'badge-bad' : '');
    }
    updateSegBar(editorForm.querySelector(`[data-seo-title-bar="${activeLang}"]`), Math.max(seoTitle.length / 60, titlePx / 580), titleStatus);
    updateSegBar(editorForm.querySelector(`[data-seo-desc-bar="${activeLang}"]`), Math.max(seoDesc.length / 160, descPx / 920), descStatus);

    // Live Google SERP Preview (single source of truth URL)
    const slugPart = slug || title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'your-slug';
    const fullUrl = resolveClientEntryUrl({ lang: activeLang, slug: slugPart }).fullUrl;
    const serpUrlEl = document.getElementById('serp-url');
    const serpTitleEl = document.getElementById('serp-title');
    const serpDescEl = document.getElementById('serp-desc');
    if (serpUrlEl) serpUrlEl.textContent = fullUrl;
    if (serpTitleEl) serpTitleEl.textContent = seoTitle ? seoTitle.slice(0, 70) : 'Your SEO Title will appear here...';
    if (serpDescEl) {
      const d = seoDesc || summary || text.slice(0, 160);
      serpDescEl.textContent = d ? d.slice(0, 165) : 'Add a meta description (50–160 characters) to preview how search engines display this entry.';
    }

    const readPill = document.getElementById('read-time-pill');
    if (readPill) readPill.textContent = `${words} ${L('words', 'words')} · ${mins} ${L('min_read', 'min read')}`;

    // Structural DOM inspection (O(n))
    const headingEls = surf ? Array.from(surf.querySelectorAll('h2, h3, h4')) : [];
    const headingTexts = headingEls.map((h) => (h.textContent || '').trim()).filter(Boolean);
    const headingsCount = headingEls.length;
    const imgEls = surf ? Array.from(surf.querySelectorAll('img')) : [];
    const imageAlts = imgEls.map((im) => (im.getAttribute('alt') || '').trim()).filter(Boolean);
    const hasFeatured = Boolean(document.getElementById('featured-media-id')?.value);
    const hasAltImg = imageAlts.length > 0;
    const listCount = surf ? surf.querySelectorAll('ul, ol, dl').length : 0;
    const tableCount = surf ? surf.querySelectorAll('table').length : 0;
    const detailsCount = surf ? surf.querySelectorAll('details').length : 0;
    const hasVideo = surf
      ? Boolean(surf.querySelector('video')) || Array.from(surf.querySelectorAll('iframe')).some((f) => /youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com/i.test(f.getAttribute('src') || ''))
      : false;
    const hasToC =
      editorForm.getAttribute('data-enable-toc') === '1' ||
      (surf
        ? Boolean(surf.querySelector('.vp-toc, #toc, .toc, .table-of-contents, [aria-label*="table of contents" i]'))
        : false);

    const paraEls = surf ? Array.from(surf.querySelectorAll('p')) : [];
    let paraWordCounts = paraEls.map((p) => countWordsClient(p.innerText || p.textContent || '')).filter((n) => n > 0);
    if (!paraWordCounts.length && text) paraWordCounts = [words];
    const paragraphCount = paraWordCounts.length;
    const maxParagraphWords = paragraphCount ? Math.max(...paraWordCounts) : 0;
    const avgParagraphWords = paragraphCount ? Math.round(paraWordCounts.reduce((a, b) => a + b, 0) / paragraphCount) : 0;
    const shortParagraphsOk = paragraphCount > 0 && avgParagraphWords <= 120 && maxParagraphWords <= 180;

    let internalLinks = 0;
    let externalLinks = 0;
    let doFollowExternal = 0;
    let siteHost = '';
    const curSiteOrigin = getClientSiteOrigin();
    try { siteHost = curSiteOrigin ? new URL(curSiteOrigin).hostname.toLowerCase() : ''; } catch {}
    if (surf) {
      surf.querySelectorAll('a[href]').forEach((a) => {
        const href = (a.getAttribute('href') || '').trim();
        if (!href || href.startsWith('#')) return;
        let isInt = false;
        let isExt = false;
        if (href.startsWith('/') && !href.startsWith('//')) isInt = true;
        else if (/^https?:\/\//i.test(href)) {
          try {
            const u = new URL(href);
            if (siteHost && u.hostname.toLowerCase() === siteHost) isInt = true;
            else isExt = true;
          } catch { isExt = true; }
        }
        if (isInt) internalLinks++;
        else if (isExt) {
          externalLinks++;
          const relTokens = String(a.getAttribute('rel') || '').toLowerCase().split(/\s+/).filter(Boolean);
          if (!relTokens.includes('nofollow')) doFollowExternal++;
        }
      });
    }

    const linksSummary = document.getElementById('seo-links-summary');
    if (linksSummary) {
      linksSummary.textContent = `Links: ${internalLinks} internal · ${externalLinks} external (${doFollowExternal} DoFollow) · Headings: ${headingsCount}`;
    }

    // Focus keyword evaluations (1:1 parity with src/core/seo-score.js Yoast-style smart matcher)
    const hasKeyword = kw.length >= 2;
    const kwSlug = clientNormKwSlug(kw);
    const kwStems = hasKeyword ? clientExtractContentStems(kw) : [];
    const effectiveTitleLower = seoTitle.toLowerCase();
    const kwInTitle =
      hasKeyword &&
      (clientMatchesKeyphraseSmart(title, kw, false, kwStems) ||
        clientMatchesKeyphraseSmart(seoTitle, kw, false, kwStems));
    const kwInDesc = hasKeyword && clientMatchesKeyphraseSmart(seoDesc, kw, false, kwStems);
    const kwInBody = hasKeyword && clientMatchesKeyphraseSmart(plainLower, kw, false, kwStems);
    const kwInSlug =
      hasKeyword &&
      Boolean(slug) &&
      (slug.includes(kw) ||
        (kwSlug.length >= 2 && slug.includes(kwSlug)) ||
        clientMatchesKeyphraseSmart(slug, kw, true, kwStems));
    const introLen = Math.max(160, Math.ceil(plainLower.length * 0.1));
    const kwInIntro = hasKeyword && clientMatchesKeyphraseSmart(plainLower.slice(0, introLen), kw, false, kwStems);
    const kwInHeadings = hasKeyword && headingTexts.some((h) => clientMatchesKeyphraseSmart(h, kw, false, kwStems));
    const kwInImgAlt = hasKeyword && imageAlts.some((alt) => clientMatchesKeyphraseSmart(alt, kw, false, kwStems));
    const keywordCount = hasKeyword ? clientCountOccurrencesSmart(plainLower, kw, kwStems) : 0;
    const kwWordLen = hasKeyword ? Math.max(1, countWordsClient(kw)) : 1;
    const keywordDensity = hasKeyword && words > 0 ? Number((((keywordCount * kwWordLen) / words) * 100).toFixed(2)) : 0;
    const kwDensityOk =
      hasKeyword &&
      keywordDensity <= 2.8 &&
      (keywordDensity >= 0.3 || (kwWordLen >= 3 && keywordCount >= 2));
    const urlLen = slug ? fullUrl.length : 0;
    const shortUrlOk = Boolean(slug) && urlLen <= 75;
    const kwTitlePos = hasKeyword ? clientFindKeyphraseStartPos(effectiveTitleLower, kw, kwStems) : -1;
    const kwNearStart = kwTitlePos !== -1 && kwTitlePos <= Math.floor(effectiveTitleLower.length * 0.55);
    const titleHasPowerWord = clientHasPowerWord(seoTitle);
    const titleHasNumber = /[\d\u0660-\u0669]/.test(seoTitle);
    const hasMultimedia = hasFeatured || hasVideo || imgEls.length >= 1;

    if (hasKeyword) scheduleKeywordCannibalizationCheck(activeLang, kw);
    const cannibalState = hasKeyword ? kwCannibalCache.get(`${activeLang}::${kw}`) : null;
    const keywordUsedElsewhere = Boolean(cannibalState?.used);
    const cannibalTitles = Array.isArray(cannibalState?.matches)
      ? cannibalState.matches.map((m) => m.title || `#${m.id}`).slice(0, 3).join(', ')
      : '';

    const isEmpty = !title && words === 0 && !seoDesc && !hasKeyword;

    // 20-Check 4-Category Rank Math Rubric
    const idealWordTarget = isPillar ? 1000 : 600;
    const categories = [
      {
        id: 'basic',
        title: 'Basic SEO',
        color: '#10b981',
        checks: [
          {
            ok: kwInTitle,
            label: 'Focus keyword in SEO title',
            tip: !hasKeyword ? 'Add a focus keyword to evaluate title relevance' : kwInTitle ? 'Focus keyword appears in the SEO title' : 'Add the focus keyword to your SEO title',
            ai: !kwInTitle ? 'seo' : '',
          },
          {
            ok: kwInDesc,
            label: 'Focus keyword in meta description',
            tip: !hasKeyword ? 'Add a focus keyword first' : kwInDesc ? 'Focus keyword appears in meta description' : 'Include the focus keyword in your meta description',
            ai: !kwInDesc ? 'seo' : '',
          },
          {
            ok: kwInSlug,
            label: 'Focus keyword in URL slug',
            tip: !hasKeyword ? 'Add a focus keyword first' : kwInSlug ? `Found in slug (${slug})` : 'Include the focus keyword in the URL slug',
          },
          {
            ok: kwInIntro,
            label: 'Focus keyword in first 10% of content',
            tip: !hasKeyword ? 'Add a focus keyword first' : kwInIntro ? 'Mentioned in opening section' : 'Mention the focus keyword in the opening paragraph',
          },
          {
            ok: kwInBody,
            label: 'Focus keyword in content body',
            tip: !hasKeyword ? 'Add a focus keyword first' : kwInBody ? `Found ${keywordCount} time(s) in content` : 'Use the focus keyword naturally in the body copy',
          },
          {
            ok: words >= idealWordTarget,
            label: isPillar ? 'Pillar length (1000+ words)' : 'Content length (600+ words ideal)',
            tip: words >= idealWordTarget ? `${words} words (meets ${idealWordTarget}+ ideal target)` : `${words} words (minimum 150 basic, aim for ${idealWordTarget}+)`,
            ai: words < 150 ? 'outline' : '',
          },
        ],
      },
      {
        id: 'additional',
        title: 'Additional',
        color: '#2563eb',
        checks: [
          {
            ok: kwInHeadings,
            label: 'Keyword in H2/H3/H4 subheadings',
            tip: !hasKeyword ? 'Add a focus keyword first' : kwInHeadings ? 'Found in subheadings' : 'Add focus keyword to at least one H2, H3, or H4 subheading',
          },
          {
            ok: kwInImgAlt,
            label: 'Keyword in image alt text',
            tip: !hasKeyword ? 'Add a focus keyword first' : kwInImgAlt ? 'Found in image alt text' : 'Add an image with alt text containing your focus keyword',
          },
          {
            ok: kwDensityOk,
            label: `Keyword density (${keywordDensity}%)`,
            tip: !hasKeyword ? 'Set a focus keyword to measure density' : `${keywordDensity}% (${keywordCount} occurrences; optimal 0.5%–2.5%)`,
          },
          {
            ok: shortUrlOk,
            label: `Short URL (${urlLen || 0} / 75 chars)`,
            tip: !slug ? 'No slug set yet' : shortUrlOk ? `URL length is ${urlLen} chars (<= 75)` : `URL is ${urlLen} chars; shorten to <= 75 chars`,
          },
          {
            ok: externalLinks >= 1,
            label: 'External links present',
            tip: externalLinks >= 1 ? `${externalLinks} external link(s) found` : 'Link out to at least one authoritative external source',
          },
          {
            ok: doFollowExternal >= 1,
            label: 'DoFollow external link present',
            tip: doFollowExternal >= 1 ? `${doFollowExternal} DoFollow link(s) found` : 'At least one external link should not have rel="nofollow"',
          },
          {
            ok: internalLinks >= 1,
            label: 'Internal links present',
            tip: internalLinks >= 1 ? `${internalLinks} internal link(s) found` : 'Add internal links to related pages on your site',
          },
          {
            ok: !keywordUsedElsewhere,
            label: 'No keyword cannibalization',
            tip: keywordUsedElsewhere
              ? `Duplicate focus keyword used in: ${cannibalTitles || 'another entry'}`
              : hasKeyword
                ? 'Focus keyword is unique across your site'
                : 'Set a focus keyword to check for duplicates',
          },
        ],
      },
      {
        id: 'title_readability',
        title: 'Title Readability',
        color: '#8b5cf6',
        checks: [
          {
            ok: kwNearStart,
            label: 'Keyword near start of SEO title',
            tip: !hasKeyword ? 'Set a focus keyword first' : kwNearStart ? 'Appears in the first half of SEO title' : 'Move focus keyword closer to the start of SEO title',
            ai: !kwNearStart && hasKeyword ? 'seo' : '',
          },
          {
            ok: titleHasPowerWord,
            label: 'Power or sentiment word in title',
            tip: titleHasPowerWord ? 'Compelling power word detected' : 'Add a power word (e.g. Guide, Best, Proven, Complete) to lift CTR',
            ai: !titleHasPowerWord ? 'seo' : '',
          },
          {
            ok: titleHasNumber,
            label: 'Number in SEO title',
            tip: titleHasNumber ? 'Title contains a number' : 'Including a number (e.g. 7 Tips, 2027) boosts click-through rate',
          },
        ],
      },
      {
        id: 'content_readability',
        title: 'Content Readability',
        color: '#8b5cf6',
        checks: [
          {
            ok: hasToC,
            label: 'Table of Contents present',
            tip: hasToC ? 'Table of Contents detected' : 'Enable Auto ToC in Settings → Reading or insert a ToC block',
          },
          {
            ok: shortParagraphsOk,
            label: 'Short, scannable paragraphs',
            tip: paragraphCount === 0 ? 'No paragraphs found yet' : shortParagraphsOk ? `Avg ${avgParagraphWords} words/para (max ${maxParagraphWords})` : `Avg ${avgParagraphWords} words/para, max ${maxParagraphWords} (keep avg <= 120, max <= 180)`,
            ai: !shortParagraphsOk && words > 100 ? 'improve' : '',
          },
          {
            ok: hasMultimedia,
            label: 'Visual multimedia (images/videos)',
            tip: hasMultimedia ? `${imgEls.length} inline image(s)${hasVideo ? ', video' : ''}${hasFeatured ? ', featured image' : ''}` : 'Add a featured image, inline image, or video',
          },
        ],
      },
    ];

    // 5-Check GEO (AI Citability) Score (0–100)
    const firstParaWords = paraWordCounts.length ? paraWordCounts[0] : words;
    const directIntroOk = firstParaWords >= 8 && firstParaWords <= 60;
    const structuredListsOk = listCount >= 1 || tableCount >= 1;
    const geoHeadingsOk = headingsCount >= 2;
    const hasQuestionHeading = headingTexts.some((h) => /\?$|^(?:what|how|why|when|where|who|which|can|does|is|are|comment|pourquoi|qu'est|cómo|wie|como|كيف|ما|هل)\b/i.test(h.trim()));
    const hasQaOrHowTo = detailsCount >= 1 || hasQuestionHeading || schemaType === 'FAQPage' || schemaType === 'HowTo' || /\b(?:faq|q&a|frequently asked|how to|step\s+1)\b/i.test(text);
    const statTokens = text.match(/(?:\b\d+(?:[.,]\d+)?\s*(?:%|ms|s|kb|mb|gb|tb|x|k|m|b|million|billion|users|days|hours|minutes|years|px|usd|eur)\b|\b(?:19|20)\d{2}\b|\$\d+)/gi) || [];
    const plainNums = text.match(/\b\d+(?:[.,]\d+)?\b/g) || [];
    const hasFactualStats = statTokens.length >= 1 || new Set(plainNums).size >= 2;

    const geoChecks = [
      { ok: directIntroOk, pts: 20, label: 'Direct answer intro (8–60 words)', tip: directIntroOk ? `Opening paragraph is ${firstParaWords} words (concise for AI snippets)` : `Opening paragraph is ${firstParaWords} words (target 8–60 words)` },
      { ok: structuredListsOk, pts: 20, label: 'Structured lists or tables', tip: structuredListsOk ? `${listCount} list(s), ${tableCount} table(s)` : 'Add bullet lists, numbered steps, or comparison tables for AI extraction' },
      { ok: geoHeadingsOk, pts: 20, label: 'Clear heading hierarchy (2+ H2/H3)', tip: geoHeadingsOk ? `${headingsCount} subheadings detected` : `Found ${headingsCount} subheading(s); use 2+ H2/H3 sections` },
      { ok: hasQaOrHowTo, pts: 20, label: 'Q&A / FAQ or HowTo structure', tip: hasQaOrHowTo ? 'FAQ, question heading, or HowTo structure detected' : 'Add question headings, FAQ accordion, or FAQPage/HowTo schema' },
      { ok: hasFactualStats, pts: 20, label: 'Verifiable facts, stats & numbers', tip: hasFactualStats ? 'Concrete benchmarks, dates, or numbers detected' : 'Include concrete metrics, dates, or figures to boost AI citations' },
    ];
    const geoScore = isEmpty ? 0 : geoChecks.reduce((acc, c) => acc + (c.ok ? c.pts : 0), 0);
    categories.push({ id: 'geo', title: 'GEO (AI Citability)', color: '#f59e0b', checks: geoChecks });

    // Compute truthful 0-100 Hybrid SEO score directly from the 20 displayed checks
    // (Basic SEO 50% + Additional 30% + Title & Content Readability 20%) — 1:1 identical to src/core/seo-score.js
    const _bPassed = categories[0].checks.filter((c) => c.ok).length;
    const _aPassed = categories[1].checks.filter((c) => c.ok).length;
    const _rChecks = [...categories[2].checks, ...categories[3].checks];
    const _rPassed = _rChecks.filter((c) => c.ok).length;
    const score = isEmpty
      ? 0
      : Math.round(
          (_bPassed / categories[0].checks.length) * 50 +
          (_aPassed / categories[1].checks.length) * 30 +
          (_rPassed / _rChecks.length) * 20
        );

    // Topbar Score Pills
    const scorePill = document.getElementById('seo-score-pill');
    if (scorePill) {
      scorePill.textContent = `${L('seo_score', 'SEO')}: ${score}/100`;
      scorePill.className = 'badge ' + (score >= 80 ? 'badge-ok' : score >= 50 ? 'badge-warn' : 'badge-bad');
    }
    const geoPill = document.getElementById('geo-score-pill');
    if (geoPill) {
      geoPill.textContent = `GEO: ${geoScore}/100`;
      geoPill.className = 'badge ' + (geoScore >= 80 ? 'badge-ok' : geoScore >= 40 ? 'badge-warn' : 'badge-bad');
    }

    // Update Interactive 4-Pillar SEO & GEO Donut (#ed-seo-donut)
    const edDonut = document.getElementById('ed-seo-donut');
    if (edDonut) {
      const basicCat = categories[0];
      const addCat = categories[1];
      const readChecks = [...categories[2].checks, ...categories[3].checks];
      const basicPassed = basicCat.checks.filter((c) => c.ok).length;
      const addPassed = addCat.checks.filter((c) => c.ok).length;
      const readPassed = readChecks.filter((c) => c.ok).length;
      const geoPassed = geoChecks.filter((c) => c.ok).length;

      const pillarData = [
        {
          label: 'Basic SEO',
          short: 'Basic',
          pct: Math.round((basicPassed / basicCat.checks.length) * 100),
          active: basicPassed > 0,
          color: '#10b981',
          status: `${basicPassed}/${basicCat.checks.length} checks passed`,
          desc: basicCat.checks.filter((c) => !c.ok).slice(0, 2).map((c) => 'Missing: ' + c.label).join(' · ') || 'All Basic SEO checks passing!',
        },
        {
          label: 'Additional SEO',
          short: 'Additional',
          pct: Math.round((addPassed / addCat.checks.length) * 100),
          active: addPassed > 0,
          color: '#2563eb',
          status: `${addPassed}/${addCat.checks.length} checks passed`,
          desc: addCat.checks.filter((c) => !c.ok).slice(0, 2).map((c) => 'Missing: ' + c.label).join(' · ') || 'All Additional SEO checks passing!',
        },
        {
          label: 'Readability',
          short: 'Readability',
          pct: Math.round((readPassed / readChecks.length) * 100),
          active: readPassed > 0,
          color: '#8b5cf6',
          status: `${readPassed}/${readChecks.length} checks passed`,
          desc: readChecks.filter((c) => !c.ok).slice(0, 2).map((c) => 'Tip: ' + c.label).join(' · ') || 'Title & Content Readability look great!',
        },
        {
          label: 'GEO (AI Citability)',
          short: 'GEO AI',
          pct: geoScore,
          active: geoScore > 0,
          color: '#f59e0b',
          status: `${geoPassed}/${geoChecks.length} AI signals (${geoScore}%)`,
          desc: geoChecks.filter((c) => !c.ok).slice(0, 2).map((c) => 'Improve: ' + c.label).join(' · ') || 'Ready for ChatGPT, Perplexity & Gemini citations!',
        },
      ];

      edDonut.setAttribute('data-segments', JSON.stringify(pillarData));
      const donutCenter = document.getElementById('ed-seo-donut-center');
      const donutVal = document.getElementById('ed-seo-donut-val');
      const donutSub = document.getElementById('ed-seo-donut-sub');
      if (donutCenter) {
        donutCenter.setAttribute('data-default-val', String(score));
        donutCenter.setAttribute('data-default-sub', '/ 100');
      }
      if (!edDonut.classList.contains('is-hovering')) {
        if (donutVal) donutVal.textContent = String(score);
        if (donutSub) donutSub.textContent = '/ 100';
      }

      const circ = Number((2 * Math.PI * 42).toFixed(2));
      const slotLen = circ / 4;
      const maxArc = slotLen - 4;
      pillarData.forEach((p, idx) => {
        const segEl = edDonut.querySelector(`.vp-donut-seg[data-seo-seg="${idx}"], .vp-donut-seg[data-seg-idx="${idx}"]`);
        if (segEl) {
          const drawLen = p.pct > 0 ? Math.max(5, Number(((p.pct / 100) * maxArc).toFixed(2))) : 4;
          segEl.setAttribute('stroke-dasharray', `${drawLen} ${circ}`);
          segEl.setAttribute('stroke-dashoffset', String(Number((-idx * slotLen).toFixed(2))));
          segEl.style.opacity = p.pct > 0 ? '' : '0.32';
        }
      });

      const setCatVal = (k, val) => {
        const el = edDonut.querySelector(`[data-seo-cat-val="${k}"]`);
        if (el) el.textContent = val;
      };
      setCatVal('basic', `${basicPassed}/${basicCat.checks.length}`);
      setCatVal('additional', `${addPassed}/${addCat.checks.length}`);
      setCatVal('readability', `${readPassed}/${readChecks.length}`);
      setCatVal('geo', `${geoScore}%`);
    }

    // Render 4+1 Collapsible Category Accordions in #seo-checklist
    const checklist = document.getElementById('seo-checklist');
    if (checklist) {
      checklist.textContent = '';
      categories.forEach((cat) => {
        const passed = cat.checks.filter((c) => c.ok).length;
        const errors = cat.checks.length - passed;
        const isOpen = Boolean(seoAccOpenState[cat.id]);

        const acc = document.createElement('div');
        acc.className = 'vp-seo-acc' + (isOpen ? '' : ' collapsed');
        acc.setAttribute('data-seo-cat', cat.id);

        const head = document.createElement('button');
        head.type = 'button';
        head.className = 'vp-seo-acc-head';
        head.setAttribute('aria-expanded', isOpen ? 'true' : 'false');

        const titleSpan = document.createElement('span');
        titleSpan.textContent = cat.title;

        const rightWrap = document.createElement('span');
        rightWrap.style.display = 'inline-flex';
        rightWrap.style.alignItems = 'center';
        rightWrap.style.gap = '0.35rem';

        const statusBadge = document.createElement('span');
        statusBadge.className = 'badge ' + (errors === 0 ? 'badge-ok' : errors <= 2 ? 'badge-warn' : 'badge-bad');
        statusBadge.textContent = errors === 0 ? 'All Good' : `${errors} ${errors === 1 ? 'Error' : 'Errors'}`;
        rightWrap.appendChild(statusBadge);

        head.append(titleSpan, rightWrap);
        head.addEventListener('click', () => {
          const nextCollapsed = acc.classList.toggle('collapsed');
          seoAccOpenState[cat.id] = !nextCollapsed;
          head.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
        });

        const body = document.createElement('div');
        body.className = 'vp-seo-acc-body';

        cat.checks.forEach((chk) => {
          const row = document.createElement('div');
          row.className = 'vp-seo-check';

          const dot = document.createElement('span');
          dot.className = 'vp-seo-dot ' + (chk.ok ? 'ok' : 'bad');
          dot.textContent = chk.ok ? '✓' : '✕';

          const textWrap = document.createElement('div');
          textWrap.style.flex = '1';
          textWrap.style.minWidth = '0';

          const lblLine = document.createElement('div');
          lblLine.style.display = 'flex';
          lblLine.style.alignItems = 'center';
          lblLine.style.justifyContent = 'space-between';
          lblLine.style.gap = '0.35rem';

          const lblSpan = document.createElement('span');
          lblSpan.style.color = chk.ok ? 'var(--vp-text)' : 'var(--vp-muted)';
          lblSpan.textContent = chk.label;
          lblLine.appendChild(lblSpan);

          const actionsSpan = document.createElement('span');
          actionsSpan.style.display = 'inline-flex';
          actionsSpan.style.alignItems = 'center';
          actionsSpan.style.gap = '0.28rem';
          actionsSpan.style.flexShrink = '0';

          if (chk.ai && !chk.ok) {
            const aiBtn = document.createElement('button');
            aiBtn.type = 'button';
            aiBtn.className = 'row-act-btn';
            aiBtn.style.fontSize = '0.7rem';
            aiBtn.textContent = 'Fix with AI';
            aiBtn.addEventListener('click', () => triggerEditorAiAction(chk.ai));
            actionsSpan.appendChild(aiBtn);
          }

          if (chk.tip) {
            const qMark = document.createElement('span');
            qMark.className = 'badge';
            qMark.style.cursor = 'help';
            qMark.style.padding = '0 0.34rem';
            qMark.style.fontSize = '0.68rem';
            qMark.setAttribute('data-tip', chk.tip);
            qMark.textContent = '?';
            actionsSpan.appendChild(qMark);
          }

          lblLine.appendChild(actionsSpan);
          textWrap.appendChild(lblLine);
          row.append(dot, textWrap);
          body.appendChild(row);
        });

        acc.append(head, body);
        checklist.appendChild(acc);
      });
    }
  }

  // Click SEO or GEO pills in Topbar to jump straight to SEO & GEO Inspector Tab
  ['seo-score-pill', 'geo-score-pill'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => {
      document.getElementById('g-inspector')?.classList.remove('hidden');
      const seoTab = document.querySelector('[data-insp-tab="seo"]');
      if (seoTab) seoTab.click();
    });
  });

  // Auto-generate SEO Title & Meta Description buttons
  document.querySelectorAll('.ed-seo-autogen-btn').forEach((btn) => {
    btn.addEventListener('click', () => autoGenerateSeoFields(btn.getAttribute('data-lang') || activeLang));
  });

  // SEO Inspector Subtabs (Checklist & Meta vs Advanced & Redirect)
  document.querySelectorAll('[data-seo-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-seo-subtab');
      document.querySelectorAll('[data-seo-subtab]').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('[data-seo-subpanel]').forEach((p) => {
        p.style.display = p.getAttribute('data-seo-subpanel') === tab ? 'block' : 'none';
      });
    });
  });

  // Advanced Inline Redirect Toggle & 410/451 Destination Handling
  const edInlineRedirToggle = document.getElementById('ed-inline-redir-toggle');
  const edInlineRedirFields = document.getElementById('ed-inline-redir-fields');
  const edInlineRedirCode = document.getElementById('ed-inline-redir-code');
  const syncInlineRedirUI = () => {
    if (edInlineRedirFields && edInlineRedirToggle) {
      edInlineRedirFields.style.display = edInlineRedirToggle.checked ? 'block' : 'none';
    }
    const urlInput = editorForm?.querySelector('[name="inline_redirect_url"]');
    if (urlInput && edInlineRedirCode) {
      const noDest = edInlineRedirCode.value === '410' || edInlineRedirCode.value === '451';
      urlInput.disabled = noDest;
      urlInput.style.opacity = noDest ? '0.55' : '';
      urlInput.placeholder = noDest ? 'Not required for 410 / 451 status' : '/en/new-url or https://...';
    }
  };
  edInlineRedirToggle?.addEventListener('change', syncInlineRedirUI);
  edInlineRedirCode?.addEventListener('change', syncInlineRedirUI);
  syncInlineRedirUI();

  // Lot 8A: Inline "+ Add feature image" button -> triggers Media Picker for Featured Image
  document.getElementById('ed-inline-feature-btn')?.addEventListener('click', () => {
    document.getElementById('pick-featured-media-btn')?.click();
  });

  // Lot 8A: Slug Lock / Unlock button on published entries
  document.querySelectorAll('.ed-slug-unlock-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const row = btn.closest('.vp-slug-lock-row');
      const inp = row?.querySelector('input[type="text"]') || document.getElementById('ed-slug-input');
      if (!inp) return;
      const isLocked = inp.readOnly || inp.hasAttribute('readonly');
      const lblSpan = btn.querySelector('span');
      if (isLocked) {
        inp.readOnly = false;
        inp.removeAttribute('readonly');
        inp.setAttribute('data-slug-locked', '0');
        if (lblSpan) lblSpan.textContent = L('ed_lock', 'Lock');
        else btn.textContent = L('ed_lock', 'Lock');
        btn.classList.add('btn-primary');
        inp.focus();
        inp.select();
        toast('Slug unlocked — saving a changed slug creates an automatic 301 redirect.');
      } else {
        inp.readOnly = true;
        inp.setAttribute('readonly', 'readonly');
        inp.setAttribute('data-slug-locked', '1');
        if (lblSpan) lblSpan.textContent = L('ed_unlock', 'Unlock');
        else btn.textContent = L('ed_unlock', 'Unlock');
        btn.classList.remove('btn-primary');
      }
    });
  });

  // Lot 8A: Split-Screen Live Preview Pane (#g-live-preview)
  const lpPane = document.getElementById('g-live-preview');
  const lpToggleBtn = document.getElementById('g-toggle-live-preview');
  const lpModeSel = document.getElementById('g-lp-mode');
  const lpDimsEl = document.getElementById('g-lp-dims') || document.getElementById('g-preview-dims');
  const lpRefreshBtn = document.getElementById('g-lp-refresh') || document.getElementById('g-preview-refresh');
  const lpOpenTab = document.getElementById('g-lp-open-tab');
  const lpCloseBtn = document.getElementById('g-lp-close');
  const lpStage = document.getElementById('g-lp-stage');
  const edShellEl = document.getElementById('g-editor-shell');

  function getLpIframe() {
    let ifr = document.getElementById('g-lp-iframe') || document.getElementById('g-preview-iframe');
    const cid = editorForm?.getAttribute('data-content-id');
    if (!ifr && cid && lpStage) {
      const empty = document.getElementById('g-lp-empty');
      if (empty) empty.remove();
      ifr = document.createElement('iframe');
      ifr.id = 'g-lp-iframe';
      ifr.className = 'g-lp-frame';
      ifr.title = 'Live preview';
      lpStage.appendChild(ifr);
    }
    return ifr;
  }

  function applyLpDevice(device) {
    const dev = device || lpModeSel?.value || 'responsive';
    const ifr = getLpIframe();
    if (ifr) {
      ifr.classList.remove('lp-desktop', 'lp-tablet', 'lp-mobile');
      if (dev === 'desktop') ifr.classList.add('lp-desktop');
      else if (dev === 'tablet') ifr.classList.add('lp-tablet');
      else if (dev === 'mobile') ifr.classList.add('lp-mobile');
    }
    if (lpModeSel && lpModeSel.value !== dev) lpModeSel.value = dev;
    document.querySelectorAll('.g-preview-dev-btn[data-device]').forEach((b) => {
      b.classList.toggle('btn-primary', b.getAttribute('data-device') === dev);
    });
    if (lpDimsEl) {
      const map = { responsive: '100%', desktop: '1280px', tablet: '768px', mobile: '375px' };
      const w = ifr && dev === 'responsive' && ifr.clientWidth ? `${ifr.clientWidth}px` : (map[dev] || '100%');
      lpDimsEl.textContent = dev === 'responsive' ? `${L('ed_lp_responsive', 'Responsive')} (${w})` : (map[dev] || '100%');
    }
  }

  reloadSplitLivePreview = function () {
    if (!lpPane || !lpPane.classList.contains('open')) return;
    const cid = editorForm?.getAttribute('data-content-id');
    if (!cid) return;
    const curSlug = (editorForm?.querySelector(`[name="slug_${activeLang}"]`)?.value || '').trim();
    const curStatus = editorForm?.querySelector('[name="status"]')?.value || 'draft';
    const previewInfo = resolveClientEntryUrl({
      lang: activeLang,
      slug: curSlug,
      status: curStatus,
      contentId: cid,
      forPreview: true,
    });
    const baseSrc = previewInfo.href || '';
    if (lpOpenTab) {
      if (baseSrc) {
        lpOpenTab.href = baseSrc;
        lpOpenTab.style.display = 'inline-flex';
      } else {
        lpOpenTab.href = '#';
        lpOpenTab.style.display = 'none';
      }
    }
    if (!baseSrc) {
      const existingIfr = document.getElementById('g-lp-iframe') || document.getElementById('g-preview-iframe');
      if (existingIfr) existingIfr.remove();
      if (lpStage && !document.getElementById('g-lp-empty')) {
        const msg = document.createElement('div');
        msg.id = 'g-lp-empty';
        msg.style.cssText = 'align-self:center;text-align:center;color:var(--vp-muted);font-size:0.86rem;padding:2rem;max-width:360px;';
        msg.textContent = 'Configure Frontend Site URL or Post URL Pattern in Settings → General to preview directly on your site.';
        lpStage.appendChild(msg);
      }
      return;
    }
    const ifr = getLpIframe();
    if (ifr) {
      ifr.setAttribute('data-base-src', baseSrc);
      const isNativePreview = baseSrc.startsWith('/preview/');
      const sep = baseSrc.includes('?') ? '&' : '?';
      ifr.src = isNativePreview ? `${baseSrc}&preview=1&_t=${Date.now()}` : `${baseSrc}${sep}_t=${Date.now()}`;
      applyLpDevice(lpModeSel?.value || 'responsive');
    }
  };

  function setLivePreviewOpen(open) {
    if (!lpPane) return;
    lpPane.classList.toggle('open', Boolean(open));
    edShellEl?.classList.toggle('is-live-preview', Boolean(open));
    lpToggleBtn?.classList.toggle('btn-primary', Boolean(open));
    if (open) {
      reloadSplitLivePreview();
      if (window.innerWidth <= 960) {
        lpPane.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }

  lpToggleBtn?.addEventListener('click', () => setLivePreviewOpen(!lpPane?.classList.contains('open')));
  lpCloseBtn?.addEventListener('click', () => setLivePreviewOpen(false));
  lpRefreshBtn?.addEventListener('click', () => reloadSplitLivePreview());
  lpModeSel?.addEventListener('change', () => applyLpDevice(lpModeSel.value));
  document.querySelectorAll('.g-preview-dev-btn[data-device]').forEach((btn) => {
    btn.addEventListener('click', () => applyLpDevice(btn.getAttribute('data-device') || 'responsive'));
  });
  window.addEventListener('resize', () => {
    if (lpPane?.classList.contains('open') && (!lpModeSel || lpModeSel.value === 'responsive')) {
      applyLpDevice('responsive');
    }
  });

  // Lot 8A: Live API Inspector Tab ([data-insp-panel="api"])
  let lastApiJsonText = '';
  let lastApiFullUrl = '';
  const apiBlocksToggle = document.getElementById('ed-api-blocks-toggle');
  const apiEndpointEl = document.getElementById('ed-api-endpoint-url');
  const apiJsonPre = document.getElementById('ed-api-json-pre');

  loadApiInspectorPanel = async function () {
    if (!apiJsonPre || !editorForm) return;
    const cid = editorForm.getAttribute('data-content-id');
    if (!cid) {
      lastApiJsonText = '';
      lastApiFullUrl = '';
      if (apiEndpointEl) apiEndpointEl.textContent = '';
      apiJsonPre.textContent = 'Save this entry first to inspect its live REST API v1 JSON payload.';
      return;
    }
    const postType = editorForm.getAttribute('data-post-type') || 'post';
    const resource = postType === 'page' ? 'pages' : 'posts';
    const qs = new URLSearchParams({ lang: activeLang });
    if (apiBlocksToggle?.checked) qs.set('format', 'blocks');
    const apiPath = `/api/v1/${resource}/${encodeURIComponent(cid)}?${qs.toString()}`;
    const siteBase = (editorForm.getAttribute('data-site-url') || window.location.origin || '').replace(/\/+$/, '');
    lastApiFullUrl = siteBase + apiPath;
    if (apiEndpointEl) apiEndpointEl.textContent = `GET ${apiPath}`;
    apiJsonPre.textContent = 'Fetching live JSON from REST API v1...';
    try {
      const res = await fetch(apiPath, { headers: { Accept: 'application/json' } });
      const text = await res.text();
      let formatted = text;
      try {
        formatted = JSON.stringify(JSON.parse(text), null, 2);
      } catch {}
      lastApiJsonText = formatted;
      apiJsonPre.textContent = res.ok ? formatted : `// HTTP ${res.status} (${res.status === 404 ? 'Publish entry to expose on public REST API v1' : 'API response'})\n${formatted}`;
    } catch {
      lastApiJsonText = '';
      apiJsonPre.textContent = 'Network error while fetching REST API v1.';
    }
  };
  apiBlocksToggle?.addEventListener('change', () => loadApiInspectorPanel());
  document.getElementById('ed-api-refresh')?.addEventListener('click', () => loadApiInspectorPanel());
  document.getElementById('ed-api-copy-json')?.addEventListener('click', (e) => {
    if (!lastApiJsonText) { toast('No JSON loaded yet'); return; }
    copyTextToClipboard(lastApiJsonText, e.currentTarget);
  });
  document.getElementById('ed-api-copy-curl')?.addEventListener('click', (e) => {
    if (!lastApiFullUrl) { toast('Save entry first to copy cURL'); return; }
    copyTextToClipboard(`curl -s "${lastApiFullUrl}" -H "Accept: application/json"`, e.currentTarget);
  });

  // Lot 8E: Preview Snippet & Social Editor Modal (#ed-snippet-modal)
  const snipModal = document.getElementById('ed-snippet-modal');
  if (snipModal && editorForm) {
    const snipSerpBox = document.getElementById('ed-snip-serp-box');
    const snipUrlEl = document.getElementById('ed-snip-url');
    const snipTitleEl = document.getElementById('ed-snip-title');
    const snipDescEl = document.getElementById('ed-snip-desc');
    const snipTitleIn = document.getElementById('ed-snip-title-in');
    const snipSlugIn = document.getElementById('ed-snip-slug-in');
    const snipDescIn = document.getElementById('ed-snip-desc-in');
    const snipTitleMetrics = document.getElementById('ed-snip-title-metrics');
    const snipSlugMetrics = document.getElementById('ed-snip-slug-metrics');
    const snipDescMetrics = document.getElementById('ed-snip-desc-metrics');
    const snipTitleBar = document.getElementById('ed-snip-title-bar');
    const snipSlugBar = document.getElementById('ed-snip-slug-bar');
    const snipDescBar = document.getElementById('ed-snip-desc-bar');
    const socTitleEl = document.getElementById('ed-soc-title');
    const socDescEl = document.getElementById('ed-soc-desc');

    const renderSnippetPreview = () => {
      const fallbackTitle = (editorForm.querySelector(`[name="title_${activeLang}"]`)?.value || '').trim();
      const tVal = (snipTitleIn?.value || '').trim() || fallbackTitle;
      const sVal = (snipSlugIn?.value || '').trim() || fallbackTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'your-slug';
      const dVal = (snipDescIn?.value || '').trim();
      const fullUrl = resolveClientEntryUrl({ lang: activeLang, slug: sVal }).fullUrl;
      const tPx = estimateSerpPx(tVal, 20);
      const dPx = estimateSerpPx(dVal, 14);

      if (snipUrlEl) snipUrlEl.textContent = fullUrl;
      if (snipTitleEl) snipTitleEl.textContent = tVal || 'Your SEO Title...';
      if (snipDescEl) snipDescEl.textContent = dVal || 'Add a compelling meta description (50–160 characters)...';
      if (socTitleEl) socTitleEl.textContent = tVal || 'Post Title';
      if (socDescEl) socDescEl.textContent = dVal || 'Social card description preview.';

      const tStatus = !tVal.length ? '' : (tVal.length >= 15 && tVal.length <= 60 && tPx <= 580) ? 'good' : (tVal.length <= 70 && tPx <= 620) ? 'warn' : 'bad';
      const sStatus = !sVal.length ? '' : fullUrl.length <= 75 ? 'good' : fullUrl.length <= 95 ? 'warn' : 'bad';
      const dStatus = !dVal.length ? '' : (dVal.length >= 50 && dVal.length <= 160 && dPx <= 920) ? 'good' : (dVal.length <= 170 && dPx <= 980) ? 'warn' : 'bad';

      if (snipTitleMetrics) snipTitleMetrics.textContent = `${tVal.length} / 60 (${tPx}px / 580px)`;
      if (snipSlugMetrics) snipSlugMetrics.textContent = `${fullUrl.length} / 75`;
      if (snipDescMetrics) snipDescMetrics.textContent = `${dVal.length} / 160 (${dPx}px / 920px)`;
      updateSegBar(snipTitleBar, Math.max(tVal.length / 60, tPx / 580), tStatus);
      updateSegBar(snipSlugBar, fullUrl.length / 75, sStatus);
      updateSegBar(snipDescBar, Math.max(dVal.length / 160, dPx / 920), dStatus);
    };

    syncSnippetModalFromEditor = () => {
      const seoTitleInp = editorForm.querySelector(`[name="seo_title_${activeLang}"]`);
      const slugInp = editorForm.querySelector(`[name="slug_${activeLang}"]`);
      const seoDescInp = editorForm.querySelector(`[name="seo_description_${activeLang}"]`);
      if (snipTitleIn) snipTitleIn.value = seoTitleInp?.value || '';
      if (snipSlugIn) {
        snipSlugIn.value = slugInp?.value || '';
        snipSlugIn.readOnly = Boolean(slugInp && (slugInp.readOnly || slugInp.hasAttribute('readonly')));
      }
      if (snipDescIn) snipDescIn.value = seoDescInp?.value || '';
      renderSnippetPreview();
    };

    const syncBackToEditor = () => {
      const seoTitleInp = editorForm.querySelector(`[name="seo_title_${activeLang}"]`);
      const slugInp = editorForm.querySelector(`[name="slug_${activeLang}"]`);
      const seoDescInp = editorForm.querySelector(`[name="seo_description_${activeLang}"]`);
      if (seoTitleInp && snipTitleIn) seoTitleInp.value = snipTitleIn.value;
      if (slugInp && snipSlugIn && !slugInp.readOnly) slugInp.value = snipSlugIn.value;
      if (seoDescInp && snipDescIn) seoDescInp.value = snipDescIn.value;
      markEditorDirty();
      updateSeoAndStats();
      renderSnippetPreview();
    };

    snipTitleIn?.addEventListener('input', syncBackToEditor);
    snipSlugIn?.addEventListener('input', syncBackToEditor);
    snipDescIn?.addEventListener('input', syncBackToEditor);

    snipModal.querySelectorAll('[data-snip-tab]').forEach((tab) => {
      tab.addEventListener('click', (e) => {
        e.preventDefault();
        const t = tab.getAttribute('data-snip-tab');
        snipModal.querySelectorAll('[data-snip-tab]').forEach((el) => el.classList.toggle('active', el === tab));
        snipModal.querySelectorAll('[data-snip-panel]').forEach((p) => {
          p.style.display = p.getAttribute('data-snip-panel') === t ? 'block' : 'none';
        });
      });
    });

    snipModal.querySelectorAll('[data-snip-dev]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = btn.getAttribute('data-snip-dev');
        snipModal.querySelectorAll('[data-snip-dev]').forEach((b) => b.classList.toggle('active', b === btn));
        snipSerpBox?.classList.toggle('vp-serp-mobile', dev === 'mobile');
      });
    });

    document.getElementById('ed-snip-autogen-btn')?.addEventListener('click', () => autoGenerateSeoFields(activeLang));
    document.getElementById('ed-open-snippet-modal')?.addEventListener('click', () => {
      syncSnippetModalFromEditor();
      snipModal.classList.add('open');
      snipTitleIn?.focus();
    });
    document.getElementById('ed-snippet-close')?.addEventListener('click', () => snipModal.classList.remove('open'));
    document.getElementById('ed-snippet-done')?.addEventListener('click', () => {
      syncBackToEditor();
      snipModal.classList.remove('open');
    });
    snipModal.addEventListener('click', (e) => { if (e.target === snipModal) snipModal.classList.remove('open'); });
  }

  // Lot 8E: 16-Type Schema Generator Modal (#ed-schema-modal) & Custom JSON-LD Validation
  const schemaModal = document.getElementById('ed-schema-modal');
  if (schemaModal && editorForm) {
    const schemaSearch = document.getElementById('ed-schema-search');
    const schemaPreviewBox = document.getElementById('ed-schema-preview-box');
    const schemaPreviewPre = document.getElementById('ed-schema-preview-pre');
    const schemaTiles = Array.from(schemaModal.querySelectorAll('.vp-schema-tile[data-pick-schema], .vp-schema-card[data-pick-schema]'));

    const FAQ_HEAD_RE = /\b(?:faqs?|f\.a\.q\.?|frequently\s+asked\s+questions?|questions?\s+fr[eé]quentes?|foire\s+aux\s+questions|q\s*&\s*a|preguntas\s+frecuentes|perguntas\s+frequentes|h[aä]ufig\s+gestellte\s+fragen)\b|よくある質問|常见问题|الأسئلة\s+الشائعة/i;

    const getActiveBodyHtmlForSchema = () => {
      const htmlBox = editorForm.querySelector(`[data-html="${activeLang}"], [name="body_html_${activeLang}"]`);
      const visualEl = editorForm.querySelector(`.g-surface[data-visual="${activeLang}"], [data-visual="${activeLang}"]`);
      if (htmlBox && htmlBox.style.display !== 'none') {
        if (visualEl) visualEl.innerHTML = sanitizeEditorHtmlClient(htmlBox.value || '');
        return htmlBox.value || '';
      }
      if (visualEl) {
        const html = serializeSurfaceHtml(visualEl);
        if (htmlBox) htmlBox.value = html;
        return html;
      }
      return htmlBox?.value || '';
    };

    const detectStructuredFromBody = () => {
      const rawHtml = getActiveBodyHtmlForSchema();
      const doc = new DOMParser().parseFromString(`<div>${rawHtml}</div>`, 'text/html');
      const root = doc.body.firstElementChild;
      const faqs = [];
      const steps = [];
      if (!root) return { faqs, steps };
      const seenQ = new Set();
      const addFaq = (q, a) => {
        const cq = String(q || '').replace(/^\d+[.)]\s*/, '').replace(/^Q:\s*/i, '').replace(/\s+/g, ' ').trim();
        const ca = String(a || '').replace(/^A:\s*/i, '').replace(/\s+/g, ' ').trim();
        if (cq.length < 6 || ca.length < 8 || faqs.length >= 25) return;
        const k = cq.toLowerCase();
        if (seenQ.has(k)) return;
        seenQ.add(k);
        faqs.push({ q: cq, a: ca });
      };

      // 1. Native <details><summary> blocks
      const detEls = Array.from(root.querySelectorAll('details'));
      const detPairs = [];
      for (const d of detEls) {
        const sum = d.querySelector('summary');
        if (!sum) continue;
        const q = (sum.textContent || '').trim();
        const clone = d.cloneNode(true);
        clone.querySelector('summary')?.remove();
        const a = (clone.textContent || '').trim();
        if (q.length >= 6 && a.length >= 8) detPairs.push({ q, a });
      }
      if (detPairs.length >= 2 || (detPairs.length === 1 && (FAQ_HEAD_RE.test(root.textContent || '') || /[?؟？]$/.test(detPairs[0].q)))) {
        detPairs.forEach((p) => addFaq(p.q, p.a));
      }

      // 2. Explicit FAQ heading section
      if (!faqs.length) {
        const kids = Array.from(root.children);
        let inFaq = false;
        let faqLvl = 2;
        const secEls = [];
        for (const el of kids) {
          const tag = el.tagName.toLowerCase();
          if (/^h[1-4]$/.test(tag)) {
            const lvl = Number(tag[1]);
            if (!inFaq && FAQ_HEAD_RE.test(el.textContent || '')) {
              inFaq = true;
              faqLvl = lvl;
              continue;
            }
            if (inFaq && lvl <= faqLvl) break;
          }
          if (inFaq) {
            if (el.classList?.contains('vyplo-recipe-card')) break;
            secEls.push(el);
          }
        }
        for (let i = 0; i < secEls.length; i++) {
          const el = secEls[i];
          const tag = el.tagName.toLowerCase();
          if (/^h[2-6]$/.test(tag)) {
            const ans = [];
            let j = i + 1;
            while (j < secEls.length && !/^h[2-6]$/.test(secEls[j].tagName.toLowerCase())) {
              const t = (secEls[j].textContent || '').trim();
              if (t) ans.push(t);
              j++;
            }
            if (ans.length) { addFaq(el.textContent, ans.join(' ')); i = j - 1; }
          } else if (tag === 'p') {
            const st = el.querySelector('strong, b');
            const fullTxt = (el.textContent || '').trim();
            if (st && fullTxt.startsWith((st.textContent || '').trim())) {
              const q = (st.textContent || '').trim();
              const rest = fullTxt.slice(q.length).trim();
              if (rest.length >= 8) {
                addFaq(q, rest);
              } else if (secEls[i + 1]?.tagName.toLowerCase() === 'p') {
                addFaq(q, secEls[i + 1].textContent);
                i++;
              }
            } else {
              const qm = fullTxt.search(/[?؟？](?:\s+|$)/);
              if (qm >= 6 && qm <= 280) {
                const q = fullTxt.slice(0, qm + 1).trim();
                const rest = fullTxt.slice(qm + 1).trim();
                if (rest.length >= 8) addFaq(q, rest);
                else if (secEls[i + 1]?.tagName.toLowerCase() === 'p') {
                  addFaq(q, secEls[i + 1].textContent);
                  i++;
                }
              }
            }
          } else if (tag === 'ol' || tag === 'ul') {
            for (const li of Array.from(el.querySelectorAll('li'))) {
              const txt = (li.textContent || '').trim();
              const qm = txt.search(/[?؟？](?:\s+|$)/);
              if (qm >= 6 && qm <= 280) addFaq(txt.slice(0, qm + 1), txt.slice(qm + 1));
            }
          }
        }
      }

      // 3. Numbered steps (<ol><li>) for HowTo fallback
      const olEls = Array.from(root.querySelectorAll('ol'));
      for (const ol of olEls) {
        if (ol.closest('.vyplo-recipe-card')) continue;
        const items = Array.from(ol.querySelectorAll(':scope > li')).map((li) => (li.textContent || '').replace(/\s+/g, ' ').trim()).filter((t) => t.length >= 6);
        if (items.length >= 2) {
          items.slice(0, 30).forEach((t) => steps.push(t));
          break;
        }
      }
      return { faqs, steps };
    };

    const buildSchemaPreviewObj = () => {
      const sel = editorForm.querySelector(`[name="schema_type_${activeLang}"]`);
      const type = sel?.value || 'Article';
      const title = (editorForm.querySelector(`[name="seo_title_${activeLang}"]`)?.value || editorForm.querySelector(`[name="title_${activeLang}"]`)?.value || 'Untitled').trim();
      const desc = (editorForm.querySelector(`[name="seo_description_${activeLang}"]`)?.value || editorForm.querySelector(`[name="summary_${activeLang}"]`)?.value || '').trim();
      const slug = (editorForm.querySelector(`[name="slug_${activeLang}"]`)?.value || '').trim();
      const url = resolveClientEntryUrl({ lang: activeLang, slug }).fullUrl;
      const postType = editorForm.getAttribute('data-post-type') || 'post';
      const disableAutoFaq = Boolean(editorForm.querySelector(`[name="schema_disable_auto_faq_${activeLang}"]`)?.checked);
      let extraNodes = [];
      try {
        const parsedEx = JSON.parse(editorForm.querySelector(`[name="schema_extra_json_${activeLang}"]`)?.value || '{}');
        if (Array.isArray(parsedEx?.extra_schemas)) extraNodes = parsedEx.extra_schemas;
      } catch {}

      let primaryNode = null;
      if (type === 'Custom') {
        const raw = (editorForm.querySelector(`[name="schema_custom_json_${activeLang}"]`)?.value || '').trim();
        if (!raw) return { '@context': 'https://schema.org', '@type': 'Thing', name: title, note: 'Enter Custom JSON-LD in the inspector textarea.' };
        try {
          primaryNode = JSON.parse(raw);
        } catch (err) {
          return { error: 'Invalid Custom JSON-LD syntax: ' + err.message };
        }
      } else if (type === 'FAQPage') {
        const faqRaw = (editorForm.querySelector(`[name="schema_faq_text_${activeLang}"]`)?.value || '').trim();
        const lines = faqRaw ? faqRaw.split(/\r?\n/).map((l) => l.split('|')).filter((p) => p.length >= 2) : [];
        primaryNode = {
          '@type': 'FAQPage',
          '@id': `${url}#faqpage`,
          mainEntity: lines.map(([q, a]) => ({
            '@type': 'Question',
            name: q.trim(),
            acceptedAnswer: { '@type': 'Answer', text: a.trim() },
          })),
        };
      } else if (type === 'Recipe') {
        const prep = (editorForm.querySelector(`[name="schema_prep_time_${activeLang}"]`)?.value || '').trim();
        const cook = (editorForm.querySelector(`[name="schema_cook_time_${activeLang}"]`)?.value || '').trim();
        const yld = (editorForm.querySelector(`[name="schema_recipe_yield_${activeLang}"]`)?.value || '').trim();
        const ings = (editorForm.querySelector(`[name="schema_ingredients_text_${activeLang}"]`)?.value || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const stps = (editorForm.querySelector(`[name="schema_recipe_steps_text_${activeLang}"]`)?.value || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        primaryNode = {
          '@type': 'Recipe',
          '@id': `${url}#recipe`,
          name: title,
          ...(desc ? { description: desc } : {}),
          ...(prep ? { prepTime: prep } : {}),
          ...(cook ? { cookTime: cook } : {}),
          ...(yld ? { recipeYield: yld } : {}),
          ...(ings.length ? { recipeIngredient: ings } : {}),
          ...(stps.length ? { recipeInstructions: stps.map((t, idx) => ({ '@type': 'HowToStep', position: idx + 1, text: t })) } : {}),
        };
      } else if (type === 'HowTo') {
        const tot = (editorForm.querySelector(`[name="schema_total_time_${activeLang}"]`)?.value || '').trim();
        const stps = (editorForm.querySelector(`[name="schema_howto_steps_text_${activeLang}"]`)?.value || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        primaryNode = {
          '@type': 'HowTo',
          '@id': `${url}#howto`,
          name: title,
          ...(desc ? { description: desc } : {}),
          ...(tot ? { totalTime: tot } : {}),
          ...(stps.length ? { step: stps.map((t, idx) => ({ '@type': 'HowToStep', position: idx + 1, text: t })) } : {}),
        };
      } else {
        primaryNode = {
          '@type': type,
          '@id': `${url}#${type.toLowerCase()}`,
          headline: title,
          ...(desc ? { description: desc } : {}),
          url,
          inLanguage: activeLang,
        };
      }

      const siteOrigin = getClientSiteOrigin();
      const graph = [
        { '@type': 'Organization', '@id': `${siteOrigin}/#organization`, url: `${siteOrigin}/` },
        { '@type': 'WebSite', '@id': `${siteOrigin}/#website`, url: `${siteOrigin}/`, inLanguage: activeLang },
        { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, inLanguage: activeLang },
        { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${siteOrigin}/` }, { '@type': 'ListItem', position: 2, name: title, item: url }] },
      ];
      if (postType === 'post' && type !== 'Article' && type !== 'BlogPosting') {
        graph.push({ '@type': 'Article', '@id': `${url}#article`, headline: title, ...(desc ? { description: desc } : {}), inLanguage: activeLang });
      }
      if (primaryNode && Array.isArray(primaryNode['@graph'])) {
        graph.push(...primaryNode['@graph']);
      } else if (primaryNode) {
        const cleanPrimary = { ...primaryNode };
        delete cleanPrimary['@context'];
        graph.push(cleanPrimary);
      }
      extraNodes.forEach((n) => graph.push(n));
      const hasFaqAlready = graph.some((n) => String(n?.['@type'] || '').toLowerCase() === 'faqpage');
      if (!disableAutoFaq && !hasFaqAlready) {
        const det = detectStructuredFromBody();
        if (det.faqs.length) {
          graph.push({
            '@type': 'FAQPage',
            '@id': `${url}#faq`,
            mainEntity: det.faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
          });
        }
      }
      return { '@context': 'https://schema.org', '@graph': graph };
    };

    const refreshSchemaPreview = () => {
      if (!schemaPreviewPre) return;
      schemaPreviewPre.textContent = JSON.stringify(buildSchemaPreviewObj(), null, 2);
    };

    const syncActiveSchemaTile = () => {
      const curType = editorForm.querySelector(`[name="schema_type_${activeLang}"]`)?.value || 'Article';
      schemaTiles.forEach((tile) => {
        tile.classList.toggle('active', tile.getAttribute('data-pick-schema') === curType);
      });
    };

    document.getElementById('ed-open-schema-modal')?.addEventListener('click', () => {
      syncActiveSchemaTile();
      if (schemaSearch) {
        schemaSearch.value = '';
        schemaTiles.forEach((t) => { t.style.display = 'flex'; });
      }
      if (schemaPreviewBox && schemaPreviewBox.style.display !== 'none') refreshSchemaPreview();
      schemaModal.classList.add('open');
      schemaSearch?.focus();
    });

    schemaSearch?.addEventListener('input', () => {
      const q = schemaSearch.value.trim().toLowerCase();
      schemaTiles.forEach((tile) => {
        const match = !q || tile.textContent.toLowerCase().includes(q) || (tile.getAttribute('data-pick-schema') || '').toLowerCase().includes(q);
        tile.style.display = match ? 'flex' : 'none';
      });
    });

    document.getElementById('ed-schema-preview-toggle')?.addEventListener('click', () => {
      if (!schemaPreviewBox) return;
      const willOpen = schemaPreviewBox.style.display === 'none';
      schemaPreviewBox.style.display = willOpen ? 'block' : 'none';
      if (willOpen) refreshSchemaPreview();
    });

    document.getElementById('ed-schema-detect-btn')?.addEventListener('click', () => {
      const { faqs, steps } = detectStructuredFromBody();
      const sel = editorForm.querySelector(`[name="schema_type_${activeLang}"]`);
      if (faqs.length) {
        const faqTa = editorForm.querySelector(`[name="schema_faq_text_${activeLang}"]`);
        if (faqTa) faqTa.value = faqs.map((f) => `${f.q} | ${f.a}`).join('\n');
        if (sel) {
          sel.value = 'FAQPage';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncActiveSchemaTile();
        if (schemaPreviewBox) schemaPreviewBox.style.display = 'block';
        refreshSchemaPreview();
        markEditorDirty();
        updateSeoAndStats();
        toast(`Detected ${faqs.length} FAQ item${faqs.length > 1 ? 's' : ''} from content ✓`);
        return;
      }
      if (steps.length) {
        const stepsTa = editorForm.querySelector(`[name="schema_howto_steps_text_${activeLang}"]`);
        if (stepsTa) stepsTa.value = steps.join('\n');
        if (sel) {
          sel.value = 'HowTo';
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncActiveSchemaTile();
        if (schemaPreviewBox) schemaPreviewBox.style.display = 'block';
        refreshSchemaPreview();
        markEditorDirty();
        updateSeoAndStats();
        toast(`Detected ${steps.length} HowTo steps from content ✓`);
        return;
      }
      toast('No FAQ section or numbered steps detected — insert a /faq block to add FAQ schema.');
    });

    schemaTiles.forEach((tile) => {
      tile.addEventListener('click', () => {
        const type = tile.getAttribute('data-pick-schema') || 'Article';
        const sel = editorForm.querySelector(`[name="schema_type_${activeLang}"]`);
        if (sel) {
          sel.value = type;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncActiveSchemaTile();
        refreshSchemaPreview();
        markEditorDirty();
        updateSeoAndStats();
        toast(`Schema type set to ${type} ✓`);
        if (type === 'Custom' || type === 'FAQPage' || type === 'Recipe' || type === 'HowTo') {
          schemaModal.classList.remove('open');
        }
      });
    });

    document.getElementById('ed-schema-close')?.addEventListener('click', () => schemaModal.classList.remove('open'));
    schemaModal.addEventListener('click', (e) => { if (e.target === schemaModal) schemaModal.classList.remove('open'); });

    // Live JSON syntax validation on Custom JSON-LD textareas
    editorForm.querySelectorAll('[name^="schema_custom_json_"]').forEach((ta) => {
      const mLang = String(ta.getAttribute('name') || '').replace(/^schema_custom_json_/, '');
      const errBox = editorForm.querySelector(`.vp-schema-err[data-schema-err="${CSS.escape(mLang)}"]`);
      const hint = document.createElement('div');
      hint.style.fontSize = '11.5px';
      hint.style.marginTop = '0.28rem';
      ta.insertAdjacentElement('afterend', hint);
      const validate = () => {
        const val = ta.value.trim();
        if (!val) {
          hint.textContent = '';
          if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }
          return;
        }
        try {
          const parsed = JSON.parse(val);
          if (!parsed || typeof parsed !== 'object') throw new Error('Must be a JSON object');
          hint.style.color = 'var(--vp-ok)';
          hint.textContent = `Valid JSON-LD ✓ (${parsed['@type'] || 'Object'})`;
          if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }
        } catch (err) {
          hint.style.color = 'var(--vp-danger)';
          hint.textContent = `${L('ed_schema_invalid_json', 'Invalid JSON')}: ${err.message}`;
        }
      };
      ta.addEventListener('input', validate);
      validate();
    });
  }

  document.querySelectorAll('[data-lang-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeLang = btn.getAttribute('data-lang-tab');
      activeBlockEl = null;
      document.getElementById('g-block-toolbar')?.classList.remove('open');
      document.getElementById('g-slash-menu')?.classList.remove('open');
      document.querySelectorAll('[data-lang-tab]').forEach((b) => b.classList.remove('btn-primary'));
      btn.classList.add('btn-primary');
      document.querySelectorAll('[data-lang-panel]').forEach((p) => {
        p.style.display = p.getAttribute('data-lang-panel') === activeLang ? 'block' : 'none';
      });
      document.querySelectorAll('[data-insp-lang]').forEach((el) => {
        el.style.display = el.getAttribute('data-insp-lang') === activeLang ? 'block' : 'none';
      });
      // Sync Visual/HTML/Preview mode toggle button to the newly active language's visible pane
      const curHtml = document.querySelector(`[data-html="${activeLang}"]`);
      const curPrev = document.querySelector(`[data-preview="${activeLang}"]`);
      const curMode = curHtml && curHtml.style.display !== 'none'
        ? 'html'
        : (curPrev && curPrev.style.display !== 'none' ? 'preview' : 'visual');
      document.querySelectorAll('.ed-mode-btn').forEach((mb) => {
        mb.classList.toggle('btn-primary', mb.getAttribute('data-mode') === curMode);
      });
      updateSeoAndStats();
      refreshOutline();
      reloadSplitLivePreview();
      const revPanel = document.querySelector('[data-insp-panel="revisions"]');
      if (revPanel && revPanel.style.display !== 'none') loadRevisionsPanel();
      const apiPanel = document.querySelector('[data-insp-panel="api"]');
      if (apiPanel && apiPanel.style.display !== 'none') loadApiInspectorPanel();
    });
  });

  // Left Drawers (+ Blocks Inserter & Document List View — mutually exclusive)
  const inserterEl = document.getElementById('g-inserter');
  const outlineDrawerEl = document.getElementById('g-outline-drawer');
  document.getElementById('g-toggle-inserter')?.addEventListener('click', () => {
    const next = !inserterEl?.classList.contains('open');
    inserterEl?.classList.toggle('open', next);
    if (next) outlineDrawerEl?.classList.remove('open');
  });
  document.getElementById('g-toggle-outline')?.addEventListener('click', () => {
    const next = !outlineDrawerEl?.classList.contains('open');
    outlineDrawerEl?.classList.toggle('open', next);
    if (next) {
      inserterEl?.classList.remove('open');
      refreshOutline();
    }
  });
  document.getElementById('g-outline-close')?.addEventListener('click', () => {
    outlineDrawerEl?.classList.remove('open');
  });
  document.getElementById('g-toggle-inspector')?.addEventListener('click', () => {
    document.getElementById('g-inspector')?.classList.toggle('hidden');
  });

  // Responsive Canvas Viewport Switcher (Desktop / Tablet / Mobile) & Distraction-Free Fullscreen
  const canvasEl = document.getElementById('g-canvas');
  document.querySelectorAll('[data-viewport]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const vp = btn.getAttribute('data-viewport');
      document.querySelectorAll('[data-viewport]').forEach((b) => b.classList.toggle('active', b === btn));
      if (!canvasEl) return;
      canvasEl.classList.remove('vp-vp-tablet', 'vp-vp-mobile');
      if (vp === 'tablet') canvasEl.classList.add('vp-vp-tablet');
      else if (vp === 'mobile') canvasEl.classList.add('vp-vp-mobile');
    });
  });

  const fullscreenBtn = document.getElementById('g-toggle-fullscreen');
  fullscreenBtn?.addEventListener('click', () => {
    const shell = document.getElementById('g-editor-shell');
    if (!shell) return;
    const isFs = shell.classList.toggle('vp-fullscreen');
    fullscreenBtn.title = isFs ? L('exit_fullscreen', 'Exit Fullscreen') : L('fullscreen', 'Fullscreen');
  });

  // Inserter Tabs (Blocks / Patterns / Media) & Live Block Search
  let inserterMediaLoaded = false;
  async function loadInserterQuickMedia() {
    const grid = document.getElementById('g-inserter-media-grid');
    if (!grid) return;
    grid.textContent = L('loading', 'Loading...');
    try {
      const res = await fetch('/api/admin/media/list?type=image&limit=24');
      const json = await res.json();
      const items = Array.isArray(json.items) ? json.items : [];
      grid.textContent = '';
      if (!items.length) {
        grid.textContent = L('no_media', 'No media uploaded yet.');
        return;
      }
      items.forEach((m) => {
        const img = document.createElement('img');
        img.src = '/media/' + encodeMediaPath(m.storage_key || '');
        img.alt = String(m.alt_text || m.file_name || '');
        img.title = String(m.file_name || '');
        img.addEventListener('click', () => {
          insertHtmlAtCursor(buildMediaInsertHtml(m, 'none'));
        });
        grid.appendChild(img);
      });
      inserterMediaLoaded = true;
    } catch {
      grid.textContent = '—';
    }
  }

  let inserterSectionsLoaded = false;
  async function loadInserterReusableSections() {
    const listEl = document.getElementById('g-inserter-sections-list');
    if (!listEl) return;
    listEl.textContent = L('loading', 'Loading...');
    try {
      const res = await fetch('/api/admin/sections/list');
      const json = await res.json();
      const items = Array.isArray(json.items) ? json.items : [];
      listEl.textContent = '';
      if (!items.length) {
        listEl.textContent = '—';
        return;
      }
      items.forEach((sec) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'g-pattern-card';
        const strong = document.createElement('strong');
        strong.textContent = String(sec.name || sec.slug || 'Section');
        const desc = document.createElement('span');
        desc.textContent = String(sec.description || ('/' + (sec.slug || '')));
        btn.appendChild(strong);
        btn.appendChild(desc);
        btn.addEventListener('click', () => {
          if (sec.body_html) insertHtmlAtCursor(sec.body_html + '<p></p>');
        });
        listEl.appendChild(btn);
      });
      inserterSectionsLoaded = true;
    } catch {
      listEl.textContent = '—';
    }
  }

  document.querySelectorAll('[data-inserter-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-inserter-tab');
      document.querySelectorAll('[data-inserter-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('[data-inserter-panel]').forEach((p) => {
        p.style.display = p.getAttribute('data-inserter-panel') === tab ? 'block' : 'none';
      });
      if (tab === 'media' && !inserterMediaLoaded) loadInserterQuickMedia();
      if (tab === 'patterns' && !inserterSectionsLoaded) loadInserterReusableSections();
    });
  });

  document.getElementById('g-block-search')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll('#g-inserter .g-block-btn').forEach((b) => {
      b.style.display = !q || b.textContent.toLowerCase().includes(q) ? 'flex' : 'none';
    });
    document.querySelectorAll('#g-inserter .g-pattern-card').forEach((c) => {
      c.style.display = !q || c.textContent.toLowerCase().includes(q) ? 'block' : 'none';
    });
  });

  document.querySelectorAll('[data-insp-tab]').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      e.preventDefault();
      const target = tab.getAttribute('data-insp-tab');
      document.querySelectorAll('[data-insp-tab]').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('[data-insp-panel]').forEach((p) => {
        p.style.display = p.getAttribute('data-insp-panel') === target ? 'block' : 'none';
      });
      if (target === 'revisions') loadRevisionsPanel();
      if (target === 'api') loadApiInspectorPanel();
    });
  });

  document.getElementById('insp-cat-filter')?.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    document.querySelectorAll('#insp-cat-list label').forEach((lbl) => {
      lbl.style.display = lbl.textContent.toLowerCase().includes(q) ? 'block' : 'none';
    });
  });

  if (editorForm) {
    // Prevent accidental form submission when pressing Enter in auxiliary inputs (link popover, block search, filters, slug, etc.)
    editorForm.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const t = e.target;
      if (!t || t.tagName !== 'INPUT') return;
      const type = String(t.type || 'text').toLowerCase();
      if (type === 'submit' || type === 'button') return;
      e.preventDefault();
      if (t.id === 'g-link-url') {
        document.getElementById('g-link-apply')?.click();
      }
    });
    editorForm.addEventListener('input', (e) => {
      if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-html')) {
        const l = e.target.getAttribute('data-html');
        const vis = document.querySelector(`[data-visual="${l}"]`);
        if (vis) vis.innerHTML = sanitizeEditorHtmlClient(e.target.value);
      }
      markEditorDirty();
      updateSeoAndStats();
      refreshOutline();
    });
    editorForm.addEventListener('change', (e) => {
      if (e.target && e.target.id !== 'ai-assist-select') markEditorDirty();
      updateSeoAndStats();
    });
    updateSeoAndStats();
  }

  // Auto-grow Gutenberg Title Textareas (never truncates long titles horizontally)
  function autoGrowTitleAreas() {
    document.querySelectorAll('.vp-ed-title-input').forEach((ta) => {
      ta.style.height = 'auto';
      ta.style.height = Math.max(46, ta.scrollHeight) + 'px';
    });
  }
  document.querySelectorAll('.vp-ed-title-input').forEach((ta) => {
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = Math.max(46, ta.scrollHeight) + 'px';
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        getActiveVisual()?.focus();
      }
    });
  });
  autoGrowTitleAreas();

  // Helper: ensure active visual surface has focus & restore saved text selection
  function restoreSelectionInSurface() {
    const surf = getActiveVisual();
    if (!surf) return null;
    surf.focus();
    const sel = window.getSelection();
    if (!sel) return surf;
    if (savedRange && surf.contains(savedRange.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRange);
    }
    return surf;
  }

  function wrapSelectionInElement(tagName, { className = '', styleProp = '', styleVal = '' } = {}) {
    const surf = restoreSelectionInSurface();
    if (!surf) return false;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!surf.contains(range.commonAncestorContainer)) return false;
    const text = range.toString();
    if (!text) {
      toast('Select some text first to apply this style.');
      return false;
    }
    const wrapper = document.createElement(tagName);
    if (className) wrapper.className = className;
    if (styleProp && styleVal) wrapper.style[styleProp] = styleVal;
    const frag = range.extractContents();
    wrapper.appendChild(frag);
    range.insertNode(wrapper);
    const newRange = document.createRange();
    newRange.selectNodeContents(wrapper);
    sel.removeAllRanges();
    sel.addRange(newRange);
    savedRange = newRange.cloneRange();
    const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
    if (htmlBox) htmlBox.value = surf.innerHTML;
    markEditorDirty();
    updateSeoAndStats();
    refreshOutline();
    return true;
  }

  const FONT_CLASS_MAP = {
    'Georgia, serif': 'vp-font-serif',
    'system-ui, sans-serif': 'vp-font-sans',
    "'Noto Naskh Arabic', serif": 'vp-font-arabic',
    monospace: 'vp-font-mono',
  };
  const SIZE_CLASS_MAP = {
    '2': 'vp-size-sm',
    '3': '',
    '4': 'vp-size-md',
    '5': 'vp-size-lg',
    '6': 'vp-size-xl',
  };

  // Formatting & Block Insertions (prevent focus theft on mousedown!)
  document.querySelectorAll('[data-cmd]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-cmd');
      const surf = restoreSelectionInSurface();
      if (!surf) return;
      if (cmd === 'justifyLeft' || cmd === 'justifyCenter' || cmd === 'justifyRight') {
        const sel = window.getSelection();
        const blk = getTopLevelBlock(sel?.anchorNode || activeBlockEl, surf);
        if (blk) {
          blk.classList.remove('vp-align-left', 'vp-align-center', 'vp-align-right');
          blk.classList.add(cmd === 'justifyCenter' ? 'vp-align-center' : cmd === 'justifyRight' ? 'vp-align-right' : 'vp-align-left');
        } else {
          document.execCommand(cmd, false, null);
        }
      } else if (cmd === 'blockquote') {
        const sel = window.getSelection();
        const anchorEl = sel?.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel?.anchorNode;
        const existingBq = anchorEl?.closest?.('blockquote');
        if (existingBq && surf.contains(existingBq)) {
          const p = document.createElement('p');
          while (existingBq.firstChild) p.appendChild(existingBq.firstChild);
          existingBq.replaceWith(p);
        } else {
          document.execCommand('formatBlock', false, '<blockquote>');
        }
      } else {
        document.execCommand(cmd, false, btn.getAttribute('data-val') || null);
      }
      const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
      if (htmlBox) htmlBox.value = surf.innerHTML;
      markEditorDirty();
      updateSeoAndStats();
      refreshOutline();
    });
  });

  document.querySelectorAll('[data-cmd-select]').forEach((sel) => {
    sel.addEventListener('mousedown', () => {
      const s = window.getSelection();
      const surf = getActiveVisual();
      if (s && s.rangeCount > 0 && surf && surf.contains(s.getRangeAt(0).commonAncestorContainer)) {
        savedRange = s.getRangeAt(0).cloneRange();
      }
    });
    sel.addEventListener('change', () => {
      const val = sel.value;
      if (!val) return;
      const cmd = sel.getAttribute('data-cmd-select');
      if (cmd === 'formatBlock') {
        const surf = restoreSelectionInSurface();
        if (surf) {
          document.execCommand('formatBlock', false, `<${val}>`);
          const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
          if (htmlBox) htmlBox.value = surf.innerHTML;
          markEditorDirty();
          updateSeoAndStats();
          refreshOutline();
        }
      } else if (cmd === 'fontName') {
        const cls = FONT_CLASS_MAP[val];
        if (cls) wrapSelectionInElement('span', { className: cls });
        sel.value = '';
      } else if (cmd === 'fontSize') {
        const cls = SIZE_CLASS_MAP[val];
        if (cls) wrapSelectionInElement('span', { className: cls });
        else {
          const surf = restoreSelectionInSurface();
          if (surf) document.execCommand('removeFormat', false, null);
        }
        sel.value = '';
      }
    });
  });

  document.querySelectorAll('[data-cmd-color]').forEach((inp) => {
    inp.addEventListener('mousedown', () => {
      const s = window.getSelection();
      const surf = getActiveVisual();
      if (s && s.rangeCount > 0 && surf && surf.contains(s.getRangeAt(0).commonAncestorContainer)) {
        savedRange = s.getRangeAt(0).cloneRange();
      }
    });
    inp.addEventListener('change', () => {
      const hex = String(inp.value || '').trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
      const cmd = inp.getAttribute('data-cmd-color');
      if (cmd === 'foreColor') {
        wrapSelectionInElement('span', { styleProp: 'color', styleVal: hex });
      } else if (cmd === 'hiliteColor') {
        wrapSelectionInElement('mark', { styleProp: 'backgroundColor', styleVal: hex });
      }
    });
  });

  document.querySelectorAll('[data-wrap-code]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      restoreSelectionInSurface();
      const sel = window.getSelection()?.toString() || 'code';
      insertHtmlAtCursor(`<code>${escHtml(sel)}</code>`);
    });
  });

  // Floating Text Selection Bubble Menu (#g-bubble-menu)
  const bubbleMenuEl = document.getElementById('g-bubble-menu');
  if (bubbleMenuEl) {
    const hideBubbleMenu = () => bubbleMenuEl.classList.remove('open');
    const positionBubbleMenu = () => {
      const surf = getActiveVisual();
      const sel = window.getSelection();
      if (!surf || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
        hideBubbleMenu();
        return;
      }
      const txt = String(sel.toString() || '').trim();
      if (!txt) {
        hideBubbleMenu();
        return;
      }
      const range = sel.getRangeAt(0);
      if (!surf.contains(range.commonAncestorContainer)) {
        hideBubbleMenu();
        return;
      }
      savedRange = range.cloneRange();
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        hideBubbleMenu();
        return;
      }
      bubbleMenuEl.classList.add('open');
      const bw = bubbleMenuEl.offsetWidth || 280;
      const bh = bubbleMenuEl.offsetHeight || 38;
      let left = rect.left + rect.width / 2 - bw / 2;
      left = Math.max(8, Math.min(window.innerWidth - bw - 8, left));
      let top = rect.top - bh - 10;
      if (top < 54) top = rect.bottom + 10;
      bubbleMenuEl.style.left = Math.round(left) + 'px';
      bubbleMenuEl.style.top = Math.round(top) + 'px';
    };

    bubbleMenuEl.querySelectorAll('[data-bubble-block]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        const tag = btn.getAttribute('data-bubble-block');
        const surf = restoreSelectionInSurface();
        if (!surf || !tag) return;
        if (tag === 'blockquote') {
          const sel = window.getSelection();
          const anchorEl = sel?.anchorNode?.nodeType === 3 ? sel.anchorNode.parentElement : sel?.anchorNode;
          const existingBq = anchorEl?.closest?.('blockquote');
          if (existingBq && surf.contains(existingBq)) {
            const p = document.createElement('p');
            while (existingBq.firstChild) p.appendChild(existingBq.firstChild);
            existingBq.replaceWith(p);
          } else {
            document.execCommand('formatBlock', false, '<blockquote>');
          }
        } else {
          document.execCommand('formatBlock', false, `<${tag}>`);
        }
        const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
        if (htmlBox) htmlBox.value = surf.innerHTML;
        markEditorDirty();
        updateSeoAndStats();
        refreshOutline();
        setTimeout(positionBubbleMenu, 20);
      });
    });

    document.addEventListener('selectionchange', () => {
      if (document.activeElement?.classList?.contains('g-surface')) {
        positionBubbleMenu();
      }
    });
    document.querySelectorAll('.g-surface').forEach((s) => {
      s.addEventListener('mouseup', () => setTimeout(positionBubbleMenu, 10));
      s.addEventListener('keyup', () => setTimeout(positionBubbleMenu, 10));
    });
    document.getElementById('g-canvas')?.addEventListener('scroll', hideBubbleMenu, { passive: true });
    document.addEventListener('mousedown', (e) => {
      if (!e.target?.closest?.('#g-bubble-menu') && !e.target?.closest?.('.g-surface')) {
        hideBubbleMenu();
      }
    });
  }

  // Inline Link Popover (#g-link-popover — replaces window.prompt)
  const linkPopover = document.getElementById('g-link-popover');
  const linkUrlIn = document.getElementById('g-link-url');
  const linkBlankChk = document.getElementById('g-link-blank');
  let activeLinkAnchor = null;

  function openLinkPopover() {
    if (!linkPopover || !linkUrlIn) return;
    const surf = getActiveVisual();
    const s = window.getSelection();
    if (s && s.rangeCount > 0 && surf && surf.contains(s.getRangeAt(0).commonAncestorContainer)) {
      savedRange = s.getRangeAt(0).cloneRange();
      const node = s.anchorNode?.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode;
      activeLinkAnchor = node?.closest?.('a') || null;
    } else {
      activeLinkAnchor = null;
    }
    linkUrlIn.value = activeLinkAnchor ? activeLinkAnchor.getAttribute('href') || '' : 'https://';
    if (linkBlankChk) linkBlankChk.checked = activeLinkAnchor ? activeLinkAnchor.getAttribute('target') === '_blank' : false;
    linkPopover.classList.add('open');
    linkUrlIn.focus();
    linkUrlIn.select();
  }
  window.__vpOpenLinkPopover = openLinkPopover;

  document.querySelectorAll('[data-insert-link]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', openLinkPopover);
  });

  document.getElementById('g-link-close')?.addEventListener('click', () => {
    linkPopover?.classList.remove('open');
  });

  document.getElementById('g-link-unlink')?.addEventListener('click', () => {
    const surf = restoreSelectionInSurface();
    if (activeLinkAnchor && surf?.contains(activeLinkAnchor)) {
      const parent = activeLinkAnchor.parentNode;
      while (activeLinkAnchor.firstChild) parent.insertBefore(activeLinkAnchor.firstChild, activeLinkAnchor);
      parent.removeChild(activeLinkAnchor);
      activeLinkAnchor = null;
    } else if (surf) {
      document.execCommand('unlink', false, null);
    }
    const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
    if (htmlBox && surf) htmlBox.value = surf.innerHTML;
    linkPopover?.classList.remove('open');
    markEditorDirty();
    updateSeoAndStats();
  });

  document.getElementById('g-link-apply')?.addEventListener('click', () => {
    const rawUrl = (linkUrlIn?.value || '').trim();
    const isSafeRel = rawUrl.startsWith('/') && !rawUrl.startsWith('//') && !rawUrl.startsWith('/\\');
    const isSafeHash = /^#[A-Za-z0-9_.:-]+$/.test(rawUrl);
    const isSafeContact = /^(?:mailto:[^\s@/?#]+@[^\s@/?#]+(?:\?[^\s]*)?|tel:[+\d()\s.-]{3,32})$/i.test(rawUrl);
    const isSafe = isSafeRel || isSafeHash || isSafeContact || Boolean(parseClientSafeHttpUrl(rawUrl));
    if (!rawUrl || !isSafe) {
      toast('Enter a valid https:// URL, /relative-path, #anchor, mailto:, or tel:');
      return;
    }
    const surf = restoreSelectionInSurface();
    if (!surf) return;
    if (activeLinkAnchor && surf.contains(activeLinkAnchor)) {
      activeLinkAnchor.setAttribute('href', rawUrl);
      if (linkBlankChk?.checked) {
        activeLinkAnchor.setAttribute('target', '_blank');
        activeLinkAnchor.setAttribute('rel', 'noopener noreferrer');
      } else {
        activeLinkAnchor.removeAttribute('target');
        activeLinkAnchor.removeAttribute('rel');
      }
    } else {
      const sel = window.getSelection();
      const hasRange = Boolean(sel && sel.rangeCount > 0 && !sel.isCollapsed && surf.contains(sel.getRangeAt(0).commonAncestorContainer));
      if (hasRange) {
        const range = sel.getRangeAt(0);
        const a = document.createElement('a');
        a.setAttribute('href', rawUrl);
        if (linkBlankChk?.checked) {
          a.setAttribute('target', '_blank');
          a.setAttribute('rel', 'noopener noreferrer');
        }
        try {
          const frag = range.extractContents();
          a.appendChild(frag);
          range.insertNode(a);
          const nr = document.createRange();
          nr.selectNodeContents(a);
          sel.removeAllRanges();
          sel.addRange(nr);
          savedRange = nr.cloneRange();
        } catch {
          const targetAttr = linkBlankChk?.checked ? ' target="_blank" rel="noopener noreferrer"' : '';
          insertHtmlAtCursor(`<a href="${escHtml(rawUrl)}"${targetAttr}>${escHtml(sel?.toString() || rawUrl)}</a>`);
        }
      } else {
        const targetAttr = linkBlankChk?.checked ? ' target="_blank" rel="noopener noreferrer"' : '';
        insertHtmlAtCursor(`<a href="${escHtml(rawUrl)}"${targetAttr}>${escHtml(rawUrl)}</a>`);
      }
    }
    const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
    if (htmlBox) htmlBox.value = surf.innerHTML;
    linkPopover?.classList.remove('open');
    markEditorDirty();
    updateSeoAndStats();
  });

  // Inline Image Resize / Align / Crop Toolbar inside Gutenberg Surface
  function serializeSurfaceHtml(surf) {
    if (!surf) return '';
    const clone = surf.cloneNode(true);
    clone.querySelectorAll('.vp-img-selected').forEach((el) => el.classList.remove('vp-img-selected'));
    return clone.innerHTML;
  }

  const imgToolbar = document.getElementById('g-img-toolbar');
  let selectedCanvasImg = null;
  function clearSelectedCanvasImg() {
    if (selectedCanvasImg) selectedCanvasImg.classList.remove('vp-img-selected');
    selectedCanvasImg = null;
    imgToolbar?.classList.remove('open');
  }
  document.querySelectorAll('.g-surface').forEach((surf) => {
    surf.addEventListener('click', (e) => {
      const img = e.target?.tagName === 'IMG' ? e.target : null;
      if (img && surf.contains(img)) {
        if (selectedCanvasImg && selectedCanvasImg !== img) selectedCanvasImg.classList.remove('vp-img-selected');
        selectedCanvasImg = img;
        img.classList.add('vp-img-selected');
        imgToolbar?.classList.add('open');
      } else if (!e.target?.closest?.('#g-img-toolbar')) {
        clearSelectedCanvasImg();
      }
    });
  });
  imgToolbar?.querySelectorAll('[data-img-size]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (!selectedCanvasImg) return;
      selectedCanvasImg.classList.remove('vp-img-sm', 'vp-img-md', 'vp-img-full');
      const sz = btn.getAttribute('data-img-size');
      selectedCanvasImg.classList.add(sz === 'sm' ? 'vp-img-sm' : sz === 'md' ? 'vp-img-md' : 'vp-img-full');
      const surf = getActiveVisual();
      const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
      if (htmlBox && surf) htmlBox.value = serializeSurfaceHtml(surf);
      markEditorDirty();
    });
  });
  imgToolbar?.querySelectorAll('[data-img-align]').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (!selectedCanvasImg) return;
      const host = selectedCanvasImg.closest('figure') || selectedCanvasImg.parentElement;
      if (host) {
        host.classList.remove('vp-align-left', 'vp-align-center', 'vp-align-right');
        const al = btn.getAttribute('data-img-align');
        host.classList.add(al === 'center' ? 'vp-align-center' : al === 'right' ? 'vp-align-right' : 'vp-align-left');
      }
      const surf = getActiveVisual();
      const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
      if (htmlBox && surf) htmlBox.value = serializeSurfaceHtml(surf);
      markEditorDirty();
    });
  });
  document.getElementById('g-img-remove-btn')?.addEventListener('click', () => {
    if (!selectedCanvasImg) return;
    const host = selectedCanvasImg.closest('figure') || selectedCanvasImg;
    host.remove();
    clearSelectedCanvasImg();
    const surf = getActiveVisual();
    const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
    if (htmlBox && surf) htmlBox.value = serializeSurfaceHtml(surf);
    markEditorDirty();
    updateSeoAndStats();
    refreshOutline();
  });
  document.getElementById('g-img-crop-btn')?.addEventListener('click', async () => {
    if (!selectedCanvasImg) return;
    const src = selectedCanvasImg.getAttribute('src') || '';
    const m = src.match(/^\/media\/([^?#]+)/);
    if (!m) {
      toast('Only images hosted in Vyplo Media Library can be cropped.');
      return;
    }
    const key = decodeURIComponent(m[1]);
    try {
      const res = await fetch('/api/admin/media/list?type=image&limit=100');
      const json = await res.json();
      const found = (json.items || []).find((it) => it.storage_key === key);
      if (!found) {
        toast('Could not locate this image in Media Library.');
        return;
      }
      if (typeof window.__vpOpenImageEditor === 'function') {
        window.__vpOpenImageEditor(found, (editedItem) => {
          if (selectedCanvasImg && editedItem?.storage_key) {
            selectedCanvasImg.src = '/media/' + encodeMediaPath(editedItem.storage_key) + '?v=' + Date.now();
            const surf = getActiveVisual();
            const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
            if (htmlBox && surf) htmlBox.value = serializeSurfaceHtml(surf);
            markEditorDirty();
          }
        });
      }
    } catch {
      toast('Unable to open image editor.');
    }
  });

  const BLOCK_SNIPPETS = {
    p: '<p>New paragraph...</p>',
    h2: '<h2>Section Heading</h2><p></p>',
    h3: '<h3>Subsection Heading</h3><p></p>',
    ul: '<ul><li>First item</li><li>Second item</li></ul><p></p>',
    ol: '<ol><li>First step</li><li>Second step</li></ol><p></p>',
    quote: '<blockquote>Key quote or highlight...</blockquote><p></p>',
    code: '<pre><code>// Code snippet</code></pre><p></p>',
    table: '<table><thead><tr><th>Column 1</th><th>Column 2</th></tr></thead><tbody><tr><td>Data 1</td><td>Data 2</td></tr></tbody></table><p></p>',
    details: '<details><summary>Expandable note (click to toggle)</summary><p>Detailed explanation...</p></details><p></p>',
    callout: '<div class="vp-callout"><strong>Note:</strong> Important callout or reference...</div><p></p>',
    gallery: '<div class="vp-gallery"><figure><figcaption>Image 1</figcaption></figure><figure><figcaption>Image 2</figcaption></figure></div><p></p>',
    cover: '<div class="vp-cover"><h2>Cover Banner Headline</h2><p>Supporting subtitle or announcement text.</p></div><p></p>',
    media_text: '<div class="vp-media-text"><div><p><em>Insert image here using Add Media</em></p></div><div><h3>Media &amp; Text Title</h3><p>Describe your feature or story alongside your visual.</p></div></div><p></p>',
    cols2: '<div class="vp-cols-2"><div><h3>Column 1</h3><p>Write column 1 content...</p></div><div><h3>Column 2</h3><p>Write column 2 content...</p></div></div><p></p>',
    cols3: '<div class="vp-cols-3"><div><h4>Column 1</h4><p>Item one...</p></div><div><h4>Column 2</h4><p>Item two...</p></div><div><h4>Column 3</h4><p>Item three...</p></div></div><p></p>',
    button: '<p><a class="vp-btn" href="https://example.com" target="_blank" rel="noopener noreferrer">Call to Action</a></p><p></p>',
    spacer: '<div class="vp-spacer"></div><p></p>',
    hr: '<hr><p></p>',
  };

  const PATTERN_SNIPPETS = {
    hero: '<div class="vp-cover"><h2>Build Faster at the Edge</h2><p>Introduce your core value proposition in two concise sentences.</p><p><a class="vp-btn" href="https://example.com" target="_blank" rel="noopener noreferrer">Get Started</a></p></div><p></p>',
    features2: '<div class="vp-cols-2"><div class="vp-callout"><h3>Zero Dependencies</h3><p>Pure ES Modules running natively on Cloudflare Workers and Node.js.</p></div><div class="vp-callout"><h3>AI-Native Ready</h3><p>Built-in MCP server, Headless API v1, and multilingual workflows.</p></div></div><p></p>',
    cta_box: '<div class="vp-callout"><h3>Ready to launch?</h3><p>Start publishing multilingual content in minutes.</p><p><a class="vp-btn" href="https://example.com" target="_blank" rel="noopener noreferrer">Try It Free</a></p></div><p></p>',
    faq: '<h2>Frequently Asked Questions</h2><details><summary>How does installation work?</summary><p>Run a single command to deploy on Node.js or Cloudflare Workers.</p></details><details><summary>Can I manage multiple languages?</summary><p>Yes, full multilingual editing and SEO are built in.</p></details><details><summary>Is there an API?</summary><p>Yes, REST API v1, OpenAPI 3.1, embed.js, and MCP are included.</p></details><p></p>',
    comparison: '<table><thead><tr><th>Feature</th><th>Standard</th><th>Pro</th></tr></thead><tbody><tr><td>Edge Speed</td><td>Sub-50ms</td><td>Global Edge</td></tr><tr><td>Zero Dependencies</td><td>Yes</td><td>Yes</td></tr><tr><td>MCP &amp; REST API</td><td>Included</td><td>Included</td></tr></tbody></table><p></p>',
    media_split: '<div class="vp-media-text"><div class="vp-cover"><p><strong>Visual Placeholder</strong><br>Click Add Media to insert an image</p></div><div><h2>Highlight Key Story</h2><p>Pair rich editorial copy with a crisp visual showcase for higher engagement.</p><p><a class="vp-btn" href="https://example.com" target="_blank" rel="noopener noreferrer">Learn More</a></p></div></div><p></p>',
  };

  // Cursor Preservation & Safe HTML Insertion
  let savedRange = null;
  function getActiveVisual() {
    return document.querySelector(`[data-visual="${activeLang}"]`);
  }
  function getTopLevelBlock(node, surf) {
    if (!node || !surf) return null;
    let cur = node.nodeType === 3 ? node.parentElement : node;
    while (cur && cur.parentElement && cur.parentElement !== surf) {
      cur = cur.parentElement;
    }
    return cur && cur.parentElement === surf ? cur : null;
  }

  const blockToolbarEl = document.getElementById('g-block-toolbar');
  const btTagEl = document.getElementById('g-bt-tag');

  const formatBlockSel = document.querySelector('[data-cmd-select="formatBlock"]');
  function setActiveBlock(el) {
    activeBlockEl = el || null;
    if (formatBlockSel) {
      const tag = activeBlockEl ? String(activeBlockEl.tagName || '').toLowerCase() : 'p';
      const valid = Array.from(formatBlockSel.options).some((o) => o.value.toLowerCase() === tag);
      formatBlockSel.value = valid ? tag : 'p';
    }
    if (!blockToolbarEl) return;
    if (!activeBlockEl) {
      blockToolbarEl.classList.remove('open');
      return;
    }
    blockToolbarEl.classList.add('open');
    if (btTagEl) btTagEl.textContent = activeBlockEl.tagName || 'BLOCK';
  }

  function syncActiveVisualToHtml() {
    const surf = getActiveVisual();
    const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
    if (surf && htmlBox) htmlBox.value = surf.innerHTML;
  }

  function mutateBlock(blockEl, act) {
    const surf = getActiveVisual();
    if (!surf || !blockEl || blockEl.parentElement !== surf) return;
    if (act === 'up' && blockEl.previousElementSibling) {
      surf.insertBefore(blockEl, blockEl.previousElementSibling);
    } else if (act === 'down' && blockEl.nextElementSibling) {
      surf.insertBefore(blockEl.nextElementSibling, blockEl);
    } else if (act === 'align-left' || act === 'align-center' || act === 'align-right') {
      blockEl.classList.remove('vp-align-left', 'vp-align-center', 'vp-align-right');
      blockEl.classList.add('vp-' + act);
    } else if (act === 'dup') {
      const clone = blockEl.cloneNode(true);
      blockEl.insertAdjacentElement('afterend', clone);
      setActiveBlock(clone);
    } else if (act === 'del') {
      const nextFocus = blockEl.nextElementSibling || blockEl.previousElementSibling;
      blockEl.remove();
      if (!surf.children.length) {
        const p = document.createElement('p');
        surf.appendChild(p);
        setActiveBlock(p);
      } else {
        setActiveBlock(nextFocus);
      }
    }
    syncActiveVisualToHtml();
    markEditorDirty();
    updateSeoAndStats();
    refreshOutline();
  }

  blockToolbarEl?.querySelectorAll('[data-bt-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (activeBlockEl) mutateBlock(activeBlockEl, btn.getAttribute('data-bt-act'));
    });
  });

  refreshOutline = function () {
    const listEl = document.getElementById('g-outline-list');
    const surf = getActiveVisual();
    if (!listEl || !surf) return;
    const blocks = Array.from(surf.children);
    listEl.textContent = '';
    if (!blocks.length) {
      listEl.textContent = L('no_blocks_outline', 'No blocks yet.');
      return;
    }
    blocks.forEach((blk) => {
      const row = document.createElement('div');
      row.className = 'g-outline-item' + (blk === activeBlockEl ? ' active' : '');
      const tag = document.createElement('span');
      tag.className = 'g-outline-tag';
      tag.textContent = blk.tagName || 'BLK';
      const label = document.createElement('span');
      label.className = 'g-outline-label';
      const txt = (blk.innerText || blk.textContent || '').trim().replace(/\s+/g, ' ');
      label.textContent = txt ? txt.slice(0, 42) : `<${(blk.tagName || 'block').toLowerCase()}>`;
      const acts = document.createElement('span');
      acts.className = 'g-outline-acts';

      const mkBtn = (sym, title, act) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = sym;
        b.title = title;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          mutateBlock(blk, act);
        });
        return b;
      };
      acts.appendChild(mkBtn('↑', L('move_up', 'Move Up'), 'up'));
      acts.appendChild(mkBtn('↓', L('move_down', 'Move Down'), 'down'));
      acts.appendChild(mkBtn('✕', L('remove_block', 'Remove Block'), 'del'));

      row.appendChild(tag);
      row.appendChild(label);
      row.appendChild(acts);
      row.addEventListener('click', () => {
        setActiveBlock(blk);
        blk.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const range = document.createRange();
        range.selectNodeContents(blk);
        range.collapse(true);
        const sel = window.getSelection();
        if (sel) { sel.removeAllRanges(); sel.addRange(range); }
        refreshOutline();
      });
      listEl.appendChild(row);
    });
  };

  // Slash Command Popover (/)
  const SLASH_COMMANDS = [
    { key: 'h2', label: 'Heading 2', hint: '/h2', type: 'block' },
    { key: 'h3', label: 'Heading 3', hint: '/h3', type: 'block' },
    { key: 'p', label: 'Paragraph', hint: '/p', type: 'block' },
    { key: 'ul', label: 'Bullet List', hint: '/ul', type: 'block' },
    { key: 'ol', label: 'Numbered List', hint: '/ol', type: 'block' },
    { key: 'quote', label: 'Quote', hint: '/quote', type: 'block' },
    { key: 'callout', label: 'Callout Box', hint: '/callout', type: 'block' },
    { key: 'code', label: 'Code Block', hint: '/code', type: 'block' },
    { key: 'table', label: 'Table', hint: '/table', type: 'block' },
    { key: 'details', label: 'Accordion', hint: '/accordion', type: 'block' },
    { key: 'cols2', label: '2 Columns', hint: '/cols2', type: 'block' },
    { key: 'cols3', label: '3 Columns', hint: '/cols3', type: 'block' },
    { key: 'button', label: 'Button CTA', hint: '/button', type: 'block' },
    { key: 'cover', label: 'Cover Banner', hint: '/cover', type: 'block' },
    { key: 'hr', label: 'Divider', hint: '/hr', type: 'block' },
    { key: 'media', label: 'Image / Media Library', hint: '/image', type: 'media' },
    { key: 'video', label: 'Video Embed (YouTube/Vimeo)', hint: '/video', type: 'video' },
    { key: 'form', label: 'Vyplo Form', hint: '/form', type: 'form' },
    { key: 'hero', label: 'Pattern: Hero Banner', hint: '/hero', type: 'pattern' },
    { key: 'faq', label: 'Pattern: FAQ Accordion', hint: '/faq', type: 'pattern' },
  ];

  const slashMenuEl = document.getElementById('g-slash-menu');
  let slashFiltered = [];
  let slashActiveIdx = 0;
  let slashTriggerNode = null;
  let slashTriggerQuery = '';

  function closeSlashMenu() {
    slashMenuEl?.classList.remove('open');
    slashTriggerNode = null;
    slashTriggerQuery = '';
  }
  window.__vpCloseSlashMenu = closeSlashMenu;

  function executeSlashCommand(cmd) {
    if (!cmd) return;
    // Strip the "/query" text cleanly from the trigger text node before inserting
    if (slashTriggerNode && slashTriggerNode.nodeType === 3) {
      const txt = slashTriggerNode.nodeValue || '';
      const needle = '/' + slashTriggerQuery;
      const pos = txt.lastIndexOf(needle);
      if (pos >= 0) {
        slashTriggerNode.nodeValue = txt.slice(0, pos) + txt.slice(pos + needle.length);
        const r = document.createRange();
        r.setStart(slashTriggerNode, pos);
        r.collapse(true);
        savedRange = r.cloneRange();
        const sel = window.getSelection();
        if (sel) { sel.removeAllRanges(); sel.addRange(r); }
      }
    }
    closeSlashMenu();
    if (cmd.type === 'media') {
      if (typeof window.__vpOpenInsertMedia === 'function') window.__vpOpenInsertMedia();
    } else if (cmd.type === 'video') {
      if (typeof window.__vpOpenVideoMedia === 'function') window.__vpOpenVideoMedia();
    } else if (cmd.type === 'form') {
      if (typeof window.__vpOpenFormPicker === 'function') window.__vpOpenFormPicker();
    } else if (cmd.type === 'pattern') {
      insertHtmlAtCursor(PATTERN_SNIPPETS[cmd.key]);
    } else {
      insertHtmlAtCursor(BLOCK_SNIPPETS[cmd.key]);
    }
  }

  function renderSlashMenu(query, range) {
    if (!slashMenuEl || !canvasEl) return;
    const q = query.toLowerCase();
    slashFiltered = SLASH_COMMANDS.filter(
      (c) => !q || c.key.includes(q) || c.label.toLowerCase().includes(q) || c.hint.includes(q)
    );
    if (!slashFiltered.length) {
      closeSlashMenu();
      return;
    }
    slashActiveIdx = Math.min(slashActiveIdx, slashFiltered.length - 1);
    slashMenuEl.textContent = '';
    slashFiltered.forEach((cmd, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'g-slash-item' + (idx === slashActiveIdx ? ' active' : '');
      const lbl = document.createElement('strong');
      lbl.textContent = cmd.label;
      const hint = document.createElement('span');
      hint.textContent = cmd.hint;
      btn.appendChild(lbl);
      btn.appendChild(hint);
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        executeSlashCommand(cmd);
      });
      slashMenuEl.appendChild(btn);
    });
    const rect = range.getBoundingClientRect();
    const menuW = 264;
    const menuH = 276;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const top = rect.bottom + 6 + menuH > vh && rect.top - menuH - 6 > 12
      ? Math.max(12, rect.top - menuH - 6)
      : Math.max(52, Math.min(rect.bottom + 6, vh - menuH - 12));
    const left = Math.max(12, Math.min(rect.left || 24, vw - menuW - 12));
    slashMenuEl.style.top = top + 'px';
    slashMenuEl.style.left = left + 'px';
    slashMenuEl.style.insetInlineStart = '';
    slashMenuEl.classList.add('open');
  }
  document.addEventListener('mousedown', (e) => {
    if (slashMenuEl?.classList.contains('open') && !slashMenuEl.contains(e.target)) {
      closeSlashMenu();
    }
  });

  function saveEditorSelection() {
    const surf = getActiveVisual();
    const sel = window.getSelection();
    if (!surf || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (surf.contains(range.commonAncestorContainer)) {
      savedRange = range.cloneRange();
      setActiveBlock(getTopLevelBlock(range.commonAncestorContainer, surf));
    }
  }

  document.querySelectorAll('[data-visual]').forEach((surf) => {
    ['keyup', 'mouseup', 'blur', 'input'].forEach((ev) => {
      surf.addEventListener(ev, saveEditorSelection);
    });
    surf.addEventListener('keydown', (e) => {
      if (slashMenuEl?.classList.contains('open')) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          slashActiveIdx = (slashActiveIdx + 1) % slashFiltered.length;
          if (savedRange) renderSlashMenu(slashTriggerQuery, savedRange);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          slashActiveIdx = (slashActiveIdx - 1 + slashFiltered.length) % slashFiltered.length;
          if (savedRange) renderSlashMenu(slashTriggerQuery, savedRange);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          executeSlashCommand(slashFiltered[slashActiveIdx]);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          closeSlashMenu();
          return;
        }
      }
    });
    surf.addEventListener('keyup', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key)) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) { closeSlashMenu(); return; }
      const range = sel.getRangeAt(0);
      if (range.startContainer.nodeType === 3) {
        const before = (range.startContainer.nodeValue || '').slice(0, range.startOffset);
        const m = before.match(/(?:^|\s)\/([a-z0-9_-]{0,16})$/i);
        if (m) {
          slashTriggerNode = range.startContainer;
          slashTriggerQuery = m[1] || '';
          slashActiveIdx = 0;
          renderSlashMenu(slashTriggerQuery, range);
          return;
        }
      }
      closeSlashMenu();
    });

    // Drag & Drop Block / Pattern insertion directly onto canvas
    surf.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('text/x-vyplo-block') || e.dataTransfer?.types?.includes('text/x-vyplo-pattern')) {
        e.preventDefault();
        surf.classList.add('vp-canvas-dragover');
      }
    });
    surf.addEventListener('dragleave', () => surf.classList.remove('vp-canvas-dragover'));
    surf.addEventListener('drop', (e) => {
      const bKey = e.dataTransfer?.getData('text/x-vyplo-block');
      const pKey = e.dataTransfer?.getData('text/x-vyplo-pattern');
      if (!bKey && !pKey) return;
      e.preventDefault();
      surf.classList.remove('vp-canvas-dragover');
      if (bKey === 'vyplo-form') {
        if (typeof window.__vpOpenFormPicker === 'function') window.__vpOpenFormPicker();
        return;
      }
      const html = bKey && Object.hasOwn(BLOCK_SNIPPETS, bKey)
        ? BLOCK_SNIPPETS[bKey]
        : (pKey && Object.hasOwn(PATTERN_SNIPPETS, pKey) ? PATTERN_SNIPPETS[pKey] : '');
      if (html) insertHtmlAtCursor(html);
    });
  });

  function insertHtmlAtCursor(html) {
    const surf = getActiveVisual();
    const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
    if (!surf || !html) return;
    const safeHtml = sanitizeEditorHtmlClient(html);
    if (htmlBox && htmlBox.style.display !== 'none') {
      const start = Number.isInteger(htmlBox.selectionStart) ? htmlBox.selectionStart : htmlBox.value.length;
      const end = Number.isInteger(htmlBox.selectionEnd) ? htmlBox.selectionEnd : start;
      htmlBox.value = htmlBox.value.slice(0, start) + html + htmlBox.value.slice(end);
      const nextPos = start + html.length;
      htmlBox.focus();
      htmlBox.setSelectionRange(nextPos, nextPos);
      surf.innerHTML = sanitizeEditorHtmlClient(htmlBox.value);
      markEditorDirty();
      updateSeoAndStats();
      refreshOutline();
      return;
    }
    surf.focus();
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      if (savedRange && surf.contains(savedRange.commonAncestorContainer)) {
        sel.addRange(savedRange);
      } else {
        const endRange = document.createRange();
        endRange.selectNodeContents(surf);
        endRange.collapse(false);
        sel.addRange(endRange);
      }
    }
    const ok = safeHtml ? document.execCommand('insertHTML', false, safeHtml) : true;
    if (!ok && safeHtml) {
      const tmp = document.createElement('div');
      tmp.innerHTML = safeHtml;
      while (tmp.firstChild) surf.appendChild(tmp.firstChild);
    }
    if (htmlBox) htmlBox.value = surf.innerHTML;
    saveEditorSelection();
    markEditorDirty();
    updateSeoAndStats();
    refreshOutline();
  }

  document.querySelectorAll('[data-insert-block]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const bKey = btn.getAttribute('data-insert-block');
      if (bKey === 'vyplo-form') {
        if (typeof window.__vpOpenFormPicker === 'function') window.__vpOpenFormPicker();
        return;
      }
      const html = BLOCK_SNIPPETS[bKey];
      if (html) insertHtmlAtCursor(html);
    });
    btn.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/x-vyplo-block', btn.getAttribute('data-insert-block') || '');
    });
  });

  // Gutenberg Editor Form Block Picker Modal (#ed-form-picker-modal)
  const edFormPickerModal = document.getElementById('ed-form-picker-modal');
  const edFormPickerList = document.getElementById('ed-form-picker-list');
  if (edFormPickerModal) {
    const openFormPickerModalEl = () => {
      if (edFormPickerModal.hasAttribute('hidden')) edFormPickerModal.dataset.vpUsesHidden = '1';
      edFormPickerModal.hidden = false;
      edFormPickerModal.classList.add('open');
    };
    const closeFormPickerModalEl = () => {
      edFormPickerModal.classList.remove('open');
      if (edFormPickerModal.dataset.vpUsesHidden === '1') edFormPickerModal.hidden = true;
    };

    edFormPickerModal.addEventListener('click', (e) => {
      if (e.target === edFormPickerModal) closeFormPickerModalEl();
    });
    edFormPickerModal
      .querySelectorAll('#ed-form-picker-close, #close-ed-form-picker, [data-close-form-picker]')
      .forEach((btn) => btn.addEventListener('click', closeFormPickerModalEl));

    window.__vpOpenFormPicker = async () => {
      openFormPickerModalEl();
      if (!edFormPickerList) return;
      edFormPickerList.textContent = '';
      const loadingEl = document.createElement('div');
      loadingEl.style.padding = '1.25rem';
      loadingEl.style.textAlign = 'center';
      loadingEl.style.color = 'var(--vp-muted)';
      loadingEl.style.fontSize = '0.84rem';
      loadingEl.textContent = 'Loading forms...';
      edFormPickerList.appendChild(loadingEl);

      try {
        const res = await fetch('/api/admin/forms/list-json', { headers: apiHeaders() });
        const json = await res.json();
        const forms = Array.isArray(json)
          ? json
          : (Array.isArray(json?.forms) ? json.forms : (Array.isArray(json?.items) ? json.items : []));
        edFormPickerList.textContent = '';

        if (!forms.length) {
          const emptyWrap = document.createElement('div');
          emptyWrap.style.padding = '1.5rem 1rem';
          emptyWrap.style.textAlign = 'center';
          emptyWrap.style.display = 'flex';
          emptyWrap.style.flexDirection = 'column';
          emptyWrap.style.alignItems = 'center';
          emptyWrap.style.gap = '0.75rem';
          const msg = document.createElement('p');
          msg.style.margin = '0';
          msg.style.fontSize = '0.86rem';
          msg.style.color = 'var(--vp-muted)';
          msg.textContent = 'No forms created yet. Create a form first to embed it in your content.';
          const link = document.createElement('a');
          link.href = '/admin/forms?new=1';
          link.className = 'btn btn-primary btn-sm';
          link.textContent = 'Create Your First Form →';
          emptyWrap.append(msg, link);
          edFormPickerList.appendChild(emptyWrap);
          return;
        }

        const searchInp = document.createElement('input');
        searchInp.type = 'search';
        searchInp.placeholder = 'Search by #ID, title, or slug…';
        searchInp.style.cssText = 'width:100%;padding:0.55rem 0.75rem;border-radius:8px;border:1px solid var(--vp-border);background:var(--vp-surface);color:var(--vp-text);font-size:0.84rem;margin-bottom:0.65rem;';

        const grid = document.createElement('div');
        grid.style.cssText = 'display:flex;flex-direction:column;gap:0.55rem;max-height:280px;overflow-y:auto;';

        const previewBox = document.createElement('div');
        previewBox.style.cssText = 'margin-top:0.7rem;padding:0.65rem 0.8rem;border-radius:9px;border:1px dashed var(--vp-border);background:var(--vp-surface);font-size:0.78rem;color:var(--vp-muted);';
        previewBox.textContent = 'Hover a form to preview its fields before inserting.';

        const renderFilteredForms = (qRaw) => {
          grid.textContent = '';
          const q = String(qRaw || '').trim().toLowerCase().replace(/^#/, '');
          const matched = forms.filter((f) => {
            if (!q) return true;
            return String(f?.id || '') === q || `${f?.title || ''} ${f?.slug || ''}`.toLowerCase().includes(q);
          });
          if (!matched.length) {
            const none = document.createElement('div');
            none.style.cssText = 'padding:1rem;text-align:center;color:var(--vp-muted);font-size:0.82rem;';
            none.textContent = 'No matching forms.';
            grid.appendChild(none);
            return;
          }
          matched.forEach((f) => {
            const safeSlug = String(f?.slug || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
            if (!safeSlug) return;
            const formId = Number(f?.id || 0);
            const title = String(f?.title || safeSlug).trim();
            const flds = Array.isArray(f?.fields) ? f.fields : [];
            const fieldCount = flds.length || Number(f?.field_count ?? f?.fields_count ?? 0);
            const isActive = f?.is_active === undefined ? true : Number(f.is_active) !== 0;

            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'vp-fb-picker-card';
            card.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:0.75rem;width:100%;text-align:start;padding:0.72rem 0.88rem;border-radius:10px;border:1px solid var(--vp-border);background:var(--vp-surface-2);color:var(--vp-text);cursor:pointer;';

            const left = document.createElement('div');
            left.style.cssText = 'min-width:0;flex:1;';

            const titleRow = document.createElement('div');
            titleRow.style.cssText = 'display:flex;align-items:center;gap:0.45rem;margin-bottom:0.2rem;flex-wrap:wrap;';
            if (formId > 0) {
              const idBadge = document.createElement('span');
              idBadge.className = 'badge';
              idBadge.style.cssText = 'font-family:monospace;font-size:0.68rem;';
              idBadge.textContent = `#${formId}`;
              titleRow.appendChild(idBadge);
            }
            const strong = document.createElement('strong');
            strong.style.fontSize = '0.88rem';
            strong.textContent = title;
            const badge = document.createElement('span');
            badge.className = isActive ? 'badge badge-ok' : 'badge';
            badge.style.fontSize = '0.68rem';
            badge.textContent = isActive ? 'Active' : 'Paused';
            titleRow.append(strong, badge);

            const meta = document.createElement('div');
            meta.style.cssText = 'font-size:0.76rem;color:var(--vp-muted);display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem;';
            const codeEl = document.createElement('code');
            codeEl.textContent = formId > 0 ? `[vyplo-form id="${formId}"]` : `[vyplo-form slug="${safeSlug}"]`;
            const countEl = document.createElement('span');
            countEl.textContent = `${safeSlug} · ${fieldCount} field${fieldCount === 1 ? '' : 's'}`;
            meta.append(codeEl, countEl);

            left.append(titleRow, meta);

            const insertLbl = document.createElement('span');
            insertLbl.className = 'btn btn-sm btn-primary';
            insertLbl.textContent = 'Insert';

            card.append(left, insertLbl);
            card.addEventListener('mouseenter', () => {
              previewBox.textContent = '';
              const ph = document.createElement('strong');
              ph.style.cssText = 'display:block;margin-bottom:0.35rem;color:var(--vp-text);';
              ph.textContent = `Preview: ${formId > 0 ? `#${formId} · ` : ''}${title}`;
              previewBox.appendChild(ph);
              if (flds.length) {
                const wrap = document.createElement('div');
                wrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:0.35rem;';
                flds.slice(0, 8).forEach((fld) => {
                  const chip = document.createElement('span');
                  chip.className = 'badge';
                  chip.textContent = `${fld.label || fld.name} (${fld.type})`;
                  wrap.appendChild(chip);
                });
                previewBox.appendChild(wrap);
              } else {
                previewBox.appendChild(document.createTextNode(`${fieldCount} field(s) · slug: ${safeSlug}`));
              }
            });
            card.addEventListener('click', () => {
              insertHtmlAtCursor(`<p>[vyplo-form slug="${safeSlug}"]</p>`);
              closeFormPickerModalEl();
              toast(`Form embedded: ${title}`);
            });
            grid.appendChild(card);
          });
        };

        searchInp.addEventListener('input', () => renderFilteredForms(searchInp.value));
        renderFilteredForms('');
        edFormPickerList.append(searchInp, grid, previewBox);
      } catch {
        edFormPickerList.textContent = '';
        const errEl = document.createElement('div');
        errEl.style.padding = '1rem';
        errEl.style.color = '#ef4444';
        errEl.style.fontSize = '0.84rem';
        errEl.textContent = 'Could not load forms list. Please try again.';
        edFormPickerList.appendChild(errEl);
      }
    };
  }

  document.querySelectorAll('[data-insert-pattern]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const html = PATTERN_SNIPPETS[btn.getAttribute('data-insert-pattern')];
      if (html) insertHtmlAtCursor(html);
    });
    btn.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/x-vyplo-pattern', btn.getAttribute('data-insert-pattern') || '');
    });
  });

  // Revisions History Inspector Panel
  loadRevisionsPanel = async function () {
    const listEl = document.getElementById('ed-revisions-list');
    if (!listEl || !editorForm) return;
    const cid = editorForm.getAttribute('data-content-id');
    if (!cid) {
      listEl.textContent = L('save_first_revisions', 'Save this entry first to track revisions.');
      return;
    }
    listEl.textContent = L('loading', 'Loading...');
    try {
      const res = await fetch(`/api/admin/content/revisions?id=${encodeURIComponent(cid)}&lang=${encodeURIComponent(activeLang)}`);
      const json = await res.json();
      listEl.textContent = '';
      const revs = Array.isArray(json.revisions) ? json.revisions : [];
      if (!revs.length) {
        listEl.textContent = L('no_revisions', 'No saved revisions for this language yet.');
        return;
      }
      revs.forEach((rv) => {
        const card = document.createElement('div');
        card.className = 'vp-rev-card';
        const titleEl = document.createElement('div');
        titleEl.className = 'vp-rev-card-title';
        titleEl.textContent = String(rv.title || '(Untitled)');
        const metaEl = document.createElement('div');
        metaEl.className = 'vp-rev-card-meta';
        metaEl.textContent = `${rv.created_at || ''} · ${rv.editor_name || 'Admin'} (${String(rv.lang || activeLang).toUpperCase()})`;
        const snipEl = document.createElement('div');
        snipEl.className = 'vp-rev-card-snip';
        const plainSnip = String(rv.body_html || '').replace(/<[^<>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        snipEl.textContent = plainSnip ? plainSnip.slice(0, 140) : '—';
        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'btn btn-sm';
        restoreBtn.textContent = L('restore_revision', 'Restore');
        restoreBtn.addEventListener('click', async () => {
          if (!confirm(`Restore revision #${rv.id} (${rv.created_at || ''})? Current content will be backed up automatically.`)) return;
          restoreBtn.disabled = true;
          try {
            const rRes = await fetch('/api/admin/content/revisions/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ content_id: Number(cid), revision_id: rv.id }),
            });
            const rJson = await rRes.json();
            if (rRes.ok && rJson.ok) {
              const targetLang = rJson.lang || activeLang;
              const titleInp = editorForm.querySelector(`[name="title_${targetLang}"]`);
              const vis = document.querySelector(`[data-visual="${targetLang}"]`);
              const htm = document.querySelector(`[data-html="${targetLang}"]`);
              const prev = document.querySelector(`[data-preview="${targetLang}"]`);
              if (titleInp && rJson.title !== undefined) titleInp.value = rJson.title;
              if (vis && rJson.body_html !== undefined) vis.innerHTML = sanitizeEditorHtmlClient(rJson.body_html);
              if (htm && rJson.body_html !== undefined) htm.value = rJson.body_html;
              if (prev && rJson.body_html !== undefined) prev.innerHTML = sanitizeEditorHtmlClient(rJson.body_html);
              editorIsDirty = false;
              const autosavePill = document.getElementById('ed-autosave-pill');
              if (autosavePill) {
                autosavePill.style.display = 'inline-flex';
                autosavePill.className = 'badge badge-ok';
                autosavePill.textContent = L('restored_ok', 'Revision restored ✓');
              }
              autoGrowTitleAreas();
              updateSeoAndStats();
              refreshOutline();
              reloadSplitLivePreview();
              toast(L('restored_ok', 'Revision restored ✓'));
              await loadRevisionsPanel();
            } else {
              toast(rJson.error || 'Restore failed');
              restoreBtn.disabled = false;
            }
          } catch {
            toast('Network error');
            restoreBtn.disabled = false;
          }
        });
        card.appendChild(titleEl);
        card.appendChild(metaEl);
        card.appendChild(snipEl);
        card.appendChild(restoreBtn);
        listEl.appendChild(card);
      });
    } catch {
      listEl.textContent = 'Error loading revisions.';
    }
  };

  document.getElementById('ed-revisions-refresh')?.addEventListener('click', () => loadRevisionsPanel());

  document.querySelectorAll('[data-insert-cite]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const num = prompt('Citation number (e.g. 1):', '1');
      if (num) {
        insertHtmlAtCursor(` <sup>[${escHtml(num.trim())}]</sup> `);
      }
    });
  });

  function escHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function parseClientSafeHttpUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      return u;
    } catch {
      return null;
    }
  }

  function parseClientVideoEmbedUrl(raw) {
    const u = parseClientSafeHttpUrl(raw);
    if (!u) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      let vid = u.searchParams.get('v') || '';
      if (!vid) {
        const m = u.pathname.match(/^\/(?:embed|shorts)\/([A-Za-z0-9_-]{6,20})(?:\/|$)/);
        if (m) vid = m[1];
      }
      if (/^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
        return { kind: 'iframe', src: 'https://www.youtube-nocookie.com/embed/' + vid };
      }
    }
    if (host === 'youtu.be') {
      const vid = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
      if (/^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
        return { kind: 'iframe', src: 'https://www.youtube-nocookie.com/embed/' + vid };
      }
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const m = u.pathname.match(/^\/(?:video\/)?(\d{4,15})(?:\/|$)/);
      if (m) {
        return { kind: 'iframe', src: 'https://player.vimeo.com/video/' + m[1] };
      }
    }
    if (/\.(?:mp4|webm|ogg|ogv|mov)(?:$|\?)/i.test(u.pathname)) {
      return { kind: 'video', src: u.toString() };
    }
    return null;
  }

  const copyTimers = new WeakMap();
  async function copyTextToClipboard(text, btnEl) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      const copiedLabel = btnEl?.getAttribute('data-lbl-copied') || L('ed_copied', L('copied', 'Copied!'));
      toast(copiedLabel);
      if (btnEl) {
        const prevTimer = copyTimers.get(btnEl);
        if (prevTimer) clearTimeout(prevTimer);
        const lbl = btnEl.querySelector('.vp-copy-lbl, span:not(.vp-ico)');
        if (lbl) {
          if (lbl.dataset.origLabel === undefined) lbl.dataset.origLabel = lbl.textContent || '';
          lbl.textContent = copiedLabel;
          copyTimers.set(btnEl, setTimeout(() => { lbl.textContent = lbl.dataset.origLabel || ''; }, 1600));
        } else {
          const textNodes = Array.from(btnEl.childNodes).filter((n) => n.nodeType === 3 && n.nodeValue && n.nodeValue.trim());
          if (textNodes.length) {
            const tn = textNodes[textNodes.length - 1];
            if (btnEl.dataset.origLabel === undefined) btnEl.dataset.origLabel = tn.nodeValue;
            tn.nodeValue = ' ' + copiedLabel;
            copyTimers.set(btnEl, setTimeout(() => { tn.nodeValue = btnEl.dataset.origLabel; }, 1600));
          } else {
            if (btnEl.dataset.origLabel === undefined) btnEl.dataset.origLabel = btnEl.textContent || '';
            btnEl.textContent = copiedLabel;
            copyTimers.set(btnEl, setTimeout(() => { btnEl.textContent = btnEl.dataset.origLabel || ''; }, 1400));
          }
        }
      }
    } catch {
      toast('Copy failed');
    }
  }

  async function fetchAndRenderMediaUsage(mediaId, containerEl) {
    if (!containerEl) return 0;
    containerEl.textContent = L('loading', 'Loading...');
    try {
      const res = await fetch('/api/admin/media/usage?id=' + encodeURIComponent(String(mediaId)));
      const data = await res.json();
      containerEl.textContent = '';
      if (!res.ok || !data.ok) {
        containerEl.textContent = data.error || '—';
        return 0;
      }
      const list = Array.isArray(data.items) ? data.items : [];
      if (!list.length) {
        const empty = document.createElement('div');
        empty.textContent = L('media_unused', 'Not used in any post or page yet.');
        containerEl.appendChild(empty);
        return 0;
      }
      const ul = document.createElement('ul');
      ul.className = 'usage-list';
      list.forEach((u) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        const cid = u.id ?? u.content_id;
        a.href = (u.post_type === 'page' ? '/admin/pages/edit/' : '/admin/posts/edit/') + encodeURIComponent(String(cid));
        a.textContent = String(u.title || ('#' + cid));
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = String(u.usage_type || u.usage || 'used');
        li.appendChild(a);
        li.appendChild(badge);
        ul.appendChild(li);
      });
      containerEl.appendChild(ul);
      return Number(data.usage_count || list.length);
    } catch {
      containerEl.textContent = '—';
      return 0;
    }
  }

  // Copy buttons in Connectors -> Snippets & Forms Pro Embed Modal (externalized for strict CSP script-src 'self')
  document.querySelectorAll('.vp-copy-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = document.getElementById(btn.getAttribute('data-copy-target'));
      if (!el) return;
      const text =
        el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
          ? String(el.value || '')
          : String(el.innerText || el.textContent || '');
      if (text) copyTextToClipboard(text, btn);
    });
  });

  // Delegated copy handler for [data-copy-text] buttons (reuses copyTextToClipboard)
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-copy-text]');
    if (!btn) return;
    const text = btn.getAttribute('data-copy-text');
    if (text) copyTextToClipboard(text, btn);
  });

  // Unified 3-Tab Media Picker & Featured Image Modal (DOM APIs only — zero innerHTML XSS)
  const edMediaModal = document.getElementById('editor-media-modal');
  const edMediaTitle = document.getElementById('ed-media-modal-title');
  const featuredIdInput = document.getElementById('featured-media-id');
  const featuredPreview = document.getElementById('featured-media-preview');
  const clearFeaturedBtn = document.getElementById('clear-featured-media-btn');

  function setFeaturedPreview(m) {
    if (!featuredIdInput || !featuredPreview) return;
    featuredPreview.textContent = '';
    const socImg = document.getElementById('ed-soc-img');
    const inlineFeatSpan = document.querySelector('#ed-inline-feature-btn span');
    if (!m) {
      featuredIdInput.value = '';
      if (clearFeaturedBtn) clearFeaturedBtn.style.display = 'none';
      if (socImg) { socImg.src = ''; socImg.style.display = 'none'; }
      if (inlineFeatSpan) inlineFeatSpan.textContent = '+ ' + L('featured_image', 'Featured Image');
      return;
    }
    featuredIdInput.value = String(m.id);
    const mediaUrl = '/media/' + encodeMediaPath(m.storage_key || '');
    const img = document.createElement('img');
    img.src = mediaUrl;
    img.alt = String(m.alt_text || m.file_name || '');
    if (m.focal_x !== undefined && m.focal_y !== undefined) {
      img.style.objectPosition = `${Number(m.focal_x)}% ${Number(m.focal_y)}%`;
    }
    featuredPreview.appendChild(img);
    if (socImg) {
      socImg.src = mediaUrl;
      socImg.style.display = 'block';
    }
    if (inlineFeatSpan) inlineFeatSpan.textContent = L('choose_image', 'Change Featured Image');
    const caption = document.createElement('div');
    caption.style.fontSize = '11.5px';
    caption.style.color = 'var(--vp-muted)';
    caption.style.marginBottom = '0.4rem';
    caption.textContent = String(m.file_name || '');
    featuredPreview.appendChild(caption);
    if (clearFeaturedBtn) clearFeaturedBtn.style.display = 'inline-flex';
    markEditorDirty();
    updateSeoAndStats();
  }

  function buildMediaInsertHtml(m, align) {
    const mediaUrl = '/media/' + encodeMediaPath(m.storage_key || '');
    const altText = String(m.alt_text || m.file_name || '');
    const captionText = String(m.caption || '');
    const alignClass = align && align !== 'none' ? `vp-align-${align}` : '';
    const figAttr = alignClass ? ` class="${escHtml(alignClass)}"` : '';
    if (m.media_category === 'image') {
      const capHtml = captionText ? `<figcaption>${escHtml(captionText)}</figcaption>` : '';
      return `<figure${figAttr}><img src="${escHtml(mediaUrl)}" alt="${escHtml(altText)}" loading="lazy">${capHtml}</figure><p></p>`;
    }
    if (m.media_category === 'video') {
      const mime = String(m.mime_type || 'video/mp4');
      return `<div class="vp-embed"><video controls preload="metadata"><source src="${escHtml(mediaUrl)}" type="${escHtml(mime)}"></video></div><p></p>`;
    }
    if (m.media_category === 'audio') {
      const mime = String(m.mime_type || 'audio/mpeg');
      return `<p><audio controls preload="metadata"><source src="${escHtml(mediaUrl)}" type="${escHtml(mime)}"></audio></p><p></p>`;
    }
    return `<p><a href="${escHtml(mediaUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(m.title || m.file_name || 'Download file')}</a></p><p></p>`;
  }

  if (edMediaModal) {
    let modalMode = 'insert';
    let activeMediaTab = 'library';
    let selectedMediaItem = null;
    let mediaItemsCache = [];

    const tabLinks = edMediaModal.querySelectorAll('[data-media-tab]');
    const tabPanels = edMediaModal.querySelectorAll('[data-media-panel]');
    const confirmBtn = document.getElementById('ed-media-confirm-btn');
    const footInfo = document.getElementById('ed-media-foot-info');
    const typeFilterEl = document.getElementById('ed-media-type-filter');
    const monthFilterEl = document.getElementById('ed-media-month-filter');
    const searchFilterEl = document.getElementById('ed-media-search');
    const gridEl = document.getElementById('ed-media-grid');
    const detailEmptyEl = document.getElementById('ed-media-detail-empty');
    const detailBodyEl = document.getElementById('ed-media-detail-body');
    const mdPreviewEl = document.getElementById('ed-md-preview');
    const mdMetaEl = document.getElementById('ed-md-meta');
    const mdCopyBtn = document.getElementById('ed-md-copy-url');
    const mdOpenLink = document.getElementById('ed-md-open-url');
    const mdAltEl = document.getElementById('ed-md-alt');
    const mdTitleEl = document.getElementById('ed-md-title');
    const mdCaptionEl = document.getElementById('ed-md-caption');
    const mdAlignWrap = document.getElementById('ed-md-align-wrap');
    const mdAlignEl = document.getElementById('ed-md-align');
    const mdSaveBtn = document.getElementById('ed-md-save-meta');
    const mdSaveStatus = document.getElementById('ed-md-save-status');
    const mdUsageEl = document.getElementById('ed-md-usage');

    const urlKindWrap = document.getElementById('ed-url-kind-wrap');
    const urlKindEl = document.getElementById('ed-url-kind');
    const urlInputEl = document.getElementById('ed-url-input');
    const urlAltEl = document.getElementById('ed-url-alt');
    const urlCaptionEl = document.getElementById('ed-url-caption');
    const urlAlignWrap = document.getElementById('ed-url-align-wrap');
    const urlAlignEl = document.getElementById('ed-url-align');
    const urlImportEl = document.getElementById('ed-url-import-local');
    const urlPreviewEl = document.getElementById('ed-url-preview');
    const urlStatusEl = document.getElementById('ed-url-status');

    function syncConfirmBtn() {
      if (!confirmBtn) return;
      if (activeMediaTab === 'library') {
        confirmBtn.textContent = modalMode === 'featured'
          ? L('set_featured_image', 'Set featured image')
          : L('insert_into_post', 'Insert into post');
        confirmBtn.disabled = !selectedMediaItem;
        if (footInfo) footInfo.textContent = selectedMediaItem ? String(selectedMediaItem.file_name || '') : '';
      } else if (activeMediaTab === 'url') {
        const rawUrl = (urlInputEl?.value || '').trim();
        const validUrl = Boolean(parseClientSafeHttpUrl(rawUrl));
        const kind = modalMode === 'featured' ? 'image' : (urlKindEl?.value || 'image');
        const vidParsed = kind === 'video' ? parseClientVideoEmbedUrl(rawUrl) : null;
        const canSubmit = kind === 'image' ? validUrl : Boolean(vidParsed);
        confirmBtn.textContent = modalMode === 'featured'
          ? L('import_and_set_featured', 'Import & Set Featured Image')
          : L('insert_into_post', 'Insert into post');
        confirmBtn.disabled = !canSubmit;
        if (footInfo) footInfo.textContent = canSubmit ? rawUrl : '';
      } else {
        confirmBtn.textContent = modalMode === 'featured'
          ? L('set_featured_image', 'Set featured image')
          : L('insert_into_post', 'Insert into post');
        confirmBtn.disabled = true;
        if (footInfo) footInfo.textContent = '';
      }
    }

    function switchMediaTab(tab) {
      activeMediaTab = tab;
      tabLinks.forEach((a) => a.classList.toggle('active', a.getAttribute('data-media-tab') === tab));
      tabPanels.forEach((p) => {
        const isTarget = p.getAttribute('data-media-panel') === tab;
        p.style.display = isTarget ? (tab === 'library' ? 'flex' : 'block') : 'none';
      });
      syncConfirmBtn();
    }

    tabLinks.forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        switchMediaTab(a.getAttribute('data-media-tab') || 'library');
      });
    });

    function selectMediaTile(item, cacheVer = 0) {
      selectedMediaItem = item || null;
      gridEl?.querySelectorAll('.media-tile').forEach((t) => {
        t.classList.toggle('selected', Boolean(item && Number(t.getAttribute('data-media-id')) === Number(item.id)));
      });
      if (!item) {
        if (detailEmptyEl) detailEmptyEl.style.display = 'block';
        if (detailBodyEl) detailBodyEl.style.display = 'none';
        syncConfirmBtn();
        return;
      }
      if (detailEmptyEl) detailEmptyEl.style.display = 'none';
      if (detailBodyEl) detailBodyEl.style.display = 'block';
      const mediaUrl = '/media/' + encodeMediaPath(item.storage_key || '') + (cacheVer ? `?v=${cacheVer}` : '');

      if (mdPreviewEl) {
        mdPreviewEl.textContent = '';
        if (item.media_category === 'image') {
          const img = document.createElement('img');
          img.src = mediaUrl;
          img.alt = String(item.alt_text || item.file_name || '');
          mdPreviewEl.appendChild(img);
        } else if (item.media_category === 'video') {
          const vid = document.createElement('video');
          vid.controls = true;
          vid.preload = 'metadata';
          vid.style.width = '100%';
          vid.style.borderRadius = '7px';
          const src = document.createElement('source');
          src.src = mediaUrl;
          src.type = String(item.mime_type || 'video/mp4');
          vid.appendChild(src);
          mdPreviewEl.appendChild(vid);
        } else if (item.media_category === 'audio') {
          const aud = document.createElement('audio');
          aud.controls = true;
          aud.style.width = '100%';
          const src = document.createElement('source');
          src.src = mediaUrl;
          src.type = String(item.mime_type || 'audio/mpeg');
          aud.appendChild(src);
          mdPreviewEl.appendChild(aud);
        } else {
          const badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = String(item.media_category || 'file').toUpperCase();
          mdPreviewEl.appendChild(badge);
        }
      }
      if (mdMetaEl) {
        mdMetaEl.textContent = `${item.file_name || ''} · ${item.mime_type || ''} · ${Math.round((item.file_size || 0) / 1024)} KB`;
      }
      if (mdOpenLink) mdOpenLink.href = mediaUrl;
      const mdEditImgBtn = document.getElementById('ed-md-edit-image-btn');
      if (mdEditImgBtn) {
        mdEditImgBtn.style.display = item.media_category === 'image' && !/svg/i.test(String(item.mime_type || '')) ? 'inline-flex' : 'none';
      }
      if (mdAltEl) mdAltEl.value = item.alt_text || '';
      if (mdTitleEl) mdTitleEl.value = item.title || '';
      if (mdCaptionEl) mdCaptionEl.value = item.caption || '';
      if (mdAlignWrap) mdAlignWrap.style.display = modalMode === 'featured' ? 'none' : 'block';
      if (mdSaveStatus) mdSaveStatus.textContent = '';

      fetchAndRenderMediaUsage(item.id, mdUsageEl);
      syncConfirmBtn();
    }

    async function loadModalMediaGrid(autoSelectId = null, bustCache = false) {
      if (!gridEl) return;
      gridEl.textContent = L('loading', 'Loading...');
      const params = new URLSearchParams();
      params.set('limit', '120');
      const reqType = modalMode === 'featured' ? 'image' : (typeFilterEl?.value || '');
      if (reqType) params.set('type', reqType);
      const reqMonth = (monthFilterEl?.value || '').trim();
      if (reqMonth) params.set('month', reqMonth);
      const reqQ = (searchFilterEl?.value || '').trim();
      if (reqQ) params.set('q', reqQ);

      try {
        const res = await fetch('/api/admin/media/list?' + params.toString());
        const json = await res.json();
        mediaItemsCache = Array.isArray(json.items) ? json.items : [];
      } catch {
        mediaItemsCache = [];
      }

      gridEl.textContent = '';
      if (!mediaItemsCache.length) {
        const p = document.createElement('p');
        p.textContent = L('no_media', 'No media uploaded yet.');
        gridEl.appendChild(p);
        selectMediaTile(null);
        return;
      }

      const cacheVer = bustCache ? Date.now() : 0;
      let foundAuto = null;
      mediaItemsCache.forEach((m) => {
        const tile = document.createElement('div');
        tile.className = 'media-tile';
        tile.setAttribute('data-media-id', String(m.id));
        const mediaUrl = '/media/' + encodeMediaPath(m.storage_key || '') + (cacheVer ? `?v=${cacheVer}` : '');
        const altText = String(m.alt_text || m.file_name || '');
        if (m.media_category === 'image') {
          const img = document.createElement('img');
          img.src = mediaUrl;
          img.alt = altText;
          tile.appendChild(img);
        } else {
          const box = document.createElement('div');
          box.setAttribute('style', 'height:108px;display:flex;align-items:center;justify-content:center;background:var(--vp-surface-2);border-radius:6px;font-weight:700;font-size:12px;');
          box.textContent = String(m.media_category || 'file').toUpperCase();
          tile.appendChild(box);
        }
        const nameEl = document.createElement('div');
        nameEl.className = 'media-tile-name';
        nameEl.textContent = String(m.file_name || '');
        tile.appendChild(nameEl);

        tile.addEventListener('click', () => selectMediaTile(m, cacheVer));
        tile.addEventListener('dblclick', () => {
          selectMediaTile(m, cacheVer);
          confirmBtn?.click();
        });
        gridEl.appendChild(tile);
        if (autoSelectId && Number(m.id) === Number(autoSelectId)) foundAuto = m;
      });
      selectMediaTile(foundAuto, cacheVer);
    }

    mdCopyBtn?.addEventListener('click', () => {
      if (!selectedMediaItem) return;
      const fullUrl = window.location.origin + '/media/' + encodeMediaPath(selectedMediaItem.storage_key || '');
      copyTextToClipboard(fullUrl, mdCopyBtn);
    });

    document.getElementById('ed-md-edit-image-btn')?.addEventListener('click', () => {
      if (!selectedMediaItem || typeof window.__vpOpenImageEditor !== 'function') return;
      window.__vpOpenImageEditor(selectedMediaItem, (editedItem) => {
        loadModalMediaGrid(editedItem?.id || selectedMediaItem.id, true);
      });
    });

    mdSaveBtn?.addEventListener('click', async () => {
      if (!selectedMediaItem) return;
      if (mdSaveStatus) mdSaveStatus.textContent = L('saving', 'Saving...');
      const payload = {
        id: selectedMediaItem.id,
        alt_text: mdAltEl?.value || '',
        title: mdTitleEl?.value || '',
        caption: mdCaptionEl?.value || '',
        description: selectedMediaItem.description || '',
        robots_noimageindex: selectedMediaItem.robots_noimageindex === 1,
      };
      try {
        const res = await fetch('/api/admin/media/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (json.ok) {
          selectedMediaItem.alt_text = payload.alt_text;
          selectedMediaItem.title = payload.title;
          selectedMediaItem.caption = payload.caption;
          if (mdSaveStatus) mdSaveStatus.textContent = L('saved', 'Saved ✓');
          toast(L('saved', 'Saved ✓'));
        } else if (mdSaveStatus) {
          mdSaveStatus.textContent = json.error || 'Error';
        }
      } catch {
        if (mdSaveStatus) mdSaveStatus.textContent = 'Network error';
      }
    });

    // Library Filter Controls
    document.getElementById('ed-media-filter-btn')?.addEventListener('click', () => loadModalMediaGrid());
    typeFilterEl?.addEventListener('change', () => loadModalMediaGrid());
    searchFilterEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); loadModalMediaGrid(); }
    });
    monthFilterEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); loadModalMediaGrid(); }
    });

    // Tab 1: Upload Files (Multi-file + Drag & Drop)
    const edDropzone = document.getElementById('ed-media-dropzone');
    const edFileInput = document.getElementById('ed-media-file-input');
    const edSelectBtn = document.getElementById('ed-media-select-btn');
    const edUploadStatus = document.getElementById('ed-media-upload-status');

    async function uploadEditorFiles(fileList) {
      const files = Array.from(fileList || []);
      if (!files.length) return;
      const contentId = editorForm?.getAttribute('data-content-id') || '';
      let lastId = null;
      let uploaded = 0;
      let lastErr = '';
      for (let i = 0; i < files.length; i++) {
        if (edUploadStatus) edUploadStatus.textContent = `Uploading ${i + 1}/${files.length}: ${files[i].name}...`;
        const fd = new FormData();
        fd.append('file', files[i]);
        if (contentId) fd.append('uploaded_to_id', contentId);
        try {
          const res = await fetch('/api/admin/media/upload', { method: 'POST', body: fd });
          const json = await res.json();
          if (json.ok) {
            uploaded++;
            lastId = json.id;
          } else {
            lastErr = json.error || 'Upload failed';
          }
        } catch {
          lastErr = 'Network error';
        }
      }
      if (edFileInput) edFileInput.value = '';
      if (uploaded > 0) {
        if (edUploadStatus) edUploadStatus.textContent = `Uploaded ${uploaded}/${files.length} ✓`;
        toast(`Uploaded ${uploaded} file(s) ✓`);
        if (searchFilterEl) searchFilterEl.value = '';
        if (monthFilterEl) monthFilterEl.value = '';
        if (typeFilterEl && modalMode !== 'featured') typeFilterEl.value = '';
        switchMediaTab('library');
        await loadModalMediaGrid(lastId);
      } else if (edUploadStatus) {
        edUploadStatus.textContent = lastErr || 'Upload failed';
      }
    }

    edSelectBtn?.addEventListener('click', (e) => { e.stopPropagation(); edFileInput?.click(); });
    edDropzone?.addEventListener('click', (e) => {
      if (e.target === edFileInput || e.target?.closest?.('button')) return;
      edFileInput?.click();
    });
    edFileInput?.addEventListener('change', () => uploadEditorFiles(edFileInput.files));
    if (edDropzone) {
      ['dragenter', 'dragover'].forEach((ev) => edDropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        edDropzone.classList.add('dragover');
      }));
      ['dragleave', 'drop'].forEach((ev) => edDropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        edDropzone.classList.remove('dragover');
      }));
      edDropzone.addEventListener('drop', (e) => {
        if (e.dataTransfer?.files?.length) uploadEditorFiles(e.dataTransfer.files);
      });
    }

    // Tab 3: Insert from URL Live Preview
    function updateUrlPreview() {
      if (!urlPreviewEl) return;
      urlPreviewEl.textContent = '';
      if (urlStatusEl) urlStatusEl.textContent = '';
      const rawUrl = (urlInputEl?.value || '').trim();
      const kind = modalMode === 'featured' ? 'image' : (urlKindEl?.value || 'image');
      const u = parseClientSafeHttpUrl(rawUrl);
      if (!u) {
        urlPreviewEl.textContent = '—';
        syncConfirmBtn();
        return;
      }
      if (kind === 'image') {
        const img = document.createElement('img');
        img.src = u.toString();
        img.alt = urlAltEl?.value || '';
        img.style.maxWidth = '100%';
        img.style.maxHeight = '220px';
        img.style.borderRadius = '8px';
        urlPreviewEl.appendChild(img);
        if (urlImportEl && modalMode !== 'featured') urlImportEl.disabled = false;
      } else {
        const parsed = parseClientVideoEmbedUrl(rawUrl);
        if (!parsed) {
          urlPreviewEl.textContent = 'Supported: YouTube, Vimeo, or direct .mp4 / .webm / .ogg URL';
        } else if (parsed.kind === 'iframe') {
          const ifr = document.createElement('iframe');
          ifr.src = parsed.src;
          ifr.setAttribute('allowfullscreen', '');
          ifr.style.width = '100%';
          ifr.style.aspectRatio = '16 / 9';
          ifr.style.border = '0';
          ifr.style.borderRadius = '8px';
          urlPreviewEl.appendChild(ifr);
          if (urlImportEl && modalMode !== 'featured') {
            urlImportEl.checked = false;
            urlImportEl.disabled = true;
          }
        } else {
          const vid = document.createElement('video');
          vid.controls = true;
          vid.preload = 'metadata';
          vid.style.width = '100%';
          vid.style.maxHeight = '220px';
          vid.style.borderRadius = '8px';
          const src = document.createElement('source');
          src.src = parsed.src;
          vid.appendChild(src);
          urlPreviewEl.appendChild(vid);
          if (urlImportEl && modalMode !== 'featured') urlImportEl.disabled = false;
        }
      }
      syncConfirmBtn();
    }

    urlInputEl?.addEventListener('input', updateUrlPreview);
    urlKindEl?.addEventListener('change', updateUrlPreview);

    // Confirm Button (Library Insert / Set Featured / URL Insert or Self-Host Import)
    confirmBtn?.addEventListener('click', async () => {
      if (activeMediaTab === 'library') {
        if (!selectedMediaItem) return;
        if (modalMode === 'featured') {
          setFeaturedPreview(selectedMediaItem);
        } else {
          const align = mdAlignEl?.value || 'none';
          const itemWithLiveEdits = {
            ...selectedMediaItem,
            alt_text: mdAltEl?.value ?? selectedMediaItem.alt_text,
            title: mdTitleEl?.value ?? selectedMediaItem.title,
            caption: mdCaptionEl?.value ?? selectedMediaItem.caption,
          };
          insertHtmlAtCursor(buildMediaInsertHtml(itemWithLiveEdits, align));
        }
        edMediaModal.classList.remove('open');
        return;
      }

      if (activeMediaTab === 'url') {
        const rawUrl = (urlInputEl?.value || '').trim();
        const kind = modalMode === 'featured' ? 'image' : (urlKindEl?.value || 'image');
        const altText = (urlAltEl?.value || '').trim();
        const captionText = (urlCaptionEl?.value || '').trim();
        const align = urlAlignEl?.value || 'none';
        const alignClass = align && align !== 'none' ? ` class="vp-align-${escHtml(align)}"` : '';
        const shouldImport = modalMode === 'featured' || Boolean(urlImportEl?.checked && !urlImportEl?.disabled);

        if (shouldImport) {
          confirmBtn.disabled = true;
          if (urlStatusEl) urlStatusEl.textContent = 'Importing media securely...';
          try {
            const contentId = editorForm?.getAttribute('data-content-id') || '';
            const res = await fetch('/api/admin/media/import-url', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                url: rawUrl,
                alt_text: altText,
                caption: captionText,
                image_only: modalMode === 'featured',
                uploaded_to_id: contentId ? Number(contentId) : null,
              }),
            });
            const json = await res.json();
            if (!res.ok || !json.ok) {
              if (urlStatusEl) urlStatusEl.textContent = json.error || 'Import failed';
              confirmBtn.disabled = false;
              return;
            }
            toast('Media imported ✓');
            if (modalMode === 'featured') {
              setFeaturedPreview(json.item);
            } else {
              insertHtmlAtCursor(buildMediaInsertHtml(json.item, align));
            }
            edMediaModal.classList.remove('open');
          } catch {
            if (urlStatusEl) urlStatusEl.textContent = 'Network error';
            confirmBtn.disabled = false;
          }
          return;
        }

        // Direct external URL insertion (insert mode only)
        if (kind === 'image') {
          const u = parseClientSafeHttpUrl(rawUrl);
          if (!u) return;
          const capHtml = captionText ? `<figcaption>${escHtml(captionText)}</figcaption>` : '';
          insertHtmlAtCursor(`<figure${alignClass}><img src="${escHtml(u.toString())}" alt="${escHtml(altText)}" loading="lazy">${capHtml}</figure><p></p>`);
          edMediaModal.classList.remove('open');
        } else {
          const parsed = parseClientVideoEmbedUrl(rawUrl);
          if (!parsed) return;
          if (parsed.kind === 'iframe') {
            insertHtmlAtCursor(`<div class="vp-embed"><iframe src="${escHtml(parsed.src)}" allowfullscreen loading="lazy"></iframe></div><p></p>`);
          } else {
            insertHtmlAtCursor(`<div class="vp-embed"><video controls preload="metadata"><source src="${escHtml(parsed.src)}"></video></div><p></p>`);
          }
          edMediaModal.classList.remove('open');
        }
      }
    });

    async function openEditorMediaModal(mode) {
      saveEditorSelection();
      modalMode = mode === 'featured' ? 'featured' : 'insert';
      selectedMediaItem = null;
      if (edMediaTitle) {
        edMediaTitle.textContent = modalMode === 'featured'
          ? L('select_featured_title', 'Select Featured Image')
          : L('insert_media_title', 'Insert Media from Library');
      }
      if (typeFilterEl) {
        typeFilterEl.value = modalMode === 'featured' ? 'image' : '';
        typeFilterEl.disabled = modalMode === 'featured';
      }
      if (urlKindWrap) urlKindWrap.style.display = modalMode === 'featured' ? 'none' : 'block';
      if (urlKindEl && modalMode === 'featured') urlKindEl.value = 'image';
      if (urlAlignWrap) urlAlignWrap.style.display = modalMode === 'featured' ? 'none' : 'block';
      if (urlImportEl) {
        urlImportEl.checked = modalMode === 'featured';
        urlImportEl.disabled = modalMode === 'featured';
      }
      if (urlInputEl) urlInputEl.value = '';
      if (urlAltEl) urlAltEl.value = '';
      if (urlCaptionEl) urlCaptionEl.value = '';
      if (urlPreviewEl) urlPreviewEl.textContent = '—';
      if (urlStatusEl) urlStatusEl.textContent = '';
      if (edUploadStatus) edUploadStatus.textContent = '';

      edMediaModal.classList.add('open');
      switchMediaTab('library');
      await loadModalMediaGrid();
    }

    window.__vpOpenInsertMedia = () => openEditorMediaModal('insert');
    window.__vpOpenVideoMedia = async () => {
      await openEditorMediaModal('insert');
      switchMediaTab('url');
      if (urlKindEl) urlKindEl.value = 'video';
      updateUrlPreview();
      urlInputEl?.focus();
    };
    document.querySelectorAll('[data-insert-media]').forEach((btn) => {
      btn.addEventListener('click', () => openEditorMediaModal('insert'));
    });
    document.querySelectorAll('[data-insert-video-url]').forEach((btn) => {
      btn.addEventListener('click', () => window.__vpOpenVideoMedia());
    });
    document.getElementById('pick-featured-media-btn')?.addEventListener('click', () => openEditorMediaModal('featured'));
    clearFeaturedBtn?.addEventListener('click', () => {
      setFeaturedPreview(null);
      markEditorDirty();
      updateSeoAndStats();
    });
    document.getElementById('close-ed-media')?.addEventListener('click', () => edMediaModal.classList.remove('open'));
    edMediaModal.addEventListener('click', (e) => {
      if (e.target === edMediaModal) edMediaModal.classList.remove('open');
    });
  }

  document.querySelectorAll('.ed-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-mode');
      document.querySelectorAll('.ed-mode-btn').forEach((b) => b.classList.toggle('btn-primary', b === btn));
      const visual = document.querySelector(`[data-visual="${activeLang}"]`);
      const htmlBox = document.querySelector(`[data-html="${activeLang}"]`);
      const preview = document.querySelector(`[data-preview="${activeLang}"]`);

      if (htmlBox.style.display !== 'none') visual.innerHTML = sanitizeEditorHtmlClient(htmlBox.value);
      else htmlBox.value = serializeSurfaceHtml(visual);

      visual.style.display = mode === 'visual' ? 'block' : 'none';
      htmlBox.style.display = mode === 'html' ? 'block' : 'none';
      preview.style.display = mode === 'preview' ? 'block' : 'none';
      if (mode === 'preview') preview.innerHTML = sanitizeEditorHtmlClient(serializeSurfaceHtml(visual));
      if (mode === 'visual') refreshOutline();
    });
  });

  // 7. Content Editor Save (All 8 languages + Featured Media + Page Attributes + Schedule + Canonical + 30s Autosave)
  if (editorForm) {
    function buildEditorPayload(isAutosave = false) {
      const translations = {};
      ALL_LANGS.forEach((l) => {
        const visual = document.querySelector(`[data-visual="${l}"]`);
        const htmlBox = document.querySelector(`[data-html="${l}"]`);
        if (!visual || !htmlBox) return;
        const bodyHtml = htmlBox.style.display !== 'none' ? htmlBox.value : serializeSurfaceHtml(visual);
        translations[l] = {
          title: editorForm.querySelector(`[name="title_${l}"]`)?.value || '',
          slug: editorForm.querySelector(`[name="slug_${l}"]`)?.value || '',
          subtitle: editorForm.querySelector(`[name="subtitle_${l}"]`)?.value || '',
          summary: editorForm.querySelector(`[name="summary_${l}"]`)?.value || '',
          body_html: bodyHtml,
          seo_title: editorForm.querySelector(`[name="seo_title_${l}"]`)?.value || '',
          seo_description: editorForm.querySelector(`[name="seo_description_${l}"]`)?.value || '',
          focus_keyword: editorForm.querySelector(`[name="focus_keyword_${l}"]`)?.value || '',
          canonical_url: editorForm.querySelector(`[name="canonical_url_${l}"]`)?.value || '',
          robots_index: editorForm.querySelector(`[name="robots_index_${l}"]`)?.checked ?? true,
          robots_follow: editorForm.querySelector(`[name="robots_follow_${l}"]`)?.checked ?? true,
          robots_noimageindex: editorForm.querySelector(`[name="robots_noimageindex_${l}"]`)?.checked ?? false,
          schema_type: editorForm.querySelector(`[name="schema_type_${l}"]`)?.value || 'Article',
          schema_extra_json: editorForm.querySelector(`[name="schema_extra_json_${l}"]`)?.value || '',
          schema_data: (() => {
            const stVal = editorForm.querySelector(`[name="schema_type_${l}"]`)?.value || 'Article';
            const out = {
              disable_auto_faq: Boolean(editorForm.querySelector(`[name="schema_disable_auto_faq_${l}"]`)?.checked),
            };
            if (stVal === 'FAQPage') {
              out.faq_text = editorForm.querySelector(`[name="schema_faq_text_${l}"]`)?.value || '';
            } else if (stVal === 'Recipe') {
              out.prep_time = editorForm.querySelector(`[name="schema_prep_time_${l}"]`)?.value || '';
              out.cook_time = editorForm.querySelector(`[name="schema_cook_time_${l}"]`)?.value || '';
              out.recipe_yield = editorForm.querySelector(`[name="schema_recipe_yield_${l}"]`)?.value || '';
              out.ingredients_text = editorForm.querySelector(`[name="schema_ingredients_text_${l}"]`)?.value || '';
              out.steps_text = editorForm.querySelector(`[name="schema_recipe_steps_text_${l}"]`)?.value || '';
            } else if (stVal === 'HowTo') {
              out.total_time = editorForm.querySelector(`[name="schema_total_time_${l}"]`)?.value || '';
              out.steps_text = editorForm.querySelector(`[name="schema_howto_steps_text_${l}"]`)?.value || '';
            } else if (stVal === 'Custom') {
              out.custom_json = editorForm.querySelector(`[name="schema_custom_json_${l}"]`)?.value || '';
            }
            return out;
          })(),
        };
      });

      const termIds = Array.from(editorForm.querySelectorAll('[name="term_ids"]:checked')).map((el) => Number(el.value));
      const rawFeaturedId = editorForm.querySelector('[name="featured_media_id"]')?.value || '';
      const postType = editorForm.getAttribute('data-post-type') || 'post';
      const payload = {
        content_id: editorForm.getAttribute('data-content-id') || null,
        post_type: postType,
        status: editorForm.querySelector('[name="status"]')?.value || 'draft',
        published_at: editorForm.querySelector('[name="published_at"]')?.value || '',
        is_pillar: editorForm.querySelector('[name="is_pillar"]')?.checked || false,
        featured_media_id: rawFeaturedId ? Number(rawFeaturedId) : null,
        term_ids: termIds,
        autosave: Boolean(isAutosave),
        robots_meta: {
          noarchive: Boolean(editorForm.querySelector('[name="adv_noarchive"]')?.checked),
          nosnippet: Boolean(editorForm.querySelector('[name="adv_nosnippet"]')?.checked),
          max_snippet: Number(editorForm.querySelector('[name="adv_max_snippet"]')?.value ?? -1),
          max_video_preview: Number(editorForm.querySelector('[name="adv_max_video_preview"]')?.value ?? -1),
          max_image_preview: editorForm.querySelector('[name="adv_max_image_preview"]')?.value || 'large',
        },
        inline_redirect: {
          enabled: Boolean(editorForm.querySelector('[name="inline_redirect_enabled"]')?.checked),
          status_code: Number(editorForm.querySelector('[name="inline_redirect_code"]')?.value || 301),
          to_path: (editorForm.querySelector('[name="inline_redirect_url"]')?.value || '').trim(),
        },
        translations,
      };
      if (postType === 'page') {
        const pEl = editorForm.querySelector('[name="parent_id"]');
        const oEl = editorForm.querySelector('[name="menu_order"]');
        const tEl = editorForm.querySelector('[name="template"]');
        if (pEl) payload.parent_id = pEl.value ? Number(pEl.value) : null;
        if (oEl) payload.menu_order = Number(oEl.value || 0);
        if (tEl) payload.template = tEl.value || 'default';
      }
      return payload;
    }

    function computeLiveViewLink(contentId, statusVal, slugsMap = null) {
      if (!contentId) return null;
      const slugInputVal = (editorForm.querySelector(`[name="slug_${activeLang}"]`)?.value || '').trim();
      const effectiveSlug = (slugsMap && slugsMap[activeLang]) || slugInputVal;
      const isPub = statusVal === 'published';
      const resolved = resolveClientEntryUrl({
        lang: activeLang,
        slug: effectiveSlug,
        status: statusVal,
        contentId,
        forPreview: !isPub,
      });
      if (!resolved.href) return null;
      if (isPub) {
        return {
          href: resolved.href,
          label: L('view', 'View'),
          toastLabel: `${L('view', 'View')} ↗`,
          isPreview: false,
        };
      }
      return {
        href: resolved.href,
        label: L('preview_label', 'Preview'),
        toastLabel: `${L('preview_label', 'Preview')} ↗`,
        isPreview: true,
      };
    }

    function syncTopbarPreviewLink(slugsMap = null) {
      const btn = document.getElementById('ed-preview-live-btn');
      if (!btn) return;
      const cid = editorForm.getAttribute('data-content-id');
      const st = editorForm.querySelector('[name="status"]')?.value || 'draft';
      const linkInfo = computeLiveViewLink(cid, st, slugsMap);
      if (!linkInfo) {
        btn.style.display = 'none';
        return;
      }
      btn.href = linkInfo.href;
      btn.setAttribute('data-tip', linkInfo.label);
      const labelSpan = btn.querySelector('span');
      if (labelSpan) labelSpan.textContent = linkInfo.label;
      else btn.textContent = linkInfo.toastLabel;
      btn.style.display = 'inline-flex';
    }

    function showSaveBanner(messageText, linkInfo) {
      const banner = document.getElementById('ed-save-banner');
      if (!banner) return;
      banner.textContent = '';
      const left = document.createElement('span');
      left.textContent = messageText;
      banner.appendChild(left);
      const right = document.createElement('span');
      right.style.display = 'inline-flex';
      right.style.gap = '0.85rem';
      right.style.alignItems = 'center';
      if (linkInfo?.href) {
        const a = document.createElement('a');
        a.href = linkInfo.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = linkInfo.toastLabel || linkInfo.label;
        right.appendChild(a);
      }
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'btn btn-sm';
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', () => banner.classList.remove('open'));
      right.appendChild(closeBtn);
      banner.appendChild(right);
      banner.classList.add('open');
    }

    // Keep Preview/View link, SERP URL & Split Preview synced when switching status, categories, slug or language tabs
    editorForm.querySelector('[name="status"]')?.addEventListener('change', () => {
      syncTopbarPreviewLink();
      reloadSplitLivePreview();
    });
    document.getElementById('insp-cat-list')?.addEventListener('change', () => {
      updateSeoAndStats();
      syncTopbarPreviewLink();
    });
    editorForm.querySelectorAll('input[name^="slug_"]').forEach((inp) => {
      inp.addEventListener('input', () => syncTopbarPreviewLink());
    });
    document.querySelectorAll('[data-lang-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        setTimeout(() => {
          syncTopbarPreviewLink();
          reloadSplitLivePreview();
          autoGrowTitleAreas();
        }, 0);
      });
    });
    syncTopbarPreviewLink();

    // Show post-create WordPress banner with direct View/Preview link when redirected from /new
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('created') === '1') {
        const cid = editorForm.getAttribute('data-content-id');
        const st = editorForm.querySelector('[name="status"]')?.value || 'draft';
        const linkInfo = computeLiveViewLink(cid, st);
        const msg = `${L('saved', 'Created ✓')} (ID #${cid})`;
        showSaveBanner(msg, linkInfo);
        toast(msg, linkInfo ? { href: linkInfo.href, linkText: linkInfo.toastLabel || linkInfo.label } : {});
        sp.delete('created');
        const cleanUrl = window.location.pathname + (sp.toString() ? '?' + sp.toString() : '');
        window.history.replaceState(null, '', cleanUrl);
      }
    } catch {}

    function validateEditorCustomSchemaBeforeSave() {
      for (const l of ALL_LANGS) {
        const stSel = editorForm.querySelector(`[name="schema_type_${l}"]`);
        const errBox = editorForm.querySelector(`.vp-schema-err[data-schema-err="${CSS.escape(l)}"]`);
        if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }
        if (stSel?.value === 'Custom') {
          const ta = editorForm.querySelector(`[name="schema_custom_json_${l}"]`);
          const raw = (ta?.value || '').trim();
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              if (!parsed || typeof parsed !== 'object') throw new Error('Must be a JSON object');
            } catch (err) {
              const msg = `${L('ed_schema_invalid_json', 'Invalid Custom JSON-LD')}: ${err.message}`;
              if (errBox) {
                errBox.textContent = msg;
                errBox.style.display = 'block';
              }
              document.querySelector(`[data-lang-tab="${CSS.escape(l)}"]`)?.click();
              document.getElementById('g-inspector')?.classList.remove('hidden');
              document.querySelector('[data-insp-tab="seo"]')?.click();
              toast(msg);
              ta?.focus();
              return false;
            }
          }
        }
      }
      return true;
    }

    async function saveEditorContent(isAutosave = false) {
      if (editorIsSaving) return false;
      if (!isAutosave && !validateEditorCustomSchemaBeforeSave()) return false;
      editorIsSaving = true;
      const statusEl = document.getElementById('editor-save-status');
      const autosavePill = document.getElementById('ed-autosave-pill');
      if (!isAutosave && statusEl) statusEl.textContent = L('saving', 'Saving...');
      const payload = buildEditorPayload(isAutosave);
      const wasNew = !editorForm.getAttribute('data-content-id');
      try {
        const res = await fetch('/api/admin/content/save', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          editorIsDirty = false;
          const nowTime = new Date().toTimeString().slice(0, 5);
          if (autosavePill) {
            autosavePill.style.display = 'inline-flex';
            autosavePill.className = 'badge badge-ok';
            autosavePill.textContent = isAutosave
              ? `${L('autosaved', 'Autosaved')} ${nowTime}`
              : `${L('saved', 'Saved ✓')} ${nowTime}`;
          }
          if (typeof json.primary_category_slug === 'string') {
            editorForm.setAttribute('data-primary-category-slug', json.primary_category_slug);
          }
          if (json.slugs && typeof json.slugs === 'object') {
            Object.entries(json.slugs).forEach(([l, s]) => {
              const slugIn = editorForm.querySelector(`[name="slug_${l}"]`);
              if (slugIn && !slugIn.value.trim()) slugIn.value = String(s || '');
            });
          }
          if (wasNew && json.content_id) {
            editorForm.setAttribute('data-content-id', String(json.content_id));
            const base = payload.post_type === 'page' ? '/admin/pages/edit/' : '/admin/posts/edit/';
            if (isAutosave) {
              try { window.history.replaceState(null, '', base + json.content_id); } catch {}
              syncTopbarPreviewLink(json.slugs);
            } else {
              window.location.href = base + json.content_id + '?created=1';
              return true;
            }
          }
          syncTopbarPreviewLink(json.slugs);
          reloadSplitLivePreview();
          const apiPanel = document.querySelector('[data-insp-panel="api"]');
          if (apiPanel && apiPanel.style.display !== 'none') loadApiInspectorPanel();
          if (!isAutosave) {
            const linkInfo = computeLiveViewLink(json.content_id, json.status || payload.status, json.slugs);
            const savedMsg = `${L('saved', 'Saved ✓')} (ID #${json.content_id})`;
            if (statusEl) statusEl.textContent = savedMsg;
            showSaveBanner(savedMsg, linkInfo);
            toast(savedMsg, linkInfo ? { href: linkInfo.href, linkText: linkInfo.toastLabel || linkInfo.label } : {});
            const revPanel = document.querySelector('[data-insp-panel="revisions"]');
            if (revPanel && revPanel.style.display !== 'none') loadRevisionsPanel();
          }
          return true;
        } else if (!isAutosave && statusEl) {
          const errMsg = 'Error: ' + (json.error || 'Failed');
          statusEl.textContent = errMsg;
          toast(errMsg);
        }
        return false;
      } catch {
        if (!isAutosave && statusEl) {
          statusEl.textContent = 'Network error';
          toast('Network error while saving.');
        }
        return false;
      } finally {
        editorIsSaving = false;
      }
    }
    window.__vpSaveEditorNow = () => saveEditorContent(false);

    editorForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await saveEditorContent(false);
    });

    // Silent 30-second autosave when dirty & active language has a non-empty title
    setInterval(() => {
      if (!editorIsDirty || editorIsSaving) return;
      const curTitle = (editorForm.querySelector(`[name="title_${activeLang}"]`)?.value || '').trim();
      if (!curTitle) return;
      saveEditorContent(true);
    }, 30000);

    // Unsaved-changes guard
    window.addEventListener('beforeunload', (e) => {
      if (!editorIsDirty) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  // 8. In-Editor AI Assistant, Auto-Translate & Connector Test
  const aiSelect = document.getElementById('ai-assist-select');
  if (aiSelect && editorForm) {
    aiSelect.addEventListener('change', async () => {
      const action = aiSelect.value;
      aiSelect.value = '';
      if (!action) return;
      const statusEl = document.getElementById('translate-status');
      const surf = document.querySelector(`[data-visual="${activeLang}"]`);
      const title = editorForm.querySelector(`[name="title_${activeLang}"]`)?.value || '';
      const bodyText = action === 'improve' ? (surf?.innerHTML || '') : (surf?.innerText || '');
      if (statusEl) statusEl.textContent = `Running AI (${action})...`;
      try {
        const res = await fetch('/api/admin/ai/assist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, lang: activeLang, title, bodyText }),
        });
        const json = await res.json();
        if (!json.ok) throw new Error(json.error || 'AI Assist failed');
        const r = json.result || {};
        if (r.seo_title) editorForm.querySelector(`[name="seo_title_${activeLang}"]`).value = r.seo_title;
        if (r.seo_description) editorForm.querySelector(`[name="seo_description_${activeLang}"]`).value = r.seo_description;
        if (r.focus_keyword) editorForm.querySelector(`[name="focus_keyword_${activeLang}"]`).value = r.focus_keyword;
        if (r.summary) editorForm.querySelector(`[name="summary_${activeLang}"]`).value = r.summary;
        if (r.body_html) {
          const cleanBody = sanitizeEditorHtmlClient(r.body_html);
          surf.innerHTML = cleanBody;
          document.querySelector(`[data-html="${activeLang}"]`).value = cleanBody;
        }
        markEditorDirty();
        updateSeoAndStats();
        refreshOutline();
        if (statusEl) statusEl.textContent = 'AI Assist applied ✓';
        toast('AI Assist applied ✓');
      } catch (err) {
        if (statusEl) statusEl.textContent = 'AI error: ' + err.message;
        toast('AI: ' + err.message, { href: '/admin/connectors', linkText: 'Configure AI →', target: '_self', duration: 6000 });
      }
    });
  }

  document.getElementById('test-ai-btn')?.addEventListener('click', async () => {
    const out = document.getElementById('ai-test-result');
    out.textContent = 'Testing connection...';
    try {
      const res = await fetch('/api/admin/connectors/test', { method: 'POST' });
      const json = await res.json();
      out.textContent = '';
      const badge = document.createElement('span');
      badge.className = json.ok ? 'badge badge-ok' : 'badge badge-bad';
      badge.textContent = json.ok ? `Connected ✓ (${String(json.reply || '')})` : `Failed: ${String(json.error || 'Error')}`;
      out.appendChild(badge);
    } catch {
      out.textContent = '';
      const badge = document.createElement('span');
      badge.className = 'badge badge-bad';
      badge.textContent = 'Network error';
      out.appendChild(badge);
    }
  });

  const transBtn = document.getElementById('auto-translate-btn');
  if (transBtn && editorForm) {
    transBtn.addEventListener('click', async () => {
      const statusEl = document.getElementById('translate-status');
      const srcVisual = document.querySelector(`[data-visual="${activeLang}"]`);
      const srcHtml = document.querySelector(`[data-html="${activeLang}"]`);
      const source = {
        title: editorForm.querySelector(`[name="title_${activeLang}"]`)?.value || '',
        subtitle: editorForm.querySelector(`[name="subtitle_${activeLang}"]`)?.value || '',
        summary: editorForm.querySelector(`[name="summary_${activeLang}"]`)?.value || '',
        body_html: srcHtml.style.display !== 'none' ? srcHtml.value : srcVisual.innerHTML,
        seo_title: editorForm.querySelector(`[name="seo_title_${activeLang}"]`)?.value || '',
        seo_description: editorForm.querySelector(`[name="seo_description_${activeLang}"]`)?.value || '',
      };
      statusEl.textContent = `Translating from ${activeLang.toUpperCase()} via AI...`;
      try {
        const res = await fetch('/api/admin/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceLang: activeLang,
            targetLangs: ALL_LANGS.filter((l) => l !== activeLang),
            source,
          }),
        });
        const json = await res.json();
        if (!json.ok) throw new Error(json.error || 'Translation failed');
        ALL_LANGS.filter((l) => l !== activeLang).forEach((l) => {
          const tr = json.translations?.[l];
          if (!tr) return;
          const setVal = (sel, val) => { const el = editorForm.querySelector(sel); if (el) el.value = val || ''; };
          setVal(`[name="title_${l}"]`, tr.title);
          setVal(`[name="slug_${l}"]`, tr.slug);
          setVal(`[name="subtitle_${l}"]`, tr.subtitle);
          setVal(`[name="summary_${l}"]`, tr.summary);
          const vis = document.querySelector(`[data-visual="${l}"]`);
          const htm = document.querySelector(`[data-html="${l}"]`);
          const cleanTrHtml = sanitizeEditorHtmlClient(tr.body_html || '');
          if (vis) vis.innerHTML = cleanTrHtml;
          if (htm) htm.value = cleanTrHtml;
          setVal(`[name="seo_title_${l}"]`, tr.seo_title);
          setVal(`[name="seo_description_${l}"]`, tr.seo_description);
        });
        autoGrowTitleAreas();
        markEditorDirty();
        updateSeoAndStats();
        refreshOutline();
        if (statusEl) statusEl.textContent = 'Translated other languages ✓ (Review and Save)';
        toast('AI Translation complete ✓');
      } catch (err) {
        if (statusEl) statusEl.textContent = 'Translation error: ' + err.message;
        toast('AI Translate: ' + err.message, { href: '/admin/connectors', linkText: 'Configure AI →', target: '_self', duration: 6000 });
      }
    });
  }

  // 9. Media Library Drag & Drop Multi-File Upload, Import from URL & Detailed Modal + Usage Tracking
  const uploadForm = document.getElementById('media-upload-form');
  const mediaFileInput = document.getElementById('media-file-input');
  const mediaDropzone = document.getElementById('media-dropzone');
  const uploadStatusEl = document.getElementById('upload-status');

  async function uploadLibraryFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let uploaded = 0;
    let lastErr = '';
    for (let i = 0; i < files.length; i++) {
      if (uploadStatusEl) uploadStatusEl.textContent = `Uploading ${i + 1}/${files.length}: ${files[i].name}...`;
      const fd = new FormData();
      fd.append('file', files[i]);
      try {
        const res = await fetch('/api/admin/media/upload', { method: 'POST', body: fd });
        const json = await res.json();
        if (json.ok) uploaded++;
        else lastErr = json.error || 'Upload failed';
      } catch {
        lastErr = 'Network error';
      }
    }
    if (uploaded > 0) {
      if (uploadStatusEl) uploadStatusEl.textContent = `Uploaded ${uploaded}/${files.length} ✓`;
      toast(`Uploaded ${uploaded} file(s) ✓`);
      window.location.reload();
    } else if (uploadStatusEl) {
      uploadStatusEl.textContent = lastErr || 'Upload failed';
    }
  }

  if (uploadForm) {
    uploadForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const files = mediaFileInput?.files;
      if (!files || !files.length) {
        if (uploadStatusEl) uploadStatusEl.textContent = 'Please choose at least one file.';
        return;
      }
      await uploadLibraryFiles(files);
    });
  }

  if (mediaDropzone) {
    ['dragenter', 'dragover'].forEach((ev) => mediaDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      mediaDropzone.classList.add('dragover');
    }));
    ['dragleave', 'drop'].forEach((ev) => mediaDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      mediaDropzone.classList.remove('dragover');
    }));
    mediaDropzone.addEventListener('drop', (e) => {
      if (e.dataTransfer?.files?.length) uploadLibraryFiles(e.dataTransfer.files);
    });
  }

  const importUrlForm = document.getElementById('media-import-url-form');
  if (importUrlForm) {
    importUrlForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = document.getElementById('media-import-url-input');
      const st = document.getElementById('media-import-url-status');
      const rawUrl = (inp?.value || '').trim();
      if (!rawUrl) return;
      if (st) st.textContent = 'Importing...';
      try {
        const res = await fetch('/api/admin/media/import-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: rawUrl }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Media imported ✓');
          window.location.reload();
        } else if (st) {
          st.textContent = json.error || 'Import failed';
        }
      } catch {
        if (st) st.textContent = 'Network error';
      }
    });
  }

  const modal = document.getElementById('media-modal');
  if (modal) {
    let currentMediaObj = null;
    let currentTriggerEl = null;
    let currentMediaUsageCount = 0;

    document.querySelectorAll('.media-item-trigger').forEach((el) => {
      el.addEventListener('click', async () => {
        const m = JSON.parse(el.getAttribute('data-media'));
        currentMediaObj = m;
        currentTriggerEl = el;
        currentMediaUsageCount = 0;
        const mediaUrl = '/media/' + encodeMediaPath(m.storage_key || '');
        document.getElementById('mm-id').value = m.id;
        document.getElementById('mm-uploaded-on').textContent = m.created_at || '';
        document.getElementById('mm-uploaded-by').textContent = m.author_name || 'Admin';
        document.getElementById('mm-uploaded-to').textContent = m.uploaded_to_id ? '#' + m.uploaded_to_id : 'Unattached';
        document.getElementById('mm-file-name').textContent = m.file_name || '';
        document.getElementById('mm-file-type').textContent = m.mime_type || '';
        document.getElementById('mm-file-size').textContent = Math.round((m.file_size || 0) / 1024) + ' KB';
        document.getElementById('mm-dimensions').textContent = m.dimensions || '—';
        document.getElementById('mm-original-url').href = mediaUrl;

        const prev = document.getElementById('mm-preview');
        prev.textContent = '';
        if (m.media_category === 'image') {
          const img = document.createElement('img');
          img.src = mediaUrl;
          img.alt = String(m.alt_text || m.file_name || '');
          img.style.width = '100%';
          img.style.maxWidth = '100%';
          img.style.maxHeight = '240px';
          img.style.height = 'auto';
          img.style.objectFit = 'contain';
          img.style.display = 'block';
          prev.appendChild(img);
        } else if (m.media_category === 'video') {
          const vid = document.createElement('video');
          vid.controls = true;
          vid.preload = 'metadata';
          vid.style.maxHeight = '240px';
          vid.style.width = '100%';
          vid.style.maxWidth = '100%';
          vid.style.display = 'block';
          const src = document.createElement('source');
          src.src = mediaUrl;
          src.type = String(m.mime_type || 'video/mp4');
          vid.appendChild(src);
          prev.appendChild(vid);
        } else if (m.media_category === 'audio') {
          const aud = document.createElement('audio');
          aud.controls = true;
          aud.style.width = '100%';
          const src = document.createElement('source');
          src.src = mediaUrl;
          src.type = String(m.mime_type || 'audio/mpeg');
          aud.appendChild(src);
          prev.appendChild(aud);
        } else {
          const b = document.createElement('div');
          b.className = 'badge';
          b.textContent = String(m.media_category || 'file').toUpperCase();
          prev.appendChild(b);
        }

        document.getElementById('mm-alt').value = m.alt_text || '';
        document.getElementById('mm-title').value = m.title || '';
        document.getElementById('mm-caption').value = m.caption || '';
        document.getElementById('mm-desc').value = m.description || '';
        const mmFolder = document.getElementById('mm-folder');
        if (mmFolder) mmFolder.value = m.folder || el.getAttribute('data-folder') || '';
        const mmFocalX = el.getAttribute('data-focal-x');
        const mmFocalY = el.getAttribute('data-focal-y');
        if (mmFocalX !== null && mmFocalX !== '') m.focal_x = Number(mmFocalX);
        if (mmFocalY !== null && mmFocalY !== '') m.focal_y = Number(mmFocalY);
        const mmPreviewImg = prev.querySelector('img');
        if (mmPreviewImg && Number.isFinite(Number(m.focal_x)) && Number.isFinite(Number(m.focal_y))) {
          mmPreviewImg.style.objectPosition = `${Number(m.focal_x)}% ${Number(m.focal_y)}%`;
        }
        document.getElementById('mm-noimageindex').checked = m.robots_noimageindex === 1;
        document.getElementById('mm-save-status').textContent = '';
        const editImgBtn = document.getElementById('mm-edit-image-btn');
        if (editImgBtn) {
          editImgBtn.style.display = m.media_category === 'image' && !/svg/i.test(String(m.mime_type || '')) ? 'inline-flex' : 'none';
        }
        modal.classList.add('open');

        const usageEl = document.getElementById('mm-usage-list');
        if (usageEl) {
          currentMediaUsageCount = await fetchAndRenderMediaUsage(m.id, usageEl);
        }
      });
    });

    document.getElementById('mm-edit-image-btn')?.addEventListener('click', () => {
      if (!currentMediaObj || typeof window.__vpOpenImageEditor !== 'function') return;
      window.__vpOpenImageEditor(currentMediaObj, () => {
        window.location.reload();
      });
    });

    document.getElementById('mm-copy-url-btn')?.addEventListener('click', (e) => {
      if (!currentMediaObj) return;
      const fullUrl = window.location.origin + '/media/' + encodeMediaPath(currentMediaObj.storage_key || '');
      copyTextToClipboard(fullUrl, e.currentTarget);
    });

    document.getElementById('close-media-modal')?.addEventListener('click', () => modal.classList.remove('open'));
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('open');
    });

    document.getElementById('media-meta-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const mmFolderEl = document.getElementById('mm-folder');
      const payload = {
        id: document.getElementById('mm-id').value,
        alt_text: document.getElementById('mm-alt').value,
        title: document.getElementById('mm-title').value,
        caption: document.getElementById('mm-caption').value,
        description: document.getElementById('mm-desc').value,
        robots_noimageindex: document.getElementById('mm-noimageindex').checked,
        ...(mmFolderEl ? { folder: mmFolderEl.value.trim() } : {}),
      };
      const res = await fetch('/api/admin/media/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      document.getElementById('mm-save-status').textContent = json.ok ? 'Saved ✓' : (json.error || 'Error');
      if (json.ok) {
        if (currentMediaObj && currentTriggerEl) {
          currentMediaObj = {
            ...currentMediaObj,
            alt_text: payload.alt_text,
            title: payload.title,
            caption: payload.caption,
            description: payload.description,
            robots_noimageindex: payload.robots_noimageindex ? 1 : 0,
            ...(mmFolderEl ? { folder: payload.folder } : {}),
          };
          currentTriggerEl.setAttribute('data-media', JSON.stringify(currentMediaObj));
          if (mmFolderEl) currentTriggerEl.setAttribute('data-folder', payload.folder || '');
        }
        toast('Media metadata saved ✓');
      }
    });

    document.getElementById('mm-delete-btn')?.addEventListener('click', async () => {
      const warnMsg = currentMediaUsageCount > 0
        ? `This media is currently used in ${currentMediaUsageCount} post(s)/page(s). Deleting it will clear featured image links and may break embedded images. Delete permanently?`
        : 'Delete this media permanently?';
      if (!confirm(warnMsg)) return;
      const id = document.getElementById('mm-id').value;
      const res = await fetch('/api/admin/media/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (res.ok) window.location.reload();
      else toast('Delete failed');
    });
  }

  // 10. Editorial Calendar Reschedule, Redirects Pro / 404 Log & Reusable Sections
  const calModal = document.getElementById('cal-reschedule-modal');
  if (calModal) {
    document.querySelectorAll('.cal-reschedule-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idEl = document.getElementById('cal-resched-id');
        const dateEl = document.getElementById('cal-resched-date');
        const stEl = document.getElementById('cal-resched-status');
        const msgEl = document.getElementById('cal-resched-status-msg');
        if (idEl) idEl.value = btn.getAttribute('data-id') || '';
        if (dateEl) {
          const rawCalDt = String(btn.getAttribute('data-date') || '').trim();
          dateEl.value = /^\d{4}-\d{2}-\d{2}$/.test(rawCalDt) ? `${rawCalDt}T00:00` : rawCalDt;
        }
        if (stEl) stEl.value = btn.getAttribute('data-status') || 'scheduled';
        if (msgEl) msgEl.textContent = '';
        calModal.classList.add('open');
      });
    });
    document.getElementById('close-cal-reschedule')?.addEventListener('click', () => calModal.classList.remove('open'));
    calModal.addEventListener('click', (e) => { if (e.target === calModal) calModal.classList.remove('open'); });
    document.getElementById('cal-reschedule-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msgEl = document.getElementById('cal-resched-status-msg');
      if (msgEl) msgEl.textContent = 'Saving...';
      try {
        const res = await fetch('/api/admin/calendar/reschedule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content_id: Number(document.getElementById('cal-resched-id')?.value || 0),
            published_at: document.getElementById('cal-resched-date')?.value || '',
            status: document.getElementById('cal-resched-status')?.value || 'scheduled',
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Rescheduled ✓');
          window.location.reload();
        } else if (msgEl) {
          msgEl.textContent = json.error || 'Error';
        }
      } catch {
        if (msgEl) msgEl.textContent = 'Network error';
      }
    });
  }

  const redirModal = document.getElementById('redirect-modal');
  function bindRedirectCodeOptional(codeSel, destInp) {
    if (!codeSel || !destInp) return;
    const sync = () => {
      const noDest = codeSel.value === '410' || codeSel.value === '451';
      destInp.required = !noDest;
      destInp.style.opacity = noDest ? '0.55' : '';
      if (noDest) {
        if (!destInp.dataset.origPh) destInp.dataset.origPh = destInp.placeholder || '';
        destInp.placeholder = 'Optional for 410 Gone / 451 Legal';
      } else if (destInp.dataset.origPh) {
        destInp.placeholder = destInp.dataset.origPh;
      }
    };
    codeSel.addEventListener('change', sync);
    sync();
    return sync;
  }
  if (redirModal) {
    const syncModalRedirCode = bindRedirectCodeOptional(
      document.getElementById('rm-code') || document.getElementById('redir-status-code'),
      document.getElementById('rm-to') || document.getElementById('redir-target-path')
    );
    const openRedirModal = (prefillFrom = '') => {
      const f = document.getElementById('rm-from');
      const t = document.getElementById('rm-to') || document.getElementById('redir-target-path');
      const c = document.getElementById('rm-code') || document.getElementById('redir-status-code');
      const g = document.getElementById('rm-group');
      const en = document.getElementById('rm-enabled');
      const st = document.getElementById('rm-status');
      if (f) f.value = prefillFrom;
      if (t) t.value = '';
      if (c) c.value = '301';
      if (typeof syncModalRedirCode === 'function') syncModalRedirCode();
      if (g) g.value = prefillFrom ? '404-fix' : '';
      if (en) en.checked = true;
      if (st) st.textContent = '';
      redirModal.classList.add('open');
      (prefillFrom ? t : f)?.focus();
    };
    document.getElementById('open-new-redirect-btn')?.addEventListener('click', () => openRedirModal(''));
    document.querySelectorAll('.redir-from-404-btn').forEach((btn) => {
      btn.addEventListener('click', () => openRedirModal(btn.getAttribute('data-path') || ''));
    });
    document.getElementById('close-redirect-modal')?.addEventListener('click', () => redirModal.classList.remove('open'));
    redirModal.addEventListener('click', (e) => { if (e.target === redirModal) redirModal.classList.remove('open'); });

    document.getElementById('redirect-create-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const st = document.getElementById('rm-status');
      if (st) st.textContent = 'Saving...';
      try {
        const res = await fetch('/api/admin/redirects/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            from_path: document.getElementById('rm-from')?.value || '',
            to_path: (document.getElementById('rm-to') || document.getElementById('redir-target-path'))?.value || '',
            status_code: Number((document.getElementById('rm-code') || document.getElementById('redir-status-code'))?.value || 301),
            group_name: document.getElementById('rm-group')?.value || '',
            enabled: Boolean(document.getElementById('rm-enabled')?.checked),
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Redirect saved ✓');
          window.location.reload();
        } else if (st) {
          st.textContent = json.error || 'Error';
        }
      } catch {
        if (st) st.textContent = 'Network error';
      }
    });

    document.querySelectorAll('.redir-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await fetch('/api/admin/redirects/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: Number(btn.getAttribute('data-id') || 0) }),
        });
        if (res.ok) window.location.reload();
        else toast('Toggle failed');
      });
    });

    document.querySelectorAll('.redir-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this redirect rule?')) return;
        const res = await fetch('/api/admin/redirects/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: Number(btn.getAttribute('data-id') || 0) }),
        });
        if (res.ok) window.location.reload();
        else toast('Delete failed');
      });
    });

    document.querySelectorAll('.redir-dismiss-404-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await fetch('/api/admin/redirects/404/dismiss', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: Number(btn.getAttribute('data-id') || 0) }),
        });
        if (res.ok) window.location.reload();
        else toast('Dismiss failed');
      });
    });

    document.getElementById('clear-all-404-btn')?.addEventListener('click', async () => {
      if (!confirm('Clear all logged 404 errors?')) return;
      const res = await fetch('/api/admin/redirects/404/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ clear_all: true }),
      });
      if (res.ok) window.location.reload();
      else toast('Clear failed');
    });
  }

  const secModal = document.getElementById('section-modal');
  if (secModal) {
    const openSectionModal = (sec = null) => {
      document.getElementById('sm-id').value = sec?.id || '';
      document.getElementById('sm-name').value = sec?.name || '';
      document.getElementById('sm-slug').value = sec?.slug || '';
      document.getElementById('sm-desc').value = sec?.description || '';
      document.getElementById('sm-tags').value = Array.isArray(sec?.tags) ? sec.tags.join(', ') : '';
      document.getElementById('sm-html').value = sec?.body_html || '';
      document.getElementById('sm-status').textContent = '';
      const titleEl = document.getElementById('sec-modal-title');
      if (titleEl) titleEl.textContent = sec ? `Edit Section: ${sec.name}` : 'New Section';
      secModal.classList.add('open');
      document.getElementById('sm-name')?.focus();
    };
    document.getElementById('open-new-section-btn')?.addEventListener('click', () => openSectionModal(null));
    document.querySelectorAll('.sec-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        try {
          openSectionModal(JSON.parse(btn.getAttribute('data-section') || '{}'));
        } catch {}
      });
    });
    document.getElementById('close-section-modal')?.addEventListener('click', () => secModal.classList.remove('open'));
    secModal.addEventListener('click', (e) => { if (e.target === secModal) secModal.classList.remove('open'); });

    document.getElementById('section-save-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const st = document.getElementById('sm-status');
      if (st) st.textContent = 'Saving...';
      try {
        const rawId = document.getElementById('sm-id')?.value || '';
        const res = await fetch('/api/admin/sections/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: rawId ? Number(rawId) : null,
            name: document.getElementById('sm-name')?.value || '',
            slug: document.getElementById('sm-slug')?.value || '',
            description: document.getElementById('sm-desc')?.value || '',
            tags: document.getElementById('sm-tags')?.value || '',
            body_html: document.getElementById('sm-html')?.value || '',
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Section saved ✓');
          window.location.reload();
        } else if (st) {
          st.textContent = json.error || 'Error';
        }
      } catch {
        if (st) st.textContent = 'Network error';
      }
    });

    document.querySelectorAll('.sec-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this reusable section permanently?')) return;
        const res = await fetch('/api/admin/sections/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: Number(btn.getAttribute('data-id') || 0) }),
        });
        if (res.ok) window.location.reload();
        else toast('Delete failed');
      });
    });
  }

  // 11. Lot 4F: Menus Builder, Drag & Drop Widgets, Bylines, Comments Moderation & Users Slide-Over Pro
  // 11a. Menus Builder Pro (Lot 4F + Lot 8B: Internal/Custom Link Type, Collapse All, Duplicate, Reorder)
  const menuRoot = document.getElementById('menu-builder-root');
  if (menuRoot) {
    const menuLocation = menuRoot.getAttribute('data-location') || 'primary';
    const menuLang = menuRoot.getAttribute('data-lang') || 'en';
    const listEl = document.getElementById('menu-items-list');
    const statusEl = document.getElementById('menu-save-status');
    const collapseAllBtn = document.getElementById('menu-collapse-all-btn');
    let allCollapsed = false;
    let menuItems = [];
    try {
      const parsed = JSON.parse(menuRoot.getAttribute('data-items') || '[]');
      if (Array.isArray(parsed)) menuItems = parsed;
    } catch {}

    const internalCatalog = Array.from(menuRoot.querySelectorAll('.menu-quick-add')).map((b) => ({
      label: b.getAttribute('data-label') || '',
      url: b.getAttribute('data-url') || '',
    })).filter((x) => x.label && x.url);

    const renderMenuItems = () => {
      if (!listEl) return;
      listEl.textContent = '';
      if (!menuItems.length) {
        const empty = document.createElement('div');
        empty.style.color = 'var(--vp-muted)';
        empty.style.fontSize = '13px';
        empty.textContent = 'No menu items yet. Add one from the left panel.';
        listEl.appendChild(empty);
        return;
      }
      menuItems.forEach((item, idx) => {
        if (!item.link_type) {
          item.link_type = internalCatalog.some((c) => c.url === item.url) ? 'internal' : 'custom';
        }
        const row = document.createElement('div');
        row.className = 'widget-slot menu-item-row' + (item._collapsed ? ' is-collapsed' : '');
        row.style.flexDirection = 'column';
        row.style.alignItems = 'stretch';
        row.style.gap = '0.45rem';

        const head = document.createElement('div');
        head.style.display = 'flex';
        head.style.gap = '0.35rem';
        head.style.alignItems = 'center';
        head.style.justifyContent = 'space-between';

        const summaryLbl = document.createElement('strong');
        summaryLbl.style.fontSize = '0.84rem';
        summaryLbl.style.flex = '1';
        summaryLbl.style.overflow = 'hidden';
        summaryLbl.style.textOverflow = 'ellipsis';
        summaryLbl.style.whiteSpace = 'nowrap';
        summaryLbl.textContent = item.label || item.url || `Item #${idx + 1}`;

        const acts = document.createElement('div');
        acts.style.display = 'inline-flex';
        acts.style.gap = '0.25rem';
        acts.style.alignItems = 'center';

        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'btn btn-sm menu-row-up';
        upBtn.textContent = '↑';
        upBtn.disabled = idx === 0;
        upBtn.addEventListener('click', () => {
          if (idx > 0) {
            const tmp = menuItems[idx - 1];
            menuItems[idx - 1] = menuItems[idx];
            menuItems[idx] = tmp;
            renderMenuItems();
          }
        });

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'btn btn-sm menu-row-down';
        downBtn.textContent = '↓';
        downBtn.disabled = idx === menuItems.length - 1;
        downBtn.addEventListener('click', () => {
          if (idx < menuItems.length - 1) {
            const tmp = menuItems[idx + 1];
            menuItems[idx + 1] = menuItems[idx];
            menuItems[idx] = tmp;
            renderMenuItems();
          }
        });

        const dupBtn = document.createElement('button');
        dupBtn.type = 'button';
        dupBtn.className = 'btn btn-sm menu-row-dup';
        dupBtn.textContent = '⧉';
        dupBtn.setAttribute('data-tip', 'Duplicate item');
        dupBtn.addEventListener('click', () => {
          menuItems.splice(idx + 1, 0, {
            label: String(item.label || ''),
            url: String(item.url || ''),
            target: item.target || '',
            link_type: item.link_type || 'custom',
          });
          renderMenuItems();
        });

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'btn btn-sm menu-row-toggle';
        toggleBtn.textContent = item._collapsed ? '▸' : '▾';
        toggleBtn.setAttribute('data-tip', 'Collapse / Expand');
        toggleBtn.addEventListener('click', () => {
          item._collapsed = !item._collapsed;
          renderMenuItems();
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-sm btn-danger menu-row-remove';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => {
          menuItems.splice(idx, 1);
          renderMenuItems();
        });

        acts.append(upBtn, downBtn, dupBtn, toggleBtn, delBtn);
        head.append(summaryLbl, acts);
        row.appendChild(head);

        const body = document.createElement('div');
        body.className = 'menu-row-body';
        body.style.display = item._collapsed ? 'none' : 'flex';
        body.style.flexDirection = 'column';
        body.style.gap = '0.45rem';

        const top = document.createElement('div');
        top.style.display = 'flex';
        top.style.gap = '0.4rem';
        top.style.alignItems = 'center';
        top.style.flexWrap = 'wrap';

        const typeSel = document.createElement('select');
        typeSel.className = 'menu-link-type';
        typeSel.style.width = 'auto';
        const optCustom = document.createElement('option');
        optCustom.value = 'custom';
        optCustom.textContent = 'Custom URL';
        const optInt = document.createElement('option');
        optInt.value = 'internal';
        optInt.textContent = 'Internal Page';
        typeSel.append(optCustom, optInt);
        typeSel.value = item.link_type === 'internal' && internalCatalog.length ? 'internal' : 'custom';

        const lblInput = document.createElement('input');
        lblInput.type = 'text';
        lblInput.value = String(item.label || '');
        lblInput.placeholder = 'Label';
        lblInput.style.flex = '1';
        lblInput.style.minWidth = '120px';
        lblInput.addEventListener('input', () => {
          item.label = lblInput.value;
          summaryLbl.textContent = item.label || item.url || `Item #${idx + 1}`;
        });

        const urlInput = document.createElement('input');
        urlInput.type = 'text';
        urlInput.value = String(item.url || '');
        urlInput.placeholder = '/en/page or https://...';
        urlInput.style.flex = '1.3';
        urlInput.style.minWidth = '150px';
        urlInput.addEventListener('input', () => { item.url = urlInput.value; });

        const intSel = document.createElement('select');
        intSel.className = 'menu-internal-select';
        intSel.style.flex = '1.3';
        intSel.style.minWidth = '150px';
        const blankOpt = document.createElement('option');
        blankOpt.value = '';
        blankOpt.textContent = '— Choose internal page/category —';
        intSel.appendChild(blankOpt);
        internalCatalog.forEach((cat) => {
          const o = document.createElement('option');
          o.value = cat.url;
          o.dataset.label = cat.label;
          o.textContent = `${cat.label} (${cat.url})`;
          if (item.url === cat.url) o.selected = true;
          intSel.appendChild(o);
        });
        intSel.addEventListener('change', () => {
          const opt = intSel.selectedOptions[0];
          if (opt && opt.value) {
            item.url = opt.value;
            urlInput.value = opt.value;
            if (!lblInput.value.trim() && opt.dataset.label) {
              item.label = opt.dataset.label;
              lblInput.value = opt.dataset.label;
              summaryLbl.textContent = opt.dataset.label;
            }
          }
        });

        const syncLinkTypeVis = () => {
          const isInt = typeSel.value === 'internal' && internalCatalog.length > 0;
          item.link_type = isInt ? 'internal' : 'custom';
          intSel.style.display = isInt ? 'block' : 'none';
          urlInput.style.display = isInt ? 'none' : 'block';
        };
        typeSel.addEventListener('change', syncLinkTypeVis);
        syncLinkTypeVis();

        top.append(typeSel, lblInput, urlInput, intSel);

        const bot = document.createElement('label');
        bot.style.display = 'inline-flex';
        bot.style.alignItems = 'center';
        bot.style.gap = '0.35rem';
        bot.style.fontSize = '11.5px';
        bot.style.color = 'var(--vp-muted)';
        const blankChk = document.createElement('input');
        blankChk.type = 'checkbox';
        blankChk.style.width = 'auto';
        blankChk.checked = item.target === '_blank';
        blankChk.addEventListener('change', () => { item.target = blankChk.checked ? '_blank' : ''; });
        bot.appendChild(blankChk);
        bot.appendChild(document.createTextNode('Open in new tab'));

        body.append(top, bot);
        row.appendChild(body);
        listEl.appendChild(row);
      });
    };

    collapseAllBtn?.addEventListener('click', () => {
      allCollapsed = !allCollapsed;
      menuItems.forEach((it) => { it._collapsed = allCollapsed; });
      if (collapseAllBtn) collapseAllBtn.textContent = allCollapsed ? 'Expand All' : 'Collapse All';
      renderMenuItems();
    });

    renderMenuItems();

    document.getElementById('menu-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const lEl = document.getElementById('mi-label');
      const uEl = document.getElementById('mi-url');
      const bEl = document.getElementById('mi-blank');
      const label = (lEl?.value || '').trim();
      const url = (uEl?.value || '').trim();
      if (!label || !url) return;
      menuItems.push({ label, url, target: bEl?.checked ? '_blank' : '', link_type: 'custom' });
      if (lEl) lEl.value = '';
      if (uEl) uEl.value = '';
      if (bEl) bEl.checked = false;
      renderMenuItems();
    });

    document.querySelectorAll('.menu-quick-add').forEach((btn) => {
      btn.addEventListener('click', () => {
        const label = btn.getAttribute('data-label') || '';
        const url = btn.getAttribute('data-url') || '';
        if (!label || !url) return;
        menuItems.push({ label, url, target: '', link_type: 'internal' });
        renderMenuItems();
      });
    });

    document.getElementById('menu-save-btn')?.addEventListener('click', async () => {
      if (statusEl) statusEl.textContent = 'Saving...';
      try {
        const cleanItems = menuItems.map(({ label, url, target, link_type }) => ({
          label: String(label || ''),
          url: String(url || ''),
          target: target === '_blank' ? '_blank' : '',
          link_type: link_type === 'internal' ? 'internal' : 'custom',
        }));
        const res = await fetch('/api/admin/menus/save', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ location: menuLocation, lang: menuLang, items: cleanItems }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          if (statusEl) statusEl.textContent = 'Saved ✓';
          toast('Menu saved ✓');
        } else {
          if (statusEl) statusEl.textContent = json.error || 'Error';
          toast(json.error || 'Error');
        }
      } catch {
        if (statusEl) statusEl.textContent = 'Network error';
      }
    });
  }

  // 11b. Drag & Drop Widgets Board
  const widgetsBoard = document.getElementById('widgets-board');
  if (widgetsBoard) {
    const WIDGET_LABELS = {
      content: 'Content Block',
      menu: 'Menu',
      recent_posts: 'Recent Posts',
      categories: 'Categories',
      tags: 'Tags',
      search: 'Search',
      archives: 'Archives',
    };

    document.querySelectorAll('.widget-palette-item').forEach((item) => {
      item.addEventListener('dragstart', (e) => {
        const wType = item.getAttribute('data-widget-type') || 'content';
        const wLabel = item.getAttribute('data-widget-label') || (Object.hasOwn(WIDGET_LABELS, wType) ? WIDGET_LABELS[wType] : wType);
        e.dataTransfer?.setData('text/x-vyplo-widget', `${wType}|${wLabel}`);
      });
    });

    document.querySelectorAll('.widget-area-card').forEach((card) => {
      const areaId = Number(card.getAttribute('data-area-id') || 0);
      const slotsList = card.querySelector('.wid-slots-list');
      const areaStatus = card.querySelector('.wid-area-status');
      const quickAddSel = card.querySelector('.wid-quick-add-sel');
      let widgets = [];
      try {
        const parsed = JSON.parse(card.getAttribute('data-widgets') || '[]');
        if (Array.isArray(parsed)) widgets = parsed;
      } catch {}

      const addWidgetOfType = (wType, wLabel) => {
        if (!Object.hasOwn(WIDGET_LABELS, wType)) return;
        const w = { type: wType, title: wLabel || WIDGET_LABELS[wType] };
        if (wType === 'content') w.content = '<p>Custom content block.</p>';
        if (wType === 'menu') w.location = 'primary';
        if (wType === 'recent_posts') w.limit = 5;
        widgets.push(w);
        renderAreaSlots();
      };

      const renderAreaSlots = () => {
        if (!slotsList) return;
        slotsList.textContent = '';
        if (!widgets.length) {
          const empty = document.createElement('div');
          empty.style.fontSize = '12.5px';
          empty.style.color = 'var(--vp-muted)';
          empty.style.padding = '0.5rem 0';
          empty.textContent = 'Drop widgets here or use "+ Add Widget..." above.';
          slotsList.appendChild(empty);
          return;
        }
        widgets.forEach((w, idx) => {
          const slot = document.createElement('div');
          slot.className = 'widget-slot';
          slot.style.flexDirection = 'column';
          slot.style.alignItems = 'stretch';
          slot.style.gap = '0.4rem';

          const header = document.createElement('div');
          header.style.display = 'flex';
          header.style.gap = '0.4rem';
          header.style.alignItems = 'center';

          const badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = String(w.type || 'content');

          const titleIn = document.createElement('input');
          titleIn.type = 'text';
          titleIn.value = String(w.title || '');
          titleIn.placeholder = 'Widget title';
          titleIn.style.flex = '1';
          titleIn.addEventListener('input', () => { w.title = titleIn.value; });

          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'btn btn-sm';
          upBtn.textContent = '↑';
          upBtn.disabled = idx === 0;
          upBtn.addEventListener('click', () => {
            if (idx > 0 && idx < widgets.length) {
              const tmp = widgets[idx - 1];
              widgets[idx - 1] = widgets[idx];
              widgets[idx] = tmp;
              renderAreaSlots();
            }
          });

          const downBtn = document.createElement('button');
          downBtn.type = 'button';
          downBtn.className = 'btn btn-sm';
          downBtn.textContent = '↓';
          downBtn.disabled = idx === widgets.length - 1;
          downBtn.addEventListener('click', () => {
            if (idx >= 0 && idx < widgets.length - 1) {
              const tmp = widgets[idx + 1];
              widgets[idx + 1] = widgets[idx];
              widgets[idx] = tmp;
              renderAreaSlots();
            }
          });

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-sm btn-danger';
          delBtn.textContent = '✕';
          delBtn.addEventListener('click', () => {
            if (idx >= 0 && idx < widgets.length) {
              widgets.splice(idx, 1);
              renderAreaSlots();
            }
          });

          header.appendChild(badge);
          header.appendChild(titleIn);
          header.appendChild(upBtn);
          header.appendChild(downBtn);
          header.appendChild(delBtn);
          slot.appendChild(header);

          if (w.type === 'content') {
            const ta = document.createElement('textarea');
            ta.rows = 2;
            ta.value = String(w.content || '');
            ta.placeholder = 'HTML content...';
            ta.style.fontFamily = 'monospace';
            ta.style.fontSize = '12px';
            ta.addEventListener('input', () => { w.content = ta.value; });
            slot.appendChild(ta);
          } else if (w.type === 'menu') {
            const sel = document.createElement('select');
            sel.style.width = 'auto';
            ['primary', 'footer', 'social'].forEach((loc) => {
              const opt = document.createElement('option');
              opt.value = loc;
              opt.textContent = 'Menu: ' + loc;
              if ((w.location || 'primary') === loc) opt.selected = true;
              sel.appendChild(opt);
            });
            sel.addEventListener('change', () => { w.location = sel.value; });
            slot.appendChild(sel);
          } else if (w.type === 'recent_posts') {
            const lim = document.createElement('input');
            lim.type = 'number';
            lim.min = '1';
            lim.max = '20';
            lim.value = String(w.limit || 5);
            lim.style.width = '90px';
            lim.addEventListener('input', () => { w.limit = Math.min(20, Math.max(1, Number(lim.value) || 5)); });
            slot.appendChild(lim);
          }

          slotsList.appendChild(slot);
        });
      };

      renderAreaSlots();

      card.addEventListener('dragover', (e) => {
        if (!e.dataTransfer?.types?.includes('text/x-vyplo-widget')) return;
        e.preventDefault();
        card.classList.add('dragover');
      });
      card.addEventListener('dragleave', () => card.classList.remove('dragover'));
      card.addEventListener('drop', (e) => {
        if (!e.dataTransfer?.types?.includes('text/x-vyplo-widget')) return;
        e.preventDefault();
        card.classList.remove('dragover');
        const raw = e.dataTransfer?.getData('text/x-vyplo-widget') || '';
        const [wType, wLabel] = raw.split('|');
        if (wType && Object.hasOwn(WIDGET_LABELS, wType)) addWidgetOfType(wType, wLabel);
      });

      quickAddSel?.addEventListener('change', () => {
        const val = quickAddSel.value;
        if (!val || !Object.hasOwn(WIDGET_LABELS, val)) return;
        addWidgetOfType(val, WIDGET_LABELS[val]);
        quickAddSel.value = '';
      });

      card.querySelector('.wid-area-save-btn')?.addEventListener('click', async () => {
        if (areaStatus) areaStatus.textContent = 'Saving...';
        try {
          const res = await fetch('/api/admin/widgets/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ area_id: areaId, widgets }),
          });
          const json = await res.json();
          if (res.ok && json.ok) {
            if (areaStatus) areaStatus.textContent = 'Saved ✓';
            toast('Widget area saved ✓');
          } else if (areaStatus) {
            areaStatus.textContent = json.error || 'Error';
          }
        } catch {
          if (areaStatus) areaStatus.textContent = 'Network error';
        }
      });

      card.querySelector('.wid-area-del-btn')?.addEventListener('click', async () => {
        if (!confirm('Delete this widget area permanently?')) return;
        const res = await fetch('/api/admin/widgets/area/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: areaId }),
        });
        if (res.ok) window.location.reload();
        else toast('Delete failed');
      });
    });

    const widAreaModal = document.getElementById('widget-area-modal');
    if (widAreaModal) {
      document.getElementById('open-add-area-btn')?.addEventListener('click', () => {
        document.getElementById('wa-name').value = '';
        document.getElementById('wa-slug').value = '';
        document.getElementById('wa-desc').value = '';
        document.getElementById('wa-status').textContent = '';
        widAreaModal.classList.add('open');
        document.getElementById('wa-name')?.focus();
      });
      document.getElementById('close-widget-area-modal')?.addEventListener('click', () => widAreaModal.classList.remove('open'));
      widAreaModal.addEventListener('click', (e) => { if (e.target === widAreaModal) widAreaModal.classList.remove('open'); });
      document.getElementById('widget-area-create-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const st = document.getElementById('wa-status');
        if (st) st.textContent = 'Saving...';
        try {
          const res = await fetch('/api/admin/widgets/area/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              name: document.getElementById('wa-name')?.value || '',
              slug: document.getElementById('wa-slug')?.value || '',
              description: document.getElementById('wa-desc')?.value || '',
            }),
          });
          const json = await res.json();
          if (res.ok && json.ok) {
            toast('Widget area created ✓');
            window.location.reload();
          } else if (st) {
            st.textContent = json.error || 'Error';
          }
        } catch {
          if (st) st.textContent = 'Network error';
        }
      });
    }
  }

  // 11c. Bylines CRUD
  const bylineModal = document.getElementById('byline-modal');
  if (bylineModal) {
    const openBylineModal = (b = null) => {
      document.getElementById('bm-id').value = b?.id || '';
      document.getElementById('bm-name').value = b?.name || '';
      document.getElementById('bm-slug').value = b?.slug || '';
      document.getElementById('bm-type').value = b?.byline_type || 'guest';
      document.getElementById('bm-user').value = b?.user_id || '';
      document.getElementById('bm-website').value = b?.website || '';
      document.getElementById('bm-avatar').value = b?.avatar_url || '';
      document.getElementById('bm-bio').value = b?.bio || '';
      document.getElementById('bm-status').textContent = '';
      const titleEl = document.getElementById('byl-modal-title');
      if (titleEl) titleEl.textContent = b ? `Edit Byline: ${b.name}` : 'New Byline';
      bylineModal.classList.add('open');
      document.getElementById('bm-name')?.focus();
    };
    document.getElementById('open-new-byline-btn')?.addEventListener('click', () => openBylineModal(null));
    document.querySelectorAll('.byl-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        try {
          openBylineModal(JSON.parse(btn.getAttribute('data-byline') || '{}'));
        } catch {}
      });
    });
    document.getElementById('close-byline-modal')?.addEventListener('click', () => bylineModal.classList.remove('open'));
    bylineModal.addEventListener('click', (e) => { if (e.target === bylineModal) bylineModal.classList.remove('open'); });
    document.getElementById('byline-save-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const st = document.getElementById('bm-status');
      if (st) st.textContent = 'Saving...';
      try {
        const rawId = document.getElementById('bm-id')?.value || '';
        const rawUser = document.getElementById('bm-user')?.value || '';
        const res = await fetch('/api/admin/bylines/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            id: rawId ? Number(rawId) : null,
            name: document.getElementById('bm-name')?.value || '',
            slug: document.getElementById('bm-slug')?.value || '',
            byline_type: document.getElementById('bm-type')?.value || 'guest',
            user_id: rawUser ? Number(rawUser) : null,
            website: document.getElementById('bm-website')?.value || '',
            avatar_url: document.getElementById('bm-avatar')?.value || '',
            bio: document.getElementById('bm-bio')?.value || '',
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Byline saved ✓');
          window.location.reload();
        } else if (st) {
          st.textContent = json.error || 'Error';
        }
      } catch {
        if (st) st.textContent = 'Network error';
      }
    });
    document.querySelectorAll('.byl-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this byline permanently?')) return;
        const res = await fetch('/api/admin/bylines/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: Number(btn.getAttribute('data-id') || 0) }),
        });
        if (res.ok) window.location.reload();
        else toast('Delete failed');
      });
    });
  }

  // 11d. Comments Moderation
  document.querySelectorAll('.com-mod-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-id') || 0);
      const action = btn.getAttribute('data-act') || '';
      if (!id || !action) return;
      if (action === 'delete' && !confirm('Delete this comment permanently?')) return;
      const res = await fetch('/api/admin/comments/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id, action }),
      });
      if (res.ok) window.location.reload();
      else toast('Action failed');
    });
  });

  // 11e. Users Invite Modal & Slide-Over Pro Drawer
  const inviteModal = document.getElementById('invite-user-modal');
  if (inviteModal) {
    document.getElementById('open-invite-user-btn')?.addEventListener('click', () => inviteModal.classList.add('open'));
    document.getElementById('close-invite-user-modal')?.addEventListener('click', () => inviteModal.classList.remove('open'));
    inviteModal.addEventListener('click', (e) => { if (e.target === inviteModal) inviteModal.classList.remove('open'); });
  }

  const userDrawer = document.getElementById('user-drawer-backdrop');
  if (userDrawer) {
    let activeDrawerUser = null;
    const toggleBtn = document.getElementById('ud-toggle-btn');
    const initialsOf = (name) => {
      const parts = String(name || 'U').trim().split(/\s+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
      return String(name || 'U').slice(0, 2).toUpperCase();
    };

    document.querySelectorAll('.user-row-trigger').forEach((row) => {
      row.addEventListener('click', () => {
        let u = null;
        try {
          u = JSON.parse(row.getAttribute('data-user') || '{}');
        } catch {}
        if (!u || !u.id) return;
        activeDrawerUser = u;
        const isActive = u.is_active !== 0;
        document.getElementById('ud-avatar').textContent = initialsOf(u.display_name || u.username);
        document.getElementById('ud-head-name').textContent = u.display_name || u.username;
        document.getElementById('ud-head-sub').textContent = `${u.email} · @${u.username}`;
        document.getElementById('ud-id').value = String(u.id);
        document.getElementById('ud-display-name').value = u.display_name || '';
        document.getElementById('ud-email').value = u.email || '';
        document.getElementById('ud-role').value = u.role || 'author';
        document.getElementById('ud-new-pw').value = '';
        const stBadge = document.getElementById('ud-status-badge');
        if (stBadge) {
          stBadge.textContent = isActive ? 'Active' : 'Disabled';
          stBadge.className = 'badge ' + (isActive ? 'badge-ok' : 'badge-warn');
        }
        document.getElementById('ud-created').textContent = u.created_at || '—';
        document.getElementById('ud-last-login').textContent = u.last_login || 'Never';
        document.getElementById('ud-tokens').textContent = String(u.token_count ?? 0);
        document.getElementById('ud-status-msg').textContent = '';

        if (toggleBtn) {
          toggleBtn.style.display = u.is_self ? 'none' : 'inline-flex';
          toggleBtn.textContent = isActive ? 'Disable' : 'Enable';
          toggleBtn.className = isActive ? 'btn btn-danger' : 'btn btn-primary';
        }
        userDrawer.classList.add('open');
      });
    });

    document.getElementById('close-user-drawer')?.addEventListener('click', () => userDrawer.classList.remove('open'));
    userDrawer.addEventListener('click', (e) => { if (e.target === userDrawer) userDrawer.classList.remove('open'); });

    document.getElementById('user-drawer-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msgEl = document.getElementById('ud-status-msg');
      if (msgEl) msgEl.textContent = 'Saving...';
      try {
        const res = await fetch('/api/admin/users/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            id: Number(document.getElementById('ud-id')?.value || 0),
            display_name: document.getElementById('ud-display-name')?.value || '',
            email: document.getElementById('ud-email')?.value || '',
            role: document.getElementById('ud-role')?.value || 'author',
            new_password: document.getElementById('ud-new-pw')?.value || '',
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('User updated ✓');
          window.location.reload();
        } else if (msgEl) {
          msgEl.textContent = json.error || 'Error';
        }
      } catch {
        if (msgEl) msgEl.textContent = 'Network error';
      }
    });

    toggleBtn?.addEventListener('click', async () => {
      if (!activeDrawerUser || activeDrawerUser.is_self) return;
      const isActive = activeDrawerUser.is_active !== 0;
      const promptMsg = isActive
        ? `Disable ${activeDrawerUser.display_name || activeDrawerUser.username} and revoke all active sessions?`
        : `Re-enable ${activeDrawerUser.display_name || activeDrawerUser.username}?`;
      if (!confirm(promptMsg)) return;
      const msgEl = document.getElementById('ud-status-msg');
      try {
        const res = await fetch('/api/admin/users/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: Number(activeDrawerUser.id) }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast(isActive ? 'User disabled ✓' : 'User enabled ✓');
          window.location.reload();
        } else if (msgEl) {
          msgEl.textContent = json.error || 'Error';
        }
      } catch {
        if (msgEl) msgEl.textContent = 'Network error';
      }
    });
  }

  // 12. Lot 4G: Custom Content Types Builder, Dynamic Collection Items & WXR/Backup Transfer
  // 12a. Content Types Schema Builder
  const ctModal = document.getElementById('content-type-modal');
  if (ctModal) {
    const FIELD_TYPES = ['text', 'textarea', 'richtext', 'number', 'url', 'email', 'date', 'boolean', 'select', 'relation', 'repeater', 'tags', 'json'];
    const fieldsListEl = document.getElementById('ct-fields-list');
    let ctFields = [];

    const renderCtFields = () => {
      if (!fieldsListEl) return;
      fieldsListEl.textContent = '';
      if (!ctFields.length) {
        const empty = document.createElement('div');
        empty.style.fontSize = '12px';
        empty.style.color = 'var(--vp-muted)';
        empty.textContent = 'No custom fields yet. Click "+ Add Field" above.';
        fieldsListEl.appendChild(empty);
        return;
      }
      ctFields.forEach((f, idx) => {
        const box = document.createElement('div');
        box.className = 'widget-slot';
        box.style.flexDirection = 'column';
        box.style.alignItems = 'stretch';
        box.style.gap = '0.4rem';

        const row1 = document.createElement('div');
        row1.style.display = 'flex';
        row1.style.gap = '0.4rem';
        row1.style.alignItems = 'center';

        const lblIn = document.createElement('input');
        lblIn.type = 'text';
        lblIn.placeholder = 'Field label (e.g. Client)';
        lblIn.value = String(f.label || '');
        lblIn.style.flex = '1.2';
        lblIn.addEventListener('input', () => {
          f.label = lblIn.value;
          if (!f._keyTouched) {
            f.key = lblIn.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
            keyIn.value = f.key;
          }
        });

        const keyIn = document.createElement('input');
        keyIn.type = 'text';
        keyIn.placeholder = 'field_key';
        keyIn.value = String(f.key || '');
        keyIn.style.flex = '1';
        keyIn.style.fontFamily = 'monospace';
        keyIn.addEventListener('input', () => {
          f._keyTouched = true;
          f.key = keyIn.value;
        });

        const typeSel = document.createElement('select');
        typeSel.style.width = 'auto';
        FIELD_TYPES.forEach((ft) => {
          const opt = document.createElement('option');
          opt.value = ft;
          opt.textContent = ft;
          if ((f.type || 'text') === ft) opt.selected = true;
          typeSel.appendChild(opt);
        });
        typeSel.addEventListener('change', () => {
          f.type = typeSel.value;
          renderCtFields();
        });

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn btn-sm btn-danger';
        rmBtn.textContent = '✕';
        rmBtn.addEventListener('click', () => {
          ctFields.splice(idx, 1);
          renderCtFields();
        });

        row1.appendChild(lblIn);
        row1.appendChild(keyIn);
        row1.appendChild(typeSel);
        row1.appendChild(rmBtn);
        box.appendChild(row1);

        const row2 = document.createElement('div');
        row2.style.display = 'flex';
        row2.style.gap = '0.6rem';
        row2.style.alignItems = 'center';

        const reqLbl = document.createElement('label');
        reqLbl.style.display = 'inline-flex';
        reqLbl.style.alignItems = 'center';
        reqLbl.style.gap = '0.35rem';
        reqLbl.style.fontSize = '11.5px';
        const reqChk = document.createElement('input');
        reqChk.type = 'checkbox';
        reqChk.style.width = 'auto';
        reqChk.checked = Boolean(f.required);
        reqChk.addEventListener('change', () => { f.required = reqChk.checked; });
        reqLbl.appendChild(reqChk);
        reqLbl.appendChild(document.createTextNode('Required'));
        row2.appendChild(reqLbl);

        if (f.type === 'select') {
          const optsIn = document.createElement('input');
          optsIn.type = 'text';
          optsIn.placeholder = 'Options (comma-separated, e.g. Free, Pro, Enterprise)';
          optsIn.value = Array.isArray(f.options) ? f.options.join(', ') : String(f.options || '');
          optsIn.style.flex = '1';
          optsIn.addEventListener('input', () => {
            f.options = optsIn.value.split(',').map((s) => s.trim()).filter(Boolean);
          });
          row2.appendChild(optsIn);
        } else if (f.type === 'relation') {
          const tgtIn = document.createElement('input');
          tgtIn.type = 'text';
          tgtIn.placeholder = 'Target (posts, pages, users, or collection slug)';
          tgtIn.value = String(f.relation_target || 'posts');
          tgtIn.style.flex = '1';
          tgtIn.addEventListener('input', () => { f.relation_target = tgtIn.value.trim().toLowerCase(); });
          const mulLbl = document.createElement('label');
          mulLbl.style.cssText = 'display:inline-flex;align-items:center;gap:0.3rem;font-size:11.5px;margin:0;';
          const mulChk = document.createElement('input');
          mulChk.type = 'checkbox';
          mulChk.style.width = 'auto';
          mulChk.checked = Boolean(f.multiple);
          mulChk.addEventListener('change', () => { f.multiple = mulChk.checked; });
          mulLbl.append(mulChk, document.createTextNode('Multiple'));
          row2.append(tgtIn, mulLbl);
        } else if (f.type === 'repeater') {
          const subIn = document.createElement('input');
          subIn.type = 'text';
          subIn.placeholder = 'Subfields (comma-separated, e.g. ingredient, amount)';
          subIn.value = Array.isArray(f.subfields) ? f.subfields.join(', ') : 'label, value';
          subIn.style.flex = '1';
          subIn.addEventListener('input', () => {
            f.subfields = subIn.value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
          });
          row2.appendChild(subIn);
        }

        box.appendChild(row2);
        fieldsListEl.appendChild(box);
      });
    };

    const openCtModal = (ct = null) => {
      document.getElementById('ctm-id').value = ct?.id || '';
      document.getElementById('ctm-name').value = ct?.name || '';
      document.getElementById('ctm-singular').value = ct?.singular_name || '';
      document.getElementById('ctm-slug').value = ct?.slug || '';
      document.getElementById('ctm-desc').value = ct?.description || '';
      document.getElementById('ctm-public').checked = ct ? Boolean(ct.public_archive) : true;
      document.getElementById('ctm-status').textContent = '';
      ctFields = Array.isArray(ct?.fields)
        ? ct.fields.map((f) => ({ ...f, _keyTouched: true }))
        : [];
      const titleEl = document.getElementById('ct-modal-title');
      if (titleEl) titleEl.textContent = ct?.id ? `Edit Content Type: ${ct.name}` : 'New Content Type';
      renderCtFields();
      ctModal.classList.add('open');
      document.getElementById('ctm-name')?.focus();
    };

    document.getElementById('open-new-ct-btn')?.addEventListener('click', () => openCtModal(null));
    document.getElementById('close-ct-modal')?.addEventListener('click', () => ctModal.classList.remove('open'));
    ctModal.addEventListener('click', (e) => { if (e.target === ctModal) ctModal.classList.remove('open'); });

    document.querySelectorAll('.ct-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        try { openCtModal(JSON.parse(btn.getAttribute('data-ct') || '{}')); } catch {}
      });
    });

    document.querySelectorAll('.ct-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        try {
          const p = JSON.parse(btn.getAttribute('data-preset') || '{}');
          document.getElementById('ctm-name').value = p.name || '';
          document.getElementById('ctm-singular').value = p.singular_name || '';
          document.getElementById('ctm-slug').value = p.slug || '';
          document.getElementById('ctm-desc').value = p.description || '';
          document.getElementById('ctm-public').checked = p.public_archive !== 0;
          ctFields = Array.isArray(p.fields) ? p.fields.map((f) => ({ ...f, _keyTouched: true })) : [];
          renderCtFields();
        } catch {}
      });
    });

    document.getElementById('ct-add-field-btn')?.addEventListener('click', () => {
      ctFields.push({ key: '', label: '', type: 'text', required: false, options: [] });
      renderCtFields();
    });

    document.getElementById('ct-save-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const st = document.getElementById('ctm-status');
      if (st) st.textContent = 'Saving...';
      try {
        const rawId = document.getElementById('ctm-id')?.value || '';
        const res = await fetch('/api/admin/content-types/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            id: rawId ? Number(rawId) : null,
            name: document.getElementById('ctm-name')?.value || '',
            singular_name: document.getElementById('ctm-singular')?.value || '',
            slug: document.getElementById('ctm-slug')?.value || '',
            description: document.getElementById('ctm-desc')?.value || '',
            public_archive: Boolean(document.getElementById('ctm-public')?.checked),
            fields: ctFields.map(({ _keyTouched, ...rest }) => rest),
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Content type saved ✓');
          window.location.reload();
        } else if (st) {
          st.textContent = json.error || 'Error';
        }
      } catch {
        if (st) st.textContent = 'Network error';
      }
    });

    document.querySelectorAll('.ct-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this content type and ALL its entries permanently?')) return;
        const res = await fetch('/api/admin/content-types/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: Number(btn.getAttribute('data-id') || 0) }),
        });
        if (res.ok) window.location.reload();
        else toast('Delete failed');
      });
    });
  }

  // 12b. Dynamic Collection Items Editor
  const colItemModal = document.getElementById('col-item-modal');
  if (colItemModal) {
    const typeId = Number(colItemModal.getAttribute('data-type-id') || 0);
    const dynHost = document.getElementById('cim-dynamic-fields');
    let schemaFields = [];
    try {
      const parsed = JSON.parse(colItemModal.getAttribute('data-fields') || '[]');
      if (Array.isArray(parsed)) schemaFields = parsed;
    } catch {}

    const renderDynamicInputs = (itemData = {}) => {
      if (!dynHost) return;
      dynHost.textContent = '';
      schemaFields.forEach((f) => {
        const wrap = document.createElement('div');
        wrap.className = 'form-row';
        const val = Object.hasOwn(itemData, f.key) ? itemData[f.key] : '';

        if (f.type === 'boolean') {
          const lbl = document.createElement('label');
          lbl.style.display = 'inline-flex';
          lbl.style.alignItems = 'center';
          lbl.style.gap = '0.45rem';
          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.style.width = 'auto';
          chk.setAttribute('data-cf-key', f.key);
          chk.setAttribute('data-cf-type', 'boolean');
          chk.checked = Boolean(val);
          lbl.appendChild(chk);
          lbl.appendChild(document.createTextNode(String(f.label || f.key)));
          wrap.appendChild(lbl);
          dynHost.appendChild(wrap);
          return;
        }

        const lbl = document.createElement('label');
        lbl.textContent = String(f.label || f.key) + (f.required ? ' *' : '');
        wrap.appendChild(lbl);

        if (f.type === 'textarea' || f.type === 'richtext' || f.type === 'repeater' || f.type === 'json') {
          const ta = document.createElement('textarea');
          ta.rows = f.type === 'richtext' || f.type === 'repeater' ? 5 : 3;
          ta.value =
            f.type === 'repeater' || f.type === 'json'
              ? (val && typeof val === 'object' ? JSON.stringify(val, null, 2) : String(val ?? ''))
              : String(val ?? '');
          if (f.type === 'repeater') {
            const subs = Array.isArray(f.subfields) && f.subfields.length ? f.subfields : ['label', 'value'];
            const sample = Object.fromEntries(subs.map((k) => [k, '']));
            ta.placeholder = JSON.stringify([sample], null, 2);
          } else if (f.type === 'json') {
            ta.placeholder = '{"key": "value"}';
          }
          if (f.required) ta.required = true;
          if (f.type !== 'textarea') ta.style.fontFamily = 'monospace';
          ta.setAttribute('data-cf-key', f.key);
          ta.setAttribute('data-cf-type', f.type);
          wrap.appendChild(ta);
        } else if (f.type === 'select') {
          const sel = document.createElement('select');
          sel.setAttribute('data-cf-key', f.key);
          sel.setAttribute('data-cf-type', 'select');
          if (!f.required) {
            const emptyOpt = document.createElement('option');
            emptyOpt.value = '';
            emptyOpt.textContent = '— Select —';
            sel.appendChild(emptyOpt);
          }
          (Array.isArray(f.options) ? f.options : []).forEach((optVal) => {
            const opt = document.createElement('option');
            opt.value = optVal;
            opt.textContent = optVal;
            if (String(val) === String(optVal)) opt.selected = true;
            sel.appendChild(opt);
          });
          wrap.appendChild(sel);
        } else {
          const inp = document.createElement('input');
          inp.type = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'email' ? 'email' : f.type === 'url' ? 'url' : 'text';
          if (f.type === 'number') inp.step = 'any';
          if (f.type === 'tags') inp.placeholder = 'tag-1, tag-2, tag-3';
          if (f.type === 'relation') inp.placeholder = f.multiple ? `IDs or slugs (${f.relation_target || 'posts'}), comma-separated` : `ID or slug (${f.relation_target || 'posts'})`;
          inp.value = Array.isArray(val) ? val.join(', ') : (val === null || val === undefined ? '' : String(val));
          if (f.required) inp.required = true;
          inp.setAttribute('data-cf-key', f.key);
          inp.setAttribute('data-cf-type', f.type);
          wrap.appendChild(inp);
        }
        dynHost.appendChild(wrap);
      });
    };

    const openColItemModal = (it = null) => {
      document.getElementById('cim-id').value = it?.id || '';
      document.getElementById('cim-title').value = it?.title || '';
      document.getElementById('cim-slug').value = it?.slug || '';
      document.getElementById('cim-status').value = it?.status || 'draft';
      document.getElementById('cim-status-msg').textContent = '';
      renderDynamicInputs(it?.data || {});
      colItemModal.classList.add('open');
      document.getElementById('cim-title')?.focus();
    };

    document.getElementById('open-new-col-item-btn')?.addEventListener('click', () => openColItemModal(null));
    document.getElementById('close-col-item-modal')?.addEventListener('click', () => colItemModal.classList.remove('open'));
    colItemModal.addEventListener('click', (e) => { if (e.target === colItemModal) colItemModal.classList.remove('open'); });

    document.querySelectorAll('.col-item-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        try { openColItemModal(JSON.parse(btn.getAttribute('data-item') || '{}')); } catch {}
      });
    });

    document.getElementById('col-item-save-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = document.getElementById('cim-status-msg');
      if (msg) msg.textContent = 'Saving...';
      const dataObj = {};
      dynHost?.querySelectorAll('[data-cf-key]').forEach((el) => {
        const k = el.getAttribute('data-cf-key');
        const t = el.getAttribute('data-cf-type');
        if (!k) return;
        dataObj[k] = t === 'boolean' ? Boolean(el.checked) : el.value;
      });
      try {
        const rawId = document.getElementById('cim-id')?.value || '';
        const res = await fetch('/api/admin/collections/item/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            id: rawId ? Number(rawId) : null,
            type_id: typeId,
            title: document.getElementById('cim-title')?.value || '',
            slug: document.getElementById('cim-slug')?.value || '',
            status: document.getElementById('cim-status')?.value || 'draft',
            data: dataObj,
          }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Entry saved ✓');
          window.location.reload();
        } else if (msg) {
          msg.textContent = json.error || 'Error';
        }
      } catch {
        if (msg) msg.textContent = 'Network error';
      }
    });

    document.querySelectorAll('.col-item-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this collection entry permanently?')) return;
        const res = await fetch('/api/admin/collections/item/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ id: Number(btn.getAttribute('data-id') || 0) }),
        });
        if (res.ok) window.location.reload();
        else toast('Delete failed');
      });
    });
  }

  // 12c. Lot 9A: Zero-SEO-Loss Multi-CMS Migration Hub (/admin/import) & Vyplo Backup Transfer
  async function parseImportJsonSafe(res) {
    const raw = await res.text();
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return { ok: false, error: `Server returned HTTP ${res.status}` };
    }
  }

  function setImportFormBusy(form, busy, extraBtns = []) {
    if (!form) return;
    const btns = new Set(form.querySelectorAll('button[type="submit"], button[id$="-preview-btn"], button[id$="-inspect-btn"], button[id$="-import-btn"]'));
    extraBtns.forEach((b) => { if (b) btns.add(b); });
    btns.forEach((btn) => { btn.disabled = Boolean(busy); });
  }

  function renderMigrationStatus(container, message, tone = 'muted') {
    if (!container) return;
    container.textContent = '';
    const box = document.createElement('div');
    if (tone === 'error') {
      box.className = 'vp-imp-error';
      box.style.padding = '0.72rem 0.9rem';
      box.style.borderRadius = '10px';
      box.style.background = 'rgba(239, 68, 68, 0.1)';
      box.style.border = '1px solid rgba(239, 68, 68, 0.35)';
      box.style.color = 'var(--vp-danger)';
      box.style.fontWeight = '500';
    } else {
      box.style.padding = '0.6rem 0.75rem';
      box.style.borderRadius = '8px';
      box.style.background = 'var(--vp-surface-2)';
      box.style.border = '1px solid var(--vp-border)';
      box.style.color = 'var(--vp-muted)';
    }
    box.textContent = String(message || '');
    container.appendChild(box);
  }

  function setMigrationStepActive(stepIndex) {
    const pills = document.querySelectorAll('.vp-imp-steps-track .vp-imp-step-pill');
    if (!pills.length) return;
    pills.forEach((pill, idx) => {
      pill.classList.toggle('active', idx === stepIndex);
    });
  }

  function renderMigrationReport(container, data, { isDryRun, label } = {}) {
    if (!container) return;
    container.textContent = '';
    if (!data || typeof data !== 'object') {
      renderMigrationStatus(container, 'Empty migration response.', 'error');
      return;
    }

    const effectiveDryRun = typeof isDryRun === 'boolean' ? isDryRun : Boolean(data.dryRun || data.dry_run);
    setMigrationStepActive(effectiveDryRun ? 1 : 2);
    const counts = data.counts || data.summary || {};
    const imp = data.imported && typeof data.imported === 'object' ? data.imported : {};
    const manifest = Array.isArray(data.manifest) ? data.manifest : [];
    const previewRows = manifest.length ? manifest : (Array.isArray(data.preview) ? data.preview : []);
    const slugConflicts = Array.isArray(data.slugConflicts) ? data.slugConflicts : [];

    const postsCount = effectiveDryRun
      ? Number(counts.posts ?? data.posts ?? data.importedPosts ?? 0)
      : Number(data.importedPosts ?? imp.posts ?? data.posts ?? counts.posts ?? 0);
    const pagesCount = effectiveDryRun
      ? Number(counts.pages ?? data.pages ?? data.importedPages ?? 0)
      : Number(data.importedPages ?? imp.pages ?? data.pages ?? counts.pages ?? 0);
    const seoPreserved = Number(data.seoPreserved ?? counts.seoFields ?? counts.withSeo ?? imp.seo ?? 0);
    const schemasPreserved = Number(data.schemasPreserved ?? counts.schemas ?? counts.withSchema ?? imp.schemas ?? 0);

    let derivedCats = 0;
    let derivedTags = 0;
    if (manifest.length) {
      const catSet = new Set();
      const tagSet = new Set();
      manifest.forEach((m) => {
        if (Array.isArray(m?.categories)) m.categories.forEach((c) => { if (c) catSet.add(String(c).toLowerCase()); });
        if (Array.isArray(m?.tags)) m.tags.forEach((tg) => { if (tg) tagSet.add(String(tg).toLowerCase()); });
      });
      derivedCats = catSet.size;
      derivedTags = tagSet.size;
    }
    const categoriesCount = effectiveDryRun
      ? Number(counts.categories ?? (data.importedCategories || derivedCats))
      : Number(data.importedCategories ?? imp.categories ?? counts.categories ?? derivedCats);
    const tagsCount = effectiveDryRun
      ? Number(counts.tags ?? (data.importedTags || derivedTags))
      : Number(data.importedTags ?? imp.tags ?? counts.tags ?? derivedTags);
    const commentsCount = effectiveDryRun
      ? Number(counts.comments ?? data.importedComments ?? 0)
      : Number(data.importedComments ?? imp.comments ?? counts.comments ?? 0);
    const redirectsCount = effectiveDryRun
      ? Number(data.redirectsPlanned ?? counts.redirectsPlanned ?? counts.withOldPath ?? 0)
      : Number(data.redirectsCreated ?? imp.redirects ?? data.redirectsPlanned ?? 0);
    const mediaCount = effectiveDryRun
      ? Number(data.mediaCandidates ?? counts.mediaCandidates ?? counts.withFeaturedImage ?? counts.attachments ?? 0)
      : Number(data.mediaDownloaded ?? imp.media ?? 0);
    const mediaFailed = Number(data.mediaFailed ?? 0);
    const skippedCount = Number(data.skipped ?? 0);

    const detectedFmt = String(data.detectedFormat || data.detected_format || data.source || '').trim();

    const card = document.createElement('div');
    card.className = 'vp-imp-report';
    card.style.padding = '1rem 1.1rem';
    card.style.borderRadius = '12px';
    card.style.background = 'var(--vp-surface-2)';
    card.style.border = '1px solid var(--vp-border)';

    // Header bar: status badge + optional format pill + manifest download button
    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'space-between';
    header.style.flexWrap = 'wrap';
    header.style.gap = '0.5rem';
    header.style.marginBottom = '0.85rem';

    const headerLeft = document.createElement('div');
    headerLeft.style.display = 'flex';
    headerLeft.style.alignItems = 'center';
    headerLeft.style.flexWrap = 'wrap';
    headerLeft.style.gap = '0.45rem';

    const statusBadge = document.createElement('span');
    statusBadge.className = effectiveDryRun ? 'badge badge-warn' : 'badge badge-ok';
    statusBadge.style.fontWeight = '600';
    statusBadge.textContent = effectiveDryRun
      ? 'Dry-Run SEO Audit — No Database Changes'
      : 'Migration Completed ✓';
    headerLeft.appendChild(statusBadge);

    if (detectedFmt) {
      const fmtPill = document.createElement('span');
      fmtPill.className = 'badge';
      fmtPill.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
      fmtPill.style.fontSize = '0.72rem';
      fmtPill.style.letterSpacing = '0.03em';
      fmtPill.textContent = detectedFmt.toUpperCase();
      headerLeft.appendChild(fmtPill);
    }

    if (label) {
      const lblSpan = document.createElement('span');
      lblSpan.style.fontSize = '0.78rem';
      lblSpan.style.color = 'var(--vp-muted)';
      lblSpan.textContent = String(label);
      headerLeft.appendChild(lblSpan);
    }

    if (data.truncated) {
      const truncBadge = document.createElement('span');
      truncBadge.className = 'badge badge-warn';
      truncBadge.textContent = 'Batch limit reached';
      headerLeft.appendChild(truncBadge);
    }

    header.appendChild(headerLeft);

    if (manifest.length > 0) {
      const actionWrap = document.createElement('div');
      actionWrap.style.display = 'inline-flex';
      actionWrap.style.alignItems = 'center';
      actionWrap.style.flexWrap = 'wrap';
      actionWrap.style.gap = '0.4rem';

      const buildManifestPayload = () => ({
        generated_at: new Date().toISOString(),
        source: detectedFmt || String(label || 'vyplo-import'),
        entries: manifest,
      });

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-sm';
      dlBtn.textContent = 'Download migration-manifest.json';
      dlBtn.addEventListener('click', () => {
        const payload = buildManifestPayload();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = 'migration-manifest.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        toast('Downloaded migration-manifest.json ✓');
      });
      actionWrap.appendChild(dlBtn);

      const auditBtn = document.createElement('button');
      auditBtn.type = 'button';
      auditBtn.className = 'btn btn-sm btn-primary';
      auditBtn.textContent = 'Audit in SEO Verify';
      auditBtn.addEventListener('click', () => {
        const payload = buildManifestPayload();
        try {
          sessionStorage.setItem('vyplo_pending_verify_manifest', JSON.stringify(payload));
        } catch {}
        window.location.href = '/admin/import?tab=verify&autoload=1';
      });
      actionWrap.appendChild(auditBtn);

      header.appendChild(actionWrap);
    }
    card.appendChild(header);

    // KPI Grid (.vp-imp-kpis)
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'vp-imp-kpis';

    const addKpi = (kpiTitle, kpiVal, opts = {}) => {
      const tile = document.createElement('div');
      tile.className = 'vp-imp-kpi';

      const lbl = document.createElement('span');
      lbl.textContent = kpiTitle;
      tile.appendChild(lbl);

      const val = document.createElement('strong');
      if (opts.tone === 'ok') val.style.color = 'var(--vp-ok)';
      else if (opts.tone === 'warn') val.style.color = 'var(--vp-warn)';
      else if (opts.tone === 'neutral') val.style.color = 'var(--vp-text)';
      val.textContent = String(kpiVal);
      tile.appendChild(val);

      if (opts.sub) {
        const sub = document.createElement('small');
        sub.textContent = String(opts.sub);
        tile.appendChild(sub);
      }
      kpiGrid.appendChild(tile);
    };

    addKpi('Posts', postsCount);
    addKpi('Pages', pagesCount);
    addKpi('SEO Meta Preserved', seoPreserved, { tone: seoPreserved > 0 ? 'ok' : '' });
    addKpi('JSON-LD Schemas', schemasPreserved, { tone: schemasPreserved > 0 ? 'ok' : '' });
    addKpi('Categories / Tags', `${categoriesCount} / ${tagsCount}`);
    if (commentsCount > 0) {
      addKpi('Comments', commentsCount);
    }
    addKpi('301 Redirects', redirectsCount, {
      tone: redirectsCount > 0 ? 'ok' : '',
      sub: effectiveDryRun ? 'planned' : 'created',
    });
    addKpi('Media', mediaCount, {
      sub: effectiveDryRun
        ? 'candidates'
        : (mediaFailed > 0 ? `downloaded · ${mediaFailed} failed` : 'downloaded'),
    });
    addKpi('Slug Conflicts', slugConflicts.length, {
      tone: slugConflicts.length > 0 ? 'warn' : '',
    });
    if (skippedCount > 0) {
      addKpi('Skipped', skippedCount, { tone: 'warn' });
    }
    card.appendChild(kpiGrid);

    // Slug Conflicts Warning Callout
    if (slugConflicts.length > 0) {
      const warnBox = document.createElement('div');
      warnBox.className = 'vp-imp-conflicts';
      warnBox.style.padding = '0.65rem 0.85rem';
      warnBox.style.borderRadius = '9px';
      warnBox.style.background = 'rgba(245, 158, 11, 0.1)';
      warnBox.style.border = '1px solid rgba(245, 158, 11, 0.35)';
      warnBox.style.marginBottom = '0.85rem';
      warnBox.style.fontSize = '0.8rem';

      const warnHead = document.createElement('strong');
      warnHead.style.display = 'block';
      warnHead.style.color = 'var(--vp-warn)';
      warnHead.style.marginBottom = '0.35rem';
      warnHead.textContent = `Slug Conflicts Auto-Resolved (${slugConflicts.length})`;
      warnBox.appendChild(warnHead);

      const ul = document.createElement('ul');
      ul.style.margin = '0';
      ul.style.paddingInlineStart = '1.2rem';
      slugConflicts.slice(0, 15).forEach((sc) => {
        const li = document.createElement('li');
        li.style.marginBottom = '0.18rem';
        const orig = String(sc?.slug || sc?.originalSlug || '');
        const resolved = String(sc?.resolved_slug || sc?.resolvedSlug || '');
        const cOrig = document.createElement('code');
        cOrig.textContent = orig;
        const arrow = document.createTextNode(' → ');
        const cRes = document.createElement('code');
        cRes.textContent = resolved;
        li.append(cOrig, arrow, cRes);
        if (sc?.title) {
          const tSpan = document.createElement('span');
          tSpan.style.color = 'var(--vp-muted)';
          tSpan.textContent = ` (${sc.title})`;
          li.appendChild(tSpan);
        }
        ul.appendChild(li);
      });
      if (slugConflicts.length > 15) {
        const more = document.createElement('li');
        more.style.color = 'var(--vp-muted)';
        more.textContent = `…and ${slugConflicts.length - 15} more conflict(s).`;
        ul.appendChild(more);
      }
      warnBox.appendChild(ul);
      card.appendChild(warnBox);
    }

    // Preview / Manifest Table (up to 15 rows)
    if (previewRows.length > 0) {
      const tableWrap = document.createElement('div');
      tableWrap.style.overflowX = 'auto';
      tableWrap.style.marginTop = '0.35rem';

      const table = document.createElement('table');
      table.className = 'vp-table';

      const thead = document.createElement('thead');
      const headTr = document.createElement('tr');
      ['Type', 'Title', 'Old Path → New Path', 'SEO Meta', 'JSON-LD Schema'].forEach((col) => {
        const th = document.createElement('th');
        th.textContent = col;
        headTr.appendChild(th);
      });
      thead.appendChild(headTr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      previewRows.slice(0, 15).forEach((row) => {
        const tr = document.createElement('tr');

        // Type
        const tdType = document.createElement('td');
        tdType.style.whiteSpace = 'nowrap';
        const typeBadge = document.createElement('span');
        typeBadge.className = 'badge';
        typeBadge.textContent = String(row?.post_type || 'post');
        tdType.appendChild(typeBadge);
        if (row?.status) {
          const stSpan = document.createElement('div');
          stSpan.style.fontSize = '0.7rem';
          stSpan.style.color = 'var(--vp-muted)';
          stSpan.style.marginTop = '0.18rem';
          stSpan.textContent = String(row.status);
          tdType.appendChild(stSpan);
        }
        tr.appendChild(tdType);

        // Title
        const tdTitle = document.createElement('td');
        const titleStrong = document.createElement('strong');
        titleStrong.style.fontWeight = '500';
        titleStrong.textContent = String(row?.title || 'Untitled');
        tdTitle.appendChild(titleStrong);
        tr.appendChild(tdTitle);

        // Old Path -> New Path
        const tdPaths = document.createElement('td');
        tdPaths.style.fontSize = '0.76rem';
        tdPaths.style.wordBreak = 'break-word';
        const oldPath = String(row?.old_path || row?.redirectFrom || '');
        const fallbackLang = String(row?.lang || data.lang || 'en');
        const newPath = String(
          row?.new_path ||
          row?.redirectTo ||
          (row?.slug ? `/${fallbackLang}/${row.slug}` : '')
        );
        if (oldPath && newPath && oldPath !== newPath) {
          const cOld = document.createElement('code');
          cOld.textContent = oldPath;
          const arrow = document.createTextNode(' → ');
          const cNew = document.createElement('code');
          cNew.textContent = newPath;
          const rBadge = document.createElement('span');
          rBadge.className = 'badge badge-ok';
          rBadge.style.marginInlineStart = '0.35rem';
          rBadge.style.fontSize = '0.68rem';
          rBadge.textContent = '301';
          tdPaths.append(cOld, arrow, cNew, rBadge);
        } else if (newPath) {
          const cNew = document.createElement('code');
          cNew.textContent = newPath;
          tdPaths.appendChild(cNew);
        } else {
          tdPaths.style.color = 'var(--vp-muted)';
          tdPaths.textContent = '—';
        }
        tr.appendChild(tdPaths);

        // SEO Meta
        const tdSeo = document.createElement('td');
        const hasSeo = Boolean(
          row?.hasSeo ||
          row?.has_seo_meta ||
          row?.seo_title ||
          row?.seo_description ||
          row?.canonical_url
        );
        if (hasSeo) {
          const b = document.createElement('span');
          b.className = 'badge badge-ok';
          b.textContent = 'Preserved ✓';
          tdSeo.appendChild(b);
          if (row?.seo_title) {
            const snippet = document.createElement('div');
            snippet.style.fontSize = '0.7rem';
            snippet.style.color = 'var(--vp-muted)';
            snippet.style.marginTop = '0.18rem';
            const st = String(row.seo_title);
            snippet.textContent = st.length > 56 ? `${st.slice(0, 56)}…` : st;
            tdSeo.appendChild(snippet);
          }
        } else {
          tdSeo.style.color = 'var(--vp-muted)';
          tdSeo.textContent = '—';
        }
        tr.appendChild(tdSeo);

        // JSON-LD Schema
        const tdSchema = document.createElement('td');
        const hasSchema = Boolean(row?.has_schema || row?.hasSchema);
        const schemaType = String(row?.schemaType || row?.schema_type || '');
        if (hasSchema) {
          const sb = document.createElement('span');
          sb.className = 'badge badge-ok';
          sb.textContent = schemaType && schemaType !== 'Custom' ? `${schemaType} ✓` : 'JSON-LD ✓';
          tdSchema.appendChild(sb);
        } else {
          tdSchema.style.color = 'var(--vp-muted)';
          tdSchema.textContent = '—';
        }
        tr.appendChild(tdSchema);

        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      card.appendChild(tableWrap);

      if (previewRows.length > 15) {
        const cap = document.createElement('div');
        cap.style.marginTop = '0.5rem';
        cap.style.fontSize = '0.76rem';
        cap.style.color = 'var(--vp-muted)';
        cap.textContent = `Showing first 15 of ${previewRows.length} items. Download migration-manifest.json for the complete list.`;
        card.appendChild(cap);
      }
    }

    container.appendChild(card);
  }

  // 12c-1. WordPress WXR (.xml) Importer
  const wxrForm = document.getElementById('wxr-import-form');
  if (wxrForm) {
    const resultEl = document.getElementById('wxr-result');
    const runWxr = async (dryRun) => {
      const fileIn = document.getElementById('wxr-file') || wxrForm.querySelector('input[type="file"]');
      const langSel = document.getElementById('wxr-lang') || wxrForm.querySelector('select[name="lang"]');
      const redirEl = document.getElementById('wxr-create-redirects') || wxrForm.querySelector('input[name="create_redirects"]');
      const mediaEl = document.getElementById('wxr-download-media') || wxrForm.querySelector('input[name="download_media"]');
      if (!fileIn?.files?.length) {
        renderMigrationStatus(resultEl, 'Please select a WordPress .xml file first.', 'error');
        return;
      }
      renderMigrationStatus(resultEl, dryRun ? 'Running WordPress WXR SEO audit...' : 'Importing WordPress WXR into Vyplo...');
      const fd = new FormData();
      fd.set('wxr', fileIn.files[0]);
      fd.set('lang', langSel?.value || 'en');
      fd.set('dry_run', dryRun ? '1' : '0');
      fd.set('create_redirects', redirEl ? (redirEl.checked ? '1' : '0') : '1');
      fd.set('download_media', mediaEl ? (mediaEl.checked ? '1' : '0') : '0');
      setImportFormBusy(wxrForm, true);
      try {
        const res = await fetch('/api/admin/import/wxr', {
          method: 'POST',
          headers: apiHeaders({ Accept: 'application/json' }),
          body: fd,
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          renderMigrationStatus(resultEl, json.error || `Import failed (HTTP ${res.status})`, 'error');
          return;
        }
        renderMigrationReport(resultEl, json, { isDryRun: dryRun, label: 'WordPress WXR' });
        if (!dryRun) toast('WordPress import complete ✓');
      } catch {
        renderMigrationStatus(resultEl, 'Network error during WordPress WXR import.', 'error');
      } finally {
        setImportFormBusy(wxrForm, false);
      }
    };
    document.getElementById('wxr-preview-btn')?.addEventListener('click', () => runWxr(true));
    wxrForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runWxr(false);
    });
  }

  // 12c-2. Authenticated WordPress REST API Importer
  const wpApiForm = document.getElementById('wp-api-import-form');
  if (wpApiForm) {
    const resultEl = document.getElementById('wp-api-result');
    const runWpRest = async (dryRun) => {
      const urlIn = document.getElementById('wp-api-url') || document.getElementById('wp-api-site-url') || wpApiForm.querySelector('[name="siteUrl"], [name="site_url"], input[type="url"]');
      const userIn = document.getElementById('wp-api-user') || document.getElementById('wp-api-username') || wpApiForm.querySelector('[name="username"], [name="user"]');
      const passIn = document.getElementById('wp-api-pass') || document.getElementById('wp-api-password') || document.getElementById('wp-api-app-password') || wpApiForm.querySelector('[name="appPassword"], [name="app_password"], input[type="password"]');
      const langSel = document.getElementById('wp-api-lang') || wpApiForm.querySelector('select[name="lang"]');
      const limitIn = document.getElementById('wp-api-limit') || wpApiForm.querySelector('[name="limit"], input[type="number"]');
      const redirEl = document.getElementById('wp-api-redirects') || document.getElementById('wp-api-create-redirects') || wpApiForm.querySelector('input[name="createRedirects"], input[name="create_redirects"]');
      const mediaEl = document.getElementById('wp-api-media') || document.getElementById('wp-api-download-media') || wpApiForm.querySelector('input[name="downloadMedia"], input[name="download_media"]');

      const siteUrl = String(urlIn?.value || '').trim();
      const username = String(userIn?.value || '').trim();
      const appPassword = String(passIn?.value || '').trim();
      if (!siteUrl) {
        renderMigrationStatus(resultEl, 'Please enter your WordPress HTTPS site URL.', 'error');
        return;
      }
      if (!username || !appPassword) {
        renderMigrationStatus(resultEl, 'Please enter your WordPress username and Application Password.', 'error');
        return;
      }

      const rawLimit = Number(limitIn?.value);
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.max(1, Math.trunc(rawLimit))) : 50;
      renderMigrationStatus(resultEl, dryRun ? 'Connecting to WordPress REST API for SEO dry-run...' : 'Importing posts & pages from WordPress REST API...');
      setImportFormBusy(wpApiForm, true);
      try {
        const res = await fetch('/api/admin/import/wp-rest', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            siteUrl,
            username,
            appPassword,
            lang: langSel?.value || 'en',
            limit,
            dryRun: Boolean(dryRun),
            createRedirects: redirEl ? Boolean(redirEl.checked) : true,
            downloadMedia: mediaEl ? Boolean(mediaEl.checked) : false,
          }),
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          renderMigrationStatus(resultEl, json.error || `WordPress REST import failed (HTTP ${res.status})`, 'error');
          return;
        }
        renderMigrationReport(resultEl, json, { isDryRun: dryRun, label: 'WordPress REST API' });
        if (!dryRun) toast('WordPress REST API import complete ✓');
      } catch {
        renderMigrationStatus(resultEl, 'Network error connecting to WordPress REST API.', 'error');
      } finally {
        setImportFormBusy(wpApiForm, false);
      }
    };
    document.getElementById('wp-api-preview-btn')?.addEventListener('click', () => runWpRest(true));
    wpApiForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runWpRest(false);
    });
  }

  // 12c-3. Ghost JSON Importer
  const ghostForm = document.getElementById('ghost-import-form');
  if (ghostForm) {
    const resultEl = document.getElementById('ghost-result');
    const runGhost = async (dryRun) => {
      const fileIn = document.getElementById('ghost-file') || ghostForm.querySelector('input[type="file"]');
      const langSel = document.getElementById('ghost-lang') || ghostForm.querySelector('select[name="lang"]');
      const redirEl = document.getElementById('ghost-create-redirects') || ghostForm.querySelector('input[name="create_redirects"]');
      const mediaEl = document.getElementById('ghost-download-media') || ghostForm.querySelector('input[name="download_media"]');
      if (!fileIn?.files?.length) {
        renderMigrationStatus(resultEl, 'Please select a Ghost .json export file first.', 'error');
        return;
      }
      renderMigrationStatus(resultEl, dryRun ? 'Auditing Ghost JSON export...' : 'Importing Ghost JSON into Vyplo...');
      const fd = new FormData();
      fd.set(fileIn.name || 'ghost', fileIn.files[0]);
      fd.set('lang', langSel?.value || 'en');
      fd.set('dry_run', dryRun ? '1' : '0');
      fd.set('create_redirects', redirEl ? (redirEl.checked ? '1' : '0') : '1');
      fd.set('download_media', mediaEl ? (mediaEl.checked ? '1' : '0') : '0');
      setImportFormBusy(ghostForm, true);
      try {
        const res = await fetch('/api/admin/import/ghost', {
          method: 'POST',
          headers: apiHeaders({ Accept: 'application/json' }),
          body: fd,
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          renderMigrationStatus(resultEl, json.error || `Ghost import failed (HTTP ${res.status})`, 'error');
          return;
        }
        renderMigrationReport(resultEl, json, { isDryRun: dryRun, label: 'Ghost JSON' });
        if (!dryRun) toast('Ghost import complete ✓');
      } catch {
        renderMigrationStatus(resultEl, 'Network error during Ghost JSON import.', 'error');
      } finally {
        setImportFormBusy(ghostForm, false);
      }
    };
    document.getElementById('ghost-preview-btn')?.addEventListener('click', () => runGhost(true));
    ghostForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runGhost(false);
    });
  }

  // 12c-4. Sanity NDJSON Importer
  const sanityForm = document.getElementById('sanity-import-form');
  if (sanityForm) {
    const resultEl = document.getElementById('sanity-result');
    const runSanity = async (dryRun) => {
      const fileIn = document.getElementById('sanity-file') || sanityForm.querySelector('input[type="file"]');
      const textIn = document.getElementById('sanity-text') || sanityForm.querySelector('textarea');
      const langSel = document.getElementById('sanity-lang') || sanityForm.querySelector('select[name="lang"]');
      const redirEl = document.getElementById('sanity-create-redirects') || sanityForm.querySelector('input[name="create_redirects"]');
      const mediaEl = document.getElementById('sanity-download-media') || sanityForm.querySelector('input[name="download_media"]');

      const hasFile = Boolean(fileIn?.files?.length);
      const hasText = Boolean((textIn?.value || '').trim());
      if (!hasFile && !hasText) {
        renderMigrationStatus(resultEl, 'Please select a Sanity .ndjson export file first.', 'error');
        return;
      }

      renderMigrationStatus(resultEl, dryRun ? 'Auditing Sanity NDJSON export...' : 'Importing Sanity NDJSON into Vyplo...');
      const fd = new FormData(sanityForm);
      if (hasFile && (!fileIn.name || !fd.has(fileIn.name))) {
        fd.set(fileIn.name || 'sanity', fileIn.files[0]);
      }
      fd.set('lang', langSel?.value || 'en');
      fd.set('dry_run', dryRun ? '1' : '0');
      fd.set('create_redirects', redirEl ? (redirEl.checked ? '1' : '0') : '1');
      fd.set('download_media', mediaEl ? (mediaEl.checked ? '1' : '0') : '0');
      setImportFormBusy(sanityForm, true);
      try {
        const res = await fetch('/api/admin/import/sanity', {
          method: 'POST',
          headers: apiHeaders({ Accept: 'application/json' }),
          body: fd,
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          renderMigrationStatus(resultEl, json.error || `Sanity import failed (HTTP ${res.status})`, 'error');
          return;
        }
        renderMigrationReport(resultEl, json, { isDryRun: dryRun, label: 'Sanity NDJSON' });
        if (!dryRun) toast('Sanity NDJSON import complete ✓');
      } catch {
        renderMigrationStatus(resultEl, 'Network error during Sanity NDJSON import.', 'error');
      } finally {
        setImportFormBusy(sanityForm, false);
      }
    };
    document.getElementById('sanity-preview-btn')?.addEventListener('click', () => runSanity(true));
    sanityForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runSanity(false);
    });
  }

  // 12c-5. Markdown / MDX Multi-File + Paste Importer
  const mdForm = document.getElementById('md-import-form');
  if (mdForm) {
    const resultEl = document.getElementById('md-result');
    const runMarkdown = async (dryRun) => {
      const fileIn = document.getElementById('md-file') || mdForm.querySelector('input[type="file"]');
      const textIn = document.getElementById('md-text') || mdForm.querySelector('textarea[name="markdown_text"], textarea');
      const langSel = document.getElementById('md-lang') || mdForm.querySelector('select[name="lang"]');
      const redirEl = document.getElementById('md-create-redirects') || mdForm.querySelector('input[name="create_redirects"]');
      const mediaEl = document.getElementById('md-download-media') || mdForm.querySelector('input[name="download_media"]');

      const files = fileIn?.files ? Array.from(fileIn.files) : [];
      const rawText = String(textIn?.value || '');
      if (!files.length && !rawText.trim()) {
        renderMigrationStatus(resultEl, 'Upload one or more .md/.mdx files or paste Markdown content.', 'error');
        return;
      }

      renderMigrationStatus(resultEl, dryRun ? 'Auditing Markdown / MDX frontmatter...' : 'Importing Markdown / MDX into Vyplo...');
      const fd = new FormData();
      files.forEach((f) => fd.append('markdown_file', f));
      fd.set('markdown_text', rawText);
      fd.set('lang', langSel?.value || 'en');
      fd.set('dry_run', dryRun ? '1' : '0');
      fd.set('create_redirects', redirEl ? (redirEl.checked ? '1' : '0') : '1');
      fd.set('download_media', mediaEl ? (mediaEl.checked ? '1' : '0') : '0');
      setImportFormBusy(mdForm, true);
      try {
        const res = await fetch('/api/admin/import/markdown', {
          method: 'POST',
          headers: apiHeaders({ Accept: 'application/json' }),
          body: fd,
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          renderMigrationStatus(resultEl, json.error || `Markdown import failed (HTTP ${res.status})`, 'error');
          return;
        }
        renderMigrationReport(resultEl, json, { isDryRun: dryRun, label: 'Markdown / MDX' });
        if (!dryRun) toast('Markdown import complete ✓');
      } catch {
        renderMigrationStatus(resultEl, 'Network error during Markdown import.', 'error');
      } finally {
        setImportFormBusy(mdForm, false);
      }
    };
    document.getElementById('md-preview-btn')?.addEventListener('click', () => runMarkdown(true));
    mdForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runMarkdown(false);
    });
  }

  // 12c-6. Universal Multi-CMS Importer (Payload, Strapi, Directus, Contentful, EmDash, Substack)
  const univForm = document.getElementById('univ-import-form');
  if (univForm) {
    const fileIn = document.getElementById('univ-file') || univForm.querySelector('input[type="file"]');
    const textIn = document.getElementById('univ-text') || univForm.querySelector('textarea');
    const langSel = document.getElementById('univ-lang') || univForm.querySelector('select[name="lang"]');
    const formatSel = document.getElementById('univ-format') || univForm.querySelector('select[name="format"]');
    const detectBanner = document.getElementById('univ-detect-banner');
    const mappingBox = document.getElementById('univ-mapping-box');
    const resultEl = document.getElementById('univ-result');
    const inspectBtn = document.getElementById('univ-inspect-btn');
    const previewBtn = document.getElementById('univ-preview-btn');
    const importBtn = document.getElementById('univ-import-btn');
    let univHasInspected = false;

    const getUnivMapSelects = () => {
      const seen = new Set();
      const out = [];
      document.querySelectorAll('#univ-import-form .univ-map-sel[data-map-key], #univ-mapping-box .univ-map-sel[data-map-key]').forEach((el) => {
        if (!seen.has(el)) {
          seen.add(el);
          out.push(el);
        }
      });
      return out;
    };

    getUnivMapSelects().forEach((sel) => {
      sel.addEventListener('change', () => {
        sel.dataset.userTouched = '1';
      });
    });

    const inspectUniversal = async ({ quietOnEmpty = false } = {}) => {
      const hasFile = Boolean(fileIn?.files?.length);
      const hasText = Boolean((textIn?.value || '').trim());
      if (!hasFile && !hasText) {
        univHasInspected = false;
        if (detectBanner) { detectBanner.hidden = true; detectBanner.style.display = ''; detectBanner.textContent = ''; }
        if (mappingBox) { mappingBox.hidden = true; mappingBox.style.display = ''; }
        if (!quietOnEmpty) {
          renderMigrationStatus(resultEl, 'Please select a JSON, NDJSON, or CSV export file first.', 'error');
        }
        return;
      }

      renderMigrationStatus(resultEl, 'Detecting CMS format & inspecting schema fields...');
      const fd = new FormData();
      if (hasFile) fd.set('file', fileIn.files[0]);
      if (hasText && textIn) fd.set(textIn.name || 'text', textIn.value);
      fd.set('lang', langSel?.value || 'en');
      setImportFormBusy(univForm, true, [inspectBtn, previewBtn, importBtn]);
      try {
        const res = await fetch('/api/admin/import/universal/inspect', {
          method: 'POST',
          headers: apiHeaders({ Accept: 'application/json' }),
          body: fd,
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          univHasInspected = false;
          if (detectBanner) { detectBanner.hidden = true; detectBanner.style.display = ''; detectBanner.textContent = ''; }
          if (mappingBox) { mappingBox.hidden = true; mappingBox.style.display = ''; }
          renderMigrationStatus(resultEl, json.error || `Inspection failed (HTTP ${res.status})`, 'error');
          return;
        }

        univHasInspected = true;
        if (resultEl) resultEl.textContent = '';

        const fmtLabel = String(json.detectedFormat || 'unknown').toUpperCase();
        const recCount = Number(json.recordCount ?? 0);
        const fields = Array.isArray(json.availableFields) ? json.availableFields : [];
        const suggested = json.suggestedMapping && typeof json.suggestedMapping === 'object' ? json.suggestedMapping : {};

        if (detectBanner) {
          detectBanner.hidden = false;
          detectBanner.style.display = 'flex';
          detectBanner.style.alignItems = 'center';
          detectBanner.style.flexWrap = 'wrap';
          detectBanner.style.gap = '0.5rem';
          detectBanner.textContent = '';

          const pill = document.createElement('span');
          pill.className = 'badge badge-ok';
          pill.style.fontWeight = '600';
          pill.textContent = `Detected: ${fmtLabel} · ${recCount} ${recCount === 1 ? 'record' : 'records'}`;
          detectBanner.appendChild(pill);

          if (fields.length > 0) {
            const meta = document.createElement('span');
            meta.style.fontSize = '0.78rem';
            meta.style.color = 'var(--vp-muted)';
            meta.textContent = `${fields.length} schema fields available`;
            detectBanner.appendChild(meta);
          }
        }

        if (mappingBox) {
          mappingBox.hidden = false;
          mappingBox.style.display = '';
        }

        getUnivMapSelects().forEach((sel) => {
          const mapKey = sel.getAttribute('data-map-key') || '';
          sel.dataset.userTouched = '';
          sel.textContent = '';
          const noneOpt = document.createElement('option');
          noneOpt.value = '';
          noneOpt.textContent = '(Auto / None)';
          sel.appendChild(noneOpt);

          const added = new Set(['']);
          fields.forEach((f) => {
            const fStr = String(f || '');
            if (!fStr || added.has(fStr)) return;
            added.add(fStr);
            const opt = document.createElement('option');
            opt.value = fStr;
            opt.textContent = fStr;
            sel.appendChild(opt);
          });

          const picked = mapKey && Object.prototype.hasOwnProperty.call(suggested, mapKey)
            ? String(suggested[mapKey] || '')
            : '';
          if (picked && !added.has(picked)) {
            const extraOpt = document.createElement('option');
            extraOpt.value = picked;
            extraOpt.textContent = picked;
            sel.appendChild(extraOpt);
          }
          sel.value = picked;
        });
      } catch {
        renderMigrationStatus(resultEl, 'Network error while inspecting export file.', 'error');
      } finally {
        setImportFormBusy(univForm, false, [inspectBtn, previewBtn, importBtn]);
      }
    };

    const runUniversal = async (dryRun) => {
      const redirEl = document.getElementById('univ-create-redirects') || univForm.querySelector('input[name="create_redirects"]');
      const mediaEl = document.getElementById('univ-download-media') || univForm.querySelector('input[name="download_media"]');
      const hasFile = Boolean(fileIn?.files?.length);
      const hasText = Boolean((textIn?.value || '').trim());
      if (!hasFile && !hasText) {
        renderMigrationStatus(resultEl, 'Please select a JSON, NDJSON, or CSV export file first.', 'error');
        return;
      }

      const mapping = {};
      getUnivMapSelects().forEach((sel) => {
        const k = sel.getAttribute('data-map-key');
        if (!k) return;
        if (sel.value) {
          mapping[k] = sel.value;
        } else if (univHasInspected && sel.dataset.userTouched === '1') {
          mapping[k] = '';
        }
      });

      renderMigrationStatus(resultEl, dryRun ? 'Running Universal CMS SEO audit...' : 'Importing records into Vyplo...');
      const fd = new FormData();
      if (hasFile) fd.set('file', fileIn.files[0]);
      if (hasText && textIn) fd.set(textIn.name || 'text', textIn.value);
      fd.set('lang', langSel?.value || 'en');
      fd.set('dry_run', dryRun ? '1' : '0');
      fd.set('create_redirects', redirEl ? (redirEl.checked ? '1' : '0') : '1');
      fd.set('download_media', mediaEl ? (mediaEl.checked ? '1' : '0') : '0');
      if (formatSel?.value) fd.set('format', formatSel.value);
      fd.set('mapping_json', JSON.stringify(mapping));

      setImportFormBusy(univForm, true, [inspectBtn, previewBtn, importBtn]);
      try {
        const res = await fetch('/api/admin/import/universal', {
          method: 'POST',
          headers: apiHeaders({ Accept: 'application/json' }),
          body: fd,
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          renderMigrationStatus(resultEl, json.error || `Universal import failed (HTTP ${res.status})`, 'error');
          return;
        }
        renderMigrationReport(resultEl, json, { isDryRun: dryRun, label: 'Universal CMS' });
        if (!dryRun) toast('Universal CMS import complete ✓');
      } catch {
        renderMigrationStatus(resultEl, 'Network error during Universal CMS import.', 'error');
      } finally {
        setImportFormBusy(univForm, false, [inspectBtn, previewBtn, importBtn]);
      }
    };

    inspectBtn?.addEventListener('click', () => inspectUniversal({ quietOnEmpty: false }));
    fileIn?.addEventListener('change', () => inspectUniversal({ quietOnEmpty: true }));
    previewBtn?.addEventListener('click', () => runUniversal(true));
    if (importBtn && importBtn.type === 'button') {
      importBtn.addEventListener('click', () => runUniversal(false));
    }
    univForm.addEventListener('submit', (e) => {
      e.preventDefault();
      runUniversal(false);
    });
  }

  const backupImportForm = document.getElementById('vyplo-backup-import-form');
  if (backupImportForm) {
    const resEl = document.getElementById('backup-import-result');
    backupImportForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileIn = document.getElementById('backup-json-file');
      if (!fileIn?.files?.length) return;
      if (resEl) resEl.textContent = 'Importing backup package...';
      const fd = new FormData();
      fd.set('backup', fileIn.files[0]);
      try {
        const res = await fetch('/api/admin/import', {
          method: 'POST',
          headers: apiHeaders({ Accept: 'application/json' }),
          body: fd,
        });
        const json = await parseImportJsonSafe(res);
        if (!resEl) return;
        if (!res.ok || !json.ok) {
          resEl.textContent = json.error || 'Import failed';
          return;
        }
        const imp = json.imported || {};
        resEl.textContent = `Imported ✓ — Content: ${imp.content || 0}, Translations: ${imp.translations || 0}, Terms: ${imp.terms || 0}, Menus: ${imp.menus || 0}, Redirects: ${imp.redirects || 0}, Sections: ${imp.sections || 0}, Widgets: ${imp.widget_areas || 0}, Bylines: ${imp.bylines || 0}, Content Types: ${imp.content_types || 0}, Collection Items: ${imp.collection_items || 0}, Settings: ${imp.settings || 0}`;
        toast('Backup package imported ✓');
      } catch {
        if (resEl) resEl.textContent = 'Network error';
      }
    });
  }

  // 12d. Lot 9D: Post-Migration SEO Verify & Diff Controller (/admin/import?tab=verify)
  const verifyForm = document.getElementById('verify-audit-form');
  if (verifyForm) {
    const sourceModeSel = document.getElementById('verify-source-mode');
    const manifestGroup = document.getElementById('verify-manifest-group');
    const manifestFileIn = document.getElementById('verify-manifest-file');
    const manifestJsonIn = document.getElementById('verify-manifest-json');
    const targetModeSel = document.getElementById('verify-target-mode');
    const externalUrlGroup = document.getElementById('verify-external-url-group');
    const targetUrlIn = document.getElementById('verify-target-url');
    const checkImagesIn = document.getElementById('verify-check-images');
    const includeDraftsIn = document.getElementById('verify-include-drafts');
    const maxEntriesIn = document.getElementById('verify-max-entries');
    const runBtn = document.getElementById('verify-run-btn');
    const previewManifestBtn = document.getElementById('verify-preview-manifest-btn');
    const copyCliBtn = document.getElementById('verify-copy-cli-btn');
    const cliCmdEl = document.getElementById('verify-cli-cmd');
    const verifyResultEl = document.getElementById('verify-result');

    const syncVerifyVisibility = () => {
      const isManifest = (sourceModeSel?.value || 'auto') === 'manifest';
      if (manifestGroup) manifestGroup.hidden = !isManifest;
      const isExternal = (targetModeSel?.value || 'local') === 'external';
      if (externalUrlGroup) externalUrlGroup.hidden = !isExternal;
      if (targetUrlIn) targetUrlIn.required = isExternal;
    };

    sourceModeSel?.addEventListener('change', syncVerifyVisibility);
    targetModeSel?.addEventListener('change', syncVerifyVisibility);
    syncVerifyVisibility();

    // Auto-load migration manifest when navigated from an Import result card
    try {
      const qs = new URLSearchParams(window.location.search || '');
      if (qs.get('autoload') === '1') {
        const pendingRaw = sessionStorage.getItem('vyplo_pending_verify_manifest');
        if (pendingRaw) {
          sessionStorage.removeItem('vyplo_pending_verify_manifest');
          if (sourceModeSel) sourceModeSel.value = 'manifest';
          if (manifestJsonIn) {
            try {
              manifestJsonIn.value = JSON.stringify(JSON.parse(pendingRaw), null, 2);
            } catch {
              manifestJsonIn.value = pendingRaw;
            }
          }
          syncVerifyVisibility();
          toast('Loaded migration manifest — ready to audit');
        }
      }
    } catch {}

    copyCliBtn?.addEventListener('click', async () => {
      const cmd = (cliCmdEl?.textContent || 'npx vyplo verify --manifest migration-manifest.json --url http://localhost:3000').trim();
      try {
        await navigator.clipboard.writeText(cmd);
        toast('Copied CLI command');
      } catch {
        toast('Select and copy the CLI command manually');
      }
    });

    const triggerVerifyDownload = (filename, content, mimeType) => {
      const blob = new Blob([content], { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    };

    const escapeVerifyCsvCell = (value) => {
      let s = value === null || value === undefined ? '' : String(value);
      s = s.replace(/\u0000/g, '').replace(/\r\n|\r|\n/g, ' ');
      if (/^\s*[=+\-@\t\r]/.test(s)) {
        s = `'${s}`;
      }
      return `"${s.replace(/"/g, '""')}"`;
    };

    const formatVerifyCheckCsvLabel = (check) => {
      if (!check || !check.status) return 'skipped';
      if (check.status === 'pass') return 'pass';
      if (check.status === 'skipped') return 'skipped';
      return check.message ? `${check.status}: ${check.message}` : check.status;
    };

    const buildClientVerifyCsv = (report) => {
      const headers = [
        'Status',
        'Title',
        'Old Path',
        'New Path',
        'HTTP Status',
        'Redirect Status',
        'Title Check',
        'Meta Description Check',
        'Canonical Check',
        'JSON-LD Check',
        'Images Check',
        'Issues',
      ];
      const lines = [headers.map(escapeVerifyCsvCell).join(',')];
      const rows = Array.isArray(report?.results) ? report.results : [];
      rows.forEach((r) => {
        const ch = r?.checks || {};
        const cols = [
          r?.status || '',
          r?.title || '',
          r?.old_path || '',
          r?.new_path || '',
          r?.httpStatus ?? '',
          formatVerifyCheckCsvLabel(ch.redirect),
          formatVerifyCheckCsvLabel(ch.title),
          formatVerifyCheckCsvLabel(ch.metaDescription),
          formatVerifyCheckCsvLabel(ch.canonical),
          formatVerifyCheckCsvLabel(ch.jsonLd),
          formatVerifyCheckCsvLabel(ch.images),
          Array.isArray(r?.issues) ? r.issues.join(' | ') : '',
        ];
        lines.push(cols.map(escapeVerifyCsvCell).join(','));
      });
      return `${lines.join('\r\n')}\r\n`;
    };

    const createStatusBadge = (status, customLabel) => {
      const st = String(status || 'skipped').toLowerCase();
      const span = document.createElement('span');
      if (st === 'pass') {
        span.className = 'badge badge-ok';
        span.textContent = customLabel || 'PASS';
      } else if (st === 'warn') {
        span.className = 'badge badge-warn';
        span.textContent = customLabel || 'WARN';
      } else if (st === 'fail') {
        span.className = 'badge badge-bad';
        span.textContent = customLabel || 'FAIL';
      } else {
        span.className = 'badge';
        span.textContent = customLabel || 'SKIP';
      }
      return span;
    };

    const truncateText = (val, maxLen = 72) => {
      const s = String(val || '').trim();
      if (s.length <= maxLen) return s;
      return `${s.slice(0, maxLen - 1)}…`;
    };

    const buildDiffRow = (labelText, expectedVal, actualVal) => {
      const row = document.createElement('div');
      row.className = 'vp-ver-diff-row';

      const lbl = document.createElement('span');
      lbl.className = 'vp-ver-diff-lbl';
      lbl.textContent = `${labelText}:`;
      row.appendChild(lbl);

      if (expectedVal) {
        const exp = document.createElement('span');
        exp.className = 'vp-ver-diff-exp';
        exp.textContent = `Expected: "${truncateText(expectedVal, 110)}"`;
        row.appendChild(exp);
      }

      const act = document.createElement('span');
      act.className = 'vp-ver-diff-act';
      act.textContent = `Actual: ${actualVal ? `"${truncateText(actualVal, 110)}"` : '(missing)'}`;
      row.appendChild(act);

      return row;
    };

    const renderVerifyReport = (container, payload) => {
      if (!container) return;
      container.textContent = '';

      const report = payload?.report;
      if (!report || typeof report !== 'object') {
        renderMigrationStatus(container, 'Empty verification report.', 'error');
        return;
      }

      const summary = report.summary || {};
      const results = Array.isArray(report.results) ? report.results : [];
      const score = Number(summary.score ?? 0);
      const modeLabel = String(payload.mode || 'local').toUpperCase();

      const wrapper = document.createElement('div');
      wrapper.className = 'vp-imp-report';
      wrapper.style.padding = '1rem 1.1rem';
      wrapper.style.borderRadius = '12px';
      wrapper.style.background = 'var(--vp-surface-2)';
      wrapper.style.border = '1px solid var(--vp-border)';

      // 1. Top bar: Score badge + audited count + mode/origin + JSON/CSV export buttons
      const topBar = document.createElement('div');
      topBar.style.display = 'flex';
      topBar.style.alignItems = 'center';
      topBar.style.justifyContent = 'space-between';
      topBar.style.flexWrap = 'wrap';
      topBar.style.gap = '0.6rem';
      topBar.style.marginBottom = '0.85rem';

      const topLeft = document.createElement('div');
      topLeft.style.display = 'flex';
      topLeft.style.alignItems = 'center';
      topLeft.style.flexWrap = 'wrap';
      topLeft.style.gap = '0.45rem';

      const scoreBadge = document.createElement('span');
      const scoreToneClass = score >= 90 ? 'badge-ok' : score >= 70 ? 'badge-warn' : 'badge-bad';
      scoreBadge.className = `badge ${scoreToneClass} vp-ver-score-badge`;
      scoreBadge.textContent = `SEO Score: ${score} / 100`;
      topLeft.appendChild(scoreBadge);

      const countSpan = document.createElement('span');
      countSpan.style.fontSize = '0.82rem';
      countSpan.style.fontWeight = '600';
      countSpan.style.color = 'var(--vp-text)';
      const auditedCnt = Number(summary.audited ?? 0);
      const totalCnt = Number(summary.totalManifestEntries ?? results.length);
      const durMs = Number(summary.durationMs ?? 0);
      countSpan.textContent = `Audited ${auditedCnt} of ${totalCnt} URLs · ${durMs}ms`;
      topLeft.appendChild(countSpan);

      const modePill = document.createElement('span');
      modePill.className = 'badge';
      modePill.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
      modePill.style.fontSize = '0.72rem';
      modePill.textContent = `${modeLabel} · ${String(report.baseUrl || '')}`;
      topLeft.appendChild(modePill);

      if (summary.truncated) {
        const truncBadge = document.createElement('span');
        truncBadge.className = 'badge badge-warn';
        truncBadge.textContent = `Capped at ${results.length} URLs (use CLI for 50+)`;
        topLeft.appendChild(truncBadge);
      }

      topBar.appendChild(topLeft);

      const topActions = document.createElement('div');
      topActions.style.display = 'inline-flex';
      topActions.style.flexWrap = 'wrap';
      topActions.style.gap = '0.4rem';

      const dlJsonBtn = document.createElement('button');
      dlJsonBtn.type = 'button';
      dlJsonBtn.className = 'btn btn-sm';
      dlJsonBtn.textContent = 'Download JSON Report';
      dlJsonBtn.addEventListener('click', () => {
        triggerVerifyDownload(
          'vyplo-seo-verify-report.json',
          JSON.stringify(report, null, 2),
          'application/json;charset=utf-8'
        );
        toast('Downloaded JSON report');
      });
      topActions.appendChild(dlJsonBtn);

      const dlCsvBtn = document.createElement('button');
      dlCsvBtn.type = 'button';
      dlCsvBtn.className = 'btn btn-sm';
      dlCsvBtn.textContent = 'Download CSV Report';
      dlCsvBtn.addEventListener('click', () => {
        triggerVerifyDownload(
          'vyplo-seo-verify-report.csv',
          buildClientVerifyCsv(report),
          'text/csv;charset=utf-8'
        );
        toast('Downloaded CSV report');
      });
      topActions.appendChild(dlCsvBtn);

      topBar.appendChild(topActions);
      wrapper.appendChild(topBar);

      // 2. KPI Grid (.vp-imp-kpis)
      const kpiGrid = document.createElement('div');
      kpiGrid.className = 'vp-imp-kpis';

      const addVerifyKpi = (kpiTitle, kpiVal, opts = {}) => {
        const tile = document.createElement('div');
        tile.className = 'vp-imp-kpi';

        const lbl = document.createElement('span');
        lbl.textContent = kpiTitle;
        tile.appendChild(lbl);

        const val = document.createElement('strong');
        if (opts.tone === 'ok') val.style.color = 'var(--vp-ok)';
        else if (opts.tone === 'warn') val.style.color = 'var(--vp-warn)';
        else if (opts.tone === 'bad') val.style.color = 'var(--vp-danger)';
        else if (opts.tone === 'neutral') val.style.color = 'var(--vp-text)';
        val.textContent = String(kpiVal);
        tile.appendChild(val);

        if (opts.sub) {
          const sub = document.createElement('small');
          sub.textContent = String(opts.sub);
          tile.appendChild(sub);
        }
        kpiGrid.appendChild(tile);
      };

      const passedCnt = Number(summary.passed ?? 0);
      const warnedCnt = Number(summary.warned ?? 0);
      const failedCnt = Number(summary.failed ?? 0);
      const skippedCnt = Number(summary.skipped ?? 0);
      const redirChecked = Number(summary.redirectsChecked ?? 0);
      const redirOk = Number(summary.redirectsOk ?? 0);
      const redirChains = Number(summary.redirectChains ?? 0);
      const redirFail = Number(summary.redirectsFailed ?? 0);
      const schemasValid = Number(summary.schemasValid ?? 0);
      const schemasBad = Number(summary.schemasInvalid ?? 0) + Number(summary.schemasMissing ?? 0);
      const imgsChecked = Number(summary.imagesChecked ?? 0);
      const imgsOk = Number(summary.imagesOk ?? 0);
      const imgsBroken = Number(summary.imagesBroken ?? 0);

      addVerifyKpi('Passed', passedCnt, { tone: passedCnt > 0 ? 'ok' : 'neutral' });
      addVerifyKpi('Warnings', warnedCnt, { tone: warnedCnt > 0 ? 'warn' : 'neutral' });
      addVerifyKpi('Failed', failedCnt, { tone: failedCnt > 0 ? 'bad' : 'neutral' });
      addVerifyKpi('Skipped', skippedCnt, { tone: 'neutral' });
      addVerifyKpi(
        '301 Redirects',
        redirChecked > 0 ? `${redirOk}/${redirChecked}` : '0',
        {
          tone: redirFail > 0 ? 'bad' : redirChains > 0 ? 'warn' : redirOk > 0 ? 'ok' : 'neutral',
          sub: redirFail > 0
            ? `${redirFail} failed`
            : redirChains > 0
            ? `${redirChains} chain(s)`
            : redirChecked > 0
            ? 'All single-hop'
            : 'None in manifest',
        }
      );
      addVerifyKpi('JSON-LD Schemas', schemasValid, {
        tone: schemasBad > 0 ? 'bad' : schemasValid > 0 ? 'ok' : 'neutral',
        sub: schemasBad > 0 ? `${schemasBad} invalid/missing` : 'Valid blocks',
      });
      addVerifyKpi(
        'Images Checked',
        imgsChecked > 0 ? `${imgsOk}/${imgsChecked}` : '0',
        {
          tone: imgsBroken > 0 ? 'bad' : imgsChecked > 0 ? 'ok' : 'neutral',
          sub: imgsBroken > 0 ? `${imgsBroken} broken` : imgsChecked > 0 ? 'All HTTP 200' : 'None checked',
        }
      );

      wrapper.appendChild(kpiGrid);

      // 3. Filter Pills Bar (.vp-ver-pill-bar)
      let activeFilter = 'all';
      const pillBar = document.createElement('div');
      pillBar.className = 'vp-ver-pill-bar';

      const filterWrap = document.createElement('div');
      filterWrap.className = 'vp-ver-filters';

      const filterSpecs = [
        { key: 'all', label: `All (${results.length})` },
        { key: 'fail', label: `Failed (${failedCnt})` },
        { key: 'warn', label: `Warnings (${warnedCnt})` },
        { key: 'pass', label: `Passed (${passedCnt})` },
        { key: 'skipped', label: `Skipped (${skippedCnt})` },
      ];

      const filterButtons = [];
      const tableBody = document.createElement('tbody');

      const renderFilteredRows = () => {
        tableBody.textContent = '';
        const filtered = activeFilter === 'all'
          ? results
          : results.filter((r) => String(r?.status || 'skipped').toLowerCase() === activeFilter);

        if (!filtered.length) {
          const emptyTr = document.createElement('tr');
          const emptyTd = document.createElement('td');
          emptyTd.colSpan = 8;
          emptyTd.style.color = 'var(--vp-muted)';
          emptyTd.style.textAlign = 'center';
          emptyTd.style.padding = '1rem';
          emptyTd.textContent = results.length === 0
            ? 'No published entries found to audit.'
            : 'No URLs match this status filter.';
          emptyTr.appendChild(emptyTd);
          tableBody.appendChild(emptyTr);
          return;
        }

        filtered.forEach((row) => {
          const tr = document.createElement('tr');
          const ch = row?.checks || {};

          // Col 1: Overall Status
          const tdStatus = document.createElement('td');
          tdStatus.appendChild(createStatusBadge(row.status));
          tr.appendChild(tdStatus);

          // Col 2: URL, Redirect arrow & Expandable/Inline Diagnostics
          const tdUrl = document.createElement('td');
          tdUrl.style.minWidth = '240px';

          const titleDiv = document.createElement('div');
          titleDiv.style.fontWeight = '600';
          titleDiv.style.fontSize = '0.82rem';
          titleDiv.style.marginBottom = '0.15rem';
          titleDiv.textContent = truncateText(row.title || row.new_path || row.old_path || 'Untitled', 80);
          tdUrl.appendChild(titleDiv);

          const pathLine = document.createElement('div');
          pathLine.className = 'vp-ver-path-code';
          if (row.old_path && row.new_path && row.old_path !== row.new_path) {
            const oldSpan = document.createElement('span');
            oldSpan.style.color = 'var(--vp-muted)';
            oldSpan.textContent = row.old_path;
            pathLine.appendChild(oldSpan);

            const arrowSpan = document.createElement('span');
            arrowSpan.style.color = 'var(--vp-accent)';
            arrowSpan.style.fontWeight = '600';
            arrowSpan.textContent = ' -> ';
            pathLine.appendChild(arrowSpan);

            const newSpan = document.createElement('span');
            newSpan.style.fontWeight = '600';
            newSpan.textContent = row.new_path;
            pathLine.appendChild(newSpan);
          } else {
            pathLine.textContent = row.new_path || row.old_path || '—';
          }
          tdUrl.appendChild(pathLine);

          if (ch.redirect && ch.redirect.status !== 'skipped') {
            const redirMeta = document.createElement('div');
            redirMeta.style.marginTop = '0.24rem';
            redirMeta.style.display = 'flex';
            redirMeta.style.alignItems = 'center';
            redirMeta.style.flexWrap = 'wrap';
            redirMeta.style.gap = '0.32rem';
            redirMeta.appendChild(
              createStatusBadge(
                ch.redirect.status,
                ch.redirect.httpStatus ? `301/Redir ${ch.redirect.httpStatus}` : 'Redirect'
              )
            );
            if (ch.redirect.message) {
              const rMsg = document.createElement('span');
              rMsg.style.fontSize = '0.73rem';
              rMsg.style.color = 'var(--vp-muted)';
              rMsg.textContent = ch.redirect.message;
              redirMeta.appendChild(rMsg);
            }
            tdUrl.appendChild(redirMeta);
          }

          // Collect diagnostics (issues, expected vs actual diffs, broken images, redirect hops)
          const rowIssues = Array.isArray(row.issues) ? row.issues : [];
          const brokenImgs = Array.isArray(ch.images?.broken) ? ch.images.broken : [];
          const redirHops = Array.isArray(ch.redirect?.hops) ? ch.redirect.hops : [];
          const hasTitleDiff = ch.title && ch.title.status !== 'pass' && ch.title.status !== 'skipped' && (ch.title.expected || ch.title.actual);
          const hasMetaDiff = ch.metaDescription && ch.metaDescription.status !== 'pass' && ch.metaDescription.status !== 'skipped' && (ch.metaDescription.expected || ch.metaDescription.actual);
          const hasCanonDiff = ch.canonical && ch.canonical.status !== 'pass' && ch.canonical.status !== 'skipped' && (ch.canonical.expected || ch.canonical.actual);
          const hasDiagnostics =
            rowIssues.length > 0 ||
            brokenImgs.length > 0 ||
            hasTitleDiff ||
            hasMetaDiff ||
            hasCanonDiff ||
            redirHops.length > 1;

          if (hasDiagnostics) {
            const detailBox = document.createElement('div');
            detailBox.className = 'vp-ver-detail';
            const autoOpen = row.status === 'fail' || row.status === 'warn';
            detailBox.hidden = !autoOpen;

            if (rowIssues.length > 0) {
              const ul = document.createElement('ul');
              rowIssues.forEach((iss) => {
                const li = document.createElement('li');
                li.textContent = String(iss);
                ul.appendChild(li);
              });
              detailBox.appendChild(ul);
            }

            if (hasTitleDiff) {
              detailBox.appendChild(buildDiffRow('Title', ch.title.expected, ch.title.actual));
            }
            if (hasMetaDiff) {
              detailBox.appendChild(buildDiffRow('Meta Description', ch.metaDescription.expected, ch.metaDescription.actual));
            }
            if (hasCanonDiff) {
              detailBox.appendChild(buildDiffRow('Canonical', ch.canonical.expected, ch.canonical.actual));
            }

            if (redirHops.length > 0 && ch.redirect?.status !== 'pass') {
              const hopDiv = document.createElement('div');
              hopDiv.className = 'vp-ver-diff-row';
              const hopLbl = document.createElement('span');
              hopLbl.className = 'vp-ver-diff-lbl';
              hopLbl.textContent = 'Redirect Hops:';
              hopDiv.appendChild(hopLbl);
              const hopText = document.createElement('span');
              hopText.className = 'vp-ver-path-code';
              hopText.textContent = redirHops.map((h) => `[${h.status}] ${h.location || '(none)'}`).join(' -> ');
              hopDiv.appendChild(hopText);
              detailBox.appendChild(hopDiv);
            }

            if (brokenImgs.length > 0) {
              const imgBox = document.createElement('div');
              imgBox.className = 'vp-ver-diff-row';
              imgBox.style.flexDirection = 'column';
              const imgLbl = document.createElement('span');
              imgLbl.className = 'vp-ver-diff-lbl';
              imgLbl.style.color = 'var(--vp-danger)';
              imgLbl.textContent = `Broken Local Images (${brokenImgs.length}):`;
              imgBox.appendChild(imgLbl);
              brokenImgs.forEach((b) => {
                const bLine = document.createElement('span');
                bLine.className = 'vp-ver-path-code';
                bLine.textContent = `${b.url || b.fullUrl || '(unknown)'} — ${b.status ? `HTTP ${b.status}` : (b.error || 'Error')}`;
                imgBox.appendChild(bLine);
              });
              detailBox.appendChild(imgBox);
            }

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'row-act-btn';
            toggleBtn.style.marginTop = '0.28rem';
            toggleBtn.textContent = autoOpen ? 'Hide diagnostics' : `Show diagnostics (${rowIssues.length || brokenImgs.length})`;
            toggleBtn.addEventListener('click', () => {
              detailBox.hidden = !detailBox.hidden;
              toggleBtn.textContent = detailBox.hidden
                ? `Show diagnostics (${rowIssues.length || brokenImgs.length})`
                : 'Hide diagnostics';
            });

            tdUrl.appendChild(toggleBtn);
            tdUrl.appendChild(detailBox);
          } else if (row.status === 'skipped' && row.skipReason) {
            const skipDiv = document.createElement('div');
            skipDiv.style.fontSize = '0.73rem';
            skipDiv.style.color = 'var(--vp-muted)';
            skipDiv.style.marginTop = '0.18rem';
            skipDiv.textContent = `Skipped (${row.skipReason})`;
            tdUrl.appendChild(skipDiv);
          }

          tr.appendChild(tdUrl);

          // Col 3: HTTP Status
          const tdHttp = document.createElement('td');
          const httpVal = row.httpStatus;
          if (httpVal === null || httpVal === undefined) {
            tdHttp.textContent = '—';
          } else {
            const httpTone = httpVal === 200 ? 'pass' : httpVal >= 300 && httpVal < 400 ? 'warn' : 'fail';
            tdHttp.appendChild(createStatusBadge(httpTone, String(httpVal)));
          }
          tr.appendChild(tdHttp);

          // Col 4: Title
          const tdTitle = document.createElement('td');
          tdTitle.appendChild(createStatusBadge(ch.title?.status));
          if (ch.title?.actual) {
            const tSub = document.createElement('div');
            tSub.style.fontSize = '0.72rem';
            tSub.style.color = 'var(--vp-muted)';
            tSub.style.marginTop = '0.18rem';
            tSub.textContent = truncateText(ch.title.actual, 42);
            tdTitle.appendChild(tSub);
          }
          tr.appendChild(tdTitle);

          // Col 5: Meta Description
          const tdMeta = document.createElement('td');
          tdMeta.appendChild(createStatusBadge(ch.metaDescription?.status));
          tr.appendChild(tdMeta);

          // Col 6: Canonical
          const tdCanon = document.createElement('td');
          tdCanon.appendChild(createStatusBadge(ch.canonical?.status));
          if (ch.canonical?.actual) {
            const cSub = document.createElement('div');
            cSub.className = 'vp-ver-path-code';
            cSub.style.color = 'var(--vp-muted)';
            cSub.style.marginTop = '0.18rem';
            cSub.textContent = truncateText(ch.canonical.actual, 36);
            tdCanon.appendChild(cSub);
          }
          tr.appendChild(tdCanon);

          // Col 7: JSON-LD
          const tdJsonLd = document.createElement('td');
          tdJsonLd.appendChild(createStatusBadge(ch.jsonLd?.status));
          const ldTypes = Array.isArray(ch.jsonLd?.types) ? ch.jsonLd.types : [];
          if (ldTypes.length > 0) {
            const ldSub = document.createElement('div');
            ldSub.style.fontSize = '0.72rem';
            ldSub.style.color = 'var(--vp-muted)';
            ldSub.style.marginTop = '0.18rem';
            ldSub.textContent = truncateText(ldTypes.join(', '), 44);
            tdJsonLd.appendChild(ldSub);
          }
          tr.appendChild(tdJsonLd);

          // Col 8: Images
          const tdImgs = document.createElement('td');
          const imgStatus = ch.images?.status || 'skipped';
          const imgCheckedCnt = Number(ch.images?.checked ?? 0);
          const imgOkCnt = Number(ch.images?.ok ?? 0);
          const imgLabel = imgStatus === 'skipped' ? 'SKIP' : `${imgOkCnt}/${imgCheckedCnt}`;
          tdImgs.appendChild(createStatusBadge(imgStatus, imgLabel));
          tr.appendChild(tdImgs);

          tableBody.appendChild(tr);
        });
      };

      filterSpecs.forEach((spec) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `vp-ver-filter-btn${spec.key === activeFilter ? ' active' : ''}`;
        btn.textContent = spec.label;
        btn.addEventListener('click', () => {
          activeFilter = spec.key;
          filterButtons.forEach((b) => b.classList.toggle('active', b === btn));
          renderFilteredRows();
        });
        filterButtons.push(btn);
        filterWrap.appendChild(btn);
      });
      pillBar.appendChild(filterWrap);
      wrapper.appendChild(pillBar);

      // 4. Audited URLs Table (.vp-table)
      const tableWrap = document.createElement('div');
      tableWrap.style.overflowX = 'auto';
      const table = document.createElement('table');
      table.className = 'vp-table';
      table.style.boxShadow = 'none';

      const thead = document.createElement('thead');
      const headTr = document.createElement('tr');
      ['Status', 'URL & Redirect', 'HTTP', 'Title', 'Meta', 'Canonical', 'JSON-LD', 'Images'].forEach((colLabel) => {
        const th = document.createElement('th');
        th.textContent = colLabel;
        headTr.appendChild(th);
      });
      thead.appendChild(headTr);
      table.appendChild(thead);
      table.appendChild(tableBody);
      tableWrap.appendChild(table);
      wrapper.appendChild(tableWrap);

      renderFilteredRows();
      container.appendChild(wrapper);
    };

    // Load Auto-Manifest JSON into editor textarea
    previewManifestBtn?.addEventListener('click', async () => {
      const limit = Math.max(1, Math.min(50, Number(maxEntriesIn?.value) || 50));
      setImportFormBusy(verifyForm, true, [runBtn, previewManifestBtn]);
      renderMigrationStatus(verifyResultEl, 'Generating auto-manifest from published content & 301 redirects...');
      try {
        const res = await fetch(`/api/admin/import/verify/auto-manifest?limit=${encodeURIComponent(String(limit))}`, {
          method: 'GET',
          headers: apiHeaders({ Accept: 'application/json' }),
        });
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok || !json.manifest) {
          renderMigrationStatus(verifyResultEl, json.error || `Failed to load auto-manifest (HTTP ${res.status})`, 'error');
          return;
        }
        if (sourceModeSel) sourceModeSel.value = 'manifest';
        if (manifestFileIn) manifestFileIn.value = '';
        if (manifestJsonIn) manifestJsonIn.value = JSON.stringify(json.manifest, null, 2);
        syncVerifyVisibility();
        const entryCount = Array.isArray(json.manifest.entries) ? json.manifest.entries.length : 0;
        renderMigrationStatus(
          verifyResultEl,
          `Loaded auto-manifest with ${entryCount} published entry(ies). Inspect or edit above, then click Run Post-Migration SEO Audit.`
        );
        toast(`Loaded ${entryCount} entries into manifest JSON`);
      } catch {
        renderMigrationStatus(verifyResultEl, 'Network error while loading auto-manifest.', 'error');
      } finally {
        setImportFormBusy(verifyForm, false, [runBtn, previewManifestBtn]);
      }
    });

    // Run SEO Audit submit handler
    verifyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const sourceMode = sourceModeSel?.value || 'auto';
      const targetMode = targetModeSel?.value || 'local';
      const targetUrl = (targetUrlIn?.value || '').trim();
      const checkImages = Boolean(checkImagesIn?.checked);
      const includeDrafts = Boolean(includeDraftsIn?.checked);
      const maxEntries = Math.max(1, Math.min(50, Number(maxEntriesIn?.value) || 50));
      const hasFile = Boolean(manifestFileIn?.files?.length);
      const manifestText = (manifestJsonIn?.value || '').trim();

      if (sourceMode === 'manifest' && !hasFile && !manifestText) {
        renderMigrationStatus(verifyResultEl, 'Please upload a migration-manifest.json file or paste manifest JSON.', 'error');
        return;
      }
      if (targetMode === 'external' && !targetUrl) {
        renderMigrationStatus(verifyResultEl, 'Please enter an HTTPS external target URL.', 'error');
        return;
      }

      setMigrationStepActive(1);
      renderMigrationStatus(
        verifyResultEl,
        targetMode === 'external'
          ? `Auditing ${targetUrl} (SSRF-guarded)...`
          : 'Running in-process post-migration SEO audit...'
      );
      setImportFormBusy(verifyForm, true, [runBtn, previewManifestBtn]);

      try {
        let fetchOpts;
        if (sourceMode === 'manifest' && hasFile) {
          const fd = new FormData();
          fd.set('source_mode', 'manifest');
          fd.set('target_mode', targetMode);
          if (targetMode === 'external') fd.set('target_url', targetUrl);
          fd.set('manifest_file', manifestFileIn.files[0]);
          fd.set('check_images', checkImages ? '1' : '0');
          fd.set('include_drafts', includeDrafts ? '1' : '0');
          fd.set('max_entries', String(maxEntries));
          fetchOpts = {
            method: 'POST',
            headers: apiHeaders({ Accept: 'application/json' }),
            body: fd,
          };
        } else {
          const bodyPayload = {
            source_mode: sourceMode,
            target_mode: targetMode,
            check_images: checkImages,
            include_drafts: includeDrafts,
            max_entries: maxEntries,
          };
          if (targetMode === 'external') bodyPayload.target_url = targetUrl;
          if (sourceMode === 'manifest') bodyPayload.manifest_json = manifestText;
          fetchOpts = {
            method: 'POST',
            headers: apiHeaders({
              'Content-Type': 'application/json',
              Accept: 'application/json',
            }),
            body: JSON.stringify(bodyPayload),
          };
        }

        const res = await fetch('/api/admin/import/verify', fetchOpts);
        const json = await parseImportJsonSafe(res);
        if (!res.ok || !json.ok) {
          renderMigrationStatus(verifyResultEl, json.error || `SEO verification failed (HTTP ${res.status})`, 'error');
          return;
        }
        setMigrationStepActive(2);
        renderVerifyReport(verifyResultEl, json);
        const sc = Number(json.report?.summary?.score ?? 0);
        toast(`SEO audit complete — Score ${sc}/100`);
      } catch {
        renderMigrationStatus(verifyResultEl, 'Network error while running SEO verification audit.', 'error');
      } finally {
        setImportFormBusy(verifyForm, false, [runBtn, previewManifestBtn]);
      }
    });
  }

  // 13. Native HTML5 Canvas Image Editor (Crop / Aspect Ratio / Rotate / Flip / Resize)
  const ieModal = document.getElementById('media-image-editor-modal');
  if (ieModal) {
    const ieCanvas = document.getElementById('ie-canvas');
    const ieCtx = ieCanvas?.getContext('2d');
    const ieStage = document.getElementById('ie-crop-stage');
    const ieRect = document.getElementById('ie-crop-rect');
    const ieHandle = document.getElementById('ie-crop-handle');
    const ieOutW = document.getElementById('ie-out-w');
    const ieOutH = document.getElementById('ie-out-h');
    const ieOutFormat = document.getElementById('ie-out-format');
    const ieStatus = document.getElementById('ie-status');
    const ieFocalDot = document.getElementById('ie-focal-dot');
    const ieFocalXIn = document.getElementById('ie-focal-x');
    const ieFocalYIn = document.getElementById('ie-focal-y');
    const ieSaveFocalBtn = document.getElementById('ie-save-focal-btn');

    let ieMedia = null;
    let ieOnSaved = null;
    let ieSourceImg = null;
    let ieRotation = 0; // 0, 90, 180, 270
    let ieFlipH = false;
    let ieFlipV = false;
    let ieAspect = null; // null or width/height ratio
    let ieCrop = { x: 0, y: 0, w: 1, h: 1 }; // normalized 0..1 of transformed canvas
    let ieFocal = { x: 50, y: 50 }; // 0..100 percentage
    let ieFocalDragging = false;
    let ieNaturalW = 0;
    let ieNaturalH = 0;
    let ieDragMode = null;
    let ieDragStart = null;

    function syncFocalPointUI() {
      ieFocal.x = Math.max(0, Math.min(100, Math.round(Number(ieFocal.x) || 0)));
      ieFocal.y = Math.max(0, Math.min(100, Math.round(Number(ieFocal.y) || 0)));
      if (ieFocalXIn) ieFocalXIn.value = String(ieFocal.x);
      if (ieFocalYIn) ieFocalYIn.value = String(ieFocal.y);
      if (ieFocalDot) {
        ieFocalDot.style.left = ieFocal.x + '%';
        ieFocalDot.style.top = ieFocal.y + '%';
      }
    }

    function updateFocalFromClientPoint(clientX, clientY) {
      const targetRect = (ieCanvas || ieStage)?.getBoundingClientRect();
      if (!targetRect || !targetRect.width || !targetRect.height) return;
      ieFocal.x = Math.max(0, Math.min(100, Math.round(((clientX - targetRect.left) / targetRect.width) * 100)));
      ieFocal.y = Math.max(0, Math.min(100, Math.round(((clientY - targetRect.top) / targetRect.height) * 100)));
      syncFocalPointUI();
    }

    ieFocalDot?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      ieFocalDragging = true;
      ieFocalDot.setPointerCapture?.(e.pointerId);
    });
    ieStage?.addEventListener('pointerdown', (e) => {
      if (e.shiftKey && e.target !== ieFocalDot) {
        e.preventDefault();
        e.stopPropagation();
        updateFocalFromClientPoint(e.clientX, e.clientY);
        ieFocalDragging = true;
      }
    });
    ieFocalXIn?.addEventListener('input', () => {
      ieFocal.x = Number(ieFocalXIn.value);
      syncFocalPointUI();
    });
    ieFocalYIn?.addEventListener('input', () => {
      ieFocal.y = Number(ieFocalYIn.value);
      syncFocalPointUI();
    });

    ieSaveFocalBtn?.addEventListener('click', async () => {
      if (!ieMedia?.id) return;
      if (ieStatus) ieStatus.textContent = 'Saving focal point...';
      ieSaveFocalBtn.disabled = true;
      try {
        const res = await fetch('/api/admin/media/focal', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ id: Number(ieMedia.id), focal_x: ieFocal.x, focal_y: ieFocal.y }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          if (ieStatus) ieStatus.textContent = json.error || 'Focal save failed';
          return;
        }
        ieMedia.focal_x = ieFocal.x;
        ieMedia.focal_y = ieFocal.y;
        document.querySelectorAll('.media-item-trigger').forEach((card) => {
          try {
            const m = JSON.parse(card.getAttribute('data-media') || '{}');
            if (Number(m.id) === Number(ieMedia.id)) {
              m.focal_x = ieFocal.x;
              m.focal_y = ieFocal.y;
              card.setAttribute('data-media', JSON.stringify(m));
              card.setAttribute('data-focal-x', String(ieFocal.x));
              card.setAttribute('data-focal-y', String(ieFocal.y));
              const im = card.querySelector('img');
              if (im) im.style.objectPosition = `${ieFocal.x}% ${ieFocal.y}%`;
            }
          } catch {}
        });
        const mmPrevImg = document.querySelector('#mm-preview img');
        if (mmPrevImg) mmPrevImg.style.objectPosition = `${ieFocal.x}% ${ieFocal.y}%`;
        if (ieStatus) ieStatus.textContent = `Focal point saved (${ieFocal.x}%, ${ieFocal.y}%) ✓`;
        toast(`Focal point saved (${ieFocal.x}%, ${ieFocal.y}%) ✓`);
      } catch {
        if (ieStatus) ieStatus.textContent = 'Network error';
      } finally {
        ieSaveFocalBtn.disabled = false;
      }
    });

    function getTransformedSize() {
      const swap = ieRotation === 90 || ieRotation === 270;
      const w = swap ? ieNaturalH : ieNaturalW;
      const h = swap ? ieNaturalW : ieNaturalH;
      return { w: Math.max(1, w), h: Math.max(1, h) };
    }

    function syncCropOverlayAndInputs() {
      if (!ieCanvas || !ieRect) return;
      const dispW = ieCanvas.clientWidth || ieCanvas.width || 1;
      const dispH = ieCanvas.clientHeight || ieCanvas.height || 1;
      ieRect.style.left = Math.round(ieCrop.x * dispW) + 'px';
      ieRect.style.top = Math.round(ieCrop.y * dispH) + 'px';
      ieRect.style.width = Math.max(20, Math.round(ieCrop.w * dispW)) + 'px';
      ieRect.style.height = Math.max(20, Math.round(ieCrop.h * dispH)) + 'px';
      const { w, h } = getTransformedSize();
      if (ieOutW) ieOutW.value = String(Math.max(32, Math.round(ieCrop.w * w)));
      if (ieOutH) ieOutH.value = String(Math.max(32, Math.round(ieCrop.h * h)));
    }

    function renderTransformedPreview() {
      if (!ieCanvas || !ieCtx || !ieSourceImg) return;
      const { w, h } = getTransformedSize();
      const maxDim = 820;
      const scale = Math.min(1, maxDim / Math.max(w, h));
      ieCanvas.width = Math.max(1, Math.round(w * scale));
      ieCanvas.height = Math.max(1, Math.round(h * scale));
      ieCtx.save();
      ieCtx.clearRect(0, 0, ieCanvas.width, ieCanvas.height);
      ieCtx.translate(ieCanvas.width / 2, ieCanvas.height / 2);
      ieCtx.rotate((ieRotation * Math.PI) / 180);
      ieCtx.scale(ieFlipH ? -1 : 1, ieFlipV ? -1 : 1);
      const drawW = ieRotation === 90 || ieRotation === 270 ? ieCanvas.height : ieCanvas.width;
      const drawH = ieRotation === 90 || ieRotation === 270 ? ieCanvas.width : ieCanvas.height;
      ieCtx.drawImage(ieSourceImg, -drawW / 2, -drawH / 2, drawW, drawH);
      ieCtx.restore();
      syncCropOverlayAndInputs();
    }

    function applyAspectRatio(ratio) {
      ieAspect = ratio;
      const { w, h } = getTransformedSize();
      if (!ratio) {
        ieCrop = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
      } else {
        const imgRatio = w / h;
        let cw = 0.85;
        let ch = (cw * imgRatio) / ratio;
        if (ch > 0.85) {
          ch = 0.85;
          cw = (ch * ratio) / imgRatio;
        }
        ieCrop = { x: (1 - cw) / 2, y: (1 - ch) / 2, w: cw, h: ch };
      }
      syncCropOverlayAndInputs();
    }

    ieModal.querySelectorAll('.ie-aspect-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        ieModal.querySelectorAll('.ie-aspect-btn').forEach((b) => b.classList.toggle('btn-primary', b === btn));
        const val = btn.getAttribute('data-aspect');
        if (val === 'free') applyAspectRatio(null);
        else {
          const [rw, rh] = val.split(':').map(Number);
          applyAspectRatio(rw / rh);
        }
      });
    });

    document.getElementById('ie-rot-left')?.addEventListener('click', () => {
      if (!ieSourceImg) return;
      ieRotation = (ieRotation + 270) % 360;
      if (ieAspect) applyAspectRatio(ieAspect);
      else ieCrop = { x: 0, y: 0, w: 1, h: 1 };
      renderTransformedPreview();
    });
    document.getElementById('ie-rot-right')?.addEventListener('click', () => {
      if (!ieSourceImg) return;
      ieRotation = (ieRotation + 90) % 360;
      if (ieAspect) applyAspectRatio(ieAspect);
      else ieCrop = { x: 0, y: 0, w: 1, h: 1 };
      renderTransformedPreview();
    });
    document.getElementById('ie-flip-h')?.addEventListener('click', () => {
      if (!ieSourceImg) return;
      ieFlipH = !ieFlipH;
      renderTransformedPreview();
    });
    document.getElementById('ie-flip-v')?.addEventListener('click', () => {
      if (!ieSourceImg) return;
      ieFlipV = !ieFlipV;
      renderTransformedPreview();
    });
    document.getElementById('ie-reset-btn')?.addEventListener('click', () => {
      if (!ieSourceImg) return;
      ieRotation = 0;
      ieFlipH = false;
      ieFlipV = false;
      ieAspect = null;
      ieCrop = { x: 0, y: 0, w: 1, h: 1 };
      ieModal.querySelectorAll('.ie-aspect-btn').forEach((b) => b.classList.toggle('btn-primary', b.getAttribute('data-aspect') === 'free'));
      renderTransformedPreview();
    });

    // Pointer drag & resize for crop rectangle
    ieRect?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ieDragMode = e.target === ieHandle ? 'resize' : 'move';
      ieDragStart = {
        px: e.clientX,
        py: e.clientY,
        crop: { ...ieCrop },
        dispW: ieCanvas?.clientWidth || 1,
        dispH: ieCanvas?.clientHeight || 1,
      };
      ieRect.setPointerCapture?.(e.pointerId);
    });
    window.addEventListener('pointermove', (e) => {
      if (ieFocalDragging) {
        updateFocalFromClientPoint(e.clientX, e.clientY);
        return;
      }
      if (!ieDragMode || !ieDragStart) return;
      const dx = (e.clientX - ieDragStart.px) / ieDragStart.dispW;
      const dy = (e.clientY - ieDragStart.py) / ieDragStart.dispH;
      if (ieDragMode === 'move') {
        ieCrop.x = Math.max(0, Math.min(1 - ieCrop.w, ieDragStart.crop.x + dx));
        ieCrop.y = Math.max(0, Math.min(1 - ieCrop.h, ieDragStart.crop.y + dy));
      } else if (ieDragMode === 'resize') {
        let nw = Math.max(0.08, Math.min(1 - ieCrop.x, ieDragStart.crop.w + dx));
        let nh = Math.max(0.08, Math.min(1 - ieCrop.y, ieDragStart.crop.h + dy));
        if (ieAspect) {
          const { w, h } = getTransformedSize();
          nh = (nw * (w / h)) / ieAspect;
          if (ieCrop.y + nh > 1) {
            nh = 1 - ieCrop.y;
            nw = (nh * ieAspect) / (w / h);
          }
        }
        ieCrop.w = Math.max(0.05, nw);
        ieCrop.h = Math.max(0.05, nh);
      }
      syncCropOverlayAndInputs();
    });
    window.addEventListener('pointerup', () => {
      ieFocalDragging = false;
      ieDragMode = null;
      ieDragStart = null;
    });

    const ieSaveCopyBtn = document.getElementById('ie-save-copy-btn');
    const ieSaveReplaceBtn = document.getElementById('ie-save-replace-btn');
    let ieLoadToken = 0;
    const setIeSaveEnabled = (ready) => {
      if (ieSaveCopyBtn) ieSaveCopyBtn.disabled = !ready;
      if (ieSaveReplaceBtn) ieSaveReplaceBtn.disabled = !ready;
    };

    async function saveEditedImage(mode) {
      if (!ieMedia || !ieSourceImg || ieNaturalW <= 0 || ieNaturalH <= 0) return;
      setIeSaveEnabled(false);
      if (ieSaveFocalBtn) ieSaveFocalBtn.disabled = true;
      if (ieStatus) ieStatus.textContent = 'Processing...';
      try {
        const { w: fullW, h: fullH } = getTransformedSize();
        const tmp = document.createElement('canvas');
        tmp.width = fullW;
        tmp.height = fullH;
        const tCtx = tmp.getContext('2d');
        tCtx.translate(fullW / 2, fullH / 2);
        tCtx.rotate((ieRotation * Math.PI) / 180);
        tCtx.scale(ieFlipH ? -1 : 1, ieFlipV ? -1 : 1);
        tCtx.drawImage(ieSourceImg, -ieNaturalW / 2, -ieNaturalH / 2, ieNaturalW, ieNaturalH);

        const sx = Math.round(ieCrop.x * fullW);
        const sy = Math.round(ieCrop.y * fullH);
        const sw = Math.max(1, Math.round(ieCrop.w * fullW));
        const sh = Math.max(1, Math.round(ieCrop.h * fullH));
        const outW = Math.min(4096, Math.max(32, Number(ieOutW?.value || sw) || sw));
        const outH = Math.min(4096, Math.max(32, Number(ieOutH?.value || sh) || sh));

        const outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const outCtx = outCanvas.getContext('2d');
        outCtx.drawImage(tmp, sx, sy, sw, sh, 0, 0, outW, outH);

        const mime = ieOutFormat?.value || 'image/webp';
        const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';
        const blob = await new Promise((resolve) => outCanvas.toBlob(resolve, mime, 0.91));
        if (!blob) {
          if (ieStatus) ieStatus.textContent = 'Export failed';
          return;
        }
        const fd = new FormData();
        fd.set('id', String(ieMedia.id));
        fd.set('mode', mode);
        fd.set('dimensions', `${outW}x${outH}`);
        fd.set('file', blob, `edited.${ext}`);
        const res = await fetch('/api/admin/media/edit-image', { method: 'POST', body: fd });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          if (ieStatus) ieStatus.textContent = json.error || 'Save failed';
          return;
        }
        if (ieStatus) ieStatus.textContent = '';
        ieModal.classList.remove('open');
        toast(mode === 'replace' ? 'Image updated ✓' : 'Edited copy saved ✓');
        if (typeof ieOnSaved === 'function') ieOnSaved(json.item);
      } catch {
        if (ieStatus) ieStatus.textContent = 'Network error';
      } finally {
        setIeSaveEnabled(Boolean(ieSourceImg));
        if (ieSaveFocalBtn) ieSaveFocalBtn.disabled = false;
      }
    }

    ieSaveCopyBtn?.addEventListener('click', () => saveEditedImage('copy'));
    ieSaveReplaceBtn?.addEventListener('click', () => saveEditedImage('replace'));
    document.getElementById('ie-close-btn')?.addEventListener('click', () => ieModal.classList.remove('open'));
    ieModal.addEventListener('click', (e) => { if (e.target === ieModal) ieModal.classList.remove('open'); });

    window.__vpOpenImageEditor = (mediaObj, onSavedCb) => {
      if (!mediaObj?.storage_key) return;
      const myLoadToken = ++ieLoadToken;
      ieSourceImg = null;
      ieNaturalW = 0;
      ieNaturalH = 0;
      setIeSaveEnabled(false);
      if (ieCanvas && ieCtx) {
        ieCtx.clearRect(0, 0, ieCanvas.width || 1, ieCanvas.height || 1);
      }
      ieMedia = mediaObj;
      ieOnSaved = onSavedCb || null;
      ieRotation = 0;
      ieFlipH = false;
      ieFlipV = false;
      ieAspect = null;
      ieCrop = { x: 0, y: 0, w: 1, h: 1 };
      ieModal.querySelectorAll('.ie-aspect-btn').forEach((b) => b.classList.toggle('btn-primary', b.getAttribute('data-aspect') === 'free'));
      ieFocal = {
        x: Number.isFinite(Number(mediaObj.focal_x)) ? Number(mediaObj.focal_x) : 50,
        y: Number.isFinite(Number(mediaObj.focal_y)) ? Number(mediaObj.focal_y) : 50,
      };
      syncFocalPointUI();
      if (ieStatus) ieStatus.textContent = L('loading', 'Loading image...');
      ieModal.classList.add('open');
      const img = new Image();
      img.onload = () => {
        if (myLoadToken !== ieLoadToken) return;
        ieSourceImg = img;
        ieNaturalW = img.naturalWidth || img.width;
        ieNaturalH = img.naturalHeight || img.height;
        setIeSaveEnabled(ieNaturalW > 0 && ieNaturalH > 0);
        if (ieStatus) ieStatus.textContent = `${ieNaturalW}×${ieNaturalH}px`;
        renderTransformedPreview();
      };
      img.onerror = () => {
        if (myLoadToken !== ieLoadToken) return;
        ieSourceImg = null;
        ieNaturalW = 0;
        ieNaturalH = 0;
        setIeSaveEnabled(false);
        if (ieStatus) ieStatus.textContent = 'Could not load image';
      };
      img.src = '/media/' + encodeMediaPath(mediaObj.storage_key) + '?v=' + Date.now();
    };
  }

  // Lot 6A: Dynamic Social Links repeater in Settings -> Social
  const socialList = document.getElementById('social-links-list');
  const addSocialBtn = document.getElementById('add-social-link-btn');
  if (socialList && addSocialBtn) {
    const bindRemove = (btn) => {
      btn.addEventListener('click', () => {
        const row = btn.closest('.vp-social-row');
        if (!row) return;
        if (socialList.querySelectorAll('.vp-social-row').length > 1) {
          row.remove();
        } else {
          row.querySelectorAll('input').forEach((inp) => { inp.value = ''; });
        }
      });
    };
    socialList.querySelectorAll('.social-remove-btn').forEach(bindRemove);
    addSocialBtn.addEventListener('click', () => {
      const row = document.createElement('div');
      row.className = 'vp-social-row';
      const lbl = document.createElement('input');
      lbl.type = 'text';
      lbl.name = 'social_label[]';
      lbl.maxLength = 60;
      lbl.placeholder = socialList.dataset.phPlatform || 'Platform (e.g. TikTok, Discord...)';
      const url = document.createElement('input');
      url.type = 'url';
      url.name = 'social_url[]';
      url.maxLength = 260;
      url.placeholder = socialList.dataset.phUrl || 'https://...';
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'btn btn-sm btn-danger social-remove-btn';
      rm.textContent = socialList.dataset.removeLabel || 'Remove';
      bindRemove(rm);
      row.append(lbl, url, rm);
      socialList.appendChild(row);
      lbl.focus();
    });
  }

  // Lot 6A: Toggle Rich JSON-LD Schema sub-fields in Editor SEO Inspector
  document.querySelectorAll('.vp-schema-type-select').forEach((sel) => {
    const syncSchemaPanels = () => {
      const lang = sel.dataset.lang || 'en';
      const val = sel.value || 'Article';
      document.querySelectorAll(`.vp-schema-fields[data-schema-panel="${lang}"]`).forEach((box) => {
        box.style.display = box.dataset.schemaFor === val ? 'block' : 'none';
      });
    };
    sel.addEventListener('change', syncSchemaPanels);
    syncSchemaPanels();
  });

  // Lot 6B / UX 2027: Gap-Free Multi-Zone Dashboard (Always-On Drag & Drop, Per-Widget Collapse, Show/Hide, Per-User Persistence)
  const dashBoard = document.getElementById('vp-dash-board');
  if (dashBoard) {
    const dashUserId = dashBoard.getAttribute('data-user-id') || '0';
    const dashStorageKey = `vyplo_dash_layout_v2_${dashUserId}`;
    const legacyStorageKey = `vyplo_dash_layout_v1_${dashUserId}`;
    const customizerPanel = document.getElementById('dash-customizer-panel');
    const customizeBtn = document.getElementById('dash-customize-btn');
    const resetBtn = document.getElementById('dash-reset-btn');
    const doneBtn = document.getElementById('dash-done-btn');

    const getZones = () => Array.from(dashBoard.querySelectorAll('.vp-dash-zone[data-zone]'));
    const getWidgets = () => Array.from(dashBoard.querySelectorAll('.vp-dash-widget'));
    const snapshotZones = () => {
      const out = {};
      getZones().forEach((z) => {
        const key = z.getAttribute('data-zone');
        if (key) {
          out[key] = Array.from(z.querySelectorAll(':scope > .vp-dash-widget'))
            .map((w) => w.getAttribute('data-dash-widget'))
            .filter(Boolean);
        }
      });
      return out;
    };
    const defaultZones = snapshotZones();

    const saveDashLayout = () => {
      const zones = snapshotZones();
      const hidden = getWidgets()
        .filter((w) => w.classList.contains('vp-dash-hidden'))
        .map((w) => w.getAttribute('data-dash-widget'))
        .filter(Boolean);
      const collapsed = getWidgets()
        .filter((w) => w.classList.contains('vp-dash-collapsed'))
        .map((w) => w.getAttribute('data-dash-widget'))
        .filter(Boolean);
      try {
        localStorage.setItem(dashStorageKey, JSON.stringify({ zones, hidden, collapsed }));
      } catch {}
    };

    const syncToggleCheckboxes = () => {
      const hiddenSet = new Set(
        getWidgets()
          .filter((w) => w.classList.contains('vp-dash-hidden'))
          .map((w) => w.getAttribute('data-dash-widget'))
      );
      document.querySelectorAll('.dash-widget-toggle').forEach((cb) => {
        const id = cb.getAttribute('data-widget');
        cb.checked = !hiddenSet.has(id);
      });
    };

    const applyDashLayout = (layout) => {
      if (!layout || typeof layout !== 'object') return;
      const byId = new Map(getWidgets().map((w) => [w.getAttribute('data-dash-widget'), w]));
      const zoneEls = new Map(getZones().map((z) => [z.getAttribute('data-zone'), z]));
      const seen = new Set();
      if (layout.zones && typeof layout.zones === 'object') {
        Object.entries(layout.zones).forEach(([zoneKey, ids]) => {
          const zEl = zoneEls.get(zoneKey);
          if (!zEl || !Array.isArray(ids)) return;
          ids.forEach((id) => {
            const el = byId.get(id);
            if (el && !seen.has(id)) {
              zEl.appendChild(el);
              seen.add(id);
            }
          });
        });
      }
      // Place any remaining widgets into their default zone
      Object.entries(defaultZones).forEach(([zoneKey, ids]) => {
        const zEl = zoneEls.get(zoneKey);
        if (!zEl) return;
        ids.forEach((id) => {
          const el = byId.get(id);
          if (el && !seen.has(id)) {
            zEl.appendChild(el);
            seen.add(id);
          }
        });
      });
      const hiddenSet = new Set(Array.isArray(layout.hidden) ? layout.hidden : []);
      const collapsedSet = new Set(Array.isArray(layout.collapsed) ? layout.collapsed : []);
      getWidgets().forEach((w) => {
        const id = w.getAttribute('data-dash-widget');
        w.classList.toggle('vp-dash-hidden', hiddenSet.has(id));
        const isCollapsed = collapsedSet.has(id);
        w.classList.toggle('vp-dash-collapsed', isCollapsed);
        w.querySelector('.dash-collapse-btn')?.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
      });
      syncToggleCheckboxes();
    };

    try {
      const rawV2 = localStorage.getItem(dashStorageKey);
      if (rawV2) {
        applyDashLayout(JSON.parse(rawV2));
      } else {
        const rawV1 = localStorage.getItem(legacyStorageKey);
        if (rawV1) {
          const old = JSON.parse(rawV1);
          applyDashLayout({ zones: defaultZones, hidden: old?.hidden || [], collapsed: old?.collapsed || [] });
        }
      }
    } catch {}

    const setEditingMode = (open) => {
      customizerPanel?.classList.toggle('open', open);
      dashBoard.classList.toggle('vp-dash-editing', open);
      customizeBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
    };

    customizeBtn?.addEventListener('click', () => {
      setEditingMode(!customizerPanel?.classList.contains('open'));
    });
    doneBtn?.addEventListener('click', () => setEditingMode(false));
    resetBtn?.addEventListener('click', () => {
      try {
        localStorage.removeItem(dashStorageKey);
        localStorage.removeItem(legacyStorageKey);
      } catch {}
      applyDashLayout({ zones: defaultZones, hidden: [], collapsed: [] });
    });

    document.querySelectorAll('.dash-widget-toggle').forEach((cb) => {
      cb.addEventListener('change', () => {
        const id = cb.getAttribute('data-widget');
        const widget = dashBoard.querySelector(`.vp-dash-widget[data-dash-widget="${CSS.escape(id || '')}"]`);
        if (!widget) return;
        widget.classList.toggle('vp-dash-hidden', !cb.checked);
        saveDashLayout();
      });
    });

    dashBoard.addEventListener('click', (e) => {
      const collapseBtn = e.target.closest?.('.dash-collapse-btn');
      if (collapseBtn) {
        const widget = collapseBtn.closest('.vp-dash-widget');
        if (widget) {
          const isCollapsed = widget.classList.toggle('vp-dash-collapsed');
          collapseBtn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
          saveDashLayout();
        }
        return;
      }
      const hideBtn = e.target.closest?.('.dash-hide-btn');
      if (hideBtn) {
        const id = hideBtn.getAttribute('data-widget');
        const widget = dashBoard.querySelector(`.vp-dash-widget[data-dash-widget="${CSS.escape(id || '')}"]`);
        if (widget) {
          widget.classList.add('vp-dash-hidden');
          syncToggleCheckboxes();
          saveDashLayout();
        }
        return;
      }
      const upBtn = e.target.closest?.('.dash-move-up');
      if (upBtn) {
        const widget = upBtn.closest('.vp-dash-widget');
        const parentZone = widget?.parentElement;
        if (!widget || !parentZone) return;
        let prev = widget.previousElementSibling;
        while (prev && prev.classList.contains('vp-dash-hidden')) prev = prev.previousElementSibling;
        if (prev) {
          parentZone.insertBefore(widget, prev);
          saveDashLayout();
        }
        return;
      }
      const downBtn = e.target.closest?.('.dash-move-down');
      if (downBtn) {
        const widget = downBtn.closest('.vp-dash-widget');
        const parentZone = widget?.parentElement;
        if (!widget || !parentZone) return;
        let next = widget.nextElementSibling;
        while (next && next.classList.contains('vp-dash-hidden')) next = next.nextElementSibling;
        if (next) {
          parentZone.insertBefore(next, widget);
          saveDashLayout();
        }
      }
    });

    // Always-On Direct Box Drag & Drop across Top Full-Width, Col 1 & Col 2
    let dragWidget = null;
    const clearDragHighlights = () => {
      getWidgets().forEach((w) => w.classList.remove('drag-over-top', 'drag-over-bottom'));
      getZones().forEach((z) => z.classList.remove('zone-over'));
    };
    getWidgets().forEach((widget) => {
      widget.addEventListener('dragstart', (e) => {
        const tag = e.target?.tagName;
        if (tag && ['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'BUTTON', 'A'].includes(tag)) {
          e.preventDefault();
          return;
        }
        if (e.target?.closest?.('.vp-spark-stage, .vp-donut-wrap')) {
          e.preventDefault();
          return;
        }
        dragWidget = widget;
        widget.classList.add('dragging');
        dashBoard.classList.add('vp-dash-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', widget.getAttribute('data-dash-widget') || '');
        }
      });
      widget.addEventListener('dragover', (e) => {
        if (!dragWidget || dragWidget === widget) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const r = widget.getBoundingClientRect();
        const isTopHalf = e.clientY < r.top + r.height / 2;
        clearDragHighlights();
        widget.classList.add(isTopHalf ? 'drag-over-top' : 'drag-over-bottom');
        widget.closest('.vp-dash-zone')?.classList.add('zone-over');
      });
      widget.addEventListener('drop', (e) => {
        if (!dragWidget || dragWidget === widget) return;
        e.preventDefault();
        e.stopPropagation();
        const r = widget.getBoundingClientRect();
        const isTopHalf = e.clientY < r.top + r.height / 2;
        const zone = widget.closest('.vp-dash-zone');
        if (zone) {
          if (isTopHalf) zone.insertBefore(dragWidget, widget);
          else zone.insertBefore(dragWidget, widget.nextSibling);
          saveDashLayout();
        }
        clearDragHighlights();
      });
      widget.addEventListener('dragend', () => {
        widget.classList.remove('dragging');
        dashBoard.classList.remove('vp-dash-dragging');
        clearDragHighlights();
        dragWidget = null;
      });
    });

    getZones().forEach((zone) => {
      zone.addEventListener('dragover', (e) => {
        if (!dragWidget) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        if (!e.target?.closest?.('.vp-dash-widget')) {
          clearDragHighlights();
          zone.classList.add('zone-over');
        }
      });
      zone.addEventListener('dragleave', (e) => {
        if (!zone.contains(e.relatedTarget)) zone.classList.remove('zone-over');
      });
      zone.addEventListener('drop', (e) => {
        if (!dragWidget) return;
        e.preventDefault();
        zone.appendChild(dragWidget);
        clearDragHighlights();
        dashBoard.classList.remove('vp-dash-dragging');
        saveDashLayout();
      });
    });

    // Interactive 14-Day Area Chart (Crisp 1:1 Crosshair + Circle Dot + Floating Delta Popover)
    const sparkCard = document.getElementById('vp-dash-sparkline');
    const sparkStage = document.getElementById('vp-spark-stage');
    const sparkCrosshair = document.getElementById('vp-spark-crosshair');
    const sparkDot = document.getElementById('vp-spark-dot');
    const sparkPop = document.getElementById('vp-spark-popover');
    const sparkPopMain = document.getElementById('vp-spark-pop-main');
    const sparkPopDelta = document.getElementById('vp-spark-pop-delta');
    if (sparkCard && sparkStage && sparkCrosshair && sparkDot && sparkPop) {
      let sparkPoints = [];
      try { sparkPoints = JSON.parse(sparkCard.getAttribute('data-points') || '[]'); } catch {}
      const unit = sparkCard.getAttribute('data-unit') || 'views';
      if (Array.isArray(sparkPoints) && sparkPoints.length) {
        const showPoint = (pt) => {
          const stageRect = sparkStage.getBoundingClientRect();
          if (!stageRect.width || !stageRect.height) return;
          const pxX = (pt.xPct / 100) * stageRect.width;
          const pxY = (pt.yPct / 100) * stageRect.height;

          sparkCrosshair.style.left = Math.round(pxX) + 'px';
          sparkCrosshair.style.opacity = '1';
          sparkDot.style.left = Math.round(pxX) + 'px';
          sparkDot.style.top = Math.round(pxY) + 'px';
          sparkDot.style.opacity = '1';

          if (sparkPopMain) sparkPopMain.textContent = `${pt.label} · ${pt.val} ${unit}`;
          if (sparkPopDelta) {
            sparkPopDelta.className = 'vp-chart-pop-delta';
            if (pt.prevVal === null || pt.prevVal === undefined) {
              sparkPopDelta.textContent = 'Start of 14-day window';
              sparkPopDelta.classList.add('flat');
            } else if (pt.val === pt.prevVal) {
              sparkPopDelta.textContent = `— Same as ${pt.prevLabel}`;
              sparkPopDelta.classList.add('flat');
            } else if (pt.prevVal === 0) {
              sparkPopDelta.textContent = `▲ +${pt.val} vs ${pt.prevLabel}`;
              sparkPopDelta.classList.add('up');
            } else {
              const pct = Math.round(((pt.val - pt.prevVal) / pt.prevVal) * 100);
              if (pct >= 0) {
                sparkPopDelta.textContent = `▲ +${pct}% vs ${pt.prevLabel}`;
                sparkPopDelta.classList.add('up');
              } else {
                sparkPopDelta.textContent = `▼ ${pct}% vs ${pt.prevLabel}`;
                sparkPopDelta.classList.add('down');
              }
            }
          }
          sparkPop.classList.add('open');
          const popW = sparkPop.offsetWidth || 150;
          const clampedX = Math.max(popW / 2 + 6, Math.min(stageRect.width - popW / 2 - 6, pxX));
          const topY = Math.max(46, pxY - 14);
          sparkPop.style.left = Math.round(clampedX) + 'px';
          sparkPop.style.top = Math.round(topY) + 'px';
        };
        const hidePoint = () => {
          sparkCrosshair.style.opacity = '0';
          sparkDot.style.opacity = '0';
          sparkPop.classList.remove('open');
        };
        const onMove = (clientX) => {
          const rect = sparkStage.getBoundingClientRect();
          if (!rect.width) return;
          const relPct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
          let nearest = sparkPoints[0];
          let minDist = Math.abs(nearest.xPct - relPct);
          for (let i = 1; i < sparkPoints.length; i++) {
            const dist = Math.abs(sparkPoints[i].xPct - relPct);
            if (dist < minDist) {
              minDist = dist;
              nearest = sparkPoints[i];
            }
          }
          showPoint(nearest);
        };
        sparkStage.addEventListener('pointerdown', (e) => onMove(e.clientX));
        sparkStage.addEventListener('pointermove', (e) => onMove(e.clientX));
        sparkStage.addEventListener('mousemove', (e) => onMove(e.clientX));
        sparkStage.addEventListener('pointerleave', hidePoint);
        sparkStage.addEventListener('mouseleave', hidePoint);
      }
    }
  }

  // Generic Interactive Multi-Segment Donut Engine (Dashboard #vp-security-ring, Editor #ed-seo-donut, SEO Hub #vp-seo-analyzer-donut)
  function initInteractiveDonut(donutWrap) {
    if (!donutWrap || donutWrap.dataset.vpDonutBound === '1') return;
    const donutCenter = donutWrap.querySelector('.vp-donut-center');
    const donutVal = donutCenter?.querySelector('strong');
    const donutSub = donutCenter?.querySelector('span');
    const donutPop = donutWrap.querySelector('.vp-donut-popover');
    if (!donutCenter || !donutVal || !donutSub || !donutPop) return;
    donutWrap.dataset.vpDonutBound = '1';

    const donutPopTitle = donutPop.querySelector('.vp-donut-popover-title');
    const donutPopMeta = donutPop.querySelector('.vp-donut-popover-meta');
    const donutPopDesc = donutPop.querySelector('.vp-donut-popover-desc');

    const getIdxAttr = (el) => {
      const a = el.getAttribute('data-seg-idx');
      if (a !== null && a !== '') return Number(a);
      const b = el.getAttribute('data-seo-seg');
      if (b !== null && b !== '') return Number(b);
      return -1;
    };

    const getSegEls = () => Array.from(donutWrap.querySelectorAll('.vp-donut-seg[data-seg-idx], .vp-donut-seg[data-seo-seg]'));
    const getLegEls = () => Array.from(donutWrap.querySelectorAll('.vp-donut-legend-row[data-seg-idx], .vp-donut-legend-row[data-seo-seg]'));

    const readSegments = () => {
      try {
        const parsed = JSON.parse(donutWrap.getAttribute('data-segments') || '[]');
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };

    const activateSeg = (idx, anchorEl) => {
      const segments = readSegments();
      const seg = segments[idx];
      if (!seg) return;
      donutWrap.classList.add('is-hovering');
      getSegEls().forEach((el) => el.classList.toggle('is-active', getIdxAttr(el) === idx));
      getLegEls().forEach((el) => el.classList.toggle('is-active', getIdxAttr(el) === idx));
      donutVal.textContent = `${seg.pct}%`;
      donutSub.textContent = seg.short || seg.label || '';
      if (donutPopTitle) donutPopTitle.textContent = seg.label || '';
      if (donutPopMeta) {
        donutPopMeta.textContent = seg.status || '';
        donutPopMeta.style.color = seg.active ? (seg.color || 'var(--vp-accent)') : 'var(--vp-muted)';
      }
      if (donutPopDesc) donutPopDesc.textContent = seg.desc || '';
      donutPop.classList.add('open');
      const wrapRect = donutWrap.getBoundingClientRect();
      const aRect = (anchorEl || donutWrap).getBoundingClientRect();
      const pw = donutPop.offsetWidth || 230;
      const ph = donutPop.offsetHeight || 86;
      let left = aRect.left - wrapRect.left + aRect.width / 2 - pw / 2;
      left = Math.max(6, Math.min(Math.max(6, wrapRect.width - pw - 6), left));
      let top = aRect.top - wrapRect.top - ph - 10;
      if (top < -4 || aRect.top - ph - 10 < 54) {
        top = aRect.bottom - wrapRect.top + 8;
      }
      donutPop.style.left = Math.round(left) + 'px';
      donutPop.style.top = Math.round(top) + 'px';
    };

    const clearSeg = () => {
      donutWrap.classList.remove('is-hovering');
      getSegEls().forEach((el) => el.classList.remove('is-active'));
      getLegEls().forEach((el) => el.classList.remove('is-active'));
      const defVal = donutCenter.getAttribute('data-default-val');
      const defSub = donutCenter.getAttribute('data-default-sub');
      if (defVal !== null) donutVal.textContent = defVal;
      if (defSub !== null) donutSub.textContent = defSub;
      donutPop.classList.remove('open');
    };

    if (donutCenter.getAttribute('data-default-val') === null) {
      donutCenter.setAttribute('data-default-val', donutVal.textContent || '');
    }
    if (donutCenter.getAttribute('data-default-sub') === null) {
      donutCenter.setAttribute('data-default-sub', donutSub.textContent || '');
    }

    [...getSegEls(), ...getLegEls()].forEach((el) => {
      const idx = getIdxAttr(el);
      if (idx < 0) return;
      el.addEventListener('mouseenter', () => activateSeg(idx, el));
      el.addEventListener('focus', () => activateSeg(idx, el));
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        activateSeg(idx, el);
      });
    });
    donutWrap.addEventListener('mouseleave', clearSeg);
    donutWrap.addEventListener('focusout', (e) => {
      if (!donutWrap.contains(e.relatedTarget)) clearSeg();
    });
    document.addEventListener('pointerdown', (e) => {
      if (donutPop.classList.contains('open') && !donutWrap.contains(e.target)) clearSeg();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && donutPop.classList.contains('open')) clearSeg();
    });
  }

  document.querySelectorAll('.vp-donut-wrap').forEach(initInteractiveDonut);

  // Lot 7A: Editorial Lock Heartbeat, Takeover & Unlock + Editorial Review Workflow
  const edFormLock = document.getElementById('content-editor-form');
  const lockContentId = Number(edFormLock?.getAttribute('data-content-id') || 0);
  const lockBanner = document.getElementById('ed-lock-banner');
  const lockText = document.getElementById('ed-lock-text');
  const lockTakeoverBtn = document.getElementById('ed-lock-takeover-btn');
  if (lockContentId > 0) {
    const pingLock = async (force = false) => {
      try {
        const res = await fetch('/api/admin/content/lock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ content_id: lockContentId, force }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          if (data.lockedByOther && lockBanner) {
            lockBanner.style.display = 'flex';
            if (lockText && data.lock?.user_name) {
              lockText.textContent = `Currently being edited by ${data.lock.user_name}.`;
            }
          } else if (lockBanner) {
            lockBanner.style.display = 'none';
            if (force) toast('Editing lock acquired ✓');
          }
        }
      } catch {}
    };
    lockTakeoverBtn?.addEventListener('click', () => pingLock(true));
    if (document.visibilityState !== 'hidden') pingLock(false);
    setInterval(() => {
      if (document.visibilityState === 'visible') pingLock(false);
    }, 30000);
    window.addEventListener('pagehide', () => {
      try {
        fetch('/api/admin/content/unlock', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ content_id: lockContentId }),
          keepalive: true,
        });
      } catch {}
    });
  }

  document.querySelectorAll('.ed-review-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!lockContentId) return;
      const action = btn.getAttribute('data-review-action') || '';
      if (!action) return;
      btn.disabled = true;
      try {
        if (editorIsDirty && typeof window.__vpSaveEditorNow === 'function') {
          const okSave = await window.__vpSaveEditorNow();
          if (!okSave) {
            btn.disabled = false;
            return;
          }
        }
        const res = await fetch('/api/admin/content/review', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ content_id: lockContentId, action }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          const badge = document.getElementById('ed-review-badge');
          if (badge) {
            const stKey = data.review_status || action;
            badge.textContent = L('review_' + stKey, stKey);
            badge.className = 'badge ' + (stKey === 'in_review' ? 'badge-warn' : stKey === 'approved' ? 'badge-ok' : stKey === 'changes_requested' ? 'badge-bad' : '');
          }
          const stSel = edFormLock?.querySelector('select[name="status"]');
          if (stSel && data.status) {
            stSel.value = data.status;
            stSel.dispatchEvent(new Event('change', { bubbles: true }));
          }
          reloadSplitLivePreview();
          toast('Review status updated ✓');
        } else {
          toast(data.error || 'Action failed');
        }
      } catch {
        toast('Network error');
      } finally {
        btn.disabled = false;
      }
    });
  });

  // Lot 7B/7D: 1-Click Webhook Presets (Vercel ISR, Netlify, Cloudflare Pages, n8n/Zapier)
  document.querySelectorAll('.wh-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nameIn = document.getElementById('wh-name-in');
      const urlIn = document.getElementById('wh-url-in');
      const form = document.getElementById('wh-create-form');
      if (nameIn) nameIn.value = btn.getAttribute('data-wh-name') || '';
      if (urlIn) urlIn.value = btn.getAttribute('data-wh-url') || '';
      const evs = new Set((btn.getAttribute('data-wh-events') || '').split(',').filter(Boolean));
      form?.querySelectorAll('input[name="events"]').forEach((cb) => {
        cb.checked = evs.has(cb.value);
      });
      urlIn?.focus();
    });
  });

  // ==========================================================================
  // Lot 8E: /admin/seo Hub Interactivity (Modules, Titles, GEO, Robots, IndexNow, Headers)
  // ==========================================================================
  async function postSeoProJson(url, payload, statusEl, okMsg) {
    if (statusEl) {
      statusEl.style.color = 'var(--vp-muted)';
      statusEl.textContent = 'Saving...';
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        if (statusEl) {
          statusEl.style.color = '#10b981';
          statusEl.textContent = okMsg || 'Saved ✓';
        }
        toast(okMsg || 'SEO settings saved ✓');
        return json;
      }
      const errMsg = json.error || `Error (HTTP ${res.status})`;
      if (statusEl) {
        statusEl.style.color = '#ef4444';
        statusEl.textContent = errMsg;
      }
      toast(errMsg);
      return null;
    } catch {
      if (statusEl) {
        statusEl.style.color = '#ef4444';
        statusEl.textContent = 'Network error';
      }
      toast('Network error');
      return null;
    }
  }

  // 8E-1. SEO Modules Form
  const seoModForm = document.getElementById('seo-modules-form');
  if (seoModForm) {
    const modCountEl = document.getElementById('seo-mod-active-count');
    const modInputs = Array.from(seoModForm.querySelectorAll('input[data-module-key]'));
    const syncModuleCards = () => {
      let activeCount = 0;
      modInputs.forEach((cb) => {
        const key = cb.getAttribute('data-module-key');
        const on = cb.checked;
        if (on) activeCount++;
        const card = seoModForm.querySelector(`.vp-pro-mod-card[data-module-card="${CSS.escape(key || '')}"]`);
        card?.classList.toggle('is-enabled', on);
        const badge = seoModForm.querySelector(`[data-mod-status="${CSS.escape(key || '')}"]`);
        if (badge) {
          const lblOn = badge.getAttribute('data-lbl-active') || L('status_active', 'Active');
          const lblOff = badge.getAttribute('data-lbl-inactive') || L('status_inactive', 'Inactive');
          badge.textContent = on ? lblOn : lblOff;
          badge.className = 'badge ' + (on ? 'badge-ok' : '');
        }
      });
      if (modCountEl) {
        const lblOn = modCountEl.getAttribute('data-lbl-active') || L('status_active', 'Active');
        modCountEl.textContent = `${activeCount} / ${modInputs.length} ${lblOn}`;
        modCountEl.className = 'badge ' + (activeCount > 0 ? 'badge-ok' : '');
      }
    };
    modInputs.forEach((cb) => cb.addEventListener('change', syncModuleCards));
    seoModForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const modules = {};
      modInputs.forEach((cb) => {
        const k = cb.getAttribute('data-module-key');
        if (k) modules[k] = cb.checked;
      });
      await postSeoProJson('/api/admin/seo/pro', { section: 'modules', modules }, document.getElementById('seo-modules-status'), 'SEO modules saved ✓');
    });
  }

  // 8E-2. Titles & Meta + Local SEO Form
  const seoTitlesForm = document.getElementById('seo-titles-form');
  if (seoTitlesForm) {
    const sepPreview = document.getElementById('seo-sep-preview');
    const syncSepPreview = () => {
      if (!sepPreview) return;
      const checked = seoTitlesForm.querySelector('input[name="title_separator"]:checked');
      const sep = checked ? checked.value : '-';
      const siteName = sepPreview.getAttribute('data-site-name') || 'Vyplo';
      sepPreview.textContent = 'Preview: ';
      const strong = document.createElement('strong');
      strong.style.color = 'var(--vp-text)';
      strong.textContent = `Article Title ${sep} ${siteName}`;
      sepPreview.appendChild(strong);
    };
    seoTitlesForm.querySelectorAll('input[name="title_separator"]').forEach((r) => r.addEventListener('change', syncSepPreview));

    seoTitlesForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const checkedSep = seoTitlesForm.querySelector('input[name="title_separator"]:checked');
      const sameAsRaw = seoTitlesForm.querySelector('[name="local_seo.same_as"]')?.value || '';
      const sameAs = sameAsRaw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const payload = {
        section: 'titles',
        title_separator: checkedSep ? checkedSep.value : '-',
        noindex_empty_archives: Boolean(seoTitlesForm.querySelector('[name="noindex_empty_archives"]')?.checked),
        auto_detect_faq: Boolean(seoTitlesForm.querySelector('[name="auto_detect_faq"]')?.checked),
        default_og_image: (seoTitlesForm.querySelector('[name="default_og_image"]')?.value || '').trim(),
        twitter_card_type: seoTitlesForm.querySelector('[name="twitter_card_type"]')?.value || 'summary_large_image',
        global_robots: {
          index: Boolean(seoTitlesForm.querySelector('[name="global_robots.index"]')?.checked),
          nofollow: Boolean(seoTitlesForm.querySelector('[name="global_robots.nofollow"]')?.checked),
          noarchive: Boolean(seoTitlesForm.querySelector('[name="global_robots.noarchive"]')?.checked),
          noimageindex: Boolean(seoTitlesForm.querySelector('[name="global_robots.noimageindex"]')?.checked),
          nosnippet: Boolean(seoTitlesForm.querySelector('[name="global_robots.nosnippet"]')?.checked),
          max_snippet: Number(seoTitlesForm.querySelector('[name="global_robots.max_snippet"]')?.value ?? -1),
          max_video_preview: Number(seoTitlesForm.querySelector('[name="global_robots.max_video_preview"]')?.value ?? -1),
          max_image_preview: seoTitlesForm.querySelector('[name="global_robots.max_image_preview"]')?.value || 'large',
        },
        local_seo: {
          entity_type: seoTitlesForm.querySelector('[name="local_seo.entity_type"]')?.value || 'Organization',
          name: (seoTitlesForm.querySelector('[name="local_seo.name"]')?.value || '').trim(),
          logo_url: (seoTitlesForm.querySelector('[name="local_seo.logo_url"]')?.value || '').trim(),
          phone: (seoTitlesForm.querySelector('[name="local_seo.phone"]')?.value || '').trim(),
          address: (seoTitlesForm.querySelector('[name="local_seo.address"]')?.value || '').trim(),
          same_as: sameAs,
        },
      };
      await postSeoProJson('/api/admin/seo/pro', payload, document.getElementById('seo-titles-status'), 'Titles & Meta saved ✓');
    });
  }

  // 8E-3. GEO & AI Visibility Form
  const seoGeoForm = document.getElementById('seo-geo-form');
  if (seoGeoForm) {
    const botInputs = Array.from(seoGeoForm.querySelectorAll('input[data-ai-bot]'));
    botInputs.forEach((cb) => {
      cb.addEventListener('change', () => {
        const bot = cb.getAttribute('data-ai-bot') || '';
        const allowed = cb.checked;
        const badge = seoGeoForm.querySelector(`[data-bot-status="${CSS.escape(bot)}"]`);
        if (badge) {
          const lblAllowed = badge.getAttribute('data-lbl-allowed') || L('status_allowed', 'Allowed');
          const lblBlocked = badge.getAttribute('data-lbl-blocked') || L('status_blocked', 'Blocked');
          badge.textContent = allowed ? lblAllowed : lblBlocked;
          badge.className = 'badge ' + (allowed ? 'badge-ok' : 'badge-bad');
        }
        const card = cb.closest('.vp-bot-card');
        const dirSpan = card?.querySelector('div:last-child > span');
        if (dirSpan) dirSpan.textContent = allowed ? 'Allow: /' : 'Disallow: /';
      });
    });

    seoGeoForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ai_crawlers = {};
      botInputs.forEach((cb) => {
        const bot = cb.getAttribute('data-ai-bot');
        if (bot) ai_crawlers[bot] = cb.checked ? 'allow' : 'disallow';
      });
      const payload = {
        section: 'geo',
        llms_intro: seoGeoForm.querySelector('[name="llms_intro"]')?.value || '',
        llms_include_posts: Boolean(seoGeoForm.querySelector('[name="llms_include_posts"]')?.checked),
        llms_include_pages: Boolean(seoGeoForm.querySelector('[name="llms_include_pages"]')?.checked),
        llms_include_collections: Boolean(seoGeoForm.querySelector('[name="llms_include_collections"]')?.checked),
        ai_crawlers,
      };
      const res = await postSeoProJson('/api/admin/seo/pro', payload, document.getElementById('seo-geo-status'), 'GEO & AI settings saved ✓');
      const prevEl = document.getElementById('geo-llms-preview');
      if (res && prevEl && typeof res.llmsPreview === 'string' && res.llmsPreview) {
        prevEl.textContent = res.llmsPreview;
      }
    });
  }

  // 8E-4. Edge Headers & Cache Form
  const seoHeadersForm = document.getElementById('seo-headers-form');
  if (seoHeadersForm) {
    seoHeadersForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawRules = seoHeadersForm.querySelector('[name="edge_headers.x_robots_rules_text"]')?.value || '';
      const x_robots_rules = rawRules
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const idx = line.indexOf('|');
          if (idx === -1) return null;
          const prefix = line.slice(0, idx).trim();
          const value = line.slice(idx + 1).trim();
          return prefix && value ? { prefix, value } : null;
        })
        .filter(Boolean);
      const payload = {
        section: 'headers',
        edge_headers: {
          html_cache_control: (seoHeadersForm.querySelector('[name="edge_headers.html_cache_control"]')?.value || '').trim(),
          media_cache_control: (seoHeadersForm.querySelector('[name="edge_headers.media_cache_control"]')?.value || '').trim(),
          hsts_enabled: Boolean(seoHeadersForm.querySelector('[name="edge_headers.hsts_enabled"]')?.checked),
          referrer_policy: seoHeadersForm.querySelector('[name="edge_headers.referrer_policy"]')?.value || 'strict-origin-when-cross-origin',
          permissions_policy: (seoHeadersForm.querySelector('[name="edge_headers.permissions_policy"]')?.value || '').trim(),
          x_robots_rules,
        },
      };
      await postSeoProJson('/api/admin/seo/pro', payload, document.getElementById('seo-headers-status'), 'Edge headers saved ✓');
    });
  }

  // 8E-5. IndexNow Config, Key Regeneration & Manual URL Ping
  const seoIndexNowForm = document.getElementById('seo-indexnow-form');
  if (seoIndexNowForm) {
    seoIndexNowForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        section: 'indexnow',
        indexnow_enabled: Boolean(document.getElementById('indexnow-enabled-toggle')?.checked),
        indexnow_key: (document.getElementById('indexnow-key-input')?.value || '').trim(),
      };
      await postSeoProJson('/api/admin/seo/pro', payload, document.getElementById('seo-indexnow-status'), 'IndexNow settings saved ✓');
    });
  }

  const regenKeyBtn = document.getElementById('indexnow-regen-key-btn');
  if (regenKeyBtn) {
    regenKeyBtn.addEventListener('click', async () => {
      regenKeyBtn.disabled = true;
      const json = await postSeoProJson(
        '/api/admin/seo/pro',
        { section: 'indexnow', action: 'regenerate_key' },
        document.getElementById('seo-indexnow-status'),
        'New IndexNow key generated ✓'
      );
      regenKeyBtn.disabled = false;
      const newKey = json?.indexnow_key || json?.config?.indexnow_key || '';
      if (newKey) {
        const keyInput = document.getElementById('indexnow-key-input');
        if (keyInput) keyInput.value = newKey;
        const verifyLink = document.getElementById('indexnow-verify-link');
        if (verifyLink) {
          verifyLink.href = `/${encodeURIComponent(newKey)}.txt`;
          const sp = verifyLink.querySelector('span');
          if (sp) sp.textContent = `/${newKey}.txt`;
        }
      }
    });
  }

  const indexNowPingBtn = document.getElementById('indexnow-ping-btn');
  if (indexNowPingBtn) {
    indexNowPingBtn.addEventListener('click', async () => {
      const urlsTa = document.getElementById('indexnow-urls');
      const statusEl = document.getElementById('indexnow-ping-status');
      const tbody = document.getElementById('indexnow-logs-tbody');
      const urls = (urlsTa?.value || '').split(/\r?\n/).map((u) => u.trim()).filter(Boolean);
      if (!urls.length) {
        if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.textContent = 'Enter at least one URL.'; }
        return;
      }
      indexNowPingBtn.disabled = true;
      if (statusEl) { statusEl.style.color = 'var(--vp-muted)'; statusEl.textContent = `Pinging ${urls.length} URL(s)...`; }
      try {
        const res = await fetch('/api/admin/seo/indexnow/ping', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ urls }),
        });
        const json = await res.json();
        const ok = Boolean(res.ok && json.ok);
        if (statusEl) {
          statusEl.style.color = ok ? '#10b981' : '#ef4444';
          statusEl.textContent = ok
            ? `Submitted ${json.submitted ?? urls.length} URL(s) (HTTP ${json.status || 200}) ✓`
            : (json.error || json.reason || 'IndexNow ping failed');
        }
        toast(ok ? 'IndexNow ping sent ✓' : (json.error || json.reason || 'IndexNow ping failed'));

        if (tbody) {
          const rows = Array.isArray(json.logs) && json.logs.length
            ? json.logs
            : [{
                url: urls.length === 1 ? urls[0] : `${urls[0]} (+${urls.length - 1} more)`,
                status_code: Number(json.status || (ok ? 200 : 0)),
                response_text: ok ? 'Accepted' : (json.error || json.reason || 'Failed'),
                created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
              }];
          // Clear empty placeholder row if present
          if (tbody.querySelector('td[colspan="4"]')) tbody.textContent = '';
          rows.forEach((row) => {
            const tr = document.createElement('tr');
            const code = Number(row.status_code || 0);
            const rowOk = code >= 200 && code < 300;
            const tdUrl = document.createElement('td');
            tdUrl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
            tdUrl.style.fontSize = '0.78rem';
            tdUrl.style.wordBreak = 'break-all';
            tdUrl.textContent = String(row.url || '');
            const tdStatus = document.createElement('td');
            const b = document.createElement('span');
            b.className = 'badge ' + (rowOk ? 'badge-ok' : 'badge-bad');
            b.textContent = code ? `HTTP ${code}` : 'Error';
            tdStatus.appendChild(b);
            const tdResp = document.createElement('td');
            tdResp.style.color = 'var(--vp-muted)';
            tdResp.textContent = String(row.response_text || (rowOk ? 'Accepted' : '—'));
            const tdTs = document.createElement('td');
            tdTs.style.whiteSpace = 'nowrap';
            tdTs.style.color = 'var(--vp-muted)';
            tdTs.textContent = String(row.created_at || '');
            tr.append(tdUrl, tdStatus, tdResp, tdTs);
            tbody.insertBefore(tr, tbody.firstChild);
          });
        }
      } catch {
        if (statusEl) { statusEl.style.color = '#ef4444'; statusEl.textContent = 'Network error'; }
      } finally {
        indexNowPingBtn.disabled = false;
      }
    });
  }

  // 8E-6. Robots.txt Editor & Live RFC 9309 Tester
  const seoRobotsForm = document.getElementById('seo-robots-form');
  if (seoRobotsForm) {
    seoRobotsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const robots_txt = document.getElementById('seo-robots-textarea')?.value || '';
      await postSeoProJson('/api/admin/seo/robots', { robots_txt }, document.getElementById('seo-robots-status'), 'robots.txt saved ✓');
    });
  }

  const robotsTestBtn = document.getElementById('robots-test-btn');
  if (robotsTestBtn) {
    robotsTestBtn.addEventListener('click', async () => {
      const resultEl = document.getElementById('robots-test-result');
      const url = (document.getElementById('robots-test-url')?.value || '/').trim();
      const userAgent = document.getElementById('robots-test-ua')?.value || '*';
      const robotsTxt = document.getElementById('seo-robots-textarea')?.value || '';
      if (!resultEl) return;
      robotsTestBtn.disabled = true;
      resultEl.className = 'vp-robots-result';
      resultEl.textContent = 'Evaluating RFC 9309 rules...';
      try {
        const res = await fetch('/api/admin/seo/test-robots', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ url, userAgent, user_agent: userAgent, robotsTxt, robots_txt: robotsTxt }),
        });
        const json = await res.json();
        resultEl.textContent = '';
        if (!res.ok || json.ok === false) {
          resultEl.classList.add('is-disallowed');
          resultEl.textContent = json.error || 'Could not test robots.txt';
          return;
        }
        const data = json.result || json;
        const allowed = Boolean(data.allowed);
        resultEl.classList.add(allowed ? 'is-allowed' : 'is-disallowed');

        const head = document.createElement('div');
        head.style.display = 'flex';
        head.style.alignItems = 'center';
        head.style.gap = '0.5rem';
        head.style.marginBottom = '0.45rem';
        const badge = document.createElement('span');
        badge.className = 'badge ' + (allowed ? 'badge-ok' : 'badge-bad');
        badge.textContent = allowed ? 'ALLOWED' : 'BLOCKED';
        const title = document.createElement('strong');
        title.textContent = `${userAgent} → ${url}`;
        head.append(badge, title);
        resultEl.appendChild(head);

        const meta = document.createElement('div');
        meta.style.fontSize = '0.79rem';
        if (data.matchedRule) {
          const r = data.matchedRule;
          meta.textContent = `Matched group: User-agent: ${data.matchedGroup || '*'} · Rule (line ${r.line || '?'}): ${String(r.type || '').toUpperCase()}: ${r.pattern || '(empty)'}`;
        } else {
          meta.textContent = data.matchedGroup
            ? `Matched group: User-agent: ${data.matchedGroup} (no blocking rule matched — allowed by default).`
            : 'No specific User-agent group matched — allowed by default (RFC 9309).';
        }
        resultEl.appendChild(meta);

        if (Array.isArray(data.warnings) && data.warnings.length) {
          const warnTitle = document.createElement('div');
          warnTitle.style.marginTop = '0.55rem';
          warnTitle.style.fontWeight = '600';
          warnTitle.style.color = '#f59e0b';
          warnTitle.textContent = `Syntax Warnings (${data.warnings.length}):`;
          const ul = document.createElement('ul');
          ul.style.margin = '0.25rem 0 0';
          ul.style.paddingInlineStart = '1.15rem';
          data.warnings.forEach((w) => {
            const li = document.createElement('li');
            li.textContent = String(w);
            ul.appendChild(li);
          });
          resultEl.append(warnTitle, ul);
        }
      } catch {
        resultEl.classList.add('is-disallowed');
        resultEl.textContent = 'Network error while testing robots.txt';
      } finally {
        robotsTestBtn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // Lot 8C + Forms Pro: Visual Form Builder (/admin/forms)
  // ==========================================================================
  const fbForm = document.getElementById('vp-form-builder');
  if (fbForm) {
    const fbTitleIn = document.getElementById('fb-title');
    const fbSlugIn = document.getElementById('fb-slug');
    const fbFieldsList = document.getElementById('fb-fields-list');
    const fbFieldsCount = document.getElementById('fb-fields-count');
    const fbFieldTpl = document.getElementById('fb-field-template');
    const fbEmailsList = document.getElementById('fb-emails-list');
    const fbEmailsEmpty = document.getElementById('fb-emails-empty');
    const fbEmailTpl = document.getElementById('fb-email-template');
    const fbEmbedCode = document.getElementById('fb-embed-code');
    const fbSaveStatus = document.getElementById('fb-save-status');
    const fbPreviewLink = document.getElementById('fb-preview-link');
    const fbSiteUrl = (fbForm.getAttribute('data-site-url') || window.location.origin).replace(/\/+$/, '');

    const FB_TYPE_LABELS = {
      text: 'Text',
      email: 'Email',
      phone: 'Phone',
      url: 'URL',
      number: 'Number',
      date: 'Date',
      textarea: 'Textarea',
      select: 'Select Dropdown',
      radio: 'Radio Choices',
      checkbox: 'Checkbox',
      hidden: 'Hidden',
    };

    const slugifyFieldKey = (s) =>
      String(s || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^[^a-z]+/, '')
        .replace(/_+$/, '')
        .slice(0, 48);

    const slugifyFormSlug = (s) =>
      String(s || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^[^a-z]+/, '')
        .replace(/-+$/, '')
        .slice(0, 63);

    const setElTextOrValue = (el, text) => {
      if (!el) return;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') el.value = text;
      else el.textContent = text;
    };

    const getCurrentSlug = () => slugifyFormSlug(fbSlugIn?.value || '') || 'contact';

    const updateEmbedSnippet = () => {
      const slug = getCurrentSlug();
      const snippet = `<div data-vyplo-form="${slug}"></div>\n<script src="${fbSiteUrl}/embed.js" data-vyplo-site="${fbSiteUrl}" defer></script>`;
      if (fbEmbedCode) fbEmbedCode.textContent = snippet;
      if (fbPreviewLink && fbPreviewLink.getAttribute('data-unsaved') !== '1') {
        fbPreviewLink.href = `/forms/${encodeURIComponent(slug)}?preview=1`;
      }
      setElTextOrValue(document.getElementById('fb-embed-shortcode'), `[vyplo-form slug="${slug}"]`);
      setElTextOrValue(document.getElementById('fb-embed-direct-url'), `${fbSiteUrl}/forms/${encodeURIComponent(slug)}`);
      setElTextOrValue(document.getElementById('fb-embed-modal-code'), snippet);
    };

    fbTitleIn?.addEventListener('input', () => {
      if (fbSlugIn && fbSlugIn.getAttribute('data-slug-locked') !== '1') {
        fbSlugIn.value = slugifyFormSlug(fbTitleIn.value);
        updateEmbedSnippet();
      }
    });
    fbSlugIn?.addEventListener('input', () => {
      fbSlugIn.setAttribute('data-slug-locked', '1');
      updateEmbedSnippet();
    });

    const syncFbCounts = () => {
      if (fbFieldsCount && fbFieldsList) {
        fbFieldsCount.textContent = String(fbFieldsList.querySelectorAll('.vp-fb-field-card').length);
      }
      if (fbEmailsList) {
        const emailCards = Array.from(fbEmailsList.querySelectorAll('.vp-fb-email-card'));
        emailCards.forEach((c, i) => {
          const num = c.querySelector('.fb-email-num');
          if (num) num.textContent = String(i + 1);
        });
        if (fbEmailsEmpty) fbEmailsEmpty.style.display = emailCards.length ? 'none' : 'block';
      }
    };

    const refreshAllConditionFieldSelects = () => {
      if (!fbFieldsList) return;
      const cards = Array.from(fbFieldsList.querySelectorAll('.vp-fb-field-card'));
      const entries = cards.map((card) => {
        const rawLabel = (card.querySelector('.fb-f-label')?.value || '').trim();
        let key = (card.querySelector('.fb-f-name')?.value || '').trim();
        if (!key && rawLabel) key = slugifyFieldKey(rawLabel);
        return { card, name: key, label: rawLabel || key || 'Untitled Field' };
      });
      entries.forEach(({ card }) => {
        const sel = card.querySelector('.fb-c-field');
        if (!sel) return;
        const wanted = (sel.value || sel.getAttribute('data-selected') || '').trim();
        sel.textContent = '';
        const placeholderOpt = document.createElement('option');
        placeholderOpt.value = '';
        placeholderOpt.textContent = 'Select field…';
        sel.appendChild(placeholderOpt);

        let matched = false;
        entries.forEach((other) => {
          if (other.card === card || !other.name) return;
          const opt = document.createElement('option');
          opt.value = other.name;
          opt.textContent = `${other.label} (${other.name})`;
          if (wanted && other.name === wanted) {
            opt.selected = true;
            matched = true;
          }
          sel.appendChild(opt);
        });
        sel.value = matched ? wanted : '';
        sel.setAttribute('data-selected', sel.value);

        const cEnabled = card.querySelector('.fb-c-enabled');
        const sumCond = card.querySelector('.vp-fb-field-summary-cond');
        if (sumCond && cEnabled) {
          sumCond.style.display = cEnabled.checked && sel.value ? 'inline-flex' : 'none';
        }
      });
    };

    const collectCurrentFormFields = () =>
      Array.from(fbFieldsList?.querySelectorAll('.vp-fb-field-card') || [])
        .map((card) => {
          const type = card.querySelector('.fb-f-type')?.value || 'text';
          const label = (card.querySelector('.fb-f-label')?.value || '').trim();
          let name = (card.querySelector('.fb-f-name')?.value || '').trim();
          if (!name && label) name = slugifyFieldKey(label);
          const width = Number(card.querySelector('.fb-f-width')?.value || 100) === 50 ? 50 : 100;
          const placeholder = (card.querySelector('.fb-f-placeholder')?.value || '').trim();
          const default_value = (card.querySelector('.fb-f-default')?.value || '').trim();
          const required = Boolean(card.querySelector('.fb-f-required')?.checked);
          const options =
            type === 'select' || type === 'radio'
              ? (card.querySelector('.fb-f-options')?.value || '')
                  .split(/\r?\n/)
                  .map((o) => o.trim())
                  .filter(Boolean)
              : [];
          const condEnabled = Boolean(card.querySelector('.fb-c-enabled')?.checked);
          const condField = (card.querySelector('.fb-c-field')?.value || '').trim();
          const condOp = (card.querySelector('.fb-c-op')?.value || 'equals').trim();
          const condVal = (card.querySelector('.fb-c-val')?.value || '').trim();
          const condition = {
            enabled: Boolean(condEnabled && condField),
            field: condField,
            operator: condOp,
            value: condVal,
          };
          return { name, label, type, required, width, placeholder, default_value, options, condition };
        })
        .filter((f) => f.name || f.label);

    let fbDragCard = null;
    const bindFieldCard = (card) => {
      if (!card || card.dataset.fbBound === '1') return;
      card.dataset.fbBound = '1';
      const typeSel = card.querySelector('.fb-f-type');
      const labelIn = card.querySelector('.fb-f-label');
      const nameIn = card.querySelector('.fb-f-name');
      const widthSel = card.querySelector('.fb-f-width');
      const reqCb = card.querySelector('.fb-f-required');
      const optsWrap = card.querySelector('.fb-f-options-wrap');
      const cEnabled = card.querySelector('.fb-c-enabled');
      const cRow = card.querySelector('.fb-c-row');
      const cField = card.querySelector('.fb-c-field');
      const cOp = card.querySelector('.fb-c-op');
      const cVal = card.querySelector('.fb-c-val');
      const sumLabel = card.querySelector('.vp-fb-field-summary-label');
      const sumType = card.querySelector('.vp-fb-field-summary-type');
      const sumWidth = card.querySelector('.vp-fb-field-summary-width');
      const sumReq = card.querySelector('.vp-fb-field-summary-req');
      const sumCond = card.querySelector('.vp-fb-field-summary-cond');

      if (nameIn && nameIn.value.trim()) nameIn.dataset.touched = '1';

      const syncCondUi = () => {
        if (cRow && cEnabled) cRow.hidden = !cEnabled.checked;
        if (cVal && cOp) {
          const isUnary = cOp.value === 'checked' || cOp.value === 'not_empty';
          cVal.disabled = isUnary;
          cVal.style.opacity = isUnary ? '0.45' : '';
        }
        if (sumCond && cEnabled) {
          const activeTarget = (cField?.value || cField?.getAttribute('data-selected') || '').trim();
          sumCond.style.display = cEnabled.checked && activeTarget ? 'inline-flex' : 'none';
        }
      };

      const syncSummary = () => {
        if (sumLabel) sumLabel.textContent = (labelIn?.value || '').trim() || (nameIn?.value || '').trim() || 'Untitled Field';
        if (sumType && typeSel) sumType.textContent = FB_TYPE_LABELS[typeSel.value] || typeSel.value;
        if (sumWidth && widthSel) sumWidth.textContent = (widthSel.value || '100') + '%';
        if (sumReq && reqCb) sumReq.style.display = reqCb.checked ? 'inline-flex' : 'none';
        if (optsWrap && typeSel) optsWrap.hidden = typeSel.value !== 'select' && typeSel.value !== 'radio';
        syncCondUi();
      };

      typeSel?.addEventListener('change', syncSummary);
      widthSel?.addEventListener('change', syncSummary);
      reqCb?.addEventListener('change', syncSummary);
      cEnabled?.addEventListener('change', () => {
        syncCondUi();
        if (cEnabled.checked) refreshAllConditionFieldSelects();
      });
      cField?.addEventListener('change', () => {
        cField.setAttribute('data-selected', cField.value);
        syncCondUi();
      });
      cOp?.addEventListener('change', syncCondUi);

      labelIn?.addEventListener('input', () => {
        if (nameIn && nameIn.dataset.touched !== '1') {
          nameIn.value = slugifyFieldKey(labelIn.value);
        }
        syncSummary();
        refreshAllConditionFieldSelects();
      });
      nameIn?.addEventListener('input', () => {
        nameIn.dataset.touched = nameIn.value.trim() ? '1' : '0';
        syncSummary();
        refreshAllConditionFieldSelects();
      });

      card.querySelector('.fb-field-up')?.addEventListener('click', () => {
        if (card.previousElementSibling) fbFieldsList?.insertBefore(card, card.previousElementSibling);
      });
      card.querySelector('.fb-field-down')?.addEventListener('click', () => {
        if (card.nextElementSibling) fbFieldsList?.insertBefore(card.nextElementSibling, card);
      });
      card.querySelector('.fb-field-toggle')?.addEventListener('click', () => {
        card.classList.toggle('is-collapsed');
        syncFbToggleAllBtn();
      });
      card.querySelector('.vp-fb-field-left')?.addEventListener('click', (e) => {
        if (e.target?.closest?.('.vp-fb-drag-handle')) return;
        card.classList.toggle('is-collapsed');
        syncFbToggleAllBtn();
      });
      card.querySelector('.fb-field-remove')?.addEventListener('click', () => {
        card.remove();
        syncFbCounts();
        syncFbToggleAllBtn();
        refreshAllConditionFieldSelects();
      });
      card.querySelector('.fb-field-dup')?.addEventListener('click', () => {
        const clone = card.cloneNode(true);
        delete clone.dataset.fbBound;
        clone.classList.remove('is-collapsed');
        const cType = clone.querySelector('.fb-f-type');
        const cWidth = clone.querySelector('.fb-f-width');
        const cName = clone.querySelector('.fb-f-name');
        const cDef = clone.querySelector('.fb-f-default');
        const cReq = clone.querySelector('.fb-f-required');
        const cCondEn = clone.querySelector('.fb-c-enabled');
        const cCondFld = clone.querySelector('.fb-c-field');
        const cCondOp = clone.querySelector('.fb-c-op');
        const cCondVal = clone.querySelector('.fb-c-val');
        const origDef = card.querySelector('.fb-f-default');
        if (cType && typeSel) cType.value = typeSel.value;
        if (cWidth && widthSel) cWidth.value = widthSel.value;
        if (cDef && origDef) cDef.value = origDef.value;
        if (cReq && reqCb) cReq.checked = reqCb.checked;
        if (cName && cName.value.trim()) cName.value = cName.value.trim() + '_copy';
        if (cCondEn && cEnabled) cCondEn.checked = cEnabled.checked;
        if (cCondFld && cField) cCondFld.setAttribute('data-selected', cField.value || '');
        if (cCondOp && cOp) cCondOp.value = cOp.value;
        if (cCondVal && cVal) cCondVal.value = cVal.value;
        card.insertAdjacentElement('afterend', clone);
        bindFieldCard(clone);
        syncFbCounts();
        syncFbToggleAllBtn();
        refreshAllConditionFieldSelects();
      });

      card.addEventListener('dragstart', (e) => {
        const tag = e.target?.tagName;
        if (tag && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) {
          e.preventDefault();
          return;
        }
        fbDragCard = card;
        card.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', 'fb-field');
        }
      });
      card.addEventListener('dragover', (e) => {
        if (!fbDragCard || fbDragCard === card) return;
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', (e) => {
        if (!fbDragCard || fbDragCard === card) return;
        e.preventDefault();
        card.classList.remove('drag-over');
        const rect = card.getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) fbFieldsList?.insertBefore(fbDragCard, card);
        else fbFieldsList?.insertBefore(fbDragCard, card.nextSibling);
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        fbFieldsList?.querySelectorAll('.drag-over').forEach((c) => c.classList.remove('drag-over'));
        fbDragCard = null;
      });
      syncSummary();
    };

    const bindEmailCard = (card) => {
      if (!card || card.dataset.fbEmailBound === '1') return;
      card.dataset.fbEmailBound = '1';
      card.querySelector('.fb-email-remove')?.addEventListener('click', () => {
        card.remove();
        syncFbCounts();
      });
    };

    const fbToggleAllBtn = document.getElementById('fb-toggle-all-btn');
    const syncFbToggleAllBtn = () => {
      if (!fbToggleAllBtn || !fbFieldsList) return;
      const cards = Array.from(fbFieldsList.querySelectorAll('.vp-fb-field-card'));
      const anyCollapsed = cards.some((c) => c.classList.contains('is-collapsed'));
      const lblExp = fbToggleAllBtn.getAttribute('data-lbl-expand') || L('fb_expand_all', 'Expand All');
      const lblCol = fbToggleAllBtn.getAttribute('data-lbl-collapse') || L('fb_collapse_all', 'Collapse All');
      fbToggleAllBtn.textContent = anyCollapsed ? lblExp : lblCol;
      fbToggleAllBtn.setAttribute('data-state', anyCollapsed ? 'collapsed' : 'expanded');
    };
    fbToggleAllBtn?.addEventListener('click', () => {
      if (!fbFieldsList) return;
      const cards = Array.from(fbFieldsList.querySelectorAll('.vp-fb-field-card'));
      const shouldExpand = cards.some((c) => c.classList.contains('is-collapsed'));
      cards.forEach((c) => c.classList.toggle('is-collapsed', !shouldExpand));
      syncFbToggleAllBtn();
    });

    // Live Interactive Preview Engine (#fb-live-preview-stage)
    const fbPreviewStage = document.getElementById('fb-live-preview-stage');
    let fbPreviewDevice = 'desktop';

    const evaluatePreviewCondition = (cond, valuesMap) => {
      if (!cond || !cond.enabled || !cond.field) return true;
      const key = String(cond.field).trim().toLowerCase();
      const rawVal = Object.prototype.hasOwnProperty.call(valuesMap, key)
        ? valuesMap[key]
        : valuesMap[cond.field];
      const op = String(cond.operator || 'equals').trim().toLowerCase();
      if (op === 'checked') {
        return rawVal === true || rawVal === '1' || rawVal === 'true' || rawVal === 'on' || rawVal === 'yes';
      }
      if (op === 'not_empty') {
        if (typeof rawVal === 'boolean') return rawVal;
        return String(rawVal ?? '').trim().length > 0;
      }
      const actual = typeof rawVal === 'boolean' ? (rawVal ? 'true' : 'false') : String(rawVal ?? '').trim();
      const expected = String(cond.value ?? '').trim();
      if (op === 'equals') return actual.toLowerCase() === expected.toLowerCase();
      if (op === 'not_equals') return actual.toLowerCase() !== expected.toLowerCase();
      if (op === 'contains') return actual.toLowerCase().includes(expected.toLowerCase());
      return true;
    };

    const renderLivePreview = () => {
      if (!fbPreviewStage) return;
      fbPreviewStage.classList.toggle('is-mobile', fbPreviewDevice === 'mobile');
      fbPreviewStage.textContent = '';

      const fields = collectCurrentFormFields();
      const formTitle = (fbTitleIn?.value || '').trim() || 'Untitled Form';
      const submitLabel = (document.getElementById('fb-submit-label')?.value || '').trim() || 'Submit';

      const prevForm = document.createElement('form');
      prevForm.className = 'vp-dyn-form';

      const heading = document.createElement('h3');
      heading.style.margin = '0 0 0.85rem';
      heading.style.fontSize = '1.05rem';
      heading.style.fontWeight = '600';
      heading.textContent = formTitle;
      prevForm.appendChild(heading);

      if (!fields.length) {
        const emptyMsg = document.createElement('p');
        emptyMsg.style.margin = '0';
        emptyMsg.style.fontSize = '0.84rem';
        emptyMsg.style.color = 'var(--vp-muted)';
        emptyMsg.textContent = 'Add at least one field in the Builder tab to preview this form.';
        prevForm.appendChild(emptyMsg);
        fbPreviewStage.appendChild(prevForm);
        return;
      }

      const grid = document.createElement('div');
      grid.className = 'vp-df-grid';
      const fieldBindings = [];

      const appendRequiredStar = (parentEl) => {
        const star = document.createElement('span');
        star.className = 'vp-df-req';
        star.setAttribute('aria-hidden', 'true');
        star.textContent = ' *';
        parentEl.appendChild(star);
      };

      fields.forEach((f, idx) => {
        const fieldKey = (f.name || `field_${idx + 1}`).toLowerCase();
        const inputId = `fb-prev-f-${idx}-${fieldKey.replace(/[^a-z0-9_-]/g, '')}`;
        const wrap = document.createElement('div');
        wrap.className = `vp-df-field ${f.width === 50 ? 'vp-df-col-50' : 'vp-df-col-100'}`;
        wrap.dataset.fieldName = fieldKey;

        const controls = [];
        let readValue = () => '';

        if (f.type === 'hidden') {
          const pill = document.createElement('div');
          pill.style.fontSize = '0.75rem';
          pill.style.color = 'var(--vp-muted)';
          pill.style.padding = '0.35rem 0.6rem';
          pill.style.borderRadius = '7px';
          pill.style.border = '1px dashed var(--vp-border)';
          pill.style.background = 'var(--vp-surface-2)';
          pill.textContent = `Hidden field: ${fieldKey}${f.default_value ? ` = "${f.default_value}"` : ' (empty)'}`;
          const hid = document.createElement('input');
          hid.type = 'hidden';
          hid.name = fieldKey;
          hid.value = f.default_value || '';
          controls.push(hid);
          readValue = () => hid.value;
          wrap.append(pill, hid);
        } else if (f.type === 'checkbox') {
          const lbl = document.createElement('label');
          lbl.className = 'vp-df-checkbox-label';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.id = inputId;
          cb.name = fieldKey;
          cb.value = '1';
          if (/^(1|true|yes|on)$/i.test(String(f.default_value || ''))) cb.checked = true;
          if (f.required) {
            cb.required = true;
            cb.dataset.origRequired = '1';
          }
          const span = document.createElement('span');
          span.textContent = f.label || fieldKey;
          lbl.append(cb, span);
          if (f.required) appendRequiredStar(lbl);
          controls.push(cb);
          readValue = () => Boolean(cb.checked);
          wrap.appendChild(lbl);
        } else if (f.type === 'radio') {
          const fs = document.createElement('fieldset');
          fs.className = 'vp-df-fieldset';
          const leg = document.createElement('legend');
          leg.className = 'vp-df-label';
          leg.textContent = f.label || fieldKey;
          if (f.required) appendRequiredStar(leg);
          fs.appendChild(leg);

          const group = document.createElement('div');
          group.className = 'vp-df-radio-group';
          const opts = Array.isArray(f.options) && f.options.length ? f.options : [];
          if (!opts.length) {
            const hint = document.createElement('span');
            hint.style.fontSize = '0.78rem';
            hint.style.color = 'var(--vp-muted)';
            hint.textContent = 'No radio choices configured yet.';
            group.appendChild(hint);
          } else {
            opts.forEach((optVal, oIdx) => {
              const rLbl = document.createElement('label');
              rLbl.className = 'vp-df-radio-item';
              const rIn = document.createElement('input');
              rIn.type = 'radio';
              rIn.name = `fb_prev_${fieldKey}`;
              rIn.value = optVal;
              if (f.default_value && f.default_value.toLowerCase() === optVal.toLowerCase()) {
                rIn.checked = true;
              }
              if (f.required && oIdx === 0) {
                rIn.required = true;
                rIn.dataset.origRequired = '1';
              }
              const sp = document.createElement('span');
              sp.textContent = optVal;
              rLbl.append(rIn, sp);
              group.appendChild(rLbl);
              controls.push(rIn);
            });
          }
          readValue = () => {
            const picked = controls.find((r) => r.checked);
            return picked ? picked.value : '';
          };
          fs.appendChild(group);
          wrap.appendChild(fs);
        } else {
          const lbl = document.createElement('label');
          lbl.className = 'vp-df-label';
          lbl.htmlFor = inputId;
          lbl.textContent = f.label || fieldKey;
          if (f.required) appendRequiredStar(lbl);
          wrap.appendChild(lbl);

          let ctrl;
          if (f.type === 'select') {
            ctrl = document.createElement('select');
            const emptyOpt = document.createElement('option');
            emptyOpt.value = '';
            emptyOpt.textContent = f.placeholder || '— Select —';
            ctrl.appendChild(emptyOpt);
            (Array.isArray(f.options) ? f.options : []).forEach((optVal) => {
              const opt = document.createElement('option');
              opt.value = optVal;
              opt.textContent = optVal;
              if (f.default_value && f.default_value.toLowerCase() === optVal.toLowerCase()) {
                opt.selected = true;
              }
              ctrl.appendChild(opt);
            });
          } else if (f.type === 'textarea') {
            ctrl = document.createElement('textarea');
            ctrl.rows = 4;
            ctrl.placeholder = f.placeholder || '';
            ctrl.value = f.default_value || '';
          } else {
            ctrl = document.createElement('input');
            ctrl.type = f.type === 'phone' ? 'tel' : f.type;
            ctrl.placeholder = f.placeholder || '';
            ctrl.value = f.default_value || '';
          }
          ctrl.id = inputId;
          ctrl.name = fieldKey;
          if (f.required) {
            ctrl.required = true;
            ctrl.dataset.origRequired = '1';
          }
          controls.push(ctrl);
          readValue = () => ctrl.value;
          wrap.appendChild(ctrl);
        }

        grid.appendChild(wrap);
        fieldBindings.push({ key: fieldKey, field: f, wrap, controls, readValue });
      });

      prevForm.appendChild(grid);

      const actions = document.createElement('div');
      actions.className = 'vp-df-actions';
      const subBtn = document.createElement('button');
      subBtn.type = 'submit';
      subBtn.className = 'vp-df-submit';
      subBtn.textContent = submitLabel;
      actions.appendChild(subBtn);
      prevForm.appendChild(actions);

      const statusBanner = document.createElement('div');
      statusBanner.className = 'vp-df-status';
      statusBanner.setAttribute('role', 'status');
      statusBanner.setAttribute('aria-live', 'polite');
      statusBanner.hidden = true;
      prevForm.appendChild(statusBanner);

      const applyPreviewConditions = () => {
        for (let pass = 0; pass < 3; pass++) {
          const valuesMap = Object.create(null);
          fieldBindings.forEach((b) => {
            valuesMap[b.key] = b.wrap.hidden ? '' : b.readValue();
          });
          let changed = false;
          fieldBindings.forEach((b) => {
            const visible = evaluatePreviewCondition(b.field.condition, valuesMap);
            const shouldHide = !visible;
            if (b.wrap.hidden !== shouldHide) {
              b.wrap.hidden = shouldHide;
              changed = true;
            }
            b.controls.forEach((ctrl) => {
              ctrl.disabled = shouldHide;
              ctrl.required = !shouldHide && ctrl.dataset.origRequired === '1';
            });
          });
          if (!changed) break;
        }
      };

      prevForm.addEventListener('input', () => {
        applyPreviewConditions();
        statusBanner.hidden = true;
      });
      prevForm.addEventListener('change', () => {
        applyPreviewConditions();
        statusBanner.hidden = true;
      });
      prevForm.addEventListener('submit', (e) => {
        e.preventDefault();
        applyPreviewConditions();
        if (!prevForm.reportValidity()) return;
        statusBanner.hidden = false;
        statusBanner.style.padding = '0.68rem 0.88rem';
        statusBanner.style.borderRadius = '9px';
        statusBanner.style.background = 'var(--vp-accent-soft)';
        statusBanner.style.border = '1px solid var(--vp-accent)';
        statusBanner.style.color = 'var(--vp-text)';
        statusBanner.style.fontWeight = '500';
        statusBanner.textContent = 'Preview mode — form validated! Save form to accept real submissions.';
      });

      applyPreviewConditions();
      fbPreviewStage.appendChild(prevForm);
    };

    // Desktop / Mobile Preview Viewport Toggle ([data-fb-viewport] & [data-fb-prev-dev])
    const fbViewportBtns = Array.from(document.querySelectorAll('[data-fb-viewport], [data-fb-prev-dev]'));
    fbViewportBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = btn.getAttribute('data-fb-viewport') || btn.getAttribute('data-fb-prev-dev') || 'desktop';
        fbPreviewDevice = dev === 'mobile' ? 'mobile' : 'desktop';
        fbViewportBtns.forEach((b) => {
          const bDev = b.getAttribute('data-fb-viewport') || b.getAttribute('data-fb-prev-dev') || 'desktop';
          const isActive = bDev === fbPreviewDevice;
          b.classList.toggle('active', isActive);
          b.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
        fbPreviewStage?.classList.toggle('is-mobile', fbPreviewDevice === 'mobile');
      });
    });

    // 3 Builder Subtabs ([data-fb-tab] -> [data-fb-panel])
    const fbTabBtns = Array.from(document.querySelectorAll('[data-fb-tab]'));
    const fbTabPanels = Array.from(document.querySelectorAll('[data-fb-panel]'));
    let activeFbTab = 'builder';
    const activateFbTab = (tabName) => {
      if (!tabName) return;
      activeFbTab = tabName;
      fbTabBtns.forEach((b) => {
        const isActive = b.getAttribute('data-fb-tab') === tabName;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
      fbTabPanels.forEach((p) => {
        const isActive = p.getAttribute('data-fb-panel') === tabName;
        p.hidden = !isActive;
        p.classList.toggle('active', isActive);
      });
      if (tabName === 'preview') renderLivePreview();
    };
    fbTabBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        activateFbTab(btn.getAttribute('data-fb-tab'));
      });
    });

    const confirmMsgWrap = document.getElementById('fb-confirm-msg-wrap');
    const confirmRedirWrap = document.getElementById('fb-confirm-redirect-wrap');
    const syncConfirmRadios = () => {
      const checked = fbForm.querySelector('input[name="confirmation_type"]:checked');
      const isRedir = checked?.value === 'redirect';
      if (confirmMsgWrap) confirmMsgWrap.hidden = isRedir;
      if (confirmRedirWrap) confirmRedirWrap.hidden = !isRedir;
    };
    fbForm.querySelectorAll('input[name="confirmation_type"]').forEach((r) => r.addEventListener('change', syncConfirmRadios));
    syncConfirmRadios();

    // 6 Starter Templates (#fb-templates-bar[data-templates], .vp-fb-tpl-pill[data-fb-template])
    const fbTemplatesBar = document.getElementById('fb-templates-bar');
    if (fbTemplatesBar) {
      const fbTemplatesMap = Object.create(null);
      try {
        const parsedTpls = JSON.parse(fbTemplatesBar.getAttribute('data-templates') || '[]');
        if (Array.isArray(parsedTpls)) {
          parsedTpls.forEach((tpl) => {
            if (tpl && tpl.id) fbTemplatesMap[String(tpl.id)] = tpl;
          });
        } else if (parsedTpls && typeof parsedTpls === 'object') {
          Object.keys(parsedTpls).forEach((k) => {
            fbTemplatesMap[k] = parsedTpls[k];
          });
        }
      } catch {}

      fbTemplatesBar.addEventListener('click', (e) => {
        const pill = e.target?.closest?.('.vp-fb-tpl-pill[data-fb-template]');
        if (!pill) return;
        const tplId = pill.getAttribute('data-fb-template') || '';
        const tpl = fbTemplatesMap[tplId];
        if (!tpl) return;

        fbTemplatesBar.querySelectorAll('.vp-fb-tpl-pill').forEach((p) => p.classList.toggle('active', p === pill));

        if (fbTitleIn) fbTitleIn.value = String(tpl.title || '');
        if (fbSlugIn) {
          fbSlugIn.value = String(tpl.slug || slugifyFormSlug(tpl.title || ''));
          fbSlugIn.setAttribute('data-slug-locked', '0');
        }
        const subIn = document.getElementById('fb-submit-label');
        if (subIn) subIn.value = String(tpl.submit_label || 'Submit');
        const msgIn = document.getElementById('fb-confirm-msg');
        if (msgIn) msgIn.value = String(tpl.confirmation_message || 'Thank you! Your submission has been received.');
        const msgRadio = fbForm.querySelector('input[name="confirmation_type"][value="message"]');
        if (msgRadio) {
          msgRadio.checked = true;
          syncConfirmRadios();
        }

        if (fbFieldsList && fbFieldTpl) {
          fbFieldsList.textContent = '';
          const tplFields = Array.isArray(tpl.fields) ? tpl.fields : [];
          tplFields.forEach((f) => {
            const frag = fbFieldTpl.content.cloneNode(true);
            const card = frag.querySelector('.vp-fb-field-card');
            if (!card) return;
            card.classList.add('is-collapsed');

            const typeSel = card.querySelector('.fb-f-type');
            const labelIn = card.querySelector('.fb-f-label');
            const nameIn = card.querySelector('.fb-f-name');
            const widthSel = card.querySelector('.fb-f-width');
            const phIn = card.querySelector('.fb-f-placeholder');
            const defIn = card.querySelector('.fb-f-default');
            const reqCb = card.querySelector('.fb-f-required');
            const optsIn = card.querySelector('.fb-f-options');
            const cEn = card.querySelector('.fb-c-enabled');
            const cFld = card.querySelector('.fb-c-field');
            const cOp = card.querySelector('.fb-c-op');
            const cVal = card.querySelector('.fb-c-val');

            if (typeSel) typeSel.value = f.type || 'text';
            if (labelIn) labelIn.value = String(f.label || '');
            if (nameIn) {
              nameIn.value = String(f.name || slugifyFieldKey(f.label || ''));
              nameIn.dataset.touched = nameIn.value ? '1' : '0';
            }
            if (widthSel) widthSel.value = Number(f.width) === 50 ? '50' : '100';
            if (phIn) phIn.value = String(f.placeholder || '');
            if (defIn) defIn.value = String(f.default_value || '');
            if (reqCb) reqCb.checked = Boolean(f.required);
            if (optsIn) optsIn.value = Array.isArray(f.options) ? f.options.join('\n') : String(f.options || '');

            const cond = f.condition && typeof f.condition === 'object' ? f.condition : {};
            const hasCond = Boolean(cond.enabled && cond.field);
            if (cEn) cEn.checked = hasCond;
            if (cFld) cFld.setAttribute('data-selected', String(cond.field || ''));
            if (cOp) cOp.value = String(cond.operator || 'equals');
            if (cVal) cVal.value = String(cond.value || '');

            fbFieldsList.appendChild(card);
            bindFieldCard(card);
          });
          refreshAllConditionFieldSelects();
        }

        updateEmbedSnippet();
        syncFbCounts();
        syncFbToggleAllBtn();
        if (activeFbTab === 'preview') renderLivePreview();
        toast(`Template loaded: ${tpl.title || tplId}`);
      });
    }

    // + New Form button: instant reset + focus when already on creation view
    const fbNewFormBtn = document.getElementById('fb-new-form-btn');
    const focusFormTitle = () => {
      if (!fbTitleIn) return;
      fbTitleIn.scrollIntoView({ behavior: 'smooth', block: 'center' });
      fbTitleIn.focus();
      fbTitleIn.style.boxShadow = '0 0 0 3px var(--vp-accent-soft)';
      fbTitleIn.style.borderColor = 'var(--vp-accent)';
      setTimeout(() => {
        fbTitleIn.style.boxShadow = '';
        fbTitleIn.style.borderColor = '';
      }, 1100);
    };
    if (window.location.search.includes('new=1') && fbTitleIn && !fbTitleIn.value.trim()) {
      setTimeout(() => fbTitleIn.focus(), 60);
    }
    fbNewFormBtn?.addEventListener('click', (e) => {
      const currentId = document.getElementById('fb-form-id')?.value || '';
      if (!currentId) {
        e.preventDefault();
        activateFbTab('builder');
        if (fbTitleIn) fbTitleIn.value = '';
        if (fbSlugIn) {
          fbSlugIn.value = '';
          fbSlugIn.setAttribute('data-slug-locked', '0');
        }
        const subIn = document.getElementById('fb-submit-label');
        if (subIn) subIn.value = 'Send Message';
        const actCb = document.getElementById('fb-is-active');
        if (actCb) actCb.checked = true;
        fbFieldsList?.querySelectorAll('.vp-fb-field-card').forEach((c) => c.classList.add('is-collapsed'));
        if (fbEmailsList) fbEmailsList.textContent = '';
        if (fbSaveStatus) fbSaveStatus.textContent = '';
        updateEmbedSnippet();
        syncFbCounts();
        syncFbToggleAllBtn();
        refreshAllConditionFieldSelects();
        focusFormTitle();
        toast('New form ready — enter a Form Title');
      }
    });

    fbFieldsList?.querySelectorAll('.vp-fb-field-card').forEach(bindFieldCard);
    fbEmailsList?.querySelectorAll('.vp-fb-email-card').forEach(bindEmailCard);
    refreshAllConditionFieldSelects();
    syncFbCounts();
    syncFbToggleAllBtn();

    document.getElementById('fb-add-field-btn')?.addEventListener('click', () => {
      if (!fbFieldTpl || !fbFieldsList) return;
      const frag = fbFieldTpl.content.cloneNode(true);
      const card = frag.querySelector('.vp-fb-field-card');
      if (!card) return;
      card.classList.remove('is-collapsed');
      const idx = fbFieldsList.querySelectorAll('.vp-fb-field-card').length + 1;
      const lbl = card.querySelector('.fb-f-label');
      const nam = card.querySelector('.fb-f-name');
      if (lbl) lbl.value = `Field ${idx}`;
      if (nam) { nam.value = `field_${idx}`; nam.dataset.touched = '0'; }
      fbFieldsList.appendChild(card);
      bindFieldCard(card);
      refreshAllConditionFieldSelects();
      syncFbCounts();
      syncFbToggleAllBtn();
      lbl?.focus();
    });

    document.getElementById('fb-add-email-btn')?.addEventListener('click', () => {
      if (!fbEmailTpl || !fbEmailsList) return;
      const frag = fbEmailTpl.content.cloneNode(true);
      const card = frag.querySelector('.vp-fb-email-card');
      if (!card) return;
      fbEmailsList.appendChild(card);
      bindEmailCard(card);
      syncFbCounts();
      card.querySelector('.fb-e-to')?.focus();
    });

    // Embed Form Modal (#fb-embed-modal)
    const fbEmbedModal = document.getElementById('fb-embed-modal');
    if (fbEmbedModal) {
      const openEmbedModal = () => {
        updateEmbedSnippet();
        const newTitleIn = document.getElementById('fb-embed-new-page-title');
        if (newTitleIn && !newTitleIn.value.trim()) {
          newTitleIn.value = (fbTitleIn?.value || '').trim() || 'Contact Us';
        }
        const resBox = document.getElementById('fb-embed-page-result');
        if (resBox) resBox.textContent = '';
        if (fbEmbedModal.hasAttribute('hidden')) fbEmbedModal.dataset.vpUsesHidden = '1';
        fbEmbedModal.hidden = false;
        fbEmbedModal.classList.add('open');
      };
      const closeEmbedModal = () => {
        fbEmbedModal.classList.remove('open');
        if (fbEmbedModal.dataset.vpUsesHidden === '1') fbEmbedModal.hidden = true;
      };

      document.getElementById('fb-open-embed-modal')?.addEventListener('click', openEmbedModal);
      document.getElementById('fb-embed-close')?.addEventListener('click', closeEmbedModal);
      fbEmbedModal.addEventListener('click', (e) => {
        if (e.target === fbEmbedModal) closeEmbedModal();
      });

      const embedTabs = Array.from(fbEmbedModal.querySelectorAll('[data-embed-tab]'));
      const embedPanels = Array.from(fbEmbedModal.querySelectorAll('[data-embed-panel]'));
      embedTabs.forEach((tabBtn) => {
        tabBtn.addEventListener('click', (e) => {
          e.preventDefault();
          const target = tabBtn.getAttribute('data-embed-tab');
          embedTabs.forEach((b) => {
            const on = b.getAttribute('data-embed-tab') === target;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
          });
          embedPanels.forEach((p) => {
            const on = p.getAttribute('data-embed-panel') === target;
            p.hidden = !on;
            p.classList.toggle('active', on);
          });
        });
      });

      const isSafeLinkHref = (u) => {
        const s = String(u || '').trim();
        return Boolean(s && ((s.startsWith('/') && !s.startsWith('//')) || /^https?:\/\//i.test(s)));
      };

      const renderEmbedPageResult = (ok, message, { editUrl = '', viewUrl = '', warn = false } = {}) => {
        const box = document.getElementById('fb-embed-page-result');
        if (!box) return;
        box.textContent = '';
        const wrap = document.createElement('div');
        wrap.style.display = 'flex';
        wrap.style.flexWrap = 'wrap';
        wrap.style.alignItems = 'center';
        wrap.style.justifyContent = 'space-between';
        wrap.style.gap = '0.55rem';
        wrap.style.padding = '0.68rem 0.85rem';
        wrap.style.borderRadius = '9px';
        wrap.style.border = ok
          ? '1px solid rgba(16,185,129,0.45)'
          : warn
          ? '1px solid rgba(245,158,11,0.45)'
          : '1px solid rgba(239,68,68,0.45)';
        wrap.style.background = ok
          ? 'rgba(16,185,129,0.08)'
          : warn
          ? 'rgba(245,158,11,0.08)'
          : 'rgba(239,68,68,0.08)';

        const msgEl = document.createElement('span');
        msgEl.style.color = ok ? '#10b981' : warn ? '#d97706' : '#ef4444';
        msgEl.style.fontWeight = '500';
        msgEl.textContent = message;
        wrap.appendChild(msgEl);

        if (isSafeLinkHref(editUrl) || isSafeLinkHref(viewUrl)) {
          const links = document.createElement('div');
          links.style.display = 'inline-flex';
          links.style.alignItems = 'center';
          links.style.gap = '0.4rem';
          if (isSafeLinkHref(editUrl)) {
            const aEdit = document.createElement('a');
            aEdit.href = editUrl;
            aEdit.className = 'btn btn-sm';
            aEdit.textContent = 'Edit Page';
            links.appendChild(aEdit);
          }
          if (isSafeLinkHref(viewUrl)) {
            const aView = document.createElement('a');
            aView.href = viewUrl;
            aView.target = '_blank';
            aView.rel = 'noopener noreferrer';
            aView.className = 'btn btn-sm btn-primary';
            aView.textContent = 'View Page ↗';
            links.appendChild(aView);
          }
          wrap.appendChild(links);
        }
        box.appendChild(wrap);
      };

      const runEmbedIntoPage = async (btn, payload) => {
        const currentFormId = (document.getElementById('fb-form-id')?.value || '').trim();
        if (!currentFormId) {
          renderEmbedPageResult(false, 'Save your form first before embedding into a page.', { warn: true });
          return;
        }
        btn.disabled = true;
        renderEmbedPageResult(true, 'Embedding form...', {});
        try {
          const res = await fetch('/api/admin/forms/embed-page', {
            method: 'POST',
            headers: apiHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(payload),
          });
          const json = await res.json();
          if (res.ok && json.ok) {
            const pid = json.page_id || json.id || json.page?.id || '';
            const editUrl = json.edit_url || json.editUrl || (pid ? `/admin/pages/edit/${encodeURIComponent(String(pid))}` : '');
            const viewUrl = json.view_url || json.viewUrl || json.url || json.page?.url || '';
            const successMsg = json.message || (
              payload.mode === 'create'
                ? 'New page created with embedded form ✓'
                : json.already_embedded
                ? 'Form is already embedded on this page ✓'
                : 'Form embedded into page ✓'
            );
            renderEmbedPageResult(true, successMsg, { editUrl, viewUrl });
            toast(successMsg);
          } else {
            renderEmbedPageResult(false, json.error || 'Could not embed form into page');
          }
        } catch {
          renderEmbedPageResult(false, 'Network error while embedding form');
        } finally {
          btn.disabled = false;
        }
      };

      const insertExistingBtn = document.getElementById('fb-embed-insert-btn');
      insertExistingBtn?.addEventListener('click', () => {
        const pageSel =
          document.getElementById('fb-embed-page-select') ||
          document.getElementById('fb-embed-page-id') ||
          fbEmbedModal.querySelector('select[name="page_id"]');
        const pageId = Number(pageSel?.value || 0);
        if (!pageId) {
          renderEmbedPageResult(false, 'Please select a page first.', { warn: true });
          return;
        }
        runEmbedIntoPage(insertExistingBtn, {
          slug: getCurrentSlug(),
          mode: 'existing',
          page_id: pageId,
        });
      });

      const createPageBtn = document.getElementById('fb-embed-create-page-btn');
      createPageBtn?.addEventListener('click', () => {
        const titleIn =
          document.getElementById('fb-embed-new-page-title') ||
          document.getElementById('fb-embed-new-title') ||
          fbEmbedModal.querySelector('input[name="new_title"]');
        const newTitle = (titleIn?.value || '').trim() || (fbTitleIn?.value || '').trim() || getCurrentSlug();
        runEmbedIntoPage(createPageBtn, {
          slug: getCurrentSlug(),
          mode: 'create',
          new_title: newTitle,
        });
      });
    }

    fbForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (fbSaveStatus) { fbSaveStatus.style.color = 'var(--vp-muted)'; fbSaveStatus.textContent = 'Saving form...'; }
      const fields = collectCurrentFormFields();

      const email_rules = Array.from(fbEmailsList?.querySelectorAll('.vp-fb-email-card') || []).map((card) => ({
        to: (card.querySelector('.fb-e-to')?.value || '').trim(),
        reply_to: (card.querySelector('.fb-e-reply-to')?.value || '').trim(),
        subject: (card.querySelector('.fb-e-subject')?.value || '').trim(),
        message: card.querySelector('.fb-e-message')?.value || '',
      })).filter((r) => r.to);

      const rawId = document.getElementById('fb-form-id')?.value || '';
      const confirmRadio = fbForm.querySelector('input[name="confirmation_type"]:checked');
      const payload = {
        id: rawId ? Number(rawId) : null,
        title: (fbTitleIn?.value || '').trim(),
        slug: (fbSlugIn?.value || '').trim(),
        submit_label: (document.getElementById('fb-submit-label')?.value || 'Submit').trim(),
        is_active: Boolean(document.getElementById('fb-is-active')?.checked),
        fields,
        confirmation_type: confirmRadio?.value === 'redirect' ? 'redirect' : 'message',
        confirmation_message: document.getElementById('fb-confirm-msg')?.value || '',
        confirmation_redirect: (document.getElementById('fb-confirm-redirect')?.value || '').trim(),
        email_rules,
      };
      try {
        const res = await fetch('/api/admin/forms/save', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Form saved ✓');
          const savedId = json.id || json.form?.id || rawId;
          window.location.assign(savedId ? `/admin/forms?id=${encodeURIComponent(String(savedId))}` : '/admin/forms');
        } else if (fbSaveStatus) {
          fbSaveStatus.style.color = '#ef4444';
          fbSaveStatus.textContent = json.error || 'Could not save form';
        }
      } catch {
        if (fbSaveStatus) {
          fbSaveStatus.style.color = '#ef4444';
          fbSaveStatus.textContent = 'Network error';
        }
      }
    });
  }

  // Delegated Smart Tags Picker (.fb-smart-tag-btn[data-tag])
  document.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('.fb-smart-tag-btn[data-tag]');
    if (!btn) return;
    e.preventDefault();
    const tag = btn.getAttribute('data-tag') || '';
    if (!tag) return;
    const bar = btn.closest('.fb-smart-tags-bar');
    let target = null;
    if (bar) {
      const targetSel = bar.getAttribute('data-target-sel');
      const targetClass = bar.getAttribute('data-target-class');
      if (targetSel) {
        target = document.querySelector(targetSel);
      } else if (targetClass) {
        const cls = targetClass.startsWith('.') ? targetClass : '.' + targetClass;
        const scope = bar.closest('.vp-fb-email-card, .vp-fb-field-card, .form-row, .vp-fb-section') || document;
        target = scope.querySelector(cls) || document.querySelector(cls);
      }
      if (!target) {
        const row = bar.closest('.form-row');
        if (row) target = row.querySelector('textarea, input[type="text"], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
      }
    }
    if (!target) return;
    const val = String(target.value || '');
    const start = Number.isInteger(target.selectionStart) ? target.selectionStart : val.length;
    const end = Number.isInteger(target.selectionEnd) ? target.selectionEnd : start;
    target.value = val.slice(0, start) + tag + val.slice(end);
    const nextPos = start + tag.length;
    target.focus();
    try { target.setSelectionRange(nextPos, nextPos); } catch {}
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Anti-Spam & Cloudflare Turnstile Settings Form (#fb-turnstile-form)
  const fbTurnstileForm = document.getElementById('fb-turnstile-form');
  if (fbTurnstileForm) {
    fbTurnstileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const enabledEl = document.getElementById('fb-ts-enabled') || fbTurnstileForm.querySelector('[name="enabled"]');
      const siteKeyEl = document.getElementById('fb-ts-site-key') || fbTurnstileForm.querySelector('[name="site_key"]');
      const secretKeyEl = document.getElementById('fb-ts-secret-key') || fbTurnstileForm.querySelector('[name="secret_key"]');
      const statusEl = document.getElementById('fb-ts-status');
      const saveBtn = document.getElementById('fb-ts-save-btn') || fbTurnstileForm.querySelector('button[type="submit"]');

      const payload = {
        enabled: Boolean(enabledEl?.checked),
        site_key: (siteKeyEl?.value || '').trim(),
        secret_key: (secretKeyEl?.value || '').trim(),
      };

      if (saveBtn) saveBtn.disabled = true;
      if (statusEl) {
        statusEl.style.color = 'var(--vp-muted)';
        statusEl.textContent = 'Saving anti-spam settings...';
      }
      try {
        const res = await fetch('/api/admin/forms/turnstile', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          if (statusEl) {
            statusEl.style.color = '#10b981';
            statusEl.textContent = json.message || 'Turnstile settings saved ✓';
          }
          if (secretKeyEl) {
            if (payload.secret_key || json.has_secret || json.turnstile?.has_secret) {
              secretKeyEl.placeholder = '•••••••• (saved — leave blank to keep)';
            }
            secretKeyEl.value = '';
          }
          toast('Anti-spam settings saved ✓');
        } else {
          const errMsg = json.error || 'Could not save Turnstile settings';
          if (statusEl) {
            statusEl.style.color = '#ef4444';
            statusEl.textContent = errMsg;
          }
          toast(errMsg);
        }
      } catch {
        if (statusEl) {
          statusEl.style.color = '#ef4444';
          statusEl.textContent = 'Network error';
        }
      } finally {
        if (saveBtn) saveBtn.disabled = false;
      }
    });
  }

  document.querySelectorAll('.fb-delete-form-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.getAttribute('data-form-id') || 0);
      const title = btn.getAttribute('data-form-title') || `#${id}`;
      if (!id || !confirm(`Delete form "${title}" permanently?`)) return;
      try {
        const res = await fetch('/api/admin/forms/delete', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ id }),
        });
        const json = await res.json();
        if (res.ok && json.ok) {
          toast('Form deleted ✓');
          window.location.assign('/admin/forms');
        } else {
          toast(json.error || 'Delete failed');
        }
      } catch {
        toast('Network error');
      }
    });
  });

  document.querySelectorAll('.fb-copy-embed-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.getAttribute('data-copy-embed') || '';
      if (tag) copyTextToClipboard(tag, btn);
    });
  });

  // ==========================================================================
  // Lot 8B: Generic Table Columns Picker & Sortable Table Headers
  // ==========================================================================
  function initTableColumnPicker(container, tableId) {
    if (!container || !tableId || container.dataset.vpColBound === '1') return;
    container.dataset.vpColBound = '1';
    const storageKey = `vyplo_cols_${tableId}`;
    const table = document.getElementById(tableId) || document.querySelector(`table[data-table-id="${CSS.escape(tableId)}"]`);
    if (!table) return;
    const panel = container.classList.contains('vp-col-picker') ? container : container.querySelector('.vp-col-picker, .vp-col-picker-menu');
    const toggleBtn = container.querySelector('.vp-col-picker-btn') || document.querySelector(`[data-col-picker-toggle="${CSS.escape(tableId)}"]`);
    const checkboxes = Array.from((panel || container).querySelectorAll('input[type="checkbox"]'));

    const applyHiddenCols = (hiddenSet) => {
      checkboxes.forEach((cb) => {
        const key = cb.getAttribute('data-col-key') || cb.getAttribute('data-col-toggle') || cb.value;
        if (!key) return;
        const hidden = hiddenSet.has(key);
        cb.checked = !hidden;
        table.querySelectorAll(`th[data-col-key="${CSS.escape(key)}"], td[data-col-key="${CSS.escape(key)}"], th[data-col="${CSS.escape(key)}"], td[data-col="${CSS.escape(key)}"]`).forEach((cell) => {
          cell.style.display = hidden ? 'none' : '';
        });
      });
    };

    let savedHidden = [];
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (Array.isArray(parsed)) savedHidden = parsed;
    } catch {}
    applyHiddenCols(new Set(savedHidden));

    checkboxes.forEach((cb) => {
      cb.addEventListener('change', () => {
        const hiddenArr = [];
        checkboxes.forEach((box) => {
          const key = box.getAttribute('data-col-key') || box.getAttribute('data-col-toggle') || box.value;
          if (key && !box.checked) hiddenArr.push(key);
        });
        applyHiddenCols(new Set(hiddenArr));
        try { localStorage.setItem(storageKey, JSON.stringify(hiddenArr)); } catch {}
      });
    });

    if (toggleBtn && panel) {
      toggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        panel.classList.toggle('open');
      });
      document.addEventListener('click', (e) => {
        if (panel.classList.contains('open') && !panel.contains(e.target) && !toggleBtn.contains(e.target)) {
          panel.classList.remove('open');
        }
      });
    }
  }

  document.querySelectorAll('.vp-col-picker-wrap[data-table-id], .vp-col-picker[data-table-id]').forEach((el) => {
    initTableColumnPicker(el, el.getAttribute('data-table-id'));
  });

  document.querySelectorAll('th.vp-sortable-th[data-sort-key], th.vp-sortable[data-sort-key]').forEach((th) => {
    th.setAttribute('tabindex', '0');
    const doSort = () => {
      const table = th.closest('table');
      const tbody = table?.querySelector('tbody');
      if (!table || !tbody) return;
      const colIdx = Array.from(th.parentElement.children).indexOf(th);
      if (colIdx < 0) return;

      const curDir = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
      table.querySelectorAll('th.vp-sortable-th, th.vp-sortable').forEach((other) => {
        other.removeAttribute('aria-sort');
        const ind = other.querySelector('.vp-sort-ind');
        if (ind) ind.textContent = '';
      });
      th.setAttribute('aria-sort', curDir);
      let ind = th.querySelector('.vp-sort-ind');
      if (!ind) {
        ind = document.createElement('span');
        ind.className = 'vp-sort-ind';
        ind.style.marginInlineStart = '0.28rem';
        th.appendChild(ind);
      }
      ind.textContent = curDir === 'ascending' ? '↑' : '↓';

      const rows = Array.from(tbody.querySelectorAll(':scope > tr')).filter((tr) => tr.id !== 'qe-row' && !tr.querySelector('td[colspan]'));
      const qeRowEl = tbody.querySelector('#qe-row');
      const getVal = (tr) => {
        const td = tr.children[colIdx];
        if (!td) return '';
        const explicit = td.getAttribute('data-sort-val');
        return explicit !== null ? explicit.trim() : (td.textContent || '').trim();
      };
      rows.sort((a, b) => {
        const va = getVal(a);
        const vb = getVal(b);
        const na = Number(va.replace(/[^0-9.-]/g, ''));
        const nb = Number(vb.replace(/[^0-9.-]/g, ''));
        const bothNum = va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb) && /^[\d\s.,%-]+$/.test(va) && /^[\d\s.,%-]+$/.test(vb);
        const cmp = bothNum ? na - nb : va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
        return curDir === 'ascending' ? cmp : -cmp;
      });
      rows.forEach((r) => tbody.appendChild(r));
      if (qeRowEl) tbody.appendChild(qeRowEl);
    };
    th.addEventListener('click', doSort);
    th.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doSort(); }
    });
  });

  // ==========================================================================
  // Lot 8B: Author Bio Live Character Counter (#profile-bio / #profile-bio-count)
  // ==========================================================================
  const profileBioEl = document.getElementById('profile-bio');
  const profileBioCount = document.getElementById('profile-bio-count');
  if (profileBioEl && profileBioCount) {
    const maxLen = Number(profileBioEl.getAttribute('maxlength') || 200);
    const syncBioCount = () => {
      const len = profileBioEl.value.length;
      profileBioCount.textContent = `${len}/${maxLen}`;
      profileBioCount.style.color = len > maxLen ? '#ef4444' : 'var(--vp-muted)';
    };
    profileBioEl.addEventListener('input', syncBioCount);
    syncBioCount();
  }

  // ==========================================================================
  // Lot 8F: PlugoSPEED Pro Actions (Validate License, Preload Sitemap, PageSpeed Score)
  // ==========================================================================
  const psActionStatus = document.getElementById('ps-action-status');
  const psScoreResult = document.getElementById('ps-score-result');

  document.getElementById('ps-validate-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    if (psActionStatus) { psActionStatus.style.color = 'var(--vp-muted)'; psActionStatus.textContent = 'Validating PlugoSPEED license...'; }
    try {
      const res = await fetch('/api/admin/plugospeed/validate', {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: '{}',
      });
      const json = await res.json();
      const ok = Boolean(res.ok && json.ok);
      const msg = ok
        ? `License valid ✓ · Plan: ${json.plan || 'Pro'} (${json.status || 'active'})`
        : (json.error || `Validation failed (HTTP ${res.status})`);
      if (psActionStatus) {
        psActionStatus.style.color = ok ? '#10b981' : '#ef4444';
        psActionStatus.textContent = msg;
      }
      toast(msg);
    } catch {
      if (psActionStatus) { psActionStatus.style.color = '#ef4444'; psActionStatus.textContent = 'Network error'; }
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('ps-preload-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    if (psActionStatus) { psActionStatus.style.color = 'var(--vp-muted)'; psActionStatus.textContent = 'Queuing sitemap cache preload...'; }
    try {
      const res = await fetch('/api/admin/plugospeed/preload', {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: '{}',
      });
      const json = await res.json();
      const ok = Boolean(res.ok && json.ok);
      const msg = ok
        ? `Sitemap preload queued ✓ (${json.queued_urls ?? 0} URLs${json.job_id ? `, Job #${json.job_id}` : ''})`
        : (json.error || `Preload failed (HTTP ${res.status})`);
      if (psActionStatus) {
        psActionStatus.style.color = ok ? '#10b981' : '#ef4444';
        psActionStatus.textContent = msg;
      }
      toast(msg);
    } catch {
      if (psActionStatus) { psActionStatus.style.color = '#ef4444'; psActionStatus.textContent = 'Network error'; }
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('ps-score-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    if (psActionStatus) { psActionStatus.style.color = 'var(--vp-muted)'; psActionStatus.textContent = 'Fetching Core Web Vitals & PageSpeed score...'; }
    try {
      const res = await fetch('/api/admin/plugospeed/score', { headers: apiHeaders() });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        const msg = json.error || `Could not fetch score (HTTP ${res.status})`;
        if (psActionStatus) { psActionStatus.style.color = '#ef4444'; psActionStatus.textContent = msg; }
        toast(msg);
        return;
      }
      if (psActionStatus) { psActionStatus.style.color = '#10b981'; psActionStatus.textContent = 'PageSpeed telemetry updated ✓'; }
      if (psScoreResult) {
        psScoreResult.textContent = '';
        const wrap = document.createElement('div');
        wrap.style.display = 'flex';
        wrap.style.flexWrap = 'wrap';
        wrap.style.gap = '0.5rem';
        wrap.style.marginTop = '0.5rem';

        const mkBadge = (label, val, scoreNum = null) => {
          const b = document.createElement('span');
          const cls = scoreNum !== null ? (scoreNum >= 90 ? 'badge-ok' : scoreNum >= 50 ? 'badge-warn' : 'badge-bad') : '';
          b.className = 'badge ' + cls;
          b.textContent = `${label}: ${val}`;
          return b;
        };
        if (json.mobile_score !== null && json.mobile_score !== undefined) {
          wrap.appendChild(mkBadge('Mobile', `${json.mobile_score}/100`, Number(json.mobile_score)));
        }
        if (json.desktop_score !== null && json.desktop_score !== undefined) {
          wrap.appendChild(mkBadge('Desktop', `${json.desktop_score}/100`, Number(json.desktop_score)));
        }
        const m = json.metrics && typeof json.metrics === 'object' ? json.metrics : null;
        if (m) {
          if (m.lcp !== undefined) wrap.appendChild(mkBadge('LCP', String(m.lcp)));
          if (m.cls !== undefined) wrap.appendChild(mkBadge('CLS', String(m.cls)));
          if (m.inp !== undefined) wrap.appendChild(mkBadge('INP', String(m.inp)));
          if (m.fcp !== undefined) wrap.appendChild(mkBadge('FCP', String(m.fcp)));
          if (m.ttfb !== undefined) wrap.appendChild(mkBadge('TTFB', String(m.ttfb)));
        }
        if (!wrap.children.length) {
          wrap.appendChild(mkBadge('Performance', 'Connected ✓', 100));
        }
        psScoreResult.appendChild(wrap);
      }
    } catch {
      if (psActionStatus) { psActionStatus.style.color = '#ef4444'; psActionStatus.textContent = 'Network error'; }
    } finally {
      btn.disabled = false;
    }
  });

  // Leads Inbox Reader Modal, Auto-Mark-Read & Inline Reply
  const leadModal = document.getElementById('lead-reader-modal');
  if (leadModal) {
    const closeBtn = document.getElementById('lead-reader-close');
    const titleEl = document.getElementById('lead-reader-title');
    const statusEl = document.getElementById('lead-reader-status');
    const formEl = document.getElementById('lead-reader-form');
    const emailEl = document.getElementById('lead-reader-email');
    const dateEl = document.getElementById('lead-reader-date');
    const pageWrapEl = document.getElementById('lead-reader-page-wrap');
    const pageEl = document.getElementById('lead-reader-page');
    const subjectEl = document.getElementById('lead-reader-subject');
    const bodyEl = document.getElementById('lead-reader-body');
    const extraEl = document.getElementById('lead-reader-extra');
    const mailtoEl = document.getElementById('lead-reader-mailto');
    const replyForm = document.getElementById('lead-reply-form');
    const replyIdInput = document.getElementById('lead-reply-id');
    const replySubjectInput = document.getElementById('lead-reply-subject');
    const replyMessageInput = document.getElementById('lead-reply-message');
    const replyFeedback = document.getElementById('lead-reply-feedback');
    const replySubmitBtn = document.getElementById('lead-reply-submit');

    const syncUnreadCountersAfterRead = () => {
      const decNum = (el) => {
        if (!el) return 0;
        const n = Math.max(0, (parseInt(el.textContent || '0', 10) || 0) - 1);
        el.textContent = String(n);
        return n;
      };
      const newCount = decNum(document.getElementById('leads-tab-new'));
      const readTab = document.getElementById('leads-tab-read');
      if (readTab) readTab.textContent = String((parseInt(readTab.textContent || '0', 10) || 0) + 1);

      const navLeadsBadge = document.getElementById('nav-leads-badge');
      if (navLeadsBadge) {
        const rem = decNum(navLeadsBadge);
        if (rem <= 0) navLeadsBadge.remove();
      }
      const topLeadsPill = document.getElementById('topbar-leads-pill');
      const topLeadsCount = document.getElementById('topbar-leads-count');
      if (topLeadsCount) {
        const rem = decNum(topLeadsCount);
        if (rem <= 0 && topLeadsPill) topLeadsPill.remove();
      }
      const navCommentsBadge = document.getElementById('nav-comments-badge');
      const remComments = navCommentsBadge ? (parseInt(navCommentsBadge.textContent || '0', 10) || 0) : 0;
      if (newCount <= 0 && remComments <= 0) {
        document.getElementById('nav-community-pulse')?.remove();
      }
    };

    const setModalStatusBadge = (st) => {
      if (!statusEl) return;
      statusEl.textContent = st;
      statusEl.className = 'badge ' + (st === 'new' ? 'badge-warn' : st === 'read' ? 'badge-ok' : '');
    };

    const markRowReadInDom = (row, data) => {
      data.status = 'read';
      row.setAttribute('data-lead-status', 'read');
      row.setAttribute('data-lead-json', JSON.stringify(data));
      row.classList.remove('is-unread');
      const rowBadge = row.querySelector('.vp-lead-status-badge');
      if (rowBadge) {
        rowBadge.textContent = 'read';
        rowBadge.className = 'badge vp-lead-status-badge badge-ok';
      }
      setModalStatusBadge('read');
      syncUnreadCountersAfterRead();
    };

    let currentLeadHasEmail = true;
    const openLeadModal = (row) => {
      let data = null;
      try {
        data = JSON.parse(row.getAttribute('data-lead-json') || '{}');
      } catch {
        data = null;
      }
      if (!data || !data.id) return;

      if (titleEl) titleEl.textContent = data.name || data.email || 'Lead';
      setModalStatusBadge(data.status || 'new');
      if (formEl) formEl.textContent = data.form_name || 'contact';
      if (emailEl) {
        emailEl.textContent = data.email || '—';
        emailEl.href = data.email ? `mailto:${data.email}` : '#';
      }
      if (dateEl) dateEl.textContent = data.created_at || '';
      if (pageWrapEl && pageEl) {
        if (data.page_url) {
          pageEl.textContent = data.page_url;
          pageWrapEl.style.display = 'block';
        } else {
          pageWrapEl.style.display = 'none';
        }
      }
      if (subjectEl) {
        if (data.subject) {
          subjectEl.textContent = data.subject;
          subjectEl.style.display = 'block';
        } else {
          subjectEl.style.display = 'none';
        }
      }
      if (bodyEl) bodyEl.textContent = data.message || '—';

      if (extraEl) {
        extraEl.textContent = '';
        const fields = Array.isArray(data.extra_fields) ? data.extra_fields : [];
        if (fields.length) {
          extraEl.style.display = 'flex';
          extraEl.style.flexWrap = 'wrap';
          extraEl.style.gap = '0.4rem';
          fields.forEach(([k, v]) => {
            const chip = document.createElement('span');
            chip.className = 'badge';
            chip.style.whiteSpace = 'normal';
            chip.style.wordBreak = 'break-word';
            const strong = document.createElement('strong');
            strong.textContent = `${k}: `;
            chip.append(strong, document.createTextNode(String(v)));
            extraEl.appendChild(chip);
          });
        } else {
          extraEl.style.display = 'none';
        }
      }

      const cleanLeadEmail = String(data.email || '').replace(/[\r\n\u0000-\u001f\u007f]/g, '').trim();
      const hasLeadEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanLeadEmail);
      currentLeadHasEmail = hasLeadEmail;
      const buildSafeMailtoHref = (addr, sub) => {
        const at = addr.indexOf('@');
        const targetAddr = at > 0
          ? `${encodeURIComponent(addr.slice(0, at))}@${encodeURIComponent(addr.slice(at + 1))}`
          : encodeURIComponent(addr);
        return `mailto:${targetAddr}?subject=${encodeURIComponent(sub)}`;
      };
      const defaultReplySub = data.subject ? `Re: ${data.subject}` : `Re: ${data.form_name || 'Contact'}`;
      if (mailtoEl) {
        if (hasLeadEmail) {
          mailtoEl.href = buildSafeMailtoHref(cleanLeadEmail, defaultReplySub);
          mailtoEl.style.display = 'inline-flex';
          mailtoEl.removeAttribute('aria-disabled');
          mailtoEl.tabIndex = 0;
        } else {
          mailtoEl.href = '#';
          mailtoEl.style.display = 'none';
          mailtoEl.setAttribute('aria-disabled', 'true');
          mailtoEl.tabIndex = -1;
        }
      }
      if (replyForm) {
        if (replyIdInput) replyIdInput.value = String(data.id);
        if (replySubjectInput) replySubjectInput.value = defaultReplySub;
        if (replyMessageInput) replyMessageInput.value = '';
        if (replySubmitBtn) {
          replySubmitBtn.disabled = !hasLeadEmail;
          replySubmitBtn.setAttribute('aria-disabled', hasLeadEmail ? 'false' : 'true');
        }
        if (replyFeedback) {
          if (!hasLeadEmail) {
            replyFeedback.style.display = 'block';
            replyFeedback.style.background = 'rgba(245,158,11,0.12)';
            replyFeedback.style.color = 'var(--vp-warn)';
            replyFeedback.textContent = 'No reply email address was provided on this submission.';
          } else {
            replyFeedback.style.display = 'none';
            replyFeedback.textContent = '';
          }
        }
      }

      leadModal.classList.add('open');

      if ((row.getAttribute('data-lead-status') || data.status) === 'new' && row.dataset.markingRead !== '1') {
        row.dataset.markingRead = '1';
        fetch('/api/admin/leads/status', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ id: data.id, status: 'read' }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((res) => {
            if (res && res.ok) markRowReadInDom(row, data);
            else delete row.dataset.markingRead;
          })
          .catch(() => { delete row.dataset.markingRead; });
      }
    };

    const closeLeadModal = () => leadModal.classList.remove('open');
    closeBtn?.addEventListener('click', closeLeadModal);
    leadModal.addEventListener('click', (e) => {
      if (e.target === leadModal) closeLeadModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && leadModal.classList.contains('open')) closeLeadModal();
    });

    document.querySelectorAll('.vp-lead-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('a, button, form, input, select')) {
          if (e.target.closest('.vp-lead-open-btn')) {
            e.preventDefault();
            openLeadModal(row);
          }
          return;
        }
        openLeadModal(row);
      });
    });

    replyForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!replyIdInput || !replySubjectInput || !replyMessageInput || !currentLeadHasEmail) return;
      const sendingLabel = replyForm.getAttribute('data-sending') || 'Sending...';
      const sendLabel = replyForm.getAttribute('data-send') || 'Send Reply';
      const sentLabel = replyForm.getAttribute('data-sent') || 'Reply sent successfully!';
      if (replySubmitBtn) {
        replySubmitBtn.disabled = true;
        const sp = replySubmitBtn.querySelector('span');
        if (sp) sp.textContent = sendingLabel;
      }
      if (replyFeedback) replyFeedback.style.display = 'none';
      try {
        const res = await fetch('/api/admin/leads/reply', {
          method: 'POST',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            id: Number(replyIdInput.value),
            subject: replySubjectInput.value.trim(),
            message: replyMessageInput.value.trim(),
          }),
        });
        const json = await res.json().catch(() => null);
        if (replyFeedback) {
          replyFeedback.style.display = 'block';
          if (res.ok && json && json.ok) {
            replyFeedback.style.background = 'rgba(16,185,129,0.12)';
            replyFeedback.style.color = 'var(--vp-ok)';
            replyFeedback.textContent = sentLabel;
            replyMessageInput.value = '';
            toast(sentLabel);
          } else {
            replyFeedback.style.background = 'rgba(220,38,38,0.1)';
            replyFeedback.style.color = 'var(--vp-danger)';
            replyFeedback.textContent = (json && json.error) || 'Failed to send reply.';
          }
        }
      } catch {
        if (replyFeedback) {
          replyFeedback.style.display = 'block';
          replyFeedback.style.background = 'rgba(220,38,38,0.1)';
          replyFeedback.style.color = 'var(--vp-danger)';
          replyFeedback.textContent = 'Network error while sending reply.';
        }
      } finally {
        if (replySubmitBtn) {
          replySubmitBtn.disabled = !currentLeadHasEmail;
          const sp = replySubmitBtn.querySelector('span');
          if (sp) sp.textContent = sendLabel;
        }
      }
    });
  }

  // Google Search Console URL Inspection handler (DOM APIs only, zero innerHTML)
  const gscInspectForm = document.getElementById('vp-gsc-inspect-form');
  const gscInspectInput = document.getElementById('vp-gsc-inspect-url');
  const gscInspectResult = document.getElementById('vp-gsc-inspect-result');
  if (gscInspectForm && gscInspectInput && gscInspectResult) {
    const renderInspectError = (msg) => {
      gscInspectResult.textContent = '';
      const box = document.createElement('div');
      box.setAttribute('role', 'alert');
      box.style.padding = '0.6rem 0.85rem';
      box.style.borderRadius = '8px';
      box.style.fontSize = '0.82rem';
      box.style.background = 'rgba(239,68,68,0.1)';
      box.style.border = '1px solid rgba(239,68,68,0.3)';
      box.style.color = 'var(--vp-danger)';
      box.textContent = String(msg || 'Failed to inspect URL.');
      gscInspectResult.appendChild(box);
    };
    const appendInspectRow = (parent, label, value, isCode = false) => {
      if (!value) return;
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.flexWrap = 'wrap';
      row.style.gap = '0.35rem 0.6rem';
      row.style.fontSize = '0.8rem';
      row.style.marginTop = '0.35rem';
      const dt = document.createElement('span');
      dt.style.color = 'var(--vp-muted)';
      dt.style.fontWeight = '600';
      dt.textContent = label + ':';
      const dd = document.createElement(isCode ? 'code' : 'span');
      dd.textContent = String(value);
      if (isCode) {
        dd.style.fontSize = '0.78rem';
        dd.style.wordBreak = 'break-all';
        dd.style.direction = 'ltr';
      }
      row.appendChild(dt);
      row.appendChild(dd);
      parent.appendChild(row);
    };
    gscInspectForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetUrl = String(gscInspectInput.value || '').trim();
      if (!targetUrl) {
        gscInspectInput.focus();
        return;
      }
      const submitBtn = gscInspectForm.querySelector('button[type="submit"]');
      const origLabel = submitBtn ? submitBtn.textContent : '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Inspecting...';
      }
      gscInspectResult.textContent = '';
      const loadingEl = document.createElement('div');
      loadingEl.style.fontSize = '0.82rem';
      loadingEl.style.color = 'var(--vp-muted)';
      loadingEl.textContent = 'Inspecting URL in Search Console...';
      gscInspectResult.appendChild(loadingEl);
      try {
        const res = await fetch('/api/admin/google/inspect', {
          method: 'POST',
          credentials: 'same-origin',
          headers: apiHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ url: targetUrl }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || json.ok === false) {
          renderInspectError((json && json.error) || 'Failed to inspect URL.');
          return;
        }
        const data = (json.result && typeof json.result === 'object' ? json.result : json.data && typeof json.data === 'object' ? json.data : json) || {};
        const idx = data.indexStatusResult && typeof data.indexStatusResult === 'object' ? data.indexStatusResult : data;
        const verdict = String(data.verdict ?? idx.verdict ?? '').trim();
        const coverageState = String(data.coverageState ?? idx.coverageState ?? '').trim();
        const lastCrawlTime = String(data.lastCrawlTime ?? idx.lastCrawlTime ?? '').trim();
        const googleCanonical = String(data.googleCanonical ?? idx.googleCanonical ?? '').trim();
        const userCanonical = String(data.userCanonical ?? idx.userCanonical ?? '').trim();
        const rawLink = String(data.inspectionResultLink || '').trim();

        gscInspectResult.textContent = '';
        const box = document.createElement('div');
        box.style.padding = '0.75rem 0.95rem';
        box.style.borderRadius = '8px';
        box.style.background = 'var(--vp-surface-2)';
        box.style.border = '1px solid var(--vp-border)';
        box.style.maxWidth = '760px';

        const head = document.createElement('div');
        head.style.display = 'flex';
        head.style.flexWrap = 'wrap';
        head.style.alignItems = 'center';
        head.style.gap = '0.5rem';
        if (verdict) {
          const upper = verdict.toUpperCase();
          const badge = document.createElement('span');
          badge.className = upper === 'PASS' ? 'badge badge-ok' : upper === 'FAIL' ? 'badge badge-bad' : 'badge badge-warn';
          badge.textContent = verdict;
          head.appendChild(badge);
        }
        if (coverageState) {
          const stateEl = document.createElement('strong');
          stateEl.style.fontSize = '0.84rem';
          stateEl.textContent = coverageState;
          head.appendChild(stateEl);
        }
        if (head.childNodes.length) box.appendChild(head);

        appendInspectRow(box, 'Last crawl', lastCrawlTime, false);
        appendInspectRow(box, 'Google canonical', googleCanonical, true);
        appendInspectRow(box, 'User canonical', userCanonical, true);

        if (rawLink) {
          try {
            const parsed = new URL(rawLink);
            if (parsed.origin === 'https://search.google.com' && parsed.href.startsWith('https://search.google.com/')) {
              const linkWrap = document.createElement('div');
              linkWrap.style.marginTop = '0.55rem';
              const a = document.createElement('a');
              a.href = parsed.href;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              a.className = 'btn btn-sm';
              a.textContent = 'Open in Search Console';
              linkWrap.appendChild(a);
              box.appendChild(linkWrap);
            }
          } catch {}
        }

        if (!box.childNodes.length) {
          const empty = document.createElement('div');
          empty.style.fontSize = '0.82rem';
          empty.style.color = 'var(--vp-muted)';
          empty.textContent = 'No inspection details returned.';
          box.appendChild(empty);
        }
        gscInspectResult.appendChild(box);
      } catch {
        renderInspectError('Network error while inspecting URL.');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = origLabel;
        }
      }
    });
  }
})();
