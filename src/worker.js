/**
 * Cloudflare Worker Entrypoint
 */

import { createCloudflareContext } from './adapters/cloudflare.js';
import { handleRequest } from './core/app.js';
import { isDemoMode, resetDemoSandbox } from './core/demo-mode.js';

export default {
  async fetch(request, env, executionCtx) {
    const ctx = createCloudflareContext(env, executionCtx);
    return await handleRequest(request, ctx);
  },

  async scheduled(event, env, executionCtx) {
    if (!isDemoMode({ env })) return;
    const cfCtx = createCloudflareContext(env, executionCtx);
    const task = resetDemoSandbox(cfCtx).catch((err) => {
      console.error('[Vyplo Demo] Scheduled sandbox reset failed:', err);
    });
    if (executionCtx && typeof executionCtx.waitUntil === 'function') {
      executionCtx.waitUntil(task);
    } else {
      await task;
    }
  },
};
