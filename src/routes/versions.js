import { Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { requireApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter, uploadLimiter } from '../lib/rateLimiters.js';
import config from '../config.js';
import * as storage from '../services/storage.js';
import { getOwnedFile, getVersionsForGroup, ingestVersion } from '../services/fileService.js';
import { serializeFile as serialize } from '../utils/serialize.js';
import { auditLog } from '../middleware/audit.js';

const router = Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      storage.ensureUploadDir().then((dir) => cb(null, dir)).catch(cb);
    },
    filename: (_req, file, cb) => cb(null, `${randomUUID()}${storage.safeExtension(file.originalname)}`),
  }),
  limits: { fileSize: config.maxFileSizeBytes, files: 1 },
});

// List all versions of a file group
router.get('/:fileId/versions', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const file = await getOwnedFile(req.params.fileId, req.auth.userId);
    if (!file) {
      return res.status(404).json({ error: { code: 'not_found', message: 'File not found.' } });
    }

    const rows = await getVersionsForGroup(req.auth.userId, file.group_id);
    res.json({
      group_id: file.group_id,
      versions: rows.map((r) => serialize(r, req)),
    });
  } catch (err) {
    next(err);
  }
});

// Upload a new version of an existing file
router.post(
  '/:fileId/versions',
  requireApiKey,
  rateLimit(generalLimiter),
  rateLimit(uploadLimiter),
  upload.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          error: { code: 'no_file', message: "Multipart field 'file' is required." },
        });
      }

      const existing = await getOwnedFile(req.params.fileId, req.auth.userId);
      if (!existing) {
        await storage.removeFileQuietly(req.file.path);
        return res.status(404).json({ error: { code: 'not_found', message: 'File not found.' } });
      }

      const visibility = req.body?.visibility
        ? (String(req.body.visibility).toLowerCase() === 'private' ? 'private' : 'public')
        : existing.visibility;

      // Check MIME type allowlist
      if (config.allowedMimeTypes.length > 0 && !config.allowedMimeTypes.includes(req.file.mimetype.toLowerCase())) {
        await storage.removeFileQuietly(req.file.path);
        return res.status(415).json({
          error: { code: 'unsupported_media_type', message: `Allowed types: ${config.allowedMimeTypes.join(', ')}` },
        });
      }

      const file = await ingestVersion({
        userId: req.auth.userId,
        tmpPath: req.file.path,
        originalName: req.file.originalname,
        declaredMime: req.file.mimetype,
        sizeBytes: req.file.size,
        visibility,
        groupId: existing.group_id,
      });

      auditLog(req.auth.userId, 'version_create', file.id, {
        group_id: existing.group_id,
        version: file.version,
        original_name: file.original_name,
      });

      res.status(201).json({ file: serialize(file, req) });
    } catch (err) {
      if (req.file?.path) await storage.removeFileQuietly(req.file.path).catch(() => {});
      next(err);
    }
  },
  (err, req, res, next) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: { code: 'file_too_large', message: `File exceeds the maximum allowed size of ${config.maxFileSizeBytes / (1024 * 1024)} MB.` },
      });
    }
    next(err);
  }
);

export default router;