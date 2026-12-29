import { describe, expect, it } from 'vitest'
import { wordsOf } from '../../../platform/ui/wordsOf'
import { describeReadingChange } from './describeChange'

const said = (type: string, payload: unknown) => {
  const line = describeReadingChange({ type, payload }, 'Europe/London', '2026-10-22')
  return line ? wordsOf(line.text) : undefined
}

describe('describeReadingChange', () => {
  it('says what happened to the item', () => {
    expect(said('created', { to: {} })).toBe('Added')
    expect(said('field_changed', { field: 'status', from: 'todo', to: 'reading' })).toBe(
      'Started reading',
    )
    expect(said('field_changed', { field: 'status', from: 'reading', to: 'done' })).toBe('Finished')
    expect(said('field_changed', { field: 'title', from: 'DDIA', to: 'Designing' })).toBe(
      'Renamed from “DDIA”',
    )
    expect(said('field_changed', { field: 'planOn', from: null, to: '2026-11-03' })).toBe(
      'Finish by Nov\u00a03',
    )
    expect(said('field_changed', { field: 'planOn', from: null, to: '2028-12-27' })).toBe(
      'Finish by Dec\u00a027,\u00a02028',
    )
  })

  it('names who recommended it, and who no longer does', () => {
    const line = (from: string | null, to: string | null) => ({
      field: 'recommendedBy',
      from: from && 'a',
      to: to && 'b',
      fromName: from,
      toName: to,
    })
    expect(said('field_changed', line(null, 'Mira Chen'))).toBe('Recommended by Mira Chen')
    expect(said('field_changed', line('Mira Chen', 'James Ward'))).toBe('Recommended by James Ward')
    expect(said('field_changed', line('James Ward', null))).toBe(
      'No longer recommended by James Ward',
    )
  })

  it('says nothing of what is not news', () => {
    expect(said('field_changed', { field: 'projectId', from: null, to: 'x' })).toBeUndefined()
    expect(said('field_changed', { field: 'status', from: 'todo', to: 'weird' })).toBeUndefined()
  })
})
