import { useEffect } from 'react'
import { isClosed } from '../http/outOfTeam'
import { heldForAccount } from '../ui/drafts'
import { holdsText } from '../ui/unsavedText'

/** A text whose box is gone once it is sent. */
export type SentText = { of: string; text: string; isRefused: boolean }

const sent = new Set<SentText>()
heldForAccount(() => sent.clear())
holdsText(() => (sent.size > 0 ? [...sent].map((s) => s.text) : null))

/** The person has seen that it was refused, and went on. */
function forgetRefused(of: string): void {
  for (const s of sent) if (s.of === of && s.isRefused) sent.delete(s)
}

/** Holds a text that is sent until it is known to be saved; with null, there is none this time. */
export function holdSent(of: string, text: string | null): SentText | null {
  forgetRefused(of)
  if (text === null) return null
  const one = { of, text, isRefused: false }
  sent.add(one)
  return one
}

/** What was refused of it, to be sent again. */
export const refusedText = (of: string): string | null =>
  [...sent].findLast((s) => s.of === of && s.isRefused)?.text ?? null

export function sentTextEnded(one: SentText | null, isSaved: boolean): void {
  if (!one) return
  if (isSaved) sent.delete(one)
  else one.isRefused = true
}

/**
 * One refused counts until the next is sent, or until its panel, which said so, is closed. Not on a
 * page that stays for its texts: there it can still be copied.
 */
export function useSentText(of: string): void {
  useEffect(
    () => () => {
      if (!isClosed()) forgetRefused(of)
    },
    [of],
  )
}
