import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import * as storage from './storage.js';
import * as multipartRepository from '../repositories/multipartRepository.js';
import { insertFileRecord, assertQuota, removeTreeQuietly, tmpSessionDir } from './fileService.js';

export async function createSession(userId, { fileName, mimeType, partCount, visibility }) {
  return multipartRepository.createSession(userId, { fileName, mimeType, partCount, visibility });
}

export async function getOpenSession(id, userId) {
  return multipartRepository.findOpenSession(id, userId);
}

export async function savePart(sessionId, partNumber, sizeBytes, filePath) {
  const relPath = path.relative(storage.storageRoot(), filePath);
  await multipartRepository.upsertPart(sessionId, partNumber, sizeBytes, relPath);
}

export async function countParts(sessionId) {
  return multipartRepository.countParts(sessionId);
}

class HashTap extends Transform {
  constructor(sharedHash) {
    super();
    this.sharedHash = sharedHash;
  }
  _transform(chunk, _enc, cb) {
    this.sharedHash.update(chunk);
    cb(null, chunk);
  }
}

async function concatParts(parts, outAbs) {
  const hash = createHash('sha256');
  const out = createWriteStream(outAbs);
  for (const p of parts) {
    // fresh Transform per part - streams cannot be reused after pipeline ends them
    const tap = new HashTap(hash);
    await pipeline(createReadStream(p), tap, out, { end: false });
  }
  out.end();
  await new Promise((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
  });
  return hash.digest('hex');
}

/**
 * Reassemble parts, verify integrity, enforce quota, persist a file record and
 * finalize the session. Throws coded errors ('missing_parts', 'storage_error')
 * that the route maps onto HTTP responses.
 */
export async function completeSession(session) {
  const parts = await multipartRepository.findParts(session.id);

  const expected = session.part_count ?? parts.length;
  const missing = [];
  for (let i = 1; i <= expected; i++) {
    if (!parts.some((p) => p.part_number === i)) missing.push(i);
  }
  if (missing.length > 0) {
    const err = new Error(
      `Missing parts: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? '...' : ''}`
    );
    err.code = 'missing_parts';
    err.missing = missing;
    throw err;
  }

  // Parts live in local staging (multer disk storage) until final assembly.
  const absParts = parts
    .map((p) => {
      const rel = String(p.storage_path ?? '')
        .split(path.sep)
        .join('/')
        .replace(/^\.?\//, '');
      const abs = path.resolve(storage.storageRoot(), rel);
      return abs.startsWith(storage.storageRoot() + path.sep) ? abs : null;
    })
    .filter(Boolean);
  if (absParts.length !== parts.length) {
    const err = new Error('One or more parts are missing from storage.');
    err.code = 'storage_error';
    throw err;
  }

  const dir = await storage.ensureUploadDir();
  const finalName = `${randomUUID()}${storage.safeExtension(session.original_name)}`;
  const outAbs = path.join(dir, finalName);

  const sha256 = await concatParts(absParts, outAbs);
  const totalSize = (await stat(outAbs)).size;

  let file;
  try {
    const mimeType = await storage.resolveMimeType(outAbs, session.mime_type);
    await assertQuota(session.user_id, totalSize);
    file = await insertFileRecord({
      userId: session.user_id,
      originalName: session.original_name,
      relPath: path.relative(storage.storageRoot(), outAbs),
      absPath: outAbs,
      mimeType,
      sizeBytes: totalSize,
      sha256,
      visibility: session.visibility ?? 'public',
    });
  } catch (err) {
    await storage.removeStaged(outAbs);
    throw err;
  }

  await multipartRepository.markCompleted(session.id);
  await removeTreeQuietly(tmpSessionDir(session.id));

  return file;
}

export async function abortSession(id, userId) {
  const aborted = await multipartRepository.markAborted(id, userId);
  if (!aborted) return false;
  await removeTreeQuietly(tmpSessionDir(id));
  return true;
}