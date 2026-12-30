import { useRef } from 'react'
import type {
  Channel,
  CommunicationResponse,
  MeAs,
  ProjectId,
  Turn,
  UpdateCommunicationBody,
} from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { weekdayDay } from '../../../platform/time/dates'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useEveryProject } from '../../../shell/projects'
import { saidOf, useThingSet, useThingValue } from '../../../shell/thing'
import { communicationKeys, patchMessage, readMessage, waitEnded } from '../api'
import { asTheyStood } from '../logic/asTheyStood'
import { CHANNEL_NAME } from '../logic/filters'
import { fromNamed, reRole, toBody, type FormParty } from '../logic/parties'

type Way = {
  channel: Channel
  parties: FormParty[]
  meAs: MeAs | null
  turn: Turn | null
  followUpOn: string | null
}

/** Said with Undo, which brings back the date and so the wait. */
export const WAIT_ENDED = 'Date changed. The wait has ended'

export type Next = { turn: Turn | null; followUpOn: string | null }

/** What one message says of itself, each changed by itself, saved at once, with Undo. */
export function useMessageValues(
  m: CommunicationResponse,
  /** Whether its thread waits: a new date can end that. */
  waits: boolean,
) {
  const thing = { type: 'communication' as const, id: m.id, title: messageName(m) }
  const zone = useTimeZone()
  const today = useAccountToday()
  const projects = useEveryProject().data
  const awaits = [communicationKeys.all]
  // Of the last change of date, for what is said of it.
  const ended = useRef(false)
  const send = (patch: UpdateCommunicationBody, how?: { keepalive?: true }) =>
    patchMessage(m.id, patch, how)
  const subject = useThingValue<string | null>({
    thing,
    id: 'subject',
    is: m.subject,
    says: saidOf('Subject'),
    send: (to, how) => send({ subject: to }, how),
    awaits,
  })
  // With all that the server lets go of as the channel changes, so that Undo brings it back.
  const channel = useThingValue<Way>({
    thing,
    id: 'channel',
    is: {
      channel: m.channel,
      parties: m.parties.map(fromNamed),
      meAs: m.meAs,
      turn: m.turn,
      followUpOn: m.followUpOn,
    },
    says: (_, to) => `Channel: ${CHANNEL_NAME[to.channel]}`,
    // Only an email has roles: becoming one, those on it are given theirs.
    send: (to, how) =>
      send(
        {
          channel: to.channel,
          ...(to.channel === 'email' && {
            parties: reRole(to.parties, m.direction, to.channel).map(toBody),
          }),
        },
        how,
      ),
    undo: async ({ parties, ...was }) => {
      const now = await readMessage(m.id)
      return send({
        ...was,
        parties: asTheyStood(now.parties.map(fromNamed), parties, now.direction, was.channel).map(
          toBody,
        ),
      })
    },
    awaits,
  })
  const project = useThingValue<ProjectId | null>({
    thing,
    id: 'project',
    is: m.projectId,
    says: (_, to) => {
      if (to === null) return 'Taken out of the project'
      const name = projects?.find((p) => p.id === to)?.name
      return name ? `Moved to ${name}` : 'Project changed'
    },
    send: (to, how) => send({ projectId: to }, how),
    changes: ['project'],
    awaits,
  })
  const when = useThingValue<string>({
    thing,
    id: 'when',
    is: m.occurredAt,
    says: () => (ended.current ? WAIT_ENDED : 'Date changed'),
    send: async (to, how) => {
      await send({ occurredAt: to }, how)
      ended.current = waits && !how.keepalive && (await waitEnded(m.threadId))
    },
    awaits,
  })
  const links = useThingSet<string>({
    thing,
    id: 'links',
    is: m.attachments,
    says: (was, to) => (to.length > was.length ? 'Web link added' : 'Web link removed'),
    readNow: async () => (await readMessage(m.id)).attachments,
    send: (to, how) => send({ attachments: to }, how),
    awaits,
  })
  const next = useThingValue<Next>({
    thing,
    id: 'next',
    is: { turn: m.turn, followUpOn: m.followUpOn },
    says: (_, to) => (to.followUpOn ? `Next: ${weekdayDay(to.followUpOn, today)}` : 'Nothing next'),
    send: (to, how) => send(to, how),
    awaits,
  })
  return { subject, channel, project, when, links, next, zone }
}

export type MessageValues = ReturnType<typeof useMessageValues>
