import type { ConnectionsResponse, ObjectType, TimelineEntry } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { connectOldMentions } from '../../src/shell/relations'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createReading,
  createTask,
} from '../helpers/builders'
import { made, tryPost } from '../helpers/connections'
import { type Harness, secondUser, setupWith } from '../helpers/harness'

/** Notes of people and organisations as versions before v0.34.7 saved them: the words, no more. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type End = { type: ObjectType; id: string }
const at = (e: End, name = 'it') => `[@${name}](ctws://${e.type}/${e.id})`
const LONG_AGO = '2026-01-05T10:00:00.000Z'

/** Writes a note as such a version did. */
const wrote = async (ctx: Harness, e: End, note: string) => {
  const table = sql.identifier(e.type === 'person' ? 'people' : 'organisations')
  await ctx.db.execute(
    sql`update ${table} set note = ${note}, updated_at = ${LONG_AGO} where id = ${e.id}`,
  )
}
const get = async <T>(ctx: Harness, url: string) => {
  const res = await ctx.app.inject({ method: 'GET', url: `/api/v1${url}`, headers: ctx.authed })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as T
}
const connected = async (ctx: Harness, e: End) => {
  const { groups } = await get<ConnectionsResponse>(ctx, `/connections?type=${e.type}&id=${e.id}`)
  return groups.flatMap((g) =>
    g.items.map((i) => ({ type: i.type, id: i.id, how: i.reasons.map((r) => r.how) })),
  )
}
const stored = async (ctx: Harness) =>
  (await ctx.db.execute(sql`select * from relations order by id`)).rows

async function setup() {
  const ctx = await setupWith(cleanups)
  const ann: End = { type: 'person', id: (await createPerson(ctx, { name: 'Ann' })).id }
  const acme: End = {
    type: 'organisation',
    id: (await createOrganisation(ctx, { name: 'Acme' })).id,
  }
  return { ctx, ann, acme }
}

describe('mentions in old notes of people and organisations', () => {
  it('connect each kind of thing from both ends, dated as the note, and once', async () => {
    const { ctx, ann, acme } = await setup()
    const project = await createProject(ctx, 'Atlas')
    const things: End[] = [
      { type: 'project', id: project },
      { type: 'task', id: await createTask(ctx, project, 'T') },
      { type: 'person', id: (await createPerson(ctx, { name: 'Bo' })).id },
      { type: 'organisation', id: (await createOrganisation(ctx, { name: 'Zed' })).id },
      { type: 'meeting', id: (await createMeeting(ctx)).meetingId },
      { type: 'reading', id: (await createReading(ctx)).id },
      { type: 'note', id: await made(ctx, '/api/v1/notes', { body: 'words' }) },
      {
        type: 'communication',
        id: await made(ctx, '/api/v1/communication', {
          direction: 'received',
          channel: 'email',
          parties: [{ type: 'person', id: ann.id, role: 'from' }],
        }),
      },
    ]
    for (const from of [ann, acme]) await wrote(ctx, from, things.map((t) => at(t)).join('\n'))

    expect(await connectOldMentions(ctx.db)).toBe(things.length * 2)
    for (const from of [ann, acme]) {
      const has = await connected(ctx, from)
      for (const thing of things) {
        const rows = has.filter((c) => c.type === thing.type && c.id === thing.id)
        expect(rows, `${from.type} to ${thing.type}`).toHaveLength(1)
        expect(rows[0]!.how).toContain('mentioned')
        const back = (await connected(ctx, thing)).filter((c) => c.id === from.id)
        expect(back, `${thing.type} to ${from.type}`).toHaveLength(1)
      }
    }
    // On the day the note was last changed, not today, and as no change of today's.
    const { entries } = await get<{ entries: TimelineEntry[] }>(
      ctx,
      `/timeline?type=${things[3]!.type}&id=${things[3]!.id}`,
    )
    const said = entries.filter((e) => e.kind === 'mention')
    expect(said.map((e) => new Date(e.at).toISOString())).toEqual([LONG_AGO, LONG_AGO])
    const { rows } = await ctx.db.execute(sql`select 1 from events where type = 'relation_added'`)
    expect(rows).toEqual([])

    const before = await stored(ctx)
    expect(await connectOldMentions(ctx.db)).toBe(0)
    expect(await stored(ctx)).toEqual(before)
  })

  it('are what a save of the same words makes: the next one changes nothing', async () => {
    const { ctx, ann, acme } = await setup()
    const note = `Met ${at(acme)}. Mr. Li of ${at(acme)} too! And ${at(acme)}, ${at(acme)}.\nEnd.`
    await wrote(ctx, ann, note)
    expect(await connectOldMentions(ctx.db)).toBe(3)
    // Several sentences, and a link by hand as well: still one connection.
    await tryPost(ctx, '/api/v1/relations', { from: ann, to: acme })
    expect((await connected(ctx, ann)).filter((c) => c.id === acme.id)).toHaveLength(1)

    const before = await stored(ctx)
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/people/${ann.id}`,
      headers: ctx.authed,
      payload: { note: `${note} ` },
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(await stored(ctx)).toEqual(before)
  })

  it('leave out itself, code, what was deleted and what another account has', async () => {
    const { ctx, ann, acme } = await setup()
    const gone: End = { type: 'person', id: (await createPerson(ctx, { name: 'Gone' })).id }
    const left: End = { type: 'person', id: (await createPerson(ctx, { name: 'Left' })).id }
    const other = await secondUser(ctx)
    const theirs: End = { type: 'person', id: (await createPerson(other, { name: 'Theirs' })).id }
    const nobody: End = { type: 'person', id: '99999999-9999-4999-8999-999999999999' }
    await wrote(ctx, left, at(acme))
    for (const p of [gone, left]) {
      const res = await ctx.app.inject({
        method: 'DELETE',
        url: `/api/v1/people/${p.id}`,
        headers: ctx.authed,
      })
      expect(res.statusCode, res.body).toBeLessThan(300)
    }
    await wrote(ctx, ann, [ann, gone, theirs, nobody].map((e) => at(e)).join('\n'))
    await wrote(ctx, acme, `Type \`${at(ann)}\`.\n\n\`\`\`\n${at(ann)}\n\`\`\``)
    expect(await connectOldMentions(ctx.db)).toBe(0)

    await wrote(ctx, acme, `\`${at(gone)}\` or ${at(ann)}`)
    expect(await connectOldMentions(ctx.db)).toBe(1)
    expect((await connected(ctx, ann)).map((c) => c.id)).toEqual([acme.id])
  })

  it('are all connected, however many', async () => {
    const { ctx, ann, acme } = await setup()
    await wrote(ctx, ann, Array.from({ length: 1201 }, (_, i) => `${i} ${at(acme)}`).join('\n'))
    expect(await connectOldMentions(ctx.db)).toBe(1201)
    expect(await connected(ctx, ann)).toHaveLength(1)
  })
})
