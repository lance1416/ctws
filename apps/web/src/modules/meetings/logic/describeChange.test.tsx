import { describe, expect, it } from 'vitest'
import { wordsOf } from '../../../platform/ui/wordsOf'
import { describeMeetingChange } from './describeChange'

const said = (type: string, payload: unknown) => {
  const line = describeMeetingChange({ type, payload })
  return line ? wordsOf(line.text) : undefined
}
const changed = (field: string, from: unknown, to: unknown) =>
  said('field_changed', { field, from, to })

describe('describeMeetingChange', () => {
  it('says what happened to the meeting', () => {
    expect(said('created', { to: { title: 'Recipe app sync' } })).toBe('Added')
    expect(changed('title', 'Sync', 'Recipe app sync')).toBe('Renamed from “Sync”')
    expect(changed('startsLocal', '2026-12-01T10:00', '2026-12-02T10:00')).toBe('Time changed')
    expect(changed('durationMinutes', 30, 60)).toBe('Length changed')
    expect(changed('location', null, 'Room 2')).toBe('Place set to Room 2')
    expect(changed('location', 'Room 2', null)).toBe('Place cleared')
    expect(changed('attendees', [], ['a'])).toBe('Who attends changed')
  })

  it('says who of a team is to come, by how many: of those, some may have left', () => {
    expect(changed('members', ['a', 'b'], 'team')).toBe('Who attends changed to the whole team')
    expect(changed('members', 'team', ['a', 'b'])).toBe('Who attends changed to 2 people')
    expect(changed('members', ['a', 'b'], ['a'])).toBe('Who attends changed to 1 person')
  })

  it('leaves the project to the page’s head', () => {
    expect(changed('projectId', null, 'p')).toBeUndefined()
  })
})
