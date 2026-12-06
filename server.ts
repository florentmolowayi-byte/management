import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { initializeDatabase } from './server/db.ts';
import { registerApiRoutes } from './server/routes.ts';
import { registerOperationsRoutes } from './server/operationsRoutes.ts';
import { startAiAutoReplyScheduler } from './server/autoReply.ts';

async function startServer() {
  initializeDatabase();
  startAiAutoReplyScheduler();

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '5mb' }));

  // Basic security headers suitable for iframe-hosted preview & production
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  registerApiRoutes(app);
  registerOperationsRoutes(app);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NEAR EAST HOSPİTOL server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NEAR EAST HOSPİTOL server:', err);
  process.exit(1);
});
