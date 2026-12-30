import type { ProjectId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { KEY } from '../../platform/ui/buttonStyles'
import { isFirstRead } from '../../platform/http/gone'
import { useHoldsBelow } from '../../platform/ui/InOrder'
import {
  followable,
  freeDigit,
  pinnedOf,
  pinResource,
  resourceName,
  resourcesQuery,
} from '../resources/api'
import { ResourceAdd } from '../resources/ResourceAdd'
import { useGoOut } from '../resources/away'
import { ResourceIcon } from '../resources/ResourceIcon'

/**
 * The pinned resources under a project's head: each a chip with its service
 * and the digit that opens it, then a "+" to pin another. With none pinned, an offer to pin one,
 * or nothing where `offer` is off.
 */
export function PinnedResources({
  projectId,
  name,
  offer = true,
}: {
  projectId: ProjectId
  name: string
  offer?: boolean
}) {
  const owner = { type: 'project', id: projectId } as const
  const all = useQuery(resourcesQuery(owner))
  // How many lines they take is not known before.
  useHoldsBelow(isFirstRead(all))
  const goOut = useGoOut()
  const pinned = pinnedOf(all.data ?? [])
  if (!offer && pinned.length === 0) return null
  const chip = (r: (typeof pinned)[number]) => (
    <a
      key={r.id}
      href={followable(r.url)}
      target="_blank"
      rel="noreferrer noopener"
      data-pinned={r.pinnedRank}
      onClick={() =>
        goOut({
          url: r.url,
          name: resourceName(r),
          from: { type: 'project', id: projectId, title: name, projectId },
        })
      }
      title={resourceName(r)}
      className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-control border border-line bg-panel px-2.5 text-meta font-medium text-ink hover:border-line-strong max-lg:tap max-lg:text-ui"
    >
      <ResourceIcon url={r.url} />
      <span className="truncate">{resourceName(r)}</span>
      {/* A phone has no digit keys. */}
      <span aria-hidden="true" className={`${KEY} max-lg:hidden`}>
        {r.pinnedRank}
      </span>
    </a>
  )
  return (
    // A line's height while the pins are read, so nothing moves when they come.
    <div data-pinned-resources className="relative flex min-h-7 flex-wrap items-center gap-2">
      {pinned.slice(0, -1).map(chip)}
      {/* The "+" goes with the last to the next line, never alone. */}
      <span className="flex max-w-full items-center gap-2">
        {pinned.slice(-1).map(chip)}
        {all.data && (
          <ResourceAdd
            owner={owner}
            first={pinned.length === 0}
            unavailable={
              freeDigit(all.data) === null ? 'Nine are pinned, one for each digit' : null
            }
            write={(resource) => pinResource(owner, resource, freeDigit(all.data) ?? 9)}
          />
        )}
      </span>
    </div>
  )
}
