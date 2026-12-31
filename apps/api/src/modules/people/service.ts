import {
  type BirthdayInput,
  type CircleId,
  type CreatePersonBody,
  type DeletedResponse,
  MAX_CHANNELS,
  type PersonAlias,
  type PersonChannel,
  REMIND_LEAD_DEFAULT,
  type UpdatePersonBody,
  type PersonId,
  personId,
} from '@ctws/contracts'
import { carryFrom, displayName, type NameParts, sortKey, splitName } from '@ctws/core'
import { newId } from '../../platform/db/ids'
import { lockDeletions, lockMessages } from '../../platform/db/locks'
import { eq, sql } from 'drizzle-orm'
import { v7 as uuidv7 } from 'uuid'
import type { Db, Tx } from '../../platform/db/client'
import { idsToKeep, replaceRows } from '../../platform/db/replace'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { editedAt } from '../../platform/db/time'
import type { Save } from '../../platform/http/saveOrder'
import { cityTimeZone } from '../../shell/cities'
import { eventLog } from '../../shell/events'
import { madeBefore } from '../../shell/made'
import { syncMentions } from '../../shell/relations'
import { markOf } from '../../shell/saves'
import { bury, leaveMessages, turnsLeft } from '../../shell/tombstones'
import { assertProjectsVisible } from '../../shell/projects'
import { DomainError } from '../../platform/errors'
import { putRoles, removeRolesOf } from '../organisations'
import { assertPossibleBirthday } from './birthdays'
import { assertCirclesVisible } from './circles'
import { getPerson, lockPerson, type PersonRow, putProjects } from './queries'
import { people, personAliases, personChannels, personCircles } from './tables'

const checkBirthday = (b: BirthdayInput | null | undefined): void => {
  if (b) assertPossibleBirthday({ ...b, year: b.year ?? null })
}

/** `null` clears the birthday; `undefined` leaves its columns alone. */
function birthdayColumns(b: BirthdayInput | null | undefined) {
  if (b === undefined) return {}
  if (b === null) {
    return {
      birthdayCalendar: null,
      birthdayYear: null,
      birthdayMonth: null,
      birthdayDay: null,
      birthdayLeapMonth: false,
      birthdayHourBranch: null,
      // Reset, or the next birthday written would inherit a lead nobody chose.
      birthdayRemindLead: REMIND_LEAD_DEFAULT,
    }
  }
  return {
    birthdayCalendar: b.calendar,
    birthdayYear: b.year ?? null,
    birthdayMonth: b.month,
    birthdayDay: b.day,
    birthdayLeapMonth: b.leapMonth,
    birthdayHourBranch: b.hourBranch ?? null,
    // Unsaid on an edit keeps the person's choice; unsaid on a create takes the default.
    ...(b.remindLead === undefined ? {} : { birthdayRemindLead: b.remindLead }),
  }
}

/**
 * The name's three parts and what follows from them: given as parts, or as one string
 * split the way the migration splits it. `current` is the stored name on an edit.
 */
function nameColumns(
  input: Pick<UpdatePersonBody, 'name' | 'givenName' | 'middleName' | 'familyName'>,
  current: NameParts | null,
) {
  const partsGiven =
    input.givenName !== undefined ||
    input.middleName !== undefined ||
    input.familyName !== undefined
  let parts: NameParts
  if (partsGiven) {
    parts = {
      givenName: input.givenName ?? current?.givenName ?? '',
      middleName: input.middleName === undefined ? (current?.middleName ?? null) : input.middleName,
      familyName: input.familyName === undefined ? (current?.familyName ?? null) : input.familyName,
    }
  } else if (input.name !== undefined) {
    const { why: _, ...split } = splitName(input.name)
    parts = split
  } else {
    return null
  }
  return { ...parts, name: displayName(parts), sortKey: sortKey(parts) }
}

/**
 * The zone a person keeps time in: set by hand, or taken from the city they live in. On
 * an edit, a city change moves a zone that came from the city and leaves one set by hand.
 */
function zoneColumns(
  input: Pick<UpdatePersonBody, 'timeZone' | 'city' | 'cityKey'>,
  current: Pick<PersonRow, 'timeZone' | 'timeZoneSource' | 'city' | 'cityKey'> | null,
) {
  const city = input.city === undefined ? (current?.city ?? null) : input.city
  const cityKey = input.cityKey === undefined ? (current?.cityKey ?? null) : input.cityKey
  const fromCity = () => {
    const zone = cityTimeZone(cityKey, city)
    return { timeZone: zone, timeZoneSource: zone === null ? null : ('city' as const) }
  }
  if (input.timeZone !== undefined) {
    return input.timeZone === null
      ? fromCity()
      : { timeZone: input.timeZone, timeZoneSource: 'manual' as const }
  }
  const cityChanged = input.city !== undefined || input.cityKey !== undefined
  if (cityChanged && current?.timeZoneSource !== 'manual') return fromCity()
  return {}
}

/** Replaces a person's other names as a set, in their given order. */
export async function putAliases(
  q: Tx,
  personId: PersonId,
  current: readonly (PersonAlias & { id: string })[],
  aliases: readonly PersonAlias[],
): Promise<void> {
  const ids = await idsToKeep<PersonAlias>(
    q,
    personAliases,
    current,
    aliases,
    (a, b) => a.name === b.name && (a.label ?? null) === (b.label ?? null),
  )
  const rows = aliases.map((a, rank) => ({
    id: ids[rank]!,
    personId,
    name: a.name,
    label: a.label ?? null,
    rank,
  }))
  await replaceRows(q, personAliases, eq(personAliases.personId, personId), rows)
}

/** Puts a person in exactly these circles. */
async function putCircleMemberships(
  q: Tx,
  personId: PersonId,
  circleIds: readonly CircleId[],
): Promise<void> {
  const rows = [...new Set(circleIds)].map((circleId) => ({ personId, circleId }))
  await replaceRows(q, personCircles, eq(personCircles.personId, personId), rows)
}

/** Replaces a person's channels as a set, in their given order. */
export async function putChannels(
  q: Tx,
  personId: PersonId,
  current: readonly (PersonChannel & { id: string })[],
  channels: readonly PersonChannel[],
): Promise<void> {
  const ids = await idsToKeep<PersonChannel>(
    q,
    personChannels,
    current,
    channels,
    (a, b) => a.kind === b.kind && a.value === b.value && (a.label ?? null) === (b.label ?? null),
  )
  const rows = channels.map((c, rank) => ({
    id: ids[rank]!,
    personId,
    kind: c.kind,
    value: c.value,
    label: c.label ?? null,
    rank,
  }))
  await replaceRows(q, personChannels, eq(personChannels.personId, personId), rows)
}

/** Gives a person this email address, after their other channels, unless they have it. */
export async function addEmail(
  tx: Tx,
  { workspaceId, now }: Actor,
  id: PersonId,
  address: string,
): Promise<void> {
  await lockPerson(tx, workspaceId, id)
  const has = await tx
    .select({
      kind: personChannels.kind,
      value: personChannels.value,
      rank: personChannels.rank,
    })
    .from(personChannels)
    .where(eq(personChannels.personId, id))
  if (has.some((c) => c.kind === 'email' && c.value.toLowerCase() === address.toLowerCase())) return
  if (has.length >= MAX_CHANNELS) {
    throw new DomainError('unprocessable', {
      detail: `this person already has ${MAX_CHANNELS} ways to be reached`,
    })
  }
  const rank = Math.max(-1, ...has.map((c) => c.rank)) + 1
  await tx
    .insert(personChannels)
    .values({ id: uuidv7(), personId: id, kind: 'email', value: address, rank })
  await tx.update(people).set({ updatedAt: now }).where(eq(people.id, id))
}

export async function createPerson(
  db: Db,
  { workspaceId, now }: Actor,
  body: CreatePersonBody,
): Promise<PersonRow> {
  checkBirthday(body.birthday)
  return db.transaction(async (tx) => {
    const id = body.id ?? newId(personId)
    const asked = { type: 'person', id: body.id, entity: 'Person' } as const
    if (await madeBefore(tx, { workspaceId, now }, people, asked)) {
      return getPerson(tx, workspaceId, id)
    }
    await assertProjectsVisible(tx, workspaceId, body.projectIds ?? [])
    await assertCirclesVisible(tx, workspaceId, body.circleIds ?? [])
    const named = nameColumns(body, null)
    if (named === null) throw new Error('a person needs a name')
    await tx.insert(people).values({
      id,
      workspaceId,
      ...named,
      ...zoneColumns(body, null),
      cityKey: body.cityKey ?? null,
      hometownKey: body.hometownKey ?? null,
      org: body.org ?? null,
      note: body.note ?? null,
      gender: body.gender ?? null,
      hometown: body.hometown ?? null,
      city: body.city ?? null,
      title: body.title ?? null,
      circle: body.circle ?? null,
      touchEvery: body.touchEvery ?? null,
      touchSetAt: body.touchEvery ? now : null,
      ...birthdayColumns(body.birthday ?? undefined),
      createdAt: now,
      updatedAt: now,
    })
    await putProjects(tx, workspaceId, id, body.projectIds ?? [])
    await putChannels(tx, id, [], body.channels ?? [])
    await putAliases(tx, id, [], body.aliases ?? [])
    await putCircleMemberships(tx, id, body.circleIds ?? [])
    await eventLog(tx, { workspaceId, now }).append({ type: 'person', id }, 'created', {
      to: { name: named.name },
    })
    if (body.note) {
      await syncMentions(tx, { workspaceId, now }, { type: 'person', id }, 'note', body.note)
    }
    return getPerson(tx, workspaceId, id)
  })
}

/** Notes written again within this many minutes are one change on the timeline. */
const SITTING_MIN = 30

export async function updatePerson(
  db: Db,
  { workspaceId, now }: Actor,
  id: PersonId,
  { from: writtenFrom, ...patch }: UpdatePersonBody,
  save: Save | null = null,
): Promise<PersonRow> {
  checkBirthday(patch.birthday)
  return db.transaction(async (tx) => {
    const mark = await markOf(tx, workspaceId, save)
    if (mark.isLate) return getPerson(tx, workspaceId, id)
    // A foreign id is not found before anything is written.
    const current = await lockPerson(tx, workspaceId, id)
    if (patch.note !== undefined && writtenFrom) {
      const joined = carryFrom(current.note ?? '', patch.note ?? '', writtenFrom, mark.of(id).last)
      patch.note = joined.trim() === '' ? null : joined
    }
    if (patch.projectIds) await assertProjectsVisible(tx, workspaceId, patch.projectIds)
    if (patch.circleIds) await assertCirclesVisible(tx, workspaceId, patch.circleIds)

    const {
      channels,
      projectIds,
      birthday,
      aliases,
      circleIds,
      name: _name,
      givenName: _g,
      middleName: _m,
      familyName: _f,
      timeZone: _z,
      ...fields
    } = patch
    // Touched even when only the channels change: a new phone number is a change to the person.
    await tx
      .update(people)
      .set({
        ...fields,
        ...(nameColumns(patch, current) ?? {}),
        ...zoneColumns(patch, current),
        ...birthdayColumns(birthday),
        ...(fields.touchEvery !== undefined ? { touchSetAt: now } : {}),
        updatedAt: editedAt(now, people.updatedAt),
      })
      .where(within(scoped(people, workspaceId), eq(people.id, id)))
    if (projectIds) await putProjects(tx, workspaceId, id, projectIds)
    if (channels) await putChannels(tx, id, current.channels, channels)
    if (aliases) await putAliases(tx, id, current.aliases, aliases)
    if (circleIds) await putCircleMemberships(tx, id, circleIds)
    const log = eventLog(tx, { workspaceId, now })
    const named2 = nameColumns(patch, current)
    if (named2 !== null && named2.name !== current.name) {
      await log.append({ type: 'person', id }, 'field_changed', {
        field: 'name',
        from: current.name,
        to: named2.name,
      })
    }
    for (const field of ['hometown', 'city', 'gender'] as const) {
      const next = fields[field]
      if (next !== undefined && next !== current[field]) {
        await log.append({ type: 'person', id }, 'field_changed', {
          field,
          from: current[field],
          to: next,
        })
      }
    }
    if (fields.note !== undefined && fields.note !== current.note) {
      const change = { from: current.note, to: fields.note }
      await log.carryOn({ type: 'person', id }, 'field_changed', change, SITTING_MIN, {
        field: 'note',
      })
      await syncMentions(tx, { workspaceId, now }, { type: 'person', id }, 'note', fields.note)
    }
    await mark.written(id)
    return getPerson(tx, workspaceId, id)
  })
}

/** Replaces a person's roles as a set, in the order given. */
export async function replaceRoles(
  db: Db,
  ctx: Actor,
  id: PersonId,
  roles: Parameters<typeof putRoles>[3],
): Promise<PersonRow> {
  return db.transaction(async (tx) => {
    await lockPerson(tx, ctx.workspaceId, id)
    await putRoles(tx, ctx, id, roles)
    await tx
      .update(people)
      .set({ updatedAt: ctx.now })
      .where(within(scoped(people, ctx.workspaceId), eq(people.id, id)))
    return getPerson(tx, ctx.workspaceId, id)
  })
}

/** Deletes a person for good: a tombstone, and the rows go. */
export async function deletePerson(
  db: Db,
  ctx: Actor,
  id: PersonId,
): Promise<DeletedResponse['undo']> {
  const { workspaceId } = ctx
  return db.transaction(async (tx) => {
    await lockDeletions(tx, workspaceId)
    await lockMessages(tx, workspaceId)
    const current = await lockPerson(tx, workspaceId, id)
    const theirs = (table: string) => ({ table, where: sql`t.person_id = ${id}` })
    const undo = await bury(tx, ctx, [{ type: 'person', id, title: current.name }], {
      type: 'person',
      id,
      title: current.name,
      rows: [
        { table: 'people', where: sql`t.id = ${id}` },
        theirs('person_aliases'),
        theirs('person_channels'),
        theirs('person_circles'),
        theirs('person_projects'),
        theirs('person_roles'),
        theirs('meeting_attendees'),
      ],
      changed: [turnsLeft({ type: 'person', id })],
      files: sql`select avatar_id as id from people where id = ${id} and avatar_id is not null`,
    })
    // The roles have no foreign key to the person (another module's table): dropped here. The
    // messages and what they recommended keep their id, and name them by the tombstone.
    await removeRolesOf(tx, ctx, id)
    await leaveMessages(tx, ctx, { type: 'person', id })
    // So do the meetings already held; those to come lose them with the row.
    await tx.execute(sql`
      insert into meeting_deleted_attendees (meeting_id, person_id)
      select a.meeting_id, a.person_id from meeting_attendees a
      join meetings m on m.id = a.meeting_id
      where a.person_id = ${id} and m.first_starts_at <= ${ctx.now}`)
    await tx.delete(people).where(eq(people.id, id))
    return undo
  })
}

/** "Later": not due again before `until`, while the last time in touch stays `since`. */
export async function setTouchLater(
  db: Db,
  ctx: Actor,
  id: PersonId,
  later: { until: string | null; since: Date | null },
): Promise<void> {
  await db
    .update(people)
    .set({ touchLaterUntil: later.until, touchLaterSince: later.since })
    .where(within(scoped(people, ctx.workspaceId), eq(people.id, id)))
}
