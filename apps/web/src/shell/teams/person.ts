import { fileId, idFrom, type UserId, type Who } from '@ctws/contracts'
import { CJK, splitName } from '@ctws/core'
import { useFormSpace } from '../../platform/http/formSpace'
import { useMe } from '../auth'
import { useMembers } from './api'

export const NO_PERSON = 'No person'

/** A member as a page names them: "You", and nobody as "No person". */
export const personName = (person: Who | null, me: UserId | undefined): string =>
  person === null ? NO_PERSON : person.id === me ? 'You' : person.name

/** The same inside a sentence. */
export const personInside = (person: Who, me: UserId | undefined): string =>
  person.id === me ? 'you' : person.name

const givenName = (name: string) => (CJK.test(name) ? name : splitName(name).givenName)

/**
 * The same where a row has little room: the given name, and a Chinese name whole. Where another of
 * the `team` has that given name too, it would not say who, and the name is whole.
 */
export function personShort(
  person: Who | null,
  me: UserId | undefined,
  team: readonly Pick<Who, 'id' | 'name'>[],
): string {
  const name = personName(person, me)
  if (person === null || person.id === me) return name
  const short = givenName(name)
  const isShort = (other: string) => givenName(other).toLowerCase() === short.toLowerCase()
  return team.some((m) => m.id !== person.id && isShort(m.name)) ? name : short
}

/** `personShort` among the members of the team of this page, or of the one a form goes to. */
export function usePersonShort(): (person: Who | null) => string {
  const me = useMe().data?.id
  const team = useMembers(useFormSpace()).data ?? []
  return (person) => personShort(person, me, team)
}

/** Who reads the page, as the other members see them; null until the account is there. */
export function useMyself(): Who | null {
  const me = useMe().data
  if (!me) return null
  return {
    id: me.id,
    name: me.name ?? me.email,
    avatarId: me.avatarId === null ? null : idFrom(fileId, me.avatarId),
  }
}
