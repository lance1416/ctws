import { useLongPress } from '../../../platform/ui/useLongPress'
import {
  communicationThreadId,
  idFrom,
  type CommunicationResponse,
  type NamedParty,
  type ThreadResponse,
} from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { problemText } from '../../../platform/http/api'
import { refusalText } from '../../../platform/http/retry'
import { useSaveGate } from '../../../platform/http/online'
import { useDocumentKeys } from '../../../platform/keyboard/keyTable'
import { keyLabel } from '../../../platform/keyboard/keys'
import { weekdayDay } from '../../../platform/time/dates'
import { useDelayed } from '../../../platform/time/useDelayed'
import { isGone } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import {
  BUTTON,
  GATED,
  ICON_BUTTON,
  KEY_ON_INK,
  UNDERLINE,
} from '../../../platform/ui/buttonStyles'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import {
  AddToThreadIcon,
  AwaitingIcon,
  CHANNEL_ICON,
  EditIcon,
  MoreIcon,
  MoveOutIcon,
  RemoveIcon,
  ReplyIcon,
} from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { useActions } from '../../../shell/actions'
import { useAccountToday } from '../../../shell/auth'
import { DayGrid, DayPickButton, monthOf } from '../../../shell/dates'
import { DeletedNotice, useDestroy } from '../../../shell/detail'
import { useLinksLost } from '../../../shell/links'
import { PhoneHead, useSubjectOf } from '../../../shell/layout'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { communicationKeys, deleteMessage, patchMessage, renameThread, threadQuery } from '../api'
import { AddToThread } from '../components/AddToThread'
import { LogMessage, type LogWhat } from '../components/LogMessage'
import { PartyMark, partyName, partyPage, RoleTag, StateChip } from '../components/Parties'
import {
  FoldedMessage,
  MessageMenu,
  MessageSheet,
  MoreMessages,
  OpenMessage,
  useDay,
  type MessageActions,
} from '../components/ThreadMessage'
import { useMoves } from '../hooks/useMoves'
import { CHANNEL_NAME } from '../logic/filters'
import { nextMonday, replyAs, STEP_NAME, STEP_VERB, stepOf } from '../logic/followUp'
import { THREAD_KEYS } from '../logic/keys'
import { foldMessages, rowState, titleOf } from '../logic/threads'
import { ThingName } from '../../../shell/inspector'

/**
 * `/communication/threads/:id`: a thread read whole, oldest first. Its title shows at once, from
 * the row it was opened from; the messages draw when they have all come.
 */
export function Thread() {
  const { id = '' } = useParams()
  const opened = (useLocation().state as { title?: string } | null)?.title
  const parsed = communicationThreadId.safeParse(id)
  const thread = useQuery({
    ...threadQuery(idFrom(communicationThreadId, parsed.success ? parsed.data : id)),
    enabled: parsed.success,
  })
  const t = thread.data
  const title = t ? titleOf(t.thread, t.thread.otherParty.party) : opened
  const latest = t?.messages.at(-1)
  useSubjectOf(latest && title ? { type: 'communication', id: latest.id, title } : null)
  if (!parsed.success || isGone(thread.error)) return <DeletedNotice type="communication" id={id} />
  // A later read that failed leaves the page as it is, with the form open beside it.
  if (!t && thread.isError)
    return <BlockFailed what="thread" onRetry={() => void thread.refetch()} />
  if (!t)
    return (
      <div className="flex max-w-3xl flex-col gap-3">
        {title && <h1 className="text-title">{title}</h1>}
        <LoadingMessage />
      </div>
    )
  return <ThreadPage key={t.thread.id} data={t} title={title!} />
}

function LoadingMessage() {
  const shown = useDelayed()
  if (!shown) return null
  return (
    <div
      aria-busy="true"
      className="flex flex-col gap-3 rounded-[10px] border border-line bg-panel px-4 py-4"
    >
      <div className="flex items-center gap-2.5">
        <span className="size-7 rounded-full bg-line" />
        <span className="h-2.5 w-36 rounded-small bg-line" />
      </div>
      <span className="ml-9.5 h-2.5 w-4/5 rounded-small bg-line" />
      <span className="ml-9.5 h-2.5 w-3/5 rounded-small bg-line" />
    </div>
  )
}

function ThreadPage({ data, title }: { data: ThreadResponse; title: string }) {
  const { thread, messages } = data
  const today = useAccountToday()
  const phone = usePhone()
  const navigate = useNavigate()
  const moves = useMoves()
  const { hash, state: arrived } = useLocation()
  const [params] = useSearchParams()
  // Reached at one message (`#message-<id>`): it opens, and the page goes to it if it is not in
  // sight. Over the first is the page’s own head, with the way back.
  const at = hash.startsWith('#message-') ? hash.slice('#message-'.length) : null
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(at ? [at] : []))
  const [writing, setWriting] = useState<LogWhat | null>(() => {
    const m = messages.find((x) => x.id === params.get('edit'))
    return m ? { kind: 'edit', message: m } : null
  })
  useEffect(() => {
    // `?edit=` is spent once read; the message it is at stays in the address.
    if (params.has('edit')) {
      const rest = new URLSearchParams(params)
      rest.delete('edit')
      void navigate({ search: rest.toString(), hash }, { replace: true, state: arrived })
    }
    const message = at && document.getElementById(`message-${at}`)
    const foot = document.querySelector('[data-reply-bar]')?.getBoundingClientRect().top
    if (
      message &&
      at !== messages[0]!.id &&
      message.getBoundingClientRect().bottom > (foot ?? window.innerHeight)
    )
      message.scrollIntoView({ block: 'start' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page opens.
  }, [])
  const [adding, setAdding] = useState<CommunicationResponse | null>(null)
  const [removing, setRemoving] = useState<CommunicationResponse | null>(null)
  const [sheet, setSheet] = useState<CommunicationResponse | null>(null)
  const [moving, setMoving] = useState(false)
  const turn = useTurnDay(data)
  const save = useSaveGate()
  const links = useLinksLost('communication')
  const latest = messages.at(-1)!
  const actions: MessageActions = {
    latest: latest.id,
    reply: (m) => setWriting({ kind: 'reply', to: m, threadTitle: title }),
    edit: (m) => setWriting({ kind: 'edit', message: m }),
    addTo: setAdding,
    moveOut: messages.length > 1 ? moves.out : undefined,
    remove: (m) => {
      links.ask(m.id)
      setRemoving(m)
    },
  }
  useDocumentKeys(THREAD_KEYS, {
    reply: () => actions.reply(latest),
    edit: () => actions.edit(latest),
  })
  const next = replyAs(latest)
  // The latest message's, as its "…" has them.
  useActions(() => ({
    at: 'page',
    title: 'On the latest message',
    actions: [
      {
        id: 'message.reply',
        label: next.label,
        icon: next.Icon,
        keys: 'R',
        run: () => actions.reply(latest),
      },
      {
        id: 'message.edit',
        label: 'Edit message',
        icon: EditIcon,
        keys: 'E',
        run: () => actions.edit(latest),
      },
      {
        id: 'message.addTo',
        label: 'Add to another thread…',
        icon: AddToThreadIcon,
        run: () => actions.addTo(latest),
      },
      ...(actions.moveOut
        ? [
            {
              id: 'message.moveOut',
              label: 'Move out of this thread',
              icon: MoveOutIcon,
              run: () => actions.moveOut?.(latest),
            },
          ]
        : []),
      {
        id: 'message.delete',
        label: 'Delete message…',
        icon: RemoveIcon,
        stop: true,
        run: () => actions.remove(latest),
      },
    ],
  }))
  const hold = useLongPress()
  const press = (m: CommunicationResponse) => hold(() => setSheet(m))
  const byId = new Map(messages.map((m) => [m.id as string, m]))
  const open = (ids: readonly string[]) => setOpened((was) => new Set([...was, ...ids]))
  const folds = phone
    ? phoneFolds(
        messages.map((m) => m.id),
        opened,
      )
    : foldMessages(
        messages.map((m) => m.id),
        opened,
      )
  const state = rowState(thread, today)
  const first = thread.otherParty.party
  const Channel = CHANNEL_ICON[thread.channel]
  const drop = useDestroy({
    type: 'communication',
    id: removing?.id ?? '',
    remove: () => deleteMessage(removing!.id),
    awaits: [communicationKeys.all],
    // The last one takes its thread: the address then says so (DeletedNotice).
    onDone: () => setRemoving(null),
  })
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18.75rem]">
        <div className="flex min-w-0 flex-col gap-3">
          {phone ? (
            <PhoneHead
              title={title}
              actions={
                <button
                  type="button"
                  aria-label="More for the latest message"
                  onClick={() => setSheet(latest)}
                  className={`${ICON_BUTTON} size-11`}
                >
                  <MoreIcon size={20} aria-hidden="true" />
                </button>
              }
            />
          ) : (
            <Head data={data} title={title} actions={actions} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            {!phone && first && <HeadParty party={first} />}
            {!phone && thread.otherParty.more + thread.otherParty.moreCc > 0 && (
              <span className="text-meta text-muted">
                and {thread.otherParty.more + thread.otherParty.moreCc} more
              </span>
            )}
            {state &&
              (phone && turn ? (
                <button
                  type="button"
                  aria-label={`${state.words}, change the day`}
                  onClick={save.gate(() => setMoving(true))}
                  {...save.props}
                  className={`tap rounded-control ${GATED}`}
                >
                  <StateChip state={state} />
                </button>
              ) : (
                <StateChip state={state} />
              ))}
            {!phone && (
              <span className="inline-flex h-6 items-center gap-1 rounded-control bg-hover px-2 text-meta font-medium text-ink">
                <Channel size={12} aria-hidden="true" />
                {CHANNEL_NAME[thread.channel]}
              </span>
            )}
            {phone && (
              <span className="inline-flex h-6 items-center rounded-control bg-hover px-2 text-meta font-medium text-ink">
                {messages.length === 1 ? '1 message' : `${messages.length} messages`}
              </span>
            )}
          </div>
          {phone && turn?.move.isError && (
            <p role="alert" className="text-ui text-stop-t">
              {problemText(turn.move.error)}
            </p>
          )}
          <ol aria-label="Messages" className="flex flex-col gap-2">
            {folds.map((f) => {
              if ('open' in f)
                return (
                  <li key={f.open} {...(phone ? press(byId.get(f.open)!) : {})}>
                    <OpenMessage m={byId.get(f.open)!} actions={actions} />
                  </li>
                )
              if ('line' in f)
                return (
                  <li key={f.line} {...(phone ? press(byId.get(f.line)!) : {})}>
                    <FoldedMessage m={byId.get(f.line)!} onOpen={() => open([f.line])} />
                  </li>
                )
              return (
                <li key={`more-${f.more[0]}`}>
                  <MoreMessages
                    messages={f.more.map((id) => byId.get(id)!)}
                    earlier={phone}
                    onOpen={() => open(f.more)}
                  />
                </li>
              )
            })}
          </ol>
        </div>
        {!phone && <ThreadSide data={data} />}
      </div>
      <span className="flex-1" />
      <ReplyBar turn={turn} next={next} onReply={() => actions.reply(latest)} />
      {writing && (
        <LogMessage
          what={writing}
          onClose={() => setWriting(null)}
          onDone={() => setWriting(null)}
        />
      )}
      {sheet && (
        <MessageSheet
          m={sheet}
          actions={actions}
          onDay={turn && sheet.id === latest.id ? save.gate(() => setMoving(true)) : undefined}
          onClose={() => setSheet(null)}
        />
      )}
      {moving && turn && (
        <TurnDaySheet
          title={STEP_NAME[turn.step]}
          about={title}
          value={turn.on}
          today={today}
          onPick={(day) => {
            setMoving(false)
            turn.move.mutate(day)
          }}
          onClose={() => setMoving(false)}
        />
      )}
      {adding && (
        <AddToThread
          message={adding}
          onClose={() => setAdding(null)}
          onPick={(to, toTitle) => {
            const m = adding
            setAdding(null)
            moves.into(m, to.id, toTitle, messages.length === 1 ? thread : null)
            if (messages.length === 1) navigate(`/communication/threads/${to.id}`)
          }}
        />
      )}
      {removing && (
        <DeleteConfirm
          label="Delete this message"
          message={
            messages.length === 1
              ? `Delete this message? It is the last in its thread, so the thread goes too.${links.lost ?? ''} The people it was with stay.`
              : `Delete this message?${links.lost ?? ''} The rest of the thread stays.`
          }
          confirm="Delete"
          busy={links.lost === null || drop.isPending}
          onConfirm={() => drop.mutate()}
          onCancel={() => setRemoving(null)}
        />
      )}
      {drop.isError && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(drop.error)}
        </p>
      )}
    </div>
  )
}

/**
 * On a phone, the thread opens at its latest message: what came before folds into one line, but
 * for the one before the latest.
 */
function phoneFolds(ids: readonly string[], opened: ReadonlySet<string>) {
  if (ids.length <= 2 || opened.size > 0) return foldMessages(ids, new Set([...opened, ...ids]))
  return [
    ...(ids.length > 2 ? [{ more: ids.slice(0, -2) }] : []),
    { line: ids.at(-2)! },
    { open: ids.at(-1)! },
  ]
}

/** The first one it is with, by mark and name, at the head. */
function HeadParty({ party }: { party: NamedParty }) {
  const to = partyPage(party)
  const inner = (
    <>
      <span className="scale-[0.84]">
        <PartyMark party={party} />
      </span>
      <span className={party.type === 'address' ? 'font-mono' : ''}>{partyName(party)}</span>
    </>
  )
  const look =
    'inline-flex h-6 items-center gap-1 rounded-full border border-line pr-2 pl-0.5 text-meta font-medium text-ink'
  return to ? (
    <Link to={to} className={`${look} hover:bg-hover`}>
      {inner}
    </Link>
  ) : (
    <span className={look}>{inner}</span>
  )
}

/** The title, renamed in place with the pencil; the latest message's actions under "…". */
function Head({
  data,
  title,
  actions,
}: {
  data: ThreadResponse
  title: string
  actions: MessageActions
}) {
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState(title)
  const save = useSaveGate()
  const rename = useMutation({
    mutationFn: (to: string) => renameThread(data.thread.id, to.trim() === '' ? null : to.trim()),
    meta: { changes: ['communication'], awaits: [communicationKeys.all], ownsError: true },
    onSuccess: () => setEditing(false),
  })
  const latest = data.messages.at(-1)!
  if (editing)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault()
          rename.mutate(typed)
        }}
        className="flex flex-col gap-1"
      >
        <input
          autoFocus
          aria-label="Thread title"
          value={typed}
          placeholder={data.thread.customTitle ? '' : title}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => (typed.trim() === title ? setEditing(false) : rename.mutate(typed))}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              setTyped(title)
              setEditing(false)
            }
          }}
          className="w-full rounded-control border border-line-strong bg-panel px-2 text-title text-ink"
        />
        {rename.isError && (
          <p role="alert" className="text-meta text-stop-t">
            {refusalText(rename.error) ?? problemText(rename.error)}
          </p>
        )}
      </form>
    )
  return (
    <div className="flex items-start gap-1">
      <h1 tabIndex={-1} className="min-w-0 flex-1 text-title focus:outline-none">
        {title}
      </h1>
      <button
        type="button"
        aria-label="Rename the thread"
        onClick={save.gate(() => {
          setTyped(title)
          setEditing(true)
        })}
        {...save.props}
        className={`${ICON_BUTTON} ${GATED}`}
      >
        <EditIcon size={16} aria-hidden="true" />
      </button>
      <MessageMenu
        m={latest}
        actions={actions}
        trigger={
          <button type="button" aria-label="More for the latest message" className={ICON_BUTTON}>
            <MoreIcon size={16} aria-hidden="true" />
          </button>
        }
      />
    </div>
  )
}

const PEOPLE_ROWS = [
  { label: 'With', has: (p: NamedParty) => p.role !== 'cc' && p.role !== 'bcc' },
  { label: 'Copied', has: (p: NamedParty) => p.role === 'cc' },
  { label: 'Blind copy', has: (p: NamedParty) => p.role === 'bcc' },
] as const

/** People: everyone on it, with the role each had most recently; and About. */
function ThreadSide({ data }: { data: ThreadResponse }) {
  const { thread, people, messages, startedAt } = data
  const today = useAccountToday()
  const day = useDay()
  const project = useEveryProject().data?.find((p) => p.id === thread.projectId)
  const shown = people.filter(
    (p) =>
      !(p.type === 'organisation' && p.role === null && people.some((o) => o.type === 'person')),
  )
  return (
    <aside className="flex flex-col gap-3">
      <section
        aria-label="People"
        className="overflow-hidden rounded-container border border-line bg-panel"
      >
        <h2 className="flex h-10 items-center border-b border-line bg-band px-3 text-head text-ink">
          <span className="flex-1">People</span>
          <span className="text-meta text-muted tabular-nums">{shown.length}</span>
        </h2>
        <dl className="flex flex-col py-1">
          {PEOPLE_ROWS.flatMap(({ label, has }) =>
            shown.filter(has).map((p, i) => (
              <div
                key={`${label}:${p.type === 'address' ? p.address : p.id}`}
                className="flex min-h-9 items-center gap-2 px-3"
              >
                <dt className="w-20 shrink-0 text-meta text-muted">{i === 0 ? label : ''}</dt>
                <dd className="flex min-w-0 flex-1 items-center gap-2">
                  <PartyMark party={p} />
                  <span
                    className={`min-w-0 flex-1 truncate text-ui text-ink ${p.type === 'address' ? 'font-mono' : ''}`}
                  >
                    {p.type === 'address' ? (
                      partyName(p)
                    ) : (
                      <ThingName type={p.type} id={p.id}>
                        {partyName(p)}
                      </ThingName>
                    )}
                  </span>
                  {p.role && <RoleTag role={p.role} />}
                </dd>
              </div>
            )),
          )}
        </dl>
      </section>
      <section
        aria-label="About"
        className="overflow-hidden rounded-container border border-line bg-panel"
      >
        <h2 className="flex h-10 items-center border-b border-line bg-band px-3 text-head text-ink">
          About
        </h2>
        <dl className="flex flex-col py-1 text-ui">
          <Fact label="Project">
            {project ? (
              <Link
                to={`/projects/${project.id}`}
                className="inline-flex min-w-0 items-center gap-2"
              >
                <ProjectSquare project={project} />
                <span className={`truncate ${UNDERLINE}`}>{project.name}</span>
              </Link>
            ) : (
              <span className="text-muted">None</span>
            )}
          </Fact>
          <Fact label="Messages">{messages.length}</Fact>
          <Fact label="Started">
            <span className="font-mono text-meta tabular-nums">{day(startedAt)}</span>
          </Fact>
          {thread.awaiting?.followUpOn && (
            <Fact label={STEP_NAME[stepOf(thread.awaiting.turn, thread.channel)]}>
              <span
                className={`font-mono text-meta tabular-nums ${thread.awaiting.followUpOn < today ? 'text-stop-t' : ''}`}
              >
                {weekdayDay(thread.awaiting.followUpOn, today)}
              </span>
            </Fact>
          )}
        </dl>
      </section>
    </aside>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2 px-3">
      <dt className="w-20 shrink-0 text-meta text-muted">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-center text-ink">{children}</dd>
    </div>
  )
}

/** Whose turn it is, since which message, and what moves its day; null while it waits on nobody. */
function useTurnDay(data: ThreadResponse) {
  const waits = data.thread.awaiting
  const waiting = waits ? data.messages.find((m) => m.id === waits.messageId) : undefined
  const move = useMutation({
    mutationFn: (followUpOn: string) => patchMessage(waiting!.id, { followUpOn }),
    scope: { id: `follow-up:${waiting?.id}` },
    meta: { changes: ['communication'], awaits: [communicationKeys.all], ownsError: true },
  })
  if (!waits || !waiting) return null
  return {
    step: stepOf(waits.turn, data.thread.channel),
    on: waits.followUpOn,
    since: waiting.occurredAt,
    days: waits.waitingDays,
    move,
  }
}

/** The days to answer or follow up on, from the foot of a phone. */
function TurnDaySheet({
  title,
  about,
  value,
  today,
  onPick,
  onClose,
}: {
  title: string
  about: string
  value: string | null
  today: string
  onPick: (day: string) => void
  onClose: () => void
}) {
  const [month, setMonth] = useState(monthOf(value ?? today))
  return (
    <BottomSheet title={title} about={about} onClose={onClose}>
      <div className="px-3 pb-4">
        <DayGrid month={month} setMonth={setMonth} value={value} today={today} onPick={onPick} />
      </div>
    </BottomSheet>
  )
}

/**
 * The bar at the foot: how long it has waited on them or on me, Later and Follow up Mon, and
 * Reply, or Log a call. On a phone, that one alone, the width of the screen, over the safe area.
 */
function ReplyBar({
  turn,
  next: { label, Icon },
  onReply,
}: {
  turn: ReturnType<typeof useTurnDay>
  next: ReturnType<typeof replyAs>
  onReply: () => void
}) {
  const today = useAccountToday()
  const day = useDay()
  const phone = usePhone()
  const save = useSaveGate()
  const Turned = turn?.step === 'follow-up' ? AwaitingIcon : ReplyIcon
  if (phone)
    return (
      <div
        data-reply-bar
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-chrome px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]"
      >
        <button
          type="button"
          onClick={onReply}
          className={`${BUTTON.primary} w-full justify-center`}
        >
          <Icon size={16} aria-hidden="true" />
          {label}
        </button>
      </div>
    )
  return (
    <div
      data-reply-bar
      className="sticky bottom-0 -mx-5 -mb-5 mt-4 flex min-h-14 items-center gap-2 border-t border-line bg-chrome px-5 py-2.5"
    >
      {turn ? (
        <span className="flex flex-1 items-center gap-2 text-ui text-muted">
          <Turned size={14} aria-hidden="true" />
          {turn.step === 'follow-up' ? 'Waiting' : 'Your turn'} since {day(turn.since)},{' '}
          {turn.days === 1 ? '1 day' : `${turn.days} days`}
          {turn.move.isError && (
            <span role="alert" className="text-stop-t">
              {problemText(turn.move.error)}
            </span>
          )}
        </span>
      ) : (
        <span className="flex-1" />
      )}
      {turn && (
        <>
          <DayPickButton
            label={`${STEP_VERB[turn.step]} later`}
            text="Later"
            inBar
            today={today}
            onPick={(d) => turn.move.mutate(d)}
          />
          <button
            type="button"
            disabled={turn.move.isPending}
            onClick={save.gate(() => turn.move.mutate(nextMonday(today)))}
            {...save.props}
            className={`${BUTTON.small} ${GATED}`}
          >
            {STEP_VERB[turn.step]} Mon
          </button>
        </>
      )}
      <button type="button" onClick={onReply} className={BUTTON.primary}>
        <Icon size={16} aria-hidden="true" />
        {label}
        <kbd className={`${KEY_ON_INK} max-lg:hidden`}>{keyLabel('R')}</kbd>
      </button>
    </div>
  )
}
