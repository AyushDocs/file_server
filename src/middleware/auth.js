import { createHash } from 'node:crypto';
import { findByTokenHash } from '../repositories/apiKeyRepository.js';
import { touchApiKey } from '../services/usageBuffer.js';

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Like requireApiKey, but anonymous requests proceed without req.auth.
 * A present-but-invalid key is still rejected (explicit beats silent).
 */
export async function optionalApiKey(req, res, next) {
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : (req.get('x-api-key') ?? '').trim();

  if (!token) return next();
  return requireApiKey(req, res, next);
}

export async function requireApiKey(req, res, next) {
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : (req.get('x-api-key') ?? '').trim();

  if (!token) {
    return res.status(401).json({
      error: {
        code: 'missing_api_key',
        message:
          'Provide an API key via "Authorization: Bearer <key>" or "X-API-Key: <key>".',
      },
    });
  }

  try {
    const row = await findByTokenHash(sha256(token));
    if (!row) {
      return res.status(401).json({
        error: { code: 'invalid_api_key', message: 'API key is invalid or revoked.' },
      });
    }

    req.auth = {
      keyId: row.key_id,
      keyPrefix: row.key_prefix,
      userId: row.user_id,
      userName: row.user_name,
    };

    touchApiKey(row.key_id);

    next();
  } catch (err) {
    next(err);
  }
}