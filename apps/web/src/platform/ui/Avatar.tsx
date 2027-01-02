import { API_BASE } from '@ctws/contracts'
import { useState } from 'react'
import { useAccessTurn } from '../http/access'
import { KIND_ICON } from './icons'

type Size = 16 | 20 | 24 | 28 | 32 | 40 | 56 | 72

const BOX: Record<Size, string> = {
  16: 'size-4 text-initials',
  20: 'size-5 text-initials',
  24: 'size-6 text-initials',
  28: 'size-7 text-initials',
  32: 'size-8 text-initials',
  40: 'size-10 text-ui font-medium',
  56: 'size-14 text-subject',
  72: 'size-18 text-title',
}

/** Where a photo is read: its id is new each time it changes, so it is cached for good. */
const photoUrl = (avatarId: string) => `${API_BASE}/avatars/${avatarId}`

/**
 * The photo to draw: none once that photo has failed to load, so the store not answering shows
 * the initials. A new photo has a new id, and is tried.
 */
export const photoToShow = (photo: string | null, failed: string | null): string | null =>
  photo !== null && photo !== failed ? photo : null

/**
 * A person's photo; without one, their initials, or the person icon when there is no name yet.
 * Initials are legible from 24px; below it the letters shrink with the circle.
 */
export function Avatar({
  initials,
  photo = null,
  size = 24,
}: {
  initials: string | null
  /** The photo's id, when there is one. */
  photo?: string | null
  size?: Size
}) {
  // Signed in again in front of the server, one that failed is tried again.
  const turn = useAccessTurn()
  const [failed, setFailed] = useState<{ photo: string; turn: number } | null>(null)
  const shown = photoToShow(photo, failed?.turn === turn ? failed.photo : null)
  const box = `inline-grid shrink-0 place-items-center overflow-hidden rounded-full ${BOX[size]}`
  if (shown)
    return (
      <img
        src={photoUrl(shown)}
        // It gives way to the initials; its empty alt keeps a broken-image mark from showing first.
        onError={() => setFailed({ photo: shown, turn })}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        draggable={false}
        className={`${box} bg-hover object-cover`}
      />
    )
  return (
    <span aria-hidden="true" className={`${box} bg-person-bg text-person-t`}>
      {initials === null ? (
        <KIND_ICON.person size={size >= 40 ? size / 2 - 4 : Math.min(14, size - 6)} />
      ) : size < 24 ? (
        // Below 24 the letters are drawn smaller with the circle, from the same type step.
        <span className={size === 16 ? 'scale-60' : 'scale-75'}>{initials}</span>
      ) : (
        initials
      )}
    </span>
  )
}
