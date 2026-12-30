import {
  api,
  type EarlierResponse,
  type MeetingId,
  type MeetingOccurrence,
  type NoteId,
} from '@ctws/contracts'
import { lineWords } from '@ctws/core'
import {
  queryOptions,
  useMutation,
  usePrefetchQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { call } from '../../../platform/http/api'
import { isOffline, OFFLINE_WHY } from '../../../platform/http/online'
import { refusalText } from '../../../platform/http/retry'
import { shortDay, ymd } from '../../../platform/time/dates'
import { AllHere } from '../../../platform/ui/AllHere'
import { BlockFailed } from '../../../platform/ui/Block'
import { usePhone } from '../../../platform/ui/phone'
import { useUndo } from '../../../platform/ui/undo'
import { Waiting } from '../../../platform/ui/Waiting'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useIsInPanel } from '../../../shell/inspector'
import { meetingKeys, seriesNotesQuery } from '../api'
import { occurrencePath } from '../logic/id'

type Group = EarlierResponse['groups'][number]
type Item = Group['items'][number]

/** A phone and the panel show this many before "All 7", so that the notes start near the top. */
const SHOWN = 3
/** How long one just ticked stays, struck through, before it leaves the list. */
const STAYS_MS = 1000

const leftOpenQuery = (meetingId: MeetingId, recurrenceId: string) =>
  queryOptions({
    queryKey: [...meetingKeys.notes(meetingId), 'open', recurrenceId],
    queryFn: async ({ signal }) =>
      (
        await call(
          api.notes.earlier,
          { query: { view: 'earlier', meetingId, recurrenceId } },
          { signal },
        )
      ).groups,
  })

const keyOf = (noteId: NoteId, item: Item) => `${noteId}:${item.line}`

/**
 * What the notes of a repeating meeting's earlier dates left unticked, the latest first. A tick
 * here is a tick in that date's notes; nothing is copied into this one's. Not there with nothing
 * left. Its own notes, `children`, are under it, and wait for it: come later, it would push them
 * from under the finger.
 */
export function FromEarlier({
  meeting: m,
  children,
}: {
  meeting: MeetingOccurrence
  children: ReactNode
}) {
  const open = useQuery({
    ...leftOpenQuery(m.meetingId, m.recurrenceId),
    enabled: m.rrule !== null,
  })
  // Read beside it, not after it.
  usePrefetchQuery(seriesNotesQuery(m.meetingId))
  if (open.isLoading && open.failureCount === 0) return <Waiting />
  return (
    <>
      {open.isLoadingError ? (
        <Card>
          <BlockFailed what="earlier items" onRetry={() => void open.refetch()} />
        </Card>
      ) : (
        <Open groups={open.data ?? []} />
      )}
      {children}
    </>
  )
}

function Open({ groups }: { groups: readonly Group[] }) {
  const qc = useQueryClient()
  const say = useUndo()
  const phone = usePhone()
  const panel = useIsInPanel()
  const today = useAccountToday()
  const zone = useTimeZone()
  const [all, setAll] = useState(false)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const mark = (key: string, on: boolean) =>
    setTicked((was) => new Set(on ? [...was, key] : [...was].filter((k) => k !== key)))
  // The dates' own notes are read again with it.
  const reread = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: [...meetingKeys.all, 'notes'] }),
      qc.invalidateQueries({ queryKey: ['notes'] }),
    ])
  const tick = useMutation({
    mutationFn: async ({ noteId, item }: { noteId: NoteId; item: Item }) => {
      await call(api.notes.tickItem, { params: { id: noteId }, body: item })
      await new Promise((done) => setTimeout(done, STAYS_MS))
    },
    // Read again once it has been seen ticked.
    meta: { refresh: false, ownsError: true },
    onError: (error, asked) => say.failed(() => press(asked), refusalText(error)),
    onSettled: async (_, _error, { noteId, item }) => {
      await reread()
      mark(keyOf(noteId, item), false)
    },
  })
  const press = (asked: { noteId: NoteId; item: Item }) => {
    if (isOffline()) return say.failed(() => {}, OFFLINE_WHY)
    mark(keyOf(asked.noteId, asked.item), true)
    tick.mutate(asked)
  }

  const total = groups.reduce((n, g) => n + g.items.length, 0)
  if (total === 0) return null
  const short = (phone || panel) && !all && total > SHOWN
  return (
    <Card count={total}>
      <div className="flex flex-col py-1.5">
        {(short ? firstOf(groups, SHOWN) : groups).map((g) => {
          const day = shortDay(
            g.heldAt ? ymd(new Date(g.heldAt), zone) : g.recurrenceId.slice(0, 10),
            today,
          )
          return (
            <section key={g.noteId} aria-label={day}>
              <h3 className="px-4 pt-1.5 pb-0.5 text-overline text-muted uppercase">
                <Link
                  to={occurrencePath(g.meetingId, g.recurrenceId)}
                  className="hover:text-ink hover:underline max-lg:tap"
                >
                  {day}
                </Link>
              </h3>
              <ul>
                {g.items.map((item) => {
                  const isTicked = ticked.has(keyOf(g.noteId, item))
                  return (
                    <li key={item.line}>
                      <label className="flex min-h-9 cursor-pointer items-start gap-2.5 px-4 py-2 text-ui max-lg:text-row text-ink hover:bg-hover max-lg:min-h-11 max-lg:py-3">
                        <input
                          type="checkbox"
                          checked={isTicked}
                          onChange={() => {
                            if (!isTicked) press({ noteId: g.noteId, item })
                          }}
                          className="mt-0.5 size-4 shrink-0 cursor-pointer accent-ink"
                        />
                        <span
                          className={`min-w-0 [overflow-wrap:anywhere] ${isTicked ? 'text-muted line-through' : ''}`}
                        >
                          {lineWords(item.text)}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
      {short && <AllHere count={total} words="items" onPress={() => setAll(true)} />}
    </Card>
  )
}

/** The page's card, its head as the connections'. In the inspector a part of the one column. */
function Card({ count, children }: { count?: number; children: ReactNode }) {
  const head = useId()
  const panel = useIsInPanel()
  return (
    <section
      aria-labelledby={head}
      className={`min-w-0 [--edge:1rem] ${panel ? 'border-t border-line' : 'overflow-hidden rounded-container border border-line bg-panel'}`}
    >
      <div className="flex min-h-11 items-center gap-2 border-b border-line px-4">
        <h2 id={head} tabIndex={-1} className="text-head text-ink focus:outline-none">
          From earlier
        </h2>
        {count !== undefined && (
          <span data-count className="text-meta text-muted tabular-nums">
            {count}
          </span>
        )}
      </div>
      {children}
    </section>
  )
}

/** The first `n` items, in their groups. */
function firstOf(groups: readonly Group[], n: number): Group[] {
  let left = n
  return groups.flatMap((g) => {
    const items = g.items.slice(0, left)
    left -= items.length
    return items.length > 0 ? [{ ...g, items }] : []
  })
}
