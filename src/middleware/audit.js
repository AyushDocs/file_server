import { insert } from '../repositories/auditRepository.js';

/**
 * Best-effort audit logger. Writes to the audit_log table and does NOT
 * block the request. Errors are swallowed (best effort).
 */
export function auditLog(userId, action, fileId, details) {
  insert(userId, action, fileId, details ? JSON.stringify(details) : null).catch(() => {});
}