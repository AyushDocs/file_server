import { pool } from '../db/pool.js';

export async function findAll(userId) {
  const { rows } = await pool.query(
    `SELECT b.*,
            count(bf.file_id)::int AS file_count,
            COALESCE(sum(f.size_bytes), 0)::bigint AS total_bytes
       FROM bundles b
       LEFT JOIN bundle_files bf ON bf.bundle_id = b.id
       LEFT JOIN files f ON f.id = bf.file_id AND f.deleted_at IS NULL
      WHERE b.user_id = $1
      GROUP BY b.id
      ORDER BY b.created_at DESC`,
    [userId]
  );
  return rows;
}

export async function insert(userId, name, description) {
  const { rows } = await pool.query(
    `INSERT INTO bundles (user_id, name, description)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, name) DO UPDATE SET description = EXCLUDED.description
     RETURNING id, name, description, created_at`,
    [userId, name, description]
  );
  return rows[0];
}

export async function findWithFiles(userId, bundleId) {
  const { rows: bundles } = await pool.query(
    `SELECT * FROM bundles WHERE id = $1 AND user_id = $2`,
    [bundleId, userId]
  );
  if (bundles.length === 0) return null;

  const { rows: files } = await pool.query(
    `SELECT f.id, f.original_name, f.mime_type, f.size_bytes, f.sha256, bf.sort_order
       FROM bundle_files bf
       JOIN files f ON f.id = bf.file_id AND f.deleted_at IS NULL
      WHERE bf.bundle_id = $1
      ORDER BY bf.sort_order, f.original_name`,
    [bundleId]
  );
  return { bundle: bundles[0], files };
}

export async function existsOwned(bundleId, userId) {
  const { rows } = await pool.query(
    `SELECT id FROM bundles WHERE id = $1 AND user_id = $2`,
    [bundleId, userId]
  );
  return rows.length > 0;
}

export async function maxSortOrder(bundleId) {
  const { rows } = await pool.query(
    `SELECT COALESCE(max(sort_order), -1)::int AS max_order FROM bundle_files WHERE bundle_id = $1`,
    [bundleId]
  );
  return rows[0].max_order;
}

export async function insertFiles(bundleId, entries) {
  const values = [];
  const placeholders = [];
  for (const entry of entries) {
    values.push(bundleId, entry.fileId, entry.sortOrder);
    placeholders.push(`($${values.length - 2}, $${values.length - 1}, $${values.length})`);
  }
  await pool.query(
    `INSERT INTO bundle_files (bundle_id, file_id, sort_order)
     VALUES ${placeholders.join(', ')}
     ON CONFLICT DO NOTHING`,
    values
  );
}

export async function deleteFilesByBundle(bundleId, fileIds) {
  const { rowCount } = await pool.query(
    `DELETE FROM bundle_files WHERE bundle_id = $1 AND file_id = ANY($2::uuid[])`,
    [bundleId, fileIds]
  );
  return rowCount;
}

export async function findDownload(userId, bundleId) {
  const { rows: bundles } = await pool.query(
    `SELECT id, name FROM bundles WHERE id = $1 AND user_id = $2`,
    [bundleId, userId]
  );
  if (bundles.length === 0) return null;

  const { rows: files } = await pool.query(
    `SELECT f.original_name, f.storage_path
       FROM bundle_files bf
       JOIN files f ON f.id = bf.file_id AND f.deleted_at IS NULL
      WHERE bf.bundle_id = $1
      ORDER BY bf.sort_order, f.original_name`,
    [bundleId]
  );
  return { name: bundles[0].name, files };
}

export async function remove(userId, bundleId) {
  const { rowCount } = await pool.query(
    `DELETE FROM bundles WHERE id = $1 AND user_id = $2`,
    [bundleId, userId]
  );
  return rowCount > 0;
}