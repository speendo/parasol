import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  await request.get('/api/settings/reset')
})

test.describe('Form rendering', () => {
  test('renders accordion sections from settings', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
    await expect(page.locator('details#wifi')).toBeVisible()
    await expect(page.locator('details#gpio')).toHaveCount(1)
    await expect(page.locator('details#mqtt')).toHaveCount(1)
    await expect(page.locator('details#notifications')).toHaveCount(1)
  })

  test('renders correct field types', async ({ page }) => {
    await page.goto('/')
        await expect(page.locator('[name="wifi.ssid"]')).toBeVisible()
    await expect(page.locator('[name="wifi.password"]')).toHaveAttribute('type', 'password')
    await expect(page.locator('[name="wifi.mode"]')).toBeVisible()
  })

  test('renders nav links', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#nav-list a[href="#wifi"]')).toBeVisible()
    await expect(page.locator('#nav-list a[href="#gpio"]')).toBeVisible()
    await expect(page.locator('#nav-list a[href="#mqtt"]')).toBeVisible()
    await expect(page.locator('#nav-list a[href="#notifications"]')).toBeVisible()
  })

  test('no pending changes initially', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#btn-save-apply')).toBeHidden()
  })

  test('helper text is rendered', async ({ page }) => {
    await page.goto('/')
        await expect(page.locator('[name="wifi.ssid"]')).toHaveAttribute('aria-describedby', 'wifi.ssid-helper')
    await expect(page.locator('#wifi\\.ssid-helper')).toHaveText('Wi-Fi network name — required, 1–32 characters')
  })

  test('removes aria-busy after settings loaded', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  })

  test('wifi.ssid has required attribute', async ({ page }) => {
    await page.goto('/')
        await expect(page.locator('[name="wifi.ssid"]')).toHaveAttribute('required', 'true')
  })

  test('wifi.password has required attribute', async ({ page }) => {
    await page.goto('/')
        await expect(page.locator('[name="wifi.password"]')).toHaveAttribute('required', 'true')
  })

  test('gpio.pin does not have required attribute', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('[name="gpio.pin"]')).not.toHaveAttribute('required')
  })

  test('required fields show asterisk in label', async ({ page }) => {
    await page.goto('/')
        var label = page.locator('label[for="wifi.ssid"]')
    await expect(label).toContainText('*')
  })
})

test.describe('Save & Apply button', () => {
  test('Save & Apply enabled when dirty flag true', async ({ page }) => {
    await page.goto('/')
        await page.locator('[name="wifi.ssid"]').fill('DirtyTest')
    await page.locator('[name="wifi.password"]').fill('secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeEnabled()
    await expect(page.locator('#btn-save-apply')).not.toBeHidden()
  })

  test('Save & Apply clears dirty after save', async ({ page }) => {
    await page.goto('/')
        await page.locator('[name="wifi.ssid"]').fill('SaveTest')
    await page.locator('[name="wifi.password"]').fill('secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeEnabled()
    await page.locator('#btn-save-apply').click()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeDisabled()
    await expect(page.locator('#btn-save-apply')).toBeHidden()
  })

  test('Save stays visible after multiple radio changes', async ({ page }) => {
    await page.goto('/')
        await page.locator('[name="wifi.ssid"]').fill('MyNet')
    await page.locator('[name="wifi.password"]').fill('secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await page.locator('details#gpio summary').click()
    await page.locator('#gpio\\.pull\\.up').check()
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await page.locator('#gpio\\.pull\\.down').check()
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
  })

  test('Save appears after toggling switch', async ({ page }) => {
    await page.goto('/')
        await page.locator('[name="wifi.ssid"]').fill('MyNet')
    await page.locator('[name="wifi.password"]').fill('secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await page.locator('details#gpio summary').click()
    await expect(page.locator('[name="gpio.enabled"]')).toBeChecked()
    await page.locator('[name="gpio.enabled"]').uncheck()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await page.locator('[name="gpio.enabled"]').check()
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
  })
})

test.describe('Reset button', () => {
  test('Reset button appears when form is dirty and reverts changes', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')

    // Hidden when clean
    await expect(page.locator('#btn-reset')).toBeHidden()

    // Make a change — blur a field to trigger WS send
    await page.fill('[name="wifi.ssid"]', 'ChangedSSID')
    await page.locator('[name="wifi.password"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })

    // Now visible
    await expect(page.locator('#btn-reset')).toBeVisible()
  })

  test('change back to original clears dirty and hides both buttons', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')

    // Pre-fill required password so form stays valid after interaction
    await page.fill('[name="wifi.password"]', 'secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('#btn-reset')).toBeVisible({ timeout: 5000 })

    // Save to reset dirty
    await page.locator('#btn-save-apply').click()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeHidden({ timeout: 5000 })
    await expect(page.locator('#btn-reset')).toBeHidden({ timeout: 5000 })

    // Change ssid — dirty, both visible
    await page.fill('[name="wifi.ssid"]', 'TempChange')
    await page.locator('[name="wifi.password"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await expect(page.locator('#btn-reset')).toBeVisible({ timeout: 5000 })

    // Change ssid back to original — clean, both hidden
    await page.fill('[name="wifi.ssid"]', 'MyNetwork')
    await page.locator('[name="wifi.password"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeHidden({ timeout: 5000 })
    await expect(page.locator('#btn-reset')).toBeHidden({ timeout: 5000 })
  })

  test('Reset button click clears dirty and reverts values', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')

    // Make a change
    await page.fill('[name="wifi.ssid"]', 'ChangedSSID')
    await page.fill('[name="wifi.password"]', 'secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })

    // Verify save button appears (dirty)
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })

    // Click reset
    await page.locator('#btn-reset').click()
    await page.waitForTimeout(500)

    // Verify value reverted
    await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('MyNetwork')

    // Verify save button hidden (clean)
    await expect(page.locator('#btn-save-apply')).toBeHidden()
  })

  test('save failure keeps dirty and Save button visible', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')

    // Make a change
    await page.fill('[name="wifi.ssid"]', 'ChangedSSID')
    await page.fill('[name="wifi.password"]', 'secret')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })

    // Intercept save to return 500
    await page.route('**/api/settings/save', function (route) {
      route.fulfill({ status: 500, body: 'Save failed' });
    })
    await page.locator('#btn-save-apply').click()
    await page.waitForTimeout(500)

    // Verify dirty stays (button still visible)
    await expect(page.locator('#btn-save-apply')).toBeVisible()
  })

  test('reset reverts form and leaves clean state', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')

    // Make a change to make dirty
    await page.fill('[name="wifi.ssid"]', 'TempChange')
    await page.locator('[name="wifi.password"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-reset')).toBeVisible()

    // Reset
    await page.locator('#btn-reset').click()
    await page.waitForTimeout(500)

    // Values unchanged, no errors
    await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('MyNetwork')
    await expect(page.locator('#btn-save-apply')).toBeHidden()
    await expect(page.locator('#status-text')).toBeEmpty()
    await expect(page.locator('#status-row')).toBeHidden()
  })
})

test.describe('Reboot button', () => {
  test('device menu appears in nav', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('#nav-system')).toHaveCount(0)
    await expect(page.locator('#nav-actions')).toBeVisible()
    await page.locator('#nav-actions summary').click()
    await expect(page.locator('#nav-reboot')).toHaveText('Reboot')
  })

  test('Reboot opens confirmation dialog', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.locator('#nav-actions summary').click()
    await page.locator('#nav-reboot').click()
    await expect(page.locator('#reboot-dialog')).toBeVisible()
  })

  test('Cancel closes dialog without POST', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.locator('#nav-actions summary').click()
    await page.locator('#nav-reboot').click()
    await expect(page.locator('#reboot-dialog')).toBeVisible()
    await page.locator('#reboot-cancel').click()
    await expect(page.locator('#reboot-dialog')).not.toBeVisible()
  })

  test('Confirm sends POST and shows Rebooting…', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.locator('#nav-actions summary').click()
    await page.locator('#nav-reboot').click()
    await page.locator('#reboot-confirm').click()
    await expect(page.locator('#reboot-dialog')).not.toBeVisible()
    await expect(page.locator('#status-text')).toHaveText('Rebooting...')
    await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'info')
  })

  test('WebSocket disconnects after reboot', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    // Verify WS is connected (form not aria-busy)
    await page.locator('#nav-actions summary').click()
    await page.locator('#nav-reboot').click()
    await page.locator('#reboot-confirm').click()
    // The test server closes all WS connections in the reboot handler.
    // The client's onWSClose sets aria-busy on disconnect.
    await page.waitForSelector('#config-form[aria-busy="true"]', { timeout: 5000 })
  })
})

test.describe('Navigation and hash', () => {
  test('nav click opens accordion', async ({ page }) => {
    await page.goto('/')
    await page.locator('#nav-list a[href="#gpio"]').click()
    await expect(page.locator('details#gpio')).toHaveAttribute('open', '')
  })

  test('URL hash opens section on load', async ({ page }) => {
    await page.goto('/#gpio')
    await expect(page.locator('details#gpio')).toHaveAttribute('open', '')
  })
})

test.describe('WebSocket notifications', () => {
  test('opens the dialog on external change', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.request.post('/api/settings/external-change', {
      data: { wifi: { ssid: ['text', 'SSID', { value: 'ExtNet' }] } },
    })
    await expect(page.locator('#server-dialog')).toBeVisible()
    const cells = page.locator('#server-dialog tbody tr td')
    await expect(cells.nth(0)).toHaveText('SSID')
    await expect(cells.nth(1)).toHaveText('MyNetwork')
    await expect(cells.nth(2)).toHaveText('ExtNet')
    await page.locator('#server-apply').click()
    await expect(page.locator('#server-dialog')).toBeHidden()
    await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('ExtNet')
  })

  test('Apply server preserves a lower local edit', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.fill('[name="wifi.password"]', 'secret')
    await page.locator('details#gpio summary').click()
    await page.fill('[name="gpio.pin"]', '35')
    await page.locator('[name="gpio.pin"]').blur()
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await page.request.post('/api/settings/external-change', {
      data: { wifi: { ssid: ['text', 'SSID', { value: 'LoadNet' }] } },
    })
    await expect(page.locator('#server-dialog')).toBeVisible()
    await page.locator('#server-apply').click()
    await expect(page.locator('#server-dialog')).toBeHidden()
    await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('LoadNet')
    await expect(page.locator('[name="gpio.pin"]')).toHaveValue('35')
    await expect(page.locator('#btn-save-apply')).toBeVisible()
  })

  test('Keep mine preserves local value and sends only the row', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.locator('[name="wifi.ssid"]').fill('LocalVal')
    await page.locator('[name="wifi.ssid"]').blur()
    await expect.poll(async () => {
      return (await (await request.get('/api/test/apply-log')).json()).keys
    }).toEqual(['wifi.ssid'])
    await page.request.post('/api/settings/external-change', {
      data: { wifi: { ssid: ['text', 'SSID', { value: 'ExtVal' }] } },
    })
    await expect(page.locator('#server-dialog')).toBeVisible()
    await page.locator('#server-keep').click()
    await expect(page.locator('#server-dialog')).toBeHidden()
    await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('LocalVal')
    await expect.poll(async () => {
      const keys = (await (await request.get('/api/test/apply-log')).json()).keys
      return keys
    }).toEqual(['wifi.ssid', 'wifi.ssid'])
  })

  test('Save stays disabled while the dialog is open', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.fill('[name="wifi.password"]', 'secret')
    await page.locator('[name="wifi.password"]').blur()
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await page.request.post('/api/settings/external-change', {
      data: { wifi: { ssid: ['text', 'SSID', { value: 'LoadNet' }] } },
    })
    await expect(page.locator('#server-dialog')).toBeVisible()
    await expect(page.locator('#btn-save-apply')).toBeDisabled()
    await page.locator('#server-apply').click()
    await expect(page.locator('#server-dialog')).toBeHidden()
    await expect(page.locator('#btn-save-apply')).toBeEnabled()
  })

  test('Escape and backdrop clicks do not close the dialog', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.request.post('/api/settings/external-change', {
      data: { wifi: { ssid: ['text', 'SSID', { value: 'LoadNet' }] } },
    })
    await expect(page.locator('#server-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#server-dialog')).toBeVisible()
    await page.mouse.click(5, 5)
    await expect(page.locator('#server-dialog')).toBeVisible()
    await page.locator('#server-apply').click()
    await expect(page.locator('#server-dialog')).toBeHidden()
  })

  test('reconnect with a pending edit resends only the edited field', async ({ page, request }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    const arm = await request.post('/api/test/drop-next-apply')
    expect(arm.ok()).toBeTruthy()

    await page.locator('[name="wifi.ssid"]').fill('ReconnectKeep')
    await page.locator('[name="wifi.ssid"]').blur()
    // The server drops the apply and closes the socket; the client reconnects.
    await page.waitForSelector('#config-form[aria-busy="true"]', { timeout: 5000 })
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 15000 })

    await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('ReconnectKeep')
    await expect.poll(async () => {
      const res = await request.get('/api/test/apply-log')
      return (await res.json()).keys
    }).toEqual(['wifi.ssid'])

    // A late extra apply must not slip past the first matching poll.
    await page.waitForTimeout(250)
    const settled = await request.get('/api/test/apply-log')
    expect((await settled.json()).keys).toEqual(['wifi.ssid'])
  })
})

test.describe('Status variables', () => {
  test('renders status sections before settings', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('details#system')).toHaveCount(1)
    await expect(page.locator('details#sensors')).toHaveCount(1)
    var allDetails = page.locator('#config-form details')
    await expect(allDetails.nth(0)).toHaveId('system')
    await expect(allDetails.nth(1)).toHaveId('network')
  })

  test('status summary has secondary class', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#system summary')).toHaveClass('secondary')
    await expect(page.locator('#network summary')).toHaveClass('secondary')
  })

  test('settings summary does not have secondary class', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#wifi summary')).not.toHaveClass('secondary')
  })

  test('status fields are disabled', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('[name="st-system.uptime"]')).toBeDisabled()
    await expect(page.locator('[name="st-system.fw_version"]')).toBeDisabled()
    await expect(page.locator('[name="st-system.led"]')).toBeDisabled()
    await expect(page.locator('[name="st-network.mode"]').first()).toBeDisabled()
    await expect(page.locator('[name="st-network.signal"]')).toBeDisabled()
    await expect(page.locator('[name="st-network.connection"]')).toBeDisabled()
    await expect(page.locator('[name="st-sensors.temperature"]')).toBeDisabled()
  })

  test('settings fields are not disabled', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('[name="wifi.ssid"]')).not.toBeDisabled()
  })

  test('status shows computed values', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('[name="st-system.uptime"]')).not.toHaveValue('')
    await expect(page.locator('[name="st-network.signal"]')).not.toHaveValue('')
    await expect(page.locator('[name="st-sensors.temperature"]')).not.toHaveValue('')
  })

  test('status nav links are present', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#nav-list a[href="#system"]')).toBeVisible()
    await expect(page.locator('#nav-list a[href="#network"]')).toBeVisible()
  })

  test('status values update over time', async ({ page }) => {
    await page.goto('/')
    await page.waitForTimeout(500)
    var val1 = await page.locator('[name="st-network.signal"]').inputValue()
    await page.waitForTimeout(4000)
    var val2 = await page.locator('[name="st-network.signal"]').inputValue()
    expect(val1).not.toBe(val2)
  })
})

test.describe('form validation UI', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 8000 })
  })

  test('required empty field shows :invalid after blur', async ({ page }) => {
        var input = page.locator('[name="wifi.ssid"]')
    await input.fill('')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(true)
  })

  test('required field loses :invalid after filling valid value', async ({ page }) => {
        var input = page.locator('[name="wifi.ssid"]')
    await input.fill('MyNetwork')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(false)
  })

  test('maxlength violation shows :invalid', async ({ page }) => {
        var input = page.locator('[name="wifi.ssid"]')
    await input.evaluate(function (el) { el.removeAttribute('maxlength') })
    await input.fill('a'.repeat(33))
    await input.evaluate(function (el) {
      el.setAttribute('maxlength', '32')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(true)
  })

  test('minlength violation shows :invalid after blur', async ({ page }) => {
    await page.locator('#nav-list a[href="#mqtt"]').click()
    await page.waitForSelector('#mqtt[open]', { timeout: 5000 })
    var input = page.locator('[name="mqtt.client_id"]')
    await input.fill('ab')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(true)
  })

  test('minlength satisfied does not show :invalid', async ({ page }) => {
    await page.locator('#nav-list a[href="#mqtt"]').click()
    await page.waitForSelector('#mqtt[open]', { timeout: 5000 })
    var input = page.locator('[name="mqtt.client_id"]')
    await input.fill('esp32-device')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(false)
  })

  test('pattern violation shows :invalid after blur', async ({ page }) => {
    await page.locator('#nav-list a[href="#mqtt"]').click()
    await page.waitForSelector('#mqtt[open]', { timeout: 5000 })
    var input = page.locator('[name="mqtt.client_id"]')
    await input.fill('!!!')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(true)
  })

  test('email type validation shows :invalid for malformed email', async ({ page }) => {
    await page.locator('#nav-list a[href="#notifications"]').click()
    await page.waitForSelector('#notifications[open]', { timeout: 5000 })
    var input = page.locator('[name="notifications.sender"]')
    await input.fill('not-an-email')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(true)
  })

  test('email type validation passes for valid email', async ({ page }) => {
    await page.locator('#nav-list a[href="#notifications"]').click()
    await page.waitForSelector('#notifications[open]', { timeout: 5000 })
    var input = page.locator('[name="notifications.sender"]')
    await input.fill('device@example.com')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(false)
  })

  test('number min constraint shows :invalid', async ({ page }) => {
    await page.locator('#nav-list a[href="#notifications"]').click()
    await page.waitForSelector('#notifications[open]', { timeout: 5000 })
    var input = page.locator('[name="notifications.port"]')
    await input.fill('0')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(true)
  })

  test('number step constraint shows :invalid', async ({ page }) => {
    await page.locator('#nav-list a[href="#mqtt"]').click()
    await page.waitForSelector('#mqtt[open]', { timeout: 5000 })
    var input = page.locator('[name="mqtt.keepalive"]')
    await input.fill('62')
    await input.blur()
    var isInvalid = await input.evaluate(function (el) { return el.matches(':invalid') })
    expect(isInvalid).toBe(true)
  })

  test('save button hidden when form has invalid fields', async ({ page }) => {
        await page.locator('[name="wifi.ssid"]').fill('MyNetwork')
    await page.locator('[name="wifi.password"]').fill('secret123')
    await page.locator('[name="wifi.ssid"]').focus()
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
    await page.locator('#nav-list a[href="#notifications"]').click()
    await page.waitForSelector('#notifications[open]', { timeout: 5000 })
    var port = page.locator('[name="notifications.port"]')
    await port.evaluate(function (el) { el.value = '0'; el.dispatchEvent(new Event('change', { bubbles: true })) })
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeHidden()
  })

  test('save button visible when form is valid and dirty', async ({ page }) => {
        await page.locator('[name="wifi.ssid"]').fill('MyNetwork')
    await page.locator('[name="wifi.password"]').fill('secret123')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    var saveBtn = page.locator('#btn-save-apply')
    await expect(saveBtn).toBeVisible({ timeout: 5000 })
  })

  test('accordion stays open when field is invalid after blur', async ({ page }) => {
    var details = page.locator('details#wifi')
    await expect(details).toHaveAttribute('open', '')
  })

  test('initially empty required fields do not block save button', async ({ page }) => {
    // Fill all required fields
        await page.locator('[name="wifi.ssid"]').fill('Network')
    await page.locator('[name="wifi.password"]').fill('password')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
  })

  test('invalid field blocks WS send until corrected', async function ({ page }) {
    // First fill required wifi fields to make the form valid
        await page.locator('[name="wifi.ssid"]').fill('MyNetwork')
    await page.locator('[name="wifi.password"]').fill('secret123')
    // Now test that an invalid mqtt field blocks WS send, and
    // correcting it allows the save button to appear
    await page.locator('#nav-list a[href="#mqtt"]').click()
    var input = page.locator('[name="mqtt.client_id"]')
    await input.fill('ab')
    await input.blur()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeHidden()
    await input.fill('valid-device')
    await input.blur()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })
    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })
  })

  test('password field shows invalid styling on load', async ({ page }) => {
    await page.goto('/')
        var input = page.locator('[name="wifi.password"]')
    await expect(input).toHaveAttribute('aria-invalid', 'true')
  })

  test('Clear removes a stored password and leaves the field empty', async ({ page, request }) => {
    var input = page.locator('[name="wifi.password"]')
    await page.fill('[name="wifi.password"]', 'secret123')
    await input.blur()
    await expect(input).toHaveValue('••••••••')
    var clear = page.locator('[id="wifi.password-clear"]')
    await expect(clear).toBeVisible()
    await clear.click()
    await expect(input).toHaveValue('')
    await expect(clear).toHaveCount(0)
    await expect.poll(async () => {
      const res = await request.get('/api/settings')
      const pw = (await res.json()).wifi.password[2]
      return { set: pw.set, hasValue: Object.prototype.hasOwnProperty.call(pw, 'value') }
    }).toEqual({ set: false, hasValue: false })
    await expect(page.locator('#status-row')).not.toHaveAttribute('data-level', 'error')
  })

  test('accordion with invalid field opens on load and blocks close', async ({ page }) => {
    await expect(page.locator('details#wifi')).toHaveAttribute('open', '')
    await expect(page.locator('details#wifi summary')).toHaveCSS('pointer-events', 'none')
  })
})

test.describe('Navbar image and favicon', () => {
  test('favicon link is present in head', async ({ page }) => {
    await page.goto('/')
    var favicon = page.locator('link[rel="icon"]')
    await expect(favicon).toHaveAttribute('href', '/favicon.ico')
  })

  test('logo image is present in navbar', async ({ page }) => {
    await page.goto('/')
    var logo = page.locator('#nav-logo')
    await expect(logo).toBeVisible()
    await expect(logo).toHaveAttribute('src', '/logo.png')
    await expect(logo).toHaveAttribute('alt', 'Logo')
    var nw = await logo.evaluate(function (el) { return el.naturalWidth })
    expect(nw).toBeGreaterThan(0)
  })

  test('logo image hides on load error', async ({ page }) => {
    await page.route('**/logo.png', function (route) { return route.abort('failed') })
    await page.goto('/')
    var logo = page.locator('#nav-logo')
    await expect(logo).toHaveCount(1)
    var display = await logo.evaluate(function (el) { return el.style.display })
    expect(display).toBe('none')
  })
})

test.describe('Save non-string fields', () => {
  test('save persists number, checkbox, and range values (not silently dropped)', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 10000 })

    // Fill required wifi fields first so save button is enabled
    await page.locator('[name="wifi.ssid"]').fill('TestNet')
    await page.locator('[name="wifi.password"]').fill('secret123')
    await page.locator('[name="wifi.ssid"]').focus()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })

    // Open gpio accordion to make fields visible
    await page.locator('details#gpio summary').click()
    await page.waitForSelector('#gpio[open]', { timeout: 5000 })

    var pinInput = page.locator('[name="gpio.pin"]')
    await pinInput.fill('10')
    await pinInput.blur()
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })

    var enabledCb = page.locator('[name="gpio.enabled"]')
    var wasChecked = await enabledCb.isChecked()
    await enabledCb.setChecked(!wasChecked)
    await enabledCb.dispatchEvent('change')
    await page.waitForSelector('#config-form:not([aria-busy])', { timeout: 5000 })

    await expect(page.locator('#btn-save-apply')).toBeVisible({ timeout: 5000 })

    var savePayload = null
    await page.route('**/api/settings/save', async function (route) {
      savePayload = route.request().postDataJSON()
      await route.fulfill({ status: 200, body: 'OK' })
    })

    await page.locator('#btn-save-apply').click()
    await page.waitForTimeout(1000)

    expect(savePayload).not.toBeNull()
    expect(savePayload.gpio).toBeDefined()
    expect(savePayload.gpio.pin).toBeDefined()
    var pinValue = savePayload.gpio.pin[2].value
    expect(pinValue).toBe(10)

    expect(savePayload.gpio.enabled).toBeDefined()
    var enabledValue = savePayload.gpio.enabled[2].value
    expect(typeof enabledValue).toBe('boolean')
  })
})

test.describe('Mobile layout', () => {
  test('nav does not overflow on a phone viewport', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('/')
    await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)
  })
})

test.describe('Responsive nav', () => {
  test('sections inline and ☰ holds only Reboot on wide screens', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('#nav-list')).toBeVisible()
    await expect(page.locator('#nav-list a[href="#wifi"]')).toBeVisible()
    await page.locator('#nav-actions summary').click()
    await expect(page.locator('#nav-reboot')).toBeVisible()
    await expect(page.locator('#nav-actions a[href="#wifi"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })

  test('sections move into the ☰ menu on narrow screens', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('#nav-list')).toBeHidden()
    await page.locator('#nav-actions summary').click()
    await expect(page.locator('#nav-actions a[href="#wifi"]')).toBeVisible()
    await expect(page.locator('#nav-actions a[href="#gpio"]')).toBeVisible()
    await page.locator('#nav-actions a[href="#gpio"]').click()
    await expect(page.locator('details#gpio')).toHaveAttribute('open', '')
    await expect(page.locator('#nav-actions')).not.toHaveAttribute('open', '')
  })

  test('re-expands to inline sections when widened', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('#nav-list')).toBeHidden()
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForTimeout(500)
    await expect(page.locator('#nav-list')).toBeVisible()
    await expect(page.locator('#nav-list a[href="#wifi"]')).toBeVisible()
  })

  test('collapses (does not wrap) in the 601–845px band', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 800 })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await expect(page.locator('#nav-list')).toBeHidden()
    await page.locator('#nav-actions summary').click()
    await expect(page.locator('#nav-actions a[href="#wifi"]')).toBeVisible()
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)
  })

  test('☰ trigger is vertically centered with the nav text', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    const centers = await page.evaluate(() => {
      function cy(sel) {
        const r = document.querySelector(sel).getBoundingClientRect()
        return r.top + r.height / 2
      }
      return { summary: cy('#nav-actions summary'), title: cy('header nav h1'), link: cy('#nav-list a') }
    })
    expect(Math.abs(centers.summary - centers.title)).toBeLessThan(2)
    expect(Math.abs(centers.summary - centers.link)).toBeLessThan(2)
  })

  test('inline nav draws a hairline divider between branding and links', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    const sep = await page.evaluate(() => {
      const el = document.getElementById('nav-list')
      const cs = getComputedStyle(el)
      const brand = document.querySelector('header nav > ul:first-child').getBoundingClientRect()
      const links = el.getBoundingClientRect()
      return {
        width: parseFloat(cs.borderLeftWidth),
        style: cs.borderLeftStyle,
        gap: links.left - brand.right,
      }
    })
    expect(sep.width).toBeGreaterThanOrEqual(1)
    expect(sep.style).toBe('solid')
    expect(sep.gap).toBeGreaterThan(0)
  })

  test('collapsed menu draws a hairline divider above Reboot', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.locator('#nav-actions summary').click()
    const sep = await page.evaluate(() => {
      const el = document.getElementById('nav-sep')
      const cs = getComputedStyle(el)
      return { hidden: el.hasAttribute('hidden'), width: cs.borderTopWidth, style: cs.borderTopStyle }
    })
    expect(sep.hidden).toBe(false)
    expect(parseFloat(sep.width)).toBeGreaterThanOrEqual(1)
    expect(sep.style).toBe('solid')
  })
})

test.describe('Mobile scroll stability', () => {
  test.use({ viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true })

  test('height-only resize does not move the page', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    await page.evaluate(() => { document.getElementById('wifi').open = true })
    await page.evaluate(() => window.scrollTo(0, 150))
    await page.waitForTimeout(100)
    const before = await page.evaluate(() => window.scrollY)
    expect(before).toBeGreaterThan(0)
    await page.setViewportSize({ width: 375, height: 760 })
    await page.waitForTimeout(400)
    expect(await page.evaluate(() => window.scrollY)).toBe(before)
  })

  test('measuring nav links does not widen the page', async ({ page }) => {
    await page.goto('/')
    await page.waitForSelector('#config-form:not([aria-busy])')
    const overflow = await page.evaluate(() => {
      const navList = document.getElementById('nav-list')
      const navActions = document.getElementById('nav-actions')
      const navSep = document.getElementById('nav-sep')
      const menu = navActions.querySelector('ul')
      let node = menu.firstChild
      while (node && node !== navSep) {
        const next = node.nextSibling
        navList.appendChild(node)
        node = next
      }
      navList.hidden = false
      const result = document.documentElement.scrollWidth > document.documentElement.clientWidth
      navList.hidden = true
      return result
    })
    expect(overflow).toBe(false)
  })
})
