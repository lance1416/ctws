import { resourceLook } from '@ctws/core'
import { space } from '../../platform/http/space'
import { isUnread } from '../../platform/http/gone'
import { PinLink } from '../webLinks/PinLink'
import type { ResourceResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useDocumentKeys } from '../../platform/keyboard/keyTable'
import { Block, BlockFailed } from '../../platform/ui/Block'
import { Waiting } from '../../platform/ui/Waiting'
import { BUTTON, KEY } from '../../platform/ui/buttonStyles'
import { useAllHere } from '../../platform/ui/useAllHere'
import { OpenLinkIcon, NewIcon } from '../../platform/ui/icons'
import { useMe } from '../auth'
import { ProjectSquare, useEveryProject } from '../projects'
import { digitHandlers, PINNED_LINKS_SHOWN, WORKBENCH_KEYS } from '../projects/keys'
import { TeamTag } from '../teams/TeamMark'
import { followable, pinnedEverywhereQuery, webLinkName } from '../webLinks/api'
import { useGoOut } from '../webLinks/away'
import { WebLinkIcon } from '../webLinks/WebLinkIcon'

/** Where a web link is from, under its name: the service's word, GitHub, or the site. */
function sourceOf(r: ResourceResponse): string {
  const look = resourceLook(r.url)
  return r.name === null || look.service.startsWith('github') ? look.source : look.label
}

/**
 * The pinned links: what the projects still worked on pin in their heads, each with the digit that
 * opens it; then a cell to pin another link. In a team, the links for everybody in it come first:
 * those of its Inbox.
 */
export function PinnedLinks({ tall }: { tall: boolean }) {
  const pinned = useQuery(pinnedEverywhereQuery())
  const projects = useEveryProject()
  const team = useMe().data?.teams.find((t) => t.id === space.team)
  const goOut = useGoOut()
  const all = pinned.data ?? []
  // As many as have a digit; "All N" shows the rest here.
  const { whole, place, button } = useAllHere(all.length)
  const more = all.length > PINNED_LINKS_SHOWN
  const shown = whole ? all : all.slice(0, PINNED_LINKS_SHOWN)
  const open = (r: ResourceResponse) => {
    const project = projects.data?.find((p) => p.id === r.owner.id)
    const ofTeam = team && project?.isInbox
    goOut({
      url: r.url,
      name: webLinkName(r),
      from: {
        type: 'project',
        id: r.owner.id,
        title: (ofTeam ? team.name : project?.name) ?? '',
        projectId: ofTeam ? null : r.owner.id,
      },
    })
  }
  useDocumentKeys(WORKBENCH_KEYS, {
    ...digitHandlers((digit) => {
      const r = digit <= PINNED_LINKS_SHOWN ? shown[digit - 1] : undefined
      const url = followable(r?.url ?? '')
      if (!r || !url) return
      open(r)
      window.open(url, '_blank', 'noopener,noreferrer')
    }),
  })
  const badge = { icon: OpenLinkIcon, tint: 'bg-hover text-muted' }
  return (
    <div
      ref={place}
      className={`flex flex-col *:min-h-0 *:flex-1 ${space.team ? '@container' : ''}`}
    >
      <Block
        badge={badge}
        title="Pinned links"
        count={
          <>
            {more && <span className="mr-2 tabular-nums">{all.length}</span>}
            <span className="text-muted">
              {space.team ? 'From the team and its active projects' : 'Pinned on active projects'}
            </span>
          </>
        }
        // In the head, as the other widgets' "All N" is; this one opens the rest in place.
        actions={more && button}
      >
        {isUnread(pinned) ? (
          <BlockFailed what="pinned links" onRetry={() => void pinned.refetch()} />
        ) : pinned.data === undefined ? (
          // How many cards, and so their shape, waits on the pins: one bar till they come.
          <div className="p-3">
            <Waiting />
          </div>
        ) : all.length === 0 ? (
          <div className="flex flex-col items-start gap-2.5 px-4 py-3">
            <p className="text-ui text-muted">No links pinned.</p>
            <PinALink className={`${BUTTON.small} self-start`} />
          </div>
        ) : (
          <ul
            className={`grid min-h-0 flex-1 grid-cols-4 gap-2 p-3 max-sm:grid-cols-2 ${
              space.team ? 'content-start @min-[60rem]:grid-cols-6' : ''
            } ${
              whole && more
                ? 'auto-rows-[minmax(56px,auto)] overflow-y-auto'
                : space.team
                  ? 'auto-rows-[minmax(56px,auto)]'
                  : 'auto-rows-fr'
            }`}
          >
            {shown.map((r, i) => {
              const project = projects.data?.find((p) => p.id === r.owner.id)
              const digit = i < PINNED_LINKS_SHOWN && (
                // A phone has no digit keys, and beside the team's label no room for the digit.
                <span aria-hidden="true" className={`${KEY} ${space.team ? 'max-sm:hidden' : ''}`}>
                  {i + 1}
                </span>
              )
              const where = (
                <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
                  {team && project?.isInbox ? (
                    <span className="shrink-0">
                      <TeamTag team={{ name: 'Team', color: team.color }} />
                    </span>
                  ) : (
                    project && <ProjectSquare project={project} />
                  )}
                  <span className="truncate">{sourceOf(r)}</span>
                </span>
              )
              return (
                <li key={r.id} className="flex min-h-0 min-w-0">
                  <a
                    href={followable(r.url)}
                    target="_blank"
                    rel="noreferrer noopener"
                    data-pinned-link={i + 1}
                    onClick={() => open(r)}
                    className={`flex min-w-0 flex-1 rounded-container border border-line text-ui text-ink hover:border-line-strong hover:bg-hover ${
                      tall ? 'flex-col gap-2 p-3' : 'items-center gap-2.5 px-2.5 py-2'
                    }`}
                  >
                    {tall ? (
                      <>
                        <span className="flex items-center justify-between">
                          <WebLinkIcon url={r.url} size={16} />
                          {digit}
                        </span>
                        <span data-link-name className="truncate font-medium">
                          {webLinkName(r)}
                        </span>
                        {where}
                      </>
                    ) : (
                      <>
                        <WebLinkIcon url={r.url} size={16} />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span data-link-name className="truncate font-medium">
                            {webLinkName(r)}
                          </span>
                          {where}
                        </span>
                        {digit}
                      </>
                    )}
                  </a>
                </li>
              )
            })}
            <li className="flex min-h-0 min-w-0">
              <PinALink className="flex flex-1 items-center justify-center gap-1.5 rounded-container border border-dashed border-line text-meta text-muted hover:border-line-strong hover:text-ink max-lg:tap" />
            </li>
          </ul>
        )}
      </Block>
    </div>
  )
}

/**
 * The last cell of the pinned links: pin a link in a project's head, at the first digit free there,
 * or for a whole team. It asks in a small dialog: the address, a name if wanted, and where to pin it.
 */
function PinALink({ className }: { className: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <NewIcon size={14} aria-hidden="true" />
        Pin a link
      </button>
      {open && <PinLink onClose={() => setOpen(false)} pick />}
    </>
  )
}
