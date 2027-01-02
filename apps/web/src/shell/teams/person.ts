import { fileId, idFrom, type UserId, type Who } from '@ctws/contracts'
import { CJK, splitName } from '@ctws/core'
import { useMe } from '../auth'

export const NO_PERSON = 'No person'

/** A member as a page names them: "You", and nobody as "No person". */
export const personName = (person: Who | null, me: UserId | undefined): string =>
  person === null ? NO_PERSON : person.id === me ? 'You' : person.name

/** The same inside a sentence. */
export const personInside = (person: Who, me: UserId | undefined): string =>
  person.id === me ? 'you' : person.name

/** The same where a row has little room: the given name, and a Chinese name whole. */
export function personShort(person: Who | null, me: UserId | undefined): string {
  const name = personName(person, me)
  return person === null || person.id === me || CJK.test(name) ? name : splitName(name).givenName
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
