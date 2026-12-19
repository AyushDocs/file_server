import { pool } from '../db/pool.js';

export async function existsByHash(keyHash) {
  const { rows } = await pool.query(
    `SELECT 1 FROM api_keys WHERE key_hash = $1 LIMIT 1`,
    [keyHash]
  );
  return rows.length > 0;
}

export async function findByTokenHash(tokenHash) {
  const { rows } = await pool.query(
    `SELECT k.id AS key_id, k.key_prefix, u.id AS user_id, u.name AS user_name
       FROM api_keys k
       JOIN users u ON u.id = k.user_id
      WHERE k.key_hash = $1 AND k.revoked_at IS NULL`,
    [tokenHash]
  );
  return rows[0] ?? null;
}

export async function touch(id) {
  await pool.query(
    `UPDATE api_keys SET last_used_at = now()
      WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '30 seconds')`,
    [id]
  );
}