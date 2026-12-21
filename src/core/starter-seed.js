/**
 * Vyplo Portable 8-Language Starter Seeder (Lot 5A)
 * 100% Pure Vanilla ES Modules — zero node:* imports, zero Cloudflare bindings.
 * Runs identically on Cloudflare Workers (D1) and Node.js 22+ (node:sqlite)
 * when a user selects "Sample Content" in the 3-step Onboarding Wizard.
 */

import { sanitizeHtml, stripHtmlToText } from './security.js';
import { getSetting, setSetting } from './site-config.js';

const ALL_LANGS = ['en', 'fr', 'ar', 'es', 'pt', 'zh', 'ja', 'de'];

function formatDateOffset(daysOffset = 0, hour = 10) {
  const d = new Date(Date.now() + daysOffset * 86400000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(hour)}:00:00`;
}

const PORTFOLIO_SCHEMA = {
  slug: 'portfolio',
  name: 'Portfolio',
  singular_name: 'Project',
  description: 'Showcase of production Edge sites, AI-native portals, and Vylolo collectibles built with Vyplo.',
  public_archive: 1,
  fields: [
    { key: 'client', label: 'Client / Team', type: 'text', required: true, options: [] },
    { key: 'live_url', label: 'Live URL', type: 'url', required: false, options: [] },
    { key: 'launch_date', label: 'Launch Date', type: 'date', required: false, options: [] },
    { key: 'tier', label: 'Category', type: 'select', required: true, options: ['Open-Source', 'Enterprise', 'Community'] },
    { key: 'featured', label: 'Featured Showcase', type: 'boolean', required: false, options: [] },
    { key: 'summary', label: 'Case Study', type: 'richtext', required: false, options: [] },
  ],
};

const PORTFOLIO_ITEMS = [
  {
    slug: 'vyplo-edge-platform',
    title: 'Vyplo Edge Platform',
    status: 'published',
    daysOffset: -10,
    data: {
      client: 'Vyplo Core Team',
      live_url: 'https://vyplo.dev',
      launch_date: '2026-11-15',
      tier: 'Enterprise',
      featured: true,
      summary: '<p>Managed Cloudflare Workers platform provisioning isolated D1 databases, R2 media buckets, and instant <code>/mcp</code> endpoints in under 10 seconds.</p>',
    },
  },
  {
    slug: 'vylolo-collectible-universe',
    title: 'Vylolo 3D Collectible & Mascot Hub',
    status: 'published',
    daysOffset: -7,
    data: {
      client: 'Vyplo Brand Studio',
      live_url: 'https://vyplo.dev/vylolo',
      launch_date: '2026-12-01',
      tier: 'Community',
      featured: true,
      summary: '<p>Interactive showcase featuring Vylolo’s 20+ moods, transparent stickers, and real-time 8-language localization.</p>',
    },
  },
  {
    slug: 'arabic-rtl-editorial-portal',
    title: 'Al-Maktaba Multilingual RTL Portal',
    status: 'published',
    daysOffset: -4,
    data: {
      client: 'MENA Digital Press',
      live_url: 'https://vyplo.dev/ar/',
      launch_date: '2026-10-20',
      tier: 'Open-Source',
      featured: false,
      summary: '<p>Native Arabic RTL newsroom powered by Vyplo FTS5 full-text search and automated <code>sitemap-ar.xml</code> generation.</p>',
    },
  },
  {
    slug: 'mcp-vibe-coding-starter',
    title: 'Claude Code & Cursor MCP Starter',
    status: 'draft',
    daysOffset: 0,
    data: {
      client: 'AI Builders Guild',
      live_url: 'https://vyplo.dev/docs',
      launch_date: '2026-12-20',
      tier: 'Open-Source',
      featured: false,
      summary: '<p>Draft blueprint showing how AI agents publish articles and upload media directly over JSON-RPC 2.0 <code>POST /mcp</code>.</p>',
    },
  },
];

const CATEGORIES = [
  { slug: 'engineering', names: { en: 'Engineering', fr: 'Ingénierie', ar: 'الهندسة', es: 'Ingeniería', pt: 'Engenharia', zh: '工程架构', ja: 'エンジニアリング', de: 'Engineering' } },
  { slug: 'ai-mcp', names: { en: 'AI & MCP', fr: 'IA & MCP', ar: 'الذكاء الاصطناعي و MCP', es: 'IA y MCP', pt: 'IA & MCP', zh: '人工智能与 MCP', ja: 'AI と MCP', de: 'KI & MCP' } },
  { slug: 'guides', names: { en: 'Guides', fr: 'Guides', ar: 'أدلة عملية', es: 'Guías', pt: 'Guias', zh: '实战指南', ja: 'ガイド', de: 'Anleitungen' } },
  { slug: 'vylolo-studio', names: { en: 'Vylolo Studio', fr: 'Studio Vylolo', ar: 'عالم Vylolo', es: 'Estudio Vylolo', pt: 'Estúdio Vylolo', zh: 'Vylolo 工作室', ja: 'Vylolo スタジオ', de: 'Vylolo Studio' } },
];

const TAGS = [
  { slug: 'edge', names: { en: 'Edge', fr: 'Edge', ar: 'الحافة', es: 'Edge', pt: 'Edge', zh: '边缘计算', ja: 'エッジ', de: 'Edge' } },
  { slug: 'zero-deps', names: { en: 'Zero Deps', fr: 'Zéro Dépendance', ar: 'بدون تبعيات', es: 'Cero Dependencias', pt: 'Zero Deps', zh: '零依赖', ja: '依存ゼロ', de: 'Zero-Deps' } },
  { slug: 'mcp', names: { en: 'MCP', fr: 'MCP', ar: 'MCP', es: 'MCP', pt: 'MCP', zh: 'MCP 协议', ja: 'MCP', de: 'MCP' } },
  { slug: 'seo', names: { en: 'SEO', fr: 'SEO', ar: 'سيو SEO', es: 'SEO', pt: 'SEO', zh: 'SEO 优化', ja: 'SEO', de: 'SEO' } },
];

const STARTER_POSTS = [
  {
    key: 'zero-dependency-edge-cms',
    status: 'published',
    isPillar: 1,
    daysOffset: -5,
    cat: 'engineering',
    tags: ['edge', 'zero-deps', 'seo'],
    titles: {
      en: 'Why Vyplo Runs Zero-Dependency at the Edge',
      fr: 'Pourquoi Vyplo tourne sans dépendance à la périphérie (Edge)',
      ar: 'لماذا يعمل Vyplo على الحافة بدون أي تبعيات خارجية؟',
      es: 'Por qué Vyplo funciona sin dependencias en el Edge',
      pt: 'Por que o Vyplo roda sem dependências no Edge',
      zh: '为什么 Vyplo 在边缘节点实现零依赖运行',
      ja: 'Vyplo がエッジで完全ゼロ依存を実現できる理由',
      de: 'Warum Vyplo ohne Abhängigkeiten am Edge läuft',
    },
    bodies: {
      en: '<p>Vyplo runs identically on Cloudflare Workers (D1 + R2) and Node.js 22+ with zero runtime npm dependencies, built-in 8-language RTL support, and native <code>/mcp</code> tooling.</p><blockquote>Zero runtime dependencies, instant cold starts, and complete editorial ownership.</blockquote><p>Explore the <a href="/en/c/portfolio">Portfolio showcase</a>.</p>',
      fr: '<p>Vyplo fonctionne à l’identique sur Cloudflare Workers (D1 + R2) et Node.js 22+ sans aucune dépendance npm à l’exécution, avec prise en charge native de 8 langues dont le RTL et des outils <code>/mcp</code> intégrés.</p><blockquote>Zéro dépendance à l’exécution, démarrages à froid instantanés et maîtrise complète de vos contenus.</blockquote><p>Découvrez la vitrine <a href="/fr/c/portfolio">Portfolio</a>.</p>',
      ar: '<p>يعمل Vyplo بالطريقة نفسها على Cloudflare Workers (D1 + R2) و Node.js 22+ بدون أي تبعيات npm وقت التشغيل، مع دعم أصلي لثماني لغات تشمل RTL وأدوات <code>/mcp</code> المدمجة.</p><blockquote>صفر تبعيات تشغيل، بدء فوري على الحافة، وملكية كاملة لمحتواك التحريري.</blockquote><p>استكشف <a href="/ar/c/portfolio">معرض الأعمال</a>.</p>',
      es: '<p>Vyplo se ejecuta de forma idéntica en Cloudflare Workers (D1 + R2) y Node.js 22+ sin dependencias npm en tiempo de ejecución, con soporte nativo para 8 idiomas incluido RTL y herramientas <code>/mcp</code> integradas.</p><blockquote>Cero dependencias en ejecución, arranques en frío instantáneos y control editorial total.</blockquote><p>Explora el escaparate del <a href="/es/c/portfolio">Portfolio</a>.</p>',
      pt: '<p>O Vyplo roda de forma idêntica no Cloudflare Workers (D1 + R2) e no Node.js 22+ com zero dependências npm em execução, suporte nativo a 8 idiomas com RTL e ferramentas <code>/mcp</code> integradas.</p><blockquote>Zero dependências em tempo de execução, inicialização instantânea e autonomia editorial completa.</blockquote><p>Explore a vitrine de <a href="/pt/c/portfolio">Portfólio</a>.</p>',
      zh: '<p>Vyplo 在 Cloudflare Workers (D1 + R2) 与 Node.js 22+ 上保持完全一致的运行表现，具备零运行时 npm 依赖、内置 8 种语言与 RTL 排版支持以及原生 <code>/mcp</code> 接口。</p><blockquote>零运行时依赖、毫秒级冷启动与完整的内容自主权。</blockquote><p>浏览 <a href="/zh/c/portfolio">作品集展示</a>。</p>',
      ja: '<p>Vyplo は Cloudflare Workers (D1 + R2) と Node.js 22+ の両方で同一に動作し、実行時の npm 依存関係ゼロ、8 言語と RTL の標準対応、ネイティブ <code>/mcp</code> ツールを備えています。</p><blockquote>実行時依存ゼロ、瞬時のコールドスタート、完全なコンテンツ所有権。</blockquote><p><a href="/ja/c/portfolio">ポートフォリオ一覧</a>をご覧ください。</p>',
      de: '<p>Vyplo läuft identisch auf Cloudflare Workers (D1 + R2) und Node.js 22+ ohne Laufzeit-Abhängigkeiten aus npm, mit nativer Unterstützung für 8 Sprachen inklusive RTL und integriertem <code>/mcp</code> Endpunkt.</p><blockquote>Keine Laufzeit-Abhängigkeiten, sofortige Kaltstarts und volle Kontrolle über Ihre Inhalte.</blockquote><p>Entdecken Sie die <a href="/de/c/portfolio">Portfolio-Auswahl</a>.</p>',
    },
    kw: 'Vyplo',
  },
  {
    key: 'connect-mcp-agents',
    status: 'published',
    isPillar: 0,
    daysOffset: -2,
    cat: 'ai-mcp',
    tags: ['mcp', 'edge'],
    titles: {
      en: 'Connect Claude Code and Cursor with MCP in 30 Seconds',
      fr: 'Connecter Claude Code et Cursor avec MCP en 30 secondes',
      ar: 'ربط Claude Code و Cursor عبر بروتوكول MCP في 30 ثانية',
      es: 'Conecta Claude Code y Cursor con MCP en 30 segundos',
      pt: 'Conecte Claude Code e Cursor via MCP em 30 segundos',
      zh: '30 秒通过 MCP 连接 Claude Code 与 Cursor',
      ja: 'Claude Code と Cursor を MCP で 30 秒接続',
      de: 'Claude Code und Cursor per MCP in 30 Sekunden verbinden',
    },
    bodies: {
      en: '<p>Generate a Bearer API token in your profile settings and point Claude Code, Cursor, VS Code, or Antigravity to <code>POST /mcp</code> to create, update, and publish structured content safely.</p><blockquote>One native JSON-RPC 2.0 endpoint connects your AI coding agents directly to your live CMS.</blockquote><p>Browse live projects in the <a href="/en/c/portfolio">Portfolio showcase</a>.</p>',
      fr: '<p>Générez un jeton API Bearer depuis votre profil puis reliez Claude Code, Cursor, VS Code ou Antigravity à <code>POST /mcp</code> pour créer, mettre à jour et publier vos contenus en toute sécurité.</p><blockquote>Un point d’accès natif JSON-RPC 2.0 connecte vos agents IA directement à votre CMS.</blockquote><p>Parcourez les réalisations dans le <a href="/fr/c/portfolio">Portfolio</a>.</p>',
      ar: '<p>أنشئ رمز API من صفحة الملف الشخصي واربط Claude Code و Cursor و VS Code أو Antigravity بنقطة النهاية <code>POST /mcp</code> لإنشاء المقالات وتحديثها ونشرها بأمان.</p><blockquote>نقطة نهاية JSON-RPC 2.0 أصلية تربط وكلاء الذكاء الاصطناعي مباشرة بنظام إدارة المحتوى.</blockquote><p>تصفّح المشاريع في <a href="/ar/c/portfolio">معرض الأعمال</a>.</p>',
      es: '<p>Genera un token API Bearer en tu perfil y conecta Claude Code, Cursor, VS Code o Antigravity a <code>POST /mcp</code> para crear, actualizar y publicar contenido estructurado con seguridad.</p><blockquote>Un único endpoint JSON-RPC 2.0 nativo conecta tus agentes de IA directamente a tu CMS.</blockquote><p>Explora los proyectos en el <a href="/es/c/portfolio">Portfolio</a>.</p>',
      pt: '<p>Gere um token de API Bearer no seu perfil e conecte o Claude Code, Cursor, VS Code ou Antigravity a <code>POST /mcp</code> para criar, atualizar e publicar conteúdos estruturados com segurança.</p><blockquote>Um endpoint JSON-RPC 2.0 nativo conecta seus agentes de IA diretamente ao seu CMS.</blockquote><p>Confira os projetos no <a href="/pt/c/portfolio">Portfólio</a>.</p>',
      zh: '<p>在个人资料页面生成 Bearer API 令牌，并将 Claude Code、Cursor、VS Code 或 Antigravity 指向 <code>POST /mcp</code>，即可安全地创建、更新和发布结构化内容。</p><blockquote>原生 JSON-RPC 2.0 接口让 AI 编程代理直接与你的 CMS 协作。</blockquote><p>在 <a href="/zh/c/portfolio">作品集</a> 中查看更多示例项目。</p>',
      ja: '<p>プロフィール画面で Bearer API トークンを発行し、Claude Code、Cursor、VS Code、または Antigravity を <code>POST /mcp</code> に接続するだけで、構造化コンテンツの作成から公開まで安全に行えます。</p><blockquote>ネイティブの JSON-RPC 2.0 エンドポイントが AI コーディングエージェントと CMS を直結します。</blockquote><p><a href="/ja/c/portfolio">ポートフォリオ</a>で公開事例を確認できます。</p>',
      de: '<p>Erzeugen Sie in Ihrem Profil ein Bearer-API-Token und verbinden Sie Claude Code, Cursor, VS Code oder Antigravity mit <code>POST /mcp</code>, um strukturierte Inhalte sicher zu erstellen und zu veröffentlichen.</p><blockquote>Ein nativer JSON-RPC-2.0-Endpunkt verbindet Ihre KI-Coding-Agenten direkt mit Ihrem CMS.</blockquote><p>Beispiele finden Sie im <a href="/de/c/portfolio">Portfolio</a>.</p>',
    },
    kw: 'MCP',
  },
  {
    key: 'vylolo-editorial-workflow',
    status: 'draft',
    isPillar: 0,
    daysOffset: 0,
    cat: 'vylolo-studio',
    tags: ['seo', 'zero-deps'],
    titles: {
      en: 'Draft: Multilingual Editorial Workflow & Live Preview Guide',
      fr: 'Brouillon : Guide du flux éditorial multilingue & aperçu en direct',
      ar: 'مسودة: دليل سير العمل التحريري متعدد اللغات والمعاينة المباشرة',
      es: 'Borrador: Guía de flujo editorial multilingüe y vista previa',
      pt: 'Rascunho: Guia de fluxo editorial multilíngue e prévia ao vivo',
      zh: '草稿：多语言编辑工作流与实时预览指南',
      ja: '下書き：多言語編集ワークフローとライブプレビュー',
      de: 'Entwurf: Mehrsprachiger Redaktions-Workflow & Live-Vorschau',
    },
    bodies: {
      en: '<p>Draft articles across 8 languages in a single unified editor, review live SEO scores, and inspect draft previews before publishing to your frontend or headless API.</p><blockquote>Keep your admin interface in your preferred language while publishing in any combination of locales.</blockquote><p>See live multi-locale layouts in the <a href="/en/c/portfolio">Portfolio showcase</a>.</p>',
      fr: '<p>Rédigez vos brouillons dans 8 langues au sein d’un seul éditeur, vérifiez votre score SEO en direct et contrôlez l’aperçu avant de publier sur votre site ou votre API headless.</p><blockquote>Gardez votre interface d’administration dans votre langue préférée tout en publiant dans les langues de votre choix.</blockquote><p>Consultez des exemples dans le <a href="/fr/c/portfolio">Portfolio</a>.</p>',
      ar: '<p>اكتب مسوداتك بثماني لغات داخل محرر واحد، وتابع نقاط تحسين محركات البحث مباشرة، وراجع المعاينة قبل النشر على واجهتك أو عبر واجهة البرمجة.</p><blockquote>احتفظ بلوحة التحكم بلغتك المفضلة مع حرية النشر بأي مجموعة من اللغات.</blockquote><p>اطّلع على الأمثلة في <a href="/ar/c/portfolio">معرض الأعمال</a>.</p>',
      es: '<p>Redacta borradores en 8 idiomas desde un editor unificado, revisa la puntuación SEO en vivo y comprueba la vista previa antes de publicar en tu frontend o API headless.</p><blockquote>Mantén el panel de administración en tu idioma preferido mientras publicas en los idiomas que necesites.</blockquote><p>Mira ejemplos publicados en el <a href="/es/c/portfolio">Portfolio</a>.</p>',
      pt: '<p>Escreva rascunhos em 8 idiomas em um único editor, acompanhe a pontuação de SEO ao vivo e valide a prévia antes de publicar no seu frontend ou na API headless.</p><blockquote>Mantenha o painel administrativo no seu idioma preferido enquanto publica em qualquer combinação de idiomas.</blockquote><p>Veja projetos de exemplo no <a href="/pt/c/portfolio">Portfólio</a>.</p>',
      zh: '<p>在统一编辑器中编写 8 种语言的草稿，实时查看 SEO 评分，并在发布到前端站点或 Headless API 之前检查实时预览效果。</p><blockquote>管理后台可保持您习惯的语言，同时灵活发布任意语言组合的内容。</blockquote><p>前往 <a href="/zh/c/portfolio">作品集</a> 查看更多实例。</p>',
      ja: '<p>統合エディタで 8 言語の下書きを作成し、リアルタイムの SEO スコアを確認しながら、フロントエンドやヘッドレス API への公開前にライブプレビューを検証できます。</p><blockquote>管理画面はお好みの言語のまま、任意の言語構成でコンテンツを公開できます。</blockquote><p>公開事例は<a href="/ja/c/portfolio">ポートフォリオ</a>をご覧ください。</p>',
      de: '<p>Verfassen Sie Entwürfe in 8 Sprachen in einem einheitlichen Editor, prüfen Sie den Live-SEO-Score und kontrollieren Sie die Vorschau vor der Veröffentlichung im Frontend oder per Headless-API.</p><blockquote>Nutzen Sie das Admin-Panel in Ihrer bevorzugten Sprache und veröffentlichen Sie Inhalte in jeder gewünschten Sprachkombination.</blockquote><p>Mehr Beispiele finden Sie im <a href="/de/c/portfolio">Portfolio</a>.</p>',
    },
    kw: 'Vyplo',
  },
];

const STARTER_PAGES = [
  {
    slug: 'about-vyplo',
    titles: {
      en: 'About Vyplo', fr: 'À propos de Vyplo', ar: 'عن Vyplo', es: 'Acerca de Vyplo',
      pt: 'Sobre o Vyplo', zh: '关于 Vyplo', ja: 'Vyplo について', de: 'Über Vyplo',
    },
    bodies: {
      en: '<p>Welcome to your Vyplo Edge and AI-Native CMS workspace. Vyplo runs with zero runtime npm dependencies on Cloudflare Workers and Node.js 22+, giving you full ownership of your frontend, database, and APIs.</p><p>Connect any frontend stack with <code>/embed.js</code>, REST API v1, or <code>POST /mcp</code>, and customize this page anytime from the Admin dashboard.</p>',
      fr: '<p>Bienvenue dans votre espace Vyplo, le CMS Edge natif pour l’IA. Vyplo fonctionne sans aucune dépendance npm à l’exécution sur Cloudflare Workers et Node.js 22+, tout en vous laissant la pleine maîtrise de votre frontend, de votre base de données et de vos API.</p><p>Connectez n’importe quel frontend via <code>/embed.js</code>, l’API REST v1 ou <code>POST /mcp</code>, et modifiez cette page à tout moment depuis le tableau de bord.</p>',
      ar: '<p>مرحباً بك في مساحة عمل Vyplo، نظام إدارة المحتوى السريع المصمم للحافة والذكاء الاصطناعي. يعمل Vyplo بدون أي تبعيات npm وقت التشغيل على Cloudflare Workers و Node.js 22+ مع تحكم كامل في الواجهة الأمامية وقاعدة البيانات وواجهات البرمجة.</p><p>اربط أي واجهة أمامية عبر <code>/embed.js</code> أو واجهة REST API v1 أو <code>POST /mcp</code>، ويمكنك تعديل هذه الصفحة في أي وقت من لوحة التحكم.</p>',
      es: '<p>Bienvenido a tu espacio de trabajo Vyplo, el CMS Edge nativo para IA. Vyplo funciona sin dependencias npm en tiempo de ejecución en Cloudflare Workers y Node.js 22+, ofreciéndote control total sobre tu frontend, base de datos y APIs.</p><p>Conecta cualquier frontend con <code>/embed.js</code>, REST API v1 o <code>POST /mcp</code>, y edita esta página cuando quieras desde el panel de administración.</p>',
      pt: '<p>Bem-vindo ao seu espaço de trabalho Vyplo, o CMS Edge nativo para IA. O Vyplo roda com zero dependências npm em execução no Cloudflare Workers e no Node.js 22+, garantindo controle total sobre seu frontend, banco de dados e APIs.</p><p>Conecte qualquer frontend com <code>/embed.js</code>, REST API v1 ou <code>POST /mcp</code>, e personalize esta página a qualquer momento no painel administrativo.</p>',
      zh: '<p>欢迎使用 Vyplo 边缘与 AI 原生内容管理系统。Vyplo 以零运行时 npm 依赖运行于 Cloudflare Workers 与 Node.js 22+，让您完全掌控前端代码、数据库与 API。</p><p>您可以通过 <code>/embed.js</code>、REST API v1 或 <code>POST /mcp</code> 接入任意前端技术栈，并随时在管理后台编辑此页面。</p>',
      ja: '<p>エッジと AI ネイティブ設計の CMS、Vyplo ワークスペースへようこそ。Vyplo は Cloudflare Workers と Node.js 22+ 上で実行時の npm 依存関係ゼロで動作し、フロントエンド、データベース、API を完全に自社管理できます。</p><p><code>/embed.js</code>、REST API v1、または <code>POST /mcp</code> で任意のフロントエンドを接続でき、このページは管理画面からいつでも編集できます。</p>',
      de: '<p>Willkommen in Ihrem Vyplo-Workspace, dem Edge- und KI-nativen CMS. Vyplo läuft ohne Laufzeit-Abhängigkeiten aus npm auf Cloudflare Workers und Node.js 22+ und lässt Ihnen die volle Kontrolle über Frontend, Datenbank und APIs.</p><p>Verbinden Sie jeden Frontend-Stack über <code>/embed.js</code>, die REST API v1 oder <code>POST /mcp</code> und passen Sie diese Seite jederzeit im Admin-Dashboard an.</p>',
    },
  },
  {
    slug: 'meet-vylolo',
    titles: {
      en: 'Meet Vylolo', fr: 'Rencontrer Vylolo', ar: 'تعرّف على Vylolo', es: 'Conoce a Vylolo',
      pt: 'Conheça o Vylolo', zh: '认识 Vylolo', ja: 'Vylolo を紹介', de: 'Vylolo kennenlernen',
    },
    bodies: {
      en: '<p>Vylolo is the official emerald-gilled axolotl mascot of Vyplo, guiding developers and editors through onboarding, 8-language tutorials, and AI-assisted workflows.</p><p>You can replace or remove this starter page anytime from the Pages section of your Vyplo Admin dashboard.</p>',
      fr: '<p>Vylolo est la mascotte officielle de Vyplo, un axolotl aux branchies émeraude qui accompagne les développeurs et les équipes éditoriales dans la prise en main, les guides en 8 langues et les flux assistés par IA.</p><p>Vous pouvez modifier ou supprimer cette page de démarrage à tout moment depuis la section Pages de votre tableau de bord Vyplo.</p>',
      ar: '<p>Vylolo هي التميمة الرسمية لنظام Vyplo، ترافق المطورين والمحررين خلال خطوات البدء السريع والأدلة متعددة اللغات وسير العمل المدعوم بالذكاء الاصطناعي.</p><p>يمكنك تعديل هذه الصفحة الترحيبية أو حذفها في أي وقت من قسم الصفحات في لوحة تحكم Vyplo.</p>',
      es: '<p>Vylolo es la mascota oficial de Vyplo, un ajolote esmeralda que acompaña a desarrolladores y editores en la configuración inicial, las guías en 8 idiomas y los flujos con IA.</p><p>Puedes editar o eliminar esta página inicial en cualquier momento desde la sección Páginas de tu panel de administración.</p>',
      pt: '<p>Vylolo é o mascote oficial do Vyplo, um axolote esmeralda que acompanha desenvolvedores e editores na configuração inicial, nos guias em 8 idiomas e nos fluxos com IA.</p><p>Você pode editar ou remover esta página inicial a qualquer momento na seção Páginas do painel administrativo do Vyplo.</p>',
      zh: '<p>Vylolo 是 Vyplo 的官方翡翠蝾螈吉祥物，陪伴开发者与内容编辑完成快速上手、8 种语言教程以及 AI 协作工作流。</p><p>您可以随时在 Vyplo 管理后台的“页面”栏目中编辑或删除此示例页面。</p>',
      ja: '<p>Vylolo は Vyplo の公式エメラルドアホロートル・マスコットで、開発者や編集者の初期設定、8 言語ガイド、AI 連携ワークフローをサポートします。</p><p>このスターターページは、Vyplo 管理画面の「ページ」セクションからいつでも編集または削除できます。</p>',
      de: '<p>Vylolo ist das offizielle Smaragd-Axolotl-Maskottchen von Vyplo und begleitet Entwickler sowie Redaktionen beim Einstieg, bei 8-sprachigen Leitfäden und bei KI-gestützten Workflows.</p><p>Sie können diese Startseite jederzeit im Bereich Seiten Ihres Vyplo-Dashboards bearbeiten oder entfernen.</p>',
    },
  },
];

const MENU_LABELS = {
  en: { home: 'Home', eng: 'Engineering', ai: 'AI & MCP', portfolio: 'Portfolio', about: 'About', vylolo: 'Meet Vylolo' },
  fr: { home: 'Accueil', eng: 'Ingénierie', ai: 'IA & MCP', portfolio: 'Portfolio', about: 'À propos', vylolo: 'Vylolo' },
  ar: { home: 'الرئيسية', eng: 'الهندسة', ai: 'الذكاء الاصطناعي', portfolio: 'معرض الأعمال', about: 'عن Vyplo', vylolo: 'Vylolo' },
  es: { home: 'Inicio', eng: 'Ingeniería', ai: 'IA y MCP', portfolio: 'Portfolio', about: 'Acerca de', vylolo: 'Vylolo' },
  pt: { home: 'Início', eng: 'Engenharia', ai: 'IA & MCP', portfolio: 'Portfólio', about: 'Sobre', vylolo: 'Vylolo' },
  zh: { home: '首页', eng: '工程架构', ai: 'AI 与 MCP', portfolio: '作品集', about: '关于', vylolo: 'Vylolo' },
  ja: { home: 'ホーム', eng: 'エンジニアリング', ai: 'AI と MCP', portfolio: 'ポートフォリオ', about: '概要', vylolo: 'Vylolo' },
  de: { home: 'Start', eng: 'Engineering', ai: 'KI & MCP', portfolio: 'Portfolio', about: 'Über uns', vylolo: 'Vylolo' },
};

export async function runPortableStarterSeed(ctx, { authorId = null } = {}) {
  // 1. Portfolio Custom Content Type + 4 items
  let ct = await ctx.db.first('SELECT id FROM content_types WHERE slug = ?', [PORTFOLIO_SCHEMA.slug]);
  if (!ct) {
    const ins = await ctx.db.run(
      `INSERT INTO content_types (slug, name, singular_name, description, fields_json, public_archive)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [PORTFOLIO_SCHEMA.slug, PORTFOLIO_SCHEMA.name, PORTFOLIO_SCHEMA.singular_name, PORTFOLIO_SCHEMA.description, JSON.stringify(PORTFOLIO_SCHEMA.fields), 1]
    );
    ct = { id: ins.lastRowId };
  }
  for (const it of PORTFOLIO_ITEMS) {
    const exists = await ctx.db.first('SELECT id FROM collection_items WHERE type_id = ? AND slug = ?', [ct.id, it.slug]);
    if (!exists) {
      await ctx.db.run(
        `INSERT INTO collection_items (type_id, slug, title, status, data_json, author_id, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [ct.id, it.slug, it.title, it.status, JSON.stringify(it.data), authorId, it.status === 'published' ? formatDateOffset(it.daysOffset, 10) : null]
      );
    }
  }

  // 2. Categories & Tags (8 languages)
  const catIds = new Map();
  for (const c of CATEGORIES) {
    const ex = await ctx.db.first("SELECT t.id FROM terms t JOIN term_translations tt ON tt.term_id = t.id WHERE t.taxonomy = 'category' AND tt.lang = 'en' AND tt.slug = ?", [c.slug]);
    let tid = ex?.id;
    if (!tid) {
      const ins = await ctx.db.run("INSERT INTO terms (taxonomy, post_count) VALUES ('category', 0)");
      tid = ins.lastRowId;
    }
    catIds.set(c.slug, tid);
    for (const l of ALL_LANGS) {
      const has = await ctx.db.first('SELECT id FROM term_translations WHERE term_id = ? AND lang = ?', [tid, l]);
      if (!has) {
        await ctx.db.run('INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)', [tid, l, c.slug, c.names[l] || c.names.en, '']);
      }
    }
  }

  const tagIds = new Map();
  for (const tg of TAGS) {
    const ex = await ctx.db.first("SELECT t.id FROM terms t JOIN term_translations tt ON tt.term_id = t.id WHERE t.taxonomy = 'tag' AND tt.lang = 'en' AND tt.slug = ?", [tg.slug]);
    let tid = ex?.id;
    if (!tid) {
      const ins = await ctx.db.run("INSERT INTO terms (taxonomy, post_count) VALUES ('tag', 0)");
      tid = ins.lastRowId;
    }
    tagIds.set(tg.slug, tid);
    for (const l of ALL_LANGS) {
      const has = await ctx.db.first('SELECT id FROM term_translations WHERE term_id = ? AND lang = ?', [tid, l]);
      if (!has) {
        await ctx.db.run('INSERT INTO term_translations (term_id, lang, slug, name, description) VALUES (?, ?, ?, ?, ?)', [tid, l, tg.slug, tg.names[l] || tg.names.en, '']);
      }
    }
  }

  // 3. 3 Starter Articles across 8 Languages
  let firstPubPostId = null;
  for (const p of STARTER_POSTS) {
    const ex = await ctx.db.first("SELECT c.id FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE c.post_type = 'post' AND ct.lang = 'en' AND ct.slug = ?", [p.key]);
    let cid = ex?.id;
    if (!cid) {
      const ins = await ctx.db.run(
        `INSERT INTO content (post_type, status, is_pillar, author_id, published_at) VALUES ('post', ?, ?, ?, ?)`,
        [p.status, p.isPillar, authorId, p.status === 'published' ? formatDateOffset(p.daysOffset, 10) : null]
      );
      cid = ins.lastRowId;
    }
    if (!firstPubPostId && p.status === 'published') firstPubPostId = cid;
    for (const l of ALL_LANGS) {
      const has = await ctx.db.first('SELECT id FROM content_translations WHERE content_id = ? AND lang = ?', [cid, l]);
      if (!has) {
        const title = p.titles[l] || p.titles.en;
        const localizedBody = (p.bodies && (p.bodies[l] || p.bodies.en)) || '';
        const body = sanitizeHtml(`<h2>${title}</h2>${localizedBody}`);
        const plain = stripHtmlToText(body);
        await ctx.db.run(
          `INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text, seo_title, seo_description, focus_keyword)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [cid, l, p.key, title, plain.slice(0, 155), body, plain, title.slice(0, 68), plain.slice(0, 155), p.kw]
        );
      }
    }
    const cTid = catIds.get(p.cat);
    if (cTid) await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [cid, cTid]);
    for (const ts of p.tags) {
      const tTid = tagIds.get(ts);
      if (tTid) await ctx.db.run('INSERT OR IGNORE INTO content_terms (content_id, term_id) VALUES (?, ?)', [cid, tTid]);
    }
  }
  await ctx.db.run("UPDATE terms SET post_count = (SELECT COUNT(*) FROM content_terms ctr JOIN content c ON c.id = ctr.content_id WHERE ctr.term_id = terms.id AND c.status != 'trash')");

  // 4. 2 Starter Pages across 8 Languages
  for (const pg of STARTER_PAGES) {
    const ex = await ctx.db.first("SELECT c.id FROM content c JOIN content_translations ct ON ct.content_id = c.id WHERE c.post_type = 'page' AND ct.lang = 'en' AND ct.slug = ?", [pg.slug]);
    let pid = ex?.id;
    if (!pid) {
      const ins = await ctx.db.run("INSERT INTO content (post_type, status, author_id, published_at) VALUES ('page', 'published', ?, ?)", [authorId, formatDateOffset(-8, 9)]);
      pid = ins.lastRowId;
    }
    for (const l of ALL_LANGS) {
      const has = await ctx.db.first('SELECT id FROM content_translations WHERE content_id = ? AND lang = ?', [pid, l]);
      if (!has) {
        const title = pg.titles[l] || pg.titles.en;
        const localizedBody = (pg.bodies && (pg.bodies[l] || pg.bodies.en)) || '';
        const body = sanitizeHtml(`<h2>${title}</h2>${localizedBody}`);
        const plain = stripHtmlToText(body);
        await ctx.db.run(
          `INSERT INTO content_translations (content_id, lang, slug, title, summary, body_html, body_text, seo_title, seo_description, focus_keyword)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [pid, l, pg.slug, title, plain, body, plain, title.slice(0, 68), plain, 'Vyplo']
        );
      }
    }
  }

  // 5. Menus across 8 Languages + Footer Widgets + Vylolo Byline + Starter Comment
  for (const l of ALL_LANGS) {
    const ml = MENU_LABELS[l] || MENU_LABELS.en;
    const primary = [
      { label: ml.home, url: `/${l}/`, target: '' },
      { label: ml.eng, url: `/${l}/category/engineering`, target: '' },
      { label: ml.ai, url: `/${l}/category/ai-mcp`, target: '' },
      { label: ml.portfolio, url: `/${l}/c/portfolio`, target: '' },
      { label: ml.about, url: `/${l}/about-vyplo`, target: '' },
    ];
    const footer = [
      { label: ml.about, url: `/${l}/about-vyplo`, target: '' },
      { label: ml.vylolo, url: `/${l}/meet-vylolo`, target: '' },
      { label: ml.portfolio, url: `/${l}/c/portfolio`, target: '' },
    ];
    for (const [loc, items] of [['primary', primary], ['footer', footer]]) {
      await ctx.db.run(
        `INSERT INTO menus (location, lang, items_json, updated_at) VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(location, lang) DO UPDATE SET items_json = CASE WHEN menus.items_json = '[]' THEN excluded.items_json ELSE menus.items_json END`,
        [loc, l, JSON.stringify(items)]
      );
    }
  }

  await ctx.db.run(
    `UPDATE widget_areas SET widgets_json = ?, updated_at = datetime('now') WHERE slug = 'footer'`,
    [
      JSON.stringify([
        { id: 'w_about', type: 'content', title: 'About Vyplo', content: '<p>Zero-dependency Edge &amp; AI-Native CMS for Cloudflare Workers and Node.js 22+.</p>' },
        { id: 'w_fmenu', type: 'menu', title: 'Quick Links', location: 'footer' },
      ]),
    ]
  );

  const vyloloByl = await ctx.db.first("SELECT id FROM bylines WHERE slug = 'vylolo-companion'");
  if (!vyloloByl) {
    await ctx.db.run(
      `INSERT INTO bylines (slug, name, byline_type, bio, website, avatar_url)
       VALUES ('vylolo-companion', 'Vylolo Companion', 'unlinked', 'Official emerald-gilled axolotl mascot curating tutorials and 8-language docs.', 'https://vyplo.dev/vylolo', '/assets/vylolo/vylolo-wave.webp')`
    );
  }

  if (firstPubPostId) {
    const hasComments = await ctx.db.first('SELECT COUNT(*) AS c FROM comments');
    if (Number(hasComments?.c || 0) === 0) {
      await ctx.db.run(
        `INSERT INTO comments (content_id, author_name, author_email, body, status)
         VALUES (?, 'Alex Rivera', 'alex@example.com', 'Awesome zero-dependency Edge CMS setup with Arabic RTL!', 'approved')`,
        [firstPubPostId]
      );
    }
  }

  const sc = (await getSetting(ctx, 'site_config')) || {};
  if (!sc.social_links) {
    await setSetting(ctx, 'site_config', {
      ...sc,
      languages: ALL_LANGS,
      social_links: {
        github: 'https://github.com/vyplocms/vyplo',
        twitter: 'https://x.com/vyplocms',
        website: 'https://vyplo.dev',
      },
    });
  }
}
