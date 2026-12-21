# Changelog

All notable changes to Vyplo are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-10

Initial public release of **Vyplo**, the Zero-Dependency Edge & AI-Native CMS (Fair Source Core `FSL-1.1-MIT`, converting to MIT after 2 years + `MIT` connectors, CLI, and `/embed.js`).

### Added

- **Dual-Runtime Edge & Node.js Architecture:** 100% Vanilla JavaScript (ES Modules) with 0 runtime npm dependencies, running identically on Cloudflare Workers (`D1 + R2 + Workers AI`) and Node.js 22.13+ / Docker / VPS (`node:sqlite` + local disk) across 3 site modes (`fullstack`, `static_host`, `headless`).
- **11 Real-World Validated Frontend & Migration Stacks:** Automated framework detection and integration via `npx vyplo connect` across Static HTML, WordPress Classic, WordPress + Elementor, Astro 5, Static HTML + Static Blog, React + Vite, Next.js App Router, Nuxt 4 / Vue, Laravel + Blade, SvelteKit, and Angular 22 SSR.
- **Universal Drop-In Embed (`/embed.js`):** Zero-dependency client script (`~24 KB gzip`, `93 KB` raw) supporting `data-vyplo` single blocks, `data-vyplo-list` native `<template>` loops, Custom Collections, Dynamic Forms + Turnstile, and an 8-language floating Click-to-Edit Admin Bar.
- **Native Remote MCP Server (`/mcp`):** 14 native MCP tools (`vyplo_list_posts`, `vyplo_get_post`, `vyplo_create_post`, `vyplo_update_post`, `vyplo_delete_post`, `vyplo_list_pages`, `vyplo_get_page`, `vyplo_create_page`, `vyplo_update_page`, `vyplo_list_media`, `vyplo_upload_media_url`, `vyplo_get_settings`, `vyplo_update_settings`, `vyplo_get_integration_guide`), 4 MCP prompts (`vyplo_wire_frontend`, `vyplo_audit_seo`, `vyplo_create_collection_page`, `vyplo_post_migration_check`), and an automatic 80 KB UTF-8 response budget.
- **Headless REST API v1 & OpenAPI 3.1:** Public CORS reads, authenticated `vy_...` Bearer writes, live OpenAPI 3.1 spec (`/api/v1/openapi.json`), dynamic AI discovery docs (`/llms.txt`, `/vyplo-connect.md`), and HMAC-SHA256 signed webhooks (`X-Vyplo-Signature`).
- **12 Built-in AI Providers:** Unified editorial AI, SEO metadata generation, and multilingual translation across Cloudflare Workers AI, Google Gemini, OpenAI, Anthropic, Groq, OpenRouter, DeepSeek, Qwen, Kimi, GLM, Ollama, and custom OpenAI-compatible endpoints.
- **10 SEO & GEO Modules:** Structured JSON-LD schema graph, XML sitemaps, `robots.txt`, Open Graph and Twitter metadata, canonical URLs, 301/302 redirect manager, real-time editorial SEO scoring, IndexNow indexing pings, AI-crawler GEO and `llms.txt` optimization, and SSR `<head>` SEO overlay in `static_host` mode.
- **Forms Pro & Custom Collections:** Dynamic form builder with lead capture (`/api/leads`), Cloudflare Turnstile verification, CSV export, and schema-driven Custom Collections with Git-versionable `vyplo schema pull|push`.
- **Zero-SEO-Loss Migrations:** Multi-format importers (`npx vyplo import` and Admin UI) supporting WordPress SQL/WXR, Markdown/MDX, JSON, NDJSON, CSV, and SQLite, paired with `npx vyplo verify` post-migration SEO and diff auditing.
- **8 Native Languages + Arabic RTL:** Complete Admin UI internationalization and content localization in English, Français, العربية (RTL), Español, Português (BR), 简体中文, 日本語, and Deutsch with logical-CSS RTL/LTR mirroring and localized sitemaps.
- **Security Hardening:** Strict whitelist tokenizer HTML sanitizer (anti-XSS), PBKDF2-SHA256 password hashing, `HttpOnly` sessions, Passkeys (WebAuthn), TOTP 2FA, scoped `vy_...` API tokens, SSRF-hardened media URL ingestion, customizable secret admin login URL, and strict CSP headers.
- **Branded Zero-Dependency CLI (`npx vyplo`):** Full command suite including `init`, `start`, `demo` (instant 1-command `DEMO_MODE=1` local sandbox), `connect`, `doctor`, `verify`, `import`, `types`, `schema`, `deploy:cf`, `reset-password`, and `--version`.
- **Production Deployment Tooling:** Multi-stage non-root `Dockerfile`, `docker-compose.yml`, Cloudflare Workers `wrangler.jsonc` with 11 SQL migrations (`0001_core.sql` to `0011_static_pages.sql`), and verified hosting guides for Cloudflare Workers, Hostinger Node.js Shared Hosting, and Docker VPS.

[1.0.0]: https://github.com/vyplocms/vyplo/releases/tag/v1.0.0
