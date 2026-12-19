import { pool } from '../db/pool.js';

export async function createSession(userId, { fileName, mimeType, partCount, visibility }) {
  const { rows } = await pool.query(
    `INSERT INTO upload_sessions (user_id, original_name, mime_type, part_count, visibility)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, part_count, status, created_at`,
    [userId, fileName, mimeType, partCount, visibility]
  );
  return rows[0];
}

export async function findOpenSession(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM upload_sessions WHERE id = $1 AND user_id = $2 AND status = 'open'`,
    [id, userId]
  );
  return rows[0] ?? null;
}

export async function upsertPart(sessionId, partNumber, sizeBytes, relPath) {
  await pool.query(
    `INSERT INTO upload_parts (session_id, part_number, size_bytes, storage_path)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (session_id, part_number) DO UPDATE
       SET size_bytes = EXCLUDED.size_bytes, storage_path = EXCLUDED.storage_path`,
    [sessionId, partNumber, sizeBytes, relPath]
  );
}

export async function countParts(sessionId) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS c FROM upload_parts WHERE session_id = $1`,
    [sessionId]
  );
  return rows[0].c;
}

export async function findParts(sessionId) {
  const { rows } = await pool.query(
    `SELECT part_number, storage_path FROM upload_parts
      WHERE session_id = $1 ORDER BY part_number`,
    [sessionId]
  );
  return rows;
}

export async function markCompleted(sessionId) {
  await pool.query(
    `UPDATE upload_sessions SET status = 'completed', completed_at = now() WHERE id = $1`,
    [sessionId]
  );
}

export async function markAborted(id, userId) {
  const { rows } = await pool.query(
    `UPDATE upload_sessions SET status = 'aborted'
      WHERE id = $1 AND user_id = $2 AND status = 'open'
      RETURNING id`,
    [id, userId]
  );
  return rows.length > 0;
}