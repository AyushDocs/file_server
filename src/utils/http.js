export function contentDisposition(filename, type = 'inline') {
  const clean = String(filename ?? 'download').replace(/[\r\n"\x00-\x1F]/g, '_');
  const ascii = clean.replace(/[^\x20-\x7E]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

export function badRequest(res, code, message) {
  return res.status(400).json({ error: { code, message } });
}
