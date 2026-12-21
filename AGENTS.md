# Vyplo: AI Agent Integration Guide & Universal Rules

## Part 1: Connect Any Frontend to Vyplo in 2 Minutes (Cursor, Claude Code, Lovable, Bolt)

Vyplo ([vyplo.dev](https://vyplo.dev)) is a **Zero-Dependency Edge & AI-Native CMS** (Fair Source Core `FSL-1.1-MIT`, converts to MIT after 2 years + `MIT` connectors, CLI, and `/embed.js`) running identically on **Cloudflare Workers (`D1 + R2 + Workers AI`)** and **Node.js 22.13+ (`node:sqlite` + local disk)**. It supports **3 site modes** (`fullstack`, `static_host`, `headless`), **11 real-world validated stacks** (**Static HTML**, **WordPress Classic**, **WordPress + Elementor**, **Astro 5**, **Static HTML + Static Blog**, **React + Vite**, **Next.js App Router**, **Nuxt 4 / Vue**, **Laravel + Blade**, **SvelteKit**, **Angular 22 SSR**), **12 built-in AI providers**, **10 SEO & GEO modules**, and **8 native languages + Arabic RTL**, exposing four instant integration paths:

### 1. Drop-In Universal Embed (`GET /embed.js`, ~24 KB gzip / 93 KB raw, 0 deps)
Best for Static HTML, WordPress migrations, Astro 5, React + Vite, Next.js App Router, Nuxt 4 / Vue, Laravel + Blade, SvelteKit, Angular 22 SSR, Lovable, Bolt.new, ChanTan Studio, or any web LLM chat output where you want instant CMS-managed blocks, dynamic lists, Custom Collections, Dynamic Forms + Turnstile, and an 8-language Click-to-Edit Admin Bar:
```html
<!-- Single block -->
<h1 data-vyplo="my-post-slug:title">Fallback Title</h1>
<div data-vyplo="my-post-slug:body_html"></div>
<img data-vyplo="my-post-slug:featured_image" alt="">

<!-- Dynamic post list using native HTML <template> -->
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
- When an admin is logged into Vyplo, a floating 8-language **"Edit with Vyplo"** Admin Bar automatically appears.
- Live AI context for any LLM chat or vibe-coding platform: `GET /llms.txt` and `GET /vyplo-connect.md` (`?download=1`).

### 2. Zero-Dependency CLI (`npx vyplo`)
- `init`, `start`, `demo` (instant isolated `DEMO_MODE=1` sandbox), `connect` (auto-wires all 11 validated stacks), `doctor` (read-only health diagnostics), `verify` (post-migration SEO & diff audit), `import` (WP SQL/WXR, MD/MDX, JSON, NDJSON, CSV, SQLite), `types` (`vyplo.d.ts`), `schema` (`pull` / `push`), `deploy:cf`, `reset-password`, `--version`.

### 3. Headless REST API v1 & OpenAPI 3.1
- **OpenAPI 3.1 Spec:** `GET https://cms.yourdomain.com/api/v1/openapi.json`
- **Public Reads (CORS `*`):**
  - `GET /api/v1/posts?lang=en&limit=20`
  - `GET /api/v1/posts/{idOrSlug}?lang=en`
  - `GET /api/v1/pages?lang=en&limit=20`
  - `GET /api/v1/pages/{idOrSlug}?lang=en`
  - `GET /api/v1/categories?lang=en`
  - `GET /api/v1/media?limit=20`
- **Authenticated Writes (`Authorization: Bearer vy_...`):**
  - Generate a token in `/admin/profile`.
  - `POST /api/v1/posts`, `PATCH /api/v1/posts/{id}`, `DELETE /api/v1/posts/{id}`
  - `POST /api/v1/pages`, `PATCH /api/v1/pages/{id}`, `DELETE /api/v1/pages/{id}`
  - `POST /api/v1/media` (multipart `file` or JSON `{ "url": "https://..." }`)
  - `GET /api/v1/settings`, `PATCH /api/v1/settings`
- **Webhooks:** Signed with `X-Vyplo-Signature: sha256=...` and `X-Vyplo-Event`.

### 4. Native Remote MCP Server (`POST /mcp`)
Add Vyplo to Antigravity, Claude Code, Cursor, VS Code, Codex, or Windsurf:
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
- **14 MCP Tools (`tools/list`, `tools/call`):**
  - `vyplo_list_posts`, `vyplo_get_post`, `vyplo_create_post`, `vyplo_update_post`, `vyplo_delete_post`
  - `vyplo_list_pages`, `vyplo_get_page`, `vyplo_create_page`, `vyplo_update_page`
  - `vyplo_list_media`, `vyplo_upload_media_url`
  - `vyplo_get_settings`, `vyplo_update_settings`
  - `vyplo_get_integration_guide` (returns live site URL, languages, published slugs, collections, forms, and copy-paste snippets)
- **4 MCP Prompts (`prompts/list`, `prompts/get`):**
  - `vyplo_wire_frontend`, `vyplo_audit_seo`, `vyplo_create_collection_page`, `vyplo_post_migration_check`
- **80 KB UTF-8 Response Budget:** List tool responses are automatically capped to 80 KB UTF-8 with pagination hints so agent context windows stay clean.

---

## Part 2: Core Engineering Protocol (For Contributors & AI Sessions)

This repository uses a **locked product constitution** in `IDENTITY.md` so contributors and AI assistants (Antigravity, Claude Code, Codex, Cursor, Gemini CLI) stay aligned with Vyplo's architecture. Maintainers may also keep optional, gitignored session memory files under `docs/memory/` in their local workspace; external GitHub and npm users do not need `docs/memory/` to build, test, or contribute.

0. **MANDATORY RULE #0: Product Identity & Drift Guard (`IDENTITY.md`)**:
   - **ALWAYS read `IDENTITY.md` FIRST** before proposing any feature, architecture, or code change.
   - If ANY request (even from a maintainer or founder) violates `IDENTITY.md` (for example: runtime theme engine, WordPress PHP/CSS hacks, Visual Studio/Elementor expansion, e-commerce in core, or feature creep), **STOP IMMEDIATELY**, trigger the **Red-Light Drift Alert** (Section 4 of `IDENTITY.md`), and offer to drop it, defer it as a V2/external idea, or explicitly amend `IDENTITY.md`.
1. **Before coding**, read:
   - `IDENTITY.md` (Mandatory Rule #0)
   - `CONTRIBUTING.md` (Engineering standards, tests, and CLA)
   - Optional maintainer-local memory in `docs/memory/` (`HANDOFF.md`, `TASKS.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `WORKLOG.md`) **only if present** in the local checkout (this directory is gitignored).
2. **Respect Core Constraints**:
   - **0 runtime npm dependencies**: Pure Vanilla JavaScript (ES Modules). Only `wrangler` in `devDependencies`.
   - **Platform Portability (`src/adapters/`)**: Never import `node:*` or call Cloudflare-specific bindings (`env.DB`, `env.MEDIA_BUCKET`, `env.AI`) inside `src/core/`. Always use `ctx.db`, `ctx.storage`, `ctx.ai`.
   - **Brand Identity**: Official brand **Vyplo** (`vyplo.dev`), canonical repo `https://github.com/vyplocms/vyplo`. Default palette **Emerald (`#10b981` + `#061311`)** with 100% uniform thin-stroke SVG icons (no emojis in UI).
3. **Multi-Agent Parallel Execution Rule (Heavy Work)**:
   - For any heavy or multi-module task (feature implementation across multiple files, large audits, multi-site QA, or combined test + security + E2E verification), deploy parallel subagents (minimum 4 agents, scaling to the task).
   - Enforce strict file-ownership partitioning so agents collaborate in parallel with **zero merge/file conflicts**, followed by centralized verification (`npm test`, Wrangler dry-runs, live checks).
4. **Before ending a maintainer session**, if the optional local `docs/memory/` directory exists in your workspace, update `HANDOFF.md`, `TASKS.md`, and `WORKLOG.md`.
