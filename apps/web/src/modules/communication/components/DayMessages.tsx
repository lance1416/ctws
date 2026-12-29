import type { Direction } from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { clockTime } from '@ctws/core/clock'
import { useQuery } from '@tanstack/react-query'
import { useTimeZone } from '../../../shell/auth'
import { DayThing, DayThings } from '../../../shell/review'
import { dayMessagesQuery } from '../api'
import { COMMUNICATION_ID } from '../logic/id'
import { MoreParties, PartyMark, partyName } from './Parties'

function DayMessages({ day, direction }: { day: string; direction: Direction }) {
  const zone = useTimeZone()
  const messages = useQuery(dayMessagesQuery(day))
  return (
    <DayThings what="messages" query={messages}>
      {messages.data
        ?.filter((m) => m.direction === direction)
        .map((m) => (
          <DayThing
            key={m.id}
            to={`/${COMMUNICATION_ID}/threads/${m.threadId}`}
            lead={m.otherParty.party && <PartyMark party={m.otherParty.party} />}
            title={messageName(m)}
            under={
              <>
                <span title={partyName(m.otherParty.party)} className="truncate">
                  {partyName(m.otherParty.party)}
                </span>
                <MoreParties more={m.otherParty.more} moreCc={m.otherParty.moreCc} />
              </>
            }
            time={clockTime(new Date(m.occurredAt), zone)}
          />
        ))}
    </DayThings>
  )
}

/** A day's messages sent, each with who it is with, opening its thread. */
export const SentThatDay = ({ day }: { day: string }) => <DayMessages day={day} direction="sent" />
/** And those received. */
export const ReceivedThatDay = ({ day }: { day: string }) => (
  <DayMessages day={day} direction="received" />
)
