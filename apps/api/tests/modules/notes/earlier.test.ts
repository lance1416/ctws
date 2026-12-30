import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createProject, createTask } from '../../helpers/builders'
import { setupWith, type Harness } from '../../helpers/harness'

/**
 * "From earlier": what a repeating meeting's earlier occurrences left unticked in their notes,
 * ticked from the later one straight into the note it was written in.
 */

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await setupWith(cleanups, 'me@example.com', {
    clock: () => new Date('2026-10-12T09:00:00Z'),
  })
  // Atlas weekly, Mondays at 10:00 UTC.
  const atlas = await createMeeting(ctx, {
    title: 'Atlas weekly',
    startsLocal: '2026-06-29T10:00',
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
  })
  return { ctx, meetingId: atlas.meetingId }
}

const noteOn = async (ctx: Harness, meetingId: string, occurrenceId: string, body: string) => {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/notes',
    headers: ctx.authed,
    payload: { body, anchor: { type: 'meeting', id: meetingId, occurrenceId } },
  })
  expect(res.statusCode, res.body).toBe(201)
  return res.json().id as string
}

const earlier = async (ctx: Harness, meetingId: string, recurrenceId: string) =>
  (
    await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/notes?view=earlier&meetingId=${meetingId}&recurrenceId=${recurrenceId}`,
      headers: ctx.authed,
    })
  ).json()

describe('From earlier', () => {
  it("lists the earlier occurrences' unticked items, the latest first, not this one's", async () => {
    const { ctx, meetingId } = await setup()
    const oct5 = await noteOn(
      ctx,
      meetingId,
      '2026-10-05T10:00',
      '- [ ] Ask Sam about the API\n- [ ] Book the room\n- [x] Send the agenda',
    )
    const sep28 = await noteOn(ctx, meetingId, '2026-09-28T10:00', '- [ ] Chase the invoice')
    await noteOn(ctx, meetingId, '2026-10-12T10:00', '- [ ] This week')
    expect(await earlier(ctx, meetingId, '2026-10-12T10:00')).toEqual({
      groups: [
        {
          noteId: oct5,
          meetingId,
          recurrenceId: '2026-10-05T10:00',
          heldAt: '2026-10-05T10:00:00.000Z',
          items: [
            { line: 0, text: 'Ask Sam about the API' },
            { line: 1, text: 'Book the room' },
          ],
        },
        {
          noteId: sep28,
          meetingId,
          recurrenceId: '2026-09-28T10:00',
          heldAt: '2026-09-28T10:00:00.000Z',
          items: [{ line: 0, text: 'Chase the invoice' }],
        },
      ],
    })
  })

  it('carries over a change of the series from one date on, to a changed part of it', async () => {
    const { ctx, meetingId } = await setup()
    const oct5 = await noteOn(ctx, meetingId, '2026-10-05T10:00', '- [ ] Book the room')
    const split = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/meetings/${meetingId}/successors`,
      headers: ctx.authed,
      payload: { from: '2026-10-12T10:00', startsLocal: '2026-10-12T11:00' },
    })
    expect(split.statusCode, split.body).toBe(201)
    const later = split.json().meetingId as string
    expect(later).not.toBe(meetingId)
    expect((await earlier(ctx, later, '2026-10-12T11:00')).groups).toMatchObject([
      { noteId: oct5, meetingId, items: [{ text: 'Book the room' }] },
    ])
  })

  it('looks back 90 days and no further', async () => {
    const { ctx, meetingId } = await setup()
    await noteOn(ctx, meetingId, '2026-07-06T10:00', '- [ ] Too old')
    await noteOn(ctx, meetingId, '2026-07-20T10:00', '- [ ] Within')
    const { groups } = await earlier(ctx, meetingId, '2026-10-12T10:00')
    expect(groups.map((g: { recurrenceId: string }) => g.recurrenceId)).toEqual([
      '2026-07-20T10:00',
    ])
  })

  it('ticks an item in the note it was written in, and then lists it no more', async () => {
    const { ctx, meetingId } = await setup()
    const oct5 = await noteOn(
      ctx,
      meetingId,
      '2026-10-05T10:00',
      '- [ ] Ask Sam about the API\n- [ ] Book the room',
    )
    const ticked = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/notes/${oct5}/tick`,
      headers: ctx.authed,
      payload: { line: 1, text: 'Book the room' },
    })
    expect(ticked.statusCode, ticked.body).toBe(200)
    expect(ticked.json().body).toBe('- [ ] Ask Sam about the API\n- [x] Book the room')
    expect((await earlier(ctx, meetingId, '2026-10-12T10:00')).groups[0].items).toEqual([
      { line: 0, text: 'Ask Sam about the API' },
    ])
  })

  it('opens a ticked item again, and it is listed as before', async () => {
    const { ctx, meetingId } = await setup()
    const oct5 = await noteOn(ctx, meetingId, '2026-10-05T10:00', '- [x] Book the room')
    const opened = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/notes/${oct5}/tick`,
      headers: ctx.authed,
      payload: { line: 0, text: 'Book the room', done: false },
    })
    expect(opened.statusCode, opened.body).toBe(200)
    expect(opened.json().body).toBe('- [ ] Book the room')
    expect((await earlier(ctx, meetingId, '2026-10-12T10:00')).groups).toHaveLength(1)
  })

  it('puts the mention of the task made of an item after its words, once', async () => {
    const { ctx, meetingId } = await setup()
    const oct5 = await noteOn(ctx, meetingId, '2026-10-05T10:00', '- [ ] Book the room')
    const task = await createTask(ctx, await createProject(ctx, 'Atlas'), 'Book the room')
    const put = () =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/v1/notes/${oct5}/item-task`,
        headers: ctx.authed,
        payload: { line: 0, text: 'Book the room', taskId: task, title: 'Book the room' },
      })
    const body = `- [ ] Book the room [@Book the room](ctws://task/${task})`
    expect((await put()).json().body).toBe(body)
    expect((await put()).json().body).toBe(body)
  })

  it('refuses to tick an item that is gone since it was read', async () => {
    const { ctx, meetingId } = await setup()
    const oct5 = await noteOn(ctx, meetingId, '2026-10-05T10:00', '- [ ] Book the room')
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/notes/${oct5}/tick`,
      headers: ctx.authed,
      payload: { line: 0, text: 'Book the hall' },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ type: 'urn:ctws:problem:note-item-moved' })
  })
})
