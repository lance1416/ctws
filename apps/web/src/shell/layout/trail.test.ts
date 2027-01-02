import { describe, expect, it } from 'vitest'
import { arrived, cameFrom, type Arrival, type Trail } from './trail'

const AREAS = ['/', '/more', '/meetings', '/organisations', '/people']

/** The trail after these arrivals, each `id path how`, one place on for each push. */
function after(...steps: [id: string, path: string, how?: Arrival['how'], idx?: number][]): Trail {
  let trail: Trail = {}
  let at: string | null = null
  let place = 0
  for (const [id, path, how = 'PUSH', idx] of steps) {
    if (idx !== undefined) place = idx
    else if (how === 'PUSH' && at !== null) place += 1
    const [pathname = '', search = ''] = path.split('?')
    trail = arrived(
      trail,
      at,
      { id, idx: place, pathname, search: search && `?${search}`, how: at === null ? 'POP' : how },
      AREAS,
    )
    at = id
  }
  return trail
}

describe('where a page was opened from', () => {
  it('is the page before, and the one before that', () => {
    const trail = after(['a', '/calendar?view=day'], ['b', '/meetings/1'], ['c', '/people/2'])
    expect(cameFrom(trail, 'c')).toMatchObject({ visit: { pathname: '/meetings/1' }, steps: 1 })
    expect(cameFrom(trail, 'b')).toMatchObject({
      visit: { to: '/calendar?view=day' },
      steps: 1,
    })
    expect(cameFrom(trail, 'a')).toBeNull()
  })

  it('keeps the tab it set out from', () => {
    const trail = after(['a', '/calendar'], ['b', '/meetings/1'], ['c', '/people/2'])
    expect([trail.a?.tab, trail.b?.tab, trail.c?.tab]).toEqual(['calendar', 'calendar', 'calendar'])
  })

  it('is nothing, under its own area, for a page opened from outside', () => {
    const trail = after(['a', '/people/2'])
    expect(cameFrom(trail, 'a')).toBeNull()
    expect(trail.a?.tab).toBe('people')
    expect(after(['a', '/meetings/1']).a?.tab).toBe('more')
  })

  it('is under no tab on the page the app starts on, from More too', () => {
    const trail = after(['a', '/'], ['b', '/people/2'], ['c', '/more'], ['d', '/'])
    expect([trail.a?.tab, trail.b?.tab, trail.d?.tab]).toEqual([null, 'people', null])
  })

  it('is under Tasks where that is the tab, and under More where it is not', () => {
    const come = (path: string, tabs?: ['today', 'calendar', 'tasks']) =>
      arrived(
        {},
        null,
        { id: 'a', idx: 0, pathname: path, search: '', how: 'POP' },
        ['/tasks'],
        tabs,
      ).a?.tab
    expect(come('/tasks', ['today', 'calendar', 'tasks'])).toBe('tasks')
    expect(come('/tasks/1', ['today', 'calendar', 'tasks'])).toBe('tasks')
    expect([come('/tasks'), come('/tasks/1')]).toEqual(['more', 'more'])
  })

  it('goes over the same page at other addresses, and over a form', () => {
    const trail = after(
      ['a', '/calendar'],
      ['b', '/meetings/new'],
      ['c', '/meetings/1'],
      ['d', '/meetings/1?open=task:3'],
    )
    expect(cameFrom(trail, 'd')).toMatchObject({ visit: { pathname: '/calendar' }, steps: 3 })
  })

  it('goes over a page that shows the same thing beside it, and not one that shows another', () => {
    const steps = (inspected: string) =>
      after(
        ['a', '/organisations'],
        ['b', '/organisations/1'],
        ['c', `/organisations/1?inspect=${inspected}`],
        ['d', '/people/2'],
        ['e', '/people/2?circle=1'],
        ['f', '/people/2'],
      )
    expect(cameFrom(steps('person:2'), 'f')).toMatchObject({
      visit: { to: '/organisations/1' },
      steps: 4,
    })
    expect(cameFrom(steps('person:3'), 'f')).toMatchObject({
      visit: { to: '/organisations/1?inspect=person:3' },
      steps: 3,
    })
  })

  it('holds through a filter that changes the address in place', () => {
    const trail = after(
      ['a', '/calendar'],
      ['b', '/meetings/1'],
      ['c', '/meetings/1?x=1', 'REPLACE'],
    )
    expect(cameFrom(trail, 'c')).toMatchObject({ visit: { pathname: '/calendar' }, steps: 1 })
    expect(trail.c?.tab).toBe('calendar')
  })

  it('is as it was once gone back to', () => {
    const trail = after(
      ['a', '/calendar'],
      ['b', '/meetings/1'],
      ['c', '/people/2'],
      ['b', '/meetings/1', 'POP', 1],
    )
    expect(cameFrom(trail, 'b')).toMatchObject({ visit: { pathname: '/calendar' }, steps: 1 })
  })
})
