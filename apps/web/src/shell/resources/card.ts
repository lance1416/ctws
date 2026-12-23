import { API_BASE, type ResourceResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useMe } from '../auth'
import { hostOf, resourceKeys, rowName, type ResourceOwner } from './api'

/** A link's card: the site over the title, with whichever pictures were kept. */
export type Card = { site: string; title: string; icon: string | null; picture: string | null }

const fileUrl = (id: string | null) => (id ? `${API_BASE}/files/${id}` : null)

/**
 * The card a resource shows, or null for a plain link: one still being fetched for the first
 * time, and one with nothing to show, look the same. A name of its own is the title.
 */
export function cardOf(r: ResourceResponse): Card | null {
  if (!r.preview) return null
  return {
    site: r.preview.siteName ?? hostOf(r.url),
    title: rowName(r),
    icon: fileUrl(r.preview.iconId),
    picture: fileUrl(r.preview.imageId),
  }
}

/** Whether this server fetches cards at all. */
export const useLinkCards = () => useMe().data?.linkCards ?? false

/** When a waiting card is looked for, in ms from its asking: the server gives one a few seconds. */
const LOOKS = [500, 1000, 2000, 4000, 8000, 16_000]

/** Reads the block again while a card in it is being fetched; then leaves it to the next visit. */
export function useWaitingCards(owner: ResourceOwner, rows: readonly ResourceResponse[]) {
  const qc = useQueryClient()
  const waiting = rows
    .filter((r) => r.previewState === 'pending')
    .map((r) => `${r.id} ${r.url}`)
    .join('\n')
  const { type, id } = owner
  useEffect(() => {
    if (waiting === '') return
    const looks = LOOKS.map((ms) =>
      setTimeout(() => void qc.invalidateQueries({ queryKey: resourceKeys.of({ type, id }) }), ms),
    )
    return () => looks.forEach(clearTimeout)
  }, [qc, type, id, waiting])
}
