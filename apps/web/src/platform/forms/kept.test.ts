import { describe, expect, it } from 'vitest'
import { changedElsewhere, changesOf, differing, type FormSpec, rebase } from './kept'

type V = {
  name: string
  city: string
  cityKey: string | null
  tags: { key: number; tag: string }[]
}
const spec: FormSpec<V> = {
  fields: [
    { label: 'Name', keys: ['name'], says: (v) => v.name, at: 'name' },
    { label: 'City', keys: ['city', 'cityKey'], says: (v) => v.city, at: 'city' },
    { label: 'Tags', keys: ['tags'], says: (v) => v.tags.map((t) => t.tag).join(', '), at: 'tags' },
  ],
  same: { tags: (a, b) => a.map((t) => t.tag).join() === b.map((t) => t.tag).join() },
}
const v = (over: Partial<V> = {}): V => ({
  name: 'Ying',
  city: 'Paris',
  cityKey: 'paris|fr',
  tags: [{ key: 1, tag: 'a' }],
  ...over,
})
const labels = (fields: { label: string }[]) => fields.map((f) => f.label)

describe('a form kept', () => {
  it('differs by field, by its own measure where it has one', () => {
    expect(labels(differing(spec, v({ cityKey: null }), v()))).toEqual(['City'])
    expect(differing(spec, v({ tags: [{ key: 9, tag: 'a' }] }), v())).toEqual([])
  })

  it('takes up what was changed over the thing as it is now', () => {
    const kept = { values: v({ city: 'Lyon', cityKey: 'lyon|fr' }), opened: v() }
    const now = v({ name: 'Yan', city: 'Rome', cityKey: 'rome|it' })
    const taken = rebase(spec, kept, now)
    expect(taken.values).toEqual(v({ name: 'Yan', city: 'Lyon', cityKey: 'lyon|fr' }))
    expect(taken.opened).toEqual(v({ name: 'Yan' }))
    expect(labels(changedElsewhere(spec, { ...taken, now, seen: null }))).toEqual(['City'])
  })

  it('asks only about a field changed here and to something else elsewhere', () => {
    const asked = (now: V, seen: V | null = null) =>
      labels(changedElsewhere(spec, { values: v({ name: 'Yan' }), opened: v(), now, seen }))
    expect(asked(v({ city: 'Rome', cityKey: null }))).toEqual([])
    expect(asked(v({ name: 'Yan' }))).toEqual([])
    expect(asked(v({ name: 'Yun' }))).toEqual(['Name'])
    expect(asked(v({ name: 'Yun' }), v({ name: 'Yun' }))).toEqual([])
    expect(asked(v({ name: 'Yin' }), v({ name: 'Yun' }))).toEqual(['Name'])
  })

  it('sends only what is not as it was', () => {
    expect(
      changesOf({ name: 'Yan', note: null, ids: [1] }, { name: 'Ying', note: null, ids: [1] }),
    ).toEqual({ name: 'Yan' })
    expect(changesOf({ name: 'Yan' }, { name: 'Yan' })).toBeNull()
    const was = { city: 'Paris', cityKey: 'paris|fr', name: 'Ying' }
    expect(changesOf({ ...was, city: 'Lyon' }, was, [['city', 'cityKey']])).toEqual({
      city: 'Lyon',
      cityKey: 'paris|fr',
    })
  })
})
