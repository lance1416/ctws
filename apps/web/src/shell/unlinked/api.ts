import { api, type LinkCandidate, type UnlinkedPlaceBody } from '@ctws/contracts'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { call } from '../../platform/http/api'

/** What is looked for by its name. */
export type Named = { type: 'person' | 'project' | 'organisation'; id: string }
export type Place = Omit<UnlinkedPlaceBody, 'source'> & { source: LinkCandidate }

export const unlinkedKeys = { all: ['unlinked'] as const }

/** Where `of` is named without an @: the first of them, or `all`. */
export const unlinkedQuery = (of: Named, all: boolean) =>
  queryOptions({
    queryKey: [...unlinkedKeys.all, of.type, of.id, all] as const,
    queryFn: ({ signal }) =>
      call(api.unlinked.of, { params: of, query: all ? { all: 'true' } : {} }, { signal }),
    placeholderData: keepPreviousData,
  })

const bodyOf = ({ source, excerpt, start, end }: Place) => ({
  source: { type: source.type, id: source.id },
  excerpt,
  start,
  end,
})

export const linkPlace = (of: Named, place: Place) =>
  call(api.unlinked.link, { params: of, body: bodyOf(place) })
export const unlinkPlace = (of: Named, place: Place) =>
  call(api.unlinked.unlink, { params: of, body: bodyOf(place) })
export const letPlaceBe = (of: Named, place: Place) =>
  call(api.unlinked.dismiss, { params: of, body: bodyOf(place) })
