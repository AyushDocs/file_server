import { Router } from 'express';
import { requireApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter } from '../lib/rateLimiters.js';
import { listAuditEntries } from '../services/auditService.js';

const router = Router();

router.get('/', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 50, 1), 200);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const action = req.query.action || null;

    const { entries, limit: boundedLimit, offset: finalOffset } = await listAuditEntries(
      req.auth.userId,
      { limit, offset, action }
    );

    res.json({ entries, limit: boundedLimit, offset: finalOffset });
  } catch (err) {
    next(err);
  }
});

export default router;