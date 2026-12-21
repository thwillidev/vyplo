import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  decodeHtmlEntities,
  parseWordPressSqlBackup,
  renderRecipeCardHtml,
} from '../src/core/wp-sql-importer.js';
import { renderHtmlDocument } from '../src/core/renderer.js';
import { renderDefaultStyles } from '../src/themes/default/styles.js';
import { runWordPressSqlImportInDir } from '../bin/local-import.mjs';
import { detectProjectStack } from '../bin/connect.mjs';
import { createNodeContext } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Minimal valid 1x1 PNG raster image for offline wp-content/uploads import tests
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function buildSyntheticWpSql({ wpLang = '', withPolylang = false } = {}) {
  const themeMods =
    'a:4:{s:18:"generate_copyright";s:28:"Tasty Kitchen %current_year%";s:18:"nav_menu_locations";a:1:{s:7:"primary";i:8;}s:11:"custom_logo";i:489;s:18:"custom_css_post_id";i:0;}';
  const genSettings =
    'a:4:{s:16:"background_color";s:7:"#fffefe";s:10:"text_color";s:7:"#3a3a3a";s:10:"link_color";s:7:"#bc670b";s:27:"navigation_background_color";s:7:"#D6C0B3";}';
  const activePlugins = withPolylang
    ? 'a:1:{i:0;s:21:"polylang/polylang.php";}'
    : 'a:1:{i:0;s:36:"contact-form-7/wp-contact-form-7.php";}';

  return `
CREATE TABLE \`wp_options\` (
  \`option_id\` bigint(20) unsigned NOT NULL,
  \`option_name\` varchar(191) NOT NULL,
  \`option_value\` longtext NOT NULL,
  \`autoload\` varchar(20) NOT NULL
);
INSERT INTO \`wp_options\` VALUES
(1, 'blogname', 'Flavor &amp; Hearth', 'yes'),
(2, 'blogdescription', 'Easy &amp; Fast Recipes', 'yes'),
(3, 'siteurl', 'https://example-recipes.test', 'yes'),
(4, 'WPLANG', '${wpLang}', 'yes'),
(5, 'site_icon', '495', 'yes'),
(6, 'stylesheet', 'generatepress', 'yes'),
(7, 'theme_mods_generatepress', '${themeMods.replace(/'/g, "\\'")}', 'yes'),
(8, 'generate_settings', '${genSettings.replace(/'/g, "\\'")}', 'yes'),
(9, 'active_plugins', '${activePlugins.replace(/'/g, "\\'")}', 'yes');

CREATE TABLE \`wp_posts\` (
  \`ID\` bigint(20) unsigned NOT NULL,
  \`post_author\` bigint(20) unsigned NOT NULL,
  \`post_date\` datetime NOT NULL,
  \`post_date_gmt\` datetime NOT NULL,
  \`post_content\` longtext NOT NULL,
  \`post_title\` text NOT NULL,
  \`post_excerpt\` text NOT NULL,
  \`post_status\` varchar(20) NOT NULL,
  \`comment_status\` varchar(20) NOT NULL,
  \`ping_status\` varchar(20) NOT NULL,
  \`post_password\` varchar(255) NOT NULL,
  \`post_name\` varchar(200) NOT NULL,
  \`to_ping\` text NOT NULL,
  \`pinged\` text NOT NULL,
  \`post_modified\` datetime NOT NULL,
  \`post_modified_gmt\` datetime NOT NULL,
  \`post_content_filtered\` longtext NOT NULL,
  \`post_parent\` bigint(20) unsigned NOT NULL,
  \`guid\` varchar(255) NOT NULL,
  \`menu_order\` int(11) NOT NULL,
  \`post_type\` varchar(20) NOT NULL,
  \`post_mime_type\` varchar(100) NOT NULL,
  \`comment_count\` bigint(20) NOT NULL
);
INSERT INTO \`wp_posts\` VALUES
(489, 1, '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 'Brand Logo', '', 'inherit', 'open', 'closed', '', 'brand-logo', '', '', '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 0, 'https://example-recipes.test/wp-content/uploads/2025/04/logo.png', 0, 'attachment', 'image/png', 0),
(495, 1, '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 'Site Icon', '', 'inherit', 'open', 'closed', '', 'site-icon', '', '', '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 0, 'https://example-recipes.test/wp-content/uploads/2025/04/icon.png', 0, 'attachment', 'image/png', 0),
(101, 1, '2025-04-02 10:00:00', '2025-04-02 10:00:00', '<p>Le poulet avec la sauce pour toute la famille est bien meilleur dans cette recette.</p><!-- wp:wp-tasty/tasty-recipe {"id":500} /-->', 'Chorizo &amp; Poulet &#8211; Recette Maison', 'Une recette facile &amp; rapide', 'publish', 'open', 'closed', '', 'chorizo-poulet', '', '', '2025-04-02 10:00:00', '2025-04-02 10:00:00', '', 0, '', 0, 'post', '', 0),
(102, 1, '2025-04-03 10:00:00', '2025-04-03 10:00:00', '<p>The best wings and sauce for your weekend dinner with friends and family.</p>', 'Buffalo Wings : Flavor &amp; Heat Guide', 'Sweet &amp; spicy wings', 'publish', 'open', 'closed', '', 'buffalo-wings', '', '', '2025-04-03 10:00:00', '2025-04-03 10:00:00', '', 0, '', 0, 'post', '', 0),
(201, 1, '2025-04-01 10:00:00', '2025-04-01 10:00:00', '<p>Contact us anytime.</p>', 'Contact Us', '', 'publish', 'closed', 'closed', '', 'contact-us', '', '', '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 0, '', 0, 'page', '', 0),
(500, 1, '2025-04-02 10:00:00', '2025-04-02 10:00:00', '', 'Spicy &amp; Sweet Chorizo', '', 'publish', 'closed', 'closed', '', 'spicy-chorizo', '', '', '2025-04-02 10:00:00', '2025-04-02 10:00:00', '', 0, '', 0, 'tasty_recipe', '', 0),
(601, 1, '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 'Home', '', 'publish', 'closed', 'closed', '', '601', '', '', '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 0, '', 1, 'nav_menu_item', '', 0),
(602, 1, '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 'Soups &amp; Stews', '', 'publish', 'closed', 'closed', '', '602', '', '', '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 0, '', 2, 'nav_menu_item', '', 0),
(603, 1, '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', '', '', 'publish', 'closed', 'closed', '', '603', '', '', '2025-04-01 10:00:00', '2025-04-01 10:00:00', '', 0, '', 3, 'nav_menu_item', '', 0);

CREATE TABLE \`wp_postmeta\` (
  \`meta_id\` bigint(20) unsigned NOT NULL,
  \`post_id\` bigint(20) unsigned NOT NULL,
  \`meta_key\` varchar(255) NOT NULL,
  \`meta_value\` longtext
);
INSERT INTO \`wp_postmeta\` VALUES
(1, 489, '_wp_attached_file', '2025/04/logo.png'),
(2, 495, '_wp_attached_file', '2025/04/icon.png'),
(3, 500, 'ingredients', '<ul><li>200g chorizo</li></ul>'),
(4, 500, 'instructions', '<ol><li>Cook for 10 min</li></ol>'),
(5, 500, 'prep_time', '10 min'),
(6, 500, 'yield', '4'),
(7, 102, 'rank_math_title', 'Wings &amp; Sauces Guide'),
(8, 601, '_menu_item_type', 'custom'),
(9, 601, '_menu_item_url', 'https://example-recipes.test/'),
(10, 602, '_menu_item_type', 'taxonomy'),
(11, 602, '_menu_item_object', 'category'),
(12, 602, '_menu_item_object_id', '10'),
(13, 603, '_menu_item_type', 'post_type'),
(14, 603, '_menu_item_object', 'page'),
(15, 603, '_menu_item_object_id', '201');

CREATE TABLE \`wp_terms\` (
  \`term_id\` bigint(20) unsigned NOT NULL,
  \`name\` varchar(200) NOT NULL,
  \`slug\` varchar(200) NOT NULL,
  \`term_group\` bigint(10) NOT NULL
);
INSERT INTO \`wp_terms\` VALUES
(8, 'Primary', 'primary', 0),
(10, 'Soups &amp; Stews', 'soups-stews', 0)${withPolylang ? ",\n(20, 'Français', 'fr', 0),\n(21, 'English', 'en', 0)" : ''};

CREATE TABLE \`wp_term_taxonomy\` (
  \`term_taxonomy_id\` bigint(20) unsigned NOT NULL,
  \`term_id\` bigint(20) unsigned NOT NULL,
  \`taxonomy\` varchar(32) NOT NULL,
  \`description\` longtext NOT NULL,
  \`parent\` bigint(20) unsigned NOT NULL,
  \`count\` bigint(20) NOT NULL
);
INSERT INTO \`wp_term_taxonomy\` VALUES
(8, 8, 'nav_menu', '', 0, 3),
(10, 10, 'category', '', 0, 2)${withPolylang ? ",\n(20, 20, 'language', '', 0, 1),\n(21, 21, 'language', '', 0, 1)" : ''};

CREATE TABLE \`wp_term_relationships\` (
  \`object_id\` bigint(20) unsigned NOT NULL,
  \`term_taxonomy_id\` bigint(20) unsigned NOT NULL,
  \`term_order\` int(11) NOT NULL
);
INSERT INTO \`wp_term_relationships\` VALUES
(101, 10, 0),
(102, 10, 0),
(601, 8, 0),
(602, 8, 0),
(603, 8, 0)${withPolylang ? ',\n(101, 20, 0),\n(102, 21, 0)' : ''};

CREATE TABLE \`wp_comments\` (
  \`comment_ID\` bigint(20) unsigned NOT NULL,
  \`comment_post_ID\` bigint(20) unsigned NOT NULL,
  \`comment_author\` tinytext NOT NULL,
  \`comment_author_email\` varchar(100) NOT NULL,
  \`comment_author_url\` varchar(200) NOT NULL,
  \`comment_author_IP\` varchar(100) NOT NULL,
  \`comment_date\` datetime NOT NULL,
  \`comment_date_gmt\` datetime NOT NULL,
  \`comment_content\` text NOT NULL,
  \`comment_karma\` int(11) NOT NULL,
  \`comment_approved\` varchar(20) NOT NULL,
  \`comment_agent\` varchar(255) NOT NULL,
  \`comment_type\` varchar(20) NOT NULL,
  \`comment_parent\` bigint(20) unsigned NOT NULL,
  \`user_id\` bigint(20) unsigned NOT NULL
);
INSERT INTO \`wp_comments\` VALUES
(1, 102, 'Ben &amp; Jerry', 'ben@example.test', '', '', '2025-04-04 10:00:00', '2025-04-04 10:00:00', 'Loved the flavor &amp; heat!', 0, '1', '', 'comment', 0, 0);
`;
}

test('WP SQL Importer: monolingual WPLANG default, HTML entity decoding (no double-decode), Polylang support & localized recipe labels', () => {
  // Single-pass entity decoding safety check (no double-decoding XSS)
  assert.equal(decodeHtmlEntities('Flavor &amp; Heat &#8211; Guide'), 'Flavor & Heat – Guide');
  assert.equal(decodeHtmlEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');

  // 1. Monolingual WordPress (WPLANG = '', no WPML/Polylang): NO phantom EN/FR split!
  const mono = parseWordPressSqlBackup(buildSyntheticWpSql({ wpLang: '', withPolylang: false }));
  assert.equal(mono.site.isMultilingual, false);
  assert.equal(mono.site.defaultLang, 'en');
  assert.equal(mono.site.title, 'Flavor & Hearth');
  assert.equal(mono.site.customLogoId, 489);
  assert.equal(mono.site.siteIconId, 495);
  assert.equal(mono.site.copyright, `Tasty Kitchen ${new Date().getFullYear()}`);
  assert.equal(mono.site.themeColors.accent, '#bc670b');
  assert.equal(mono.site.themeColors.navBg, '#d6c0b3');

  for (const p of mono.posts) {
    assert.equal(p.detectedLang, 'en', `Monolingual WP post "${p.title}" must stay in default lang 'en'`);
  }
  const wingsPost = mono.posts.find((p) => p.slug === 'buffalo-wings');
  const chorizoPost = mono.posts.find((p) => p.slug === 'chorizo-poulet');
  assert.equal(wingsPost.title, 'Buffalo Wings : Flavor & Heat Guide');
  assert.equal(wingsPost.seoTitle, 'Wings & Sauces Guide');
  assert.equal(chorizoPost.title, 'Chorizo & Poulet – Recette Maison');
  assert.ok(chorizoPost.contentHtml.includes('<h3>Ingredients</h3>'), 'EN site recipe card should use English labels');
  assert.equal(mono.categories[0].name, 'Soups & Stews');
  assert.equal(mono.comments[0].authorName, 'Ben & Jerry');
  assert.equal(mono.comments[0].content, 'Loved the flavor & heat!');

  // 2. Monolingual French WordPress (WPLANG = 'fr_FR'): all posts in 'fr' + French recipe card labels
  const monoFr = parseWordPressSqlBackup(buildSyntheticWpSql({ wpLang: 'fr_FR', withPolylang: false }));
  assert.equal(monoFr.site.isMultilingual, false);
  assert.equal(monoFr.site.defaultLang, 'fr');
  assert.ok(monoFr.posts.every((p) => p.detectedLang === 'fr'));
  const frCard = renderRecipeCardHtml(monoFr.recipes.get(500), '', 'fr');
  assert.ok(frCard.includes('<h3>Ingrédients</h3>'));
  assert.ok(frCard.includes('Portions:'));

  // 3. Real Polylang multilingual WordPress: honors real per-post language taxonomy!
  const poly = parseWordPressSqlBackup(buildSyntheticWpSql({ wpLang: 'en_US', withPolylang: true }));
  assert.equal(poly.site.isMultilingual, true);
  assert.equal(poly.site.multilingualPlugin, 'polylang');
  assert.equal(poly.posts.find((p) => p.slug === 'chorizo-poulet').detectedLang, 'fr');
  assert.equal(poly.posts.find((p) => p.slug === 'buffalo-wings').detectedLang, 'en');
});

test('WP SQL Backup E2E: real logo/icon/accent/copyright in SSR, menu URLs, unified CLI connect & README npm logo', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-wp-qa-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'database.sql'), buildSyntheticWpSql({ wpLang: '', withPolylang: false }), 'utf8');
    const uploadsDir = path.join(tmpDir, 'files', 'public_html', 'wp-content', 'uploads', '2025', '04');
    fs.mkdirSync(uploadsDir, { recursive: true });
    const pngBytes = Buffer.from(TINY_PNG_BASE64, 'base64');
    fs.writeFileSync(path.join(uploadsDir, 'logo.png'), pngBytes);
    fs.writeFileSync(path.join(uploadsDir, 'icon.png'), pngBytes);

    // 1. Unified CLI WordPress detection in detectProjectStack()
    const detected = detectProjectStack(tmpDir);
    assert.equal(detected.framework, 'wordpress');
    assert.equal(detected.wordpress.hasSqlBackup, true);

    // 2. Run `node bin/cli.js connect <tmpDir> --yes` — migrates WP backup, writes .env (fullstack), prints Vibe-Coding Handoff
    const cliRes = spawnSync(
      process.execPath,
      [path.join(ROOT, 'bin', 'cli.js'), 'connect', tmpDir, '--yes', '--url', 'http://localhost:8799'],
      { cwd: tmpDir, encoding: 'utf8' }
    );
    assert.equal(cliRes.status, 0, `CLI connect failed: ${cliRes.stderr || cliRes.stdout}`);
    assert.ok(cliRes.stdout.includes('WordPress Backup Migrated into Vyplo CMS'));
    assert.ok(cliRes.stdout.includes('Vibe-Coding Handoff'));
    assert.ok(cliRes.stdout.includes('/mcp'));
    assert.ok(cliRes.stdout.includes('/api/v1/openapi.json'));
    assert.ok(cliRes.stdout.includes('/vyplo-connect.md'));
    assert.equal(fs.existsSync(path.join(tmpDir, 'vyplo-embed-snippet.html')), false, 'WP connect must not create static embed snippet');
    const envContent = fs.readFileSync(path.join(tmpDir, '.env'), 'utf8');
    assert.ok(envContent.includes('VYPLO_SITE_MODE=fullstack'));
    assert.ok(!envContent.includes('VYPLO_STATIC_DIR='));

    // 3. Inspect migrated SQLite DB + rendered SSR document
    process.env.VYPLO_DATA_DIR = path.join(tmpDir, '.local-data');
    process.env.VYPLO_STORAGE_DIR = path.join(tmpDir, 'storage');
    const ctx = createNodeContext(ROOT);
    try {
      const scRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
      const czRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'customizer_published'");
      const menuRow = await ctx.db.first("SELECT items_json FROM menus WHERE location = 'primary' AND lang = 'en'");
      const footerWidgetRow = await ctx.db.first("SELECT widgets_json FROM widget_areas WHERE slug = 'footer'");
      const sc = JSON.parse(scRow.value_json);
      const cz = JSON.parse(czRow.value_json);
      const menuItems = JSON.parse(menuRow.items_json);
      const footerWidgets = JSON.parse(footerWidgetRow.widgets_json);

      assert.deepEqual(sc.languages, ['en'], 'Monolingual WP must not split into EN+FR');
      assert.equal(sc.url_mode, 'root', 'Monolingual WP migration must preserve 1:1 root URLs');
      assert.equal(fs.existsSync(path.join(tmpDir, 'CLAUDE.md')), true, 'WP connect must create CLAUDE.md frontend guide');
      assert.equal(sc.site_name, 'Flavor & Hearth');
      assert.ok(sc.site_logo.startsWith('/media/'), `Expected imported site_logo, got ${sc.site_logo}`);
      assert.ok(sc.site_icon.startsWith('/media/'), `Expected imported site_icon, got ${sc.site_icon}`);
      assert.equal(sc.footer_text, `Tasty Kitchen ${new Date().getFullYear()}`);
      assert.equal(cz.colors.accent, '#bc670b');
      assert.ok(!JSON.stringify(footerWidgets).includes('Powered by Vyplo Edge CMS'), 'Stock Vyplo widget must be replaced');

      // Menu URLs rewritten cleanly to exact 1:1 root WordPress URLs (/, /category/..., /contact-us)
      assert.equal(menuItems[0].url, '/');
      assert.equal(menuItems[1].label, 'Soups & Stews');
      assert.equal(menuItems[1].url, '/category/soups-stews');
      assert.equal(menuItems[2].url, '/contact-us');

      // Categories & content_terms must be properly imported using real terms/term_translations schema
      const catsRes = await handleRequest(new Request('http://localhost:8799/api/v1/categories?lang=en'), ctx);
      const catsJson = await catsRes.json();
      assert.equal(catsJson.ok, true);
      const soupsCat = catsJson.data.find((c) => c.slug === 'soups-stews');
      assert.ok(soupsCat, 'Imported WP category soups-stews must be present in /api/v1/categories');
      assert.equal(soupsCat.name, 'Soups & Stews');
      assert.equal(soupsCat.url, '/category/soups-stews');
      assert.ok(Number(soupsCat.post_count) >= 1, 'Category post_count must be computed accurately');

      // /api/v1/posts includes categories, url, and supports ?category= filtering
      const postsRes = await handleRequest(new Request('http://localhost:8799/api/v1/posts?lang=en&category=soups-stews'), ctx);
      const postsJson = await postsRes.json();
      assert.equal(postsJson.ok, true);
      assert.ok(postsJson.data.length >= 1, 'Filtering /api/v1/posts?category=soups-stews must return matching recipes');
      assert.equal(postsJson.data[0].url, `/${postsJson.data[0].slug}`);
      assert.ok(postsJson.data[0].categories.some((c) => c.slug === 'soups-stews'));

      // Public /api/v1/site exposes brand, colors, menus, url_mode with zero auth and zero secrets
      const siteRes = await handleRequest(new Request('http://localhost:8799/api/v1/site?lang=en'), ctx);
      assert.equal(siteRes.status, 200);
      const siteJson = await siteRes.json();
      assert.equal(siteJson.ok, true);
      assert.equal(siteJson.data.site_name, 'Flavor & Hearth');
      assert.equal(siteJson.data.url_mode, 'root');
      assert.equal(siteJson.data.colors.accent, '#bc670b');
      assert.equal(siteJson.data.footer_text, `Tasty Kitchen ${new Date().getFullYear()}`);
      assert.ok(Array.isArray(siteJson.data.menus.primary) && siteJson.data.menus.primary.length === 3);
      assert.equal(siteJson.data.admin_login_path, undefined, 'Public /api/v1/site must never leak admin_login_path');

      // Render fallback reader HTML and verify branding, icon, accent, copyright, and zero Vyplo axolotl / credit
      const resp = renderHtmlDocument({
        lang: 'en',
        title: sc.site_name,
        canonicalUrl: 'http://localhost:8799/en/',
        siteConfig: sc,
        customizer: cz,
        primaryMenu: menuItems,
        footerWidgets,
        bodyHtml: '<p>Hello</p>',
      });
      const html = await resp.text();
      assert.ok(html.includes(`href="${sc.site_icon}"`), 'Favicon must use imported site_icon');
      assert.ok(!html.includes('/assets/favicon.svg'));
      assert.ok(html.includes(`src="${sc.site_logo}"`), 'Header brand must use imported custom_logo');
      assert.ok(!html.includes('/assets/mascot.svg'), 'Must NOT show Vyplo axolotl mascot on migrated site');
      assert.ok(html.includes(`Tasty Kitchen ${new Date().getFullYear()}`), 'Footer must render WP copyright');
      assert.ok(!html.includes('Powered by'), 'Must NOT show Powered by Vyplo on migrated site');
      assert.ok(!html.includes('<div class="vp-lang-bar"'), 'Monolingual site must NOT render a language switcher');

      // Stylesheet must honor custom accent in BOTH :root and [data-theme="light"]
      const css = renderDefaultStyles(cz.colors);
      assert.ok(css.includes('[data-theme="light"] {\n  --bg: #fffefe;\n  --surface: #ffffff;'));
      assert.ok(css.includes('--accent: #bc670b;'));
    } finally {
      ctx.db.close();
      delete process.env.VYPLO_DATA_DIR;
      delete process.env.VYPLO_STORAGE_DIR;
    }

    // 4. Verify README.md npm logo uses absolute GitHub raw URLs (with dark-text logo-light.svg fallback for npmjs.com!)
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.ok(!readme.includes('src="./public/assets/logo'), 'README.md must not use relative logo paths that break on npmjs.com');
    assert.ok(!readme.includes('srcset="./public/assets/logo'), 'README.md must not use relative srcset paths');
    assert.ok(readme.includes('https://raw.githubusercontent.com/vyplocms/vyplo/main/public/assets/logo.svg'));
    assert.ok(readme.includes('https://raw.githubusercontent.com/vyplocms/vyplo/main/public/assets/logo-light.svg'));
    assert.ok(
      readme.includes('<img src="https://raw.githubusercontent.com/vyplocms/vyplo/main/public/assets/logo-light.svg"'),
      'Fallback <img> for npmjs.com light background must use logo-light.svg'
    );
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Setup Wizard Auto-Lock: detects CLI-imported content, locks start_mode=existing, preserves default_lang & multilingual config', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-setup-lock-'));
  try {
    const uploadsDir = path.join(tmpDir, 'files', 'public_html', 'wp-content', 'uploads', '2025', '04');
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(uploadsDir, 'logo.png'), Buffer.from(TINY_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(uploadsDir, 'icon.png'), Buffer.from(TINY_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(tmpDir, 'database.sql'), buildSyntheticWpSql({ wpLang: '', withPolylang: false }), 'utf8');

    const cliRes = spawnSync(
      process.execPath,
      [path.join(ROOT, 'bin', 'cli.js'), 'connect', tmpDir, '--yes', '--url', 'http://localhost:8791'],
      { cwd: tmpDir, encoding: 'utf8' }
    );
    assert.equal(cliRes.status, 0, `CLI connect failed: ${cliRes.stderr || cliRes.stdout}`);

    process.env.VYPLO_DATA_DIR = path.join(tmpDir, '.local-data');
    process.env.VYPLO_STORAGE_DIR = path.join(tmpDir, 'storage');
    const ctx = createNodeContext(ROOT);
    try {
      // Simulate multilingual pre-import config to verify Setup Wizard preserves languages instead of shrinking to 1
      const scRow0 = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
      const sc0 = JSON.parse(scRow0.value_json);
      sc0.tagline = '';
      sc0.languages = ['en', 'fr'];
      await ctx.db.run("UPDATE settings SET value_json = ? WHERE key = 'site_config'", [JSON.stringify(sc0)]);

      // 1. GET /admin/setup?ui_lang=fr on English pre-imported site
      const rGet = await handleRequest(new Request('http://localhost:8791/admin/setup?ui_lang=fr'), ctx);
      assert.equal(rGet.status, 200);
      const html = await rGet.text();
      assert.ok(html.includes('vp-mode-card-locked'), 'Setup Wizard must lock Start Mode card when content is pre-imported');
      assert.ok(html.includes('value="existing" checked'), 'Locked card must use start_mode=existing');
      assert.ok(html.includes('Contenu importé détecté'), 'Localized locked title must render in French UI');
      assert.ok(html.includes('3 contenus'), 'Must show real detected content count');
      assert.ok(html.includes('2 médias'), 'Must show real detected media count');
      assert.ok(!html.includes('value="demo"'), 'Starter demo option must NOT be rendered');
      assert.ok(!html.includes('value="import"'), 'Backup JSON import option must NOT be rendered');
      assert.ok(
        html.includes('<select id="wiz-primary-lang" name="default_lang"><option value="en" selected>'),
        'Primary Language must stay pre-selected on imported site default_lang (en) even when Admin UI is ?ui_lang=fr'
      );
      assert.ok(
        !html.includes('value="Zero-Dependency Edge &amp; AI-Native CMS"'),
        'Empty tagline on pre-imported site must not be overwritten with stock Vyplo tagline'
      );

      // 2. Forged POST /admin/setup with start_mode=demo MUST be locked to existing server-side (no starter seed!)
      const beforePosts = await ctx.db.first("SELECT COUNT(*) AS c FROM content");
      const fd = new FormData();
      fd.set('site_name', 'Flavor & Hearth');
      fd.set('tagline', '');
      fd.set('default_lang', 'en');
      fd.set('site_mode', 'fullstack');
      fd.set('start_mode', 'demo'); // forged attempt to seed demo content over imported site
      fd.set('username', 'admin');
      fd.set('email', 'admin@flavor.test');
      fd.set('display_name', 'Chef Admin');
      fd.set('password', 'VyploStrong!2026');

      const rPost = await handleRequest(
        new Request('http://localhost:8791/admin/setup?ui_lang=fr', {
          method: 'POST',
          headers: { Origin: 'http://localhost:8791' },
          body: fd,
        }),
        ctx
      );
      assert.equal(rPost.status, 302);
      assert.equal(rPost.headers.get('Location'), '/admin?welcome=1&start=existing', 'Server must force start=existing');
      const cookie = (rPost.headers.get('Set-Cookie') || '').split(';')[0];

      const afterPosts = await ctx.db.first("SELECT COUNT(*) AS c FROM content");
      assert.equal(afterPosts.c, beforePosts.c, 'Forged start_mode=demo must NOT inject starter demo content');
      const portfolioCt = await ctx.db.first("SELECT id FROM content_types WHERE slug = 'portfolio'");
      assert.equal(portfolioCt, null, 'Starter portfolio collection must NOT be seeded on pre-imported site');

      const scRow1 = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
      const sc1 = JSON.parse(scRow1.value_json);
      assert.deepEqual(sc1.languages, ['en', 'fr'], 'Multilingual pre-imported languages must be preserved');
      assert.equal(sc1.site_logo, sc0.site_logo, 'Imported site_logo must be preserved');
      assert.equal(sc1.footer_text, sc0.footer_text, 'Imported footer_text must be preserved');

      // 3. Dashboard welcome modal displays imported-content welcome message
      const rDash = await handleRequest(
        new Request('http://localhost:8791/admin?welcome=1&start=existing', {
          headers: { Cookie: cookie },
        }),
        ctx
      );
      assert.equal(rDash.status, 200);
      const dashHtml = await rDash.text();
      assert.ok(dashHtml.includes('Votre contenu importé est conservé et prêt dans Vyplo.'));
    } finally {
      ctx.db.close();
      delete process.env.VYPLO_DATA_DIR;
      delete process.env.VYPLO_STORAGE_DIR;
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Single-Folder ./frontend/ E2E: 1:1 root URLs, SSR <head> SEO & Recipe JSON-LD, category shell, /en/ 301 & sitemap', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-single-folder-fe-'));
  const port = 18910 + Math.floor(Math.random() * 500);
  const baseUrl = `http://127.0.0.1:${port}`;
  let child = null;
  try {
    const uploadsDir = path.join(tmpDir, 'files', 'public_html', 'wp-content', 'uploads', '2025', '04');
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(uploadsDir, 'logo.png'), Buffer.from(TINY_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(uploadsDir, 'icon.png'), Buffer.from(TINY_PNG_BASE64, 'base64'));
    fs.writeFileSync(path.join(tmpDir, 'database.sql'), buildSyntheticWpSql({ wpLang: '', withPolylang: false }), 'utf8');

    const cliRes = spawnSync(
      process.execPath,
      [path.join(ROOT, 'bin', 'cli.js'), 'connect', tmpDir, '--yes', '--url', baseUrl],
      { cwd: tmpDir, encoding: 'utf8' }
    );
    assert.equal(cliRes.status, 0, `CLI connect failed: ${cliRes.stderr || cliRes.stdout}`);

    // Enable indexing in DB so sitemap outputs real 1:1 root URLs
    process.env.VYPLO_DATA_DIR = path.join(tmpDir, '.local-data');
    process.env.VYPLO_STORAGE_DIR = path.join(tmpDir, 'storage');
    const setupCtx = createNodeContext(ROOT);
    try {
      await setupCtx.db.run(
        "INSERT INTO settings (key, value_json) VALUES ('seo_global', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        [JSON.stringify({ allow_indexing: true })]
      );
    } finally {
      setupCtx.db.close();
      delete process.env.VYPLO_DATA_DIR;
      delete process.env.VYPLO_STORAGE_DIR;
    }

    // Write custom user-owned HTML/CSS inside ./frontend/ in the SAME project folder
    const feDir = path.join(tmpDir, 'frontend');
    fs.mkdirSync(feDir, { recursive: true });
    fs.writeFileSync(path.join(feDir, 'styles.css'), ':root { --accent: #bc670b; }\n', 'utf8');
    fs.writeFileSync(
      path.join(feDir, 'index.html'),
      '<!doctype html><html><head><meta charset="utf-8"><title>Placeholder</title><link rel="stylesheet" href="/styles.css"></head><body><h1>CUSTOM_HOME_SHELL</h1></body></html>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(feDir, 'post.html'),
      '<!doctype html><html><head><meta charset="utf-8"><title>Post Shell</title></head><body><main>CUSTOM_POST_SHELL</main></body></html>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(feDir, 'page.html'),
      '<!doctype html><html><head><meta charset="utf-8"><title>Page Shell</title></head><body><main>CUSTOM_PAGE_SHELL</main></body></html>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(feDir, 'category.html'),
      '<!doctype html><html><head><meta charset="utf-8"><title>Category Shell</title></head><body><main>CUSTOM_CATEGORY_SHELL</main></body></html>',
      'utf8'
    );

    // Start Vyplo Node server inside tmpDir (NO VYPLO_STATIC_DIR needed!)
    child = spawn(process.execPath, [path.join(ROOT, 'src', 'node-server.mjs')], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        SITE_URL: baseUrl,
        VYPLO_DATA_DIR: path.join(tmpDir, '.local-data'),
        VYPLO_STORAGE_DIR: path.join(tmpDir, 'storage'),
      },
      stdio: 'pipe',
    });

    // Wait for server health
    let ready = false;
    for (let i = 0; i < 40; i += 1) {
      try {
        const h = await fetch(`${baseUrl}/health`);
        if (h.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(ready, true, 'Vyplo server with ./frontend/ must start cleanly');

    // 1. Homepage `/` serves ./frontend/index.html with SSR SEO head, full @graph & /embed.js
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('CUSTOM_HOME_SHELL'));
    assert.ok(homeHtml.includes('<title>Flavor &amp; Hearth</title>'));
    assert.ok(homeHtml.includes(`<link rel="canonical" href="${baseUrl}/">`));
    assert.ok(homeHtml.includes('<meta name="vyplo-route" content="home">'));
    assert.ok(homeHtml.includes('/embed.js'));
    const homeLdMatch = homeHtml.match(/<script type="application\/ld\+json" data-vyplo-schema="ssr">([\s\S]*?)<\/script>/);
    assert.ok(homeLdMatch, 'Homepage ./frontend/index.html must include SSR JSON-LD @graph');
    const homeLd = JSON.parse(homeLdMatch[1]);
    const homeLdTypes = homeLd['@graph'].map((n) => n['@type']);
    assert.ok(homeLdTypes.includes('Organization') && homeLdTypes.includes('WebSite') && homeLdTypes.includes('WebPage') && homeLdTypes.includes('BreadcrumbList'), 'Homepage @graph must include Organization, WebSite, WebPage & BreadcrumbList');

    // 2. Static asset `/styles.css` served directly from ./frontend/
    const cssRes = await fetch(`${baseUrl}/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.ok((cssRes.headers.get('content-type') || '').includes('text/css'));

    // 3. Exact 1:1 root post URLs serve ./frontend/post.html with full SSR SEO + Recipe JSON-LD
    const postRes = await fetch(`${baseUrl}/buffalo-wings`);
    assert.equal(postRes.status, 200);
    const postHtml = await postRes.text();
    assert.ok(postHtml.includes('CUSTOM_POST_SHELL'));
    assert.ok(postHtml.includes('<title>Wings &amp; Sauces Guide</title>'), 'Must inject Rank Math SEO title');
    assert.ok(postHtml.includes('<meta name="vyplo-route" content="post">'));
    assert.ok(postHtml.includes('<meta name="vyplo-slug" content="buffalo-wings">'));
    assert.ok(postHtml.includes(`<link rel="canonical" href="${baseUrl}/buffalo-wings">`));
    assert.ok(postHtml.includes('data-vyplo-schema="ssr"'), 'Must inject SSR JSON-LD into custom ./frontend/post.html');

    const recipeRes = await fetch(`${baseUrl}/chorizo-poulet`);
    assert.equal(recipeRes.status, 200);
    const recipeHtml = await recipeRes.text();
    assert.ok(recipeHtml.includes('CUSTOM_POST_SHELL'));
    assert.ok(recipeHtml.includes('data-vyplo-schema="ssr"'));
    const ldMatch = recipeHtml.match(/<script type="application\/ld\+json" data-vyplo-schema="ssr">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, 'Must embed SSR JSON-LD script');
    const ld = JSON.parse(ldMatch[1]);
    assert.ok(Array.isArray(ld['@graph']), 'SSR JSON-LD must emit full @graph');
    const types = ld['@graph'].map((n) => n['@type']);
    assert.ok(types.includes('Organization'), '@graph must include Organization');
    assert.ok(types.includes('WebPage'), '@graph must include WebPage');
    assert.ok(types.includes('BreadcrumbList'), '@graph must include BreadcrumbList');
    assert.ok(types.includes('Article'), '@graph must include Article');
    const recipeNode = ld['@graph'].find((n) => n['@type'] === 'Recipe');
    assert.ok(recipeNode, '@graph must include Recipe');
    assert.equal(recipeNode.prepTime, 'PT10M', 'Must convert WP prep_time to ISO 8601 duration');
    assert.equal(recipeNode.recipeYield, '4');
    assert.ok(Array.isArray(recipeNode.recipeIngredient) && recipeNode.recipeIngredient.length >= 1, 'Recipe must include ingredients');
    assert.ok(Array.isArray(recipeNode.recipeInstructions) && recipeNode.recipeInstructions[0]?.['@type'] === 'HowToStep', 'Recipe must include HowToStep instructions');

    // 4. Exact 1:1 root page URL `/contact-us` serves ./frontend/page.html
    const pageRes = await fetch(`${baseUrl}/contact-us`);
    assert.equal(pageRes.status, 200);
    const pageHtml = await pageRes.text();
    assert.ok(pageHtml.includes('CUSTOM_PAGE_SHELL'));
    assert.ok(pageHtml.includes('<meta name="vyplo-route" content="page">'));
    assert.ok(pageHtml.includes('<meta name="vyplo-slug" content="contact-us">'));

    // 5. Exact 1:1 category URL `/category/soups-stews` serves ./frontend/category.html with full CollectionPage @graph
    const catRes = await fetch(`${baseUrl}/category/soups-stews`);
    assert.equal(catRes.status, 200);
    const catHtml = await catRes.text();
    assert.ok(catHtml.includes('CUSTOM_CATEGORY_SHELL'));
    assert.ok(catHtml.includes('Soups &amp; Stews'));
    assert.ok(catHtml.includes('<meta name="vyplo-route" content="category">'));
    assert.ok(catHtml.includes('<meta name="vyplo-slug" content="soups-stews">'));
    const catLdMatch = catHtml.match(/<script type="application\/ld\+json" data-vyplo-schema="ssr">([\s\S]*?)<\/script>/);
    assert.ok(catLdMatch, 'Category ./frontend/category.html must include SSR JSON-LD @graph');
    const catLd = JSON.parse(catLdMatch[1]);
    const catLdTypes = catLd['@graph'].map((n) => n['@type']);
    assert.ok(catLdTypes.includes('Organization') && catLdTypes.includes('CollectionPage') && catLdTypes.includes('BreadcrumbList'), 'Category @graph must include Organization, CollectionPage & BreadcrumbList');

    // 6. Legacy prefixed `/en/buffalo-wings` cleanly 301-redirects to `/buffalo-wings` (zero duplicate SEO URLs)
    const dupRes = await fetch(`${baseUrl}/en/buffalo-wings`, { redirect: 'manual' });
    assert.equal(dupRes.status, 301);
    assert.equal(dupRes.headers.get('location'), '/buffalo-wings');

    // 7. Sitemap emits exact 1:1 root URLs without /en/
    const smRes = await fetch(`${baseUrl}/sitemap-en.xml`);
    assert.equal(smRes.status, 200);
    const smXml = await smRes.text();
    assert.ok(smXml.includes(`<loc>${baseUrl}/buffalo-wings</loc>`), 'Sitemap must emit root 1:1 URLs');
    assert.ok(!smXml.includes(`/en/buffalo-wings</loc>`), 'Sitemap must NOT include /en/ prefix in root mode');

    // 8. API v1 ?q= search & /api/v1/site categories
    const searchApiRes = await fetch(`${baseUrl}/api/v1/posts?lang=en&q=Chorizo`);
    assert.equal(searchApiRes.status, 200);
    const searchApiJson = await searchApiRes.json();
    assert.ok(searchApiJson.total === 1 && searchApiJson.data[0]?.slug === 'chorizo-poulet', 'GET /api/v1/posts?q= must filter posts server-side');
    const siteApiRes = await fetch(`${baseUrl}/api/v1/site?lang=en`);
    const siteApiJson = await siteApiRes.json();
    assert.ok(Array.isArray(siteApiJson.data?.categories) && siteApiJson.data.categories.length > 0, 'GET /api/v1/site must include categories');

    // 9. Security: sensitive files stay strictly 404
    const envRes = await fetch(`${baseUrl}/.env`);
    assert.equal(envRes.status, 404);
    const sqlRes = await fetch(`${baseUrl}/database.sql`);
    assert.equal(sqlRes.status, 404);
  } finally {
    if (child && !child.killed) {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 250));
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});


test('Elementor Kit, _elementor_data (accordions->FAQPage, forms), WPForms, empty-WPLANG French auto-detect, primary category, _tasty_recipe_parents & NutritionInformation', async () => {
  const { buildEntryJsonLd } = await import('../src/core/schema.js');
  const { importNormalizedEntries } = await import('../src/core/importers.js');
  const { createNodeContext } = await import('../src/adapters/node.js');
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  const kitPhp =
    'a:2:{s:13:"system_colors";a:3:{i:0;a:3:{s:3:"_id";s:7:"primary";s:5:"title";s:7:"Primary";s:5:"color";s:7:"#2B2C2C";}i:1;a:3:{s:3:"_id";s:4:"text";s:5:"title";s:4:"Text";s:5:"color";s:7:"#2B2C2C";}i:2;a:3:{s:3:"_id";s:6:"accent";s:5:"title";s:6:"Accent";s:5:"color";s:7:"#FF8800";}}s:17:"system_typography";a:1:{i:0;a:4:{s:3:"_id";s:7:"primary";s:5:"title";s:7:"Primary";s:22:"typography_font_family";s:7:"Georgia";s:22:"typography_font_weight";s:3:"600";}}}';

  const elPageJson = JSON.stringify([
    {
      elType: 'container',
      settings: { flex_direction: 'row', background_background: 'classic', __globals__: { background_color: 'globals/colors?id=text' } },
      elements: [
        { elType: 'widget', widgetType: 'heading', settings: { title: 'Bienvenue chez Recettes Frais', header_size: 'h1' } },
        { elType: 'widget', widgetType: 'text-editor', settings: { editor: '<p>Des recettes simples et gourmandes pour toute la famille.</p>' } },
        {
          elType: 'widget',
          widgetType: 'accordion',
          settings: {
            tabs: [
              { tab_title: 'Les recettes sont-elles gratuites ?', tab_content: '<p>Oui, toutes nos recettes sont 100 % gratuites.</p>' },
              { tab_title: 'Puis-je imprimer les recettes ?', tab_content: '<p>Bien sûr, chaque recette est prête pour l’impression.</p>' },
            ],
          },
        },
        {
          elType: 'widget',
          widgetType: 'form',
          settings: {
            form_name: 'New Form',
            button_text: "JE M'INSCRIS",
            form_fields: [
              { custom_id: 'name', field_label: ' ', placeholder: 'Nom' },
              { custom_id: 'email', field_type: 'email', required: 'true', field_label: 'Email', placeholder: 'adresse email' },
            ],
          },
        },
      ],
    },
    {
      elType: 'container',
      settings: { hide_desktop: 'hidden-desktop' },
      elements: [{ elType: 'widget', widgetType: 'heading', settings: { title: 'Mobile Only Duplicate' } }],
    },
    {
      elType: 'container',
      settings: { background_background: 'classic', background_color: '#F4F3F1' },
      elements: [
        { elType: 'widget', widgetType: 'heading', settings: { title: 'Plats principaux' } },
        { elType: 'widget', widgetType: 'posts', settings: { classic_columns: '4', classic_posts_per_page: 4, posts_posts_ids: ['100', '101'] } },
      ],
    },
  ]);

  const wpformsJson = JSON.stringify({
    fields: {
      1: { id: '1', type: 'name', label: 'Nom', required: '1' },
      2: { id: '2', type: 'email', label: 'Email', required: '1' },
      3: { id: '3', type: 'textarea', label: 'Votre message', required: '1' },
    },
    settings: {
      form_title: 'Contact Recettes Frais',
      submit_text: 'Envoyez',
      confirmations: { 1: { type: 'message', message: '<p>Merci pour votre message !</p>' } },
    },
  });

  const sql = `
INSERT INTO \`wp_options\` VALUES
(1,'blogname','Recettes Frais','yes'),
(2,'blogdescription','Cuisine Simple & Gourmande','yes'),
(3,'WPLANG','','yes'),
(4,'elementor_active_kit','6','yes'),
(5,'active_plugins','a:1:{i:0;s:23:"elementor/elementor.php";}','yes');
INSERT INTO \`wp_users\` VALUES (2,'jacqueline','x','jacqueline','j@example.com','','2024-01-01 00:00:00','',0,'Jacqueline');
INSERT INTO \`wp_terms\` VALUES (10,'Entrées','entrees',0),(20,'Plats principaux','plats-principaux',0);
INSERT INTO \`wp_term_taxonomy\` VALUES (10,10,'category','',0,2),(20,20,'category','',0,2);
INSERT INTO \`wp_term_relationships\` VALUES (100,10,0),(100,20,0),(101,20,0),(102,20,0),(103,20,0);
INSERT INTO \`wp_posts\` VALUES
(6,2,'2025-01-01 10:00:00','2025-01-01 10:00:00','','Default Kit','','publish','closed','closed','','default-kit','','','2025-01-01 10:00:00','2025-01-01 10:00:00','',0,'',0,'elementor_library','',0),
(37,2,'2025-01-01 10:00:00','2025-01-01 10:00:00','','Header','','publish','closed','closed','','header','','','2025-01-01 10:00:00','2025-01-01 10:00:00','',0,'',0,'elementor_library','',0),
(4191,2,'2025-01-02 10:00:00','2025-01-02 10:00:00','${esc(wpformsJson)}','Contact Recettes Frais','','publish','closed','closed','','contact-recettes','','','2025-01-02 10:00:00','2025-01-02 10:00:00','',0,'',0,'wpforms','',0),
(8,2,'2025-01-03 10:00:00','2025-01-03 10:00:00','','Accueil','','publish','closed','closed','','home','','','2025-01-03 10:00:00','2025-01-03 10:00:00','',0,'',0,'page','',0),
(9,2,'2025-01-03 10:00:00','2025-01-03 10:00:00','<p>Contactez-nous :</p><!-- wp:wpforms/form-selector {"clientId":"794153cd","formId":"4191","theme":"classic","copyPasteJsonValue":"{\\u0022displayTitle\\u0022:false,\\u0022theme\\u0022:\\u0022classic\\u0022}"} /-->','Contact','','publish','closed','closed','','contact','','','2025-01-03 10:00:00','2025-01-03 10:00:00','',0,'',0,'page','',0),
(100,2,'2025-02-01 10:00:00','2025-02-01 10:00:00','<p>Une blanquette de veau délicieuse pour toute la famille dans cette recette facile et rapide.</p>','Blanquette de veau facile','','publish','open','open','','blanquette-veau','','','2025-02-01 10:00:00','2025-02-01 10:00:00','',0,'',0,'post','',0),
(101,2,'2025-02-02 10:00:00','2025-02-02 10:00:00','<p>La tarte aux poireaux est une recette simple pour le soir avec de la crème et des œufs.</p>','Tarte aux poireaux','','publish','open','open','','tarte-poireaux','','','2025-02-02 10:00:00','2025-02-02 10:00:00','',0,'',0,'post','',0),
(102,2,'2025-02-03 10:00:00','2025-02-03 10:00:00','<p>Les gougères au fromage sont faciles à faire avec cette recette maison pour tout le monde.</p>','Gougères au fromage','','publish','open','open','','gougeres-fromage','','','2025-02-03 10:00:00','2025-02-03 10:00:00','',0,'',0,'post','',0),
(103,2,'2025-02-04 10:00:00','2025-02-04 10:00:00','<p>Le gâteau breton traditionnel avec du beurre salé est une recette que vous allez adorer.</p>','Gâteau breton','','publish','open','open','','gateau-breton','','','2025-02-04 10:00:00','2025-02-04 10:00:00','',0,'',0,'post','',0),
(500,2,'2025-02-01 10:00:00','2025-02-01 10:00:00','','Blanquette de veau','','publish','closed','closed','','blanquette-recette','','','2025-02-01 10:00:00','2025-02-01 10:00:00','',0,'',0,'tasty_recipe','',0);
INSERT INTO \`wp_postmeta\` VALUES
(1,6,'_elementor_page_settings','${esc(kitPhp)}'),
(2,37,'_elementor_template_type','header'),
(3,8,'_elementor_edit_mode','builder'),
(4,8,'_elementor_data','${esc(elPageJson)}'),
(5,100,'rank_math_primary_category','20'),
(6,500,'_tasty_recipe_parents','100'),
(7,500,'prep_time','20 minutes'),
(8,500,'cook_time','60 minutes'),
(9,500,'yield','6 portions'),
(10,500,'ingredients','<ul><li>800g veau</li><li>2 carottes</li></ul>'),
(11,500,'instructions','<ol><li>Faire revenir le veau.</li><li>Mijoter 1 heure.</li></ol>'),
(12,500,'calories','420'),
(13,500,'protein','34'),
(14,500,'fat','18'),
(15,500,'carbohydrates','24'),
(16,500,'serving_size','1 portion');
`;

  const parsed = parseWordPressSqlBackup(sql);

  // 1. Empty WPLANG + 100% French posts -> auto-detects 'fr' while staying monolingual
  assert.equal(parsed.site.defaultLang, 'fr', 'Empty WPLANG with 100% French site must auto-detect fr');
  assert.equal(parsed.site.isMultilingual, false, 'Site must stay strictly monolingual');

  // 2. Elementor Site Kit colors + typography + templates + Layout Blueprint (desktop-only, resolved globals & pinned slugs)
  assert.equal(parsed.site.themeColors.accent, '#ff8800', 'Must extract Elementor Kit accent color');
  assert.equal(parsed.site.themeColors.text, '#2b2c2c', 'Must extract Elementor Kit text color');
  assert.equal(parsed.site.elementor?.detected, true);
  assert.equal(parsed.site.elementor?.typography?.[0]?.fontFamily, 'Georgia');
  assert.ok(parsed.site.elementor?.templates?.some((t) => t.type === 'header'));
  const homeSecs = parsed.site.elementor?.homeLayout?.sections || [];
  assert.equal(homeSecs.length, 2, 'Must extract 2 desktop-visible sections and skip hide_desktop duplicate');
  assert.equal(homeSecs[0].background, '#2b2c2c', 'Must resolve Elementor globals/colors?id=text to #2b2c2c');
  assert.equal(homeSecs[1].background, '#f4f3f1', 'Must extract classic section background color');
  const gridItem = homeSecs[1].items.find((it) => it.type === 'posts');
  assert.deepEqual(gridItem?.slugs, ['blanquette-veau', 'tarte-poireaux'], 'Must resolve pinned WP post IDs to slugs');

  // 2b. Verify Profile API Token UI renders code block + 1-click copy button
  const { renderProfileView } = await import('../src/core/admin-ui.js');
  const profileHtml = renderProfileView({
    lang: 'fr',
    user: { id: 1, role: 'admin', username: 'admin', display_name: 'Admin' },
    tokens: [],
    newToken: 'vy_test_token_1234567890',
    passkeys: [],
    sessions: [],
    siteConfig: { site_name: 'Test', default_lang: 'fr', languages: ['fr'] },
  });
  assert.ok(profileHtml.includes('id="vp-new-api-token"') && profileHtml.includes('data-copy-target="vp-new-api-token"') && profileHtml.includes('vp-copy-btn'), 'Profile view must render newly created MCP token in a code block with 1-click Copy button');

  // 3. WPForms + Elementor Pro Form extraction + shortcode rewrite
  assert.equal(parsed.forms.length, 2, 'Must extract both WPForms and Elementor Pro form');
  const wpf = parsed.forms.find((f) => f.source === 'wpforms');
  assert.ok(wpf && wpf.fields.length === 3 && wpf.submitLabel === 'Envoyez');
  const elForm = parsed.forms.find((f) => f.source === 'elementor');
  assert.ok(elForm && elForm.fields.length === 2 && elForm.submitLabel === "JE M'INSCRIS");

  const contactPage = parsed.posts.find((p) => p.slug === 'contact');
  assert.ok(contactPage.contentHtml.includes(`[vyplo-form slug="${wpf.slug}"]`), 'Must rewrite [wpforms] shortcode');

  // 4. Elementor page _elementor_data -> semantic HTML + <details> accordions -> Auto-FAQ JSON-LD!
  const homePage = parsed.posts.find((p) => p.slug === 'home');
  assert.ok(homePage.contentHtml.includes('Bienvenue chez Recettes Frais'));
  assert.ok(homePage.contentHtml.includes('<details><summary>Les recettes sont-elles gratuites ?</summary>'));
  assert.ok(homePage.contentHtml.includes(`[vyplo-form slug="${elForm.slug}"]`));
  const homeGraph = buildEntryJsonLd(
    { post_type: 'page', slug: homePage.slug, title: homePage.title, body_html: homePage.contentHtml, schema_type: 'Article', schema_data_json: '{}' },
    { siteUrl: 'https://recipes-demo.example', siteName: 'Recettes Frais', lang: 'fr', includeGraph: true }
  );
  const homeFaq = homeGraph['@graph'].find((n) => n['@type'] === 'FAQPage');
  assert.ok(homeFaq && homeFaq.mainEntity.length === 2, 'Elementor accordion must auto-generate FAQPage JSON-LD');

  // 5. Primary category ordering (rank_math_primary_category = 20 -> 'plats-principaux' first)
  const blanquette = parsed.posts.find((p) => p.slug === 'blanquette-veau');
  assert.equal(blanquette.categorySlugs[0], 'plats-principaux', 'Rank Math primary category must be index 0');

  // 6. _tasty_recipe_parents fallback + NutritionInformation in Recipe JSON-LD
  assert.equal(blanquette.schemaType, 'Recipe', 'Must link Tasty Recipe via _tasty_recipe_parents even without inline shortcode');
  assert.ok(blanquette.contentHtml.includes('vyplo-recipe-card'), 'Must append recipe card HTML for parent-linked recipe');
  const blanquetteGraph = buildEntryJsonLd(
    { post_type: 'post', slug: blanquette.slug, title: blanquette.title, body_html: blanquette.contentHtml, schema_type: blanquette.schemaType, schema_data_json: blanquette.schemaDataJson },
    { siteUrl: 'https://recipes-demo.example', siteName: 'Recettes Frais', lang: 'fr', includeGraph: true }
  );
  const recNode = blanquetteGraph['@graph'].find((n) => n['@type'] === 'Recipe');
  assert.equal(recNode.nutrition?.['@type'], 'NutritionInformation', 'Recipe must emit NutritionInformation');
  assert.equal(recNode.nutrition?.calories, '420 calories');
  assert.equal(recNode.nutrition?.proteinContent, '34 g');
  assert.equal(recNode.nutrition?.fatContent, '18 g');
  assert.equal(recNode.nutrition?.carbohydrateContent, '24 g');
  assert.equal(recNode.nutrition?.servingSize, '1 portion');

  // 7. Large-site scale guard: importNormalizedEntries with maxItems > 500 imports 520 entries without truncation & preserves sourceId
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-scale-'));
  try {
    fs.cpSync(path.join(ROOT, 'migrations'), path.join(tmpDir, 'migrations'), { recursive: true });
    const ctx = createNodeContext(tmpDir);
    const bigBatch = Array.from({ length: 520 }, (_, i) => ({
      _sourceId: 1000 + i,
      post_type: 'post',
      status: i === 0 ? 'draft' : 'published',
      lang: 'fr',
      title: `Recette ${i + 1}`,
      slug: `recette-${i + 1}`,
      body_html: `<p>Contenu recette ${i + 1}</p>`,
    }));
    const imp = await importNormalizedEntries(ctx, {
      entries: bigBatch,
      defaultLang: 'fr',
      dryRun: false,
      createRedirects: false,
      urlMode: 'root',
      maxItems: bigBatch.length,
    });
    assert.equal(imp.importedPosts, 520, 'Local CLI large-site import must NOT truncate at 500 posts');
    assert.equal(imp.manifest.length, 520);
    assert.ok(imp.manifest.some((m) => m.sourceId === 1000 && m.status === 'draft'), 'Must preserve sourceId even across published-first reordering');

    // 8. Verify WordPress SQL DB import actually inserts forms into SQLite `forms` table (confirmation_type/confirmation_message)
    const { importWordPressSqlBackupIntoVyplo } = await import('../bin/local-import.mjs');
    const wpImpRes = await importWordPressSqlBackupIntoVyplo(ctx, { sqlText: sql, uploadsDir: '' }, { dryRun: false, importLocalImages: false });
    assert.equal(wpImpRes.formsImported, 2, 'Must insert both WPForms and Elementor forms into SQLite forms table');
    const dbForms = await ctx.db.all('SELECT slug, submit_label, confirmation_type, confirmation_message FROM forms ORDER BY id ASC');
    assert.equal(dbForms.length, 2, 'SQLite forms table must contain 2 imported forms');
    assert.ok(dbForms.some((f) => f.submit_label === 'Envoyez' && f.confirmation_message.includes('Merci')));
    const blanquetteRow = await ctx.db.first("SELECT body_html FROM content_translations WHERE slug = 'blanquette-veau' LIMIT 1");
    assert.equal((blanquetteRow?.body_html.match(/class="vyplo-recipe-card"/g) || []).length, 1, 'Must never duplicate recipe card HTML');
    assert.equal((blanquetteRow?.body_html.match(/class="vyplo-recipe-meta"/g) || []).length, 1, 'Must never leave dangling recipe meta divs');
    const scRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'site_config'");
    assert.equal(JSON.parse(scRow.value_json).admin_lang, 'fr', 'Fresh non-EN import must sync admin_lang to site defaultLang');

    // 9. Verify design_blueprint is persisted in settings & returned by MCP vyplo_get_integration_guide
    const bpRow = await ctx.db.first("SELECT value_json FROM settings WHERE key = 'design_blueprint'");
    assert.ok(bpRow?.value_json, 'WordPress Elementor import must persist design_blueprint in settings');
    const bp = JSON.parse(bpRow.value_json);
    assert.equal(bp.source, 'elementor');
    assert.ok(Array.isArray(bp.colors) && bp.colors.length > 0, 'Persisted blueprint must include Elementor Kit colors');

    const { handleMcpRequest } = await import('../src/core/mcp.js');
    const { generateApiToken } = await import('../src/core/auth.js');
    const adminUser = await ctx.db.run(
      "INSERT INTO users (username, email, display_name, password_hash, role, is_active) VALUES ('mcpadmin', 'mcp@test.local', 'MCP Admin', 'unused', 'admin', 1)"
    );
    const rawToken = await generateApiToken(ctx, adminUser.lastRowId, 'mcp-bp-test');
    const mcpReq = new Request('http://localhost:8792/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${rawToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'vyplo_get_integration_guide', arguments: {} },
      }),
    });
    const mcpRes = await handleMcpRequest(mcpReq, ctx);
    assert.equal(mcpRes.status, 200);
    const mcpJson = await mcpRes.json();
    const guidePayload = JSON.parse(mcpJson.result.content[0].text);
    assert.ok(guidePayload.design_blueprint, 'MCP vyplo_get_integration_guide must expose persisted design_blueprint');
    assert.equal(guidePayload.design_blueprint.source, 'elementor');
    assert.ok(Array.isArray(guidePayload.forms) && guidePayload.forms.length === 2, 'MCP guide must expose imported forms');
    if (ctx.db?.close) ctx.db.close();
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
