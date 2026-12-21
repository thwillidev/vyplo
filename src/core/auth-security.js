/**
 * Vyplo Lot 5B — Zero-Dependency Account Security Cryptography Core
 * 100% Web Crypto API (Cloudflare Workers + Node.js 22+ portable):
 * - AES-256-GCM TOTP secret encryption at rest
 * - RFC 6238 / RFC 4226 TOTP (SHA-1, 6 digits, 30s) with strict anti-replay
 * - Unbiased Recovery Codes (salted SHA-256 single-use hashes)
 * - W3C WebAuthn / FIDO2 Passkey verification (CBOR + COSE ES256/RS256 -> SPKI + ECDSA/RSA verify)
 * - Atomic DB auth challenge helpers (webauthn_reg, webauthn_login, totp_pending)
 */

import { sha256Hex, timingSafeEqualStr } from './security.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (unbiased byte & 31)

// ASN.1 DER SubjectPublicKeyInfo prefix for uncompressed P-256 EC public key (0x04 || x(32) || y(32))
const P256_SPKI_PREFIX = new Uint8Array([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
]);

// ASN.1 DER AlgorithmIdentifier for rsaEncryption (1.2.840.113549.1.1.1 + NULL)
const RSA_ALG_ID = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);

export function toBase64Url(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(str) {
  if (typeof str !== 'string' || !str) return null;
  const clean = str.trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return null;
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function randomBase64Url(numBytes = 32) {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(numBytes)));
}

export function toBase32(bytes) {
  let bits = 0;
  let val = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    val = (val << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(val << (5 - bits)) & 31];
  }
  return out;
}

export function fromBase32(str) {
  const clean = String(str || '').toUpperCase().replace(/[\s=-]+/g, '');
  if (!clean) return new Uint8Array(0);
  let bits = 0;
  let val = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) return null;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

async function sha256Bytes(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(buf);
}

function constantTimeBytesEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ---------- AES-256-GCM Encryption for Secrets at Rest ----------

async function deriveAesKeyLegacyV1(sessionSecret) {
  if (typeof sessionSecret !== 'string' || sessionSecret.trim().length < 16) {
    throw new Error('Invalid or missing SESSION_SECRET for encryption');
  }
  const raw = await sha256Bytes(`vyplo-totp-aes-v1:${sessionSecret}`);
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function deriveAesKeyHkdfV2(sessionSecret, purpose = 'default') {
  if (typeof sessionSecret !== 'string' || sessionSecret.trim().length < 16) {
    throw new Error('Invalid or missing SESSION_SECRET for encryption');
  }
  const ikm = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(sessionSecret),
    'HKDF',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new TextEncoder().encode('vyplo-hkdf-salt-v2'),
      info: new TextEncoder().encode(`vyplo:aes:${purpose}:v2`),
    },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecret(plaintext, sessionSecret, { purpose = 'default', aad = '' } = {}) {
  const key = await deriveAesKeyHkdfV2(sessionSecret, purpose);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const hasAad = aad !== undefined && aad !== null && String(aad) !== '';
  const params = hasAad
    ? { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(String(aad)) }
    : { name: 'AES-GCM', iv };
  const ct = await crypto.subtle.encrypt(
    params,
    key,
    new TextEncoder().encode(String(plaintext))
  );
  return `v2:${toBase64Url(iv)}:${toBase64Url(new Uint8Array(ct))}`;
}

export async function decryptSecret(
  stored,
  sessionSecret,
  { purpose = 'default', aad = '', allowLegacyV1 = undefined } = {}
) {
  if (typeof stored !== 'string') return null;
  const hasAad = aad !== undefined && aad !== null && String(aad) !== '';
  if (stored.startsWith('v2:')) {
    const parts = stored.split(':');
    if (parts.length !== 3) return null;
    const iv = fromBase64Url(parts[1]);
    const ct = fromBase64Url(parts[2]);
    if (!iv || iv.length !== 12 || !ct || ct.length < 16) return null;
    try {
      const key = await deriveAesKeyHkdfV2(sessionSecret, purpose);
      const params = hasAad
        ? { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(String(aad)) }
        : { name: 'AES-GCM', iv };
      const pt = await crypto.subtle.decrypt(params, key, ct);
      return new TextDecoder().decode(pt);
    } catch {
      return null;
    }
  }
  if (!stored.startsWith('v1:')) return null;
  // Block silent cross-purpose / AAD bypass via legacy v1: downgrade unless explicitly opted in
  const hasScopedContext =
    (typeof purpose === 'string' && purpose.trim() !== '' && purpose !== 'default') || hasAad;
  const legacyAllowed = allowLegacyV1 === true || (!hasScopedContext && allowLegacyV1 !== false);
  if (!legacyAllowed) return null;
  const parts = stored.split(':');
  if (parts.length !== 3) return null;
  const iv = fromBase64Url(parts[1]);
  const ct = fromBase64Url(parts[2]);
  if (!iv || iv.length !== 12 || !ct || ct.length < 16) return null;
  try {
    const key = await deriveAesKeyLegacyV1(sessionSecret);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}

// ---------- RFC 6238 TOTP (SHA-1, 6 digits, 30s) ----------

export function generateTotpSecret() {
  return toBase32(crypto.getRandomValues(new Uint8Array(20)));
}

export function buildOtpAuthUri({ issuer = 'Vyplo', accountName = 'admin', secret }) {
  const cleanIssuer = Array.from(String(issuer || 'Vyplo').replace(/[:\r\n]/g, ' ').trim()).slice(0, 28).join('') || 'Vyplo';
  const safeIssuer = encodeURIComponent(cleanIssuer).length <= 28 ? cleanIssuer : 'Vyplo';
  let acctChars = Array.from(String(accountName || 'admin').replace(/[\r\n]/g, '').trim()).slice(0, 52);
  let safeAccount = acctChars.join('') || 'admin';
  while (acctChars.length > 1 && encodeURIComponent(safeAccount).length > 52) {
    acctChars.pop();
    safeAccount = acctChars.join('');
  }
  const label = `${encodeURIComponent(safeIssuer)}:${encodeURIComponent(safeAccount)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(safeIssuer)}&algorithm=SHA1&digits=6&period=30`;
}

export async function generateTotpCode(secretBase32, timeStep) {
  const keyBytes = fromBase32(secretBase32);
  if (!keyBytes || keyBytes.length < 10) throw new Error('Invalid TOTP secret');
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const hi = Math.floor(timeStep / 0x100000000);
  const lo = timeStep >>> 0;
  view.setUint32(0, hi, false);
  view.setUint32(4, lo, false);

  const hmacKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, counterBuf));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return String(binCode % 1000000).padStart(6, '0');
}

export async function verifyTotpCode(secretBase32, rawCode, { lastUsedStep = 0, window = 1, nowMs = Date.now() } = {}) {
  const code = String(rawCode || '').replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(code)) return { ok: false };
  const currentStep = Math.floor(nowMs / 30000);
  const minStep = Number(lastUsedStep || 0);
  let sawReplay = false;
  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    if (step <= 0) continue;
    try {
      const expected = await generateTotpCode(secretBase32, step);
      if (timingSafeEqualStr(code, expected)) {
        if (step <= minStep) {
          sawReplay = true;
          continue;
        }
        return { ok: true, step };
      }
    } catch {
      return { ok: false };
    }
  }
  return sawReplay ? { ok: false, replayed: true } : { ok: false };
}

// ---------- Recovery Codes (One-Time Salted SHA-256) ----------

export function generateRecoveryCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    const rnd = crypto.getRandomValues(new Uint8Array(8));
    let s = '';
    for (let j = 0; j < 8; j++) s += RECOVERY_ALPHABET[rnd[j] & 31];
    codes.push(`${s.slice(0, 4)}-${s.slice(4)}`);
  }
  return codes;
}

export async function hashRecoveryCode(code, sessionSecret, userId) {
  const normalized = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 6) return '';
  return sha256Hex(`vy-recovery-v1:${sessionSecret}:${userId}:${normalized}`);
}

export async function consumeRecoveryCode(hashes, rawCode, sessionSecret, userId) {
  if (!Array.isArray(hashes) || !hashes.length) return { matched: false, remainingHashes: [] };
  const candidate = await hashRecoveryCode(rawCode, sessionSecret, userId);
  if (!candidate) return { matched: false, remainingHashes: hashes };
  let matchedIdx = -1;
  for (let i = 0; i < hashes.length; i++) {
    if (typeof hashes[i] === 'string' && timingSafeEqualStr(hashes[i], candidate)) {
      matchedIdx = i;
    }
  }
  if (matchedIdx === -1) return { matched: false, remainingHashes: hashes };
  const remainingHashes = hashes.filter((_, idx) => idx !== matchedIdx);
  return { matched: true, remainingHashes };
}

// ---------- Minimal Safe CBOR Decoder (RFC 8949 subset for WebAuthn) ----------

export function decodeCbor(bytes, startOffset = 0, maxDepth = 16) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = startOffset;

  function readUint(addInfo) {
    if (addInfo < 24) return addInfo;
    if (addInfo === 24) {
      if (offset + 1 > bytes.length) throw new Error('CBOR truncated');
      return bytes[offset++];
    }
    if (addInfo === 25) {
      if (offset + 2 > bytes.length) throw new Error('CBOR truncated');
      const v = view.getUint16(offset, false);
      offset += 2;
      return v;
    }
    if (addInfo === 26) {
      if (offset + 4 > bytes.length) throw new Error('CBOR truncated');
      const v = view.getUint32(offset, false);
      offset += 4;
      return v;
    }
    throw new Error('Unsupported CBOR integer length');
  }

  function readItem(depth) {
    if (depth > maxDepth) throw new Error('CBOR depth exceeded');
    if (offset >= bytes.length) throw new Error('CBOR unexpected EOF');
    const initial = bytes[offset++];
    const major = initial >>> 5;
    const addInfo = initial & 0x1f;

    if (major === 0) return readUint(addInfo);
    if (major === 1) return -1 - readUint(addInfo);
    if (major === 2) {
      const len = readUint(addInfo);
      if (offset + len > bytes.length) throw new Error('CBOR bstr truncated');
      const slice = bytes.slice(offset, offset + len);
      offset += len;
      return slice;
    }
    if (major === 3) {
      const len = readUint(addInfo);
      if (offset + len > bytes.length) throw new Error('CBOR tstr truncated');
      const text = new TextDecoder().decode(bytes.subarray(offset, offset + len));
      offset += len;
      return text;
    }
    if (major === 4) {
      const len = readUint(addInfo);
      if (len > 256) throw new Error('CBOR array too large');
      const arr = [];
      for (let i = 0; i < len; i++) arr.push(readItem(depth + 1));
      return arr;
    }
    if (major === 5) {
      const len = readUint(addInfo);
      if (len > 256) throw new Error('CBOR map too large');
      const map = new Map();
      for (let i = 0; i < len; i++) {
        const k = readItem(depth + 1);
        const v = readItem(depth + 1);
        map.set(k, v);
      }
      return map;
    }
    if (major === 7) {
      if (addInfo === 20) return false;
      if (addInfo === 21) return true;
      if (addInfo === 22) return null;
      if (addInfo === 23) return undefined;
      throw new Error('Unsupported CBOR simple value');
    }
    throw new Error('Unsupported CBOR major type');
  }

  const value = readItem(0);
  return { value, bytesRead: offset - startOffset };
}

// ---------- ASN.1 DER Helpers for COSE -> SPKI & ECDSA Signature ----------

function encodeDerLen(len) {
  if (len < 0x80) return new Uint8Array([len]);
  if (len < 0x100) return new Uint8Array([0x81, len]);
  if (len < 0x10000) return new Uint8Array([0x82, (len >>> 8) & 0xff, len & 0xff]);
  throw new Error('DER length too large');
}

function encodeDerTag(tag, content) {
  return concatBytes(new Uint8Array([tag]), encodeDerLen(content.length), content);
}

function encodeDerInteger(unsignedBytes) {
  let i = 0;
  while (i < unsignedBytes.length - 1 && unsignedBytes[i] === 0) i++;
  const trimmed = unsignedBytes.subarray(i);
  const needsZero = (trimmed[0] & 0x80) !== 0;
  const content = needsZero ? concatBytes(new Uint8Array([0x00]), trimmed) : trimmed;
  return encodeDerTag(0x02, content);
}

export function coseKeyToSpki(coseMap) {
  if (!(coseMap instanceof Map)) return null;
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);
  // ES256: EC2 (2), P-256 (crv=1), alg=-7
  if (kty === 2 && alg === -7 && coseMap.get(-1) === 1) {
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) return null;
    const spki = concatBytes(P256_SPKI_PREFIX, new Uint8Array([0x04]), x, y);
    return { alg: -7, spki };
  }
  // RS256: RSA (3), alg=-257 (enforce true >= 2048-bit modulus after stripping leading zeros)
  if (kty === 3 && alg === -257) {
    const rawN = coseMap.get(-1);
    const rawE = coseMap.get(-2);
    if (!(rawN instanceof Uint8Array) || !(rawE instanceof Uint8Array) || rawN.length < 256 || rawE.length < 1) return null;
    let ni = 0;
    while (ni < rawN.length && rawN[ni] === 0) ni++;
    const sigN = rawN.subarray(ni);
    let ei = 0;
    while (ei < rawE.length && rawE[ei] === 0) ei++;
    const sigE = rawE.subarray(ei);
    if (
      sigN.length < 256 ||
      (sigN.length === 256 && (sigN[0] & 0x80) === 0) ||
      sigN.length > 512 ||
      sigE.length < 1 ||
      sigE.length > 8
    ) {
      return null;
    }
    if ((sigE[sigE.length - 1] & 1) === 0 || (sigE.length === 1 && sigE[0] < 3)) return null;
    const rsaPubSeq = encodeDerTag(0x30, concatBytes(encodeDerInteger(sigN), encodeDerInteger(sigE)));
    const bitString = encodeDerTag(0x03, concatBytes(new Uint8Array([0x00]), rsaPubSeq));
    const spki = encodeDerTag(0x30, concatBytes(RSA_ALG_ID, bitString));
    return { alg: -257, spki };
  }
  return null;
}

export function derEcdsaToRaw(der) {
  if (!(der instanceof Uint8Array) || der.length < 8 || der[0] !== 0x30) return null;
  let off = 1;
  let seqLen = der[off++];
  if (seqLen & 0x80) {
    const nBytes = seqLen & 0x7f;
    if (nBytes !== 1 || off >= der.length) return null;
    seqLen = der[off++];
    // Reject non-minimal long-form DER length
    if (seqLen < 0x80) return null;
  }
  if (off + seqLen !== der.length) return null;

  function readInt32() {
    if (off >= der.length || der[off++] !== 0x02) return null;
    if (off >= der.length) return null;
    const len = der[off++];
    if (len === 0 || len > 33 || off + len > der.length) return null;
    let slice = der.subarray(off, off + len);
    off += len;
    // Reject negative DER integers
    if ((slice[0] & 0x80) !== 0) return null;
    // Reject non-minimal leading zero padding
    if (slice.length > 1 && slice[0] === 0x00 && (slice[1] & 0x80) === 0) return null;
    if (slice[0] === 0x00) {
      slice = slice.subarray(1);
    }
    if (slice.length === 0 || slice.length > 32) return null;
    // Reject zero r or s
    if (slice.every((b) => b === 0)) return null;
    const out = new Uint8Array(32);
    out.set(slice, 32 - slice.length);
    return out;
  }

  const r = readInt32();
  const s = readInt32();
  if (!r || !s || off !== der.length) return null;
  return concatBytes(r, s);
}

async function importWebAuthnPublicKey(spkiBytes, alg) {
  if (alg === -7) {
    return crypto.subtle.importKey('spki', spkiBytes, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  }
  if (alg === -257) {
    return crypto.subtle.importKey('spki', spkiBytes, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  }
  throw new Error('Unsupported WebAuthn algorithm');
}

// ---------- WebAuthn Registration & Assertion Verification ----------

export async function verifyWebAuthnRegistration({
  credentialId = '',
  clientDataJSON,
  attestationObject,
  expectedChallenge,
  expectedOrigin,
  expectedRpId,
  requireUserVerification = true,
}) {
  if (
    typeof expectedChallenge !== 'string' || !expectedChallenge ||
    typeof expectedOrigin !== 'string' || !expectedOrigin ||
    typeof expectedRpId !== 'string' || !expectedRpId
  ) {
    return { ok: false, error: 'Missing WebAuthn verification parameters' };
  }
  const clientBytes = fromBase64Url(clientDataJSON);
  const attBytes = fromBase64Url(attestationObject);
  if (!clientBytes || !attBytes || attBytes.length > 65536) {
    return { ok: false, error: 'Invalid WebAuthn registration payload' };
  }

  let clientData;
  try {
    clientData = JSON.parse(new TextDecoder().decode(clientBytes));
  } catch {
    return { ok: false, error: 'Invalid clientDataJSON' };
  }
  if (!clientData || typeof clientData !== 'object') return { ok: false, error: 'Invalid clientDataJSON' };
  if (clientData.type !== 'webauthn.create') return { ok: false, error: 'Unexpected WebAuthn ceremony type' };
  if (!timingSafeEqualStr(String(clientData.challenge || ''), expectedChallenge)) {
    return { ok: false, error: 'WebAuthn challenge mismatch' };
  }
  if (clientData.origin !== expectedOrigin) {
    return { ok: false, error: 'WebAuthn origin mismatch' };
  }
  if (clientData.crossOrigin !== undefined && clientData.crossOrigin !== false) {
    return { ok: false, error: 'Cross-origin WebAuthn registration rejected' };
  }

  let attObj;
  try {
    attObj = decodeCbor(attBytes).value;
  } catch {
    return { ok: false, error: 'Invalid attestationObject CBOR' };
  }
  if (!(attObj instanceof Map)) return { ok: false, error: 'Malformed attestationObject' };
  const authData = attObj.get('authData');
  if (!(authData instanceof Uint8Array) || authData.length < 55) {
    return { ok: false, error: 'Truncated authenticatorData' };
  }

  const expectedRpHash = await sha256Bytes(expectedRpId);
  if (!constantTimeBytesEqual(authData.subarray(0, 32), expectedRpHash)) {
    return { ok: false, error: 'WebAuthn RP ID hash mismatch' };
  }

  const flags = authData[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  const attestedCredData = (flags & 0x40) !== 0;
  if (!userPresent) return { ok: false, error: 'User presence flag not set' };
  if (requireUserVerification && !userVerified) return { ok: false, error: 'User verification flag not set' };
  if (!attestedCredData) return { ok: false, error: 'Missing attested credential data' };

  const view = new DataView(authData.buffer, authData.byteOffset, authData.byteLength);
  const signCount = view.getUint32(33, false);

  // Attested Credential Data: AAGUID (16) + credIdLen (2) + credId + COSE key
  const credIdLen = view.getUint16(53, false);
  if (credIdLen < 1 || credIdLen > 1023 || 55 + credIdLen >= authData.length) {
    return { ok: false, error: 'Invalid credential ID length' };
  }
  const credIdBytes = authData.subarray(55, 55 + credIdLen);
  const derivedCredId = toBase64Url(credIdBytes);
  if (credentialId && !timingSafeEqualStr(String(credentialId), derivedCredId)) {
    return { ok: false, error: 'Credential ID mismatch' };
  }

  let coseMap;
  try {
    coseMap = decodeCbor(authData, 55 + credIdLen).value;
  } catch {
    return { ok: false, error: 'Invalid COSE public key' };
  }
  const parsedKey = coseKeyToSpki(coseMap);
  if (!parsedKey) {
    return { ok: false, error: 'Unsupported passkey algorithm (ES256/RS256 required)' };
  }

  // Validate key imports cleanly into Web Crypto before persisting
  try {
    await importWebAuthnPublicKey(parsedKey.spki, parsedKey.alg);
  } catch {
    return { ok: false, error: 'Invalid WebAuthn public key material' };
  }

  return {
    ok: true,
    credentialId: derivedCredId,
    publicKeySpki: toBase64Url(parsedKey.spki),
    alg: parsedKey.alg,
    signCount,
    userVerified,
  };
}

export async function verifyWebAuthnAssertion({
  clientDataJSON,
  authenticatorData,
  signature,
  expectedChallenge,
  expectedOrigin,
  expectedRpId,
  storedPublicKeySpki,
  storedAlg,
  storedSignCount = 0,
  requireUserVerification = true,
}) {
  if (
    typeof expectedChallenge !== 'string' || !expectedChallenge ||
    typeof expectedOrigin !== 'string' || !expectedOrigin ||
    typeof expectedRpId !== 'string' || !expectedRpId
  ) {
    return { ok: false, error: 'Missing WebAuthn verification parameters' };
  }
  const clientBytes = fromBase64Url(clientDataJSON);
  const authData = fromBase64Url(authenticatorData);
  const sigBytes = fromBase64Url(signature);
  const spkiBytes = fromBase64Url(storedPublicKeySpki);
  if (!clientBytes || !authData || !sigBytes || !spkiBytes || authData.length < 37) {
    return { ok: false, error: 'Invalid WebAuthn assertion payload' };
  }

  let clientData;
  try {
    clientData = JSON.parse(new TextDecoder().decode(clientBytes));
  } catch {
    return { ok: false, error: 'Invalid clientDataJSON' };
  }
  if (!clientData || typeof clientData !== 'object') return { ok: false, error: 'Invalid clientDataJSON' };
  if (clientData.type !== 'webauthn.get') return { ok: false, error: 'Unexpected WebAuthn assertion type' };
  if (!timingSafeEqualStr(String(clientData.challenge || ''), expectedChallenge)) {
    return { ok: false, error: 'WebAuthn challenge mismatch' };
  }
  if (clientData.origin !== expectedOrigin) {
    return { ok: false, error: 'WebAuthn origin mismatch' };
  }
  if (clientData.crossOrigin !== undefined && clientData.crossOrigin !== false) {
    return { ok: false, error: 'Cross-origin WebAuthn assertion rejected' };
  }

  const expectedRpHash = await sha256Bytes(expectedRpId);
  if (!constantTimeBytesEqual(authData.subarray(0, 32), expectedRpHash)) {
    return { ok: false, error: 'WebAuthn RP ID hash mismatch' };
  }

  const flags = authData[32];
  const userVerified = (flags & 0x04) !== 0;
  if ((flags & 0x01) === 0) return { ok: false, error: 'User presence flag not set' };
  if (requireUserVerification && !userVerified) return { ok: false, error: 'User verification flag not set' };

  const view = new DataView(authData.buffer, authData.byteOffset, authData.byteLength);
  const newSignCount = view.getUint32(33, false);

  const clientHash = await sha256Bytes(clientBytes);
  const signedData = concatBytes(authData, clientHash);

  let verified = false;
  try {
    const pubKey = await importWebAuthnPublicKey(spkiBytes, Number(storedAlg));
    if (Number(storedAlg) === -7) {
      const rawSig = derEcdsaToRaw(sigBytes);
      if (!rawSig) return { ok: false, error: 'Invalid ECDSA signature encoding' };
      verified = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey, rawSig, signedData);
    } else if (Number(storedAlg) === -257) {
      verified = await crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, pubKey, sigBytes, signedData);
    }
  } catch {
    verified = false;
  }
  if (!verified) return { ok: false, error: 'Passkey signature verification failed' };

  // W3C WebAuthn signCount anti-clone check (allow 0 -> 0 for synced cloud passkeys)
  const prevCount = Number(storedSignCount || 0);
  if ((prevCount > 0 || newSignCount > 0) && newSignCount <= prevCount) {
    return { ok: false, error: 'Passkey sign counter anomaly detected' };
  }

  return { ok: true, newSignCount, userVerified };
}

// ---------- Atomic DB Auth Challenge Store ----------

export async function createAuthChallenge(ctx, { purpose, userId = null, rawToken = '', meta = {}, ttlSeconds = 300 }) {
  const token = rawToken || randomBase64Url(32);
  const id = randomBase64Url(16);
  const tokenHash = await sha256Hex(`vy-ch:${ctx.secrets.sessionSecret}:${purpose}:${token}`);
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  // Opportunistic cleanup of expired challenges
  await ctx.db.run('DELETE FROM auth_challenges WHERE expires_at <= ?', [new Date().toISOString()]);
  await ctx.db.run(
    'INSERT INTO auth_challenges (id, purpose, user_id, token_hash, meta_json, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, purpose, userId, tokenHash, JSON.stringify(meta || {}), expiresAt]
  );
  return { id, token, expiresAt };
}

export async function peekAuthChallenge(ctx, { purpose, rawToken }) {
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(`vy-ch:${ctx.secrets.sessionSecret}:${purpose}:${rawToken}`);
  const row = await ctx.db.first(
    'SELECT id, purpose, user_id, meta_json, expires_at FROM auth_challenges WHERE token_hash = ? AND purpose = ?',
    [tokenHash, purpose]
  );
  if (!row) return null;
  const expMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) {
    await ctx.db.run('DELETE FROM auth_challenges WHERE id = ?', [row.id]);
    return null;
  }
  let meta = {};
  try { meta = JSON.parse(row.meta_json || '{}') || {}; } catch {}
  return { id: row.id, purpose: row.purpose, user_id: row.user_id, meta, expires_at: row.expires_at };
}

export async function consumeAuthChallenge(ctx, { purpose, rawToken }) {
  const row = await peekAuthChallenge(ctx, { purpose, rawToken });
  if (!row) return null;
  const del = await ctx.db.run(
    'DELETE FROM auth_challenges WHERE id = ? AND expires_at > ?',
    [row.id, new Date().toISOString()]
  );
  if (!del || Number(del.changes || 0) !== 1) return null;
  return row;
}
