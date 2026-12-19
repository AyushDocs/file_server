import { pool } from '../db/pool.js';

export async function incrementDownloads(entries) {
  await pool.query(
    `UPDATE files SET download_count = download_count + v.n
       FROM (SELECT * FROM unnest($1::uuid[], $2::int[]) AS t(id, n)) v
      WHERE files.id = v.id`,
    [entries.map((e) => e[0]), entries.map((e) => e[1])]
  );
}