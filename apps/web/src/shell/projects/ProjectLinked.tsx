import type { ObjectType, ProjectId } from '@ctws/contracts'
import { useEveryProject } from './api'
import { useNavigate } from 'react-router-dom'
import { inColumns } from '../../platform/ui/columns'
import { useKindBlocks } from '../links/KindBlocks'
import { useRegistry, type Registry } from '../registry'

/** A project's blocks in order; a kind no module draws is left out. */
const ORDER: readonly ObjectType[] = [
  'meeting',
  'communication',
  'person',
  'organisation',
  'reading',
  'note',
]

/** The kinds of the project's blocks: those some module draws, in order. */
export const projectLinkKinds = (registry: Registry): ObjectType[] =>
  ORDER.filter((k) => registry.relations.some((r) => r.type === k))

/**
 * The project's blocks, a kind each. A block's + makes a new thing in the project, or links one
 * where its kind does not belong to a project. People and organisations are found first: the +
 * puts one already written down on the project, and the last row writes one new. The inbox asks for
 * nothing to be linked: it has the blocks that hold something, under its list.
 */
export function ProjectLinked({
  projectId,
  columns,
  beside,
}: {
  projectId: ProjectId
  columns: number
  beside: boolean
}) {
  const registry = useRegistry()
  const navigate = useNavigate()
  const kinds = projectLinkKinds(registry)
  // One hook per module that lists its own things: the registry's list is fixed.
  const owned = registry.projectThings.map((t) => ({ kind: t.kind, ...t.useThings(projectId) }))
  const project = useEveryProject().data?.find((p) => p.id === projectId)
  const name = project?.name
  const { blocks, full, picker } = useKindBlocks({
    of: { type: 'project', id: projectId },
    ...(name ? { ofName: name } : {}),
    resources: { title: name ?? '', projectId },
    kinds,
    owned,
    // A project's messages are the ones awaiting a reply.
    titles: { communication: 'Awaiting reply' },
    // A kind the project owns is made in it; another is linked to it.
    creatorFor: (kind) =>
      owned.some((o) => o.kind === kind)
        ? (registry.creates.find((c) => c.kind === kind) ?? null)
        : null,
    // An organisation is linked, not owned; its + can still write a new one down, on its own
    // form, filled with the words typed, which links it here and comes back.
    makesFor: (kind) => {
      const creator = registry.creates.find((c) => c.kind === kind)
      return kind === 'organisation' && typeof creator?.to === 'string'
        ? {
            label: 'New organisation',
            run: (name) => navigate(`${creator.to}?project=${projectId}`, { state: { name } }),
          }
        : undefined
    },
  })

  const nodes = project?.isInbox ? blocks.slice(0, full) : blocks
  return (
    <>
      {beside ? (
        inColumns(nodes, columns).map((column, i) => (
          <div key={i} data-project-side className="flex min-w-0 flex-col gap-3">
            {column}
          </div>
        ))
      ) : (
        // Two across by the page's own width: a panel open beside it takes from that.
        <div className="@container/under col-span-full min-w-0">
          <div
            data-project-under
            className="grid grid-cols-1 items-start gap-3 @min-[640px]/under:grid-cols-2"
          >
            {nodes}
          </div>
        </div>
      )}
      {/* The picker, mounted by the hook while a block's + links a thing. */}
      {picker}
    </>
  )
}
