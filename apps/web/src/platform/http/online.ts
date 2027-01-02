import { useEffect, useState } from 'react'
import { useAccessEndedWhy } from './access'
import { useOutOfTeam } from './outOfTeam'

/**
 * Whether the browser has a connection. The browser's own word for it: it turns false when the
 * network goes, and back when it returns; a server that is down is not "offline".
 */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return online
}

/** A request that got no answer: no connection, or no server at the other end of it. */
export class NoAnswerError extends Error {
  constructor(cause?: unknown) {
    super('No answer', { cause })
    this.name = 'NoAnswerError'
  }
}

/** Whether the browser says it has no connection, read at the moment of asking. */
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

/**
 * A write that answers before the server does, refused at once while offline: what it would show
 * is never shown, so nothing moves and moves back.
 */
export const offlineRefusal = () => new NoAnswerError()

/** Why a save does nothing while offline, said where it is hovered. */
export const OFFLINE_WHY = 'Offline. Nothing can be saved until the connection is back.'
const OUT_WHY = 'You are not in this team any more. Nothing can be saved here.'

/**
 * A button that saves, greyed while offline, signed out in front of the server or out of the page's
 * team: `aria-disabled` rather than `disabled`, so hovering it still says why, and its press does
 * nothing. Spread `props` on the button, wrap its handler in `gate`, and give it `aria-disabled:`
 * styles.
 */
export function useSaveGate() {
  const isOnline = useOnline()
  const ended = useAccessEndedWhy()
  const isOut = useOutOfTeam() !== null
  const unreached = isOnline ? ended : OFFLINE_WHY
  const why = isOut ? OUT_WHY : unreached
  const canSave = why === null
  return {
    /** Whether the server can be asked. */
    online: unreached === null,
    /** Why it cannot. */
    unreached: unreached ?? undefined,
    props: canSave ? {} : { 'aria-disabled': true as const, title: why },
    gate:
      <A extends unknown[]>(run: (...args: A) => void) =>
      (...args: A) => {
        if (canSave) run(...args)
      },
  }
}
