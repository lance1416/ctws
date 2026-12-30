import type { PersonResponse, TimelineEntry } from '@ctws/contracts'
import { textChange } from '@ctws/core'
import { afterEach, describe, expect, it } from 'vitest'
import { createPerson } from '../../helpers/builders'
import { setupWith } from '../../helpers/harness'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup() {
  const ctx = await setupWith(cleanups)
  const { id } = await createPerson(ctx, { name: 'Mira', note: 'base' })
  /** A save by the page of `editor`, its `n`th. */
  async function patch(payload: object, editor: string, n = 1) {
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/people/${id}`,
      headers: { ...ctx.authed, 'x-ctws-save': `${editor}:${n}` },
      payload,
    })
    expect(res.statusCode, res.body).toBe(200)
    return res.json<PersonResponse>()
  }
  const save = (note: string, read: string) => ({
    note,
    from: [{ save: null, ...textChange(read, note) }],
  })
  return { ctx, id, patch, save }
}

const A = 'editor-of-page-a'
const B = 'editor-of-page-b'

describe('a person’s notes, saved as they are written', () => {
  it('keeps what another page wrote since this one read them', async () => {
    const { patch, save } = await setup()
    await patch(save('base\nfrom B', 'base'), B)
    expect((await patch(save('A was here\nbase', 'base'), A)).note).toBe('A was here\nbase\nfrom B')
  })

  it('writes nothing for a save that a later one has replaced', async () => {
    const { patch } = await setup()
    await patch({ note: 'second' }, A, 2)
    expect((await patch({ note: 'first' }, A, 1)).note).toBe('second')
  })

  it('is one line of the timeline for one sitting', async () => {
    const { ctx, id, patch } = await setup()
    await patch({ note: 'one' }, A, 1)
    await patch({ note: 'one two' }, A, 2)
    const res = await ctx.app.inject({
      url: `/api/v1/timeline?type=person&id=${id}`,
      headers: ctx.authed,
    })
    expect(res.statusCode, res.body).toBe(200)
    const changes = res
      .json<{ entries: TimelineEntry[] }>()
      .entries.filter((e) => e.kind === 'change' && e.event.type === 'field_changed')
    expect(changes).toHaveLength(1)
  })
})
