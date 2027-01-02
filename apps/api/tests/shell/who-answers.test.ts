import type { DeletionsResponse, TimelineEntry, UserId, Who, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { Query } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listed, ok, remove, restore } from '../helpers/deletions'
import { type Harness, secondUser, setupWith } from '../helpers/harness'
import { addMember, inTeam, makeTeam, removeMember } from '../helpers/teams'

/** Who made a thing, changed it, did a step of its history and deleted it, as the answers say. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

let now: Date
const later = (seconds: number) => (now = new Date(now.getTime() + seconds * 1000))
let ctx: Harness
let team: WorkspaceId

describe('the answers of a team', () => {
  let ada: Who
  let bea: Who
  let asAda: Harness
  let asBea: Harness

  beforeEach(async () => {
    now = new Date('2026-10-22T20:00:00Z')
    ctx = await setupWith(cleanups, 'ada@example.com', {
      // Every request at a moment of its own.
      clock: () => (later(1), now),
      env: { teams: true },
    })
    const other = await secondUser(ctx, 'bea@example.com')
    const named = async (one: Harness, givenName: string): Promise<Who> => {
      const { id } = await ok<{ id: UserId }>(one, 'PATCH', '/auth/me', { givenName })
      return { id, name: givenName, avatarId: null }
    }
    ada = await named(ctx, 'Ada')
    bea = await named(other, 'Bea')
    team = await makeTeam(ctx, ctx)
    await addMember(ctx, team, other)
    asAda = inTeam(ctx, team)
    asBea = inTeam(other, team)
  })

  type Said = { madeBy: Who | null; changedBy: Who | null; createdAt: string; updatedAt: string }
  const said = ({ madeBy, changedBy }: Said) => ({ madeBy, changedBy })

  /** Each kind: how it is made, where it is read, and a change of it. */
  const KINDS = {
    task: async (who: Harness) => {
      const projects = await ok<{ projects: { id: string }[] }>(who, 'GET', '/projects')
      const body = { projectId: projects.projects[0]!.id, title: 'Paint' }
      return `/tasks/${(await ok(who, 'POST', '/tasks', body)).id}`
    },
    note: async (who: Harness) =>
      `/notes/${(await ok(who, 'POST', '/notes', { title: 'Keys', body: 'Bring keys' })).id}`,
    meeting: async (who: Harness) => {
      const body = {
        title: 'Viewing',
        startsLocal: '2026-10-26T09:00',
        timeZone: 'Europe/London',
        durationMinutes: 30,
      }
      return `/meetings/${(await ok(who, 'POST', '/meetings', body)).meetingId}`
    },
  }
  const kinds = Object.keys(KINDS) as (keyof typeof KINDS)[]
  const TABLE = { task: 'tasks', note: 'notes', meeting: 'meetings' }
  const idIn = (at: string) => at.split('/')[2]!
  /** As a page of a meeting reads it: one date of it. */
  const read = (who: Harness, at: string) =>
    ok<Said>(who, 'GET', at.startsWith('/meetings') ? `${at}/occurrences/2026-10-26T09:00` : at)

  it.each(kinds)('say who made a %s and who changed it last', async (kind) => {
    const at = await KINDS[kind](asAda)
    expect(said(await read(asBea, at))).toEqual({ madeBy: ada, changedBy: null })
    const changed = await ok<Said>(asBea, 'PATCH', at, { title: 'Another name' })
    expect(said(changed)).toEqual({ madeBy: ada, changedBy: bea })
    const shown = await read(asAda, at)
    expect(said(shown)).toEqual({ madeBy: ada, changedBy: bea })
    expect(shown.updatedAt > shown.createdAt).toBe(true)
    await ok(asAda, 'PATCH', at, { title: 'A third name' })
    expect(said(await read(asBea, at))).toEqual({ madeBy: ada, changedBy: ada })
  })

  it.each(kinds)('say of a %s the same once that person has left', async (kind) => {
    const at = await KINDS[kind](asAda)
    await ok(asBea, 'PATCH', at, { title: 'Another name' })
    await removeMember(ctx, team, asBea)
    expect(said(await read(asAda, at))).toEqual({ madeBy: ada, changedBy: bea })
  })

  it.each(kinds)(
    'say nothing of the last change of a %s when a version before made it',
    async (kind) => {
      const at = await KINDS[kind](asAda)
      await ok(asBea, 'PATCH', at, { title: 'Another name' })
      // As that version writes: it knows no column of who, and leaves there who was before.
      const table = sql.identifier(TABLE[kind])
      later(60)
      await ctx.db.execute(sql`
      update ${table} set title = 'By the version before', updated_at = ${now.toISOString()}
      where id = ${idIn(at)}`)
      const { rows } = await ctx.db.execute(
        sql`select changed_by_id as by from ${table} where id = ${idIn(at)}`,
      )
      expect(rows).toEqual([{ by: bea.id }])
      expect(said(await read(asAda, at))).toEqual({ madeBy: ada, changedBy: null })
      // The next one who changes it is known again.
      await ok(asAda, 'PATCH', at, { title: 'Ours' })
      expect(said(await read(asAda, at))).toEqual({ madeBy: ada, changedBy: ada })
    },
  )

  it.each(kinds)('keep both of a %s over a delete and a restore', async (kind) => {
    const at = await KINDS[kind](asAda)
    await ok(asBea, 'PATCH', at, { title: 'Another name' })
    await restore(asAda, await remove(asAda, at))
    expect(said(await read(asAda, at))).toEqual({ madeBy: ada, changedBy: bea })
  })

  it('say it of each in a list', async () => {
    const at = await KINDS.note(asAda)
    await ok(asBea, 'PATCH', at, { title: 'Another name' })
    await KINDS.note(asBea)
    const { notes: all } = await ok<{ notes: Said[] }>(asAda, 'GET', '/notes')
    expect(all.map(said)).toEqual([
      { madeBy: bea, changedBy: null },
      { madeBy: ada, changedBy: bea },
    ])
  })

  it('say it of a task in Today and in a search', async () => {
    const at = await KINDS.task(asAda)
    await ok(asBea, 'PATCH', at, { scheduledOn: '2026-10-22' })
    for (const asked of ['view=today', 'q=Paint']) {
      const { tasks } = await ok<{ tasks: Said[] }>(asAda, 'GET', `/tasks?${asked}`)
      expect([asked, tasks.map(said)]).toEqual([asked, [{ madeBy: ada, changedBy: bea }]])
    }
  })

  it('name the person of each step in the history of a task', async () => {
    const at = await KINDS.task(asAda)
    await ok(asBea, 'PATCH', at, { status: 'in_progress' })
    await ok(asAda, 'PATCH', at, { title: 'Paint the door' })
    const history = async () => {
      const { entries } = await ok<{ entries: TimelineEntry[] }>(
        asAda,
        'GET',
        `/timeline?type=task&id=${idIn(at)}`,
      )
      return entries.map((e) => e.kind === 'change' && [e.event.type, e.by])
    }
    const steps = [
      ['title_changed', ada],
      ['status_changed', bea],
      ['created', ada],
    ]
    expect(await history()).toEqual(steps)
    await removeMember(ctx, team, asBea)
    expect(await history()).toEqual(steps)
    // One that the version before wrote has nobody.
    await ctx.db.execute(sql`update events set by_id = null where type = 'status_changed'`)
    expect((await history())[1]).toEqual(['status_changed', null])
  })

  describe('in “Recently deleted”', () => {
    const names = ({ deletions }: DeletionsResponse) => deletions.map((d) => [d.title, d.by])

    beforeEach(async () => {
      await remove(asAda, await KINDS.task(asAda))
      await remove(asBea, await KINDS.note(asAda))
      await remove(asBea, await KINDS.meeting(asAda))
    })

    it('name who deleted each, and how many each has deleted', async () => {
      const all = await listed(asAda)
      expect(names(all)).toEqual([
        ['Viewing', bea],
        ['Keys', bea],
        ['Paint', ada],
      ])
      expect(all.people).toEqual([
        { ...ada, count: 1 },
        { ...bea, count: 2 },
      ])
    })

    it('can be narrowed to one person, also one who has left', async () => {
      await removeMember(ctx, team, asBea)
      const hers = await listed(asAda, `?by=${bea.id}`)
      expect(names(hers)).toEqual([
        ['Viewing', bea],
        ['Keys', bea],
      ])
      expect(hers).toMatchObject({ total: 2, all: 3 })
      expect(hers.people).toHaveLength(2)
      expect(names(await listed(asAda, `?by=${bea.id}&type=note`))).toEqual([['Keys', bea]])
    })
  })

  describe('in a private workspace', () => {
    it.each(kinds)('say nobody of a %s, its history and its delete', async (kind) => {
      const at = await KINDS[kind](ctx)
      const changed = await ok<Said>(ctx, 'PATCH', at, { title: 'Another name' })
      expect(said(changed)).toEqual({ madeBy: null, changedBy: null })
      expect(said(await read(ctx, at))).toEqual({ madeBy: null, changedBy: null })
      const { entries } = await ok<{ entries: TimelineEntry[] }>(
        ctx,
        'GET',
        `/timeline?type=${kind}&id=${idIn(at)}`,
      )
      expect(entries.length).toBeGreaterThan(0)
      expect(entries.map((e) => e.kind === 'change' && e.by)).toEqual(entries.map(() => null))
      await remove(ctx, at)
      const { deletions, people } = await listed(ctx)
      expect([deletions.map((d) => d.by), people]).toEqual([[null], []])
    })

    it('ask for nobody’s name', async () => {
      const sent = vi.spyOn(Query.prototype, 'submit')
      cleanups.push(async () => sent.mockRestore())
      const asksWho = async (who: Harness, at: string) => {
        sent.mockClear()
        await ok(who, 'GET', at)
        const texts = sent.mock.contexts.map((query) => (query as unknown as { text: string }).text)
        // By these columns alone: the session reads the account itself, with its address.
        const ofOthers =
          /^select "id", "given_name", "middle_name", "family_name", "avatar_id" from/
        return texts.some((text) => ofOthers.test(text))
      }
      const reads = (at: string[]) => [
        at[0]!,
        at[1]!,
        `${at[2]}/occurrences/2026-10-26T09:00`,
        '/notes',
        `/timeline?type=task&id=${idIn(at[0]!)}`,
        '/deletions',
      ]
      const mine = reads([await KINDS.task(ctx), await KINDS.note(ctx), await KINDS.meeting(ctx)])
      await remove(ctx, await KINDS.note(ctx))
      for (const at of mine) expect([at, await asksWho(ctx, at)]).toEqual([at, false])
      const ours = reads([
        await KINDS.task(asAda),
        await KINDS.note(asAda),
        await KINDS.meeting(asAda),
      ])
      await remove(asAda, await KINDS.note(asAda))
      for (const at of ours) expect([at, await asksWho(asAda, at)]).toEqual([at, true])
    })
  })
})
