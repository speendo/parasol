import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  await request.get('/api/settings/reset')
})

test.describe('status bar messages', () => {
  test('a warning message shows the warning glyph in warning color', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('details#wifi')).toBeVisible()
    await expect(page.locator('#status-live')).toHaveAttribute('role', 'status')
    expect(await page.locator('#status-live').evaluate(function (el) {
      return getComputedStyle(el).display
    })).not.toBe('none')

    const res = await request.post('/api/test/message', {
      data: { level: 'warning', message: 'Wi-Fi changed; reconnect' },
    })
    expect(res.ok()).toBeTruthy()

    await expect(page.locator('#status-bar')).toHaveText('\u26a0\uFE0F Wi-Fi changed; reconnect')
    expect(await page.locator('#status-bar').evaluate(function (el) {
      return el.style.color
    })).toBe('var(--prsl-warning-color)')
    expect(await page.locator('#status-bar').evaluate(function (el) {
      return getComputedStyle(el).color !== getComputedStyle(document.body).color
    })).toBe(true)
    await expect(page.locator('#status-live')).toHaveText('\u26a0\uFE0F Wi-Fi changed; reconnect')
    await expect(page.locator('#status-dismiss')).toBeVisible()
    await page.locator('#status-dismiss').click()
    await expect(page.locator('#status-bar')).toBeEmpty()
    await expect(page.locator('#status-live')).toBeEmpty()
    await expect(page.locator('#status-dismiss')).toBeHidden()
  })

  test('an error message shows the error glyph in danger color', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('details#wifi')).toBeVisible()

    await request.post('/api/test/message', {
      data: { level: 'error', message: 'Could not write config' },
    })

    await expect(page.locator('#status-bar')).toHaveText('\u2716\uFE0F Could not write config')
    expect(await page.locator('#status-bar').evaluate(function (el) {
      return el.style.color
    })).toBe('var(--prsl-danger-color)')
    expect(await page.locator('#status-bar').evaluate(function (el) {
      return getComputedStyle(el).color !== getComputedStyle(document.body).color
    })).toBe(true)
  })

  test('a message adds no group and leaves the form usable', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('details#wifi')).toBeVisible()

    await request.post('/api/settings/external-change', {
      data: { wifi: { ssid: ['text', 'SSID', { value: 'AfterMessage' }] } },
    })
    await expect(page.locator('#server-changed')).not.toBeHidden()

    await request.post('/api/test/message', {
      data: { level: 'info', message: 'Settings restored' },
    })
    await expect(page.locator('#status-bar')).toHaveText('\u2139\uFE0F Settings restored')

    await expect(page.locator('details#message')).toHaveCount(0)
    await expect(page.locator('#nav-list a[href="#message"]')).toHaveCount(0)
    await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')

    await page.locator('[name="wifi.ssid"]').fill('StillUsable')
    await page.locator('[name="wifi.password"]').fill('secret')
    await page.locator('[name="wifi.ssid"]').focus()
    // The open server-change prompt gates Save until the user chooses.
    await expect(page.locator('#btn-save-apply')).toBeDisabled()
    await page.locator('#notif-keep').click()
    await expect(page.locator('#server-changed')).toBeHidden()
    await expect(page.locator('#btn-save-apply')).toBeEnabled({ timeout: 5000 })
  })
})
