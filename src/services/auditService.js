import { listEntries } from '../repositories/auditRepository.js';

export async function listAuditEntries(userId, { limit, offset, action }) {
  const entries = await listEntries(userId, { limit, offset, action });
  return { entries, limit, offset };
}