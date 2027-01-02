import type { DeletionId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { bringBackWaiting } from '../../../src/shell/deletions'
import { createMeeting, createProject, createReading, createTask } from '../../helpers/builders'
import { listed, ok, remove, restore, rowsOfAll } from '../../helpers/deletions'
import { type Harness, setupWith } from '../../helpers/harness'

/** Notes and their folders brought back, and a reading item with them. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  let now = new Date('2026-12-28T09:00:00Z')
  const ctx = await setupWith(cleanups, undefined, { clock: () => now, timezone: 'Europe/London' })
  return { ctx, at: (next: string) => void (now = new Date(next)) }
}

const note = (ctx: Harness, body: object) => ok(ctx, 'POST', '/notes', { body: 'Words', ...body })
const dayNote = async (ctx: Harness, day: string, body: string) =>
  (await ok(ctx, 'PUT', `/notes/days/${day}`, { body })).note
const noteOf = (ctx: Harness, id: string) => ok(ctx, 'GET', `/notes/${id}`)
const folder = async (ctx: Harness, name: string, parentId: string | null = null) =>
  (await ok(ctx, 'POST', '/notes/folders', { name, parentId })).id as string
const patchFolder = (ctx: Harness, id: string, patch: object) =>
  ok(ctx, 'PATCH', `/notes/folders/${id}`, patch)
/** Every folder as its path. */
const tree = async (ctx: Harness) => {
  const { rows } = await ctx.db.execute(sql`
    with recursive t(id, path) as (
      select id, name from note_folders where parent_id is null
      union all
      select f.id, t.path || '/' || f.name from note_folders f join t on f.parent_id = t.id)
    select path from t order by path`)
  return rows.map((r) => (r as { path: string }).path)
}
const removeFolder = (ctx: Harness, id: string) => remove(ctx, `/notes/folders/${id}`)
const project = (id: string) => ({ type: 'project', id })

describe('a note brought back', () => {
  it('is as it was, in its folder and pinned', async () => {
    const { ctx, at } = await setup()
    const talks = await folder(ctx, 'Talks')
    const task = await createTask(ctx, await createProject(ctx), 'Slides')
    const { id } = await note(ctx, {
      title: 'Packing',
      body: `For [@slides](ctws://task/${task}).`,
      folderId: talks,
    })
    await ok(ctx, 'PATCH', `/notes/${id}`, { pinned: true })
    const TABLES = ['notes', 'relations', 'events', 'tombstones']
    const before = await rowsOfAll(ctx, TABLES)
    at('2026-12-28T10:00:00Z')
    const deletion = await remove(ctx, `/notes/${id}`)
    expect((await listed(ctx)).deletions[0]).toMatchObject({
      type: 'note',
      title: 'Packing',
      in: { type: 'folder', id: talks, title: 'Talks' },
    })
    expect(await restore(ctx, deletion)).toMatchObject({
      title: 'Packing',
      in: { type: 'folder', id: talks, title: 'Talks' },
      elsewhere: null,
    })
    expect(await rowsOfAll(ctx, TABLES)).toEqual(before)
  })

  it('goes to Notes when what it was on is gone, and on it again when that is back', async () => {
    const { ctx } = await setup()
    const flat = await createProject(ctx, 'Flat')
    const { id } = await note(ctx, { anchor: project(flat) })
    const first = await remove(ctx, `/notes/${id}`)
    const second = await remove(ctx, `/projects/${flat}`)
    expect(await restore(ctx, first)).toMatchObject({
      in: null,
      elsewhere: { why: 'gone', lost: 'project' },
    })
    await restore(ctx, second)
    expect((await noteOf(ctx, id)).anchor).toMatchObject(project(flat))
  })

  it('is on nothing that is gone, however the two went and came', async () => {
    const { ctx } = await setup()
    const flat = await createProject(ctx, 'Flat')
    const { id } = await note(ctx, { anchor: project(flat) })
    const first = await remove(ctx, `/projects/${flat}`)
    const mine = await remove(ctx, `/notes/${id}`)
    await restore(ctx, first)
    const second = await remove(ctx, `/projects/${flat}`)
    expect((await restore(ctx, mine)).elsewhere).toEqual({ why: 'gone', lost: 'project' })
    expect((await noteOf(ctx, id)).anchor).toBeNull()
    await restore(ctx, second)
    expect((await noteOf(ctx, id)).anchor).toMatchObject(project(flat))
  })

  it.each([
    ['in a folder', async (ctx: Harness) => ({ folderId: await folder(ctx, 'Talks') })],
    ['pinned', async () => ({ pinned: true })],
  ])('stays where it was put since: %s', async (_, patch) => {
    for (const noteToo of [false, true]) {
      const { ctx } = await setup()
      const flat = await createProject(ctx, 'Flat')
      const { id } = await note(ctx, { anchor: project(flat) })
      const mine = noteToo ? await remove(ctx, `/notes/${id}`) : null
      const deletion = await remove(ctx, `/projects/${flat}`)
      if (mine) await restore(ctx, mine)
      await ok(ctx, 'PATCH', `/notes/${id}`, await patch(ctx))
      await restore(ctx, deletion)
      expect((await noteOf(ctx, id)).anchor).toBeNull()
    }
  })

  it('leaves its day to the new note there', async () => {
    const { ctx } = await setup()
    const day = '2026-12-24'
    const { id } = await dayNote(ctx, day, 'Old words')
    const deletion = await remove(ctx, `/notes/${id}`)
    const other = await dayNote(ctx, day, 'New words')
    expect(await restore(ctx, deletion)).toMatchObject({
      title: 'Notes on Thursday, December 24',
      in: null,
      elsewhere: { why: 'new_note', lost: null },
    })
    expect(await noteOf(ctx, id)).toMatchObject({ day: null, body: 'Old words' })
    expect(await noteOf(ctx, other.id)).toMatchObject({ day, body: 'New words' })
  })

  it('is its day’s again when that has none', async () => {
    const { ctx } = await setup()
    const { id } = await dayNote(ctx, '2026-12-24', 'Old words')
    expect((await restore(ctx, await remove(ctx, `/notes/${id}`))).elsewhere).toBeNull()
    expect((await noteOf(ctx, id)).day).toBe('2026-12-24')
  })

  it('leaves the date of a meeting to the new note there', async () => {
    const { ctx } = await setup()
    const meeting = await createMeeting(ctx, {
      title: 'Weekly review',
      startsLocal: '2026-12-24T09:00',
    })
    const anchor = { type: 'meeting', id: meeting.meetingId, occurrenceId: '2026-12-24T09:00' }
    const id = '019f0000-0000-7000-8000-000000000011'
    await note(ctx, { id, anchor })
    const deletion = await remove(ctx, `/notes/${id}`)
    await note(ctx, { id: '019f0000-0000-7000-8000-000000000012', anchor, body: 'New' })
    expect(await restore(ctx, deletion)).toMatchObject({
      title: 'Weekly review, Dec 24',
      in: null,
      elsewhere: { why: 'new_note', lost: 'meeting' },
    })
  })
})

describe('a folder brought back', () => {
  /** Talks with Ideas, a note in each. */
  async function talks(ctx: Harness) {
    const id = await folder(ctx, 'Talks')
    const ideas = await folder(ctx, 'Ideas', id)
    const mine = await note(ctx, { folderId: id })
    await note(ctx, { folderId: ideas })
    return { id, ideas, note: mine.id as string }
  }

  it('is as it was, with what moved up', async () => {
    const { ctx } = await setup()
    await folder(ctx, 'Ideas')
    const { id } = await talks(ctx)
    const before = await rowsOfAll(ctx, ['note_folders', 'notes'])
    const deletion = await removeFolder(ctx, id)
    expect(await tree(ctx)).toEqual(['Ideas', 'Ideas 2'])
    expect(await restore(ctx, deletion)).toMatchObject({
      type: 'folder',
      title: 'Talks',
      in: null,
      renamedFrom: null,
      leftElsewhere: 0,
      elsewhere: null,
    })
    const but = (rows: Record<string, any[]>) => ({
      ...rows,
      note_folders: rows.note_folders!.map((f) => ({ ...f, updated_at: null })),
    })
    expect(but(await rowsOfAll(ctx, ['note_folders', 'notes']))).toEqual(but(before))
  })

  it('gets its name back from the folder of that name that was in it', async () => {
    const { ctx } = await setup()
    const id = await folder(ctx, 'Talks')
    await folder(ctx, 'Talks', id)
    const deletion = await removeFolder(ctx, id)
    expect((await restore(ctx, deletion)).renamedFrom).toBeNull()
    expect(await tree(ctx)).toEqual(['Talks', 'Talks/Talks'])
  })

  it('has another name where its own is taken', async () => {
    const { ctx } = await setup()
    const deletion = await removeFolder(ctx, await folder(ctx, 'Talks'))
    await folder(ctx, 'Talks')
    await folder(ctx, 'Talks (restored)')
    expect(await restore(ctx, deletion)).toMatchObject({
      title: 'Talks (restored) 2',
      renamedFrom: 'Talks',
    })
  })

  it('leaves what was moved since, and keeps a name that was given since', async () => {
    const { ctx } = await setup()
    const { id, ideas, note: mine } = await talks(ctx)
    const second = await note(ctx, { folderId: id })
    const deletion = await removeFolder(ctx, id)
    await ok(ctx, 'PATCH', `/notes/${mine}`, { folderId: await folder(ctx, 'Else') })
    await ok(ctx, 'PATCH', `/notes/${second.id}`, { anchor: project(await createProject(ctx)) })
    await patchFolder(ctx, ideas, { name: 'Plans' })
    expect((await restore(ctx, deletion)).leftElsewhere).toBe(2)
    expect(await tree(ctx)).toEqual(['Else', 'Talks', 'Talks/Plans'])
  })

  it('is at the top when its parent is gone, and in it again when that is back', async () => {
    const { ctx } = await setup()
    const a = await folder(ctx, 'A')
    const b = await folder(ctx, 'B', a)
    const [first, second] = [await removeFolder(ctx, b), await removeFolder(ctx, a)]
    expect(await restore(ctx, first)).toMatchObject({
      in: null,
      elsewhere: { why: 'gone', lost: 'folder' },
    })
    await restore(ctx, second)
    expect(await tree(ctx)).toEqual(['A', 'A/B'])
  })

  it('goes no deeper than folders go, and into nothing that is in it', async () => {
    const { ctx } = await setup()
    const a = await folder(ctx, 'A')
    const b = await folder(ctx, 'B', a)
    const c = await folder(ctx, 'C', b)
    const deletion = await removeFolder(ctx, b)
    await patchFolder(ctx, a, { parentId: await folder(ctx, 'Top') })
    // A is second now: B fits under it, and C no longer under that.
    expect((await restore(ctx, deletion)).leftElsewhere).toBe(1)
    expect(await tree(ctx)).toEqual(['Top', 'Top/A', 'Top/A/B', 'Top/A/C'])
    expect(c).toBeDefined()
  })

  it('is beside its parent when that is as deep as folders go now', async () => {
    const { ctx } = await setup()
    const a = await folder(ctx, 'A')
    const deletion = await removeFolder(ctx, await folder(ctx, 'B', a))
    const second = await folder(ctx, 'Second', await folder(ctx, 'Top'))
    await patchFolder(ctx, a, { parentId: second })
    expect((await restore(ctx, deletion)).in).toMatchObject({ id: second })
    expect(await tree(ctx)).toContain('Top/Second/B')
  })

  it('has two of one name back in it, one of them numbered', async () => {
    const { ctx } = await setup()
    const top = await folder(ctx, 'Ideas')
    const a = await folder(ctx, 'A')
    const first = await removeFolder(ctx, await folder(ctx, 'Ideas', a))
    await folder(ctx, 'Ideas', a)
    const whole = await removeFolder(ctx, a)
    await patchFolder(ctx, top, { name: 'Other' })
    await restore(ctx, first)
    expect(await tree(ctx)).toEqual(['Ideas', 'Ideas 2', 'Other'])
    await restore(ctx, whole)
    expect(await tree(ctx)).toEqual(['A', 'A/Ideas', 'A/Ideas 2', 'Other'])
  })

  it('has back in it the note that was deleted meanwhile, once that is back', async () => {
    const { ctx } = await setup()
    const { id, note: mine } = await talks(ctx)
    for (const noteFirst of [true, false]) {
      const ids: DeletionId[] = noteFirst
        ? [await remove(ctx, `/notes/${mine}`), await removeFolder(ctx, id)]
        : [await removeFolder(ctx, id), await remove(ctx, `/notes/${mine}`)]
      for (const one of ids) await restore(ctx, one)
      expect((await noteOf(ctx, mine)).folderId).toBe(id)
    }
  })

  it('is forgotten by the names in what it held', async () => {
    const { ctx } = await setup()
    const { id, note: mine } = await talks(ctx)
    await remove(ctx, `/notes/${mine}`)
    await ok(ctx, 'DELETE', `/deletions/${await removeFolder(ctx, id)}`)
    expect((await listed(ctx)).deletions[0]!.in).toMatchObject({ type: 'folder', title: '' })
  })
})

describe('what waits for a row in more than one copy', () => {
  it('is set back from the last delete to the first, also when the last was asked for first', async () => {
    const { ctx, at } = await setup()
    const outer = await folder(ctx, 'Outer')
    const inner = await folder(ctx, 'Inner', outer)
    const { id } = await note(ctx, { folderId: inner })
    await removeFolder(ctx, inner)
    // It waited for the other: its time is the earlier one.
    at('2026-12-28T08:59:59Z')
    await removeFolder(ctx, outer)
    const { workspaceId } = await ok(ctx, 'GET', '/auth/me')
    await ctx.db.transaction(async (tx) => {
      // Both folders are there again, and nothing has gone back into them yet.
      await tx.execute(sql`
        insert into note_folders (id, workspace_id, name, created_at, updated_at)
        values (${outer}, ${workspaceId}, 'Outer', now(), now()),
               (${inner}, ${workspaceId}, 'Inner', now(), now())`)
      const ctx = {
        workspaceId,
        isTeam: false,
        zone: 'UTC',
        by: null,
        now: new Date('2026-12-28T10:00:00Z'),
      }
      await bringBackWaiting(tx, ctx, 'notes', [id])
    })
    expect((await noteOf(ctx, id)).folderId).toBe(inner)
  })
})

describe('a reading item brought back', () => {
  it('is as it was; without its project, in none', async () => {
    const { ctx } = await setup()
    const flat = await createProject(ctx, 'Flat')
    const { id } = await createReading(ctx)
    await ok(ctx, 'PATCH', `/reading/${id}`, { projectId: flat })
    const before = await rowsOfAll(ctx, ['reading_items', 'events'])
    expect(await restore(ctx, await remove(ctx, `/reading/${id}`))).toMatchObject({
      type: 'reading',
      title: 'Dune',
      in: { ...project(flat), title: 'Flat' },
    })
    expect(await rowsOfAll(ctx, ['reading_items', 'events'])).toEqual(before)

    const [mine, whole] = [
      await remove(ctx, `/reading/${id}`),
      await remove(ctx, `/projects/${flat}`),
    ]
    expect(await restore(ctx, mine)).toMatchObject({
      in: null,
      elsewhere: { why: 'gone', lost: 'project' },
    })
    await restore(ctx, whole)
    expect((await ok(ctx, 'GET', `/reading/${id}`)).projectId).toBe(flat)
  })
})
