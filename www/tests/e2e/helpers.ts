import { expect, type Page, type Locator } from '@playwright/test'

/** Open a URL with the given query string and wait for the chart (or empty state) to settle. */
export async function gotoExplorer(page: Page, search: string = ''): Promise<void> {
  const url = search.startsWith('?') ? search : (search ? `?${search}` : '')
  await page.goto(`/${url}`)
  // Wait for either the plot or the "needs state pick" loading message.
  await page.waitForLoadState('networkidle')
}

/** Wait for the Plotly bar chart to render its bar elements, returning the bar count. */
export async function waitForBars(page: Page, opts: { timeout?: number } = {}): Promise<number> {
  const { timeout = 20_000 } = opts
  const barsLoc = page.locator('.plot-container .bars .point')
  await expect(barsLoc.first()).toBeVisible({ timeout })
  // Plotly may animate; give it a moment to settle, then read the count.
  await page.waitForTimeout(200)
  return await barsLoc.count()
}

/** Read the chart title text rendered by Plotly (the <text class="gtitle"> element). */
export async function getChartTitle(page: Page): Promise<string> {
  const title = page.locator('.plot-container .gtitle').first()
  await expect(title).toBeVisible({ timeout: 20_000 })
  return ((await title.textContent()) ?? '').trim()
}

/** Locator for the toolbar's level/view/sort/release buttons by prefix + label. */
export function toggleButton(page: Page, prefix: string, label: string): Locator {
  return page
    .locator('.toggle')
    .filter({ has: page.locator('.toggle-prefix', { hasText: new RegExp(`^${prefix}$`) }) })
    .locator('button', { hasText: new RegExp(`^${label}$`) })
}

/** Read a query-param value from the current URL. Returns null if absent. */
export function getParam(page: Page, key: string): string | null {
  const url = new URL(page.url())
  return url.searchParams.get(key)
}
