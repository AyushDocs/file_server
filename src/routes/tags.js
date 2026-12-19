import { Router } from 'express';
import { requireApiKey } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { generalLimiter } from '../lib/rateLimiters.js';
import * as tagService from '../services/tagService.js';

const router = Router();

router.get('/', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    res.json({ tags: await tagService.listTags(req.auth.userId) });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? '').trim().toLowerCase();
    if (!name) {
      return res.status(400).json({
        error: { code: 'invalid_name', message: "Field 'name' is required." },
      });
    }
    const tag = await tagService.createTag(req.auth.userId, name);
    res.status(201).json({ tag });
  } catch (err) {
    next(err);
  }
});

router.post('/:fileId/tags', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const tagNames = req.body?.tags;
    if (!Array.isArray(tagNames) || tagNames.length === 0) {
      return res.status(400).json({
        error: { code: 'invalid_request', message: "'tags' must be a non-empty array of tag names." },
      });
    }

    if (!(await tagService.fileOwnedByUser(req.params.fileId, req.auth.userId))) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }

    const added = await tagService.addTagsToFile(req.auth.userId, req.params.fileId, tagNames);
    res.status(201).json({ added });
  } catch (err) {
    next(err);
  }
});

router.delete('/:fileId/tags', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    const tagNames = req.body?.tags;
    if (!Array.isArray(tagNames) || tagNames.length === 0) {
      return res.status(400).json({
        error: { code: 'invalid_request', message: "'tags' must be a non-empty array of tag names." },
      });
    }

    const names = tagNames.map((n) => String(n).trim().toLowerCase()).filter(Boolean);
    const removed = await tagService.removeTagsFromFile(req.auth.userId, req.params.fileId, names);
    res.json({ removed });
  } catch (err) {
    next(err);
  }
});

router.get('/:fileId', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    if (!(await tagService.fileOwnedByUser(req.params.fileId, req.auth.userId))) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'File not found.' },
      });
    }

    res.json({ tags: await tagService.getFileTags(req.params.fileId) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:tagId', requireApiKey, rateLimit(generalLimiter), async (req, res, next) => {
  try {
    if (!(await tagService.deleteTag(req.auth.userId, req.params.tagId))) {
      return res.status(404).json({
        error: { code: 'not_found', message: 'Tag not found.' },
      });
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;