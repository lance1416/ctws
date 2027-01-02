import type {
  CreateMeetingBody,
  MeetingId,
  MeetingSeries,
  UserId,
  WorkspaceId,
} from '@ctws/contracts'
import { eq, type SQL, sql } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import { replaceRows } from '../../platform/db/replace'
import { scoped, within } from '../../platform/db/scope'
import { anyOf } from '../../platform/db/sql'
import { groupBy } from '../../platform/values'
import { NotInThisTeamError, stillIn, teamIds, whoAre } from '../../shell/members'
import { MembersOnlyError, PeopleOnlyError } from './errors'
import { meetingMembers, meetings } from './tables'

/** Who takes part, as it is asked for: the whole team, or these. */
export type Chosen = NonNullable<CreateMeetingBody['members']>

/** Who takes part, as it is read; null in a private workspace. */
export type Members = MeetingSeries['members']

/**
 * Whether the person takes part: the condition for joined lists and "mine". Only for somebody who
 * is in the workspace of the meetings, as the whole team is whoever is in it.
 */
export const takesPart = (userId: UserId): SQL => sql`(${meetings.wholeTeam} or exists (
  select 1 from ${meetingMembers}
  where ${meetingMembers.meetingId} = ${meetings.id} and ${meetingMembers.userId} = ${userId}))`

/** Says who takes part in each of these meetings of a team. */
export async function membersIn(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly MeetingId[],
): Promise<(meeting: { id: MeetingId; wholeTeam: boolean }) => Members> {
  const inTeam = (await teamIds(q, workspaceId)) ?? []
  const who = await whoAre(q, inTeam)
  const team = inTeam.flatMap((id) => who.get(id) ?? [])
  const rows = await q
    .select({ meetingId: meetingMembers.meetingId, userId: meetingMembers.userId })
    .from(meetingMembers)
    .where(
      within(scoped(meetingMembers, workspaceId), sql`${meetingMembers.meetingId} = ${anyOf(ids)}`),
    )
  const chosen = groupBy(
    rows,
    (r) => r.meetingId,
    (r) => r.userId,
  )
  return ({ id, wholeTeam }) => ({
    wholeTeam,
    people: wholeTeam ? team : team.filter((one) => chosen.get(id)?.includes(one.id)),
  })
}

/** A team's meeting has members, and a private one has people: neither takes the other's. */
export function assertItsOwn(
  isTeam: boolean,
  asked: { attendeeIds?: unknown; members?: unknown },
): void {
  if (isTeam && asked.attendeeIds !== undefined) throw new MembersOnlyError()
  if (!isTeam && asked.members !== undefined) throw new PeopleOnlyError()
}

type Series = { workspaceId: WorkspaceId; id: MeetingId }

const write = async (tx: Tx, { workspaceId, id }: Series, chosen: Chosen): Promise<void> => {
  await tx
    .update(meetings)
    .set({ wholeTeam: chosen === 'team' })
    .where(within(scoped(meetings, workspaceId), eq(meetings.id, id)))
  await replaceRows(
    tx,
    meetingMembers,
    within(scoped(meetingMembers, workspaceId), eq(meetingMembers.meetingId, id)),
    chosen === 'team' ? [] : chosen.map((userId) => ({ workspaceId, meetingId: id, userId })),
  )
}

/** Makes these who takes part in the series. Refused when one of them is not in the team. */
export async function putMembers(tx: Tx, series: Series, asked: Chosen): Promise<void> {
  const chosen = inOrder(asked)
  // Before any row goes, or somebody who leaves now and this could wait for each other.
  if (chosen !== 'team') {
    const here = await stillIn(tx, series.workspaceId, chosen)
    if (here.length !== chosen.length) throw new NotInThisTeamError()
  }
  await write(tx, series, chosen)
}

/** Those of them who have not left the team, and do not leave it until the transaction ends. */
export const withoutLeft = async (
  tx: Tx,
  workspaceId: WorkspaceId,
  chosen: Chosen,
): Promise<Chosen> => (chosen === 'team' ? chosen : inOrder(await stillIn(tx, workspaceId, chosen)))

/** The same for a series that takes over from another: who has just left does not go with it. */
export async function carryMembers(tx: Tx, series: Series, was: Chosen): Promise<void> {
  await write(tx, series, await withoutLeft(tx, series.workspaceId, was))
}

/** Each once and in one order, so that two can be compared, and a change taken back is known. */
export const inOrder = (chosen: Chosen): Chosen =>
  chosen === 'team' ? chosen : [...new Set(chosen)].sort()

/** Those who take part, as they would be asked for. */
export const chosenOf = ({ wholeTeam, people }: NonNullable<Members>): Chosen =>
  wholeTeam ? 'team' : inOrder(people.map((p) => p.id))
