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

async function observeSuggestions(page) {
  await page.evaluate(() => {
    window.__suggestionsRemoved = false
    window.__suggestionsAdded = false
    var list = document.getElementById('wifi.ssid-suggestions')
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        if (records[i].removedNodes.length) window.__suggestionsRemoved = true
        if (records[i].addedNodes.length) window.__suggestionsAdded = true
      }
    }).observe(list, { childList: true })
  })
}

function suggestionsRefreshed(page) {
  return page.evaluate(() => window.__suggestionsRemoved && window.__suggestionsAdded)
}

test('Wi-Fi Scan fills SSID suggestions and cools down', async ({ page }) => {
  await page.goto('/#wifi')
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  const options = page.locator('[id="wifi.ssid-suggestions"] [role="option"]')
  await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('')
  await expect(scan).toBeVisible()
  await expect(join).toBeVisible()
  const scanHelp = page.locator('[id="action-wifi.scan-helper"]')
  await scan.click()
  await expect(scan).toBeDisabled()
  await expect(join).toBeDisabled()
  await expect(options).toHaveCount(3)
  await expect(options.first()).toHaveText('HomeNet (-48 dBm)')
  await expect(scanHelp).toHaveText(/Try again in [123] s/)
  const busy = await page.evaluate(async () => {
    const res = await fetch('/api/button', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group: 'wifi', key: 'join' }),
    })
    return { status: res.status, text: await res.text() }
  })
  expect(busy).toEqual({ status: 409, text: 'Button unavailable' })
  await expect(scanHelp).toHaveText('Find nearby 2.4 GHz networks', { timeout: 5000 })
  await expect(join).toBeEnabled({ timeout: 5000 })
  await expect(scan).toBeEnabled({ timeout: 5000 })

  // A second scan after cooldown must not be rejected as busy, and it
  // explicitly refreshes the suggestion list even though it is identical.
  await observeSuggestions(page)
  await scan.click()
  await expect(scan).toBeDisabled()
  await expect.poll(() => suggestionsRefreshed(page)).toBe(true)
  await expect(page.locator('#status-text')).toHaveText('Found 3 networks')
  await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'info')
  await expect(options).toHaveCount(3)
})

test('SSID suggestions filter, select by pointer, and support keyboard', async ({ page }) => {
  await page.goto('/#wifi')
  const scan = page.locator('[id="action-wifi.scan"]')
  const ssid = page.locator('[name="wifi.ssid"]')
  const list = page.locator('[id="wifi.ssid-suggestions"]')
  const options = list.locator('[role="option"]')
  await scan.click()
  await expect(options).toHaveCount(3)
  await expect(scan).toBeEnabled({ timeout: 5000 })

  await ssid.fill('cafe')
  await expect(list).toBeVisible()
  const aligned = await page.evaluate(() => {
    const i = document.querySelector('[name="wifi.ssid"]').getBoundingClientRect()
    const l = document.getElementById('wifi.ssid-suggestions').getBoundingClientRect()
    return { dx: Math.abs(i.left - l.left), dy: Math.abs(i.bottom - l.top) }
  })
  expect(aligned.dx).toBeLessThan(2)
  expect(aligned.dy).toBeLessThan(2)
  await expect(options).toHaveCount(1)
  await expect(options.first()).toHaveText('CafeGuest (-67 dBm)')
  await options.first().click()
  await expect(ssid).toHaveValue('CafeGuest')
  await expect(list).toBeHidden()
  expect(await page.evaluate(() => document.activeElement === document.querySelector('[name="wifi.ssid"]'))).toBe(true)
  await ssid.blur()
  await expect(page.locator('#btn-save-apply')).toBeVisible()

  await ssid.fill('')
  await ssid.focus()
  await expect(list).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(ssid).toHaveValue('HomeNet')
  await expect(list).toBeHidden()
})

test('Scan refreshes SSID suggestions after a failed Join and cleared SSID', async ({ page }) => {
  await page.goto('/#wifi')
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const options = page.locator('[id="wifi.ssid-suggestions"] [role="option"]')

  await expect(ssid).toHaveValue('')
  await scan.click()
  await expect(scan).toBeDisabled()
  await expect(join).toBeDisabled()
  await expect(options).toHaveCount(3)
  await expect(join).toBeEnabled({ timeout: 5000 })
  await expect(scan).toBeEnabled({ timeout: 5000 })

  await ssid.fill('Neighbours Wi-Fi')
  await password.fill('wrongpass')
  await join.click()
  await expect(join).toBeDisabled()
  await expect(scan).toBeDisabled()
  await expect(page.locator('#status-text')).toHaveText(
    'Wi-Fi failed: authentication — check the password', { timeout: 12000 })
  await expect(join).toBeEnabled()
  await expect(scan).toBeEnabled()

  await ssid.fill('')
  await page.keyboard.press('Escape')
  await observeSuggestions(page)
  await scan.click()
  await expect(page.locator('#status-text')).toHaveText('Found 3 networks', { timeout: 5000 })
  await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'info')
  await expect(options).toHaveCount(3)
  await expect(options).toHaveText([
    'HomeNet (-48 dBm)',
    'CafeGuest (-67 dBm)',
    'Neighbours Wi-Fi (-80 dBm)',
  ])
  await expect.poll(() => suggestionsRefreshed(page)).toBe(true)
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

test('Save does not join; Join uses unsaved credentials and keeps Save dirty', async ({ page }) => {
  test.setTimeout(25000)
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await page.goto('/#wifi')
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  const save = page.locator('#btn-save-apply')
  await expect(ssid).toHaveValue('')
  await expect(password).toHaveValue('')
  await expect(scan).toBeVisible()
  await expect(join).toBeVisible()

  await ssid.fill('HomeNet')
  await ssid.blur()
  await password.fill('homepass')
  await password.blur()
  await expect(password).toHaveValue('••••••••')
  await save.click()
  await expect(save).toBeHidden()
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Idle')
  await page.waitForTimeout(300)
  expect(consoleLines.some(line => line.includes('Joining'))).toBe(false)

  await ssid.fill('CafeGuest')
  await ssid.blur()
  await expect(save).toBeVisible()
  await join.click()
  await expect(join).toBeDisabled()
  await expect(scan).toBeDisabled()
  await expect(page.locator('[id="action-wifi.join-helper"]')).toHaveText('Joining…')
  await expect(page.locator('#status-text')).toHaveText(
    'Connected to CafeGuest', { timeout: 12000 })
  await expect(join).toBeEnabled()
  await expect(scan).toBeEnabled()
  await expect(save).toBeVisible()
  await expect(ssid).toHaveValue('CafeGuest')

  await page.locator('#btn-reset').click()
  await expect(page.locator('#status-text')).toHaveText(
    'Changes discarded — Reset is not a factory reset')
  await expect(ssid).toHaveValue('HomeNet')
  await expect(save).toBeHidden()
})

test('Clear removes the stored password and leaves the server unset', async ({ page, request }) => {
  await page.goto('/#wifi')
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  await ssid.fill('HomeNet')
  await ssid.blur()
  await password.fill('homepass')
  await password.blur()
  await expect(password).toHaveValue('••••••••')
  const clear = page.locator('[id="wifi.password-clear"]')
  await expect(clear).toBeVisible()
  await clear.click()
  await expect(password).toHaveValue('')
  await expect(clear).toHaveCount(0)
  await expect.poll(async () => {
    const res = await request.get('/api/settings')
    const pw = (await res.json()).wifi.password[2]
    return { set: pw.set, hasValue: Object.prototype.hasOwnProperty.call(pw, 'value') }
  }).toEqual({ set: false, hasValue: false })
  await expect(page.locator('#server-dialog')).toBeHidden()
  await expect(page.locator('#status-row')).not.toHaveAttribute('data-level', 'error')
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#btn-save-apply')).toBeHidden()
  await expect(password).toHaveValue('')
  await expect(page.locator('#status-row')).not.toHaveAttribute('data-level', 'error')
})

test('Reset cancels a Join and restores buttons and options', async ({ page }) => {
  test.setTimeout(20000)
  await page.goto('/#wifi')
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const join = page.locator('[id="action-wifi.join"]')
  const scan = page.locator('[id="action-wifi.scan"]')
  await ssid.fill('HomeNet')
  await ssid.blur()
  await password.fill('homepass')
  await password.blur()
  await join.click()
  await expect(page.locator('#status-text')).toContainText('Joining HomeNet in 5 s')
  await expect(join).toBeDisabled()
  await page.locator('#btn-reset').click()
  await expect(page.locator('#status-text')).toHaveText(
    'Changes discarded — Reset is not a factory reset')
  await expect(join).toBeEnabled()
  await expect(scan).toBeEnabled()
  await expect(page.locator('[id="action-wifi.join-helper"]')).toHaveText(
    'Connect using the SSID and password above')
  await expect(page.locator('[id="action-wifi.scan-helper"]')).toHaveText(
    'Find nearby 2.4 GHz networks')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Idle')
  await page.waitForTimeout(7000)
  await expect(page.locator('#status-text')).toHaveText(
    'Changes discarded — Reset is not a factory reset')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Idle')
})

test('Reboot cancels a Join and reconnects with restored controls', async ({ page }) => {
  test.setTimeout(30000)
  await page.goto('/#wifi')
  await page.locator('[name="wifi.ssid"]').fill('HomeNet')
  await page.locator('[name="wifi.ssid"]').blur()
  await page.locator('[name="wifi.password"]').fill('homepass')
  await page.locator('[name="wifi.password"]').blur()
  await page.locator('[id="action-wifi.join"]').click()
  await expect(page.locator('[id="action-wifi.join"]')).toBeDisabled()
  await page.locator('#nav-actions summary').click()
  await page.locator('#nav-reboot').click()
  await page.locator('#reboot-confirm').click()
  await expect(page.locator('#status-text')).toHaveText('Rebooting...')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true', {
    timeout: 15000,
  })
  await expect(page.locator('[id="action-wifi.join"]')).toBeEnabled()
  await expect(page.locator('[id="action-wifi.scan"]')).toBeEnabled()
  await expect(page.locator('[id="action-wifi.join-helper"]')).toHaveText(
    'Connect using the SSID and password above')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Idle')
})
