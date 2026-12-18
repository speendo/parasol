import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  await request.get('/api/settings/reset')
})

test.describe('status bar messages', () => {
  test('a warning message shows the warning icon and level', async ({ page, request }) => {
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

    await expect(page.locator('#status-text')).toHaveText('Wi-Fi changed; reconnect')
    await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'warning')
    await expect(page.locator('#status-icon')).toHaveText('\u26a0\uFE0F')
    await expect(page.locator('#status-live')).toHaveText('Warning: Wi-Fi changed; reconnect')
    const warningStyle = await page.locator('#status-row').evaluate(function (el) {
      var s = getComputedStyle(el)
      return { border: s.borderLeftColor, width: s.borderLeftWidth, radius: s.borderTopLeftRadius, bg: s.backgroundColor }
    })
    expect(warningStyle.border).toBe('rgb(154, 91, 0)')
    expect(parseFloat(warningStyle.width)).toBeGreaterThan(0)
    expect(parseFloat(warningStyle.radius)).toBeGreaterThan(0)
    expect(warningStyle.bg).not.toBe('rgba(0, 0, 0, 0)')
    expect(await page.locator('#status-icon').evaluate(function (el) {
      return getComputedStyle(el).color
    })).toBe('rgb(154, 91, 0)')
    await expect(page.locator('#status-dismiss')).toBeVisible()
    await page.locator('#status-dismiss').click()
    await expect(page.locator('#status-text')).toBeEmpty()
    await expect(page.locator('#status-row')).toBeHidden()
    await expect(page.locator('#status-live')).toBeEmpty()
    await expect(page.locator('#status-dismiss')).toBeHidden()
  })

  test('an error message shows the error icon and level', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('details#wifi')).toBeVisible()

    await request.post('/api/test/message', {
      data: { level: 'error', message: 'Could not write config' },
    })

    await expect(page.locator('#status-text')).toHaveText('Could not write config')
    await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'error')
    await expect(page.locator('#status-icon')).toHaveText('\u274C\uFE0F')
    await expect(page.locator('#status-live')).toHaveText('Error: Could not write config')
    expect(await page.locator('#status-row').evaluate(function (el) {
      return getComputedStyle(el).borderLeftColor
    })).toBe('rgb(179, 38, 30)')
    expect(await page.locator('#status-icon').evaluate(function (el) {
      return getComputedStyle(el).color
    })).toBe('rgb(179, 38, 30)')
  })

  test('status row uses the dark-scheme warning token', async ({ page, request }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await request.post('/api/test/message', {
      data: { level: 'warning', message: 'Dark warning' },
    })
    await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'warning')
    expect(await page.locator('#status-row').evaluate(function (el) {
      var s = getComputedStyle(el)
      return s.borderLeftColor === 'rgb(255, 183, 77)' && s.backgroundColor !== 'rgba(0, 0, 0, 0)'
    })).toBe(true)
    expect(await page.locator('#status-icon').evaluate(function (el) {
      return getComputedStyle(el).color
    })).toBe('rgb(255, 183, 77)')
  })

  test('dismiss stays in the right column for short and long messages', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')

    for (const message of ['short', 'a much longer status message that must wrap across several lines in the footer without moving the close button']) {
      await request.post('/api/test/message', {
        data: { level: 'info', message },
      })
      await expect(page.locator('#status-text')).toHaveText(message)
      const textBox = await page.locator('#status-text').boundingBox()
      const closeBox = await page.locator('#status-dismiss').boundingBox()
      expect(closeBox.x).toBeGreaterThan(textBox.x)
      expect(closeBox.y).toBeLessThanOrEqual(textBox.y + 2)
    }
  })

  test('a message adds no group and leaves the form usable', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('details#wifi')).toBeVisible()

    await request.post('/api/test/message', {
      data: { level: 'info', message: 'Settings restored' },
    })
    await expect(page.locator('#status-text')).toHaveText('Settings restored')
    await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'info')
    await expect(page.locator('#status-live')).toHaveText('Info: Settings restored')

    await expect(page.locator('details#message')).toHaveCount(0)
    await expect(page.locator('#nav-list a[href="#message"]')).toHaveCount(0)
    await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')

    await page.locator('[name="wifi.ssid"]').fill('StillUsable')
    await page.locator('[name="wifi.password"]').fill('secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
  })

  test('a message remains visible while the server-change dialog resolves', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')

    await request.post('/api/settings/external-change', {
      data: { wifi: { ssid: ['text', 'SSID', { value: 'AfterMessage' }] } },
    })
    await expect(page.locator('#server-dialog')).toBeVisible()
    await request.post('/api/test/message', {
      data: { level: 'info', message: 'Settings restored' },
    })
    await expect(page.locator('#status-text')).toHaveText('Settings restored')
    await page.locator('#server-keep').click()
    await expect(page.locator('#server-dialog')).toBeHidden()
    await expect(page.locator('#status-text')).toHaveText('Settings restored')
  })
})
