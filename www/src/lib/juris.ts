/** Jurisdictions and elected officials: types and pure helpers (shared with
 *  the OG Worker; React hooks live in `electeds.ts`). */

/** `hhvs juris` → `juris_<st>.json`. Keys are `<kind>:<id>`. */
export type JurisKind = 'state' | 'county' | 'muni' | 'ward' | 'cd' | 'ld' | 'cocom'

export interface Juris {
  name: string
  /** Page path, e.g. `/nj/hudson/hoboken/ward-2`. */
  path: string
  parent?: string
  /** Muni type word ("city", "township", …). */
  type?: string
  hh: number
  cf: number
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
  title?: string
  seat?: string
  juris: string
  since?: string
  until?: string
  src: string[]
}

export interface Person {
  name: string
  party?: string
  photo?: { url: string; credit: string; bioguide?: string }
  roles: Role[]
}

export interface ElectedsFile {
  state: string
  asOf: string
  people: Record<string, Person>
}

export const STATE_FIPS = '34'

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
  'U.S. Senator', 'U.S. Representative', 'Governor', 'State Senator', 'Assembly Member',
  'County Executive', 'County Commissioner', 'Sheriff', 'Mayor', 'Municipal Commissioner', 'Council Member',
]

export function officeRank(office: string): number {
  const i = OFFICE_RANK.indexOf(office)
  return i < 0 ? OFFICE_RANK.length : i
}

export type RoleStatus = 'current' | 'upcoming' | 'past'

export function roleStatus(r: Role, today = new Date().toISOString().slice(0, 10)): RoleStatus {
  if (r.since && r.since > today) return 'upcoming'
  if (r.until && r.until < today) return 'past'
  return 'current'
}

/** "Chair, County Commissioner (District 5)". */
export function roleLabel(r: Role): string {
  const head = r.title ? `${r.title}, ${r.office}` : r.office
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
    officeRank(a.role.office) - officeRank(b.role.office)
    || (roleStatus(a.role) === 'upcoming' ? 1 : 0) - (roleStatus(b.role) === 'upcoming' ? 1 : 0)
    || a.person.name.localeCompare(b.person.name))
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
    order[roleStatus(a)] - order[roleStatus(b)] || officeRank(a.office) - officeRank(b.office))
}
