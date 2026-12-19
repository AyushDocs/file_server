import { createWriteStream, mkdirSync, readdirSync, rmSync, cpSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { pool } from '../src/db/pool.js';
import config from '../src/config.js';

const TABLES = ['users', 'api_keys', 'files', 'file_variants', 'upload_sessions', 'upload_parts'];

async function dumpTable(name, out) {
  const { rows } = await pool.query(`SELECT * FROM ${name}`);
  for (const row of rows) {
    out.write(JSON.stringify({ __table: name, row }) + '\n');
  }
  return rows.length;
}

function pruneOldBackups(root, keep) {
  const entries = readdirSync(root)
    .filter((d) => d.startsWith('backup-'))
    .sort()
    .reverse();
  for (const dir of entries.slice(keep)) {
    rmSync(path.join(root, dir), { recursive: true, force: true });
    console.log(`[backup] pruned old backup ${dir}`);
  }
}

async function main() {
  const root = path.resolve(config.backupDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(root, `backup-${stamp}`);
  const filesDest = path.join(dest, 'files');

  if (existsSync(dest)) {
    console.error(`[backup] ${dest} already exists`);
    process.exit(1);
  }
  mkdirSync(filesDest, { recursive: true });

  // 1. metadata -> NDJSON
  const metaPath = path.join(dest, 'metadata.ndjson');
  const out = createWriteStream(metaPath);
  const counts = {};
  for (const table of TABLES) {
    counts[table] = await dumpTable(table, out);
  }
  await new Promise((resolve, reject) => {
    out.end(resolve);
    out.on('error', reject);
  });

  // 2. stored files + variants
  const uploadRoot = path.resolve(config.uploadDir);
  let filesCopied = 0;
  if (existsSync(uploadRoot)) {
    cpSync(uploadRoot, filesDest, { recursive: true, preserveTimestamps: true });
    filesCopied = countFiles(filesDest);
  }

  // 3. manifest
  const manifest = {
    created_at: new Date().toISOString(),
    tables: counts,
    total_rows: Object.values(counts).reduce((a, b) => a + b, 0),
    files_copied: filesCopied,
    upload_dir: uploadRoot,
  };
  const { writeFileSync } = await import('node:fs');
  writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const sizeMb = (dirSize(dest) / (1024 * 1024)).toFixed(1);
  console.log(`[backup] wrote ${dest}`);
  console.log(`[backup] rows: ${JSON.stringify(counts)}, files copied: ${filesCopied}, size: ${sizeMb} MB`);

  pruneOldBackups(root, config.backupKeep);
  await pool.end();
}

function countFiles(dir) {
  let n = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) n += countFiles(path.join(dir, entry.name));
    else n++;
  }
  return n;
}

function dirSize(dir) {
  let size = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    size += entry.isDirectory() ? dirSize(p) : statSync(p).size;
  }
  return size;
}

main().catch((err) => {
  console.error('[backup] failed:', err);
  process.exit(1);
});
