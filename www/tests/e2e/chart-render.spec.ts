import { test, expect } from '@playwright/test'
import { gotoExplorer, waitForBars, barsPerTrace, getChartTitle } from './helpers'

// Number of vehicle-bucket stacks rendered for stacked-bar views (% / #).
// Matches VEHICLE_BUCKETS in Explorer.tsx: 0, 1, 2, 3, 4+.
const STACKS = 5
const TOP_N = 30

test.describe('Chart renders for each (level, view) combo', () => {
  test('state, % view', async ({ page }) => {
    await gotoExplorer(page, '?l=s&v=p')
    const points = await waitForBars(page)
    // 51 states (50 + DC) capped at TOP_N=30 across 5 stacks.
    expect(points).toBe(STACKS * TOP_N)
    const title = await getChartTitle(page)
    expect(title).toBe('States (top 30) — households by vehicle count, ACS 5Y 2024')
  })

  test('county, # view', async ({ page }) => {
    await gotoExplorer(page, '?l=c&s=&v=n')
    const points = await waitForBars(page)
    expect(points).toBe(STACKS * TOP_N)
    const title = await getChartTitle(page)
    expect(title).toBe('Largest counties (top 30 by total HH) — households by vehicle count, ACS 5Y 2024')
  })

  test('place, car-free sort', async ({ page }) => {
    // Place + state=CA (06): no MCDs, places are the natural sub-county unit.
    await gotoExplorer(page, '?l=p&s=06&v=p&o=cf')
    // Top 30 by car-free share: all have car-free households, but many are tiny places with none in some other buckets, and those bars aren't drawn.
    expect(await barsPerTrace(page)).toEqual([30, 21, 16, 15, 11])
    const title = await getChartTitle(page)
    expect(title).toBe('California cities/places (top 30) — households by vehicle count, ACS 5Y 2024')
  })

  test('cousub, per-capita view', async ({ page }) => {
    // MCD + state=NJ (34) + per-capita view: single bar per geo, no stacks.
    await gotoExplorer(page, '?l=cs&s=34&v=pc')
    const points = await waitForBars(page)
    // pcap mode is a single trace (no stack), TOP_N=30 bars.
    expect(points).toBe(TOP_N)
    const title = await getChartTitle(page)
    expect(title).toBe('New Jersey municipalities (top 30) — vehicles per capita, ACS 5Y 2024')
  })
})
