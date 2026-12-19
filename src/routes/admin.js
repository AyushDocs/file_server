import { Router } from 'express';
import { requireAdmin } from '../middleware/admin.js';
import { serializeUser } from '../utils/serialize.js';
import * as userService from '../services/userService.js';

const router = Router();

router.use(requireAdmin);

async function getUserOr404(res, id) {
  const user = await userService.getUserById(id);
  if (!user) {
    res.status(404).json({ error: { code: 'not_found', message: 'User not found.' } });
    return null;
  }
  return user;
}

router.patch('/users/:id', async (req, res, next) => {
  try {
    const user = await getUserOr404(res, req.params.id);
    if (!user) return;

    const updates = {};
    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) {
        return res.status(400).json({
          error: { code: 'invalid_name', message: "'name' cannot be empty." },
        });
      }
      updates.name = name;
    }
    if (req.body?.quota_bytes !== undefined) {
      if (req.body.quota_bytes === null) {
        updates.quotaBytes = null;
      } else {
        const quotaBytes = Number(req.body.quota_bytes);
        if (!Number.isInteger(quotaBytes) || quotaBytes < 0) {
          return res.status(400).json({
            error: { code: 'invalid_quota', message: "'quota_bytes' must be a non-negative integer or null." },
          });
        }
        updates.quotaBytes = quotaBytes;
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        error: { code: 'no_changes', message: "Provide 'name' and/or 'quota_bytes'." },
      });
    }

    const updated = await userService.updateUser(user.id, updates);
    res.json({ user: serializeUser(updated) });
  } catch (err) {
    next(err);
  }
});

router.post('/users', async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    if (!name) {
      return res.status(400).json({
        error: { code: 'invalid_name', message: "Field 'name' is required." },
      });
    }

    let quotaBytes = null;
    if (req.body?.quota_bytes !== undefined && req.body?.quota_bytes !== null) {
      quotaBytes = Number(req.body.quota_bytes);
      if (!Number.isInteger(quotaBytes) || quotaBytes < 0) {
        return res.status(400).json({
          error: { code: 'invalid_quota', message: "'quota_bytes' must be a non-negative integer." },
        });
      }
    }

    const { user, apiKey, plainKey } = await userService.createUserWithApiKey({ name, quotaBytes });

    res.status(201).json({
      user: serializeUser(user),
      api_key: {
        ...apiKey,
        key: plainKey,
        note: 'Store this key now - it cannot be retrieved again.',
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/users/:id', async (req, res, next) => {
  try {
    const user = await getUserOr404(res, req.params.id);
    if (!user) return;

    const keys = await userService.getUserKeys(user.id);
    const usage = await userService.getUserUsage(user.id);

    res.json({
      user: serializeUser(user),
      api_keys: keys,
      usage: {
        file_count: usage.file_count,
        total_bytes: Number(usage.total_bytes),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/users/:id/api-keys', async (req, res, next) => {
  try {
    const user = await getUserOr404(res, req.params.id);
    if (!user) return;

    const label = String(req.body?.name ?? 'default').trim() || 'default';
    const { apiKey, plainKey } = await userService.createApiKey(user.id, label);

    res.status(201).json({
      api_key: {
        ...apiKey,
        key: plainKey,
        note: 'Store this key now - it cannot be retrieved again.',
      },
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/api-keys/:id', async (req, res, next) => {
  try {
    const revoked = await userService.revokeApiKey(req.params.id);
    if (!revoked) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'API key not found or already revoked.' },
      });
    }
    res.json({ revoked });
  } catch (err) {
    next(err);
  }
});

export default router;