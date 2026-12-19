import * as bundleRepository from '../repositories/bundleRepository.js';
import { findFilesByIds } from '../repositories/fileRepository.js';

export async function listBundles(userId) {
  return bundleRepository.findAll(userId);
}

export async function createBundle(userId, name, description) {
  return bundleRepository.insert(userId, name, description);
}

export async function getBundle(userId, bundleId) {
  return bundleRepository.findWithFiles(userId, bundleId);
}

export async function bundleBelongsToUser(bundleId, userId) {
  return bundleRepository.existsOwned(bundleId, userId);
}

export async function addFilesToBundle(bundleId, userId, fileIds) {
  const validFiles = await findFilesByIds(fileIds, userId);
  const validSet = new Set(validFiles.map((f) => f.id));

  let order = (await bundleRepository.maxSortOrder(bundleId)) + 1;
  const entries = [];
  for (const fid of fileIds) {
    if (!validSet.has(fid)) continue;
    entries.push({ fileId: fid, sortOrder: order++ });
  }

  if (entries.length === 0) return 0;
  await bundleRepository.insertFiles(bundleId, entries);
  return entries.length;
}

export async function removeFilesFromBundle(bundleId, fileIds) {
  return bundleRepository.deleteFilesByBundle(bundleId, fileIds);
}

export async function getBundleDownload(userId, bundleId) {
  return bundleRepository.findDownload(userId, bundleId);
}

export async function deleteBundle(userId, bundleId) {
  return bundleRepository.remove(userId, bundleId);
}