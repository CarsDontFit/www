import type { Release } from './types'

// Years available for each release. Mirrors hhvs/cli.py.
export const ACS5_YEARS = [
  2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017,
  2018, 2019, 2020, 2021, 2022, 2023, 2024,
]
export const ACS1_YEARS = [
  2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019,
  // 2020 skipped
  2021, 2022, 2023, 2024,
]

export function yearsFor(release: Release): number[] {
  return release === '5Y' ? ACS5_YEARS : ACS1_YEARS
}
