import { resolve } from 'node:path';
import { defineConfig, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import type * as PreviewBackendModule from '../../dev/previewBackend';

/**
 * Production build: a single static bundle (relative asset paths) served by Forge Custom UI.
 *
 * `--mode preview` (npm run preview): DEV ONLY. `@forge/bridge` is aliased to preview/bridgeMock.ts, which
 * POSTs resolver calls to a Vite middleware that runs the REAL resolver handlers (src/services/uiApi.ts)
 * against the in-memory fake Atlassian site + MemoryStore (dev/previewBackend.ts). None of this code is
 * reachable from the production bundle.
 */
function previewBackend(): Plugin {
  return {
    name: 'blastradius-preview-backend',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      const entry = resolve(import.meta.dirname, '../../dev/previewBackend.ts');
      server.middlewares.use('/__preview/invoke', (req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', async () => {
          try {
            const mod = (await server.ssrLoadModule(entry)) as typeof PreviewBackendModule;
            const { fn, payload, context } = JSON.parse(body || '{}');
            const out = await mod.invoke(fn, payload, context);
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(out));
          } catch (err) {
            res.statusCode = 500;
            res.end(JSON.stringify({ ok: false, error: { code: 'PREVIEW', message: (err as Error).message } }));
          }
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'preview' ? [previewBackend()] : [])],
  resolve: {
    alias: (mode === 'preview' ? { '@forge/bridge': resolve(import.meta.dirname, 'preview/bridgeMock.ts') } : {}) as Record<string, string>,
  },
  server: { port: 5178, strictPort: false, fs: { allow: [resolve(import.meta.dirname, '../..')] } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
}));
