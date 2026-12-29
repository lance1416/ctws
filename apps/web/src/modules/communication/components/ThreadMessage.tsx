import type { CommunicationResponse, NamedParty, PartyRole } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef, type ReactNode } from 'react'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { shortDay, ymd } from '../../../platform/time/dates'
import { Avatar } from '../../../platform/ui/Avatar'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { ICON_BUTTON, KEY } from '../../../platform/ui/buttonStyles'
import {
  AddToThreadIcon,
  AttachmentIcon,
  CHANNEL_ICON,
  EditIcon,
  FoldedIcon,
  MoreIcon,
  MoveOutIcon,
  PLACE_ICON,
  RemoveIcon,
  ReplyIcon,
} from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { isOwnPress } from '../../../platform/ui/ownPress'
import { initialsOf, useAccountToday, useMe, useTimeZone } from '../../../shell/auth'
import { CHANNEL_NAME } from '../logic/filters'
import { BccdTag, PartyMark, PartyTag, WayMark } from './Parties'

/** An organisation that came along with a person: not one the message was to or from. */
const related = (p: NamedParty, all: readonly NamedParty[]) =>
  p.type === 'organisation' && p.role === null && all.some((o) => o.type === 'person')

/** Who wrote it: I did, for one sent; for one received, its From, else the first party. */
function senderOf(m: CommunicationResponse): NamedParty | 'you' {
  if (m.direction === 'sent') return 'you'
  return (
    m.parties.find((p) => p.role === 'from') ??
    m.parties.find((p) => !related(p, m.parties)) ??
    'you'
  )
}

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
  return <PartyMark party={who} size={size} />
}

const nameOf = (who: NamedParty | 'you') =>
  who === 'you' ? 'You' : who.type === 'address' ? who.address : who.name

/** What a message's menu does. */
export type MessageActions = {
  /** The message the page's own keys act on: its menu alone shows them. */
  latest: string
  reply: (m: CommunicationResponse) => void
  edit: (m: CommunicationResponse) => void
  addTo: (m: CommunicationResponse) => void
  /** Absent when the message is alone in its thread. */
  moveOut?: ((m: CommunicationResponse) => void) | undefined
  remove: (m: CommunicationResponse) => void
}

/** A message's "…": Reply and Edit; Add to another thread and Move out; Delete. */
export function MessageMenu({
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
        <MenuContent align="end" sideOffset={4} className={`${MENU_SURFACE} w-64`}>
          <DropdownMenu.Item onSelect={() => actions.reply(m)} className={MENU_ITEM}>
            <ReplyIcon size={14} aria-hidden="true" />
            <span className="flex-1">Reply</span>
            {keyed && <kbd className={`${KEY} max-lg:hidden`}>R</kbd>}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => actions.edit(m)} className={MENU_ITEM}>
            <EditIcon size={14} aria-hidden="true" />
            <span className="flex-1">Edit</span>
            {keyed && <kbd className={`${KEY} max-lg:hidden`}>E</kbd>}
          </DropdownMenu.Item>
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
            <RemoveIcon size={14} aria-hidden="true" />
            Delete
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

const ROLE_ROWS: readonly { role: PartyRole; label: string }[] = [
  { role: 'to', label: 'To' },
  { role: 'cc', label: 'Cc' },
  { role: 'bcc', label: 'Bcc' },
]

/** One message open: who, which way, when; To, Cc and Bcc; what was said and what was attached. */
export function OpenMessage({ m, actions }: { m: CommunicationResponse; actions: MessageActions }) {
  const when = useWhen()
  const who = senderOf(m)
  const email = m.channel === 'email'
  const Channel = CHANNEL_ICON[m.channel]
  const others = m.parties.filter((p) => p !== who && !related(p, m.parties))
  return (
    <article
      id={`message-${m.id}`}
      aria-label={`${nameOf(who)}, ${when(m.occurredAt)}`}
      className="rounded-[10px] border border-line bg-panel px-4 py-3.5 max-lg:px-3.5"
    >
      <header className={`flex items-center gap-2.5 ${email ? '' : 'max-lg:flex-wrap'}`}>
        <Sender m={m} size={28} />
        <span
          className={`contents ${email ? '' : 'max-lg:flex max-lg:min-w-0 max-lg:flex-1 max-lg:items-center max-lg:gap-2.5'}`}
        >
          <span className="truncate text-head text-ink">{nameOf(who)}</span>
          <WayMark direction={m.direction} />
          {m.meAs === 'bcc' && <BccdTag />}
        </span>
        {/* On a phone the channel and the time are a row of their own: the name needs the first. */}
        <span
          className={`contents ${email ? '' : 'max-lg:order-last max-lg:flex max-lg:basis-full max-lg:items-center'}`}
        >
          {!email && (
            <span className="inline-flex h-5.5 items-center gap-1 rounded-control border border-line px-1.5 text-meta text-ink">
              <Channel size={12} aria-hidden="true" />
              {CHANNEL_NAME[m.channel]}
            </span>
          )}
          <span className="flex-1" />
          <span className="font-mono text-meta text-muted tabular-nums">{when(m.occurredAt)}</span>
        </span>
        <MessageMenu m={m} actions={actions} />
      </header>
      {email ? (
        <dl className="mt-2 flex flex-col gap-1.5 pl-9.5 max-lg:pl-0">
          {ROLE_ROWS.map(({ role, label }) => {
            const on = m.parties.filter((p) => p.role === role)
            if (on.length === 0 || (role === 'bcc' && m.direction === 'received')) return null
            return (
              <div key={role} className="flex items-start gap-3">
                <dt className="w-8 shrink-0 pt-0.75 text-meta text-muted">{label}</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {on.map((p) => (
                    <PartyTag key={p.type === 'address' ? p.address : p.id} party={p} />
                  ))}
                  {role === 'bcc' && (
                    <>
                      <span className="inline-flex h-5 items-center rounded-small bg-warn-bg px-1.5 text-meta font-medium text-warn-t">
                        Bcc
                      </span>
                      <span className="text-meta text-muted">Only in your record</span>
                    </>
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
      ) : (
        others.length > 0 && (
          <dl className="mt-2 flex items-start gap-3 pl-9.5 max-lg:pl-0">
            <dt className="w-8 shrink-0 pt-0.75 text-meta text-muted">With</dt>
            <dd className="flex min-w-0 flex-wrap gap-1.5">
              {others.map((p) => (
                <PartyTag key={p.type === 'address' ? p.address : p.id} party={p} />
              ))}
            </dd>
          </dl>
        )
      )}
      {m.body && (
        <div className="mt-3 pl-9.5 text-prose text-ink max-lg:pl-0">
          <NoteBody source={m.body} />
        </div>
      )}
      {m.attachments.length > 0 && (
        <ul aria-label="Attached" className="mt-3 flex flex-wrap gap-1.5 pl-9.5 max-lg:pl-0">
          {m.attachments.map((url) => (
            <li key={url}>
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-7 max-w-72 items-center gap-1.5 rounded-control border border-line px-2 text-meta text-ink hover:bg-hover"
              >
                <AttachmentIcon size={12} aria-hidden="true" />
                <span className="truncate">{attachmentName(url)}</span>
              </a>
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
    return decodeURIComponent(last)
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
      <span className="flex shrink-0 items-center gap-1.5 text-ui font-medium text-ink">
        {nameOf(who)}
        <WayMark direction={m.direction} />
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
  const seen = new Set<string>()
  const writers = messages.filter((m) => {
    const who = senderOf(m)
    const key = who === 'you' ? 'you' : who.type === 'address' ? who.address : who.id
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

/** A phone's menu for one message: from the thread's "…" or a long press on the message. */
export function MessageSheet({
  m,
  actions,
  onDay,
  onClose,
}: {
  m: CommunicationResponse
  actions: MessageActions
  /** Its thread waits for a day: opens the days to move it to. */
  onDay: (() => void) | undefined
  onClose: () => void
}) {
  const rows = [
    { label: 'Reply', Icon: ReplyIcon, run: actions.reply },
    { label: 'Edit', Icon: EditIcon, run: actions.edit },
    ...(onDay ? [{ label: 'Change the day…', Icon: PLACE_ICON.calendar, run: onDay }] : []),
    { label: 'Add to another thread…', Icon: AddToThreadIcon, run: actions.addTo },
    ...(actions.moveOut
      ? [{ label: 'Move out of this thread', Icon: MoveOutIcon, run: actions.moveOut }]
      : []),
    { label: 'Delete', Icon: RemoveIcon, run: actions.remove },
  ]
  return (
    <BottomSheet title="Message" about={m.subject ?? 'No subject'} onClose={onClose}>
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
                label === 'Delete' ? 'text-stop-t' : 'text-ink'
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

/**
 * Held half a second, on a phone: what `onPress` opens (a message's menu). A move cancels it, as a
 * scroll does. One timer for the page: one finger holds one thing at a time.
 */
export function useLongPress() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  return (onPress: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse' || !isOwnPress(e)) return
      stop()
      timer.current = setTimeout(() => {
        timer.current = null
        onPress()
      }, 500)
    },
    onPointerUp: stop,
    onPointerMove: stop,
    onPointerCancel: stop,
    // The browser's own menu for a held finger stands down.
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  })
}
