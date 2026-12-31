import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:4187/'
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  timeout: 30000,
  expect: { timeout: 5000 },
  reporter: 'list',
  workers: 3,
  fullyParallel: true,
  use: { baseURL, viewport: { width: 1440, height: 930 }, serviceWorkers: 'block', locale: 'zh-CN' },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4187 --strictPort',
    url: baseURL,
    timeout: 30000,
    reuseExistingServer: false,
  },
})
