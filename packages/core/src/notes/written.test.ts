import { expect, it } from 'vitest'
import { carry, textBefore, textChange, withPart } from './written'
it.each([
  ['Theirs\n\nMine', 'Theirs', 'Theirs THEIRS', 'Theirs THEIRS\n\nMine'],
  ['Theirs THEIRS\n\nMine', 'Theirs\n\nMine', 'Theirs\n\nMine MINE', 'Theirs THEIRS\n\nMine MINE'],
  ['A one\nB', 'A\nB', 'A two\nB', 'A two one\nB'],
  ['A more', 'A', 'A\n\nC', 'A more\n\nC'],
  ['A\n\nMine', 'A', '', 'Mine'],
  ['我今天去了北京', '我去了北京', '我去了北京和上海', '我今天去了北京和上海'],
  ['foot', 'foo', 'food', 'food foot'],
  ['x\r\ny', 'x\ny', 'x\ny z', 'x\ny z'],
  ['same', 'a', 'same', 'same'],
  ['See the red one', 'See my old one', 'See a new one', 'See a new the red one'],
  ['One two three', 'One', 'One two', 'One two three'],
  ['One two', 'One', 'One two three', 'One two three'],
])('%j from %j, mine %j: %j', (theirs, was, now, want) => {
  expect(carry(theirs, was, now)).toBe(want)
})
it('goes back', () => {
  for (const [a, b] of [
    ['', 'x'],
    ['abc', 'abXc'],
    ['aaa', 'aa'],
    ['one two', ''],
  ] as const)
    expect(textBefore(b, textChange(a, b))).toBe(a)
})
it('part', () => {
  expect(withPart('One, theirs', 'One two', { words: 'One', made: true })).toBe('One two, theirs')
  expect(withPart('A\n\nMine\n\nB', 'Mine2', { words: 'Mine', made: false })).toBe(
    'A\n\nMine2\n\nB',
  )
})
