import { expect, test } from 'vitest'
import { leftWords, notSavedWords, putBackWords } from './groupWords'

test('what an Undo left as it was is counted', () => {
  expect(putBackWords(5, 3)).toBe('5 put back, 3 changed since')
  expect(putBackWords(0, 8)).toBe('Nothing put back, all 8 changed since')
  expect(putBackWords(0, 1)).toBe('Nothing put back, it was changed since')
})

test('in a team it is named, with who changed it', () => {
  const paint = { title: 'Paint', by: 'Bo', isGone: false }
  expect(leftWords(2, [paint])).toBe('2 put back. Bo changed “Paint” after you.')
  expect(leftWords(0, [paint])).toBe('Nothing put back. Bo changed “Paint” after you.')
  expect(leftWords(2, [{ ...paint, by: null }])).toBe('2 put back. “Paint” was changed after you.')
  expect(leftWords(2, [{ ...paint, by: null, isGone: true }])).toBe(
    '2 put back. “Paint” was deleted after you.',
  )
  expect(leftWords(1, [paint, { ...paint, title: 'Draw' }])).toBe(
    '1 put back. Bo changed 2 tasks after you.',
  )
  expect(leftWords(1, [paint, { ...paint, by: 'Cy' }])).toBe(
    '1 put back. 2 tasks were changed after you.',
  )
})

test('what was not saved is counted, of more than one', () => {
  expect(notSavedWords(2, 8)).toBe('2 of 8 tasks couldn’t be saved')
  expect(notSavedWords(1, 1)).toBeUndefined()
})
