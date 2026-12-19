import { pool } from '../db/pool.js';

export async function insert(userId, action, fileId, detailsJson) {
  await pool.query(
    `INSERT INTO audit_log (user_id, action, file_id, details) VALUES ($1, $2, $3, $4)`,
    [userId, action, fileId ?? null, detailsJson ?? null]
  );
}

export async function listEntries(userId, { limit, offset, action }) {
  let where = 'WHERE user_id = $1';
  const params = [userId];
  let idx = 2;

  if (action) {
    where += ` AND action = $${idx++}`;
    params.push(action);
  }

  params.push(limit, offset);

  const { rows } = await pool.query(
    `SELECT id, action, file_id, details, created_at
       FROM audit_log ${where}
      ORDER BY created_at DESC
      LIMIT $${idx++} OFFSET $${idx++}`,
    params
  );
  return rows;
}