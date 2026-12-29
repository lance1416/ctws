import type { ObjectType } from '@ctws/contracts'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { linksQuery, type Endpoint } from './api'

/** What goes with a thing's hand links, for its delete question; '' when it has none. */
export function linksLostWords(links: readonly { note: string | null }[], whose: string): string {
  const n = links.length
  const why = links.filter((l) => l.note !== null).length
  if (n === 0) return ''
  const go = n === 1 ? ` ${whose} 1 link goes` : ` ${whose} ${n} links go`
  if (why === 0) return `${go}.`
  if (why < n) return `${go}, ${why} with a line of why.`
  return n === 1 ? `${go}, with its line of why.` : `${go}, with their lines of why.`
}

/** The same, read as the question opens. A count that cannot be read still says that they go. */
export async function linksLost(qc: QueryClient, of: Endpoint, whose = 'Its'): Promise<string> {
  try {
    const groups = await qc.fetchQuery({ ...linksQuery(of), staleTime: 0 })
    // A mention is its text's: it goes or stays with the text.
    const byHand = groups.flatMap((g) => g.items).filter((i) => i.origin === 'manual')
    return linksLostWords(byHand, whose)
  } catch {
    return ` ${whose} links go, with their lines of why.`
  }
}

/** For a question of its own: `ask` as it opens, `lost` null until that is known. */
export function useLinksLost(type: ObjectType, whose?: string) {
  const qc = useQueryClient()
  const [lost, setLost] = useState<string | null>(null)
  const ask = (id: string) => {
    setLost(null)
    void linksLost(qc, { type, id }, whose).then(setLost)
  }
  return { ask, lost }
}
