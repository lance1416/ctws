import { expect, test } from 'vitest'
import { leftOne, leftWords, nextKeptWords, notSavedWords, putBackWords } from './groupWords'

test('what an Undo left as it was is counted', () => {
  expect(putBackWords(5, 3)).toBe('5 put back, 3 changed since')
  expect(putBackWords(0, 8)).toBe('Nothing put back, all 8 changed since')
  expect(putBackWords(0, 1)).toBe('Nothing put back, it was changed since')
})

test('in a team it is named, with who changed it', () => {
  const paint = { title: 'Paint', why: 'changed', by: 'Bo' } as const
  expect(leftWords(2, [paint])).toBe('2 put back. Bo changed “Paint” after you.')
  expect(leftWords(0, [paint])).toBe('Nothing put back. Bo changed “Paint” after you.')
  expect(leftWords(2, [{ ...paint, by: null }])).toBe('2 put back. “Paint” was changed after you.')
  expect(leftWords(2, [{ title: 'Paint', why: 'deleted' }])).toBe(
    '2 put back. “Paint” was deleted after you.',
  )
  expect(leftWords(2, [{ title: 'Paint', why: 'place' }])).toBe(
    '2 put back. “Paint” stays where it is: the place it came from was deleted.',
  )
  const because = 'That person is not in this team'
  expect(leftWords(0, [{ title: 'Paint', why: 'refused', because }])).toBe(
    `Nothing put back. “Paint” stays as it is. ${because}.`,
  )
  expect(leftOne({ title: 'Paint', why: 'refused', because: '' })).toBe('“Paint” stays as it is.')
  expect(leftWords(1, [paint, { title: 'Draw', why: 'place' }])).toBe(
    '1 put back. 2 tasks stay as they are.',
  )
  expect(leftWords(1, [paint, { title: 'Draw', why: 'deleted' }])).toBe(
    '1 put back. 2 tasks were changed after you.',
  )
  const gone = { title: 'Paint', why: 'deleted' } as const
  expect(leftWords(1, [gone, { ...gone, title: 'Draw' }])).toBe(
    '1 put back. 2 tasks were deleted after you.',
  )
  expect(leftWords(1, [paint, { ...paint, title: 'Draw' }])).toBe(
    '1 put back. Bo changed 2 tasks after you.',
  )
  expect(leftWords(1, [paint, { ...paint, by: 'Cy' }])).toBe(
    '1 put back. 2 tasks were changed after you.',
  )
})

test('the next one that stays is said, with who changed it', () => {
  const open = '“Paint” is open again. The next one stays too:'
  const [maya, unknown] = ['Maya', null].map((by) => ({ title: 'Paint', by }))
  expect(nextKeptWords([maya!])).toBe(`${open} Maya changed it.`)
  expect(nextKeptWords([unknown!])).toBe(`${open} somebody else changed it.`)
  const many = '2 tasks are open again. Their next ones stay too:'
  expect(nextKeptWords([maya!, maya!])).toBe(`${many} Maya changed them.`)
  expect(nextKeptWords([maya!, unknown!])).toBe(`${many} others changed them.`)
})

test('what was not saved is counted, of more than one', () => {
  expect(notSavedWords(2, 8)).toBe('2 of 8 tasks couldn’t be saved')
  expect(notSavedWords(1, 1)).toBeUndefined()
})

test('a long title leaves room for what happened to it', () => {
  const title = 'Ask the landlord for the plans of the second floor and the keys to the cellar'
  expect(leftWords(1, [{ title, why: 'changed', by: 'Bo' }])).toBe(
    '1 put back. Bo changed “Ask the landlord for the plans of the second floor and the k…” after you.',
  )
})
