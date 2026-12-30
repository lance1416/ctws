import { isUnread } from '../../platform/http/gone'
import { BlockFailed } from '../../platform/ui/Block'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { DisconnectIcon, KIND_ICON, NewIcon } from '../../platform/ui/icons'
import { Waiting } from '../../platform/ui/Waiting'
import { KIND_ON_TINT, KIND_TINT } from '../../platform/ui/kinds'
import { OpensBeside } from '../inspector/narrow'
import { useRegistry } from '../registry'
import { type Endpoint } from './api'
import { type Item, useConnected } from './useConnected'

/**
 * Related things as chips, a task's Connections: each its kind's icon and
 * name on its kind's tint, opening where it lives; one connected by hand has an × to undo it. Who is
 * connected is the point here, so the sentence that mentioned them stays in the timeline.
 */
export function ConnectedChips({ of }: { of: Endpoint }) {
  const { links, groups, disconnect, onAdd, picker } = useConnected(of)
  const items = groups.flatMap((group) => group.items)
  return (
    <section aria-labelledby="connected-head" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 id="connected-head" className="text-ui font-medium text-ink">
          Connections
        </h3>
        {links.data && items.length === 0 && <span className="text-meta text-muted">None yet</span>}
        <span aria-hidden="true" className="flex-1" />
        <button type="button" aria-label="Connect" onClick={onAdd} className={ICON_BUTTON}>
          <NewIcon size={16} aria-hidden="true" />
        </button>
      </div>
      {isUnread(links) ? (
        <BlockFailed what="connections" onRetry={() => void links.refetch()} />
      ) : links.isPending ? (
        <Waiting />
      ) : (
        items.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {items.map((item) => (
              <li key={item.relationId}>
                <ConnectedChip
                  item={item}
                  onDisconnect={
                    item.origin === 'manual' && !disconnect.isPending
                      ? () => disconnect.mutate(item.relationId)
                      : undefined
                  }
                />
              </li>
            ))}
          </ul>
        )
      )}
      {picker}
    </section>
  )
}

/** One connected thing as a chip; the × only on a relation made by hand. */
function ConnectedChip({
  item,
  onDisconnect,
}: {
  item: Item
  onDisconnect: (() => void) | undefined
}) {
  const where = useRegistry().relationFor(item.type)
  const Icon = KIND_ICON[item.type]
  return (
    <span
      data-connected={item.id}
      className={`group inline-flex h-5.5 max-w-full items-center rounded-control text-meta font-medium ${KIND_TINT[item.type]} ${KIND_ON_TINT[item.type]}`}
    >
      {/* In the inspector it takes the inspector's place, ‹ back to this; elsewhere it opens beside
          the page where its kind has a narrow page. */}
      <OpensBeside
        thing={{ type: item.type, id: item.id }}
        to={where.to(item.id)}
        className={`inline-flex min-w-0 items-center gap-1.25 pl-2 hover:underline max-lg:tap ${onDisconnect ? 'pr-1' : 'pr-2'}`}
      >
        <Icon size={12} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{item.title}</span>
      </OpensBeside>
      {onDisconnect && (
        <button
          type="button"
          onClick={onDisconnect}
          aria-label={`Disconnect ${item.title}`}
          className="mr-0.5 grid size-4.5 shrink-0 place-items-center rounded-small opacity-60 hover:opacity-100 focus-visible:opacity-100"
        >
          <DisconnectIcon size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  )
}
