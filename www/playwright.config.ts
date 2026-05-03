import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.HHVS_E2E_PORT ?? 7366)
const BASE_URL = `http://localhost:${PORT}`

// If E2E_REUSE_SERVER=1 (default), assume `pnpm dev` is already running on
// $HHVS_E2E_PORT (default 7366). Otherwise Playwright will boot one itself.
const reuseExisting = (process.env.E2E_REUSE_SERVER ?? '1') === '1'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'pnpm dev',
    url: BASE_URL,
    reuseExistingServer: reuseExisting,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
