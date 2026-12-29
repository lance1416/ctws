import { idFrom, projectId as projectIdSchema } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { BlockFailed } from '../../platform/ui/Block'
import { NarrowBlocks, NarrowHead } from '../inspector/narrow'
import { useNarrowKindBlocks } from '../inspector/kindBlocks'
import { useRegistry } from '../registry'
import { pinnedOf, resourcesQuery } from '../resources/api'
import { useEveryProject } from './api'
import { PinnedResources } from './PinnedResources'
import { ProjectSquare } from './ProjectSquare'
import { ReminderChip } from '../reminders'

/**
 * A project in the inspector: its top level, the whole tree a click on; then what modules list in
 * it.
 */
export function ProjectNarrow({ id }: { id: string }) {
  const projects = useEveryProject()
  const registry = useRegistry()
  const projectId = idFrom(projectIdSchema, id)
  const resources = useQuery(resourcesQuery({ type: 'project', id: projectId }))
  const owned = registry.projectThings.map((t) => ({ kind: t.kind, ...t.useThings(projectId) }))
  const blocks = useNarrowKindBlocks({
    of: { type: 'project', id },
    kinds: registry.projectThings.map((t) => t.kind),
    owned,
    fullPage: `/projects/${id}`,
  })
  const project = projects.data?.find((p) => p.id === id)
  if (projects.isSuccess && !project)
    return <p className="p-4 text-ui text-muted">This project is not here any more.</p>
  if (!project)
    return projects.unread ? <BlockFailed what="project" onRetry={projects.retry} /> : null
  const Tasks = registry.projectNarrow
  const pinned = pinnedOf(resources.data ?? [])
  return (
    <>
      <NarrowHead
        mark={<ProjectSquare project={project} size={28} />}
        title={project.name}
        tags={<ReminderChip thing={{ type: 'project', id: projectId, title: project.name }} />}
      />
      {pinned.length > 0 && (
        <section aria-label="Pinned" className="flex flex-col gap-2 border-t border-line px-4 py-3">
          <h3 className="text-ui font-medium text-ink">Pinned</h3>
          <PinnedResources projectId={projectId} name={project.name} />
        </section>
      )}
      {Tasks && <Tasks projectId={projectId} />}
      <NarrowBlocks blocks={blocks} />
    </>
  )
}
