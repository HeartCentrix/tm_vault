import { defineConfig } from '@playwright/test';

// Only run suites backed by simulated API responses. Keep real tenant tests
// out of automatic discovery, even when a developer has login variables set.
const baseURL = 'http://127.0.0.1:5189';
process.env.E2E_URL = baseURL;

export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'accessibility', 'activity-polling', 'callbacks', 'chat-presentation',
    'dashboard-size', 'notifications', 'protection-assignments', 'recovery-row',
    'responsive', 'secret-deletion', 'theme',
  ].map(name => `**/${name}.spec.ts`),
  workers: 2,
  forbidOnly: true,
  use: { baseURL },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5189 --strictPort',
    url: baseURL,
    env: { VITE_API_URL: '/api/v1' },
    reuseExistingServer: false,
  },
});
