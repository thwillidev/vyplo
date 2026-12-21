# Security Policy

## Supported Versions

Security updates and patches are actively maintained for the following Vyplo release lines:

| Version | Supported |
| --- | --- |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a Vulnerability

**Do NOT report security vulnerabilities via public GitHub issues, pull requests, or discussions.**

Please send a private report to **[contact@vyplo.dev](mailto:contact@vyplo.dev)** with the subject line `[SECURITY] <short description>`.

Include as much of the following as possible:

- Affected Vyplo version (`vyplo --version` or commit SHA) and runtime (`Cloudflare Workers` or `Node.js 22.13+` / `Docker`)
- Component affected (for example: Admin Auth, HTML Sanitizer, REST API v1, MCP `/mcp`, `/embed.js`, Media SSRF, CLI)
- Step-by-step reproduction instructions or a minimal proof of concept
- Assessed impact and any suggested remediation

## Response SLAs

We follow coordinated vulnerability disclosure and commit to the following target response timelines:

- **Initial acknowledgement:** Within 48 hours
- **Triage and severity assessment:** Within 5 business days
- **Patch and disclosure timeline:** Target 14 days for Critical/High severity issues and 30 days for Medium/Low severity issues, coordinated with the reporter before public advisory publication

## Scope

### In Scope

- Vyplo CMS Core (`src/core/`, `src/adapters/`, `src/client/`, `src/worker.js`, `src/node-server.mjs`, `src/static-host.mjs`)
- Database migrations (`migrations/`)
- Authentication, sessions, Passkeys (WebAuthn), TOTP 2FA, CSRF tokens, and `vy_...` Bearer API tokens
- HTML whitelist sanitizer (XSS protection), SQL query parameterization, SSRF media protections, and webhook HMAC signatures
- Headless REST API v1 (`/api/v1/*`), Remote MCP Server (`/mcp`), and universal embed script (`public/assets/embed.js`)
- Zero-dependency CLI (`bin/`)

### Out of Scope

- Misconfigurations in self-hosted deployments (such as weak or omitted `SESSION_SECRET`, exposed `.env` files, or missing HTTPS reverse proxies)
- Vulnerabilities in third-party hosting providers, user-written custom frontends, or external AI provider APIs
- Denial-of-service or volumetric load testing against public demo instances (including `try.vyplo.dev`)
- Social engineering, phishing, or physical attacks

## Safe Harbor

Good-faith security research conducted in accordance with this policy (avoiding unauthorized data access, service disruption, or public disclosure prior to coordinated remediation) is welcomed and appreciated.
