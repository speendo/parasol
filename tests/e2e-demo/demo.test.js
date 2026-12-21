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

async function observeDatalist(page) {
  await page.evaluate(() => {
    window.__datalistRemoved = false
    window.__datalistAdded = false
    var input = document.querySelector('[name="wifi.ssid"]')
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        if (records[i].removedNodes.length) window.__datalistRemoved = true
        if (records[i].addedNodes.length) window.__datalistAdded = true
      }
    }).observe(input.parentNode, { childList: true })
  })
}

function datalistRefreshed(page) {
  return page.evaluate(() => window.__datalistRemoved && window.__datalistAdded)
}

test('Wi-Fi Scan fills SSID suggestions and cools down', async ({ page }) => {
  await page.goto('/#wifi')
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  const options = page.locator('[id="wifi.ssid-suggestions"] option')
  await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('')
  await expect(scan).toBeVisible()
  await expect(join).toBeVisible()
  await scan.click()
  await expect(scan).toBeDisabled()
  await expect(join).toBeDisabled()
  await expect(options).toHaveCount(3)
  await expect(options.first()).toHaveAttribute('value', 'HomeNet')
  await expect(options.first()).toHaveText('HomeNet (-48 dBm)')
  await expect(join).toBeEnabled({ timeout: 5000 })
  await expect(scan).toBeEnabled({ timeout: 5000 })

  // A second scan after cooldown must not be rejected as busy, and it
  // explicitly refreshes the datalist even though the list is identical.
  await observeDatalist(page)
  await scan.click()
  await expect(scan).toBeDisabled()
  await expect.poll(() => datalistRefreshed(page)).toBe(true)
  await expect(page.locator('#status-text')).toHaveText('Found 3 networks')
  await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'info')
  await expect(options).toHaveCount(3)
})

test('Scan refreshes SSID suggestions after a failed Join and cleared SSID', async ({ page }) => {
  await page.goto('/#wifi')
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const options = page.locator('[id="wifi.ssid-suggestions"] option')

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
    'Wi-Fi failed: wrong password for Neighbours Wi-Fi', { timeout: 12000 })
  await expect(join).toBeEnabled()
  await expect(scan).toBeEnabled()

  await ssid.fill('')
  await observeDatalist(page)
  await scan.click()
  await expect(page.locator('#status-text')).toHaveText('Found 3 networks', { timeout: 5000 })
  await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'info')
  await expect(options).toHaveCount(3)
  await expect(options).toHaveText([
    'HomeNet (-48 dBm)',
    'CafeGuest (-67 dBm)',
    'Neighbours Wi-Fi (-80 dBm)',
  ])
  await expect.poll(() => datalistRefreshed(page)).toBe(true)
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
