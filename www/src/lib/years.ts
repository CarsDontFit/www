import type { Release } from './types'

// Years available for each release.
// 5Y: B08201 was first published in ACS 5Y 2010 (5Y starts 2009 but the table
// appears one year later).
export const ACS5_YEARS = [
  2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017,
  2018, 2019, 2020, 2021, 2022, 2023, 2024,
]
export const ACS1_YEARS = [
  2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019,
  // 2020 skipped
  2021, 2022, 2023, 2024, 2025,
]

export function yearsFor(release: Release): number[] {
  return release === '5Y' ? ACS5_YEARS : ACS1_YEARS
}
