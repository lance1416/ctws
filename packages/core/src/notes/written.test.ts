import { expect, it } from 'vitest'
import { carry, linesAt, textBefore, textChange, withPart } from './written'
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
// Words of the two writers do not run together, and what one makes a block stays one.
it.each([
  // One deletes what was between two words.
  ['one | two', 'one | ', 'one', 'one two'],
  ['a\n- b\n- c', 'a\n- b\n- ', 'a\n- ', 'a\n- c'],
  ['foo bar end', 'foo bar', 'foo', 'foo end'],
  // Both write at one place.
  ['Theirs.', '', 'Mine.', 'Mine.\n\nTheirs.'],
  ['- theirs', '', '- mine', '- mine\n\n- theirs'],
  ['x\nTheirs', 'x\n', 'x\nMine.', 'x\nMine. Theirs'],
  ['x\n- b\n', 'x\n', 'x\nmine', 'x\nmine\n- b\n'],
  ['x\n- ab', 'x\n', 'x\n- a', 'x\n- a\n- ab'],
  // Chinese goes on with no space, and no space comes into it.
  ['上海很好', '', '上海', '上海很好'],
  ['我去北京', '我去', '我去北京很好', '我去北京很好'],
  // A character written as several is one.
  ['a 👨‍👩‍👧 b', 'a 👨‍👩‍👧 b', 'a 👨‍👩‍👦 b', 'a 👨‍👩‍👦 b'],
  ['a b', 'a 👨‍👩‍👧 b', 'a 👨‍👩‍👦 b', 'a 👨‍👩‍👦b'],
])('%j from %j, mine %j: %j', (theirs, was, now, want) => {
  expect(carry(theirs, was, now)).toBe(want)
})

/** Numbers that are the same every run. */
function dice(seed: number) {
  return (n: number) => (seed = (seed * 48271) % 2147483647) % n
}

it('keeps every word either writer put in', () => {
  const between = [
    ' ',
    ' ',
    '\n',
    '\n\n',
    '. ',
    ', ',
    '\n- ',
    '\n| ',
    ' | ',
    '\n```\n',
    '\r\n',
    '！',
  ]
  const words = (t: string): string[] =>
    t.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? []
  const lost: unknown[] = []
  for (let run = 1; run <= 4000; run++) {
    const rnd = dice(run)
    let made = 0
    type Unit = [word: string, after: string]
    const unit = (owner: string): Unit => [
      rnd(4) ? `${owner}${made++}x` : String.fromCodePoint(0x4e00 + made++),
      between[rnd(between.length)]!,
    ]
    const units = (owner: string, n: number) => Array.from({ length: n }, () => unit(owner))
    const edited = (from: Unit[], owner: string) => {
      const out = [...from]
      for (let e = rnd(4); e >= 0; e--)
        out.splice(rnd(out.length + 1), rnd(3) ? rnd(4) : 0, ...units(owner, rnd(3)))
      return out
    }
    const base = units('b', rnd(8))
    const [was, now, theirs] = [base, edited(base, 'm'), edited(base, 't')].map((u) =>
      u.flat().join(''),
    ) as [string, string, string]
    const got = words(carry(theirs, was, now))
    const [mine, other, common] = [words(now), words(theirs), words(was)]
    const wanted = [
      ...[...mine, ...other].filter((w) => !common.includes(w)),
      ...common.filter((w) => mine.includes(w) && other.includes(w)),
    ]
    const made_up = got.filter((w) => !mine.includes(w) && !other.includes(w))
    if (made_up.length > 0 || wanted.some((w) => !got.includes(w))) lost.push({ was, now, theirs })
  }
  expect(lost).toEqual([])
})

it.each([
  ['many lines, changed far apart', (i: number) => `line ${i}\n`, 3000],
  ['one long line, changed far apart', (i: number) => `w${i} `, 12000],
])('%s, stay one of each', (_, piece, n) => {
  const pieces = Array.from({ length: n }, (_, i) => piece(i))
  const was = pieces.join('')
  const now = ['mine ', ...pieces, 'mine'].join('')
  const theirs = pieces.with(n / 2, 'theirs ').join('')
  expect(carry(theirs, was, now)).toBe(['mine ', ...pieces.with(n / 2, 'theirs '), 'mine'].join(''))
})

it.each([
  ['nothing in common', 'ab cd\n', 'ef gh\n', 'ij kl\n'],
  ['line ends only', '\n', '\n', '\n'],
  ['one line, all the same words', 'a ', 'a a ', 'b a '],
  ['spaces', ' ', '  ', '\t'],
  ['marks', 'a\u0301', '\u0301', 'e\u0301'],
])('%s, 100,000 characters each, is soon merged', { timeout: 5000 }, (_, one, two, three) => {
  const long = (s: string) => s.repeat(Math.floor(100_000 / s.length)) + 'x'
  const [was, now, theirs] = [long(one), long(two), long(three)]
  const got = carry(theirs, was, now)
  withPart(got, now, { words: was, made: false })
  withPart(got, now, { words: was, made: true })
  linesAt(was, long(two).slice(50_000))
  // Sure to overrun the test's time where a step is quadratic.
  expect(got.length).toBeGreaterThan(0)
})
it('does not break a line that two writers changed', () => {
  expect(carry('One, by another\n\nMore', 'One, and on', 'One, at last')).toBe(
    'One, at last by another\n\nMore',
  )
})

// The line ends a writer has just typed stay where nothing comes after them: the caret is there.
it.each([
  ['Mine', 'Mine\n', true, 'Mine\n'],
  ['Theirs\n\nMine', 'Mine\n', false, 'Theirs\n\nMine\n'],
  ['Mine', 'Mine mo\n', true, 'Mine mo\n'],
  ['Theirs\n\nMine', 'Mine mo\n', false, 'Theirs\n\nMine mo\n'],
  // Words of others after the part: its line ends go, and theirs stay.
  ['Mine\n\nTheirs\n', 'Mine mo\n\n\n', false, 'Mine mo\n\nTheirs\n'],
  ['Mine\n\nTheirs\n', 'Mine mo\n\n\n', true, 'Mine mo\n\nTheirs\n'],
  ['Mine\n\nTheirs', 'Mine\n', false, null],
  ['Mine\n\nTheirs', 'Mine\n', true, null],
  // Rewritten since, words sent again with one more line end are not added again.
  ['Rewritten', 'Mine\n', false, null],
  ['Mine', 'Mine', true, null],
])('a part in %j, now %j, made %j: %j', (text, words, made, want) => {
  expect(withPart(text, words, { words: 'Mine', made })).toBe(want)
})
it('takes a line end back out of the text', () => {
  expect(withPart('Mine\n', 'Mine', { words: 'Mine\n', made: true })).toBe('Mine')
})
