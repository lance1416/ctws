import { describe, expect, it } from 'vitest'
import { undoes } from './undoes'

const set = (field: string, from: unknown, to: unknown) => ({
  type: 'field_changed',
  payload: { field, from, to },
})

describe('what takes a change back', () => {
  it('is the same field put back to what it was', () => {
    expect(undoes(set('type', 'b', 'a'), set('type', 'a', 'b'))).toBe(true)
    expect(undoes(set('type', null, 'a'), set('type', 'a', null))).toBe(true)
    expect(undoes(set('type', 'b', 'c'), set('type', 'a', 'b'))).toBe(false)
    expect(undoes(set('city', 'b', 'a'), set('type', 'a', 'b'))).toBe(false)
  })

  it('is the job at the same organisation, whole', () => {
    const job = (organisationId: string, from: object, to: object) => ({
      type: 'role_changed',
      payload: { organisationId, from, to },
    })
    const [a, b] = [{ title: 'A' }, { title: 'B' }]
    expect(undoes(job('1', b, a), job('1', a, b))).toBe(true)
    expect(undoes(job('2', b, a), job('1', a, b))).toBe(false)
  })

  it('is removing what was added, or adding what was removed', () => {
    const added = { type: 'role_added', payload: { organisationId: '1', title: 'A', from: null } }
    const removed = { type: 'role_removed', payload: { organisationId: '1', title: 'A' } }
    expect(undoes(removed, added)).toBe(true)
    expect(undoes(added, removed)).toBe(true)
    expect(undoes({ ...removed, payload: { ...removed.payload, title: 'B' } }, added)).toBe(false)
    const to = (id: string) => ({ to: { type: 'task', id }, origin: 'manual' })
    const link = { type: 'relation_added', payload: to('1') }
    expect(undoes({ type: 'relation_removed', payload: to('1') }, link)).toBe(true)
    expect(undoes({ type: 'relation_removed', payload: to('2') }, link)).toBe(false)
  })

  it('is never what only happens', () => {
    const made = { type: 'created', payload: { to: 'a' } }
    expect(undoes(made, made)).toBe(false)
    const edited = { type: 'edited', payload: {} }
    expect(undoes(edited, edited)).toBe(false)
  })
})
