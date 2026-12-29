import { describe, expect, it } from 'vitest'
import { connectBody, connectionsQuery } from './connection'

const A = '019c0000-0000-7000-8000-00000000000a'
const B = '019c0000-0000-7000-8000-00000000000b'

describe('connections', () => {
  it('searches and pages one kind at a time', () => {
    const of = { type: 'person', id: A }
    expect(connectionsQuery.safeParse(of).success).toBe(true)
    expect(connectionsQuery.safeParse({ ...of, q: 'lease' }).success).toBe(false)
    expect(connectionsQuery.safeParse({ ...of, cursor: '5' }).success).toBe(false)
    expect(connectionsQuery.safeParse({ ...of, kind: 'task', q: 'lease' }).success).toBe(true)
  })

  it('connects two different things, and moves only a field', () => {
    const from = { type: 'person', id: A }
    expect(connectBody.safeParse({ from, to: { type: 'person', id: A } }).success).toBe(false)
    // Ids are of all kinds: the same one of another kind is another thing.
    expect(connectBody.safeParse({ from, to: { type: 'project', id: A } }).success).toBe(true)
    const to = { type: 'project', id: B }
    expect(connectBody.safeParse({ from, to, move: true }).success).toBe(false)
    expect(connectBody.safeParse({ from, to, as: 'field', move: true }).success).toBe(true)
  })
})
