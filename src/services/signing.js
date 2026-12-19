import { createHmac, timingSafeEqual } from 'node:crypto';
import config from '../config.js';

export const DEFAULT_TTL_SEC = 3600;

export function signingEnabled() {
  return Boolean(config.urlSigningSecret);
}

function signPayload(fileId, exp) {
  return createHmac('sha256', config.urlSigningSecret)
    .update(`${fileId}.${exp}`)
    .digest('base64url');
}

export function createSignature(fileId, ttlSec) {
  const exp = Math.floor(Date.now() / 1000) + Math.floor(ttlSec);
  return { exp, sig: signPayload(fileId, exp) };
}

/**
 * Verifies ?exp=&sig= query params for a file id.
 * Returns { ok: true } or { ok: false, reason: 'missing' | 'invalid' | 'expired' }.
 */
export function verifySignature(fileId, exp, sig) {
  if (exp === undefined || sig === undefined) {
    return { ok: false, reason: 'missing' };
  }
  const expNum = Number(exp);
  if (!Number.isInteger(expNum) || expNum <= 0) {
    return { ok: false, reason: 'invalid' };
  }
  if (expNum * 1000 <= Date.now()) {
    return { ok: false, reason: 'expired' };
  }
  const expected = Buffer.from(signPayload(fileId, expNum));
  const provided = Buffer.from(String(sig));
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true };
}

/** Appends (or replaces) exp/sig query params on a URL string. */
export function withSignature(url, { exp, sig }) {
  const base = url.split('?')[0];
  return `${base}?exp=${exp}&sig=${encodeURIComponent(sig)}`;
}
