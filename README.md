<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/vyplocms/vyplo/main/public/assets/logo.svg">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/vyplocms/vyplo/main/public/assets/logo-light.svg">
    <img src="https://raw.githubusercontent.com/vyplocms/vyplo/main/public/assets/logo-light.svg" alt="Vyplo" width="320">
  </picture>
</p>

<h1 align="center">Vyplo</h1>

<p align="center"><strong>The Zero-Dependency Edge &amp; AI-Native CMS</strong></p>

[![CI](https://github.com/vyplocms/vyplo/actions/workflows/ci.yml/badge.svg)](https://github.com/vyplocms/vyplo/actions/workflows/ci.yml)
[![FSL-1.1-MIT · Fully open source in 2 years](https://img.shields.io/badge/FSL--1.1--MIT%20%C2%B7%20Fully%20open%20source%20in%202%20years-10b981.svg)](./LICENSE)
[![Runtime Dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-10b981.svg)](https://github.com/vyplocms/vyplo/blob/main/package.json)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1%20%2B%20R2-f38020.svg)](https://vyplo.dev)
[![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B%20%28node%3Asqlite%29-339933.svg)](https://vyplo.dev)

Vyplo is a portable, **Fair Source** CMS built in **100% Vanilla JavaScript (ES Modules)** with **0 runtime npm dependencies**. It runs identically on **Cloudflare Workers (D1 + R2 + Workers AI)** and **Node.js 22.13+ / Docker / VPS (`node:sqlite` + local disk)**, and ships with a native **Headless REST API v1**, **OpenAPI 3.1**, **Remote MCP Server (`/mcp`)**, and a universal **`/embed.js`** drop-in script.

- Website: [vyplo.dev](https://vyplo.dev) | Live Demo: [try.vyplo.dev](https://try.vyplo.dev) | Documentation: [vyplo.dev/docs](https://vyplo.dev/docs) | [npm](https://www.npmjs.com/package/vyplo)
- Community & Updates: [X (@vyplocms)](https://x.com/vyplocms) | [YouTube (@vyplocms)](https://www.youtube.com/@vyplocms) | [contact@vyplo.dev](mailto:contact@vyplo.dev)

---

## Why Vyplo?

- **0 Runtime Dependencies:** Pure Vanilla ES Modules with zero `dependencies` in `package.json`, a lean Edge Worker bundle, sub-5ms Worker isolate startup (on Cloudflare Workers), and minimal supply-chain surface.
- **Dual-Runtime & 3-Mode Architecture:** The same core codebase runs on Cloudflare Workers (`D1 + R2 + Workers AI`) or any Node.js 22.13+ VPS / Docker container (`node:sqlite` + local disk) across 3 site modes: `fullstack` (built-in SSR), `static_host` (zero-config `./frontend/` hosting with SSR `<head>` SEO overlay), and `headless` (pure API/MCP backend).
- **11 Real-World Validated Frontend & Migration Stacks:** Proven end-to-end with `npx vyplo connect`, `npx vyplo import`, and `npx vyplo verify` across **Static HTML**, **WordPress Classic**, **WordPress + Elementor**, **Astro 5**, **Static HTML + Static Blog**, **React + Vite**, **Next.js App Router**, **Nuxt 4 / Vue**, **Laravel + Blade**, **SvelteKit**, and **Angular 22 SSR**.
- **AI & Agent-Native:** Built-in Remote **MCP Server (`/mcp`)** with **14 native MCP tools**, **4 MCP prompts** (`vyplo_wire_frontend`, `vyplo_audit_seo`, `vyplo_create_collection_page`, `vyplo_post_migration_check` via `prompts/list` and `prompts/get`), and an **80 KB UTF-8 response budget** for Antigravity, OpenAI Codex, VS Code, Claude Code, Cursor, and Windsurf. Also exposes dynamic **`/llms.txt` and `/vyplo-connect.md`** for web LLM chats (ChatGPT, Gemini, Claude, DeepSeek) and app builders (Lovable, Bolt.new, ChanTan Studio, v0, Replit, Base44), **OpenAPI 3.1** (`/api/v1/openapi.json`), and **12 built-in AI providers**.
- **10 SEO & GEO Modules:** Toggleable SEO & GEO suite covering AI-crawler GEO/llms.txt feeds (`geo_llms`), IndexNow instant indexing (`indexnow`), JSON-LD schema graph (`schema`), 301/302/410/451 redirects (`redirects`), 404 monitor (`monitor_404`), localized XML sitemaps (`sitemaps`), image SEO alt/title helpers (`image_seo`), internal/external link counter (`link_counter`), LocalBusiness & Organization SEO (`local_seo`), and Edge Cache/Security/X-Robots headers (`edge_headers`).
- **Multilingual & RTL-First (8 Native Languages):** Full Admin Dashboard i18n (**English, Français, العربية RTL, Español, Português (BR), 简体中文, 日本語, Deutsch**) with logical-CSS RTL/LTR mirroring, independent UI vs. content languages, localized sitemaps, and AI translation.
- **Universal `<script>` Embed (`/embed.js`, ~24 KB gzip / 93 KB raw):** Zero-dependency drop-in that hydrates any site with `data-vyplo="slug:field"` single blocks, `data-vyplo-list="posts|pages"` native `<template>` lists, Custom Collections, Dynamic Forms + Turnstile, and an 8-language Click-to-Edit Admin Bar for authenticated admins.
- **Hardened Security:** Strict whitelist tokenizer HTML sanitizer (anti-XSS), PBKDF2-SHA256 passwords, `HttpOnly` sessions, Passkeys & 2FA TOTP, `vy_...` Bearer API tokens, HMAC-SHA256 webhooks (`X-Vyplo-Signature`), SSRF-hardened media ingestion, and customizable secret admin login URL (`Users & System -> Settings & SEO -> SEO & Security -> Secret Admin Login Path (Security++)`).

---

## 30-Second Quick Start

### Option 1: Node.js 22.13+ (Instant Sandbox or Local / VPS)

Explore the hosted live demo at [try.vyplo.dev](https://try.vyplo.dev), or launch a pre-seeded isolated local sandbox in one command (`DEMO_MODE=1`, 1-click login at `http://localhost:8787/demo`):

```bash
npx vyplo demo
```

Or initialize and start a persistent local or VPS instance (`node:sqlite` + local disk):

```bash
npx vyplo init
npx vyplo start
```

Open `http://localhost:8787/admin/setup` to create your first admin account.

### Option 2: Attach Vyplo to Any Existing Frontend (11 Validated Stacks)

```bash
# Auto-detect framework, wire proxy + SDK + /embed.js Admin Bar + MCP configs
npx vyplo connect . --url http://localhost:8787

# Read-only workspace, proxy, Admin Bar, SQLite & MCP health diagnostics
npx vyplo doctor .

# Post-migration SEO & diff audit (301 redirects, meta tags, JSON-LD, images)
npx vyplo verify --url http://localhost:8787
```

### Option 3: Deploy with Docker

[![Deploy with Docker](https://img.shields.io/badge/Deploy%20with-Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://github.com/vyplocms/vyplo/blob/main/docker-compose.yml)

```bash
git clone https://github.com/vyplocms/vyplo.git
cd vyplo
npx vyplo init
docker compose up -d --build
```

SQLite data is persisted in `vyplo_data` (`/app/.local-data`) and media in `vyplo_storage` (`/app/storage`).

### Option 4: Deploy to Cloudflare Workers

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/vyplocms/vyplo)

```bash
git clone https://github.com/vyplocms/vyplo.git
cd vyplo
npm install
npx wrangler login
npm run deploy:cf
# Or run directly: node bin/cli.js deploy:cf
```

---

## CLI Reference

| Command | Purpose |
| --- | --- |
| `vyplo init [dir]` | Interactive setup wizard (`.env`, SQLite DB, migrations, AI agent MCP configs) |
| `vyplo start` | Start standalone Node.js 22.13+ server (`node:sqlite` + `./storage`) |
| `vyplo demo [--port 8787]` | Launch instant isolated local sandbox with `DEMO_MODE=1` and 1-click login |
| `vyplo connect [dir]` | Wire Vyplo into an existing frontend across 11 validated stacks (proxy, SDK, Admin Bar, MCP) |
| `vyplo doctor [dir]` | Read-only health diagnostics (Node, `.env`, proxy, Admin Bar, SQLite, MCP) |
| `vyplo verify [manifest]` | Post-migration SEO & diff auditor (301 redirects, meta tags, JSON-LD, same-origin images) |
| `vyplo import <source>` | Zero-SEO-Loss importer (WordPress SQL/WXR, MD/MDX, JSON, NDJSON, CSV, SQLite) |
| `vyplo types` | Generate TypeScript definitions (`vyplo.d.ts`) from a live Vyplo instance |
| `vyplo schema <pull\|push>` | Pull or push Custom Collections schema JSON for Git versioning |
| `vyplo deploy:cf` | Provision Cloudflare D1 + R2, run remote migrations, and deploy Worker (in cloned repo: `npm run deploy:cf` or `node bin/cli.js deploy:cf`) |
| `vyplo reset-password <user> <pw>` | Emergency local admin password reset (revokes active sessions & tokens) |
| `vyplo --version` | Print installed Vyplo CLI version |

---

## Connect Any Frontend in 2 Minutes

### 1. Universal Script Tag (`/embed.js`, ~24 KB gzip / 93 KB raw, 0 deps)

Works across **Static HTML**, **WordPress Classic**, **WordPress + Elementor**, **Astro 5**, **Static HTML + Static Blog**, **React + Vite**, **Next.js App Router**, **Nuxt 4 / Vue**, **Laravel + Blade**, **SvelteKit**, **Angular 22 SSR**, plus **Lovable**, **Bolt.new**, and **ChanTan Studio**:

```html
<!-- Single block -->
<h1 data-vyplo="hello-world:title">Loading...</h1>
<div data-vyplo="hello-world:body_html"></div>
<img data-vyplo="hello-world:featured_image" alt="">

<!-- Dynamic post list via native HTML <template> -->
<div data-vyplo-list="posts" data-vyplo-limit="6">
  <template>
    <article>
      <h3 data-vyplo-field="title"></h3>
      <p data-vyplo-field="summary"></p>
      <a data-vyplo-field="url">Read more</a>
    </article>
  </template>
</div>

<script src="https://cms.yourdomain.com/embed.js" data-vyplo-site="https://cms.yourdomain.com" defer></script>
```

### 2. Instant AI Chat & Vibe-Coding Context

Paste your live `https://cms.yourdomain.com/vyplo-connect.md` (or copy the 1-click **Universal AI Chat Prompt** in `/admin/connectors?tab=snippets`) into ChatGPT, Gemini, Claude, DeepSeek, Lovable, Bolt.new, ChanTan Studio, or v0.

### 3. Headless REST API v1

```js
const res = await fetch('https://cms.yourdomain.com/api/v1/posts?lang=en&limit=10');
const { data } = await res.json();
```

### 4. Native MCP Server: 14 Tools + 4 Prompts (Antigravity, Codex, VS Code, Cursor, Claude Code, Windsurf)

```json
{
  "mcpServers": {
    "vyplo": {
      "url": "https://cms.yourdomain.com/mcp",
      "headers": {
        "Authorization": "Bearer vy_YOUR_API_TOKEN"
      }
    }
  }
}
```

- **14 Tools (`tools/list`, `tools/call`):** `vyplo_list_posts`, `vyplo_get_post`, `vyplo_create_post`, `vyplo_update_post`, `vyplo_delete_post`, `vyplo_list_pages`, `vyplo_get_page`, `vyplo_create_page`, `vyplo_update_page`, `vyplo_list_media`, `vyplo_upload_media_url`, `vyplo_get_settings`, `vyplo_update_settings`, `vyplo_get_integration_guide`.
- **4 Prompts (`prompts/list`, `prompts/get`):** `vyplo_wire_frontend`, `vyplo_audit_seo`, `vyplo_create_collection_page`, `vyplo_post_migration_check`.
- **80 KB UTF-8 Context Budget:** Large list responses are automatically bounded to 80 KB UTF-8 with safe pagination hints so AI coding agents never overflow context windows.
- **Antigravity Quick Setup:** Paste your `/mcp` URL and `vy_` Bearer token directly in an Antigravity chat and ask the agent to add Vyplo to `mcp_config.json` (or `.agents/mcp_config.json`), or ask Antigravity for its local `mcp_config.json` path (Antigravity uses `"serverUrl"` instead of `"url"`, then start a new conversation or refresh **Plugins -> Installed -> MCP Servers**).

---

## Documentation & Governance

- Full technical reference: [vyplo.dev/docs](https://vyplo.dev/docs)
- Production hosting & AI builders playbook: [docs/DEPLOY_AND_AI_BUILDERS.md](./docs/DEPLOY_AND_AI_BUILDERS.md)
- AI coding agent playbook: [AGENTS.md](./AGENTS.md)
- Product constitution & scope boundaries: [IDENTITY.md](./IDENTITY.md)
- Trademark & Vylolo mascot policy: [TRADEMARK.md](./TRADEMARK.md)
- Contributing guide: [CONTRIBUTING.md](./CONTRIBUTING.md) | Changelog: [CHANGELOG.md](./CHANGELOG.md)
- Security policy: [SECURITY.md](./SECURITY.md) | Code of Conduct: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)

---

## License

Vyplo is Fair Source today and becomes fully open source under the MIT license after two years. The SDKs, connectors, CLI and embed.js are already open source under MIT from day one. We chose this model to give this independent project time to grow, without a much larger company taking its core to launch a competing service before it has found its place.

- **CMS Core (`FSL-1.1-MIT`, converts to `MIT` 2 years after each release):** Covers software files in the CMS repository: `src/` (core, adapters, themes, and server entrypoints, **except** `src/client/headless-runtime.js`), `public/` (admin/editor/core assets and `_headers`, **except** `public/assets/embed.js` and **except** Vyplo brand/mascot assets carved out in `TRADEMARK.md`), `migrations/`, `wrangler.jsonc`, `Dockerfile`, `docker-compose.yml`, `tests/`, and repository configs/docs. See [LICENSE](./LICENSE).
- **SDKs, Client Connectors, CLI & `embed.js` (`MIT` from day one):** Covers `src/client/headless-runtime.js` (`vyplo/client` universal SDK), `public/assets/embed.js`, `bin/` (`cli.js`, `cli-ui.mjs`, `connect.mjs`, `doctor.mjs`, `local-import.mjs`, `verify.mjs`), and all client SDKs (`vyplo.ts`/`vyplo-client.js`/`VyploClient.php`), framework proxy helpers, `vyplo.d.ts`, and starter snippets generated by `npx vyplo connect` or `npx vyplo types`. See [LICENSE-MIT](./LICENSE-MIT).
- **Brand Marks & Vylolo Mascot (`TRADEMARK.md` - All Rights Reserved, Never Open Source):**
  - **Vyplo Name, Logo & Icon:** Normal use is welcomed for self-hosted installations, agency client sites, tutorials, integrations, and `"Powered by Vyplo"` attributions. Using the Vyplo name or logo to brand a competing cloud/SaaS/multi-tenant service or implying a third-party service is the official hosted or Vyplo-approved service is prohibited without written permission.
  - **Vylolo Mascot (`public/assets/mascot.*`, `public/assets/brand/mascot.svg`, `public/assets/vylolo/*`, `site/assets/vylolo/**`):** Permanent commercial brand asset of Yassine AMRANY (Vyplo). Vylolo is **NOT** under `FSL-1.1-MIT` or `MIT` and **does NOT convert to `MIT`** after 2 years. Display as shipped in Vyplo and **online** use of official Vylolo digital stickers/GIFs in chats/social media are welcome; **any physical printing** (stickers, apparel, plushies, merch), separate redistribution, or derivative works require written permission. See [TRADEMARK.md](./TRADEMARK.md).
- **Commercial Boundary (during the 2-year `FSL-1.1-MIT` window):**
  - **Self-hosting for personal or internal company websites:** Allowed (free, unlimited).
  - **Dedicated client websites built by an agency:** Allowed (professional services for a dedicated client deployment).
  - **Automated or self-service hosting for multiple clients:** Prohibited during the 2-year `FSL-1.1-MIT` window (even with an isolated instance per customer); competing cloud/SaaS offerings and white-labeling require a separate **commercial or OEM license** (see [TRADEMARK.md](./TRADEMARK.md)).
- **Copyright, Ownership & Commercial Inquiries:** Copyright (c) 2026 **Yassine AMRANY (Vyplo)**. Contributions are governed by [CLA.md](./CLA.md) (rights granted to Yassine AMRANY (Vyplo)). For commercial or OEM white-label licensing inquiries, contact [contact@vyplo.dev](mailto:contact@vyplo.dev).
- **Third-Party Trademarks:** All third-party product names, logos, and trademarks mentioned in integrations or documentation belong to their respective owners and do not imply endorsement or affiliation.
