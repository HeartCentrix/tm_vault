import { defineConfig, mergeConfig } from 'vite';
import base from '../vite.config';
import { archive, path } from './chatArtifact';

// Native Chromium downloads can bypass Playwright route interception.
// Serve the artifact only on the synthetic test server.
export default mergeConfig(base, defineConfig({
  server: { hmr: false, warmup: { clientFiles: ["./src/main.tsx", "./src/pages/Recovery.tsx"] } },
  optimizeDeps: { entries: ["index.html", "e2e/recovery-row.html"] },
  plugins: [{
    name: 'synthetic-chat-artifact',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' || req.url !== path) return next();
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="thread.zip"');
        res.end(archive);
      });
    },
  }],
}));
