import type { CommunicationResponse } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { lockMessages } from '../../../src/platform/db/locks'
import { createOrganisation, createPerson } from '../../helpers/builders'
import { expectBlockedWhile, type Harness } from '../../helpers/harness'
import { call, say, setup } from './helpers'

/**
 * Two writes at once that reach the same rows from opposite ends. Each pair is fired many times:
 * a lock taken in the wrong order shows as a 500, the database ending one of the two.
 */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const ROUNDS = 25

type Method = Parameters<typeof call>[1]

const address = (value: string, role = 'to') => ({ type: 'address', address: value, role })
const outgoing = { direction: 'sent', channel: 'email', parties: [address('a@example.org')] }

/** The statuses of both writes of every round, as a set. */
async function atOnce(
  round: (i: number) => Promise<(() => PromiseLike<{ statusCode: number }>)[]>,
): Promise<number[]> {
  const seen = new Set<number>()
  for (let i = 0; i < ROUNDS; i++) {
    const writes = await round(i)
    for (const res of await Promise.all(writes.map((write) => write()))) seen.add(res.statusCode)
  }
  return [...seen].sort()
}

const move = (ctx: Harness, message: CommunicationResponse, to: CommunicationResponse) => () =>
  call(ctx, 'PATCH', `/communication/${message.id}`, { threadId: to.threadId })

/** A thread of two messages to one address. */
async function pair(ctx: Harness, to: string) {
  const first = await say(ctx, { parties: [address(to)] })
  const second = await say(ctx, { parties: [address(to)], threadId: first.threadId })
  return [first, second] as const
}

describe('two writes at once', () => {
  it('move messages between two threads, each the other way', async () => {
    const { ctx } = await setup(cleanups)
    const statuses = await atOnce(async (i) => {
      const [a] = await pair(ctx, `a${i}@example.org`)
      const [b] = await pair(ctx, `b${i}@example.org`)
      return [move(ctx, a, b), move(ctx, b, a)]
    })
    expect(statuses).toEqual([200])
  }, 60_000)

  it('turn an address into a person while its messages are edited', async () => {
    const { ctx } = await setup(cleanups)
    const statuses = await atOnce(async (i) => {
      const to = `c${i}@example.org`
      const who = await createPerson(ctx, { name: `C ${i}` })
      const messages = [...(await pair(ctx, to)), ...(await pair(ctx, to))]
      return [
        () =>
          call(ctx, 'POST', '/communication/addresses/assign', {
            address: to,
            personId: who.id,
          }),
        ...messages.map(
          (m) => () => call(ctx, 'PATCH', `/communication/${m.id}`, { parties: [address(to)] }),
        ),
      ]
    })
    expect(statuses).toEqual([200])
  }, 60_000)

  it('turn an address into a person while its messages are deleted', async () => {
    const { ctx } = await setup(cleanups)
    const statuses = await atOnce(async (i) => {
      const to = `d${i}@example.org`
      const who = await createPerson(ctx, { name: `D ${i}` })
      const messages = [...(await pair(ctx, to)), ...(await pair(ctx, to))]
      return [
        () =>
          call(ctx, 'POST', '/communication/addresses/assign', {
            address: to,
            personId: who.id,
          }),
        ...messages.map((m) => () => call(ctx, 'DELETE', `/communication/${m.id}`)),
      ]
    })
    expect(statuses).toEqual([200, 204])
  }, 60_000)

  it('merge two organisations, each into the other', async () => {
    const { ctx } = await setup(cleanups)
    const statuses = await atOnce(async (i) => {
      const [x, y] = [
        await createOrganisation(ctx, { name: `X ${i}` }),
        await createOrganisation(ctx, { name: `Y ${i}` }),
      ]
      await say(ctx, {
        parties: [
          { type: 'organisation', id: x.id, role: 'to' },
          { type: 'organisation', id: y.id, role: 'cc' },
        ],
      })
      const merge = (id: string, into: string) => () =>
        call(ctx, 'POST', `/organisations/${id}/merge`, { into })
      return [merge(x.id, y.id), merge(y.id, x.id)]
    })
    // One wins; the other finds its organisation gone.
    expect(statuses).toEqual([200, 404])
  }, 60_000)
})

/**
 * A delete beside an edit cycles only in a narrow window, so what holds for every writer is
 * checked: none runs while another holds the workspace's messages.
 */
describe('every writer of messages takes the same lock', () => {
  type World = {
    message: CommunicationResponse
    other: CommunicationResponse
    person: { id: string }
    organisation: { id: string }
    into: { id: string }
  }
  const writers: [string, (w: World) => [method: Method, url: string, payload?: object]][] = [
    ['record', () => ['POST', '/communication', outgoing]],
    ['reply', (w) => ['POST', `/communication/${w.message.id}/reply`, {}]],
    ['edit', (w) => ['PATCH', `/communication/${w.message.id}`, { body: 'x' }]],
    ['rename', (w) => ['PATCH', `/communication/threads/${w.message.threadId}`, { title: 'x' }]],
    ['delete', (w) => ['DELETE', `/communication/${w.other.id}`]],
    [
      'assign',
      (w) => [
        'POST',
        '/communication/addresses/assign',
        { address: 'a@example.org', personId: w.person.id },
      ],
    ],
    ['delete a person', (w) => ['DELETE', `/people/${w.person.id}`]],
    ['delete an organisation', (w) => ['DELETE', `/organisations/${w.organisation.id}`]],
    [
      'merge organisations',
      (w) => ['POST', `/organisations/${w.organisation.id}/merge`, { into: w.into.id }],
    ],
  ]

  it.each(writers)('%s', async (_, request) => {
    const { ctx } = await setup(cleanups)
    const world: World = {
      message: await say(ctx, outgoing),
      other: await say(ctx, outgoing),
      person: await createPerson(ctx, { name: 'A' }),
      organisation: await createOrganisation(ctx, { name: 'O' }),
      into: await createOrganisation(ctx, { name: 'P' }),
    }
    const me = await ctx.app.inject({ url: '/api/v1/auth/me', headers: ctx.authed })
    const { workspaceId } = me.json() as { workspaceId: string }
    const res = await expectBlockedWhile(
      ctx,
      (tx) => lockMessages(tx, workspaceId),
      async () => call(ctx, ...request(world)),
    )
    expect(res.statusCode, res.body).toBeLessThan(300)
  })
})
