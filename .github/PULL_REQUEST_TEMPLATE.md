## Summary

<!-- Describe what this pull request changes and why. -->

Closes #

## Verification

<!-- Describe how you tested these changes (unit tests, Wrangler dry-run, local Node.js server, etc.). -->

- [ ] `npm test` passes locally
- [ ] `npx wrangler deploy --dry-run` succeeds

## Contributor Checklist

- [ ] I read `IDENTITY.md` and verified this PR respects Vyplo's North Star, Non-Negotiable Pillars, and Red List.
- [ ] **0 runtime npm dependencies:** `package.json` `dependencies` remains empty (only `wrangler` in `devDependencies`).
- [ ] **`src/core/` platform portability:** Zero `node:*` imports and zero direct Cloudflare bindings (`env.DB`, `env.MEDIA_BUCKET`, `env.AI`) inside `src/core/` (uses `ctx.db`, `ctx.storage`, `ctx.ai`).
- [ ] New or modified behavior is covered by tests in `tests/`.
- [ ] Relevant documentation (`README.md`, `AGENTS.md`, `docs/`) is updated if CLI, API, MCP, or configuration changed.
- [ ] I have read and accept the Contributor License Agreement in [CLA.md](./CLA.md).
