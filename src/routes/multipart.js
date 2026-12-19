import { Router } from 'express';
import multer from 'multer';
import { mkdir } from 'node:fs/promises';
import { requireApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter, uploadLimiter } from '../lib/rateLimiters.js';
import config from '../config.js';
import * as storage from '../services/storage.js';
import { removeTreeQuietly, tmpSessionDir } from '../services/fileService.js';
import * as multipartService from '../services/multipartService.js';
import { serializeFile } from '../utils/serialize.js';

const router = Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = tmpSessionDir(req.params.id);
      mkdir(dir, { recursive: true }).then(() => cb(null, dir)).catch(cb);
    },
    filename: (req, _file, cb) =>
      cb(null, `part-${String(req_partNumber(req)).padStart(5, '0')}`),
  }),
  limits: { fileSize: config.maxFileSizeBytes, files: 1 },
});

function req_tmpDir(req) {
  return tmpSessionDir(req.params.id);
}

function req_partNumber(req) {
  return Number.parseInt(req.params.n, 10);
}

router.post(
  '/',
  requireApiKey,
  rateLimit(generalLimiter),
  async (req, res, next) => {
    try {
      const fileName = String(req.body?.file_name ?? '').trim();
      const mimeType = String(req.body?.content_type ?? 'application/octet-stream').trim();
      const partCount = req.body?.part_count ? Number.parseInt(req.body.part_count, 10) : null;
      const visibility = String(req.body?.visibility ?? 'public').toLowerCase();
      if (!['public', 'private'].includes(visibility)) {
        return res.status(400).json({
          error: {
            code: 'invalid_visibility',
            message: "'visibility' must be 'public' or 'private'.",
          },
        });
      }

      if (!fileName) {
        return res.status(400).json({
          error: { code: 'invalid_request', message: "Field 'file_name' is required." },
        });
      }
      if (partCount !== null && (!Number.isInteger(partCount) || partCount < 1 || partCount > 10000)) {
        return res.status(400).json({
          error: { code: 'invalid_request', message: "'part_count' must be an integer between 1 and 10000." },
        });
      }

      const session = await multipartService.createSession(req.auth.userId, {
        fileName,
        mimeType,
        partCount,
        visibility,
      });

      res.status(201).json({
        upload_id: session.id,
        part_count: session.part_count,
        status: session.status,
        max_part_size_bytes: config.maxFileSizeBytes,
        part_url_template: `${req.protocol}://${req.get('host')}/v1/files/multipart/${session.id}/parts/{part_number}`,
        complete_url: `${req.protocol}://${req.get('host')}/v1/files/multipart/${session.id}/complete`,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/:id/parts/:n',
  requireApiKey,
  rateLimit(generalLimiter),
  rateLimit(uploadLimiter),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const n = req_partNumber(req);
      if (!Number.isInteger(n) || n < 1 || n > 10000) {
        if (req.file?.path) await storage.removeFileQuietly(req.file.path);
        return res.status(400).json({
          error: { code: 'invalid_part', message: 'Part number must be between 1 and 10000.' },
        });
      }

      const session = await multipartService.getOpenSession(req.params.id, req.auth.userId);
      if (!session) {
        await removeTreeQuietly(req_tmpDir(req));
        return res.status(404).json({
          error: { code: 'not_found', message: 'Upload session not found or not open.' },
        });
      }
      if (session.part_count && n > session.part_count) {
        await storage.removeFileQuietly(req.file.path);
        return res.status(400).json({
          error: { code: 'invalid_part', message: `Part ${n} exceeds declared part_count ${session.part_count}.` },
        });
      }

      await multipartService.savePart(session.id, n, req.file.size, req.file.path);

      res.status(200).json({
        upload_id: session.id,
        part_number: n,
        size_bytes: req.file.size,
        received_parts: await multipartService.countParts(session.id),
      });
    } catch (err) {
      if (req.file?.path) await storage.removeFileQuietly(req.file.path).catch(() => {});
      next(err);
    }
  },
  (err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: {
            code: 'part_too_large',
            message: `Part exceeds the maximum allowed size of ${
              config.maxFileSizeBytes / (1024 * 1024)
            } MB.`,
          },
        });
      }
      return res.status(400).json({
        error: { code: 'upload_error', message: `Part upload failed: ${err.code}` },
      });
    }
    next(err);
  }
);

router.post('/:id/complete', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const session = await multipartService.getOpenSession(req.params.id, req.auth.userId);
    if (!session) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'Upload session not found or not open.' },
      });
    }

    let file;
    try {
      file = await multipartService.completeSession(session);
    } catch (err) {
      if (err.code === 'missing_parts') {
        return res.status(400).json({
          error: {
            code: 'missing_parts',
            message: err.message,
            missing_parts: err.missing,
          },
        });
      }
      if (err.code === 'storage_error') {
        return res.status(500).json({
          error: { code: 'storage_error', message: err.message },
        });
      }
      throw err;
    }

    res.status(201).json({ file: serializeFile(file, req) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    if (!(await multipartService.abortSession(req.params.id, req.auth.userId))) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'Upload session not found or not open.' },
      });
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;