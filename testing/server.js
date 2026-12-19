import assert from 'node:assert/strict';
import pg from 'pg';
import { createHash } from 'node:crypto';

const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

let app;
let server;
let baseUrl;

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export async function startServer() {
  if (server) return baseUrl;

  // 1. Ensure the test database exists (pool connects lazily, so this is safe).
  const adminUrl = new URL(process.env.DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE fileserver_test');
  } catch (err) {
    if (err.code !== '42P04') throw err; // duplicate_database is fine
  } finally {
    await admin.end();
  }

  // 2. Import app modules only after env is set, then migrate + clean slate.
  const { default: _app } = await import('../src/app.js');
  const { runMigrations } = await import('../src/db/migrate.js');
  const { pool } = await import('../src/db/pool.js');
  const { redis } = await import('../src/lib/redis.js');

  await runMigrations();
  await pool.query(
    `TRUNCATE users, api_keys, files, file_variants, upload_sessions, upload_parts, tags, file_tags, audit_log, bundles, bundle_files CASCADE`
  );

  app = _app;
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  globalThis.__testTeardown = async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => setTimeout(resolve, 750)); // let background pipelines drain
    await Promise.allSettled([pool.end(), redis.quit()]);
  };

  return baseUrl;
}

export function api(pathname, { method = 'GET', key, admin, body, form, headers = {} } = {}) {
  const h = { ...headers };
  if (key) h.authorization = `Bearer ${key}`;
  if (admin) h['x-admin-token'] = ADMIN_TOKEN;
  if (body !== undefined && !form) {
    h['content-type'] = 'application/json';
  }
  return fetch(`${baseUrl}${pathname}`, {
    method,
    headers: h,
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
}

export async function createUser(name, quotaBytes) {
  const res = await api('/v1/admin/users', {
    method: 'POST',
    admin: true,
    body: { name, ...(quotaBytes !== undefined ? { quota_bytes: quotaBytes } : {}) },
  });
  assert.equal(res.status, 201, `createUser(${name}) failed`);
  const data = await res.json();
  return { user: data.user, key: data.api_key.key };
}

export function uploadForm(buffer, filename, contentType, extraFields = {}) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: contentType }), filename);
  for (const [k, v] of Object.entries(extraFields)) form.append(k, v);
  return form;
}

export async function upload(key, buffer, { filename = 'f.bin', contentType = 'application/octet-stream', ...fields } = {}) {
  const res = await api('/v1/files/upload', {
    method: 'POST',
    key,
    form: uploadForm(buffer, filename, contentType, fields),
  });
  return res;
}

export async function uploadOk(key, buffer, opts = {}) {
  const res = await upload(key, buffer, opts);
  if (res.status !== 201) {
    const detail = await res.text();
    assert.fail(`upload failed: ${res.status} ${detail}`);
  }
  return (await res.json()).file;
}

/** Polls metadata until status leaves 'processing' (or deadline hits). */
export async function waitProcessed(key, fileId, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await api(`/v1/files/${fileId}/metadata`, { key });
    const { file } = await res.json();
    if (file.status !== 'processing') return file;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`file ${fileId} still processing after ${timeoutMs}ms`);
}
