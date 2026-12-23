import type { PersonId, ReadingItemResponse } from '@ctws/contracts'
import type { ReadingItemRow } from './queries'

export type Recommender = NonNullable<ReadingItemResponse['recommendedBy']>

/** `names` says who the recommenders are, read through the registry by the routes. */
export function toReadingItemResponse(
  r: ReadingItemRow,
  names: ReadonlyMap<PersonId, Recommender> = new Map(),
): ReadingItemResponse {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    url: r.url,
    author: r.author,
    status: r.status,
    planOn: r.planOn,
    projectId: r.projectId,
    projectName: r.projectName,
    recommendedBy: (r.recommendedBy !== null && names.get(r.recommendedBy)) || null,
    fetchedTitle: r.fetchedTitle,
    fetchedSummary: r.fetchedSummary,
    statusSince: r.statusSince.toISOString(),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}
