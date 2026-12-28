/** What the filters call the organisations with no type. */
export const OTHER = 'Other'

/**
 * A type as its filter says it, for several: "Law firms", "Companies". Types are free text, so this
 * is English plurals' common rule, not a dictionary.
 */
export function pluralType(type: string): string {
  if (/[^aeiou]y$/i.test(type)) return `${type.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/i.test(type)) return `${type}es`
  return `${type}s`
}

/** The letter an organisation is filed under in the sidebar: A to Z, without its accent, else #. */
export function fileLetter(name: string): string {
  const first = name.trim().normalize('NFD').charAt(0).toLocaleUpperCase('en')
  return /^[A-Z]$/.test(first) ? first : '#'
}

/** By letters whatever their case or accent, Chinese by pinyin: as the people are ordered. */
const collator = new Intl.Collator('zh-Hans', { sensitivity: 'base', numeric: true })

/** As the sidebar files them: by letter, A to Z, those under # last; by name within a letter. */
export function byFile(a: { name: string }, b: { name: string }): number {
  const [x, y] = [fileLetter(a.name), fileLetter(b.name)]
  if (x !== y) return x === '#' ? 1 : y === '#' ? -1 : x < y ? -1 : 1
  return collator.compare(a.name, b.name)
}

/** Several of a type inside a sentence: "law firms", "NGOs", every kind's word when none is picked. */
export function typeInSentence(type: string | null): string {
  if (type === null) return 'organisations'
  if (type === OTHER) return 'other organisations'
  // An acronym keeps its capitals.
  const word = /^\p{Lu}\p{Lu}/u.test(type) ? type : type.charAt(0).toLowerCase() + type.slice(1)
  return pluralType(word)
}
