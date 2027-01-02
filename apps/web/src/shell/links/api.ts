import { api, type ObjectType, type WorkspaceId } from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import { call } from '../../platform/http/api'
import { keyIn } from '../../platform/http/space'

export type Endpoint = { type: ObjectType; id: string }

/** The shell's relation keys. Every one starts with `'links'`, so `all` reaches each of them. */
export const linkKeys = {
  all: ['links'] as const,
  of: (of: Endpoint, types: Kinds) => ['links', of.type, of.id, types?.join(',') ?? 'all'] as const,
  candidates: (of: Endpoint | null, q: string, kinds = '') =>
    ['links', 'candidates', of?.type ?? '', of?.id ?? '', q, kinds] as const,
}

/** The kinds of thing at the far end to list; every kind when undefined. */
type Kinds = readonly ObjectType[] | undefined

export const linksQuery = (of: Endpoint, types?: Kinds) =>
  queryOptions({
    queryKey: linkKeys.of(of, types),
    queryFn: async ({ signal }) =>
      (await call(api.relations.of, { query: { ...of, types: types?.join(',') } }, { signal }))
        .groups,
  })

/**
 * Things by name: what `of` could be related to, or, with no `of`, search's answer for `kinds`
 * (the kinds no module searches more closely). Of `team`, for a form that goes there.
 */
export const candidatesQuery = (
  of: Endpoint | null,
  q: string,
  kinds?: readonly ObjectType[],
  team: WorkspaceId | null = null,
) =>
  queryOptions({
    queryKey: keyIn(team, linkKeys.candidates(of, q, kinds?.join(','))),
    queryFn: async ({ signal }) =>
      (
        await call(
          api.links.candidates,
          {
            query: {
              view: 'candidates',
              ...(of ?? {}),
              ...(q ? { q } : {}),
              ...(kinds ? { kinds: kinds.join(',') } : {}),
            },
          },
          { signal, workspace: team ?? undefined },
        )
      ).candidates,
  })
