import { getAnalyticsData } from '../repositories/analyticsRepository.js';

export async function getAnalytics(userId) {
  const { totals, byMime, byVis, verStats, tagStats, largest } = await getAnalyticsData(userId);
  const t = totals[0];

  return {
    file_count: t.file_count,
    total_bytes: Number(t.total_bytes),
    total_downloads: Number(t.total_downloads),
    by_mime: byMime.map((r) => ({ mime_type: r.mime_type, count: r.count, bytes: Number(r.bytes) })),
    by_visibility: byVis.map((r) => ({ visibility: r.visibility, count: r.count, bytes: Number(r.bytes) })),
    version_groups: verStats[0].groups,
    multi_version_files: verStats[0].multi_version_files,
    tags: tagStats.map((r) => ({ name: r.name, file_count: r.file_count })),
    largest: largest.map((r) => ({
      id: r.id,
      original_name: r.original_name,
      size_bytes: Number(r.size_bytes),
      mime_type: r.mime_type,
      created_at: r.created_at,
    })),
  };
}