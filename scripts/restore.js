import { createReadStream, existsSync, readdirSync, cpSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { pool } from '../src/db/pool.js';
import config from '../src/config.js';

const TABLES = ['users', 'api_keys', 'files', 'file_variants', 'upload_sessions', 'upload_parts'];

async function main() {
  const backupPath = path.resolve(process.argv[2] ?? '');
  if (!backupPath || !existsSync(backupPath)) {
    console.error('Usage: node scripts/restore.js <backup-dir>');
    process.exit(1);
  }
  const metaPath = path.join(backupPath, 'metadata.ndjson');
  const filesSrc = path.join(backupPath, 'files');
  if (!existsSync(metaPath)) {
    console.error(`[restore] ${metaPath} not found`);
    process.exit(1);
  }

  const force = process.argv.includes('--force');
  if (force) {
    console.log('[restore] --force: truncating existing tables');
    await pool.query(
      `TRUNCATE upload_parts, upload_sessions, file_variants, files, api_keys, users CASCADE`
    );
  } else {
    const { rows } = await pool.query(`SELECT count(*)::int AS c FROM users`);
    if (rows[0].c > 0) {
      console.error('[restore] tables are not empty. Re-run with --force to wipe and restore.');
      process.exit(1);
    }
  }

  // replay NDJSON in dependency order
  const rl = createInterface({ input: createReadStream(metaPath), crlfDelay: Infinity });
  const restored = {};
  for (const t of TABLES) restored[t] = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    const { __table, row } = JSON.parse(line);
    const cols = Object.keys(row);
    const placeholders = cols.map((_, i) => `$${i + 1}`);
    const values = cols.map((c) => row[c]);
    await pool.query(
      `INSERT INTO ${__table} (${cols.map((c) => `"${c}"`).join(', ')})
       VALUES (${placeholders.join(', ')})
       ON CONFLICT DO NOTHING`,
      values
    );
    restored[__table]++;
  }

  // restore stored files
  const uploadRoot = path.resolve(config.uploadDir);
  if (existsSync(filesSrc)) {
    cpSync(filesSrc, uploadRoot, { recursive: true, preserveTimestamps: true });
  }

  console.log(`[restore] done from ${backupPath}`);
  console.log(`[restore] rows restored: ${JSON.stringify(restored)}`);
  await pool.end();
}

main().catch((err) => {
  console.error('[restore] failed:', err);
  process.exit(1);
});
