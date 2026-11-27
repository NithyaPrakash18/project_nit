import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from './db/connection.js';
import { seedBenchmarkMasterData } from './db/seed.js';
import { authRouter } from './routes/authRoutes.js';
import { masterRouter } from './routes/masterRoutes.js';
import { productionRouter } from './routes/productionRoutes.js';
import { salesRouter } from './routes/salesRoutes.js';
import { reportRouter } from './routes/reportRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function ensureSeeded(): void {
  const db = getDb();
  const company = db.prepare('SELECT id FROM company_settings WHERE id = 1').get();
  if (!company) {
    seedBenchmarkMasterData(db);
  }
}

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'cauvery-crunch-order-to-audit' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/master', masterRouter);
  app.use('/api', productionRouter);
  app.use('/api', salesRouter);
  app.use('/api/reports', reportRouter);

  // Serve built React frontend in production (`npm start`)
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Global error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 400;
    res.status(statusCode).json({ error: err.message || 'Unexpected server error' });
  });

  return app;
}
