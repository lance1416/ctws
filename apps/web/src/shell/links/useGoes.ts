import { api, type DeletionCounts, type ObjectType } from '@ctws/contracts'
import { queryOptions, type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { call } from '../../platform/http/api'
import { type Endpoint, linkKeys } from './api'

/** The counts of what a delete takes, or `uncounted` when they could not be had. */
export type Goes = DeletionCounts | 'uncounted'

const goesQuery = (of: Endpoint) =>
  queryOptions({
    queryKey: [...linkKeys.of(of, []), 'goes'],
    queryFn: async ({ signal }) =>
      (await call(api.relations.of, { query: { ...of, goes: 'true' } }, { signal })).goes!,
  })

export async function goesWith(qc: QueryClient, of: Endpoint): Promise<Goes> {
  try {
    // Never from the cache: a reminder or a saved link added since is not to be left out.
    return await qc.fetchQuery({ ...goesQuery(of), staleTime: 0 })
  } catch {
    return 'uncounted'
  }
}

const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const listed = (parts: readonly string[]) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`

/**
 * The sentence of a delete question that names what else goes, in true numbers and with none that
 * is nought; '' when nothing does.
 */
export function goesWords(
  goes: Goes,
  {
    whose = 'Its',
    roles = 0,
    on,
  }: {
    whose?: 'Its' | 'Their'
    roles?: number
    /** Where the things are, when they are not all on the one deleted: "it and its tasks". */
    on?: string
  } = {},
): string {
  if (goes === 'uncounted') return ` ${whose} web links, reminder and connections go too.`
  const { savedLinks, reminders, connections, connectionsWithWhy } = goes
  const parts = [
    savedLinks > 0 ? counted(savedLinks, 'web link') : '',
    reminders > 0 ? counted(reminders, 'reminder') : '',
    connections > 0
      ? // A page counts those its own fields make as well.
        counted(connections, 'connection you added', 'connections you added') +
        (connectionsWithWhy > 0 ? ` (${connectionsWithWhy} with a reason)` : '')
      : '',
    roles > 0 ? counted(roles, 'job') : '',
  ].filter(Boolean)
  if (parts.length === 0) return ''
  const total = savedLinks + reminders + connections + roles
  const verb = total === 1 ? 'goes' : 'go'
  return on ? ` ${listed(parts)} on ${on} ${verb} too.` : ` ${whose} ${listed(parts)} ${verb}.`
}

/**
 * The sentence of a delete question that says what goes on naming the one deleted; '' when nothing
 * does.
 */
export function namedWords(goes: Goes, whose: 'Its' | 'Their'): string {
  if (goes === 'uncounted') return ` ${whose} name stays on messages and on meetings already held.`
  const { meetings, messages } = goes
  const written = messages > 0 ? ` ${whose} name stays on ${counted(messages, 'message')}.` : ''
  const met =
    meetings > 0
      ? ` In ${counted(meetings, 'meeting')}, ${whose.toLowerCase()} name stays on the dates already held and goes from those to come.`
      : ''
  return written + met
}

/** The same for a question in place: asked when it opens, null until counted. */
export function useGoes(type: ObjectType) {
  const qc = useQueryClient()
  const [goes, setGoes] = useState<Goes | null>(null)
  const ask = (id: string) => {
    setGoes(null)
    void goesWith(qc, { type, id }).then(setGoes)
  }
  return { ask, goes }
}
