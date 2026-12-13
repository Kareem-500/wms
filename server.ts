/**
 * APT ERP + WMS — Unified Express + Vite Production & Intranet Server
 * Runs on Port 3000 with centralized relational SQLite persistence.
 */

import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { initSchemaAndSeed } from './src/server/db';
import { authRouter } from './src/server/routes/authRoutes';
import { homeAndSalesRouter } from './src/server/routes/homeAndSalesRoutes';
import { operationsAndWmsRouter } from './src/server/routes/operationsAndWmsRoutes';
import { logisticsFinanceRouter } from './src/server/routes/logisticsFinanceRoutes';

export function createApp() {
  initSchemaAndSeed();

  const app = express();
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Idempotency-Key');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '5mb' }));

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', system: 'APT ERP + WMS', timestamp: new Date().toISOString() });
  });

  // Mount Versioned REST API
  app.use('/api/v1', authRouter);
  app.use('/api/v1', homeAndSalesRouter);
  app.use('/api/v1', operationsAndWmsRouter);
  app.use('/api/v1', logisticsFinanceRouter);

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`APT ERP + WMS Intranet Server listening on http://0.0.0.0:${port}`);
  });
}

// Start listener when executed directly as entrypoint
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  startServer().catch((err) => {
    console.error('Failed to start APT ERP + WMS Server:', err);
    process.exit(1);
  });
}
