import 'dotenv/config';

const int = (value, fallback) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: int(process.env.PORT, 3000),
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgres://fileserver:fileserver@localhost:5432/fileserver',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  uploadDir: process.env.UPLOAD_DIR ?? 'uploads',
  maxFileSizeBytes: int(process.env.MAX_FILE_SIZE_MB, 25) * 1024 * 1024,
  allowedMimeTypes: (process.env.ALLOWED_MIME_TYPES ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  adminToken: process.env.ADMIN_TOKEN ?? '',
  mirrorBaseUrls: (process.env.MIRROR_BASE_URLS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  backupDir: process.env.BACKUP_DIR ?? 'backups',
  backupKeep: int(process.env.BACKUP_KEEP, 7),
  urlSigningSecret: process.env.URL_SIGNING_SECRET ?? '',
  signedUrlMaxTtlSec: int(process.env.SIGNED_URL_MAX_TTL_SEC, 7 * 24 * 60 * 60),
  imagePipeline: {
    enabled: (process.env.IMAGE_PIPELINE_ENABLED ?? 'true') !== 'false',
    maxPixels: int(process.env.IMAGE_MAX_PIXELS, 50_000_000),
    sizes: (process.env.IMAGE_VARIANT_SIZES ?? 'thumb:150,small:320,medium:640,large:1024')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const [name, width] = s.split(':');
        return { name: name.trim(), width: Number.parseInt(width, 10) || 150 };
      }),
    formats: (process.env.IMAGE_VARIANT_FORMATS ?? 'webp,avif')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((f) => ['webp', 'avif', 'jpeg', 'png'].includes(f)),
  },
  storageBackend: (process.env.STORAGE_BACKEND ?? 'local').toLowerCase(),
  s3Endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  s3Region: process.env.S3_REGION ?? 'us-east-1',
  s3Bucket: process.env.S3_BUCKET ?? 'files',
  s3AccessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'minioadmin',
  s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'minioadmin',
  s3ForcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? 'true') !== 'false',
  rateLimits: {
    windowSec: int(process.env.RATE_LIMIT_WINDOW_SEC, 60),
    maxRequests: int(process.env.RATE_LIMIT_MAX_REQUESTS, 240),
    uploadMax: int(process.env.UPLOAD_RATE_LIMIT_MAX, 60),
  },
};

if (!['local', 's3'].includes(config.storageBackend)) {
  throw new Error(`Unsupported STORAGE_BACKEND "${config.storageBackend}" (expected "local" or "s3").`);
}

if (!config.adminToken) {
  console.warn('[config] ADMIN_TOKEN is not set; admin endpoints are disabled.');
}

export default config;
