import config from '../config.js';

/**
 * Middleware for routes to guard with the admin token (X-Admin-Token).
 * Returns 503 when ADMIN_TOKEN is unset, 403 on a missing/mismatched token.
 */
export function requireAdmin(req, res, next) {
  if (!config.adminToken) {
    return res.status(503).json({
      error: {
        code: 'admin_disabled',
        message: 'Admin endpoints are disabled. Set ADMIN_TOKEN to enable them.',
      },
    });
  }
  const token = (req.get('x-admin-token') ?? '').trim();
  if (token.length !== config.adminToken.length || token !== config.adminToken) {
    return res.status(403).json({
      error: { code: 'forbidden', message: 'Invalid admin token.' },
    });
  }
  next();
}