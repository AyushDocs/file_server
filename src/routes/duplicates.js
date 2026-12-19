import { Router } from 'express';
import { requireApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter } from '../lib/rateLimiters.js';
import { listDuplicates } from '../services/duplicatesService.js';

const router = Router();

router.get('/', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);

    res.json(await listDuplicates(req.auth.userId, { limit, offset }));
  } catch (err) {
    next(err);
  }
});

export default router;