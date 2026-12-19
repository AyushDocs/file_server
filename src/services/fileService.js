import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import * as storage from './storage.js';
import * as fileRepository from '../repositories/fileRepository.js';
import { generateVariants, isProcessableImage } from './images.js';

export async function insertFileRecord({
  userId,
  originalName,
  relPath,
  absPath,
  mimeType,
  sizeBytes,
  sha256,
  visibility = 'public',
  groupId = null,
}) {
  const status = isProcessableImage(mimeType) ? 'processing' : 'ready';
  const effectiveGroupId = groupId ?? randomUUID();
  const file = await fileRepository.insert({
    userId,
    originalName,
    relPath,
    mimeType,
    sizeBytes,
    sha256,
    status,
    visibility,
    groupId: effectiveGroupId,
    version: 1,
  });
  // Local backend: staged file already sits at its final location.
  // S3 backend: copy staged file into the bucket, then drop the local staging copy.
  await storage.persistStaged(relPath, absPath);
  if (file.status === 'processing') {
    kickOffImagePipeline(file);
  }
  return file;
}

export function kickOffImagePipeline(file) {
  generateVariants(file)
    .then(() => fileRepository.setStatus(file.id, 'ready'))
    .catch((err) => {
      console.error(`[images] variant generation failed for ${file.id}:`, err.message);
      return fileRepository.setStatus(file.id, 'failed');
    });
}

export async function assertQuota(userId, incomingBytes) {
  const quota = await fileRepository.getQuota(userId);
  if (quota == null) return;

  const used = await fileRepository.getUsedBytes(userId);
  if (used + Number(incomingBytes) > Number(quota)) {
    const err = new Error(
      `Storage quota exceeded: ${used + Number(incomingBytes)} bytes needed, quota is ${quota}.`
    );
    err.status = 413;
    err.code = 'quota_exceeded';
    throw err;
  }
}

export async function removeTreeQuietly(absPath) {
  try {
    await rm(absPath, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

export function tmpSessionDir(sessionId) {
  return path.join(storage.storageRoot(), 'tmp', sessionId);
}

/**
 * Hash + sniff-mime + quota-check the staged upload at tmpPath, then persist a
 * file record. The caller is responsible for cleaning up tmpPath on error.
 */
export async function ingestFile({ userId, tmpPath, originalName, declaredMime, sizeBytes, visibility }) {
  const checksum = await storage.hashFileStream(tmpPath);
  const mimeType = await storage.resolveMimeType(tmpPath, declaredMime);
  await assertQuota(userId, sizeBytes);
  const relPath = path.relative(storage.storageRoot(), tmpPath);
  return insertFileRecord({
    userId,
    originalName,
    relPath,
    absPath: tmpPath,
    mimeType,
    sizeBytes,
    sha256: checksum,
    visibility,
  });
}

// ---------- Queries ----------

export async function getFilesByIds(ids, userId) {
  return fileRepository.findFilesByIds(ids, userId);
}

export async function listUserFiles(userId, { limit, offset, tag }) {
  return fileRepository.listUserFiles(userId, { limit, offset, tag });
}

export async function getUserStats(userId) {
  return fileRepository.getUserStats(userId);
}

export async function getOwnedFile(fileId, userId) {
  return fileRepository.findOwnedFile(fileId, userId);
}

export async function getFile(fileId) {
  return fileRepository.findById(fileId);
}

export async function patchFile(fileId, userId, { visibility, originalName }) {
  return fileRepository.patchRow(fileId, userId, { visibility, originalName });
}

export async function deleteFile(fileId, userId) {
  const row = await fileRepository.softDelete(fileId, userId);
  if (!row) return null;
  const ref = storage.resolveStoredPath(row.storage_path);
  if (ref) await storage.removeStored(ref);
  return row;
}

// ---------- Variants ----------

export async function getFileVariants(fileId) {
  return fileRepository.findVariants(fileId);
}

export async function getVariant(fileId, name, format) {
  return fileRepository.findVariant(fileId, name, format);
}

// ---------- Versions ----------

export async function getVersionsForGroup(userId, groupId) {
  return fileRepository.findVersionsForGroup(userId, groupId);
}

export async function insertVersion({ userId, originalName, relPath, absPath, mimeType, sizeBytes, sha256, visibility, groupId }) {
  const version = await fileRepository.nextVersion(groupId);
  const status = isProcessableImage(mimeType) ? 'processing' : 'ready';
  const file = await fileRepository.insertVersionRow({
    userId,
    originalName,
    relPath,
    mimeType,
    sizeBytes,
    sha256,
    status,
    visibility,
    groupId,
    version,
  });
  // Local backend: staged file already sits at its final location.
  // S3 backend: copy staged file into the bucket, then drop the local staging copy.
  await storage.persistStaged(relPath, absPath);
  if (file.status === 'processing') {
    kickOffImagePipeline(file);
  }
  return file;
}

export async function ingestVersion({ userId, tmpPath, originalName, declaredMime, sizeBytes, visibility, groupId }) {
  const checksum = await storage.hashFileStream(tmpPath);
  const mimeType = await storage.resolveMimeType(tmpPath, declaredMime);
  await assertQuota(userId, sizeBytes);
  const relPath = path.relative(storage.storageRoot(), tmpPath);
  return insertVersion({
    userId,
    originalName,
    relPath,
    absPath: tmpPath,
    mimeType,
    sizeBytes,
    sha256: checksum,
    visibility,
    groupId,
  });
}