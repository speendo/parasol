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

test('the Demo group can simulate a server change and open the dialog', async ({ page }) => {
  await page.goto('/')
  await page.locator('#demo summary').click()
  await page.locator('[name="demo.change"]').check()
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#server-dialog')).toBeVisible()
  await expect(page.locator('#server-dialog tbody')).toContainText('Email')
  await page.locator('#server-apply').click()
  await expect(page.locator('[name="owner.email"]')).toHaveValue(/changed\d+@example\.com/)
})
