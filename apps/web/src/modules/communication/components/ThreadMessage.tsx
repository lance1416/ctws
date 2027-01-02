import { type CommunicationResponse, type NamedParty, spoken } from '@ctws/contracts'
import { messageName, messageWay } from '@ctws/core'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Fragment, type ReactNode, useRef } from 'react'
import { shortDay, ymd } from '../../../platform/time/dates'
import { Avatar } from '../../../platform/ui/Avatar'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { ICON_BUTTON, KEY } from '../../../platform/ui/buttonStyles'
import {
  LinkIcon,
  CloseIcon,
  AwaitingIcon,
  NewIcon,
  KIND_ICON,
  AddToThreadIcon,
  AttachmentIcon,
  CHANNEL_ICON,
  EditIcon,
  FoldedIcon,
  MoreIcon,
  MoveOutIcon,
  DeleteIcon,
} from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { decoded } from '../../../platform/ui/url'
import { initialsOf, useAccountToday, useMe, useTimeZone } from '../../../shell/auth'
import { CHANNEL_NAME } from '../logic/filters'
import { replyAs } from '../../../shell/turns'
import { senderOf } from '../logic/sender'
import { MessageBoxes, type Box } from './MessageBoxes'
import { MessageText } from './MessageText'
import { MessagePeople, type PeopleAsked } from './MessagePeople'
import { useMessageValues } from './useMessageValues'
import { BccdTag, isDeleted, PartyMark, partyName, WayMark } from './Parties'

/** A message's day and time, as its head says them: "Sep 28, 10:12". */
function useWhen() {
  const zone = useTimeZone()
  const today = useAccountToday()
  return (at: string) => {
    const clock = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: zone,
    }).format(new Date(at))
    return `${shortDay(ymd(new Date(at), zone), today)}, ${clock}`
  }
}

/** The day only, for a folded line. */
export function useDay() {
  const zone = useTimeZone()
  const today = useAccountToday()
  return (at: string) => shortDay(ymd(new Date(at), zone), today)
}

function Sender({ m, size }: { m: CommunicationResponse; size: 24 | 28 }) {
  const me = useMe().data
  const who = senderOf(m)
  if (who === 'you')
    return <Avatar initials={me ? initialsOf(me) : null} photo={me?.avatarId ?? null} size={size} />
  if (!who) return <Avatar initials={null} size={size} />
  return <PartyMark party={who} size={size} />
}

type Who = NamedParty | 'you' | null

const nameOf = (who: Who) => (who === 'you' ? 'You' : partyName(who))

/** In grey, once they are deleted or where the message does not say. */
const inkOf = (who: Who) =>
  who === null || (who !== 'you' && isDeleted(who)) ? 'text-muted' : 'text-ink'

/** An email of mine with nobody on its Bcc. */
const takesBcc = (m: CommunicationResponse) =>
  m.channel === 'email' && m.direction === 'sent' && !m.parties.some((p) => p.role === 'bcc')

/** What changes a message, in groups: its "…", a long press and the list of actions have it. */
export function changesOf(m: CommunicationResponse, actions: MessageActions) {
  const ask = (box: Box | 'people' | 'text', row?: PeopleAsked['row']) => () =>
    actions.ask(m, box, row)
  return [
    [
      { id: 'subject', label: 'Change the subject…', Icon: EditIcon, run: ask('subject') },
      { id: 'people', label: 'Change who is on it…', Icon: KIND_ICON.person, run: ask('people') },
      {
        id: 'channel',
        label: 'Change the channel…',
        Icon: CHANNEL_ICON[m.channel],
        run: ask('channel'),
      },
      {
        id: 'project',
        label: m.projectId ? 'Change the project…' : 'Add to a project…',
        Icon: KIND_ICON.project,
        run: ask('project'),
      },
      // Only the latest of a thread says what comes next.
      ...(m.id === actions.latest
        ? [{ id: 'next', label: 'Change what is next…', Icon: AwaitingIcon, run: ask('next') }]
        : []),
    ],
    [
      ...(takesBcc(m)
        ? [{ id: 'bcc', label: 'Add Bcc…', Icon: NewIcon, run: ask('people', 'bcc') }]
        : []),
      { id: 'link', label: 'Add a web link…', Icon: LinkIcon, run: ask('link') },
    ],
  ]
}

/** What a message's menu does. */
export type MessageActions = {
  /** The message the page's own keys act on: its menu alone shows them. */
  latest: string
  /** The thread waits, on them or on me. */
  waits: boolean
  reply: (m: CommunicationResponse) => void
  edit: (m: CommunicationResponse) => void
  /** Opens the window that changes something of it; `row` of who it was with. */
  ask: (m: CommunicationResponse, box: Box | 'people' | 'text', row?: PeopleAsked['row']) => void
  /** The window asked for, and of which message. */
  asked: { id: string; box: Box | 'people' | 'text'; row: PeopleAsked['row'] } | null
  close: () => void
  addTo: (m: CommunicationResponse) => void
  /** Absent when the message is alone in its thread. */
  moveOut?: ((m: CommunicationResponse) => void) | undefined
  remove: (m: CommunicationResponse) => void
}

/** A message's "…": Reply or Log a call, and Edit; Add to another thread and Move out; Delete. */
function MessageMenu({
  m,
  actions,
  trigger,
}: {
  m: CommunicationResponse
  actions: MessageActions
  trigger?: ReactNode
}) {
  const about = m.subject ?? 'this message'
  const keyed = m.id === actions.latest
  const reply = replyAs(keyed ? m : undefined)
  // The text opens once the menu has gone: until then its item has the focus, and the box asks for
  // it only when nothing does.
  const editing = useRef(false)
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        {trigger ?? (
          <button type="button" aria-label={`More for ${about}`} className={ICON_BUTTON}>
            <MoreIcon size={16} aria-hidden="true" />
          </button>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent
          align="end"
          sideOffset={4}
          className={`${MENU_SURFACE} w-64`}
          onCloseAutoFocus={(e) => {
            if (!editing.current) return
            editing.current = false
            e.preventDefault()
            actions.edit(m)
          }}
        >
          <DropdownMenu.Item onSelect={() => actions.reply(m)} className={MENU_ITEM}>
            <reply.Icon size={14} aria-hidden="true" />
            <span className="flex-1">{reply.label}</span>
            {keyed && <kbd className={`${KEY} max-lg:hidden`}>R</kbd>}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => (editing.current = true)} className={MENU_ITEM}>
            <EditIcon size={14} aria-hidden="true" />
            <span className="flex-1">Change the text…</span>
            {keyed && <kbd className={`${KEY} max-lg:hidden`}>E</kbd>}
          </DropdownMenu.Item>
          {changesOf(m, actions).map((group) => (
            <Fragment key={group[0]!.id}>
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
              {group.map(({ id, label, Icon, run }) => (
                <DropdownMenu.Item key={id} onSelect={run} className={MENU_ITEM}>
                  <Icon size={14} aria-hidden="true" />
                  {label}
                </DropdownMenu.Item>
              ))}
            </Fragment>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item onSelect={() => actions.addTo(m)} className={MENU_ITEM}>
            <AddToThreadIcon size={14} aria-hidden="true" />
            Add to another thread…
          </DropdownMenu.Item>
          {actions.moveOut && (
            <DropdownMenu.Item onSelect={() => actions.moveOut?.(m)} className={MENU_ITEM}>
              <MoveOutIcon size={14} aria-hidden="true" />
              Move out of this thread
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item
            onSelect={() => actions.remove(m)}
            className={`${MENU_ITEM} text-stop-t`}
          >
            <DeleteIcon size={14} aria-hidden="true" />
            Delete message…
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** One message open: who, which way, when; To, Cc and Bcc; what was said and what was attached. */
export function OpenMessage({ m, actions }: { m: CommunicationResponse; actions: MessageActions }) {
  const when = useWhen()
  const who = senderOf(m)
  const email = m.channel === 'email'
  const Channel = CHANNEL_ICON[m.channel]
  const head = useRef<HTMLElement>(null)
  const dateButton = useRef<HTMLButtonElement>(null)
  const values = useMessageValues(m, actions.waits)
  const asked = actions.asked?.id === m.id ? actions.asked : null
  return (
    <article
      id={`message-${m.id}`}
      aria-label={`${nameOf(who)}, ${when(m.occurredAt)}`}
      className="rounded-[10px] border border-line bg-panel px-4 py-3.5 max-lg:px-3.5"
    >
      <header ref={head} className="flex items-center gap-2.5 max-lg:flex-wrap max-lg:gap-y-0">
        <Sender m={m} size={28} />
        <span className="contents max-lg:flex max-lg:min-w-0 max-lg:flex-1 max-lg:items-center max-lg:gap-2.5">
          <span
            title={who && who !== 'you' && isDeleted(who) ? 'Deleted' : undefined}
            className={`truncate text-head ${inkOf(who)}`}
          >
            {nameOf(who)}
          </span>
          {!spoken(m.channel) && <WayMark channel={m.channel} direction={m.direction} />}
          {m.meAs === 'bcc' && <BccdTag />}
        </span>
        {/* On a phone the channel and the time are a row of their own: the name needs the first.
            Each line of it is 44 high, a finger's room between the menu above and what follows. */}
        <span className="contents max-lg:order-last max-lg:flex max-lg:flex-wrap max-lg:basis-full max-lg:items-center">
          {!email && (
            <button
              type="button"
              aria-label={`Channel: ${CHANNEL_NAME[m.channel]}, change`}
              onClick={() => actions.ask(m, 'channel')}
              className="inline-flex h-5.5 items-center gap-1 rounded-control border border-line px-1.5 text-meta text-ink hover:bg-hover max-lg:my-2.75 max-lg:tap"
            >
              <Channel size={12} aria-hidden="true" />
              {CHANNEL_NAME[m.channel]}
              <EditIcon size={12} aria-hidden="true" className="text-muted" />
            </button>
          )}
          <span className="flex-1" />
          <span className="flex shrink-0 items-center whitespace-nowrap max-lg:min-h-11">
            {spoken(m.channel) && (
              <span className="text-meta text-muted">{messageWay(m.channel, m.direction)}</span>
            )}
            <button
              ref={dateButton}
              type="button"
              title="Change the date and time"
              aria-label={`${when(m.occurredAt)}, change the date and time`}
              onClick={() => actions.ask(m, 'when')}
              className="inline-flex items-center gap-1 rounded-control px-1 font-mono text-meta text-muted tabular-nums hover:bg-hover hover:text-ink max-lg:tap"
            >
              {when(m.occurredAt)}
              <EditIcon size={12} aria-hidden="true" />
            </button>
          </span>
        </span>
        <MessageMenu m={m} actions={actions} />
      </header>
      <MessagePeople
        m={m}
        sender={who}
        asked={asked?.box === 'people' ? asked : null}
        onAsked={(to) => (to ? actions.ask(m, 'people', to.row) : actions.close())}
      />
      <MessageBoxes
        m={m}
        values={values}
        asked={asked && asked.box !== 'people' && asked.box !== 'text' ? asked.box : null}
        under={{ when: dateButton, next: head }}
        onClose={actions.close}
      />
      <MessageText
        m={m}
        open={asked?.box === 'text'}
        onOpen={() => actions.edit(m)}
        onClose={actions.close}
      />
      {values.links.shown.length > 0 && (
        <ul aria-label="Attached" className="mt-3 flex flex-wrap gap-1.5 pl-9.5 max-lg:pl-0">
          {values.links.shown.map((url) => (
            <li
              key={url}
              className="inline-flex h-7 max-w-full items-center rounded-control border border-line"
            >
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-full max-w-72 min-w-0 items-center gap-1.5 rounded-control px-2 text-meta text-ink hover:bg-hover"
              >
                <AttachmentIcon size={12} aria-hidden="true" />
                <span className="truncate">{attachmentName(url)}</span>
              </a>
              <button
                type="button"
                aria-label={`Remove ${attachmentName(url)}`}
                title="Remove"
                onClick={() => values.links.save(values.links.shown.filter((a) => a !== url))}
                className={`${ICON_BUTTON} size-6 max-lg:-my-2.5`}
              >
                <CloseIcon size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}

/** The last part of a link's address, decoded where it can be: a stray `%` is shown as it is. */
function attachmentName(url: string) {
  const bare = url.replace(/^https?:\/\//i, '')
  const last = bare.split('/').at(-1) || url
  try {
    return decoded(last)
  } catch {
    return last
  }
}

/** The first of what was said, for a folded line. */
const excerpt = (m: CommunicationResponse) =>
  (m.body ?? m.subject ?? '')
    .replace(/\[@([^\]\n]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** A message folded to one line: who, which way, the first of what was said, the day. */
export function FoldedMessage({ m, onOpen }: { m: CommunicationResponse; onOpen: () => void }) {
  const day = useDay()
  const who = senderOf(m)
  return (
    <button
      type="button"
      id={`message-${m.id}`}
      onClick={onOpen}
      aria-label={`Open ${nameOf(who)}’s message of ${day(m.occurredAt)}`}
      className="flex min-h-11 w-full items-center gap-2.5 rounded-[10px] border border-line bg-panel px-4 py-2 text-left hover:bg-hover max-lg:flex-wrap max-lg:px-3.5"
    >
      <Sender m={m} size={24} />
      <span className={`flex shrink-0 items-center gap-1.5 text-ui font-medium ${inkOf(who)}`}>
        {nameOf(who)}
        <WayMark channel={m.channel} direction={m.direction} />
      </span>
      <span className="min-w-0 flex-1 truncate text-right text-ui text-muted max-lg:order-last max-lg:basis-full max-lg:text-left">
        {excerpt(m)}
      </span>
      <span className="font-mono text-meta text-muted tabular-nums max-lg:ml-auto">
        {day(m.occurredAt)}
      </span>
    </button>
  )
}

/** Several folded into one: "5 more messages", who wrote them and the days they span. */
export function MoreMessages({
  messages,
  earlier = false,
  onOpen,
}: {
  messages: readonly CommunicationResponse[]
  /** On a phone, what comes before the latest: "5 earlier messages". */
  earlier?: boolean
  onOpen: () => void
}) {
  const day = useDay()
  const seen = new Set<string | null>()
  const writers = messages.filter((m) => {
    const who = senderOf(m)
    const key = !who || who === 'you' ? who : who.type === 'address' ? who.address : who.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const first = messages[0]!
  const last = messages.at(-1)!
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex min-h-10 w-full items-center gap-2.5 rounded-[10px] border px-4 py-1.5 text-left hover:bg-hover max-lg:min-h-12 max-lg:px-3.5 ${
        earlier ? 'border-line bg-panel' : 'border-dashed border-line-strong'
      }`}
    >
      <FoldedIcon size={14} aria-hidden="true" className="text-muted" />
      <span className="flex -space-x-1.5 max-lg:hidden">
        {writers.slice(0, 3).map((m) => (
          <span key={m.id} className="rounded-full ring-2 ring-ground">
            <Sender m={m} size={24} />
          </span>
        ))}
      </span>
      <span className="flex-1 text-ui text-ink">
        {messages.length} {earlier ? 'earlier' : 'more'}{' '}
        {messages.length === 1 ? 'message' : 'messages'}
      </span>
      <span className="font-mono text-meta text-muted tabular-nums max-lg:hidden">
        {day(first.occurredAt)} to {day(last.occurredAt)}
      </span>
    </button>
  )
}

/** A phone's menu for one message: from a long press on it. */
export function MessageSheet({
  m,
  actions,
  onClose,
}: {
  m: CommunicationResponse
  actions: MessageActions
  onClose: () => void
}) {
  const rows = [
    { ...replyAs(m.id === actions.latest ? m : undefined), run: actions.reply },
    { label: 'Change the text…', Icon: EditIcon, run: actions.edit },
    ...changesOf(m, actions)
      .flat()
      .map(({ label, Icon, run }) => ({ label, Icon, run })),
    { label: 'Add to another thread…', Icon: AddToThreadIcon, run: actions.addTo },
    ...(actions.moveOut
      ? [{ label: 'Move out of this thread', Icon: MoveOutIcon, run: actions.moveOut }]
      : []),
    { label: 'Delete message…', Icon: DeleteIcon, run: actions.remove },
  ]
  return (
    <BottomSheet title="Message" about={messageName(m)} onClose={onClose}>
      <ul className="px-2 pb-4">
        {rows.map(({ label, Icon, run }) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => {
                onClose()
                run(m)
              }}
              className={`flex min-h-12 w-full items-center gap-3 rounded-control px-3 text-left text-prose hover:bg-hover ${
                label === 'Delete message…' ? 'text-stop-t' : 'text-ink'
              }`}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </button>
          </li>
        ))}
      </ul>
    </BottomSheet>
  )
}
