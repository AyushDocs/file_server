const KEY_NAME = 'fs_key';

export function getStoredKey() {
  return localStorage.getItem(KEY_NAME) ?? '';
}

export function storeKey(key) {
  localStorage.setItem(KEY_NAME, key);
}

export async function api(pathname, { key, method = 'GET', body, form } = {}) {
  const headers = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/v1${pathname}`, {
    method,
    headers,
    body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  return res;
}

export async function apiJson(pathname, opts) {
  const res = await api(pathname, opts);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    let message = data?.error?.message;
    if (!message) {
      message = typeof data === 'string' && data ? data : `HTTP ${res.status}`;
    }
    throw new Error(message);
  }
  return data;
}

export function fmt(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}