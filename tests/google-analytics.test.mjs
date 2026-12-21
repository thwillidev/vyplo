/**
 * Vyplo Google Search Console & GA4 Connector — RS256, Security & 3-Mode Parity Test Suite
 * Zero runtime dependencies: uses node:test, node:assert/strict, and Web Crypto (crypto.subtle).
 * 100% LOCAL ONLY: all Google HTTP endpoints are mocked and keys are ephemeral RSA-2048 keypairs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNodeContext } from '../src/adapters/node.js';
import { handleRequest } from '../src/core/app.js';
import { createSession, generateApiToken, hashPassword } from '../src/core/auth.js';
import { setSetting } from '../src/core/site-config.js';
import {
  createServiceAccountJwt,
  getGoogleApiPublicStatus,
  saveGoogleApiConfig,
  disconnectGoogleApi,
  getCachedGoogleReport,
  fetchGoogleDashboardReport,
  inspectGoogleUrl,
  normalizeGscProperty,
  normalizeGa4PropertyId,
} from '../src/core/google-analytics.js';
import { renderAnalyticsHeadTags } from '../src/core/renderer.js';
import {
  applyStaticPageOverlay,
  applyDynamicFrontendHeadOverlay,
} from '../src/core/static-pages.js';
import {
  renderVyploAnalyticsHeadTags,
  applyVyploHtmlRuntime,
} from '../src/client/headless-runtime.js';

const ORIGIN = 'https://cms.vyplo.test';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const GSC_INSPECT_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function createIsolatedEnv({ envOverrides = {} } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyplo-google-analytics-'));
  fs.cpSync(path.resolve('migrations'), path.join(tmpDir, 'migrations'), { recursive: true });

  const envKeys = [
    'SESSION_SECRET',
    'VYPLO_DATA_DIR',
    'VYPLO_STORAGE_DIR',
    'DEMO_MODE',
    'GOOGLE_SA_JSON_B64',
  ];
  const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  for (const k of envKeys) delete process.env[k];

  let ctx;
  try {
    ctx = createNodeContext(tmpDir);
  } finally {
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  }

  // Isolate ctx.env so test toggles (e.g. DEMO_MODE) never mutate process.env
  const clonedEnv = { ...process.env };
  delete clonedEnv.DEMO_MODE;
  delete clonedEnv.GOOGLE_SA_JSON_B64;
  ctx.env = { ...clonedEnv, ...envOverrides };
  ctx.siteUrl = ORIGIN;
  // Defense-in-depth: forbid accidental live outbound fetches
  ctx.fetch = async (url) => {
    throw new Error(`Unexpected live fetch attempted in local test: ${String(url)}`);
  };

  const cleanup = async () => {
    try {
      await ctx.db?.close?.();
    } catch {}
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  };

  return { tmpDir, ctx, cleanup };
}

async function seedUsers(ctx) {
  const pwHash = await hashPassword('StrongPass!2026');
  const mk = async (username, role) => {
    const ins = await ctx.db.run(
      'INSERT INTO users (username, email, password_hash, role, display_name) VALUES (?, ?, ?, ?, ?)',
      [username, `${username}@vyplo.test`, pwHash, role, username]
    );
    const id = ins.lastRowId;
    const cookie = (await createSession(ctx, id, false)).split(';')[0];
    const token = await generateApiToken(ctx, id, `${username}-tok`);
    return { id, cookie, token };
  };
  return {
    admin: await mk('gaadmin', 'admin'),
    editor: await mk('gaeditor', 'editor'),
    author: await mk('gaauthor', 'author'),
    subscriber: await mk('gasubscriber', 'subscriber'),
  };
}

function arrayBufferToBase64(buf) {
  return Buffer.from(new Uint8Array(buf)).toString('base64');
}

function base64UrlToBytes(b64u) {
  const padded = String(b64u)
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(String(b64u).length / 4) * 4, '=');
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

async function generateEphemeralServiceAccount(overrides = {}) {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const b64 = arrayBufferToBase64(pkcs8);
  const lines = b64.match(/.{1,64}/g) || [];
  const privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
  const pemBodySnippet = lines[2] || b64.slice(32, 80);

  const sa = {
    type: 'service_account',
    project_id: 'vyplo-local-qa-2026',
    private_key_id: 'ephemeral-kid-2026',
    private_key: privateKeyPem,
    client_email: 'vyplo-analytics-bot@vyplo-local-qa-2026.iam.gserviceaccount.com',
    client_id: '100000000000000000001',
    auth_uri: 'https://accounts.google.com/o/oauth2/auth',
    token_uri: OAUTH_TOKEN_URL,
    ...overrides,
  };

  return {
    keyPair,
    privateKeyPem,
    pemBodySnippet,
    sa,
    saJson: JSON.stringify(sa),
  };
}

function makeJsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function countMatches(str, regex) {
  return (String(str).match(regex) || []).length;
}

test('1. Real RS256 JWT cryptographic signing and verification with ephemeral RSA-2048 keypair', async () => {
  const { keyPair, sa } = await generateEphemeralServiceAccount();
  const scopes = [GSC_SCOPE, GA4_SCOPE];
  const fixedNowSec = 1766000000;

  const jwt = await createServiceAccountJwt(sa, scopes, fixedNowSec);
  assert.equal(typeof jwt, 'string');
  const parts = jwt.split('.');
  assert.equal(parts.length, 3, 'JWT must have header.payload.signature segments');

  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decoder.decode(base64UrlToBytes(headerB64)));
  const payload = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64)));

  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'JWT');
  assert.equal(payload.iss, sa.client_email);
  assert.equal(payload.aud, OAUTH_TOKEN_URL);
  assert.equal(payload.scope, scopes.join(' '));
  assert.equal(payload.iat, fixedNowSec);
  assert.equal(payload.exp - payload.iat, 3600);

  const signingInput = encoder.encode(`${headerB64}.${payloadB64}`);
  const sigBytes = base64UrlToBytes(sigB64);

  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keyPair.publicKey, sigBytes, signingInput);
  assert.equal(valid, true, 'RS256 JWT signature must verify against the ephemeral RSA-2048 public key');

  // Tampering with the payload MUST invalidate the signature
  const tamperedPayload = Buffer.from(JSON.stringify({ ...payload, exp: payload.iat + 7200 }))
    .toString('base64url');
  const tamperedValid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    keyPair.publicKey,
    sigBytes,
    encoder.encode(`${headerB64}.${tamperedPayload}`)
  );
  assert.equal(tamperedValid, false, 'Tampered JWT payload must fail RS256 verification');
});

test('2. Service account validation, AES-256-GCM encryption, secret redaction, backup isolation & DEMO_MODE guard', async () => {
  const { ctx, cleanup } = createIsolatedEnv();
  try {
    const { admin } = await seedUsers(ctx);
    const { sa, saJson, pemBodySnippet } = await generateEphemeralServiceAccount();

    // Direct normalizer checks
    assert.deepEqual(normalizeGscProperty('sc-domain:Vyplo.TEST'), {
      ok: true,
      value: 'sc-domain:vyplo.test',
      error: '',
    });
    assert.equal(normalizeGscProperty('https://vyplo.test/').ok, true);
    assert.equal(normalizeGscProperty('javascript:alert(1)').ok, false);
    assert.equal(normalizeGscProperty('ftp://vyplo.test').ok, false);
    assert.equal(normalizeGscProperty('https://user:pass@vyplo.test/').ok, false);

    assert.deepEqual(normalizeGa4PropertyId('properties/987654321'), {
      ok: true,
      value: '987654321',
      error: '',
    });
    assert.equal(normalizeGa4PropertyId('G-TEST123456').ok, false);
    assert.equal(normalizeGa4PropertyId('abc').ok, false);

    // Reject invalid service account JSON payloads & property IDs
    const invalidInputs = [
      { label: 'invalid JSON', saJsonRaw: '{not-valid-json', gscProperty: 'sc-domain:vyplo.test' },
      { label: 'JSON array', saJsonRaw: '[]', gscProperty: 'sc-domain:vyplo.test' },
      {
        label: 'non-service-account type',
        saJsonRaw: JSON.stringify({ ...sa, type: 'authorized_user' }),
        gscProperty: 'sc-domain:vyplo.test',
      },
      {
        label: 'non-gserviceaccount email',
        saJsonRaw: JSON.stringify({ ...sa, client_email: 'user@example.com' }),
        gscProperty: 'sc-domain:vyplo.test',
      },
      {
        label: 'corrupt PEM (missing header)',
        saJsonRaw: JSON.stringify({ ...sa, private_key: 'not-a-pem-key' }),
        gscProperty: 'sc-domain:vyplo.test',
      },
      {
        label: 'corrupt PEM (invalid DER body)',
        saJsonRaw: JSON.stringify({
          ...sa,
          private_key: '-----BEGIN PRIVATE KEY-----\nAAAA!!!CORRUPT!!!BBBB\n-----END PRIVATE KEY-----',
        }),
        gscProperty: 'sc-domain:vyplo.test',
      },
      { label: 'invalid ga4PropertyId (G- ID)', saJsonRaw: saJson, ga4PropertyId: 'G-NOTANUMERICID' },
      { label: 'invalid ga4PropertyId (too short)', saJsonRaw: saJson, ga4PropertyId: '123' },
      { label: 'invalid gscProperty (scheme)', saJsonRaw: saJson, gscProperty: 'javascript:alert(1)' },
      { label: 'invalid gscProperty (bare domain)', saJsonRaw: saJson, gscProperty: 'vyplo.test' },
    ];

    for (const tc of invalidInputs) {
      const res = await saveGoogleApiConfig(ctx, tc);
      assert.equal(res.ok, false, `Expected saveGoogleApiConfig to reject ${tc.label}`);
      assert.equal(res.status, 400, `Expected HTTP 400 for ${tc.label}`);
    }

    // Save valid service account JSON
    const saved = await saveGoogleApiConfig(ctx, {
      saJsonRaw: saJson,
      gscProperty: 'sc-domain:vyplo.test',
      ga4PropertyId: 'properties/987654321',
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.status.configured, true);
    assert.equal(saved.status.client_email, sa.client_email);
    assert.equal(saved.status.source, 'db');
    assert.equal(saved.status.gsc_property, 'sc-domain:vyplo.test');
    assert.equal(saved.status.ga4_property_id, '987654321');

    // Confirm DB stores AES-256-GCM ciphertext (never plaintext PRIVATE KEY)
    const rawRow = await ctx.db.first('SELECT value_json FROM settings WHERE key = ?', ['google_api_config']);
    assert.ok(rawRow?.value_json, 'google_api_config row must exist in settings table');
    assert.ok(!rawRow.value_json.includes('PRIVATE KEY'), 'DB row must never contain plaintext PRIVATE KEY');
    assert.ok(!rawRow.value_json.includes(pemBodySnippet), 'DB row must never contain raw PEM body bytes');
    const stored = JSON.parse(rawRow.value_json);
    assert.equal(typeof stored.sa_json_enc, 'string');
    assert.ok(stored.sa_json_enc.startsWith('v2:'), 'sa_json_enc must use v2 AES-256-GCM ciphertext format');
    const firstCiphertext = stored.sa_json_enc;

    // Confirm getGoogleApiPublicStatus never leaks secrets
    const pubStatus = await getGoogleApiPublicStatus(ctx);
    assert.equal(pubStatus.configured, true);
    assert.equal(pubStatus.client_email, sa.client_email);
    assert.equal(pubStatus.source, 'db');
    assert.equal('sa_json_enc' in pubStatus, false, 'Public status must not expose sa_json_enc');
    assert.equal('private_key' in pubStatus, false, 'Public status must not expose private_key');
    const pubStatusStr = JSON.stringify(pubStatus);
    assert.ok(!pubStatusStr.includes(firstCiphertext));
    assert.ok(!pubStatusStr.includes('PRIVATE KEY'));
    assert.ok(!pubStatusStr.includes(pemBodySnippet));

    // Confirm saving blank saJsonRaw preserves existing encrypted key while updating properties
    const updated = await saveGoogleApiConfig(ctx, {
      saJsonRaw: '   ',
      gscProperty: 'https://vyplo.test/',
      ga4PropertyId: '112233445',
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.status.configured, true);
    assert.equal(updated.status.gsc_property, 'https://vyplo.test/');
    assert.equal(updated.status.ga4_property_id, '112233445');

    const rawRowAfter = await ctx.db.first('SELECT value_json FROM settings WHERE key = ?', ['google_api_config']);
    const storedAfter = JSON.parse(rawRowAfter.value_json);
    assert.equal(
      storedAfter.sa_json_enc,
      firstCiphertext,
      'Blank saJsonRaw save must preserve existing encrypted service account key untouched'
    );

    // Seed a cached report so backup export isolation covers google_api_cache as well
    await setSetting(ctx, 'google_api_cache', {
      days: 7,
      startDate: '2026-12-09',
      endDate: '2026-12-15',
      cached_at: new Date().toISOString(),
      gsc: { totals: { clicks: 42 } },
      ga4: null,
      errors: {},
    });

    const assertNoSecrets = (text, label) => {
      assert.ok(!text.includes('PRIVATE KEY'), `${label} must never contain PRIVATE KEY`);
      assert.ok(!text.includes(pemBodySnippet), `${label} must never contain PEM body`);
      assert.ok(!text.includes('sa_json_enc'), `${label} must never contain sa_json_enc`);
      assert.ok(!text.includes(firstCiphertext), `${label} must never contain ciphertext`);
    };

    // GET /api/v1/site redaction
    const resSite = await handleRequest(new Request(`${ORIGIN}/api/v1/site?lang=en`), ctx);
    assert.equal(resSite.status, 200);
    const siteText = await resSite.text();
    assertNoSecrets(siteText, 'GET /api/v1/site');
    assert.ok(!siteText.includes('google_api_config'), 'GET /api/v1/site must never expose google_api_config');
    assert.ok(!siteText.includes('private_key'), 'GET /api/v1/site must never expose private_key');

    // GET /api/v1/settings redaction
    const resSettings = await handleRequest(
      new Request(`${ORIGIN}/api/v1/settings`, {
        headers: { Authorization: `Bearer ${admin.token}` },
      }),
      ctx
    );
    assert.equal(resSettings.status, 200);
    const settingsText = await resSettings.text();
    assertNoSecrets(settingsText, 'GET /api/v1/settings');
    assert.ok(!settingsText.includes('google_api_config'), 'GET /api/v1/settings must never expose google_api_config');
    assert.ok(!settingsText.includes('private_key'), 'GET /api/v1/settings must never expose private_key');

    // GET /admin/settings?tab=analytics HTML redaction
    const resAdminHtml = await handleRequest(
      new Request(`${ORIGIN}/admin/settings?tab=analytics`, {
        headers: { Cookie: admin.cookie },
      }),
      ctx
    );
    assert.equal(resAdminHtml.status, 200);
    const adminHtml = await resAdminHtml.text();
    assertNoSecrets(adminHtml, 'GET /admin/settings?tab=analytics');

    // Backup export strictly excludes google_api_config and google_api_cache
    const resExport = await handleRequest(
      new Request(`${ORIGIN}/api/admin/export`, {
        headers: { Cookie: admin.cookie },
      }),
      ctx
    );
    assert.equal(resExport.status, 200);
    const exportText = await resExport.text();
    assertNoSecrets(exportText, 'GET /api/admin/export');
    const exportJson = JSON.parse(exportText);
    const exportedKeys = (exportJson.settings || []).map((s) => s.key);
    assert.equal(exportedKeys.includes('google_api_config'), false, 'Backup export must exclude google_api_config');
    assert.equal(exportedKeys.includes('google_api_cache'), false, 'Backup export must exclude google_api_cache');
    assert.ok(!exportText.includes('google_api_config'), 'Backup export body must not mention google_api_config');
    assert.ok(!exportText.includes('google_api_cache'), 'Backup export body must not mention google_api_cache');

    // DEMO_MODE blocks all 4 Google API operations with 403 and performs zero outbound calls
    const demoCtx = { ...ctx, env: { ...ctx.env, DEMO_MODE: '1' } };
    const neverFetch = async (u) => {
      throw new Error(`DEMO_MODE must block before fetching ${u}`);
    };
    const dSave = await saveGoogleApiConfig(demoCtx, { saJsonRaw: saJson, gscProperty: 'sc-domain:vyplo.test' });
    assert.equal(dSave.ok, false);
    assert.equal(dSave.status, 403);

    const dDisc = await disconnectGoogleApi(demoCtx);
    assert.equal(dDisc.ok, false);
    assert.equal(dDisc.status, 403);

    const dFetch = await fetchGoogleDashboardReport(demoCtx, {
      days: 7,
      forceRefresh: true,
      retryDelayMs: 0,
      fetchImpl: neverFetch,
    });
    assert.equal(dFetch.ok, false);
    assert.equal(dFetch.status, 403);

    const dInspect = await inspectGoogleUrl(demoCtx, 'https://vyplo.test/en/docs', {
      retryDelayMs: 0,
      fetchImpl: neverFetch,
    });
    assert.equal(dInspect.ok, false);
    assert.equal(dInspect.status, 403);

    // Ensure blocked DEMO_MODE disconnect did not wipe real stored config
    const stillThere = await ctx.db.first('SELECT key FROM settings WHERE key = ?', ['google_api_config']);
    assert.ok(stillThere, 'Blocked DEMO_MODE disconnect must preserve existing config');
  } finally {
    await cleanup();
  }
});

test('3. Mocked GSC (dataState=final), GA4 runReport, 429/5xx retry backoff, caching & URL inspection', async () => {
  const { ctx, cleanup } = createIsolatedEnv();
  try {
    const { saJson } = await generateEphemeralServiceAccount();
    const gscProperty = 'sc-domain:vyplo.test';
    const ga4PropertyId = '555666777';

    const saved = await saveGoogleApiConfig(ctx, { saJsonRaw: saJson, gscProperty, ga4PropertyId });
    assert.equal(saved.ok, true);

    const expectedGscUrl = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(gscProperty)}/searchAnalytics/query`;
    const expectedGa4Url = `https://analyticsdata.googleapis.com/v1beta/properties/${ga4PropertyId}:runReport`;
    const expectedInspectLink =
      'https://search.google.com/search-console/inspect?resource_id=sc-domain:vyplo.test&id=mock-123';

    let runNum = 1;
    let tokenCalls = 0;
    let gscTotalsFailures = 0;
    const allCalls = [];
    const gscPayloads = [];

    const mockFetch = async (url, init = {}) => {
      const target = String(url);
      allCalls.push({ url: target, method: init.method || 'GET' });

      if (target === OAUTH_TOKEN_URL) {
        tokenCalls += 1;
        const params = new URLSearchParams(String(init.body || ''));
        assert.equal(params.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
        const assertion = params.get('assertion') || '';
        assert.equal(assertion.split('.').length, 3, 'Token exchange must send a signed 3-part JWT assertion');

        // Return 429 once on initial token exchange to verify retry backoff
        if (tokenCalls === 1) {
          return makeJsonResponse({ error: 'rate_limit_exceeded', error_description: 'Try again' }, 429);
        }
        return makeJsonResponse({ access_token: 'mock-access-token-2026', token_type: 'Bearer', expires_in: 3600 });
      }

      assert.equal(init.headers?.Authorization, 'Bearer mock-access-token-2026');
      const body = JSON.parse(String(init.body || '{}'));

      if (target === expectedGscUrl) {
        gscPayloads.push(body);
        const dims = Array.isArray(body.dimensions) ? body.dimensions : [];
        if (dims.includes('date')) {
          return makeJsonResponse({
            rows: [
              { keys: ['2026-12-11'], clicks: 15, impressions: 300, ctr: 0.05, position: 8.0 },
              { keys: ['2026-12-15'], clicks: 25, impressions: 500, ctr: 0.05, position: 6.2 },
            ],
          });
        }
        if (dims.length === 0) {
          // Also exercise 503 retry once on GSC totals
          if (gscTotalsFailures === 0) {
            gscTotalsFailures += 1;
            return makeJsonResponse({ error: { message: 'Backend temporarily unavailable' } }, 503);
          }
          return makeJsonResponse({
            rows: [{ clicks: 140 * runNum, impressions: 4200, ctr: 0.0333, position: 6.4 }],
          });
        }
        if (dims[0] === 'query') {
          return makeJsonResponse({
            rows: [{ keys: ['vyplo cms'], clicks: 80, impressions: 1000, ctr: 0.08, position: 2.1 }],
          });
        }
        if (dims[0] === 'page') {
          return makeJsonResponse({
            rows: [{ keys: ['https://vyplo.test/en/docs'], clicks: 95, impressions: 1800, ctr: 0.0528, position: 3.5 }],
          });
        }
      }

      if (target === expectedGa4Url) {
        const dims = Array.isArray(body.dimensions) ? body.dimensions : [];
        if (dims.length === 0) {
          return makeJsonResponse({
            rows: [
              {
                metricValues: [
                  { value: String(320 * runNum) },
                  { value: '240' },
                  { value: '210' },
                  { value: '680' },
                ],
              },
            ],
          });
        }
        if (dims[0]?.name === 'landingPage') {
          return makeJsonResponse({
            rows: [
              {
                dimensionValues: [{ value: '/en/docs' }],
                metricValues: [{ value: '150' }, { value: '120' }, { value: '110' }, { value: '300' }],
              },
            ],
          });
        }
        if (dims[0]?.name === 'sessionSourceMedium') {
          return makeJsonResponse({
            rows: [
              {
                dimensionValues: [{ value: 'google / organic' }],
                metricValues: [{ value: '200' }, { value: '160' }, { value: '145' }, { value: '410' }],
              },
            ],
          });
        }
      }

      if (target === GSC_INSPECT_URL) {
        assert.equal(body.siteUrl, gscProperty);
        assert.equal(body.inspectionUrl, 'https://vyplo.test/en/docs');
        return makeJsonResponse({
          inspectionResult: {
            inspectionResultLink: expectedInspectLink,
            indexStatusResult: {
              verdict: 'PASS',
              coverageState: 'Submitted and indexed',
              lastCrawlTime: '2026-12-15T10:00:00Z',
              googleCanonical: 'https://vyplo.test/en/docs',
              userCanonical: 'https://vyplo.test/en/docs',
            },
          },
        });
      }

      throw new Error(`Unexpected mocked URL: ${target}`);
    };

    // First fetch: hits 429 once on token exchange + 503 once on GSC totals, then succeeds
    const r1 = await fetchGoogleDashboardReport(ctx, {
      days: 7,
      forceRefresh: false,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.cached, false);
    assert.equal(r1.days, 7);
    assert.equal(r1.endDate, '2026-12-15');
    assert.equal(r1.startDate, '2026-12-09');
    assert.equal(tokenCalls, 2, 'Token endpoint should have been retried once after 429');
    assert.equal(gscTotalsFailures, 1, 'GSC totals should have been retried once after 503');
    assert.ok(gscPayloads.length >= 4, 'Expected GSC date probe, totals, queries, and pages calls');
    for (const payload of gscPayloads) {
      assert.equal(payload.dataState, 'final', 'Every GSC query must request dataState: "final"');
    }

    assert.equal(r1.gsc.totals.clicks, 140);
    assert.equal(r1.gsc.totals.impressions, 4200);
    assert.equal(r1.gsc.topQueries[0].query, 'vyplo cms');
    assert.equal(r1.gsc.topPages[0].page, 'https://vyplo.test/en/docs');

    assert.equal(r1.ga4.totals.sessions, 320);
    assert.equal(r1.ga4.totals.activeUsers, 240);
    assert.equal(r1.ga4.totals.engagedSessions, 210);
    assert.equal(r1.ga4.totals.screenPageViews, 680);
    assert.equal(r1.ga4.topPages[0].page, '/en/docs');
    assert.equal(r1.ga4.topSources[0].sourceMedium, 'google / organic');

    const cachedSnapshot = await getCachedGoogleReport(ctx);
    assert.equal(cachedSnapshot?.gsc?.totals?.clicks, 140);

    // Second fetch without forceRefresh returns cached: true with 0 additional HTTP calls
    const callsAfterFirst = allCalls.length;
    const r2 = await fetchGoogleDashboardReport(ctx, {
      days: 7,
      forceRefresh: false,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.cached, true);
    assert.equal(r2.gsc.totals.clicks, 140);
    assert.equal(allCalls.length, callsAfterFirst, 'Cached fetch must make 0 additional HTTP calls');

    // Third fetch with forceRefresh: true and retryDelayMs: 0 bypasses cooldown & fetches fresh data
    runNum = 2;
    const r3 = await fetchGoogleDashboardReport(ctx, {
      days: 7,
      forceRefresh: true,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.cached, false);
    assert.equal(r3.gsc.totals.clicks, 280);
    assert.equal(r3.ga4.totals.sessions, 640);
    assert.ok(allCalls.length > callsAfterFirst, 'forceRefresh must trigger fresh HTTP requests');

    // URL inspection returns exact verdict, coverageState, and inspectionResultLink
    const inspected = await inspectGoogleUrl(ctx, 'https://vyplo.test/en/docs', {
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });
    assert.equal(inspected.ok, true);
    assert.equal(inspected.verdict, 'PASS');
    assert.equal(inspected.coverageState, 'Submitted and indexed');
    assert.equal(inspected.inspectionResultLink, expectedInspectLink);

    // disconnectGoogleApi wipes both config and cache
    const disc = await disconnectGoogleApi(ctx);
    assert.equal(disc.ok, true);
    assert.equal(
      await ctx.db.first('SELECT key FROM settings WHERE key = ?', ['google_api_config']),
      null,
      'disconnectGoogleApi must delete google_api_config'
    );
    assert.equal(
      await ctx.db.first('SELECT key FROM settings WHERE key = ?', ['google_api_cache']),
      null,
      'disconnectGoogleApi must delete google_api_cache'
    );
    assert.equal(await getCachedGoogleReport(ctx), null);
    assert.equal((await getGoogleApiPublicStatus(ctx)).configured, false);
  } finally {
    await cleanup();
  }
});

test('4. 3-mode analytics SSR parity (fullstack, static_host, headless), GTM, Consent Mode v2 & PATCH /api/v1/settings', async () => {
  const analytics = {
    gtm_id: 'GTM-AB12CD',
    ga4_id: 'G-TEST123456',
    gsc_verification: 'verify_token_2026_abc',
    consent_mode_v2: true,
  };
  const consentDefaultRe = /gtag\s*\(\s*['"]consent['"]\s*,\s*['"]default['"]/i;
  const deniedStorageRe = /analytics_storage['"]?\s*:\s*['"]denied['"]/i;

  // 4A. Fullstack renderer: renderAnalyticsHeadTags
  assert.equal(renderAnalyticsHeadTags(analytics, true), '', 'Preview mode must emit no analytics tags');

  const fullstackTags = renderAnalyticsHeadTags(analytics, false);
  assert.match(fullstackTags, consentDefaultRe, 'Must emit Consent Mode v2 default call');
  assert.match(fullstackTags, deniedStorageRe, 'Consent Mode v2 must default analytics_storage to denied');
  assert.match(fullstackTags, /GTM-AB12CD/);
  assert.match(fullstackTags, /gtm\.js/i);
  assert.match(fullstackTags, /G-TEST123456/);
  assert.match(fullstackTags, /gtag\/js/i);
  assert.match(fullstackTags, /<meta\s+name="google-site-verification"\s+content="verify_token_2026_abc"/i);

  const consentIdx = fullstackTags.search(consentDefaultRe);
  const gtmIdx = fullstackTags.indexOf('GTM-AB12CD');
  const ga4Idx = fullstackTags.indexOf('G-TEST123456');
  assert.ok(consentIdx >= 0 && gtmIdx > consentIdx, 'Consent Mode v2 default must appear BEFORE GTM');
  assert.ok(consentIdx >= 0 && ga4Idx > consentIdx, 'Consent Mode v2 default must appear BEFORE GA4');

  // Consent disabled omits consent default script
  const noConsentTags = renderAnalyticsHeadTags({ ...analytics, consent_mode_v2: false }, false);
  assert.doesNotMatch(noConsentTags, consentDefaultRe);

  // Invalid / XSS IDs must be silently ignored
  const xssTags = renderAnalyticsHeadTags(
    {
      gtm_id: 'GTM-12"><script>alert(1)</script>',
      ga4_id: "G-12';alert(1)//",
      gsc_verification: 'abc"><img src=x onerror=alert(1)>',
      plausible_domain: 'evil.com" onload="alert(1)',
      meta_pixel_id: '123abc',
      tiktok_pixel_id: '<script>',
      snapchat_pixel_id: 'not-a-uuid',
      consent_mode_v2: false,
    },
    false
  );
  assert.equal(xssTags.trim(), '', 'Invalid/XSS analytics IDs must produce empty output');

  const cleanHtml = '<!doctype html><html><head><meta charset="utf-8"><title>Home</title></head><body><h1>Hi</h1></body></html>';
  const preExistingHtml =
    '<!doctype html><html><head><meta charset="utf-8"><title>Home</title>' +
    '<meta name="google-site-verification" content="verify_token_2026_abc">' +
    '<script src="/assets/vyplo-consent.js" defer></script>' +
    '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-AB12CD" async></script>' +
    '</head><body><h1>Hi</h1></body></html>';

  // 4B. Static-host overlays: applyStaticPageOverlay & applyDynamicFrontendHeadOverlay
  for (const [label, renderFn] of [
    ['applyStaticPageOverlay', (html) => applyStaticPageOverlay(html, { lang: 'en', injectEmbed: false, analytics })],
    [
      'applyDynamicFrontendHeadOverlay',
      (html) => applyDynamicFrontendHeadOverlay(html, { title: 'Home', lang: 'en', injectEmbed: false, analytics }),
    ],
  ]) {
    const injected = renderFn(cleanHtml);
    assert.match(injected, consentDefaultRe, `${label} must inject Consent Mode v2 default`);
    assert.match(injected, /GTM-AB12CD/, `${label} must inject GTM`);
    assert.match(injected, /G-TEST123456/, `${label} must inject GA4`);
    assert.match(injected, /google-site-verification/i, `${label} must inject GSC meta`);

    const deduped = renderFn(preExistingHtml);
    assert.equal(countMatches(deduped, /google-site-verification/gi), 1, `${label} must deduplicate google-site-verification`);
    assert.equal(countMatches(deduped, /gtm\.js/gi), 1, `${label} must deduplicate gtm.js`);
    assert.equal(countMatches(deduped, /vyplo-consent/gi), 1, `${label} must deduplicate vyplo-consent`);
    assert.doesNotMatch(deduped, consentDefaultRe, `${label} must not inject duplicate consent default when vyplo-consent exists`);
  }

  // 4C. Headless runtime: renderVyploAnalyticsHeadTags & applyVyploHtmlRuntime
  const sitePayload = { analytics };
  const headlessTags = renderVyploAnalyticsHeadTags(sitePayload);
  assert.match(headlessTags, consentDefaultRe, 'renderVyploAnalyticsHeadTags must emit Consent Mode v2 default');
  assert.match(headlessTags, /GTM-AB12CD/);
  assert.match(headlessTags, /G-TEST123456/);
  assert.match(headlessTags, /verify_token_2026_abc/);
  assert.ok(headlessTags.search(consentDefaultRe) < headlessTags.indexOf('GTM-AB12CD'));
  assert.ok(headlessTags.search(consentDefaultRe) < headlessTags.indexOf('G-TEST123456'));

  const headlessInjected = applyVyploHtmlRuntime(cleanHtml, sitePayload, {});
  assert.match(headlessInjected, /GTM-AB12CD/);
  assert.match(headlessInjected, /G-TEST123456/);
  assert.match(headlessInjected, /verify_token_2026_abc/);
  assert.match(headlessInjected, consentDefaultRe);

  const headlessDeduped = applyVyploHtmlRuntime(preExistingHtml, sitePayload, {});
  assert.equal(countMatches(headlessDeduped, /google-site-verification/gi), 1, 'applyVyploHtmlRuntime must deduplicate google-site-verification');
  assert.equal(countMatches(headlessDeduped, /gtm\.js/gi), 1, 'applyVyploHtmlRuntime must deduplicate gtm.js');
  assert.equal(countMatches(headlessDeduped, /vyplo-consent/gi), 1, 'applyVyploHtmlRuntime must deduplicate vyplo-consent');
  assert.doesNotMatch(headlessDeduped, consentDefaultRe, 'applyVyploHtmlRuntime must not duplicate consent default when vyplo-consent exists');

  // 4D. REST API v1: PATCH /api/v1/settings & GET /api/v1/site
  const { ctx, cleanup } = createIsolatedEnv();
  try {
    const { admin } = await seedUsers(ctx);
    const patchOk = await handleRequest(
      new Request(`${ORIGIN}/api/v1/settings`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${admin.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          analytics,
          enable_internal_analytics: true,
        }),
      }),
      ctx
    );
    assert.equal(patchOk.status, 200);
    const patchOkJson = await patchOk.json();
    assert.equal(patchOkJson.ok, true);

    const resSite = await handleRequest(new Request(`${ORIGIN}/api/v1/site?lang=en`), ctx);
    assert.equal(resSite.status, 200);
    const siteJson = await resSite.json();
    assert.equal(siteJson.ok, true);
    assert.equal(siteJson.data.enable_internal_analytics, true);
    assert.equal(siteJson.data.analytics.gtm_id, 'GTM-AB12CD');
    assert.equal(siteJson.data.analytics.ga4_id, 'G-TEST123456');
    assert.equal(siteJson.data.analytics.gsc_verification, 'verify_token_2026_abc');
    assert.equal(siteJson.data.analytics.consent_mode_v2, true);
    assert.equal(siteJson.data.analytics.google_api_config, undefined);
    assert.equal(siteJson.data.analytics.private_key, undefined);

    // Reject invalid gtm_id with 400
    for (const badGtm of ['INVALID-GTM', 'GTM-12"><script>alert(1)</script>']) {
      const patchBad = await handleRequest(
        new Request(`${ORIGIN}/api/v1/settings`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${admin.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ analytics: { gtm_id: badGtm } }),
        }),
        ctx
      );
      assert.equal(patchBad.status, 400, `PATCH /api/v1/settings must reject invalid gtm_id: ${badGtm}`);
    }
  } finally {
    await cleanup();
  }
});

test('5. RBAC, CSRF and DEMO_MODE enforcement on /api/admin/google/*', async () => {
  const { ctx, cleanup } = createIsolatedEnv();
  try {
    const { admin, editor, author, subscriber } = await seedUsers(ctx);

    const postGoogle = (endpoint, { cookie = '', origin = null, body = {}, targetCtx = ctx } = {}) => {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (cookie) headers.Cookie = cookie;
      if (origin !== null) headers.Origin = origin;
      return handleRequest(
        new Request(`${ORIGIN}${endpoint}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
        }),
        targetCtx
      );
    };

    const allEndpoints = [
      '/api/admin/google/save',
      '/api/admin/google/disconnect',
      '/api/admin/google/refresh',
      '/api/admin/google/inspect',
    ];

    // Unauthenticated POST -> 401
    for (const ep of allEndpoints) {
      const r = await postGoogle(ep, { origin: ORIGIN });
      assert.equal(r.status, 401, `Unauthenticated POST ${ep} must return 401`);
    }

    // Cross-origin & missing-Origin/Referer CSRF checks -> 403
    for (const ep of allEndpoints) {
      const rCross = await postGoogle(ep, { cookie: admin.cookie, origin: 'https://attacker.evil' });
      assert.equal(rCross.status, 403, `Cross-origin POST ${ep} must return 403`);

      const rMissing = await postGoogle(ep, { cookie: admin.cookie, origin: null });
      assert.equal(rMissing.status, 403, `Missing-Origin POST ${ep} must return 403`);
    }

    // Author & subscriber are blocked from /save and /disconnect (403)
    for (const [roleName, user] of [
      ['author', author],
      ['subscriber', subscriber],
    ]) {
      for (const ep of allEndpoints) {
        const r = await postGoogle(ep, { cookie: user.cookie, origin: ORIGIN });
        assert.equal(r.status, 403, `${roleName} POST ${ep} must return 403`);
      }
    }

    // Editor is blocked from /save & /disconnect (403), but allowed to invoke /refresh & /inspect (400 when unconfigured)
    assert.equal((await postGoogle('/api/admin/google/save', { cookie: editor.cookie, origin: ORIGIN })).status, 403);
    assert.equal(
      (await postGoogle('/api/admin/google/disconnect', { cookie: editor.cookie, origin: ORIGIN })).status,
      403
    );

    const edRefresh = await postGoogle('/api/admin/google/refresh', {
      cookie: editor.cookie,
      origin: ORIGIN,
      body: { days: 7 },
    });
    assert.notEqual(edRefresh.status, 401);
    assert.notEqual(edRefresh.status, 403, 'Editor must be permitted to call /api/admin/google/refresh');
    assert.equal(edRefresh.status, 400, 'Unconfigured /api/admin/google/refresh should return 400');

    const edInspect = await postGoogle('/api/admin/google/inspect', {
      cookie: editor.cookie,
      origin: ORIGIN,
      body: { url: 'https://vyplo.test/en/docs' },
    });
    assert.notEqual(edInspect.status, 401);
    assert.notEqual(edInspect.status, 403, 'Editor must be permitted to call /api/admin/google/inspect');
    assert.equal(edInspect.status, 400, 'Unconfigured /api/admin/google/inspect should return 400');

    // DEMO_MODE blocks admin POSTs to all /api/admin/google/* routes with 403
    const demoCtx = { ...ctx, env: { ...ctx.env, DEMO_MODE: '1' } };
    for (const ep of allEndpoints) {
      const rDemo = await postGoogle(ep, { cookie: admin.cookie, origin: ORIGIN, targetCtx: demoCtx });
      assert.equal(rDemo.status, 403, `DEMO_MODE POST ${ep} must return 403`);
    }
  } finally {
    await cleanup();
  }
});
