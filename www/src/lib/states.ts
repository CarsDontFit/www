// (FIPS, postal abbreviation, name) — 50 states + DC, sorted by FIPS.
export const STATES: ReadonlyArray<readonly [string, string, string]> = [
  ['01', 'AL', 'Alabama'], ['02', 'AK', 'Alaska'], ['04', 'AZ', 'Arizona'],
  ['05', 'AR', 'Arkansas'], ['06', 'CA', 'California'], ['08', 'CO', 'Colorado'],
  ['09', 'CT', 'Connecticut'], ['10', 'DE', 'Delaware'], ['11', 'DC', 'D.C.'],
  ['12', 'FL', 'Florida'], ['13', 'GA', 'Georgia'], ['15', 'HI', 'Hawaii'],
  ['16', 'ID', 'Idaho'], ['17', 'IL', 'Illinois'], ['18', 'IN', 'Indiana'],
  ['19', 'IA', 'Iowa'], ['20', 'KS', 'Kansas'], ['21', 'KY', 'Kentucky'],
  ['22', 'LA', 'Louisiana'], ['23', 'ME', 'Maine'], ['24', 'MD', 'Maryland'],
  ['25', 'MA', 'Massachusetts'], ['26', 'MI', 'Michigan'], ['27', 'MN', 'Minnesota'],
  ['28', 'MS', 'Mississippi'], ['29', 'MO', 'Missouri'], ['30', 'MT', 'Montana'],
  ['31', 'NE', 'Nebraska'], ['32', 'NV', 'Nevada'], ['33', 'NH', 'New Hampshire'],
  ['34', 'NJ', 'New Jersey'], ['35', 'NM', 'New Mexico'], ['36', 'NY', 'New York'],
  ['37', 'NC', 'North Carolina'], ['38', 'ND', 'North Dakota'], ['39', 'OH', 'Ohio'],
  ['40', 'OK', 'Oklahoma'], ['41', 'OR', 'Oregon'], ['42', 'PA', 'Pennsylvania'],
  ['44', 'RI', 'Rhode Island'], ['45', 'SC', 'South Carolina'], ['46', 'SD', 'South Dakota'],
  ['47', 'TN', 'Tennessee'], ['48', 'TX', 'Texas'], ['49', 'UT', 'Utah'],
  ['50', 'VT', 'Vermont'], ['51', 'VA', 'Virginia'], ['53', 'WA', 'Washington'],
  ['54', 'WV', 'West Virginia'], ['55', 'WI', 'Wisconsin'], ['56', 'WY', 'Wyoming'],
] as const

export const STATE_BY_FIPS: Record<string, string> = Object.fromEntries(
  STATES.map(([fips, , name]) => [fips, name]),
)

// MCD-strong states. In these, county subdivisions (townships, boroughs,
// towns, cities) are functioning local governments and cover every parcel
// — MCD is the unit residents identify with. Elsewhere, MCDs are
// statistical-only and "place" (incorporated city/town/CDP) is the
// natural sub-county unit. See:
//   https://www.census.gov/library/reference/code-lists/ansi.html#cousub
export const STRONG_MCD_STATES: ReadonlySet<string> = new Set([
  '09', // CT
  '23', // ME
  '25', // MA
  '26', // MI
  '27', // MN
  '33', // NH
  '34', // NJ
  '36', // NY
  '42', // PA
  '44', // RI
  '50', // VT
  '55', // WI
])

// Hudson County, NJ (state 34, county 017) — the canary.
export const HUDSON_COUNTY_GEOID = '34017'

// NJ counties (FIPS, name) — for the optional county filter when level=cousub
// and state=34. We could fetch this from the data, but a static list is
// easier to scaffold for now; will generalize later.
export const NJ_COUNTIES: ReadonlyArray<readonly [string, string]> = [
  ['001', 'Atlantic'], ['003', 'Bergen'], ['005', 'Burlington'], ['007', 'Camden'],
  ['009', 'Cape May'], ['011', 'Cumberland'], ['013', 'Essex'], ['015', 'Gloucester'],
  ['017', 'Hudson'], ['019', 'Hunterdon'], ['021', 'Mercer'], ['023', 'Middlesex'],
  ['025', 'Monmouth'], ['027', 'Morris'], ['029', 'Ocean'], ['031', 'Passaic'],
  ['033', 'Salem'], ['035', 'Somerset'], ['037', 'Sussex'], ['039', 'Union'],
  ['041', 'Warren'],
] as const
