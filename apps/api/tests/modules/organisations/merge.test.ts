import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createOrganisation, createPerson, createProject, createTask } from '../../helpers/builders'
import { appWithUser, type Harness, web } from '../../helpers/harness'

/** Folding one organisation into another: what was on the one that goes is on the one that stays. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await appWithUser()
  cleanups.push(ctx.stop)
  const gone = await createOrganisation(ctx, { name: 'Stripe' })
  const kept = await createOrganisation(ctx, { name: 'Stripe Inc.' })
  return { ctx, gone, kept }
}

async function send(
  ctx: Harness,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  payload?: object,
) {
  const res = await ctx.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: web(ctx),
    ...(payload ? { payload } : {}),
  })
  expect(res.statusCode, res.body).toBeLessThan(300)
  return res.statusCode === 204 ? null : (res.json() as Record<string, any>)
}

const merge = (ctx: Harness, gone: string, kept: string) =>
  send(ctx, 'POST', `/organisations/${gone}/merge`, { into: kept })

const mention = (id: string) => `[@Stripe](ctws://organisation/${id})`
const at = (type: string, id: string) => ({ type, id })

/** Every relation, as `from>to origin`, with its line of why. */
async function relationsOf(ctx: Harness) {
  const { rows } = await ctx.db.execute(sql`
    select from_id, to_id, origin, note, excerpt from relations order by origin, note`)
  return rows as { from_id: string; to_id: string; origin: string; note: string; excerpt: string }[]
}

describe('merging organisations', () => {
  it('takes the notes on it, its reminder and the places a text names it', async () => {
    const { ctx, gone, kept } = await setup()
    const note = await send(ctx, 'POST', '/notes', {
      id: randomUUID(),
      body: 'words on the old one',
      from: [],
      anchor: at('organisation', gone.id),
    })
    const project = await createProject(ctx)
    const task = await createTask(ctx, project, 'Call them', undefined, {
      notes: `Ask ${mention(gone.id)} about terms.`,
    })
    await send(ctx, 'PUT', `/reminders/organisation/${gone.id}`, {
      onDay: '2027-03-01',
      why: 'renewal',
    })

    await merge(ctx, gone.id, kept.id)

    const read = await send(ctx, 'GET', `/notes/${note!.id}`)
    expect(read).toMatchObject({
      anchor: { type: 'organisation', id: kept.id },
      body: 'words on the old one',
      updatedAt: note!.updatedAt,
    })
    const after = await send(ctx, 'GET', `/tasks/${task}`)
    expect(after!.notes).toBe(`Ask ${mention(kept.id)} about terms.`)
    expect(await relationsOf(ctx)).toMatchObject([
      { to_id: kept.id, origin: 'mention', excerpt: `Ask ${mention(kept.id)} about terms.` },
    ])
    const reminder = await send(ctx, 'GET', `/reminders/organisation/${kept.id}`)
    expect(reminder!.reminder).toMatchObject({ onDay: '2027-03-01', why: 'renewal' })
  })

  it('keeps the From of an email that is a call as the two are merged', async () => {
    const { ctx, gone, kept } = await setup()
    const made = await send(ctx, 'POST', '/communication', {
      direction: 'received',
      channel: 'email',
      parties: [
        { type: 'organisation', id: gone.id, role: 'from' },
        { type: 'organisation', id: kept.id, role: 'cc' },
      ],
    })
    await send(ctx, 'PATCH', `/communication/${made!.id}`, { channel: 'call' })

    await merge(ctx, gone.id, kept.id)

    const after = await send(ctx, 'PATCH', `/communication/${made!.id}`, { channel: 'email' })
    expect(after!.parties).toMatchObject([{ id: kept.id, role: 'from' }])
  })

  it('keeps the sooner of two reminders, and the line one of them has', async () => {
    const { ctx, gone, kept } = await setup()
    await send(ctx, 'PUT', `/reminders/organisation/${gone.id}`, {
      onDay: '2027-04-01',
      why: 'renewal',
    })
    await send(ctx, 'PUT', `/reminders/organisation/${kept.id}`, { onDay: '2027-03-01' })

    await merge(ctx, gone.id, kept.id)

    const reminder = await send(ctx, 'GET', `/reminders/organisation/${kept.id}`)
    expect(reminder!.reminder).toMatchObject({ onDay: '2027-03-01', why: 'renewal' })
    const { rows } = await ctx.db.execute(sql`select 1 from reminders`)
    expect(rows).toHaveLength(1)
  })

  it('leaves one relation where both had one, and none from it to itself', async () => {
    const { ctx, gone, kept } = await setup()
    const person = await createPerson(ctx, { name: 'Mira Chen' })
    const project = await createProject(ctx)
    const relate = (from: object, to: object, note?: string) =>
      send(ctx, 'POST', '/relations', { from, to, ...(note ? { note } : {}) })
    await relate(at('organisation', gone.id), at('person', person.id), 'met there')
    // From the other end: a relation by hand has no direction.
    await relate(at('person', person.id), at('organisation', kept.id))
    await relate(at('organisation', gone.id), at('project', project))
    await relate(at('organisation', kept.id), at('project', project), 'their pilot')
    await relate(at('organisation', gone.id), at('organisation', kept.id))
    const task = await createTask(ctx, project, 'Compare', undefined, {
      notes: `${mention(gone.id)} and ${mention(kept.id)} differ.`,
    })

    await merge(ctx, gone.id, kept.id)

    const rows = await relationsOf(ctx)
    expect(rows.filter((r) => r.origin === 'mention')).toMatchObject([
      { from_id: task, to_id: kept.id },
    ])
    const byHand = rows.filter((r) => r.origin === 'manual')
    expect(byHand.map((r) => [r.from_id, r.to_id].filter((id) => id !== kept.id))).toEqual(
      expect.arrayContaining([[person.id], [project]]),
    )
    expect(byHand.map((r) => r.note).sort()).toEqual(['met there', 'their pilot'])
  })

  it('brings over what the one that goes says of itself, and what its note mentions', async () => {
    const { ctx, gone, kept } = await setup()
    const mira = await createPerson(ctx, { name: 'Mira Chen' })
    const say = (id: string, fields: object) => send(ctx, 'PATCH', `/organisations/${id}`, fields)
    const words = `[@Mira](ctws://person/${mira.id}) has the code of ${mention(gone.id)}.`
    await say(gone.id, {
      type: 'Bank',
      website: 'https://old.example.com',
      city: 'York',
      note: words,
    })
    await say(kept.id, { website: 'https://example.com', note: 'Pays late.' })
    const remind = (id: string, day: string, why: string) =>
      send(ctx, 'PUT', `/reminders/organisation/${id}`, { onDay: day, why })
    await remind(kept.id, '2199-04-05', 'Ask for the invoice')
    await remind(gone.id, '2199-03-02', 'Renew')

    const after = await merge(ctx, gone.id, kept.id)

    const note = `Pays late.\n\n${words.replace(gone.id, kept.id)}\n\nAlso: https://old.example.com\n\nAlso: a reminder on 5 Apr 2199, Ask for the invoice`
    expect(after).toMatchObject({
      type: 'Bank',
      website: 'https://example.com',
      city: 'York',
      note,
    })
    expect(await relationsOf(ctx)).toMatchObject([
      { from_id: kept.id, to_id: mira.id, origin: 'mention' },
    ])
  })

  it('is refused whole when the two notes are longer than one can be', async () => {
    const { ctx, gone, kept } = await setup()
    for (const { id } of [gone, kept])
      await send(ctx, 'PATCH', `/organisations/${id}`, { note: id.padEnd(6_000, 'a ') })
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/organisations/${gone.id}/merge`,
      headers: web(ctx),
      payload: { into: kept.id },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json().detail).toContain('10,000')
    for (const { id } of [gone, kept])
      expect((await send(ctx, 'GET', `/organisations/${id}`))!.note).toHaveLength(6_000)
  })

  it('leads from the old address to the one that stays, after a second merge too', async () => {
    const { ctx, gone, kept } = await setup()
    const last = await createOrganisation(ctx, { name: 'Stripe Payments' })
    await merge(ctx, gone.id, kept.id)
    expect((await send(ctx, 'GET', `/organisations/${gone.id}`))!.id).toBe(kept.id)

    await merge(ctx, kept.id, last.id)
    expect((await send(ctx, 'GET', `/organisations/${gone.id}`))!.id).toBe(last.id)
    expect((await send(ctx, 'GET', `/organisations/${kept.id}`))!.id).toBe(last.id)
  })

  it('keeps a "not this one" said about it', async () => {
    const { ctx, gone, kept } = await setup()
    const source = randomUUID()
    await ctx.db.execute(sql`
      insert into unlinked_dismissed
      select workspace_id, 'organisation', v.target::uuid, 'note', ${source}::uuid, excerpt, now()
      from organisations,
        (values (${gone.id}::text, 'one'), (${gone.id}::text, 'two'), (${kept.id}::text, 'two')) v(target, excerpt)
      where organisations.id = ${kept.id}`)

    await merge(ctx, gone.id, kept.id)

    const { rows } = await ctx.db.execute(
      sql`select target_id, excerpt from unlinked_dismissed order by excerpt`,
    )
    expect(rows).toEqual([
      { target_id: kept.id, excerpt: 'one' },
      { target_id: kept.id, excerpt: 'two' },
    ])
  })
})
