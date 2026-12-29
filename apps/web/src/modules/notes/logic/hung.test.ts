import { expect, test } from 'vitest'
import { anchorOf, hungIn, newNoteOn } from './hung'

const id = '01a20000-0000-7000-8000-000000000001'

test('the address of a new note says what it is on, and is read back', () => {
  const to = newNoteOn({ type: 'organisation', id })!
  expect(hungIn(new URL(to, 'http://ctws.test').searchParams.get('on'))).toEqual({
    type: 'organisation',
    id,
  })
})

test('a meeting’s notes are written on the meeting', () => {
  expect(newNoteOn({ type: 'meeting', id })).toBeNull()
})

test('an address that names no thing is a note on its own', () => {
  for (const on of [null, '', 'organisation', 'nothing:1', 'person:']) expect(hungIn(on)).toBeNull()
})

test('a note is kept on a person, and linked to a book', () => {
  expect(anchorOf({ type: 'person', id })).toEqual({ type: 'person', id })
  expect(anchorOf({ type: 'reading', id })).toBeNull()
})
