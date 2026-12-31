import {
  communicationThreadId,
  idFrom,
  type CommunicationResponse,
  type NamedParty,
  type ThreadResponse,
} from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { problemText } from '../../../platform/http/api'
import { useSaveGate } from '../../../platform/http/online'
import { useDocumentKeys } from '../../../platform/keyboard/keyTable'
import { keyLabel } from '../../../platform/keyboard/keys'
import { weekdayDay } from '../../../platform/time/dates'
import { dueTone } from '../../../platform/time/dueTone'
import { isGone } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { BUTTON, GATED, UNDERLINE } from '../../../platform/ui/buttonStyles'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import {
  AddToThreadIcon,
  AwaitingIcon,
  CHANNEL_ICON,
  EditIcon,
  KIND_ICON,
  MoveOutIcon,
  PLACE_ICON,
  DeleteIcon,
  ReplyIcon,
  type IconComponent,
} from '../../../platform/ui/icons'
import { useLongPress } from '../../../platform/ui/useLongPress'
import { usePhone } from '../../../platform/ui/phone'
import { Waiting } from '../../../platform/ui/Waiting'
import { useActions } from '../../../shell/actions'
import { useAccountToday } from '../../../shell/auth'
import { Connections } from '../../../shell/connections'
import { DayMenu, DayPickButton } from '../../../shell/dates'
import { backWords, useSayDeleted } from '../../../shell/deletions'
import { DeletedNotice, useDestroy } from '../../../shell/detail'
import { ThingName } from '../../../shell/inspector'
import { goesWords, useGoes } from '../../../shell/links'
import { useSubjectOf } from '../../../shell/layout'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { ReminderChip } from '../../../shell/reminders'
import {
  ThingHead,
  ThingMenu,
  inWords,
  useThingValue,
  Values,
  type ValueField,
} from '../../../shell/thing'
import { communicationKeys, deleteMessage, patchMessage, renameThread, threadQuery } from '../api'
import { AddToThread } from '../components/AddToThread'
import { LogMessage, type LogWhat } from '../components/LogMessage'
import { PartyMark, partyName } from '../components/Parties'
import {
  FoldedMessage,
  MessageSheet,
  changesOf,
  MoreMessages,
  OpenMessage,
  useDay,
  type MessageActions,
} from '../components/ThreadMessage'
import { useMoves } from '../hooks/useMoves'
import { CHANNEL_NAME } from '../logic/filters'
import {
  nextMonday,
  replyAs,
  STEP_NAME,
  STEP_VERB,
  stepOf,
  TurnChip,
  turnState,
} from '../../../shell/turns'
import { THREAD_KEYS } from '../logic/keys'
import { foldMessages, titleOf } from '../logic/threads'
import { isRelated } from '../logic/parties'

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
        <Waiting />
      </div>
    )
  return <ThreadPage key={t.thread.id} data={t} title={title!} />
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
  const [writing, setWriting] = useState<LogWhat | null>(null)
  useEffect(() => {
    // `?edit=` is spent once read; the message it is at stays in the address.
    if (params.has('edit')) {
      const rest = new URLSearchParams(params)
      rest.delete('edit')
      void navigate({ search: rest.toString(), hash }, { replace: true, state: arrived })
    }
    const message = at && document.getElementById(`message-${at}`)
    const foot = document.querySelector('[data-bottom-bar]')?.getBoundingClientRect().top
    if (
      message &&
      at !== messages[0]!.id &&
      message.getBoundingClientRect().bottom > (foot || window.innerHeight)
    )
      message.scrollIntoView({ block: 'start' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page opens.
  }, [])
  const [adding, setAdding] = useState<CommunicationResponse | null>(null)
  const [removing, setRemoving] = useState<CommunicationResponse | null>(null)
  const [sheet, setSheet] = useState<CommunicationResponse | null>(null)
  const turn = useTurnDay(data, title)
  const { ask, goes } = useGoes('communication')
  // Not by their number: once it is deleted, the thread is read again before the answer is told.
  const isLast = removing !== null && messages.every((m) => m.id === removing.id)
  // Of a message whose thread stays, all that is on it stays there too: not to be guessed of.
  const alsoGoes = goes && (goes !== 'uncounted' || isLast) ? goesWords(goes) : ''
  const latest = messages.at(-1)!
  // `?edit=` asks for that message’s text to be opened.
  const [asked, setAsked] = useState<MessageActions['asked']>(() => {
    const m = messages.find((x) => x.id === params.get('edit'))
    return m ? { id: m.id, box: 'text', row: null } : null
  })
  const actions: MessageActions = {
    latest: latest.id,
    waits: Boolean(data.thread.awaiting),
    asked,
    ask: (m, box, row = null) => {
      open([m.id])
      setAsked({ id: m.id, box, row })
    },
    close: () => setAsked(null),
    reply: (m) => setWriting({ kind: 'reply', to: m, threadTitle: title }),
    edit: (m) => {
      open([m.id])
      setAsked({ id: m.id, box: 'text', row: null })
    },
    addTo: setAdding,
    moveOut: messages.length > 1 ? moves.out : undefined,
    remove: (m) => {
      ask(m.id)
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
        label: 'Change the text…',
        icon: EditIcon,
        keys: 'E',
        run: () => actions.edit(latest),
      },
      ...changesOf(latest, actions)
        .flat()
        .map(({ id, label, Icon, run }) => ({ id: `message.${id}`, label, icon: Icon, run })),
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
        icon: DeleteIcon,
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
  const state = turnState(thread, today)
  const thing = { type: 'communication' as const, id: latest.id, title }
  const Channel = CHANNEL_ICON[thread.channel]
  const count = messages.length === 1 ? '1 message' : `${messages.length} messages`
  // What it is called when nobody has named it. Undo of its first name goes back to that.
  const unnamed = titleOf(
    { title: messages[0]!.subject, titleChannel: thread.titleChannel },
    thread.otherParty.party,
  )
  const name = useThingValue<string>({
    // The thread's own: a message added while it is written does not take it away.
    thing: { ...thing, id: thread.id },
    id: 'title',
    is: title,
    says: () => 'Renamed',
    send: (to, how) => renameThread(thread.id, to === unnamed ? null : to, how),
    awaits: [communicationKeys.all],
  })
  const sayDeleted = useSayDeleted()
  const nameOf = (m: CommunicationResponse) =>
    titleOf({ title: m.subject, titleChannel: thread.titleChannel }, thread.otherParty.party)
  const drop = useDestroy({
    type: 'communication',
    id: removing?.id ?? '',
    remove: () => deleteMessage(removing!.id),
    awaits: [communicationKeys.all],
    onDone: (answer) => {
      setRemoving(null)
      if (!removing) return
      const id = isLast ? thread.id : removing.id
      sayDeleted({ id, name: nameOf(removing), answers: [answer] })
      // The last one takes its thread: its own address says so, and has Restore.
      if (isLast) void navigate(`/communication/${removing.id}`, { replace: true })
    },
  })
  const details = <ThreadValues data={data} title={title} turn={turn} />
  const connections = <Connections of={thing} />
  const talk = (
    <>
      {turn && <WaitingTurn turn={turn} />}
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
    </>
  )
  return (
    <div className="@container/thread flex flex-col gap-4">
      <ThingHead
        mark={<Mark size={56} />}
        smallMark={<Mark size={24} />}
        state={state && <TurnChip state={state} />}
        name={name}
        needsName={null}
        main={{
          // It writes down an answer, it sends nothing; a phone’s bar has no room for the words.
          label: next.label === 'Reply' ? 'Log a reply' : next.label,
          short: next.label,
          icon: next.Icon,
          keys: keyLabel('R'),
          run: () => actions.reply(latest),
        }}
        menu={
          <ThingMenu thing={thing} to={`/communication/threads/${thread.id}`} remindKey={null} />
        }
      >
        {state && <TurnChip state={state} />}
        <span className="inline-flex h-6 items-center gap-1 rounded-control bg-hover px-2 text-meta font-medium text-ink">
          <Channel size={12} aria-hidden="true" />
          {CHANNEL_NAME[thread.channel]}
        </span>
        <span className="inline-flex h-6 items-center rounded-control bg-hover px-2 text-meta font-medium text-ink">
          {count}
        </span>
        <ReminderChip thing={thing} />
      </ThingHead>
      {phone ? (
        // What was said first, then what the thread is.
        <>
          {talk}
          {details}
          {connections}
        </>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[640px]/thread:grid-cols-[17.5rem_minmax(0,1fr)] xl:@min-[640px]/thread:grid-cols-[20rem_minmax(0,1fr)]">
          {details}
          <div className="flex min-w-0 flex-col gap-3">
            {talk}
            {connections}
          </div>
        </div>
      )}
      {writing && (
        <LogMessage
          what={writing}
          onClose={() => setWriting(null)}
          onDone={() => setWriting(null)}
        />
      )}
      {sheet && <MessageSheet m={sheet} actions={actions} onClose={() => setSheet(null)} />}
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
          label="Delete message"
          message={`Delete this message?${
            isLast ? ' It is the last in its thread, so the thread goes too.' : ''
          }${alsoGoes} ${
            isLast ? 'The people it was with stay.' : 'The rest of the thread stays.'
          } ${backWords()}`}
          confirm="Delete message"
          busy={goes === null || drop.isPending}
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

function Mark({ size }: { size: 24 | 56 }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center bg-communication-bg text-communication-t ${
        size === 56 ? 'size-14 rounded-container' : 'size-6 rounded-control'
      }`}
    >
      <KIND_ICON.communication size={size === 56 ? 24 : 14} />
    </span>
  )
}

const PEOPLE_ROWS = [
  {
    label: 'With',
    has: (p: NamedParty, all: readonly NamedParty[]) =>
      p.role !== 'cc' && p.role !== 'bcc' && !isRelated(p, all),
  },
  { label: 'Copied', has: (p: NamedParty) => p.role === 'cc' },
  { label: 'Blind copy', has: (p: NamedParty) => p.role === 'bcc' },
  // As the form that logs one says them.
  { label: 'Also', has: isRelated },
] as const

/**
 * What the thread is, each name a link. All but the day to follow up come from its messages, and
 * are changed there.
 */
function ThreadValues({
  data,
  title,
  turn,
}: {
  data: ThreadResponse
  title: string
  turn: ReturnType<typeof useTurnDay>
}) {
  const { thread, people, messages, startedAt } = data
  const today = useAccountToday()
  const day = useDay()
  const project = useEveryProject().data?.find((p) => p.id === thread.projectId)
  const read = (
    id: string,
    label: string,
    icon: IconComponent,
    says: string,
    shows?: ReactNode,
  ): ValueField => ({ id, label, icon, says, shows, saving: false, notSaved: null })
  const fields: ValueField[] = [
    ...PEOPLE_ROWS.flatMap(({ label, has }) => {
      const some = people.filter((p) => has(p, people))
      if (some.length === 0) return []
      return read(
        label,
        label,
        KIND_ICON.person,
        some.map(partyName).join(', '),
        <span className="flex min-w-0 flex-col gap-1">
          {some.map((p) => (
            <span
              key={p.type === 'address' ? p.address : p.id}
              className="flex min-w-0 items-center gap-2"
            >
              <PartyMark party={p} />
              {p.type === 'address' ? (
                <span className="truncate font-mono">{partyName(p)}</span>
              ) : p.deleted ? (
                <span title="Deleted" className="truncate text-muted">
                  {partyName(p)}
                </span>
              ) : (
                <ThingName
                  type={p.type}
                  id={p.id}
                  title={partyName(p)}
                  className={`${UNDERLINE} max-lg:tap`}
                >
                  {partyName(p)}
                </ThingName>
              )}
            </span>
          ))}
        </span>,
      )
    }),
    ...(project
      ? [
          read(
            'project',
            'Project',
            KIND_ICON.project,
            project.name,
            <ThingName
              type="project"
              id={project.id}
              title={project.name}
              className="inline-flex min-w-0 items-center gap-2 max-lg:tap"
            >
              <ProjectSquare project={project} />
              <span className={`truncate ${UNDERLINE}`}>{project.name}</span>
            </ThingName>,
          ),
        ]
      : []),
    read('channel', 'Channel', CHANNEL_ICON[thread.channel], CHANNEL_NAME[thread.channel]),
    ...(turn?.on
      ? [
          {
            id: 'follow-up',
            label: STEP_NAME[turn.step],
            icon: AwaitingIcon,
            says: weekdayDay(turn.value.shown!, today),
            due: dueTone(turn.value.shown!, today),
            saving: turn.value.saving,
            notSaved: inWords(turn.value, (v) => weekdayDay(v!, today)),
            box: (box) => (
              <DayMenu
                name={STEP_NAME[turn.step]}
                value={turn.value.shown!}
                today={today}
                startOpen
                clearable={false}
                onClose={() => box.done(true)}
                onChange={(next) => next && turn.value.save(next.day)}
              >
                {weekdayDay(turn.value.shown!, today)}
              </DayMenu>
            ),
          } satisfies ValueField,
        ]
      : []),
    read('messages', 'Messages', ReplyIcon, String(messages.length)),
    read('started', 'Started', PLACE_ICON.calendar, day(startedAt)),
  ]
  return <Values of={title} fields={fields} />
}

/** Whose turn it is, since which message, and its day; null while it waits on nobody. */
function useTurnDay(data: ThreadResponse, title: string) {
  const waits = data.thread.awaiting
  const waiting = waits ? data.messages.find((m) => m.id === waits.messageId) : undefined
  const step = waits ? stepOf(waits.turn, data.thread.channel) : 'follow-up'
  const value = useThingValue<string | null>({
    thing: { type: 'communication', id: waiting?.id ?? '', title },
    id: 'follow-up',
    is: waits?.followUpOn ?? null,
    says: () => `${STEP_NAME[step]} day changed`,
    send: (followUpOn, how) => patchMessage(waiting!.id, { followUpOn }, how),
    awaits: [communicationKeys.all],
  })
  if (!waits || !waiting) return null
  return {
    step,
    on: value.shown,
    since: waiting.occurredAt,
    days: waits.waitingDays,
    value,
  }
}

/** How long it has waited on them or on me, with the ways to move the day. */
function WaitingTurn({ turn }: { turn: NonNullable<ReturnType<typeof useTurnDay>> }) {
  const today = useAccountToday()
  const day = useDay()
  const save = useSaveGate()
  const Turned = turn.step === 'follow-up' ? AwaitingIcon : ReplyIcon
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-container border border-line bg-panel px-4 py-2 max-lg:px-3.5">
      <span className="flex min-h-8 flex-1 items-center gap-2 text-ui text-ink max-lg:basis-full">
        <Turned size={14} aria-hidden="true" className="shrink-0 text-muted" />
        {turn.step === 'follow-up' ? 'Waiting' : 'Your turn'} since{' '}
        {turn.days === 0
          ? 'today'
          : `${day(turn.since)}, ${turn.days === 1 ? '1 day' : `${turn.days} days`}`}
      </span>
      <span className="flex items-center gap-2 max-lg:grid max-lg:w-full max-lg:grid-cols-2 max-lg:*:min-h-11 max-lg:*:justify-center">
        <DayPickButton
          label={`${STEP_VERB[turn.step]} later`}
          text="Later…"
          inBar
          today={today}
          onPick={turn.value.save}
        />
        {turn.value.shown !== nextMonday(today) && (
          <button
            type="button"
            onClick={save.gate(() => turn.value.save(nextMonday(today)))}
            {...save.props}
            className={`${BUTTON.small} max-lg:min-h-11 ${GATED}`}
          >
            Move to Mon
          </button>
        )}
      </span>
    </div>
  )
}
