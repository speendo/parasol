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

test('Wi-Fi 5g fails, normal network joins, and empty SSID clears', async ({ page }) => {
  test.setTimeout(30000)
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  await page.locator('#wifi summary').click()

  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const save = page.locator('#btn-save-apply')
  const status = page.locator('#status-text')

  async function setSsid(value) {
    await ssid.fill(value)
    await ssid.blur()
    await expect(save).toBeVisible()
  }
  async function setPassword(value) {
    await password.fill(value)
    await password.blur()
    await expect(password).toHaveValue('********')
    await expect(save).toBeVisible()
  }

  await setSsid('Home5G')
  await setPassword('wifi-pass-1')
  await save.click()
  await expect(status).toContainText('Wi-Fi failed: Home5G not found', { timeout: 10000 })
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Failed: not found')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('—')
  expect(consoleLines.some(line => line.includes('Joining Home5G in 5 s'))).toBe(true)

  await setSsid('HomeNet')
  await expect(password).toHaveValue('********')
  await save.click()
  await expect(status).toContainText('Connected to HomeNet', { timeout: 10000 })
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')
  expect(consoleLines.some(line => line.includes('Joining HomeNet in 5 s'))).toBe(true)
  expect(consoleLines.some(line => line.includes('Joining HomeNet in 1 s'))).toBe(true)

  await setSsid('')
  await save.click()
  await expect(status).toContainText('Wi-Fi cleared')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Idle')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('—')
  // Clearing the password arrives as a server change; applying it clears the input.
  await expect(page.locator('#server-dialog')).toBeVisible()
  await page.locator('#server-apply').click()
  await expect(password).toHaveValue('')
})

test('Reset cancels a pending countdown and restores the saved Wi-Fi state', async ({ page }) => {
  test.setTimeout(25000)
  const consoleLines = []
  page.on('console', msg => consoleLines.push(msg.text()))
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  await page.locator('#wifi summary').click()

  const ssid = page.locator('[name="wifi.ssid"]')
  const password = page.locator('[name="wifi.password"]')
  const save = page.locator('#btn-save-apply')
  const status = page.locator('#status-text')

  await ssid.fill('HomeNet')
  await ssid.blur()
  await password.fill('wifi-pass-2')
  await password.blur()
  await expect(password).toHaveValue('********')
  await expect(save).toBeVisible()
  await save.click()
  await expect(status).toHaveText('Connected to HomeNet', { timeout: 10000 })
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')

  await ssid.fill('OtherNet')
  await ssid.blur()
  await expect(save).toBeVisible()
  await save.click()
  await expect(status).toContainText('Joining OtherNet in 5 s')
  await expect.poll(() => consoleLines.some(line => line.includes('Joining OtherNet in 5 s'))).toBe(true)
  await expect(page.locator('#btn-reset')).toBeHidden()

  // An unsaved local edit makes Save/Reset visible through the normal dirty path.
  await page.locator('#owner summary').click()
  await page.locator('[name="owner.email"]').fill('unsaved@example.com')
  await page.locator('[name="owner.email"]').blur()
  await expect(save).toBeVisible()
  await expect(page.locator('#btn-reset')).toBeVisible()
  const beforeReset = consoleLines.length

  await page.locator('#btn-reset').click()
  await expect(status).toHaveText('Changes discarded — Reset is not a factory reset')
  await expect(page.locator('[name="owner.email"]')).toHaveValue('')
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')

  await page.waitForTimeout(1500)
  const added = consoleLines.slice(beforeReset)
  expect(added.some(line => line.includes('Joining OtherNet in'))).toBe(false)
  await expect(page.locator('[name="st-device.wifi"]')).toHaveValue('Connected')
  await expect(page.locator('[name="st-device.home_ip"]')).toHaveValue('192.168.1.42')
})

test('Save during a Wi-Fi countdown does not snapshot transient Joining state', async ({ page }) => {
  test.setTimeout(25000)
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  await page.locator('#wifi summary').click()
  const ssid = page.locator('[name="wifi.ssid"]')
  const save = page.locator('#btn-save-apply')
  const status = page.locator('#status-text')

  await ssid.fill('OtherNet')
  await ssid.blur()
  await save.click()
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
  await page.goto('/')
  await expect(page.locator('#config-form')).not.toHaveAttribute('aria-busy', 'true')
  await page.locator('#wifi summary').click()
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
