import { test, expect } from '@playwright/test'

const NOTES = Buffer.from('hello')

test.beforeEach(async ({ request }) => {
  await request.post('/api/test/reset-uploads')
  await request.post('/api/test/reset-demo')
})

async function uploadNotes(page) {
  await page.goto('/#file')
  await page.waitForSelector('#config-form:not([aria-busy])')
  await page.setInputFiles('[name="file.notes"]', {
    name: 'notes.txt', mimeType: 'text/plain', buffer: NOTES,
  })
  await page.locator('#file\\.notes-upload').click()
}

test('own upload applies silently and keeps Save', async ({ page }) => {
  await uploadNotes(page)
  await expect(page.locator('#file\\.notes-msg')).toHaveText('Uploaded')
  await expect(page.locator('[name="file.contents"]')).toHaveValue('hello')
  await expect(page.locator('#server-dialog')).toBeHidden()
  await expect(page.locator('#btn-save-apply')).toBeVisible()
})

test('editing the textarea during a slow upload shows the dialog', async ({ page, request }) => {
  await request.post('/api/test/upload-delay', { data: { ms: 1500 } })
  await uploadNotes(page)
  await expect.poll(async function () {
    return (await (await request.get('/api/test/upload-state')).json()).uploading
  }, { timeout: 5000 }).toBe(true)
  await page.locator('[name="file.contents"]').fill('edited during upload')
  await expect(page.locator('#server-dialog')).toBeVisible({ timeout: 10000 })
  await expect(page.locator('#server-dialog tbody')).toContainText('Contents')
})

test('a second tab still gets the dialog', async ({ page, context }) => {
  const page2 = await context.newPage()
  await page2.goto('/#file')
  await page2.waitForSelector('#config-form:not([aria-busy])')
  await uploadNotes(page)
  await expect(page2.locator('#server-dialog')).toBeVisible({ timeout: 10000 })
  await expect(page2.locator('#server-dialog tbody')).toContainText('Contents')
})
