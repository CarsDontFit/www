import { test, expect } from '@playwright/test'
import { gotoExplorer, waitForBars, getChartTitle, getParam } from './helpers'

test('place + state=CA county dropdown filters bars', async ({ page }) => {
  // place level + California (06).
  await gotoExplorer(page, '?l=p&s=06')
  const allCaPoints = await waitForBars(page)
  // CA at place level is dense — should hit TOP_N=30 bars × 5 stacks.
  expect(allCaPoints).toBe(150)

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

  // Bars should re-render. Alameda has fewer places than CA-wide, so the
  // count should be strictly less than the cap of TOP_N × STACKS.
  await waitForBars(page)
  // Wait for plot to settle on filtered data.
  await page.waitForTimeout(400)
  const filteredPoints = await page.locator('.bars .point').count()
  expect(filteredPoints).toBeGreaterThan(0)
  expect(filteredPoints).toBeLessThan(allCaPoints)
  // Filtered count should be a multiple of 5 stacks.
  expect(filteredPoints % 5).toBe(0)

  // Title should reflect Alameda County, California.
  const title = await getChartTitle(page)
  expect(title).toBe('Alameda County, California — places — households by vehicle count, ACS 5Y 2024')
})
