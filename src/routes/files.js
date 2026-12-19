import { Router } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { requireApiKey, optionalApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter, uploadLimiter } from '../lib/rateLimiters.js';
import config from '../config.js';
import * as storage from '../services/storage.js';
import {
  ingestFile,
  listUserFiles,
  getUserStats,
  getOwnedFile,
  patchFile,
  deleteFile,
  getFile,
  getFileVariants,
  getVariant,
} from '../services/fileService.js';
import { recordDownload } from '../services/usageBuffer.js';
import { auditLog } from '../middleware/audit.js';
import { contentDisposition } from '../utils/http.js';
import { fileUrls, serializeFile as serialize } from '../utils/serialize.js';
import {
  DEFAULT_TTL_SEC,
  signingEnabled,
  createSignature,
  verifySignature,
  withSignature,
} from '../services/signing.js';

const router = Router();

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      storage
        .ensureUploadDir()
        .then((dir) => cb(null, dir))
        .catch(cb);
    },
    filename: (_req, file, cb) =>
      cb(null, `${randomUUID()}${storage.safeExtension(file.originalname)}`),
  }),
  limits: { fileSize: config.maxFileSizeBytes, files: 1 },
});

function normalizeVisibility(value) {
  const v = String(value ?? 'public').toLowerCase();
  return v === 'private' ? 'private' : v === 'public' ? 'public' : null;
}

/**
 * Gate for public delivery routes. Returns null when access is allowed
 * (public file, owner with API key, or private file with valid ?exp=&sig=),
 * otherwise sends the error response and returns true.
 */
function denyPrivateAccess(res, file, req) {
  if (file.visibility !== 'private') return false;
  if (req.auth && req.auth.userId === file.user_id) return false;
  const result = verifySignature(file.id, req.query.exp, req.query.sig);
  if (result.ok) return false;
  if (result.reason === 'missing' || result.reason === 'invalid') {
    res.status(403).json({
      error: {
        code: result.reason === 'missing' ? 'signature_required' : 'invalid_signature',
        message:
          result.reason === 'missing'
            ? 'This file is private. Request a signed URL from its owner.'
            : 'Signature is invalid.',
      },
    });
  } else {
    res.status(410).json({
      error: {
        code: 'signature_expired',
        message: 'This signed URL has expired.',
      },
    });
  }
  return true;
}

/** Query params that authorize this request (present only for signed private access). */
function authQuery(req) {
  if (req.query.exp !== undefined && req.query.sig !== undefined) {
    return { exp: req.query.exp, sig: req.query.sig };
  }
  return null;
}

function variantUrls(req, fileId, rows, auth) {
  const base = `${req.protocol}://${req.get('host')}/v1/files/${fileId}/variants`;
  return rows.map((v) => {
    let url = `${base}/${v.name}.${v.format}`;
    if (auth) url = withSignature(url, auth);
    return { ...v, size_bytes: Number(v.size_bytes), url };
  });
}

router.post(
  '/upload',
  requireApiKey,
  rateLimit(generalLimiter),
  rateLimit(uploadLimiter),
  upload.single('file'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          error: {
            code: 'no_file',
            message: "Multipart field 'file' is required.",
          },
        });
      }
      if (
        config.allowedMimeTypes.length > 0 &&
        !config.allowedMimeTypes.includes(req.file.mimetype.toLowerCase())
      ) {
        await storage.removeFileQuietly(req.file.path);
        return res.status(415).json({
          error: {
            code: 'unsupported_media_type',
            message: `Allowed types: ${config.allowedMimeTypes.join(', ')}`,
          },
        });
      }

      const visibility = normalizeVisibility(req.body?.visibility);
      if (!visibility) {
        await storage.removeFileQuietly(req.file.path);
        return res.status(400).json({
          error: {
            code: 'invalid_visibility',
            message: "'visibility' must be 'public' or 'private'.",
          },
        });
      }

      const file = await ingestFile({
        userId: req.auth.userId,
        tmpPath: req.file.path,
        originalName: req.file.originalname,
        declaredMime: req.file.mimetype,
        sizeBytes: req.file.size,
        visibility,
      });

      auditLog(req.auth.userId, 'upload', file.id, {
        original_name: file.original_name,
        size_bytes: file.size_bytes,
        mime_type: file.mime_type,
      });

      res.status(201).json({ file: serialize(file, req) });
    } catch (err) {
      if (req.file?.path) {
        await storage.removeFileQuietly(req.file.path).catch(() => {});
      }
      next(err);
    }
  },
  (err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: {
            code: 'file_too_large',
            message: `File exceeds the maximum allowed size of ${
              config.maxFileSizeBytes / (1024 * 1024)
            } MB.`,
          },
        });
      }
      return res.status(400).json({
        error: { code: 'upload_error', message: `Upload failed: ${err.code}` },
      });
    }
    next(err);
  }
);

router.get('/', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 100);
    const offset = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);
    const tag = req.query.tag || null;

    const { rows, total, limit: boundedLimit, offset: finalOffset } = await listUserFiles(
      req.auth.userId,
      { limit, offset, tag }
    );

    res.json({
      files: rows.map((r) => serialize(r, req)),
      total,
      limit: boundedLimit,
      offset: finalOffset,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/stats/me', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const s = await getUserStats(req.auth.userId);
    res.json({
      user_id: req.auth.userId,
      file_count: s.file_count,
      total_bytes: Number(s.total_bytes),
      total_downloads: Number(s.total_downloads),
      quota_bytes: s.quota_bytes == null ? null : Number(s.quota_bytes),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/sign', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    if (!signingEnabled()) {
      return res.status(503).json({
        error: {
          code: 'signing_disabled',
          message: 'URL signing is disabled. Set URL_SIGNING_SECRET to enable it.',
        },
      });
    }
    const ttl = req.body?.expires_in === undefined ? DEFAULT_TTL_SEC : Number(req.body.expires_in);
    if (!Number.isInteger(ttl) || ttl < 1 || ttl > config.signedUrlMaxTtlSec) {
      return res.status(400).json({
        error: {
          code: 'invalid_expiry',
          message: `'expires_in' must be an integer between 1 and ${config.signedUrlMaxTtlSec} seconds.`,
        },
      });
    }
    const file = await getOwnedFile(req.params.id, req.auth.userId);
    if (!file) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }

    const { exp, sig } = createSignature(file.id, ttl);
    const urls = fileUrls(req, file.id);
    res.json({
      expires_at: new Date(exp * 1000).toISOString(),
      url: withSignature(urls.url, { exp, sig }),
      download_url: withSignature(urls.download_url, { exp, sig }),
      metadata_url: withSignature(urls.metadata_url, { exp, sig }),
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const { visibility: rawVis, original_name: rawName } = req.body ?? {};
    const hasVisibility = rawVis !== undefined;
    const hasName = rawName !== undefined;

    if (!hasVisibility && !hasName) {
      return res.status(400).json({
        error: { code: 'no_changes', message: "Provide 'visibility' and/or 'original_name'." },
      });
    }

    let visibility;
    if (hasVisibility) {
      visibility = normalizeVisibility(rawVis);
      if (!visibility) {
        return res.status(400).json({ error: { code: 'invalid_visibility', message: "'visibility' must be 'public' or 'private'." } });
      }
    }

    let originalName;
    if (hasName) {
      originalName = String(rawName).trim();
      if (!originalName) {
        return res.status(400).json({ error: { code: 'invalid_name', message: "'original_name' cannot be empty." } });
      }
    }

    const row = await patchFile(req.params.id, req.auth.userId, { visibility, originalName });
    if (!row) {
      return res.status(404).json({ error: { code: 'not_found', message: 'File not found.' } });
    }
    res.json({ file: serialize(row, req) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/variants', optionalApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const file = await getFile(req.params.id);
    if (!file) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }
    const status = file.status;
    if (status === 'processing') {
      return res.status(409).json({
        error: {
          code: 'still_processing',
          message: 'Image variants are still being generated. Retry shortly.',
        },
      });
    }
    if (denyPrivateAccess(res, file, req)) return;

    const variants = await getFileVariants(req.params.id);
    res.json({
      status,
      variants: variantUrls(req, req.params.id, variants, authQuery(req)),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/variants/:filename', optionalApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const m = /^([a-z0-9_-]+)\.(webp|avif|jpeg|jpg|png)$/i.exec(req.params.filename);
    if (!m) {
      return res.status(400).json({
        error: { code: 'invalid_variant', message: 'Expected <name>.<format>, e.g. thumb.webp' },
      });
    }
    const name = m[1].toLowerCase();
    const normalized = m[2].toLowerCase();
    const format = normalized === 'jpg' ? 'jpeg' : normalized;

    const variant = await getVariant(req.params.id, name, format);
    if (!variant) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'Variant not found (or still processing).' },
      });
    }
    if (
      denyPrivateAccess(
        res,
        { id: req.params.id, visibility: variant.parent_visibility, user_id: variant.parent_user_id },
        req
      )
    ) {
      return;
    }

    const abs = storage.resolveStoredPath(variant.storage_path);
    if (!abs) {
      return res.status(500).json({
        error: { code: 'storage_error', message: 'Invalid storage path.' },
      });
    }

    let fileStat;
    try {
      fileStat = await storage.statObject(abs);
    } catch {
      return res.status(404).json({
        error: { code: 'not_found', message: 'Variant data is missing from storage.' },
      });
    }

    res.setHeader('Content-Type', `image/${normalized === 'jpg' ? 'jpeg' : format}`);
    res.setHeader('Content-Length', String(fileStat.size));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    const stream = await storage.createReadStream(abs);
    stream.on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/manifest', optionalApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const file = await getFile(req.params.id);
    if (!file) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }
    if (denyPrivateAccess(res, file, req)) return;
    const auth = authQuery(req);
    const self = `${req.protocol}://${req.get('host')}`;
    const signedSourceUrl = (base) => (auth ? withSignature(`${base}/v1/files/${file.id}`, auth) : `${base}/v1/files/${file.id}`);
    const sources = [
      { url: signedSourceUrl(self), priority: 1 },
      ...config.mirrorBaseUrls.map((base, i) => ({
        url: signedSourceUrl(base),
        priority: i + 2,
      })),
    ];
    const size = Number(file.size_bytes);
    const chunkSize = Math.min(8 * 1024 * 1024, Math.max(256 * 1024, Math.ceil(size / 8)));

    res.json({
      id: file.id,
      original_name: file.original_name,
      mime_type: file.mime_type,
      size_bytes: size,
      sha256: file.sha256,
      chunk_size: chunkSize,
      accept_ranges: 'bytes',
      sources,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/metadata', optionalApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const file = await getFile(req.params.id);
    if (!file) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }
    if (denyPrivateAccess(res, file, req)) return;
    res.json({ file: serialize(file, req) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', optionalApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const file = await getFile(req.params.id);
    if (!file) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }
    if (denyPrivateAccess(res, file, req)) return;

    const abs = storage.resolveStoredPath(file.storage_path);
    if (!abs) {
      return res.status(500).json({
        error: { code: 'storage_error', message: 'Invalid storage path.' },
      });
    }

    let fileStat;
    try {
      fileStat = await storage.statObject(abs);
    } catch {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File data is missing from storage.' },
      });
    }

    const size = fileStat.size;

    const asAttachment =
      req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', file.mime_type);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader(
      'Content-Disposition',
      contentDisposition(file.original_name, asAttachment ? 'attachment' : 'inline')
    );
    res.setHeader('ETag', `"${file.sha256}"`);

    recordDownload(file.id);

    const rangeHeader = req.get('range');
    const match = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;

    if (match && (match[1] !== '' || match[2] !== '')) {
      let start = match[1] === '' ? null : Number(match[1]);
      let end = match[2] === '' ? null : Number(match[2]);

      if (start === null) {
        start = Math.max(0, size - Number(match[2]));
        end = size - 1;
      } else if (end === null || end >= size) {
        end = size - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
        res.setHeader('Content-Range', `bytes */${size}`);
        return res.status(416).json({
          error: { code: 'range_not_satisfiable', message: 'Requested range not satisfiable.' },
        });
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = await storage.createReadStream(abs, { start, end });
      stream.on('error', () => res.destroy()).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(size));
    const stream = await storage.createReadStream(abs);
    stream.on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const row = await deleteFile(req.params.id, req.auth.userId);
    if (!row) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }
    auditLog(req.auth.userId, 'delete', req.params.id, { storage_path: row.storage_path });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;