import type { ProjectId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { KEY } from '../../platform/ui/buttonStyles'
import { isFirstRead } from '../../platform/http/gone'
import { useHoldsBelow } from '../../platform/ui/InOrder'
import {
  followable,
  freeDigit,
  pinnedOf,
  pinWebLink,
  webLinkName,
  webLinksQuery,
} from '../webLinks/api'
import { WebLinkAdd } from '../webLinks/WebLinkAdd'
import { useGoOut } from '../webLinks/away'
import { WebLinkIcon } from '../webLinks/WebLinkIcon'

/**
 * The pinned web links under a project's head: each a chip with its service
 * and the digit that opens it, then a "+" to pin another. With none pinned, an offer to pin one,
 * or nothing where `offer` is off.
 */
export function PinnedWebLinks({
  projectId,
  name,
  offer = true,
}: {
  projectId: ProjectId
  name: string
  offer?: boolean
}) {
  const owner = { type: 'project', id: projectId } as const
  const all = useQuery(webLinksQuery(owner))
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
          name: webLinkName(r),
          from: { type: 'project', id: projectId, title: name, projectId },
        })
      }
      title={webLinkName(r)}
      className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-control border border-line bg-panel px-2.5 text-meta font-medium text-ink hover:border-line-strong max-lg:tap max-lg:text-ui"
    >
      <WebLinkIcon url={r.url} />
      <span className="truncate">{webLinkName(r)}</span>
      {/* A phone has no digit keys. */}
      <span aria-hidden="true" className={`${KEY} max-lg:hidden`}>
        {r.pinnedRank}
      </span>
    </a>
  )
  return (
    // A line's height while the pins are read, so nothing moves when they come.
    <div data-pinned-web-links className="relative flex min-h-7 flex-wrap items-center gap-2">
      {pinned.slice(0, -1).map(chip)}
      {/* The "+" goes with the last to the next line, never alone. */}
      <span className="flex max-w-full items-center gap-2">
        {pinned.slice(-1).map(chip)}
        {all.data && (
          <WebLinkAdd
            owner={owner}
            first={pinned.length === 0}
            unavailable={
              freeDigit(all.data) === null ? 'Nine are pinned, one for each digit' : null
            }
            write={(webLink) => pinWebLink(owner, webLink, freeDigit(all.data) ?? 9)}
          />
        )}
      </span>
    </div>
  )
}
