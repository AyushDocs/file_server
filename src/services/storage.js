import path from 'node:path';
import { createHash } from 'node:crypto';
import { createReadStream as createFsReadStream } from 'node:fs';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { fileTypeFromFile } from 'file-type';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  CreateBucketCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { Transform, Readable } from 'node:stream';
import config from '../config.js';

export const storageBackend = config.storageBackend;

const isS3 = storageBackend === 's3';

const s3 = isS3
  ? new S3Client({
      region: config.s3Region,
      endpoint: config.s3Endpoint,
      forcePathStyle: config.s3ForcePathStyle,
      credentials: {
        accessKeyId: config.s3AccessKeyId,
        secretAccessKey: config.s3SecretAccessKey,
      },
    })
  : null;

const BUCKET = config.s3Bucket;

function dayKey(d = new Date()) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}/${m}/${day}`;
}

function toKey(relPath) {
  return String(relPath ?? '')
    .split(path.sep)
    .join('/')
    .replace(/^\.?\//, '');
}

export function storageRoot() {
  return path.resolve(config.uploadDir);
}

export function safeExtension(originalName) {
  const ext = path.extname(originalName ?? '').toLowerCase();
  if (!ext || ext.length > 12 || !/^\.[a-z0-9]+$/.test(ext)) return '';
  return ext;
}

export async function ensureUploadDir() {
  const dir = path.join(storageRoot(), dayKey());
  await mkdir(dir, { recursive: true });
  return dir;
}

export function tmpSessionDir(sessionId) {
  return path.join(storageRoot(), 'tmp', sessionId);
}

/**
 * Resolve a stored key (as persisted in DB `storage_path`) to a backend-native
 * reference: absolute local path when running on the local backend, S3 object key
 * when running on the S3 backend. Returns null when the key is unsafe.
 */
export function resolveStoredPath(relPath) {
  const key = toKey(relPath);
  if (!key || key === '.' || key.startsWith('../') || key.includes('/../') || key.endsWith('/..')) {
    return null;
  }
  if (isS3) return key;
  const root = storageRoot();
  const abs = path.resolve(root, key);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

/** Delete a persisted object (local backend: unlink; S3 backend: delete marker). */
export async function removeStored(ref) {
  if (!ref) return;
  if (isS3) {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: ref }));
    return;
  }
  await unlink(ref);
}

/** Remove a staged upload file sitting in local filesystem staging. */
export async function removeStaged(absPath) {
  if (!absPath) return;
  try {
    await unlink(absPath);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

/** Remove a staged upload file sitting in local filesystem staging. */
export const removeFileQuietly = removeStaged;

/** Get object metadata: { size } for local path or S3 key. Throws when missing. */
export async function statObject(ref) {
  if (isS3) {
    try {
      const out = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: ref }));
      return { size: Number(out.ContentLength ?? 0) };
    } catch (err) {
      const e = new Error('Object not found.');
      e.status = 404;
      throw e;
    }
  }
  const s = await stat(ref);
  return { size: s.size };
}

function toNodeStream(body) {
  if (!body) throw new Error('Empty object body.');
  if (typeof body.pipe === 'function') return body; // already a Node stream
  return Readable.fromWeb(body);
}

async function s3GetStream(key) {
  const response = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  return toNodeStream(response.Body);
}

/** Create a readable for an object; supports optional [start, end] byte range (local + S3). */
export async function createReadStream(ref, { start, end } = {}) {
  if (!isS3) {
    const opts = start === undefined && end === undefined ? undefined : { start, end };
    return createFsReadStream(ref, opts);
  }
  const nodeStream = await s3GetStream(ref);
  if (start === undefined && end === undefined) return nodeStream;
  const s = start ?? 0;
  const e = end === undefined ? undefined : end;
  let filePos = 0; // absolute position of the current chunk start
  let emitted = 0; // wanted bytes emitted so far
  let stopped = false;
  const transform = nodeStream.pipe(
    new Transform({
      transform(chunk, _enc, cb) {
        if (stopped) return cb();
        let data = chunk;
        if (filePos < s) {
          const drop = Math.min(s - filePos, data.length);
          data = data.subarray(drop);
          filePos += drop;
        }
        const limit = e === undefined ? data.length : e - s - emitted + 1;
        const out = data.length > limit ? data.subarray(0, limit) : data;
        if (out.length > 0) {
          cb(null, out);
          filePos += out.length;
          emitted += out.length;
          if (e !== undefined && emitted >= e - s + 1) stopped = true;
        } else {
          cb();
        }
      },
      flush(cb) {
        cb();
      },
    })
  );
  return transform;
}

/** Upload an object: source is a local file path (fs stream) or Buffer. Local backend is a no-op. */
export async function putObject(key, source) {
  if (!isS3) return;
  const input = { Bucket: BUCKET, Key: key };
  if (typeof source === 'string') {
    const s = await stat(source);
    input.Body = createFsReadStream(source);
    input.ContentLength = s.size;
  } else {
    input.Body = source;
  }
  await s3.send(new PutObjectCommand(input));
}

/**
 * Persist a staged upload into object storage and clean up the local staged copy.
 * Local backend: no-op (staged file already is the object). S3: copy + delete local.
 */
export async function persistStaged(key, absPath) {
  if (!isS3) return;
  await putObject(key, absPath);
  await removeStaged(absPath);
}

/** SHA-256 hex of a local staged file. */
export async function hashFileStream(absPath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createFsReadStream(absPath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** Sniff magic bytes from a local staged file; downgrade image-ish lies to octet-stream. */
export async function resolveMimeType(absPath, declaredMime) {
  const declared = String(declaredMime ?? '').toLowerCase() || 'application/octet-stream';
  let detected = null;
  try {
    detected = await fileTypeFromFile(absPath);
  } catch {
    /* unreadable - fall through to declared */
  }
  if (detected?.mime) {
    if (detected.mime !== declared) {
      console.warn(`[sniff] corrected mime ${declared} -> ${detected.mime}`);
    }
    return detected.mime;
  }
  if (declared.startsWith('image/')) return 'application/octet-stream';
  return declared;
}

/** Ensure the S3 bucket exists (no-op for local backend). */
export async function ensureBucket() {
  if (!isS3) return;
  try {
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
  } catch (err) {
    // 409 BucketAlreadyExists is fine
    if (err.name !== 'BucketAlreadyExists' && err.statusCode !== 409) throw err;
  }
}

/** List object keys under a prefix (S3) or walk local storage root (local). */
export async function listKeys(prefix = '') {
  if (isS3) {
    const keys = [];
    let token;
    do {
      const out = await s3.send(
        new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: token })
      );
      for (const obj of out.Contents ?? []) {
        if (obj.Key) keys.push(obj.Key);
      }
      token = out.NextContinuationToken;
    } while (token);
    return keys;
  }
  const root = storageRoot();
  const out = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(abs);
      else if (entry.isFile()) out.push({ abs, rel: toKey(path.relative(root, abs)) });
    }
  }
  return out;
}

export const storage = {
  backend: storageBackend,
  root: storageRoot,
  ensureUploadDir,
  tmpSessionDir,
  resolveStoredPath,
  removeStored,
  removeStaged,
  removeFileQuietly,
  statObject,
  createReadStream,
  putObject,
  persistStaged,
  hashFileStream,
  resolveMimeType,
  ensureBucket,
  listKeys,
};
