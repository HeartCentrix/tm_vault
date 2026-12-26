import { defineConfig } from '@playwright/test';
import { baseURL } from './e2e/origin';

// Only run suites backed by simulated API responses. Keep real tenant tests
// out of automatic discovery, even when a developer has login variables set.
export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'accessibility', 'activity-polling', 'archive-preview', 'callbacks', 'chat-cards', 'chat-export', 'chat-presentation',
    'dark-buttons', 'dashboard-size', 'download', 'fonts', 'notifications', 'planner-todo', 'preview-width', 'protection-assignments', 'recovery-header', 'recovery-row', 'recovery-toolbar',
    'responsive', 'restore-history', 'search-redirect', 'secret-deletion', 'site-subsites', 'theme',
  ].map(name => `**/${name}.spec.ts`),
  workers: 2,
  forbidOnly: true,
  use: { baseURL },
  webServer: process.env.E2E_URL ? undefined : {
    command: `npm run dev -- --config e2e/vite.config.ts --host 127.0.0.1 --port ${new URL(baseURL).port} --strictPort`,
    url: baseURL,
    env: { VITE_API_URL: '/api/v1' },
    reuseExistingServer: false,
  },
});
