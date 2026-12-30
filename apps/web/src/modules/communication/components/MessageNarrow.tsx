import { communicationId, idFrom } from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isGone } from '../../../platform/http/gone'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { shortDay, ymd } from '../../../platform/time/dates'
import { DUE_CHIP, dueTone } from '../../../platform/time/dueTone'
import { BlockFailed } from '../../../platform/ui/Block'
import {
  CHANNEL_ICON,
  FollowUpIcon,
  KIND_ICON,
  ReceivedIcon,
  ReplyIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { LINK } from '../../../platform/ui/buttonStyles'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { InspectLink, NarrowHead, PropRow, PropRows } from '../../../shell/inspector'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { messageParties } from '../../../shell/timeline'
import { messageQuery } from '../api'
import { followUpChip, stepLine, stepOf } from '../../../shell/turns'
import { COMMUNICATION_ID } from '../logic/id'
import { AwaitingActions } from './AwaitingActions'
import { CHANNEL_WORDS } from './LogMessage'
import { ReminderChip } from '../../../shell/reminders'
import { PartyMark } from './Parties'

/**
 * A message in the inspector; while it waits on them or on me, with Reply and the day of it.
 */
export function MessageNarrow({ id }: { id: string }) {
  const message = useQuery(messageQuery(idFrom(communicationId, id)))
  const today = useAccountToday()
  const zone = useTimeZone()
  const projects = useEveryProject()
  const m = message.data
  if (isGone(message.error))
    return <p className="p-4 text-ui text-muted">This message is not here any more.</p>
  if (!m)
    return message.isError ? (
      <BlockFailed what="message" onRetry={() => void message.refetch()} />
    ) : null
  const Way = m.direction === 'sent' ? SentIcon : ReceivedIcon
  const Channel = CHANNEL_ICON[m.channel]
  const project = m.projectId ? projects.data?.find((p) => p.id === m.projectId) : null
  const { turn, followUpOn } = m
  const waiting = turn && turn !== 'nobody' && followUpOn ? { ...m, turn, followUpOn } : null
  const step = waiting && stepOf(waiting.turn, m.channel)
  const TurnIcon = step === 'follow-up' ? FollowUpIcon : ReplyIcon
  return (
    <>
      <NarrowHead
        mark={<Way size={20} aria-hidden="true" className={KIND_TEXT.communication} />}
        title={messageName(m)}
        tags={
          <>
            <span className="text-muted">
              {m.direction === 'sent' ? 'Sent' : 'Received'}{' '}
              <span className="font-mono tabular-nums">
                {shortDay(ymd(new Date(m.occurredAt), zone), today)}
              </span>
            </span>
            {waiting && (
              <span
                className={`inline-flex h-5.5 items-center gap-1 rounded-small px-2 font-medium ${DUE_CHIP[dueTone(waiting.followUpOn, today)]}`}
              >
                <TurnIcon size={12} aria-hidden="true" />
                {step === 'follow-up'
                  ? `Follow up ${followUpChip(waiting.followUpOn, today)}`
                  : stepLine(step!, waiting.followUpOn, today)}
              </span>
            )}
            <ReminderChip thing={{ type: 'communication', id, title: messageName(m) }} />
          </>
        }
      />
      <PropRows>
        {messageParties(m.channel, m.parties).map(({ word, people }) => (
          <PropRow key={word} icon={KIND_ICON.person} label={word}>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {people.map((p) =>
                p.type === 'address' ? (
                  <span key={p.address} className="font-mono text-meta">
                    {p.address}
                  </span>
                ) : p.deleted ? (
                  <span
                    key={`${p.type}:${p.id}`}
                    title="Deleted"
                    className="inline-flex items-center gap-1.5 text-muted"
                  >
                    {p.type === 'person' && <PartyMark party={p} />}
                    {p.name}
                  </span>
                ) : (
                  <InspectLink
                    key={`${p.type}:${p.id}`}
                    thing={{ type: p.type, id: p.id }}
                    to={`/${p.type === 'person' ? 'people' : 'organisations'}/${p.id}`}
                    className="inline-flex items-center gap-1.5 hover:underline"
                  >
                    {p.type === 'person' && <PartyMark party={p} />}
                    {p.name}
                  </InspectLink>
                ),
              )}
            </span>
          </PropRow>
        ))}
        <PropRow icon={Channel} label="Channel">
          {CHANNEL_WORDS[m.channel]}
        </PropRow>
        <PropRow icon={KIND_ICON.project} label="Project">
          {project && (
            <InspectLink
              thing={{ type: 'project', id: project.id }}
              to={`/projects/${project.id}`}
              className="inline-flex items-center gap-1.5 hover:underline"
            >
              <ProjectSquare project={project} />
              {project.name}
            </InspectLink>
          )}
        </PropRow>
      </PropRows>
      {m.body && (
        <div className="border-t border-line px-4 py-3 text-ui">
          <NoteBody source={m.body} />
        </div>
      )}
      {waiting && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
          <AwaitingActions message={waiting} later="monday" />
        </div>
      )}
      <p className="border-t border-line px-4 py-3 text-ui">
        <Link to={`/${COMMUNICATION_ID}/threads/${m.threadId}`} className={`${LINK} max-lg:tap`}>
          Open the thread
        </Link>
      </p>
    </>
  )
}
