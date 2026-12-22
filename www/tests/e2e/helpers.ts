import { expect, type Page, type Locator } from '@playwright/test'

/** Open a URL with the given query string and wait for the chart (or empty state) to settle. */
export async function gotoExplorer(page: Page, search: string = ''): Promise<void> {
  const url = search.startsWith('?') ? search : (search ? `?${search}` : '')
  await page.goto(`/${url}`)
  // Wait for either the plot or the "needs state pick" loading message.
  await page.waitForLoadState('networkidle')
}

/** Wait for the bar chart (pltly's SVG) to render its bars, returning the count across all traces. */
export async function waitForBars(page: Page, opts: { timeout?: number } = {}): Promise<number> {
  const { timeout = 20_000 } = opts
  const barsLoc = page.locator('.pltly-svg .pltly-bars rect')
  await expect(barsLoc.first()).toBeVisible({ timeout })
  // Give a re-render a moment to settle, then read the count.
  await page.waitForTimeout(200)
  return await barsLoc.count()
}

/** Bars drawn in each trace (vehicle bucket), in trace order. pltly doesn't draw zero-height bars, so a bucket with no households here has fewer. */
export async function barsPerTrace(page: Page): Promise<number[]> {
  await waitForBars(page)
  return await page.locator('.pltly-svg .pltly-bars').evaluateAll(gs => gs.map(g => g.querySelectorAll('rect').length))
}

/** Read the chart's title (`.chart-title`, above the plot). */
export async function getChartTitle(page: Page): Promise<string> {
  const title = page.locator('.chart-title').first()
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
