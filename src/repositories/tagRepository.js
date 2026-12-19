import { pool } from '../db/pool.js';

export async function findAll(userId) {
  const { rows } = await pool.query(
    `SELECT t.id, t.name, count(ft.file_id)::int AS file_count
       FROM tags t
       LEFT JOIN file_tags ft ON ft.tag_id = t.id
       LEFT JOIN files f ON f.id = ft.file_id AND f.deleted_at IS NULL
      WHERE t.user_id = $1
      GROUP BY t.id
      ORDER BY t.name`,
    [userId]
  );
  return rows;
}

export async function upsert(userId, name) {
  const { rows } = await pool.query(
    `INSERT INTO tags (user_id, name) VALUES ($1, $2)
     ON CONFLICT (user_id, name) DO UPDATE SET name = EXCLUDED.name
     RETURNING id, name`,
    [userId, name]
  );
  return rows[0];
}

export async function link(fileId, tagId) {
  const result = await pool.query(
    `INSERT INTO file_tags (file_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [fileId, tagId]
  );
  return result.rowCount;
}

export async function unlinkByNames(userId, fileId, names) {
  const { rowCount } = await pool.query(
    `DELETE FROM file_tags
      WHERE file_id = $1
        AND tag_id IN (SELECT id FROM tags WHERE user_id = $2 AND name = ANY($3::text[]))`,
    [fileId, userId, names]
  );
  return rowCount;
}

export async function findForFile(fileId) {
  const { rows } = await pool.query(
    `SELECT t.id, t.name FROM tags t
       JOIN file_tags ft ON ft.tag_id = t.id
      WHERE ft.file_id = $1
      ORDER BY t.name`,
    [fileId]
  );
  return rows;
}

export async function deleteById(userId, tagId) {
  const { rowCount } = await pool.query(
    `DELETE FROM tags WHERE id = $1 AND user_id = $2`,
    [tagId, userId]
  );
  return rowCount > 0;
}