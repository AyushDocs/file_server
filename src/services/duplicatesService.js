import * as duplicatesRepository from '../repositories/duplicatesRepository.js';

export async function listDuplicates(userId, { limit, offset }) {
  const rows = await duplicatesRepository.listDuplicates(userId, { limit, offset });

  return {
    duplicates: rows.map((r) => ({
      sha256: r.sha256,
      count: r.count,
      file_ids: r.file_ids,
      wasted_bytes: Number(r.wasted_bytes),
    })),
    limit,
    offset,
  };
}