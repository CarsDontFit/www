import type { Person } from '../lib/electeds'

const SUFFIX = /,?\s+(Jr\.?|Sr\.?|II|III|IV)$/

/** Two-word surnames, which a name alone doesn't tell from a middle name. */
const SURNAMES: Record<string, string> = {
  'bonnie-watson-coleman': 'Watson Coleman',
  'eliana-pintor-marin': 'Pintor Marin',
  'jefferson-van-drew': 'Van Drew',
}

/** "Thomas H. Kean Jr." → "Kean". */
export function lastName(slug: string, { name }: Person): string {
  return SURNAMES[slug] ?? name.replace(SUFFIX, '').split(/\s+/).at(-1)!
}

/** A round portrait (or initials), ringed by party. Sized by `--avatar`. */
export default function Avatar({ slug, person, upcoming }: { slug: string; person: Person; upcoming?: boolean }) {
  const cls = ['avatar', person.party && `avatar-${person.party.toLowerCase()}`, upcoming && 'upcoming']
  return (
    <span className={cls.filter(Boolean).join(' ')}>
      {person.photo
        ? <img src={person.photo.url} alt="" loading="lazy" draggable={false} />
        : person.name[0] + lastName(slug, person)[0]}
    </span>
  )
}
