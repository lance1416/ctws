import type { ResourceResponse } from '@ctws/contracts'
import { useSortable } from '@dnd-kit/sortable'
import { useState, type ReactNode } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useAccessTurn } from '../../platform/http/access'
import { useSaveGate } from '../../platform/http/online'
import { keyLabel } from '../../platform/keyboard/keys'
import { ICON_BUTTON, KEY } from '../../platform/ui/buttonStyles'
import { Grip } from '../../platform/ui/Grip'
import {
  EditIcon,
  WebAddressIcon,
  MoreIcon,
  MoveDownIcon,
  MoveUpIcon,
  OpenLinkIcon,
  PinIcon,
  DeleteIcon,
  RetryIcon,
  UnpinIcon,
} from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { followable, hostPath, rowName } from './api'
import { cardOf, type Card } from './card'
import { WebLinkIcon } from './WebLinkIcon'

const GREYED = 'data-[disabled]:opacity-50'

/** The end of a row's words, faded out while its buttons show: Pin and "…", or "…" alone. */
const FADES_FOR_TWO =
  'lg:group-focus-within:[mask-image:linear-gradient(to_left,transparent_5.5rem,black_6.5rem)] lg:group-hover:[mask-image:linear-gradient(to_left,transparent_5.5rem,black_6.5rem)] lg:group-has-data-[state=open]:[mask-image:linear-gradient(to_left,transparent_5.5rem,black_6.5rem)]'
/** The same on a card, where the block is narrow. */
const CARD_FADES_FOR_TWO =
  'lg:@max-[360px]:group-focus-within:[mask-image:linear-gradient(to_left,transparent_5.5rem,black_6.5rem)] lg:@max-[360px]:group-hover:[mask-image:linear-gradient(to_left,transparent_5.5rem,black_6.5rem)] lg:@max-[360px]:group-has-data-[state=open]:[mask-image:linear-gradient(to_left,transparent_5.5rem,black_6.5rem)]'
const FADES_FOR_ONE =
  'lg:group-focus-within:[mask-image:linear-gradient(to_left,transparent_1.75rem,black_2.75rem)] lg:group-hover:[mask-image:linear-gradient(to_left,transparent_1.75rem,black_2.75rem)] lg:group-has-data-[state=open]:[mask-image:linear-gradient(to_left,transparent_1.75rem,black_2.75rem)]'
const CARD_FADES_FOR_ONE =
  'lg:@max-[360px]:group-focus-within:[mask-image:linear-gradient(to_left,transparent_1.75rem,black_2.75rem)] lg:@max-[360px]:group-hover:[mask-image:linear-gradient(to_left,transparent_1.75rem,black_2.75rem)] lg:@max-[360px]:group-has-data-[state=open]:[mask-image:linear-gradient(to_left,transparent_1.75rem,black_2.75rem)]'

const NINE = 'Nine are pinned, one for each digit'

/**
 * One web link: its card, or its service in a tile, its name, and where it points under it; a project's
 * pinned one shows its digit, an unpinned one offers Pin on hover. The grip and the "…" show on
 * hover or focus. The link itself takes the keys: Enter opens it, P pins it, Alt and an arrow
 * move it.
 */
export function WebLinkRow({
  webLink: r,
  hit = false,
  lifted = false,
  first,
  last,
  pins,
  pinFull,
  onFollow,
  onOpen,
  onPin,
  onEdit,
  onRefresh,
  onDelete,
  onStep,
}: {
  webLink: ResourceResponse
  /** It is the one an address just added already was. */
  hit?: boolean
  /** It is being dragged: its place shows as a dashed slot. */
  lifted?: boolean
  /** Its place, at an end of the list or both: it cannot move past it. */
  first: boolean
  last: boolean
  /** It belongs to a project, whose web links pin to its head. */
  pins: boolean
  /** All nine digits are taken. */
  pinFull: boolean
  onFollow: () => void
  onOpen: () => void
  onPin: () => void
  onEdit: () => void
  /** Null where links have no cards. */
  onRefresh: (() => void) | null
  onDelete: () => void
  onStep: (step: -1 | 1) => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition } =
    useSortable({ id: r.id })
  const name = rowName(r)
  const pinned = r.pinnedRank !== null
  const { online, unreached } = useSaveGate()
  // Offline, what saves is greyed in the menu and says why.
  const saves = { disabled: !online, title: unreached }
  // On a card, beside the site's name rather than half way down.
  const card = cardOf(r) !== null
  const top = card ? 'self-start' : ''
  // A plain row's words have its whole width: what shows on hover lies over their end, which fades
  // out under it, and nothing moves.
  const over = !card && !pinned
  const fades = pinned
    ? ''
    : card
      ? pins
        ? CARD_FADES_FOR_TWO
        : CARD_FADES_FOR_ONE
      : pins
        ? FADES_FOR_TWO
        : FADES_FOR_ONE
  return (
    <li
      ref={setNodeRef}
      data-web-link-row={r.id}
      {...(hit ? { 'data-hit': '' } : {})}
      style={{
        transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined,
        transition,
      }}
      className={`group relative flex min-h-15 items-center gap-2.5 py-2.5 pr-2 pl-5 has-[[data-web-link]:focus-visible]:outline-2 has-[[data-web-link]:focus-visible]:-outline-offset-2 has-[[data-web-link]:focus-visible]:outline-task ${
        lifted
          ? 'border border-dashed border-line-strong *:invisible'
          : `border-b border-line last:border-b-0 ${hit ? 'bg-warn-bg' : 'hover:bg-hover'}`
      }`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move ${name}`}
        className="absolute top-1/2 left-1 flex h-8 w-3 -translate-y-1/2 cursor-grab touch-none items-center justify-center text-muted opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 max-lg:hidden"
      >
        <Grip />
      </button>
      <a
        href={followable(r.url)}
        target="_blank"
        rel="noopener noreferrer"
        data-web-link
        onClick={onFollow}
        onKeyDown={(e) => {
          if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault()
            onStep(e.key === 'ArrowUp' ? -1 : 1)
            // The row is put in its new place; the link keeps its focus there.
            const link = e.currentTarget
            requestAnimationFrame(() => link.focus())
            return
          }
          if (pins && !e.altKey && !e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'p') {
            e.preventDefault()
            e.stopPropagation()
            if (pinned || !pinFull) onPin()
          }
        }}
        className={`flex min-w-0 flex-1 items-center gap-2.5 focus-visible:outline-none ${fades}`}
      >
        <WebLinkFace webLink={r} />
      </a>
      {pins && pinned && (
        <span
          role="img"
          aria-label={`Pinned to the header, key ${r.pinnedRank}`}
          title={`Pinned to the header. Press ${r.pinnedRank} on the project to open it.`}
          className={`flex shrink-0 items-center gap-1.5 text-muted ${top}`}
        >
          <PinIcon size={14} aria-hidden="true" />
          <span aria-hidden="true" className={`${KEY} max-lg:hidden`}>
            {r.pinnedRank}
          </span>
        </span>
      )}
      <span
        className={
          over
            ? 'flex items-center gap-2.5 lg:absolute lg:top-1/2 lg:right-2 lg:-translate-y-1/2'
            : // A card's too, where the block is narrow, under its pin: its words keep the room.
              'contents lg:@max-[360px]:absolute lg:@max-[360px]:right-2 lg:@max-[360px]:bottom-1 lg:@max-[360px]:flex lg:@max-[360px]:items-center'
        }
      >
        {pins && !pinned && (
          <button
            type="button"
            onClick={onPin}
            disabled={pinFull}
            aria-label={`Pin ${name} to the header`}
            title={pinFull ? NINE : `Pin ${name} to the header`}
            className={`flex h-7 shrink-0 items-center gap-1 rounded-control px-1.5 text-meta text-muted opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-band hover:text-ink focus-visible:opacity-100 disabled:opacity-0 max-lg:hidden ${top}`}
          >
            <PinIcon size={14} aria-hidden="true" />
            Pin
          </button>
        )}
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger
            aria-label={`More for ${name}`}
            title="More"
            className={`${ICON_BUTTON} opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 max-lg:opacity-100`}
          >
            <MoreIcon size={16} aria-hidden="true" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <MenuContent align="end" sideOffset={4} className={`${MENU_SURFACE} min-w-56`}>
              <DropdownMenu.Item onSelect={onOpen} className={MENU_ITEM}>
                <OpenLinkIcon size={14} aria-hidden="true" className="text-muted" />
                <span className="flex-1">Open website</span>
                <kbd className={`${KEY} max-lg:hidden`}>Enter</kbd>
              </DropdownMenu.Item>
              {pins && (
                <DropdownMenu.Item
                  onSelect={onPin}
                  {...saves}
                  disabled={!online || (!pinned && pinFull)}
                  className={`${MENU_ITEM} ${GREYED}`}
                >
                  {pinned ? (
                    <UnpinIcon size={14} aria-hidden="true" className="text-muted" />
                  ) : (
                    <PinIcon size={14} aria-hidden="true" className="text-muted" />
                  )}
                  <span className="flex-1">
                    {pinned ? 'Unpin from the header' : 'Pin to the header'}
                  </span>
                  <kbd className={`${KEY} max-lg:hidden`}>P</kbd>
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item {...saves} onSelect={onEdit} className={`${MENU_ITEM} ${GREYED}`}>
                <EditIcon size={14} aria-hidden="true" className="text-muted" />
                Edit
              </DropdownMenu.Item>
              <DropdownMenu.Item
                {...saves}
                disabled={!online || first}
                onSelect={() => onStep(-1)}
                className={`${MENU_ITEM} ${GREYED}`}
              >
                <MoveUpIcon size={14} aria-hidden="true" className="text-muted" />
                <span className="flex-1">Move up</span>
                <kbd className={`${KEY} max-lg:hidden`}>{keyLabel('Alt+↑')}</kbd>
              </DropdownMenu.Item>
              <DropdownMenu.Item
                {...saves}
                disabled={!online || last}
                onSelect={() => onStep(1)}
                className={`${MENU_ITEM} ${GREYED}`}
              >
                <MoveDownIcon size={14} aria-hidden="true" className="text-muted" />
                <span className="flex-1">Move down</span>
                <kbd className={`${KEY} max-lg:hidden`}>{keyLabel('Alt+↓')}</kbd>
              </DropdownMenu.Item>
              {onRefresh && (
                <DropdownMenu.Item
                  {...saves}
                  onSelect={onRefresh}
                  className={`${MENU_ITEM} ${GREYED}`}
                >
                  <RetryIcon size={14} aria-hidden="true" className="text-muted" />
                  Refresh preview
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item
                {...saves}
                onSelect={onDelete}
                className={`${MENU_ITEM.replace('text-ink', 'text-stop-t')} ${GREYED}`}
              >
                <DeleteIcon size={14} aria-hidden="true" />
                Delete
              </DropdownMenu.Item>
            </MenuContent>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </span>
    </li>
  )
}

/** A web link as a row shows it: its card, or its service in a tile, its name, where it points. */
function WebLinkFace({ webLink: r }: { webLink: ResourceResponse }) {
  const card = cardOf(r)
  if (card) return <CardFace card={card} />
  return (
    <>
      <span className="grid size-7 shrink-0 place-items-center rounded-control bg-band">
        <WebLinkIcon url={r.url} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span title={rowName(r)} className="truncate text-ui text-ink">
          {rowName(r)}
        </span>
        <span title={hostPath(r.url)} className="truncate text-meta text-muted">
          {hostPath(r.url)}
        </span>
      </span>
    </>
  )
}

/**
 * A link's card: the site's icon and name, the page's title on two lines at most, its picture at
 * the end where the block is wide enough. A picture that does not load is as if there were none.
 */
function CardFace({ card }: { card: Card }) {
  return (
    <span data-card className="flex min-w-0 flex-1 items-start gap-3 @max-[360px]:gap-2.5">
      <span className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
          <Picture
            key={card.icon}
            src={card.icon}
            className="size-4 shrink-0 rounded-small object-contain outline-1 -outline-offset-1 outline-[light-dark(transparent,#ffffff33)]"
            otherwise={
              <span className="grid size-4 shrink-0 place-items-center">
                <WebAddressIcon size={12} aria-hidden="true" />
              </span>
            }
          />
          <span title={card.site} className="truncate">
            {card.site}
          </span>
        </span>
        <span title={card.title} className="line-clamp-2 text-ui wrap-anywhere text-ink">
          {card.title}
        </span>
      </span>
      <Picture
        key={card.picture}
        src={card.picture}
        className="h-16 w-28 shrink-0 rounded-control object-cover outline-1 -outline-offset-1 outline-line @max-[360px]:h-10 @max-[360px]:w-16"
      />
    </span>
  )
}

function Picture({
  src,
  className,
  otherwise = null,
}: {
  src: string | null
  className: string
  otherwise?: ReactNode
}) {
  // Signed in again in front of the server, one that failed is tried again.
  const turn = useAccessTurn()
  const [failed, setFailed] = useState<number | null>(null)
  if (!src || failed === turn) return otherwise
  return (
    <img src={src} alt="" draggable={false} onError={() => setFailed(turn)} className={className} />
  )
}

/** The row in the drag's hand: lifted off the list, a little turned. */
export function LiftedWebLink({ webLink: r }: { webLink: ResourceResponse }) {
  return (
    <div className="flex min-h-15 -rotate-1 items-center gap-2.5 rounded-control bg-float py-2.5 pr-3 pl-5 shadow-float">
      <WebLinkFace webLink={r} />
      <span aria-hidden="true" className="flex-1" />
      {r.pinnedRank !== null && (
        <span className="flex shrink-0 items-center gap-1.5 text-muted">
          <PinIcon size={14} aria-hidden="true" />
          <span className={KEY}>{r.pinnedRank}</span>
        </span>
      )}
    </div>
  )
}
