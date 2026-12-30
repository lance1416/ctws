import {
  api,
  type EarlierResponse,
  idFrom,
  type MeetingId,
  type MeetingOccurrence,
  type NoteId,
  taskId,
} from '@ctws/contracts'
import { lineTask, lineWords, taskTag } from '@ctws/core'
import {
  queryOptions,
  useMutation,
  usePrefetchQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { isFirstRead, isUnread } from '../../../platform/http/gone'
import { call } from '../../../platform/http/api'
import { newUuid } from '../../../platform/http/saveEditor'
import { isOffline, OFFLINE_WHY } from '../../../platform/http/online'
import { refusalText } from '../../../platform/http/retry'
import { shortDay, ymd } from '../../../platform/time/dates'
import { ActionMenu } from '../../../platform/ui/ActionMenu'
import { AllHere } from '../../../platform/ui/AllHere'
import { BlockFailed } from '../../../platform/ui/Block'
import { useHoldsBelow } from '../../../platform/ui/InOrder'
import { KIND_ICON } from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { useUndo } from '../../../platform/ui/undo'
import { Waiting } from '../../../platform/ui/Waiting'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useIsInPanel, useShowInInspector } from '../../../shell/inspector'
import { MentionChip, useLineTask } from '../../../shell/links'
import { meetingKeys, seriesNotesQuery } from '../api'
import { type AtLine, occurrencePath } from '../logic/id'
import { PageCard } from './PageCard'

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

/** An item's own words, without the task it is tagged with. */
const wordsOf = (item: Item) => taskTag(item.text)?.line ?? lineWords(item.text)

const keyOf = (noteId: NoteId, item: Item) => `${noteId}:${item.line}`

/**
 * What the notes of a repeating meeting's earlier dates left unticked, the latest first. The box
 * ticks it in that date's notes, and its words open them there; nothing is copied into this one's. Not there with nothing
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
  const isReading = isFirstRead(open)
  useHoldsBelow(isReading)
  if (isReading) return <Waiting />
  return (
    <>
      {isUnread(open) ? (
        <PageCard title="From earlier">
          <BlockFailed what="earlier items" onRetry={() => void open.refetch()} />
        </PageCard>
      ) : (
        <Open meeting={m} groups={open.data ?? []} />
      )}
      {children}
    </>
  )
}

function Open({ meeting: m, groups }: { meeting: MeetingOccurrence; groups: readonly Group[] }) {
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
      say.offer({
        said: `Marked “${wordsOf(item)}” done`,
        undo: async () => {
          await call(api.notes.tickItem, { params: { id: noteId }, body: { ...item, done: false } })
          mark(keyOf(noteId, item), false)
          await reread()
        },
      })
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

  const show = useShowInInspector()
  const navigate = useNavigate()
  const make = useLineTask(
    { projectId: m.projectId, from: { type: 'meeting', id: m.meetingId } },
    (id) => show({ type: 'task', id }),
  )
  /** The task made of an item, and its mention after the item's words in that date's notes. */
  const makeTask = (noteId: NoteId, item: Item, title: string) => {
    const id = newUuid()
    const body = { ...item, taskId: idFrom(taskId, id), title }
    const mention = (): void =>
      void call(api.notes.itemTask, { params: { id: noteId }, body })
        .then(reread)
        .catch((error: unknown) => say.failed(mention, refusalText(error)))
    make?.({ id, title }, (isMade) => {
      if (isMade) mention()
    })
  }

  const total = groups.reduce((n, g) => n + g.items.length, 0)
  if (total === 0) return null
  const short = (phone || panel) && !all && total > SHOWN
  return (
    <PageCard title="From earlier" count={total}>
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
                  const words = wordsOf(item)
                  const tag = taskTag(item.text)
                  const task = lineTask(item.text)
                  const to = occurrencePath(g.meetingId, g.recurrenceId)
                  const at: AtLine = { line: item.line }
                  return (
                    <li key={item.line} className="flex items-start pr-2 pl-4">
                      <label className="mt-2.5 grid shrink-0 cursor-pointer max-lg:mt-3.5 max-lg:tap">
                        <input
                          type="checkbox"
                          aria-label={words}
                          checked={isTicked}
                          onChange={() => {
                            if (!isTicked) press({ noteId: g.noteId, item })
                          }}
                          className="relative size-4 cursor-pointer accent-ink"
                        />
                      </label>
                      <span className="flex min-w-0 flex-1 flex-wrap items-center">
                        <Link
                          to={to}
                          state={at}
                          className={`min-w-0 ${tag ? '' : 'flex-1'} py-2 pl-2.5 text-ui [overflow-wrap:anywhere] hover:underline focus-visible:underline max-lg:py-3 max-lg:text-row ${isTicked ? 'text-muted line-through' : 'text-ink'}`}
                        >
                          {words}
                        </Link>
                        {tag && (
                          <span className="flex min-w-0 py-1 pl-1 max-lg:[&>button]:tap">
                            <MentionChip type="task" id={tag.id} words={tag.name} line={tag.line} />
                          </span>
                        )}
                      </span>
                      <ActionMenu
                        label={`More for ${words}`}
                        about={{ title: words, says: day }}
                        className="mt-0.5 shrink-0"
                        groups={[
                          [
                            ...(make && task
                              ? [
                                  {
                                    label: 'Make a task',
                                    icon: KIND_ICON.task,
                                    run: () => makeTask(g.noteId, item, task),
                                  },
                                ]
                              : []),
                            {
                              label: `Open the notes of ${day}`,
                              icon: KIND_ICON.note,
                              run: () => void navigate(to, { state: at }),
                            },
                          ],
                        ]}
                      />
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
      {short && <AllHere count={total} words="items" onPress={() => setAll(true)} />}
    </PageCard>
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
