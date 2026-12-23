import type { TaskResponse } from '@ctws/contracts'
import { textChange } from '@ctws/core'
import { afterEach, describe, expect, it } from 'vitest'
import { createProject, createTask } from '../../helpers/builders'
import { setupWith } from '../../helpers/harness'

/** A task's notes join as a note's do: no save writes over words its page has not seen. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

async function setup(notes: string | null = 'base') {
  const ctx = await setupWith(cleanups)
  const id = await createTask(ctx, await createProject(ctx), 'T', undefined, { notes })
  /** A save by the page of `editor`, its `n`th. */
  async function patch(payload: object, editor?: string, n = 1) {
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/tasks/${id}`,
      headers: { ...ctx.authed, ...(editor && { 'x-ctws-save': `${editor}:${n}` }) },
      payload,
    })
    expect(res.statusCode, res.body).toBe(200)
    return res.json<TaskResponse>()
  }
  return { patch }
}

const A = 'editor-of-page-a'
const B = 'editor-of-page-b'

/** What a page says `notes` was written from: the text last read, and those sent with no answer. */
const from = (notes: string, read: string, ...unanswered: [number, string][]) => [
  { save: null, ...textChange(read, notes) },
  ...unanswered.map(([save, text]) => ({ save, ...textChange(text, notes) })),
]

/** A save as a page sends it: the words, and what they were written from. */
const save = (notes: string, read: string, ...unanswered: [number, string][]) => ({
  notes,
  from: from(notes, read, ...unanswered),
})

describe('two pages writing a task’s notes', () => {
  it('keeps what the other wrote since this one read them', async () => {
    const { patch } = await setup()
    await patch(save('base\nfrom B', 'base'), B)
    const task = await patch(save('A was here\nbase', 'base'), A)
    expect(task.notes).toBe('A was here\nbase\nfrom B')
  })

  it('keeps both writers’ words when the answer to one was lost and it is sent again', async () => {
    const { patch } = await setup()
    await patch(save('base A1', 'base'), A, 1)
    await patch(save('base\nB1', 'base'), B, 1)
    const again = await patch(save('base A1', 'base'), A, 1)
    expect(again.notes).toBe('base A1\nB1')
    // And A goes on, from the answer.
    const next = await patch(save('base A1 A2\nB1', 'base A1\nB1'), A, 2)
    expect(next.notes).toBe('base A1 A2\nB1')
  })

  it('does not put in twice what landed though no answer said so', async () => {
    const { patch } = await setup()
    await patch(save('base A1', 'base'), A, 1)
    await patch(save('base\nB1', 'base'), B, 1)
    const task = await patch(save('base A1 A2', 'base', [1, 'base A1']), A, 2)
    expect(task.notes).toBe('base A1 A2\nB1')
  })

  it('writes the notes as sent from a page that does not say what they were', async () => {
    const { patch } = await setup()
    await patch(save('base\nfrom B', 'base'), B)
    expect((await patch({ notes: 'base A' }, A)).notes).toBe('base A')
  })

  it('has no notes where nothing is left of them', async () => {
    const { patch } = await setup()
    expect((await patch(save('  \n', 'base'), A, 1)).notes).toBeNull()
    expect((await patch({ notes: null, from: from('', 'gone') }, A, 2)).notes).toBeNull()
  })

  it('takes the words of a task that had none', async () => {
    const { patch } = await setup(null)
    await patch(save('from B', ''), B)
    const task = await patch(save('from A', ''), A)
    expect(task.notes).toContain('from A')
    expect(task.notes).toContain('from B')
  })

  it('leaves the title and the other fields to the last save', async () => {
    const { patch } = await setup()
    await patch({ title: 'B’s name' }, B)
    const task = await patch({ title: 'A’s name', ...save('base A', 'base') }, A)
    expect(task).toMatchObject({ title: 'A’s name', notes: 'base A' })
  })
})
