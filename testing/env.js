// Must be imported before any src/ module: config.js captures env at import time.
import path from 'node:path';
import os from 'node:os';
import { mkdtempSync } from 'node:fs';

process.env.NODE_ENV = 'test';
process.env.ACCESS_LOG = 'off';
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.URL_SIGNING_SECRET = 'test-signing-secret';
process.env.DATABASE_URL =
  `postgres://fileserver:fileserver@127.0.0.1:${process.env.TEST_DB_PORT ?? '5433'}/fileserver_test`;
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.UPLOAD_DIR = mkdtempSync(path.join(os.tmpdir(), 'fileserver-test-'));
process.env.MAX_FILE_SIZE_MB = '2';
process.env.RATE_LIMIT_WINDOW_SEC = '60';
process.env.RATE_LIMIT_MAX_REQUESTS = '1000000';
process.env.UPLOAD_RATE_LIMIT_MAX = '1000000';
process.env.ALLOWED_MIME_TYPES =
  'image/png,image/jpeg,image/webp,image/avif,image/gif,text/plain,application/pdf,application/octet-stream,application/json';
process.env.IMAGE_PIPELINE_ENABLED = 'true';
process.env.IMAGE_MAX_PIXELS = '1000000'; // 1MP cap so oversized images fail
process.env.IMAGE_VARIANT_SIZES = 'thumb:150,small:320';
process.env.IMAGE_VARIANT_FORMATS = 'webp,avif';
