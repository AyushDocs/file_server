import path from 'node:path';
import os from 'node:os';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';
import config from '../config.js';
import * as storage from './storage.js';
import { upsertVariant } from '../repositories/fileRepository.js';

const SUPPORTED = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/tiff',
]);

const FORMAT_OPTS = {
  webp: { quality: 80 },
  avif: { quality: 60 },
  jpeg: { quality: 82, mozjpeg: true },
  png: { compressionLevel: 9 },
};

const FORMAT_MIME = {
  webp: 'image/webp',
  avif: 'image/avif',
  jpeg: 'image/jpeg',
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  tiff: 'image/tiff',
};

export function isProcessableImage(mime) {
  return config.imagePipeline.enabled && SUPPORTED.has(String(mime).toLowerCase());
}

function originalFormatOf(mime) {
  return (Object.entries(FORMAT_MIME).find(([, m]) => m === mime)?.[0] ?? 'bin');
}

async function encodeVariant(pipeline, format) {
  if (format === 'jpeg') return pipeline.clone().jpeg(FORMAT_OPTS.jpeg).toBuffer();
  if (format === 'png') return pipeline.clone().png(FORMAT_OPTS.png).toBuffer();
  if (format === 'avif') return pipeline.clone().avif(FORMAT_OPTS.avif).toBuffer();
  return pipeline.clone().webp(FORMAT_OPTS.webp).toBuffer();
}

/**
 * Generates size x format variants for an image file and inserts
 * file_variants rows. Throws on failure - caller sets file status.
 */
export async function generateVariants(fileRow) {
  const ref = storage.resolveStoredPath(fileRow.storage_path);
  if (!ref) throw new Error(`invalid storage path for ${fileRow.id}`);

  const pixelCap = { limitInputPixels: config.imagePipeline.maxPixels };
  const isS3 = storage.storageBackend === 's3';
  let sourcePath = ref;
  let ownedTemp = false;
  if (isS3) {
    // Source lives in S3: stream it to a local temp file sharp can consume.
    sourcePath = path.join(
      os.tmpdir(),
      `fs-variant-src-${fileRow.id}-${randomUUID()}.bin`
    );
    const srcStream = await storage.createReadStream(ref);
    await pipeline(srcStream, createWriteStream(sourcePath));
    ownedTemp = true;
  }

  try {
    const meta = await sharp(sourcePath, pixelCap).metadata();

    if (meta.width && meta.height && meta.width * meta.height > config.imagePipeline.maxPixels) {
      throw new Error(
        `image exceeds pixel cap (${meta.width}x${meta.height} = ${
          meta.width * meta.height
        } > ${config.imagePipeline.maxPixels})`
      );
    }

    const origFormat = originalFormatOf(fileRow.mime_type);
    const formats = [...new Set([origFormat, ...config.imagePipeline.formats])];
    const results = [];

    for (const { name, width } of config.imagePipeline.sizes) {
      const targetWidth = meta.width ? Math.min(width, meta.width) : width;
      for (const format of formats) {
        const pipeline = sharp(sourcePath, pixelCap)
          .rotate()
          .resize({ width: targetWidth, withoutEnlargement: true });

        const out = await encodeVariant(pipeline, format);
        const outMeta = await sharp(out).metadata();

        const relDir = path.join('variants', fileRow.id);
        const relPath = path.join(relDir, `${name}.${format}`);
        const key = relPath.split(path.sep).join('/');

        if (isS3) {
          await storage.putObject(key, out);
        } else {
          const absDir = path.join(storage.storageRoot(), relDir);
          await mkdir(absDir, { recursive: true });
          await writeFile(path.join(storage.storageRoot(), relPath), out);
        }

        results.push({
          file_id: fileRow.id,
          name,
          format,
          width: outMeta.width ?? null,
          height: outMeta.height ?? null,
          size_bytes: out.length,
          storage_path: relPath,
        });
      }
    }

    for (const v of results) {
      await upsertVariant({
        fileId: v.file_id,
        name: v.name,
        format: v.format,
        width: v.width,
        height: v.height,
        sizeBytes: v.size_bytes,
        storagePath: v.storage_path,
      });
    }

    return results;
  } finally {
    if (ownedTemp) {
      await rm(sourcePath, { force: true }).catch(() => {});
    }
  }
}
