import * as tagRepository from '../repositories/tagRepository.js';
import { existsOwned } from '../repositories/fileRepository.js';

export async function listTags(userId) {
  return tagRepository.findAll(userId);
}

export async function createTag(userId, name) {
  return tagRepository.upsert(userId, name);
}

export async function fileOwnedByUser(fileId, userId) {
  return existsOwned(fileId, userId);
}

export async function addTagsToFile(userId, fileId, tagNames) {
  let added = 0;
  for (const rawName of tagNames) {
    const name = String(rawName).trim().toLowerCase();
    if (!name) continue;

    const tag = await tagRepository.upsert(userId, name);
    added += await tagRepository.link(fileId, tag.id);
  }
  return added;
}

export async function removeTagsFromFile(userId, fileId, names) {
  return tagRepository.unlinkByNames(userId, fileId, names);
}

export async function getFileTags(fileId) {
  return tagRepository.findForFile(fileId);
}

export async function deleteTag(userId, tagId) {
  return tagRepository.deleteById(userId, tagId);
}