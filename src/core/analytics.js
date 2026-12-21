/**
 * Vyplo Lot 7D — Cookie-Free Privacy-First Internal Analytics (Zero Dependencies)
 * - Zero cookies, zero IP storage, zero third-party scripts (GDPR-friendly)
 * - Daily aggregated counters in `page_views_daily` (O(1) UPSERT, tiny D1/SQLite footprint)
 */

const BOT_UA_RE = /bot|crawler|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegrambot|headlesschrome|lighthouse|curl|wget|python-requests|go-http-client|uptime/i;

function extractReferrerHost(rawRef, siteUrl = '') {
  if (!rawRef) return '';
  try {
    const u = new URL(String(rawRef).trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const host = u.hostname.toLowerCase().replace(/^www\./, '').slice(0, 120);
    if (siteUrl) {
      try {
        const ownHost = new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, '');
        if (host === ownHost) return '';
      } catch {}
    }
    return host;
  } catch {
    return '';
  }
}

export async function recordPageView(ctx, request, { path = '/', lang = 'en' } = {}) {
  try {
    const ua = String(request?.headers?.get('User-Agent') || '');
    if (BOT_UA_RE.test(ua)) return;
    const cleanPath = String(path || '/').split('?')[0].slice(0, 240) || '/';
    const cleanLang = String(lang || 'en').toLowerCase().replace(/[^a-z-]/g, '').slice(0, 10) || 'en';
    const refHost = extractReferrerHost(request?.headers?.get('Referer') || '', ctx?.siteUrl || '');
    const day = new Date().toISOString().slice(0, 10);

    await ctx.db.run(
      `INSERT INTO page_views_daily (day, path, lang, referrer_host, views)
       VALUES (?, ?, ?, ?, 1)
       ON CONFLICT(day, path, lang, referrer_host) DO UPDATE SET views = views + 1`,
      [day, cleanPath, cleanLang, refHost]
    );
  } catch {
    // Never break public page rendering if analytics table is unavailable
  }
}

export async function getAnalyticsSummary(ctx, days = 30) {
  const windowDays = Math.min(365, Math.max(1, Math.trunc(Number(days) || 30)));
  const sinceDate = new Date(Date.now() - (windowDays - 1) * 86400_000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);

  try {
    const [totals, todayRow, topPaths, topReferrers, byLang, dailySeries] = await Promise.all([
      ctx.db.first('SELECT COALESCE(SUM(views), 0) AS total FROM page_views_daily WHERE day >= ?', [sinceDate]),
      ctx.db.first('SELECT COALESCE(SUM(views), 0) AS total FROM page_views_daily WHERE day = ?', [today]),
      ctx.db.all(
        'SELECT path, SUM(views) AS views FROM page_views_daily WHERE day >= ? GROUP BY path ORDER BY views DESC LIMIT 12',
        [sinceDate]
      ),
      ctx.db.all(
        "SELECT referrer_host, SUM(views) AS views FROM page_views_daily WHERE day >= ? AND referrer_host != '' GROUP BY referrer_host ORDER BY views DESC LIMIT 10",
        [sinceDate]
      ),
      ctx.db.all(
        'SELECT lang, SUM(views) AS views FROM page_views_daily WHERE day >= ? GROUP BY lang ORDER BY views DESC LIMIT 10',
        [sinceDate]
      ),
      ctx.db.all(
        'SELECT day, SUM(views) AS views FROM page_views_daily WHERE day >= ? GROUP BY day ORDER BY day ASC',
        [sinceDate]
      ),
    ]);

    return {
      days: windowDays,
      totalViews: Number(totals?.total || 0),
      todayViews: Number(todayRow?.total || 0),
      topPaths: topPaths || [],
      topReferrers: topReferrers || [],
      byLang: byLang || [],
      dailySeries: dailySeries || [],
    };
  } catch {
    return {
      days: windowDays,
      totalViews: 0,
      todayViews: 0,
      topPaths: [],
      topReferrers: [],
      byLang: [],
      dailySeries: [],
    };
  }
}
