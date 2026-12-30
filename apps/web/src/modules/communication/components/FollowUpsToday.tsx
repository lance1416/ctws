import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { dueLine, shortDay, ymd } from '../../../platform/time/dates'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { PhoneSection } from '../../../platform/ui/PhoneSection'
import { FollowUpIcon } from '../../../platform/ui/icons'
import type { AwaitingRow } from '@ctws/contracts'
import { messageWay } from '@ctws/core'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import type { InspectorList } from '../../../shell/contract'
import { AllInInspector, ListHead } from '../../../shell/inspector'
import { useSaysEmpty } from '../../../shell/rows'
import { OrganisationMark } from '../../organisations'
import { followUpsQuery } from '../api'
import { followUpTone, stepLine, stepOf, TONE } from '../../../shell/turns'
import { titleOf } from '../logic/threads'
import { AwaitingActions } from './AwaitingActions'
import { PartyMark, partyName } from './Parties'

/**
 * Follow up on Today: the messages whose day has come, to chase, to answer or to call back about, each with who it is with, when it was sent and when it fell due, and the two ways on: log
 * the reply, or follow up on Monday. With none, the block is its head saying so.
 */
export function FollowUpsToday({ today }: { today: string }) {
  const followUps = useQuery(followUpsQuery())
  const rows = followUps.data ?? []
  const none = followUps.data !== undefined && rows.length === 0
  useSaysEmpty(none)
  if (isUnread(followUps))
    return (
      <Block badge={FOLLOW_UP_BADGE} title="Follow up">
        <BlockFailed what="follow-ups" onRetry={() => void followUps.refetch()} />
      </Block>
    )
  if (none) return null
  return (
    <Block badge={FOLLOW_UP_BADGE} title="Follow up" count={rows.length}>
      <ul className="flex flex-col p-1.5">
        {rows.slice(0, SHOWN).map((m) => (
          <FollowUpRow key={m.id} message={m} today={today} />
        ))}
      </ul>
      {rows.length > SHOWN && (
        <AllInInspector list={FOLLOW_UPS} count={rows.length} className={ALL_ROW} />
      )}
    </Block>
  )
}

/** One message to chase or answer: who, when sent and when it fell due, then its two ways on. */
function FollowUpRow({ message: m, today }: { message: AwaitingRow; today: string }) {
  const timeZone = useTimeZone()
  const who = m.otherParty.party
  const step = stepOf(m.turn, m.channel)
  const sent = ymd(new Date(m.occurredAt), timeZone)
  return (
    // Its face under the block's badge and its words under the block's name, as the other blocks
    // in Today's right column have them.
    <li
      data-follow-up={m.id}
      className="flex flex-col gap-1.5 rounded-control px-1.5 py-2 hover:bg-hover"
    >
      <Link
        to={`/communication/${m.id}`}
        className="flex min-w-0 items-center gap-x-2 gap-y-1 max-lg:min-h-11 max-lg:flex-wrap"
      >
        {who ? <PartyMark party={who} /> : <OrganisationMark name="?" />}
        <span className="flex min-w-0 flex-1 flex-col max-lg:basis-[calc(100%-2rem)]">
          {/* On a phone, a row's two steps, the name on up to two lines. */}
          <span className="text-ui text-ink max-lg:line-clamp-2 max-lg:text-row lg:truncate">
            {titleOf({ title: m.threadTitle, titleChannel: m.channel }, who)}
          </span>
          <span className="flex flex-wrap gap-x-2.5 text-meta text-muted max-lg:text-row-sub">
            {who && <span>{partyName(who)}</span>}
            <span className="whitespace-nowrap">
              {messageWay(m.channel, m.direction)} {shortDay(sent, today)}
            </span>
          </span>
        </span>
        {/* When it fell due, as its own tag: on the right, on a phone under the words. */}
        {m.followUpOn && (
          <span
            className={`inline-flex h-5.5 shrink-0 items-center rounded-control px-2 text-meta font-medium max-lg:ml-8 ${
              step === 'follow-up' && m.followUpOn >= today
                ? TONE.soon
                : TONE[followUpTone(m.followUpOn, today)]
            }`}
          >
            {step !== 'follow-up'
              ? stepLine(step, m.followUpOn, today)
              : m.followUpOn < today
                ? dueLine(m.followUpOn, today).replace(/^Due/, 'Was due')
                : dueLine(m.followUpOn, today)}
          </span>
        )}
      </Link>
      <AwaitingActions message={m} later="monday" />
    </li>
  )
}

/** The whole of Follow up, in the inspector beside Today. */
function FollowUpsList() {
  const followUps = useQuery(followUpsQuery())
  const today = useAccountToday()
  const rows = followUps.data ?? []
  return (
    <>
      <ListHead badge={FOLLOW_UP_BADGE} title="Follow up" count={rows.length} />
      <ul className="flex flex-col p-1.5">
        {rows.map((m) => (
          <FollowUpRow key={m.id} message={m} today={today} />
        ))}
      </ul>
    </>
  )
}

const FOLLOW_UP_BADGE = {
  icon: FollowUpIcon,
  tint: 'bg-communication-bg text-communication-t',
}

/** Today's Follow up names its full list by this. */
const FOLLOW_UPS = 'today-follow-ups'

export const followUpLists: InspectorList[] = [
  { name: FOLLOW_UPS, label: 'Today', icon: FollowUpIcon, Body: FollowUpsList },
]

/** A block's rows before its "All N". */
const SHOWN = 5

/** A block's "All N", a row at its foot. */
const ALL_ROW =
  'flex h-9 max-lg:h-11 w-full items-center border-t border-line px-4 text-ui text-muted hover:bg-hover hover:text-ink'

/**
 * Follow up on a phone's Today: the same rows as a section after Overdue, drawn only when
 * something is to be chased.
 */
export function FollowUpsPhone({ today }: { today: string }) {
  const followUps = useQuery(followUpsQuery())
  const rows = followUps.data ?? []
  useSaysEmpty(followUps.data !== undefined && rows.length === 0)
  if (rows.length === 0) return null
  return (
    <PhoneSection
      icon={<FollowUpIcon size={14} className="text-communication" />}
      title="Follow up"
      count={rows.length}
      foot={
        rows.length > SHOWN && (
          <AllInInspector list={FOLLOW_UPS} count={rows.length} className={ALL_ROW} />
        )
      }
    >
      {rows.slice(0, SHOWN).map((m) => (
        <FollowUpRow key={m.id} message={m} today={today} />
      ))}
    </PhoneSection>
  )
}
