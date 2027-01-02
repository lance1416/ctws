import { idFrom, workspaceId } from '@ctws/contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ApiError } from './api'
import { NoAnswerError } from './online'
import { asReplaced, keepingReplaced } from './replaced'
import { space } from './space'

/** The server's value, which a write answers with as what it replaced. */
let server: unknown
let n = 0
let thing: string
const write = (status: unknown, fails?: 'before' | 'after') =>
  keepingReplaced(thing, { status }, () => {
    if (fails === 'before') return Promise.reject(new NoAnswerError(new TypeError('x')))
    const replaced = { status: server }
    server = status
    return fails ? Promise.reject(new ApiError(502, 'x')) : Promise.resolve({ replaced })
  })
/** What an Undo sends, where the page had `shown` before the change to `made`. */
const undo = (shown: unknown, made: unknown) =>
  asReplaced(thing, { status: shown, ifStill: { status: made } }).status

beforeEach(() => {
  thing = `task:${n++}`
  space.team = idFrom(workspaceId, '0190a7c2-6f00-7000-8000-00000000000a')
  server = 'in_progress'
})
afterEach(() => {
  space.team = null
})

it('gives back what the server had, not what the page showed', async () => {
  await write('done')
  expect(undo('todo', 'done')).toBe('in_progress')
})

it('is of the last write of that field alone', async () => {
  await write('done')
  await write('cancelled')
  expect(undo('todo', 'cancelled')).toBe('done')
  expect(undo('todo', 'done')).toBe('todo')
  expect(asReplaced(thing, { title: 'A', ifStill: { title: 'B' } }).title).toBe('A')
})

it('leaves it where somebody had made the same of it', async () => {
  server = 'done'
  await write('done')
  expect(undo('todo', 'done')).toBe('done')
})

it('tried again after its answer was lost, gives back what was there before the first', async () => {
  await write('done', 'after').catch(() => {})
  await write('done')
  expect(undo('todo', 'done')).toBe('todo')
  expect(server).toBe('done')
})

it('tried again after it never arrived, gives back what the server had', async () => {
  await write('done', 'before').catch(() => {})
  await write('done')
  expect(undo('todo', 'done')).toBe('in_progress')
})

it('compares with what the write left, where that is not what was sent', async () => {
  const answer = { replaced: { starts: '09:00', rule: 'MO' }, starts: '08:00', rule: 'TU' }
  await keepingReplaced(
    thing,
    { starts: '10:00' },
    () => Promise.resolve(answer),
    ({ starts, rule }) => ({ starts, rule }),
  )
  const left = { starts: '08:00', rule: 'TU' }
  expect(asReplaced(thing, { starts: '07:00', rule: 'WE', ifStill: left })).toEqual({
    starts: '09:00',
    rule: 'MO',
    ifStill: left,
  })
})

it('keeps nothing in a private workspace', async () => {
  space.team = null
  await write('done')
  expect(undo('todo', 'done')).toBe('todo')
})
