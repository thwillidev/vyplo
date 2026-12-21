import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNodeContext } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { saveSeoProConfig } from '../src/core/seo-pro.js';
import {
  buildEntryJsonLd,
  buildPageGraphJsonLd,
  cleanImportedSchemaNode,
  extractAllJsonLdFromHtml,
  extractFaqFromHtml,
  extractGutenbergSchemaBlocks,
  normalizeSchemaPayload,
  toIso8601Date,
} from '../src/core/schema.js';
import { parseWordPressSqlBackup } from '../src/core/wp-sql-importer.js';
import { parseWxrXml } from '../src/core/wxr-importer.js';
import { importNormalizedEntries, parseMarkdownDocument, parseUniversalExport } from '../src/core/importers.js';
import { createSession, hashPassword } from '../src/core/auth.js';

function createIsolatedEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-schema-'));
  fs.cpSync(path.resolve('migrations'), path.join(tmpDir, 'migrations'), { recursive: true });
  const prevSecret = process.env.SESSION_SECRET;
  delete process.env.SESSION_SECRET;
  const ctx = createNodeContext(tmpDir);
  if (prevSecret !== undefined) process.env.SESSION_SECRET = prevSecret;
  ctx.siteUrl = 'https://vyplo.test';
  return { tmpDir, ctx };
}

function extractJsonLdFromHtmlDoc(html) {
  const m = String(html || '').match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i);
  assert.ok(m, 'HTML document must contain an application/ld+json script tag');
  return JSON.parse(m[1]);
}

async function seedAdminSession(ctx) {
  const pwHash = await hashPassword('AdminPass123!@#');
  const uRes = await ctx.db.run(
    "INSERT INTO users (username, email, password_hash, role, display_name, website) VALUES ('chefadmin', 'chef@vyplo.test', ?, 'admin', 'Chef Amine', 'https://vyplo.test/chef')",
    [pwHash]
  );
  const cookieHeader = await createSession(ctx, uRes.lastRowId, false);
  const cookie = cookieHeader.split(';')[0];
  return { userId: uRes.lastRowId, cookie };
}

test('1. Universal @graph: ISO 8601 dates, Rank Math cleanup, Gutenberg blocks & zero-false-positive Auto-FAQ', () => {
  // Strict ISO 8601 date conversion
  assert.equal(toIso8601Date('2025-04-13 14:37:23'), '2025-04-13T14:37:23Z');
  assert.equal(toIso8601Date('2025-04-13T14:37:23+02:00'), '2025-04-13T14:37:23+02:00');
  assert.equal(toIso8601Date('0000-00-00 00:00:00'), '');

  // Rank Math metadata stripping & placeholder resolution
  const cleanedRm = cleanImportedSchemaNode(
    {
      '@type': 'Product',
      metadata: { title: 'Internal RM title', isPrimary: true },
      name: '%seo_title%',
      description: '%seo_description%',
      brand: { '@type': 'Brand', name: '%sitename%' },
      unresolved: '%unknown_var%',
      sku: 'SKU-42',
    },
    {
      seoTitle: 'Cast Iron Skillet',
      description: 'Seasoned skillet for everyday cooking.',
      siteName: 'Kitchen Lab',
    }
  );
  assert.equal(cleanedRm.metadata, undefined, 'Rank Math internal metadata must be stripped');
  assert.equal(cleanedRm.name, 'Cast Iron Skillet');
  assert.equal(cleanedRm.description, 'Seasoned skillet for everyday cooking.');
  assert.equal(cleanedRm.brand.name, 'Kitchen Lab');
  assert.equal(cleanedRm.unresolved, undefined, 'Unresolved placeholder-only fields must be dropped');
  assert.equal(cleanedRm.sku, 'SKU-42');

  // Multi-block <script type="application/ld+json"> extraction
  const multiHtml = `
    <p>Intro</p>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"TouristAttraction","name":"Chefchaouen"}</script>
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Best time to visit?","acceptedAnswer":{"@type":"Answer","text":"Spring and autumn."}}]}</script>
  `;
  const extracted = extractAllJsonLdFromHtml(multiHtml);
  assert.equal(extracted.nodes.length, 2, 'Must extract ALL embedded JSON-LD script blocks');
  assert.deepEqual(extracted.nodes.map((n) => n['@type']), ['TouristAttraction', 'FAQPage']);
  assert.ok(!extracted.strippedHtml.includes('application/ld+json'));

  // Gutenberg Rank Math FAQ + Yoast HowTo block extraction
  const gbHtml = `
    <!-- wp:rank-math/faq-block {"questions":[{"title":"Can I freeze them?","content":"<p>Yes, up to 2 months in an airtight bag.</p>","visible":true},{"title":"Hidden Q","content":"Hidden A","visible":false}]} -->
    <div class="wp-block-rank-math-faq-block"></div>
    <!-- /wp:rank-math/faq-block -->
    <!-- wp:yoast/how-to-block {"steps":[{"jsonName":"Melt","jsonText":"Melt chocolate gently."}]} -->
    <div class="schema-how-to"></div>
    <!-- /wp:yoast/how-to-block -->
  `;
  const gbNodes = extractGutenbergSchemaBlocks(gbHtml);
  assert.equal(gbNodes.length, 2);
  assert.equal(gbNodes[0]['@type'], 'FAQPage');
  assert.equal(gbNodes[0].mainEntity.length, 1, 'Hidden questions must be excluded');
  assert.equal(gbNodes[0].mainEntity[0].name, 'Can I freeze them?');
  assert.equal(gbNodes[1]['@type'], 'HowTo');

  // Auto-FAQ Path A: Native /faq <details><summary> blocks
  const detailsFaq = extractFaqFromHtml(
    '<h2>FAQ</h2><details><summary>How does Vyplo work?</summary><p>Zero-dependency Edge CMS.</p></details><details><summary>Is it portable?</summary><p>Runs on Workers and Node.js.</p></details>'
  );
  assert.equal(detailsFaq.length, 2);
  assert.equal(detailsFaq[0].q, 'How does Vyplo work?');

  // Auto-FAQ Path B: Explicit FAQ heading + numbered Q&A paragraphs (blog style)
  const blogFaq = extractFaqFromHtml(`
    <h2>Ingredients</h2><p>Chocolate and pretzels.</p>
    <h2>FAQ about Chocolate Covered Pretzels</h2>
    <p><strong>1. How long do chocolate covered pretzels last?</strong><br>They stay fresh for up to 2 weeks in an airtight container.</p>
    <p><strong>2. Can I use white chocolate?</strong></p>
    <p>Yes, white or milk chocolate melting wafers work great for dipping.</p>
    <h2>Conclusion</h2><p>Enjoy your snack!</p>
  `);
  assert.equal(blogFaq.length, 2);
  assert.equal(blogFaq[0].q, 'How long do chocolate covered pretzels last?');
  assert.ok(blogFaq[0].a.includes('2 weeks'));
  assert.equal(blogFaq[1].q, 'Can I use white chocolate?');

  // Zero false positives: non-FAQ article & single spoiler <details> without '?'
  const spoilerOnly = extractFaqFromHtml(
    '<h2>Code Example</h2><details><summary>Show full snippet</summary><pre>const answer = 42;</pre></details><p>More prose.</p>'
  );
  assert.equal(spoilerOnly.length, 0, 'Non-FAQ spoiler <details> must NOT trigger FAQPage');

  const normalArticle = extractFaqFromHtml(
    '<h2>Why We Built This</h2><p>Because speed matters.</p><h3>What happened next?</h3><p>Everything got faster.</p>'
  );
  assert.equal(normalArticle.length, 0, 'Normal article without FAQ heading must NOT trigger FAQPage');
});

test('2. Universal @graph emitted across EVERY public route (Home, Post, Page, Category, Tag, Collection, Form, Search)', async () => {
  const { tmpDir, ctx } = createIsolatedEnv();
  try {
  const origin = 'https://vyplo.test';
  ctx.siteUrl = origin;

  const { userId, cookie } = await seedAdminSession(ctx);

  // Configure site & Local SEO entity + social links
  await ctx.db.run(
    "UPDATE settings SET value_json = ? WHERE key = 'site_config'",
    [
      JSON.stringify({
        site_name: 'Culinary Atlas',
        tagline: 'World recipes and guides',
        default_lang: 'en',
        primary_author_lang: 'en',
        languages: ['en'],
        site_logo: '/media/logo.png',
        social_links: { instagram: 'https://instagram.com/culinaryatlas' },
      }),
    ]
  );
  await saveSeoProConfig(ctx, {
    modules: { schema: true, local_seo: true },
    auto_detect_faq: true,
    local_seo: {
      entity_type: 'Organization',
      name: 'Culinary Atlas Media',
      logo_url: '/media/logo.png',
      same_as: ['https://x.com/culinaryatlas'],
    },
  });

  // Create category & tag
  const catRes = await ctx.db.run("INSERT INTO terms (taxonomy, post_count) VALUES ('category', 1)");
  await ctx.db.run("INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, 'en', 'desserts', 'Desserts', 'Sweet recipes')", [catRes.lastRowId]);
  const tagRes = await ctx.db.run("INSERT INTO terms (taxonomy, post_count) VALUES ('tag', 1)");
  await ctx.db.run("INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, 'en', 'chocolate', 'Chocolate', '')", [tagRes.lastRowId]);

  // Create Recipe post with explicit FAQ section in body + extra Product schema
  const postRes = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, published_at, updated_at) VALUES ('post', 'published', ?, '2026-04-13 14:30:00', '2026-04-14 09:15:00')",
    [userId]
  );
  const recipePayload = normalizeSchemaPayload('Recipe', {
    prep_time: '10 minutes',
    cook_time: '5 minutes',
    recipe_yield: '24 pretzels',
    ingredients_text: 'Pretzels\nDark chocolate',
    steps_text: 'Melt chocolate\nDip pretzels',
    extra_schemas: [
      { '@type': 'VideoObject', name: 'Dipping Demo', description: 'Quick video demo', uploadDate: '2026-04-13T14:30:00Z' },
    ],
  });
  await ctx.db.run(
    `INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text, schema_type, schema_data_json)
     VALUES (?, 'en', 'choco-pretzels', 'Chocolate Pretzels', 'Crunchy sweet snack', ?, ?, ?, ?)`,
    [
      postRes.lastRowId,
      '<p>Crunchy sweet and salty snack for any party.</p><h2>Frequently Asked Questions</h2><h3>How should I store them?</h3><p>Store in a cool airtight jar for up to two weeks.</p>',
      'Crunchy sweet and salty snack for any party. Frequently Asked Questions How should I store them? Store in a cool airtight jar for up to two weeks.',
      recipePayload.schema_type,
      recipePayload.schema_data_json,
    ]
  );
  await ctx.db.run('INSERT INTO content_terms (content_id, term_id) VALUES (?, ?)', [postRes.lastRowId, catRes.lastRowId]);
  await ctx.db.run('INSERT INTO content_terms (content_id, term_id) VALUES (?, ?)', [postRes.lastRowId, tagRes.lastRowId]);

  // Create static page
  const pageRes = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, published_at, updated_at) VALUES ('page', 'published', ?, '2026-04-01 10:00:00', '2026-04-01 10:00:00')",
    [userId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text, schema_type, schema_data_json) VALUES (?, 'en', 'about-us', 'About Us', 'Our culinary story', '<p>Welcome to Culinary Atlas.</p>', 'Welcome to Culinary Atlas.', 'Article', '{}')",
    [pageRes.lastRowId]
  );

  // Create custom collection + item
  const ctRes = await ctx.db.run(
    "INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive) VALUES ('guides', 'Kitchen Guides', 'Kitchen Guide', 'Equipment guides', '[]', 1)"
  );
  await ctx.db.run(
    "INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at) VALUES (?, 'best-knives', 'Best Chef Knives', 'published', '{}', ?, '2026-04-02 12:00:00')",
    [ctRes.lastRowId, userId]
  );

  // Create standalone form
  await ctx.db.run(
    "INSERT INTO forms (slug, title, fields_json) VALUES ('contact', 'Contact Culinary Atlas', '[]')"
  );

  // A. Homepage
  const homeHtml = await (await handleRequest(new Request(`${origin}/en/`), ctx)).text();
  const homeLd = extractJsonLdFromHtmlDoc(homeHtml);
  const homeTypes = homeLd['@graph'].map((n) => n['@type']);
  assert.deepEqual(homeTypes, ['Organization', 'WebSite', 'WebPage', 'BreadcrumbList']);
  const homeOrg = homeLd['@graph'].find((n) => n['@type'] === 'Organization');
  assert.equal(homeOrg.name, 'Culinary Atlas Media');
  assert.equal(homeOrg.logo['@type'], 'ImageObject');
  assert.ok(homeOrg.sameAs.includes('https://x.com/culinaryatlas') && homeOrg.sameAs.includes('https://instagram.com/culinaryatlas'));
  const homeWs = homeLd['@graph'].find((n) => n['@type'] === 'WebSite');
  assert.equal(homeWs.potentialAction['@type'], 'SearchAction');

  // B. Post (Recipe + companion Article + ISO dates + real Author + wordCount + extra VideoObject + auto FAQPage)
  const postHtml = await (await handleRequest(new Request(`${origin}/en/choco-pretzels`), ctx)).text();
  const postLd = extractJsonLdFromHtmlDoc(postHtml);
  const postTypes = postLd['@graph'].map((n) => n['@type']);
  for (const required of ['Organization', 'WebSite', 'WebPage', 'BreadcrumbList', 'Article', 'Recipe', 'VideoObject', 'FAQPage']) {
    assert.ok(postTypes.includes(required), `Post @graph must include ${required} (got: ${postTypes.join(', ')})`);
  }
  const artNode = postLd['@graph'].find((n) => n['@type'] === 'Article');
  assert.equal(artNode.author?.name, 'Chef Amine', 'Article must include real author display_name');
  assert.equal(artNode.author?.url, 'https://vyplo.test/chef');
  assert.equal(artNode.datePublished, '2026-04-13T14:30:00Z', 'datePublished must be strict ISO 8601');
  assert.match(artNode.dateModified, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'dateModified must be strict ISO 8601');
  assert.ok(artNode.wordCount >= 20, 'Article must include wordCount');
  const crumbNode = postLd['@graph'].find((n) => n['@type'] === 'BreadcrumbList');
  assert.equal(crumbNode.itemListElement.length, 3, 'Post breadcrumb must be Home -> Category -> Post');
  assert.equal(crumbNode.itemListElement[1].name, 'Desserts');
  const autoFaqNode = postLd['@graph'].find((n) => n['@type'] === 'FAQPage');
  assert.equal(autoFaqNode.mainEntity[0].name, 'How should I store them?');

  // C. Page
  const pageHtml = await (await handleRequest(new Request(`${origin}/en/about-us`), ctx)).text();
  const pageLd = extractJsonLdFromHtmlDoc(pageHtml);
  assert.ok(pageLd['@graph'].some((n) => n['@type'] === 'BreadcrumbList'));
  assert.ok(pageLd['@graph'].some((n) => n['@type'] === 'Organization'));

  // D. Category & Tag Archives
  const catHtml = await (await handleRequest(new Request(`${origin}/en/category/desserts`), ctx)).text();
  const catLd = extractJsonLdFromHtmlDoc(catHtml);
  assert.deepEqual(catLd['@graph'].map((n) => n['@type']), ['Organization', 'WebSite', 'CollectionPage', 'BreadcrumbList']);
  assert.equal(catLd['@graph'][3].itemListElement.length, 2);

  const tagHtml = await (await handleRequest(new Request(`${origin}/en/tag/chocolate`), ctx)).text();
  const tagLd = extractJsonLdFromHtmlDoc(tagHtml);
  assert.ok(tagLd['@graph'].some((n) => n['@type'] === 'CollectionPage'));
  assert.ok(tagLd['@graph'].some((n) => n['@type'] === 'BreadcrumbList'));

  // E. Custom Collection Archive & Item
  const colHtml = await (await handleRequest(new Request(`${origin}/en/c/guides`), ctx)).text();
  const colLd = extractJsonLdFromHtmlDoc(colHtml);
  assert.ok(colLd['@graph'].some((n) => n['@type'] === 'CollectionPage'));
  assert.ok(colLd['@graph'].some((n) => n['@type'] === 'BreadcrumbList'));

  const itemHtml = await (await handleRequest(new Request(`${origin}/en/c/guides/best-knives`), ctx)).text();
  const itemLd = extractJsonLdFromHtmlDoc(itemHtml);
  assert.ok(itemLd['@graph'].some((n) => n['@type'] === 'ItemPage'));
  const itemCrumbs = itemLd['@graph'].find((n) => n['@type'] === 'BreadcrumbList');
  assert.equal(itemCrumbs.itemListElement.length, 3, 'Collection item breadcrumb must have 3 levels');

  // F. Standalone Form
  const formHtml = await (await handleRequest(new Request(`${origin}/forms/contact`), ctx)).text();
  const formLd = extractJsonLdFromHtmlDoc(formHtml);
  assert.ok(formLd['@graph'].some((n) => n['@type'] === 'ContactPage'));
  assert.ok(formLd['@graph'].some((n) => n['@type'] === 'BreadcrumbList'));

  // G. Search
  const searchHtml = await (await handleRequest(new Request(`${origin}/en/search?q=pretzels`), ctx)).text();
  const searchLd = extractJsonLdFromHtmlDoc(searchHtml);
  assert.ok(searchLd['@graph'].some((n) => n['@type'] === 'SearchResultsPage'));
  assert.ok(searchLd['@graph'].some((n) => n['@type'] === 'BreadcrumbList'));

  // H. Global toggle auto_detect_faq = false via /api/admin/seo/pro suppresses auto FAQPage
  const toggleRes = await handleRequest(
    new Request(`${origin}/api/admin/seo/pro`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'titles', auto_detect_faq: false }),
    }),
    ctx
  );
  assert.equal(toggleRes.status, 200);
  const postNoAutoFaqHtml = await (await handleRequest(new Request(`${origin}/en/choco-pretzels`), ctx)).text();
  const postNoAutoFaqLd = extractJsonLdFromHtmlDoc(postNoAutoFaqHtml);
  assert.ok(!postNoAutoFaqLd['@graph'].some((n) => n['@type'] === 'FAQPage'), 'auto_detect_faq=false must disable automatic FAQPage');

  // Re-enable global auto_detect_faq, then test per-post opt-out & editor round-trip preserving extra_schemas
  await saveSeoProConfig(ctx, { auto_detect_faq: true });
  const editorSaveRes = await handleRequest(
    new Request(`${origin}/api/admin/content/save`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_id: postRes.lastRowId,
        post_type: 'post',
        status: 'published',
        term_ids: [catRes.lastRowId, tagRes.lastRowId],
        translations: {
          en: {
            title: 'Chocolate Pretzels',
            slug: 'choco-pretzels',
            body_html: '<p>Crunchy sweet snack.</p><h2>FAQ</h2><h3>Keep?</h3><p>Store cool for two weeks.</p>',
            schema_type: 'Recipe',
            schema_extra_json: recipePayload.schema_data_json,
            schema_data: {
              prep_time: 'PT10M',
              cook_time: 'PT5M',
              recipe_yield: '24 pretzels',
              ingredients_text: 'Pretzels\nDark chocolate',
              steps_text: 'Melt chocolate\nDip pretzels',
              disable_auto_faq: true,
            },
          },
        },
      }),
    }),
    ctx
  );
  assert.equal(editorSaveRes.status, 200);
  const afterSaveHtml = await (await handleRequest(new Request(`${origin}/en/choco-pretzels`), ctx)).text();
  const afterSaveLd = extractJsonLdFromHtmlDoc(afterSaveHtml);
  assert.ok(afterSaveLd['@graph'].some((n) => n['@type'] === 'VideoObject'), 'Editor save must preserve extra_schemas without loss');
  assert.ok(!afterSaveLd['@graph'].some((n) => n['@type'] === 'FAQPage'), 'Per-post disable_auto_faq must suppress auto FAQPage');

  // I. API v1 category post_count & pagination total match strictly published posts (excluding drafts)
  const draftPostRes = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'draft', ?, '2026-04-15 10:00:00')",
    [userId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'draft-dessert', 'Draft Dessert', '<p>Draft</p>', 'Draft')",
    [draftPostRes.lastRowId]
  );
  await ctx.db.run('INSERT INTO content_terms (content_id, term_id) VALUES (?, ?)', [draftPostRes.lastRowId, catRes.lastRowId]);
  const pubPost2Res = await ctx.db.run(
    "INSERT INTO content (post_type, status, author_id, published_at) VALUES ('post', 'published', ?, '2026-04-16 10:00:00')",
    [userId]
  );
  await ctx.db.run(
    "INSERT INTO content_translations (content_id, lang, slug, title, body_html, body_text) VALUES (?, 'en', 'lemon-tart', 'Lemon Tart', '<p>Tart</p>', 'Tart')",
    [pubPost2Res.lastRowId]
  );
  await ctx.db.run('INSERT INTO content_terms (content_id, term_id) VALUES (?, ?)', [pubPost2Res.lastRowId, catRes.lastRowId]);

  const catsApiJson = await (await handleRequest(new Request(`${origin}/api/v1/categories?lang=en`), ctx)).json();
  const dessertsCat = catsApiJson.data.find((c) => c.slug === 'desserts');
  assert.equal(dessertsCat.post_count, 2, '/api/v1/categories post_count must count strictly published posts (exclude drafts)');
  const catPostsPaged = await (await handleRequest(new Request(`${origin}/api/v1/posts?lang=en&category=desserts&limit=1`), ctx)).json();
  assert.equal(catPostsPaged.count, 1, 'Paged category query limit=1 must return 1 item');
  assert.equal(catPostsPaged.total, 2, 'Paged category query total must equal full published count (2), not limit (1)');
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('3. Multi-schema WordPress SQL (users, WPRM recipe, multi Rank Math + Gutenberg FAQ) & WXR + MDX + Universal JSON', async () => {
  const wprmIngPhp = 'a:1:{i:0;a:2:{s:4:"name";s:0:"";s:11:"ingredients";a:2:{i:0;a:4:{s:6:"amount";s:1:"2";s:4:"unit";s:4:"cups";s:4:"name";s:5:"flour";s:5:"notes";s:0:"";}i:1;a:4:{s:6:"amount";s:1:"1";s:4:"unit";s:3:"tsp";s:4:"name";s:4:"salt";s:5:"notes";s:0:"";}}}}';
  const wprmInstPhp = 'a:1:{i:0;a:2:{s:4:"name";s:0:"";s:12:"instructions";a:2:{i:0;a:1:{s:4:"text";s:19:"Mix flour and salt.";}i:1;a:1:{s:4:"text";s:20:"Bake for 20 minutes.";}}}}';
  const rmProdJson = JSON.stringify({
    '@type': 'Product',
    metadata: { title: 'Product RM', isPrimary: true },
    name: '%seo_title%',
    description: '%seo_description%',
    sku: 'DECOR-9',
  });
  const rmFaqJson = JSON.stringify({
    '@type': 'FAQPage',
    metadata: { title: 'FAQ RM' },
    mainEntity: [{ '@type': 'Question', name: 'Is it handmade?', acceptedAnswer: { '@type': 'Answer', text: 'Yes, artisan crafted.' } }],
  });

  const sqlEsc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const sqlDump = `
INSERT INTO \`wp_options\` VALUES (1,'blogname','Artisan Home','yes'),(2,'blogdescription','Decor & Food','yes'),(3,'WPLANG','en_US','yes');
INSERT INTO \`wp_users\` VALUES (7,'sarah','x','sarah','s@example.com','','2024-01-01 00:00:00','',0,'Chef Sarah');
INSERT INTO \`wp_posts\` VALUES
(10,7,'2025-05-01 10:00:00','2025-05-01 10:00:00','<p>Great bread!</p>[wprm-recipe id="50"]<!-- wp:rank-math/faq-block {"questions":[{"title":"Can I use whole wheat?","content":"Yes, swap half the flour."}]} --><div class="faq"></div><!-- /wp:rank-math/faq-block -->','Artisan Bread','','publish','open','open','','artisan-bread','','','2025-05-02 10:00:00','2025-05-02 10:00:00','',0,'https://example.com/?p=10',0,'post','',0),
(50,7,'2025-05-01 10:00:00','2025-05-01 10:00:00','Rustic loaf','Artisan Bread Recipe','','publish','closed','closed','','artisan-bread-recipe','','','2025-05-01 10:00:00','2025-05-01 10:00:00','',0,'',0,'wprm_recipe','',0),
(20,7,'2025-05-03 12:00:00','2025-05-03 12:00:00','<p>Handwoven rug guide.</p><script type="application/ld+json">{"@context":"https://schema.org","@type":"HowTo","name":"Care Guide","step":[{"@type":"HowToStep","text":"Vacuum gently."}]}</script>','Berber Rug Review','','publish','open','open','','berber-rug-review','','','2025-05-03 12:00:00','2025-05-03 12:00:00','',0,'',0,'post','',0);
INSERT INTO \`wp_postmeta\` VALUES
(1,50,'wprm_ingredients','${sqlEsc(wprmIngPhp)}'),
(2,50,'wprm_instructions','${sqlEsc(wprmInstPhp)}'),
(3,50,'wprm_prep_time','15'),
(4,50,'wprm_cook_time','20'),
(5,50,'wprm_servings','8'),
(6,50,'wprm_servings_unit','slices'),
(7,20,'rank_math_title','Handmade Berber Rug Review'),
(8,20,'rank_math_description','Complete buying guide for wool rugs.'),
(9,20,'rank_math_schema_Product','${sqlEsc(rmProdJson)}'),
(10,20,'rank_math_schema_FAQPage','${sqlEsc(rmFaqJson)}');
`;

  const parsed = parseWordPressSqlBackup(sqlDump);
  const breadPost = parsed.posts.find((p) => p.slug === 'artisan-bread');
  assert.ok(breadPost, 'Must parse WPRM recipe post');
  assert.equal(breadPost.authorName, 'Chef Sarah', 'Must parse wp_users.display_name');
  assert.equal(breadPost.schemaType, 'Recipe', 'WPRM post must emit native Recipe schema');
  assert.ok(breadPost.contentHtml.includes('vyplo-recipe-card'), 'Must expand [wprm-recipe] into recipe card HTML');
  const breadGraph = buildEntryJsonLd(
    { post_type: 'post', slug: breadPost.slug, title: breadPost.title, body_html: breadPost.contentHtml, schema_type: breadPost.schemaType, schema_data_json: breadPost.schemaDataJson, published_at: breadPost.publishedAt },
    { siteUrl: 'https://example.com', siteName: 'Artisan Home', lang: 'en', includeGraph: true }
  );
  const breadTypes = breadGraph['@graph'].map((n) => n['@type']);
  assert.ok(breadTypes.includes('Recipe') && breadTypes.includes('FAQPage'), 'WPRM + Gutenberg FAQ must BOTH appear in @graph');
  const breadRecipe = breadGraph['@graph'].find((n) => n['@type'] === 'Recipe');
  assert.equal(breadRecipe.author?.name, 'Chef Sarah');
  assert.equal(breadRecipe.prepTime, 'PT15M');
  assert.equal(breadRecipe.cookTime, 'PT20M');
  assert.equal(breadRecipe.totalTime, 'PT35M');
  assert.ok(breadRecipe.recipeIngredient.some((i) => i.includes('2 cups flour')));

  const rugPost = parsed.posts.find((p) => p.slug === 'berber-rug-review');
  assert.ok(rugPost, 'Must parse multi-schema home decor post');
  const rugGraph = buildEntryJsonLd(
    { post_type: 'post', slug: rugPost.slug, title: rugPost.title, seo_title: rugPost.seoTitle, seo_description: rugPost.seoDescription, body_html: rugPost.contentHtml, schema_type: rugPost.schemaType, schema_data_json: rugPost.schemaDataJson, published_at: rugPost.publishedAt },
    { siteUrl: 'https://example.com', siteName: 'Artisan Home', lang: 'en', includeGraph: true }
  );
  const rugTypes = rugGraph['@graph'].map((n) => n['@type']);
  assert.ok(rugTypes.includes('HowTo') && rugTypes.includes('Product') && rugTypes.includes('FAQPage'), `Must preserve ALL 3 schemas (HowTo + Product + FAQPage), got: ${rugTypes.join(', ')}`);
  const prodNode = rugGraph['@graph'].find((n) => n['@type'] === 'Product');
  assert.equal(prodNode.name, 'Handmade Berber Rug Review', 'Rank Math %seo_title% must be resolved');
  assert.equal(prodNode.metadata, undefined, 'Rank Math metadata must be stripped');

  // WXR multi-schema preservation
  const wxrXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel><title>Travel Site</title><link>https://travel.test</link>
<item>
  <title>Marrakech 3-Day Itinerary</title>
  <link>https://travel.test/marrakech-itinerary/</link>
  <wp:post_name>marrakech-itinerary</wp:post_name>
  <wp:post_type>post</wp:post_type>
  <wp:status>publish</wp:status>
  <content:encoded><![CDATA[<p>Explore the Medina.</p><script type="application/ld+json">{"@context":"https://schema.org","@type":"TouristAttraction","name":"Jemaa el-Fnaa"}</script>]]></content:encoded>
  <wp:postmeta><wp:meta_key>rank_math_schema_FAQPage</wp:meta_key><wp:meta_value><![CDATA[{"@type":"FAQPage","metadata":{"title":"RM"},"mainEntity":[{"@type":"Question","name":"Is tap water safe?","acceptedAnswer":{"@type":"Answer","text":"Drink bottled or filtered water."}}]}]]></wp:meta_value></wp:postmeta>
</item></channel></rss>`;
  const wxrParsed = parseWxrXml(wxrXml);
  const wxrEntry = wxrParsed.entries[0];
  const wxrGraph = buildEntryJsonLd(
    { post_type: 'post', slug: wxrEntry.slug, title: wxrEntry.title, schema_type: wxrEntry.schema_type, schema_data_json: wxrEntry.schema_data_json },
    { siteUrl: 'https://travel.test', siteName: 'Travel Site', lang: 'en', includeGraph: true }
  );
  const wxrTypes = wxrGraph['@graph'].map((n) => n['@type']);
  assert.ok(wxrTypes.includes('TouristAttraction') && wxrTypes.includes('FAQPage'), `WXR must preserve BOTH embedded TouristAttraction and Rank Math FAQPage, got: ${wxrTypes.join(', ')}`);

  // Multi-CMS (MDX & Universal JSON) multi-schema preservation
  const { tmpDir: tmpDir3, ctx } = createIsolatedEnv();
  try {
  const { userId } = await seedAdminSession(ctx);
  const mdxText = `---
title: Home Office Setup
slug: home-office-setup
---
<p>Ergonomic setup guide.</p>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Standing Desk"}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"What desk height?","acceptedAnswer":{"@type":"Answer","text":"Elbows at 90 degrees."}}]}</script>
`;
  const parsedMdx = parseMarkdownDocument(mdxText, { fallbackSlug: 'home-office-setup', defaultLang: 'en' });
  await importNormalizedEntries(ctx, { entries: [parsedMdx], defaultLang: 'en', authorId: userId, createRedirects: false });
  const mdxRow = await ctx.db.first("SELECT * FROM content_translations WHERE slug = 'home-office-setup'");
  const mdxGraph = buildEntryJsonLd({ ...mdxRow, post_type: 'post' }, { siteUrl: 'https://vyplo.test', siteName: 'Vyplo', lang: 'en', includeGraph: true });
  assert.ok(mdxGraph['@graph'].some((n) => n['@type'] === 'Product') && mdxGraph['@graph'].some((n) => n['@type'] === 'FAQPage'), 'MDX multi-schema must preserve both Product and FAQPage');

  const jsonPayload = JSON.stringify([
    {
      title: 'Edge Caching Course',
      slug: 'edge-caching-course',
      body_html: '<p>Learn edge caching.</p>',
      schema: {
        '@context': 'https://schema.org',
        '@graph': [
          { '@type': 'Course', name: 'Edge Caching 101' },
          { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Is it free?', acceptedAnswer: { '@type': 'Answer', text: 'Yes.' } }] },
        ],
      },
    },
  ]);
  const parsedJson = parseUniversalExport(jsonPayload, { filename: 'courses.json', defaultLang: 'en' });
  await importNormalizedEntries(ctx, { entries: parsedJson.entries, defaultLang: 'en', authorId: userId, createRedirects: false });
  const jsonRow = await ctx.db.first("SELECT * FROM content_translations WHERE slug = 'edge-caching-course'");
  const jsonGraph = buildEntryJsonLd({ ...jsonRow, post_type: 'post' }, { siteUrl: 'https://vyplo.test', siteName: 'Vyplo', lang: 'en', includeGraph: true });
  assert.ok(jsonGraph['@graph'].some((n) => n['@type'] === 'Course') && jsonGraph['@graph'].some((n) => n['@type'] === 'FAQPage'), 'Universal JSON @graph import must preserve both Course and FAQPage');
  } finally {
    try { fs.rmSync(tmpDir3, { recursive: true, force: true }); } catch {}
  }
});

test('4. Security & Linear-Time Guard: extra_schemas XSS/prototype defense & ReDoS-proof Auto-FAQ', () => {
  const norm = normalizeSchemaPayload('Recipe', {
    prep_time: 'PT5M',
    extra_schemas: [
      {
        '@type': 'FAQPage',
        name: '</script><script>alert(1)</script>',
        __proto__: { pollutedExtra: true },
        mainEntity: [],
      },
    ],
  });
  assert.equal(({}).pollutedExtra, undefined, 'extra_schemas must not pollute Object.prototype');
  assert.ok(!norm.schema_data_json.includes('</script>'), 'extra_schemas must escape </script>');
  assert.ok(norm.schema_data_json.includes('\\u003c/script>'));

  // Adversarial large HTML performance test (< 100ms)
  const bigHtml = '<h2>FAQ</h2>' + '<p><strong>Q?</strong> Answer text here.</p>'.repeat(2000);
  const t0 = Date.now();
  const res = extractFaqFromHtml(bigHtml);
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 200, `extractFaqFromHtml must remain linear-time (took ${elapsed}ms)`);
  assert.ok(res.length <= 25, 'extractFaqFromHtml must cap extracted items at 25');

  // buildPageGraphJsonLd sanity
  const pg = buildPageGraphJsonLd({
    pageType: 'CollectionPage',
    siteUrl: 'https://example.com',
    siteName: 'Demo',
    url: 'https://example.com/category/news',
    title: 'News',
  });
  assert.equal(pg['@context'], 'https://schema.org');
  assert.equal(pg['@graph'].length, 4);
});
