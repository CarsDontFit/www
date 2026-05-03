import { test, expect } from '@playwright/test'
import { gotoExplorer, getParam } from './helpers'

test('Shift+T cycles document theme', async ({ page }) => {
  await gotoExplorer(page, '?l=s')
  // Default theme is 'dark' (set pre-paint in index.html).
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  // Default theme is omitted from URL.
  expect(getParam(page, 'T')).toBeNull()

  // Cycle: dark → light
  await page.keyboard.press('Shift+T')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(getParam(page, 'T')).toBe('l')

  // Cycle: light → system
  await page.keyboard.press('Shift+T')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system')
  expect(getParam(page, 'T')).toBe('s')

  // Cycle: system → dark (and 'T' param drops back to default).
  await page.keyboard.press('Shift+T')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  expect(getParam(page, 'T')).toBeNull()
})
