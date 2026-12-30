import { resourceLook } from '@ctws/core'
import { isUnread } from '../../platform/http/gone'
import { PinLink } from '../webLinks/PinLink'
import type { ResourceResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useDocumentKeys } from '../../platform/keyboard/keyTable'
import { Block, BlockFailed } from '../../platform/ui/Block'
import { Waiting } from '../../platform/ui/Waiting'
import { BUTTON, KEY } from '../../platform/ui/buttonStyles'
import { ExpandIcon, OpenLinkIcon, NewIcon } from '../../platform/ui/icons'
import { ProjectSquare, useEveryProject } from '../projects'
import { digitHandlers, PINNED_LINKS_SHOWN, WORKBENCH_KEYS } from '../projects/keys'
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
 * opens it; then a cell to pin another link.
 */
export function PinnedLinks({ tall }: { tall: boolean }) {
  const pinned = useQuery(pinnedEverywhereQuery())
  const projects = useEveryProject()
  const goOut = useGoOut()
  const all = pinned.data ?? []
  // As many as have a digit; "All N" shows the rest here.
  const [whole, setWhole] = useState(false)
  const more = all.length > PINNED_LINKS_SHOWN
  const shown = whole ? all : all.slice(0, PINNED_LINKS_SHOWN)
  const place = useRef<HTMLDivElement>(null)
  // Either press takes its own button away: the focus goes to the block's name.
  const showAll = (next: boolean) => {
    flushSync(() => setWhole(next))
    const name = place.current?.querySelector('h2')
    name?.setAttribute('tabindex', '-1')
    name?.focus()
  }
  const open = (r: ResourceResponse) => {
    const project = projects.data?.find((p) => p.id === r.owner.id)
    goOut({
      url: r.url,
      name: webLinkName(r),
      from: { type: 'project', id: r.owner.id, title: project?.name ?? '', projectId: r.owner.id },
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
    <div ref={place} className="flex flex-col *:min-h-0 *:flex-1">
      <Block
        badge={badge}
        title="Pinned links"
        count={
          <>
            {more && <span className="mr-2 tabular-nums">{all.length}</span>}
            <span className="text-muted">Pinned on active projects</span>
          </>
        }
        // In the head, as the other widgets' "All N" is; this one opens the rest in place.
        actions={
          more && (
            <button
              type="button"
              onClick={() => showAll(!whole)}
              className={
                whole
                  ? BUTTON.inline
                  : 'mr-1.5 inline-flex items-center gap-1 text-meta text-muted hover:text-ink max-lg:tap'
              }
            >
              {whole ? 'Show fewer' : `All ${all.length}`}
              {!whole && <ExpandIcon size={12} aria-hidden="true" />}
            </button>
          )
        }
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
              whole && more ? 'auto-rows-[minmax(56px,auto)] overflow-y-auto' : 'auto-rows-fr'
            }`}
          >
            {shown.map((r, i) => {
              const project = projects.data?.find((p) => p.id === r.owner.id)
              const digit = i < PINNED_LINKS_SHOWN && (
                <span aria-hidden="true" className={KEY}>
                  {i + 1}
                </span>
              )
              const where = (
                <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
                  {project && <ProjectSquare project={project} />}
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
                        <span className="truncate font-medium">{webLinkName(r)}</span>
                        {where}
                      </>
                    ) : (
                      <>
                        <WebLinkIcon url={r.url} size={16} />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate font-medium">{webLinkName(r)}</span>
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
 * The last cell of the pinned links: pin a link in a project's head, at the first digit free there. It asks
 * in a small dialog: the address, a name if wanted, and the project to pin it on.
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
