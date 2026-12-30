import { idFrom, projectId as projectIdSchema } from '@ctws/contracts'
import { connectionsQuery } from '../connections/api'
import type { PrefetchAt } from '../layout/page'
import { resourcesQuery } from '../resources/api'

/**
 * What a project's page reads, started as soon as the session is known: its rows, its resources and
 * what is connected to it, the queries the page makes.
 */
export function prefetchProject({ qc, params, registry }: PrefetchAt): void {
  const parsed = projectIdSchema.safeParse(params.id)
  if (!parsed.success) return
  const id = idFrom(projectIdSchema, parsed.data)
  registry.projectMain?.prefetch?.(qc, id)
  void qc.prefetchQuery(connectionsQuery({ type: 'project', id }))
  void qc.prefetchQuery(resourcesQuery({ type: 'project', id }))
}
