import type { Connection, ConnectionsResponse, ObjectType } from '@ctws/contracts'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { isFirstRead, isUnread } from '../../platform/http/gone'
import { space } from '../../platform/http/space'
import { useSingleKeysAct } from '../../platform/keyboard/singleKeys'
import { useDebouncedValue } from '../../platform/time/useDebouncedValue'
import { AllHere } from '../../platform/ui/AllHere'
import { BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { BUTTON, KEY } from '../../platform/ui/buttonStyles'
import { boxed } from '../../platform/ui/formStyles'
import { LinkIcon } from '../../platform/ui/icons'
import { useHoldsBelow } from '../../platform/ui/InOrder'
import { useAccountToday, useTimeZone } from '../auth'
import { useIsInPanel } from '../inspector'
import { AmongContext, type Inspectable } from '../inspector/narrow'
import type { Subject } from '../layout/subject'
import { moreOf, MoreRows, useAddress } from '../lists'
import { useRegistry } from '../registry'
import { isPast } from './why'
import { connectionsQuery, kindOfConnectionsQuery } from './api'
import { ConnectionRow, thingOf } from './ConnectionRow'
import { useConnect } from './ConnectProvider'
import type { Clock } from './facts'

type Group = ConnectionsResponse['groups'][number]

/** Those that open beside the page, as they are listed. A project opens its own page. */
const openable = (rows: readonly Connection[]): Inspectable[] =>
  rows.filter((r) => r.type !== 'project').map(thingOf)

/** The kind shown whole, kept in the address so Back and a reload keep it. */
const ALL = 'connections'

/**
 * Everything connected to a thing, by kind, each with its true total: the first few of a kind, and
 * all of them on a press, here.
 */
export function Connections({
  of,
  also,
  inPane = false,
}: {
  of: Subject
  /** Another way to connect, left of the button: a meeting's "Task". */
  also?: ReactNode
  /** In a task's pane over its list, which is no inspector but as narrow. */
  inPane?: boolean
}) {
  const all = useQuery(connectionsQuery({ type: of.type, id: of.id }))
  useHoldsBelow(isFirstRead(all))
  const connect = useConnect()
  const keyActs = useSingleKeysAct()
  const today = useAccountToday()
  const timeZone = useTimeZone()
  const panel = useIsInPanel() || inPane
  const [params, change] = useAddress()
  // The address is the page's, under the inspector.
  const [inPanel, setInPanel] = useState<string | null>(null)
  const whole = panel ? inPanel : params.get(ALL)
  const show = (kind: string | null) => (panel ? setInPanel(kind) : change({ [ALL]: kind }))
  const clock = { today, timeZone }
  const among = openable(all.data?.groups.flatMap((g) => g.items) ?? [])
  const total = all.data?.total
  return (
    <section
      aria-label="Connections"
      className={`@container/connections flex min-w-0 flex-col ${panel ? 'border-t border-line [--edge:var(--pane-edge,1rem)]' : 'overflow-hidden rounded-container border border-line bg-panel [--edge:0.75rem]'}`}
    >
      <div className="flex min-h-11 items-center gap-2 pr-1.5 pl-(--edge)">
        <h2 tabIndex={-1} className="text-head text-ink focus:outline-none">
          Connections
        </h2>
        {total !== undefined && (
          <span data-count className="text-meta text-muted tabular-nums">
            {total}
          </span>
        )}
        <span aria-hidden="true" className="flex-1" />
        {also}
        <button
          type="button"
          onClick={() => connect(of)}
          className={`${BUTTON.small} max-lg:border-0 max-lg:text-prose`}
        >
          <LinkIcon size={16} aria-hidden="true" />
          Connect
          {keyActs && <kbd className={`${KEY} max-lg:hidden`}>L</kbd>}
        </button>
      </div>
      {all.isPending && <SkeletonRows />}
      {isUnread(all) && <BlockFailed what="connections" onRetry={() => void all.refetch()} />}
      {total === 0 && (
        <p className="border-t border-line py-3 pr-3 pl-(--edge) text-ui text-muted">
          {space.team
            ? 'Nothing yet. Connect a task or a meeting.'
            : 'Nothing yet. Connect a person, a task or a meeting.'}
        </p>
      )}
      <AmongContext.Provider value={among}>
        {all.data?.groups.map((group) => (
          <KindGroup
            key={group.type}
            group={group}
            of={of}
            clock={clock}
            isWhole={whole === group.type}
            onWhole={(isWhole) => show(isWhole ? group.type : null)}
          />
        ))}
      </AmongContext.Provider>
    </section>
  )
}

function KindGroup({
  group,
  of,
  clock,
  isWhole,
  onWhole,
}: {
  group: Group
  of: Subject
  clock: Clock
  isWhole: boolean
  onWhole: (isWhole: boolean) => void
}) {
  const plural = usePlural()(group.type)
  const head = useId()
  const isMore = group.total > group.items.length
  // The press that shows them all, or fewer, goes with its own button: on to the kind's name.
  const name = useRef<HTMLHeadingElement>(null)
  const pressed = useRef(false)
  useEffect(() => {
    if (pressed.current) name.current?.focus()
    pressed.current = false
  }, [isWhole])
  const show = (whole: boolean) => {
    pressed.current = true
    onWhole(whole)
  }
  return (
    <div role="group" aria-labelledby={head} data-kind-group={group.type}>
      <div className="flex min-h-7.5 items-center gap-2 border-t border-line bg-band pr-3 pl-(--edge)">
        <h3
          ref={name}
          id={head}
          tabIndex={-1}
          className="text-meta font-medium text-ink focus:outline-none"
        >
          {plural}
        </h3>
        <span className="text-meta text-muted tabular-nums">{group.total}</span>
        <span aria-hidden="true" className="flex-1" />
        {isWhole && isMore && (
          <button type="button" onClick={() => show(false)} className={BUTTON.inline}>
            Show fewer
          </button>
        )}
      </div>
      {isWhole && isMore ? (
        <WholeKind type={group.type} plural={plural} of={of} clock={clock} />
      ) : (
        <>
          <Rows rows={group.items} past={group.past} of={of} clock={clock} />
          {isMore && (
            <AllHere
              count={group.total}
              words={plural.toLocaleLowerCase()}
              onPress={() => show(true)}
            />
          )}
        </>
      )}
    </div>
  )
}

/** Who works there now, then who did before, under a line of their own. */
function Rows({
  rows,
  past,
  of,
  clock,
}: {
  rows: readonly Connection[]
  /** How many of them all come last because their job there is over. */
  past: number
  of: Subject
  clock: Clock
}) {
  const id = useId()
  const now = rows.filter((r) => !isPast(r))
  const before = rows.filter(isPast)
  const list = (some: readonly Connection[]) =>
    some.map((row) => <ConnectionRow key={row.id} row={row} of={of} clock={clock} />)
  return (
    <>
      {now.length > 0 && <ul>{list(now)}</ul>}
      {before.length > 0 && (
        <>
          <h4
            id={id}
            className="flex min-h-7.5 items-center gap-2 border-t border-line px-(--edge) text-meta text-muted"
          >
            Worked there before
            <span className="tabular-nums">{past}</span>
          </h4>
          <ul aria-labelledby={id}>{list(before)}</ul>
        </>
      )}
    </>
  )
}

/** The kinds' own names; messages are not called by their area's here. */
export function usePlural(): (type: ObjectType) => string {
  const registry = useRegistry()
  return (type) => (type === 'communication' ? 'Messages' : registry.relationFor(type).plural)
}

/** All of one kind, found by name or by why, read on as its end comes near. */
function WholeKind({
  type,
  plural,
  of,
  clock,
}: {
  type: ObjectType
  plural: string
  of: Subject
  clock: Clock
}) {
  const [typed, setTyped] = useState('')
  const q = useDebouncedValue(typed.trim())
  const list = useInfiniteQuery(kindOfConnectionsQuery({ type: of.type, id: of.id }, type, q))
  const rows = list.data?.pages.flatMap((p) => p.items) ?? []
  const words = plural.toLocaleLowerCase()
  return (
    <>
      <div className="border-t border-line p-2 pl-[calc(var(--edge)-0.25rem)]">
        <input
          type="search"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          aria-label={`Find among these ${words}`}
          placeholder="Find by name or by why"
          className={`w-full ${boxed}`}
        />
      </div>
      {list.isPending && <SkeletonRows />}
      {isUnread(list) && <BlockFailed what={words} onRetry={() => void list.refetch()} />}
      {list.data && rows.length === 0 && (
        <p className="border-t border-line py-3 pr-3 pl-(--edge) text-ui text-muted">
          {q ? `Nothing matches “${q}”.` : `No ${words}.`}
        </p>
      )}
      <AmongContext.Provider value={openable(rows)}>
        <Rows rows={rows} past={list.data?.pages[0]?.past ?? 0} of={of} clock={clock} />
      </AmongContext.Provider>
      <MoreRows {...moreOf(list, rows.length)} />
    </>
  )
}
