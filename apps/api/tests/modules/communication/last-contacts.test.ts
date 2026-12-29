import type { LastContact, OrganisationInTouch, PersonResponse } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createMeeting, createOrganisation, createPerson } from '../../helpers/builders'
import { type Harness, secondUser } from '../../helpers/harness'
import { at, call, ok, organisation, person, say, setup } from './helpers'

/** When each organisation was last in touch, however long ago, by the exchanges its timeline has. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const contacts = async (ctx: Harness) =>
  (await ok<{ contacts: LastContact[] }>(ctx, '/communication?view=last-contacts')).contacts

/** The message the last exchange was, if it was a message. */
const messageOf = ({ lastContact }: LastContact) =>
  lastContact.kind === 'meeting' ? null : lastContact.communicationId

/** The roles someone holds or held, months as `YYYY-MM`. */
async function roles(ctx: Harness, who: PersonResponse, held: object[]) {
  const res = await call(ctx, 'PUT', `/people/${who.id}/roles`, { roles: held })
  expect(res.statusCode, res.body).toBe(200)
}

describe('the last contact with each organisation', () => {
  it('is its last exchange at any age, by its own name or by someone there', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal' })
    await createOrganisation(ctx, { name: 'Never Written To' })
    await say(ctx, { parties: [organisation(morrow.id, 'to')], occurredAt: '2023-01-05T10:00:00Z' })
    const old = await say(ctx, {
      direction: 'received',
      parties: [organisation(morrow.id, 'from')],
      occurredAt: '2024-10-05T10:00:00Z',
    })
    const latest = await say(ctx, { parties: [person(sarah, 'to')], occurredAt: at(20) })
    await say(ctx, { parties: [organisation(harbour.id, 'to')], occurredAt: at(19) })

    const found = await contacts(ctx)
    expect(found).toHaveLength(2)
    expect(found.find((c) => c.organisationId === harbour.id)).toMatchObject({
      lastContact: { communicationId: latest.id, kind: 'sent' },
      recent: true,
    })
    const was = found.find((c) => c.organisationId === morrow.id)!
    expect(was).toMatchObject({
      lastContact: { communicationId: old.id, kind: 'received' },
      recent: false,
    })
    expect(new Date(was.lastContact.occurredAt).toISOString()).toBe('2024-10-05T10:00:00.000Z')
  })

  it('goes to where someone worked that month, not to where they work now', async () => {
    const { ctx, harbour, james } = await setup(cleanups)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal' })
    await roles(ctx, james, [
      { organisationId: morrow.id, title: 'Partner', from: '2025-06', to: null },
      { organisationId: harbour.id, title: 'Associate', from: '2024-01', to: '2025-03' },
    ])
    const wrote = (occurredAt: string) => say(ctx, { parties: [person(james, 'to')], occurredAt })
    // Before either role began.
    await wrote('2023-12-31T10:00:00Z')
    expect(await contacts(ctx)).toEqual([])
    // On the last day of the first, which has ended since; then between the two.
    const there = await wrote('2025-03-31T10:00:00Z')
    await wrote('2025-04-01T10:00:00Z')
    const found = await contacts(ctx)
    expect(found.map((c) => [c.organisationId, messageOf(c)])).toEqual([[harbour.id, there.id]])
  })

  it('counts the whole of the month a role began in, and not the one before', async () => {
    const { ctx, harbour, james } = await setup(cleanups)
    await roles(ctx, james, [
      { organisationId: harbour.id, title: 'Partner', from: '2025-06', to: null },
    ])
    await say(ctx, { parties: [person(james, 'to')], occurredAt: '2025-05-31T10:00:00Z' })
    expect(await contacts(ctx)).toEqual([])
    const first = await say(ctx, {
      parties: [person(james, 'to')],
      occurredAt: '2025-06-01T10:00:00Z',
    })
    expect((await contacts(ctx)).map((c) => [c.organisationId, messageOf(c)])).toEqual([
      [harbour.id, first.id],
    ])
  })

  // Half an hour before and after July begins there; in UTC, one of the two is in the other month.
  it.each([
    ['Asia/Shanghai', '2026-06-30T15:30:00Z', '2026-06-30T16:30:00Z'],
    ['America/Los_Angeles', '2026-07-01T06:30:00Z', '2026-07-01T07:30:00Z'],
  ])('counts a role’s months on the account’s calendar, in %s', async (zone, june, july) => {
    const { ctx, harbour, james } = await setup(cleanups)
    await ctx.db.execute(sql`update users set timezone = ${zone}`)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal' })
    await roles(ctx, james, [
      { organisationId: morrow.id, title: 'Partner', from: '2026-07', to: null },
      { organisationId: harbour.id, title: 'Associate', from: '2026-01', to: '2026-06' },
    ])
    const wrote = (occurredAt: string) => say(ctx, { parties: [person(james, 'to')], occurredAt })
    const before = await wrote(june)
    const after = await wrote(july)

    const found = await contacts(ctx)
    expect(new Map(found.map((c) => [c.organisationId, messageOf(c)]))).toEqual(
      new Map([
        [harbour.id, before.id],
        [morrow.id, after.id],
      ]),
    )
    const timeline = async (id: string) =>
      (
        await ok<{ entries: { message: { id: string } }[] }>(
          ctx,
          `/timeline?type=organisation&id=${id}&kinds=message`,
        )
      ).entries.map((e) => e.message.id)
    expect(await timeline(harbour.id)).toEqual([before.id])
    expect(await timeline(morrow.id)).toEqual([after.id])
  })

  it('counts a call, where nobody has a role in the message', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal' })
    const named = await say(ctx, {
      channel: 'call',
      parties: [organisation(morrow.id)],
      occurredAt: at(18),
    })
    const withSarah = await say(ctx, {
      channel: 'call',
      parties: [person(sarah)],
      occurredAt: at(19),
    })
    expect([...named.parties, ...withSarah.parties].map((p) => p.role)).toEqual([null, null])

    const last = new Map((await contacts(ctx)).map((c) => [c.organisationId, messageOf(c)]))
    expect(last.get(morrow.id)).toBe(named.id)
    expect(last.get(harbour.id)).toBe(withSarah.id)
  })

  it('is the later written down of two at the same time', async () => {
    const { ctx, harbour } = await setup(cleanups)
    const said = { parties: [organisation(harbour.id, 'to')], occurredAt: at(20) }
    const ids = [(await say(ctx, said)).id, (await say(ctx, said)).id]
    const found = await contacts(ctx)
    expect(found.map((c) => messageOf(c))).toEqual([ids.sort().at(-1)])
  })

  it('leaves out who was only in Bcc', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal' })
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    await say(ctx, {
      parties: [person(lena, 'to'), person(sarah, 'bcc'), organisation(morrow.id, 'bcc')],
      occurredAt: at(20),
    })
    expect(await contacts(ctx)).toEqual([])
    await say(ctx, { parties: [person(lena, 'to'), person(sarah, 'cc')], occurredAt: at(18) })
    expect((await contacts(ctx)).map((c) => c.organisationId)).toEqual([harbour.id])
  })

  it('is recent from the start of the 30th day back, on the account’s calendar', async () => {
    const { ctx, harbour } = await setup(cleanups)
    await ctx.db.execute(sql`update users set timezone = 'Asia/Shanghai'`)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal' })
    // October 22 in Shanghai; September 22 starts there at 16:00 UTC the day before.
    await say(ctx, {
      parties: [organisation(harbour.id, 'to')],
      occurredAt: '2026-09-21T16:00:00Z',
    })
    await say(ctx, { parties: [organisation(morrow.id, 'to')], occurredAt: '2026-09-21T15:59:59Z' })

    const found = await contacts(ctx)
    expect(found).toHaveLength(2)
    const recent = found.filter((c) => c.recent).map((c) => c.organisationId)
    expect(recent).toEqual([harbour.id])
    // The communication page draws the line at the same instant.
    const overview = await ok<{ inTouch: OrganisationInTouch[] }>(
      ctx,
      '/communication?view=overview',
    )
    expect(overview.inTouch.map((o) => o.organisationId)).toEqual(recent)
  })

  it('says nothing of another workspace', async () => {
    const { ctx, harbour } = await setup(cleanups)
    await say(ctx, { parties: [organisation(harbour.id, 'to')], occurredAt: at(20) })
    const other = await secondUser(ctx)
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/communication?view=last-contacts',
      headers: other.authed,
    })
    expect(res.json()).toEqual({ contacts: [], coming: [] })
    expect(await contacts(ctx)).toHaveLength(1)
  })
})

// The same rule as "Last in touch" with a person. It is Thursday October 22, 09:10, in London.
describe('a meeting as the last contact with an organisation', () => {
  const zone = { timeZone: 'Europe/London' }
  const only = async (ctx: Harness) => {
    const found = await contacts(ctx)
    expect(found).toHaveLength(1)
    return found[0]!
  }

  it('counts one with someone there, though no message was ever written', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const met = await createMeeting(ctx, {
      ...zone,
      startsLocal: '2026-10-20T15:00',
      attendeeIds: [sarah.id],
    })
    expect(await only(ctx)).toEqual({
      organisationId: harbour.id,
      lastContact: {
        kind: 'meeting',
        occurredAt: '2026-10-20T14:00:00.000Z',
        meetingId: met.meetingId,
        recurrenceId: '2026-10-20T15:00',
      },
      recent: true,
      next: { kind: 'nothing' },
    })
  })

  it('is the later of the message and the meeting, and never one still to come', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const sent = await say(ctx, { parties: [organisation(harbour.id, 'to')], occurredAt: at(20) })
    const meet = (startsLocal: string) =>
      createMeeting(ctx, { ...zone, startsLocal, attendeeIds: [sarah.id] })
    await meet('2026-10-19T09:00')
    await meet('2026-10-23T09:00')
    // Later today.
    await meet('2026-10-22T17:00')
    expect((await only(ctx)).lastContact).toMatchObject({
      kind: 'sent',
      communicationId: sent.id,
    })
    await meet('2026-10-21T09:00')
    expect((await only(ctx)).lastContact).toMatchObject({
      kind: 'meeting',
      recurrenceId: '2026-10-21T09:00',
    })
  })

  it('goes back past a cancelled week of a series', async () => {
    const { ctx, sarah } = await setup(cleanups)
    const series = await createMeeting(ctx, {
      ...zone,
      startsLocal: '2026-10-07T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=WE',
      attendeeIds: [sarah.id],
    })
    const res = await call(
      ctx,
      'DELETE',
      `/meetings/${series.meetingId}/occurrences/2026-10-21T09:00`,
    )
    expect(res.statusCode, res.body).toBeLessThan(300)
    expect((await only(ctx)).lastContact).toMatchObject({
      kind: 'meeting',
      recurrenceId: '2026-10-14T09:00',
    })
  })

  it('counts only the meetings of the days a role lasted, however old', async () => {
    const { ctx, harbour, james } = await setup(cleanups)
    await createMeeting(ctx, {
      ...zone,
      startsLocal: '2018-01-01T09:00',
      rrule: 'FREQ=DAILY',
      attendeeIds: [james.id],
    })
    // A daily series for eight years, and a role that ended after the first.
    await roles(ctx, james, [
      { organisationId: harbour.id, title: 'Associate', from: '2018-02', to: '2019-03' },
    ])
    const found = (await contacts(ctx)).find((c) => c.organisationId === harbour.id)!
    expect(found).toMatchObject({
      lastContact: { kind: 'meeting', recurrenceId: '2019-03-31T09:00' },
      recent: false,
    })
  })

  it('counts a meeting or a message related to the organisation itself', async () => {
    const { ctx, harbour } = await setup(cleanups)
    const morrow = await createOrganisation(ctx, { name: 'Morrow Legal' })
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const relate = async (from: object, to: object) => {
      const res = await call(ctx, 'POST', '/relations', { from, to })
      expect(res.statusCode, res.body).toBeLessThan(300)
    }
    const met = await createMeeting(ctx, { ...zone, startsLocal: '2026-10-20T09:00' })
    await relate({ type: 'meeting', id: met.meetingId }, { type: 'organisation', id: morrow.id })
    const said = await say(ctx, { parties: [person(lena, 'to')], occurredAt: at(19) })
    await relate({ type: 'communication', id: said.id }, { type: 'organisation', id: harbour.id })
    const last = new Map((await contacts(ctx)).map((c) => [c.organisationId, c.lastContact]))
    expect(last.get(morrow.id)).toMatchObject({ kind: 'meeting', meetingId: met.meetingId })
    expect(last.get(harbour.id)).toMatchObject({ kind: 'sent', communicationId: said.id })
  })
})
