import express from 'express';
import localApi from './local-api';

export const app = express();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '32mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// All operational API routes use SQLite or files under IREM_DATA_DIR.
app.use(localApi);

app.all('/api/*', (_req, res) => res.status(404).json({ success: false, error: 'API endpoint bulunamadı.' }));

export default app;
