import pg from 'pg';
import config from '../config.js';

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // Sized for horizontal scale-out: each app instance holds up to 10 conns.
  // Raise via DB_POOL_MAX for very large fleets.
  max: intFromEnv('DB_POOL_MAX', 10),
});

function intFromEnv(name, fallback) {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
