import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  outputDir: '.kit/shots/pw',
  use: {
    baseURL: 'http://localhost:5178',
    ...devices['Pixel 7'],
    trace: 'off',
    // Every run records; check.sh keeps the last-pin run as the rough cut.
    video: { mode: 'on', size: { width: 412, height: 915 } },
  },
  webServer: {
    command: 'npm run -s harness',
    url: 'http://localhost:5178/api/state',
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
