import { defineConfig } from '@playwright/test'
import { existsSync } from 'fs'
import { join } from 'path'

const testDepsLib = join(process.cwd(), 'test-deps/lib')
if (existsSync(testDepsLib)) {
  process.env.LD_LIBRARY_PATH = testDepsLib + ':' + (process.env.LD_LIBRARY_PATH || '')
}

export default defineConfig({
  testDir: './tests/showcase',
  // The showcase is a static build with per-page mock state and no shared
  // device server, so tests can run in parallel across files and workers.
  workers: 4,
  fullyParallel: true,
  retries: 1,
  use: { baseURL: 'http://127.0.0.1:8012' },
  webServer: {
    command: 'python3 scripts/build_showcase.py --out-dir _site && python3 -m http.server 8012 --directory _site',
    port: 8012,
    reuseExistingServer: !process.env.CI,
  },
})
