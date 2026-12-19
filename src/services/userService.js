import * as userRepository from '../repositories/userRepository.js';
import { generateApiKey } from './apiKey.js';

export async function getUserById(id) {
  return userRepository.findById(id);
}

export async function updateUser(id, { name, quotaBytes }) {
  return userRepository.update(id, { name, quotaBytes });
}

export async function createUserWithApiKey({ name, quotaBytes }) {
  const { key, keyHash, keyPrefix } = await generateApiKey();
  const { user, apiKey } = await userRepository.createWithDefaultKey({
    name,
    quotaBytes,
    keyHash,
    keyPrefix,
  });
  return { user, apiKey, plainKey: key };
}

export async function getUserKeys(userId) {
  return userRepository.findKeys(userId);
}

export async function getUserUsage(userId) {
  return userRepository.findUsage(userId);
}

export async function createApiKey(userId, name) {
  const { key, keyHash, keyPrefix } = await generateApiKey();
  const apiKey = await userRepository.insertApiKey(userId, name, keyHash, keyPrefix);
  return { apiKey, plainKey: key };
}

export async function revokeApiKey(id) {
  return userRepository.revokeApiKey(id);
}