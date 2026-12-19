#!/usr/bin/env node
// Parallel segmented downloader: fetches a file from multiple sources at once.
//
// Usage:
//   node scripts/parallel-download.js <manifest-url-or-file-url> <output-path> [--segments N]
//
// Fetches the manifest (sources + chunk_size), splits the file into segments,
// distributes them round-robin across all sources, downloads each segment with
// an HTTP Range request, writes at the right offset, then verifies sha256.

import { createHash } from 'node:crypto';
import { createReadStream, openSync, writeSync, closeSync, unlinkSync, renameSync } from 'node:fs';
import { statSync } from 'node:fs';

const target = process.argv[2];
const outPath = process.argv[3];
const segArg = process.argv.indexOf('--segments');
const maxSegments = segArg > -1 ? Number.parseInt(process.argv[segArg + 1], 10) : 32;

if (!target || !outPath) {
  console.error('Usage: node scripts/parallel-download.js <manifest-url-or-file-url> <output> [--segments N]');
  process.exit(1);
}

function isManifestUrl(url) {
  return url.endsWith('/manifest');
}

async function getManifest() {
  if (isManifestUrl(target)) {
    const res = await fetch(target);
    if (!res.ok) throw new Error(`manifest fetch failed: ${res.status}`);
    return res.json();
  }
  // plain file URL: probe size via HEAD, single source
  const head = await fetch(target, { method: 'HEAD' });
  const size = Number(head.headers.get('content-length') ?? 0);
  return {
    size_bytes: size,
    sha256: null,
    chunk_size: Math.min(8 * 1024 * 1024, Math.max(256 * 1024, Math.ceil(size / 8))),
    sources: [{ url: target, priority: 1 }],
  };
}

async function fetchSegment(sourceUrl, start, end, attempt = 1) {
  try {
    const res = await fetch(sourceUrl, {
      headers: { Range: `bytes=${start}-${end}` },
    });
    if (!res.ok && res.status !== 206) {
      throw new Error(`HTTP ${res.status} for ${sourceUrl} [${start}-${end}]`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length !== end - start + 1) {
      throw new Error(`short read: got ${buf.length}, want ${end - start + 1}`);
    }
    return buf;
  } catch (err) {
    if (attempt >= 3) throw err;
    return fetchSegment(sourceUrl, start, end, attempt + 1);
  }
}

async function sha256File(p) {
  const { createReadStream: crs } = await import('node:fs');
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    crs(p)
      .on('data', (c) => hash.update(c))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function main() {
  const t0 = Date.now();
  const manifest = await getManifest();
  const { size_bytes: size, chunk_size: chunkSize, sources, sha256: expectedSha } = manifest;

  if (!size) {
    console.error('Unknown file size; cannot segment.');
    process.exit(1);
  }

  const segmentCount = Math.max(1, Math.min(maxSegments, Math.ceil(size / chunkSize)));
  const segSize = Math.ceil(size / segmentCount);

  console.log(`file: ${size} bytes -> ${segmentCount} segments across ${sources.length} source(s)`);

  const tmpPath = `${outPath}.part`;
  const fd = openSync(tmpPath, 'w');

  // build per-source queues (round-robin assignment)
  const queues = sources.map(() => []);
  let s = 0;
  for (let i = 0; i < segmentCount; i++) {
    const start = i * segSize;
    const end = Math.min(size - 1, start + segSize - 1);
    queues[s % sources.length].push({ index: i, start, end });
    s++;
  }

  let done = 0;
  const errors = [];

  await Promise.all(
    sources.map(async (source, qi) => {
      for (const seg of queues[qi]) {
        if (errors.length > 0) return;
        try {
          const buf = await fetchSegment(source.url, seg.start, seg.end);
          writeSync(fd, buf, 0, buf.length, seg.start);
          done++;
          process.stdout.write(
            `\rsegment ${String(done).padStart(String(segmentCount).length)}/${segmentCount} ` +
              `(last: #${seg.index} [${seg.start}-${seg.end}] <- ${new URL(source.url).host})`
          );
        } catch (err) {
          errors.push(err);
        }
      }
    })
  );

  process.stdout.write('\n');

  if (errors.length > 0) {
    closeSync(fd);
    unlinkSync(tmpPath);
    console.error('download failed:', errors[0].message);
    process.exit(1);
  }
  closeSync(fd);

  if (expectedSha) {
    const actual = await sha256File(tmpPath);
    if (actual !== expectedSha) {
      unlinkSync(tmpPath);
      console.error(`sha256 mismatch! expected ${expectedSha}, got ${actual}`);
      process.exit(1);
    }
    console.log(`sha256 verified: ${actual}`);
  }

  renameSync(tmpPath, outPath);
  const secs = ((Date.now() - t0) / 1000).toFixed(2);
  const mbps = (size / (1024 * 1024) / secs).toFixed(1);
  console.log(`saved ${outPath} (${size} bytes in ${secs}s, ~${mbps} MB/s)`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
