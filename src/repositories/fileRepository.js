import { pool } from '../db/pool.js';

export async function insert({ userId, originalName, relPath, mimeType, sizeBytes, sha256, status, visibility, groupId, version }) {
  const { rows } = await pool.query(
    `INSERT INTO files (user_id, original_name, storage_path, mime_type, size_bytes, sha256, status, visibility, group_id, version)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING *`,
    [userId, originalName, relPath, mimeType, sizeBytes, sha256, status, visibility, groupId, version]
  );
  return rows[0];
}

export async function insertVersionRow({ userId, originalName, relPath, mimeType, sizeBytes, sha256, status, visibility, groupId, version }) {
  return insert({ userId, originalName, relPath, mimeType, sizeBytes, sha256, status, visibility, groupId, version });
}

export async function setStatus(id, status) {
  await pool.query(`UPDATE files SET status = $1 WHERE id = $2`, [status, id]);
}

export async function getQuota(userId) {
  const { rows } = await pool.query(`SELECT quota_bytes FROM users WHERE id = $1`, [userId]);
  return rows[0]?.quota_bytes ?? null;
}

export async function getUsedBytes(userId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(sum(size_bytes), 0)::bigint AS used
       FROM files WHERE user_id = $1 AND deleted_at IS NULL`,
    [userId]
  );
  return Number(rows[0].used);
}

export async function findFilesByIds(ids, userId) {
  const { rows } = await pool.query(
    `SELECT id, original_name, storage_path, mime_type, size_bytes
       FROM files
      WHERE id = ANY($1::uuid[]) AND user_id = $2 AND deleted_at IS NULL`,
    [ids, userId]
  );
  return rows;
}

export async function listUserFiles(userId, { limit, offset, tag }) {
  let where = 'WHERE f.user_id = $1 AND f.deleted_at IS NULL';
  const params = [userId];
  let paramIdx = 2;
  let whereParamCount = 1;

  if (tag) {
    where += ` AND f.id IN (
      SELECT ft.file_id FROM file_tags ft
      JOIN tags t ON t.id = ft.tag_id AND t.user_id = $1 AND t.name = $2
    )`;
    paramIdx = 3;
    whereParamCount = 2;
  }

  const limitParam = paramIdx++;
  const offsetParam = paramIdx++;
  params.push(limit, offset);

  const { rows } = await pool.query(
    `SELECT f.* FROM files f
      ${where}
      ORDER BY f.created_at DESC
      LIMIT $${limitParam} OFFSET $${offsetParam}`,
    params
  );

  const countParams = params.slice(0, whereParamCount);
  const { rows: countRows } = await pool.query(
    `SELECT count(*)::int AS total FROM files f ${where}`,
    countParams
  );

  return { rows, total: countRows[0].total, limit, offset };
}

export async function getUserStats(userId) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS file_count,
            COALESCE(sum(size_bytes), 0)::bigint AS total_bytes,
            COALESCE(sum(download_count), 0)::bigint AS total_downloads,
            (SELECT quota_bytes FROM users WHERE id = $1) AS quota_bytes
       FROM files
      WHERE user_id = $1 AND deleted_at IS NULL`,
    [userId]
  );
  return rows[0];
}

export async function findOwnedFile(fileId, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM files WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [fileId, userId]
  );
  return rows[0] ?? null;
}

export async function findById(fileId) {
  const { rows } = await pool.query(
    `SELECT * FROM files WHERE id = $1 AND deleted_at IS NULL`,
    [fileId]
  );
  return rows[0] ?? null;
}

export async function existsOwned(fileId, userId) {
  const { rows } = await pool.query(
    `SELECT id FROM files WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
    [fileId, userId]
  );
  return rows.length > 0;
}

export async function patchRow(fileId, userId, { visibility, originalName }) {
  const sets = [];
  const params = [];
  let idx = 1;
  if (visibility !== undefined) {
    sets.push(`visibility = $${idx++}`);
    params.push(visibility);
  }
  if (originalName !== undefined) {
    sets.push(`original_name = $${idx++}`);
    params.push(originalName);
  }
  if (sets.length === 0) return null;

  params.push(fileId, userId);
  const { rows } = await pool.query(
    `UPDATE files SET ${sets.join(', ')}
      WHERE id = $${idx++} AND user_id = $${idx++} AND deleted_at IS NULL
      RETURNING *`,
    params
  );
  return rows[0] ?? null;
}

export async function softDelete(fileId, userId) {
  const { rows } = await pool.query(
    `UPDATE files SET deleted_at = now()
      WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
      RETURNING storage_path`,
    [fileId, userId]
  );
  return rows[0] ?? null;
}

export async function findVariants(fileId) {
  const { rows } = await pool.query(
    `SELECT name, format, width, height, size_bytes
       FROM file_variants WHERE file_id = $1 ORDER BY name, format`,
    [fileId]
  );
  return rows;
}

export async function findVariant(fileId, name, format) {
  const { rows } = await pool.query(
    `SELECT v.*, f.visibility AS parent_visibility, f.user_id AS parent_user_id
       FROM file_variants v
       JOIN files f ON f.id = v.file_id
      WHERE v.file_id = $1 AND v.name = $2 AND v.format = $3 AND f.deleted_at IS NULL`,
    [fileId, name, format]
  );
  return rows[0] ?? null;
}

export async function upsertVariant({ fileId, name, format, width, height, sizeBytes, storagePath }) {
  await pool.query(
    `INSERT INTO file_variants (file_id, name, format, width, height, size_bytes, storage_path)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (file_id, name, format) DO UPDATE
       SET width = EXCLUDED.width,
           height = EXCLUDED.height,
           size_bytes = EXCLUDED.size_bytes,
           storage_path = EXCLUDED.storage_path`,
    [fileId, name, format, width, height, sizeBytes, storagePath]
  );
}

export async function findVersionsForGroup(userId, groupId) {
  const { rows } = await pool.query(
    `SELECT * FROM files
      WHERE group_id = $1 AND user_id = $2 AND deleted_at IS NULL
      ORDER BY version DESC`,
    [groupId, userId]
  );
  return rows;
}

export async function nextVersion(groupId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(max(version), 0)::int + 1 AS next_version FROM files WHERE group_id = $1`,
    [groupId]
  );
  return rows[0].next_version;
}