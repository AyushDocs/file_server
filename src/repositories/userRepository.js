import { pool } from '../db/pool.js';

export async function findById(id) {
  const { rows } = await pool.query(
    `SELECT id, name, quota_bytes, created_at FROM users WHERE id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

export async function update(id, { name, quotaBytes }) {
  const updates = [];
  const values = [];
  if (name !== undefined) {
    values.push(name);
    updates.push(`name = $${values.length}`);
  }
  if (quotaBytes !== undefined) {
    if (quotaBytes === null) {
      updates.push(`quota_bytes = NULL`);
    } else {
      values.push(quotaBytes);
      updates.push(`quota_bytes = $${values.length}`);
    }
  }
  if (updates.length === 0) return null;

  const valuesWithId = [...values, id];
  const { rows } = await pool.query(
    `UPDATE users SET ${updates.join(', ')} WHERE id = $${valuesWithId.length}
     RETURNING id, name, quota_bytes, created_at`,
    valuesWithId
  );
  return rows[0] ?? null;
}

export async function createWithDefaultKey({ name, quotaBytes, keyHash, keyPrefix }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userRes = await client.query(
      `INSERT INTO users (name, quota_bytes) VALUES ($1, $2) RETURNING id, name, quota_bytes, created_at`,
      [name, quotaBytes]
    );
    const user = userRes.rows[0];

    const keyRes = await client.query(
      `INSERT INTO api_keys (user_id, name, key_prefix, key_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, key_prefix, created_at`,
      [user.id, 'default', keyPrefix, keyHash]
    );
    await client.query('COMMIT');
    return { user, apiKey: keyRes.rows[0] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function findKeys(userId) {
  const { rows } = await pool.query(
    `SELECT id, name, key_prefix, created_at, last_used_at, revoked_at
       FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

export async function findUsage(userId) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS file_count,
            COALESCE(sum(size_bytes), 0)::bigint AS total_bytes
       FROM files WHERE user_id = $1 AND deleted_at IS NULL`,
    [userId]
  );
  return rows[0];
}

export async function insertApiKey(userId, name, keyHash, keyPrefix) {
  const { rows } = await pool.query(
    `INSERT INTO api_keys (user_id, name, key_prefix, key_hash)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, key_prefix, created_at`,
    [userId, name, keyPrefix, keyHash]
  );
  return rows[0];
}

export async function revokeApiKey(id) {
  const { rows } = await pool.query(
    `UPDATE api_keys SET revoked_at = now()
      WHERE id = $1 AND revoked_at IS NULL
      RETURNING id`,
    [id]
  );
  return rows[0]?.id ?? null;
}