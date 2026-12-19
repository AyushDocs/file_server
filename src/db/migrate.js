import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pool } from './pool.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function runMigrations() {
  const sql = await readFile(
    path.join(__dirname, '..', '..', 'sql', 'init.sql'),
    'utf8'
  );
  await pool.query(sql);
}
