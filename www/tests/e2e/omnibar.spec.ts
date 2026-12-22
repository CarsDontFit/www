import { test, expect, type Page } from '@playwright/test'
import { gotoExplorer, waitForBars, barsPerTrace, getChartTitle, getParam } from './helpers'

/** Open ⌘K, search `query`, and pick the county result in `state`. */
async function pickCounty(page: Page, query: string, county: string, state: string) {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
  const input = page.locator('.kbd-omnibar-input')
  await expect(input).toBeVisible({ timeout: 5_000 })
  await expect(input).toBeFocused()
  await input.fill(query)
  const result = page.locator('.kbd-omnibar-result').filter({
    has: page.locator('.kbd-omnibar-result-label', { hasText: new RegExp(`^${county}$`) }),
  }).filter({
    has: page.locator('.kbd-omnibar-result-description', { hasText: new RegExp(`^${state}$`) }),
  })
  await expect(result).toHaveCount(1)
  await result.click()
  await expect(input).toBeHidden({ timeout: 5_000 })
}

test('⌘K: a New Jersey county opens its page', async ({ page }) => {
  await gotoExplorer(page, '?l=s')
  await waitForBars(page)
  await pickCounty(page, 'Hudson', 'Hudson County', 'New Jersey')
  await expect(page.locator('h2').first()).toHaveText('Hudson County')
  expect(new URL(page.url()).pathname).toBe('/nj/hudson')
})

test('⌘K: a county elsewhere filters the chart to its places', async ({ page }) => {
  await gotoExplorer(page, '?l=s')
  await waitForBars(page)
  await pickCounty(page, 'Alameda', 'Alameda County', 'California')
  await expect.poll(() => getParam(page, 'c')).toBe('001')
  expect([getParam(page, 's'), getParam(page, 'l')]).toEqual(['06', 'p'])
  await expect.poll(() => getChartTitle(page)).toBe('Alameda County, California — places — households by vehicle count, ACS 5Y 2024')
  expect(await barsPerTrace(page)).toEqual([20, 20, 20, 20, 20])
})
