import { defineConfig, devices } from '@playwright/test';

// The tests run against the production build. Data comes from test/fixtures, map tiles from a local image, and any
// request to another host fails the test (see test/e2e/fixtures.ts).
const PORT = Number(process.env.E2E_PORT || 4317);

export default defineConfig({
  testDir: 'test/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    locale: 'en-GB',
    timezoneId: 'Europe/Budapest',
    trace: 'retain-on-failure',
  },
  // Chrome on Android and Safari on iOS, the two phone browsers the page is for. WebKit stands in for Safari.
  projects: [
    { name: 'android', use: { ...devices['Pixel 7'] } },
    { name: 'iphone', use: { ...devices['iPhone 13'] } },
  ],
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
