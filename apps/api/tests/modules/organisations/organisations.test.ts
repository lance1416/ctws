import type { OrganisationResponse, PersonResponse } from '@ctws/contracts'
import { textChange } from '@ctws/core'
import { sql } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { createOrganisation, createPerson } from '../../helpers/builders'
import { appWithUser, type Harness, secondUser } from '../../helpers/harness'

/**
 * Organisations and roles: a company, a law firm, a school; the roles people hold or held there,
 * known to the month; types as a free list; folding two organisations into one.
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

async function org(ctx: Harness, id: string): Promise<OrganisationResponse> {
  const res = await ctx.app.inject({
    method: 'GET',
    url: `/api/v1/organisations/${id}`,
    headers: ctx.authed,
  })
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as OrganisationResponse
}

async function putRoles(ctx: Harness, personId: string, roles: object[]) {
  return ctx.app.inject({
    method: 'PUT',
    url: `/api/v1/people/${personId}/roles`,
    headers: ctx.authed,
    payload: { roles },
  })
}

describe('organisations', () => {
  it('say the letter they are filed under and what orders them, as their name is now', async () => {
    const ctx = await setup()
    const made = await createOrganisation(ctx, { name: '重庆银行' })
    const filed = async () => {
      const { sortKey, sortName } = await org(ctx, made.id)
      return [sortKey, sortName]
    }
    expect(await filed()).toEqual(['C', 'chong qing yin hang'])
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/organisations/${made.id}`,
      headers: ctx.authed,
      payload: { name: 'Éclair' },
    })
    expect(await filed()).toEqual(['E', 'Éclair'])
  })

  it('keep what others wrote in the notes, one line of the timeline for one sitting', async () => {
    const ctx = await setup()
    const maya = await createPerson(ctx, { givenName: 'Maya' })
    const made = await createOrganisation(ctx, { name: 'Acme' })
    const write = async (n: number, was: string, note: string) => {
      const res = await ctx.app.inject({
        method: 'PATCH',
        url: `/api/v1/organisations/${made.id}`,
        headers: { ...ctx.authed, 'x-ctws-save': `editor-${was === '' ? 'one' : 'two'}:${n}` },
        payload: { note, from: [{ save: null, ...textChange(was, note) }] },
      })
      expect(res.statusCode, res.body).toBe(200)
      return (res.json() as OrganisationResponse).note
    }
    const said = `Ask [@Maya](ctws://person/${maya.id}) first`
    expect(await write(1, '', 'One')).toBe('One')
    expect(await write(1, 'One', 'One\nTwo')).toBe('One\nTwo')
    // Written from "One" alone, it leaves the other's line.
    expect(await write(2, 'One', `One\n${said}`)).toContain('Two')
    // Sent again, it is not written again.
    const before = (await org(ctx, made.id)).note
    expect(await write(2, 'One', 'One')).toBe(before)
    const events = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/timeline?type=organisation&id=${made.id}`,
      headers: ctx.authed,
    })
    expect(events.body.match(/"field":"note"/g)).toHaveLength(1)
    const links = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/relations?type=person&id=${maya.id}`,
      headers: ctx.authed,
    })
    expect(links.body).toContain(made.id)
  })

  it('are created with a free-text type, listed by type, and the types offered as a list', async () => {
    const ctx = await setup()
    await createOrganisation(ctx, { name: 'Stripe', type: 'Company' })
    await createOrganisation(ctx, { name: 'Harbour & Lane LLP', type: 'Law firm' })
    await createOrganisation(ctx, { name: 'Morrow Legal', type: 'Law firm' })
    await createOrganisation(ctx, { name: 'Somewhere' })

    const types = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/organisations?view=types',
      headers: ctx.authed,
    })
    expect(types.json()).toEqual({
      types: [
        { type: 'Law firm', count: 2 },
        { type: 'Company', count: 1 },
      ],
    })

    const firms = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/organisations?type=${encodeURIComponent('Law firm')}`,
      headers: ctx.authed,
    })
    expect(
      (firms.json() as { organisations: OrganisationResponse[] }).organisations.map((o) => o.name),
    ).toEqual(['Harbour & Lane LLP', 'Morrow Legal'])
  })

  it('logs its changes field by field', async () => {
    const ctx = await setup()
    const { id } = await createOrganisation(ctx, { name: 'Stripe' })
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/organisations/${id}`,
      headers: ctx.authed,
      payload: { website: 'https://stripe.com', type: 'Company' },
    })
    expect(res.statusCode, res.body).toBe(200)
    const timeline = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/timeline?type=organisation&id=${id}`,
      headers: ctx.authed,
    })
    const types = (
      timeline.json() as { entries: { event: { type: string; payload: { field?: string } } }[] }
    ).entries.map((e) => [e.event.type, e.event.payload.field])
    expect(types).toEqual([
      ['field_changed', 'website'],
      ['field_changed', 'type'],
      ['created', undefined],
    ])
  })

  it('is not seen from another workspace', async () => {
    const ctx = await setup()
    const { id } = await createOrganisation(ctx, { name: 'Stripe' })
    const other = await secondUser(ctx)
    const res = await other.app.inject({
      method: 'GET',
      url: `/api/v1/organisations/${id}`,
      headers: other.authed,
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('roles', () => {
  it('are a set on the person, known to the month, current ones first on the organisation', async () => {
    const ctx = await setup()
    const tencent = await createOrganisation(ctx, { name: 'Tencent' })
    const bytedance = await createOrganisation(ctx, { name: 'ByteDance' })
    const wendy = await createPerson(ctx, { name: '李雯' })

    const res = await putRoles(ctx, wendy.id, [
      { organisationId: tencent.id, title: 'Product manager', from: '2024-03' },
      { organisationId: tencent.id, title: 'Graduate mentor', from: '2025-09' },
      { organisationId: bytedance.id, title: 'Analyst', from: '2021-07', to: '2024-02' },
    ])
    expect(res.statusCode, res.body).toBe(200)
    const person = res.json() as PersonResponse
    expect(person.roles.map((r) => [r.organisationName, r.title, r.from, r.to])).toEqual([
      ['Tencent', 'Product manager', '2024-03', null],
      ['Tencent', 'Graduate mentor', '2025-09', null],
      ['ByteDance', 'Analyst', '2021-07', '2024-02'],
    ])

    const at = await org(ctx, tencent.id)
    expect(at.people.now.map((h) => [h.name, h.title])).toEqual([
      ['李雯', 'Product manager'],
      ['李雯', 'Graduate mentor'],
    ])
    expect(at.people.before).toEqual([])
    expect(at.roleCount).toBe(1)
    expect((await org(ctx, bytedance.id)).people.before.map((h) => h.title)).toEqual(['Analyst'])
  })

  it('refuses an end before the start, and an organisation from elsewhere', async () => {
    const ctx = await setup()
    const stripe = await createOrganisation(ctx, { name: 'Stripe' })
    const p = await createPerson(ctx, { name: 'Mira Chen' })
    const backwards = await putRoles(ctx, p.id, [
      { organisationId: stripe.id, from: '2026-03', to: '2025-01' },
    ])
    expect(backwards.statusCode).toBe(400)
    expect(backwards.body).toContain('The end is before the start.')

    const other = await secondUser(ctx)
    const theirs = await createOrganisation(other, { name: 'Theirs' })
    expect((await putRoles(ctx, p.id, [{ organisationId: theirs.id }])).statusCode).toBe(404)
  })

  it('go when the organisation is deleted, and move when it is merged', async () => {
    const ctx = await setup()
    const a = await createOrganisation(ctx, { name: 'Stripe' })
    const b = await createOrganisation(ctx, { name: 'Stripe Inc.' })
    const p = await createPerson(ctx, { name: 'Mira Chen' })
    const q = await createPerson(ctx, { name: 'Tom Okafor' })
    await putRoles(ctx, p.id, [{ organisationId: a.id, title: 'Staff engineer' }])
    await putRoles(ctx, q.id, [{ organisationId: b.id, title: 'Recruiter' }])

    const merged = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/organisations/${b.id}/merge`,
      headers: ctx.authed,
      payload: { into: a.id },
    })
    expect(merged.statusCode, merged.body).toBe(200)
    expect((merged.json() as OrganisationResponse).people.now.map((h) => h.name).sort()).toEqual([
      'Mira Chen',
      'Tom Okafor',
    ])
    // Its old address leads to the one that stays, until that is deleted too.
    const old = () =>
      ctx.app.inject({
        method: 'GET',
        url: `/api/v1/organisations/${b.id}`,
        headers: ctx.authed,
      })
    expect(((await old()).json() as OrganisationResponse).id).toBe(a.id)

    const gone = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/organisations/${a.id}`,
      headers: ctx.authed,
    })
    expect(gone.statusCode).toBe(200)
    expect((await old()).statusCode).toBe(404)
    const person = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/people/${p.id}`,
      headers: ctx.authed,
    })
    expect(person.statusCode, person.body).toBe(200)
    expect((person.json() as PersonResponse).roles).toEqual([])
  })
})

describe('merging keeps what was said with the merged organisation', () => {
  it('keeps the stronger of two roles, so an email never loses its From', async () => {
    const ctx = await setup()
    const inc = await createOrganisation(ctx, { name: 'Dbg Inc.' })
    const dbg = await createOrganisation(ctx, { name: 'Dbg' })
    const merging = (role?: string) => ({
      type: 'organisation',
      id: inc.id,
      ...(role ? { role } : {}),
    })
    const kept = (role?: string) => ({
      type: 'organisation',
      id: dbg.id,
      ...(role ? { role } : {}),
    })
    const other = { type: 'address', address: 'me.too@example.org' }
    // [direction, parties, the role the one organisation is left with]
    const cases: [string, object[], string | null][] = [
      ['received', [kept('cc'), merging('from')], 'from'],
      ['received', [merging('cc'), kept('from')], 'from'],
      ['sent', [kept('cc'), merging('to')], 'to'],
      ['sent', [kept('bcc'), merging('cc'), { ...other, role: 'to' }], 'cc'],
      ['sent', [kept(), merging('bcc'), { ...other, role: 'to' }], 'bcc'],
    ]
    const ids: string[] = []
    for (const [direction, parties] of cases) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/communication',
        headers: ctx.authed,
        payload: { direction, channel: 'email', parties },
      })
      expect(res.statusCode, res.body).toBe(201)
      ids.push((res.json() as { id: string }).id)
    }

    const merged = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/organisations/${inc.id}/merge`,
      headers: ctx.authed,
      payload: { into: dbg.id },
    })
    expect(merged.statusCode, merged.body).toBe(200)
    for (const [i, [, , role]] of cases.entries()) {
      const read = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/communication/${ids[i]}`,
        headers: ctx.authed,
      })
      const parties = (read.json() as { parties: { type: string; role: string }[] }).parties
      expect(
        parties.filter((p) => p.type === 'organisation').map((p) => p.role),
        `case ${i}`,
      ).toEqual([role])
    }
  })

  it('moves the exchanges across, once each, and the overview still lists them', async () => {
    const ctx = await setup()
    const inc = await createOrganisation(ctx, { name: 'Dbg Inc.' })
    const dbg = await createOrganisation(ctx, { name: 'Dbg' })
    const say = (parties: { type: string; id: string; role: string }[]) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/v1/communication',
        headers: ctx.authed,
        payload: { direction: 'sent', channel: 'email', parties, subject: 'Hi' },
      })
    const one = (await say([{ type: 'organisation', id: inc.id, role: 'to' }])).json() as {
      id: string
    }
    const both = (
      await say([
        { type: 'organisation', id: inc.id, role: 'to' },
        { type: 'organisation', id: dbg.id, role: 'to' },
      ])
    ).json() as { id: string }

    const merged = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/organisations/${inc.id}/merge`,
      headers: ctx.authed,
      payload: { into: dbg.id },
    })
    expect(merged.statusCode, merged.body).toBe(200)
    for (const id of [one.id, both.id]) {
      const read = await ctx.app.inject({
        method: 'GET',
        url: `/api/v1/communication/${id}`,
        headers: ctx.authed,
      })
      expect(read.json().parties).toEqual([
        { type: 'organisation', id: dbg.id, name: 'Dbg', role: 'to' },
      ])
    }
    const overview = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/communication?view=overview',
      headers: ctx.authed,
    })
    expect(
      overview.json().inTouch.map((r: { organisationName: string }) => r.organisationName),
    ).toEqual(['Dbg'])
    expect(overview.json().inTouchTotal).toBe(1)
  })
})

describe('roles are logged', () => {
  it('records a role added, changed and removed on the person', async () => {
    const ctx = await setup()
    const org = await createOrganisation(ctx, { name: 'Acme' })
    const person = await createPerson(ctx, { name: 'Ying' })
    const put = (roles: object[]) =>
      ctx.app.inject({
        method: 'PUT',
        url: `/api/v1/people/${person.id}/roles`,
        headers: ctx.authed,
        payload: { roles },
      })
    expect((await put([{ organisationId: org.id, title: 'Intern' }])).statusCode).toBe(200)
    expect((await put([{ organisationId: org.id, title: 'Engineer' }])).statusCode).toBe(200)
    expect((await put([])).statusCode).toBe(200)
    const events = await ctx.db.execute(sql`
      select type, payload from events where object_type = 'person' and object_id = ${person.id}
      order by occurred_at, id`)
    expect(events.rows.map((e) => (e as { type: string }).type)).toEqual([
      'created',
      'role_added',
      'role_changed',
      'role_removed',
    ])
    const payloads = events.rows.map((e) => (e as { payload: object }).payload)
    // Each names the organisation, so the line can say where.
    expect(payloads[1]).toMatchObject({ organisationName: 'Acme', title: 'Intern' })
    expect(payloads[2]).toMatchObject({
      organisationName: 'Acme',
      from: { title: 'Intern' },
      to: { title: 'Engineer' },
    })
    expect(payloads[3]).toMatchObject({ organisationName: 'Acme', title: 'Engineer' })
  })
})

describe('the overview', () => {
  it('counts each type, and everything', async () => {
    const ctx = await setup()
    await createOrganisation(ctx, { name: 'Stripe', type: 'Company' })
    await createOrganisation(ctx, { name: 'Harbour & Lane LLP', type: 'Law firm' })
    await createOrganisation(ctx, { name: 'Somewhere' })
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/organisations?view=overview',
      headers: ctx.authed,
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toEqual({
      types: [
        { type: 'Company', count: 1 },
        { type: 'Law firm', count: 1 },
      ],
      untyped: 1,
      total: 3,
    })
  })
})

describe('merging keeps every line of why', () => {
  it('joins the two when both were linked to one thing, and keeps one said twice once', async () => {
    const ctx = await setup()
    const inc = await createOrganisation(ctx, { name: 'Stripe Inc.' })
    const stripe = await createOrganisation(ctx, { name: 'Stripe' })
    const p = await createPerson(ctx, { name: 'Mira Chen' })
    const q = await createPerson(ctx, { name: 'Tom Okafor' })
    const link = async (from: string, to: string, note: string) => {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/relations',
        headers: ctx.authed,
        payload: {
          from: { type: 'organisation', id: from },
          to: { type: 'person', id: to },
          note,
        },
      })
      expect(res.statusCode, res.body).toBe(201)
    }
    await link(stripe.id, p.id, 'my recruiter there')
    await link(inc.id, p.id, 'met at the fair')
    await link(stripe.id, q.id, 'referral')
    await link(inc.id, q.id, 'referral')

    const merged = await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/organisations/${inc.id}/merge`,
      headers: ctx.authed,
      payload: { into: stripe.id },
    })
    expect(merged.statusCode, merged.body).toBe(200)
    const links = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/relations?type=organisation&id=${stripe.id}`,
      headers: ctx.authed,
    })
    const { groups } = links.json() as { groups: { items: { title: string; note: string }[] }[] }
    const items = groups.flatMap((g) => g.items.map((i) => [i.title, i.note]))
    expect(items.sort()).toEqual([
      ['Mira Chen', 'my recruiter there; met at the fair'],
      ['Tom Okafor', 'referral'],
    ])
  })

  it('takes back a joined why longer than one line, as Undo writes it', async () => {
    const ctx = await setup()
    const stripe = await createOrganisation(ctx, { name: 'Stripe' })
    const p = await createPerson(ctx, { name: 'Mira Chen' })
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/relations',
      headers: ctx.authed,
      payload: {
        from: { type: 'organisation', id: stripe.id },
        to: { type: 'person', id: p.id },
        note: `${'a'.repeat(200)}; ${'b'.repeat(200)}`,
      },
    })
    expect(res.statusCode, res.body).toBe(201)
  })
})
