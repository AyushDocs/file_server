// Garbage collection: removes orphaned files on disk (no DB row) and
// aborts abandoned multipart upload sessions.
//
// Usage:
//   node scripts/gc.js                 dry-run (default)
//   node scripts/gc.js --apply         actually delete/abort
//   node scripts/gc.js --apply --session-hours 48

import { readdirSync, statSync, unlinkSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pool } from '../src/db/pool.js';
import config from '../src/config.js';

const apply = process.argv.includes('--apply');
const hoursIdx = process.argv.indexOf('--session-hours');
const sessionHours = hoursIdx > -1 ? Number.parseInt(process.argv[hoursIdx + 1], 10) || 24 : 24;

function walkDir(root) {
  const out = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(abs);
      else if (entry.isFile()) out.push({ abs, rel: path.relative(root, abs) });
    }
  }
  return out;
}

async function main() {
  const root = path.resolve(config.uploadDir);
  let orphansRemoved = 0;
  let orphanBytes = 0;
  let sessionsAborted = 0;

  // --- 1. orphaned stored files + variants ---
  const { rows } = await pool.query(
    `SELECT storage_path FROM files
     UNION
     SELECT storage_path FROM file_variants`
  );
  const known = new Set(rows.map((r) => path.resolve(root, r.storage_path)));

  if (existsSync(root)) {
    const tmpDir = path.join(root, 'tmp');
    const diskFiles = walkDir(root).filter((f) => !f.abs.startsWith(tmpDir + path.sep));

    for (const f of diskFiles) {
      if (!known.has(path.resolve(f.abs))) {
        console.log(`orphan: ${f.rel} (${statSync(f.abs).size} bytes)`);
        orphanBytes += statSync(f.abs).size;
        orphansRemoved++;
        if (apply) unlinkSync(f.abs);
      }
    }
  }

  // --- 2. abandoned multipart sessions ---
  const { rows: stale } = await pool.query(
    `SELECT id FROM upload_sessions
      WHERE status = 'open' AND created_at < now() - ($1 || ' hours')::interval`,
    [String(sessionHours)]
  );
  for (const s of stale) {
    console.log(`stale session: ${s.id} (open > ${sessionHours}h) -> abort`);
    sessionsAborted++;
    if (apply) {
      await pool.query(`UPDATE upload_sessions SET status = 'aborted' WHERE id = $1`, [s.id]);
      rmSync(path.join(root, 'tmp', s.id), { recursive: true, force: true });
    }
  }

  // --- 3. tmp dirs with no open session ---
  const tmpRoot = path.join(root, 'tmp');
  if (existsSync(tmpRoot)) {
    const { rows: openIds } = await pool.query(
      `SELECT id FROM upload_sessions WHERE status = 'open'`
    );
    const openSet = new Set(openIds.map((r) => r.id));
    for (const entry of readdirSync(tmpRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && !openSet.has(entry.name)) {
        console.log(`stray tmp dir: tmp/${entry.name}`);
        if (apply) rmSync(path.join(tmpRoot, entry.name), { recursive: true, force: true });
      }
    }
  }

  console.log(
    `\n${apply ? 'APPLIED' : 'DRY-RUN'}: ${orphansRemoved} orphan(s) ` +
      `(${(orphanBytes / 1024 / 1024).toFixed(2)} MB), ${sessionsAborted} stale session(s)`
  );
  if (!apply && (orphansRemoved > 0 || sessionsAborted > 0)) {
    console.log('re-run with --apply to enforce.');
  }

  await pool.end();
}

main().catch((err) => {
  console.error('[gc] failed:', err);
  process.exit(1);
});
