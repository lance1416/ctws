import type { ObjectType } from '@ctws/contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { call, organisation, person, say, setup } from './helpers'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

type Found = { groups: { type: ObjectType; items: { id: string; title: string }[] }[] }

describe('a message without a subject', () => {
  it('goes by what it was and who with, in a search and once deleted', async () => {
    const { ctx, harbour, sarah } = await setup(cleanups)
    const { id } = await say(ctx, {
      direction: 'received',
      channel: 'call',
      body: 'She sends the lease on Monday.',
      parties: [person(sarah), organisation(harbour.id)],
    })
    const firm = await say(ctx, {
      direction: 'sent',
      channel: 'call',
      body: 'Asked who has the lease.',
      parties: [organisation(harbour.id)],
    })
    const found = (await call(ctx, 'GET', '/search?q=lease')).json<Found>()
    const messages = found.groups.find((g) => g.type === 'communication')!.items
    expect(new Map(messages.map((m) => [m.id, m.title]))).toEqual(
      new Map([
        [id, 'Call with Sarah'],
        [firm.id, 'Call with Harbour & Lane LLP'],
      ]),
    )

    expect((await call(ctx, 'DELETE', `/communication/${id}`)).statusCode).toBe(200)
    const gone = await call(ctx, 'GET', `/tombstones/communication/${id}`)
    expect(gone.json()).toMatchObject({ title: 'Call with Sarah' })
  })
})
