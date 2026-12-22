import { test, expect } from '@playwright/test'

test('same-tab upload applies silently, Save keeps it, Reset undoes', async ({ page }) => {
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  await page.locator('#file summary').click()

  await page.locator('[name="file.notes"]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  })
  await page.locator('#file\\.notes-upload').click()

  await expect(page.locator('#file\\.notes-msg')).toHaveText('Uploaded')
  await expect(page.locator('[name="file.contents"]')).toHaveValue('hello')
  await expect(page.locator('#server-dialog')).toBeHidden()
  await expect(page.locator('#btn-save-apply')).toBeVisible()
  await expect(page.locator('#file\\.notes-current')).toHaveText('Current: notes.txt (pending)')
  await expect.poll(() => consoleLines.some(line =>
    line.startsWith('[parasol-demo] ') && line.includes('Uploaded notes.txt (5 bytes)')
  )).toBe(true)

  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#file\\.notes-current')).toHaveText('Current: notes.txt')
  await expect(page.locator('#btn-save-apply')).toBeHidden()
  await expect(page.locator('#status-text')).toHaveText('Saved 18 settings')

  await page.locator('[name="file.contents"]').fill('changed')
  await page.locator('[name="file.contents"]').blur()
  await expect(page.locator('#btn-save-apply')).toBeVisible()
  await page.locator('#btn-reset').click()
  await expect(page.locator('[name="file.contents"]')).toHaveValue('hello')
  await expect(page.locator('#status-text')).toHaveText('Changes discarded — Reset is not a factory reset')
  await expect(page.locator('#btn-save-apply')).toBeHidden()
})

test('wrong extension and oversize uploads are rejected without touching the note', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  const initialText = await page.locator('[name="file.contents"]').inputValue()
  const initialLabel = await page.locator('#file\\.notes-current').textContent()

  const results = await page.evaluate(async () => {
    async function preflight(meta) {
      const res = await fetch('/api/upload/file/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(meta),
      })
      return { status: res.status, text: await res.text() }
    }
    return {
      ext: await preflight({ name: 'notes.exe', size: 10, type: 'text/plain' }),
      big: await preflight({ name: 'notes.txt', size: 2049, type: 'text/plain' }),
      bad: await preflight({ name: 'bad/name.txt', size: 10, type: 'text/plain' }),
    }
  })

  expect(results.ext).toEqual({ status: 415, text: 'File type not allowed' })
  expect(results.big).toEqual({ status: 413, text: 'File too large' })
  expect(results.bad.status).toBe(400)
  await expect(page.locator('[name="file.contents"]')).toHaveValue(initialText)
  await expect(page.locator('#file\\.notes-current')).toHaveText(initialLabel)
})

test('cancelling an upload logs Upload ABORT once and leaves the note untouched', async ({ page }) => {
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  const originalNote = await page.locator('[name="file.contents"]').inputValue()
  const originalLabel = await page.locator('#file\\.notes-current').textContent()
  await page.locator('#file summary').click()

  await page.locator('[name="file.notes"]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  })
  await page.locator('#file\\.notes-upload').click()
  await expect.poll(() => page.locator('#file\\.notes-progress').evaluate(el => Number(el.value)))
    .toBeGreaterThan(0)
  await page.locator('#file\\.notes-cancel').click()

  await expect(page.locator('#file\\.notes-msg')).toHaveText('Upload cancelled')
  await expect(page.locator('#status-text')).not.toHaveText('Upload cancelled')
  const aborts = consoleLines.filter(line => /^\[parasol-demo\] .*Upload ABORT$/.test(line))
  expect(aborts).toHaveLength(1)
  await expect(page.locator('[name="file.contents"]')).toHaveValue(originalNote)
  await expect(page.locator('#file\\.notes-current')).toHaveText(originalLabel)

  await page.waitForTimeout(400)
  expect(consoleLines.some(line => line.startsWith('[parasol-demo] ') && line.includes('Uploaded'))).toBe(false)
  await expect(page.locator('[name="file.contents"]')).toHaveValue(originalNote)
  await expect(page.locator('#file\\.notes-current')).toHaveText(originalLabel)
})

async function openWifi(page) {
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  await page.locator('#wifi summary').click()
}

async function observeDatalist(page) {
  await page.evaluate(() => {
    window.__datalistRemoved = false
    window.__datalistAdded = false
    var dl = document.getElementById('wifi.ssid-suggestions')
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        if (records[i].removedNodes.length) window.__datalistRemoved = true
        if (records[i].addedNodes.length) window.__datalistAdded = true
      }
    }).observe(dl, { childList: true })
  })
}

function datalistRefreshed(page) {
  return page.evaluate(() => window.__datalistRemoved && window.__datalistAdded)
}

test('Wi-Fi controls render in schema order with the expected help', async ({ page }) => {
  await openWifi(page)
  const order = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#wifi input, #wifi button'))
      .map(el => el.name || el.id))
  expect(order).toEqual([
    'wifi.ssid', 'action-wifi.scan', 'wifi.password',
    'action-wifi.join', 'wifi.auto_join',
  ])
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  await expect(scan).toBeVisible()
  await expect(join).toBeVisible()
  await expect(page.locator('[id="action-wifi.scan-helper"]')).toHaveText(
    'Find nearby 2.4 GHz networks')
  await expect(page.locator('[id="action-wifi.join-helper"]')).toHaveText(
    'Connect using the SSID and password above')
  await expect(page.locator('[name="wifi.ssid"]')).toHaveValue('')
  await expect(page.locator('[name="wifi.password"]')).toHaveValue('')
})

test('Scan refreshes SSID options, repeats identically, and counts down cooldown', async ({ page }) => {
  test.setTimeout(30000)
  await openWifi(page)
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  const scanHelp = page.locator('[id="action-wifi.scan-helper"]')
  const options = page.locator('[id="wifi.ssid-suggestions"] option')
  const status = page.locator('#status-text')

  await page.evaluate(() => {
    window.__scanHelps = []
    var el = document.getElementById('action-wifi.scan-helper')
    new MutationObserver(function () {
      window.__scanHelps.push(el.textContent)
    }).observe(el, { childList: true, characterData: true, subtree: true })
  })

  await scan.click()
  await expect(scan).toBeDisabled()
  await expect(join).toBeDisabled()
  await expect(options).toHaveCount(3)
  await expect(options.first()).toHaveAttribute('value', 'HomeNet')
  await expect(options.first()).toHaveText('HomeNet (-48 dBm)')
  await expect(status).toHaveText('Found 3 networks')
  await expect(scanHelp).toHaveText(/Try again in [123] s/)
  await expect(scan).toBeEnabled({ timeout: 5000 })
  await expect(join).toBeEnabled()
  await expect(scanHelp).toHaveText('Find nearby 2.4 GHz networks')
  const helps = await page.evaluate(() => window.__scanHelps)
  expect(helps).toContain('Scanning…')
  expect(helps).toContain('Try again in 3 s')
  expect(helps).toContain('Try again in 2 s')
  expect(helps).toContain('Try again in 1 s')

  await observeDatalist(page)
  await scan.click()
  await expect(scan).toBeDisabled()
  await expect(join).toBeDisabled()
  await expect.poll(() => datalistRefreshed(page)).toBe(true)
  await expect(status).toHaveText('Found 3 networks')
  await expect(options).toHaveCount(3)
})

test('Save persists only and does not start a join', async ({ page }) => {
  test.setTimeout(15000)
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await openWifi(page)
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const save = page.locator('#btn-save-apply')
  const status = page.locator('#status-text')

  await ssid.fill('HomeNet')
  await ssid.blur()
  await password.fill('wifi-pass-1')
  await password.blur()
  await expect(password).toHaveValue('********')
  await save.click()
  await expect(status).toHaveText('Saved 18 settings')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(save).toBeHidden()
  expect(consoleLines.some(line => line.includes('Joining'))).toBe(false)
})

test('Join uses unsaved SSID and password, keeps dirty, and Reset restores saved values', async ({ page }) => {
  test.setTimeout(20000)
  await openWifi(page)
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const scan = page.locator('[id="action-wifi.scan"]')
  const join = page.locator('[id="action-wifi.join"]')
  const save = page.locator('#btn-save-apply')
  const status = page.locator('#status-text')

  await ssid.fill('HomeNet')
  await ssid.blur()
  await password.fill('homepass')
  await password.blur()
  await expect(password).toHaveValue('********')
  await expect(save).toBeVisible()
  await join.click()
  await expect(join).toBeDisabled()
  await expect(scan).toBeDisabled()
  await expect(page.locator('[id="action-wifi.join-helper"]')).toHaveText('Joining…')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Joining')
  await expect(status).toHaveText('Connected to HomeNet', { timeout: 12000 })
  await expect(join).toBeEnabled()
  await expect(scan).toBeEnabled()
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')
  await expect(save).toBeVisible()

  await page.locator('#btn-reset').click()
  await expect(status).toHaveText('Changes discarded — Reset is not a factory reset')
  await expect(ssid).toHaveValue('')
  await expect(save).toBeHidden()
})

test('Join fails for Neighbours Wi-Fi with the preview wrong-password message', async ({ page }) => {
  test.setTimeout(20000)
  await openWifi(page)
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const join = page.locator('[id="action-wifi.join"]')
  const status = page.locator('#status-text')

  await ssid.fill('Neighbours Wi-Fi')
  await ssid.blur()
  await password.fill('wrongpass')
  await password.blur()
  await join.click()
  await expect(status).toHaveText(
    'Wi-Fi failed: wrong password for Neighbours Wi-Fi', { timeout: 12000 })
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Failed: not found')
  await expect(join).toBeEnabled()
  await expect(page.locator('[id="action-wifi.scan"]')).toBeEnabled()
})

test('A direct /api/button call is rejected while a scan is active', async ({ page }) => {
  await openWifi(page)
  await page.locator('[id="action-wifi.scan"]').click()
  await expect(page.locator('[id="action-wifi.join"]')).toBeDisabled()
  const res = await page.evaluate(async () => {
    const r = await fetch('/api/button', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ group: 'wifi', key: 'join' }),
    })
    return { status: r.status, text: await r.text() }
  })
  expect(res).toEqual({ status: 409, text: 'Button unavailable' })
})

test('Reset during Scan cancels it, clears options, and restores buttons', async ({ page }) => {
  test.setTimeout(15000)
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await openWifi(page)
  await page.locator('#owner summary').click()
  await page.locator('[name="owner.email"]').fill('dirty@example.com')
  await page.locator('[name="owner.email"]').blur()
  await expect(page.locator('#btn-save-apply')).toBeVisible()
  await page.locator('[id="action-wifi.scan"]').click()
  await expect(page.locator('[id="action-wifi.scan"]')).toBeDisabled()
  const beforeReset = consoleLines.length
  await page.locator('#btn-reset').click()
  await expect(page.locator('#status-text')).toHaveText(
    'Changes discarded — Reset is not a factory reset')
  await expect(page.locator('[id="action-wifi.scan"]')).toBeEnabled()
  await expect(page.locator('[id="action-wifi.join"]')).toBeEnabled()
  await expect(page.locator('[id="action-wifi.scan-helper"]')).toHaveText(
    'Find nearby 2.4 GHz networks')
  await expect(page.locator('[id="wifi.ssid-suggestions"] option')).toHaveCount(0)
  await page.waitForTimeout(1200)
  const added = consoleLines.slice(beforeReset)
  expect(added.some(line => line.includes('Found 3 networks'))).toBe(false)
})

test('Reset during Join cancels countdown and restores saved Wi-Fi state', async ({ page }) => {
  test.setTimeout(20000)
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await openWifi(page)
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const join = page.locator('[id="action-wifi.join"]')

  await ssid.fill('HomeNet')
  await ssid.blur()
  await password.fill('wifi-pass-2')
  await password.blur()
  await join.click()
  await expect(page.locator('#status-text')).toContainText('Joining HomeNet in 5 s')
  const beforeReset = consoleLines.length
  await page.locator('#btn-reset').click()
  await expect(page.locator('#status-text')).toHaveText(
    'Changes discarded — Reset is not a factory reset')
  await expect(join).toBeEnabled()
  await expect(page.locator('[id="action-wifi.scan"]')).toBeEnabled()
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')
  await page.waitForTimeout(7000)
  const added = consoleLines.slice(beforeReset)
  expect(added.some(line => line.includes('Joining HomeNet') ||
    line.includes('Connected to HomeNet') || line.includes('wrong password'))).toBe(false)
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
})

test('Reboot during Join cancels it and reconnects with restored buttons and status', async ({ page }) => {
  test.setTimeout(25000)
  await openWifi(page)
  await page.locator('[name="wifi.ssid"]').fill('HomeNet')
  await page.locator('[name="wifi.ssid"]').blur()
  await page.locator('[name="wifi.password"]').fill('wifi-pass-3')
  await page.locator('[name="wifi.password"]').blur()
  await page.locator('[id="action-wifi.join"]').click()
  await expect(page.locator('[id="action-wifi.join"]')).toBeDisabled()
  await page.locator('#nav-actions summary').click()
  await page.locator('#nav-reboot').click()
  await page.locator('#reboot-confirm').click()
  await expect(page.locator('#status-text')).toHaveText('Rebooting...')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true', { timeout: 15000 })
  await expect(page.locator('[id="action-wifi.join"]')).toBeEnabled()
  await expect(page.locator('[id="action-wifi.scan"]')).toBeEnabled()
  await expect(page.locator('[id="action-wifi.join-helper"]')).toHaveText(
    'Connect using the SSID and password above')
  await expect(page.locator('[id="action-wifi.scan-helper"]')).toHaveText(
    'Find nearby 2.4 GHz networks')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')
})

test('Save during an active Join does not snapshot transient Joining state', async ({ page }) => {
  test.setTimeout(25000)
  await openWifi(page)
  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const join = page.locator('[id="action-wifi.join"]')
  const save = page.locator('#btn-save-apply')
  const status = page.locator('#status-text')

  await ssid.fill('OtherNet')
  await ssid.blur()
  await password.fill('wifi-pass-4')
  await password.blur()
  await join.click()
  await expect(status).toContainText('Joining OtherNet in 5 s')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Joining')

  await page.locator('#owner summary').click()
  await page.locator('[name="owner.email"]').fill('mid@example.com')
  await page.locator('[name="owner.email"]').blur()
  await save.click()
  await expect(save).toBeHidden()

  await page.locator('[name="owner.email"]').fill('unsaved@example.com')
  await page.locator('[name="owner.email"]').blur()
  await expect(page.locator('#btn-reset')).toBeVisible()
  await page.locator('#btn-reset').click()
  await expect(status).toHaveText('Changes discarded — Reset is not a factory reset')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')
})

test('password is masked after apply and never appears in console output', async ({ page }) => {
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await openWifi(page)
  await page.locator('[name="wifi.password"]').fill('secretpass')
  await page.locator('[name="wifi.password"]').blur()
  await expect(page.locator('[name="wifi.password"]')).toHaveValue('********')
  await page.locator('#btn-save-apply').click()
  await expect.poll(() => consoleLines.some(line => line.includes('Saved 18 settings')), {
    timeout: 5000,
  }).toBe(true)
  expect(consoleLines.join('\n')).not.toContain('secretpass')
  expect(consoleLines.join('\n')).not.toContain('homenet-pass')
  await expect(page.locator('[name="wifi.password"]')).toHaveValue('********')
})
