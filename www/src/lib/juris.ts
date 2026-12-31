/** Jurisdictions and elected officials: types and pure helpers (shared with
 *  the OG Worker; React hooks live in `electeds.ts`). */

/** `cdf juris` → `juris_<st>.json`. Keys are `<kind>:<id>`. */
export type JurisKind = 'state' | 'county' | 'muni' | 'ward' | 'cd' | 'ld' | 'cocom'

export interface Juris {
  name: string
  /** Page path, e.g. `/nj/hudson/hoboken/ward-2`. */
  path: string
  parent?: string
  /** Muni type word ("city", "township", …). */
  type?: string
  /** Households: all, car-free, with 4+ vehicles. */
  hh: number
  cf: number
  v4: number
  veh: number
  pop: number
  /** Apportioned from this many tracts (wards, districts); absent = ACS direct. */
  tracts?: number
  /** Districts this region's 2020 housing units fall in (share ≥ 1%). */
  in?: Record<string, number>
}

export interface JurisFile {
  year: number
  release: string
  juris: Record<string, Juris>
}

export interface Role {
  office: string
  /** Title within the office's board, council or chamber ("Chair", "Mayor", "Senate President"). */
  title?: string
  titleUntil?: string
  seat?: string
  juris: string
  /** Districts on earlier maps, which have no outline here ("District 13 (2002 map), District 8 (2012 map)");
   *  `juris` is then the state. */
  area?: string
  /** Districts on earlier maps served in unbroken service up to this role's; `since` is when that began. */
  earlier?: string
  since?: string
  /** First day out of office. */
  until?: string
  /** No known start date: a date they were confirmed to be in office. */
  observed?: string
  /** Not (yet) confirmed on an official page. */
  basis?: 'secondary'
  note?: string
  /** Jurisdiction keys (that place's source list in `sources.json`) or URLs. */
  src: string[]
}

export interface Person {
  name: string
  party?: string
  /** Only where it isn't the last word of `name` ("Van Drew"). */
  lastName?: string
  /** From Wikidata's "sex or gender" (`cdf pronouns`); absent = refer to them by name. */
  pronoun?: 'he' | 'she' | 'they'
  /** Article URLs, from electeds (which takes them from Wikidata). */
  wikipedia?: string
  ballotpedia?: string
  /** A copy cropped to the face; `source` is the original's page. Openly licensed ones (from electeds) have
   *  `license` (`licenseUrl` is absent for public domain); official portraits from the official's own
   *  government's site, used under fair use where there's no openly licensed one, have `basis` instead. */
  photo?: { url: string; credit: string; source: string; license?: string; licenseUrl?: string; basis?: 'fair use' }
  roles: Role[]
}

export interface ElectedsFile {
  state: string
  asOf: string
  /** By id, the same one as on electeds.hccs.dev. */
  people: Record<string, Person>
}

export const STATE_FIPS = '34'

const SUFFIX = /,?\s+(Jr\.?|Sr\.?|II|III|IV)$/

/** "Thomas H. Kean Jr." → "Kean". */
export function lastName({ name, lastName }: Person): string {
  return lastName ?? name.replace(SUFFIX, '').split(/\s+/).at(-1)!
}

export function kindOf(key: string): JurisKind {
  return key.slice(0, key.indexOf(':')) as JurisKind
}

export function idOf(key: string): string {
  return key.slice(key.indexOf(':') + 1)
}

/** TopoJSON holding a jurisdiction's polygon (feature id = `idOf(key)`). */
export function polygonsUrl(kind: JurisKind, st = STATE_FIPS): string {
  switch (kind) {
    case 'state': return '/data/state_2024.json'
    case 'county': return '/data/county_2024.json'
    case 'muni': return `/data/cousub_${st}_2024.json`
    case 'ward': return `/data/wards_${st}.json`
    case 'cd': return `/data/cd_${st}_2024.json`
    case 'ld': return `/data/sldu_${st}_2024.json`
    case 'cocom': return `/data/cocom_${st}.json`
  }
}

export const KIND_LABEL: Record<JurisKind, string> = {
  state: 'State',
  county: 'County',
  muni: 'Municipality',
  ward: 'Ward',
  cd: 'Congressional district',
  ld: 'Legislative district',
  cocom: 'County commissioner district',
}

/** Display order of offices, broadest first. */
const OFFICE_RANK = [
  'U.S. Senator', 'U.S. Representative', 'Governor', 'Lieutenant Governor', 'State Senator', 'Assembly Member',
  'County Executive', 'County Commissioner', 'Sheriff', 'County Clerk', 'Surrogate', 'Register of Deeds',
  'Mayor', 'Municipal Commissioner', 'Council Member',
]

export function officeRank(office: string): number {
  const i = OFFICE_RANK.indexOf(office)
  return i < 0 ? OFFICE_RANK.length : i
}

/** A role's rank: a mayor chosen from a commission or council still ranks as mayor. */
export function roleRank(r: Role): number {
  return officeRank(r.title === 'Mayor' ? 'Mayor' : r.office)
}

export type RoleStatus = 'current' | 'upcoming' | 'past'

export function roleStatus(r: Role, today = new Date().toISOString().slice(0, 10)): RoleStatus {
  if (r.since && r.since > today) return 'upcoming'
  if (r.until && r.until <= today) return 'past'
  return 'current'
}

/** "Chair, County Commissioner (District 5)"; "Mayor and Municipal Commissioner". */
export function roleLabel(r: Role, today = new Date().toISOString().slice(0, 10)): string {
  const title = r.titleUntil && r.titleUntil <= today ? undefined : r.title
  const head = !title ? r.office : title === 'Mayor' ? `${title} and ${r.office}` : `${title}, ${r.office}`
  return r.seat ? `${head} (${r.seat})` : head
}

export interface Seat {
  slug: string
  person: Person
  role: Role
}

/** Everyone holding (or about to hold) an office for `key`, broadest office first. */
export function seatsFor(electeds: ElectedsFile | null, key: string): Seat[] {
  if (!electeds) return []
  const out: Seat[] = []
  for (const [slug, person] of Object.entries(electeds.people)) {
    for (const role of person.roles) {
      if (role.juris === key && roleStatus(role) !== 'past') out.push({ slug, person, role })
    }
  }
  return out.sort((a, b) =>
    roleRank(a.role) - roleRank(b.role)
    || (roleStatus(a.role) === 'upcoming' ? 1 : 0) - (roleStatus(b.role) === 'upcoming' ? 1 : 0)
    || (a.role.title ? 0 : 1) - (b.role.title ? 0 : 1)
    || a.person.name.localeCompare(b.person.name))
}

/** A council's or commission's members. */
const MEMBER_OFFICES = new Set(['Council Member', 'Municipal Commissioner', 'County Commissioner'])

/** One of several on a council or commission (a mayor chosen from it isn't). */
export function isMember(r: Role): boolean {
  return MEMBER_OFFICES.has(r.office) && r.title !== 'Mayor'
}

/** A member's seat and title: "Ward A · Council President", "At-large". */
export function memberLabel(r: Role, today = new Date().toISOString().slice(0, 10)): string {
  const title = r.titleUntil && r.titleUntil <= today ? undefined : r.title
  return [r.seat, title].filter(Boolean).join(' · ') || roleLabel(r, today)
}

/** A place's own officials and those of the districts it's divided into (a city's wards, a county's
 *  commissioner districts), broadest office first; within an office, its own before its districts'. */
export function placeSeats(electeds: ElectedsFile | null, juris: Record<string, Juris>, key: string): Seat[] {
  const parts = Object.keys(juris)
    .filter((k) => juris[k].parent === key && (kindOf(k) === 'ward' || kindOf(k) === 'cocom'))
    .sort((a, b) => juris[a].name.localeCompare(juris[b].name, 'en', { numeric: true }))
  const seats = [...seatsFor(electeds, key), ...parts.flatMap((k) => seatsFor(electeds, k))]
  return seats.sort((a, b) => roleRank(a.role) - roleRank(b.role))
}

/** `key`, its parent, grandparent, … up to the state. */
export function ancestors(juris: Record<string, Juris>, key: string): string[] {
  const out: string[] = []
  for (let k: string | undefined = key; k && juris[k]; k = juris[k].parent) out.push(k)
  return out
}

/** A jurisdiction's name on its own: "Hoboken", "Jersey City Ward E". */
export function jurisTitle(juris: Record<string, Juris>, key: string): string {
  return juris[key]?.name ?? key
}

/** Its name after its parents', as in breadcrumbs: "Ward E". */
export function jurisCrumb(juris: Record<string, Juris>, key: string): string {
  const title = jurisTitle(juris, key)
  return kindOf(key) === 'ward' ? title.replace(/^.* Ward /, 'Ward ') : title
}

/** An official's roles, current first, then upcoming, then past; broadest office first within each. */
export function sortRoles(roles: Role[]): Role[] {
  const order = { current: 0, upcoming: 1, past: 2 } as const
  return [...roles].sort((a, b) =>
    order[roleStatus(a)] - order[roleStatus(b)] || roleRank(a) - roleRank(b)
    // Of one office held twice (Lautenberg's two Senate stints), the later first.
    || (b.until ?? '9999').localeCompare(a.until ?? '9999'))
}
