# Contributing to Vyplo

Thank you for your interest in contributing to **Vyplo** ([github.com/vyplocms/vyplo](https://github.com/vyplocms/vyplo)).

Vyplo uses a **Fair Source Core + MIT Connectors** model, with brand marks and the Vylolo mascot governed separately:
- **CMS Core (`FSL-1.1-MIT`, converts to `MIT` 2 years after each release):** `src/` (except `src/client/headless-runtime.js`), `public/` (except `public/assets/embed.js` and except Vyplo brand/mascot assets in `public/assets/logo*.svg`, `public/assets/favicon.svg`, `public/assets/mascot.*`, `public/assets/brand/*`, `public/assets/vylolo/*`), `migrations/`, `wrangler.jsonc`, `Dockerfile`, `docker-compose.yml`, `tests/`, and repository configs/docs. See [LICENSE](./LICENSE).
- **MIT from day one:** `src/client/headless-runtime.js`, `public/assets/embed.js`, `bin/` (`cli.js`, `cli-ui.mjs`, `connect.mjs`, `doctor.mjs`, `local-import.mjs`, `verify.mjs`), and generated client SDKs, proxies, `vyplo.d.ts`, and starter snippets. See [LICENSE-MIT](./LICENSE-MIT).
- **Brand Marks & Vylolo Mascot (All Rights Reserved, Never Open Source):** The Vyplo name/logo/icon and all Vylolo mascot assets (`public/assets/mascot.*`, `public/assets/brand/mascot.svg`, `public/assets/vylolo/*`, `site/assets/vylolo/**`) are NOT under `FSL-1.1-MIT` or `MIT` and do NOT convert to `MIT` after 2 years. See [TRADEMARK.md](./TRADEMARK.md).

All contributors must follow our [Code of Conduct](./CODE_OF_CONDUCT.md) and agree to the [Contributor License Agreement (CLA.md)](./CLA.md).

---

## 1. Read `IDENTITY.md` First (Mandatory)

Before proposing a feature or opening a pull request, read [IDENTITY.md](./IDENTITY.md). It defines Vyplo's North Star, Non-Negotiable Pillars, and Red List:

- No runtime WordPress-style theme engine or theme marketplace in core
- No WordPress PHP theme emulation or fragile CSS scraping/injection
- No full page builder / Elementor clone expansion in core
- No e-commerce subsystem in core

If your idea belongs outside core (such as a custom frontend starter or external plugin), keep it decoupled from `src/core/`.

---

## 2. Core Engineering Rules

1. **0 Runtime npm Dependencies:**
   - Vyplo is written in 100% Vanilla JavaScript (ES Modules).
   - `package.json` must have **zero** `dependencies`. Only `wrangler` is permitted in `devDependencies`.
2. **Strict Platform Portability (`src/core/` vs. `src/adapters/`):**
   - `src/core/` must run identically on **Cloudflare Workers (`D1 + R2 + Workers AI`)** and **Node.js 22.13+ (`node:sqlite` + local disk)**.
   - NEVER import `node:*` modules inside `src/core/`.
   - NEVER access Cloudflare bindings (`env.DB`, `env.MEDIA_BUCKET`, `env.AI`) directly inside `src/core/`. Always go through `ctx.db`, `ctx.storage`, and `ctx.ai`.
3. **Security First:**
   - Use parameterized SQL queries exclusively.
   - Sanitize untrusted HTML with the built-in whitelist tokenizer.
   - Preserve SSRF checks on remote URL ingestion and CSRF / auth guards on admin routes.
4. **UI & Brand Consistency:**
   - Official brand: **Vyplo** (`vyplo.dev`), Emerald palette (`#10b981` + `#061311`), uniform thin-stroke SVG icons, zero UI emojis, and full RTL compatibility across all 8 native languages.
   - Follow [TRADEMARK.md](./TRADEMARK.md) for Vyplo brand marks and Vylolo mascot usage (do not modify or redistribute Vylolo mascot assets).

---

## 3. Local Development Setup

Requirements: **Node.js 22.13+** (for built-in `node:sqlite`) or **Node.js 24.x**.

```bash
git clone https://github.com/vyplocms/vyplo.git
cd vyplo
npm install
```

Run Vyplo locally in one of two modes:

```bash
# Instant pre-seeded sandbox (DEMO_MODE=1, isolated .vyplo-demo-data)
node bin/cli.js demo

# Or initialize a local development instance
node bin/cli.js init
node bin/cli.js start
```

---

## 4. Running Tests & Verification

Before opening a pull request, run the full local verification suite:

```bash
# Run all Node.js test suites
npm test

# Verify Cloudflare Workers bundle and wrangler.jsonc config
npx wrangler deploy --dry-run

# Verify npm package contents (zero secret/forbidden files, zero warnings)
npm pack --dry-run
```

GitHub Actions CI (`.github/workflows/ci.yml`) automatically verifies:
- Node.js 22 and Node.js 24 compatibility
- 0 runtime dependencies in `package.json`
- Zero `node:*` imports inside `src/core/`
- All core test suites under `tests/*.test.mjs` (`node --test --test-concurrency=2`)
- `npx wrangler deploy --dry-run`
- `npm pack --dry-run --json` hygiene (zero forbidden/secret files and zero warnings)

---

## 5. Submitting a Pull Request

1. Fork [https://github.com/vyplocms/vyplo](https://github.com/vyplocms/vyplo) and create a focused branch from `main`.
2. Keep pull requests small, well-scoped, and backed by tests in `tests/`.
3. Complete the checklist in `.github/PULL_REQUEST_TEMPLATE.md`.
4. By submitting a pull request, you confirm acceptance of [CLA.md](./CLA.md).

Questions? Contact [contact@vyplo.dev](mailto:contact@vyplo.dev) or open a GitHub issue.
