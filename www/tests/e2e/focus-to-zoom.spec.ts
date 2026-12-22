import { test, expect, type CDPSession, type Page } from '@playwright/test'

/** What scrolling and clicking on the map can change. */
interface MapState { path: string; llz: string | null; scrollY: number; focused: boolean }

const state = (page: Page): Promise<MapState> => page.evaluate(() => ({
  path: location.pathname,
  llz: new URLSearchParams(location.search).get('llz'),
  scrollY: Math.round(scrollY),
  focused: document.querySelector('.map-canvas')!.classList.contains('focused'),
}))

// These test the map, not the page's design: the stacked layout puts the map near the top.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('cdf-layout', 'stack'))
})

/** Where a district's label is on screen: inside the district. */
async function labelAt(page: Page, name: string) {
  const label = page.locator('.map-label', { hasText: name })
  await expect(label).toBeVisible({ timeout: 20_000 })
  const { x, y, width, height } = (await label.boundingBox())!
  return [x + width / 2, y + height / 2] as const
}

/** Open LD 18's page, where the map shows the districts around it. */
async function openMap(page: Page) {
  await page.goto('/nj/ld-18')
  return { ld17: await labelAt(page, 'LD-17'), ld18: await labelAt(page, 'LD-18'), start: await state(page) }
}

/** The camera, once it stops changing. */
async function settled(page: Page): Promise<MapState> {
  await page.waitForTimeout(600)
  return state(page)
}

test.describe('mouse', () => {
  test('scrolling moves the page until the map is clicked, then zooms', async ({ page }) => {
    const { ld17, start } = await openMap(page)
    await page.mouse.move(...ld17)
    await page.mouse.wheel(0, 40)
    await expect(page.locator('.map-hint')).toHaveText('Click the map to zoom by scrolling')
    expect(await settled(page)).toEqual({ ...start, scrollY: 40 })

    // The click that focuses the map doesn't open the district under it.
    await page.mouse.click(...ld17)
    expect(await settled(page)).toEqual({ ...start, scrollY: 40, focused: true })

    await page.mouse.wheel(0, -200)
    const zoomed = await settled(page)
    expect(zoomed).toEqual({ ...start, scrollY: 40, focused: true, llz: zoomed.llz })
    expect(Number(zoomed.llz!.split(' ')[2])).toBeGreaterThan(Number(start.llz!.split(' ')[2]))

    await page.locator('h2').first().click()
    expect(await settled(page)).toEqual({ ...zoomed, focused: false })
  })

  test('a second click opens the district under it, with its map still focused', async ({ page }) => {
    const { start } = await openMap(page)
    await page.mouse.wheel(0, 100)
    await settled(page)
    const ld17 = await labelAt(page, 'LD-17')
    await page.mouse.click(...ld17)
    await settled(page)
    await page.mouse.click(...ld17)
    await expect(page.locator('h2').first()).toHaveText('Legislative District 17')
    const opened = await settled(page)
    expect(opened).toEqual({ path: '/nj/ld-17', llz: opened.llz, scrollY: 100, focused: true })
    expect(opened.llz).not.toBe(start.llz)

    // Inside the open district the map shows tracts: a click opens the town there.
    await page.mouse.click(...await labelAt(page, 'LD-17'))
    await expect(page.locator('h2').first()).toHaveText('Franklin')
    const town = await settled(page)
    expect(town).toEqual({ path: '/nj/somerset/franklin', llz: town.llz, scrollY: 100, focused: true })
  })
})

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  async function swipe(cdp: CDPSession, [x, y]: readonly [number, number], dx: number, dy: number) {
    const N = 12
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= N; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / N, y: y + dy * i / N }] })
      await new Promise((r) => setTimeout(r, 16))
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  test('one finger scrolls the page until the map is tapped, then moves the map', async ({ page }) => {
    const { ld17, ld18, start } = await openMap(page)
    const cdp = await page.context().newCDPSession(page)
    await swipe(cdp, ld18, 0, -120)
    const scrolled = await settled(page)
    expect(scrolled).toEqual({ ...start, scrollY: scrolled.scrollY })
    expect(scrolled.scrollY).toBeGreaterThan(60)

    await page.evaluate(() => scrollTo(0, 0))
    await page.touchscreen.tap(...ld17)
    expect(await settled(page)).toEqual({ ...start, focused: true })

    await swipe(cdp, ld18, 40, 40)
    const panned = await settled(page)
    expect(panned).toEqual({ ...start, focused: true, llz: panned.llz })
    expect(panned.llz).not.toBe(start.llz)
  })
})
