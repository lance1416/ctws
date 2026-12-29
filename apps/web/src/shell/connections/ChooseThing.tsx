import type { FoundThing, LinkCandidate, ObjectType } from '@ctws/contracts'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { type KeyboardEvent, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { useComposing } from '../../platform/keyboard/composition'
import { useDebouncedValue } from '../../platform/time/useDebouncedValue'
import { BlockFailed } from '../../platform/ui/Block'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { tabKeys } from '../../platform/ui/choiceKeys'
import { boxed } from '../../platform/ui/formStyles'
import { KIND_ICON, NewIcon } from '../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TINT } from '../../platform/ui/kinds'
import { useMe } from '../auth/useMe'
import { NewContext } from '../creates'
import type { Subject } from '../layout/subject'
import { candidatesQuery } from '../links/api'
import { useEveryProject } from '../projects/api'
import { useRegistry } from '../registry'
import { everythingQuery, kindQuery } from '../search/api'
import { recentList } from '../search/recent'
import { KindBadge, Matched } from '../search/SearchDialog'
import { KIND_WORDS } from '../search/view'
import { connectedIdsQuery } from './api'
import type { Chosen } from './ConnectWindow'
import { usePlural } from './Connections'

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
    openNew(creator, { opens: false, about: of, ...(words ? { name: words } : {}) })
  }
  const makes = MAKES.filter((t) => kind === null || t === kind)

  // Enter opens the first row, once the rows are of the words typed: not one that makes a new
  // thing while the search has still to say what there is.
  const wanted = useRef<string | null>(null)
  const runWanted = () => {
    if (wanted.current === null) return
    if (body.current?.querySelector('[data-looking]')) return
    if (wanted.current === words) body.current?.querySelector<HTMLElement>(FIRST)?.click()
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
        className={`flex min-h-0 flex-col gap-3 overflow-y-auto max-lg:flex-1 lg:max-h-[56vh] ${MARKED}`}
      >
        {q !== words && <span data-looking hidden />}
        {q === '' ? (
          <Lately of={of} kind={kind} onChoose={onChoose} />
        ) : (
          <Found
            of={of}
            q={q}
            kind={kind}
            onKind={(k) => onLook({ typed, kind: k })}
            onChoose={onChoose}
            onFound={runWanted}
          />
        )}
        {words === '' ? (
          <div className="flex flex-col gap-2 px-5 max-lg:px-4">
            <h3 className="text-overline text-muted uppercase">
              Make a new one, connected to {of.title}
            </h3>
            <div className="grid grid-cols-4 gap-2 max-lg:grid-cols-2">
              {makes.map((type) => {
                const Icon = KIND_ICON[type]
                return (
                  <button
                    key={type}
                    type="button"
                    data-choice
                    aria-label={`New ${oneOf(type).toLocaleLowerCase()}`}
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
          <Rows head="Make a new one">
            {makes.map((type) => (
              <Choice
                key={type}
                mark={<NewIcon size={16} aria-hidden="true" className="text-muted" />}
                onPress={() => make(type)}
              >
                New {oneOf(type).toLocaleLowerCase()} “{words}”
              </Choice>
            ))}
          </Rows>
        )}
      </div>
    </div>
  )
}

/** With what was opened last, so that what makes a new one is in sight under them. */
const SUGGESTED = 5

/** What Enter opens from the box, marked while the box has the focus. */
const FIRST = ':scope > section [data-choice]'
const MARKED =
  'group-has-[input:focus]/choose:not-has-data-looking:[&>section:first-of-type>ul>li:first-child>button]:bg-hover'

/** Whether a thing is connected already; the next step says so again. */
function useConnectedTo(of: Subject): (id: string) => boolean {
  const ids = useQuery(connectedIdsQuery(of)).data
  return (id) => ids?.includes(id) ?? false
}

/** Before anything is typed: what was opened last; of one kind, the likeliest few. */
function Lately({
  of,
  kind,
  onChoose,
}: {
  of: Subject
  kind: ObjectType | null
  onChoose: (chosen: Chosen) => void
}) {
  const plural = usePlural()
  const userId = useMe().data?.id
  const [recent] = useState(() => (userId ? recentList(userId) : []))
  // Those with it already are not suggested; looked for, they are found.
  const { isPending } = useQuery(connectedIdsQuery(of))
  const isConnected = useConnectedTo(of)
  const inbox = useEveryProject().data?.find((p) => p.isInbox)?.id
  const fits = (id: string) => id !== of.id && id !== inbox && !isConnected(id)
  const opened = recent.filter((r) => fits(r.id) && (kind === null || r.type === kind))
  const likely = useQuery({
    ...candidatesQuery({ type: of.type, id: of.id }, '', kind ? [kind] : undefined),
    // Its mark and fact come from here too, for what was opened last.
    placeholderData: keepPreviousData,
  })
  const known = new Map(likely.data?.map((t) => [t.id as string, t]))
  const rest = (likely.data ?? [])
    .filter((t) => !opened.some((r) => r.id === t.id) && fits(t.id))
    .slice(0, kind ? SUGGESTED : Math.max(0, SUGGESTED - opened.length))
  if (isPending) return null
  if (likely.isLoadingError && opened.length === 0)
    return <BlockFailed what="list" onRetry={() => void likely.refetch()} />
  return (
    <>
      {opened.length > 0 && (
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
      )}
      {rest.length > 0 && (
        <Rows head={kind ? plural(kind) : 'Suggestions'}>
          {rest.map((t) => (
            <ThingChoice
              key={t.id}
              of={of}
              type={t.type}
              id={t.id}
              thing={t}
              onPress={() => onChoose({ type: t.type, id: t.id, title: t.title, thing: t })}
            >
              {t.title}
            </ThingChoice>
          ))}
        </Rows>
      )}
    </>
  )
}

/** Whether one of them is called what was typed: its kind comes first, for Enter. */
const isNamed = (items: readonly FoundThing[], q: string) =>
  items.some((t) => t.title.toLocaleLowerCase().startsWith(q.toLocaleLowerCase()))

/** What the words find: the first few of every kind with how many there are, or all of one kind. */
function Found({
  of,
  q,
  kind,
  onKind,
  onChoose,
  onFound,
}: {
  of: Subject
  q: string
  kind: ObjectType | null
  onKind: (kind: ObjectType) => void
  onChoose: (chosen: Chosen) => void
  /** The rows are of the words now. */
  onFound: () => void
}) {
  const plural = usePlural()
  const every = useQuery({
    ...everythingQuery(q),
    enabled: kind === null,
    placeholderData: keepPreviousData,
  })
  const one = useInfiniteQuery({
    ...kindQuery(q, kind ?? 'project'),
    enabled: kind !== null,
    placeholderData: keepPreviousData,
  })
  const asked = kind === null ? every : one
  const isLooking = asked.isPending || asked.isPlaceholderData
  useEffect(() => {
    if (!isLooking) onFound()
  })
  const groups =
    kind === null
      ? (every.data?.groups ?? [])
      : [
          {
            type: kind,
            total: one.data?.pages[0]?.groups[0]?.total ?? 0,
            items: (one.data?.pages ?? []).flatMap((p) => p.groups[0]?.items ?? []),
          },
        ]
  const others = (items: readonly FoundThing[]) =>
    items.filter((t) => !(t.type === of.type && t.id === of.id))
  const shown = KINDS.flatMap((type) => {
    const g = groups.find((x) => x.type === type)
    return g && others(g.items).length > 0
      ? [{ ...g, items: others(g.items), read: g.items.length }]
      : []
  }).sort((a, b) => Number(isNamed(b.items, q)) - Number(isNamed(a.items, q)))
  if (asked.isLoadingError)
    return <BlockFailed what="results" onRetry={() => void asked.refetch()} />
  if (shown.length === 0)
    return isLooking ? (
      <span data-looking hidden />
    ) : (
      <p role="status" className="px-5 text-ui text-muted max-lg:px-4">
        Nothing matches “{q}”.
      </p>
    )
  const rows = shown.map((g) => (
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
            disabled={one.isFetchingNextPage}
            onClick={() => (kind === null ? onKind(g.type) : void one.fetchNextPage())}
            className={`${BUTTON.inline} max-lg:min-h-11`}
          >
            {kind === null
              ? `All ${g.total} ${plural(g.type).toLocaleLowerCase()}`
              : `Show more, ${g.total - g.read} left`}
          </button>
        </li>
      )}
    </Rows>
  ))
  return (
    <>
      {isLooking && <span data-looking hidden />}
      {rows}
    </>
  )
}

function Rows({ head, children }: { head: string; children: ReactNode }) {
  return (
    <section aria-label={head} className="flex flex-col">
      <h3 className="px-5 pb-1 text-overline text-muted uppercase max-lg:px-4">{head}</h3>
      <ul className="flex flex-col">{children}</ul>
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
  children,
}: {
  mark: ReactNode
  fact?: ReactNode
  onPress: () => void
  children: ReactNode
}) {
  return (
    <li>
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
    </li>
  )
}
