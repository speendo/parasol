import { test, expect } from '@playwright/test'

test('page serves the Blades Pico fork with Jade defaults', async ({ page, request }) => {
  const css = await request.get('/pico.jade.min.css')
  expect(await css.text()).toContain("Blades CSS' Pico fork")

  await page.goto('/')
  const primary = await page.evaluate(function () {
    return getComputedStyle(document.documentElement).getPropertyValue('--pico-primary').trim()
  })
  expect(primary).toContain('007a50')
})
