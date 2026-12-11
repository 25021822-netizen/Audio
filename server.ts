import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createExpressApp } from './server/app.ts';

async function startServer(): Promise<void> {
  const app = createExpressApp();
  const httpServer = http.createServer(app);

  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const { createServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createServer({
      server: {
        middlewareMode: true,
        hmr: !disableHmr,
        ws: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (disableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) {
            next();
            return;
          }
          const patched = result.code
            .replace('let isConnected = !invokeableTransport.connect;', 'let isConnected = true;')
            .replace('await invokeableTransport.send(data);', 'return;')
            .replace('return invokeableTransport.invoke(name, data);', 'return undefined;')
            .replace('transport.connect(createHMRHandler(handleMessage));', '/* HMR disabled */');
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.send(patched);
        } catch {
          next();
        }
      });

      app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(
          `export default function registerDevSW() {\n` +
            `  if ('serviceWorker' in navigator) {\n` +
            `    navigator.serviceWorker.register('/dev-sw.js?dev-sw', { scope: '/', type: 'module' }).catch(() => {});\n` +
            `  }\n` +
            `}\n`
        );
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Not found');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Song Nhac server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
