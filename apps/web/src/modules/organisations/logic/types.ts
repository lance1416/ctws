import type { OrganisationResponse } from '@ctws/contracts'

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

/** By letters whatever their case or accent: as the people are ordered. */
const collator = new Intl.Collator('zh-Hans', { sensitivity: 'base', numeric: true })

type Filed = Pick<OrganisationResponse, 'name' | 'sortKey' | 'sortName'>
/** Ordered by its pinyin, which is not its name. */
const isChinese = (o: Filed) => /^\s*\p{Script=Han}/u.test(o.name)

/**
 * As the sidebar files them: by letter, A to Z, those under # last; within a letter the Chinese
 * names first, as the people have them, then by name.
 */
export function byFile(a: Filed, b: Filed): number {
  if (a.sortKey !== b.sortKey)
    return a.sortKey === '#' ? 1 : b.sortKey === '#' ? -1 : a.sortKey < b.sortKey ? -1 : 1
  return (
    Number(isChinese(b)) - Number(isChinese(a)) ||
    collator.compare(a.sortName, b.sortName) ||
    collator.compare(a.name, b.name)
  )
}

/** Several of a type inside a sentence: "law firms", "NGOs", every kind's word when none is picked. */
export function typeInSentence(type: string | null): string {
  if (type === null) return 'organisations'
  if (type === OTHER) return 'other organisations'
  // An acronym keeps its capitals.
  const word = /^\p{Lu}\p{Lu}/u.test(type) ? type : type.charAt(0).toLowerCase() + type.slice(1)
  return pluralType(word)
}
