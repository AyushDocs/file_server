import { pool } from '../db/pool.js';

export async function getAnalyticsData(userId) {
  const [{ rows: totals }, { rows: byMime }, { rows: byVis }, { rows: verStats }, { rows: tagStats }, { rows: largest }] =
    await Promise.all([
      pool.query(
        `SELECT count(*)::int AS file_count,
                COALESCE(sum(size_bytes), 0)::bigint AS total_bytes,
                COALESCE(sum(download_count), 0)::bigint AS total_downloads
           FROM files WHERE user_id = $1 AND deleted_at IS NULL`,
        [userId]
      ),
      pool.query(
        `SELECT mime_type, count(*)::int AS count, sum(size_bytes)::bigint AS bytes
           FROM files WHERE user_id = $1 AND deleted_at IS NULL
          GROUP BY mime_type ORDER BY bytes DESC`,
        [userId]
      ),
      pool.query(
        `SELECT visibility, count(*)::int AS count, sum(size_bytes)::bigint AS bytes
           FROM files WHERE user_id = $1 AND deleted_at IS NULL
          GROUP BY visibility`,
        [userId]
      ),
      pool.query(
        `SELECT count(DISTINCT group_id)::int AS groups,
                count(*) FILTER (WHERE version > 1)::int AS multi_version_files
           FROM files WHERE user_id = $1 AND deleted_at IS NULL`,
        [userId]
      ),
      pool.query(
        `SELECT t.name, count(ft.file_id)::int AS file_count
           FROM tags t
           JOIN file_tags ft ON ft.tag_id = t.id
           JOIN files f ON f.id = ft.file_id AND f.deleted_at IS NULL
          WHERE t.user_id = $1
          GROUP BY t.name ORDER BY file_count DESC LIMIT 20`,
        [userId]
      ),
      pool.query(
        `SELECT id, original_name, size_bytes, mime_type, created_at
           FROM files WHERE user_id = $1 AND deleted_at IS NULL
          ORDER BY size_bytes DESC LIMIT 5`,
        [userId]
      ),
    ]);

  return { totals, byMime, byVis, verStats, tagStats, largest };
}