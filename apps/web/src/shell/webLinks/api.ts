import { resourceLook } from '@ctws/core'
import { api, type ResourceResponse } from '@ctws/contracts'
import { queryOptions } from '@tanstack/react-query'
import { call, type CallOptions, create } from '../../platform/http/api'

/** The thing a web link hangs on. */
export type WebLinkOwner = ResourceResponse['owner']

export const webLinkKeys = {
  all: ['webLinks'] as const,
  of: (owner: WebLinkOwner) => ['webLinks', owner.type, owner.id] as const,
  pinned: ['webLinks', 'pinned'] as const,
}

/**
 * A thing's web links, in the order they were put. Asked by its kind and id alone: a caller's
 * thing can carry its title too, which the server refuses.
 */
export const webLinksQuery = ({ type, id }: WebLinkOwner) =>
  queryOptions({
    queryKey: webLinkKeys.of({ type, id }),
    queryFn: async ({ signal }) =>
      (await call(api.resources.of, { query: { type, id } }, { signal })).resources,
  })

/** What the projects still worked on pin in their heads: the pinned links. */
export const pinnedEverywhereQuery = () =>
  queryOptions({
    queryKey: webLinkKeys.pinned,
    queryFn: async ({ signal }) => (await call(api.resources.pinned, {}, { signal })).resources,
  })

/**
 * The address to follow, only when it is http(s). The server takes no other, but a row older than
 * that rule is never handed to a link or `window.open` as, say, `javascript:`.
 */
export const followable = (url: string): string | undefined =>
  /^https?:\/\//i.test(url) ? url : undefined

/** What a web link is called: its own name, else what its address says it is. */
export const webLinkName = (r: Pick<ResourceResponse, 'name' | 'url'>) =>
  r.name ?? resourceLook(r.url).label

/** A project's pinned web links, by their digit. */
export const pinnedOf = (all: readonly ResourceResponse[]): ResourceResponse[] =>
  all.filter((r) => r.pinnedRank !== null).sort((a, b) => (a.pinnedRank ?? 0) - (b.pinnedRank ?? 0))

/** The first digit, 1 to 9, that no web link of the project holds; null once all nine are. */
export function freeDigit(all: readonly ResourceResponse[]): number | null {
  for (let digit = 1; digit <= 9; digit++)
    if (!all.some((r) => r.pinnedRank === digit)) return digit
  return null
}

/** Hangs an address on the owner; one it already has is that one, `existing`. */
export const addWebLink = (
  owner: WebLinkOwner,
  webLink: { url: string; name: string | null },
  how?: CallOptions,
) => create(api.resources.create, { body: { owner, ...webLink } }, how)

/** Hangs an address on the owner, then pins it at `digit`. */
export async function pinWebLink(
  owner: WebLinkOwner,
  webLink: { url: string; name: string | null },
  digit: number,
  how?: CallOptions,
): Promise<ResourceResponse> {
  const made = await addWebLink(owner, webLink, how)
  return call(
    api.resources.update,
    { params: { id: made.data.id }, body: { pinnedRank: digit } },
    how,
  )
}

/** Hangs an address on a project and pins it at the first digit free there; null when none is. */
export async function pinOnProject(
  projectId: WebLinkOwner['id'],
  webLink: { url: string; name: string | null },
  how?: CallOptions,
): Promise<ResourceResponse | null> {
  const owner = { type: 'project', id: projectId } as const
  const theirs = (await call(api.resources.of, { query: owner }, how)).resources
  const digit = freeDigit(theirs)
  return digit === null ? null : pinWebLink(owner, webLink, digit, how)
}

/** A web link's address or name changed, or its pin. */
export const updateWebLink = (
  id: ResourceResponse['id'],
  body: { url?: string; name?: string | null; pinnedRank?: number | null },
) => call(api.resources.update, { params: { id }, body })

/** Puts a web link just before `beforeId`, or just after `afterId`, among its owner's. */
export const moveWebLink = (
  id: ResourceResponse['id'],
  to: { beforeId: ResourceResponse['id'] } | { afterId: ResourceResponse['id'] },
) => call(api.resources.update, { params: { id }, body: to })

/** Asks for a web link's card to be fetched again, from the page it points at. */
export const refreshPreview = (id: ResourceResponse['id']) =>
  call(api.resources.refreshPreview, { params: { id } })

/** Takes the web link off its owner; the page it points at is not touched. */
export const removeWebLink = (id: ResourceResponse['id']) =>
  call(api.resources.remove, { params: { id } })

/**
 * Where an address points, as a row says it under its name: the host and the path, without the
 * scheme, a leading "www.", the query or a last slash. "github.com/acme/atlas".
 */
export function hostPath(url: string): string {
  try {
    const u = new URL(url)
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')
    return `${u.host.replace(/^www\./, '')}${decodeURI(path)}`
  } catch {
    return url
  }
}

/** The host alone, without a leading "www.": what a card calls a site that gave no name. */
export const hostOf = (url: string): string => hostPath(url).split('/')[0]!

/**
 * What a row of the Web links block is called: its own name, else its page's title, else where it
 * points.
 */
export const rowName = (r: Pick<ResourceResponse, 'name' | 'url' | 'preview'>) =>
  r.name ?? r.preview?.title ?? hostPath(r.url)
