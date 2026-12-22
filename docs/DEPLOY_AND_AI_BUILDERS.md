# Vyplo: Production Hosting & AI Vibe-Coding Integration Guide

> **Validated Live** across Cloudflare Workers, Hostinger Shared Node.js Hosting, DigitalOcean VPS (Docker + Traefik), ChanTan Studio, Lovable, Bolt.new (Next.js App Router / Netlify), and MCP Clients.
>
> Official repository: [github.com/vyplocms/vyplo](https://github.com/vyplocms/vyplo) | Documentation: [vyplo.dev/docs](https://vyplo.dev/docs)

---

## Part 1: Production Hosting Guides

### 1. Cloudflare Workers (Serverless Edge: D1 + R2 + Workers AI)
Best for zero-maintenance global edge hosting, automatic scaling, and free-tier prototyping.

#### Guided 1-Command Deploy (Recommended in Cloned Repo)
After cloning `https://github.com/vyplocms/vyplo.git`, installing devDependencies (`npm install`), and authenticating with `npx wrangler login`, run:
```bash
npm run deploy:cf
```
(`node bin/cli.js deploy:cf` works directly too.) This creates or resolves the D1 database and updates `wrangler.jsonc`, ensures the R2 media bucket exists, applies all remote D1 migrations, deploys the Worker, and ensures `SESSION_SECRET` is provisioned.

#### Manual Wrangler Steps
1. **Configure bindings** in `wrangler.jsonc`:
   - `DB` (Cloudflare D1)
   - `MEDIA_BUCKET` (Cloudflare R2)
   - `AI` (Workers AI, optional)
   - `ASSETS` (`./public`, with `public/_headers` for strict asset security headers)
   - Cron trigger (`0 */6 * * *`) if using `DEMO_MODE`
2. **Apply D1 migrations remotely** (`migrations/0001_core.sql` through `0011_static_pages.sql`):
   ```bash
   npx wrangler d1 migrations apply vyplo-db --remote
   ```
3. **Set production secrets**:
   ```bash
   npx wrangler secret put SESSION_SECRET
   ```
4. **Deploy**:
   ```bash
   npx wrangler deploy
   ```
5. **Custom domain & admin login hardening (recommended for production)**:
   - Attach `cms.yourdomain.com` as a Worker Custom Domain, **or** attach Cloudflare Worker Routes on `yourdomain.com/admin*`, `yourdomain.com/api/*`, `yourdomain.com/media/*`, and `yourdomain.com/embed.js` so your decoupled frontend and Vyplo share **one single domain** (enabling the floating *Edit with Vyplo* Admin Bar with zero third-party cookie blocking).
   - Optionally hide the default login route under **Users & System -> Settings & SEO -> SEO & Security -> Secret Admin Login Path (Security++)**.

---

### 2. Hostinger Shared Hosting (Node.js 22.13+ / 24 via GitHub)
Vyplo runs natively on Hostinger Node.js Shared Hosting with 0 runtime npm dependencies.

#### Exact hPanel Deployment Settings
| Setting | Value |
| --- | --- |
| **Node.js Version** | `22.x` (`22.13+`) or `24.x` (required for built-in `node:sqlite`) |
| **Build Command** | *(None / Aucun)* |
| **Package Manager** | `npm` |
| **Output Directory** | *(Leave empty)* |
| **Entry File** | `src/node-server.mjs` |

#### Required Environment Variables
```env
NODE_ENV=production
TRUST_PROXY=1
SITE_URL=https://cms.yourdomain.com
ALLOWED_HOSTS=cms.yourdomain.com
VYPLO_DATA_DIR=/home/YOUR_USER/vyplo-data
VYPLO_STORAGE_DIR=/home/YOUR_USER/vyplo-storage
```

> **CRITICAL (Persistence Across GitHub Redeploys):**
> On Hostinger Shared Node.js Hosting, every GitHub redeploy replaces the application directory. If you leave `VYPLO_DATA_DIR` at its default (`.local-data/` inside the repo directory), **redeploying from GitHub will wipe your SQLite database and reset Vyplo to the Setup Wizard**. Always set `VYPLO_DATA_DIR` and `VYPLO_STORAGE_DIR` to persistent directories **outside** the Git deployment directory (and export regular JSON backups from `/admin/settings` or `/admin/import`).

---

### 3. VPS / DigitalOcean Droplet (Docker + Traefik / Nginx / Caddy)
100% self-hosted and autonomous. Requires only a VPS with Docker and a domain name pointing (`A` record) to the server IP.

#### Directory & Permissions (Non-Root Container `uid 1001`)
Vyplo's official multi-stage `Dockerfile` runs as non-root user `vyplo` (`1001:1001`) on port `8787`:
```bash
mkdir -p /opt/vyplo/data /opt/vyplo/storage
chown -R 1001:1001 /opt/vyplo/data /opt/vyplo/storage
chmod 700 /opt/vyplo/data /opt/vyplo/storage
```

#### Example `docker-compose.yml` (Behind Traefik with Automatic Let's Encrypt HTTPS)
```yaml
services:
  vyplo:
    build:
      context: ./repo
    container_name: vyplo
    restart: unless-stopped
    environment:
      NODE_ENV: production
      HOST: 0.0.0.0
      PORT: 8787
      TRUST_PROXY: "1"
      SITE_URL: https://cms.yourdomain.com
      ALLOWED_HOSTS: cms.yourdomain.com
      VYPLO_DATA_DIR: /app/.local-data
      VYPLO_STORAGE_DIR: /app/storage
    volumes:
      - ./data:/app/.local-data
      - ./storage:/app/storage
    networks:
      - proxy
    labels:
      - "traefik.enable=true"
      - "traefik.docker.network=proxy"
      - "traefik.http.routers.vyplo.rule=Host(`cms.yourdomain.com`)"
      - "traefik.http.routers.vyplo.entrypoints=websecure"
      - "traefik.http.routers.vyplo.tls.certresolver=le"
      - "traefik.http.services.vyplo.loadbalancer.server.port=8787"

networks:
  proxy:
    external: true
```
- **Health check:** `GET https://cms.yourdomain.com/health` returns `{"ok":true,"db":"ok","cms":"vyplo","platform":"node",...}`.
- **Quick staging without DNS:** For temporary VPS/Docker testing before buying a domain, you can use wildcard DNS (`vyplo.<SERVER_IP>.sslip.io` or `vyplo.<SERVER_IP>.nip.io`) to get automatic Let's Encrypt HTTPS; always switch to your own domain for production.

---

## Part 2: Connecting AI Vibe-Coding Platforms (ChanTan, Lovable, Bolt.new)

### Essential Setup in Vyplo Admin First (30 Seconds)
1. Open **Users & System -> Settings & SEO -> General**:
   - **Site Architecture Mode:** `Headless (CMS & API Only)`
   - **External Frontend Site URL:** `https://your-frontend-url.com` *(enables accurate View links and automatically allowlists your frontend origin in Admin CSP `frame-src` for Split Live Preview)*
   - **Post URL Pattern:** `/blog/{slug}` *(match your frontend's article route so View links never 404)*
   - **Site Content Language (Default):** match your site's primary language (e.g., `fr`, `en`, `ar`)
2. Open **Users & System -> Profile & API Keys** and generate a Personal API Token (`vy_...`) for content initialization. **Revoke temporary setup tokens** as soon as initial seeding is complete.

### 5 Universal Rules Every AI Builder Prompt Must Include
1. **Unwrap `json.data`:** All `/api/v1/*` endpoints return `{ "ok": true, "data": [...] }` (lists) or `{ "ok": true, "data": { ... } }` (single items). Never run `Array.isArray(json)` on the outer envelope.
2. **Always pass `?lang=<code>`:** Always query `/api/v1/posts?lang=fr`, `/api/v1/pages?lang=fr`, `/api/v1/categories?lang=fr`, and `/api/v1/posts/{slug}?lang=fr`.
3. **Exact image field & upload format:** Read `featured_image` (full URL or `null`, **not** `featured_image_url`). When uploading images via `POST /api/v1/media`, prefer `multipart/form-data` (`file`) over remote URLs (which are strictly SSRF-checked).
4. **No hardcoded fallback data & no stale cache:** Fetch with `cache: "no-store"` (and in Next.js App Router add `export const dynamic = 'force-dynamic'`). Never overwrite CMS results with hardcoded dummy arrays.
5. **Single-URL `/admin` entry:** Add a `/admin` redirect to `https://cms.yourdomain.com/admin` (or reverse-proxy `/admin*`, `/api/*`, `/media/*`, `/embed.js` on custom domains for a unified domain + floating Admin Bar).

---

### Platform-Specific Playbooks

#### A. ChanTan Studio (`chantan.studio`)
- **Known platform quirks (validated live):**
  - Do **not** upload `.md` attachments (`vyplo-connect.md`) in ChanTan's prompt uploader: its document upload API rejects `text/markdown` with HTTP `415`.
  - Do **not** include raw `<script>` tags in the initial URL prompt: ChanTan's Cloudflare WAF blocks `?prompt=...<script>` with HTTP `403`.
  - Use **text-only prompts** referencing `https://cms.yourdomain.com/llms.txt` and `https://cms.yourdomain.com/api/v1/openapi.json`, and paste `VYPLO_TOKEN` **only** when ChanTan displays its encrypted Secret input card.
  - **Custom domains:** Connect `yourdomain.com` (`CNAME -> domains.chantan.one`) for the frontend and `cms.yourdomain.com` for Vyplo. Never enter a `*.workers.dev` URL as a ChanTan custom domain.

#### B. Lovable (`lovable.dev`)
- Reads `/llms.txt` and `/api/v1/openapi.json` cleanly on the first turn and opens its native **Add secret (`VYPLO_TOKEN`)** card automatically.
- Explicitly tell Lovable to upload generated images via **`POST /api/v1/media` using `multipart/form-data` (`file`)** (avoids remote-URL SSRF rejections).

#### C. Bolt.new (`bolt.new`, Next.js App Router / Vite on Netlify `*.bolt.host`)
- **Secrets scope:** Bolt's **Database -> Secrets** panel injects secrets into deployed Server Functions, **not** into the interactive WebContainer shell. Either trigger seeding from a Server Function or pass a short-lived token in the seeding command and **revoke it immediately afterward** in `/admin/profile`.
- **Next.js App Router on `*.bolt.host`:** Always ensure:
  1. `export const dynamic = 'force-dynamic';` on `/`, `/blog`, `/blog/[slug]`, `/a-propos`, `/services`
  2. `lib/vyplo.ts` unwraps `json.data` inside `vyploFetch`:
     ```ts
     const json = await res.json();
     return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
     ```
  3. Or request a **Vite + React SPA** if you want pure browser-side live fetching with zero SSR build caching.

#### Copy-Paste Universal Prompt (ChanTan / Lovable / Bolt.new)
```text
Create a modern website and blog in [LANGUAGE, e.g. French] for [BUSINESS NAME] with:
- Home page (Hero, services, latest blog articles, contact form)
- Pages: /a-propos, /services, /blog, /blog/:slug, /contact
- A /admin route redirecting to https://cms.yourdomain.com/admin

Connect this site in real time to my headless Vyplo CMS: https://cms.yourdomain.com
First read the integration specs at:
- https://cms.yourdomain.com/llms.txt
- https://cms.yourdomain.com/api/v1/openapi.json

Strict rules:
1. All /api/v1/* endpoints return { ok: true, data: ... }. ALWAYS unwrap json.data.
2. Fetch /api/v1/posts?lang=fr, /api/v1/pages?lang=fr, /api/v1/categories?lang=fr, and /api/v1/posts/{slug}?lang=fr with cache: "no-store" (and export const dynamic = "force-dynamic" if using Next.js App Router). Display featured_image for post thumbnails and remove all hardcoded fallback articles/pages.
3. Submit the contact form to POST https://cms.yourdomain.com/api/leads.
4. Ask me for VYPLO_TOKEN via project secrets (never hardcode it in client code), then use it server-side to create 2 published pages (A propos, Services) via POST /api/v1/pages, upload 3 images via POST /api/v1/media (multipart/form-data field "file"), and publish 3 blog posts via POST /api/v1/posts linked to their featured_media_id.
```

---

## Part 3: MCP Clients & ChatGPT Plugins

---


### Antigravity App & IDE Quick Setup (`serverUrl`)

Unlike clients that use `"url"`, **Google Antigravity** expects `"serverUrl"` in `mcp_config.json` (global config) or `.agents/mcp_config.json` (per project):

```json
{
  "mcpServers": {
    "vyplo": {
      "serverUrl": "https://cms.yourdomain.com/mcp",
      "headers": {
        "Authorization": "Bearer vy_YOUR_API_TOKEN"
      }
    }
  }
}
```

- **Automatic setup:** Paste your `/mcp` URL and `vy_` Bearer token directly in an Antigravity chat and ask the agent to add Vyplo to `mcp_config.json` (or `.agents/mcp_config.json`), then start a new conversation.
- **Manual UI setup:** Open **Plugins -> Installed -> MCP Servers** in Antigravity App (or **... -> MCP Servers -> Manage MCP Servers -> View raw config** in the IDE), or ask Antigravity for the exact local path to `mcp_config.json`.

| Client | Endpoint | Auth Supported | Status |
| --- | --- | --- | --- |
| **Claude Code, Cursor, Antigravity, VS Code, Windsurf, Codex** | `POST https://cms.yourdomain.com/mcp` | `Authorization: Bearer vy_...` | **Native (Works out of the box):** 14 MCP tools + 4 prompts |
| **ChatGPT Web (`chatgpt.com/plugins` -> Add custom MCP server)** | `POST https://cms.yourdomain.com/mcp` | Requires **OAuth 2.1** (DCR / PKCE); static Bearer tokens are not supported in ChatGPT's UI (Custom GPTs retired Dec 11, 2026) | **Planned for Vyplo v1.1** (or bridge today via an OAuth-to-Bearer gateway such as Cloudflare Zero Trust MCP Portal) |
