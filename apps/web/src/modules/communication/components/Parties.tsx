import type { Direction, NamedParty, ThreadRow } from '@ctws/contracts'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Avatar } from '../../../platform/ui/Avatar'
import {
  AddressIcon,
  AlertIcon,
  AwaitingIcon,
  CHANNEL_ICON,
  ReceivedIcon,
  ReplyIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { OrganisationMark } from '../../organisations'
import type { RowState } from '../logic/threads'

/** Where a party's own page is; an address has none, nor has one deleted since. */
const partyPage = (p: Exclude<NamedParty, { type: 'address' }>) =>
  p.deleted ? null : p.type === 'person' ? `/people/${p.id}` : `/organisations/${p.id}`

/** Someone or something of a message that is not here any more: named still, in grey, no link. */
export const isDeleted = (p: NamedParty) => p.type !== 'address' && p.deleted === true

/** A party's mark: a person's avatar, an organisation's square, an address's @ circle. */
export function PartyMark({ party, size = 24 }: { party: NamedParty; size?: 24 | 28 | 32 }) {
  if (party.type === 'person')
    return <Avatar initials={party.initials} photo={party.avatarId} size={size} />
  if (party.type === 'organisation') return <OrganisationMark name={party.name} />
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center rounded-full border border-line text-muted ${
        size === 24 ? 'size-6' : size === 28 ? 'size-7' : 'size-8'
      }`}
    >
      <AddressIcon size={size === 24 ? 12 : 14} />
    </span>
  )
}

/** What a party is, under their name: where a person works, or what the others are. */
export const partyLine = (p: NamedParty): string | null =>
  isDeleted(p)
    ? 'Deleted'
    : p.type === 'person'
      ? p.org
      : p.type === 'organisation'
        ? 'Organisation'
        : 'Not in CTWS'

/** The others a row folds: "+2", or "+1 cc" when all of them are in Cc. */
export function MoreParties({ more, moreCc }: { more: number; moreCc: number }) {
  if (more === 0 && moreCc === 0) return null
  return (
    <span className="shrink-0 text-meta font-medium whitespace-nowrap text-muted">
      +{more > 0 ? more : `${moreCc} cc`}
    </span>
  )
}

/** Who a thread is with, as a table's first column: the name, the rest, and what they are. */
export function WithCell({ other }: { other: ThreadRow['otherParty'] }) {
  const p = other.party
  if (!p) return <span className="text-ui text-muted">No one</span>
  const line = partyLine(p)
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <PartyMark party={p} />
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-baseline gap-1">
          <span
            title={partyName(p)}
            className={`truncate text-ui font-medium ${isDeleted(p) ? 'text-muted' : 'text-ink'}`}
          >
            {partyName(p)}
          </span>
          <MoreParties more={other.more} moreCc={other.moreCc} />
        </span>
        {line && (
          <span title={line} className="truncate text-meta text-muted">
            {line}
          </span>
        )}
      </span>
    </span>
  )
}

/** A party's name on a row's second line: the address itself when it is no one in CTWS. */
export function partyName(p: NamedParty | null): string {
  if (!p) return 'No one'
  return p.type === 'address' ? p.address : p.name
}

/**
 * The least a name keeps beside a label: 40 px, or about its own width if that is less, a Chinese
 * letter as wide as two. With less than that, the label goes to a line of its own.
 */
export function nameRoom(name: string): { minWidth: string } {
  const ems = [...name].reduce((sum, letter) => sum + (letter >= '\u2e80' ? 1 : 0.5), 0)
  return { minWidth: `min(2.5rem, ${ems}em)` }
}

/** "Bcc'd": I had it as a blind copy. */
export function BccdTag() {
  return (
    <span className="inline-flex h-5 shrink-0 items-center rounded-small bg-warn-bg px-1.5 text-meta font-medium text-warn-t">
      Bcc’d
    </span>
  )
}

const STATE_LOOK: Record<RowState['kind'], { icon: typeof AlertIcon; tint: string }> = {
  late: { icon: AlertIcon, tint: 'bg-stop-bg text-stop-t' },
  awaiting: { icon: AwaitingIcon, tint: 'bg-communication-bg text-communication-t' },
  yourTurn: { icon: ReplyIcon, tint: 'bg-hover text-ink' },
  callBack: { icon: CHANNEL_ICON.call, tint: 'bg-hover text-ink' },
}

/** How a thread stands, as a chip: late, awaiting a reply, or mine to answer. */
export function StateChip({ state }: { state: RowState }) {
  const { icon: Icon, tint } = STATE_LOOK[state.kind]
  return (
    <span
      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-control px-2 text-meta font-medium whitespace-nowrap ${tint}`}
    >
      <Icon size={12} aria-hidden="true" />
      {state.words}
    </span>
  )
}

/**
 * A row's second line where its table has no room for all its columns: what it is given, then the
 * state at the end, on a line of its own if the two do not fit.
 */
export function UnderTitle({
  state,
  className,
  stateClass = '',
  children,
}: {
  state: RowState | null
  className: string
  /** Where the state has a column before the rest do. */
  stateClass?: string
  children: ReactNode
}) {
  return (
    <span className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
      {children}
      {state && (
        <span className={`ml-auto flex ${stateClass}`}>
          <StateChip state={state} />
        </span>
      )}
    </span>
  )
}

/** Which way a message went, a small mark in communication's colour. */
export function WayMark({
  direction,
  boxed = false,
  tinted = false,
}: {
  direction: Direction
  boxed?: boolean
  /** A received one in a small tinted square, so it stands out among the sent: the sidebar. */
  tinted?: boolean
}) {
  const Way = direction === 'sent' ? SentIcon : ReceivedIcon
  const word = direction === 'sent' ? 'Sent' : 'Received'
  const received = direction === 'received'
  const look = boxed
    ? 'size-6 rounded-control bg-communication-bg text-communication-t'
    : tinted && received
      ? 'size-4.5 rounded-small bg-communication-bg text-communication-t'
      : `size-4 ${received ? 'text-communication' : 'text-muted'}`
  return (
    <span title={word} className={`inline-grid shrink-0 place-items-center ${look}`}>
      <Way size={tinted && received ? 12 : 14} aria-hidden="true" />
      <span className="sr-only">{word}</span>
    </span>
  )
}

/** A party named in a message: a person or an organisation by name and mark, an address in mono. */
export function PartyTag({ party }: { party: NamedParty }) {
  if (party.type === 'address')
    return (
      <span
        title={party.label ?? undefined}
        className="inline-flex h-6 max-w-full min-w-0 items-center rounded-control border border-dashed border-line-strong px-2 font-mono text-meta text-ink"
      >
        <span className="truncate">{party.address}</span>
      </span>
    )
  const to = partyPage(party)
  const look =
    'inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-line pr-2 pl-0.5 text-meta font-medium'
  const named = (
    <>
      <span className="scale-[0.84]">
        <PartyMark party={party} />
      </span>
      <span className="truncate">{party.name}</span>
    </>
  )
  return to === null ? (
    <span title="Deleted" className={`${look} text-muted`}>
      {named}
    </span>
  ) : (
    <Link to={to} className={`${look} text-ink hover:bg-hover max-lg:tap`}>
      {named}
    </Link>
  )
}
