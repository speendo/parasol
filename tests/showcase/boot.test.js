import { test, expect } from '@playwright/test'
import { readFileSync } from 'fs'

test('renders the shared schema, banner, status, and no network requests', async ({ page }) => {
  const requests = []
  const consoleLines = []
  const errors = []
  const failed = []
  page.on('request', req => requests.push(req.url()))
  page.on('requestfailed', req => failed.push(req.url()))
  page.on('console', msg => {
    consoleLines.push(msg.text())
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('pageerror', err => errors.push(String(err)))
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('#showcase-banner')).toContainText('Simulated device')
  await expect(page.locator('#showcase-banner a')).toHaveAttribute('href', 'https://github.com/speendo/parasol')
  await expect(page.locator('#showcase-wifi-hint')).toContainText(
    'Scan lists HomeNet, CafeGuest, and Neighbours Wi-Fi')
  await expect(page.locator('#showcase-wifi-hint')).toContainText(
    'Neighbours Wi-Fi fails authentication (check the password)')
  await expect(page.locator('#showcase-wifi-hint')).toContainText('8–63 characters')
  for (const id of ['device', 'wifi', 'led', 'file', 'owner', 'advanced', 'demo']) {
    await expect(page.locator(`details#${id}`)).toHaveCount(1)
  }
  await page.locator('#device summary').click()
  await expect(page.locator('[name="st-device.uptime"]')).toBeVisible()
  await expect(page.locator('[name="st-device.uptime"]')).not.toHaveValue('0s', { timeout: 6000 })
  expect(requests.every(u => u.startsWith('http://127.0.0.1:8012/'))).toBe(true)
  expect(requests.some(u => u.includes('/api/'))).toBe(false)
  expect(failed).toEqual([])
  expect(errors).toEqual([])
  expect(consoleLines.some(line => line.startsWith('[parasol-demo] '))).toBe(true)
})

test('renders every field from the shared schema', async ({ page }) => {
  const schema = JSON.parse(readFileSync('test_server/demo_schema.json', 'utf8'))
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  for (const [prefix, groups] of [['', schema.settings], ['st-', schema.status]]) {
    for (const [groupId, group] of Object.entries(groups)) {
      for (const [key, def] of Object.entries(group)) {
        if (key === 'label') continue
        if (def[0] === 'button') {
          await expect(page.locator(`[id="action-${groupId}.${key}"]`)).toHaveCount(1)
          continue
        }
        const selector = `[name="${prefix}${groupId}.${key}"]`
        const count = def[0] === 'radio' ? def[2].options.length : 1
        await expect(page.locator(selector)).toHaveCount(count)
      }
    }
  }
})
