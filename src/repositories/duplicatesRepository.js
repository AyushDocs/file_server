import { pool } from '../db/pool.js';

export async function listDuplicates(userId, { limit, offset }) {
  const { rows } = await pool.query(
    `SELECT sha256, count(*)::int AS count,
            array_agg(id) AS file_ids,
            sum(size_bytes)::bigint AS wasted_bytes
       FROM files
      WHERE user_id = $1 AND deleted_at IS NULL
      GROUP BY sha256
      HAVING count(*) > 1
      ORDER BY sum(size_bytes) DESC
      LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  return rows;
}