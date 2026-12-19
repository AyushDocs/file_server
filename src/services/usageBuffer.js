import { incrementDownloads } from '../repositories/usageRepository.js';
import { touch } from '../repositories/apiKeyRepository.js';

// In-memory buffers so hot-path counters never contend on DB row locks.
// Downloads are flushed periodically; key usage is throttled per key.
const downloadBuffer = new Map();
const keyLastTouch = new Map();
const FLUSH_INTERVAL_MS = 5000;
const KEY_TOUCH_THROTTLE_MS = 30000;

let timer = null;

function ensureTimer() {
  if (timer) return;
  timer = setInterval(() => {
    flushDownloads().catch(() => {});
  }, FLUSH_INTERVAL_MS);
  timer.unref?.();
}

export function recordDownload(fileId) {
  downloadBuffer.set(fileId, (downloadBuffer.get(fileId) ?? 0) + 1);
  ensureTimer();
}

export async function flushDownloads() {
  if (downloadBuffer.size === 0) return;
  const entries = [...downloadBuffer.entries()];
  downloadBuffer.clear();
  try {
    await incrementDownloads(entries);
  } catch (err) {
    for (const [id, n] of entries) {
      downloadBuffer.set(id, (downloadBuffer.get(id) ?? 0) + n);
    }
    console.error('[usage] download flush failed, re-buffered:', err.message);
  }
}

export function touchApiKey(keyId) {
  const now = Date.now();
  const last = keyLastTouch.get(keyId) ?? 0;
  if (now - last < KEY_TOUCH_THROTTLE_MS) return;
  keyLastTouch.set(keyId, now);
  touch(keyId).catch(() => {});
}