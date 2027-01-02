import { useMe } from '../auth'

/** A member inside a sentence: "you" for the reader, else the name the sentence was given. */
export function MemberName({ id, name }: { id: string; name: string }) {
  return useMe().data?.id === id ? 'you' : name
}
