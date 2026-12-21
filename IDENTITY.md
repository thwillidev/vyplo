# Vyplo: Locked Product Constitution (`IDENTITY.md`)

> **MANDATORY RULE #0 FOR ALL AI ASSISTANTS & CONTRIBUTORS**
> Read this file **BEFORE** proposing any plan, feature, or code change.
> If a request (even from the founder) conflicts with this constitution, you **MUST STOP** and trigger the **Red-Light Drift Guard** (Section 4) before planning or writing a single line of code.

---

## 1. The North Star (What Vyplo IS)

**Vyplo** (`vyplo.dev`) is the **Zero-Dependency, Edge & AI-Native CMS for the Vibe-Coding Era**.

- **Target audience:** Vibe-coders, developers, agencies, and WordPress/legacy-CMS migrants who want **total frontend freedom**.
- **Core promise:** Design ANY frontend you want, with AI (Antigravity, Cursor, Claude Code, Lovable, Bolt.new) or by hand in **Static HTML, Astro, Next.js, React, Vue/Nuxt, Laravel/Blade, SvelteKit, or Angular**, and plug it in 2 minutes into a fast, professional, Fair Source (`FSL-1.1-MIT` core, converting to MIT after 2 years + `MIT` connectors, CLI, and `/embed.js`) CMS backend.
- **Core superpowers:**
  - **Drop-in connectivity:** `npx vyplo connect`, `/embed.js`, REST API v1, OpenAPI 3.1, and native Remote MCP (`/mcp`, 14 tools + 4 prompts).
  - **Professional CMS core:** Posts, Pages, Custom Collections, Media, 10 SEO/GEO modules, Forms Pro, Comments, Redirects, 8 Native Languages + Arabic RTL, 12 built-in AI providers, Enterprise Auth (Passkeys/2FA), and Zero-Loss Data Importers.
  - **True portability:** Runs identically on **Cloudflare Workers (D1 + R2 + Workers AI)** and **Node.js 22.13+ / VPS / Docker (`node:sqlite` + local disk)** with **0 runtime npm dependencies**.

---

## 2. Non-Negotiable Pillars (Protect At All Costs)

1. **Zero Runtime Dependencies & Edge Leanness**
   Pure Vanilla JavaScript (ES Modules). Only `wrangler` in `devDependencies`. Guard Worker bundle size and codebase simplicity aggressively: every kilobyte in `src/core/` must justify its existence.
2. **Frontend Freedom (Zero Theme Lock-In)**
   The frontend is **always** standard, user-owned code (HTML/CSS/JS, Astro, Next.js, React, Vue). Vyplo is the data, SEO, API, and AI engine, **never** a proprietary theme runtime.
3. **Platform Portability**
   `src/core/` NEVER imports `node:*` or Cloudflare-specific bindings (`env.DB`, `env.MEDIA_BUCKET`, `env.AI`). Always use `ctx.db`, `ctx.storage`, `ctx.ai`.
4. **AI-Native by Default**
   First-class `/mcp`, `/api/v1/openapi.json`, `/llms.txt`, `/vyplo-connect.md`, and `npx vyplo connect` so any AI coding agent can build and wire a live site cleanly on the first try.
5. **Clean Data Migration (Never Legacy Emulation)**
   Migrate 100% of real value from WordPress/Ghost/Sanity/MDX (content, media, SEO meta, JSON-LD, 301 redirects, forms, structured blocks) so the user can freely build or vibe-code a modern frontend on top.
6. **Universal Engineering (Zero Hacks / Zero Bricolage)**
   Never hardcode logic, CSS patches, or shortcuts for a single test site (`recipes-demo.example`, `rtl-demo.example`, etc.). Every solution must be clean, generic, and robust.

---

## 3. The Red List: What Vyplo Will NEVER Become in Core

- **NO WordPress-Style Runtime Theme Engine or Theme Marketplace** inside `src/`. The built-in default frontend stays a minimal, clean, neutral fallback reader, never a multi-theme engine or customizer.
- **NO WordPress PHP Theme Emulation or Fragile CSS Scraping/Injection** (*bricolage*). Users leaving WordPress come to Vyplo to *escape* PHP themes and design freely with modern frontends / AI.
- **NO Full Page Builder / Elementor Clone / Theme Builder** in Core. *(No new visual builder widgets, no Theme Builder for dynamic loops/templates. Visual Studio v4 is strictly **FROZEN**: bugfix only, or extracted out of core as an optional future module/V2 plugin.)*
- **NO E-Commerce in Core** (`ADR-007`). Commerce belongs strictly to V2 as an opt-in external plugin, never inside CMS core.
- **NO Feature Creep Before v1.0 Polish.** Do not add new subsystems while core developer/user onboarding (`npx vyplo init`, `npx vyplo connect`, `import`, API, MCP, docs) has rough edges.

---

## 4. Mandatory "Red-Light" Drift Guard Protocol (For Every AI Assistant)

Whenever the user proposes a new idea, feature, or architectural change, **BEFORE creating a plan or writing code**, silently check all 4 gates:

1. **Target Fit:** Does this directly serve Vyplo's locked North Star (vibe-coded/decoupled frontends, Edge/Node portability, AI/MCP/API, clean data migration)?
2. **Red List Check:** Does it touch or approach ANY item in Section 3 (Theme Engine, WP PHP/CSS hacking, Elementor/Visual Builder expansion, E-Commerce, premature bloat)?
3. **Core Weight Check:** Does this add heavy code to `src/core/` or the Worker bundle when it belongs in user frontend code, an external starter repo, or a V2 plugin?
4. **Robustness Check:** Is this a clean universal solution, or fragile *bricolage*?

### Required Action When ANY Gate Fails

**STOP IMMEDIATELY.** Do **NOT** flatter the idea, do **NOT** draft an implementation plan, and do **NOT** edit code. Respond frankly in the user's language:

1. Start with a clear **`STOP: Alerte Derive (IDENTITY.md)`** (or equivalent in the user's language).
2. Cite the **exact Pillar or Red List rule** being triggered.
3. Explain honestly in 2 to 3 sentences **why** this risks pulling Vyplo away from its DNA (for example, turning Vyplo into WordPress v2 or bloating the Edge core).
4. Offer exactly **3 explicit choices**:
   - **A. Abandonner** (garder Vyplo leger et fidele a son ADN),
   - **B. Reporter pour V2 / plugin externe** (noter l'idee hors du core, sans la coder maintenant),
   - **C. Modifier officiellement `IDENTITY.md`** (decision consciente du fondateur avant de coder).

---

*Last locked: 2026-12-10. Fair Source `FSL-1.1-MIT` core (converts to MIT after 2 years) + `MIT` client connectors, CLI, and `/embed.js`.*
