import type { NoteResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createPerson, createProject } from '../../helpers/builders'
import { appWithUser, type Harness } from '../../helpers/harness'

/**
 * Notes: Markdown on its own or hung on a thing; a meeting's notes hang on the meeting, one
 * occurrence's on that occurrence; an @ in the body relates; the note shows on what it hangs on.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await appWithUser()
  cleanups.push(ctx.stop)
  return ctx
}

const write = (ctx: Harness, body: object) =>
  ctx.app.inject({ method: 'POST', url: '/api/v1/notes', headers: ctx.authed, payload: body })

async function timelineKinds(ctx: Harness, type: string, id: string): Promise<string[]> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/timeline?type=${type}&id=${id}`,
    headers: ctx.authed,
  })
  return (res.json() as { entries: { kind: string }[] }).entries.map((e) => e.kind)
}

describe('the recent list', () => {
  it('neither repeats nor skips a note written while the reader scrolls', async () => {
    const ctx = await setup()
    for (const n of [1, 2, 3, 4]) {
      expect((await write(ctx, { title: `Note ${n}`, body: 'x' })).statusCode).toBe(201)
    }
    const page = async (cursor: string | null) => {
      const res = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/notes?limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        headers: ctx.authed,
      })
      expect(res.statusCode, res.body).toBe(200)
      return res.json() as { notes: { title: string }[]; page: { nextCursor: string } }
    }
    const first = await page(null)
    expect(first.notes.map((n) => n.title)).toEqual(['Note 4', 'Note 3'])
    // A note is written between the two reads: an offset would now show Note 3 again.
    expect((await write(ctx, { title: 'Note 5', body: 'x' })).statusCode).toBe(201)
    const rest = await page(first.page.nextCursor)
    expect(rest.notes.map((n) => n.title)).toEqual(['Note 2', 'Note 1'])
    expect(rest.page.nextCursor).toBeNull()
  })
})

describe('a note with no title', () => {
  it('is named by the words of its first line, wherever it is found', async () => {
    const ctx = await setup()
    const mira = await createPerson(ctx, { name: 'Mira Chen' })
    const body = `- [ ] Ask **Mira** about [the plan](https://example.com) [@Mira Chen](ctws://person/${mira.id})`
    const made = await write(ctx, { title: null, body })
    expect(made.statusCode, made.body).toBe(201)
    const name = 'Ask Mira about the plan @Mira Chen'
    const get = async <T>(url: string) =>
      (await ctx.app.inject({ url: `/api/v1${url}`, headers: ctx.authed })).json<T>()
    type Groups = { groups: { type: string; items: { title: string }[] }[] }
    const titles = (of: Groups) =>
      of.groups.filter((g) => g.type === 'note').flatMap((g) => g.items.map((i) => i.title))
    expect(titles(await get<Groups>('/search?q=plan'))).toEqual([name])
    expect(titles(await get<Groups>(`/relations?type=person&id=${mira.id}`))).toEqual([name])
  })

  it('is filed by title under its first word', async () => {
    const ctx = await setup()
    for (const body of ['1. **Bravo**', 'Charlie', '- [ ] Delta', '> ## Alpha', '\n* [x] Echo'])
      expect((await write(ctx, { title: null, body })).statusCode).toBe(201)
    const res = await ctx.app.inject({ url: '/api/v1/notes?sort=title', headers: ctx.authed })
    expect(res.json<{ notes: NoteResponse[] }>().notes.map((n) => n.body)).toEqual([
      '> ## Alpha',
      '1. **Bravo**',
      'Charlie',
      '- [ ] Delta',
      '\n* [x] Echo',
    ])
  })
})

describe('notes', () => {
  it('stand alone or hang on a thing, and show on its timeline', async () => {
    const ctx = await setup()
    const project = await createProject(ctx, 'rust-analyzer')
    const meeting = await createMeeting(ctx, {
      title: 'rust-analyzer sync',
      projectId: project,
      rrule: 'FREQ=WEEKLY',
    })

    const alone = await write(ctx, { title: 'Ideas', body: 'Nothing yet.' })
    expect(alone.statusCode, alone.body).toBe(201)
    expect((alone.json() as NoteResponse).anchor).toBeNull()

    const hung = await write(ctx, {
      body: '# Standing agenda\n\n- Open PRs\n- Flaky tests',
      anchor: { type: 'meeting', id: meeting.meetingId },
    })
    expect(hung.statusCode, hung.body).toBe(201)
    const note = hung.json() as NoteResponse
    expect(note.anchor).toEqual({
      type: 'meeting',
      id: meeting.meetingId,
      occurrenceId: null,
      title: 'rust-analyzer sync',
    })
    expect(note.words).toBe(6)

    const one = await write(ctx, {
      body: 'Decided to drop the flaky test.',
      anchor: { type: 'meeting', id: meeting.meetingId, occurrenceId: meeting.recurrenceId },
    })
    expect(one.statusCode, one.body).toBe(201)
    expect((one.json() as NoteResponse).anchor?.occurrenceId).toBe(meeting.recurrenceId)
    // About the day it was held, whenever it was written; a series note is about no day.
    expect((one.json() as NoteResponse).heldAt).toBe(meeting.startsAt)
    expect((hung.json() as NoteResponse).heldAt).toBeNull()

    // Newest first: the series note (written now), the meeting's own `created` (now), then the
    // occurrence's note, which sits on the day it was held, back in March.
    expect(await timelineKinds(ctx, 'meeting', meeting.meetingId)).toEqual([
      'note',
      'change',
      'note',
    ])
    const onMeeting = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/notes?anchor=meeting:${meeting.meetingId}`,
      headers: ctx.authed,
    })
    expect((onMeeting.json() as { notes: NoteResponse[] }).notes).toHaveLength(2)
  })

  it('refuse an occurrence on anything but a meeting, and an anchor nobody can see', async () => {
    const ctx = await setup()
    const person = await createPerson(ctx, { name: 'Mira Chen' })
    const wrong = await write(ctx, {
      body: 'x',
      anchor: { type: 'person', id: person.id, occurrenceId: '2026-10-20T10:00' },
    })
    expect(wrong.statusCode).toBe(400)
    const nobody = await write(ctx, {
      body: 'x',
      anchor: { type: 'person', id: '00000000-0000-7000-8000-000000000001' },
    })
    expect(nobody.statusCode).toBe(404)
    // Only a meeting, project, person or organisation carries notes.
    const task = await write(ctx, { body: 'x', anchor: { type: 'task', id: person.id } })
    expect(task.statusCode).toBe(400)
  })

  it('relate what they mention, and log a body change once', async () => {
    const ctx = await setup()
    const mira = await createPerson(ctx, { name: 'Mira Chen' })
    const note = (
      await write(ctx, {
        body: `Ask [@Mira Chen](ctws://person/${mira.id}) about the payments team.`,
      })
    ).json() as NoteResponse
    const related = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/relations?type=person&id=${mira.id}`,
      headers: ctx.authed,
    })
    const notes = (
      related.json() as { groups: { type: string; items: { id: string; origin: string }[] }[] }
    ).groups.find((g) => g.type === 'note')
    expect(notes?.items.map((i) => [i.id, i.origin])).toEqual([[note.id, 'mention']])

    for (const body of ['Draft one.', 'Draft two.']) {
      const res = await ctx.app.inject({
        method: 'PATCH',
        url: `/api/v1/notes/${note.id}`,
        headers: ctx.authed,
        payload: { body },
      })
      expect(res.statusCode, res.body).toBe(200)
    }
    const kinds = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/timeline?type=note&id=${note.id}`,
      headers: ctx.authed,
    })
    // The mention's own relation events sit between; the body itself is logged once per save.
    const own = (kinds.json() as { entries: { event: { type: string } }[] }).entries
      .map((e) => e.event.type)
      .filter((t) => t === 'edited' || t === 'created')
    expect(own).toEqual(['edited', 'edited', 'created'])
    // The mention went with the sentence.
    const again = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/relations?type=person&id=${mira.id}`,
      headers: ctx.authed,
    })
    expect((again.json() as { groups: unknown[] }).groups).toEqual([])
  })
})

describe('a note on a meeting that is later deleted', () => {
  it('keeps the day it was about, and stands on its own', async () => {
    const ctx = await setup()
    const meeting = await createMeeting(ctx, { title: 'Design review' })
    const written = await write(ctx, {
      body: 'Agreed on the layout.',
      anchor: { type: 'meeting', id: meeting.meetingId, occurrenceId: meeting.recurrenceId },
    })
    expect(written.statusCode, written.body).toBe(201)
    const id = (written.json() as NoteResponse).id
    const gone = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/meetings/${meeting.meetingId}`,
      headers: ctx.authed,
    })
    expect(gone.statusCode).toBe(204)
    const read = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/notes/${id}`,
      headers: ctx.authed,
    })
    expect(read.statusCode).toBe(200)
    expect(read.json()).toMatchObject({ anchor: null, heldAt: meeting.startsAt })
  })
})
