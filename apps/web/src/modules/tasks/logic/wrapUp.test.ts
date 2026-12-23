import { expect, test } from 'vitest'
import { movesOf, wrapUpPath } from './wrapUp'

test('a move is its status, its stage, or both', () => {
  expect(movesOf({ status: 'in_progress', fromStatus: 'todo', stage: null })).toEqual([
    'To do → In progress',
  ])
  expect(
    movesOf({ status: 'todo', fromStatus: null, stage: { from: 'Onsite', to: 'Offer' } }),
  ).toEqual(['Onsite → Offer'])
  expect(
    movesOf({ status: 'todo', fromStatus: 'backlog', stage: { from: null, to: 'Applied' } }),
  ).toEqual(['Backlog → To do', 'No stage → Applied'])
})

test('a day’s page is named by its day', () => {
  expect(wrapUpPath()).toBe('/today/wrap-up')
  expect(wrapUpPath('2026-10-22')).toBe('/today/wrap-up?day=2026-10-22')
})
