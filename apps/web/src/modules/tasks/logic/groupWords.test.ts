import { expect, test } from 'vitest'
import { notSavedWords, putBackWords } from './groupWords'

test('what an Undo left as it was is counted', () => {
  expect(putBackWords(5, 3)).toBe('5 put back, 3 changed since')
  expect(putBackWords(0, 8)).toBe('Nothing put back, all 8 changed since')
  expect(putBackWords(0, 1)).toBe('Nothing put back, it was changed since')
})

test('what was not saved is counted, of more than one', () => {
  expect(notSavedWords(2, 8)).toBe('2 of 8 tasks couldn’t be saved')
  expect(notSavedWords(1, 1)).toBeUndefined()
})
