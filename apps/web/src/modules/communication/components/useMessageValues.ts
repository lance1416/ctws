import type {
  Channel,
  CommunicationResponse,
  ProjectId,
  Turn,
  UpdateCommunicationBody,
} from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { weekdayDay } from '../../../platform/time/dates'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useEveryProject } from '../../../shell/projects'
import { saidOf, useThingValue } from '../../../shell/thing'
import { communicationKeys, patchMessage } from '../api'
import { CHANNEL_NAME } from '../logic/filters'
import { fromNamed, reRole, toBody } from '../logic/parties'

export type Next = { turn: Turn | null; followUpOn: string | null }

/** What one message says of itself, each changed by itself, saved at once, with Undo. */
export function useMessageValues(m: CommunicationResponse) {
  const thing = { type: 'communication' as const, id: m.id, title: messageName(m) }
  const zone = useTimeZone()
  const today = useAccountToday()
  const projects = useEveryProject().data
  const awaits = [communicationKeys.all]
  const send = (patch: UpdateCommunicationBody) => patchMessage(m.id, patch)
  const subject = useThingValue<string | null>({
    thing,
    id: 'subject',
    is: m.subject,
    says: saidOf('Subject'),
    send: (to) => send({ subject: to }),
    awaits,
  })
  const channel = useThingValue<Channel>({
    thing,
    id: 'channel',
    is: m.channel,
    says: (_, to) => `Channel: ${CHANNEL_NAME[to]}`,
    // Only an email has roles: becoming one, those on it are given theirs.
    send: (to) =>
      send({
        channel: to,
        ...(to === 'email' && {
          parties: reRole(m.parties.map(fromNamed), m.direction, to).map(toBody),
        }),
      }),
    awaits,
  })
  const project = useThingValue<ProjectId | null>({
    thing,
    id: 'project',
    is: m.projectId,
    says: (_, to) =>
      to ? `Moved to ${projects?.find((p) => p.id === to)?.name}` : 'Taken out of the project',
    send: (to) => send({ projectId: to }),
    changes: ['project'],
    awaits,
  })
  const when = useThingValue<string>({
    thing,
    id: 'when',
    is: m.occurredAt,
    says: () => 'Date changed',
    send: (to) => send({ occurredAt: to }),
    awaits,
  })
  const links = useThingValue<string[]>({
    thing,
    id: 'links',
    is: m.attachments,
    says: (was, to) => (to.length > was.length ? 'Web link added' : 'Web link removed'),
    send: (to) => send({ attachments: to }),
    awaits,
  })
  const next = useThingValue<Next>({
    thing,
    id: 'next',
    is: { turn: m.turn, followUpOn: m.followUpOn },
    says: (_, to) => (to.followUpOn ? `Next: ${weekdayDay(to.followUpOn, today)}` : 'Nothing next'),
    send: (to) => send(to),
    awaits,
  })
  return { subject, channel, project, when, links, next, zone }
}

export type MessageValues = ReturnType<typeof useMessageValues>
