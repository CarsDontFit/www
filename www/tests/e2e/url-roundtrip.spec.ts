import { test, expect } from '@playwright/test'
import { gotoExplorer, waitForBars, getChartTitle, getParam } from './helpers'

test('URL params survive reload and select Hudson, NJ', async ({ page }) => {
  await gotoExplorer(page, '?l=cs&s=34&c=017')
  await waitForBars(page)

  // Title should reference Hudson County, NJ.
  const title1 = await getChartTitle(page)
  expect(title1).toBe('Hudson County, New Jersey — municipalities (top 30) — households by vehicle count, ACS 5Y 2024')

  // County dropdown should have Hudson selected.
  const countySelect = page.locator('label.select-row', {
    has: page.locator('.toggle-prefix', { hasText: /^county$/ }),
  }).locator('select')
  await expect(countySelect).toHaveValue('017')

  // State dropdown should have NJ selected.
  const stateSelect = page.locator('label.select-row', {
    has: page.locator('.toggle-prefix', { hasText: /^state$/ }),
  }).locator('select')
  await expect(stateSelect).toHaveValue('34')

  // URL still has the params.
  expect(getParam(page, 'l')).toBe('cs')
  expect(getParam(page, 's')).toBe('34')
  expect(getParam(page, 'c')).toBe('017')

  // Reload — params should round-trip.
  await page.reload()
  await waitForBars(page)
  expect(getParam(page, 'l')).toBe('cs')
  expect(getParam(page, 's')).toBe('34')
  expect(getParam(page, 'c')).toBe('017')

  const title2 = await getChartTitle(page)
  expect(title2).toBe(title1)
})
