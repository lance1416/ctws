import type { OrganisationId, PersonId, PersonRoleInput, ProjectId } from '@ctws/contracts'
import { currentRole } from '@ctws/core'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { DomainError } from '../../platform/errors'
import { scoped, within } from '../../platform/db/scope'
import {
  byField,
  type ConnectionFieldSource,
  type ConnectionSource,
  named,
} from '../../shell/connections'
import { assertProjectsVisible } from '../../shell/projects'
import { monthOf, putRoles, rolesOf } from '../organisations'
import { lockPerson } from './queries'
import { people, personProjects } from './tables'

const member: ConnectionFieldSource = {
  field: 'member',
  holder: 'person',
  values: ['project'],
  one: false,
  connects: true,
  held: (q, workspaceId, ids) =>
    q
      .select({ holder: personProjects.personId, value: personProjects.projectId })
      .from(personProjects)
      .where(
        within(
          scoped(personProjects, workspaceId),
          inArray(personProjects.personId, [...ids] as PersonId[]),
        ),
      ),
  async put(tx, { ctx }, holder, value) {
    const [personId, projectId] = [holder as PersonId, value.id as ProjectId]
    await lockPerson(tx, ctx.workspaceId, personId)
    await assertProjectsVisible(tx, ctx.workspaceId, [projectId])
    await tx
      .insert(personProjects)
      .values({ personId, projectId, workspaceId: ctx.workspaceId })
      .onConflictDoNothing()
    await tx.update(people).set({ updatedAt: ctx.now }).where(eq(people.id, personId))
  },
  async take(tx, { ctx }, holder, value) {
    const personId = holder as PersonId
    await lockPerson(tx, ctx.workspaceId, personId)
    await tx
      .delete(personProjects)
      .where(
        and(
          eq(personProjects.personId, personId),
          eq(personProjects.projectId, value.id as ProjectId),
        ),
      )
    await tx.update(people).set({ updatedAt: ctx.now }).where(eq(people.id, personId))
    return {}
  },
}

/** As many as a person's own page puts there. */
const MAX_ROLES = 50

const worksAt: ConnectionFieldSource = {
  field: 'works-at',
  holder: 'person',
  values: ['organisation'],
  one: false,
  connects: true,
  held: async (q, workspaceId, ids) =>
    [...(await rolesOf(q, workspaceId, ids as PersonId[]))].flatMap(([holder, roles]) =>
      roles.map((r) => ({ holder, value: r.organisationId })),
    ),
  async put(tx, { ctx }, holder, value, { jobs }) {
    const id = holder as PersonId
    const organisationId = value.id as OrganisationId
    if (jobs?.some((j) => j.role.organisationId !== organisationId)) {
      throw new DomainError('unprocessable', { detail: 'those jobs are at another organisation' })
    }
    const { roles } = await lockPerson(tx, ctx.workspaceId, id)
    const next = roles.map(asInput)
    // Each where it was among the others, or at the end where some of those have gone.
    for (const { at, role } of jobs ?? [{ at: next.length, role: { organisationId } }]) {
      next.splice(at, 0, role)
    }
    if (next.length > MAX_ROLES) {
      throw new DomainError('unprocessable', { detail: `a person has at most ${MAX_ROLES} jobs` })
    }
    await putRoles(tx, ctx, id, next)
    await tx.update(people).set({ updatedAt: ctx.now }).where(eq(people.id, id))
  },
  async take(tx, { ctx }, holder, value) {
    const id = holder as PersonId
    const { roles } = await lockPerson(tx, ctx.workspaceId, id)
    const there = roles.map((r, at) => ({ at, role: asInput(r) }))
    const isIt = (r: (typeof there)[number]) => r.role.organisationId === value.id
    await putRoles(
      tx,
      ctx,
      id,
      there.filter((r) => !isIt(r)).map((r) => r.role),
    )
    await tx.update(people).set({ updatedAt: ctx.now }).where(eq(people.id, id))
    return { jobs: there.filter(isIt) }
  },
}

/** A role as the person's page writes it, without the organisation's name. */
const asInput = (r: {
  organisationId: OrganisationId
  title?: string | null
  from?: string | null
  to?: string | null
}): PersonRoleInput => ({
  organisationId: r.organisationId,
  title: r.title ?? null,
  from: r.from ?? null,
  to: r.to ?? null,
})

export const personConnections: ConnectionSource = {
  async edges(q, workspaceId, { type, ids }) {
    if (type !== 'person' && type !== 'project') return []
    const rows = await q
      .select({ person: personProjects.personId, project: personProjects.projectId })
      .from(personProjects)
      .where(
        within(
          scoped(personProjects, workspaceId),
          type === 'person'
            ? inArray(personProjects.personId, [...ids] as PersonId[])
            : inArray(personProjects.projectId, [...ids] as ProjectId[]),
        ),
      )
    return rows.map((r) => ({
      ...(type === 'person'
        ? { type: 'project' as const, id: r.project }
        : { type: 'person' as const, id: r.person }),
      reason: byField('member'),
    }))
  },
  order: async (q, workspaceId, ids) =>
    (
      await q
        .select({ id: people.id })
        .from(people)
        .where(within(scoped(people, workspaceId), inArray(people.id, [...ids] as PersonId[])))
        .orderBy(asc(people.sortKey), asc(people.name), asc(people.id))
    ).map((r) => r.id),
  async rows(registry, q, workspaceId, ids) {
    const [things, roles] = await Promise.all([
      named(registry, q, workspaceId, 'person', ids),
      rolesOf(q, workspaceId, ids as PersonId[]),
    ])
    return things.map((t) => {
      const theirs = (roles.get(t.id as PersonId) ?? []).map((r) => ({
        title: r.title,
        from: monthOf(r.fromMonth),
        to: monthOf(r.toMonth),
      }))
      return { ...t, jobTitle: currentRole(theirs)?.title ?? null }
    })
  },
  fields: [member, worksAt],
}
