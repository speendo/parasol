import { defineConfig } from '@playwright/test'
import { existsSync } from 'fs'
import { join } from 'path'

const testDepsLib = join(process.cwd(), 'test-deps/lib')
if (existsSync(testDepsLib)) {
  process.env.LD_LIBRARY_PATH = testDepsLib + ':' + (process.env.LD_LIBRARY_PATH || '')
}

export default defineConfig({
  testDir: './tests/e2e-demo',
  workers: 1,
  fullyParallel: false,
  retries: 1,
  use: { baseURL: 'http://127.0.0.1:8011' },
  webServer: {
    command: 'PARASOL_DEMO=1 uvicorn test_server.main:app --host 127.0.0.1 --port 8011',
    port: 8011,
    reuseExistingServer: !process.env.CI,
  },
})
