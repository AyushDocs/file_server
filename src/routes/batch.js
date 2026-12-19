import { Router } from 'express';
import archiver from 'archiver';
import { requireApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter } from '../lib/rateLimiters.js';
import * as storage from '../services/storage.js';
import { getFilesByIds } from '../services/fileService.js';
import * as bundleService from '../services/bundleService.js';

const router = Router();

function zipResponse(res, filename) {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.pipe(res);
  return archive;
}

// ---------- Batch download ----------

router.post(
  '/download',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      const ids = req.body?.file_ids;
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.status(400).json({
          error: { code: 'invalid_request', message: "'file_ids' must be a non-empty array." },
        });
      }
      if (ids.length > 100) {
        return res.status(400).json({
          error: { code: 'invalid_request', message: 'Maximum 100 files per batch.' },
        });
      }

      const files = await getFilesByIds(ids, req.auth.userId);
      if (files.length === 0) {
        return res.status(404).json({
          error: { code: 'not_found', message: 'No matching files found.' },
        });
      }

      const archive = zipResponse(res, 'files.zip');
      archive.on('error', (err) => next(err));

      for (const file of files) {
        const ref = storage.resolveStoredPath(file.storage_path);
        if (!ref) continue;
        if (storage.storageBackend === 's3') {
          const stream = await storage.createReadStream(ref);
          archive.append(stream, { name: file.original_name });
        } else {
          archive.file(ref, { name: file.original_name });
        }
      }

      archive.finalize();
    } catch (err) {
      next(err);
    }
  }
);

// ---------- Bundles ----------

router.get(
  '/bundles',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      const rows = await bundleService.listBundles(req.auth.userId);
      res.json({
        bundles: rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          file_count: r.file_count,
          total_bytes: Number(r.total_bytes),
          created_at: r.created_at,
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/bundles',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      const name = String(req.body?.name ?? '').trim();
      if (!name) {
        return res.status(400).json({
          error: { code: 'invalid_name', message: "Field 'name' is required." },
        });
      }
      const description = req.body?.description ? String(req.body.description).trim() : null;

      const bundle = await bundleService.createBundle(req.auth.userId, name, description);
      res.status(201).json({ bundle });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/bundles/:id',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      const result = await bundleService.getBundle(req.auth.userId, req.params.id);
      if (!result) {
        return res.status(404).json({
          error: { code: 'not_found', message: 'Bundle not found.' },
        });
      }

      const { bundle, files } = result;
      res.json({
        bundle: {
          ...bundle,
          files: files.map((f) => ({
            id: f.id,
            original_name: f.original_name,
            mime_type: f.mime_type,
            size_bytes: Number(f.size_bytes),
            sha256: f.sha256,
            sort_order: f.sort_order,
          })),
          file_count: files.length,
          total_bytes: files.reduce((s, f) => s + Number(f.size_bytes), 0),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/bundles/:id/files',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      if (!(await bundleService.bundleBelongsToUser(req.params.id, req.auth.userId))) {
        return res.status(404).json({
          error: { code: 'not_found', message: 'Bundle not found.' },
        });
      }

      const fileIds = req.body?.file_ids;
      if (!Array.isArray(fileIds) || fileIds.length === 0) {
        return res.status(400).json({
          error: { code: 'invalid_request', message: "'file_ids' must be a non-empty array." },
        });
      }

      const added = await bundleService.addFilesToBundle(req.params.id, req.auth.userId, fileIds);
      if (added === 0) {
        return res.status(400).json({
          error: { code: 'invalid_request', message: 'None of the provided file IDs are valid.' },
        });
      }

      res.status(201).json({ added });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/bundles/:id/files',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      if (!(await bundleService.bundleBelongsToUser(req.params.id, req.auth.userId))) {
        return res.status(404).json({
          error: { code: 'not_found', message: 'Bundle not found.' },
        });
      }

      const fileIds = req.body?.file_ids;
      if (!Array.isArray(fileIds) || fileIds.length === 0) {
        return res.status(400).json({
          error: { code: 'invalid_request', message: "'file_ids' must be a non-empty array." },
        });
      }

      const removed = await bundleService.removeFilesFromBundle(req.params.id, fileIds);
      res.json({ removed });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/bundles/:id/download',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      const result = await bundleService.getBundleDownload(req.auth.userId, req.params.id);
      if (!result) {
        return res.status(404).json({
          error: { code: 'not_found', message: 'Bundle not found.' },
        });
      }

      if (result.files.length === 0) {
        return res.status(400).json({
          error: { code: 'empty_bundle', message: 'Bundle has no files.' },
        });
      }

      const safeName = result.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      const archive = zipResponse(res, `${safeName}.zip`);
      archive.on('error', (err) => next(err));

      for (const file of result.files) {
        const ref = storage.resolveStoredPath(file.storage_path);
        if (!ref) continue;
        if (storage.storageBackend === 's3') {
          const stream = await storage.createReadStream(ref);
          archive.append(stream, { name: file.original_name });
        } else {
          archive.file(ref, { name: file.original_name });
        }
      }

      archive.finalize();
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/bundles/:id',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      if (!(await bundleService.deleteBundle(req.auth.userId, req.params.id))) {
        return res.status(404).json({
          error: { code: 'not_found', message: 'Bundle not found.' },
        });
      }
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  }
);

export default router;