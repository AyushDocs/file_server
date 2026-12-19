# file_server

Self-hosted, Cloudinary-style file storage API built with Node.js + Express.

- **Files on the filesystem** (`uploads/YYYY/MM/DD/<uuid>.<ext>`), **metadata in Postgres**
- **API-key auth** per user (keys stored as SHA-256 hashes, shown once at creation)
- **Per-API-key rate limiting** backed by Redis (separate limits for general requests and uploads)
- **File size limits** (default 25 MB), optional MIME whitelist
- **Content sniffing**: real type detected from magic bytes (`file-type`), not client headers; mismatches are downgraded to `application/octet-stream`
- **Storage quotas** per user (`quota_bytes`), enforced on upload and multipart complete
- **Image bomb protection**: uploads whose pixel count exceeds `IMAGE_MAX_PIXELS` fail instead of being decoded
- **Private files + signed URLs**: per-file `visibility` (public/private), HMAC-signed expiring links for private files
- **Image pipeline**: automatic multi-size / multi-format derivatives via sharp
- **Chunked uploads**: split large files into parts, upload in parallel, server reassembles + verifies sha256
- **Multi-source downloads**: manifest endpoint + parallel segmented downloader (pull ranges from several nodes at once)
- **Backups**: one-command backup/restore of metadata + file tree
- **Gzip compression**: JSON metadata responses compressed automatically (threshold 128 bytes)
- **Batch download**: select multiple files, download as a single zip
- **Bundles**: named file groups (e.g. "mobile-homepage") — create once, download as zip anytime
- **Web UI**: upload form, file browser, bundle manager at `/ui`
- Public delivery URLs with `Range` support, ETag, CORS, download counting

## Quick start

```bash
docker compose up -d --build          # app on :3000
# optional second node for multi-source downloads:
docker compose --profile multi up -d  # app2 on :3001 (shared storage/DB/Redis)
```

Migrations run automatically on boot.

### 1. Create a user + API key (admin)

```bash
curl -X POST http://localhost:3000/v1/admin/users \
  -H "X-Admin-Token: dev-admin-token-change-me" \
  -H "Content-Type: application/json" \
  -d '{"name":"ayush"}'
```

The response contains the key **once** — store it. Change `ADMIN_TOKEN` before real use.

### 2. Upload

```bash
curl -X POST http://localhost:3000/v1/files/upload \
  -H "Authorization: Bearer fs_x..." \
  -F "file=@cat.png"
```

(`X-API-Key:` header also works.) Images come back with `status:"processing"` while variants generate; everything else is `ready` immediately.

Pass `visibility=private` to restrict the file to signed URLs:

```bash
curl -X POST http://localhost:3000/v1/files/upload \
  -H "Authorization: Bearer fs_x..." \
  -F "file=@secret.pdf" \
  -F "visibility=private"
```

### 3. Retrieve

```bash
curl http://localhost:3000/v1/files/<id>                 # public, streams the file
curl "http://localhost:3000/v1/files/<id>?download=1"    # attachment download
curl http://localhost:3000/v1/files/<id>/metadata        # JSON metadata
curl http://localhost:3000/v1/files/<id>/variants        # list image variants
curl http://localhost:3000/v1/files/<id>/variants/thumb.webp   # a derivative
```

Authenticated (owner-only): `GET /v1/files?limit=&offset=` (list), `GET /v1/files/stats/me`, `DELETE /v1/files/:id`.

## Chunked (multipart) upload

Split a large file client-side and upload parts in parallel:

```bash
# 1. create session
curl -X POST http://localhost:3000/v1/files/multipart \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"file_name":"movie.mp4","content_type":"video/mp4","part_count":4}'
# => { "upload_id": "...", "part_url_template": "...", ... }

# 2. PUT each part (parallelizable)
curl -X PUT .../v1/files/multipart/<upload_id>/parts/1 -H "Authorization: Bearer $KEY" -F "file=@part_00"

# 3. complete (server concatenates in order, hashes, inserts metadata)
curl -X POST .../v1/files/multipart/<upload_id>/complete -H "Authorization: Bearer $KEY"

# abort anytime: DELETE .../v1/files/multipart/<upload_id>
```

Missing parts are reported on complete; each part is capped at `MAX_FILE_SIZE_MB`.

## Image pipeline

Uploads with an image MIME type are automatically processed into every configured size × format (default: `thumb:150, small:320, medium:640, large:1024` × `webp, avif` + original format). Variants are generated in the background; the file row carries `status`: `processing` → `ready` (or `failed`). Variant URLs are immutable and served with 1-year cache headers.

Configure via `IMAGE_VARIANT_SIZES`, `IMAGE_VARIANT_FORMATS`, `IMAGE_PIPELINE_ENABLED`.

## Multi-source downloads

`GET /v1/files/:id/manifest` returns size, sha256, recommended chunk size, and every source that can serve the file (this node + `MIRROR_BASE_URLS`). Clients download different byte ranges from different sources simultaneously — any HTTP range-capable downloader works, or use the bundled client:

```bash
node scripts/parallel-download.js \
  http://localhost:3000/v1/files/<id>/manifest out.bin --segments 8
# segment 3/8 [bytes ...] <- localhost:3001   (round-robin across sources)
# sha256 verified: ...
```

Run the stack with `--profile multi` to get two nodes sharing storage; both URLs appear in the manifest and segments are pulled from both concurrently.

## Backups

```bash
docker compose exec app node scripts/backup.js     # or: npm run backup (host)
# -> /data/backups/backup-<ts>/{metadata.ndjson, files/, manifest.json}
```

All tables are dumped as NDJSON (keys remain hashed), the uploads tree is copied verbatim, old backups pruned to `BACKUP_KEEP`. Restore:

```bash
docker compose exec app node scripts/restore.js /data/backups/backup-<ts> --force
```

Restores rows (ids preserved → API keys keep working) and the file tree. Verified roundtrip: keys, files, and variants all survive.

## Garbage collection

`scripts/gc.js` reconciles the filesystem against the database and cleans up:

- **Orphan files** on disk with no DB row (e.g. after a crash or a DB reset while storage persisted)
- **Stale multipart sessions** (open longer than `--session-hours`, default 24h) — aborted like an explicit abort
- **Stray `tmp/` directories** left behind by interrupted operations

```bash
docker compose exec app node scripts/gc.js             # dry run: report only
docker compose exec app node scripts/gc.js --apply     # actually delete
docker compose exec app node scripts/gc.js --apply --session-hours 2
```

Dry-run output is safe to inspect; nothing is removed without `--apply`. Or: `npm run gc`.

## Signed URLs (private files)

Files uploaded with `visibility=private` are not publicly accessible. The file owner (or anyone with a valid signature) can request a time-limited signed URL:

```bash
# Sign a private file (owner only)
curl -X POST http://localhost:3000/v1/files/<id>/sign \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"expires_in": 3600}'
# => { "url": "http://...?exp=...&sig=...", "expires_at": "...", ... }

# Anonymous access with valid signature
curl "http://localhost:3000/v1/files/<id>?exp=...&sig=..."

# Owner can always access their own private files with their API key (no signature needed)
curl -H "Authorization: Bearer $KEY" http://localhost:3000/v1/files/<id>
```

Set `URL_SIGNING_SECRET` to enable the sign endpoint; `SIGNED_URL_MAX_TTL_SEC` caps the maximum `expires_in` (default 7 days). Private files are also gated on variants, metadata, and manifest endpoints.

To change a file's visibility after upload:

```bash
curl -X PATCH http://localhost:3000/v1/files/<id> \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"visibility": "public"}'
```

## Batch download

Download multiple files as a single zip:

```bash
curl -X POST http://localhost:3000/v1/download \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"file_ids":["<id1>","<id2>","<id3>"]}' \
  -o files.zip
```

Maximum 100 files per batch. Only your own files are included; unknown or other users' IDs are silently skipped.

## Bundles

Bundles are named groups of files — create once, download as a zip anytime. Useful for website asset packs (e.g. "mobile-homepage" = CSS + JS + images).

```bash
# Create a bundle
curl -X POST http://localhost:3000/v1/bundles \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"mobile-homepage","description":"CSS + JS for mobile"}'

# Add files to it
curl -X POST http://localhost:3000/v1/bundles/<bundle_id>/files \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"file_ids":["<id1>","<id2>"]}'

# Download the bundle as a zip
curl -H "Authorization: Bearer $KEY" \
  http://localhost:3000/v1/bundles/<bundle_id>/download \
  -o mobile-homepage.zip

# List bundles
curl -H "Authorization: Bearer $KEY" http://localhost:3000/v1/bundles

# Get bundle details (includes file list)
curl -H "Authorization: Bearer $KEY" http://localhost:3000/v1/bundles/<bundle_id>

# Remove files from a bundle
curl -X DELETE http://localhost:3000/v1/bundles/<bundle_id>/files \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"file_ids":["<id1>"]}'

# Delete a bundle (does not delete the files)
curl -X DELETE http://localhost:3000/v1/bundles/<bundle_id> \
  -H "Authorization: Bearer $KEY"
```

## Web UI

A browser-based interface at `http://localhost:3000/ui/`, built as a small React app (`ui/`):

- Set your API key (saved in localStorage)
- Upload files with visibility selector
- Browse files with status, size, type, and version info; filter by tag
- Select files and download as a zip
- Create bundles, add selected files, download and delete bundles
- Tags, storage analytics, and audit log panels

Build the UI and it is served as static assets from `/ui`:

```bash
npm run build:ui     # build React app into ui/dist (served by Express)
```

Dev mode with hot reload and API proxy to `localhost:3000`:

```bash
npm --prefix ui run dev
```

## Tests

```bash
npm test          # node:test runner against live db+redis (localhost)
```

Tests require Postgres and Redis published on `127.0.0.1:5432` and `127.0.0.1:6379` (compose publishes these by default). The suite creates a dedicated `fileserver_test` database, runs migrations, and truncates all tables before each run. Covers: auth, upload/download roundtrips, content sniffing, MIME whitelist, size limits, quota enforcement, range requests, multipart chunking, image variant pipeline + pixel cap, signed URLs + private visibility, admin key management, and download accounting.

## Admin endpoints (`X-Admin-Token` header)

| Method | Path                        | Purpose                          |
|--------|-----------------------------|----------------------------------|
| POST   | `/v1/admin/users`           | Create user + first API key (accepts `quota_bytes`) |
| GET    | `/v1/admin/users/:id`       | User details, keys, usage        |
| PATCH  | `/v1/admin/users/:id`       | Set quota (`{"quota_bytes": N}`, `null` = unlimited) |
| POST   | `/v1/admin/users/:id/api-keys` | Issue an additional key       |
| DELETE | `/v1/admin/api-keys/:id`    | Revoke a key                     |

## Configuration (env)

| Var                        | Default              | Meaning                              |
|----------------------------|----------------------|--------------------------------------|
| `PORT`                     | `3000`               | HTTP port                            |
| `DATABASE_URL`             | compose-provided     | Postgres connection string           |
| `REDIS_URL`                | compose-provided     | Redis connection string              |
| `STORAGE_BACKEND`         | `local`              | `local` (fs) or `s3` (S3-compatible)  |
| `UPLOAD_DIR`               | `./uploads`          | Staging/object root (fs backend)     |
| `S3_ENDPOINT`              | `http://localhost:4566` | S3-compatible endpoint (LocalStack, AWS S3, GCS, …) |
| `S3_REGION`                | `us-east-1`          | S3 region                           |
| `S3_BUCKET`                | `files`              | Bucket name                          |
| `S3_ACCESS_KEY_ID`        | `test`               | S3 access key                        |
| `S3_SECRET_ACCESS_KEY`    | `test`               | S3 secret key                        |
| `S3_FORCE_PATH_STYLE`     | `true`               | Path-style addressing                |
| `ADMIN_TOKEN`              | *(unset = admin disabled)* | Shared secret for admin routes |
| `MAX_FILE_SIZE_MB`         | `25`                 | Per-file/per-part upload limit       |
| `ALLOWED_MIME_TYPES`       | *(all allowed)*      | Comma-separated whitelist            |
| `RATE_LIMIT_WINDOW_SEC`    | `60`                 | Fixed window length                  |
| `RATE_LIMIT_MAX_REQUESTS`  | `240`                | General requests / key / window      |
| `UPLOAD_RATE_LIMIT_MAX`    | `60`                 | Uploads / key / window               |
| `IMAGE_PIPELINE_ENABLED`   | `true`               | Generate image variants              |
| `IMAGE_MAX_PIXELS`         | `50000000`           | Max pixels sharp will decode (bomb guard) |
| `IMAGE_VARIANT_SIZES`      | `thumb:150,small:320,medium:640,large:1024` | name:width pairs |
| `IMAGE_VARIANT_FORMATS`    | `webp,avif`          | webp/avif/jpeg/png                   |
| `MIRROR_BASE_URLS`         | *(empty)*            | Extra sources listed in manifests    |
| `BACKUP_DIR` / `BACKUP_KEEP` | `./backups` / `7`  | Backup target + retention            |
| `URL_SIGNING_SECRET`       | *(empty = disabled)* | HMAC secret for signed URLs        |
| `SIGNED_URL_MAX_TTL_SEC`   | `604800` (7d)      | Max allowed `expires_in` for signed URLs |
| `ACCESS_LOG`               | `on`                 | `off` disables morgan                |

Copy `.env.example` to `.env` to override; docker-compose reads it automatically.

### Storage backends

- `STORAGE_BACKEND=local` (default): files live on the local filesystem (`UPLOAD_DIR`), served via `fs` streams. Good for dev and single-node deploys.
- `STORAGE_BACKEND=s3`: files live in any S3-compatible object store (LocalStack in compose, AWS S3, GCS, AzBlob). The app stages uploads in local disk and copies them into the bucket (`persistStaged`), serves objects via S3 `GetObject`/`HeadObject` (with byte-range support), and deletes via `DeleteObject`. Buckets are created automatically on boot (`ensureBucket`).

## Benchmarks

`npm run bench` (autocannon). Requires `BENCH_KEY` + `BENCH_FILE_ID`; raise rate limits first (see script header). Measured on the dev Docker Desktop stack, 15s per level:

### k6

`k6 run bench/k6/scenario.js` with `-e BASE_URL=... -e FILE_ID=... -e RPS=... -e DURATION=...` (add `-e VUS=...`).
Scenarios: sustained constant-arrival-rate download load (health/gating logic identical to autocannon).

| Scenario                  | conn | req/s   | p50    | p99     | notes                          |
|---------------------------|------|---------|--------|---------|--------------------------------|
| GET /health               | 100  | ~1.6k   | 69ms   | 104ms   | event-loop floor               |
| GET file (1MB)            | 10   | 38      | 258ms  | 823ms   | ~38 MB/s                       |
| GET file (1MB) *loopback* | 50   | **200** | —      | —       | ~200 MB/s, no Docker proxy cap |
| POST upload (32KB)        | 10   | ~160    | 49ms   | 230ms   | incl. hashing + DB insert      |
| GET variant thumb.webp    | 100  | ~665    | 148ms  | 188ms   |                                |

Profiling note: the first benchmark run exposed a real bottleneck — per-request `UPDATE ... SET download_count/last_used_at` caused same-row lock contention under concurrency (36 req/s). Counters are now buffered in memory and flushed every 5s (`src/services/usageBuffer.js`), which restored streaming to the raw-server ceiling (~200 req/s loopback). Throughput through Docker Desktop's published port is capped by its NAT proxy (~40 MB/s); expect line-rate on a normal host/network install.

## Error codes

| Status | Code                   | When                                  |
|--------|------------------------|---------------------------------------|
| 401    | `missing_api_key` / `invalid_api_key` | Bad or revoked key     |
| 403    | `forbidden`            | Wrong admin token                     |
| 403    | `signature_required` / `invalid_signature` | Private file without/with bad signature |
| 404    | `not_found`            | Unknown/deleted id                    |
| 409    | `still_processing`     | Variants not ready yet                |
| 410    | `signature_expired`    | Signed URL has expired                |
| 413    | `file_too_large` / `part_too_large`   | Over size limit        |
| 413    | `quota_exceeded`       | Upload would exceed user's `quota_bytes` |
| 415    | `unsupported_media_type` | MIME not in whitelist               |
| 429    | `rate_limit_exceeded`  | Over limit (see `Retry-After`)        |

Rate-limit headers (`X-RateLimit-Limit/Remaining/Reset`) are returned on every keyed request. If Redis is down the limiter fails open rather than blocking traffic.

## Notes

- Deleting a file unlinks it from disk and soft-deletes the DB row (audit trail).
- Keys are hashed (SHA-256); a DB leak does not leak usable keys.
- Download counters flush every 5s (eventual consistency by design — no row locks).
- Stored MIME type comes from content sniffing, not the client's `Content-Type`; a mismatch (e.g. HTML renamed to `.png`) is stored as `application/octet-stream` and never rendered inline as an image. The sniffed type is also what gates the image pipeline and the MIME whitelist.
- Quota usage counts live file bytes only; deletes free quota immediately. Current usage/limit is visible in `GET /v1/files/stats/me`.
- Run locally without Docker: `npm install`, start Postgres + Redis, then `npm run dev`.

---

## What we built (project summary)

This project started as a minimal file server and evolved into a production-grade, self-hosted Cloudinary-style platform. Here is the full scope:

### Core server

Express 5 with Helmet (security headers), CORS, Morgan (access logs), gzip compression, JSON body parsing. Postgres metadata store with idempotent migrations on boot. Redis-backed rate limiting per API key (separate general/upload limits, fails open if Redis is down). Filesystem storage at `uploads/YYYY/MM/DD/<uuid>.ext`, soft-delete with audit trail.

### Upload and delivery

Single-file upload via multipart form (multer on disk, sha256 hashed, DB row inserted). Chunked/multipart upload (create session, PUT parts in parallel, server concatenates and verifies sha256). Range requests (prefix, suffix, mid), ETag, Content-Disposition (inline/attachment). Download counting buffered in-memory and flushed every 5s (no row lock contention, ~200 req/s loopback).

### Image pipeline

Automatic variants: every image processed into a size x format matrix (default: thumb/small/medium/large x webp/avif + original). Background processing with file status `processing` -> `ready` (or `failed`), variant URLs immutable with 1-year cache headers. Pixel bomb protection via `IMAGE_MAX_PIXELS` cap (default 50MP).

### Multi-source downloads

Manifest endpoint returns size, sha256, chunk size, and every source (self + `MIRROR_BASE_URLS`). Parallel downloader (`scripts/parallel-download.js`) pulls byte ranges from multiple nodes concurrently, sha256 verified.

### Security hardening

Content sniffing: `file-type` magic-byte detection; mismatches downgraded to `application/octet-stream` (prevents XSS via HTML disguised as images). Storage quotas: per-user `quota_bytes`, enforced on upload and multipart complete, 413 on exceed. MIME whitelist: optional `ALLOWED_MIME_TYPES` checked against sniffed type. File size limits: per-file/per-part cap via multer.

### Private files and signed URLs

Per-file visibility: `public` (open delivery) or `private` (signature required). HMAC-signed expiring links via `POST /:id/sign` with `expires_in`, returns signed URLs. Owner bypass: authenticated owners can always access their own private files via API key. Full gating: variants, metadata, manifest, and content routes all respect visibility. Signature format: `HMAC-SHA256(secret, "fileId.exp")` base64url with timing-safe comparison.

### Operations

Backups: NDJSON dump + file tree copy, roundtrip-verified (keys, files, variants survive). Garbage collection: orphan files, stale multipart sessions, stray tmp directories. Admin API: user CRUD, key issuance/revocation, quota management, PATCH visibility. Batch download: POST file IDs, get a zip back. Bundles: named file groups, CRUD + zip download. Web UI: upload form, file browser, bundle manager at `/ui`.

### Performance

Benchmark suite (autocannon-based, `npm run bench`, 5 scenarios). Bottleneck found and fixed: per-request `UPDATE download_count` caused lock contention (36 req/s -> 200 req/s with in-memory buffering). Docker Desktop NAT proxy caps published-port throughput (~40 MB/s); line-rate on normal host.

### Quality

54 automated tests (node:test + native fetch, zero new test dependencies). Covers: auth, upload/download roundtrips, content sniffing, MIME whitelist, size limits, quota enforcement + PATCH, range requests, multipart chunking, image pipeline + pixel cap, signed URLs + private visibility, admin key management, download accounting, gzip compression, batch download, bundles, web UI. Test infrastructure: dedicated `fileserver_test` DB, isolated per-run, trusted fixtures via admin API.
