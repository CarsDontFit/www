import type { Person } from '../lib/electeds'

const SUFFIX = /,?\s+(Jr\.?|Sr\.?|II|III|IV)$/

/** "Thomas H. Kean Jr." → "Kean". */
export function lastName({ name, lastName }: Person): string {
  return lastName ?? name.replace(SUFFIX, '').split(/\s+/).at(-1)!
}

/** A round portrait (or initials), ringed by party. Sized by `--avatar`. */
export default function Avatar({ person, upcoming }: { person: Person; upcoming?: boolean }) {
  const cls = ['avatar', person.party && `avatar-${person.party.toLowerCase()}`, upcoming && 'upcoming']
  return (
    <span className={cls.filter(Boolean).join(' ')}>
      {person.photo
        ? <img src={person.photo.url} alt="" loading="lazy" draggable={false} />
        : person.name[0] + lastName(person)[0]}
    </span>
  )
}
