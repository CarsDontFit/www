import { test, expect } from '@playwright/test'
import { gotoExplorer, waitForBars, getParam } from './helpers'

test('Cmd+K omnibar selects Hudson County and updates URL', async ({ page }) => {
  // Start at state-level US, no state pre-selected.
  await gotoExplorer(page, '?l=s')
  await waitForBars(page)

  // Open omnibar with Cmd+K (Meta+K on Mac, Control+K elsewhere).
  const isMac = process.platform === 'darwin'
  await page.keyboard.press(isMac ? 'Meta+k' : 'Control+k')

  const input = page.locator('.kbd-omnibar-input')
  await expect(input).toBeVisible({ timeout: 5_000 })
  await expect(input).toBeFocused()

  // Type "Hudson" — should match Hudson County entries (one per state).
  await input.fill('Hudson')
  // Wait for results to populate.
  const results = page.locator('.kbd-omnibar-result')
  await expect(results.first()).toBeVisible({ timeout: 5_000 })

  // Find and click the Hudson County, New Jersey result specifically.
  const njHudson = results.filter({
    has: page.locator('.kbd-omnibar-result-label', { hasText: /^Hudson County$/ }),
  }).filter({
    has: page.locator('.kbd-omnibar-result-description', { hasText: /^New Jersey$/ }),
  })
  await expect(njHudson).toHaveCount(1)
  await njHudson.click()

  // Omnibar should close, and URL should reflect the selection.
  await expect(input).toBeHidden({ timeout: 5_000 })

  // Wait for URL params to flip. Note: s=34 (NJ) and l=cs are defaults, so
  // they get *omitted* from the URL by the param encoders. Only c=017 will
  // appear in the URL after Hudson is selected.
  await expect.poll(() => getParam(page, 'c')).toBe('017')
  expect(getParam(page, 's')).toBeNull() // 34 is the default → omitted
  expect(getParam(page, 'l')).toBeNull() // cs is the default → omitted

  // Plot should re-render at the Hudson MCD view.
  await waitForBars(page)
  const title = page.locator('.plot-container .gtitle').first()
  await expect(title).toHaveText('Hudson County, New Jersey — municipalities — households by vehicle count, ACS 5Y 2024')
})
