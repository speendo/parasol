// Run independent test suites in parallel; fail if any suite fails.
import { spawn } from 'node:child_process'

const suites = [
  'test:native',
  'test:unit',
  'test:e2e',
  'test:e2e:demo',
  'test:e2e:showcase',
]

const results = await Promise.all(
  suites.map(name => new Promise(resolve => {
    const child = spawn('npm', ['run', name], { stdio: 'inherit' })
    child.on('error', () => resolve({ name, ok: false }))
    child.on('exit', code => resolve({ name, ok: code === 0 }))
  }))
)

let failed = false
for (const result of results) {
  if (!result.ok) {
    failed = true
    console.error(`FAILED: ${result.name}`)
  }
}
if (failed) process.exit(1)
