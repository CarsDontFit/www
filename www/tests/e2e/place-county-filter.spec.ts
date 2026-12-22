import { test, expect } from '@playwright/test'
import { gotoExplorer, barsPerTrace, getChartTitle, getParam } from './helpers'

test('place + state=CA county dropdown filters bars', async ({ page }) => {
  // place level + California (06).
  await gotoExplorer(page, '?l=p&s=06')
  // Top 30 places by car-free share; tiny places with no households in some vehicle buckets have no bar there.
  expect(await barsPerTrace(page)).toEqual([30, 21, 16, 15, 11])

  // Locate the per-state county dropdown (label has 'county' prefix).
  const countySelect = page.locator('label.select-row', {
    has: page.locator('.toggle-prefix', { hasText: /^county$/ }),
  }).locator('select')
  await expect(countySelect).toBeVisible()

  // Dropdown should be populated with CA's counties.
  const optionCount = await countySelect.locator('option').count()
  // CA has 58 counties + the placeholder option.
  expect(optionCount).toBe(59)

  // Pick "Alameda" by visible label.
  const alamedaValue = await countySelect.locator('option', { hasText: /^Alameda$/ }).getAttribute('value')
  expect(alamedaValue).toBe('001')

  // Select Alameda. Wait for the URL param to flip and chart to re-render.
  await countySelect.selectOption({ label: 'Alameda' })
  await expect.poll(() => getParam(page, 'c')).toBe('001')

  // Alameda's 20 places, each with households in every bucket; under TOP_N, so the title has no "(top 30)".
  await expect.poll(() => getChartTitle(page)).toBe('Alameda County, California — places — households by vehicle count, ACS 5Y 2024')
  expect(await barsPerTrace(page)).toEqual([20, 20, 20, 20, 20])
})
