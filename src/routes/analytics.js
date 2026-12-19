import { Router } from 'express';
import { requireApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter } from '../lib/rateLimiters.js';
import { getAnalytics } from '../services/analyticsService.js';

const router = Router();

router.get('/', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    res.json(await getAnalytics(req.auth.userId));
  } catch (err) {
    next(err);
  }
});

export default router;