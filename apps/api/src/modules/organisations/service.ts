import {
  idFrom,
  MAX_NOTE,
  type CreateOrganisationBody,
  type DeletedResponse,
  type OrganisationId,
  organisationId,
  type PersonId,
  type PersonRoleInput,
  roleId,
  type UpdateOrganisationBody,
} from '@ctws/contracts'
import { carryFrom } from '@ctws/core'
import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { Db, Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { lockDeletions, lockMessages } from '../../platform/db/locks'
import { idsToKeep, replaceRows } from '../../platform/db/replace'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { editedAt } from '../../platform/db/time'
import type { Save } from '../../platform/http/saveOrder'
import { eventLog } from '../../shell/events'
import { madeBefore } from '../../shell/made'
import { syncMentions } from '../../shell/relations'
import { reminderOf } from '../../shell/reminders'
import { markOf } from '../../shell/saves'
import { bury, fold, leaveMessages, turnsLeft } from '../../shell/tombstones'
import { asOne, reminderLeftOut } from './asOne'
import { MergeIntoItself, NotesTooLong } from './errors'
import {
  assertOrganisationsVisible,
  getOrganisation,
  lockOrganisation,
  monthOf,
  monthStart,
  rolesOf,
} from './queries'
import { type Organisation, organisations, personRoles } from './tables'

const subject = (id: OrganisationId) => ({ type: 'organisation' as const, id })

export async function createOrganisation(
  db: Db,
  ctx: Actor,
  body: CreateOrganisationBody,
): Promise<Organisation> {
  return db.transaction(async (tx) => {
    const id = body.id ?? newId(organisationId)
    const named = { type: 'organisation', id: body.id, entity: 'Organisation' } as const
    if (await madeBefore(tx, ctx, organisations, named)) {
      return getOrganisation(tx, ctx.workspaceId, id)
    }
    const [row] = await tx
      .insert(organisations)
      .values({
        id,
        workspaceId: ctx.workspaceId,
        name: body.name,
        type: body.type ?? null,
        website: body.website ?? null,
        city: body.city ?? null,
        cityKey: body.cityKey ?? null,
        note: body.note ?? null,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .returning()
    await eventLog(tx, ctx).append(subject(row!.id), 'created', { to: { name: row!.name } })
    if (row!.note) await syncMentions(tx, ctx, subject(row!.id), 'note', row!.note)
    return row!
  })
}

/** Notes save as they are written: one sitting is one line of the timeline. */
const SITTING_MIN = 30

/**
 * Patches the fields, one `field_changed` per field that changed; nothing changed logs nothing. A
 * `save` that this editor has since replaced, or sent already, writes nothing.
 */
export async function updateOrganisation(
  db: Db,
  ctx: Actor,
  id: OrganisationId,
  { from: writtenFrom, ...patch }: UpdateOrganisationBody,
  save: Save | null = null,
): Promise<Organisation> {
  return db.transaction(async (tx) => {
    const mark = await markOf(tx, ctx.workspaceId, save)
    if (mark.isLate) return getOrganisation(tx, ctx.workspaceId, id)
    const row = await lockOrganisation(tx, ctx.workspaceId, id)
    if (patch.note !== undefined && writtenFrom) {
      const joined = carryFrom(row.note ?? '', patch.note ?? '', writtenFrom, mark.of(id).last)
      patch.note = joined.trim() === '' ? null : joined
    }
    const log = eventLog(tx, ctx)
    const changed: Partial<Pick<Organisation, keyof typeof patch>> = {}
    for (const field of ['name', 'type', 'website', 'city', 'cityKey', 'note'] as const) {
      const next = patch[field]
      if (next !== undefined && next !== row[field]) {
        // Each field's own type is the row's; the loop cannot say so field by field.
        ;(changed as Record<string, unknown>)[field] = next
        if (field === 'note') {
          const change = { from: row.note, to: next }
          await log.carryOn(subject(id), 'field_changed', change, SITTING_MIN, { field })
        } else {
          await log.append(subject(id), 'field_changed', { field, from: row[field], to: next })
        }
      }
    }
    await mark.written(id)
    if (Object.keys(changed).length === 0) return row
    const [updated] = await tx
      .update(organisations)
      .set({ ...changed, updatedAt: editedAt(ctx.now, organisations.updatedAt) })
      .where(eq(organisations.id, id))
      .returning()
    if (changed.note !== undefined) await syncMentions(tx, ctx, subject(id), 'note', updated!.note)
    return updated!
  })
}

/**
 * Deletes an organisation for good: a tombstone, by which the messages with it go on naming it;
 * the roles at it go with it.
 */
export async function deleteOrganisation(
  db: Db,
  ctx: Actor,
  id: OrganisationId,
): Promise<DeletedResponse['undo']> {
  return db.transaction(async (tx) => {
    await lockDeletions(tx, ctx.workspaceId)
    await lockMessages(tx, ctx.workspaceId)
    const row = await lockOrganisation(tx, ctx.workspaceId, id)
    const undo = await bury(tx, ctx, [{ type: 'organisation', id, title: row.name }], {
      type: 'organisation',
      id,
      title: row.name,
      rows: [
        { table: 'organisations', where: sql`t.id = ${id}` },
        { table: 'person_roles', where: sql`t.organisation_id = ${id}` },
      ],
      changed: [turnsLeft({ type: 'organisation', id })],
    })
    await leaveMessages(tx, ctx, { type: 'organisation', id })
    await tx.delete(organisations).where(eq(organisations.id, row.id))
    return undo
  })
}

/** What the one that goes says of itself, written on the one that stays; its note as `fold` left it. */
async function bringDetails(
  tx: Tx,
  ctx: Actor,
  goneId: OrganisationId,
  keptId: OrganisationId,
  leftOut: string | null,
): Promise<void> {
  const gone = await getOrganisation(tx, ctx.workspaceId, goneId)
  const kept = await getOrganisation(tx, ctx.workspaceId, keptId)
  const one = asOne(kept, gone, leftOut)
  if (one.note !== kept.note && (one.note ?? '').length > MAX_NOTE) throw new NotesTooLong(MAX_NOTE)
  await tx
    .update(organisations)
    .set({ ...one, updatedAt: editedAt(ctx.now, organisations.updatedAt) })
    .where(eq(organisations.id, keptId))
  await syncMentions(tx, ctx, subject(keptId), 'note', one.note)
}

/**
 * Folds one organisation into another: what it says of itself, its roles, the exchanges it was party
 * to and all that was kept on it move across, and it is deleted. A role that would then repeat one at the target is
 * kept too: two roles at the same company are two roles.
 */
export async function mergeOrganisation(
  db: Db,
  ctx: Actor,
  id: OrganisationId,
  into: OrganisationId,
): Promise<Organisation> {
  if (id === into) throw new MergeIntoItself()
  return db.transaction(async (tx) => {
    await lockDeletions(tx, ctx.workspaceId)
    await lockMessages(tx, ctx.workspaceId)
    const gone = await lockOrganisation(tx, ctx.workspaceId, id)
    const kept = await lockOrganisation(tx, ctx.workspaceId, into)
    await tx
      .update(personRoles)
      .set({ organisationId: kept.id })
      .where(eq(personRoles.organisationId, gone.id))
    const leftOut = reminderLeftOut(
      await reminderOf(tx, ctx.workspaceId, subject(kept.id)),
      await reminderOf(tx, ctx.workspaceId, subject(gone.id)),
    )
    await fold(tx, ctx, 'organisation', gone.id, kept.id)
    await bringDetails(tx, ctx, gone.id, kept.id, leftOut)
    // The exchanges it was party to are the kept one's now; one that already named both keeps
    // the one row, with the stronger of the two roles so that no email loses its From: of the
    // roles said, and of those kept while it is no email.
    const strength = (role: SQL) =>
      sql`coalesce(array_position(array['bcc', 'cc', 'to', 'from'], ${role}), 0)`
    await tx.execute(sql`
      with dropped as (
        delete from communication_parties p
        where p.party_type = 'organisation' and p.party_id = ${gone.id}
          and exists (
            select 1 from communication_parties k
            where k.communication_id = p.communication_id
              and k.party_type = 'organisation' and k.party_id = ${kept.id})
        returning p.communication_id, p.role, p.kept_role)
      update communication_parties k set
        role = case when ${strength(sql`d.role`)} > ${strength(sql`k.role`)}
          then d.role else k.role end,
        kept_role = case when ${strength(sql`d.kept_role`)} > ${strength(sql`k.kept_role`)}
          then d.kept_role else k.kept_role end
      from dropped d
      where k.communication_id = d.communication_id
        and k.party_type = 'organisation' and k.party_id = ${kept.id}`)
    await tx.execute(sql`
      update communication_parties set party_id = ${kept.id}
      where party_type = 'organisation' and party_id = ${gone.id}`)
    await tx.delete(organisations).where(eq(organisations.id, gone.id))
    // What was merged into it before is in the one that stays now, so their addresses lead there.
    await tx.execute(sql`
      update events set object_id = ${kept.id}
      where object_type = 'organisation' and object_id = ${gone.id} and type = 'merged'`)
    await tx.execute(
      sql`delete from events where object_type = 'organisation' and object_id = ${gone.id}`,
    )
    await eventLog(tx, ctx).append(subject(kept.id), 'merged', {
      from: { id: gone.id, name: gone.name },
    })
    return getOrganisation(tx, ctx.workspaceId, kept.id)
  })
}

/** Forgets a person's roles, when the person goes. For the people module. */
export async function removeRolesOf(tx: Tx, ctx: Actor, personId: PersonId): Promise<void> {
  await tx
    .delete(personRoles)
    .where(within(scoped(personRoles, ctx.workspaceId), eq(personRoles.personId, personId)))
}

/** Replaces a person's roles as a set, in the given order. For the people module. */
export async function putRoles(
  tx: Tx,
  ctx: Actor,
  personId: PersonId,
  roles: readonly PersonRoleInput[],
): Promise<void> {
  await assertOrganisationsVisible(
    tx,
    ctx.workspaceId,
    roles.map((r) => r.organisationId),
  )
  // What changed, by organisation, before the set is replaced.
  const before = (await rolesOf(tx, ctx.workspaceId, [personId])).get(personId) ?? []
  const log = eventLog(tx, ctx)
  const person = { type: 'person' as const, id: personId }
  const shape = (r: { title: string | null; from: string | null; to: string | null }) => ({
    title: r.title,
    from: r.from,
    to: r.to,
  })
  const wasAt = new Map(before.map((r) => [r.organisationId, r]))
  // Each line names the organisation, as it is called now: "Staff engineer at Stripe".
  const at = [...new Set(roles.map((r) => r.organisationId))]
  const named = new Map(
    at.length === 0
      ? []
      : (
          await tx
            .select({ id: organisations.id, name: organisations.name })
            .from(organisations)
            .where(within(scoped(organisations, ctx.workspaceId), inArray(organisations.id, at)))
        ).map((o) => [o.id, o.name]),
  )
  const nowAt = new Map(
    roles.map((r) => [
      r.organisationId,
      { title: r.title ?? null, from: r.from ?? null, to: r.to ?? null },
    ]),
  )
  for (const [organisationId, next] of nowAt) {
    const was = wasAt.get(organisationId)
    if (!was) {
      await log.append(person, 'role_added', {
        organisationId,
        organisationName: named.get(organisationId) ?? null,
        ...next,
      })
    } else if (
      was.title !== next.title ||
      monthOf(was.fromMonth) !== next.from ||
      monthOf(was.toMonth) !== next.to
    ) {
      await log.append(person, 'role_changed', {
        organisationId,
        organisationName: named.get(organisationId) ?? was.organisationName,
        from: { title: was.title, from: monthOf(was.fromMonth), to: monthOf(was.toMonth) },
        to: shape(next),
      })
    }
  }
  for (const [organisationId, was] of wasAt) {
    if (!nowAt.has(organisationId)) {
      await log.append(person, 'role_removed', {
        organisationId,
        organisationName: was.organisationName,
        title: was.title,
      })
    }
  }
  const asRole = (r: PersonRoleInput) =>
    JSON.stringify([r.organisationId, r.title ?? null, r.from ?? null, r.to ?? null])
  const ids = await idsToKeep<PersonRoleInput>(
    tx,
    personRoles,
    before.map((r) => ({
      id: r.id,
      organisationId: r.organisationId,
      title: r.title,
      from: monthOf(r.fromMonth),
      to: monthOf(r.toMonth),
    })),
    roles,
    (a, b) => asRole(a) === asRole(b),
  )
  await replaceRows(
    tx,
    personRoles,
    within(scoped(personRoles, ctx.workspaceId), eq(personRoles.personId, personId)),
    roles.map((r, rank) => ({
      id: idFrom(roleId, ids[rank]!),
      workspaceId: ctx.workspaceId,
      personId,
      organisationId: r.organisationId,
      title: r.title ?? null,
      fromMonth: monthStart(r.from),
      toMonth: monthStart(r.to),
      rank,
    })),
  )
}
