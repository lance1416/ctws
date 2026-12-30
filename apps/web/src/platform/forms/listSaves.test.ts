import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../http/api'
import { forgetDrafts } from '../ui/drafts'
import type { ListChange, Written } from './listChange'
import { saveInList, writtenIn } from './listSaves'
import { forgetForm, formShown, leaveForms } from './saves'

type Way = { id: string; name: string }
const LIST = 'person:1:channels'
const [one, two, three] = ['one', 'two', 'three'].map((id) => ({ id, name: id })) as [Way, Way, Way]

/** A list on a server that takes one change at a time, and answers when it is told to. */
function server(is: Way[] = []) {
  const sent: string[] = []
  let answer: { land: () => void; refuse: () => void } | null = null
  const write = async ({ do: what, item }: ListChange<Way>) => {
    sent.push(`${what} ${item.name}`)
    await new Promise<void>((land, reject) => {
      answer = { land, refuse: () => reject(new ApiError(500, 'no')) }
    })
    is = is.filter((x) => x.id !== item.id).concat(what === 'remove' ? [] : item)
  }
  const save = (value: Written<Way>) => {
    formShown(`${LIST}:${value.item.id}`, () => {})
    return saveInList(new QueryClient(), LIST, value, {
      is,
      write,
      name: 'Priya',
      back: { to: '/people/1' },
      meta: {},
    })
  }
  /** Once the nth is on its way. */
  const answers = async (nth: number, how: 'land' | 'refuse') => {
    await vi.waitFor(() => expect(sent).toHaveLength(nth))
    await vi.waitFor(() => expect(answer).not.toBeNull())
    const its = answer!
    answer = null
    its[how]()
  }
  return {
    sent,
    answers,
    put: (item: Way) => save({ item, isGone: false }),
    remove: (item: Way) => save({ item, isGone: true }),
    names: () => is.map((x) => x.name),
    /** What is written and not saved: `…` after one on its way. */
    left: () => writtenIn(LIST, is).map((w) => `${w.value.item.name}${w.busy ? '…' : ''}`),
  }
}

describe('changes to a list', () => {
  beforeEach(() => forgetDrafts())

  it('made while the first is on its way are all sent, in their order', async () => {
    const s = server()
    const all = [one, two, three].map(s.put)
    expect(s.left()).toEqual(['one…', 'two…', 'three…'])
    for (const n of [1, 2, 3]) await s.answers(n, 'land')
    await Promise.all(all)
    expect(s.names()).toEqual(['one', 'two', 'three'])
    expect(s.left()).toEqual([])
  })

  it('refused, stay when another is made, until each is saved or let go', async () => {
    const s = server()
    const all = [one, two].map(s.put)
    await s.answers(1, 'refuse')
    await s.answers(2, 'land')
    await Promise.all(all)
    expect(s.names()).toEqual(['two'])
    expect(s.left()).toEqual(['one'])
    const last = s.put(three)
    await s.answers(3, 'refuse')
    await last
    expect(s.left()).toEqual(['one', 'three'])
    const again = s.put(one)
    await s.answers(4, 'land')
    await again
    forgetForm(`${LIST}:three`)
    expect(s.names()).toEqual(['two', 'one'])
    expect(s.left()).toEqual([])
  })

  for (const [how, then] of [
    ['land', 'set one b'],
    ['refuse', 'add one b'],
  ] as const)
    it(`to one that is being added are sent as its adding went: ${how}`, async () => {
      const s = server()
      const first = s.put(one)
      void s.put({ ...one, name: 'one b' })
      await s.answers(1, how)
      await first
      await s.answers(2, 'land')
      await vi.waitFor(() => expect(s.left()).toEqual([]))
      expect(s.sent).toEqual(['add one', then])
      expect(s.names()).toEqual(['one b'])
    })

  it('that take away one that was never saved send nothing', async () => {
    const s = server()
    const added = s.put(one)
    await s.answers(1, 'refuse')
    await added
    await s.remove(one)
    expect(s.sent).toEqual(['add one'])
    expect(s.left()).toEqual([])
  })

  it('are all sent as the page goes', async () => {
    const s = server()
    const all = [one, two].map(s.put)
    await vi.waitFor(() => expect(s.sent).toEqual(['add one']))
    leaveForms()
    expect(s.sent).toEqual(['add one', 'add one', 'add two'])
    void all
  })
})
