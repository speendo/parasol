import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  await request.post('/api/test/reset-uploads')
  await request.post('/api/test/reset-demo')
})

test('the Demo group fires a warning on Save', async ({ page }) => {
  await page.goto('/')
  await page.locator('#demo summary').click()
  await page.locator('[name="demo.level"][value="warning"]').check()
  await page.locator('[name="demo.text"]').fill('Boom')
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#status-text')).toHaveText('Boom')
  await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'warning')
  await expect(page.locator('[name="demo.level"][value="warning"]')).toBeChecked()
})

test('Wi-Fi Scan fills SSID suggestions and cools down', async ({ page }) => {
  await page.goto('/#wifi')
  const scan = page.locator('[id="action-wifi.scan"]')
  await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('')
  await expect(scan).toBeVisible()
  await expect(page.locator('[id="action-wifi.join"]')).toBeVisible()
  await scan.click()
  await expect(scan).toBeDisabled()
  await expect(page.locator('[id="wifi.ssid-suggestions"] option')).toHaveCount(3)
  await expect(page.locator('[id="wifi.ssid-suggestions"] option').first()).toHaveAttribute('value', 'HomeNet')
  await expect(page.locator('[id="wifi.ssid-suggestions"] option').first()).toHaveText('HomeNet (-48 dBm)')
  await expect(scan).toBeEnabled({ timeout: 5000 })
})

test('the Demo group simulates once per check and Reset restores the saved snapshot', async ({ page }) => {
  await page.goto('/')
  await page.locator('#demo summary').click()
  await page.locator('[name="demo.change"]').check()
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#server-dialog')).toBeVisible()
  await expect(page.locator('#server-dialog tbody')).toContainText('Email')
  await expect(page.locator('#server-dialog tbody')).toContainText('Simulate server change')
  await page.locator('#server-apply').click()
  await expect(page.locator('[name="owner.email"]')).toHaveValue(/changed\d+@example\.com/)
  await expect(page.locator('[name="demo.change"]')).not.toBeChecked()
  await expect(page.locator('#btn-save-apply')).toBeVisible()

  const first = await page.locator('[name="owner.email"]').inputValue()
  // The next Save is clean: no dialog and no new server change.
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#btn-save-apply')).toBeHidden()
  await expect(page.locator('#server-dialog')).toBeHidden()
  await expect(page.locator('[name="owner.email"]')).toHaveValue(first)

  await page.locator('[name="demo.change"]').check()
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#server-dialog')).toBeVisible()
  await page.locator('#server-apply').click()
  const second = await page.locator('[name="owner.email"]').inputValue()
  expect(second).not.toBe(first)
  expect(second).toMatch(/^changed\d+@example\.com$/)
  await expect(page.locator('[name="demo.change"]')).not.toBeChecked()

  await page.locator('#btn-reset').click()
  await expect(page.locator('[name="owner.email"]')).toHaveValue(first)
  await expect(page.locator('[name="demo.change"]')).not.toBeChecked()
  await expect(page.locator('#btn-save-apply')).toBeHidden()
})
