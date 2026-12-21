/**
 * Vyplo Default Theme Layouts (Generic Blog/Site SSR — 8 Languages + RTL + FTS5 Search)
 */

import { encodeMediaUrlPath, escapeHtml, sanitizeHtml } from '../../core/security.js';
import { buildPublicPath, DEFAULT_SOCIAL_SHARE_NETWORKS, SOCIAL_SHARE_NETWORK_IDS } from '../../core/site-config.js';

const THEME_I18N = {
  en: { search_ph: 'Search articles...', search_btn: 'Search', results_for: 'Search results for', found: 'results', no_results: 'No matching articles found.', enter_query: 'Enter a keyword to search.', no_posts: 'No published posts yet. Open', to_create: 'to create your first post.', prev: 'Previous', next: 'Next', back_home: 'Back to Home', comments: 'Comments', leave_comment: 'Leave a Comment', your_name: 'Your name', your_email: 'Email (optional, never shown)', your_comment: 'Write your comment...', submit_comment: 'Post Comment', no_comments: 'No comments yet. Be the first to share your thoughts!', toc_title: 'Table of Contents', share_title: 'Share', copy_link: 'Copy link' },
  fr: { search_ph: 'Rechercher des articles...', search_btn: 'Rechercher', results_for: 'Résultats de recherche pour', found: 'résultats', no_results: 'Aucun article correspondant trouvé.', enter_query: 'Saisissez un mot-clé pour rechercher.', no_posts: 'Aucun article publié pour le moment. Ouvrez', to_create: 'pour créer votre premier article.', prev: 'Précédent', next: 'Suivant', back_home: 'Retour à l’accueil', comments: 'Commentaires', leave_comment: 'Laisser un commentaire', your_name: 'Votre nom', your_email: 'E-mail (optionnel, jamais affiché)', your_comment: 'Écrivez votre commentaire...', submit_comment: 'Publier le commentaire', no_comments: 'Aucun commentaire pour le moment. Soyez le premier à réagir !', toc_title: 'Table des matières', share_title: 'Partager', copy_link: 'Copier le lien' },
  ar: { search_ph: 'ابحث في المقالات...', search_btn: 'بحث', results_for: 'نتائج البحث عن', found: 'نتيجة', no_results: 'لم يتم العثور على مقالات مطابقة.', enter_query: 'أدخل كلمة مفتاحية للبحث.', no_posts: 'لا توجد مقالات منشورة بعد. افتح', to_create: 'لإنشاء أول مقال لك.', prev: 'السابق', next: 'التالي', back_home: 'العودة للرئيسية', comments: 'التعليقات', leave_comment: 'اترك تعليقاً', your_name: 'الاسم', your_email: 'البريد الإلكتروني (اختياري، لن يُنشر)', your_comment: 'اكتب تعليقك...', submit_comment: 'إرسال التعليق', no_comments: 'لا توجد تعليقات بعد. كن أول من يشارك برأيه!', toc_title: 'جدول المحتويات', share_title: 'مشاركة', copy_link: 'نسخ الرابط' },
  es: { search_ph: 'Buscar artículos...', search_btn: 'Buscar', results_for: 'Resultados de búsqueda para', found: 'resultados', no_results: 'No se encontraron artículos.', enter_query: 'Escribe una palabra clave para buscar.', no_posts: 'Aún no hay artículos publicados. Abre', to_create: 'para crear tu primer artículo.', prev: 'Anterior', next: 'Siguiente', back_home: 'Volver al inicio', comments: 'Comentarios', leave_comment: 'Dejar un comentario', your_name: 'Tu nombre', your_email: 'Correo (opcional, privado)', your_comment: 'Escribe tu comentario...', submit_comment: 'Publicar comentario', no_comments: 'Aún no hay comentarios.', toc_title: 'Tabla de contenidos', share_title: 'Compartir', copy_link: 'Copiar enlace' },
  pt: { search_ph: 'Pesquisar artigos...', search_btn: 'Pesquisar', results_for: 'Resultados da pesquisa para', found: 'resultados', no_results: 'Nenhum artigo encontrado.', enter_query: 'Digite uma palavra-chave para pesquisar.', no_posts: 'Nenhum post publicado ainda. Abra', to_create: 'para criar seu primeiro post.', prev: 'Anterior', next: 'Próxima', back_home: 'Voltar ao início', comments: 'Comentários', leave_comment: 'Deixe um comentário', your_name: 'Seu nome', your_email: 'E-mail (opcional, privado)', your_comment: 'Escreva seu comentário...', submit_comment: 'Enviar comentário', no_comments: 'Ainda não há comentários.', toc_title: 'Índice', share_title: 'Compartilhar', copy_link: 'Copiar link' },
  zh: { search_ph: '搜索文章...', search_btn: '搜索', results_for: '搜索结果：', found: '条结果', no_results: '未找到匹配的文章。', enter_query: '请输入关键词进行搜索。', no_posts: '暂无已发布的文章。请打开', to_create: '创建你的第一篇文章。', prev: '上一页', next: '下一页', back_home: '返回首页', comments: '评论', leave_comment: '发表评论', your_name: '您的名字', your_email: '邮箱（可选，不会公开）', your_comment: '写下您的评论...', submit_comment: '提交评论', no_comments: '暂无评论，欢迎抢占沙发！', toc_title: '目录', share_title: '分享', copy_link: '复制链接' },
  ja: { search_ph: '記事を検索...', search_btn: '検索', results_for: '検索結果:', found: '件', no_results: '一致する記事が見つかりませんでした。', enter_query: '検索キーワードを入力してください。', no_posts: '公開済みの記事はまだありません。', to_create: 'から最初の記事を作成してください。', prev: '前へ', next: '次へ', back_home: 'ホームへ戻る', comments: 'コメント', leave_comment: 'コメントを投稿', your_name: 'お名前', your_email: 'メール（任意・非公開）', your_comment: 'コメントを入力...', submit_comment: 'コメントを送信', no_comments: 'まだコメントはありません。', toc_title: '目次', share_title: '共有', copy_link: 'リンクをコピー' },
  de: { search_ph: 'Artikel durchsuchen...', search_btn: 'Suchen', results_for: 'Suchergebnisse für', found: 'Treffer', no_results: 'Keine passenden Artikel gefunden.', enter_query: 'Geben Sie ein Suchwort ein.', no_posts: 'Noch keine veröffentlichten Beiträge. Öffnen Sie', to_create: 'um Ihren ersten Beitrag zu erstellen.', prev: 'Zurück', next: 'Weiter', back_home: 'Zur Startseite', comments: 'Kommentare', leave_comment: 'Kommentar hinterlassen', your_name: 'Ihr Name', your_email: 'E-Mail (optional, privat)', your_comment: 'Kommentar schreiben...', submit_comment: 'Kommentar senden', no_comments: 'Noch keine Kommentare.', toc_title: 'Inhaltsverzeichnis', share_title: 'Teilen', copy_link: 'Link kopieren' },
};

function ti(lang, key) {
  return (THEME_I18N[lang] || THEME_I18N.en)[key] || THEME_I18N.en[key] || key;
}

export function renderHomePage({ lang, siteConfig, customTexts, entries }) {
  const title = customTexts[`hero_title_${lang}`] || siteConfig.site_name || 'Vyplo';
  const subtitle = customTexts[`hero_subtitle_${lang}`] || siteConfig.tagline || '';
  const searchAction = buildPublicPath(siteConfig, lang, 'search');

  const langEsc = escapeHtml(lang);

  return `
<section class="hero" data-draggable-section="hero">
  <div class="container">
    <h1 data-editable-key="hero_title_${langEsc}">${escapeHtml(title)}</h1>
    <p style="color:var(--text-muted);max-width:680px;" data-editable-key="hero_subtitle_${langEsc}">${escapeHtml(subtitle)}</p>
    <form action="${escapeHtml(searchAction)}" method="GET" style="display:flex;gap:0.5rem;max-width:460px;margin-top:1.25rem;">
      <input type="search" name="q" placeholder="${escapeHtml(ti(lang, 'search_ph'))}" required maxlength="120" style="flex:1;padding:0.6rem 0.85rem;border:1px solid var(--border);border-radius:8px;">
      <button type="submit" class="btn-primary">${escapeHtml(ti(lang, 'search_btn'))}</button>
    </form>
  </div>
</section>
<section class="container" data-draggable-section="featured">
  <div class="grid">
    ${entries.length
      ? entries.map((e) => `<article class="card">${e.featured_key ? `<img class="vp-card-thumb" src="/media/${encodeMediaUrlPath(e.featured_key)}" alt="${escapeHtml(e.featured_alt || e.title)}" loading="lazy">` : ''}<h3><a href="${escapeHtml(buildPublicPath(siteConfig, lang, encodeURIComponent(e.slug)))}">${escapeHtml(e.title)}</a></h3><p style="color:var(--text-muted);">${escapeHtml(e.summary || '')}</p></article>`).join('')
      : `<p style="color:var(--text-muted);">${escapeHtml(ti(lang, 'no_posts'))} <a href="/admin">/admin</a> ${escapeHtml(ti(lang, 'to_create'))}</p>`}
  </div>
</section>`;
}

export function renderSearchPage({ lang, query, results, total, page, totalPages, siteConfig = {} }) {
  const qEsc = escapeHtml(query || '');
  const qUrl = encodeURIComponent(query || '');
  const homeHref = buildPublicPath(siteConfig, lang, '');
  const searchAction = buildPublicPath(siteConfig, lang, 'search');
  const backArrowSvg = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;${lang === 'ar' ? 'transform:scaleX(-1);' : ''}" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg>`;
  return `
<section class="container" style="max-width:900px;padding:2.25rem 1.25rem;">
  <div style="margin-bottom:1.25rem;"><a href="${escapeHtml(homeHref)}" style="display:inline-flex;align-items:center;gap:0.35rem;font-size:0.9rem;color:var(--text-muted);">${backArrowSvg} <span>${escapeHtml(ti(lang, 'back_home'))}</span></a></div>
  <form action="${escapeHtml(searchAction)}" method="GET" style="display:flex;gap:0.5rem;max-width:540px;margin-bottom:1.5rem;">
    <input type="search" name="q" value="${qEsc}" placeholder="${escapeHtml(ti(lang, 'search_ph'))}" maxlength="120" style="flex:1;padding:0.65rem 0.9rem;border:1px solid var(--border);border-radius:8px;">
    <button type="submit" class="btn-primary">${escapeHtml(ti(lang, 'search_btn'))}</button>
  </form>
  ${query
    ? `<h1 style="font-size:1.65rem;margin-bottom:0.35rem;">${escapeHtml(ti(lang, 'results_for'))} &ldquo;${qEsc}&rdquo;</h1>
       <p style="color:var(--text-muted);margin-bottom:1.5rem;">${Number(total) || 0} ${escapeHtml(ti(lang, 'found'))}</p>`
    : `<p style="color:var(--text-muted);">${escapeHtml(ti(lang, 'enter_query'))}</p>`}
  ${results.length
    ? `<div class="grid">${results.map((r) => `
        <article class="card">
          ${r.featured_key ? `<img class="vp-card-thumb" src="/media/${encodeMediaUrlPath(r.featured_key)}" alt="${escapeHtml(r.featured_alt || r.title)}" loading="lazy">` : ''}
          <h3><a href="${escapeHtml(buildPublicPath(siteConfig, lang, encodeURIComponent(r.slug)))}">${escapeHtml(r.title)}</a></h3>
          <p style="color:var(--text-muted);">${escapeHtml(r.excerpt || r.summary || '')}</p>
        </article>`).join('')}</div>`
    : (query ? `<p style="color:var(--text-muted);">${escapeHtml(ti(lang, 'no_results'))}</p>` : '')}
  ${totalPages > 1
    ? `<nav style="display:flex;gap:0.75rem;align-items:center;margin-top:2rem;">
        ${page > 1 ? `<a class="btn-primary" href="${escapeHtml(searchAction)}?q=${qUrl}&amp;page=${page - 1}">${escapeHtml(ti(lang, 'prev'))}</a>` : ''}
        <span style="color:var(--text-muted);">${page} / ${totalPages}</span>
        ${page < totalPages ? `<a class="btn-primary" href="${escapeHtml(searchAction)}?q=${qUrl}&amp;page=${page + 1}">${escapeHtml(ti(lang, 'next'))}</a>` : ''}
      </nav>`
    : ''}
</section>`;
}

function decodeBasicEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function buildTableOfContentsAndBody(rawHtml) {
  const html = String(rawHtml || '');
  const tocItems = [];
  const usedIds = new Set();
  let idx = 0;
  const outHtml = html.replace(/<h([23])([^>]{0,500})>([\s\S]{1,1000}?)<\/h\1>/gi, (full, lvl, attrs, inner) => {
    const plain = decodeBasicEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!plain) return full;
    const idMatch = attrs.match(/\bid\s*=\s*["']([a-zA-Z0-9_-]+)["']/i);
    let id = idMatch ? idMatch[1] : '';
    if (!id) {
      do {
        idx += 1;
        id = `sec-${idx}`;
      } while (usedIds.has(id));
    }
    usedIds.add(id);
    tocItems.push({ level: Number(lvl), id, text: plain.slice(0, 140) });
    if (idMatch) return full;
    return `<h${lvl}${attrs} id="${escapeHtml(id)}">${inner}</h${lvl}>`;
  });
  return { tocItems, bodyHtml: outHtml };
}

function renderSocialShareBar({ title, url, lang, networks }) {
  const u = encodeURIComponent(url || '');
  const t = encodeURIComponent(title || '');
  const combo = encodeURIComponent(`${title || ''} ${url || ''}`.trim());
  const active = Array.isArray(networks)
    ? networks.filter((id) => SOCIAL_SHARE_NETWORK_IDS.includes(id))
    : DEFAULT_SOCIAL_SHARE_NETWORKS;
  if (!active.length) return '';

  const defs = {
    x: () => `<a class="vp-share-btn" href="https://x.com/intent/tweet?text=${t}&amp;url=${u}" target="_blank" rel="noopener noreferrer" aria-label="Share on Twitter / X">
      <svg viewBox="0 0 24 24"><path d="M4 4l16 16M20 4L4 20"/></svg><span>Twitter / X</span>
    </a>`,
    facebook: () => `<a class="vp-share-btn" href="https://www.facebook.com/sharer/sharer.php?u=${u}" target="_blank" rel="noopener noreferrer" aria-label="Share on Facebook">
      <svg viewBox="0 0 24 24"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg><span>Facebook</span>
    </a>`,
    linkedin: () => `<a class="vp-share-btn" href="https://www.linkedin.com/sharing/share-offsite/?url=${u}" target="_blank" rel="noopener noreferrer" aria-label="Share on LinkedIn">
      <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 11v5M8 8v.01M12 16v-5a2 2 0 0 1 4 0v5"/></svg><span>LinkedIn</span>
    </a>`,
    whatsapp: () => `<a class="vp-share-btn" href="https://api.whatsapp.com/send?text=${combo}" target="_blank" rel="noopener noreferrer" aria-label="Share on WhatsApp">
      <svg viewBox="0 0 24 24"><path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 21l2-5.2A8.5 8.5 0 1 1 21 11.5z"/><path d="M9.5 9.5c.4 1.8 2.2 3.6 4 4l1.2-1.2 2 .8-.6 1.8c-2.6.2-6.8-4-6.6-6.6l1.8-.6.8 2-1.2 1.2"/></svg><span>WhatsApp</span>
    </a>`,
    telegram: () => `<a class="vp-share-btn" href="https://t.me/share/url?url=${u}&amp;text=${t}" target="_blank" rel="noopener noreferrer" aria-label="Share on Telegram">
      <svg viewBox="0 0 24 24"><path d="M22 3L2 11l7 2.5L19 7l-7.5 8.5L15 21l7-18z"/></svg><span>Telegram</span>
    </a>`,
    pinterest: () => `<a class="vp-share-btn" href="https://pinterest.com/pin/create/button/?url=${u}&amp;description=${t}" target="_blank" rel="noopener noreferrer" aria-label="Share on Pinterest">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M10.5 19l1.8-7.2M9.5 14a3.5 3.5 0 1 1 5.6-2.5c0 2-1.2 3.2-2.8 3.2-.8 0-1.4-.4-1.6-1"/></svg><span>Pinterest</span>
    </a>`,
    reddit: () => `<a class="vp-share-btn" href="https://www.reddit.com/submit?url=${u}&amp;title=${t}" target="_blank" rel="noopener noreferrer" aria-label="Share on Reddit">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="14" r="6"/><path d="M12 8l1.5-4.5L18 5"/><circle cx="19" cy="5" r="1"/><circle cx="10" cy="13.5" r=".8"/><circle cx="14" cy="13.5" r=".8"/><path d="M9.5 16.5c1.5 1 3.5 1 5 0"/></svg><span>Reddit</span>
    </a>`,
    threads: () => `<a class="vp-share-btn" href="https://www.threads.net/intent/post?text=${combo}" target="_blank" rel="noopener noreferrer" aria-label="Share on Threads">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M15 12c0 2.2-1.3 3.5-3 3.5s-3-1.2-3-2.8 1.2-2.7 3-2.7c1.6 0 2.8.8 3 2.2.2 1.8-.6 4.3-3.2 4.3-2.4 0-4.3-1.8-4.3-4.5s2-4.5 4.6-4.5c2 0 3.5.9 4.2 2.3"/></svg><span>Threads</span>
    </a>`,
    bluesky: () => `<a class="vp-share-btn" href="https://bsky.app/intent/compose?text=${combo}" target="_blank" rel="noopener noreferrer" aria-label="Share on Bluesky">
      <svg viewBox="0 0 24 24"><path d="M12 11c-2-3.5-6-6-8-5s-1 5 1 7c1.5 1.5 4 1.5 5 1-2 .5-4 2-3 4.5s4 1.5 5-2c1 3.5 4 4.5 5 2s-1-4-3-4.5c1 .5 3.5.5 5-1 2-2 3-6 1-7s-6 1.5-8 5z"/></svg><span>Bluesky</span>
    </a>`,
    hackernews: () => `<a class="vp-share-btn" href="https://news.ycombinator.com/submitlink?u=${u}&amp;t=${t}" target="_blank" rel="noopener noreferrer" aria-label="Share on Hacker News">
      <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 7l4 6 4-6M12 13v5"/></svg><span>Hacker News</span>
    </a>`,
    email: () => `<a class="vp-share-btn" href="mailto:?subject=${t}&amp;body=${combo}" aria-label="Share via Email">
      <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg><span>Email</span>
    </a>`,
    copy: () => `<button type="button" class="vp-share-btn" data-copy-url="${escapeHtml(url || '')}" aria-label="${escapeHtml(ti(lang, 'copy_link'))}">
      <svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>${escapeHtml(ti(lang, 'copy_link'))}</span>
    </button>`,
  };

  const buttons = active.map((id) => (defs[id] ? defs[id]() : '')).filter(Boolean).join('');
  if (!buttons) return '';
  return `<div class="vp-share-bar" aria-label="${escapeHtml(ti(lang, 'share_title'))}">
    <span class="vp-share-label">${escapeHtml(ti(lang, 'share_title'))}:</span>
    ${buttons}
  </div>`;
}

export function renderEntryPage({ entry, lang = 'en', comments = [], isPreview = false, siteConfig = {}, canonicalUrl = '' }) {
  const isPost = entry.post_type !== 'page';
  const showComments = !isPreview && isPost && Number(entry.content_id || entry.id) > 0;
  const cid = Number(entry.content_id || entry.id);
  let renderedBody = sanitizeHtml(entry.body_html || '');
  let tocHtml = '';
  if (isPost && siteConfig?.enable_toc) {
    const tocRes = buildTableOfContentsAndBody(renderedBody);
    renderedBody = tocRes.bodyHtml;
    if (tocRes.tocItems.length >= 2) {
      tocHtml = `<nav class="vp-toc" aria-label="${escapeHtml(ti(lang, 'toc_title'))}">
        <div class="vp-toc-title">${escapeHtml(ti(lang, 'toc_title'))}</div>
        <ol>${tocRes.tocItems.map((it) => `<li class="vp-toc-h${it.level}"><a href="#${escapeHtml(it.id)}">${escapeHtml(it.text)}</a></li>`).join('')}</ol>
      </nav>`;
    }
  }
  const shareHtml = !isPreview && isPost && siteConfig?.enable_social_share
    ? renderSocialShareBar({ title: entry.title, url: canonicalUrl, lang, networks: siteConfig?.social_share_networks })
    : '';
  const commentsHtml = showComments
    ? `<section class="vp-comments" id="comments">
        <h2 style="font-size:1.35rem;margin:0 0 1rem;">${escapeHtml(ti(lang, 'comments'))} (${comments.length})</h2>
        ${
          comments.length
            ? comments
                .map(
                  (c) => `<div class="vp-comment-item">
                    <div class="vp-comment-meta">
                      <strong>${escapeHtml(c.author_name || 'Reader')}</strong>
                      <span>${escapeHtml(String(c.created_at || '').slice(0, 10))}</span>
                    </div>
                    <p style="margin:0;white-space:pre-wrap;">${escapeHtml(c.body || '')}</p>
                  </div>`
                )
                .join('')
            : `<p style="color:var(--text-muted);">${escapeHtml(ti(lang, 'no_comments'))}</p>`
        }
        <form class="vp-comment-form" id="vp-public-comment-form" data-content-id="${cid}">
          <h3 style="margin:0;font-size:1.05rem;">${escapeHtml(ti(lang, 'leave_comment'))}</h3>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0.75rem;">
            <input type="text" name="author_name" required minlength="2" maxlength="80" placeholder="${escapeHtml(ti(lang, 'your_name'))}">
            <input type="email" name="author_email" maxlength="160" placeholder="${escapeHtml(ti(lang, 'your_email'))}">
          </div>
          <textarea name="body" rows="3" required minlength="3" maxlength="2000" placeholder="${escapeHtml(ti(lang, 'your_comment'))}"></textarea>
          <div style="display:flex;align-items:center;gap:0.85rem;flex-wrap:wrap;">
            <button type="submit" class="btn-primary">${escapeHtml(ti(lang, 'submit_comment'))}</button>
            <span id="vp-comment-status" style="font-size:0.88rem;color:var(--text-muted);"></span>
          </div>
        </form>
      </section>`
    : '';

  return `
<article class="container" style="max-width:820px;padding:2.5rem 1.25rem;">
  <h1 style="font-size:2.2rem;margin-bottom:0.5rem;">${escapeHtml(entry.title)}</h1>
  ${entry.subtitle ? `<p style="color:var(--text-muted);font-size:1.1rem;">${escapeHtml(entry.subtitle)}</p>` : ''}
  ${entry.featured_key ? `<figure style="margin:1.5rem 0;"><img src="/media/${encodeMediaUrlPath(entry.featured_key)}" alt="${escapeHtml(entry.featured_alt || entry.title)}" style="width:100%;max-height:460px;object-fit:contain;background:var(--surface-alt);border-radius:12px;"></figure>` : ''}
  ${tocHtml}
  <div class="vp-entry-body" style="margin-top:1.5rem;">${renderedBody}</div>
  ${shareHtml}
  ${commentsHtml}
</article>`;
}
