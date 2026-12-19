import { randomBytes } from 'node:crypto';
import { sha256 } from '../middleware/auth.js';
import { existsByHash } from '../repositories/apiKeyRepository.js';

/**
 * Generate a fresh API key, retrying until it doesn't collide with an existing
 * key_hash. Returns { key, keyHash, keyPrefix }.
 */
export async function generateApiKey() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const key = `fs_${randomBytes(32).toString('base64url')}`;
    const entry = { key, keyHash: sha256(key), keyPrefix: key.slice(0, 11) };

    if (!(await existsByHash(entry.keyHash))) return entry;
  }
  throw new Error('Could not generate a unique API key after 10 attempts.');
}