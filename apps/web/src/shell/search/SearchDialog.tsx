import type { FoundThing, LinkCandidate, ObjectType } from '@ctws/contracts'
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { makeOnce } from '../../platform/forms/saves'
import { useDebouncedValue } from '../../platform/time/useDebouncedValue'
import { useDelayed } from '../../platform/time/useDelayed'
import { refusalText } from '../../platform/http/retry'
import { useComposing } from '../../platform/keyboard/composition'
import { keyLabel } from '../../platform/keyboard/keys'
import { pressesWith, useKeyTable, type KeyTable } from '../../platform/keyboard/keyTable'
import { BUTTON, KEY, KEY_ON_INK } from '../../platform/ui/buttonStyles'
import {
  ActionIcon,
  ForwardIcon,
  KIND_ICON,
  LinkIcon,
  NewIcon,
  PLACE_ICON,
} from '../../platform/ui/icons'
import { SkeletonRows } from '../../platform/ui/Block'
import { Modal } from '../../platform/ui/Modal'
import { usePhone } from '../../platform/ui/phone'
import {
  actionsUsed,
  named,
  recordAction,
  useActionsNow,
  type Action,
  type ActionGroup,
} from '../actions'
import { useMe } from '../auth/useMe'
import { NewContext } from '../creates'
import { useInspector } from '../layout/inspectorAddress'
import { PLACES } from '../layout/places'
import { KIND_ON_TINT, KIND_TEXT, KIND_TINT } from '../../platform/ui/kinds'
import type { SearchHit } from '../contract'
import { useRegistry } from '../registry'
import { everythingQuery, kindQuery } from './api'
import { candidatesQuery, type Endpoint } from '../links/api'
import { recentList } from './recent'
import {
  grouped,
  KIND_ORDER,
  KIND_WORDS,
  kindsWithHits,
  nextTab,
  scopesMatching,
  tabWords,
  type Tab,
} from './view'

/** How long the box is still before search asks. */
const SEARCH_PAUSE_MS = 250

/** A line the keyboard can land on: a thing, a place, a kind to scope to, or something to do. */
type Row =
  | {
      kind: 'hit'
      key: string
      type: ObjectType
      id: string
      to: string
      title: string
      meta: ReactNode
      mark: ReactNode
      /** The fourth column: the kind's word, or a message's direction. */
      word: string
      /** Why it is here when its name does not say: the words around the match. */
      excerpt: string | undefined
    }
  | { kind: 'recent'; key: string; type: ObjectType; id: string; to: string; title: string }
  | { kind: 'place'; key: string; to: string; title: string; hint: string; icon: ReactNode }
  | { kind: 'scope'; key: string; type: ObjectType }
  | { kind: 'new'; key: string; title: string; label: string }
  | { kind: 'all'; key: string; type: ObjectType | 'action'; title: string }
  | { kind: 'action'; key: string; heading: string; action: Action; on: string | undefined }

/** Any modifier, or none: the box's keys mean the same with any held. */
const ANY = { either: ['Ctrl', 'Meta', 'Alt', 'Shift'] } as const

/** The box's keys: the list is walked from the box, which keeps focus. */
export const SEARCH_KEYS: KeyTable<'next' | 'previous' | 'open' | 'beside' | 'tab' | 'back'> = {
  title: 'In search',
  rows: [
    {
      keys: '↓ or Ctrl+N',
      does: 'Next result',
      presses: {
        ...pressesWith('ArrowDown', 'next', ANY),
        ...pressesWith('n', 'next', { held: ['Ctrl'], either: ['Meta', 'Alt'] }),
      },
    },
    {
      keys: '↑ or Ctrl+P',
      does: 'Previous result',
      presses: {
        ...pressesWith('ArrowUp', 'previous', ANY),
        ...pressesWith('p', 'previous', { held: ['Ctrl'], either: ['Meta', 'Alt'] }),
      },
    },
    { keys: 'Tab', does: 'Next kind', presses: { Tab: 'tab', 'Shift+Tab': 'back' } },
    { keys: '/', does: 'Scope to a kind', presses: {} },
    { keys: '>', does: 'Actions only', presses: {} },
    {
      keys: 'Ctrl+Enter',
      does: 'Open beside, in the inspector',
      presses: { 'Ctrl+Enter': 'beside', 'Meta+Enter': 'beside' },
    },
    { keys: 'Enter', does: 'Go to the result', presses: { Enter: 'open', 'Shift+Enter': 'open' } },
  ],
}

/** The actions shown before anything is typed, and in All. */
const ACTIONS_SHOWN = 5

const actionRows = (heading: string, actions: readonly Action[]): Row[] =>
  actions.map((action) => ({
    kind: 'action',
    key: `action:${heading}:${action.id}`,
    heading,
    action,
    on: action.on,
  }))

/** The places before anything is typed: the pages across kinds, then the kinds in search's order. */
const PLACES_IN_ORDER = [
  ...PLACES.filter((p) => p.kind === null),
  ...KIND_ORDER.flatMap((k) => PLACES.filter((p) => p.kind === k)),
]

const placeRow = (p: (typeof PLACES)[number]): Row => ({
  kind: 'place',
  key: `place:${p.id}`,
  to: p.to,
  title: p.label,
  hint: `G ${p.key.toUpperCase()}`,
  icon: <p.icon size={16} aria-hidden="true" className={p.kind ? KIND_TEXT[p.kind] : ''} />,
})

/**
 * The search box as Link's picker: the same box, narrower, the rows drawn the same, and the line
 * of why asked at its foot once a row is chosen.
 */
export type Pick = {
  /** The thing being linked from: the answer leaves it out. Null for one not made yet. */
  of: Endpoint | null
  /** Offered first among what the words find (the capture's Inbox). */
  first?: string | null
  /**
   * Offered last, under a line, when the words find it: a way back rather than a place to go
   * into, so no "›" and its own mark (a task's Inbox).
   */
  last?: { id: string; mark: ReactNode } | null
  title: string
  /** Offer this kind only, when the block it opened from holds one kind. */
  only?: ObjectType | undefined
  /** The chosen thing, with its line of why if one was written. */
  onPick: (thing: LinkCandidate, why: string | null) => void
  busy?: boolean
  /** Why the last pick did not take, said at the foot. */
  error?: string | null
  /** False for a pick that is the whole act (a move): no line of why is asked. */
  asksWhy?: boolean
  /** Things not to offer, though they would match: where it already is. */
  leaveOut?: readonly string[]
  /** The list's last row makes one under the words typed: "New person “priya”". */
  makes?: { label: string; run: (name: string) => void }
  /**
   * Things it can go further into: their row ends in "›", and it or → shows the next
   * step in the same box, which "‹" or ← leaves.
   */
  drill?: {
    into: (thing: LinkCandidate) => boolean
    step: (thing: LinkCandidate, back: () => void, close: () => void) => ReactNode
  }
}

/**
 * Search everything: results sit under tabs by kind; `/` scopes the box to one kind, and `>` to
 * what can be done here. The combobox
 * is written out rather than taken from a library so Escape reaches the dialog and closes the
 * whole thing.
 */
export function SearchDialog({ onClose, pick }: { onClose: () => void; pick?: Pick }) {
  const composing = useComposing()
  const keys = useKeyTable(SEARCH_KEYS)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<ObjectType | null>(pick?.only ?? null)
  /** After `>`: what can be done here, and nothing else. */
  const [acting, setActing] = useState(false)
  // Asked as it opens, with the focus still on what the actions are for.
  const actionsNow = useActionsNow()
  const [actions] = useState<ActionGroup[]>(() => (pick ? [] : actionsNow()))
  const [asked, setTab] = useState<Tab>('all')
  // Search reads every note: a longer pause than a picker's, so a usual typist's letters are
  // one question and not one each.
  const debounced = useDebouncedValue(query.trim(), pick ? undefined : SEARCH_PAUSE_MS)
  // The highlighted row, for the words it was chosen under: new words start again at the top.
  const [picked, setPicked] = useState({ at: 0, under: '' })
  // As a picker: the row chosen, while its line of why is written.
  const [chosen, setChosen] = useState<LinkCandidate | null>(null)
  const [why, setWhy] = useState('')
  // As a picker: the thing gone into, while its next step is shown.
  const [inside, setInside] = useState<LinkCandidate | null>(null)
  const phone = usePhone()
  const navigate = useNavigate()
  const inspector = useInspector()
  const openNew = useContext(NewContext)
  const box = useRef<HTMLInputElement>(null)
  const whyBox = useRef<HTMLInputElement>(null)
  const base = useId()
  const listId = `${base}-results`
  const optionId = (i: number) => `${base}-option-${i}`

  const registry = useRegistry()
  // A thing as a row: the kind's own mark and fact, the components its module's rows use too.
  const thingHit = (c: LinkCandidate): SearchHit => {
    const relation = registry.relationFor(c.type)
    return {
      id: c.id,
      type: c.type,
      title: c.title,
      to: relation.found ? relation.found(c) : relation.to(c.id),
      meta: relation.Fact ? <relation.Fact thing={c} /> : null,
      mark: relation.Mark ? <relation.Mark thing={c} /> : null,
    }
  }
  // Every kind from one question (`GET /search`): All, and the counts on the tabs; a kind
  // looked at alone is read a page at a time as the list is scrolled.
  const doable = actions
    .map((g) => ({ ...g, actions: g.actions.filter((a) => named(a, query.trim())) }))
    .filter((g) => g.actions.length > 0)
  const doables = doable.reduce((n, g) => n + g.actions.length, 0)
  // New words that name no action leave the actions' tab.
  const tab: Tab = asked === 'action' && doables === 0 ? 'all' : asked
  const kindView: ObjectType | null = pick
    ? null
    : (scope ?? (tab === 'all' || tab === 'action' ? null : tab))
  // Read once when the dialog opens: the list must not reshuffle under the reader. It also puts
  // what was opened lately first among equally good matches.
  const userId = useMe().data?.id
  const [recent] = useState(() => (userId ? recentList(userId) : []))
  const recentIds = recent.map((r) => r.id)
  const everything = useQuery({
    ...everythingQuery(debounced, recentIds, true),
    enabled: !pick && !acting && debounced.length > 0 && scope === null,
    // While the words change, the last answer stays until the next is in.
    placeholderData: keepPreviousData,
  })
  const oneKind = useInfiniteQuery({
    ...kindQuery(debounced, kindView ?? 'task', recentIds),
    enabled: !pick && debounced.length > 0 && kindView !== null,
    placeholderData: keepPreviousData,
  })
  const kindItems = (oneKind.data?.pages ?? []).flatMap((p) => p.groups[0]?.items ?? [])
  const totals = new Map((everything.data?.groups ?? []).map((g) => [g.type, g.total]))
  // A kind alone reads on as its end comes near, by scrolling or by the keyboard.
  const readOn = () => {
    if (kindView && oneKind.hasNextPage && !oneKind.isFetchingNextPage) void oneKind.fetchNextPage()
  }
  const served: LinkCandidate[] = kindView
    ? kindItems
    : (everything.data?.groups ?? []).flatMap((g) => g.items)
  const answer = kindView ? oneKind : everything
  const found = {
    rows: served.map((c) => ({ ...thingHit(c), moduleId: '', moduleLabel: '' })),
    isError: answer.isError,
    isSuccess: answer.isSuccess && !answer.isPlaceholderData,
  }
  // As a picker the server's candidates are the hits: every kind, the likely few first.
  const candidates = useQuery({
    ...candidatesQuery(pick?.of ?? null, debounced),
    enabled: pick !== undefined,
    placeholderData: keepPreviousData,
  })
  const results = pick
    ? {
        rows: (candidates.data ?? []).map((c) => ({
          ...thingHit(c),
          moduleId: '',
          moduleLabel: '',
        })),
        isError: candidates.isError,
        isSuccess: candidates.isSuccess && !candidates.isPlaceholderData,
      }
    : found
  const hitsById = new Map<string, FoundThing>(
    (pick ? (candidates.data ?? []) : served).map((c) => [c.id, c]),
  )
  // A task made from here goes to the inbox, as a captured line does.
  const capture = registry.captures.find((c) => c.moduleId === registry.captureModuleId)!
  const inbox = capture.capture.useTarget()
  const typing = query.trim()
  const typed = typing.toLocaleLowerCase()
  const scoping = scope === null && !acting && query.startsWith('/')
  const hits = (!acting && (debounced.length > 0 || pick) ? results.rows : [])
    .filter(
      (h) => ((scope ?? 'all') === 'all' || h.type === scope) && !pick?.leaveOut?.includes(h.id),
    )
    // The one asked for first leads, the one asked for last ends; the rest keep the server's order.
    .sort((a, b) => Number(b.id === pick?.first) - Number(a.id === pick?.first))
    .sort((a, b) => Number(a.id === pick?.last?.id) - Number(b.id === pick?.last?.id))
  // A picker of one kind lists every one it finds, not five and an "All N".
  const view: Tab = pick ? (pick.only ?? 'all') : (scope ?? tab)
  const tabs: Tab[] = pick
    ? ['all', ...kindsWithHits(hits).map((k) => k.type)]
    : [
        'all',
        ...(doables > 0 ? (['action'] as const) : []),
        ...(everything.data?.groups ?? []).map((g) => g.type),
      ]
  // The server's groups: All's first five a kind and how many more; a kind alone, all read so far.
  const groups = pick
    ? grouped(hits, view)
    : tab === 'action'
      ? []
      : kindView
        ? [{ type: kindView, rows: hits, more: 0 }]
        : KIND_ORDER.flatMap((type) => {
            const rows = hits.filter((h) => h.type === type)
            return rows.length > 0
              ? [{ type, rows, more: (totals.get(type) ?? 0) - rows.length }]
              : []
          })

  // Before anything is typed: what the selected thing can have done to it, and what was used last.
  const chosenFirst = actions.filter((g) => g.at === 'selected')
  const [used] = useState(() => (userId ? actionsUsed(userId) : []))
  const others = actions.filter((g) => g.at !== 'selected').flatMap((g) => g.actions)
  const lately = used.flatMap((id) => others.find((a) => a.id === id) ?? []).slice(0, ACTIONS_SHOWN)
  // Typed: the selected thing's under its name, the rest together.
  const byName = doable.flatMap((g) =>
    actionRows(g.at === 'selected' ? g.title : 'Actions', g.actions),
  )
  const inAll: Row[] =
    asked === 'action' || byName.length <= ACTIONS_SHOWN
      ? byName
      : [
          ...byName.slice(0, ACTIONS_SHOWN),
          { kind: 'all', key: 'all:action', type: 'action', title: `All ${byName.length} actions` },
        ]

  const rows: Row[] = acting
    ? doable.flatMap((g) => actionRows(g.title, g.actions))
    : scoping
      ? scopesMatching(query.slice(1)).map((type) => ({
          kind: 'scope',
          key: `scope:${type}`,
          type,
        }))
      : typing.length === 0 && scope === null && !pick
        ? [
            ...chosenFirst.flatMap((g) => actionRows(g.title, g.actions)),
            ...actionRows('Recent actions', lately),
            ...recent.map((r) => ({
              kind: 'recent' as const,
              key: `recent:${r.type}:${r.id}`,
              type: r.type as ObjectType,
              id: r.id,
              to: r.to,
              title: r.title,
            })),
            ...PLACES_IN_ORDER.map(placeRow),
          ]
        : [
            ...(scope === null && !pick && (view === 'all' || view === 'action') ? inAll : []),
            // Places follow the typing at once; only module hits wait for the debounce.
            ...(scope === null && view === 'all' && !pick
              ? PLACES_IN_ORDER.filter((p) => p.label.toLocaleLowerCase().includes(typed)).map(
                  placeRow,
                )
              : []),
            ...groups.flatMap((g) => [
              ...g.rows.map((hit) => {
                const thing = hitsById.get(hit.id)
                return {
                  kind: 'hit' as const,
                  key: `${hit.type}:${hit.id}`,
                  type: hit.type,
                  id: hit.id,
                  to: hit.to,
                  title: hit.title,
                  meta: hit.meta,
                  mark: hit.mark,
                  excerpt: thing?.excerpt,
                  word:
                    thing?.type === 'communication'
                      ? thing.direction === 'sent'
                        ? 'Sent'
                        : 'Received'
                      : KIND_WORDS[hit.type].one,
                }
              }),
              // "All 23 people": the rest of a kind, its tab.
              ...(g.more > 0 && view === 'all'
                ? [
                    {
                      kind: 'all' as const,
                      key: `all:${g.type}`,
                      type: g.type,
                      title: `All ${g.rows.length + g.more} ${KIND_WORDS[g.type].many.toLocaleLowerCase()}`,
                    },
                  ]
                : []),
            ]),
            ...(pick?.makes && typing.length > 0 && !scoping
              ? [{ kind: 'new' as const, key: 'new', title: typing, label: pick.makes.label }]
              : []),
          ]
  // The debounced hits landing later keep it, or a row the keyboard already moved to would be lost
  // under the Enter about to choose it. A shorter result set must not leave it past the end.
  const active = picked.under === `${view}:${query}` ? picked.at : 0
  const at = Math.min(active, Math.max(rows.length - 1, 0))
  const setActive = (next: number) => {
    setPicked({ at: next, under: `${view}:${query}` })
    if (next >= rows.length - 3) readOn()
  }
  useEffect(() => {
    document.getElementById(optionId(at))?.scrollIntoView({ block: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionId is fixed by useId; only a move of the selection scrolls.
  }, [at])
  useEffect(() => {
    if (chosen) whyBox.current?.focus()
  }, [chosen])

  const settled = typing === debounced
  // How many match, said once the typing stops: the server's totals.
  const matched = pick
    ? hits.length
    : kindView
      ? (oneKind.data?.pages[0]?.groups[0]?.total ?? 0)
      : tab === 'action'
        ? doables
        : [...totals.values()].reduce((a, b) => a + b, scope === null ? doables : 0)
  const nothing = acting
    ? rows.length === 0
    : debounced.length > 0 &&
      !scoping &&
      results.isSuccess &&
      hits.length === 0 &&
      (doables === 0 || scope !== null)
  const sought = acting
    ? 'actions'
    : view === 'all'
      ? 'results'
      : tabWords(view).toLocaleLowerCase()
  // The rows shown may still answer the words before: past a moment it says so.
  const waiting =
    !acting &&
    (typing.length > 0 || pick !== undefined) &&
    !scoping &&
    !results.isError &&
    !(settled && results.isSuccess)
  const slow = useDelayed(300, waiting)
  // With nothing, what the page says: that nothing matches.
  const said = acting
    ? nothing
      ? `No actions match “${typing}”.`
      : `${doables} ${doables === 1 ? 'action' : 'actions'}`
    : slow
      ? 'Searching…'
      : !(settled && debounced.length > 0 && !scoping && results.isSuccess)
        ? ''
        : nothing
          ? `No ${sought} match “${debounced}”.`
          : `${matched} ${matched === 1 ? 'result' : 'results'}`
  // What a New from an empty result makes: the scoped kind, else a task.
  const newKind: ObjectType = scope ?? 'task'
  const creator = registry.creates.find((c) => c.kind === newKind)
  const canNew =
    !pick && !acting && (newKind === 'task' ? inbox.target !== null : creator !== undefined)
  const newLabel = `New ${KIND_WORDS[newKind].one.toLocaleLowerCase()}`
  // Set at the press: a second Enter can come before the first is drawn as on its way.
  const sent = useRef(false)
  const [make] = useState(() => makeOnce({ ids: {} }))
  const making = useMutation({
    mutationFn: (title: string) =>
      inbox.target!.submit(title, { projectId: null, date: null }, make),
    // `submit` refreshes the lists that now hold it itself.
    meta: { refresh: false, ownsError: true },
    onSuccess: (made) => {
      onClose()
      // Made from a search, which is no page's: it opens, a task in the inspector.
      navigate(made)
    },
    onError: () => {
      sent.current = false
    },
  })
  const makeNew = () => {
    if (newKind === 'task') {
      if (!inbox.target || sent.current) return
      sent.current = true
      making.mutate(typing)
    } else if (creator) {
      onClose()
      // Made from a search, which is no page's: it opens, as the task made here does.
      openNew(creator, { opens: true, name: typing })
    }
  }
  // What a pointer picks here leaves the typing where it was: in the box.
  const scopeTo = (type: ObjectType) => {
    setScope(type)
    setTab('all')
    setQuery('')
    box.current?.focus()
  }
  const showTab = (t: Tab) => {
    setTab(t)
    box.current?.focus()
  }
  // `typed`: from the keyboard, a hit for words not yet sent would be the previous words' (wait);
  // a pointer chooses what it can see.
  const open = (row: Row, beside: boolean, typed = false) => {
    if (row.kind === 'scope') return scopeTo(row.type)
    if (row.kind === 'all') return showTab(row.type)
    if (row.kind === 'action') {
      if (userId) recordAction(userId, row.action.id)
      // The palette is gone, and the focus back on what it was on, before the action is done: a
      // form it opens hands the focus back there in turn.
      flushSync(onClose)
      setTimeout(row.action.run)
      return
    }
    if (row.kind === 'hit' && typed && !settled) return
    if (row.kind === 'new') {
      if (!pick?.busy) pick?.makes?.run(row.title)
      return
    }
    if (pick) {
      if (row.kind !== 'hit') return
      if (pick.asksWhy === false) {
        if (!pick.busy) pick.onPick(hitsById.get(row.id)!, null)
        return
      }
      setWhy('')
      setChosen(hitsById.get(row.id)!)
      return
    }
    onClose()
    if (beside && row.kind !== 'place') inspector.show({ type: row.type, id: row.id })
    else navigate(row.to)
  }

  const intoOf = (row: Row | undefined) => {
    const thing = row?.kind === 'hit' ? hitsById.get(row.id) : undefined
    return thing && thing.id !== pick?.last?.id && pick?.drill?.into(thing) ? thing : null
  }
  const goInto = (thing: LinkCandidate) => {
    if (!pick?.busy) setInside(thing)
  }
  const comeBack = () => setInside(null)
  // Back from the next step, the box it left takes focus again, before the next key.
  const wasInside = useRef(false)
  useLayoutEffect(() => {
    if (wasInside.current && !inside) box.current?.focus()
    wasInside.current = inside !== null
  }, [inside])

  // The foot says only the keys that do something now.
  const current = rows[at]
  const legends: [string, string][] = []
  if (current) {
    legends.push([
      'Enter',
      current.kind === 'scope'
        ? 'Scope to it'
        : current.kind === 'new'
          ? (pick?.makes?.label ?? '')
          : pick
            ? 'Choose'
            : current.kind === 'place'
              ? 'Go'
              : current.kind === 'action'
                ? 'Run'
                : 'Open',
    ])
    if (!pick && (current.kind === 'hit' || current.kind === 'recent'))
      legends.push([keyLabel('Ctrl Enter'), 'Open beside'])
    if (intoOf(current)) legends.push(['→', 'Inside'])
  } else if (nothing && canNew) legends.push(['Enter', newLabel])
  if (!pick && scope === null && !acting && tabs.length > 2) legends.push(['Tab', 'Next kind'])
  if (scope !== null && nothing && !pick?.only) legends.push(['Tab', 'Search every kind'])
  if (!pick && scope === null && !acting && !scoping) legends.push(['>', 'Actions only'])
  if (scope === null && !acting && !scoping) legends.push(['/', 'Scope to a kind'])

  return (
    // `initialFocus`, not `autoFocus`: Radix moves focus itself on open, and would land on Close.
    <Modal
      title={pick?.title ?? 'Search everything'}
      onClose={onClose}
      initialFocus={box}
      palette={!pick}
      picker={pick !== undefined}
    >
      {pick?.drill && inside && pick.drill.step(inside, comeBack, onClose)}
      {/* Kept while the next step is shown: back, its words and place are as they were. */}
      <div className={pick?.drill && inside ? 'hidden' : 'contents'}>
        <div
          className={`flex items-center gap-2.5 border-b border-line px-4 ${pick ? 'h-11' : 'h-13'}`}
        >
          {pick ? (
            // A pick that goes into things is a move (Move to…), not a link: no link mark.
            !pick.drill && <LinkIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
          ) : (
            <PLACE_ICON.search size={20} aria-hidden="true" className="shrink-0 text-muted" />
          )}
          {scope && (
            <span
              className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-control px-2 text-meta font-medium ${KIND_TINT[scope]} ${KIND_ON_TINT[scope]}`}
            >
              <ScopeIcon type={scope} />
              {KIND_WORDS[scope].many}
            </span>
          )}
          {acting && (
            <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-control bg-hover px-2 text-meta font-medium text-ink">
              <ActionIcon size={12} aria-hidden="true" />
              Actions
            </span>
          )}
          <input
            ref={box}
            value={query}
            onChange={(e) => {
              const typed = e.target.value
              const only = !pick && !acting && scope === null && typed.startsWith('>')
              if (only) setActing(true)
              setQuery(only ? typed.slice(1).trimStart() : typed)
              setChosen(null)
              if (making.isError) making.reset()
            }}
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={rows.length > 0 ? optionId(at) : undefined}
            {...composing.bind}
            onKeyDown={(e) => {
              // Backspace on an empty box takes the scope off.
              if (
                e.key === 'Backspace' &&
                query === '' &&
                (scope !== null || acting) &&
                !pick?.only
              ) {
                e.preventDefault()
                setScope(null)
                setActing(false)
                return
              }
              // → at the end of the words goes into the row's thing, where it has a next step.
              const into = intoOf(rows[at])
              if (
                e.key === 'ArrowRight' &&
                into &&
                !e.altKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.shiftKey &&
                e.currentTarget.selectionStart === query.length
              ) {
                e.preventDefault()
                goInto(into)
                return
              }
              keys(e, {
                next: () => setActive(Math.min(at + 1, rows.length - 1)),
                previous: () => setActive(Math.max(at - 1, 0)),
                open: () => {
                  if (composing.composingNow(e)) return false
                  const row = rows[at]
                  if (row) open(row, false, true)
                  else if (nothing && typing && canNew) makeNew()
                },
                beside: () => {
                  const row = rows[at]
                  if (row && !pick) open(row, true, true)
                },
                tab: () => {
                  if (acting) return
                  if (scope !== null || tabs.length < 2 || pick)
                    return nothing && !pick?.only ? setScope(null) : false
                  setTab(nextTab(tabs, tab))
                },
                back: () => {
                  if (acting) return
                  if (scope !== null || tabs.length < 2 || pick) return false
                  setTab(nextTab(tabs, tab, true))
                },
              })
            }}
            placeholder={
              scope
                ? `Search ${KIND_WORDS[scope].many.toLocaleLowerCase()}`
                : pick
                  ? pick.title
                  : acting
                    ? 'What to do'
                    : phone
                      ? 'Search everything'
                      : 'Search, or type > for actions'
            }
            aria-label="Search"
            data-bare
            className={`h-9 min-w-0 flex-1 bg-transparent text-ink placeholder:text-muted max-lg:h-11 ${pick ? 'text-ui' : 'text-prose'}`}
          />
          {slow && (
            <span aria-hidden="true" className="shrink-0 text-meta text-muted">
              Searching…
            </span>
          )}
          {!pick && <kbd className={`${KEY} max-lg:hidden`}>Esc</kbd>}
          {/* A phone has no Esc: the full screen closes here. */}
          <button
            type="button"
            onClick={onClose}
            className="text-ui text-muted lg:hidden max-lg:tap"
          >
            Cancel
          </button>
        </div>

        {totals.size > 0 && scope === null && !acting && !scoping && !pick && (
          <div
            role="tablist"
            aria-label="Kinds"
            className="flex gap-0.5 overflow-hidden border-b border-line px-2.5 py-1.5 max-lg:flex-wrap"
          >
            {tabs.map((t) => {
              // Totals, from the server; a big one is said as 999+.
              const n =
                t === 'all'
                  ? [...totals.values()].reduce((a, b) => a + b, doables)
                  : t === 'action'
                    ? doables
                    : (totals.get(t) ?? 0)
              return (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  // Read as "Tasks, 12": the name and its total, one phrase.
                  aria-label={`${tabWords(t)}, ${n > 999 ? '999+' : n}`}
                  aria-selected={view === t}
                  aria-controls={listId}
                  tabIndex={-1}
                  onClick={() => showTab(t)}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-control px-2.5 text-meta font-medium whitespace-nowrap max-lg:tap ${
                    view === t ? 'chosen bg-select text-ink' : 'text-muted hover:bg-hover'
                  }`}
                >
                  {t === 'action' && <ActionIcon size={14} aria-hidden="true" />}
                  {t !== 'all' && t !== 'action' && <ScopeIcon type={t} size={14} />}
                  {tabWords(t)}
                  <span className="font-normal text-muted tabular-nums">
                    {n > 999 ? '999+' : n}
                  </span>
                </button>
              )
            })}
            {8 - totals.size > 0 && (
              <span className="inline-flex h-7 items-center px-2.5 text-meta text-muted whitespace-nowrap">
                {8 - totals.size} more kinds with nothing
              </span>
            )}
          </div>
        )}

        {/* Grey rows while the first answer for these words is out. */}
        {debounced.length > 0 &&
          !acting &&
          !scoping &&
          !results.isSuccess &&
          !results.isError &&
          hits.length === 0 && (
            <div className="px-1 py-1.5" aria-hidden="true">
              <SkeletonRows rows={3} />
            </div>
          )}
        {results.isError && !acting && (
          <p role="alert" className="px-4 py-3 text-ui text-stop-t">
            Search failed. Check that the server is running.
          </p>
        )}
        {nothing && (
          <div className="flex flex-col pb-1.5">
            <p className="px-4 pt-3 pb-2 text-ui text-ink">
              No {sought} match “{acting ? typing : debounced}”.
            </p>
            {/* The two next steps: a line each, the key at the end. */}
            {scope !== null && !pick?.only && (
              <NextStep
                icon={<PLACE_ICON.search size={16} />}
                keys="Tab"
                onClick={() => {
                  setScope(null)
                  box.current?.focus()
                }}
              >
                Search every kind
              </NextStep>
            )}
            {canNew && (
              <NextStep icon={<NewIcon size={16} />} keys="Enter" onClick={makeNew}>
                {newLabel} “{debounced}”
              </NextStep>
            )}
            {making.isError && (
              <p role="alert" className="px-4 pt-2 pb-1 text-ui text-stop-t">
                {refusalText(making.error) ?? 'Couldn’t add the task. Try again.'}
              </p>
            )}
          </div>
        )}

        <p className="sr-only" aria-live="polite">
          {said}
        </p>
        {/* The options are not buttons: focus stays in the box, and `aria-activedescendant` walks
          the list without adding a tab stop per result. */}
        <ul
          id={listId}
          role="listbox"
          aria-label={`Results, ${acting ? 'actions' : view === 'all' ? 'all kinds' : tabWords(view).toLocaleLowerCase()}`}
          onScroll={(e) => {
            const list = e.currentTarget
            if (list.scrollHeight - list.scrollTop - list.clientHeight < 80) readOn()
          }}
          className="max-h-[52vh] overflow-y-auto pb-1.5 max-lg:max-h-none max-lg:min-h-0 max-lg:flex-1"
        >
          {runs(rows).map((run) => {
            const label = runLabel(run, view, scope)
            const options = run.rows.map((row, j) => (
              <SearchRow
                key={row.key}
                row={row}
                words={row.kind === 'action' ? typing : debounced}
                id={optionId(run.start + j)}
                selected={
                  chosen ? row.kind === 'hit' && row.id === chosen.id : run.start + j === at
                }
                compact={pick !== undefined}
                // Under its kind's heading a result need not say the kind again.
                headed={label !== null && row.kind === 'hit'}
                {...(row.kind === 'hit' && row.id === pick?.last?.id
                  ? { apart: pick.last.mark }
                  : {})}
                onChoose={() => open(row, false)}
                {...(intoOf(row) ? { onInto: () => goInto(intoOf(row)!) } : {})}
                onHover={() => {
                  if (!chosen && run.start + j !== at) setActive(run.start + j)
                }}
              />
            ))
            if (!label) return options
            // By number: a name has spaces, which would end the id.
            const heading = `${base}-heading-${run.start}`
            return (
              <li key={run.key} role="presentation">
                <div id={heading} className="px-4 pt-2 pb-1 text-overline text-muted uppercase">
                  {label}
                </div>
                <ul role="group" aria-labelledby={heading}>
                  {options}
                </ul>
              </li>
            )
          })}
          {/* Two grey rows while the next page of a kind is on its way. */}
          {kindView && oneKind.isFetchingNextPage && (
            <li role="presentation" aria-hidden="true" className="px-1">
              <SkeletonRows rows={2} />
            </li>
          )}
        </ul>

        {pick && chosen ? (
          <div className="flex flex-col border-t border-line">
            <div className="flex h-12 items-center gap-2 pr-2 pl-3.5 max-lg:h-15">
              <input
                ref={whyBox}
                value={why}
                onChange={(e) => setWhy(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !composing.composingNow(e) && !pick.busy) {
                    e.preventDefault()
                    pick.onPick(chosen, why.trim() || null)
                  }
                }}
                {...composing.bind}
                aria-label="Why"
                placeholder="Why, in a line (optional)"
                data-bare
                className="min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-muted"
              />
              <button
                type="button"
                disabled={pick.busy}
                onClick={() => pick.onPick(chosen, why.trim() || null)}
                className={BUTTON.primary}
              >
                Link
                <kbd aria-hidden="true" className={`${KEY_ON_INK} max-lg:hidden`}>
                  Enter
                </kbd>
              </button>
            </div>
            {pick.error && (
              <p role="alert" className="px-3.5 pb-2.5 text-ui text-stop-t">
                {pick.error}
              </p>
            )}
          </div>
        ) : (
          <>
            {/* A pick that is the whole act says here why it did not take (a refused move). */}
            {pick?.error && (
              <p role="alert" className="border-t border-line px-3.5 py-2.5 text-ui text-stop-t">
                {pick.error}
              </p>
            )}
            {legends.length > 0 && (
              <div className="flex h-10 items-center gap-4 border-t border-line px-4 text-meta text-muted max-lg:hidden">
                {legends.map(([k, does]) => (
                  <Legend key={`${k}:${does}`} keys={k}>
                    {does}
                  </Legend>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

function Legend({ keys, children }: { keys: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <kbd className={KEY}>{keys}</kbd>
      {children}
    </span>
  )
}

/** One of the empty result's next steps: an icon, what it does, and its key at the end. */
function NextStep({
  icon,
  keys,
  onClick,
  children,
}: {
  icon: ReactNode
  keys: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mx-1.5 grid h-9 grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-control px-2.5 text-left text-ui text-ink hover:bg-hover max-lg:h-11"
    >
      <span aria-hidden="true" className="inline-grid place-items-center text-muted">
        {icon}
      </span>
      <span className="truncate">{children}</span>
      <kbd className={KEY}>{keys}</kbd>
    </button>
  )
}

/** The kind's icon in the kind's colour, at a chip's or a row's size. */
function ScopeIcon({ type, size = 12 }: { type: ObjectType; size?: 12 | 14 }) {
  const Icon = KIND_ICON[type]
  return <Icon size={size} aria-hidden="true" className={KIND_TEXT[type]} />
}

/** A kind's icon on its tint, the mark of a row whose kind has none of its own. */
export function KindBadge({ type }: { type: ObjectType }) {
  return (
    <span className={`inline-grid size-6 place-items-center rounded-control ${KIND_TINT[type]}`}>
      <ScopeIcon type={type} size={14} />
    </span>
  )
}

type Run = {
  key: string
  group: Row['kind']
  type?: ObjectType | undefined
  /** An action's group. */
  heading?: string
  start: number
  rows: Row[]
}

/** Consecutive rows of one group (hits by kind), and where the run starts in the flat list. */
function runs(rows: Row[]): Run[] {
  const out: Run[] = []
  rows.forEach((row, i) => {
    const type =
      row.kind === 'hit' || (row.kind === 'all' && row.type !== 'action')
        ? (row.type as ObjectType)
        : undefined
    const heading =
      row.kind === 'action'
        ? row.heading
        : row.kind === 'all' && row.type === 'action'
          ? 'Actions'
          : undefined
    const key = type ? `hit:${type}` : heading ? `action:${heading}` : row.kind
    const last = out[out.length - 1]
    if (last && last.key === key) last.rows.push(row)
    else
      out.push({
        key,
        group: row.kind === 'all' ? 'hit' : row.kind,
        type,
        start: i,
        rows: [row],
        ...(heading && { heading }),
      })
  })
  return out
}

function runLabel(run: Run, view: Tab, scope: ObjectType | null): string | null {
  if (run.heading) return run.heading
  if (run.group === 'recent') return 'Recent'
  if (run.group === 'place') return 'Go to'
  if (run.group === 'scope') return 'Only'
  if (run.type && view === 'all' && scope === null) return KIND_WORDS[run.type].many
  return null
}

function SearchRow({
  row,
  words,
  id,
  selected,
  compact,
  headed,
  onChoose,
  onHover,
  onInto,
  apart,
}: {
  row: Row
  id: string
  /** The picker's last row, under a line, with this mark in place of its own. */
  apart?: ReactNode
  /** What was typed, marked where a title matches it. */
  words: string
  selected: boolean
  /** The narrower picker: no word column, the fact at its own width. */
  compact: boolean
  /** Below a heading that names its kind. */
  headed: boolean
  onChoose: () => void
  /** The pointer moved on it. A row that comes under a still pointer is not chosen by it. */
  onHover: () => void
  /** Its next step, where it has one: the "›" at the row's end. */
  onInto?: () => void
}) {
  // Read as "name, fact, kind", from the columns as drawn: the fact is a module's own
  // component, so its words are only known once it is on the page.
  const said = useRef<HTMLLIElement>(null)
  const [label, setLabel] = useState<string | undefined>(undefined)
  useLayoutEffect(() => {
    const parts = [...(said.current?.querySelectorAll('[data-said]') ?? [])]
      .map(spoken)
      .filter((t) => t.length > 0)
    setLabel(parts.length > 0 ? parts.join(', ') : undefined)
  }, [row, words])
  // On a phone every row is 44, with or without its "›".
  const shared = `grid min-h-10 cursor-pointer items-center gap-x-3 px-4 text-ui text-ink max-lg:min-h-11 ${
    selected ? 'bg-select' : ''
  }`
  if (row.kind === 'scope')
    return (
      <li
        id={id}
        role="option"
        aria-selected={selected}
        onClick={onChoose}
        onMouseMove={onHover}
        className={`${shared} grid-cols-[24px_minmax(0,1fr)]`}
      >
        <KindBadge type={row.type} />
        <span>{KIND_WORDS[row.type].many}</span>
      </li>
    )
  if (row.kind === 'place')
    return (
      <li
        id={id}
        role="option"
        aria-selected={selected}
        onClick={onChoose}
        onMouseMove={onHover}
        className={`${shared} grid-cols-[24px_minmax(0,1fr)_auto]`}
      >
        <span className="inline-grid size-6 place-items-center text-muted">{row.icon}</span>
        <span className="truncate">{row.title}</span>
        {/* No key hints on a phone. */}
        <kbd className={`${KEY} max-lg:hidden`}>{row.hint}</kbd>
      </li>
    )
  if (row.kind === 'action') {
    const Icon = row.action.icon
    return (
      <li
        id={id}
        role="option"
        aria-selected={selected}
        data-search-action={row.action.id}
        onClick={onChoose}
        onMouseMove={onHover}
        className={`${shared} grid-cols-[24px_minmax(0,1fr)_auto_auto]`}
      >
        <span
          className={`inline-grid size-6 place-items-center ${row.action.stop ? 'text-stop-t' : 'text-muted'}`}
        >
          <Icon size={16} aria-hidden="true" />
        </span>
        <span className="truncate">
          <Matched text={row.action.label} words={words} />
        </span>
        <span className="text-meta text-muted">{row.on}</span>
        <span className="flex gap-1 max-lg:hidden">
          {row.action.keys &&
            keyLabel(row.action.keys)
              .split(/[+ ]/)
              .map((k) => (
                <kbd key={k} className={KEY}>
                  {k}
                </kbd>
              ))}
        </span>
      </li>
    )
  }
  if (row.kind === 'new')
    return (
      <li
        id={id}
        role="option"
        aria-selected={selected}
        onClick={onChoose}
        onMouseMove={onHover}
        className={`${shared} grid-cols-[24px_minmax(0,1fr)]`}
      >
        <span aria-hidden="true" className="inline-grid size-6 place-items-center text-muted">
          <NewIcon size={16} />
        </span>
        <span className="truncate">
          {row.label} “{row.title}”
        </span>
      </li>
    )
  if (row.kind === 'all')
    return (
      <li
        id={id}
        role="option"
        aria-label={`${row.title}, switch to ${tabWords(row.type)}`}
        aria-selected={selected}
        data-search-all={row.type}
        onClick={onChoose}
        onMouseMove={onHover}
        className={`${shared} grid-cols-[24px_minmax(0,1fr)] text-muted`}
      >
        <span />
        <span className="text-meta">{row.title}</span>
      </li>
    )
  if (row.kind === 'recent')
    return (
      <li
        id={id}
        role="option"
        aria-selected={selected}
        onClick={onChoose}
        onMouseMove={onHover}
        className={`${shared} grid-cols-[24px_minmax(0,1fr)_92px]`}
      >
        <KindBadge type={row.type} />
        <span className="truncate">
          <Matched text={row.title} words={words} />
        </span>
        <span className="text-meta text-muted">{KIND_WORDS[row.type].one}</span>
      </li>
    )
  const why = compact ? undefined : row.excerpt
  // A message's direction is not in the heading, so it stays.
  const saidAbove = headed && row.word === KIND_WORDS[row.type].one
  return (
    <li
      ref={said}
      id={id}
      role="option"
      aria-label={label}
      data-search-result={row.id}
      aria-selected={selected}
      onClick={onChoose}
      onMouseMove={onHover}
      className={`${shared} ${apart ? 'border-t border-line' : ''} ${why ? 'py-1.5' : ''} ${
        compact
          ? onInto
            ? 'grid-cols-[24px_minmax(0,1fr)_minmax(0,max-content)_24px] pr-2'
            : 'grid-cols-[24px_minmax(0,1fr)_minmax(0,max-content)]'
          : // A phone's row is two lines: its name, then its fact and its kind.
            'grid-cols-[24px_minmax(0,1fr)_180px_92px] max-lg:grid-cols-[24px_minmax(0,1fr)_auto] max-lg:py-1.5'
      }`}
    >
      {/* A phone's two-line row hangs its mark at the top; a picker's row is one line. */}
      <span
        className={`inline-grid size-6 place-items-center ${
          compact ? '' : `${why ? 'max-lg:row-span-3' : 'max-lg:row-span-2'} max-lg:self-start`
        }`}
      >
        {apart ?? row.mark ?? <KindBadge type={row.type} />}
      </span>
      <span
        data-said
        title={row.title}
        className={`truncate ${compact ? '' : 'max-lg:col-span-2'}`}
      >
        <Matched text={row.title} words={words} />
      </span>
      {why && (
        // Under the name: on a wide row, after the other columns in the grid's order.
        <span
          data-said
          data-search-why
          className="col-start-2 col-end-[-1] truncate text-meta text-muted lg:order-last"
        >
          <Matched text={why} words={words} />
        </span>
      )}
      <span
        data-said
        // The fact cuts itself short; in a picker's narrow row it leaves the name about half.
        className={`flex min-w-0 text-muted ${compact ? 'max-w-34' : 'max-lg:text-meta'}`}
      >
        {row.meta}
      </span>
      {/* The picker has no room for the word; its icon is aria-hidden, so the word is still said. */}
      {compact ? (
        <span data-said className="sr-only">
          {row.word}
        </span>
      ) : (
        <span data-said className={`text-meta text-muted ${saidAbove ? 'max-lg:sr-only' : ''}`}>
          {row.word}
        </span>
      )}
      {onInto && (
        // A pointer's way in; the keyboard's is →, from the box, which keeps focus.
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Inside “${row.title}”`}
          title="Inside  →"
          onClick={(e) => {
            e.stopPropagation()
            onInto()
          }}
          className="inline-grid size-6 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink max-lg:tap"
        >
          <ForwardIcon size={16} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

/**
 * A title with what was typed marked in it: each word typed, wherever it falls, in the
 * row's 500 weight; the rest as it is.
 */
export function Matched({ text, words }: { text: string; words: string }) {
  const typed = words
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 0)
  if (typed.length === 0) return text
  const lower = text.toLocaleLowerCase()
  const marked = new Array<boolean>(text.length).fill(false)
  for (const word of typed)
    for (let from = lower.indexOf(word); from >= 0; from = lower.indexOf(word, from + 1))
      marked.fill(true, from, from + word.length)
  const parts: { text: string; marked: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const last = parts.at(-1)
    if (last && last.marked === marked[i]) last.text += text[i]
    else parts.push({ text: text[i]!, marked: marked[i]! })
  }
  return parts.map((p, i) =>
    p.marked ? (
      <mark key={i} className="bg-transparent font-medium text-ink">
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  )
}

/** An element's words as a screen reader has them: what is aria-hidden left out. */
function spoken(el: Element): string {
  const copy = el.cloneNode(true) as Element
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
}
