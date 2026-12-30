import type { FoundThing, LinkCandidate, ObjectType } from '@ctws/contracts'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { type KeyboardEvent, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { isUnread } from '../../platform/http/gone'
import { useComposing } from '../../platform/keyboard/composition'
import { useDebouncedValue } from '../../platform/time/useDebouncedValue'
import { BlockFailed, SkeletonRows } from '../../platform/ui/Block'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { tabKeys } from '../../platform/ui/choiceKeys'
import { boxed } from '../../platform/ui/formStyles'
import { KIND_ICON, NewIcon } from '../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TINT } from '../../platform/ui/kinds'
import { useMe } from '../auth/useMe'
import { NewContext } from '../creates'
import type { Subject } from '../layout/subject'
import { candidatesQuery } from '../links/api'
import { MoreRows } from '../lists'
import { useEveryProject } from '../projects/api'
import { useRegistry } from '../registry'
import { everythingQuery, kindQuery } from '../search/api'
import { recentList } from '../search/recent'
import { KindBadge, Matched } from '../search/SearchDialog'
import { KIND_WORDS } from '../search/view'
import { connectedIdsQuery } from './api'
import type { Chosen } from './ConnectWindow'
import { usePlural } from './Connections'
import { wordOf } from './words'

/** The kinds in the order a page lists its connections. */
const KINDS: readonly ObjectType[] = [
  'project',
  'person',
  'organisation',
  'task',
  'meeting',
  'communication',
  'reading',
  'note',
]
/** The kinds a new one is offered of, in the order they are likeliest. */
const MAKES: readonly ObjectType[] = [
  'task',
  'meeting',
  'communication',
  'reading',
  'note',
  'person',
  'organisation',
  'project',
]
/** A message is one here, not "communication". */
const oneOf = (type: ObjectType) => (type === 'communication' ? 'Message' : KIND_WORDS[type].one)

const newOf = (type: ObjectType) => `New ${wordOf(type)}`

type Looked = { typed: string; kind: ObjectType | null }

/** The first step: a thing found by its name, opened lately, or made here. */
export function ChooseThing({
  of,
  looked: { typed, kind },
  onLook,
  onChoose,
  onClose,
}: {
  of: Subject
  looked: Looked
  onLook: (looked: Looked) => void
  onChoose: (chosen: Chosen) => void
  onClose: () => void
}) {
  const { creates } = useRegistry()
  const openNew = useContext(NewContext)
  const plural = usePlural()
  const { bind, composingNow } = useComposing()
  const box = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  const q = useDebouncedValue(typed.trim())
  const words = typed.trim()

  /** Made here with its name alone, or in the kind's own form, which connects it. */
  const make = (type: ObjectType) => {
    const creator = creates.find((c) => c.kind === type)
    if (type === 'project' || creator?.quick) return onChoose({ type, id: null, title: words })
    if (!creator) return
    onClose()
    openNew(creator, { opens: false, connects: true, about: of, ...(words ? { name: words } : {}) })
  }

  // Enter opens the first row, once the rows are of the words typed: not one that makes a new
  // thing while the search has still to say what there is.
  const wanted = useRef<string | null>(null)
  const runWanted = () => {
    if (wanted.current === null) return
    if (body.current?.querySelector('[data-looking]')) return
    const first = (what: string) => body.current?.querySelector<HTMLElement>(what)
    if (wanted.current === words) (first(FIRST) ?? (words ? first('[data-choice]') : null))?.click()
    wanted.current = null
  }

  // Up and down through the rows, from the box and back to it.
  const onKeyDown = (e: KeyboardEvent) => {
    if (composingNow(e)) return
    const rows = [...(body.current?.querySelectorAll<HTMLElement>('[data-choice]') ?? [])]
    if (e.key === 'Enter' && e.target === box.current) {
      e.preventDefault()
      wanted.current = words
      runWanted()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const target = e.target as HTMLElement
    if (target.closest('[role="tablist"]')) return
    e.preventDefault()
    const at = rows.indexOf(target)
    const next = at + (e.key === 'ArrowDown' ? 1 : -1)
    ;(next < 0 ? box.current : rows[Math.min(next, rows.length - 1)])?.focus()
  }

  const newOnes = (kind === null ? MAKES : [kind]).map((type) => (
    <Choice
      key={type}
      as={kind === null ? 'li' : 'div'}
      mark={<NewIcon size={16} aria-hidden="true" className="text-muted" />}
      onPress={() => make(type)}
    >
      {newOf(type)}
      {words && ` “${words}”`}
    </Choice>
  ))

  return (
    <div
      onKeyDown={onKeyDown}
      className="group/choose flex min-h-0 flex-1 flex-col gap-2.5 pb-3 max-lg:pt-3"
    >
      <div className="px-5 max-lg:px-4">
        <input
          ref={box}
          type="search"
          value={typed}
          {...bind}
          onChange={(e) => onLook({ typed: e.target.value, kind })}
          aria-label="Find a thing by its name"
          placeholder="Find a thing by its name"
          className={`w-full ${boxed}`}
        />
      </div>
      <div
        role="tablist"
        aria-label="Kind"
        onKeyDown={tabKeys}
        className="flex px-4 max-lg:gap-0.5 max-lg:overflow-x-auto max-lg:px-3"
      >
        {([null, ...KINDS] as const).map((k) => (
          <button
            key={k ?? 'all'}
            type="button"
            role="tab"
            aria-selected={k === kind}
            tabIndex={k === kind ? 0 : -1}
            onClick={() => onLook({ typed, kind: k })}
            className="h-7 shrink-0 rounded-control px-1.75 text-meta font-medium text-muted hover:bg-hover hover:text-ink aria-selected:bg-select aria-selected:text-ink max-lg:h-11 max-lg:px-3"
          >
            {k === null ? 'All' : plural(k)}
          </button>
        ))}
      </div>
      <div
        ref={body}
        data-scrolls
        className={`flex min-h-0 flex-col gap-3 overflow-y-auto max-lg:flex-1 lg:max-h-[56vh] ${MARKED} ${words ? MARKED_NEW : ''}`}
      >
        {q !== words && <span data-looking hidden />}
        {kind !== null ? (
          <>
            {/* Over its list, which can be long. */}
            <div className="flex flex-col">{newOnes}</div>
            <WholeKind
              key={kind}
              of={of}
              q={q}
              kind={kind}
              onChoose={onChoose}
              onFound={runWanted}
            />
          </>
        ) : q === '' ? (
          <Lately of={of} onChoose={onChoose} />
        ) : (
          <Found
            of={of}
            q={q}
            onKind={(k) => onLook({ typed, kind: k })}
            onChoose={onChoose}
            onFound={runWanted}
          />
        )}
        {kind === null &&
          (words === '' ? (
            <div className="flex flex-col gap-2 px-5 max-lg:px-4">
              <h3 className="text-overline text-muted uppercase">
                Make a new one, connected to {of.title}
              </h3>
              <div className="grid grid-cols-4 gap-2 max-lg:grid-cols-2">
                {MAKES.map((type) => {
                  const Icon = KIND_ICON[type]
                  return (
                    <button
                      key={type}
                      type="button"
                      data-choice
                      aria-label={newOf(type)}
                      onClick={() => make(type)}
                      className="flex h-10 min-w-0 items-center gap-2 rounded-control border border-line px-2 text-ui font-medium text-ink hover:border-line-strong hover:bg-hover max-lg:h-12"
                    >
                      <span
                        className={`inline-grid size-6 shrink-0 place-items-center rounded-control ${KIND_TINT[type]} ${KIND_ON_TINT[type]}`}
                      >
                        <Icon size={14} aria-hidden="true" />
                      </span>
                      <span className="truncate">{oneOf(type)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            <Rows head="Make a new one">{newOnes}</Rows>
          ))}
      </div>
    </div>
  )
}

/** What Enter opens from the box, marked while the box has the focus: the first thing found. */
const FIRST = ':scope > section [data-choice]'
const MARKED =
  'group-has-[input:focus]/choose:not-has-data-looking:[&>section:first-of-type>ul>li:first-child>button]:bg-hover'
/** Nothing found under a kind, what Enter opens is the new one. */
const MARKED_NEW =
  'group-has-[input:focus]/choose:not-has-data-looking:not-has-[>section]:[&_[data-choice]]:bg-hover'

/** Whether a thing is connected already; the next step says so again. */
function useConnectedTo(of: Subject): (id: string) => boolean {
  const ids = useQuery(connectedIdsQuery(of)).data
  return (id) => ids?.includes(id) ?? false
}

/** Before anything is typed: what was opened last. */
function Lately({ of, onChoose }: { of: Subject; onChoose: (chosen: Chosen) => void }) {
  const userId = useMe().data?.id
  const [recent] = useState(() => (userId ? recentList(userId) : []))
  // Those with it already are not offered here; under their kind they are.
  const { isPending } = useQuery(connectedIdsQuery(of))
  const isConnected = useConnectedTo(of)
  const inbox = useEveryProject().data?.find((p) => p.isInbox)?.id
  const opened = recent.filter((r) => r.id !== of.id && r.id !== inbox && !isConnected(r.id))
  // Its mark and fact, where the likeliest few have them.
  const likely = useQuery(candidatesQuery({ type: of.type, id: of.id }, ''))
  const known = new Map(likely.data?.map((t) => [t.id as string, t]))
  if (isPending || opened.length === 0) return null
  return (
    <Rows head="Opened last">
      {opened.map((r) => {
        const type = r.type as ObjectType
        const thing = known.get(r.id)
        return (
          <ThingChoice
            key={r.id}
            of={of}
            type={type}
            id={r.id}
            thing={thing}
            onPress={() => onChoose({ type, id: r.id, title: r.title, thing })}
          >
            {r.title}
          </ThingChoice>
        )
      })}
    </Rows>
  )
}

/** One kind, whole: how many there are, and all of them as the list is scrolled. */
function WholeKind({
  of,
  q,
  kind,
  onChoose,
  onFound,
}: {
  of: Subject
  /** Empty for every one of them. */
  q: string
  kind: ObjectType
  onChoose: (chosen: Chosen) => void
  /** The rows are of the words now. */
  onFound: () => void
}) {
  const plural = usePlural()
  // While the words change, the rows there stay; the kind has a list of its own.
  const list = useInfiniteQuery({ ...kindQuery(q, kind), placeholderData: keepPreviousData })
  const isLooking = list.isPending || list.isPlaceholderData
  useEffect(() => {
    if (!isLooking) onFound()
  })
  const pages = list.data?.pages ?? []
  const read = pages.flatMap((p) => p.groups[0]?.items ?? [])
  const items = read.filter((t) => !(t.type === of.type && t.id === of.id))
  // Of its own kind, the thing itself is no row, and is not counted.
  const isIn = kind === of.type && (q === '' || items.length < read.length)
  const total = (pages.at(-1)?.groups[0]?.total ?? 0) - (isIn ? 1 : 0)
  if (isUnread(list))
    return (
      <BlockFailed what={plural(kind).toLocaleLowerCase()} onRetry={() => void list.refetch()} />
    )
  if (list.isPending)
    return (
      <div>
        <span data-looking hidden />
        <SkeletonRows />
      </div>
    )
  if (total === 0)
    return (
      <p role="status" className="px-5 text-ui text-muted max-lg:px-4">
        {isLooking && <span data-looking hidden />}
        {q ? `Nothing matches “${q}”.` : `No ${plural(kind).toLocaleLowerCase()} yet.`}
      </p>
    )
  return (
    <Rows
      head={plural(kind)}
      count={total}
      more={
        <MoreRows
          shown={items.length}
          total={list.hasNextPage && !isLooking ? Math.max(total, items.length + 1) : items.length}
          page={pages.at(-1)?.page?.limit ?? 0}
          loading={list.isFetchingNextPage}
          failed={list.isFetchNextPageError}
          onMore={() => void list.fetchNextPage()}
        />
      }
    >
      {isLooking && <li data-looking hidden />}
      {items.map((t) => (
        <ThingChoice
          key={t.id}
          of={of}
          type={t.type}
          id={t.id}
          thing={t}
          onPress={() => onChoose({ type: t.type, id: t.id, title: t.title, thing: t })}
        >
          {q ? <Matched text={t.title} words={q} /> : t.title}
        </ThingChoice>
      ))}
    </Rows>
  )
}

/** Whether one of them is called what was typed: its kind comes first, for Enter. */
const isNamed = (items: readonly FoundThing[], q: string) =>
  items.some((t) => t.title.toLocaleLowerCase().startsWith(q.toLocaleLowerCase()))

/** What the words find: the first few of every kind, with how many there are. */
function Found({
  of,
  q,
  onKind,
  onChoose,
  onFound,
}: {
  of: Subject
  q: string
  onKind: (kind: ObjectType) => void
  onChoose: (chosen: Chosen) => void
  /** The rows are of the words now. */
  onFound: () => void
}) {
  const plural = usePlural()
  const every = useQuery({ ...everythingQuery(q), placeholderData: keepPreviousData })
  const isLooking = every.isPending || every.isPlaceholderData
  useEffect(() => {
    if (!isLooking) onFound()
  })
  const shown = KINDS.flatMap((type) => {
    const g = every.data?.groups.find((x) => x.type === type)
    const items = g?.items.filter((t) => !(t.type === of.type && t.id === of.id)) ?? []
    return g && items.length > 0 ? [{ ...g, items, read: g.items.length }] : []
  }).sort((a, b) => Number(isNamed(b.items, q)) - Number(isNamed(a.items, q)))
  if (isUnread(every)) return <BlockFailed what="results" onRetry={() => void every.refetch()} />
  if (shown.length === 0)
    return isLooking ? (
      <span data-looking hidden />
    ) : (
      <p role="status" className="px-5 text-ui text-muted max-lg:px-4">
        Nothing matches “{q}”.
      </p>
    )
  return (
    <>
      {isLooking && <span data-looking hidden />}
      {shown.map((g) => (
        <Rows key={g.type} head={plural(g.type)}>
          {g.items.map((t) => (
            <ThingChoice
              key={t.id}
              of={of}
              type={t.type}
              id={t.id}
              thing={t}
              onPress={() => onChoose({ type: t.type, id: t.id, title: t.title, thing: t })}
            >
              <Matched text={t.title} words={q} />
            </ThingChoice>
          ))}
          {g.total > g.read && (
            <li className="px-3 max-lg:px-2">
              <button
                type="button"
                data-choice
                onClick={() => onKind(g.type)}
                className={`${BUTTON.inline} max-lg:min-h-11`}
              >
                All {g.total} {plural(g.type).toLocaleLowerCase()}
              </button>
            </li>
          )}
        </Rows>
      ))}
    </>
  )
}

function Rows({
  head,
  count,
  more,
  children,
}: {
  head: string
  /** How many there are, where not all of them may be here yet. */
  count?: number
  /** Under the rows, while there are more. */
  more?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={head} className="flex flex-col">
      <h3 className="flex gap-1.5 px-5 pb-1 text-overline text-muted uppercase max-lg:px-4">
        {head}
        {count !== undefined && (
          <span className="tabular-nums">{count.toLocaleString('en-US')}</span>
        )}
      </h3>
      <ul className="flex flex-col">{children}</ul>
      {more}
    </section>
  )
}

function ThingChoice({
  of,
  type,
  id,
  thing,
  onPress,
  children,
}: {
  of: Subject
  type: ObjectType
  id: string
  thing: LinkCandidate | undefined
  onPress: () => void
  children: ReactNode
}) {
  const { Mark, Fact } = useRegistry().relationFor(type)
  const isConnected = useConnectedTo(of)(id)
  return (
    <Choice
      mark={thing && Mark ? <Mark thing={thing} /> : <KindBadge type={type} />}
      fact={isConnected ? 'Connected' : thing && Fact ? <Fact thing={thing} /> : oneOf(type)}
      onPress={onPress}
    >
      {children}
    </Choice>
  )
}

function Choice({
  mark,
  fact,
  onPress,
  as: As = 'li',
  children,
}: {
  mark: ReactNode
  fact?: ReactNode
  onPress: () => void
  /** Alone over a list, it is no row of one. */
  as?: 'li' | 'div'
  children: ReactNode
}) {
  return (
    <As>
      <button
        type="button"
        data-choice
        onClick={onPress}
        className="flex min-h-9 w-full items-center gap-2.5 px-5 text-left text-ui text-ink hover:bg-hover focus-visible:bg-hover max-lg:min-h-11 max-lg:px-4 max-lg:text-prose"
      >
        <span className="flex w-6 shrink-0 justify-center">{mark}</span>
        <span className="min-w-0 flex-1 truncate">{children}</span>
        {fact && <span className="max-w-[45%] min-w-0 truncate text-meta text-muted">{fact}</span>}
      </button>
    </As>
  )
}
