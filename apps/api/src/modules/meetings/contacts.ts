import type { ContactBefore, PersonId, WorkspaceId } from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import { lastAbout, type LinkRegistry } from '../../shell/links'
import { attendeesOf, type OccurrenceRow } from './queries'

/**
 * The last message or meeting with each attendee before an occurrence: before it began, and for
 * one still to come, by now. Someone never in touch is left out. The threads stand as they do
 * today, whenever the occurrence was.
 */
export async function contactsBefore(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  one: OccurrenceRow,
  at: { now: Date; timezone: string },
): Promise<{ personId: PersonId; last: ContactBefore }[]> {
  const people = (await attendeesOf(q, [one.meetingId])).get(one.meetingId) ?? []
  const until = new Date(Math.min(one.startsAt.getTime() - 1, at.now.getTime()))
  const ids = people.map((p) => p.id)
  const last = await lastAbout(registry, q, workspaceId, ids, until)
  const threads = [...last.values()].flatMap(({ of }) =>
    of.type === 'communication' ? [of.threadId] : [],
  )
  const turns = await registry.of('communication').turnsIn?.(q, workspaceId, threads, at)
  return people.flatMap(({ id }) => {
    const exchange = last.get(id)
    if (!exchange) return []
    const { at: when, of } = exchange
    return [
      {
        personId: id,
        last:
          of.type === 'communication'
            ? {
                ...of,
                at: when,
                ...(turns?.get(of.threadId) ?? { turn: null, channel: null, followUpOn: null }),
              }
            : { ...of, at: when },
      },
    ]
  })
}
