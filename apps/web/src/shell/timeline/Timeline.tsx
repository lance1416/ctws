import {
  api,
  type Channel,
  type ObjectType,
  type TimelineEntry,
  type TimelineKind,
} from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { firstLine, fromLinkWords, linkWords, messageName, messageWay } from '@ctws/core'
import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query'
import { Fragment, useId, useState, type ReactNode } from 'react'
import { isFirstRead, isUnread } from '../../platform/http/gone'
import { call } from '../../platform/http/api'
import { monthDay, monthTitle, shortDay, ymd } from '../../platform/time/dates'
import { lasted } from '../../platform/time/lengths'
import { BlockFailed } from '../../platform/ui/Block'
import { dayColumn } from '../../platform/ui/columns'
import { tabKeys } from '../../platform/ui/choiceKeys'
import {
  DoneIcon,
  DurationIcon,
  FileIcon,
  KIND_ICON,
  WebAddressIcon,
  messageIcon,
} from '../../platform/ui/icons'
import { useHoldsBelow } from '../../platform/ui/InOrder'
import { KIND_TEXT, KIND_TINT } from '../../platform/ui/kinds'
import { decoded } from '../../platform/ui/url'
import { useAccountToday, useTimeZone } from '../auth'
import type { ChangeLine, RelationContribution } from '../contract'
import { useRegistry } from '../registry'
import { DoneBy, MadeBy, type Signed } from '../teams/MadeBy'
import { messageParties } from './messageParties'
import { ABOVE_ENTRY, DeletedSince, EntryTitle, ThingNamed } from './ThingNamed'

type Thing = { type: ObjectType; id: string }
/** Who or what a line names; an address with no card is only its words. */
type Named = ((Thing & { deleted?: true | undefined }) | { type: 'address'; address: string }) & {
  name: string
}

/** Months a full timeline shows at first, and adds a press at a time. */
const MONTHS_AT_ONCE = 3

/** What the timeline's tabs narrow it to: every kind, or one. */
const FILTERS = [
  { id: 'all', label: 'All', kinds: undefined, none: 'Nothing here yet.' },
  { id: 'message', label: 'Messages', kinds: ['message'], none: 'No messages yet.' },
  { id: 'meeting', label: 'Meetings', kinds: ['meeting'], none: 'No meetings held yet.' },
  { id: 'change', label: 'Changes', kinds: ['change'], none: 'No changes yet.' },
] as const satisfies readonly {
  id: string
  label: string
  kinds: readonly TimelineKind[] | undefined
  /** Said where there is none. */
  none: string
}[]
type Filter = (typeof FILTERS)[number]

export const timelineKeys = {
  all: ['timeline'] as const,
  of: (t: Thing, kinds = 'all') => ['timeline', t.type, t.id, kinds] as const,
}

/** A thing's timeline, newest first: its first page, which is the most anyone reads here. */
const timelineQuery = (thing: Thing, filter: Filter) =>
  queryOptions({
    queryKey: timelineKeys.of(thing, filter.id),
    queryFn: ({ signal }) =>
      call(
        api.timeline.of,
        {
          query: {
            type: thing.type,
            id: thing.id,
            ...(filter.kinds ? { kinds: filter.kinds.join(',') } : {}),
          },
        },
        { signal },
      ),
  })

/** Starts what a thing's timeline reads first (All), before its page is drawn. */
export function prefetchTimeline(qc: QueryClient, thing: Thing): void {
  void qc.prefetchQuery(timelineQuery(thing, FILTERS[0]))
}

/**
 * A thing's timeline: what happened to it and what was said, held or written about it, newest
 * first. A change is said by the module that owns the thing; the rest the shell says alike for
 * every kind. With `filters`, a page's timeline is narrowed to one kind by its tabs. In a team each
 * change has its person and its time, and `made` is said over them: who made the thing and who
 * changed it last.
 */
export function Timeline({
  of,
  made,
  filters = false,
}: {
  of: Thing
  made?: Signed
  filters?: boolean
}) {
  const [filter, setFilter] = useState<Filter>(FILTERS[0])
  const shown = useId()
  const entries = useQuery(timelineQuery(of, filter))
  useHoldsBelow(isFirstRead(entries))
  const timeZone = useTimeZone()
  const today = useAccountToday()
  const describeChange = useRegistry().relationFor(of.type).describeChange
  // The last three months first, by month; the rest a press away.
  const [months, setMonths] = useState(MONTHS_AT_ONCE)
  // A change its module has no words for is not shown, nor a month of them.
  const all = (entries.data?.entries ?? []).flatMap((entry) => {
    const line = lineOf(entry, of, describeChange, timeZone, today)
    return line ? [{ ...entry, line }] : []
  })
  const monthOf = (entry: TimelineEntry) => ymd(new Date(entry.at), timeZone).slice(0, 7)
  // Under a month's name, which has the year, a day goes without it.
  const dayOf = (entry: TimelineEntry) => monthDay(ymd(new Date(entry.at), timeZone))
  const dayWidth = dayColumn(all.map(dayOf), 3.25)
  const kept = [...new Set(all.map(monthOf))].slice(0, months)
  const sections = kept.map((month) => ({
    month,
    title: monthTitle(month),
    entries: all.filter((e) => monthOf(e) === month),
  }))
  const hidden = all.length - sections.reduce((n, s) => n + s.entries.length, 0)
  // Nothing at all to show: no head over an empty list. A tab with nothing keeps its head,
  // so the other tabs stay in reach.
  if (filter.id === 'all' && entries.data && all.length === 0) return null
  return (
    <section aria-labelledby="timeline-head" className="@container/timeline flex flex-col gap-2">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id="timeline-head" className="text-ui font-medium text-ink">
          Timeline
        </h3>
        {filters && (
          // Views of the entries below: tabs, one Tab stop, the arrows switching.
          <div
            role="tablist"
            aria-label="Show"
            onKeyDown={tabKeys}
            className="flex flex-wrap gap-0.5 @max-[440px]/timeline:order-last @max-[440px]/timeline:basis-full max-lg:order-last max-lg:basis-full"
          >
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter.id === f.id}
                aria-controls={shown}
                tabIndex={filter.id === f.id ? 0 : -1}
                onClick={() => setFilter(f)}
                className="inline-flex h-7 items-center gap-1.5 rounded-control px-2.5 text-meta font-medium text-muted max-lg:tap hover:bg-hover hover:text-ink aria-selected:chosen aria-selected:bg-select aria-selected:text-ink"
              >
                {f.id !== 'all' && f.id !== 'change' && <FilterIcon kind={f.id} />}
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {made && <MadeBy of={made} className="-mt-1 mb-2" />}
      {/* What the tabs show: Tab goes from the chosen tab to here. */}
      <div
        id={shown}
        // A month's name is nearer its own rows than the month before's last.
        className="flex flex-col gap-6"
        {...(filters
          ? { role: 'tabpanel', tabIndex: 0, 'aria-label': `${filter.label} in the timeline` }
          : {})}
      >
        {isUnread(entries) ? (
          <BlockFailed what="timeline" onRetry={() => void entries.refetch()} />
        ) : (
          <DeletedSince value={entries.data?.deleted ?? []}>
            {entries.data && all.length === 0 && (
              <p className="text-ui text-muted">{filter.none}</p>
            )}
            {sections.map((section) => (
              <section
                key={section.month}
                aria-label={section.title}
                className="flex flex-col gap-3"
              >
                <h4 className="text-overline text-muted uppercase">{section.title}</h4>
                <ol className="flex flex-col gap-3">
                  {section.entries.map((entry, i) => {
                    const { line } = entry
                    const kind = line.kind ?? of.type
                    const by = entry.kind === 'change' ? entry.by : null
                    return (
                      <li
                        key={`${entry.at}-${i}`}
                        data-timeline-entry={entry.kind}
                        // On a phone the whole of it is one press.
                        className={`relative grid grid-cols-[auto_24px_minmax(0,1fr)] items-start gap-x-2.5 text-ui max-lg:min-h-11 ${by ? 'pb-2' : ''}`}
                      >
                        <time
                          dateTime={entry.at}
                          style={dayWidth}
                          className="pt-1 font-mono text-meta whitespace-nowrap text-muted tabular-nums"
                        >
                          {dayOf(entry)}
                        </time>
                        <span
                          aria-hidden="true"
                          className={`inline-grid size-6 place-items-center rounded-control ${KIND_TINT[kind]} ${KIND_TEXT[kind]}`}
                        >
                          {line.mark}
                        </span>
                        <div className="flex min-w-0 flex-col gap-1 pt-0.5">
                          <span className="min-w-0 text-ink">{line.text}</span>
                          {line.more}
                          {by && (
                            <span className="flex min-w-0 items-center gap-3">
                              <DoneBy who={by} />
                              <span className="shrink-0 font-mono text-meta text-muted tabular-nums">
                                {clockTime(new Date(entry.at), timeZone)}
                              </span>
                            </span>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </section>
            ))}
            {hidden > 0 && (
              <button
                type="button"
                onClick={() => setMonths(months + MONTHS_AT_ONCE)}
                className="self-start pl-[calc(52px+24px+1.25rem)] text-meta text-muted hover:text-ink"
              >
                Earlier months ({hidden})
              </button>
            )}
          </DeletedSince>
        )}
      </div>
    </section>
  )
}

function FilterIcon({ kind }: { kind: 'message' | 'meeting' }) {
  const Icon = KIND_ICON[kind === 'message' ? 'communication' : 'meeting']
  return (
    <Icon
      size={14}
      aria-hidden="true"
      className={KIND_TEXT[kind === 'message' ? 'communication' : 'meeting']}
    />
  )
}

/** "harbour-lane.example/letter.pdf" from an attached link: its host and the last of its path. */
const attachmentWords = (url: string) => {
  try {
    const u = new URL(url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    return last ? decoded(last) : u.host
  } catch {
    return url
  }
}

/** A link whose path ends in a file's name (`letter.pdf`) is a file, and wears a file's icon. */
const isFile = (url: string) => {
  try {
    return /\.[a-z0-9]{2,5}$/i.test(new URL(url).pathname)
  } catch {
    return false
  }
}

/** An attached link, drawn only for http(s): anything else is shown as its words. */
const linkable = (url: string) => /^https?:\/\//i.test(url)

/** How a message went, by its channel: "Email", "Call". */
const CHANNEL_WORDS: Record<Channel, string> = {
  email: 'Email',
  call: 'Call',
  message: 'Message',
  in_person: 'In person',
  other: 'Other',
}

/** A mention as notes store it, `[@Mira Chen](ctws://person/…)`: its name is what is shown. */
const MENTION = /\[@((?:\\.|[^\]\\\n])+)\]\(ctws:\/\/[^)\s]*\)/g

/** A stretch of a text as words: a mention by its name, a link by its words. */
export const plainWords = (text: string) =>
  linkWords(text.replace(MENTION, (_, name: string) => fromLinkWords(name)))

/** One line: its mark (on its kind's colour), what it says, and what follows under it. */
type Line = ChangeLine & { more?: ReactNode }

/** Names in a row, each opening its thing; the one whose timeline it is, by its name alone. */
function Names({ word, list, of }: { word: string; list: readonly Named[]; of: Thing }) {
  return (
    <span>
      {word}{' '}
      {list.map((n, i) => (
        <Fragment key={n.type === 'address' ? n.address : `${n.type}:${n.id}`}>
          {i > 0 && ', '}
          {n.type === 'address' || (n.type === of.type && n.id === of.id) ? (
            n.name
          ) : n.deleted ? (
            <span title="Deleted">{n.name}</span>
          ) : (
            <ThingNamed type={n.type} id={n.id}>
              {n.name}
            </ThingNamed>
          )}
        </Fragment>
      ))}
    </span>
  )
}

/** What one entry says: a change in its module's words, the rest in the shell's. */
function lineOf(
  entry: TimelineEntry,
  of: Thing,
  describeChange: RelationContribution['describeChange'],
  timeZone: string,
  today: string,
): Line | null {
  switch (entry.kind) {
    case 'change':
      return describeChange?.(entry.event, timeZone, today) ?? null
    case 'message': {
      const m = entry.message
      const Icon = messageIcon(m.channel, m.direction)
      const what = messageName(m)
      const stood = messageParties(m.channel, m.parties)
      return {
        mark: <Icon size={14} />,
        kind: 'communication',
        text: (
          <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <span className="min-w-0">
              <span className="sr-only">{`${messageWay(m.channel, m.direction)}: `}</span>
              <EntryTitle type="communication" id={m.id}>
                {what}
              </EntryTitle>
            </span>
            {m.answeredAt && (
              <span className="inline-flex h-5.5 shrink-0 items-center gap-1 rounded-control bg-go-bg px-2 text-meta text-go-t">
                <DoneIcon size={12} aria-hidden="true" />
                Replied {shortDay(ymd(new Date(m.answeredAt), timeZone), today)}
              </span>
            )}
          </span>
        ),
        more: (
          <>
            <span className="flex flex-wrap items-center gap-x-3 text-meta text-muted *:min-w-0">
              <span>{CHANNEL_WORDS[m.channel]}</span>
              {stood.map((line) => (
                <Names key={line.word} word={line.word} list={line.people} of={of} />
              ))}
            </span>
            {m.excerpt && <span className="line-clamp-3 text-muted">{linkWords(m.excerpt)}</span>}
            {m.attachments.length > 0 && (
              <span className="flex flex-wrap gap-1.5">
                {m.attachments.map((url) =>
                  linkable(url) ? (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      title={url}
                      className={`inline-flex h-6 max-w-64 items-center gap-1.5 rounded-control border border-line px-2 text-meta text-ink hover:bg-hover ${ABOVE_ENTRY}`}
                    >
                      {isFile(url) ? (
                        <FileIcon size={12} aria-hidden="true" />
                      ) : (
                        <WebAddressIcon size={12} aria-hidden="true" />
                      )}
                      <span className="truncate">{attachmentWords(url)}</span>
                    </a>
                  ) : (
                    <span key={url} className="text-meta text-muted">
                      {url}
                    </span>
                  ),
                )}
              </span>
            )}
          </>
        ),
      }
    }
    case 'meeting': {
      const Icon = KIND_ICON.meeting
      const mt = entry.meeting
      return {
        mark: <Icon size={14} />,
        kind: 'meeting',
        text: (
          <EntryTitle type="meeting" id={mt.meetingId} at={mt.recurrenceId}>
            {mt.title}
          </EntryTitle>
        ),
        more: (
          <span className="flex flex-wrap items-center gap-x-3 text-meta text-muted *:min-w-0">
            <span className="inline-flex items-center gap-1">
              <DurationIcon size={12} aria-hidden="true" />
              {lasted(mt.durationMinutes)}
            </span>
            {mt.attendees.length + mt.deletedAttendees.length > 0 && (
              <Names
                word="With"
                list={[
                  ...mt.attendees.map((a) => ({ type: 'person' as const, ...a })),
                  ...mt.deletedAttendees.map((a) => ({
                    type: 'person' as const,
                    ...a,
                    deleted: true as const,
                  })),
                ]}
                of={of}
              />
            )}
          </span>
        ),
      }
    }
    case 'note': {
      // What was written, by its name, not its markdown: its title, or its first line.
      const Icon = KIND_ICON.note
      const name = entry.note.title ?? firstLine(entry.note.excerpt)
      return {
        mark: <Icon size={14} />,
        kind: 'note',
        text: (
          <>
            Wrote notes:{' '}
            <EntryTitle type="note" id={entry.note.id}>
              {name || 'Untitled'}
            </EntryTitle>
          </>
        ),
      }
    }
    case 'mention': {
      // Where it was written, by that kind's icon; the name said plainly, not as typed.
      const Icon = KIND_ICON[entry.from.type]
      const said = plainWords(entry.excerpt)
      return {
        mark: <Icon size={14} />,
        kind: entry.from.type,
        text: (
          <>
            Mentioned in “
            <EntryTitle type={entry.from.type} id={entry.from.id}>
              {entry.from.title}
            </EntryTitle>
            ”: {said}
          </>
        ),
      }
    }
  }
}
