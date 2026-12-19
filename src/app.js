import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import filesRouter from './routes/files.js';
import multipartRouter from './routes/multipart.js';
import adminRouter from './routes/admin.js';
import batchRouter from './routes/batch.js';
import tagsRouter from './routes/tags.js';
import duplicatesRouter from './routes/duplicates.js';
import versionsRouter from './routes/versions.js';
import analyticsRouter from './routes/analytics.js';
import auditRouter from './routes/audit.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet());
app.use(compression({ threshold: 128 }));
if (process.env.ACCESS_LOG !== 'off') {
  app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}
app.use(express.json({ limit: '256kb' }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// CORS for public delivery endpoints (browsers fetching files/variants/manifests)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, ETag, Accept-Ranges, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.use('/v1/admin', adminRouter);
app.use('/v1/files/multipart', multipartRouter);
app.use('/v1/files', filesRouter);
app.use('/v1/files', tagsRouter);
app.use('/v1/files', duplicatesRouter);
app.use('/v1/files', versionsRouter);
app.use('/v1/analytics', analyticsRouter);
app.use('/v1/audit', auditRouter);
app.use('/v1', batchRouter);

// Serve the React web UI (built from ui/).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use('/ui', express.static(path.join(__dirname, '..', 'ui', 'dist')));

app.use((req, res) => {
  res.status(404).json({
    error: { code: 'not_found', message: `No route for ${req.method} ${req.path}` },
  });
});

app.use((err, req, res, _next) => {
  const status = err.status ?? err.statusCode ?? 500;
  if (status >= 500) {
    console.error('[error]', err.stack ?? err);
  }
  res.status(status).json({
    error: {
      code: err.code ?? 'internal_error',
      message: status >= 500 ? 'Internal server error.' : err.message,
    },
  });
});

export default app;
