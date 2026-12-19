export function fileUrls(req, id) {
  const base = `${req.protocol}://${req.get('host')}/v1/files/${id}`;
  return {
    url: base,
    download_url: `${base}?download=1`,
    metadata_url: `${base}/metadata`,
  };
}

export function serializeFile(row, req) {
  return {
    id: row.id,
    original_name: row.original_name,
    mime_type: row.mime_type,
    size_bytes: Number(row.size_bytes),
    sha256: row.sha256,
    status: row.status ?? 'ready',
    visibility: row.visibility ?? 'public',
    version: row.version ?? 1,
    group_id: row.group_id,
    download_count: row.download_count,
    created_at: row.created_at,
    ...fileUrls(req, row.id),
  };
}

export function serializeUser(row) {
  return {
    ...row,
    quota_bytes: row.quota_bytes == null ? null : Number(row.quota_bytes),
  };
}
